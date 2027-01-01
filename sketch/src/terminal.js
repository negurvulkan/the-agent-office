// Rechte ausklappbare Terminal-Sidebar mit mehreren echten PTY-Tabs, Stockwerks-Gruppierung und xterm.js.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { W, bus, clamp } from 'cw/core.js';

export function createTerminalSidebar({ root, esc, lang }) {
  const de = lang === 'de';
  const zhMode = lang === 'zh';
  const t = (deText, enText, zhText) => (de ? deText : zhMode ? zhText : enText);

  const nDock = document.createElement('div');
  nDock.className = 'termdock';
  root.append(nDock);

  const nSide = document.createElement('aside');
  nSide.className = 'termside off';
  nSide.setAttribute('aria-label', t('Terminal-Sidebar', 'Terminal Sidebar', '终端侧边栏'));
  root.append(nSide);

  let open = false;
  let filterFloor = false; // false = alle Etagen gruppiert, true = nur aktuelle Etage
  let activeId = null;
  let widthPx = (() => {
    try {
      const saved = Number(localStorage.getItem('cw-term-w'));
      return Number.isFinite(saved) && saved >= 340 ? saved : 560;
    } catch {
      return 560;
    }
  })();

  let sessions = [];
  let terminals = []; // [{ id, title, floor, provider, providerShort, accent, cwd, status, ... }]
  const instances = new Map(); // id -> { term, fit, el, resizeTimer }
  const inputQueues = new Map(); // id -> { buf, timer }
  let stream = null;
  let streamConnected = false;

  const currentFloor = () => W.sessionFloor ?? 2;
  const currentCwd = () => {
    const cur = sessions.find(s => s.here) ?? sessions[0];
    return cur?.root || '';
  };

  function applyWidth() {
    const clamped = clamp(widthPx, 340, Math.max(420, Math.floor(innerWidth * 0.72)));
    widthPx = clamped;
    nSide.style.width = `${clamped}px`;
  }

  function decodeB64(b64) {
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return bytes;
    } catch {
      return new Uint8Array();
    }
  }

  function flushInput(id) {
    const q = inputQueues.get(id);
    if (!q || !q.buf) return;
    const data = q.buf;
    q.buf = '';
    q.timer = null;
    if (W.watch) {
      fetch(`/term/in?id=${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data }),
      }).catch(() => {});
    }
  }

  function queueInput(id, data) {
    if (!W.watch) {
      const inst = instances.get(id);
      if (inst) {
        if (data === '\r') inst.term.write('\r\n\x1b[33mdemo$\x1b[0m ');
        else if (data === '\x7f') inst.term.write('\b \b');
        else inst.term.write(data);
      }
      return;
    }
    let q = inputQueues.get(id);
    if (!q) inputQueues.set(id, (q = { buf: '', timer: null }));
    q.buf += data;
    if (!q.timer) q.timer = setTimeout(() => flushInput(id), 12);
  }

  function ensureXterm(meta) {
    let inst = instances.get(meta.id);
    if (inst) return inst;

    const el = document.createElement('div');
    el.className = 'term-pane';
    el.dataset.id = meta.id;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.25,
      fontFamily: "'JetBrains Mono', Menlo, Monaco, Consolas, monospace",
      scrollback: 4000,
      theme: {
        background: '#141D3D',
        foreground: '#FFF8EC',
        cursor: '#FC8416',
        cursorAccent: '#141D3D',
        selectionBackground: 'rgba(252,132,22,0.32)',
        black: '#1E2A5A',
        brightBlack: '#6675A8',
        red: '#FF6B84',
        green: '#3FCF9F',
        yellow: '#FFD92B',
        blue: '#58B4F6',
        magenta: '#C09BFF',
        cyan: '#5EEAD4',
        white: '#FFF8EC',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.onData(data => queueInput(meta.id, data));

    inst = { term, fit, el, opened: false, lastCols: 0, lastRows: 0 };
    instances.set(meta.id, inst);
    return inst;
  }

  function fitActive() {
    if (!open || !activeId) return;
    const inst = instances.get(activeId);
    if (!inst || !inst.el.isConnected) return;
    if (!inst.opened) {
      inst.term.open(inst.el);
      inst.opened = true;
    }
    try {
      inst.fit.fit();
      const { cols, rows } = inst.term;
      if (W.watch && (cols !== inst.lastCols || rows !== inst.lastRows)) {
        inst.lastCols = cols;
        inst.lastRows = rows;
        fetch(`/term/resize?id=${encodeURIComponent(activeId)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cols, rows }),
        }).catch(() => {});
      }
    } catch {
      // Ignore while hidden/zero-width
    }
  }

  function syncViewport() {
    const stage = nSide.querySelector('.term-stage');
    if (!stage) return;

    const existingIds = new Set(terminals.map(t => t.id));
    for (const [id, inst] of instances) {
      if (!existingIds.has(id)) {
        inst.term.dispose();
        inst.el.remove();
        instances.delete(id);
      }
    }

    for (const meta of terminals) {
      const inst = ensureXterm(meta);
      if (inst.el.parentElement !== stage) stage.append(inst.el);
      inst.el.classList.toggle('on', meta.id === activeId);
    }

    const emptyEl = stage.querySelector('.term-empty');
    if (emptyEl) {
      emptyEl.hidden = !!activeId;
      const fl = currentFloor();
      if (!activeId && terminals.length > 0 && filterFloor) {
        emptyEl.innerHTML = `<b>${t(`Kein Terminal auf dem ${fl}. OG`, `No terminal on Floor ${fl}`, `${fl} 楼暂无终端`)}</b>
          <p>${t(`Es laufen ${terminals.length} Terminal(s) auf anderen Etagen.`, `${terminals.length} terminal(s) running on other floors.`, `其他楼层有 ${terminals.length} 个终端正在运行。`)}</p>
          <div class="term-empty-ac">
            <button type="button" class="term-btn hot" data-tm="new-shell">+ Shell (${fl}. OG)</button>
            <button type="button" class="term-btn" data-tm="filter">${t('Alle Etagen zeigen', 'Show all floors', '显示全部楼层')}</button>
            <button type="button" class="term-btn" data-tm="bind-first">${t(`Erstes Terminal → ${fl}. OG`, `Move tab → Floor ${fl}`, `绑定到此楼层`)}</button>
          </div>`;
      } else if (!activeId) {
        emptyEl.innerHTML = `<b>${t('Terminal-Sidebar bereit', 'Terminal Sidebar Ready', '终端侧边栏就绪')}</b><p>${t('Klicke oben auf "+ Shell" oder starte direkt Claude, Codex oder OpenCode auf diesem Stockwerk.', 'Click "+ Shell" above or launch Claude, Codex, or OpenCode directly on this floor.', '点击上方 “+ Shell”，或直接在本楼层启动 Claude、Codex、OpenCode。')}</p>`;
      }
    }
    requestAnimationFrame(() => {
      fitActive();
      const inst = instances.get(activeId);
      if (open && inst?.opened) inst.term.focus();
    });
  }

  function renderDock() {
    const count = terminals.length;
    const running = terminals.filter(t => t.status === 'running').length;
    nDock.innerHTML = `<button type="button" class="term-pill${open ? ' on' : ''}" data-tm="toggle">
      <span class="term-ico" aria-hidden="true">&gt;_</span>
      <span class="term-meta">
        <b>${t('Terminals', 'Terminals', '终端')}</b>
        <small>${count ? `${running}/${count} ${t('aktiv', 'live', '运行中')}` : `${currentFloor()}. OG`}</small>
      </span>
      <span class="kbd">K</span>
    </button>`;
  }

  function renderTabs() {
    const fl = currentFloor();
    const visible = filterFloor ? terminals.filter(x => !x.floor || x.floor === fl) : terminals;
    if (!visible.some(x => x.id === activeId)) {
      activeId = visible[0]?.id ?? (filterFloor ? null : terminals[0]?.id ?? null);
    }

    const groups = new Map();
    for (const term of visible) {
      const key = term.floor > 0 ? term.floor : 0;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(term);
    }
    const sortedFloors = [...groups.keys()].sort((a, b) => {
      if (a === fl) return -1;
      if (b === fl) return 1;
      if (a === 0) return 1;
      if (b === 0) return -1;
      return a - b;
    });

    const tabsHtml = sortedFloors.map(floorNum => {
      const list = groups.get(floorNum);
      const label = floorNum > 0 ? `${floorNum}. OG` : t('Frei', 'Global', '通用');
      return `<div class="term-grp${floorNum === fl ? ' cur' : ''}">
        <span class="term-grp-lbl" title="${t('Etage', 'Floor', '楼层')}">${esc(label)}</span>
        ${list.map(x => `<div class="term-tab${x.id === activeId ? ' on' : ''}${x.status === 'exited' ? ' dead' : ''}" style="--prov:${esc(x.accent || '#1A94F2')}">
          <button type="button" class="term-tab-go" data-tm="pick" data-id="${esc(x.id)}">
            <i class="dot"></i>
            ${x.providerShort ? `<em style="background:${esc(x.accent || '#1A94F2')}">${esc(x.providerShort)}</em>` : ''}
            <span>${esc(x.title)}</span>
          </button>
          <button type="button" class="term-tab-x" data-tm="close" data-id="${esc(x.id)}" aria-label="${t('Schließen', 'Close', '关闭')}">×</button>
        </div>`).join('')}
      </div>`;
    }).join('');

    const curTerm = terminals.find(x => x.id === activeId);
    const body = `
      <div class="term-drag" data-tm="drag" title="${t('Breite ziehen', 'Drag to resize', '拖动调整宽度')}"></div>
      <div class="term-hd">
        <div class="term-hd-l">
          <b>&gt;_ Terminals</b>
          <span class="term-fl-tag">${fl}. OG</span>
        </div>
        <div class="term-hd-r">
          <button type="button" class="term-btn${filterFloor ? ' on' : ''}" data-tm="filter">${filterFloor ? t(`Nur ${fl}. OG`, `Floor ${fl} only`, `仅 ${fl} 楼`) : t('Alle Etagen', 'All floors', '全部楼层')}</button>
          <button type="button" class="term-btn hot" data-tm="new-shell">+ Shell</button>
          <button type="button" class="term-btn" data-tm="hide" aria-label="${t('Einklappen', 'Collapse', '收起')}">✕</button>
        </div>
      </div>
      <div class="term-quick">
        <span>${t(`Start auf ${fl}. OG:`, `Launch on Floor ${fl}:`, `在 ${fl} 楼启动：`)}</span>
        <button type="button" class="term-q" data-tm="new-cli" data-cli="claude" style="--prov:#D97757">+ Claude</button>
        <button type="button" class="term-q" data-tm="new-cli" data-cli="codex" style="--prov:#10A37F">+ Codex</button>
        <button type="button" class="term-q" data-tm="new-cli" data-cli="opencode" style="--prov:#6366F1">+ OpenCode</button>
        ${curTerm ? `<select class="term-bind" data-tm="bind" data-id="${esc(curTerm.id)}" title="${t('Tab an Etage binden', 'Bind tab to floor', '绑定到楼层')}">
          <option value="0"${curTerm.floor === 0 ? ' selected' : ''}>${t('Etage: Frei', 'Floor: Global', '楼层：通用')}</option>
          ${[...new Set([fl, ...(sessions.map(s => s.floor ?? 2)), curTerm.floor].filter(n => n > 0))].sort((a, b) => a - b).map(n => `<option value="${n}"${curTerm.floor === n ? ' selected' : ''}>${n}. OG</option>`).join('')}
        </select>` : ''}
      </div>
      <div class="term-tabs">${tabsHtml || `<span class="term-tabs-nil">${t('Noch kein Terminal in dieser Ansicht.', 'No terminal in this view yet.', '当前视图还没有终端。')}</span>`}</div>
      <div class="term-stage"><div class="term-empty"${terminals.length ? ' hidden' : ''}><b>${t('Terminal-Sidebar bereit', 'Terminal Sidebar Ready', '终端侧边栏就绪')}</b><p>${t('Klicke oben auf "+ Shell" oder starte direkt Claude, Codex oder OpenCode auf diesem Stockwerk.', 'Click "+ Shell" above or launch Claude, Codex, or OpenCode directly on this floor.', '点击上方 “+ Shell”，或直接在本楼层启动 Claude、Codex、OpenCode。')}</p></div></div>
    `;

    // Nur Tabs/Header aktualisieren, Stage-DOM erhalten!
    if (!nSide.firstElementChild) {
      nSide.innerHTML = body;
      const stage = nSide.querySelector('.term-stage');
      if (stage && window.ResizeObserver) {
        new ResizeObserver(() => fitActive()).observe(stage);
      }
    } else {
      nSide.querySelector('.term-fl-tag').textContent = `${fl}. OG`;
      const fBtn = nSide.querySelector('[data-tm="filter"]');
      if (fBtn) {
        fBtn.classList.toggle('on', filterFloor);
        fBtn.textContent = filterFloor ? t(`Nur ${fl}. OG`, `Floor ${fl} only`, `仅 ${fl} 楼`) : t('Alle Etagen', 'All floors', '全部楼层');
      }
      const qSpan = nSide.querySelector('.term-quick > span');
      if (qSpan) qSpan.textContent = t(`Start auf ${fl}. OG:`, `Launch on Floor ${fl}:`, `在 ${fl} 楼启动：`);
      const selOld = nSide.querySelector('.term-bind');
      if (curTerm) {
        const optsHtml = `<option value="0"${curTerm.floor === 0 ? ' selected' : ''}>${t('Etage: Frei', 'Floor: Global', '楼层：通用')}</option>`
          + [...new Set([fl, ...(sessions.map(s => s.floor ?? 2)), curTerm.floor].filter(n => n > 0))].sort((a, b) => a - b)
            .map(n => `<option value="${n}"${curTerm.floor === n ? ' selected' : ''}>${n}. OG</option>`).join('');
        if (selOld) {
          selOld.dataset.id = curTerm.id;
          selOld.innerHTML = optsHtml;
        } else {
          const sel = document.createElement('select');
          sel.className = 'term-bind';
          sel.dataset.tm = 'bind';
          sel.dataset.id = curTerm.id;
          sel.innerHTML = optsHtml;
          nSide.querySelector('.term-quick')?.append(sel);
        }
      } else if (selOld) {
        selOld.remove();
      }
      const tabsEl = nSide.querySelector('.term-tabs');
      if (tabsEl) tabsEl.innerHTML = tabsHtml || `<span class="term-tabs-nil">${t('Noch kein Terminal in dieser Ansicht.', 'No terminal in this view yet.', '当前视图还没有终端。')}</span>`;
    }

    syncViewport();
    renderDock();
  }

  function connectStream() {
    if (!W.watch || streamConnected) return;
    streamConnected = true;
    stream = new EventSource('/term/stream');
    stream.addEventListener('list', e => {
      try {
        const payload = JSON.parse(e.data);
        if (Array.isArray(payload.terminals)) {
          terminals = payload.terminals;
          if (!activeId && terminals[0]) activeId = terminals[0].id;
          renderTabs();
        }
      } catch { /* ignore */ }
    });
    stream.addEventListener('data', e => {
      try {
        const { id, b64 } = JSON.parse(e.data);
        const meta = terminals.find(x => x.id === id) ?? { id, title: 'shell', floor: currentFloor() };
        const inst = ensureXterm(meta);
        inst.term.write(decodeB64(b64));
      } catch { /* ignore */ }
    });
    stream.addEventListener('exit', e => {
      try {
        const { id, code } = JSON.parse(e.data);
        const inst = instances.get(id);
        inst?.term.writeln(`\r\n\x1b[90m[Beendet · Code ${code}]\x1b[0m`);
      } catch { /* ignore */ }
    });
    stream.onerror = () => {
      streamConnected = false;
      stream?.close();
      stream = null;
      setTimeout(() => { if (open && W.watch) connectStream(); }, 2000);
    };
  }

  async function spawnTerminal({ floor = currentFloor(), provider = '', launchCli = '', title = '' } = {}) {
    if (!W.watch) {
      const id = `demo_term_${Date.now().toString(36)}`;
      const meta = {
        id,
        title: title || launchCli || 'demo-zsh',
        floor,
        provider: provider || launchCli || '',
        providerShort: launchCli === 'claude' ? 'CC' : launchCli === 'codex' ? 'CX' : launchCli === 'opencode' ? 'OC' : '',
        accent: launchCli === 'claude' ? '#D97757' : launchCli === 'codex' ? '#10A37F' : launchCli === 'opencode' ? '#6366F1' : '#1A94F2',
        status: 'running',
      };
      terminals.push(meta);
      activeId = id;
      renderTabs();
      const inst = instances.get(id);
      inst?.term.writeln(`\x1b[36mThe Agent Office (Demo-Terminal · ${floor}. OG)\x1b[0m`);
      inst?.term.writeln(`Starte über \x1b[1mnpm start\x1b[0m für echte macOS Zsh/CLI-Terminals.`);
      inst?.term.write(`\r\n\x1b[33mdemo$\x1b[0m `);
      return;
    }

    connectStream();
    const res = await fetch('/term/new', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        floor,
        provider: provider || launchCli,
        launchCli,
        cwd: currentCwd(),
        title,
      }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data?.ok) {
      const msg = data?.error === 'binary_missing'
        ? `${data.provider} (${data.binary}) nicht gefunden.`
        : t('Terminal konnte nicht gestartet werden.', 'Failed to start terminal.', '无法启动终端。');
      bus.emit('toast:err', msg);
      return;
    }
    if (!terminals.some(x => x.id === data.terminal.id)) {
      terminals.push(data.terminal);
    }
    activeId = data.terminal.id;
    renderTabs();
  }

  function setOpen(v, opts = {}) {
    open = !!v;
    if (opts.floor !== undefined) {
      const match = terminals.find(x => x.floor === opts.floor);
      if (match) activeId = match.id;
    }
    if (opts.terminalId) activeId = opts.terminalId;
    applyWidth();
    nSide.classList.toggle('off', !open);
    root.classList.toggle('termopen', open);
    if (open && W.watch) connectStream();
    if (open && terminals.length === 0) {
      spawnTerminal({ floor: currentFloor(), title: 'zsh' });
    } else {
      renderTabs();
    }
  }

  // Drag-Resize linker Rand
  let dragStart = null;
  nSide.addEventListener('pointerdown', e => {
    if (!e.target.closest('[data-tm="drag"]')) return;
    e.preventDefault();
    dragStart = { x: e.clientX, w: widthPx };
    const onMove = ev => {
      if (!dragStart) return;
      widthPx = clamp(dragStart.w + (dragStart.x - ev.clientX), 340, Math.floor(innerWidth * 0.72));
      applyWidth();
      fitActive();
    };
    const onUp = () => {
      dragStart = null;
      try { localStorage.setItem('cw-term-w', String(widthPx)); } catch { /* ignore */ }
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
  });

  nDock.onclick = e => {
    if (e.target.closest('[data-tm="toggle"]')) setOpen(!open);
  };

  nSide.onclick = async e => {
    const b = e.target.closest('[data-tm]');
    if (!b) return;
    const act = b.dataset.tm;
    if (act === 'hide') return setOpen(false);
    if (act === 'filter') { filterFloor = !filterFloor; return renderTabs(); }
    if (act === 'bind-first') {
      const first = terminals[0];
      if (!first) return;
      const floor = currentFloor();
      first.floor = floor;
      activeId = first.id;
      if (W.watch) {
        await fetch(`/term/bind?id=${encodeURIComponent(first.id)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ floor }),
        }).catch(() => {});
      }
      return renderTabs();
    }
    if (act === 'new-shell') return spawnTerminal({ floor: currentFloor(), title: 'zsh' });
    if (act === 'new-cli') return spawnTerminal({ floor: currentFloor(), launchCli: b.dataset.cli, title: b.dataset.cli });
    if (act === 'pick') {
      activeId = b.dataset.id;
      return renderTabs();
    }
    if (act === 'close') {
      const id = b.dataset.id;
      if (W.watch) {
        await fetch(`/term/close?id=${encodeURIComponent(id)}`, { method: 'POST' }).catch(() => {});
      }
      terminals = terminals.filter(x => x.id !== id);
      if (activeId === id) activeId = terminals[0]?.id ?? null;
      return renderTabs();
    }
  };

  nSide.onchange = e => {
    const sel = e.target.closest('[data-tm="bind"]');
    if (!sel) return;
    const id = sel.dataset.id;
    const floor = Number(sel.value) || 0;
    const term = terminals.find(x => x.id === id);
    if (term) term.floor = floor;
    if (W.watch) {
      fetch(`/term/bind?id=${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ floor }),
      }).catch(() => {});
    }
    renderTabs();
  };

  bus.on('auth:ready', () => {
    if (W.watch) connectStream();
  });
  bus.on('phone:sync', d => {
    if (Array.isArray(d?.sessions)) {
      sessions = d.sessions;
      renderDock();
      if (open) renderTabs();
    }
  });
  bus.on('floor:change', () => {
    const fl = currentFloor();
    const match = terminals.find(x => x.floor === fl);
    if (match) activeId = match.id;
    renderDock();
    if (open) renderTabs();
  });
  bus.on('term:open', o => setOpen(true, o));

  renderDock();

  return {
    open: (v = true, o) => setOpen(v, o),
    toggle: () => setOpen(!open),
    get isOpen() { return open; },
    get width() { return open ? widthPx : 0; },
  };
}
