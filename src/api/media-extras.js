// 按需辅助媒体工具（封面下载、弹幕 XML/ASS、CC 字幕 SRT/VTT/TXT、外部下载命令生成）
// 严格遵循按需用户点击触发，零页面加载预拉，零风控放大

import { DANMAKU_XML_BASE, ERROR_CODES, FETCH_CRED_OPTS, PLAYER_V2_API } from '../shared/constants.js';
import { inferExt, sanitizeFilename } from '../shared/filename.js';
import { isHttpUrl, normalizeHttpsUrl } from '../shared/utils.js';

const DEFAULT_REFERER = 'https://www.bilibili.com/';
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

/** 触发浏览器保存文本或 Blob 文件 */
export function triggerTextDownload(content, filename, mime = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  const revokeTimer = setTimeout(() => {
    try { URL.revokeObjectURL(url); } catch {}
  }, 30_000);
  /** @type {any} */ (revokeTimer)?.unref?.();
}

/** 按需下载高清封面图（跨域受限时降级新标签页打开） */
export async function downloadCoverImage(rawUrl, title = 'cover', opts = {}) {
  const url = normalizeHttpsUrl(rawUrl);
  if (!isHttpUrl(url)) throw new Error('无效的封面地址');
  const ext = inferExt(url, '.jpg');
  const filename = `${sanitizeFilename(title, 180)}_封面${ext}`;
  const fetchFn = opts.fetchFn || globalThis.fetch;

  try {
    const resp = await fetchFn(url, { referrerPolicy: 'no-referrer' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    if (!opts.dryRun) triggerTextDownload(blob, filename, blob.type || 'image/jpeg');
    return { ok: true, filename, size: blob.size };
  } catch {
    if (!opts.dryRun && typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return { ok: true, fallbackOpened: true, url, filename };
  }
}

// ============================================================================
// 弹幕 XML 拉取与纯前端 XML -> ASS 转换器（1920x1080 防重叠轨道调度）
// ============================================================================

export async function fetchDanmakuXml(cid, opts = {}) {
  if (!cid) throw new Error('缺少 cid，无法获取弹幕');
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const url = `${DANMAKU_XML_BASE}/${cid}.xml`;
  const resp = await fetchFn(url, { signal: opts.signal });
  if (!resp.ok) throw new Error(`弹幕获取失败 (${resp.status})`);
  return await resp.text();
}

function decodeXmlEntities(str) {
  const safeFromCodePoint = (cp) => {
    if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return '';
    try { return String.fromCodePoint(cp); } catch { return ''; }
  };
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => safeFromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeFromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

function formatAssTime(sec) {
  const totalCs = Math.max(0, Math.round(sec * 100));
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function rgbIntToAssBgr(colorInt) {
  const c = (Number(colorInt) || 0xffffff) & 0xffffff;
  const r = (c >> 16) & 0xff;
  const g = (c >> 8) & 0xff;
  const b = c & 0xff;
  const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
  return `&H${hex(b)}${hex(g)}${hex(r)}`;
}

function escapeAssText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');
}

/** 解析 B 站弹幕 XML 并生成兼容 PotPlayer / MPV / VLC 的标准 ASS 字幕文件 */
export function convertDanmakuXmlToAss(xmlText, options = {}) {
  const width = options.width || 1920;
  const height = options.height || 1080;
  const fontSize = options.fontSize || 42;
  const fontName = options.fontName || 'Microsoft YaHei';
  const alphaHex = (Math.round((1 - (options.opacity ?? 0.85)) * 255) & 0xff)
    .toString(16)
    .toUpperCase()
    .padStart(2, '0');
  const scrollDuration = options.scrollDuration || 10;
  const fixedDuration = options.fixedDuration || 4;
  const lineHeight = Math.round(fontSize * 1.18);
  const maxRows = Math.max(4, Math.floor((height * 0.82) / lineHeight));

  const items = [];
  const re = /<d\s+p="([^"]+)">([\s\S]*?)<\/d>/g;
  let m;
  while ((m = re.exec(String(xmlText || '')))) {
    const parts = m[1].split(',');
    const time = parseFloat(parts[0]);
    const mode = parseInt(parts[1], 10);
    const size = parseInt(parts[2], 10) || 25;
    const color = parseInt(parts[3], 10) || 16777215;
    const text = decodeXmlEntities(m[2]).trim();
    if (!Number.isFinite(time) || !text) continue;
    items.push({ time, mode, size, color, text });
  }
  items.sort((a, b) => a.time - b.time);

  // 碰撞防重叠轨道调度表
  const scrollTrackEnd = new Array(maxRows).fill(0);
  const topTrackEnd = new Array(maxRows).fill(0);
  const bottomTrackEnd = new Array(maxRows).fill(0);

  const dialogues = [];
  for (const dm of items) {
    const colorTag = dm.color !== 16777215 ? `\\c${rgbIntToAssBgr(dm.color)}` : '';
    const estWidth = Math.max(fontSize, Math.round(dm.text.length * fontSize * 0.72));
    const escaped = escapeAssText(dm.text);

    if (dm.mode === 5) {
      // 顶部固定弹幕
      let row = topTrackEnd.findIndex((t) => t <= dm.time);
      if (row < 0) row = 0;
      topTrackEnd[row] = dm.time + fixedDuration;
      const y = row * lineHeight + fontSize;
      dialogues.push(
        `Dialogue: 1,${formatAssTime(dm.time)},${formatAssTime(dm.time + fixedDuration)},Top,,0,0,0,,{\\an8\\pos(${Math.round(width / 2)},${y})${colorTag}}${escaped}`
      );
    } else if (dm.mode === 4) {
      // 底部固定弹幕
      let row = bottomTrackEnd.findIndex((t) => t <= dm.time);
      if (row < 0) row = 0;
      bottomTrackEnd[row] = dm.time + fixedDuration;
      const y = height - 40 - row * lineHeight;
      dialogues.push(
        `Dialogue: 1,${formatAssTime(dm.time)},${formatAssTime(dm.time + fixedDuration)},Bottom,,0,0,0,,{\\an2\\pos(${Math.round(width / 2)},${y})${colorTag}}${escaped}`
      );
    } else {
      // 滚动弹幕（模式 1/2/3/6 默认归入右→左滚动）
      let row = scrollTrackEnd.findIndex((t) => t <= dm.time);
      if (row < 0) row = Math.floor(Math.random() * maxRows);
      // 估算文字头部完全进入屏幕所需时间作为轨道释放点
      const enterTime = (estWidth / (width + estWidth)) * scrollDuration + 0.35;
      scrollTrackEnd[row] = dm.time + enterTime;
      const y = row * lineHeight + fontSize;
      const x1 = width + Math.round(estWidth / 2);
      const x2 = -Math.round(estWidth / 2);
      dialogues.push(
        `Dialogue: 0,${formatAssTime(dm.time)},${formatAssTime(dm.time + scrollDuration)},Scroll,,0,0,0,,{\\move(${x1},${y},${x2},${y})${colorTag}}${escaped}`
      );
    }
  }

  const header = [
    '[Script Info]',
    `Title: ${options.title || 'Bilibili Danmaku'}`,
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Scroll,${fontName},${fontSize},&H${alphaHex}FFFFFF,&H${alphaHex}FFFFFF,&H${alphaHex}000000,&H${alphaHex}000000,1,0,0,0,100,100,0,0,1,2,0,2,20,20,20,1`,
    `Style: Top,${fontName},${fontSize},&H${alphaHex}FFFFFF,&H${alphaHex}FFFFFF,&H${alphaHex}000000,&H${alphaHex}000000,1,0,0,0,100,100,0,0,1,2,0,8,20,20,20,1`,
    `Style: Bottom,${fontName},${fontSize},&H${alphaHex}FFFFFF,&H${alphaHex}FFFFFF,&H${alphaHex}000000,&H${alphaHex}000000,1,0,0,0,100,100,0,0,1,2,0,2,20,20,20,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ].join('\n');

  return `${header}\n${dialogues.join('\n')}\n`;
}

// ============================================================================
// CC 字幕拉取与 BCC JSON -> SRT / VTT / TXT 转换
// ============================================================================

export async function fetchSubtitleList(bvid, cid, opts = {}) {
  const list = [];
  const pushSub = (s) => {
    const url = normalizeHttpsUrl(s?.subtitle_url);
    if (!url || !isHttpUrl(url)) return;
    if (list.some((it) => it.url === url)) return;
    list.push({
      id: String(s.id || s.lan || list.length),
      lan: String(s.lan || 'zh'),
      label: String(s.lan_doc || s.lan || '字幕'),
      url,
    });
  };

  // 1) 优先从当前页状态读取（零额外请求）
  const state = opts.initialState || globalThis.window?.__INITIAL_STATE__;
  const stateSubs = state?.videoData?.subtitle?.list;
  if (Array.isArray(stateSubs)) {
    for (const s of stateSubs) pushSub(s);
  }
  if (list.length > 0 && !opts.forceFetch) return list;

  // 2) 按需请求 legacy x/player/v2（无签名，匿名失败温和返回空列表）
  if (cid) {
    try {
      const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
      const url = `${PLAYER_V2_API}?cid=${cid}&bvid=${encodeURIComponent(String(bvid || ''))}`;
      const resp = await fetchFn(url, { ...FETCH_CRED_OPTS, signal: opts.signal });
      const json = await resp.json();
      if (json && json.code === ERROR_CODES.OK) {
        const subs = json.data?.subtitle?.subtitles || [];
        for (const s of subs) pushSub(s);
      }
    } catch {}
  }

  return list;
}

export async function fetchSubtitleBody(subtitleUrl, opts = {}) {
  const url = normalizeHttpsUrl(subtitleUrl);
  if (!isHttpUrl(url)) throw new Error('无效的字幕地址');
  const fetchFn = opts.fetchFn || globalThis.window?.fetch || globalThis.fetch;
  const resp = await fetchFn(url, { signal: opts.signal });
  if (!resp.ok) throw new Error(`字幕下载失败 (${resp.status})`);
  const json = await resp.json();
  return Array.isArray(json?.body) ? json.body : [];
}

function formatSubTime(sec, sep = ',') {
  const totalMs = Math.max(0, Math.round((Number(sec) || 0) * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`;
}

export function convertBccToSrt(body) {
  const lines = [];
  (body || []).forEach((item, idx) => {
    const text = String(item?.content || '').trim();
    if (!text) return;
    lines.push(`${idx + 1}\n${formatSubTime(item.from, ',')} --> ${formatSubTime(item.to, ',')}\n${text}\n`);
  });
  return '\uFEFF' + lines.join('\n');
}

export function convertBccToVtt(body) {
  const lines = ['WEBVTT', ''];
  (body || []).forEach((item) => {
    const text = String(item?.content || '').trim();
    if (!text) return;
    lines.push(`${formatSubTime(item.from, '.')} --> ${formatSubTime(item.to, '.')}\n${text}\n`);
  });
  return lines.join('\n');
}

export function convertBccToTxt(body) {
  return (body || [])
    .map((item) => String(item?.content || '').trim())
    .filter(Boolean)
    .join('\n');
}

// ============================================================================
// 外部下载器命令生成（yt-dlp / aria2c / curl / ffmpeg，支持 Bash 与 PowerShell 转义）
// ============================================================================

function quoteArg(value, shell = 'bash') {
  const s = String(value || '').replace(/[\r\n\u0000]/g, '');
  if (shell === 'powershell') {
    return `'${s.replace(/'/g, "''")}'`;
  }
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function safeCliFilename(name) {
  const clean = String(name || 'video').replace(/[\r\n\u0000]/g, '');
  return clean.startsWith('-') ? `./${clean}` : clean;
}

function safeCliUrl(url) {
  const s = normalizeHttpsUrl(url).replace(/[\r\n\u0000]/g, '');
  return isHttpUrl(s) ? s : '';
}

function buildFfmpegHeadersArg(shell, ua) {
  const cleanUa = String(ua || DEFAULT_UA).replace(/[\r\n\u0000-\u001f\u007f]/g, '');
  if (shell === 'powershell') {
    const escapedUa = cleanUa.replace(/`/g, '``').replace(/\$/g, '`$').replace(/"/g, '`"');
    return `"Referer: ${DEFAULT_REFERER}\`r\`nUser-Agent: ${escapedUa}\`r\`n"`;
  }
  const escapedUa = cleanUa.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `$'Referer: ${DEFAULT_REFERER}\\r\\nUser-Agent: ${escapedUa}\\r\\n'`;
}

export function buildExternalCommands({
  title = 'video',
  videoUrl = '',
  audioUrl = '',
  durlUrl = '',
  pageUrl = '',
  bvid = '',
  shell = 'bash',
} = {}) {
  const safeBase = sanitizeFilename(title, 140);
  const q = (v) => quoteArg(v, shell);
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : DEFAULT_UA).replace(
    /[\r\n\u0000-\u001f\u007f]/g,
    ''
  );
  const refHeader = `Referer: ${DEFAULT_REFERER}`;
  const uaHeader = `User-Agent: ${ua}`;
  const ffHeaders = buildFfmpegHeadersArg(shell, ua);

  const vUrl = safeCliUrl(videoUrl);
  const aUrl = safeCliUrl(audioUrl);
  const targetPageUrl =
    safeCliUrl(pageUrl) ||
    (bvid && /^(BV[0-9A-Za-z]+|av\d+)$/i.test(String(bvid).trim())
      ? `https://www.bilibili.com/video/${encodeURIComponent(String(bvid).trim())}`
      : '') ||
    safeCliUrl(durlUrl || vUrl || aUrl);

  if (vUrl && aUrl) {
    const vFile = safeCliFilename(`${safeBase}_视频.m4s`);
    const aFile = safeCliFilename(`${safeBase}_音频.m4s`);
    const outFile = safeCliFilename(`${safeBase}.mp4`);
    const ytdlp = `yt-dlp --referer ${q(DEFAULT_REFERER)} --user-agent ${q(ua)} --merge-output-format mp4 -o ${q(outFile)} ${q(targetPageUrl || vUrl)}`;
    const aria2 = [
      `aria2c -x 16 -s 16 --header=${q(refHeader)} --header=${q(uaHeader)} -o ${q(vFile)} ${q(vUrl)}`,
      `aria2c -x 16 -s 16 --header=${q(refHeader)} --header=${q(uaHeader)} -o ${q(aFile)} ${q(aUrl)}`,
      `ffmpeg -i ${q(vFile)} -i ${q(aFile)} -c copy ${q(outFile)}`,
    ].join('\n');

    const curl = [
      `curl -L -H ${q(refHeader)} -H ${q(uaHeader)} -o ${q(vFile)} ${q(vUrl)}`,
      `curl -L -H ${q(refHeader)} -H ${q(uaHeader)} -o ${q(aFile)} ${q(aUrl)}`,
    ].join('\n');

    const ffmpeg = `ffmpeg -headers ${ffHeaders} -i ${q(vUrl)} -headers ${ffHeaders} -i ${q(aUrl)} -c copy ${q(outFile)}`;

    return { ytdlp, aria2, curl, ffmpeg };
  }

  const singleUrl = safeCliUrl(durlUrl || videoUrl || audioUrl || '');
  const ext = inferExt(singleUrl, '.mp4');
  const outFile = safeCliFilename(`${safeBase}${ext}`);
  const ytdlp = `yt-dlp --referer ${q(DEFAULT_REFERER)} --user-agent ${q(ua)} -o ${q(outFile)} ${q(targetPageUrl || singleUrl)}`;
  const aria2 = `aria2c -x 16 -s 16 --header=${q(refHeader)} --header=${q(uaHeader)} -o ${q(outFile)} ${q(singleUrl)}`;
  const curl = `curl -L -H ${q(refHeader)} -H ${q(uaHeader)} -o ${q(outFile)} ${q(singleUrl)}`;
  const ffmpeg = `ffmpeg -headers ${ffHeaders} -i ${q(singleUrl)} -c copy ${q(outFile)}`;
  return { ytdlp, aria2, curl, ffmpeg };
}
