import test from 'node:test';
import assert from 'node:assert/strict';

import {
  _resetPanelForTests,
  applyThemeToHost,
  ensurePanelMounted,
  refreshPendingCheckpoint,
  renderAllTabs,
  renderBatchTab,
  renderSettingsTab,
  renderSingleTab,
  setCurrentRouteContext,
  setCurrentVideoContext,
  setReloadHandler,
  switchTab,
  togglePanelVisibility,
} from '../src/ui/panel.js';
import { reloadCurrentPage, startPageObserver } from '../src/ui/observer.js';
import { boot } from '../src/entries/content-script.js';
import { handlePageHide } from '../src/entries/lifecycle.js';
import { downloadSingleStream, mergeAndSaveEpisode } from '../src/download/single-runner.js';
import {
  cancelActiveBatch,
  classifyBatchFailure,
  resolveBucketKey,
  runBatchQueue,
  startCollectionBatch,
  startUpBatch,
  togglePauseBatch,
} from '../src/download/batch-runner.js';
import { fetchStreamWithResume } from '../src/download/stream-fetcher.js';
import {
  fetchBangumiPlayurl,
  fetchPlayurl,
  parsePlayurlResponse,
  readJsonResponseSafe,
  selectPreferredAudio,
  selectPreferredVideo,
} from '../src/api/playurl.js';
import {
  buildExternalCommands,
  convertBccToSrt,
  convertBccToTxt,
  convertBccToVtt,
  convertDanmakuXmlToAss,
  downloadCoverImage,
  fetchDanmakuXml,
  fetchSubtitleBody,
  fetchSubtitleList,
  triggerTextDownload,
} from '../src/api/media-extras.js';
import {
  extractBangumiEpisodes,
  extractCoverUrls,
  fetchPageInitialState,
  installBangumiXhrInterceptor,
  readPlayerQuality,
  waitForSelector,
} from '../src/api/page-data.js';
import {
  _resetBridgeForTests,
  buildDefaultStatusSnapshot,
  getLatestAdapterSnapshot,
  handleExtensionCommand,
  initPageBridge,
  requestMainPageState,
  sanitizePrefsPatch,
  setBridgeHandlers,
  STORAGE_PREFS_KEY,
} from '../src/bridge/page-bridge.js';
import {
  getActiveOpfsLeaseCount,
  hasOpfsSupport,
  registerOpfsLease,
  releaseAllOpfsLeases,
  releaseOpfsLease,
  retainOpfsLease,
  scheduleOpfsRemoval,
  sweepStaleOpfsFiles,
  writePartsToOpfs,
} from '../src/persistence/opfs-temp.js';
import {
  clearAllNoMerge,
  forgetNoMerge,
  isNoMergeRemembered,
  isNoMergeRememberedSync,
  markNoMerge,
} from '../src/persistence/nomerge-store.js';
import {
  buildPartialKey,
  clearAllPartials,
  clearPartialBytes,
  getPartialBytes,
  savePartialBytes,
} from '../src/persistence/partial-store.js';
import {
  clearBucketKeys,
  countDoneCids,
  getBucketCids,
  getRelatedBucketKeys,
  isCidDone,
  markCidDone,
  removeCidFromAllBuckets,
  unmarkCidDone,
} from '../src/persistence/batch-ledger.js';
import {
  addHistoryRecord,
  clearHistory,
  deleteHistoryItem,
  exportHistoryJson,
  hydrateHistoryFromIdb,
  importHistoryJson,
  listHistory,
  searchHistory,
} from '../src/persistence/history-store.js';
import { saveQueueCheckpoint, clearQueueCheckpoint } from '../src/persistence/queue-checkpoint.js';
import {
  getActiveBlobSummary,
  pokeExpiredBlobs,
  pruneOldBlobs,
  registerBlobUrl,
  revokeAllBlobsSync,
  startNewBlobEpisode,
} from '../src/media/blob-registry.js';
import { hasEncryptedBox, muxMp4, scanBoxes } from '../src/media/mp4-muxer.js';
import { FFmpegClient, loadFfmpeg, mergeWithFfmpeg, revokeFfmpegCoreUrls, terminateFfmpeg } from '../src/media/ffmpeg-client.js';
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
import {
  cancellableSleep,
  decodeJsonParam,
  esc,
  formatBytes,
  formatDuration,
  formatSpeed,
  hashShort,
  isBangumiPath,
  isBilibiliHost,
  isCheesePath,
  isHttpUrl,
  isOomErrorMessage,
  isSpaceHost,
  isVideoPath,
  normalizeHttpsUrl,
  redactText,
  redactUrl,
  safeJsonParse,
  sleep,
} from '../src/shared/utils.js';
import {
  applyFilenameTemplate,
  formatEpisodeIndex,
  formatPartTitle,
  inferExt,
  sanitizeFilename,
  stripIndexPrefix,
  utf8ByteCut,
} from '../src/shared/filename.js';
import {
  batchState,
  beginBatchOperation,
  createBatchState,
  estimateRemainingSeconds,
  finishBatchOperation,
  pauseBatch,
  recordEpisodeDuration,
  requestBatchCancel,
  resumeBatch,
  waitIfPaused,
} from '../src/state/batch-store.js';
import {
  createRuntimeState,
  getPanelRoot,
  resetEpisodeRuntime,
  runtime,
  setMergeWhy,
} from '../src/state/runtime-store.js';
import { writePrefs } from '../src/state/preferences.js';
import { initPopup, inspectActiveTab, renderHistory } from '../src/popup/popup.js';
import { ADAPTER_SCRIPT_ID, BRIDGE_CHANNEL, ERROR_CODES, HOST_ID, LIMITS, PORT_INIT_CHANNEL, STORAGE_KEYS } from '../src/shared/constants.js';
import { installMiniDomEnv, MiniEvent } from './helpers/mini-dom.mjs';

function tick(ms = 15) {
  return new Promise((r) => setTimeout(r, ms));
}

function makeBox(type, body) {
  const b = body instanceof Uint8Array ? body : new Uint8Array(body);
  const out = new Uint8Array(8 + b.length);
  new DataView(out.buffer).setUint32(0, out.length);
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
    dv.setUint32(8, 0);
    return u;
  })());
  const trak = makeBox('trak', concatBytes(tkhd, makeBox('mdia', makeBox('minf', makeBox('stbl', stco)))));
  const moov = makeBox('moov', concatBytes(mvhd, trak));
  const mdat = makeBox('mdat', payloadBytes);
  const full = concatBytes(ftyp, moov, mdat);
  const mdatDataOff = ftyp.length + moov.length + 8;
  for (let i = 0; i < full.length - 12; i++) {
    if (full[i] === 0x73 && full[i + 1] === 0x74 && full[i + 2] === 0x63 && full[i + 3] === 0x6f) {
      new DataView(full.buffer).setUint32(i + 12, mdatDataOff);
      break;
    }
  }
  return full;
}

function makeFakeDir(failOnWrite = false) {
  const files = new Map();
  let aborted = 0;
  return {
    files,
    get aborted() { return aborted; },
    async getFileHandle(name) {
      return {
        async getFile() {
          const existing = files.get(name) || [];
          const size = existing.reduce((s, c) => s + (c?.byteLength || 0), 0);
          return { size, lastModified: Date.now() };
        },
        async createWritable({ keepExistingData = false } = {}) {
          const chunks = keepExistingData && files.has(name) ? [...files.get(name)] : [];
          return {
            async seek() {},
            async truncate() { chunks.length = 0; },
            async write(d) {
              if (failOnWrite) throw new Error('disk write error');
              // 避免在 65MB OPFS 仿真测试中长期持有大缓冲副本
              chunks.push(d?.byteLength > 1024 * 1024 ? { byteLength: d.byteLength } : d);
            },
            async close() { files.set(name, chunks); },
            async abort() { aborted++; },
          };
        },
      };
    },
  };
}

function makeFakeOpfsRoot({ failWrite = false, entries = [] } = {}) {
  const removed = [];
  const stored = new Map();
  for (const e of entries) stored.set(e.name, e);
  const root = {
    removed,
    stored,
    async *values() {
      for (const e of stored.values()) yield e;
    },
    async removeEntry(name) {
      removed.push(name);
      stored.delete(name);
    },
    async getFileHandle(name) {
      let aborted = false;
      let totalSize = 0;
      const entry = {
        name,
        kind: 'file',
        async getFile() {
          return new Blob([new Uint8Array(Math.min(totalSize, 16))]);
        },
        async createWritable() {
          return {
            async write(chunk) {
              if (failWrite) throw new Error('opfs write fail');
              totalSize += chunk?.byteLength || 0;
            },
            async close() {},
            async abort() { aborted = true; },
          };
        },
      };
      stored.set(name, entry);
      return entry;
    },
  };
  return root;
}

// ============================================================================
// 0. src/media/blob-registry.js（置于最前，确保 visibilityBound 首次绑定到当前 env.doc）
// ============================================================================
test('blob-registry.js boost: expiry warning, visibilitychange revoke, onRevoke & pruneOldBlobs', () => {
  const env = installMiniDomEnv();
  try {
    const rt = createRuntimeState();
    assert.equal(registerBlobUrl('', 'empty', 0, rt), '');
    const aEl = env.doc.createElement('a');
    aEl.download = 'v.mp4';
    aEl.textContent = 'v.mp4';
    const u1 = registerBlobUrl('blob:https://bili/1', 'v.mp4', 1024, rt, {
      onRevoke: () => { aEl.dataset.revoked = '1'; },
    });
    aEl.href = u1;
    env.doc.body.appendChild(aEl);
    assert.equal(getActiveBlobSummary(rt).count, 1);

    // 接近过期提醒（>= 480s）+ 再次触发幂等
    rt.blobAt[u1] = Date.now() - LIMITS.BLOB_WARN_FINAL_MS - 1000;
    assert.equal(pokeExpiredBlobs(rt), 0);
    assert.ok(aEl.textContent.includes('即将过期'));
    pokeExpiredBlobs(rt);

    // 触发 visibilitychange -> visible 检查过期回收（>= 600s）
    rt.blobAt[u1] = Date.now() - LIMITS.BLOB_TTL_MS - 1000;
    env.doc.visibilityState = 'visible';
    env.doc.dispatchEvent(new MiniEvent('visibilitychange'));
    assert.equal(aEl.dataset.expired, '1');
    assert.equal(aEl.dataset.revoked, '1');

    // pruneOldBlobs 超 6 组淘汰旧组 + 单组超过 4 条滚动新组
    for (let g = 0; g < 8; g++) {
      startNewBlobEpisode(rt);
      for (let j = 0; j < 5; j++) {
        registerBlobUrl(`blob:https://bili/g${g}_${j}`, `f${g}_${j}.mp4`, 10, rt);
      }
    }
    assert.ok(rt.epBlobs.length <= LIMITS.BLOB_KEEP_RECENT);
    revokeAllBlobsSync(rt);
  } finally {
    env.restore();
  }
});

// ============================================================================
// 1. src/ui/panel.js — 补齐单集下载、辅助异常、批量按钮、队列分页/确认、FAB 徽标与快捷键分支
// ============================================================================
test('panel.js boost: single downloads (merged/video/audio/durl/cancel/refresh), extras edge cases, batch & queue actions', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1pboost01');
  _resetPanelForTests();
  finishBatchOperation(batchState);
  runtime.dir = null;
  runtime.splitGap = 0;
  try {
    let reloaded = 0;
    setReloadHandler(() => { reloaded++; });
    const shadow = ensurePanelMounted();
    // 再次挂载走 else if (runtime.shadowRoot) 分支
    assert.equal(ensurePanelMounted(), shadow);
    // 非法 tab 静默忽略
    switchTab('nonexistent');

    const vMp4 = makeMiniMp4(1, new Uint8Array([1, 2, 3, 4]));
    const aMp4 = makeMiniMp4(2, new Uint8Array([5, 6, 7, 8]));
    let firstVideo403 = true;
    let firstAudio403 = true;
    let firstDurl403 = true;

    const playurlJson = () => JSON.stringify({
      code: 0,
      data: {
        quality: 80,
        accept_quality: [80],
        accept_description: ['1080P'],
        dash: {
          video: [{ id: 80, codecid: 7, baseUrl: 'https://v.test/refreshed_v.m4s', bandwidth: 1000 }],
          audio: [{ id: 30251, baseUrl: 'https://a.test/refreshed_a.m4s', bandwidth: 128 }],
          flac: { audio: { id: 30251, baseUrl: 'https://a.test/refreshed_flac.m4s', bandwidth: 900 } },
        },
        durl: [{ url: 'https://d.test/refreshed_d.mp4', size: vMp4.length }],
      },
      result: {
        video_info: {
          quality: 80,
          accept_quality: [80],
          accept_description: ['1080P'],
          dash: {
            video: [{ id: 80, codecid: 7, baseUrl: 'https://v.test/refreshed_v.m4s', bandwidth: 1000 }],
            audio: [{ id: 30280, baseUrl: 'https://a.test/refreshed_a.m4s', bandwidth: 128 }],
          },
        },
      },
    });

    env.win.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/playurl')) return new Response(playurlJson(), { status: 200 });
      if (s.includes('v.test/v.m4s') && firstVideo403) {
        firstVideo403 = false;
        return new Response('forbidden', { status: 403 });
      }
      if (s.includes('a.test/a.m4s') && firstAudio403) {
        firstAudio403 = false;
        return new Response('forbidden', { status: 403 });
      }
      if (s.includes('d.test/d.mp4') && firstDurl403) {
        firstDurl403 = false;
        return new Response('forbidden', { status: 403 });
      }
      if (s.includes('fail.m4s')) return new Response('err', { status: 500 });
      const buf = s.includes('a.test') ? aMp4 : vMp4;
      return new Response(buf, { status: 200, headers: { 'content-length': String(buf.length) } });
    };
    globalThis.fetch = env.win.fetch;

    const makeParsed = (extra = {}) => ({
      code: 0,
      qualityDescription: '1080P',
      dash: {
        video: { id: 80, codecid: 7, codecKey: 'avc', codecShort: 'AVC', qualityLabel: '1080P', url: 'https://v.test/v.m4s', size: vMp4.length },
        audio: { id: 30251, kind: 'flac', label: 'FLAC', url: 'https://a.test/a.m4s', size: aMp4.length },
      },
      durl: [{ url: 'https://d.test/d.mp4', size: vMp4.length }],
      streams: {
        qualityLabels: { 80: '1080P' },
        videos: [{ id: 80, codecid: 7, codecKey: 'avc', codecShort: 'AVC', qualityLabel: '1080P', url: 'https://v.test/v.m4s', size: vMp4.length }],
        audios: [{ id: 30251, kind: 'flac', label: 'FLAC', url: 'https://a.test/a.m4s', size: aMp4.length }],
        durl: [{ url: 'https://d.test/d.mp4', size: vMp4.length }],
      },
      ...extra,
    });

    runtime.currentPageState = {
      videoData: {
        aid: 10,
        bvid: 'BV1pboost01',
        title: 'Boost视频',
        owner: { mid: 88, name: 'BoostUP' },
        pages: [{ cid: 501, page: 1, part: 'P1' }, { cid: 502, page: 2, part: 'P2' }],
      },
    };
    writePrefs({ downloadMode: 'advanced', mergeMode: 'on' });
    setCurrentVideoContext(
      { aid: 10, bvid: 'BV1pboost01', cid: 501, page: 1, part: 'P1', title: 'Boost视频', up: 'BoostUP' },
      makeParsed()
    );

    // 1) dl-merged（同时触发 403 -> onRefreshVideoUrl / onRefreshAudioUrl -> 无损合流成功）
    shadow.querySelector('[data-action="dl-merged"]').click();
    await tick(60);
    assert.ok(shadow.getElementById('bh-tab-single').textContent.includes('下载完成'));

    // 2) dl-video-only（番剧元数据分支）
    firstVideo403 = true;
    setCurrentVideoContext(
      { isBangumi: true, ep_id: 1, aid: 10, bvid: 'BV1pboost01', cid: 501, title: 'BangumiV', up: 'UP' },
      makeParsed()
    );
    shadow.querySelector('[data-action="dl-video-only"]').click();
    await tick(60);

    // 3) dl-audio-only（课堂元数据分支 + flac 扩展名）
    firstAudio403 = true;
    setCurrentVideoContext(
      { isCheese: true, ep_id: 2, aid: 10, cid: 501, title: 'CheeseA', up: 'UP' },
      makeParsed()
    );
    shadow.querySelector('[data-action="dl-audio-only"]').click();
    await tick(60);

    // 4) dl-durl（仅 durl 模式）+ split 模式（关闭 mergeMode）
    setCurrentVideoContext(
      { aid: 10, bvid: 'BV1pboost01', cid: 501, title: 'DurlV', up: 'UP' },
      {
        code: 0,
        qualityDescription: '720P',
        durl: [{ url: 'https://d.test/d.mp4', size: vMp4.length }],
        streams: { qualityLabels: { 64: '720P' }, videos: [], audios: [], durl: [{ url: 'https://d.test/d.mp4', size: vMp4.length }] },
      }
    );
    shadow.querySelector('[data-action="dl-durl"]').click();
    await tick(60);

    // 5) split 模式与取消按钮（cancel-single）
    writePrefs({ mergeMode: 'off' });
    setCurrentVideoContext(
      { aid: 10, bvid: 'BV1pboost01', cid: 501, title: 'SplitV', up: 'UP' },
      makeParsed()
    );
    shadow.querySelector('[data-action="dl-merged"]').click();
    await tick(60);
    assert.ok(shadow.getElementById('bh-tab-single').textContent.includes('分开保存'));

    // 取消正在下载中的单集（慢速 fetch 挂起）
    let resolveSlow;
    env.win.fetch = (_u, opts) => new Promise((res, rej) => {
      resolveSlow = res;
      opts?.signal?.addEventListener('abort', () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        rej(e);
      });
    });
    globalThis.fetch = env.win.fetch;
    shadow.querySelector('[data-action="dl-video-only"]').click();
    await tick(15);
    // 同步测试 singleState.busy 时 FAB 徽标显示百分比
    togglePanelVisibility(false);
    assert.ok(!shadow.getElementById('bh-fab-badge').classList.contains('bh-hidden'));
    togglePanelVisibility(true);
    shadow.querySelector('[data-action="cancel-single"]')?.click();
    await tick(30);
    assert.ok(shadow.getElementById('bh-tab-single').textContent.includes('已取消'));

    // 下载失败（无效流 URL）
    setCurrentVideoContext(
      { aid: 10, bvid: 'BV1pboost01', cid: 501, title: 'BadUrl', up: 'UP' },
      {
        code: 0,
        streams: {
          videos: [{ id: 80, codecShort: 'AVC', qualityLabel: '1080P', url: 'ftp://bad', size: 10 }],
          audios: [],
          durl: [],
        },
      }
    );
    shadow.querySelector('[data-action="dl-video-only"]').click();
    await tick(30);
    assert.ok(shadow.getElementById('bh-tab-single').textContent.includes('失败'));

    // 6) Extras 边界：无封面、缺少 cid 弹幕、空字幕列表、vtt/txt 字幕导出、catch 异常处理、pick-video/pick-audio 在 cli 关闭时
    runtime.currentPageState = { videoData: { aid: 10, bvid: 'BV1pboost01', title: 'NoCover' } };
    setCurrentVideoContext({ aid: 10, bvid: 'BV1pboost01', cid: 0, title: 'NoCid' }, makeParsed());
    shadow.querySelector('[data-action="pick-video"]').click();
    shadow.querySelector('[data-action="pick-audio"]').click();
    shadow.querySelector('[data-action="dl-cover"]').click();
    await tick(10);
    assert.ok(shadow.getElementById('bh-extras-status').textContent.includes('未检测到'));
    shadow.querySelector('[data-action="dl-danmaku-xml"]').click();
    await tick(10);
    assert.ok(shadow.getElementById('bh-extras-status').textContent.includes('缺少 cid'));

    // 弹幕拉取抛出异常走 catch 分支
    env.win.fetch = async () => { throw new Error('network boom'); };
    globalThis.fetch = env.win.fetch;
    setCurrentVideoContext({ aid: 10, bvid: 'BV1pboost01', cid: 501, title: 'ErrDm' }, makeParsed());
    shadow.querySelector('[data-action="dl-danmaku-ass"]').click();
    await tick(15);
    assert.ok(shadow.getElementById('bh-extras-status').textContent.includes('操作失败'));

    // 字幕空列表 + vtt/txt 导出
    env.win.fetch = async (u) => {
      if (String(u).includes('player/v2')) return new Response(JSON.stringify({ code: 0, data: { subtitle: { subtitles: [] } } }), { status: 200 });
      return new Response(JSON.stringify({ body: [{ from: 0, to: 1, content: 'line1' }] }), { status: 200 });
    };
    globalThis.fetch = env.win.fetch;
    shadow.querySelector('[data-action="load-subs"]').click();
    await tick(15);
    assert.ok(shadow.getElementById('bh-extras-status').textContent.includes('暂无'));

    env.win.fetch = async (u) => {
      if (String(u).includes('player/v2')) {
        return new Response(JSON.stringify({ code: 0, data: { subtitle: { subtitles: [{ lan: 'en', lan_doc: 'English', subtitle_url: '//sub.test/en.json' }] } } }), { status: 200 });
      }
      return new Response(JSON.stringify({ body: [{ from: 0, to: 1, content: 'hello' }] }), { status: 200 });
    };
    globalThis.fetch = env.win.fetch;
    shadow.querySelector('[data-action="load-subs"]').click();
    await tick(15);
    for (const btn of shadow.querySelectorAll('[data-action="dl-sub"]')) {
      btn.click();
      await tick(15);
    }

    // 7) 路由与批量面板动作：goto-batch / reload-page-streams / 空列表提示 / q-page / q-filter-pv / q-start(confirm reject+accept) / checkpoint resume / batch-pause / batch-cancel / retry-failed
    setCurrentRouteContext({ kind: 'space', mid: 88 });
    shadow.querySelector('[data-action="goto-batch"]')?.click();
    setCurrentRouteContext({ kind: 'video', bvid: 'BV1pboost01' });
    setCurrentVideoContext({ title: 'Err' }, { code: -1, message: 'err' });
    switchTab('single');
    shadow.querySelector('[data-action="reload-page-streams"]')?.click();
    assert.equal(reloaded, 1);

    // 收藏夹/稍后再看/课堂返回空列表的 notice 分支
    env.win.fetch = async () => new Response(JSON.stringify({ code: -400, message: 'empty-notice' }), { status: 200 });
    globalThis.fetch = env.win.fetch;
    setCurrentRouteContext({ kind: 'medialist', mediaId: 99 });
    shadow.querySelector('[data-action="batch-fetch-fav"]').click();
    await tick(20);
    setCurrentRouteContext({ kind: 'toview' });
    shadow.querySelector('[data-action="batch-fetch-toview"]').click();
    await tick(20);
    setCurrentRouteContext({ kind: 'cheese', epId: 9 });
    switchTab('batch');
    shadow.querySelector('[data-action="batch-fetch-cheese"]').click();
    await tick(20);

    // batch-fetch-up：预置冷却+本地缓存 105 条（0ms 即刻返回 cached/partial），测试分页 + window.confirm 拒绝再同意启动
    setLSJson(`${STORAGE_KEYS.UPLIST_COOL_PREFIX}888`, Date.now());
    setLSJson(`${STORAGE_KEYS.UPLIST_PREFIX}888`, {
      ts: Date.now() - 3600_000,
      count: 200,
      v: Array.from({ length: 105 }, (_, i) => [i + 1, `BV1up${i}`, `V${i}`]),
    });
    env.win.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/pagelist')) {
        return new Response(JSON.stringify({ code: 0, data: [{ cid: 8000, page: 1, part: 'P1' }] }), { status: 200 });
      }
      if (s.includes('/playurl')) {
        return new Response(JSON.stringify({
          code: 0,
          data: { quality: 80, durl: [{ url: 'https://d.test/ok.mp4', size: vMp4.length }] },
        }), { status: 200 });
      }
      return new Response(vMp4, { status: 200, headers: { 'content-length': String(vMp4.length) } });
    };
    globalThis.fetch = env.win.fetch;
    // 设置 batchQn 避免面板批量下载因无播放器画质菜单而等待 readPlayerQuality 3s 超时
    writePrefs({ batchQn: '80' });
    setCurrentRouteContext({ kind: 'space', mid: 888 });
    shadow.querySelector('[data-action="batch-fetch-up"]').click();
    await tick(30);
    // 分页按钮 + PV 筛选（在番剧队列下）
    shadow.querySelector('[data-action="q-page"][data-dir="1"]')?.click();
    shadow.querySelector('[data-action="q-page"][data-dir="-1"]')?.click();
    // 只选第 1 集，测试 partial confirm 拒绝再同意
    const qRange = shadow.getElementById('bh-q-range');
    qRange.value = '1';
    shadow.querySelector('[data-action="q-apply-range"]').click();
    env.win.confirm = () => false;
    shadow.querySelector('[data-action="q-start"]').click();
    await tick(20);
    assert.ok(shadow.getElementById('batch-status').textContent.includes('已取消下载不完整列表'));

    env.win.confirm = () => true;
    shadow.querySelector('[data-action="q-start"]').click();
    await tick(60);

    // batch-resume-checkpoint（有效恢复 + 过期/空检查点）
    await saveQueueCheckpoint({
      bucketKey: 'ck-res',
      sourceLabel: '断点续传',
      items: [{ aid: 1, bvid: 'BV1ck', cid: 9111, title: 'CK1' }],
      nextIndex: 0,
    });
    await refreshPendingCheckpoint();
    shadow.querySelector('[data-action="batch-resume-checkpoint"]').click();
    await tick(60);

    // batch-retry-failed + batch-pause + batch-cancel + FAB badge (listing & running)
    batchState.failItems = [{ aid: 2, bvid: 'BV1rf', cid: 9112, title: 'RF1' }];
    batchState.lastBucketKey = 'rf-b';
    renderBatchTab();
    shadow.querySelector('[data-action="batch-retry-failed"]').click();
    await tick(60);

    batchState.running = true;
    batchState.phase = 'listing';
    renderBatchTab();
    assert.equal(shadow.getElementById('bh-fab-badge').textContent, '拉表中');
    batchState.phase = 'running';
    batchState.currentIndex = 1;
    batchState.totalCount = 3;
    renderBatchTab();
    assert.equal(shadow.getElementById('bh-fab-badge').textContent, '1/3');
    shadow.querySelector('[data-action="batch-pause"]')?.click();
    shadow.querySelector('[data-action="batch-cancel"]')?.click();
    finishBatchOperation(batchState);

    // 番剧队列（全已下载时自动全选 fallback + q-filter-pv + q-close while selecting）
    runtime.currentPageState = {
      mediaInfo: { title: '番', season_id: 33 },
      epList: [{ id: 1, cid: 7001, title: '第1集' }, { id: 2, cid: 7002, title: '预告PV', sectionType: 1 }],
    };
    markCidDone('bg-33', 7001);
    markCidDone('bg-33', 7002);
    setCurrentRouteContext({ kind: 'bangumi', epId: 1 });
    switchTab('batch');
    shadow.querySelector('[data-action="batch-open-collection"]').click();
    await tick(15);
    const pvFilter = shadow.querySelector('[data-action="q-filter-pv"]');
    if (pvFilter) {
      pvFilter.checked = true;
      pvFilter.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    }
    batchState.phase = 'selecting';
    shadow.querySelector('[data-action="q-close"]').click();
    assert.equal(batchState.phase, 'idle');

    // 设置页：batchDelay/downloadMode change + hist-import click + 非法 JSON 捕获
    switchTab('settings');
    const delaySel = shadow.getElementById('bh-pref-batchDelay');
    delaySel.value = '6';
    delaySel.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    const modeSel = shadow.getElementById('bh-pref-downloadMode');
    modeSel.value = 'normal';
    modeSel.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    shadow.querySelector('[data-action="hist-import"]').click();
    const histFile = shadow.getElementById('bh-hist-file');
    histFile.files = [{ text: async () => '{bad json' }];
    histFile.dispatchEvent(new MiniEvent('change', { bubbles: true }));
    await tick(15);

    // 全局快捷键：在可编辑 input 内按 Alt+Shift+b 忽略；composedPath 命中 host 时按 Escape 收起
    const inp = env.doc.createElement('input');
    env.doc.body.appendChild(inp);
    togglePanelVisibility(true);
    env.doc.dispatchEvent(new MiniEvent('keydown', { key: 'b', altKey: true, shiftKey: true, target: inp }));
    assert.equal(shadow.getElementById('bh-panel').classList.contains('bh-hidden'), false);
    shadow.activeElement = null;
    const host = env.doc.getElementById(HOST_ID);
    env.doc.dispatchEvent(new MiniEvent('keydown', { key: 'Escape', target: host, path: [host, env.doc.body] }));
    assert.equal(shadow.getElementById('bh-panel').classList.contains('bh-hidden'), true);
    env.doc.dispatchEvent(new MiniEvent('keydown', { key: 'b', altKey: true, shiftKey: true, target: env.doc.body }));
    assert.equal(shadow.getElementById('bh-panel').classList.contains('bh-hidden'), false);
  } finally {
    finishBatchOperation(batchState);
    await clearQueueCheckpoint();
    _resetPanelForTests();
    clearHistory();
    env.restore();
  }
});

// ============================================================================
// 2. src/download/single-runner.js — OPFS 中转、FSA 失败回退、4种 preSplit、WASM 封装与 OOM 降级
// ============================================================================
test('single-runner.js boost: OPFS transfer, FSA fail fallback, all preSplit reasons, WASM merge & OOM fallback', async () => {
  const env = installMiniDomEnv();
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  try {
    const rt = createRuntimeState();
    rt.splitGap = 0;
    const vBytes = makeMiniMp4(1, new Uint8Array([1, 2, 3, 4]));
    const aBytes = makeMiniMp4(2, new Uint8Array([5, 6, 7, 8]));
    const fetchOk = async (url) => {
      const d = String(url).includes('audio') ? aBytes : vBytes;
      return new Response(d, { status: 200, headers: { 'content-length': String(d.length) } });
    };

    // 1) FSA 写入失败 -> 无损回退 Blob；FSA 取消 -> cancelled
    rt.dir = makeFakeDir(true);
    const resDirFallback = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/v.m4s', size: vBytes.length }, { url: 'https://a.test/audio.m4s', size: aBytes.length }],
      'dir_fb',
      { rt, fetchFn: fetchOk, meta: { bvid: 'BV1sr', cid: 1, title: 'DFB' } }
    );
    assert.equal(resDirFallback.ok, true);
    assert.equal(resDirFallback.mode, 'merged');

    // 2) >64MB 触发 OPFS 中转成功 & OPFS 失败回退 Blob（利用 subarray 零拷贝构造 >64MB MP4）
    const bigV = makeMiniMp4(1, new Uint8Array(35 * 1024 * 1024));
    const bigA = makeMiniMp4(2, new Uint8Array(35 * 1024 * 1024));
    const fetchBig = async (url) => {
      const d = String(url).includes('audio') ? bigA : bigV;
      return { ok: true, status: 200, headers: new Headers({ 'content-length': String(d.length) }), arrayBuffer: async () => d.buffer };
    };
    const opfsRootOk = makeFakeOpfsRoot({ failWrite: false });
    globalThis.navigator.storage = { getDirectory: async () => opfsRootOk };
    const rOpfs = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/big.m4s', size: bigV.length }, { url: 'https://a.test/audio_big.m4s', size: bigA.length }],
      'opfs_big',
      { rt, fetchFn: fetchBig, recordHistory: false }
    );
    assert.equal(rOpfs.ok, true);
    assert.equal(rOpfs.mode, 'merged');
    // 触发 Blob 回收以验证 onRevoke -> opfsRes.release(100)
    revokeAllBlobsSync(rt);

    const opfsRootFail = makeFakeOpfsRoot({ failWrite: true });
    globalThis.navigator.storage = { getDirectory: async () => opfsRootFail };
    const rOpfsFail = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/big2.m4s', size: bigV.length }, { url: 'https://a.test/audio_big2.m4s', size: bigA.length }],
      'opfs_fail',
      { rt, fetchFn: fetchBig, recordHistory: false }
    );
    assert.equal(rOpfsFail.ok, true);
    delete globalThis.navigator.storage;

    // 3) 四种 preSplitReason：rememberedNoMerge、jsMergeMax、hasHeadroomFor、以及视频/音频失败与取消
    await markNoMerge('remembered_ep', rt);
    const rRem = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/v.m4s', size: vBytes.length }, { url: 'https://a.test/audio.m4s', size: aBytes.length }],
      'remembered_ep',
      { rt, fetchFn: fetchOk }
    );
    assert.equal(rRem.mode, 'split');
    assert.ok(rRem.reason.includes('上次内存不足'));

    rt.jsMergeMax = 5;
    const rBigCap = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/v.m4s', size: 10 }, { url: 'https://a.test/audio.m4s', size: 10 }],
      'cap_ep',
      { rt, fetchFn: fetchOk }
    );
    assert.equal(rBigCap.mode, 'split');
    assert.ok(rBigCap.reason.includes('文件过大'));
    rt.jsMergeMax = LIMITS.JS_MERGE_MAX;

    rt.mergeMax = 5;
    const rTight = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/v.m4s', size: 10 }, { url: 'https://a.test/audio.m4s', size: 10 }],
      'tight_ep',
      { rt, fetchFn: fetchOk }
    );
    assert.equal(rTight.mode, 'split');
    assert.ok(rTight.reason.includes('可用内存偏紧'));
    rt.mergeMax = LIMITS.MERGE_MAX;

    // preSplit 下视频失败 / 音频失败 / 取消
    assert.equal((await mergeAndSaveEpisode(
      [{ url: 'ftp://bad' }, { url: 'https://a.test/audio.m4s' }],
      'ps_vfail',
      { rt, mergeEnabled: false, fetchFn: fetchOk }
    )).ok, false);
    assert.equal((await mergeAndSaveEpisode(
      [{ url: 'https://v.test/v.m4s' }, { url: 'ftp://bad' }],
      'ps_afail',
      { rt, mergeEnabled: false, fetchFn: fetchOk }
    )).ok, false);

    // 合并路径下视频失败 / 音频失败
    assert.equal((await mergeAndSaveEpisode(
      [{ url: 'ftp://bad' }, { url: 'https://a.test/audio.m4s' }],
      'm_vfail',
      { rt, mergeEnabled: true, fetchFn: fetchOk }
    )).ok, false);
    assert.equal((await mergeAndSaveEpisode(
      [{ url: 'https://v.test/v.m4s' }, { url: 'ftp://bad' }],
      'm_afail',
      { rt, mergeEnabled: true, fetchFn: fetchOk }
    )).ok, false);

    // 4) WASM 回退成功路径 + WASM OOM 失败降级分开保存路径
    let wasmFail = false;
    class QuickWorker {
      postMessage(msg) {
        queueMicrotask(() => {
          if (msg.type === 'EXEC' && wasmFail) {
            this.onmessage?.({ data: { id: msg.id, type: 'ERROR', data: 'Out of memory' } });
          } else if (msg.type === 'READ_FILE') {
            this.onmessage?.({ data: { id: msg.id, type: 'READ_FILE', data: new Uint8Array([1, 2, 3]) } });
          } else {
            this.onmessage?.({ data: { id: msg.id, type: msg.type, data: 0 } });
          }
        });
      }
      terminate() {}
    }
    globalThis.Worker = QuickWorker;
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2]), { status: 200 });
    rt.useWasm = true;
    rt.extBaseUrl = 'chrome-extension://test/';
    const badMp4Fetch = async () => new Response(new Uint8Array([9, 9, 9, 9]), { status: 200, headers: { 'content-length': '4' } });

    const rWasmOk = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/raw.m4s', size: 4 }, { url: 'https://a.test/raw.m4s', size: 4 }],
      'wasm_ok',
      { rt, fetchFn: badMp4Fetch, meta: { bvid: 'BV1w', cid: 9, title: 'W' } }
    );
    assert.equal(rWasmOk.ok, true);
    assert.equal(rWasmOk.mode, 'merged');

    wasmFail = true;
    rt.wasmRetryMax = 0; // 避免重试，直接进 OOM catch
    const rWasmOom = await mergeAndSaveEpisode(
      [{ url: 'https://v.test/raw2.m4s', size: 4 }, { url: 'https://a.test/raw2.m4s', size: 4 }],
      'wasm_oom',
      { rt, fetchFn: badMp4Fetch, meta: { bvid: 'BV1w2', cid: 10, title: 'W2' } }
    );
    assert.equal(rWasmOom.ok, true);
    assert.equal(rWasmOom.mode, 'split');

    // 5) downloadSingleStream spilled + fail
    rt.dir = makeFakeDir(false);
    const rSpill = await downloadSingleStream({ url: 'https://v.test/v.m4s', size: vBytes.length }, 'spilled_ep', {
      rt,
      fetchFn: fetchOk,
      recordHistory: false,
      onProgress: () => {},
      onStatus: () => {},
    });
    assert.equal(rSpill.ok, true);
    assert.equal((await downloadSingleStream({ url: 'ftp://bad' }, 'bad_s', { rt })).ok, false);
  } finally {
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
    releaseAllOpfsLeases();
    env.restore();
  }
});

// ============================================================================
// 3. src/ui/observer.js + content-script.js + lifecycle.js
// ============================================================================
test('observer.js, content-script.js & lifecycle.js boost: snapshot fast-path, errors, MutationObserver, SPA routes, boot loading', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1obsboost1?p=abc');
  _resetPanelForTests();
  _resetBridgeForTests();
  runtime.currentVideoMeta = null;
  runtime.currentParsed = null;
  runtime.currentPageState = null;
  runtime.bangumiVideoInfo = null;
  try {
    let snapPayload = {
      initialState: {
        videoData: { aid: 1, bvid: 'BV1obsboost1', title: 'SnapTitle', owner: { name: 'U' }, pages: [{ cid: 101, page: 1, part: 'P1' }] },
      },
    };
    let port2Ref = null;
    env.win.addEventListener('message', (ev) => {
      if (ev.data?.channel === PORT_INIT_CHANNEL && ev.ports?.[0]) {
        port2Ref = ev.ports[0];
        port2Ref.onmessage = (m) => {
          if (m.data?.type === 'GET_STATE') {
            port2Ref.postMessage({ type: 'STATE_REPLY', reqId: m.data.reqId, snapshot: snapPayload });
          }
        };
      }
    });

    const qMenu = env.doc.createElement('div');
    qMenu.className = 'bpx-player-ctrl-quality-menu';
    const qActive = env.doc.createElement('li');
    qActive.className = 'bpx-state-active';
    qActive.dataset.value = '80';
    qMenu.appendChild(qActive);
    env.doc.body.appendChild(qMenu);

    let throwFetch = false;
    let cheeseEmpty = false;
    env.win.fetch = async (url) => {
      if (throwFetch) throw new Error('obs fetch boom');
      const s = String(url);
      if (s.includes('/pugv/view/web/season')) {
        return new Response(JSON.stringify({ code: 0, data: { title: 'Ch', season_id: 1, episodes: cheeseEmpty ? [] : [{ id: 5, aid: 1, cid: 55, title: 'C1' }] } }), { status: 200 });
      }
      if (s.includes('/playurl')) {
        return new Response(JSON.stringify({ code: 0, data: { quality: 80, durl: [{ url: 'https://d.test/1.mp4', size: 10 }] } }), { status: 200 });
      }
      return new Response('<html></html>', { status: 200 });
    };
    globalThis.fetch = env.win.fetch;

    // 1) content-script boot 在 document.readyState === 'loading' 时绑定 DOMContentLoaded；同时测 /s/video/ 短链返回 false
    env.loc._setUrl('https://www.bilibili.com/s/video/BV1obsboost1');
    assert.equal(boot(), false);
    assert.equal(env.loc.pathname, '/video/BV1obsboost1');

    env.doc.readyState = 'loading';
    env.doc.cookie = 'bhx9=1';
    assert.equal(boot(), true);
    env.doc.getElementById(ADAPTER_SCRIPT_ID)?.dispatchEvent(new MiniEvent('load'));
    env.doc.dispatchEvent(new MiniEvent('DOMContentLoaded'));
    await tick(40);
    assert.equal(runtime.currentVideoMeta?.cid, 101);

    // 触发 content-script 注册的 bridge handlers & quota hook
    env.chrome._triggerStorageChange({ [STORAGE_PREFS_KEY]: { newValue: { theme: 'dark' } } }, 'local');
    env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_TOGGLE_PANEL' });
    env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_BATCH_PAUSE' });
    env.chrome._dispatchRuntimeMessage({ channel: BRIDGE_CHANNEL, type: 'CMD_BATCH_CANCEL' });

    // 2) MutationObserver 画质变更（下载中跳过 -> 非下载中触发重新解析）
    const obsInst = env.FakeMutationObserver._instances[env.FakeMutationObserver._instances.length - 1];
    assert.ok(obsInst);
    runtime.singleDownloading = true;
    qActive.dataset.value = '116';
    obsInst._trigger();
    await tick(380);
    runtime.singleDownloading = false;
    obsInst._trigger();
    await tick(380);

    // 3) 缺失 videoData 错误分支 + next2025 dehydratedState 快照 + 缺失 ep_id/cid 等待提示
    snapPayload = {};
    await reloadCurrentPage();
    assert.equal(runtime.currentParsed?.code, ERROR_CODES.INVALID_RESPONSE);

    env.loc._setUrl('https://www.bilibili.com/bangumi/play/ep10');
    snapPayload = {
      nextData: { props: { pageProps: { dehydratedState: { mediaInfo: { title: 'Next番' }, epInfo: {} } } } },
    };
    await reloadCurrentPage();
    assert.ok(runtime.currentParsed?.message.includes('等待番剧播放器'));

    // 4) 课堂空列表分支 & 无 epId 选第一集分支
    env.loc._setUrl('https://www.bilibili.com/cheese/play/ss1');
    cheeseEmpty = true;
    await reloadCurrentPage();
    assert.equal(runtime.currentParsed?.code, ERROR_CODES.INVALID_RESPONSE);
    cheeseEmpty = false;
    await reloadCurrentPage();
    assert.equal(runtime.currentVideoMeta?.cid, 55);

    // 5) reloadCurrentPage 抛错 catch 分支（video 路由快照命中后 fetchPlayurl 抛异常）、other 路由与非 B 站早返回
    env.loc._setUrl('https://www.bilibili.com/video/BV1obsboost1');
    snapPayload = {
      initialState: { videoData: { aid: 1, bvid: 'BV1obsboost1', title: 'ThrowVid', pages: [{ cid: 101, page: 1, part: 'P1' }] } },
    };
    throwFetch = true;
    await reloadCurrentPage();
    assert.ok(runtime.currentParsed?.message.includes('解析异常'));
    throwFetch = false;

    env.loc._setUrl('https://www.bilibili.com/');
    await reloadCurrentPage();
    env.loc._setUrl('https://example.com/');
    await reloadCurrentPage();
    startPageObserver(); // 非 B 站早返回

    // 6) SPA 路由事件：相同 href 忽略、popstate/hashchange/navigatesuccess 切换、PLAYURL_CAPTURE on bangumi
    env.loc._setUrl('https://www.bilibili.com/video/BV1routeA');
    env.win.dispatchEvent(new MiniEvent('popstate'));
    env.win.dispatchEvent(new MiniEvent('hashchange'));
    env.loc._setUrl('https://www.bilibili.com/bangumi/play/ep77');
    env.win.navigation.dispatchEvent(new MiniEvent('navigatesuccess'));
    await tick(30);
    port2Ref?.postMessage({ type: 'PLAYURL_CAPTURE', payload: { cid: 77, quality: 80, durl: [{ url: 'https://d.test/b.mp4' }] } });
    await tick(30);

    // 7) lifecycle handlePageHide：persisted: true 且全空状态分支
    const rtEmpty = createRuntimeState();
    const bsIdle = createBatchState();
    handlePageHide({ persisted: true }, rtEmpty, bsIdle);
    handlePageHide(null, rtEmpty, bsIdle);
  } finally {
    finishBatchOperation(batchState);
    _resetPanelForTests();
    _resetBridgeForTests();
    env.restore();
  }
});

// ============================================================================
// 4. src/api/playurl.js + media-extras.js + page-data.js 完整分支覆盖
// ============================================================================
test('playurl.js, media-extras.js & page-data.js boost: codecs, audio, risk/412/HTML, danmaku overflow, subtitles, XHR & covers', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1api0001');
  try {
    // --- playurl.js ---
    assert.equal(selectPreferredVideo([], 80), null);
    assert.equal(selectPreferredAudio([]), null);

    const parsedMulti = parsePlayurlResponse(null, {
      quality: 80,
      video_codecid: 12,
      timelength: 10000,
      support_formats: {
        f1: { quality: 120, new_description: '4K定制' },
        f2: { quality: 64, display_desc: '720P展示' },
        f3: { quality: 16 },
      },
      dash: {
        video: [
          { id: 120, codecid: 99, codecs: 'av01.0', baseUrl: 'https://v.test/av1.m4s', backupUrl: ['https://v2.test/av1.m4s'], bandwidth: 8000 },
          { id: 80, codecid: 99, codecs: 'hev1.1', baseUrl: 'https://v.test/hevc.m4s', bandwidth: 4000 },
          { id: 80, codecid: 99, codecs: 'unknown', baseUrl: 'https://v.test/avc.m4s', bandwidth: 2000 },
        ],
        audio: [{ id: 99999, baseUrl: 'https://a.test/unk.m4s', backup_url: ['https://a2.test/unk.m4s'], bandwidth: 0 }],
        flac: { audio: { id: 30251, baseUrl: 'https://a.test/flac.m4s', bandwidth: 900000 } },
        dolby: { audio: [{ id: 30250, baseUrl: 'https://a.test/dolby.m4s', bandwidth: 500000 }] },
      },
      durl: [{ url: 'https://d.test/1.mp4', backup_url: ['https://d2.test/1.mp4'], size: 100 }],
    }, 116, { silent: false });
    assert.equal(parsedMulti.code, 0);
    assert.equal(parsedMulti.dash.video.id, 80); // below fallback
    // targetQn 低于全部可用画质 -> 选最高画质
    assert.equal(selectPreferredVideo(parsedMulti.streams.videos, 16, { prefCodec: 'av1' }).id, 120);
    // prefAudio 仅剩非 AAC 时回退 audios[0]
    assert.equal(selectPreferredAudio([{ id: 30251, kind: 'flac', bandwidth: 900 }]).kind, 'flac');

    // 无音轨仅有视频轨 -> 回退 durl 单轨
    const vOnly = parsePlayurlResponse(null, { dash: { video: [{ id: 80, codecid: 7, baseUrl: 'https://v.test/only.m4s' }], audio: [] } }, 80, { silent: true });
    assert.equal(vOnly.dash, undefined);
    assert.equal(vOnly.durl.length, 1);

    // 空流（未登录 vs 已登录）& errObj 分支（VIP_ONLY / 自定义码 / 无码 / 全空 UNKNOWN）
    assert.ok(parsePlayurlResponse(null, { dash: { video: [], audio: [] } }, 80, { silent: true, initialState: { user: { isLogin: false } } }).message.includes('未登录'));
    assert.ok(parsePlayurlResponse(null, { dash: { video: [], audio: [] } }, 80, { silent: true, initialState: { user: { isLogin: true, mid: 1 } } }).message.includes('未返回'));
    assert.ok(parsePlayurlResponse({ code: ERROR_CODES.VIP_ONLY }, null).message.includes('大会员'));
    assert.equal(parsePlayurlResponse({ code: -404, message: 'nf' }, null).code, -404);
    assert.equal(parsePlayurlResponse({}, null).code, ERROR_CODES.INVALID_RESPONSE);
    assert.equal(parsePlayurlResponse(null, null).code, ERROR_CODES.UNKNOWN);

    // readJsonResponseSafe 全分支（null、412、text/html、HTML text、非法 JSON、无 .text() 仅 .json() 成功/失败）
    assert.equal((await readJsonResponseSafe(null)).riskSignal, true);
    assert.equal((await readJsonResponseSafe(new Response('', { status: 412 }))).code, ERROR_CODES.RISK_BLOCKED);
    assert.equal((await readJsonResponseSafe(new Response('ok', { status: 200, headers: { 'content-type': 'text/html' } }))).riskSignal, true);
    assert.equal((await readJsonResponseSafe(new Response('<html>blocked</html>', { status: 200 }))).riskSignal, true);
    assert.equal((await readJsonResponseSafe(new Response('{bad', { status: 500 }))).riskSignal, true);
    assert.equal((await readJsonResponseSafe({ status: 200, headers: new Headers(), json: async () => ({ a: 1 }) })).ok, true);
    assert.equal((await readJsonResponseSafe({ status: 500, headers: new Headers(), json: async () => { throw new Error('bad'); } })).riskSignal, true);

    // fetchPlayurl & fetchBangumiPlayurl 风控(-799/-352)、空流(登录/未登录)、412 与正常返回
    assert.equal((await fetchPlayurl(1, 'BV1', 2, 80, { fetchFn: async () => new Response(JSON.stringify({ code: -799, message: 'limit' })) })).riskSignal, true);
    assert.equal((await fetchPlayurl(1, 'BV1', 2, 80, { fetchFn: async () => new Response(JSON.stringify({ code: -352 })) })).riskSignal, true);
    assert.ok((await fetchPlayurl(1, 'BV1', 2, 80, { initialState: { user: { isLogin: true, mid: 9 } }, fetchFn: async () => new Response(JSON.stringify({ code: 0, data: {} })) })).message.includes('风控'));
    assert.ok((await fetchPlayurl(1, 'BV1', 2, 80, { initialState: { user: { isLogin: false } }, fetchFn: async () => new Response(JSON.stringify({ code: 0, data: {} })) })).message.includes('未登录'));

    assert.equal((await fetchBangumiPlayurl(1, 2, 80, { fetchFn: async () => new Response('', { status: 412 }) })).riskSignal, true);
    assert.equal((await fetchBangumiPlayurl(1, 2, 80, { fetchFn: async () => new Response(JSON.stringify({ code: -799 })) })).riskSignal, true);
    assert.equal((await fetchBangumiPlayurl(1, 2, 80, { fetchFn: async () => new Response(JSON.stringify({ code: 0, result: { durl: [{ url: 'https://d.test/bg.mp4' }] } })) })).code, 0);

    // --- media-extras.js ---
    let openedUrl = '';
    env.win.open = (u) => { openedUrl = u; };
    await assert.rejects(() => downloadCoverImage('javascript:alert(1)'), /无效的封面/);
    const covFallback = await downloadCoverImage('https://i0.hdslb.com/c.jpg', 'T', {
      fetchFn: async () => new Response('err', { status: 404 }),
    });
    assert.equal(covFallback.fallbackOpened, true);
    assert.equal(openedUrl, 'https://i0.hdslb.com/c.jpg');
    const covDry = await downloadCoverImage('https://i0.hdslb.com/c.jpg', 'T', {
      dryRun: true,
      fetchFn: async () => new Response(new Uint8Array([1, 2]), { status: 200 }),
    });
    assert.equal(covDry.ok, true);

    await assert.rejects(() => fetchDanmakuXml(0), /缺少 cid/);
    await assert.rejects(() => fetchDanmakuXml(1, { fetchFn: async () => new Response('', { status: 500 }) }), /弹幕获取失败/);

    // 弹幕全轨道溢出（top/bottom/scroll 同时超 maxRows）、非法实体码点与空文本跳过
    const dmRows = [];
    for (let i = 0; i < 6; i++) {
      dmRows.push(`<d p="1,5,25,16711680">top${i}&#65;&#x42;&#99999999;&#x110000;&apos;{}\\\n</d>`);
      dmRows.push(`<d p="1,4,25,16777215">bot${i}</d>`);
      dmRows.push(`<d p="1,1,25,255">scr${i}</d>`);
    }
    dmRows.push('<d p="bad,1,25,0">skip</d><d p="2,1,25,0">   </d>');
    const ass = convertDanmakuXmlToAss(`<i>${dmRows.join('')}</i>`, { width: 640, height: 220, fontSize: 40, opacity: 0, title: 'Custom' });
    assert.ok(ass.includes('Title: Custom') && ass.includes('top0AB'));

    // 字幕状态读取 + 去重 + forceFetch + 错误 + body 校验 + SRT/VTT/TXT 边界
    const subsFromState = await fetchSubtitleList('BV1', 123, {
      initialState: {
        videoData: {
          subtitle: {
            list: [
              { subtitle_url: '//s.test/1.json' },
              { subtitle_url: 'https://s.test/1.json' }, // 重复跳过
              { subtitle_url: 'bad-url' },
            ],
          },
        },
      },
    });
    assert.equal(subsFromState.length, 1);
    const subsForced = await fetchSubtitleList('BV1', 123, {
      forceFetch: true,
      fetchFn: async () => { throw new Error('err'); },
    });
    assert.equal(subsForced.length, 0);
    await assert.rejects(() => fetchSubtitleBody('invalid'), /无效的字幕/);
    await assert.rejects(() => fetchSubtitleBody('https://s.test/1.json', { fetchFn: async () => new Response('', { status: 500 }) }), /字幕下载失败/);
    assert.deepEqual(await fetchSubtitleBody('https://s.test/1.json', { fetchFn: async () => new Response(JSON.stringify({})) }), []);

    assert.ok(convertBccToSrt([{ from: 3661.5, to: 3662, content: 'A' }, { from: 0, to: 1, content: '  ' }]).includes('01:01:01,500'));
    assert.ok(convertBccToVtt([{ from: 0, to: 1, content: 'B' }, { from: 1, to: 2, content: '' }]).includes('WEBVTT'));
    assert.equal(convertBccToTxt(null), '');

    // buildExternalCommands: PowerShell + av号 + 单流 + -flag 文件名 + 特殊 UA
    globalThis.navigator.userAgent = 'UA`$"\\\'Test';
    const psCmds = buildExternalCommands({ title: '-weird', durlUrl: 'https://d.test/1.mp4', bvid: 'av12345', shell: 'powershell' });
    assert.ok(psCmds.ytdlp.includes('./-weird') && psCmds.ffmpeg.includes('`$'));
    triggerTextDownload('hello', 't.txt');

    // --- page-data.js ---
    // waitForSelector 异步轮询命中与超时返回 null
    setTimeout(() => {
      const delayed = env.doc.createElement('div');
      delayed.className = 'delayed-el';
      env.doc.body.appendChild(delayed);
    }, 10);
    assert.ok(await waitForSelector('.delayed-el', 5, 8));
    assert.equal(await waitForSelector('.never-exists', 1, 5), null);

    // readPlayerQuality 无 DOM 时读取 bilibili_player_settings.setting_config.defquality
    setLSJson('bilibili_player_settings', { setting_config: { defquality: 116 } });
    // 使用临时空 DOM（不含画质菜单）快速测试——先用 0 等待验证 bpx-state-active 分支
    const bpx = env.doc.createElement('div');
    bpx.className = 'bpx-player-ctrl-quality-menu';
    const act = env.doc.createElement('li');
    act.className = 'bpx-state-active';
    act.dataset.value = '80';
    bpx.appendChild(act);
    env.doc.body.appendChild(bpx);
    assert.equal(await readPlayerQuality(), 80);

    // fetchPageInitialState AbortError 重抛 + __NEXT_DATA__ queries[0] 回退
    const abErr = new Error('ab');
    abErr.name = 'AbortError';
    await assert.rejects(() => fetchPageInitialState('', { win: env.win, fetchFn: async () => { throw abErr; } }));
    const nextFallbackHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: { pageProps: { dehydratedState: { queries: [{ state: { status: 'loading', data: {} } }] } } },
    })}</script>`;
    assert.equal((await fetchPageInitialState('', { win: env.win, fetchFn: async () => new Response(nextFallbackHtml) })).status, 'loading');

    // installBangumiXhrInterceptor: !win 触发 fallback、无效 JSON、body.data、body.result
    let fbCalled = 0;
    installBangumiXhrInterceptor(() => {}, () => { fbCalled++; }, null);
    assert.equal(fbCalled, 1);
    const payloads = [];
    installBangumiXhrInterceptor((p) => payloads.push(p), () => {}, env.win);
    const x1 = new env.win.XMLHttpRequest();
    x1.open('GET', 'https://api.bilibili.com/x/player/playurl');
    x1._emitLoad('not-json');
    const x2 = new env.win.XMLHttpRequest();
    x2.open('GET', 'https://api.bilibili.com/x/player/playurl?cid=10');
    x2._emitLoad(JSON.stringify({ data: { quality: 64 } }));
    const x3 = new env.win.XMLHttpRequest();
    x3.open('GET', 'https://api.bilibili.com/pgc/player/web/playurl?ep_id=7');
    x3._emitLoad(JSON.stringify({ result: { quality: 80 } }));
    assert.equal(payloads.length, 2);

    // extractCoverUrls & extractBangumiEpisodes 边界
    assert.deepEqual(extractCoverUrls(null), []);
    const c2 = extractCoverUrls({
      videoData: { pic: 'https://i0.hdslb.com/dup.jpg', pages: [{ page: 9, first_frame: 'https://i0.hdslb.com/dup.jpg' }] },
      seasonInfo: { mediaInfo: { cover: 'https://i0.hdslb.com/sm.jpg' } },
      result: { supplement: { ogv_episode_info: { cover: 'https://i0.hdslb.com/ogv.jpg' } } },
    }, 1);
    assert.equal(c2.length, 3);
    assert.deepEqual(extractBangumiEpisodes(null), []);
    const bg2 = extractBangumiEpisodes({
      seasonInfo: { mediaInfo: { season_id: 5, episodes: [null, { ep_id: 1, cid: 2, badge_info: { text: '会员' }, longTitle: '长标题' }] } },
    });
    assert.equal(bg2.length, 1);
    assert.equal(bg2[0].isVip, true);
  } finally {
    env.restore();
  }
});

// ============================================================================
// 5. src/download/batch-runner.js + src/download/stream-fetcher.js
// ============================================================================
test('batch-runner.js boost: resolveBucketKey, classifyBatchFailure, multi-P expand, cooldown, slowdown->recover, durl seg fail & startUpBatch guards', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1brboost');
  try {
    // resolveBucketKey 全分支
    assert.equal(resolveBucketKey([], 'explicit'), 'explicit');
    const bgItems = Object.assign([{ cid: 1 }], { isBangumi: true, seasonId: 55 });
    assert.equal(resolveBucketKey(bgItems), 'bg-55');
    assert.equal(resolveBucketKey([{ seasonId: 66 }]), 'bg-66');
    assert.equal(resolveBucketKey([], '', { videoData: { ugc_season: { id: 77 } } }), '77');
    assert.equal(resolveBucketKey([{ bvid: 'BV1x' }]), 'bv-BV1x');
    assert.equal(resolveBucketKey([], '', { videoData: { bvid: 'BV1s' } }), 'bv-BV1s');
    assert.ok(resolveBucketKey([], '', {}).startsWith('batch-'));

    // classifyBatchFailure 全分支
    assert.equal(classifyBatchFailure({ code: ERROR_CODES.VIP_ONLY }).kind, 'vip');
    assert.equal(classifyBatchFailure({ code: -1, message: '需大会员' }).kind, 'vip');
    assert.equal(classifyBatchFailure({ riskSignal: true }).kind, 'risk');
    assert.equal(classifyBatchFailure({ code: ERROR_CODES.RISK_BLOCKED }).kind, 'risk');
    assert.equal(classifyBatchFailure({ code: -352 }).kind, 'risk');
    assert.equal(classifyBatchFailure({ code: -1, message: '请求频繁' }).kind, 'risk');
    assert.equal(classifyBatchFailure({ code: ERROR_CODES.INVALID_RESPONSE }).kind, 'single_invalid');
    assert.equal(classifyBatchFailure({ code: -500, message: 'other' }).kind, 'network_or_other');

    const bs = createBatchState();
    const rt = createRuntimeState();
    rt.splitGap = 0;

    // busy / empty (含 fromListing) / tab-lock denied
    bs.running = true;
    assert.equal((await runBatchQueue([{ cid: 1 }], 'b', { bs, rt })).busy, true);
    assert.equal((await runBatchQueue([], 'b', { bs, rt, fromListing: true })).empty, true);
    assert.equal(bs.running, false);

    globalThis.navigator.locks = { request: (_n, _o, cb) => Promise.resolve(cb(null)) };
    assert.equal((await runBatchQueue([{ cid: 1 }], 'b', { bs, rt })).locked, true);
    assert.equal((await startUpBatch({ bs, rt, mid: 1 })).locked, true);
    delete globalThis.navigator.locks;

    // 接近到期的冷却键 -> 自然倒计时结束并继续完成下载
    const coolBucket = 'cool-finish';
    setLSJson(`${STORAGE_KEYS.BATCH_COOL_PREFIX}${coolBucket}`, Date.now() - LIMITS.BATCH_COOL_MS + 25);
    const vMp4 = makeMiniMp4(1, new Uint8Array([1, 2, 3, 4]));
    const aMp4 = makeMiniMp4(2, new Uint8Array([5, 6, 7, 8]));

    let durlCall = 0;
    const fetchMulti = async (url) => {
      const s = String(url);
      if (s.includes('/pagelist?bvid=BV1mp')) {
        return new Response(JSON.stringify({ code: 0, data: [{ cid: 301, page: 1, part: 'P1' }, { cid: 302, page: 2, part: 'P2' }] }));
      }
      if (s.includes('/pagelist?bvid=BV1err')) throw new Error('pagelist err');
      if (s.includes('cid=301') || s.includes('cid=302') || s.includes('cid=303')) {
        return new Response(JSON.stringify({
          code: 0,
          data: {
            quality: 80,
            dash: {
              video: [{ id: 80, codecid: 7, baseUrl: 'https://v.test/v.m4s' }],
              audio: [{ id: 30251, baseUrl: 'https://a.test/a.m4s' }],
              flac: { audio: { id: 30251, baseUrl: 'https://a.test/f.m4s' } },
            },
          },
        }));
      }
      if (s.includes('cid=401') || s.includes('cid=402')) {
        return new Response(JSON.stringify({ code: -799, message: 'rate limit' }));
      }
      if (s.includes('cid=501')) {
        return new Response(JSON.stringify({ code: 0, data: { quality: 80, durl: [{ url: 'https://d.test/ok.mp4' }, { url: 'ftp://bad-seg' }] } }));
      }
      if (s.includes('cid=502')) {
        durlCall++;
        return new Response(JSON.stringify({ code: 0, data: { quality: 80, durl: [{ url: 'ftp://bad-1' }] } }));
      }
      if (s.includes('a.test')) return new Response(aMp4, { status: 200, headers: { 'content-length': String(aMp4.length) } });
      return new Response(vMp4, { status: 200, headers: { 'content-length': String(vMp4.length) } });
    };

    // 预标记 cid=302 已下载 -> 测试跳过；cid=401/402 两次风控触发 slowdown，随后 cid=303 成功恢复 normal！
    markCidDone(coolBucket, 302);
    const rMix = await runBatchQueue(
      [
        { aid: 1, bvid: 'BV1mp', chk: 1, title: 'MultiP' },
        { aid: 2, bvid: 'BV1err', chk: 1, title: 'NoCid' },
        { aid: 3, bvid: 'BV1r1', cid: 401, title: 'Risk1' },
        { aid: 4, bvid: 'BV1r2', cid: 402, title: 'Risk2' },
        { aid: 5, bvid: 'BV1rec', cid: 303, title: 'Recover' },
        { aid: 6, bvid: 'BV1df', cid: 501, title: 'DurlSegFail' },
      ],
      coolBucket,
      { bs, rt, fetchFn: fetchMulti, skipTabLock: true, skipDirPicker: true, sleepFn: async () => {}, qn: 80, prefAudio: 'flac' }
    );
    assert.equal(rMix.summary.skip, 1);
    assert.equal(rMix.summary.ok, 3);
    assert.equal(rMix.summary.fail, 3);

    // 多段 durl 在第 2 段触发取消（覆盖 cancelledSeg 路径，0 延迟）
    const rDurlCancel = await runBatchQueue(
      [{ aid: 7, bvid: 'BV1dc', cid: 509, title: 'DurlCancel' }],
      'b-dc',
      {
        bs,
        rt,
        skipTabLock: true,
        skipDirPicker: true,
        sleepFn: async () => {},
        qn: 80,
        fetchFn: async (u) => {
          const s = String(u);
          if (s.includes('/playurl')) {
            return new Response(JSON.stringify({ code: 0, data: { quality: 80, durl: [{ url: 'https://d.test/s1.mp4' }, { url: 'https://d.test/s2.mp4' }] } }));
          }
          if (s.includes('s2.mp4')) {
            cancelActiveBatch(bs);
            const e = new Error('aborted');
            e.name = 'AbortError';
            throw e;
          }
          return new Response(vMp4, { status: 200, headers: { 'content-length': String(vMp4.length) } });
        },
      }
    );
    assert.equal(rDurlCancel.cancelled, true);

    // 连续 4 次单集 INVALID_RESPONSE 不应误触发批量冷却（S6 隔离验证）
    const r3DownFail = await runBatchQueue(
      [
        { aid: 1, bvid: 'BV1f1', cid: 502, title: 'F1' },
        { aid: 2, bvid: 'BV1f2', cid: 502, title: 'F2' },
        { aid: 3, bvid: 'BV1f3', cid: 502, title: 'F3' },
        { aid: 4, bvid: 'BV1f4', cid: 502, title: 'F4' },
      ],
      'b-3dfail',
      { bs, rt, fetchFn: fetchMulti, skipTabLock: true, skipDirPicker: true, forceRedownload: true, sleepFn: async () => {}, qn: 80 }
    );
    assert.equal(r3DownFail.summary.fail, 4);

    // 连续 3 次 playurl 风控失败触发 cooldown 并提前 break
    const r3Risk = await runBatchQueue(
      [
        { aid: 1, bvid: 'BV1k1', cid: 401, title: 'K1' },
        { aid: 2, bvid: 'BV1k2', cid: 401, title: 'K2' },
        { aid: 3, bvid: 'BV1k3', cid: 401, title: 'K3' },
      ],
      'b-3risk',
      { bs, rt, fetchFn: fetchMulti, skipTabLock: true, skipDirPicker: true, forceRedownload: true, sleepFn: async () => {}, qn: 80 }
    );
    assert.equal(r3Risk.summary.fail, 3);

    // startCollectionBatch 非空直接调用
    const rCol = await startCollectionBatch({
      bs,
      rt,
      items: [{ aid: 1, bvid: 'BV1col', cid: 303, title: 'Col1' }],
      fetchFn: fetchMulti,
      skipTabLock: true,
      skipDirPicker: true,
      forceRedownload: true,
      sleepFn: async () => {},
      qn: 80,
      audioOnly: true,
      prefAudio: 'flac',
    });
    assert.equal(rCol.ok, true);

    // togglePauseBatch 双向切换 + cancelActiveBatch
    beginBatchOperation('running', bs);
    assert.equal(togglePauseBatch(bs), true);
    assert.equal(togglePauseBatch(bs), false);
    cancelActiveBatch(bs);
    finishBatchOperation(bs);

    // startUpBatch: busy / empty / cool / cancel during listing / confirmFn true handoff
    bs.running = true;
    assert.equal((await startUpBatch({ bs, mid: 1 })).busy, true);
    bs.running = false;

    const upEmpty = await startUpBatch({
      bs,
      rt,
      mid: 901,
      skipTabLock: true,
      sleepFn: async () => {},
      fetchFn: async () => new Response(JSON.stringify({ code: 0, data: { list: { vlist: [] }, page: { count: 0 } } })),
    });
    assert.equal(upEmpty.empty, true);

    setLSJson(`${STORAGE_KEYS.UPLIST_COOL_PREFIX}902`, Date.now());
    const upCool = await startUpBatch({
      bs,
      rt,
      mid: 902,
      skipTabLock: true,
      sleepFn: async () => {},
      fetchFn: async () => new Response(JSON.stringify({ code: -799 })),
    });
    assert.equal(upCool.cool, true);

    const upCancel = await startUpBatch({
      bs,
      rt,
      mid: 903,
      skipTabLock: true,
      sleepFn: async () => {},
      fetchFn: async () => {
        cancelActiveBatch(bs);
        return new Response(JSON.stringify({ code: 0, data: { list: { vlist: [] }, page: { count: 0 } } }));
      },
    });
    assert.equal(upCancel.cancelled, true);

    const upConfirmOk = await startUpBatch({
      bs,
      rt,
      mid: 904,
      skipTabLock: true,
      skipDirPicker: true,
      sleepFn: async () => {},
      confirmFn: () => true,
      qn: 80,
      fetchFn: async (u) => {
        const s = String(u);
        if (s.includes('/arc/search')) {
          return new Response(JSON.stringify({ code: 0, data: { list: { vlist: [{ aid: 1, bvid: 'BV1u9', title: 'U9' }] }, page: { count: 50 } } }));
        }
        if (s.includes('/pagelist')) {
          return new Response(JSON.stringify({ code: 0, data: [{ cid: 303, page: 1, part: 'P1' }] }));
        }
        return fetchMulti(u);
      },
    });
    assert.equal(upConfirmOk.ok, true);
  } finally {
    env.restore();
  }
});

test('stream-fetcher.js boost: invalid URL, spillDir resume & fallback, non-stream arrayBuffer, 200 reset, 500 exhaust, truncated, noHold & integrity cap', async () => {
  const env = installMiniDomEnv();
  try {
    const rt = createRuntimeState();
    assert.equal((await fetchStreamWithResume('ftp://invalid')).ok, false);

    // 1) spillDir 断点续传（existing.size >= prevBytes -> Range 206 -> 完成后清断点）
    const dir = makeFakeDir(false);
    dir.files.set('resume.mp4', [new Uint8Array([1, 2, 3, 4])]);
    savePartialBytes(buildPartialKey('own1', 'resume.mp4'), 4);
    let sawRange = '';
    const rResume = await fetchStreamWithResume(
      'https://cdn.test/resume.mp4',
      () => {},
      {
        rt,
        spillTo: dir,
        spillName: 'resume.mp4',
        partialOwner: 'own1',
        fetchFn: async (_u, init) => {
          sawRange = init.headers.Range || '';
          return {
            ok: true,
            status: 206,
            headers: new Headers({ 'content-range': 'bytes 4-7/8', etag: '"e1"', 'last-modified': 'Mon' }),
            arrayBuffer: async () => new Uint8Array([5, 6, 7, 8]).buffer,
          };
        },
      }
    );
    assert.equal(rResume.ok, true);
    assert.equal(rResume.spilled, true);
    assert.equal(sawRange, 'bytes=4-');

    // 2) spillDir getFileHandle 抛出异常时优雅降级内存 + 非流式 arrayBuffer 返回
    const brokenDir = { async getFileHandle() { throw new Error('perm'); } };
    const rMem = await fetchStreamWithResume('https://cdn.test/a.mp4', () => {}, {
      rt,
      spillTo: brokenDir,
      spillName: 'a.mp4',
      fetchFn: async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': '3' }),
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      }),
    });
    assert.equal(rMem.ok, true);
    assert.equal(rMem.u8.length, 3);

    // 3) Range 请求后服务端返回 200（不支持 Range）复位重接 + noHold=true 返回 Blob
    let callN = 0;
    const r200Reset = await fetchStreamWithResume(
      { url: 'https://cdn.test/b.mp4', size: 6 },
      () => {},
      {
        rt,
        noHold: true,
        maxAttempts: 2,
        fetchFn: async () => {
          callN++;
          if (callN === 1) {
            // 首次返回截断流（3/6 字节），触发续传
            return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-length': '6', etag: '"e2"' } });
          }
          // 二次带 Range 但返回 200 全量 -> 走复位分支
          return new Response(new Uint8Array([1, 2, 3, 4, 5, 6]), { status: 200, headers: { 'content-length': '6' } });
        },
      }
    );
    assert.equal(r200Reset.ok, true);
    assert.ok(r200Reset.blob instanceof Blob);

    // 4) 403 + onRefreshUrl 返回空 -> 抛出 HTTP 403 并结束
    const r403 = await fetchStreamWithResume('https://cdn.test/403.mp4', null, {
      rt,
      maxAttempts: 1,
      onRefreshUrl: async () => null,
      fetchFn: async () => new Response('no', { status: 403 }),
    });
    assert.equal(r403.ok, false);

    // 5) 500 耗尽重试且带 writable：received=0 时 abort；received>0 时 close 并 savePartialBytes
    const dirZero = makeFakeDir(false);
    const r500z = await fetchStreamWithResume('https://cdn.test/500.mp4', null, {
      rt,
      maxAttempts: 1,
      spillTo: dirZero,
      spillName: 'z.mp4',
      partialOwner: 'o',
      fetchFn: async () => new Response('err', { status: 500 }),
    });
    assert.equal(r500z.ok, false);
    assert.equal(dirZero.aborted, 1);

    const dirPart = makeFakeDir(false);
    const r500p = await fetchStreamWithResume({ url: 'https://cdn.test/500p.mp4', size: 10 }, null, {
      rt,
      maxAttempts: 1,
      spillTo: dirPart,
      spillName: 'p.mp4',
      partialOwner: 'o2',
      fetchFn: async () => new Response(new Uint8Array([1, 2]), { status: 200, headers: { 'content-length': '10' } }),
    });
    assert.equal(r500p.ok, false);
    assert.equal(getPartialBytes(buildPartialKey('o2', 'p.mp4')), 2);

    // 6) 跨 CDN 续传校验不一致达到 3 次上限中止
    let misStep = 0;
    const rMis = await fetchStreamWithResume(
      { url: 'https://cdn.test/mis.mp4', size: 8 },
      null,
      {
        rt,
        maxAttempts: 1,
        fetchFn: async (_u, init) => {
          misStep++;
          if (!init.headers.Range) {
            return new Response(new Uint8Array([1, 2]), { status: 200, headers: { 'content-length': '8', etag: '"v1"' } });
          }
          return new Response(new Uint8Array([3, 4]), { status: 206, headers: { 'content-range': 'bytes 2-3/99', etag: '"v2"' } });
        },
      }
    );
    assert.equal(rMis.ok, false);
  } finally {
    env.restore();
  }
});

// ============================================================================
// 6. Persistence: opfs-temp.js, nomerge-store.js, partial-store.js, batch-ledger.js, history-store.js
// ============================================================================
test('persistence boost: opfs-temp, nomerge-store, partial-store, batch-ledger & history-store edge branches', async () => {
  const env = installMiniDomEnv();
  try {
    // --- opfs-temp.js ---
    delete globalThis.navigator.storage;
    assert.equal(hasOpfsSupport(), false);
    assert.equal(await sweepStaleOpfsFiles(), 0);
    assert.equal(await writePartsToOpfs([new Uint8Array([1])]), null);

    const activeName = 'bhactive1.mp4';
    const fakeRoot = makeFakeOpfsRoot({
      entries: [
        { name: 'unrelated.txt', kind: 'file', getFile: async () => ({ lastModified: 0 }) },
        { name: activeName, kind: 'file', getFile: async () => ({ lastModified: 0 }) },
        { name: 'bhdir1.mp4', kind: 'directory' },
        { name: 'bhfresh1.mp4', kind: 'file', getFile: async () => ({ lastModified: Date.now() }) },
        { name: 'bhstale1.mp4', kind: 'file', getFile: async () => ({ lastModified: 0 }) },
        { name: 'bherr1.mp4', kind: 'file', getFile: async () => { throw new Error('io'); } },
      ],
    });
    globalThis.navigator.storage = { getDirectory: async () => fakeRoot };
    assert.equal(hasOpfsSupport(), true);

    const tok = registerOpfsLease(fakeRoot, activeName, 60_000);
    assert.equal(retainOpfsLease(tok), true);
    assert.equal(retainOpfsLease('nonexistent'), false);
    assert.equal(getActiveOpfsLeaseCount() >= 1, true);
    assert.equal(await sweepStaleOpfsFiles(1000), 1); // 仅移除 bhstale1.mp4
    assert.equal(releaseOpfsLease(tok, 0), false); // refs 2 -> 1
    assert.equal(releaseOpfsLease(tok, 0), true);  // refs 1 -> 0 立即清理
    assert.equal(releaseOpfsLease(tok, 0), false); // 已移除幂等

    // scheduleOpfsRemoval + writePartsToOpfs consumeParts & abort & write error
    scheduleOpfsRemoval(fakeRoot, 'bhsched.mp4', 5);
    await tick(20);
    let vidRel = false;
    const wParts = [new Uint8Array([1, 2]), new Uint8Array([3, 4])];
    const wRes = await writePartsToOpfs(wParts, {
      vCut: 1,
      consumeParts: true,
      onProgress: () => {},
      onVideoReleased: () => { vidRel = true; },
    });
    assert.equal(vidRel, true);
    assert.equal(wParts[0], null);
    wRes.release(10);
    await tick(25);

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(() => writePartsToOpfs([new Uint8Array([1])], { signal: ac.signal }), /已取消/);

    globalThis.navigator.storage = { getDirectory: async () => makeFakeOpfsRoot({ failWrite: true }) };
    await assert.rejects(() => writePartsToOpfs([new Uint8Array([1])]), /opfs write fail/);
    delete globalThis.navigator.storage;

    // --- nomerge-store.js ---
    const rt = createRuntimeState();
    assert.equal(isNoMergeRememberedSync('', rt), false);
    await markNoMerge('', rt);
    await forgetNoMerge('', rt);
    // 写入 >200 条触发 pruneMap 淘汰最旧项
    const bigMap = {};
    for (let i = 0; i < 205; i++) bigMap[`k${i}`] = i + 1;
    setLSJson(STORAGE_KEYS.NOMERGE, bigMap);
    await markNoMerge('001_new_ep', rt);
    assert.equal(Object.keys(getLSJson(STORAGE_KEYS.NOMERGE, {})).length <= 200, true);

    // 仅存在 IndexedDB 中时，isNoMergeRemembered 通过 IDB 命中并回填 rt.noMerge
    await clearAllNoMerge(rt);
    await idbWrite('nomerge_map', { '002_idb_ep': Date.now(), keep_other: Date.now() });
    assert.equal(await isNoMergeRemembered('002_idb_ep', rt), true);
    assert.equal(await isNoMergeRemembered('no_such_ep', rt), false);

    // localStorage 满时 markNoMerge 降级 slim LS + IDB
    env.ls._setFailOnSet(() => { const e = new Error('q'); e.name = 'QuotaExceededError'; throw e; });
    await markNoMerge('003_quota_ep', rt);
    env.ls._setFailOnSet(null);

    // forgetNoMerge 同时清理 SS / LS / IDB（含保留其他项与清空分支）
    setSSJson(STORAGE_KEYS.NOMERGE, { '002_idb_ep': 1, stay: 2 });
    setLSJson(STORAGE_KEYS.NOMERGE, { '002_idb_ep': 1, stay: 2 });
    await forgetNoMerge('002_idb_ep', rt);
    assert.equal(getSSJson(STORAGE_KEYS.NOMERGE).stay, 2);
    await forgetNoMerge('stay', rt);
    await forgetNoMerge('keep_other', rt);
    await clearAllNoMerge(rt);

    // --- partial-store.js ---
    assert.equal(buildPartialKey('', 'a.mp4'), 'a.mp4');
    assert.equal(getPartialBytes(''), 0);
    assert.equal(savePartialBytes('', 10), false);
    assert.equal(savePartialBytes('k', 0), false);
    assert.equal(clearPartialBytes(''), false);
    assert.equal(clearPartialBytes('missing'), false);
    // 兼容旧单条格式 { name, bytes }
    setLSJson(STORAGE_KEYS.PARTIAL, { name: 'legacy.mp4', bytes: 777 });
    assert.equal(getPartialBytes('legacy.mp4'), 777);
    // 数字格式 + 过期条目自动剔除 + 清除最后一条触发 removeLS
    setLSJson(STORAGE_KEYS.PARTIAL, {
      numKey: 333,
      expiredKey: { bytes: 999, ts: Date.now() - LIMITS.PARTIAL_TTL_MS - 1000 },
    });
    assert.equal(getPartialBytes('numKey'), 333);
    assert.equal(getPartialBytes('expiredKey'), 0);
    assert.equal(clearPartialBytes('numKey'), true);
    clearAllPartials();

    // --- batch-ledger.js ---
    const rel = getRelatedBucketKeys('p1', {
      videoData: { ugc_season: { id: 10 }, owner: { mid: 20 }, videos: 3, bvid: 'BV1mp' },
      seasonInfo: { mediaInfo: { season_id: 30 } },
    });
    assert.ok(rel.includes('10') && rel.includes('up20') && rel.includes('mp-BV1mp') && rel.includes('bg-30'));
    assert.equal(markCidDone(null, 1), false);
    assert.equal(unmarkCidDone(null, 1), false);
    assert.equal(unmarkCidDone('no-bucket', 1), false);
    // >120 个桶触发 LRU 淘汰
    const manyBuckets = {};
    for (let i = 0; i < LIMITS.LEDGER_MAX_BUCKETS + 3; i++) {
      manyBuckets[`b${i}`] = { cids: [i + 1], ts: i + 1 };
    }
    setLSJson(STORAGE_KEYS.BATCH_DONE, manyBuckets);
    markCidDone('b-newest', 9999);
    assert.equal(getBucketCids('b-newest')[0], 9999);
    // 单桶超 5000 cid 截断 + unmarkCidDone 保留剩余 + removeCidFromAllBuckets 部分移除
    setLSJson(STORAGE_KEYS.BATCH_DONE, {
      bigb: { cids: Array.from({ length: LIMITS.LEDGER_MAX_CIDS_PER_BUCKET }, (_, i) => i + 1), ts: Date.now() },
    });
    markCidDone('bigb', 999999);
    assert.equal(getBucketCids('bigb').length, LIMITS.LEDGER_MAX_CIDS_PER_BUCKET);
    assert.equal(unmarkCidDone('bigb', 999999), true);
    assert.equal(removeCidFromAllBuckets(2), true);
    assert.equal(clearBucketKeys(['bigb', 'none']), true);

    // --- history-store.js ---
    clearHistory();
    assert.equal(addHistoryRecord(null), null);
    // 超过 20KB 触发 sliceCompactMirror 裁剪循环
    for (let i = 0; i < 65; i++) {
      addHistoryRecord({
        bvid: i === 0 ? 'av12345' : `BV1h${i}`,
        cid: i + 1,
        title: `标题_${'X'.repeat(190)}_${i}`,
        up: 'U'.repeat(70),
        bucketKey: i < 5 ? 'bk1' : 'bk2',
        ts: i < 3 ? Date.now() - 10 * 86400 * 1000 : Date.now(),
      });
    }
    assert.ok(getLS(STORAGE_KEYS.HISTORY_V2).length <= 20 * 1024);
    assert.equal(searchHistory({ bucketKey: 'bk1', limit: 2 }).length, 2);
    assert.equal(deleteHistoryItem('nonexistent'), false);
    const firstId = listHistory()[0].id;
    assert.equal(deleteHistoryItem(firstId, { syncLedger: false }), true);
    assert.ok(clearHistory({ olderThanDays: 5 }) >= 1);
    assert.ok(clearHistory({ bucketKey: 'bk1' }) >= 1);

    // hydrateHistoryFromIdb 合并 IDB 与 LS
    await idbWrite('bh_history_full_v35', [{ id: 'from_idb', bvid: 'BV1idb', cid: 888, title: 'IDB', ts: Date.now() }]);
    const hydrated = await hydrateHistoryFromIdb();
    assert.ok(hydrated.some((x) => x.id === 'from_idb'));

    // importHistoryJson 异常与数组输入与 replace 模式
    assert.throws(() => importHistoryJson('{bad'), /无效的 JSON/);
    assert.throws(() => importHistoryJson('{}'), /缺少 items/);
    const impArr = importHistoryJson(
      [{ bvid: 'BV1arr', cid: 777, title: 'Arr', bucketKey: 'bk-imp', url: 'https://bilibili.com/video/BV1arr' }],
      { mode: 'replace' }
    );
    assert.equal(impArr.total, 1);
    assert.equal(isCidDone('bk-imp', 777), true);
    assert.ok(exportHistoryJson().includes('BV1arr'));
  } finally {
    clearHistory();
    releaseAllOpfsLeases();
    env.restore();
  }
});

// ============================================================================
// 7. Media: mp4-muxer.js, ffmpeg-client.js
// ============================================================================
test('media boost: mp4-muxer 64bit/enc/fmp4-no-tfdt/co64 & ffmpeg-client errors', async () => {
  const env = installMiniDomEnv();
  const prevWorker = globalThis.Worker;
  const prevFetch = globalThis.fetch;
  try {
    // --- mp4-muxer.js ---
    // 64 位扩展盒（size === 1）+ 深度超限 depth > 8
    const extBox = new Uint8Array(20);
    const dvExt = new DataView(extBox.buffer);
    dvExt.setUint32(0, 1);
    extBox.set([0x66, 0x72, 0x65, 0x65], 4); // 'free'
    dvExt.setUint32(8, 0);
    dvExt.setUint32(12, 20);
    assert.equal(scanBoxes(extBox)[0].hdr, 16);
    assert.equal(hasEncryptedBox(extBox, 0, extBox.length, 9), false);

    // stsd 内直接 encv 与 avc1+78B 偏移内嵌 sinf 与 mp4a+28B 偏移内嵌 sinf
    const sinf = makeBox('sinf', new Uint8Array(4));
    const stsdEncv = makeBox('stsd', concatBytes(new Uint8Array(8), makeBox('encv', new Uint8Array(8))));
    assert.equal(hasEncryptedBox(stsdEncv), true);
    const stsdAvcSinf = makeBox('stsd', concatBytes(new Uint8Array(8), makeBox('avc1', concatBytes(new Uint8Array(78), sinf))));
    assert.equal(hasEncryptedBox(stsdAvcSinf), true);
    const stsdMp4aSinf = makeBox('stsd', concatBytes(new Uint8Array(8), makeBox('mp4a', concatBytes(new Uint8Array(28), sinf))));
    assert.equal(hasEncryptedBox(stsdMp4aSinf), true);

    // no-trak & no-mdat 错误路径
    const onlyMoov = makeBox('moov', makeBox('free', new Uint8Array(4)));
    assert.equal(muxMp4(onlyMoov, onlyMoov).why, 'no-trak');
    const noMdat = makeBox('moov', concatBytes(makeBox('mvhd', new Uint8Array(100)), makeBox('trak', makeBox('tkhd', new Uint8Array(84)))));
    assert.equal(muxMp4(noMdat, noMdat).why, 'no-mdat');

    // 标准 MP4 使用 co64 + 无 ftyp（自动生成默认 ftyp）+ vTrackId=2（音频自动分 trackId=1）+ wantParts=false 返回 Blob
    const makeCo64Mp4 = (trackId, payload) => {
      const mvhd = makeBox('mvhd', (() => { const u = new Uint8Array(112); u[0] = 1; return u; })());
      const tkhd = makeBox('tkhd', (() => { const u = new Uint8Array(96); u[0] = 1; new DataView(u.buffer).setUint32(20, trackId); return u; })());
      const co64 = makeBox('co64', (() => {
        const u = new Uint8Array(16);
        const dv = new DataView(u.buffer);
        dv.setUint32(4, 1);
        return u;
      })());
      const moov = makeBox('moov', concatBytes(mvhd, makeBox('trak', concatBytes(tkhd, makeBox('mdia', makeBox('minf', makeBox('stbl', co64)))))));
      const mdat = makeBox('mdat', payload);
      const full = concatBytes(moov, mdat);
      const off = moov.length + 8;
      for (let i = 0; i < full.length - 16; i++) {
        if (full[i] === 0x63 && full[i + 1] === 0x6f && full[i + 2] === 0x36 && full[i + 3] === 0x34) {
          new DataView(full.buffer).setUint32(i + 16, off);
          break;
        }
      }
      return full;
    };
    const co64Res = muxMp4(makeCo64Mp4(2, new Uint8Array([1, 2])), makeCo64Mp4(2, new Uint8Array([3, 4])));
    assert.equal(co64Res.ok, true);
    assert.ok(co64Res.blob instanceof Blob);

    // fMP4 无 tfdt（走非交织分支）+ trun data-offset-present + 中间 extra box + mdhd ver 1 + wantParts=false
    const makeNoTfdtFmp4 = (trackId, includeExtra) => {
      const mvhd = makeBox('mvhd', new Uint8Array(100));
      const tkhd = makeBox('tkhd', (() => { const u = new Uint8Array(84); new DataView(u.buffer).setUint32(12, trackId); return u; })());
      const mdhd = makeBox('mdhd', (() => { const u = new Uint8Array(28); u[0] = 1; new DataView(u.buffer).setUint32(20, 90000); return u; })());
      const trak = makeBox('trak', concatBytes(tkhd, makeBox('mdia', mdhd)));
      const mvex = makeBox('mvex', makeBox('trex', (() => { const u = new Uint8Array(24); new DataView(u.buffer).setUint32(4, trackId); return u; })()));
      const moov = makeBox('moov', concatBytes(mvhd, trak, mvex));
      const tfhd = makeBox('tfhd', (() => { const u = new Uint8Array(8); new DataView(u.buffer).setUint32(4, trackId); return u; })());
      const trun = makeBox('trun', (() => {
        const u = new Uint8Array(12);
        u[3] = 0x01; // data-offset-present
        new DataView(u.buffer).setUint32(8, 32);
        return u;
      })());
      const moof = makeBox('moof', makeBox('traf', concatBytes(tfhd, trun)));
      const extra = includeExtra ? makeBox('free', new Uint8Array(4)) : new Uint8Array(0);
      const mdat = makeBox('mdat', new Uint8Array([9, 8, 7]));
      return concatBytes(moov, moof, extra, mdat);
    };
    const fRes = muxMp4(makeNoTfdtFmp4(1, true), makeNoTfdtFmp4(1, false), { metadata: { title: 'F' } });
    assert.equal(fRes.ok, true);
    assert.ok(fRes.blob instanceof Blob);

    // --- ffmpeg-client.js ---
    const cli = new FFmpegClient();
    cli.worker = { postMessage() { throw new Error('post throw'); }, terminate() {} };
    await assert.rejects(() => cli.writeFile('a', [1, 2]), /post throw/);
    cli.loaded = true;
    assert.equal(await cli.load({}), true);
    cli.terminate();

    const rtFf = createRuntimeState();
    await assert.rejects(() => loadFfmpeg(rtFf), /未找到扩展资源/);
    rtFf.extBaseUrl = 'chrome-extension://x/';
    globalThis.fetch = async () => new Response('err', { status: 404 });
    await assert.rejects(() => loadFfmpeg(rtFf), /加载资源失败/);

    // OOM 超出 wasmRetryMax 时不重试；对象 ERROR 载荷解包
    class ObjErrWorker {
      postMessage(msg) {
        queueMicrotask(() => {
          if (msg.type === 'EXEC') this.onmessage?.({ data: { id: msg.id, type: 'ERROR', data: { message: 'Out of memory' } } });
          else this.onmessage?.({ data: { id: msg.id, type: msg.type, data: true } });
        });
      }
      terminate() {}
    }
    globalThis.Worker = ObjErrWorker;
    globalThis.fetch = async () => new Response(new Uint8Array([1]), { status: 200 });
    rtFf.wasmRetryMax = 1;
    await assert.rejects(() => mergeWithFfmpeg(new Uint8Array([1, 2]), new Uint8Array([3, 4]), rtFf), /Out of memory/);
    revokeFfmpegCoreUrls(rtFf);
    terminateFfmpeg(rtFf);
  } finally {
    globalThis.Worker = prevWorker;
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

// ============================================================================
// 8. Shared + State + Bridge + Popup 全量小分支收口
// ============================================================================
test('shared, state, bridge & popup boost: storage errors/IDB fail, utils, filename, batch-store, runtime-store, page-bridge & popup', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1misc001');
  const prevIdb = globalThis.indexedDB;
  try {
    // --- storage.js ---
    assert.equal(setLSJson('circ', (() => { const o = {}; o.s = o; return o; })()), false);
    assert.equal(setSSJson('circ', (() => { const o = {}; o.s = o; return o; })()), false);
    // 非 quota 错误返回 false；NS_ERROR / code 22 / code 1014 / /quota/i 识别
    for (const errObj of [
      Object.assign(new Error('non-quota'), { name: 'SecurityError' }),
      Object.assign(new Error('x'), { name: 'NS_ERROR_DOM_QUOTA_REACHED' }),
      Object.assign(new Error('x'), { code: 22 }),
      Object.assign(new Error('x'), { code: 1014 }),
      new Error('storage quota exceeded'),
    ]) {
      env.ls._setFailOnSet(() => { throw errObj; });
      assert.equal(setLS('k_err', 'v'), false);
    }
    env.ls._setFailOnSet(null);

    // storage get/remove/list 抛出异常时的 catch 返回
    const brokenStore = { getItem() { throw new Error('e'); }, setItem() { throw new Error('e'); }, removeItem() { throw new Error('e'); }, get length() { throw new Error('e'); } };
    globalThis.localStorage = brokenStore;
    globalThis.sessionStorage = brokenStore;
    assert.equal(getLS('a', 'fb'), 'fb');
    assert.equal(removeLS('a'), false);
    assert.equal(getSS('a', 'fb'), 'fb');
    assert.equal(setSS('a', '1'), false);
    assert.equal(removeSS('a'), false);
    assert.deepEqual(listLSKeys('a'), []);
    globalThis.localStorage = env.ls;
    globalThis.sessionStorage = env.ss;

    // IDB 错误路径（onerror / indexedDB undefined / transaction throw）
    env.idb._setForceError(true);
    assert.equal(await idbRead('k'), null);
    assert.equal(await idbWrite('k', 1), false);
    env.idb._setForceError(false);

    globalThis.indexedDB = {
      open() {
        const req = {};
        queueMicrotask(() => {
          req.result = { objectStoreNames: { contains: () => true }, close() {}, transaction() { throw new Error('tx boom'); } };
          req.onsuccess?.();
        });
        return req;
      },
    };
    assert.equal(await idbRead('k'), null);
    assert.equal(await idbWrite('k', 1), false);

    globalThis.indexedDB = undefined;
    assert.equal(await idbRead('k'), null);
    assert.equal(await idbWrite('k', 1), false);
    globalThis.indexedDB = env.idb;

    // sweepLegacyCookies 无 cookie 时早返回 0
    assert.equal(sweepLegacyCookies(), 0);

    // --- utils.js ---
    assert.equal(esc(null), '');
    assert.equal(formatBytes(0), '未知大小');
    assert.equal(formatBytes(500), '500B');
    assert.equal(formatBytes(2048), '2.00KB');
    assert.equal(formatBytes(2 * 1024 * 1024), '2.00MB');
    assert.equal(formatBytes(2 * 1024 * 1024 * 1024), '2.00GB');
    assert.equal(formatSpeed(0), '0 B/s');
    assert.equal(formatSpeed(500), '500 B/s');
    assert.equal(formatSpeed(2048), '2.0 KB/s');
    assert.equal(formatSpeed(2 * 1024 * 1024), '2.00 MB/s');
    assert.equal(formatDuration(3661), '1时1分1秒');
    assert.equal(formatDuration(65), '1分5秒');
    assert.equal(formatDuration(5), '5秒');
    assert.equal(safeJsonParse('{bad', 'fb'), 'fb');
    assert.equal(safeJsonParse(null, 'fb'), 'fb');
    assert.deepEqual(decodeJsonParam(encodeURIComponent('{"a":1}')), { a: 1 });
    assert.equal(decodeJsonParam('%E0%A4%A', 'fb'), 'fb');
    assert.equal(normalizeHttpsUrl(''), '');
    assert.equal(normalizeHttpsUrl('//a.b/c'), 'https://a.b/c');
    assert.equal(normalizeHttpsUrl('http://a.b/c'), 'https://a.b/c');
    assert.equal(redactUrl('not-a-url'), 'not-a-url');
    assert.ok(redactUrl('https://user:pass@a.b/x?token=secret#sig=abc!').includes('***'));
    assert.ok(redactUrl('https://[bad-url/?token=sec123.').includes('***'));
    assert.equal(redactText(null), '');
    assert.equal(redactText(''), '');
    assert.equal(isBilibiliHost({ hostname: 'space.bilibili.com' }), true);
    assert.equal(isVideoPath({ pathname: '/video/BV1abc' }), true);
    assert.equal(isBangumiPath({ pathname: '/bangumi/play/ep1' }), true);
    assert.equal(isSpaceHost({ hostname: 'space.bilibili.com' }), true);
    assert.equal(isCheesePath({ pathname: '/cheese/play/ep1' }), true);
    assert.equal(isOomErrorMessage('Allocation failed'), true);
    assert.ok(hashShort('abc').length > 0);
    await sleep(1);
    const acSleep = new AbortController();
    let ticks = 0;
    const pSleep = cancellableSleep(30, { tickMs: 10, signal: acSleep.signal, onTick: () => { ticks++; acSleep.abort(); } });
    await pSleep;
    assert.equal(ticks, 1);
    await cancellableSleep(0);
    await cancellableSleep(20, { tickMs: 5, isCancelled: () => true });

    // --- filename.js ---
    assert.equal(utf8ByteCut(null, 0), '');
    assert.equal(sanitizeFilename('...   '), 'video');
    assert.equal(sanitizeFilename('CON'), '_CON');
    assert.equal(formatPartTitle('Title', 1, 'X'.repeat(78)).length, 80);
    assert.equal(inferExt('https://a.test/noext', '.flv'), '.flv');
    assert.equal(formatEpisodeIndex(0, 0), '001');
    assert.equal(stripIndexPrefix('001_abc'), 'abc');
    assert.equal(applyFilenameTemplate('', { title: 'T', date: '20260101', indexStr: '01' }), '01_T');
    assert.equal(applyFilenameTemplate('[]', { title: 'Fallback', date: new Date('2026-01-02') }), 'Fallback');

    // --- batch-store.js & runtime-store.js ---
    const bs = createBatchState();
    assert.equal(pauseBatch(bs), false);
    assert.equal(resumeBatch(bs), false);
    beginBatchOperation('running', bs);
    assert.equal(pauseBatch(bs), true);
    const pWait = waitIfPaused(bs);
    assert.equal(resumeBatch(bs), true);
    await pWait;
    pauseBatch(bs);
    const pWait2 = waitIfPaused(bs);
    requestBatchCancel(bs);
    await pWait2;
    finishBatchOperation(bs);
    recordEpisodeDuration(-1, bs);
    for (let i = 1; i <= 12; i++) recordEpisodeDuration(i * 1000, bs);
    assert.equal(bs.recentDurations.length, 10);
    assert.ok(estimateRemainingSeconds(3, 3, bs) >= 1);
    assert.equal(estimateRemainingSeconds(0, 3, bs), 0);
    assert.ok(estimateRemainingSeconds(2, 0, createBatchState()) >= 1);

    const rt2 = createRuntimeState();
    rt2.onMergeWhyChange = () => { throw new Error('hook err'); };
    setMergeWhy('reason', rt2);
    setMergeWhy('', rt2);
    resetEpisodeRuntime(rt2);
    assert.equal(getPanelRoot(rt2), env.doc);
    const openHost = env.doc.createElement('div');
    openHost.id = HOST_ID;
    const openSr = openHost.attachShadow({ mode: 'open' });
    env.doc.body.appendChild(openHost);
    assert.equal(getPanelRoot(rt2), openSr);

    // --- page-bridge.js ---
    _resetBridgeForTests();
    assert.equal(await requestMainPageState(10), null);
    assert.equal(getLatestAdapterSnapshot(), null);
    // 预置已存在 adapter script + 预置历史触发 initialHist 同步
    const preScript = env.doc.createElement('script');
    preScript.id = ADAPTER_SCRIPT_ID;
    env.doc.head.appendChild(preScript);
    addHistoryRecord({ bvid: 'BV1brg', cid: 1, title: 'Hist', url: 'https://www.bilibili.com/video/BV1brg' });
    initPageBridge({ getStatusSnapshot: () => ({ custom: true }) });
    // 超时返回最新快照
    assert.equal(await requestMainPageState(15), null);
    assert.equal(handleExtensionCommand({ channel: BRIDGE_CHANNEL, type: 'CMD_GET_STATUS' }).data.custom, true);
    setBridgeHandlers({ onTogglePanel: null, onBatchPause: null, onBatchCancel: null, getStatusSnapshot: null });
    assert.equal(handleExtensionCommand({ channel: BRIDGE_CHANNEL, type: 'CMD_TOGGLE_PANEL' }).ok, true);
    assert.equal(handleExtensionCommand({ channel: BRIDGE_CHANNEL, type: 'CMD_BATCH_PAUSE' }).data.paused, false);
    assert.ok(buildDefaultStatusSnapshot().onBilibili);
    assert.equal(sanitizePrefsPatch({ batchDelay: 'bad' }), null);
    _resetBridgeForTests();

    // --- popup.js ---
    env.doc.body.replaceChildren();
    for (const id of ['ext-version', 'tab-badge', 'tab-title', 'tab-meta', 'action-toast', 'history-count', 'history-list', 'batch-remote-row', 'btn-toggle-panel', 'btn-open-bili', 'btn-batch-pause', 'btn-batch-cancel', 'btn-clear-up', 'btn-export-history']) {
      const el = env.doc.createElement(id.startsWith('btn-') ? 'button' : 'div');
      el.id = id;
      env.doc.body.appendChild(el);
    }
    const tplInp = env.doc.createElement('input');
    tplInp.dataset.pref = 'filenameTemplate';
    env.doc.body.appendChild(tplInp);
    const delayCtrl = env.doc.createElement('select');
    delayCtrl.dataset.pref = 'batchDelay';
    env.doc.body.appendChild(delayCtrl);

    // renderHistory 当 replaceChildren 不存在时的兼容分支
    const listEl = env.doc.getElementById('history-list');
    listEl.appendChild(env.doc.createElement('span'));
    listEl.replaceChildren = undefined;
    renderHistory({ total: 1, recent: [{ title: 'T', qn: '1080P', size: 100, url: 'https://www.bilibili.com/video/BV1' }] });

    // sendTabCommand 抛错分支 + 非 B 站页点击 clear-up / export-history 走 chrome.storage.local 兜底
    env.chrome._store.bh_history_summary_v31 = { total: 1, recent: [{ bvid: 'BV1s', title: 'S' }] };
    env.chrome.tabs.sendMessage = () => { throw new Error('tab gone'); };
    initPopup();
    await tick(20);
    tplInp.value = '{title}';
    tplInp.dispatchEvent(new MiniEvent('input'));
    delayCtrl.value = '6';
    delayCtrl.dispatchEvent(new MiniEvent('change'));
    env.doc.getElementById('btn-clear-up').click();
    env.doc.getElementById('btn-export-history').click();
    await tick(20);
    assert.ok(env.doc.getElementById('action-toast').textContent.includes('导出'));

    // 面板收起且无批量运行时的 inspectActiveTab 分支
    env.chrome.tabs.sendMessage = (_id, _msg, cb) => cb({
      ok: true,
      data: { isMediaPage: true, panelMounted: true, panelVisible: false, title: 'T', bvid: 'BV1', quality: '1080P', batch: { running: false } },
    });
    await inspectActiveTab();
    assert.ok(env.doc.getElementById('tab-meta').textContent.includes('已收起'));
  } finally {
    globalThis.indexedDB = prevIdb;
    _resetBridgeForTests();
    clearHistory();
    env.restore();
  }
});
