// 事件驱动六大路由观测引擎（零 1000ms setInterval 轮询、Isolated World 安全状态同步）
// 覆盖：video / bangumi / space / medialist / toview / cheese

import { ERROR_CODES } from '../shared/constants.js';
import { log } from '../shared/logger.js';
import { isBilibiliHost } from '../shared/utils.js';
import { getPrefAudio, getPrefCodec } from '../state/preferences.js';
import { runtime } from '../state/runtime-store.js';
import { fetchBangumiPlayurl, fetchPlayurl, parsePlayurlResponse } from '../api/playurl.js';
import { fetchPageInitialState, readPlayerQuality, waitForSelector } from '../api/page-data.js';
import { detectBilibiliRoute, fetchCheesePlayurl, fetchCheeseSeason } from '../api/route-adapters.js';
import { requestMainPageState, setBridgeHandlers } from '../bridge/page-bridge.js';
import {
  ensurePanelMounted,
  refreshPendingCheckpoint,
  setCurrentRouteContext,
  setCurrentVideoContext,
  setReloadHandler,
} from './panel.js';

function getPageIndex(pages) {
  const list = Array.isArray(pages) ? pages : [];
  if (list.length === 0) return -1;
  try {
    const p = parseInt(new URLSearchParams(window.location.search).get('p') || '1', 10);
    if (!Number.isFinite(p) || p < 1) return 0;
    return Math.min(list.length - 1, p - 1);
  } catch {
    return 0;
  }
}

async function resolvePageInitialState(mode, signal) {
  // 优先向 MAIN 世界极简只读适配层请求实时内存快照（零额外网络请求）
  const snap = await requestMainPageState(600).catch(() => null);
  if (mode === 'next2025') {
    const nextState = snap?.nextData?.props?.pageProps?.dehydratedState || snap?.hydrateData || snap?.initialState;
    if (nextState && (nextState.epInfo || nextState.mediaInfo || nextState.queries)) {
      return { code: ERROR_CODES.OK, data: nextState };
    }
  } else if (snap?.initialState?.videoData) {
    return { code: ERROR_CODES.OK, data: snap.initialState };
  }
  return fetchPageInitialState(mode, { signal });
}

async function loadNormalVideoPage(seq, signal) {
  const initRes = await resolvePageInitialState('', signal);
  if (seq !== runtime.navSeq || signal?.aborted) return;

  const state = initRes?.code === ERROR_CODES.OK ? initRes.data : /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__;
  const vd = state?.videoData;
  if (!vd) {
    setCurrentVideoContext(
      { title: document.title || '当前视频' },
      { code: ERROR_CODES.INVALID_RESPONSE, message: initRes?.message || '未读取到视频信息，请刷新页面重试' }
    );
    return;
  }

  runtime.currentPageState = state;
  const pages = Array.isArray(vd.pages) ? vd.pages : [];
  const pIdx = getPageIndex(pages);
  const pageObj = pIdx >= 0 ? pages[pIdx] : null;
  const cid = pageObj?.cid || vd.cid || 0;
  const pageNum = pageObj?.page || 1;
  const partTitle = pages.length > 1 && pageObj?.part ? `${vd.title}_P${pageNum}_${pageObj.part}` : vd.title;

  const meta = {
    aid: vd.aid || 0,
    bvid: vd.bvid || '',
    cid,
    page: pageNum,
    part: pageObj?.part || '',
    title: partTitle || document.title || 'bilibili_video',
    up: vd.owner?.name || '',
  };

  setCurrentVideoContext(meta, null);
  const qn = await readPlayerQuality();
  if (seq !== runtime.navSeq || signal?.aborted) return;

  const parsed = await fetchPlayurl(meta.aid, meta.bvid, meta.cid, qn, {
    signal,
    prefCodec: getPrefCodec(),
    prefAudio: getPrefAudio(),
    initialState: state,
  });
  if (seq !== runtime.navSeq || signal?.aborted) return;

  setCurrentVideoContext(meta, parsed);
}

async function loadBangumiPage(seq, signal) {
  const initRes = await resolvePageInitialState('next2025', signal);
  if (seq !== runtime.navSeq || signal?.aborted) return;

  const state = initRes?.data || /** @type {any} */ (globalThis.window)?.__INITIAL_STATE__ || {};
  runtime.currentPageState = state;
  const epInfo = state.epInfo || state.result?.supplement?.ogv_episode_info || {};
  const mediaInfo = state.mediaInfo || state.seasonInfo?.mediaInfo || {};
  const title =
    state.h1Title ||
    [mediaInfo.title, epInfo.titleFormat || epInfo.title, epInfo.long_title || epInfo.longTitle]
      .filter(Boolean)
      .join(' ') ||
    document.title;

  const meta = {
    isBangumi: true,
    ep_id: epInfo.id || epInfo.ep_id || 0,
    aid: epInfo.aid || 0,
    bvid: epInfo.bvid || '',
    cid: epInfo.cid || 0,
    title,
    up: mediaInfo.title || '番剧',
  };

  setCurrentVideoContext(meta, null);
  const qn = await readPlayerQuality();
  if (seq !== runtime.navSeq || signal?.aborted) return;

  if (runtime.bangumiVideoInfo && (!meta.cid || runtime.bangumiVideoInfo.cid === meta.cid)) {
    const parsed = parsePlayurlResponse(null, runtime.bangumiVideoInfo, qn, {
      prefCodec: getPrefCodec(),
      prefAudio: getPrefAudio(),
      initialState: state,
    });
    setCurrentVideoContext(meta, parsed);
    return;
  }

  if (meta.ep_id || meta.cid) {
    const parsed = await fetchBangumiPlayurl(meta.ep_id, meta.cid, qn, {
      signal,
      prefCodec: getPrefCodec(),
      prefAudio: getPrefAudio(),
      initialState: state,
    });
    if (seq !== runtime.navSeq || signal?.aborted) return;
    setCurrentVideoContext(meta, parsed);
    return;
  }

  setCurrentVideoContext(meta, {
    code: ERROR_CODES.INVALID_RESPONSE,
    message: '等待番剧播放器加载完成，请稍候点击右上角刷新按钮重试',
  });
}

async function loadCheesePage(seq, signal, route) {
  const eps = await fetchCheeseSeason(route, null, { signal });
  if (seq !== runtime.navSeq || signal?.aborted) return;

  const activeEp =
    (route.epId ? eps.find((e) => e.ep_id === route.epId) : null) || eps[0] || null;
  if (!activeEp) {
    setCurrentVideoContext(
      { isCheese: true, title: document.title || 'B 站课堂' },
      { code: ERROR_CODES.INVALID_RESPONSE, message: eps.notice || '未能读取课堂课程章节，请确认访问权限后重试' }
    );
    return;
  }

  const meta = {
    isCheese: true,
    ep_id: activeEp.ep_id,
    aid: activeEp.aid,
    bvid: '',
    cid: activeEp.cid,
    title: activeEp.title || document.title || '课堂视频',
    up: activeEp.up || '课堂',
  };
  setCurrentVideoContext(meta, null);
  const qn = await readPlayerQuality();
  if (seq !== runtime.navSeq || signal?.aborted) return;

  const parsed = await fetchCheesePlayurl(meta.aid, meta.ep_id, meta.cid, qn, {
    signal,
    prefCodec: getPrefCodec(),
    prefAudio: getPrefAudio(),
  });
  if (seq !== runtime.navSeq || signal?.aborted) return;
  setCurrentVideoContext(meta, parsed);
}

/** 取消上一轮未完成的解析并重新解析当前页面（覆盖全部 6 大内容路由） */
export async function reloadCurrentPage() {
  if (!isBilibiliHost()) return;
  const route = detectBilibiliRoute();
  if (route.kind === 'other') return;

  ensurePanelMounted();
  setCurrentRouteContext(route);
  refreshPendingCheckpoint().catch(() => {});

  if (runtime.navAbort) {
    try { runtime.navAbort.abort(); } catch {}
  }
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  runtime.navAbort = ac;
  const seq = ++runtime.navSeq;

  try {
    if (route.kind === 'bangumi') {
      await loadBangumiPage(seq, ac?.signal);
    } else if (route.kind === 'video') {
      await loadNormalVideoPage(seq, ac?.signal);
    } else if (route.kind === 'cheese') {
      await loadCheesePage(seq, ac?.signal, route);
    } else {
      // space / medialist / toview 列表页：零主动抓取，待用户在批量队列按需触发
      runtime.currentVideoMeta = { title: document.title || route.kind };
      runtime.currentParsed = null;
    }
  } catch (err) {
    if (err?.name === 'AbortError' || seq !== runtime.navSeq) return;
    log('页面解析异常：', err?.message || err);
    setCurrentVideoContext(runtime.currentVideoMeta || { title: document.title }, {
      code: ERROR_CODES.INVALID_RESPONSE,
      message: `解析异常：${err?.message || err}`,
    });
  }
}

let lastObservedQn = 0;

async function bindQualityObserver() {
  if (runtime.pageObserver) {
    try { runtime.pageObserver.disconnect(); } catch {}
    runtime.pageObserver = null;
  }

  const target = await waitForSelector(
    '.bpx-player-ctrl-quality-menu, .squirtle-quality-select-list',
    30,
    400,
    { unref: true }
  );
  if (!target || typeof MutationObserver !== 'function') return;

  lastObservedQn = await readPlayerQuality().catch(() => 0);

  let debounceTimer = null;
  const obs = new MutationObserver(() => {
    if (debounceTimer != null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      if (runtime.singleDownloading) return;
      const curQn = await readPlayerQuality().catch(() => 0);
      if (curQn > 0 && curQn !== lastObservedQn) {
        lastObservedQn = curQn;
        reloadCurrentPage();
      }
    }, 350);
  });
  obs.observe(target, { attributes: true, subtree: true, attributeFilter: ['class'] });
  runtime.pageObserver = obs;
}

let routeEventsBound = false;
let lastHref = '';

/** 启动事件驱动 SPA 路由与播放器状态监听（零 1000ms setInterval 轮询） */
export function startPageObserver() {
  if (!isBilibiliHost()) return;

  setReloadHandler(() => reloadCurrentPage());
  lastHref = window.location.href;

  const handleRouteTransition = () => {
    const cur = window.location.href;
    if (cur === lastHref) return;
    lastHref = cur;
    runtime.bangumiVideoInfo = null;
    lastObservedQn = 0;
    const route = detectBilibiliRoute();
    if (route.kind !== 'other') {
      reloadCurrentPage();
      if (route.kind === 'video' || route.kind === 'bangumi' || route.kind === 'cheese') {
        bindQualityObserver();
      }
    }
  };

  setBridgeHandlers({
    onRouteChange: handleRouteTransition,
    onPlayurlCapture: (payload) => {
      runtime.bangumiVideoInfo = payload;
      const route = detectBilibiliRoute();
      if (route.kind === 'bangumi') reloadCurrentPage();
    },
  });

  if (!routeEventsBound) {
    routeEventsBound = true;
    window.addEventListener('popstate', handleRouteTransition);
    window.addEventListener('hashchange', handleRouteTransition);
    const nav = /** @type {any} */ (window).navigation;
    if (nav && typeof nav.addEventListener === 'function') {
      try { nav.addEventListener('navigatesuccess', handleRouteTransition); } catch {}
    }
  }

  const initRoute = detectBilibiliRoute();
  if (initRoute.kind !== 'other') {
    reloadCurrentPage();
    if (initRoute.kind === 'video' || initRoute.kind === 'bangumi' || initRoute.kind === 'cheese') {
      bindQualityObserver();
    }
  }
}
