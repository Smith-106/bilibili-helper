import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STORAGE_KEYS } from '../src/shared/constants.js';
import { clearUpListCaches, fetchUpVideoList } from '../src/api/up-archive.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createMemStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

test('fetchUpVideoList replays 39 pages from real up-list-pn1.json to 1159/1159 cleanly', async () => {
  globalThis.localStorage = createMemStorage();
  const pn1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/up-list-pn1.json'), 'utf8'));
  const totalCount = pn1.data.page.count; // 1159
  const totalPages = Math.ceil(totalCount / 30); // 39
  let reqCount = 0;

  const fetchFn = async (url) => {
    reqCount++;
    const pn = Number(new URL('https:' + url).searchParams.get('pn'));
    if (pn === 1) return { ok: true, async json() { return pn1; } };
    const start = (pn - 1) * 30;
    const len = Math.min(30, totalCount - start);
    const vlist = Array.from({ length: len }, (_, i) => ({
      aid: 100000 + start + i,
      bvid: `BV1sim${String(start + i).padStart(5, '0')}`,
      title: `Video ${start + i + 1}`,
    }));
    return { ok: true, async json() { return { code: 0, data: { page: { count: totalCount }, list: { vlist } } }; } };
  };

  const list = await fetchUpVideoList(123456, null, '', { fetchFn, sleepFn: async () => {}, delaySec: 3 });
  assert.equal(list.length, 1159);
  assert.equal(list.expected, 1159);
  assert.equal(list.partial, false);
  assert.equal(reqCount, totalPages);
});

test('fetchUpVideoList fast-fails on pn1 double -799, writes 15m cooldown, and falls back to cache', async () => {
  globalThis.localStorage = createMemStorage();
  let calls = 0;
  const fetchFn = async () => {
    calls++;
    return { ok: true, async json() { return { code: -799 }; } };
  };

  const res1 = await fetchUpVideoList(42, null, '', { fetchFn, sleepFn: async () => {} });
  assert.equal(res1.length, 0);
  assert.equal(res1.cool, true);
  assert.equal(calls, 2); // pn1 最多 2 次请求即 fast-fail

  // 冷却期内再次调用必须零请求
  const res2 = await fetchUpVideoList(42, null, '', { fetchFn, sleepFn: async () => {} });
  assert.equal(res2.cool, true);
  assert.equal(calls, 2);

  // 若存在历史老缓存，冷却期内应零请求直接返回老缓存并标 partial+cached
  globalThis.localStorage.setItem(
    `${STORAGE_KEYS.UPLIST_PREFIX}42`,
    JSON.stringify({ ts: Date.now() - 3600_000, count: 10, v: [[1, 'BV1cached', '缓存视频']] })
  );
  const res3 = await fetchUpVideoList(42, null, '', { fetchFn, sleepFn: async () => {} });
  assert.equal(res3.length, 1);
  assert.equal(res3.cached, true);
  assert.equal(res3.partial, true);
  assert.equal(calls, 2);
});

test('fetchUpVideoList handles mid-page -799 backoff, -352 partial without throw, cancel and LRU-8', async () => {
  globalThis.localStorage = createMemStorage();

  // 1) 中途 -799 退避并自适应放慢后成功恢复
  let p2Fail = 0;
  const slept = [];
  const fetchFn1 = async (url) => {
    const pn = Number(new URL('https:' + url).searchParams.get('pn'));
    if (pn === 2 && p2Fail < 2) {
      p2Fail++;
      return { ok: true, async json() { return { code: -799 }; } };
    }
    return {
      ok: true,
      async json() {
        return {
          code: 0,
          data: {
            page: { count: 40 },
            list: {
              vlist: Array.from({ length: pn === 1 ? 30 : 10 }, (_, i) => ({
                aid: pn * 100 + i,
                bvid: `BV1p${pn}i${i}`,
                title: `P${pn}-${i}`,
              })),
            },
          },
        };
      },
    };
  };
  const list1 = await fetchUpVideoList(100, null, '', {
    fetchFn: fetchFn1,
    sleepFn: async (ms) => { slept.push(ms); },
  });
  assert.equal(list1.length, 40);
  assert.equal(list1.partial, false);
  assert.ok(slept.some((ms) => ms >= 20_000)); // 第 1 次 20s、第 2 次 26s 退避

  // 2) -352 零重试直接返回 partial（永不抛错）
  let calls352 = 0;
  const res352 = await fetchUpVideoList(101, null, '', {
    fetchFn: async () => {
      calls352++;
      return { ok: true, async json() { return { code: -352 }; } };
    },
    sleepFn: async () => {},
  });
  assert.equal(res352.partial, true);
  assert.equal(calls352, 1);

  // 3) 40 页拉取中途 AbortController 取消即时退出
  const ac = new AbortController();
  let pageHit = 0;
  const resCancel = await fetchUpVideoList(102, null, '', {
    signal: ac.signal,
    sleepFn: async () => {},
    fetchFn: async (url) => {
      pageHit++;
      if (pageHit === 2) ac.abort();
      return {
        ok: true,
        async json() {
          return {
            code: 0,
            data: { page: { count: 900 }, list: { vlist: [{ aid: pageHit, bvid: `BV1c${pageHit}`, title: 'T' }] } },
          };
        },
      };
    },
  });
  assert.equal(pageHit, 2);
  assert.equal(resCancel.partial, true);

  // 4) LRU-8 淘汰验证 + clearUpListCaches
  for (let mid = 1; mid <= 12; mid++) {
    await fetchUpVideoList(mid, null, '', {
      sleepFn: async () => {},
      fetchFn: async () => ({
        ok: true,
        async json() { return { code: 0, data: { page: { count: 1 }, list: { vlist: [{ aid: mid, bvid: `BV1m${mid}`, title: 'M' }] } } }; },
      }),
    });
  }
  const cacheKeys = [];
  for (let i = 0; i < globalThis.localStorage.length; i++) {
    const k = globalThis.localStorage.key(i);
    if (k.startsWith(STORAGE_KEYS.UPLIST_PREFIX) && !k.startsWith(STORAGE_KEYS.UPLIST_COOL_PREFIX)) cacheKeys.push(k);
  }
  assert.ok(cacheKeys.length <= 9); // LRU 8 上限控制
  assert.ok(clearUpListCaches() > 0);
});
