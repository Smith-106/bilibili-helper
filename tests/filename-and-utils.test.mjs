import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyFilenameTemplate,
  formatEpisodeIndex,
  formatPartTitle,
  inferExt,
  sanitizeFilename,
  stripIndexPrefix,
  utf8ByteCut,
} from '../src/shared/filename.js';
import { esc, formatBytes, formatDuration, formatSpeed, redactUrl } from '../src/shared/utils.js';
import { parseEpisodeRange } from '../src/download/collection.js';

test('utf8ByteCut preserves UTF-8 byte ceiling and never splits emoji surrogate pairs', () => {
  const emojis = '🎬'.repeat(60); // 60 * 4 = 240 bytes
  const cut = utf8ByteCut(emojis, 200);
  assert.equal(Buffer.byteLength(cut, 'utf8'), 200);
  assert.equal(Array.from(cut).length, 50);
  // 201 字节边界必须截到 200 字节而非切断代理对
  const cutOdd = utf8ByteCut(emojis, 201);
  assert.equal(Buffer.byteLength(cutOdd, 'utf8'), 200);
});

test('sanitizeFilename guards Windows reserved names, control chars, trailing dots and illegal chars', () => {
  assert.equal(sanitizeFilename('CON'), '_CON');
  assert.equal(sanitizeFilename('nul'), '_nul');
  assert.equal(sanitizeFilename('COM1'), '_COM1');
  assert.equal(sanitizeFilename('LPT9'), '_LPT9');
  assert.equal(sanitizeFilename('a/b\\c:d*e?f"g<h>i|j...   '), 'a_b_c_d_e_f_g_h_i_j');
  assert.equal(sanitizeFilename('   '), 'video');
  assert.equal(sanitizeFilename('hello\x00\x1fworld'), 'hello__world');
});

test('formatEpisodeIndex expands padding dynamically for >= 1000 episodes', () => {
  assert.equal(formatEpisodeIndex(1, 50), '001');
  assert.equal(formatEpisodeIndex(999, 999), '999');
  assert.equal(formatEpisodeIndex(1, 1159), '0001');
  assert.equal(formatEpisodeIndex(1159, 1159), '1159');
  assert.equal(stripIndexPrefix('001_hello'), 'hello');
  assert.equal(stripIndexPrefix('1042_hello'), 'hello');
});

test('formatPartTitle keeps total length <= 80 and preserves part suffix', () => {
  const longBase = '这是一个非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常长的课程主标题';
  const out = formatPartTitle(longBase, 12, '第十二讲：分布式事务实战');
  assert.ok(out.length <= 80);
  assert.ok(out.endsWith('_P12_第十二讲：分布式事务实战'));
});

test('applyFilenameTemplate renders presets, strips empty brackets and sanitizes output', () => {
  const out = applyFilenameTemplate('[{up}] {title} [{bvid}][{qn}]', {
    index: 3,
    total: 20,
    up: '测试UP',
    title: '视频:演示/测试',
    bvid: 'BV1xx411c7mD',
    qn: '4K',
  });
  assert.equal(out, '[测试UP] 视频_演示_测试 [BV1xx411c7mD][4K]');

  const stripped = applyFilenameTemplate('[{up}] {title}', { title: '纯标题', up: '' });
  assert.equal(stripped, '纯标题');
});

test('inferExt maps .m4s to .mp4 and handles invalid URLs', () => {
  assert.equal(inferExt('https://upos.bilivideo.com/abc/123.m4s?sign=1'), '.mp4');
  assert.equal(inferExt('https://i0.hdslb.com/bfs/archive/abc.jpg'), '.jpg');
  assert.equal(inferExt('not-a-url', '.mp4'), '.mp4');
});

test('parseEpisodeRange handles ranges, reversed bounds, Chinese punctuation and clamping', () => {
  const set = parseEpisodeRange('1-3，5、10-8, 999, 0', 12);
  assert.deepEqual([...set].sort((a, b) => a - b), [0, 1, 2, 4, 7, 8, 9]);
  assert.equal(parseEpisodeRange('', 10).size, 0);
});

test('redactUrl masks sensitive query params without altering plain text', () => {
  const raw = 'https://upos-sz-mirror.bilivideo.com/v.m4s?deadline=12345&auth_key=SECRET&sign=SIG&keep=ok';
  const masked = redactUrl(raw);
  assert.ok(!masked.includes('SECRET'));
  assert.ok(!masked.includes('SIG'));
  assert.ok(masked.includes('keep=ok'));
  assert.equal(redactUrl('plain log message'), 'plain log message');
});

test('esc and formatters handle edge values safely', () => {
  assert.equal(esc('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
  assert.equal(formatBytes(0), '未知大小');
  assert.equal(formatBytes(1024 * 1024), '1.00MB');
  assert.equal(formatSpeed(2.5 * 1024 * 1024), '2.50 MB/s');
  assert.equal(formatDuration(3665), '1时1分5秒');
});
