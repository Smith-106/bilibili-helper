// Closed Shadow DOM 主面板控制器（零 innerHTML、WCAG 2.1 AA Roving Tabindex、面板作用域 Escape、六路由与 IDB 检查点恢复）

import stylesCss from './styles.css';
import { HOST_ID } from '../shared/constants.js';
import { applyFilenameTemplate, sanitizeFilename } from '../shared/filename.js';
import { clearLogs, exportDiagnosticBundle, getLogsText, log, setLogRoot } from '../shared/logger.js';
import { IS_TEST_BUILD } from '../shared/version.js';
import { getPrefAudio, getPrefCodec, isAdvancedMode, isMergeEnabled, readAllPrefs, writePrefs } from '../state/preferences.js';
import { fetchBangumiPlayurl, fetchPlayurl } from '../api/playurl.js';
import { batchState } from '../state/batch-store.js';
import { getPanelRoot, runtime } from '../state/runtime-store.js';
import { clearBucketKeys, countDoneCids, getRelatedBucketKeys, isCidDone } from '../persistence/batch-ledger.js';
import {
  clearHistory,
  deleteHistoryItem,
  exportHistoryJson,
  importHistoryJson,
  searchHistory,
} from '../persistence/history-store.js';
import { clearAllNoMerge } from '../persistence/nomerge-store.js';
import { clearAllPartials } from '../persistence/partial-store.js';
import { clearQueueCheckpoint, loadQueueCheckpoint } from '../persistence/queue-checkpoint.js';
import { extractCoverUrls } from '../api/page-data.js';
import { clearUpListCaches } from '../api/up-archive.js';
import {
  detectBilibiliRoute,
  fetchCheesePlayurl,
  fetchCheeseSeason,
  fetchFavList,
  fetchWatchLaterList,
} from '../api/route-adapters.js';
import {
  buildExternalCommands,
  convertBccToSrt,
  convertBccToTxt,
  convertBccToVtt,
  convertDanmakuXmlToAss,
  downloadCoverImage,
  fetchDanmakuXml,
  fetchSubtitleBody,
  fetchSubtitleList,
  triggerTextDownload,
} from '../api/media-extras.js';
import { downloadSingleStream, mergeAndSaveEpisode } from '../download/single-runner.js';
import { expandCollection, parseEpisodeRange } from '../download/collection.js';
import {
  cancelActiveBatch,
  resolveBucketKey,
  runBatchQueue,
  startUpBatch,
  togglePauseBatch,
} from '../download/batch-runner.js';
import { patchChildren } from './dom.js';
import {
  renderBatchTabTree,
  renderHistoryListRowsTree,
  renderQueueListRowsTree,
  renderSettingsTabTree,
  renderShellTree,
  renderSingleTabTree,
} from './templates.js';

const TAB_ORDER = ['single', 'batch', 'settings'];

let activeTab = 'single';
let logExpanded = false;
let upKeyword = '';
let historyQuery = '';
let loadedSubtitles = null;
let cliState = { open: false, shell: 'bash', cmds: null };
let singleState = { busy: false, pct: 0, status: '' };
let reloadHandler = null;
let shortcutsBound = false;
/** @type {any} */
let currentRouteInfo = null;
/** @type {any} */
let pendingCheckpoint = null;

const queueUI = {
  active: false,
  items: [],
  bucketKey: '',
  sourceLabel: '',
  upName: '',
  uplist: null,
  isBangumi: false,
  audioOnly: false,
  includeSidecar: false,
  selected: new Set(),
  doneSet: new Set(),
  filteredIndices: [],
  search: '',
  rangeExpr: '',
  hideDone: false,
  hidePv: false,
  page: 1,
};

function isEditableTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || !!el.isContentEditable;
}

function getHostElement() {
  if (typeof document === 'undefined') return null;
  return document.getElementById(HOST_ID);
}

function getEffectiveRoute() {
  return currentRouteInfo || detectBilibiliRoute();
}

/** 异步刷新未完成的 IndexedDB 批量队列检查点 */
export async function refreshPendingCheckpoint() {
  try {
    pendingCheckpoint = await loadQueueCheckpoint();
  } catch {
    pendingCheckpoint = null;
  }
  renderBatchTab();
  return pendingCheckpoint;
}

/** 幂等注册自定义宿主元素并挂载 Closed Shadow DOM 面板（零 innerHTML） */
export function ensurePanelMounted() {
  if (typeof document === 'undefined') return null;
  let host = getHostElement();
  if (!host) {
    if (typeof customElements !== 'undefined' && customElements && typeof customElements.get === 'function' && !customElements.get(HOST_ID)) {
      try {
        customElements.define(HOST_ID, class BilibiliHelperHost extends HTMLElement {});
      } catch {}
    }
    host = document.createElement(HOST_ID);
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'closed' });
    const styleEl = document.createElement('style');
    styleEl.textContent = stylesCss;
    shadow.appendChild(styleEl);

    const mount = document.createElement('div');
    mount.id = 'bh-root';
    patchChildren(mount, renderShellTree(readAllPrefs()), document);
    shadow.appendChild(mount);

    (document.body || document.documentElement).appendChild(host);
    runtime.shadowRoot = shadow;
    setLogRoot(shadow);
    // 仅在测试构建（BH_TEST_BUILD=1）于 Isolated World 暴露只读探针供 Playwright / axe-core 校验，生产包零暴露
    if (IS_TEST_BUILD) {
      /** @type {any} */ (globalThis).__BH_TEST_PANEL_ROOT__ = shadow;
    }
    applyThemeToHost();
    bindShellEvents(shadow);
    bindGlobalShortcuts();
  } else if (runtime.shadowRoot) {
    setLogRoot(runtime.shadowRoot);
    applyThemeToHost();
  }
  return runtime.shadowRoot;
}

export function applyThemeToHost() {
  const host = getHostElement();
  if (!host) return;
  const theme = readAllPrefs().theme || 'auto';
  host.setAttribute('data-theme', theme);
}

export function setReloadHandler(fn) {
  reloadHandler = typeof fn === 'function' ? fn : null;
}

export function togglePanelVisibility(forceShow) {
  const prefs = readAllPrefs();
  const nextShow = typeof forceShow === 'boolean' ? forceShow : prefs.panelShow === 'hide';
  writePrefs({ panelShow: nextShow ? 'show' : 'hide' });
  syncPanelVisibility();
  return nextShow;
}

export function syncPanelVisibility() {
  const root = getPanelRoot();
  if (!root) return;
  const hidden = readAllPrefs().panelShow === 'hide';
  root.getElementById?.('bh-panel')?.classList.toggle('bh-hidden', hidden);
  root.getElementById?.('bh-fab')?.classList.toggle('bh-hidden', !hidden);
  syncFabBadge();
}

function syncFabBadge() {
  const root = getPanelRoot();
  const badge = root?.getElementById?.('bh-fab-badge');
  if (!badge) return;
  if (batchState.running) {
    badge.textContent =
      batchState.phase === 'listing'
        ? '拉表中'
        : `${batchState.currentIndex}/${batchState.totalCount}`;
    badge.classList.remove('bh-hidden');
  } else if (singleState.busy) {
    badge.textContent = `${Math.round(singleState.pct || 0)}%`;
    badge.classList.remove('bh-hidden');
  } else {
    badge.classList.add('bh-hidden');
  }
}

export function switchTab(tab, { focusButton = false } = {}) {
  if (!TAB_ORDER.includes(tab)) return;
  activeTab = tab;
  const root = getPanelRoot();
  if (!root) return;
  for (const btn of root.querySelectorAll('.bh-tab')) {
    const htmlBtn = /** @type {HTMLElement} */ (btn);
    const isAct = htmlBtn.dataset.tab === tab;
    htmlBtn.classList.toggle('active', isAct);
    htmlBtn.setAttribute('aria-selected', String(isAct));
    htmlBtn.setAttribute('tabindex', isAct ? '0' : '-1');
    if (isAct && focusButton) {
      try { htmlBtn.focus(); } catch {}
    }
  }
  root.getElementById?.('bh-tab-single')?.classList.toggle('bh-hidden', tab !== 'single');
  root.getElementById?.('bh-tab-batch')?.classList.toggle('bh-hidden', tab !== 'batch');
  root.getElementById?.('bh-tab-settings')?.classList.toggle('bh-hidden', tab !== 'settings');
  renderActiveTab();
}

export function setCurrentRouteContext(route) {
  currentRouteInfo = route || detectBilibiliRoute();
  ensurePanelMounted();
  if (currentRouteInfo.kind === 'space' || currentRouteInfo.kind === 'medialist' || currentRouteInfo.kind === 'toview') {
    switchTab('batch');
  } else {
    renderAllTabs();
  }
}

export function setCurrentVideoContext(meta, parsed) {
  const prevUp = runtime.currentVideoMeta?.up || '';
  runtime.currentVideoMeta = meta;
  runtime.currentParsed = parsed;
  if (meta?.up && meta.up !== prevUp) upKeyword = '';
  loadedSubtitles = null;
  cliState = { open: false, shell: cliState.shell, cmds: null };

  const videos = parsed?.streams?.videos || [];
  const audios = parsed?.streams?.audios || [];
  const vIdx = parsed?.dash?.video ? videos.findIndex((v) => v.url === parsed.dash.video.url) : 0;
  const aIdx = parsed?.dash?.audio ? audios.findIndex((a) => a.url === parsed.dash.audio.url) : 0;
  runtime.selectedVideoIdx = vIdx >= 0 ? vIdx : 0;
  runtime.selectedAudioIdx = aIdx >= 0 ? aIdx : 0;

  ensurePanelMounted();
  renderAllTabs();
}

export function renderAllTabs() {
  renderSingleTab();
  renderBatchTab();
  renderSettingsTab();
  syncPanelVisibility();
}

function renderActiveTab() {
  if (activeTab === 'single') renderSingleTab();
  else if (activeTab === 'batch') renderBatchTab();
  else renderSettingsTab();
}

function collectActiveSavedLinks() {
  const links = [];
  for (const url of runtime.blobUrls) {
    links.push({
      url,
      filename: runtime.epNames[url] || 'video.mp4',
      size: runtime.epSizes[url] || 0,
    });
  }
  return links.slice(-8).reverse();
}

export function renderSingleTab() {
  const root = getPanelRoot();
  const container = root?.getElementById?.('bh-tab-single');
  if (!container) return;
  patchChildren(
    container,
    renderSingleTabTree({
      meta: runtime.currentVideoMeta,
      parsed: runtime.currentParsed,
      selectedVideoIdx: runtime.selectedVideoIdx,
      selectedAudioIdx: runtime.selectedAudioIdx,
      singleState,
      cliState,
      subtitles: loadedSubtitles,
      savedLinks: collectActiveSavedLinks(),
      isNormalMode: !isAdvancedMode(),
      routeInfo: getEffectiveRoute(),
    })
  );
}

function recomputeQueueFilter() {
  const kw = queueUI.search.trim().toLowerCase();
  const list = [];
  for (let i = 0; i < queueUI.items.length; i++) {
    const ep = queueUI.items[i];
    if (queueUI.hideDone && ep.cid && queueUI.doneSet.has(ep.cid)) continue;
    if (queueUI.hidePv && ep.isPreview) continue;
    if (kw && !`${ep.title || ''} ${ep.bvid || ''}`.toLowerCase().includes(kw)) continue;
    list.push(i);
  }
  queueUI.filteredIndices = list;
}

function openQueueSelector({ items, bucketKey, sourceLabel, upName = '', uplist = null }) {
  queueUI.active = true;
  queueUI.items = items || [];
  queueUI.bucketKey = bucketKey || '';
  queueUI.sourceLabel = sourceLabel || `下载队列 (${queueUI.items.length})`;
  queueUI.upName = upName || runtime.currentPageState?.videoData?.owner?.name || '';
  queueUI.uplist = uplist || null;
  queueUI.isBangumi = !!items?.isBangumi || !!queueUI.items[0]?.isBangumi;
  queueUI.search = '';
  queueUI.rangeExpr = '';
  queueUI.page = 1;
  queueUI.doneSet = new Set();
  queueUI.selected = new Set();

  const state = runtime.currentPageState || /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__;
  queueUI.items.forEach((ep, idx) => {
    const done = ep.cid ? isCidDone(bucketKey, ep.cid, state) : false;
    if (done) queueUI.doneSet.add(ep.cid);
    if (!done && !ep.isPreview) queueUI.selected.add(idx);
  });
  if (queueUI.selected.size === 0) {
    queueUI.items.forEach((_, idx) => queueUI.selected.add(idx));
  }
  recomputeQueueFilter();
  switchTab('batch');
}

export function renderBatchTab() {
  const root = getPanelRoot();
  const container = root?.getElementById?.('bh-tab-batch');
  if (!container) return;
  const state = runtime.currentPageState || /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__;
  const routeInfo = getEffectiveRoute();
  const col = expandCollection(state);
  const vd = state?.videoData;
  const primaryBucket = resolveBucketKey(col, routeInfo.kind === 'space' && routeInfo.mid ? `up${routeInfo.mid}` : '', state);
  const doneCount = countDoneCids(primaryBucket, state);

  patchChildren(
    container,
    renderBatchTabTree({
      batch: batchState,
      collectionCount: col.length,
      collectionLabel: col.isBangumi ? '选择番剧分集' : col.sourceLabel || '选择合集/多P',
      hasUp: !!vd?.owner?.mid || (routeInfo.kind === 'space' && !!routeInfo.mid),
      upName: vd?.owner?.name || (routeInfo.kind === 'space' ? document.title.replace(/的个人空间.*$/, '').trim() : ''),
      doneCount,
      upKeyword,
      queueUI,
      routeInfo,
      checkpoint: pendingCheckpoint,
    })
  );
  syncFabBadge();
}

export function renderSettingsTab() {
  const root = getPanelRoot();
  const container = root?.getElementById?.('bh-tab-settings');
  if (!container) return;
  const prefs = readAllPrefs();
  const historyItems = searchHistory({ query: historyQuery, limit: 80 });
  const meta = runtime.currentVideoMeta;
  patchChildren(
    container,
    renderSettingsTabTree({
      prefs,
      historyItems,
      historyQuery,
      sampleCtx: meta
        ? {
            index: 1,
            total: 12,
            title: meta.title || '示例视频',
            bvid: meta.bvid || 'BV1xx411c7mD',
            up: meta.up || 'UP主',
            qn: runtime.currentParsed?.qualityDescription || '1080P',
            codec: runtime.currentParsed?.dash?.video?.codecShort || 'AVC',
            page: meta.page || 1,
            part: meta.part || meta.title || '',
          }
        : null,
    })
  );
}

function updateBatchStatusFast(text) {
  const root = getPanelRoot();
  const el = root?.getElementById?.('batch-status');
  if (el) el.textContent = text;
  syncFabBadge();
}

function updateSingleProgressFast(status, pct) {
  singleState.status = status;
  if (typeof pct === 'number') singleState.pct = pct;
  const root = getPanelRoot();
  const wrap = root?.getElementById?.('bh-single-progress');
  if (wrap) {
    wrap.classList.remove('bh-hidden');
    const fill = /** @type {HTMLElement | null} */ (wrap.querySelector('.bh-progress-fill'));
    const txt = wrap.querySelector('.bh-status-text');
    if (fill) fill.style.width = `${Math.min(100, Math.max(0, singleState.pct))}%`;
    if (txt) txt.textContent = status;
  }
  syncFabBadge();
}

async function handleSingleDownload(kind, durlIdx = 0) {
  if (singleState.busy || batchState.running) return;
  const parsed = runtime.currentParsed;
  const meta = runtime.currentVideoMeta || {};
  if (!parsed || parsed.code !== 0) return;

  const videos = parsed.streams?.videos || [];
  const audios = parsed.streams?.audios || [];
  const durl = parsed.streams?.durl || parsed.durl || [];
  const v = videos[runtime.selectedVideoIdx] || videos[0];
  const a = audios[runtime.selectedAudioIdx] || audios[0];

  const title = sanitizeFilename(meta.title || document.title || 'bilibili_video', 180);
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  runtime.singleAbort = ac;
  runtime.singleDownloading = true;
  singleState = { busy: true, pct: 0, status: '准备下载…' };
  renderSingleTab();

  const containerEl = getPanelRoot()?.getElementById?.('bh-saved-links');
  const mergeWanted = isAdvancedMode() && isMergeEnabled();
  const partialKeyOwner = `${meta.bvid || meta.aid || 'v'}|${meta.cid || 0}|${v?.id || 0}|${v?.codecid || 0}`;
  const commonMeta = {
    cid: meta.cid || 0,
    bvid: meta.bvid || '',
    aid: meta.aid || 0,
    title: meta.title || title,
    up: meta.up || '',
    qn: v?.qualityLabel || parsed.qualityDescription || '',
    codec: v?.codecShort || '',
  };

  const refreshSinglePlayInfo = async () => {
    const qn = v?.id || 120;
    const reqOpts = {
      signal: ac?.signal,
      prefCodec: v?.codecKey || getPrefCodec(),
      prefAudio: a?.kind === 'flac' || a?.kind === 'dolby' ? a.kind : getPrefAudio(),
      silent: true,
      initialState: runtime.currentPageState || /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__,
    };
    if (meta.isCheese) {
      return await fetchCheesePlayurl(meta.aid, meta.ep_id, meta.cid, qn, reqOpts);
    }
    if (meta.isBangumi) {
      return await fetchBangumiPlayurl(meta.ep_id, meta.cid, qn, reqOpts);
    }
    return await fetchPlayurl(meta.aid, meta.bvid, meta.cid, qn, reqOpts);
  };

  try {
    let res;
    if (kind === 'merged' && v && a) {
      res = await mergeAndSaveEpisode([v, a], title, {
        signal: ac?.signal,
        containerEl,
        mergeEnabled: mergeWanted,
        partialOwner: partialKeyOwner,
        meta: commonMeta,
        onRefreshVideoUrl: async () => (await refreshSinglePlayInfo())?.dash?.video,
        onRefreshAudioUrl: async () => (await refreshSinglePlayInfo())?.dash?.audio,
        onStatus: (s) => updateSingleProgressFast(s, singleState.pct),
        onProgress: (p) => {
          const pct = p.total > 0 ? Math.round((p.received / p.total) * 100) : singleState.pct;
          updateSingleProgressFast(singleState.status, pct);
        },
      });
    } else if (kind === 'video' && v) {
      res = await downloadSingleStream(v, `${title}_视频`, {
        ext: '.mp4',
        signal: ac?.signal,
        containerEl,
        partialOwner: partialKeyOwner,
        meta: commonMeta,
        onRefreshUrl: async () => (await refreshSinglePlayInfo())?.dash?.video,
        onStatus: (s) => updateSingleProgressFast(s, singleState.pct),
        onProgress: (p) => updateSingleProgressFast(singleState.status, p.total > 0 ? Math.round((p.received / p.total) * 100) : 0),
      });
    } else if (kind === 'audio' && a) {
      res = await downloadSingleStream(a, `${title}_音频`, {
        ext: a.kind === 'flac' ? '.flac' : '.m4a',
        signal: ac?.signal,
        containerEl,
        partialOwner: `${meta.bvid || meta.aid || 'v'}|${meta.cid || 0}|a|${a.id || 0}`,
        meta: commonMeta,
        onRefreshUrl: async () => (await refreshSinglePlayInfo())?.dash?.audio,
        onStatus: (s) => updateSingleProgressFast(s, singleState.pct),
        onProgress: (p) => updateSingleProgressFast(singleState.status, p.total > 0 ? Math.round((p.received / p.total) * 100) : 0),
      });
    } else if (kind === 'durl' && durl[durlIdx]) {
      res = await downloadSingleStream(durl[durlIdx], title, {
        signal: ac?.signal,
        containerEl,
        partialOwner: `${meta.bvid || meta.aid || 'v'}|${meta.cid || 0}|durl|${durlIdx}`,
        meta: commonMeta,
        historyMode: 'durl',
        onRefreshUrl: async () => (await refreshSinglePlayInfo())?.durl?.[durlIdx],
        onStatus: (s) => updateSingleProgressFast(s, singleState.pct),
        onProgress: (p) => updateSingleProgressFast(singleState.status, p.total > 0 ? Math.round((p.received / p.total) * 100) : 0),
      });
    }

    if (res?.cancelled) {
      singleState = { busy: false, pct: 0, status: '已取消下载' };
    } else if (res?.ok) {
      singleState = {
        busy: false,
        pct: 100,
        status: res.mode === 'split' ? `已分开保存（${res.reason || '完成'}）` : '下载完成！',
      };
    } else {
      singleState = { busy: false, pct: 0, status: `失败：${res?.error || '未知错误'}` };
    }
  } catch (err) {
    singleState = { busy: false, pct: 0, status: `异常：${err?.message || err}` };
  } finally {
    runtime.singleDownloading = false;
    runtime.singleAbort = null;
    renderSingleTab();
    syncFabBadge();
  }
}

function setExtrasStatus(msg) {
  const el = getPanelRoot()?.getElementById?.('bh-extras-status');
  if (el) el.textContent = msg;
}

async function handleExtrasAction(action, target) {
  const meta = runtime.currentVideoMeta || {};
  const title = sanitizeFilename(meta.title || document.title || 'video', 160);
  try {
    if (action === 'dl-cover') {
      const covers = extractCoverUrls(runtime.currentPageState || /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__, meta.page || 1);
      if (!covers.length) {
        setExtrasStatus('未检测到当前页面封面地址');
        return;
      }
      setExtrasStatus('正在拉取高清封面…');
      const r = await downloadCoverImage(covers[0].url, title);
      setExtrasStatus(r.fallbackOpened ? '已在新标签页打开高清封面' : `封面已保存：${r.filename}`);
    } else if (action === 'dl-danmaku-ass' || action === 'dl-danmaku-xml') {
      if (!meta.cid) {
        setExtrasStatus('缺少 cid，无法获取弹幕');
        return;
      }
      setExtrasStatus('正在拉取弹幕 XML…');
      const xml = await fetchDanmakuXml(meta.cid);
      if (action === 'dl-danmaku-xml') {
        triggerTextDownload(xml, `${title}.xml`, 'application/xml;charset=utf-8');
        setExtrasStatus('弹幕 XML 已保存');
      } else {
        const ass = convertDanmakuXmlToAss(xml, { title });
        triggerTextDownload(ass, `${title}.ass`, 'text/plain;charset=utf-8');
        setExtrasStatus('弹幕 ASS 已转换并保存');
      }
    } else if (action === 'load-subs') {
      setExtrasStatus('正在查询 CC 字幕列表…');
      loadedSubtitles = await fetchSubtitleList(meta.bvid, meta.cid);
      renderSingleTab();
      setExtrasStatus(loadedSubtitles.length ? `发现 ${loadedSubtitles.length} 条 CC 字幕` : '该视频暂无 CC 字幕（或需登录）');
    } else if (action === 'dl-sub') {
      const root = getPanelRoot();
      const selEl = /** @type {HTMLSelectElement | null} */ (root?.getElementById?.('bh-sub-select'));
      const selIdx = Number(selEl?.value || 0);
      const sub = loadedSubtitles?.[selIdx];
      if (!sub) return;
      const fmt = target.dataset.fmt || 'srt';
      setExtrasStatus(`正在下载字幕 (${sub.label})…`);
      const body = await fetchSubtitleBody(sub.url);
      const content = fmt === 'vtt' ? convertBccToVtt(body) : fmt === 'txt' ? convertBccToTxt(body) : convertBccToSrt(body);
      triggerTextDownload(content, `${title}_${sanitizeFilename(sub.lan, 20)}.${fmt}`);
      setExtrasStatus(`字幕已保存 (.${fmt})`);
    } else if (action === 'open-cli' || action === 'toggle-cli-shell') {
      const parsed = runtime.currentParsed;
      const v = parsed?.streams?.videos?.[runtime.selectedVideoIdx] || parsed?.dash?.video;
      const a = parsed?.streams?.audios?.[runtime.selectedAudioIdx] || parsed?.dash?.audio;
      const d = parsed?.streams?.durl?.[0] || parsed?.durl?.[0];
      const nextShell = action === 'toggle-cli-shell' ? (cliState.shell === 'bash' ? 'powershell' : 'bash') : cliState.shell;
      cliState = {
        open: true,
        shell: nextShell,
        cmds: buildExternalCommands({
          title,
          videoUrl: v?.url || '',
          audioUrl: a?.url || '',
          durlUrl: d?.url || '',
          pageUrl: globalThis.window?.location?.href || '',
          bvid: meta.bvid || '',
          shell: nextShell,
        }),
      };
      renderSingleTab();
    } else if (action === 'close-cli') {
      cliState.open = false;
      renderSingleTab();
    } else if (action === 'copy-cli') {
      const targetId = target.dataset.target;
      const el = /** @type {HTMLTextAreaElement | null} */ (getPanelRoot()?.getElementById?.(targetId));
      const val = el?.value || '';
      if (val && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(val);
        setExtrasStatus('外部下载命令已复制到剪贴板');
      }
    }
  } catch (err) {
    setExtrasStatus(`操作失败：${err?.message || err}`);
  }
}

function bindShellEvents(shadow) {
  // WAI-ARIA Roving Tabindex 键盘导航（ArrowLeft / ArrowRight / Home / End）
  shadow.addEventListener('keydown', (ev) => {
    const target = /** @type {HTMLElement | null} */ (ev.target);
    if (!target || !target.classList?.contains('bh-tab')) return;
    const curIdx = TAB_ORDER.indexOf(target.dataset?.tab || '');
    if (curIdx < 0) return;
    let nextIdx = -1;
    if (ev.key === 'ArrowRight') nextIdx = (curIdx + 1) % TAB_ORDER.length;
    else if (ev.key === 'ArrowLeft') nextIdx = (curIdx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = TAB_ORDER.length - 1;
    if (nextIdx >= 0) {
      ev.preventDefault();
      switchTab(TAB_ORDER[nextIdx], { focusButton: true });
    }
  });

  shadow.addEventListener('click', async (ev) => {
    const rawTarget = /** @type {HTMLElement | null} */ (ev.target);
    const target = /** @type {HTMLElement | null} */ (rawTarget?.closest?.('button, [data-action]'));
    if (!target) return;

    if (target.id === 'bh-fab') {
      togglePanelVisibility(true);
      return;
    }
    if (target.id === 'bh-collapse-btn') {
      togglePanelVisibility(false);
      return;
    }
    if (target.id === 'bh-refresh-btn') {
      reloadHandler?.();
      return;
    }
    if (target.id === 'bh-log-toggle') {
      logExpanded = !logExpanded;
      shadow.getElementById('bh-log-wrap')?.classList.toggle('bh-hidden', !logExpanded);
      const arrow = shadow.getElementById('bh-log-arrow');
      if (arrow) arrow.textContent = logExpanded ? '收起 ▴' : '展开 ▾';
      target.setAttribute('aria-expanded', String(logExpanded));
      return;
    }
    if (target.id === 'bh-log-clear') {
      clearLogs();
      return;
    }
    if (target.id === 'bh-log-copy') {
      const text = getLogsText();
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text).catch(() => {});
      }
      return;
    }
    if (target.classList.contains('bh-tab') && target.dataset.tab) {
      switchTab(target.dataset.tab);
      return;
    }

    const action = target.dataset.action;
    if (!action) return;

    switch (action) {
      case 'goto-batch':
        switchTab('batch');
        break;
      case 'reload-page-streams':
        reloadHandler?.();
        break;
      case 'pick-video':
        runtime.selectedVideoIdx = Number(target.dataset.idx || 0);
        if (cliState.open) {
          await handleExtrasAction('open-cli', target);
          break;
        }
        renderSingleTab();
        break;
      case 'pick-audio':
        runtime.selectedAudioIdx = Number(target.dataset.idx || 0);
        if (cliState.open) {
          await handleExtrasAction('open-cli', target);
          break;
        }
        renderSingleTab();
        break;
      case 'dl-merged':
        await handleSingleDownload('merged');
        break;
      case 'dl-video-only':
        await handleSingleDownload('video');
        break;
      case 'dl-audio-only':
        await handleSingleDownload('audio');
        break;
      case 'dl-durl':
        await handleSingleDownload('durl', Number(target.dataset.idx || 0));
        break;
      case 'cancel-single':
        try { runtime.singleAbort?.abort(new Error('已取消')); } catch {}
        break;
      case 'dl-cover':
      case 'dl-danmaku-ass':
      case 'dl-danmaku-xml':
      case 'load-subs':
      case 'dl-sub':
      case 'open-cli':
      case 'toggle-cli-shell':
      case 'close-cli':
      case 'copy-cli':
        await handleExtrasAction(action, target);
        break;

      // 批量标签页动作
      case 'batch-open-collection': {
        const state = runtime.currentPageState || /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__;
        const col = expandCollection(state);
        if (!col.length) return;
        openQueueSelector({
          items: col,
          bucketKey: resolveBucketKey(col, '', state),
          sourceLabel: col.isBangumi ? `番剧分集 (${col.length} 集)` : col.sourceLabel || `合集/多P (${col.length} 集)`,
        });
        break;
      }
      case 'batch-fetch-up':
      case 'batch-refetch-up': {
        const routeInfo = getEffectiveRoute();
        const refetchMeta = action === 'batch-refetch-up' ? batchState.lastUplist : null;
        await startUpBatch({
          mid: refetchMeta?.mid || (routeInfo.kind === 'space' ? routeInfo.mid : undefined),
          upName: refetchMeta?.upName || (routeInfo.kind === 'space' ? document.title.replace(/的个人空间.*$/, '').trim() : undefined),
          keyword: refetchMeta?.keyword ?? upKeyword,
          state: runtime.currentPageState || /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__,
          onStatus: updateBatchStatusFast,
          onUiSync: () => renderBatchTab(),
          onUpIntegrity: () => renderBatchTab(),
          onListReady: (pending) => openQueueSelector(pending),
        });
        break;
      }
      case 'batch-fetch-fav': {
        const routeInfo = getEffectiveRoute();
        updateBatchStatusFast('正在读取收藏夹列表…');
        const list = await fetchFavList(routeInfo.mediaId, updateBatchStatusFast);
        if (!list.length) {
          updateBatchStatusFast(list.notice || '该收藏夹暂无可用视频');
          break;
        }
        openQueueSelector({
          items: list,
          bucketKey: list.bucketKey || `fav-${routeInfo.mediaId || 0}`,
          sourceLabel: list.sourceLabel || `收藏夹 (${list.length} 个)`,
        });
        break;
      }
      case 'batch-fetch-toview': {
        const list = await fetchWatchLaterList(updateBatchStatusFast);
        if (!list.length) {
          updateBatchStatusFast(list.notice || '稍后再看列表为空');
          break;
        }
        openQueueSelector({
          items: list,
          bucketKey: list.bucketKey || 'toview',
          sourceLabel: list.sourceLabel || `稍后再看 (${list.length} 个)`,
        });
        break;
      }
      case 'batch-fetch-cheese': {
        const routeInfo = getEffectiveRoute();
        const list = await fetchCheeseSeason(routeInfo, updateBatchStatusFast);
        if (!list.length) {
          updateBatchStatusFast(list.notice || '未读取到课堂章节');
          break;
        }
        openQueueSelector({
          items: list,
          bucketKey: list.bucketKey || `ch-${routeInfo.seasonId || routeInfo.epId || 0}`,
          sourceLabel: list.sourceLabel || `课堂 (${list.length} 节)`,
        });
        break;
      }
      case 'batch-resume-checkpoint': {
        const ckpt = pendingCheckpoint || (await loadQueueCheckpoint());
        if (!ckpt || !Array.isArray(ckpt.items) || ckpt.nextIndex >= ckpt.items.length) {
          pendingCheckpoint = null;
          renderBatchTab();
          break;
        }
        pendingCheckpoint = null;
        renderBatchTab();
        await runBatchQueue(ckpt.items, ckpt.bucketKey || '', {
          startIndex: ckpt.nextIndex,
          sourceLabel: ckpt.sourceLabel,
          upName: ckpt.upName,
          audioOnly: !!ckpt.audioOnly,
          includeSidecar: !!ckpt.includeSidecar,
          onStatus: updateBatchStatusFast,
          onUiSync: () => renderBatchTab(),
        });
        await refreshPendingCheckpoint();
        break;
      }
      case 'batch-discard-checkpoint': {
        await clearQueueCheckpoint();
        pendingCheckpoint = null;
        renderBatchTab();
        break;
      }
      case 'batch-clear-done': {
        const state = runtime.currentPageState || /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__;
        const col = expandCollection(state);
        const keys = getRelatedBucketKeys(resolveBucketKey(col, '', state), state);
        clearBucketKeys(keys);
        renderBatchTab();
        break;
      }
      case 'batch-pause':
        togglePauseBatch();
        renderBatchTab();
        break;
      case 'batch-cancel':
        cancelActiveBatch();
        renderBatchTab();
        break;
      case 'batch-retry-failed': {
        if (!batchState.failItems.length) return;
        const retryList = batchState.failItems.map((it) => ({ ...it }));
        const bucket = resolveBucketKey(retryList, batchState.lastBucketKey || queueUI.bucketKey);
        await runBatchQueue(retryList, bucket, {
          onStatus: updateBatchStatusFast,
          onUiSync: () => renderBatchTab(),
          upName: batchState.lastUpName || queueUI.upName,
          audioOnly: queueUI.audioOnly,
          includeSidecar: queueUI.includeSidecar,
        });
        await refreshPendingCheckpoint();
        break;
      }

      // 队列选择器动作
      case 'q-apply-range': {
        const inputEl = /** @type {HTMLInputElement | null} */ (shadow.getElementById('bh-q-range'));
        const expr = inputEl?.value || '';
        queueUI.rangeExpr = expr;
        queueUI.selected = parseEpisodeRange(expr, queueUI.items.length);
        renderBatchTab();
        break;
      }
      case 'q-all':
        queueUI.filteredIndices.forEach((i) => queueUI.selected.add(i));
        renderBatchTab();
        break;
      case 'q-none':
        queueUI.filteredIndices.forEach((i) => queueUI.selected.delete(i));
        renderBatchTab();
        break;
      case 'q-invert':
        queueUI.filteredIndices.forEach((i) => {
          if (queueUI.selected.has(i)) queueUI.selected.delete(i);
          else queueUI.selected.add(i);
        });
        renderBatchTab();
        break;
      case 'q-page': {
        const dir = Number(target.dataset.dir || 0);
        queueUI.page = Math.max(1, queueUI.page + dir);
        renderBatchTab();
        break;
      }
      case 'q-close':
        queueUI.active = false;
        if (!batchState.running && batchState.phase === 'selecting') {
          batchState.phase = 'idle';
          batchState.pendingQueue = null;
        }
        renderBatchTab();
        break;
      case 'q-start': {
        if (queueUI.uplist && (queueUI.uplist.cached || queueUI.uplist.partial) && typeof window?.confirm === 'function') {
          const ul = queueUI.uplist;
          const missing = Math.max(0, (ul.expected || ul.got || 0) - (ul.got || 0));
          const tsStr = ul.cacheTs ? new Date(ul.cacheTs).toLocaleString() : '刚刚';
          const ok = window.confirm(
            `当前列表为${ul.cached ? '本地缓存' : '部分抓取'}（预期 ${ul.expected || ul.got} / 实际 ${ul.got} / 缺 ${missing}，时间：${tsStr}）。确认继续下载所选 ${queueUI.selected.size} 集？`
          );
          if (!ok) {
            updateBatchStatusFast('已取消下载不完整列表，可点击「重抓完整列表」重试');
            break;
          }
        }
        const chosen = [...queueUI.selected]
          .sort((a, b) => a - b)
          .map((idx) => ({ ...queueUI.items[idx], idx: idx + 1 }));
        if (!chosen.length) return;
        const bucket = queueUI.bucketKey;
        const upName = queueUI.upName;
        const sourceLabel = queueUI.sourceLabel;
        const audioOnly = !!queueUI.audioOnly;
        const includeSidecar = !!queueUI.includeSidecar;
        queueUI.active = false;
        renderBatchTab();
        await runBatchQueue(chosen, bucket, {
          upName,
          sourceLabel,
          audioOnly,
          includeSidecar,
          onStatus: updateBatchStatusFast,
          onUiSync: () => renderBatchTab(),
        });
        await refreshPendingCheckpoint();
        break;
      }

      // 设置与历史动作
      case 'apply-tpl': {
        const tpl = target.dataset.tpl || '{index}_{title}';
        writePrefs({ filenameTemplate: tpl });
        renderSettingsTab();
        break;
      }
      case 'hist-del':
        deleteHistoryItem(target.dataset.id || '');
        renderSettingsTab();
        break;
      case 'hist-export':
        triggerTextDownload(exportHistoryJson(), `bilibili-helper-history-${Date.now()}.json`, 'application/json;charset=utf-8');
        break;
      case 'hist-import':
        shadow.getElementById('bh-hist-file')?.click();
        break;
      case 'hist-clear-all':
        clearHistory();
        renderSettingsTab();
        break;
      case 'export-diagnostic': {
        const bundle = exportDiagnosticBundle({
          route: getEffectiveRoute().kind,
          batchPhase: batchState.phase,
          riskState: batchState.riskState,
        });
        triggerTextDownload(bundle, 'bh-diagnostic.json', 'application/json;charset=utf-8');
        log('已导出脱敏诊断包 (bh-diagnostic.json)');
        break;
      }
      case 'maint-clear-up': {
        const n = clearUpListCaches();
        log(`已清理 ${n} 份 UP 主列表缓存/冷却记录`);
        break;
      }
      case 'maint-clear-nomerge':
        await clearAllNoMerge();
        clearAllPartials();
        log('已重置大文件分开保存记忆与断点续传缓存');
        break;
      default:
        break;
    }
  });

  // 表单 change / input 委派
  shadow.addEventListener('change', async (ev) => {
    const el = /** @type {HTMLInputElement | HTMLSelectElement | null} */ (ev.target);
    if (!el) return;

    if (el.dataset?.pref) {
      const key = el.dataset.pref;
      const val = key === 'batchDelay' ? Number(el.value) : el.value;
      writePrefs({ [key]: val });
      if (key === 'theme') applyThemeToHost();
      if (key === 'downloadMode' || key === 'mergeMode') renderSingleTab();
      return;
    }

    if (el.dataset?.action === 'q-toggle') {
      const idx = Number(el.dataset.idx);
      if (/** @type {HTMLInputElement} */ (el).checked) queueUI.selected.add(idx);
      else queueUI.selected.delete(idx);
      renderBatchTab();
      return;
    }
    if (el.dataset?.action === 'q-filter-done') {
      queueUI.hideDone = !!/** @type {HTMLInputElement} */ (el).checked;
      queueUI.page = 1;
      recomputeQueueFilter();
      renderBatchTab();
      return;
    }
    if (el.dataset?.action === 'q-filter-pv') {
      queueUI.hidePv = !!/** @type {HTMLInputElement} */ (el).checked;
      queueUI.page = 1;
      recomputeQueueFilter();
      renderBatchTab();
      return;
    }
    if (el.dataset?.action === 'q-opt-audio') {
      queueUI.audioOnly = !!/** @type {HTMLInputElement} */ (el).checked;
      return;
    }
    if (el.dataset?.action === 'q-opt-sidecar') {
      queueUI.includeSidecar = !!/** @type {HTMLInputElement} */ (el).checked;
      return;
    }
    if (el.id === 'bh-hist-file' && /** @type {HTMLInputElement} */ (el).files?.[0]) {
      try {
        const text = await /** @type {HTMLInputElement} */ (el).files[0].text();
        const res = importHistoryJson(text, { mode: 'merge' });
        log(`历史导入完成：新增/合并 ${res.imported} 条，共 ${res.total} 条`);
        renderSettingsTab();
      } catch (err) {
        log('历史导入失败：', err?.message || err);
      }
      el.value = '';
    }
  });

  shadow.addEventListener('input', (ev) => {
    const el = /** @type {HTMLInputElement | null} */ (ev.target);
    if (!el) return;
    if (el.id === 'bh-up-keyword') {
      upKeyword = el.value;
    } else if (el.id === 'bh-q-range') {
      queueUI.rangeExpr = el.value;
    } else if (el.id === 'bh-q-search') {
      queueUI.search = el.value;
      queueUI.page = 1;
      recomputeQueueFilter();
      const listEl = shadow.getElementById('bh-queue-list');
      if (listEl) patchChildren(listEl, renderQueueListRowsTree(queueUI));
    } else if (el.id === 'bh-hist-search') {
      historyQuery = el.value;
      const listEl = shadow.getElementById('bh-history-list');
      if (listEl) patchChildren(listEl, renderHistoryListRowsTree(searchHistory({ query: historyQuery, limit: 80 })));
    } else if (el.id === 'bh-tpl-input') {
      writePrefs({ filenameTemplate: el.value });
      const prevEl = shadow.getElementById('bh-tpl-preview');
      if (prevEl) {
        const meta = runtime.currentVideoMeta;
        prevEl.textContent =
          applyFilenameTemplate(el.value, {
            index: 1,
            total: 12,
            title: meta?.title || '示例视频标题',
            bvid: meta?.bvid || 'BV1xx411c7mD',
            up: meta?.up || 'UP主',
            qn: runtime.currentParsed?.qualityDescription || '1080P',
            codec: runtime.currentParsed?.dash?.video?.codecShort || 'AVC',
          }) + '.mp4';
      }
    }
  });
}

function isEventInsidePanel(ev) {
  const host = getHostElement();
  const shadow = runtime.shadowRoot;
  if (shadow?.activeElement) return true;
  if (host && typeof ev.composedPath === 'function') {
    const path = ev.composedPath();
    if (path.includes(host) || (shadow && path.includes(shadow))) return true;
  }
  return false;
}

function bindGlobalShortcuts() {
  if (shortcutsBound || typeof document === 'undefined') return;
  shortcutsBound = true;
  document.addEventListener('keydown', (ev) => {
    const actualTarget = (typeof ev.composedPath === 'function' && ev.composedPath()[0]) || ev.target;
    if (isEditableTarget(actualTarget)) return;
    if (ev.altKey && ev.shiftKey && (ev.key === 'B' || ev.key === 'b')) {
      ev.preventDefault();
      togglePanelVisibility();
    } else if (ev.key === 'Escape' && readAllPrefs().panelShow !== 'hide' && isEventInsidePanel(ev)) {
      // 仅当焦点位于下载助手面板内时才收起，绝不劫持 B 站宿主评论弹窗或播放器全屏退出键
      ev.preventDefault();
      togglePanelVisibility(false);
    }
  });
}

/** 仅测试用复位面板模块状态 */
export function _resetPanelForTests() {
  activeTab = 'single';
  logExpanded = false;
  upKeyword = '';
  historyQuery = '';
  loadedSubtitles = null;
  cliState = { open: false, shell: 'bash', cmds: null };
  singleState = { busy: false, pct: 0, status: '' };
  currentRouteInfo = null;
  pendingCheckpoint = null;
  shortcutsBound = false;
  queueUI.active = false;
  queueUI.items = [];
  queueUI.selected.clear();
  queueUI.doneSet.clear();
  queueUI.filteredIndices = [];
  queueUI.audioOnly = false;
  queueUI.includeSidecar = false;
  runtime.shadowRoot = null;
  setLogRoot(null);
}
