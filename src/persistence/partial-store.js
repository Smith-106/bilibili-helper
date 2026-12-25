// 断点续传记录管理（按 bvid|cid 隔离键，与落盘 spillName 解耦，自动 7 天 TTL 清理）

import { LIMITS, STORAGE_KEYS } from '../shared/constants.js';
import { getLSJson, removeLS, setLSJson } from '../shared/storage.js';

/** 构造隔离的续传键（避免不同视频同名集共享同一断点） */
export function buildPartialKey(owner, filename) {
  return owner ? `${owner}|${filename}` : String(filename || '');
}

function readRawMap() {
  const saved = getLSJson(STORAGE_KEYS.PARTIAL, null);
  const normalized = Object.create(null);
  if (!saved || typeof saved !== 'object') return normalized;
  // 兼容旧单条格式 { name, bytes }
  if (saved.name && Number(saved.bytes) > 0) {
    normalized[saved.name] = { bytes: Number(saved.bytes), ts: Date.now() };
    return normalized;
  }
  const now = Date.now();
  for (const [k, val] of Object.entries(saved)) {
    if (typeof val === 'number' && val > 0) {
      normalized[k] = { bytes: val, ts: now };
    } else if (val && typeof val === 'object' && Number(val.bytes) > 0) {
      const ts = Number(val.ts) || now;
      if (now - ts <= LIMITS.PARTIAL_TTL_MS) {
        normalized[k] = { bytes: Number(val.bytes), ts };
      }
    }
  }
  return normalized;
}

function writeRawMap(map) {
  const keys = Object.keys(map);
  if (keys.length === 0) {
    removeLS(STORAGE_KEYS.PARTIAL);
    return true;
  }
  return setLSJson(STORAGE_KEYS.PARTIAL, map);
}

export function getPartialBytes(key) {
  if (!key) return 0;
  const map = readRawMap();
  return Number(map[key]?.bytes) || 0;
}

export function savePartialBytes(key, bytes) {
  if (!key || !(bytes > 0)) return false;
  const map = readRawMap();
  map[key] = { bytes: Math.floor(bytes), ts: Date.now() };
  return writeRawMap(map);
}

export function clearPartialBytes(key) {
  if (!key) return false;
  const map = readRawMap();
  if (!Object.hasOwn(map, key)) return false;
  delete map[key];
  return writeRawMap(map);
}

export function clearAllPartials() {
  return removeLS(STORAGE_KEYS.PARTIAL);
}
