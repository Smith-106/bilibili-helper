// 批量下载有限状态机（idle -> listing -> selecting -> running <-> paused -> cancelling -> done）

export function createBatchState() {
  return {
    phase: 'idle', // 'idle' | 'listing' | 'selecting' | 'running' | 'paused' | 'cancelling'
    running: false,
    paused: false,
    cancel: false,
    abortController: null,
    pauseWaiters: [],

    // 进度与统计
    currentIndex: 0,
    totalCount: 0,
    okCount: 0,
    splitCount: 0,
    skipCount: 0,
    failCount: 0,
    vipFailCount: 0,
    otherFailCount: 0,
    startedAt: 0,
    recentDurations: [], // 滑动窗口单集耗时(ms)，用于动态 ETA
    riskState: 'normal', // 'normal' | 'slowdown' | 'cooldown'

    // 列表与结果
    lastStatus: '',
    lastBucketKey: '',
    lastUpName: '',
    failLog: [],
    failItems: [],
    lastUplist: null,
    pendingQueue: null, // 等待队列选择器确认的列表 { items, bucketKey, sourceLabel, meta }
  };
}

export const batchState = createBatchState();

export function beginBatchOperation(phase = 'running', bs = batchState) {
  bs.phase = phase;
  bs.running = true;
  bs.paused = false;
  bs.cancel = false;
  bs.abortController = typeof AbortController === 'function' ? new AbortController() : null;
  bs.pauseWaiters = [];
  bs.riskState = 'normal';
  return bs.abortController;
}

export function requestBatchCancel(bs = batchState) {
  bs.cancel = true;
  bs.paused = false;
  bs.phase = 'cancelling';
  const waiters = bs.pauseWaiters.splice(0);
  for (const w of waiters) {
    try { w(); } catch {}
  }
  try { bs.abortController?.abort(new Error('已取消')); } catch {}
}

export function pauseBatch(bs = batchState) {
  if (!bs.running || bs.cancel) return false;
  bs.paused = true;
  bs.phase = 'paused';
  return true;
}

export function resumeBatch(bs = batchState) {
  if (!bs.paused) return false;
  bs.paused = false;
  if (bs.running && !bs.cancel) bs.phase = 'running';
  const waiters = bs.pauseWaiters.splice(0);
  for (const w of waiters) {
    try { w(); } catch {}
  }
  return true;
}

export function waitIfPaused(bs = batchState) {
  if (!bs.paused || bs.cancel) return Promise.resolve();
  return new Promise((resolve) => {
    bs.pauseWaiters.push(resolve);
  });
}

export function finishBatchOperation(bs = batchState) {
  bs.running = false;
  bs.paused = false;
  bs.cancel = false;
  bs.phase = 'idle';
  bs.abortController = null;
  const waiters = bs.pauseWaiters.splice(0);
  for (const w of waiters) {
    try { w(); } catch {}
  }
}

export function recordEpisodeDuration(ms, bs = batchState) {
  if (!Number.isFinite(ms) || ms <= 0) return;
  bs.recentDurations.push(ms);
  if (bs.recentDurations.length > 10) bs.recentDurations.shift();
}

export function estimateRemainingSeconds(remainingItems, delaySec, bs = batchState) {
  if (remainingItems <= 0) return 0;
  if (bs.recentDurations.length >= 2) {
    const avgMs = bs.recentDurations.reduce((a, b) => a + b, 0) / bs.recentDurations.length;
    return Math.max(1, Math.round((remainingItems * avgMs) / 1000));
  }
  return Math.max(1, Math.round(remainingItems * (delaySec || 3) * 1.25));
}
