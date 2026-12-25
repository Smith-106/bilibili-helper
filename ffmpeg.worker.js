// Local-only FFmpeg Web Worker (no remote CDN fallback; MV3 compliant)
const MSG = {
  LOAD: 'LOAD',
  EXEC: 'EXEC',
  WRITE_FILE: 'WRITE_FILE',
  READ_FILE: 'READ_FILE',
  DELETE_FILE: 'DELETE_FILE',
  RENAME: 'RENAME',
  CREATE_DIR: 'CREATE_DIR',
  LIST_DIR: 'LIST_DIR',
  DELETE_DIR: 'DELETE_DIR',
  ERROR: 'ERROR',
  DOWNLOAD: 'DOWNLOAD',
  PROGRESS: 'PROGRESS',
  LOG: 'LOG',
};

const ERR_UNKNOWN = new Error('unknown message type');
const ERR_NOT_LOADED = new Error('ffmpeg is not loaded, call `await ffmpeg.load()` first');
const ERR_IMPORT = new Error('failed to import local ffmpeg-core.js');
const ERR_NO_CORE = new Error('coreURL is required for local ffmpeg loading');

let ffmpegCore = null;

async function loadCore({ coreURL, wasmURL, workerURL } = {}) {
  if (!coreURL) throw ERR_NO_CORE;
  const firstLoad = !ffmpegCore;
  const resolvedWasm = wasmURL || coreURL.replace(/\.js$/, '.wasm');
  const resolvedWorker = workerURL || coreURL.replace(/\.js$/, '.worker.js');
  try {
    importScripts(coreURL);
  } catch {
    self.createFFmpegCore = (await import(coreURL)).default;
    if (!self.createFFmpegCore) throw ERR_IMPORT;
  }
  ffmpegCore = await self.createFFmpegCore({
    mainScriptUrlOrBlob: `${coreURL}#${btoa(JSON.stringify({ wasmURL: resolvedWasm, workerURL: resolvedWorker }))}`,
  });
  ffmpegCore.setLogger((msg) => self.postMessage({ type: MSG.LOG, data: msg }));
  ffmpegCore.setProgress((prog) => self.postMessage({ type: MSG.PROGRESS, data: prog }));
  return firstLoad;
}

function execCmd({ args, timeout = -1 }) {
  ffmpegCore.setTimeout(timeout);
  ffmpegCore.exec(...args);
  const ret = ffmpegCore.ret;
  ffmpegCore.reset();
  return ret;
}

self.onmessage = async ({ data: { id, type, data } }) => {
  const transfer = [];
  let result;
  try {
    if (type !== MSG.LOAD && !ffmpegCore) throw ERR_NOT_LOADED;
    switch (type) {
      case MSG.LOAD:
        result = await loadCore(data);
        break;
      case MSG.EXEC:
        result = execCmd(data);
        break;
      case MSG.WRITE_FILE:
        ffmpegCore.FS.writeFile(data.path, data.data);
        result = true;
        break;
      case MSG.READ_FILE:
        result = ffmpegCore.FS.readFile(data.path, { encoding: data.encoding });
        break;
      case MSG.DELETE_FILE:
        ffmpegCore.FS.unlink(data.path);
        result = true;
        break;
      case MSG.RENAME:
        ffmpegCore.FS.rename(data.oldPath, data.newPath);
        result = true;
        break;
      case MSG.CREATE_DIR:
        ffmpegCore.FS.mkdir(data.path);
        result = true;
        break;
      case MSG.LIST_DIR: {
        const names = ffmpegCore.FS.readdir(data.path);
        result = names.map((name) => {
          const stat = ffmpegCore.FS.stat(`${data.path}/${name}`);
          return { name, isDir: ffmpegCore.FS.isDir(stat.mode) };
        });
        break;
      }
      case MSG.DELETE_DIR:
        ffmpegCore.FS.rmdir(data.path);
        result = true;
        break;
      default:
        throw ERR_UNKNOWN;
    }
  } catch (err) {
    self.postMessage({ id, type: MSG.ERROR, data: String(err) });
    return;
  }
  if (result instanceof Uint8Array) transfer.push(result.buffer);
  self.postMessage({ id, type, data: result }, transfer);
};
