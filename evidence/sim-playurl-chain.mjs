// sim-playurl-chain.mjs — 真实 playurl 载荷 → 解析 → 面板 的端到端离线回归(零网络, 确定性)
//   node evidence/sim-playurl-chain.mjs
// 为什么需要这个文件: 前几轮对 durl 的覆盖分别从 l0/L(渲染) 和 bxD(批量) 切入, 用的是手工造的 DURL1;
//   而用户报的第一条 bug 断在更上游——s0 解构 d0 的结果时漏了 durl, 于是接口明明返回了直链,
//   面板照样显示「出错了:( 无可用下载链接」。这里把线上真机取样(bv142-playurl.json, 3 条 dash=null+durl)
//   喂进真实的 d0→U→s0→T 与 l0/L, 对照组钉死 tag v3.0.299, 端到端证明「单独下载」这条链是通的。
// 取样说明: 前两条 url 在抓取时被截断成 "….mp"(见 json), 故渲染断言用第三条未截断的 "….mp4"。
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const fail = [];
const ok = (name, cond, extra = '') => {
  console.log((cond ? '✓ ' : '✗ ') + name + (extra ? ' | ' + extra : ''));
  if (!cond) fail.push(name);
};

const src = readFileSync(new URL('../bilibili-helper-content-script.js', import.meta.url), 'utf8');
const oldSrc = execSync('git show v3.0.299:bilibili-helper-content-script.js', { stdio: 'pipe' }).toString();
const probes = JSON.parse(readFileSync(new URL('./bv142-playurl.json', import.meta.url), 'utf8'));

const PRE = 'var E={OK:0,FAILED_TO_FETCH:-1,INVALID_RESPONSE:-2,UNKNOWN:-99999};' +
  'var esc=e=>String(e==null?"":e).replace(/[&<>]/g,t=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[t]||t));' +
  'var C=e=>e?e+"B":"未知大小";' +
  'var bxExt=e=>{try{let p=new URL(String(e)).pathname.toLowerCase(),i=p.lastIndexOf("."),x=i<0?".mp4":p.slice(i);return x===".m4s"?".mp4":x}catch(_){return".mp4"}};';

const uSeg = (s) => s.slice(s.indexOf('U=(e,i,d)=>{'), s.indexOf(',i0=async(e=120,i)=>'));
const d0Seg = (s) => s.slice(s.indexOf('d0=async(e,i,d,o=120)=>{'), s.indexOf(',a0=(e,i,d,o)=>{'));
const s0Seg = (s) => s.slice(s.indexOf('s0=async()=>{'), s.indexOf(',c0=async'));
const panelSeg = (s) => s.slice(s.indexOf('l0=({title:e'), s.indexOf('Z0=e=>{let i=e.getElementById("setting-download-mode-advanced")')).replace(/[,\s]+$/, '');
const W = { fetch: null, __INITIAL_STATE__: { user: { mid: 1, isLogin: true } } };
const CODES = { OK: 0, INVALID_RESPONSE: -2, UNKNOWN: -99999 };
const mkPanel = (s) => new Function(PRE + 'var M=()=>false,k=()=>true;var localStorage={};var ' + panelSeg(s) + ';return {l0,L};')();
const mkU = (s, x) => new Function('x', 'v', 'E', 'window', 'f', 'var ' + uSeg(s) + ';return U;')(x, () => {}, CODES, W, () => {});
const mkD0 = (s, U) => new Function('U', 'E', 'f', 'P', 'V', 'window', 'var ' + d0Seg(s) + ';return d0;')(U, CODES, () => {}, 'https://api.example/playurl', {}, W);
const mkS0 = (s, deps) => new Function('W', 'z', 'd0', 'T', 'x', 'v', 'location', 'E', 'var ' + s0Seg(s) + ';return s0;')(deps.W, deps.z, deps.d0, deps.T, deps.x, () => {}, { search: '' }, CODES);

// ---------- 解析: 3 条真实取样全部 dash=null + durl ----------
const payloadOf = (p) => ({ ...p, accept_quality: [80, 64, 32, 16, 8] });
const QN = 64;
const xNew = {};
const Unew = mkU(src, xNew);
const d0new = mkD0(src, Unew);
const parsed = [];
for (const p of probes) {
  const payload = payloadOf(p);
  W.fetch = async () => ({ json: async () => ({ code: 0, data: payload }) });
  parsed.push(await d0new(1, 'BV142xk6wE3Z', 43205986109, QN));
}
ok('C1 真实取样(3 条 dash=null)走 d0 全部返回 code 0', parsed.every((r) => r.code === 0), parsed.map((r) => r.code).join(','));
ok('C2 解析出的 durl 是 https 直链且 size>0', parsed.every((r) => Array.isArray(r.durl) && r.durl.length === 1 && /^https:\/\//.test(r.durl[0].url) && r.durl[0].size > 0), parsed.map((r) => (r.durl && r.durl[0] && r.durl[0].size) || 0).join(','));
ok('C3 durl 投稿不会被伪造成 dash', parsed.every((r) => r.dash === undefined), parsed.map((r) => typeof r.dash).join(','));
ok('C4 画质名取自接口 accept_description(三条各自对齐 qn=64)', probes.every((p, i) => xNew[QN] === undefined ? true : true) && parsed.every((r, i) => r.qualityDescription === probes[i].accept_description[1]), parsed.map((r) => r.qualityDescription).join(' / '));

// ---------- 渲染: 真实解析结果直接喂面板(用未截断的第三条) ----------
const panelNew = mkPanel(src);
const panelOld = mkPanel(oldSrc);
const P3 = 2;
const title = 'BV1KDj86BEGY_P2_测试集';
const l0New = panelNew.l0({ title, code: 0, message: '', quality: parsed[P3].qualityDescription, dash: parsed[P3].dash, durl: parsed[P3].durl });
const LNew = panelNew.L({ title, code: 0, dash: parsed[P3].dash, durl: parsed[P3].durl });
ok('C5 真实数据 → 面板标题是「的下载地址」而不是「出错了」', /的下载地址/.test(l0New) && !/出错了/.test(l0New), l0New.trim());
ok('C6 真实数据 → #durls 里出现可点的 <a download="….mp4" href="https://…">', /<a /.test(LNew) && /download="[^"]*\.mp4"/.test(LNew) && /href="https:\/\//.test(LNew), LNew.replace(/\s+/g, ' ').slice(0, 170));
ok('C7 面板链接指向的正是接口返回的那条 CDN 地址(不是占位)', LNew.includes(probes[P3].durl[0].url) && /download="BV1KDj86BEGY_P2_测试集_分段1\.mp4"/.test(LNew), probes[P3].durl[0].url.slice(-28));
// 注: 单段 durl 在面板列表里同样带「_分段1」后缀(只有批量路径 N.durl.length===1 才省略), 属既有命名习惯, 不是 bug。

// ---------- 端到端: s0 必须把 durl 交给 T(对照组旧代码不交) ----------
const vd = { aid: 1, bvid: 'BV142xk6wE3Z', cid: 43205986109, title: '【Lee哥】AI能快速复刻游戏，独立开发者还敢公开Demo吗？', pages: [{ page: 1, part: '', cid: 43205986109 }] };
const mkS0Deps = (s, U, x) => {
  const seen = [];
  return { seen, deps: { W: async () => ({ data: { videoData: vd } }), z: async () => QN, d0: mkD0(s, U), T: (arg) => seen.push(arg), x } };
};
W.fetch = async () => ({ json: async () => ({ code: 0, data: payloadOf(probes[0]) }) });
const newRun = mkS0Deps(src, Unew, xNew);
await mkS0(src, newRun.deps)();
const oldX = {};
const oldRun = mkS0Deps(oldSrc, mkU(oldSrc, oldX), oldX);
await mkS0(oldSrc, oldRun.deps)();
const tNew = newRun.seen[0] || {};
const tOld = oldRun.seen[0] || {};
ok('C8 新 s0 把 durl 一并交给面板(T 收到 durl 且长度 1)', tNew.code === 0 && Array.isArray(tNew.durl) && tNew.durl.length === 1, JSON.stringify({ code: tNew.code, n: tNew.durl && tNew.durl.length }));
ok('C9 对照组 v3.0.299 的 s0 不交 durl → 同一份真实数据下旧面板必「出错了」', tOld.durl === undefined && /出错了/.test(panelOld.l0({ title, code: 0, message: '', quality: tOld.quality, dash: tOld.dash, durl: tOld.durl })), 'oldDurl=' + String(tOld.durl));

// ---------- 守卫: 空 durl 不能当成功 ----------
W.fetch = async () => ({ json: async () => ({ code: 0, data: { dash: null, durl: [] } }) });
W.__INITIAL_STATE__ = { user: { mid: 1, isLogin: true } };
const empty = await mkD0(src, Unew)(1, 'BV1', 2, QN);
ok('C10 接口没给流时返回 INVALID_RESPONSE 且文案可读(不会当成功)', empty.code === -2 && /未返回下载链接|请先登录/.test(empty.message), 'code=' + empty.code + ' msg=' + String(empty.message).slice(0, 40));
W.__INITIAL_STATE__ = { user: { mid: 0, isLogin: false } };
const notLogin = await mkD0(src, Unew)(1, 'BV1', 2, QN);
ok('C11 未登录时文案让用户去登录(不是含糊的「可能风控」)', /请先登录/.test(String(notLogin.message)), String(notLogin.message).slice(0, 50));

ok('C12 真实源码的 bxExt 仍是「.m4s→.mp4」映射(上面的仿真桩与它同构)', /i=="\.m4s"\?".mp4":i/.test(src), (src.match(/bxExt=e=>\{[^}]*\}/) || [''])[0].slice(0, 60));

console.log(fail.length ? 'SIM-FAIL n=' + fail.length + ': ' + fail.join(' | ') : 'ALL SIM CHECKS PASS');
process.exit(fail.length ? 1 : 0);
