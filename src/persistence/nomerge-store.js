// 大文件「分开保存」记忆层（内存 + sessionStorage + localStorage + IndexedDB，零 HTTP Cookie 污染）

import { STORAGE_KEYS } from '../shared/constants.js';
import { stripIndexPrefix } from '../shared/filename.js';
import {
  getLSJson,
  getSSJson,
  idbRead,
  idbWrite,
  removeLS,
  removeSS,
  setLSJson,
  setSSJson,
} from '../shared/storage.js';
import { runtime } from '../state/runtime-store.js';

const IDB_KEY = 'nomerge_map';
const MAX_ENTRIES = 200;

function pruneMap(map, keepKeys = []) {
  const keys = Object.keys(map);
  if (keys.length <= MAX_ENTRIES) return map;
  const keepSet = new Set(keepKeys);
  const sorted = keys
    .filter((k) => !keepSet.has(k))
    .map((k) => [k, Number(map[k]) || 0])
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  const toDrop = keys.length - MAX_ENTRIES;
  for (let i = 0; i < toDrop && i < sorted.length; i++) {
    delete map[sorted[i][0]];
  }
  return map;
}

function loadSyncMap() {
  const ss = getSSJson(STORAGE_KEYS.NOMERGE, {}) || {};
  const ls = getLSJson(STORAGE_KEYS.NOMERGE, {}) || {};
  return Object.assign(Object.create(null), ls, ss);
}

function matchInMap(map, name, bare) {
  if (!map || typeof map !== 'object') return false;
  if (Object.hasOwn(map, name) && map[name]) return true;
  if (bare && bare !== name && Object.hasOwn(map, bare) && map[bare]) return true;
  if (bare) {
    for (const k of Object.keys(map)) {
      if (map[k] && stripIndexPrefix(k) === bare) return true;
    }
  }
  return false;
}

/** 同步检查该集是否已被记入“上次放不下，改为分开保存” */
export function isNoMergeRememberedSync(name, rt = runtime) {
  const key = String(name || '');
  if (!key) return false;
  const bare = stripIndexPrefix(key);
  if (matchInMap(rt.noMerge, key, bare)) return true;
  const syncMap = loadSyncMap();
  if (matchInMap(syncMap, key, bare)) {
    rt.noMerge[key] = Date.now();
    if (bare && bare !== key) rt.noMerge[bare] = Date.now();
    return true;
  }
  return false;
}

/** 完整异步检查（含 IndexedDB 回退） */
export async function isNoMergeRemembered(name, rt = runtime) {
  if (isNoMergeRememberedSync(name, rt)) return true;
  const key = String(name || '');
  const bare = stripIndexPrefix(key);
  const dbMap = await idbRead(IDB_KEY);
  if (matchInMap(dbMap, key, bare)) {
    rt.noMerge[key] = Date.now();
    if (bare && bare !== key) rt.noMerge[bare] = Date.now();
    return true;
  }
  return false;
}

/** 标记某集需要分开保存（合并前预标记，或 OOM 后持久记忆） */
export async function markNoMerge(name, rt = runtime) {
  const key = String(name || '');
  if (!key) return;
  const bare = stripIndexPrefix(key);
  const now = Date.now();

  rt.noMerge[key] = now;
  if (bare && bare !== key) rt.noMerge[bare] = now;

  const map = loadSyncMap();
  map[key] = now;
  if (bare && bare !== key) map[bare] = now;
  pruneMap(map, [key, bare]);

  setSSJson(STORAGE_KEYS.NOMERGE, map);
  if (!setLSJson(STORAGE_KEYS.NOMERGE, map)) {
    // localStorage 满时降级写入仅含当前集，并落盘 IndexedDB
    const slim = { [key]: now };
    if (bare && bare !== key) slim[bare] = now;
    setLSJson(STORAGE_KEYS.NOMERGE, slim);
    await idbWrite(IDB_KEY, map);
  }
}

/** 合并成功后清除该集的分开保存记忆 */
export async function forgetNoMerge(name, rt = runtime) {
  const key = String(name || '');
  if (!key) return;
  const bare = stripIndexPrefix(key);

  const removeFrom = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    delete obj[key];
    if (bare) {
      delete obj[bare];
      for (const k of Object.keys(obj)) {
        if (stripIndexPrefix(k) === bare) delete obj[k];
      }
    }
  };

  removeFrom(rt.noMerge);

  const ss = getSSJson(STORAGE_KEYS.NOMERGE, {});
  removeFrom(ss);
  if (Object.keys(ss).length) setSSJson(STORAGE_KEYS.NOMERGE, ss);
  else removeSS(STORAGE_KEYS.NOMERGE);

  const ls = getLSJson(STORAGE_KEYS.NOMERGE, {});
  removeFrom(ls);
  if (Object.keys(ls).length) setLSJson(STORAGE_KEYS.NOMERGE, ls);
  else removeLS(STORAGE_KEYS.NOMERGE);

  const dbMap = await idbRead(IDB_KEY);
  if (dbMap && typeof dbMap === 'object') {
    removeFrom(dbMap);
    await idbWrite(IDB_KEY, Object.keys(dbMap).length ? dbMap : undefined);
  }
}

/** 清空全部分开保存标记（供面板「清空记录」恢复合并路径） */
export async function clearAllNoMerge(rt = runtime) {
  rt.noMerge = Object.create(null);
  removeSS(STORAGE_KEYS.NOMERGE);
  removeLS(STORAGE_KEYS.NOMERGE);
  await idbWrite(IDB_KEY, undefined);
}
