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
  nPhone.id = 'office-phone';
  nPhone.setAttribute('role', 'dialog');
  nPhone.setAttribute('aria-label', t('Virtuelles Smartphone', 'Virtual Smartphone', '虚拟手机'));
  root.append(nPhone);

  let open = false;
  let tab = 'floors'; // 'floors' | 'inbox' | 'board' | 'providers'
  let creatorOpen = false;
  let creatorProvider = 'antigravity';
  let creatorAgMode = 'cli';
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
  let editingFloor = null;
  let renameDraft = '';
  let ringTimer = null;
  let latestAlert = null;
  let boardRepo = '';
  let boardOpenOnly = true;
  let boardReplyId = null;
  let boardType = 'info';
  let boardTargetFloor = '';
  let boardDraftTitle = '';
  let boardDraftBody = '';
  let boardDraftReply = '';
  let boardData = null;
  let boardLoading = false;
  let boardBusy = false;
  let demoBoard = null;
  let projects = [];
  let demoProjects = [];
  let projectEditorOpen = false;
  let projectBusy = false;
  let projectDraftName = '';
  let projectDraftRepos = new Set();
  let composeDraft = '';
  let isComposing = false;
  let deferredRender = false;
  const inbox = []; // { key, id, floor, provider, providerLabel, providerShort, accent, title, state, text, canReply, at, read }
  const safeHex = (c, fb = '#FC8416') => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim() : fb);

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
    const floorLabel = W.floorName?.(floor) || '';
    const pShort = cur?.providerShort || 'AG';
    const accent = safeHex(cur?.accent || W.sessionAccent);
    const waitCount = sessions.filter(s => !s.here && stateOf(s.state) === 'wait').length;
    const badgeCount = Math.max(unread, waitCount);
    const activeCount = sessions.filter(s => stateOf(s.state) === 'busy').length;

    const preview = latestAlert && !open
      ? `<button type="button" class="ph-ping" data-ph="open-inbox" style="--prov:${safeHex(latestAlert.accent)}">
          <span class="ph-badge" style="background:${safeHex(latestAlert.accent)}">${esc(latestAlert.floor)}. OG · ${esc(latestAlert.providerShort || 'AI')}</span>
          <span class="ph-ping-tx"><b>${pv(latestAlert.title)}</b><small>${pv(latestAlert.text)}</small></span>
          <span class="kbd">G</span>
        </button>`
      : '';

    nDock.innerHTML = `${preview}
      <button type="button" class="ph-pill${open ? ' on' : ''}${badgeCount > 0 ? ' alert' : ''}" data-ph="toggle" aria-controls="office-phone" aria-expanded="${open}" title="${t('Smartphone', 'Smartphone', '虚拟手机')}" style="--prov:${accent}">
        <span class="ph-ico" aria-hidden="true"></span>
        <span class="ph-meta">
          <b>${floor}. OG · ${esc(floorLabel || pShort)}</b>
          <small>${sessions.length || 1} ${t('Büros', 'Offices', '间办公室')}${activeCount ? ` · ${activeCount} ${t('aktiv', 'busy', '忙碌')}` : ''}</small>
        </span>
        ${badgeCount > 0 ? `<span class="ph-cnt">${badgeCount}</span>` : ''}
        <span class="kbd">H</span>
      </button>`;
  }

  function renderCreator() {
    const provList = providers ?? [
      { id: 'antigravity', short: 'AG', name: 'Antigravity', accent: '#FC8416', cliInstalled: true, cliBinaryAvailable: true, appInstalled: true },
      { id: 'claude', short: 'CC', name: 'Claude Code', accent: '#D97757', cliInstalled: !W.watch },
      { id: 'codex', short: 'CX', name: 'Codex CLI', accent: '#10A37F', cliInstalled: !W.watch },
      { id: 'opencode', short: 'OC', name: 'OpenCode', accent: '#6366F1', cliInstalled: !W.watch },
    ];
    const agInfo = provList.find(p => p.id === 'antigravity');
    const agCliMissing = agInfo && agInfo.cliBinaryAvailable === false;
    const agAppMissing = agInfo && agInfo.appInstalled === false && W.watch;
    const roots = [...new Set(sessions.map(s => s.root).filter(Boolean))];
    const defaultCwd = creatorCwd || currentSession()?.root || roots[0] || '';
    const nextFloor = Math.max(1, ...sessions.map(s => s.floor ?? 2)) + 1;

    const agModePicker = creatorProvider === 'antigravity'
      ? `<div class="ph-ag-mode">
          <button type="button" class="ph-btn${creatorAgMode === 'cli' ? ' hot' : ''}" data-ph="pick-ag-mode" data-mode="cli">${esc('>_ agy CLI (Terminal)')}${agCliMissing ? ` (${t('fehlt', 'missing', '未安装')})` : ''}</button>
          <button type="button" class="ph-btn${creatorAgMode === 'app' ? ' hot' : ''}" data-ph="pick-ag-mode" data-mode="app">${esc(t('Antigravity App', 'Antigravity App', '桌面应用'))}${agAppMissing ? ` (${t('fehlt', 'missing', '未安装')})` : ''}</button>
        </div>`
      : '';

    return `<form class="ph-create" data-ph="create-form">
      <div class="ph-create-hd">
        <b>🛗 ${t(`Neues Büro einrichten (${nextFloor}. OG)`, `Set up new office (Floor ${nextFloor})`, `新建办公室（${nextFloor} 楼）`)}</b>
        <button type="button" class="ph-btn" data-ph="toggle-create">${t('Schließen', 'Cancel', '取消')}</button>
      </div>
      <div class="ph-prov-grid">
        ${provList.map(p => `<button type="button" class="ph-prov-opt${creatorProvider === p.id ? ' on' : ''}${p.cliInstalled === false ? ' miss' : ''}" data-ph="pick-prov" data-id="${esc(p.id)}" style="--prov:${safeHex(p.accent)}">
          <span>${esc(p.short)} · ${esc(p.name)}</span>
          ${p.cliInstalled === false ? `<small>${t('nicht inst.', 'missing', '未安装')}</small>` : ''}
        </button>`).join('')}
      </div>
      ${agModePicker}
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
      <button type="button" class="ph-btn ph-conf-btn" data-ph="open-conf" title="${t('Mehrere Büros im Splitscreen ansehen (V)', 'View multiple offices in split screen (V)', '多办公室分屏视图 (V)')}">⊞ ${t('Konferenz', 'Split View', '分屏')}</button>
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
      const accent = safeHex(s.accent);
      const floor = s.floor ?? 2;
      const fName = W.floorName?.(floor) ?? '';
      const proj = s.root ? findProjectForRepo(s.root) : null;
      const prov = s.providerLabel || s.provider || 'Agent';
      const modelLine = s.model ? ` · ${esc(s.model)}` : '';
      const isEditing = editingFloor === floor;
      const renameForm = isEditing
        ? `<form class="ph-rename" data-ph="rename-form" data-floor="${floor}">
            <input type="text" class="ph-in ph-ren-in" maxlength="40" value="${esc(renameDraft)}" placeholder="${esc(`${floor}. OG (${t('Standard', 'Default', '默认')})`)}" autocomplete="off" spellcheck="false">
            <button type="submit" class="ph-btn hot">${t('OK', 'Save', '保存')}</button>
            <button type="button" class="ph-btn" data-ph="rename-cancel">${t('Abbrechen', 'Cancel', '取消')}</button>
          </form>`
        : '';
      return `<div class="ph-card${s.here ? ' here' : ''}${k === 'wait' ? ' wait' : ''}" style="--prov:${accent}">
        <div class="ph-card-top">
          <span class="ph-fl">${floor}. OG</span>
          ${fName ? `<span class="ph-flname">${pv(fName)}</span>` : ''}
          ${proj ? `<span class="ph-proj" title="${esc(proj.name)}">📁 ${esc(proj.name)}</span>` : ''}
          <span class="ph-pr">${esc(s.providerShort || 'AI')} · ${esc(prov)}</span>
          <span class="ph-st">${chip(k)}<span>${esc(stateLabel(k))}</span></span>
        </div>
        <div class="ph-card-title">${pv(s.title || prov)}</div>
        <div class="ph-card-sub">${pv(s.lastNote || (s.root ? s.root.split(/[\\/]/).pop() : '') || prov)}${modelLine}</div>
        ${renameForm}
        <div class="ph-card-ac">
          ${s.here
            ? `<span class="ph-here">${t('Du bist hier', 'Current floor', '当前所在楼层')}</span>`
            : `<button type="button" class="ph-btn hot" data-ph="go" data-id="${esc(s.id)}">${t('Fahrstuhl rufen', 'Take elevator', '乘电梯前往')}</button>`}
          ${s.canReply !== false && !s.here ? `<button type="button" class="ph-btn" data-ph="reply-to" data-id="${esc(s.id)}">${t('Nachricht', 'Message', '发消息')}</button>` : ''}
          ${!W.watch || s.provider !== 'antigravity' || s.terminalResume ? `<button type="button" class="ph-btn" data-ph="open-term" data-floor="${floor}" data-id="${esc(s.id)}">&gt;_ Terminal</button>` : ''}
          <button type="button" class="ph-btn" data-ph="rename-floor" data-floor="${floor}" title="${t('Stockwerk / Büro umbenennen', 'Rename floor / office', '重命名楼层 / 办公室')}">✎ ${t('Name', 'Rename', '改名')}</button>
          ${W.watch ? `<button type="button" class="ph-btn" data-ph="visit" data-id="${esc(s.id)}">${t('App öffnen', 'Open app', '打开应用')}</button>` : ''}
        </div>
      </div>`;
    }).join('');
    return `${headerBar}${creatorHtml}${cards}`;
  }

  function activeRepoPath() {
    const cur = currentSession();
    return W.sessionRoot || cur?.root || sessions.find(s => s.root)?.root || '';
  }

  function findProjectForRepo(rawRepo) {
    const clean = String(rawRepo ?? '').replace(/[\\/]+$/, '');
    if (!clean) return null;
    const list = W.watch ? projects : demoProjects;
    return list.find(p => Array.isArray(p.repos) && p.repos.some(r => String(r).replace(/[\\/]+$/, '') === clean)) || null;
  }

  async function loadProjects() {
    if (!W.watch || typeof fetch !== 'function') return projects;
    try {
      const r = await fetch('/projects');
      if (r.ok) {
        const data = await r.json();
        projects = Array.isArray(data?.projects) ? data.projects : [];
        if (open && (tab === 'board' || tab === 'floors')) renderPhone();
      }
    } catch { /* ignore */ }
    return projects;
  }

  function ensureDemoBoard() {
    if (demoBoard) return demoBoard;
    const repo = activeRepoPath() || 'the-agent-office';
    const repoName = repo.split(/[\\/]/).filter(Boolean).pop() || 'the-agent-office';
    const now = Date.now();
    demoBoard = {
      repo,
      repoName,
      posts: [
        {
          id: 'bp_demo_1',
          parentId: null,
          ts: now - 420_000,
          repo,
          repoName,
          sourceRepo: repo,
          sourceRepoName: repoName,
          type: 'decision',
          title: t('Shared Auth Schema v2', 'Shared Auth Schema v2', '共享认证 Schema v2'),
          body: t('Token-Refresh läuft zentral über /auth/refresh. Bitte keine eigenen Cookies mehr setzen.', 'Token refresh is centralized via /auth/refresh. Avoid adding custom cookies.', '令牌刷新统一走 /auth/refresh，请勿再单独写入 Cookie。'),
          targetFloor: 3,
          status: 'open',
          author: { floor: 2, officeName: W.floorName?.(2) || '', agentName: 'Antigravity', provider: 'antigravity', providerShort: 'AG', accent: '#FC8416' },
        },
        {
          id: 'bp_demo_2',
          parentId: 'bp_demo_1',
          ts: now - 180_000,
          repo,
          repoName,
          sourceRepo: repo,
          sourceRepoName: repoName,
          type: 'info',
          title: '',
          body: t('Verstanden, baue den Client-Interceptor im 3. OG darauf um.', 'Got it, updating the client interceptor on Floor 3 accordingly.', '收到，3 楼会据此更新客户端拦截器。'),
          targetFloor: 2,
          status: 'open',
          author: { floor: 3, officeName: W.floorName?.(3) || '', agentName: 'Claude Code', provider: 'claude', providerShort: 'CC', accent: '#D97757' },
        },
      ],
    };
    return demoBoard;
  }

  function boardSnapshot() {
    const src = W.watch ? (boardData ?? { repo: activeRepoPath(), repoName: '', posts: [] }) : ensureDemoBoard();
    const posts = Array.isArray(src.posts) ? src.posts : [];
    const openCount = posts.filter(p => !p.parentId && p.status !== 'resolved').length;
    const activeRepo = src.repo || activeRepoPath();
    const repoName = src.repoName || (activeRepo ? activeRepo.split(/[\\/]/).filter(Boolean).pop() : '') || 'Workspace';
    const localProj = !W.watch && activeRepo ? findProjectForRepo(activeRepo) : null;
    const projectId = src.projectId ?? localProj?.id ?? null;
    const projectName = src.projectName || localProj?.name || '';
    const projectRepos = Array.isArray(src.projectRepos) && src.projectRepos.length
      ? src.projectRepos
      : localProj?.repos?.length ? localProj.repos : (activeRepo ? [activeRepo] : []);
    return { repo: activeRepo, repoName, projectId, projectName, projectRepos, posts, openCount };
  }

  async function loadBoard(force = false) {
    const nextRepo = activeRepoPath();
    if (!W.watch) {
      const snap = boardSnapshot();
      bus.emit('board:sync', snap);
      if (open && tab === 'board') renderPhone();
      return snap;
    }
    if (typeof fetch !== 'function') return null;
    if (boardLoading && !force) return null;
    boardLoading = true;
    boardRepo = nextRepo;
    try {
      const qs = new URLSearchParams();
      if (nextRepo) qs.set('repo', nextRepo);
      const cur = currentSession();
      if (cur?.id) qs.set('s', cur.id);
      const r = await fetch(`/board?${qs.toString()}`);
      if (r.ok) {
        boardData = await r.json();
        const snap = boardSnapshot();
        bus.emit('board:sync', snap);
        return snap;
      }
    } catch { /* ignore */ } finally {
      boardLoading = false;
      if (open && tab === 'board') renderPhone();
      else renderDock();
    }
    return null;
  }

  const boardTypeMeta = tp => ({
    info: { label: t('Info', 'Info', '通知'), cls: 'info' },
    decision: { label: t('Entscheidung', 'Decision', '决策'), cls: 'decision' },
    handoff: { label: t('Übergabe', 'Handoff', '交接'), cls: 'handoff' },
    warning: { label: t('Warnung', 'Warning', '警告'), cls: 'warning' },
  }[tp] ?? { label: t('Info', 'Info', '通知'), cls: 'info' });

  function knownReposWithFloors(snap) {
    const map = new Map();
    const addRepo = (rp, floorLabel) => {
      const clean = String(rp ?? '').trim();
      if (!clean || clean === 'global') return;
      if (!map.has(clean)) map.set(clean, { repo: clean, name: clean.split(/[\\/]/).filter(Boolean).pop() || clean, floors: [] });
      if (floorLabel && !map.get(clean).floors.includes(floorLabel)) map.get(clean).floors.push(floorLabel);
    };
    for (const s of sessions) {
      if (s.root) addRepo(s.root, `${s.floor ?? 2}. OG`);
    }
    for (const r of snap.projectRepos || []) addRepo(r);
    if (!W.watch && map.size < 2) {
      addRepo('/repos/backend', '2. OG');
      addRepo('/repos/frontend', '3. OG');
    }
    return [...map.values()];
  }

  function renderBoard() {
    if (W.watch && !boardData && !boardLoading) loadBoard();
    const snap = boardSnapshot();
    const repoNorm = activeRepoPath();
    const activeSet = new Set(snap.projectRepos?.length ? snap.projectRepos : (repoNorm ? [repoNorm] : []));
    const repoPeers = sessions.filter(s => !activeSet.size || !s.root || activeSet.has(s.root));
    const floorsList = [...new Set(repoPeers.map(s => s.floor ?? 2))].sort((a, b) => a - b);
    const topPostsAll = snap.posts.filter(p => !p.parentId);
    const repliesByParent = new Map();
    for (const p of snap.posts) {
      if (!p.parentId) continue;
      if (!repliesByParent.has(p.parentId)) repliesByParent.set(p.parentId, []);
      repliesByParent.get(p.parentId).push(p);
    }
    const visibleTop = (boardOpenOnly ? topPostsAll.filter(p => p.status !== 'resolved') : topPostsAll).slice().reverse();

    const headerTitle = snap.projectId ? `📁 ${esc(snap.projectName)}` : `📌 ${esc(snap.repoName)}`;
    const repoSummary = snap.projectRepos.length > 1
      ? `${snap.projectRepos.length} ${t('Repos', 'repos', '个仓库')} (${snap.projectRepos.map(r => r.split(/[\\/]/).filter(Boolean).pop()).join(', ')}) · `
      : '';
    const header = `<div class="ph-board-hd">
      <div class="ph-board-meta">
        <b>${headerTitle}</b>
        <small>${esc(repoSummary)}${floorsList.length || 1} ${t('Büros', 'offices', '间办公室')}${floorsList.length ? ` (${floorsList.map(f => `${f}. OG`).join(', ')})` : ''} · ${snap.openCount} ${t('offen', 'open', '待处理')}</small>
      </div>
      <div class="ph-board-filter">
        <button type="button" class="ph-btn${projectEditorOpen ? ' hot' : ''}" data-ph="project-toggle" title="${t('Mehrere Repos zu einem Projekt vereinen', 'Merge multiple repos into one project', '将多个仓库合并为同一个项目')}">🔗 ${snap.projectId ? t('Projekt', 'Project', '项目') : t('Vereinen', 'Merge', '合并')}</button>
        <button type="button" class="ph-btn${boardOpenOnly ? ' hot' : ''}" data-ph="board-filter" data-open="1">${t('Offen', 'Open', '未解决')}</button>
        <button type="button" class="ph-btn${!boardOpenOnly ? ' hot' : ''}" data-ph="board-filter" data-open="0">${t('Alle', 'All', '全部')}</button>
      </div>
    </div>`;

    const allRepos = knownReposWithFloors(snap);
    const projectEditorHtml = projectEditorOpen
      ? `<form class="ph-proj-box" data-ph="project-form">
          <div class="ph-create-hd">
            <b>🔗 ${t('Repos / Büros zu Projekt vereinen', 'Merge repos into one project', '合并多个仓库为同一项目')}</b>
          </div>
          <input type="text" class="ph-in ph-proj-name" maxlength="60" value="${esc(projectDraftName)}" placeholder="${t('Projektname (z. B. Shop-Plattform)…', 'Project name (e.g. Shop Platform)…', '项目名称（如 商城平台）…')}" autocomplete="off" spellcheck="false">
          <div class="ph-proj-list">
            ${allRepos.length
              ? allRepos.map(item => `<label class="ph-proj-item">
                  <input type="checkbox" class="ph-proj-chk" value="${esc(item.repo)}"${projectDraftRepos.has(item.repo) ? ' checked' : ''}>
                  <span><b>${esc(item.name)}</b>${item.floors.length ? ` <small>(${esc(item.floors.join(', '))})</small>` : ''}</span>
                </label>`).join('')
              : `<div class="ph-note">${t('Noch keine Repo-Pfade erkannt.', 'No repository folders detected yet.', '暂未检测到仓库目录。')}</div>`}
          </div>
          <div class="ph-card-ac">
            <button type="submit" class="ph-btn hot"${projectBusy ? ' disabled' : ''}>${t('Projekt speichern', 'Save project', '保存项目')}</button>
            ${snap.projectId ? `<button type="button" class="ph-btn" data-ph="project-unlink" data-id="${esc(snap.projectId)}"${projectBusy ? ' disabled' : ''}>${t('Projekt lösen', 'Unlink project', '取消合并')}</button>` : ''}
            <button type="button" class="ph-btn" data-ph="project-toggle">${t('Abbrechen', 'Cancel', '取消')}</button>
          </div>
        </form>`
      : '';

    const threadsHtml = visibleTop.length
      ? visibleTop.map(p => {
        const a = p.author ?? {};
        const fl = a.floor ?? 2;
        const flName = a.officeName || W.floorName?.(fl) || '';
        const tm = boardTypeMeta(p.type);
        const replies = repliesByParent.get(p.id) ?? [];
        const isResolved = p.status === 'resolved';
        const replyForm = boardReplyId === p.id
          ? `<form class="ph-rename ph-board-reply" data-ph="board-reply-form" data-id="${esc(p.id)}">
              <input type="text" class="ph-in ph-reply-in" maxlength="1000" value="${esc(boardDraftReply)}" placeholder="${t('Antwort im Thread…', 'Reply in thread…', '回复此贴…')}" autocomplete="off" spellcheck="false">
              <button type="submit" class="ph-btn hot"${boardBusy ? ' disabled' : ''}>${t('Senden', 'Reply', '回复')}</button>
            </form>`
          : '';
        const repliesHtml = replies.length
          ? `<div class="ph-board-replies">${replies.map(rp => {
            const ra = rp.author ?? {};
            const rFl = ra.floor ?? 2;
            const rName = ra.officeName || W.floorName?.(rFl) || ra.agentName || ra.providerShort || 'Office';
            return `<div class="ph-board-rep">
              <span class="ph-fl">${rFl}. OG</span>
              <b>${pv(rName)}</b>
              <span>${pv(rp.body)}</span>
              <span class="ph-tm">${hm(rp.ts)}</span>
            </div>`;
          }).join('')}</div>`
          : '';
        const targetSess = p.targetFloor ? sessions.find(s => s.floor === p.targetFloor) : null;
        return `<div class="ph-card ph-board-card${isResolved ? ' resolved' : ''}" style="--prov:${safeHex(a.accent)}">
          <div class="ph-card-top">
            <span class="ph-fl">${fl}. OG</span>
            ${flName ? `<span class="ph-flname">${pv(flName)}</span>` : ''}
            ${snap.projectRepos.length > 1 && p.sourceRepoName ? `<span class="ph-brepo">${esc(p.sourceRepoName)}</span>` : ''}
            <span class="ph-btag ${tm.cls}">${tm.label}</span>
            ${p.targetFloor ? `<span class="ph-btgt">@${p.targetFloor}. OG</span>` : ''}
            <span class="ph-tm">${hm(p.ts)}</span>
          </div>
          ${p.title && p.title !== p.body ? `<div class="ph-card-title">${pv(p.title)}</div>` : ''}
          <div class="ph-card-sub">${pv(p.body)}</div>
          ${repliesHtml}
          ${replyForm}
          <div class="ph-card-ac">
            <button type="button" class="ph-btn" data-ph="board-reply-toggle" data-id="${esc(p.id)}">${t('Antworten', 'Reply', '回复')}</button>
            <button type="button" class="ph-btn" data-ph="board-status" data-id="${esc(p.id)}" data-status="${isResolved ? 'open' : 'resolved'}"${boardBusy ? ' disabled' : ''}>${isResolved ? t('Öffnen', 'Reopen', '重开') : `✓ ${t('Erledigt', 'Resolve', '解决')}`}</button>
            ${targetSess ? `<button type="button" class="ph-btn hot" data-ph="board-forward" data-id="${esc(p.id)}" data-floor="${targetSess.floor}">→ ${targetSess.floor}. OG</button>` : `<button type="button" class="ph-btn" data-ph="board-forward" data-id="${esc(p.id)}" data-floor="${currentSession()?.floor ?? 2}">&gt;_ ${t('Ins Terminal', 'To terminal', '发到终端')}</button>`}
          </div>
        </div>`;
      }).join('')
      : `<div class="ph-empty">${t('Noch keine Einträge am Repo-Board. Teile Entscheidungen, Hinweise oder Übergaben zwischen Etagen.', 'No posts on this repository board yet. Share decisions, warnings, or handoffs across floors.', '当前仓库公告板暂无内容，可在下方发布跨楼层同步信息。')}</div>`;

    const cur = currentSession();
    const peerTargets = sessions.filter(s => s.id !== cur?.id);
    const composer = `<form class="ph-compose ph-board-form" data-ph="board-form">
      <div class="ph-compose-row">
        <select class="ph-sel ph-board-type" data-ph="board-type" aria-label="${t('Typ', 'Type', '类型')}">
          <option value="info"${boardType === 'info' ? ' selected' : ''}>${t('Info', 'Info', '通知')}</option>
          <option value="handoff"${boardType === 'handoff' ? ' selected' : ''}>${t('Übergabe', 'Handoff', '交接')}</option>
          <option value="decision"${boardType === 'decision' ? ' selected' : ''}>${t('Entscheidung', 'Decision', '决策')}</option>
          <option value="warning"${boardType === 'warning' ? ' selected' : ''}>${t('Warnung', 'Warning', '警告')}</option>
        </select>
        <select class="ph-sel ph-board-target" data-ph="board-target" aria-label="${t('Ziel-Büro', 'Target floor', '目标楼层')}">
          <option value=""${!boardTargetFloor ? ' selected' : ''}>@${t('Alle im Repo', 'All in repo', '同仓全部')}</option>
          ${peerTargets.map(s => `<option value="${s.floor ?? 2}"${String(boardTargetFloor) === String(s.floor ?? 2) ? ' selected' : ''}>@${s.floor ?? 2}. OG · ${esc(W.floorName?.(s.floor) || s.title || s.providerLabel)}</option>`).join('')}
        </select>
      </div>
      <input type="text" class="ph-in ph-board-title" maxlength="140" value="${esc(boardDraftTitle)}" placeholder="${t('Betreff (optional)…', 'Subject (optional)…', '标题（可选）…')}" autocomplete="off" spellcheck="false">
      <div class="ph-compose-row">
        <input type="text" class="ph-in ph-board-in" maxlength="2000" value="${esc(boardDraftBody)}" placeholder="${t('Nachricht ans gemeinsame Repo-Board…', 'Post update to repo board…', '发布到仓库共享公告板…')}" autocomplete="off" spellcheck="false">
        <button type="submit" class="ph-btn hot"${boardBusy ? ' disabled' : ''}>${t('Posten', 'Post', '发布')}</button>
      </div>
    </form>`;

    return `${header}${projectEditorHtml}<div class="ph-feed">${threadsHtml}</div>${composer}`;
  }

  function renderInbox() {
    const replySessions = sessions.filter(s => s.canReply !== false);
    const replySession = replyTargetId !== null
      ? replySessions.find(s => s.id === replyTargetId)
      : replySessions.find(s => !s.here && stateOf(s.state) === 'wait')
        ?? replySessions.find(s => s.id === currentSession()?.id)
        ?? replySessions[0];

    const feedHtml = inbox.length
      ? inbox.map(item => `
        <div class="ph-msg${item.read ? '' : ' new'}" style="--prov:${safeHex(item.accent)}">
          <div class="ph-card-top">
            <span class="ph-fl">${item.floor}. OG</span>
            <span class="ph-pr">${esc(item.providerShort || 'AI')}</span>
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

    const quickReply = replySession || replyTargetId !== null
      ? `<form class="ph-compose" data-ph="compose" data-id="${esc(replySession?.id ?? '')}">
          <div class="ph-compose-to">
            ${replySessions.length > 1 || !replySession
              ? `<label for="ph-reply-target">${t('An:', 'To:', '发送给：')}</label>
                 <select id="ph-reply-target" class="ph-sel" data-ph="pick-target" required>
                   ${replySession ? '' : `<option value="" selected disabled>${t('Ziel-Büro auswählen', 'Select target office', '选择目标办公室')}</option>`}
                   ${replySessions.map(s => `<option value="${esc(s.id)}"${s.id === replySession?.id ? ' selected' : ''}>${s.floor ?? 2}. OG · ${esc(s.providerShort || 'AI')} · ${esc(s.title || s.providerLabel)}</option>`).join('')}
                 </select>`
              : `<span>${t('An:', 'To:', '发送给：')} <b>${replySession.floor ?? 2}. OG · ${pv(replySession.title || replySession.providerLabel)}</b></span>`}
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
      <div class="ph-card" style="--prov:${safeHex(p.accent)}">
        <div class="ph-card-top">
          <span class="ph-pr">${esc(p.short)} · ${esc(p.name)}</span>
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

  function captureFocus() {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (!active) return null;
    const inPhone = nPhone.contains ? nPhone.contains(active) : active === nPhone.querySelector?.('.ph-compose .ph-in');
    if (!inPhone) return null;
    const selStart = typeof active.selectionStart === 'number' ? active.selectionStart : null;
    const selEnd = typeof active.selectionEnd === 'number' ? active.selectionEnd : null;
    const selDir = active.selectionDirection || 'none';
    const cls = ['ph-cwd', 'ph-prompt', 'ph-ren-in', 'ph-proj-name', 'ph-board-title', 'ph-board-in', 'ph-reply-in']
      .find(c => active.classList?.contains?.(c));
    if (cls) return { selector: `.${cls}`, selStart, selEnd, selDir };
    if (active.classList?.contains?.('ph-in') || active === nPhone.querySelector?.('.ph-compose .ph-in')) {
      return { selector: '.ph-compose .ph-in', selStart, selEnd, selDir };
    }
    const ph = active.dataset?.ph;
    if (ph) {
      return {
        ph,
        id: active.dataset.id ?? null,
        tab: active.dataset.tab ?? null,
        floor: active.dataset.floor ?? null,
        mode: active.dataset.mode ?? null,
        openAttr: active.dataset.open ?? null,
        selStart,
        selEnd,
        selDir,
      };
    }
    return null;
  }

  function restoreFocus(spec) {
    if (!spec) return;
    let target = null;
    if (spec.selector) {
      target = nPhone.querySelector?.(spec.selector);
    } else if (spec.ph) {
      const candidates = nPhone.querySelectorAll ? [...nPhone.querySelectorAll(`[data-ph="${spec.ph}"]`)] : [];
      target = candidates.find(el => (
        (spec.id === null || el.dataset?.id === spec.id) &&
        (spec.tab === null || el.dataset?.tab === spec.tab) &&
        (spec.floor === null || el.dataset?.floor === spec.floor) &&
        (spec.mode === null || el.dataset?.mode === spec.mode) &&
        (spec.openAttr === null || el.dataset?.open === spec.openAttr)
      )) ?? candidates[0] ?? null;
    }
    if (!target?.focus) return;
    target.focus({ preventScroll: true });
    if (spec.selStart !== null && typeof target.setSelectionRange === 'function') {
      try {
        target.setSelectionRange(spec.selStart, spec.selEnd ?? spec.selStart, spec.selDir);
      } catch { /* ignore non-text inputs */ }
    }
  }

  function renderPhone() {
    renderDock();
    if (!open) return;
    if (isComposing) {
      deferredRender = true;
      return;
    }
    const cur = currentSession();
    const floor = cur?.floor ?? W.sessionFloor ?? 2;
    const accent = safeHex(cur?.accent || W.sessionAccent);
    const focusSpec = captureFocus();
    const bodyScroll = nPhone.querySelector?.('.ph-body')?.scrollTop ?? 0;
    const feedScroll = nPhone.querySelector?.('.ph-feed')?.scrollTop ?? 0;
    const projScroll = nPhone.querySelector?.('.ph-proj-list')?.scrollTop ?? 0;

    // Read all live input/select drafts BEFORE rendering tab HTML so values are never lost
    const cwdInput = nPhone.querySelector?.('.ph-cwd');
    const promptInput = nPhone.querySelector?.('.ph-prompt');
    const renInput = nPhone.querySelector?.('.ph-ren-in');
    const pNameEl = nPhone.querySelector?.('.ph-proj-name');
    const bTitleEl = nPhone.querySelector?.('.ph-board-title');
    const bBodyEl = nPhone.querySelector?.('.ph-board-in');
    const bReplyEl = nPhone.querySelector?.('.ph-reply-in');
    const bTypeEl = nPhone.querySelector?.('[data-ph="board-type"]');
    const bTargetEl = nPhone.querySelector?.('[data-ph="board-target"]');
    const composeEl = tab === 'inbox' ? nPhone.querySelector?.('.ph-compose .ph-in') : null;
    if (cwdInput) creatorCwd = cwdInput.value;
    if (promptInput) creatorPrompt = promptInput.value;
    if (renInput) renameDraft = renInput.value;
    if (pNameEl) projectDraftName = pNameEl.value;
    if (bTitleEl) boardDraftTitle = bTitleEl.value;
    if (bBodyEl) boardDraftBody = bBodyEl.value;
    if (bReplyEl) boardDraftReply = bReplyEl.value;
    if (bTypeEl) boardType = bTypeEl.value;
    if (bTargetEl) boardTargetFloor = bTargetEl.value;
    if (composeEl) composeDraft = composeEl.value;
    if (composeDraft && replyTargetId === null) {
      replyTargetId = nPhone.querySelector?.('.ph-compose')?.dataset?.id ?? null;
    }

    const body = tab === 'inbox' ? renderInbox() : tab === 'board' ? renderBoard() : tab === 'providers' ? renderProviders() : renderFloors();
    const boardOpenCount = boardSnapshot().openCount;

    const tabs = [
      { id: 'floors', icon: 'plan', label: `${t('Etagen', 'Floors', '楼层')} (${sessions.length})` },
      { id: 'inbox', icon: 'bell', label: t('Meldungen', 'Inbox', '消息'), count: unread },
      { id: 'board', icon: 'sheet', label: t('Board', 'Board', '公告板'), count: boardOpenCount },
      { id: 'providers', icon: 'globe', label: t('Anbieter', 'Providers', '接入') },
    ];

    nPhone.innerHTML = `
      <div class="ph-shell" style="--prov:${accent}">
        <div class="ph-statusbar">
          <span>${hm()}</span>
          <span class="ph-camera" aria-hidden="true"></span>
          <span class="ph-status-icons" aria-hidden="true"><i class="ph-signal"></i><i class="ph-battery"></i></span>
        </div>
        <header class="ph-header">
          <div class="ph-heading">
            <h2>Agent Office</h2>
            <p>${floor}. OG · ${esc(cur?.providerLabel || W.sessionProviderLabel || 'The Agent Office')}</p>
          </div>
          <button type="button" class="ph-x" data-ph="close" aria-label="${t('Schließen', 'Close', '关闭')}">${ico('cross')}</button>
        </header>
        <div class="ph-body">${body}</div>
        <footer class="ph-footer">
          <nav class="ph-tabs" aria-label="${t('Smartphone-Navigation', 'Phone navigation', '手机导航')}">
            ${tabs.map(({ id, icon, label, count }) => `
              <button type="button" class="ph-tab${tab === id ? ' on' : ''}" data-ph="tab" data-tab="${id}" aria-pressed="${tab === id}">
                <span class="ph-tab-icon">${ico(icon)}${count > 0 ? `<em>${count}</em>` : ''}</span>
                <span>${label}</span>
              </button>`).join('')}
          </nav>
          <div class="ph-home-indicator" aria-hidden="true"></div>
        </footer>
      </div>`;

    const ni = tab === 'inbox' ? nPhone.querySelector?.('.ph-compose .ph-in') : null;
    if (ni && composeDraft) ni.value = composeDraft;
    const bodyEl = nPhone.querySelector?.('.ph-body');
    if (bodyEl && bodyScroll) bodyEl.scrollTop = bodyScroll;
    const feedEl = nPhone.querySelector?.('.ph-feed');
    if (feedEl && feedScroll) feedEl.scrollTop = feedScroll;
    const projListEl = nPhone.querySelector?.('.ph-proj-list');
    if (projListEl && projScroll) projListEl.scrollTop = projScroll;
    restoreFocus(focusSpec);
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
    if (!open) {
      isComposing = false;
      deferredRender = false;
    }
    if (nextTab) tab = nextTab;
    if (opts.creator !== undefined) creatorOpen = !!opts.creator;
    if (open) {
      latestAlert = null;
      if (tab === 'inbox') {
        unread = 0;
        for (const m of inbox) m.read = true;
      }
      if (tab === 'board') loadBoard(true);
      if ((tab === 'providers' || (tab === 'floors' && creatorOpen)) && !providers) loadProviders();
    }
    nPhone.classList.toggle('off', !open);
    renderPhone();
  }

  nPhone.addEventListener?.('compositionstart', () => { isComposing = true; });
  nPhone.addEventListener?.('compositionend', () => {
    isComposing = false;
    if (deferredRender) {
      deferredRender = false;
      renderPhone();
    }
  });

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
      if (tab === 'board') loadBoard(true);
      if (tab === 'providers') loadProviders();
      return renderPhone();
    }
    if (act === 'board-filter') {
      boardOpenOnly = b.dataset.open !== '0';
      return renderPhone();
    }
    if (act === 'project-toggle') {
      projectEditorOpen = !projectEditorOpen;
      if (projectEditorOpen) {
        const snap = boardSnapshot();
        const allRepos = knownReposWithFloors(snap);
        projectDraftName = snap.projectName || (allRepos.slice(0, 2).map(r => r.name).join(' + ') || t('Mein Projekt', 'Shared Project', '联合项目'));
        projectDraftRepos = new Set(snap.projectRepos?.length ? snap.projectRepos : allRepos.map(r => r.repo));
      }
      renderPhone();
      nPhone.querySelector?.('.ph-proj-name')?.focus();
      return;
    }
    if (act === 'project-unlink') {
      if (projectBusy) return;
      const id = b.dataset.id || '';
      projectEditorOpen = false;
      if (!W.watch) {
        demoProjects = demoProjects.filter(p => p.id !== id);
        bus.emit('board:sync', boardSnapshot());
        return renderPhone();
      }
      projectBusy = true;
      renderPhone();
      try {
        await fetch('/projects/unlink', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id }),
        }).catch(() => {});
        await loadProjects();
        await loadBoard(true);
      } finally {
        projectBusy = false;
        if (open && tab === 'board') renderPhone();
      }
      return;
    }
    if (act === 'board-reply-toggle') {
      const pid = b.dataset.id || '';
      boardReplyId = boardReplyId === pid ? null : pid;
      boardDraftReply = '';
      renderPhone();
      nPhone.querySelector?.('.ph-reply-in')?.focus();
      return;
    }
    if (act === 'board-status') {
      if (boardBusy) return;
      const id = b.dataset.id || '';
      const status = b.dataset.status === 'open' ? 'open' : 'resolved';
      if (!W.watch) {
        const db = ensureDemoBoard();
        const post = db.posts.find(p => p.id === id);
        if (post) post.status = status;
        const snap = boardSnapshot();
        bus.emit('board:sync', snap);
        return renderPhone();
      }
      boardBusy = true;
      renderPhone();
      try {
        await fetch('/board', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ repo: activeRepoPath(), id, status }),
        }).catch(() => {});
        await loadBoard(true);
      } finally {
        boardBusy = false;
        if (open && tab === 'board') renderPhone();
      }
      return;
    }
    if (act === 'board-forward') {
      const id = b.dataset.id || '';
      const post = boardSnapshot().posts.find(p => p.id === id);
      if (!post) return;
      const targetFloor = Number(b.dataset.floor) || post.targetFloor || currentSession()?.floor || 2;
      const target = sessions.find(s => s.floor === targetFloor) ?? currentSession();
      const authorFl = post.author?.floor ?? 2;
      const msg = `[Board #${post.id} · ${authorFl}. OG${post.title ? ` — ${post.title}` : ''}]: ${post.body}`;
      if (W.watch && target?.canReply !== false && target?.id) {
        bus.emit('phone:send', { session: target.id, text: msg });
        toast?.({ title: `${targetFloor}. OG ${t('benachrichtigt', 'notified', '已通知')}`, text: post.title || post.body, safe: true, level: 'done' });
      } else {
        setOpen(false);
        bus.emit('board:to-terminal', { floor: targetFloor, ...(target?.id && { sessionId: target.id }), text: msg });
      }
      return;
    }
    if (act === 'go') {
      const id = b.dataset.id;
      setOpen(false);
      bus.emit('goto', id);
      return;
    }
    if (act === 'open-conf') {
      setOpen(false);
      W.mods.ui?.conference?.(true);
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
      bus.emit('term:open', { floor, ...(W.watch && { sessionId: b.dataset.id }) });
      return;
    }
    if (act === 'rename-floor') {
      const fl = Number(b.dataset.floor || 2);
      editingFloor = editingFloor === fl ? null : fl;
      renameDraft = editingFloor ? (W.floorName?.(fl) ?? '') : '';
      renderPhone();
      nPhone.querySelector('.ph-ren-in')?.focus();
      return;
    }
    if (act === 'rename-cancel') {
      editingFloor = null;
      return renderPhone();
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
    if (act === 'pick-ag-mode') {
      creatorAgMode = b.dataset.mode === 'app' ? 'app' : 'cli';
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
    const bt = e.target.closest('[data-ph="board-type"]');
    if (bt) boardType = bt.value;
    const btg = e.target.closest('[data-ph="board-target"]');
    if (btg) boardTargetFloor = btg.value;
    const chk = e.target.closest('.ph-proj-chk');
    if (chk) {
      if (chk.checked) projectDraftRepos.add(chk.value);
      else projectDraftRepos.delete(chk.value);
    }
  };

  nPhone.onsubmit = async e => {
    const renameForm = e.target.closest('[data-ph="rename-form"]');
    if (renameForm) {
      e.preventDefault();
      const fl = Number(renameForm.dataset.floor || 2);
      const val = renameForm.querySelector('.ph-ren-in')?.value ?? '';
      W.setFloorName?.(fl, val);
      editingFloor = null;
      renderPhone();
      return;
    }
    const projForm = e.target.closest('[data-ph="project-form"]');
    if (projForm) {
      e.preventDefault();
      if (projectBusy) return;
      const name = projForm.querySelector('.ph-proj-name')?.value?.trim() ?? '';
      const repos = [...projForm.querySelectorAll('.ph-proj-chk')].filter(c => c.checked).map(c => c.value);
      if (repos.length === 0) return;
      const snap = boardSnapshot();
      projectEditorOpen = false;
      if (!W.watch) {
        const cleanName = name || repos.map(r => r.split(/[\\/]/).filter(Boolean).pop()).join(' + ');
        demoProjects = [{ id: snap.projectId || `prj_demo_${Date.now().toString(36)}`, name: cleanName, repos }];
        bus.emit('board:sync', boardSnapshot());
        return renderPhone();
      }
      projectBusy = true;
      renderPhone();
      try {
        const res = await fetch('/projects', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: snap.projectId || '', name, repos }),
        }).catch(() => null);
        if (res?.ok) {
          const data = await res.json().catch(() => null);
          if (Array.isArray(data?.projects)) projects = data.projects;
          if (data?.board) boardData = data.board;
          bus.emit('board:sync', boardSnapshot());
          toast?.({ title: t('Projekt gespeichert', 'Project saved', '项目已保存'), text: `${data?.project?.name || name} (${repos.length} ${t('Repos', 'repos', '个仓库')})`, safe: true, level: 'done' });
        }
      } finally {
        projectBusy = false;
        renderPhone();
      }
      return;
    }
    const boardReplyForm = e.target.closest('[data-ph="board-reply-form"]');
    if (boardReplyForm) {
      e.preventDefault();
      if (boardBusy) return;
      const parentId = boardReplyForm.dataset.id || '';
      const replyText = boardReplyForm.querySelector('.ph-reply-in')?.value?.trim() ?? '';
      if (!parentId || !replyText) return;
      boardDraftReply = '';
      boardReplyId = null;
      const cur = currentSession();
      const floor = cur?.floor ?? W.sessionFloor ?? 2;
      if (!W.watch) {
        const db = ensureDemoBoard();
        db.posts.push({
          id: `bp_demo_${Date.now().toString(36)}`,
          parentId,
          ts: Date.now(),
          repo: db.repo,
          repoName: db.repoName,
          type: 'info',
          title: '',
          body: replyText,
          targetFloor: null,
          status: 'open',
          author: {
            floor,
            officeName: W.floorName?.(floor) || '',
            agentName: W.agentName?.(floor) || cur?.providerLabel || 'Agent',
            provider: cur?.provider || 'antigravity',
            providerShort: cur?.providerShort || 'AG',
            accent: safeHex(cur?.accent),
          },
        });
        bus.emit('board:sync', boardSnapshot());
        return renderPhone();
      }
      boardBusy = true;
      renderPhone();
      try {
        await fetch('/board', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            repo: activeRepoPath(),
            parentId,
            body: replyText,
            floor,
            officeName: W.floorName?.(floor) || '',
            agentName: W.agentName?.(floor) || '',
            provider: cur?.provider || '',
            providerLabel: cur?.providerLabel || '',
            providerShort: cur?.providerShort || '',
            accent: cur?.accent || '',
            sessionId: cur?.id || '',
          }),
        }).catch(() => {});
        await loadBoard(true);
      } finally {
        boardBusy = false;
        if (open && tab === 'board') renderPhone();
      }
      return;
    }
    const boardForm = e.target.closest('[data-ph="board-form"]');
    if (boardForm) {
      e.preventDefault();
      if (boardBusy) return;
      const title = boardForm.querySelector('.ph-board-title')?.value?.trim() ?? '';
      const text = boardForm.querySelector('.ph-board-in')?.value?.trim() ?? '';
      const type = boardForm.querySelector('[data-ph="board-type"]')?.value || boardType || 'info';
      const tgtRaw = boardForm.querySelector('[data-ph="board-target"]')?.value ?? boardTargetFloor;
      const targetFloor = tgtRaw ? Number(tgtRaw) : null;
      if (!text && !title) return;
      boardDraftTitle = '';
      boardDraftBody = '';
      const cur = currentSession();
      const floor = cur?.floor ?? W.sessionFloor ?? 2;
      if (!W.watch) {
        const db = ensureDemoBoard();
        db.posts.push({
          id: `bp_demo_${Date.now().toString(36)}`,
          parentId: null,
          ts: Date.now(),
          repo: db.repo,
          repoName: db.repoName,
          type,
          title,
          body: text || title,
          targetFloor,
          status: 'open',
          author: {
            floor,
            officeName: W.floorName?.(floor) || '',
            agentName: W.agentName?.(floor) || cur?.providerLabel || 'Agent',
            provider: cur?.provider || 'antigravity',
            providerShort: cur?.providerShort || 'AG',
            accent: safeHex(cur?.accent),
          },
        });
        bus.emit('board:sync', boardSnapshot());
        return renderPhone();
      }
      boardBusy = true;
      renderPhone();
      try {
        await fetch('/board', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            repo: activeRepoPath(),
            type,
            title,
            body: text || title,
            targetFloor,
            floor,
            officeName: W.floorName?.(floor) || '',
            agentName: W.agentName?.(floor) || '',
            provider: cur?.provider || '',
            providerLabel: cur?.providerLabel || '',
            providerShort: cur?.providerShort || '',
            accent: cur?.accent || '',
            sessionId: cur?.id || '',
          }),
        }).catch(() => {});
        await loadBoard(true);
      } finally {
        boardBusy = false;
        if (open && tab === 'board') renderPhone();
      }
      return;
    }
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
          body: JSON.stringify({
            provider: creatorProvider,
            cwd,
            prompt,
            ...(creatorProvider === 'antigravity' && {
              target: creatorAgMode === 'app' ? 'external' : 'sidebar',
              mode: creatorAgMode,
            }),
          }),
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
    const session = form.querySelector('[data-ph="pick-target"]')?.value ?? form.dataset.id;
    const target = sessions.find(s => s.id === session && s.canReply !== false);
    if (!text || !target) return;
    input.value = '';
    composeDraft = '';
    if (W.watch) {
      bus.emit('phone:send', { session, text });
    } else {
      toast?.({ title: t('Nachricht gesendet (Demo)', 'Message sent (demo)', '演示消息已发送'), text, safe: true, level: 'done' });
    }
    inbox.unshift({
      id: session,
      floor: target.floor ?? 2,
      providerShort: target.providerShort || 'AI',
      accent: '#3FCF9F',
      title: t('Du → Büro', 'You → Office', '你 → 办公室'),
      state: 'busy',
      text,
      canReply: true,
      at: Date.now(),
      read: true,
    });
    if (inbox.length > 30) inbox.length = 30;
    renderPhone();
  };

  bus.on('phone:sync', data => {
    sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    hereId = data?.hereId ?? sessions.find(s => s.here)?.id ?? hereId;
    const nextRepo = activeRepoPath();
    if (W.watch && nextRepo && nextRepo !== boardRepo) loadBoard(true);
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

  bus.on('auth:ready', () => { if (W.watch) { loadProjects(); loadBoard(true); } });
  bus.on('board:update', () => { if (W.watch) { loadProjects(); loadBoard(true); } });
  bus.on('floor:change', () => {
    const nextRepo = activeRepoPath();
    if (W.watch && nextRepo && nextRepo !== boardRepo) loadBoard(true);
    renderPhone();
  });
  bus.on('floor:name', () => renderPhone());

  if (!W.watch) bus.emit('board:sync', boardSnapshot());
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
