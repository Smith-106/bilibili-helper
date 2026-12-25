// 版本化本地存储 Schema 迁移器（整数版本号、迁移前全量快照备份、失败原子回滚）

import { STORAGE_KEYS } from '../shared/constants.js';
import { DEFAULT_FILENAME_TEMPLATE } from '../shared/filename.js';
import { idbWrite } from '../shared/storage.js';

export const SCHEMA_V1 = 1;
export const SCHEMA_V2 = 2;
export const SCHEMA_V3 = 3;
export const SCHEMA_V4 = 4;
export const CURRENT_SCHEMA_VERSION = SCHEMA_V4;

export const SCHEMA_KEY = 'bilibili_helper_schema_ver';
export const BACKUP_KEY = 'bilibili_helper_migration_backup';

const KEY_PREFIX = 'bilibili_helper_';
const PREF_THEME_COMPAT_KEY = 'bilibili_helper_pref_theme';
const PREF_TPL_COMPAT_KEY = 'bilibili_helper_pref_tpl';
const LEGACY_HISTORY_KEYS = ['bilibili_helper_history', 'bilibili_helper_history_v1'];
const VALID_THEMES = new Set(['auto', 'light', 'dark']);

function isValidStorage(storage) {
  return (
    storage &&
    typeof storage.getItem === 'function' &&
    typeof storage.setItem === 'function' &&
    typeof storage.removeItem === 'function' &&
    typeof storage.key === 'function' &&
    typeof storage.length === 'number'
  );
}

function collectPrefixedKeys(storage, includeBackup = false) {
  /** @type {string[]} */
  const keys = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k || !k.startsWith(KEY_PREFIX)) continue;
    if (!includeBackup && k === BACKUP_KEY) continue;
    keys.push(k);
  }
  return keys;
}

function readSchemaVersion(storage) {
  const raw = storage.getItem(SCHEMA_KEY);
  if (raw == null) return 0;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  return Number.parseInt(trimmed, 10);
}

function normalizeDownloadMode(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'normal' || s === '0' || s === 'false' || s === 'std' || s === 'basic') return 'normal';
  return 'advanced';
}

function normalizeMergeMode(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'off' || s === '0' || s === 'false' || s === 'disabled' || s === 'no') return 'off';
  return 'on';
}

function normalizeBatchDelay(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return '3';
  const clamped = Math.min(60, Math.max(1, Math.round(n)));
  return String(clamped);
}

function parseLegacyHistoryString(raw) {
  if (raw == null) return [];
  const text = String(raw).trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      return parsed
        .map((item, idx) => {
          if (item && typeof item === 'object' && !Array.isArray(item)) return item;
          if (typeof item === 'string' && item.trim()) {
            return { id: `legacy_${idx}_${item.trim()}`, bvid: item.trim(), title: item.trim(), ts: 0 };
          }
          return null;
        })
        .filter(Boolean);
    }
  } catch {}

  const lines = text
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return lines.map((line, idx) => {
    const [bvidPart, titlePart] = line.split('|').map((s) => s.trim());
    const isBvid = /^(BV[0-9A-Za-z]+|av\d+)$/i.test(bvidPart || '');
    return {
      id: `legacy_${idx}_${bvidPart || 'item'}`,
      bvid: isBvid ? bvidPart : '',
      title: titlePart || bvidPart || '未命名视频',
      url: isBvid ? `https://www.bilibili.com/video/${bvidPart}` : '',
      ts: 0,
    };
  });
}

function sanitizeHistoryUrl(rawUrl, bvid) {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (/^https:\/\/[^\s]+$/i.test(url)) return url;
  if (/^http:\/\/(www\.)?bilibili\.com\/[^\s]*$/i.test(url)) {
    return 'https://' + url.slice('http://'.length);
  }
  const bv = typeof bvid === 'string' ? bvid.trim() : '';
  if (/^(BV[0-9A-Za-z]+|av\d+)$/i.test(bv)) {
    return `https://www.bilibili.com/video/${encodeURIComponent(bv)}`;
  }
  return '';
}

function migrate0To1(storage) {
  storage.setItem(SCHEMA_KEY, String(SCHEMA_V1));
}

function migrate1To2(storage) {
  // 1) 归并旧驼峰偏好键并规范化 downloadMode / mergeMode / batchDelay
  const legacyAliases = [
    ['bilibili_helper_downloadMode', STORAGE_KEYS.DOWNLOAD_MODE],
    ['bilibili_helper_mergeMode', STORAGE_KEYS.MERGE_MODE],
    ['bilibili_helper_batchDelay', STORAGE_KEYS.BATCH_DELAY],
  ];
  for (const [oldKey, newKey] of legacyAliases) {
    const oldVal = storage.getItem(oldKey);
    if (oldVal != null) {
      if (storage.getItem(newKey) == null) storage.setItem(newKey, oldVal);
      storage.removeItem(oldKey);
    }
  }

  const dm = storage.getItem(STORAGE_KEYS.DOWNLOAD_MODE);
  if (dm != null) storage.setItem(STORAGE_KEYS.DOWNLOAD_MODE, normalizeDownloadMode(dm));

  const mm = storage.getItem(STORAGE_KEYS.MERGE_MODE);
  if (mm != null) storage.setItem(STORAGE_KEYS.MERGE_MODE, normalizeMergeMode(mm));

  const bd = storage.getItem(STORAGE_KEYS.BATCH_DELAY);
  if (bd != null) storage.setItem(STORAGE_KEYS.BATCH_DELAY, normalizeBatchDelay(bd));

  // 2) 迁移旧字符串历史记录键至 bilibili_helper_history_v2 JSON 数组
  /** @type {any[]} */
  let existingV2 = [];
  const rawV2 = storage.getItem(STORAGE_KEYS.HISTORY_V2);
  if (rawV2 != null) {
    try {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) existingV2 = parsed;
    } catch {}
  }

  let migratedLegacy = false;
  /** @type {any[]} */
  const appended = [];
  for (const legacyKey of LEGACY_HISTORY_KEYS) {
    const rawLegacy = storage.getItem(legacyKey);
    if (rawLegacy != null) {
      appended.push(...parseLegacyHistoryString(rawLegacy));
      storage.removeItem(legacyKey);
      migratedLegacy = true;
    }
  }

  if (migratedLegacy) {
    const seen = new Set(existingV2.map((r) => r?.id).filter(Boolean));
    for (const row of appended) {
      if (row.id && seen.has(row.id)) continue;
      if (row.id) seen.add(row.id);
      existingV2.push(row);
    }
    storage.setItem(STORAGE_KEYS.HISTORY_V2, JSON.stringify(existingV2));
  }
}

function migrate2To3(storage) {
  // 1) 校验并修正主题与文件名模板字符串（同时兼容标准键与 pref 键）
  const rawTheme = storage.getItem(PREF_THEME_COMPAT_KEY) ?? storage.getItem(STORAGE_KEYS.PREF_THEME);
  const safeTheme = VALID_THEMES.has(String(rawTheme || '').trim()) ? String(rawTheme).trim() : 'auto';
  storage.setItem(PREF_THEME_COMPAT_KEY, safeTheme);
  if (storage.getItem(STORAGE_KEYS.PREF_THEME) != null) {
    storage.setItem(STORAGE_KEYS.PREF_THEME, safeTheme);
  }

  const rawTpl = storage.getItem(PREF_TPL_COMPAT_KEY) ?? storage.getItem(STORAGE_KEYS.PREF_TEMPLATE);
  const safeTpl = typeof rawTpl === 'string' && rawTpl.trim().length > 0 ? rawTpl.trim() : DEFAULT_FILENAME_TEMPLATE;
  storage.setItem(PREF_TPL_COMPAT_KEY, safeTpl);
  if (storage.getItem(STORAGE_KEYS.PREF_TEMPLATE) != null) {
    storage.setItem(STORAGE_KEYS.PREF_TEMPLATE, safeTpl);
  }

  // 2) 清理损坏的非 JSON UP 列表缓存键（跳过冷却时间戳键）
  const allKeys = collectPrefixedKeys(storage, false);
  for (const k of allKeys) {
    if (!k.startsWith(STORAGE_KEYS.UPLIST_PREFIX)) continue;
    if (k.startsWith(STORAGE_KEYS.UPLIST_COOL_PREFIX)) continue;
    const raw = storage.getItem(k);
    if (raw == null) continue;
    let valid = false;
    try {
      const parsed = JSON.parse(raw);
      valid = parsed !== null && typeof parsed === 'object';
    } catch {
      valid = false;
    }
    if (!valid) {
      storage.removeItem(k);
    }
  }
}

function migrate3To4(storage) {
  const rawV2 = storage.getItem(STORAGE_KEYS.HISTORY_V2);
  if (rawV2 != null) {
    /** @type {any[]} */
    let rows = [];
    try {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) rows = parsed;
    } catch {
      rows = [];
    }
    const cleaned = rows
      .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
      .map((row) => ({
        ...row,
        title: typeof row.title === 'string' && row.title.trim() ? row.title : '未命名视频',
        url: sanitizeHistoryUrl(row.url, row.bvid),
      }));
    storage.setItem(STORAGE_KEYS.HISTORY_V2, JSON.stringify(cleaned));
  }
  storage.setItem(SCHEMA_KEY, String(SCHEMA_V4));
}

/** 默认 0 -> 4 渐进迁移步骤定义 */
export const DEFAULT_MIGRATION_STEPS = [
  { from: 0, to: SCHEMA_V1, name: 'init-schema-v1', migrate: migrate0To1 },
  { from: SCHEMA_V1, to: SCHEMA_V2, name: 'normalize-prefs-and-legacy-history', migrate: migrate1To2 },
  { from: SCHEMA_V2, to: SCHEMA_V3, name: 'validate-theme-tpl-and-clean-uplist', migrate: migrate2To3 },
  { from: SCHEMA_V3, to: SCHEMA_V4, name: 'sanitize-history-v2-urls', migrate: migrate3To4 },
];

function normalizeSteps(steps) {
  if (!steps) return DEFAULT_MIGRATION_STEPS;
  if (Array.isArray(steps)) {
    return steps
      .map((s) => ({
        from: Number(s.from ?? (Number(s.to) - 1)),
        to: Number(s.to),
        name: String(s.name || `to-v${s.to}`),
        migrate: typeof s.migrate === 'function' ? s.migrate : s.run,
      }))
      .filter((s) => Number.isInteger(s.to) && s.to > 0 && typeof s.migrate === 'function')
      .sort((a, b) => a.to - b.to);
  }
  if (typeof steps === 'object') {
    return Object.entries(steps)
      .map(([k, fn]) => ({
        from: Number(k) - 1,
        to: Number(k),
        name: `to-v${k}`,
        migrate: fn,
      }))
      .filter((s) => Number.isInteger(s.to) && s.to > 0 && typeof s.migrate === 'function')
      .sort((a, b) => a.to - b.to);
  }
  return DEFAULT_MIGRATION_STEPS;
}

function writeBackupSnapshot(storage, currentVersion, enableIdbBackup) {
  const keys = collectPrefixedKeys(storage, false);
  /** @type {Record<string, string>} */
  const snapshot = {};
  for (const k of keys) {
    const val = storage.getItem(k);
    if (val != null) snapshot[k] = val;
  }
  const payload = {
    schemaVersion: currentVersion,
    capturedAt: Date.now(),
    keys: snapshot,
  };
  storage.setItem(BACKUP_KEY, JSON.stringify(payload));
  if (enableIdbBackup && typeof indexedDB !== 'undefined') {
    idbWrite(BACKUP_KEY, payload).catch(() => {});
  }
  return payload;
}

/**
 * 从迁移前快照显式原子回滚所有 bilibili_helper_* 键（移除迁移期间新增键并恢复原键值）
 * @param {Storage} [storage]
 */
export function rollbackFromBackup(storage = globalThis.localStorage) {
  if (!isValidStorage(storage)) {
    return { ok: false, why: 'storage-unavailable' };
  }
  const raw = storage.getItem(BACKUP_KEY);
  if (!raw) return { ok: false, why: 'no-backup' };

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, why: 'corrupt-backup' };
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.keys || typeof parsed.keys !== 'object') {
    return { ok: false, why: 'corrupt-backup' };
  }

  // 先清除当前所有 bilibili_helper_* 键（不含备份键，防止恢复中途异常丢备份）
  const currentKeys = collectPrefixedKeys(storage, false);
  for (const k of currentKeys) {
    storage.removeItem(k);
  }

  const entries = Object.entries(parsed.keys);
  for (const [k, v] of entries) {
    storage.setItem(k, String(v));
  }

  storage.removeItem(BACKUP_KEY);
  return {
    ok: true,
    restoredKeys: entries.length,
    schemaVersion: Number(parsed.schemaVersion) || 0,
  };
}

/**
 * 执行版本化存储迁移：自动捕获迁移前快照，顺序执行升级步骤，任一步骤抛错即自动全量回滚
 * @param {{ storage?: Storage | null, steps?: any, idbBackup?: boolean }} [options]
 */
export function runStorageMigrations({
  storage = globalThis.localStorage,
  steps = null,
  idbBackup = true,
} = {}) {
  if (!isValidStorage(storage)) {
    return { ok: false, rolledBack: false, from: 0, error: 'storage-unavailable' };
  }

  const cur = readSchemaVersion(storage);
  if (cur >= CURRENT_SCHEMA_VERSION) {
    return { ok: true, migrated: false, from: cur, to: cur };
  }

  const pending = normalizeSteps(steps).filter((s) => s.to > cur && s.to <= CURRENT_SCHEMA_VERSION);
  if (pending.length === 0) {
    return { ok: true, migrated: false, from: cur, to: cur };
  }

  try {
    writeBackupSnapshot(storage, cur, idbBackup);
  } catch (err) {
    return {
      ok: false,
      rolledBack: false,
      from: cur,
      failedAt: pending[0].to,
      error: err?.message || String(err),
    };
  }

  /** @type {number[]} */
  const stepsRun = [];
  for (const step of pending) {
    try {
      step.migrate(storage);
      storage.setItem(SCHEMA_KEY, String(step.to));
      stepsRun.push(step.to);
    } catch (err) {
      const rb = rollbackFromBackup(storage);
      return {
        ok: false,
        rolledBack: rb.ok,
        from: cur,
        failedAt: step.to,
        error: err?.message || String(err),
      };
    }
  }

  storage.removeItem(BACKUP_KEY);
  const finalVer = readSchemaVersion(storage) || CURRENT_SCHEMA_VERSION;
  return {
    ok: true,
    migrated: true,
    from: cur,
    to: finalVer,
    stepsRun,
  };
}
