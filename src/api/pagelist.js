// 分P列表接口（支持 AbortSignal，按 S11 展开全部可播放分P）

import { ERROR_CODES, FETCH_CRED_OPTS, PAGELIST_API } from '../shared/constants.js';

export async function fetchVideoPages(bvid, opts = {}) {
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  try {
    const resp = await fetchFn(`${PAGELIST_API}?bvid=${encodeURIComponent(String(bvid || ''))}`, {
      ...FETCH_CRED_OPTS,
      signal: opts.signal,
    });
    const json = await resp.json();
    if (!json || json.code !== ERROR_CODES.OK || !Array.isArray(json.data) || !json.data.length) {
      return {
        ok: false,
        code: json?.code ?? null,
        message: json?.message || '',
        pages: [],
      };
    }
    return { ok: true, code: 0, message: '', pages: json.data };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return { ok: false, code: null, message: String(err?.message || err), pages: [] };
  }
}
