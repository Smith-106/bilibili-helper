# 快速开始

## 安装（本地开发加载）

### Chrome / Microsoft Edge

1. 打开 `chrome://extensions`（Edge 为 `edge://extensions`）。
2. 开启「开发人员模式」。
3. 点击「加载已解压的扩展程序」→ 选择本仓库根目录（仓库内已包含预构建好的成品入口脚本，可直接加载）。

### Firefox（140+）

1. 先在仓库根目录运行 `npm run package:all`（或 `node scripts/package.mjs --target=firefox`）生成适配 Firefox MV3 清单的 `dist/firefox/`。
2. 打开 `about:debugging#/runtime/this-firefox` → 点击「临时载入附加组件」→ 选择 `dist/firefox/manifest.json`。

### 支持的六大 B 站页面入口

加载扩展后，打开以下任意 HTTPS 页面即可自动挂载 Closed Shadow DOM 隔离的「B 站下载助手」面板，也可随时点击浏览器工具栏图标打开 **MV3 Popup 远程控制中心**：

- **普通投稿 / 多 P / 合集**：`https://www.bilibili.com/video/...`
- **番剧 / 剧集**：`https://www.bilibili.com/bangumi/play/...`
- **UP 主空间**：`https://space.bilibili.com/<mid>...`
- **收藏夹**：`https://www.bilibili.com/list/ml...` 或空间收藏夹 `favlist`
- **稍后再看**：`https://www.bilibili.com/list/watchlater`（`toview`）
- **B 站课堂**：`https://www.bilibili.com/cheese/play/...`

## 开发者构建与六项门禁（Node.js >= 20，零运行时第三方依赖）

如需修改 `src/` 目录下的模块化源码：

```bash
npm run build         # 词法/AST 确定性构建 + 环依赖检测 + 跨模块符号校验 + V3 Source Map
npm run typecheck     # TypeScript checkJs 静态类型检查（0 error）
npm run check         # G1：静态安全、零 innerHTML、Closed Shadow DOM、MAIN <= 3.5 KB、版本与 Source Map 门禁
npm run test:coverage # G2：15 组 108 项单元测试 + 1,200+ 脱敏 Fuzz + 覆盖率统计（Line >= 85% / Branch >= 80%）
npm run test:evidence # G3：离线确定性回归仿真与 16 项真机 R1/R2/R3 验收门
npm run test:e2e      # G4：真实 Chromium MV3 扩展 17 项 E2E 与 axe-core WCAG 2.1 AA 双主题审计
npm run test:soak     # G5：1,000 集长稳浸泡 + 4.5 GiB 流式 co64 合流验证
npm run package:all   # G6：生成 dist/bilibili-helper-4.0.0-{chrome,edge,firefox}.zip 与 .sha256
npm run lint:addons   # G6：Firefox MV3 产物 web-ext lint 审查（0 Error / 0 Warning）
npm run sbom          # G6：生成 CycloneDX 1.5 SBOM（dist/sbom.cdx.json，runtime=0）
npm run verify        # 快捷串联 build → typecheck → check → test → package:dry
```

## 面板与模式说明

- **三标签页布局（WCAG 2.1 AA + 零 `innerHTML` 声明式渲染）**：
  - **当前视频**：独立选择清晰度、视频编码（AVC / HEVC / AV1）与音频轨（Hi-Res / 杜比 / 192K / 132K / 64K）；支持 DASH 无损合并（含 `>4 GiB` 流式 `co64` 与 MP4 `udta/meta/ilst` 元数据写入）、纯视频/纯音频提取、`durl` 直下、高清封面、弹幕（XML / ASS）、CC 字幕（SRT / VTT / TXT）、FSA 目录伴生包（Kodi/Plex `.nfo`）与 CLI 命令导出（`yt-dlp / aria2c / ffmpeg`，Bash & PowerShell 安全转义）。
  - **批量与队列**：统一承接合集（含多 P 分集递归展开 S11）、多 P 视频、番剧剧集、UP 主全部投稿、收藏夹、稍后再看与 B 站课堂批量任务；配备交互式队列选择器、批量纯音频、暂停/继续/取消状态机与跨刷新 IndexedDB 检查点一键恢复。
  - **历史与设置**：下载历史 V2（IndexedDB 离线卸载，上限 5000 条）检索与 JSON 导入导出、自定义文件名模板实时预览、主题切换（自动 / 浅色 / 深色）、下载与合并模式、一键「导出脱敏诊断包（`bh-diagnostic.json`）」。
- **MV3 Popup 远程控制中心**：自动同步用户手动选择的主题（Light / Dark / Auto），完整覆盖 9/9 偏好配置，并可在弹窗内远程执行活跃批量任务的「暂停 / 继续」与「取消」。
- **下载模式**：
  - **高级模式**（默认）：支持 20s 停滞 Range `206`（`ETag`/`If-Range` 校验）断点续传、403/410 CDN URL 热刷新、自动重命名与纯 JS 无损 MP4/fMP4/`>4 GiB co64` 流式封装（默认不触发高内存 FFmpeg WASM；支持 FSA 目录直写 / OPFS 引用计数中转 / 配额不足自动无损分轨）。
  - **兼容模式（普通模式）**：关闭合流封装，直接提供浏览器直链或单轨下载，内存占用极低。
- **快捷操作与无障碍体验**：
  - `Alt + Shift + B`：快速展开/收起面板（收起为角落迷你悬浮球）。
  - `Esc`：仅在焦点位于面板内部（非输入框状态）时收起面板或关闭队列选择器，绝不误伤 B 站站内弹窗或全屏退出。
  - **网页全屏自动隐藏**：进入原生全屏或 B 站网页全屏（`.bpx-state-webscreen` / `.mode-webscreen`）时自动隐藏，退出后自动恢复。
  - **方向键（`ArrowLeft` / `ArrowRight` / `Home` / `End`）**：支持标签栏 Roving Tabindex 完整键盘导航。

## 常见问题

- **面板不显示 / 无图标**：确认扩展已启用并允许访问 `https://*.bilibili.com/*`；在扩展管理页点击「重新加载」后硬刷新页面。若处于非上述六类内容页（如 B 站首页），Popup 控制中心会明确提示当前页非媒体页并禁用面板切换按钮。
- **只看到「批量下载」按钮，没有单集下载选项**：部分投稿（如充电视频或老投稿）的 `playurl` 仅返回 `durl`（`dash:null`）。扩展已完整支持 `durl` 单段与多段渲染及批量记账。
- **超大视频（`>1.2 GB` 甚至 `>4 GB`）如何合并**：在支持 File System Access API（Chrome / Edge）的浏览器中选择保存目录后，Tier-2 流式 `co64` 引擎可直接分块写盘完成无损合流；若在不支持 FSA（如 Firefox）或磁盘配额紧张环境下，扩展会基于 `navigator.storage.estimate()` 提前安全切分为音视频分轨保存，避免页面 OOM。
- **同一集被重复下载**：扩展采用四桶合并账本（合集 / UP 主 / 多 P / 番剧 `bg-<seasonId>`）与同轮 `bvid|cid` 去重，有记录时默认勾选「跳过上次已下载」。
- **页面刷新后批量队列中断**：刷新后打开面板会检测 IndexedDB 队列检查点，支持一键从断点恢复剩余队列或主动丢弃。
- **多标签页同时批量下载**：扩展内置跨标签页互斥锁（`navigator.locks` + `localStorage` 心跳），覆盖 UP 拉表与下载全周期，避免并发写盘损坏与风控加倍。
- **-799 请求过于频繁**：属 B 站服务端配额。首屏双败即进入 15 分钟冷却（期间零请求）；中途分页自动拉长退避并保存增量缓存，等待冷却结束再试即可。
- **遇到异常如何反馈排错**：在面板「历史与设置」页点击「导出脱敏诊断包」，会生成本地 `bh-diagnostic.json`（所有 Cookie/Token/签名/内嵌 URL 均已自动脱敏，零遥测上传），附上该文件提交 Issue 即可快速定位。

[← 返回文档首页](./index.md)
