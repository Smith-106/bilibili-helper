// sim-durl-panel-batch.mjs — durl(单文件mp4)链路离线回归(零网络, 确定性):
//   node evidence/sim-durl-panel-batch.mjs → 落盘 evidence/sim-durl-panel-batch.json, exit 0 全过 / 1 失败
// 覆盖用户报的两种情况(均为 durl 视频):
//   P 单视频面板: s0 曾把 d0 返回的 durl 丢掉 → 标题显示"出错了:( 无可用下载链接"且 #durls 空 → 只剩批量按钮
//   B 批量下载腿: durl 分支成功时不写 bilibili_helper_batch_done → 下次批量把同样的集再下一遍(重复下载)
// 方法: 取主脚本真实源码段在 node 里跑(l0/L 面板段 + var bxPn= .. var Dx= 批量段), 对照组钉死 tag v3.0.299
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const fail = [];
const realSetTimeout = setTimeout;
const ok = (name, cond, extra = '') => {
  console.log((cond ? '✓ ' : '✗ ') + name + (extra ? ' | ' + extra : ''));
  if (!cond) fail.push(name);
};

const src = fs.readFileSync('bilibili-helper-content-script.js', 'utf8');
const oldSrc = execSync('git show v3.0.299:bilibili-helper-content-script.js', { stdio: 'pipe' }).toString();

// ================= P) 单视频面板: durl 必须渲染成可点的下载项 =================
const panelSeg = (s) => {
  const i0 = s.indexOf('l0=({title:e');
  const i1 = s.indexOf('Z0=e=>{let i=e.getElementById("setting-download-mode-advanced")');
  const body = s.slice(i0, i1).replace(/[,\s]+$/, '');
  const h0 = s.indexOf('var setLS=');
  const h1 = s.indexOf('var bxPn=');
  const head = h0 >= 0 && h1 > h0 ? s.slice(h0 + 4, h1) : '';
  return head + body;
};
const mkPanel = (s, adv) => {
  const pre =
    'var E={OK:0,FAILED_TO_FETCH:-1,INVALID_RESPONSE:-2,UNKNOWN:-99999};' +
    'var esc=e=>String(e==null?"":e).replace(/[&<>"\']/g,t=>({"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;","\'":"&#39;"}[t]??t));' +
    'var C=e=>e?e+"B":"未知大小";' +
    'var M=()=>adv, k=()=>true;' +
    'var localStorage={};';
  return new Function('adv', pre + 'var ' + panelSeg(s) + ';return {l0,L};')(adv);
};

// 线上真机取样(evidence/bv142-playurl.json): dash=null + 单条 durl
const liveProbe = JSON.parse(fs.readFileSync('evidence/bv142-playurl.json', 'utf8'));
const liveUrl = (JSON.stringify(liveProbe).match(/"(https:[^"]*?\.mp4[^"]*)"/) || [])[1] ||
  'https://upos-sz-mirrorcosov.bilivideo.com/upgcxcode/09/61/43205986109/43205986109-1-448.mp4';
const liveSize = 20142522;
const DURL1 = [{ url: liveUrl, size: liveSize }];
const TITLE = '【Lee哥】AI能快速复刻游戏，独立开发者还敢公开Demo吗？ | 游戏开发';

const panelNew = mkPanel(src, false);
const panelOld = mkPanel(oldSrc, false);

ok('P1 修复前 s0 丢掉 durl(标题必显示"出错了")', /出错了/.test(panelOld.l0({ title: TITLE, code: 0, message: '', quality: '720P 准高清', dash: null, durl: undefined })));
const titleNew = panelNew.l0({ title: TITLE, code: 0, message: '', quality: '720P 准高清', dash: null, durl: DURL1 });
ok('P2 修复后 durl 视频标题正常(不再出错了)且带画质', /的下载地址/.test(titleNew) && !/出错了/.test(titleNew) && titleNew.includes('720P 准高清'), titleNew.trim());

const htmlNormal = panelNew.L({ title: 'T', code: 0, dash: null, durl: DURL1 });
const escAttr = (u) => String(u).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
ok('P3 普通模式渲染"分段1"直链(<a download href>, href 已转义 + 后缀按 URL 推断)', /download="T_分段1\.mp4"/.test(htmlNormal) && htmlNormal.includes(escAttr(liveUrl)) && htmlNormal.includes('分段1') && /download="T_分段1\.flv"/.test(panelNew.L({ title: 'T', code: 0, dash: null, durl: [{ url: 'https://x/y-1-1.flv', size: 1 }] })) && /href="https:\/\/x\/y-1-1\.flv"/.test(panelNew.L({ title: 'T', code: 0, dash: null, durl: [{ url: 'https://x/y-1-1.flv', size: 1 }] })));
const htmlAdv = mkPanel(src, true).L({ title: 'T', code: 0, dash: null, durl: DURL1 });
ok('P4 高级模式渲染"分段1"按钮(durl+merge=off, 单击即下载)', /mode="advanced"/.test(htmlAdv) && /merge="off"/.test(htmlAdv) && /durl=/.test(htmlAdv) && !/download=/.test(htmlAdv));
let oldLThrew = false; try { panelOld.L({ title: 'T', code: 0, dash: null, durl: undefined }); } catch (e) { oldLThrew = e instanceof TypeError; }
ok('P5 修复前无 durl 时 L 直接抛 TypeError(导致整块渲染中断/只剩批量)', oldLThrew);
ok('P5b 修复后 L 具防御性(无 stream 时返回空字符串不抛错)', panelNew.L({ title: 'T', code: 0, dash: null, durl: undefined }).trim() === '');
ok('P6 s0 已把 durl 转交面板(durl:dl}=await d0 / durl:dl,message)', src.includes('durl:dl}=await d0(') && src.includes('durl:dl,message:p') && !oldSrc.includes('durl:dl'));

// ================= B) 批量下载腿: durl 也要记账 + 多段 + 同轮去重 =================
const seg = (s) => s.slice(s.indexOf('var bxPn='), s.indexOf('var Dx='));
const newSeg = seg(src), oldSeg = seg(oldSrc);
ok('B0 新源码 durl 分支成功即记账且支持多段', newSeg.includes('bx6(P,h.cid)') && newSeg.split('bx6(P,h.cid)').length - 1 === 2 && newSeg.includes('N.durl.length){') && !newSeg.includes('else if(N.durl&&N.durl.length===1)'));
ok('B0c 对照组确为旧代码(只认单段且不记账)', oldSeg.includes('else if(N.durl&&N.durl.length===1)') && oldSeg.split('bx6(P,h.cid)').length - 1 === 1);

const mkLS = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
};
const mkNode = (tag) => {
  const n = { tag, children: [], parentNode: null, style: {}, dataset: {}, handlers: {}, _html: '',
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    textContent: '', className: '', href: '', disabled: false, checked: false, value: '',
    scrollTop: 0, clientHeight: 100, scrollHeight: 100,
    querySelectorAll() { return []; }, querySelector() { return null; },
    appendChild(c) { c.parentNode = n; n.children.push(c); return c; },
    addEventListener(ev, fn) { (n.handlers[ev] = n.handlers[ev] || []).push(fn); } };
  Object.defineProperty(n, 'innerHTML', {
    get() { return n._html; },
    set(x) { n._html = String(x); if (!x) { n.children.forEach((c) => { c.parentNode = null; }); n.children.length = 0; } },
  });
  return n;
};

// 播放地址编排: 333 为多段(2段), 其余单段; 全是 durl-only(与真机 39 集合集一致)
const SEG2 = 333;
function drive(segSrc, items, opts = {}) {
  const files = [], d0Calls = [], logs = [];
  const win = { fetch: async () => { throw new Error('unexpected fetch'); }, confirm: () => true, prompt: () => null };
  if (opts.initialState) win.__INITIAL_STATE__ = opts.initialState;
  const prelude = [
    'var E={OK:0,FAILED_TO_FETCH:-1,INVALID_RESPONSE:-2,VIP_ONLY:-10403,UNKNOWN:-99999};',
    'var V={credentials:"include"};',
    'var x={64:"720P 准高清"};',
    'var esc=e=>String(e==null?"":e);',
    'var q={blobUrls:new Set(),ffmpegUsedFiles:new Set(),ffmpegInstance:{deleteFile:async()=>{}}};',
    'var v=(...a)=>{logs.push(a.join(" "))};',
    'var z=async()=>64;',
    'var d0=async(aid,bvid,cid)=>{d0Calls.push(cid);return cid===SEG2?{code:0,dash:null,durl:[{url:"s:"+cid+"-1",size:10},{url:"s:"+cid+"-2",size:20}]}:{code:0,dash:null,qualityDescription:"720P 准高清",durl:[{url:"s:"+cid,size:10}]}};',
    'var t0=async(f,p,S,name)=>{files.push("merge:"+name)};',
    'var R=async(p,f,name)=>{if(FAILURL&&f&&String(f.url||"").indexOf(FAILURL)>=0)throw new Error("网络错误");if(CANCELON&&f&&String(f.url||"").indexOf(CANCELON)>=0){bx0.cancel=!0;throw new Error("已取消")}files.push(name)};',
  ].join('\n');
  const prog = prelude + '\n' + segSrc + '\n' + 'return{bx0,bx5,bxD};';
  const factory = new Function('window', 'document', 'localStorage', 'navigator', 'setTimeout', 'setInterval', 'clearInterval',
    'SEG2', 'logs', 'd0Calls', 'files', 'FAILURL', 'CANCELON', prog);
  const fakeSetTimeout = (fn) => { fn(); return 0; };
  let nextId = 1; const live = new Map();
  const fakeSetInterval = (cb) => {
    const id = nextId++; live.set(id, true);
    const tick = () => { if (!live.get(id)) return; cb(); if (live.get(id)) realSetTimeout(tick, 0); };
    realSetTimeout(tick, 0); return id;
  };
  const fakeClearInterval = (id) => { live.delete(id); };
  const nodes = { 'batch-btn': mkNode('button'), 'batch-cancel': mkNode('button'), 'batch-status': mkNode('span'),
    'batch-progress': mkNode('ul'), 'batch-skip': mkNode('input'), 'up-btn': mkNode('button'), 'batch-resume': mkNode('div') };
  nodes['batch-skip'].checked = !!opts.skip;
  const doc = { createElement: (t) => mkNode(t), querySelectorAll: () => [], getElementById: (id) => nodes[id] || null,
    documentElement: { getAttribute: () => '', setAttribute: () => {}, removeAttribute: () => {} }, body: mkNode('body'), title: 'sim', cookie: '' };
  const e = { getElementById: (id) => nodes[id] || null, querySelector: () => null, querySelectorAll: () => [] };
  const ls = mkLS(Object.assign({ bilibili_helper_batch_delay: '0.05' }, opts.seed || {}));
  const t = JSON.parse(JSON.stringify(items));
  const ctx = factory(win, doc, ls, {}, fakeSetTimeout, fakeSetInterval, fakeClearInterval, SEG2, logs, d0Calls, files, opts.failUrl || '', opts.cancelOn || '');
  const runOnce = async () => {
    await ctx.bxD(e, t, opts.P || 'seasonSIM', undefined);
    if (ctx.bx0.running) throw new Error('batch did not settle');
    return { status: nodes['batch-status'].textContent, rows: nodes['batch-progress'].children.map((c) => c.innerHTML) };
  };
  return { runOnce, ctx, ls, nodes, files, d0Calls, t };
}

const I = (aid, bvid, cid, title) => ({ aid, bvid, cid, title, chk: 0 });
const items = () => [
  I(1, 'BV1AAAA1111', 111, '单集A'),
  I(2, 'BV1BBBB2222', 222, '单集B'),
  I(3, 'BV1CCCC3333', SEG2, '多段C'),
  I(1, 'BV1AAAA1111', 111, '单集A(合集里重复列出)'),
];

// 新逻辑
const N = drive(newSeg, items());
const N1 = await N.runOnce();
ok('B1 durl-only 批量: 成功3 跳过1 失败0(重复条目同轮跳过)', /成功3 跳过1 失败0/.test(N1.status), N1.status);
ok('B2 多段 durl 落 2 个文件(_分段1/_分段2)', N.files.includes('003_多段C_分段1') && N.files.includes('003_多段C_分段2'), N.files.join(' | '));
ok('B3 同一 (bvid,cid) 只下一次', N.files.filter((f) => f === '001_单集A').length === 1 && !N.files.some((f) => /重复/.test(f)), N.files.join(' | '));
ok('B4 成功即记账(bx5 收到 111/222/333)', JSON.stringify(N.ctx.bx5('seasonSIM')) === JSON.stringify([111, 222, 333]), JSON.stringify(N.ctx.bx5('seasonSIM')));
N.nodes['batch-skip'].checked = true;
const N2 = await N.runOnce();
ok('B5 第二轮勾"跳过上次已下载"后 0 个文件(不再重复下载)', N.files.length === 4 && /成功0 跳过4 失败0/.test(N2.status), N2.status + ' | files=' + N.files.length);

// 跨腿记账: 先跑UP腿(记在 "up"+mid 桶), 再点合集按钮(P=season id) —— 三桶合并判定必须跳过
const XSEED = { bilibili_helper_batch_done: JSON.stringify({ up777: { cids: [111, 222] } }) };
const XSTATE = { videoData: { bvid: 'BV1CCCC3333', videos: 1, owner: { mid: 777 }, ugc_season: { id: 8400178 } } };
const XI = [I(1, 'BV1AAAA1111', 111, '单集A'), I(2, 'BV1BBBB2222', 222, '单集B')];
const X = drive(newSeg, XI, { skip: true, P: '8400178', seed: XSEED, initialState: XSTATE });
const X1r = await X.runOnce();
ok('B6 跨腿跳过(UP腿记过的集, 换合集按钮也不重下)', X.files.length === 0 && /成功0 跳过2 失败0/.test(X1r.status), X1r.status + ' | files=' + X.files.length);

// 对照组: v3.0.299
const O = drive(oldSeg, items());
const O1 = await O.runOnce();
ok('C1 旧代码多段 durl 直接失败(未返回DASH地址)', /失败1/.test(O1.status) && O1.rows.join('').includes('未返回DASH地址'), O1.status);
ok('C2 旧代码不记账(bx5 为空 → 下次还会再下一遍)', O.ctx.bx5('seasonSIM').length === 0, JSON.stringify(O.ctx.bx5('seasonSIM')));
const filesAfterO1 = O.files.slice();
O.nodes['batch-skip'].checked = true;
const O2 = await O.runOnce();
ok('C3 旧代码勾了跳过也拦不住(同样 3 个文件又下一遍)', O.files.length === filesAfterO1.length * 2 && /成功3 跳过0/.test(O2.status), O2.status + ' | files=' + O.files.length);
ok('C4 旧代码重复条目被重复下载(001_单集A 下两次)', O.files.filter((f) => f === '001_单集A').length === 2 && O.files.some((f) => /重复/.test(f)), O.files.join(' | '));

const XO = drive(oldSeg, XI, { skip: true, P: '8400178', seed: XSEED, initialState: XSTATE });
const XO1 = await XO.runOnce();
ok('C5 旧代码跨腿记录看不见(勾了跳过仍整批重下 2 个文件)', XO.files.length === 2 && /成功2 跳过0/.test(XO1.status), XO1.status + ' | files=' + XO.files.length);

// D) 记账撤销: 上次成功过, 这次取消勾选重下却失败 → 本桶记录必须撤掉(否则永远显示"上次已下载")
const DSEED = { bilibili_helper_batch_done: JSON.stringify({ seasonSIM: { cids: [111] } }) };
const D = drive(newSeg, [I(1, 'BV1AAAA1111', 111, '单集A')], { seed: DSEED, failUrl: 's:111' });
const D1r = await D.runOnce();
ok('D1 重下失败时撤掉本桶记账(不会永远显示"上次已下载")', /失败1/.test(D1r.status) && D.ctx.bx5('seasonSIM').length === 0, D1r.status + ' | done=' + JSON.stringify(D.ctx.bx5('seasonSIM')));
const D2SEED = { bilibili_helper_batch_done: JSON.stringify({ up777: { cids: [111] } }) };
const D2 = drive(newSeg, [I(1, 'BV1AAAA1111', 111, '单集A')], { seed: D2SEED, failUrl: 's:111' });
const D2r = await D2.runOnce();
ok('D2 失败只撤本轮桶, 别处(UP桶)的成功记录不动', /失败1/.test(D2r.status) && JSON.stringify(D2.ctx.bx5('up777')) === JSON.stringify([111]), D2r.status + ' | up=' + JSON.stringify(D2.ctx.bx5('up777')));

const C = drive(newSeg, [I(1, 'BV1AAAA1111', 111, '单集A'), I(2, 'BV1BBBB2222', 222, '单集B')], { cancelOn: 's:111' });
const C1r = await C.runOnce();
ok('D3 点取消不算失败(失败0/不画红叉/下一集不再请求播放地址)', /已取消/.test(C1r.status) && /失败0/.test(C1r.status) && !C1r.rows.join('').includes('✘') && C.files.length === 0 && C.ctx.bx0.failLog.length === 0 && !C.ctx.bx0.running && C.d0Calls.length === 1, JSON.stringify({ st: C1r.status, files: C.files.length, failLog: C.ctx.bx0.failLog.length, d0: C.d0Calls.length }));

ok('B7 多段 durl 每段独立进度槽(前段备用链接不被后段覆盖)', newSeg.includes('si&&(X1=document.createElement("ul"),X1.className="progress",p.appendChild(X1))'));

const report = {
  generated_at: new Date().toISOString(),
  panel: { fixed_title: titleNew.trim(), pre_fix_title_has_error: true, normal_has_download_attr: /download=/.test(htmlNormal), advanced_has_durl_attr: /durl=/.test(htmlAdv) },
  batch_new: { status: N1.status, status2: N2.status, files: N.files, done: N.ctx.bx5('seasonSIM') },
  batch_old: { status: O1.status, status2: O2.status, files: O.files, done: O.ctx.bx5('seasonSIM') },
  cross_leg: { new_status: X1r.status, new_files: X.files.length, old_status: XO1.status, old_files: XO.files.length },
  pass: fail.length === 0,
};
fs.writeFileSync('evidence/sim-durl-panel-batch.json', JSON.stringify(report, null, 1) + '\n');
console.log('report: evidence/sim-durl-panel-batch.json pass=' + report.pass);
if (fail.length) { console.log('FAILED: ' + fail.join(' | ')); process.exit(1); }
console.log('ALL DURL CHECKS PASS');
