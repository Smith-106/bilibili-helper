// 批量下载核心调度引擎（合集 / 多P / 番剧 / UP主全部视频）
// 关键修复：
// - P0-1: 彻底根除 Dv -> bxD 的 batchState.running 死锁（统一状态机相位流转 + fromListing 交接）
// - P0-2: 所有状态与进度更新支持回调及 Shadow DOM root，绝不写死 document.getElementById
// - P0-4: 全链路 AbortSignal 中断（覆盖 U1 40页拉取、冷却等待、单集下载、间隔休眠）
// - P1-6: 读写 bilibili_helper_batch_cool_<P> 并在启动时强制执行可取消冷却倒计时
// - P1-7: 动态序号宽度 (>=1000集 4位)、无碰撞桶键 (bv-<bvid>)、多标签页互斥锁、暂停/恢复、自定义文件名模板

import { ERROR_CODES, LIMITS, STORAGE_KEYS } from '../shared/constants.js';
import { applyFilenameTemplate, formatEpisodeIndex, formatPartTitle, sanitizeFilename } from '../shared/filename.js';
import { log } from '../shared/logger.js';
import { getLSJson, removeLS, setLSJson } from '../shared/storage.js';
import { cancellableSleep, formatDuration } from '../shared/utils.js';
import {
  batchState,
  beginBatchOperation,
  estimateRemainingSeconds,
  finishBatchOperation,
  pauseBatch,
  recordEpisodeDuration,
  requestBatchCancel,
  resumeBatch,
  waitIfPaused,
} from '../state/batch-store.js';
import {
  getBatchDelay,
  getBatchQn,
  getFilenameTemplate,
  getPrefAudio,
  getPrefCodec,
  isMergeEnabled,
} from '../state/preferences.js';
import { runtime } from '../state/runtime-store.js';
import { isCidDone, markCidDone, unmarkCidDone } from '../persistence/batch-ledger.js';
import { addHistoryRecord } from '../persistence/history-store.js';
import {
  advanceQueueCheckpoint,
  clearQueueCheckpoint,
  saveQueueCheckpoint,
} from '../persistence/queue-checkpoint.js';
import { acquireBatchLock } from '../persistence/tab-lock.js';
import { fetchBangumiPlayurl, fetchPlayurl } from '../api/playurl.js';
import { fetchCheesePlayurl } from '../api/route-adapters.js';
import { writeEpisodeSidecars } from '../api/sidecar-packager.js';
import { fetchVideoPages } from '../api/pagelist.js';
import { fetchUpVideoList } from '../api/up-archive.js';
import { readPlayerQuality } from '../api/page-data.js';
import { ensureSaveDirectory } from './file-saver.js';
import { downloadSingleStream, mergeAndSaveEpisode } from './single-runner.js';
import { expandCollection } from './collection.js';

/** 构造永不碰撞的默认兜底桶键（修复 "unknown" 跨视频碰撞） */
export function resolveBucketKey(items, explicitKey = '', state = globalThis.window?.__INITIAL_STATE__) {
  if (explicitKey) return String(explicitKey);
  if (items?.bucketKey) return String(items.bucketKey);
  if (items?.isBangumi && items?.seasonId) return `bg-${items.seasonId}`;
  const first = items?.[0];
  if (first?.seasonId) return `bg-${first.seasonId}`;
  if (state?.videoData?.ugc_season?.id) return String(state.videoData.ugc_season.id);
  if (first?.bvid) return `bv-${first.bvid}`;
  if (state?.videoData?.bvid) return `bv-${state.videoData.bvid}`;
  return `batch-${Date.now().toString(36)}`;
}

/** 暂停/恢复/取消便捷出口 */
export function cancelActiveBatch(bs = batchState) {
  requestBatchCancel(bs);
}

export function togglePauseBatch(bs = batchState) {
  if (bs.paused) {
    resumeBatch(bs);
    return false;
  }
  pauseBatch(bs);
  return true;
}

/** 错误分类器：将单集孤立不可用（如 INVALID_RESPONSE/VIP_ONLY）与全站风控/限流隔离，防误触发批量冷却 */
export function classifyBatchFailure(playInfo, fallbackMsg = '') {
  const code = playInfo?.code;
  const msg = String(playInfo?.message || fallbackMsg || '');
  if (code === ERROR_CODES.VIP_ONLY || /大会员/.test(msg)) {
    return { kind: 'vip', countsTowardRisk: false };
  }
  if (
    playInfo?.riskSignal ||
    code === ERROR_CODES.RISK_BLOCKED ||
    code === ERROR_CODES.RATE_LIMITED ||
    code === -352 ||
    /412|-799|风控|频繁/.test(msg)
  ) {
    return { kind: 'risk', countsTowardRisk: true };
  }
  if (code === ERROR_CODES.INVALID_RESPONSE) {
    return { kind: 'single_invalid', countsTowardRisk: false };
  }
  return { kind: 'network_or_other', countsTowardRisk: true };
}

/**
 * 批量下载主引擎（原 bxD 重构）
 * @param {Array} rawItems 队列条目列表
 * @param {string} bucketKey 账本桶键
 * @param {Record<string, any>} [opts] { bs, rt, qn, delaySec, sleepFn, onStatus, onProgress, onUiSync, onItemUpdate, fetchFn, state, fromListing, upName }
 */
export async function runBatchQueue(rawItems, bucketKey, opts = {}) {
  const bs = opts.bs || batchState;
  const rt = opts.rt || runtime;
  const state = opts.state || globalThis.window?.__INITIAL_STATE__;

  // 修复 P0-1：若由 startUpBatch (原 Dv) 拉表阶段直接交接（fromListing=true），允许无缝衔接而非死锁拦截！
  if (bs.running && !opts.fromListing) {
    opts.onStatus?.('已有批量任务正在运行，请先等待完成或点击取消');
    return { ok: false, busy: true };
  }

  const queue = Array.isArray(rawItems) ? rawItems.map((it) => ({ ...it })) : [];
  if (queue.length === 0) {
    if (opts.fromListing) finishBatchOperation(bs);
    opts.onStatus?.('下载队列为空，无可下载项目');
    return { ok: false, empty: true };
  }

  // 多标签页并发风控互斥锁
  const lock = opts.skipTabLock ? { acquired: true, release: () => {} } : await acquireBatchLock();
  if (!lock.acquired) {
    if (opts.fromListing) finishBatchOperation(bs);
    opts.onStatus?.('另一个 B 站标签页正在执行批量下载，为防触发风控已阻止并发启动');
    return { ok: false, locked: true };
  }

  const ac = opts.fromListing && bs.abortController ? bs.abortController : beginBatchOperation('running', bs);
  bs.phase = 'running';
  bs.totalCount = queue.length;
  bs.currentIndex = 0;
  bs.okCount = 0;
  bs.splitCount = 0;
  bs.skipCount = 0;
  bs.failCount = 0;
  bs.vipFailCount = 0;
  bs.otherFailCount = 0;
  bs.failLog = [];
  bs.failItems = [];
  bs.recentDurations = [];
  bs.startedAt = Date.now();
  bs.riskState = 'normal';

  const signal = ac?.signal || null;
  const isCancelled = () => !!(bs.cancel || signal?.aborted);
  const resolvedBucket = resolveBucketKey(rawItems, bucketKey, state);
  const coolKey = `${STORAGE_KEYS.BATCH_COOL_PREFIX}${resolvedBucket}`;
  bs.lastBucketKey = resolvedBucket;
  bs.lastUpName = opts.upName || state?.videoData?.owner?.name || '';

  const updateStatus = (text) => {
    bs.lastStatus = text;
    opts.onStatus?.(text, { ...bs });
  };
  opts.onUiSync?.({ ...bs });

  try {
    // 1) 修复 P1-6：启动前读取上次连续失败遗留的 5 分钟冷却时间戳并强制倒计时（可随时取消）
    const coolTs = Number(getLSJson(coolKey, 0) || 0);
    if (coolTs && Date.now() - coolTs < LIMITS.BATCH_COOL_MS && !opts.skipCooldown) {
      bs.riskState = 'cooldown';
      const remainMs = LIMITS.BATCH_COOL_MS - (Date.now() - coolTs);
      updateStatus(`上次触发风控冷却中，还需等待 ${formatDuration(remainMs / 1000)}（可点击取消）…`);
      await cancellableSleep(remainMs, {
        isCancelled,
        signal,
        onTick: (rem) => updateStatus(`风控冷却倒计时：剩余 ${formatDuration(rem / 1000)}…`),
      });
      if (isCancelled()) {
        updateStatus('已取消批量下载');
        return { ok: false, cancelled: true, summary: { ...bs } };
      }
      removeLS(coolKey);
      bs.riskState = 'normal';
    }

    // 2) 询问文件夹授权（仅浏览器支持 File System Access 且未询问过时）
    if (!opts.skipDirPicker) {
      await ensureSaveDirectory(rt);
    }

    const qnPref = opts.qn != null ? Number(opts.qn) : Number(getBatchQn() || 0);
    const targetQn = qnPref > 0 ? qnPref : await (opts.readQualityFn || readPlayerQuality)();
    const baseDelaySec = opts.delaySec != null ? Number(opts.delaySec) : getBatchDelay();
    const prefCodec = opts.prefCodec || getPrefCodec();
    const prefAudio = opts.prefAudio || getPrefAudio();
    const template = opts.filenameTemplate || getFilenameTemplate();
    const upName = opts.upName || state?.videoData?.owner?.name || '';
    const mergeEnabled = opts.mergeEnabled != null ? !!opts.mergeEnabled : isMergeEnabled();
    const audioOnly = !!opts.audioOnly;
    const includeSidecar = !!opts.includeSidecar;
    const startIndex = Math.max(0, Number(opts.startIndex) || 0);
    const persistCheckpoint = opts.enableCheckpoint !== false;

    if (persistCheckpoint) {
      await saveQueueCheckpoint({
        bucketKey: resolvedBucket,
        sourceLabel: opts.sourceLabel || upName || resolvedBucket,
        upName,
        items: queue,
        nextIndex: startIndex,
        audioOnly,
        includeSidecar,
        qn: targetQn,
      }).catch(() => {});
    }
    const waitInterEpisode = async (ms, tickCb) => {
      if (typeof opts.sleepFn === 'function') {
        await opts.sleepFn(ms);
        return;
      }
      await cancellableSleep(ms, { isCancelled, signal, onTick: tickCb });
    };

    let consecutiveFail = 0;

    const sleepAfterEpisode = async (index, slowed) => {
      if (index + 1 >= queue.length || isCancelled()) return;
      const jitter = typeof opts.sleepFn === 'function' ? 1 : 0.85 + Math.random() * 0.45;
      const mult = slowed ? 3 : 1;
      const sleepMs = Math.round(baseDelaySec * mult * 1000 * jitter);
      if (sleepMs > 0) {
        await waitInterEpisode(sleepMs, (rem) =>
          updateStatus(
            `${slowed ? '风控自适应降速（3×间隔）· ' : ''}已完成 ${bs.okCount}/${queue.length}，等待下一集 (${Math.ceil(rem / 1000)}s)…`
          )
        );
      }
    };

    for (let i = startIndex; i < queue.length; i++) {
      // 暂停门控
      if (bs.paused && !isCancelled()) {
        updateStatus(`已暂停（已完成 ${bs.okCount}，跳过 ${bs.skipCount}，失败 ${bs.failCount}）`);
        opts.onUiSync?.({ ...bs });
        await waitIfPaused(bs);
        if (!isCancelled()) opts.onUiSync?.({ ...bs });
      }
      if (isCancelled()) break;

      const ep = queue[i];
      bs.currentIndex = i + 1;
      bs.totalCount = queue.length;

      // 冻结序号索引：防止多P splice 导致后续条目序号漂移（重试也沿用原序号）
      if (ep.idx == null) ep.idx = i + 1;

      const epStart = Date.now();
      const totalForPad = Math.max(queue.length, ep.idx);
      const indexStr = formatEpisodeIndex(ep.idx, totalForPad);

      // 按需展开多P（chk: 1 或缺失 cid 且非番剧）
      if ((!ep.cid || ep.chk) && ep.bvid && !ep.isBangumi) {
        updateStatus(`[${i + 1}/${queue.length}] 正在解析分P：${ep.title || ep.bvid}…`);
        let pageRes;
        try {
          pageRes = await fetchVideoPages(ep.bvid, { fetchFn: opts.fetchFn, signal });
        } catch (err) {
          if (isCancelled() || err?.name === 'AbortError') break;
          pageRes = { ok: false, pages: [] };
        }
        if (isCancelled()) break;
        const pages = Array.isArray(pageRes) ? pageRes : pageRes?.pages || [];
        if (pages.length > 0) {
          ep.cid = pages[0].cid;
          ep.page = pages[0].page || 1;
          ep.part = pages[0].part || '';
          ep.chk = 0;
          if (pages.length > 1) {
            const baseTitle = ep.title || ep.bvid;
            ep.title = formatPartTitle(baseTitle, pages[0].page || 1, pages[0].part || '');
            // 子分P继承主条目 idx（以 _P2/_P3 区分），避免与后续已冻结的队列序号撞号
            const extraEps = pages.slice(1).map((p) => ({
              aid: ep.aid,
              bvid: ep.bvid,
              cid: p.cid,
              idx: ep.idx,
              page: p.page || 1,
              part: p.part || '',
              title: formatPartTitle(baseTitle, p.page || 1, p.part || ''),
            }));
            queue.splice(i + 1, 0, ...extraEps);
            bs.totalCount = queue.length;
          }
        }
      }

      if (!ep.cid) {
        bs.failCount++;
        bs.otherFailCount++;
        bs.failLog.push(`${indexStr} ${ep.title || ep.bvid}: 缺少 cid`);
        bs.failItems.push(ep);
        opts.onItemUpdate?.(ep, 'fail', '缺少 cid');
        continue;
      }

      // 三桶合并查重：已下载则跳过
      if (!opts.forceRedownload && isCidDone(resolvedBucket, ep.cid, state)) {
        bs.skipCount++;
        opts.onItemUpdate?.(ep, 'skip', '已下载');
        updateStatus(`[${i + 1}/${queue.length}] 跳过已下载：${ep.title}`);
        continue;
      }

      const etaSec = estimateRemainingSeconds(queue.length - i, baseDelaySec, bs);
      updateStatus(`[${i + 1}/${queue.length}] 获取流：${ep.title}（预计剩 ${formatDuration(etaSec)}）`);
      opts.onItemUpdate?.(ep, 'running', '获取播放地址…');

      const fetchInfo = async () => {
        if (ep.isCheese) {
          return await fetchCheesePlayurl(ep.aid, ep.ep_id, ep.cid, targetQn, {
            fetchFn: opts.fetchFn,
            signal,
            prefCodec,
            prefAudio,
            silent: true,
            initialState: state,
          });
        }
        if (ep.isBangumi) {
          return await fetchBangumiPlayurl(ep.ep_id, ep.cid, targetQn, {
            fetchFn: opts.fetchFn,
            signal,
            prefCodec,
            prefAudio,
            silent: true,
            initialState: state,
          });
        }
        return await fetchPlayurl(ep.aid, ep.bvid, ep.cid, targetQn, {
          fetchFn: opts.fetchFn,
          signal,
          prefCodec,
          prefAudio,
          silent: true,
          initialState: state,
        });
      };

      let playInfo;
      try {
        playInfo = await fetchInfo();
      } catch (err) {
        if (isCancelled() || err?.name === 'AbortError') break;
        playInfo = { code: ERROR_CODES.FAILED_TO_FETCH, message: err?.message || String(err) };
      }
      if (isCancelled()) break;

      if (!playInfo || playInfo.code !== ERROR_CODES.OK || (!playInfo.dash && !playInfo.durl?.length)) {
        const msg = playInfo?.message || `错误码 ${playInfo?.code}`;
        const tax = classifyBatchFailure(playInfo, msg);
        const isVip = tax.kind === 'vip';
        bs.failCount++;
        if (isVip) bs.vipFailCount++;
        else bs.otherFailCount++;
        bs.failLog.push(`${indexStr} ${ep.title}: ${msg}`);
        bs.failItems.push(ep);
        // 失败仅撤回当前入口桶记账
        unmarkCidDone(resolvedBucket, ep.cid);
        opts.onItemUpdate?.(ep, 'fail', msg);

        if (tax.countsTowardRisk) {
          consecutiveFail++;
          if (consecutiveFail >= 3) {
            bs.riskState = 'cooldown';
            setLSJson(coolKey, Date.now());
            updateStatus(`连续 ${consecutiveFail} 集获取失败，疑似触发风控，已暂停并写入 5 分钟冷却`);
            break;
          }
          if (consecutiveFail >= 2) {
            bs.riskState = 'slowdown';
            opts.onUiSync?.({ ...bs });
            updateStatus(`连续 ${consecutiveFail} 集获取失败，自动降速至 3× 间隔保护账号…`);
          }
        }
        // Spec S6 修复：失败 1–2 次绝不跳过集间休眠（连续失败 >=2 时按 3× 间隔放慢）
        await sleepAfterEpisode(i, consecutiveFail >= 2);
        continue;
      }

      // 渲染安全文件名
      const renderedName = applyFilenameTemplate(
        template,
        {
          index: ep.idx,
          indexStr,
          total: totalForPad,
          title: ep.title || ep.bvid || `ep_${ep.cid}`,
          bvid: ep.bvid || '',
          aid: ep.aid || '',
          cid: ep.cid || '',
          page: ep.page || 1,
          part: ep.part || ep.title || '',
          up: upName,
          qn: playInfo.qualityDescription || String(targetQn),
          codec: playInfo.dash?.video?.codecShort || '',
        },
        180
      );

      const meta = {
        cid: ep.cid,
        bvid: ep.bvid || '',
        aid: ep.aid || 0,
        title: ep.title || renderedName,
        up: upName,
        qn: playInfo.qualityDescription || String(targetQn),
        codec: playInfo.dash?.video?.codecShort || '',
        bucketKey: resolvedBucket,
      };

      let epRes;
      if (audioOnly && playInfo.dash?.audio) {
        const audioStream = playInfo.dash.audio;
        const ext = audioStream.kind === 'flac' ? '.flac' : '.m4a';
        epRes = await downloadSingleStream(audioStream, renderedName, {
          rt,
          ext,
          signal,
          isCancelled,
          fetchFn: opts.fetchFn,
          containerEl: opts.containerEl,
          partialOwner: `${ep.bvid || ep.aid}|${ep.cid}|audio|${audioStream.id || 0}`,
          meta: { ...meta, codec: audioStream.label || 'AUDIO' },
          historyMode: 'audio',
          onRefreshUrl: async () => (await fetchInfo())?.dash?.audio,
          label: '纯音频',
          onStatus: (s) => {
            updateStatus(`[${i + 1}/${queue.length}] ${ep.title} · ${s}`);
            opts.onItemUpdate?.(ep, 'running', s);
          },
          onProgress: (p) => opts.onProgress?.(ep, p, { ...bs }),
        });
      } else if (playInfo.dash && playInfo.dash.video && playInfo.dash.audio) {
        const ownerKey = `${ep.bvid || ep.aid}|${ep.cid}|${playInfo.dash.video.id || targetQn}|${playInfo.dash.video.codecid || 0}`;
        epRes = await mergeAndSaveEpisode([playInfo.dash.video, playInfo.dash.audio], renderedName, {
          rt,
          signal,
          isCancelled,
          fetchFn: opts.fetchFn,
          mergeEnabled,
          containerEl: opts.containerEl,
          partialOwner: ownerKey,
          meta,
          onRefreshVideoUrl: async () => (await fetchInfo())?.dash?.video,
          onRefreshAudioUrl: async () => (await fetchInfo())?.dash?.audio,
          onStatus: (s) => {
            updateStatus(`[${i + 1}/${queue.length}] ${ep.title} · ${s}`);
            opts.onItemUpdate?.(ep, 'running', s);
          },
          onProgress: (p) => opts.onProgress?.(ep, p, { ...bs }),
        });
      } else if (Array.isArray(playInfo.durl) && playInfo.durl.length > 0) {
        // durl 单段或多段全部支持，且多段严格逐段串行
        let allSegOk = true;
        let lastSegErr = '';
        let cancelledSeg = false;
        let totalSegSize = 0;
        for (let sIdx = 0; sIdx < playInfo.durl.length; sIdx++) {
          if (isCancelled()) {
            cancelledSeg = true;
            break;
          }
          const seg = playInfo.durl[sIdx];
          const segName =
            playInfo.durl.length > 1 ? sanitizeFilename(`${renderedName}_分段${sIdx + 1}`, 185) : renderedName;
          const r = await downloadSingleStream(seg, segName, {
            rt,
            signal,
            isCancelled,
            fetchFn: opts.fetchFn,
            containerEl: opts.containerEl,
            partialOwner: `${ep.bvid || ep.aid}|${ep.cid}|${targetQn}|${sIdx}`,
            recordHistory: false,
            historyMode: 'durl',
            meta,
            onRefreshUrl: async () => (await fetchInfo())?.durl?.[sIdx],
            label: playInfo.durl.length > 1 ? `分段${sIdx + 1}/${playInfo.durl.length}` : '下载中',
            onStatus: (s) => {
              updateStatus(`[${i + 1}/${queue.length}] ${ep.title} · ${s}`);
              opts.onItemUpdate?.(ep, 'running', s);
            },
            onProgress: (p) => opts.onProgress?.(ep, p, { ...bs }),
          });
          if (r.cancelled) {
            cancelledSeg = true;
            break;
          }
          if (!r.ok) {
            allSegOk = false;
            lastSegErr = r.error || '分段下载失败';
            break;
          }
          totalSegSize += r.size || 0;
        }
        if (!cancelledSeg && allSegOk) {
          addHistoryRecord({ ...meta, size: totalSegSize, mode: 'durl' });
        }
        epRes = cancelledSeg
          ? { ok: false, cancelled: true }
          : allSegOk
            ? { ok: true, mode: 'durl', size: totalSegSize }
            : { ok: false, error: lastSegErr };
      } else {
        epRes = { ok: false, error: '无可用音视频流' };
      }

      // 用户主动取消：绝不计入失败，也不撤回已有成功账本
      if (epRes?.cancelled || isCancelled()) {
        opts.onItemUpdate?.(ep, 'cancelled', '已取消');
        break;
      }

      if (epRes?.ok) {
        consecutiveFail = 0;
        if (bs.riskState === 'slowdown') {
          bs.riskState = 'normal';
          opts.onUiSync?.({ ...bs });
        }
        bs.okCount++;
        if (epRes.mode === 'split') bs.splitCount++;
        markCidDone(resolvedBucket, ep.cid);
        recordEpisodeDuration(Date.now() - epStart, bs);
        // FSA 门控下的伴生媒体打包（仅用户显式勾选且已授权目录时串行写入，杜绝浏览器弹窗风暴）
        if (includeSidecar && rt.dir && !isCancelled()) {
          updateStatus(`[${i + 1}/${queue.length}] ${ep.title} · 写入伴生媒体(NFO/封面/弹幕/字幕)…`);
          await writeEpisodeSidecars(rt.dir, renderedName, ep, {
            upName,
            album: opts.sourceLabel || upName,
            fetchFn: opts.fetchFn,
            signal,
          }).catch(() => {});
        }
        if (persistCheckpoint) {
          await advanceQueueCheckpoint(i + 1).catch(() => {});
        }
        opts.onItemUpdate?.(ep, 'done', epRes.mode === 'split' ? '已分开保存' : audioOnly ? '已提取音频' : '已完成');
      } else {
        bs.failCount++;
        bs.otherFailCount++;
        const errText = epRes?.error || '下载失败';
        bs.failLog.push(`${indexStr} ${ep.title}: ${errText}`);
        bs.failItems.push(ep);
        unmarkCidDone(resolvedBucket, ep.cid);
        opts.onItemUpdate?.(ep, 'fail', errText);
        consecutiveFail++;
        if (consecutiveFail >= 3) {
          bs.riskState = 'cooldown';
          setLSJson(coolKey, Date.now());
          updateStatus(`连续 ${consecutiveFail} 集下载失败，已暂停并进入 5 分钟冷却`);
          break;
        }
        if (consecutiveFail >= 2) {
          bs.riskState = 'slowdown';
          opts.onUiSync?.({ ...bs });
          updateStatus(`连续 ${consecutiveFail} 集下载失败，自动降速至 3× 间隔保护账号…`);
        }
      }

      // 集间人类节拍间隔（含随机抖动，连续失败 >=2 时自动拉长至 3× 间隔，可被取消/暂停即时中断）
      await sleepAfterEpisode(i, consecutiveFail >= 2);
    }

    const cancelled = isCancelled();
    if (persistCheckpoint && (cancelled || bs.failCount === 0)) {
      await clearQueueCheckpoint().catch(() => {});
    }
    const parts = [
      cancelled ? '批量下载已取消' : '批量下载结束',
      `成功 ${bs.okCount}`,
      bs.splitCount ? `含分开保存 ${bs.splitCount}` : '',
      bs.skipCount ? `跳过 ${bs.skipCount}` : '',
      bs.failCount ? `失败 ${bs.failCount}` : '',
    ].filter(Boolean);
    const summaryText = parts.join(' · ');
    updateStatus(summaryText);
    log('[batch]', summaryText);
    return {
      ok: !cancelled && bs.failCount === 0,
      cancelled,
      summary: {
        ok: bs.okCount,
        split: bs.splitCount,
        skip: bs.skipCount,
        fail: bs.failCount,
        vipFail: bs.vipFailCount,
        otherFail: bs.otherFailCount,
        failLog: [...bs.failLog],
        failItems: [...bs.failItems],
        bucketKey: resolvedBucket,
      },
    };
  } finally {
    finishBatchOperation(bs);
    lock.release();
    opts.onUiSync?.({ ...bs });
  }
}

/** 合集 / 多P / 番剧批量入口（原 Dx） */
export async function startCollectionBatch(opts = {}) {
  const state = opts.state || globalThis.window?.__INITIAL_STATE__;
  const items = opts.items || expandCollection(state);
  if (!items.length) {
    opts.onStatus?.('当前页面未检测到合集、多P或番剧分集列表');
    return { ok: false, empty: true };
  }
  const bucketKey = resolveBucketKey(items, opts.bucketKey, state);
  return await runBatchQueue(items, bucketKey, opts);
}

/**
 * UP 主全部视频批量入口（原 Dv）
 * 彻底修复 P0-1：listing 阶段设置 phase='listing'，拉表完成后通过 fromListing: true 无缝交接给 runBatchQueue，
 * 或在交互模式下交由队列选择器确认；若拉表为空/冷却/取消，finally 确保彻底复位 batchState.running！
 */
export async function startUpBatch(opts = {}) {
  const bs = opts.bs || batchState;
  const state = opts.state || globalThis.window?.__INITIAL_STATE__;
  if (bs.running) {
    opts.onStatus?.('已有批量任务正在运行');
    return { ok: false, busy: true };
  }

  const mid = opts.mid || state?.videoData?.owner?.mid;
  const upName = opts.upName || state?.videoData?.owner?.name || 'UP主';
  if (!mid) {
    opts.onStatus?.('未获取到当前视频的 UP 主 UID');
    return { ok: false, error: 'missing-mid' };
  }

  // Spec S6 / 多标签防风控：拉表阶段（最多 40 页）即持有跨标签互斥锁，并在直接交接下载时全程保锁
  const lock = opts.skipTabLock ? { acquired: true, release: () => {} } : await acquireBatchLock();
  if (!lock.acquired) {
    opts.onStatus?.('另一个 B 站标签页正在执行批量拉表或下载，为防触发风控已阻止并发启动');
    return { ok: false, locked: true };
  }

  const ac = beginBatchOperation('listing', bs);
  const signal = ac?.signal || null;
  const isCancelled = () => !!(bs.cancel || signal?.aborted);
  opts.onUiSync?.({ ...bs });

  let handoffToRun = false;
  try {
    opts.onStatus?.(`正在获取 ${upName} 的投稿列表（可随时点击取消）…`);
    const list = await fetchUpVideoList(
      mid,
      (msg) => opts.onStatus?.(`获取列表：${msg.trim()}`),
      opts.keyword || '',
      {
        fetchFn: opts.fetchFn,
        sleepFn: opts.sleepFn,
        delaySec: opts.delaySec,
        isCancelled,
        signal,
      }
    );

    bs.lastUplist = {
      mid,
      upName,
      keyword: opts.keyword || '',
      got: list.length,
      expected: list.expected || list.length,
      missing: Math.max(0, (list.expected || list.length) - list.length),
      partial: !!list.partial,
      cached: !!list.cached,
      cool: !!list.cool,
      coolWait: list.coolWait || 0,
      cacheTs: list.cacheTs || 0,
    };
    opts.onUpIntegrity?.(bs.lastUplist);

    if (isCancelled()) {
      opts.onStatus?.('已取消拉取 UP 主投稿列表');
      return { ok: false, cancelled: true, uplist: bs.lastUplist };
    }

    if (list.cool && list.length === 0) {
      opts.onStatus?.(`请求过于频繁，冷却中（剩 ${formatDuration(list.coolWait || 900)}），请稍后再试`);
      return { ok: false, cool: true, uplist: bs.lastUplist };
    }

    if (list.length === 0) {
      opts.onStatus?.(`未获取到 ${upName} 的视频列表`);
      return { ok: false, empty: true, uplist: bs.lastUplist };
    }

    // Spec S10 缓存/部分列表二次确认：交互模式移交队列前或直接执行前需经用户确认，防止误下残缺清单
    if (list.cached || list.partial) {
      const confirmFn =
        typeof opts.confirmFn === 'function'
          ? opts.confirmFn
          : typeof opts.onListReady !== 'function' && typeof globalThis.window?.confirm === 'function'
            ? (m) => globalThis.window.confirm(m)
            : null;
      if (confirmFn) {
        const missing = Math.max(0, (list.expected || list.length) - list.length);
        const cacheAge = list.cacheTs ? new Date(list.cacheTs).toLocaleString() : '刚刚';
        const kindLabel = list.cached ? '本地缓存' : '部分抓取';
        const promptMsg = `当前列表为${kindLabel}（预期 ${list.expected || list.length} / 实际 ${list.length} / 缺 ${missing}，缓存时间：${cacheAge}）。是否继续下载该不完整列表？`;
        if (!confirmFn(promptMsg)) {
          opts.onStatus?.('已取消下载不完整列表，可稍候点击「重抓完整列表」');
          return { ok: false, cancelled: true, uplist: bs.lastUplist };
        }
      }
    }

    // 若 UI 提供了队列选择器钩子，先移交用户勾选子集再启动下载
    if (typeof opts.onListReady === 'function') {
      bs.pendingQueue = {
        items: list,
        bucketKey: `up${mid}`,
        sourceLabel: `${upName} 全部投稿（${list.length} 个）`,
        upName,
        uplist: bs.lastUplist,
      };
      finishBatchOperation(bs);
      bs.phase = 'selecting';
      opts.onUiSync?.({ ...bs });
      opts.onListReady(bs.pendingQueue);
      return { ok: true, selecting: true, count: list.length, uplist: bs.lastUplist };
    }

    // 直接无缝交接给 runBatchQueue（修复 P0-1：fromListing=true 绝不死锁，且复用当前跨标签锁）
    handoffToRun = true;
    return await runBatchQueue(list, `up${mid}`, {
      ...opts,
      upName,
      fromListing: true,
      skipTabLock: true,
    });
  } finally {
    if (!handoffToRun && bs.running) {
      finishBatchOperation(bs);
      opts.onUiSync?.({ ...bs });
    }
    lock.release();
  }
}
