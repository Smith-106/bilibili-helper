#!/usr/bin/env node
// scripts/soak-1000.mjs — Gate G5：1,000 集连续长稳浸泡 + 4.5 GiB 流式 co64 合流压测门禁
// 断言：
//   Part A (1,000-Episode Soak): 0 泄漏 Blob URL、0 孤儿 OPFS 文件、日志环受限于 LOG_RING_MAX、堆增长 <= 15%
//   Part B (4.5 GiB Streaming co64): 合法 64 位 co64 + 16 字节 largesize mdat、audioDataOffset > 4 GiB、峰值堆增量 <= 256 MiB

import assert from 'node:assert/strict';

import {
  startNewBlobEpisode,
  registerBlobUrl,
  revokeAllBlobsSync,
} from '../src/media/blob-registry.js';
import {
  writePartsToOpfs,
  releaseAllOpfsLeases,
  sweepStaleOpfsFiles,
} from '../src/persistence/opfs-temp.js';
import { log, clearLogs, getLogCount } from '../src/shared/logger.js';
import { LIMITS } from '../src/shared/constants.js';
import { createRuntimeState } from '../src/state/runtime-store.js';
import { scanBoxes } from '../src/media/mp4-muxer.js';

const WARMUP_EPISODES = 50;
const SOAK_EPISODES = 1000;
const MAX_HEAP_GROWTH_RATIO = 0.15;
const HEAP_BASELINE_FLOOR = 16 * 1024 * 1024;

const VIDEO_STREAM_BYTES = 4_500_000_000; // ~4.19 GiB (> 4 GiB)
const AUDIO_STREAM_BYTES = 331_838_208; // total payload = 4_831_838_208 B (4.5 GiB)
const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MiB reused chunk
const HEADER_CAPTURE_BYTES = 64 * 1024; // 64 KiB
const MAX_PEAK_HEAP_DELTA = 256 * 1024 * 1024; // 256 MiB

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function w32(buf, off, val) {
  buf[off] = (val >>> 24) & 0xff;
  buf[off + 1] = (val >>> 16) & 0xff;
  buf[off + 2] = (val >>> 8) & 0xff;
  buf[off + 3] = val & 0xff;
}

function u32(buf, off) {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function fourcc(buf, off) {
  return String.fromCharCode(buf[off], buf[off + 1], buf[off + 2], buf[off + 3]);
}

function makeBox(type, ...chunks) {
  const parts = chunks.map((c) => (typeof c === 'string' ? Buffer.from(c, 'ascii') : c));
  const total = 8 + parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  w32(out, 0, total);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let off = 8;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.byteLength;
  }
  return out;
}

/** 构造最小合法单轨 MP4 initSegment（ftyp + moov + mvhd + trak + tkhd + mdia + minf + stbl + stco） */
function buildMinimalInitSegment(trackId, timescale, relativeChunkOffsets = [0, 1024 * 1024]) {
  const ftyp = makeBox('ftyp', 'isom', new Uint8Array([0, 0, 2, 0]), 'isom', 'iso6');

  const mvhdPayload = new Uint8Array(100);
  w32(mvhdPayload, 12, 1000); // timescale
  w32(mvhdPayload, 16, 3_600_000); // duration
  w32(mvhdPayload, 96, trackId + 1); // next_track_ID
  const mvhd = makeBox('mvhd', mvhdPayload);

  const tkhdPayload = new Uint8Array(84);
  w32(tkhdPayload, 0, 0x000003); // flags: enabled | in_movie
  w32(tkhdPayload, 12, trackId); // track_ID
  const tkhd = makeBox('tkhd', tkhdPayload);

  const mdhdPayload = new Uint8Array(24);
  w32(mdhdPayload, 12, timescale);
  const mdhd = makeBox('mdhd', mdhdPayload);

  const buildStco = (offsets) => {
    const payload = new Uint8Array(8 + offsets.length * 4);
    w32(payload, 4, offsets.length);
    offsets.forEach((o, i) => w32(payload, 8 + i * 4, o >>> 0));
    return makeBox('stco', payload);
  };

  const buildMoov = (offsets) => {
    const stbl = makeBox('stbl', buildStco(offsets));
    const minf = makeBox('minf', stbl);
    const mdia = makeBox('mdia', mdhd, minf);
    const trak = makeBox('trak', tkhd, mdia);
    return makeBox('moov', mvhd, trak);
  };

  // 先用占位 stco 测得精确 initSegment 长度，再回填指向 mdat 载荷起点的真实偏移
  const placeholderMoov = buildMoov(relativeChunkOffsets.map(() => 0));
  const initSize = ftyp.byteLength + placeholderMoov.byteLength;
  const mdatDataOffset = initSize + 8;
  const realOffsets = relativeChunkOffsets.map((rel) => mdatDataOffset + rel);
  const initSegment = concatBytes(ftyp, buildMoov(realOffsets));

  return { initSegment, mdatDataOffset };
}

/** 递归收集 moov 内全部 co64 与 stco 表（使用 streaming-muxer 导出的 readUint64BE） */
function extractChunkOffsetTables(moovBytes, readUint64BE) {
  const co64Tables = [];
  const stcoTables = [];
  const dv = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);

  function walk(start, end) {
    for (const b of scanBoxes(moovBytes, start, end)) {
      if (b.type === 'moov' || b.type === 'trak' || b.type === 'mdia' || b.type === 'minf' || b.type === 'stbl') {
        walk(b.pos + b.hdr, b.end);
      } else if (b.type === 'co64') {
        const count = u32(moovBytes, b.pos + b.hdr + 4);
        const offsets = [];
        for (let i = 0; i < count; i++) {
          offsets.push(readUint64BE(dv, b.pos + b.hdr + 8 + i * 8));
        }
        co64Tables.push(offsets);
      } else if (b.type === 'stco') {
        const count = u32(moovBytes, b.pos + b.hdr + 4);
        const offsets = [];
        for (let i = 0; i < count; i++) {
          offsets.push(u32(moovBytes, b.pos + b.hdr + 8 + i * 4));
        }
        stcoTables.push(offsets);
      }
    }
  }

  walk(0, moovBytes.byteLength);
  return { co64Tables, stcoTables };
}

/** Part A: 1,000 集连续浸泡压测（Blob Registry + OPFS Leases + Redacted Logger） */
async function runPartA1000Episodes() {
  const startedAt = Date.now();
  const liveBlobUrls = new Set();
  const liveOpfsFiles = new Set();
  const opfsMeta = new Map();
  let blobSeq = 0;

  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const mockRoot = {
    async getFileHandle(name, opts = {}) {
      if (opts?.create) {
        liveOpfsFiles.add(name);
        opfsMeta.set(name, { size: 0, lastModified: Date.now() });
      }
      return {
        kind: 'file',
        name,
        async createWritable() {
          let bytes = 0;
          return {
            async write(chunk) {
              bytes += chunk?.byteLength || chunk?.size || 0;
            },
            async close() {
              const entry = opfsMeta.get(name);
              if (entry) {
                entry.size = bytes;
                entry.lastModified = Date.now();
              }
            },
            async abort() {
              liveOpfsFiles.delete(name);
              opfsMeta.delete(name);
            },
          };
        },
        async getFile() {
          const entry = opfsMeta.get(name) || { size: 0, lastModified: Date.now() };
          return { name, size: entry.size, lastModified: entry.lastModified };
        },
      };
    },
    async removeEntry(name) {
      liveOpfsFiles.delete(name);
      opfsMeta.delete(name);
    },
    async *values() {
      for (const name of [...liveOpfsFiles]) {
        const entry = opfsMeta.get(name) || { size: 0, lastModified: Date.now() };
        yield {
          kind: 'file',
          name,
          async getFile() {
            return { name, size: entry.size, lastModified: entry.lastModified };
          },
        };
      }
    },
  };

  URL.createObjectURL = () => {
    const url = `blob:https://www.bilibili.com/soak-${++blobSeq}`;
    liveBlobUrls.add(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    liveBlobUrls.delete(url);
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      storage: {
        async getDirectory() {
          return mockRoot;
        },
      },
    },
    configurable: true,
    writable: true,
  });

  const rt = createRuntimeState();
  const reusedChunk = new Uint8Array(512);

  try {
    clearLogs();

    // 预埋 1 个超时 OPFS 残留文件并验证 sweepStaleOpfsFiles 精准清扫
    const staleName = 'bhstale0001.mp4';
    liveOpfsFiles.add(staleName);
    opfsMeta.set(staleName, { size: 512, lastModified: Date.now() - LIMITS.OPFS_STALE_MS - 60_000 });
    const swept = await sweepStaleOpfsFiles();
    assert.equal(swept, 1, `Expected 1 stale OPFS file swept, got ${swept}`);
    assert.equal(liveOpfsFiles.size, 0, 'Stale OPFS file was not removed');

    const runEpisode = async (index) => {
      startNewBlobEpisode(rt);
      const videoUrl = URL.createObjectURL(/** @type {any} */ ({}));
      const audioUrl = URL.createObjectURL(/** @type {any} */ ({}));
      registerBlobUrl(videoUrl, `ep-${index}-video.mp4`, 1024 * 1024, rt);
      registerBlobUrl(audioUrl, `ep-${index}-audio.m4a`, 128 * 1024, rt);

      const opfs = await writePartsToOpfs([reusedChunk]);
      assert.ok(opfs && opfs.name, `writePartsToOpfs failed on episode ${index}`);
      opfs.release(0);

      log(`soak ep=${index} url=https://upos.bilivideo.com/ep${index}.m4s?sign=secret_${index}&bili_jct=csrf_${index}`);
      log(`soak ep=${index} done SESSDATA=tok_${index}`);
    };

    // 热身 50 集稳定 V8 分配器与日志环
    for (let i = 1; i <= WARMUP_EPISODES; i++) {
      await runEpisode(i);
    }
    revokeAllBlobsSync(rt);
    releaseAllOpfsLeases();
    await sleep(20);
    globalThis.gc?.();
    const baselineHeap = process.memoryUsage().heapUsed;

    // 正式连续运行 1,000 集
    for (let ep = 1; ep <= SOAK_EPISODES; ep++) {
      await runEpisode(ep);
      if (ep % 250 === 0) {
        console.log(
          `[soak-1000] progress=${ep}/${SOAK_EPISODES} liveBlobs=${liveBlobUrls.size} liveOpfs=${liveOpfsFiles.size} logs=${getLogCount()}`
        );
      }
    }

    revokeAllBlobsSync(rt);
    releaseAllOpfsLeases();
    await sleep(50);
    globalThis.gc?.();
    const finalHeap = process.memoryUsage().heapUsed;

    const denom = Math.max(baselineHeap, HEAP_BASELINE_FLOOR);
    const heapGrowthRatio = (finalHeap - baselineHeap) / denom;
    const logCount = getLogCount();

    assert.equal(liveBlobUrls.size, 0, `Leaked Blob URLs detected: ${liveBlobUrls.size}`);
    assert.equal(liveOpfsFiles.size, 0, `Orphan OPFS files detected: ${liveOpfsFiles.size}`);
    assert.ok(
      logCount <= LIMITS.LOG_RING_MAX,
      `Log ring overflow: ${logCount} > ${LIMITS.LOG_RING_MAX}`
    );
    assert.ok(
      heapGrowthRatio <= MAX_HEAP_GROWTH_RATIO,
      `Heap growth ratio ${(heapGrowthRatio * 100).toFixed(2)}% exceeds budget ${(MAX_HEAP_GROWTH_RATIO * 100).toFixed(0)}% (baseline=${baselineHeap}, final=${finalHeap})`
    );

    const elapsedMs = Date.now() - startedAt;
    console.log(
      `SOAK-1000-OK episodes=${SOAK_EPISODES} liveBlobs=${liveBlobUrls.size} liveOpfs=${liveOpfsFiles.size} logs=${logCount}/${LIMITS.LOG_RING_MAX} heapGrowth=${(heapGrowthRatio * 100).toFixed(2)}% elapsed=${elapsedMs}ms`
    );
  } finally {
    revokeAllBlobsSync(rt);
    releaseAllOpfsLeases();
    clearLogs();
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    } else {
      delete globalThis.navigator;
    }
  }
}

/** Part B: 4.5 GiB 流式 64 位 co64 MP4 合流验证 */
async function runPartB45GbCo64() {
  const startedAt = Date.now();
  const { streamMuxCo64Mp4, readUint64BE } = await import('../src/media/streaming-muxer.js');

  const videoInitInfo = buildMinimalInitSegment(1, 90_000, [0, 1024 * 1024]);
  const audioInitInfo = buildMinimalInitSegment(2, 48_000, [0, 65_536]);

  // 单个复用 4 MiB 缓冲区，流式吐出 4.5 GiB 载荷而无需分配 4.5 GiB 内存
  const reusedChunk = new Uint8Array(CHUNK_SIZE_BYTES);
  reusedChunk[0] = 0x42;
  reusedChunk[reusedChunk.length - 1] = 0x24;

  function makeStreamGenerator(totalBytes) {
    return function* generateChunks() {
      let remaining = totalBytes;
      while (remaining > 0) {
        if (remaining >= reusedChunk.byteLength) {
          yield reusedChunk;
          remaining -= reusedChunk.byteLength;
        } else {
          yield reusedChunk.subarray(0, remaining);
          remaining = 0;
        }
      }
    };
  }

  const headerBuf = new Uint8Array(HEADER_CAPTURE_BYTES);
  let headerCaptured = 0;
  let totalStreamedBytes = 0;
  let writeCount = 0;
  let closed = false;

  globalThis.gc?.();
  const startHeap = process.memoryUsage().heapUsed;
  let peakHeapDelta = 0;
  const sampleHeap = () => {
    const delta = process.memoryUsage().heapUsed - startHeap;
    if (delta > peakHeapDelta) peakHeapDelta = delta;
  };

  const virtualWritable = {
    async write(chunk) {
      const len = chunk.byteLength;
      if (headerCaptured < HEADER_CAPTURE_BYTES && len > 0) {
        const take = Math.min(len, HEADER_CAPTURE_BYTES - headerCaptured);
        headerBuf.set(chunk.subarray(0, take), headerCaptured);
        headerCaptured += take;
      }
      totalStreamedBytes += len;
      writeCount++;
      if ((writeCount & 15) === 0) sampleHeap();
    },
    async close() {
      closed = true;
      sampleHeap();
    },
    async abort() {
      closed = false;
    },
  };

  const res = await streamMuxCo64Mp4({
    videoTrack: {
      initSegment: videoInitInfo.initSegment,
      mdatDataOffset: videoInitInfo.mdatDataOffset,
      mdatSize: VIDEO_STREAM_BYTES,
      readMdatChunks: makeStreamGenerator(VIDEO_STREAM_BYTES),
    },
    audioTrack: {
      initSegment: audioInitInfo.initSegment,
      mdatDataOffset: audioInitInfo.mdatDataOffset,
      mdatSize: AUDIO_STREAM_BYTES,
      readMdatChunks: makeStreamGenerator(AUDIO_STREAM_BYTES),
    },
    writable: virtualWritable,
  });

  sampleHeap();

  // 1) 基本返回契约
  assert.equal(res.ok, true, `streamMuxCo64Mp4 failed: ${res.why || 'unknown'}`);
  assert.equal(res.co64Used, true, 'Expected co64Used === true');
  assert.equal(closed, true, 'Expected virtual writable.close() to be called');

  // 2) 严格 > 4.5 GiB 总字节一致校验
  const fourGiB = 4 * 1024 ** 3;
  const fourPointFiveGiB = VIDEO_STREAM_BYTES + AUDIO_STREAM_BYTES;
  assert.equal(totalStreamedBytes, res.totalBytes, `Streamed bytes mismatch: ${totalStreamedBytes} !== ${res.totalBytes}`);
  assert.ok(res.totalBytes > fourGiB, `totalBytes must exceed 4 GiB, got ${res.totalBytes}`);
  assert.ok(res.totalBytes > fourPointFiveGiB, `totalBytes must exceed 4.5 GiB payload (${fourPointFiveGiB}), got ${res.totalBytes}`);
  assert.ok(res.audioDataOffset > 0xffffffff, `audioDataOffset must strictly exceed 4 GiB (0xffffffff), got ${res.audioDataOffset}`);

  // 3) 校验捕获的前 64 KiB 头部（ftyp + moov + co64 + 16B mdat largesize）
  const captured = headerBuf.subarray(0, headerCaptured);
  const topBoxes = scanBoxes(captured, 0, Math.min(captured.byteLength, res.mdatStartOffset));
  const ftypBox = topBoxes.find((b) => b.type === 'ftyp');
  const moovBox = topBoxes.find((b) => b.type === 'moov');
  assert.ok(ftypBox, 'Missing ftyp box in captured header');
  assert.ok(moovBox, 'Missing moov box in captured header');

  const { co64Tables, stcoTables } = extractChunkOffsetTables(
    captured.subarray(moovBox.pos, moovBox.end),
    readUint64BE
  );
  assert.equal(stcoTables.length, 0, `Expected 0 legacy stco boxes after co64 upgrade, got ${stcoTables.length}`);
  assert.equal(co64Tables.length, 2, `Expected 2 co64 boxes (video + audio), got ${co64Tables.length}`);
  assert.equal(co64Tables[0][0], res.videoDataOffset, `Video co64[0] mismatch: ${co64Tables[0][0]} !== ${res.videoDataOffset}`);
  assert.equal(co64Tables[0][1], res.videoDataOffset + 1024 * 1024, 'Video co64[1] offset delta mismatch');
  assert.equal(co64Tables[1][0], res.audioDataOffset, `Audio co64[0] mismatch: ${co64Tables[1][0]} !== ${res.audioDataOffset}`);
  assert.equal(co64Tables[1][1], res.audioDataOffset + 65_536, 'Audio co64[1] offset delta mismatch');

  // 4) 校验 16 字节 64 位 mdat largesize 头部
  const mdatPos = res.mdatStartOffset;
  assert.ok(mdatPos + 16 <= captured.byteLength, 'Captured header too short for 16-byte mdat header');
  const mdatDv = new DataView(captured.buffer, captured.byteOffset + mdatPos, 16);
  const size32 = mdatDv.getUint32(0, false);
  const mdatType = fourcc(captured, mdatPos + 4);
  const largeSizeBig = mdatDv.getBigUint64(8, false);
  const largeSizeRead = BigInt(readUint64BE(mdatDv, 8));
  assert.equal(size32, 1, `Expected mdat size32 === 1 (largesize marker), got ${size32}`);
  assert.equal(mdatType, 'mdat', `Expected 'mdat' fourcc, got '${mdatType}'`);
  assert.equal(largeSizeBig, BigInt(res.mdatBoxSize), `mdat largesize mismatch: ${largeSizeBig} !== ${res.mdatBoxSize}`);
  assert.equal(largeSizeRead, BigInt(res.mdatBoxSize), `readUint64BE mdat largesize mismatch: ${largeSizeRead} !== ${res.mdatBoxSize}`);

  // 5) 峰值堆增量 <= 256 MiB
  assert.ok(
    peakHeapDelta <= MAX_PEAK_HEAP_DELTA,
    `Peak heap delta ${(peakHeapDelta / (1024 * 1024)).toFixed(2)} MiB exceeds budget 256 MiB`
  );

  const elapsedMs = Date.now() - startedAt;
  const peakMb = (peakHeapDelta / (1024 * 1024)).toFixed(2);
  console.log(
    `SOAK-4.5GB-CO64-OK totalBytes=${res.totalBytes} videoOff=${res.videoDataOffset} audioOff=${res.audioDataOffset} mdatBoxSize=${res.mdatBoxSize} peakHeapDelta=${peakMb}MB elapsed=${elapsedMs}ms`
  );
}

async function main() {
  const totalStart = Date.now();
  await runPartA1000Episodes();
  await runPartB45GbCo64();
  const totalElapsed = Date.now() - totalStart;
  console.log(`SOAK-ALL-PASS totalElapsed=${totalElapsed}ms`);
}

main().catch((err) => {
  console.error('SOAK-FAIL:', err?.stack || err);
  process.exit(1);
});
