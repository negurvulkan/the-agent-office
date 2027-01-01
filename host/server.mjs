#!/usr/bin/env node
/**
 * Anti-Office Host Bridge (macOS / Linux / Windows)
 *
 * Replaces Windows-only host/host.cs with a zero-dependency Node.js server:
 * - Serves sketch/ on 127.0.0.1:<port> with strict CSP and ticket/cookie auth
 * - Relays live Antigravity events from hooks & transcript watcher over /feed
 * - Handles /pic, /media (Range), /read, /show (Finder), /open, /sessions, /mod
 * - Launches Chrome/Edge in --app mode (or default browser) on macOS
 *
 * MIT License (c) 2026 Anti-Office contributors, based on Claude Office by lazy088.
 */

import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  createReadStream,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MultiProviderWatcher, normalizeSessionId } from './watcher.mjs';
import { buildCliCommand, checkProviderBinary, launchSession, pickFolderDialog } from './launcher.mjs';
import { TerminalManager } from './terminals.mjs';
import { getProvider } from './providers/registry.mjs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');
const SKETCH_DIR = join(ROOT, 'sketch');
const PLUGIN_SRC = join(ROOT, 'anti-office-plugin');
const HOME_DIR = join(homedir(), '.agent-office-world');
const LIVE_FILE = join(HOME_DIR, 'live.json');
const PORT_FILE = join(HOME_DIR, 'port');
const INBOX_DIR = join(HOME_DIR, 'inbox');
const PLUGIN_DST = join(homedir(), '.gemini', 'config', 'plugins', 'anti-office');

const GONE_MS = 30_000;
const BODY_MAX = 6 * 1024 * 1024;
const LETTER_MAX = 256 * 1024;
const PIC_MAX = 20 * 1024 * 1024;
const TEXT_MAX = 256 * 1024;
const CLIP_MAX = 1024 * 1024;
const HOLD_MS = 20_000;
const TELL_MS = 8_000;
const TICKET_MS = 20_000;

const PICS = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

const CLIPS = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
};

const TEXT_RE =
  /^[^.].*\.(md|mdx|markdown|txt|log|csv|tsv|rst|tex|json|jsonl|xml|ya?ml|toml|ini|html?|css|scss|tsx?|jsx|vue|svelte|c|h|cc|cpp|hpp|cs|java|kt|go|rs|rb|php|swift|lua|sql|mjs|cjs|py|sh)$/i;

const ASSET_RE =
  /^\/((src|lib(\/[a-zA-Z0-9@][a-zA-Z0-9@._-]*)+)\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.(m?js|css|woff2)|hero\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.vrm)$/;

const rand = (n = 24) => randomBytes(n).toString('base64url');

function parseArgs(argv) {
  const args = { noWindow: false, port: 0, home: HOME_DIR, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-window' || a === '--headless') args.noWindow = true;
    else if (a === '--quiet') args.quiet = true;
    else if (a === '--port' && argv[i + 1]) args.port = Number(argv[++i]) || 0;
    else if (a === '--home' && argv[i + 1]) args.home = resolve(argv[++i]);
  }
  return args;
}

export function createHostServer(options = {}) {
  const homeDir = options.home ?? HOME_DIR;
  const liveFile = join(homeDir, 'live.json');
  const portFile = join(homeDir, 'port');
  const inboxDir = join(homeDir, 'inbox');
  const pluginDst = options.pluginDst ?? PLUGIN_DST;
  const pluginSrc = options.pluginSrc ?? PLUGIN_SRC;
  const sketchDir = options.sketchDir ?? SKETCH_DIR;

  mkdirSync(homeDir, { recursive: true });
  mkdirSync(inboxDir, { recursive: true });

  const key = rand(24);
  const reply = rand(24);
  const pass = rand(24);
  let ticket = rand(24);
  let kept = '{}';
  let fell = false;

  const rooms = new Map(); // id -> { seen, again, mailWaiters, letters, fromHook }
  const pages = new Set(); // res streams for /feed
  const terminalManager = new TerminalManager({
    ...(options.spawnPty && { spawnPty: options.spawnPty }),
  });

  function getRoom(id, fromHook = false) {
    let r = rooms.get(id);
    if (!r) {
      r = {
        id,
        seen: Date.now(),
        again: true,
        fromHook,
        letters: [],
        mailPollers: new Set(),
      };
      rooms.set(id, r);
      broadcast(`\t${JSON.stringify({ on: id })}\n`);
    }
    if (fromHook) r.fromHook = true;
    r.seen = Date.now();
    return r;
  }

  function broadcast(text) {
    for (const page of pages) {
      try {
        page.write(text);
      } catch {
        pages.delete(page);
      }
    }
  }

  const watcher = new MultiProviderWatcher({
    onSessionActive(id, state) {
      getRoom(id, false);
      if (state) terminalManager.syncTerminalForSession(state);
    },
    onEvents(id, events, state) {
      getRoom(id, false);
      if (state) terminalManager.syncTerminalForSession(state);
      if (pages.size === 0 || events.length === 0) return;
      const chunk = events.map((ev) => `${id}\t${JSON.stringify(ev)}\n`).join('');
      broadcast(chunk);
    },
    onPendingReplaced(oldId, newId) {
      rooms.delete(oldId);
      broadcast(`\t${JSON.stringify({ off: oldId, why: 'end' })}\n`);
      terminalManager.retargetSessionId(oldId, newId);
      getRoom(newId, false);
      sendReplay(newId);
    },
  });

  async function sendReplay(id) {
    const r = rooms.get(id);
    if (!r) return;
    const history = await watcher.getHistoryRows(id);
    if (history && history.length > 0) {
      r.again = false;
      broadcast(history.map((ev) => `${id}\t${JSON.stringify(ev)}\n`).join(''));
      return;
    }
    r.again = true;
  }

  function readBody(req, limit = BODY_MAX) {
    return new Promise((resolveBody, rejectBody) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          rejectBody(new Error('Body too large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
      req.on('error', rejectBody);
    });
  }

  function parseCookies(req) {
    const out = {};
    const header = req.headers.cookie ?? '';
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
    return out;
  }

  function hasPass(req) {
    return parseCookies(req).pass === pass;
  }

  function realLocalPath(p) {
    if (!p || typeof p !== 'string') return null;
    const cleaned = p.trim();
    if (!cleaned || /[\x00-\x1f]/.test(cleaned)) return null;
    if (!isAbsolute(cleaned) && !/^[A-Za-z]:[\\/]/.test(cleaned)) return null;
    const resolved = resolve(cleaned);
    return existsSync(resolved) ? resolved : null;
  }

  function readPluginVersion(dir) {
    try {
      const raw = readFileSync(join(dir, 'plugin.json'), 'utf8');
      const json = JSON.parse(raw);
      if (json.name !== 'anti-office') return null;
      return typeof json.version === 'string' ? json.version : '0.1.0';
    } catch {
      return null;
    }
  }

  function compareVersions(a, b) {
    const pa = String(a ?? '0.0.0').split('.').map(Number);
    const pb = String(b ?? '0.0.0').split('.').map(Number);
    for (let i = 0; i < 3; i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d !== 0) return d;
    }
    return 0;
  }

  function getModStatus() {
    const ours = readPluginVersion(pluginSrc);
    const have = readPluginVersion(pluginDst);
    const geminiExists = existsSync(join(homedir(), '.gemini'));
    let state;
    if (!ours) state = 'gone';
    else if (!have && existsSync(pluginDst) && readdirSync(pluginDst).length > 0) state = 'other';
    else if (!have) state = 'none';
    else if (compareVersions(have, ours) >= 0) state = 'ok';
    else state = 'old';
    return { state, at: pluginDst, claude: geminiExists, version: have, latest: ours };
  }

  function installMod() {
    const st = getModStatus();
    if (st.state !== 'none' && st.state !== 'old') return;
    mkdirSync(join(homedir(), '.gemini', 'config', 'plugins'), { recursive: true });
    const tmp = `${pluginDst}.new-${Date.now()}`;
    cpSync(pluginSrc, tmp, { recursive: true });
    if (existsSync(pluginDst)) rmSync(pluginDst, { recursive: true, force: true });
    renameSync(tmp, pluginDst);
  }

  function revealInOS(targetPath) {
    if (process.platform === 'darwin') {
      spawn('open', ['-R', targetPath], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn('explorer.exe', [`/select,${targetPath}`], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [resolve(targetPath, '..')], { detached: true, stdio: 'ignore' }).unref();
    }
  }

  function openUrlInOS(url) {
    if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  }

  function queueInboxFallback(sessionId, letter) {
    const file = join(inboxDir, `${sessionId.replace(/[^A-Za-z0-9_-]/g, '')}.jsonl`);
    writeFileSync(file, JSON.stringify({ ...letter, ts: Date.now() }) + '\n', { flag: 'a' });
  }

  let port = 0;

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      const pathname = url.pathname;
      const hostHeader = req.headers.host;
      const expectedHost = `127.0.0.1:${port}`;
      const origin = req.headers.origin;
      const fetchSite = req.method === 'GET' || req.method === 'HEAD' ? req.headers['sec-fetch-site'] : null;

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');

      if (hostHeader !== expectedHost || (origin && origin !== `http://${expectedHost}`)) {
        res.writeHead(403).end();
        return;
      }
      if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        res.writeHead(403).end();
        return;
      }

      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        if (!url.searchParams.has('demo') && !url.searchParams.has('shot')) {
          const next = new URLSearchParams(url.searchParams);
          next.set('demo', 'live');
          const dest = hasPass(req) ? `/?${next.toString()}` : `/?${next.toString()}#${ticket}`;
          res.writeHead(302, { Location: dest });
          res.end();
          return;
        }
        const nonce = rand(16);
        let html = readFileSync(join(sketchDir, 'index.html'), 'utf8');
        html = html
          .replace(/<title>.*?<\/title>/, '<title>The Agent Office</title>')
          .replace(/<script(?=[ >])/g, `<script nonce="${nonce}"`);
        res.setHeader(
          'Content-Security-Policy',
          `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'nonce-${nonce}' 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; media-src 'self'; connect-src 'self' data: blob:`,
        );
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && ASSET_RE.test(pathname)) {
        const file = resolve(sketchDir, pathname.slice(1));
        if (!file.startsWith(sketchDir) || !existsSync(file)) {
          res.writeHead(404).end();
          return;
        }
        const body = readFileSync(file);
        if (pathname.startsWith('/lib/')) {
          res.setHeader('Cache-Control', 'max-age=31536000, immutable');
        }
        const ext = extname(file).toLowerCase();
        const type =
          ext === '.css'
            ? 'text/css; charset=utf-8'
            : ext === '.js' || ext === '.mjs'
              ? 'text/javascript; charset=utf-8'
              : ext === '.vrm'
                ? 'application/octet-stream'
                : 'font/woff2';
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length });
        res.end(body);
        return;
      }

      if (pathname === '/favicon.ico') {
        res.writeHead(404).end();
        return;
      }

      if (pathname === '/enter' && req.method === 'POST') {
        const given = await readBody(req, 200);
        if (given !== ticket) {
          res.writeHead(403).end();
          return;
        }
        if (options.quiet) ticket = rand(24);
        res.writeHead(204, {
          'Set-Cookie': `pass=${pass}; Path=/; HttpOnly; SameSite=Strict`,
        });
        res.end();
        return;
      }

      const isHookRoute = pathname === '/rows' || pathname === '/mail';
      if (isHookRoute ? req.headers['x-key'] !== key : !hasPass(req)) {
        res.writeHead(403).end();
        return;
      }

      const rawSessionId = url.searchParams.get('s') ?? '';
      const hintProvider = url.searchParams.get('p') ?? 'antigravity';
      const sessionId = rawSessionId ? normalizeSessionId(rawSessionId, hintProvider).id : '';

      if (pathname === '/rows' && req.method === 'POST') {
        if (!/^[A-Za-z0-9_-]{1,96}$/.test(rawSessionId)) {
          res.writeHead(400).end();
          return;
        }
        const body = await readBody(req, BODY_MAX);
        if (url.searchParams.has('bye')) {
          rooms.delete(sessionId);
          broadcast(`\t${JSON.stringify({ off: sessionId, why: 'end' })}\n`);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ k: reply, open: pages.size > 0, again: false }));
          return;
        }
        watcher.markHookActive(rawSessionId, hintProvider);
        const r = getRoom(sessionId, true);
        const isOpen = pages.size > 0;
        if (isOpen && body.length > 0) {
          const lines = body
            .split('\n')
            .filter((l) => l.trim().length > 1)
            .map((l) => `${sessionId}\t${l}\n`)
            .join('');
          if (lines) broadcast(lines);
        }
        const again = isOpen && r.again;
        if (again) r.again = false;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ k: reply, open: isOpen, again }));
        return;
      }

      if (pathname === '/mail' && req.method === 'POST') {
        const r = rooms.get(sessionId);
        if (!r) {
          res.writeHead(409).end();
          return;
        }
        if (r.letters.length > 0) {
          const batch = r.letters.splice(0, r.letters.length);
          for (const l of batch) l.resolveTook(true);
          const payload = `${JSON.stringify({ k: reply })}\n${batch.map((l) => l.text).join('\n')}\n`;
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(payload);
          return;
        }
        await new Promise((doneWait) => {
          const waiter = () => {
            clearTimeout(timer);
            r.mailPollers.delete(waiter);
            doneWait();
          };
          const timer = setTimeout(waiter, HOLD_MS);
          r.mailPollers.add(waiter);
          req.on('close', waiter);
        });
        const batch = r.letters.splice(0, r.letters.length);
        for (const l of batch) l.resolveTook(true);
        const payload = `${JSON.stringify({ k: reply })}\n${batch.map((l) => l.text).join('\n')}\n`;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(payload);
        return;
      }

      if (pathname === '/tell' && req.method === 'POST') {
        const r = rooms.get(sessionId);
        if (!r) {
          res.writeHead(404).end();
          return;
        }
        const text = await readBody(req, LETTER_MAX);
        if (!text || text.includes('\n')) {
          res.writeHead(400).end();
          return;
        }

        // If a hook poller is listening, hand off directly; otherwise store in inbox for next PreInvocation hook
        let took = false;
        if (r.mailPollers.size > 0) {
          took = await new Promise((resolveTell) => {
            const letter = { text, resolveTook: resolveTell };
            r.letters.push(letter);
            for (const w of [...r.mailPollers]) w();
            setTimeout(() => {
              const idx = r.letters.indexOf(letter);
              if (idx >= 0) {
                r.letters.splice(idx, 1);
                resolveTell(false);
              }
            }, TELL_MS);
          });
        } else {
          // Queue to inbox so next Antigravity hook invocation picks it up (or return honest status)
          try {
            const parsed = JSON.parse(text);
            queueInboxFallback(sessionId, parsed);
            took = true;
            if (parsed.kind === 'say' && parsed.id) {
              broadcast(
                `${sessionId}\t${JSON.stringify({
                  t: Date.now(),
                  e: 'mail.got',
                  d: { id: parsed.id, isBusy: true, text: parsed.text },
                })}\n`,
              );
              broadcast(
                `${sessionId}\t${JSON.stringify({
                  t: Date.now(),
                  e: 'mail.end',
                  d: { id: parsed.id, state: 'box', why: 'queued_for_next_hook' },
                })}\n`,
              );
            }
          } catch {
            took = false;
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ took }));
        return;
      }

      if (pathname === '/feed') {
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Transfer-Encoding': 'chunked',
        });
        pages.add(res);
        for (const [id] of rooms) {
          res.write(`\t${JSON.stringify({ on: id })}\n`);
          await sendReplay(id);
        }
        const beat = setInterval(() => {
          try {
            res.write('\t{"beat":1}\n');
          } catch {
            clearInterval(beat);
            pages.delete(res);
          }
        }, 2000);
        req.on('close', () => {
          clearInterval(beat);
          pages.delete(res);
        });
        return;
      }

      if (pathname === '/again') {
        if (sessionId) await sendReplay(sessionId);
        else for (const [id] of rooms) await sendReplay(id);
        res.writeHead(204).end();
        return;
      }

      if (pathname === '/keep') {
        if (req.method === 'POST') {
          const body = await readBody(req, LETTER_MAX);
          if (body.length < 2) {
            res.writeHead(400).end();
            return;
          }
          kept = body;
          res.writeHead(204).end();
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(`{"fell":${fell ? 'true' : 'false'},"kept":${kept}}`);
          fell = false;
        }
        return;
      }

      if (pathname === '/bye' && req.method === 'POST') {
        res.writeHead(204).end();
        return;
      }

      const rawPathParam = url.searchParams.get('p') ?? '';

      if (pathname === '/pic') {
        const file = realLocalPath(rawPathParam);
        const type = file ? PICS[extname(file).toLowerCase()] : null;
        if (!file || !type || statSync(file).size > PIC_MAX) {
          res.writeHead(404).end();
          return;
        }
        const buf = readFileSync(file);
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length });
        res.end(buf);
        return;
      }

      if (pathname === '/media') {
        const file = realLocalPath(rawPathParam);
        const type = file ? CLIPS[extname(file).toLowerCase()] : null;
        if (!file || !type) {
          res.writeHead(404).end();
          return;
        }
        const total = statSync(file).size;
        let from = 0;
        let to = total - 1;
        const range = req.headers.range ?? '';
        const m = /^bytes=(\d{1,18})-(\d{0,18})$|^bytes=-(\d{1,18})$/.exec(range);
        if (m) {
          if (m[3]) from = Math.max(0, total - Number(m[3]));
          else {
            from = Number(m[1]);
            if (m[2]) to = Math.min(to, Number(m[2]));
          }
          if (from > to) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` }).end();
            return;
          }
          to = Math.min(to, from + CLIP_MAX - 1);
          res.writeHead(206, {
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${from}-${to}/${total}`,
            'Content-Length': to - from + 1,
            'Content-Type': type,
          });
        } else {
          res.writeHead(200, {
            'Accept-Ranges': 'bytes',
            'Content-Length': total,
            'Content-Type': type,
          });
        }
        createReadStream(file, { start: from, end: to }).pipe(res);
        return;
      }

      if (pathname === '/read') {
        const file = realLocalPath(rawPathParam);
        if (!file) {
          res.writeHead(isAbsolute(rawPathParam) ? 410 : 415).end();
          return;
        }
        if (!TEXT_RE.test(basename(file)) || file.startsWith(homeDir + '/')) {
          res.writeHead(415).end();
          return;
        }
        const total = statSync(file).size;
        const sliceLen = Math.min(total, TEXT_MAX);
        const fd = readFileSync(file).subarray(0, sliceLen);
        const isUtf16 = sliceLen > 1 && ((fd[0] === 0xff && fd[1] === 0xfe) || (fd[0] === 0xfe && fd[1] === 0xff));
        if (!isUtf16 && fd.includes(0)) {
          res.writeHead(415).end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': fd.length,
          'X-Size': String(total),
        });
        res.end(fd);
        return;
      }

      if (pathname === '/show' && req.method === 'POST') {
        const file = realLocalPath(rawPathParam);
        if (!file) {
          res.writeHead(404).end();
          return;
        }
        revealInOS(file);
        res.writeHead(204).end();
        return;
      }

      if (pathname === '/open' && req.method === 'POST') {
        const targetUrl = url.searchParams.get('u') ?? '';
        if (!/^https?:\/\/[\x21\x23-\x7e]{1,4000}$/.test(targetUrl)) {
          res.writeHead(404).end();
          return;
        }
        openUrlInOS(targetUrl);
        res.writeHead(204).end();
        return;
      }

      if (pathname === '/sessions') {
        const shelf = watcher.getSessionShelf();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(shelf));
        return;
      }

      if (pathname === '/sessions/new' && req.method === 'POST') {
        const body = await readBody(req, 32 * 1024);
        let payload = {};
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'invalid_json' }));
          return;
        }

        const target = payload.target === 'external' ? 'external' : 'sidebar';
        const prov = getProvider(payload.provider || 'antigravity');
        const targetDir = payload.cwd ? resolve(String(payload.cwd).trim()) : homedir();
        if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'invalid_cwd', cwd: targetDir }));
          return;
        }

        let result;
        let sidebarCommand = '';
        if (target === 'sidebar' && prov.id !== 'antigravity') {
          const checkFn = options.checkProviderBinary ?? checkProviderBinary;
          const binInfo = checkFn(prov.id);
          if (!binInfo.available) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
              ok: false,
              error: 'binary_missing',
              provider: prov.id,
              providerLabel: prov.name,
              binary: binInfo.binary,
            }));
            return;
          }
          sidebarCommand = buildCliCommand({
            providerId: prov.id,
            prompt: payload.prompt || '',
            binPath: binInfo.binary,
            cwd: targetDir,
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
          };
          if (options.launchRunner) launchOpts.runner = options.launchRunner;
          if (options.checkProviderBinary) launchOpts.checkFn = options.checkProviderBinary;

          result = launchSession(launchOpts);
          if (!result.ok) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(result));
            return;
          }
        }

        const pending = watcher.createPendingOffice({
          provider: result.provider,
          cwd: result.cwd,
          title: payload.title || '',
          prompt: payload.prompt || '',
        });
        getRoom(pending.id, false);
        await sendReplay(pending.id);

        let terminal = null;
        if (target === 'sidebar' && prov.id !== 'antigravity') {
          terminal = terminalManager.create({
            floor: pending.floor,
            provider: pending.provider,
            sessionId: pending.id,
            cwd: pending.root,
            title: pending.providerLabel,
            command: sidebarCommand,
          });
        }

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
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
        }));
        return;
      }

      if (pathname === '/term/list' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(terminalManager.list()));
        return;
      }

      if (pathname === '/term/stream' && req.method === 'GET') {
        terminalManager.subscribe(req, res);
        return;
      }

      if (pathname === '/term/new' && req.method === 'POST') {
        const body = await readBody(req, 32 * 1024);
        let payload = {};
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          res.writeHead(400).end();
          return;
        }
        let command = String(payload.command || '');
        if (payload.launchCli && !command) {
          const checkFn = options.checkProviderBinary ?? checkProviderBinary;
          const binInfo = checkFn(payload.launchCli);
          if (!binInfo.available) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: 'binary_missing', provider: payload.launchCli, binary: binInfo.binary }));
            return;
          }
          command = buildCliCommand({
            providerId: payload.launchCli,
            prompt: payload.prompt || '',
            binPath: binInfo.binary,
            cwd: payload.cwd || '',
          });
        }
        const terminal = terminalManager.create({
          floor: payload.floor ?? 2,
          provider: payload.provider || '',
          sessionId: payload.sessionId || '',
          cwd: payload.cwd || '',
          title: payload.title || '',
          command,
          cols: payload.cols,
          rows: payload.rows,
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, terminal }));
        return;
      }

      if (pathname === '/term/in' && req.method === 'POST') {
        const termId = url.searchParams.get('id') ?? '';
        const body = await readBody(req, LETTER_MAX);
        let data = '';
        try {
          data = JSON.parse(body || '{}').data ?? '';
        } catch {
          res.writeHead(400).end();
          return;
        }
        const ok = terminalManager.write(termId, data);
        res.writeHead(ok ? 204 : 404).end();
        return;
      }

      if (pathname === '/term/resize' && req.method === 'POST') {
        const termId = url.searchParams.get('id') ?? '';
        const body = await readBody(req, 4096);
        let payload = {};
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          res.writeHead(400).end();
          return;
        }
        const ok = terminalManager.resize(termId, payload.cols, payload.rows);
        res.writeHead(ok ? 204 : 404).end();
        return;
      }

      if (pathname === '/term/bind' && req.method === 'POST') {
        const termId = url.searchParams.get('id') ?? '';
        const body = await readBody(req, 4096);
        let payload = {};
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          res.writeHead(400).end();
          return;
        }
        const terminal = terminalManager.bind(termId, payload);
        res.writeHead(terminal ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8' });
        if (terminal) res.end(JSON.stringify({ ok: true, terminal }));
        else res.end();
        return;
      }

      if (pathname === '/term/close' && req.method === 'POST') {
        const termId = url.searchParams.get('id') ?? '';
        const ok = terminalManager.close(termId);
        res.writeHead(ok ? 204 : 404).end();
        return;
      }

      if (pathname === '/pick-dir' && req.method === 'POST') {
        const picked = options.pickFolder ? options.pickFolder() : pickFolderDialog();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(picked));
        return;
      }

      if (pathname === '/providers') {
        if (req.method === 'POST' && url.searchParams.get('do') === 'install-opencode') {
          const dstDir = join(homedir(), '.config', 'opencode', 'plugins');
          const src = join(ROOT, 'plugins', 'opencode', 'the-agent-office.js');
          if (existsSync(src)) {
            mkdirSync(dstDir, { recursive: true });
            cpSync(src, join(dstDir, 'the-agent-office.js'));
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(watcher.getProviderSummary()));
        return;
      }

      if (pathname === '/visit' && req.method === 'POST') {
        if (!sessionId) {
          res.writeHead(404).end();
          return;
        }
        getRoom(sessionId, false);
        await sendReplay(sessionId);
        const meta = watcher.getSessionMeta(sessionId);
        if (process.platform === 'darwin') {
          const appName = meta.provider === 'antigravity' ? 'Antigravity' : 'Terminal';
          spawn('open', ['-a', appName], { detached: true, stdio: 'ignore' }).unref();
        }
        res.writeHead(204).end();
        return;
      }

      if (pathname === '/mod') {
        if (req.method === 'POST') {
          const action = url.searchParams.get('do');
          if (action === 'put') installMod();
          else if (action === 'show' && existsSync(pluginDst)) revealInOS(pluginDst);
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(getModStatus()));
        return;
      }

      res.writeHead(404).end();
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  function writeLiveJson() {
    const tmp = `${liveFile}.new`;
    writeFileSync(
      tmp,
      JSON.stringify({ port, key, reply, pid: process.pid, made: Date.now() }),
      'utf8',
    );
    renameSync(tmp, liveFile);
  }

  function cleanup() {
    watcher.stop();
    terminalManager.closeAll();
    for (const r of rooms.values()) {
      for (const w of r.mailPollers) w();
    }
    try {
      if (existsSync(liveFile)) rmSync(liveFile, { force: true });
    } catch {
      // Ignore cleanup errors
    }
  }

  async function start() {
    let preferredPort = options.port ?? 0;
    if (!preferredPort && existsSync(portFile)) {
      const saved = Number(readFileSync(portFile, 'utf8').trim());
      if (saved > 1024 && saved < 49152) preferredPort = saved;
    }

    await new Promise((resolveListen, rejectListen) => {
      server.once('error', () => {
        server.listen(0, '127.0.0.1', resolveListen);
      });
      server.listen(preferredPort, '127.0.0.1', resolveListen);
    });

    const addr = server.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
    writeFileSync(portFile, String(port), 'utf8');
    writeLiveJson();
    watcher.start();

    const appUrl = `http://127.0.0.1:${port}/?demo=live#${ticket}`;
    return { port, key, reply, ticket, url: appUrl };
  }

  async function stop() {
    cleanup();
    await new Promise((resolveClose) => server.close(() => resolveClose()));
  }

  return { server, start, stop, getRoom, rooms, terminalManager };
}

function launchBrowserWindow(url, homeDir) {
  if (process.platform === 'darwin') {
    const candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
    const browser = candidates.find((p) => existsSync(p));
    if (browser) {
      const child = spawn(
        browser,
        [
          `--app=${url}`,
          `--user-data-dir=${join(homeDir, 'window')}`,
          '--window-size=1600,940',
          '--no-first-run',
          '--no-default-browser-check',
        ],
        { detached: true, stdio: 'ignore' },
      );
      child.unref();
      return browser;
    }
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    return 'default-browser';
  }
  if (process.platform === 'linux') {
    const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    child.unref();
    return 'xdg-open';
  }
  return 'manual';
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const host = createHostServer(args);

  const shutdown = async () => {
    await host.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const info = await host.start();
  if (!args.quiet) {
    console.log(`The Agent Office live URL: ${info.url}`);
  }
  if (!args.noWindow) {
    const launched = launchBrowserWindow(info.url, args.home);
    if (!args.quiet) console.log(`Launched window via: ${launched}`);
  }
}
