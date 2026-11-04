# bilibili哔哩哔哩下载助手

浏览器扩展（Manifest V3），帮助你下载 B 站视频，包括「能看不能缓存」的版权受限番剧、电影、影视、电视剧等内容。

- **商店名称**：bilibili哔哩哔哩下载助手
- **当前版本**：`3.0.300`（2026-11-04 发布）
- **清单版本**：Manifest V3
- **运行方式**：纯前端注入（content script + ffmpeg wasm 合并音视频），无后端依赖
- **文档站（即 Wiki）**：<https://smith-106.github.io/bilibili-helper/> ｜ **更新日志**：[CHANGELOG.md](./CHANGELOG.md)

---

## 功能特性

| 功能 | 说明 |
|------|------|
| 单视频下载 | 解析当前播放视频，给出可下载地址（高级模式自动重命名并合并音视频）；**只返回 `durl` 的单文件 mp4 投稿（如充电视频）同样给出「分段N」下载项**（v3.0.300 修复此前显示「出错了:( 无可用下载链接」、只剩批量按钮） |
| 兼容模式 | 直接走浏览器默认下载，资源占用小（不支持自动重命名/合并） |
| 批量下载合集 | 一键批量下载当前 `ugc_season` 合集全部集数；**分集本身是多 P 课程时按分P展开**（v3.0.37：合集 4 集 × 90/120/56/58 分P → 324 条，按钮显示「4集/共324个分P」） |
| 批量下载 UP 主全部视频 | 在视频页一键拉取该 UP 主全部投稿（legacy `x/space/arc/search` 分页）并逐集下载；列表下方常驻**完整性条**（预期/实际/缺/完整·部分·缓存·冷却/缓存时间），部分或缓存时可一键**重抓完整列表** |
| 清晰度跟随 | 默认跟随播放器清晰度，可在面板中固定 qn（16–125） |
| 断点续传 | 已下载集数持久化到 `localStorage`，支持「跳过上次已下载」 |
| 失败冷却 | 连续失败自动延长间隔，附失败清单一键复制 |

## 安装

1. Chrome / Edge 打开 `chrome://extensions`（Edge 为 `edge://extensions`）。
2. 开启「开发人员模式」→「加载已解压的扩展程序」→ 选择本仓库目录。
3. 打开任意 `bilibili.com/video/...` 页面，页面底部会出现「B站下载助手」面板。

> 商店版本见 README 顶部图标跳转链接（脚本内嵌 Chrome Web Store / Edge Add-ons 地址）。

## 使用

### 单集
打开视频页 → 面板自动解析 → 点击下载链接（高级模式）或右键另存为（兼容模式）。

### 批量下载合集
在含合集（`ugc_season`）的视频页点击 **「批量下载合集」**。

**分集本身是多 P 课程时按分P展开（v3.0.37）**：新式课程合集里每个「集」常常自己就是一门多P课程（例：合集 4 集分别为 90/120/56/58 分P，共 324 个分P）。旧版把每集压成一个条目、cid 取该集 P1，于是**每个分组只下到第一个视频**；现在按钮直接显示 `批量下载合集（4集/共324个分P）`，条目名 `视频标题_P{n}_{分P名}`，列表腿不额外发请求（全部来自 `INITIAL_STATE`）。若某集在页面状态里拿不到分P列表，下载到该集时会自动用 pagelist 补全后再继续。**「批量下载该UP主全部视频」同样修复**（此前每个视频只下 P1，且「跳过上次已下载」因 cid 未解析而从不命中）。

> 324 个分P 走默认 3 秒档 ≈ 16 分钟纯集间等待（不含下载/合并）。想更快可把速度档调到「快速」，但风控风险上升。

**进度行可读性（v3.0.38）**：批量进度列表每行拆为三列——等宽右对齐计数（`1/324`）、标题（过长截断，悬停看全名）、状态词（等待/✔/↷/✘），324 集下计数列不再随标题跳动；进行中的行全框描边+底色脉动。

### 批量下载 UP 主全部视频
在该 UP 主任一视频页点击 **「批量下载该UP主全部视频」**。扩展会按 30 条/页遍历 `x/space/arc/search`，集齐后开始逐集下载。

列表拉取完成后，按钮下方常驻**完整性条**：`完整性：预期Y / 实际N / 缺M / 完整|部分|缓存|冷却 / 缓存<时间>`——Y 取服务端 `page.count` 快照，N 为实际抓到数。状态为部分/缓存时附带**「重抓完整列表」**按钮（直接再跑一次列表腿，冷却期内零请求只提示剩余时间）。

**如何判定提完**：完整性条显示 `缺0 / 完整` + 开始下载行 `共N个视频，开始批量下载…`（无后缀）+ 结束行 `🎉 全部完成：成功N 跳过0 失败0`，三者一致即真提完；若开始行带 `（部分列表…）`/`（缓存列表…）` 后缀，说明列表被风控截断或走的老缓存，点重抓或等冷却后再试。

**二次确认（v3.0.21）**：列表为缓存/部分且有数据时，先弹确认框（预期/实际/缺/缓存时间），点取消则停手不下载（`#batch-status` 留“已取消…可点重抓”提示），点确定才继续——不会在缺 651 个的情况下悄悄只下 30 个。

**面板无显示修复（v3.0.22/v3.0.23）**：自定义元素注册加幂等保护（`customElements.get` 判重 + try/catch）。旧版在 seed 重复注入（扩展重载/页面恢复/多实例同页）时二次 `define` 抛错，入口中断导致无面板、无图标、无下载入口；现已跳过重复注册，后续链路正常渲染。若升级后仍无面板，到扩展管理页点“重新加载”再硬刷新视频页。v3.0.23 另修 Dv 行模板字符串闭合符误写（`"`→`` ` ``，单字符）：该错误 `node --check` 无法检出，但浏览器 module 解析整文件失败 → 无面板；已加 A26 module 语义断言防复发。

**速度档**（`localStorage.bilibili_helper_batch_delay`，默认 3s/集）：快速 1s / 标准 3s / 保守 6s / 最稳 12s / 超稳 18s（被限流时用）。列表页间隔与速度档联动（默认约 4.5–6s，超稳档约 8.5–10s），请求受限恢复后自动再放慢。越慢越不易触发风控。

## 风控与安全设计（R3 语义）

为降低触发 B 站风控（`-799 请求过于频繁` / HTTP 412 / `-352` / `-403`）的概率，扩展内置以下行为约束：

| 约束 | 实现 |
|------|------|
| 分页间隔 | 起步停顿 2–3s；页间隔与速度档联动（快速约 4.5–6s / 标准约 4.5–6s / 保守约 5.5–7s / 最稳约 7–8.5s / 超稳约 8.5–10s）；请求受限后自适应再 +2s/次（上限 +6s） |
| `-799`/网络异常退避 | 分两档：**pn1 双败 fast-fail**（首屏连续 2 次失败只重试 1 次约 12s，随即进 15min 冷却、期间零请求）；**中途分页**有界递增退避最多 4 次（约 20/26/32/38s，已自动放慢）后继续；退避耗尽写 15min 冷却并按已抓页增量缓存返回 |
| 兜底策略 | pn1 失败时优先用上次成功缓存（`partial`+缓存标记）继续；无缓存则进 15min 冷却并提示，不再空转重试。中途失败退避耗尽后按已抓页返回 `partial` 或空。**绝不**退化为单条目批量（已移除 `top/arc` 单条回填） |
| 上限 | 最多遍历 `t>=40` 页 |
| 去重 | `seen` Set 按 `bvid` 去重 |
| 零抛错 | 列表腿不向上抛错，统一走 partial 降级 |
| 批量节奏 | 每集 `delay + jitter`，连续失败 `>=2` 自动延长至 `delay*3` |
| 持久化 | `bilibili_helper_batch_done` 记录已完成 `cid`，支持跳过 |

> **注意**：正常使用节奏下不主动触发风控。若首屏即 `-799`（一点按钮就“请求受限”），说明该号/IP 已被服务端冷却——脚本只会重试 1 次然后进入 15 分钟冷却（期间零请求），请勿反复点击；可等冷却后用缓存继续，或换网络后再试。批量下载仍受 B 站服务端配额影响，请合理控制频率，勿短时间连续大批量。

## 验证（可复跑证据）

仓库内置零网络确定性验证门：

```bash
node --check bilibili-helper-content-script.js   # 语法
node evidence/accept-selfcheck.mjs               # 单命令自验收（推荐：一条命令跑完下面全部门禁 + 版本同步，231 项 SELF-OK）
node evidence/verify-u1-bxd.mjs                  # 147 项 harness（静态 + 重放 + 预算场景 + 完整性 + 多P展开 + UP下载腿仿真 + 批量行UI + 合并MEMFS防泄漏 + 下载停滞续传 + 合并器每集回收 + OOM分开保存 + 跨文件契约）
node evidence/sim-qm.mjs                         # 238 项面板/队列/合并/兼容模式仿真（含单段 durl「单独下载」点击路径）
node evidence/sim-durl-panel-batch.mjs           # 24 项 durl 链路（面板 + 批量 + 跨腿记账，对照组钉死 v3.0.299）
node evidence/sim-playurl-chain.mjs              # 12 项真机 playurl 端到端（d0→U→s0→T 与 l0/L，对照组 v3.0.299 必「出错了」）
node evidence/acceptance.mjs                     # 16 项验收门（R1/R2/R3）
```

其余离线门：`sim-o0-resume.mjs`（32 项续传/落盘）、`sim-up-batch.mjs`（17 项 UP 批量）、`sim-merge-fallback.mjs`（9 项）、`sim-ffmpeg-recycle.mjs`（10 项）、`mod-parse-check.mjs`（需 `--experimental-vm-modules`）。

`evidence/` 目录保留了真实抓包与全量扫描的轻量证据（view/pagelist/playurl/byte 各 1158/1158，risk=0），v3.0.37 的合集多P取证（`season-multip-state.json` + `live-bx-expand.json`），以及 v3.0.300 的 durl 现场（`bv142-view.json` / `bv142-playurl.json` / `user-report-bv142.txt`）。UP 主列表完整性语义（`expected`/`partial`/`cached`/`cool`+`bx8` 常驻条）见 `docs/batch-download.md` 与 `docs/KNOWLEDGE.md` S10。详见 `docs/verification.md`。

## 仓库卫生

- 安装包只放在 [GitHub Releases](https://github.com/Smith-106/bilibili-helper/releases)。工作区里的 `bilibili-helper-*.zip` 是打包残留，不入库，发版后可以删。
- `.workflow/` 里只保留知识库条目（`.workflow/knowhow/`）和知识图谱（`.workflow/kg/maestro.db`）。向量索引、会话、恢复记录、搜索缓存、`tmp/` 都是本机缓存，已在 `.gitignore` 里；`.local/` 与 `release/` 同样不入库。
- 知识图谱每次发版后同步（新 knowhow 条目入库 + `VACUUM` 回收空页），仓库里的 `maestro.db` 是可直接查询的成品索引，不必本地重建。
- `ffmpeg-core.wasm` 约 30MB，给手动打开 wasm 合并用。默认下载不进 ffmpeg，所以发布的安装包不带这个文件。

## 目录结构

```
├── manifest.json                        # MV3 清单
├── bilibili-helper-content-script.js    # 主内容脚本（解析/下载/批量逻辑）
├── bilibili-helper-content-script-seed.js # 注入引导
├── ffmpeg-*.js / .wasm                  # ffmpeg wasm 音视频合并
├── popup.html / icon.png                # 弹窗与图标
├── evidence/                            # 可复跑验证证据 + harness
└── docs/                                # 文档站（GitHub Pages / 静态）
```

## 文档 / Wiki

- **文档站（即项目 Wiki）**：<https://smith-106.github.io/bilibili-helper/> —— 托管 `docs/` 全部页面。
- Wiki 索引：[docs/WIKI.md](./docs/WIKI.md)；知识库/决策记录（kg）：[docs/KNOWLEDGE.md](./docs/KNOWLEDGE.md)。

> GitHub 独立 `.wiki.git` 需网页端手动建首页才生成（无 API 接口），故本项目以「文档站即 Wiki」：Wiki 内容在 `docs/` 随版本控制，等价且可评审。

## 变更日志

见 [`CHANGELOG.md`](./CHANGELOG.md)。

## 许可与免责声明

仅供学习与技术研究。请遵守 B 站服务条款与相关版权法规，勿用于侵犯版权的用途。下载内容仅限个人合法使用。
