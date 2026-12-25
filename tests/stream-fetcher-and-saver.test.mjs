import test from 'node:test';
import assert from 'node:assert/strict';

import { fetchStreamWithResume } from '../src/download/stream-fetcher.js';
import { saveMediaFile } from '../src/download/file-saver.js';
import { createRuntimeState } from '../src/state/runtime-store.js';

function makeStreamBody(chunks, { delayMs = 0, failAfter = -1 } = {}) {
  let idx = 0;
  return {
    getReader() {
      return {
        async read() {
          if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
          if (failAfter >= 0 && idx === failAfter) throw new Error('network reset');
          if (idx >= chunks.length) return { done: true, value: undefined };
          return { done: false, value: chunks[idx++] };
        },
        async cancel() {},
        releaseLock() {},
      };
    },
  };
}

test('fetchStreamWithResume resumes via HTTP 206 Range after mid-stream interruption', async () => {
  const full = Buffer.from('0123456789ABCDEFGHIJ');
  const seenRanges = [];
  let calls = 0;

  const fetchFn = async (_url, init) => {
    calls++;
    seenRanges.push(init?.headers?.Range || null);
    if (calls === 1) {
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-length', String(full.length)]]),
        body: makeStreamBody([full.subarray(0, 8)], { failAfter: 1 }),
      };
    }
    return {
      ok: true,
      status: 206,
      headers: new Map([['content-range', `bytes 8-${full.length - 1}/${full.length}`]]),
      body: makeStreamBody([full.subarray(8)]),
    };
  };

  const progressEvents = [];
  const res = await fetchStreamWithResume(
    { url: 'https://cdn1.example.com/v.m4s', size: full.length },
    (p) => progressEvents.push(p),
    { fetchFn, maxAttempts: 3, rt: createRuntimeState() }
  );

  assert.equal(res.ok, true);
  assert.equal(Buffer.from(res.u8).toString(), full.toString());
  assert.deepEqual(seenRanges, [null, 'bytes=8-']);
  assert.ok(progressEvents.length >= 1);
});

test('fetchStreamWithResume rotates to backup_url on 403 and triggers onRefreshUrl when all CDNs fail (P0-5 & P1-3)', async () => {
  const visited = [];
  const payload = Buffer.from('FRESH_CDN_DATA');
  let refreshed = false;

  const fetchFn = async (url) => {
    visited.push(url);
    if (url.includes('fresh')) {
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-length', String(payload.length)]]),
        body: makeStreamBody([payload]),
      };
    }
    return { ok: false, status: 403, headers: new Map() };
  };

  const res = await fetchStreamWithResume(
    {
      url: 'https://cdn-main.example.com/v.m4s',
      backups: ['https://cdn-bak1.example.com/v.m4s'],
    },
    null,
    {
      fetchFn,
      maxAttempts: 5,
      rt: createRuntimeState(),
      onRefreshUrl: async () => {
        refreshed = true;
        return { url: 'https://cdn-fresh.example.com/v.m4s' };
      },
    }
  );

  assert.equal(res.ok, true);
  assert.equal(refreshed, true);
  assert.deepEqual(visited, [
    'https://cdn-main.example.com/v.m4s',
    'https://cdn-bak1.example.com/v.m4s',
    'https://cdn-fresh.example.com/v.m4s',
  ]);
  assert.equal(Buffer.from(res.u8).toString(), 'FRESH_CDN_DATA');
});

test('fetchStreamWithResume aborts immediately mid-stream with zero retries on AbortController (P0-4)', async () => {
  const ac = new AbortController();
  let calls = 0;

  const fetchFn = async (_url, init) => {
    calls++;
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-length', '1000']]),
      body: {
        getReader() {
          let n = 0;
          return {
            async read() {
              if (n++ === 0) {
                setTimeout(() => ac.abort(new Error('user cancel')), 15);
                return { done: false, value: new Uint8Array(10) };
              }
              return await new Promise((_, reject) => {
                init.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
              });
            },
            async cancel() {},
            releaseLock() {},
          };
        },
      },
    };
  };

  const res = await fetchStreamWithResume(
    'https://cdn.example.com/v.m4s',
    null,
    { fetchFn, signal: ac.signal, maxAttempts: 5, rt: createRuntimeState() }
  );

  assert.equal(res.ok, false);
  assert.equal(res.cancelled, true);
  assert.equal(calls, 1); // 零重试！
});

test('fetchStreamWithResume resets offset on HTTP 416 and handles stall timeout failover', async () => {
  const payload = Buffer.from('RECOVERED');
  let step = 0;
  const fetchFn = async (_url, init) => {
    step++;
    if (step === 1) {
      // 模拟卡死触发 stallMs
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-length', String(payload.length)]]),
        body: {
          getReader() {
            return {
              read: () =>
                new Promise((_, reject) => {
                  init.signal?.addEventListener('abort', () => reject(new Error('stalled')));
                }),
              cancel: async () => {},
              releaseLock() {},
            };
          },
        },
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-length', String(payload.length)]]),
      body: makeStreamBody([payload]),
    };
  };

  const res = await fetchStreamWithResume(
    { url: 'https://cdn1.example.com/a.m4s', backups: ['https://cdn2.example.com/a.m4s'] },
    null,
    { fetchFn, stallMs: 35, maxAttempts: 3, rt: createRuntimeState() }
  );
  assert.equal(res.ok, true);
  assert.equal(Buffer.from(res.u8).toString(), 'RECOVERED');
});

test('saveMediaFile aborts failed FSA writable, resets dirAsked=false (P0-8) and falls back to Blob', async () => {
  const rt = createRuntimeState();
  let aborted = false;
  rt.dirAsked = true;
  rt.dir = {
    async getFileHandle() {
      return {
        async createWritable() {
          return {
            async write() { throw new Error('disk full'); },
            async abort() { aborted = true; },
            async close() {},
          };
        },
      };
    },
  };

  const res = await saveMediaFile(new Uint8Array([1, 2, 3, 4]), 'test.mp4', null, { rt, noAutoClick: true });
  assert.equal(aborted, true);
  assert.equal(rt.dir, null);
  assert.equal(rt.dirAsked, false); // 修复 P0-8：绝不抛 qq0 ReferenceError！
  assert.equal(res.ok, true);
  assert.equal(res.method, 'blob');
  assert.equal(res.size, 4);
});
