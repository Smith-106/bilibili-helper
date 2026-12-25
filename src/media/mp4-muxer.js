// 纯前端零依赖 MP4 / fMP4 无损封装器
// 修复与增强：
// - P0-7: 多 mdat 累计偏移映射 + stco/co64 边界校验（杜绝偏移错乱）
// - P1-4: Box 树级加密检测（消除 raw byte 扫描误报）、>4GB co64/largesize、tfdt 时间轴交错、非 mutation 拷贝

import { LIMITS } from '../shared/constants.js';

function u32(buf, off) {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function w32(buf, off, val) {
  buf[off] = (val >>> 24) & 255;
  buf[off + 1] = (val >>> 16) & 255;
  buf[off + 2] = (val >>> 8) & 255;
  buf[off + 3] = val & 255;
}

function u64(buf, off) {
  return u32(buf, off) * 4294967296 + u32(buf, off + 4);
}

function w64(buf, off, val) {
  const hi = Math.floor(val / 4294967296) >>> 0;
  const lo = (val >>> 0);
  w32(buf, off, hi);
  w32(buf, off + 4, lo);
}

function fourcc(buf, off) {
  return String.fromCharCode(buf[off], buf[off + 1], buf[off + 2], buf[off + 3]);
}

function writeFourcc(buf, off, tag) {
  buf[off] = tag.charCodeAt(0);
  buf[off + 1] = tag.charCodeAt(1);
  buf[off + 2] = tag.charCodeAt(2);
  buf[off + 3] = tag.charCodeAt(3);
}

/** 扫描指定区间内的全部 ISO BMFF Box */
export function scanBoxes(buf, start = 0, end = buf.length) {
  const boxes = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = u32(buf, pos);
    const type = fourcc(buf, pos + 4);
    let hdr = 8;
    let openEnded = false;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = u64(buf, pos + 8);
      hdr = 16;
    } else if (size === 0) {
      size = end - pos;
      openEnded = true;
    }
    if (size < hdr || pos + size > end) break;
    boxes.push({ type, pos, hdr, size, end: pos + size, openEnded });
    pos += size;
  }
  return boxes;
}

function findBox(boxes, type) {
  return boxes.find((b) => b.type === type) || null;
}

function makeBox(type, children) {
  const payloadLen = children.reduce((sum, c) => sum + c.length, 0);
  const total = 8 + payloadLen;
  const out = new Uint8Array(total);
  w32(out, 0, total);
  writeFourcc(out, 4, type);
  let off = 8;
  for (const child of children) {
    out.set(child, off);
    off += child.length;
  }
  return out;
}

const utf8Encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;

function encodeUtf8Bytes(str) {
  const s = String(str || '');
  if (utf8Encoder) return utf8Encoder.encode(s);
  const arr = [];
  for (let i = 0; i < s.length; i++) arr.push(s.charCodeAt(i) & 0xff);
  return new Uint8Array(arr);
}

/**
 * 构造标准 ISO BMFF `udta -> meta -> (hdlr + ilst)` 原生 MP4 元数据原子
 * 支持 title (©nam)、artist (©ART)、album (©alb)、comment (©cmt)、year/day (©day)
 * @param {{ title?: string, artist?: string, album?: string, comment?: string, year?: string } | null} [metadata]
 * @returns {Uint8Array | null}
 */
export function buildUdtaMetaBox(metadata) {
  if (!metadata || typeof metadata !== 'object') return null;
  /** @type {Array<[string, string]>} */
  const rawPairs = [
    ['\xA9nam', String(metadata.title || '').trim()],
    ['\xA9ART', String(metadata.artist || '').trim()],
    ['\xA9alb', String(metadata.album || '').trim()],
    ['\xA9cmt', String(metadata.comment || '').trim()],
    ['\xA9day', String(metadata.year || '').trim()],
  ];
  const pairs = rawPairs.filter(([, val]) => val.length > 0);
  if (pairs.length === 0) return null;

  const ilstItems = pairs.map(([tag, val]) => {
    const textBytes = encodeUtf8Bytes(val.slice(0, 512));
    const dataPayload = new Uint8Array(8 + textBytes.length);
    w32(dataPayload, 0, 1); // data type = 1 (UTF-8)
    w32(dataPayload, 4, 0); // locale = 0
    dataPayload.set(textBytes, 8);
    const dataBox = makeBox('data', [dataPayload]);
    return makeBox(tag, [dataBox]);
  });

  // hdlr FullBox: version/flags(4) + pre_defined(4) + handler_type('mdir') + reserved('appl',0,0) + name('\0')
  const hdlrPayload = new Uint8Array(25);
  writeFourcc(hdlrPayload, 8, 'mdir');
  writeFourcc(hdlrPayload, 12, 'appl');
  const hdlrBox = makeBox('hdlr', [hdlrPayload]);
  const ilstBox = makeBox('ilst', ilstItems);

  // meta FullBox: 4 字节 version/flags=0 前缀 + hdlr + ilst
  const metaFullFlags = new Uint8Array(4);
  const metaBox = makeBox('meta', [metaFullFlags, hdlrBox, ilstBox]);
  return makeBox('udta', [metaBox]);
}

/**
 * 递归按 Box 结构检测加密标记（sinf / schm / pssh / encv / enca），
 * 避免原始字节串扫描把视频标题或自定义 metadata 里的字符误判为 DRM。
 */
export function hasEncryptedBox(buf, start = 0, end = buf.length, depth = 0) {
  if (depth > 8) return false;
  const CONTAINER_TYPES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'mvex', 'moof', 'traf']);
  const boxes = scanBoxes(buf, start, end);
  for (const b of boxes) {
    if (b.type === 'pssh' || b.type === 'sinf' || b.type === 'schm' || b.type === 'encv' || b.type === 'enca') {
      return true;
    }
    if (b.type === 'stsd') {
      // stsd 为 FullBox：4B version+flags + 4B entry_count，之后为 sample entry boxes
      const entryStart = b.pos + b.hdr + 8;
      if (entryStart < b.end) {
        const entries = scanBoxes(buf, entryStart, b.end);
        for (const e of entries) {
          if (e.type === 'encv' || e.type === 'enca') return true;
          // sample entry 头部按视频/音频不同，但可扫描其中常见位置是否嵌有 sinf
          const subStart = e.type.startsWith('avc') || e.type.startsWith('hev') || e.type.startsWith('hvc') || e.type === 'av01'
            ? e.pos + e.hdr + 78
            : e.pos + e.hdr + 28;
          if (subStart + 8 <= e.end && hasEncryptedBox(buf, subStart, e.end, depth + 1)) return true;
        }
      }
      continue;
    }
    if (CONTAINER_TYPES.has(b.type)) {
      if (hasEncryptedBox(buf, b.pos + b.hdr, b.end, depth + 1)) return true;
    }
  }
  return false;
}

/** 读取 trak 内 mdhd 的 timescale，用于 fMP4 tfdt 时间轴对齐 */
function readTrakTimescale(trakBytes) {
  const mdia = findBox(scanBoxes(trakBytes, 8, trakBytes.length), 'mdia');
  if (!mdia) return 1000;
  const mdhd = findBox(scanBoxes(trakBytes, mdia.pos + mdia.hdr, mdia.end), 'mdhd');
  if (!mdhd) return 1000;
  const ver = trakBytes[mdhd.pos + mdhd.hdr];
  if (ver === 1 && mdhd.pos + mdhd.hdr + 24 <= mdhd.end) {
    return u32(trakBytes, mdhd.pos + mdhd.hdr + 20) || 1000;
  }
  if (ver === 0 && mdhd.pos + mdhd.hdr + 16 <= mdhd.end) {
    return u32(trakBytes, mdhd.pos + mdhd.hdr + 12) || 1000;
  }
  return 1000;
}

function readTrakId(trakBytes) {
  const tkhd = findBox(scanBoxes(trakBytes, 8, trakBytes.length), 'tkhd');
  if (!tkhd) return 0;
  const ver = trakBytes[tkhd.pos + tkhd.hdr];
  const off = tkhd.pos + tkhd.hdr + (ver === 1 ? 20 : 12);
  return off + 4 <= tkhd.end ? u32(trakBytes, off) : 0;
}

function setTrakId(trakBytes, newId) {
  const tkhd = findBox(scanBoxes(trakBytes, 8, trakBytes.length), 'tkhd');
  if (!tkhd) return false;
  const ver = trakBytes[tkhd.pos + tkhd.hdr];
  const off = tkhd.pos + tkhd.hdr + (ver === 1 ? 20 : 12);
  if (off + 4 > tkhd.end) return false;
  w32(trakBytes, off, newId);
  return true;
}

function setMvhdNextTrackId(mvhdBytes, nextId) {
  const ver = mvhdBytes[8];
  const off = ver === 1 ? 108 : 96;
  if (off + 4 <= mvhdBytes.length) {
    w32(mvhdBytes, off, nextId);
  }
}

function patchTrexTrackId(trexBytes, newId) {
  if (trexBytes.length >= 16) {
    w32(trexBytes, 12, newId);
  }
}

/** 重写 moof 内 traf->tfhd 的 track_ID，并校验/重写 base-data-offset 与 trun 相对偏移 */
function patchMoof(moofSlice, newTrackId, mdatRelOffset, bdoCtx = null) {
  const moof = new Uint8Array(moofSlice);
  const moofBoxes = scanBoxes(moof, 8, moof.length);
  for (const traf of moofBoxes) {
    if (traf.type !== 'traf') continue;
    const trafBoxes = scanBoxes(moof, traf.pos + traf.hdr, traf.end);
    let tfhdFlags = 0;
    for (const tb of trafBoxes) {
      if (tb.type === 'tfhd' && tb.pos + tb.hdr + 8 <= tb.end) {
        const p = tb.pos + tb.hdr;
        tfhdFlags = (moof[p + 1] << 16) | (moof[p + 2] << 8) | moof[p + 3];
        if (newTrackId != null) {
          w32(moof, p + 4, newTrackId);
        }
        if (tfhdFlags & 0x000001) {
          // 64 位绝对 base-data-offset (0x000001)：若旧偏移位于当前 [oldMoofPos, oldMdatEnd] 区间则精确重写，越界安全降级
          if (
            p + 16 > tb.end ||
            !bdoCtx ||
            bdoCtx.oldMoofPos == null ||
            bdoCtx.oldMdatEnd == null ||
            bdoCtx.newMoofPos == null
          ) {
            return null;
          }
          const oldBase = u64(moof, p + 8);
          if (oldBase < bdoCtx.oldMoofPos || oldBase > bdoCtx.oldMdatEnd) {
            return null;
          }
          const relFromMoof = oldBase - bdoCtx.oldMoofPos;
          const mdatShift = bdoCtx.oldMoofEnd != null && oldBase > bdoCtx.oldMoofEnd ? (mdatRelOffset || 0) : 0;
          w64(moof, p + 8, bdoCtx.newMoofPos + relFromMoof + mdatShift);
        } else if ((tfhdFlags & 0x020000) === 0) {
          // 置位 default-base-is-moof (0x020000)，确保 trun 相对偏移以 moof 为基准
          const updated = tfhdFlags | 0x020000;
          moof[p + 1] = (updated >>> 16) & 255;
          moof[p + 2] = (updated >>> 8) & 255;
          moof[p + 3] = updated & 255;
          tfhdFlags = updated;
        }
      }
      if (tb.type === 'trun' && mdatRelOffset != null && tb.pos + tb.hdr + 12 <= tb.end) {
        const p = tb.pos + tb.hdr;
        const trunFlags = (moof[p + 1] << 16) | (moof[p + 2] << 8) | moof[p + 3];
        if (trunFlags & 0x000001) {
          // data-offset-present: 若原 moof 到 mdat 之间存在额外 box 变动则按偏移调整
          const cur = (u32(moof, p + 8) << 0); // signed int32
          if (cur !== 0 && mdatRelOffset !== 0) {
            w32(moof, p + 8, (cur + mdatRelOffset) >>> 0);
          }
        }
      }
    }
  }
  return moof;
}

/** 读取 moof 中第一个 traf->tfdt 的解码时间戳（秒） */
function readMoofDecodeSec(buf, moofBox, timescale) {
  const traf = findBox(scanBoxes(buf, moofBox.pos + moofBox.hdr, moofBox.end), 'traf');
  if (!traf) return null;
  const tfdt = findBox(scanBoxes(buf, traf.pos + traf.hdr, traf.end), 'tfdt');
  if (!tfdt || tfdt.pos + tfdt.hdr + 8 > tfdt.end) return null;
  const p = tfdt.pos + tfdt.hdr;
  const ver = buf[p];
  const baseTime = ver === 1 && p + 12 <= tfdt.end ? u64(buf, p + 4) : u32(buf, p + 4);
  return baseTime / (timescale || 1000);
}

/** 构造安全的 mdat 片段（对 size===0 自动克隆头部写实真实长度，绝不原地污染调用方缓冲区） */
function safeMdatSlice(buf, box) {
  if (!box.openEnded) {
    return [buf.subarray(box.pos, box.end)];
  }
  const actualSize = box.end - box.pos;
  if (actualSize > 0xffffffff) {
    const hdr = new Uint8Array(16);
    w32(hdr, 0, 1);
    writeFourcc(hdr, 4, 'mdat');
    w64(hdr, 8, actualSize + 8);
    return [hdr, buf.subarray(box.pos + 8, box.end)];
  }
  const hdr = new Uint8Array(8);
  w32(hdr, 0, actualSize);
  writeFourcc(hdr, 4, 'mdat');
  return [hdr, buf.subarray(box.pos + 8, box.end)];
}

/** 构建单个源文件的多 mdat 累计偏移映射表（修复 P0-7） */
function buildMdatSegments(boxes, dstPayloadStart) {
  const segments = [];
  let cursor = dstPayloadStart;
  for (const b of boxes) {
    if (b.type !== 'mdat') continue;
    const srcStart = b.pos + b.hdr;
    const srcEnd = b.end;
    const len = srcEnd - srcStart;
    segments.push({ srcStart, srcEnd, dstStart: cursor, len });
    cursor += len;
  }
  return { segments, nextCursor: cursor };
}

function mapSourceOffset(segments, oldOff) {
  for (const seg of segments) {
    if (oldOff >= seg.srcStart && oldOff <= seg.srcEnd) {
      return seg.dstStart + (oldOff - seg.srcStart);
    }
  }
  return -1;
}

/** 检查 trak 内 stco/co64 是否需要升级为 co64（任意目标偏移 > 4GB 时自动升级） */
function patchTrakOffsets(trakBytes, segments) {
  // 先计算每个 stco/co64 的新偏移并做边界校验
  const patches = [];
  let needUpgradeToCo64 = false;

  function inspect(buf, start, end) {
    const boxes = scanBoxes(buf, start, end);
    for (const b of boxes) {
      if (b.type === 'mdia' || b.type === 'minf' || b.type === 'stbl') {
        if (!inspect(buf, b.pos + b.hdr, b.end)) return false;
      } else if (b.type === 'stco') {
        const countOff = b.pos + b.hdr + 4;
        if (countOff + 4 > b.end) return false;
        const count = u32(buf, countOff);
        if (countOff + 4 + count * 4 > b.end) return false;
        const mapped = [];
        for (let i = 0; i < count; i++) {
          const oldOff = u32(buf, countOff + 4 + i * 4);
          const nextOff = mapSourceOffset(segments, oldOff);
          if (nextOff < 0) return false;
          if (nextOff > 0xffffffff) needUpgradeToCo64 = true;
          mapped.push(nextOff);
        }
        patches.push({ type: 'stco', box: b, mapped });
      } else if (b.type === 'co64') {
        const countOff = b.pos + b.hdr + 4;
        if (countOff + 4 > b.end) return false;
        const count = u32(buf, countOff);
        if (countOff + 4 + count * 8 > b.end) return false;
        const mapped = [];
        for (let i = 0; i < count; i++) {
          const oldOff = u64(buf, countOff + 4 + i * 8);
          const nextOff = mapSourceOffset(segments, oldOff);
          if (nextOff < 0) return false;
          mapped.push(nextOff);
        }
        patches.push({ type: 'co64', box: b, mapped });
      }
    }
    return true;
  }

  if (!inspect(trakBytes, 8, trakBytes.length)) {
    return { ok: false, why: 'bad-offset' };
  }

  if (!needUpgradeToCo64) {
    const out = new Uint8Array(trakBytes);
    for (const p of patches) {
      const base = p.box.pos + p.box.hdr + 8;
      if (p.type === 'stco') {
        for (let i = 0; i < p.mapped.length; i++) w32(out, base + i * 4, p.mapped[i]);
      } else {
        for (let i = 0; i < p.mapped.length; i++) w64(out, base + i * 8, p.mapped[i]);
      }
    }
    return { ok: true, bytes: out, upgraded: false };
  }

  // >4GB 路径：递归重建容器，将 stco 替换为 co64（每项多 4 字节）
  function rebuildContainer(buf, start, end, type) {
    const children = [];
    for (const b of scanBoxes(buf, start, end)) {
      if (b.type === 'mdia' || b.type === 'minf' || b.type === 'stbl') {
        children.push(rebuildContainer(buf, b.pos + b.hdr, b.end, b.type));
      } else if (b.type === 'stco') {
        const entry = patches.find((p) => p.box.pos === b.pos);
        const count = entry.mapped.length;
        const co64 = new Uint8Array(16 + count * 8);
        w32(co64, 0, co64.length);
        writeFourcc(co64, 4, 'co64');
        w32(co64, 8, 0); // version+flags
        w32(co64, 12, count);
        for (let i = 0; i < count; i++) w64(co64, 16 + i * 8, entry.mapped[i]);
        children.push(co64);
      } else if (b.type === 'co64') {
        const entry = patches.find((p) => p.box.pos === b.pos);
        const copy = new Uint8Array(buf.subarray(b.pos, b.end));
        for (let i = 0; i < entry.mapped.length; i++) w64(copy, b.hdr + 8 + i * 8, entry.mapped[i]);
        children.push(copy);
      } else {
        children.push(buf.subarray(b.pos, b.end));
      }
    }
    return makeBox(type, children);
  }

  return { ok: true, bytes: rebuildContainer(trakBytes, 8, trakBytes.length, 'trak'), upgraded: true };
}

/** 提取单个 fMP4 的 (moof + 可选中间 box + mdat) 片段组 */
function extractFragments(buf, boxes, timescale) {
  const frags = [];
  for (let i = 0; i < boxes.length; i++) {
    if (boxes[i].type !== 'moof') continue;
    const moofBox = boxes[i];
    const extras = [];
    let mdatBox = null;
    let j = i + 1;
    while (j < boxes.length && boxes[j].type !== 'moof') {
      if (boxes[j].type === 'mdat') {
        mdatBox = boxes[j];
        break;
      }
      extras.push(boxes[j]);
      j++;
    }
    if (!mdatBox) return null;
    const decodeSec = readMoofDecodeSec(buf, moofBox, timescale);
    frags.push({ moofBox, extras, mdatBox, decodeSec, seq: frags.length });
    i = j;
  }
  return frags;
}

/**
 * 纯 JS 无损合流视频与音频 MP4/fMP4。
 * @param {Uint8Array} videoU8
 * @param {Uint8Array} audioU8
 * @param {Record<string, any>} [opts] { wantParts, deferBlob, maxBytes }
 * @returns {{ ok: boolean, blob?: Blob, parts?: Uint8Array[], size?: number, vCut?: number, why?: string }}
 */
export function muxMp4(videoU8, audioU8, opts = {}) {
  try {
    if (!(videoU8 instanceof Uint8Array) || !(audioU8 instanceof Uint8Array)) {
      return { ok: false, why: 'invalid-input' };
    }
    const maxBytes = opts.maxBytes ?? LIMITS.JS_MERGE_MAX;
    if (maxBytes > 0 && videoU8.byteLength + audioU8.byteLength > maxBytes) {
      return { ok: false, why: 'too-large' };
    }

    const vTop = scanBoxes(videoU8);
    const aTop = scanBoxes(audioU8);
    const vMoov = findBox(vTop, 'moov');
    const aMoov = findBox(aTop, 'moov');
    if (!vMoov || !aMoov) return { ok: false, why: 'no-moov' };

    // Box 树级加密检测（消除 raw byte 误报）
    if (
      hasEncryptedBox(videoU8, vMoov.pos + vMoov.hdr, vMoov.end) ||
      hasEncryptedBox(audioU8, aMoov.pos + aMoov.hdr, aMoov.end) ||
      vTop.some((b) => b.type === 'pssh') ||
      aTop.some((b) => b.type === 'pssh')
    ) {
      return { ok: false, why: 'encrypted' };
    }

    const vMoovKids = scanBoxes(videoU8, vMoov.pos + vMoov.hdr, vMoov.end);
    const aMoovKids = scanBoxes(audioU8, aMoov.pos + aMoov.hdr, aMoov.end);
    const vMvhd = findBox(vMoovKids, 'mvhd');
    const vTrak = findBox(vMoovKids, 'trak');
    const aTrak = findBox(aMoovKids, 'trak');
    if (!vMvhd || !vTrak || !aTrak) return { ok: false, why: 'no-trak' };

    const vFtyp = findBox(vTop, 'ftyp');
    const ftypOut = vFtyp
      ? videoU8.subarray(vFtyp.pos, vFtyp.end)
      : (() => {
          const b = new Uint8Array(24);
          w32(b, 0, 24);
          writeFourcc(b, 4, 'ftyp');
          writeFourcc(b, 8, 'isom');
          w32(b, 12, 512);
          writeFourcc(b, 16, 'isom');
          writeFourcc(b, 20, 'iso6');
          return b;
        })();

    const mvhdCopy = new Uint8Array(videoU8.subarray(vMvhd.pos, vMvhd.end));
    const vTrakCopy = new Uint8Array(videoU8.subarray(vTrak.pos, vTrak.end));
    const aTrakCopy = new Uint8Array(audioU8.subarray(aTrak.pos, aTrak.end));

    const vTrackId = readTrakId(vTrakCopy) || 1;
    const aTrackId = vTrackId === 1 ? 2 : 1;
    setTrakId(aTrakCopy, aTrackId);
    setMvhdNextTrackId(mvhdCopy, Math.max(vTrackId, aTrackId) + 1);

    const udtaMetaBox = buildUdtaMetaBox(opts.metadata);
    const isFragmented = vTop.some((b) => b.type === 'moof') || aTop.some((b) => b.type === 'moof');

    // =========================================================================
    // 路径 A：Fragmented MP4（moof + mdat）
    // =========================================================================
    if (isFragmented) {
      const vMvex = findBox(vMoovKids, 'mvex');
      const aMvex = findBox(aMoovKids, 'mvex');
      const mvexKids = [];
      if (vMvex) {
        for (const b of scanBoxes(videoU8, vMvex.pos + vMvex.hdr, vMvex.end)) {
          mvexKids.push(new Uint8Array(videoU8.subarray(b.pos, b.end)));
        }
      }
      if (aMvex) {
        for (const b of scanBoxes(audioU8, aMvex.pos + aMvex.hdr, aMvex.end)) {
          if (b.type === 'trex') {
            const trexCopy = new Uint8Array(audioU8.subarray(b.pos, b.end));
            patchTrexTrackId(trexCopy, aTrackId);
            mvexKids.push(trexCopy);
          }
        }
      }

      /** @type {Uint8Array[]} */
      const moovChildren = [mvhdCopy, vTrakCopy, aTrakCopy];
      if (mvexKids.length) moovChildren.push(makeBox('mvex', mvexKids));
      if (udtaMetaBox) moovChildren.push(udtaMetaBox);
      const newMoov = makeBox('moov', moovChildren);

      const vScale = readTrakTimescale(vTrakCopy);
      const aScale = readTrakTimescale(aTrakCopy);
      const vFrags = extractFragments(videoU8, vTop, vScale);
      const aFrags = extractFragments(audioU8, aTop, aScale);
      // 严禁混合分片/非分片轨道静默产出无声视频（必须音视频两轨均含有效片段）
      if (!vFrags || !aFrags || !vFrags.length || !aFrags.length) {
        return { ok: false, why: 'bad-moof' };
      }

      const canInterleave =
        vFrags.every((f) => f.decodeSec != null) && aFrags.every((f) => f.decodeSec != null);

      const parts = [ftypOut, newMoov];
      let outCursor = ftypOut.byteLength + newMoov.byteLength;
      const pushFrag = (buf, frag, overrideTrackId) => {
        const headerGrowth = frag.mdatBox.openEnded && frag.mdatBox.end - frag.mdatBox.pos > 0xffffffff ? 8 : 0;
        const moofBytes = patchMoof(
          buf.subarray(frag.moofBox.pos, frag.moofBox.end),
          overrideTrackId,
          headerGrowth,
          {
            oldMoofPos: frag.moofBox.pos,
            oldMoofEnd: frag.moofBox.end,
            oldMdatEnd: frag.mdatBox.end,
            newMoofPos: outCursor,
          }
        );
        if (!moofBytes) return false;
        parts.push(moofBytes);
        outCursor += moofBytes.byteLength;
        for (const ex of frag.extras) {
          const slice = buf.subarray(ex.pos, ex.end);
          parts.push(slice);
          outCursor += slice.byteLength;
        }
        for (const chunk of safeMdatSlice(buf, frag.mdatBox)) {
          parts.push(chunk);
          outCursor += chunk.byteLength;
        }
        return true;
      };

      let vCut = 0;
      if (canInterleave) {
        let vi = 0;
        let ai = 0;
        while (vi < vFrags.length || ai < aFrags.length) {
          const okFrag =
            vi < vFrags.length && (ai >= aFrags.length || vFrags[vi].decodeSec <= aFrags[ai].decodeSec)
              ? pushFrag(videoU8, vFrags[vi++], null)
              : pushFrag(audioU8, aFrags[ai++], aTrackId);
          if (!okFrag) return { ok: false, why: 'tfhd-base-data-offset' };
        }
        vCut = parts.length;
      } else {
        for (const vf of vFrags) {
          if (!pushFrag(videoU8, vf, null)) return { ok: false, why: 'tfhd-base-data-offset' };
        }
        vCut = parts.length;
        for (const af of aFrags) {
          if (!pushFrag(audioU8, af, aTrackId)) return { ok: false, why: 'tfhd-base-data-offset' };
        }
      }

      const size = parts.reduce((s, p) => s + p.byteLength, 0);
      if (opts.wantParts || opts.deferBlob) return { ok: true, parts, vCut, size };
      return { ok: true, blob: new Blob(parts, { type: 'video/mp4' }), size };
    }

    // =========================================================================
    // 路径 B：标准 MP4（moov + 一个或多个 mdat），支持多 mdat 累计映射与 >4GB co64
    // =========================================================================
    const vMdats = vTop.filter((b) => b.type === 'mdat');
    const aMdats = aTop.filter((b) => b.type === 'mdat');
    if (!vMdats.length || !aMdats.length) return { ok: false, why: 'no-mdat' };

    const vPayloadBytes = vMdats.reduce((s, b) => s + (b.end - (b.pos + b.hdr)), 0);
    const aPayloadBytes = aMdats.reduce((s, b) => s + (b.end - (b.pos + b.hdr)), 0);
    const totalPayload = vPayloadBytes + aPayloadBytes;
    const useLargeMdat = totalPayload + 8 > 0xffffffff;
    const mdatHdrLen = useLargeMdat ? 16 : 8;

    // 多轮定长收敛（最多 4 轮）：处理音/视频轨级联 stco->co64 升级与可选 udta/meta/ilst 导致的 moov 尺寸变化
    const baseMoovKids = udtaMetaBox ? [mvhdCopy, vTrakCopy, aTrakCopy, udtaMetaBox] : [mvhdCopy, vTrakCopy, aTrakCopy];
    let finalMoov = makeBox('moov', baseMoovKids);
    let converged = false;
    for (let pass = 0; pass < 4; pass++) {
      const mdatPayloadStart = ftypOut.byteLength + finalMoov.byteLength + mdatHdrLen;
      const vMap = buildMdatSegments(vTop, mdatPayloadStart);
      const aMap = buildMdatSegments(aTop, vMap.nextCursor);

      const vPatched = patchTrakOffsets(vTrakCopy, vMap.segments);
      if (!vPatched.ok) return { ok: false, why: vPatched.why };
      const aPatched = patchTrakOffsets(aTrakCopy, aMap.segments);
      if (!aPatched.ok) return { ok: false, why: aPatched.why };

      const nextKids = udtaMetaBox
        ? [mvhdCopy, vPatched.bytes, aPatched.bytes, udtaMetaBox]
        : [mvhdCopy, vPatched.bytes, aPatched.bytes];
      const candidateMoov = makeBox('moov', nextKids);
      const sizeChanged = candidateMoov.byteLength !== finalMoov.byteLength;
      finalMoov = candidateMoov;
      if (!sizeChanged) {
        converged = true;
        break;
      }
    }
    if (!converged) return { ok: false, why: 'moov-convergence' };

    const mdatHdr = new Uint8Array(mdatHdrLen);
    if (useLargeMdat) {
      w32(mdatHdr, 0, 1);
      writeFourcc(mdatHdr, 4, 'mdat');
      w64(mdatHdr, 8, totalPayload + 16);
    } else {
      w32(mdatHdr, 0, totalPayload + 8);
      writeFourcc(mdatHdr, 4, 'mdat');
    }

    const parts = [ftypOut, finalMoov, mdatHdr];
    for (const b of vMdats) parts.push(videoU8.subarray(b.pos + b.hdr, b.end));
    const vCut = parts.length;
    for (const b of aMdats) parts.push(audioU8.subarray(b.pos + b.hdr, b.end));

    const size = parts.reduce((s, p) => s + p.byteLength, 0);
    if (opts.wantParts || opts.deferBlob) return { ok: true, parts, vCut, size };
    return { ok: true, blob: new Blob(parts, { type: 'video/mp4' }), size };
  } catch (err) {
    return { ok: false, why: err?.message || String(err) };
  }
}
