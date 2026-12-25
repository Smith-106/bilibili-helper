// IndexedDB 批量队列持久化检查点（支持页面刷新/重启后一键零丢集、零重复恢复）

import { idbRead, idbWrite } from '../shared/storage.js';

const CHECKPOINT_IDB_KEY = 'bh_queue_checkpoint_v35';
const CHECKPOINT_TTL_MS = 7 * 24 * 3600 * 1000;

/** @type {any} */
let memFallbackCheckpoint = null;

function sanitizeItem(it) {
  if (!it || typeof it !== 'object') return null;
  return {
    aid: Number(it.aid) || 0,
    bvid: String(it.bvid || ''),
    cid: Number(it.cid) || 0,
    ep_id: Number(it.ep_id) || 0,
    page: Number(it.page) || 1,
    part: String(it.part || ''),
    title: String(it.title || '').slice(0, 160),
    chk: it.chk ? 1 : 0,
    isBangumi: !!it.isBangumi,
    isCheese: !!it.isCheese,
    isVip: !!it.isVip,
    isPreview: !!it.isPreview,
    idx: Number(it.idx) || 0,
  };
}

/**
 * 持久化当前活跃批量队列检查点到 IndexedDB
 * @param {Record<string, any>} data
 */
export async function saveQueueCheckpoint(data) {
  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    await clearQueueCheckpoint();
    return false;
  }
  const clean = {
    id: String(data.id || `ckpt_${Date.now().toString(36)}`),
    bucketKey: String(data.bucketKey || ''),
    sourceLabel: String(data.sourceLabel || '').slice(0, 120),
    upName: String(data.upName || '').slice(0, 80),
    items: data.items.map(sanitizeItem).filter(Boolean),
    nextIndex: Math.max(0, Number(data.nextIndex) || 0),
    audioOnly: !!data.audioOnly,
    includeSidecar: !!data.includeSidecar,
    qn: data.qn || 0,
    updatedAt: Date.now(),
  };
  if (clean.nextIndex >= clean.items.length) {
    await clearQueueCheckpoint();
    return true;
  }
  memFallbackCheckpoint = clean;
  await idbWrite(CHECKPOINT_IDB_KEY, clean);
  return true;
}

/** 读取未完成的队列检查点（超过 7 天或已完成则自动作废） */
export async function loadQueueCheckpoint() {
  const stored = await idbRead(CHECKPOINT_IDB_KEY);
  const ckpt = stored || memFallbackCheckpoint;
  if (!ckpt || typeof ckpt !== 'object' || !Array.isArray(ckpt.items)) return null;
  if (Date.now() - Number(ckpt.updatedAt || 0) > CHECKPOINT_TTL_MS) {
    await clearQueueCheckpoint();
    return null;
  }
  const nextIndex = Math.max(0, Number(ckpt.nextIndex) || 0);
  if (nextIndex >= ckpt.items.length) {
    await clearQueueCheckpoint();
    return null;
  }
  memFallbackCheckpoint = ckpt;
  return ckpt;
}

/** 推进检查点下标（每集落盘后调用） */
export async function advanceQueueCheckpoint(nextIndex) {
  const cur = memFallbackCheckpoint || (await loadQueueCheckpoint());
  if (!cur) return false;
  cur.nextIndex = Math.max(0, Number(nextIndex) || 0);
  cur.updatedAt = Date.now();
  if (cur.nextIndex >= cur.items.length) {
    await clearQueueCheckpoint();
    return true;
  }
  memFallbackCheckpoint = cur;
  await idbWrite(CHECKPOINT_IDB_KEY, cur);
  return true;
}

/** 清除当前队列检查点（正常完成或用户主动取消/丢弃时调用） */
export async function clearQueueCheckpoint() {
  memFallbackCheckpoint = null;
  await idbWrite(CHECKPOINT_IDB_KEY, null);
  return true;
}
