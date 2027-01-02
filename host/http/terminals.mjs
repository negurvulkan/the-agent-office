import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import {
  antigravityConversationStatus,
  buildCliCommand,
  buildResumeArgs,
  buildSidebarArgs,
  checkProviderBinary,
  launchSession,
  resolveCliBinary,
} from '../launcher.mjs';
import { getProvider, sessionUuid } from '../providers/registry.mjs';
import { readJson, sendJson } from './helpers.mjs';

const GONE_MS = 30_000;
const LETTER_MAX = 256 * 1024;

export async function handleTerminalRoute({
  req,
  res,
  url,
  pathname,
  watcher,
  terminalManager,
  getRoom,
  sendReplay,
  options,
}) {
  const checkFn = options.checkProviderBinary ?? checkProviderBinary;

  if (pathname === '/sessions') {
    sendJson(res, 200, watcher.getSessionShelf());
    return true;
  }

  if (pathname === '/sessions/new' && req.method === 'POST') {
    const parsed = await readJson(req, res, 32 * 1024);
    if (!parsed) return true;
    const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};

    const target = payload.target === 'external' || payload.mode === 'app' ? 'external' : 'sidebar';
    const prov = getProvider(payload.provider || 'antigravity');
    const targetDir = payload.cwd ? resolve(String(payload.cwd).trim()) : homedir();
    if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
      sendJson(res, 400, { ok: false, error: 'invalid_cwd', cwd: targetDir });
      return true;
    }

    let result;
    let sidebarCommand = '';
    let sidebarArgs;
    let expectedId;
    if (target === 'sidebar') {
      const { execBin, missingLabel } = resolveCliBinary(prov.id, checkFn);
      if (!execBin) {
        sendJson(res, 400, {
          ok: false,
          error: 'binary_missing',
          provider: prov.id,
          providerLabel: prov.name,
          binary: missingLabel,
        });
        return true;
      }
      sidebarCommand = buildCliCommand({
        providerId: prov.id,
        prompt: payload.prompt || '',
        binPath: execBin,
        cwd: targetDir,
      });
      let claudeUuid = '';
      if (prov.id === 'claude') {
        claudeUuid = randomUUID();
        expectedId = `cc_${claudeUuid}`;
      }
      sidebarArgs = buildSidebarArgs({
        providerId: prov.id,
        prompt: payload.prompt || '',
        binary: execBin,
        cwd: targetDir,
        expectedSessionId: claudeUuid,
      });
      result = {
        ok: true,
        provider: prov.id,
        providerLabel: prov.name,
        cwd: targetDir,
        command: sidebarCommand,
        clipboardCopied: false,
      };
    } else {
      const launchOpts = {
        provider: prov.id,
        cwd: targetDir,
        prompt: payload.prompt || '',
        mode: payload.mode || 'app',
      };
      if (options.launchRunner) launchOpts.runner = options.launchRunner;
      if (options.checkProviderBinary) launchOpts.checkFn = options.checkProviderBinary;

      result = launchSession(launchOpts);
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }
    }

    const pending = watcher.createPendingOffice({
      provider: result.provider,
      cwd: result.cwd,
      title: payload.title || '',
      prompt: payload.prompt || '',
      expectedId,
    });
    getRoom(pending.id, false);
    await sendReplay(pending.id);

    let terminal = null;
    if (target === 'sidebar' && sidebarArgs) {
      terminal = terminalManager.create({
        floor: pending.floor,
        provider: pending.provider,
        sessionId: pending.id,
        cwd: pending.root,
        title: pending.providerLabel,
        command: sidebarCommand,
        argv: sidebarArgs,
      });
    }

    sendJson(res, 200, {
      ok: true,
      id: pending.id,
      floor: pending.floor,
      provider: pending.provider,
      providerLabel: pending.providerLabel,
      providerShort: pending.providerShort,
      accent: pending.accent,
      title: pending.title,
      cwd: pending.root,
      command: result.command,
      target: terminal ? 'sidebar' : 'external',
      ...(terminal && { terminalId: terminal.id }),
      clipboardCopied: result.clipboardCopied,
    });
    return true;
  }

  if (pathname === '/term/list' && req.method === 'GET') {
    sendJson(res, 200, terminalManager.list());
    return true;
  }

  if (pathname === '/term/stream' && req.method === 'GET') {
    terminalManager.subscribe(req, res);
    return true;
  }

  if (pathname === '/term/resume' && req.method === 'POST') {
    const parsed = await readJson(req, res, 4096, { allowEmpty: false });
    if (!parsed) return true;
    const payload = parsed.data;

    const session = watcher.sessions.get(payload?.sessionId);
    if (!session) {
      sendJson(res, 404, { ok: false, error: 'session_unavailable' });
      return true;
    }
    const reuseTerminal = () => {
      const existing = terminalManager.findManagedSessionTerminal(session.id);
      if (!existing) return false;
      if (existing.status === 'closing') sendJson(res, 409, { ok: false, error: 'terminal_closing' });
      else if (existing.resumeUncertain) sendJson(res, 409, { ok: false, error: 'ambiguous_terminal' });
      else sendJson(res, 200, { ok: true, terminal: existing });
      return true;
    };
    if (reuseTerminal()) return true;

    const provider = session.provider;
    if (provider === 'antigravity' && session.product !== 'antigravity-cli') {
      sendJson(res, 409, { ok: false, error: 'desktop_conversation' });
      return true;
    }
    let target;
    if (provider === 'opencode') {
      target = await watcher.providers.opencode.getResumeTarget(session);
      if (reuseTerminal()) return true;
    } else if (provider === 'antigravity') {
      target = watcher.providers.antigravity.getResumeTarget(session);
    } else if ((provider === 'claude' || provider === 'codex') && session.transcriptPath && existsSync(session.transcriptPath)) {
      const id = sessionUuid(session.resumeId);
      if (id) target = { id, cwd: provider === 'claude' ? session.resumeCwd : session.root };
    }
    if (!target) {
      sendJson(res, 409, { ok: false, error: 'session_unavailable' });
      return true;
    }
    const { cwd, id, env } = target;
    if (!cwd || !isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
      sendJson(res, 409, { ok: false, error: 'invalid_cwd' });
      return true;
    }
    const { execBin: executable } = resolveCliBinary(provider, checkFn);
    if (!executable) {
      sendJson(res, 409, { ok: false, error: 'binary_missing' });
      return true;
    }

    if (provider === 'antigravity') {
      const status = await antigravityConversationStatus(executable, id);
      if (reuseTerminal()) return true;
      if (status === 'active') {
        sendJson(res, 409, { ok: false, error: 'session_busy' });
        return true;
      }
      if (status !== 'idle') {
        sendJson(res, 409, { ok: false, error: 'session_unavailable' });
        return true;
      }
    } else if (['busy', 'wait'].includes(target.status ?? session.status) && Date.now() - (target.lastTimestamp || session.lastTimestamp) < GONE_MS) {
      sendJson(res, 409, { ok: false, error: 'session_busy' });
      return true;
    }

    const terminal = terminalManager.create({
      floor: session.floor,
      provider,
      sessionId: session.id,
      cwd,
      title: session.title || session.providerLabel,
      argv: buildResumeArgs(provider, executable, id, cwd),
      env,
    });
    sendJson(res, 200, { ok: true, terminal });
    return true;
  }

  if (pathname === '/term/new' && req.method === 'POST') {
    const parsed = await readJson(req, res, 32 * 1024, { errorBody: null });
    if (!parsed) return true;
    const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};

    const safeCwd = terminalManager.sanitizeCwd(payload.cwd);
    let command = '';
    let argv;
    if (payload.launchCli) {
      const { execBin, missingLabel } = resolveCliBinary(payload.launchCli, checkFn);
      if (!execBin) {
        sendJson(res, 400, {
          ok: false,
          error: 'binary_missing',
          provider: payload.launchCli,
          binary: missingLabel,
        });
        return true;
      }
      command = buildCliCommand({
        providerId: payload.launchCli,
        prompt: payload.prompt || '',
        binPath: execBin,
        cwd: safeCwd,
      });
      argv = buildSidebarArgs({
        providerId: payload.launchCli,
        prompt: payload.prompt || '',
        binary: execBin,
        cwd: safeCwd,
      });
    }

    const terminal = terminalManager.create({
      floor: payload.floor ?? 2,
      provider: payload.provider || '',
      sessionId: payload.sessionId || '',
      cwd: safeCwd,
      title: payload.title || '',
      command,
      ...(argv && { argv }),
      cols: payload.cols,
      rows: payload.rows,
    });
    sendJson(res, 200, { ok: true, terminal });
    return true;
  }

  if (pathname === '/term/in' && req.method === 'POST') {
    const termId = url.searchParams.get('id') ?? '';
    const parsed = await readJson(req, res, LETTER_MAX, { errorBody: null });
    if (!parsed) return true;
    const data = parsed.data?.data ?? '';
    const ok = terminalManager.write(termId, data);
    res.writeHead(ok ? 204 : 404).end();
    return true;
  }

  if (pathname === '/term/resize' && req.method === 'POST') {
    const termId = url.searchParams.get('id') ?? '';
    const parsed = await readJson(req, res, 4096, { errorBody: null });
    if (!parsed) return true;
    const ok = terminalManager.resize(termId, parsed.data?.cols, parsed.data?.rows);
    res.writeHead(ok ? 204 : 404).end();
    return true;
  }

  if (pathname === '/term/bind' && req.method === 'POST') {
    const termId = url.searchParams.get('id') ?? '';
    const parsed = await readJson(req, res, 4096, { errorBody: null });
    if (!parsed) return true;
    const terminal = terminalManager.bind(termId, parsed.data);
    if (terminal) sendJson(res, 200, { ok: true, terminal });
    else res.writeHead(404).end();
    return true;
  }

  if (pathname === '/term/close' && req.method === 'POST') {
    const termId = url.searchParams.get('id') ?? '';
    const ok = terminalManager.close(termId);
    res.writeHead(ok ? 204 : 404).end();
    return true;
  }

  return false;
}
