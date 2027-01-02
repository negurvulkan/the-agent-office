/**
 * Shared repository bulletin board / forum store for The Agent Office.
 * Groups offices by normalized repository root (including git worktrees),
 * persists threads cleanly under `~/.agent-office-world/boards/`, and tracks
 * per-session read cursors so hooks can inject unread cross-office updates.
 */

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { cover, cut } from '../anti-office-plugin/lib/redact.mjs';

const VALID_TYPES = new Set(['info', 'decision', 'handoff', 'warning']);
const VALID_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const MAX_POSTS_PER_REPO = 200;

export class BoardStore {
  constructor({ homeDir }) {
    this.homeDir = homeDir;
    this.boardsDir = join(homeDir, 'boards');
    this.cursorsFile = join(this.boardsDir, '_cursors.json');
    this.projectsFile = join(this.boardsDir, '_projects.json');
    this.repoCache = new Map();
    mkdirSync(this.boardsDir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(this.boardsDir, 0o700);
    } catch {
      // Ignore chmod failure on unsupported filesystems
    }
    this.cursors = {};
    this.cursorsMtimeMs = -1;
    this.projectsData = { projects: [] };
    this.projectsMtimeMs = -1;
    this.syncCursors();
    this.syncProjects();
  }

  syncCursors() {
    const st = statSync(this.cursorsFile, { throwIfNoEntry: false });
    const mtime = st ? st.mtimeMs : 0;
    if (mtime === this.cursorsMtimeMs) return this.cursors;
    this.cursorsMtimeMs = mtime;
    this.cursors = mtime > 0 ? this.readJson(this.cursorsFile, {}) : {};
    return this.cursors;
  }

  syncProjects() {
    const st = statSync(this.projectsFile, { throwIfNoEntry: false });
    const mtime = st ? st.mtimeMs : 0;
    if (mtime === this.projectsMtimeMs) return this.projectsData;
    this.projectsMtimeMs = mtime;
    const raw = mtime > 0 ? this.readJson(this.projectsFile, { projects: [] }) : { projects: [] };
    this.projectsData = { projects: Array.isArray(raw?.projects) ? raw.projects : [] };
    return this.projectsData;
  }

  readJson(file, fallback) {
    try {
      if (!existsSync(file)) return fallback;
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  writeJsonAtomic(file, data) {
    mkdirSync(this.boardsDir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`;
    try {
      writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
      try {
        chmodSync(tmp, 0o600);
      } catch {
        // Ignore chmod failure on unsupported filesystems
      }
      renameSync(tmp, file);
    } catch (err) {
      try {
        rmSync(tmp, { force: true });
      } catch {
        // Ignore temp cleanup failure
      }
      throw err;
    }
  }

  resolveRepoKey(rawPath = '') {
    const clean = String(rawPath ?? '').trim();
    if (!clean) return 'global';
    const abs = resolve(clean);
    if (this.repoCache.has(abs)) return this.repoCache.get(abs);

    let result = abs;
    let cur = abs;
    try {
      if (existsSync(cur) && statSync(cur).isFile()) cur = dirname(cur);
      for (let depth = 0; depth < 12; depth++) {
        const gitPath = join(cur, '.git');
        if (existsSync(gitPath)) {
          const st = statSync(gitPath);
          if (st.isDirectory()) {
            result = cur;
            break;
          }
          if (st.isFile()) {
            const rawGit = readFileSync(gitPath, 'utf8');
            const m = /gitdir:\s*(.+)/i.exec(rawGit);
            if (m) {
              const gitDir = resolve(cur, m[1].trim());
              const wtMatch = /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/i.exec(gitDir);
              result = wtMatch ? wtMatch[1] : cur;
              break;
            }
          }
        }
        const parent = dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
    } catch {
      // Fall back to resolved path when filesystem probe fails
    }

    this.repoCache.set(abs, result);
    return result;
  }

  repoHash(repoKey) {
    return createHash('sha1').update(repoKey).digest('hex').slice(0, 16);
  }

  findProjectForRepo(repoKey) {
    if (!repoKey || repoKey === 'global') return null;
    this.syncProjects();
    return this.projectsData.projects.find((p) => Array.isArray(p.repos) && p.repos.includes(repoKey)) || null;
  }

  resolveBoardTarget(rawRepo = '') {
    const repoKey = this.resolveRepoKey(rawRepo);
    const repoName = repoKey === 'global' ? 'Global' : basename(repoKey) || repoKey;
    const project = this.findProjectForRepo(repoKey);
    const boardKey = project ? `project:${project.id}` : repoKey;
    return { repoKey, repoName, boardKey, project };
  }

  boardFile(boardKey) {
    return join(this.boardsDir, `${this.repoHash(boardKey)}.json`);
  }

  loadBoardByKey(boardKey, fallbackName = '') {
    const file = this.boardFile(boardKey);
    const raw = this.readJson(file, null);
    if (raw && Array.isArray(raw.posts)) {
      return {
        boardKey,
        repo: raw.repo || boardKey,
        repoName: raw.repoName || fallbackName || boardKey,
        updatedAt: Number(raw.updatedAt) || 0,
        posts: raw.posts,
      };
    }
    return {
      boardKey,
      repo: boardKey,
      repoName: fallbackName || boardKey,
      updatedAt: 0,
      posts: [],
    };
  }

  loadBoard(rawRepo) {
    const { repoKey, repoName, boardKey, project } = this.resolveBoardTarget(rawRepo);
    const loaded = this.loadBoardByKey(boardKey, project ? project.name : repoName);
    return {
      ...loaded,
      repo: repoKey,
      repoName: project ? project.name : repoName,
      sourceRepoName: repoName,
      projectId: project?.id ?? null,
      projectName: project?.name ?? '',
      projectRepos: project ? [...project.repos] : (repoKey === 'global' ? [] : [repoKey]),
    };
  }

  saveBoard(board) {
    if (board.posts.length > MAX_POSTS_PER_REPO) {
      board.posts = board.posts.slice(-MAX_POSTS_PER_REPO);
    }
    board.updatedAt = Date.now();
    this.writeJsonAtomic(this.boardFile(board.boardKey || board.repo), {
      boardKey: board.boardKey || board.repo,
      repo: board.repo,
      repoName: board.repoName,
      updatedAt: board.updatedAt,
      posts: board.posts,
    });
  }

  listProjects() {
    this.syncProjects();
    return { projects: this.projectsData.projects.map((p) => ({ ...p, repos: [...(p.repos || [])] })) };
  }

  saveProject({ id = '', name = '', repos = [] } = {}) {
    this.syncProjects();
    const normRepos = [...new Set(
      (Array.isArray(repos) ? repos : [])
        .map((r) => this.resolveRepoKey(r))
        .filter((r) => r && r !== 'global'),
    )];
    if (normRepos.length === 0) return { error: 'empty_repos' };

    const cleanName = cover(cut(String(name ?? '').trim(), 60))
      || normRepos.map((r) => basename(r) || r).slice(0, 3).join(' + ');

    let proj = id ? this.projectsData.projects.find((p) => p.id === id) : null;
    if (!proj) {
      proj = {
        id: `prj_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
        name: cleanName,
        repos: normRepos,
        updatedAt: Date.now(),
      };
      this.projectsData.projects.push(proj);
    } else {
      proj.name = cleanName;
      proj.repos = normRepos;
      proj.updatedAt = Date.now();
    }

    // Detach moved repos from any other project & prune empty projects
    const movedSet = new Set(normRepos);
    for (const other of this.projectsData.projects) {
      if (other.id === proj.id) continue;
      other.repos = (other.repos || []).filter((r) => !movedSet.has(r));
    }
    this.projectsData.projects = this.projectsData.projects.filter((p) => Array.isArray(p.repos) && p.repos.length > 0);
    this.writeJsonAtomic(this.projectsFile, this.projectsData);
    this.projectsMtimeMs = statSync(this.projectsFile, { throwIfNoEntry: false })?.mtimeMs ?? 0;

    // Non-destructively merge existing posts from each member repo into the project board
    const boardKey = `project:${proj.id}`;
    const projBoard = this.loadBoardByKey(boardKey, proj.name);
    projBoard.repo = normRepos[0];
    projBoard.repoName = proj.name;
    const seenIds = new Set(projBoard.posts.map((p) => p.id));
    for (const rk of normRepos) {
      const individual = this.loadBoardByKey(rk, basename(rk) || rk);
      for (const p of individual.posts) {
        if (seenIds.has(p.id)) continue;
        seenIds.add(p.id);
        projBoard.posts.push({
          ...p,
          sourceRepo: p.sourceRepo || rk,
          sourceRepoName: p.sourceRepoName || basename(rk) || rk,
        });
      }
    }
    projBoard.posts.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    this.saveBoard(projBoard);

    return {
      project: { ...proj, repos: [...proj.repos] },
      projects: this.listProjects().projects,
      board: this.list({ repo: normRepos[0] }),
    };
  }

  deleteProject(id) {
    this.syncProjects();
    const cleanId = String(id ?? '').trim();
    if (!cleanId) return { error: 'missing_id' };
    const before = this.projectsData.projects.length;
    this.projectsData.projects = this.projectsData.projects.filter((p) => p.id !== cleanId);
    if (this.projectsData.projects.length === before) return { error: 'not_found' };
    this.writeJsonAtomic(this.projectsFile, this.projectsData);
    this.projectsMtimeMs = statSync(this.projectsFile, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    return { projects: this.listProjects().projects };
  }

  unlinkRepo(rawRepo) {
    this.syncProjects();
    const rk = this.resolveRepoKey(rawRepo);
    const proj = this.findProjectForRepo(rk);
    if (!proj) return { error: 'not_in_project', projects: this.listProjects().projects };
    proj.repos = proj.repos.filter((r) => r !== rk);
    proj.updatedAt = Date.now();
    this.projectsData.projects = this.projectsData.projects.filter((p) => p.repos.length > 0);
    this.writeJsonAtomic(this.projectsFile, this.projectsData);
    this.projectsMtimeMs = statSync(this.projectsFile, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    return { unlinkedRepo: rk, projects: this.listProjects().projects };
  }

  openCount(board) {
    return board.posts.filter((p) => !p.parentId && p.status !== 'resolved').length;
  }

  list({ repo = '', since = 0, openOnly = false, limit = 100 } = {}) {
    const board = this.loadBoard(repo);
    const minTs = Number(since) || 0;
    const cap = Math.max(1, Math.min(200, Number(limit) || 100));
    let posts = board.posts;
    if (minTs > 0) posts = posts.filter((p) => (p.ts || 0) > minTs);
    if (openOnly) {
      const resolvedIds = new Set(board.posts.filter((p) => !p.parentId && p.status === 'resolved').map((p) => p.id));
      posts = posts.filter((p) => (p.parentId ? !resolvedIds.has(p.parentId) : !resolvedIds.has(p.id)));
    }
    if (posts.length > cap) posts = posts.slice(-cap);
    return {
      repo: board.repo,
      repoName: board.sourceRepoName || board.repoName,
      boardKey: board.boardKey,
      projectId: board.projectId,
      projectName: board.projectName,
      projectRepos: board.projectRepos,
      updatedAt: board.updatedAt,
      openCount: this.openCount(board),
      posts,
    };
  }

  createPost(input = {}) {
    const body = cover(cut(String(input.body ?? '').trim(), 2000));
    const title = cover(cut(String(input.title ?? '').trim(), 140));
    if (!body && !title) return { error: 'empty_post' };

    const board = this.loadBoard(input.repo || input.cwd || '');
    const parentId = input.parentId ? String(input.parentId).trim() : null;
    if (parentId && !board.posts.some((p) => p.id === parentId)) {
      return { error: 'parent_not_found' };
    }

    const type = VALID_TYPES.has(input.type) ? input.type : 'info';
    const rawTarget = Number(input.targetFloor ?? input.author?.targetFloor);
    const targetFloor = Number.isFinite(rawTarget) && rawTarget >= 1 ? Math.round(rawTarget) : null;
    const files = Array.isArray(input.files)
      ? input.files.map((f) => cover(cut(String(f ?? '').trim(), 240))).filter(Boolean).slice(0, 12)
      : [];

    const a = input.author ?? {};
    const floorNum = Number(a.floor ?? input.floor);
    const rawAccent = String(a.accent ?? input.accent ?? '').trim();
    const safeAccent = VALID_HEX_COLOR_RE.test(rawAccent) ? rawAccent : '';
    const post = {
      id: `bp_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
      parentId,
      ts: Date.now(),
      repo: board.repo,
      repoName: board.repoName,
      sourceRepo: board.repo,
      sourceRepoName: board.sourceRepoName || board.repoName,
      ...(board.projectId && { projectId: board.projectId, projectName: board.projectName }),
      type,
      title,
      body: body || title,
      files,
      targetFloor,
      status: 'open',
      author: {
        floor: Number.isFinite(floorNum) && floorNum >= 1 ? Math.round(floorNum) : null,
        officeName: cover(cut(String(a.officeName ?? input.officeName ?? '').trim(), 60)),
        agentName: cover(cut(String(a.agentName ?? input.agentName ?? '').trim(), 60)),
        provider: cover(cut(String(a.provider ?? input.provider ?? '').trim(), 32)),
        providerLabel: cover(cut(String(a.providerLabel ?? input.providerLabel ?? '').trim(), 48)),
        providerShort: cover(cut(String(a.providerShort ?? input.providerShort ?? '').trim(), 16)),
        accent: safeAccent,
        sessionId: cover(cut(String(a.sessionId ?? input.sessionId ?? '').trim(), 96)),
      },
    };

    board.posts.push(post);
    if (input.resolveParent && parentId) {
      const parent = board.posts.find((p) => p.id === parentId);
      if (parent) parent.status = 'resolved';
    }
    this.saveBoard(board);
    return {
      post,
      openCount: this.openCount(board),
      repo: board.repo,
      repoName: board.sourceRepoName || board.repoName,
      boardKey: board.boardKey,
      projectId: board.projectId,
      projectName: board.projectName,
      projectRepos: board.projectRepos,
    };
  }

  updateStatus({ repo = '', id, status = 'resolved' } = {}) {
    const cleanId = String(id ?? '').trim();
    if (!cleanId) return { error: 'missing_id' };
    const nextStatus = status === 'open' ? 'open' : 'resolved';
    const board = this.loadBoard(repo);
    const target = board.posts.find((p) => p.id === cleanId);
    if (!target) return { error: 'not_found' };
    target.status = nextStatus;
    target.updatedAt = Date.now();
    this.saveBoard(board);
    return {
      post: target,
      openCount: this.openCount(board),
      repo: board.repo,
      repoName: board.sourceRepoName || board.repoName,
      boardKey: board.boardKey,
      projectId: board.projectId,
      projectName: board.projectName,
      projectRepos: board.projectRepos,
    };
  }

  cursorKey(boardKey, sessionId) {
    return `${this.repoHash(boardKey)}:${String(sessionId ?? '').replace(/[^A-Za-z0-9_-]/g, '')}`;
  }

  getUnreadDigest({ repo = '', sessionId = '', markSeen = false, maxPosts = 5 } = {}) {
    this.syncCursors();
    const board = this.loadBoard(repo);
    const safeSession = String(sessionId ?? '').trim();
    const cKey = safeSession ? this.cursorKey(board.boardKey || board.repo, safeSession) : '';
    const lastSeen = cKey ? Number(this.cursors[cKey]) || 0 : 0;
    const rawMax = maxPosts === undefined || maxPosts === null ? 5 : Number(maxPosts);
    const cap = Number.isFinite(rawMax) ? Math.max(1, Math.min(50, Math.round(rawMax))) : 5;

    let unread = board.posts.filter((p) => {
      if ((p.ts || 0) <= lastSeen) return false;
      if (safeSession && p.author?.sessionId && p.author.sessionId === safeSession) return false;
      if (!p.parentId && p.status === 'resolved') return false;
      return true;
    });

    const totalUnread = unread.length;
    if (unread.length > cap) unread = unread.slice(-cap);

    if (markSeen && cKey && board.posts.length > 0) {
      const latestTs = board.posts[board.posts.length - 1].ts || Date.now();
      if (latestTs > lastSeen) {
        this.cursors[cKey] = latestTs;
        this.writeJsonAtomic(this.cursorsFile, this.cursors);
        this.cursorsMtimeMs = statSync(this.cursorsFile, { throwIfNoEntry: false })?.mtimeMs ?? 0;
      }
    }

    return {
      repo: board.repo,
      repoName: board.projectName || board.sourceRepoName || board.repoName,
      boardKey: board.boardKey,
      projectId: board.projectId,
      projectName: board.projectName,
      projectRepos: board.projectRepos,
      openCount: this.openCount(board),
      count: totalUnread,
      posts: unread,
    };
  }
}

export function formatBoardDigest(digest, maxItems = 5) {
  if (!digest?.posts?.length) return '';
  const rawMax = maxItems === undefined || maxItems === null ? 5 : Number(maxItems);
  const cap = Number.isFinite(rawMax) ? Math.max(1, Math.min(50, Math.round(rawMax))) : 5;
  const slice = digest.posts.slice(-cap);
  const lines = slice.map((p) => {
    const a = p.author ?? {};
    const whoParts = [];
    if (a.floor) whoParts.push(`${a.floor}. OG`);
    if (p.sourceRepoName && digest.projectId) whoParts.push(p.sourceRepoName);
    if (a.officeName) whoParts.push(a.officeName);
    else if (a.agentName) whoParts.push(a.agentName);
    else if (a.providerLabel) whoParts.push(a.providerLabel);
    const who = whoParts.join(' · ') || 'Office';
    const target = p.targetFloor ? ` -> @${p.targetFloor}. OG` : '';
    const head = p.title && p.title !== p.body ? `${p.title}: ${p.body}` : p.body;
    const files = p.files?.length ? ` [${p.files.slice(0, 3).join(', ')}]` : '';
    return `- #${p.id} [${p.type}${target} | ${who}]: ${cut(head, 240)}${files}`;
  });
  const boardTitle = digest.projectName || digest.repoName;
  return [
    `[Shared Repo Bulletin Board (${boardTitle}) — ${digest.count} new update(s), ${digest.openCount} open]:`,
    ...lines,
    `(To read/reply/post cross-office updates in this repo/project, use the board MCP tools or \`node host/board-mcp.mjs post "..."\`.)`,
  ].join('\n');
}
