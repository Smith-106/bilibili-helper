// 结构化运行时状态容器（取代原 49 字段上帝对象 q）

import { LIMITS } from '../shared/constants.js';

export function createRuntimeState() {
  return {
    // 媒体与合并配置（测试与用户可覆写）
    jsMergeMax: LIMITS.JS_MERGE_MAX,
    wasmSkip: LIMITS.WASM_SKIP,
    mergeMax: LIMITS.MERGE_MAX,
    wasmRetryMax: LIMITS.WASM_RETRY_MAX,
    holdMax: LIMITS.HOLD_MAX,
    mergeHold: null,
    splitGap: 800,
    useWasm: false,

    // FFmpeg 实例生命周期
    extBaseUrl: '',
    ffmpegInstance: null,
    ffmpegCore: null,
    ffmpegUsedFiles: new Set(),
    oomRetrying: false,

    // File System Access 文件夹句柄
    dir: null,
    dirAsked: false,
    dirNote: '',

    // 当前单集 / 批量正在下载的临时状态（每次任务明确复位）
    mergeEl: null,
    mergeNote: '',
    mergeWhy: '',
    mergeSaves: null,
    noWasm: false,
    noMerge: Object.create(null),
    saveAs: '',
    partialOwner: '',
    spillName: '',
    partialName: '',
    partial: null,
    spillTo: null,

    // Blob URL 注册表状态
    blobUrls: new Set(),
    epBlobs: [],
    epNames: Object.create(null),
    epSizes: Object.create(null),
    blobAt: Object.create(null),
    blobCleanups: Object.create(null),

    // 当前页渲染上下文（单集与面板复用）
    shadowRoot: null,
    currentPageState: null,
    currentParsed: null,
    currentVideoMeta: null,
    selectedVideoIdx: 0,
    selectedAudioIdx: 0,
    singleDownloading: false,
    singleAbort: null,
    navSeq: 0,
    navAbort: null,
    pageObserver: null,
    urlPollTimer: null,
    bangumiVideoInfo: null,

    // 回调钩子（可由 UI 挂载，便于单测解耦）
    onMergeWhyChange: null,
  };
}

export const runtime = createRuntimeState();

export function resetEpisodeRuntime(rt = runtime) {
  rt.dirNote = '';
  rt.mergeWhy = '';
  rt.mergeNote = '';
  rt.mergeSaves = null;
  rt.noWasm = false;
  rt.saveAs = '';
  rt.spillTo = null;
  rt.spillName = '';
  rt.partialName = '';
  rt.mergeEl = null;
}

export function setMergeWhy(why, rt = runtime) {
  rt.mergeWhy = why || '';
  if (typeof rt.onMergeWhyChange === 'function') {
    try { rt.onMergeWhyChange(rt.mergeWhy); } catch {}
  }
}

export function getPanelRoot(rt = runtime) {
  if (rt.shadowRoot) return rt.shadowRoot;
  if (typeof document !== 'undefined') {
    const host = document.getElementById('bilibili-helper-host');
    if (host?.shadowRoot) return host.shadowRoot;
    return document;
  }
  return null;
}
