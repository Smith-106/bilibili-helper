// MV3 Popup 控制中心逻辑（全量 9 项偏好实时同步、主题联动、远程暂停/取消批量、零 innerHTML）

import { BRIDGE_CHANNEL } from '../shared/constants.js';
import { formatBytes } from '../shared/utils.js';
import { APP_VERSION } from '../shared/version.js';
import {
  getExtensionApi,
  getManifestSafe,
  storageLocalGet,
  tabsQueryActive,
  tabsSendMessageSafe,
} from '../shared/webext-compat.js';

const STORAGE_PREFS_KEY = 'bh_prefs_v31';
const STORAGE_HISTORY_KEY = 'bh_history_summary_v31';

let activeTabId = null;

function $(id) {
  return document.getElementById(id);
}

function showToast(msg) {
  const el = $('action-toast');
  if (el) el.textContent = msg;
}

export function applyPopupTheme(theme) {
  const safe = theme === 'dark' || theme === 'light' || theme === 'auto' ? theme : 'auto';
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-theme', safe);
  }
  return safe;
}

async function sendTabCommand(tabId, type, payload = {}) {
  const res = await tabsSendMessageSafe(tabId, { channel: BRIDGE_CHANNEL, type, payload });
  if (!res.ok) return { ok: false, error: res.error };
  return res.response || { ok: false };
}

export function renderHistory(summary) {
  const countEl = $('history-count');
  const listEl = $('history-list');
  if (!listEl) return;

  const total = Number(summary?.total || 0);
  const recent = Array.isArray(summary?.recent) ? summary.recent : [];
  if (countEl) countEl.textContent = `${total} 条`;

  const nodes = [];
  if (recent.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-text';
    empty.textContent = '暂无同步的下载历史';
    nodes.push(empty);
  } else {
    for (const item of recent.slice(0, 12)) {
      const link = document.createElement('a');
      link.className = 'history-item';
      link.href = item.url && item.url.startsWith('https://www.bilibili.com/') ? item.url : 'https://www.bilibili.com/';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';

      const title = document.createElement('span');
      title.className = 'history-title';
      title.textContent = item.title || item.bvid || '未命名视频';

      const meta = document.createElement('span');
      meta.className = 'history-qn';
      meta.textContent = [item.qn, item.size ? formatBytes(item.size) : ''].filter(Boolean).join(' · ');

      link.appendChild(title);
      link.appendChild(meta);
      nodes.push(link);
    }
  }
  if (typeof listEl.replaceChildren === 'function') {
    listEl.replaceChildren(...nodes);
  } else {
    while (listEl.firstChild) listEl.removeChild(listEl.firstChild);
    for (const n of nodes) listEl.appendChild(n);
  }
}

export function hydratePrefsForm(prefs) {
  const data = {
    downloadMode: 'advanced',
    mergeMode: 'on',
    panelShow: 'show',
    batchQn: '',
    batchDelay: 3,
    prefCodec: 'auto',
    prefAudio: 'best',
    theme: 'auto',
    filenameTemplate: '{index}_{title}',
    ...(prefs || {}),
  };
  applyPopupTheme(data.theme);
  for (const el of document.querySelectorAll('[data-pref]')) {
    const ctrl = /** @type {HTMLSelectElement | HTMLInputElement} */ (el);
    const key = ctrl.dataset.pref;
    if (key && data[key] != null) ctrl.value = String(data[key]);
  }
}

function persistPrefChange(key, rawValue) {
  if (!key) return;
  const val = key === 'batchDelay' ? Number(rawValue) : String(rawValue);
  if (key === 'theme') applyPopupTheme(val);
  const api = getExtensionApi();
  if (!api?.storage?.local) return;
  let handled = false;
  const apply = (res) => {
    if (handled) return;
    handled = true;
    const cur = { ...(res?.[STORAGE_PREFS_KEY] || {}) };
    cur[key] = val;
    const setRet = api.storage.local.set({ [STORAGE_PREFS_KEY]: cur }, () => {
      showToast('设置已保存并同步到 B 站页面');
    });
    if (setRet && typeof setRet.then === 'function') {
      setRet.then(() => showToast('设置已保存并同步到 B 站页面'), () => {});
    }
  };
  const getRet = api.storage.local.get([STORAGE_PREFS_KEY], apply);
  if (getRet && typeof getRet.then === 'function') getRet.then(apply, () => {});
}

function bindPrefsListeners() {
  for (const el of document.querySelectorAll('[data-pref]')) {
    const ctrl = /** @type {HTMLSelectElement | HTMLInputElement} */ (el);
    const eventName = ctrl.tagName === 'INPUT' ? 'input' : 'change';
    ctrl.addEventListener(eventName, () => {
      persistPrefChange(ctrl.dataset.pref, ctrl.value);
    });
  }
}

function renderBatchRemoteControls(batch) {
  const row = $('batch-remote-row');
  const pauseBtn = $('btn-batch-pause');
  if (!row) return;
  if (batch?.running) {
    row.classList.remove('hidden');
    if (pauseBtn) pauseBtn.textContent = batch.paused ? '继续批量' : '暂停批量';
  } else {
    row.classList.add('hidden');
  }
}

export async function inspectActiveTab() {
  const badge = $('tab-badge');
  const titleEl = $('tab-title');
  const metaEl = $('tab-meta');
  const toggleBtn = /** @type {HTMLButtonElement | null} */ ($('btn-toggle-panel'));

  const tabs = await tabsQueryActive();
  const tab = tabs?.[0];
  if (!tab || !tab.id || !/^https:\/\/(www\.|space\.)?bilibili\.com\//i.test(tab.url || '')) {
    if (badge) badge.textContent = '非 B 站页面';
    if (titleEl) titleEl.textContent = '请切换到 B 站视频、番剧、空间或收藏夹页面使用';
    if (metaEl) metaEl.textContent = '支持普通投稿、合集、多P、番剧、空间、收藏夹、稍后再看与课堂';
    renderBatchRemoteControls(null);
    return;
  }

  activeTabId = tab.id;
  const res = await sendTabCommand(tab.id, 'CMD_GET_STATUS');
  if (!res.ok || !res.data) {
    if (badge) badge.textContent = '请刷新页面';
    if (titleEl) titleEl.textContent = tab.title || 'B 站页面';
    if (metaEl) metaEl.textContent = '扩展刚更新或尚未注入，请刷新该 B 站标签页';
    renderBatchRemoteControls(null);
    return;
  }

  const snap = res.data;
  const canToggle = !!(snap.isMediaPage || snap.panelMounted);
  if (toggleBtn) toggleBtn.disabled = !canToggle;
  if (badge) {
    badge.textContent = snap.batch?.running
      ? `批量 ${snap.batch.currentIndex}/${snap.batch.totalCount}`
      : canToggle
        ? '已连接'
        : '非内容页';
    badge.classList.toggle('active', canToggle);
  }
  if (titleEl) titleEl.textContent = snap.title || tab.title || 'B 站页面';
  if (metaEl) {
    if (!canToggle) {
      metaEl.textContent = '请打开具体的视频、番剧、UP 主空间、收藏夹、稍后再看或课堂页面';
    } else {
      const pieces = [
        snap.bvid || '',
        snap.quality || '',
        snap.batch?.running ? snap.batch.lastStatus : snap.panelVisible ? '悬浮面板已展开' : '悬浮面板已收起',
      ].filter(Boolean);
      metaEl.textContent = pieces.join(' · ');
    }
  }
  renderBatchRemoteControls(snap.batch);
}

export function initPopup() {
  const api = getExtensionApi();
  const manifest = getManifestSafe();
  if (manifest?.version && $('ext-version')) {
    $('ext-version').textContent = `v${manifest.version}`;
  }

  if (api?.storage?.local) {
    let hydrated = false;
    const applyInitial = (res) => {
      if (hydrated) return;
      hydrated = true;
      hydratePrefsForm(res?.[STORAGE_PREFS_KEY]);
      renderHistory(res?.[STORAGE_HISTORY_KEY]);
    };
    const ret = api.storage.local.get([STORAGE_PREFS_KEY, STORAGE_HISTORY_KEY], applyInitial);
    if (ret && typeof ret.then === 'function') ret.then(applyInitial, () => {});
  }

  bindPrefsListeners();
  if (api?.tabs?.query) {
    inspectActiveTab();
  }

  $('btn-open-bili')?.addEventListener('click', () => {
    api?.tabs?.create?.({ url: 'https://www.bilibili.com/' });
  });

  $('btn-toggle-panel')?.addEventListener('click', async () => {
    if (!activeTabId) return;
    const res = await sendTabCommand(activeTabId, 'CMD_TOGGLE_PANEL');
    if (res.ok) {
      showToast(res.data?.panelVisible ? '已展开页面悬浮面板' : '已收起页面悬浮面板');
      inspectActiveTab();
    }
  });

  $('btn-batch-pause')?.addEventListener('click', async () => {
    if (!activeTabId) return;
    const res = await sendTabCommand(activeTabId, 'CMD_BATCH_PAUSE');
    if (res.ok) {
      showToast(res.data?.paused ? '已远程暂停当前批量任务' : '已恢复继续执行批量任务');
      renderBatchRemoteControls(res.data?.batch);
      inspectActiveTab();
    }
  });

  $('btn-batch-cancel')?.addEventListener('click', async () => {
    if (!activeTabId) return;
    const res = await sendTabCommand(activeTabId, 'CMD_BATCH_CANCEL');
    if (res.ok) {
      showToast('已发送远程取消批量指令');
      renderBatchRemoteControls(res.data?.batch);
      inspectActiveTab();
    }
  });

  $('btn-clear-up')?.addEventListener('click', async () => {
    if (!activeTabId) {
      showToast('请在 B 站标签页中执行清理');
      return;
    }
    const res = await sendTabCommand(activeTabId, 'CMD_CLEAR_UP_CACHE');
    if (res.ok) {
      showToast(`已清理 ${res.data?.removed || 0} 份 UP 列表缓存与冷却标记`);
    } else {
      showToast('清理失败，请先刷新 B 站页面');
    }
  });

  $('btn-export-history')?.addEventListener('click', async () => {
    let jsonText = '';
    if (activeTabId) {
      const res = await sendTabCommand(activeTabId, 'CMD_EXPORT_HISTORY');
      if (res.ok && res.data?.json) jsonText = res.data.json;
    }
    if (!jsonText) {
      const stored = await storageLocalGet([STORAGE_HISTORY_KEY]);
      jsonText = JSON.stringify(
        {
          schema: 'bilibili-helper-history/v2',
          version: manifest?.version || APP_VERSION,
          exportedAt: new Date().toISOString(),
          items: stored?.[STORAGE_HISTORY_KEY]?.recent || [],
        },
        null,
        2
      );
    }
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bilibili-helper-history-${Date.now()}.json`;
    a.click();
    const revokeTimer = setTimeout(() => URL.revokeObjectURL(url), 10_000);
    /** @type {any} */ (revokeTimer)?.unref?.();
    showToast('已导出下载历史 JSON 备份');
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initPopup);
}
