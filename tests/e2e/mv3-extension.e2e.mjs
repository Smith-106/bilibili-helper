#!/usr/bin/env node
// tests/e2e/mv3-extension.e2e.mjs — Real Chromium MV3 Unpacked Extension E2E + WCAG 2.1 AA (axe-core) Suite
// 覆盖：6 大路由挂载、MAIN 世界零穿透隔离、焦点与滚动保持、Roving Tabindex 键盘导航、
//       面板作用域 Escape、网页全屏自动隐藏、Popup 9 项偏好与主题实时联动、
//       IndexedDB 断点刷新恢复、Closed Shadow DOM 面板与 Popup Light/Dark 双主题 axe-core 审计。

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BUILD_SCRIPT = path.join(ROOT, 'scripts/build.mjs');
const CONTENT_BUNDLE = path.join(ROOT, 'bilibili-helper-content-script.js');
const AXE_MIN_PATH = path.join(ROOT, 'node_modules/axe-core/axe.min.js');
const EXT_NAME = 'bilibili哔哩哔哩下载助手';
const HOST_ID = 'bilibili-helper-host';

const AXE_RUN_OPTS = {
  runOnly: {
    type: 'tag',
    values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  },
};

// ============================================================================
// 1. 浏览器二进制探测（优先支持 --load-extension 的 Chromium for Testing，再回退系统 Chrome/Chromium）
// ============================================================================

function findPlaywrightCachedChromium() {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : '',
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
  ].filter(Boolean);

  const candidates = [];
  for (const base of roots) {
    if (!fs.existsSync(base)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(base, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || !/^chromium-\d+$/.test(ent.name)) continue;
      const rev = Number(ent.name.replace('chromium-', '')) || 0;
      const dir = path.join(base, ent.name);
      const relPaths = [
        'chrome-win64/chrome.exe',
        'chrome-win/chrome.exe',
        'chrome-linux/chrome',
        'chrome-linux64/chrome',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
      ];
      for (const rel of relPaths) {
        const full = path.join(dir, rel);
        if (fs.existsSync(full)) {
          candidates.push({ rev, path: full });
          break;
        }
      }
    }
  }
  candidates.sort((a, b) => b.rev - a.rev);
  return candidates[0]?.path || null;
}

function detectChromeExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }

  try {
    const pwBundled = chromium.executablePath();
    if (pwBundled && fs.existsSync(pwBundled)) {
      return pwBundled;
    }
  } catch {}

  const pwCached = findPlaywrightCachedChromium();
  if (pwCached) {
    return pwCached;
  }

  const systemCandidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const p of systemCandidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

// ============================================================================
// 2. 确定性零外网 Fixture 与 API Mock 构造器
// ============================================================================

function makeDashPayload(prefix = 'vid') {
  return {
    quality: 80,
    format: 'hdflv2',
    timelength: 180000,
    accept_quality: [112, 80, 64],
    accept_description: ['1080P+ 高码率', '1080P 高清', '720P 高清'],
    video_codecid: 7,
    dash: {
      duration: 180,
      video: [
        {
          id: 112,
          codecid: 7,
          codecs: 'avc1.640032',
          width: 1920,
          height: 1080,
          frameRate: '60',
          bandwidth: 6000000,
          baseUrl: `https://upos-e2e.bilivideo.com/${prefix}_112_avc.m4s`,
          backupUrl: [`https://upos-bk.bilivideo.com/${prefix}_112_avc.m4s`],
        },
        {
          id: 80,
          codecid: 7,
          codecs: 'avc1.640028',
          width: 1920,
          height: 1080,
          frameRate: '30',
          bandwidth: 3200000,
          baseUrl: `https://upos-e2e.bilivideo.com/${prefix}_80_avc.m4s`,
          backupUrl: [`https://upos-bk.bilivideo.com/${prefix}_80_avc.m4s`],
        },
        {
          id: 80,
          codecid: 12,
          codecs: 'hev1.1.6.L120.90',
          width: 1920,
          height: 1080,
          frameRate: '30',
          bandwidth: 2400000,
          baseUrl: `https://upos-e2e.bilivideo.com/${prefix}_80_hevc.m4s`,
          backupUrl: [],
        },
        {
          id: 64,
          codecid: 7,
          codecs: 'avc1.64001f',
          width: 1280,
          height: 720,
          frameRate: '30',
          bandwidth: 1500000,
          baseUrl: `https://upos-e2e.bilivideo.com/${prefix}_64_avc.m4s`,
          backupUrl: [],
        },
      ],
      audio: [
        {
          id: 30280,
          codecs: 'mp4a.40.2',
          bandwidth: 192000,
          baseUrl: `https://upos-e2e.bilivideo.com/${prefix}_audio_192.m4s`,
          backupUrl: [`https://upos-bk.bilivideo.com/${prefix}_audio_192.m4s`],
        },
        {
          id: 30232,
          codecs: 'mp4a.40.2',
          bandwidth: 132000,
          baseUrl: `https://upos-e2e.bilivideo.com/${prefix}_audio_132.m4s`,
          backupUrl: [],
        },
      ],
      flac: {
        audio: {
          id: 30251,
          codecs: 'fLaC',
          bandwidth: 960000,
          baseUrl: `https://upos-e2e.bilivideo.com/${prefix}_audio_flac.m4s`,
          backupUrl: [],
        },
      },
    },
  };
}

function buildHtmlFixture({ title, initialState = null, hydrateData = null, includePlayer = true }) {
  const scripts = [];
  if (initialState) {
    scripts.push(`<script>window.__INITIAL_STATE__=${JSON.stringify(initialState)}</script>`);
  }
  if (hydrateData) {
    scripts.push(`<script>window.__PLAYURL_HYDRATE_DATA__=${JSON.stringify(hydrateData)}</script>`);
  }
  const playerHtml = includePlayer
    ? `<div id="player-wrap"><div class="bpx-player-ctrl-quality-menu"><div class="bpx-state-active" data-value="80">1080P 高清</div></div></div>`
    : `<div id="player-wrap"></div>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  ${scripts.join('\n  ')}
</head>
<body>
  <main>
    <h1>${title}</h1>
    <button id="host-focus-btn" type="button">宿主页面焦点测试按钮</button>
    ${playerHtml}
  </main>
</body>
</html>`;
}

const VIDEO_INITIAL_STATE = {
  user: { isLogin: true, mid: 88888 },
  videoData: {
    aid: 100001,
    bvid: 'BV1E2Etest001',
    cid: 200001,
    title: 'E2E 零信任多P架构演练视频',
    pic: 'https://i0.hdslb.com/bfs/archive/e2e_cover.jpg',
    owner: { mid: 10001, name: '测试UP主' },
    pages: Array.from({ length: 20 }, (_, i) => ({
      cid: 200001 + i,
      page: i + 1,
      part: `第${i + 1}集 章节演练`,
    })),
  },
};

const BANGUMI_STATE = {
  h1Title: 'E2E测试番剧 第1话 零信任启航',
  mediaInfo: {
    season_id: 9001,
    title: 'E2E测试番剧',
    cover: 'https://i0.hdslb.com/bfs/bangumi/e2e_bg.jpg',
  },
  epInfo: {
    id: 123456,
    ep_id: 123456,
    aid: 300001,
    bvid: 'BV1BGtest001',
    cid: 400001,
    title: '第1话',
    long_title: '零信任启航',
  },
  epList: [
    { id: 123456, ep_id: 123456, aid: 300001, bvid: 'BV1BGtest001', cid: 400001, title: '第1话', long_title: '零信任启航', badge: '' },
    { id: 123457, ep_id: 123457, aid: 300002, bvid: 'BV1BGtest002', cid: 400002, title: '第2话', long_title: '无损封装', badge: '' },
    { id: 123458, ep_id: 123458, aid: 300003, bvid: 'BV1BGtest003', cid: 400003, title: 'PV', long_title: '先导预告', badge: '预告' },
  ],
};

function corsHeaders(req, contentType = 'application/json; charset=utf-8') {
  const origin = req.headers()['origin'] || 'https://www.bilibili.com';
  return {
    'content-type': contentType,
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': '*',
  };
}

async function installZeroNetworkMocks(context) {
  // 1) B 站 API Mock（零签名 legacy 端点）
  await context.route('https://api.bilibili.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders(req, 'text/plain') });
      return;
    }
    const url = new URL(req.url());
    const pathname = url.pathname;
    let body = { code: 0, data: {} };

    if (pathname === '/x/player/playurl') {
      body = { code: 0, message: '0', data: makeDashPayload('ugc') };
    } else if (pathname === '/pgc/player/web/playurl') {
      body = { code: 0, message: 'success', result: { video_info: makeDashPayload('bg') } };
    } else if (pathname === '/x/v3/fav/resource/list') {
      body = {
        code: 0,
        data: {
          info: { title: 'E2E 公开收藏夹', media_count: 3 },
          has_more: false,
          medias: [
            { id: 50001, bvid: 'BV1FAV000001', title: '收藏夹测试视频 1', upper: { name: 'UP甲' } },
            { id: 50002, bvid: 'BV1FAV000002', title: '收藏夹测试视频 2', upper: { name: 'UP乙' } },
            { id: 50003, bvid: 'BV1FAV000003', title: '收藏夹测试视频 3', upper: { name: 'UP丙' } },
          ],
        },
      };
    } else if (pathname === '/x/v2/history/toview/web') {
      body = {
        code: 0,
        data: {
          count: 3,
          list: [
            { aid: 60001, bvid: 'BV1TV000001', cid: 61001, title: '稍后再看测试 1', owner: { name: 'UP一' } },
            { aid: 60002, bvid: 'BV1TV000002', cid: 61002, title: '稍后再看测试 2', owner: { name: 'UP二' } },
            { aid: 60003, bvid: 'BV1TV000003', cid: 61003, title: '稍后再看测试 3', owner: { name: 'UP三' } },
          ],
        },
      };
    } else if (pathname === '/pugv/view/web/season') {
      body = {
        code: 0,
        data: {
          season_id: 555,
          title: 'E2E 课堂实战课程',
          up_info: { uname: '架构讲师' },
          episodes: [
            { id: 55501, aid: 70001, cid: 80001, index: 1, title: '第1讲 隔离边界设计', status: 1 },
            { id: 55502, aid: 70002, cid: 80002, index: 2, title: '第2讲 无损封装实现', status: 1 },
          ],
        },
      };
    } else if (pathname === '/pugv/player/web/playurl') {
      body = { code: 0, message: 'success', data: makeDashPayload('cheese') };
    } else if (pathname === '/x/space/arc/search') {
      body = {
        code: 0,
        data: {
          page: { count: 3, pn: 1, ps: 30 },
          list: {
            vlist: [
              { aid: 90001, bvid: 'BV1SP000001', title: '空间投稿 1' },
              { aid: 90002, bvid: 'BV1SP000002', title: '空间投稿 2' },
              { aid: 90003, bvid: 'BV1SP000003', title: '空间投稿 3' },
            ],
          },
        },
      };
    } else if (pathname === '/x/player/pagelist') {
      body = {
        code: 0,
        data: [{ cid: 200001, page: 1, part: 'P1' }],
      };
    }

    await route.fulfill({
      status: 200,
      headers: corsHeaders(req),
      body: JSON.stringify(body),
    });
  });

  // 2) 静态资源 / 封面图 Mock
  await context.route('https://*.hdslb.com/**', async (route) => {
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    await route.fulfill({ status: 200, contentType: 'image/png', body: png1x1 });
  });

  // 3) 六大 B 站页面 HTML 路由 Mock
  await context.route('https://*.bilibili.com/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.hostname === 'api.bilibili.com') {
      await route.fallback();
      return;
    }

    const host = url.hostname;
    const p = url.pathname;
    let html = '';

    if (host === 'space.bilibili.com') {
      html = buildHtmlFixture({
        title: '测试UP主的个人空间 - 哔哩哔哩',
        includePlayer: false,
      });
    } else if (p.startsWith('/video/')) {
      html = buildHtmlFixture({
        title: 'E2E 零信任多P架构演练视频 - 哔哩哔哩',
        initialState: VIDEO_INITIAL_STATE,
        includePlayer: true,
      });
    } else if (p.startsWith('/bangumi/play/')) {
      html = buildHtmlFixture({
        title: 'E2E测试番剧 第1话 - 哔哩哔哩',
        initialState: BANGUMI_STATE,
        hydrateData: BANGUMI_STATE,
        includePlayer: true,
      });
    } else if (p.startsWith('/medialist/play/') || p.startsWith('/list/ml')) {
      html = buildHtmlFixture({
        title: 'E2E 公开收藏夹 - 哔哩哔哩',
        includePlayer: false,
      });
    } else if (p.startsWith('/list/watchlater') || p.startsWith('/watchlater')) {
      html = buildHtmlFixture({
        title: '稍后再看 - 哔哩哔哩',
        includePlayer: false,
      });
    } else if (p.startsWith('/cheese/play/')) {
      html = buildHtmlFixture({
        title: 'E2E 课堂实战课程 - 哔哩哔哩课堂',
        includePlayer: true,
      });
    } else {
      html = buildHtmlFixture({
        title: '哔哩哔哩 (゜-゜)つロ 干杯~',
        includePlayer: false,
      });
    }

    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: html,
    });
  });
}

// ============================================================================
// 3. CDP Isolated World 追踪与评估器
// ============================================================================

async function createIsolatedWorldBridge(context, page) {
  const cdp = await context.newCDPSession(page);
  const contexts = new Map();
  const exceptions = [];

  cdp.on('Runtime.executionContextCreated', (ev) => {
    contexts.set(ev.context.id, {
      id: ev.context.id,
      name: ev.context.name || '',
      origin: ev.context.origin || '',
      type: ev.context.auxData?.type || '',
      frameId: ev.context.auxData?.frameId || '',
    });
  });

  cdp.on('Runtime.executionContextDestroyed', (ev) => {
    contexts.delete(ev.executionContextId);
  });

  cdp.on('Runtime.executionContextsCleared', () => {
    contexts.clear();
  });

  cdp.on('Runtime.exceptionThrown', (ev) => {
    const desc =
      ev.exceptionDetails?.exception?.description ||
      ev.exceptionDetails?.text ||
      'unknown CDP exception';
    exceptions.push(desc);
  });

  await cdp.send('Runtime.enable');

  async function findExtensionContextId() {
    const candidates = [...contexts.values()].filter(
      (c) => c.type === 'isolated' && !c.name.startsWith('__playwright')
    );
    // 优先匹配扩展 origin 或名称
    candidates.sort((a, b) => {
      const aScore = (a.origin.startsWith('chrome-extension://') ? 2 : 0) + (a.name === EXT_NAME ? 1 : 0);
      const bScore = (b.origin.startsWith('chrome-extension://') ? 2 : 0) + (b.name === EXT_NAME ? 1 : 0);
      return bScore - aScore;
    });
    for (const c of candidates) {
      try {
        const res = await cdp.send('Runtime.evaluate', {
          contextId: c.id,
          expression: 'typeof globalThis.__BH_TEST_PANEL_ROOT__ !== "undefined"',
          returnByValue: true,
        });
        if (!res.exceptionDetails && res.result?.value === true) {
          return c.id;
        }
      } catch {}
    }
    return null;
  }

  async function waitForPanelReady(timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ctxId = await findExtensionContextId();
      if (ctxId != null) {
        try {
          const check = await cdp.send('Runtime.evaluate', {
            contextId: ctxId,
            expression: 'Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.getElementById?.("bh-panel"))',
            returnByValue: true,
          });
          if (!check.exceptionDetails && check.result?.value === true) {
            return ctxId;
          }
        } catch {}
      }
      await page.waitForTimeout(80);
    }
    const worldList = [...contexts.values()].map((c) => `${c.id}:${c.type}:${c.name}:${c.origin}`).join(', ');
    const excMsg = exceptions.length ? ` | CDP exceptions: ${exceptions.slice(-3).join(' ; ')}` : '';
    throw new Error(`Timed out waiting for Closed Shadow DOM panel in Isolated World (worlds=[${worldList}])${excMsg}`);
  }

  async function evalIso(expression, { contextId = null } = {}) {
    const id = contextId ?? (await waitForPanelReady());
    const res = await cdp.send('Runtime.evaluate', {
      contextId: id,
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Runtime.evaluate failed';
      throw new Error(`Isolated World evaluation failed: ${desc}`);
    }
    return res.result?.value;
  }

  async function waitForIsoCondition(predicateExpr, timeoutMs = 6000, label = 'condition') {
    const deadline = Date.now() + timeoutMs;
    let lastVal = null;
    while (Date.now() < deadline) {
      try {
        const ctxId = await findExtensionContextId();
        if (ctxId != null) {
          lastVal = await evalIso(predicateExpr, { contextId: ctxId });
          if (lastVal) return lastVal;
        }
      } catch {}
      await page.waitForTimeout(60);
    }
    throw new Error(`Timed out waiting for Isolated World ${label} (last=${JSON.stringify(lastVal)})`);
  }

  return {
    cdp,
    exceptions,
    waitForPanelReady,
    evalIso,
    waitForIsoCondition,
  };
}

// ============================================================================
// 4. axe-core 审计工具（Closed Shadow DOM 实机样式审计 & Extension Popup CSP-Safe 审计）
// ============================================================================

async function runAxeOnClosedPanel(iso, axeSource, theme) {
  const ctxId = await iso.waitForPanelReady();

  // 设置面板主题并等待宿主属性生效
  await iso.evalIso(
    `(() => {
      const root = globalThis.__BH_TEST_PANEL_ROOT__;
      const host = document.getElementById(${JSON.stringify(HOST_ID)});
      const settingsBtn = root.getElementById('bh-tab-btn-settings');
      settingsBtn?.click();
      const sel = root.getElementById('bh-pref-theme');
      if (sel) {
        sel.value = ${JSON.stringify(theme)};
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      // 切回单集下载页以审计核心交互区域（清晰度芯片、编码芯片、音轨芯片、操作按钮与媒体辅助）
      root.getElementById('bh-tab-btn-single')?.click();
      return host?.getAttribute('data-theme');
    })()`,
    { contextId: ctxId }
  );

  // 等待主题切换后的 CSS color/background 过渡动画（最长 0.2s）完全收敛，避免在帧中途采样旧前景色
  await iso.evalIso(
    `new Promise((resolve) => setTimeout(resolve, 250))`,
    { contextId: ctxId }
  );

  // 确保 axe-core 仅在 Isolated World 内加载一次
  await iso.evalIso(
    `(() => {
      if (typeof globalThis.axe !== 'object') {
        ${axeSource}
      }
      return Boolean(globalThis.axe && typeof globalThis.axe.run === 'function');
    })()`,
    { contextId: ctxId }
  );

  // 仅在 Isolated World 包装对象上临时向 axe-core 开放 shadowRoot 引用（不触碰 MAIN 世界），审完立刻恢复
  const report = await iso.evalIso(
    `(async () => {
      const host = document.getElementById(${JSON.stringify(HOST_ID)});
      const shadow = globalThis.__BH_TEST_PANEL_ROOT__;
      if (!host || !shadow) throw new Error('Panel host or closed shadow root missing');
      const appliedTheme = host.getAttribute('data-theme');
      Object.defineProperty(host, 'shadowRoot', { get: () => shadow, configurable: true });
      try {
        const res = await globalThis.axe.run(
          { include: [{ fromShadowDom: ['#${HOST_ID}', '#bh-panel'] }] },
          ${JSON.stringify(AXE_RUN_OPTS)}
        );
        return {
          theme: appliedTheme,
          passes: res.passes.length,
          passIds: res.passes.map((p) => p.id),
          violations: res.violations.map((v) => ({
            id: v.id,
            impact: v.impact || 'unknown',
            help: v.help,
            nodes: v.nodes.map((n) => ({ html: n.html, summary: n.failureSummary })),
          })),
        };
      } finally {
        delete host.shadowRoot;
      }
    })()`,
    { contextId: ctxId }
  );

  return report;
}

async function runAxeOnPopup(context, popupPage, axeSource, theme) {
  await popupPage.selectOption('[data-pref="theme"]', theme);
  await popupPage.waitForFunction(
    (expected) => document.documentElement.dataset.theme === expected,
    theme,
    { timeout: 2000 }
  );

  const popupCdp = await context.newCDPSession(popupPage);
  await popupCdp.send('Runtime.enable');
  // 直接通过 CDP Runtime.evaluate 注入 axe-core，遵守且不削弱扩展页面 script-src 'self' CSP
  const injectRes = await popupCdp.send('Runtime.evaluate', {
    expression: `typeof globalThis.axe === 'object' ? true : ((() => { ${axeSource} })(), typeof globalThis.axe === 'object')`,
    returnByValue: true,
  });
  if (injectRes.exceptionDetails) {
    throw new Error(`Popup axe inject failed: ${injectRes.exceptionDetails.exception?.description || injectRes.exceptionDetails.text}`);
  }

  const evalRes = await popupCdp.send('Runtime.evaluate', {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      const res = await globalThis.axe.run(document, ${JSON.stringify(AXE_RUN_OPTS)});
      return {
        theme: document.documentElement.dataset.theme,
        passes: res.passes.length,
        passIds: res.passes.map((p) => p.id),
        violations: res.violations.map((v) => ({
          id: v.id,
          impact: v.impact || 'unknown',
          help: v.help,
          nodes: v.nodes.map((n) => ({ html: n.html, summary: n.failureSummary })),
        })),
      };
    })()`,
  });
  await popupCdp.detach().catch(() => {});

  if (evalRes.exceptionDetails) {
    throw new Error(`Popup axe.run failed: ${evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text}`);
  }
  return evalRes.result?.value;
}

function assertAxeClean(label, report) {
  assert.ok(report && report.passes > 0, `${label}: expected axe passes > 0, got ${report?.passes}`);
  assert.ok(
    Array.isArray(report.passIds) && report.passIds.includes('color-contrast'),
    `${label}: expected color-contrast rule to be evaluated and passed (passIds=${JSON.stringify(report.passIds)})`
  );
  const blocking = (report.violations || []).filter((v) => v.impact === 'critical' || v.impact === 'serious');
  assert.equal(
    blocking.length,
    0,
    `${label}: found ${blocking.length} critical/serious WCAG 2.1 AA violations: ${JSON.stringify(blocking, null, 2)}`
  );
  return {
    passes: report.passes,
    totalViolations: (report.violations || []).length,
    critical: (report.violations || []).filter((v) => v.impact === 'critical').length,
    serious: (report.violations || []).filter((v) => v.impact === 'serious').length,
  };
}

// ============================================================================
// 5. 测试运行框架与主流程
// ============================================================================

async function main() {
  const startedAt = Date.now();
  const axeSource = fs.readFileSync(AXE_MIN_PATH, 'utf8');
  const executablePath = detectChromeExecutable();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-mv3-e2e-'));

  const results = [];
  const axeSummary = {};
  let context = null;

  async function runCheck(id, name, fn) {
    const t0 = Date.now();
    try {
      const detail = (await fn()) || '';
      const ms = Date.now() - t0;
      results.push({ id, name, ok: true, ms, detail });
      console.log(`E2E-PASS [${String(id).padStart(2, '0')}] ${name} (${ms}ms)${detail ? ` | ${detail}` : ''}`);
    } catch (err) {
      const ms = Date.now() - t0;
      results.push({ id, name, ok: false, ms, error: err?.message || String(err) });
      console.error(`E2E-FAIL [${String(id).padStart(2, '0')}] ${name} (${ms}ms) | ${err?.message || err}`);
      throw err;
    }
  }

  try {
    // 启动前构建测试探针包（仅 Isolated World 暴露只读 __BH_TEST_PANEL_ROOT__）
    console.log('[E2E] Building test-probe bundle via scripts/build.mjs --test-probe ...');
    execFileSync(process.execPath, [BUILD_SCRIPT, '--test-probe'], { cwd: ROOT, stdio: 'pipe' });
    const probeBundle = fs.readFileSync(CONTENT_BUNDLE, 'utf8');
    assert.ok(
      probeBundle.includes('const __BH_TEST_PROBE__ = true;'),
      'Expected __BH_TEST_PROBE__ = true after build --test-probe'
    );

    console.log(`[E2E] Launching Chromium (${executablePath || 'playwright-default'}) with unpacked MV3 extension...`);
    context = await chromium.launchPersistentContext(tmpDir, {
      executablePath,
      headless: false,
      viewport: { width: 1280, height: 900 },
      args: [
        '--headless=new',
        `--disable-extensions-except=${ROOT}`,
        `--load-extension=${ROOT}`,
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
      ],
    });

    await installZeroNetworkMocks(context);

    const page = context.pages()[0] || (await context.newPage());
    const iso = await createIsolatedWorldBridge(context, page);

    // ------------------------------------------------------------------------
    // Check 1-6: 六大内容路由完整挂载与核心控件断言
    // ------------------------------------------------------------------------

    await runCheck(1, 'route:video (UGC multi-P mount & DASH controls)', async () => {
      await page.goto('https://www.bilibili.com/video/BV1E2Etest001', { waitUntil: 'domcontentloaded' });
      await iso.waitForIsoCondition(
        `Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.querySelector('[data-action="dl-merged"]'))`,
        8000,
        'video dl-merged button'
      );
      const info = await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        return {
          panelVisible: !s.getElementById('bh-panel')?.classList.contains('bh-hidden'),
          singleSelected: s.getElementById('bh-tab-btn-single')?.getAttribute('aria-selected'),
          title: s.querySelector('#bh-tab-single .bh-video-title')?.textContent || '',
          chips: s.querySelectorAll('#bh-tab-single .bh-chip').length,
          hasMergedBtn: Boolean(s.querySelector('[data-action="dl-merged"]')),
          batchColText: s.querySelector('[data-action="batch-open-collection"]')?.textContent || '',
        };
      })()`);
      assert.equal(info.panelVisible, true);
      assert.equal(info.singleSelected, 'true');
      assert.ok(info.title.includes('E2E 零信任多P架构演练视频'), `unexpected title: ${info.title}`);
      assert.ok(info.chips >= 4, `expected >=4 stream chips, got ${info.chips}`);
      assert.equal(info.hasMergedBtn, true);
      assert.ok(info.batchColText.includes('(20)'), `expected 20-part collection button, got: ${info.batchColText}`);
      return `chips=${info.chips}, col=${info.batchColText}`;
    });

    await runCheck(2, 'route:bangumi (PGC playurl & episode selector)', async () => {
      await page.goto('https://www.bilibili.com/bangumi/play/ep123456', { waitUntil: 'domcontentloaded' });
      await iso.waitForIsoCondition(
        `Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.querySelector('[data-action="dl-merged"]'))`,
        8000,
        'bangumi dl-merged button'
      );
      const info = await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        return {
          title: s.querySelector('#bh-tab-single .bh-video-title')?.textContent || '',
          hasMergedBtn: Boolean(s.querySelector('[data-action="dl-merged"]')),
          batchColText: s.querySelector('[data-action="batch-open-collection"]')?.textContent || '',
        };
      })()`);
      assert.ok(info.title.includes('E2E测试番剧'), `unexpected bangumi title: ${info.title}`);
      assert.equal(info.hasMergedBtn, true);
      assert.ok(info.batchColText.includes('番剧分集'), `expected bangumi collection label, got: ${info.batchColText}`);
      return `col=${info.batchColText}`;
    });

    await runCheck(3, 'route:space (auto-batch tab & UP archive controls)', async () => {
      await page.goto('https://space.bilibili.com/10001', { waitUntil: 'domcontentloaded' });
      await iso.waitForIsoCondition(
        `globalThis.__BH_TEST_PANEL_ROOT__?.getElementById('bh-tab-btn-batch')?.getAttribute('aria-selected') === 'true'`,
        8000,
        'space batch auto-select'
      );
      const info = await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        return {
          batchHeading: s.querySelector('#bh-tab-batch .bh-section-title')?.textContent || '',
          hasUpKeyword: Boolean(s.getElementById('bh-up-keyword')),
          hasFetchUpBtn: Boolean(s.querySelector('[data-action="batch-fetch-up"]')),
        };
      })()`);
      assert.ok(info.batchHeading.includes('UP 主空间'), `unexpected heading: ${info.batchHeading}`);
      assert.equal(info.hasUpKeyword, true);
      assert.equal(info.hasFetchUpBtn, true);
      return info.batchHeading.trim();
    });

    await runCheck(4, 'route:medialist (favorites fetch & queue selector)', async () => {
      await page.goto('https://www.bilibili.com/medialist/play/ml987654', { waitUntil: 'domcontentloaded' });
      await iso.waitForIsoCondition(
        `Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.querySelector('[data-action="batch-fetch-fav"]'))`,
        8000,
        'medialist fetch-fav button'
      );
      await iso.evalIso(`globalThis.__BH_TEST_PANEL_ROOT__.querySelector('[data-action="batch-fetch-fav"]').click()`);
      await iso.waitForIsoCondition(
        `globalThis.__BH_TEST_PANEL_ROOT__?.querySelectorAll('#bh-queue-list .bh-queue-item').length === 3`,
        6000,
        'favorites 3 queue items'
      );
      const count = await iso.evalIso(
        `globalThis.__BH_TEST_PANEL_ROOT__.querySelectorAll('#bh-queue-list .bh-queue-item').length`
      );
      assert.equal(count, 3);
      return `favItems=${count}`;
    });

    await runCheck(5, 'route:toview (watch-later fetch & queue selector)', async () => {
      await page.goto('https://www.bilibili.com/list/watchlater', { waitUntil: 'domcontentloaded' });
      await iso.waitForIsoCondition(
        `Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.querySelector('[data-action="batch-fetch-toview"]'))`,
        8000,
        'toview fetch button'
      );
      await iso.evalIso(`globalThis.__BH_TEST_PANEL_ROOT__.querySelector('[data-action="batch-fetch-toview"]').click()`);
      await iso.waitForIsoCondition(
        `globalThis.__BH_TEST_PANEL_ROOT__?.querySelectorAll('#bh-queue-list .bh-queue-item').length === 3`,
        6000,
        'toview 3 queue items'
      );
      const count = await iso.evalIso(
        `globalThis.__BH_TEST_PANEL_ROOT__.querySelectorAll('#bh-queue-list .bh-queue-item').length`
      );
      assert.equal(count, 3);
      return `toviewItems=${count}`;
    });

    await runCheck(6, 'route:cheese (pugv season & playurl controls)', async () => {
      await page.goto('https://www.bilibili.com/cheese/play/ep55501', { waitUntil: 'domcontentloaded' });
      await iso.waitForIsoCondition(
        `Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.querySelector('[data-action="dl-merged"]'))`,
        8000,
        'cheese dl-merged button'
      );
      const info = await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        return {
          title: s.querySelector('#bh-tab-single .bh-video-title')?.textContent || '',
          hasCheesePill: Boolean([...s.querySelectorAll('#bh-tab-single .bh-pill')].find((n) => n.textContent.includes('课堂'))),
          hasBatchCheeseBtn: Boolean(s.querySelector('[data-action="batch-fetch-cheese"]')),
        };
      })()`);
      assert.ok(info.title.includes('E2E 课堂实战课程'), `unexpected cheese title: ${info.title}`);
      assert.equal(info.hasCheesePill, true);
      assert.equal(info.hasBatchCheeseBtn, true);
      return info.title;
    });

    // 切回 20P 视频页执行交互、安全隔离、弹窗联动、断点恢复与 axe-core 审计
    await page.goto('https://www.bilibili.com/video/BV1E2Etest001', { waitUntil: 'domcontentloaded' });
    await iso.waitForIsoCondition(
      `Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.querySelector('[data-action="dl-merged"]'))`,
      8000,
      'video page ready for interactive suite'
    );

    // ------------------------------------------------------------------------
    // Check 7: MAIN 世界穿透隔离安全测试
    // ------------------------------------------------------------------------

    await runCheck(7, 'security:MAIN-world penetration & zero postMessage leakage', async () => {
      const staticCheck = await page.evaluate((hostId) => {
        const host = document.getElementById(hostId);
        const attrSelector = '[data-' + 'internals]';
        window.__bhE2eCapturedMsgs = [];
        window.addEventListener('message', (ev) => {
          window.__bhE2eCapturedMsgs.push(ev.data);
        });
        return {
          hostExists: Boolean(host),
          shadowRootIsNull: host?.shadowRoot === null,
          probeUndefinedInMain: typeof globalThis.__BH_TEST_PANEL_ROOT__ === 'undefined',
          noInternalsAttr: document.querySelector(attrSelector) === null,
        };
      }, HOST_ID);

      assert.equal(staticCheck.hostExists, true);
      assert.equal(staticCheck.shadowRootIsNull, true, 'Closed Shadow DOM leaked shadowRoot to MAIN world');
      assert.equal(staticCheck.probeUndefinedInMain, true, 'Test probe leaked to MAIN world');
      assert.equal(staticCheck.noInternalsAttr, true, 'Legacy internals attribute found in DOM');

      // 在 Isolated World 切换 Tab 并修改偏好，验证 MAIN 世界 0 条业务 postMessage 捕获
      await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        s.getElementById('bh-tab-btn-settings')?.click();
        const mergeSel = s.getElementById('bh-pref-mergeMode');
        if (mergeSel) {
          mergeSel.value = 'off';
          mergeSel.dispatchEvent(new Event('change', { bubbles: true }));
          mergeSel.value = 'on';
          mergeSel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        s.getElementById('bh-tab-btn-batch')?.click();
        s.getElementById('bh-tab-btn-single')?.click();
      })()`);
      await page.waitForTimeout(150);

      const captured = await page.evaluate(() => window.__bhE2eCapturedMsgs || []);
      assert.equal(captured.length, 0, `Expected 0 MAIN-world postMessage events, captured: ${JSON.stringify(captured)}`);
      return 'shadowRoot=null, probe=undefined, capturedMsgs=0';
    });

    // ------------------------------------------------------------------------
    // Check 8: 焦点与滚动位置在就地重渲染期间 100% 保持
    // ------------------------------------------------------------------------

    await runCheck(8, 'ux:focus & scrollTop preservation across in-place re-render', async () => {
      await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        s.getElementById('bh-tab-btn-batch')?.click();
        s.querySelector('[data-action="batch-open-collection"]')?.click();
      })()`);

      await iso.waitForIsoCondition(
        `globalThis.__BH_TEST_PANEL_ROOT__?.querySelectorAll('#bh-queue-list .bh-queue-item').length === 20`,
        5000,
        '20 queue items rendered'
      );

      const result = await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        const search = s.getElementById('bh-q-search');
        const list = s.getElementById('bh-queue-list');
        if (!search || !list) throw new Error('Queue search or list missing');
        const scrollable = list.scrollHeight > list.clientHeight;
        search.focus();
        list.scrollTop = 120;
        const beforeFocus = s.activeElement?.id || null;
        const beforeScroll = list.scrollTop;

        // 触发全量 renderBatchTab() 重渲染（通过勾选状态变化，patchChildren 就地协调）
        const cb = s.querySelector('input[data-action="q-toggle"][data-idx="0"]');
        if (!cb) throw new Error('Queue checkbox missing');
        cb.checked = false;
        cb.dispatchEvent(new Event('change', { bubbles: true }));

        const afterFocus = s.activeElement?.id || null;
        const afterScroll = s.getElementById('bh-queue-list')?.scrollTop || 0;
        const badgeText = s.querySelector('#bh-tab-batch .bh-pill-pink')?.textContent || '';

        // 再测试搜索输入增量更新后焦点与滚动仍保持
        search.value = '章节';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        const afterInputFocus = s.activeElement?.id || null;
        const afterInputScroll = s.getElementById('bh-queue-list')?.scrollTop || 0;

        // 关闭队列选择器恢复干净态
        s.querySelector('[data-action="q-close"]')?.click();
        s.getElementById('bh-tab-btn-single')?.click();

        return {
          scrollable,
          scrollHeight: list.scrollHeight,
          clientHeight: list.clientHeight,
          beforeFocus,
          beforeScroll,
          afterFocus,
          afterScroll,
          afterInputFocus,
          afterInputScroll,
          badgeText,
        };
      })()`);

      assert.equal(result.scrollable, true, `Queue list not scrollable (${result.scrollHeight}/${result.clientHeight})`);
      assert.equal(result.beforeFocus, 'bh-q-search');
      assert.ok(result.beforeScroll >= 100, `Expected beforeScroll >= 100, got ${result.beforeScroll}`);
      assert.equal(result.afterFocus, 'bh-q-search', 'Focus lost after renderBatchTab re-render');
      assert.ok(result.afterScroll > 0, `Scroll position lost after re-render (${result.afterScroll})`);
      assert.equal(result.afterInputFocus, 'bh-q-search', 'Focus lost after search input patch');
      assert.ok(result.afterInputScroll > 0, `Scroll position lost after search input (${result.afterInputScroll})`);
      assert.ok(result.badgeText.includes('19/20'), `Expected selected count 19/20, got ${result.badgeText}`);
      return `scrollTop=${result.beforeScroll}->${result.afterScroll}->${result.afterInputScroll}, focus=${result.afterFocus}`;
    });

    // ------------------------------------------------------------------------
    // Check 9: WAI-ARIA Roving Tabindex 键盘导航
    // ------------------------------------------------------------------------

    await runCheck(9, 'a11y:roving tabindex keyboard navigation (ArrowRight/End/ArrowLeft/Home)', async () => {
      await iso.evalIso(`globalThis.__BH_TEST_PANEL_ROOT__.getElementById('bh-tab-btn-single')?.focus()`);

      const readTabState = () =>
        iso.evalIso(`(() => {
          const s = globalThis.__BH_TEST_PANEL_ROOT__;
          const tabs = ['single', 'batch', 'settings'].map((k) => {
            const el = s.getElementById('bh-tab-btn-' + k);
            return { k, selected: el?.getAttribute('aria-selected'), tabindex: el?.getAttribute('tabindex') };
          });
          return { activeId: s.activeElement?.id || null, tabs };
        })()`);

      await page.keyboard.press('ArrowRight');
      const s1 = await readTabState();
      assert.equal(s1.activeId, 'bh-tab-btn-batch');
      assert.equal(s1.tabs.find((t) => t.k === 'batch')?.selected, 'true');
      assert.equal(s1.tabs.find((t) => t.k === 'batch')?.tabindex, '0');
      assert.equal(s1.tabs.find((t) => t.k === 'single')?.tabindex, '-1');

      await page.keyboard.press('End');
      const s2 = await readTabState();
      assert.equal(s2.activeId, 'bh-tab-btn-settings');
      assert.equal(s2.tabs.find((t) => t.k === 'settings')?.selected, 'true');
      assert.equal(s2.tabs.find((t) => t.k === 'settings')?.tabindex, '0');

      await page.keyboard.press('ArrowLeft');
      const s3 = await readTabState();
      assert.equal(s3.activeId, 'bh-tab-btn-batch');
      assert.equal(s3.tabs.find((t) => t.k === 'batch')?.selected, 'true');

      await page.keyboard.press('Home');
      const s4 = await readTabState();
      assert.equal(s4.activeId, 'bh-tab-btn-single');
      assert.equal(s4.tabs.find((t) => t.k === 'single')?.selected, 'true');
      assert.equal(s4.tabs.find((t) => t.k === 'single')?.tabindex, '0');

      return 'single -> batch -> settings -> batch -> single';
    });

    // ------------------------------------------------------------------------
    // Check 10: 面板作用域 Escape 键（绝不劫持宿主页面）
    // ------------------------------------------------------------------------

    await runCheck(10, 'a11y:panel-scoped Escape (ignores host focus, collapses inside Shadow DOM)', async () => {
      await page.focus('#host-focus-btn');
      await page.keyboard.press('Escape');

      const afterHostEsc = await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        return {
          panelHidden: s.getElementById('bh-panel')?.classList.contains('bh-hidden'),
          fabHidden: s.getElementById('bh-fab')?.classList.contains('bh-hidden'),
        };
      })()`);
      assert.equal(afterHostEsc.panelHidden, false, 'Host-scoped Escape must NOT collapse panel');
      assert.equal(afterHostEsc.fabHidden, true);

      // 焦点进入面板内部非输入控件，按 Escape 应收起至悬浮胶囊 #bh-fab
      await iso.evalIso(`globalThis.__BH_TEST_PANEL_ROOT__.getElementById('bh-tab-btn-single')?.focus()`);
      await page.keyboard.press('Escape');

      const afterPanelEsc = await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        return {
          panelHidden: s.getElementById('bh-panel')?.classList.contains('bh-hidden'),
          fabHidden: s.getElementById('bh-fab')?.classList.contains('bh-hidden'),
        };
      })()`);
      assert.equal(afterPanelEsc.panelHidden, true, 'Panel-scoped Escape should collapse #bh-panel');
      assert.equal(afterPanelEsc.fabHidden, false, 'Panel-scoped Escape should show #bh-fab');

      // 重新展开面板供后续测试
      await iso.evalIso(`globalThis.__BH_TEST_PANEL_ROOT__.getElementById('bh-fab')?.click()`);
      const restored = await iso.evalIso(
        `!globalThis.__BH_TEST_PANEL_ROOT__.getElementById('bh-panel')?.classList.contains('bh-hidden')`
      );
      assert.equal(restored, true);
      return 'hostEsc=kept, panelEsc=collapsed->fab, restored=ok';
    });

    // ------------------------------------------------------------------------
    // Check 11: B 站网页全屏（.bpx-state-webscreen）自动隐藏
    // ------------------------------------------------------------------------

    await runCheck(11, 'ux:web-fullscreen auto-hiding (.bpx-state-webscreen)', async () => {
      const states = await page.evaluate((hostId) => {
        const host = document.getElementById(hostId);
        const wrap = document.getElementById('player-wrap');
        const before = getComputedStyle(host).display;
        wrap.classList.add('bpx-state-webscreen');
        const during = getComputedStyle(host).display;
        wrap.classList.remove('bpx-state-webscreen');
        const after = getComputedStyle(host).display;
        return { before, during, after };
      }, HOST_ID);

      assert.notEqual(states.before, 'none');
      assert.equal(states.during, 'none', `Expected host display:none in webscreen, got ${states.during}`);
      assert.notEqual(states.after, 'none', `Expected host visible after exiting webscreen, got ${states.after}`);
      return `display: ${states.before} -> ${states.during} -> ${states.after}`;
    });

    // ------------------------------------------------------------------------
    // Check 12: Extension Popup 9 项偏好与 <=500ms 实时主题同步
    // ------------------------------------------------------------------------

    const extId = await iso.evalIso(`chrome.runtime.id`);
    assert.ok(extId && typeof extId === 'string', `Failed to obtain MV3 extension ID: ${extId}`);
    const popupPage = await context.newPage();

    await runCheck(12, 'popup:9 [data-pref] controls & <=500ms realtime theme sync to Bilibili tab', async () => {
      await popupPage.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
      await popupPage.waitForSelector('[data-pref="theme"]', { timeout: 5000 });

      const prefKeys = await popupPage.evaluate(() =>
        [...document.querySelectorAll('[data-pref]')].map((el) => el.dataset.pref)
      );
      const expectedKeys = [
        'downloadMode',
        'mergeMode',
        'panelShow',
        'batchQn',
        'batchDelay',
        'prefCodec',
        'prefAudio',
        'theme',
        'filenameTemplate',
      ];
      assert.equal(prefKeys.length, 9, `Expected 9 [data-pref] controls, got ${prefKeys.length}: ${prefKeys.join(',')}`);
      for (const k of expectedKeys) {
        assert.ok(prefKeys.includes(k), `Missing popup [data-pref="${k}"]`);
      }

      // 先置 light 确保状态跃迁可测，再切换 dark 计时验证 <= 500ms 同步
      await popupPage.selectOption('[data-pref="theme"]', 'light');
      await page.waitForFunction(
        (id) => document.getElementById(id)?.getAttribute('data-theme') === 'light',
        HOST_ID,
        { timeout: 1000 }
      );

      const tStart = Date.now();
      await popupPage.selectOption('[data-pref="theme"]', 'dark');
      const popupTheme = await popupPage.evaluate(() => document.documentElement.dataset.theme);
      assert.equal(popupTheme, 'dark');

      await page.waitForFunction(
        (id) => document.getElementById(id)?.getAttribute('data-theme') === 'dark',
        HOST_ID,
        { timeout: 500 }
      );
      const syncMs = Date.now() - tStart;
      assert.ok(syncMs <= 500, `Theme sync exceeded 500ms budget: ${syncMs}ms`);
      return `prefs=9/9, themeSync=${syncMs}ms (<=500ms)`;
    });

    // ------------------------------------------------------------------------
    // Check 13: IndexedDB 刷新断点检查点恢复与丢弃
    // ------------------------------------------------------------------------

    await runCheck(13, 'persistence:IndexedDB checkpoint recovery after reload & discard', async () => {
      await page.evaluate(async () => {
        const record = {
          id: 'ckpt_e2e_reload_1',
          bucketKey: 'mp-BV1E2Etest001',
          sourceLabel: 'E2E 断点恢复测试队列',
          upName: '测试UP主',
          items: [
            { aid: 100001, bvid: 'BV1E2Etest001', cid: 200001, ep_id: 0, page: 1, part: 'P1', title: 'P1', chk: 0, isBangumi: false, isCheese: false, isVip: false, isPreview: false, idx: 1 },
            { aid: 100001, bvid: 'BV1E2Etest001', cid: 200002, ep_id: 0, page: 2, part: 'P2', title: 'P2', chk: 0, isBangumi: false, isCheese: false, isVip: false, isPreview: false, idx: 2 },
            { aid: 100001, bvid: 'BV1E2Etest001', cid: 200003, ep_id: 0, page: 3, part: 'P3', title: 'P3', chk: 0, isBangumi: false, isCheese: false, isVip: false, isPreview: false, idx: 3 },
          ],
          nextIndex: 1,
          audioOnly: false,
          includeSidecar: false,
          qn: 80,
          updatedAt: Date.now(),
        };
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('bilibili_helper_state', 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
          };
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(record, 'bh_queue_checkpoint_v35');
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
          };
        });
      });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await iso.waitForIsoCondition(
        `Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.getElementById('bh-checkpoint-banner'))`,
        8000,
        'checkpoint banner after reload'
      );

      const bannerText = await iso.evalIso(`(() => {
        const s = globalThis.__BH_TEST_PANEL_ROOT__;
        s.getElementById('bh-tab-btn-batch')?.click();
        return s.getElementById('bh-checkpoint-banner')?.textContent || '';
      })()`);
      assert.ok(bannerText.includes('剩余 2/3 集'), `Expected remaining count 2/3, got: ${bannerText}`);
      assert.ok(bannerText.includes('E2E 断点恢复测试队列'), `Expected source label in banner, got: ${bannerText}`);

      await iso.evalIso(
        `globalThis.__BH_TEST_PANEL_ROOT__.querySelector('[data-action="batch-discard-checkpoint"]')?.click()`
      );
      await iso.waitForIsoCondition(
        `globalThis.__BH_TEST_PANEL_ROOT__?.getElementById('bh-checkpoint-banner') === null`,
        5000,
        'checkpoint banner removed after discard'
      );

      const storedAfterDiscard = await page.evaluate(async () => {
        return await new Promise((resolve) => {
          const req = indexedDB.open('bilibili_helper_state', 1);
          req.onerror = () => resolve('open-err');
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('kv', 'readonly');
            const g = tx.objectStore('kv').get('bh_queue_checkpoint_v35');
            g.onsuccess = () => { db.close(); resolve(g.result ?? null); };
            g.onerror = () => { db.close(); resolve('get-err'); };
          };
        });
      });
      assert.equal(storedAfterDiscard, null, `Expected IDB checkpoint cleared to null, got ${JSON.stringify(storedAfterDiscard)}`);
      return 'restored="剩余 2/3 集", discarded=null';
    });

    // 确保重载后的页面流列表已就绪供 axe-core 面板审计
    await iso.waitForIsoCondition(
      `Boolean(globalThis.__BH_TEST_PANEL_ROOT__?.querySelector('[data-action="dl-merged"]'))`,
      8000,
      'video streams ready for axe audit'
    );

    // ------------------------------------------------------------------------
    // Check 14-17: axe-core WCAG 2.1 AA 双主题审计（Closed Shadow DOM 面板 + Popup）
    // ------------------------------------------------------------------------

    await page.bringToFront();

    await runCheck(14, 'a11y:axe-core WCAG 2.1 AA — Closed Shadow DOM Panel (Light)', async () => {
      const report = await runAxeOnClosedPanel(iso, axeSource, 'light');
      const stats = assertAxeClean('Panel-Light', report);
      axeSummary.panelLight = stats;
      return `passes=${stats.passes}, critical=${stats.critical}, serious=${stats.serious}, totalViolations=${stats.totalViolations}`;
    });

    await runCheck(15, 'a11y:axe-core WCAG 2.1 AA — Closed Shadow DOM Panel (Dark)', async () => {
      const report = await runAxeOnClosedPanel(iso, axeSource, 'dark');
      const stats = assertAxeClean('Panel-Dark', report);
      axeSummary.panelDark = stats;
      return `passes=${stats.passes}, critical=${stats.critical}, serious=${stats.serious}, totalViolations=${stats.totalViolations}`;
    });

    await popupPage.bringToFront();

    await runCheck(16, 'a11y:axe-core WCAG 2.1 AA — Extension Popup (Light)', async () => {
      const report = await runAxeOnPopup(context, popupPage, axeSource, 'light');
      const stats = assertAxeClean('Popup-Light', report);
      axeSummary.popupLight = stats;
      return `passes=${stats.passes}, critical=${stats.critical}, serious=${stats.serious}, totalViolations=${stats.totalViolations}`;
    });

    await runCheck(17, 'a11y:axe-core WCAG 2.1 AA — Extension Popup (Dark)', async () => {
      const report = await runAxeOnPopup(context, popupPage, axeSource, 'dark');
      const stats = assertAxeClean('Popup-Dark', report);
      axeSummary.popupDark = stats;
      return `passes=${stats.passes}, critical=${stats.critical}, serious=${stats.serious}, totalViolations=${stats.totalViolations}`;
    });

    const elapsedMs = Date.now() - startedAt;
    console.log(`\nE2E-ALL-PASS (${results.length}/${results.length} checks in ${(elapsedMs / 1000).toFixed(2)}s)`);
    console.log('AXE-SUMMARY:', JSON.stringify(axeSummary));
  } finally {
    // 强制清理：a) 关闭 Playwright 上下文
    if (context) {
      await context.close().catch(() => {});
    }
    // b) 移除临时 userDataDir（Windows 留出短暂文件句柄释放窗口）
    await new Promise((r) => setTimeout(r, 250));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {}
    // c) 强制恢复干净的生产构建，严禁生产包残留 __BH_TEST_PROBE__ = true
    console.log('[E2E] Restoring clean production build via scripts/build.mjs ...');
    execFileSync(process.execPath, [BUILD_SCRIPT], { cwd: ROOT, stdio: 'pipe' });
    const restoredBundle = fs.readFileSync(CONTENT_BUNDLE, 'utf8');
    if (!restoredBundle.includes('const __BH_TEST_PROBE__ = false;')) {
      throw new Error('CRITICAL: Failed to restore __BH_TEST_PROBE__ = false in production bundle!');
    }
    console.log('[E2E] Verified clean production bundle (__BH_TEST_PROBE__ = false).');
  }
}

main().catch((err) => {
  console.error('\nE2E-SUITE-FAILED:', err?.stack || err);
  process.exitCode = 1;
});
