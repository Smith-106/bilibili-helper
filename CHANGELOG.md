# Changelog

本项目遵循语义化版本。所有显著变更记录于此。

## [4.0.0] - 2026-12-25

### Added（>4 GB 无损流式封装、可观测性、多浏览器与可信供应链）
- **Tier-2 `>4 GiB` 流式 `co64` MP4 封装引擎（`src/media/streaming-muxer.js`）**：基于 `BigInt` 64-bit 块偏移重写（`stco`→`co64` + 16 字节 `mdat` `largesize`）直接面向 File System Access 写入器流式合流，解除 1200 MB 单片内存合流上限；升级 `mp4-muxer.js` 的 `patchMoof` 精确重写合法 64-bit `tfhd` `0x000001`（`base-data-offset-present`）并保留 `edts/elst` 时间轴；`memory-guard.js` 集成 `navigator.storage.estimate()` 磁盘配额预检，空间紧张自动安全切分轨。
- **版本化存储 Schema 迁移与原子回滚（`src/persistence/storage-migration.js`）**：整数版本链路 `v0 -> v4`（`bilibili_helper_schema_ver`），迁移前持久化完整快照（`bilibili_helper_migration_backup`），任何一步失败立即全量原子回滚，并在 `content-script.js` `boot()` 首阶段自动执行。
- **零遥测结构化事件环与一键脱敏诊断包**：`src/shared/logger.js` 新增上限 200 条的结构化事件环形缓冲（`logEvent`/`getEventLog`）与序列化前字段级脱敏 `exportDiagnosticBundle()`；面板设置页新增「导出脱敏诊断包」按钮，一键导出 `bh-diagnostic.json`（含环境元数据、能力探针、脱敏事件环与文本日志，840+ 敏感向量 Fuzz 0 泄漏）。
- **跨浏览器兼容层与三端确定性发布包（Chrome / Edge / Firefox）**：新增 `src/shared/webext-compat.js` 统一 Firefox Promise-first `browser.*` 与 Chromium `chrome.*` 命名空间，全面适配 `page-bridge.js` 与 `popup.js`；升级 `scripts/package.mjs` 支持 `--target=chrome|edge|firefox|all`、词法级死函数/未引用导出裁剪与短模块 ID 压缩（确保 P2 全能力下三端原始体积仍 `<= 330 KB`），自动生成兼容 Firefox 140+ / Android 142+ 的 `browser_specific_settings.gecko` 清单（含 `data_collection_permissions: { required: ["none"] }`）并通过 `web-ext lint` 0 Error / 0 Warning 审查。
- **千集长稳浸泡、CycloneDX 1.5 SBOM 与四工作流 CI/CD**：新增 `scripts/soak-1000.mjs`（1,000 集连续批处理 0 Blob/OPFS 泄漏 + 4.5 GiB 流式 `co64` 验证）、`scripts/generate-sbom.mjs`（确定性 CycloneDX 1.5 SBOM，`runtime=0`）、`.github/workflows/{ci,nightly,canary,release}.yml`（含双构建 SHA-256 确定性校验、6 小时 B 站协议哨兵、GitHub Release + SLSA Level 2 溯源证明）以及 `docs/RELEASE-RUNBOOK.md`（四阶段灰度与 `< 15 分钟` 快速回滚 SOP）。

## [3.5.0] - 2026-12-25

### Security & Architecture（MV3 零信任隔离重构）
- **Isolated-World-First 架构迁移**：97%+ 业务模块（UI、状态、网络、纯 JS Muxer、批量调度器）直接运行在 MV3 Isolated World 并直连 `chrome.storage.local` / `chrome.runtime.onMessage`，彻底废除 DOM `data-internals` nonce 与 `window.postMessage` 业务通信面。
- **极简只读 MAIN 适配层**：`src/entries/page-state-adapter.js`（打包产物 `bilibili-helper-page-adapter.js`，严格 `<= 3.5 KB`）通过一次性 `MessageChannel/MessagePort`（`bh-port-init-v1`）传递只读状态快照、事件驱动路由变更与非侵入式 `XMLHttpRequest.prototype` `/playurl` 观察。
- **Closed Shadow DOM**：面板升级为 `attachShadow({ mode: 'closed' })`，宿主页面脚本无法遍历或篡改 `blob:` 与历史记录；仅测试构建（`--test-probe`）在 Isolated World 暴露只读探针，生产包静态门禁锁定关闭。

### UX & Accessibility（WCAG 2.1 AA 交互工艺重塑）
- **全仓零 `innerHTML` 声明式 DOM-Builder**：新增零依赖 `src/ui/dom.js`（`h()` + keyed `patchChildren()`），彻底清零 `panel.js` 6 处与 `popup.js` 1 处 `innerHTML`，100% 保持焦点、IME 组合态与滚动位置。
- **WCAG 2.1 AA 对比度与键盘无障碍**：重构浅/深色语义色板（`#c81e5a` 5.54:1 / `#006699` 6.25:1 / 全文本色对 `>= 4.5:1`）、`:focus-visible` 高对比焦点环、`role="tablist"`/`role="tab"`/roving `tabindex`/`role="tabpanel"`/`aria-live="polite"`；修复 `Escape` 作用域仅限面板内部；新增 B 站网页全屏（`.bpx-state-webscreen`/`.mode-webscreen`/`[data-screen="web"]`）自动隐藏。
- **Popup 全面同步**：Popup 联动 `prefs.theme`（`data-theme`）、暴露 9/9 全部偏好并新增批量任务远程「暂停/继续」与「取消」控制；移除 `observer.js` 1000ms `setInterval` 轮询改为事件驱动导航监听。

### Added（全场景内容扩展与离线恢复）
- **六大 B 站路由全覆盖**：在普通投稿与番剧基础上新增 `space.bilibili.com` UP 空间、收藏夹（`medialist`/`favlist`）、稍后再看（`toview`）与 B 站课堂（`cheese`）独立按需适配器（全面遵守 Spec S1–S11 / R3 节拍）。
- **专业媒体能力增强**：新增批量纯音频提取、FSA 目录门控下的伴生媒体打包（Kodi/Plex `.nfo` + 封面 + 弹幕 ASS + CC 字幕 SRT/VTT）、纯 JS MP4 `udta/meta/ilst` 标准元数据标签写入、IndexedDB 大历史表离线卸载（`localStorage` 镜像 `<= 20 KB`）与跨刷新批量队列检查点一键恢复。

## [3.2.0] - 2026-12-25

### Fixed（P0 稳定性、回归清零与边缘韧性加固）
- **Spec S6 / S10 回归全面修复**：
  - `src/download/batch-runner.js`：恢复 `consecutiveFail >= 2` 自动降速至 `delay * 3` 并置 `riskState = 'slowdown'`；修复第 1–2 次失败跳过集间等待的问题；拆分失败归类（`classifyBatchFailure`），将单集 `INVALID_RESPONSE` / `VIP_ONLY` 与批量风控冷却隔离；`startUpBatch` 在拉表与直接交接全周期持有跨标签页互斥锁；恢复缓存/部分列表下载前 `confirmFn` 二次确认。
  - `src/api/up-archive.js`：修复 40 页上限处 `declaredTotal > out.length` 未标 `partial = true` 的缺陷；对 HTTP `412` 与 HTML 响应安全降级（永不抛 `SyntaxError`）。
  - `src/ui/templates.js` / `src/ui/panel.js`：恢复常驻 `#up-integrity` 完整性条（预期/实际/缺/状态/缓存时间）与「重抓完整列表」按钮；单集下载正式接入 `onRefreshVideoUrl`/`onRefreshAudioUrl`/`onRefreshUrl` 403/410 热刷新。
- **OPFS / Blob 生命周期严格对齐**：`src/persistence/opfs-temp.js` 与 `src/media/blob-registry.js` 升级为引用计数租约（保底 TTL 对齐 `BLOB_TTL_MS + 5s`）与 `onRevoke` 联动回调，彻底消除 120s 提前删除与 600s Blob 死链窗口，并在回收后 `<= 5s` 清理磁盘。
- **流式下载与生命周期韧性**：`src/download/stream-fetcher.js` 增加跨 CDN Range `206` 的 `ETag`/`If-Range` 与 `Content-Range` 总长一致性校验（不一致安全归零重拉），并捕获 `Uint8Array` 分配 OOM/`RangeError` 自动降级为零连续内存 `Blob`；`src/api/playurl.js` 拦截 HTTP `412`/HTML 风控页返回结构化错误；`src/shared/storage.js` 为 `QuotaExceededError` 实现 LRU 自动淘汰与 IndexedDB 溢出降级告警；`src/entries/content-script.js` 在 `pagehide` 中止所有活跃请求、批量任务并释放 OPFS 租约。

### Security & Engineering（零信任卫生、类型检查与工程化基线）
- **多层级凭据脱敏与 Fuzz 门禁**：`src/shared/utils.js` 新增 `redactText()` 并扩展 `redactUrl()` 覆盖 Cookie / Set-Cookie / Authorization / JSON 凭据 / URL userinfo / Hash 参数与大小写混合键；`src/shared/logger.js` 全量经由 `redactText()` 输出；新增 `tests/redaction-fuzz.test.mjs`（1,200+ 向量，0 泄漏）。
- **Manifest V3 与瘦身发布**：生成 `icons/icon-{16,32,48,128}.png` 四档 Lanczos 原生图标；`manifest.json` 启用 `web_accessible_resources[].use_dynamic_url: true`；`scripts/package.mjs` 彻底剔除 115.9 KB 死 Emscripten JS 胶水并实现词法安全压缩，发布包未压缩体积控制在 `<= 330 KB`（实测 ~305 KB raw / ~94 KB zip）。
- **真词法/AST 打包器 + V3 Source Map + `tsc --noEmit`**：`scripts/build.mjs` 升级为完整词法扫描器 + 顶层 ESM AST 转换 + 3 色 DFS 循环依赖检测 + V3 Source Map (`.js.map`) 生成 + 单一版本真源 `__APP_VERSION__` 注入；引入 `tsconfig.json` (`checkJs: true`) 并实现 0 报错；新增 `yt-dlp`（Bash & PowerShell）外部 CLI 一键导出。
- **契约与文档同步**：新增 `tests/r3-spec-contract.test.mjs`，同步更新 `evidence/r3-semantics.json`、`evidence/accept-selfcheck.mjs`、`docs/KNOWLEDGE.md`、`docs/architecture.md`、`README.md`。

## [3.1.0] - 2026-12-25

### Architecture（企业级模块化重构与工程流水线）
- **模块化源码体系（`src/`，38 个 ES Module）**：彻底拆分原 155KB 混淆单文件为 `shared/`、`state/`、`persistence/`、`api/`、`media/`、`download/`、`bridge/`、`ui/`、`entries/`、`popup/` 十层架构，提升长期可维护性与可测试性。
- **零依赖工程工具链（`scripts/`）**：
  - `scripts/build.mjs`：确定性拓扑打包 `bilibili-helper-content-script.js`（34 模块）、`bilibili-helper-content-script-seed.js`（2 模块）与 `popup.js`（3 模块），并内置**跨模块命名导入/导出静态验证**与 `mod-parse-check` ESM 语法校验。
  - `scripts/hygiene-check.mjs`：自动化静态卫生与安全门禁（Spec S4/S5 禁用字面量、零持久化 Cookie 写入、Manifest HTTPS-only & 显式 WAR 白名单、CSP 加固、跨文件常量契约、外链安全、四处版本号同步）。
  - `scripts/package.mjs`：确定性发布 ZIP 打包器，自动生成对齐发布白名单的 `manifest.json`（剔除发布包外的 `.wasm` 与开发文件）及 `.sha256` 校验和。
- **自动化 CI（`.github/workflows/ci.yml`）**：配置 Node 20 / 22 矩阵，自动执行 `npm run verify`。

### Added（功能丰富性全面升级）
- **单视频专业下载**：独立选择清晰度、视频编码（AVC / HEVC / AV1）与音频轨（Hi-Res / 杜比 / 192K / 132K / 64K）；支持纯视频 DASH 降级直下；一键保存高清封面。
- **伴生媒体与外部工具链**：
  - 弹幕 XML 下载与内置 **XML → ASS** 字幕转换器（1080P 画布与轨道碰撞避让算法）。
  - CC 字幕下载与 **SRT / VTT / TXT** 格式导出。
  - 一键生成 **yt-dlp / aria2c / ffmpeg** 下载命令（同时支持 Bash 与 PowerShell，严格转义并按协议校验 URL）。
- **高级批量调度引擎**：
  - 新增**交互式队列选择器**（支持 `1-20,25` 区间快速勾选、关键词实时搜索、未下载/全选过滤、分页浏览）。
  - 新增**番剧剧集批量下载**入口，并与合集（含多 P 分集递归展开 S11）、多 P 视频、UP 主全部投稿统一调度。
  - 完整批量状态机：支持 **暂停 / 继续 / 取消**、EWMA 平滑实时网速与 ETA、失败分类统计（需会员/登录 vs 其他）与一键仅重试失败项。
- **自定义命名模板与下载历史 V2**：
  - 支持 `{index}` / `{title}` / `{part}` / `{bvid}` / `{cid}` / `{qn}` / `{codec}` / `{up}` / `{date}` 变量及实时预览，UTF-8 200 字节安全截断并清零非法字符。
  - 下载历史 V2 支持检索、快速跳转、清空与 JSON 导入/导出。
  - 跨标签页互斥锁（`navigator.locks` + `localStorage` 心跳），防止多标签同时高并发下载触发风控或写盘冲突。
- **Shadow DOM 现代 UI 与 MV3 Popup 控制中心**：
  - 全新 Shadow DOM 样式隔离面板，支持 Light / Dark / Auto 自动主题、「当前视频 / 批量与队列 / 历史与设置」三标签页、迷你悬浮球与快捷键（`Alt+Shift+B` 显隐、`Esc` 折叠）。
  - Popup 弹窗升级为实时控制中心，通过 `bh-bridge-v1` 通道与当前 B 站标签页同步状态与偏好配置。

### Security & Stability（安全加固与 24 项对抗审查修复）
- **Manifest V3 与通信安全**：收紧全部 `matches` 为 `https://`；`web_accessible_resources` 改为显式文件白名单；移除 `update_url`、`key`、`offline_enabled` 与不安全的 `wasm-unsafe-eval`；`ffmpeg.worker.js` 移除外部 `unpkg.com` 回退；`seed.js` 严格校验 `ev.source === window && ev.origin === location.origin` 并采用合并写入保护偏好，全面废除 `chrome.storage.sync`。
- **零持久化 Cookie 写入**：废除全部免合并/断点/重试持久化 Cookie 写入，改为 `localStorage` + `sessionStorage` + IndexedDB（`tx.oncomplete` 事务提交保证），仅保留启动时一次性 `max-age=0` 清扫历史残留。
- **存储 XSS 防护与输入校验**：历史记录导入/渲染严格限制 `https://(www.)?bilibili.com/` 协议与合法 `bvid`；使用 `Object.create(null)` + `Object.hasOwn()` 阻断原型污染；CLI 生成全面防命令注入与 `-` 开头文件名参数注入。
- **媒体封装与落盘可靠性**：
  - 纯 JS MP4 Muxer 修复 `tfhd` `base-data-offset-present`、混轨检测、4 轮 `co64` >4GB 偏移收敛、开放长度 `mdat` +8B `trun` 偏移与 `co64` 写入位置错误。
  - 修复目录直写 / OPFS 中转失败时提前销毁 `parts[]` / `vRes` 导致静默损坏与无法回退的问题；确保用户中止（`AbortError`）绝不被静默吞没。
  - 流式下载器为 416 与 403/410 CDN URL 热刷新提供独立重试预算；支持无 `ReadableStream` 回退拼接；取消时主动清理未完成断点；断点键纳入 `qn|codecid` 避免切清晰度混写。
- **SPA 与 UI 稳定性**：修复 Shadow DOM 下 `Esc` 拦截（`ev.composedPath()`）、IME 输入法安全的搜索局部更新、单集备用下载链接声明式持久化（重渲染不丢失）、SPA 切换至番剧页自动挂载 XHR 捕获、清晰度观察器防悬停误触发、普通模式（`downloadMode: 'normal'`）禁用自动合并生效、以及 `pagehide`/`pageshow(persisted)` BFCache 恢复生命周期。

### Verified
- `npm run verify` 全链路 100% 通过：
  - `npm run build`：3 入口确定性打包 + 跨模块导出符号检查 + `mod-parse-check` 全绿。
  - `npm run check`：`scripts/hygiene-check.mjs` 全项 `HYGIENE-ALL-PASS`。
  - `npm run test:unit`：7 组 `node:test` 测试套件（`filename-and-utils`、`playurl-and-extras`、`mp4-muxer`、`stream-fetcher-and-saver`、`batch-and-persistence`、`up-archive`、`shadow-dom-and-bundle-e2e`）**43/43 PASS**。
  - `npm run test:evidence`：`sim-playurl-chain` 12/12 PASS（含 `v3.0.299` 对照组）、`sim-durl-panel-batch` 10/10 PASS（含 `v3.0.299` 对照组）、`acceptance.mjs` 16/16 `ALL-ACCEPTANCE-PASS`、`accept-selfcheck.mjs` `SELFCHECK-ALL-PASS`。
  - `npm run package`：生成确定性 `dist/bilibili-helper-3.1.0.zip` 与 `.sha256`，ZIP 内 `manifest.json` WAR 与磁盘文件 100% 对齐，零 `.wasm`/`.md` 泄露。

## [3.0.300] - 2026-11-04

### Fixed（durl 单文件 mp4：恢复单独下载，批量不再重复下同一集）
- 用户报「BV142xk6wE3Z 只能批量下载，没有单独下载选项」：这类投稿 playurl 只返回 `durl`（`dash:null`）。渲染链 `T`→`l0`→`L` 本来支持 `durl`，只有 `s0()` 从 `d0()` 解构时漏掉 `durl`，面板于是显示「出错了:( 无可用下载链接」且 `#durls` 为空，页面上只剩常驻的批量按钮。现在 `s0` 把 `durl` 一并交给 `T`，单视频页重新出现「分段1」下载项（普通模式给直链，高级模式一键下载）。
- 用户报「重复下载一个视频」：批量 `durl` 分支下载成功后没调 `bx6` 写 `bilibili_helper_batch_done`（`dash` 分支有写），整批集数永远进不了「已下载」名单，勾了「跳过上次已下载」也照样整批再下一遍；现在 durl 成功即记账。
- 同轮去重：一次批量内按 `bvid|cid` 建 `dnSeen`，重复条目/多P展开撞车时后出现的那条直接记「↷ 本次已下过同一集，跳过」；`F0.splice` 展开前先滤掉队列里已存在的同一集。
- 多段投稿：旧 `durl` 分支只认 `length===1`，两段以上抛「未返回DASH地址，已跳过」；现在逐段保存 `00n_标题_分段m.mp4`（单段仍为 `00n_标题`）。
- 有历史记录时「跳过上次已下载」默认勾上（`dataset.init` 只初始化一次，用户仍可手动取消）。
- `bxSp` 两个匹配分支要求 `aid`/`bvid` 双方为真值，避免 `undefined===undefined` 误命中别人的分P；`Bx` 去重键从裸 `cid` 改为 `bvid|cid`；`L` 在 `dash`/`durl` 双空时 `r=o||[]` 不再 `r.map` 抛 TypeError。
- 跨腿记账（自查补修）：「已下载」记录按入口分三桶——合集页 `ugc_season.id`、UP 腿 `"up"+mid`、多P腿 `"mp-"+bvid`。旧代码勾「跳过上次已下载」只看当前入口那一桶，所以先跑过 UP 批量、再点合集按钮时整批又会重下（页面上「已有N集」明明写着却一个都不跳）。现在 `bx5k`/`bx5u`/`bx5c` 把本页三桶并起来判，失败剔除走 `bx7u`（第四轮修正为 `bx7(e,t)`：只撤当前入口那一桶，别处已有的成功记录不动，见下方「第四轮」一节）。判定走 `bx5o` 每次只解析一次 `localStorage`（三桶共用同一份快照，千集列表开销与 3.0.299 持平），`cids` 被改坏或 JSON 损坏时按「没记过」处理，不再抛错中断整轮。另外两处收尾：`bx7` 剔掉某桶最后一个 cid 时连空桶一起删（localStorage 不再长期堆积 `{"upN":{"cids":[]}}`）；多段 durl 每段给独立进度槽，后一段的进度文本不再把前一段的备用下载链接冲掉。

### Fixed（第三轮审计：续传真正生效 / 取消可中断 / 两路写盘互斥）
- **断点续传、超限落盘、上一集链接释放三条路径此前全在空转**：主脚本由 seed 以 `<script type="module">` 注入，顶层 `var q` 只建模块作用域绑定，而 `o0`（续传记录/合并上限）、`qRel`（放开 blob 链接）、`capQ0`（超 1.2GB 改落盘）等 15 处都按 `globalThis.q` 读写——运行时它恒为 `undefined`。于是「已收 X/Y 字节，稍后自动接着下」从不生效、`q.spillTo` 永不被读到（单文件超上限时即使用户已选文件夹仍报「请先选择文件夹再重试」）、每集开头那句 `qRel()` 直接 `return 0`。现在文件末尾 `globalThis.q=q;y0(window);` 把对象挂回去，三条路径恢复设计行为（回归见 A92 与 `sim-o0-resume.mjs` 32 项，含 T26/T27：取消后 `o0` 一次请求都不发、单集下载不受 `bx0.cancel` 影响）。
- 取消只挡「下一集」：`bx0.cancel` 原先只在集与集之间检查，点取消后当前集仍要下完（最多 5 轮×20s 停滞超时）再进合并。现在下载循环每轮开头与合并入口都先查 `bx0.running&&bx0.cancel` 并抛「已取消」。
- 上一集的「保存 xxx.mp4」在下一集开始 1~3 秒内就被撤销（blob 已 `revokeObjectURL`），与状态栏「链接大约十分钟后失效」自相矛盾。现在每集只保留最近 6 集链接（`(q.epBlobs||[]).length>6&&qRel()`），内存仍由 600s 清扫兜底。
- 两处裸 `localStorage.getItem`（`bilibili_helper_batch_qn` / `_delay`）在禁用站点数据时抛 `SecurityError`，`bxD` 在 `bx0.running=!0` 之后 reject → 按钮永久灰、状态栏永远「还在下载」，只能刷新。现在都包 `try`。
- 批量写盘期间点单集「合并下载」会改写全局 `q.spillName`/`q.partialOwner`，批量下一次 `q.spillTo()` 按新名字 open+seek+truncate → 两路写进同一个 m4a/mp4（成片花屏或只剩声音）。现在批量运行中单集入口直接提示并退出，且 `spillTo` 的落盘名在闭包内固化。
- `q.mergeWhy` 不按集清零：某集因超限分开保存后，后面每一集的等待/冷却/守卫文案都挂着「两份加起来太大…」。现在每集开头 `q.mergeWhy=""`。
- 批量入口 `Dx`/`Dv` 的 `running` 守卫静默 return（连点毫无反馈）；本轮结束也不复位 `bx0.cancel`（取消后再点单集下载，状态栏不再更新）。两处都补上。
- 下载名清理只换 `\/:*?"<>|` 且按 UTF-16 码元 `slice(0,80)`：标题里的换行/制表符进 `download` 属性会抛 `TypeError`；80 个汉字 + `_分段10.mp4` 超 255 字节；截断还会切断 emoji 代理对。现在 `bxCut` 按 UTF-8 字节截断到 200 字节、按码点遍历，并清掉 `\u0000-\u001f\u007f`。
- `durl`/`durls` 属性反序列化无兜底：抛错发生在复选框 `disabled` 之后，整块面板永久禁用。现在 `bxPJ` 统一兜住并返回空对象/空数组。
- 日志函数 `v()` 内部已 `esc()`，三处调用方又传了 `&nbsp;&nbsp;&nbsp;&nbsp;` → 页面显示字面量实体；改用全角空格。合并器状态改 `textContent`。
- OPFS 中转临时文件在取消/中断后永久残留：`stream.pipeTo(w)` reject 时只走 `catch(_){disk=null}`，那句 `setTimeout(()=>root.removeEntry(nm),12e4)` 根本没排上；`removeEntry` 返回的 Promise 也无人 catch。几百 MB~GB 的 `bh<rand>.mp4` 于是永久占用 www.bilibili.com 的源配额（与 B 站自身缓存同源互挤）。现在两处 `pipeTo` 改 `try{…}finally{setTimeout(…)}`，四处 `removeEntry` 都补 `.catch(()=>{})`。
- 番剧页 `r0` 永久替换 `window.XMLHttpRequest`，`load` 回调里 `l=JSON.parse(this.responseText)` 无 `try`：`playurl` 返回错误 JSON（无 `result`/`data`）时 `p.avid=+N` 抛 `TypeError`，`e(p)` 不执行、`o.current` 保持 false，只能等 3 秒兜底重跑并在控制台留未捕获异常。现在解析包 `try`，`p` 为空直接 return。
- 面板初始化/重渲染里还有两处裸 `localStorage.getItem`（`batch-qn` 初值、`batch-speed` 绑定）：禁用站点数据时抛 `SecurityError`，一处打断模板装配链、一处打断该轮重渲染后续的按钮绑定（`up-btn` 等）。现在都包 `try`（`batch-speed` 用 IIFE 兜底 `"3"`）。
- `split()` 的提示文本走 `a.innerHTML=msg` 是唯一未转义的内插值，而调用方会拼进 `Gm.slice(0,80)`（异常文案）与 `q.mergeWhy`。改成 `a.innerHTML=esc(msg)`。
- seed 用整串 `location.href` 匹配 `/s/video/` 后无条件 `location.replace`：打开任意 href 里含该子串的 B 站页面（分享/搜索链接把它放在 `keyword=`、`url=` 参数里）都会被静默整页跳转，且 `String.replace("/s/","/")` 只替换第一处。现在改判 `location.pathname.indexOf("/s/video/")===0`，并保留 `location.search`。
### Fixed（多专家审计：面板容错 / 批量状态机 / 存储与注入加固）
- 面板在 `playurl` 非 0 时永久「加载中」：`d0` 把 `null` 当播放数据传给 `U`，`U` 里 `let o=i,a=i` 之后立刻 `o.dash` 抛 TypeError，大会员/VIP 文案成了死代码。现在 `U` 用 `let o=i||{},a=o` 兜住。
- 面板在「视频信息取不到」时一片空白：`W()` 的 catch 调用了全仓不存在的 `networkErrorHandler`（ReferenceError 盖掉原始错误），兜底对象又没有 `message` 字段，`s0`/`c0` 的错误分支还去读失败时根本不存在的 `e.data.videoData.title`。现在兜底返回带 `message` 的错误对象，`s0`/`c0` 直接把 `message` 交给 `T`。
- 面板解析异常兜底：`p0` 的路由回调里 `s0`/`c0` 既不 `await` 也没有 `try/catch`，`__INITIAL_STATE__` 异常或接口结构变化会让面板永久停在「加载中」且控制台零线索。现在整段包 `try/catch`，失败显示「解析失败：…，请刷新页面后重试」（`w()` 域名守卫保留，非 bilibili 页面不渲染）。
- 批量按钮永久禁用：`bxD` 里唯一没包 `try` 的 `await z()`（读 `bilibili_player_settings`）遇到 localStorage 脏值或站点数据被禁就 reject，`bx0.running` 永远为 true，批量/重试按钮全禁只能刷新页面。现在 `let n=120;try{n=(await z())||120}catch(_){}`。
- 失败剔除误删别处的成功记录：写一桶（`bx6(P,…)`）、读三桶（`bx5u`）、却删三桶（`bx7u`）——某集上次在合集腿成功、这次取消勾选重下遇一次失败就把成功记录抹掉，下次勾「跳过上次已下载」又当新集重下。`bx7u` 改为 `bx5u(e,t)||bx7(e,t)`：只有三桶都没有才撤销当前桶。（v3.0.300 第四轮：`bx5k(e)[0]===e` 恒成立使该写法短路成空操作，已改为 `bx7(e,t)`。）
- 无下载流被当成风控：`d0` 的「接口未返回下载链接（可能风控/流受限）」含「风控」「限制」，被 `thr` 正则算成限流 → 付费/受限合集连续 3 集就原地冷却 5 分钟（30 集约 45 分钟空转）。现在 `thr` 排除 `E.INVALID_RESPONSE`，并去掉不可达的 `未返回DASH` 分支。
- 每集状态栏假提示：循环头先写 `bhx<随机>=*` 认领 cookie，紧接着的「上次在页面里放不下」扫描把 `*` 当通配 → 自己命中自己，整轮每集都挂「这一集上次在页面里放不下，这次分开保存」。现在扫描跳过本集刚写的那条（`note2==="*"&&xm[1]!==bh`）。
- 分P探测失败不再顶掉整集：纯「探测是否多P」的 pagelist 请求失败原本直接判这一集失败（cid 明明已知）。现在 cid 已知就按单P继续，只有 cid 未知才抛带接口码的错误。
- 配额满时单选/收起失效：`download_mode`/`show`/`merge_mode`/`batch_qn`/`batch_delay` 共 10 处 `localStorage.x=v` 裸赋值都在 `change`/`click` 回调里，`QuotaExceededError` 会打断回调后续的 `r.style.display`/`classList`/重建链接。现在统一走 `setLS(k,v)`（内部 `try/catch`）。
- UP 列表缓存无上限：`bilibili_helper_uplist_<mid>[_kw<kw>]` 原本无上限、无 TTL、无清理入口，单 UP 799 条约 149KB，约 35 个 UP 就撑满 5MB，连带 B站自己的 localStorage 写入开始抛错。现在 `wr` 写缓存前按 `ts` 淘汰最旧，最多留 8 份（`_cool_` 冷却键不参与淘汰）。
- 下载名后缀：普通模式硬编码 `.mp4`，`flv`/分段投稿会被存成错后缀；现在按 URL 推断（`.m4s` 仍映射 `.mp4`），与高级模式 `R` 一致。`durl[].url` 是全文件唯一未转义的 HTML 属性插值，`href` 现在过 `esc()`，画质 `[720P]` 也过 `esc()`。
- 注入链加固：seed 的 4 个 `message` 监听只校验 `data.source` 字符串，页面内任意第三方 iframe 都能 `postMessage` 伪造写入 `chrome.storage.local/sync/session`（污染续传/重试提示状态，sync 还跨设备扩散）。现在每个监听先校验 `ev.source`/`ev.origin`。

### Fixed（第四轮：多维度多专家对抗复核）
- **「失败剔除」此前是空转**：`bx7u=(e,t)=>bx5u(e,t)||bx7(e,t)`，而 `bx5k(e)[0]===e` 恒成立 → 左半永远为真，`bx7` 一次也没执行过。用户删掉文件、取消勾选「跳过上次已下载」重下却失败时，该集仍留在「已下载」名单里，下一轮勾上跳过就永远不再下它（与用户报的「重复下载/漏下载」是同一处账本的另一面）。现在 `bx7u=(e,t)=>bx7(e,t)`：只撤本轮入口这一桶的记账，UP 腿/多P腿里的成功记录不动；离线仿真新增 D1/D2 钉死这两半（失败后本桶记录清空、别桶记录保留）。
- **点「取消」被记成一次失败**：`bx0.cancel` 让下载循环抛「已取消」，落进 `bxD` 的 `catch` → `Q1++`、`failItems.push`、结果行画红叉，`o0` 还会按「下载连接停滞」再续 5 轮（1.5s×n 退避）。现在 `catch` 开头先认这个错因：状态栏写「已取消」、不进失败清单与失败日志、直接收尾本集；`o0` 侧同样立刻抛出不重试（仿真 D3：失败 0、不画红叉、下一集不再请求播放地址）。
- **失败清单序号与落盘文件名不同源**：清单用行号 `a+1`，文件名用 `ix`（多P展开/重试子集后会漂移，清单指到别的集上）。现在统一 `h.idx||a+1`。
- **单集下载的保存名没过清洗**：`q.saveAs=K||"单集"` 直接拿面板标题，标题含 `/ \ : * ? " < > |` 时 `getFileHandle` 抛 `TypeError`（批量侧一直走 `bx1`）。现在 `q.saveAs=bx1(K||"单集")||"单集"`。
- **单文件（`durl` 单段）提前返回时没清 `q.mergeSaves`**：上一集的「保存 xxx.mp4」备用链接会被挂到这一集的结果行上。现在提前返回前先清空。
- **文件夹写入失败只把 `q.dir=null` 就退回 blob**：未 `abort()` 的 writable 留下 0 字节残file、还占着文件句柄，`q.dirAsked` 也不复位（之后再也弹不出「选择文件夹」，整批后续集数只能拿 blob 链接）。现在先 `w.abort()`（吞掉 reject）再降级，并复位 `dirAsked`。
- **OPFS 合并中转文件只在 `finally` 里挂 120s 定时清理**：页面崩溃/被杀就永久残留 `bh<rand>.mp4` 占源配额。现在每次合并前先枚举 `bh*.mp4`，把 10 分钟以上的一并删掉（`root.values()` 不存在则跳过）。
- **「清空记录」顺手清掉「上次没合并完」标记**（`bilibili_helper_nomerge` 的 session/localStorage 两份 + `bhnmnow` cookie + 内存 `q.noMerge`），并加一次确认——否则那一集永远被判「分开保存」，界面里没有任何恢复入口。
- 复核后判定为设计取舍、不改的：`dnSeen` 在 `bx5u` 之前就认领 cid（失败也认领）；多段 durl 中途失败留下 `_分段1(1)` 半成品；`"unknown"` 桶被所有页面共用；cid 变化即视为新集；`bilibili_helper_batch_cool_<P>` 只写不读；WAR 通配较宽且未申请 `unlimitedStorage`；`bilibili_helper_batch_done` 无上限；`padStart(3)` 在 ≥1000 集时排序错乱；`#durls` 重渲染会让在途进度槽脱钩。
### Changed（发版与仓库清理，下载行为不变）
- 文档同步 3.0.300：README 顶部补发布日期与「文档站 / 更新日志」入口；「验证」一节把过期的 102 项计数换成真实门禁清单（`accept-selfcheck` 231 项 SELF-OK、`verify-u1-bxd` 147、`sim-qm` 238、`sim-durl-panel-batch` 24、`sim-playurl-chain` 12、`acceptance` 16，另列 `sim-o0-resume` 32 / `sim-up-batch` 17 / `sim-merge-fallback` 9 / `sim-ffmpeg-recycle` 10 / `mod-parse-check`）；`docs/architecture.md` 更正主脚本体积（≈43KB → ≈155KB 压缩单文件）并补 `.workflow/knowhow/`、`.workflow/kg/maestro.db` 两项目录说明。
- `docs/index.md` 增「本版要点（3.0.300）」；`docs/WIKI.md` 增「本次更新」；`docs/getting-started.md` 常见问题增两条——**只看到「批量下载合集」按钮、没有单集下载选项**（`durl` 单文件投稿，`s0` 漏传 `durl`）与**同一集被重复下载**（`durl` 分支漏记账），都指向本版修复。
- 知识图谱（kg）同步：新 knowhow 条目 `RCP-bilibili-helper-release-30300` 入库（267 → 268 条，`knowledge_fts` 同步 268 行），`project_metadata.last_sync_head` 更新到当前 HEAD，`VACUUM` 回收空页 13.66MB → 9.09MB，`integrity_check` ok。
- 仓库清理：删 `evidence/` 里 13 个无引用的一次性浏览器探针快照（`browser-p0x`/`browser-coverage-summary`/`dom-api-crosscheck`/`u1-full39-result`，结论已固化在 `docs/verification.md` 与 KNOWLEDGE），脚本类证据（`probe-*.mjs`/`sim-*.mjs`/`verify-*`）全部保留；删本机产物 `.workflow/tmp/normalize-knowhow.json`（195KB）、`网页源码.txt`（542KB 页面快照，含账号态）、`.local/`（0B 本地工具状态）；`.gitignore` 增 `.local/`、`release/`。
- Git 体积：`git gc --prune=now` 把 3 个 pack 合成 1 个（`.git` 284.7MB → 281.5MB），`git fsck` 干净；再试 `repack -adf --window=250 --depth=50` 超过 8 分钟仍未收敛，已放弃——30MB 的 `ffmpeg-core.wasm` 各版本几乎不可 delta，除非重写历史（未做）。
- 发布：tag `v3.0.300` 与 master 一并推到远端；安装包 `bilibili-helper-3.0.300.zip` 只放 GitHub Releases，不入库。

### Verified
- 新增 `evidence/sim-durl-panel-batch.mjs`（24 项，离线确定性，对照组钉死 tag `v3.0.299`）：面板 7 项（修复前「出错了」/修复后「的下载地址」+ 普通/高级模式渲染 + `L` 防御）；批量 12 项（含多段进度槽：每段独立 `<ul class="progress">`，后段进度文本不再覆盖前段备用下载链接）（durl-only 成功3跳过1、多段落 2 文件、同一 `bvid|cid` 只下一次、`bx5` 记账、二轮 0 文件；对照组旧代码多段失败、不记账、勾跳过仍再下一遍 6 文件、重复条目下两次）；跨腿 2 项（UP 桶记过、换合集按钮：新代码 0 文件 / 旧代码重下 2 文件）。
- `verify-u1-bxd.mjs` 147 项（新增 A73–A117，其中 A80–A90 为多专家审计回归：U 空播放数据守卫 / 网络错误可读文案 / 面板解析兜底 / await z 兜底 / 失败只撤本轮记账 / bhx 自命中 / 无流不计冷却 / setLS 统一写 / 后缀推断+href 转义 / seed 消息守卫 / UP 缓存上限；A91–A110 为第三轮审计回归：续传键按视频|cid 隔离 / `globalThis.q` 挂回 / 取消可中断当前集 / 链接留最近 6 集 / 入口守卫给反馈 / cancel 复位 / localStorage 读取兜底 / 单集与批量互斥 / mergeWhy 每集清零 / 文件名按字节截断 / durl 反序列化兜底 / 日志不二次转义 / 状态改 textContent / OPFS 中转清理 / playurl 解析兜底 / seed 跳转按 pathname / UI 读取兜底 / 分开保存提示转义 / A109–A110 跨文件契约：seed 注入的 `<script id>` 与面板宿主 id 必须与主脚本 `G`/`B` 同名、`dataset.internals` 必须带 `manifest`+`baseUrl`，否则 `F()` 抛错连 ffmpeg `baseUrl` 都拿不到）；`sim-qm.mjs` 238 项（新增 Q237/Q238：单视频页「单独下载」点击路径 `t0` 对 durl 投稿——单段只调一次 `R` 且名字不带分段后缀、并清掉上一集遗留的 `mergeSaves`；三段抛「分段过多，请在兼容模式下载」且不误调 `R`。此前 `t0` 只被 dash 用例覆盖，`durl` 单段提前返回这条正是用户点的那个按钮）；`sim-o0-resume.mjs` 32 项；`sim-up-batch.mjs`、`acceptance.mjs` 16 项、`mod-parse-check` 全绿；`accept-selfcheck.mjs` 全绿（含 durl / playurl 端到端两道回归门）。
- 新增 `evidence/sim-playurl-chain.mjs`（12 项，端到端）：把真机取样 `evidence/bv142-playurl.json`（3 条 `dash:null`+`durl`，含本单 `BV142xk6wE3Z` cid=43205986109 size=20142522）直接喂进真实的 `d0`→`U`→`s0`→`T` 与 `l0`/`L`，钉死「解析出 https 直链 → 面板标题是「的下载地址」→ `#durls` 出现 `<a download=…mp4 href=真 CDN 地址>` → `s0` 把 `durl` 交给面板」整条链；对照组钉死 tag `v3.0.299` 的 `s0`（解构漏 `durl`）在同一份真实数据下必「出错了:( 无可用下载链接」，即用户报的第一条 bug 的端到端复现/回归。另含守卫：接口 `dash/durl` 双空返回 `INVALID_RESPONSE`（不冒充成功）、未登录时文案指向「请先登录」、真实 `bxExt` 仍做 `.m4s→.mp4` 映射。此前 durl 覆盖都从渲染或批量切入、用手工造的数据，`d0`/`U` 解析层与 `s0` 的传递关系只有静态断言。

## [3.0.299] - 2026-10-08

### Changed（仓库清理，下载行为不变）
- 删掉工作区里已发布过的本地安装包，以及 maestro 的向量索引、会话、恢复记录和搜索缓存。这些本来就不进 git。
- 修好知识库里一条标题引号写坏、无法被 maestro 读取的条目。
- `ffmpeg-core.wasm` 仍留在仓库里，手动打开 wasm 合并时还要用。发布用的安装包继续不带它。已发出的旧版本安装包仍留在 GitHub Releases，不从远端删掉。

### Verified
- `sim-qm.mjs` 仍为 236 项；`verify` 102 项；selfcheck 全绿。

## [3.0.298] - 2026-10-08

### Changed（不到 4 个字的完整集名也会说明）
- 以前不到 4 个字、又和完整集名一样的链接，只走短链接那句，不写「完整名字一样」。
- 现在这种仍是本扩展留下的链接，也会写还有几个和某一集的完整名字一样，请先点保存。两集以上共用时，两句都会留着。不是本扩展留下的短链接，即使名字一样，也不会写这句。

### Verified
- `sim-qm.mjs` 236 项；`verify` 102 项；selfcheck 全绿。

## [3.0.297] - 2026-10-08

### Changed（和完整集名一样也会说明）
- 以前和某一集的完整名字一样、还留在页面上的链接，这句说明不另写。
- 现在这种至少 4 个字、仍是本扩展留下的链接，会写还有几个，请先点保存。不到 4 个字的完整集名，仍走短链接那句。

### Verified
- `sim-qm.mjs` 235 项；`verify` 102 项；selfcheck 全绿。

## [3.0.296] - 2026-10-08

### Changed（只像某一集的一部分也会说明）
- 以前名字里有某一集的开头、结尾或完整一段时，不会写成对不上，页面上也不另说。
- 现在这种仍留在页面上的本扩展链接，会写还有几个只像某一集的一部分，请先点保存。和某一集的完整名字一样的链接，仍不会另写。

### Verified
- `sim-qm.mjs` 234 项；`verify` 102 项；selfcheck 全绿。

## [3.0.295] - 2026-10-08

### Changed（较长又对不上的链接也会说明）
- 以前至少 4 个字、又对不上任何一集的链接，这句说明不写。
- 现在这种仍留在页面上的本扩展链接，也会写还有几个，请先点保存。名字里有某一集的开头、结尾或完整一段时，不会写成对不上。网页上别的下载仍不算。

### Verified
- `sim-qm.mjs` 233 项；`verify` 102 项；selfcheck 全绿。

## [3.0.294] - 2026-10-08

### Changed（对不上任何一集的短链接也会说明）
- 以前和任何一集的名字都对不上的短链接，这句说明不算。
- 现在这种仍留在页面上的本扩展链接，也会写还有几个，请先点保存。网页上别的下载不会算进去。至少 4 个字又对不上的链接，仍不会写出来。

### Verified
- `sim-qm.mjs` 232 项；`verify` 102 项；selfcheck 全绿。

## [3.0.293] - 2026-10-08

### Changed（只属于一集的短链接也会说明）
- 以前不到 4 个字、又不是两集以上共用的链接，这句说明不算。
- 现在只属于一集但仍留在页面上的短链接，也会写还有几个，请到对应那一行保存。和任何一集的名字都对不上的短链接，仍不会算进去。

### Verified
- `sim-qm.mjs` 231 项；`verify` 102 项；selfcheck 全绿。

## [3.0.292] - 2026-10-08

### Changed（短名字少了会改数字或去掉）
- 以前后面某一集没有共用短名字时，上一句说明仍留着，数字不减。
- 现在按页面上还在、而且至少两集都有的短链接重数。少了就改数字，没有了就去掉。不到 4 个字但不是两集以上共用的链接，这句说明不会算进去。

### Verified
- `sim-qm.mjs` 230 项；`verify` 102 项；selfcheck 全绿。

## [3.0.291] - 2026-10-08

### Changed（完成或取消时仍留着这句说明）
- 以前全部完成或已取消那一行会把「短名字别的集也在用」换掉。
- 现在这两行后面仍留着这句。后面某一集没有共用短名字时，上一句说明仍会留着，数字不会跟着减少。

### Verified
- `sim-qm.mjs` 229 项；`verify` 102 项；selfcheck 全绿。

## [3.0.290] - 2026-10-08

### Changed（等待下一集时仍留着这句说明）
- 以前顶部写了「短名字别的集也在用」之后，等到下一集那一行会把这句换掉。
- 现在等待下一集时，这句仍留在那一行后面。全部完成或已取消那一行仍会换掉。

### Verified
- `sim-qm.mjs` 228 项；`verify` 102 项；selfcheck 全绿。

## [3.0.289] - 2026-10-08

### Changed（共用短名字会说明留在哪一行）
- 以前别的集也有同样的短名字时，整页不放开，也不说还留着。
- 现在顶部会写还有几个短名字没放开，请到对应那一行保存。链接本身仍留在那一行，避免放开错集。

### Verified
- `sim-qm.mjs` 227 项；`verify` 102 项；selfcheck 全绿。

## [3.0.288] - 2026-10-08

### Changed（这一集独有的短段也放开）
- 以前重试时，不到 4 个字、又没有这一集序号、又不是完整集名的一段，整页查找不会放开。
- 现在这段只出现在这一集、这一批别的集没有同样的一段，再短也会放开。别的集也有同样的短段时，仍不会放开，避免放开错集。

### Verified
- `sim-qm.mjs` 226 项；`verify` 102 项；selfcheck 全绿。

## [3.0.287] - 2026-10-08

### Changed（没列上的符号也会切开）
- 以前重试时，只认已经列过的符号。没列上的符号中间那一段不会放开。
- 现在只要不是文字或数字，就当成隔开。分开的一段至少 4 个字，或文件名带了这一集序号，才会放开。不到 4 个字、又没有序号、又不是完整集名的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 225 项；`verify` 102 项；selfcheck 全绿。

## [3.0.286] - 2026-10-08

### Changed（逗号括号星星分开的一段也放开）
- 以前重试时，逗号、六角括号、波浪破折号或星星中间的一段不会放开。
- 现在这些符号分开的一段，至少 4 个字，也会放开。不到 4 个字、又没有这一集序号、又不是完整集名的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 225 项；`verify` 102 项；selfcheck 全绿。

## [3.0.285] - 2026-10-08

### Changed（带序号的短段也放开）
- 以前重试时，不到 4 个字的一段，即使文件名带了这一集序号，只要不是开头或结尾，也不会放开。
- 现在文件名带了这一集序号，这段又是集名里用符号分开的完整一段，再短也会放开。没有序号、又不是完整集名的短段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 224 项；`verify` 102 项；selfcheck 全绿。

## [3.0.284] - 2026-10-08

### Changed（引号反引号分开的一段也放开）
- 以前重试时，引号或反引号中间的一段不会放开。
- 现在直引号、弯引号或反引号分开的一段，至少 4 个字，也会放开。不到 4 个字的一段，或用还没列上的生僻符号隔开、又不是完整集名的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 223 项；`verify` 102 项；selfcheck 全绿。

## [3.0.283] - 2026-10-08

### Changed（反斜杠分开的一段也放开）
- 以前重试时，反斜杠中间的一段不会放开。
- 现在半角或全角反斜杠分开的一段，至少 4 个字，也会放开。引号、反引号或其他没列上的符号隔开的一段，以及不到 4 个字的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 222 项；`verify` 102 项；selfcheck 全绿。

## [3.0.282] - 2026-10-08

### Changed（星号百分号分开的一段也放开）
- 以前重试时，星号、百分号、脱字符或美元符号中间的一段不会放开。
- 现在这些符号分开的一段，至少 4 个字，也会放开。反斜杠或其他没列上的符号隔开的一段，以及不到 4 个字的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 221 项；`verify` 102 项；selfcheck 全绿。

## [3.0.281] - 2026-10-08

### Changed（波浪号井号分开的一段也放开）
- 以前重试时，波浪号、井号、加号、等号、at 或竖线中间的一段不会放开。
- 现在这些符号分开的一段，至少 4 个字，也会放开。星号、百分号或其他没列上的符号隔开的一段，以及不到 4 个字的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 220 项；`verify` 102 项；selfcheck 全绿。

## [3.0.280] - 2026-10-08

### Changed（句号问号分开的一段也放开）
- 以前重试时，句号、问号、叹号或分号中间的一段不会放开。
- 现在这些符号分开的一段，至少 4 个字，也会放开。波浪号、井号或其他没列上的符号隔开的一段，以及不到 4 个字的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 219 项；`verify` 102 项；selfcheck 全绿。

## [3.0.279] - 2026-10-08

### Changed（顿号书名号分开的一段也放开）
- 以前重试时，顿号、书名号或括号中间的一段不会放开。
- 现在这些符号分开的一段，至少 4 个字，也会放开。句号、问号或其他没列上的符号隔开的一段，以及不到 4 个字的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 218 项；`verify` 102 项；selfcheck 全绿。

## [3.0.278] - 2026-10-08

### Changed（间隔号冒号横线分开的一段也放开）
- 以前重试时，只用下划线和空格把集名分成一段。间隔号、冒号、横线或斜杠中间的一段不会放开。
- 现在这些符号分开的一段，至少 4 个字，也会放开。顿号、书名号或其他符号隔开的一段，以及不到 4 个字的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 217 项；`verify` 102 项；selfcheck 全绿。

## [3.0.277] - 2026-10-08

### Changed（短集名或完整一段重试也放开）
- 以前集名不到 4 个字、文件名又没有这一集序号时，整页查找不会放开。中间不到 6 个字、又不是完整一段时也一样。
- 现在文件名去掉序号和扩展名后，和集名完全一样，再短也会放开。用下划线或空格分开的一段，至少 4 个字，也会放开。不是完整集名、也不是这样分开的一段，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 216 项；`verify` 102 项；selfcheck 全绿。

## [3.0.276] - 2026-10-08

### Changed（集名中间一段重试也放开）
- 以前重试时，文件名只含集名中间的一段，整页查找不会放开旧链接。
- 现在这段至少 6 个字，并且就在集名里面，也会放开。带这一集序号时，4 个字的中间一段也会放开。不到 4 个字又没有序号，或中间这段不到 6 个字又没有序号，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 215 项；`verify` 102 项；selfcheck 全绿。

## [3.0.275] - 2026-10-08

### Changed（集名后半段重试也放开）
- 以前重试时，文件名只含集名后半段，整页查找不会放开旧链接。
- 现在后半段至少 4 个字，并且集名正是以这段结尾，也会放开。带这一集序号时，2 个字的开头或结尾也会放开。只含中间一段，或不到 4 个字又没有序号，整页查找仍不会放开。

### Verified
- `sim-qm.mjs` 214 项；`verify` 102 项；selfcheck 全绿。

## [3.0.274] - 2026-10-08

### Changed（集名被截断时重试也放开）
- 以前重试时，文件名只含集名开头的一段、又不以完整集名结尾，整页查找不会放开旧链接。
- 现在去掉序号和扩展名后，剩下至少 4 个字且集名正是从这段开头，重试会放开。只含集名后半段，或不到 4 个字，整页查找仍不会放开。这一行自己的链接仍会放开。

### Verified
- `sim-qm.mjs` 213 项；`verify` 102 项；selfcheck 全绿。

## [3.0.273] - 2026-10-08

### Changed（已有原因时再补上次放不下）
- 以前顶部后面已经有别的原因时，数据库晚到就不再补「上次放不下」。
- 现在这一集还没过去时，会补在那条原因后面。已经写过的不再重复。下一集已经开始时，顶部仍不补上一集。

### Verified
- `sim-qm.mjs` 212 项；`verify` 102 项；selfcheck 全绿。

## [3.0.272] - 2026-10-08

### Changed（失败结果后面也补上）
- 以前这一行已经写成失败结果时，数据库晚到就不再补原因。
- 现在失败那一行后面会补上「这一集上次在页面里放不下，这次分开保存」。成功或跳过的那一行仍不改。

### Verified
- `sim-qm.mjs` 211 项；`verify` 102 项；selfcheck 全绿。

## [3.0.271] - 2026-10-08

### Changed（两集之间顶部也补上）
- 以前这一集已经结束、下一集还没标成当前时，数据库晚到就不再补到顶部。
- 现在这段空档里，顶部没有别的原因，也会补上。下一集已经开始时，顶部仍不补上一集。

### Verified
- `sim-qm.mjs` 210 项；`verify` 102 项；selfcheck 全绿。

## [3.0.270] - 2026-10-08

### Changed（还是当前这一集时顶部也补上）
- 以前数据库晚到、顶部已经从「正在处理」换成下载进度时，顶部不再补原因。
- 现在只要这一行还是当前这一集，顶部没有别的原因，就补上。已经不是当前这一集，或顶部写的是别的一集，仍不补。

### Verified
- `sim-qm.mjs` 209 项；`verify` 102 项；selfcheck 全绿。

## [3.0.269] - 2026-10-08

### Changed（顶部已经换掉时仍补到这一行）
- 以前数据库晚到、顶部已经不是这一集时，原因就不再补。
- 现在只要这一行还是在等、正在重试，或只写了「这次分开保存」，仍会补上原因。这一行已经写成别的结果时，不再改它。顶部已经换掉时，顶部本身仍不补。

### Verified
- `sim-qm.mjs` 208 项；`verify` 102 项；selfcheck 全绿。

## [3.0.268] - 2026-10-08

### Changed（数据库晚到仍补上这一集）
- 以前数据库超过约 0.4 秒还没回应，开头就只写「正在处理」，不再补原因。每一集还会为了这个查询停一下。
- 现在开头不再为数据库停住。数据库稍后对得上，并且顶部还是这一集的「正在处理」，就补上原因。已经换成别的原因，或已经到下一集，就不再补。

### Verified
- `sim-qm.mjs` 207 项；`verify` 102 项；selfcheck 全绿。

## [3.0.267] - 2026-10-08

### Changed（页面根上的名字开头就写上）
- 以前名字只写在页面根上，或只在跳过那条网站记录里时，开头仍只写「正在处理」。
- 现在页面对得上留下的文件名或跳过名单，开头就写上原因。数据库超过约 0.4 秒还没回应时，开头仍只写「正在处理」。

### Verified
- `sim-qm.mjs` 206 项；`verify` 102 项；selfcheck 全绿。

## [3.0.266] - 2026-10-08

### Changed（中断记录和数据库对得上时开头就写上）
- 以前名字只在中断记录、网站记录的分条名单，或浏览器数据库里时，开头仍只写「正在处理」。
- 现在这三处对得上，开头就写上原因。数据库超过约 0.4 秒还没回应，或名字只写在页面根上时，开头仍只写「正在处理」。

### Verified
- `sim-qm.mjs` 205 项；`verify` 102 项；selfcheck 全绿。

## [3.0.265] - 2026-10-08

### Changed（名单里已经记得时开头就写上）
- 以前还没标成重试、也还没写上「这次分开」时，这一集开头只写「正在处理」，即使名单里已经记得要分开。
- 现在本机名单、页面名单、记下的文件名，或「名单已满」「上次没写完」这些记录对得上时，开头就写上原因。只在浏览器数据库里，或只留在另一条中断记录里时，开头仍只写「正在处理」。

### Verified
- `sim-qm.mjs` 204 项；`verify` 102 项；selfcheck 全绿。

## [3.0.264] - 2026-10-08

### Changed（一开始就知道分开时写在正在处理后面）
- 以前下一集一开始，顶部只写「正在处理」。已经知道要分开，或这一轮是重试，也要等后面才写上。
- 现在一开始就知道要分开时，这句后面写「这次分开保存，不再合成」。这一轮是重试时，写「正在重试」。还没决定分开、也不是重试时，仍只写「正在处理」。

### Verified
- `sim-qm.mjs` 203 项；`verify` 102 项；selfcheck 全绿。

## [3.0.263] - 2026-10-08

### Changed（冷却和收起时也留下原因）
- 以前冷却、等下一集，以及页面被收起后再打开，顶部会整行换掉，分开的原因就没了。
- 现在这几句后面仍会留下原因。下一集真正开始时的「正在处理」会换掉上一集的原因，这一集的新原因要等决定分开才写上。

### Verified
- `sim-qm.mjs` 202 项；`verify` 102 项；selfcheck 全绿。

## [3.0.262] - 2026-10-08

### Changed（再点或取消时也留下原因）
- 以前下载还在进行时再点一次，或点取消，顶部会整行换成这句提示，分开的原因就没了。
- 现在这两句后面仍会留下原因。每一集开始时的「正在处理」，以及冷却、收起这些提示，仍会整行换掉。

### Verified
- `sim-qm.mjs` 201 项；`verify` 102 项；selfcheck 全绿。

## [3.0.261] - 2026-10-08

### Changed（别的提示换掉顶部时留下原因）
- 以前进度提示或「先放开上一集」会把顶部整行换掉，分开的原因要等下一次改写才回来。
- 现在这两处换字时，如果原因还在，会留在「｜」后面。直接整行改写、又不经过这两处的提示，仍可能把原因换掉。

### Verified
- `sim-qm.mjs` 200 项；`verify` 102 项；selfcheck 全绿。

## [3.0.260] - 2026-10-08

### Changed（顶部正在处理也写上原因）
- 以前分开的原因只写在这一集那一行。顶部「正在处理」不会跟着改。这一行如果还没有状态文字，也写不上。
- 现在顶部保留原来的进度，后面加上「｜」和原因。这一行还没有状态文字、并且正在下载时，会补上一小段再写原因。后面如果整行被别的提示替换，原因要等下一次改写才回到顶部。

### Verified
- `sim-qm.mjs` 199 项；`verify` 102 项；selfcheck 全绿。

## [3.0.259] - 2026-10-08

### Changed（中途改了原因马上写到这一行）
- 以前下载过程中才改成的原因，要等下一次进度，批量这一行才换成新原因。
- 现在一写上新原因，这一行马上换成这句。这一行还没有状态文字时，仍写不上。

### Verified
- `sim-qm.mjs` 198 项；`verify` 102 项；selfcheck 全绿。

## [3.0.258] - 2026-10-08

### Changed（还没收到进度也先写上原因）
- 以前批量这一行要等第一段进度才改成分开的原因。决定分开之后、进度到来之前，仍是原来的字。
- 现在一决定分开并且已经有原因，马上写到这一行。后面进度再来，仍会再写一次。

### Verified
- `sim-qm.mjs` 197 项；`verify` 102 项；selfcheck 全绿。

## [3.0.257] - 2026-10-08

### Changed（批量这一行也写上分开的原因）
- 以前分开的原因只出现在这一段的进度上。批量列表那一行在结束前仍只显示下载进度。
- 现在一开始收到进度，这一行就改成具体原因，例如「留下的文件已经不在，这次分开保存」。没有单独原因时，这一行先不动。

### Verified
- `sim-qm.mjs` 196 项；`verify` 102 项；selfcheck 全绿。

## [3.0.256] - 2026-10-08

### Changed（分开保存时写明具体原因）
- 以前文件已经不在、或者因为别的原因改成分开保存时，下载进度和记录仍只说「两份加起来太大」。原因已经记好，却没有写出来。
- 现在进度上会先写具体原因，例如「留下的文件已经不在，这次分开保存」。记录也写这个原因。没有单独原因时，仍说两份加起来太大。

### Verified
- `sim-qm.mjs` 195 项；`verify` 102 项；selfcheck 全绿。

## [3.0.255] - 2026-10-08

### Changed（三处都写不上时这个标记交给扩展）
- 以前浏览记录、本机保存和 cookie 都写不上，页面重新打开后就忘了「文件不在要分开」，重试又会去合成。
- 现在一记下这个集名，就交给扩展。关掉页面时如果还留着，再交一次。下次打开，扩展会把集名放回页面。取回成功，或已经分开保存，扩展里的这份也会清掉。

### Verified
- `sim-qm.mjs` 194 项；`verify` 102 项；selfcheck 全绿。

## [3.0.254] - 2026-10-08

### Changed（重新打开仍记得文件不在就分开）
- 以前「留下的文件不在就分开」只记在内存里。页面关掉再打开，这个标记会丢，重试又会去合成。
- 现在会写进浏览记录和本机保存。集名不太长时再写入 cookie。重新打开先读回来，只对这一集生效。取回成功，或已经分开保存，三处都会清掉。

### Verified
- `sim-qm.mjs` 193 项；`verify` 102 项；selfcheck 全绿。

## [3.0.253] - 2026-10-08

### Changed（留下的文件不在时这次分开保存）
- 以前提示说再取留下的那份，但文件已经不在时，重试仍会再合成一次，页面可能再次放不下。
- 现在只对刚才记下的这一集生效。文件还在就取回，并清掉这个标记。文件不在就这次分开保存，并写明「留下的文件已经不在，这次分开保存」。下一集不会被这个标记带上。

### Verified
- `sim-qm.mjs` 192 项；`verify` 102 项；selfcheck 全绿。

## [3.0.252] - 2026-10-08

### Changed（三处都写不上时跳过名单交给扩展）
- 以前浏览记录、本机保存和 cookie 都写不上，跳过名单会丢，数据库里的旧名字仍会让下次拆开。
- 现在一决定跳过，就交给扩展保存。关掉页面时如果还留着，再交一次。下次打开，扩展会把集名放回页面。数据库写成功，或这一集又一次失败，扩展里的这份也会清掉。

### Verified
- `sim-qm.mjs` 191 项；`verify` 102 项；selfcheck 全绿。

## [3.0.251] - 2026-10-08

### Changed（跳过名单写不上时改记到本机）
- 以前数据库超时后的跳过名单只写在本次浏览记录里。记录写不上，数据库里的旧名字仍会让下次拆开。
- 现在同时写到本机保存。记录写不上时，本机保存仍会写。两边都写不上、而且集名不太长时，再写到 cookie。下次先看浏览记录，没有再看本机，再看 cookie。写成功或这一集又一次失败，三处都会清掉。

### Verified
- `sim-qm.mjs` 190 项；`verify` 102 项；selfcheck 全绿。

## [3.0.250] - 2026-10-08

### Changed（名单数据库没回应也不挡住取出）
- 以前取回成功后要等数据库把分开标记删掉，数据库没有回应时，文件交不出去，这一集也会留在名单里。
- 现在先清掉本次记录、本机记录和「正在合并」的记号，数据库最多再等约 1.5 秒。超时就把这一集记到跳过名单，下次不会因为数据库里的旧名字再拆开。数据库后来写成功，或这一集又一次失败，会去掉这个跳过。

### Verified
- `sim-qm.mjs` 189 项；`verify` 102 项；selfcheck 全绿。

## [3.0.249] - 2026-10-08

### Changed（取回成功后忘掉分开保存）
- 以前留下的文件取回成功后就直接返回，这一集仍记着「下次分开保存」。再下一次会不必要地拆开。
- 现在取回成功、交给保存之前，先从本次记录、本机记录和数据库里去掉这一集的分开标记，并清掉「正在合并」的记号。没取回成功时，标记仍留着。

### Verified
- `sim-qm.mjs` 188 项；`verify` 102 项；selfcheck 全绿。

## [3.0.248] - 2026-10-08

### Changed（留下文件后失败提示改为再取那份）
- 以前文件已经留下，失败提示仍说「点重试会分开保存」。再点一次其实会先取回留下的那份，提示和实际不一致。
- 现在只要文件名已经记下，提示改为「合并时没放进页面，点重试会再取刚才留下的那份」。没记下时，仍说分开保存。下一集开始会先清掉这个标记，避免把上一集的提示套到下一集。

### Verified
- `sim-qm.mjs` 187 项；`verify` 102 项；selfcheck 全绿。

## [3.0.247] - 2026-10-08

### Changed（关掉页面前先把文件名交给扩展）
- 以前数据库还没写完，页面就被关掉，留下的文件名会丢。
- 现在一留下文件名，就先交给扩展保存。关掉页面时如果还留着，再交一次。下次打开，扩展会把名字放回页面。取出或发现文件已经不在，扩展里的这份也会清掉。

### Verified
- `sim-qm.mjs` 186 项；`verify` 102 项；selfcheck 全绿。

## [3.0.246] - 2026-10-08

### Changed（三处都写不上时文件名记进数据库）
- 以前浏览记录、本机保存和 cookie 都写不上时，留下的文件名会丢。名字超过约 3500 字时，cookie 也不会写。
- 现在这三处写完后，再把文件名记进浏览器自己的数据库 `bilibili_helper_opfs`。下次如果前三处都没有，就从数据库取。已经记下这一集之后才读数据库，不会挡住「已经记住」。数据库超过约 1.5 秒没有回应，就不再等。

### Verified
- `sim-qm.mjs` 185 项；`verify` 102 项；selfcheck 全绿。

## [3.0.245] - 2026-10-08

### Changed（浏览记录写不上时文件名改记到本机）
- 以前取回失败留下的文件名只写在本次浏览记录里。记录写不上，重试就不知道去取哪一份，只能重新下载。
- 现在同时写到本机保存。记录写不上时，本机保存仍会写。两边都写不上、而且名字不太长时，再写到 cookie。下次先看浏览记录，没有再看本机，再看 cookie。取出或发现文件已经不在，三处都会清掉。

### Verified
- `sim-qm.mjs` 184 项；`verify` 102 项；selfcheck 全绿。

## [3.0.244] - 2026-10-08

### Changed（取回失败先放开旧链接再试，仍失败就留下文件）
- 以前文件已经写进浏览器文件夹，取回两次都失败时，原件已经放开，这一次只能重新下载。
- 现在会先放开旧链接再取一次。还是失败，就把文件名记下。同一集再点一次时，先取回这一份，不再重新下载。取不到或不是同一集，仍按原来的方式下载。

### Verified
- `sim-qm.mjs` 183 项；`verify` 102 项；selfcheck 全绿。

## [3.0.243] - 2026-10-08

### Changed（两分钟和失效也扫普通链接）
- 以前约两分钟提醒、失效时改文字，以及切回页面时补提醒，都只看带 `download` 的链接。
- 现在这些时候也会看已经在页面上、指向这份文件的普通链接。带 `download` 的检查仍留着。不是这份文件的链接不会被改成十分钟后失效。

### Verified
- `sim-qm.mjs` 182 项；`verify` 102 项；selfcheck 全绿。

## [3.0.242] - 2026-10-08

### Changed（一分钟也扫后来出现的普通链接）
- 以前一分钟定时器只看带 `download` 的链接。后来才出现、又没有 `download` 的本页链接，不会被补上「请尽早保存」。
- 现在到了一分钟，也会看已经在页面上、指向这份文件的普通链接，并补上这句。两分钟提醒和失效时改文字，仍只改带 `download` 的链接。

### Verified
- `sim-qm.mjs` 181 项；`verify` 102 项；selfcheck 全绿。

## [3.0.241] - 2026-10-08

### Changed（别的保存链接一出现就提醒）
- 以前除了「点击这里保存」和分开保存这两类，别的本页链接要等大约一分钟，才出现「请尽早保存」。
- 现在链接一准备好，已经在页面上、指向这份文件的链接会马上补上这句。还没出现的，仍等一分钟定时器。不是这份文件的链接不会被写成十分钟后失效。

### Verified
- `sim-qm.mjs` 180 项；`verify` 102 项；selfcheck 全绿。

## [3.0.240] - 2026-10-08

### Changed（不报告剩余空间时无名旧链接也放开）
- 以前浏览器不报告剩余空间时，没记下名字、加起来不到约 128MB 的旧链接还会留着，包括没记下大小的。
- 现在下一轮开始前，这些没记下名字的旧链接也会放开，并写明是因为浏览器没报告剩余空间。记下名字的仍留着。页面有报告、而且用得还不到一半时，还能点的无名链接仍留着。

### Verified
- `sim-qm.mjs` 179 项；`verify` 102 项；selfcheck 全绿。

## [3.0.239] - 2026-10-08

### Changed（单集按下时就记下）
- 以前单集要等点击处理开始，才记下「这次如果卡住，下次分开保存」。按下之后、点击之前被关掉，下一次仍会再合成。
- 现在手指或鼠标按下单集下载时就记下。松手时如果没落在这个链接上，会把这笔记清掉，避免误伤下一次。点击开始后仍用同一笔，不会被当成上一次失败。

### Verified
- `sim-qm.mjs` 178 项；`verify` 102 项；selfcheck 全绿。

## [3.0.238] - 2026-10-08

### Changed（不能逐段做成文件且较大也分开）
- 以前浏览器不能逐段做成文件时，不管多大，都会把各段攒成一整份。
- 现在这些段超过约 4MB，或页面已经用过一半，就不再攒，直接说页面放不下，点重试会分开保存。不大、页面也还空时，仍按原来的方式做成文件。

### Verified
- `sim-qm.mjs` 177 项；`verify` 102 项；selfcheck 全绿。

## [3.0.237] - 2026-10-08

### Changed（内存里较大的一整份也分开）
- 以前临时文件没写成时，内存里的各段不管多大，都会再攒成一整份。
- 现在这些段超过约 4MB，或页面已经用过一半，就不再攒，直接说页面放不下，点重试会分开保存。不大、页面也还空时，仍按原来的方式做成文件。浏览器不能逐段做成文件时，小文件的旧做法还在。

### Verified
- `sim-qm.mjs` 176 项；`verify` 102 项；selfcheck 全绿。

## [3.0.236] - 2026-10-08

### Changed（第二次临时文件建不起来且较大就分开）
- 以前第二次临时文件建不起来时，不管还剩多少，都会在页面里攒成一整份。
- 现在剩下的超过约 4MB，或页面已经用过一半，就不再攒，直接说页面放不下，点重试会分开保存。剩下的不大、页面也还空时，仍按原来的方式做成文件。

### Verified
- `sim-qm.mjs` 175 项；`verify` 102 项；selfcheck 全绿。

## [3.0.235] - 2026-10-08

### Changed（取回失败或写到一半不再攒整份）
- 以前临时文件写完但取不回来时，会再用已经放开的原件在页面里攒成一整份。写到一半失败时，退路也是在页面里攒整份。
- 现在取不回来会再试一次。还是取不回来，或原件已经没了，就直接说页面放不下，点重试会分开保存，不再攒整份。写到一半时，会再开一个临时文件一段段写入。这段也失败，才仍按原来的方式做成文件。

### Verified
- `sim-qm.mjs` 174 项；`verify` 102 项；selfcheck 全绿。

## [3.0.234] - 2026-10-08

### Changed（不能一段段送出时也包成一段段写入）
- 以前临时写入只有 `write`、没有一段段送出时，会关掉它，再在页面里把各段攒成一整份。
- 现在会先把它包成可以一段段送出的写入，再写入临时文件。包不起来，或写入失败时，仍按原来的方式在页面里做成文件。

### Verified
- `sim-qm.mjs` 173 项；`verify` 102 项；selfcheck 全绿。

## [3.0.233] - 2026-10-08

### Changed（逐段先写入临时文件再取回）
- 以前没有选文件夹时，逐段做成文件会先在页面里攒成一整份。
- 现在如果临时目录的写入能一段段送出，就先写入临时文件，再取回这一份。取回失败，或写入不能一段段送出时，仍按原来的方式在页面里做成文件。

### Verified
- `sim-qm.mjs` 172 项；`verify` 102 项；selfcheck 全绿。

## [3.0.232] - 2026-10-08

### Changed（页面过半就不再留着音频段）
- 以前做成文件时，音频段会再留一份，好在失败时拼回来。页面已经较满时，这两份会叠在一起。
- 现在页面已用超过一半时，不再留着这份音频。后面没有共用同一块内存的段时，会把这一段挪走再送出。页面还不到一半时，失败仍能把音频拼回来。

### Verified
- `sim-qm.mjs` 171 项；`verify` 102 项；selfcheck 全绿。

## [3.0.231] - 2026-10-08

### Changed（第一段过了六成五或本身超过 4MB 也停下）
- 以前第一段不受六成限制，也不受 4MB 限制，要到七成或 8MB 才停。
- 现在第一段如果页面已经用过六成五，会先停下并分开保存。不报告剩余空间、也没自己设上限时，第一段本身超过约 4MB 也会停下。后面几段仍按六成停。自己设了上限时，仍按原来的上限。

### Verified
- `sim-qm.mjs` 170 项；`verify` 102 项；selfcheck 全绿。

## [3.0.230] - 2026-10-08

### Changed（页面过了六成或已送出超过 4MB 就停下）
- 以前页面已经用了不少、但还没到七成时，做成文件会继续送下一段。浏览器不报告剩余空间时，要到 8MB 才停。
- 现在已经用过六成，并且不是第一段时，会先停下并分开保存。不报告剩余空间、也没自己设上限时，送出超过约 4MB 也会停下。七成和 8MB 的原有停法还在。自己设了上限时，仍按原来的上限。

### Verified
- `sim-qm.mjs` 169 项；`verify` 102 项；selfcheck 全绿。

## [3.0.229] - 2026-10-08

### Changed（媒体数据 64KB 之后的加密也说明原因）
- 以前加密标记如果在媒体数据 64KB 之后，会当成没加密，可能继续合成再失败重试。
- 现在会看到大约 128KB 里的加密标记，并说明「视频已加密」或「音频已加密」，改为分开保存。再往后的标记仍不当成加密，避免把整份都扫一遍。

### Verified
- `sim-qm.mjs` 168 项；`verify` 102 项；selfcheck 全绿。

## [3.0.228] - 2026-10-08

### Changed（媒体数据 32KB 之后的加密也说明原因）
- 以前加密标记如果在媒体数据 32KB 之后，会当成没加密，可能继续合成再失败重试。
- 现在会看到大约 64KB 里的加密标记，并说明「视频已加密」或「音频已加密」，改为分开保存。再往后的标记仍不当成加密，避免把整份都扫一遍。

### Verified
- `sim-qm.mjs` 167 项；`verify` 102 项；selfcheck 全绿。

## [3.0.227] - 2026-10-08

### Changed（链接一出现就写上请尽早保存）
- 以前「请尽早保存」要等大约一分钟的定时器。页面一收起，这句可能晚到。
- 现在点击保存的链接，以及分开保存的链接，一出现就写上「请尽早点保存，链接大约十分钟后失效」。一分钟和八分钟的定时器还在，已经写过的不会重复补。

### Verified
- `sim-qm.mjs` 166 项；`verify` 102 项；selfcheck 全绿。

## [3.0.226] - 2026-10-08

### Changed（一分钟时就提醒尽早保存）
- 以前页面一直停在后台时，八分钟的提醒可能被浏览器推迟。
- 现在大约一分钟就会在链接文字后补上「请尽早点保存，链接大约十分钟后失效」。地址还在。八分钟的「请先保存」和十分钟放开都还在。

### Verified
- `sim-qm.mjs` 165 项；`verify` 102 项；selfcheck 全绿。

## [3.0.225] - 2026-10-08

### Changed（回到页面时按已过去的时间补提醒）
- 以前页面被收起时，定时器可能推迟，两分钟前提醒来不及出现。
- 现在记下每个链接的开始时间。回到这一页时，已经超过约八分钟的马上补上「请先保存」，已经超过约十分钟的马上放开。

### Verified
- `sim-qm.mjs` 164 项；`verify` 102 项；selfcheck 全绿。

## [3.0.224] - 2026-10-08

### Changed（链接放开前两分钟先提醒保存）
- 以前超过约十分钟还没点保存，链接会直接失效。
- 现在大约八分钟时，链接文字后面补上「约两分钟后失效，请先保存」。地址还在，仍能点。满十分钟仍会放开。已经写过这句的不再重复补。

### Verified
- `sim-qm.mjs` 163 项；`verify` 102 项；selfcheck 全绿。

## [3.0.223] - 2026-10-08

### Changed（文件名只有集名时重试也会放开）
- 以前重试时，文件名里没有「序号_集名」的旧链接不会放开。
- 现在这一行里的链接都会先放开。页面上别的链接，只要文件名就是这一集的名字，或是以「_集名」结尾，也会放开。名字只是集名的一部分时，仍不动，免得放开别的集。

### Verified
- `sim-qm.mjs` 162 项；`verify` 102 项；selfcheck 全绿。

## [3.0.222] - 2026-10-08

### Changed（重试时不是 blob 的链接也先放开）
- 以前重试这一集时，只有 `blob:` 链接会放开。普通网址的下载链接仍能点。
- 现在这一集名字对得上的下载链接都会先拿掉地址，并写成「这一集重试前已放开，若没保存成功请再下一次」。只有 `blob:` 才会真正释放内存。

### Verified
- `sim-qm.mjs` 161 项；`verify` 102 项；selfcheck 全绿。

## [3.0.221] - 2026-10-08

### Changed（成功行重画前先取出已有链接）
- 以前成功那一行如果没有集名，收尾时会整行重画，行里已经有的下载链接会先被清掉。单段直链保存后也一样。
- 现在重画前先把已有链接拿出来，写回成功说明后再放回去。行里还没有下载链接时，仍按记下的保存项补上。

### Verified
- `sim-qm.mjs` 160 项；`verify` 102 项；selfcheck 全绿。

## [3.0.220] - 2026-10-08

### Changed（没有集名的失败行重画后仍放回已有链接）
- 以前没有集名的失败行收尾时会整行重画，行里已经有的下载链接会先被清掉。
- 现在重画前先把已有链接拿出来，写上回序号、集名和失败说明之后再放回去。行里还没有下载链接时，仍按记下的保存项补上。

### Verified
- `sim-qm.mjs` 159 项；`verify` 102 项；selfcheck 全绿。

## [3.0.219] - 2026-10-08

### Changed（浏览器把这一页收起再打开时放开按钮）
- 以前这一轮中途被浏览器收起、没走到结束时，按钮上的字仍停在「还在下载」。
- 现在这一页被收起后再打开，会放开下载按钮和 UP 按钮，并把重试按钮上的字改回去。总状态会写「这一轮被浏览器收起，按钮已放开，可以再下」。页面直接关掉、没有恢复时，按钮跟着页面一起没了。

### Verified
- `sim-qm.mjs` 158 项；`verify` 102 项；selfcheck 全绿。

## [3.0.218] - 2026-10-08

### Changed（同步记录没有时再写本次浏览记录）
- 以前扩展的同步记录也写不上时，重试说明就没有了。
- 现在再留一份本次浏览记录。关掉这一页还在，关掉整个浏览器才没。下次打开按本地、同步、本次浏览的顺序读。三处都写不上时，仍没有。

### Verified
- `sim-qm.mjs` 157 项；`verify` 102 项；selfcheck 全绿。

## [3.0.217] - 2026-10-08

### Changed（扩展本地记录没有时再写同步记录）
- 以前扩展自己的本地记录也写不上时，重试说明就没有了。
- 现在同时再写一份同步记录。下次打开先读本地，没有再读同步，放回页面根。两份都写不上时，仍没有。

### Verified
- `sim-qm.mjs` 156 项；`verify` 102 项；selfcheck 全绿。

## [3.0.216] - 2026-10-08

### Changed（关页时再交给扩展自己留一份）
- 以前关页时本机记录仍写不上，重试说明就没有了。
- 现在再交给扩展自己留一份。下次打开先放回页面根，原来的读取就能看到。扩展自己也写不上时，仍没有。
- 清单增加 `storage` 权限，只用来留这一句说明。

### Verified
- `sim-qm.mjs` 155 项；`verify` 102 项；selfcheck 全绿。

## [3.0.215] - 2026-10-08

### Changed（关页时把内存里的说明写进本机记录）
- 以前这一页关掉后，只留在内存里的重试说明就没有了。
- 现在关页时再写一遍本机记录、这一页的临时记录、网站记录、标签页、浏览记录和页面根。下次打开按原来的顺序读。这些地方当时仍写不上时，仍没有。

### Verified
- `sim-qm.mjs` 154 项；`verify` 102 项；selfcheck 全绿。

## [3.0.214] - 2026-10-08

### Changed（失败记录和收尾都写不上时留到下一轮）
- 以前失败记录和收尾状态都写不上时，重试说明就没有了。
- 现在收尾先改回标签，再试总状态、页面顶部、按钮和标签。写上才清掉。都写不上就留着，下一轮开始接上。这一页关掉后，仍没有。

### Verified
- `sim-qm.mjs` 153 项；`verify` 102 项；selfcheck 全绿。

## [3.0.213] - 2026-10-08

### Changed（结果行写不上时先记进失败记录）
- 以前结果行也写不上时，重试说明就没有了。
- 现在先记进失败记录，再改这一行。记下了才清掉。这一行改失败，收尾汇总里还有。失败记录也写不上时，收尾再补到总状态或标签。两处都写不上时，仍没有。

### Verified
- `sim-qm.mjs` 152 项；`verify` 102 项；selfcheck 全绿。

## [3.0.212] - 2026-10-08

### Changed（弹窗也出不来时写进结果行）
- 以前弹窗也出不来时，重试说明就没有了。
- 现在留到这一集结束，写在成功或失败那一行后面。结果行也写不上时，仍没有。

### Verified
- `sim-qm.mjs` 151 项；`verify` 102 项；selfcheck 全绿。

## [3.0.211] - 2026-10-08

### Changed（页面根和扩展都写不上时才弹窗）
- 以前页面根和扩展那边都写不上时，重试说明就没有了。
- 现在才弹一个窗，写「这次分开保存，不再合成」或「正在重试」。前面任何一处能写上，都不会弹。弹窗也出不来时，仍没有。

### Verified
- `sim-qm.mjs` 150 项；`verify` 102 项；selfcheck 全绿。

## [3.0.210] - 2026-10-08

### Changed（没有本地数据库时写在页面根上）
- 以前浏览器没有本地数据库时，重试说明就没有了。
- 现在写在页面根上。页面上写不了，就让扩展那边代写。下次开始读出来，写上之后清掉。两边都写不上时，仍没有。

### Verified
- `sim-qm.mjs` 149 项；`verify` 102 项；selfcheck 全绿。

## [3.0.209] - 2026-10-08

### Changed（浏览记录也没有时记进本地数据库）
- 以前浏览记录也写不上时，重试说明就没有了。
- 现在记进浏览器自己的本地数据库。下次开始再读，最多等一秒半。写上之后删掉。浏览器没有这个数据库时，仍没有。

### Verified
- `sim-qm.mjs` 148 项；`verify` 102 项；selfcheck 全绿。

## [3.0.208] - 2026-10-08

### Changed（网站记录和标签页也没有时记在浏览记录里）
- 以前网站记录和这个标签页都写不上时，重试说明就没有了。
- 现在记在当前这一页的浏览记录里。下次开始读出来，写上之后清掉。浏览记录也写不上时，仍没有。

### Verified
- `sim-qm.mjs` 147 项；`verify` 102 项；selfcheck 全绿。

## [3.0.207] - 2026-10-08

### Changed（存储都没有时改用网站记录和标签页）
- 以前本机和这一页的临时记录都记不住时，重试说明就没有了。
- 现在改记在这个网站的小记录里，一天后自己过期。小记录也写不上，就记在这个标签页上。下次开始会读这两处。写出来之后才清掉。这两处也写不上时，仍没有。

### Verified
- `sim-qm.mjs` 146 项；`verify` 102 项；selfcheck 全绿。

## [3.0.206] - 2026-10-08

### Changed（总状态不在时补到页面上，本机记不住就用临时记录）
- 以前总状态那一块不在时，记下的说明要等下次有总状态才写出来。
- 现在当时就补到页面顶部。页面上也加不了，就改标签。两处都写上了才忘掉。本机记不住时，改记在这一页的临时记录里。两边都记不住时，仍没有。

### Verified
- `sim-qm.mjs` 145 项；`verify` 102 项；selfcheck 全绿。

## [3.0.205] - 2026-10-08

### Changed（总状态已有字时也补上上次的说明）
- 以前下次开始时总状态已经有字，记下的说明会被忘掉，不再写出来。
- 现在写在已有的字后面，用分号隔开。写成功才忘掉。总状态那一块不在时，仍留着，等下次。

### Verified
- `sim-qm.mjs` 144 项；`verify` 102 项；selfcheck 全绿。

## [3.0.204] - 2026-10-08

### Changed（页面上也加不了时先记下，下次开始再写）
- 以前页面上加不了一句时，重试说明就没有了。
- 现在先记在本机。下次开始批量时，总状态还空着，就写出来，然后忘掉。本机也记不住时，仍没有。

### Verified
- `sim-qm.mjs` 143 项；`verify` 102 项；selfcheck 全绿。

## [3.0.203] - 2026-10-08

### Changed（标签也改不了时在页面上补一句）
- 以前标签也改不了时，重试说明就没有了。
- 现在在页面最上面补一句粉字，「这次分开保存，不再合成」或「正在重试」。这一轮结束拿掉。页面上加不了一句时，仍没有。

### Verified
- `sim-qm.mjs` 142 项；`verify` 102 项；selfcheck 全绿。

## [3.0.202] - 2026-10-08

### Changed（日志也没有时改标签，结束再改回）
- 以前日志也写不上时，重试说明就没有了。
- 现在改浏览器标签上的字，写成「这次分开保存，不再合成」或「正在重试」。这一轮结束把标签改回去。标签也改不了时，仍没有。

### Verified
- `sim-qm.mjs` 141 项；`verify` 102 项；selfcheck 全绿。

## [3.0.201] - 2026-10-08

### Changed（总状态也没有时写进日志）
- 以前这一行和总状态都写不上时，重试说明就没有了。
- 现在改写进下载助手的日志。日志也写不上时，仍没有。

### Verified
- `sim-qm.mjs` 140 项；`verify` 102 项；selfcheck 全绿。

## [3.0.200] - 2026-10-08

### Changed（这一行写不上时改写到总状态）
- 以前这一行不能追加内容时，重试说明写不上。
- 现在写到上面的总状态。这一行写的时候出错，也会改写到总状态。总状态那一块也没有时，仍写不上。

### Verified
- `sim-qm.mjs` 139 项；`verify` 102 项；selfcheck 全绿。

## [3.0.199] - 2026-10-08

### Changed（不报告剩余空间时，没名字的大链接会放开）
- 以前浏览器不报告剩余空间时，还能点但没记下名字的链接会一直留着。
- 现在保存时记下大小。这种链接加起来超过 128MB，开始批量时会放开，并写成「浏览器没报告剩余空间，没记下名字的大链接已放开」。没那么大时仍留着。浏览器能报告、而且页面还空着时，也仍留着。

### Verified
- `sim-qm.mjs` 138 项；`verify` 102 项；selfcheck 全绿。

## [3.0.198] - 2026-10-08

### Changed（页面较满时放开还能点但没名字的链接）
- 以前页面上还能点、但没记下文件名的旧链接，开始批量时仍留着。
- 现在已用超过一半时，这些也会放开，链接改成「页面较满，没记下名字的链接已放开」。页面还空着，或不报告剩余空间时，还能点的仍留着。

### Verified
- `sim-qm.mjs` 137 项；`verify` 102 项；selfcheck 全绿。

## [3.0.197] - 2026-10-08

### Changed（没有名字也点不了的旧链接会放开）
- 以前这一版之前留在页面里、又没记下文件名的链接，重试时仍占着。
- 现在每次开始批量，这种链接如果页面上也没有地方可点，就放开，并写明「没有名字也点不了的旧链接已放开」。有名字的，或页面上还能点的，不动。

### Verified
- `sim-qm.mjs` 136 项；`verify` 102 项；selfcheck 全绿。

## [3.0.196] - 2026-10-08

### Changed（单集也记下名字）
- 以前不是从批量这一集里保存的、又没带文件名的链接，重试对不上。
- 现在单集一开始记下标题，没有标题就记「单集」。结束或失败都清掉，不会留到下一集。

### Verified
- `sim-qm.mjs` 135 项；`verify` 102 项；selfcheck 全绿。

## [3.0.195] - 2026-10-08

### Changed（没带文件名时用这一集的名字）
- 以前保存时没带文件名，重试对不上，旧文件仍留着。
- 现在批量下载每一集前先记下「序号_集名」。保存时没带名字，就用这个。这一集结束就清掉，不会套到下一集。

### Verified
- `sim-qm.mjs` 134 项；`verify` 102 项；selfcheck 全绿。

## [3.0.194] - 2026-10-08

### Changed（记不住链接时仍按记下的文件名放开）
- 以前整页也列不出链接，或者文件名里没有「序号_集名」，重试时旧文件仍留着。
- 现在保存链接时记下文件名。重试时即使页面上找不到，只要记下的名字对得上，就放开。整批放开时也一起忘掉这些名字。

### Verified
- `sim-qm.mjs` 133 项；`verify` 102 项；selfcheck 全绿。

## [3.0.193] - 2026-10-08

### Changed（这一行列不出链接时按文件名找）
- 以前这一行列不出自己的链接时，旧文件仍留着。
- 现在按「序号_集名」到整页去找下载链接，只放开文件名对得上的。这一行自己能列出时，仍只处理这一行。

### Verified
- `sim-qm.mjs` 132 项；`verify` 102 项；selfcheck 全绿。

## [3.0.192] - 2026-10-08

### Changed（重试这一集先放开它自己的链接）
- 以前页面还空着时，重试不会放开上一轮的链接。失败那一集自己的旧文件仍占着，新的一份又要下来。
- 现在重试每一集时，只放开这一行里的下载链接，并写成「这一集重试前已放开，若没保存成功请再下一次」。其他集的链接不动。页面较满时，上一轮仍会整批放开。

### Verified
- `sim-qm.mjs` 131 项；`verify` 102 项；selfcheck 全绿。

## [3.0.191] - 2026-10-08

### Changed（重试前页面较满先放开上一轮的链接）
- 以前重试一开始，上一轮还没点的下载链接仍占着。页面已经比较满时，这一轮更容易撑住。
- 现在重试时，已用超过一半，或不报告剩余空间，会先放开上一轮的链接，并写明「页面较满，重试前先放开上一轮的链接」。页面还空着时仍留着。

### Verified
- `sim-qm.mjs` 130 项；`verify` 102 项；selfcheck 全绿。

## [3.0.190] - 2026-10-08

### Changed（这一轮结束时改回按钮上的字）
- 以前还在下载时把按钮改成「还在下载」，这一轮结束后仍停在这句，再点也不像原来的重试。
- 现在先记下原来的字。这一轮结束时改回去。

### Verified
- `sim-qm.mjs` 129 项；`verify` 102 项；selfcheck 全绿。

## [3.0.189] - 2026-10-08

### Changed（没有总状态时改按钮上的字）
- 以前总状态那一块不在时，还在下载再点，仍然什么都不显示。
- 现在会把重试按钮改成「还在下载，结束后才能再试」。总状态在时，仍写在总状态上。

### Verified
- `sim-qm.mjs` 128 项；`verify` 102 项；selfcheck 全绿。

## [3.0.188] - 2026-10-08

### Changed（还在下载时再点会说明）
- 以前这一轮还在下时再点，什么都不显示。
- 现在总状态写成「还在下载，这一轮结束后才能再试」。

### Verified
- `sim-qm.mjs` 127 项；`verify` 102 项；selfcheck 全绿。

## [3.0.187] - 2026-10-08

### Changed（重试这一轮再失败仍可再试）
- 以前已经在重试时，这一轮再失败也不会再出现按钮。
- 现在只要还有失败的集，按钮就在。成功的不会再出现。

### Verified
- `sim-qm.mjs` 126 项；`verify` 102 项；selfcheck 全绿。

## [3.0.186] - 2026-10-08

### Changed（重试按钮写明哪些分开保存）
- 以前按钮只写「重试失败 N 集」，看不出这次会不会再合成。
- 现在全部是内存失败时，写成「分开保存失败 N 集」。只有一部分时，写成「重试失败 N 集，其中 M 集分开保存」。都不是时，仍是原来的「重试失败 N 集」。

### Verified
- `sim-qm.mjs` 125 项；`verify` 102 项；selfcheck 全绿。

## [3.0.185] - 2026-10-08

### Changed（重试没有状态时补上一句）
- 以前重试那一行没有原来的状态时，「正在重试」和「这次分开保存」都写不上。
- 现在没有就补一句。内存失败仍写分开保存，其他重试写正在重试。

### Verified
- `sim-qm.mjs` 124 项；`verify` 102 项；selfcheck 全绿。

## [3.0.184] - 2026-10-08

### Changed（普通失败的重试先写成正在重试）
- 以前不是内存失败时，点重试后这一行仍停在失败那句，看不出已经开始。
- 现在这种重试一开始就改成「正在重试」。上次是内存失败时，仍写「这次分开保存，不再合成」。

### Verified
- `sim-qm.mjs` 123 项；`verify` 102 项；selfcheck 全绿。

## [3.0.183] - 2026-10-08

### Changed（重试前先写明这次分开保存）
- 以前点「重试失败」后，这一行还停在失败那句，看不出这次不会再合成。
- 现在上次是内存失败时，重试一开始就改成「这次分开保存，不再合成」。

### Verified
- `sim-qm.mjs` 122 项；`verify` 102 项；selfcheck 全绿。

## [3.0.182] - 2026-10-08

### Changed（放开上一集时说明原因）
- 以前页面过半，或不报告剩余空间时，上一集的链接会放开，总状态不说为什么。
- 现在会写成「页面已经过半，先放开上一集的链接」，或「浏览器没报告剩余空间，先放开上一集的链接」。

### Verified
- `sim-qm.mjs` 121 项；`verify` 102 项；selfcheck 全绿。

## [3.0.181] - 2026-10-08

### Changed（页面还空着时先留着上一集的链接）
- 以前只要开始下这一集的第二份，上一集的下载链接马上放开。
- 现在浏览器报告剩余空间、并且已用不到一半时，先留着。超过一半，或不报告剩余空间时，仍马上放开，避免把页面撑满。

### Verified
- `sim-qm.mjs` 120 项；`verify` 102 项；selfcheck 全绿。

## [3.0.180] - 2026-10-08

### Changed（放开上一集链接时改掉那一行）
- 以前下一集腾出空间时，上一集的下载地址已经失效，那一行仍写着「保存」。
- 现在放开的同时，把那一行改成「链接已放开，若没保存成功请再下一次」。

### Verified
- `sim-qm.mjs` 119 项；`verify` 102 项；selfcheck 全绿。

## [3.0.179] - 2026-10-08

### Changed（下一集开始前放开的链接会说明）
- 以前合集里这一集的下载链接大约一分钟后就悄悄失效，文字还写着可以保存。
- 下一集要腾出空间时，也只写「已交给浏览器」。如果当时没保存成功，看不出来。
- 现在这一集做完后会再留约十分钟。放开时改成「链接已放开，若没保存成功请再下一次」。

### Verified
- `sim-qm.mjs` 118 项；`verify` 102 项；selfcheck 全绿。

## [3.0.178] - 2026-10-08

### Changed（收尾时不再整行重画）
- 以前成功或失败收尾时，整行会重画。已经放上的下载链接先被拿掉，再靠记录放回去。
- 现在这一行还在时，只改状态。链接还在就不重复放。没有这一行时，仍按原来的模板画。

### Verified
- `sim-qm.mjs` 117 项；`verify` 102 项；selfcheck 全绿。

## [3.0.177] - 2026-10-08

### Changed（失败时改掉原来的状态不再另起一行）
- 以前进度写在后面，「等待」还留着。失败时再加一行「✘」，两句叠在一起。
- 现在进度直接改掉「等待」。失败时也改这一句，不再另起一行。下载链接还在。

### Verified
- `sim-qm.mjs` 116 项；`verify` 102 项；selfcheck 全绿。

## [3.0.176] - 2026-10-08

### Changed（合集进度不再盖掉这一集的名字）
- 以前每写一句进度，整行会被换成那一句，集名和已经放上的下载链接都没了。
- 现在合集这一行只在后面追加进度。集名还在。没有集名的单集进度仍按原来的方式显示。

### Verified
- `sim-qm.mjs` 115 项；`verify` 102 项；selfcheck 全绿。

## [3.0.175] - 2026-10-08

### Changed（链接失效前会多留一会儿并说明）
- 以前下载链接大约一分钟后就失效。大文件可能还没保存完，点下去也没反应。
- 现在会再留约十分钟。失效时，链接改成「链接已失效，若没保存成功请再下一次」，不再指向一个空地址。

### Verified
- `sim-qm.mjs` 114 项；`verify` 102 项；selfcheck 全绿。

## [3.0.174] - 2026-10-08

### Fixed（合成成功后这一行重画仍留着下载）
- 以前合成成功后，这一行会重画成「✔ 已保存」，刚才那个下载链接被盖掉。
- 如果浏览器没弹出保存，就只能重下。
- 现在重画之后会把「保存 文件名」放回去。

### Verified
- `sim-qm.mjs` 113 项；`verify` 102 项；selfcheck 全绿。

## [3.0.173] - 2026-10-08

### Fixed（失败行盖掉后仍能放回下载链接）
- 以前这一行已经有下载链接时，不会记进失败名单，点「重试失败的」不会再下这一集。
- 行被盖掉时，单独保存的链接也跟着没了。
- 现在失败都会记上。行被盖掉时，会把保存过的链接放回去。

### Verified
- `sim-qm.mjs` 112 项；`verify` 102 项；selfcheck 全绿。

## [3.0.172] - 2026-10-08

### Changed（单独保存前先说明）
- 以前停下之后直接去存还能留下的那一份，总状态仍停在「这一段停下」。
- 现在会先写成「这一份没做成，正在把音频单独保存」，再去保存。

### Verified
- `sim-qm.mjs` 111 项；`verify` 102 项；selfcheck 全绿。

## [3.0.171] - 2026-10-08

### Changed（视频段不再留一份引用）
- 以前每送出一段都留引用，视频段拼不回音频，却一直占着。
- 现在只留音频段。视频段送完时，总状态写成「视频段已放开，正在送音频」。

### Verified
- `sim-qm.mjs` 110 项；`verify` 102 项；selfcheck 全绿。

## [3.0.170] - 2026-10-08

### Changed（已经送出的音频段还能拼回来）
- 以前音频已经送出几段再停下，那几段只留在没做成的文件里，剩下的是残片，只能丢掉。
- 现在送出前先留一份引用。停下时把已经送出的音频和还没送出的音频拼回「_音频.m4a」。做成之后这份引用会放开。

### Verified
- `sim-qm.mjs` 109 项；`verify` 102 项；selfcheck 全绿。

## [3.0.169] - 2026-10-08

### Changed（停在音频第一段时这段还没送出）
- 以前刚要送音频的第一段就停下时，这一段其实还在，却被当成已经送出而丢掉。
- 现在这一段也会收进「_音频.m4a」。已经送出过音频之后再停下，残片仍然不保存。

### Verified
- `sim-qm.mjs` 108 项；`verify` 102 项；selfcheck 全绿。

## [3.0.168] - 2026-10-08

### Changed（做成文件停在视频段时留下音频）
- 以前逐段做成文件时，视频还没写完就停下的话，音频也一起丢掉。
- 现在如果停在视频段，会把还没送出的音频保存成「_音频.m4a」，并写「只留下了音频，点重试会再下一次」。

### Verified
- `sim-qm.mjs` 107 项；`verify` 102 项；selfcheck 全绿。

## [3.0.167] - 2026-10-08

### Changed（只剩一份时先保存再重试）
- 以前写到一半把视频放开后，如果页面还是放不下，两份都丢掉，只叫你重试。
- 现在先把还在的那一份保存下来。失败行写成「只留下了音频，点重试会再下一次」，下载链接还留在这一行。点重试会分开保存。

### Verified
- `sim-qm.mjs` 106 项；`verify` 102 项；selfcheck 全绿。

## [3.0.166] - 2026-10-08

### Changed（单集一点击就先记一笔）
- 以前单集要点到进度条之后才写下「下次分开保存」。这一步还没写完就被关掉时，下次仍会合成。
- 现在一点击就先记一笔。正式标记写好后擦掉。不合并的下载也会马上擦掉，避免下一集被误分开。

### Verified
- `sim-qm.mjs` 105 项；`verify` 102 项；selfcheck 全绿。

## [3.0.165] - 2026-10-08

### Changed（按下的第一句就先记一笔）
- 以前要先想好编号，再写下「下次分开保存」。这一步还没写完就被关掉时，下次仍会合成。
- 现在一按下就先记一笔。正式标记写好后把这一笔擦掉。如果没写成就被关掉，下次会分开保存，并且只影响这一次。松开按钮没点中时，这一笔也会擦掉。

### Verified
- `sim-qm.mjs` 104 项；`verify` 102 项；selfcheck 全绿。

## [3.0.164] - 2026-10-08

### Changed（取回文件前先放开音频）
- 以前写到浏览器临时目录后，会在音频原件还在时把整份文件读回来。
- 现在先放开音频，总状态写成「原件已放开，正在取回文件」，再读回来。

### Verified
- `sim-qm.mjs` 103 项；`verify` 102 项；selfcheck 全绿。

## [3.0.163] - 2026-10-08

### Changed（合集进度也写到总状态）
- 以前「正在写入文件夹 2/5」「正在逐段做成文件」只出现在这一集自己的进度里。
- 现在合集上方的总状态也会显示同一句。已经点了取消时，不再被这句盖掉。

### Verified
- `sim-qm.mjs` 102 项；`verify` 102 项；selfcheck 全绿。

## [3.0.162] - 2026-10-08

### Changed（写入文件夹时写完视频就放开）
- 以前选了文件夹或写到浏览器临时目录时，整集写完才放开视频和音频。
- 现在写成「正在写入文件夹 2/5」。写完的段马上放开。视频段写完就放开视频原件，再写音频。

### Verified
- `sim-qm.mjs` 101 项；`verify` 102 项；selfcheck 全绿。

## [3.0.161] - 2026-10-08

### Changed（单集失败会重新打开按钮）
- 以前单集合成失败后，清晰度和合并开关会一直是灰的，也不能再点。
- 现在会重新打开这些开关，并写「合并内存不足，再点一次会分开保存，不再进 ffmpeg」。再点一次会分开保存。

### Verified
- `sim-qm.mjs` 100 项；`verify` 102 项；selfcheck 全绿。

## [3.0.160] - 2026-10-08

### Changed（页面放不下的失败，重试会直接分开）
- 以前这种失败只写「合并时页面放不下，点重试会分开保存」。点「重试失败」时，如果没记住标记，还会再合成一次。
- 现在这一行改成「合并内存不足，点重试会分开保存，不再进 ffmpeg」。重试时直接分开保存，不再合成。

### Verified
- `sim-qm.mjs` 99 项；`verify` 102 项；selfcheck 全绿。

## [3.0.159] - 2026-10-08

### Changed（文件夹写失败也不再一次复制成整块）
- 以前写到浏览器文件夹失败后，会先把每一段再复制一遍，然后一次做成文件。这一下可能把页面撑满。
- 现在失败后按段送出，每一段送出前都看大小。视频段送完就放开视频原件，再写音频。页面太满就停下，原件还在就分开保存。

### Verified
- `sim-qm.mjs` 98 项；`verify` 102 项；selfcheck 全绿。

## [3.0.158] - 2026-10-08

### Changed（每一段送出前都看大小）
- 以前要写满 8 段才检查。只有三大段时，检查不会发生，一大段就可能把页面撑满。
- 现在每一段送出前都看。浏览器报告内存时，加上这一段会超过大约七成就停下。不报告时，已写的加上这一段超过 8MB，或超过自己设的上限的十六分之一，就停下。
- 每 8 段仍会让页面喘一口气。

### Verified
- `sim-qm.mjs` 97 项；`verify` 102 项；selfcheck 全绿。

## [3.0.157] - 2026-10-08

### Changed（浏览器不报告内存时按已写字节停下）
- 以前浏览器不报告内存时，做成文件的中途不会停。
- 现在每写 8 段，如果不报告内存，已写字节超过自己设的上限的十六分之一就停下。没设上限时，超过 8MB 就停下。
- 停下时写「页面已经较满，这一段停下，点重试会分开保存」。原件还在就改为分开保存。

### Verified
- `sim-qm.mjs` 97 项；`verify` 102 项；selfcheck 全绿。

## [3.0.156] - 2026-10-08

### Changed（媒体数据开头 32KB 里的加密也会分开）
- 以前只看到 16KB。再后面的加密可能被合成成一个打不开的文件。
- 现在看到 32KB。再后面的仍不当成加密，避免把正常画面误认成加密。

### Verified
- `sim-qm.mjs` 96 项；`verify` 102 项；selfcheck 全绿。

## [3.0.155] - 2026-10-08

### Changed（做成文件途中页面满了就停下）
- 以前开始做成文件后，即使页面已经很满也会继续写，可能直接卡住。
- 现在每写 8 段看一次。页面占用超过大约七成，就停下。原件还在就改为分开保存。原件已经挪走就提示「合并时页面放不下，点重试会分开保存」。

### Verified
- `sim-qm.mjs` 95 项；`verify` 102 项；selfcheck 全绿。

## [3.0.154] - 2026-10-08

### Changed（逐段做成文件时显示段数）
- 以前做成文件时只写一句，看不出走到哪一段。
- 现在写成「正在逐段做成文件 3/12，若卡住请点重试，重试会分开保存」。每写 8 段让页面喘一口气，已经送出的段可以先放开。

### Verified
- `sim-qm.mjs` 94 项；`verify` 102 项；selfcheck 全绿。

## [3.0.153] - 2026-10-08

### Changed（没点中就清掉这次标记）
- 以前按下去又在按钮外面松开，也会记下。下一次第一集会分开一次。
- 现在在按钮上松开仍会下载。在外面松开，或按压被取消，就清掉这次标记和「已记下」这句。已经开始下载的不会清。

### Verified
- `sim-qm.mjs` 93 项；`verify` 102 项；selfcheck 全绿。

## [3.0.152] - 2026-10-08

### Changed（按下时就记下，点下去才开始）
- 以前要等点击处理才记下。按下按钮的那一下被关掉，下一次还会再合成。
- 现在手指按下就记下，并写「已记下，若这次卡住，下次会分开保存」。松开并点中才开始下载。已经记下或已经在下载时，再按不会多记一次。右键不会记。

### Verified
- `sim-qm.mjs` 92 项；`verify` 102 项；selfcheck 全绿。

## [3.0.151] - 2026-10-08

### Changed（一点按钮就记下并说明）
- 以前要点下去、进入下载函数之后才记下。
- 现在按钮自己先记下，并写「已记下，若这次卡住，下次会分开保存」，然后才进入下载。已经在下载时再点不会多记一次。

### Verified
- `sim-qm.mjs` 92 项；`verify` 102 项；selfcheck 全绿。

## [3.0.150] - 2026-10-08

### Changed（找合集之前就说明下次会分开）
- 按下批量下载后、还没找合集，状态会写「已记下，若这次卡住，下次会分开保存」。
- 没有合集时仍会清掉这个标记，并改回「未找到可批量下载的合集或分P」。

### Verified
- `sim-qm.mjs` 92 项；`verify` 102 项；selfcheck 全绿。

## [3.0.149] - 2026-10-08

### Changed（逐段做成文件，写完一段就放开）
- 以前做成一个文件时，挪走的整份和结果会同时留着。
- 现在一段一段送进去，送出一段就放开那段。没有这种能力时，仍一次做成文件。
- 页面写「原件已放开，正在逐段做成文件，若卡住请点重试，重试会分开保存」。有的浏览器仍会先把各段攒齐再做成文件。

### Verified
- `sim-qm.mjs` 91 项；`verify` 102 项；selfcheck 全绿。

## [3.0.148] - 2026-10-08

### Changed（还没找合集就记下）
- 以前要进入下载、选文件夹之前才记下。找合集时被关掉，下一次还会再合成。
- 现在一按下批量下载就记下，然后才找合集。没有合集时会清掉这个标记。第一集仍沿用这个记号。

### Verified
- `sim-qm.mjs` 90 项；`verify` 102 项；selfcheck 全绿。

## [3.0.147] - 2026-10-08

### Changed（媒体数据开头 16KB 里的加密也会分开）
- 以前只看媒体数据开头大约 4KB。再后面的加密标记认不出来，可能合成一个打不开的文件。
- 现在看到 16KB。再后面的仍不当成加密，避免把正常画面误认成加密。
- 挪开原件时，页面写「正在挪开原件，若卡住请点重试，重试会分开保存」。

### Verified
- `sim-qm.mjs` 90 项；`verify` 102 项；selfcheck 全绿。

## [3.0.146] - 2026-10-08

### Changed（能挪走时不再复制一份）
- 以前复制视频时，原件和副本会同时留着。
- 现在先把整块内存挪走。挪不走时才复制。先挪视频并放开，再挪音频并放开，然后做成文件。
- 做成文件的那一下，挪走的那份和结果仍会同时在。有的浏览器挪走时内部仍会复制一次。

### Verified
- `sim-qm.mjs` 88 项；`verify` 102 项；selfcheck 全绿。

## [3.0.145] - 2026-10-08

### Changed（先复制视频并放开，再复制音频）
- 以前复制时，视频、音频和整份副本会同时留着。
- 现在先复制视频并放开视频，再复制音频并放开音频，然后才做成文件。页面会写「正在复制，若卡住请点重试，重试会分开保存」，放开后再写「原件已放开，正在做成文件」。
- 做成文件的那一下，副本和结果仍会同时在。复制视频的那一下，视频和它的副本仍会同时在。

### Verified
- `sim-qm.mjs` 87 项；`verify` 102 项；selfcheck 全绿。

## [3.0.144] - 2026-10-08

### Changed（选文件夹之前就记下）
- 以前要等选完文件夹、清空进度才记下。选文件夹时被关掉，下一次还会再合成。
- 现在批量一运行就记下，然后才选文件夹。第一集仍沿用这个记号。选文件夹时被关掉，下一次会分开保存一次。

### Verified
- `sim-qm.mjs` 86 项；`verify` 102 项；selfcheck 全绿。

## [3.0.143] - 2026-10-08

### Changed（先放开两份原件，再做成一个文件）
- 以前做成一个文件时，两份原件和结果会同时留在页面里。
- 现在先复制出来，放开原件，等一次，再做成文件。原件和结果不再叠在一起。复制的那一下，原件和副本仍会同时在；做成文件的那一下，副本和结果仍会同时在。

### Verified
- `sim-qm.mjs` 86 项；`verify` 102 项；selfcheck 全绿。

## [3.0.142] - 2026-10-08

### Changed（取画质之前就记下）
- 以前要进入每一集才记下。取画质或算时间时被关掉，下一次还会再合成。
- 现在批量一开始就记下。第一集沿用这个记号，不会把自己认成上次。取画质时被关掉，下一次会分开保存一次。

### Verified
- `sim-qm.mjs` 85 项；`verify` 102 项；selfcheck 全绿。

## [3.0.141] - 2026-10-08

### Changed（不报告剩余空间时，不再整份合成）
- 以前浏览器不报告剩余空间时，4MB 以下仍会整份合成。
- 现在只要不报告剩余空间，就不再在页面里合成。选了文件夹或浏览器有临时目录时，仍写成一个文件。自己设了上限时，仍按上限的三十二分之一判断。

### Verified
- `sim-qm.mjs` 85 项；`verify` 102 项；selfcheck 全绿。

## [3.0.140] - 2026-10-08

### Changed（不报告剩余空间时把原因写清楚）
- 以前这种情况也写「合成结果放不下」，看起来像页面暂时满了，容易再点重试。
- 现在写「浏览器没报告剩余空间，不再整份合成」。页面真的满了时，仍写「合成结果放不下」。

### Verified
- `sim-qm.mjs` 84 项；`verify` 102 项；selfcheck 全绿。

## [3.0.139] - 2026-10-08

### Changed（不报告剩余空间时，4MB 以上不再整份合成）
- 以前浏览器不报告剩余空间时，8MB 以下的结果仍会整份合成。
- 现在这条线是 4MB。更大的结果直接分开保存。有剩余空间报告时，仍按原来的余量判断。

### Verified
- `sim-qm.mjs` 84 项；`verify` 102 项；selfcheck 全绿。

## [3.0.138] - 2026-10-08

### Changed（清理上一集之前就记下）
- 以前要先放开上一集的下载链接，才记下这一集。清理时被关掉，下一集还会再合成。
- 现在记下是每一集循环里、取消之后的第一句，然后才清理。下一集看到后仍只分开一次。

### Verified
- `sim-qm.mjs` 84 项；`verify` 102 项；selfcheck 全绿。

## [3.0.137] - 2026-10-08

### Changed（每一集一开始就记下，而且只影响下一集）
- 以前批量要等到真正下载才记下。取地址时被关掉，下一集还会再合成。
- 现在每一集一开始就记下。下一集看到后会分开保存，并马上清掉这个标记，不会让后面每一集都分开。

### Verified
- `sim-qm.mjs` 84 项；`verify` 102 项；selfcheck 全绿。

## [3.0.136] - 2026-10-08

### Changed（加密标记在媒体数据开头也能认出来）
- 以前只在文件头里找加密标记。标记只在媒体数据开头时，仍会试着合成。
- 现在也看媒体数据开头约 4KB。认出来就分开保存，并写明已经加密。再往后的媒体数据仍不逐字节查找，以免把正常画面认成加密。

### Verified
- `sim-qm.mjs` 83 项；`verify` 102 项；selfcheck 全绿。

## [3.0.135] - 2026-10-08

### Changed（调用下载之前就记下）
- 以前标记写在下载函数的第一句。函数还没进去就被关掉，重试会再合成。
- 现在单集和批量两处都是先记下，再把同一个记号传进下载。函数没进去，下次也会分开保存。记号写在调用旁边，不依赖别的函数。

### Verified
- `sim-qm.mjs` 82 项；`verify` 102 项；selfcheck 全绿。

## [3.0.134] - 2026-10-08

### Changed（一进来就记下，不等准备数据库）
- 以前「还没写上名字」写在准备名单和数据库之后。准备过程中被关掉，重试会再合成。
- 现在这是下载函数的第一句。准备数据库之前被关掉，下次也会分开保存。

### Verified
- `sim-qm.mjs` 81 项；`verify` 102 项；selfcheck 全绿。

## [3.0.133] - 2026-10-08

### Changed（不报告剩余空间时，8MB 以上不再整份合成）
- 以前浏览器不报告剩余空间时，16MB 以下的结果仍会整份合成。
- 现在这条线是 8MB。更大的结果直接分开保存，避免整份放进页面。

### Verified
- `sim-qm.mjs` 80 项；`verify` 102 项；selfcheck 全绿。

## [3.0.132] - 2026-10-08

### Changed（名字还没写上就中断，下次也会分开）
- 以前要先算完名字才记下这一次。算名字之前被关掉，重试会再合成一次。
- 现在一进来先记下「还没写上名字」。写上名字后就换成名字。下次如果还看到这个标记，就分开保存。同一次不会把自己认成上次。

### Verified
- `sim-qm.mjs` 79 项；`verify` 102 项；selfcheck 全绿。

## [3.0.131] - 2026-10-08

### Changed（整份下载前先放开两份原件）
- 以前只能做整份时，下载还和两份原件叠在一起。下载失败时也不说明重试会怎样。
- 现在做成文件后先放开两份原件，再下载。这时如果下载因为内存失败，会写明「点重试会分开保存」。两份还在时，仍是当场分开保存。

### Verified
- `sim-qm.mjs` 78 项；`verify` 102 项；selfcheck 全绿。

## [3.0.130] - 2026-10-08

### Changed（能写入时，进度不再说页面会卡住）
- 以前只要在合成，进度都写「若页面卡住请点重试」。
- 现在已经选了文件夹，或者浏览器有临时目录，进度改成「正在写入，不再整份放在页面里」。没有地方可写时，仍提示卡住可以点重试。

### Verified
- `sim-qm.mjs` 77 项；`verify` 102 项；selfcheck 全绿。

## [3.0.129] - 2026-10-08

### Changed（写完就放开两份原件）
- 以前写进文件夹或临时目录之后，两份原件还留在页面里，和下载叠在一起。
- 现在写完并拿到文件后就放开两份原件，再下载。临时目录失败、还要退回整份时，两份原件仍留着。

### Verified
- `sim-qm.mjs` 76 项；`verify` 102 项；selfcheck 全绿。

## [3.0.128] - 2026-10-08

### Changed（没选文件夹也先写入临时目录）
- 以前没选文件夹，合成结果会整份留在页面里再下载。
- 现在浏览器提供临时目录时，先一块一块写进去，再拿出来下载。两分钟后删掉临时文件。临时目录不可用时，仍先做成一个文件再下载。

### Verified
- `sim-qm.mjs` 75 项；`verify` 102 项；selfcheck 全绿。

## [3.0.127] - 2026-10-08

### Changed（选了文件夹就直接写入，不再做一整份）
- 以前即使已经选了文件夹，合成时仍会先在页面里做一整份，再写入。
- 现在选了文件夹，就一块一块写入，不再做这一整份。没选文件夹时仍先做成一个文件再下载。

### Verified
- `sim-qm.mjs` 74 项；`verify` 102 项；selfcheck 全绿。

## [3.0.126] - 2026-10-08

### Changed（做成文件失败时写明是页面放不下）
- 以前做成文件时如果内存失败，分开保存只说「结构未识别」。
- 现在这类失败写明「合并时页面放不下」，然后分开保存，不进 ffmpeg。

### Verified
- `sim-qm.mjs` 73 项；`verify` 102 项；selfcheck 全绿。

## [3.0.125] - 2026-10-08

### Changed（不报告剩余空间时，结果太大也分开）
- 以前浏览器不报告剩余空间，做成文件前的检查会直接放过。
- 现在结果超过 16MB（或你设的上限的八分之一）就分开保存，并写明「合成结果放不下」。报告了剩余空间时，仍按七成来判断。

### Verified
- `sim-qm.mjs` 72 项；`verify` 102 项；selfcheck 全绿。

## [3.0.124] - 2026-10-08

### Changed（做成文件前再看一次剩余空间）
- 以前合并前按四份算过了，做到最后一步时页面可能已经更满，仍会把结果做出来。
- 现在做成文件之前再用当时的已用空间加结果大小看一次。超过七成就分开保存，并写明「合成结果放不下」。

### Verified
- `sim-qm.mjs` 71 项；`verify` 102 项；selfcheck 全绿。

## [3.0.123] - 2026-10-08

### Changed（合成开销也算进去）
- 以前两份再留三份还放得下，就会叠在一起合成。合成自己还会再占一块。
- 现在按再留四份来算。放不下就分开保存，不再把两份放在一起。

### Verified
- `sim-qm.mjs` 70 项；`verify` 102 项；selfcheck 全绿。

## [3.0.122] - 2026-10-08

### Changed（合并时写明卡住了可以重试）
- 以前最后一份下完只写「正在合并」。页面卡住时看不出下一步。
- 现在写成「正在合并，若页面卡住请点重试，重试会分开保存」。

### Verified
- `sim-qm.mjs` 69 项；`verify` 102 项；selfcheck 全绿。

## [3.0.121] - 2026-10-08

### Changed（加密的分开保存时写明原因）
- 以前视频或音频加密，分开保存只说「结构未识别」。
- 现在会写明「视频已加密」或「音频已加密」。

### Verified
- `sim-qm.mjs` 69 项；`verify` 102 项；selfcheck 全绿。

## [3.0.120] - 2026-10-08

### Changed（合不成时写明是多条轨道或格式不一致）
- 以前不止一条轨道，或一边是分片一边不是，只说「结构未识别」。
- 现在分开保存时写明「视频不止一条轨道」或「音视频一个是分片一个不是」。

### Verified
- `sim-qm.mjs` 68 项；`verify` 102 项；selfcheck 全绿。

## [3.0.119] - 2026-10-08

### Changed（名单已经满了，就分开保存）
- 以前名单满了会丢掉最旧的一集。那一集再下，又会把两份叠在一起。
- 现在名单一旦满了，就记一个标记。没被记住的也分开保存，并写明「记住的名单已经满了，这次分开保存」。名单又能放下时，这个标记会清掉。

### Verified
- `sim-qm.mjs` 67 项；`verify` 102 项；selfcheck 全绿。

## [3.0.118] - 2026-10-08

### Changed（上一条还没看完，也已经写下）
- 以前先看上一条记录，再写下这一次。看到一半页面被关掉，这一次还没写上。
- 现在先写下一条新的记录，这条不会盖掉旧的，然后再看。合成成功会清掉。

### Verified
- `sim-qm.mjs` 66 项；`verify` 102 项；selfcheck 全绿。

## [3.0.117] - 2026-10-08

### Changed（两份字节块再留一份结果，也分开保存）
- 以前两份已经是字节块、再留两份还放得下时，仍会叠在一起合成。合成时再占的那一份可能把页面撑住。
- 现在字节块也按再留三份来算。放不下就分开保存，不再冒险合成。

### Verified
- `sim-qm.mjs` 65 项；`verify` 102 项；selfcheck 全绿。

## [3.0.116] - 2026-10-08

### Changed（翻名单之前，就已经记住）
- 以前要先翻完会话和三十条记录，才记下这一集。翻到一半页面被关掉，重试会再把两份叠在一起。
- 现在先看上一条最短记录，马上写下这一集，然后再翻那些名单。合成成功会清掉。

### Verified
- `sim-qm.mjs` 64 项；`verify` 102 项；selfcheck 全绿。

## [3.0.115] - 2026-10-08

### Changed（数据库还没返回，也已经记住）
- 以前要等浏览器数据库返回，才记下这一集。数据库没返回页面就被关掉，重试会再把两份叠在一起。
- 现在先看已有记录，确认没有后立刻记下，再去等数据库。合成成功会清掉。

### Verified
- `sim-qm.mjs` 63 项；`verify` 102 项；selfcheck 全绿。

## [3.0.114] - 2026-10-08

### Changed（名单还没写完，也先记住这一集）
- 以前完整名单要等后面写完。写到一半页面被关掉，重试会再把两份叠在一起。
- 现在一开始先记一条最短的记录。完整名单还没写完，下次也能分开保存。合成成功会清掉这条记录。

### Verified
- `sim-qm.mjs` 62 项；`verify` 102 项；selfcheck 全绿。

## [3.0.113] - 2026-10-08

### Changed（第一份还没下完就中断，重试仍分开保存）
- 以前要等第二份开始下载才记住这一集。第一份下载中途断了，重试会再把两份叠在一起。
- 现在一开始就记住。这次若已经中断，下次分开保存，进度上也会写明这次分开保存。

### Verified
- `sim-qm.mjs` 61 项；`verify` 102 项；selfcheck 全绿。

## [3.0.112] - 2026-10-08

### Changed（三十条也满时，收成短标记）
- 以前三十条页面记录都满了，最旧的一集就被丢掉。再试会把两份叠在一起。
- 现在放不下整段名字时，先收成一个短标记留下。下次对上这个标记，仍分开保存。

### Verified
- `sim-qm.mjs` 60 项；`verify` 102 项；selfcheck 全绿。

## [3.0.111] - 2026-10-08

### Changed（数据库不可用时，改记更多条）
- 以前浏览器数据库不可用、八条页面记录又满了，最旧的一集就被丢掉。再试会把两份叠在一起。
- 现在数据库写不进去时，页面记录从八条扩到三十条，先把这些旧集留下。

### Verified
- `sim-qm.mjs` 59 项；`verify` 102 项；selfcheck 全绿。

## [3.0.110] - 2026-10-08

### Changed（八条页面记录都满时，仍记在浏览器数据库）
- 以前八条页面记录都满了，最旧的一集就被丢掉。关掉页面后再试，又会把两份叠在一起。
- 现在完整名单同时写进浏览器自己的数据库。页面记录装不下的旧集，下次仍分开保存。

### Verified
- `sim-qm.mjs` 58 项；`verify` 102 项；selfcheck 全绿。

## [3.0.109] - 2026-10-08

### Changed（一条页面记录写满后，记到下一条）
- 以前页面记录太长时，直接丢掉最旧的一集。那一集再试，又会把两份叠在一起。
- 现在写满一条就记到下一条，最多八条。八条都满了，才丢掉最旧的。

### Verified
- `sim-qm.mjs` 57 项；`verify` 102 项；selfcheck 全绿。

## [3.0.108] - 2026-10-08

### Changed（页面记录能留下不止一集）
- 以前本地名单写不下时，页面记录只留最近这一集。再失败一集，前一集就被盖掉，重试又会叠在一起。
- 现在一集一集往后记。记录太长时，只丢掉最旧的。合成成功的那一集会从记录里去掉。

### Verified
- `sim-qm.mjs` 56 项；`verify` 102 项；selfcheck 全绿。

## [3.0.107] - 2026-10-08

### Changed（本地名单一个名字也写不下时，记在页面里）
- 以前连当前这一集的名字都写不进本地名单时，关掉页面后再试，又会把两份叠在一起。
- 现在改记在这个页面自己的记录里。下次再下这一集，仍分开保存。合成成功后会忘掉。

### Verified
- `sim-qm.mjs` 55 项；`verify` 102 项；selfcheck 全绿。

## [3.0.106] - 2026-10-08

### Changed（名单写不下时，只丢掉放不下的旧集）
- 以前整份名单写不进去，就只留下这一集，其他已经分开保存过的集都被清掉。那些集下一次会再试着叠在一起。
- 现在从最旧的开始删，删到能写下为止。这一集和还放得下的旧集都留着。

### Verified
- `sim-qm.mjs` 54 项；`verify` 102 项；selfcheck 全绿。

## [3.0.105] - 2026-10-08

### Changed（名单写不下时，仍记住这一集）
- 以前浏览器记不下整份分开保存的名单时，这一次等于没记住。重试会再把两份叠在一起。
- 现在整份写不下，就只留下这一集的名字再写一次。重试仍分开保存。

### Verified
- `sim-qm.mjs` 53 项；`verify` 102 项；selfcheck 全绿。

## [3.0.104] - 2026-10-08

### Changed（还不是字节块时，按三份来留位置）
- 以前两份如果还是文件块，合并前只按两份来留。复制成字节块时，原来的文件块还在，合成结果又要再留一份，实际是三份。
- 现在遇到还不是字节块的两份，按三份来留。放不下就分开保存，不再叠在一起复制。

### Verified
- `sim-qm.mjs` 52 项；`verify` 102 项；selfcheck 全绿。

## [3.0.103] - 2026-10-08

### Changed（不报告剩余空间时，下另一份之前也给结果留位置）
- 以前浏览器不报告剩余空间时，下另一份前只看已有的一份大不大。两份加结果放不下时，仍会先把两份都放进页面。
- 现在按已有的一份加将要下的一份，再留出同样大的结果。放不下就先保存已有的那份。说明会写成「再留一份合并结果会放不下」。

### Verified
- `sim-qm.mjs` 51 项；`verify` 102 项；selfcheck 全绿。

## [3.0.102] - 2026-10-08

### Changed（下另一份之前就把合并结果算进去）
- 以前开始下另一份时，只看已用空间加上这一份。合成时还要再留出两份加起来那么大的结果，这一份没算进去，两份会先一起进页面。
- 现在下另一份之前，按已有的一份、将要下的一份，再加同样大的合并结果来留。放不下就先保存已有的那份，再下另一份。

### Verified
- `sim-qm.mjs` 50 项；`verify` 102 项；selfcheck 全绿。

## [3.0.101] - 2026-10-08

### Changed（报告了剩余空间时，也给合并结果留位置）
- 以前浏览器报告剩余空间时，只看已用空间加上两份本身。合成时还要再留出一份结果，这一份没算进去。
- 现在已用空间加上两份的两倍，超过大约七成就分开保存，不再把两份叠在一起。

### Verified
- `sim-qm.mjs` 49 项；`verify` 102 项；selfcheck 全绿。

## [3.0.100] - 2026-10-08

### Changed（合并结果也要留出位置）
- 以前浏览器不报告剩余空间时，只看两份加起来大不大。合成时还要再留出一份结果，这一份没算进去，页面仍可能被撑住。
- 现在按两份的两倍来留。再放不下合并结果时，就分开保存，不再叠在一起。

### Verified
- `sim-qm.mjs` 48 项；`verify` 102 项；selfcheck 全绿。

## [3.0.99] - 2026-10-08

### Changed（关掉标签页之后，再下仍分开保存）
- 以前只记在这个标签页里。标签页被页面撑住关掉后，再打开就忘了，又把两份叠在一起。
- 现在也记在浏览器里。关掉标签页再下这一集，仍分开保存。合成成功之后会忘掉，下一回可以再试合成。

### Verified
- `sim-qm.mjs` 47 项；`verify` 102 项；selfcheck 全绿。

## [3.0.98] - 2026-10-08

### Changed（下另一份之前就记住这一集）
- 以前要等两份都下完、开始合并才记住。第二份下进页面时如果把页面撑住，什么都没记下，重试还是两份一起下。
- 现在开始下另一份之前就记住。这一步把页面撑住的话，重试会分开保存。合成成功之后仍会忘掉，下一回可以再试合成。

### Verified
- `sim-qm.mjs` 46 项；`verify` 102 项；selfcheck 全绿。

## [3.0.97] - 2026-10-08

### Changed（重试换成另一个序号，也还是分开保存）
- 以前记住的是「005_这一集」这种带序号的名字。只重试失败的那几集时，序号会变成 001，就认不出来，又把两份叠在一起。
- 现在按去掉序号后的名字认。只重试失败项时，仍分开保存，不再重新合并。

### Verified
- `sim-qm.mjs` 45 项；`verify` 102 项；selfcheck 全绿。

## [3.0.96] - 2026-10-08

### Changed（内存错误不再显示英文，改为分开保存）
- 以前合并器报 `RuntimeError: memory access out of bounds`，或页面报 `Array buffer allocation failed` 时，这一行会直接显示英文。重试看起来还是同一次失败。
- 现在这种错误改成「合并内存不足」。两份还在就分开保存，不再把英文原文放进说明。列表里也会写成「点重试会分开保存，不再进 ffmpeg」。

### Verified
- `sim-qm.mjs` 44 项；`verify` 102 项；selfcheck 全绿。

## [3.0.95] - 2026-10-08

### Changed（合并前先记住这一集，成功后再忘掉）
- 以前要等分开保存之后才记住这一集。合并做到一半页面直接关掉时，什么都没记下，刷新后再下还是把两份叠在一起。
- 现在一开始合并就先记住。页面如果在合并中关掉，刷新后再下这一集就分开保存。合成成功之后会忘掉，下一回还能再试合成。

### Verified
- `sim-qm.mjs` 42 项；`verify` 102 项；selfcheck 全绿。

## [3.0.94] - 2026-10-08

### Changed（刷新这一页之后，仍不再把这一集的两份叠在一起）
- 以前只记在这一页的内存里。刷新之后再下同一集，又会把两份叠在一起，失败了还是同一条路。
- 现在记在这个标签页里。刷新后再下，仍直接分开保存。关掉这个标签页再打开，才会再试一次合成。

### Verified
- `sim-qm.mjs` 41 项；`verify` 102 项；selfcheck 全绿。

## [3.0.93] - 2026-10-08

### Changed（同一集再次下载时，不再把两份叠在一起）
- 以前一集分开保存之后，再下同一集仍会试着合成一个文件。页面还是会把两份叠在一起，失败了也还是同一条路。
- 现在这一页里记住这一集。再次下载时直接分开保存，说明是「这一集上次在页面里放不下，这次分开保存」。刷新页面后才会再试一次合成。

### Verified
- `sim-qm.mjs` 40 项；`verify` 102 项；selfcheck 全绿。

## [3.0.92] - 2026-10-08

### Changed（这一份放下去会过满时，先停住或边下边写）
- 以前页面还有空、但这一份本身很大时，仍会整份读进页面。读完两份叠在一起，页面卡住，重试还是整份读。
- 现在这一份超过大约一成、加上已用空间会超过大约七成时：没选文件夹就先停住，请你选择后再试；已经选了文件夹，就边下边写入。很小的一份即使页面已经较满，仍按原来的方式下载。

### Verified
- `sim-o0-resume.mjs` 30 项；`verify` 102 项；selfcheck 全绿。

## [3.0.91] - 2026-10-08

### Changed（合并时放不下，就分开保存，不再继续）
- 以前合并做到一半页面放不下时，还会继续往下走。开了 ffmpeg 时会再进一次，于是出现 `memory access out of bounds`，重试还是再进。
- 现在这种失败直接分开保存，说明是「合并时页面放不下，改为分开保存」，不再继续合并。

### Verified
- `sim-qm.mjs` 39 项；`verify` 102 项；selfcheck 全绿。

## [3.0.90] - 2026-10-08

### Changed（合并前再留一份会过满时，改为分开保存）
- 以前两份都已经下进页面、页面还没到七成时，仍会再做一份合并结果。这一份加上去后页面卡住，重试还是再做一次。
- 现在合并前会把页面已用空间和这两份的真实大小加在一起。加起来会超过大约七成，就分开保存，不再做这一份。

### Verified
- `sim-qm.mjs` 38 项；`verify` 102 项；selfcheck 全绿。

## [3.0.89] - 2026-10-08

### Changed（下一份放下去会过满时，先保存再下）
- 以前只看页面现在满不满。还没到七成时，下一份很大也会接着下进页面，两份叠在一起后页面卡住，重试还是这样。
- 现在下另一份之前，会把这一份已经占用的空间和下一份的大小加在一起。加起来会超过大约七成，就先保存这一份，再下另一份。

### Verified
- `sim-qm.mjs` 37 项；`verify` 102 项；selfcheck 全绿。

## [3.0.88] - 2026-10-08

### Changed（保存已收到的部分时，仍记得是权限失效）
- 以前下到一半、文件夹权限失效时，最后那句失败会丢掉原来的错误类型。重试说明不再是重新选择，还会继续用坏掉的文件夹。
- 现在这句失败仍记着权限失效。页面上仍是「点重试会重新选择」，下次会重新请你选文件夹。

### Verified
- `sim-o0-resume.mjs` 28 项；`verify` 102 项；selfcheck 全绿。

## [3.0.87] - 2026-10-08

### Changed（文件夹权限失效时，说明改成会重新选择）
- 以前权限失效后，失败说明是浏览器的英文原句，看不出重试会重新选择文件夹。
- 现在写成「文件夹权限失效，点重试会重新选择」。需要选文件夹、页面里留不住、合并内存不足，仍是各自的说明。

### Verified
- `sim-qm.mjs` 36 项；`verify` 102 项；selfcheck 全绿。

## [3.0.86] - 2026-10-08

### Changed（文件夹权限失效时，下次会重新选）
- 以前文件夹权限失效后，重试仍用那个坏掉的文件夹，所以还是同一句失败。
- 现在先丢掉这个文件夹。这次不再反复弹窗。下次重试会重新请你选择。

### Verified
- `sim-o0-resume.mjs` 27 项；`sim-qm.mjs` 36 项；`verify` 102 项；selfcheck 全绿。

## [3.0.85] - 2026-10-08

### Changed（合集里这一份太大时，也先选文件夹再下一次）
- 以前合集里某一份超过页面能放下的大小、又没选文件夹时，整集停住。要点重试才会再问一次，重试前容易以为还是同样失败。
- 现在这一份会先请你选一次文件夹。选好就接着下到这个文件夹。取消或选不了，仍停住，不会反复弹。

### Verified
- `sim-qm.mjs` 36 项；`verify` 102 项；selfcheck 全绿。

## [3.0.84] - 2026-10-08

### Changed（单个视频太大时，先选文件夹再下一次）
- 以前单个视频超过页面能放下的大小、又没选文件夹时，只会停住。再点一次还是停住，不会弹出选择文件夹。
- 现在会请你选一次文件夹。选好就接着下到这个文件夹。取消或选不了，仍停住，不会反复弹。

### Verified
- `sim-o0-resume.mjs` 26 项；`verify` 102 项；selfcheck 全绿。

## [3.0.83] - 2026-10-08

### Changed（不报告剩余空间时，较大的一份不再先整份读进页面）
- 以前大约 128MB 以上仍会先整份下进页面，再决定保存。没有文件夹时，这一份会留在页面里，重试还是先整份读进来。
- 现在不报告剩余空间时，这一份超过大约 128MB 且没选文件夹，就先停住，请你选择文件夹再重试。已经选了文件夹，就边下边写入，不再在页面里攒一整份。浏览器报告了剩余空间时，仍按原来的较大上限。

### Verified
- `sim-o0-resume.mjs` 25 项；`verify` 102 项；selfcheck 全绿。

## [3.0.82] - 2026-10-08

### Changed（不报告剩余空间时，大约 128MB 以上不再叠在一起）
- 以前不报告剩余空间时，要到大约 400MB 才分开。两份三百多 MB 仍会一起留在页面里，重试还是一起留下。单份下完也会再拼成一整块。
- 现在不报告剩余空间时，已经在页面里的这一份超过大约 128MB，就先保存再下另一份。两份加起来超过大约 128MB，也分开保存。单份超过大约 128MB 时，下完不再拼成第二块。浏览器报告了剩余空间时，仍按页面满不满来决定。小文件仍合成一个。

### Verified
- `sim-o0-resume.mjs` 24 项；`sim-qm.mjs` 35 项；`verify` 102 项；selfcheck 全绿。

## [3.0.81] - 2026-10-08

### Changed（不能选文件夹时，不再卡在同一句）
- 以前浏览器不能选文件夹、本机又记着断点时，每次重试都停在「请先选择文件夹」。没有办法接着下，也没有办法从头下。
- 现在这种浏览器会清掉这条断点，从头下完整的一份。能选文件夹时，仍请你先选再接着下。

### Verified
- `sim-o0-resume.mjs` 23 项；`verify` 102 项；selfcheck 全绿。

## [3.0.80] - 2026-10-08

### Changed（没选文件夹时，不把没下完的后半段读进页面）
- 以前本机记着断点、这次又没选文件夹时，会从断点把后半段读进页面。前半段对不上，页面也会被撑大，重试还是这样。
- 现在直接停住，请你先选择文件夹再接着下。断点还留着，不会开始这次下载。

### Verified
- `sim-o0-resume.mjs` 22 项；`verify` 102 项；selfcheck 全绿。

## [3.0.79] - 2026-10-08

### Changed（页面里已经留不住时，重试说明不再说成 ffmpeg）
- 以前这一集太大、页面里已经留不住时，失败说明会写成「不再进 ffmpeg」。重试其实会重新下载，说明却指向另一件事。
- 现在这种失败写成「点重试会重新下载后再分开保存」。真的是合并内存不足时，仍写「不再进 ffmpeg」。需要选文件夹时，仍写「先请你选择文件夹」。

### Verified
- `sim-qm.mjs` 35 项；`verify` 102 项；selfcheck 全绿。

## [3.0.78] - 2026-10-08

### Changed（浏览器不报告剩余空间时，大文件不再叠在一起）
- 以前只有浏览器报告页面已满时，才会先保存再下另一份。不报告时，两份只要没超过上限就一起留着，页面会被撑死，重试还是一起留下。
- 现在不报告剩余空间时，已经在页面里的这一份超过约 400MB，就先保存再下另一份。两份加起来超过约 400MB，也分开保存，不再叠在一起。小文件仍合成一个。

### Verified
- `sim-qm.mjs` 35 项；`verify` 102 项；selfcheck 全绿。

## [3.0.77] - 2026-10-08

### Changed（接着下之前先截掉旧尾巴）
- 以前文件比断点更长时，新数据写在中间，后面仍留着上次的旧内容。得到的文件尾部是坏的，重试也不会再修。
- 现在先截到断点，再写下新数据。旧尾巴不会留在文件里。

### Verified
- `sim-o0-resume.mjs` 21 项；`verify` 102 项；selfcheck 全绿。

## [3.0.76] - 2026-10-08

### Changed（文件夹里对不上断点时，从头下）
- 以前本机记着断点，但文件夹里的文件没有那么长时，仍从中间接着写。得到的是缺了前半段的坏文件，重试也不会再补。
- 现在先看文件有多长。不够长，或文件不在，就从头下，并清掉这个断点。文件确实有那么长，才接着下。

### Verified
- `sim-o0-resume.mjs` 20 项；`verify` 102 项；selfcheck 全绿。

## [3.0.75] - 2026-10-08

### Changed（每个文件各记各的断点）
- 以前本机只记最后一个断点。下一集失败会把上一集的进度盖掉，重试又从头下，并把已经留下的半截文件截断。
- 现在按文件名分别记住。下完一个，只清掉这一个，别的文件下次仍从自己的断点接着下。

### Verified
- `sim-o0-resume.mjs` 19 项；`verify` 102 项；selfcheck 全绿。

## [3.0.74] - 2026-10-08

### Changed（关掉页面后，重试仍从断点接着下）
- 以前断点只记在当次页面里。页面一旦关掉，点重试就从头再下，并把已经留下的文件截断。
- 现在断点记在本机。同一个文件名再次下载时，从记下的位置接着写，不再从头把整份读进页面。下完就清掉这个断点。

### Verified
- `sim-o0-resume.mjs` 18 项；`verify` 102 项；selfcheck 全绿。

## [3.0.73] - 2026-10-08

### Changed（失败后留下已收到的部分，重试接着下）
- 以前下载失败后，已经收到的部分会丢掉。点重试就从头再下，长视频会再次把页面撑满。
- 现在选了文件夹时，失败会把已收到的部分留在文件里，并写明「点重试会接着下」。重试从断点继续写，不再从头把整份读进页面。

### Verified
- `sim-o0-resume.mjs` 17 项；`verify` 102 项；selfcheck 全绿。

## [3.0.72] - 2026-10-08

### Changed（没选文件夹时，失败说明不再说成 ffmpeg）
- 以前页面里放不下一整块、需要先选文件夹时，失败说明会写成「点重试会分开保存，不再进 ffmpeg」。重试时真正要做的是选择文件夹，说明却指向另一件事。
- 现在这种失败写成「点重试会先请你选择文件夹」。真的是合并内存不足时，仍写「不再进 ffmpeg」。

### Verified
- `sim-qm.mjs` 33 项；`verify` 102 项；selfcheck 全绿。

## [3.0.71] - 2026-10-08

### Changed（页面已经比较满时，下载完不再拼成一整块）
- 以前下完一份，还会再拼成一整块。页面已经比较满时，这一下就把页面撑死，重试还是再拼一次。
- 现在页面已用空间超过大约七成，下完就直接交出，不再拼成一整块。页面还有空时，仍拼成一整块再合并。

### Verified
- `sim-o0-resume.mjs` 16 项；`verify` 102 项；selfcheck 全绿。

## [3.0.70] - 2026-10-08

### Changed（页面已经比较满时，先保存再下另一份）
- 以前两份都没超过上限，就会一起留在页面里再合并。页面已经比较满时，第二份一下来就把页面撑死，重试还是一起留下。
- 现在下另一份之前，如果页面已用空间超过大约七成，就先保存已有的那一份，再下另一份。两份都已经在页面里时，也不再合到一起，改为分开保存。

### Verified
- `sim-qm.mjs` 32 项；`verify` 102 项；selfcheck 全绿。

## [3.0.69] - 2026-10-08

### Changed（同一集里，下另一份前先放开刚保存的那一份）
- 以前一整集要分开保存时，第一份的链接会留到下一集才放开。下第二份时，第一份还占着，这一集自己就把页面撑死，重试还是这样。
- 现在下第二份之前就放开第一份，并把第一份的保存链接改成「已交给浏览器，链接已释放」。

### Verified
- `sim-qm.mjs` 31 项；`verify` 102 项；selfcheck 全绿。

## [3.0.68] - 2026-10-08

### Changed（下一集开始前放开上一集，重试不再叠着上一集）
- 以前每一集的下载链接会在页面里再留一分钟。下一集或重试开始时，上一集还占着，两集叠在一起就把页面撑死。
- 现在下一集开始前会放开上一集的链接，并把上一集的保存链接改成「已交给浏览器，链接已释放」。选了文件夹的本来就不留这份链接。

### Verified
- `sim-qm.mjs` 30 项；`verify` 102 项；selfcheck 全绿。

## [3.0.67] - 2026-10-08

### Changed（没选文件夹的大文件先停住，不再撑死再重试）
- 以前没选文件夹时，再大的一份也会整份读进页面。页面被撑死后，重试还是整份读进来。
- 现在已知超过上限、又没选文件夹，就一行都不读，并写明「请先选择文件夹再重试」。下次重试会重新问文件夹。体积一开始不知道、但越下越大时，也会在超过上限时停住，而不是继续往下撑。

### Verified
- `sim-o0-resume.mjs` 15 项；`verify` 102 项；selfcheck 全绿。

## [3.0.66] - 2026-10-08

### Changed（单份超过页面能放下的大小时，边下边写入文件夹）
- 以前再大的一份也会先整份下进页面，下完才保存。大的那一集会在这一步撑死，重试还是先整份下进页面。
- 现在这一份的体积已经超过上限，而且选了文件夹，就边下边写入，页面里不留整份。结果写「已边下边写入文件夹」。

### Verified
- `sim-o0-resume.mjs` 13 项；`sim-qm.mjs` 29 项；`verify` 102 项；selfcheck 全绿。

## [3.0.65] - 2026-10-08

### Changed（连小块也包不成一个文件时，按小块写入文件夹）
- 以前页面如果连「把小块收成一个文件」都做不到，这一集会失败。重试还是先收成一个文件，结果一样。
- 现在会把每一小块直接写入已选文件夹。没选文件夹时，这一集写明「请先选择文件夹再重试」，下次重试会再问一次文件夹，而不是重复同一种失败。

### Verified
- `sim-o0-resume.mjs` 12 项；`sim-qm.mjs` 28 项；`verify` 102 项；selfcheck 全绿。

## [3.0.64] - 2026-10-08

### Changed（拼不成一整块时直接保存，不再整集失败后重试）
- 以前整理下载数据时如果页面留不住一整块，这一集会报错。重试还是去拼同一块，结果一样。
- 现在拼不成就把已经下好的小块直接保存，并写明「这一份太大，页面里留不住一整块，已直接保存」。单集下载也一样，不再把这个结果丢掉。

### Verified
- `sim-o0-resume.mjs` 11 项；`sim-qm.mjs` 26 项；`verify` 102 项；selfcheck 全绿。

## [3.0.63] - 2026-10-08

### Changed（选了文件夹就直接写入，不再先复制成一个新文件）
- 以前保存到文件夹时，会先把整份数据再包成一个新文件，大的合集在这一步把页面撑死，重试还是再包一次。
- 现在选了文件夹就直接写入已有的数据。只有没选文件夹、需要弹出下载时，才临时包成一个文件。

### Verified
- `sim-qm.mjs` 25 项（含写入的是原始数据不是新包出来的文件）；`verify` 102 项；selfcheck 全绿。

## [3.0.62] - 2026-10-08

### Changed（接口没报体积时，按实际大小决定要不要先保存）
- 以前只看接口报的体积。接口报 0 或偏小，两份实际都很大时，仍会一起堆在页面里，然后撑死，重试还是一起堆。
- 现在这一份的实际大小已经超过上限的一半，而且下一份体积未知，就先保存这一份，再下另一份。能确定加起来放得下的，仍合成一个。

### Verified
- `sim-qm.mjs` 25 项；`verify` 102 项；selfcheck 全绿。

## [3.0.61] - 2026-10-08

### Changed（两份加起来超过 1200MB 时，下完一份就保存）
- 以前会把音频和视频都下完，再发现放不到一起。大的合集在这一步把页面撑死，重试还是先堆两份。
- 现在如果接口报的体积加起来超过 1200MB，下一份、保存、放开，再下另一份。结果写「已分开保存音视频（两份加起来太大，不能同时放在页面里）」。

### Verified
- `sim-qm.mjs` 24 项（含下完一份再下另一份时，已经保存了 1 个文件）；`verify` 102 项；selfcheck 全绿。

## [3.0.60] - 2026-10-08

### Changed（先下完的那一份不再显示「等待合并」）
- 音频下完、视频还在下时，原来写着「等待合并」。看起来像卡住，容易取消再重试，已下好的也白下。
- 现在先下完的写「已下载完成，正在下另一份」，最后一份才写「正在合并」。

### Verified
- `sim-qm.mjs` 23 项；`verify` 102 项；selfcheck 全绿。

## [3.0.59] - 2026-10-08

### Changed（音频和视频排队下，不再两份小块一起堆着）
- 以前一集的音频和视频同时下载，两边的小块一起占着内存。大的合集容易在这里把页面撑死，重试还是一起下。
- 现在先下完并整理音频，再下视频。同一时间只有一份在收小块。

### Verified
- `sim-qm.mjs` 22 项（含排队下载时同时进行的下载数是 1）；`verify` 102 项；selfcheck 全绿。

## [3.0.58] - 2026-10-08

### Changed（下载完成后不再整段再复制一次）
- 以前下完是很多小块，合并前再抄成一整块。大的合集会在这一步把页面撑死，重试还是死在同一步。
- 现在整理时就把小块拼成一份，拼过的小块马上丢掉。合并直接用这份，不再复制。
- 整理的时候状态写成「正在整理已下载的数据，请勿重试」。

### Verified
- `sim-o0-resume.mjs` 10 项（含结果是一份数据、整理时有提示、续传字节仍正确）；`verify` 102 项；selfcheck 全绿。

## [3.0.57] - 2026-10-08

### Changed（合并时不再把整集再复制一份）
- 页面内合并以前会把音视频再抄进一整块内存。大的合集在这里把页面撑死，看起来像失败，重试还是死在同一步。
- 现在结果是分段的文件，画面和声音沿用已读入的数据，只另存很小的文件头。长度写成 0 的数据块仍先复制再改长度，不会改坏原数据。
- 两份都读进来之后立刻放开下载缓存，再开始合并。

### Verified
- `sim-qm.mjs` 21 项（含普通和分片的合并结果都是 Blob、字节与以前一致）；`verify` 102 项；selfcheck 全绿。

## [3.0.56] - 2026-10-08

### Fixed（写着「到文件末尾」的数据包，合并后会把后面的音轨吞掉）
- 有的视频把数据块长度写成 0，意思是一直到文件末尾。拼上音频以后，播放器会把音频也当成画面数据，文件打不开。再下一次还是这样。
- 现在拼进去之前会写成真实长度。超过 4GB 的单块仍不硬合。

### Verified
- `sim-qm.mjs` 19 项（含长度到文件尾的分片合并后音视频都在）；`verify` 102 项；selfcheck 全绿。

## [3.0.55] - 2026-10-08

### Changed（两个文件不再连着点两次下载，避免浏览器拦住第二个）
- 批量开始时，如果浏览器支持，会先请你选一个文件夹。视频和音频直接写进这个文件夹，不再连着弹出两次下载。
- 这一行会写「已写入所选文件夹」。文件夹写失败，或你取消选择，仍用原来的点击保存。
- 同一页只问一次。已经选过的，后面的集和重试都接着用。

### Verified
- `sim-qm.mjs` 18 项（含写入文件夹、写入失败退回点击）；`verify` 102 项；selfcheck 全绿。

## [3.0.54] - 2026-10-08

### Changed（分开保存时，刷新这一行也不会把原因冲掉）
- 页面里合并不了时，结果写成「已分开保存音视频（结构未识别）」或更具体的原因。批量把这一行重画之后，原因还在。
- 每一集开始会清掉上一集的原因，不会串到后面。

### Verified
- `sim-qm.mjs` 16 项；`sim-merge-fallback.mjs` 全绿；`verify` 102 项；selfcheck 全绿。

## [3.0.53] - 2026-10-08

### Fixed（默认不再进 ffmpeg，下载过程里不会再出现 memory access out of bounds）
- 页面里能合并的，仍合成一个 mp4。
- 页面里合并不了的，直接分开保存视频和音频，状态写「这一集不进 ffmpeg，改为分开保存音视频」。不再先试 ffmpeg，也就不会再报 `RuntimeError: memory access out of bounds`，也不需要再为这个错误点重试。
- 只有把 `q.useWasm` 设为 true 才会再用 ffmpeg。

### Verified
- `sim-merge-fallback.mjs` 默认路径 `merges===0`；`sim-qm.mjs` 15 项；`verify` 102 项；selfcheck 全绿。

## [3.0.52] - 2026-10-08

### Fixed（点「重试失败」会把同一集再送进 ffmpeg，还是内存不足）
- 合并把浏览器撑住的那一集，失败行不再只写一串英文报错。改成「合并内存不足，点重试会分开保存，不再进 ffmpeg」。
- 再点重试时，这一集不再进 ffmpeg。页面里能合并就仍合成一个文件，不能就分开保存视频和音频。

### Verified
- `sim-qm.mjs` 15 项（含撑住后重试不再进 ffmpeg）；`verify` 102 项；selfcheck 全绿。

## [3.0.51] - 2026-10-08

### Fixed（ffmpeg 内存不足会自动再试一次，大文件第二次还是失败，而且更容易把页面撑死）
- 以前只要出现 `memory access out of bounds`，就会换一个新的合并器再跑一遍。小文件这样能救回来。大文件第二次还是同样失败，峰值还更高。
- 现在只有合计不超过 80MB 才自动再试一次。更大的直接分开保存，日志写「不再重试，改为分开保存」。

### Verified
- `sim-qm.mjs` 14 项（含小文件会再试、大文件不再试）；`verify` 102 项；selfcheck 全绿。

## [3.0.50] - 2026-10-08

### Fixed（400MB 到 700MB 合并中途出错仍会进 ffmpeg，页面被撑死后重试还是失败）
- 这一档只要复制音视频出错，以前会继续进 ffmpeg。ffmpeg 把页面撑死，重试还是 `memory access out of bounds`。
- 现在只要合计超过 400MB，就不再进 ffmpeg。数据还在就分开保存；数据已经留不住就直接说明，不再把页面撑死。

### Verified
- `sim-qm.mjs` 12 项（含 400MB 到 700MB 复制失败也不进 ffmpeg）；`verify` 102 项；selfcheck 全绿。

## [3.0.49] - 2026-10-08

### Fixed（合并时同一份数据被复制多遍，页面会先被撑死，重试还是失败）
- 页面内合并不再先做一整份数据的副本再做成品。音视频数据只往成品里写一次。
- 合计超过 400MB 时，先放下原始缓存再合并，避免缓存、副本、成品三份叠在一起。这一档如果页面内合并不了，就分开保存，不再进 ffmpeg。进 ffmpeg 会把页面撑死，重试还是同样失败。
- 不到 400MB 的，页面内合并不了仍会试 ffmpeg。

### Verified
- `sim-qm.mjs` 11 项（含超过 400MB 仍不进 ffmpeg）；`verify` 102 项；selfcheck 全绿。

## [3.0.48] - 2026-10-08

### Fixed（分片和音视频数据之间夹了别的盒子时，页面内合并会放弃，又退回 wasm）
- 以前要求分片头的下一个盒子必须就是数据。中间若有索引或填充，直接放弃，大文件再进 wasm 还是会 `memory access out of bounds`。
- 现在会带着中间的盒子一起拷走，样本位置保持不变。后面真没有数据时，日志写「分片后面没有数据」。

### Verified
- `sim-qm.mjs` 10 项（含分片和数据之间夹了盒子）；`verify` 102 项；selfcheck 全绿。

## [3.0.47] - 2026-10-08

### Fixed（B 站常见分片没有写基准偏移，页面内合并直接放弃，又退回 wasm）
- 分片头里如果既没有绝对基准，也没有「相对本分片」标志，以前直接放弃。这类文件会重新进 wasm，大了照样 `memory access out of bounds`。
- 现在按样本真正落在数据区的位置，把偏移改成相对本分片，并补上标志。合并不成时，日志会写「页面内合并跳过：」和原因。

### Verified
- `sim-qm.mjs` 9 项（含无基准偏移的分片）；`verify` 102 项；selfcheck 全绿。

## [3.0.46] - 2026-10-08

### Fixed（能认出来的音视频不再进 wasm，避免 memory access out of bounds）
- 新增页面内合并：普通 mp4 改样本偏移，分片 mp4 改分片里的绝对偏移和音轨号，直接得到一个 mp4。
- 音视频合计不超过 1200MB，并且两边都是同一类（都是普通，或都是分片）时才走这条路。成功就不加载 ffmpeg。
- 认不出、一边分片一边普通、或更大的文件，仍按原来的方式：先试 ffmpeg，内存不够再分开保存。

### Verified
- `sim-qm.mjs` 8 项（含接到真实下载函数后不再调用 wasm）；`verify` 102 项；selfcheck 全绿。

## [3.0.45] - 2026-10-08

### Fixed（合并失败只要不是「内存不足」这几个字，重试还是失败，而且已经下好的文件被丢掉）
- 以前只有报错里带 `memory access out of bounds` / `out of memory` 才分开保存。ffmpeg 有时抛的是 `RuntimeError` 或 `Aborted(...)`，对不上这几个字，这一集就记失败。点「重试」会再走一遍同样的合并，还是失败。
- 现在只要音视频都已经下完，任何合并错误都分开保存，并把原因写进行里（最多 80 字）。下载本身失败（比如 403）仍然记失败，不会假装保存成功。
- 自动重建合并器的那一次重试，也认 `RuntimeError` 和 `Aborted(`。

### Verified
- `sim-merge-fallback.mjs` 9 项（含「其它错误也分开保存」和「下载失败仍抛」）；`verify` 100 项；selfcheck 全绿。

## [3.0.44] - 2026-10-08

### Changed（分开保存不再藏在「成功」里）
- 批量进度和结束语增加「分开 N」。没有分开保存时，这句话和以前逐字一样。
- 有分开保存时，结束语补一句「其中分开保存的是视频和音频两个文件」，避免把未合并的集看成已经合成一个 mp4。

### Verified
- `verify` 100 项（A71）；`sim-up-batch` 旧文案断言仍过（分开数为 0）；selfcheck 全绿。

## [3.0.43] - 2026-10-08

### Fixed（大文件一进合并就把页面撑死，分开保存来不及）
- 音视频合计超过 700MB 时不再调用 wasm。峰值大约是两份输入再加一份成品，wasm 上限 2GB，硬闯会先把页面卡死，兜底代码跑不到。这时直接分开保存，进度行写明「超过浏览器合并上限（700MB）」。
- 批量行替换成「✔ 已分开保存音视频」之后，把两个保存链接挂回去。浏览器如果拦截了第二次自动下载，还可以点「保存 …」。

### Verified
- `sim-merge-fallback.mjs` 8 项（含超限不进 wasm、保存链接被记下）；`verify` 仍 99 项；selfcheck 全绿。

## [3.0.42] - 2026-10-08

### Fixed（单集 `memory access out of bounds`：换新合并器重试还是失败，而且已经下好的数据被丢掉）
- **根因**：v3.0.41 解决的是「坏实例被复用」。单集本身太大时，峰值约等于音频+视频写进 wasm 再加一份成品（wasm 上限 2GB，且这份 ffmpeg-core 没有 WORKERFS）。新实例照样爆。`t0` 的 catch 又把已经下载完的两个 blob 丢在块作用域里，重试等于重新下载再爆一次。
- **修**：合并器仍先自动重建并重试 1 次。还失败，就把已下载的视频、音频分开保存为 `*_视频.mp4` 和 `*_音频.m4a`（两次点击间隔 800ms，避免浏览器丢掉第二个）。本集不再记失败。批量行显示「✔ 已分开保存音视频」，日志说明可用播放器或本地 ffmpeg 合并。
- **峰值**：读回成品前先删除 wasm 里的两路输入，再 `readFile`，避免读出时三份文件同时占着堆。

### Verified
- `evidence/sim-merge-fallback.mjs` 6 项（OOM 不抛、先视频后音频、其它错误仍抛、成功只存一个 mp4）；`verify-u1-bxd.mjs` **99 项全绿**（D5 + A70）；`acceptance.mjs` 16 项；`accept-selfcheck.mjs` 全绿。

## [3.0.41] - 2026-10-08

### Fixed（`RuntimeError: memory access out of bounds` 失败重试还是失败）
- **根因**：v3.0.39 只补上了 MEMFS 文件删除。`deleteFile` 不缩小 wasm 线性内存（上限 2GB，只涨不缩）。合并器实例被 `T0` 缓存整段会话，堆一旦顶满或 worker 已死，后面每一集和「重试失败集」都打在同一具尸体上，所以重试必失败。
- **修**：新增 `qK`，每集合并读出结果后 `terminate()` 并 `q.ffmpegInstance=null`，下一集新建 worker，wasm 堆从 32MB 重新长。ffmpeg 核心四个 blob URL 缓存在 `q.ffmpegCore`，不重复拉取 31MB wasm。`load` 失败不再把坏实例写进缓存。
- **自动重试**：`memory access out of bounds` / `out of memory` 时销毁旧实例，自动重试本集恰好 1 次。进度行改为「内存不足，正在重建合并器并重试…」，日志同时打一条。仍失败则行内与失败清单改为「合并内存不足（已自动重建合并器重试仍失败，请降低清晰度或改用兼容模式）」，并继续记为失败而不是 ✔。
- **下载反馈**：续传轮次写日志「下载连接停滞，正在从已收 N 字节续传（第 k 次）」。

### Verified
- `node --check` OK；`evidence/sim-ffmpeg-recycle.mjs` 10 项（两集各销毁、OOM 换新实例成功、两次 OOM 封顶、load 失败不缓存）；`verify-u1-bxd.mjs` **97 项全绿**（D4 + A69）；`acceptance.mjs` 16 项；`accept-selfcheck.mjs` 全绿。

## [3.0.40] - 2026-02-14

### Fixed（下载卡住不动，如停在 55%：`o0` 无停滞超时，TCP 半死则永远等）
- **现场**：视频下载到一半（如 9.90MB 停在 5679071/10379978=55%）进度永冻。旧 `o0` 是纯 `fetch` + `ReadableStream` 逐块读，`l.read()` 无任何超时——CDN 限流/连接僵死时 promise 永不 resolve，进度条永远停在原地，也无重试，用户只能手动取消重下。
- **修**：`o0` 重写为停滞检测 + `Range` 断点续传——每收到一块重置 20 秒停滞计时，超时则 `cancel` 当前流并抛错 → 外层 `catch` 用 `Range: bytes=<已收>-` 续传（已收分片保留在 `K` 里不丢）；服务端不支持 206 则回退全量重下；轮间 1.5s×轮次退避；5 轮耗尽才抛错。首轮请求与旧行为一字不差（无 Range 全量拉，`content-length`/`content-range` 双路推导总量）。
- **附带**：进度回调 `d` 加 `try/catch` 包裹（防面板已销毁时回调抛错中断下载）；续传等待中也刷一次进度（行上能看到已收字节不动→续传中）。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` **94 项全绿**（新增 A68 静态断言钉住 `Range` 续传/停滞文案/5 轮上限/`new Blob(K)` 分片组装四处）；`acceptance.mjs` 16 项全绿；`accept-selfcheck.mjs` 全绿（93→94，A68 双侧核对，版本同步 3.0.40）。

## [3.0.39] - 2026-02-14

### Fixed（长时间批量下载爆 `memory access out of bounds`：合并器 MEMFS 越用越满）
- **现场**：批量下载跑到中途某集，合并时抛 `✘ RuntimeError: memory access out of bounds`。wasm 内存实测 `init=32MB / max=2048MB`（可增长但有顶），旧链路每集在 MEMFS 里留下**输出文件从不删**（`_0` 的清理回调只删输入 `r/N`，不删输出 `t`；批量下载腿的"上一集删"逻辑找的也是"本集新增"——而输出文件是**本集新增**，被 `ffmpegUsedFiles.delete(K)` 移出集合后永远没人删），跑几十集高清就把 2GB 顶爆。
- **堵四处泄漏**：`_0` 清理回调加 `a.deleteFile(t)`（输出文件随本集一起删）；`a0` 对象 URL 加 60s 自回收（旧逻辑只 `q0` 登记、永不 `revoke`，靠批量/关闭页才扫一次）；`t0` 合并失败加 `catch` 显错（旧 `try/finally` 无 `catch`，爆了只剩"合并中…"转圈）；`beforeunload` 的 `ffmpeg.deleteFile` 裸引用改 `q.ffmpegInstance?.deleteFile` 空实例守护（旧代码在实例未建时自身抛错）。
- **附带**：合并成功后 JS 侧 `arrayBuffer`（`c`）置空引用（`t0` 已有 `N/t/c=null`，本次确认保留），`readFile` 返回的 `n.buffer` 在 `a0` 建 Blob 后 `e=null` 释放。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` **93 项全绿**（新增 A67 静态断言钉住 `deleteFile(t)`/`blobUrls.delete(N)`/`catch(G)` 显错/`q.ffmpegInstance?` 守护四处；sim-up-batch 17✓ 与 B6–B13 不受合并链影响照常全过）；`acceptance.mjs` 16 项全绿；`accept-selfcheck.mjs` 全绿（92→93，A67 双侧核对，版本同步 3.0.39）。

## [3.0.38] - 2026-02-14

### Changed（批量下载区 UI：层次、状态列、描边、可读性）
- **进度行结构化**：旧模板把「计数+标题+状态」挤在一个 `span` 里（`1/324 标题… 等待`），324 集时计数列随标题长短左右跳动、计数与标题粘连难扫读。改：`<span class=b-idx>`（等宽数字、右对齐、固定 `min-width:7ch`，`1/9` 到 `324/324` 同宽）+ `<span class=b-ep>`（标题，58ch 截断+hover 全标题）+ `<span class=b-st>`（状态词：等待/✔/↷/✘）。bxD 五处行模板（等待/跳过/合并成功/直链成功/失败）逐条迁移。
- **进行中行描边替代侧色条**：旧 `.b-cur` 用 `box-shadow: inset 3px 0 0` 左色条——impeccable 禁止的"侧边条装饰"写法；改 `outline: 2px solid #7cc4e8` 全描边+底色保留，对比度与原一致。
- **状态行块级化**：旧 `#batch-status` 是裸 `span`，跑起来时「正在处理 12/324…」会和「取消」按钮挤在同一行；改 `display:block`，状态独占一行。
- **`prefers-reduced-motion`**：批量区全部动画（`b-cur` 脉动、`b-celebrate`、`b-fade` 入场、`.b-bar` 过渡/不确定条）在系统减弱动态偏好下全关。原有暗黑感知变量保持不动。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` **92 项全绿**（新增 A66 静态断言钉住 `b-idx`/`b-st`/`outline`/`display:block`/`reduced-motion` 五处；sim-up-batch 17✓ 不受模板形状影响照常全过）；`acceptance.mjs` 16 项全绿；`accept-selfcheck.mjs` 全绿（91→92，A66 双侧核对，版本同步 3.0.38）。

## [3.0.37] - 2026-02-14

### Fixed（合集「每个分组只下第一个视频」：分集本身就是多P，只取了 P1）
- **现场**：`https://www.bilibili.com/video/BV1jnHf6JEdk/` — 合集「Blender教程合集（1/4）」有 4 集，而**每集自己都是一门多P课程**（`sections[].episodes[].pages[]` 分别 90/120/56/58 分P，共 324）。旧 `Bx()` 把每个分集压成一个条目、`cid` 取分集 `cid`（= 该视频 **P1 的 cid**）→ 点「批量下载合集（共4集）」实际只下到 4 个视频，其余 320 个分P 拿不到。
- **`bxSp` 三级取全部分P**：当前视频 `videoData.pages`（正在看的那一集最新）→ 分集 `ep.pages` → `availableVideoList[a].list`（新播放页结构，同样带逐分P cid）。三者都在 `INITIAL_STATE` 里，**列表腿零额外请求**。
- **`bxPgs` 逐分P展开**：每分P一条 `{aid, bvid, cid(该P独立), title}`，按 cid 去重。
- **`bxPn` 命名**：`视频标题_P{n}_{分P名}`，分P名尾部完整保留（总长 >80 只截标题前缀），配合进度行 3 位序号全程可定位。
- **按钮文案**：分集数 ≠ 条目数时显示 `批量下载合集（4集/共324个分P）`，不再只说「共4集」（`bxSn`）。
- **`bxD` 兜底展开**：分集取不到 `pages` 时条目带 `chk` 标记，下载到该集时用 pagelist 取全部分P并 `F0.splice(a+1,0,...)` 就地入队（每P一条、cid 独立），不静默只下 P1。
- **UP 批量同修**：`x/space/arc/search` 不返回分P数（条目 `cid=0`），旧代码 `h.cid=pg.data[0].cid` 同样只下每个视频的 P1 → 改为按全部分P展开；并把 cid 解析**前移到进度行渲染与「跳过上次已下载」判定之前**，UP 批量的 skip 判定首次真正生效（此前 `bx5(P).includes(0)` 恒假）；分P列表失败时带接口码（受限计 `th` 走原地冷却）。
- **失败行不得隐身（仿真抓到的真 bug，已修）**：旧循环里 `p.appendChild` 写在 cid 解析**之后**，分P列表失败（`throw` 在行渲染之前）→ 该条目只有失败清单、无进度行。补 `p.parentNode||r.appendChild(p)` 进 catch，保证 ✘ 行必渲染。

### Verified
- `node --check` OK + `mod-parse-check` OK；实机 js-reverse（mainWorld）逐字节执行新 `Bx()` 于真实页 `BV1jnHf6JEdk` → **324 条 / 324 唯一 cid**（90/120/56/58 分组计数正确），证据 `evidence/live-bx-expand.json`。
- `verify-u1-bxd.mjs` **91 项全绿**（A47 更新 + 新增 A58–A65 静态 + B6–B13 真实状态重放：324 条与各分集 `pages` cid 逐字节对齐，另覆盖「无合集单视频多P→90P」「分集无 pages 无 avl→4 集带 chk」「分集无 pages 有 avl→324」「普通合集 4 集各单P→仍 4 集」四个不回归场景 + **D1–D2 UP 下载腿离线仿真**：真 `bxD` 源码段 + 受控 I/O 跑全程——5 条无 cid→恰 5 次 pagelist→展开 12 行→playurl 逐分P 9 次→「成功 8 跳过 2 失败 2（需会员 1+其他 1）」，「重试失败 2 集」一键收敛只补 2 次 playurl；对照组旧 `bxD` 只产出 P1 且 skip 永不命中；证据 `evidence/sim-up-batch.mjs` + `sim-up-batch-result.json`）；证据 `evidence/season-multip-state.json`。`acceptance.mjs` 16 项全绿；`accept-selfcheck.mjs` 全绿（版本同步 3.0.37）。

## [3.0.36] - 2026-09-29

### Changed（UI 精简——移除外部宣传/教程/赞赏区）
- **删「使用教程及常见问题解答」链接行**：`n0` 模板标题下方移除（面板更聚焦下载本身）。
- **删 `.beg` 赞赏区**：「五星好评」按钮移除。
- **删 `#notice-frame` iframe**：`#side-bar>.notice`（远程 `csser.top` 公告区，含「最新版本/已安装版本/微信赞赏二维码/教程链接」外部内容）整体移除；`J0` postMessage 逻辑保留但加 `if(!i)return` 兜底；`toggle` 展开时不再 postMessage。
- **`#side-bar` 移除**，`#main` `flex:7`→`flex:1` 撑满宽。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 73 项全绿（新增 A56–A57）；`acceptance.mjs` 16 项全绿。

## [3.0.35] - 2026-09-29

### Fixed（「出错了」未解决根因：U 空链接仍回 code=OK）
- **`U` 空链接改 INVALID_RESPONSE**：`o.dash||a.durl` 进入分支后 `r.video`/`r.audio` 为空数组或 `m,p` 全 undefined 时，此前仍返回 `code=OK` + `dash:undefined,durl:undefined` → `s0` `n===OK` → `T(code:OK)` → `l0` 「出错了 :(」。现在：`p`（video 流）存在即可下（video-only 降级 durl）；`a.durl` 非空可下；全空返回 `INVALID_RESPONSE` + 登录态判定提示（未登录→「请先登录」；已登录→「接口未返回可用下载链接（dash/durl 为空或流受限）」）。
- **`support_formats` 可选防 TypeError**：`Object.values(c)` 对 `support_formats` 缺失时抛 `Cannot convert undefined or null to object` → `Object.values(c||{})`。

### Verified
- `node --check` OK + `mod-parse-check` OK；`U` 四场景模拟（video-only 降级 / 全空 INVALID_RESPONSE / 完整 dash / 纯 durl）全部正确；`verify-u1-bxd.mjs` 71 项全绿（新增 A54–A55 + A51 断言更新）；`acceptance.mjs` 16 项全绿。

## [3.0.34] - 2026-09-29

### Fixed（「出错了」根因：未登录 / playurl 空 data 明确提示）
- **`d0` playurl 空 data 判定**：`code=0` 但 `data.dash` 与 `data.durl` 均无（未登录态 B 站不返回流，或接口受限空响应）→ 此前落入「出错了 :( 无可用下载链接」不明提示；现判定 `__INITIAL_STATE__.user.isLogin===false`/`mid` 缺失 → 明确提示「当前未登录 B 站或接口未返回下载流，请先登录后刷新重试」；已登录则提示「接口未返回下载链接（可能风控/流受限），请稍候重试或切换清晰度」。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 69 项全绿（新增 A53）；`acceptance.mjs` 16 项全绿。

## [3.0.33] - 2026-09-29

### Fixed（「出错了 :(」——code=OK 但无下载链接）
- **dash video-only 降级**：`playurl` 返回 `dash` 但 `audio` 缺失（无声视频/流受限）且 `durl` 为空时，此前 `dash:undefined,durl:undefined` → 「出错了 :(」。现在 video 流存在即降级为单链接 `durl=[{url:video.base_url,size,backup_url}]`，走分段下载可正常保存。
- **「出错了」空 message 兜底**：`code=OK` 但 dash/durl 全无且 `message` 为空时，此前显示「出错了 :( 」（空白无提示）。现在兜底文案「无可用下载链接（可能该视频无音视频流或接口未返回 dash/durl），请尝试切换清晰度或稍候重试」。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 68 项全绿（新增 A51–A52）；`acceptance.mjs` 16 项全绿。

## [3.0.32] - 2026-09-29

### Fixed（潜在问题修复）
- **`Dx` 空列表有 UI 反馈**：`Bx()` 返回空时此前仅 `v()` 写日志面板（用户不可见），现在同时写 `#batch-status` 状态行 `未找到可批量下载的合集或分P`。
- **`batch-clear` 防重复绑定**：其点击回调内会再调 `W0(e)` 重渲染行状态，此前无 `dataset.bound` 守护导致每次清空后再点会多重绑定 listener；现加 `bc.dataset.bound` 守护，与其它按钮一致。
- **批量行 label 文案**：`合集：` → `合集/分P：`（多 P 页也走此行）。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 66 项全绿（新增 A49–A50）；`acceptance.mjs` 16 项全绿。

## [3.0.31] - 2026-09-29

### Added（多 P 视频批量下载）
- **`Bx` 增补多 P fallback**：无 `ugc_season` 合集时，若 `videoData.videos>1`（多 P 视频/课程页），用 `videoData.pages[]` 构造批量列表（每 P 一集，`title=分P名`，`cid` 独立）。修复此前此类页 `Bx()` 返回 `[]` → 「未找到合集信息」的缺口。
- **批量键 `mp-<bvid>`**：多 P 列表用 `mp-<bvid>` 作 resume/done/cool 键（与合集 `season_id`、UP 主 `up<mid>` 隔离互不干扰）。
- **按钮文案自适应**：多 P 页批量按钮显示「批量下载本视频全部P（共 N P）」，合集页仍显示「批量下载合集（共 N 集）」。
- `batch-clear` / `bx5(P)` resume 计数同步识别 `mp-` 键。

### Verified
- `node --check` OK + `mod-parse-check` OK；真实页源码模拟 `Bx()` 返回 12 集（BV1Mjt96uE44 12 P 课程页）；`verify-u1-bxd.mjs` 64 项全绿（新增 A47–A48）；`acceptance.mjs` 16 项全绿。

## [3.0.30] - 2026-09-28

### Improved（UI 反馈：当前集定位、取消防连点、结束耗时、列表自动跟随）
- **当前集行脉动高亮**：正在处理的集行加 `.b-cur` 浅蓝底 + 左侧色条 + 1.6s 脉动动画，千集列表中一眼定位当前集；完成/失败后自动移除。
- **取消按钮防连点**：点「取消」立即 `disabled`，结束后复位，避免等待中重复点击的困惑。
- **结束行耗时统计**：`全部完成：成功N 跳过M 失败K（…，用时X分Y秒）`，与 ETA 对照可见实际耗时。
- **进度列表自动跟随**：当用户已滚到底部时新增集行自动贴底跟随；手动上滚查看旧集不被打断（60px 阈值判断）。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 62 项全绿（新增 A43–A46）；`acceptance.mjs` 16 项全绿。

## [3.0.29] - 2026-09-28

### Improved（响应与反馈：取消即时生效、冷却倒计时、集间等待提示）
- **取消不再假死**：新增可中断等待 `bx2c`（500ms 粒度查 `bx0.cancel`），原地冷却 5 分钟期间点「取消」立即生效，不再等到睡醒才响应。
- **原地冷却倒计时**：`th≥3` 冷却改为分段 `while` 循环，状态行每 10 秒刷新 `连续受限冷却中…剩X分Y秒（可点取消）`，剩余时间可见。
- **集间等待提示**：集间 `wt` 等待前状态行更新为 `…等待Ns后下一集…剩约X分`，且仅在 `a+1<F0.length`（还有下一集）时显示，末集不再多余提示。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 58 项全绿（新增 A40–A42 响应反馈）；`acceptance.mjs` 16 项全绿。

## [3.0.28] - 2026-09-28

### Improved（UI 可读性与可滚动性）
- **批量进度列表可滚动**：`#batch-progress` 加 `max-height:280px; overflow-y:auto`，千集级批量不再把面板撑满半屏、且可回滚查看早期集。
- **成功/失败行浅底色**：`b-ok` 行 `#f2fbf6`、`b-fail` 行 `#fdf0f0`，扫一眼即分清成败。
- **状态行卡片化**：`#batch-status` 加浅灰底+圆角+内边距，信息区不再挤成一团。
- **完整性条卡片化**：`#up-integrity>span` 浅蓝底卡片 `background:#f0f6fa`，数字更易读。
- **收起态 toggle 小型化**：`.hide #toggle` 缩小字号/内边距并贴边圆角，收起后不再是大块粉蓝按钮占屏幕右下。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 55 项全绿（新增 A39 UI 静态）；`acceptance.mjs` 16 项全绿。

## [3.0.27] - 2026-09-28

### Added（风控对抗：下载腿自适应退避 + 原地冷却）
- **下载腿受限计数**：逐集调用 `x/player/playurl` 时捕获 `-799`/`请求频繁`/`限制`/`412`/`风控`/`未返回DASH` 计入 `th`，命中即把集间等待拉长到 `dv×(1+th×2)` 秒——受限即时放慢，不再全速撞风控。
- **连续受限原地冷却**：`th≥3` 原地等待 5 分钟（写本地冷却标记 `bilibili_helper_batch_cool_<P>`）后继续，已抓列表不丢、不退出循环；与列表腿 15min 冷却同语义但仅限该下载键，面板提示“连续受限N次，原地冷却约5分钟继续”。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 54 项全绿（新增 A36–A38 下载腿风控）；`acceptance.mjs` 16 项全绿。

## [3.0.26] - 2026-09-28

### Added（UP 主视频检索 + 天然降风控）
- **关键词筛选批量**：UP 主按钮旁新增「关键词」输入框；填写后列表腿走 `x/space/arc/search?keyword=<词>`（B 站原生服务端筛选），只抓命中视频——1159 集的空间筛到几十集，页数骤降即风控负担骤降，零额外请求。
- 缓存/冷却 key 按关键词隔离（`uplist_<mid>_kw_<词>`），不同关键词互不串缓存；完整性条 `预期=筛选后总数`，`缺=预期-实际` 语义不变。
- 开始行显示 `正在获取UP主视频列表（筛:<词>）…` 提示当前筛选态；留空则与旧版完全一致。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 51 项全绿（新增 A35 关键词链路）；`acceptance.mjs` 16 项全绿。

## [3.0.25] - 2026-09-28

### Fixed / Improved（批量下载持续优化）
- **修：UP 主批量完成后 up-btn 永久禁用**——`Dv` 成功路径与重试后 up-btn 不复位（v3.0.24 只复位了 batch-btn）；`bxD` 结尾统一复位 `up-btn`，UP 主批量跑完即可再次点击。
- **并发守护**：`bxD` 开头加 `if(bx0.running)return`，防「重试失败 N 集」按钮双击并发两轮批量。
- **剩余 ETA**：`正在处理 a/N` 行追加 `剩约X分`（剩余集数×速度档×1.25），跑起来后随时可见剩余时间。
- **skip 计数可见**：「跳过上次已下载的集数」标签后追加 `（已有N集）`，一眼可见断点续传基数。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 50 项全绿（新增 A31–A34）；`acceptance.mjs` 16 项全绿。

## [3.0.24] - 2026-09-28

### Added（批量下载该 UP 主全部视频：失败可重试、分类可见、有预期）
- **一键重试失败项**：批量结束且有失败时，状态区追加“重试失败 N 集”按钮，仅重跑失败项（`bx0.failItems` 引用直传 `bxD(e,t,P,only)`，失败项此前已由 `bx7` 剔除已下载记录，重试与“跳过已下载”天然不冲突；可连续重试直至收敛）。
- **失败分类计数**：`需会员/登录`（-10403/大会员/充电/登录）与 `其他` 分别计数，结束行如 `全部完成：成功N 跳过M 失败K（需会员/登录a，其他b）`。
- **开始行 ETA 预估**：日志行追加 `预计集间等待约X分钟（不含下载/合并耗时）`（集数×速度档×1.25），重试轮标注“本轮为失败重试，仅 N 集”。
- **缓存文案修正**：`Dv` 开始行“1缓存列表”写死数字改为 `X小时前缓存列表`（由 `t.cacheTs` 计算，与 U1 冷却分支同口径）。
- **resume 行即时刷新**：`bxD` 结尾按当前 key 的已下载记录刷新「跳过上次已下载」行显隐，不必等面板重渲染。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 46 项全绿（新增 A27–A30）；`acceptance.mjs` 16 项全绿。

## [3.0.23] - 2026-09-28

### Fixed（面板无显示：Dv 模板闭合符误写致整文件 module 解析失败）
- `Dv` 行 `o.textContent` 模板字符串闭合符误写为双引号 `"`（应为反引号）；`node --check`（经典脚本语义）对此通过，但浏览器 `type=module` 注入时整文件解析失败 → 无面板、无图标、无下载入口（v3.0.21/v3.0.22 均受影响；旧文件 `SourceTextModule` 复验 `Unexpected identifier '当前为$'`，修复后 `MODULE: OK`）。
- 新增 `evidence/mod-parse-check.mjs`（`vm.SourceTextModule` module 语义解析）+ harness 同步 A26 断言，防复发。

### Verified
- `node --check` OK + `mod-parse-check` OK；`verify-u1-bxd.mjs` 42 项全绿（新增 A26 module 解析）；`acceptance.mjs` 16 项全绿。

## [3.0.22] - 2026-09-28

### Fixed（面板无显示：二次 define 抛错中断整条链路）
- `H` 自定义元素注册加幂等保护：`customElements.get(B)` 判重 + try/catch。seed 重复注入（扩展重载/页面恢复/多实例同页）时，旧代码二次 `define('bilibili-helper-host')` 抛 `NotSupportedError`，`y0` 入口中断 → 无面板、无图标、无下载入口；现已跳过重复注册，后续链路正常渲染。
- 真页验证：B 站视频页 `__INITIAL_STATE__` + `#bilibili-player .bpx-player-ctrl-quality` 正常（`X()` 门槛可过）；裸页复现旧语义二次 define 抛错、新语义零抛错。

### Verified
- `node --check` OK；`verify-u1-bxd.mjs` 41 项全绿（新增 A25 H 幂等静态）；`acceptance.mjs` 16 项全绿。

## [3.0.21] - 2026-09-27

### Added（缓存/部分列表二次确认：防“下了30个以为下完了”）
- `Dv` 在 `U1` 返回缓存/部分且有数据时，先弹 `window.confirm` 二次确认：文案含 `预期/实际/缺/缓存时间` 四字段；点取消则停手复位（按钮恢复、`#batch-status` 留“已取消…可点重抓”提示），不进 `bxD`；点确定才继续下载。完整性条口径不变。

### Verified
- `node --check` OK；`verify-u1-bxd.mjs` 40 项全绿（新增 A24 Dv 二次确认静态）；`acceptance.mjs` 16 项全绿。

## [3.0.20] - 2026-09-26

### Added（UP 主列表完整性条：用户可自证“真的提完了”）
- 新增常驻**完整性条** `#up-integrity`（`up-btn` 下方，与 `#batch-status` 分离，下载循环覆盖不到）：`完整性：预期Y / 实际N / 缺M / 完整|部分|缓存|冷却 / 缓存<时间>`；部分/缓存状态附带**「重抓完整列表」**按钮（直调 `Dv`，冷却期内零请求只提示）。
- `U1` 全部返回路径回传 `expected`（服务端 `page.count` 快照）+ `cacheTs`（本次/缓存时间戳）：全量=快照、缓存=`cc.count`/`cc.ts`、冷却=0；`Dv` 落盘 `bx0.lastUplist`，`W0` 重渲染时恢复。
- 判定口径：`缺0 / 完整` + 开始行 `共N个视频，开始批量下载…`（无后缀）+ 结束行 `🎉 全部完成` 三者一致即真提完；开始行带 `（部分列表…）`/`（缓存列表…）` 即被截断/走缓存。

### Verified
- `node --check` OK；`verify-u1-bxd.mjs` 39 项全绿（新增 A21–A23 静态 + E1–E3 完整性字段场景）；`acceptance.mjs` 16 项全绿。

## [3.0.19] - 2026-09-25

### Changed（中途分页风控加强：2/30 后“休息16秒(第2次)”场景）
- **起步 settle 2–3s**：点击后先停 2–3s 再发 pn1，避开“点击 burst 即限流”。
- **页间隔档位联动 4.5–10s**：列表页间隔跟随批量速度档（快速/标准约 4.5–6s、保守约 5.5–7s、最稳约 7–8.5s、超稳约 8.5–10s），被限流时切“超稳 18s”整条链路都慢。
- **受限自适应放慢**：每次 -799/网络异常恢复后页间隔 +2s（上限 +6s），越限越慢。
- **中途退避加长 20/26/32/38s**：中途分页退避从 12/16/20/24s 加长到 `14+rt*6`s + 抖动，提示“已自动放慢”；退避耗尽写 15min 冷却并按已抓页增量缓存返回 partial（之前抓到的不丢）。
- **逐页增量缓存 + 逐页冷却复检**：每成功抓一页即写 `bilibili_helper_uplist_<mid>`；每页请求前复检冷却标记，冷却写入后即停。
- pn1 双败 fast-fail / 零抛错 / 去重 / 上限 / 禁单条回填语义全部保留。

### Verified
- `node --check` OK；`verify-u1-bxd.mjs` 33 项全绿（含新增 C6 中途恢复场景：pn3 处 -799 两次后退避恢复→增量继续全量）；`acceptance.mjs` 16 项全绿。

## [3.0.18] - 2026-09-25

### Changed（防风控重设计：首屏即 -799 场景）
- **pn1 双败 fast-fail**：列表第 1 页连续失败只重试 1 次（约 12s），再败即停，不再空转 4 次退避。
- **15min 冷却记忆**：pn1 双败后写 `bilibili_helper_uplist_cool_<mid>`，15 分钟内再次点击直接提示剩余时间、**零请求**（防“越点限得越久”）。
- **缓存 failover**：pn1 失败但有上次成功缓存时，自动用缓存（标 `partial`+缓存）继续下载；无缓存才提示稍候再试。
- **类人 pacing**：列表页间隔 1500–2300ms → 3500–5000ms 随机（证据：全量扫描 3474 paced 调用 risk=0）。
- 新增列表速度档“超稳 18s”；成功抓取即写 `bilibili_helper_uplist_<mid>` 缓存并清冷却。
- 中途分页 -799 仍保留递增退避 ≤4 次；单条目兜底禁回填、零抛错 partial、去重、上限语义全部保留。
- 替代桶实测结论（T1–T8）：space HTML 为 SPA 空壳、dynamic feed 需鉴权、series/search-type 报 -400、top/arc 仅 1 条——无可用第二完整列表桶，故不换接口，只做节奏+冷却+缓存。

### Verified
- `node --check` OK；`verify-u1-bxd.mjs` 32 项全绿（含新增 C5 冷却记忆场景：pn1 双败进冷却 + 二次零请求）；`acceptance.mjs` 16 项全绿。

## [3.0.17] - 2026-09-24

### Fixed
- **批量下载「-799 后只下 1 集」bug**：UP 主全部视频批量下载时，`x/space/arc/search` 命中 `-799 请求过于频繁` 后，原逻辑消耗单次 5–7s 退避便落入 `x/space/top/arc` 兜底；该接口只返回置顶 1 条视频，导致批量任务坍缩为 1 集。现改为：
  - `-799`/网络异常 → **有界递增退避**（最多 4 次，约 12/16/20/24/27s）后继续分页；
  - 退避耗尽后按已抓页返回 `partial` 或空列表；
  - **移除 `top/arc` 单条目兜底进入批量列表**，杜绝单集坍缩。

### Changed
- 保留全部风控规避语义（R3）：分页 1500–2300ms 间隔、`t>=40` 上限、`bvid` 去重、零抛错 partial 降级、批量段 delay+jitter+连续失败冷却+持久化。

### Chore
- 仓库清理：移除 `_metadata/` 签名残留、maestro 运行时目录（`.workflow/`）、`.pi/` 注入文件与页面快照；加固 `.gitignore`。
- 新增 `README.md` / `CHANGELOG.md` / `docs/` 文档站。

### Verified
- `node --check bilibili-helper-content-script.js` → exit 0
- `node evidence/verify-u1-bxd.mjs` → 28/28 PASS（A1–A20 静态 / B1–B5 重放 1159 / C×4 预算场景）
- `node evidence/acceptance.mjs` → 16/16 ALL-ACCEPTANCE-PASS

## [3.0.16] - 2026-09-23

- 移除 wbi 签名依赖（legacy `x/space/arc/search` + `x/player/playurl`），匿名可用；
- U1 列表腿零抛错、无条件 partial 降级；
- 消除 `-403`/`-401`/`访问权限不足` 字面量与登录依赖语义；
- 引入 `evidence/` 可复跑证据与验收门。
