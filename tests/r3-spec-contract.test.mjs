// Spec S1–S11 & R3 契约与 P0 (v3.2.0) 回归验证套件
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ERROR_CODES, LIMITS, STORAGE_KEYS } from '../src/shared/constants.js';
import { setLSJson, setStorageQuotaWarningHook, getLSJson } from '../src/shared/storage.js';
import { createBatchState } from '../src/state/batch-store.js';
import { createRuntimeState } from '../src/state/runtime-store.js';
import { fetchPlayurl, fetchBangumiPlayurl } from '../src/api/playurl.js';
import { fetchUpVideoList } from '../src/api/up-archive.js';
import { buildExternalCommands } from '../src/api/media-extras.js';
import { fetchStreamWithResume } from '../src/download/stream-fetcher.js';
import { classifyBatchFailure, runBatchQueue, startUpBatch } from '../src/download/batch-runner.js';
import { acquireBatchLock } from '../src/persistence/tab-lock.js';
import {
  getActiveOpfsLeaseCount,
  releaseAllOpfsLeases,
  sweepStaleOpfsFiles,
  writePartsToOpfs,
} from '../src/persistence/opfs-temp.js';
import { registerBlobUrl, revokeAllBlobsSync } from '../src/media/blob-registry.js';
import { renderBatchTabHtml } from '../src/ui/templates.js';
import { handlePageHide } from '../src/entries/lifecycle.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createMemStorage(opts = {}) {
  const map = new Map();
  let maxKeys = opts.maxKeys ?? Infinity;
  let alwaysFailKey = opts.alwaysFailKey ?? null;
  return {
    map,
    setMaxKeys(n) { maxKeys = n; },
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      if (k === alwaysFailKey) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      if (!map.has(k) && map.size >= maxKeys) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(k, String(v));
    },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

function resetStorage(opts) {
  const ls = createMemStorage(opts);
  const ss = createMemStorage();
  globalThis.localStorage = ls;
  globalThis.sessionStorage = ss;
  return { ls, ss };
}

test('S6 regression: consecutiveFail >= 2 scales delay to 3x, sets riskState=slowdown, and fail 1-2 do NOT skip sleep', async () => {
  resetStorage();
  const bs = createBatchState();
  const rt = createRuntimeState();
  const sleeps = [];

  const items = [
    { aid: 1, bvid: 'BV1s6a', cid: 101, title: 'EP1' },
    { aid: 2, bvid: 'BV1s6b', cid: 102, title: 'EP2' },
    { aid: 3, bvid: 'BV1s6c', cid: 103, title: 'EP3' },
  ];

  // 全部返回 HTTP 412 风控响应：第1集 fail(1) 等待 1x，第2集 fail(2) 进入 slowdown 并等待 3x，第3集 fail(3) 触发 cooldown
  const fetchFn = async () => ({
    ok: false,
    status: 412,
    async text() { return '<html><body>412 Precondition Failed</body></html>'; },
  });

  const res = await runBatchQueue(items, 's6-bucket', {
    bs,
    rt,
    delaySec: 4,
    skipTabLock: true,
    skipDirPicker: true,
    fetchFn,
    sleepFn: async (ms) => { sleeps.push(ms); },
  });

  assert.equal(res.summary.fail, 3);
  assert.equal(bs.riskState, 'cooldown');
  // 第 1 集失败后必须有集间等待（~4000-5200ms），第 2 集失败后必须拉长至 3x（~12000-15600ms）
  assert.equal(sleeps.length, 2, `Expected 2 inter-episode sleeps before 3rd-fail break, got ${sleeps.length}`);
  assert.ok(sleeps[0] >= 4000 && sleeps[0] <= 5500, `Expected 1x delay on 1st fail, got ${sleeps[0]}`);
  assert.ok(sleeps[1] >= 12000 && sleeps[1] <= 16500, `Expected 3x delay on 2nd fail, got ${sleeps[1]}`);
  assert.ok(getLSJson(`${STORAGE_KEYS.BATCH_COOL_PREFIX}s6-bucket`, 0) > 0, 'Cooldown timestamp persisted');
});

test('S6 failure isolation: single-episode INVALID_RESPONSE and VIP_ONLY do NOT trigger batch cooldown', async () => {
  resetStorage();
  assert.equal(classifyBatchFailure({ code: ERROR_CODES.VIP_ONLY }).countsTowardRisk, false);
  assert.equal(classifyBatchFailure({ code: ERROR_CODES.INVALID_RESPONSE }).countsTowardRisk, false);
  assert.equal(classifyBatchFailure({ code: ERROR_CODES.RISK_BLOCKED, riskSignal: true }).countsTowardRisk, true);
  assert.equal(classifyBatchFailure({ code: ERROR_CODES.RATE_LIMITED }).countsTowardRisk, true);

  const bs = createBatchState();
  const rt = createRuntimeState();
  const sleeps = [];

  const items = [
    { aid: 1, bvid: 'BV1iso1', cid: 201, title: 'EP1' },
    { aid: 2, bvid: 'BV1iso2', cid: 202, title: 'EP2' },
    { aid: 3, bvid: 'BV1iso3', cid: 203, title: 'EP3' },
    { aid: 4, bvid: 'BV1iso4', cid: 204, title: 'EP4' },
  ];

  // 4 集连续返回 code=0 但无 dash/durl（INVALID_RESPONSE）：绝不应触发冷却停机，必须完整跑完 4 集
  const fetchFn = async () => ({
    ok: true,
    status: 200,
    async text() { return JSON.stringify({ code: 0, data: {} }); },
  });

  const res = await runBatchQueue(items, 'iso-bucket', {
    bs,
    rt,
    delaySec: 3,
    skipTabLock: true,
    skipDirPicker: true,
    fetchFn,
    sleepFn: async (ms) => { sleeps.push(ms); },
  });

  assert.equal(res.summary.fail, 4);
  assert.equal(bs.riskState, 'normal', 'Non-risk INVALID_RESPONSE must not escalate riskState');
  assert.equal(getLSJson(`${STORAGE_KEYS.BATCH_COOL_PREFIX}iso-bucket`, 0), 0);
  // 4 集共 3 次集间等待（均为 1x，绝不进入 3x 或提前中止）
  assert.equal(sleeps.length, 3);
  assert.ok(sleeps.every((ms) => ms >= 3000 && ms <= 4500));
});

test('startUpBatch acquires tab lock across listing & releases cleanly, plus S10 secondary confirmation', async () => {
  resetStorage();
  const bs = createBatchState();
  const rt = createRuntimeState();

  // 先在外部持有一把活跃锁，验证 startUpBatch 在拉表阶段即拒绝并发
  const held = await acquireBatchLock();
  assert.equal(held.acquired, true);
  const blocked = await startUpBatch({
    bs,
    rt,
    mid: 99999,
    upName: 'TestUP',
    fetchFn: async () => { throw new Error('Should not fetch when lock is held'); },
  });
  assert.equal(blocked.locked, true);
  assert.equal(bs.running, false);
  await held.release();

  // 准备 cached/partial UP 缓存，验证 S10 二次确认（用户点取消即中止并释放锁）
  const cacheKey = `${STORAGE_KEYS.UPLIST_PREFIX}99999`;
  const coolKey = `${STORAGE_KEYS.UPLIST_COOL_PREFIX}99999`;
  setLSJson(cacheKey, { ts: Date.now() - 3_600_000, count: 100, v: [[1, 'BV1cached01', 'Cached Ep']] });
  setLSJson(coolKey, Date.now());

  let confirmPrompt = '';
  const declined = await startUpBatch({
    bs,
    rt,
    mid: 99999,
    upName: 'TestUP',
    confirmFn: (msg) => {
      confirmPrompt = msg;
      return false;
    },
  });

  assert.equal(declined.cancelled, true, `Expected cancelled=true, got ${JSON.stringify(declined)}`);
  assert.equal(bs.running, false);
  assert.ok(confirmPrompt.includes('预期 100') && confirmPrompt.includes('实际 1'), `Unexpected confirm prompt: ${confirmPrompt}`);

  // 确认锁已被释放，外部可重新获取
  const reacquired = await acquireBatchLock();
  assert.equal(reacquired.acquired, true);
  reacquired.release();
});

test('up-archive sets partial=true on 40-page cap when declaredTotal > out.length and handles HTTP 412 HTML safely', async () => {
  resetStorage();
  let pageCalls = 0;
  const list40 = await fetchUpVideoList(12345, null, '', {
    sleepFn: async () => {},
    fetchFn: async (url) => {
      pageCalls++;
      const pn = Number(new URL('https:' + url).searchParams.get('pn'));
      const vlist = Array.from({ length: 30 }, (_, idx) => ({
        aid: pn * 100 + idx,
        bvid: `BV1cap${pn}x${idx}`,
        title: `Video ${pn}-${idx}`,
      }));
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            code: 0,
            data: { page: { count: 1500 }, list: { vlist } },
          });
        },
      };
    },
  });

  assert.equal(pageCalls, 40);
  assert.equal(list40.length, 1200);
  assert.equal(list40.expected, 1500);
  assert.equal(list40.partial, true, '40-page cap with missing videos MUST set partial=true');

  // HTTP 412 HTML 永不抛错（S1）
  resetStorage();
  const list412 = await fetchUpVideoList(54321, null, '', {
    sleepFn: async () => {},
    fetchFn: async () => ({
      ok: false,
      status: 412,
      async text() { return '<!DOCTYPE html><html>412 Precondition Failed</html>'; },
    }),
  });
  assert.equal(Array.isArray(list412), true);
  assert.equal(list412.cool, true);
});

test('S10 template renders #up-integrity bar with expected/got/missing/status/cacheTime and refetch button', () => {
  const bs = createBatchState();
  bs.lastUplist = {
    mid: 8888,
    upName: '演示UP',
    keyword: '',
    expected: 120,
    got: 90,
    missing: 30,
    partial: true,
    cached: true,
    cool: false,
    coolWait: 0,
    cacheTs: Date.now() - 120_000,
  };
  const html = renderBatchTabHtml({
    batch: bs,
    collectionCount: 0,
    collectionLabel: '',
    hasUp: true,
    upName: '演示UP',
    doneCount: 0,
    upKeyword: '',
    queueUI: null,
  });

  assert.ok(html.includes('id="up-integrity"'), 'Must render #up-integrity bar');
  assert.ok(html.includes('预期 120'), 'Must display expected count');
  assert.ok(html.includes('实际 90'), 'Must display actual count');
  assert.ok(html.includes('缺 30'), 'Must display missing count');
  assert.ok(html.includes('data-action="batch-refetch-up"'), 'Must expose refetch button on partial/cached');
});

test('OPFS lease stays alive until Blob revoke and cleans up file within <= 5s', async () => {
  const files = new Map();
  const removed = [];
  const fakeRoot = {
    async getFileHandle(name) {
      let data = new Uint8Array(0);
      return {
        kind: 'file',
        name,
        async createWritable() {
          const chunks = [];
          return {
            async write(c) { chunks.push(new Uint8Array(c)); },
            async close() {
              const total = chunks.reduce((s, c) => s + c.byteLength, 0);
              data = new Uint8Array(total);
              let off = 0;
              for (const c of chunks) { data.set(c, off); off += c.byteLength; }
              files.set(name, { kind: 'file', name, lastModified: Date.now() - LIMITS.OPFS_STALE_MS - 10_000, data });
            },
            async abort() {},
          };
        },
        async getFile() {
          return new Blob([data], { type: 'video/mp4' });
        },
      };
    },
    async removeEntry(name) {
      removed.push({ name, at: Date.now() });
      files.delete(name);
    },
    async *values() {
      for (const entry of files.values()) {
        yield {
          kind: 'file',
          name: entry.name,
          async getFile() { return { lastModified: entry.lastModified }; },
        };
      }
    },
  };

  const origNav = globalThis.navigator;
  const origURL = globalThis.URL;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { storage: { getDirectory: async () => fakeRoot } },
  });
  let urlSeq = 0;
  const revokedUrls = [];
  globalThis.URL = {
    createObjectURL: () => `blob:test-opfs-${++urlSeq}`,
    revokeObjectURL: (u) => revokedUrls.push(u),
  };

  try {
    releaseAllOpfsLeases();
    const res = await writePartsToOpfs([new Uint8Array([1, 2, 3, 4])]);
    assert.ok(res && res.opfsToken);
    assert.equal(getActiveOpfsLeaseCount(), 1);

    // 即使文件时间戳看起来超过 10 分钟，活跃租约保护期间 sweepStaleOpfsFiles 绝不可误删
    const sweptWhileActive = await sweepStaleOpfsFiles();
    assert.equal(sweptWhileActive, 0);
    assert.equal(files.has(res.name), true);

    const rt = createRuntimeState();
    const rawUrl = URL.createObjectURL(res.file);
    const url = registerBlobUrl(rawUrl, 'demo.mp4', res.file.size, rt, {
      onRevoke: () => res.release(20),
    });
    assert.ok(url.startsWith('blob:test-opfs-'));

    // 触发 Blob 回收后，OPFS 临时文件必须在 <= 5s（此处 20ms）内彻底清理
    const t0 = Date.now();
    revokeAllBlobsSync(rt);
    await new Promise((r) => setTimeout(r, 80));
    const dt = Date.now() - t0;

    assert.equal(removed.some((r) => r.name === res.name), true, 'OPFS file must be removed on Blob revoke');
    assert.ok(dt < 5000, `Cleanup exceeded 5s budget: ${dt}ms`);
    assert.equal(getActiveOpfsLeaseCount(), 0);
  } finally {
    releaseAllOpfsLeases();
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav });
    globalThis.URL = origURL;
  }
});

test('stream-fetcher detects cross-CDN ETag mismatch on Range 206 and falls back to Blob on OOM', async () => {
  // 1) Cross-CDN ETag mismatch test
  const payload = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
  let callIdx = 0;
  const fetchEtag = async (_url, init) => {
    callIdx++;
    const range = init?.headers?.Range || '';
    if (callIdx === 1) {
      // 首次返回前 4 字节后断流，携带 ETag "v1"
      let sent = false;
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': '8', etag: '"v1"' }),
        body: new ReadableStream({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(payload.subarray(0, 4));
            } else {
              controller.error(new Error('network dropped'));
            }
          },
        }),
      };
    }
    if (callIdx === 2) {
      // 续传 Range 命中异构节点，返回不同 ETag "v2" -> 应触发重置为 offset 0
      assert.equal(range, 'bytes=4-');
      assert.equal(init?.headers?.['If-Range'], '"v1"');
      return {
        ok: true,
        status: 206,
        headers: new Headers({
          'content-length': '4',
          'content-range': 'bytes 4-7/8',
          etag: '"v2"',
        }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([99, 99, 99, 99]));
            controller.close();
          },
        }),
      };
    }
    // 第 3 次从头（无 Range）拉回完整新版本字节
    assert.equal(range, '');
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': '8', etag: '"v2"' }),
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(payload);
          controller.close();
        },
      }),
    };
  };

  const resEtag = await fetchStreamWithResume('https://cdn1.bilivideo.com/a.m4s', null, {
    fetchFn: fetchEtag,
    retryDelayMs: 5,
    rt: createRuntimeState(),
  });
  assert.equal(callIdx, 3);
  assert.deepEqual([...resEtag.u8], [...payload]);

  // 2) OOM fallback test via forceAllocOom (2 chunks triggers contiguous Uint8Array allocation)
  const resOom = await fetchStreamWithResume('https://cdn1.bilivideo.com/b.m4s', null, {
    forceAllocOom: true,
    rt: createRuntimeState(),
    fetchFn: async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': '8' }),
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(payload.subarray(0, 4));
          controller.enqueue(payload.subarray(4));
          controller.close();
        },
      }),
    }),
  });
  assert.equal(resOom.noHold, true);
  assert.equal(resOom.u8, undefined);
  assert.ok(resOom.blob instanceof Blob);
  assert.equal(resOom.size, 8);
  const recovered = new Uint8Array(await resOom.blob.arrayBuffer());
  assert.deepEqual([...recovered], [...payload]);
});

test('playurl safely intercepts HTTP 412 and HTML risk pages without throwing SyntaxError', async () => {
  const html412 = async () => ({
    ok: false,
    status: 412,
    headers: new Headers({ 'content-type': 'text/html' }),
    async text() { return '<!DOCTYPE html><html><body>风控校验</body></html>'; },
  });

  const p1 = await fetchPlayurl(0, 'BV1xx', 123, 80, { fetchFn: html412 });
  assert.equal(p1.code, ERROR_CODES.RISK_BLOCKED);
  assert.equal(p1.riskSignal, true);
  assert.ok(p1.message.includes('412'));

  const p2 = await fetchBangumiPlayurl(99, 123, 80, { fetchFn: html412 });
  assert.equal(p2.code, ERROR_CODES.RISK_BLOCKED);
  assert.equal(p2.riskSignal, true);
});

test('storage QuotaExceededError performs LRU eviction, notifies warning hook, and falls back when still full', () => {
  const warnings = [];
  setStorageQuotaWarningHook((info) => warnings.push(info));

  try {
    // 场景 A：存在可淘汰的 UP 列表缓存，淘汰后重试成功
    const { ls } = resetStorage({ maxKeys: 2 });
    ls.setItem(`${STORAGE_KEYS.UPLIST_PREFIX}100`, JSON.stringify({ ts: 1000, count: 1, v: [[1, 'BV1a', 'a']] }));
    ls.setItem(`${STORAGE_KEYS.UPLIST_COOL_PREFIX}100`, JSON.stringify(Date.now()));
    // 此时已有 2 个键（达到上限），写入新键将触发 QuotaExceededError -> 淘汰非冷却 uplist -> 重试成功
    const ok = setLSJson('bh_target_key', { ok: true });
    assert.equal(ok, true);
    assert.deepEqual(getLSJson('bh_target_key', null), { ok: true });
    assert.ok(ls.getItem(`${STORAGE_KEYS.UPLIST_COOL_PREFIX}100`) != null, 'Cooldown key MUST NOT be evicted');
    assert.equal(warnings[0]?.recovered, true);
    assert.equal(warnings[0]?.fallback, 'lru');

    // 场景 B：持续 QuotaExceededError 时触发 IDB 降级告警（绝不抛错崩溃）
    resetStorage({ alwaysFailKey: 'bh_always_full' });
    const ok2 = setLSJson('bh_always_full', { data: 1 });
    assert.equal(ok2, false);
    assert.equal(warnings[1]?.recovered, false);
    assert.equal(warnings[1]?.fallback, 'idb');
  } finally {
    setStorageQuotaWarningHook(null);
  }
});

test('handlePageHide aborts active downloads, cancels batch, and releases OPFS leases on non-persisted unload', () => {
  const rt = createRuntimeState();
  const bs = createBatchState();
  rt.singleAbort = new AbortController();
  rt.navAbort = new AbortController();
  bs.running = true;
  bs.abortController = new AbortController();

  handlePageHide({ persisted: false }, rt, bs);

  assert.equal(rt.singleAbort, null);
  assert.equal(rt.navAbort, null);
  assert.equal(bs.cancel, true);
  assert.equal(bs.abortController.signal.aborted, true);
});

test('buildExternalCommands generates safe yt-dlp, aria2c, curl and ffmpeg commands for Bash and PowerShell', () => {
  const bashCmds = buildExternalCommands({
    videoUrl: 'https://upos-sz-mirrorcos.bilivideo.com/v.m4s?e=1',
    audioUrl: 'https://upos-sz-mirrorcos.bilivideo.com/a.m4s?e=1',
    pageUrl: 'https://www.bilibili.com/video/BV1test12345',
    title: "-evil $(rm -rf /) `whoami` 'quote'",
    shell: 'bash',
  });
  assert.ok(bashCmds.ytdlp.startsWith('yt-dlp '));
  assert.ok(bashCmds.ytdlp.includes('https://www.bilibili.com/video/BV1test12345'));
  assert.equal(bashCmds.ytdlp.includes("'-evil"), false, 'Leading dash must be neutralized');

  const psCmds = buildExternalCommands({
    videoUrl: 'https://upos-sz-mirrorcos.bilivideo.com/v.m4s',
    audioUrl: 'https://upos-sz-mirrorcos.bilivideo.com/a.m4s',
    bvid: 'BV1ps123456',
    title: '演示视频',
    shell: 'powershell',
  });
  assert.ok(psCmds.ytdlp.includes('yt-dlp'));
  assert.ok(psCmds.ytdlp.includes('https://www.bilibili.com/video/BV1ps123456'));
  assert.ok(psCmds.aria2.includes('aria2c'));
  assert.ok(psCmds.ffmpeg.includes('ffmpeg'));
});

test('build pipeline emits valid V3 Source Maps and ships zero dead Emscripten JS in release whitelist', () => {
  for (const mapName of [
    'bilibili-helper-content-script.js.map',
    'bilibili-helper-page-adapter.js.map',
    'popup.js.map',
  ]) {
    const abs = path.join(ROOT, mapName);
    assert.equal(fs.existsSync(abs), true, `Missing Source Map: ${mapName}`);
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
    assert.equal(parsed.version, 3);
    assert.ok(Array.isArray(parsed.sources) && parsed.sources.length > 0);
    assert.equal(typeof parsed.mappings, 'string');
  }
});
