// 通用纯函数工具集（转义、格式化、URL 校验与脱敏、节流）

const ESC_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch] ?? ch);
}

export function formatBytes(bytes) {
  if (!bytes || !Number.isFinite(bytes) || bytes < 0) return '未知大小';
  const GB = 1024 * 1024 * 1024;
  const MB = 1024 * 1024;
  const KB = 1024;
  if (bytes >= GB) return `${(bytes / GB).toFixed(2)}GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(2)}MB`;
  if (bytes >= KB) return `${(bytes / KB).toFixed(2)}KB`;
  return `${Math.round(bytes)}B`;
}

export function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  const MB = 1024 * 1024;
  const KB = 1024;
  if (bytesPerSec >= MB) return `${(bytesPerSec / MB).toFixed(2)} MB/s`;
  if (bytesPerSec >= KB) return `${(bytesPerSec / KB).toFixed(1)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}时${m}分${rem}秒`;
  if (m > 0) return `${m}分${rem}秒`;
  return `${rem}秒`;
}

export function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function decodeJsonParam(raw, fallback = null) {
  try {
    return JSON.parse(decodeURIComponent(String(raw)));
  } catch {
    return fallback;
  }
}

export function isHttpUrl(url) {
  return /^https?:\/\//i.test(String(url || '').trim());
}

export function normalizeHttpsUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (s.startsWith('http://')) return 'https://' + s.slice(7);
  return s;
}

const SENSITIVE_QUERY_KEYS = new Set([
  'auth_key',
  'sign',
  'sig',
  'signature',
  'token',
  'os',
  'deadline',
  'e',
  'uipk',
  'mid',
  'oid',
  'access_key',
  'access_token',
  'refresh_token',
  'csrf',
  'bili_jct',
  'sessdata',
  'dedeuserid',
  'dedeuserid__ckmd5',
  'buvid3',
  'buvid4',
  'b_nut',
  'sid',
  'cookie',
  'set-cookie',
  'authorization',
  'x-csrf-token',
  'key',
  'secret',
  'ticket',
  'password',
  'passwd',
  'session',
  'session_id',
  'sessionid',
]);

const SENSITIVE_KEY_ALT =
  'SESSDATA|bili_jct|DedeUserID__ckMd5|DedeUserID|buvid3|buvid4|b_nut|access_key|access_token|refresh_token|auth_key|x-csrf-token|csrf|authorization|set-cookie|cookie|signature|sign|sig|token|secret|password|passwd|ticket|session_id|sessionid';

const EMBEDDED_URL_RE = /https?:\/\/[^\s"'<>\]\)\}]+/gi;
const AUTH_HEADER_RE = /\b(authorization)\s*([:=])\s*(?:(?:bearer|basic|digest|token)\s+)?([^\s,;'"}}\]\r\n]+)/gi;
const COOKIE_JSON_RE = /(["']?)((?:set-)?cookie)\1\s*:\s*(["'])([^"'\r\n]*)\3/gi;
const COOKIE_LINE_RE = /\b((?:set-)?cookie)\s*([:=])\s*([^\r\n}]+)/gi;
const JSON_SECRET_RE = new RegExp(`(["']?)(${SENSITIVE_KEY_ALT})\\1\\s*:\\s*(["'])([^"'\\r\\n]*)\\3`, 'gi');
const KV_SECRET_RE = new RegExp(`(\\b(?:${SENSITIVE_KEY_ALT})\\s*(?:=|%3D|:)\\s*)([^\\s&;,'"\`}\\]\\)\\r\\n]+)`, 'gi');

function redactQueryString(rawQuery) {
  return String(rawQuery || '').replace(
    /([?&#]?)([^=&#]+)(=)([^&#]*)/g,
    (full, sep, k, eq, v) => (SENSITIVE_QUERY_KEYS.has(k.toLowerCase()) ? `${sep}${k}${eq}***` : full)
  );
}

/** 脱敏 CDN/API 链接中的临时签名、鉴权参数与用户凭证，防止排错日志泄漏敏感信息 */
export function redactUrl(raw) {
  const s = String(raw || '');
  if (!isHttpUrl(s)) return s;
  // 剥离尾部常见标点避免破坏正常句读
  const trailing = s.match(/[.,;!?]+$/)?.[0] || '';
  const core = trailing ? s.slice(0, -trailing.length) : s;
  try {
    const u = new URL(core);
    if (u.username) u.username = '***';
    if (u.password) u.password = '***';
    for (const key of [...u.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        u.searchParams.set(key, '***');
      }
    }
    if (u.hash && u.hash.includes('=')) {
      u.hash = '#' + redactQueryString(u.hash.slice(1));
    }
    return u.toString() + trailing;
  } catch {
    const masked = core.replace(
      new RegExp(`([?&](?:${SENSITIVE_KEY_ALT}|os|deadline|e|uipk|mid|oid|sid|key)=)[^&#]+`, 'gi'),
      '$1***'
    );
    return masked + trailing;
  }
}

/** 全文脱敏：处理句中内嵌 URL、Cookie/Authorization 请求头、JSON 字段、Error 文本与 URL 编码凭证 */
export function redactText(raw) {
  if (raw == null) return '';
  let text = String(raw);
  if (!text) return '';

  // 1. 脱敏任意位置内嵌的 HTTP/HTTPS URL
  text = text.replace(EMBEDDED_URL_RE, (m) => redactUrl(m));

  // 2. 脱敏 JSON 中的 cookie / set-cookie 与其他敏感字段
  text = text.replace(COOKIE_JSON_RE, '$1$2$1: $3***$3');
  text = text.replace(JSON_SECRET_RE, '$1$2$1: $3***$3');

  // 3. 脱敏 Authorization 请求头（支持 Bearer / Basic / 裸 Token）
  text = text.replace(AUTH_HEADER_RE, '$1$2 ***');

  // 4. 脱敏 Cookie / Set-Cookie 整行值（保留分号外键或统一掩码）
  text = text.replace(COOKIE_LINE_RE, (full, hdr, sep, val) => {
    if (val.trim() === '***') return full;
    return `${hdr}${sep} ***`;
  });

  // 5. 脱敏普通文本/查询片段/URL 编码中的 KEY=VAL / KEY%3DVAL / KEY: VAL
  text = text.replace(KV_SECRET_RE, '$1***');

  return text;
}

export function isBilibiliHost(loc = globalThis.location) {
  const host = String(loc?.hostname || '').toLowerCase();
  return host === 'www.bilibili.com' || host === 'bilibili.com' || host === 'space.bilibili.com';
}

export function isVideoPath(loc = globalThis.location) {
  return /\/video\/(av|bv)[0-9a-zA-Z]+/i.test(loc?.pathname || '');
}

export function isBangumiPath(loc = globalThis.location) {
  return /\/bangumi\/play\/\S+/i.test(loc?.pathname || '');
}

export function isSpaceHost(loc = globalThis.location) {
  return String(loc?.hostname || '').toLowerCase() === 'space.bilibili.com';
}

export function isCheesePath(loc = globalThis.location) {
  return /\/cheese\/play\/(ep|ss)\d+/i.test(loc?.pathname || '');
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms || 0)));
}

/**
 * 支持 AbortSignal 与暂停门控的可中断等待
 * @param {number} ms
 * @param {{ isCancelled?: () => boolean, signal?: AbortSignal | null, onTick?: (rem: number) => void, tickMs?: number }} [opts]
 * @returns {Promise<void>}
 */
export function cancellableSleep(ms, opts = {}) {
  const { isCancelled, signal, onTick, tickMs = 500 } = opts;
  return new Promise((resolve) => {
    let remaining = Math.max(0, Number(ms) || 0);
    if (remaining === 0 || (isCancelled && isCancelled()) || signal?.aborted) {
      resolve(undefined);
      return;
    }
    let timer = null;
    const finish = () => {
      if (timer != null) {
        clearInterval(timer);
        timer = null;
      }
      if (signal) signal.removeEventListener('abort', finish);
      resolve(undefined);
    };
    if (signal) signal.addEventListener('abort', finish, { once: true });
    timer = setInterval(() => {
      if ((isCancelled && isCancelled()) || signal?.aborted || remaining <= 0) {
        finish();
        return;
      }
      remaining = Math.max(0, remaining - tickMs);
      if (onTick) {
        try { onTick(remaining); } catch {}
      }
      if (remaining <= 0) finish();
    }, tickMs);
  });
}

export function isOomErrorMessage(msg) {
  return /memory access out of bounds|out of memory|allocation failed|Invalid array length|Invalid typed array length|RuntimeError|Aborted\(|合并时页面放不下/i.test(
    String(msg || '')
  );
}

export function hashShort(text) {
  let h = 2166136261;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
