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

function defaultShell() {
  if (process.env.SHELL && existsSync(process.env.SHELL)) return process.env.SHELL;
  if (existsSync('/bin/zsh')) return '/bin/zsh';
  return '/bin/bash';
}

function defaultSpawn({ cwd, cols, rows, command }) {
  const shell = defaultShell();
  const shellFlags = shell.endsWith('zsh') || shell.endsWith('bash') ? ['-il'] : [];
  const proc = spawn(
    'python3',
    ['-u', PTY_RUNNER, '--cwd', cwd, '--cols', String(cols), '--rows', String(rows), '--', shell, ...shellFlags],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  if (command && proc.stdin?.writable) {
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
    this.terminals = new Map(); // id -> entry
    this.clients = new Set(); // SSE response streams
    this.seq = 0;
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
    return [...this.terminals.values()].map((t) => this.summary(t));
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

  create({ floor = 2, provider = '', sessionId = '', cwd = '', title = '', command = '', cols = 80, rows = 24 } = {}) {
    const cleanCwd = this.sanitizeCwd(cwd);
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
      cols: safeCols,
      rows: safeRows,
      status: 'running',
      exitCode: null,
      createdAt: Date.now(),
      historyChunks: [],
      historyBytes: 0,
      proc: null,
    };

    const proc = this.spawnPty({
      id,
      cwd: cleanCwd,
      cols: safeCols,
      rows: safeRows,
      command: entry.command,
    });
    entry.proc = proc;
    this.terminals.set(id, entry);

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
            entry.status = 'exited';
            entry.exitCode = Number.isInteger(msg.code) ? msg.code : 0;
            this.broadcastEvent('exit', { id, code: entry.exitCode });
            this.broadcastEvent('list', { terminals: this.list() });
          }
        } catch {
          // Ignore malformed framing lines
        }
      }
    });

    proc.on('exit', (code) => {
      if (entry.status !== 'exited') {
        entry.status = 'exited';
        entry.exitCode = Number.isInteger(code) ? code : 0;
        this.broadcastEvent('exit', { id, code: entry.exitCode });
        this.broadcastEvent('list', { terminals: this.list() });
      }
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

  retargetSessionId(oldId, newId) {
    let changed = false;
    for (const entry of this.terminals.values()) {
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
    let match = [...this.terminals.values()].find((t) => t.sessionId === session.id);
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
    if (entry.status === 'running' && entry.proc) {
      try {
        if (entry.proc.stdin?.writable) {
          entry.proc.stdin.write(JSON.stringify({ t: 'sig', sig: 'SIGTERM' }) + '\n');
        }
        entry.proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
    this.terminals.delete(id);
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
    }
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
        // Ignore
      }
    }
    this.clients.clear();
  }
}
