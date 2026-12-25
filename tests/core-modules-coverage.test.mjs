import test from 'node:test';
import assert from 'node:assert/strict';

import { downloadSingleStream, mergeAndSaveEpisode } from '../src/download/single-runner.js';
import { ensureSaveDirectory, saveMediaFile, writePartsToDirectory } from '../src/download/file-saver.js';
import { expandCollection, parseEpisodeRange } from '../src/download/collection.js';
import { runBatchQueue, startCollectionBatch, startUpBatch } from '../src/download/batch-runner.js';
import { FFmpegClient, loadFfmpeg, mergeWithFfmpeg, revokeFfmpegCoreUrls, terminateFfmpeg } from '../src/media/ffmpeg-client.js';
import { getHeapStats, hasHeadroomFor, isHeapTight, shouldUseNoHold } from '../src/media/memory-guard.js';
import { fetchVideoPages } from '../src/api/pagelist.js';
import {
  extractBangumiEpisodes,
  extractCoverUrls,
  fetchPageInitialState,
  installBangumiXhrInterceptor,
  readPlayerQuality,
  waitForSelector,
} from '../src/api/page-data.js';
import {
  getBatchDelay,
  getBatchQn,
  getFilenameTemplate,
  getPrefAudio,
  getPrefCodec,
  getTheme,
  isAdvancedMode,
  isMergeEnabled,
  isPanelHidden,
  onPrefsChange,
  readAllPrefs,
  writePrefs,
} from '../src/state/preferences.js';
import { acquireBatchLock } from '../src/persistence/tab-lock.js';
import {
  getLS,
  getLSJson,
  getSS,
  getSSJson,
  idbRead,
  idbWrite,
  listLSKeys,
  removeLS,
  removeSS,
  setLS,
  setLSJson,
  setSS,
  setSSJson,
  setStorageQuotaWarningHook,
  sweepLegacyCookies,
} from '../src/shared/storage.js';
import { handlePageHide } from '../src/entries/lifecycle.js';
import { STORAGE_KEYS } from '../src/shared/constants.js';
import { createRuntimeState as createRuntime } from '../src/state/runtime-store.js';
import { createBatchState } from '../src/state/batch-store.js';
import { installMiniDomEnv } from './helpers/mini-dom.mjs';

function makeBox(type, body) {
  const b = body instanceof Uint8Array ? body : new Uint8Array(body);
  const out = new Uint8Array(8 + b.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(b, 8);
  return out;
}

function concatBytes(...arrs) {
  const total = arrs.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrs) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function makeMiniMp4(trackId, payloadBytes) {
  const ftyp = makeBox('ftyp', [0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d]);
  const mvhd = makeBox('mvhd', new Uint8Array(100));
  const tkhd = makeBox('tkhd', (() => {
    const u = new Uint8Array(84);
    new DataView(u.buffer).setUint32(12, trackId);
    return u;
  })());
  const stco = makeBox('stco', (() => {
    const u = new Uint8Array(12);
    const dv = new DataView(u.buffer);
    dv.setUint32(4, 1);
    dv.setUint32(8, 0); // patched below
    return u;
  })());
  const stbl = makeBox('stbl', stco);
  const minf = makeBox('minf', stbl);
  const mdia = makeBox('mdia', minf);
  const trak = makeBox('trak', concatBytes(tkhd, mdia));
  const moov = makeBox('moov', concatBytes(mvhd, trak));
  const mdat = makeBox('mdat', payloadBytes);
  const full = concatBytes(ftyp, moov, mdat);
  // 修补 stco 中的 chunk offset 指向 mdat 数据起始位置
  const mdatDataOff = ftyp.length + moov.length + 8;
  for (let i = 0; i < full.length - 12; i++) {
    if (full[i] === 0x73 && full[i + 1] === 0x74 && full[i + 2] === 0x63 && full[i + 3] === 0x6f) {
      new DataView(full.buffer).setUint32(i + 12, mdatDataOff);
      break;
    }
  }
  return full;
}

function createFakeDir(failOnWrite = false) {
  const files = new Map();
  let abortedCount = 0;
  return {
    files,
    get abortedCount() { return abortedCount; },
    async getFileHandle(name) {
      return {
        async createWritable() {
          const chunks = [];
          return {
            async write(d) {
              if (failOnWrite) throw new Error('disk write failed');
              chunks.push(d);
            },
            async close() { files.set(name, chunks); },
            async abort() { abortedCount++; },
          };
        },
      };
    },
  };
}

// ---------- 1. src/media/memory-guard.js ----------
test('memory-guard.js: getHeapStats, isHeapTight, hasHeadroomFor & shouldUseNoHold', () => {
  assert.equal(getHeapStats({}), null);
  assert.equal(getHeapStats({ memory: { jsHeapSizeLimit: 0 } }), null);
  const tightPerf = { memory: { usedJSHeapSize: 800, jsHeapSizeLimit: 1000 } };
  const loosePerf = { memory: { usedJSHeapSize: 100, jsHeapSizeLimit: 1000 } };

  const stats = getHeapStats(tightPerf);
  assert.equal(stats.ratio, 0.8);
  assert.equal(isHeapTight(0.65, tightPerf), true);
  assert.equal(isHeapTight(0.65, loosePerf), false);
  assert.equal(isHeapTight(0.65, {}), false);

  assert.equal(hasHeadroomFor(100, 1.25, createRuntime(), loosePerf), true);
  assert.equal(hasHeadroomFor(100, 1.25, createRuntime(), tightPerf), false);
  assert.equal(hasHeadroomFor(100, 1.25, { mergeMax: 500 }, {}), true);
  assert.equal(hasHeadroomFor(1000, 1.25, { mergeMax: 500 }, {}), false);

  assert.equal(shouldUseNoHold(100, 0, createRuntime(), tightPerf), true);
  assert.equal(shouldUseNoHold(10, 20, { mergeHold: 100 }, {}), false);
  assert.equal(shouldUseNoHold(150, 0, { mergeHold: 100 }, {}), true);
});

// ---------- 2. src/download/file-saver.js ----------
test('file-saver.js: ensureSaveDirectory, writePartsToDirectory & saveMediaFile (FSA + Blob + error recovery)', async () => {
  const env = installMiniDomEnv();
  try {
    const rt = createRuntime();
    // 不支持 showDirectoryPicker
    assert.equal(await ensureSaveDirectory(rt), null);

    // AbortError 保留 dirAsked=true
    env.win.showDirectoryPicker = async () => { const e = new Error('cancel'); e.name = 'AbortError'; throw e; };
    assert.equal(await ensureSaveDirectory(rt), null);
    assert.equal(rt.dirAsked, true);

    // 非 AbortError 复位 dirAsked=false，允许再次选择成功
    rt.dirAsked = false;
    env.win.showDirectoryPicker = async () => { throw new Error('perm'); };
    assert.equal(await ensureSaveDirectory(rt), null);
    assert.equal(rt.dirAsked, false);

    const fakeDir = createFakeDir(false);
    env.win.showDirectoryPicker = async () => fakeDir;
    assert.equal(await ensureSaveDirectory(rt), fakeDir);
    assert.equal(await ensureSaveDirectory(rt), fakeDir);

    // writePartsToDirectory 成功 + consumeParts + onVideoReleased
    const parts = [new Uint8Array([1, 2]), new Uint8Array([3, 4])];
    let released = false;
    const wp = await writePartsToDirectory(fakeDir, 'out.mp4', parts, {
      vCut: 1,
      consumeParts: true,
      onProgress: () => {},
      onVideoReleased: () => { released = true; },
      rt,
    });
    assert.equal(wp.ok, true);
    assert.equal(released, true);
    assert.equal(parts[0], null);

    // writePartsToDirectory 失败时 abort 并复位 rt.dir / rt.dirAsked
    const badDir = createFakeDir(true);
    rt.dir = badDir;
    rt.dirAsked = true;
    await assert.rejects(() => writePartsToDirectory(badDir, 'bad.mp4', [new Uint8Array([1])], { rt }));
    assert.equal(rt.dir, null);
    assert.equal(rt.dirAsked, false);
    assert.equal(badDir.abortedCount, 1);

    // saveMediaFile FSA 成功 -> FSA 失败自动回退 Blob -> DOM container
    rt.dir = fakeDir;
    const savedFsa = await saveMediaFile(new Uint8Array([9, 9]), 'fsa.mp4', null, { rt });
    assert.equal(savedFsa.method, 'fsa');

    rt.dir = badDir;
    const hostBox = env.doc.createElement('div');
    const savedBlob = await saveMediaFile(new Uint8Array([9, 9]), 'fallback.mp4', hostBox, { rt });
    assert.equal(savedBlob.method, 'blob');
    assert.equal(rt.dir, null);
    assert.equal(hostBox.children.length, 1);

    // 无 container 时挂 body 自动 click 后移除
    const savedBody = await saveMediaFile(new Blob([new Uint8Array([7])]), 'body.mp4', null, { rt, forceBlob: true });
    assert.equal(savedBody.method, 'blob');
  } finally {
    env.restore();
  }
});

// ---------- 3. src/download/single-runner.js ----------
test('single-runner.js: downloadSingleStream & mergeAndSaveEpisode (merged, pre-split, durl, >2 err, fallback split)', async () => {
  const env = installMiniDomEnv();
  try {
    const rt = createRuntime();
    rt.splitGap = 0;
    const vBytes = makeMiniMp4(1, new Uint8Array([1, 2, 3, 4]));
    const aBytes = makeMiniMp4(2, new Uint8Array([5, 6, 7, 8]));
    const fetchFn = async (url) => {
      const s = String(url);
      const data = s.includes('audio') ? aBytes : vBytes;
      return new Response(data, { status: 200, headers: { 'content-length': String(data.length) } });
    };

    // 空流与 >2 段错误
    assert.equal((await mergeAndSaveEpisode([], 'empty', { rt })).ok, false);
    assert.equal((await mergeAndSaveEpisode([{ url: 'https://a' }, { url: 'https://b' }, { url: 'https://c' }], 'three', { rt })).ok, false);

    // 单段 durl 快路径
    const durlRes = await mergeAndSaveEpisode([{ url: 'https://v.test/1.mp4', size: vBytes.length }], 'single_durl', {
      rt,
      fetchFn,
      meta: { bvid: 'BV1s', cid: 1, title: 'D' },
    });
    assert.equal(durlRes.ok, true);
    assert.equal(durlRes.mode, 'durl');

    // 正常纯 JS MP4 无损合流（带 udta 元数据 + FSA 直写）
    const dir = createFakeDir(false);
    rt.dir = dir;
    const mergedRes = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/video.m4s', size: vBytes.length }, { url: 'https://a.test/audio.m4s', size: aBytes.length }],
      'merged_ep',
      { rt, fetchFn, meta: { bvid: 'BV1m', cid: 2, title: 'Merged', up: 'UP1', qn: '1080P', codec: 'AVC' } }
    );
    assert.equal(mergedRes.ok, true);
    assert.equal(mergedRes.mode, 'merged');
    assert.ok(dir.files.has('merged_ep.mp4'));

    // 关闭合并 pre-split 路径
    rt.dir = null;
    const splitPre = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/video.m4s', size: vBytes.length }, { url: 'https://a.test/audio.m4s', size: aBytes.length }],
      'split_ep',
      { rt, fetchFn, mergeEnabled: false, splitGap: 0, meta: { bvid: 'BV1sp', cid: 3, title: 'Split' } }
    );
    assert.equal(splitPre.ok, true);
    assert.equal(splitPre.mode, 'split');

    // 无效 MP4 触发纯 JS 合流失败 -> 自动安全保底分开保存
    const invalidFetch = async () => new Response(new Uint8Array([0, 1, 2, 3, 4]), { status: 200, headers: { 'content-length': '5' } });
    const fallbackSplit = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/bad.m4s', size: 5 }, { url: 'https://a.test/bad.m4s', size: 5 }],
      'bad_mp4',
      { rt, fetchFn: invalidFetch, mergeEnabled: true, splitGap: 0, meta: { bvid: 'BV1fb', cid: 4, title: 'FB' } }
    );
    assert.equal(fallbackSplit.ok, true);
    assert.equal(fallbackSplit.mode, 'split');

    // downloadSingleStream 取消与错误分支
    const ac = new AbortController();
    ac.abort();
    const cancelledRes = await downloadSingleStream({ url: 'https://v.test/c.mp4' }, 'c', { rt, signal: ac.signal, fetchFn });
    assert.equal(cancelledRes.cancelled, true);
  } finally {
    env.restore();
  }
});

// ---------- 4. src/download/collection.js ----------
test('collection.js: expandCollection (bangumi, ugc_season priority S11, multi-P) & parseEpisodeRange', () => {
  assert.deepEqual(expandCollection(null), []);

  // 番剧优先
  const bg = expandCollection({ mediaInfo: { title: '番', season_id: 1 }, epList: [{ id: 10, cid: 11, title: '1' }] });
  assert.equal(bg.isBangumi, true);
  assert.equal(bg.length, 1);

  // 合集按 S11 优先级展开：vd.pages > ep.pages > availableVideoList > single cid chk:1
  const col = expandCollection({
    videoData: {
      bvid: 'BV1a',
      aid: 1,
      title: 'A',
      pages: [{ cid: 101, page: 1, part: 'P1' }, { cid: 102, page: 2, part: 'P2' }],
      ugc_season: {
        id: 77,
        title: '测试合集',
        sections: [
          {
            episodes: [
              { bvid: 'BV1a', aid: 1, title: 'A' },
              { bvid: 'BV1b', aid: 2, title: 'B', pages: [{ cid: 201, page: 1, part: 'X' }, { cid: 202, page: 2, part: 'Y' }] },
              { bvid: 'BV1c', aid: 3, title: 'C' },
              { bvid: 'BV1d', aid: 4, cid: 401, title: 'D' },
            ],
          },
        ],
      },
    },
    availableVideoList: [{ bvid: 'BV1c', list: [{ cid: 301, page: 1, part: 'C1' }, { cid: 302, page: 2, part: 'C2' }] }],
  });
  assert.equal(col.length, 7);
  assert.equal(col.bucketKey, '77');
  assert.equal(col.find((x) => x.bvid === 'BV1d').chk, 1);

  // 无合集时回退多P
  const mp = expandCollection({
    videoData: { bvid: 'BV1mp', aid: 9, title: 'MP', pages: [{ cid: 1, page: 1, part: 'a' }, { cid: 2, page: 2, part: 'b' }] },
  });
  assert.equal(mp.length, 2);
  assert.equal(mp.bucketKey, 'mp-BV1mp');

  // 范围表达式
  assert.deepEqual([...parseEpisodeRange('1-3, 5，7..6, 99, bad', 10)].sort((a, b) => a - b), [0, 1, 2, 4, 5, 6]);
  assert.equal(parseEpisodeRange('', 10).size, 0);
});

// ---------- 5. src/media/ffmpeg-client.js ----------
test('ffmpeg-client.js: FFmpegClient worker protocol, error/onerror/onmessageerror & mergeWithFfmpeg OOM retry', async () => {
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  const env = installMiniDomEnv();
  try {
    let workerBehavior = 'ok';
    let execCount = 0;

    class FakeWorker {
      constructor(url) {
        this.url = url;
        this.terminated = false;
      }
      postMessage(msg) {
        queueMicrotask(() => {
          if (this.terminated) return;
          if (msg.type === 'LOAD') {
            if (workerBehavior === 'load_fail') {
              this.onmessage?.({ data: { id: msg.id, type: 'ERROR', data: 'load failed' } });
              return;
            }
            this.onmessage?.({ data: { type: 'LOG', data: { message: 'loaded' } } });
            this.onmessage?.({ data: { type: 'PROGRESS', data: { progress: 0.5 } } });
            this.onmessage?.({ data: { id: msg.id, type: 'LOAD', data: true } });
          } else if (msg.type === 'EXEC') {
            execCount++;
            if (workerBehavior === 'oom_once' && execCount === 1) {
              this.onmessage?.({ data: { id: msg.id, type: 'ERROR', data: 'Out of memory' } });
              return;
            }
            if (workerBehavior === 'crash') {
              this.onerror?.({ message: 'segfault' });
              return;
            }
            if (workerBehavior === 'msgerr') {
              this.onmessageerror?.();
              return;
            }
            this.onmessage?.({ data: { id: msg.id, type: 'EXEC', data: workerBehavior === 'rc1' ? 1 : 0 } });
          } else if (msg.type === 'READ_FILE') {
            this.onmessage?.({ data: { id: msg.id, type: 'READ_FILE', data: new Uint8Array([9, 8, 7]) } });
          } else {
            this.onmessage?.({ data: { id: msg.id, type: msg.type, data: true } });
          }
        });
      }
      terminate() {
        this.terminated = true;
      }
    }

    globalThis.Worker = FakeWorker;
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });

    const rt = createRuntime();
    rt.extBaseUrl = 'chrome-extension://id/';

    // 正常合并流程
    const out = await mergeWithFfmpeg(new Uint8Array([1]), new Uint8Array([2]), rt, () => {});
    assert.deepEqual([...out], [9, 8, 7]);
    assert.equal(rt.ffmpegInstance, null, 'terminated after merge');

    // OOM 重试一次成功
    workerBehavior = 'oom_once';
    execCount = 0;
    const outRetry = await mergeWithFfmpeg(new Uint8Array([1]), new Uint8Array([2]), rt, () => {});
    assert.deepEqual([...outRetry], [9, 8, 7]);
    assert.equal(execCount, 2);

    // 异常退出码 / onerror / onmessageerror / load 失败
    workerBehavior = 'rc1';
    await assert.rejects(() => mergeWithFfmpeg(new Uint8Array([1]), new Uint8Array([2]), rt));

    workerBehavior = 'crash';
    await assert.rejects(() => mergeWithFfmpeg(new Uint8Array([1]), new Uint8Array([2]), rt));

    workerBehavior = 'msgerr';
    await assert.rejects(() => mergeWithFfmpeg(new Uint8Array([1]), new Uint8Array([2]), rt));

    const c = new FFmpegClient();
    await assert.rejects(() => c.exec(['-v']), /未初始化/);
    await assert.rejects(() => c.load({}), /缺少 FFmpeg worker/);

    workerBehavior = 'load_fail';
    await assert.rejects(() => loadFfmpeg(rt));

    revokeFfmpegCoreUrls(rt);
    assert.equal(rt.ffmpegCore, null);
    terminateFfmpeg(rt);
  } finally {
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

// ---------- 6. src/api/pagelist.js & src/api/page-data.js ----------
test('pagelist.js & page-data.js: pages, waitForSelector, readPlayerQuality, fetchPageInitialState, XHR, covers & bangumi', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1pd00001');
  try {
    // fetchVideoPages
    const pOk = await fetchVideoPages('BV1', {
      fetchFn: async () => new Response(JSON.stringify({ code: 0, data: [{ cid: 1, page: 1, part: 'A' }] }), { status: 200 }),
    });
    assert.equal(pOk.ok, true);
    const pEmpty = await fetchVideoPages('BV1', {
      fetchFn: async () => new Response(JSON.stringify({ code: -400, message: 'err', data: [] }), { status: 200 }),
    });
    assert.equal(pEmpty.ok, false);
    const pErr = await fetchVideoPages('BV1', { fetchFn: async () => { throw new Error('net'); } });
    assert.equal(pErr.ok, false);
    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    await assert.rejects(() => fetchVideoPages('BV1', { fetchFn: async () => { throw abortErr; } }));

    // waitForSelector & readPlayerQuality
    const list = env.doc.createElement('ul');
    list.className = 'squirtle-quality-select-list';
    const li1 = env.doc.createElement('li');
    li1.dataset.value = '112';
    const li2 = env.doc.createElement('li');
    li2.className = 'active';
    li2.dataset.value = '0';
    list.appendChild(li1);
    list.appendChild(li2);
    env.doc.body.appendChild(list);
    assert.ok(await waitForSelector('.squirtle-quality-select-list', 2, 5));
    assert.equal(await readPlayerQuality(), 112);

    // fetchPageInitialState (next2025 hydrate, __INITIAL_STATE__, __NEXT_DATA__, missing, error)
    env.win.__PLAYURL_HYDRATE_DATA__ = { epInfo: { id: 1 } };
    assert.equal((await fetchPageInitialState('next2025', { win: env.win })).code, 0);
    delete env.win.__PLAYURL_HYDRATE_DATA__;

    const initHtml = '<script>window.__INITIAL_STATE__={"videoData":{"bvid":"BV1"}};(function(){var s;(s=document.currentScript||document.scripts[document.scripts.length-1]).parentNode.removeChild(s);}());</script>';
    assert.equal((await fetchPageInitialState('', { win: env.win, fetchFn: async () => new Response(initHtml) })).data.videoData.bvid, 'BV1');

    const nextHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: { pageProps: { dehydratedState: { queries: [{ state: { status: 'success', data: { seasonInfo: { id: 1 } } } }] } } },
    })}</script>`;
    assert.equal((await fetchPageInitialState('', { win: env.win, fetchFn: async () => new Response(nextHtml) })).code, 0);

    assert.notEqual((await fetchPageInitialState('', { win: env.win, fetchFn: async () => new Response('<html></html>') })).code, 0);
    assert.notEqual((await fetchPageInitialState('', { win: env.win, fetchFn: async () => { throw new Error('boom'); } })).code, 0);

    // installBangumiXhrInterceptor
    let captured = null;
    installBangumiXhrInterceptor((pl) => { captured = pl; }, () => {}, env.win);
    const x = new env.win.XMLHttpRequest();
    x.open('GET', 'https://api.bilibili.com/pgc/player/web/playurl?avid=1&cid=2&bvid=BV1xhr&ep_id=3');
    x._emitLoad(JSON.stringify({ result: { video_info: { quality: 80 } } }));
    assert.equal(captured?.bvid, 'BV1xhr');
    assert.equal(captured?.ep_id, 3);

    // extractCoverUrls & extractBangumiEpisodes
    const covers = extractCoverUrls({
      videoData: {
        pic: 'http://i0.hdslb.com/a.jpg@672w_378h.webp',
        pages: [{ page: 1, first_frame: '//i0.hdslb.com/f.jpg' }],
        ugc_season: { cover: 'https://i0.hdslb.com/s.jpg' },
      },
      mediaInfo: { cover: 'https://i0.hdslb.com/m.jpg' },
      epInfo: { cover: 'https://i0.hdslb.com/e.jpg' },
    }, 1);
    assert.equal(covers.length, 5);
    assert.equal(covers[0].url, 'https://i0.hdslb.com/a.jpg');

    const bgEps = extractBangumiEpisodes({
      mediaInfo: { title: '番名', season_id: 99, episodes: [{ id: 1, cid: 10, title: '第1集', badge: '大会员' }, { id: 2, cid: 20, title: '预告PV', sectionType: 1 }, { id: 1, cid: 10 }] },
    });
    assert.equal(bgEps.length, 2);
    assert.equal(bgEps[0].isVip, true);
    assert.equal(bgEps[1].isPreview, true);
  } finally {
    env.restore();
  }
});

// ---------- 7. src/state/preferences.js & src/persistence/tab-lock.js ----------
test('preferences.js & tab-lock.js: all prefs + listeners + Web Locks & localStorage lease', async () => {
  const env = installMiniDomEnv();
  try {
    const patches = [];
    const unsub = onPrefsChange((p) => patches.push(p));
    writePrefs({
      downloadMode: 'normal',
      mergeMode: 'off',
      panelShow: 'hide',
      batchQn: '80',
      batchDelay: 12,
      prefCodec: 'av1',
      prefAudio: 'dolby',
      theme: 'dark',
      filenameTemplate: '{bvid}',
    });
    assert.equal(patches.length, 1);
    assert.equal(isAdvancedMode(), false);
    assert.equal(isMergeEnabled(), false);
    assert.equal(isPanelHidden(), true);
    assert.equal(getBatchQn(), '80');
    assert.equal(getBatchDelay(), 12);
    assert.equal(getPrefCodec(), 'av1');
    assert.equal(getPrefAudio(), 'dolby');
    assert.equal(getTheme(), 'dark');
    assert.equal(getFilenameTemplate(), '{bvid}');
    assert.equal(readAllPrefs().theme, 'dark');

    writePrefs({ theme: 'light' }, { silent: true });
    assert.equal(patches.length, 1);
    unsub();

    // localStorage 租约锁：获取 -> 冲突阻止 -> 释放 -> 再次获取
    const l1 = await acquireBatchLock();
    assert.equal(l1.acquired, true);
    const l2 = await acquireBatchLock();
    assert.equal(l2.acquired, false);
    l1.release();
    const l3 = await acquireBatchLock();
    assert.equal(l3.acquired, true);
    l3.release();

    // Web Locks API 路径
    let busy = false;
    globalThis.navigator.locks = {
      request(_name, _opts, cb) {
        if (busy) return Promise.resolve(cb(null));
        busy = true;
        return Promise.resolve(cb({ name: 'bilibili-helper-batch-lock' })).finally(() => { busy = false; });
      },
    };
    const w1 = await acquireBatchLock();
    assert.equal(w1.acquired, true);
    const w2 = await acquireBatchLock();
    assert.equal(w2.acquired, false);
    await w1.release();
  } finally {
    env.restore();
  }
});

// ---------- 8. src/shared/storage.js & src/entries/lifecycle.js ----------
test('storage.js & lifecycle.js: LS/SS/IDB/quota eviction/cookie sweep & handlePageHide', async () => {
  const env = installMiniDomEnv();
  try {
    setLS('k1', 'v1');
    assert.equal(getLS('k1'), 'v1');
    setLSJson('kj', { a: 1 });
    assert.deepEqual(getLSJson('kj'), { a: 1 });
    assert.equal(listLSKeys('k').length, 2);
    removeLS('k1');

    setSS('s1', 'sv1');
    assert.equal(getSS('s1'), 'sv1');
    setSSJson('sj', { b: 2 });
    assert.deepEqual(getSSJson('sj'), { b: 2 });
    removeSS('s1');

    // QuotaExceededError 触发 LRU 淘汰并成功恢复
    setLSJson(`${STORAGE_KEYS.UPLIST_PREFIX}old`, { ts: 100 });
    setLS(STORAGE_KEYS.PARTIAL, 'p');
    setLSJson(STORAGE_KEYS.HISTORY_V2, Array.from({ length: 505 }, (_, i) => ({ id: i })));
    const warnings = [];
    setStorageQuotaWarningHook((w) => warnings.push(w));

    let threwOnce = false;
    env.ls._setFailOnSet((k) => {
      if (k === 'target_key' && !threwOnce) {
        threwOnce = true;
        const e = new Error('quota');
        e.name = 'QuotaExceededError';
        throw e;
      }
    });
    assert.equal(setLS('target_key', 'payload'), true);
    assert.equal(warnings[0]?.recovered, true);

    // 不可恢复的 QuotaExceededError 触发 IDB 降级
    env.ls._setFailOnSet(() => {
      const e = new Error('quota');
      e.name = 'QuotaExceededError';
      throw e;
    });
    assert.equal(setLS('overflow_key', 'big'), false);
    assert.equal(warnings[1]?.fallback, 'idb');
    env.ls._setFailOnSet(null);

    // IDB 读写删
    assert.equal(await idbWrite('idb_k', { hello: 1 }), true);
    assert.deepEqual(await idbRead('idb_k'), { hello: 1 });
    assert.equal(await idbWrite('idb_k', undefined), true);
    assert.equal(await idbRead('idb_k'), null);

    // sweepLegacyCookies 仅清除遗留 bh* Cookie 且幂等
    env.doc.cookie = 'bhx1=1';
    env.doc.cookie = 'bhnm2=2';
    env.doc.cookie = 'bhopfs=1';
    env.doc.cookie = 'SESSDATA=alive';
    assert.equal(sweepLegacyCookies(), 3);
    assert.ok(env.doc.cookie.includes('SESSDATA=alive'));
    assert.equal(sweepLegacyCookies(), 0);

    // lifecycle handlePageHide（非 persisted & persisted）
    const rt = createRuntime();
    const bs = createBatchState();
    bs.running = true;
    const ac1 = new AbortController();
    const ac2 = new AbortController();
    rt.singleAbort = ac1;
    rt.navAbort = ac2;
    let obsDisconnected = false;
    rt.pageObserver = { disconnect() { obsDisconnected = true; } };
    rt.urlPollTimer = setInterval(() => {}, 10_000);
    handlePageHide({ persisted: false }, rt, bs);
    assert.equal(ac1.signal.aborted, true);
    assert.equal(ac2.signal.aborted, true);
    assert.equal(bs.cancel, true);
    assert.equal(obsDisconnected, true);
    assert.equal(rt.urlPollTimer, null);
  } finally {
    setStorageQuotaWarningHook(null);
    env.restore();
  }
});

// ---------- 9. src/download/batch-runner.js extra branches (audioOnly, cheese, durl multi-seg, sidecar, startCollectionBatch/startUpBatch) ----------
test('batch-runner.js: audioOnly, cheese, multi-segment durl, FSA sidecar, startCollectionBatch & startUpBatch paths', async () => {
  const env = installMiniDomEnv();
  try {
    const rt = createRuntime();
    const bs = createBatchState();
    const dir = createFakeDir(false);
    rt.dir = dir;

    const fetchFn = async (url) => {
      const s = String(url);
      if (s.includes('/pugv/player/web/playurl')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              quality: 80,
              accept_quality: [80],
              accept_description: ['1080P'],
              dash: {
                video: [{ id: 80, codecid: 7, baseUrl: 'https://v.test/ch.m4s', bandwidth: 1000 }],
                audio: [{ id: 30280, kind: 'aac', baseUrl: 'https://a.test/ch.m4s', bandwidth: 128 }],
              },
            },
          }),
          { status: 200 }
        );
      }
      if (s.includes('/x/player/playurl')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              quality: 80,
              accept_quality: [80],
              accept_description: ['1080P'],
              durl: [
                { url: 'https://d.test/seg1.mp4', size: 4 },
                { url: 'https://d.test/seg2.mp4', size: 4 },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (s.includes('comment.bilibili.com')) return new Response('<i></i>', { status: 200 });
      if (s.includes('player/v2')) return new Response(JSON.stringify({ code: 0, data: { subtitle: { subtitles: [] } } }), { status: 200 });
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-length': '4' } });
    };

    // audioOnly + cheese + sidecar
    const rAudio = await runBatchQueue(
      [{ isCheese: true, ep_id: 1, aid: 1, cid: 9001, title: 'ChAudio' }],
      'b-audio',
      { bs, rt, fetchFn, audioOnly: true, includeSidecar: true, skipTabLock: true, skipDirPicker: true, sleepFn: async () => {}, qn: 80 }
    );
    assert.equal(rAudio.ok, true);
    assert.ok([...dir.files.keys()].some((k) => k.endsWith('.nfo')));

    // multi-segment durl
    const rDurl = await runBatchQueue(
      [{ aid: 2, bvid: 'BV1durl', cid: 9002, title: 'MultiDurl' }],
      'b-durl',
      { bs, rt, fetchFn, skipTabLock: true, skipDirPicker: true, sleepFn: async () => {}, qn: 80 }
    );
    assert.equal(rDurl.ok, true);

    // startCollectionBatch 空队列
    assert.equal((await startCollectionBatch({ state: {} })).empty, true);

    // startUpBatch 缺少 mid / onListReady selecting / partial confirm reject
    assert.equal((await startUpBatch({ bs, state: {} })).error, 'missing-mid');

    let readyPayload = null;
    const upSel = await startUpBatch({
      bs,
      rt,
      mid: 777,
      upName: 'Tester',
      skipTabLock: true,
      sleepFn: async () => {},
      onListReady: (p) => { readyPayload = p; },
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            code: 0,
            data: { list: { vlist: [{ aid: 1, bvid: 'BV1u', title: 'U1' }] }, page: { count: 1 } },
          }),
          { status: 200 }
        ),
    });
    assert.equal(upSel.selecting, true);
    assert.equal(readyPayload?.items.length, 1);
    bs.phase = 'idle';

    // partial confirmFn 拒绝继续
    const upDeclined = await startUpBatch({
      bs,
      rt,
      mid: 778,
      upName: 'PartialUP',
      skipTabLock: true,
      sleepFn: async () => {},
      confirmFn: () => false,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            code: 0,
            data: { list: { vlist: [{ aid: 1, bvid: 'BV1p', title: 'P1' }] }, page: { count: 100 } },
          }),
          { status: 200 }
        ),
    });
    assert.equal(upDeclined.cancelled, true);
  } finally {
    env.restore();
  }
});
