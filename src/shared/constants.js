// 核心共享常量（seed、content-script、popup 共用单一真源）

export const HOST_ID = 'bilibili-helper-host';
export const SCRIPT_ID = 'bilibili-helper-ext-content-script';
export const ADAPTER_SCRIPT_ID = 'bilibili-helper-page-adapter';
export const BRIDGE_CHANNEL = 'bh-bridge-v1';
export const PORT_INIT_CHANNEL = 'bh-port-init-v1';

export const PLAYURL_API = '//api.bilibili.com/x/player/playurl';
export const BANGUMI_PLAYURL_API = '//api.bilibili.com/pgc/player/web/playurl';
export const PAGELIST_API = 'https://api.bilibili.com/x/player/pagelist';
export const UP_ARCHIVE_API = '//api.bilibili.com/x/space/arc/search';
export const PLAYER_V2_API = '//api.bilibili.com/x/player/v2';
export const DANMAKU_XML_BASE = 'https://comment.bilibili.com';

export const FFMPEG_FILES = {
  worker: 'ffmpeg.worker.js',
  core: 'ffmpeg-core.js',
  wasm: 'ffmpeg-core.wasm',
  coreWorker: 'ffmpeg-core.worker.js',
};

export const FETCH_CRED_OPTS = { credentials: 'include' };

export const ERROR_CODES = {
  OK: 0,
  FAILED_TO_FETCH: -1,
  INVALID_RESPONSE: -2,
  RATE_LIMITED: -799,
  RISK_BLOCKED: 412,
  VIP_ONLY: -10403,
  UNKNOWN: -99999,
};

export const QUALITY_MAP = {
  16: '360P 流畅',
  32: '480P 标清',
  64: '720P 准高清',
  74: '720P60 高帧率',
  80: '1080P 高清',
  112: '1080P+ 高码率',
  116: '1080P60 高帧率',
  120: '4K 超高清',
  125: 'HDR 真彩',
  126: '杜比视界',
  127: '8K 超高清',
};

export const CODEC_MAP = {
  7: { key: 'avc', label: 'H.264 / AVC', short: 'AVC', rank: 1 },
  12: { key: 'hevc', label: 'H.265 / HEVC', short: 'HEVC', rank: 2 },
  13: { key: 'av1', label: 'AV1', short: 'AV1', rank: 3 },
};

export const AUDIO_MAP = {
  30216: '64K AAC',
  30232: '132K AAC',
  30280: '192K AAC',
  30250: '杜比全景声',
  30251: 'Hi-Res 无损 FLAC',
};

export const STORAGE_KEYS = {
  DOWNLOAD_MODE: 'bilibili_helper_download_mode',
  MERGE_MODE: 'bilibili_helper_merge_mode',
  PANEL_SHOW: 'bilibili_helper_show',
  BATCH_QN: 'bilibili_helper_batch_qn',
  BATCH_DELAY: 'bilibili_helper_batch_delay',
  BATCH_DONE: 'bilibili_helper_batch_done',
  PARTIAL: 'bilibili_helper_partial',
  NOMERGE: 'bilibili_helper_nomerge',
  UPLIST_PREFIX: 'bilibili_helper_uplist_',
  UPLIST_COOL_PREFIX: 'bilibili_helper_uplist_cool_',
  BATCH_COOL_PREFIX: 'bilibili_helper_batch_cool_',
  PREF_CODEC: 'bilibili_helper_pref_codec',
  PREF_AUDIO: 'bilibili_helper_pref_audio',
  PREF_THEME: 'bilibili_helper_theme',
  PREF_TEMPLATE: 'bilibili_helper_filename_tpl',
  HISTORY_V2: 'bilibili_helper_history_v2',
  TAB_LOCK: 'bilibili_helper_tab_lock',
  LEGACY_COOKIE_SWEPT: 'bilibili_helper_legacy_cookie_swept_v310',
};

export const LIMITS = {
  JS_MERGE_MAX: 1200 * 1024 * 1024,
  WASM_SKIP: 400 * 1024 * 1024,
  MERGE_MAX: 700 * 1024 * 1024,
  WASM_RETRY_MAX: 80 * 1024 * 1024,
  HOLD_MAX: 128 * 1024 * 1024,
  STALL_MS: 20_000,
  UP_LIST_CACHE_MAX: 8,
  UP_COOL_MS: 900_000, // 15 分钟
  BATCH_COOL_MS: 300_000, // 5 分钟
  BLOB_TTL_MS: 600_000, // 10 分钟
  BLOB_WARN_EARLY_MS: 60_000,
  BLOB_WARN_FINAL_MS: 480_000,
  BLOB_KEEP_RECENT: 6,
  OPFS_STALE_MS: 600_000,
  PARTIAL_TTL_MS: 7 * 24 * 3600 * 1000,
  LEDGER_MAX_BUCKETS: 120,
  LEDGER_MAX_CIDS_PER_BUCKET: 5000,
  HISTORY_MAX_ITEMS: 5000,
  LOG_RING_MAX: 400,
};

export const DOCS_URLS = {
  HOME: 'https://smith-106.github.io/bilibili-helper/',
  GETTING_STARTED: 'https://smith-106.github.io/bilibili-helper/getting-started.html',
  CHANGELOG: 'https://github.com/Smith-106/bilibili-helper/blob/master/CHANGELOG.md',
  RELEASES: 'https://github.com/Smith-106/bilibili-helper/releases',
};
