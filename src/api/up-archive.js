// UP 主全部视频列表拉取器（严格遵循 Spec S1–S6 / S9–S10）
// - legacy x/space/arc/search，零签名、零登录依赖、零抛错
// - 无单条目兜底回填
// - pn1 双败 fast-fail + 15 分钟冷却记忆 + 老缓存 partial 继续
// - 中途分页最多 4 次递增退避 (14+rt*6)s + 自适应放慢 + 逐页增量缓存 + LRU 8 份上限
// - 新增：支持 AbortSignal / cancel 中断，40 页拉取期间随时可取消

import { ERROR_CODES, FETCH_CRED_OPTS, LIMITS, STORAGE_KEYS, UP_ARCHIVE_API } from '../shared/constants.js';
import { getBatchDelay } from '../state/preferences.js';
import { getLSJson, listLSKeys, removeLS, setLSJson } from '../shared/storage.js';
import { cancellableSleep } from '../shared/utils.js';

function writeUpCacheWithLru(key, value) {
  const isListKey = key.startsWith(STORAGE_KEYS.UPLIST_PREFIX) && !key.startsWith(STORAGE_KEYS.UPLIST_COOL_PREFIX);
  if (isListKey) {
    const existingKeys = listLSKeys(STORAGE_KEYS.UPLIST_PREFIX).filter(
      (k) => !k.startsWith(STORAGE_KEYS.UPLIST_COOL_PREFIX)
    );
    const isNewKey = !existingKeys.includes(key);
    const projected = existingKeys.length + (isNewKey ? 1 : 0);
    if (projected > LIMITS.UP_LIST_CACHE_MAX) {
      const sorted = existingKeys
        .filter((k) => k !== key)
        .map((k) => [k, Number(getLSJson(k, {})?.ts) || 0])
        .sort((a, b) => a[1] - b[1]);
      for (const [dropKey] of sorted.slice(0, projected - LIMITS.UP_LIST_CACHE_MAX)) {
        removeLS(dropKey);
      }
    }
  }
  return setLSJson(key, value);
}

function hydrateCachedList(cached) {
  /** @type {any} */
  const list = cached.v.map((item) => ({
    aid: item[0],
    bvid: item[1],
    title: item[2],
    cid: 0,
  }));
  list.partial = true;
  list.cached = true;
  list.expected = cached.count || list.length;
  list.cacheTs = cached.ts || 0;
  return list;
}

function createCoolResult(waitSec) {
  /** @type {any} */
  const list = [];
  list.cool = true;
  list.coolWait = waitSec;
  list.expected = 0;
  list.cacheTs = 0;
  list.partial = false;
  return list;
}

/**
 * 拉取指定 UP 主投稿列表（支持服务端 keyword 筛选与取消信号）
 * 永不抛错（S1）：所有失败均通过 partial / cached / cool 返回数组元数据。
 */
export async function fetchUpVideoList(mid, onStatus, keyword = '', opts = {}) {
  const kw = String(keyword || '').trim();
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const isCancelled = opts.isCancelled || (() => false);
  const signal = opts.signal || null;
  const waitFn =
    opts.sleepFn ||
    ((ms) => cancellableSleep(ms, { isCancelled, signal }));
  const delaySec = opts.delaySec != null ? opts.delaySec : getBatchDelay();

  const cacheKey = `${STORAGE_KEYS.UPLIST_PREFIX}${mid}${kw ? '_kw' + kw : ''}`;
  const coolKey = `${STORAGE_KEYS.UPLIST_COOL_PREFIX}${mid}${kw ? '_kw' + kw : ''}`;

  const baseDelay =
    delaySec >= 18 ? 8500 : delaySec >= 12 ? 7000 : delaySec >= 6 ? 5500 : 4500;

  // 1) 首屏零请求冷却检查（S3）
  const coolTs = Number(getLSJson(coolKey, 0) || 0);
  if (coolTs && Date.now() - coolTs < LIMITS.UP_COOL_MS) {
    const waitSec = Math.ceil((LIMITS.UP_COOL_MS - (Date.now() - coolTs)) / 1000);
    const cached = getLSJson(cacheKey, null);
    if (cached && Array.isArray(cached.v) && cached.v.length) {
      const list = hydrateCachedList(cached);
      const hours = Math.max(1, Math.round((Date.now() - cached.ts) / 3_600_000));
      onStatus?.(` 风控冷却中(剩${Math.floor(waitSec / 60)}分${waitSec % 60}秒)，暂不请求，用${hours}小时前缓存${list.length}个继续…`);
      return list;
    }
    onStatus?.(` 请求过于频繁，冷却中(剩${Math.floor(waitSec / 60)}分${waitSec % 60}秒)，暂不发起请求，稍候再试…`);
    return createCoolResult(waitSec);
  }

  // 起步停顿 2–3s
  await waitFn(2000 + Math.floor(Math.random() * 1000));

  /** @type {any} */
  const out = [];
  const seen = new Set();
  const pageSize = 30;
  let page = 1;
  let declaredTotal = Infinity;
  let partial = false;
  let retryCount = 0;
  let extraSlowdown = 0;

  for (;;) {
    if (isCancelled() || signal?.aborted) {
      if (out.length) partial = true;
      break;
    }

    // 中途逐页冷却复检
    if (page > 1) {
      const midCool = Number(getLSJson(coolKey, 0) || 0);
      if (midCool && Date.now() - midCool < LIMITS.UP_COOL_MS) {
        partial = true;
        break;
      }
    }

    let json = null;
    try {
      const url = `${UP_ARCHIVE_API}?mid=${mid}&pn=${page}&ps=${pageSize}&tid=0&keyword=${encodeURIComponent(kw)}&order=pubdate&jsonp=jsonp`;
      const resp = await fetchFn(url, { ...FETCH_CRED_OPTS, signal });
      if (resp?.status === 412) {
        json = null;
      } else if (typeof resp?.text === 'function') {
        const rawText = await resp.text();
        json = /^\s*</.test(rawText) ? null : JSON.parse(rawText);
      } else {
        json = await resp.json();
      }
    } catch {
      if (isCancelled() || signal?.aborted) {
        if (out.length) partial = true;
        break;
      }
      json = null;
    }

    if (!json || json.code !== ERROR_CODES.OK) {
      const code = json?.code;
      // -799 限流或网络异常
      if (code === -799 || !json) {
        // pn1 双败 fast-fail（S3）
        if (!out.length && page === 1) {
          if (retryCount < 1) {
            retryCount++;
            onStatus?.(' 请求受限，休息约12秒后重试…');
            await waitFn(10000 + Math.floor(Math.random() * 3000));
            continue;
          }
          writeUpCacheWithLru(coolKey, Date.now());
          const cached = getLSJson(cacheKey, null);
          if (cached && Array.isArray(cached.v) && cached.v.length) {
            const list = hydrateCachedList(cached);
            onStatus?.(` 实时列表被拦截，改用缓存${list.length}个继续…`);
            return list;
          }
          onStatus?.(' 请求过于频繁，已进入15分钟冷却(期间不再请求)，稍候再试…');
          return createCoolResult(900);
        }

        // 中途分页加长递增退避最多 4 次 + 自适应放慢
        extraSlowdown = Math.min(6000, extraSlowdown + 2000);
        if (retryCount < 4) {
          retryCount++;
          const sec = 14 + retryCount * 6;
          onStatus?.(` 请求受限，休息${sec}秒后继续…(第${retryCount}次，已自动放慢)`);
          await waitFn(sec * 1000 + Math.floor(Math.random() * 3000));
          continue;
        }
        writeUpCacheWithLru(coolKey, Date.now());
        partial = true;
        if (out.length) {
          onStatus?.(` 已抓${out.length}/${declaredTotal}个后持续受限，进入15分钟冷却(增量已缓存)，稍候可再试…`);
        }
        break;
      }

      // 其他非 0 错误码（如 -352）：零重试直接降级 partial
      partial = true;
      break;
    }

    retryCount = 0;
    const vlist = json.data?.list?.vlist || [];
    if (!vlist.length) break;

    let added = 0;
    for (const item of vlist) {
      if (item && item.bvid && !seen.has(item.bvid)) {
        seen.add(item.bvid);
        out.push({ aid: item.aid, bvid: item.bvid, title: item.title, cid: 0 });
        added++;
      }
    }

    declaredTotal = json.data?.page?.count || json.data?.page?.total || out.length;
    writeUpCacheWithLru(cacheKey, {
      ts: Date.now(),
      count: declaredTotal,
      v: out.map((it) => [it.aid, it.bvid, it.title]),
    });

    onStatus?.(` 已获取${out.length}/${declaredTotal}个…`);
    if (out.length >= declaredTotal) break;
    if (page >= 40) {
      if (declaredTotal > out.length) partial = true;
      break;
    }
    if (!added) {
      if (declaredTotal !== Infinity && out.length < declaredTotal) partial = true;
      break;
    }

    page++;
    await waitFn(baseDelay + extraSlowdown + Math.floor(Math.random() * 1500));
  }

  if (!partial) removeLS(coolKey);
  out.expected = declaredTotal === Infinity ? out.length : declaredTotal;
  out.cacheTs = Date.now();
  out.partial = partial;
  return out;
}

/** 清除所有 UP 列表缓存与冷却标记（供 Popup / 设置页维护使用） */
export function clearUpListCaches() {
  const keys = listLSKeys(STORAGE_KEYS.UPLIST_PREFIX);
  let removed = 0;
  for (const k of keys) {
    if (removeLS(k)) removed++;
  }
  return removed;
}
