# bilibili哔哩哔哩下载助手

面向长期维护与高稳定性设计的跨浏览器扩展（Manifest V3，支持 Chrome / Edge / Firefox），帮助你下载 B 站普通投稿、多 P 课程、合集、番剧、UP 主空间、收藏夹、稍后再看与 B 站课堂视频，并提供弹幕、CC 字幕、封面、伴生媒体包（`.nfo`）与外部 CLI 下载命令导出。

- **商店名称**：bilibili哔哩哔哩下载助手
- **当前版本**：`4.0.0`（2026-12-25 发布）
- **清单版本**：Manifest V3（Isolated-World-First 零信任隔离 + `<= 3.5 KB` 只读 MAIN 适配层 + 一次性 `MessagePort` + `use_dynamic_url` 显式 WAR 白名单 + 四档分辨率图标 + 加固 CSP + Firefox Gecko 140+ 适配）
- **运行方式**：纯前端模块化零信任注入（Closed Shadow DOM 声明式零 `innerHTML` 面板 + 页面内纯 JS 无损 MP4/fMP4/`>4 GiB co64` 流式封装与 `udta/meta/ilst` 元数据写入），零第三方运行时依赖
- **文档站（即 Wiki）**：<https://smith-106.github.io/bilibili-helper/> ｜ **更新日志**：[CHANGELOG.md](./CHANGELOG.md) ｜ **运维与回滚手册**：[docs/RELEASE-RUNBOOK.md](./docs/RELEASE-RUNBOOK.md)

---

## 核心特性（v4.0.0）

| 模块 | 功能与能力 |
|------|-----------|
| **六大路由与单视频解析** | 全面覆盖普通投稿、番剧、UP 主空间（`space.bilibili.com`）、收藏夹（`favlist`/`medialist`）、稍后再看（`toview`）与 B 站课堂（`cheese`）；自动解析 `DASH` 与 `durl`，清晰度 + 编码（AVC / HEVC / AV1）+ 音轨（Hi-Res / 杜比 / 192K / 132K / 64K）独立选择；支持纯视频/纯音频提取与高清封面一键保存 |
| **伴生媒体包与 CLI 导出** | 弹幕 XML 下载与内置 **XML → ASS** 转换（1080P 轨道碰撞避让）；CC 字幕下载与 **SRT / VTT / TXT** 格式转换；FSA 目录门控下支持一键导出 Kodi/Plex `.nfo` + 封面 + 字幕 + 弹幕伴生包；一键生成 **yt-dlp / aria2c / ffmpeg**（Bash & PowerShell 安全转义）外部下载命令 |
| **>4 GiB 无损流式封装** | 页面内纯 JS 无损 MP4/fMP4 Muxer（支持标准 MP4 `stco`/`co64`、fMP4 `moof`/`mdat` 与合法 64-bit `tfhd 0x000001` 重写、`udta/meta/ilst` 标准元数据写入）；新增 **Tier-2 `>4 GiB` 流式 `co64` 引擎**（`BigInt` 64-bit 偏移 + 16 字节 `mdat` `largesize` 直写 FSA 磁盘，解除 1200 MB 合流上限）；内置 `navigator.storage.estimate()` 磁盘配额预检、内存水位守卫、OPFS 引用计数租约与 20s 停滞 Range `206`（`ETag`/`If-Range` 校验）断点续传 + 403/410 CDN URL 热刷新 |
| **高级批量与断点恢复** | 支持合集（含多 P 分集递归展开 S11）、多 P 视频、番剧剧集、UP 主全部投稿（含服务端关键词筛选）、收藏夹、稍后再看与课堂；交互式队列选择器（区间选择如 `1-20,25`、搜索、状态过滤、分页）；完整状态机（**暂停 / 继续 / 取消**、跨刷新 IndexedDB 队列检查点一键恢复、EWMA 实时速度与 ETA、失败分类统计与一键仅重试失败项） |
| **零遥测可观测性与迁移保障** | 整数版本化本地存储 Schema 迁移器（`v0 -> v4`）配合迁移前完整快照与失败原子回滚；上限 200 条的结构化事件环形缓冲与设置页一键「导出脱敏诊断包（`bh-diagnostic.json`）」，序列化前字段级脱敏（0 凭据泄漏）；下载历史 V2 离线卸载至 IndexedDB（`localStorage` 镜像 `<= 20 KB`）；**零持久化 Cookie 写入** |
| **WCAG 2.1 AA 隔离面板与多浏览器** | `mode: 'closed'` Shadow DOM + 零 `innerHTML` 声明式 DOM-Builder（`src/ui/dom.js`），100% 保持焦点与中文 IME 组合态；WCAG 2.1 AA 对比度（Light / Dark / Auto 自动主题）、完整 ARIA 与键盘无障碍、B 站网页全屏自动隐藏；Popup 远程控制中心双向同步 9/9 偏好与批量暂停/取消；`webext-compat.js` 统一适配 Chrome / Edge / Firefox 三端 |

---

## 安装与开发

### 加载本地扩展

1. Chrome / Edge 打开 `chrome://extensions`（Edge 为 `edge://extensions`），开启「开发人员模式」→「加载已解压的扩展程序」→ 选择本仓库目录；或使用 `npm run package:all` 生成的 `dist/firefox/` 在 Firefox `about:debugging` 临时加载。
2. 打开任意 `https://www.bilibili.com/video/...`、`https://www.bilibili.com/bangumi/play/...` 或 `https://space.bilibili.com/...` 页面即可使用「B 站下载助手」面板。

### 源码构建与六项门禁验证（Node.js >= 20，零运行时第三方依赖）

```bash
npm run build         # 词法/AST 确定性构建 + 3 色 DFS 环检测 + 跨模块符号校验 + V3 Source Map + 单一版本真源注入
npm run typecheck     # TypeScript checkJs 静态类型检查（0 error 门禁）
npm run check         # G1：静态卫生、Spec S4/S5、零 innerHTML、Closed Shadow DOM、MAIN <= 3.5 KB、版本与 Source Map 门禁
npm run test:coverage # G2：全量单元测试 + 2,000+ 凭据脱敏 Fuzz + 覆盖率统计（Line >= 85% / Branch >= 80%）
npm run test:evidence # G3：离线确定性回归仿真与 16 项真机 R1/R2/R3 验收门
npm run test:e2e      # G4：真实 Chromium MV3 扩展端到端测试与 axe-core WCAG 2.1 AA 无障碍审计
npm run test:soak     # G5：1,000 集长稳浸泡（0 Blob/OPFS 泄漏）与 4.5 GiB 流式 co64 合流验证
npm run package:all   # G6：确定性三端发布包（Chrome / Edge / Firefox，未压缩 <= 330 KB）+ SHA-256
npm run lint:addons   # G6：Firefox MV3 清单与产物 web-ext lint 审查（0 error / 0 warning）
npm run sbom          # G6：生成确定性 CycloneDX 1.5 SBOM（dist/sbom.cdx.json，runtime=0）
npm run verify        # 快捷执行 G1 + 单元测试 + G3 证据门 + 三端 dry-run 打包校验
```

> **提示**：仓库已内含由 `npm run build` 生成的成品入口脚本，普通用户可直接加载；开发者只需修改 `src/` 目录并运行上述门禁即可。

---

## 风控与安全设计（Spec S1–S11 & R3）

扩展严格遵守零风控红线（由 `scripts/hygiene-check.mjs`、`tests/r3-spec-contract.test.mjs` 与 `evidence/acceptance.mjs` 强制门禁）：

| 约束 | 实现 |
|------|------|
| **零 WBI / 零登录前置** | 列表走 legacy `x/space/arc/search`，播放走 `x/player/playurl`；全仓静态清零 `wbi`、`mixin`、`-403`、`-401`、`访问权限不足` |
| **分页与批量节奏** | 起步 2–3s 停顿；页间隔与速度档联动（快速/标准/保守/最稳/超稳，4.5–10s）；受限自适应放慢（+2s/次，上限 +6s）；批量严格单流串行（`maxInflight===1`）、每集 `delay + jitter`，连续失败 `>=2` 拉长至 `delay*3` 并标记 `riskState='slowdown'` |
| **-799 退避与冷却** | 首屏（pn1）双败 fast-fail（仅重试 1 次约 12s）后写 15 分钟冷却标记（期间零请求）；中途分页递增退避最多 4 次（20/26/32/38s）并写增量缓存；`-352` 零重试直接降级 |
| **完整列表与防坍缩** | 绝不退化为 `x/space/top/arc` 单条目回填；UP 列表强制返回 `expected`/`cacheTs` 与常驻 `#up-integrity` 完整性条；缓存/部分列表下载前二次确认 |
| **MV3 零信任与隐私加固** | Isolated-World-First + `<= 3.5 KB` 只读 MAIN 适配层 + 一次性 `MessagePort`；Closed Shadow DOM + 零 `innerHTML`；零远程脚本/CDN 回退；零持久化 `document.cookie` 写入；零遥测 + 序列化前字段级脱敏诊断导出 |

---

## 目录结构

```
├── manifest.json                          # MV3 清单（4.0.0，HTTPS-only + use_dynamic_url WAR + 4 档图标）
├── package.json                           # 工程脚本、单一版本真源与零运行时依赖配置
├── tsconfig.json                          # allowJs + checkJs 静态类型检查配置
├── src/                                   # 模块化 ES Module 源码
│   ├── shared/                            # 常量、版本号真源、多维脱敏/工具、文件名模板、存储、日志与 webext-compat
│   ├── state/                             # 运行态 Store、批量状态机、偏好配置
│   ├── persistence/                       # 四桶账本、历史 V2、队列检查点、免合并/断点/OPFS 租约、跨标签锁、Schema 迁移器
│   ├── api/                               # playurl、页面状态、分P、UP 归档、收藏夹/稍后再看/课堂适配、弹幕/字幕/NFO/CLI
│   ├── media/                             # MP4/fMP4 Muxer、>4 GiB 流式 co64 Muxer、内存/配额守卫、FFmpeg 客户端、Blob 注册表
│   ├── download/                          # 流式下载器、落盘器、单集（含 Tier-2 流式合流）/合集/批量调度引擎
│   ├── bridge/                            # Isolated World ↔ MAIN 一次性 MessagePort ↔ Popup 通信桥
│   ├── ui/                                # 声明式 DOM-Builder、WCAG AA 样式、Closed Shadow DOM 面板、事件驱动六路由观察器
│   ├── entries/                           # Isolated World 主入口、<=3.5KB 只读 MAIN 适配层、生命周期处理器
│   └── popup/                             # MV3 Popup 远程控制中心源码（支持 Chrome / Edge / Firefox）
├── scripts/                               # build.mjs / hygiene-check.mjs / package.mjs / soak-1000.mjs / generate-sbom.mjs
├── tests/                                 # 单元测试、脱敏 Fuzz、Spec S1–S11 契约、P2 集成测试与 Playwright MV3 E2E
├── evidence/                              # 离线确定性回归仿真与 R1/R2/R3 验收门
├── docs/                                  # 文档站 / Wiki / 架构文档 / 发布与回滚运维手册
├── .github/workflows/                     # ci.yml / nightly.yml / canary.yml / release.yml（含 SLSA L2）
├── bilibili-helper-content-script.js      # 确定性构建产物：Isolated World 主脚本（+ .js.map）
├── bilibili-helper-page-adapter.js        # 确定性构建产物：<= 3.5 KB 只读 MAIN 适配层（+ .js.map）
└── popup.html / popup.css / popup.js      # 确定性构建产物：MV3 Popup 控制中心（+ .js.map）
```

---

## 文档 / Wiki

- **文档站（即项目 Wiki）**：<https://smith-106.github.io/bilibili-helper/> —— 托管 `docs/` 全部页面。
- Wiki 索引：[docs/WIKI.md](./docs/WIKI.md)；知识库/决策记录（kg）：[docs/KNOWLEDGE.md](./docs/KNOWLEDGE.md)；发布与回滚手册：[docs/RELEASE-RUNBOOK.md](./docs/RELEASE-RUNBOOK.md)。
- 变更日志：[CHANGELOG.md](./CHANGELOG.md)。

## 许可与免责声明

仅供学习与技术研究。请遵守 B 站服务条款与相关版权法规，勿用于侵犯版权的用途。下载内容仅限个人合法使用。
