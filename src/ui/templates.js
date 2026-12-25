// Shadow DOM 面板声明式 VNode 模板构造器（零 innerHTML、100% WCAG 2.1 AA ARIA 语义、六路由自适应）

import { QUALITY_MAP } from '../shared/constants.js';
import { applyFilenameTemplate, FILENAME_PRESETS, formatEpisodeIndex } from '../shared/filename.js';
import { formatBytes } from '../shared/utils.js';
import { APP_VERSION } from '../shared/version.js';
import { h, vnodeToHtml } from './dom.js';

export { APP_VERSION };

const ROUTE_LABELS = {
  video: '普通投稿',
  bangumi: '番剧 / 影视',
  space: 'UP 主空间',
  medialist: '收藏夹 / 播单',
  toview: '稍后再看',
  cheese: 'B 站课堂',
  other: 'B 站页面',
};

export function renderShellTree(prefs) {
  const collapsed = prefs.panelShow === 'hide';
  return [
    h(
      'button',
      {
        type: 'button',
        className: `bh-fab ${collapsed ? '' : 'bh-hidden'}`.trim(),
        id: 'bh-fab',
        'aria-label': '展开哔哩哔哩下载助手',
      },
      h('span', { className: 'bh-fab-dot', 'aria-hidden': 'true' }),
      h('span', null, '下载助手'),
      h('span', { className: 'bh-fab-badge bh-hidden', id: 'bh-fab-badge' })
    ),
    h(
      'section',
      {
        className: `bh-panel ${collapsed ? 'bh-hidden' : ''}`.trim(),
        id: 'bh-panel',
        role: 'region',
        'aria-label': 'bilibili 哔哩哔哩下载助手',
      },
      h(
        'header',
        { className: 'bh-header' },
        h(
          'div',
          { className: 'bh-brand' },
          h('span', { className: 'bh-logo', 'aria-hidden': 'true' }, 'B'),
          h('span', { className: 'bh-brand-title' }, 'B站下载助手'),
          h('span', { className: 'bh-ver' }, `v${APP_VERSION}`)
        ),
        h(
          'div',
          { className: 'bh-header-actions' },
          h('button', {
            type: 'button',
            className: 'bh-icon-btn',
            id: 'bh-refresh-btn',
            title: '重新解析当前页面',
            'aria-label': '重新解析当前页面',
          }, '↻'),
          h('button', {
            type: 'button',
            className: 'bh-icon-btn',
            id: 'bh-collapse-btn',
            title: '收起面板 (Alt+Shift+B)',
            'aria-label': '收起面板',
          }, '—')
        )
      ),
      h(
        'nav',
        { className: 'bh-tabs', role: 'tablist', 'aria-label': '下载助手功能切换' },
        h('button', {
          type: 'button',
          className: 'bh-tab active',
          id: 'bh-tab-btn-single',
          role: 'tab',
          'data-tab': 'single',
          'aria-selected': 'true',
          'aria-controls': 'bh-tab-single',
          tabindex: '0',
        }, '单集下载'),
        h('button', {
          type: 'button',
          className: 'bh-tab',
          id: 'bh-tab-btn-batch',
          role: 'tab',
          'data-tab': 'batch',
          'aria-selected': 'false',
          'aria-controls': 'bh-tab-batch',
          tabindex: '-1',
        }, '批量队列'),
        h('button', {
          type: 'button',
          className: 'bh-tab',
          id: 'bh-tab-btn-settings',
          role: 'tab',
          'data-tab': 'settings',
          'aria-selected': 'false',
          'aria-controls': 'bh-tab-settings',
          tabindex: '-1',
        }, '设置与历史')
      ),
      h(
        'div',
        { className: 'bh-body' },
        h('div', { id: 'bh-tab-single', className: 'bh-tabpanel', role: 'tabpanel', 'aria-labelledby': 'bh-tab-btn-single' }),
        h('div', { id: 'bh-tab-batch', className: 'bh-tabpanel bh-hidden', role: 'tabpanel', 'aria-labelledby': 'bh-tab-btn-batch' }),
        h('div', { id: 'bh-tab-settings', className: 'bh-tabpanel bh-hidden', role: 'tabpanel', 'aria-labelledby': 'bh-tab-btn-settings' })
      ),
      h(
        'footer',
        { className: 'bh-log-drawer' },
        h(
          'button',
          {
            type: 'button',
            className: 'bh-log-toggle',
            id: 'bh-log-toggle',
            'aria-expanded': 'false',
            'aria-controls': 'bh-log-wrap',
          },
          h('span', null, '运行日志'),
          h('span', { id: 'bh-log-arrow' }, '展开 ▾')
        ),
        h(
          'div',
          { id: 'bh-log-wrap', className: 'bh-hidden' },
          h(
            'div',
            { className: 'bh-btn-row', style: 'padding: 6px 12px 4px;' },
            h('button', { type: 'button', className: 'bh-btn bh-btn-sm', id: 'bh-log-copy' }, '复制日志'),
            h('button', { type: 'button', className: 'bh-btn bh-btn-sm', id: 'bh-log-clear' }, '清空')
          ),
          h('div', { id: 'bh-log-box', className: 'bh-log-box', role: 'log', 'aria-live': 'polite' })
        )
      )
    ),
  ];
}

export function renderSingleTabTree({
  meta,
  parsed,
  selectedVideoIdx,
  selectedAudioIdx,
  singleState,
  cliState,
  subtitles,
  savedLinks = [],
  isNormalMode = false,
  routeInfo = null,
}) {
  const rk = routeInfo?.kind || 'video';
  if (rk === 'space' || rk === 'medialist' || rk === 'toview') {
    return [
      h(
        'div',
        { className: 'bh-card', key: 'route-list-hint' },
        h('div', { className: 'bh-section-title' }, h('span', null, ROUTE_LABELS[rk] || '列表页面')),
        h(
          'div',
          { className: 'bh-status-text' },
          `当前位于${ROUTE_LABELS[rk]}，请前往「批量队列」按需拉取并选择视频下载。`
        ),
        h(
          'div',
          { className: 'bh-btn-row' },
          h('button', { type: 'button', className: 'bh-btn bh-btn-primary', 'data-action': 'goto-batch' }, '打开批量队列')
        )
      ),
    ];
  }

  if (!parsed) {
    return [
      h(
        'div',
        { className: 'bh-card', key: 'loading-card' },
        h('div', { className: 'bh-status-text', 'aria-live': 'polite' }, '正在解析当前页面音视频流…')
      ),
    ];
  }

  if (parsed.code !== 0) {
    return [
      h(
        'div',
        { className: 'bh-card', key: 'err-card' },
        h('div', { className: 'bh-video-title' }, meta?.title || '当前视频'),
        h('div', { className: 'bh-alert bh-alert-err', role: 'alert' }, parsed.message || '未能获取到可下载的流地址'),
        h(
          'div',
          { className: 'bh-btn-row' },
          h('button', { type: 'button', className: 'bh-btn bh-btn-primary', 'data-action': 'reload-page-streams' }, '重试解析')
        )
      ),
    ];
  }

  const videos = parsed.streams?.videos || [];
  const audios = parsed.streams?.audios || [];
  const durl = parsed.streams?.durl || parsed.durl || [];
  const activeVideo = videos[selectedVideoIdx] || videos[0] || null;
  const activeAudio = audios[selectedAudioIdx] || audios[0] || null;
  const estTotal = (activeVideo?.size || 0) + (activeAudio?.size || 0);

  const uniqueQns = [...new Set(videos.map((v) => v.id))].sort((a, b) => b - a);
  const activeQn = activeVideo?.id || 0;
  const codecsForQn = videos.map((v, idx) => ({ v, idx })).filter(({ v }) => v.id === activeQn);

  const qnChips = uniqueQns.map((qn) => {
    const firstIdx = videos.findIndex((v) => v.id === qn);
    const label = parsed.streams?.qualityLabels?.[qn] || QUALITY_MAP[qn] || `${qn}P`;
    return h(
      'button',
      {
        key: `qn-${qn}`,
        type: 'button',
        className: `bh-chip ${qn === activeQn ? 'active' : ''}`.trim(),
        'aria-pressed': String(qn === activeQn),
        'data-action': 'pick-video',
        'data-idx': firstIdx,
      },
      label
    );
  });

  const codecChips = codecsForQn.map(({ v, idx }) =>
    h(
      'button',
      {
        key: `codec-${idx}`,
        type: 'button',
        className: `bh-chip ${idx === selectedVideoIdx ? 'active' : ''}`.trim(),
        'aria-pressed': String(idx === selectedVideoIdx),
        'data-action': 'pick-video',
        'data-idx': idx,
      },
      `${v.codecShort}${v.fps ? ` ${v.fps}fps` : ''}`
    )
  );

  const audioChips = audios.map((a, idx) =>
    h(
      'button',
      {
        key: `audio-${idx}`,
        type: 'button',
        className: `bh-chip ${idx === selectedAudioIdx ? 'active' : ''}`.trim(),
        'aria-pressed': String(idx === selectedAudioIdx),
        'data-action': 'pick-audio',
        'data-idx': idx,
      },
      a.label
    )
  );

  const actionButtons = [];
  if (activeVideo && activeAudio) {
    actionButtons.push(
      h(
        'button',
        {
          key: 'dl-merged',
          type: 'button',
          className: 'bh-btn bh-btn-primary',
          'data-action': 'dl-merged',
          disabled: !!singleState?.busy,
        },
        isNormalMode ? '分开直存音视频' : '合并下载 MP4'
      ),
      h(
        'button',
        {
          key: 'dl-video',
          type: 'button',
          className: 'bh-btn',
          'data-action': 'dl-video-only',
          disabled: !!singleState?.busy,
        },
        '仅视频'
      ),
      h(
        'button',
        {
          key: 'dl-audio',
          type: 'button',
          className: 'bh-btn',
          'data-action': 'dl-audio-only',
          disabled: !!singleState?.busy,
        },
        '仅音频'
      )
    );
  } else if (activeVideo) {
    actionButtons.push(
      h(
        'button',
        {
          key: 'dl-video-sole',
          type: 'button',
          className: 'bh-btn bh-btn-primary',
          'data-action': 'dl-video-only',
          disabled: !!singleState?.busy,
        },
        `下载视频 (${activeVideo.qualityLabel})`
      )
    );
  } else if (durl.length > 0) {
    durl.forEach((seg, idx) => {
      actionButtons.push(
        h(
          'button',
          {
            key: `dl-durl-${idx}`,
            type: 'button',
            className: 'bh-btn bh-btn-primary',
            'data-action': 'dl-durl',
            'data-idx': idx,
            disabled: !!singleState?.busy,
          },
          `下载视频${durl.length > 1 ? ` 分段${idx + 1}` : ''} (${formatBytes(seg.size)})`
        )
      );
    });
  } else {
    actionButtons.push(h('div', { key: 'no-stream', className: 'bh-status-text' }, '暂无可下载流'));
  }

  if (singleState?.busy) {
    actionButtons.push(
      h(
        'button',
        { key: 'cancel-single', type: 'button', className: 'bh-btn bh-btn-danger', 'data-action': 'cancel-single' },
        '取消'
      )
    );
  }

  const subtitleRow =
    Array.isArray(subtitles) && subtitles.length > 0
      ? h(
          'div',
          { key: 'sub-row', className: 'bh-field-row', style: 'margin-top:4px;' },
          h(
            'select',
            { id: 'bh-sub-select', className: 'bh-select', style: 'flex:1;', 'aria-label': '选择字幕语言' },
            subtitles.map((s, idx) => h('option', { key: `sub-${idx}`, value: idx }, `${s.label} (${s.lan})`))
          ),
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'dl-sub', 'data-fmt': 'srt' }, 'SRT'),
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'dl-sub', 'data-fmt': 'vtt' }, 'VTT'),
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'dl-sub', 'data-fmt': 'txt' }, 'TXT')
        )
      : null;

  const cliCard = cliState?.open
    ? h(
        'div',
        { className: 'bh-card', key: 'cli-card' },
        h(
          'div',
          { className: 'bh-section-title' },
          h('span', null, `外部下载器命令 (${cliState.shell === 'powershell' ? 'PowerShell' : 'Bash'})`),
          h(
            'div',
            { className: 'bh-btn-row' },
            h(
              'button',
              { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'toggle-cli-shell' },
              `切换 ${cliState.shell === 'powershell' ? 'Bash' : 'PowerShell'}`
            ),
            h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'close-cli' }, '关闭')
          )
        ),
        h('label', { className: 'bh-label', for: 'bh-cli-aria2' }, 'aria2c + ffmpeg'),
        h('textarea', { className: 'bh-code', readonly: true, id: 'bh-cli-aria2', value: cliState.cmds?.aria2 || '' }, cliState.cmds?.aria2 || ''),
        h(
          'div',
          { className: 'bh-btn-row' },
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'copy-cli', 'data-target': 'bh-cli-ytdlp' }, '复制 yt-dlp'),
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'copy-cli', 'data-target': 'bh-cli-aria2' }, '复制 aria2c'),
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'copy-cli', 'data-target': 'bh-cli-ffmpeg' }, '复制 ffmpeg'),
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'copy-cli', 'data-target': 'bh-cli-curl' }, '复制 curl')
        ),
        h('textarea', { className: 'bh-code bh-hidden', readonly: true, id: 'bh-cli-ytdlp', 'aria-label': 'yt-dlp 命令', value: cliState.cmds?.ytdlp || '' }, cliState.cmds?.ytdlp || ''),
        h('textarea', { className: 'bh-code bh-hidden', readonly: true, id: 'bh-cli-ffmpeg', 'aria-label': 'ffmpeg 命令', value: cliState.cmds?.ffmpeg || '' }, cliState.cmds?.ffmpeg || ''),
        h('textarea', { className: 'bh-code bh-hidden', readonly: true, id: 'bh-cli-curl', 'aria-label': 'curl 命令', value: cliState.cmds?.curl || '' }, cliState.cmds?.curl || '')
      )
    : null;

  return [
    h(
      'div',
      { className: 'bh-card', key: 'single-main-card' },
      h('div', { className: 'bh-video-title', title: meta?.title || '' }, meta?.title || '当前视频'),
      h(
        'div',
        { className: 'bh-meta-row' },
        meta?.bvid ? h('span', { className: 'bh-pill' }, meta.bvid) : null,
        meta?.isCheese ? h('span', { className: 'bh-pill bh-pill-pink' }, '课堂') : null,
        meta?.up ? h('span', { className: 'bh-pill' }, `UP: ${meta.up}`) : null,
        isNormalMode ? h('span', { className: 'bh-pill bh-pill-warn' }, '普通模式（单流直存）') : null,
        estTotal > 0 ? h('span', { className: 'bh-pill bh-pill-blue' }, `预计 ${formatBytes(estTotal)}`) : null,
        activeVideo?.backups?.length
          ? h('span', { className: 'bh-pill bh-pill-ok' }, `${activeVideo.backups.length + 1} 个 CDN 节点`)
          : null
      ),
      videos.length
        ? h(
            'div',
            { className: 'bh-field', key: 'qn-field' },
            h('span', { className: 'bh-section-title' }, '清晰度'),
            h('div', { className: 'bh-chip-group' }, qnChips)
          )
        : null,
      videos.length
        ? h(
            'div',
            { className: 'bh-field', key: 'codec-field' },
            h('span', { className: 'bh-section-title' }, '视频编码'),
            h('div', { className: 'bh-chip-group' }, codecChips)
          )
        : null,
      audios.length
        ? h(
            'div',
            { className: 'bh-field', key: 'audio-field' },
            h('span', { className: 'bh-section-title' }, '音轨'),
            h('div', { className: 'bh-chip-group' }, audioChips)
          )
        : null,
      h('div', { className: 'bh-btn-row', style: 'margin-top:4px;' }, actionButtons),
      h(
        'div',
        {
          id: 'bh-single-progress',
          className: `bh-progress-wrap ${singleState?.status ? '' : 'bh-hidden'}`.trim(),
          'aria-live': 'polite',
        },
        h(
          'div',
          { className: 'bh-progress-track' },
          h('div', { className: 'bh-progress-fill', style: `width:${Math.min(100, Math.max(0, singleState?.pct || 0))}%` })
        ),
        h('div', { className: 'bh-status-text' }, singleState?.status || '')
      ),
      h(
        'div',
        { id: 'bh-saved-links', className: 'bh-saved-links' },
        savedLinks.map((lk, idx) =>
          h(
            'a',
            { key: `saved-${idx}-${lk.url}`, className: 'bh-saved-link', href: lk.url, download: lk.filename },
            `📥 ${lk.filename}${lk.size ? ` (${formatBytes(lk.size)})` : ''}`
          )
        )
      )
    ),
    h(
      'div',
      { className: 'bh-card', key: 'extras-card' },
      h('div', { className: 'bh-section-title' }, h('span', null, '媒体辅助（按需触发）')),
      h(
        'div',
        { className: 'bh-btn-row' },
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'dl-cover' }, '高清封面'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'dl-danmaku-ass' }, '弹幕 ASS'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'dl-danmaku-xml' }, '弹幕 XML'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'load-subs' }, 'CC 字幕'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'open-cli' }, '外部命令')
      ),
      subtitleRow,
      h('div', { id: 'bh-extras-status', className: 'bh-status-text', 'aria-live': 'polite' })
    ),
    cliCard,
  ];
}

export function renderQueueListRowsTree(queueUI) {
  const filtered = queueUI.filteredIndices || [];
  const pageSize = 100;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(totalPages, Math.max(1, queueUI.page || 1));
  const slice = filtered.slice((page - 1) * pageSize, page * pageSize);

  if (slice.length === 0) {
    return [h('div', { key: 'q-empty', className: 'bh-status-text' }, '无匹配视频')];
  }

  return slice.map((origIdx) => {
    const ep = queueUI.items[origIdx];
    const checked = queueUI.selected.has(origIdx);
    const done = queueUI.doneSet.has(ep.cid);
    const idxStr = formatEpisodeIndex(origIdx + 1, queueUI.items.length);
    return h(
      'label',
      { key: `q-row-${origIdx}-${ep.cid || ep.bvid || origIdx}`, className: `bh-queue-item ${done ? 'is-done' : ''}`.trim() },
      h('input', { type: 'checkbox', 'data-action': 'q-toggle', 'data-idx': origIdx, checked }),
      h('span', { className: 'bh-queue-idx' }, idxStr),
      h('span', { className: 'bh-queue-title', title: ep.title || ep.bvid || '' }, ep.title || ep.bvid || ''),
      ep.isVip ? h('span', { className: 'bh-pill bh-pill-pink' }, '会员') : null,
      ep.isPreview ? h('span', { className: 'bh-pill bh-pill-warn' }, '预告') : null,
      done ? h('span', { className: 'bh-pill bh-pill-ok' }, '已下') : null
    );
  });
}

export function renderHistoryListRowsTree(historyItems) {
  if (!historyItems || historyItems.length === 0) {
    return [h('div', { key: 'hist-empty', className: 'bh-status-text' }, '暂无下载历史记录')];
  }
  return historyItems.map((it) => {
    const safeHref = /^https:\/\/(www\.)?bilibili\.com\//i.test(String(it.url || '')) ? it.url : '#';
    const linkProps =
      safeHref === '#'
        ? { className: 'bh-history-title', href: '#', title: it.title || '' }
        : { className: 'bh-history-title', href: safeHref, target: '_blank', rel: 'noopener noreferrer', title: it.title || '' };
    const subParts = [it.bvid || '', it.qn ? `· ${it.qn}` : '', it.size ? `· ${formatBytes(it.size)}` : ''].filter(Boolean).join(' ');
    return h(
      'div',
      { key: `hist-${it.id}`, className: 'bh-history-item' },
      h(
        'div',
        { className: 'bh-history-info' },
        h('a', linkProps, it.title || ''),
        h('div', { className: 'bh-history-sub' }, subParts)
      ),
      h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'hist-del', 'data-id': it.id }, '删除')
    );
  });
}

export function renderBatchTabTree({
  batch,
  collectionCount,
  collectionLabel,
  hasUp,
  upName,
  doneCount,
  upKeyword,
  queueUI,
  routeInfo = null,
  checkpoint = null,
}) {
  const riskBadge =
    batch.riskState === 'cooldown'
      ? h('span', { className: 'bh-pill bh-pill-err' }, '风控冷却中')
      : batch.riskState === 'slowdown'
        ? h('span', { className: 'bh-pill bh-pill-warn' }, '自适应放慢')
        : h('span', { className: 'bh-pill bh-pill-ok' }, '安全节拍');

  const pct =
    batch.totalCount > 0 ? Math.min(100, Math.round(((batch.okCount + batch.skipCount + batch.failCount) / batch.totalCount) * 100)) : 0;

  const integrity = batch.lastUplist;
  let integrityNode = h('div', { id: 'up-integrity', className: 'bh-hidden', key: 'up-integrity' });
  if (integrity) {
    const expected = Number(integrity.expected || integrity.got || 0);
    const got = Number(integrity.got || 0);
    const missing = Math.max(0, expected - got);
    const statusLabel = integrity.cool
      ? `冷却中（剩 ${Math.max(1, Math.ceil((integrity.coolWait || 0) / 60))} 分钟）`
      : integrity.cached
        ? '本地缓存'
        : integrity.partial || missing > 0
          ? '部分列表'
          : '完整';
    const cacheTimeStr = integrity.cacheTs ? new Date(integrity.cacheTs).toLocaleTimeString([], { hour12: false }) : '实时';
    const isComplete = !integrity.cool && !integrity.cached && !integrity.partial && missing === 0;
    const alertClass = integrity.cool ? 'bh-alert bh-alert-err' : isComplete ? 'bh-alert bh-alert-ok' : 'bh-alert';
    const stateStr = isComplete ? 'complete' : integrity.cool ? 'cool' : integrity.cached ? 'cached' : 'partial';

    integrityNode = h(
      'div',
      { id: 'up-integrity', key: 'up-integrity', className: alertClass, 'data-integrity-state': stateStr, 'aria-live': 'polite' },
      h(
        'div',
        { className: 'bh-field-row' },
        h('span', null, `列表完整性：预期 ${expected} / 实际 ${got} / 缺 ${missing} · ${statusLabel}（${cacheTimeStr}）`),
        !isComplete
          ? h(
              'button',
              {
                type: 'button',
                className: 'bh-btn bh-btn-sm',
                'data-action': 'batch-refetch-up',
                disabled: !!batch.running,
              },
              '重抓完整列表'
            )
          : null
      )
    );
  }

  // IndexedDB 断点续传恢复条
  const checkpointBanner =
    checkpoint && !batch.running && Array.isArray(checkpoint.items) && checkpoint.nextIndex < checkpoint.items.length
      ? h(
          'div',
          { className: 'bh-alert', id: 'bh-checkpoint-banner', key: 'ckpt-banner', 'aria-live': 'polite' },
          h(
            'div',
            { className: 'bh-field' },
            h(
              'span',
              null,
              `发现未完成队列：${checkpoint.sourceLabel || checkpoint.bucketKey || '批量任务'}（剩余 ${checkpoint.items.length - checkpoint.nextIndex}/${checkpoint.items.length} 集）`
            ),
            h(
              'div',
              { className: 'bh-btn-row' },
              h('button', { type: 'button', className: 'bh-btn bh-btn-sm bh-btn-primary', 'data-action': 'batch-resume-checkpoint' }, '恢复继续下载'),
              h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'batch-discard-checkpoint' }, '丢弃进度')
            )
          )
        )
      : null;

  // 路由专属入口按钮（支持收藏夹 / 稍后再看 / 课堂 / UP 空间）
  const rk = routeInfo?.kind || 'video';
  const routeActionRow =
    rk === 'medialist'
      ? h(
          'div',
          { className: 'bh-btn-row', key: 'route-fav' },
          h(
            'button',
            {
              type: 'button',
              className: 'bh-btn bh-btn-primary',
              'data-action': 'batch-fetch-fav',
              disabled: !!batch.running,
            },
            routeInfo?.mediaId ? `获取当前收藏夹 (ID: ${routeInfo.mediaId})` : '获取当前收藏夹列表'
          )
        )
      : rk === 'toview'
        ? h(
            'div',
            { className: 'bh-btn-row', key: 'route-toview' },
            h(
              'button',
              {
                type: 'button',
                className: 'bh-btn bh-btn-primary',
                'data-action': 'batch-fetch-toview',
                disabled: !!batch.running,
              },
              '获取「稍后再看」队列'
            )
          )
        : rk === 'cheese'
          ? h(
              'div',
              { className: 'bh-btn-row', key: 'route-cheese' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'bh-btn bh-btn-primary',
                  'data-action': 'batch-fetch-cheese',
                  disabled: !!batch.running,
                },
                '获取当前课堂全部章节'
              )
            )
          : null;

  let selectorNode = null;
  if (queueUI?.active && queueUI.items.length > 0) {
    const filtered = queueUI.filteredIndices || [];
    const pageSize = 100;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const page = Math.min(totalPages, Math.max(1, queueUI.page || 1));

    selectorNode = h(
      'div',
      { className: 'bh-card', key: 'queue-selector' },
      h(
        'div',
        { className: 'bh-section-title' },
        h('span', null, queueUI.sourceLabel),
        h('span', { className: 'bh-pill bh-pill-pink' }, `已选 ${queueUI.selected.size}/${queueUI.items.length}`)
      ),
      h(
        'div',
        { className: 'bh-btn-row' },
        h('input', {
          type: 'text',
          className: 'bh-input',
          style: 'flex:1;',
          id: 'bh-q-range',
          'aria-label': '按序号范围选择分集',
          placeholder: '范围如 1-10, 15, 20-25',
          value: queueUI.rangeExpr || '',
        }),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'q-apply-range' }, '应用范围')
      ),
      h(
        'div',
        { className: 'bh-btn-row' },
        h('input', {
          type: 'text',
          className: 'bh-input',
          style: 'flex:1;',
          id: 'bh-q-search',
          'aria-label': '按关键词筛选队列标题',
          placeholder: '关键词筛选标题…',
          value: queueUI.search || '',
        })
      ),
      h(
        'div',
        { className: 'bh-btn-row' },
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'q-all' }, '全选'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'q-none' }, '全不选'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'q-invert' }, '反选'),
        h(
          'label',
          { className: 'bh-check-label' },
          h('input', { type: 'checkbox', 'data-action': 'q-filter-done', checked: !!queueUI.hideDone }),
          '隐藏已下'
        ),
        queueUI.isBangumi
          ? h(
              'label',
              { className: 'bh-check-label' },
              h('input', { type: 'checkbox', 'data-action': 'q-filter-pv', checked: !!queueUI.hidePv }),
              '过滤预告/PV'
            )
          : null
      ),
      h(
        'div',
        { className: 'bh-btn-row' },
        h(
          'label',
          { className: 'bh-check-label' },
          h('input', { type: 'checkbox', 'data-action': 'q-opt-audio', checked: !!queueUI.audioOnly }),
          '仅提取音频'
        ),
        h(
          'label',
          { className: 'bh-check-label' },
          h('input', { type: 'checkbox', 'data-action': 'q-opt-sidecar', checked: !!queueUI.includeSidecar }),
          '附带伴生媒体包 (.nfo/封面/弹幕/字幕，需文件夹)'
        )
      ),
      h('div', { className: 'bh-queue-list', id: 'bh-queue-list' }, renderQueueListRowsTree(queueUI)),
      totalPages > 1
        ? h(
            'div',
            { className: 'bh-field-row' },
            h(
              'button',
              { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'q-page', 'data-dir': '-1', disabled: page <= 1 },
              '上一页'
            ),
            h('span', { className: 'bh-label' }, `第 ${page}/${totalPages} 页（筛选命中 ${filtered.length} 条）`),
            h(
              'button',
              { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'q-page', 'data-dir': '1', disabled: page >= totalPages },
              '下一页'
            )
          )
        : null,
      h(
        'div',
        { className: 'bh-btn-row' },
        h(
          'button',
          {
            type: 'button',
            className: 'bh-btn bh-btn-primary',
            'data-action': 'q-start',
            disabled: queueUI.selected.size === 0 || !!batch.running,
          },
          `开始下载所选 (${queueUI.selected.size})`
        ),
        h('button', { type: 'button', className: 'bh-btn', 'data-action': 'q-close' }, '关闭队列')
      )
    );
  }

  return [
    checkpointBanner,
    h(
      'div',
      { className: 'bh-card', key: 'batch-entry-card' },
      h('div', { className: 'bh-section-title' }, h('span', null, `批量任务入口 · ${ROUTE_LABELS[rk] || 'B 站'}`), riskBadge),
      routeActionRow,
      rk === 'video' || rk === 'bangumi' || collectionCount > 0
        ? h(
            'div',
            { className: 'bh-btn-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'bh-btn bh-btn-primary',
                'data-action': 'batch-open-collection',
                disabled: !!batch.running || collectionCount === 0,
              },
              collectionCount > 0 ? `${collectionLabel || '合集/多P'} (${collectionCount})` : '未检测到合集/多P/番剧'
            )
          )
        : null,
      hasUp || rk === 'space'
        ? h(
            'div',
            { className: 'bh-btn-row' },
            h('input', {
              type: 'text',
              className: 'bh-input',
              style: 'flex:1;',
              id: 'bh-up-keyword',
              'aria-label': '筛选 UP 投稿关键词',
              placeholder: '可选：筛选 UP 投稿关键词',
              value: upKeyword || '',
              disabled: !!batch.running,
            }),
            h(
              'button',
              {
                type: 'button',
                className: 'bh-btn bh-btn-secondary',
                'data-action': 'batch-fetch-up',
                disabled: !!batch.running,
              },
              `获取 ${upName || (routeInfo?.mid ? `UP(${routeInfo.mid})` : 'UP')} 全部视频`
            )
          )
        : null,
      h(
        'div',
        { className: 'bh-field-row' },
        h('span', { className: 'bh-label' }, `本页已记账：${doneCount} 集`),
        h(
          'button',
          { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'batch-clear-done', disabled: !!batch.running },
          '清空本页记录'
        )
      ),
      integrityNode
    ),
    selectorNode,
    h(
      'div',
      { className: 'bh-card', key: 'batch-exec-card' },
      h(
        'div',
        { className: 'bh-section-title' },
        h('span', null, '执行状态'),
        h('span', null, batch.running ? `${batch.currentIndex}/${batch.totalCount}` : batch.phase === 'idle' ? '空闲' : batch.phase)
      ),
      h(
        'div',
        { className: 'bh-progress-wrap' },
        h('div', { className: 'bh-progress-track' }, h('div', { className: 'bh-progress-fill', style: `width:${pct}%` })),
        h('div', { id: 'batch-status', className: 'bh-status-text', 'aria-live': 'polite' }, batch.lastStatus || '等待启动批量任务')
      ),
      h(
        'div',
        { className: 'bh-btn-row' },
        batch.running && batch.phase !== 'listing'
          ? h('button', { type: 'button', className: 'bh-btn', 'data-action': 'batch-pause' }, batch.paused ? '继续' : '暂停')
          : null,
        batch.running
          ? h('button', { type: 'button', className: 'bh-btn bh-btn-danger', 'data-action': 'batch-cancel' }, '取消任务')
          : null,
        !batch.running && batch.failItems.length > 0
          ? h(
              'button',
              { type: 'button', className: 'bh-btn bh-btn-secondary', 'data-action': 'batch-retry-failed' },
              `重试失败项 (${batch.failItems.length})`
            )
          : null
      ),
      batch.failLog.length > 0
        ? h(
            'details',
            { key: 'fail-details' },
            h('summary', { className: 'bh-label', style: 'cursor:pointer;' }, `失败明细 (${batch.failLog.length})`),
            h(
              'div',
              { className: 'bh-log-box', style: 'margin-top:4px;' },
              batch.failLog.map((l, idx) => h('p', { key: `fl-${idx}` }, l))
            )
          )
        : null
    ),
  ];
}

export function renderSettingsTabTree({ prefs, historyItems, historyQuery, sampleCtx }) {
  const preview = applyFilenameTemplate(
    prefs.filenameTemplate,
    sampleCtx || {
      index: 1,
      total: 24,
      title: '示例视频标题：4K 演示',
      bvid: 'BV1xx411c7mD',
      up: '示例UP主',
      qn: '1080P 高清',
      codec: 'AVC',
      page: 1,
      part: '第1集',
    }
  );

  const qnOptions = [
    h('option', { key: 'qn-auto', value: '', selected: !prefs.batchQn }, '跟随播放器'),
    ...Object.entries(QUALITY_MAP)
      .sort((a, b) => Number(b[0]) - Number(a[0]))
      .map(([qn, label]) =>
        h('option', { key: `qn-${qn}`, value: qn, selected: String(prefs.batchQn) === qn }, label)
      ),
  ];

  return [
    h(
      'div',
      { className: 'bh-card', key: 'prefs-card' },
      h('div', { className: 'bh-section-title' }, h('span', null, '下载与界面偏好')),
      h(
        'div',
        { className: 'bh-field-row' },
        h('label', { className: 'bh-label', for: 'bh-pref-downloadMode' }, '下载引擎模式'),
        h(
          'select',
          { id: 'bh-pref-downloadMode', className: 'bh-select bh-select-compact', 'data-pref': 'downloadMode', value: prefs.downloadMode },
          h('option', { value: 'advanced', selected: prefs.downloadMode === 'advanced' }, '高级模式（无损合并/断点续传）'),
          h('option', { value: 'normal', selected: prefs.downloadMode === 'normal' }, '普通模式（单流直链）')
        )
      ),
      h(
        'div',
        { className: 'bh-field-row' },
        h('label', { className: 'bh-label', for: 'bh-pref-mergeMode' }, '音视频自动合并'),
        h(
          'select',
          { id: 'bh-pref-mergeMode', className: 'bh-select bh-select-compact', 'data-pref': 'mergeMode', value: prefs.mergeMode },
          h('option', { value: 'on', selected: prefs.mergeMode === 'on' }, '开启（推荐）'),
          h('option', { value: 'off', selected: prefs.mergeMode === 'off' }, '关闭（始终分开保存）')
        )
      ),
      h(
        'div',
        { className: 'bh-field-row' },
        h('label', { className: 'bh-label', for: 'bh-pref-theme' }, '界面主题'),
        h(
          'select',
          { id: 'bh-pref-theme', className: 'bh-select bh-select-compact', 'data-pref': 'theme', value: prefs.theme },
          h('option', { value: 'auto', selected: prefs.theme === 'auto' }, '跟随系统'),
          h('option', { value: 'light', selected: prefs.theme === 'light' }, '浅色'),
          h('option', { value: 'dark', selected: prefs.theme === 'dark' }, '深色')
        )
      ),
      h(
        'div',
        { className: 'bh-field-row' },
        h('label', { className: 'bh-label', for: 'bh-pref-batchQn' }, '批量默认清晰度'),
        h(
          'select',
          { id: 'bh-pref-batchQn', className: 'bh-select bh-select-compact', 'data-pref': 'batchQn', value: String(prefs.batchQn || '') },
          qnOptions
        )
      ),
      h(
        'div',
        { className: 'bh-field-row' },
        h('label', { className: 'bh-label', for: 'bh-pref-batchDelay' }, '批量防风控间隔'),
        h(
          'select',
          { id: 'bh-pref-batchDelay', className: 'bh-select bh-select-compact', 'data-pref': 'batchDelay', value: String(prefs.batchDelay) },
          h('option', { value: '1', selected: prefs.batchDelay === 1 }, '1 秒（极速）'),
          h('option', { value: '3', selected: prefs.batchDelay === 3 }, '3 秒（推荐）'),
          h('option', { value: '6', selected: prefs.batchDelay === 6 }, '6 秒（稳健）'),
          h('option', { value: '12', selected: prefs.batchDelay === 12 }, '12 秒（保守）'),
          h('option', { value: '18', selected: prefs.batchDelay === 18 }, '18 秒（超长列表）')
        )
      ),
      h(
        'div',
        { className: 'bh-field-row' },
        h('label', { className: 'bh-label', for: 'bh-pref-prefCodec' }, '默认视频编码'),
        h(
          'select',
          { id: 'bh-pref-prefCodec', className: 'bh-select bh-select-compact', 'data-pref': 'prefCodec', value: prefs.prefCodec },
          h('option', { value: 'auto', selected: prefs.prefCodec === 'auto' }, '自动（优先 AVC 兼容）'),
          h('option', { value: 'avc', selected: prefs.prefCodec === 'avc' }, 'H.264 / AVC'),
          h('option', { value: 'hevc', selected: prefs.prefCodec === 'hevc' }, 'H.265 / HEVC'),
          h('option', { value: 'av1', selected: prefs.prefCodec === 'av1' }, 'AV1')
        )
      ),
      h(
        'div',
        { className: 'bh-field-row' },
        h('label', { className: 'bh-label', for: 'bh-pref-prefAudio' }, '默认音轨偏好'),
        h(
          'select',
          { id: 'bh-pref-prefAudio', className: 'bh-select bh-select-compact', 'data-pref': 'prefAudio', value: prefs.prefAudio },
          h('option', { value: 'best', selected: prefs.prefAudio === 'best' }, '最高码率 AAC（通用）'),
          h('option', { value: 'flac', selected: prefs.prefAudio === 'flac' }, 'Hi-Res 无损 FLAC'),
          h('option', { value: 'dolby', selected: prefs.prefAudio === 'dolby' }, '杜比全景声')
        )
      )
    ),
    h(
      'div',
      { className: 'bh-card', key: 'tpl-card' },
      h('div', { className: 'bh-section-title' }, h('span', null, '自定义命名模板')),
      h(
        'div',
        { className: 'bh-chip-group' },
        FILENAME_PRESETS.map((p) =>
          h(
            'button',
            {
              key: `tpl-${p.template}`,
              type: 'button',
              className: `bh-chip ${prefs.filenameTemplate === p.template ? 'active' : ''}`.trim(),
              'data-action': 'apply-tpl',
              'data-tpl': p.template,
            },
            p.label
          )
        )
      ),
      h('input', {
        type: 'text',
        className: 'bh-input',
        id: 'bh-tpl-input',
        'aria-label': '自定义文件名模板',
        value: prefs.filenameTemplate,
        placeholder: '{index}_{title}',
      }),
      h('div', { className: 'bh-status-text' }, '预览：', h('code', { id: 'bh-tpl-preview' }, `${preview}.mp4`))
    ),
    h(
      'div',
      { className: 'bh-card', key: 'hist-card' },
      h(
        'div',
        { className: 'bh-section-title' },
        h('span', null, `下载历史 (${(historyItems || []).length})`),
        h(
          'div',
          { className: 'bh-btn-row' },
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'hist-export' }, '导出 JSON'),
          h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'hist-import' }, '导入')
        )
      ),
      h('input', { type: 'file', id: 'bh-hist-file', accept: 'application/json', className: 'bh-hidden', 'aria-label': '导入历史 JSON 文件' }),
      h('input', {
        type: 'text',
        className: 'bh-input',
        id: 'bh-hist-search',
        'aria-label': '搜索下载历史',
        placeholder: '搜索标题 / BV 号 / UP 主…',
        value: historyQuery || '',
      }),
      h('div', { className: 'bh-history-list', id: 'bh-history-list' }, renderHistoryListRowsTree(historyItems)),
      h(
        'div',
        { className: 'bh-btn-row' },
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'export-diagnostic' }, '导出脱敏诊断包'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'maint-clear-up' }, '清理 UP 列表缓存'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm', 'data-action': 'maint-clear-nomerge' }, '重置分开保存记忆'),
        h('button', { type: 'button', className: 'bh-btn bh-btn-sm bh-btn-danger', 'data-action': 'hist-clear-all' }, '清空历史')
      )
    ),
  ];
}

// 兼容导出：纯字符串 HTML 序列化（仅供离线测试/契约断言使用，运行时 100% 走 patchChildren，零 innerHTML）
export const renderShellHtml = (prefs) => vnodeToHtml(renderShellTree(prefs));
export const renderSingleTabHtml = (args) => vnodeToHtml(renderSingleTabTree(args));
export const renderQueueListRowsHtml = (queueUI) => vnodeToHtml(renderQueueListRowsTree(queueUI));
export const renderHistoryListRowsHtml = (historyItems) => vnodeToHtml(renderHistoryListRowsTree(historyItems));
export const renderBatchTabHtml = (args) => vnodeToHtml(renderBatchTabTree(args));
export const renderSettingsTabHtml = (args) => vnodeToHtml(renderSettingsTabTree(args));
