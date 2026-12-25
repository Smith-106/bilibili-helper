import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { BRIDGE_CHANNEL, PORT_INIT_CHANNEL } from '../src/shared/constants.js';
import { sweepLegacyCookies } from '../src/shared/storage.js';
import { createRuntimeState, getPanelRoot } from '../src/state/runtime-store.js';
import { pokeExpiredBlobs, registerBlobUrl, revokeAllBlobsSync } from '../src/media/blob-registry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Shadow DOM isolation: blob-registry updates links inside shadowRoot, not document (P0-2)', () => {
  const rt = createRuntimeState();
  const fakeLink = {
    href: 'blob:https://www.bilibili.com/fake-1',
    dataset: {},
    style: {},
    textContent: '📥 demo.mp4 (10MB)',
    attrs: { href: 'blob:https://www.bilibili.com/fake-1' },
    getAttribute(k) { return this.attrs[k]; },
    removeAttribute(k) { delete this.attrs[k]; this.href = ''; },
  };
  let docQueried = false;
  const origDoc = globalThis.document;
  globalThis.document = {
    querySelectorAll() {
      docQueried = true;
      return [];
    },
    addEventListener() {},
  };
  rt.shadowRoot = {
    querySelectorAll(sel) {
      return sel === 'a[download]' ? [fakeLink] : [];
    },
  };

  try {
    assert.equal(getPanelRoot(rt), rt.shadowRoot);
    registerBlobUrl('blob:https://www.bilibili.com/fake-1', 'demo.mp4', 1024, rt);
    // 模拟 11 分钟后到期
    const revoked = pokeExpiredBlobs(rt, Date.now() + 11 * 60_000);
    assert.equal(revoked, 1);
    assert.equal(docQueried, false); // 严禁跨出 Shadow DOM 查 document！
    assert.equal(fakeLink.dataset.expired, '1');
    assert.ok(fakeLink.textContent.includes('已过期'));
  } finally {
    revokeAllBlobsSync(rt);
    globalThis.document = origDoc;
  }
});

test('sweepLegacyCookies removes only bhx*/bhnm* legacy cookies with max-age=0 and keeps SESSDATA (P0-3)', () => {
  const writes = [];
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  const origDoc = globalThis.document;
  globalThis.document = {
    get cookie() {
      return 'SESSDATA=keep_login_token; bili_jct=csrf123; bhx9a8b7c=1; bhnm1=abc; bhopfs=1';
    },
    set cookie(v) {
      writes.push(v);
    },
  };

  try {
    const count = sweepLegacyCookies();
    assert.equal(count, 3);
    assert.ok(writes.every((w) => w.includes('max-age=0')));
    assert.ok(!writes.some((w) => w.includes('SESSDATA') || w.includes('bili_jct')));
    // 二次调用幂等跳过
    assert.equal(sweepLegacyCookies(), 0);
  } finally {
    globalThis.document = origDoc;
  }
});

test('Built page-state-adapter.js (<= 3.5 KB) uses one-time MessagePort handshake with strict origin/source check and zero DOM nonce', async () => {
  const adapterCode = fs.readFileSync(path.join(ROOT, 'bilibili-helper-page-adapter.js'), 'utf8');
  const bodyNoMap = adapterCode.replace(/\n\/\/# sourceMappingURL=[^\n]+\n?$/, '\n');
  assert.ok(Buffer.byteLength(bodyNoMap, 'utf8') <= 3584, `Adapter exceeded 3.5 KB: ${Buffer.byteLength(bodyNoMap, 'utf8')}B`);
  assert.equal(adapterCode.includes('data-internals'), false);

  const messageListeners = [];
  const historyCalls = [];
  const fakeWindow = {
    __INITIAL_STATE__: { videoData: { bvid: 'BV1port12345', title: 'Port Test' } },
    location: {
      hostname: 'www.bilibili.com',
      pathname: '/video/BV1port12345',
      origin: 'https://www.bilibili.com',
      href: 'https://www.bilibili.com/video/BV1port12345',
    },
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.push(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'message') {
        const i = messageListeners.indexOf(fn);
        if (i >= 0) messageListeners.splice(i, 1);
      }
    },
  };
  const fakeHistory = {
    pushState(_s, _t, url) {
      historyCalls.push(url);
      fakeWindow.location.href = `https://www.bilibili.com${url}`;
    },
    replaceState() {},
  };
  const fakeDoc = {
    getElementById(id) {
      if (id === '__NEXT_DATA__') return { textContent: JSON.stringify({ props: { pageProps: { ok: 1 } } }) };
      return null;
    },
  };
  function FakeXHR() {
    this._listeners = {};
  }
  FakeXHR.prototype.open = function (_m, u) { this._url = u; };
  FakeXHR.prototype.send = function () {};
  FakeXHR.prototype.addEventListener = function (type, fn) { this._listeners[type] = fn; };

  const sandbox = {
    globalThis: {},
    window: fakeWindow,
    location: fakeWindow.location,
    history: fakeHistory,
    document: fakeDoc,
    XMLHttpRequest: FakeXHR,
    URL,
    JSON,
    Number,
    String,
    Object,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(adapterCode, sandbox);
  assert.equal(messageListeners.length, 1);

  const mc = new MessageChannel();
  const received = [];
  let onMsgWake = null;
  mc.port1.onmessage = (ev) => {
    received.push(ev.data);
    onMsgWake?.();
  };
  const waitForTypes = (types, timeoutMs = 1000) =>
    new Promise((resolve) => {
      const check = () => types.every((t) => received.some((m) => m.type === t));
      if (check()) return resolve(true);
      const timer = setTimeout(() => { onMsgWake = null; resolve(false); }, timeoutMs);
      onMsgWake = () => {
        if (check()) {
          clearTimeout(timer);
          onMsgWake = null;
          resolve(true);
        }
      };
    });

  // 1) 伪造 origin 必须被拒绝，不消费端口也不解绑监听器
  messageListeners[0]({
    source: fakeWindow,
    origin: 'https://evil.example.com',
    data: { channel: PORT_INIT_CHANNEL },
    ports: [mc.port2],
  });
  assert.equal(messageListeners.length, 1);

  // 2) 伪造 source (iframe) 必须被拒绝
  messageListeners[0]({
    source: {},
    origin: 'https://www.bilibili.com',
    data: { channel: PORT_INIT_CHANNEL },
    ports: [mc.port2],
  });
  assert.equal(messageListeners.length, 1);

  // 3) 合法同源握手立即解绑 window.message 监听器并回传 ADAPTER_READY 快照
  messageListeners[0]({
    source: fakeWindow,
    origin: 'https://www.bilibili.com',
    data: { channel: PORT_INIT_CHANNEL },
    ports: [mc.port2],
  });
  assert.equal(messageListeners.length, 0, 'window message listener must be removed immediately after port transfer');

  // 4) 请求 GET_STATE 快照 + 触发 pushState 路由变更 + 触发 /playurl 只读 XHR 捕获
  mc.port1.postMessage({ type: 'GET_STATE', reqId: 'r1' });
  fakeHistory.pushState({}, '', '/video/BV1next99999');

  const xhr = new FakeXHR();
  xhr.open('GET', 'https://api.bilibili.com/pgc/player/web/playurl?cid=888&ep_id=999');
  xhr.responseURL = 'https://api.bilibili.com/pgc/player/web/playurl?cid=888&ep_id=999';
  xhr.responseType = '';
  xhr.responseText = JSON.stringify({ code: 0, result: { quality: 80, durl: [{ url: 'https://cdn.example/x.mp4' }] } });
  xhr.send();
  xhr._listeners.load?.();

  await waitForTypes(['ADAPTER_READY', 'STATE_REPLY', 'ROUTE_CHANGE', 'PLAYURL_CAPTURE']);
  mc.port1.close();
  mc.port2.close();

  const ready = received.find((m) => m.type === 'ADAPTER_READY');
  const reply = received.find((m) => m.type === 'STATE_REPLY' && m.reqId === 'r1');
  const routeEv = received.find((m) => m.type === 'ROUTE_CHANGE');
  const playEv = received.find((m) => m.type === 'PLAYURL_CAPTURE');

  assert.equal(ready?.snapshot?.initialState?.videoData?.bvid, 'BV1port12345');
  assert.equal(reply?.snapshot?.nextData?.props?.pageProps?.ok, 1);
  assert.equal(routeEv?.href, 'https://www.bilibili.com/video/BV1next99999');
  assert.equal(playEv?.payload?.cid, 888);
  assert.equal(playEv?.payload?.ep_id, 999);
});
