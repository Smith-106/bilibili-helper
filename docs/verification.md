# 验证与证据

仓库内置**零网络、确定性**六项强制发布门禁（**G1–G6**），本地（Windows / Linux，Node.js >= 20）与 GitHub Actions CI（`.github/workflows/{ci,nightly,canary,release}.yml`）均可一键复跑。

## 一键快捷验收与全量 G1–G6 门禁

```bash
# 快捷门禁（串联 build → typecheck → check → test:unit → test:evidence → package:dry）
npm run verify

# 完整 G1–G6 发布前全量核验
npm run build && npm run typecheck && npm run check
npm run test:coverage
npm run test:evidence && node --test tests/r3-spec-contract.test.mjs
npm run test:e2e
npm run test:soak
npm run package:all && npm run lint:addons && npm run sbom
```

各子命令说明：

```bash
npm run build         # 词法/AST 确定性打包 + 3 色 DFS 环检测 + 跨模块符号校验 + V3 Source Map + 单一版本真源
npm run typecheck     # TypeScript checkJs（tsc --noEmit）静态类型检查（0 error）
npm run check         # G1：scripts/hygiene-check.mjs（语法/安全/Spec S4-S5/零 innerHTML/零 Cookie/Manifest/版本/Source Map）
npm run test:unit     # 跨平台测试运行器 scripts/run-tests.mjs（15 组测试套件，共 108 项）
npm run test:coverage # G2：全量单元测试 + 1,200+ 凭据脱敏 Fuzz + 覆盖率门禁（Line >= 85% / Branch >= 80%）
npm run test:evidence # G3：evidence/accept-selfcheck.mjs + sim-playurl-chain + sim-durl-panel-batch + acceptance.mjs
npm run test:e2e      # G4：真实 Chromium MV3 扩展 17 项 E2E 与 axe-core WCAG 2.1 AA 双主题审计
npm run test:soak     # G5：scripts/soak-1000.mjs（1,000 集长稳浸泡 + 4.5 GiB 流式 co64 验证）
npm run package:all   # G6：生成 Chrome / Edge / Firefox 三端确定性 ZIP（<= 330 KiB）与 .sha256
npm run lint:addons   # G6：Firefox MV3 产物 web-ext lint 审查（0 Error / 0 Warning / 0 Notice）
npm run sbom          # G6：生成确定性 CycloneDX 1.5 SBOM（dist/sbom.cdx.json，runtime=0）
```

## 1. G1 · 静态安全、类型与零信任卫生门禁

- **词法/AST 构建与静态类型检查**：`scripts/build.mjs` 执行完整词法扫描、顶层 ESM AST 转换、3 色 DFS 环依赖检测、跨模块符号静态验证与 V3 Source Map 输出；`tsc --noEmit` 对全仓 JS 实施 `allowJs + checkJs` 零报错校验。
- **语法与 ESM 解析（`scripts/hygiene-check.mjs`）**：对全部构建产物与 `ffmpeg.worker.js` 执行 `node --check`，并对主脚本执行 `node --experimental-vm-modules evidence/mod-parse-check.mjs`。
- **Spec S4 / S5 与零信任禁用字面量**：强制清零 `wbi`、`mixin`、`-403`、`-401`、`访问权限不足`、`x/space/top/arc`、`csser.top`、`docs.qq.com`、`unpkg.com`、`networkErrorHandler`、`&nbsp;`、通配 `postMessage(..., "*")`、`chrome.storage.sync`、`data-internals` 以及全仓 `src/` 与产物中的 `innerHTML`/`outerHTML`/`insertAdjacentHTML` 汇点。
- **零持久化 Cookie 与隔离边界契约**：扫描全部 `document.cookie =` 语句仅允许 `max-age=0` 历史清扫；校验 MAIN 适配层体积 `<= 3584 B`、一次性 `bh-port-init-v1` `MessagePort` 与同源检查、`attachShadow({ mode: 'closed' })`、生产包 `__BH_TEST_PROBE__ = false`、移除 1000ms URL 轮询。
- **Manifest-to-Disk、版本号与 Source Map 同步**：校验 MV3、HTTPS-only、Isolated World 直注、WAR `use_dynamic_url: true` 与显式白名单、4 档原生图标、加固 CSP、单源版本同步（`package.json` / `manifest.json` / `README.md` / `CHANGELOG.md` / `popup.html`，`src/` 0 硬编码版本）与 3 份合法 V3 `.js.map`。

## 2. G2 · 单元测试、脱敏 Fuzz 与覆盖率（`tests/*.test.mjs`，15 组 / 108 项）

`npm run test:coverage` 实测 **108/108 PASS**，全局行覆盖率 **98.20%**（门禁 `>= 85%`）、分支覆盖率 **85.68%**（门禁 `>= 80%`）、函数覆盖率 **91.78%**，原零覆盖模块全部清零：

| 测试套件 | 覆盖范围 |
|----------|---------|
| `tests/filename-and-utils.test.mjs` | 模板变量替换、UTF-8 200 字节与 Emoji 安全截断、HTML 转义、扩展名推断、字节/时长格式化 |
| `tests/playurl-and-extras.test.mjs` | 真机 `bv142-playurl.json` 载荷解析、DASH 编码/音轨优选、无音频降级、弹幕 XML→ASS、CC 字幕 SRT/VTT/TXT、`yt-dlp`/`aria2c`/`curl`/`ffmpeg` Bash/PowerShell CLI 安全转义 |
| `tests/mp4-muxer.test.mjs` | 标准 MP4（`stco`/`co64` 64-bit 收敛、`udta/meta/ilst` 元数据）与 fMP4（`moof`/`mdat`、64-bit `tfhd 0x000001`、开放长度与加密盒拦截）无损封装与结构验证 |
| `tests/stream-fetcher-and-saver.test.mjs` | 20s 停滞 Range `206` 续传、403/410 CDN URL 热刷新独立预算、无 `ReadableStream` 回退、取消清理断点、非破坏性落盘回退 |
| `tests/batch-and-persistence.test.mjs` | 合集多 P 递归展开（真机 `season-multip-state.json` 324 条 324 唯一 cid）、跨桶并账与失败单桶撤销、历史 V2 URL 白名单防 XSS 与导入导出、跨标签锁、零 Cookie 免合并与清理、队列区间解析 |
| `tests/up-archive.test.mjs` | 真机 `up-list-pn1.json` 确定性派生至 39 页 1159 条全量收敛、pn1 双败 fast-fail 15min 冷却、中途 `-799` 递增退避恢复、`-352` 零重试、LRU-8 缓存淘汰 |
| `tests/r3-spec-contract.test.mjs` | Spec S1–S11 现代契约回归：S6 `consecutiveFail >= 2 -> delay*3` 与 `INVALID_RESPONSE`/`VIP_ONLY` 隔离、S10 常驻 `#up-integrity` 与二次确认、40 页 `partial=true`、OPFS/Blob 租约联动、`ETag`/`If-Range` 校验、412 HTML 拦截、配额 LRU 淘汰与 `pagehide` 中止 |
| `tests/redaction-fuzz.test.mjs` | **1,200+ 组 Fuzz 向量**（400+ URL + 600+ Header/JSON/KV/编码 + 200+ Error/日志调用）验证 `SESSDATA`/`bili_jct`/`DedeUserID`/`buvid3`/`cookie`/`authorization` 等凭据 **0 泄漏** |
| `tests/p1-features.test.mjs` | 声明式 `dom.js`、六大路由适配器（`space`/`favlist`/`toview`/`cheese`）、批量纯音频、FSA 伴生包（`.nfo` + 封面 + 字幕）、MP4 `ilst` 与 IndexedDB 队列检查点 |
| `tests/p2-media-and-migration.test.mjs` | Tier-2 `>4 GiB` 流式 `co64` 合流器、64-bit `tfhd 0x000001` 与 `edts/elst` 保留、磁盘配额守卫、Schema `v0 -> v4` 迁移与失败原子回滚 |
| `tests/p2-integration.test.mjs` | 结构化事件环与 `exportDiagnosticBundle()` 840+ 向量字段级脱敏、`webext-compat.js` 跨浏览器适配、三端打包与 SBOM 集成校验 |
| `tests/shadow-dom-and-bundle-e2e.test.mjs` | 构建产物沙盒加载、Closed Shadow DOM 隔离、零 Cookie 历史清扫、`page-state-adapter.js` 一次性 `MessagePort` 同源握手与体积预算 |
| `tests/ui-bridge-and-entries.test.mjs` | `page-state-adapter`、`page-bridge`、`logger`、`panel`、`observer`、`content-script` 与 `popup` 交互及跨上下文桥接 |
| `tests/core-modules-coverage.test.mjs` & `tests/branch-coverage-boost.test.mjs` | 核心模块全覆盖补齐与深层异常分支覆盖保障 |

## 3. G3 · 离线回归证据与真机 R1/R2/R3 验收门（`evidence/`）

- **`evidence/sim-playurl-chain.mjs`（12/12 PASS）**：以真机取样 `evidence/bv142-playurl.json` 跑当前模块化 `parsePlayurlResponse` + 声明式渲染端到端链路，并以 `git show v3.0.299:` 为对照组复现旧版 `durl` 丢失缺陷。
- **`evidence/sim-durl-panel-batch.mjs`（10/10 PASS）**：覆盖 `durl` 面板渲染、批量多段 `durl` 落盘、同轮 `bvid|cid` 去重、跨桶记账与失败单桶撤销，对照组钉死 `v3.0.299`。
- **`evidence/acceptance.mjs`（16/16 `ALL-ACCEPTANCE-PASS`）**：
  - **R1 四腿**：view / pagelist / playurl / byte 各 **1158/1158**，risk=0（活引用 `evidence/full-*-progress.jsonl`，勿删）。
  - **R2**：`wbi`/`-403`/`-401`/`访问权限不足` 静态计数 = 0；`pn1 code=0 count=1159`；`top code=0`。
  - **R3**：`live-code-inventory` 分离校验与 `evidence/r3-semantics.json` 现代节拍契约通过。
- **`evidence/accept-selfcheck.mjs`（`SELFCHECK-ALL-PASS`）**：统一串联卫生门禁、`acceptance.mjs`、`sim-playurl-chain.mjs`、`sim-durl-panel-batch.mjs` 与 `tests/*.test.mjs`。

## 4. G4 · 真实 Chromium MV3 E2E 与 WCAG 2.1 AA 审计（`tests/e2e/mv3-extension.e2e.mjs`）

`npm run test:e2e` 启动真实 Chromium 加载未打包 MV3 扩展，执行 **17/17** 项实机端到端验证（并在 `finally` 中强制恢复 `__BH_TEST_PROBE__ = false` 的干净生产构建）：

- **Checks 01–06**：六大路由真实挂载（`/video/` UGC 多 P、`/bangumi/play/` 番剧、`space.bilibili.com` 空间、收藏夹 `medialist`、稍后再看 `toview`、B 站课堂 `cheese`）。
- **Check 07**：MAIN 世界穿透渗透测试（`shadowRoot === null`、测试探针不可见、`window.postMessage` 截获 0 条业务消息）。
- **Checks 08–13**：原地重渲染 100% 焦点与 `scrollTop` 保持、Roving Tabindex 键盘导航、面板作用域 `Escape`、`.bpx-state-webscreen` 网页全屏自动隐藏、Popup 9/9 `[data-pref]` 与 `<= 500ms` 主题实时同步、IndexedDB 刷新后队列检查点一键恢复与丢弃。
- **Checks 14–17**：`axe-core` WCAG 2.1 AA（`wcag2a`/`wcag2aa`/`wcag21a`/`wcag21aa`）四象限全检——Closed Shadow DOM 面板（Light / Dark）与 Popup（Light / Dark）均 **0 Critical / 0 Serious / 0 Total Violations**。

## 5. G5 · 千集长稳浸泡与 4.5 GiB 流式 `co64`（`scripts/soak-1000.mjs`）

`npm run test:soak` 输出 `SOAK-ALL-PASS`：
- **1,000 集连续批处理浸泡**：`liveBlobs=0`、`liveOpfs=0`、日志环严格封顶 `400/400`、JS 堆增长 `<= 15%`（实测 ~2.8%）。
- **4.5 GiB 流式 `co64` 合流校验**：校验 `4,831,838,740 B` 合成 MP4 的 `co64` 64-bit 偏移表与 16 字节 `mdat` `largesize`，峰值 JS 堆增量 `<= 256 MB`（实测 `< 5 MB`）。

## 6. G6 · 三端确定性打包、AMO 审查与供应链（`scripts/package.mjs` & `scripts/generate-sbom.mjs`）

- `npm run package:all` 生成 `dist/bilibili-helper-4.0.0-{chrome,edge,firefox}.zip`、对应 `.sha256` 与 `dist/firefox/`（自动剥离开发文件、`.wasm` 与 115.9 KB 死 Emscripten JS，并实施词法安全死导出裁剪），双次构建 SHA-256 逐字节一致，单包未压缩体积 `<= 330 KiB`（Chrome/Edge `336,932 B` raw / `106,227 B` zip，Firefox `337,109 B` raw / `106,311 B` zip）。
- `npm run lint:addons` 对 Firefox MV3 产物（含 `gecko >= 140.0`、`gecko_android >= 142.0` 与 `data_collection_permissions: { required: ["none"] }`）运行 `web-ext lint`，结果 **0 Error / 0 Warning / 0 Notice**。
- `npm run sbom` 生成确定性 CycloneDX 1.5 SBOM（`dist/sbom.cdx.json`，`runtime=0`）；打 `v*` 标签后由 `.github/workflows/release.yml` 自动发布 GitHub Release 并签发 **SLSA Level 2** 构建溯源证明。

[← 返回文档首页](./index.md)
