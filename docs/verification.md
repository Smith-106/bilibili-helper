# 验证与证据

仓库内置**零网络、确定性**全链路验证门禁，本地或 GitHub Actions CI 均可一键复跑。

## 一键全量验收

```bash
npm run verify   # 串联执行 build → check → test:unit → test:evidence → package:dry
npm run package  # 生成 dist/bilibili-helper-3.1.0.zip 与 .sha256（自动校验发布包对齐）
```

各子命令也可独立执行：

```bash
npm run build         # 从 src/ 打包 3 个入口并执行跨模块导出符号静态检查 + ESM 解析检查
npm run check         # scripts/hygiene-check.mjs（语法/安全/Spec S4-S5/零Cookie/Manifest/版本同步）
npm run test:unit     # node --test tests/*.test.mjs（7 组测试套件，共 43 项）
npm run test:evidence # evidence/accept-selfcheck.mjs + sim-playurl-chain + sim-durl-panel-batch + acceptance.mjs
```

## 1. 静态卫生与安全门禁（`scripts/hygiene-check.mjs`）

- **语法与 ESM 解析**：对全部构建产物与 `ffmpeg.worker.js` 执行 `node --check`，并对主脚本执行 `node --experimental-vm-modules evidence/mod-parse-check.mjs`。
- **Spec S4 / S5 与安全禁用字面量**：强制清零 `wbi`、`mixin`、`-403`、`-401`、`访问权限不足`、`x/space/top/arc`、`csser.top`、`docs.qq.com`、`unpkg.com`、`networkErrorHandler`、`&nbsp;`、通配 `postMessage(..., "*")`、`chrome.storage.sync`。
- **零持久化 Cookie 门禁**：正则扫描全部 `document.cookie =` 语句，仅允许包含 `max-age=0` 的历史清理语句。
- **Manifest-to-Disk 与跨文件契约**：校验 MV3、HTTPS-only、显式 WAR 白名单、加固 CSP、Manifest 引用文件全部在盘上存在、跨文件常量对齐（`bilibili-helper-host`、`bilibili-helper-ext-content-script`、`bh-bridge-v1`）及 Seed 同源校验。
- **四处版本号同步**：强制校验 `package.json`、`manifest.json`、`README.md` 与 `CHANGELOG.md` 版本号完全一致。

## 2. 单元测试与端到端仿真（`tests/*.test.mjs`，43 项）

| 测试套件 | 覆盖范围 |
|----------|---------|
| `tests/filename-and-utils.test.mjs` | 模板变量替换、UTF-8 200 字节与 Emoji 安全截断、HTML 转义、扩展名推断、字节/时长格式化 |
| `tests/playurl-and-extras.test.mjs` | 真机 `bv142-playurl.json` 载荷解析、DASH 编码/音轨优选、无音频降级、弹幕 XML→ASS、CC 字幕 SRT/VTT/TXT、Bash/PowerShell CLI 安全转义与防注入 |
| `tests/mp4-muxer.test.mjs` | 合成标准 MP4（`stco`/`co64` 64-bit 收敛）与 fMP4（`moof`/`mdat` 含开放长度与加密盒拦截）无损封装与结构验证 |
| `tests/stream-fetcher-and-saver.test.mjs` | 流式 20s 停滞 Range 续传、403/410 CDN URL 热刷新独立预算、无 `ReadableStream` 回退、取消清理断点、非破坏性落盘回退 |
| `tests/batch-and-persistence.test.mjs` | 合集多 P 递归展开（真机 `season-multip-state.json` 324 条 324 唯一 cid）、三桶并账与失败单桶撤销、历史 V2 URL 白名单防 XSS 与导入导出、跨标签锁、零 Cookie 免合并与一次性清理、队列区间解析 |
| `tests/up-archive.test.mjs` | 真机 `up-list-pn1.json` 确定性派生至 39 页 1159 条全量收敛、pn1 双败 fast-fail 15min 冷却、中途 `-799` 递增退避恢复、`-352` 零重试、LRU-8 缓存淘汰 |
| `tests/shadow-dom-and-bundle-e2e.test.mjs` | 构建产物 ESM 真实沙盒加载、Shadow DOM 面板挂载、3 标签页渲染、单集备份链接声明式留存、队列选择器、`Esc` 快捷键与 `bh-bridge-v1` 同源通信校验 |

## 3. 离线回归证据与真机验收门（`evidence/`）

- **`evidence/sim-playurl-chain.mjs`（12/12 PASS）**：以真机取样 `evidence/bv142-playurl.json` 跑当前模块化 `parsePlayurlResponse` + `renderSingleTabHtml` 端到端链路，并以 `git show v3.0.299:` 为对照组复现旧版 `durl` 丢失缺陷。
- **`evidence/sim-durl-panel-batch.mjs`（10/10 PASS）**：覆盖 `durl` 面板渲染、批量多段 `durl` 落盘、同轮 `bvid|cid` 去重、跨桶记账与失败单桶撤销，对照组钉死 `v3.0.299`。
- **`evidence/acceptance.mjs`（16/16 `ALL-ACCEPTANCE-PASS`）**：
  - **R1 四腿**：view / pagelist / playurl / byte 各 **1158/1158**，risk=0（活引用 `evidence/full-*-progress.jsonl`，勿删）。
  - **R2**：`wbi`/`-403`/`-401`/`访问权限不足` 静态计数 = 0；`pn1 code=0 count=1159`；`top code=0`。
  - **R3**：`live-code-inventory` 分离校验通过。
- **`evidence/accept-selfcheck.mjs`（`SELFCHECK-ALL-PASS`）**：统一串联卫生门禁、`acceptance.mjs`、`sim-playurl-chain.mjs`、`sim-durl-panel-batch.mjs` 与 `tests/*.test.mjs`。

## 4. 发布包对齐校验（`scripts/package.mjs`）

`npm run package` 打包 `dist/bilibili-helper-3.1.0.zip` 时会自动过滤开发/测试/文档目录与 30MB 的 `ffmpeg-core.wasm`，同时向 ZIP 内写入去除 `.wasm` WAR 条目的发布版 `manifest.json`，保证安装时 Manifest 与包内文件 100% 对齐，并输出 `.sha256` 校验文件。

[← 返回文档首页](./index.md)
