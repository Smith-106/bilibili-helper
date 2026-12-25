# 文档站 · bilibili哔哩哔哩下载助手

欢迎使用 B 站下载助手。本站汇总安装、使用、六大路由与批量下载、风控安全语义（R3）、六项质量门禁（G1–G6）、架构设计与发布回滚运维手册。

- [快速开始](./getting-started.md)
- [批量下载指南](./batch-download.md)
- [风控与安全语义（R3）](./risk-control.md)
- [验证与证据](./verification.md)
- [架构与文件说明](./architecture.md)
- [发布与回滚运维手册](./RELEASE-RUNBOOK.md)
- [知识库 / 决策记录（kg）](./KNOWLEDGE.md)
- [项目 Wiki 索引](./WIKI.md)
- [更新日志](../CHANGELOG.md)

> 版本：`4.0.0`（2026-12-25）｜ Manifest V3（Chrome / Edge / Firefox）｜ 零信任隔离与零运行时依赖 ｜ [GitHub Releases](https://github.com/Smith-106/bilibili-helper/releases)

## 本版要点（4.0.0）

- **MV3 零信任隔离与 WCAG 2.1 AA 面板**：97%+ 业务逻辑迁入 MV3 Isolated World，MAIN 世界收缩为 `<= 3.5 KB` 只读 `page-state-adapter.js` 并通过一次性 `MessageChannel/MessagePort`（`bh-port-init-v1`）通信；面板升级为 `mode: 'closed'` Shadow DOM + 零 `innerHTML` 声明式 DOM-Builder（`src/ui/dom.js`），全浅/深色对比度达 WCAG 2.1 AA，修复 `Escape` 作用域、网页全屏自动隐藏与 Popup 9/9 偏好及批量远程控制。
- **六大内容路由与专业媒体能力**：覆盖普通投稿/多 P、番剧、UP 主空间（`space.bilibili.com`）、收藏夹（`favlist`/`medialist`）、稍后再看（`toview`）与 B 站课堂（`cheese`）；新增批量纯音频提取、FSA 门控下 Kodi/Plex `.nfo` + 封面 + ASS/SRT/VTT 伴生包、纯 JS MP4 `udta/meta/ilst` 元数据标签、跨刷新 IndexedDB 队列检查点恢复，以及 `yt-dlp / aria2c / ffmpeg`（Bash & PowerShell）CLI 导出。
- **Tier-2 `>4 GiB` 流式 `co64` 无损封装**：解除 1200 MB 单片内存上限，通过 `BigInt` 64-bit 偏移与 16 字节 `mdat` `largesize` 直写 FSA 磁盘，并精确重写 64-bit `tfhd 0x000001` 与保留 `edts/elst`；集成 `navigator.storage.estimate()` 配额预检、Range `206`（`ETag`/`If-Range`）校验与 OPFS 引用计数租约。
- **零遥测可观测性与版本化存储迁移**：新增整数版本化 Schema 迁移器（`v0 -> v4`）配迁移前备份与失败原子回滚；新增上限 200 条结构化事件环与一键「导出脱敏诊断包（`bh-diagnostic.json`）」，序列化前字段级脱敏（0 凭据泄漏）；全程**零持久化 Cookie 写入**。
- **多浏览器可信供应链与六道发布门禁（G1–G6）**：落地词法/AST 确定性打包 + V3 Source Map + TypeScript `checkJs` 零报错；Chrome / Edge / Firefox 三端确定性打包（`<= 330 KiB`）且通过 `web-ext lint` 0 Error / 0 Warning；配套 108 项单元测试（行覆盖 `>= 85%`、分支 `>= 80%`）、17 项真实 Chromium MV3 E2E + `axe-core`、1,000 集浸泡与 4.5 GiB `co64` 压测、CycloneDX 1.5 SBOM 与 SLSA Level 2 溯源发布。详见 [验证与证据](./verification.md) 与 [发布与回滚运维手册](./RELEASE-RUNBOOK.md)。
