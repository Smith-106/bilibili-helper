// 结构化下载历史记录 V2（搜索、筛选、单条删除、JSON 备份导出与合并/覆盖导入）
// 大表迁往 IndexedDB：全量历史（最多 5000 条）主存 IDB，localStorage 仅保留 <= 20 KB 热缓存镜像，压低 LS 占用 < 32 KB

import { LIMITS, STORAGE_KEYS } from '../shared/constants.js';
import { getLSJson, idbRead, idbWrite, setLSJson } from '../shared/storage.js';
import { APP_VERSION } from '../shared/version.js';
import { markCidDone, removeCidFromAllBuckets } from './batch-ledger.js';

const HISTORY_IDB_KEY = 'bh_history_full_v35';
const LS_HISTORY_MAX_BYTES = 20 * 1024;
const LS_HISTORY_MAX_ITEMS = 60;

let syncHook = null;
/** @type {any[] | null} */
let memCache = null;
/** @type {any} */
let memCacheStorageRef = null;

export function setHistorySyncHook(fn) {
  syncHook = typeof fn === 'function' ? fn : null;
}

/** 构造严格受控于 <= 20 KB 字节预算的 localStorage 热镜像，防止大历史表撑爆站点配额 */
function sliceCompactMirror(items) {
  const cap = items.slice(0, LS_HISTORY_MAX_ITEMS);
  while (cap.length > 0) {
    const json = JSON.stringify(cap);
    if (json.length <= LS_HISTORY_MAX_BYTES) break;
    cap.pop();
  }
  return cap;
}

/** 异步从 IndexedDB 水合全量历史记录并与 localStorage 合并 */
export async function hydrateHistoryFromIdb() {
  const idbItems = await idbRead(HISTORY_IDB_KEY);
  const lsItems = getLSJson(STORAGE_KEYS.HISTORY_V2, []);
  const map = new Map();
  if (Array.isArray(idbItems)) {
    for (const it of idbItems) if (it?.id) map.set(it.id, it);
  }
  if (Array.isArray(lsItems)) {
    for (const it of lsItems) if (it?.id) map.set(it.id, it);
  }
  const merged = [...map.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, LIMITS.HISTORY_MAX_ITEMS);
  memCache = merged;
  memCacheStorageRef = globalThis.localStorage || null;
  if (merged.length > 0) {
    setLSJson(STORAGE_KEYS.HISTORY_V2, sliceCompactMirror(merged));
  }
  return merged;
}

export function listHistory() {
  const curLS = globalThis.localStorage || null;
  if (memCache && memCacheStorageRef === curLS) {
    return memCache.slice();
  }
  const raw = getLSJson(STORAGE_KEYS.HISTORY_V2, []);
  const arr = Array.isArray(raw) ? raw : [];
  memCache = arr.slice();
  memCacheStorageRef = curLS;
  return arr;
}

function saveHistory(items) {
  const trimmed = items.slice(0, LIMITS.HISTORY_MAX_ITEMS);
  memCache = trimmed.slice();
  memCacheStorageRef = globalThis.localStorage || null;
  // 全量落盘 IndexedDB，localStorage 仅写 <= 20 KB 紧凑热镜像
  idbWrite(HISTORY_IDB_KEY, trimmed).catch(() => {});
  setLSJson(STORAGE_KEYS.HISTORY_V2, sliceCompactMirror(trimmed));
  if (syncHook) {
    try { syncHook(trimmed); } catch {}
  }
  return trimmed;
}

function sanitizeBiliUrl(rawUrl, bvid) {
  const bv = String(bvid || '').trim();
  if (/^(BV[0-9A-Za-z]+|av\d+)$/i.test(bv)) {
    return `https://www.bilibili.com/video/${encodeURIComponent(bv)}`;
  }
  const u = String(rawUrl || '').trim();
  if (/^https:\/\/(www\.)?bilibili\.com\//i.test(u)) {
    return u;
  }
  return '';
}

/**
 * 记录一次成功下载（按 bvid+cid 去重并置顶）
 */
export function addHistoryRecord(entry) {
  if (!entry || (!entry.cid && !entry.bvid && !entry.title)) return null;
  const record = {
    id: `${entry.bvid || entry.aid || 'v'}_${entry.cid || Date.now()}`,
    cid: entry.cid || 0,
    bvid: String(entry.bvid || ''),
    aid: entry.aid || 0,
    title: String(entry.title || '未命名视频').slice(0, 200),
    up: String(entry.up || '').slice(0, 80),
    qn: String(entry.qn || ''),
    codec: String(entry.codec || ''),
    size: Number(entry.size) || 0,
    mode: String(entry.mode || 'merged'), // 'merged' | 'split' | 'durl' | 'single'
    bucketKey: String(entry.bucketKey || ''),
    url: sanitizeBiliUrl(entry.url, entry.bvid),
    ts: Number(entry.ts) || Date.now(),
  };

  const items = listHistory().filter((it) => it && it.id !== record.id);
  items.unshift(record);
  saveHistory(items);
  return record;
}

export function searchHistory({ query = '', bucketKey = '', limit = 100 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const bk = String(bucketKey || '').trim();
  const items = listHistory();
  const out = [];
  for (const it of items) {
    if (!it) continue;
    if (bk && it.bucketKey !== bk) continue;
    if (q) {
      const hay = `${it.title || ''} ${it.bvid || ''} ${it.up || ''} ${it.qn || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

export function deleteHistoryItem(id, { syncLedger = true } = {}) {
  const items = listHistory();
  const target = items.find((it) => it && it.id === id);
  if (!target) return false;
  const next = items.filter((it) => it && it.id !== id);
  saveHistory(next);
  if (syncLedger && target.cid) {
    removeCidFromAllBuckets(target.cid);
  }
  return true;
}

export function clearHistory({ olderThanDays = 0, bucketKey = '' } = {}) {
  const items = listHistory();
  if (!olderThanDays && !bucketKey) {
    saveHistory([]);
    return items.length;
  }
  const cutoff = olderThanDays > 0 ? Date.now() - olderThanDays * 86400 * 1000 : 0;
  const kept = items.filter((it) => {
    if (!it) return false;
    if (bucketKey && it.bucketKey === bucketKey) return false;
    if (cutoff && (Number(it.ts) || 0) < cutoff) return false;
    return true;
  });
  saveHistory(kept);
  return items.length - kept.length;
}

export function exportHistoryJson(version = APP_VERSION) {
  return JSON.stringify(
    {
      schema: 'bilibili-helper-history/v2',
      version,
      exportedAt: new Date().toISOString(),
      items: listHistory(),
    },
    null,
    2
  );
}

/**
 * 导入历史备份 JSON（mode: 'merge' | 'replace'），同步恢复 batch-ledger
 */
export function importHistoryJson(rawText, { mode = 'merge' } = {}) {
  let parsed;
  try {
    parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  } catch {
    throw new Error('无效的 JSON 格式');
  }
  const incoming = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
  if (!incoming) throw new Error('备份文件缺少 items 列表');

  const valid = incoming
    .filter((it) => it && typeof it === 'object' && (it.title || it.bvid || it.cid))
    .map((it) => ({
      id: String(it.id || `${it.bvid || it.aid || 'v'}_${it.cid || Date.now()}`),
      cid: Number(it.cid) || 0,
      bvid: String(it.bvid || ''),
      aid: Number(it.aid) || 0,
      title: String(it.title || '未命名视频').slice(0, 200),
      up: String(it.up || '').slice(0, 80),
      qn: String(it.qn || ''),
      codec: String(it.codec || ''),
      size: Number(it.size) || 0,
      mode: String(it.mode || 'merged'),
      bucketKey: String(it.bucketKey || ''),
      url: sanitizeBiliUrl(it.url, it.bvid),
      ts: Number(it.ts) || Date.now(),
    }));

  const map = new Map();
  if (mode === 'merge') {
    for (const old of listHistory()) {
      if (old?.id) map.set(old.id, old);
    }
  }
  for (const item of valid) {
    map.set(item.id, item);
    if (item.bucketKey && item.cid) markCidDone(item.bucketKey, item.cid);
  }
  const merged = [...map.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  saveHistory(merged);
  return { imported: valid.length, total: merged.length };
}
