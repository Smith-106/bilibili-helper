---
kind: swarm-best-solution
schema: swarm-best-solution/1.0
role: primary
---
# Swarm Result — bilibili哔哩哔哩下载助手 顶配成熟软件级 Goal 蓝图（v3.2 → v4.0）

## Best Solution

**Path**: `biz-product-maturity` → `ux-interaction-craft` → `security-privacy-compliance` → `goal-synthesis-governance`
**Verified Score**: `0.95`（`self_score`: `0.90`；评审分项：Grounding `0.94` / Depth `0.95` / Actionability `0.94` / Coherence `0.97`）
**Iteration**: `2` of `3`
**Ant**: `ANT-2-3`

### Summary

`ANT-2-3` 在 v3.1.0 真实代码库 38 处逐行核验锚点基础上，提出了一套覆盖全部七大软件成熟度维度的 `v3.2 → v3.5 → v4.0` 顶配 `/goal` 蓝图。该方案在严格冻结 Spec S1–S11、R3 零主动风控与扩展运行时零第三方依赖的前提下，抓住了决定长期演进上限的核心耦合点：先以零依赖声明式 DOM-Builder 清零全部 `innerHTML` 并补齐 WCAG 2.1 AA 无障碍与宿主隔离，同时以 MV3 `Isolated-World-First + MessageChannel/MessagePort` 与 `mode: 'closed'` Shadow DOM 重建零信任边界，再于稳固底座上安全扩展 UP 主空间/收藏夹/稍后再看/课堂、打通 `>4GB` 真流式 `co64` 合流与刷新断点恢复，并闭环 AST + `checkJs`、真实 Playwright MV3 E2E、1000+ 脱敏 Fuzz、6 小时协议漂移哨兵及 Chrome/Edge/Firefox 三端 SBOM/SLSA 可信发版与版本化存储迁移。

### Evidence Chain

以下 38 处 `file:line` 锚点均来自 `best.json` / `ant-2-3.json` 并已核验真实文件存在性与行号：

- **业务与产品成熟度（5 处）**
  - `src/entries/seed.js:51` — `isAllowedHost()` 硬编码仅放行 `www.bilibili.com` / `bilibili.com`，静默丢弃 `manifest.json:26` 已匹配的 `space.bilibili.com`
  - `src/ui/observer.js:145` — 仅在 `/video/` 与 `/bangumi/play/` 挂载面板，阻断空间、收藏夹（`medialist`）、稍后再看（`toview`）与课堂（`cheese`）
  - `README.md:18` — 宣称一键生成 `yt-dlp / aria2c / ffmpeg` 命令，存在文档宣称漂移
  - `src/api/media-extras.js:354` — 实际仅导出 `{ aria2, curl, ffmpeg }`，缺失 `yt-dlp` 模板与安全转义
  - `src/media/mp4-muxer.js:468` — 组装 `moov` 仅含 `[mvhdCopy, vTrakCopy, aTrakCopy]`，未写入标准 MP4 `udta/meta/ilst` 元数据原子
- **UX 与无障碍工艺（7 处）**
  - `src/ui/styles.css:396` — `.bh-btn-primary` 白字配 `#fb7299` 对比度仅 `2.64:1`（邻近 `:408` `#00aeec` 仅 `2.54:1`，`:24` `--bh-text-muted: #9499a0` 白底 `2.87:1` / 浅灰底 `2.68:1`，深色模式 `#828894` 在 `#25272d` 上 `4.19:1`，均低于 WCAG 2.1 AA `4.5:1`）
  - `src/ui/styles.css:509` — 显式移除 `outline: none;` 且缺少高对比度 `:focus-visible` 焦点环
  - `src/ui/panel.js:235` — 清晰度切换、队列勾选与批量进度刷新（含 `:299`、`:319`）全量重写 `container.innerHTML`，销毁键盘焦点与列表滚动位
  - `src/ui/panel.js:872` — `document` 级全局监听 `Escape` 直接折叠面板，误伤 B 站站内弹窗与全屏退出
  - `src/popup/popup.css:13` — 仅响应系统 `@media (prefers-color-scheme: dark)`，无视用户手动选择的 `prefs.theme`
  - `src/popup/popup.html:79` — Popup 仅暴露 5/9 项偏好（缺 `batchQn`/`prefAudio`/`filenameTemplate`/`panelShow`）且缺活跃批量远程控制
  - `src/entries/seed.js:75` — 全屏隐藏规则仅覆盖原生 `:fullscreen`，未适配 B 站网页全屏（`.bpx-state-webscreen`/`.mode-webscreen`）
- **安全、隐私与 R3 合规（6 处）**
  - `src/entries/seed.js:198` — 将 291 KB 主逻辑注入 MAIN 世界并通过共享 DOM 属性 `data-internals` 传递 `nonce`、走 `window.postMessage`，存在 `document_start` 窃听/篡改暴露面
  - `src/ui/panel.js:103` — 以 `mode: 'open'` 创建 Shadow DOM，允许页面脚本读取面板结构与活跃 `blob:` 链接
  - `src/shared/logger.js:22` — 仅当整段参数以 `^https?://` 开头时调用 `redactUrl()`，句中内嵌 URL、`Error.message` 与 JSON 字符串绕过脱敏
  - `src/shared/utils.js:80` — `redactUrl` 敏感键表遗漏 `SESSDATA`、`bili_jct`、`DedeUserID`、`buvid3`、`cookie`、`authorization`、`sig`
  - `manifest.json:34` — `web_accessible_resources` 未启用 Chrome MV3 `use_dynamic_url: true`，且缺 Firefox `browser_specific_settings.gecko`
  - `evidence/r3-semantics.json:6` — 仍记录旧版 `page_gap_1500_2300`，与 v3.1.0 实际 4.5–10s 节拍漂移
- **长期稳定性与韧性（11 处）**
  - `src/download/batch-runner.js:291` — 仅保留连续失败 `>=3` 写 5 分钟冷却，缺失 Spec S6 连续失败 `>=2` 降速 `delay*3` 与 `riskState='slowdown'`
  - `src/download/batch-runner.js:502` — `startUpBatch` 拉表阶段（最多 40 页）未调用 `acquireBatchLock()`，存在多标签并发拉表风险
  - `src/ui/templates.js:297` — 完整态隐藏 `#up-integrity`，缺失 S10 常驻完整性条、「重抓完整列表」按钮与缓存/部分二次确认
  - `src/persistence/opfs-temp.js:68` — 固定 120s 删除 OPFS 临时文件
  - `src/shared/constants.js:90` — `BLOB_TTL_MS` 为 600s，与 OPFS 120s 清理形成 2–10 分钟（480s）备份链接死链窗口
  - `src/download/single-runner.js:191` — 以 `JS_MERGE_MAX=1200MB` 提前强制拆轨，使 `mp4-muxer.js` 已实现的 `>4GB co64` 路径实际不可达
  - `src/entries/content-script.js:38` — `pagehide` 未 `abort` 活跃单集/导航/批量 `AbortController`
  - `src/download/stream-fetcher.js:159` — 跨备用 CDN `Range` 续传未校验 `ETag`/`If-Range`，存在静默字节错拼风险
  - `src/api/playurl.js:304` — 未检查 HTTP 412 状态或 HTML 响应体即调用 `resp.json()`，抛原始 `SyntaxError` 丢失风控信号
  - `src/shared/storage.js:17` — 静默捕获并吞掉 `QuotaExceededError`，无告警与淘汰降级
  - `src/media/memory-guard.js:6` — 仅依赖 Chromium 私有 `performance.memory`，Firefox/Safari 失效
- **架构治理、QA 可观测性与发布运维（9 处）**
  - `scripts/build.mjs:44` — 基于顶层正则重写 ESM，缺乏 AST/循环依赖校验与外部 Source Map
  - `src/bridge/page-bridge.js:96` — 写入未在 `src/state/runtime-store.js:5` 声明的 `runtime.extBaseUrl`，暴露零静态类型检查盲区
  - `src/ui/templates.js:7` — 硬编码 `'3.1.0'`（另有 `history-store.js:113`、`popup.js:206`、`popup.html:19`、`styles.css:1` 共 5 处脱离 `hygiene-check.mjs:110` 校验）
  - `scripts/package.mjs:25` — 在剔除 `.wasm` 且默认 `useWasm: false` 的前提下，仍将约 116 KB（`115,947 B`）死 Emscripten JS 胶水打入默认 ZIP
  - `docs/architecture.md:60` — 仍记载旧键 `ep-<ssId>` / `bilibili_helper_prefs_v2` / 500 条上限，与实码 `bg-` / `bh_prefs_v31` / 5000 条漂移
  - `tests/shadow-dom-and-bundle-e2e.test.mjs:181` — 仅在 Node `vm.runInNewContext` 模拟 `seed.js`，零真实浏览器 Playwright MV3 E2E 与 `axe-core` 审计
  - `docs/KNOWLEDGE.md:13` — Spec S7 仍指向已对模块化产物失效的旧版验证脚本
  - `evidence/verify-u1-bxd.mjs:27` — 仍搜索 v3.0.x 压缩变量 `var U1=`，在 v3.1.0 上必然失效
  - `.github/workflows/ci.yml:39` — 止步于 `package:dry`，缺乏 Chrome/Edge/Firefox 多端矩阵打包、Tag 自动发版、SBOM/SLSA 与协议漂移哨兵

---

### Candidate Artifact

> 说明：以下主体严格忠实于获胜方案 `ANT-2-3`（`best.json`）；对于亚军团队（`ANT-2-4` / `ANT-2-1` / `ANT-2-2` / `ANT-1-1` / `ANT-1-5` / `ANT-2-5`）独立发现的高价值补充锚点与校准边界，已以 `【亚军补充锚点】` 显式标注，不混改原始主体结论。

#### 1. 北极星愿景（North Star Vision）

将「bilibili哔哩哔哩下载助手」从 v3.1.0 的高质量模块化个人工具，演进为对标一线科技公司长期维护标准的浏览器扩展工程标杆（`v3.2 → v3.5 → v4.0`）：以 **「产品全场景覆盖 × WCAG 2.1 AA 零侵扰交互 × MV3 零信任隔离 × R3 绝对零风控 × 极限大文件长稳可靠 × 跨浏览器可信供应链」** 六位一体为北极星，实现匿名即用、千集长稳、零密泄露、全机验可回滚。

#### 2. 七大维度 v3.1.0 实证差距矩阵

| 维度 | v3.1.0 已达成能力 | 实证剩余差距（含精确锚点） |
| :--- | :--- | :--- |
| **1. 业务与产品成熟度** | 普通投稿/多 P/合集/番剧 DASH+durl 解析、AVC/HEVC/AV1 与 Hi-Res/Dolby 选择、纯 JS MP4/fMP4 合流、队列选择器 + 暂停/继续/取消 + EWMA ETA、History V2、单集封面/弹幕 XML→ASS/CC 字幕与 Bash/PowerShell CLI | ① 宿主与路由双重锁死（`seed.js:51`、`utils.js:90`、`observer.js:145`），不支持 `space.bilibili.com`、收藏夹（`medialist`）、稍后再看（`toview`）与课堂（`cheese`）；② `README.md:18` 宣称 `yt-dlp` 与 `media-extras.js:354` 实码漂移；③ 缺批量纯音频提取、批量伴生包（封面+ASS+SRT/VTT+`.nfo`）与 MP4 `udta/meta/ilst` 标签写入（`mp4-muxer.js:468`）。 |
| **2. UX 与无障碍工艺** | Shadow DOM 隔离、Light/Dark/Auto 主题、3-Tab IA、悬浮胶囊、IME 安全搜索、`prefers-reduced-motion` | ① 色彩对比度多处不达标 WCAG 2.1 AA（`styles.css:396` `#fb7299` 2.64:1、`:408` `#00aeec` 2.54:1、`:24` `#9499a0` 2.87/2.68:1、深色 4.19:1）且 `:509` 去 `outline` 缺 `:focus-visible`；② `panel.js:235/299/319` 全量 `innerHTML` 销毁焦点与滚动位，缺 `role="tabpanel"` 与 roving tabindex；③ `panel.js:872` 全局 `Escape` 劫持宿主弹窗/全屏，`seed.js:75` 未隐藏网页全屏；④ `popup.css:13` 忽略 `prefs.theme`，`popup.html:79` 仅露 5/9 偏好且缺批量远程控制。 |
| **3. 安全、隐私与 R3 合规** | MV3 HTTPS-only、显式 WAR、加固 CSP、零持久化 Cookie、`bh-bridge-v1` 同源+nonce、零 `wbi`/`mixin`/`-403`/`-401`/远端 CDN | ① `seed.js:198` 将 291 KB 主逻辑放 MAIN 世界并以 DOM `data-internals` 传 nonce、`window.postMessage` 桥接，且 `panel.js:103` 为 `mode: 'open'` Shadow DOM；② `logger.js:22` 内嵌 URL 脱敏绕过，`utils.js:80` 遗漏 `SESSDATA`/`bili_jct`/`DedeUserID`/`buvid3`/`cookie`/`authorization`；③ `panel.js` 6 处 + `popup.js` 1 处 `innerHTML` 触碰 AMO 严审红线，`manifest.json:34` 缺 `use_dynamic_url: true` 与 Gecko 配置；④ `r3-semantics.json:6` 与 `KNOWLEDGE.md:13` S7 契约漂移。 |
| **4. 长期稳定性与韧性** | 纯 JS MP4/fMP4 合流、20s 停滞 Range 续传 + 403/410 CDN 切源与热刷新、Web Locks 互斥、bfcache 钩子 | ① S6/S10 回归：`batch-runner.js:291` 缺连续失败 `>=2` 降速 `delay*3` 与 `slowdown`，`:502` `startUpBatch` 拉表缺跨标签锁，`templates.js:297` 隐藏完整态 `#up-integrity` 且缺重抓/二次确认；② OPFS 120s（`opfs-temp.js:68`）vs Blob 600s（`constants.js:90`）形成 480s 死链窗；③ `single-runner.js:191` 1200MB 截断使 `>4GB co64` 不可达；④ `content-script.js:38` `pagehide` 未 `abort` 活跃流、`stream-fetcher.js:159` 缺 `ETag`/`If-Range`、`playurl.js:304` 未拦 412 HTML、`storage.js:17` 吞配额异常、`memory-guard.js:6` 仅 Chromium、缺刷新可恢复队列检查点。**【亚军补充锚点】** `ANT-2-4` 额外定位 `batch-runner.js:291/298` 失败 1–2 次直接 `continue` 跳过集间休眠、`up-archive.js:199` 40 页截断仍置 `partial=false`、`stream-fetcher.js:315` `Uint8Array` 无 OOM catch、`mp4-muxer.js:179` 拒 `tfhd 0x000001`；`ANT-1-5` 定位 `panel.js:396` 单集未传热刷新回调。 |
| **5. 架构与可维护性** | 38 个 ES Module 分层、零依赖确定性 `build.mjs`、`hygiene-check.mjs` | ① `build.mjs:44` 纯正则打包缺 AST/循环依赖告警与 Source Map；② 零 `checkJs` 类型门禁，实码已出现 `page-bridge.js:96` 写入未声明的 `runtime.extBaseUrl`；③ 5 处源码硬编码 `'3.1.0'`（`templates.js:7` 等）、`package.mjs:25` 含 ~116 KB 死 Emscripten JS、`docs/architecture.md:60` 键名与上限漂移。**【亚军补充锚点】** `ANT-2-4` 额外指出 `observer.js:250` 1000ms 轮询与 `page-data.js:129` 全局 `XMLHttpRequest` 覆写；`ANT-1-1` 指出大表挤占 `localStorage` 配额需迁往 IDB。 |
| **6. 质量、测试与可观测性** | 43 项 `node:test`、16 项 `acceptance.mjs`、12+10 项离线仿真、Node 20/22 CI | ① `shadow-dom-and-bundle-e2e.test.mjs:181` 仅 Node `vm` 模拟，零真实 Chromium Playwright MV3 E2E、零 `axe-core`、零覆盖率门槛；② 核心 UI/入口/持久化模块零直测（`ANT-2-3` 列 8 个核心模块；**【亚军补充锚点】** `ANT-2-4`/`ANT-2-5` 实查全仓为 **14/35** 个 `src/*.js` 零单测，计入 active evidence 仍有 **13/35**）；③ `logger.js` 纯文本无结构化事件与脱敏诊断包，无 1000 集/>4GB Soak 与 6h 协议漂移哨兵，`verify-u1-bxd.mjs:27` 失效。 |
| **7. 发布运维与生命周期** | 确定性固定时间戳 ZIP + SHA-256、CI 自动 `verify` | ① `.github/workflows/ci.yml:39` 止步 `package:dry`，缺 Chrome/Edge/Firefox 三端打包（`gecko` + 无 FSA 降级）与 Tag 自动 Release；② 缺 CycloneDX SBOM、SLSA Level 2 Attestation、CWS/AMO 预检、版本化存储迁移器（`v3.1→v3.2→v4.0`）、灰度放量与 15 分钟回滚 SOP。**【亚军补充锚点】** `ANT-2-5` 指出 `manifest.json:6` 16/48/128 复用单张 `icon.png` 与 Firefox `data_collection_permissions`；`ANT-2-4` 指出 CI 缺 Windows 矩阵。 |

#### 3. 不可妥协红线（Guardrails：Spec S1–S11、R3 与 MV3 零信任）

1. **Spec S1 列表腿零抛错**：任何列表源（UP 投稿/收藏夹/稍后再看/空间/课堂）失败一律降级 `partial`/`cached`/`cool` 返回，绝不向上 `throw`。
2. **Spec S2 & S9 禁单条回填与无效换桶**：永久禁止 `x/space/top/arc` 回填批量队列；无第二完整列表桶不搞换接口 failover。
3. **Spec S3 冷却与退避红线**：首屏 `pn1` 双败 fast-fail（最多重试 1 次约 12s）后写 15 分钟冷却（期间零请求）；中途分页最多 4 次递增退避（20/26/32/38s）+ 自适应放慢（+2s/次，上限 +6s）+ 逐页增量缓存。
4. **Spec S4 零登录前置与显式边界**：普通/合集/多 P/UP 匿名可用；全仓零 `-403`/`-401`/`访问权限不足`/`需要登录` 静态前置逻辑（个人收藏夹/稍后再看仅作按需独立入口，在用户主动停留对应页面时温和提示，绝不影响匿名核心链路）。
5. **Spec S5 零 WBI 签名**：坚持 legacy `x/player/playurl` 与 `x/space/arc/search`，全仓静态清零 `wbi`/`mixin`。
6. **Spec S6 & R3 风控节奏冻结**：起步 2–3s、页间隔 4.5–10s + 自适应放慢、`t>=40` 页上限、`bvid` 去重、`-352` 零重试、严格单集单流串行（`maxInflight===1`）、每集 `delay+jitter`、恢复连续失败 `>=2` 降速 `delay*3`（`riskState='slowdown'`）与 `>=3` 触发 5 分钟冷却、跨标签锁覆盖拉表 + 下载全周期。
7. **Spec S7 现代化验证门**：以 `npm run verify`（含现代化的 S1–S11 契约套件、Playwright MV3 E2E、`axe-core`、覆盖率门禁与 `acceptance.mjs` 16 项真机样本）替代失效旧脚本，全绿方可发版。
8. **Spec S8 / S10 / S11 卫生、自证与分 P 粒度**：保持仓库卫生；恢复常驻 `#up-integrity` 条（预期/实际/缺/状态/缓存时间 + 重抓完整列表按钮）与缓存/部分二次确认；全入口展开至可播放分 P 粒度（`videoData.pages > ep.pages > availableVideoList > pagelist`）。
9. **MV3 零信任、隐私与零运行时依赖**：零持久化 `document.cookie` 写入；零远端脚本/CDN/遥测上报；零 `innerHTML` 汇点；零未脱敏凭证出现在日志/诊断包；HTTPS-only + 显式 WAR（`use_dynamic_url: true`）+ 加固 CSP（禁用 `wasm-unsafe-eval`）；扩展运行时严格 **0 第三方依赖**（开发/CI 工具隔离于 `devDependencies`）。

#### 4. 分阶段里程碑路线图（P0 / P1 / P2）

- **P0 · `v3.2.0` 架构底座、回归清零与合规加固（周期 2–3 周）**
  - **稳定性与 S6/S10 回归清零**：恢复 `batch-runner.js` 连续失败 `>=2` 降速 `delay*3` 与 `riskState='slowdown'`（同步修复 `:291/:298` 失败 1–2 次跳过休眠）；`startUpBatch` 拉表接入 `acquireBatchLock()`；修复 `up-archive.js:199` 40 页截断 `partial=true` 语义；恢复 S10 常驻 `#up-integrity` 条、重抓按钮与缓存/部分二次确认；对齐 OPFS 引用计数与 Blob 600s TTL 消灭 480s 死链；`pagehide` 统一 `abort` 活跃流；`stream-fetcher.js` 增加 `ETag`/`If-Range` 校验与 `Uint8Array` OOM 回退；`playurl.js` 拦截 HTTP 412 HTML；`storage.js` 处理 `QuotaExceededError` 告警/LRU 降级；补齐 `panel.js:396` 单集热刷新回调与错误分类隔离单集 `INVALID_RESPONSE`。
  - **脱敏与安全紧急封堵**：升级 `logger.js` + `utils.js` 全文内嵌 URL 与 `SESSDATA`/`bili_jct`/`DedeUserID`/`buvid3`/`cookie`/`authorization` 双层脱敏并上线 1000+ Fuzz 单测；WAR 启用 `use_dynamic_url: true`；剔除默认发布 ZIP 中 `115,947 B` 死 Emscripten JS 胶水（实际净减约 `25.8%` raw / `24.1%` deflated）。
  - **工程治理与契约同步**：落地 `tsconfig.json` (`allowJs` + `checkJs`) 修复 `runtime.extBaseUrl`；升级 `scripts/build.mjs` 为 AST 校验 + 循环依赖检测 + 外部 Source Map + 单一 `__APP_VERSION__` 注入清零 5 处硬编码版本；以现代化 `tests/r3-spec-contract.test.mjs` 替代失效 `verify-u1-bxd.mjs`，对齐 `r3-semantics.json`、`KNOWLEDGE.md`、`architecture.md` 与 `README.md`（补齐 `yt-dlp` 导出）。
  - **退出准入**：`npm run verify` + `tsc --noEmit` 0 errors；S6/S10/OPFS-Blob/412/ETag 均有自动化回归；1000 组脱敏 Fuzz 泄漏 = 0；发布 ZIP 净减 `>= 100 KB` 且 0 死代码；版本号与文档漂移清零。
- **P1 · `v3.5.0` MV3 零信任隔离 × WCAG 2.1 AA 交互重塑 × 全场景产品扩展（周期 4–5 周）**
  - **零信任重构**：UI/状态/网络/纯 JS Muxer/批量引擎迁入 MV3 Isolated World；MAIN 世界收缩为 `<= 3.5 KB` 只读 `page-state-adapter.js` + 一次性 `MessageChannel/MessagePort` 通信（废除 DOM `data-internals` nonce 与 `window.postMessage` 业务面）；启用 `mode: 'closed'` Shadow DOM（配测试构建受控探针）。
  - **WCAG 2.1 AA 交互工艺**：编写零依赖声明式 `src/ui/dom.js` 清零全部 `innerHTML`（6 处 `panel.js` + 1 处 `popup.js`），实现 100% 焦点/滚动保持与 `aria-live="polite"`；重构语义色板全色对 `>= 4.5:1`（推荐采用亚军 `ANT-2-1` 验证过的 `#c81e5a` 5.54:1 或 `ANT-2-4` `#c8235d` 5.5:1 替代 `#c93b6b` 4.86:1 以留足裕度）与 `:focus-visible` 焦点环；修复 `Escape` 作用域与 `.bpx-state-webscreen`/`.mode-webscreen` 网页全屏隐藏；Popup 同步 `prefs.theme`、9/9 偏好与批量暂停/继续/取消远程控制；替换 `observer.js:250` 1000ms 轮询为事件驱动导航监听。
  - **产品与测试跃迁**：接入 `space.bilibili.com`、收藏夹、稍后再看、课堂 4 类新入口（统一受 S1–S11/R3 管控）；新增批量纯音频提取、FSA 门控下的伴生媒体打包（封面+ASS+SRT/VTT+`.nfo`）、MP4 `udta/meta/ilst` 标签写入、IndexedDB 跨刷新队列恢复检查点；上线真实 Chromium Playwright MV3 E2E + `axe-core`（0 Critical/Serious），全仓补齐全部 14/35 零测模块至行覆盖 `>= 85%` / 分支 `>= 80%`。
  - **退出准入**：MAIN 适配层 `<= 3.5 KB`、0 `innerHTML`、0 DOM nonce；Playwright + `axe-core` 0 Critical/Serious；6 类入口通过 S1–S11/R3 验证；覆盖率达标。
- **P2 · `v4.0.0` >4GB 流式合流 × 跨浏览器可信供应链 × 自治可观测运维（周期 3–4 周）**
  - **极限媒体与跨端内存**：基于 FSA/OPFS 实现分块流式 `co64` 合流器（支持 `>= 4.5 GB` 无损封装、峰值 JS 堆增量 `<= 256 MB`，并补齐 `tfhd base-data-offset` 与 `edts`/`elst`）；以 `navigator.storage.estimate()` + 背压替代 Chromium 私有 `performance.memory`。
  - **结构化可观测与长稳防线**：结构化环形事件日志 + 一键导出脱敏诊断包 `bh-diagnostic.json`；1000 集 + 4.5 GB Soak 压测门禁（堆增长 `<= 15%`、0 孤儿句柄）；GitHub Actions 每 6 小时轻量只读协议漂移哨兵。
  - **跨浏览器可信发版**：Chrome / Edge / Firefox（含 `browser_specific_settings.gecko`、`data_collection_permissions`、分尺寸 16/32/48/128 图标与 `web-ext lint`）三端确定性打包；Linux + Windows CI 矩阵、Tag 自动发版、CycloneDX SBOM + SLSA Level 2 Attestation、版本化存储迁移器（`v3.1 → v3.2 → v4.0` 含备份回滚）及 Canary → 10% → 50% → 100% 灰度与 15 分钟回滚 SOP。
  - **退出准入**：4.5 GB 流式 `co64` 通过 Box/`ffprobe` 校验且堆增量 `<= 256 MB`；1000 集 Soak 全绿；三端包双构 SHA-256 逐字节一致 + `web-ext lint` 0 Error + SBOM/SLSA 与迁移单测全绿。

#### 5. Baseline → Target 量化 SLO / KPI 表（18 项）

| 维度 | 指标 | v3.1.0 实证基线 | Target SLO | 机器验证方法 |
| :--- | :--- | :--- | :--- | :--- |
| 产品成熟度 | B 站核心场景入口覆盖数 | 2 类（`/video/`, `/bangumi/play/`） | 6 类（+space/收藏夹/稍后再看/课堂） | Playwright MV3 路由矩阵 E2E 断言 6/6 |
| 产品成熟度 | 产品能力与文档一致性 | 缺 `yt-dlp`、MP4 `ilst`、批量伴生/纯音频 | 0 宣称漂移；4 项能力全支持 | `node:test` 校验 CLI 4 工具、MP4 Box 与 NFO Schema |
| UX 与无障碍 | WCAG 2.1 AA 对比度 | 最低 2.54:1 / 2.64:1 / 2.68:1 | 全界面（浅/深）`>= 4.5:1`（大字/图标 `>= 3:1`） | Playwright + `axe-core` 0 Critical/Serious + Token 单测 |
| UX 与无障碍 | 焦点/滚动保持率 & Esc 零误触 | 0%（`innerHTML` 毁焦点；全局 Esc 误关） | 100% 保持；宿主 Esc 误触 = 0% | Playwright 键盘导航与宿主弹窗 Esc E2E |
| UX 与无障碍 | Popup 偏好与主题覆盖一致率 | 5/9（55.6%）；主题覆写同步 = 0% | 9/9（100%）+ 实时主题 + 批量远程控 | Playwright Popup 联调同步延迟 `<= 200ms` |
| 安全与隐私 | MAIN 注入攻击面与 DOM 暴露 | 291 KB MAIN + DOM nonce + open Shadow | MAIN `<= 3.5 KB`；0 DOM nonce；MessagePort；closed Shadow | `hygiene-check.mjs` + Playwright 页面脚本渗透探测 |
| 安全与隐私 | `innerHTML` 汇点数量 | 6 处（`panel.js`）+ 1 处（`popup.js`） | 0 处（全仓清零 HTML 注入汇点） | `hygiene-check.mjs` 正则门禁 + `web-ext lint` |
| 安全与隐私 | 日志与诊断包凭证脱敏漏检率 | 内嵌 URL 与 `SESSDATA`/`bili_jct` 绕过 | 0% 漏检（1000+ Fuzz 100% 脱敏） | `tests/redaction-fuzz.test.mjs` |
| 稳定性与韧性 | Spec S6/S10 合规率 & 主动风控率 | 4 项回归（缺 `delay*3`/拉表锁/完整性条/确认） | 100% S1–S11 清零；主动风控率 = 0% | `tests/r3-spec-contract.test.mjs` + `acceptance.mjs` (16/16) |
| 稳定性与韧性 | OPFS/Blob 备份链接死链率 | 2–10 分钟窗 100% 死链（120s vs 600s） | 0% 死链（引用计数对齐 600s，释放 `<=5s` 回收） | `tests/opfs-blob-lifecycle.test.mjs` 虚拟时钟断言 |
| 稳定性与韧性 | 单文件无损合流上限与峰值堆 | 硬截断 1200 MB（`co64` 不可达） | `>= 4.5 GB` 真流式 `co64`；峰值堆增量 `<= 256 MB` | `tests/streaming-muxer-soak.mjs` 4.5 GB 校验 + `heapUsed` |
| 稳定性与韧性 | 跨 CDN Range 损坏 & 412 崩溃 | 无 `ETag`/`If-Range`；412 抛 `SyntaxError` | 0% 静默拼错；0% 412 未捕获异常 | `stream-fetcher` & `playurl` 412/ETag 故障注入单测 |
| 稳定性与韧性 | 页面刷新后批量队列恢复率 | 0%（仅 cid 账本，丢队列与筛选） | `>= 99%`（IndexedDB 检查点一键恢复） | Playwright 中途 `reload` E2E 断言零丢集/零重复 |
| 架构与可维护性 | 静态类型与构建确定性 | 0 类型检查（`extBaseUrl` 漏声明）；无 `.map` | `tsc --noEmit` 0 errors；AST 0 环依赖 + `.map` + 字节复现 | `npm run typecheck && npm run build` 双构哈希比对 |
| 架构与可维护性 | 版本单源与死资产清理 | 5 处硬编码；~116 KB 死 JS；3 处文档漂移 | 1 处真源；0 B 死代码（raw `<= 330 KB`）；0 漂移 | `hygiene-check.mjs` + ZIP 白名单审计 |
| 质量与可观测性 | 测试覆盖率与 E2E 深度 | 43 单测；14/35 模块 0 测；0 真实 E2E | 行 `>= 85%`、分支 `>= 80%`（0 零测模块）；`>= 15` E2E | `node --test --experimental-test-coverage` + Playwright |
| 质量与可观测性 | 长稳压测与协议漂移 MTTD | 无 Soak；人工报障 MTTD 数天至数周 | 1000 集 Soak 0 泄漏；哨兵 MTTD `<= 6h` | `scripts/soak-1000.mjs` + 6h 只读 Canary Workflow |
| 发布与运维 | 跨浏览器与供应链可信发版 | 仅 Chrome 手工包；0 SBOM/SLSA；无回滚 | Chrome/Edge/Firefox + `web-ext lint` 0 Error + SBOM/SLSA L2 + `<15min` 回滚 | `release.yml` + `gh attestation verify` + 迁移单测 |

> **【亚军补充治理项】** 落地实施时建议吸收 `ANT-2-2` 的 **30 天错误预算**（R3/脱敏/隐私为 0 预算硬红线，常规下载完成率错误预算 0.5%，连续 2 次 Nightly Soak 不达标冻结发版窗口）与三层 CI 分频（PR 离线确定性 `<= 150s` / Nightly 浸泡 / 6h 只读 Canary）。

#### 6. 跨维度架构权衡决策（7 项核心 Trade-offs）

| 权衡轴 | 最终架构决策 | 否决的替代方案及原因 |
| :--- | :--- | :--- |
| **1. 全场景扩张 vs R3 防风控与零登录** | 按需独立数据源适配器 + 统一全局令牌桶/跨标签锁 + 伴生媒体零预拉（默认关闭，开启后串行并入单集节拍，且批量 Sidecar 仅在 FSA 目录授权态开放防弹窗风暴） | 页面加载自动预抓或并发拉取多集（直接击穿 R3 阈值并扩大匿名故障面） |
| **2. MV3 零信任隔离 vs MAIN 页面状态读取** | 97% 业务迁入 Isolated World（直享 `chrome.storage.local`）；MAIN 仅留 `<3 KB` 只读 `page-state-adapter.js` + `seed` 一次性 `MessageChannel/MessagePort` 私有通信 | 291 KB 业务留 MAIN 世界或仅加长 DOM nonce（防不住 `document_start` 窃听） |
| **3. 声明式无 `innerHTML` vs 零运行时依赖** | 自研约 180 行零依赖 `src/ui/dom.js`（`h()` + keyed `patchChildren()`），同步消除焦点丢失与 AMO 告警 | 引入 React/Preact/Lit（增加供应链与包体）或保留 `innerHTML`（阻断 AMO 审核） |
| **4. AST 打包 + `checkJs` vs 零运行时依赖** | 严格隔离「扩展运行时 0 依赖」与「开发/CI 锁版本 `devDependencies`（`typescript` 仅 `--noEmit` + AST 校验打包与外部 `.map`）」 | 全仓改 `.ts` 重编译链（破坏 `node --test` 零转译体验）或维持脆弱正则打包 |
| **5. `>4GB` 真流式 `co64` vs RAM 与 Firefox 无 FSA** | 三级确定性管线：① `<=512 MB` 内存零拷贝；② `>512 MB` 至 `>4 GB` 走 FSA/OPFS 分块流式重组 `moov(co64)`（峰值 RAM `<= 256 MB`）；③ 无 FSA/配额不足则依据 `storage.estimate()` 提前提示并无损流式分轨 | 盲调 `JS_MERGE_MAX` 至 4 GB（触发 V8 OOM）或维持 1200 MB 截断（`co64` 死代码） |
| **6. `mode: 'closed'` Shadow DOM vs Playwright/axe 可测性** | 迁入 Isolated World 后启用 `mode: 'closed'` 防页面脚本遍历，同时在测试构建下于 Isolated World 暴露只读探针供 Playwright 与 `axe-core` 验证，生产包零暴露 | MAIN 世界维持 `mode: 'open'`（暴露 `blob:` 与历史）或无探针盲关 `closed` 致不可测 |
| **7. 一键诊断包排错 vs 零遥测隐私合规** | 100% 本地离线可观测 + 结构化环形事件库 + 用户主动导出 `bh-diagnostic.json`，由正则+URL+Header 三重强制脱敏与 1000+ Fuzz 门禁守零泄漏 | 接入远端 Sentry 上报（违背零遥测承诺）或保留易绕过纯文本日志 |

#### 7. 机器可验证验收门禁（G1–G6）

1. **`G1-Static-Security-Hygiene`**：`npm run build && npm run typecheck && npm run check` → `exit 0`（0 TS 错、0 `innerHTML`、0 硬编码版本、0 禁用字面量、MAIN `<= 3584 bytes`、`use_dynamic_url=true`）。
2. **`G2-Unit-Coverage-Redaction-Fuzz`**：`node --test --experimental-test-coverage tests/*.test.mjs` → `exit 0`（`fail=0`、全局行 `>= 85%`、分支 `>= 80%`、原零覆盖模块全清零且 `>= 75%`、1000+ 脱敏 Fuzz 泄漏 = 0）。
3. **`G3-R3-Spec-And-Evidence-Regression`**：`npm run test:evidence && node --test tests/r3-spec-contract.test.mjs` → `exit 0`（`ALL-ACCEPTANCE-PASS` 16/16、`ALL SIM CHECKS PASS` 12/12、`ALL DURL CHECKS PASS` 10/10、S1–S11 回归 100% 绿灯）。
4. **`G4-Real-Browser-MV3-E2E-And-A11y`**：`npm run test:e2e` → `exit 0`（真实 Chromium 6 类入口 + `MessagePort` 隔离渗透 + 焦点/Esc/Popup/刷新恢复 + `axe-core` 0 Critical/Serious）。
5. **`G5-Soak-And-4GB-Streaming-Mux`**：`npm run test:soak` → `exit 0`（1000 集 0 异常/0 Blob·OPFS 孤儿/堆增长 `<= 15%` + 4.5 GB 流式 `co64` 合法 MP4/峰值堆增量 `<= 256 MB`）。
6. **`G6-MultiBrowser-SupplyChain-Package`**：`npm run package:all && npm run lint:addons` → `exit 0`（Chrome/Edge/Firefox 三包双构 SHA-256 逐字节一致、0 B 死 Emscripten JS、raw `<= 330 KB`、`web-ext lint` 0 Error、CycloneDX SBOM + 存储迁移 `v3.1→v4.0` 全绿）。

#### 8. 可直接复制投入 `/goal` 执行的最终指令文本

> 主体保留 `ANT-2-3` 完整结构，并已无缝整合亚军核实的高价值精确锚点（`batch-runner.js:291/298`、`up-archive.js:199`、`stream-fetcher.js:315`、`observer.js:250`、`mp4-muxer.js:179`、`panel.js:396`、14/35 未测模块全清零、`#c81e5a` 5.54:1 色值与 `25.8%` / `<= 330 KB` 真实包体预算），可直接复制执行：

```markdown
# Goal: bilibili哔哩哔哩下载助手 v3.2 → v4.0 顶级成熟软件演进蓝图

## 1. 北极星愿景
在严格守护 v3.1.0 全部核心成果与零风控（R3 / Spec S1–S11）红线的前提下，将「bilibili哔哩哔哩下载助手」升级为对标一线科技公司长期维护标准的跨浏览器 Manifest V3 扩展标杆：
- **产品全场景交付**：从 `/video/` 与 `/bangumi/play/` 扩展至 UP 主空间（`space.bilibili.com`）、收藏夹、稍后再看与课堂，补齐 `yt-dlp` CLI、MP4 `udta/meta/ilst` 原生标签、批量纯音频提取与 FSA 门控下的 Kodi/Plex 伴生包（封面+ASS+SRT/VTT+`.nfo`）。
- **WCAG 2.1 AA 零侵扰交互**：彻底清除全部 `innerHTML`（6 处 `panel.js` + 1 处 `popup.js`）实现零焦点丢失/零滚动跳顶的声明式 UI，所有色彩对比度 >= 4.5:1（主色取 `#c81e5a` 5.54:1 等高裕度 Token），修复全局 `Escape` 劫持、网页全屏遮挡与 `observer.js:250` 1000ms 轮询，补齐 Popup 主题与 9/9 全偏好及批量远程控制。
- **MV3 零信任隔离与零泄露**：核心逻辑迁入 Isolated World，MAIN 世界收缩为 <=3.5KB 只读状态适配层并通过 `MessageChannel/MessagePort` 私有通信，启用 `mode: 'closed'` Shadow DOM 与 `use_dynamic_url: true`，建立 1000+ Fuzz 门禁的全文脱敏诊断体系。
- **极限长稳与可信供应链**：修复 S6/S10 回归、OPFS 120s/Blob 600s 死链、412 HTML、ETag 续传与 40 页截断误判，打通 >4GB 真流式 `co64` 合流与刷新断点恢复；落地 AST 打包 + `checkJs` + 真实 Playwright MV3 E2E + 6h 协议漂移哨兵 + Chrome/Edge/Firefox 三端 SBOM/SLSA 发布与回滚体系。

## 2. 不可妥协红线（Guardrails）
1. **Spec S1–S11 & R3 绝对冻结**：零 `wbi`/`mixin`、零 `-403`/`-401`/`访问权限不足`、零 `x/space/top/arc` 批量兜底、列表零 throw、pn1 双败 15min 冷却、中途 4 次递增退避 + 自适应放慢、`-352` 零重试、严格单流串行（`maxInflight===1`）、恢复 `consecutiveFail>=2 -> delay*3`（且修复 fail 1–2 跳过休眠与隔离单集 `INVALID_RESPONSE`）与 S10 常驻 `#up-integrity` 完整性条 + 缓存二次确认、全入口展开至分 P 粒度。
2. **隐私与安全零妥协**：零持久化 `document.cookie` 写入；零远端脚本/CDN/遥测上报；零 `innerHTML`；HTTPS-only + 显式 WAR + 加固 CSP；日志/诊断包 0 凭证泄露（0 预算硬红线）。
3. **零运行时第三方依赖**：扩展最终打包产物不引入任何第三方运行时框架或远程依赖（开发期类型检查与测试工具严格隔离在 `devDependencies`）。

## 3. 分阶段里程碑（严禁单次大重写，按阶段独立验证交付）
### P0 · v3.2.0 架构底座、回归清零与合规加固
- **稳定性修复**：补齐 S6 `consecutiveFail>=2 -> delay*3`、`riskState='slowdown'` 与修复 `batch-runner.js:291/298` 失败跳过集间休眠（并隔离单集 `INVALID_RESPONSE` 不误熔断）；`startUpBatch` 拉表接入 `acquireBatchLock()`；修复 `up-archive.js:199` 满 40 页截断未置 `partial=true`；恢复 S10 常驻 `#up-integrity` 条、重抓按钮与缓存二次确认；OPFS 引用计数对齐 600s Blob TTL；`pagehide` 统一 `abort` 进行中请求；`stream-fetcher` 增加 `ETag`/`If-Range` 校验与 `:315` `Uint8Array` OOM 回退 `Blob(chunks)`；`playurl.js` 拦截 HTTP 412 HTML；`panel.js:396` 单集补齐热刷新回调；`storage.js` 增加 `QuotaExceededError` 告警与 LRU 淘汰/IDB 降级。
- **安全与卫生**：`logger.js` + `utils.js` 升级全文内嵌 URL 与 `SESSDATA`/`bili_jct`/`DedeUserID`/`buvid3`/`cookie`/`authorization` 强制脱敏并配 1000+ Fuzz 测试；WAR 启用 `use_dynamic_url: true`；从发布 ZIP 移除 115.9 KB 死 Emscripten JS（未压缩包体降至 <=330 KB，净减 ~25.8% raw）并补齐 16/32/48/128 独立图标。
- **工程与契约**：落地 `tsconfig.json` (`checkJs`) 修复未声明属性 `runtime.extBaseUrl`；升级 `scripts/build.mjs` 为 AST 校验 + 循环依赖检测 + 外部 Source Map + 单一 `__APP_VERSION__` 注入清零 5 处硬编码版本；以 `tests/r3-spec-contract.test.mjs` 替代失效 `verify-u1-bxd.mjs`，对齐 `r3-semantics.json`/`KNOWLEDGE.md`/`architecture.md`/`README.md` 并补齐 `yt-dlp` 导出。

### P1 · v3.5.0 零信任 MV3 隔离 × WCAG 2.1 AA 交互 × 产品全场景扩展
- **零信任重构**：UI/状态/网络/合流/批量迁入 MV3 Isolated World；MAIN 世界仅留 <=3.5KB 只读适配层 + 一次性 `MessageChannel/MessagePort` 通信（废除 DOM `data-internals` nonce 与 `window.postMessage` 业务面）；启用 `mode: 'closed'` Shadow DOM（配测试构建受控探针）。
- **无障碍与交互工艺**：以零依赖声明式 `src/ui/dom.js` 清零全部 `innerHTML`，保障 100% 焦点与滚动位置不丢失；重设计 WCAG AA 色彩 Token（全色对 >= 4.5:1，主按钮 `#c81e5a` 5.54:1）与 `:focus-visible` 焦点环；修复 `Escape` 作用域、`.bpx-state-webscreen` 网页全屏隐藏与 `observer.js:250` 1000ms 轮询；Popup 对齐 `prefs.theme`、9/9 偏好与批量暂停/继续/取消远程控制。
- **产品与测试跃迁**：接入 `space.bilibili.com`、收藏夹、稍后再看、课堂 4 类新入口（全受统一 S1–S11/R3 管控）；新增批量纯音频提取、FSA 门控批量伴生媒体（封面+ASS+SRT/VTT+`.nfo`）、MP4 `udta/meta/ilst` 标签写入、IndexedDB 跨刷新队列恢复与大表迁移（`localStorage < 32KB`）；上线真实 Chromium Playwright MV3 E2E + `axe-core`（0 Critical/Serious），全仓补齐全部 14/35 零测模块至行覆盖 >=85% / 分支 >=80%。

### P2 · v4.0.0 >4GB 流式合流 × 跨浏览器供应链 × 自治运维
- **极限媒体与跨端内存**：实现基于 FSA/OPFS 的分块流式 `co64` 合流器（支持 >=4.5GB 无损封装、峰值 JS 堆增量 <=256MB，并补齐 `mp4-muxer.js:179` `tfhd base-data-offset` 与 `edts`/`elst`），用 `navigator.storage.estimate()` + 背压取代 Chromium 私有 `performance.memory`。
- **可观测与长稳防线**：结构化环形事件日志 + 一键导出脱敏诊断包 `bh-diagnostic.json`；三层 CI 分频（PR 离线确定性 <=150s / Nightly 1000 集 + 4.5GB Soak / 每 6 小时只读协议漂移哨兵）+ 30 天错误预算治理。
- **跨浏览器可信发版**：Chrome / Edge / Firefox（含 `gecko` + `data_collection_permissions` + `web-ext lint`）三端确定性打包、Linux + Windows CI 矩阵、Tag 自动发版、CycloneDX SBOM + SLSA Level 2 Attestation、版本化存储迁移器（`v3.1→v3.2→v4.0` 含降级安全备份）与 Canary→10%→50%→100% 灰度/15 分钟回滚 SOP。

## 4. 机器可验证验收门禁（全部必须绿灯）
1. `npm run build && npm run typecheck && npm run check` → exit 0（0 TS 错、0 `innerHTML`、0 硬编码版本、MAIN <=3.5KB、0 禁用字面量、`use_dynamic_url=true`）。
2. `node --test --experimental-test-coverage tests/*.test.mjs` → exit 0（行 >=85%、分支 >=80%、全部 14/35 原零测模块清零且 >=75%、1000+ 脱敏 Fuzz 0 泄漏）。
3. `npm run test:evidence && node --test tests/r3-spec-contract.test.mjs` → exit 0（16+12+10 样本与 S1–S11 回归 100% 通过）。
4. `npm run test:e2e` → exit 0（真实 Chromium 6 入口 + MessagePort 隔离渗透 + 焦点/Esc/Popup/刷新恢复 + axe-core 0 Critical/Serious）。
5. `npm run test:soak` → exit 0（1000 集 0 泄漏/堆增长 <=15% + 4.5GB 流式 `co64` 合法 MP4/峰值堆增量 <=256MB）。
6. `npm run package:all && npm run lint:addons` → exit 0（Chrome/Edge/Firefox 三包双跑 SHA-256 一致、0 B 死 JS、raw <=330KB、`web-ext lint` 0 Error、SBOM + 存储迁移校验全绿）。
```

---

## Why This Path Won

| Decision | Pheromone-guided? | Why it mattered |
| :--- | :--- | :--- |
| `start = biz-product-maturity` | 加权分配（Iter 2 共 3 只蚂蚁从此起点出发，Iter 1 `node_tau = 1.4095`） | 从用户与产品边界切入，首先锁定 v3.1.0 真实能力天花板（仅 2 类页面入口、`yt-dlp` 宣称漂移、缺批量纯音频/伴生包与 MP4 `ilst` 标签），为后续所有工程决策确立业务锚点。 |
| `biz-product-maturity` → `ux-interaction-craft` | **NO（关键实证偏离）**：边信息素权重仅 `0.1105`，仅为最高提示边 `stability-resilience`（`0.2237`）与 `goal-synthesis-governance`（`0.2237`）的一半 | **决定胜负的关键一跳**。同起点顺从信息素的兄弟蚂蚁 `ANT-2-1`（走 `stability-resilience` → `0.92`）与 `ANT-2-5`（走 `goal-synthesis-governance` → `0.89`）均未能统一前端渲染与安全架构；`ANT-2-3` 依据实码发现若直接扩张 4 类新入口，会将 `panel.js:235` 全量 `innerHTML` 毁焦点、WCAG 对比度 `2.54–2.87:1`、全局 `Escape` 劫持放大 4 倍，故优先收口 UX 底座。 |
| `ux-interaction-craft` → `security-privacy-compliance` | 证据驱动（Iter 1 后边权重为基线 `tau = 0.80`；Iter 2 后强化至 `2.54`） | 实现「一石二鸟」的架构统一：用约 180 行零依赖声明式 DOM-Builder 彻底移除 `innerHTML`，同时根治焦点/滚动丢失与满足 Firefox AMO 严审；并将 UI/存储/下载迁入 Isolated World + `MessagePort` + `mode: 'closed'` Shadow DOM（配测试探针），同步封堵 `logger.js:22`/`utils.js:80` 脱敏绕过。 |
| `security-privacy-compliance` → `goal-synthesis-governance` | 证据驱动（Iter 1 后 `tau = 0.80`；Iter 2 后强化至 `2.54`） | 将产品扩张、WCAG AA、MV3 零信任隔离（含显式 S4/登录态收藏夹边界）与稳定性、AST/`checkJs`、Playwright/Fuzz 与三端供应链收束为 18 项 SLO、7 项 Trade-off、6 道可机验门禁与 `v3.1→v4.0` 存储迁移蓝图，取得全场最高 Coherence（`0.97`）与 Depth（`0.95`）。 |

---

## Runner-Up Solutions

| Rank | Ant | Path | Score | Diff from Best | 关键差距与独到补充贡献 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **2** | `ANT-2-4` | `stability-resilience` → `quality-observability-qa` → `architecture-maintainability` → `release-ops-lifecycle` | `0.94` | `-0.01` | **全场最高代码接地分（Grounding `0.96`）**。独创发现 6 处深层实码缺陷：`batch-runner.js:291/298` 失败 1–2 次跳过休眠、`up-archive.js:199` 40 页截断 `partial=false`、`mp4-muxer.js:179` 拒 `tfhd 0x000001`、`stream-fetcher.js:315` `Uint8Array` 无 OOM 回退、`observer.js:250` 1000ms 轮询、`page-data.js:129` 全局 XHR 覆写，以及精准 `14/35` 未测模块与 Linux+Windows CI 矩阵。惜败因：高估 ZIP 缩减比例（`>=35%` vs 实测 `25.8%` raw / `24.1%` deflated）、缺少 S4 与登录态收藏夹的显式边界，且未列分阶段 `exit_criteria` 与错误预算。 |
| **3** | `ANT-2-1` | `biz-product-maturity` → `stability-resilience` → `quality-observability-qa` → `goal-synthesis-governance` | `0.92` | `-0.03` | 52 处锚点全核验，提出务实的 `>=25%` 减重目标、AA 高裕度深樱桃粉 `#c81e5a`（实算 `5.54:1`）、4 MB 滑窗 OPFS 流式合流 ADR 与 80 行 `webext-compat.js`。差距：WCAG 对比度估算略粗（`~2.85:1` vs 实测 `2.64:1`）、低估未测模块为 `12/35`、漏引 `verify-u1-bxd.mjs:27` 及深层 `batch-runner:291` / `up-archive:199` / 存储迁移。 |
| **4** | `ANT-2-2` | `goal-synthesis-governance` → `quality-observability-qa` → `stability-resilience` → `architecture-maintainability` | `0.91` | `-0.04` | **全场最高可执行性（Actionability `0.95`）**。贡献了完整的 **30 天 SLO 错误预算体系** 与三层 CI 金字塔（PR 离线 `<=150s` / Nightly 浸泡 / 6h 只读 Canary）及 `verify-u1-bxd.mjs:27` S7 漂移链。差距：高估包体缩减 `~35%`、对比度近似偏差（`~2.76:1`）、未测模块清单误列 `templates.js` 替代 `seed.js`、保守维持 `mode: 'open'` 且漏写存储迁移与焦点丢失细节。 |
| **5** | `ANT-1-1` | `architecture-maintainability` → `stability-resilience` → `quality-observability-qa` → `goal-synthesis-governance` | `0.91` | `-0.04` | **Iter 1 榜首**。率先挖出 `rt.extBaseUrl` 漏声明、OPFS 120s vs Blob 600s 8 分钟死链窗、`pagehide` 缺中止、`ETag`/`If-Range`、`bg-`/`ep-` 与 `5000`/`500` 文档漂移，并独到提出 `tab-lock.js` 写入回读防 TOCTOU、`edts`/`elst` 音画对齐、`ffprobe` 可播性校验与 IDB 迁移压低 `localStorage < 32 KB`。差距：Iter 1 存在 3 处轻微行号偏移，且未覆盖 `playurl` 412 HTML、`logger:22` 脱敏绕过与 116 KB 死胶水。 |
| *6* | `ANT-1-5` | `goal-synthesis-governance` → `quality-observability-qa` → `stability-resilience` → `release-ops-lifecycle` | `0.907` | `-0.043` | Iter 1 亚军，19 处锚点零行号偏差。率先发现 `logger.js:22` 内嵌 URL 绕过、`utils.js:80` 漏 `SESSDATA`、`playurl` 412 HTML、`panel.js:396` 单集缺 CDN 热刷新回调、`#bilibliHelperLogs` 拼写错，并提出 `ErrorTaxonomy` 隔离单集 `INVALID_RESPONSE` 避免误触发批量冷却。差距：漏掉 S10 `#up-integrity` 细节，UX/业务/AMO 广度较窄。 |
| *7* | `ANT-2-5` | `biz-product-maturity` → `goal-synthesis-governance` → `release-ops-lifecycle` → `security-privacy-compliance` | `0.89` | `-0.06` | 锚定精准原始包体预算（`<= 330 KB` vs 实测 `325.2 KB`）与准确 `14/35` 未测占比；独到捕获 `batch-store.js:23` 死状态 `'slowdown'`、`manifest.json:6` 单图标 `icon.png` 复用、Firefox `data_collection_permissions` 及批量 Sidecar 需 FSA 门控防浏览器下载弹窗风暴。差距：顶层锚点最少（24 处），SLO 表仅 9 行，缺刷新恢复/412/MTTD/MTTR 与存储迁移规划。 |

---

## Convergence Story

- **Iterations Completed**: `2` of `3` max
- **Convergence Trigger**: `target_score`（配置阈值 `>= 0.94`；Iter 2 中 `ANT-2-3` 达 `0.95`、`ANT-2-4` 达 `0.94`，双双突破目标分，提前收敛；停滞与熵下限未触发）
- **Hallucination Rate**: `0%`（两轮全部 10 只蚂蚁无一虚构文件路径；Iter 2 全部 5 只蚂蚁 194 条引用锚点 100% 通过源码实证核验）

### Iteration & Entropy Curve

| Iteration | Mean Score | Std | Best Score | Best Ant | Entropy | `tau_max` | `tau_mean` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Iter 1** | `0.862` | `0.0430` | `0.91` | `ANT-1-1` | `4.539` (`4.5387`) | `4.3340` | `1.3593` |
| **Iter 2** | `0.922` (`+0.060`) | `0.0214` | `0.95` (`+0.04`) | `ANT-2-3` | `4.421` (`4.4207`) | `6.2372` | `1.6831` |

**Interpretation**：群体实现了高质量的真收敛，而非陷入局部极值。跨轮次平均分从 `0.862` 跃升至 `0.922`、标准差收窄一半（`0.0430 → 0.0214`），说明 Iter 1 沉淀的跨维度真问题在 Iter 2 被全面吸收并复核；同时信息素熵仅温和下降（`4.539 → 4.421`，远高于 `entropy_floor = 0.5`），保留了足够的路径探索弹性——正是这种健康探索度使 `ANT-2-3` 在 `biz-product-maturity` 处敢于偏离 `0.2237` 的高信息素边转入 `ux-interaction-craft`（`0.1105`），与顺从信息素主轴的 `ANT-2-4`（`0.94`）形成双峰互补、共同锁定全局最优蓝图。

---

## Caveats

1. **获胜蓝图两处微瑕需在实施前校准**：
   - `ANT-2-3` 仅列举了 **8 个**核心未测模块，实码全量审计（`ANT-2-4`/`ANT-2-5` 与评审复核确认）为 **`14/35`** 个 `src/*.js` 无直接单测（计入 active `evidence/` 仍有 **`13/35`**）；P1 覆盖率门禁须覆盖全部 14 个模块。
   - `ANT-2-3` 建议的新主按钮色 `#c93b6b` 相对白色实算对比度为 **`4.86:1`**（虽满足 WCAG AA `>= 4.5:1`，但低于其文中标注的 `>= 5.1:1`）；实施时建议直接选用 `ANT-2-1` 验证过的 `#c81e5a`（**`5.54:1`**）或 `ANT-2-4` 的 `#c8235d`（**`5.5:1`**）以保留更大安全裕度。
2. **亚军独立发现的 6+ 处深层实码缺口与 SRE 机制必须吸收**：
   - `src/download/batch-runner.js:291/298`（连续失败 1–2 次直接 `continue` 跳过集间休眠）、`src/api/up-archive.js:199`（满 40 页截断仍置 `partial=false` 并清除冷却键）、`src/download/stream-fetcher.js:315`（`new Uint8Array(received)` 无 OOM `try/catch` 回退 `Blob(chunks)`）、`src/ui/observer.js:250`（1000ms URL 持续轮询）、`src/media/mp4-muxer.js:179`（拒绝 `tfhd base-data-offset 0x000001`）及 `src/api/page-data.js:129`（全局 `XMLHttpRequest` 覆写），连同 `ANT-1-5` 的 `panel.js:396` 单集热刷新缺失与 `ErrorTaxonomy`、`ANT-2-2` 的 30 天错误预算及 `ANT-2-5` 的 `manifest.json:6` 多尺寸图标与批量 Sidecar FSA 门控，均已在上述可执行 `/goal` 文本中显式吸纳，实施 P0/P1 时不可遗漏。
3. **发布包体积缩减口径校准**：
   - 剔除 `115,947 B` 死 Emscripten JS 胶水后的真实降幅为 **`25.8%`（raw）/ `24.1%`（deflated）**，未压缩包体降至约 `325.2 KB`；`ANT-2-4` 与 `ANT-2-2` 估算的 `>=35%` 偏高，CI 包体预算应以 **`<= 330 KB` raw / 净减 `>= 25%`** 为准。
4. **必须分阶段演进，严禁一次性大重写**：
   - 本蓝图横跨 P0（`v3.2.0`）、P1（`v3.5.0`）、P2（`v4.0.0`）三阶段（约 9–12 周体量）。特别是 P1 的 `Isolated-World-First + MessagePort` 与声明式 DOM 重构改动面广，必须在 P0 先清零 S6/S10 回归并建立 `checkJs` + 真实 Playwright 护栏后再推进，确保每一版本都可独立通过 R3 验收并安全发版。
5. **搜索空间与实机验证边界**：
   - 本次群体探索基于 8 节点能力图（`max_path_length = 4`）、2 轮共 10 条探索路径与离线源码审计（LLM 盲评）；涉及真实浏览器宿主边界（如 Firefox MV3 `MessagePort`、B 站网页全屏选择器变体、OPFS 配额与大文件流式 I/O）的最终可行性，仍须在 P0/P1 落地 Playwright 真浏览器 E2E 与 Soak 实测后闭环确认。

---

## Reproducibility

- **Run Directory**: `.evolve/runs/20261225-ew-swarm-bilibili-goal/run-001`
- **Config（pinned）**: `work/team/swarm-config.json`（`n_ants=5`, `alpha=1.0`, `beta=2.0`, `rho=0.2`, `q=1.0`, `tau_init=1.0`, `tau_max=10.0`, `tau_min=0.01`, `max_iterations=3`, `target_score=0.94`, `stagnation.patience=2`, `entropy_floor=0.5`, `scoring.mode="llm"`）
- **Best Solution Record**: `work/team/best.json`
- **Full Swarm Report**: `outputs/swarm-report.json`
- **Full Trails**: `work/team/trails/1.jsonl`, `work/team/trails/2.jsonl`
- **Blind Verification Scores**: `work/team/scores/iter-1-scores.json`, `work/team/scores/iter-2-scores.json`
- **Assignments & Pheromone Snapshots**: `work/team/assignments/1.json`, `work/team/assignments/2.json`, `work/team/pheromone/history/1.json`, `work/team/pheromone/history/2.json`, `work/team/pheromone/current.json`
- **Primary & Runner-Up Artifacts**: `outputs/ant-2-3.json`（#1），`outputs/ant-2-4.json`（#2），`outputs/ant-2-1.json`（#3），`outputs/ant-2-2.json`（#4），`outputs/ant-1-1.json`（#5），`outputs/ant-1-5.json`，`outputs/ant-2-5.json`
- **Random Seed**: 未在 `swarm-config.json` 中固定（使用加权随机起点抽样与 LLM 探索/盲评）。
