import test from 'node:test';
import assert from 'node:assert/strict';

import { hasEncryptedBox, muxMp4, scanBoxes } from '../src/media/mp4-muxer.js';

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
  w32(payload, 92, 2); // next_track_ID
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

function makeSimpleMp4({ trackId, mdatPayloads, extraMoovBox = null, corruptOffset = null }) {
  const ftyp = box('ftyp', 'isom', new Uint8Array([0, 0, 2, 0]), 'isom', 'iso6');
  const mdatBoxes = mdatPayloads.map((p) => box('mdat', p));

  // 先用占位 stco 算出准确 moov 长度
  const placeholderOffsets = mdatPayloads.map(() => 0);
  const buildMoov = (offsets) => {
    const stbl = box('stbl', makeStco(offsets));
    const minf = box('minf', stbl);
    const mdia = box('mdia', makeMdhd(1000), minf);
    const trak = box('trak', makeTkhd(trackId), mdia);
    const kids = [makeMvhd(), trak];
    if (extraMoovBox) kids.push(extraMoovBox);
    return box('moov', ...kids);
  };

  const moovSize = buildMoov(placeholderOffsets).length;
  let cursor = ftyp.length + moovSize;
  const realOffsets = [];
  for (const m of mdatBoxes) {
    realOffsets.push(cursor + 8); // 指向每个 mdat 的 payload 起点
    cursor += m.length;
  }
  const finalOffsets = corruptOffset != null ? [corruptOffset] : realOffsets;
  return concat(ftyp, buildMoov(finalOffsets), ...mdatBoxes);
}

function readAllStco(moovBytes) {
  const result = [];
  function walk(buf, s, e) {
    for (const b of scanBoxes(buf, s, e)) {
      if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(b.type)) {
        walk(buf, b.pos + b.hdr, b.end);
      } else if (b.type === 'stco') {
        const cnt = u32(buf, b.pos + 12);
        const arr = [];
        for (let i = 0; i < cnt; i++) arr.push(u32(buf, b.pos + 16 + i * 4));
        result.push(arr);
      }
    }
  }
  walk(moovBytes, 0, moovBytes.length);
  return result;
}

test('muxMp4 merges standard MP4 and accurately rewrites multi-mdat cumulative offsets (P0-7)', () => {
  const vPay1 = Buffer.from('VIDEO_CHUNK_ONE_1111');
  const vPay2 = Buffer.from('VIDEO_CHUNK_TWO_22222222');
  const aPay = Buffer.from('AUDIO_CHUNK_AAA');

  const videoU8 = makeSimpleMp4({ trackId: 1, mdatPayloads: [vPay1, vPay2] });
  const audioU8 = makeSimpleMp4({ trackId: 1, mdatPayloads: [aPay] });

  const res = muxMp4(videoU8, audioU8, { wantParts: true });
  assert.equal(res.ok, true);
  const merged = concat(...res.parts);
  const top = scanBoxes(merged);
  const moov = top.find((b) => b.type === 'moov');
  const mdat = top.find((b) => b.type === 'mdat');
  assert.ok(moov && mdat);

  const [vOffsets, aOffsets] = readAllStco(merged.subarray(moov.pos, moov.end));
  assert.equal(vOffsets.length, 2);
  assert.equal(aOffsets.length, 1);

  // 验证每个重写后的 stco 偏移直接命中合并文件里的精确原始载荷字节！
  assert.equal(Buffer.from(merged.subarray(vOffsets[0], vOffsets[0] + vPay1.length)).toString(), 'VIDEO_CHUNK_ONE_1111');
  assert.equal(Buffer.from(merged.subarray(vOffsets[1], vOffsets[1] + vPay2.length)).toString(), 'VIDEO_CHUNK_TWO_22222222');
  assert.equal(Buffer.from(merged.subarray(aOffsets[0], aOffsets[0] + aPay.length)).toString(), 'AUDIO_CHUNK_AAA');
});

test('muxMp4 rejects out-of-range stco offsets safely instead of corrupting output', () => {
  const videoU8 = makeSimpleMp4({ trackId: 1, mdatPayloads: [Buffer.from('VID')], corruptOffset: 999999 });
  const audioU8 = makeSimpleMp4({ trackId: 1, mdatPayloads: [Buffer.from('AUD')] });
  const res = muxMp4(videoU8, audioU8, { wantParts: true });
  assert.equal(res.ok, false);
  assert.equal(res.why, 'bad-offset');
});

test('box-aligned encryption check avoids false positive on metadata text but catches real pssh/sinf (P1-4)', () => {
  // 1) free/udta 中包含字面量 "sinf" / "pssh" 绝不能误报为加密
  const benignMeta = box('free', Buffer.from('this title mentions sinf and pssh and schm'));
  const vBenign = makeSimpleMp4({ trackId: 1, mdatPayloads: [Buffer.from('VID')], extraMoovBox: benignMeta });
  const aBenign = makeSimpleMp4({ trackId: 1, mdatPayloads: [Buffer.from('AUD')] });
  assert.equal(hasEncryptedBox(vBenign), false);
  assert.equal(muxMp4(vBenign, aBenign, { wantParts: true }).ok, true);

  // 2) 真实 pssh Box 必须被拦截
  const realPssh = box('pssh', new Uint8Array(24));
  const vDrm = makeSimpleMp4({ trackId: 1, mdatPayloads: [Buffer.from('VID')], extraMoovBox: realPssh });
  assert.equal(hasEncryptedBox(vDrm), true);
  const res = muxMp4(vDrm, aBenign, { wantParts: true });
  assert.equal(res.ok, false);
  assert.equal(res.why, 'encrypted');
});

test('muxMp4 interleaves fragmented MP4 by tfdt decode time and never mutates size===0 mdat input', () => {
  function makeFmp4(trackId, timescale, frags, { openEndedLast = false } = {}) {
    const ftyp = box('ftyp', 'isom', new Uint8Array([0, 0, 2, 0]), 'iso6');
    const stbl = box('stbl');
    const trak = box('trak', makeTkhd(trackId), box('mdia', makeMdhd(timescale), box('minf', stbl)));
    const trex = new Uint8Array(24);
    w32(trex, 0, 24);
    trex.set(Buffer.from('trex'), 4);
    w32(trex, 12, trackId);
    const moov = box('moov', makeMvhd(), trak, box('mvex', trex));

    const parts = [ftyp, moov];
    frags.forEach((f, idx) => {
      const tfhdPayload = new Uint8Array(8);
      w32(tfhdPayload, 4, trackId);
      const tfdtPayload = new Uint8Array(8);
      w32(tfdtPayload, 4, f.decodeTime);
      const moof = box('moof', box('traf', box('tfhd', tfhdPayload), box('tfdt', tfdtPayload)));
      parts.push(moof);
      if (f.extra) parts.push(box('emsg', Buffer.from(f.extra)));
      if (openEndedLast && idx === frags.length - 1) {
        const openMdat = new Uint8Array(8 + f.data.length);
        w32(openMdat, 0, 0); // size === 0 (to EOF)
        openMdat.set(Buffer.from('mdat'), 4);
        openMdat.set(Buffer.from(f.data), 8);
        parts.push(openMdat);
      } else {
        parts.push(box('mdat', Buffer.from(f.data)));
      }
    });
    return concat(...parts);
  }

  // Video: t=0s, t=2s (timescale 1000); Audio: t=0.5s, t=1.5s (timescale 48000)
  const vU8 = makeFmp4(1, 1000, [
    { decodeTime: 0, data: 'V0', extra: 'EX0' },
    { decodeTime: 2000, data: 'V2' },
  ], { openEndedLast: true });
  const vSnapshot = new Uint8Array(vU8); // 断言输入缓冲不被原地篡改

  const aU8 = makeFmp4(1, 48000, [
    { decodeTime: 24000, data: 'A05' },
    { decodeTime: 72000, data: 'A15' },
  ]);

  const res = muxMp4(vU8, aU8, { wantParts: true });
  assert.equal(res.ok, true);
  assert.deepEqual(vU8, vSnapshot); // 零原地 mutation！

  const merged = concat(...res.parts);
  const top = scanBoxes(merged);
  const mdats = top
    .filter((b) => b.type === 'mdat')
    .map((b) => Buffer.from(merged.subarray(b.pos + b.hdr, b.end)).toString());
  assert.deepEqual(mdats, ['V0', 'A05', 'A15', 'V2']); // 精确按 tfdt 时间轴交错！
  assert.ok(top.some((b) => b.type === 'emsg')); // 保留中间 extra box
});

test('muxMp4 rejects mixed fragmented/non-fragmented tracks and tfhd base-data-offset (P1-5)', () => {
  const ftyp = box('ftyp', 'isom', new Uint8Array([0, 0, 2, 0]), 'iso6');
  const trak = box('trak', makeTkhd(1), box('mdia', makeMdhd(1000), box('minf', box('stbl'))));
  const moov = box('moov', makeMvhd(), trak);

  // 1) 视频分片 + 音频非分片必须拒绝（绝不产出无声视频）
  const tfhdOk = new Uint8Array(8);
  w32(tfhdOk, 4, 1);
  const fmp4V = concat(ftyp, moov, box('moof', box('traf', box('tfhd', tfhdOk))), box('mdat', Buffer.from('V')));
  const stdA = makeSimpleMp4({ trackId: 1, mdatPayloads: [Buffer.from('A')] });
  const mixedRes = muxMp4(fmp4V, stdA, { wantParts: true });
  assert.equal(mixedRes.ok, false);
  assert.equal(mixedRes.why, 'bad-moof');

  // 2) tfhd 含 base-data-offset-present (0x000001) 必须安全降级
  const tfhdBdo = new Uint8Array(16);
  w32(tfhdBdo, 0, 0x000001); // flags = base-data-offset-present
  w32(tfhdBdo, 4, 1);
  const fmp4Bdo = concat(ftyp, moov, box('moof', box('traf', box('tfhd', tfhdBdo))), box('mdat', Buffer.from('A')));
  const bdoRes = muxMp4(fmp4V, fmp4Bdo, { wantParts: true });
  assert.equal(bdoRes.ok, false);
  assert.equal(bdoRes.why, 'tfhd-base-data-offset');
});

test('muxMp4 handles malformed and truncated inputs gracefully without throwing', () => {
  assert.equal(muxMp4(new Uint8Array(0), new Uint8Array(0)).ok, false);
  assert.equal(muxMp4(new Uint8Array([0, 0, 0, 12, 1, 2, 3]), new Uint8Array([9, 9])).ok, false);
  assert.equal(muxMp4(null, undefined).ok, false);
});
