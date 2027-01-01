// Virtuelles Smartphone UI: Etagen-Übersicht, Push-Meldungen aus anderen Büros, Quick-Reply & Anbieter-Setup.
import { W, bus, clockNow, clamp } from 'cw/core.js';

export function createPhone({ root, esc, pv, stateOf, chip, ico, toast, lang }) {
  const de = lang === 'de';
  const zhMode = lang === 'zh';
  const t = (deText, enText, zhText) => (de ? deText : zhMode ? zhText : enText);

  const nDock = document.createElement('div');
  nDock.className = 'phdock';
  root.append(nDock);

  const nPhone = document.createElement('section');
  nPhone.className = 'phone off';
  nPhone.setAttribute('role', 'dialog');
  nPhone.setAttribute('aria-label', t('Virtuelles Smartphone', 'Virtual Smartphone', '虚拟手机'));
  root.append(nPhone);

  let open = false;
  let tab = 'floors'; // 'floors' | 'inbox' | 'providers'
  let creatorOpen = false;
  let creatorProvider = 'antigravity';
  let creatorCwd = '';
  let creatorPrompt = '';
  let creatorBusy = false;
  let creatorError = '';
  let sessions = [];
  let hereId = null;
  let providers = null;
  let providersLoading = false;
  let unread = 0;
  let replyTargetId = null;
  let ringTimer = null;
  let latestAlert = null;
  const inbox = []; // { key, id, floor, provider, providerLabel, providerShort, accent, title, state, text, canReply, at, read }

  const stateLabel = st => ({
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

  const hm = ts => {
    const d = ts ? new Date(ts) : clockNow();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  function currentSession() {
    return sessions.find(s => s.here || s.id === hereId) ?? sessions[0] ?? null;
  }

  function renderDock() {
    const cur = currentSession();
    const floor = cur?.floor ?? W.sessionFloor ?? 2;
    const pShort = cur?.providerShort || 'AG';
    const accent = cur?.accent || W.sessionAccent || '#FC8416';
    const waitCount = sessions.filter(s => !s.here && stateOf(s.state) === 'wait').length;
    const badgeCount = Math.max(unread, waitCount);
    const activeCount = sessions.filter(s => stateOf(s.state) === 'busy').length;

    const preview = latestAlert && !open
      ? `<button type="button" class="ph-ping" data-ph="open-inbox" style="--prov:${esc(latestAlert.accent || '#FC8416')}">
          <span class="ph-badge" style="background:${esc(latestAlert.accent || '#FC8416')}">${esc(latestAlert.floor)}. OG · ${esc(latestAlert.providerShort || 'AI')}</span>
          <span class="ph-ping-tx"><b>${pv(latestAlert.title)}</b><small>${pv(latestAlert.text)}</small></span>
          <span class="kbd">G</span>
        </button>`
      : '';

    nDock.innerHTML = `${preview}
      <button type="button" class="ph-pill${open ? ' on' : ''}${badgeCount > 0 ? ' alert' : ''}" data-ph="toggle" style="--prov:${esc(accent)}">
        <span class="ph-ico" aria-hidden="true">📱</span>
        <span class="ph-meta">
          <b>${floor}. OG · ${esc(pShort)}</b>
          <small>${sessions.length || 1} ${t('Büros', 'Offices', '间办公室')}${activeCount ? ` · ${activeCount} ${t('aktiv', 'busy', '忙碌')}` : ''}</small>
        </span>
        ${badgeCount > 0 ? `<span class="ph-cnt">${badgeCount}</span>` : ''}
        <span class="kbd">H</span>
      </button>`;
  }

  function renderCreator() {
    const provList = providers ?? [
      { id: 'antigravity', short: 'AG', name: 'Antigravity', accent: '#FC8416', cliInstalled: true },
      { id: 'claude', short: 'CC', name: 'Claude Code', accent: '#D97757', cliInstalled: !W.watch },
      { id: 'codex', short: 'CX', name: 'Codex CLI', accent: '#10A37F', cliInstalled: !W.watch },
      { id: 'opencode', short: 'OC', name: 'OpenCode', accent: '#6366F1', cliInstalled: !W.watch },
    ];
    const roots = [...new Set(sessions.map(s => s.root).filter(Boolean))];
    const defaultCwd = creatorCwd || currentSession()?.root || roots[0] || '';
    const nextFloor = Math.max(1, ...sessions.map(s => s.floor ?? 2)) + 1;

    return `<form class="ph-create" data-ph="create-form">
      <div class="ph-create-hd">
        <b>🛗 ${t(`Neues Büro einrichten (${nextFloor}. OG)`, `Set up new office (Floor ${nextFloor})`, `新建办公室（${nextFloor} 楼）`)}</b>
        <button type="button" class="ph-btn" data-ph="toggle-create">${t('Schließen', 'Cancel', '取消')}</button>
      </div>
      <div class="ph-prov-grid">
        ${provList.map(p => `<button type="button" class="ph-prov-opt${creatorProvider === p.id ? ' on' : ''}${p.cliInstalled === false ? ' miss' : ''}" data-ph="pick-prov" data-id="${esc(p.id)}" style="--prov:${esc(p.accent || '#FC8416')}">
          <span>${esc(p.short)} · ${esc(p.name)}</span>
          ${p.cliInstalled === false ? `<small>${t('nicht inst.', 'missing', '未安装')}</small>` : ''}
        </button>`).join('')}
      </div>
      <label class="ph-lbl">${t('Projektordner', 'Project folder', '项目目录')}</label>
      <div class="ph-compose-row">
        <input type="text" class="ph-in ph-cwd" list="ph-roots" value="${esc(defaultCwd)}" placeholder="/Users/.../projekt" autocomplete="off" spellcheck="false">
        ${W.watch ? `<button type="button" class="ph-btn" data-ph="pick-dir" title="${t('Ordner wählen', 'Choose folder', '选择目录')}">📁</button>` : ''}
      </div>
      <datalist id="ph-roots">${roots.map(r => `<option value="${esc(r)}">`).join('')}</datalist>
      <label class="ph-lbl">${t('Erste Aufgabe / Titel (optional)', 'Initial task / title (optional)', '首条任务 / 标题（可选）')}</label>
      <input type="text" class="ph-in ph-prompt" maxlength="1000" value="${esc(creatorPrompt)}" placeholder="${t('z. B. Tests reparieren oder leer lassen…', 'e.g. Fix failing tests or leave blank…', '例如：修复测试或留空…')}" autocomplete="off" spellcheck="false">
      ${creatorError ? `<div class="ph-err">${esc(creatorError)}</div>` : ''}
      <button type="submit" class="ph-btn hot"${creatorBusy ? ' disabled' : ''}>${creatorBusy ? t('Büro wird gestartet…', 'Launching office…', '正在启动办公室…') : t(`Büro starten & ins ${nextFloor}. OG fahren`, `Launch & ride to Floor ${nextFloor}`, `启动并乘电梯前往 ${nextFloor} 楼`)}</button>
    </form>`;
  }

  function renderFloors() {
    const headerBar = `<div class="ph-floors-bar">
      <button type="button" class="ph-btn hot ph-add-btn" data-ph="toggle-create">${creatorOpen ? t('− Abbrechen', '− Cancel', '− 取消') : t('+ Neues Büro über Fahrstuhl', '+ New office via elevator', '+ 通过电梯新建办公室')}</button>
    </div>`;
    const creatorHtml = creatorOpen ? renderCreator() : '';
    if (!sessions.length) {
      return `${headerBar}${creatorHtml}<div class="ph-empty">${t('Noch keine aktiven Sessions erkannt. Öffne ein Büro über den Button oben oder starte Antigravity, Claude Code, Codex oder OpenCode.', 'No active sessions detected yet. Create one above or start Antigravity, Claude Code, Codex, or OpenCode.', '暂未检测到活跃会话，可在上方新建办公室，或启动 Antigravity、Claude Code、Codex 或 OpenCode。')}</div>`;
    }
    const sorted = [...sessions].sort((a, b) => {
      if (!!a.here !== !!b.here) return a.here ? -1 : 1;
      const aw = stateOf(a.state) === 'wait' ? 1 : 0;
      const bw = stateOf(b.state) === 'wait' ? 1 : 0;
      if (aw !== bw) return bw - aw;
      return (a.floor ?? 2) - (b.floor ?? 2);
    });

    const cards = sorted.map(s => {
      const k = stateOf(s.state);
      const accent = s.accent || '#FC8416';
      const floor = s.floor ?? 2;
      const prov = s.providerLabel || s.provider || 'Agent';
      const modelLine = s.model ? ` · ${esc(s.model)}` : '';
      return `<div class="ph-card${s.here ? ' here' : ''}${k === 'wait' ? ' wait' : ''}" style="--prov:${esc(accent)}">
        <div class="ph-card-top">
          <span class="ph-fl">${floor}. OG</span>
          <span class="ph-pr" style="background:${esc(accent)}">${esc(s.providerShort || 'AI')} · ${esc(prov)}</span>
          <span class="ph-st">${chip(k)}<span>${esc(stateLabel(k))}</span></span>
        </div>
        <div class="ph-card-title">${pv(s.title || prov)}</div>
        <div class="ph-card-sub">${pv(s.lastNote || (s.root ? s.root.split(/[\\/]/).pop() : '') || prov)}${modelLine}</div>
        <div class="ph-card-ac">
          ${s.here
            ? `<span class="ph-here">${t('Du bist hier', 'Current floor', '当前所在楼层')}</span>`
            : `<button type="button" class="ph-btn hot" data-ph="go" data-id="${esc(s.id)}">${t('Fahrstuhl rufen', 'Take elevator', '乘电梯前往')}</button>`}
          ${s.canReply !== false && !s.here ? `<button type="button" class="ph-btn" data-ph="reply-to" data-id="${esc(s.id)}">${t('Nachricht', 'Message', '发消息')}</button>` : ''}
          <button type="button" class="ph-btn" data-ph="open-term" data-floor="${floor}">&gt;_ Terminal</button>
          ${W.watch ? `<button type="button" class="ph-btn" data-ph="visit" data-id="${esc(s.id)}">${t('App', 'Open app', '切到客户端')}</button>` : ''}
        </div>
      </div>`;
    }).join('');
    return `${headerBar}${creatorHtml}${cards}`;
  }

  function renderInbox() {
    const replySession = sessions.find(s => s.id === replyTargetId)
      ?? sessions.find(s => !s.here && stateOf(s.state) === 'wait' && s.canReply !== false)
      ?? currentSession();

    const feedHtml = inbox.length
      ? inbox.map(item => `
        <div class="ph-msg${item.read ? '' : ' new'}" style="--prov:${esc(item.accent || '#FC8416')}">
          <div class="ph-card-top">
            <span class="ph-fl">${item.floor}. OG</span>
            <span class="ph-pr" style="background:${esc(item.accent || '#FC8416')}">${esc(item.providerShort || 'AI')}</span>
            <span class="ph-tm">${hm(item.at)}</span>
          </div>
          <div class="ph-card-title">${pv(item.title)}</div>
          <div class="ph-card-sub">${pv(item.text)}</div>
          <div class="ph-card-ac">
            <button type="button" class="ph-btn hot" data-ph="go" data-id="${esc(item.id)}">${t('Fahrstuhl', 'Elevator', '过去')}</button>
            ${item.canReply !== false ? `<button type="button" class="ph-btn" data-ph="reply-to" data-id="${esc(item.id)}">${t('Antworten', 'Reply', '回复')}</button>` : ''}
          </div>
        </div>`).join('')
      : `<div class="ph-empty">${t('Noch keine Meldungen von anderen Etagen. Sobald ein Büro wartet oder fertig ist, klingelt das Handy hier.', 'No notifications from other floors yet. Offices ring your phone whenever they wait for input or finish.', '暂无其他楼层消息。当其他办公室等待回复或完成任务时，这里会收到通知。')}</div>`;

    const quickReply = replySession
      ? `<form class="ph-compose" data-ph="compose" data-id="${esc(replySession.id)}">
          <div class="ph-compose-to">
            <span>${t('An:', 'To:', '发送给：')} <b>${replySession.floor ?? 2}. OG · ${pv(replySession.title || replySession.providerLabel)}</b></span>
            ${sessions.length > 1 ? `<select class="ph-sel" data-ph="pick-target" aria-label="${t('Ziel-Büro', 'Target office', '选择办公室')}">
              ${sessions.filter(s => s.canReply !== false).map(s => `<option value="${esc(s.id)}"${s.id === replySession.id ? ' selected' : ''}>${s.floor ?? 2}. OG · ${esc(s.providerShort || 'AI')} · ${esc(s.title)}</option>`).join('')}
            </select>` : ''}
          </div>
          <div class="ph-compose-row">
            <input type="text" class="ph-in" maxlength="2000" placeholder="${t('Kurze Nachricht ans Büro…', 'Quick message to office…', '给该办公室发一句话…')}" autocomplete="off" spellcheck="false">
            <button type="submit" class="ph-btn hot">${t('Senden', 'Send', '发送')}</button>
          </div>
        </form>`
      : '';

    return `<div class="ph-feed">${feedHtml}</div>${quickReply}`;
  }

  function renderProviders() {
    if (!W.watch) {
      return `<div class="ph-empty">${t('Im Demo-Modus laufen Beispiel-Büros. Starte über npm start für echte lokale Sessions.', 'Demo mode runs simulated floors. Launch via npm start for real local sessions.', '当前为演示模式。通过 npm start 启动可连接本地真实会话。')}</div>`;
    }
    if (!providers && !providersLoading) loadProviders();
    if (providersLoading && !providers) {
      return `<div class="ph-empty">${t('Suche lokale KI-Anbieter…', 'Scanning local AI providers…', '正在扫描本地 AI 工具…')}</div>`;
    }
    const list = providers ?? [];
    return `${list.map(p => `
      <div class="ph-card" style="--prov:${esc(p.accent || '#FC8416')}">
        <div class="ph-card-top">
          <span class="ph-pr" style="background:${esc(p.accent || '#FC8416')}">${esc(p.short)} · ${esc(p.name)}</span>
          <span class="ph-st">${p.detected ? `● ${t('Erkannt', 'Detected', '已发现')}` : `○ ${t('Nicht gefunden', 'Not found', '未发现')}`}</span>
        </div>
        <div class="ph-card-sub">${esc(p.location)} · ${p.sessions ?? 0} ${t('Büros', 'offices', '个会话')}</div>
        <div class="ph-card-ac">
          ${p.id === 'antigravity' ? `<button type="button" class="ph-btn" data-ph="open-link">${t('Plugin-Status', 'Plugin status', '查看插件')}</button>` : ''}
          ${p.id === 'opencode' ? `<button type="button" class="ph-btn hot" data-ph="install-opencode">${p.hookInstalled ? t('Plugin aktualisieren', 'Update plugin', '更新插件') : t('Live-Plugin installieren', 'Install live plugin', '安装插件')}</button>` : ''}
          ${(p.id === 'claude' || p.id === 'codex') ? `<span class="ph-note">${t('Auto-Log-Watcher aktiv (optional Hooks in hooks/provider-hook.mjs)', 'Auto log watcher active (optional hooks in hooks/provider-hook.mjs)', '已自动监听日志（可选接入 hooks/provider-hook.mjs）')}</span>` : ''}
        </div>
      </div>`).join('')}
      <button type="button" class="ph-btn" data-ph="refresh-providers">${t('Neu scannen', 'Rescan', '重新检测')}</button>`;
  }

  function renderPhone() {
    renderDock();
    if (!open) return;
    const cur = currentSession();
    const floor = cur?.floor ?? W.sessionFloor ?? 2;
    const accent = cur?.accent || W.sessionAccent || '#FC8416';
    const body = tab === 'inbox' ? renderInbox() : tab === 'providers' ? renderProviders() : renderFloors();

    const focusWasInput = nPhone.querySelector('.ph-in') === document.activeElement;
    const focusCls = document.activeElement?.className ?? '';
    const draftVal = nPhone.querySelector('.ph-compose .ph-in')?.value ?? '';
    const cwdInput = nPhone.querySelector('.ph-cwd');
    const promptInput = nPhone.querySelector('.ph-prompt');
    if (cwdInput) creatorCwd = cwdInput.value;
    if (promptInput) creatorPrompt = promptInput.value;

    nPhone.innerHTML = `
      <div class="ph-shell" style="--prov:${esc(accent)}">
        <div class="ph-notch">
          <span>${hm()}</span>
          <b>${floor}. OG · ${esc(cur?.providerLabel || W.sessionProviderLabel || 'The Agent Office')}</b>
          <button type="button" class="ph-x" data-ph="close" aria-label="${t('Schließen', 'Close', '关闭')}">✕</button>
        </div>
        <div class="ph-tabs" role="tablist">
          <button type="button" class="ph-tab${tab === 'floors' ? ' on' : ''}" data-ph="tab" data-tab="floors">${t('Etagen', 'Floors', '楼层')} (${sessions.length})</button>
          <button type="button" class="ph-tab${tab === 'inbox' ? ' on' : ''}" data-ph="tab" data-tab="inbox">${t('Meldungen', 'Inbox', '消息')}${unread > 0 ? ` <em>${unread}</em>` : ''}</button>
          <button type="button" class="ph-tab${tab === 'providers' ? ' on' : ''}" data-ph="tab" data-tab="providers">${t('Anbieter', 'Providers', '接入')}</button>
        </div>
        <div class="ph-body">${body}</div>
      </div>`;

    const ni = nPhone.querySelector('.ph-compose .ph-in');
    if (ni && draftVal) ni.value = draftVal;
    if (focusWasInput) {
      if (focusCls.includes('ph-cwd')) nPhone.querySelector('.ph-cwd')?.focus();
      else if (focusCls.includes('ph-prompt')) nPhone.querySelector('.ph-prompt')?.focus();
      else ni?.focus();
    }
  }

  async function loadProviders() {
    if (!W.watch || providersLoading) return;
    providersLoading = true;
    try {
      const r = await fetch('/providers');
      if (r.ok) providers = await r.json();
    } catch { /* ignore */ } finally {
      providersLoading = false;
      if (open && tab === 'providers') renderPhone();
    }
  }

  function setOpen(v, nextTab, opts = {}) {
    open = !!v;
    if (nextTab) tab = nextTab;
    if (opts.creator !== undefined) creatorOpen = !!opts.creator;
    if (open) {
      latestAlert = null;
      if (tab === 'inbox') {
        unread = 0;
        for (const m of inbox) m.read = true;
      }
      if ((tab === 'providers' || (tab === 'floors' && creatorOpen)) && !providers) loadProviders();
    }
    nPhone.classList.toggle('off', !open);
    renderPhone();
  }

  nDock.onclick = e => {
    const b = e.target.closest('[data-ph]');
    if (!b) return;
    if (b.dataset.ph === 'toggle') setOpen(!open);
    else if (b.dataset.ph === 'open-inbox') setOpen(true, 'inbox');
  };

  nPhone.onclick = async e => {
    const b = e.target.closest('[data-ph]');
    if (!b) return;
    const act = b.dataset.ph;
    if (act === 'close') return setOpen(false);
    if (act === 'tab') {
      tab = b.dataset.tab;
      if (tab === 'inbox') {
        unread = 0;
        for (const m of inbox) m.read = true;
      }
      if (tab === 'providers') loadProviders();
      return renderPhone();
    }
    if (act === 'go') {
      const id = b.dataset.id;
      setOpen(false);
      bus.emit('goto', id);
      return;
    }
    if (act === 'visit') {
      bus.emit('phone:visit', b.dataset.id);
      return;
    }
    if (act === 'reply-to') {
      replyTargetId = b.dataset.id;
      tab = 'inbox';
      unread = 0;
      for (const m of inbox) m.read = true;
      renderPhone();
      nPhone.querySelector('.ph-in')?.focus();
      return;
    }
    if (act === 'open-term') {
      const floor = Number(b.dataset.floor) || 2;
      setOpen(false);
      bus.emit('term:open', { floor });
      return;
    }
    if (act === 'open-link') {
      setOpen(false);
      W.mods.ui?.menu?.(true, 'link');
      return;
    }
    if (act === 'toggle-create') {
      creatorOpen = !creatorOpen;
      creatorError = '';
      if (creatorOpen && !providers) loadProviders();
      return renderPhone();
    }
    if (act === 'pick-prov') {
      creatorProvider = b.dataset.id || 'antigravity';
      creatorError = '';
      return renderPhone();
    }
    if (act === 'pick-dir') {
      const r = await fetch('/pick-dir', { method: 'POST' }).then(res => (res.ok ? res.json() : null)).catch(() => null);
      if (r?.ok && r.path) {
        creatorCwd = r.path;
        creatorError = '';
        renderPhone();
      }
      return;
    }
    if (act === 'refresh-providers') {
      providers = null;
      await loadProviders();
      return renderPhone();
    }
    if (act === 'install-opencode') {
      const r = await fetch('/providers?do=install-opencode', { method: 'POST' }).catch(() => null);
      if (r?.ok) {
        providers = await r.json();
        toast?.({ title: t('OpenCode-Plugin installiert', 'OpenCode plugin installed', 'OpenCode 插件已安装'), safe: true, level: 'done' });
      }
      return renderPhone();
    }
  };

  nPhone.onchange = e => {
    const sel = e.target.closest('[data-ph="pick-target"]');
    if (sel) replyTargetId = sel.value;
  };

  nPhone.onsubmit = async e => {
    const createForm = e.target.closest('[data-ph="create-form"]');
    if (createForm) {
      e.preventDefault();
      if (creatorBusy) return;
      const cwd = createForm.querySelector('.ph-cwd')?.value?.trim() ?? '';
      const prompt = createForm.querySelector('.ph-prompt')?.value?.trim() ?? '';
      creatorCwd = cwd;
      creatorPrompt = prompt;
      creatorError = '';

      if (!W.watch) {
        creatorOpen = false;
        creatorPrompt = '';
        setOpen(false);
        bus.emit('demo:new-office', { provider: creatorProvider, cwd, prompt });
        return;
      }

      creatorBusy = true;
      renderPhone();
      try {
        const res = await fetch('/sessions/new', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ provider: creatorProvider, cwd, prompt }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          creatorError = data?.error === 'binary_missing'
            ? t(`${data.providerLabel || data.provider} (${data.binary}) ist auf diesem Rechner nicht installiert.`, `${data.providerLabel || data.provider} (${data.binary}) is not installed on this machine.`, `本机未安装 ${data.providerLabel || data.provider} (${data.binary})。`)
            : data?.error === 'invalid_cwd'
              ? t(`Ordner existiert nicht: ${data.cwd}`, `Folder does not exist: ${data.cwd}`, `目录不存在：${data.cwd}`)
              : t('Büro konnte nicht gestartet werden.', 'Failed to launch new office.', '无法启动新办公室。');
          creatorBusy = false;
          return renderPhone();
        }
        creatorBusy = false;
        creatorOpen = false;
        creatorPrompt = '';
        setOpen(false);
        if (data.clipboardCopied) {
          toast?.({ title: t('Prompt in Zwischenablage', 'Prompt copied to clipboard', '提示词已复制到剪贴板'), text: `${data.floor}. OG · ${data.providerLabel}`, safe: true, level: 'done' });
        }
        bus.emit('goto', data.id);
        if (data.terminalId) {
          bus.emit('term:open', { floor: data.floor, terminalId: data.terminalId });
        }
      } catch {
        creatorError = t('Verbindung zum Host fehlgeschlagen.', 'Failed to reach local host bridge.', '连接本地宿主失败。');
        creatorBusy = false;
        renderPhone();
      }
      return;
    }

    const form = e.target.closest('[data-ph="compose"]');
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector('.ph-in');
    const text = input?.value?.trim() ?? '';
    const session = form.dataset.id;
    if (!text || !session) return;
    input.value = '';
    if (W.watch) {
      bus.emit('phone:send', { session, text });
    } else {
      toast?.({ title: t('Nachricht gesendet (Demo)', 'Message sent (demo)', '演示消息已发送'), text, safe: true, level: 'done' });
    }
    inbox.unshift({
      id: session,
      floor: sessions.find(s => s.id === session)?.floor ?? 2,
      providerShort: sessions.find(s => s.id === session)?.providerShort || 'AI',
      accent: '#3FCF9F',
      title: t('Du → Büro', 'You → Office', '你 → 办公室'),
      state: 'busy',
      text,
      canReply: true,
      at: Date.now(),
      read: true,
    });
    renderPhone();
  };

  bus.on('phone:sync', data => {
    sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    hereId = data?.hereId ?? sessions.find(s => s.here)?.id ?? hereId;
    renderPhone();
  });

  bus.on('phone:notify', item => {
    if (!item) return;
    const entry = {
      ...item,
      at: item.at || Date.now(),
      read: open && tab === 'inbox',
    };
    inbox.unshift(entry);
    if (inbox.length > 30) inbox.length = 30;
    if (!entry.read) unread++;
    latestAlert = entry;
    clearTimeout(ringTimer);
    ringTimer = setTimeout(() => { latestAlert = null; renderDock(); }, 9000);
    nDock.classList.remove('buzz');
    void nDock.offsetWidth;
    nDock.classList.add('buzz');
    bus.emit('sound', 'toast');
    renderPhone();
  });

  bus.on('floor:change', () => renderPhone());

  renderDock();

  return {
    open: (v = true, nextTab, opts) => setOpen(v, nextTab, opts),
    toggle: () => setOpen(!open),
    get isOpen() { return open; },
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
      hereId = sessions.find(s => s.here)?.id ?? hereId;
      renderPhone();
    },
    destroy() { clearTimeout(ringTimer); },
  };
}
