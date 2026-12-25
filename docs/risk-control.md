# 风控与安全语义（R3）

目标：**正常 pacing 下不主动触发 B 站风控，并保证浏览器扩展的最小权限与数据安全**。下表约束由 `scripts/hygiene-check.mjs` 与 `evidence/acceptance.mjs` 自动化门禁持续校验。

## 风控节奏与接口约束

| 约束 | 值 / 机制 |
|------|-----------|
| 列表分页间隔 | 起步 2–3s；页间隔档位联动 4.5–10s（默认约 4.5–6s，超稳档约 8.5–10s）+ 受限后自适应 +2s/次（上限 +6s） |
| `-799`/网络异常退避 | pn1 双败 fast-fail（只重试 1 次约 12s）+ 15min 冷却记忆（期间零请求）；中途分页递增退避最多 4 次（约 20/26/32/38s），耗尽写冷却并返增量缓存 |
| 分页上限与去重 | 最多 `t >= 40` 页；`seen` Set 按 `bvid` 去重；列表腿零 throw 统一 partial 降级 |
| 禁用策略 | `-352` 零重试直接降级；静态清零 `wbi` / `mixin` / `-403` / `-401` / `访问权限不足`；绝不回退 `x/space/top/arc` 单条目兜底 |
| 批量与并发控制 | 每集 `delay + jitter`，连续失败 `>=2` 拉长至 `delay*3`；跨标签页 Web Locks + `localStorage` 心跳互斥锁避免多页同时发起批量请求 |
| 缓存与冷却持久化 | `bilibili_helper_batch_done`（跨桶账本）；`bilibili_helper_uplist_<mid>`（LRU 最多 8 份增量缓存）；`bilibili_helper_uplist_cool_<mid>`（15min 冷却标记） |

## 扩展安全与隐私加固（v3.1.0）

| 防线 | 实现 |
|------|------|
| **零持久化 Cookie 写入** | 全面移除免合并/断点/重试持久化 Cookie 写入（不再污染发往 `bilibili.com` 的 HTTP `Cookie` 请求头），仅启动时一次性 `max-age=0` 清扫旧版残留 |
| **最小权限 Manifest V3** | 全部 `content_scripts` 与 `web_accessible_resources` 仅限 `https://`；WAR 显式白名单无通配符；CSP 禁用 `wasm-unsafe-eval` 与 `object-src`；移除 `update_url` / `key` / `offline_enabled`；仅申请 `storage`、`activeTab` |
| **零远程脚本与外链依赖** | 彻底移除 `unpkg.com`、`csser.top`、`docs.qq.com` 远程回退与公告 iframe；所有 `target="_blank"` 外链强制 `rel="noopener noreferrer"` |
| **跨上下文通信安全** | `bh-bridge-v1` 仅接受 `ev.source === window && ev.origin === location.origin` 消息；禁止 `postMessage(..., "*")`；废除跨设备扩散的 `chrome.storage.sync` |
| **防 XSS 与命令注入** | 历史记录导入/渲染严格限制 `https://(www.)?bilibili.com/` 协议与合法 `bvid`；全量状态字典使用 `Object.create(null)` + `Object.hasOwn()` 防原型污染；CLI 导出对 Bash / PowerShell 分别严格转义并防 `-` 前缀参数注入 |

## 沙盒 vs 真机

沙盒匿名出口曾观测到 `-799×1`、`HTML_412×2`、`TRANSIENT×3`（均为出口配额/抖动，单发退避即恢复）。这些属环境观测，**非**方案主动触发；真机正常 pacing 下不出现。

[← 返回文档首页](./index.md)
