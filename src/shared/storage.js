// 安全存储抽象层（QuotaExceededError 告警+LRU 淘汰/IDB 降级、IndexedDB 统一封装、历史遗留 Cookie 一次性清理）

import { STORAGE_KEYS } from './constants.js';
import { safeJsonParse } from './utils.js';

let quotaWarningHook = null;

/** 注册 localStorage 配额告警回调（避免与 logger 形成循环依赖） */
export function setStorageQuotaWarningHook(fn) {
  quotaWarningHook = typeof fn === 'function' ? fn : null;
}

function isQuotaError(err) {
  if (!err) return false;
  const name = String(err.name || '');
  const code = Number(err.code || 0);
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014 ||
    /quota/i.test(String(err.message || ''))
  );
}

/** 配额满时按 LRU 淘汰可再生的非关键缓存（UP 列表缓存、过期断点，绝不删冷却键与用户偏好） */
function evictEvictableLocalStorage(protectKey) {
  let evicted = 0;
  try {
    const ls = globalThis.localStorage;
    if (!ls) return 0;
    const upCacheEntries = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k || k === protectKey) continue;
      if (k.startsWith(STORAGE_KEYS.UPLIST_PREFIX) && !k.startsWith(STORAGE_KEYS.UPLIST_COOL_PREFIX)) {
        const parsed = safeJsonParse(ls.getItem(k) || '', null);
        upCacheEntries.push([k, Number(parsed?.ts) || 0]);
      }
    }
    upCacheEntries.sort((a, b) => a[1] - b[1]);
    for (const [k] of upCacheEntries) {
      ls.removeItem(k);
      evicted++;
    }
    if (protectKey !== STORAGE_KEYS.PARTIAL && ls.getItem(STORAGE_KEYS.PARTIAL) != null) {
      ls.removeItem(STORAGE_KEYS.PARTIAL);
      evicted++;
    }
    // 若仍需腾挪空间且非历史键本身，裁剪过长历史到最近 500 条
    if (protectKey !== STORAGE_KEYS.HISTORY_V2) {
      const hist = safeJsonParse(ls.getItem(STORAGE_KEYS.HISTORY_V2) || '', null);
      if (Array.isArray(hist) && hist.length > 500) {
        try {
          ls.setItem(STORAGE_KEYS.HISTORY_V2, JSON.stringify(hist.slice(0, 500)));
          evicted++;
        } catch {}
      }
    }
  } catch {}
  return evicted;
}

export function getLS(key, fallback = null) {
  try {
    const val = globalThis.localStorage?.getItem(key);
    return val == null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function setLS(key, value) {
  const strVal = String(value);
  try {
    globalThis.localStorage?.setItem(key, strVal);
    return true;
  } catch (err) {
    if (!isQuotaError(err)) return false;
    const evicted = evictEvictableLocalStorage(key);
    if (evicted > 0) {
      try {
        globalThis.localStorage?.setItem(key, strVal);
        try {
          quotaWarningHook?.({ key, recovered: true, evicted, fallback: 'lru' });
        } catch {}
        return true;
      } catch {}
    }
    // LRU 淘汰后仍满：异步降级写入 IndexedDB 防止静默丢数据并触发告警
    idbWrite(`ls_overflow:${key}`, strVal).catch(() => {});
    try {
      quotaWarningHook?.({ key, recovered: false, evicted, fallback: 'idb' });
    } catch {}
    return false;
  }
}

export function removeLS(key) {
  try {
    globalThis.localStorage?.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function getLSJson(key, fallback = null) {
  const raw = getLS(key, null);
  return raw == null ? fallback : safeJsonParse(raw, fallback);
}

export function setLSJson(key, obj) {
  try {
    return setLS(key, JSON.stringify(obj));
  } catch {
    return false;
  }
}

export function getSS(key, fallback = null) {
  try {
    const val = globalThis.sessionStorage?.getItem(key);
    return val == null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function setSS(key, value) {
  try {
    globalThis.sessionStorage?.setItem(key, String(value));
    return true;
  } catch {
    return false;
  }
}

export function removeSS(key) {
  try {
    globalThis.sessionStorage?.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function getSSJson(key, fallback = null) {
  const raw = getSS(key, null);
  return raw == null ? fallback : safeJsonParse(raw, fallback);
}

export function setSSJson(key, obj) {
  try {
    return setSS(key, JSON.stringify(obj));
  } catch {
    return false;
  }
}

/** 列举 localStorage 中匹配前缀的键 */
export function listLSKeys(prefix) {
  const keys = [];
  try {
    const ls = globalThis.localStorage;
    if (!ls) return keys;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
  } catch {}
  return keys;
}

/** 统一轻量 IndexedDB KV 封装（带超时防护，单数据库 bilibili_helper_state） */
const DB_NAME = 'bilibili_helper_state';
const STORE_NAME = 'kv';

export function idbRead(key, timeoutMs = 1500) {
  const waitMs = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 1500;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), waitMs);
    try {
      if (typeof indexedDB === 'undefined') {
        clearTimeout(timer);
        finish(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onerror = () => { clearTimeout(timer); finish(null); };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const g = tx.objectStore(STORE_NAME).get(key);
          g.onsuccess = () => { clearTimeout(timer); db.close(); finish(g.result ?? null); };
          g.onerror = () => { clearTimeout(timer); db.close(); finish(null); };
        } catch {
          clearTimeout(timer);
          try { db.close(); } catch {}
          finish(null);
        }
      };
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

export function idbWrite(key, value, timeoutMs = 1500) {
  const waitMs = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 1500;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), waitMs);
    try {
      if (typeof indexedDB === 'undefined') {
        clearTimeout(timer);
        finish(false);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      req.onerror = () => { clearTimeout(timer); finish(false); };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          if (value === undefined) store.delete(key);
          else store.put(value, key);
          tx.oncomplete = () => { clearTimeout(timer); db.close(); finish(true); };
          tx.onerror = () => { clearTimeout(timer); db.close(); finish(false); };
          tx.onabort = () => { clearTimeout(timer); db.close(); finish(false); };
        } catch {
          clearTimeout(timer);
          try { db.close(); } catch {}
          finish(false);
        }
      };
    } catch {
      clearTimeout(timer);
      finish(false);
    }
  });
}

/**
 * 一次性清理 v3.0.x 遗留在 bilibili.com 根路径的旧扩展 Cookie（bhx*, bhnm*, bhopfs*, bhretry），
 * 防止继续污染请求头与驱逐登录 Cookie。仅执行 max-age=0 清除，绝不写入新 Cookie。
 */
export function sweepLegacyCookies() {
  if (getLS(STORAGE_KEYS.LEGACY_COOKIE_SWEPT) === '1') return 0;
  let cleared = 0;
  try {
    if (typeof document === 'undefined' || !document.cookie) {
      setLS(STORAGE_KEYS.LEGACY_COOKIE_SWEPT, '1');
      return 0;
    }
    const pairs = document.cookie.split(';');
    for (const pair of pairs) {
      const name = pair.split('=')[0].trim();
      if (/^(bhx[a-z0-9]+|bhnm\d*|bhnmnow|bhnmpend|bhnmskip|bhnmfull|bhopfs|bhopfsfor|bhretry)$/i.test(name)) {
        document.cookie = `${name}=;path=/;max-age=0`;
        cleared++;
      }
    }
    setLS(STORAGE_KEYS.LEGACY_COOKIE_SWEPT, '1');
  } catch {}
  return cleared;
}
