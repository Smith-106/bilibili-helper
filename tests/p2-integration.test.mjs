import test from 'node:test';
import assert from 'node:assert/strict';

import { muxMp4, scanBoxes } from '../src/media/mp4-muxer.js';
import { getStorageQuotaEstimate, hasStorageHeadroomFor } from '../src/media/memory-guard.js';
import {
  clearEventLog,
  clearLogs,
  exportDiagnosticBundle,
  getEventLog,
  log,
  logEvent,
} from '../src/shared/logger.js';
import { mergeAndSaveEpisode } from '../src/download/single-runner.js';
import { createRuntimeState } from '../src/state/runtime-store.js';
import { writeUint64BE, readUint64BE } from '../src/media/streaming-muxer.js';
import { SCHEMA_KEY, CURRENT_SCHEMA_VERSION } from '../src/persistence/storage-migration.js';
import { _resetPanelForTests, ensurePanelMounted, switchTab } from '../src/ui/panel.js';
import { _resetBridgeForTests, initPageBridge, STORAGE_PREFS_KEY } from '../src/bridge/page-bridge.js';
import { initPopup } from '../src/popup/popup.js';
import { boot } from '../src/entries/content-script.js';
import { installMiniDomEnv, MiniEvent } from './helpers/mini-dom.mjs';

function u32(buf, off) {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function w32(buf, off, val) {
  buf[off] = (val >>> 24) & 255;
  buf[off + 1] = (val >>> 16) & 255;
  buf[off + 2] = (val >>> 8) & 255;
  buf[off + 3] = val & 255;
}

function box(type, ...chunks) {
  const body = chunks.map((c) => (typeof c === 'string' ? Buffer.from(c, 'ascii') : c));
  const len = 8 + body.reduce((s, b) => s + b.length, 0);
  const out = new Uint8Array(len);
  w32(out, 0, len);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let off = 8;
  for (const b of body) {
    out.set(b, off);
    off += b.length;
  }
  return out;
}

function concat(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function makeMvhd() {
  const payload = new Uint8Array(100);
  w32(payload, 96, 2);
  return box('mvhd', payload);
}

function makeTkhd(trackId) {
  const payload = new Uint8Array(84);
  w32(payload, 12, trackId);
  return box('tkhd', payload);
}

function makeMdhd(timescale = 1000) {
  const payload = new Uint8Array(24);
  w32(payload, 12, timescale);
  return box('mdhd', payload);
}

function makeStco(offsets) {
  const payload = new Uint8Array(8 + offsets.length * 4);
  w32(payload, 4, offsets.length);
  offsets.forEach((o, i) => w32(payload, 8 + i * 4, o));
  return box('stco', payload);
}

function makeStandardMp4(trackId, dataStr, { includeEdts = false } = {}) {
  const ftyp = box('ftyp', 'isom', new Uint8Array([0, 0, 2, 0]), 'isom', 'iso6');
  const payload = Buffer.from(dataStr);
  const mdat = box('mdat', payload);
  const elst = box('elst', new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 4, 0, 0, 1, 0, 0]));
  const buildMoov = (off) => {
    const kids = [makeTkhd(trackId)];
    if (includeEdts) kids.push(box('edts', elst));
    kids.push(box('mdia', makeMdhd(1000), box('minf', box('stbl', makeStco([off])))));
    return box('moov', makeMvhd(), box('trak', ...kids));
  };
  const moovSize = buildMoov(0).length;
  const realOff = ftyp.length + moovSize + 8;
  return concat(ftyp, buildMoov(realOff), mdat);
}

test('mp4-muxer: rewrites valid tfhd base-data-offset (0x000001) to exact new moof/mdat offsets & preserves edts/elst', () => {
  // 1) 标准 MP4 保留 edts/elst
  const vStd = makeStandardMp4(1, 'VIDEO_EDTS_DATA', { includeEdts: true });
  const aStd = makeStandardMp4(1, 'AUDIO_EDTS_DATA', { includeEdts: true });
  const stdRes = muxMp4(vStd, aStd, { wantParts: true });
  assert.equal(stdRes.ok, true);
  const stdMerged = concat(...stdRes.parts);
  assert.ok(Buffer.from(stdMerged).includes(Buffer.from('edts')));
  assert.ok(Buffer.from(stdMerged).includes(Buffer.from('elst')));

  // 2) fMP4 合法 tfhd base-data-offset-present (0x000001)：分别指向 oldMoofPos 与 oldMdatPayloadPos
  const ftyp = box('ftyp', 'isom', new Uint8Array([0, 0, 2, 0]), 'iso6');
  const buildFmp4WithBdo = (trackId, decodeTime, payloadStr, pointToMdatPayload = false) => {
    const trak = box('trak', makeTkhd(trackId), box('mdia', makeMdhd(1000), box('minf', box('stbl'))));
    const trex = new Uint8Array(24);
    w32(trex, 0, 24);
    trex.set(Buffer.from('trex'), 4);
    w32(trex, 12, trackId);
    const moov = box('moov', makeMvhd(), trak, box('mvex', trex));
    const oldMoofPos = ftyp.length + moov.length;

    const tfhdPayload = new Uint8Array(16);
    w32(tfhdPayload, 0, 0x000001); // base-data-offset-present
    w32(tfhdPayload, 4, trackId);
    const tfdtPayload = new Uint8Array(8);
    w32(tfdtPayload, 4, decodeTime);
    const placeholderMoof = box('moof', box('traf', box('tfhd', tfhdPayload), box('tfdt', tfdtPayload)));
    const targetBase = pointToMdatPayload ? oldMoofPos + placeholderMoof.length + 8 : oldMoofPos;
    writeUint64BE(tfhdPayload, 8, targetBase);
    const realMoof = box('moof', box('traf', box('tfhd', tfhdPayload), box('tfdt', tfdtPayload)));
    const mdat = box('mdat', Buffer.from(payloadStr));
    return concat(ftyp, moov, realMoof, mdat);
  };

  const vBdo = buildFmp4WithBdo(1, 0, 'VID_BDO_01', false);
  const aBdo = buildFmp4WithBdo(1, 500, 'AUD_BDO_02', true);
  const res = muxMp4(vBdo, aBdo, { wantParts: true });
  assert.equal(res.ok, true);

  const merged = concat(...res.parts);
  const top = scanBoxes(merged);
  const moofs = top.filter((b) => b.type === 'moof');
  const mdats = top.filter((b) => b.type === 'mdat');
  assert.equal(moofs.length, 2);
  assert.equal(mdats.length, 2);

  // 第 1 个 moof（视频）：原 base_data_offset === oldMoofPos -> 必须等于新 moof[0].pos
  const readBdo = (moofBox) => {
    const traf = scanBoxes(merged, moofBox.pos + moofBox.hdr, moofBox.end).find((b) => b.type === 'traf');
    const tfhd = scanBoxes(merged, traf.pos + traf.hdr, traf.end).find((b) => b.type === 'tfhd');
    return readUint64BE(merged, tfhd.pos + tfhd.hdr + 8);
  };
  assert.equal(readBdo(moofs[0]), moofs[0].pos);
  // 第 2 个 moof（音频）：原 base_data_offset === oldMdatPayloadPos -> 必须精确指向新 mdat[1] 载荷起点
  assert.equal(readBdo(moofs[1]), mdats[1].pos + mdats[1].hdr);
  assert.equal(Buffer.from(merged.subarray(readBdo(moofs[1]), readBdo(moofs[1]) + 10)).toString(), 'AUD_BDO_02');
});

test('memory-guard: getStorageQuotaEstimate & hasStorageHeadroomFor cover ok, tight, unsupported & error branches', async () => {
  const okNav = { storage: { estimate: async () => ({ usage: 100 * 1024 * 1024, quota: 1000 * 1024 * 1024 }) } };
  const est = await getStorageQuotaEstimate(okNav);
  assert.ok(est);
  assert.equal(est.free, 900 * 1024 * 1024);
  assert.equal(await hasStorageHeadroomFor(500 * 1024 * 1024, 1.15, okNav), true);
  assert.equal(await hasStorageHeadroomFor(900 * 1024 * 1024, 1.15, okNav), false);

  assert.equal(await getStorageQuotaEstimate({ storage: { estimate: async () => ({ usage: 0, quota: 0 }) } }), null);
  assert.equal(await getStorageQuotaEstimate({ storage: { estimate: async () => { throw new Error('denied'); } } }), null);
  assert.equal(await getStorageQuotaEstimate({}), null);
  assert.equal(await hasStorageHeadroomFor(999999999, 1.5, {}), true);
});

test('logger: structured logEvent ring cap & exportDiagnosticBundle 250+ redaction fuzz = 0 leaks', () => {
  clearLogs();
  clearEventLog();

  // 210 轮 x 4 类 = 840 组凭证与内嵌鉴权 URL 模糊向量，同时验证 EVENT_RING_MAX=200 环形淘汰
  const secrets = [];
  for (let i = 0; i < 210; i++) {
    const sess = `SESS_SECRET_${i}_${'a'.repeat(12)}`;
    const jct = `JCT_TOKEN_${i}_${'b'.repeat(12)}`;
    const authKey = `AUTHKEY_${i}_${'c'.repeat(12)}`;
    const bearer = `BEARER_JWT_${i}_${'d'.repeat(14)}`;
    secrets.push(sess, jct, authKey, bearer);

    log(`req https://upos-sz-mirror.bilivideo.com/v${i}.m4s?auth_key=${authKey}&sign=sig_${i} Cookie: SESSDATA=${sess}; bili_jct=${jct}`);
    logEvent('net', `probe_${i}`, {
      header: `Authorization: Bearer ${bearer}`,
      nested: { deeper: { leaf: { url: `https://api.bilibili.com/x?access_key=${authKey}`, arr: [sess, jct] } } },
    });
  }

  // 环形缓冲严格上限 200 条
  assert.equal(getEventLog().length, 200);
  // 覆盖非对象 detail 分支与未知类型分支
  logEvent('misc', 'scalar', 'SESSDATA=SCALAR_LEAK_999');
  logEvent('misc', 'sym', { s: Symbol('x') });

  const jsonStr = exportDiagnosticBundle({
    note: 'SESSDATA=EXTRA_LEAK_123&access_key=EXTRA_KEY_456',
    cookie: 'bili_jct=EXTRA_JCT_789',
  });
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.schema, 'bilibili-helper-diagnostic/v1');
  assert.ok(typeof parsed.version === 'string' && parsed.version.length > 0);
  assert.ok(parsed.capabilities && typeof parsed.capabilities.browser === 'string');
  assert.equal(parsed.eventCount, 200);

  // 断言 260+ 组敏感凭据零泄漏
  for (const s of [...secrets, 'SCALAR_LEAK_999', 'EXTRA_LEAK_123', 'EXTRA_KEY_456', 'EXTRA_JCT_789']) {
    assert.equal(jsonStr.includes(s), false, `secret leaked in diagnostic bundle: ${s}`);
  }
  clearEventLog();
  clearLogs();
});

test('single-runner: Tier-2 streaming co64 direct-to-FSA write, error fallback, and tight storage quota pre-split', async () => {
  const vMp4 = makeStandardMp4(1, 'STREAM_VID_FRAME_A1', { includeEdts: true });
  const aMp4 = makeStandardMp4(1, 'STREAM_AUD_FRAME_B2', { includeEdts: true });

  const makeMockFetch = (vBuf, aBuf) => async (url) => {
    const body = String(url).includes('vid') ? vBuf : aBuf;
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-length', String(body.byteLength)]]),
      body: {
        getReader() {
          let done = false;
          return {
            async read() {
              if (done) return { done: true, value: undefined };
              done = true;
              return { done: false, value: body };
            },
          };
        },
      },
    };
  };

  // 1) Tier-2 forceStreamingMux + FSA dir -> 输出完整 co64 MP4 + udta/meta/ilst
  const writtenFiles = new Map();
  const mockDir = {
    async getFileHandle(name) {
      const chunks = [];
      writtenFiles.set(name, chunks);
      return {
        async createWritable() {
          return {
            async write(c) { chunks.push(new Uint8Array(c)); },
            async close() {},
            async abort() {},
          };
        },
      };
    },
  };
  const rt = createRuntimeState();
  rt.dir = mockDir;

  const res = await mergeAndSaveEpisode(
    [{ url: 'https://cdn.example/vid.m4s', size: vMp4.byteLength }, { url: 'https://cdn.example/aud.m4s', size: aMp4.byteLength }],
    '流式4K测试',
    {
      rt,
      mergeEnabled: true,
      forceStreamingMux: true,
      fetchFn: makeMockFetch(vMp4, aMp4),
      meta: { bvid: 'BV1stream0001', title: '流式4K测试', up: '测试UP', qn: '4K', codec: 'HEVC' },
      recordHistory: false,
    }
  );
  assert.equal(res.ok, true);
  assert.equal(res.streamingCo64, true);
  const outBytes = concat(...writtenFiles.get('流式4K测试.mp4'));
  const top = scanBoxes(outBytes);
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'moov', 'mdat']);
  assert.equal(top[2].hdr, 16);
  assert.ok(Buffer.from(outBytes).includes(Buffer.from('co64')));
  assert.ok(Buffer.from(outBytes).includes(Buffer.from('STREAM_VID_FRAME_A1')));
  assert.ok(Buffer.from(outBytes).includes(Buffer.from('STREAM_AUD_FRAME_B2')));

  // 2) Tier-2 FSA 写入异常时自动无损回退至 Tier-1 标准合流
  const rtFallback = createRuntimeState();
  let callCount = 0;
  rtFallback.dir = {
    async getFileHandle(name) {
      callCount++;
      if (callCount === 1) throw new Error('fsa busy');
      const chunks = [];
      writtenFiles.set('fb_' + name, chunks);
      return {
        async createWritable() {
          return {
            async write(c) { chunks.push(new Uint8Array(c)); },
            async close() {},
            async abort() {},
          };
        },
      };
    },
  };
  const fbRes = await mergeAndSaveEpisode(
    [{ url: 'https://cdn.example/vid.m4s', size: vMp4.byteLength }, { url: 'https://cdn.example/aud.m4s', size: aMp4.byteLength }],
    '回退合流',
    {
      rt: rtFallback,
      mergeEnabled: true,
      forceStreamingMux: true,
      fetchFn: makeMockFetch(vMp4, aMp4),
      recordHistory: false,
    }
  );
  assert.equal(fbRes.ok, true);
  assert.equal(fbRes.mode, 'merged');
  assert.ok(!fbRes.streamingCo64);

  // 3) 存储配额紧张时自动切分轨保存
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { storage: { estimate: async () => ({ usage: 990, quota: 1000 }) } },
  });
  try {
    const rtTight = createRuntimeState();
    rtTight.dir = mockDir;
    rtTight.splitGap = 0;
    const tightRes = await mergeAndSaveEpisode(
      [{ url: 'https://cdn.example/vid.m4s', size: 500 }, { url: 'https://cdn.example/aud.m4s', size: 500 }],
      '配额不足测试',
      {
        rt: rtTight,
        mergeEnabled: true,
        splitGap: 0,
        fetchFn: makeMockFetch(vMp4, aMp4),
        recordHistory: false,
      }
    );
    assert.equal(tightRes.ok, true);
    assert.equal(tightRes.mode, 'split');
    assert.match(tightRes.reason, /配额不足/);
  } finally {
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    else delete globalThis.navigator;
  }
});

test('panel, content-script boot migration & Firefox browser.* namespace end-to-end integration', async () => {
  const env = installMiniDomEnv('https://www.bilibili.com/video/BV1p2test001');
  try {
    _resetPanelForTests();
    _resetBridgeForTests();

    // 1) boot() 自动执行存储 Schema 迁移 0 -> 4
    env.ls.setItem('bilibili_helper_downloadMode', '0');
    const booted = boot();
    assert.equal(booted, true);
    assert.equal(env.ls.getItem(SCHEMA_KEY), String(CURRENT_SCHEMA_VERSION));
    assert.equal(env.ls.getItem('bilibili_helper_download_mode'), 'normal');

    // 2) Settings 页点击「导出脱敏诊断包」触发 bh-diagnostic.json 下载
    const shadow = ensurePanelMounted();
    switchTab('settings');
    const diagBtn = shadow.querySelector('[data-action="export-diagnostic"]');
    assert.ok(diagBtn, 'diagnostic export button should be rendered in settings tab');
    let downloadedName = '';
    const origCreate = env.doc.createElement.bind(env.doc);
    env.doc.createElement = (tag) => {
      const el = origCreate(tag);
      if (String(tag).toLowerCase() === 'a') {
        const origClick = el.click.bind(el);
        el.click = () => {
          downloadedName = el.download;
          origClick();
        };
      }
      return el;
    };
    diagBtn.click();
    assert.equal(downloadedName, 'bh-diagnostic.json');

    // 3) Firefox Promise-only browser.* 命名空间下 page-bridge 与 popup 全流程运行无错
    _resetBridgeForTests();
    const prevChrome = globalThis.chrome;
    const prevBrowser = /** @type {any} */ (globalThis).browser;
    const ffStore = { [STORAGE_PREFS_KEY]: { theme: 'dark' } };
    globalThis.chrome = undefined;
    /** @type {any} */ (globalThis).browser = {
      runtime: {
        getURL: (p) => `moz-extension://ff-id/${p}`,
        getManifest: () => ({ version: '4.0.0' }),
        onMessage: { addListener() {} },
      },
      storage: {
        local: {
          async get(keys) {
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.map((k) => [k, ffStore[k]]));
          },
          async set(items) {
            Object.assign(ffStore, items);
          },
        },
        onChanged: { addListener() {} },
      },
      tabs: {
        async query() {
          return [{ id: 55, url: 'https://www.bilibili.com/video/BV1p2test001', title: 'FF测试' }];
        },
        async sendMessage() {
          return { ok: true, data: { isMediaPage: true, title: 'FF测试', panelVisible: true } };
        },
        async create() { return {}; },
      },
    };
    try {
      const bRes = initPageBridge();
      assert.equal(bRes.baseUrl, 'moz-extension://ff-id/');
      // 构造最小 popup DOM 验证 initPopup 在 Firefox browser.* 下可用
      for (const id of ['ext-version', 'tab-badge', 'tab-title', 'tab-meta', 'action-toast', 'history-count', 'history-list', 'batch-remote-row', 'btn-open-bili', 'btn-toggle-panel', 'btn-batch-pause', 'btn-batch-cancel', 'btn-clear-up', 'btn-export-history']) {
        const el = env.doc.createElement('div');
        el.id = id;
        env.doc.body.appendChild(el);
      }
      initPopup();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(env.doc.getElementById('ext-version').textContent, 'v4.0.0');
    } finally {
      globalThis.chrome = prevChrome;
      /** @type {any} */ (globalThis).browser = prevBrowser;
    }
  } finally {
    _resetPanelForTests();
    _resetBridgeForTests();
    env.restore();
  }
});
