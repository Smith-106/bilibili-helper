// 结构化环形缓冲日志器（全文内嵌 URL 与凭证强制脱敏、支持 Closed Shadow DOM 安全挂载、DOM 增量 append 无 O(N^2) 重排）

import { HOST_ID, LIMITS } from './constants.js';
import { redactText } from './utils.js';
import { APP_VERSION } from './version.js';
import { getCapabilities } from './webext-compat.js';

const EVENT_RING_MAX = 200;

/** @type {string[]} */
const ring = [];
/** @type {Array<{ ts: string, category: string, code: string, detail: Record<string, any> }>} */
const eventRing = [];
/** @type {((line: string, entry: string) => void) | null} */
let customSink = null;
/** @type {((count: number) => void) | null} */
let onChangeCb = null;
/** @type {ShadowRoot | Element | null} */
let logRootRef = null;

function formatArg(arg) {
  if (arg == null) return '';
  if (arg instanceof Error) return redactText(arg.message || String(arg));
  if (typeof arg === 'object') {
    if (typeof arg.message === 'string') return redactText(arg.message);
    try {
      return redactText(JSON.stringify(arg));
    } catch {
      return redactText(String(arg));
    }
  }
  return redactText(String(arg));
}

function getLogContainer() {
  if (logRootRef && typeof logRootRef.querySelector === 'function') {
    return logRootRef.querySelector('#bh-log-box') || null;
  }
  if (typeof document === 'undefined') return null;
  const host = document.getElementById(HOST_ID);
  return host?.shadowRoot?.querySelector('#bh-log-box') || null;
}

/** 绑定面板 Closed ShadowRoot，避免依赖公开的 host.shadowRoot */
export function setLogRoot(root) {
  logRootRef = root && typeof root.querySelector === 'function' ? root : null;
}

export function setLogSink(fn) {
  customSink = typeof fn === 'function' ? fn : null;
}

export function onLogChange(fn) {
  onChangeCb = typeof fn === 'function' ? fn : null;
}

export function clearLogs() {
  ring.length = 0;
  const container = getLogContainer();
  if (container) {
    const body = container.querySelector('.bh-log-lines');
    if (body) body.textContent = '';
    else container.textContent = '';
  }
  if (onChangeCb) {
    try { onChangeCb(0); } catch {}
  }
}

export function log(...args) {
  const line = redactText(args.map(formatArg).filter((s) => s !== '').join(' '));
  const ts = new Date().toTimeString().slice(0, 8);
  const entry = `[${ts}] ${line}`;

  ring.push(entry);
  if (ring.length > LIMITS.LOG_RING_MAX) ring.shift();

  if (customSink) {
    try { customSink(line, entry); } catch {}
  }

  const container = getLogContainer();
  if (container && typeof document !== 'undefined') {
    const target = container.querySelector('.bh-log-lines') || container;
    const p = document.createElement('p');
    p.textContent = entry;
    target.appendChild(p);
    while (target.childNodes.length > LIMITS.LOG_RING_MAX) {
      if (target.firstChild) target.removeChild(target.firstChild);
      else break;
    }
    target.scrollTop = target.scrollHeight;
  }

  if (onChangeCb) {
    try { onChangeCb(ring.length); } catch {}
  }
  return entry;
}

export function getLogsText() {
  return ring.join('\n');
}

export function getLogCount() {
  return ring.length;
}

const SENSITIVE_FIELD_RE = /(?:^|[_-])(cookie|authorization|token|sessdata|bili_jct|dedeuserid|access_key|auth_key|sign|secret|password|passwd|apikey|api_key)(?:$|[_-])/i;

function sanitizeEventValue(val, depth = 0) {
  if (val == null || typeof val === 'boolean' || typeof val === 'number') return val;
  if (typeof val === 'string') return redactText(val).slice(0, 512);
  if (depth >= 3) return redactText(String(val)).slice(0, 256);
  if (Array.isArray(val)) {
    return val.slice(0, 20).map((item) => sanitizeEventValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    /** @type {Record<string, any>} */
    const out = {};
    let n = 0;
    for (const [k, v] of Object.entries(val)) {
      if (n++ >= 24) break;
      const safeKey = redactText(String(k)).slice(0, 64);
      out[safeKey] = SENSITIVE_FIELD_RE.test(safeKey) ? '***' : sanitizeEventValue(v, depth + 1);
    }
    return out;
  }
  return redactText(String(val)).slice(0, 256);
}

/** 记录结构化环形事件（全字段自动脱敏，零远程遥测） */
export function logEvent(category, code, detail = {}) {
  const entry = {
    ts: new Date().toISOString(),
    category: redactText(String(category || 'general')).slice(0, 48),
    code: redactText(String(code || 'event')).slice(0, 64),
    detail: sanitizeEventValue(detail && typeof detail === 'object' ? detail : { value: detail }),
  };
  eventRing.push(entry);
  if (eventRing.length > EVENT_RING_MAX) eventRing.shift();
  return entry;
}

export function getEventLog() {
  return [...eventRing];
}

export function clearEventLog() {
  eventRing.length = 0;
}

/** 一键导出完全脱敏的本地诊断包 JSON（供用户自愿附带提交排障） */
export function exportDiagnosticBundle(extra = {}) {
  const payload = {
    schema: 'bilibili-helper-diagnostic/v1',
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    capabilities: sanitizeEventValue(getCapabilities()),
    extra: sanitizeEventValue(extra && typeof extra === 'object' ? extra : {}),
    eventCount: eventRing.length,
    logCount: ring.length,
    events: eventRing.map((ev) => ({
      ts: ev.ts,
      category: redactText(ev.category),
      code: redactText(ev.code),
      detail: sanitizeEventValue(ev.detail),
    })),
    logs: ring.map((line) => redactText(line)),
  };
  return JSON.stringify(payload, null, 2);
}
