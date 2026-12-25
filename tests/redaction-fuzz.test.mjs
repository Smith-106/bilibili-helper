// 密钥与敏感凭据脱敏 Fuzz 测试套件（>= 1,200 组随机/对抗向量，要求 0 泄漏）
import test from 'node:test';
import assert from 'node:assert/strict';

import { redactText, redactUrl } from '../src/shared/utils.js';
import { clearLogs, getLogsText, log } from '../src/shared/logger.js';

// 确定性 PRNG（Mulberry32），确保 CI 每次可复现 100% 相同用例
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SENSITIVE_KEYS = [
  'SESSDATA',
  'sessdata',
  'SeSsDaTa',
  'bili_jct',
  'BILI_JCT',
  'DedeUserID',
  'DedeUserID__ckMd5',
  'buvid3',
  'buvid4',
  'b_nut',
  'auth_key',
  'AUTH_KEY',
  'access_key',
  'access_token',
  'refresh_token',
  'csrf',
  'x-csrf-token',
  'token',
  'TOKEN',
  'sig',
  'sign',
  'signature',
  'secret',
  'password',
  'passwd',
  'ticket',
  'session_id',
  'sessionid',
];

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

function randomSecret(rng, idx) {
  const len = 14 + Math.floor(rng() * 18);
  let out = `SEC${idx}_`;
  for (let i = 0; i < len; i++) {
    out += CHARS[Math.floor(rng() * CHARS.length)];
  }
  return out;
}

function randomCase(rng, s) {
  return [...s]
    .map((ch) => (rng() > 0.5 ? ch.toUpperCase() : ch.toLowerCase()))
    .join('');
}

test('redactUrl masks 400+ fuzzed URL vectors (query, mixed case, hash, userinfo) with 0 leaks', () => {
  const rng = mulberry32(0x3201);
  for (let i = 0; i < 420; i++) {
    const key1 = randomCase(rng, SENSITIVE_KEYS[i % SENSITIVE_KEYS.length]);
    const key2 = randomCase(rng, SENSITIVE_KEYS[(i * 7 + 3) % SENSITIVE_KEYS.length]);
    const sec1 = randomSecret(rng, i * 3 + 1);
    const sec2 = randomSecret(rng, i * 3 + 2);
    const pass = randomSecret(rng, i * 3 + 3);
    const host = i % 3 === 0 ? 'upos-sz-mirrorcos.bilivideo.com' : 'api.bilibili.com';
    const userPart = i % 4 === 0 ? `user_${i}:${pass}@` : '';
    const url = `https://${userPart}${host}/upgcxcode/video_${i}.m4s?qn=80&${key1}=${sec1}&foo=bar#${key2}=${sec2}&keep=1`;

    const out = redactUrl(url);
    assert.equal(out.includes(sec1), false, `Query secret leaked at iter ${i}: ${out}`);
    assert.equal(out.includes(sec2), false, `Hash secret leaked at iter ${i}: ${out}`);
    if (userPart) {
      assert.equal(out.includes(pass), false, `Userinfo password leaked at iter ${i}: ${out}`);
    }
    assert.equal(out.includes('qn=80'), true, `Non-sensitive query lost at iter ${i}`);
  }
});

test('redactText masks 600+ fuzzed header, JSON, KV, URL-encoded, and multi-secret vectors with 0 leaks', () => {
  const rng = mulberry32(0x3202);
  for (let i = 0; i < 620; i++) {
    const key = randomCase(rng, SENSITIVE_KEYS[i % SENSITIVE_KEYS.length]);
    const secA = randomSecret(rng, 10000 + i * 2);
    const secB = randomSecret(rng, 10000 + i * 2 + 1);
    const kind = i % 6;
    let raw = '';

    if (kind === 0) {
      raw = `Fetch failed on https://cdn.bilivideo.com/v.m4s?${key}=${secA}&deadline=999999&auth_key=${secB} status=403`;
    } else if (kind === 1) {
      raw = `Request headers:\nCookie: SESSDATA=${secA}; bili_jct=${secB}; buvid3=ABC123\nUser-Agent: Mozilla/5.0`;
    } else if (kind === 2) {
      raw = `Set-Cookie: DedeUserID=${secA}; Path=/; HttpOnly\nAuthorization: Bearer ${secB}`;
    } else if (kind === 3) {
      raw = JSON.stringify({ ok: false, [key]: secA, cookie: `SESSDATA=${secB}`, bvid: 'BV1xx411c7mD' });
    } else if (kind === 4) {
      raw = `Redirect query ${key}%3D${secA}&amp;${key}=${secB} failed`;
    } else {
      raw = `Error: ${key}: ${secA} | authorization: Basic ${secB} at parseResponse (line ${i})`;
    }

    const out = redactText(raw);
    assert.equal(out.includes(secA), false, `Secret A leaked (kind=${kind}, iter=${i}): ${out}`);
    assert.equal(out.includes(secB), false, `Secret B leaked (kind=${kind}, iter=${i}): ${out}`);
  }
});

test('logger.log() redacts 200+ Error, Object, and multi-argument invocations with 0 leaks', () => {
  const rng = mulberry32(0x3203);
  const origDebug = console.debug;
  const captured = [];
  console.debug = (...args) => captured.push(args.join(' '));

  try {
    for (let i = 0; i < 200; i++) {
      clearLogs();
      const key = SENSITIVE_KEYS[i % SENSITIVE_KEYS.length];
      const sec1 = randomSecret(rng, 50000 + i * 3);
      const sec2 = randomSecret(rng, 50000 + i * 3 + 1);
      const sec3 = randomSecret(rng, 50000 + i * 3 + 2);

      const err = new Error(`HTTP 412 at https://api.bilibili.com/x/player/playurl?${key}=${sec1}`);
      const payload = {
        headers: {
          Cookie: `SESSDATA=${sec2}`,
          Authorization: `Bearer ${sec3}`,
        },
        bvid: 'BV1test12345',
      };

      log('download failed:', err, payload);
      const dump = getLogsText();
      const consoleLine = captured[captured.length - 1] || '';

      for (const sec of [sec1, sec2, sec3]) {
        assert.equal(dump.includes(sec), false, `Ring buffer leaked secret at iter ${i}`);
        assert.equal(consoleLine.includes(sec), false, `Console output leaked secret at iter ${i}`);
      }
      assert.equal(dump.includes('BV1test12345'), true, 'Safe context should remain readable');
    }
  } finally {
    console.debug = origDebug;
    clearLogs();
  }
});
