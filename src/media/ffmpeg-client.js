// FFmpeg WASM 客户端（默认退居二线，按需启用）
// 修复 P1-5: 挂载 worker.onerror / onmessageerror，拒绝所有悬挂 Promise，杜绝静默永久挂死

import { FFMPEG_FILES } from '../shared/constants.js';
import { log } from '../shared/logger.js';
import { isOomErrorMessage } from '../shared/utils.js';
import { runtime } from '../state/runtime-store.js';

export class FFmpegClient {
  constructor() {
    this.worker = null;
    this.pending = new Map();
    this.nextId = 1;
    this.loaded = false;
    this.onLog = null;
    this.onProgress = null;
  }

  _rejectAll(reason) {
    const err = reason instanceof Error ? reason : new Error(String(reason || 'FFmpeg worker crashed'));
    for (const entry of this.pending.values()) {
      try { entry.reject(err); } catch {}
    }
    this.pending.clear();
  }

  _send(type, data, transfer = []) {
    if (!this.worker) return Promise.reject(new Error('FFmpeg worker 未初始化'));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      try {
        this.worker.postMessage({ id, type, data }, transfer);
      } catch (err) {
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async load(config = {}) {
    if (this.loaded && this.worker) return true;
    const workerUrl = config.classWorkerURL;
    if (!workerUrl) throw new Error('缺少 FFmpeg worker 地址');

    this.worker = new Worker(workerUrl);
    this.worker.onmessage = (ev) => {
      const { id, type, data } = ev.data || {};
      if (type === 'LOG') {
        try { this.onLog?.(data); } catch {}
        return;
      }
      if (type === 'PROGRESS') {
        try { this.onProgress?.(data); } catch {}
        return;
      }
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (type === 'ERROR') {
        entry.reject(new Error(typeof data === 'string' ? data : data?.message || 'FFmpeg error'));
      } else {
        entry.resolve(data);
      }
    };
    this.worker.onerror = (ev) => {
      this.loaded = false;
      this._rejectAll(new Error(`FFmpeg worker 运行错误: ${ev?.message || 'unknown'}`));
    };
    this.worker.onmessageerror = () => {
      this.loaded = false;
      this._rejectAll(new Error('FFmpeg worker 消息反序列化失败'));
    };

    try {
      await this._send('LOAD', {
        coreURL: config.coreURL,
        wasmURL: config.wasmURL,
        workerURL: config.workerURL,
      });
      this.loaded = true;
      return true;
    } catch (err) {
      this.terminate();
      throw err;
    }
  }

  writeFile(path, data) {
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    return this._send('WRITE_FILE', { path, data: u8 }, [u8.buffer]);
  }

  readFile(path) {
    return this._send('READ_FILE', { path });
  }

  deleteFile(path) {
    return this._send('DELETE_FILE', { path });
  }

  exec(args, timeout = -1) {
    return this._send('EXEC', { args, timeout });
  }

  terminate() {
    this.loaded = false;
    this._rejectAll(new Error('FFmpeg worker 已终止'));
    if (this.worker) {
      try { this.worker.terminate(); } catch {}
      this.worker = null;
    }
  }
}

export function terminateFfmpeg(rt = runtime) {
  if (rt.ffmpegInstance) {
    try { rt.ffmpegInstance.terminate(); } catch {}
    rt.ffmpegInstance = null;
  }
  rt.ffmpegUsedFiles?.clear?.();
}

export function revokeFfmpegCoreUrls(rt = runtime) {
  if (!rt.ffmpegCore) return;
  for (const key of ['classWorkerURL', 'coreURL', 'wasmURL']) {
    if (rt.ffmpegCore[key]) {
      try { URL.revokeObjectURL(rt.ffmpegCore[key]); } catch {}
    }
  }
  rt.ffmpegCore = null;
}

async function fetchToBlobUrl(url, mime) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`加载资源失败: ${url} (${resp.status})`);
  const buf = await resp.arrayBuffer();
  return URL.createObjectURL(new Blob([buf], { type: mime }));
}

/** 释放并缓存 FFmpeg 核心 Blob URL（失败绝不缓存，防止永久不可恢复） */
async function resolveFfmpegAssets(rt = runtime) {
  if (rt.ffmpegCore) return rt.ffmpegCore;
  const base = rt.extBaseUrl || '';
  if (!base) throw new Error('未找到扩展资源基准路径');

  const [classWorkerURL, coreURL, wasmURL] = await Promise.all([
    fetchToBlobUrl(base + FFMPEG_FILES.worker, 'text/javascript'),
    fetchToBlobUrl(base + FFMPEG_FILES.core, 'text/javascript'),
    fetchToBlobUrl(base + FFMPEG_FILES.wasm, 'application/wasm'),
  ]);
  rt.ffmpegCore = { classWorkerURL, coreURL, wasmURL };
  return rt.ffmpegCore;
}

export async function loadFfmpeg(rt = runtime, onStatus) {
  if (rt.ffmpegInstance && rt.ffmpegInstance.loaded) return rt.ffmpegInstance;
  onStatus?.('正在加载本地 FFmpeg 引擎…');
  const assets = await resolveFfmpegAssets(rt);
  const client = new FFmpegClient();
  client.onLog = (entry) => {
    if (entry?.message) log('[ffmpeg]', entry.message);
  };
  await client.load(assets);
  rt.ffmpegInstance = client;
  return client;
}

/**
 * 使用 FFmpeg WASM 无损封装音视频；
 * - 结束后始终清理 MEMFS 并 terminate 回收线性内存
 * - 若遇 OOM 且总大小 <= wasmRetryMax (80MB)，重建 worker 重试一次
 */
export async function mergeWithFfmpeg(videoU8, audioU8, rt = runtime, onStatus) {
  const totalBytes = (videoU8?.byteLength || 0) + (audioU8?.byteLength || 0);
  const runOnce = async (vBuf, aBuf) => {
    const ff = await loadFfmpeg(rt, onStatus);
    const vName = 'input_v.m4s';
    const aName = 'input_a.m4s';
    const outName = 'output.mp4';
    try {
      await ff.writeFile(vName, new Uint8Array(vBuf));
      await ff.writeFile(aName, new Uint8Array(aBuf));
      const rc = await ff.exec(['-i', vName, '-i', aName, '-c', 'copy', '-movflags', 'faststart', outName]);
      if (rc !== 0) throw new Error(`FFmpeg 退出码异常 (${rc})`);
      const out = await ff.readFile(outName);
      return out instanceof Uint8Array ? out : new Uint8Array(out);
    } finally {
      await ff.deleteFile(vName).catch(() => {});
      await ff.deleteFile(aName).catch(() => {});
      await ff.deleteFile(outName).catch(() => {});
      terminateFfmpeg(rt);
    }
  };

  try {
    return await runOnce(videoU8, audioU8);
  } catch (err) {
    terminateFfmpeg(rt);
    if (!rt.oomRetrying && isOomErrorMessage(err?.message || err) && totalBytes <= rt.wasmRetryMax) {
      rt.oomRetrying = true;
      onStatus?.('FFmpeg 内存不足，正在重建重试一次…');
      try {
        return await runOnce(videoU8, audioU8);
      } finally {
        rt.oomRetrying = false;
      }
    }
    throw err;
  }
}
