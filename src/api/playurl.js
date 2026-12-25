// 播放地址接口与完整 DASH / DURL 流目录解析器（兼容 AVC/HEVC/AV1、Hi-Res FLAC、Dolby 与备用 CDN）

import {
  AUDIO_MAP,
  BANGUMI_PLAYURL_API,
  CODEC_MAP,
  ERROR_CODES,
  FETCH_CRED_OPTS,
  PLAYURL_API,
  QUALITY_MAP,
} from '../shared/constants.js';
import { log } from '../shared/logger.js';
import { isHttpUrl, normalizeHttpsUrl } from '../shared/utils.js';

function getPrimaryUrl(item) {
  return normalizeHttpsUrl(item?.base_url || item?.baseUrl || item?.url || '');
}

function getBackupUrls(item) {
  const raw = item?.backup_url || item?.backupUrl || [];
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeHttpsUrl).filter(isHttpUrl);
}

function estimateStreamBytes(item, durationSec) {
  if (item && Number(item.size) > 0) return Number(item.size);
  const bw = Number(item?.bandwidth || 0);
  const dur = Number(durationSec || 0);
  if (bw > 0 && dur > 0) return Math.round((bw * dur) / 8);
  return 0;
}

function codecInfoFromCodecid(codecid, codecsStr = '') {
  const cid = Number(codecid);
  if (CODEC_MAP[cid]) return CODEC_MAP[cid];
  const lower = String(codecsStr || '').toLowerCase();
  if (lower.includes('av01')) return CODEC_MAP[13];
  if (lower.includes('hev') || lower.includes('hvc')) return CODEC_MAP[12];
  return CODEC_MAP[7];
}

function buildQualityLabels(data) {
  const labels = { ...QUALITY_MAP };
  if (Array.isArray(data?.accept_quality)) {
    data.accept_quality.forEach((q, idx) => {
      if (data.accept_description?.[idx]) labels[q] = data.accept_description[idx];
    });
  }
  const formats = data?.support_formats;
  if (formats && typeof formats === 'object') {
    for (const fmt of Object.values(formats)) {
      if (fmt && fmt.quality != null) {
        labels[fmt.quality] = fmt.new_description || fmt.display_desc || labels[fmt.quality] || `${fmt.quality}`;
      }
    }
  }
  return labels;
}

function normalizeVideoStreams(dash, labels, durationSec) {
  const rawVideos = Array.isArray(dash?.video) ? dash.video : [];
  return rawVideos
    .map((v) => {
      const url = getPrimaryUrl(v);
      const backups = getBackupUrls(v);
      const codec = codecInfoFromCodecid(v.codecid, v.codecs);
      const fps = v.frameRate || v.frame_rate || '';
      const qn = Number(v.id || 0);
      return {
        raw: v,
        id: qn,
        qualityLabel: labels[qn] || `${qn}P`,
        codecid: Number(v.codecid || 7),
        codecKey: codec.key,
        codecLabel: codec.label,
        codecShort: codec.short,
        codecRank: codec.rank,
        codecs: v.codecs || '',
        width: Number(v.width || 0),
        height: Number(v.height || 0),
        fps: String(fps),
        bandwidth: Number(v.bandwidth || 0),
        size: estimateStreamBytes(v, durationSec),
        base_url: url,
        backup_url: backups,
        url,
        backups,
      };
    })
    .filter((v) => isHttpUrl(v.url))
    .sort((a, b) => b.id - a.id || a.codecRank - b.codecRank || b.bandwidth - a.bandwidth);
}

function normalizeAudioStreams(dash, durationSec) {
  const list = [];
  const pushAudio = (item, kind) => {
    if (!item) return;
    const url = getPrimaryUrl(item);
    if (!isHttpUrl(url)) return;
    const backups = getBackupUrls(item);
    const id = Number(item.id || 0);
    const label =
      kind === 'flac'
        ? AUDIO_MAP[30251]
        : kind === 'dolby'
          ? AUDIO_MAP[30250]
          : AUDIO_MAP[id] || `${Math.round((Number(item.bandwidth || 0)) / 1000) || 128}K AAC`;
    list.push({
      raw: item,
      id,
      kind, // 'aac' | 'flac' | 'dolby'
      label,
      codecs: item.codecs || '',
      bandwidth: Number(item.bandwidth || 0),
      size: estimateStreamBytes(item, durationSec),
      base_url: url,
      backup_url: backups,
      url,
      backups,
    });
  };

  if (Array.isArray(dash?.audio)) {
    for (const a of dash.audio) pushAudio(a, 'aac');
  }
  if (dash?.flac?.audio) {
    pushAudio(dash.flac.audio, 'flac');
  }
  if (Array.isArray(dash?.dolby?.audio)) {
    for (const d of dash.dolby.audio) pushAudio(d, 'dolby');
  }

  return list.sort((a, b) => b.bandwidth - a.bandwidth || b.id - a.id);
}

/** 按用户偏好选择最佳视频流（精确画质 > 不超过目标的最高画质 > 全局最高画质；同画质内按编码偏好 + 码率） */
export function selectPreferredVideo(videos, targetQn, { prefCodec = 'auto', serverCodecId = null } = {}) {
  if (!videos || videos.length === 0) return null;
  const target = Number(targetQn || 0);
  const qns = [...new Set(videos.map((v) => v.id))].sort((a, b) => b - a);
  let chosenQn = qns[0];
  if (target > 0) {
    if (qns.includes(target)) chosenQn = target;
    else {
      const below = qns.find((q) => q <= target);
      if (below != null) chosenQn = below;
    }
  }

  const candidates = videos.filter((v) => v.id === chosenQn);
  if (prefCodec && prefCodec !== 'auto') {
    const byCodec = candidates.find((v) => v.codecKey === prefCodec);
    if (byCodec) return byCodec;
  }
  if (serverCodecId != null) {
    const byServer = candidates.find((v) => v.codecid === Number(serverCodecId));
    if (byServer) return byServer;
  }
  // 默认优先 AVC (兼容性最好) -> HEVC -> AV1
  return candidates.sort((a, b) => a.codecRank - b.codecRank || b.bandwidth - a.bandwidth)[0];
}

/** 按用户偏好选择最佳音轨（默认最高码率 AAC 以确保 MP4 兼容性；显式选 flac/dolby 或 AAC 为空时回退） */
export function selectPreferredAudio(audios, { prefAudio = 'best' } = {}) {
  if (!audios || audios.length === 0) return null;
  if (prefAudio === 'flac') {
    const flac = audios.find((a) => a.kind === 'flac');
    if (flac) return flac;
  }
  if (prefAudio === 'dolby') {
    const dolby = audios.find((a) => a.kind === 'dolby');
    if (dolby) return dolby;
  }
  const aacs = audios.filter((a) => a.kind === 'aac').sort((a, b) => b.bandwidth - a.bandwidth);
  if (aacs.length > 0) return aacs[0];
  return audios[0];
}

function logStreams(video, audio, durl) {
  log('下载链接:');
  if (audio) {
    log('-'.repeat(20));
    log('音频：', audio.label);
    log('　　主链接：', audio.url);
    audio.backups.forEach((u, idx) => log(`　　备用链接 ${idx + 1}：`, u));
  }
  if (video) {
    log('-'.repeat(20));
    log('视频：', `${video.qualityLabel} (${video.codecShort})`);
    log('　　主链接：', video.url);
    video.backups.forEach((u, idx) => log(`　　备用链接 ${idx + 1}：`, u));
  }
  if (Array.isArray(durl) && durl.length) {
    log('-'.repeat(20));
    durl.forEach((seg, idx) => {
      log(`视频分段${idx + 1}：`);
      log('　　主链接：', seg.url);
      (seg.backups || seg.backup_url || []).forEach((u, bIdx) => log(`　　备用链接 ${bIdx + 1}：`, u));
    });
  }
}

function emptyStreamMessage(state = globalThis.window?.__INITIAL_STATE__) {
  const user = state?.user;
  if (user && (user.isLogin === false || !user.mid)) {
    return '当前未登录 B 站或接口未返回下载流，请先登录后刷新重试';
  }
  return '接口未返回可用下载链接（dash/durl 为空或流受限），请稍候重试或切换清晰度';
}

/**
 * 解析 playurl 载荷，生成兼容旧版 { code, dash, durl, qualityDescription }
 * 同时附加完整流目录 streams: { videos, audios, durl, qualityLabels, duration }
 */
export function parsePlayurlResponse(errObj, dataObj, targetQn = 120, opts = {}) {
  const data = dataObj || {};
  if (data.dash || data.durl) {
    const labels = buildQualityLabels(data);
    const durationSec = Number(data.dash?.duration || (data.timelength ? data.timelength / 1000 : 0));
    const videos = normalizeVideoStreams(data.dash, labels, durationSec);
    const audios = normalizeAudioStreams(data.dash, durationSec);
    const durl = Array.isArray(data.durl)
      ? data.durl
          .map((seg) => ({
            url: getPrimaryUrl(seg),
            size: Number(seg?.size || 0),
            length: Number(seg?.length || 0),
            backup_url: getBackupUrls(seg),
            backups: getBackupUrls(seg),
          }))
          .filter((seg) => isHttpUrl(seg.url))
      : [];

    const pickedVideo = selectPreferredVideo(videos, targetQn, {
      prefCodec: opts.prefCodec || 'auto',
      serverCodecId: data.video_codecid,
    });
    const pickedAudio = selectPreferredAudio(audios, {
      prefAudio: opts.prefAudio || 'best',
    });

    if (!opts.silent) logStreams(pickedVideo, pickedAudio, durl);

    const streams = {
      videos,
      audios,
      durl,
      qualityLabels: labels,
      duration: durationSec,
    };

    if (pickedVideo) {
      return {
        code: ERROR_CODES.OK,
        dash: pickedAudio ? { audio: pickedAudio, video: pickedVideo } : undefined,
        durl: pickedAudio ? (durl.length ? durl : undefined) : [{ url: pickedVideo.url, size: pickedVideo.size, backup_url: pickedVideo.backups, backups: pickedVideo.backups }],
        qualityDescription: labels[pickedVideo.id ?? targetQn] || QUALITY_MAP[pickedVideo.id ?? targetQn] || '',
        streams,
      };
    }

    if (durl.length > 0) {
      return {
        code: ERROR_CODES.OK,
        dash: undefined,
        durl,
        qualityDescription: labels[data.quality ?? targetQn] || QUALITY_MAP[data.quality ?? targetQn] || '',
        streams,
      };
    }

    return {
      code: ERROR_CODES.INVALID_RESPONSE,
      message: emptyStreamMessage(opts.initialState),
      streams,
    };
  }

  if (errObj) {
    if (errObj.code === ERROR_CODES.VIP_ONLY) {
      return {
        ...errObj,
        message: '该视频仅限大会员账号下载，如已登录仍报错可尝试清除浏览器缓存后重试',
      };
    }
    if (typeof errObj.code !== 'undefined') return errObj;
    return {
      code: ERROR_CODES.INVALID_RESPONSE,
      message: '该视频暂时不支持下载，可以尝试清除浏览器 cookies 和缓存后重试',
    };
  }

  return {
    code: ERROR_CODES.UNKNOWN,
    message: '未知错误',
  };
}

/** 安全读取并解析 JSON 响应：优先拦截 HTTP 412 与 HTML 校验页，绝不抛原始 SyntaxError 丢失风控信号 */
export async function readJsonResponseSafe(resp) {
  if (!resp) {
    return { ok: false, riskSignal: true, code: ERROR_CODES.FAILED_TO_FETCH, message: '未收到接口响应' };
  }
  const status = Number(resp.status || 0);
  if (status === 412) {
    return {
      ok: false,
      riskSignal: true,
      httpStatus: 412,
      code: ERROR_CODES.RISK_BLOCKED,
      message: '请求触发风控校验 (HTTP 412)，已自动保护并放慢节奏，请稍候重试',
    };
  }
  const ct = String(resp.headers?.get?.('content-type') || '');
  if (/text\/html/i.test(ct)) {
    return {
      ok: false,
      riskSignal: true,
      httpStatus: status || 412,
      code: ERROR_CODES.RISK_BLOCKED,
      message: `接口返回异常网页 (HTTP ${status || 412})，疑似触发风控校验，请稍候重试`,
    };
  }
  if (typeof resp.text === 'function') {
    const raw = await resp.text();
    if (/^\s*</.test(raw)) {
      return {
        ok: false,
        riskSignal: true,
        httpStatus: status || 412,
        code: ERROR_CODES.RISK_BLOCKED,
        message: `接口返回 HTML 页面 (HTTP ${status || 412})，疑似触发风控校验，请稍候重试`,
      };
    }
    try {
      return { ok: true, json: JSON.parse(raw) };
    } catch {
      return {
        ok: false,
        riskSignal: status >= 400,
        httpStatus: status,
        code: ERROR_CODES.INVALID_RESPONSE,
        message: '接口返回非合法 JSON 响应',
      };
    }
  }
  try {
    return { ok: true, json: await resp.json() };
  } catch {
    return {
      ok: false,
      riskSignal: status >= 400,
      httpStatus: status,
      code: ERROR_CODES.INVALID_RESPONSE,
      message: '接口返回非合法 JSON 响应',
    };
  }
}

/** 请求普通投稿播放地址（legacy 接口，零签名） */
export async function fetchPlayurl(aid, bvid, cid, qn = 120, opts = {}) {
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const url = `${PLAYURL_API}?qn=${qn}&fnver=0&fnval=4048&fourk=1&avid=${aid || ''}&bvid=${bvid || ''}&cid=${cid || ''}`;
  const resp = await fetchFn(url, { ...FETCH_CRED_OPTS, signal: opts.signal });
  const parsedBody = await readJsonResponseSafe(resp);
  if (!parsedBody.ok) {
    return {
      code: parsedBody.code,
      riskSignal: !!parsedBody.riskSignal,
      httpStatus: parsedBody.httpStatus || 0,
      message: parsedBody.message,
    };
  }
  const json = parsedBody.json;

  if (!json || json.code !== ERROR_CODES.OK) {
    const errCode = json?.code ?? ERROR_CODES.INVALID_RESPONSE;
    const result = parsePlayurlResponse(
      { code: errCode, message: json?.message || '获取播放地址失败' },
      null,
      qn,
      opts
    );
    if (errCode === -799 || errCode === -352) result.riskSignal = true;
    return result;
  }

  const data = json.data;
  if (data && !data.dash && !(Array.isArray(data.durl) && data.durl.length)) {
    const user = (opts.initialState || globalThis.window?.__INITIAL_STATE__)?.user;
    return {
      code: ERROR_CODES.INVALID_RESPONSE,
      riskSignal: false,
      message:
        !user || user.isLogin === false || !user.mid
          ? '当前未登录 B 站或接口未返回下载流，请先登录后刷新重试'
          : '接口未返回下载链接（可能风控/流受限），请稍候重试或切换清晰度',
    };
  }

  return parsePlayurlResponse(null, data, qn, opts);
}

/** 请求番剧 / PGC 播放地址（legacy 接口，零签名） */
export async function fetchBangumiPlayurl(epId, cid, qn = 120, opts = {}) {
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const url = `${BANGUMI_PLAYURL_API}?ep_id=${epId || ''}&cid=${cid || ''}&qn=${qn}&fnver=0&fnval=4048&fourk=1`;
  const resp = await fetchFn(url, { ...FETCH_CRED_OPTS, signal: opts.signal });
  const parsedBody = await readJsonResponseSafe(resp);
  if (!parsedBody.ok) {
    return {
      code: parsedBody.code,
      riskSignal: !!parsedBody.riskSignal,
      httpStatus: parsedBody.httpStatus || 0,
      message: parsedBody.message,
    };
  }
  const json = parsedBody.json;
  if (!json || json.code !== ERROR_CODES.OK) {
    const errCode = json?.code ?? ERROR_CODES.INVALID_RESPONSE;
    const result = parsePlayurlResponse(
      { code: errCode, message: json?.message || '获取番剧播放地址失败' },
      null,
      qn,
      opts
    );
    if (errCode === -799 || errCode === -352) result.riskSignal = true;
    return result;
  }
  const result = json.result?.video_info || json.result || json.data;
  return parsePlayurlResponse(null, result, qn, opts);
}
