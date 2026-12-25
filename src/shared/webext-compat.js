// 跨浏览器扩展兼容层（统一归一化 Firefox Promise 型 browser.* 与 Chromium 回调/Promise 型 chrome.*）

function isExtensionNamespace(ns) {
  return Boolean(ns && typeof ns === 'object' && (ns.runtime || ns.storage || ns.tabs));
}

function isBrowserPromiseNamespace(api, g) {
  const root = /** @type {any} */ (g);
  return Boolean(api && root?.browser && api === root.browser && root.browser !== root.chrome);
}

/**
 * 获取当前运行环境的 WebExtension API 命名空间（优先 Firefox browser，其次 Chromium chrome）
 * @param {any} [g]
 * @returns {any | null}
 */
export function getExtensionApi(g = globalThis) {
  const root = /** @type {any} */ (g);
  if (!root || typeof root !== 'object') return null;
  if (isExtensionNamespace(root.browser)) return root.browser;
  if (isExtensionNamespace(root.chrome)) return root.chrome;
  return null;
}

/**
 * 识别当前浏览器内核类型（优先按 UA 区分 Firefox / Edge / Chrome，其次按全局对象兜底）
 * @param {any} [nav]
 * @param {any} [g]
 * @returns {'firefox' | 'edge' | 'chrome' | 'unknown'}
 */
export function detectBrowserEngine(nav = globalThis.navigator, g = globalThis) {
  const ua = String(nav?.userAgent || '');
  if (/Firefox\/|Gecko\/.*Firefox/i.test(ua)) return 'firefox';
  if (/Edg(?:A|iOS)?\//i.test(ua)) return 'edge';
  if (/Chrome\/|Chromium\/|CriOS\//i.test(ua)) return 'chrome';

  const root = /** @type {any} */ (g);
  if (typeof root?.InstallTrigger !== 'undefined') return 'firefox';
  if (isExtensionNamespace(root?.browser) && !isExtensionNamespace(root?.chrome)) return 'firefox';
  if (isExtensionNamespace(root?.chrome)) return 'chrome';
  return 'unknown';
}

/**
 * 检测当前窗口是否支持 File System Access API（目录选择器直写磁盘）
 * @param {any} [win]
 * @returns {boolean}
 */
export function hasFileSystemAccess(win = globalThis.window) {
  return typeof (/** @type {any} */ (win))?.showDirectoryPicker === 'function';
}

/**
 * 安全获取扩展包内资源的完整运行时 URL
 * @param {string} relPath
 * @param {any} [g]
 * @returns {string}
 */
export function getRuntimeUrl(relPath, g = globalThis) {
  const api = getExtensionApi(g);
  if (typeof api?.runtime?.getURL !== 'function') return '';
  const clean = String(relPath == null ? '' : relPath).replace(/^\/+/, '');
  try {
    return String(api.runtime.getURL(clean) || '');
  } catch {
    return '';
  }
}

/**
 * 安全读取扩展 manifest 对象（扩展上下文失效或非扩展环境时返回 null）
 * @param {any} [g]
 * @returns {Record<string, any> | null}
 */
export function getManifestSafe(g = globalThis) {
  const api = getExtensionApi(g);
  if (typeof api?.runtime?.getManifest !== 'function') return null;
  try {
    return api.runtime.getManifest() || null;
  } catch {
    return null;
  }
}

function invokeWebExtMethod(api, target, methodName, args, preferPromiseOnly) {
  const fn = target?.[methodName];
  if (typeof fn !== 'function') return Promise.resolve(undefined);
  if (preferPromiseOnly) {
    return Promise.resolve().then(() => fn.apply(target, args));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const cb = (result) => {
      const lastErr = api?.runtime?.lastError;
      if (lastErr) {
        fail(new Error(lastErr.message || String(lastErr)));
      } else {
        finish(result);
      }
    };
    try {
      const ret = fn.apply(target, [...args, cb]);
      if (ret && typeof ret.then === 'function') {
        ret.then(finish, fail);
      }
    } catch (err) {
      // 兼容仅接受无回调参数的严格 Promise 封装实现
      try {
        const retry = fn.apply(target, args);
        if (retry && typeof retry.then === 'function') {
          retry.then(finish, fail);
        } else {
          finish(retry);
        }
      } catch (err2) {
        fail(err2 || err);
      }
    }
  });
}

/**
 * 跨浏览器读取扩展 storage.local（自动兼容 Promise 与回调接口）
 * @param {string | string[] | Record<string, any> | null} keys
 * @param {any} [g]
 * @returns {Promise<Record<string, any>>}
 */
export async function storageLocalGet(keys, g = globalThis) {
  const api = getExtensionApi(g);
  if (typeof api?.storage?.local?.get !== 'function') return {};
  try {
    const res = await invokeWebExtMethod(
      api,
      api.storage.local,
      'get',
      [keys],
      isBrowserPromiseNamespace(api, g)
    );
    return res && typeof res === 'object' ? res : {};
  } catch {
    return {};
  }
}

/**
 * 跨浏览器写入扩展 storage.local（自动兼容 Promise 与回调接口）
 * @param {Record<string, any>} items
 * @param {any} [g]
 * @returns {Promise<boolean>}
 */
export async function storageLocalSet(items, g = globalThis) {
  const api = getExtensionApi(g);
  if (!items || typeof items !== 'object' || typeof api?.storage?.local?.set !== 'function') {
    return false;
  }
  try {
    await invokeWebExtMethod(
      api,
      api.storage.local,
      'set',
      [items],
      isBrowserPromiseNamespace(api, g)
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * 跨浏览器查询当前窗口的激活标签页
 * @param {any} [g]
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function tabsQueryActive(g = globalThis) {
  const api = getExtensionApi(g);
  if (typeof api?.tabs?.query !== 'function') return [];
  try {
    const tabs = await invokeWebExtMethod(
      api,
      api.tabs,
      'query',
      [{ active: true, currentWindow: true }],
      isBrowserPromiseNamespace(api, g)
    );
    return Array.isArray(tabs) ? tabs : [];
  } catch {
    return [];
  }
}

/**
 * 跨浏览器向目标标签页安全发送消息（不抛异常，统一返回 { ok, response?, error? }）
 * @param {number} tabId
 * @param {any} message
 * @param {any} [g]
 * @returns {Promise<{ ok: boolean, response?: any, error?: string }>}
 */
export async function tabsSendMessageSafe(tabId, message, g = globalThis) {
  const api = getExtensionApi(g);
  if (tabId == null || typeof api?.tabs?.sendMessage !== 'function') {
    return { ok: false, error: 'unavailable' };
  }
  try {
    const response = await invokeWebExtMethod(
      api,
      api.tabs,
      'sendMessage',
      [tabId, message],
      isBrowserPromiseNamespace(api, g)
    );
    return { ok: true, response };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * 汇总当前运行环境的浏览器内核与关键存储/文件系统/并发/内存能力矩阵
 * @param {any} [win]
 * @param {any} [nav]
 * @param {any} [g]
 */
export function getCapabilities(win = globalThis.window, nav = globalThis.navigator, g = globalThis) {
  const w = /** @type {any} */ (win);
  const n = /** @type {any} */ (nav);
  const root = /** @type {any} */ (g);
  const perf = w?.performance || root?.performance;
  return {
    browser: detectBrowserEngine(n, root),
    hasFsa: hasFileSystemAccess(w),
    hasOpfs: typeof n?.storage?.getDirectory === 'function',
    hasWebLocks: typeof n?.locks?.request === 'function',
    hasMemoryApi: Boolean(perf && typeof perf.memory === 'object' && perf.memory !== null),
    hasStorageEstimate: typeof n?.storage?.estimate === 'function',
  };
}
