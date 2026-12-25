// OPFS 合并中转临时文件管理（引用计数生命周期对齐 Blob 600s TTL + 释放后 <=5s 回收 + 入口清扫 >10min 残留）

import { LIMITS } from '../shared/constants.js';

const OPFS_TMP_RE = /^bh[0-9a-z]+\.mp4$/;
const activeLeases = new Map();
let leaseSeq = 1;

export function hasOpfsSupport() {
  return !!(typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.getDirectory === 'function');
}

/** 清扫 OPFS 根目录中超过 10 分钟的 bh*.mp4 残留，防止崩溃后永久占用同源配额 */
export async function sweepStaleOpfsFiles(maxAgeMs = LIMITS.OPFS_STALE_MS) {
  if (!hasOpfsSupport()) return 0;
  let removed = 0;
  try {
    const root = await navigator.storage.getDirectory();
    if (!root || typeof root.values !== 'function') return 0;
    const now = Date.now();
    for await (const handle of root.values()) {
      if (!handle?.name || !OPFS_TMP_RE.test(handle.name)) continue;
      // 跳过仍在活跃引用计数内的临时文件
      let inUse = false;
      for (const entry of activeLeases.values()) {
        if (entry.name === handle.name && entry.refs > 0) {
          inUse = true;
          break;
        }
      }
      if (inUse) continue;
      if (handle.kind !== 'file') continue;
      try {
        const file = await /** @type {any} */ (handle).getFile();
        if (now - (file.lastModified || 0) > maxAgeMs) {
          await root.removeEntry(handle.name).catch(() => {});
          removed++;
        }
      } catch {}
    }
  } catch {}
  return removed;
}

export function scheduleOpfsRemoval(root, filename, delayMs = 2_000) {
  const timer = setTimeout(() => {
    try {
      const p = root?.removeEntry?.(filename);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  }, Math.max(0, Number(delayMs) || 0));
  /** @type {any} */ (timer)?.unref?.();
  return timer;
}

/** 注册一条引用计数 OPFS 临时文件租约（保底超时对齐 BLOB_TTL_MS + 5s，消灭 120s vs 600s 死链窗口） */
export function registerOpfsLease(root, filename, safetyTtlMs = LIMITS.BLOB_TTL_MS + 5_000) {
  const token = `opfs_${leaseSeq++}`;
  const entry = {
    token,
    root,
    name: filename,
    refs: 1,
    removed: false,
    safetyTimer: null,
  };
  entry.safetyTimer = setTimeout(() => {
    forceRemoveLease(token);
  }, Math.max(1000, Number(safetyTtlMs) || LIMITS.BLOB_TTL_MS + 5_000));
  entry.safetyTimer?.unref?.();
  activeLeases.set(token, entry);
  return token;
}

function forceRemoveLease(token) {
  const entry = activeLeases.get(token);
  if (!entry || entry.removed) return false;
  entry.removed = true;
  entry.refs = 0;
  if (entry.safetyTimer != null) {
    clearTimeout(entry.safetyTimer);
    entry.safetyTimer = null;
  }
  activeLeases.delete(token);
  try {
    const p = entry.root?.removeEntry?.(entry.name);
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
  return true;
}

export function retainOpfsLease(token) {
  const entry = activeLeases.get(token);
  if (!entry || entry.removed) return false;
  entry.refs++;
  return true;
}

/** 释放 OPFS 租约引用；计数归零后于 <=5s（默认 100ms）内立即异步清理磁盘文件 */
export function releaseOpfsLease(token, delayMs = 100) {
  const entry = activeLeases.get(token);
  if (!entry || entry.removed) return false;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs > 0) return false;
  if (entry.safetyTimer != null) {
    clearTimeout(entry.safetyTimer);
    entry.safetyTimer = null;
  }
  const wait = Math.min(4_500, Math.max(0, Number(delayMs) || 0));
  if (wait === 0) {
    return forceRemoveLease(token);
  }
  entry.safetyTimer = setTimeout(() => {
    forceRemoveLease(token);
  }, wait);
  entry.safetyTimer?.unref?.();
  return true;
}

export function releaseAllOpfsLeases() {
  let count = 0;
  for (const token of [...activeLeases.keys()]) {
    if (forceRemoveLease(token)) count++;
  }
  return count;
}

export function getActiveOpfsLeaseCount() {
  return activeLeases.size;
}

/**
 * 逐块写入 OPFS 临时文件并返回受引用计数保护的 File（由 Blob URL 回收回调在 <=5s 内释放）
 * @param {any[]} parts
 * @param {Record<string, any>} [opts]
 */
export async function writePartsToOpfs(parts, opts = {}) {
  const { vCut, onProgress, onVideoReleased, consumeParts = false, signal } = opts;
  if (!hasOpfsSupport()) return null;
  await sweepStaleOpfsFiles();
  const root = await navigator.storage.getDirectory();
  const tempName = 'bh' + Math.random().toString(36).slice(2) + '.mp4';
  const fh = await root.getFileHandle(tempName, { create: true });
  const writable = await fh.createWritable();

  let success = false;
  try {
    const cut = vCut || parts.length;
    for (let i = 0; i < parts.length; i++) {
      if (signal?.aborted) throw new Error('已取消');
      const chunk = parts[i];
      if (onProgress) onProgress(i + 1, parts.length);
      if (chunk) await writable.write(chunk);
      if (consumeParts) parts[i] = null;
      if (consumeParts && i + 1 === cut && onVideoReleased) {
        onVideoReleased();
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    await writable.close();
    success = true;
    const file = await fh.getFile();
    const opfsToken = registerOpfsLease(root, tempName, LIMITS.BLOB_TTL_MS + 5_000);
    return {
      file,
      root,
      name: tempName,
      opfsToken,
      release: (delayMs = 100) => releaseOpfsLease(opfsToken, delayMs),
    };
  } catch (err) {
    if (!success) {
      try { await writable.abort(); } catch {}
      try { await root.removeEntry(tempName); } catch {}
    }
    throw err;
  }
}
