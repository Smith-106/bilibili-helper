// MV3 Isolated World 零信任主入口（构建产物：bilibili-helper-content-script.js）
// 97%+ 业务逻辑直接运行在 MV3 Isolated World：直享 chrome.storage.local，零 DOM nonce，Closed Shadow DOM

import { HOST_ID } from '../shared/constants.js';
import { setStorageQuotaWarningHook, sweepLegacyCookies } from '../shared/storage.js';
import { isBilibiliHost } from '../shared/utils.js';
import { log, logEvent } from '../shared/logger.js';
import { batchState } from '../state/batch-store.js';
import { runtime } from '../state/runtime-store.js';
import { sweepStaleOpfsFiles } from '../persistence/opfs-temp.js';
import { hydrateHistoryFromIdb } from '../persistence/history-store.js';
import { runStorageMigrations } from '../persistence/storage-migration.js';
import { initPageBridge } from '../bridge/page-bridge.js';
import { cancelActiveBatch, togglePauseBatch } from '../download/batch-runner.js';
import {
  applyThemeToHost,
  refreshPendingCheckpoint,
  renderAllTabs,
  syncPanelVisibility,
  togglePanelVisibility,
} from '../ui/panel.js';
import { startPageObserver } from '../ui/observer.js';
import { handlePageHide } from './lifecycle.js';

export { handlePageHide };

const FULLSCREEN_STYLE_ID = 'bilibili-helper-fullscreen-css';

/** 注入原生全屏与 B 站网页全屏自动隐藏面板样式 */
export function injectFullscreenStyle(doc = globalThis.document) {
  if (!doc || doc.getElementById(FULLSCREEN_STYLE_ID)) return false;
  const style = doc.createElement('style');
  style.id = FULLSCREEN_STYLE_ID;
  style.textContent = [
    `:fullscreen #${HOST_ID},`,
    `:-webkit-full-screen #${HOST_ID},`,
    `html:has(:fullscreen) #${HOST_ID},`,
    `body:has(.bpx-state-webscreen) #${HOST_ID},`,
    `body:has(.mode-webscreen) #${HOST_ID},`,
    `body:has([data-screen="web"]) #${HOST_ID},`,
    `.bpx-state-webscreen #${HOST_ID},`,
    `.mode-webscreen #${HOST_ID},`,
    `[data-screen="web"] #${HOST_ID},`,
    `body.player-mode-webfullscreen #${HOST_ID} { display: none !important; }`,
  ].join('\n');
  (doc.head || doc.documentElement)?.appendChild(style);
  return true;
}

/** 规范化 /s/video/ 短链重定向至标准 /video/ */
export function maybeRedirectShortVideoPath(loc = globalThis.location) {
  try {
    if (loc && typeof loc.pathname === 'string' && loc.pathname.startsWith('/s/video/')) {
      const target = String(loc.href || '').replace('/s/video/', '/video/');
      if (target && target !== loc.href && typeof loc.replace === 'function') {
        loc.replace(target);
        return true;
      }
    }
  } catch {}
  return false;
}

export function boot() {
  if (!isBilibiliHost()) return false;
  if (maybeRedirectShortVideoPath()) return false;

  const mig = runStorageMigrations();
  if (mig.ok && mig.migrated) {
    log(`已完成本地存储 Schema 升级 (v${mig.from} -> v${mig.to})`);
    logEvent('migration', 'upgraded', { from: mig.from, to: mig.to });
  } else if (!mig.ok && mig.error !== 'storage-unavailable') {
    log(`本地存储迁移异常并已${mig.rolledBack ? '自动回滚' : '中止'}：${mig.error || 'unknown'}`);
    logEvent('migration', 'rollback', { from: mig.from, failedAt: mig.failedAt, rolledBack: mig.rolledBack });
  }

  setStorageQuotaWarningHook(({ key, recovered, evicted, fallback }) => {
    log(
      recovered
        ? `本地存储配额紧张，已自动淘汰 ${evicted} 项缓存并完成保存 (${key})`
        : `本地存储配额已满，已将 ${key} 降级备份至 IndexedDB (${fallback})`
    );
  });

  const swept = sweepLegacyCookies();
  if (swept > 0) {
    log(`已自动清理 ${swept} 条旧版遗留 Cookie，保护账号登录态`);
  }

  sweepStaleOpfsFiles().catch(() => {});
  hydrateHistoryFromIdb().then(() => renderAllTabs()).catch(() => {});

  // 在 document_start 立即建立与 <=3.5KB MAIN 适配层的私有 MessagePort 信道
  initPageBridge({
    onPrefsSync: () => {
      applyThemeToHost();
      syncPanelVisibility();
      renderAllTabs();
    },
    onTogglePanel: () => togglePanelVisibility(),
    onBatchPause: () => {
      const paused = togglePauseBatch();
      renderAllTabs();
      return paused;
    },
    onBatchCancel: () => {
      cancelActiveBatch();
      renderAllTabs();
    },
  });

  window.addEventListener('pagehide', (ev) => handlePageHide(ev, runtime, batchState));
  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted) {
      startPageObserver();
    }
  });

  const mountWhenReady = () => {
    injectFullscreenStyle();
    startPageObserver();
    refreshPendingCheckpoint().catch(() => {});
  };

  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountWhenReady, { once: true });
  } else {
    mountWhenReady();
  }
  return true;
}

if (typeof globalThis.window !== 'undefined' && typeof globalThis.document !== 'undefined') {
  boot();
}
