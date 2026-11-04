// accept-selfcheck.mjs — v3.0.300 单命令自验收(零网络, 确定性):
//   node evidence/accept-selfcheck.mjs  →  exit 0 全过 / exit 1 任一失败
// 覆盖 Goal R1/R2/R3:
//   R1: 主脚本含 window.confirm + cached||partial 条件 + 取消停手复位分支 + H 自定义元素幂等(get判重+try/catch)
//   R2: node --check + mod-parse-check + verify-u1-bxd.mjs(147✓, 含D1-D6仿真门+A66–A117) + sim-durl-panel-batch.mjs(24✓, durl单独下载/批量记账/多段/同轮去重/跨腿跳过/空桶清理/失败撤记账/取消不计失败) + sim-playurl-chain.mjs(12✓, 真机取样走 d0/U→l0/L→s0 端到端, 对照组 v3.0.299 必「出错了」) + acceptance.mjs(16OK) + A24–A77/B6–B13/D1–D6断言行
//   R3: manifest 3.0.300 + harness跑后还原verify-report(工作树干净由git负责)
import fs from 'node:fs';
import { execSync } from 'node:child_process';
let bad = 0;
const ck = (name, cond, extra = '') => {
  console.log((cond ? 'SELF-OK ' : 'SELF-FAIL ') + name + (extra ? ' | ' + extra : ''));
  if (!cond) bad++;
};
const src = fs.readFileSync('bilibili-helper-content-script.js', 'utf8');
// v3.0.37 新增断言清单(verify 日志与 harness 源码双侧核对)
const NEW = [
  'A58 合集分集按分P展开', 'A59 分集取不到pages时留chk标记', 'A60 下载腿pagelist改为展开全分P',
  'A61 分P命名', 'A62 按钮文案区分集数与分P数', 'A63 旧「合集只取每集首P」映射已移除',
  'A64 cid解析/多P展开先于行渲染', 'A65 分P探测失败非致命',
  'B6 合集4集×多P展开324集', 'B7 每集都出全', 'B8 分P命名=视频标题', 'B9 按钮文案数据源seasonEps',
  'B10 无合集单视频多P回退仍为90P', 'B11 分集无pages且无avl', 'B12 分集无pages时走availableVideoList',
  'B13 普通合集(4集各单P)仍为4集不误伤',
  'D1 sim全过', 'D2 分P列表失败也必须有行', 'D3 o0停滞续传仿真全过', 'D4 合并器回收仿真全过', 'D5 合并OOM分开保存仿真全过', 'D6 页面内mp4合并仿真全过', 'A66 批量行结构化', 'A67 合并MEMFS不泄漏', 'A68 下载停滞自动续传', 'A69 合并器每集销毁', 'A70 合并OOM改为分开保存音视频', 'A71 批量汇总单列分开保存', 'A72 能在页面内合并的音视频不再进wasm',
  'A73 s0转交durl面板', 'A74 durl成功即记账', 'A75 多段durl逐段落盘', 'A76 同轮去重+默认跳过+L防御', 'A77 Bx/bxSp键收紧', 'A78 跳过/失败记账跨腿一致', 'A79 记账清理空桶+多段进度槽', 'A80 U 对 null 播放数据不抛异常(VIP/受限 code!=0 不再卡加载中)', 'A81 视频信息失败返回可读文案(未定义的 networkErrorHandler 已移除)', 'A82 面板解析异常兜底(不再永久加载中)', 'A83 批量入口 await z() 兜底(脏 JSON 不再让按钮永久禁用)', 'A84 失败剔除只撤本轮桶的记账(不再空转, 也不误删别处成功记录)', 'A85 自写 bhx 认领 cookie 不再误判"上次放不下"', 'A86 无下载流不计入风控冷却', 'A87 localStorage 写入统一走 setLS(配额满不再让单选/收起失效)', 'A88 下载名后缀按 URL 推断 + durl href 转义', 'A89 seed 消息监听校验 source/origin', 'A90 UP 列表缓存有上限(超 8 个按 ts 淘汰最旧)', 'A91 续传键按视频|cid隔离而落盘名不变',
  'A92 模块作用域的 q 挂回 globalThis(续传/上限/释放才不空转)', 'A93 取消能中断当前集的下载与合并', 'A94 上一集的保存链接不再被下一集秒撤(留最近6集)', 'A95 批量入口在跑时点下载有明确反馈', 'A96 本轮结束复位 cancel(取消后单集下载状态栏仍能更新)', 'A97 批量启动的 localStorage 读取也包 try(不再永久卡住按钮)', 'A98 批量进行中不允许单集合并下载(避免两路写同一文件)', 'A99 每集开始清掉上一集的分开保存原因', 'A100 下载名清控制字符并按字节截断(不切断 emoji/不超 255 字节)', 'A101 durl/durls 反序列化失败不再让面板永久禁用', 'A102 日志不再二次转义(&nbsp; 换成全角空格)', 'A103 合并状态改用 textContent(不把异常文本当 HTML)', 'A104 OPFS 中转文件取消/中断后也会清理(不再永久占源配额)', 'A105 番剧 playurl 解析失败不再抛未捕获异常', 'A106 seed 只在 pathname 是 /s/video/ 时跳转(参数里带该子串不再整页替换)', 'A107 面板两处 UI 读取 localStorage 也包 try(禁站点数据时面板仍能建起来)', 'A108 分开保存的提示文本也转义(错误信息进 innerHTML 前先 esc)', 'A109 seed 注入的 script id 与主脚本 G 一致, 且 dataset.internals 提供 manifest+baseUrl', 'A110 seed 的 z-index 样式选择器与主脚本面板宿主 id B 一致', 'A111 点取消不算失败也不进失败清单', 'A112 失败清单序号与文件名同一套', 'A113 单集保存名也过清洗', 'A114 单文件提前返回前先清 mergeSaves', 'A115 文件夹写入失败先 abort 释放句柄并复位 dirAsked', 'A116 清空记录同时清"上次没合并完"标记(给用户可恢复出口)', 'A117 合并中转的 bh*.mp4 每次先扫掉 10 分钟以上的残留',
];
// R1
ck('R1 confirm present once', (src.match(/window\.confirm\(`当前为/g) || []).length === 1 && (src.match(/window\.confirm/g) || []).length === 2);
ck('R1 cached||partial gate', src.includes('if((t.cached||t.partial)&&t.length)'));
ck('R1 cancel-stop text', src.includes('已取消：当前为') && src.includes('未开始下载'));
ck('R1 confirm fields', src.includes('window.confirm(`当前为') && src.includes('/ 缺') && src.includes('/ 缓存'));
ck('R1 H idempotent get-guard', src.includes('customElements.get(B)||') && src.includes('customElements.define(B'));
ck('R1 H try/catch', /H=e=>\{try\{e\.customElements/.test(src));
// R2a syntax
try { execSync('node --check bilibili-helper-content-script.js', { stdio: 'pipe' }); ck('R2 syntax CJS_OK', true); }
catch (e) { ck('R2 syntax CJS_OK', false, String((e && e.message) || e).slice(0, 120)); }
try { execSync('node --experimental-vm-modules evidence/mod-parse-check.mjs', { stdio: 'pipe' }); ck('R2 module MOD-PARSE-OK', true); }
catch (e) { ck('R2 module MOD-PARSE-OK', false, String((e && e.message) || e).slice(0, 120)); }
// R2b verify harness
try {
  const v = execSync('node evidence/verify-u1-bxd.mjs', { stdio: 'pipe' }).toString();
  const n = (v.match(/^✓/gm) || []).length;
  ck('R2 verify 147 pass', n === 147 && v.includes('ALL VERIFY CHECKS PASS'), `got=${n}`);
  ck('R2 A24 in log', v.includes("✓ A24 Dv缓存/部分二次确认"));
  ck('R2 A25 in log', v.includes("✓ A25 H自定义元素幂等"));
  ck('R2 A26 in log', v.includes("✓ A26 主脚本module语义可解析"));
  ck('R2 A27 in log', v.includes("✓ A27 失败一键重试"));
  ck('R2 A28 in log', v.includes("✓ A28 失败分类计数"));
  ck('R2 A29 in log', v.includes("✓ A29 开始行ETA预估"));
  ck('R2 A30 in log', v.includes("✓ A30 Dv缓存文案小时数"));
  ck('R2 A31 in log', v.includes("✓ A31 bxD结尾复位up-btn"));
  ck('R2 A32 in log', v.includes("✓ A32 bxD开头running守护"));
  ck('R2 A33 in log', v.includes("✓ A33 正在处理行剩余ETA"));
  ck('R2 A34 in log', v.includes("✓ A34 skip计数"));
  ck('R2 A35 in log', v.includes("✓ A35 UP主关键词筛选"));
  ck('R2 A36 in log', v.includes("✓ A36 下载腿受限计数"));
  ck('R2 A37 in log', v.includes("✓ A37 下载腿连续受限原地冷却"));
  ck('R2 A38 in log', v.includes("✓ A38 受限即时拉长集间"));
  ck('R2 A39 in log', v.includes("✓ A39 UI卡片化"));
  ck('R2 A40 in log', v.includes("✓ A40 可中断等待bx2c"));
  ck('R2 A41 in log', v.includes("✓ A41 原地冷却倒计时"));
  ck('R2 A42 in log', v.includes("✓ A42 集间等待前status提示"));
  ck('R2 A43 in log', v.includes("✓ A43 取消按钮即时disable"));
  ck('R2 A44 in log', v.includes("✓ A44 当前集行b-cur脉动高亮"));
  ck('R2 A45 in log', v.includes("✓ A45 结束行耗时统计"));
  ck('R2 A46 in log', v.includes("✓ A46 progress自动跟随近底"));
  ck('R2 A47 in log', v.includes("✓ A47 多P视频Bx展开"));
  ck('R2 A48 in log', v.includes("✓ A48 多P批量键mp"));
  ck('R2 A49 in log', v.includes("✓ A49 Dx空列表写UI状态行"));
  ck("R2 A50 in log", v.includes("✓ A50 batch-clear绑定守护"));
  ck("R2 A51 in log", v.includes("✓ A51 dash video-only降级"));
  ck("R2 A52 in log", v.includes("✓ A52 出错了message空兜底"));
  ck("R2 A53 in log", v.includes("✓ A53 d0 playurl空data判定"));
  ck("R2 A54 in log", v.includes("✓ A54 U空链接改INVALID_RESPONSE"));
  ck("R2 A55 in log", v.includes("✓ A55 support_formats可选"));
  ck("R2 A56 in log", v.includes("✓ A56 UI精简"));
  ck("R2 A57 in log", v.includes("✓ A57 side-bar移除main撑满"));
  // v3.0.37 多P展开链(合集分集逐分P展开 + 真实状态重放)
  NEW.forEach(l => ck('R2 ' + l.split(' ')[0] + ' in log', v.includes('✓ ' + l)));
} catch (e) { ck('R2 verify 147 pass', false, 'exit!=0'); }
// R2f playurl 端到端(真机取样 → d0/U 解析 → 面板 l0/L → s0 传递; 对照组钉死 v3.0.299)
try {
  const p = execSync('node evidence/sim-playurl-chain.mjs', { stdio: 'pipe' }).toString();
  const pn = (p.match(/^✓/gm) || []).length;
  ck('R2 sim-playurl-chain 12 pass', pn === 12 && p.includes('ALL SIM CHECKS PASS'), `got=${pn}`);
} catch (e) { ck('R2 sim-playurl-chain 12 pass', false, 'exit!=0'); }
// R2e durl(单文件mp4)链路回归
try {
  const g = execSync('node evidence/sim-durl-panel-batch.mjs', { stdio: 'pipe' }).toString();
  const gn = (g.match(/^✓/gm) || []).length;
  ck('R2 sim-durl 24 pass', gn === 24 && g.includes('ALL DURL CHECKS PASS'), `got=${gn}`);
} catch (e) { ck('R2 sim-durl 24 pass', false, 'exit!=0'); }
// R2c acceptance
try {
  const a = execSync('node evidence/acceptance.mjs', { stdio: 'pipe' }).toString();
  const n = (a.match(/^ACCEPT-OK/gm) || []).length;
  ck('R2 acceptance 16 pass', n === 16 && a.includes('ALL-ACCEPTANCE-PASS'), `got=${n}`);
} catch (e) { ck('R2 acceptance 16 pass', false, 'exit!=0'); }
// R2d A24 assertion in harness source
const h = fs.readFileSync('evidence/verify-u1-bxd.mjs', 'utf8');
ck('R2 A24 assertion source', h.includes("ok('A24 Dv缓存/部分二次确认"));
ck('R2 A25 assertion source', h.includes("ok('A25 H自定义元素幂等"));
ck('R2 A26 assertion source', h.includes("ok('A26 主脚本module语义可解析"));
ck('R2 A27 assertion source', h.includes("ok('A27 失败一键重试"));
ck('R2 A28 assertion source', h.includes("ok('A28 失败分类计数"));
ck('R2 A29 assertion source', h.includes("ok('A29 开始行ETA预估"));
ck('R2 A30 assertion source', h.includes("ok('A30 Dv缓存文案小时数"));
ck('R2 A31 assertion source', h.includes("ok('A31 bxD结尾复位up-btn"));
ck('R2 A32 assertion source', h.includes("ok('A32 bxD开头running守护"));
ck('R2 A33 assertion source', h.includes("ok('A33 正在处理行剩余ETA"));
ck('R2 A34 assertion source', h.includes("ok('A34 skip计数"));
ck('R2 A35 assertion source', h.includes("ok('A35 UP主关键词筛选"));
ck('R2 A36 assertion source', h.includes("ok('A36 下载腿受限计数"));
ck('R2 A37 assertion source', h.includes("ok('A37 下载腿连续受限原地冷却"));
ck('R2 A38 assertion source', h.includes("ok('A38 受限即时拉长集间"));
ck('R2 A39 assertion source', h.includes("ok('A39 UI卡片化"));
ck('R2 A40 assertion source', h.includes("ok('A40 可中断等待bx2c"));
ck('R2 A41 assertion source', h.includes("ok('A41 原地冷却倒计时"));
ck('R2 A42 assertion source', h.includes("ok('A42 集间等待前status提示"));
ck('R2 A43 assertion source', h.includes("ok('A43 取消按钮即时disable"));
ck('R2 A44 assertion source', h.includes("ok('A44 当前集行b-cur脉动高亮"));
ck('R2 A45 assertion source', h.includes("ok('A45 结束行耗时统计"));
ck('R2 A46 assertion source', h.includes("ok('A46 progress自动跟随近底"));
ck('R2 A47 assertion source', h.includes("ok('A47 多P视频Bx展开"));
ck('R2 A48 assertion source', h.includes("ok('A48 多P批量键mp"));
ck('R2 A49 assertion source', h.includes("ok('A49 Dx空列表写UI状态行"));
ck("R2 A50 assertion source", h.includes("ok('A50 batch-clear绑定守护"));
ck("R2 A51 assertion source", h.includes("ok('A51 dash video-only降级"));
ck("R2 A52 assertion source", h.includes("ok('A52 出错了message空兜底"));
ck("R2 A53 assertion source", h.includes("ok('A53 d0 playurl空data判定"));
ck("R2 A54 assertion source", h.includes("ok('A54 U空链接改INVALID_RESPONSE"));
ck("R2 A55 assertion source", h.includes("ok('A55 support_formats可选"));
ck("R2 A56 assertion source", h.includes("ok('A56 UI精简"));
ck("R2 A57 assertion source", h.includes("ok('A57 side-bar移除main撑满"));
NEW.forEach(l => ck('R2 ' + l.split(' ')[0] + ' assertion source', h.includes("ok('" + l)));
// R3 version sync
const mf = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
ck('R3 manifest 3.0.300', mf.version === '3.0.300', 'got=' + mf.version);
const rm = fs.readFileSync('README.md', 'utf8');
ck('R3 README 3.0.300', rm.includes('`3.0.300`'));
const cl = fs.readFileSync('CHANGELOG.md', 'utf8');
ck('R3 CHANGELOG 3.0.300', cl.includes('## [3.0.300]'));
// restore harness side-effect
try { execSync('git checkout -- evidence/verify-report.json', { stdio: 'pipe' }); } catch (_) {}
console.log(bad === 0 ? 'SELFCHECK-ALL-PASS' : `SELFCHECK-FAIL n=${bad}`);
process.exit(bad === 0 ? 0 : 1);
