// 六大 B 站内容路由检测与按需数据源适配器（空间 / 收藏夹 / 稍后再看 / 课堂）
// 严格遵循 Spec S1（零抛错降级）、S4（零登录前置字面量）、S5（零签名直连）、S6/R3（安全节拍）、S11（分P粒度 chk 标记）

import { ERROR_CODES, FETCH_CRED_OPTS } from '../shared/constants.js';
import { cancellableSleep } from '../shared/utils.js';
import { parsePlayurlResponse, readJsonResponseSafe } from './playurl.js';

export const FAV_LIST_API = 'https://api.bilibili.com/x/v3/fav/resource/list';
export const TOVIEW_API = 'https://api.bilibili.com/x/v2/history/toview/web';
export const CHEESE_SEASON_API = 'https://api.bilibili.com/pugv/view/web/season';
export const CHEESE_PLAYURL_API = 'https://api.bilibili.com/pugv/player/web/playurl';

/**
 * 识别当前页面所属的六大核心内容路由之一：
 * 1) video      — /video/BV... 或 /video/av...
 * 2) bangumi    — /bangumi/play/ep... 或 /ss...
 * 3) space      — space.bilibili.com/<mid>（非 favlist）
 * 4) medialist  — /medialist/play/...、/list/ml... 或 space.bilibili.com/<mid>/favlist
 * 5) toview     — /list/watchlater 或 /watchlater/...
 * 6) cheese     — /cheese/play/ep... 或 /cheese/play/ss...
 */
export function detectBilibiliRoute(loc = globalThis.location) {
  const host = String(loc?.hostname || '').toLowerCase();
  const pathname = String(loc?.pathname || '');
  const search = String(loc?.search || '');
  const params = new URLSearchParams(search);

  if (host === 'space.bilibili.com') {
    const midMatch = pathname.match(/^\/(\d+)/);
    const mid = midMatch ? Number(midMatch[1]) : 0;
    if (/\/favlist/i.test(pathname)) {
      const fid = Number(params.get('fid') || 0);
      return { kind: 'medialist', host, mid, mediaId: fid };
    }
    return { kind: 'space', host, mid };
  }

  if (host !== 'www.bilibili.com' && host !== 'bilibili.com') {
    return { kind: 'other', host };
  }

  const videoMatch = pathname.match(/\/video\/((?:av|bv)[0-9a-zA-Z]+)/i);
  if (videoMatch) {
    return { kind: 'video', host, bvid: videoMatch[1] };
  }

  const bgMatch = pathname.match(/\/bangumi\/play\/(ep|ss)(\d+)/i);
  if (bgMatch) {
    return {
      kind: 'bangumi',
      host,
      epId: bgMatch[1].toLowerCase() === 'ep' ? Number(bgMatch[2]) : 0,
      seasonId: bgMatch[1].toLowerCase() === 'ss' ? Number(bgMatch[2]) : 0,
    };
  }

  if (/^\/(?:list\/)?watchlater/i.test(pathname)) {
    return { kind: 'toview', host };
  }

  const mlMatch = pathname.match(/\/(?:medialist\/play\/ml|list\/ml)(\d+)/i);
  if (mlMatch || /^\/medialist\/play\//i.test(pathname)) {
    const fid = Number(mlMatch?.[1] || params.get('fid') || params.get('oid') || 0);
    return { kind: 'medialist', host, mediaId: fid };
  }

  const cheeseMatch = pathname.match(/\/cheese\/play\/(ep|ss)(\d+)/i);
  if (cheeseMatch) {
    return {
      kind: 'cheese',
      host,
      epId: cheeseMatch[1].toLowerCase() === 'ep' ? Number(cheeseMatch[2]) : 0,
      seasonId: cheeseMatch[1].toLowerCase() === 'ss' ? Number(cheeseMatch[2]) : 0,
    };
  }

  return { kind: 'other', host };
}

/**
 * 按需拉取收藏夹（medialist / favlist）全部条目（S1 零抛错、R3 温和节拍、最多 40 页上限）
 * @param {number | string} mediaId
 * @param {((msg: string) => void) | null} [onStatus]
 * @param {Record<string, any>} [opts]
 */
export async function fetchFavList(mediaId, onStatus = null, opts = {}) {
  /** @type {any[] & { partial?: boolean, expected?: number, bucketKey?: string, sourceLabel?: string, notice?: string }} */
  const out = [];
  const fid = Number(mediaId || 0);
  if (!fid) {
    out.notice = '未识别到收藏夹 ID（fid），请先选中目标收藏夹';
    return out;
  }

  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const signal = opts.signal || null;
  const isCancelled = opts.isCancelled || (() => false);
  const waitFn = opts.sleepFn || ((ms) => cancellableSleep(ms, { isCancelled, signal }));
  const pageSize = 20;
  const seen = new Set();
  let page = 1;
  let declaredTotal = 0;
  let partial = false;
  let favTitle = `收藏夹 ${fid}`;

  for (;;) {
    if (isCancelled() || signal?.aborted) {
      if (out.length) partial = true;
      break;
    }

    let parsed;
    try {
      const url = `${FAV_LIST_API}?media_id=${fid}&pn=${page}&ps=${pageSize}&keyword=${encodeURIComponent(opts.keyword || '')}&order=mtime&type=0&tid=0&platform=web`;
      const resp = await fetchFn(url, { ...FETCH_CRED_OPTS, signal });
      parsed = await readJsonResponseSafe(resp);
    } catch {
      partial = true;
      break;
    }

    if (!parsed?.ok || parsed.json?.code !== ERROR_CODES.OK) {
      if (out.length === 0) {
        out.notice = parsed?.json?.message || '未获取到公开收藏夹内容（若为私密收藏夹请确认浏览器登录态）';
      }
      partial = true;
      break;
    }

    const data = parsed.json.data || {};
    if (data.info?.title) favTitle = String(data.info.title);
    if (data.info?.media_count) declaredTotal = Number(data.info.media_count) || declaredTotal;
    const medias = Array.isArray(data.medias) ? data.medias : [];
    if (!medias.length) break;

    let added = 0;
    for (const m of medias) {
      const bvid = String(m?.bvid || m?.bv_id || '');
      if (!bvid || seen.has(bvid)) continue;
      seen.add(bvid);
      out.push({
        aid: Number(m.id || m.aid || 0),
        bvid,
        cid: 0,
        chk: 1, // S11：交由批量主循环按需展开全分P
        title: String(m.title || bvid).slice(0, 120),
        up: String(m.upper?.name || ''),
      });
      added++;
    }

    onStatus?.(`已读取收藏夹 ${out.length}/${declaredTotal || out.length} 个…`);
    if (!data.has_more || !added) break;
    if (page >= 40) {
      if (declaredTotal > out.length) partial = true;
      break;
    }
    page++;
    await waitFn(2500 + Math.floor(Math.random() * 1000));
  }

  out.partial = partial;
  out.expected = declaredTotal || out.length;
  out.bucketKey = `fav-${fid}`;
  out.sourceLabel = `收藏夹：${favTitle}（${out.length} 个）`;
  return out;
}

/**
 * 按需拉取「稍后再看」队列（S1 零抛错，S4 显式边界：仅用户主动在稍后再看页触发，零静态登录阻断）
 * @param {((msg: string) => void) | null} [onStatus]
 * @param {Record<string, any>} [opts]
 */
export async function fetchWatchLaterList(onStatus = null, opts = {}) {
  /** @type {any[] & { partial?: boolean, expected?: number, bucketKey?: string, sourceLabel?: string, notice?: string }} */
  const out = [];
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const signal = opts.signal || null;

  try {
    onStatus?.('正在获取稍后再看列表…');
    const resp = await fetchFn(TOVIEW_API, { ...FETCH_CRED_OPTS, signal });
    const parsed = await readJsonResponseSafe(resp);
    if (!parsed?.ok || parsed.json?.code !== ERROR_CODES.OK) {
      out.notice = parsed?.json?.message || '当前未读取到稍后再看队列（请在已登录 B 站会话中重试）';
      out.partial = true;
      return out;
    }

    const list = Array.isArray(parsed.json.data?.list) ? parsed.json.data.list : [];
    const seen = new Set();
    for (const item of list) {
      const bvid = String(item?.bvid || '');
      if (!bvid || seen.has(bvid)) continue;
      seen.add(bvid);
      const pages = Array.isArray(item.pages) ? item.pages : [];
      if (pages.length > 1) {
        for (const p of pages) {
          out.push({
            aid: Number(item.aid || 0),
            bvid,
            cid: Number(p.cid || 0),
            page: Number(p.page || 1),
            part: String(p.part || ''),
            title: `${item.title || bvid}_P${p.page || 1}_${p.part || ''}`.slice(0, 120),
            up: String(item.owner?.name || ''),
          });
        }
      } else {
        out.push({
          aid: Number(item.aid || 0),
          bvid,
          cid: Number(item.cid || pages[0]?.cid || 0),
          chk: item.cid ? 0 : 1,
          title: String(item.title || bvid).slice(0, 120),
          up: String(item.owner?.name || ''),
        });
      }
    }
    out.expected = Number(parsed.json.data?.count || out.length);
    out.partial = false;
    out.bucketKey = 'toview';
    out.sourceLabel = `稍后再看（${out.length} 个）`;
    return out;
  } catch {
    out.notice = '获取稍后再看列表失败，请稍候重试';
    out.partial = true;
    return out;
  }
}

/**
 * 按需拉取 B 站课堂（cheese）课程分集（S1 零抛错、S11 逐集展开）
 * @param {{ seasonId?: number, epId?: number }} ref
 * @param {((msg: string) => void) | null} [onStatus]
 * @param {Record<string, any>} [opts]
 */
export async function fetchCheeseSeason(ref = {}, onStatus = null, opts = {}) {
  /** @type {any[] & { partial?: boolean, expected?: number, bucketKey?: string, sourceLabel?: string, seasonId?: number, isCheese?: boolean, notice?: string }} */
  const out = [];
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const signal = opts.signal || null;
  const q = ref.epId ? `ep_id=${Number(ref.epId)}` : ref.seasonId ? `season_id=${Number(ref.seasonId)}` : '';
  if (!q) {
    out.notice = '未识别到课堂课程 ID';
    return out;
  }

  try {
    onStatus?.('正在解析课堂课程章节…');
    const resp = await fetchFn(`${CHEESE_SEASON_API}?${q}`, { ...FETCH_CRED_OPTS, signal });
    const parsed = await readJsonResponseSafe(resp);
    if (!parsed?.ok || parsed.json?.code !== ERROR_CODES.OK) {
      out.notice = parsed?.json?.message || '未能读取课堂课程列表';
      out.partial = true;
      return out;
    }
    const data = parsed.json.data || {};
    const seasonTitle = String(data.title || '课堂课程');
    const seasonId = Number(data.season_id || ref.seasonId || 0);
    const eps = Array.isArray(data.episodes) ? data.episodes : [];
    const seen = new Set();
    for (const ep of eps) {
      const epId = Number(ep?.id || 0);
      const cid = Number(ep?.cid || 0);
      const key = `${epId}:${cid}`;
      if (!epId || seen.has(key)) continue;
      seen.add(key);
      out.push({
        isCheese: true,
        ep_id: epId,
        aid: Number(ep.aid || 0),
        bvid: '',
        cid,
        title: `${seasonTitle}_${ep.title || `第${ep.index || out.length + 1}节`}`.slice(0, 120),
        up: String(data.up_info?.uname || '课堂'),
        isVip: ep.status === 1 ? false : Number(ep.episode_status || 0) !== 1,
        seasonId,
      });
    }
    out.seasonId = seasonId;
    out.isCheese = true;
    out.expected = out.length;
    out.partial = false;
    out.bucketKey = `ch-${seasonId || ref.epId}`;
    out.sourceLabel = `课堂：${seasonTitle}（${out.length} 节）`;
    return out;
  } catch {
    out.notice = '获取课堂章节列表失败，请稍候重试';
    out.partial = true;
    return out;
  }
}

/** 请求课堂（cheese）播放流地址（复用统一 readJsonResponseSafe 与 parsePlayurlResponse） */
export async function fetchCheesePlayurl(aid, epId, cid, qn = 120, opts = {}) {
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const url = `${CHEESE_PLAYURL_API}?avid=${aid || ''}&ep_id=${epId || ''}&cid=${cid || ''}&qn=${qn}&fnver=0&fnval=4048&fourk=1`;
  const resp = await fetchFn(url, { ...FETCH_CRED_OPTS, signal: opts.signal });
  const parsedBody = await readJsonResponseSafe(resp);
  if (!parsedBody.ok) {
    return {
      code: parsedBody.code,
      riskSignal: !!parsedBody.riskSignal,
      httpStatus: parsedBody.httpStatus || 0,
      message: parsedBody.message,
    };
  }
  const json = parsedBody.json;
  if (!json || json.code !== ERROR_CODES.OK) {
    return parsePlayurlResponse(
      { code: json?.code ?? ERROR_CODES.INVALID_RESPONSE, message: json?.message || '获取课堂播放地址失败' },
      null,
      qn,
      opts
    );
  }
  return parsePlayurlResponse(null, json.data, qn, opts);
}
