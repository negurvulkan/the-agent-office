/**
 * Multi-tab PTY Terminal Manager for The Agent Office.
 * Manages interactive shell sessions bound to building floors & projects,
 * streaming ANSI/VT output over SSE and accepting input/resize commands.
 */

import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getProvider } from './providers/registry.mjs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PTY_RUNNER = join(__dirname, 'pty-runner.py');
const MAX_HISTORY_BYTES = 160 * 1024;
const CLOSE_GRACE_MS = 1500;
const MAX_EXITED_TERMINALS = 20;
const EXITED_TTL_MS = 10 * 60 * 1000;

function defaultShell() {
  if (process.env.SHELL && existsSync(process.env.SHELL)) return process.env.SHELL;
  if (existsSync('/bin/zsh')) return '/bin/zsh';
  return '/bin/bash';
}

function defaultSpawn({ cwd, cols, rows, command, argv, env, officeEnv }) {
  const shell = defaultShell();
  const shellFlags = shell.endsWith('zsh') || shell.endsWith('bash') ? ['-il'] : [];
  const runnerArgs = ['-u', PTY_RUNNER, '--cwd', cwd, '--cols', String(cols), '--rows', String(rows)];
  if (argv) runnerArgs.push('--strict-cwd');
  runnerArgs.push('--', ...(argv ?? [shell, ...shellFlags]));
  const hasExtraEnv = (officeEnv && Object.keys(officeEnv).length > 0) || !!env;
  const proc = spawn(
    'python3',
    runnerArgs,
    { stdio: ['pipe', 'pipe', 'pipe'], ...(hasExtraEnv && { env: { ...process.env, ...officeEnv, ...env } }) },
  );
  if (!argv && command && proc.stdin?.writable) {
    setTimeout(() => {
      try {
        if (!proc.killed && proc.stdin.writable) {
          const b64 = Buffer.from(`${command}\r`, 'utf8').toString('base64');
          proc.stdin.write(JSON.stringify({ t: 'in', b64 }) + '\n');
        }
      } catch {
        // Ignore if exited early
      }
    }, 220);
  }
  return proc;
}

export class TerminalManager {
  constructor(options = {}) {
    this.spawnPty = options.spawnPty ?? defaultSpawn;
    this.closeGraceMs = options.closeGraceMs ?? CLOSE_GRACE_MS;
    this.maxExited = options.maxExited ?? MAX_EXITED_TERMINALS;
    this.exitedTtlMs = options.exitedTtlMs ?? EXITED_TTL_MS;
    this.terminals = new Map(); // id -> entry
    this.clients = new Set(); // SSE response streams
    this.seq = 0;
  }

  pruneExited(now = Date.now()) {
    const exited = [];
    for (const [id, entry] of this.terminals) {
      if (entry.status !== 'exited') continue;
      if (now - (entry.exitedAt || entry.createdAt) >= this.exitedTtlMs) {
        entry.historyChunks = [];
        entry.historyBytes = 0;
        this.terminals.delete(id);
      } else {
        exited.push(entry);
      }
    }
    if (exited.length > this.maxExited) {
      exited.sort((a, b) => (a.exitedAt || a.createdAt) - (b.exitedAt || b.createdAt));
      const excess = exited.length - this.maxExited;
      for (let i = 0; i < excess; i++) {
        const stale = exited[i];
        stale.historyChunks = [];
        stale.historyBytes = 0;
        this.terminals.delete(stale.id);
      }
    }
  }

  sanitizeCwd(rawCwd) {
    const candidate = rawCwd ? resolve(String(rawCwd).trim()) : homedir();
    try {
      if (existsSync(candidate) && statSync(candidate).isDirectory()) return candidate;
    } catch {
      // Fallback below
    }
    return homedir();
  }

  summary(t) {
    return {
      id: t.id,
      title: t.title,
      floor: t.floor,
      provider: t.provider,
      providerShort: t.providerShort,
      accent: t.accent,
      sessionId: t.sessionId,
      cwd: t.cwd,
      command: t.command,
      cols: t.cols,
      rows: t.rows,
      status: t.status,
      exitCode: t.exitCode,
      createdAt: t.createdAt,
    };
  }

  list() {
    return [...this.terminals.values()].filter((t) => t.status !== 'closing').map((t) => this.summary(t));
  }

  findManagedSessionTerminal(sessionId) {
    const entry = [...this.terminals.values()].find((t) =>
      t.managedSession && t.sessionId === sessionId && t.status !== 'exited');
    return entry ? { ...this.summary(entry), resumeUncertain: !!entry.resumeUncertain } : null;
  }

  broadcastEvent(event, payload) {
    if (this.clients.size === 0) return;
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(frame);
      } catch {
        this.clients.delete(res);
      }
    }
  }

  appendHistory(term, b64) {
    const raw = Buffer.from(b64, 'base64');
    term.historyChunks.push(raw);
    term.historyBytes += raw.length;
    while (term.historyBytes > MAX_HISTORY_BYTES && term.historyChunks.length > 1) {
      const dropped = term.historyChunks.shift();
      term.historyBytes -= dropped.length;
    }
  }

  create({ floor = 2, provider = '', sessionId = '', cwd = '', title = '', command = '', cols = 80, rows = 24, argv, env } = {}) {
    const cleanCwd = argv ? cwd : this.sanitizeCwd(cwd);
    const prov = provider ? getProvider(provider) : null;
    const safeCols = Math.max(20, Math.min(400, Number(cols) || 80));
    const safeRows = Math.max(6, Math.min(150, Number(rows) || 24));
    const id = `term_${Date.now().toString(36)}_${++this.seq}`;
    const defaultTitle = command
      ? String(command).split(/\s+/)[0].split('/').pop()
      : basename(cleanCwd) || 'zsh';

    const entry = {
      id,
      title: String(title || defaultTitle).slice(0, 48),
      floor: floor == null ? 0 : Math.max(0, Math.round(Number(floor) || 2)),
      provider: prov?.id ?? '',
      providerShort: prov?.short ?? '',
      accent: prov?.accent ?? '#1A94F2',
      sessionId: String(sessionId || ''),
      cwd: cleanCwd,
      command: String(command || ''),
      managedSession: !!prov && !!argv && !!sessionId,
      cols: safeCols,
      rows: safeRows,
      status: 'running',
      exitCode: null,
      createdAt: Date.now(),
      historyChunks: [],
      historyBytes: 0,
      proc: null,
      killTimer: null,
      exitedAt: 0,
    };

    const officeEnv = {
      ...(entry.floor > 0 && { AGENT_OFFICE_FLOOR: String(entry.floor) }),
      ...(entry.provider && { AGENT_OFFICE_PROVIDER: entry.provider }),
      ...(entry.sessionId && { AGENT_OFFICE_SESSION: entry.sessionId }),
      ...(cleanCwd && { AGENT_OFFICE_REPO: cleanCwd }),
    };
    const proc = this.spawnPty({
      id,
      cwd: cleanCwd,
      cols: safeCols,
      rows: safeRows,
      command: entry.command,
      ...(argv && { argv }),
      ...(env && { env }),
      ...(Object.keys(officeEnv).length > 0 && { officeEnv }),
    });
    entry.proc = proc;
    this.terminals.set(id, entry);

    const finish = (code) => {
      if (entry.status === 'exited') return;
      if (entry.killTimer) {
        clearTimeout(entry.killTimer);
        entry.killTimer = null;
      }
      const wasClosing = entry.status === 'closing';
      entry.status = 'exited';
      entry.exitedAt = Date.now();
      entry.exitCode = Number.isInteger(code) ? code : 1;
      entry.proc = null;
      if (wasClosing) {
        entry.historyChunks = [];
        entry.historyBytes = 0;
        this.terminals.delete(id);
      } else {
        this.pruneExited(entry.exitedAt);
      }
      this.broadcastEvent('exit', { id, code: entry.exitCode });
      this.broadcastEvent('list', { terminals: this.list() });
    };

    let lineBuf = '';
    proc.stdout?.on('data', (chunk) => {
      lineBuf += chunk.toString('utf8');
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop() ?? '';
      for (const line of lines) {
        const s = line.trim();
        if (!s) continue;
        try {
          const msg = JSON.parse(s);
          if (msg.t === 'data' && typeof msg.b64 === 'string') {
            this.appendHistory(entry, msg.b64);
            this.broadcastEvent('data', { id, b64: msg.b64 });
          } else if (msg.t === 'exit') {
            finish(msg.code);
          }
        } catch {
          // Ignore malformed framing lines
        }
      }
    });

    proc.on('exit', finish);
    proc.on('error', () => finish(1));
    proc.stdin?.on('error', () => {
      // The input pipe can close between a write and the runner's exit event.
    });

    this.broadcastEvent('list', { terminals: this.list() });
    return this.summary(entry);
  }

  write(id, data) {
    const entry = this.terminals.get(id);
    if (!entry || entry.status !== 'running' || !entry.proc?.stdin?.writable) return false;
    const b64 = Buffer.from(String(data ?? ''), 'utf8').toString('base64');
    entry.proc.stdin.write(JSON.stringify({ t: 'in', b64 }) + '\n');
    return true;
  }

  resize(id, cols, rows) {
    const entry = this.terminals.get(id);
    if (!entry) return false;
    const safeCols = Math.max(20, Math.min(400, Math.round(Number(cols) || 80)));
    const safeRows = Math.max(6, Math.min(150, Math.round(Number(rows) || 24)));
    entry.cols = safeCols;
    entry.rows = safeRows;
    if (entry.status === 'running' && entry.proc?.stdin?.writable) {
      entry.proc.stdin.write(JSON.stringify({ t: 'resize', cols: safeCols, rows: safeRows }) + '\n');
    }
    return true;
  }

  bind(id, { floor, title, provider } = {}) {
    const entry = this.terminals.get(id);
    if (!entry) return null;
    if (floor !== undefined) entry.floor = Math.max(0, Math.round(Number(floor) || 0));
    if (typeof title === 'string' && title.trim()) entry.title = title.trim().slice(0, 48);
    if (provider !== undefined) {
      const prov = provider ? getProvider(provider) : null;
      entry.provider = prov?.id ?? '';
      entry.providerShort = prov?.short ?? '';
      entry.accent = prov?.accent ?? '#1A94F2';
    }
    const out = this.summary(entry);
    this.broadcastEvent('list', { terminals: this.list() });
    return out;
  }

  retargetSessionId(oldId, newId, ambiguousIds = []) {
    let changed = false;
    for (const entry of this.terminals.values()) {
      if (entry.managedSession && ambiguousIds.includes(entry.sessionId)) entry.resumeUncertain = true;
      if (entry.sessionId === oldId) {
        entry.sessionId = newId;
        changed = true;
      }
    }
    if (changed) this.broadcastEvent('list', { terminals: this.list() });
  }

  syncTerminalForSession(session) {
    if (!session?.id || !session?.floor) return null;
    const norm = (p) => String(p ?? '').replace(/\/+$/, '');
    const root = norm(session.root);
    const terminals = [...this.terminals.values()];
    let match = terminals.find((t) => t.managedSession && t.sessionId === session.id && t.status === 'running')
      ?? terminals.find((t) => t.sessionId === session.id && t.status === 'running');
    if (!match && root) {
      match = [...this.terminals.values()].find(
        (t) => t.status === 'running' && !t.sessionId && norm(t.cwd) === root && (!t.provider || t.provider === session.provider),
      );
    }
    if (!match) return null;
    const changed = match.floor !== session.floor || match.sessionId !== session.id || match.provider !== session.provider;
    if (changed) {
      const prov = session.provider ? getProvider(session.provider) : null;
      match.floor = session.floor;
      match.sessionId = session.id;
      if (prov) {
        match.provider = prov.id;
        match.providerShort = prov.short;
        match.accent = prov.accent;
      }
      this.broadcastEvent('list', { terminals: this.list() });
    }
    return this.summary(match);
  }

  close(id) {
    const entry = this.terminals.get(id);
    if (!entry) return false;
    if (entry.status === 'closing') return true;
    if (entry.status === 'running' && entry.proc) {
      if (entry.managedSession) entry.status = 'closing';
      try {
        if (entry.proc.stdin?.writable) {
          entry.proc.stdin.write(JSON.stringify({ t: 'sig', sig: 'SIGHUP' }) + '\n');
          entry.proc.stdin.end();
        }
        if (!entry.managedSession || !entry.proc.stdin?.writable) {
          entry.proc.kill?.('SIGTERM');
        }
      } catch {
        // Ignore
      }
      const procRef = entry.proc;
      entry.killTimer = setTimeout(() => {
        entry.killTimer = null;
        try {
          if (procRef?.stdin?.writable) {
            procRef.stdin.write(JSON.stringify({ t: 'sig', sig: 'SIGKILL' }) + '\n');
            procRef.stdin.end();
          }
          procRef?.kill?.('SIGKILL');
        } catch {
          // Ignore
        }
        if (entry.status === 'closing') {
          entry.status = 'exited';
          entry.exitedAt = Date.now();
          entry.exitCode = 1;
          entry.proc = null;
          entry.historyChunks = [];
          entry.historyBytes = 0;
          this.terminals.delete(id);
          this.broadcastEvent('exit', { id, code: 1 });
          this.broadcastEvent('list', { terminals: this.list() });
        }
      }, this.closeGraceMs);
      entry.killTimer.unref?.();
    }
    if (entry.status !== 'closing') {
      entry.historyChunks = [];
      entry.historyBytes = 0;
      this.terminals.delete(id);
    }
    this.broadcastEvent('list', { terminals: this.list() });
    return true;
  }

  subscribe(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    this.clients.add(res);

    const snapshot = this.list();
    res.write(`event: list\ndata: ${JSON.stringify({ terminals: snapshot })}\n\n`);
    for (const term of this.terminals.values()) {
      if (term.historyChunks.length > 0) {
        const b64 = Buffer.concat(term.historyChunks).toString('base64');
        res.write(`event: data\ndata: ${JSON.stringify({ id: term.id, b64 })}\n\n`);
      }
    }

    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(ping);
        this.clients.delete(res);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(ping);
      this.clients.delete(res);
    });
  }

  closeAll() {
    for (const id of [...this.terminals.keys()]) {
      this.close(id);
      this.terminals.delete(id);
    }
    for (const res of this.clients) {
      try {
        res.end();
        res.destroy?.();
      } catch {
        // Ignore
      }
    }
    this.clients.clear();
  }
}
