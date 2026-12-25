import test from 'node:test';
import assert from 'node:assert/strict';

import {
  _resetBridgeForTests,
  buildDefaultStatusSnapshot,
  handleExtensionCommand,
  initPageBridge,
  requestMainPageState,
  sanitizePrefsPatch,
  setBridgeHandlers,
  STORAGE_PREFS_KEY,
} from '../src/bridge/page-bridge.js';
import {
  _resetPanelForTests,
  applyThemeToHost,
  ensurePanelMounted,
  refreshPendingCheckpoint,
  renderAllTabs,
  setCurrentRouteContext,
  setCurrentVideoContext,
  setReloadHandler,
  switchTab,
  togglePanelVisibility,
} from '../src/ui/panel.js';
import { reloadCurrentPage, startPageObserver } from '../src/ui/observer.js';
import { boot, injectFullscreenStyle, maybeRedirectShortVideoPath } from '../src/entries/content-script.js';
import { applyPopupTheme, hydratePrefsForm, initPopup, inspectActiveTab, renderHistory } from '../src/popup/popup.js';
import { clearLogs, getLogCount, getLogsText, log, onLogChange, setLogRoot, setLogSink } from '../src/shared/logger.js';
import { ADAPTER_SCRIPT_ID, BRIDGE_CHANNEL, HOST_ID, LIMITS, PORT_INIT_CHANNEL } from '../src/shared/constants.js';
import { runtime } from '../src/state/runtime-store.js';
import { batchState, finishBatchOperation } from '../src/state/batch-store.js';
import { writePrefs } from '../src/state/preferences.js';
import { addHistoryRecord, clearHistory } from '../src/persistence/history-store.js';
import { saveQueueCheckpoint, clearQueueCheckpoint } from '../src/persistence/queue-checkpoint.js';
import { installMiniDomEnv, MiniEvent } from './helpers/mini-dom.mjs';

function flushMicrotasks(ms = 25) {
  return new Promise((r) => setTimeout(r, ms));
}

function sampleParsed() {
  return {
    code: 0,
    qualityDescription: '1080P 高清',
    dash: {
      video: { id: 80, codecid: 7, codecKey: 'avc', codecShort: 'AVC', qualityLabel: '1080P', url: 'https://v.test/v.m4s', size: 100 },
      audio: { id: 30280, kind: 'aac', label: 'AAC 192K', url: 'https://a.test/a.m4s', size: 50 },
    },
    durl: [{ url: 'https://d.test/1.mp4', size: 200 }],
    streams: {
      qualityLabels: { 80: '1080P 高清' },
      videos: [{ id: 80, codecid: 7, codecKey: 'avc', codecShort: 'AVC', qualityLabel: '1080P', url: 'https://v.test/v.m4s', size: 100, backups: ['https://v2.test/v.m4s'] }],
      audios: [{ id: 30280, kind: 'aac', label: 'AAC 192K', url: 'https://a.test/a.m4s', size: 50 }],
      durl: [{ url: 'https://d.test/1.mp4', size: 200 }],
    },
  };
}

// ---------- 1. src/entries/page-state-adapter.js (直接模块导入覆盖) ----------
test('page-state-adapter.js: direct import handles port handshake, GET_STATE, ROUTE_CHANGE & PLAYURL_CAPTURE', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1adapt0001');
  try {
    env.win.__INITIAL_STATE__ = { videoData: { bvid: 'BV1adapt0001', title: 'Adapter Title' } };
    env.win.__PLAYURL_HYDRATE_DATA__ = { epInfo: { id: 9 } };
    const nextScript = env.doc.createElement('script');
    nextScript.id = '__NEXT_DATA__';
    nextScript.textContent = JSON.stringify({ props: { pageProps: { ok: true } } });
    env.doc.head.appendChild(nextScript);

    await import('../src/entries/page-state-adapter.js');
    assert.equal(env.win.__BH_PAGE_ADAPTER_READY__, true);

    // 伪造跨源/错误 channel 消息必须被静默忽略
    const badMc = new MessageChannel();
    env.win.dispatchEvent(new MiniEvent('message', { data: { channel: PORT_INIT_CHANNEL }, origin: 'https://evil.test', source: env.win, ports: [badMc.port2] }));
    env.win.dispatchEvent(new MiniEvent('message', { data: { channel: 'wrong' }, origin: env.loc.origin, source: env.win, ports: [badMc.port2] }));
    badMc.port1.close();
    badMc.port2.close();

    // 合法同源一次性 MessagePort 握手
    const mc = new MessageChannel();
    const received = [];
    mc.port1.onmessage = (e) => received.push(e.data);
    env.win.postMessage({ channel: PORT_INIT_CHANNEL }, env.loc.origin, [mc.port2]);
    await flushMicrotasks(40);

    assert.equal(received[0]?.type, 'ADAPTER_READY');
    assert.equal(received[0]?.snapshot?.initialState?.videoData?.bvid, 'BV1adapt0001');
    assert.equal(received[0]?.snapshot?.nextData?.props?.pageProps?.ok, true);

    // GET_STATE 双向查询
    mc.port1.postMessage({ type: 'GET_STATE', reqId: 'req_1' });
    await flushMicrotasks(40);
    assert.ok(received.some((m) => m.type === 'STATE_REPLY' && m.reqId === 'req_1'));

    // history.pushState / replaceState / popstate 触发 ROUTE_CHANGE
    env.hist.pushState({}, '', '/video/BV1adapt0002');
    env.hist.replaceState({}, '', '/video/BV1adapt0003');
    env.win.dispatchEvent(new MiniEvent('popstate'));
    await flushMicrotasks(40);
    assert.ok(received.some((m) => m.type === 'ROUTE_CHANGE' && m.href.includes('BV1adapt0002')));

    // XMLHttpRequest /playurl 拦截上报 PLAYURL_CAPTURE
    const xhr = new env.FakeXHR();
    xhr.open('GET', 'https://api.bilibili.com/pgc/player/web/playurl?avid=11&cid=22&ep_id=33&bvid=BV1adapt0003');
    xhr.send();
    xhr._emitLoad(JSON.stringify({ result: { video_info: { quality: 80 } } }));
    // 非 playurl 与 arraybuffer 响应应静默跳过
    const xhr2 = new env.FakeXHR();
    xhr2.open('GET', 'https://api.bilibili.com/x/other');
    xhr2.send();
    xhr2._emitLoad('{}');
    const xhr3 = new env.FakeXHR();
    xhr3.open('GET', 'https://api.bilibili.com/x/player/playurl');
    xhr3.send();
    xhr3._emitLoad('{}', null, 'arraybuffer');

    await flushMicrotasks(40);
    const cap = received.find((m) => m.type === 'PLAYURL_CAPTURE');
    assert.ok(cap);
    assert.equal(cap.payload.cid, 22);
    assert.equal(cap.payload.bvid, 'BV1adapt0003');

    mc.port1.close();
  } finally {
    env.restore();
  }
});

// ---------- 2. src/bridge/page-bridge.js ----------
test('page-bridge.js: sanitizePrefsPatch, commands, chrome.storage sync & MessagePort state request', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1brg00001');
  _resetBridgeForTests();
  try {
    assert.equal(sanitizePrefsPatch(null), null);
    assert.deepEqual(
      sanitizePrefsPatch({ theme: 'dark', batchDelay: 6, unknown: 'drop', batchDelayBad: 999 }),
      { theme: 'dark', batchDelay: 6 }
    );
    assert.equal(sanitizePrefsPatch({ batchDelay: 999 }), null);

    // 预置 chrome.storage.local 偏好
    env.chrome._store[STORAGE_PREFS_KEY] = { theme: 'dark', batchDelay: 12 };
    let syncedPrefs = null;
    let toggled = 0;
    let paused = false;
    let cancelled = 0;
    let routeChanged = '';
    let capturedPayload = null;

    // 拦截 adapter script 注入，触发 load 并作为 port2 端回传消息
    env.win.addEventListener('message', (ev) => {
      if (ev.data?.channel === PORT_INIT_CHANNEL && ev.ports?.[0]) {
        const p2 = ev.ports[0];
        p2.onmessage = (m) => {
          if (m.data?.type === 'GET_STATE') {
            p2.postMessage({ type: 'STATE_REPLY', reqId: m.data.reqId, snapshot: { href: env.loc.href, ok: 1 } });
          }
        };
        p2.postMessage({ type: 'ADAPTER_READY', snapshot: { initialState: { ready: true } } });
        p2.postMessage({ type: 'ROUTE_CHANGE', href: 'https://www.bilibili.com/video/BV1brg00002' });
        p2.postMessage({ type: 'PLAYURL_CAPTURE', payload: { cid: 77 } });
      }
    });

    const initRes = initPageBridge({
      onPrefsSync: (p) => { syncedPrefs = p; },
      onTogglePanel: () => { toggled++; return true; },
      onBatchPause: () => { paused = !paused; return paused; },
      onBatchCancel: () => { cancelled++; },
      onRouteChange: (h) => { routeChanged = h; },
      onPlayurlCapture: (pl) => { capturedPayload = pl; },
    });
    assert.equal(initRes.portReady, true);
    assert.equal(syncedPrefs?.theme, 'dark');

    // 模拟 adapter script 加载完成以传输 port2
    const adapterScript = env.doc.getElementById(ADAPTER_SCRIPT_ID);
    assert.ok(adapterScript);
    adapterScript.dispatchEvent(new MiniEvent('load'));
    await flushMicrotasks(40);

    assert.equal(routeChanged, 'https://www.bilibili.com/video/BV1brg00002');
    assert.equal(capturedPayload?.cid, 77);

    const stateReply = await requestMainPageState(500);
    assert.equal(stateReply?.ok, 1);

    // 重复 initPageBridge 走幂等分支
    assert.equal(initPageBridge().portReady, true);

    // 测试偏好变更自动写入 chrome.storage.local，以及 chrome.storage.onChanged 反向同步
    writePrefs({ prefCodec: 'hevc' });
    assert.equal(env.chrome._store[STORAGE_PREFS_KEY]?.prefCodec, 'hevc');
    env.chrome._triggerStorageChange({ [STORAGE_PREFS_KEY]: { newValue: { theme: 'light' } } }, 'local');
    assert.equal(syncedPrefs?.theme, 'light');
    env.chrome._triggerStorageChange({ [STORAGE_PREFS_KEY]: { newValue: { theme: 'dark' } } }, 'sync'); // 非 local 忽略
    assert.equal(syncedPrefs?.theme, 'light');

    // 测试历史同步 hook
    addHistoryRecord({ bvid: 'BV1brg00001', title: 'H1', qn: '1080P', size: 100, url: 'https://www.bilibili.com/video/BV1brg00001' });

    // 测试 6 种 Popup 指令 + 非法指令
    assert.equal(handleExtensionCommand({ channel: 'other', type: 'CMD_GET_STATUS' }), null);
    assert.equal(env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_GET_STATUS' }).ok, true);
    assert.equal(env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_TOGGLE_PANEL' }).data.panelVisible, true);
    assert.equal(toggled, 1);
    assert.equal(env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_BATCH_PAUSE' }).data.paused, true);
    assert.equal(env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_BATCH_CANCEL' }).ok, true);
    assert.equal(cancelled, 1);
    assert.equal(env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_CLEAR_UP_CACHE' }).ok, true);
    assert.equal(env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_EXPORT_HISTORY' }).ok, true);
    assert.equal(env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_UNKNOWN' }).ok, false);

    const snap = buildDefaultStatusSnapshot();
    assert.equal(snap.onBilibili, true);
    assert.equal(snap.routeKind, 'video');
  } finally {
    _resetBridgeForTests();
    clearHistory();
    env.restore();
  }
});

// ---------- 3. src/shared/logger.js ----------
test('logger.js: setLogRoot, ring cap, redaction, DOM incremental append, clearLogs & callbacks', () => {
  const env = installMiniDomEnv();
  try {
    const box = env.doc.createElement('div');
    box.id = 'bh-log-box';
    const root = env.doc.createElement('div');
    root.appendChild(box);
    setLogRoot(root);

    const sinkLines = [];
    let lastCount = -1;
    setLogSink((line) => sinkLines.push(line));
    onLogChange((n) => { lastCount = n; });

    clearLogs();
    assert.equal(getLogCount(), 0);
    assert.equal(lastCount, 0);

    const circ = {};
    circ.self = circ;
    log('hello', new Error('err SESSDATA=secret123'), { message: 'obj-msg' }, { a: 1 }, circ, null);
    assert.equal(getLogCount(), 1);
    assert.ok(!getLogsText().includes('secret123'));
    assert.ok(sinkLines[0].includes('obj-msg'));
    assert.equal(box.childNodes.length, 1);

    // 验证超出 LOG_RING_MAX 自动裁剪
    for (let i = 0; i < LIMITS.LOG_RING_MAX + 15; i++) log(`line-${i}`);
    assert.equal(getLogCount(), LIMITS.LOG_RING_MAX);
    assert.equal(box.childNodes.length, LIMITS.LOG_RING_MAX);

    clearLogs();
    assert.equal(getLogCount(), 0);
    assert.equal(box.childNodes.length, 0);
    setLogSink(null);
    onLogChange(null);
    setLogRoot(null);
  } finally {
    env.restore();
  }
});

// ---------- 4. src/ui/panel.js (Closed Shadow DOM 完整交互覆盖) ----------
test('panel.js: mounts Closed Shadow DOM, handles tabs/roving tabindex, single/extras/batch/queue/settings actions & scoped Escape', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1pnl00001');
  _resetPanelForTests();
  try {
    let reloadCount = 0;
    setReloadHandler(() => { reloadCount++; });

    const shadow = ensurePanelMounted();
    assert.ok(shadow);
    const host = env.doc.getElementById(HOST_ID);
    assert.equal(host.shadowRoot, null, 'Closed Shadow DOM must hide shadowRoot');

    // 设置页面状态（多P + UP信息）
    runtime.currentPageState = {
      videoData: {
        aid: 100,
        bvid: 'BV1pnl00001',
        title: '面板测试视频',
        pic: 'https://i0.hdslb.com/cover.jpg@672w.webp',
        owner: { mid: 500, name: '测试UP' },
        pages: [
          { cid: 1001, page: 1, part: '第一章' },
          { cid: 1002, page: 2, part: '第二章' },
        ],
      },
    };
    setCurrentVideoContext(
      { aid: 100, bvid: 'BV1pnl00001', cid: 1001, page: 1, part: '第一章', title: '面板测试视频', up: '测试UP' },
      sampleParsed()
    );
    applyThemeToHost();

    // 展开/收起面板 & 头部按钮 & 日志抽屉
    shadow.getElementById('bh-collapse-btn').click();
    assert.equal(shadow.getElementById('bh-panel').classList.contains('bh-hidden'), true);
    shadow.getElementById('bh-fab').click();
    assert.equal(shadow.getElementById('bh-panel').classList.contains('bh-hidden'), false);
    shadow.getElementById('bh-refresh-btn').click();
    assert.equal(reloadCount, 1);

    shadow.getElementById('bh-log-toggle').click();
    assert.equal(shadow.getElementById('bh-log-toggle').getAttribute('aria-expanded'), 'true');
    log('panel log line');
    shadow.getElementById('bh-log-copy').click();
    shadow.getElementById('bh-log-clear').click();
    shadow.getElementById('bh-log-toggle').click();

    // Roving Tabindex 键盘导航：ArrowRight -> batch, End -> settings, ArrowLeft -> batch, Home -> single
    const singleTabBtn = shadow.getElementById('bh-tab-btn-single');
    singleTabBtn.dispatchEvent(new MiniEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(shadow.getElementById('bh-tab-btn-batch').getAttribute('aria-selected'), 'true');
    shadow.getElementById('bh-tab-btn-batch').dispatchEvent(new MiniEvent('keydown', { key: 'End', bubbles: true }));
    assert.equal(shadow.getElementById('bh-tab-btn-settings').getAttribute('aria-selected'), 'true');
    shadow.getElementById('bh-tab-btn-settings').dispatchEvent(new MiniEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assert.equal(shadow.getElementById('bh-tab-btn-batch').getAttribute('aria-selected'), 'true');
    shadow.getElementById('bh-tab-btn-batch').dispatchEvent(new MiniEvent('keydown', { key: 'Home', bubbles: true }));
    assert.equal(shadow.getElementById('bh-tab-btn-single').getAttribute('aria-selected'), 'true');

    // 面板内辅助功能（CLI / 切换 shell / 复制 / 关闭 / 封面 / 弹幕 / 字幕）
    env.win.fetch = async (url) => {
      const s = String(url);
      if (s.includes('cover.jpg')) return new Response(new Uint8Array([1, 2]), { status: 200 });
      if (s.includes('comment.bilibili.com')) return new Response('<i><d p="1,1,25,16777215,0,0,0,0">hi</d></i>', { status: 200 });
      if (s.includes('player/v2')) {
        return new Response(JSON.stringify({ code: 0, data: { subtitle: { subtitles: [{ lan: 'zh', lan_doc: '中文', subtitle_url: '//sub.test/1.json' }] } } }), { status: 200 });
      }
      if (s.includes('sub.test')) return new Response(JSON.stringify({ body: [{ from: 0, to: 1, content: 'sub' }] }), { status: 200 });
      return new Response(new Uint8Array([0, 0, 0, 8, 102, 116, 121, 112]), { status: 200 });
    };
    globalThis.fetch = env.win.fetch;

    shadow.querySelector('[data-action="open-cli"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="toggle-cli-shell"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="copy-cli"]').click();
    await flushMicrotasks();
    assert.ok(env.clipboardWrites.length >= 1);
    shadow.querySelector('[data-action="pick-video"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="pick-audio"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="close-cli"]').click();

    shadow.querySelector('[data-action="dl-cover"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="dl-danmaku-xml"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="dl-danmaku-ass"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="load-subs"]').click();
    await flushMicrotasks();
    const dlSubBtn = shadow.querySelector('[data-action="dl-sub"]');
    if (dlSubBtn) dlSubBtn.click();
    await flushMicrotasks();

    // 批量页：合集队列选择器（全选/全不选/反选/范围/筛选/音频/伴生/关闭） + 检查点丢弃
    await saveQueueCheckpoint({
      bucketKey: 'ck-1',
      sourceLabel: '测试断点',
      items: [{ cid: 1, bvid: 'BV1', title: 'E1' }],
      nextIndex: 0,
    });
    await refreshPendingCheckpoint();
    switchTab('batch');
    assert.ok(shadow.getElementById('bh-checkpoint-banner'));
    shadow.querySelector('[data-action="batch-discard-checkpoint"]').click();
    await flushMicrotasks();
    assert.equal(shadow.getElementById('bh-checkpoint-banner'), null);

    shadow.querySelector('[data-action="batch-open-collection"]').click();
    await flushMicrotasks();
    const rangeInput = shadow.getElementById('bh-q-range');
    rangeInput.value = '1';
    rangeInput.dispatchEvent(new MiniEvent('input', { bubbles: true }));
    shadow.querySelector('[data-action="q-apply-range"]').click();
    shadow.querySelector('[data-action="q-all"]').click();
    shadow.querySelector('[data-action="q-none"]').click();
    shadow.querySelector('[data-action="q-invert"]').click();

    const searchInput = shadow.getElementById('bh-q-search');
    searchInput.value = '第一';
    searchInput.dispatchEvent(new MiniEvent('input', { bubbles: true }));
    const optAudio = shadow.querySelector('[data-action="q-opt-audio"]');
    optAudio.checked = true;
    optAudio.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    const optSidecar = shadow.querySelector('[data-action="q-opt-sidecar"]');
    optSidecar.checked = true;
    optSidecar.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    const filterDone = shadow.querySelector('[data-action="q-filter-done"]');
    filterDone.checked = true;
    filterDone.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    const qToggle = shadow.querySelector('[data-action="q-toggle"]');
    if (qToggle) {
      qToggle.checked = false;
      qToggle.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    }
    shadow.querySelector('[data-action="q-close"]').click();
    shadow.querySelector('[data-action="batch-clear-done"]').click();

    // UP 关键词输入 & 收藏夹/稍后再看/课堂路由按钮
    const upKw = shadow.getElementById('bh-up-keyword');
    upKw.value = '前端';
    upKw.dispatchEvent(new MiniEvent('input', { bubbles: true }));

    setCurrentRouteContext({ kind: 'medialist', mediaId: 888 });
    env.win.fetch = async () => new Response(JSON.stringify({ code: 0, data: { info: { title: 'F', media_count: 1 }, has_more: false, medias: [{ id: 1, bvid: 'BV1f', title: 'Fav1' }] } }), { status: 200 });
    shadow.querySelector('[data-action="batch-fetch-fav"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="q-close"]')?.click();

    setCurrentRouteContext({ kind: 'toview' });
    env.win.fetch = async () => new Response(JSON.stringify({ code: 0, data: { count: 1, list: [{ aid: 1, bvid: 'BV1t', cid: 9, title: 'TV1' }] } }), { status: 200 });
    shadow.querySelector('[data-action="batch-fetch-toview"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="q-close"]')?.click();

    setCurrentRouteContext({ kind: 'cheese', epId: 7 });
    env.win.fetch = async () => new Response(JSON.stringify({ code: 0, data: { title: 'Ch', season_id: 2, episodes: [{ id: 7, aid: 1, cid: 2, title: 'L1', status: 1 }] } }), { status: 200 });
    switchTab('batch');
    shadow.querySelector('[data-action="batch-fetch-cheese"]').click();
    await flushMicrotasks();
    shadow.querySelector('[data-action="q-close"]')?.click();

    // 设置与历史页动作
    switchTab('settings');
    addHistoryRecord({ bvid: 'BV1set', title: '设置页历史', qn: '1080P', size: 512 });
    renderAllTabs();
    const themeSel = shadow.getElementById('bh-pref-theme');
    themeSel.value = 'dark';
    themeSel.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    assert.equal(host.getAttribute('data-theme'), 'dark');

    const tplInput = shadow.getElementById('bh-tpl-input');
    tplInput.value = '{bvid}_{title}';
    tplInput.dispatchEvent(new MiniEvent('input', { bubbles: true }));
    shadow.querySelector('[data-action="apply-tpl"]').click();

    const histSearch = shadow.getElementById('bh-hist-search');
    histSearch.value = '设置页';
    histSearch.dispatchEvent(new MiniEvent('input', { bubbles: true }));
    shadow.querySelector('[data-action="hist-export"]').click();
    shadow.querySelector('[data-action="maint-clear-up"]').click();
    shadow.querySelector('[data-action="maint-clear-nomerge"]').click();
    await flushMicrotasks();
    const histFile = shadow.getElementById('bh-hist-file');
    histFile.files = [{ text: async () => JSON.stringify({ items: [{ bvid: 'BV1imp', title: 'Imported' }] }) }];
    histFile.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    await flushMicrotasks();
    shadow.querySelector('[data-action="hist-del"]')?.click();
    shadow.querySelector('[data-action="hist-clear-all"]').click();

    // 全局快捷键：Alt+Shift+B 与面板作用域 Escape
    togglePanelVisibility(true);
    // 宿主外按 Escape 绝不收起面板
    shadow.activeElement = null;
    env.doc.dispatchEvent(new MiniEvent('keydown', { key: 'Escape', target: env.doc.body }));
    assert.equal(shadow.getElementById('bh-panel').classList.contains('bh-hidden'), false);
    // 面板内按 Escape 收起面板
    shadow.activeElement = shadow.getElementById('bh-tab-btn-single');
    env.doc.dispatchEvent(new MiniEvent('keydown', { key: 'Escape', target: host }));
    assert.equal(shadow.getElementById('bh-panel').classList.contains('bh-hidden'), true);
    // Alt+Shift+B 再次展开
    env.doc.dispatchEvent(new MiniEvent('keydown', { key: 'B', altKey: true, shiftKey: true, target: env.doc.body }));
    assert.equal(shadow.getElementById('bh-panel').classList.contains('bh-hidden'), false);
  } finally {
    await clearQueueCheckpoint();
    _resetPanelForTests();
    clearHistory();
    env.restore();
  }
});

// ---------- 5. src/ui/observer.js & src/entries/content-script.js ----------
test('observer.js & content-script.js: routes, SPA navigation, fullscreen style, /s/video/ redirect & boot', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/s/video/BV1short001');
  _resetPanelForTests();
  _resetBridgeForTests();
  runtime.currentVideoMeta = null;
  runtime.currentParsed = null;
  runtime.currentPageState = null;
  runtime.bangumiVideoInfo = null;
  try {
    // /s/video/ 短链重定向
    assert.equal(maybeRedirectShortVideoPath(env.loc), true);
    assert.equal(env.loc.pathname, '/video/BV1short001');
    assert.equal(maybeRedirectShortVideoPath(env.loc), false);

    // 注入全屏样式（幂等）
    assert.equal(injectFullscreenStyle(env.doc), true);
    assert.equal(injectFullscreenStyle(env.doc), false);

    // 非 B 站域名跳过 boot
    env.loc._setUrl('https://example.com/');
    assert.equal(boot(), false);

    // 普通视频页完整解析 + boot + quality MutationObserver
    env.loc._setUrl('https://www.bilibili.com/video/BV1obs00001?p=2');
    env.doc.cookie = 'bhx123=1; SESSDATA=keepme';
    const qMenu = env.doc.createElement('div');
    qMenu.className = 'bpx-player-ctrl-quality-menu';
    const qActive = env.doc.createElement('li');
    qActive.className = 'bpx-state-active';
    qActive.dataset.value = '80';
    qMenu.appendChild(qActive);
    env.doc.body.appendChild(qMenu);

    env.win.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/video/BV1obs')) {
        return new Response(
          `<script>window.__INITIAL_STATE__=${JSON.stringify({
            videoData: {
              aid: 10,
              bvid: 'BV1obs00001',
              title: 'ObsVideo',
              owner: { name: 'UP1', mid: 1 },
              pages: [
                { cid: 11, page: 1, part: 'P1' },
                { cid: 12, page: 2, part: 'P2' },
              ],
            },
          })}</script>`,
          { status: 200 }
        );
      }
      if (s.includes('/playurl')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              quality: 80,
              accept_quality: [80],
              accept_description: ['1080P'],
              dash: {
                video: [{ id: 80, codecid: 7, baseUrl: 'https://v.test/1.m4s', bandwidth: 1000 }],
                audio: [{ id: 30280, baseUrl: 'https://a.test/1.m4s', bandwidth: 128 }],
              },
            },
          }),
          { status: 200 }
        );
      }
      if (s.includes('/pugv/view/web/season')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: { title: 'Course', season_id: 9, up_info: { uname: 'T' }, episodes: [{ id: 99, aid: 1, cid: 2, title: 'Ep1', status: 1 }] },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200 });
    };
    globalThis.fetch = env.win.fetch;

    // 模拟 adapter port2 立即应答空快照，避免 requestMainPageState 等待 600ms 超时
    env.win.addEventListener('message', (ev) => {
      if (ev.data?.channel === PORT_INIT_CHANNEL && ev.ports?.[0]) {
        const p2 = ev.ports[0];
        p2.onmessage = (m) => {
          if (m.data?.type === 'GET_STATE') {
            p2.postMessage({ type: 'STATE_REPLY', reqId: m.data.reqId, snapshot: {} });
          }
        };
      }
    });

    assert.equal(boot(), true);
    env.doc.getElementById(ADAPTER_SCRIPT_ID)?.dispatchEvent(new MiniEvent('load'));
    await reloadCurrentPage();
    assert.equal(runtime.currentVideoMeta?.cid, 12);
    assert.equal(runtime.currentParsed?.code, 0);

    // 切换至番剧路由（含 XHR bangumiVideoInfo 快路径与 API 路径）
    env.loc._setUrl('https://www.bilibili.com/bangumi/play/ep555');
    env.win.__PLAYURL_HYDRATE_DATA__ = { epInfo: { id: 555, aid: 1, cid: 556, title: '第1话' }, mediaInfo: { title: '测试番剧' } };
    runtime.bangumiVideoInfo = {
      cid: 556,
      quality: 80,
      accept_quality: [80],
      accept_description: ['1080P'],
      dash: { video: [{ id: 80, codecid: 7, baseUrl: 'https://v.test/b.m4s' }], audio: [{ id: 30280, baseUrl: 'https://a.test/b.m4s' }] },
    };
    await reloadCurrentPage();
    assert.equal(runtime.currentVideoMeta?.isBangumi, true);
    assert.equal(runtime.currentParsed?.code, 0);

    runtime.bangumiVideoInfo = null;
    await reloadCurrentPage();

    // 切换至课堂路由
    env.loc._setUrl('https://www.bilibili.com/cheese/play/ep99');
    await reloadCurrentPage();
    assert.equal(runtime.currentVideoMeta?.isCheese, true);

    // 切换至 UP 空间路由（零主动抓取）
    env.loc._setUrl('https://space.bilibili.com/12345/video');
    await reloadCurrentPage();

    // 验证 pagehide / pageshow
    env.win.dispatchEvent(new MiniEvent('pagehide', { persisted: true }));
    env.win.dispatchEvent(new MiniEvent('pageshow', { persisted: true }));
    startPageObserver();
  } finally {
    finishBatchOperation(batchState);
    _resetPanelForTests();
    _resetBridgeForTests();
    env.restore();
  }
});

// ---------- 6. src/popup/popup.js ----------
test('popup.js: theme, 9/9 prefs hydration/persist, tab inspection, remote batch controls & history export', async () => {
  const env = installMiniDomEnv('chrome-extension://testid/popup.html');
  try {
    // 构造完整 popup DOM 骨架
    const ids = [
      'ext-version', 'tab-badge', 'tab-title', 'tab-meta', 'action-toast',
      'history-count', 'history-list', 'batch-remote-row',
      'btn-toggle-panel', 'btn-open-bili', 'btn-batch-pause', 'btn-batch-cancel',
      'btn-clear-up', 'btn-export-history',
    ];
    for (const id of ids) {
      const el = env.doc.createElement(id.startsWith('btn-') ? 'button' : 'div');
      el.id = id;
      env.doc.body.appendChild(el);
    }
    const prefKeys = ['downloadMode', 'mergeMode', 'panelShow', 'batchQn', 'batchDelay', 'prefCodec', 'prefAudio', 'theme', 'filenameTemplate'];
    for (const k of prefKeys) {
      const el = env.doc.createElement(k === 'filenameTemplate' ? 'input' : 'select');
      el.dataset.pref = k;
      env.doc.body.appendChild(el);
    }

    assert.equal(applyPopupTheme('dark'), 'dark');
    assert.equal(applyPopupTheme('invalid'), 'auto');

    hydratePrefsForm({ theme: 'light', batchDelay: 6 });
    assert.equal(env.doc.documentElement.getAttribute('data-theme'), 'light');

    renderHistory({ total: 0, recent: [] });
    assert.equal(env.doc.getElementById('history-count').textContent, '0 条');
    renderHistory({
      total: 2,
      recent: [
        { title: 'V1', qn: '1080P', size: 1024, url: 'https://www.bilibili.com/video/BV1' },
        { bvid: 'BV2', url: 'javascript:bad' },
      ],
    });
    assert.equal(env.doc.getElementById('history-list').children.length, 2);

    // 注册模拟内容脚本响应
    let mockSnap = {
      isMediaPage: true,
      panelMounted: true,
      title: '演示视频',
      bvid: 'BV1pop',
      quality: '4K',
      panelVisible: true,
      batch: { running: true, paused: false, currentIndex: 2, totalCount: 5, lastStatus: '下载中' },
    };
    env.chrome.runtime.onMessage.addListener((msg, _s, send) => {
      if (msg.type === 'CMD_GET_STATUS') send({ ok: true, data: mockSnap });
      else if (msg.type === 'CMD_TOGGLE_PANEL') send({ ok: true, data: { panelVisible: false } });
      else if (msg.type === 'CMD_BATCH_PAUSE') send({ ok: true, data: { paused: true, batch: { ...mockSnap.batch, paused: true } } });
      else if (msg.type === 'CMD_BATCH_CANCEL') send({ ok: true, data: { batch: { running: false } } });
      else if (msg.type === 'CMD_CLEAR_UP_CACHE') send({ ok: true, data: { removed: 3 } });
      else if (msg.type === 'CMD_EXPORT_HISTORY') send({ ok: true, data: { json: '{"items":[]}' } });
    });

    initPopup();
    await flushMicrotasks(40);
    assert.equal(env.doc.getElementById('ext-version').textContent, 'v4.0.0');
    assert.equal(env.doc.getElementById('batch-remote-row').classList.contains('hidden'), false);
    assert.equal(env.doc.getElementById('btn-batch-pause').textContent, '暂停批量');

    // 修改主题偏好 -> 写入 chrome.storage.local 并更新 toast
    const themeCtrl = env.doc.querySelector('[data-pref="theme"]');
    themeCtrl.value = 'dark';
    themeCtrl.dispatchEvent(new MiniEvent('change'));
    assert.equal(env.chrome._store[STORAGE_PREFS_KEY]?.theme, 'dark');

    // 触发各远程控制按钮
    env.doc.getElementById('btn-open-bili').click();
    assert.equal(env.chrome._createdTabs.length, 1);
    env.doc.getElementById('btn-toggle-panel').click();
    env.doc.getElementById('btn-batch-pause').click();
    env.doc.getElementById('btn-batch-cancel').click();
    env.doc.getElementById('btn-clear-up').click();
    env.doc.getElementById('btn-export-history').click();
    await flushMicrotasks(30);

    // 覆盖非媒体页、未注入页、非 B 站页分支
    mockSnap = { isMediaPage: false, panelMounted: false, title: '首页' };
    await inspectActiveTab();
    assert.equal(env.doc.getElementById('tab-badge').textContent, '非内容页');

    env.chrome._setLastError('Receiving end does not exist');
    await inspectActiveTab();
    assert.equal(env.doc.getElementById('tab-badge').textContent, '请刷新页面');
    env.chrome._setLastError(null);

    env.chrome._setActiveTabs([{ id: 2, url: 'https://example.com/' }]);
    await inspectActiveTab();
    assert.equal(env.doc.getElementById('tab-badge').textContent, '非 B 站页面');
  } finally {
    env.restore();
  }
});
