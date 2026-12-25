// 文件名清洗、UTF-8 字节安全截断、Windows 保留字保护、自定义模板引擎

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;

export const FILENAME_PRESETS = [
  { id: 'default', label: '默认（序号_标题）', template: '{index}_{title}' },
  { id: 'course', label: '课程分P（序号_P分P_分P名）', template: '{index}_P{p}_{part}' },
  { id: 'archive', label: '收藏归档（[UP] 标题 [BVID][画质]）', template: '[{up}] {title} [{bvid}][{qn}]' },
  { id: 'bvid', label: '紧凑（BVID_标题）', template: '{bvid}_{title}' },
];

export const DEFAULT_FILENAME_TEMPLATE = '{index}_{title}';

/** 按 UTF-8 字节上限截断，按码点遍历避免切断 emoji 代理对 */
export function utf8ByteCut(input, maxBytes = 200) {
  const limit = maxBytes || 200;
  let out = '';
  let bytes = 0;
  for (const ch of Array.from(String(input == null ? '' : input))) {
    const width = encoder ? encoder.encode(ch).length : encodeURIComponent(ch).replace(/%[0-9A-F]{2}/gi, 'x').length;
    if (bytes + width > limit) break;
    out += ch;
    bytes += width;
  }
  return out;
}

/** 清洗跨平台非法字符、控制字符、尾随空格/点号，防御 Windows 保留文件名，并按 200 字节截断 */
export function sanitizeFilename(raw, maxBytes = 200) {
  let cleaned = String(raw == null ? '' : raw)
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (!cleaned) return 'video';
  if (WINDOWS_RESERVED.test(cleaned)) cleaned = '_' + cleaned;
  return utf8ByteCut(cleaned, maxBytes) || 'video';
}

/** 分P命名：{标题}_P{n}_{分P名}，总长 <= 80 优先完整保留分P名尾部 */
export function formatPartTitle(baseTitle, pageNum, partName) {
  const suffix = `_P${pageNum}_${partName}`;
  const remain = 80 - suffix.length;
  const prefix = remain >= 8 ? String(baseTitle || '').slice(0, remain) : '';
  return (prefix + suffix).slice(0, 80);
}

/** 从 URL 路径推断扩展名（.m4s 映射为 .mp4） */
export function inferExt(url, fallback = '.mp4') {
  try {
    const pathname = new URL(String(url)).pathname.toLowerCase();
    const match = pathname.match(/\.[a-z0-9]{2,5}$/);
    const ext = match ? match[0] : fallback;
    return ext === '.m4s' ? '.mp4' : ext;
  } catch {
    return fallback;
  }
}

/** 根据总集数动态计算序号补零宽度（>= 1000 集时自动扩展为 4 位，保证字典序一致） */
export function formatEpisodeIndex(index, totalCount = 1) {
  const width = Math.max(3, String(Math.max(1, Number(totalCount) || 1)).length);
  return String(Math.max(1, Number(index) || 1)).padStart(width, '0');
}

/** 剥离 3 位及以上序号前缀（兼容 001_ 与 1000_） */
export function stripIndexPrefix(name) {
  return String(name || '').replace(/^\d{3,}_/, '');
}

/** 渲染自定义文件名模板并做跨平台安全清洗 */
export function applyFilenameTemplate(template, ctx = {}, maxBytes = 200) {
  const tpl = String(template || DEFAULT_FILENAME_TEMPLATE).trim() || DEFAULT_FILENAME_TEMPLATE;
  const now = ctx.date || new Date();
  const dateStr =
    typeof now === 'string'
      ? now
      : `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;

  const padIndex =
    ctx.indexStr != null
      ? String(ctx.indexStr)
      : formatEpisodeIndex(ctx.index || 1, ctx.total || 1);

  const vars = {
    index: padIndex,
    title: String(ctx.title || 'video'),
    bvid: String(ctx.bvid || ''),
    aid: String(ctx.aid || ''),
    cid: String(ctx.cid || ''),
    p: String(ctx.page || ctx.p || 1),
    part: String(ctx.part || ctx.title || ''),
    up: String(ctx.up || ''),
    qn: String(ctx.qn || ''),
    codec: String(ctx.codec || ''),
    date: dateStr,
  };

  let rendered = tpl.replace(/\{(index|title|bvid|aid|cid|p|part|up|qn|codec|date)\}/g, (_, k) => vars[k] ?? '');
  // 清理空占位导致的多余括号/分隔符
  rendered = rendered
    .replace(/\[\s*\]/g, '')
    .replace(/_{2,}/g, '_')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[_-\s]+|[_-\s]+$/g, '');

  return sanitizeFilename(rendered || vars.title, maxBytes);
}
