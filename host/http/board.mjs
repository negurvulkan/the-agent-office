import { readJson, sendJson, SESSION_ID_RE } from './helpers.mjs';

export async function handleBoardRoute({
  req,
  res,
  url,
  pathname,
  rawSessionId,
  sessionId,
  hintProvider,
  watcher,
  boardStore,
  broadcast,
}) {
  const isBoardPath =
    pathname === '/board' ||
    pathname === '/board/digest' ||
    pathname === '/board/status' ||
    pathname === '/projects' ||
    pathname === '/projects/unlink';
  if (!isBoardPath) return false;

  if (rawSessionId && !SESSION_ID_RE.test(rawSessionId)) {
    sendJson(res, 400, { ok: false, error: 'invalid_session_id' });
    return true;
  }

  const resolveSessionForBoard = (sid, floorHint) => {
    if (sid) return watcher.getSessionMeta(sid, hintProvider);
    const f = Number(floorHint);
    if (Number.isFinite(f) && f >= 1) {
      return watcher.getSessionShelf().find((item) => item.floor === Math.round(f)) || null;
    }
    return null;
  };

  const handleStatusUpdate = async () => {
    const parsed = await readJson(req, res, 16 * 1024);
    if (!parsed) return true;
    const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    const sid = payload.sessionId || sessionId || '';
    if (sid && !SESSION_ID_RE.test(String(sid))) {
      sendJson(res, 400, { ok: false, error: 'invalid_session_id' });
      return true;
    }
    const meta = resolveSessionForBoard(sid, payload.floor);
    const repo = payload.repo || payload.cwd || meta?.root || '';
    const updated = boardStore.updateStatus({ repo, id: payload.id, status: payload.status });
    if (updated.error) {
      sendJson(res, updated.error === 'not_found' ? 404 : 400, { ok: false, ...updated });
      return true;
    }
    broadcast(`\t${JSON.stringify({ board: { repo: updated.repo, repoName: updated.repoName, openCount: updated.openCount, id: updated.post.id, status: updated.post.status } })}\n`);
    sendJson(res, 200, { ok: true, ...updated });
    return true;
  };

  if (pathname === '/board') {
    if (req.method === 'GET') {
      const floorParam = url.searchParams.get('floor');
      const meta = resolveSessionForBoard(sessionId, floorParam);
      const repoParam = url.searchParams.get('repo') ?? meta?.root ?? '';
      const since = Number(url.searchParams.get('since') || 0);
      const openOnly = url.searchParams.get('openOnly') === '1' || url.searchParams.get('openOnly') === 'true';
      const limit = Number(url.searchParams.get('limit') || 100);
      sendJson(res, 200, boardStore.list({ repo: repoParam, since, openOnly, limit }));
      return true;
    }

    if (req.method === 'POST') {
      const parsed = await readJson(req, res, 64 * 1024);
      if (!parsed) return true;
      const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
      const rawSid = String(payload.sessionId || payload.author?.sessionId || '').trim();
      if (rawSid && !SESSION_ID_RE.test(rawSid)) {
        sendJson(res, 400, { ok: false, error: 'invalid_session_id' });
        return true;
      }
      const sid = rawSid || sessionId || '';
      const meta = resolveSessionForBoard(sid, payload.floor ?? payload.author?.floor);
      const repo = payload.repo || payload.cwd || meta?.root || '';
      const author = {
        floor: payload.author?.floor ?? payload.floor ?? meta?.floor ?? null,
        officeName: payload.author?.officeName ?? payload.officeName ?? '',
        agentName: payload.author?.agentName ?? payload.agentName ?? '',
        provider: payload.author?.provider ?? payload.provider ?? meta?.provider ?? '',
        providerLabel: payload.author?.providerLabel ?? payload.providerLabel ?? meta?.providerLabel ?? '',
        providerShort: payload.author?.providerShort ?? payload.providerShort ?? meta?.providerShort ?? '',
        accent: payload.author?.accent ?? payload.accent ?? meta?.accent ?? '',
        sessionId: sid,
      };
      const created = boardStore.createPost({ ...payload, repo, author });
      if (created.error) {
        sendJson(res, 400, { ok: false, ...created });
        return true;
      }
      broadcast(`\t${JSON.stringify({ board: { repo: created.repo, repoName: created.repoName, openCount: created.openCount, post: created.post } })}\n`);
      sendJson(res, 200, { ok: true, ...created });
      return true;
    }

    if (req.method === 'PATCH') {
      return handleStatusUpdate();
    }
  }

  if (pathname === '/board/digest' && req.method === 'GET') {
    const meta = sessionId ? watcher.getSessionMeta(sessionId, hintProvider) : null;
    const repoParam = url.searchParams.get('repo') || meta?.root || '';
    const markSeen = url.searchParams.get('mark') === '1' || url.searchParams.get('mark') === 'true';
    const maxPosts = Number(url.searchParams.get('limit') || 5);
    const digest = boardStore.getUnreadDigest({ repo: repoParam, sessionId, markSeen, maxPosts });
    sendJson(res, 200, digest);
    return true;
  }

  if (pathname === '/board/status' && req.method === 'POST') {
    return handleStatusUpdate();
  }

  if (pathname === '/projects') {
    if (req.method === 'GET') {
      sendJson(res, 200, boardStore.listProjects());
      return true;
    }
    if (req.method === 'POST') {
      const parsed = await readJson(req, res, 32 * 1024);
      if (!parsed) return true;
      const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
      const saved = boardStore.saveProject(payload);
      if (saved.error) {
        sendJson(res, 400, { ok: false, ...saved });
        return true;
      }
      broadcast(`\t${JSON.stringify({ board: { projectId: saved.project.id, projectName: saved.project.name, repos: saved.project.repos, openCount: saved.board.openCount } })}\n`);
      sendJson(res, 200, { ok: true, ...saved });
      return true;
    }
    if (req.method === 'DELETE') {
      const id = url.searchParams.get('id') ?? '';
      const del = boardStore.deleteProject(id);
      if (del.error) {
        sendJson(res, del.error === 'not_found' ? 404 : 400, { ok: false, ...del });
        return true;
      }
      broadcast(`\t${JSON.stringify({ board: { projectDeleted: id } })}\n`);
      sendJson(res, 200, { ok: true, ...del });
      return true;
    }
  }

  if (pathname === '/projects/unlink' && req.method === 'POST') {
    const parsed = await readJson(req, res, 16 * 1024);
    if (!parsed) return true;
    const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    const out = payload.id
      ? boardStore.deleteProject(payload.id)
      : boardStore.unlinkRepo(payload.repo || '');
    if (out.error) {
      sendJson(res, 400, { ok: false, ...out });
      return true;
    }
    broadcast(`\t${JSON.stringify({ board: { unlinked: true, id: payload.id || null, repo: out.unlinkedRepo || null } })}\n`);
    sendJson(res, 200, { ok: true, ...out });
    return true;
  }

  return false;
}
