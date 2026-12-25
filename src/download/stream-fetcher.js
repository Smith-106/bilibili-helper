// 核心流式拉取器：Range 206 断点续传、20s 卡死超时、AbortController 秒级中断、
// 备用 CDN (backup_url) 自动故障转移、403/410 URL 刷新回调、EWMA 实时网速/ETA 与 250ms 进度节流

import { LIMITS } from '../shared/constants.js';
import { log } from '../shared/logger.js';
import { cancellableSleep, isHttpUrl, isOomErrorMessage, normalizeHttpsUrl } from '../shared/utils.js';
import { runtime } from '../state/runtime-store.js';
import { shouldUseNoHold } from '../media/memory-guard.js';
import {
  buildPartialKey,
  clearPartialBytes,
  getPartialBytes,
  savePartialBytes,
} from '../persistence/partial-store.js';

function isAbortError(err, signal) {
  return !!(
    signal?.aborted ||
    err?.name === 'AbortError' ||
    /aborted|已取消/i.test(String(err?.message || ''))
  );
}

/** 构造候选 URL 队列（主链接 + 全部有效 backup_url，去重） */
function collectCandidateUrls(item) {
  const list = [];
  const push = (u) => {
    const clean = normalizeHttpsUrl(u);
    if (isHttpUrl(clean) && !list.includes(clean)) list.push(clean);
  };
  if (typeof item === 'string') {
    push(item);
  } else if (item && typeof item === 'object') {
    push(item.url || item.base_url || item.baseUrl);
    for (const b of item.backups || item.backup_url || item.backupUrl || []) push(b);
  }
  return list;
}

/**
 * 带断点续传、CDN 故障转移与实时网速估算的流式下载器。
 * 返回：{ ok, u8?, blob?, spilled?, size, cancelled?, error?, url? }
 */
export async function fetchStreamWithResume(item, onProgress, opts = {}) {
  const rt = opts.rt || runtime;
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const signal = opts.signal || null;
  const isCancelled = opts.isCancelled || (() => !!signal?.aborted);
  const maxAttempts = opts.maxAttempts ?? 5;
  const stallMs = opts.stallMs ?? LIMITS.STALL_MS;
  const onRefreshUrl = typeof opts.onRefreshUrl === 'function' ? opts.onRefreshUrl : null;

  let urls = collectCandidateUrls(item);
  if (urls.length === 0) {
    return { ok: false, error: '无效的下载链接（非 HTTP/HTTPS）' };
  }

  let urlIndex = 0;
  let refreshedOnce = false;
  let totalBytes = Number(item?.size || opts.expectedSize || 0);
  let received = 0;

  // 若开启磁盘溢写且存在历史断点记录，尝试从已有局部文件续传
  const spillDir = opts.spillTo || rt.spillTo || null;
  const spillName = opts.spillName || rt.spillName || '';
  const partialOwner = opts.partialOwner || rt.partialOwner || '';
  const partialKey = spillName ? buildPartialKey(partialOwner, spillName) : '';
  let writable = null;
  let spilled = false;

  if (spillDir && spillName) {
    const prevBytes = getPartialBytes(partialKey);
    try {
      const fh = await spillDir.getFileHandle(spillName, { create: true });
      if (prevBytes > 0) {
        const existing = await fh.getFile();
        if (existing.size >= prevBytes) {
          received = prevBytes;
        }
      }
      writable = await fh.createWritable({ keepExistingData: received > 0 });
      if (received > 0) await writable.seek(received);
      spilled = true;
    } catch {
      writable = null;
      spilled = false;
      received = 0;
    }
  }

  const chunks = [];
  let noHoldMode = !!opts.noHold;
  let lastProgressAt = 0;
  let ewmaSpeed = 0;
  let lastSampleAt = Date.now();
  let lastSampleBytes = received;

  const emitProgress = (force = false, phase = 'downloading') => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastProgressAt < 250) return;
    const dt = Math.max(1, now - lastSampleAt) / 1000;
    const dBytes = Math.max(0, received - lastSampleBytes);
    const instSpeed = dBytes / dt;
    if (dBytes > 0) {
      ewmaSpeed = ewmaSpeed > 0 ? ewmaSpeed * 0.7 + instSpeed * 0.3 : instSpeed;
    }
    lastSampleAt = now;
    lastSampleBytes = received;
    lastProgressAt = now;
    const eta = totalBytes > received && ewmaSpeed > 0 ? Math.ceil((totalBytes - received) / ewmaSpeed) : 0;
    try {
      onProgress({ received, total: totalBytes, speed: ewmaSpeed, eta, phase });
    } catch {}
  };

  let lastError = null;
  let reset416Used = false;
  let cdnFailoversUsed = 0;
  let initialEtag = '';
  let initialLastModified = '';
  let establishedTotal = 0;
  let integrityResets = 0;

  const normalizeEtag = (val) => {
    const s = String(val || '').trim();
    if (!s || /^W\//i.test(s)) return '';
    return s;
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (isCancelled()) {
      if (writable) {
        try { await writable.abort(); } catch {}
        clearPartialBytes(partialKey);
      }
      return { ok: false, cancelled: true, size: received };
    }

    const activeUrl = urls[urlIndex % urls.length];
    const attemptAbort = typeof AbortController === 'function' ? new AbortController() : null;
    let stallTimer = null;
    let timedOut = false;

    const onParentAbort = () => {
      try { attemptAbort?.abort(new Error('已取消')); } catch {}
    };
    if (signal) {
      if (signal.aborted) {
        if (writable) {
          try { await writable.abort(); } catch {}
          clearPartialBytes(partialKey);
        }
        return { ok: false, cancelled: true, size: received };
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }

    const resetStall = () => {
      if (stallTimer != null) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        timedOut = true;
        try { attemptAbort?.abort(new Error('下载超时（20秒无数据）')); } catch {}
      }, stallMs);
    };

    try {
      const headers = {};
      if (received > 0) {
        headers.Range = `bytes=${received}-`;
        if (initialEtag) headers['If-Range'] = initialEtag;
        else if (initialLastModified) headers['If-Range'] = initialLastModified;
      }

      resetStall();
      const resp = await fetchFn(activeUrl, {
        headers,
        signal: attemptAbort?.signal,
        referrerPolicy: 'no-referrer-when-downgrade',
      });

      // 416 Range Not Satisfiable：重置偏移从 0 重新拉取（不消耗 attempt 预算，最多 1 次）
      if (resp.status === 416) {
        if (stallTimer != null) clearTimeout(stallTimer);
        received = 0;
        chunks.length = 0;
        initialEtag = '';
        initialLastModified = '';
        establishedTotal = 0;
        if (writable) {
          try { await writable.seek(0); await writable.truncate(0); } catch {}
        }
        clearPartialBytes(partialKey);
        if (!reset416Used) {
          reset416Used = true;
          attempt--;
        }
        continue;
      }

      // 403 / 410：先切换备用 CDN，全部耗尽后再触发 URL 刷新回调一次（均确保至少发起一次真实拉取）
      if (resp.status === 403 || resp.status === 410) {
        if (stallTimer != null) clearTimeout(stallTimer);
        if (urlIndex + 1 < urls.length && cdnFailoversUsed < urls.length + 2) {
          urlIndex++;
          cdnFailoversUsed++;
          attempt--;
          log(`CDN 返回 ${resp.status}，切换备用节点 (${urlIndex + 1}/${urls.length})`);
          continue;
        }
        if (onRefreshUrl && !refreshedOnce) {
          refreshedOnce = true;
          log(`链接返回 ${resp.status}，尝试重新获取最新播放地址…`);
          const fresh = await onRefreshUrl();
          const freshUrls = collectCandidateUrls(fresh);
          if (freshUrls.length > 0) {
            urls = freshUrls;
            urlIndex = 0;
            attempt--;
            continue;
          }
        }
        throw new Error(`HTTP ${resp.status}`);
      }

      if (!resp.ok && resp.status !== 206) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const respEtag = normalizeEtag(resp.headers?.get?.('etag'));
      const respLastMod = String(resp.headers?.get?.('last-modified') || '').trim();
      const cr = resp.headers?.get?.('content-range');
      let respTotal = 0;
      if (cr) {
        const m = cr.match(/\/(\d+)$/);
        if (m) respTotal = Number(m[1]);
      } else {
        const cl = Number(resp.headers?.get?.('content-length') || 0);
        if (cl > 0) respTotal = resp.status === 206 ? received + cl : cl;
      }

      // 跨 CDN Range 续传一致性守卫：ETag 或声明总长与先前分片不一致时，丢弃旧分片从 0 重拉，杜绝静默字节错拼
      if (received > 0 && resp.status === 206) {
        const etagMismatch = !!(initialEtag && respEtag && respEtag !== initialEtag);
        const totalMismatch = !!(establishedTotal > 0 && respTotal > 0 && respTotal !== establishedTotal);
        if (etagMismatch || totalMismatch) {
          if (stallTimer != null) clearTimeout(stallTimer);
          try { await resp.body?.cancel?.(); } catch {}
          log(
            `跨 CDN 续传校验不一致（${etagMismatch ? 'ETag 变更' : '文件总长变更'}），放弃半截缓存并从 0 重新拉取`
          );
          received = 0;
          chunks.length = 0;
          initialEtag = '';
          initialLastModified = '';
          establishedTotal = 0;
          if (writable) {
            try { await writable.seek(0); await writable.truncate(0); } catch {}
          }
          clearPartialBytes(partialKey);
          if (integrityResets < 2) {
            integrityResets++;
            attempt--;
            continue;
          }
          throw new Error('CDN 续传校验多次不一致，已中止防止损坏');
        }
      }

      // 若请求了 Range 但服务端返回 200（不支持续传或 If-Range 未命中），复位缓冲从 0 接收
      if (received > 0 && resp.status === 200) {
        received = 0;
        chunks.length = 0;
        if (writable) {
          try { await writable.seek(0); await writable.truncate(0); } catch {}
        }
        clearPartialBytes(partialKey);
      }

      if (respEtag && !initialEtag) initialEtag = respEtag;
      if (respLastMod && !initialLastModified) initialLastModified = respLastMod;
      if (respTotal > 0) {
        totalBytes = respTotal;
        if (!establishedTotal) establishedTotal = respTotal;
      }

      if (!resp.body || typeof resp.body.getReader !== 'function') {
        const buf = new Uint8Array(await resp.arrayBuffer());
        if (stallTimer != null) clearTimeout(stallTimer);
        if (writable) {
          await writable.write(buf);
          await writable.close();
          writable = null;
          clearPartialBytes(partialKey);
          received += buf.byteLength;
          emitProgress(true, 'done');
          return { ok: true, spilled: true, size: received, url: activeUrl };
        }
        if (chunks.length > 0) {
          chunks.push(buf);
          received += buf.byteLength;
          const merged = new Uint8Array(received);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          chunks.length = 0;
          emitProgress(true, 'done');
          return { ok: true, u8: merged, size: received, url: activeUrl };
        }
        received = buf.byteLength;
        emitProgress(true, 'done');
        return { ok: true, u8: buf, size: received, url: activeUrl };
      }

      const reader = resp.body.getReader();
      try {
        for (;;) {
          if (isCancelled()) {
            try { await reader.cancel(); } catch {}
            throw new Error('已取消');
          }
          resetStall();
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          received += value.byteLength;

          if (writable) {
            await writable.write(value);
          } else {
            chunks.push(value);
            if (!noHoldMode && opts.allowNoHold && shouldUseNoHold(received, totalBytes, rt)) {
              noHoldMode = true;
            }
          }
          emitProgress(false, 'downloading');
        }
      } finally {
        if (stallTimer != null) clearTimeout(stallTimer);
        try { reader.releaseLock?.(); } catch {}
      }

      // 校验是否截断（仅当服务端声明了有效总长时）
      if (totalBytes > 0 && received < totalBytes) {
        throw new Error(`流提前结束 (${received}/${totalBytes})`);
      }

      if (writable) {
        await writable.close();
        writable = null;
        clearPartialBytes(partialKey);
        emitProgress(true, 'done');
        return { ok: true, spilled: true, size: received, url: activeUrl };
      }

      emitProgress(true, 'done');
      if (noHoldMode) {
        const blob = new Blob(chunks, { type: 'application/octet-stream' });
        chunks.length = 0;
        return { ok: true, blob, size: received, url: activeUrl };
      }

      // 拼装连续 Uint8Array（取消检查 + OOM/RangeError 安全回退 Blob(chunks)）
      if (isCancelled()) return { ok: false, cancelled: true, size: received };
      if (chunks.length === 1) {
        return { ok: true, u8: chunks[0], size: received, url: activeUrl };
      }
      try {
        if (opts.forceAllocOom) {
          throw new RangeError('Array buffer allocation failed');
        }
        const out = new Uint8Array(received);
        let off = 0;
        for (const c of chunks) {
          if (isCancelled()) return { ok: false, cancelled: true, size: received };
          out.set(c, off);
          off += c.byteLength;
        }
        chunks.length = 0;
        return { ok: true, u8: out, size: received, url: activeUrl };
      } catch (allocErr) {
        if (allocErr instanceof RangeError || isOomErrorMessage(allocErr?.message || allocErr)) {
          log('连续内存分配受限，自动降级为分片 Blob 保存以防 OOM');
          const blob = new Blob(chunks, { type: 'application/octet-stream' });
          chunks.length = 0;
          return { ok: true, blob, noHold: true, size: received, url: activeUrl };
        }
        throw allocErr;
      }
    } catch (err) {
      if (stallTimer != null) clearTimeout(stallTimer);
      if (signal) signal.removeEventListener('abort', onParentAbort);

      if (isCancelled() || (!timedOut && isAbortError(err, signal))) {
        if (writable) {
          try { await writable.abort(); } catch {}
          clearPartialBytes(partialKey);
        }
        return { ok: false, cancelled: true, size: received };
      }

      lastError = timedOut ? new Error('下载超时（20秒无数据）') : err;

      // 优先轮换到下一个备用 CDN 节点
      if (urls.length > 1) {
        urlIndex = (urlIndex + 1) % urls.length;
        log(`拉取异常(${lastError.message})，切换备用 CDN (${urlIndex + 1}/${urls.length})，重试 ${attempt}/${maxAttempts}`);
      } else {
        log(`拉取异常(${lastError.message})，重试 ${attempt}/${maxAttempts}`);
      }

      // 写入当前已落盘断点以便重启后继续
      if (spilled && partialKey && received > 0) {
        savePartialBytes(partialKey, received);
      }

      if (attempt < maxAttempts) {
        const backoffMs = Math.min(8000, 1000 * attempt + Math.floor(Math.random() * 500));
        await cancellableSleep(backoffMs, { isCancelled, signal });
      }
    } finally {
      if (signal) signal.removeEventListener('abort', onParentAbort);
    }
  }

  // 所有重试耗尽：若有未关闭 writable，保留已有进度并记录断点
  if (writable) {
    try {
      if (received > 0 && partialKey) {
        await writable.close();
        savePartialBytes(partialKey, received);
      } else {
        await writable.abort();
      }
    } catch {}
  }

  return {
    ok: false,
    cancelled: false,
    size: received,
    error: lastError?.message || '下载失败',
  };
}
