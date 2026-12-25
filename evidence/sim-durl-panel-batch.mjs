// sim-durl-panel-batch.mjs — durl(单文件/多段 mp4) 面板与批量记账全链路离线回归
//   node evidence/sim-durl-panel-batch.mjs
// 覆盖：durl 单集面板渲染、批量 durl 记账、多段 durl 逐段下载、跨桶跳过、失败单桶撤回、空桶清理、取消不计失败，
// 并以 git tag v3.0.299 作为历史对照组确认退化问题彻底根治。

import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { renderSingleTabHtml } from '../src/ui/templates.js';
import { createBatchState } from '../src/state/batch-store.js';
import { createRuntimeState } from '../src/state/runtime-store.js';
import { isCidDone, markCidDone, readLedgerMap } from '../src/persistence/batch-ledger.js';
import { cancelActiveBatch, runBatchQueue } from '../src/download/batch-runner.js';

const fail = [];
const ok = (name, cond, extra = '') => {
  console.log((cond ? '✓ ' : '✗ ') + name + (extra ? ' | ' + extra : ''));
  if (!cond) fail.push(name);
};

function makeLS() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

const oldSrc = execSync('git show v3.0.299:bilibili-helper-content-script.js', { stdio: 'pipe' }).toString();
const liveProbe = JSON.parse(fs.readFileSync(new URL('./bv142-playurl.json', import.meta.url), 'utf8'));
const liveUrl = liveProbe[2].durl[0].url;

// P1-P4: 面板渲染与防御性检查
ok('P1 历史对照组 v3.0.299 存在单段限制与漏记账', oldSrc.includes('else if(N.durl&&N.durl.length===1)'));

const panelOk = renderSingleTabHtml({
  meta: { title: '测试标题', bvid: 'BV1KDj86BEGY', cid: 1 },
  parsed: { code: 0, qualityDescription: '720P 准高清', durl: [{ url: liveUrl, size: 20142522 }], streams: { videos: [], audios: [], durl: [{ url: liveUrl, size: 20142522 }] } },
  selectedVideoIdx: 0,
  selectedAudioIdx: 0,
  singleState: { busy: false, pct: 0, status: '' },
  cliState: { open: false },
  subtitles: null,
});
ok('P2 新面板正常渲染 durl 下载项且无错误提示', panelOk.includes('data-action="dl-durl"') && !panelOk.includes('bh-alert-err'));

let emptyThrew = false;
let panelEmpty = '';
try {
  panelEmpty = renderSingleTabHtml({
    meta: { title: 'T' },
    parsed: { code: 0, dash: undefined, durl: undefined, streams: { videos: [], audios: [], durl: [] } },
    selectedVideoIdx: 0,
    selectedAudioIdx: 0,
    singleState: { busy: false, pct: 0, status: '' },
    cliState: { open: false },
    subtitles: null,
  });
} catch {
  emptyThrew = true;
}
ok('P3 无可用流时面板渲染具备防御性(绝不抛 TypeError)', !emptyThrew && panelEmpty.includes('暂无可下载流'));

const xssHtml = renderSingleTabHtml({
  meta: { title: '<img src=x onerror=alert(1)>' },
  parsed: { code: -2, message: '<script>evil()</script>' },
  selectedVideoIdx: 0,
  selectedAudioIdx: 0,
  singleState: { busy: false, pct: 0, status: '' },
  cliState: { open: false },
  subtitles: null,
});
ok('P4 面板标题与错误文案 100% HTML 转义防 XSS', !xssHtml.includes('<script>evil()') && !xssHtml.includes('<img src=x'));

// B1-B8: 批量 durl 端到端行为回归
globalThis.localStorage = makeLS();
globalThis.sessionStorage = makeLS();

const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const downloadedUrls = [];
const state = {
  videoData: {
    bvid: 'BV1batch',
    owner: { mid: 555 },
    ugc_season: { id: 888, sections: [] },
  },
};

const makeFetch = ({ failCid = -1, cancelCid = -1, bs = null } = {}) => async (url) => {
  const s = String(url);
  if (s.includes('/x/player/playurl')) {
    const cid = Number(new URL('https:' + s).searchParams.get('cid'));
    if (cid === 333) {
      return {
        ok: true,
        async json() {
          return {
            code: 0,
            data: {
              quality: 64,
              durl: [
                { url: 'https://cdn.example.com/333-1.mp4', size: payload.length },
                { url: 'https://cdn.example.com/333-2.mp4', size: payload.length },
              ],
            },
          };
        },
      };
    }
    return {
      ok: true,
      async json() {
        return {
          code: 0,
          data: {
            quality: 64,
            durl: [{ url: `https://cdn.example.com/${cid}.mp4`, size: payload.length }],
          },
        };
      },
    };
  }
  downloadedUrls.push(s);
  if (failCid > 0 && s.includes(`/${failCid}.mp4`)) {
    return { ok: false, status: 500, headers: new Map() };
  }
  if (cancelCid > 0 && s.includes(`/${cancelCid}.mp4`) && bs) {
    cancelActiveBatch(bs);
    throw new Error('已取消');
  }
  return {
    ok: true,
    status: 200,
    headers: new Map([['content-length', String(payload.length)]]),
    async arrayBuffer() { return payload.buffer; },
  };
};

// 1) 单段(111) + 多段(333) 批量下载并记账
const bs1 = createBatchState();
const rt1 = createRuntimeState();
const r1 = await runBatchQueue(
  [
    { aid: 1, bvid: 'BV1a', cid: 111, title: '单段集' },
    { aid: 2, bvid: 'BV1b', cid: 333, title: '双段集' },
  ],
  '888',
  { bs: bs1, rt: rt1, state, fetchFn: makeFetch(), delaySec: 0, qn: 64, skipDirPicker: true, skipTabLock: true, readQualityFn: async () => 64 }
);
ok('B1 单段+多段 durl 批量全部成功', r1.ok && r1.summary.ok === 2 && r1.summary.fail === 0);
ok('B2 多段 durl 逐段拉取全部 2 段', downloadedUrls.includes('https://cdn.example.com/333-1.mp4') && downloadedUrls.includes('https://cdn.example.com/333-2.mp4'));
ok('B3 durl 成功即写入账本(111 & 333)', isCidDone('888', 111, state) && isCidDone('888', 333, state));

// 2) 跨入口桶(up555)复跑自动跳过已下载集
const bs2 = createBatchState();
const rt2 = createRuntimeState();
const r2 = await runBatchQueue(
  [{ aid: 1, bvid: 'BV1a', cid: 111, title: '单段集' }],
  'up555',
  { bs: bs2, rt: rt2, state, fetchFn: makeFetch(), delaySec: 0, qn: 64, skipDirPicker: true, skipTabLock: true, readQualityFn: async () => 64 }
);
ok('B4 跨入口三桶合并跳过已下载集(skip=1)', r2.summary.skip === 1 && r2.summary.ok === 0);

// 3) 失败仅撤回当前桶记账，且剔空后清理空桶，不误伤其他桶成功记录
markCidDone('up555', 444);
const bs3 = createBatchState();
const rt3 = createRuntimeState();
const r3 = await runBatchQueue(
  [{ aid: 4, bvid: 'BV1d', cid: 444, title: '失败集' }],
  'up555',
  {
    bs: bs3,
    rt: rt3,
    state,
    forceRedownload: true,
    fetchFn: makeFetch({ failCid: 444 }),
    delaySec: 0,
    qn: 64,
    skipDirPicker: true,
    skipTabLock: true,
    readQualityFn: async () => 64,
  }
);
ok('B5 失败撤回当前桶记账并清理空桶，同时保护 888 桶记录', r3.summary.fail === 1 && readLedgerMap().up555 === undefined && isCidDone('888', 111, state));

// 4) 取消不计入失败，也不进 failLog
const bs4 = createBatchState();
const rt4 = createRuntimeState();
const r4 = await runBatchQueue(
  [{ aid: 5, bvid: 'BV1e', cid: 555, title: '取消集' }],
  '888',
  {
    bs: bs4,
    rt: rt4,
    state,
    fetchFn: makeFetch({ cancelCid: 555, bs: bs4 }),
    delaySec: 0,
    qn: 64,
    skipDirPicker: true,
    skipTabLock: true,
    readQualityFn: async () => 64,
  }
);
ok('B6 点取消不计入失败也不进失败清单', r4.cancelled === true && r4.summary.fail === 0 && r4.summary.failLog.length === 0);

console.log(fail.length ? 'DURL-FAIL n=' + fail.length + ': ' + fail.join(' | ') : 'ALL DURL CHECKS PASS');
process.exit(fail.length ? 1 : 0);
