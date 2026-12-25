import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parsePlayurlResponse, selectPreferredAudio, selectPreferredVideo } from '../src/api/playurl.js';
import {
  buildExternalCommands,
  convertBccToSrt,
  convertBccToTxt,
  convertBccToVtt,
  convertDanmakuXmlToAss,
} from '../src/api/media-extras.js';
import { extractBangumiEpisodes, extractCoverUrls, installBangumiXhrInterceptor } from '../src/api/page-data.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parsePlayurlResponse parses real bv142-playurl.json durl fixtures and DASH streams with backups', () => {
  const entries = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/bv142-playurl.json'), 'utf8'));
  assert.ok(Array.isArray(entries) && entries.length >= 2);
  for (const item of entries) {
    const res = parsePlayurlResponse(null, item, 64, { silent: true });
    assert.equal(res.code, 0);
    assert.ok(Array.isArray(res.durl) && res.durl.length > 0);
    assert.ok(res.durl[0].url.startsWith('https://'));
  }

  const dashRes = parsePlayurlResponse(
    null,
    {
      quality: 80,
      accept_quality: [80, 64],
      accept_description: ['1080P 高清', '720P 准高清'],
      dash: {
        duration: 120,
        video: [
          {
            id: 80,
            codecid: 7,
            bandwidth: 2_000_000,
            base_url: 'https://cdn-main.bilivideo.com/v80.m4s',
            backup_url: ['https://cdn-bak.bilivideo.com/v80.m4s'],
          },
        ],
        audio: [
          {
            id: 30280,
            bandwidth: 192_000,
            base_url: 'https://cdn-main.bilivideo.com/a192.m4s',
            backup_url: ['https://cdn-bak.bilivideo.com/a192.m4s'],
          },
        ],
      },
    },
    80,
    { silent: true }
  );
  assert.equal(dashRes.code, 0);
  assert.equal(dashRes.dash.video.backups.length, 1);
  assert.equal(dashRes.dash.audio.backups.length, 1);
  assert.equal(dashRes.streams.videos.length, 1);
  assert.equal(dashRes.streams.audios.length, 1);
});

test('selectPreferredVideo and selectPreferredAudio respect codec, quality and FLAC/Dolby preferences', () => {
  const videos = [
    { id: 120, codecKey: 'av1', codecRank: 3, bandwidth: 6000, url: 'https://cdn/4k-av1.m4s' },
    { id: 120, codecKey: 'hevc', codecRank: 2, bandwidth: 7000, url: 'https://cdn/4k-hevc.m4s' },
    { id: 80, codecKey: 'avc', codecRank: 1, bandwidth: 3000, url: 'https://cdn/1080-avc.m4s' },
    { id: 80, codecKey: 'hevc', codecRank: 2, bandwidth: 2500, url: 'https://cdn/1080-hevc.m4s' },
  ];
  assert.equal(selectPreferredVideo(videos, 80, { prefCodec: 'hevc' }).url, 'https://cdn/1080-hevc.m4s');
  assert.equal(selectPreferredVideo(videos, 80, { prefCodec: 'auto' }).url, 'https://cdn/1080-avc.m4s');
  assert.equal(selectPreferredVideo(videos, 116, { prefCodec: 'auto' }).url, 'https://cdn/1080-avc.m4s');

  const audios = [
    { id: 30280, kind: 'aac', bandwidth: 192000, url: 'https://cdn/aac192.m4s' },
    { id: 30251, kind: 'flac', bandwidth: 900000, url: 'https://cdn/flac.m4s' },
    { id: 30250, kind: 'dolby', bandwidth: 384000, url: 'https://cdn/dolby.m4s' },
  ];
  assert.equal(selectPreferredAudio(audios, { prefAudio: 'best' }).url, 'https://cdn/aac192.m4s');
  assert.equal(selectPreferredAudio(audios, { prefAudio: 'flac' }).url, 'https://cdn/flac.m4s');
  assert.equal(selectPreferredAudio(audios, { prefAudio: 'dolby' }).url, 'https://cdn/dolby.m4s');
});

test('convertDanmakuXmlToAss converts scroll, top and bottom danmaku with colors and entity decoding', () => {
  const xml = `<i>
    <d p="1.5,1,25,16711680,0,0,0,1">红色&amp;滚动&lt;弹幕&gt;</d>
    <d p="2.0,5,25,16777215,0,0,0,2">顶部固定</d>
    <d p="3.25,4,25,65280,0,0,0,3">底部绿色</d>
  </i>`;
  const ass = convertDanmakuXmlToAss(xml, { title: '测试弹幕' });
  assert.ok(ass.includes('[Script Info]'));
  assert.ok(ass.includes('红色&滚动<弹幕>'));
  assert.ok(ass.includes('\\c&H0000FF')); // RGB #FF0000 -> ASS BGR &H0000FF
  assert.ok(ass.includes(',Top,,0,0,0,,{\\an8'));
  assert.ok(ass.includes(',Bottom,,0,0,0,,{\\an2'));
  assert.ok(ass.includes('\\c&H00FF00'));
});

test('subtitle converters produce valid SRT, VTT and TXT outputs', () => {
  const body = [
    { from: 1.25, to: 3.5, content: '第一句字幕' },
    { from: 61.0, to: 65.125, content: '第二句字幕' },
  ];
  const srt = convertBccToSrt(body);
  assert.ok(srt.startsWith('\uFEFF1\n00:00:01,250 --> 00:00:03,500\n第一句字幕'));
  assert.ok(srt.includes('00:01:01,000 --> 00:01:05,125'));

  const vtt = convertBccToVtt(body);
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.ok(vtt.includes('00:00:01.250 --> 00:00:03.500'));

  assert.equal(convertBccToTxt(body), '第一句字幕\n第二句字幕');
});

test('buildExternalCommands safely escapes single quotes for Bash and PowerShell, guards -flag and single-line durl', () => {
  const bash = buildExternalCommands({
    title: "-rock'n'roll $(rm -rf /)",
    videoUrl: 'https://cdn.example.com/v.m4s',
    audioUrl: 'https://cdn.example.com/a.m4s',
    shell: 'bash',
  });
  assert.ok(bash.aria2.includes("'./-rock'\\''n'\\''roll $(rm -rf _)_视频.m4s'"));
  assert.ok(bash.ffmpeg.includes('Referer: https://www.bilibili.com/'));

  const ps = buildExternalCommands({
    title: "rock'n'roll",
    videoUrl: 'https://cdn.example.com/v.m4s',
    audioUrl: 'https://cdn.example.com/a.m4s',
    shell: 'powershell',
  });
  assert.ok(ps.aria2.includes("'rock''n''roll_视频.m4s'"));

  // durl 单流 ffmpeg 不含原始换行符（单行可执行）
  const durlCmd = buildExternalCommands({
    title: '-test',
    durlUrl: 'https://cdn.example.com/only.mp4',
    shell: 'bash',
  });
  assert.ok(!durlCmd.ffmpeg.includes('\n') && !durlCmd.ffmpeg.includes('\r'));
  assert.ok(durlCmd.ffmpeg.includes("'./-test.mp4'"));

  // Emoji 码点 XML 实体解码验证
  const assEmoji = convertDanmakuXmlToAss('<d p="1.0,1,25,16777215,0,0,0,1">&#x1F600;笑死</d>');
  assert.ok(assEmoji.includes('😀笑死'));
});

test('extractCoverUrls strips resize suffixes and upgrades http to https', () => {
  const covers = extractCoverUrls({
    videoData: {
      pic: 'http://i0.hdslb.com/bfs/archive/abc123.jpg@672w_378h_1c.webp',
      pages: [{ page: 1, first_frame: '//i1.hdslb.com/bfs/story/frame.jpg@320w_180h.webp' }],
    },
  });
  assert.equal(covers.length, 2);
  assert.equal(covers[0].url, 'https://i0.hdslb.com/bfs/archive/abc123.jpg');
  assert.equal(covers[1].url, 'https://i1.hdslb.com/bfs/story/frame.jpg');
});

test('extractBangumiEpisodes extracts episodes with preview/VIP tags and dedups', () => {
  const eps = extractBangumiEpisodes({
    mediaInfo: { season_id: 12345, title: '测试番剧' },
    epList: [
      { id: 101, cid: 1001, title: '第1话', long_title: '启程', badge: '' },
      { id: 102, cid: 1002, title: '第2话', long_title: '激战', badge: '会员' },
      { id: 103, cid: 1003, title: 'PV1', long_title: '先导预告', badge: '预告' },
      { id: 101, cid: 1001, title: '重复项', long_title: '' },
    ],
  });
  assert.equal(eps.length, 3);
  assert.equal(eps.seasonId, 12345);
  assert.equal(eps[1].isVip, true);
  assert.equal(eps[2].isPreview, true);
});

test('installBangumiXhrInterceptor fixes URLSearchParams first-param, string bvid and responseType (P0-9)', () => {
  let captured = null;
  class FakeXHR {
    constructor() {
      this._listeners = [];
      this.responseURL = '';
      this.responseType = '';
      this.responseText = '';
    }
    addEventListener(type, fn) {
      if (type === 'load') this._listeners.push(fn);
    }
    trigger() {
      for (const fn of this._listeners) fn();
    }
  }
  const fakeWin = { XMLHttpRequest: FakeXHR, location: { href: 'https://www.bilibili.com/bangumi/play/ep1' } };
  installBangumiXhrInterceptor((payload) => { captured = payload; }, () => {}, fakeWin);

  // 1) 首参数 avid 紧跟问号 + bvid 为字符串（旧版会漏 avid 且把 bvid 变成 NaN）
  const xhr1 = new fakeWin.XMLHttpRequest();
  xhr1.responseURL = 'https://api.bilibili.com/pgc/player/web/playurl?avid=998877&bvid=BV1xx411c7mD&cid=5566&ep_id=123';
  xhr1.responseText = JSON.stringify({ code: 0, result: { video_info: { dash: {} } } });
  xhr1.trigger();

  assert.ok(captured);
  assert.equal(captured.avid, 998877);
  assert.equal(captured.bvid, 'BV1xx411c7mD');
  assert.equal(captured.cid, 5566);
  assert.equal(captured.ep_id, 123);

  // 2) 非 text responseType（如 arraybuffer）不抛出异常
  captured = null;
  const xhr2 = new fakeWin.XMLHttpRequest();
  xhr2.responseURL = 'https://api.bilibili.com/pgc/player/web/playurl?cid=1';
  xhr2.responseType = 'arraybuffer';
  Object.defineProperty(xhr2, 'responseText', {
    get() { throw new Error('InvalidStateError'); },
  });
  assert.doesNotThrow(() => xhr2.trigger());
  assert.equal(captured, null);
});
