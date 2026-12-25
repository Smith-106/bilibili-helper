// 单集下载与音视频合并调度器
// 支持：串行 A+V 防并发风控、单段 durl 快路径、纯 JS MP4 无损合流 -> 文件夹/OPFS/ReadableStream Blob
// -> 自动分开保存 + 零 Cookie 记忆 -> 可选 WASM 回退、进度/网速/ETA 实时回报、History V2 记账

import { inferExt, sanitizeFilename } from '../shared/filename.js';
import { log, logEvent } from '../shared/logger.js';
import { formatBytes, formatDuration, formatSpeed, isOomErrorMessage } from '../shared/utils.js';
import { isMergeEnabled } from '../state/preferences.js';
import { resetEpisodeRuntime, runtime, setMergeWhy } from '../state/runtime-store.js';
import { hasHeadroomFor, hasStorageHeadroomFor } from '../media/memory-guard.js';
import { muxMp4 } from '../media/mp4-muxer.js';
import { extractTrackForStreaming, streamMuxCo64Mp4 } from '../media/streaming-muxer.js';
import { mergeWithFfmpeg } from '../media/ffmpeg-client.js';
import { startNewBlobEpisode } from '../media/blob-registry.js';
import { hasOpfsSupport, writePartsToOpfs } from '../persistence/opfs-temp.js';
import { forgetNoMerge, isNoMergeRemembered, markNoMerge } from '../persistence/nomerge-store.js';
import { addHistoryRecord } from '../persistence/history-store.js';
import { fetchStreamWithResume } from './stream-fetcher.js';
import { saveMediaFile, writePartsToDirectory } from './file-saver.js';

function formatProgressText(label, prog) {
  const pct = prog.total > 0 ? Math.min(100, Math.round((prog.received / prog.total) * 100)) : 0;
  const pctStr = prog.total > 0 ? `${pct}%` : formatBytes(prog.received);
  const speedStr = prog.speed > 0 ? ` · ${formatSpeed(prog.speed)}` : '';
  const etaStr = prog.eta > 0 ? ` · 剩${formatDuration(prog.eta)}` : '';
  return `${label} ${pctStr}${speedStr}${etaStr}`;
}

/**
 * 将分片数组按需以文件夹直写 / OPFS / Blob 落盘（绝不破坏未确认落盘的 parts，取消立即抛出）
 * @param {any[]} parts
 * @param {number} vCut
 * @param {string} filename
 * @param {any} containerEl
 * @param {Record<string, any>} [opts]
 */
async function persistMuxedParts(parts, vCut, filename, containerEl, opts = {}) {
  const { onStatus, signal, rt = runtime } = opts;
  // 1) 若已选择文件夹，直接分片流式写入本地磁盘（consumeParts=false 保证失败时 parts 完整可回退）
  if (rt.dir) {
    try {
      return await writePartsToDirectory(rt.dir, filename, parts, {
        vCut,
        consumeParts: false,
        onProgress: (i, n) => onStatus?.(`正在写入文件夹 (${i}/${n})…`),
        signal,
        rt,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      // 文件夹写入失败且 parts 完好无损，安全继续尝试 OPFS / Blob 回退
    }
  }

  // 2) 大文件优先走 OPFS 临时文件中转（consumeParts=false 保证失败可安全回退；引用计数与 Blob 600s TTL 严格对齐）
  const estSize = parts.reduce((s, p) => s + (p?.byteLength || 0), 0);
  if (hasOpfsSupport() && estSize > 64 * 1024 * 1024) {
    let opfsRes = null;
    try {
      onStatus?.('正在写入本地临时缓存以节省内存…');
      opfsRes = await writePartsToOpfs(parts, {
        vCut,
        consumeParts: false,
        onProgress: (i, n) => onStatus?.(`正在封装缓存 (${i}/${n})…`),
        signal,
      });
      if (opfsRes?.file) {
        return await saveMediaFile(opfsRes.file, filename, containerEl, {
          rt,
          forceBlob: true,
          onRevoke: () => opfsRes.release?.(100),
        });
      }
    } catch (err) {
      opfsRes?.release?.(0);
      if (signal?.aborted) throw err;
      log('OPFS 中转不可用，回退标准 Blob 封装：', err?.message || err);
    }
  }

  if (signal?.aborted) throw new Error('已取消');

  // 3) 标准 Blob 封装落盘
  const remaining = parts.filter(Boolean);
  if (remaining.length !== parts.length) {
    throw new Error('合流分片不完整，已中止保存以防生成损坏文件');
  }
  const blob = new Blob(remaining, { type: 'video/mp4' });
  parts.length = 0;
  return await saveMediaFile(blob, filename, containerEl, { rt });
}

/** 分开保存视频与音频两条流（校验双轨完整，绝不静默丢轨返回 ok） */
async function saveSplitStreams(videoData, audioData, baseName, containerEl, reason, opts = {}) {
  const rt = opts.rt || runtime;
  if (!videoData || !audioData) {
    return { ok: false, error: `分开保存失败：缺少${!videoData ? '视频' : '音频'}数据` };
  }
  const safeBase = sanitizeFilename(baseName, 180);
  setMergeWhy(reason, rt);
  rt.mergeSaves = [];
  opts.onStatus?.(`改为分开保存（${reason}）…`);

  const vFile = `${safeBase}_视频.mp4`;
  const vSaved = await saveMediaFile(videoData, vFile, containerEl, { rt });
  rt.mergeSaves.push({ kind: 'video', filename: vFile, size: vSaved.size });

  if (opts.splitGap !== 0 && rt.splitGap > 0) {
    await new Promise((r) => setTimeout(r, opts.splitGap ?? rt.splitGap));
  }

  const aFile = `${safeBase}_音频.m4a`;
  const aSaved = await saveMediaFile(audioData, aFile, containerEl, { rt });
  rt.mergeSaves.push({ kind: 'audio', filename: aFile, size: aSaved.size });

  return { ok: true, mode: 'split', reason, saves: rt.mergeSaves };
}

/**
 * 下载单个媒体项（单流视频、音频或 durl 分段）
 */
export async function downloadSingleStream(item, baseName, opts = {}) {
  const rt = opts.rt || runtime;
  const safeBase = sanitizeFilename(baseName, 185);
  const ext = opts.ext || inferExt(item?.url || item?.base_url || item, '.mp4');
  const filename = `${safeBase}${ext}`;
  if (!opts.skipNewBlobGroup) startNewBlobEpisode(rt);

  const res = await fetchStreamWithResume(
    item,
    (prog) => {
      opts.onProgress?.(prog);
      opts.onStatus?.(formatProgressText(opts.label || '下载中', prog));
    },
    {
      rt,
      signal: opts.signal,
      isCancelled: opts.isCancelled,
      fetchFn: opts.fetchFn,
      onRefreshUrl: opts.onRefreshUrl,
      spillTo: rt.dir,
      spillName: rt.dir ? filename : '',
      partialOwner: opts.partialOwner || '',
      allowNoHold: true,
    }
  );

  if (res.cancelled) return { ok: false, cancelled: true };
  if (!res.ok) return { ok: false, error: res.error || '下载失败' };

  if (!res.spilled) {
    await saveMediaFile(res.blob || res.u8, filename, opts.containerEl, { rt });
  }

  if (opts.recordHistory !== false && opts.meta) {
    addHistoryRecord({
      ...opts.meta,
      size: res.size,
      mode: opts.historyMode || 'single',
    });
  }

  return { ok: true, filename, size: res.size, mode: opts.historyMode || 'single' };
}

/**
 * 串行拉取音视频并无损合并落盘（兼容 1 段 durl 快路径、>2 段报错、分开保存自动降级）
 * items: [videoItem, audioItem] 或 [durlItem]
 */
export async function mergeAndSaveEpisode(items, baseName, opts = {}) {
  const rt = opts.rt || runtime;
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  resetEpisodeRuntime(rt);
  startNewBlobEpisode(rt);

  if (list.length === 0) {
    return { ok: false, error: '没有可下载的音视频流' };
  }
  if (list.length > 2) {
    return { ok: false, error: `暂不支持合并超过 2 段流（当前 ${list.length} 段），请逐段下载` };
  }

  // 单流快路径（如单段 durl / 仅音频 / 仅视频）：直接落盘并清空 mergeSaves（跳过重复建 Blob 分组）
  if (list.length === 1) {
    const r = await downloadSingleStream(list[0], baseName, {
      ...opts,
      skipNewBlobGroup: true,
      historyMode: opts.historyMode || 'durl',
    });
    rt.mergeSaves = null;
    return r;
  }

  const [videoItem, audioItem] = list;
  const safeBase = sanitizeFilename(baseName, 185);
  const outFilename = `${safeBase}.mp4`;
  const mergeWanted = opts.mergeEnabled != null ? !!opts.mergeEnabled : isMergeEnabled();

  // 判断是否预先记忆为“分开保存”（已授权目录句柄时支持 Tier-2 流式 64 位 co64 直写，解除 1200MB 内存硬顶）
  const rememberedNoMerge = mergeWanted ? await isNoMergeRemembered(safeBase, rt) : false;
  const totalEst = (Number(videoItem.size) || 0) + (Number(audioItem.size) || 0);
  const canStreamMux = !!(rt.dir && opts.enableStreamingMux !== false && mergeWanted && !rememberedNoMerge);
  let preSplitReason = !mergeWanted
    ? '已关闭自动合并'
    : rememberedNoMerge
      ? '该集上次内存不足，自动改为分开保存'
      : totalEst > rt.jsMergeMax && !canStreamMux
        ? `文件过大(${formatBytes(totalEst)})，自动改为分开保存`
        : !canStreamMux && !hasHeadroomFor(totalEst, 1.25, rt)
          ? '页面可用内存偏紧，自动改为分开保存'
          : '';
  if (!preSplitReason && canStreamMux && totalEst > 0) {
    const quotaOk = await hasStorageHeadroomFor(totalEst, 1.1);
    if (!quotaOk) {
      preSplitReason = '磁盘可用配额不足，自动改为分开保存';
      logEvent('storage', 'quota_tight', { totalEst });
    }
  }

  // 若已确定分开保存：优先直接流式落盘，避免无谓常驻大缓冲
  if (preSplitReason) {
    setMergeWhy(preSplitReason, rt);
    opts.onStatus?.(`${preSplitReason}，开始下载视频…`);
    const vFile = `${safeBase}_视频.mp4`;
    const aFile = `${safeBase}_音频.m4a`;

    const vRes = await fetchStreamWithResume(
      videoItem,
      (p) => {
        opts.onProgress?.({ ...p, track: 'video' });
        opts.onStatus?.(formatProgressText('下载视频', p));
      },
      {
        rt,
        signal: opts.signal,
        isCancelled: opts.isCancelled,
        fetchFn: opts.fetchFn,
        onRefreshUrl: opts.onRefreshVideoUrl,
        spillTo: rt.dir,
        spillName: rt.dir ? vFile : '',
        partialOwner: opts.partialOwner || '',
        allowNoHold: true,
      }
    );
    if (vRes.cancelled) return { ok: false, cancelled: true };
    if (!vRes.ok) return { ok: false, error: `视频下载失败：${vRes.error}` };
    if (!vRes.spilled) await saveMediaFile(vRes.blob || vRes.u8, vFile, opts.containerEl, { rt });

    if (opts.splitGap !== 0 && rt.splitGap > 0) {
      await new Promise((r) => setTimeout(r, opts.splitGap ?? rt.splitGap));
    }

    const aRes = await fetchStreamWithResume(
      audioItem,
      (p) => {
        opts.onProgress?.({ ...p, track: 'audio' });
        opts.onStatus?.(formatProgressText('下载音频', p));
      },
      {
        rt,
        signal: opts.signal,
        isCancelled: opts.isCancelled,
        fetchFn: opts.fetchFn,
        onRefreshUrl: opts.onRefreshAudioUrl,
        spillTo: rt.dir,
        spillName: rt.dir ? aFile : '',
        partialOwner: opts.partialOwner || '',
        allowNoHold: true,
      }
    );
    if (aRes.cancelled) return { ok: false, cancelled: true };
    if (!aRes.ok) return { ok: false, error: `音频下载失败：${aRes.error}` };
    if (!aRes.spilled) await saveMediaFile(aRes.blob || aRes.u8, aFile, opts.containerEl, { rt });

    rt.mergeSaves = [
      { kind: 'video', filename: vFile, size: vRes.size },
      { kind: 'audio', filename: aFile, size: aRes.size },
    ];
    if (opts.recordHistory !== false && opts.meta) {
      addHistoryRecord({ ...opts.meta, size: vRes.size + aRes.size, mode: 'split' });
    }
    return { ok: true, mode: 'split', reason: preSplitReason, size: vRes.size + aRes.size, saves: rt.mergeSaves };
  }

  // 合并路径：严格串行拉取视频 -> 音频（单连接，零并发风控）
  opts.onStatus?.('正在下载视频流…');
  let vRes = await fetchStreamWithResume(
    videoItem,
    (p) => {
      opts.onProgress?.({ ...p, track: 'video' });
      opts.onStatus?.(formatProgressText('下载视频', p));
    },
    {
      rt,
      signal: opts.signal,
      isCancelled: opts.isCancelled,
      fetchFn: opts.fetchFn,
      onRefreshUrl: opts.onRefreshVideoUrl,
    }
  );
  if (vRes.cancelled) return { ok: false, cancelled: true };
  if (!vRes.ok) return { ok: false, error: `视频下载失败：${vRes.error}` };

  opts.onStatus?.('正在下载音频流…');
  let aRes = await fetchStreamWithResume(
    audioItem,
    (p) => {
      opts.onProgress?.({ ...p, track: 'audio' });
      opts.onStatus?.(formatProgressText('下载音频', p));
    },
    {
      rt,
      signal: opts.signal,
      isCancelled: opts.isCancelled,
      fetchFn: opts.fetchFn,
      onRefreshUrl: opts.onRefreshAudioUrl,
    }
  );
  if (aRes.cancelled) return { ok: false, cancelled: true };
  if (!aRes.ok) return { ok: false, error: `音频下载失败：${aRes.error}` };

  const totalSize = vRes.size + aRes.size;

  // 若任一流因内存保护转为了 Blob，直接降级分开保存
  if (!vRes.u8 || !aRes.u8) {
    await markNoMerge(safeBase, rt);
    const splitRes = await saveSplitStreams(vRes.blob || vRes.u8, aRes.blob || aRes.u8, safeBase, opts.containerEl, '页面内存紧张', opts);
    if (opts.recordHistory !== false && opts.meta) {
      addHistoryRecord({ ...opts.meta, size: totalSize, mode: 'split' });
    }
    return { ...splitRes, size: totalSize };
  }

  // 合并前预记账，若进程直接 OOM 崩页，重开后自动转为分开保存
  if (totalSize > 150 * 1024 * 1024) {
    await markNoMerge(safeBase, rt);
  }

  const muxMetadata = opts.meta
    ? {
        title: opts.meta.title || safeBase,
        artist: opts.meta.up || '',
        album: opts.meta.album || opts.meta.up || 'Bilibili',
        comment: [opts.meta.bvid, opts.meta.qn, opts.meta.codec].filter(Boolean).join(' · '),
        year: String(new Date().getFullYear()),
      }
    : null;

  // 0) Tier-2 流式 64 位 co64 直写磁盘（当已授权文件夹且体积 > 512MB 或显式启用时，解除 1200MB 内存硬顶）
  const useStreamingCo64 = !!(
    rt.dir &&
    opts.enableStreamingMux !== false &&
    (opts.forceStreamingMux || totalSize > 512 * 1024 * 1024)
  );
  if (useStreamingCo64) {
    try {
      opts.onStatus?.('正在流式 64 位 co64 无损直写磁盘…');
      const vTrack = extractTrackForStreaming(vRes.u8);
      const aTrack = extractTrackForStreaming(aRes.u8);
      const fh = await rt.dir.getFileHandle(outFilename, { create: true });
      const writable = await fh.createWritable();
      const sRes = await streamMuxCo64Mp4({
        videoTrack: vTrack,
        audioTrack: aTrack,
        writable,
        metadata: muxMetadata,
        signal: opts.signal,
        onProgress: (p) => opts.onStatus?.(`正在流式写入 (${p.percent}%)…`),
      });
      if (sRes.cancelled) return { ok: false, cancelled: true };
      if (sRes.ok) {
        vRes = null;
        aRes = null;
        await forgetNoMerge(safeBase, rt);
        logEvent('mux', 'streaming_co64_ok', { filename: outFilename, size: sRes.totalBytes });
        if (opts.recordHistory !== false && opts.meta) {
          addHistoryRecord({ ...opts.meta, size: sRes.totalBytes, mode: 'merged' });
        }
        return { ok: true, mode: 'merged', streamingCo64: true, filename: outFilename, size: sRes.totalBytes };
      }
      logEvent('mux', 'streaming_co64_fallback', { why: sRes.why || 'unknown' });
    } catch (err) {
      if (opts.signal?.aborted) return { ok: false, cancelled: true };
      logEvent('mux', 'streaming_co64_error', { message: err?.message || String(err) });
      log('流式 co64 合流回退标准合流：', err?.message || err);
    }
  }

  // 1) 首选纯 JS MP4 无损合流（零拷贝、无需 WASM、速度极快，并写入标准 udta/meta/ilst 元数据标签）
  opts.onStatus?.('正在极速无损合并音视频…');
  const muxRes = muxMp4(vRes.u8, aRes.u8, { wantParts: true, maxBytes: rt.jsMergeMax, metadata: muxMetadata });
  if (muxRes.ok && muxRes.parts) {
    try {
      await persistMuxedParts(muxRes.parts, muxRes.vCut, outFilename, opts.containerEl, {
        onStatus: opts.onStatus,
        signal: opts.signal,
        rt,
      });
      vRes = null;
      aRes = null;
      await forgetNoMerge(safeBase, rt);
      if (opts.recordHistory !== false && opts.meta) {
        addHistoryRecord({ ...opts.meta, size: muxRes.size, mode: 'merged' });
      }
      return { ok: true, mode: 'merged', filename: outFilename, size: muxRes.size };
    } catch (err) {
      if (opts.signal?.aborted) return { ok: false, cancelled: true };
      log('合流落盘异常，降级分开保存：', err?.message || err);
    }
  }

  // 2) 可选 WASM 回退（仅在显式启用 rt.useWasm 且体积 <= wasmSkip 时）
  if (rt.useWasm && !rt.noWasm && totalSize <= rt.wasmSkip && vRes?.u8 && aRes?.u8) {
    try {
      opts.onStatus?.('正在使用 FFmpeg 引擎封装…');
      const mergedU8 = await mergeWithFfmpeg(vRes.u8, aRes.u8, rt, opts.onStatus);
      await saveMediaFile(mergedU8, outFilename, opts.containerEl, { rt });
      await forgetNoMerge(safeBase, rt);
      if (opts.recordHistory !== false && opts.meta) {
        addHistoryRecord({ ...opts.meta, size: mergedU8.byteLength, mode: 'merged' });
      }
      return { ok: true, mode: 'merged', filename: outFilename, size: mergedU8.byteLength };
    } catch (err) {
      if (isOomErrorMessage(err?.message || err)) {
        await markNoMerge(safeBase, rt);
      }
      log('FFmpeg 封装失败，自动降级分开保存：', err?.message || err);
    }
  }

  // 3) 最终安全保底：分开保存，确保用户已下载的流量零浪费
  const why = muxRes.why ? `纯前端合流不支持(${muxRes.why})` : '浏览器内存不足';
  await markNoMerge(safeBase, rt);
  const splitRes = await saveSplitStreams(vRes?.u8 || vRes?.blob, aRes?.u8 || aRes?.blob, safeBase, opts.containerEl, why, opts);
  if (opts.recordHistory !== false && opts.meta) {
    addHistoryRecord({ ...opts.meta, size: totalSize, mode: 'split' });
  }
  return { ...splitRes, size: totalSize };
}
