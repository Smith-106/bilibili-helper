// 页面卸载与资源回收生命周期控制器（独立模块，零 DOM CSS 依赖，便于纯 Node 单测）

import { batchState } from '../state/batch-store.js';
import { runtime } from '../state/runtime-store.js';
import { revokeAllBlobsSync } from '../media/blob-registry.js';
import { revokeFfmpegCoreUrls, terminateFfmpeg } from '../media/ffmpeg-client.js';
import { releaseAllOpfsLeases } from '../persistence/opfs-temp.js';
import { cancelActiveBatch } from '../download/batch-runner.js';

export function handlePageHide(ev, rt = runtime, bs = batchState) {
  // 统一中止全部进行中的单集下载、路由解析与批量任务，杜绝僵尸网络请求与锁残留
  if (rt.singleAbort) {
    try { rt.singleAbort.abort(new Error('页面卸载已中止')); } catch {}
    rt.singleAbort = null;
  }
  if (rt.navAbort) {
    try { rt.navAbort.abort(new Error('页面卸载已中止')); } catch {}
    rt.navAbort = null;
  }
  if (bs.running) {
    cancelActiveBatch(bs);
  }
  revokeAllBlobsSync(rt);
  terminateFfmpeg(rt);
  if (!ev?.persisted) {
    revokeFfmpegCoreUrls(rt);
    releaseAllOpfsLeases();
  }
  if (rt.pageObserver) {
    try { rt.pageObserver.disconnect(); } catch {}
    rt.pageObserver = null;
  }
  if (rt.urlPollTimer != null) {
    clearInterval(rt.urlPollTimer);
    rt.urlPollTimer = null;
  }
}
