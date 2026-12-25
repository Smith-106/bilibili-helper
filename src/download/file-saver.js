// 文件落盘层：File System Access 文件夹直存 + Shadow DOM 感知的 Blob <a> 回退
// 修复 P0-8: 文件夹写入失败时安全调用 w.abort() 并正确复位 rt.dirAsked = false（原 a0 存在 qq0 ReferenceError）

import { log } from '../shared/logger.js';
import { formatBytes } from '../shared/utils.js';
import { getPanelRoot, runtime } from '../state/runtime-store.js';
import { registerBlobUrl } from '../media/blob-registry.js';

/** 请求用户选择本地保存文件夹（单次确认，后续批量自动复用） */
export async function ensureSaveDirectory(rt = runtime) {
  if (rt.dir) return rt.dir;
  if (rt.dirAsked) return null;
  if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
    return null;
  }
  rt.dirAsked = true;
  try {
    rt.dir = await window.showDirectoryPicker({ mode: 'readwrite' });
    return rt.dir;
  } catch (err) {
    // 用户主动取消选择文件夹时保留 dirAsked=true，本轮不反复打扰
    if (err?.name !== 'AbortError') {
      rt.dirAsked = false;
    }
    return null;
  }
}

/**
 * 写入分片数组到 File System Access 文件夹（默认不破坏调用方 parts 数组，失败可安全回退）
 * @param {any} dir
 * @param {string} filename
 * @param {any[]} parts
 * @param {Record<string, any>} [opts]
 */
export async function writePartsToDirectory(dir, filename, parts, opts = {}) {
  const { vCut, onProgress, onVideoReleased, consumeParts = false, signal, rt = runtime } = opts;
  let writable = null;
  try {
    const fh = await dir.getFileHandle(filename, { create: true });
    writable = await fh.createWritable();
    const cut = vCut || parts.length;
    for (let i = 0; i < parts.length; i++) {
      if (signal?.aborted) throw new Error('已取消');
      if (onProgress) onProgress(i + 1, parts.length);
      if (parts[i]) await writable.write(parts[i]);
      if (consumeParts) parts[i] = null;
      if (consumeParts && i + 1 === cut && onVideoReleased) {
        onVideoReleased();
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    await writable.close();
    writable = null;
    rt.dirNote = `已保存到文件夹：${filename}`;
    return { ok: true, method: 'fsa', filename };
  } catch (err) {
    if (writable) {
      try { await writable.abort(); } catch {}
    }
    if (signal?.aborted) throw err;
    // 修复 P0-8：文件夹写入异常时重置 dir 与 dirAsked，允许下次重新授权而非静默失灵
    rt.dir = null;
    rt.dirAsked = false;
    log('文件夹写入失败，已重置目录授权并回退浏览器下载：', err?.message || err);
    throw err;
  }
}

/**
 * 保存 Uint8Array / Blob / File 到本地：
 * 1) 优先直写已授权的 File System Access 文件夹；
 * 2) 否则创建受 Blob Registry 管理的 Object URL 并自动触发浏览器下载，同时在面板容器内追加可重试下载链接。
 */
export async function saveMediaFile(data, filename, containerEl = null, opts = {}) {
  const rt = opts.rt || runtime;
  const blob = data instanceof Blob ? data : new Blob([data], { type: opts.mime || 'video/mp4' });

  // 1) 尝试 File System Access 文件夹直存
  if (rt.dir && !opts.forceBlob) {
    let writable = null;
    try {
      const fh = await rt.dir.getFileHandle(filename, { create: true });
      writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
      writable = null;
      rt.dirNote = `已保存到文件夹：${filename}`;
      return { ok: true, method: 'fsa', filename, size: blob.size };
    } catch (err) {
      if (writable) {
        try { await writable.abort(); } catch {}
      }
      // 修复 P0-8：正确复位目录句柄和询问标记
      rt.dir = null;
      rt.dirAsked = false;
      log('文件夹保存失败，回退浏览器下载：', err?.message || err);
    }
  }

  // 2) Blob URL 浏览器下载 + Shadow DOM 内可点击备份链接（绑定可选 onRevoke 资源回收回调）
  const url = registerBlobUrl(URL.createObjectURL(blob), filename, blob.size, rt, {
    onRevoke: opts.onRevoke,
  });

  if (typeof document !== 'undefined') {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.className = 'bh-saved-link';
    a.textContent = `📥 ${filename} (${formatBytes(blob.size)})`;

    const hostContainer = containerEl || getPanelRoot(rt)?.querySelector?.('#bh-saved-links');
    if (hostContainer && typeof hostContainer.appendChild === 'function') {
      hostContainer.appendChild(a);
    } else {
      a.style.display = 'none';
      document.body?.appendChild(a);
    }

    if (!opts.noAutoClick) {
      try { a.click(); } catch {}
    }

    if (!hostContainer) {
      a.remove();
    }
  }

  return { ok: true, method: 'blob', filename, size: blob.size, url };
}
