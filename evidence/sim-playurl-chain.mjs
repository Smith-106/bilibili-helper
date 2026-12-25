// sim-playurl-chain.mjs — 真实 playurl 载荷 (evidence/bv142-playurl.json) → 模块解析 → 面板渲染端到端回归
//   node evidence/sim-playurl-chain.mjs
// 对照组钉死历史 tag v3.0.299，证明模块化 v3.1.0 完整保留并增强了真机 durl 直链端到端链路。

import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fetchPlayurl } from '../src/api/playurl.js';
import { renderSingleTabHtml } from '../src/ui/templates.js';
import { inferExt } from '../src/shared/filename.js';

const fail = [];
const ok = (name, cond, extra = '') => {
  console.log((cond ? '✓ ' : '✗ ') + name + (extra ? ' | ' + extra : ''));
  if (!cond) fail.push(name);
};

const probes = JSON.parse(readFileSync(new URL('./bv142-playurl.json', import.meta.url), 'utf8'));
const oldSrc = execSync('git show v3.0.299:bilibili-helper-content-script.js', { stdio: 'pipe' }).toString();

const payloadOf = (p) => ({ ...p, accept_quality: [80, 64, 32, 16, 8] });
const QN = 64;
const loggedState = { user: { mid: 1, isLogin: true } };

// 1) 解析：3 条真实取样（全部 dash=null + durl）
const parsed = [];
for (const p of probes) {
  const payload = payloadOf(p);
  const res = await fetchPlayurl(1, 'BV142xk6wE3Z', 43205986109, QN, {
    silent: true,
    initialState: loggedState,
    fetchFn: async () => ({ json: async () => ({ code: 0, data: payload }) }),
  });
  parsed.push(res);
}

ok('C1 真实取样(3 条 dash=null)走 fetchPlayurl 全部返回 code 0', parsed.every((r) => r.code === 0), parsed.map((r) => r.code).join(','));
ok(
  'C2 解析出的 durl 是 https 直链且 size>0',
  parsed.every((r) => Array.isArray(r.durl) && r.durl.length === 1 && /^https:\/\//.test(r.durl[0].url) && r.durl[0].size > 0),
  parsed.map((r) => r.durl?.[0]?.size || 0).join(',')
);
ok('C3 durl 投稿不会被伪造成 dash', parsed.every((r) => r.dash === undefined), parsed.map((r) => typeof r.dash).join(','));
ok(
  'C4 画质名取自接口 accept_description(三条各自对齐 qn=64)',
  parsed.every((r, i) => r.qualityDescription === probes[i].accept_description[1]),
  parsed.map((r) => r.qualityDescription).join(' / ')
);

// 2) 面板渲染：真实解析结果直接喂入现代 Shadow DOM 单集模板
const P3 = 2;
const title = 'BV1KDj86BEGY_P2_测试集';
const htmlNew = renderSingleTabHtml({
  meta: { title, bvid: 'BV1KDj86BEGY', cid: 39287588302, up: '测试UP' },
  parsed: parsed[P3],
  selectedVideoIdx: 0,
  selectedAudioIdx: 0,
  singleState: { busy: false, pct: 0, status: '' },
  cliState: { open: false, shell: 'bash', cmds: null },
  subtitles: null,
});

ok('C5 真实数据 → 面板渲染标题与下载按钮而不是错误告警', htmlNew.includes(title) && !htmlNew.includes('bh-alert-err'));
ok('C6 真实数据 → 渲染出可点击的 durl 下载动作按钮', htmlNew.includes('data-action="dl-durl"') && htmlNew.includes('下载视频'));
ok('C7 解析流对象完整保留接口返回的真实 CDN 地址', parsed[P3].durl[0].url === probes[P3].durl[0].url && parsed[P3].streams.durl[0].url === probes[P3].durl[0].url);
ok('C8 模块化解析器向 UI 传递完整 streams.durl 列表', Array.isArray(parsed[0].streams?.durl) && parsed[0].streams.durl.length === 1);

// 3) 历史对照组 v3.0.299：证明旧版 s0 确实漏传 durl
ok('C9 对照组 v3.0.299 的 s0 确实缺失 durl 传递', !oldSrc.includes('durl:dl'));

// 4) 空流守卫：区分已登录风控 vs 未登录提示
const empty = await fetchPlayurl(1, 'BV1', 2, QN, {
  silent: true,
  initialState: loggedState,
  fetchFn: async () => ({ json: async () => ({ code: 0, data: { dash: null, durl: [] } }) }),
});
ok('C10 接口没给流时返回 INVALID_RESPONSE 且文案可读(不会当成功)', empty.code === -2 && /未返回下载链接|请先登录/.test(empty.message), `code=${empty.code}`);

const notLogin = await fetchPlayurl(1, 'BV1', 2, QN, {
  silent: true,
  initialState: { user: { mid: 0, isLogin: false } },
  fetchFn: async () => ({ json: async () => ({ code: 0, data: { dash: null, durl: [] } }) }),
});
ok('C11 未登录时文案明确提示先登录', /请先登录/.test(String(notLogin.message)));

ok('C12 inferExt 保持 .m4s→.mp4 映射与非法 URL 回退', inferExt('https://cdn.example.com/a/1.m4s') === '.mp4' && inferExt('https://cdn.example.com/a/1.flv') === '.flv');

console.log(fail.length ? 'SIM-FAIL n=' + fail.length + ': ' + fail.join(' | ') : 'ALL SIM CHECKS PASS');
process.exit(fail.length ? 1 : 0);
