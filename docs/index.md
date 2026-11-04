# 文档站 · bilibili哔哩哔哩下载助手

欢迎使用 B站下载助手。本站汇总安装、使用、批量下载、风控规避与验证证据。

- [快速开始](./getting-started.md)
- [批量下载指南](./batch-download.md)
- [风控与安全语义（R3）](./risk-control.md)
- [验证与证据](./verification.md)
- [架构与文件说明](./architecture.md)
- [知识库 / 决策记录（kg）](./KNOWLEDGE.md)
- [项目 Wiki 索引](./WIKI.md)
- [更新日志](../CHANGELOG.md)

> 版本：`3.0.300`（2026-11-04）｜ Manifest V3 ｜ 无后端依赖 ｜ [GitHub Releases](https://github.com/Smith-106/bilibili-helper/releases)

## 本版要点（3.0.300）

- **修复「只能批量下载、没有单集下载选项」**：`playurl` 只回 `durl`（单文件 mp4）的投稿，面板重新出现「分段1」下载项——此前 `s0` 从 `d0` 解构时漏了 `durl`，面板直接显示「出错了:( 无可用下载链接」。
- **修复「重复下载一个视频」**：`durl` 分支成功即写「已下载」记录，一轮内按 `bvid|cid` 去重；合集 / UP 主 / 多P 三个入口的记账合并判定，先跑 UP 腿再点合集按钮不再整批重下。
- **多段 durl 逐段落盘**：两段以上不再抛「未返回DASH地址」，逐段存 `00n_标题_分段m.mp4`。
- **续传 / 落盘 / 取消三条链路修好**：`globalThis.q` 挂回（模块注入下曾恒为 `undefined`），断点续传、超 1.2GB 改落盘、blob 链接释放恢复生效；取消能立即中断当前集。
- 回归证据：`sim-durl-panel-batch` 24 项、`sim-playurl-chain` 12 项（真机 playurl 端到端）、`sim-qm` 238 项、`verify-u1-bxd` 147 项，全绿。详见[验证与证据](./verification.md)。
