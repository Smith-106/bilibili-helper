// MAIN 只读状态适配层（<= 3.5 KB，零存储、零 DOM nonce）
(() => {
  'use strict';
  const g = /** @type {any} */ (window);
  if (g.__BH_PAGE_ADAPTER_READY__) return;
  g.__BH_PAGE_ADAPTER_READY__ = true;

  const INIT_CH = 'bh-port-init-v1';
  let port = null;
  let lastHref = location.href;

  const clone = (v) => {
    if (!v || typeof v !== 'object') return null;
    try { return JSON.parse(JSON.stringify(v)); } catch { return null; }
  };

  const snap = () => {
    let nextData = null;
    try {
      const el = document.getElementById('__NEXT_DATA__');
      if (el?.textContent) nextData = JSON.parse(el.textContent);
    } catch {}
    return {
      href: location.href,
      initialState: clone(g.__INITIAL_STATE__),
      hydrateData: clone(g.__PLAYURL_HYDRATE_DATA__),
      nextData,
    };
  };

  const onNav = () => {
    const cur = location.href;
    if (cur === lastHref) return;
    lastHref = cur;
    try { port?.postMessage({ type: 'ROUTE_CHANGE', href: cur }); } catch {}
  };

  const hookNav = () => {
    try {
      for (const k of ['pushState', 'replaceState']) {
        const orig = history[k];
        history[k] = function (...a) { const r = orig.apply(this, a); onNav(); return r; };
      }
    } catch {}
    window.addEventListener('popstate', onNav, { passive: true });
    window.addEventListener('hashchange', onNav, { passive: true });
    try { g.navigation?.addEventListener('navigatesuccess', onNav); } catch {}
  };

  const hookXhr = () => {
    try {
      const p = XMLHttpRequest.prototype;
      const oOpen = p.open;
      const oSend = p.send;
      p.open = function (m, u, ...r) {
        this['__bhU'] = typeof u === 'string' ? u : String(u || '');
        return oOpen.apply(this, [m, u, ...r]);
      };
      p.send = function (...a) {
        const u = this['__bhU'] || '';
        if (u.includes('/playurl')) {
          this.addEventListener('load', () => {
            if (!port || (this.responseType && this.responseType !== 'text')) return;
            try {
              const b = JSON.parse(this.responseText);
              const pl = b?.result ? b.result.video_info || b.result : b?.data;
              if (!pl || typeof pl !== 'object') return;
              const q = new URL(this.responseURL || u, location.href).searchParams;
              for (const k of ['avid', 'cid', 'ep_id']) if (q.get(k)) pl[k] = Number(q.get(k));
              if (q.get('bvid')) pl.bvid = String(q.get('bvid'));
              port.postMessage({ type: 'PLAYURL_CAPTURE', payload: clone(pl) });
            } catch {}
          }, { once: true, passive: true });
        }
        return oSend.apply(this, a);
      };
    } catch {}
  };

  function onInit(ev) {
    if (ev.source !== window || ev.origin !== location.origin) return;
    if (!ev.data || ev.data.channel !== INIT_CH || !ev.ports?.[0]) return;
    window.removeEventListener('message', onInit);
    port = ev.ports[0];
    port.onmessage = (m) => {
      if (m.data?.type === 'GET_STATE') {
        try { port?.postMessage({ type: 'STATE_REPLY', reqId: m.data.reqId || '', snapshot: snap() }); } catch {}
      }
    };
    hookNav();
    hookXhr();
    try { port.postMessage({ type: 'ADAPTER_READY', snapshot: snap() }); } catch {}
  }

  window.addEventListener('message', onInit);
})();
