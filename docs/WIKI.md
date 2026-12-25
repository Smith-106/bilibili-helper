# 项目 Wiki

本目录（`docs/`）即本项目的 **Wiki / 知识库**，由 GitHub Pages 托管于
<https://smith-106.github.io/bilibili-helper/>。

> 说明：GitHub 的独立 `.wiki.git` 需要在网页端手动创建首个页面才会生成（REST/GraphQL/git push 均无此接口）。本项目采用「文档站即 Wiki」的方式：全部 Wiki 内容以 Markdown 维护在 `docs/`，随代码版本化、可评审、可离线检索，等价于 Wiki 职能且更可控。

## 页面索引

| 页面 | 内容 |
|------|------|
| [快速开始](./getting-started.md) | 安装、开发者构建、面板与 Popup 使用、快捷键、常见问题 |
| [批量下载指南](./batch-download.md) | 合集/多P/番剧/UP 主批量、队列选择器、暂停/继续、命名模板、-799 处理 |
| [风控与安全语义（R3）](./risk-control.md) | 节奏/退避/去重/降级约束表、零 Cookie 与安全红线 |
| [验证与证据](./verification.md) | `npm run verify` 全链路门禁、43 项单测与 E2E、evidence 验收说明 |
| [架构与文件说明](./architecture.md) | `src/` 分层目录、`scripts/` 工具链、存储键与通信桥协议 |
| [知识库 / 决策记录（kg）](./KNOWLEDGE.md) | Spec 约束 S1–S11、Knowhow 排错经验、变更溯源 |

## 维护

- 改源码 → 修改 `src/` 后运行 `npm run verify`，同步更新对应 `docs/*.md` 与 `docs/KNOWLEDGE.md`。
- 发版 → 同步 `package.json`、`manifest.json`、`README.md`、`CHANGELOG.md` 四处版本号，运行 `npm run package` 生成发布包。
- Wiki 内容随 git 提交进入版本控制，与代码同评审。

当前版本：`3.1.0`（2026-12-25）

## 本次更新（3.1.0）

- [架构与文件说明](./architecture.md) 全面更新为 `src/` 模块化分层架构、`scripts/` 工程流水线与 `bh-bridge-v1` 通信协议说明。
- [批量下载指南](./batch-download.md) 新增交互式队列选择器、番剧批量、暂停/继续/取消、EWMA 速度/ETA、自定义命名模板与下载历史 V2 说明。
- [验证与证据](./verification.md) 补充 `npm run verify`、`scripts/hygiene-check.mjs`、7 组 `tests/*.test.mjs`（43 项）与对抗性安全审计回归说明。
- [知识库 / 决策记录](./KNOWLEDGE.md) 追加 `v3.1.0` 架构演进、零持久化 Cookie 治理与对抗审计沉淀经验。
