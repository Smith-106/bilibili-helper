import test from 'node:test';
import assert from 'node:assert/strict';

import { STORAGE_KEYS } from '../src/shared/constants.js';
import { createBatchState, pauseBatch, resumeBatch } from '../src/state/batch-store.js';
import { createRuntimeState } from '../src/state/runtime-store.js';
import { countDoneCids, isCidDone, markCidDone, readLedgerMap, unmarkCidDone } from '../src/persistence/batch-ledger.js';
import {
  addHistoryRecord,
  clearHistory,
  deleteHistoryItem,
  exportHistoryJson,
  importHistoryJson,
  searchHistory,
} from '../src/persistence/history-store.js';
import {
  clearAllNoMerge,
  forgetNoMerge,
  isNoMergeRemembered,
  markNoMerge,
} from '../src/persistence/nomerge-store.js';
import { buildPartialKey, clearAllPartials, getPartialBytes, savePartialBytes } from '../src/persistence/partial-store.js';
import { acquireBatchLock } from '../src/persistence/tab-lock.js';
import { expandCollection } from '../src/download/collection.js';
import { cancelActiveBatch, resolveBucketKey, runBatchQueue, startUpBatch } from '../src/download/batch-runner.js';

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

function setupMockEnv() {
  globalThis.localStorage = createMemStorage();
  globalThis.sessionStorage = createMemStorage();
}

test('batch-ledger enforces 3-bucket cross-check, single-bucket unmark and empty bucket cleanup', () => {
  setupMockEnv();
  const state = {
    videoData: {
      bvid: 'BV1test',
      owner: { mid: 888 },
      ugc_season: { id: 777, sections: [] },
    },
  };
  markCidDone('777', 1001);
  assert.equal(isCidDone('up888', 1001, state), true); // 跨桶识别
  assert.equal(countDoneCids('up888', state), 1);

  // 从 up888 桶撤回不影响 777 桶的已成功记录
  unmarkCidDone('up888', 1001);
  assert.equal(isCidDone('777', 1001, state), true);

  // 从 777 桶撤回后空桶应自动删除
  unmarkCidDone('777', 1001);
  assert.equal(readLedgerMap()['777'], undefined);
});

test('history-store V2 supports add, search, delete-sync, JSON export and merge/replace import', () => {
  setupMockEnv();
  markCidDone('777', 2001);
  addHistoryRecord({ cid: 2001, bvid: 'BV1aaa', title: 'Rust 教程', up: 'UP1', qn: '1080P', size: 1024, bucketKey: '777' });
  addHistoryRecord({ cid: 2002, bvid: 'BV1bbb', title: 'TypeScript 实战', up: 'UP2', qn: '4K', size: 2048, bucketKey: '777' });

  assert.equal(searchHistory({ query: 'rust' }).length, 1);
  const exported = exportHistoryJson('3.1.0');
  assert.ok(exported.includes('bilibili-helper-history/v2'));

  deleteHistoryItem('BV1aaa_2001', { syncLedger: true });
  assert.equal(isCidDone('777', 2001, {}), false);

  clearHistory();
  assert.equal(searchHistory().length, 0);

  const imp = importHistoryJson(exported, { mode: 'replace' });
  assert.equal(imp.imported, 2);
  assert.equal(isCidDone('777', 2001, {}), true); // 导入自动恢复账本
});

test('nomerge-store persists across index prefixes with zero cookies and partial-store isolates by owner', async () => {
  setupMockEnv();
  const rt = createRuntimeState();
  await markNoMerge('001_大型课程视频', rt);
  assert.equal(await isNoMergeRemembered('大型课程视频', rt), true);
  assert.equal(await isNoMergeRemembered('1024_大型课程视频', rt), true);
  await forgetNoMerge('大型课程视频', rt);
  assert.equal(await isNoMergeRemembered('001_大型课程视频', rt), false);
  await clearAllNoMerge(rt);

  const k1 = buildPartialKey('BV1a|111', '001_demo.mp4');
  const k2 = buildPartialKey('BV1b|222', '001_demo.mp4');
  savePartialBytes(k1, 5000);
  assert.equal(getPartialBytes(k1), 5000);
  assert.equal(getPartialBytes(k2), 0); // 绝不跨视频串断点
  clearAllPartials();
  assert.equal(getPartialBytes(k1), 0);
});

test('tab-lock enforces single active batch lease and releases cleanly', async () => {
  setupMockEnv();
  const l1 = await acquireBatchLock();
  assert.equal(l1.acquired, true);
  const l2 = await acquireBatchLock();
  assert.equal(l2.acquired, false);
  await l1.release();
  const l3 = await acquireBatchLock();
  assert.equal(l3.acquired, true);
  await l3.release();
});

test('startUpBatch -> runBatchQueue completes end-to-end without Dv->bxD deadlock (P0-1 regression)', async () => {
  setupMockEnv();
  const bs = createBatchState();
  const rt = createRuntimeState();
  const payload = new Uint8Array([1, 2, 3, 4, 5, 6]);

  const fetchFn = async (url) => {
    if (String(url).includes('/x/space/arc/search')) {
      return {
        ok: true,
        async json() {
          return {
            code: 0,
            data: {
              page: { count: 2 },
              list: {
                vlist: [
                  { aid: 101, bvid: 'BV1up01', title: 'UP视频一' },
                  { aid: 102, bvid: 'BV1up02', title: 'UP视频二' },
                ],
              },
            },
          };
        },
      };
    }
    if (String(url).includes('/x/player/pagelist')) {
      const bvid = new URL(url).searchParams.get('bvid');
      return {
        ok: true,
        async json() {
          return { code: 0, data: [{ cid: bvid === 'BV1up01' ? 5001 : 5002, page: 1, part: 'P1' }] };
        },
      };
    }
    if (String(url).includes('/x/player/playurl')) {
      return {
        ok: true,
        async json() {
          return {
            code: 0,
            data: {
              quality: 80,
              durl: [{ url: 'https://cdn.example.com/media.mp4', size: payload.length }],
            },
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-length', String(payload.length)]]),
      async arrayBuffer() { return payload.buffer; },
    };
  };

  const res = await startUpBatch({
    mid: 99999,
    upName: '演示UP',
    bs,
    rt,
    fetchFn,
    sleepFn: async () => {},
    delaySec: 0,
    qn: 80,
    skipDirPicker: true,
    skipTabLock: true,
    readQualityFn: async () => 80,
  });

  // 核心回归断言：旧版 Dv->bxD 在这里会直接被 running=true 死锁返回 0 成功并锁死 running=true！
  assert.equal(res.ok, true);
  assert.equal(res.summary.ok, 2);
  assert.equal(res.summary.fail, 0);
  assert.equal(bs.running, false);
  assert.equal(isCidDone('up99999', 5001, {}), true);
  assert.equal(isCidDone('up99999', 5002, {}), true);
});

test('runBatchQueue supports Pause/Resume, Cancel without failure count, and Bangumi batch', async () => {
  setupMockEnv();
  const bs = createBatchState();
  const rt = createRuntimeState();
  const payload = new Uint8Array([9, 8, 7, 6]);
  let playCalls = 0;

  const fetchFn = async (url) => {
    if (String(url).includes('/pgc/player/web/playurl')) {
      playCalls++;
      if (playCalls === 2) {
        // 第 2 集开始时触发暂停 -> 20ms 后恢复，验证暂停门控
        pauseBatch(bs);
        setTimeout(() => resumeBatch(bs), 20);
      }
      if (playCalls === 3) {
        // 第 3 集触发取消，验证取消绝不计入 failCount
        cancelActiveBatch(bs);
      }
      return {
        ok: true,
        async json() {
          return {
            code: 0,
            result: {
              video_info: {
                quality: 80,
                durl: [{ url: 'https://cdn.example.com/bg.mp4', size: payload.length }],
              },
            },
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-length', String(payload.length)]]),
      async arrayBuffer() { return payload.buffer; },
    };
  };

  const state = {
    mediaInfo: { season_id: 4455, title: '测试番剧' },
    epList: [
      { id: 1, cid: 9001, title: '第1话', long_title: 'A' },
      { id: 2, cid: 9002, title: '第2话', long_title: 'B' },
      { id: 3, cid: 9003, title: '第3话', long_title: 'C' },
    ],
  };
  const eps = expandCollection(state);
  assert.equal(eps.length, 3);
  assert.equal(resolveBucketKey(eps, '', state), 'bg-4455');

  const res = await runBatchQueue(eps, 'bg-4455', {
    bs,
    rt,
    state,
    fetchFn,
    delaySec: 0,
    qn: 80,
    skipDirPicker: true,
    skipTabLock: true,
    readQualityFn: async () => 80,
  });

  assert.equal(res.cancelled, true);
  assert.equal(res.summary.ok, 2);
  assert.equal(res.summary.fail, 0); // 取消绝不计入失败！
  assert.equal(bs.running, false);
});

test('history-store rejects javascript:/non-bilibili URLs on import (P0-3 XSS defense)', () => {
  setupMockEnv();
  const payload = JSON.stringify({
    items: [
      { id: 'x1', title: '恶意记录', bvid: '', url: 'javascript:alert(1)' },
      { id: 'x2', title: '钓鱼记录', bvid: '', url: 'https://evil.example.com/phish' },
      { id: 'x3', title: '合法记录', bvid: 'BV1xx411c7mD', url: 'javascript:alert(2)' },
    ],
  });
  importHistoryJson(payload, { mode: 'replace' });
  const items = searchHistory({ limit: 10 });
  assert.equal(items.find((i) => i.id === 'x1').url, '');
  assert.equal(items.find((i) => i.id === 'x2').url, '');
  assert.equal(items.find((i) => i.id === 'x3').url, 'https://www.bilibili.com/video/BV1xx411c7mD');
});

test('nomerge-store avoids Object.prototype collisions like toString/constructor (P2-11)', async () => {
  setupMockEnv();
  const rt = createRuntimeState();
  assert.equal(await isNoMergeRemembered('toString', rt), false);
  assert.equal(await isNoMergeRemembered('constructor', rt), false);
  assert.equal(await isNoMergeRemembered('__proto__', rt), false);
});

test('runBatchQueue enforces existing batch cooldown timestamp and allows immediate cancel (P1-6)', async () => {
  setupMockEnv();
  const bs = createBatchState();
  const rt = createRuntimeState();
  const bucket = 'bv-BV1cool';
  globalThis.localStorage.setItem(`${STORAGE_KEYS.BATCH_COOL_PREFIX}${bucket}`, JSON.stringify(Date.now()));

  const statuses = [];
  const p = runBatchQueue([{ bvid: 'BV1cool', cid: 1, title: 'T1' }], bucket, {
    bs,
    rt,
    skipDirPicker: true,
    skipTabLock: true,
    onStatus: (s) => {
      statuses.push(s);
      if (s.includes('冷却')) cancelActiveBatch(bs);
    },
  });

  const res = await p;
  assert.equal(res.cancelled, true);
  assert.ok(statuses.some((s) => s.includes('冷却')));
  assert.equal(bs.running, false);
});
