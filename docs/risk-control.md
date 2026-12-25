# 风控与安全语义（R3 & MV3 零信任隔离）

目标：**正常 pacing 下零主动触发 B 站风控，并以 MV3 Isolated-World-First 零信任边界保障最小权限、零注入汇点与零凭据泄露**。以下约束均由 `scripts/hygiene-check.mjs`、`tests/r3-spec-contract.test.mjs`、`tests/redaction-fuzz.test.mjs`、`tests/e2e/mv3-extension.e2e.mjs` 与 `evidence/acceptance.mjs` 自动化门禁持续强制校验。

## 风控节奏与接口约束（Spec S1–S11）

| 约束 | 值 / 机制 |
|------|-----------|
| 列表分页间隔 | 起步 2–3s；页间隔档位联动 4.5–10s（默认约 4.5–6s，超稳档约 8.5–10s）+ 受限后自适应 +2s/次（上限 +6s） |
| `-799` / 412 / 网络异常退避 | pn1 双败 fast-fail（只重试 1 次约 12s）+ 15min 冷却记忆（期间零请求）；中途分页递增退避最多 4 次（约 20/26/32/38s），耗尽写冷却并返增量缓存；HTTP 412 与 HTML 风控页统一结构化拦截（绝不抛 `SyntaxError`） |
| 分页上限与完整性自证 | 最多 `t >= 40` 页（命中上限且 `declaredTotal > out.length` 必置 `partial = true`）；`seen` Set 按 `bvid` 去重；列表腿零 throw 统一降级；常驻 `#up-integrity` 条（S10）+ 缓存/部分二次确认 |
| 禁用策略 | `-352` 零重试直接降级；静态清零 `wbi` / `mixin` / `-403` / `-401` / `访问权限不足`；绝不回退 `x/space/top/arc` 单条目兜底 |
| 批量与并发控制 | 严格单流串行（`maxInflight === 1`）；每集 `delay + jitter`（失败 1–2 次不跳过休眠）；连续失败 `>= 2` 拉长至 `delay * 3`（`riskState = 'slowdown'`），`>= 3` 触发 5 分钟可取消冷却（隔离单集 `INVALID_RESPONSE`/`VIP_ONLY`）；跨标签页 Web Locks + `localStorage` 心跳锁覆盖 UP 拉表与下载全周期 |
| 缓存与冷却持久化 | `bilibili_helper_batch_done`（四桶账本）；`bilibili_helper_uplist_<mid>`（LRU 最多 8 份增量缓存）；`bilibili_helper_uplist_cool_<mid>`（15min 冷却标记） |

## 扩展安全与隐私加固（v4.0.0 MV3 零信任隔离）

| 防线 | 实现 |
|------|------|
| **Isolated-World-First 零信任隔离** | 97%+ 业务代码（UI、状态、网络、纯 JS Muxer、批量引擎）直接运行在 MV3 Isolated World；MAIN 世界仅保留 `<= 3.5 KB` 只读 `bilibili-helper-page-adapter.js`，经一次性 `MessageChannel/MessagePort`（`bh-port-init-v1`，严格校验 `ev.source === window && ev.origin === location.origin`）传递只读状态、路由事件与 XHR `/playurl` 观察；彻底废除 DOM `data-internals` nonce 与 `window.postMessage` 业务通信面 |
| **Closed Shadow DOM 与零 `innerHTML`** | 面板升级为 `attachShadow({ mode: 'closed' })`（页面脚本无法读取面板 DOM、`blob:` 链接或历史记录）；全仓源码与产物采用零依赖声明式 DOM-Builder（`src/ui/dom.js`），**0 处 `innerHTML` / `outerHTML` / `insertAdjacentHTML`**，同时满足 Firefox AMO 严审与防 DOM XSS |
| **多维凭据脱敏与零遥测诊断** | `redactUrl()` + `redactText()` 全文覆盖 URL query/hash/userinfo、HTTP Header、JSON 与 KV 中的 `SESSDATA`/`bili_jct`/`DedeUserID`/`buvid3`/`cookie`/`authorization`/`sig` 等键；`exportDiagnosticBundle()` 在序列化前执行字段级脱敏，经 1,200+ Fuzz 与 840+ 集成向量门禁保证 **0 泄漏**；严格零远端遥测上报 |
| **零持久化 Cookie 写入** | 全面移除免合并/断点/重试持久化 Cookie 写入（不再污染发往 `bilibili.com` 的 HTTP `Cookie` 请求头），仅启动时一次性 `max-age=0` 清扫旧版残留，由 `hygiene-check.mjs` 永久锁定 |
| **最小权限 Manifest V3 与跨浏览器合规** | 全部 `content_scripts` 与 `web_accessible_resources` 仅限 `https://`；WAR 启用 `use_dynamic_url: true` 与显式文件白名单；CSP 禁用 `wasm-unsafe-eval` 与 `object-src`；移除 `update_url`/`key`/`offline_enabled` 与 `chrome.storage.sync`；仅申请 `storage`、`activeTab`；Firefox 清单声明 `data_collection_permissions: { required: ["none"] }` 并通过 `web-ext lint` 0 Error / 0 Warning |
| **零远程脚本与供应链可信** | 彻底移除 `unpkg.com`、`csser.top`、`docs.qq.com` 等远程回退与外链；`target="_blank"` 外链强制 `rel="noopener noreferrer"`；扩展运行时 **0 第三方依赖**，发布包随附确定性 CycloneDX 1.5 SBOM 与 GitHub SLSA Level 2 溯源证明 |
| **防 XSS、原型污染与命令注入** | 历史记录导入/渲染严格限制 `https://(www.)?bilibili.com/` 协议与合法 `bvid`；状态字典使用 `Object.create(null)` + `Object.hasOwn()`；CLI 导出（`yt-dlp`/`aria2c`/`curl`/`ffmpeg`）对 Bash / PowerShell 分别严格转义并防 `-` 前缀参数注入；Range `206` 续传校验 `ETag`/`If-Range` 与 `Content-Range` 防止跨 CDN 字节错拼 |

## 沙盒 vs 真机

沙盒匿名出口曾观测到 `-799×1`、`HTML_412×2`、`TRANSIENT×3`（均为出口配额/抖动，单发退避即恢复）。这些属环境观测，**非**方案主动触发；真机正常 pacing 下不出现。

[← 返回文档首页](./index.md)
