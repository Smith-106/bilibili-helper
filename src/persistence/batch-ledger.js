// 批量已下载账本：跨入口三桶+番剧合并查询、单桶精准撤销、空桶清理与 LRU 淘汰

import { LIMITS, STORAGE_KEYS } from '../shared/constants.js';
import { getLSJson, setLSJson } from '../shared/storage.js';

export function readLedgerMap() {
  const raw = getLSJson(STORAGE_KEYS.BATCH_DONE, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return Object.create(null);
  return Object.assign(Object.create(null), raw);
}

function writeLedgerMap(map) {
  // 按 ts 淘汰最旧桶，防止 localStorage 无限增长
  const keys = Object.keys(map);
  if (keys.length > LIMITS.LEDGER_MAX_BUCKETS) {
    const sorted = keys
      .map((k) => [k, Number(map[k]?.ts) || 0])
      .sort((a, b) => Number(a[1]) - Number(b[1]));
    for (const [dropKey] of sorted.slice(0, keys.length - LIMITS.LEDGER_MAX_BUCKETS)) {
      delete map[dropKey];
    }
  }
  return setLSJson(STORAGE_KEYS.BATCH_DONE, map);
}

/** 收集当前页面关联的所有入口桶（合集 / UP主 / 多P / 番剧） */
export function getRelatedBucketKeys(primaryKey, state = globalThis.window?.__INITIAL_STATE__) {
  const keys = [];
  const add = (k) => {
    if (k != null && k !== '' && !keys.includes(String(k))) keys.push(String(k));
  };
  add(primaryKey);
  try {
    const vd = state?.videoData;
    const season = vd?.ugc_season;
    if (season?.id) add(season.id);
    if (vd?.owner?.mid) add('up' + vd.owner.mid);
    if (vd?.videos > 1 && !(season && season.sections) && vd.bvid) add('mp-' + vd.bvid);
    const bgSeason = state?.mediaInfo?.season_id || state?.seasonInfo?.mediaInfo?.season_id;
    if (bgSeason) add('bg-' + bgSeason);
  } catch {}
  return keys;
}

export function getBucketCids(bucketKey) {
  const map = readLedgerMap();
  const entry = map[String(bucketKey)];
  return Array.isArray(entry?.cids) ? entry.cids : [];
}

/** 三桶合并判定：任一关联桶命中该 cid 即视为已下载 */
export function isCidDone(primaryKey, cid, state) {
  const map = readLedgerMap();
  const keys = getRelatedBucketKeys(primaryKey, state);
  return keys.some((k) => {
    const cids = map[k]?.cids;
    return Array.isArray(cids) && cids.includes(cid);
  });
}

/** 统计关联桶去重后的已下载集数 */
export function countDoneCids(primaryKey, state) {
  const map = readLedgerMap();
  const seen = new Set();
  for (const k of getRelatedBucketKeys(primaryKey, state)) {
    const cids = map[k]?.cids;
    if (Array.isArray(cids)) {
      for (const c of cids) seen.add(c);
    }
  }
  return seen.size;
}

/** 记账：将 cid 写入当前入口桶 */
export function markCidDone(bucketKey, cid) {
  if (bucketKey == null || cid == null) return false;
  const k = String(bucketKey);
  const map = readLedgerMap();
  const cur = map[k] && Array.isArray(map[k].cids) ? map[k] : { cids: [], ts: Date.now() };
  if (!cur.cids.includes(cid)) {
    cur.cids.push(cid);
    if (cur.cids.length > LIMITS.LEDGER_MAX_CIDS_PER_BUCKET) {
      cur.cids = cur.cids.slice(-LIMITS.LEDGER_MAX_CIDS_PER_BUCKET);
    }
  }
  cur.ts = Date.now();
  map[k] = cur;
  return writeLedgerMap(map);
}

/** 失败剔除：仅撤回当前入口桶的记账（别处入口的成功记录不受影响），剔空后删除空桶 */
export function unmarkCidDone(bucketKey, cid) {
  if (bucketKey == null || cid == null) return false;
  const k = String(bucketKey);
  const map = readLedgerMap();
  const cur = map[k];
  if (!cur || !Array.isArray(cur.cids)) return false;
  const next = cur.cids.filter((c) => c !== cid);
  if (next.length === 0) {
    delete map[k];
  } else {
    cur.cids = next;
    cur.ts = Date.now();
    map[k] = cur;
  }
  return writeLedgerMap(map);
}

/** 清空指定桶列表（用于面板「清空记录」） */
export function clearBucketKeys(keys) {
  const map = readLedgerMap();
  let changed = false;
  for (const k of keys) {
    if (k != null && map[String(k)]) {
      delete map[String(k)];
      changed = true;
    }
  }
  if (changed) writeLedgerMap(map);
  return changed;
}

/** 从所有桶中移除单个 cid（用于历史管理器主动删除单条记录时同步） */
export function removeCidFromAllBuckets(cid) {
  const map = readLedgerMap();
  let changed = false;
  for (const k of Object.keys(map)) {
    const cids = map[k]?.cids;
    if (!Array.isArray(cids)) continue;
    const next = cids.filter((c) => c !== cid);
    if (next.length !== cids.length) {
      changed = true;
      if (next.length === 0) delete map[k];
      else map[k].cids = next;
    }
  }
  if (changed) writeLedgerMap(map);
  return changed;
}
