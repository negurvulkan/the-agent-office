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

import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MultiProviderWatcher, normalizeSessionId } from './watcher.mjs';
import { TerminalManager } from './terminals.mjs';
import { BoardStore } from './board.mjs';
import { handleBoardRoute } from './http/board.mjs';
import { handleFileRoute, handlePublicStaticRoute } from './http/files.mjs';
import {
  BODY_MAX,
  parseCookies,
  readBody,
  readJson,
  realDirPath,
  safeEqual,
  sendJson,
  SESSION_ID_RE,
} from './http/helpers.mjs';
import { handleTerminalRoute } from './http/terminals.mjs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');
const SKETCH_DIR = join(ROOT, 'sketch');
const PLUGIN_SRC = join(ROOT, 'anti-office-plugin');
const HOME_DIR = join(homedir(), '.agent-office-world');
const PLUGIN_DST = join(homedir(), '.gemini', 'config', 'plugins', 'anti-office');

const LETTER_MAX = 256 * 1024;
const HOLD_MS = 20_000;
const TELL_MS = 8_000;
const TICKET_MS = 20_000;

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
  const ticketTtlMs = options.ticketMs ?? TICKET_MS;

  mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  mkdirSync(inboxDir, { recursive: true, mode: 0o700 });
  const realHomeDir = realDirPath(homeDir);
  const realSketchDir = realDirPath(sketchDir);

  const key = rand(24);
  const reply = rand(24);
  const pass = rand(24);
  let ticket = rand(24);
  let ticketIssuedAt = Date.now();
  let kept = {};
  let fell = false;

  const rooms = new Map(); // id -> { seen, again, mailPollers, letters, fromHook }
  const pages = new Set(); // { res, beat } for /feed
  const boardStore = new BoardStore({ homeDir });
  const terminalManager = new TerminalManager({
    ...(options.spawnPty && { spawnPty: options.spawnPty }),
  });

  function dropPage(page) {
    clearInterval(page.beat);
    pages.delete(page);
    try {
      if (!page.res.destroyed && !page.res.writableEnded) page.res.end();
    } catch {
      // Ignore stream close errors
    }
  }

  function broadcast(text) {
    for (const page of pages) {
      try {
        if (page.res.destroyed || page.res.writableEnded) {
          dropPage(page);
          continue;
        }
        page.res.write(text);
      } catch {
        dropPage(page);
      }
    }
  }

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

  async function sendReplay(id, targetRes = null) {
    const r = rooms.get(id);
    if (!r) return;
    const history = await watcher.getHistoryRows(id);
    if (history && history.length > 0) {
      r.again = false;
      const chunk = history.map((ev) => `${id}\t${JSON.stringify(ev)}\n`).join('');
      if (targetRes) {
        if (!targetRes.destroyed && !targetRes.writableEnded) targetRes.write(chunk);
      } else {
        broadcast(chunk);
      }
      return;
    }
    r.again = true;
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
    onPendingReplaced(oldId, newId, ambiguousIds) {
      rooms.delete(oldId);
      broadcast(`\t${JSON.stringify({ off: oldId, why: 'end', replacedBy: newId })}\n`);
      terminalManager.retargetSessionId(oldId, newId, ambiguousIds);
      getRoom(newId, false);
      // The watcher assigns the transcript's inherited floor after this callback returns.
      queueMicrotask(() => sendReplay(newId));
    },
  });

  function hasPass(req) {
    const cookiePass = parseCookies(req).pass;
    return Boolean(cookiePass && safeEqual(cookiePass, pass));
  }

  function hasKey(req) {
    const headerKey = req.headers['x-key'];
    return typeof headerKey === 'string' && safeEqual(headerKey, key);
  }

  function queueInboxFallback(sessionId, letter) {
    const file = join(inboxDir, `${sessionId.replace(/[^A-Za-z0-9_-]/g, '')}.jsonl`);
    writeFileSync(file, JSON.stringify({ ...letter, ts: Date.now() }) + '\n', {
      flag: 'a',
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  let port = 0;

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      const pathname = url.pathname;
      const hostHeader = req.headers.host;
      const expectedHost = `127.0.0.1:${port}`;
      const origin = req.headers.origin;
      const fetchSite = req.headers['sec-fetch-site'];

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

      if (handlePublicStaticRoute({ req, res, url, pathname, rand, sketchDir, realSketchDir })) {
        return;
      }

      if (pathname === '/enter' && req.method === 'POST') {
        const given = await readBody(req, 200);
        const expired = ticketTtlMs > 0 && Date.now() - ticketIssuedAt > ticketTtlMs;
        if (!ticket || expired || !safeEqual(given, ticket)) {
          if (expired) {
            ticket = null;
            ticketIssuedAt = 0;
          }
          res.writeHead(403).end();
          return;
        }
        ticket = null;
        ticketIssuedAt = 0;
        res.writeHead(204, {
          'Set-Cookie': `pass=${pass}; Path=/; HttpOnly; SameSite=Strict`,
        });
        res.end();
        return;
      }

      const isHookRoute = pathname === '/rows' || pathname === '/mail';
      const isBoardRoute =
        pathname === '/board' ||
        pathname.startsWith('/board/') ||
        pathname === '/projects' ||
        pathname.startsWith('/projects/');
      const authorized = isHookRoute
        ? hasKey(req)
        : isBoardRoute
          ? (hasPass(req) || hasKey(req))
          : hasPass(req);
      if (!authorized) {
        res.writeHead(403).end();
        return;
      }

      const rawSessionId = url.searchParams.get('s') ?? '';
      const hintProvider = url.searchParams.get('p') ?? 'antigravity';
      if (rawSessionId && !SESSION_ID_RE.test(rawSessionId)) {
        res.writeHead(400).end();
        return;
      }
      const sessionId = rawSessionId ? normalizeSessionId(rawSessionId, hintProvider).id : '';

      if (pathname === '/rows' && req.method === 'POST') {
        if (!SESSION_ID_RE.test(rawSessionId)) {
          res.writeHead(400).end();
          return;
        }
        const body = await readBody(req, BODY_MAX);
        if (url.searchParams.has('bye')) {
          rooms.delete(sessionId);
          broadcast(`\t${JSON.stringify({ off: sessionId, why: 'end' })}\n`);
          sendJson(res, 200, { k: reply, open: pages.size > 0, again: false });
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
        sendJson(res, 200, { k: reply, open: isOpen, again });
        return;
      }

      if (pathname === '/mail' && req.method === 'POST') {
        if (!SESSION_ID_RE.test(rawSessionId)) {
          res.writeHead(400).end();
          return;
        }
        const r = rooms.get(sessionId);
        if (!r) {
          res.writeHead(409).end();
          return;
        }
        if (r.letters.length === 0) {
          await new Promise((doneWait) => {
            let timer;
            const waiter = () => {
              clearTimeout(timer);
              r.mailPollers.delete(waiter);
              req.off('close', waiter);
              doneWait();
            };
            timer = setTimeout(waiter, HOLD_MS);
            r.mailPollers.add(waiter);
            req.on('close', waiter);
          });
        }
        if (req.destroyed || res.destroyed || res.writableEnded) return;
        const batch = r.letters.splice(0, r.letters.length);
        for (const l of batch) l.resolveTook(true);
        const payload = `${JSON.stringify({ k: reply })}\n${batch.map((l) => l.text).join('\n')}\n`;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(payload);
        return;
      }

      if (pathname === '/tell' && req.method === 'POST') {
        if (!SESSION_ID_RE.test(rawSessionId)) {
          res.writeHead(400).end();
          return;
        }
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

        // If a hook poller is listening, hand off directly; otherwise store in inbox for next hook
        let took = false;
        if (r.mailPollers.size > 0) {
          took = await new Promise((resolveTell) => {
            let timer;
            const letter = {
              text,
              resolveTook: (val) => {
                clearTimeout(timer);
                resolveTell(val);
              },
            };
            r.letters.push(letter);
            for (const w of [...r.mailPollers]) w();
            timer = setTimeout(() => {
              const idx = r.letters.indexOf(letter);
              if (idx >= 0) {
                r.letters.splice(idx, 1);
                resolveTell(false);
              }
            }, TELL_MS);
          });
        } else {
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
        sendJson(res, 200, { took });
        return;
      }

      if (pathname === '/feed') {
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Transfer-Encoding': 'chunked',
        });
        for (const [id] of [...rooms]) {
          if (req.destroyed || res.destroyed || res.writableEnded) return;
          res.write(`\t${JSON.stringify({ on: id })}\n`);
          await sendReplay(id, res);
        }
        if (req.destroyed || res.destroyed || res.writableEnded) return;
        const page = { res, beat: null };
        page.beat = setInterval(() => {
          try {
            if (res.destroyed || res.writableEnded) {
              dropPage(page);
              return;
            }
            res.write('\t{"beat":1}\n');
          } catch {
            dropPage(page);
          }
        }, 2000);
        pages.add(page);
        req.on('close', () => dropPage(page));
        res.on('close', () => dropPage(page));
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
          const parsed = await readJson(req, res, LETTER_MAX, { allowEmpty: false, errorBody: null });
          if (!parsed) return;
          if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
            res.writeHead(400).end();
            return;
          }
          kept = parsed.data;
          res.writeHead(204).end();
        } else {
          sendJson(res, 200, { fell, kept });
          fell = false;
        }
        return;
      }

      if (pathname === '/bye' && req.method === 'POST') {
        res.writeHead(204).end();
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

      if (
        await handleFileRoute({
          req,
          res,
          url,
          pathname,
          sketchDir,
          realHomeDir,
          pluginSrc,
          pluginDst,
          rootDir: ROOT,
          watcher,
          options,
        })
      ) {
        return;
      }

      if (
        await handleTerminalRoute({
          req,
          res,
          url,
          pathname,
          watcher,
          terminalManager,
          getRoom,
          sendReplay,
          options,
        })
      ) {
        return;
      }

      if (
        await handleBoardRoute({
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
        })
      ) {
        return;
      }

      res.writeHead(404).end();
    } catch (err) {
      const status = err?.statusCode === 413 ? 413 : 500;
      if (!res.headersSent) {
        res.writeHead(status, status === 413 ? { Connection: 'close' } : undefined);
      }
      if (!res.writableEnded) res.end();
    }
  });

  function writeLiveJson() {
    const tmp = `${liveFile}.new`;
    writeFileSync(
      tmp,
      JSON.stringify({ port, key, reply, pid: process.pid, made: Date.now() }),
      { encoding: 'utf8', mode: 0o600 },
    );
    renameSync(tmp, liveFile);
  }

  function cleanup() {
    watcher.stop();
    terminalManager.closeAll();
    for (const page of [...pages]) {
      clearInterval(page.beat);
      pages.delete(page);
      try {
        page.res.end();
        page.res.destroy();
      } catch {
        // Ignore
      }
    }
    for (const r of rooms.values()) {
      for (const w of [...r.mailPollers]) w();
      for (const l of r.letters.splice(0, r.letters.length)) l.resolveTook(false);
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
      const onFallbackError = (err) => rejectListen(err);
      const onFirstError = (err) => {
        if (!preferredPort) return rejectListen(err);
        server.once('error', onFallbackError);
        server.listen(0, '127.0.0.1', () => {
          server.off('error', onFallbackError);
          resolveListen();
        });
      };
      server.once('error', onFirstError);
      server.listen(preferredPort, '127.0.0.1', () => {
        server.off('error', onFirstError);
        resolveListen();
      });
    });

    const addr = server.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
    writeFileSync(portFile, String(port), { encoding: 'utf8', mode: 0o600 });
    writeLiveJson();
    watcher.start();

    ticket = ticket || rand(24);
    ticketIssuedAt = Date.now();
    const appUrl = `http://127.0.0.1:${port}/?demo=live#${ticket}`;
    return { port, key, reply, ticket, url: appUrl };
  }

  async function stop() {
    cleanup();
    server.closeAllConnections?.();
    await new Promise((resolveClose) => server.close(() => resolveClose()));
  }

  return { server, start, stop, getRoom, rooms, terminalManager, boardStore };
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
