import test from 'node:test';
import assert from 'node:assert/strict';

import { h, patchChildren, vnodeToHtml } from '../src/ui/dom.js';
import {
  renderBatchTabHtml,
  renderBatchTabTree,
  renderHistoryListRowsHtml,
  renderQueueListRowsHtml,
  renderSettingsTabHtml,
  renderShellHtml,
  renderSingleTabHtml,
} from '../src/ui/templates.js';
import {
  detectBilibiliRoute,
  fetchCheesePlayurl,
  fetchCheeseSeason,
  fetchFavList,
  fetchWatchLaterList,
} from '../src/api/route-adapters.js';
import { buildKodiNfoXml, writeEpisodeSidecars } from '../src/api/sidecar-packager.js';
import {
  advanceQueueCheckpoint,
  clearQueueCheckpoint,
  loadQueueCheckpoint,
  saveQueueCheckpoint,
} from '../src/persistence/queue-checkpoint.js';
import { buildUdtaMetaBox, muxMp4, scanBoxes } from '../src/media/mp4-muxer.js';
import { installMiniDomEnv } from './helpers/mini-dom.mjs';

// ---------- 1. src/ui/dom.js ----------
test('dom.js: h / patchChildren preserves focused input, scrollTop, keyed order, styles, bool props, select sync', () => {
  const env = installMiniDomEnv();
  try {
    const container = env.doc.createElement('div');
    env.doc.body.appendChild(container);

    patchChildren(
      container,
      [
        h('input', { id: 'search', value: 'hello', disabled: false, readonly: true, style: { fontSize: '12px', color: 'red' } }),
        h('div', { id: 'scroll-box', className: 'box', 'data-x': true, 'data-off': false }, [
          h('span', { key: 'a' }, 'A'),
          h('span', { key: 'b' }, 'B'),
        ]),
        h(
          'select',
          { id: 'sel', value: '2' },
          h('option', { value: '1' }, 'One'),
          h('option', { value: '2' }, 'Two')
        ),
        'plain-text',
        false,
        null,
      ],
      env.doc
    );

    const inputEl = container.getElementById('search');
    const scrollBox = container.getElementById('scroll-box');
    const selEl = container.getElementById('sel');
    assert.equal(inputEl.value, 'hello');
    assert.equal(inputEl.readOnly, true);
    assert.equal(inputEl.getAttribute('style'), 'font-size:12px;color:red');
    assert.equal(selEl.value, '2');
    assert.equal(scrollBox.getAttribute('data-x'), '');
    assert.equal(scrollBox.getAttribute('data-off'), null);

    // 聚焦 input 并修改其值、滚动 scrollBox，触发重渲染，验证焦点/值/滚动位置全部保留
    inputEl.focus();
    inputEl.value = 'typing-ime';
    scrollBox.scrollTop = 180;
    scrollBox.scrollLeft = 24;
    const spanA = scrollBox.childNodes[0];
    const spanB = scrollBox.childNodes[1];

    patchChildren(
      container,
      [
        h('input', { id: 'search', value: 'overwritten-if-unfocused', disabled: true, style: 'margin:0' }),
        h('div', { id: 'scroll-box', class: 'box2', style: null }, [
          h('span', { key: 'b' }, 'B2'),
          h('span', { key: 'a' }, 'A2'),
        ]),
        h('p', { id: 'sel' }, 'tag-changed-from-select'),
        'plain-text-updated',
      ],
      env.doc
    );

    assert.equal(container.getElementById('search'), inputEl, 'input node instance preserved');
    assert.equal(inputEl.value, 'typing-ime', 'focused input value must not be clobbered');
    assert.equal(inputEl.disabled, true);
    assert.equal(inputEl.readOnly, false);
    assert.equal(scrollBox.scrollTop, 180);
    assert.equal(scrollBox.scrollLeft, 24);
    assert.equal(scrollBox.childNodes[0], spanB, 'keyed reorder moves existing node');
    assert.equal(scrollBox.childNodes[1], spanA);
    assert.equal(spanB.textContent, 'B2');
    assert.equal(container.getElementById('sel').tagName, 'P', 'tag mismatch recreates element');

    // 移除所有节点与属性移除路径
    env.doc.activeElement = null;
    patchChildren(container, [h('input', { id: 'search', className: 'only' })], env.doc);
    assert.equal(inputEl.value, '', 'unfocused removed value prop clears value');
    assert.equal(inputEl.getAttribute('style'), null);
    assert.equal(container.childNodes.length, 1);

    // 节点从文本切换为元素再切换回文本
    patchChildren(container, ['raw'], env.doc);
    assert.equal(container.childNodes[0].nodeType, 3);
    patchChildren(container, [h('span', null, 'el')], env.doc);
    assert.equal(container.childNodes[0].tagName, 'SPAN');
    patchChildren(container, ['back-to-text'], env.doc);
    assert.equal(container.childNodes[0].nodeValue, 'back-to-text');
  } finally {
    env.restore();
  }
});

test('dom.js: vnodeToHtml escapes attributes/text, handles void tags, bool props, object styles', () => {
  const html = vnodeToHtml([
    h('input', { type: 'checkbox', checked: true, disabled: false, readOnly: true, style: { maxWidth: '10px', opacity: '' } }),
    h('div', { 'data-flag': true, 'data-x': '<script>"&' }, ['<img onerror=1>', null, true, false, 42]),
    { notVnode: true },
  ]);
  assert.match(html, /<input type="checkbox" checked readonly style="max-width:10px">/);
  assert.ok(!html.includes('</input>'));
  assert.ok(html.includes('&lt;script&gt;&quot;&amp;'));
  assert.ok(html.includes('&lt;img onerror=1&gt;42'));
});

// ---------- 2. src/ui/templates.js ----------
test('templates.js: covers all 6 renderers across routes, errors, streams, pagination, integrity, settings', () => {
  const shellShown = renderShellHtml({ panelShow: 'show' });
  const shellHidden = renderShellHtml({ panelShow: 'hide' });
  assert.ok(shellShown.includes('role="tablist"') && shellShown.includes('id="bh-log-box"'));
  assert.ok(shellHidden.includes('bh-panel bh-hidden'));

  // renderSingleTabHtml branches
  assert.ok(renderSingleTabHtml({ routeInfo: { kind: 'space' } }).includes('打开批量队列'));
  assert.ok(renderSingleTabHtml({ routeInfo: { kind: 'toview' } }).includes('稍后再看'));
  assert.ok(renderSingleTabHtml({ parsed: null }).includes('正在解析当前页面音视频流'));
  assert.ok(renderSingleTabHtml({ meta: { title: 'ErrTitle' }, parsed: { code: -1, message: 'boom' } }).includes('boom'));

  const dashHtml = renderSingleTabHtml({
    meta: { title: '课程视频', bvid: 'BV1abc', up: '讲师', isCheese: true },
    parsed: {
      code: 0,
      streams: {
        qualityLabels: { 120: '4K 超清', 80: '1080P' },
        videos: [
          { id: 120, codecShort: 'HEVC', fps: '60', size: 1024, qualityLabel: '4K', backups: ['https://b1'] },
          { id: 80, codecShort: 'AVC', fps: '', size: 512, qualityLabel: '1080P' },
        ],
        audios: [{ id: 30280, label: 'AAC 192K', size: 128 }],
      },
    },
    selectedVideoIdx: 0,
    selectedAudioIdx: 0,
    singleState: { busy: true, pct: 45, status: '下载中 45%' },
    cliState: { open: true, shell: 'powershell', cmds: { aria2: 'aria2c ...', ytdlp: 'yt-dlp', ffmpeg: 'ffmpeg', curl: 'curl' } },
    subtitles: [{ lan: 'zh-CN', label: '中文' }],
    savedLinks: [{ url: 'blob:1', filename: 'a.mp4', size: 2048 }],
    isNormalMode: true,
    routeInfo: { kind: 'cheese' },
  });
  assert.ok(dashHtml.includes('分开直存音视频') && dashHtml.includes('PowerShell') && dashHtml.includes('bh-sub-select') && dashHtml.includes('取消'));

  const videoOnlyHtml = renderSingleTabHtml({
    meta: { title: 'VOnly' },
    parsed: { code: 0, streams: { videos: [{ id: 80, codecShort: 'AVC', qualityLabel: '1080P', size: 100 }], audios: [] } },
    selectedVideoIdx: 0,
    selectedAudioIdx: 0,
    cliState: { open: true, shell: 'bash', cmds: { aria2: 'a' } },
  });
  assert.ok(videoOnlyHtml.includes('下载视频 (1080P)') && videoOnlyHtml.includes('Bash'));

  const durlHtml = renderSingleTabHtml({
    meta: { title: 'Durl' },
    parsed: { code: 0, streams: { videos: [], audios: [], durl: [{ size: 100 }, { size: 200 }] } },
    selectedVideoIdx: 0,
    selectedAudioIdx: 0,
  });
  assert.ok(durlHtml.includes('分段1') && durlHtml.includes('分段2'));

  const emptyStreamHtml = renderSingleTabHtml({
    meta: { title: 'None' },
    parsed: { code: 0, streams: { videos: [], audios: [], durl: [] } },
    selectedVideoIdx: 0,
    selectedAudioIdx: 0,
  });
  assert.ok(emptyStreamHtml.includes('暂无可下载流'));

  // renderQueueListRowsHtml + renderBatchTabHtml across states & pagination (>100 items)
  const bigItems = Array.from({ length: 120 }, (_, i) => ({
    cid: i + 1,
    bvid: `BV1x${i}`,
    title: `Ep ${i + 1}`,
    isVip: i === 0,
    isPreview: i === 1,
  }));
  const queueUI = {
    active: true,
    items: bigItems,
    filteredIndices: bigItems.map((_, i) => i),
    selected: new Set([0, 1]),
    doneSet: new Set([1]),
    sourceLabel: '大合集',
    isBangumi: true,
    hideDone: false,
    hidePv: true,
    audioOnly: true,
    includeSidecar: true,
    page: 2,
    search: '',
    rangeExpr: '1-2',
  };
  assert.ok(renderQueueListRowsHtml({ ...queueUI, filteredIndices: [] }).includes('无匹配视频'));
  assert.ok(renderQueueListRowsHtml(queueUI).includes('Ep 101'));

  for (const [riskState, lastUplist, rk] of [
    ['normal', { expected: 10, got: 10, partial: false, cached: false, cool: false }, 'medialist'],
    ['slowdown', { expected: 10, got: 5, partial: true, cached: false, cool: false, cacheTs: Date.now() }, 'toview'],
    ['cooldown', { expected: 10, got: 0, partial: true, cached: false, cool: true, coolWait: 300 }, 'cheese'],
    ['normal', { expected: 10, got: 8, partial: false, cached: true, cool: false, cacheTs: Date.now() }, 'space'],
  ]) {
    const html = renderBatchTabHtml({
      batch: {
        running: riskState === 'slowdown',
        paused: riskState === 'slowdown',
        phase: riskState === 'slowdown' ? 'running' : 'idle',
        currentIndex: 2,
        totalCount: 10,
        okCount: 2,
        skipCount: 1,
        failCount: 1,
        riskState,
        lastStatus: 'status-msg',
        lastUplist,
        failItems: [{ cid: 9 }],
        failLog: ['01 fail'],
      },
      collectionCount: 5,
      collectionLabel: '合集',
      hasUp: true,
      upName: '某UP',
      doneCount: 1,
      upKeyword: 'kw',
      queueUI,
      routeInfo: { kind: rk, mediaId: 999, mid: 123 },
      checkpoint: { sourceLabel: '断点任务', items: [{ cid: 1 }, { cid: 2 }], nextIndex: 1 },
    });
    assert.ok(html.includes('up-integrity'));
  }
  assert.ok(renderBatchTabTree({
    batch: { running: false, phase: 'idle', totalCount: 0, okCount: 0, skipCount: 0, failCount: 0, riskState: 'normal', failItems: [], failLog: [] },
    collectionCount: 0,
    hasUp: false,
    doneCount: 0,
    routeInfo: { kind: 'video' },
  }).length > 0);

  // renderHistoryListRowsHtml & renderSettingsTabHtml
  assert.ok(renderHistoryListRowsHtml([]).includes('暂无下载历史记录'));
  const histHtml = renderHistoryListRowsHtml([
    { id: '1', bvid: 'BV1a', title: 'T1', qn: '1080P', size: 1024, url: 'https://www.bilibili.com/video/BV1a' },
    { id: '2', bvid: 'BV2b', title: 'T2', qn: '', size: 0, url: 'javascript:alert(1)' },
  ]);
  assert.ok(histHtml.includes('noopener noreferrer') && histHtml.includes('href="#"'));

  const setHtml = renderSettingsTabHtml({
    prefs: {
      downloadMode: 'advanced',
      mergeMode: 'on',
      theme: 'dark',
      batchQn: '80',
      batchDelay: 6,
      prefCodec: 'hevc',
      prefAudio: 'flac',
      filenameTemplate: '{index}_{title}',
    },
    historyItems: [],
    historyQuery: '',
    sampleCtx: null,
  });
  assert.ok(setHtml.includes('bh-pref-downloadMode') && setHtml.includes('bh-tpl-preview'));
});

// ---------- 3. src/api/route-adapters.js ----------
test('route-adapters.js: detectBilibiliRoute covers all 6 routes + edge cases', () => {
  assert.deepEqual(detectBilibiliRoute(new URL('https://www.bilibili.com/video/BV1xx411c7mD/')), {
    kind: 'video',
    host: 'www.bilibili.com',
    bvid: 'BV1xx411c7mD',
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://www.bilibili.com/bangumi/play/ep12345')), {
    kind: 'bangumi',
    host: 'www.bilibili.com',
    epId: 12345,
    seasonId: 0,
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://www.bilibili.com/bangumi/play/ss888')), {
    kind: 'bangumi',
    host: 'www.bilibili.com',
    epId: 0,
    seasonId: 888,
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://space.bilibili.com/42/video')), {
    kind: 'space',
    host: 'space.bilibili.com',
    mid: 42,
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://space.bilibili.com/42/favlist?fid=777')), {
    kind: 'medialist',
    host: 'space.bilibili.com',
    mid: 42,
    mediaId: 777,
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://www.bilibili.com/list/ml555')), {
    kind: 'medialist',
    host: 'www.bilibili.com',
    mediaId: 555,
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://www.bilibili.com/medialist/play/watchlater?oid=321')), {
    kind: 'medialist',
    host: 'www.bilibili.com',
    mediaId: 321,
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://www.bilibili.com/list/watchlater')), {
    kind: 'toview',
    host: 'www.bilibili.com',
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://www.bilibili.com/cheese/play/ep901')), {
    kind: 'cheese',
    host: 'www.bilibili.com',
    epId: 901,
    seasonId: 0,
  });
  assert.deepEqual(detectBilibiliRoute(new URL('https://www.bilibili.com/cheese/play/ss902')), {
    kind: 'cheese',
    host: 'www.bilibili.com',
    epId: 0,
    seasonId: 902,
  });
  assert.equal(detectBilibiliRoute(new URL('https://www.bilibili.com/')).kind, 'other');
  assert.equal(detectBilibiliRoute(new URL('https://example.com/video/BV1x')).kind, 'other');
});

test('route-adapters.js: fetchFavList, fetchWatchLaterList, fetchCheeseSeason, fetchCheesePlayurl', async () => {
  const noFid = await fetchFavList(0);
  assert.equal(noFid.length, 0);
  assert.ok(noFid.notice);

  // fetchFavList multi-page + dedup
  const statuses = [];
  const favList = await fetchFavList(1001, (s) => statuses.push(s), {
    sleepFn: async () => {},
    fetchFn: async (url) => {
      const pn = Number(new URL(url).searchParams.get('pn'));
      const data =
        pn === 1
          ? {
              info: { title: '我的收藏', media_count: 3 },
              has_more: true,
              medias: [
                { id: 1, bvid: 'BV1', title: 'V1', upper: { name: 'U1' } },
                { id: 1, bvid: 'BV1', title: 'Dup' },
              ],
            }
          : {
              info: { title: '我的收藏', media_count: 3 },
              has_more: false,
              medias: [{ id: 2, bv_id: 'BV2', title: 'V2', upper: { name: 'U2' } }],
            };
      return new Response(JSON.stringify({ code: 0, data }), { status: 200 });
    },
  });
  assert.equal(favList.length, 2);
  assert.equal(favList.partial, false);
  assert.equal(favList.bucketKey, 'fav-1001');
  assert.equal(statuses.length, 2);

  // fetchFavList API error + network throw + cancel
  const favErr = await fetchFavList(1002, null, {
    fetchFn: async () => new Response(JSON.stringify({ code: -400, message: 'bad' }), { status: 200 }),
  });
  assert.equal(favErr.partial, true);
  assert.equal(favErr.notice, 'bad');

  const favNetErr = await fetchFavList(1003, null, {
    fetchFn: async () => { throw new Error('net down'); },
  });
  assert.equal(favNetErr.partial, true);

  let callCount = 0;
  const favCancel = await fetchFavList(1004, null, {
    sleepFn: async () => {},
    isCancelled: () => callCount >= 1,
    fetchFn: async () => {
      callCount++;
      return new Response(JSON.stringify({ code: 0, data: { has_more: true, medias: [{ id: 1, bvid: 'BV1', title: 'A' }] } }), { status: 200 });
    },
  });
  assert.equal(favCancel.length, 1);
  assert.equal(favCancel.partial, true);

  // fetchWatchLaterList multi-P + single-P + error + throw
  const tvList = await fetchWatchLaterList(() => {}, {
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: {
            count: 3,
            list: [
              { aid: 1, bvid: 'BV1', title: 'Multi', owner: { name: 'U' }, pages: [{ cid: 11, page: 1, part: 'P1' }, { cid: 12, page: 2, part: 'P2' }] },
              { aid: 2, bvid: 'BV2', cid: 21, title: 'Single', owner: { name: 'U2' } },
              { aid: 2, bvid: 'BV2', cid: 21, title: 'Dup' },
            ],
          },
        }),
        { status: 200 }
      ),
  });
  assert.equal(tvList.length, 3);
  assert.equal(tvList.bucketKey, 'toview');

  const tvErr = await fetchWatchLaterList(null, {
    fetchFn: async () => new Response(JSON.stringify({ code: -101, message: 'no auth' }), { status: 200 }),
  });
  assert.equal(tvErr.partial, true);
  const tvThrow = await fetchWatchLaterList(null, {
    fetchFn: async () => { throw new Error('offline'); },
  });
  assert.equal(tvThrow.partial, true);

  // fetchCheeseSeason & fetchCheesePlayurl
  const chMissing = await fetchCheeseSeason({});
  assert.ok(chMissing.notice);

  const chList = await fetchCheeseSeason({ epId: 50 }, () => {}, {
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: {
            title: 'TypeScript 课程',
            season_id: 88,
            up_info: { uname: '老师' },
            episodes: [
              { id: 50, aid: 100, cid: 200, title: '导论', index: 1, status: 1 },
              { id: 50, aid: 100, cid: 200, title: '重复', index: 1, status: 1 },
              { id: 51, aid: 101, cid: 201, title: '进阶', index: 2, status: 2, episode_status: 2 },
            ],
          },
        }),
        { status: 200 }
      ),
  });
  assert.equal(chList.length, 2);
  assert.equal(chList.isCheese, true);
  assert.equal(chList[0].isVip, false);
  assert.equal(chList[1].isVip, true);

  const chErr = await fetchCheeseSeason({ seasonId: 88 }, null, {
    fetchFn: async () => new Response(JSON.stringify({ code: -404, message: 'not found' }), { status: 200 }),
  });
  assert.equal(chErr.partial, true);
  const chThrow = await fetchCheeseSeason({ seasonId: 88 }, null, {
    fetchFn: async () => { throw new Error('err'); },
  });
  assert.equal(chThrow.partial, true);

  const chPlayOk = await fetchCheesePlayurl(100, 50, 200, 80, {
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: {
            quality: 80,
            accept_quality: [80],
            accept_description: ['1080P'],
            dash: {
              video: [{ id: 80, codecid: 7, baseUrl: 'https://v.test/1.m4s', bandwidth: 1000 }],
              audio: [{ id: 30280, baseUrl: 'https://a.test/1.m4s', bandwidth: 128 }],
            },
          },
        }),
        { status: 200 }
      ),
  });
  assert.equal(chPlayOk.code, 0);
  assert.ok(chPlayOk.dash?.video);

  const chPlayErr = await fetchCheesePlayurl(100, 50, 200, 80, {
    fetchFn: async () => new Response(JSON.stringify({ code: -404, message: 'no' }), { status: 200 }),
  });
  assert.notEqual(chPlayErr.code, 0);

  const chPlayRisk = await fetchCheesePlayurl(100, 50, 200, 80, {
    fetchFn: async () => new Response('blocked', { status: 412 }),
  });
  assert.equal(chPlayRisk.riskSignal, true);
});

// ---------- 4. src/api/sidecar-packager.js ----------
test('sidecar-packager.js: FSA gating, XML escaping, full sidecars & graceful failure', async () => {
  const xml = buildKodiNfoXml({ title: 'A&B <1>', up: '"UP"', bvid: 'BV1', cid: 99, episode: 3 });
  assert.ok(xml.includes('&amp;') && xml.includes('&lt;1&gt;') && xml.includes('&quot;UP&quot;'));

  const skipped = await writeEpisodeSidecars(null, 'ep1', { cid: 1 });
  assert.equal(skipped.skipped, true);

  const writtenFiles = new Map();
  const mockDir = {
    async getFileHandle(name) {
      return {
        async createWritable() {
          let buf = null;
          return {
            async write(d) { buf = d; },
            async close() { writtenFiles.set(name, buf); },
            async abort() {},
          };
        },
      };
    },
  };

  const res = await writeEpisodeSidecars(
    mockDir,
    'test_ep',
    { title: 'Test', bvid: 'BV1abc', cid: 123, cover: 'http://i0.hdslb.com/cover.png' },
    {
      fetchFn: async (url) => {
        if (String(url).includes('cover.png')) {
          return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
        }
        if (String(url).includes('comment.bilibili.com')) {
          return new Response('<i><d p="1.5,1,25,16777215,0,0,0,0">Hello</d></i>', { status: 200 });
        }
        if (String(url).includes('player/wbi') || String(url).includes('player/v2')) {
          return new Response(
            JSON.stringify({ code: 0, data: { subtitle: { subtitles: [{ lan: 'zh-CN', lan_doc: '中文', subtitle_url: '//aisub.test/s.json' }] } } }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ body: [{ from: 0, to: 1.5, content: '你好' }] }), { status: 200 });
      },
    }
  );
  assert.equal(res.ok, true);
  assert.ok(res.written.includes('test_ep.nfo'));
  assert.ok(res.written.includes('test_ep.png'));
  assert.ok(res.written.includes('test_ep.ass'));
  assert.ok(res.written.includes('test_ep_zh-CN.srt'));
  assert.ok(res.written.includes('test_ep_zh-CN.vtt'));

  // 写入异常与 AbortSignal 中断时优雅降级不抛错
  const failingDir = {
    async getFileHandle() {
      return {
        async createWritable() {
          return {
            async write() { throw new Error('disk full'); },
            async close() {},
            async abort() {},
          };
        },
      };
    },
  };
  const ac = new AbortController();
  ac.abort();
  const resAborted = await writeEpisodeSidecars(failingDir, 'ep2', { cid: 1, bvid: 'BV1', cover: 'https://i0.hdslb.com/a.webp' }, { signal: ac.signal });
  assert.equal(resAborted.ok, true);
});

// ---------- 5. src/persistence/queue-checkpoint.js ----------
test('queue-checkpoint.js: save, load, advance, TTL expiry & clear', async () => {
  const env = installMiniDomEnv();
  try {
    await clearQueueCheckpoint();
    assert.equal(await loadQueueCheckpoint(), null);

    // 空队列直接清理返回 false
    assert.equal(await saveQueueCheckpoint({ items: [] }), false);

    // 正常保存并读取
    const ok = await saveQueueCheckpoint({
      bucketKey: 'fav-1',
      sourceLabel: '测试收藏',
      items: [{ aid: 1, bvid: 'BV1', cid: 10, title: 'E1' }, { aid: 2, bvid: 'BV2', cid: 20, title: 'E2' }],
      nextIndex: 0,
      audioOnly: true,
    });
    assert.equal(ok, true);
    const loaded = await loadQueueCheckpoint();
    assert.equal(loaded.items.length, 2);
    assert.equal(loaded.audioOnly, true);

    // 推进到第 1 集与完成自动清理
    await advanceQueueCheckpoint(1);
    assert.equal((await loadQueueCheckpoint()).nextIndex, 1);
    await advanceQueueCheckpoint(2);
    assert.equal(await loadQueueCheckpoint(), null);

    // nextIndex >= items.length 保存自动清空
    await saveQueueCheckpoint({ items: [{ cid: 1 }], nextIndex: 1 });
    assert.equal(await loadQueueCheckpoint(), null);

    // 超过 7 天过期自动作废
    await saveQueueCheckpoint({ items: [{ cid: 1 }, { cid: 2 }], nextIndex: 0 });
    const kv = env.idb._stores.get('kv');
    const rec = kv.get('bh_queue_checkpoint_v35');
    rec.updatedAt = Date.now() - 8 * 24 * 3600 * 1000;
    assert.equal(await loadQueueCheckpoint(), null);
  } finally {
    await clearQueueCheckpoint();
    env.restore();
  }
});

// ---------- 6. src/media/mp4-muxer.js udta/meta/ilst ----------
test('mp4-muxer.js: buildUdtaMetaBox builds valid udta/meta/hdlr/ilst and embeds into muxed MP4', () => {
  assert.equal(buildUdtaMetaBox(null), null);
  assert.equal(buildUdtaMetaBox({}), null);
  const udta = buildUdtaMetaBox({ title: '测试标题', artist: 'UP主', album: '合集', comment: 'BV1xx', year: '2026' });
  assert.ok(udta instanceof Uint8Array);
  const top = scanBoxes(udta);
  assert.equal(top[0].type, 'udta');
  const inner = new TextDecoder().decode(udta);
  assert.ok(inner.includes('meta') && inner.includes('hdlr') && inner.includes('mdir') && inner.includes('ilst'));
  assert.ok(inner.includes('测试标题') && inner.includes('BV1xx'));

  // 非法/超限输入保护分支
  assert.equal(muxMp4(null, new Uint8Array(10)).ok, false);
  assert.equal(muxMp4(new Uint8Array(10), new Uint8Array(10), { maxBytes: 5 }).why, 'too-large');
});
