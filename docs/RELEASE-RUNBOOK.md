# 发布与回滚运维手册（Release & Rollback Runbook）

本手册规范 `bilibili哔哩哔哩下载助手`（Manifest V3）在 Chrome Web Store（CWS）、Microsoft Edge Add-ons 与 Firefox AMO 三端的可信发版门禁、分阶段灰度放量、30 天错误预算治理与 `< 15 分钟` 应急回滚 SOP。

---

## 1. 六项强制发布门禁（Gate G1–G6）

任何面向外部用户的版本（含热修复版本）在打 `v*` Release Tag 前，**全部 6 道门禁必须 100% 绿灯**，严禁跳过或降级通过：

| 门禁 | 检验命令 | 强制通过标准 |
| :--- | :--- | :--- |
| **G1 · 静态安全与零信任卫生** | `npm run build && npm run typecheck && npm run check` | `exit 0`；`tsc --noEmit` 0 错误；全仓 0 `innerHTML`/`outerHTML`/`insertAdjacentHTML` 汇点；0 硬编码版本号；0 禁用字面量（`wbi`/`mixin`/`-403`/`-401`/`x/space/top/arc`）；MAIN 适配层 `<= 3584 B`；`mode: 'closed'` Shadow DOM；WAR `use_dynamic_url: true`；0 持久化 Cookie 写入。 |
| **G2 · 单元测试、覆盖率与脱敏 Fuzz** | `npm run test:coverage` | `fail = 0`；全局行覆盖率 `>= 85%`、分支覆盖率 `>= 80%`；原零覆盖核心模块全清零；1000+ 组凭证/内嵌 URL 脱敏 Fuzz 泄漏率 = `0%`。 |
| **G3 · R3 风控契约与离线真机证据** | `npm run test:evidence && node --test tests/r3-spec-contract.test.mjs` | `ALL-ACCEPTANCE-PASS`（16/16）、`ALL SIM CHECKS PASS`（12/12）、`ALL DURL CHECKS PASS`（10/10）、Spec S1–S11 全项回归绿灯。 |
| **G4 · 真实浏览器 MV3 E2E 与无障碍** | `npm run test:e2e` | 真实 Chromium 加载 MV3 扩展，6 类页面入口 + `MessagePort` 隔离渗透 + 焦点/滚动/`Esc`/Popup/刷新检查点恢复全通，`axe-core` Critical/Serious 违规 = `0`。 |
| **G5 · 千集长稳浸泡与 4.5 GB `co64`** | `npm run test:soak` | 1,000 集连续浸泡：0 泄漏 Blob URL、0 孤儿 OPFS 文件、日志环受限于 `LOG_RING_MAX`、堆增长 `<= 15%`；4.5 GB 流式 `co64` 合流输出合法 MP4 且峰值 JS 堆增量 `<= 256 MB`。 |
| **G6 · 三端确定性打包、审查与供应链** | `node scripts/package.mjs --target=all && npm run lint:addons && npm run sbom` | Chrome / Edge / Firefox 三包双次构建 SHA-256 逐字节一致；0 B 死 Emscripten JS；单包未压缩体积 `<= 330 KB`；`web-ext lint` 0 Error；生成合法 CycloneDX 1.5 SBOM（`runtime-dependencies=0`）并由 `release.yml` 签发 SLSA Level 2 Attestation。 |

### 发布前本地快速核验与产物验真

```bash
# 1. 本地预演完整发版门禁
npm run build && npm run typecheck && npm run check && npm run test:coverage && npm run test:evidence && npm run test:e2e && npm run test:soak
node scripts/package.mjs --target=all && npm run lint:addons && npm run sbom

# 2. 校验发布标签与版本号单一真源（package.json / manifest.json / README.md / CHANGELOG.md）一致后推送标签
git tag -a vX.Y.Z -m "release: vX.Y.Z"
git push origin vX.Y.Z

# 3. GitHub Release 生成后验证 SLSA Level 2 溯源证明与 SHA-256
sha256sum -c dist/bilibili-helper-X.Y.Z-chrome.zip.sha256
gh attestation verify dist/bilibili-helper-X.Y.Z-chrome.zip --owner <repo-owner>
```

---

## 2. 四阶段灰度放量策略（Canary → 10% → 50% → 100%）

所有版本在 GitHub Release（SLSA 签名包）产出后，按 4 阶段递进推向 Chrome Web Store、Edge Add-ons 与 Firefox AMO，任一阶段触发止损线即冻结扩量并执行回滚：

| 阶段 | 放量比例与受众 | 观察窗口 | 三端商店操作方式 | 晋级准出条件 |
| :--- | :--- | :---: | :--- | :--- |
| **阶段 0 · Canary 内部验证** | `0%`（仅维护者与核心测试者） | `24 小时` | 各自通过未打包/签名 `.zip` 侧载（Firefox 使用 AMO Unlisted 签名包或临时加载）；验证 6 类真实 B 站入口、大文件合流、存储从上一版本无缝升级与降级备份。 | 0 P0/P1 故障；0 脱敏泄漏；升级/降级存储迁移校验 100% 通过。 |
| **阶段 1 · 10% 首批灰度** | `10%` 生产用户 | `24–48 小时` | **Chrome Web Store**：在 Developer Dashboard 开启 Partial Rollout 设为 `10%`；**Edge Add-ons**：开启分阶段发布 `10%`；**Firefox AMO**：提交新版本进入 Beta/首批通道或延迟与 50% 同步。 | 解析成功率 `>= 99.5%`；合流成功率 `>= 99.0%`；主动风控误触发 `0` 例；无集中崩溃/安装报错反馈。 |
| **阶段 2 · 50% 扩大灰度** | `50%` 生产用户 | `48 小时` | **CWS** 提量至 `50%`；**Edge Add-ons** 提量至 `50%`；**Firefox AMO** 正式提交 Listed 审核与发布（AMO 审核通过后开始承接 Firefox 用户）。 | 连续 2 次 Nightly G5 Soak 全绿；30 天错误预算剩余 `>= 50%`；无新增高优 Issue。 |
| **阶段 3 · 100% 全量发布** | `100%` 全量用户 | 持续观测 `7 天` | **CWS / Edge** 推至 `100%`；**Firefox AMO** 确认 Listed 生效；在 GitHub Release 取消 pre-release 标记并同步更新文档站。 | 全部 SLO 稳态达标，完成发布收口。 |

---

## 3. 30 天错误预算（Error Budget）与核心 SLO

遵循「零遥测」隐私红线，所有 SLO 指标均由 **CI 离线真机回归 + Nightly 浸泡 + 6h Canary 协议哨兵 + 用户主动提交的脱敏诊断包 `bh-diagnostic.json` / Issue 统计** 综合度量：

| 指标维度 | 核心 SLO 目标 | 30 天错误预算 | 预算耗尽 / 熔断动作 |
| :--- | :---: | :---: | :--- |
| **R3 零主动风控率** | `100%`（`0` 主动触发 `-352` / `412`） | **`0`（硬红线，零预算）** | 立即冻结全部功能发版，进入 P0 应急止血与回滚。 |
| **日志/诊断包凭证脱敏率** | `100%`（`0` 凭证/内嵌 URL 泄漏） | **`0`（硬红线，零预算）** | 立即撤回商店版本并发布安全热修。 |
| **媒体解析成功率**（6 类入口） | `>= 99.5%` | `0.5%`（约 3.6 小时等效窗口） | 消耗 `> 50%` 暂停新特性合入；消耗 `100%` 冻结发版，优先修复协议适配。 |
| **无损封装 / 合流成功率**（含 `>4GB co64`） | `>= 99.0%` | `1.0%` | 消耗 `> 75%` 触发单集/批量自动回退至流式分轨策略评估，冻结媒体层重构。 |
| **扩展零未捕获崩溃率**（页面/Popup 崩溃） | `>= 99.9%`（崩溃率 `<= 0.1%`） | `0.1%` | 单版本崩溃报告超过基线 2 倍立即中止灰度并执行回滚。 |
| **Nightly G5 Soak 稳定性** | 连续通过率 `>= 95%` | 最多允许 1 次偶发抖动 | **连续 2 次 Nightly Soak 失败自动冻结发版窗口**，直至根因关闭。 |
| **协议漂移 MTTD（平均发现时间）** | `<= 6 小时` | 由 `.github/workflows/canary.yml` 保障 | 哨兵发出 `schema-drift` 告警后 24 小时内完成确认与兼容补丁评估。 |

---

## 4. `< 15 分钟` 快速回滚 SOP

当生产环境出现以下任一触发条件时，值班维护者必须立即启动回滚，目标 **MTTR `< 15 分钟`**：
- 触发硬红线：任意确认的 R3 主动风控爆发、敏感凭证/Cookie 脱敏泄漏、MV3 隔离边界击穿；
- 核心可用性跌穿：主流投稿/番剧解析大面积失效、合流产出损坏视频、或扩展导致 B 站页面白屏/卡死；
- 升级迁移异常：旧版本配置、历史记录 V2 或批量已下账本发生不可逆丢失。

### 4.1 分秒级回滚执行时间线（T+0 → T+15 min）

| 时间窗 | 执行动作 | 操作细节与核验点 |
| :--- | :--- | :--- |
| **T+0 – T+2 min**<br>确认与冻结 | **确认故障等级并停止扩量** | ① 立即暂停 CWS 与 Edge Add-ons 的 Partial Rollout；② 标记当前 GitHub Release 为 `Pre-release` 并在顶部添加醒目回退警示；③ 若为协议突发变更，保留用户提供的脱敏 `bh-diagnostic.json` 与 Canary 报告。 |
| **T+2 – T+5 min**<br>紧急止血开关 | **评估客户端可控降级路径** | 扩展严格零远端控制面，无远程下发代码，但可通过 Release Notice / 置顶 Issue 引导受影响用户立即启用内置安全降级选项（如切换「不合并直接分轨下载」、关闭「批量伴生包」、调高批量间隔或点击「停止并导出诊断包」），防止二次风控或数据损坏。 |
| **T+5 – T+10 min**<br>商店包快速回滚 | **三端商店回退至上一个已验证稳定版** | **Chrome Web Store**：使用 Dashboard 内置 **Rollback**（若仍在受支持窗口）直接一键回滚至上一稳定版本，或基于上一稳定 Tag（如 `vX.Y.(Z-1)`）提升修订号至 `vX.Y.(Z+1)` 打包上传走快速重审。<br>**Microsoft Edge Add-ons**：暂停当前版本分发并提交上一稳定源码编译的递增修订号包。<br>**Firefox AMO**：在 Developer Hub 将问题版本设为 **Disabled / Unlisted**，或将上一稳定版本打包为递增修订号重新提交（AMO 保持自动签名快速通道）。 |
| **T+10 – T+13 min**<br>版本兼容与存储自动回滚验证 | **验证本地存储降级无损** | 在干净测试 Profile 中安装回滚包，导入故障版本导出的 `chrome.storage.local` / `localStorage` 与 `IndexedDB` 快照，逐项确认：<br>① 版本化存储迁移器在升级前保留的自动备份键（`bilibili_helper_migration_backup`）完整可读；<br>② 偏好设置（`bh_prefs_*`）、History V2（`bilibili_helper_history_v2`）与批量已完成账本（`bilibili_helper_batch_done`）零损坏、零重复下载；<br>③ 队列检查点与 OPFS 临时文件无孤儿残留（`sweepStaleOpfsFiles` 自动清扫）。 |
| **T+13 – T+15 min**<br>对外通告与验真 | **发布回滚完成通告** | 更新 GitHub Release / 置顶 Issue 附上回滚包 SHA-256 与 `gh attestation verify` 校验命令，通知受影响用户通过浏览器扩展页「立即更新」拉取安全版本，记录总耗时确认 `< 15 分钟`。 |

### 4.2 事后无责复盘模板（Postmortem Template）

每次 P0/P1 回滚或错误预算触发后 **48 小时内** 须在 Issue 或文档中完成复盘归档：

```markdown
## 事件复盘：<YYYY-MM-DD> <简短标题>

- **影响版本与平台**：vX.Y.Z（Chrome / Edge / Firefox）
- **严重等级**：P0 / P1
- **时间线**：
  - `HH:MM` 异常首次发生 / Canary 或用户上报（MTTD = X min）
  - `HH:MM` 确认分级并中止灰度
  - `HH:MM` 完成三端商店回滚与存储兼容性验证（MTTR = X min，目标 < 15 min）
- **根因分析（5 Whys）**：
  1. 触发直接原因：...
  2. 为何 G1–G6 门禁未拦截：...
  3. 30 天错误预算消耗影响：...
- **永久性改进项（Action Items）**：
  - [ ] 新增最小复现单元测试 / Fuzz / Playwright E2E 用例（责任人 / 截止日）
  - [ ] 补齐 `hygiene-check.mjs` 或 G1–G6 门禁断言（责任人 / 截止日）
  - [ ] 校验存储迁移前向/后向兼容用例（责任人 / 截止日）
```

---

[← 返回文档首页](./index.md)
