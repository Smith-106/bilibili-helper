#!/usr/bin/env node
// scripts/run-tests.mjs — 跨平台（Node 20/22/24，Windows/Linux/macOS）单元测试运行器
// 避免 Windows cmd.exe 不展开 glob（Node 20）以及 Node 24 拒绝目录参数（ERR_UNSUPPORTED_DIR_IMPORT）的跨版本差异。

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TESTS_DIR = path.join(ROOT, 'tests');
const args = process.argv.slice(2);
const withCoverage = args.includes('--coverage');
const extraArgs = args.filter((a) => a !== '--coverage');

const files = fs
  .readdirSync(TESTS_DIR)
  .filter((f) => f.endsWith('.test.mjs'))
  .sort()
  .map((f) => path.join('tests', f));

if (files.length === 0) {
  console.error('No *.test.mjs files found under tests/');
  process.exit(1);
}

const nodeArgs = [
  '--import',
  './tests/helpers/css-loader.mjs',
  '--test',
  ...(withCoverage ? ['--experimental-test-coverage'] : []),
  ...extraArgs,
  ...files,
];

const res = spawnSync(process.execPath, nodeArgs, {
  cwd: ROOT,
  stdio: 'inherit',
});

process.exit(res.status ?? 1);
