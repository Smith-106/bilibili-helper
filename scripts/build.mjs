#!/usr/bin/env node
// scripts/build.mjs — 零依赖确定性 AST/词法 ES Module 打包器
// 特性：
//   - 真词法扫描器（准确跳过注释、字符串、嵌套模板字符串与正则字面量）+ 顶层 ESM 语句 AST 解析
//   - 3 色 DFS 循环依赖强检测（存在环路立即阻断构建）
//   - 跨模块具名导入/导出静态符号校验
//   - 单一版本真源 __APP_VERSION__ 注入（来自 package.json）
//   - 自动生成标准 Source Map v3 (.js.map)
// 产物：
//   - src/entries/content-script.js     -> bilibili-helper-content-script.js (+ .map)
//   - src/entries/page-state-adapter.js -> bilibili-helper-page-adapter.js (+ .map, 严格 <= 3.5 KB)
//   - src/popup/popup.js                -> popup.js (+ .map)
//   - src/popup/popup.html              -> popup.html
//   - src/popup/popup.css               -> popup.css

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');

const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeVlq(value) {
  let vlq = value < 0 ? ((-value) << 1) + 1 : value << 1;
  let out = '';
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    out += VLQ_CHARS[digit];
  } while (vlq > 0);
  return out;
}

function toModuleId(absPath) {
  return path.relative(SRC_DIR, absPath).split(path.sep).join('/');
}

function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) {
    throw new Error(`Unsupported bare specifier "${spec}" in ${toModuleId(fromFile)}`);
  }
  const base = path.resolve(path.dirname(fromFile), spec);
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
  if (fs.existsSync(base + '.js')) return base + '.js';
  throw new Error(`Cannot resolve import "${spec}" from ${toModuleId(fromFile)}`);
}

// ============================================================================
// 真词法扫描器（处理注释、引号字符串、嵌套模板字符串 ${...}、正则字面量与大括号深度）
// ============================================================================

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'void',
  'delete',
  'in',
  'instanceof',
  'of',
  'new',
  'yield',
  'await',
  'else',
  'do',
]);

const REGEX_PRECEDING_PUNCTS = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '?',
  '=',
  '!',
  '&',
  '|',
  '^',
  '~',
  '+',
  '-',
  '*',
  '/',
  '%',
  '<',
  '>',
  '=>',
  '&&',
  '||',
  '??',
  '==',
  '!=',
  '===',
  '!==',
  '<=',
  '>=',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '??=',
  '&&=',
  '||=',
]);

function canPrecedeRegex(prevTok) {
  if (!prevTok) return true;
  if (prevTok.type === 'ident') return REGEX_PRECEDING_KEYWORDS.has(prevTok.value);
  if (prevTok.type === 'punct') return REGEX_PRECEDING_PUNCTS.has(prevTok.value);
  return false;
}

function tokenizeJs(src) {
  const tokens = [];
  const len = src.length;
  let i = 0;
  let braceDepth = 0;
  const templateBraceStack = [];

  const isIdentStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$';
  const isIdentPart = (c) => isIdentStart(c) || (c >= '0' && c <= '9');

  while (i < len) {
    const ch = src[i];

    // 空白符
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      i++;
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
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    // 字符串字面量
    if (ch === "'" || ch === '"') {
      const start = i;
      const quote = ch;
      i++;
      let val = '';
      while (i < len && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < len) {
          val += src[i + 1];
          i += 2;
        } else {
          val += src[i++];
        }
      }
      i++;
      tokens.push({ type: 'string', value: val, raw: src.slice(start, i), start, end: i, depth: braceDepth });
      continue;
    }

    // 模板字面量（支持任意层数 ${...} 嵌套）
    if (ch === '`') {
      const start = i;
      i++;
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) {
          i += 2;
        } else if (src[i] === '$' && src[i + 1] === '{') {
          i += 2;
          braceDepth++;
          templateBraceStack.push(braceDepth);
          tokens.push({ type: 'template', value: src.slice(start, i), start, end: i, depth: braceDepth - 1 });
          break;
        } else if (src[i] === '`') {
          i++;
          tokens.push({ type: 'template', value: src.slice(start, i), start, end: i, depth: braceDepth });
          break;
        } else {
          i++;
        }
      }
      continue;
    }

    // 从模板 ${...} 闭合恢复扫描模板剩余部分
    if (ch === '}' && templateBraceStack.length > 0 && templateBraceStack[templateBraceStack.length - 1] === braceDepth) {
      const start = i;
      templateBraceStack.pop();
      braceDepth--;
      i++;
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) {
          i += 2;
        } else if (src[i] === '$' && src[i + 1] === '{') {
          i += 2;
          braceDepth++;
          templateBraceStack.push(braceDepth);
          tokens.push({ type: 'template', value: src.slice(start, i), start, end: i, depth: braceDepth - 1 });
          break;
        } else if (src[i] === '`') {
          i++;
          tokens.push({ type: 'template', value: src.slice(start, i), start, end: i, depth: braceDepth });
          break;
        } else {
          i++;
        }
      }
      continue;
    }

    // 正则字面量
    if (ch === '/' && canPrecedeRegex(tokens[tokens.length - 1])) {
      const start = i;
      i++;
      let inClass = false;
      while (i < len) {
        if (src[i] === '\\' && i + 1 < len) {
          i += 2;
        } else if (src[i] === '[') {
          inClass = true;
          i++;
        } else if (src[i] === ']') {
          inClass = false;
          i++;
        } else if (src[i] === '/' && !inClass) {
          i++;
          while (i < len && /[a-z]/i.test(src[i])) i++;
          break;
        } else if (src[i] === '\n') {
          break;
        } else {
          i++;
        }
      }
      tokens.push({ type: 'regex', value: src.slice(start, i), start, end: i, depth: braceDepth });
      continue;
    }

    // 标识符 / 关键字
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(src[i])) i++;
      tokens.push({ type: 'ident', value: src.slice(start, i), start, end: i, depth: braceDepth });
      continue;
    }

    // 数字
    if (ch >= '0' && ch <= '9') {
      const start = i;
      i++;
      while (i < len && /[0-9a-zA-Z_.]/.test(src[i])) i++;
      tokens.push({ type: 'number', value: src.slice(start, i), start, end: i, depth: braceDepth });
      continue;
    }

    // 大括号深度
    if (ch === '{') {
      tokens.push({ type: 'punct', value: '{', start: i, end: i + 1, depth: braceDepth });
      braceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      tokens.push({ type: 'punct', value: '}', start: i, end: i + 1, depth: braceDepth });
      i++;
      continue;
    }

    // 多字符标点
    const three = src.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '...' || three === '??=' || three === '&&=' || three === '||=') {
      tokens.push({ type: 'punct', value: three, start: i, end: i + 3, depth: braceDepth });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['=>', '&&', '||', '??', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '?.'].includes(two)) {
      tokens.push({ type: 'punct', value: two, start: i, end: i + 2, depth: braceDepth });
      i += 2;
      continue;
    }

    tokens.push({ type: 'punct', value: ch, start: i, end: i + 1, depth: braceDepth });
    i++;
  }

  return tokens;
}

/** 保持输出行数与原模块行号对齐的文本替换辅助函数 */
function padNewlines(replacement, origSlice) {
  const origLines = (origSlice.match(/\n/g) || []).length;
  const replLines = (replacement.match(/\n/g) || []).length;
  if (replLines >= origLines) return replacement;
  return replacement + '\n'.repeat(origLines - replLines);
}

/**
 * 基于词法 Token 流的顶层 ESM AST 解析与转换。
 * 返回：{ body, exportedNames, importedChecks, deps, rawLineCount }
 */
function transformModuleAst(absPath, appVersion) {
  const id = toModuleId(absPath);
  let raw = fs.readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');

  if (absPath.endsWith('.css')) {
    const cssWithVersion = raw.replace(/__APP_VERSION__/g, appVersion);
    return {
      body: `exports.default = ${JSON.stringify(cssWithVersion)};\n`,
      exportedNames: new Set(['default']),
      importedChecks: [],
      deps: [],
      rawLineCount: 1,
      isCss: true,
    };
  }

  const tokens = tokenizeJs(raw);
  const edits = [];
  const deps = [];
  const importedChecks = [];
  const namedExports = [];
  let hasDefaultExport = false;
  let reqIdx = 0;

  const isStmtBoundary = (idx) => {
    if (idx === 0) return true;
    const prev = tokens[idx - 1];
    if (prev.type === 'punct' && (prev.value === ';' || prev.value === '}')) return true;
    // 检查前一个 token 与当前 token 之间是否存在换行符（ASI 边界）
    return raw.slice(prev.end, tokens[idx].start).includes('\n');
  };

  const parseSpecList = (startIdx) => {
    // startIdx 指向 '{'
    const items = [];
    let j = startIdx + 1;
    while (j < tokens.length && !(tokens[j].type === 'punct' && tokens[j].value === '}')) {
      if (tokens[j].type === 'punct' && tokens[j].value === ',') {
        j++;
        continue;
      }
      if (tokens[j].type !== 'ident') {
        throw new Error(`Unexpected token "${tokens[j].value}" in import/export list in ${id}`);
      }
      const orig = tokens[j].value;
      j++;
      let alias = orig;
      if (tokens[j]?.type === 'ident' && tokens[j].value === 'as') {
        j++;
        if (tokens[j]?.type !== 'ident') throw new Error(`Expected alias after "as" in ${id}`);
        alias = tokens[j].value;
        j++;
      }
      items.push({ orig, alias });
    }
    if (j >= tokens.length || tokens[j].value !== '}') {
      throw new Error(`Unclosed brace in import/export list in ${id}`);
    }
    return { items, closeIdx: j };
  };

  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (tok.depth !== 0 || tok.type !== 'ident' || !isStmtBoundary(idx)) {
      idx++;
      continue;
    }

    // ---- IMPORT DECLARATION ----
    if (tok.value === 'import') {
      const next = tokens[idx + 1];
      // 跳过动态 import(...) 与 import.meta
      if (next?.type === 'punct' && (next.value === '(' || next.value === '.')) {
        idx++;
        continue;
      }

      const stmtStart = tok.start;
      let j = idx + 1;
      let defName = null;
      let nsName = null;
      let namedList = null;

      if (tokens[j]?.type === 'string') {
        // import './spec'
        const spec = tokens[j].value;
        let stmtEnd = tokens[j].end;
        if (tokens[j + 1]?.type === 'punct' && tokens[j + 1].value === ';') {
          j++;
          stmtEnd = tokens[j].end;
        }
        const target = resolveImport(absPath, spec);
        deps.push(target);
        const replacement = `__require(${JSON.stringify(toModuleId(target))});`;
        edits.push({ start: stmtStart, end: stmtEnd, replacement });
        idx = j + 1;
        continue;
      }

      if (tokens[j]?.type === 'ident') {
        defName = tokens[j].value;
        j++;
        if (tokens[j]?.type === 'punct' && tokens[j].value === ',') j++;
      }

      if (tokens[j]?.type === 'punct' && tokens[j].value === '*') {
        j++;
        if (tokens[j]?.type !== 'ident' || tokens[j].value !== 'as') {
          throw new Error(`Expected "as" after "import *" in ${id}`);
        }
        j++;
        if (tokens[j]?.type !== 'ident') throw new Error(`Expected namespace identifier in ${id}`);
        nsName = tokens[j].value;
        j++;
      } else if (tokens[j]?.type === 'punct' && tokens[j].value === '{') {
        const parsed = parseSpecList(j);
        namedList = parsed.items;
        j = parsed.closeIdx + 1;
      }

      if (tokens[j]?.type !== 'ident' || tokens[j].value !== 'from') {
        throw new Error(`Expected "from" in import statement in ${id}`);
      }
      j++;
      if (tokens[j]?.type !== 'string') {
        throw new Error(`Expected module path string after "from" in ${id}`);
      }
      const spec = tokens[j].value;
      let stmtEnd = tokens[j].end;
      if (tokens[j + 1]?.type === 'punct' && tokens[j + 1].value === ';') {
        j++;
        stmtEnd = tokens[j].end;
      }

      const target = resolveImport(absPath, spec);
      deps.push(target);
      const depId = toModuleId(target);

      if (namedList) {
        importedChecks.push({
          from: id,
          to: depId,
          names: namedList.map((it) => it.orig),
        });
      }

      let replacement = '';
      if (nsName && !defName) {
        replacement = `const ${nsName} = __require(${JSON.stringify(depId)});`;
      } else if (defName && namedList) {
        const tmp = `__imp_${reqIdx++}`;
        const bindings = namedList.map((it) => (it.alias !== it.orig ? `${it.orig}: ${it.alias}` : it.orig)).join(', ');
        replacement = `const ${tmp} = __require(${JSON.stringify(depId)}); const ${defName} = ${tmp}.default; const { ${bindings} } = ${tmp};`;
      } else if (namedList) {
        const bindings = namedList.map((it) => (it.alias !== it.orig ? `${it.orig}: ${it.alias}` : it.orig)).join(', ');
        replacement = `const { ${bindings} } = __require(${JSON.stringify(depId)});`;
      } else if (defName) {
        replacement = `const ${defName} = __require(${JSON.stringify(depId)}).default;`;
      }

      edits.push({ start: stmtStart, end: stmtEnd, replacement });
      idx = j + 1;
      continue;
    }

    // ---- EXPORT DECLARATION ----
    if (tok.value === 'export') {
      const stmtStart = tok.start;
      const next = tokens[idx + 1];

      // export default ...
      if (next?.type === 'ident' && next.value === 'default') {
        hasDefaultExport = true;
        edits.push({ start: stmtStart, end: next.end, replacement: 'exports.default =' });
        idx += 2;
        continue;
      }

      // export async function name / export function name
      if (
        (next?.type === 'ident' && next.value === 'async' && tokens[idx + 2]?.value === 'function') ||
        (next?.type === 'ident' && next.value === 'function')
      ) {
        const fnIdx = next.value === 'async' ? idx + 2 : idx + 1;
        let nameIdx = fnIdx + 1;
        if (tokens[nameIdx]?.type === 'punct' && tokens[nameIdx].value === '*') nameIdx++;
        if (tokens[nameIdx]?.type !== 'ident') throw new Error(`Expected exported function name in ${id}`);
        const name = tokens[nameIdx].value;
        namedExports.push([name, name]);
        edits.push({ start: stmtStart, end: next.start, replacement: '' });
        idx = nameIdx + 1;
        continue;
      }

      // export class Name
      if (next?.type === 'ident' && next.value === 'class') {
        const nameTok = tokens[idx + 2];
        if (nameTok?.type !== 'ident') throw new Error(`Expected exported class name in ${id}`);
        namedExports.push([nameTok.value, nameTok.value]);
        edits.push({ start: stmtStart, end: next.start, replacement: '' });
        idx += 3;
        continue;
      }

      // export const|let|var name = ...
      if (next?.type === 'ident' && (next.value === 'const' || next.value === 'let' || next.value === 'var')) {
        const nameTok = tokens[idx + 2];
        if (nameTok?.type !== 'ident') throw new Error(`Expected exported variable name in ${id}`);
        namedExports.push([nameTok.value, nameTok.value]);
        edits.push({ start: stmtStart, end: next.start, replacement: '' });
        idx += 3;
        continue;
      }

      // export { a, b as c } [from './spec']
      if (next?.type === 'punct' && next.value === '{') {
        const parsed = parseSpecList(idx + 1);
        let j = parsed.closeIdx + 1;
        if (tokens[j]?.type === 'ident' && tokens[j].value === 'from') {
          j++;
          if (tokens[j]?.type !== 'string') throw new Error(`Expected path string after re-export "from" in ${id}`);
          const spec = tokens[j].value;
          let stmtEnd = tokens[j].end;
          if (tokens[j + 1]?.type === 'punct' && tokens[j + 1].value === ';') {
            j++;
            stmtEnd = tokens[j].end;
          }
          const target = resolveImport(absPath, spec);
          deps.push(target);
          const depId = toModuleId(target);
          importedChecks.push({ from: id, to: depId, names: parsed.items.map((it) => it.orig) });
          const tmp = `__re_${reqIdx++}`;
          const stmts = [`const ${tmp} = __require(${JSON.stringify(depId)});`];
          for (const it of parsed.items) {
            stmts.push(`exports.${it.alias} = ${tmp}.${it.orig};`);
            namedExports.push([it.alias, `${tmp}.${it.orig}`]);
          }
          edits.push({ start: stmtStart, end: stmtEnd, replacement: stmts.join(' ') });
          idx = j + 1;
          continue;
        }
        let stmtEnd = tokens[parsed.closeIdx].end;
        if (tokens[j]?.type === 'punct' && tokens[j].value === ';') {
          stmtEnd = tokens[j].end;
          j++;
        }
        for (const it of parsed.items) {
          namedExports.push([it.alias, it.orig]);
        }
        edits.push({ start: stmtStart, end: stmtEnd, replacement: '' });
        idx = j;
        continue;
      }

      throw new Error(`Unsupported top-level export syntax near "${next?.value || ''}" in ${id}`);
    }

    idx++;
  }

  // 从后向前应用 AST 编辑并严格保持行号一一对应（供 Source Map 精准定位）
  let code = raw;
  for (let k = edits.length - 1; k >= 0; k--) {
    const e = edits[k];
    const origSlice = code.slice(e.start, e.end);
    const aligned = padNewlines(e.replacement, origSlice);
    code = code.slice(0, e.start) + aligned + code.slice(e.end);
  }

  const exportLines = [];
  const seen = new Set();
  for (const [alias, local] of namedExports) {
    if (seen.has(alias)) continue;
    seen.add(alias);
    // re-export 语句已内联赋值，避免重复写 exports.X = __re_0.X
    if (!String(local).startsWith('__re_')) {
      exportLines.push(`exports.${alias} = ${local};`);
    }
  }

  const exportedNames = new Set(seen);
  if (hasDefaultExport) exportedNames.add('default');

  return {
    body: code + (exportLines.length ? '\n' + exportLines.join('\n') + '\n' : '\n'),
    exportedNames,
    importedChecks,
    deps,
    rawLineCount: raw.split('\n').length,
    isCss: false,
  };
}

/** 生成标准 V3 Source Map（将打包产物中每个模块体逐行精准映射回 src/... 源文件） */
function buildSourceMap(outRel, modulePlacements, totalLines) {
  const sources = [];
  const sourceIndexMap = new Map();
  const lineToOrigin = new Array(totalLines).fill(null);

  for (const mp of modulePlacements) {
    if (mp.isCss) continue;
    const relSrc = `src/${mp.id}`;
    let sIdx = sourceIndexMap.get(relSrc);
    if (sIdx == null) {
      sIdx = sources.length;
      sources.push(relSrc);
      sourceIndexMap.set(relSrc, sIdx);
    }
    for (let i = 0; i < mp.rawLineCount; i++) {
      const genLine = mp.bodyStartLine + i;
      if (genLine < totalLines) {
        lineToOrigin[genLine] = { sourceIdx: sIdx, origLine: i };
      }
    }
  }

  let prevSource = 0;
  let prevOrigLine = 0;
  const mappings = [];

  for (let l = 0; l < totalLines; l++) {
    const o = lineToOrigin[l];
    if (!o) {
      mappings.push('');
      continue;
    }
    const seg =
      encodeVlq(0) + // generated column 0
      encodeVlq(o.sourceIdx - prevSource) +
      encodeVlq(o.origLine - prevOrigLine) +
      encodeVlq(0); // original column 0
    prevSource = o.sourceIdx;
    prevOrigLine = o.origLine;
    mappings.push(seg);
  }

  return JSON.stringify(
    {
      version: 3,
      file: outRel,
      sources,
      names: [],
      mappings: mappings.join(';'),
    },
    null,
    2
  ) + '\n';
}

function bundleEntry(entryRel, outRel, { format = 'esm', banner = '', appVersion = '', testProbe = false } = {}) {
  const entryAbs = path.join(ROOT, entryRel);
  const visitState = new Map(); // 0=unvisited, 1=visiting, 2=visited
  const stack = [];
  const ordered = [];
  const exportMap = new Map();
  const importChecks = [];

  function walk(absPath) {
    const id = toModuleId(absPath);
    const state = visitState.get(absPath) || 0;
    if (state === 1) {
      const cycleStart = stack.indexOf(id);
      const cyclePath = [...stack.slice(cycleStart), id].join(' -> ');
      throw new Error(`Circular dependency detected: ${cyclePath}`);
    }
    if (state === 2) return;

    visitState.set(absPath, 1);
    stack.push(id);

    const res = transformModuleAst(absPath, appVersion);
    exportMap.set(id, res.exportedNames);
    importChecks.push(...res.importedChecks);

    for (const dep of res.deps) walk(dep);

    stack.pop();
    visitState.set(absPath, 2);
    ordered.push({ id, body: res.body, rawLineCount: res.rawLineCount, isCss: res.isCss });
  }

  walk(entryAbs);

  // 跨模块具名导入符号校验
  for (const chk of importChecks) {
    const available = exportMap.get(chk.to);
    if (!available) continue;
    for (const name of chk.names) {
      if (!available.has(name)) {
        throw new Error(`Missing export "${name}" in module "${chk.to}" (imported by "${chk.from}")`);
      }
    }
  }

  const entryId = toModuleId(entryAbs);
  const runtimeLines = [
    banner || `// Generated by scripts/build.mjs from ${entryRel} — DO NOT EDIT DIRECTLY.`,
    `const __APP_VERSION__ = ${JSON.stringify(appVersion)};`,
    `const __BH_TEST_PROBE__ = ${testProbe ? 'true' : 'false'};`,
    'const __modules = Object.create(null);',
    'const __cache = Object.create(null);',
    'function __define(id, factory) { __modules[id] = factory; }',
    'function __require(id) {',
    '  if (__cache[id]) return __cache[id].exports;',
    '  const factory = __modules[id];',
    '  if (!factory) throw new Error("Missing bundled module: " + id);',
    '  const mod = { exports: {} };',
    '  __cache[id] = mod;',
    '  factory(mod.exports, __require, mod);',
    '  return mod.exports;',
    '}',
    '',
  ];

  const lines = [];
  if (format === 'iife') {
    lines.push('(() => {', "'use strict';");
  }
  lines.push(...runtimeLines);

  const placements = [];
  for (const mod of ordered) {
    lines.push(`// --- module: ${mod.id} ---`);
    lines.push(`__define(${JSON.stringify(mod.id)}, (exports, __require, module) => {`);
    const bodyStartLine = lines.length;
    const bodyLines = mod.body.replace(/\n$/, '').split('\n');
    lines.push(...bodyLines);
    lines.push('});', '');
    placements.push({ id: mod.id, bodyStartLine, rawLineCount: mod.rawLineCount, isCss: mod.isCss });
  }

  lines.push(`__require(${JSON.stringify(entryId)});`);
  if (format === 'iife') {
    lines.push('})();');
  } else {
    lines.push('export {};');
  }
  lines.push(`//# sourceMappingURL=${path.basename(outRel)}.map`);

  const output = lines.join('\n') + '\n';
  const outAbs = path.join(ROOT, outRel);
  const mapAbs = outAbs + '.map';

  fs.writeFileSync(outAbs, output, 'utf8');
  const mapJson = buildSourceMap(path.basename(outRel), placements, lines.length);
  fs.writeFileSync(mapAbs, mapJson, 'utf8');

  execFileSync(process.execPath, ['--check', outAbs], { stdio: 'pipe' });
  console.log(`BUILT ${outRel} (${ordered.length} modules, ${Buffer.byteLength(output, 'utf8')} bytes, +map)`);
  return output;
}

function copyAsset(srcRel, outRel, appVersion) {
  const srcAbs = path.join(ROOT, srcRel);
  const outAbs = path.join(ROOT, outRel);
  const content = fs.readFileSync(srcAbs, 'utf8').replace(/__APP_VERSION__/g, appVersion);
  fs.writeFileSync(outAbs, content, 'utf8');
  console.log(`COPIED ${outRel} (${Buffer.byteLength(content, 'utf8')} bytes)`);
}

function buildStandaloneAdapter(entryRel, outRel, { banner = '', maxBytes = 3584 } = {}) {
  const entryAbs = path.join(ROOT, entryRel);
  const raw = fs.readFileSync(entryAbs, 'utf8').replace(/\r\n/g, '\n');
  const rawLines = raw.replace(/\n$/, '').split('\n');
  const lines = [banner, ...rawLines];
  const bodyNoMap = lines.join('\n') + '\n';
  const bodyBytes = Buffer.byteLength(bodyNoMap, 'utf8');
  if (bodyBytes > maxBytes) {
    throw new Error(`MAIN adapter ${outRel} size ${bodyBytes}B exceeds budget ${maxBytes}B`);
  }
  const output = bodyNoMap + `//# sourceMappingURL=${path.basename(outRel)}.map\n`;
  const outAbs = path.join(ROOT, outRel);
  const mapAbs = outAbs + '.map';
  fs.writeFileSync(outAbs, output, 'utf8');
  const placements = [{ id: toModuleId(entryAbs), bodyStartLine: 1, rawLineCount: rawLines.length, isCss: false }];
  const mapJson = buildSourceMap(path.basename(outRel), placements, lines.length + 1);
  fs.writeFileSync(mapAbs, mapJson, 'utf8');
  execFileSync(process.execPath, ['--check', outAbs], { stdio: 'pipe' });
  console.log(`BUILT ${outRel} (standalone MAIN adapter, ${bodyBytes} bytes <= ${maxBytes}B, +map)`);
  return output;
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const appVersion = String(pkg.version || '0.0.0');
  const testProbe = process.argv.includes('--test-probe') || process.env.BH_TEST_BUILD === '1';
  const banner = `// bilibili哔哩哔哩下载助手 v${appVersion} — Generated by scripts/build.mjs (source in src/)`;

  bundleEntry('src/entries/content-script.js', 'bilibili-helper-content-script.js', { format: 'iife', banner, appVersion, testProbe });
  buildStandaloneAdapter('src/entries/page-state-adapter.js', 'bilibili-helper-page-adapter.js', { banner, maxBytes: 3584 });
  bundleEntry('src/popup/popup.js', 'popup.js', { format: 'iife', banner, appVersion, testProbe });
  copyAsset('src/popup/popup.html', 'popup.html', appVersion);
  copyAsset('src/popup/popup.css', 'popup.css', appVersion);

  // Verify ESM / module parse semantics cleanly
  execFileSync(process.execPath, ['--experimental-vm-modules', path.join(ROOT, 'evidence/mod-parse-check.mjs')], {
    cwd: ROOT,
    stdio: 'pipe',
  });
  console.log(testProbe ? 'BUILD-OK (TEST-PROBE)' : 'BUILD-OK');
}

main();
