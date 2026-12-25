// Blob URL 生命周期注册表（Shadow DOM 感知 + 单一 30s 全局定时器 + 过期提醒与安全释放）
// 修复 P0-2 (Shadow DOM 查不到 a[download]) 与 P2-1 (5*N setTimeout 定时器风暴)

import { LIMITS } from '../shared/constants.js';
import { formatBytes } from '../shared/utils.js';
import { getPanelRoot, runtime } from '../state/runtime-store.js';

let globalTicker = null;
let visibilityBound = false;

function findLinksByBlobUrl(url, rt = runtime) {
  const root = getPanelRoot(rt);
  if (!root || typeof root.querySelectorAll !== 'function') return [];
  const matches = [];
  for (const a of root.querySelectorAll('a[download]')) {
    if (a.href === url || a.getAttribute('href') === url) matches.push(a);
  }
  return matches;
}

function markLinksExpired(url, rt = runtime) {
  for (const a of findLinksByBlobUrl(url, rt)) {
    a.removeAttribute('href');
    a.dataset.expired = '1';
    a.style.opacity = '0.55';
    a.style.pointerEvents = 'none';
    if (!a.textContent.includes('已过期')) {
      a.textContent = `${a.textContent.replace(/（即将过期）/g, '')}（已过期，请重下）`;
    }
  }
}

function markLinksExpiring(url, rt = runtime) {
  for (const a of findLinksByBlobUrl(url, rt)) {
    if (!a.textContent.includes('即将过期') && !a.textContent.includes('已过期')) {
      a.textContent = `${a.textContent}（即将过期）`;
    }
  }
}

function revokeSingleUrl(url, rt = runtime) {
  try { URL.revokeObjectURL(url); } catch {}
  rt.blobUrls.delete(url);
  delete rt.blobAt[url];
  delete rt.epNames[url];
  delete rt.epSizes[url];
  const cleanup = rt.blobCleanups?.[url];
  if (cleanup) {
    delete rt.blobCleanups[url];
    try { cleanup(url); } catch {}
  }
  markLinksExpired(url, rt);
}

/** 扫描并回收所有已到期 Blob URL，更新接近过期的下载链接状态 */
export function pokeExpiredBlobs(rt = runtime, now = Date.now()) {
  let revoked = 0;
  for (const url of [...rt.blobUrls]) {
    const createdAt = Number(rt.blobAt[url] || 0);
    if (!createdAt) continue;
    const age = now - createdAt;
    if (age >= LIMITS.BLOB_TTL_MS) {
      revokeSingleUrl(url, rt);
      revoked++;
    } else if (age >= LIMITS.BLOB_WARN_FINAL_MS) {
      markLinksExpiring(url, rt);
    }
  }
  // 若已无活跃 Blob，停止全局定时器释放资源
  if (rt.blobUrls.size === 0 && globalTicker != null) {
    clearInterval(globalTicker);
    globalTicker = null;
  }
  return revoked;
}

function ensureTicker(rt = runtime) {
  if (globalTicker == null) {
    globalTicker = setInterval(() => pokeExpiredBlobs(rt), 30_000);
    globalTicker?.unref?.();
  }
  if (!visibilityBound && typeof document !== 'undefined') {
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') pokeExpiredBlobs(rt);
    });
  }
}

/** 仅保留最近 N 集 Blob URL，主动释放较早批次降低页面内存占用 */
export function pruneOldBlobs(rt = runtime, keepCount = LIMITS.BLOB_KEEP_RECENT) {
  while (rt.epBlobs.length > keepCount) {
    const oldest = rt.epBlobs.shift();
    if (!oldest) continue;
    for (const url of oldest) {
      if (rt.blobUrls.has(url)) revokeSingleUrl(url, rt);
    }
  }
}

/** 注册一条新创建的下载 Blob URL（供浏览器触发下载及面板重试链接使用，可选绑定关联资源回收钩子如 OPFS 租约） */
export function registerBlobUrl(url, filename = '', size = 0, rt = runtime, opts = {}) {
  if (!url) return url;
  rt.blobUrls.add(url);
  rt.blobAt[url] = Date.now();
  if (filename) rt.epNames[url] = filename;
  if (size > 0) rt.epSizes[url] = size;
  if (typeof opts?.onRevoke === 'function') {
    if (!rt.blobCleanups) rt.blobCleanups = Object.create(null);
    rt.blobCleanups[url] = opts.onRevoke;
  }

  let currentGroup = rt.epBlobs[rt.epBlobs.length - 1];
  if (!currentGroup || currentGroup.length >= 4) {
    currentGroup = [];
    rt.epBlobs.push(currentGroup);
  }
  currentGroup.push(url);
  pruneOldBlobs(rt);
  ensureTicker(rt);
  return url;
}

/** 释放当前集的 Blob 记录分组（开启新集下载前调用） */
export function startNewBlobEpisode(rt = runtime) {
  rt.epBlobs.push([]);
  pruneOldBlobs(rt);
}

/** 同步释放全部 Blob URL（用于 pagehide / 面板销毁，联动触发 OPFS 租约释放） */
export function revokeAllBlobsSync(rt = runtime) {
  if (globalTicker != null) {
    clearInterval(globalTicker);
    globalTicker = null;
  }
  for (const url of [...rt.blobUrls]) {
    try { URL.revokeObjectURL(url); } catch {}
    const cleanup = rt.blobCleanups?.[url];
    if (cleanup) {
      delete rt.blobCleanups[url];
      try { cleanup(url); } catch {}
    }
  }
  rt.blobUrls.clear();
  rt.epBlobs = [];
  rt.blobAt = Object.create(null);
  rt.epNames = Object.create(null);
  rt.epSizes = Object.create(null);
  rt.blobCleanups = Object.create(null);
}

/** 统计当前常驻内存中的 Blob 总数与估算大小 */
export function getActiveBlobSummary(rt = runtime) {
  let bytes = 0;
  for (const url of rt.blobUrls) {
    bytes += Number(rt.epSizes[url] || 0);
  }
  return { count: rt.blobUrls.size, bytes, text: formatBytes(bytes) };
}
