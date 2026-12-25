// 合集 / 多P / 番剧分集展开器与范围表达式解析器（遵循 S11 分P展开优先级）

import { formatPartTitle } from '../shared/filename.js';
import { extractBangumiEpisodes } from '../api/page-data.js';

/**
 * 展开当前页面的合集 / 多P / 番剧分集列表。
 * 优先级（S11）：videoData.pages > ep.pages > availableVideoList.list；
 * 缺省时标 chk: 1 由批量主循环按需调用 pagelist 补齐；全程按 bvid|cid 去重。
 * @param {any} [state]
 * @returns {any[] & { bucketKey?: string, sourceLabel?: string, isBangumi?: boolean, seasonId?: any }}
 */
export function expandCollection(state = globalThis.window?.__INITIAL_STATE__) {
  if (!state || typeof state !== 'object') return [];

  // 番剧页面优先展开番剧分集
  const bgEps = extractBangumiEpisodes(state);
  if (bgEps.length > 0) return bgEps;

  const vd = state.videoData;
  const season = vd?.ugc_season;
  /** @type {any[] & { bucketKey?: string, sourceLabel?: string, isBangumi?: boolean, seasonId?: any }} */
  const out = [];
  const seen = new Set();

  const pushItem = (item) => {
    const key = `${item.bvid || item.aid}|${item.cid || 0}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };

  if (season && Array.isArray(season.sections)) {
    const availMap = new Map();
    if (Array.isArray(state.availableVideoList)) {
      for (const av of state.availableVideoList) {
        if (av?.bvid && Array.isArray(av.list) && av.list.length) {
          availMap.set(av.bvid, av.list);
        }
      }
    }

    for (const sec of season.sections) {
      if (!Array.isArray(sec?.episodes)) continue;
      for (const ep of sec.episodes) {
        if (!ep) continue;
        const bvid = ep.bvid || '';
        const aid = ep.aid || ep.arc?.aid || 0;
        const title = ep.title || ep.arc?.title || '';
        const pages =
          vd && bvid && bvid === vd.bvid && Array.isArray(vd.pages) && vd.pages.length
            ? vd.pages
            : Array.isArray(ep.pages) && ep.pages.length
              ? ep.pages
              : availMap.get(bvid) || null;

        if (pages && pages.length > 1) {
          for (const p of pages) {
            pushItem({
              aid,
              bvid,
              cid: p.cid,
              page: p.page || 1,
              part: p.part || '',
              title: formatPartTitle(title, p.page || 1, p.part || ''),
            });
          }
        } else {
          const singleCid = ep.cid || (pages && pages[0]?.cid) || 0;
          pushItem({
            aid,
            bvid,
            cid: singleCid,
            page: 1,
            part: '',
            title,
            chk: pages ? 0 : 1,
          });
        }
      }
    }
    if (out.length > 0) {
      out.bucketKey = String(season.id || (vd?.bvid ? `bv-${vd.bvid}` : 'collection'));
      out.sourceLabel = `合集：${season.title || '当前合集'}`;
      return out;
    }
  }

  // 无合集时回退多P列表
  if (vd && Array.isArray(vd.pages) && vd.pages.length > 1) {
    for (const p of vd.pages) {
      pushItem({
        aid: vd.aid,
        bvid: vd.bvid,
        cid: p.cid,
        page: p.page || 1,
        part: p.part || '',
        title: formatPartTitle(vd.title || '', p.page || 1, p.part || ''),
      });
    }
    out.bucketKey = `mp-${vd.bvid || vd.aid}`;
    out.sourceLabel = `多P视频（共 ${out.length} P）`;
    return out;
  }

  return out;
}

/**
 * 解析人类友好的集数范围表达式，如 "1-10, 15, 20-25"、"1..5"、"3，7-9"
 * 返回 0-based 有效索引 Set
 */
export function parseEpisodeRange(expr, totalCount) {
  const max = Math.max(0, Number(totalCount) || 0);
  const selected = new Set();
  if (!expr || max === 0) return selected;

  const tokens = String(expr)
    .replace(/[，、；;]/g, ',')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)\s*(?:-|\.\.|~|到)\s*(\d+)$/);
    if (rangeMatch) {
      let a = parseInt(rangeMatch[1], 10);
      let b = parseInt(rangeMatch[2], 10);
      if (a > b) [a, b] = [b, a];
      a = Math.max(1, a);
      b = Math.min(max, b);
      for (let i = a; i <= b; i++) selected.add(i - 1);
      continue;
    }
    const singleMatch = token.match(/^(\d+)$/);
    if (singleMatch) {
      const n = parseInt(singleMatch[1], 10);
      if (n >= 1 && n <= max) selected.add(n - 1);
    }
  }
  return selected;
}
