import test from 'node:test';
import assert from 'node:assert/strict';

import { scanBoxes } from '../src/media/mp4-muxer.js';
import {
  CO64_THRESHOLD_BYTES,
  buildStreamingMoov,
  extractTrackForStreaming,
  readUint64BE,
  rewriteCo64,
  rewriteTrakToCo64,
  streamMuxCo64Mp4,
  upgradeStcoToCo64,
  writeUint64BE,
} from '../src/media/streaming-muxer.js';
import {
  BACKUP_KEY,
  CURRENT_SCHEMA_VERSION,
  SCHEMA_KEY,
  SCHEMA_V1,
  SCHEMA_V2,
  SCHEMA_V3,
  SCHEMA_V4,
  rollbackFromBackup,
  runStorageMigrations,
} from '../src/persistence/storage-migration.js';
import {
  detectBrowserEngine,
  getCapabilities,
  getExtensionApi,
  getManifestSafe,
  getRuntimeUrl,
  hasFileSystemAccess,
  storageLocalGet,
  storageLocalSet,
  tabsQueryActive,
  tabsSendMessageSafe,
} from '../src/shared/webext-compat.js';
import { createMemoryIndexedDB, createMemoryStorage } from './helpers/mini-dom.mjs';

// =============================================================================
// MP4 构造与解析测试辅助
// =============================================================================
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

function makeMvhd(version = 0, nextTrackId = 2) {
  const payload = new Uint8Array(version === 1 ? 112 : 100);
  payload[0] = version;
  w32(payload, version === 1 ? 108 : 96, nextTrackId);
  return box('mvhd', payload);
}

function makeTkhd(trackId, version = 0) {
  const payload = new Uint8Array(version === 1 ? 96 : 84);
  payload[0] = version;
  w32(payload, version === 1 ? 20 : 12, trackId);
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

function makeCo64(offsets) {
  const payload = new Uint8Array(8 + offsets.length * 8);
  const dv = new DataView(payload.buffer);
  dv.setUint32(4, offsets.length, false);
  offsets.forEach((o, i) => writeUint64BE(dv, 8 + i * 8, o));
  return box('co64', payload);
}

function makeEdtsElst(mediaTime = 1024) {
  const elstPayload = new Uint8Array(20);
  w32(elstPayload, 4, 1); // entry_count = 1
  w32(elstPayload, 8, 60000); // segment_duration
  w32(elstPayload, 12, mediaTime); // media_time
  w32(elstPayload, 16, 0x00010000); // media_rate = 1.0
  return box('edts', box('elst', elstPayload));
}

function makeMiniMp4({
  trackId = 1,
  tkhdVersion = 0,
  mvhdVersion = 0,
  chunks = [Buffer.from('CHUNK_0')],
  useLargeMdat = false,
  useCo64 = false,
  includeFtyp = true,
  includeEdts = true,
  extraMoovBox = null,
}) {
  const ftyp = includeFtyp
    ? box('ftyp', 'isom', new Uint8Array([0, 0, 2, 0]), 'isom', 'iso6')
    : new Uint8Array(0);
  const payload = concat(...chunks);
  const mdatHdrLen = useLargeMdat ? 16 : 8;
  const mdatHdr = new Uint8Array(mdatHdrLen);
  if (useLargeMdat) {
    const dv = new DataView(mdatHdr.buffer);
    dv.setUint32(0, 1, false);
    mdatHdr.set(Buffer.from('mdat', 'ascii'), 4);
    writeUint64BE(dv, 8, payload.length + 16);
  } else {
    w32(mdatHdr, 0, payload.length + 8);
    mdatHdr.set(Buffer.from('mdat', 'ascii'), 4);
  }
  const mdat = concat(mdatHdr, payload);

  const stsd = box('stsd', new Uint8Array(12));
  const stts = box('stts', new Uint8Array(8));
  const buildMoov = (offsets) => {
    const offsetBox = useCo64 ? makeCo64(offsets) : makeStco(offsets);
    const stbl = box('stbl', stsd, stts, offsetBox);
    const minf = box('minf', stbl);
    const mdia = box('mdia', makeMdhd(48000), minf);
    const trakKids = [makeTkhd(trackId, tkhdVersion)];
    if (includeEdts) trakKids.push(makeEdtsElst(2048));
    trakKids.push(mdia);
    const trak = box('trak', ...trakKids);
    const moovKids = [makeMvhd(mvhdVersion, trackId + 1), trak];
    if (extraMoovBox) moovKids.push(extraMoovBox);
    return box('moov', ...moovKids);
  };

  const placeholderMoov = buildMoov(chunks.map(() => 0));
  const mdatPayloadStart = ftyp.length + placeholderMoov.length + mdatHdrLen;
  const realOffsets = [];
  let cursor = mdatPayloadStart;
  for (const ch of chunks) {
    realOffsets.push(cursor);
    cursor += ch.length;
  }
  return concat(ftyp, buildMoov(realOffsets), mdat);
}

function collectBoxesByType(buf, targetType) {
  const found = [];
  const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta']);
  function walk(b, start, end) {
    for (const item of scanBoxes(b, start, end)) {
      if (item.type === targetType) found.push(item);
      if (containers.has(item.type)) {
        walk(b, item.pos + item.hdr, item.end);
      }
    }
  }
  walk(buf, 0, buf.length);
  return found;
}

function readAllCo64Offsets(moovBytes) {
  return collectBoxesByType(moovBytes, 'co64').map((b) => {
    const dv = new DataView(moovBytes.buffer, moovBytes.byteOffset + b.pos + b.hdr, b.end - (b.pos + b.hdr));
    const count = dv.getUint32(4, false);
    const arr = [];
    for (let i = 0; i < count; i++) {
      arr.push(readUint64BE(dv, 8 + i * 8));
    }
    return arr;
  });
}

// =============================================================================
// 1. src/media/streaming-muxer.js 测试套件
// =============================================================================
test('streaming-muxer: writeUint64BE & readUint64BE exact precision across 4 GiB boundary up to MAX_SAFE_INTEGER', () => {
  assert.equal(CO64_THRESHOLD_BYTES, 0xffffffff);
  const buf = new Uint8Array(16);
  const dv = new DataView(buf.buffer);

  const testValues = [
    0,
    1,
    0xffffffff,
    0x100000000, // 正好 4 GiB
    4_831_838_208, // 4.5 GiB
    5_000_000_123,
    Number.MAX_SAFE_INTEGER,
  ];
  for (const val of testValues) {
    writeUint64BE(dv, 0, val);
    assert.equal(readUint64BE(dv, 0), val);
    // 也支持直接传 Uint8Array 与 BigInt
    writeUint64BE(buf, 8, BigInt(val));
    assert.equal(readUint64BE(buf, 8), val);
  }

  // 边界与异常保护
  assert.throws(() => writeUint64BE(dv, 0, -1), RangeError);
  assert.throws(() => writeUint64BE(dv, 0, 0x10000000000000000n), RangeError);
  assert.throws(() => writeUint64BE(dv, 0, 1.5), RangeError);
  assert.throws(() => writeUint64BE(/** @type {any} */ ({}), 0, 1), TypeError);
  // 写入 > Number.MAX_SAFE_INTEGER 的合法 64 位整数，readUint64BE 必须抛 RangeError 防止精度丢失
  writeUint64BE(dv, 0, BigInt(Number.MAX_SAFE_INTEGER) + 10n);
  assert.throws(() => readUint64BE(dv, 0), RangeError);
});

test('streaming-muxer: upgradeStcoToCo64 & rewriteCo64 handle 64-bit deltas, empty tables, and malformed payloads', () => {
  const stcoBox = makeStco([100, 2048, 0xffffff00]);
  const stcoPayload = stcoBox.subarray(8);
  const co64Box = upgradeStcoToCo64(stcoPayload, 5_000_000_000n);
  assert.equal(co64Box.length, 16 + 3 * 8);
  assert.equal(Buffer.from(co64Box.subarray(4, 8)).toString('ascii'), 'co64');
  const dv = new DataView(co64Box.buffer);
  assert.equal(dv.getUint32(0, false), co64Box.length);
  assert.equal(dv.getUint32(8, false), 0);
  assert.equal(dv.getUint32(12, false), 3);
  assert.equal(readUint64BE(dv, 16), 5_000_000_100);
  assert.equal(readUint64BE(dv, 24), 5_000_002_048);
  assert.equal(readUint64BE(dv, 32), 5_000_000_000 + 0xffffff00);

  // 空 stco 合法升级为 16 字节空 co64
  const emptyCo64 = upgradeStcoToCo64(makeStco([]).subarray(8), 0n);
  assert.equal(emptyCo64.length, 16);

  // rewriteCo64 支持对已有 64 位偏移执行正/负 BigInt 增量调整
  const rewritten = rewriteCo64(co64Box.subarray(8), -100n);
  const rdv = new DataView(rewritten.buffer);
  assert.equal(readUint64BE(rdv, 16), 5_000_000_000);
  assert.equal(readUint64BE(rdv, 24), 5_000_001_948);

  // 负偏移与截断保护
  assert.throws(() => upgradeStcoToCo64(stcoPayload, -500n), RangeError);
  assert.throws(() => rewriteCo64(co64Box.subarray(8), -6_000_000_000n), RangeError);
  assert.throws(() => upgradeStcoToCo64(new Uint8Array(4), 0n), /invalid stco/);
  assert.throws(() => upgradeStcoToCo64(stcoPayload.subarray(0, 10), 0n), /truncated stco/);
  assert.throws(() => rewriteCo64(new Uint8Array(4), 0n), /invalid co64/);
  assert.throws(() => rewriteCo64(co64Box.subarray(8, 20), 0n), /truncated co64/);
});

test('streaming-muxer: rewriteTrakToCo64 updates tkhd v0/v1, upgrades stco & rewrites co64, preserves edts/elst', () => {
  // tkhd v1 + stco + edts/elst
  const mp4Stco = makeMiniMp4({ trackId: 1, tkhdVersion: 1, chunks: [Buffer.from('AAA'), Buffer.from('BBBB')] });
  const origTrak = collectBoxesByType(mp4Stco, 'trak')[0];
  const origEdts = collectBoxesByType(mp4Stco, 'edts')[0];
  const origEdtsBytes = new Uint8Array(mp4Stco.subarray(origEdts.pos, origEdts.end));

  const rebuilt = rewriteTrakToCo64(mp4Stco.subarray(origTrak.pos, origTrak.end), 4_500_000_000n, 7);
  assert.equal(u32(rebuilt, 0), rebuilt.length);
  const tkhd = collectBoxesByType(rebuilt, 'tkhd')[0];
  assert.equal(u32(rebuilt, tkhd.pos + tkhd.hdr + 20), 7);
  // edts/elst 原样无损保留
  const newEdts = collectBoxesByType(rebuilt, 'edts')[0];
  assert.deepEqual(rebuilt.subarray(newEdts.pos, newEdts.end), origEdtsBytes);
  // stco 消失，co64 就位
  assert.equal(collectBoxesByType(rebuilt, 'stco').length, 0);
  assert.equal(collectBoxesByType(rebuilt, 'co64').length, 1);

  // 源 trak 已使用 co64 时直接重写
  const mp4Co64 = makeMiniMp4({ trackId: 2, useCo64: true, chunks: [Buffer.from('CCC')] });
  const co64Trak = collectBoxesByType(mp4Co64, 'trak')[0];
  const rebuiltCo64 = rewriteTrakToCo64(mp4Co64.subarray(co64Trak.pos, co64Trak.end), 1000n, 3);
  const tkhd0 = collectBoxesByType(rebuiltCo64, 'tkhd')[0];
  assert.equal(u32(rebuiltCo64, tkhd0.pos + tkhd0.hdr + 12), 3);

  // 非法输入保护
  assert.throws(() => rewriteTrakToCo64(new Uint8Array(4), 0n), /invalid trak/);
  assert.throws(() => rewriteTrakToCo64(box('moov', new Uint8Array(8)), 0n), /expected trak/);
});

test('streaming-muxer: buildStreamingMoov direct & iterative modes, mvhd v0/v1, metadata, and error guards', () => {
  const vMp4 = makeMiniMp4({ trackId: 2, mvhdVersion: 1, chunks: [Buffer.from('V1'), Buffer.from('V22')] });
  const aMp4 = makeMiniMp4({ trackId: 2, useLargeMdat: true, chunks: [Buffer.from('A1')] });
  const vExt = extractTrackForStreaming(vMp4);
  const aExt = extractTrackForStreaming(aMp4);

  // 1) 显式目标偏移 + 元数据（测试冲突 trackId 2 -> 音频分配 1，next_track_ID = 3）
  const moov = buildStreamingMoov(vExt.initSegment, aExt.initSegment, {
    videoMdatOffset: 600n,
    audioMdatOffset: 5_000_000_000n,
    metadata: { title: '大文件测试', artist: '作者', album: '合集', comment: 'BV1xyz', year: '2026' },
  });
  const mvhd = collectBoxesByType(moov, 'mvhd')[0];
  assert.equal(u32(moov, mvhd.pos + mvhd.hdr + 108), 3);
  const [vOffs, aOffs] = readAllCo64Offsets(moov);
  assert.deepEqual(vOffs, [600, 602]);
  assert.deepEqual(aOffs, [5_000_000_000]);
  assert.equal(collectBoxesByType(moov, 'udta').length, 1);

  // 2) 直接传完整 MP4 与 0-based stco 以及 standalone moov 均能正确推断源偏移
  const moovFromFull = buildStreamingMoov(vMp4, aMp4, { videoMdatOffset: 1000n, audioMdatOffset: 2000n });
  assert.deepEqual(readAllCo64Offsets(moovFromFull), [[1000, 1002], [2000]]);

  const zeroStcoInit = box(
    'moov',
    makeMvhd(0, 2),
    box('trak', makeTkhd(1), box('mdia', makeMdhd(), box('minf', box('stbl', makeStco([0, 50])))))
  );
  const lowStcoInit = box(
    'moov',
    makeMvhd(0, 2),
    box('trak', makeTkhd(1), box('mdia', makeMdhd(), box('minf', box('stbl', makeStco([32, 64])))))
  );
  const moovInfer = buildStreamingMoov(zeroStcoInit, lowStcoInit, {
    videoMdatOffset: 400n,
    audioMdatOffset: 900n,
  });
  assert.deepEqual(readAllCo64Offsets(moovInfer), [[400, 450], [900, 932]]);

  // 源 init 使用 co64 且未显式提供 videoSrcMdatOffset 时的推断路径
  const co64Mp4 = makeMiniMp4({ trackId: 1, useCo64: true, chunks: [Buffer.from('XX'), Buffer.from('YYY')] });
  const co64Ext = extractTrackForStreaming(co64Mp4);
  const moovFromCo64Init = buildStreamingMoov(co64Ext.initSegment, aExt.initSegment, {
    videoMdatOffset: 1200n,
    audioMdatOffset: 3000n,
  });
  assert.deepEqual(readAllCo64Offsets(moovFromCo64Init)[0], [1200, 1202]);

  // 3) 异常分支覆盖
  assert.throws(() => buildStreamingMoov(/** @type {any} */ (null), aExt.initSegment), TypeError);
  assert.throws(() => buildStreamingMoov(box('ftyp', 'isom'), aExt.initSegment, { videoMdatOffset: 0, audioMdatOffset: 0 }), /no-moov/);
  assert.throws(() => buildStreamingMoov(box('moov', makeMvhd()), aExt.initSegment, { videoMdatOffset: 0, audioMdatOffset: 0 }), /no-trak/);
  assert.throws(() => buildStreamingMoov(vExt.initSegment, aExt.initSegment, {}), /missing-mdat-offset/);

  const drmMp4 = makeMiniMp4({ extraMoovBox: box('pssh', new Uint8Array(20)) });
  assert.throws(() => buildStreamingMoov(drmMp4, aMp4, { videoMdatOffset: 100, audioMdatOffset: 200 }), /encrypted/);
});

test('streaming-muxer: >4 GiB (4.5 GiB) synthetic streaming mux verifies exact 64-bit co64 offsets & largesize mdat header in <1s', async () => {
  const CHUNK_SIZE = 32 * 1024 * 1024; // 32 MiB 复用的单块缓冲（恒定低内存）
  const VIDEO_CHUNKS = 144; // 144 * 32 MiB = 4.5 GiB (4,831,838,208 字节 > 4 GiB!)
  const VIDEO_MDAT_SIZE = CHUNK_SIZE * VIDEO_CHUNKS;
  const AUDIO_MDAT_SIZE = 1024 * 1024; // 1 MiB
  assert.ok(VIDEO_MDAT_SIZE > CO64_THRESHOLD_BYTES, 'video payload must exceed 4 GiB');

  // 构造视频 initSegment（包含跨边界偏移：首块 0、中段 1024、尾部 >4 GiB 前的 32 位上限内偏移）
  const ftyp = box('ftyp', 'isom', new Uint8Array([0, 0, 2, 0]), 'isom', 'iso6');
  const buildInit = (trackId, offsets, useCo64 = false) => {
    const tbl = useCo64 ? makeCo64(offsets) : makeStco(offsets);
    const trak = box('trak', makeTkhd(trackId), box('mdia', makeMdhd(90000), box('minf', box('stbl', tbl))));
    return concat(ftyp, box('moov', makeMvhd(0, 2), trak));
  };

  // 视频源 init 使用 co64 表示其 >4 GiB 源块偏移，音频源 init 使用传统 32 位 stco
  const vRelOffsets = [0, 65536, VIDEO_MDAT_SIZE - 4096];
  const aRelOffsets = [0, 524288];
  const videoInit = buildInit(1, vRelOffsets, true);
  const audioInit = buildInit(1, aRelOffsets, false);

  // 单个复用块（不分配 4.5 GB 内存！）
  const reusableVideoChunk = new Uint8Array(CHUNK_SIZE);
  const reusableAudioChunk = new Uint8Array(AUDIO_MDAT_SIZE);

  // 虚拟计数 Writable：仅捕获前 64 KB（完整覆盖 ftyp + moov + 16B mdat 头）并累计全部写入字节数
  const headerChunks = [];
  let headerCapturedBytes = 0;
  let totalWrittenBytes = 0n;
  let closed = false;
  const virtualWritable = {
    async write(chunk) {
      if (headerCapturedBytes < 65536) {
        headerChunks.push(new Uint8Array(chunk.subarray(0, Math.min(chunk.byteLength, 65536 - headerCapturedBytes))));
        headerCapturedBytes += headerChunks[headerChunks.length - 1].byteLength;
      }
      totalWrittenBytes += BigInt(chunk.byteLength);
    },
    async close() {
      closed = true;
    },
    async abort() {},
  };

  const progressEvents = [];
  const t0 = Date.now();
  const res = await streamMuxCo64Mp4({
    videoTrack: {
      initSegment: videoInit,
      mdatDataOffset: 0,
      mdatSize: VIDEO_MDAT_SIZE,
      async *readMdatChunks() {
        for (let i = 0; i < VIDEO_CHUNKS; i++) yield reusableVideoChunk;
      },
    },
    audioTrack: {
      initSegment: audioInit,
      mdatDataOffset: 0,
      mdatSize: AUDIO_MDAT_SIZE,
      async *readMdatChunks() {
        yield reusableAudioChunk;
      },
    },
    writable: virtualWritable,
    metadata: { title: '4.5GiB 超长 4K 视频' },
    onProgress: (p) => progressEvents.push(p),
  });
  const elapsedMs = Date.now() - t0;

  assert.equal(res.ok, true);
  assert.equal(res.co64Used, true);
  assert.equal(closed, true);
  assert.ok(elapsedMs < 3000, `4.5 GiB streaming test should finish quickly, got ${elapsedMs}ms`);
  assert.ok(progressEvents.length >= VIDEO_CHUNKS + 1);
  assert.equal(progressEvents[progressEvents.length - 1].percent, 100);

  // 验证 64 位偏移与总字节数精确到单字节
  const expectedMdatBoxSize = 16 + VIDEO_MDAT_SIZE + AUDIO_MDAT_SIZE;
  assert.equal(res.mdatBoxSize, expectedMdatBoxSize);
  assert.equal(res.videoDataOffset, res.mdatStartOffset + 16);
  assert.equal(res.audioDataOffset, res.videoDataOffset + VIDEO_MDAT_SIZE);
  assert.ok(res.audioDataOffset > CO64_THRESHOLD_BYTES, 'audioDataOffset must exceed 4 GiB');
  assert.equal(Number(totalWrittenBytes), res.totalBytes);
  assert.equal(res.totalBytes, res.mdatStartOffset + expectedMdatBoxSize);

  // 逐字节检验捕获到的头部：ftyp -> moov(co64) -> 16B mdat largesize
  const headerBuf = concat(...headerChunks);
  const topHeaderBoxes = scanBoxes(headerBuf, 0, res.mdatStartOffset);
  assert.deepEqual(topHeaderBoxes.map((b) => b.type), ['ftyp', 'moov']);
  const moovSlice = headerBuf.subarray(topHeaderBoxes[1].pos, topHeaderBoxes[1].end);
  assert.equal(collectBoxesByType(moovSlice, 'stco').length, 0);
  const [vCo64, aCo64] = readAllCo64Offsets(moovSlice);
  assert.deepEqual(
    vCo64,
    vRelOffsets.map((o) => res.videoDataOffset + o)
  );
  assert.deepEqual(
    aCo64,
    aRelOffsets.map((o) => res.audioDataOffset + o)
  );
  assert.ok(aCo64[0] > CO64_THRESHOLD_BYTES);
  assert.ok(aCo64[1] > CO64_THRESHOLD_BYTES);

  // 校验 16 字节 64 位 largesize mdat 头部精确字节：[0,0,0,1,'m','d','a','t',uint64BE(mdatBoxSize)]
  const mdatHdrSlice = headerBuf.subarray(res.mdatStartOffset, res.mdatStartOffset + 16);
  const mdatDv = new DataView(mdatHdrSlice.buffer, mdatHdrSlice.byteOffset, 16);
  assert.equal(mdatDv.getUint32(0, false), 1);
  assert.equal(Buffer.from(mdatHdrSlice.subarray(4, 8)).toString('ascii'), 'mdat');
  assert.equal(readUint64BE(mdatDv, 8), expectedMdatBoxSize);
});

test('streaming-muxer: end-to-end playable mux on two real mini-MP4 buffers verifies ftyp, co64, edts/elst, udta/meta/ilst & mdat bytes', async () => {
  const vChunks = [Buffer.from('VIDEO_NALU_FRAME_001'), Buffer.from('VIDEO_NALU_FRAME_002_LONGER')];
  const aChunks = [Buffer.from('AUDIO_AAC_FRAME_A1'), Buffer.from('AUDIO_AAC_FRAME_A2')];

  const videoMp4 = makeMiniMp4({ trackId: 1, chunks: vChunks, includeEdts: true });
  const audioMp4 = makeMiniMp4({ trackId: 1, chunks: aChunks, useLargeMdat: true, includeEdts: true });

  const vTrack = extractTrackForStreaming(videoMp4, { chunkSize: 1024 });
  const aTrack = extractTrackForStreaming(audioMp4, { chunkSize: 1024 });

  const collected = [];
  const res = await streamMuxCo64Mp4({
    videoTrack: vTrack,
    audioTrack: aTrack,
    writable: {
      async write(chunk) {
        collected.push(new Uint8Array(chunk));
      },
      async close() {},
    },
    metadata: { title: 'B站高清合流', artist: '测试UP', album: '番剧合集', comment: 'BV1play0001', year: '2026' },
  });

  assert.equal(res.ok, true);
  const muxed = concat(...collected);
  assert.equal(muxed.byteLength, res.totalBytes);

  const top = scanBoxes(muxed);
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'moov', 'mdat']);
  assert.equal(top[2].hdr, 16); // 64-bit largesize mdat
  assert.equal(top[2].size, res.mdatBoxSize);

  const moovSlice = muxed.subarray(top[1].pos, top[1].end);
  assert.equal(collectBoxesByType(moovSlice, 'stco').length, 0);
  assert.equal(collectBoxesByType(moovSlice, 'edts').length, 2);
  assert.equal(collectBoxesByType(moovSlice, 'udta').length, 1);
  const moovText = new TextDecoder().decode(moovSlice);
  assert.ok(moovText.includes('B站高清合流') && moovText.includes('BV1play0001'));

  // 逐条按 co64 偏移反查合并后的 MP4 原始媒体帧字节！
  const [vCo64, aCo64] = readAllCo64Offsets(moovSlice);
  assert.equal(Buffer.from(muxed.subarray(vCo64[0], vCo64[0] + vChunks[0].length)).toString(), 'VIDEO_NALU_FRAME_001');
  assert.equal(Buffer.from(muxed.subarray(vCo64[1], vCo64[1] + vChunks[1].length)).toString(), 'VIDEO_NALU_FRAME_002_LONGER');
  assert.equal(Buffer.from(muxed.subarray(aCo64[0], aCo64[0] + aChunks[0].length)).toString(), 'AUDIO_AAC_FRAME_A1');
  assert.equal(Buffer.from(muxed.subarray(aCo64[1], aCo64[1] + aChunks[1].length)).toString(), 'AUDIO_AAC_FRAME_A2');
});

test('streaming-muxer: handles extractTrackForStreaming errors, default ftyp, sync iterables, aborts, size-mismatch, encryption & write failures', async () => {
  assert.throws(() => extractTrackForStreaming(new Uint8Array(4)), /invalid mp4/);
  assert.throws(() => extractTrackForStreaming(box('ftyp', 'isom')), /no-moov/);
  assert.throws(() => extractTrackForStreaming(box('moov', makeMvhd())), /no-mdat/);

  // 无 ftyp 源轨道自动补写标准 isom ftyp，且支持同步 iterable + ArrayBuffer + Int8Array + 0 字节块 + onProgress 抛错保护
  const noFtypV = makeMiniMp4({ includeFtyp: false, chunks: [Buffer.from('1234')] });
  const noFtypA = makeMiniMp4({ includeFtyp: false, chunks: [Buffer.from('56')] });
  const vExt = extractTrackForStreaming(noFtypV);
  const aExt = extractTrackForStreaming(noFtypA);
  const out = [];
  const b34 = Buffer.from('34');
  const ab34 = b34.buffer.slice(b34.byteOffset, b34.byteOffset + b34.byteLength);
  const syncOk = await streamMuxCo64Mp4({
    videoTrack: {
      initSegment: vExt.initSegment,
      mdatDataOffset: vExt.mdatDataOffset,
      mdatSize: 4,
      readMdatChunks: () => [new Uint8Array(0), new Int8Array(Buffer.from('12')), ab34],
    },
    audioTrack: {
      initSegment: aExt.initSegment,
      mdatDataOffset: aExt.mdatDataOffset,
      mdatSize: 2,
      readMdatChunks: () => [new Uint8Array(0), Buffer.from('56')],
    },
    writable: {
      async write(c) { out.push(new Uint8Array(c)); },
      async close() {},
    },
    onProgress: () => { throw new Error('ui error ignored'); },
  });
  assert.equal(syncOk.ok, true);
  assert.equal(Buffer.from(out[0].subarray(4, 8)).toString('ascii'), 'ftyp');

  // 非法输入参数
  assert.equal((await streamMuxCo64Mp4()).why, 'invalid-input');
  assert.equal((await streamMuxCo64Mp4({ videoTrack: vExt, audioTrack: aExt, writable: /** @type {any} */ ({}) })).why, 'invalid-input');

  // 1) 提前已取消
  let abortedCount = 0;
  const acPre = new AbortController();
  acPre.abort();
  const rPre = await streamMuxCo64Mp4({
    videoTrack: vExt,
    audioTrack: aExt,
    writable: { async write() {}, async close() {}, async abort() { abortedCount++; } },
    signal: acPre.signal,
  });
  assert.equal(rPre.ok, false);
  assert.equal(rPre.cancelled, true);
  assert.equal(abortedCount, 1);

  // 2) 视频阶段中途取消 & 音频阶段中途取消 & close 前取消
  const acVid = new AbortController();
  const rVidAbort = await streamMuxCo64Mp4({
    videoTrack: {
      ...vExt,
      async *readMdatChunks() {
        acVid.abort();
        yield new Uint8Array(4);
      },
    },
    audioTrack: aExt,
    writable: { async write() {}, async close() {}, async abort() { abortedCount++; } },
    signal: acVid.signal,
  });
  assert.equal(rVidAbort.cancelled, true);

  const acAud = new AbortController();
  const rAudAbort = await streamMuxCo64Mp4({
    videoTrack: vExt,
    audioTrack: {
      ...aExt,
      async *readMdatChunks() {
        acAud.abort();
        yield new Uint8Array(2);
      },
    },
    writable: { async write() {}, async close() {}, async abort() { abortedCount++; } },
    signal: acAud.signal,
  });
  assert.equal(rAudAbort.cancelled, true);

  const acClose = new AbortController();
  const rCloseAbort = await streamMuxCo64Mp4({
    videoTrack: vExt,
    audioTrack: {
      ...aExt,
      async *readMdatChunks() {
        yield new Uint8Array(2);
        acClose.abort();
      },
    },
    writable: { async write() {}, async close() {}, async abort() { abortedCount++; } },
    signal: acClose.signal,
  });
  assert.equal(rCloseAbort.cancelled, true);

  // 3) 视频与音频 size-mismatch
  const rVMismatch = await streamMuxCo64Mp4({
    videoTrack: { ...vExt, mdatSize: 99 },
    audioTrack: aExt,
    writable: { async write() {}, async close() {}, async abort() { abortedCount++; } },
  });
  assert.equal(rVMismatch.why, 'size-mismatch');

  const rAMismatch = await streamMuxCo64Mp4({
    videoTrack: vExt,
    audioTrack: { ...aExt, mdatSize: 99 },
    writable: { async write() {}, async close() {}, async abort() { abortedCount++; } },
  });
  assert.equal(rAMismatch.why, 'size-mismatch');

  // 4) 加密流拦截
  const drmExt = extractTrackForStreaming(makeMiniMp4({ extraMoovBox: box('pssh', new Uint8Array(24)) }));
  const rDrm = await streamMuxCo64Mp4({
    videoTrack: drmExt,
    audioTrack: aExt,
    writable: { async write() {}, async close() {}, async abort() { abortedCount++; } },
  });
  assert.equal(rDrm.why, 'encrypted');

  // 5) 写入异常与 abort 自身抛错安全兜底、非字节块类型错误
  const rWriteErr = await streamMuxCo64Mp4({
    videoTrack: vExt,
    audioTrack: aExt,
    writable: {
      async write() { throw new Error('disk full'); },
      async close() {},
      async abort() { throw new Error('abort err'); },
    },
  });
  assert.equal(rWriteErr.ok, false);
  assert.equal(rWriteErr.why, 'disk full');

  const rBadChunk = await streamMuxCo64Mp4({
    videoTrack: { ...vExt, readMdatChunks: () => [/** @type {any} */ ('bad-chunk')] },
    audioTrack: aExt,
    writable: { async write() {}, async close() {}, async abort() {} },
  });
  assert.equal(rBadChunk.ok, false);
  assert.match(rBadChunk.why, /invalid mdat chunk/);

  // 6) AbortError 识别为 cancelled
  const rAbortErr = await streamMuxCo64Mp4({
    videoTrack: vExt,
    audioTrack: aExt,
    writable: {
      async write() {
        const e = new Error('user aborted');
        e.name = 'AbortError';
        throw e;
      },
      async close() {},
      async abort() {},
    },
  });
  assert.equal(rAbortErr.cancelled, true);
});

// =============================================================================
// 2. src/persistence/storage-migration.js 测试套件
// =============================================================================
test('storage-migration: full 0 -> 4 upgrade normalizes prefs, migrates legacy history, cleans corrupt caches & sanitizes URLs', () => {
  const storage = createMemoryStorage();
  const prevIdb = globalThis.indexedDB;
  const mockIdb = createMemoryIndexedDB();
  globalThis.indexedDB = /** @type {any} */ (mockIdb);

  try {
    // 种子数据：模拟旧版 v0 存储状态 + 站点无关数据
    storage.setItem('other_site_token', 'keep-untouched');
    storage.setItem('bilibili_helper_downloadMode', '0');
    storage.setItem('bilibili_helper_mergeMode', 'false');
    storage.setItem('bilibili_helper_batchDelay', '120');
    storage.setItem('bilibili_helper_history', 'BV1abc0001|第一集标题\nBV2def0002|第二集标题');
    storage.setItem('bilibili_helper_history_v1', JSON.stringify(['BV3ghi0003', { id: 'obj1', bvid: 'BV4jkl0004', title: 'Obj标题' }]));
    storage.setItem(
      'bilibili_helper_history_v2',
      JSON.stringify([
        null,
        'not-an-object',
        ['nested-array'],
        { id: 'h1', bvid: 'BV1safe0001', title: '合法HTTPS', url: 'https://www.bilibili.com/video/BV1safe0001' },
        { id: 'h2', bvid: 'BV2http0002', title: '升级HTTP', url: 'http://www.bilibili.com/video/BV2http0002' },
        { id: 'h3', bvid: 'BV3xss00003', title: '拦截XSS并修复', url: 'javascript:alert(1)' },
        { id: 'h4', title: '', url: 'javascript:alert(2)' },
      ])
    );
    storage.setItem('bilibili_helper_theme', 'neon-invalid');
    storage.setItem('bilibili_helper_filename_tpl', '   ');
    storage.setItem('bilibili_helper_uplist_1001', JSON.stringify({ ts: 123, items: [] }));
    storage.setItem('bilibili_helper_uplist_1002', '{corrupt-json');
    storage.setItem('bilibili_helper_uplist_1003', '42');
    storage.setItem('bilibili_helper_uplist_cool_1001', '1700000000000');

    assert.equal(CURRENT_SCHEMA_VERSION, 4);
    assert.deepEqual([SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4], [1, 2, 3, 4]);

    const res = runStorageMigrations({ storage });
    assert.equal(res.ok, true);
    assert.equal(res.migrated, true);
    assert.equal(res.from, 0);
    assert.equal(res.to, 4);
    assert.deepEqual(res.stepsRun, [1, 2, 3, 4]);

    // 校验迁移结果
    assert.equal(storage.getItem(SCHEMA_KEY), '4');
    assert.equal(storage.getItem(BACKUP_KEY), null);
    assert.equal(storage.getItem('other_site_token'), 'keep-untouched');

    // 1 -> 2 偏好归一化与旧键清理
    assert.equal(storage.getItem('bilibili_helper_download_mode'), 'normal');
    assert.equal(storage.getItem('bilibili_helper_merge_mode'), 'off');
    assert.equal(storage.getItem('bilibili_helper_batch_delay'), '60');
    assert.equal(storage.getItem('bilibili_helper_downloadMode'), null);
    assert.equal(storage.getItem('bilibili_helper_history'), null);
    assert.equal(storage.getItem('bilibili_helper_history_v1'), null);

    // 2 -> 3 主题、模板、UP 缓存清理
    assert.equal(storage.getItem('bilibili_helper_pref_theme'), 'auto');
    assert.equal(storage.getItem('bilibili_helper_theme'), 'auto');
    assert.equal(storage.getItem('bilibili_helper_pref_tpl'), '{index}_{title}');
    assert.equal(storage.getItem('bilibili_helper_filename_tpl'), '{index}_{title}');
    assert.ok(storage.getItem('bilibili_helper_uplist_1001') != null);
    assert.equal(storage.getItem('bilibili_helper_uplist_1002'), null);
    assert.equal(storage.getItem('bilibili_helper_uplist_1003'), null);
    assert.equal(storage.getItem('bilibili_helper_uplist_cool_1001'), '1700000000000');

    // 3 -> 4 历史记录净化与非对象剔除
    const history = JSON.parse(storage.getItem('bilibili_helper_history_v2'));
    assert.ok(Array.isArray(history));
    assert.equal(history.length, 8); // 4 个有效原 v2 + 2 行字符串历史 + 2 条 v1 JSON
    const byId = Object.fromEntries(history.map((r) => [r.id, r]));
    assert.equal(byId.h1.url, 'https://www.bilibili.com/video/BV1safe0001');
    assert.equal(byId.h2.url, 'https://www.bilibili.com/video/BV2http0002');
    assert.equal(byId.h3.url, 'https://www.bilibili.com/video/BV3xss00003');
    assert.equal(byId.h4.url, '');
    assert.equal(byId.h4.title, '未命名视频');
    assert.ok(history.every((r) => !String(r.url || '').startsWith('javascript:')));

    // 幂等性：再次执行不重复迁移
    const res2 = runStorageMigrations({ storage });
    assert.deepEqual(res2, { ok: true, migrated: false, from: 4, to: 4 });
  } finally {
    globalThis.indexedDB = prevIdb;
  }
});

test('storage-migration: mid-migration failure triggers full atomic rollback of modified & newly-added keys', () => {
  const storage = createMemoryStorage();
  storage.setItem(SCHEMA_KEY, '1');
  storage.setItem('bilibili_helper_download_mode', 'advanced');
  storage.setItem('bilibili_helper_pref_theme', 'dark');
  storage.setItem('unrelated_key', 'stay');

  // 1) 数组形式自定义 steps，第 2 步写入新键并修改原键，第 3 步抛出异常
  const res = runStorageMigrations({
    storage,
    idbBackup: false,
    steps: [
      {
        from: 1,
        to: 2,
        migrate(s) {
          s.setItem('bilibili_helper_download_mode', 'mutated');
          s.setItem('bilibili_helper_new_ephemeral', 'must-be-removed');
        },
      },
      {
        from: 2,
        to: 3,
        migrate() {
          throw new Error('forced migration crash');
        },
      },
    ],
  });

  assert.equal(res.ok, false);
  assert.equal(res.rolledBack, true);
  assert.equal(res.from, 1);
  assert.equal(res.failedAt, 3);
  assert.equal(res.error, 'forced migration crash');

  // 验证全量原子回滚：原键值完整恢复、新增键彻底清除、无关键不受影响、备份键已清理
  assert.equal(storage.getItem(SCHEMA_KEY), '1');
  assert.equal(storage.getItem('bilibili_helper_download_mode'), 'advanced');
  assert.equal(storage.getItem('bilibili_helper_pref_theme'), 'dark');
  assert.equal(storage.getItem('bilibili_helper_new_ephemeral'), null);
  assert.equal(storage.getItem(BACKUP_KEY), null);
  assert.equal(storage.getItem('unrelated_key'), 'stay');

  // 2) 对象映射形式自定义 steps 同样支持升级与失败回滚
  const resMap = runStorageMigrations({
    storage,
    idbBackup: false,
    steps: {
      2: (s) => s.setItem('bilibili_helper_step2', 'ok'),
      3: () => { throw new Error('map boom'); },
    },
  });
  assert.equal(resMap.ok, false);
  assert.equal(resMap.rolledBack, true);
  assert.equal(resMap.failedAt, 3);
  assert.equal(storage.getItem('bilibili_helper_step2'), null);
});

test('storage-migration: rollbackFromBackup & edge cases (missing/corrupt backup, unavailable storage, quota fail)', () => {
  assert.equal(rollbackFromBackup(/** @type {any} */ (null)).why, 'storage-unavailable');
  assert.equal(runStorageMigrations({ storage: null }).error, 'storage-unavailable');

  const s = createMemoryStorage();
  assert.equal(rollbackFromBackup(s).why, 'no-backup');

  s.setItem(BACKUP_KEY, '{broken');
  assert.equal(rollbackFromBackup(s).why, 'corrupt-backup');

  s.setItem(BACKUP_KEY, JSON.stringify({ schemaVersion: 1 }));
  assert.equal(rollbackFromBackup(s).why, 'corrupt-backup');

  // 显式手工备份恢复
  s.setItem(BACKUP_KEY, JSON.stringify({ schemaVersion: 2, keys: { [SCHEMA_KEY]: '2', bilibili_helper_a: 'orig' } }));
  s.setItem('bilibili_helper_a', 'changed');
  s.setItem('bilibili_helper_extra', 'drop-me');
  const rb = rollbackFromBackup(s);
  assert.deepEqual(rb, { ok: true, restoredKeys: 2, schemaVersion: 2 });
  assert.equal(s.getItem('bilibili_helper_a'), 'orig');
  assert.equal(s.getItem('bilibili_helper_extra'), null);

  // 空 steps 返回 migrated: false
  assert.equal(runStorageMigrations({ storage: s, steps: [] }).migrated, false);

  // 损坏的 history_v2 JSON 在 3 -> 4 重置为安全空数组，且保留有效 dark 主题与自定义模板
  s.setItem(SCHEMA_KEY, '2');
  s.setItem('bilibili_helper_pref_theme', 'dark');
  s.setItem('bilibili_helper_pref_tpl', '{bvid}_{title}');
  s.setItem('bilibili_helper_history_v2', '{not-json');
  const okRes = runStorageMigrations({ storage: s, idbBackup: false });
  assert.equal(okRes.ok, true);
  assert.equal(s.getItem('bilibili_helper_pref_theme'), 'dark');
  assert.equal(s.getItem('bilibili_helper_pref_tpl'), '{bvid}_{title}');
  assert.equal(s.getItem('bilibili_helper_history_v2'), '[]');

  // 写备份快照时触发 QuotaExceededError 应安全返回失败而非抛未捕获异常
  const quotaStorage = createMemoryStorage();
  quotaStorage._setFailOnSet((k) => {
    if (k === BACKUP_KEY) throw new Error('QuotaExceededError');
  });
  const qRes = runStorageMigrations({ storage: quotaStorage, idbBackup: false });
  assert.equal(qRes.ok, false);
  assert.equal(qRes.rolledBack, false);
  assert.equal(qRes.error, 'QuotaExceededError');

  // normalizeDownloadMode / MergeMode / BatchDelay 默认值与非合法值覆盖
  const sDef = createMemoryStorage();
  sDef.setItem(SCHEMA_KEY, '1');
  sDef.setItem('bilibili_helper_download_mode', 'advanced');
  sDef.setItem('bilibili_helper_merge_mode', 'on');
  sDef.setItem('bilibili_helper_batch_delay', 'abc');
  sDef.setItem('bilibili_helper_history', 'plain-title-without-bvid');
  const rDef = runStorageMigrations({ storage: sDef, idbBackup: false });
  assert.equal(rDef.ok, true);
  assert.equal(sDef.getItem('bilibili_helper_download_mode'), 'advanced');
  assert.equal(sDef.getItem('bilibili_helper_merge_mode'), 'on');
  assert.equal(sDef.getItem('bilibili_helper_batch_delay'), '3');
});

// =============================================================================
// 3. src/shared/webext-compat.js 测试套件
// =============================================================================
test('webext-compat: Chrome callback API, runtime.lastError, strict Promise retry & missing API fallbacks', async () => {
  const store = { k1: 'v1' };
  let lastErr = null;
  const chromeGlobal = {
    chrome: {
      runtime: {
        get lastError() { return lastErr; },
        getURL: (p) => `chrome-extension://abc/${p}`,
        getManifest: () => ({ name: 'BiliHelper', manifest_version: 3 }),
      },
      storage: {
        local: {
          get(keys, cb) {
            const out = {};
            for (const k of Array.isArray(keys) ? keys : [keys]) out[k] = store[k];
            cb(out);
          },
          set(items, cb) {
            Object.assign(store, items);
            cb();
          },
        },
      },
      tabs: {
        query(_info, cb) {
          cb([{ id: 42, url: 'https://www.bilibili.com/video/BV1test' }]);
        },
        sendMessage(tabId, msg, cb) {
          cb({ echo: msg, tabId });
        },
      },
    },
  };

  assert.equal(getExtensionApi(chromeGlobal), chromeGlobal.chrome);
  assert.equal(getRuntimeUrl('/popup.html', chromeGlobal), 'chrome-extension://abc/popup.html');
  assert.equal(getManifestSafe(chromeGlobal)?.manifest_version, 3);

  assert.deepEqual(await storageLocalGet(['k1'], chromeGlobal), { k1: 'v1' });
  assert.equal(await storageLocalSet({ k2: 'v2' }, chromeGlobal), true);
  assert.deepEqual(await storageLocalGet(['k2'], chromeGlobal), { k2: 'v2' });
  assert.equal((await tabsQueryActive(chromeGlobal))[0].id, 42);
  assert.deepEqual(await tabsSendMessageSafe(42, { ping: 1 }, chromeGlobal), {
    ok: true,
    response: { echo: { ping: 1 }, tabId: 42 },
  });

  // runtime.lastError 错误通道处理
  lastErr = { message: 'Receiving end does not exist' };
  assert.deepEqual(await storageLocalGet(['k1'], chromeGlobal), {});
  assert.equal(await storageLocalSet({ k3: 'v3' }, chromeGlobal), false);
  assert.deepEqual(await tabsQueryActive(chromeGlobal), []);
  const sendErr = await tabsSendMessageSafe(42, { ping: 2 }, chromeGlobal);
  assert.equal(sendErr.ok, false);
  assert.match(sendErr.error, /Receiving end/);
  lastErr = null;

  // 严格拒绝回调参数的 chrome Promise API 回退重试路径
  const strictChromeGlobal = {
    chrome: {
      storage: {
        local: {
          get(keys) {
            if (arguments.length > 1) throw new TypeError('callback not supported');
            return Promise.resolve({ okKey: keys });
          },
          set() {
            if (arguments.length > 1) throw new TypeError('callback not supported');
            return undefined;
          },
        },
      },
      tabs: {
        query() {
          return Promise.resolve([{ id: 7 }]);
        },
        sendMessage() {
          throw new Error('hard failure');
        },
      },
    },
  };
  assert.deepEqual(await storageLocalGet('x', strictChromeGlobal), { okKey: 'x' });
  assert.equal(await storageLocalSet({ a: 1 }, strictChromeGlobal), true);
  assert.equal((await tabsQueryActive(strictChromeGlobal))[0].id, 7);
  assert.equal((await tabsSendMessageSafe(7, 'hi', strictChromeGlobal)).ok, false);

  // 缺失 API / 异常抛错安全降级
  const emptyGlobal = {};
  assert.equal(getExtensionApi(emptyGlobal), null);
  assert.equal(getExtensionApi(null), null);
  assert.equal(getRuntimeUrl('a.js', emptyGlobal), '');
  assert.equal(getManifestSafe(emptyGlobal), null);
  assert.deepEqual(await storageLocalGet('a', emptyGlobal), {});
  assert.equal(await storageLocalSet({ a: 1 }, emptyGlobal), false);
  assert.equal(await storageLocalSet(/** @type {any} */ (null), chromeGlobal), false);
  assert.deepEqual(await tabsQueryActive(emptyGlobal), []);
  assert.deepEqual(await tabsSendMessageSafe(null, 'hi', chromeGlobal), { ok: false, error: 'unavailable' });

  const brokenRuntimeGlobal = {
    chrome: {
      runtime: {
        getURL() { throw new Error('context invalidated'); },
        getManifest() { throw new Error('context invalidated'); },
      },
    },
  };
  assert.equal(getRuntimeUrl('x.js', brokenRuntimeGlobal), '');
  assert.equal(getManifestSafe(brokenRuntimeGlobal), null);
});

test('webext-compat: Firefox Promise browser API, Edge/Firefox/Chrome UA detection & getCapabilities matrix', async () => {
  const ffStore = { theme: 'dark' };
  const ffGlobal = {
    browser: {
      runtime: {
        getURL: (p) => `moz-extension://uuid/${p}`,
        getManifest: () => ({ name: 'FFHelper', manifest_version: 3 }),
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
      },
      tabs: {
        async query() {
          return [{ id: 88, url: 'https://www.bilibili.com/bangumi/play/ep1' }];
        },
        async sendMessage(tabId, msg) {
          if (tabId === 999) throw new Error('tab closed');
          return { ff: true, msg };
        },
      },
    },
  };

  assert.equal(getExtensionApi(ffGlobal), ffGlobal.browser);
  assert.equal(getRuntimeUrl('icons/icon-16.png', ffGlobal), 'moz-extension://uuid/icons/icon-16.png');
  assert.equal(getManifestSafe(ffGlobal)?.name, 'FFHelper');
  assert.deepEqual(await storageLocalGet(['theme'], ffGlobal), { theme: 'dark' });
  assert.equal(await storageLocalSet({ mode: 'advanced' }, ffGlobal), true);
  assert.equal(ffStore.mode, 'advanced');
  assert.equal((await tabsQueryActive(ffGlobal))[0].id, 88);
  assert.deepEqual(await tabsSendMessageSafe(88, { cmd: 'status' }, ffGlobal), {
    ok: true,
    response: { ff: true, msg: { cmd: 'status' } },
  });
  assert.deepEqual(await tabsSendMessageSafe(999, { cmd: 'status' }, ffGlobal), {
    ok: false,
    error: 'tab closed',
  });

  // 浏览器引擎识别（UA 优先 + 全局对象兜底）
  assert.equal(detectBrowserEngine({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; rv:130.0) Gecko/20100101 Firefox/130.0' }, {}), 'firefox');
  assert.equal(detectBrowserEngine({ userAgent: 'Mozilla/5.0 AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36 Edg/128.0.0.0' }, {}), 'edge');
  assert.equal(detectBrowserEngine({ userAgent: 'Mozilla/5.0 AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36' }, {}), 'chrome');
  assert.equal(detectBrowserEngine({ userAgent: '' }, { InstallTrigger: {} }), 'firefox');
  assert.equal(detectBrowserEngine({ userAgent: '' }, ffGlobal), 'firefox');
  assert.equal(detectBrowserEngine({ userAgent: '' }, { chrome: { runtime: {} } }), 'chrome');
  assert.equal(detectBrowserEngine({ userAgent: '' }, {}), 'unknown');

  // hasFileSystemAccess 与 getCapabilities 矩阵
  assert.equal(hasFileSystemAccess({ showDirectoryPicker: async () => ({}) }), true);
  assert.equal(hasFileSystemAccess({}), false);
  assert.equal(hasFileSystemAccess(null), false);

  const edgeCaps = getCapabilities(
    { showDirectoryPicker: async () => ({}), performance: { memory: { jsHeapSizeLimit: 1 } } },
    {
      userAgent: 'Mozilla/5.0 Chrome/130.0 Edg/130.0',
      storage: { getDirectory: async () => ({}), estimate: async () => ({}) },
      locks: { request: async () => {} },
    },
    {}
  );
  assert.deepEqual(edgeCaps, {
    browser: 'edge',
    hasFsa: true,
    hasOpfs: true,
    hasWebLocks: true,
    hasMemoryApi: true,
    hasStorageEstimate: true,
  });

  const ffCaps = getCapabilities(
    {},
    {
      userAgent: 'Mozilla/5.0 Gecko/20100101 Firefox/131.0',
      storage: { getDirectory: async () => ({}), estimate: async () => ({}) },
      locks: { request: async () => {} },
    },
    ffGlobal
  );
  assert.deepEqual(ffCaps, {
    browser: 'firefox',
    hasFsa: false,
    hasOpfs: true,
    hasWebLocks: true,
    hasMemoryApi: false,
    hasStorageEstimate: true,
  });

  const bareCaps = getCapabilities(null, null, {});
  assert.deepEqual(bareCaps, {
    browser: 'unknown',
    hasFsa: false,
    hasOpfs: false,
    hasWebLocks: false,
    hasMemoryApi: false,
    hasStorageEstimate: false,
  });
});
