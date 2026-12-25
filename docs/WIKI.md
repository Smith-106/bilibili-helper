# 项目 Wiki

本目录（`docs/`）即本项目的 **Wiki / 知识库**，由 GitHub Pages 托管于
<https://smith-106.github.io/bilibili-helper/>。

> 说明：GitHub 的独立 `.wiki.git` 需要在网页端手动创建首个页面才会生成（REST/GraphQL/git push 均无此接口）。本项目采用「文档站即 Wiki」的方式：全部 Wiki 内容以 Markdown 维护在 `docs/`，随代码版本化、可评审、可离线检索，等价于 Wiki 职能且更可控。

## 页面索引

| 页面 | 内容 |
|------|------|
| [快速开始](./getting-started.md) | Chrome / Edge / Firefox 安装、开发者构建与门禁、六大路由与面板/Popup 使用、常见问题 |
| [批量下载指南](./batch-download.md) | 合集/多P/番剧/UP 主空间/收藏夹/稍后再看/课堂批量、队列选择器、断点恢复、伴生包与 -799 处理 |
| [风控与安全语义（R3）](./risk-control.md) | Spec S1–S11 节奏/退避/去重约束、MV3 零信任隔离（Isolated World + MessagePort + Closed Shadow DOM）与零泄露脱敏 |
| [验证与证据](./verification.md) | 六项强制发布门禁（G1–G6）、108 项单测与覆盖率、17 项真实 Chromium MV3 E2E + `axe-core`、千集浸泡与三端 SBOM |
| [架构与文件说明](./architecture.md) | `src/` 分层目录、`scripts/` 工具链、零信任隔离边界、存储键与 Schema 迁移说明 |
| [发布与回滚运维手册](./RELEASE-RUNBOOK.md) | G1–G6 发版准入、四阶段灰度放量（Canary → 10% → 50% → 100%）、30 天错误预算与 `< 15 分钟` 快速回滚 SOP |
| [知识库 / 决策记录（kg）](./KNOWLEDGE.md) | Spec 约束 S1–S11、Knowhow 排错经验、v3.0 → v4.0 变更溯源 |

## 维护

- 改源码 → 修改 `src/` 后运行六道门禁（`npm run verify` + `test:coverage` + `test:e2e` + `test:soak` + `package:all` + `lint:addons` + `sbom`），同步更新对应 `docs/*.md` 与 `docs/KNOWLEDGE.md`。
- 发版 → 同步 `package.json`、`manifest.json`、`README.md`、`CHANGELOG.md` 单一版本真源，遵循 [发布与回滚运维手册](./RELEASE-RUNBOOK.md) 推送 `vX.Y.Z` 标签触发 GitHub Release（SLSA Level 2 + CycloneDX SBOM）。
- Wiki 内容随 git 提交进入版本控制，与代码同评审。

当前版本：`4.0.0`（2026-12-25）

## 本次更新（4.0.0）

- [架构与文件说明](./architecture.md) 更新为 `v4.0.0` Isolated-World-First 零信任隔离架构、`>4 GiB co64` 流式合流器、Schema 迁移器（`v0 -> v4`）与跨浏览器兼容层说明。
- [快速开始](./getting-started.md) 与 [批量下载指南](./batch-download.md) 同步 Chrome / Edge / Firefox 三端加载方式、六大内容路由、批量纯音频、FSA 伴生包（`.nfo`）与 IndexedDB 刷新断点恢复说明，修正番剧桶键 `bg-<seasonId>`。
- [风控与安全语义（R3）](./risk-control.md) 同步 MV3 零信任隔离（`<= 3.5 KB` MAIN 适配层 + `bh-port-init-v1` `MessagePort` + Closed Shadow DOM + 零 `innerHTML`）、`use_dynamic_url` WAR 与多维脱敏诊断机制。
- [验证与证据](./verification.md) 全面升级为 G1–G6 六项强制门禁（`typecheck`、15 组 108 项单测与覆盖率、`r3-spec-contract`、17 项 Playwright Chromium MV3 E2E + `axe-core`、1,000 集浸泡 + 4.5 GiB `co64`、三端确定性打包 + `web-ext lint` + CycloneDX SBOM）。
- 新增 [发布与回滚运维手册](./RELEASE-RUNBOOK.md)，并在 [知识库 / 决策记录](./KNOWLEDGE.md) 追加 `v3.2.0` / `v3.5.0` / `v4.0.0` 工程演进与排错沉淀。
