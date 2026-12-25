// Isolated World 安全通信桥与状态代理
// 零信任 MV3 架构：
// - 97%+ 业务逻辑直接运行在 MV3 Isolated World，直连 chrome.storage.local 与 chrome.runtime.onMessage
// - 彻底废除 DOM 属性传递随机串与 window.postMessage 业务通信面
// - 通过一次性 MessageChannel/MessagePort 与 <= 3.5 KB 的 MAIN 只读状态适配层建立私有信道

import { BRIDGE_CHANNEL, HOST_ID, ADAPTER_SCRIPT_ID, PORT_INIT_CHANNEL } from '../shared/constants.js';
import { getExtensionApi, getRuntimeUrl } from '../shared/webext-compat.js';
import { detectBilibiliRoute } from '../api/route-adapters.js';
import { onPrefsChange, readAllPrefs, writePrefs } from '../state/preferences.js';
import { batchState } from '../state/batch-store.js';
import { runtime } from '../state/runtime-store.js';
import { exportHistoryJson, listHistory, setHistorySyncHook } from '../persistence/history-store.js';
import { clearUpListCaches } from '../api/up-archive.js';

export const STORAGE_PREFS_KEY = 'bh_prefs_v31';
export const STORAGE_HISTORY_KEY = 'bh_history_summary_v31';

const PREF_ALLOWED_KEYS = new Set([
  'downloadMode',
  'mergeMode',
  'panelShow',
  'batchQn',
  'batchDelay',
  'prefCodec',
  'prefAudio',
  'theme',
  'filenameTemplate',
]);

/** @type {MessagePort | null} */
let adapterPort = null;
/** @type {MessagePort | null} */
let adapterPeerPort = null;
let initialized = false;
let stateReqSeq = 1;
/** @type {Map<string, { resolve: (v: any) => void, timer: any }>} */
const pendingStateReqs = new Map();
/** @type {any} */
let latestAdapterSnapshot = null;

/** @type {Record<string, any>} */
let handlers = {
  onPrefsSync: null,
  onTogglePanel: null,
  onBatchPause: null,
  onBatchCancel: null,
  onRouteChange: null,
  onPlayurlCapture: null,
  getStatusSnapshot: null,
};

export function sanitizePrefsPatch(raw) {
  if (!raw || typeof raw !== 'object') return null;
  /** @type {Record<string, any>} */
  const clean = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!PREF_ALLOWED_KEYS.has(k)) continue;
    if (k === 'batchDelay') {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 1 && n <= 60) clean[k] = n;
    } else if (typeof v === 'string' && v.length <= 200) {
      clean[k] = v;
    }
  }
  return Object.keys(clean).length ? clean : null;
}

export function getLatestAdapterSnapshot() {
  return latestAdapterSnapshot;
}

/** 通过私有 MessagePort 向 MAIN 世界极简适配层请求只读页面状态快照 */
export function requestMainPageState(timeoutMs = 1500) {
  if (!adapterPort) {
    return Promise.resolve(latestAdapterSnapshot);
  }
  return new Promise((resolve) => {
    const reqId = `st_${stateReqSeq++}`;
    const timer = setTimeout(() => {
      pendingStateReqs.delete(reqId);
      resolve(latestAdapterSnapshot);
    }, timeoutMs);
    /** @type {any} */ (timer)?.unref?.();
    pendingStateReqs.set(reqId, { resolve, timer });
    try {
      adapterPort?.postMessage({ type: 'GET_STATE', reqId });
    } catch {
      clearTimeout(timer);
      pendingStateReqs.delete(reqId);
      resolve(latestAdapterSnapshot);
    }
  });
}

function attachMainAdapter() {
  if (typeof document === 'undefined' || typeof MessageChannel !== 'function') return false;
  if (adapterPort) return true;

  const mc = new MessageChannel();
  /** @type {any} */ (mc.port1)?.unref?.();
  /** @type {any} */ (mc.port2)?.unref?.();
  adapterPort = mc.port1;
  adapterPeerPort = mc.port2;
  adapterPort.onmessage = (ev) => {
    const data = ev.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'ADAPTER_READY' && data.snapshot) {
      latestAdapterSnapshot = data.snapshot;
      return;
    }
    if (data.type === 'STATE_REPLY') {
      if (data.snapshot) latestAdapterSnapshot = data.snapshot;
      const pending = data.reqId ? pendingStateReqs.get(data.reqId) : null;
      if (pending) {
        pendingStateReqs.delete(data.reqId);
        clearTimeout(pending.timer);
        pending.resolve(data.snapshot || latestAdapterSnapshot);
      }
      return;
    }
    if (data.type === 'ROUTE_CHANGE' && typeof data.href === 'string') {
      try { handlers.onRouteChange?.(data.href); } catch {}
      return;
    }
    if (data.type === 'PLAYURL_CAPTURE' && data.payload) {
      try { handlers.onPlayurlCapture?.(data.payload); } catch {}
    }
  };

  const transferPort = () => {
    const origin = globalThis.window?.location?.origin;
    if (!origin || origin === 'null') return;
    try {
      window.postMessage({ channel: PORT_INIT_CHANNEL }, origin, [mc.port2]);
    } catch {}
  };

  const existing = document.getElementById(ADAPTER_SCRIPT_ID);
  if (existing) {
    transferPort();
    return true;
  }

  const adapterUrl = getRuntimeUrl('bilibili-helper-page-adapter.js');
  if (!adapterUrl) return false;

  const script = document.createElement('script');
  script.id = ADAPTER_SCRIPT_ID;
  script.src = adapterUrl;
  script.async = false;
  script.addEventListener('load', () => transferPort(), { once: true });
  (document.head || document.documentElement).appendChild(script);
  return true;
}

export function buildDefaultStatusSnapshot() {
  const meta = runtime.currentVideoMeta || {};
  const hist = listHistory();
  const route = detectBilibiliRoute();
  const isSupportedRoute = route.kind !== 'other';
  const panelMounted = !!runtime.shadowRoot || !!globalThis.document?.getElementById?.(HOST_ID);
  return {
    onBilibili: true,
    isMediaPage: isSupportedRoute,
    routeKind: route.kind,
    panelMounted,
    url: globalThis.window?.location?.href || '',
    title: meta.title || globalThis.document?.title || '',
    bvid: meta.bvid || '',
    quality: runtime.currentParsed?.qualityDescription || '',
    panelVisible: readAllPrefs().panelShow !== 'hide',
    batch: {
      phase: batchState.phase,
      running: batchState.running,
      paused: batchState.paused,
      currentIndex: batchState.currentIndex,
      totalCount: batchState.totalCount,
      okCount: batchState.okCount,
      skipCount: batchState.skipCount,
      failCount: batchState.failCount,
      riskState: batchState.riskState,
      lastStatus: batchState.lastStatus,
    },
    historyCount: hist.length,
    recentHistory: hist.slice(0, 20),
  };
}

function readExtStorageLocal(keys, onResult) {
  const api = getExtensionApi();
  if (!api?.storage?.local?.get) return;
  let handled = false;
  const finish = (res) => {
    if (handled) return;
    handled = true;
    onResult(res || {});
  };
  try {
    const ret = api.storage.local.get(keys, finish);
    if (ret && typeof ret.then === 'function') ret.then(finish, () => {});
  } catch {
    try {
      const ret = api.storage.local.get(keys);
      if (ret && typeof ret.then === 'function') ret.then(finish, () => {});
    } catch {}
  }
}

function writeExtStorageLocal(items) {
  const api = getExtensionApi();
  if (!api?.storage?.local?.set) return;
  try {
    const ret = api.storage.local.set(items);
    if (ret && typeof ret.catch === 'function') ret.catch(() => {});
  } catch {}
}

function savePrefsToChromeStorage(prefsObj) {
  const clean = sanitizePrefsPatch(prefsObj);
  if (!clean) return;
  readExtStorageLocal([STORAGE_PREFS_KEY], (res) => {
    const prev = sanitizePrefsPatch(res?.[STORAGE_PREFS_KEY]) || {};
    const merged = { ...prev, ...clean };
    writeExtStorageLocal({ [STORAGE_PREFS_KEY]: merged });
  });
}

function saveHistorySummaryToChromeStorage(items) {
  if (!getExtensionApi()?.storage?.local || !Array.isArray(items)) return;
  const trimmed = {
    total: items.length,
    updatedAt: Date.now(),
    recent: items
      .filter((it) => it && typeof it === 'object')
      .slice(0, 30)
      .map((it) => ({
        id: String(it.id || ''),
        bvid: String(it.bvid || ''),
        title: String(it.title || '').slice(0, 120),
        qn: String(it.qn || '').slice(0, 32),
        size: Number(it.size) || 0,
        ts: Number(it.ts) || 0,
        url: typeof it.url === 'string' && it.url.startsWith('https://www.bilibili.com/') ? it.url : '',
      })),
  };
  writeExtStorageLocal({ [STORAGE_HISTORY_KEY]: trimmed });
}

/** 处理来自 Popup 的扩展内消息（纯函数抽取，便于单元测试） */
export function handleExtensionCommand(msg) {
  if (!msg || typeof msg !== 'object' || msg.channel !== BRIDGE_CHANNEL) {
    return null;
  }
  switch (msg.type) {
    case 'CMD_GET_STATUS':
      return {
        ok: true,
        data: handlers.getStatusSnapshot ? handlers.getStatusSnapshot() : buildDefaultStatusSnapshot(),
      };
    case 'CMD_TOGGLE_PANEL': {
      const nextShow = handlers.onTogglePanel ? handlers.onTogglePanel() : undefined;
      return { ok: true, data: { ok: true, panelVisible: nextShow } };
    }
    case 'CMD_BATCH_PAUSE': {
      const paused = handlers.onBatchPause ? handlers.onBatchPause() : false;
      return { ok: true, data: { ok: true, paused, batch: buildDefaultStatusSnapshot().batch } };
    }
    case 'CMD_BATCH_CANCEL': {
      handlers.onBatchCancel?.();
      return { ok: true, data: { ok: true, batch: buildDefaultStatusSnapshot().batch } };
    }
    case 'CMD_CLEAR_UP_CACHE': {
      const removed = clearUpListCaches();
      return { ok: true, data: { ok: true, removed } };
    }
    case 'CMD_EXPORT_HISTORY':
      return { ok: true, data: { ok: true, json: exportHistoryJson() } };
    default:
      return { ok: false, error: 'unsupported command' };
  }
}

export function setBridgeHandlers(callbacks = {}) {
  handlers = { ...handlers, ...callbacks };
}

/** 初始化 Isolated World 桥接器：直连 chrome.storage.local / chrome.runtime 并建立私有 MessagePort */
export function initPageBridge(callbacks = {}) {
  handlers = { ...handlers, ...callbacks };
  if (initialized) {
    return { portReady: !!adapterPort, baseUrl: runtime.extBaseUrl || '' };
  }
  initialized = true;

  const extApi = getExtensionApi();
  try {
    const baseUrl = getRuntimeUrl('');
    if (baseUrl) {
      runtime.extBaseUrl = baseUrl;
    }
  } catch {}

  // 从扩展 storage.local 恢复持久化偏好（兼容 Chrome / Edge / Firefox）
  readExtStorageLocal([STORAGE_PREFS_KEY], (res) => {
    const clean = sanitizePrefsPatch(res?.[STORAGE_PREFS_KEY]);
    if (clean) {
      writePrefs(clean, { silent: true });
      try { handlers.onPrefsSync?.(readAllPrefs()); } catch {}
    }
  });

  // 本地偏好变更直写 storage.local
  onPrefsChange(() => {
    savePrefsToChromeStorage(readAllPrefs());
  });

  // 历史记录变更直写摘要到 storage.local
  setHistorySyncHook((items) => {
    saveHistorySummaryToChromeStorage(items);
  });

  // 监听来自 Popup 或其他标签页的 storage.local 偏好更新
  try {
    if (extApi?.storage?.onChanged) {
      extApi.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        const clean = sanitizePrefsPatch(changes[STORAGE_PREFS_KEY]?.newValue);
        if (clean) {
          writePrefs(clean, { silent: true });
          try { handlers.onPrefsSync?.(readAllPrefs()); } catch {}
        }
      });
    }
  } catch {}

  // 直连 runtime.onMessage 响应 Popup 指令（零 window.postMessage 中转）
  try {
    if (extApi?.runtime?.onMessage) {
      extApi.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        const reply = handleExtensionCommand(msg);
        if (!reply) return false;
        sendResponse(reply);
        return false;
      });
    }
  } catch {}

  // 建立私有 MessageChannel/MessagePort 连接至 <= 3.5 KB MAIN 只读适配层
  attachMainAdapter();

  const initialHist = listHistory();
  if (initialHist.length > 0) {
    saveHistorySummaryToChromeStorage(initialHist);
  }

  return { portReady: !!adapterPort, baseUrl: runtime.extBaseUrl || '' };
}

/** 仅测试用复位桥接状态 */
export function _resetBridgeForTests() {
  initialized = false;
  if (adapterPort) {
    try { adapterPort.close(); } catch {}
  }
  if (adapterPeerPort) {
    try { adapterPeerPort.close(); } catch {}
  }
  adapterPort = null;
  adapterPeerPort = null;
  latestAdapterSnapshot = null;
  for (const [, p] of pendingStateReqs) clearTimeout(p.timer);
  pendingStateReqs.clear();
}
