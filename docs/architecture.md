# 架构与文件说明

`v4.0.0` 已全面落地 **MV3 Isolated-World-First 零信任隔离 + 词法/AST 确定性构建 + TypeScript `checkJs` 零报错 + `>4 GiB co64` 流式无损封装 + 版本化存储迁移 + 跨浏览器（Chrome / Edge / Firefox）与 SLSA Level 2 可信供应链** 工程体系：全部业务源码维护在 `src/`，零第三方运行时依赖，由 `scripts/build.mjs` 确定性打包。

## 仓库目录结构

```
manifest.json                          # MV3 清单（4.0.0，HTTPS-only + use_dynamic_url WAR + 4 档图标 + 加固 CSP）
package.json                           # 工程脚本与单一版本真源 __APP_VERSION__（零运行时第三方依赖）
tsconfig.json                          # allowJs + checkJs 静态类型检查配置
src/                                   # 模块化 ES Module 源码
  shared/                              # 常量、版本号真源、多维脱敏/工具、文件名模板、存储配额 LRU/IDB、事件环/脱敏诊断、webext-compat
  state/                               # 运行态 Store、批量状态机、偏好配置
  persistence/                         # 四桶账本、历史 V2（IDB 卸载）、队列检查点、免合并/断点/OPFS 租约、跨标签锁、Schema 迁移器（v0->v4）
  api/                                 # playurl（412/HTML 防护）、页面状态、分P、UP 归档、收藏夹/稍后再看/课堂适配、弹幕/字幕/NFO/CLI
  media/                               # 纯 JS MP4/fMP4 Muxer（tfhd 0x000001 + ilst）、>4 GiB 流式 co64 Muxer、内存/磁盘配额守卫、Blob 注册表
  download/                            # 流式下载器（ETag/If-Range + OOM 回退）、落盘器、单集（Tier-1/Tier-2）/合集/批量引擎
  bridge/                              # Isolated World ↔ MAIN 一次性 MessagePort ↔ Popup 跨浏览器通信桥
  ui/                                  # 声明式零 innerHTML DOM-Builder、WCAG 2.1 AA 样式、Closed Shadow DOM 面板、事件驱动六路由观察器
  entries/                             # Isolated World 主入口、<=3.5KB 只读 MAIN 适配层、pagehide 生命周期清理
  popup/                               # MV3 Popup 远程控制中心源码（支持 Chrome / Edge / Firefox）
scripts/
  build.mjs                            # 零依赖词法/AST 打包器 + 3 色 DFS 环检测 + 跨模块符号校验 + V3 Source Map + 单一版本真源
  hygiene-check.mjs                    # G1 门禁：语法、Spec S4/S5、零 innerHTML、Closed Shadow DOM、MAIN <= 3.5 KB、零 Cookie、版本与 Source Map
  package.mjs                          # G6 门禁：Chrome/Edge/Firefox 三端确定性 ZIP 打包 + 词法死导出裁剪（<= 330 KB）+ SHA-256
  soak-1000.mjs                        # G5 门禁：1,000 集长稳浸泡与 4.5 GiB 流式 co64 合流验证
  generate-sbom.mjs                    # G6 门禁：确定性 CycloneDX 1.5 SBOM 生成器（dist/sbom.cdx.json）
tests/                                 # 单元测试、脱敏 Fuzz、Spec S1–S11 契约、P2 集成与 Playwright Chromium MV3 E2E + axe-core
evidence/                              # 离线确定性回归仿真与 R1/R2/R3 验收门
docs/                                  # 文档站 / Wiki / 路线图 / RELEASE-RUNBOOK.md 发布与回滚手册
.github/workflows/                     # ci.yml / nightly.yml / canary.yml / release.yml（SLSA Level 2）
bilibili-helper-content-script.js      # 构建产物：Isolated World 主内容脚本（+ .js.map）
bilibili-helper-page-adapter.js        # 构建产物：<= 3.5 KB 只读 MAIN 适配层（+ .js.map）
popup.html / popup.css / popup.js      # 构建产物：MV3 Popup 控制中心（+ .js.map）
icons/icon-{16,32,48,128}.png          # 四档原生 Lanczos 采样分辨率图标
```

## 核心分层与职责

| 层级 | 模块 | 职责 |
|------|------|------|
| `shared/` | `constants` / `version` / `utils` / `filename` / `storage` / `logger` / `webext-compat` | 统一常量与单一版本真源、多维 `redactText()`/`redactUrl()` 脱敏与 XSS 安全工具、UTF-8 200B 安全命名模板、配额 LRU/IDB 溢出降级、200 条结构化事件环与序列化前字段级脱敏 `exportDiagnosticBundle()`、Chrome/Edge/Firefox `browser.*`/`chrome.*` 统一兼容层 |
| `persistence/` | `batch-ledger` / `history-store` / `queue-checkpoint` / `nomerge-store` / `partial-store` / `opfs-temp` / `tab-lock` / `storage-migration` | 四桶已下载账本（合集 / UP / 多P / 番剧）；历史 V2（IDB 离线卸载 + `<= 20 KB` LS 镜像）；跨刷新队列检查点；零持久化 Cookie 免合并记忆与一次性历史 Cookie 清扫；按 `bvid\|cid` 隔离 Range 断点表；OPFS 引用计数租约与孤儿清扫；跨标签页 Web Locks + 心跳锁；整数版本 Schema 迁移（`v0 -> v4`）与备份原子回滚 |
| `api/` | `playurl` / `page-data` / `pagelist` / `up-archive` / `route-adapters` / `media-extras` | `x/player/playurl`（含 412/HTML 防护）流归一；普通/番剧状态解析；分P pagelist 查询；UP 主 `x/space/arc/search`（严格保留 S1–S10 节奏、退避、冷却、LRU-8 缓存）；收藏夹/稍后再看/B 站课堂按需路由适配器；弹幕 XML→ASS、CC 字幕 SRT/VTT/TXT、Kodi/Plex `.nfo` 伴生包与 Bash/PowerShell CLI（`yt-dlp`/`aria2c`/`ffmpeg`）安全生成 |
| `media/` | `mp4-muxer` / `streaming-muxer` / `memory-guard` / `ffmpeg-client` / `blob-registry` | Tier-1 纯 JS 无损 MP4/fMP4 Muxer（`stco`/`co64`、`tfhd 0x000001` 精确重写、`edts/elst` 保留、`udta/meta/ilst` 元数据写入）；Tier-2 `>4 GiB` 流式 `co64` + 16 字节 `mdat` `largesize` 直写 FSA 封装；堆内存与 `navigator.storage.estimate()` 磁盘配额守卫；Blob 引用计数与 `onRevoke` 联动释放 |
| `download/` | `stream-fetcher` / `file-saver` / `single-runner` / `collection` / `batch-runner` | 20s 停滞检测 + Range `206`（`ETag`/`If-Range`/`Content-Range` 一致性校验）+ 403/410 CDN URL 热刷新 + OOM 自动降级；目录直写/OPFS 中转/Blob 非破坏性落盘；单集 Tier-1/Tier-2 调度；合集多P递归展开（S11）与番剧剧集展开；批量状态机（队列选择器、暂停/继续/取消、EWMA 速度/ETA、失败分类重试、批量纯音频与伴生包） |
| `ui/` & `bridge/` | `dom` / `styles.css` / `templates` / `panel` / `observer` / `page-bridge` | 零 `innerHTML` 声明式 DOM-Builder（`h()` + keyed `patchChildren()`）、WCAG 2.1 AA 对比度与键盘无障碍、Closed Shadow DOM 面板、事件驱动六大路由与网页全屏隐藏、一次性 `MessageChannel/MessagePort` 只读信道与 Popup 双向远程控制 |

## 数据流与零信任隔离边界

```
B 站页面 MAIN 世界 (<= 3.5 KB 只读 page-state-adapter.js)
  │  一次性 MessageChannel/MessagePort (bh-port-init-v1，仅传只读状态/路由/XHR playurl 观察)
  ▼
MV3 Isolated World (bilibili-helper-content-script.js — 97%+ 业务逻辑)
  ├─> boot(): Schema 迁移 (v0->v4) -> 清扫历史 Cookie -> OPFS 孤儿清扫 -> IDB 历史水合
  ├─> observer (六大路由) + api (playurl / up-archive / route-adapters)
  ├─> Closed Shadow DOM Panel (零 innerHTML, WCAG 2.1 AA, 一键导出脱敏诊断包)
  ├─> single-runner / batch-runner -> stream-fetcher -> Tier-1 mp4-muxer / Tier-2 >4GiB streaming-muxer -> file-saver (FSA / OPFS / Blob)
  └─> chrome.storage.local / browser.storage.local & runtime.onMessage <-> MV3 Popup 远程控制中心
```

## 存储键说明

- `bilibili_helper_schema_ver` / `bilibili_helper_migration_backup` — 存储 Schema 版本号（当前 `4`）与迁移前自动回滚快照
- `bilibili_helper_batch_done` — 四桶已下载账本（合集 `season_id` / UP `up<mid>` / 多P `mp-<bvid>` / 番剧 `bg-<seasonId>`）
- `bilibili_helper_uplist_<mid>[_kw<词>]` — UP 主分页增量缓存（LRU 最多保留 8 份，`_cool_` 冷却键独立不参与淘汰）
- `bilibili_helper_uplist_cool_<mid>[_kw<词>]` — 15 分钟风控冷却标记
- `bilibili_helper_history_v2` — 下载历史 V2 记录（IndexedDB 主存储上限 5000 条 + `localStorage` 镜像 `<= 20 KB`，支持 JSON 导入导出）
- `bh_prefs_v31`（`storage.local`）与 `bilibili_helper_*`（`localStorage`）— 9/9 全部面板偏好（主题、下载模式、合并模式、命名模板、清晰度、编码、音轨、速度档、伴生包开关等）
- `bilibili_helper_partial` — Range 断点续传表（按 `bvid|cid` + 文件名隔离）
- `bilibili_helper_nomerge` — 免合并回退记忆（`localStorage` + `sessionStorage` + IndexedDB，零持久化 Cookie）
- `bilibili_helper_tab_lock` — 跨标签页互斥锁心跳键（配合 `navigator.locks`）

[← 返回文档首页](./index.md)
