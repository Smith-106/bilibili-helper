// >4 GB 流式 64 位 co64 / largesize MP4 无损合流器（零第三方依赖、恒定低内存）
// 仅在内存中驻留 initSegment（ftyp + moov）与单个当前流块，支持 4.5 GB+ 超大文件逐块直写磁盘

import { buildUdtaMetaBox, hasEncryptedBox, scanBoxes } from './mp4-muxer.js';

/** 32 位 stco 偏移上限（4 GiB - 1），超过该阈值必须使用 64 位 co64 */
export const CO64_THRESHOLD_BYTES = 0xffffffff;

const MAX_UINT64 = 0xffffffffffffffffn;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MDAT_LARGE_HEADER_BYTES = 16;

function toDataView(buf) {
  if (buf instanceof DataView) return buf;
  if (ArrayBuffer.isView(buf)) {
    return new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  throw new TypeError('expected DataView or TypedArray');
}

function toBigIntValue(value, label = 'value') {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)) {
    return BigInt(value);
  }
  throw new RangeError(`invalid integer ${label}: ${String(value)}`);
}

function writeFourcc(buf, offset, tag) {
  buf[offset] = tag.charCodeAt(0);
  buf[offset + 1] = tag.charCodeAt(1);
  buf[offset + 2] = tag.charCodeAt(2);
  buf[offset + 3] = tag.charCodeAt(3);
}

function makeBox(type, children) {
  const payloadLen = children.reduce((sum, c) => sum + c.byteLength, 0);
  const total = 8 + payloadLen;
  if (total > CO64_THRESHOLD_BYTES) {
    throw new RangeError(`box ${type} exceeds 32-bit container limit`);
  }
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, total, false);
  writeFourcc(out, 4, type);
  let off = 8;
  for (const child of children) {
    out.set(child, off);
    off += child.byteLength;
  }
  return out;
}

function findBox(boxes, type) {
  return boxes.find((b) => b.type === type) || null;
}

function readUint64BEBigInt(dv, offset) {
  const view = toDataView(dv);
  const hi = BigInt(view.getUint32(offset, false));
  const lo = BigInt(view.getUint32(offset + 4, false));
  return (hi << 32n) | lo;
}

/**
 * 以 BigInt 精确写入 64 位无符号大端整数（支持 >4 GiB 至 2^64-1）
 * @param {DataView | Uint8Array} dv
 * @param {number} offset
 * @param {number | bigint} value
 */
export function writeUint64BE(dv, offset, value) {
  const view = toDataView(dv);
  const big = toBigIntValue(value, 'uint64');
  if (big < 0n || big > MAX_UINT64) {
    throw new RangeError(`uint64 out of range: ${big.toString()}`);
  }
  const hi = Number((big >> 32n) & 0xffffffffn);
  const lo = Number(big & 0xffffffffn);
  view.setUint32(offset, hi, false);
  view.setUint32(offset + 4, lo, false);
}

/**
 * 以 BigInt 精确读取 64 位无符号大端整数（支持 >4 GiB 至 Number.MAX_SAFE_INTEGER）
 * @param {DataView | Uint8Array} dv
 * @param {number} offset
 * @returns {number}
 */
export function readUint64BE(dv, offset) {
  const big = readUint64BEBigInt(dv, offset);
  if (big > MAX_SAFE_BIGINT) {
    throw new RangeError(`uint64 exceeds Number.MAX_SAFE_INTEGER: ${big.toString()}`);
  }
  return Number(big);
}

/**
 * 将 32 位 stco 载荷（version/flags + entry_count + 4B*N）升级为完整 64 位 co64 Box
 * @param {Uint8Array} stcoPayload
 * @param {bigint | number} deltaBigInt
 * @returns {Uint8Array}
 */
export function upgradeStcoToCo64(stcoPayload, deltaBigInt) {
  if (!(stcoPayload instanceof Uint8Array) || stcoPayload.byteLength < 8) {
    throw new Error('invalid stco payload');
  }
  const srcDv = toDataView(stcoPayload);
  const count = srcDv.getUint32(4, false);
  if (8 + count * 4 > stcoPayload.byteLength) {
    throw new Error('truncated stco payload');
  }
  const delta = toBigIntValue(deltaBigInt ?? 0n, 'delta');
  const boxSize = 16 + count * 8;
  const out = new Uint8Array(boxSize);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, boxSize, false);
  writeFourcc(out, 4, 'co64');
  outDv.setUint32(8, 0, false); // version=0, flags=0
  outDv.setUint32(12, count, false);

  for (let i = 0; i < count; i++) {
    const oldOff = BigInt(srcDv.getUint32(8 + i * 4, false));
    const nextOff = oldOff + delta;
    if (nextOff < 0n) {
      throw new RangeError(`negative co64 offset at index ${i}`);
    }
    writeUint64BE(outDv, 16 + i * 8, nextOff);
  }
  return out;
}

/**
 * 按 64 位 BigInt 偏移增量重写已有 co64 载荷（version/flags + entry_count + 8B*N）为完整 co64 Box
 * @param {Uint8Array} co64Payload
 * @param {bigint | number} deltaBigInt
 * @returns {Uint8Array}
 */
export function rewriteCo64(co64Payload, deltaBigInt) {
  if (!(co64Payload instanceof Uint8Array) || co64Payload.byteLength < 8) {
    throw new Error('invalid co64 payload');
  }
  const srcDv = toDataView(co64Payload);
  const count = srcDv.getUint32(4, false);
  if (8 + count * 8 > co64Payload.byteLength) {
    throw new Error('truncated co64 payload');
  }
  const delta = toBigIntValue(deltaBigInt ?? 0n, 'delta');
  const boxSize = 16 + count * 8;
  const out = new Uint8Array(boxSize);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, boxSize, false);
  writeFourcc(out, 4, 'co64');
  outDv.setUint32(8, 0, false); // version=0, flags=0
  outDv.setUint32(12, count, false);

  for (let i = 0; i < count; i++) {
    const oldOff = readUint64BEBigInt(srcDv, 8 + i * 8);
    const nextOff = oldOff + delta;
    if (nextOff < 0n) {
      throw new RangeError(`negative co64 offset at index ${i}`);
    }
    writeUint64BE(outDv, 16 + i * 8, nextOff);
  }
  return out;
}

function readTrakId(trakBytes) {
  const top = scanBoxes(trakBytes, 0, trakBytes.byteLength);
  const trakBox = top[0];
  if (!trakBox || trakBox.type !== 'trak') return 0;
  const tkhd = findBox(scanBoxes(trakBytes, trakBox.pos + trakBox.hdr, trakBox.end), 'tkhd');
  if (!tkhd) return 0;
  const ver = trakBytes[tkhd.pos + tkhd.hdr];
  const off = tkhd.pos + tkhd.hdr + (ver === 1 ? 20 : 12);
  if (off + 4 > tkhd.end) return 0;
  return toDataView(trakBytes).getUint32(off, false);
}

function patchTkhdTrackId(tkhdBytes, hdrLen, newTrackId) {
  const copy = new Uint8Array(tkhdBytes);
  if (newTrackId != null && Number.isInteger(newTrackId) && newTrackId > 0) {
    const ver = copy[hdrLen];
    const idOff = hdrLen + (ver === 1 ? 20 : 12);
    if (idOff + 4 <= copy.byteLength) {
      toDataView(copy).setUint32(idOff, newTrackId >>> 0, false);
    }
  }
  return copy;
}

function patchMvhdNextTrackId(mvhdBytes, hdrLen, nextId) {
  const copy = new Uint8Array(mvhdBytes);
  const ver = copy[hdrLen];
  const off = hdrLen + (ver === 1 ? 108 : 96);
  if (off + 4 <= copy.byteLength) {
    toDataView(copy).setUint32(off, nextId >>> 0, false);
  }
  return copy;
}

/**
 * 递归重写单个 trak Box：更新 tkhd.track_ID，将 stbl 内的 stco 升级为 co64（或重写既有 co64），
 * 原样保留 edts/elst 与其余全部采样表，并精确重算所有父容器 Box 长度
 * @param {Uint8Array} trakBytes
 * @param {bigint | number} deltaBigInt
 * @param {number | null} [newTrackId]
 * @returns {Uint8Array}
 */
export function rewriteTrakToCo64(trakBytes, deltaBigInt, newTrackId = null) {
  if (!(trakBytes instanceof Uint8Array) || trakBytes.byteLength < 8) {
    throw new Error('invalid trak box');
  }
  const top = scanBoxes(trakBytes, 0, trakBytes.byteLength);
  const root = top[0];
  if (!root || root.type !== 'trak') {
    throw new Error('expected trak box');
  }
  const delta = toBigIntValue(deltaBigInt ?? 0n, 'delta');

  function rebuildBox(buf, start, end, type) {
    /** @type {Uint8Array[]} */
    const children = [];
    for (const b of scanBoxes(buf, start, end)) {
      if (type === 'trak' && b.type === 'tkhd') {
        children.push(patchTkhdTrackId(buf.subarray(b.pos, b.end), b.hdr, newTrackId));
      } else if (
        (type === 'trak' && b.type === 'mdia') ||
        (type === 'mdia' && b.type === 'minf') ||
        (type === 'minf' && b.type === 'stbl')
      ) {
        children.push(rebuildBox(buf, b.pos + b.hdr, b.end, b.type));
      } else if (type === 'stbl' && b.type === 'stco') {
        children.push(upgradeStcoToCo64(buf.subarray(b.pos + b.hdr, b.end), delta));
      } else if (type === 'stbl' && b.type === 'co64') {
        children.push(rewriteCo64(buf.subarray(b.pos + b.hdr, b.end), delta));
      } else {
        // 完整保留 edts/elst、stsd、stts、ctts、stsc、stsz、stss 等所有无关子 Box
        children.push(buf.subarray(b.pos, b.end));
      }
    }
    return makeBox(type, children);
  }

  return rebuildBox(trakBytes, root.pos + root.hdr, root.end, 'trak');
}

function findMinChunkOffset(trakBytes) {
  /** @type {bigint | null} */
  let minOff = null;
  function walk(buf, start, end) {
    for (const b of scanBoxes(buf, start, end)) {
      if (b.type === 'trak' || b.type === 'mdia' || b.type === 'minf' || b.type === 'stbl') {
        walk(buf, b.pos + b.hdr, b.end);
      } else if (b.type === 'stco') {
        const p = b.pos + b.hdr;
        if (p + 8 > b.end) continue;
        const dv = toDataView(buf);
        const cnt = dv.getUint32(p + 4, false);
        for (let i = 0; i < cnt && p + 8 + (i + 1) * 4 <= b.end; i++) {
          const val = BigInt(dv.getUint32(p + 8 + i * 4, false));
          if (minOff === null || val < minOff) minOff = val;
        }
      } else if (b.type === 'co64') {
        const p = b.pos + b.hdr;
        if (p + 8 > b.end) continue;
        const dv = toDataView(buf);
        const cnt = dv.getUint32(p + 4, false);
        for (let i = 0; i < cnt && p + 8 + (i + 1) * 8 <= b.end; i++) {
          const val = readUint64BEBigInt(dv, p + 8 + i * 8);
          if (minOff === null || val < minOff) minOff = val;
        }
      }
    }
  }
  walk(trakBytes, 0, trakBytes.byteLength);
  return minOff;
}

function inferSourceMdatOffset(initBuf, trakBytes) {
  const top = scanBoxes(initBuf, 0, initBuf.byteLength);
  const mdat = findBox(top, 'mdat');
  if (mdat) return BigInt(mdat.pos + mdat.hdr);

  const minOff = findMinChunkOffset(trakBytes);
  if (minOff === null || minOff === 0n) return 0n;

  const initLen = BigInt(initBuf.byteLength);
  if (minOff === initLen + 16n) return initLen + 16n;
  if (minOff >= initLen + 8n) return initLen + 8n;
  return minOff;
}

function extractOrBuildFtyp(initBuf) {
  const top = scanBoxes(initBuf, 0, initBuf.byteLength);
  const ftyp = findBox(top, 'ftyp');
  if (ftyp) return new Uint8Array(initBuf.subarray(ftyp.pos, ftyp.end));
  const out = new Uint8Array(24);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 24, false);
  writeFourcc(out, 4, 'ftyp');
  writeFourcc(out, 8, 'isom');
  dv.setUint32(12, 512, false);
  writeFourcc(out, 16, 'isom');
  writeFourcc(out, 20, 'iso6');
  return out;
}

/**
 * 构造流式 64 位 co64 合流所需的 moov Box（支持直接给定目标偏移或按 videoMdatSize 自动两轮定长收敛）
 * @param {Uint8Array} videoInit
 * @param {Uint8Array} audioInit
 * @param {{
 *   videoMdatOffset?: number | bigint | null,
 *   audioMdatOffset?: number | bigint | null,
 *   videoSrcMdatOffset?: number | bigint | null,
 *   audioSrcMdatOffset?: number | bigint | null,
 *   videoMdatSize?: number | bigint | null,
 *   metadata?: Record<string, any> | null,
 * }} [options]
 * @returns {Uint8Array}
 */
export function buildStreamingMoov(videoInit, audioInit, options = {}) {
  if (!(videoInit instanceof Uint8Array) || !(audioInit instanceof Uint8Array)) {
    throw new TypeError('invalid initSegment');
  }
  const {
    videoMdatOffset = null,
    audioMdatOffset = null,
    videoSrcMdatOffset = null,
    audioSrcMdatOffset = null,
    videoMdatSize = null,
    metadata = null,
  } = options || {};

  const vTop = scanBoxes(videoInit, 0, videoInit.byteLength);
  const aTop = scanBoxes(audioInit, 0, audioInit.byteLength);
  const vMoov = findBox(vTop, 'moov');
  const aMoov = findBox(aTop, 'moov');
  if (!vMoov || !aMoov) {
    throw new Error('no-moov');
  }

  if (hasEncryptedBox(videoInit, 0, videoInit.byteLength) || hasEncryptedBox(audioInit, 0, audioInit.byteLength)) {
    throw new Error('encrypted');
  }

  const vMoovKids = scanBoxes(videoInit, vMoov.pos + vMoov.hdr, vMoov.end);
  const aMoovKids = scanBoxes(audioInit, aMoov.pos + aMoov.hdr, aMoov.end);
  const vMvhd = findBox(vMoovKids, 'mvhd');
  const vTrak = findBox(vMoovKids, 'trak');
  const aTrak = findBox(aMoovKids, 'trak');
  if (!vMvhd || !vTrak || !aTrak) {
    throw new Error('no-trak');
  }

  const vTrakSlice = videoInit.subarray(vTrak.pos, vTrak.end);
  const aTrakSlice = audioInit.subarray(aTrak.pos, aTrak.end);

  const vTrackId = readTrakId(vTrakSlice) || 1;
  const rawATrackId = readTrakId(aTrakSlice) || 2;
  const aTrackId = rawATrackId === vTrackId ? (vTrackId === 1 ? 2 : 1) : rawATrackId;
  const mvhdPatched = patchMvhdNextTrackId(
    videoInit.subarray(vMvhd.pos, vMvhd.end),
    vMvhd.hdr,
    Math.max(vTrackId, aTrackId) + 1
  );
  const udtaMetaBox = buildUdtaMetaBox(metadata);

  const assembleMoov = (vDelta, aDelta) => {
    const vTrakCo64 = rewriteTrakToCo64(vTrakSlice, vDelta, vTrackId);
    const aTrakCo64 = rewriteTrakToCo64(aTrakSlice, aDelta, aTrackId);
    /** @type {Uint8Array[]} */
    const kids = [mvhdPatched, vTrakCo64, aTrakCo64];
    if (udtaMetaBox) kids.push(udtaMetaBox);
    return makeBox('moov', kids);
  };

  // 第 1 轮：占位偏移 0n 升级 stco -> co64，测得精确不变的 moov 字节长度
  const placeholderMoov = assembleMoov(0n, 0n);

  const vSrc =
    videoSrcMdatOffset != null ? toBigIntValue(videoSrcMdatOffset, 'videoSrcMdatOffset') : inferSourceMdatOffset(videoInit, vTrakSlice);
  const aSrc =
    audioSrcMdatOffset != null ? toBigIntValue(audioSrcMdatOffset, 'audioSrcMdatOffset') : inferSourceMdatOffset(audioInit, aTrakSlice);

  /** @type {bigint} */
  let targetVOffset;
  /** @type {bigint} */
  let targetAOffset;
  if (videoMdatOffset != null && audioMdatOffset != null) {
    targetVOffset = toBigIntValue(videoMdatOffset, 'videoMdatOffset');
    targetAOffset = toBigIntValue(audioMdatOffset, 'audioMdatOffset');
  } else if (videoMdatSize != null) {
    const ftypOut = extractOrBuildFtyp(videoInit);
    const mdatStartOffset = BigInt(ftypOut.byteLength) + BigInt(placeholderMoov.byteLength);
    targetVOffset = mdatStartOffset + BigInt(MDAT_LARGE_HEADER_BYTES);
    targetAOffset = targetVOffset + toBigIntValue(videoMdatSize, 'videoMdatSize');
  } else {
    throw new Error('missing-mdat-offset');
  }

  // 第 2 轮：写入最终 64 位偏移并校验 moov 长度严格不变（co64 项宽恒定 8 字节）
  const finalMoov = assembleMoov(targetVOffset - vSrc, targetAOffset - aSrc);
  if (finalMoov.byteLength !== placeholderMoov.byteLength) {
    throw new Error('moov-size-drift');
  }
  return finalMoov;
}

/**
 * 从标准内存 MP4 缓冲区提取流式合流所需的轨道描述（支持 32 位与 64 位 largesize mdat）
 * @param {Uint8Array} mp4Bytes
 * @param {{ chunkSize?: number }} [opts]
 */
export function extractTrackForStreaming(mp4Bytes, opts = {}) {
  if (!(mp4Bytes instanceof Uint8Array) || mp4Bytes.byteLength < 8) {
    throw new Error('invalid mp4 buffer');
  }
  const top = scanBoxes(mp4Bytes, 0, mp4Bytes.byteLength);
  const ftyp = findBox(top, 'ftyp');
  const moov = findBox(top, 'moov');
  const mdat = findBox(top, 'mdat');
  if (!moov) throw new Error('no-moov');
  if (!mdat) throw new Error('no-mdat');

  const ftypSlice = ftyp ? mp4Bytes.subarray(ftyp.pos, ftyp.end) : null;
  const moovSlice = mp4Bytes.subarray(moov.pos, moov.end);
  const initLen = (ftypSlice ? ftypSlice.byteLength : 0) + moovSlice.byteLength;
  const initSegment = new Uint8Array(initLen);
  let off = 0;
  if (ftypSlice) {
    initSegment.set(ftypSlice, off);
    off += ftypSlice.byteLength;
  }
  initSegment.set(moovSlice, off);

  const mdatDataOffset = mdat.pos + mdat.hdr;
  const mdatEnd = mdat.end;
  const mdatSize = mdatEnd - mdatDataOffset;
  const step = Math.max(1024, Number(opts?.chunkSize) || 65536);

  async function* readMdatChunks() {
    for (let cursor = mdatDataOffset; cursor < mdatEnd; cursor += step) {
      yield mp4Bytes.subarray(cursor, Math.min(cursor + step, mdatEnd));
    }
  }

  return {
    initSegment,
    mdatDataOffset,
    mdatSize,
    readMdatChunks,
  };
}

function isValidTrack(track) {
  return (
    track &&
    typeof track === 'object' &&
    track.initSegment instanceof Uint8Array &&
    typeof track.mdatSize === 'number' &&
    Number.isFinite(track.mdatSize) &&
    Number.isInteger(track.mdatSize) &&
    track.mdatSize >= 0 &&
    typeof track.readMdatChunks === 'function'
  );
}

function toUint8Chunk(chunk) {
  if (chunk instanceof Uint8Array) return chunk;
  if (ArrayBuffer.isView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (chunk instanceof ArrayBuffer) {
    return new Uint8Array(chunk);
  }
  throw new TypeError('invalid mdat chunk');
}

async function safeAbortWritable(writable) {
  try {
    if (writable && typeof writable.abort === 'function') {
      await writable.abort();
    }
  } catch {}
}

/**
 * 恒定低内存流式 64 位 co64 MP4 合流器：
 * 顺序写出 ftyp -> co64 moov -> 16 字节 64 位 mdat largesize 头部 -> 视频流块 -> 音频流块 -> close()
 * 绝不在内存中全量缓存 mdat，适用于 4.5 GB+ 超大视频无损合流
 * @param {{
 *   videoTrack: { initSegment: Uint8Array, mdatDataOffset?: number, mdatSize: number, readMdatChunks: () => AsyncIterable<Uint8Array> | Iterable<Uint8Array> },
 *   audioTrack: { initSegment: Uint8Array, mdatDataOffset?: number, mdatSize: number, readMdatChunks: () => AsyncIterable<Uint8Array> | Iterable<Uint8Array> },
 *   writable: { write: (chunk: Uint8Array) => Promise<any> | any, close: () => Promise<any> | any, abort?: () => Promise<any> | any },
 *   metadata?: Record<string, any> | null,
 *   onProgress?: ((info: { phase: 'video' | 'audio', writtenBytes: number, totalBytes: number, percent: number }) => void) | null,
 *   signal?: AbortSignal | null,
 * }} params
 */
export async function streamMuxCo64Mp4({
  videoTrack,
  audioTrack,
  writable,
  metadata = null,
  onProgress = null,
  signal = null,
} = /** @type {any} */ ({})) {
  if (
    !isValidTrack(videoTrack) ||
    !isValidTrack(audioTrack) ||
    !writable ||
    typeof writable.write !== 'function' ||
    typeof writable.close !== 'function'
  ) {
    return { ok: false, why: 'invalid-input' };
  }

  if (signal?.aborted) {
    await safeAbortWritable(writable);
    return { ok: false, cancelled: true, why: 'aborted' };
  }

  try {
    if (
      hasEncryptedBox(videoTrack.initSegment, 0, videoTrack.initSegment.byteLength) ||
      hasEncryptedBox(audioTrack.initSegment, 0, audioTrack.initSegment.byteLength)
    ) {
      await safeAbortWritable(writable);
      return { ok: false, why: 'encrypted' };
    }

    const ftypOut = extractOrBuildFtyp(videoTrack.initSegment);
    const videoMdatSizeBig = BigInt(videoTrack.mdatSize);
    const audioMdatSizeBig = BigInt(audioTrack.mdatSize);

    const moovOut = buildStreamingMoov(videoTrack.initSegment, audioTrack.initSegment, {
      videoSrcMdatOffset: videoTrack.mdatDataOffset ?? null,
      audioSrcMdatOffset: audioTrack.mdatDataOffset ?? null,
      videoMdatSize: videoMdatSizeBig,
      metadata,
    });

    const mdatStartOffsetBig = BigInt(ftypOut.byteLength) + BigInt(moovOut.byteLength);
    const mdatBoxSizeBig = BigInt(MDAT_LARGE_HEADER_BYTES) + videoMdatSizeBig + audioMdatSizeBig;
    const videoDataOffsetBig = mdatStartOffsetBig + BigInt(MDAT_LARGE_HEADER_BYTES);
    const audioDataOffsetBig = videoDataOffsetBig + videoMdatSizeBig;
    const totalBytesBig = mdatStartOffsetBig + mdatBoxSizeBig;

    // 16 字节 64 位 largesize mdat 头部：[0,0,0,1, 'm','d','a','t', uint64BE(mdatBoxSize)]
    const mdatHdr = new Uint8Array(MDAT_LARGE_HEADER_BYTES);
    const mdatDv = new DataView(mdatHdr.buffer);
    mdatDv.setUint32(0, 1, false);
    writeFourcc(mdatHdr, 4, 'mdat');
    writeUint64BE(mdatDv, 8, mdatBoxSizeBig);

    await writable.write(ftypOut);
    await writable.write(moovOut);
    await writable.write(mdatHdr);

    let writtenTotal = BigInt(ftypOut.byteLength + moovOut.byteLength + MDAT_LARGE_HEADER_BYTES);

    const emitProgress = (phase) => {
      if (typeof onProgress !== 'function') return;
      try {
        const pct = totalBytesBig > 0n ? Math.min(100, Number((writtenTotal * 100n) / totalBytesBig)) : 100;
        onProgress({
          phase,
          writtenBytes: Number(writtenTotal),
          totalBytes: Number(totalBytesBig),
          percent: pct,
        });
      } catch {}
    };

    // 逐块流式写出视频 mdat 载荷（绝不合并缓存）
    let videoWritten = 0n;
    for await (const rawChunk of videoTrack.readMdatChunks()) {
      if (signal?.aborted) {
        await safeAbortWritable(writable);
        return { ok: false, cancelled: true, why: 'aborted' };
      }
      const chunk = toUint8Chunk(rawChunk);
      if (chunk.byteLength === 0) continue;
      await writable.write(chunk);
      videoWritten += BigInt(chunk.byteLength);
      writtenTotal += BigInt(chunk.byteLength);
      emitProgress('video');
    }
    if (videoWritten !== videoMdatSizeBig) {
      await safeAbortWritable(writable);
      return { ok: false, why: 'size-mismatch' };
    }

    // 逐块流式写出音频 mdat 载荷
    let audioWritten = 0n;
    for await (const rawChunk of audioTrack.readMdatChunks()) {
      if (signal?.aborted) {
        await safeAbortWritable(writable);
        return { ok: false, cancelled: true, why: 'aborted' };
      }
      const chunk = toUint8Chunk(rawChunk);
      if (chunk.byteLength === 0) continue;
      await writable.write(chunk);
      audioWritten += BigInt(chunk.byteLength);
      writtenTotal += BigInt(chunk.byteLength);
      emitProgress('audio');
    }
    if (audioWritten !== audioMdatSizeBig) {
      await safeAbortWritable(writable);
      return { ok: false, why: 'size-mismatch' };
    }

    if (signal?.aborted) {
      await safeAbortWritable(writable);
      return { ok: false, cancelled: true, why: 'aborted' };
    }

    await writable.close();

    return {
      ok: true,
      totalBytes: Number(totalBytesBig),
      co64Used: true,
      mdatStartOffset: Number(mdatStartOffsetBig),
      mdatBoxSize: Number(mdatBoxSizeBig),
      videoDataOffset: Number(videoDataOffsetBig),
      audioDataOffset: Number(audioDataOffsetBig),
    };
  } catch (err) {
    await safeAbortWritable(writable);
    if (signal?.aborted || err?.name === 'AbortError') {
      return { ok: false, cancelled: true, why: 'aborted' };
    }
    return { ok: false, why: err?.message || String(err) };
  }
}
