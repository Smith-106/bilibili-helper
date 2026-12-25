// 统一偏好设置读取与写入（全部安全包裹 try/catch，支持 Bridge 同步）

import { STORAGE_KEYS } from '../shared/constants.js';
import { DEFAULT_FILENAME_TEMPLATE } from '../shared/filename.js';
import { getLS, setLS } from '../shared/storage.js';

export const DEFAULT_PREFS = {
  downloadMode: 'advanced', // 'advanced' | 'normal'
  mergeMode: 'on',          // 'on' | 'off'
  panelShow: 'show',        // 'show' | 'hide'
  batchQn: '',              // '' (跟随播放器) | '16'..'127'
  batchDelay: 3,            // 1 | 3 | 6 | 12 | 18
  prefCodec: 'auto',        // 'auto' | 'avc' | 'hevc' | 'av1'
  prefAudio: 'best',        // 'best' | 'aac' | 'flac' | 'dolby'
  theme: 'auto',            // 'auto' | 'light' | 'dark'
  filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
};

const listeners = new Set();

export function onPrefsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emitChange(patch) {
  for (const fn of listeners) {
    try { fn(patch); } catch {}
  }
}

export function isAdvancedMode() {
  return getLS(STORAGE_KEYS.DOWNLOAD_MODE, 'advanced') !== 'normal';
}

export function isMergeEnabled() {
  return getLS(STORAGE_KEYS.MERGE_MODE, 'on') !== 'off';
}

export function isPanelHidden() {
  return getLS(STORAGE_KEYS.PANEL_SHOW, 'show') === 'hide';
}

export function getBatchQn() {
  return getLS(STORAGE_KEYS.BATCH_QN, '') || '';
}

export function getBatchDelay() {
  const n = Number(getLS(STORAGE_KEYS.BATCH_DELAY, '3'));
  return Number.isFinite(n) && n > 0 ? n : 3;
}

export function getPrefCodec() {
  const v = getLS(STORAGE_KEYS.PREF_CODEC, 'auto');
  return ['auto', 'avc', 'hevc', 'av1'].includes(v) ? v : 'auto';
}

export function getPrefAudio() {
  const v = getLS(STORAGE_KEYS.PREF_AUDIO, 'best');
  return ['best', 'aac', 'flac', 'dolby'].includes(v) ? v : 'best';
}

export function getTheme() {
  const v = getLS(STORAGE_KEYS.PREF_THEME, 'auto');
  return ['auto', 'light', 'dark'].includes(v) ? v : 'auto';
}

export function getFilenameTemplate() {
  return getLS(STORAGE_KEYS.PREF_TEMPLATE, DEFAULT_FILENAME_TEMPLATE) || DEFAULT_FILENAME_TEMPLATE;
}

export function readAllPrefs() {
  return {
    downloadMode: isAdvancedMode() ? 'advanced' : 'normal',
    mergeMode: isMergeEnabled() ? 'on' : 'off',
    panelShow: isPanelHidden() ? 'hide' : 'show',
    batchQn: getBatchQn(),
    batchDelay: getBatchDelay(),
    prefCodec: getPrefCodec(),
    prefAudio: getPrefAudio(),
    theme: getTheme(),
    filenameTemplate: getFilenameTemplate(),
  };
}

export function writePrefs(patch, { silent = false } = {}) {
  if (!patch || typeof patch !== 'object') return;
  if (patch.downloadMode != null) setLS(STORAGE_KEYS.DOWNLOAD_MODE, patch.downloadMode === 'normal' ? 'normal' : 'advanced');
  if (patch.mergeMode != null) setLS(STORAGE_KEYS.MERGE_MODE, patch.mergeMode === 'off' ? 'off' : 'on');
  if (patch.panelShow != null) setLS(STORAGE_KEYS.PANEL_SHOW, patch.panelShow === 'hide' ? 'hide' : 'show');
  if (patch.batchQn != null) setLS(STORAGE_KEYS.BATCH_QN, String(patch.batchQn));
  if (patch.batchDelay != null) {
    const n = Number(patch.batchDelay);
    if (Number.isFinite(n) && n > 0) setLS(STORAGE_KEYS.BATCH_DELAY, String(n));
  }
  if (patch.prefCodec != null) setLS(STORAGE_KEYS.PREF_CODEC, String(patch.prefCodec));
  if (patch.prefAudio != null) setLS(STORAGE_KEYS.PREF_AUDIO, String(patch.prefAudio));
  if (patch.theme != null) setLS(STORAGE_KEYS.PREF_THEME, String(patch.theme));
  if (patch.filenameTemplate != null) setLS(STORAGE_KEYS.PREF_TEMPLATE, String(patch.filenameTemplate) || DEFAULT_FILENAME_TEMPLATE);
  if (!silent) emitChange(patch);
}
