// FSA 门控下的伴生媒体打包器（封面 + 弹幕 ASS + CC 字幕 SRT/VTT + Kodi/Plex .nfo）
// 设计红线（Trade-off #1）：批量 Sidecar 严格仅在已授权 File System Access 文件夹（dir）时写入，杜绝浏览器下载弹窗风暴。

import { log } from '../shared/logger.js';
import { normalizeHttpsUrl } from '../shared/utils.js';
import { sanitizeFilename } from '../shared/filename.js';
import {
  convertBccToSrt,
  convertBccToVtt,
  convertDanmakuXmlToAss,
  fetchDanmakuXml,
  fetchSubtitleBody,
  fetchSubtitleList,
} from './media-extras.js';

function xmlEsc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 生成兼容 Kodi / Plex / Jellyfin 的标准 .nfo 元数据 XML */
export function buildKodiNfoXml(meta = {}) {
  const title = xmlEsc(meta.title || 'Untitled');
  const showTitle = xmlEsc(meta.album || meta.up || 'Bilibili');
  const plot = xmlEsc(meta.desc || meta.comment || `${meta.bvid || ''} ${meta.title || ''}`.trim());
  const director = xmlEsc(meta.up || '');
  const bvid = xmlEsc(meta.bvid || '');
  const cid = xmlEsc(meta.cid || '');
  const premiered = xmlEsc(meta.premiered || new Date().toISOString().slice(0, 10));
  const episode = Number(meta.episode || meta.page || 1);

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<episodedetails>',
    `  <title>${title}</title>`,
    `  <showtitle>${showTitle}</showtitle>`,
    `  <episode>${episode}</episode>`,
    `  <plot>${plot}</plot>`,
    director ? `  <director>${director}</director>` : '',
    bvid ? `  <uniqueid type="bvid" default="true">${bvid}</uniqueid>` : '',
    cid ? `  <uniqueid type="cid">${cid}</uniqueid>` : '',
    `  <premiered>${premiered}</premiered>`,
    '  <studio>Bilibili</studio>',
    '</episodedetails>',
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

async function writeFileToDir(dir, filename, data) {
  const fh = await dir.getFileHandle(filename, { create: true });
  const w = await fh.createWritable();
  try {
    await w.write(data);
    await w.close();
    return true;
  } catch (err) {
    try { await w.abort(); } catch {}
    throw err;
  }
}

/**
 * 串行写入单集伴生文件到已授权的 FSA 目录（任何单项伴生失败均静默降级记日志，绝不影响主视频成功状态）
 * @param {any} dir 已授权的 FileSystemDirectoryHandle（无则立即返回 skipped）
 * @param {string} baseFilename 不含扩展名的安全基名
 * @param {Record<string, any>} ep
 * @param {Record<string, any>} [opts]
 */
export async function writeEpisodeSidecars(dir, baseFilename, ep, opts = {}) {
  if (!dir || typeof dir.getFileHandle !== 'function') {
    return { ok: false, skipped: true, reason: 'fsa-required', written: [] };
  }

  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const signal = opts.signal || null;
  const base = sanitizeFilename(baseFilename || ep?.title || 'video', 180);
  /** @type {string[]} */
  const written = [];

  // 1) Kodi / Plex .nfo 元数据（零网络请求）
  try {
    const nfoXml = buildKodiNfoXml({
      title: ep?.title || base,
      bvid: ep?.bvid || '',
      cid: ep?.cid || '',
      up: ep?.up || opts.upName || '',
      album: opts.album || ep?.up || '',
      episode: ep?.idx || ep?.page || 1,
      desc: ep?.desc || '',
    });
    await writeFileToDir(dir, `${base}.nfo`, nfoXml);
    written.push(`${base}.nfo`);
  } catch (err) {
    log('伴生 .nfo 写入失败：', err?.message || err);
  }

  if (signal?.aborted) return { ok: true, written };

  // 2) 高清封面图（若提供 cover URL）
  const coverUrl = normalizeHttpsUrl(ep?.cover || ep?.pic || opts.coverUrl || '');
  if (coverUrl) {
    try {
      const resp = await fetchFn(coverUrl, { signal });
      if (resp?.ok) {
        const blob = await resp.blob();
        const ext = /\.png(?:\?|$)/i.test(coverUrl) ? '.png' : /\.webp(?:\?|$)/i.test(coverUrl) ? '.webp' : '.jpg';
        await writeFileToDir(dir, `${base}${ext}`, blob);
        written.push(`${base}${ext}`);
      }
    } catch (err) {
      log('伴生封面写入失败：', err?.message || err);
    }
  }

  if (signal?.aborted) return { ok: true, written };

  // 3) 弹幕 XML -> ASS（单集单请求，串行并入批量节拍）
  if (ep?.cid) {
    try {
      const xml = await fetchDanmakuXml(ep.cid, { fetchFn, signal });
      if (xml) {
        const ass = convertDanmakuXmlToAss(xml, { title: ep.title || base });
        await writeFileToDir(dir, `${base}.ass`, ass);
        written.push(`${base}.ass`);
      }
    } catch (err) {
      log('伴生弹幕 ASS 写入失败：', err?.message || err);
    }
  }

  if (signal?.aborted) return { ok: true, written };

  // 4) CC 字幕（SRT + VTT，按需静默跳过无字幕投稿）
  if (ep?.bvid && ep?.cid && opts.includeSubtitles !== false) {
    try {
      const subs = await fetchSubtitleList(ep.bvid, ep.cid, { fetchFn, signal });
      if (Array.isArray(subs) && subs.length > 0) {
        const primary = subs[0];
        const body = await fetchSubtitleBody(primary.url, { fetchFn, signal });
        const lanTag = sanitizeFilename(primary.lan || 'sub', 20);
        await writeFileToDir(dir, `${base}_${lanTag}.srt`, convertBccToSrt(body));
        written.push(`${base}_${lanTag}.srt`);
        await writeFileToDir(dir, `${base}_${lanTag}.vtt`, convertBccToVtt(body));
        written.push(`${base}_${lanTag}.vtt`);
      }
    } catch (err) {
      log('伴生字幕写入失败：', err?.message || err);
    }
  }

  return { ok: true, written };
}
