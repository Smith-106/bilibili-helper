// accept-selfcheck.mjs — v3.2.0 单命令全维度自验收门禁（零网络，确定性）
//   node evidence/accept-selfcheck.mjs  →  exit 0 全过 / exit 1 任一失败
// 覆盖：
//   1. scripts/hygiene-check.mjs（语法、ESM解析、禁止字面量、零持久化Cookie、Manifest安全、跨文件契约、版本同步与 Source Map）
//   2. evidence/acceptance.mjs（16/16 真实采集样本 + Spec S1–S5 静态核查）
//   3. evidence/sim-playurl-chain.mjs（12/12 真机 bv142-playurl.json 端到端 + v3.0.299 历史对照组）
//   4. evidence/sim-durl-panel-batch.mjs（10/10 durl 面板与批量记账/跨桶/取消回归 + v3.0.299 历史对照组）
//   5. tests/*.test.mjs（全套模块化单元测试、密钥脱敏 Fuzz、R3/Spec S1–S11 回归与 Shadow DOM E2E）

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;

function discoverTestFiles() {
  const dir = path.join(ROOT, 'tests');
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.test.mjs'))
    .sort()
    .map((f) => `tests/${f}`);
}

function runGate(name, args, expectToken) {
  try {
    const out = execFileSync(process.execPath, args, { cwd: ROOT, stdio: 'pipe' }).toString();
    const ok = !expectToken || out.includes(expectToken);
    console.log((ok ? 'SELF-OK   ' : 'SELF-FAIL ') + name);
    if (!ok) {
      console.error(out.slice(-600));
      failed++;
    }
  } catch (err) {
    console.log('SELF-FAIL ' + name);
    console.error(String(err.stdout || err.stderr || err.message || err).slice(-800));
    failed++;
  }
}

runGate('gate:hygiene-check', ['scripts/hygiene-check.mjs'], 'HYGIENE-ALL-PASS');
runGate('gate:acceptance-16', ['evidence/acceptance.mjs'], 'ALL-ACCEPTANCE-PASS');
runGate('gate:sim-playurl-chain', ['evidence/sim-playurl-chain.mjs'], 'ALL SIM CHECKS PASS');
runGate('gate:sim-durl-panel-batch', ['evidence/sim-durl-panel-batch.mjs'], 'ALL DURL CHECKS PASS');
runGate('gate:unit-and-e2e-suite', ['--import', './tests/helpers/css-loader.mjs', '--test', ...discoverTestFiles()], 'fail 0');

console.log(failed === 0 ? 'SELFCHECK-ALL-PASS' : `SELFCHECK-FAIL n=${failed}`);
process.exit(failed === 0 ? 0 : 1);
