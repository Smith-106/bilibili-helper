// 多标签页批量下载互斥锁（优先 Web Locks API，降级 localStorage 心跳租约）

import { STORAGE_KEYS } from '../shared/constants.js';
import { getLSJson, removeLS, setLSJson } from '../shared/storage.js';

const LEASE_TTL_MS = 15_000;
const HEARTBEAT_MS = 5_000;
const TAB_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/**
 * 尝试获取全局批量下载锁，防止多个标签页并行批量下载放大频率触发 B 站风控。
 * 返回 { acquired: boolean, release: () => void }
 */
export async function acquireBatchLock() {
  // 1. 优先使用标准 Web Locks API（ifAvailable 非阻塞检测）
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    return new Promise((resolve) => {
      let releaseFn = null;
      const lockPromise = navigator.locks.request(
        'bilibili-helper-batch-lock',
        { mode: 'exclusive', ifAvailable: true },
        (lock) => {
          if (!lock) {
            resolve({ acquired: false, release: () => Promise.resolve() });
            return;
          }
          return new Promise((done) => {
            releaseFn = done;
            resolve({
              acquired: true,
              release: () => {
                if (releaseFn) {
                  const fn = releaseFn;
                  releaseFn = null;
                  fn();
                }
                return lockPromise.catch(() => {});
              },
            });
          });
        }
      );
      lockPromise.catch(() => {
        resolve(acquireLeaseFallback());
      });
    });
  }

  return acquireLeaseFallback();
}

let leaseSeq = 1;

function acquireLeaseFallback() {
  const now = Date.now();
  const holderId = `${TAB_ID}_${leaseSeq++}`;
  const current = getLSJson(STORAGE_KEYS.TAB_LOCK, null);
  if (current && current.holderId && now - Number(current.ts || 0) < LEASE_TTL_MS) {
    return { acquired: false, release: () => {} };
  }

  setLSJson(STORAGE_KEYS.TAB_LOCK, { tabId: TAB_ID, holderId, ts: now });
  const timer = setInterval(() => {
    const cur = getLSJson(STORAGE_KEYS.TAB_LOCK, null);
    if (cur?.holderId === holderId) {
      setLSJson(STORAGE_KEYS.TAB_LOCK, { tabId: TAB_ID, holderId, ts: Date.now() });
    }
  }, HEARTBEAT_MS);
  /** @type {any} */ (timer)?.unref?.();

  return {
    acquired: true,
    release: () => {
      clearInterval(timer);
      const cur = getLSJson(STORAGE_KEYS.TAB_LOCK, null);
      if (cur?.holderId === holderId) removeLS(STORAGE_KEYS.TAB_LOCK);
    },
  };
}
