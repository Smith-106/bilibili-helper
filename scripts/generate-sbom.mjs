#!/usr/bin/env node
// scripts/generate-sbom.mjs — 零依赖 CycloneDX 1.5 SBOM 生成器
// 读取 package.json、package-lock.json（若存在）与 dist/*.zip 发布归档，
// 输出确定性 CycloneDX 1.5 JSON 清单至 dist/sbom.cdx.json。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_PATH = path.join(DIST_DIR, 'sbom.cdx.json');

/** 根据 SOURCE_DATE_EPOCH 生成确定性 ISO 8601 时间戳 */
function resolveTimestamp() {
  const raw = process.env.SOURCE_DATE_EPOCH;
  if (raw != null && /^\d+$/.test(String(raw).trim())) {
    const sec = Number(String(raw).trim());
    if (Number.isFinite(sec)) {
      return new Date(sec * 1000).toISOString();
    }
  }
  return new Date().toISOString();
}

/** 构造标准 Package URL (purl) */
function makeNpmPurl(name, version) {
  const encodedName = name.startsWith('@')
    ? `%40${name.slice(1).split('/').map(encodeURIComponent).join('/')}`
    : encodeURIComponent(name);
  const ver = version ? `@${encodeURIComponent(version)}` : '';
  return `pkg:npm/${encodedName}${ver}`;
}

/** 将 npm lockfile 的 SRI integrity (sha512-...) 转换为 CycloneDX 1.5 标准 hex hashes */
function parseSriToCdxHashes(integrity) {
  if (typeof integrity !== 'string' || !integrity.trim()) return [];
  const algMap = {
    sha512: 'SHA-512',
    sha384: 'SHA-384',
    sha256: 'SHA-256',
    sha1: 'SHA-1',
  };
  const hashes = [];
  for (const token of integrity.trim().split(/\s+/)) {
    const dash = token.indexOf('-');
    if (dash <= 0) continue;
    const alg = algMap[token.slice(0, dash).toLowerCase()];
    const b64 = token.slice(dash + 1);
    if (!alg || !b64) continue;
    try {
      const hex = Buffer.from(b64, 'base64').toString('hex');
      if (hex) hashes.push({ alg, content: hex });
    } catch {}
  }
  return hashes;
}

/** 根据 SPDX 许可证字段构造 CycloneDX 1.5 licenses 数组 */
function formatLicenses(licenseField) {
  if (!licenseField) return undefined;
  const raw = typeof licenseField === 'string'
    ? licenseField.trim()
    : (typeof licenseField?.type === 'string' ? licenseField.type.trim() : '');
  if (!raw) return undefined;
  if (/[\s()]|\b(?:OR|AND)\b/.test(raw)) {
    return [{ expression: raw }];
  }
  return [{ license: { id: raw } }];
}

/** 派生确定性 urn:uuid（RFC 4122 v4 位布局，内容确定则 UUID 完全确定） */
function makeDeterministicUrnUuid(seed) {
  const bytes = Buffer.from(crypto.createHash('sha256').update(seed).digest().subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** 推断 dist/*.zip 对应的浏览器分发目标 */
function inferBrowserTarget(zipName) {
  const lower = zipName.toLowerCase();
  if (lower.includes('firefox') || lower.includes('gecko') || lower.includes('amo')) return 'firefox';
  if (lower.includes('edge')) return 'edge';
  if (lower.includes('chrome') || lower.includes('chromium')) return 'chrome';
  return 'default';
}

/** 从 package-lock.json（或回退 package.json）提取全部锁定开发依赖 */
function collectDevComponents(pkg, lock) {
  const directDevs = new Set(Object.keys(pkg.devDependencies || {}));
  const runtimeDeps = new Set(Object.keys(pkg.dependencies || {}));
  const dedup = new Map();

  if (lock && lock.packages && typeof lock.packages === 'object') {
    for (const [pkgPath, meta] of Object.entries(lock.packages)) {
      if (!pkgPath || !meta || typeof meta !== 'object') continue;
      const marker = 'node_modules/';
      const idx = pkgPath.lastIndexOf(marker);
      if (idx < 0 || meta.link === true) continue;
      const name = pkgPath.slice(idx + marker.length);
      const version = String(meta.version || '0.0.0');
      const isRuntime = runtimeDeps.has(name) && meta.dev !== true;
      if (isRuntime) continue;

      const key = `${name}@${version}`;
      const existing = dedup.get(key);
      if (existing && existing.hashes?.length) continue;

      const purl = makeNpmPurl(name, version);
      const hashes = parseSriToCdxHashes(meta.integrity);
      const licenses = formatLicenses(meta.license);
      const properties = [
        { name: 'dependency-type', value: 'devDependency' },
        { name: 'direct', value: directDevs.has(name) ? 'true' : 'false' },
      ];
      if (typeof meta.integrity === 'string' && meta.integrity.trim()) {
        properties.push({ name: 'npm:integrity', value: meta.integrity.trim() });
      }

      /** @type {Record<string, any>} */
      const component = {
        type: 'library',
        'bom-ref': purl,
        name,
        version,
        scope: 'excluded',
        purl,
        properties,
      };
      if (hashes.length > 0) component.hashes = hashes;
      if (licenses) component.licenses = licenses;
      if (typeof meta.resolved === 'string' && meta.resolved.trim()) {
        component.externalReferences = [{ type: 'distribution', url: meta.resolved.trim() }];
      }
      dedup.set(key, component);
    }
  } else {
    for (const [name, range] of Object.entries(pkg.devDependencies || {})) {
      const cleanVer = String(range || '0.0.0').replace(/^[\^~>=<\s]+/, '') || '0.0.0';
      const purl = makeNpmPurl(name, cleanVer);
      dedup.set(`${name}@${cleanVer}`, {
        type: 'library',
        'bom-ref': purl,
        name,
        version: cleanVer,
        scope: 'excluded',
        purl,
        properties: [
          { name: 'dependency-type', value: 'devDependency' },
          { name: 'direct', value: 'true' },
          { name: 'lockfile-present', value: 'false' },
        ],
      });
    }
  }

  return [...dedup.values()].sort((a, b) => {
    const nameCmp = a.name.localeCompare(b.name);
    return nameCmp !== 0 ? nameCmp : a.version.localeCompare(b.version);
  });
}

/** 扫描 dist/*.zip 计算 SHA-256 并生成发布产物组件清单 */
function collectReleaseArtifacts(pkgVersion) {
  if (!fs.existsSync(DIST_DIR)) return [];
  const zipNames = fs
    .readdirSync(DIST_DIR)
    .filter((name) => name.endsWith('.zip'))
    .sort((a, b) => a.localeCompare(b));

  return zipNames.map((fileName) => {
    const abs = path.join(DIST_DIR, fileName);
    const data = fs.readFileSync(abs);
    const sha256 = crypto.createHash('sha256').update(data).digest('hex');
    return {
      type: 'file',
      'bom-ref': `artifact:${fileName}`,
      name: fileName,
      version: pkgVersion,
      scope: 'required',
      hashes: [{ alg: 'SHA-256', content: sha256 }],
      properties: [
        { name: 'artifact-kind', value: 'browser-extension-archive' },
        { name: 'browser-target', value: inferBrowserTarget(fileName) },
        { name: 'size-bytes', value: String(data.byteLength) },
      ],
    };
  });
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lockPath = path.join(ROOT, 'package-lock.json');
  const lock = fs.existsSync(lockPath)
    ? JSON.parse(fs.readFileSync(lockPath, 'utf8'))
    : null;

  const runtimeDepCount = Object.keys(pkg.dependencies || {}).length;
  const devComponents = collectDevComponents(pkg, lock);
  const artifactComponents = collectReleaseArtifacts(pkg.version);
  const components = [...devComponents, ...artifactComponents];
  const timestamp = resolveTimestamp();
  const rootPurl = makeNpmPurl(pkg.name, pkg.version);

  const serialSeed = [
    rootPurl,
    timestamp,
    ...components.map((c) => `${c['bom-ref']}:${c.hashes?.[0]?.content || ''}`),
  ].join('|');

  const sbom = {
    $schema: 'http://cyclonedx.org/schema/bom-1.5.schema.json',
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: makeDeterministicUrnUuid(serialSeed),
    version: 1,
    metadata: {
      timestamp,
      tools: {
        components: [
          {
            type: 'application',
            'bom-ref': 'tool:scripts/generate-sbom.mjs',
            name: 'bilibili-helper-sbom-generator',
            version: pkg.version,
          },
        ],
      },
      component: {
        type: 'application',
        'bom-ref': rootPurl,
        name: pkg.name,
        version: pkg.version,
        description: pkg.description || '',
        purl: rootPurl,
        properties: [
          { name: 'runtime-dependencies', value: String(runtimeDepCount) },
          { name: 'dev-dependencies-locked', value: String(devComponents.length) },
          { name: 'release-artifacts', value: String(artifactComponents.length) },
          { name: 'manifest-version', value: '3' },
        ],
      },
    },
    components,
    dependencies: [
      {
        ref: rootPurl,
        dependsOn: [],
      },
    ],
  };

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(sbom, null, 2) + '\n', 'utf8');
  console.log(
    `SBOM-OK dist/sbom.cdx.json (runtime=${runtimeDepCount}, dev=${devComponents.length}, artifacts=${artifactComponents.length})`
  );
}

main();
