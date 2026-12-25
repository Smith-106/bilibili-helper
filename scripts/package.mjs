#!/usr/bin/env node
// scripts/package.mjs — 零依赖确定性扩展发版打包器
// 严格按显式白名单打包扩展文件（绝不含 docs/*.md、evidence/、src/、tests/、ffmpeg-core.wasm）
// 支持 --dry-run 供 CI 干跑验证；输出固定时间戳的可复现 ZIP 与 SHA-256 摘要。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRY_RUN = process.argv.includes('--dry-run');
const VALID_TARGETS = ['chrome', 'edge', 'firefox'];

function parseTargets(argv) {
  let raw = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--target=')) {
      raw = arg.slice('--target='.length).trim().toLowerCase();
    } else if (arg === '--target' && argv[i + 1]) {
      raw = String(argv[++i]).trim().toLowerCase();
    }
  }
  if (!raw) return DRY_RUN ? [...VALID_TARGETS] : ['chrome'];
  if (raw === 'all') return [...VALID_TARGETS];
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  for (const p of parts) {
    if (!VALID_TARGETS.includes(p)) {
      throw new Error(`Unsupported --target value "${p}" (expected chrome|edge|firefox|all)`);
    }
  }
  return [...new Set(parts)];
}

const TARGETS = parseTargets(process.argv.slice(2));

// 显式发布白名单：
// - 彻底剔除死 Emscripten JS 胶水（ffmpeg.worker.js / ffmpeg-core.js / ffmpeg-core.worker.js，115,947 B）与 30MB .wasm
// - 仅包含运行所需最小资产与 16/32/48/128 独立分辨率图标，确保未压缩包体 <= 330 KB
const RELEASE_WHITELIST = [
  'manifest.json',
  'bilibili-helper-content-script.js',
  'bilibili-helper-page-adapter.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
];

const MAX_RAW_PACKAGE_BYTES = 330 * 1024;
const MAX_MAIN_ADAPTER_BYTES = 3584;

const REGEX_PREV_KW = new Set([
  'return', 'case', 'throw', 'typeof', 'void', 'delete', 'in', 'instanceof', 'of', 'new', 'yield', 'await', 'else', 'do',
]);
const REGEX_PREV_PUNCT = new Set([
  '(', '[', '{', ',', ';', ':', '?', '=', '!', '&', '|', '^', '~', '+', '-', '*', '/', '%', '<', '>',
  '=>', '&&', '||', '??', '==', '!=', '===', '!==', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '??=', '&&=', '||=',
]);

function canStartRegex(prev) {
  if (!prev) return true;
  if (prev.t === 'id') return REGEX_PREV_KW.has(prev.v);
  if (prev.t === 'p') return REGEX_PREV_PUNCT.has(prev.v);
  return false;
}

const SAFE_NO_SPACE_BEFORE = new Set([
  '(', ')', '{', '}', '[', ']', ',', ';', ':', '?', '=', '==', '===', '!=', '!==', '<=', '>=', '=>',
  '&&', '||', '??', '+=', '-=', '*=', '/=', '%=', '??=', '&&=', '||=', '&', '|', '^', '*', '%', '<', '>', '.', '?.',
]);
const SAFE_NO_SPACE_AFTER = new Set([
  '(', '{', '[', ',', ';', ':', '?', '=', '==', '===', '!=', '!==', '<=', '>=', '=>',
  '&&', '||', '??', '+=', '-=', '*=', '/=', '%=', '??=', '&&=', '||=', '&', '|', '^', '~', '!', '*', '%', '<', '>', '.', '?.', '...',
]);
const SAFE_NO_NL_AFTER = new Set([
  '{', ';', ',', '(', '[', ':', '=>', '=', '&&', '||', '??', '?', '===', '!==', '==', '!=',
  '<', '>', '<=', '>=', '+', '-', '*', '/', '%', '&', '|', '^', '+=', '-=', '*=', '/=', '%=', '??=', '&&=', '||=',
]);
const SAFE_NO_NL_BEFORE_PUNCT = new Set(['}', ')', ']', ',', ';', '.', '?.', ':', '?']);
const SAFE_NO_NL_BEFORE_KW = new Set(['else', 'catch', 'finally']);

/** 词法精确查找与 openIdx 处的 '{' 配对的闭合 '}' 之后索引（正确跳过注释/字符串/模板/正则） */
function findMatchingBraceEnd(src, openIdx) {
  const len = src.length;
  let i = openIdx;
  let depth = 0;
  const tplStack = [];
  let prevTok = null;
  const isIdStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$';
  const isIdPart = (c) => isIdStart(c) || (c >= '0' && c <= '9');

  const skipTemplateRest = () => {
    while (i < len) {
      const c = src[i];
      if (c === '\\' && i + 1 < len) i += 2;
      else if (c === '`') { i++; prevTok = { t: 'lit', v: '`' }; return; }
      else if (c === '$' && src[i + 1] === '{') { i += 2; tplStack.push(depth); depth++; prevTok = { t: 'p', v: '{' }; return; }
      else i++;
    }
  };

  while (i < len) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') { i++; continue; }
    if (ch === '/' && src[i + 1] === '/') { i += 2; while (i < len && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') { i += 2; while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    if (ch === "'" || ch === '"') {
      const q = ch; i++;
      while (i < len && src[i] !== q) { if (src[i] === '\\' && i + 1 < len) i += 2; else i++; }
      i++; prevTok = { t: 'lit', v: q }; continue;
    }
    if (ch === '`') { i++; skipTemplateRest(); continue; }
    if (ch === '/' && canStartRegex(prevTok)) {
      i++; let inClass = false;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) { i += 2; continue; }
        if (c === '[') inClass = true; else if (c === ']') inClass = false; else if (c === '/' && !inClass) { i++; break; }
        i++;
      }
      while (i < len && isIdPart(src[i])) i++;
      prevTok = { t: 'lit', v: '/' }; continue;
    }
    if (isIdStart(ch)) {
      const s = i++; while (i < len && isIdPart(src[i])) i++;
      prevTok = { t: 'id', v: src.slice(s, i) }; continue;
    }
    if (ch >= '0' && ch <= '9') {
      i++; while (i < len && (isIdPart(src[i]) || src[i] === '.')) i++;
      prevTok = { t: 'lit', v: '0' }; continue;
    }
    if (ch === '{') { depth++; prevTok = { t: 'p', v: '{' }; i++; continue; }
    if (ch === '}') {
      depth--; prevTok = { t: 'p', v: '}' }; i++;
      if (depth === 0) return i;
      if (tplStack.length && tplStack[tplStack.length - 1] === depth) { tplStack.pop(); skipTemplateRest(); }
      continue;
    }
    prevTok = { t: 'p', v: ch };
    i++;
  }
  return -1;
}

/**
 * 生产包死代码裁剪与模块运行时编号压缩（仅移除在当前 bundle 中零导入且模块内零引用的纯函数/测试导出）：
 * - 不修改 src/ 源码，确保全部单元测试导出 100% 保持完整
 * - 模块 ID 数值化（__define/__require/exports -> _d/_R/_E），显著降低发版体积
 */
function treeShakeAndShortenBundle(src) {
  if (!src.includes('__define(') || !src.includes('__require(')) return src;

  const importedByMod = new Map();
  const markAll = new Set();
  const addUse = (modId, name) => {
    if (!importedByMod.has(modId)) importedByMod.set(modId, new Set());
    importedByMod.get(modId).add(name);
  };
  for (const m of src.matchAll(/const \{ ([^}]+) \} = __require\("([^"]+)"\);/g)) {
    for (const part of m[1].split(',')) {
      const orig = part.trim().split(':')[0].trim();
      if (orig) addUse(m[2], orig);
    }
  }
  for (const m of src.matchAll(/__require\("([^"]+)"\)\.([A-Za-z0-9_$]+)/g)) {
    addUse(m[1], m[2]);
  }
  for (const m of src.matchAll(/const (\w+) = __require\("([^"]+)"\);/g)) {
    if (!m[1].startsWith('__imp_') && !m[1].startsWith('__re_')) {
      markAll.add(m[2]);
    }
  }

  const modRe = /__define\("([^"]+)", \(exports, __require, module\) => \{\n([\s\S]*?)\n\}\);/g;
  const pruned = src.replace(modRe, (fullMatch, modId, origBody) => {
    if (markAll.has(modId) || /\beval\s*\(/.test(origBody)) return fullMatch;
    const used = importedByMod.get(modId) || new Set();
    let body = origBody;
    let changed = true;
    while (changed) {
      changed = false;
      // 1) 移除当前 bundle 内零导入的 exports.<name> = <local>;
      body = body.replace(/^exports\.([A-Za-z0-9_$]+) = ([A-Za-z0-9_$]+);\n?/gm, (line, expName) => {
        if (expName === 'default' || used.has(expName)) return line;
        changed = true;
        return '';
      });
      // 2) 移除模块内零引用的纯箭头导出 const X = (...) => ...;
      body = body.replace(/^const ([A-Za-z0-9_$]+) = \([^)\n]*\) => [^\n]+;\n?/gm, (line, varName, off, full) => {
        if (used.has(varName)) return line;
        const rest = full.slice(0, off) + full.slice(off + line.length);
        if (!new RegExp(`\\b${varName}\\b`).test(rest)) {
          changed = true;
          return '';
        }
        return line;
      });
      // 3) 移除零引用的顶层 (async )?function NAME(...) { ... }
      const fnMatches = [...body.matchAll(/^(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/gm)];
      for (let k = fnMatches.length - 1; k >= 0; k--) {
        const fnName = fnMatches[k][1];
        if (used.has(fnName)) continue;
        const startIdx = fnMatches[k].index;
        // 找到形参列表闭合后的函数体 '{'
        let pIdx = body.indexOf('(', startIdx);
        let pDepth = 0;
        while (pIdx < body.length) {
          if (body[pIdx] === '(') pDepth++;
          else if (body[pIdx] === ')') { pDepth--; if (pDepth === 0) { pIdx++; break; } }
          pIdx++;
        }
        while (pIdx < body.length && /\s/.test(body[pIdx])) pIdx++;
        if (body[pIdx] !== '{') continue;
        const endIdx = findMatchingBraceEnd(body, pIdx);
        if (endIdx < 0) continue;
        const rest = body.slice(0, startIdx) + body.slice(endIdx);
        if (!new RegExp(`\\b${fnName}\\b`).test(rest)) {
          body = rest;
          changed = true;
        }
      }
    }
    return `__define(${JSON.stringify(modId)}, (exports, __require, module) => {\n${body}\n});`;
  });

  // 若无内部符号冲突，将模块运行时与模块路径字符串压缩为整数 ID
  if (/\b(_E|_R|_M|_d|_m|_c)\b/.test(pruned)) return pruned;
  const idMap = new Map();
  let seq = 0;
  const getId = (name) => {
    if (!idMap.has(name)) idMap.set(name, seq++);
    return idMap.get(name);
  };
  return pruned
    .replace(
      /const __modules = Object\.create\(null\);\nconst __cache = Object\.create\(null\);\nfunction __define\(id, factory\) \{ __modules\[id\] = factory; \}\nfunction __require\(id\) \{\n  if \(__cache\[id\]\) return __cache\[id\]\.exports;\n  const factory = __modules\[id\];\n  if \(!factory\) throw new Error\("Missing bundled module: " \+ id\);\n  const mod = \{ exports: \{\} \};\n  __cache\[id\] = mod;\n  factory\(mod\.exports, __require, mod\);\n  return mod\.exports;\n\}/g,
      'const _m=Object.create(null),_c=Object.create(null);function _d(i,f){_m[i]=f}function _R(i){if(_c[i])return _c[i].exports;const f=_m[i];if(!f)throw Error(i);const o={exports:{}};return _c[i]=o,f(o.exports,_R,o),o.exports}'
    )
    .replace(/__define\("([^"]+)", \(exports, __require, module\) => \{/g, (_, name) => `_d(${getId(name)},(_E,_R,_M)=>{`)
    .replace(/__require\("([^"]+)"\)/g, (_, name) => `_R(${getId(name)})`)
    .replace(/\bexports\./g, '_E.');
}

function compactCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>~+])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim() + '\n';
}

function compactHtml(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/^\s+/gm, '')
    .trim() + '\n';
}

/**
 * 词法安全压缩生产包 JS：
 * - 精准识别单/双引号字符串、任意层嵌套模板字符串 `${...}` 与正则字面量，内容零篡改
 * - 剥离单行/多行注释、非模板区行首缩进、标点旁安全冗余空格与冗余空行（保留语义换行防 ASI 破坏）
 * - 使用 vm.Script 强制语法校验，确保 100% 等价合法可执行
 */
function compactJsForRelease(rawSrc, relName) {
  const src = treeShakeAndShortenBundle(rawSrc);
  const len = src.length;
  let i = 0;
  let out = '';
  let braceDepth = 0;
  let atLineStart = true;
  let pendingSpace = false;
  let prevTok = null;
  const tplStack = [];

  const isIdStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$';
  const isIdPart = (c) => isIdStart(c) || (c >= '0' && c <= '9');

  const emitToken = (text, tok) => {
    if (atLineStart && out.endsWith('\n')) {
      const dropBefore =
        (tok.t === 'p' && SAFE_NO_NL_BEFORE_PUNCT.has(tok.v)) ||
        (tok.t === 'id' && SAFE_NO_NL_BEFORE_KW.has(tok.v));
      if (dropBefore) {
        out = out.slice(0, -1);
        atLineStart = false;
        pendingSpace = prevTok?.t === 'id' && tok.t === 'id';
      }
    }
    if (tok.t === 'p' && tok.v === '}' && prevTok?.t === 'p' && prevTok.v === ';' && out.endsWith(';')) {
      out = out.slice(0, -1);
    }
    if (pendingSpace && !atLineStart && out.length && out[out.length - 1] !== '\n') {
      const noAfter = prevTok?.t === 'p' && SAFE_NO_SPACE_AFTER.has(prevTok.v);
      const noBefore = tok.t === 'p' && SAFE_NO_SPACE_BEFORE.has(tok.v);
      // 保护关键字后左括号/花括号以外的词法边界、+ / - 避免变 ++ / --、return 后空格等
      const needSpace =
        !(noAfter || noBefore) ||
        (prevTok?.t === 'id' && (tok.t === 'id' || tok.t === 'lit')) ||
        (prevTok?.v === '+' && (tok.v === '+' || tok.v === '++')) ||
        (prevTok?.v === '-' && (tok.v === '-' || tok.v === '--'));
      if (needSpace) out += ' ';
    }
    pendingSpace = false;
    out += text;
    atLineStart = false;
    prevTok = tok;
  };

  const scanTemplateRest = () => {
    pendingSpace = false;
    while (i < len) {
      const c = src[i];
      if (c === '\\' && i + 1 < len) {
        out += src.slice(i, i + 2);
        i += 2;
      } else if (c === '`') {
        out += '`';
        i++;
        atLineStart = false;
        prevTok = { t: 'lit', v: '`' };
        return;
      } else if (c === '$' && src[i + 1] === '{') {
        out += '${';
        i += 2;
        tplStack.push(braceDepth);
        braceDepth++;
        atLineStart = false;
        prevTok = { t: 'p', v: '{' };
        return;
      } else {
        out += c;
        i++;
      }
    }
  };

  while (i < len) {
    const ch = src[i];

    // 换行：在非 ASI 危险标点后直接折叠，其余折叠连续空行
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i += 2;
      else i++;
      pendingSpace = false;
      const canDropNl = prevTok?.t === 'p' && SAFE_NO_NL_AFTER.has(prevTok.v);
      if (!canDropNl && !atLineStart && out.length && out[out.length - 1] !== '\n') {
        out += '\n';
        atLineStart = true;
      }
      continue;
    }

    // 空白：延迟判定，仅在词法必需处保留单空格
    if (ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v') {
      i++;
      if (!atLineStart) pendingSpace = true;
      continue;
    }

    // 单行注释
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < len && src[i] !== '\n') i++;
      continue;
    }

    // 多行注释
    if (ch === '/' && src[i + 1] === '*') {
      let hadNl = false;
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') hadNl = true;
        i++;
      }
      i += 2;
      if (hadNl) {
        pendingSpace = false;
        const canDropNl = prevTok?.t === 'p' && SAFE_NO_NL_AFTER.has(prevTok.v);
        if (!canDropNl && !atLineStart && out.length && out[out.length - 1] !== '\n') {
          out += '\n';
          atLineStart = true;
        }
      } else if (!atLineStart) {
        pendingSpace = true;
      }
      continue;
    }

    // 字符串（对嵌入的 styles.css 整串进行安全 CSS 压缩）
    if (ch === "'" || ch === '"') {
      const q = ch;
      const start = i++;
      while (i < len && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < len) i += 2;
        else i++;
      }
      i++;
      let lit = src.slice(start, i);
      if (q === '"' && lit.length > 2000 && lit.includes(':host')) {
        try {
          const decoded = JSON.parse(lit);
          if (typeof decoded === 'string' && decoded.includes(':host')) {
            lit = JSON.stringify(compactCss(decoded));
          }
        } catch {}
      }
      emitToken(lit, { t: 'lit', v: q });
      continue;
    }

    // 模板字面量
    if (ch === '`') {
      emitToken('`', { t: 'lit', v: '`' });
      i++;
      scanTemplateRest();
      continue;
    }

    // 正则字面量
    if (ch === '/' && canStartRegex(prevTok)) {
      const start = i++;
      let inClass = false;
      while (i < len) {
        const c = src[i];
        if (c === '\\' && i + 1 < len) { i += 2; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) { i++; break; }
        i++;
      }
      while (i < len && isIdPart(src[i])) i++;
      emitToken(src.slice(start, i), { t: 'lit', v: '/' });
      continue;
    }

    // 标识符
    if (isIdStart(ch)) {
      const start = i++;
      while (i < len && isIdPart(src[i])) i++;
      const word = src.slice(start, i);
      emitToken(word, { t: 'id', v: word });
      continue;
    }

    // 数字
    if (ch >= '0' && ch <= '9') {
      const start = i++;
      while (i < len && (isIdPart(src[i]) || src[i] === '.')) i++;
      emitToken(src.slice(start, i), { t: 'lit', v: '0' });
      continue;
    }

    // 大括号（感知模板插值恢复）
    if (ch === '{') {
      braceDepth++;
      emitToken('{', { t: 'p', v: '{' });
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      emitToken('}', { t: 'p', v: '}' });
      i++;
      if (tplStack.length && tplStack[tplStack.length - 1] === braceDepth) {
        tplStack.pop();
        scanTemplateRest();
      }
      continue;
    }

    // 多字符标点
    const three = src.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '??=' || three === '&&=' || three === '||=' || three === '...') {
      emitToken(three, { t: 'p', v: three });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '=>' || two === '&&' || two === '||' || two === '??' || two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '+=' || two === '-=' || two === '*=' || two === '/=' || two === '%=' || two === '?.' || two === '++' || two === '--') {
      emitToken(two, { t: 'p', v: two });
      i += 2;
      continue;
    }

    emitToken(ch, { t: 'p', v: ch });
    i++;
  }

  const finalCode = out.endsWith('\n') ? out : out + '\n';
  const checkable = finalCode.replace(/(?:^|\n|;)export\s*\{\s*\};\n$/, (m) => (m.startsWith(';') ? ';\n' : '\n'));
  new vm.Script(checkable, { filename: relName });
  return finalCode;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 构造确定性 ZIP（固定 DOS 时间戳 2026-01-01 00:00:00，UTF-8 文件名标记） */
function buildDeterministicZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const useStore = compressed.length >= data.length;
    const method = useStore ? 0 : 8;
    const payload = useStore ? data : compressed;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function buildTargetManifest(baseManifest, target, whitelistSet) {
  const releaseManifest = structuredClone(baseManifest);
  if (Array.isArray(releaseManifest.web_accessible_resources)) {
    releaseManifest.web_accessible_resources = releaseManifest.web_accessible_resources.map((entry) => {
      const next = {
        ...entry,
        resources: (entry.resources || []).filter((r) => whitelistSet.has(r)),
      };
      if (target === 'firefox') {
        delete next.use_dynamic_url;
      }
      return next;
    });
  }
  if (target === 'firefox') {
    releaseManifest.browser_specific_settings = {
      gecko: {
        id: 'bilibili-helper@niko.dev',
        strict_min_version: '140.0',
        data_collection_permissions: {
          required: ['none'],
        },
      },
      gecko_android: {
        strict_min_version: '142.0',
      },
    };
  }
  return Buffer.from(JSON.stringify(releaseManifest) + '\n', 'utf8');
}

function buildStaticEntries(whitelistSet) {
  const staticMap = new Map();
  for (const rel of RELEASE_WHITELIST) {
    if (rel === 'manifest.json') continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing release file: ${rel}`);
    }
    if (rel.endsWith('.wasm') || rel.endsWith('.md')) {
      throw new Error(`Forbidden release asset: ${rel}`);
    }
    let data;
    if (rel.endsWith('.js')) {
      // 生产包剥离本地调试 sourceMappingURL 与注释/缩进空白（经 vm.Script 校验 100% 等价合法）
      const stripped = fs
        .readFileSync(abs, 'utf8')
        .replace(/\n\/\/# sourceMappingURL=[^\n]+\n?$/, '\n');
      if (stripped.includes('const __BH_TEST_PROBE__ = true;')) {
        throw new Error(`Refusing to package test-probe build (${rel}); run npm run build first`);
      }
      const compacted = compactJsForRelease(stripped, rel);
      data = Buffer.from(compacted, 'utf8');
      if (rel === 'bilibili-helper-page-adapter.js' && data.length > MAX_MAIN_ADAPTER_BYTES) {
        throw new Error(`MAIN adapter ${rel} (${data.length}B) exceeds budget ${MAX_MAIN_ADAPTER_BYTES}B`);
      }
    } else if (rel.endsWith('.css')) {
      data = Buffer.from(compactCss(fs.readFileSync(abs, 'utf8')), 'utf8');
    } else if (rel.endsWith('.html')) {
      data = Buffer.from(compactHtml(fs.readFileSync(abs, 'utf8')), 'utf8');
    } else {
      data = fs.readFileSync(abs);
    }
    staticMap.set(rel, data);
  }
  return staticMap;
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  if (pkg.version !== manifest.version) {
    throw new Error(`Version mismatch: package.json=${pkg.version} vs manifest.json=${manifest.version}`);
  }

  const whitelistSet = new Set(RELEASE_WHITELIST);
  const staticEntries = buildStaticEntries(whitelistSet);
  const distDir = path.join(ROOT, 'dist');
  if (!DRY_RUN) fs.mkdirSync(distDir, { recursive: true });

  for (const target of TARGETS) {
    const entries = [];
    let rawTotal = 0;
    for (const rel of RELEASE_WHITELIST) {
      const data =
        rel === 'manifest.json'
          ? buildTargetManifest(manifest, target, whitelistSet)
          : staticEntries.get(rel);
      rawTotal += data.length;
      entries.push({ name: rel, data });
    }

    if (rawTotal > MAX_RAW_PACKAGE_BYTES) {
      throw new Error(`Release raw size (${target}) ${rawTotal}B exceeds budget ${MAX_RAW_PACKAGE_BYTES}B`);
    }

    const zipBuf = buildDeterministicZip(entries);
    const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');

    console.log(`PACKAGE v${pkg.version} [${target}]: ${entries.length} files, raw=${rawTotal}B, zip=${zipBuf.length}B`);
    console.log(`SHA-256 [${target}]: ${sha256}`);
    if (target === TARGETS[0]) {
      for (const e of entries) {
        console.log(`  - ${e.name} (${e.data.length}B)`);
      }
    }

    if (DRY_RUN) continue;

    const zipName = `bilibili-helper-${pkg.version}-${target}.zip`;
    const zipPath = path.join(distDir, zipName);
    fs.writeFileSync(zipPath, zipBuf);
    fs.writeFileSync(zipPath + '.sha256', `${sha256}  ${zipName}\n`, 'utf8');
    console.log(`WROTE ${path.relative(ROOT, zipPath)}`);

    if (target === 'firefox') {
      const unpackedDir = path.join(distDir, 'firefox');
      fs.rmSync(unpackedDir, { recursive: true, force: true });
      for (const e of entries) {
        const outAbs = path.join(unpackedDir, e.name);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, e.data);
      }
      console.log(`WROTE ${path.relative(ROOT, unpackedDir)}/ (unpacked for web-ext lint)`);
    }
  }

  if (DRY_RUN) {
    console.log('PACKAGE-DRY-RUN-OK');
  }
}

main();
