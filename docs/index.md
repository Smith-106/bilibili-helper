# 文档站 · bilibili哔哩哔哩下载助手

欢迎使用 B 站下载助手。本站汇总安装、使用、批量下载、风控规避、架构设计与验证证据。

- [快速开始](./getting-started.md)
- [批量下载指南](./batch-download.md)
- [风控与安全语义（R3）](./risk-control.md)
- [验证与证据](./verification.md)
- [架构与文件说明](./architecture.md)
- [知识库 / 决策记录（kg）](./KNOWLEDGE.md)
- [项目 Wiki 索引](./WIKI.md)
- [更新日志](../CHANGELOG.md)

> 版本：`3.1.0`（2026-12-25）｜ Manifest V3 ｜ 模块化零依赖架构 ｜ [GitHub Releases](https://github.com/Smith-106/bilibili-helper/releases)

## 本版要点（3.1.0）

- **企业级模块化重构与工程流水线**：彻底告别 155KB 混淆单文件，拆分为 `src/` 下 38 个职责清晰的 ES Module，配套零依赖构建器（含跨模块导出符号静态检查）、安全卫生门禁、确定性发布打包与 GitHub Actions CI。
- **全面功能增强**：新增编码/音轨独立选择、高清封面下载、弹幕 XML 与内置 XML→ASS 转换、CC 字幕 SRT/VTT/TXT 导出、yt-dlp/aria2c/ffmpeg（Bash & PowerShell）CLI 命令生成、交互式批量队列选择器、番剧批量下载、暂停/继续/取消状态机、EWMA 速度与 ETA、自定义文件名模板、下载历史 V2 导入导出。
- **Shadow DOM 现代面板与 MV3 Popup 中心**：Light/Dark/Auto 主题自适应、三标签页 + 迷你悬浮球、快捷键（`Alt+Shift+B` / `Esc`）；Popup 弹窗升级为实时同步的控制中心。
- **稳定性与安全深度加固**：彻底清除持久化 `document.cookie` 写入；修复 MP4 Muxer >4GB `co64` 收敛与多 `mdat` 边界、落盘非破坏性回退、历史记录 URL 严格白名单防 XSS、CDN 403/410 热刷新独立预算、跨标签页互斥锁等 24 项对抗审计问题。
- **全自动质量门禁**：`npm run verify` 一键跑完构建、卫生/安全检查、43 项 `node:test` 单测/E2E、`evidence/` 回归仿真与 16 项真机 R1/R2/R3 验收门。详见 [验证与证据](./verification.md)。
