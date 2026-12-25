#!/usr/bin/env node
// scripts/hygiene-check.mjs — 自动化静态卫生、安全与零信任 MV3 契约门禁
// 覆盖：语法/ESM解析、禁止字面量(S4/S5/安全)、零 innerHTML 汇点、零 data-internals、
//       MAIN 适配层 <= 3.5 KB、Closed Shadow DOM、Cookie 零持久化写入、Manifest 契约、版本同步与 Source Map。

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let failed = 0;
function check(name, cond, detail = '') {
  console.log((cond ? 'HYGIENE-OK   ' : 'HYGIENE-FAIL ') + name + (detail ? ' | ' + detail : ''));
  if (!cond) failed++;
}

const content = read('bilibili-helper-content-script.js');
const adapter = read('bilibili-helper-page-adapter.js');
const popupJs = read('popup.js');
const popupHtml = read('popup.html');
const worker = read('ffmpeg.worker.js');
const manifest = JSON.parse(read('manifest.json'));
const pkg = JSON.parse(read('package.json'));
const readme = read('README.md');
const changelog = read('CHANGELOG.md');

// 1. 语法与 ESM 解析
for (const file of ['bilibili-helper-content-script.js', 'bilibili-helper-page-adapter.js', 'popup.js', 'ffmpeg.worker.js']) {
  try {
    execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'pipe' });
    check(`syntax:${file}`, true);
  } catch (err) {
    check(`syntax:${file}`, false, String(err.message || err).slice(0, 120));
  }
}
try {
  execFileSync(process.execPath, ['--experimental-vm-modules', path.join(ROOT, 'evidence/mod-parse-check.mjs')], { stdio: 'pipe' });
  check('esm:mod-parse-check', true);
} catch (err) {
  check('esm:mod-parse-check', false, String(err.message || err).slice(0, 120));
}

// 2. Spec S4 / S5 / 安全禁止字面量
const bannedGlobal = [
  { name: 'zero-wbi-or-mixin', re: /wbi|mixin/gi, files: [content, adapter] },
  { name: 'zero-neg403', re: /-403/g, files: [content, adapter] },
  { name: 'zero-neg401', re: /-401/g, files: [content, adapter] },
  { name: 'zero-deny-literal', re: /访问权限不足/g, files: [content, adapter] },
  { name: 'zero-top-arc-fallback', re: /x\/space\/top\/arc/g, files: [content, adapter] },
  { name: 'zero-csser-top', re: /csser\.top/gi, files: [content, adapter, popupHtml, popupJs] },
  { name: 'zero-docs-qq', re: /docs\.qq\.com/gi, files: [content, adapter, popupHtml, popupJs] },
  { name: 'zero-unpkg-cdn', re: /unpkg\.com/gi, files: [content, adapter, popupJs, worker] },
  { name: 'zero-networkErrorHandler', re: /networkErrorHandler/g, files: [content, adapter] },
  { name: 'zero-nbsp-in-js', re: /&nbsp;/g, files: [content, adapter, popupJs] },
  { name: 'zero-wildcard-postMessage', re: /postMessage\([^)]*,\s*['"]\*['"]\s*\)/g, files: [content, adapter, popupJs] },
  { name: 'zero-chrome-storage-sync', re: /chrome\.storage\.sync/g, files: [content, adapter, popupJs] },
  { name: 'zero-innerHTML-sink', re: /(\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\()/g, files: [content, adapter, popupJs] },
  { name: 'zero-data-internals', re: /data-internals/g, files: [content, adapter, popupJs] },
];

for (const rule of bannedGlobal) {
  const hits = rule.files.reduce((sum, text) => sum + ((text.match(rule.re) || []).length), 0);
  check(`banned:${rule.name}`, hits === 0, `hits=${hits}`);
}

// 扫描 src/ 全部 JS 源码确保 0 innerHTML / outerHTML / insertAdjacentHTML 汇点
function walkSrc(dir, extRe = /\.(js|html|css)$/) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkSrc(full, extRe));
    else if (extRe.test(ent.name)) out.push(full);
  }
  return out;
}
const srcHtmlSinkHits = [];
const htmlSinkRe = /(\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\()/;
for (const abs of walkSrc(path.join(ROOT, 'src'), /\.js$/)) {
  const rel = path.relative(ROOT, abs);
  if (rel.endsWith('seed.js')) continue; // 遗留对照文件不参与打包
  if (htmlSinkRe.test(fs.readFileSync(abs, 'utf8'))) {
    srcHtmlSinkHits.push(rel);
  }
}
check('src:zero-innerHTML-sink', srcHtmlSinkHits.length === 0, srcHtmlSinkHits.join(', '));

// 3. Cookie 零持久化写入门禁（允许仅含 max-age=0 的历史旧 cookie 一次性清理）
const cookieWrites = (content + '\n' + adapter).match(/document\.cookie\s*=[^\n]+/g) || [];
const nonExpiringCookies = cookieWrites.filter((line) => !line.includes('max-age=0'));
check('cookie:zero-persistent-writes', nonExpiringCookies.length === 0, `total=${cookieWrites.length} nonExpiring=${nonExpiringCookies.length}`);

// 4. Manifest 安全与磁盘契约
check('manifest:mv3', manifest.manifest_version === 3);
check('manifest:https-only-cs', manifest.content_scripts.every((cs) => cs.matches.every((m) => m.startsWith('https://'))));
check('manifest:isolated-world-direct-cs', manifest.content_scripts.every((cs) => cs.js.includes('bilibili-helper-content-script.js') && !cs.world));
const war = manifest.web_accessible_resources || [];
check('manifest:https-only-war', war.every((w) => w.matches.every((m) => m.startsWith('https://'))));
check('manifest:war-use-dynamic-url', war.length > 0 && war.every((w) => w.use_dynamic_url === true));
const warResources = war.flatMap((w) => w.resources || []);
check('manifest:war-explicit-whitelist', warResources.length > 0 && warResources.every((r) => !r.includes('*')));
check('manifest:icons-multi-size', ['16', '32', '48', '128'].every((s) => manifest.icons?.[s] && manifest.icons[s] !== 'icon.png'));
check('manifest:no-update-url', !manifest.update_url);
check('manifest:csp-hardened', manifest.content_security_policy?.extension_pages?.includes("object-src 'none'") && !manifest.content_security_policy?.extension_pages?.includes('wasm-unsafe-eval'));

const requiredDiskFiles = new Set([
  manifest.action?.default_popup,
  ...Object.values(manifest.icons || {}),
  ...manifest.content_scripts.flatMap((c) => c.js || []),
  ...warResources,
].filter(Boolean));

for (const rel of requiredDiskFiles) {
  check(`disk:${rel}`, fs.existsSync(path.join(ROOT, rel)));
}

// 5. MV3 零信任隔离与跨文件契约
const adapterBody = adapter.replace(/\n\/\/# sourceMappingURL=[^\n]+\n?$/, '\n');
const adapterBytes = Buffer.byteLength(adapterBody, 'utf8');
check('contract:adapter-size-budget', adapterBytes <= 3584, `${adapterBytes}B <= 3584B`);
check('contract:port-init-channel', content.includes('bh-port-init-v1') && adapter.includes('bh-port-init-v1'));
check('contract:adapter-origin-check', adapter.includes('ev.source !== window || ev.origin !== location.origin'));
check('contract:shadow-dom-closed', content.includes("attachShadow({ mode: 'closed' })") && !content.includes("attachShadow({ mode: 'open' })"));
check('contract:prod-probe-disabled', content.includes('const __BH_TEST_PROBE__ = false;'));
check('contract:zero-1s-url-poll', !content.includes('setInterval(checkRouteChange'));
check('contract:zero-legacy-typo-id', !content.includes('bilibliHelperLogs'));

// 6. Popup 外链安全检查
const blankLinks = [...popupHtml.matchAll(/<a\b[^>]*target="_blank"[^>]*>/gi)].map((m) => m[0]);
const unsafeBlank = blankLinks.filter((tag) => !/rel="[^"]*noopener[^"]*noreferrer[^"]*"/i.test(tag) || /href="http:\/\//i.test(tag));
check('popup:safe-external-links', unsafeBlank.length === 0, `checked=${blankLinks.length}`);

// 7. 仓库卫生（无误提交的无关文件）
check('repo:no-foreign-accept-v3219', !fs.existsSync(path.join(ROOT, 'evidence/accept-v3219.mjs')));
check('repo:no-stray-systemdrive', !fs.existsSync(path.join(ROOT, '%SystemDrive%')));

// 8. 四处版本号同步 + 零硬编码源码版本号 + Source Map v3 完整性
const ver = pkg.version;
check('version:manifest-sync', manifest.version === ver, `pkg=${ver} manifest=${manifest.version}`);
check('version:readme-sync', readme.includes('`' + ver + '`'), `ver=${ver}`);
check('version:changelog-sync', changelog.includes(`## [${ver}]`), `ver=${ver}`);
check('version:popup-html-sync', popupHtml.includes(`v${ver}`) && !popupHtml.includes('__APP_VERSION__'));

const hardcodedVersionHits = [];
const semverRe = new RegExp(`(?:['"\`]|\\bv)(?:3\\.1\\.0|3\\.2\\.0|${ver.replace(/\./g, '\\.')})(?:['"\`]|\\b)`, 'g');
for (const abs of walkSrc(path.join(ROOT, 'src'))) {
  const txt = fs.readFileSync(abs, 'utf8');
  if (semverRe.test(txt)) {
    hardcodedVersionHits.push(path.relative(ROOT, abs));
  }
}
check('version:zero-hardcoded-in-src', hardcodedVersionHits.length === 0, hardcodedVersionHits.join(', '));

// 校验生成的外部 Source Map v3 完整合法
for (const bundle of ['bilibili-helper-content-script.js', 'bilibili-helper-page-adapter.js', 'popup.js']) {
  const mapPath = path.join(ROOT, bundle + '.map');
  let mapOk = false;
  if (fs.existsSync(mapPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
      mapOk = m.version === 3 && Array.isArray(m.sources) && m.sources.length > 0 && typeof m.mappings === 'string' && m.mappings.length > 0;
    } catch {}
  }
  check(`sourcemap:${bundle}.map`, mapOk);
}

console.log(failed === 0 ? 'HYGIENE-ALL-PASS' : `HYGIENE-FAILED count=${failed}`);
process.exit(failed === 0 ? 0 : 1);
