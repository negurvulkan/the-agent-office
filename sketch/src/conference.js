// Zoom-style multi-office conference mode with selectable splitscreen layouts & live 3D tiles.
import { W, bus } from 'cw/core.js';
import {
  CONFERENCE_LAYOUTS,
  CAMERA_PRESETS,
  DEFAULT_LAYOUT_ID,
  getConferenceLayout,
  layoutLabel,
  cameraPresetLabel,
  nextCameraPreset,
  isSpotlightLayout,
  resolveConferenceSlots,
  recommendLayoutForCount,
  buildTileEmbedUrl,
} from 'cw/conference-logic.js';

const STORAGE_LAYOUT = 'tao-conf-layout-v1';
const STORAGE_MODE = 'tao-conf-mode-v1';
const STORAGE_CAM = 'tao-conf-cam-v1';

const LAYOUT_ICONS = {
  'split-2': '<rect x="2.5" y="4.5" width="8.5" height="15" rx="1.5"/><rect x="13" y="4.5" width="8.5" height="15" rx="1.5"/>',
  'grid-4': '<rect x="2.5" y="3.5" width="8.5" height="7.5" rx="1.3"/><rect x="13" y="3.5" width="8.5" height="7.5" rx="1.3"/><rect x="2.5" y="13" width="8.5" height="7.5" rx="1.3"/><rect x="13" y="13" width="8.5" height="7.5" rx="1.3"/>',
  'spotlight-4': '<rect x="2.5" y="3.5" width="12.5" height="17" rx="1.5"/><rect x="16.5" y="3.5" width="5" height="4.8" rx="1"/><rect x="16.5" y="9.6" width="5" height="4.8" rx="1"/><rect x="16.5" y="15.7" width="5" height="4.8" rx="1"/>',
  'spotlight-5': '<rect x="2.5" y="3.5" width="19" height="11" rx="1.5"/><rect x="2.5" y="16" width="4" height="4.5" rx="1"/><rect x="7.5" y="16" width="4" height="4.5" rx="1"/><rect x="12.5" y="16" width="4" height="4.5" rx="1"/><rect x="17.5" y="16" width="4" height="4.5" rx="1"/>',
  'grid-6': '<rect x="2.5" y="4" width="5.5" height="7" rx="1"/><rect x="9.25" y="4" width="5.5" height="7" rx="1"/><rect x="16" y="4" width="5.5" height="7" rx="1"/><rect x="2.5" y="13" width="5.5" height="7" rx="1"/><rect x="9.25" y="13" width="5.5" height="7" rx="1"/><rect x="16" y="13" width="5.5" height="7" rx="1"/>',
  'grid-9': '<rect x="2.5" y="3" width="5.5" height="5" rx="1"/><rect x="9.25" y="3" width="5.5" height="5" rx="1"/><rect x="16" y="3" width="5.5" height="5" rx="1"/><rect x="2.5" y="9.5" width="5.5" height="5" rx="1"/><rect x="9.25" y="9.5" width="5.5" height="5" rx="1"/><rect x="16" y="9.5" width="5.5" height="5" rx="1"/><rect x="2.5" y="16" width="5.5" height="5" rx="1"/><rect x="9.25" y="16" width="5.5" height="5" rx="1"/><rect x="16" y="16" width="5.5" height="5" rx="1"/>',
};

const safeHex = (c, fb = '#FC8416') => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim() : fb);

function readStorage(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore restricted storage
  }
}

export function createConference({ root, esc, pv, stateOf, chip, toast, lang = 'de', onOpenChange }) {
  const de = lang === 'de';
  const zhMode = lang === 'zh';
  const t = (deText, enText, zhText) => (de ? deText : zhMode ? zhText : enText);

  const nDock = document.createElement('div');
  nDock.className = 'confdock';
  root.append(nDock);

  const nConf = document.createElement('section');
  nConf.className = 'conf off';
  nConf.id = 'office-conference';
  nConf.setAttribute('role', 'dialog');
  nConf.setAttribute('aria-modal', 'true');
  nConf.setAttribute('aria-label', t('Konferenzmodus', 'Conference Mode', '多办公室会议视图'));
  root.append(nConf);

  let open = false;
  let savedLayout = readStorage(STORAGE_LAYOUT, '');
  let layoutId = CONFERENCE_LAYOUTS.some((l) => l.id === savedLayout) ? savedLayout : DEFAULT_LAYOUT_ID;
  let hasExplicitLayout = !!savedLayout;
  let renderMode = readStorage(STORAGE_MODE, '3d') === 'compact' ? 'compact' : '3d';
  let globalCam = CAMERA_PRESETS.some((c) => c.id === readStorage(STORAGE_CAM, 'board'))
    ? readStorage(STORAGE_CAM, 'board')
    : 'board';
  let sessions = [];
  let hereId = null;
  let spotlightId = '';
  let page = 0;
  let slotOverrides = {}; // slotIndex -> sessionId
  const tileCams = new Map(); // sessionId -> camId
  let replyOpenId = '';
  let replyDraft = '';
  let prevFocus = null;

  // Persistent DOM shell & live iframe pool (reused across layout changes & status updates!)
  let shellBuilt = false;
  let elHeader = null;
  let elGrid = null;
  let elFooter = null;
  const iframePool = new Map(); // sessionId -> { iframe, loaded, fps, cam }
  const slotNodes = []; // slotIndex -> { tile, top, media, bottom, sessionId, mode, replyOpen }

  const stateLabel = (st) => ({
    wait: t('Wartet', 'Waiting', '等待你'),
    busy: t('Aktiv', 'Busy', '进行中'),
    new: t('Fertig (neu)', 'Done (new)', '有新内容'),
    done: t('Fertig', 'Done', '已完成'),
    fail: t('Fehler', 'Error', '出错'),
    stop: t('Gestoppt', 'Stopped', '已停止'),
    out: t('Limit', 'Limit', '额度用完'),
    idle: t('Bereit', 'Idle', '空闲'),
    lost: t('Getrennt', 'Offline', '未连接'),
  }[stateOf(st)] ?? t('Bereit', 'Idle', '空闲'));

  function postToTile(entry, msg) {
    try {
      entry?.iframe?.contentWindow?.postMessage(msg, location.origin);
    } catch {
      // Ignore cross-lifecycle frame errors
    }
  }

  function ensureShell() {
    if (shellBuilt) return;
    shellBuilt = true;
    nConf.innerHTML = `<header class="conf-hd"></header><div class="conf-stage"><div class="conf-grid"></div></div><footer class="conf-ft"></footer>`;
    elHeader = nConf.querySelector('.conf-hd');
    elGrid = nConf.querySelector('.conf-grid');
    elFooter = nConf.querySelector('.conf-ft');
  }

  function destroyIframes() {
    for (const entry of iframePool.values()) {
      try {
        entry.iframe.src = 'about:blank';
        entry.iframe.remove();
      } catch {
        // Ignore teardown errors
      }
    }
    iframePool.clear();
  }

  function getOrCreateIframe(sessionId, fps) {
    const cam = tileCams.get(sessionId) || globalCam;
    let entry = iframePool.get(sessionId);
    if (entry) {
      if (entry.fps !== fps) {
        entry.fps = fps;
        postToTile(entry, { type: 'ao:embed-fps', fps });
      }
      if (entry.cam !== cam) {
        entry.cam = cam;
        postToTile(entry, { type: 'ao:embed-camera', cam });
      }
      return entry;
    }

    const iframe = document.createElement('iframe');
    iframe.className = 'conf-frame';
    iframe.setAttribute('loading', 'eager');
    iframe.setAttribute('tabindex', '-1');
    iframe.setAttribute('title', sessionId);
    const src = buildTileEmbedUrl({
      baseHref: location.href,
      sessionId,
      live: !!W.watch,
      lang,
      roomLayout: W.layout?.id || '',
      time: W.env?.name || '',
      cam,
      fps,
    });
    entry = { iframe, loaded: false, fps, cam };
    iframe.addEventListener('load', () => {
      entry.loaded = true;
      iframe.classList.add('ready');
      iframe.parentElement?.querySelector('.conf-loading')?.remove();
    });
    iframe.src = src;
    iframePool.set(sessionId, entry);
    return entry;
  }

  function renderDock() {
    if (W.embed) {
      nDock.innerHTML = '';
      return;
    }
    const total = sessions.length;
    const busyCount = sessions.filter((s) => stateOf(s.state) === 'busy').length;
    const waitCount = sessions.filter((s) => stateOf(s.state) === 'wait').length;
    nDock.innerHTML = `<button type="button" class="conf-pill${open ? ' on' : ''}${waitCount > 0 ? ' alert' : ''}" data-cf="toggle" aria-controls="office-conference" aria-expanded="${open}" title="${esc(t('Konferenzmodus · Mehrere Büros im Splitscreen', 'Conference Mode · Multi-office split screen', '会议模式 · 多办公室分屏视图'))}">
      <svg class="conf-ico" viewBox="0 0 24 24" aria-hidden="true">${LAYOUT_ICONS[layoutId] || LAYOUT_ICONS['grid-4']}</svg>
      <span class="conf-meta">
        <b>${esc(t('Konferenz', 'Conference', '多屏视图'))}</b>
        <small>${total > 1 ? `${total} ${esc(t('Büros', 'Offices', '个'))}${busyCount ? ` · ${busyCount} ${esc(t('aktiv', 'busy', '忙'))}` : ''}` : esc(getConferenceLayout(layoutId).short)}</small>
      </span>
      <span class="kbd">V</span>
    </button>`;
  }

  function renderHeader(resolved) {
    const busyCount = sessions.filter((s) => stateOf(s.state) === 'busy').length;
    const waitCount = sessions.filter((s) => stateOf(s.state) === 'wait').length;

    const layoutButtons = CONFERENCE_LAYOUTS.map((l, idx) => {
      const active = l.id === resolved.layout.id;
      return `<button type="button" class="conf-lay${active ? ' on' : ''}" data-cf="layout" data-id="${esc(l.id)}" aria-pressed="${active}" title="${esc(layoutLabel(l, lang))} (${idx + 1})">
        <svg viewBox="0 0 24 24" aria-hidden="true">${LAYOUT_ICONS[l.id] || ''}</svg>
        <span>${esc(l.short)}</span>
      </button>`;
    }).join('');

    const pagerHtml = resolved.totalPages > 1
      ? `<div class="conf-pager">
          <button type="button" class="conf-btn" data-cf="page" data-dir="-1"${resolved.page <= 0 ? ' disabled' : ''} aria-label="${esc(t('Vorherige Seite', 'Previous page', '上一页'))}">◀</button>
          <span>${resolved.page + 1} / ${resolved.totalPages}</span>
          <button type="button" class="conf-btn" data-cf="page" data-dir="1"${resolved.page >= resolved.totalPages - 1 ? ' disabled' : ''} aria-label="${esc(t('Nächste Seite', 'Next page', '下一页'))}">▶</button>
        </div>`
      : '';

    elHeader.innerHTML = `<div class="conf-hd-l">
        <span class="conf-brand">
          <svg viewBox="0 0 24 24" aria-hidden="true">${LAYOUT_ICONS[resolved.layout.id] || LAYOUT_ICONS['grid-4']}</svg>
          <b>${esc(t('Konferenzmodus', 'Conference Mode', '会议分屏模式'))}</b>
        </span>
        <span class="conf-pill-stat">${resolved.totalSessions} ${esc(t('Büros', 'Offices', '间办公室'))}</span>
        ${busyCount ? `<span class="conf-pill-stat busy">● ${busyCount} ${esc(t('aktiv', 'busy', '忙碌'))}</span>` : ''}
        ${waitCount ? `<span class="conf-pill-stat wait">! ${waitCount} ${esc(t('wartet', 'waiting', '等待你'))}</span>` : ''}
      </div>
      <div class="conf-layouts" role="group" aria-label="${esc(t('Splitscreen-Layout', 'Split-screen layout', '分屏布局'))}">${layoutButtons}</div>
      <div class="conf-hd-r">
        ${pagerHtml}
        ${renderMode === '3d' ? `<button type="button" class="conf-btn" data-cf="cam-all" title="${esc(t('Kamera für alle Büros wechseln', 'Switch camera preset for all offices', '切换全部办公室机位'))}">🎥 ${esc(cameraPresetLabel(globalCam, lang))}</button>` : ''}
        <button type="button" class="conf-btn${renderMode === '3d' ? ' on' : ''}" data-cf="mode" title="${esc(t('Zwischen Live-3D-Büros und kompakten Statuskarten wechseln', 'Toggle between live 3D offices and lightweight status cards', '切换实时 3D 画面与轻量状态卡片'))}">
          ${renderMode === '3d' ? esc(t('3D Live', '3D Live', '3D 实时')) : esc(t('Kompakt', 'Compact', '轻量卡片'))}
        </button>
        <button type="button" class="conf-btn close" data-cf="close" aria-label="${esc(t('Konferenzmodus schließen', 'Close conference mode', '关闭会议视图'))}">✕ <span>Esc</span></button>
      </div>`;
  }

  function buildCompactCardHtml(s, k) {
    const floor = s.floor ?? 2;
    const fName = W.floorName?.(floor) || '';
    const prov = s.providerLabel || s.provider || 'Agent';
    const rootFolder = s.root ? s.root.split(/[\\/]/).filter(Boolean).pop() : '';
    const accent = safeHex(s.accent);
    return `<div class="conf-compact" style="--prov:${accent}">
      <div class="conf-compact-orb">${esc(s.providerShort || 'AI')}</div>
      <div class="conf-compact-info">
        <b>${pv(s.title || prov)}</b>
        <small>${floor}. OG${fName ? ` · ${pv(fName)}` : ''} · ${esc(prov)}${s.model ? ` · ${esc(s.model)}` : ''}</small>
        <p>${pv(s.lastNote || rootFolder || stateLabel(k))}</p>
      </div>
    </div>`;
  }

  function renderGrid(resolved) {
    const layout = resolved.layout;
    elGrid.className = `conf-grid layout-${layout.id}`;
    elGrid.dataset.layout = layout.id;

    // Ensure exact number of slot DOM nodes
    while (slotNodes.length > layout.slots) {
      const removed = slotNodes.pop();
      removed.tile.remove();
    }
    while (slotNodes.length < layout.slots) {
      const tile = document.createElement('article');
      tile.className = 'conf-tile';
      tile.innerHTML = `<div class="conf-tile-top"></div><div class="conf-tile-media"></div><div class="conf-tile-bot"></div>`;
      const node = {
        tile,
        top: tile.querySelector('.conf-tile-top'),
        media: tile.querySelector('.conf-tile-media'),
        bot: tile.querySelector('.conf-tile-bot'),
        sessionId: '',
        mode: '',
      };
      slotNodes.push(node);
      elGrid.append(tile);
    }

    const visibleSessionIds = new Set();
    const spotlight = isSpotlightLayout(layout);

    for (const slot of resolved.slots) {
      const node = slotNodes[slot.index];
      const s = slot.session;
      node.tile.dataset.slot = String(slot.index);
      node.tile.classList.toggle('primary', slot.isPrimary);

      if (!s) {
        node.tile.className = `conf-tile empty${slot.isPrimary ? ' primary' : ''}`;
        node.tile.style.removeProperty('--prov');
        node.sessionId = '';
        node.mode = 'empty';
        node.top.innerHTML = `<span class="conf-empty-tag">${esc(t(`Platz ${slot.index + 1}`, `Slot ${slot.index + 1}`, `窗口 ${slot.index + 1}`))}</span>`;
        node.media.innerHTML = `<div class="conf-empty-body">
          <div class="conf-empty-ico">+</div>
          <b>${esc(t('Freier Platz', 'Open Slot', '空闲窗口'))}</b>
          <p>${esc(t('Starte ein neues Büro über den Fahrstuhl oder wähle oben ein anderes Layout.', 'Launch a new office via the elevator or switch layout above.', '通过电梯新建办公室，或在上方切换其他布局。'))}</p>
          <button type="button" class="conf-btn hot" data-cf="new-office">+ ${esc(t('Neues Büro starten', 'New office', '新建办公室'))}</button>
        </div>`;
        node.bot.innerHTML = '';
        continue;
      }

      visibleSessionIds.add(s.id);
      const k = stateOf(s.state);
      const accent = safeHex(s.accent);
      const floor = s.floor ?? 2;
      const fName = W.floorName?.(floor) || '';
      const prov = s.providerLabel || s.provider || 'Agent';
      const tileCam = tileCams.get(s.id) || globalCam;
      const isPinned = spotlight && slot.isPrimary;
      const isReplying = replyOpenId === s.id;

      node.tile.className = `conf-tile state-${k}${slot.isPrimary ? ' primary' : ''}${s.here ? ' here' : ''}${isReplying ? ' replying' : ''}`;
      node.tile.style.setProperty('--prov', accent);
      node.tile.dataset.sid = s.id;

      // Top overlay bar (floor, provider, state, slot selector, pin, camera)
      const optionsHtml = sessions.map((opt) => {
        const ofl = opt.floor ?? 2;
        const ofn = W.floorName?.(ofl);
        const label = `${ofl}. OG${ofn ? ` · ${ofn}` : ''} · ${opt.providerShort || 'AI'} · ${opt.title || opt.providerLabel || opt.id}`;
        return `<option value="${esc(opt.id)}"${opt.id === s.id ? ' selected' : ''}>${esc(label.slice(0, 56))}</option>`;
      }).join('');

      node.top.innerHTML = `<div class="conf-tile-badges">
          <span class="conf-fl">${floor}. OG${fName ? ` · ${pv(fName)}` : ''}</span>
          <span class="conf-pr">${esc(s.providerShort || 'AI')}</span>
          <span class="conf-st ${k}">${chip(k)}<span>${esc(stateLabel(k))}</span></span>
        </div>
        <div class="conf-tile-tools">
          ${sessions.length > 1 ? `<select class="conf-pick" data-cf="slot-pick" data-slot="${slot.index}" aria-label="${esc(t('Büro für diesen Platz wählen', 'Choose office for this slot', '选择此窗口显示的办公室'))}">${optionsHtml}</select>` : ''}
          ${renderMode === '3d' ? `<button type="button" class="conf-tbtn" data-cf="tile-cam" data-id="${esc(s.id)}" title="${esc(t(`Kamera wechseln (${cameraPresetLabel(tileCam, lang)})`, `Cycle camera (${cameraPresetLabel(tileCam, lang)})`, `切换视角（${cameraPresetLabel(tileCam, lang)}）`))}">🎥</button>` : ''}
          <button type="button" class="conf-tbtn${isPinned ? ' on' : ''}" data-cf="pin" data-id="${esc(s.id)}" title="${esc(t('Als Hauptbüro anpinnen (Spotlight)', 'Pin to Spotlight stage', '固定到主画面'))}">★</button>
        </div>`;

      // Media area: preserve live 3D iframe across re-renders & slot moves!
      if (renderMode === '3d') {
        const entry = getOrCreateIframe(s.id, slot.fps);
        if (node.mode !== '3d' || node.sessionId !== s.id || entry.iframe.parentElement !== node.media) {
          node.media.innerHTML = '';
          if (!entry.loaded) {
            const loader = document.createElement('div');
            loader.className = 'conf-loading';
            loader.innerHTML = `<span class="conf-spin"></span><b>${floor}. OG · ${esc(prov)}</b><small>${esc(t('3D-Büro wird geladen…', 'Loading 3D office…', '正在加载 3D 办公室…'))}</small>`;
            node.media.append(loader);
          }
          node.media.append(entry.iframe);
        }
        node.sessionId = s.id;
        node.mode = '3d';
      } else {
        node.media.innerHTML = buildCompactCardHtml(s, k);
        node.sessionId = s.id;
        node.mode = 'compact';
      }

      // Bottom overlay bar (title, live note, actions, optional inline reply)
      const rootFolder = s.root ? s.root.split(/[\\/]/).filter(Boolean).pop() : '';
      const subParts = [s.lastNote || rootFolder || prov, s.model].filter(Boolean).join(' · ');
      const replyFormHtml = isReplying
        ? `<form class="conf-reply-form" data-cf="reply-form" data-id="${esc(s.id)}">
            <input type="text" class="conf-reply-in" maxlength="2000" value="${esc(replyDraft)}" placeholder="${esc(t(`Nachricht an ${floor}. OG senden…`, `Send message to Floor ${floor}…`, `向 ${floor} 楼发送消息…`))}" autocomplete="off" spellcheck="false">
            <button type="submit" class="conf-btn hot">${esc(t('Senden', 'Send', '发送'))}</button>
            <button type="button" class="conf-btn" data-cf="reply-cancel">✕</button>
          </form>`
        : '';

      const hadReplyFocus = isReplying && document.activeElement?.classList?.contains('conf-reply-in') && node.bot.contains(document.activeElement);
      if (!hadReplyFocus) {
        node.bot.innerHTML = `${replyFormHtml}<div class="conf-tile-meta">
          <div class="conf-tile-txt">
            <b>${pv(s.title || prov)}</b>
            <small>${pv(subParts)}</small>
          </div>
          <div class="conf-tile-ac">
            ${s.canReply !== false ? `<button type="button" class="conf-tbtn${isReplying ? ' on' : ''}" data-cf="reply-toggle" data-id="${esc(s.id)}" title="${esc(t('Direktnachricht senden', 'Quick reply', '快捷回复'))}">💬</button>` : ''}
            ${!W.watch || s.provider !== 'antigravity' || s.terminalResume ? `<button type="button" class="conf-tbtn" data-cf="term" data-floor="${floor}" data-id="${esc(s.id)}" title="${esc(t('Terminal öffnen', 'Open terminal', '打开终端'))}">&gt;_</button>` : ''}
            <button type="button" class="conf-tbtn go" data-cf="enter" data-id="${esc(s.id)}" title="${esc(t('Ins 3D-Büro wechseln', 'Enter full 3D office', '进入 3D 办公室'))}">↗ ${esc(t('Büro', 'Enter', '进入'))}</button>
          </div>
        </div>`;
      }
    }

    // Prune iframes no longer visible in any slot (keeps WebGL context count minimal)
    for (const [sid, entry] of [...iframePool.entries()]) {
      if (renderMode !== '3d' || !visibleSessionIds.has(sid)) {
        try {
          entry.iframe.src = 'about:blank';
          entry.iframe.remove();
        } catch {
          // Ignore cleanup errors
        }
        iframePool.delete(sid);
      }
    }
  }

  function renderFooter(resolved) {
    const visibleIds = new Set(resolved.slots.map((s) => s.session?.id).filter(Boolean));
    const pills = sessions.map((s) => {
      const k = stateOf(s.state);
      const fl = s.floor ?? 2;
      const on = visibleIds.has(s.id);
      return `<button type="button" class="conf-chip state-${k}${on ? ' vis' : ''}" data-cf="focus-session" data-id="${esc(s.id)}" style="--prov:${safeHex(s.accent)}" title="${esc(`${fl}. OG · ${s.title || s.providerLabel || s.id}`)}">
        <span class="conf-chip-dot"></span>
        <b>${fl}. OG</b>
        <span>${esc(s.providerShort || 'AI')}</span>
        ${k === 'wait' ? `<em>!</em>` : ''}
      </button>`;
    }).join('');

    elFooter.innerHTML = `<div class="conf-ft-chips">${pills || `<span class="conf-ft-empty">${esc(t('Noch keine aktiven Büros', 'No active offices yet', '暂无活跃办公室'))}</span>`}</div>
      <div class="conf-ft-ac">
        <button type="button" class="conf-btn hot" data-cf="new-office">+ ${esc(t('Neues Büro', 'New office', '新建办公室'))}</button>
        <button type="button" class="conf-btn" data-cf="open-term">&gt;_ ${esc(t('Terminals', 'Terminals', '终端'))}</button>
        <button type="button" class="conf-btn" data-cf="open-phone">📱 ${esc(t('Handy', 'Phone', '手机'))}</button>
        <span class="conf-ft-hint">${esc(t('1–6 Layouts · V / Esc Schließen', '1–6 Layouts · V / Esc Close', '1–6 切换布局 · V / Esc 退出'))}</span>
      </div>`;
  }

  function render() {
    renderDock();
    if (!open) return;
    ensureShell();
    const resolved = resolveConferenceSlots({
      sessions,
      layoutId,
      spotlightId,
      hereId,
      slotOverrides,
      page,
    });
    page = resolved.page;
    renderHeader(resolved);
    renderGrid(resolved);
    renderFooter(resolved);
  }

  function setOpen(next) {
    const target = !!next;
    if (target === open) return;
    open = target;
    nConf.classList.toggle('off', !open);
    root.classList.toggle('confopen', open);
    W.pausedRender = open;

    if (open) {
      prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!hasExplicitLayout && sessions.length > 0) {
        layoutId = recommendLayoutForCount(sessions.length);
      }
      if (!spotlightId && hereId) spotlightId = hereId;
      W.mods.player?.halt?.();
      render();
      requestAnimationFrame(() => nConf.querySelector('.conf-lay.on, .conf-btn.close')?.focus?.());
    } else {
      replyOpenId = '';
      replyDraft = '';
      destroyIframes();
      renderDock();
      if (prevFocus?.isConnected) prevFocus.focus();
      prevFocus = null;
    }
    onOpenChange?.(open);
    bus.emit('conference:open', open);
  }

  function setLayout(nextId) {
    if (!CONFERENCE_LAYOUTS.some((l) => l.id === nextId)) return;
    layoutId = nextId;
    hasExplicitLayout = true;
    page = 0;
    slotOverrides = {};
    writeStorage(STORAGE_LAYOUT, layoutId);
    render();
  }

  function pinSession(sid) {
    if (!sid) return;
    spotlightId = sid;
    if (!isSpotlightLayout(layoutId)) {
      layoutId = 'spotlight-4';
      hasExplicitLayout = true;
      writeStorage(STORAGE_LAYOUT, layoutId);
    }
    slotOverrides = {};
    page = 0;
    render();
  }

  function focusSession(sid) {
    if (!sid) return;
    const resolved = resolveConferenceSlots({ sessions, layoutId, spotlightId, hereId, slotOverrides, page });
    if (isSpotlightLayout(layoutId)) {
      pinSession(sid);
      return;
    }
    const alreadyVisible = resolved.slots.some((sl) => sl.session?.id === sid);
    if (alreadyVisible) {
      // Promote to spotlight if already visible and clicked again in footer
      pinSession(sid);
      return;
    }
    // Jump to the page containing this session, or put it in slot 0
    const idx = sessions.findIndex((s) => s.id === sid);
    if (idx >= 0) {
      page = Math.floor(idx / resolved.layout.slots);
      slotOverrides = {};
      render();
    }
  }

  nDock.onclick = (e) => {
    if (e.target.closest('[data-cf="toggle"]')) setOpen(!open);
  };

  nConf.onclick = (e) => {
    const btn = e.target.closest('[data-cf]');
    if (!btn) return;
    const act = btn.dataset.cf;

    if (act === 'close') {
      setOpen(false);
    } else if (act === 'layout') {
      setLayout(btn.dataset.id);
    } else if (act === 'page') {
      page += Number(btn.dataset.dir) || 0;
      slotOverrides = {};
      render();
    } else if (act === 'mode') {
      renderMode = renderMode === '3d' ? 'compact' : '3d';
      writeStorage(STORAGE_MODE, renderMode);
      render();
    } else if (act === 'cam-all') {
      globalCam = nextCameraPreset(globalCam);
      tileCams.clear();
      writeStorage(STORAGE_CAM, globalCam);
      for (const entry of iframePool.values()) {
        entry.cam = globalCam;
        postToTile(entry, { type: 'ao:embed-camera', cam: globalCam });
      }
      render();
    } else if (act === 'tile-cam') {
      const sid = btn.dataset.id;
      if (!sid) return;
      const nextCam = nextCameraPreset(tileCams.get(sid) || globalCam);
      tileCams.set(sid, nextCam);
      const entry = iframePool.get(sid);
      if (entry) {
        entry.cam = nextCam;
        postToTile(entry, { type: 'ao:embed-camera', cam: nextCam });
      }
      render();
    } else if (act === 'pin') {
      pinSession(btn.dataset.id);
    } else if (act === 'focus-session') {
      focusSession(btn.dataset.id);
    } else if (act === 'enter') {
      const sid = btn.dataset.id;
      setOpen(false);
      if (sid && sid !== hereId) bus.emit('goto', sid);
    } else if (act === 'term') {
      const floor = Number(btn.dataset.floor) || 2;
      const sessionId = btn.dataset.id || '';
      bus.emit('terminal:focus', { floor, sessionId });
    } else if (act === 'open-term') {
      W.mods.ui?.terminal?.(true);
    } else if (act === 'open-phone') {
      W.mods.ui?.phone?.(true, 'floors');
    } else if (act === 'new-office') {
      W.mods.ui?.phone?.(true, 'floors', { creator: true });
    } else if (act === 'reply-toggle') {
      const sid = btn.dataset.id || '';
      replyOpenId = replyOpenId === sid ? '' : sid;
      replyDraft = '';
      render();
      if (replyOpenId) {
        requestAnimationFrame(() => nConf.querySelector('.conf-reply-in')?.focus?.());
      }
    } else if (act === 'reply-cancel') {
      replyOpenId = '';
      replyDraft = '';
      render();
    }
  };

  nConf.onchange = (e) => {
    const sel = e.target.closest('[data-cf="slot-pick"]');
    if (!sel) return;
    const slotIdx = Number(sel.dataset.slot);
    const chosenId = sel.value;
    if (!Number.isFinite(slotIdx) || !chosenId) return;
    if (isSpotlightLayout(layoutId) && slotIdx === 0) {
      spotlightId = chosenId;
    } else {
      slotOverrides = { ...slotOverrides, [slotIdx]: chosenId };
    }
    render();
  };

  nConf.oninput = (e) => {
    if (e.target.matches('.conf-reply-in')) {
      replyDraft = e.target.value;
    }
  };

  nConf.onkeydown = (e) => {
    if (e.key === 'Escape' && e.target.matches?.('.conf-reply-in')) {
      e.preventDefault();
      e.stopPropagation();
      replyOpenId = '';
      replyDraft = '';
      render();
    }
  };

  nConf.onsubmit = (e) => {
    const form = e.target.closest('[data-cf="reply-form"]');
    if (!form) return;
    e.preventDefault();
    const sid = form.dataset.id || '';
    const input = form.querySelector('.conf-reply-in');
    const text = input?.value?.trim() ?? '';
    if (!sid || !text) return;
    replyOpenId = '';
    replyDraft = '';
    if (W.watch) {
      bus.emit('phone:send', { session: sid, text });
    }
    toast?.({
      title: t('Nachricht gesendet', 'Message sent', '消息已发送'),
      text,
      safe: true,
      level: 'done',
      sec: 4,
    });
    render();
  };

  nConf.ondblclick = (e) => {
    const topBar = e.target.closest('.conf-tile-top');
    if (!topBar || e.target.closest('button, select')) return;
    const tile = topBar.closest('.conf-tile');
    if (tile?.dataset?.sid) pinSession(tile.dataset.sid);
  };

  function onKey(e) {
    if (!open) return false;
    const c = e.code;
    if (c === 'Escape' || (c === 'KeyV' && !e.repeat)) {
      if (!e.repeat) setOpen(false);
      return true;
    }
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(c)?.[1];
    if (digit && !e.repeat) {
      const idx = Number(digit) - 1;
      if (CONFERENCE_LAYOUTS[idx]) {
        setLayout(CONFERENCE_LAYOUTS[idx].id);
        return true;
      }
    }
    if ((c === 'BracketLeft' || c === 'ArrowLeft') && !e.repeat) {
      page = Math.max(0, page - 1);
      slotOverrides = {};
      render();
      return true;
    }
    if ((c === 'BracketRight' || c === 'ArrowRight') && !e.repeat) {
      page += 1;
      slotOverrides = {};
      render();
      return true;
    }
    return true;
  }

  bus.on('phone:sync', (data) => {
    sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    hereId = data?.hereId ?? sessions.find((s) => s.here)?.id ?? hereId;
    render();
  });

  bus.on('floor:name', () => render());
  bus.on('time', (name) => {
    if (!open || !name) return;
    for (const entry of iframePool.values()) {
      postToTile(entry, { type: 'ao:embed-time', time: name });
    }
  });

  renderDock();

  return {
    open: (v = true) => setOpen(v),
    toggle: () => setOpen(!open),
    setLayout,
    onKey,
    cancelReply() {
      if (!replyOpenId) return;
      replyOpenId = '';
      replyDraft = '';
      render();
    },
    get isOpen() { return open; },
    get layoutId() { return layoutId; },
    syncDemo(list) {
      if (W.watch) return;
      sessions = (list ?? []).map((s, idx) => ({
        provider: idx === 0 ? 'antigravity' : idx === 1 ? 'claude' : idx === 2 ? 'codex' : 'opencode',
        providerLabel: idx === 0 ? 'Antigravity' : idx === 1 ? 'Claude Code' : idx === 2 ? 'Codex CLI' : 'OpenCode',
        providerShort: idx === 0 ? 'AG' : idx === 1 ? 'CC' : idx === 2 ? 'CX' : 'OC',
        accent: idx === 0 ? '#FC8416' : idx === 1 ? '#D97757' : idx === 2 ? '#10A37F' : '#6366F1',
        floor: idx + 2,
        canReply: idx !== 3,
        ...s,
      }));
      hereId = sessions.find((s) => s.here)?.id ?? hereId;
      render();
    },
    destroy() {
      destroyIframes();
      W.pausedRender = false;
    },
  };
}
