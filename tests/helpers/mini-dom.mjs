// 零依赖轻量 DOM / Window / Chrome API / IndexedDB 仿真环境（供纯 Node 单元测试直接导入 UI / Bridge / Entry / Popup 模块）

export class MiniEvent {
  constructor(type, init = {}) {
    this.type = String(type);
    this.bubbles = init.bubbles !== false;
    this.cancelable = init.cancelable !== false;
    this.defaultPrevented = false;
    this.target = init.target || null;
    this.currentTarget = null;
    this.key = init.key || '';
    this.altKey = !!init.altKey;
    this.shiftKey = !!init.shiftKey;
    this.ctrlKey = !!init.ctrlKey;
    this.metaKey = !!init.metaKey;
    this.persisted = !!init.persisted;
    this.data = init.data;
    this.origin = init.origin || '';
    this.source = init.source || null;
    this.ports = init.ports || [];
    this._path = Array.isArray(init.path) ? init.path : null;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {}

  composedPath() {
    if (this._path) return this._path;
    const out = [];
    let cur = this.target;
    while (cur) {
      out.push(cur);
      cur = cur.parentNode || cur.host || null;
    }
    return out;
  }
}

class MiniEventTarget {
  constructor() {
    /** @type {Map<string, Array<{ fn: Function, once: boolean }>>} */
    this._listeners = new Map();
  }

  addEventListener(type, fn, opts = false) {
    if (typeof fn !== 'function') return;
    const once = typeof opts === 'object' ? !!opts?.once : false;
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push({ fn, once });
  }

  removeEventListener(type, fn) {
    const arr = this._listeners.get(type);
    if (!arr) return;
    this._listeners.set(type, arr.filter((l) => l.fn !== fn));
  }

  _invokeListeners(type, ev) {
    const arr = this._listeners.get(type);
    if (!arr || arr.length === 0) return;
    const snap = [...arr];
    for (const item of snap) {
      if (item.once) this.removeEventListener(type, item.fn);
      ev.currentTarget = this;
      item.fn.call(this, ev);
    }
  }

  dispatchEvent(ev) {
    const event = ev instanceof MiniEvent ? ev : new MiniEvent(ev?.type || 'event', ev);
    if (!event.target) event.target = this;
    this._invokeListeners(event.type, event);
    if (event.bubbles) {
      let p = this.parentNode;
      while (p) {
        p._invokeListeners(event.type, event);
        p = p.parentNode;
      }
    }
    return !event.defaultPrevented;
  }
}

function camelToDash(prop) {
  return String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

function dashToCamel(attr) {
  return String(attr).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

export class MiniTextNode extends MiniEventTarget {
  constructor(text, doc) {
    super();
    this.nodeType = 3;
    this.nodeValue = String(text ?? '');
    this.ownerDocument = doc;
    this.parentNode = null;
  }

  get textContent() {
    return this.nodeValue;
  }

  set textContent(v) {
    this.nodeValue = String(v ?? '');
  }

  getRootNode() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur;
  }
}

function matchesSimpleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  const s = sel.trim();
  if (!s) return false;
  if (s === '*') return true;

  // 支持 tag#id.cls1.cls2[attr="val"] / [attr] / :first-child
  let rest = s;
  let needFirstChild = false;
  if (rest.endsWith(':first-child')) {
    needFirstChild = true;
    rest = rest.slice(0, -':first-child'.length);
  }
  if (needFirstChild) {
    const siblings = el.parentNode?.children || [];
    if (siblings[0] !== el) return false;
  }

  const attrMatches = [];
  rest = rest.replace(/\[([^\]]+)\]/g, (_, body) => {
    const eqIdx = body.indexOf('=');
    if (eqIdx >= 0) {
      const k = body.slice(0, eqIdx).trim();
      const v = body.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      attrMatches.push([k, v]);
    } else {
      attrMatches.push([body.trim(), null]);
    }
    return '';
  });

  for (const [k, v] of attrMatches) {
    const got = el.getAttribute(k);
    if (got == null) return false;
    if (v != null && got !== v) return false;
  }

  const classes = [];
  rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_, cls) => {
    classes.push(cls);
    return '';
  });
  for (const cls of classes) {
    if (!el.classList.contains(cls)) return false;
  }

  let idNeed = null;
  rest = rest.replace(/#([a-zA-Z0-9_-]+)/g, (_, id) => {
    idNeed = id;
    return '';
  });
  if (idNeed != null && el.id !== idNeed) return false;

  const tagNeed = rest.trim().toLowerCase();
  if (tagNeed && el.tagName.toLowerCase() !== tagNeed) return false;
  return true;
}

function matchesSelector(el, selector) {
  const parts = String(selector || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    const tokens = part.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    if (!matchesSimpleSelector(el, tokens[tokens.length - 1])) continue;
    if (tokens.length === 1) return true;
    let cur = el.parentNode;
    let ti = tokens.length - 2;
    while (cur && cur.nodeType === 1 && ti >= 0) {
      if (matchesSimpleSelector(cur, tokens[ti])) ti--;
      cur = cur.parentNode;
    }
    if (ti < 0) return true;
  }
  return false;
}

export class MiniElement extends MiniEventTarget {
  constructor(tag, doc) {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.parentNode = null;
    this.childNodes = [];
    this._attrs = new Map();
    this._shadow = null;
    this.shadowRoot = null;
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.selected = false;
    this.readOnly = false;
    this.hidden = false;
    this.isContentEditable = false;
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.scrollHeight = 100;
    this.files = null;
    this._clickedCount = 0;

    const self = this;
    this.dataset = new Proxy(
      {},
      {
        get(_t, prop) {
          if (typeof prop !== 'string') return undefined;
          const v = self._attrs.get(`data-${camelToDash(prop)}`);
          return v == null ? undefined : v;
        },
        set(_t, prop, val) {
          if (typeof prop === 'string') {
            self.setAttribute(`data-${camelToDash(prop)}`, String(val));
          }
          return true;
        },
        ownKeys() {
          const keys = [];
          for (const k of self._attrs.keys()) {
            if (k.startsWith('data-')) keys.push(dashToCamel(k.slice(5)));
          }
          return keys;
        },
        getOwnPropertyDescriptor(_t, prop) {
          const v = typeof prop === 'string' ? self._attrs.get(`data-${camelToDash(prop)}`) : undefined;
          return v != null ? { configurable: true, enumerable: true, value: v } : undefined;
        },
      }
    );

    this.style = new Proxy(
      {},
      {
        get(target, prop) {
          return target[prop] ?? '';
        },
        set(target, prop, val) {
          target[prop] = val;
          return true;
        },
      }
    );

    this.classList = {
      add(...names) {
        const set = new Set((self.getAttribute('class') || '').split(/\s+/).filter(Boolean));
        for (const n of names) if (n) set.add(n);
        self.setAttribute('class', [...set].join(' '));
      },
      remove(...names) {
        const set = new Set((self.getAttribute('class') || '').split(/\s+/).filter(Boolean));
        for (const n of names) set.delete(n);
        self.setAttribute('class', [...set].join(' '));
      },
      toggle(name, force) {
        const has = this.contains(name);
        const next = force != null ? !!force : !has;
        if (next) this.add(name);
        else this.remove(name);
        return next;
      },
      contains(name) {
        return (self.getAttribute('class') || '').split(/\s+/).filter(Boolean).includes(name);
      },
    };
  }

  get id() {
    return this._attrs.get('id') || '';
  }

  set id(v) {
    this.setAttribute('id', String(v ?? ''));
  }

  get className() {
    return this._attrs.get('class') || '';
  }

  set className(v) {
    this.setAttribute('class', String(v ?? ''));
  }

  get href() {
    return this._attrs.get('href') || '';
  }

  set href(v) {
    this.setAttribute('href', String(v ?? ''));
  }

  get download() {
    return this._attrs.get('download') || '';
  }

  set download(v) {
    this.setAttribute('download', String(v ?? ''));
  }

  get src() {
    return this._attrs.get('src') || '';
  }

  set src(v) {
    this.setAttribute('src', String(v ?? ''));
  }

  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  get firstChild() {
    return this.childNodes[0] || null;
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    const str = String(v ?? '');
    if (str) {
      const tn = new MiniTextNode(str, this.ownerDocument);
      tn.parentNode = this;
      this.childNodes.push(tn);
    }
  }

  getAttribute(name) {
    const k = String(name).toLowerCase();
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }

  setAttribute(name, val) {
    const k = String(name).toLowerCase();
    this._attrs.set(k, String(val));
    if (k === 'disabled') this.disabled = true;
    if (k === 'checked') this.checked = true;
    if (k === 'readonly') this.readOnly = true;
  }

  removeAttribute(name) {
    const k = String(name).toLowerCase();
    this._attrs.delete(k);
    if (k === 'disabled') this.disabled = false;
    if (k === 'checked') this.checked = false;
    if (k === 'readonly') this.readOnly = false;
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    } else if (child.parentNode === this) {
      this.childNodes = this.childNodes.filter((n) => n !== child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    if (idx < 0) return this.appendChild(child);
    child.parentNode = this;
    this.childNodes.splice(idx, 0, child);
    return child;
  }

  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  replaceChildren(...nodes) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    for (const n of nodes) this.appendChild(n);
  }

  attachShadow({ mode = 'open' } = {}) {
    const sr = new MiniShadowRoot(this, this.ownerDocument, mode);
    this._shadow = sr;
    this.shadowRoot = mode === 'open' ? sr : null;
    return sr;
  }

  getRootNode() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur;
  }

  focus() {
    const root = this.getRootNode();
    if (root && typeof root === 'object') {
      root.activeElement = this;
    }
    if (this.ownerDocument && root === this.ownerDocument) {
      this.ownerDocument.activeElement = this;
    }
  }

  click() {
    this._clickedCount++;
    this.dispatchEvent(new MiniEvent('click', { bubbles: true, target: this }));
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const ch of node.childNodes || []) {
        if (ch.nodeType === 1) {
          if (matchesSelector(ch, selector)) out.push(ch);
          walk(ch);
        }
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  getElementById(id) {
    const walk = (node) => {
      for (const ch of node.childNodes || []) {
        if (ch.nodeType === 1) {
          if (ch.id === id) return ch;
          const found = walk(ch);
          if (found) return found;
        }
      }
      return null;
    };
    return walk(this);
  }
}

export class MiniShadowRoot extends MiniElement {
  constructor(host, doc, mode) {
    super('#shadow-root', doc);
    this.nodeType = 11;
    this.host = host;
    this.mode = mode;
    this.activeElement = null;
  }
}

export class MiniDocument extends MiniEventTarget {
  constructor() {
    super();
    this.nodeType = 9;
    this.readyState = 'complete';
    this.title = '测试视频_哔哩哔哩_bilibili';
    this.activeElement = null;
    this._cookieMap = new Map();
    this.documentElement = new MiniElement('html', this);
    this.documentElement.parentNode = this;
    this.head = new MiniElement('head', this);
    this.body = new MiniElement('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.childNodes = [this.documentElement];
  }

  get cookie() {
    return [...this._cookieMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  set cookie(str) {
    const parts = String(str || '').split(';').map((s) => s.trim());
    const [nameVal, ...rest] = parts;
    const eq = nameVal.indexOf('=');
    if (eq < 0) return;
    const name = nameVal.slice(0, eq).trim();
    const val = nameVal.slice(eq + 1).trim();
    const isDelete = rest.some((r) => /^max-age\s*=\s*0$/i.test(r));
    if (isDelete) this._cookieMap.delete(name);
    else this._cookieMap.set(name, val);
  }

  createElement(tag) {
    return new MiniElement(tag, this);
  }

  createTextNode(text) {
    return new MiniTextNode(text, this);
  }

  getElementById(id) {
    return this.documentElement.getElementById(id);
  }

  querySelector(sel) {
    return this.documentElement.querySelector(sel);
  }

  querySelectorAll(sel) {
    return this.documentElement.querySelectorAll(sel);
  }
}

export function createMemoryStorage() {
  const map = new Map();
  let failOnSet = null;
  return {
    _map: map,
    _setFailOnSet(fn) {
      failOnSet = fn;
    },
    get length() {
      return map.size;
    },
    key(i) {
      return [...map.keys()][i] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (failOnSet) failOnSet(k, String(v));
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
  };
}

export function createMemoryIndexedDB() {
  const stores = new Map();
  const getStore = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  let forceError = false;
  return {
    _stores: stores,
    _setForceError(flag) {
      forceError = !!flag;
    },
    open(_name, _ver) {
      const req = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        if (forceError) {
          req.onerror?.(new Error('idb open error'));
          return;
        }
        const db = {
          objectStoreNames: {
            contains(s) {
              return stores.has(s);
            },
          },
          createObjectStore(s) {
            return getStore(s);
          },
          close() {},
          transaction(storeName, _mode) {
            const kv = getStore(storeName);
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                return {
                  get(key) {
                    const g = { result: kv.has(key) ? kv.get(key) : undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => g.onsuccess?.());
                    return g;
                  },
                  put(val, key) {
                    kv.set(key, val);
                    queueMicrotask(() => tx.oncomplete?.());
                  },
                  delete(key) {
                    kv.delete(key);
                    queueMicrotask(() => tx.oncomplete?.());
                  },
                };
              },
            };
            return tx;
          },
        };
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

export function createFakeChrome() {
  const store = {};
  const storageListeners = [];
  const runtimeListeners = [];
  let activeTabs = [{ id: 101, url: 'https://www.bilibili.com/video/BV1test00001', title: '测试视频' }];
  let lastError = null;
  const createdTabs = [];

  const api = {
    _store: store,
    _createdTabs: createdTabs,
    _setActiveTabs(tabs) {
      activeTabs = tabs;
    },
    _setLastError(msg) {
      lastError = msg ? { message: msg } : null;
    },
    _triggerStorageChange(changes, area = 'local') {
      for (const fn of storageListeners) fn(changes, area);
    },
    _dispatchRuntimeMessage(msg) {
      let replied = null;
      for (const fn of runtimeListeners) {
        fn(msg, {}, (resp) => {
          replied = resp;
        });
      }
      return replied;
    },
    runtime: {
      get lastError() {
        return lastError;
      },
      getURL(p = '') {
        return `chrome-extension://testid/${p}`;
      },
      getManifest() {
        return { version: '4.0.0' };
      },
      onMessage: {
        addListener(fn) {
          runtimeListeners.push(fn);
        },
      },
    },
    storage: {
      local: {
        get(keys, cb) {
          const list = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of list) out[k] = store[k];
          if (typeof cb === 'function') {
            cb(out);
            return;
          }
          return Promise.resolve(out);
        },
        set(obj, cb) {
          Object.assign(store, obj);
          if (typeof cb === 'function') cb();
          return Promise.resolve();
        },
      },
      onChanged: {
        addListener(fn) {
          storageListeners.push(fn);
        },
      },
    },
    tabs: {
      async query() {
        return activeTabs;
      },
      sendMessage(_tabId, msg, cb) {
        const res = api._dispatchRuntimeMessage(msg);
        if (typeof cb === 'function') cb(res);
      },
      create(opts) {
        createdTabs.push(opts);
        return Promise.resolve({ id: 999, ...opts });
      },
    },
  };
  return api;
}

export function installMiniDomEnv(urlStr = 'https://www.bilibili.com/video/BV1test00001') {
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    history: globalThis.history,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    indexedDB: globalThis.indexedDB,
    chrome: globalThis.chrome,
    HTMLElement: globalThis.HTMLElement,
    customElements: globalThis.customElements,
    MutationObserver: globalThis.MutationObserver,
    XMLHttpRequest: globalThis.XMLHttpRequest,
    fetch: globalThis.fetch,
    navigatorDesc: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  const doc = new MiniDocument();
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();
  const idb = createMemoryIndexedDB();
  const chromeMock = createFakeChrome();
  const definedEls = new Map();
  let curUrl = new URL(urlStr);

  const loc = {
    get href() {
      return curUrl.href;
    },
    set href(v) {
      curUrl = new URL(v, curUrl.href);
    },
    get origin() {
      return curUrl.origin;
    },
    get hostname() {
      return curUrl.hostname;
    },
    get pathname() {
      return curUrl.pathname;
    },
    get search() {
      return curUrl.search;
    },
    get hash() {
      return curUrl.hash;
    },
    _replacedTo: null,
    replace(next) {
      this._replacedTo = String(next);
      curUrl = new URL(next, curUrl.href);
    },
    _setUrl(next) {
      curUrl = new URL(next);
    },
  };

  const hist = {
    pushState(_s, _t, u) {
      if (u) curUrl = new URL(u, curUrl.href);
    },
    replaceState(_s, _t, u) {
      if (u) curUrl = new URL(u, curUrl.href);
    },
  };

  const navTarget = new MiniEventTarget();

  class FakeXHR extends MiniEventTarget {
    constructor() {
      super();
      this.responseType = '';
      this.responseText = '';
      this.responseURL = '';
      this.status = 200;
    }
    open(method, url) {
      this._method = method;
      this._url = url;
      this.responseURL = new URL(url, loc.href).href;
    }
    send() {}
    _emitLoad(text, responseURL = null, responseType = '') {
      if (responseURL) this.responseURL = responseURL;
      this.responseType = responseType;
      this.responseText = text;
      this.dispatchEvent(new MiniEvent('load', { bubbles: false, target: this }));
    }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      this.target = null;
      FakeMutationObserver._instances.push(this);
    }
    observe(target) {
      this.target = target;
    }
    disconnect() {
      this.disconnected = true;
    }
    _trigger() {
      this.cb([], this);
    }
  }
  FakeMutationObserver._instances = [];

  const win = new MiniEventTarget();
  Object.assign(win, {
    document: doc,
    location: loc,
    history: hist,
    navigation: navTarget,
    localStorage: ls,
    sessionStorage: ss,
    XMLHttpRequest: FakeXHR,
    fetch: async () => ({ ok: true, status: 200, text: async () => '', json: async () => ({ code: 0, data: {} }), headers: new Headers() }),
    confirm: () => true,
    postMessage(data, targetOrigin, transfer = []) {
      const origin = targetOrigin === '*' ? loc.origin : targetOrigin;
      const ev = new MiniEvent('message', {
        bubbles: false,
        data,
        origin,
        source: win,
        ports: transfer,
      });
      win.dispatchEvent(ev);
    },
  });

  const clipboardWrites = [];
  const navMock = {
    userAgent: 'Mozilla/5.0 Test',
    clipboard: {
      async writeText(t) {
        clipboardWrites.push(String(t));
      },
    },
  };

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.location = loc;
  globalThis.history = hist;
  globalThis.localStorage = ls;
  globalThis.sessionStorage = ss;
  globalThis.indexedDB = idb;
  globalThis.chrome = chromeMock;
  globalThis.HTMLElement = MiniElement;
  globalThis.customElements = {
    get: (n) => definedEls.get(n),
    define: (n, c) => definedEls.set(n, c),
  };
  globalThis.MutationObserver = FakeMutationObserver;
  globalThis.XMLHttpRequest = FakeXHR;
  Object.defineProperty(globalThis, 'navigator', { value: navMock, configurable: true, writable: true });

  let blobSeq = 1;
  const createdBlobUrls = [];
  const revokedBlobUrls = [];
  URL.createObjectURL = () => {
    const u = `blob:https://www.bilibili.com/mock-${blobSeq++}`;
    createdBlobUrls.push(u);
    return u;
  };
  URL.revokeObjectURL = (u) => {
    revokedBlobUrls.push(u);
  };

  return {
    win,
    doc,
    loc,
    hist,
    ls,
    ss,
    idb,
    chrome: chromeMock,
    clipboardWrites,
    createdBlobUrls,
    revokedBlobUrls,
    FakeXHR,
    FakeMutationObserver,
    restore() {
      globalThis.window = prev.window;
      globalThis.document = prev.document;
      globalThis.location = prev.location;
      globalThis.history = prev.history;
      globalThis.localStorage = prev.localStorage;
      globalThis.sessionStorage = prev.sessionStorage;
      globalThis.indexedDB = prev.indexedDB;
      globalThis.chrome = prev.chrome;
      globalThis.HTMLElement = prev.HTMLElement;
      globalThis.customElements = prev.customElements;
      globalThis.MutationObserver = prev.MutationObserver;
      globalThis.XMLHttpRequest = prev.XMLHttpRequest;
      globalThis.fetch = prev.fetch;
      if (prev.navigatorDesc) {
        Object.defineProperty(globalThis, 'navigator', prev.navigatorDesc);
      }
      URL.createObjectURL = prev.createObjectURL;
      URL.revokeObjectURL = prev.revokeObjectURL;
    },
  };
}
