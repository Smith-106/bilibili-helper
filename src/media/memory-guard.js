// 浏览器内存与堆压力守卫（兼容 Chromium performance.memory 与 Firefox/Safari 回退）

import { runtime } from '../state/runtime-store.js';

export function getHeapStats(perf = globalThis.performance) {
  const mem = perf?.memory;
  if (!mem || !mem.jsHeapSizeLimit) return null;
  const used = Number(mem.usedJSHeapSize || 0);
  const limit = Number(mem.jsHeapSizeLimit || 0);
  if (!(limit > 0)) return null;
  return { used, limit, ratio: used / limit, free: Math.max(0, limit - used) };
}

/** 当前 JS 堆是否已超过指定水位线（非 Chromium 返回 false，不误杀合并） */
export function isHeapTight(threshold = 0.65, perf = globalThis.performance) {
  const stats = getHeapStats(perf);
  return !!(stats && stats.ratio > threshold);
}

/** 估算一次合并/缓冲在当前堆空间内是否安全（带 1.25x 安全冗余） */
export function hasHeadroomFor(bytes, multiplier = 1.25, rt = runtime, perf = globalThis.performance) {
  const stats = getHeapStats(perf);
  const needed = Math.max(0, Number(bytes) || 0) * multiplier;
  if (stats) {
    return stats.used + needed < stats.limit * 0.7;
  }
  // 非 Chromium 无法读取实时堆上限：按 mergeMax 保守判断
  return needed <= (rt.mergeMax || 700 * 1024 * 1024);
}

/** 盲拉（无 Content-Length）时是否应立即转入 Blob/磁盘溢写以防爆内存 */
export function shouldUseNoHold(receivedBytes, totalBytes, rt = runtime, perf = globalThis.performance) {
  const stats = getHeapStats(perf);
  if (stats) {
    const projected = stats.used + Math.max(receivedBytes, totalBytes || 0);
    if (projected > stats.limit * 0.65) return true;
  }
  const holdCap = rt.mergeHold || rt.holdMax || 128 * 1024 * 1024;
  return receivedBytes > holdCap || (totalBytes > 0 && totalBytes > holdCap * 2);
}

/** 跨浏览器读取存储配额与剩余空间（Chrome / Edge / Firefox 通用） */
export async function getStorageQuotaEstimate(nav = globalThis.navigator) {
  try {
    if (typeof nav?.storage?.estimate !== 'function') return null;
    const est = await nav.storage.estimate();
    const quota = Number(est?.quota || 0);
    const usage = Number(est?.usage || 0);
    if (!(quota > 0)) return null;
    return {
      usage,
      quota,
      free: Math.max(0, quota - usage),
      ratio: usage / quota,
    };
  } catch {
    return null;
  }
}

/** 预检源磁盘/OPFS 剩余配额是否足够容纳目标体积（不支持 estimate API 时保守放行） */
export async function hasStorageHeadroomFor(bytes, multiplier = 1.15, nav = globalThis.navigator) {
  const est = await getStorageQuotaEstimate(nav);
  if (!est) return true;
  const needed = Math.max(0, Number(bytes) || 0) * multiplier;
  return est.free >= needed;
}
