// 页面状态抓取、播放器清晰度读取、番剧 XHR 拦截（修复 URLSearchParams / string bvid / responseType）、封面与番剧分集提取

import { ERROR_CODES, FETCH_CRED_OPTS } from '../shared/constants.js';
import { getLSJson } from '../shared/storage.js';
import { normalizeHttpsUrl } from '../shared/utils.js';

export function waitForSelector(selector, maxAttempts = 100, intervalMs = 300, opts = {}) {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const existing = document.querySelector(selector);
    if (existing) {
      resolve(existing);
      return;
    }
    let count = 0;
    const timer = setInterval(() => {
      count++;
      const el = document.querySelector(selector);
      if (el || count > maxAttempts) {
        clearInterval(timer);
        resolve(el || null);
      }
    }, intervalMs);
    if (opts?.unref) /** @type {any} */ (timer)?.unref?.();
  });
}

export async function readPlayerQuality() {
  let defQn = 120;
  try {
    const settings = getLSJson('bilibili_player_settings', null);
    const parsed = Number(settings?.setting_config?.defquality || 0);
    if (parsed > 0) defQn = parsed;
  } catch {}

  try {
    const active = await waitForSelector(
      '.squirtle-quality-select-list li.active, .bpx-player-ctrl-quality-menu .bpx-state-active',
      15,
      200
    );
    if (active) {
      let val = Number(active.dataset?.value || 0);
      if (val === 0) {
        const first = active.parentElement?.querySelector('li:first-child');
        if (first) val = Number(first.dataset?.value || 0);
      }
      if (val > 0) return val;
    }
  } catch {}

  return defQn;
}

/** 抓取当前页面的 __INITIAL_STATE__ 或 __NEXT_DATA__（带 AbortSignal 防止 SPA 导航竞态） */
export async function fetchPageInitialState(mode = '', opts = {}) {
  try {
    const win = opts.win || globalThis.window;
    const fetchFn = opts.fetchFn || win?.fetch || globalThis.fetch;

    if (mode === 'next2025' && win?.__PLAYURL_HYDRATE_DATA__) {
      return { data: win.__PLAYURL_HYDRATE_DATA__, code: ERROR_CODES.OK, status: 'success' };
    }

    const html = await (await fetchFn(win.location.href, { ...FETCH_CRED_OPTS, signal: opts.signal })).text();
    const initMatch = html.match(/<script>window\.__INITIAL_STATE__=(.+?)<\/script>/);
    if (initMatch && initMatch[1]) {
      const cleaned = initMatch[1].replace(
        ';(function(){var s;(s=document.currentScript||document.scripts[document.scripts.length-1]).parentNode.removeChild(s);}());',
        ''
      );
      return { code: ERROR_CODES.OK, data: JSON.parse(cleaned) };
    }

    const nextMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/);
    if (nextMatch && nextMatch[1]) {
      const nextJson = JSON.parse(nextMatch[1]);
      const queries = nextJson?.props?.pageProps?.dehydratedState?.queries;
      const targetQuery = Array.isArray(queries)
        ? queries.find((q) => q?.state?.data?.seasonInfo || q?.state?.data?.result) || queries[0]
        : null;
      const state = targetQuery?.state;
      if (state) {
        if (state.status === 'success') state.code = ERROR_CODES.OK;
        return state;
      }
    }

    return {
      code: ERROR_CODES.INVALID_RESPONSE,
      message: '获取视频信息失败，可以尝试清除浏览器 cookies 和缓存后重试',
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      code: ERROR_CODES.INVALID_RESPONSE,
      message: `获取视频信息失败（${err?.message || err}），请检查网络或稍后重试`,
    };
  }
}

let xhrHookInstalled = false;
let xhrOnPlayurl = null;

/**
 * 幂等安装番剧 XHR /playurl 拦截器：
 * - 修复 URLSearchParams(this.responseURL) 首个参数带路径前缀导致失效的 bug
 * - 修复 bvid 被 +n 强转成 NaN 的 bug
 * - 检查 responseType 防止非 text 响应抛 InvalidStateError
 */
export function installBangumiXhrInterceptor(onPlayurl, onFallbackTimeout, win = globalThis.window) {
  xhrOnPlayurl = onPlayurl;
  if (!win || typeof win.XMLHttpRequest !== 'function') {
    onFallbackTimeout?.();
    return;
  }

  let matched = false;
  const fallbackTimer = setTimeout(() => {
    if (!matched) onFallbackTimeout?.();
  }, 3000);
  /** @type {any} */ (fallbackTimer)?.unref?.();

  if (xhrHookInstalled) return;
  xhrHookInstalled = true;

  const OrigXHR = win.XMLHttpRequest;
  win.XMLHttpRequest = class BilibiliHelperXHR extends OrigXHR {
    constructor() {
      super();
      this.addEventListener(
        'load',
        () => {
          try {
            if (!this.responseURL || !this.responseURL.includes('/playurl')) return;
            if (this.responseType && this.responseType !== 'text') return;
            const parsedUrl = new URL(this.responseURL, win.location?.href || 'https://www.bilibili.com');
            const params = parsedUrl.searchParams;
            let body = null;
            try {
              body = JSON.parse(this.responseText);
            } catch {
              return;
            }
            const payload = body?.result ? body.result.video_info || body.result : body?.data;
            if (!payload || typeof payload !== 'object') return;
            const avid = params.get('avid');
            const cid = params.get('cid');
            const bvid = params.get('bvid');
            const epId = params.get('ep_id');
            if (avid) payload.avid = Number(avid);
            if (cid) payload.cid = Number(cid);
            if (bvid) payload.bvid = String(bvid);
            if (epId) payload.ep_id = Number(epId);
            matched = true;
            xhrOnPlayurl?.(payload);
          } catch {}
        },
        { capture: true, passive: true }
      );
    }
  };
}

/** 从当前页面状态提取高清封面链接（去除 @...webp 缩放后缀，升级 HTTPS） */
export function extractCoverUrls(state = globalThis.window?.__INITIAL_STATE__, pageNum = 1) {
  const covers = [];
  const pushCover = (label, rawUrl) => {
    let u = normalizeHttpsUrl(rawUrl);
    if (!u) return;
    // 剥离 B 站缩略图后缀（如 @672w_378h_1c.webp）拿到原图
    u = u.replace(/@[0-9a-z_.-]+\.(?:webp|jpg|jpeg|png|avif)$/i, '');
    if (!covers.some((c) => c.url === u)) {
      covers.push({ label, url: u });
    }
  };

  const vd = state?.videoData;
  if (vd?.pic) pushCover('视频高清封面', vd.pic);
  const pageObj = Array.isArray(vd?.pages)
    ? vd.pages.find((p) => Number(p.page) === Number(pageNum)) || vd.pages[0]
    : null;
  if (pageObj?.first_frame) pushCover('当前分P首帧', pageObj.first_frame);
  if (vd?.ugc_season?.cover) pushCover('合集封面', vd.ugc_season.cover);

  const mediaInfo = state?.mediaInfo || state?.seasonInfo?.mediaInfo;
  if (mediaInfo?.cover) pushCover('番剧封面', mediaInfo.cover);
  const epInfo = state?.epInfo || state?.result?.supplement?.ogv_episode_info;
  if (epInfo?.cover) pushCover('当前分集封面', epInfo.cover);

  return covers;
}

/** 从番剧页面状态提取分集列表（支持番剧批量下载） */
export function extractBangumiEpisodes(state = globalThis.window?.__INITIAL_STATE__) {
  const mediaInfo = state?.mediaInfo || state?.seasonInfo?.mediaInfo;
  const rawEps = Array.isArray(state?.epList) && state.epList.length
    ? state.epList
    : Array.isArray(mediaInfo?.episodes)
      ? mediaInfo.episodes
      : [];
  if (!rawEps.length) return [];

  const seasonTitle = mediaInfo?.title || state?.h1Title || '';
  const seasonId = mediaInfo?.season_id || state?.seasonId || '';
  const seen = new Set();
  /** @type {any[] & { seasonId?: any, isBangumi?: boolean }} */
  const out = [];

  for (const ep of rawEps) {
    if (!ep) continue;
    const epId = ep.ep_id || ep.id;
    const cid = ep.cid || 0;
    const key = `${epId || ''}:${cid}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const badge = String(ep.badge || ep.badge_info?.text || '');
    const titlePart = [ep.titleFormat || ep.title || '', ep.long_title || ep.longTitle || '']
      .map((s) => String(s || '').trim())
      .filter(Boolean)
      .join('_');
    const fullTitle = seasonTitle ? `${seasonTitle}_${titlePart || epId}` : titlePart || `EP_${epId}`;

    out.push({
      isBangumi: true,
      ep_id: epId,
      aid: ep.aid || 0,
      bvid: ep.bvid || '',
      cid,
      title: fullTitle.slice(0, 120),
      badge,
      isPreview: /预告|PV|花絮|彩蛋|先导/i.test(badge + ' ' + titlePart) || ep.sectionType === 1,
      isVip: /大会员|付费|会员/i.test(badge),
      seasonId,
    });
  }

  out.seasonId = seasonId;
  out.isBangumi = true;
  return out;
}
