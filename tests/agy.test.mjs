import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildCliCommand,
  buildLaunchCommand,
  buildSidebarArgs,
  launchSession,
} from '../host/launcher.mjs';
import { createHostServer } from '../host/server.mjs';
import { TerminalManager } from '../host/terminals.mjs';

test('launcher builds interactive agy commands for CLI mode and keeps Desktop App for app mode', () => {
  assert.equal(
    buildCliCommand({ providerId: 'antigravity', prompt: "Fix 'tests'", binPath: '/usr/local/bin/agy', cwd: '/tmp/app' }),
    "'/usr/local/bin/agy' -i 'Fix '\\''tests'\\'''",
  );
  assert.equal(
    buildCliCommand({ providerId: 'antigravity', prompt: '', binPath: '/usr/local/bin/agy', cwd: '/tmp/app' }),
    "'/usr/local/bin/agy'",
  );

  assert.deepEqual(
    buildSidebarArgs({ providerId: 'antigravity', prompt: 'Audit auth', binary: '/usr/local/bin/agy', cwd: '/tmp/app' }),
    ['/usr/local/bin/agy', '-i', 'Audit auth'],
  );
  assert.deepEqual(
    buildSidebarArgs({ providerId: 'antigravity', prompt: '', binary: '/usr/local/bin/agy', cwd: '/tmp/app' }),
    ['/usr/local/bin/agy'],
  );

  const cliPlan = buildLaunchCommand({
    providerId: 'antigravity',
    cwd: '/tmp/my repo',
    prompt: 'Check logs',
    binPath: '/usr/local/bin/agy',
    mode: 'cli',
  });
  assert.equal(cliPlan.type, 'terminal');
  assert.equal(cliPlan.command, "cd '/tmp/my repo' && '/usr/local/bin/agy' -i 'Check logs'");

  const appPlan = buildLaunchCommand({
    providerId: 'antigravity',
    cwd: '/tmp/my repo',
    prompt: 'Check logs',
    mode: 'app',
  });
  assert.equal(appPlan.type, 'app');
  assert.equal(appPlan.command, "open -a Antigravity '/tmp/my repo'");

  const missingCli = launchSession({
    provider: 'antigravity',
    cwd: tmpdir(),
    mode: 'cli',
    checkFn: () => ({ available: true, appAvailable: true, cliAvailable: false, cliBinary: null, binary: '/Applications/Antigravity.app' }),
  });
  assert.equal(missingCli.ok, false);
  assert.equal(missingCli.error, 'binary_missing');
  assert.equal(missingCli.binary, 'agy');
});

test('POST /sessions/new and /term/new launch agy in sidebar terminals and support external Desktop App mode', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-agy-home-'));
  const tmpProj = mkdtempSync(join(tmpdir(), 'tao-agy-proj-'));
  t.after(() => {
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(tmpProj, { recursive: true, force: true });
  });

  const spawned = [];
  let externalLaunched = null;
  const host = createHostServer({
    home: tmpHome,
    port: 0,
    quiet: true,
    spawnPty: (opts) => {
      spawned.push(opts);
      return Object.assign(new EventEmitter(), { write() {}, resize() {}, kill() {} });
    },
    checkProviderBinary: (prov) => {
      if (prov === 'antigravity') {
        return {
          provider: 'antigravity',
          available: true,
          appAvailable: true,
          cliAvailable: true,
          cliBinary: '/opt/bin/agy',
          binary: '/opt/bin/agy',
          kind: 'cli',
        };
      }
      return { provider: prov, available: true, binary: `/opt/bin/${prov}`, kind: 'cli' };
    },
    launchRunner: (plan) => {
      externalLaunched = plan;
      return { launched: true, clipboardCopied: !!plan.prompt };
    },
  });

  const info = await host.start();
  t.after(() => host.stop());
  const base = `http://127.0.0.1:${info.port}`;
  const enterRes = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
  const cookie = enterRes.headers.get('set-cookie').split(';')[0];

  // 1. New Antigravity CLI session in sidebar terminal
  const resCli = await fetch(`${base}/sessions/new`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      provider: 'antigravity',
      cwd: tmpProj,
      prompt: 'Fix tests',
      target: 'sidebar',
      mode: 'cli',
    }),
  });
  assert.equal(resCli.status, 200);
  const cliData = await resCli.json();
  assert.equal(cliData.ok, true);
  assert.equal(cliData.target, 'sidebar');
  assert.ok(cliData.terminalId);
  assert.deepEqual(spawned[0].argv, ['/opt/bin/agy', '-i', 'Fix tests']);

  // 2. Quick-launch + agy from Terminal Sidebar (/term/new)
  const resTerm = await fetch(`${base}/term/new`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      floor: 3,
      provider: 'antigravity',
      launchCli: 'antigravity',
      cwd: tmpProj,
      title: 'agy',
    }),
  });
  assert.equal(resTerm.status, 200);
  const termData = await resTerm.json();
  assert.equal(termData.ok, true);
  assert.equal(termData.terminal.command, "'/opt/bin/agy'");

  // 3. Explicit Desktop App mode still uses external launch
  const resApp = await fetch(`${base}/sessions/new`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      provider: 'antigravity',
      cwd: tmpProj,
      prompt: 'Open in IDE',
      target: 'external',
      mode: 'app',
    }),
  });
  assert.equal(resApp.status, 200);
  const appData = await resApp.json();
  assert.equal(appData.ok, true);
  assert.equal(appData.target, 'external');
  assert.equal(externalLaunched?.type, 'app');
  assert.ok(externalLaunched?.command.includes('open -a Antigravity'));
});

test('/term/new rejects launchCli=antigravity cleanly if agy CLI is missing', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-agy-miss-'));
  t.after(() => rmSync(tmpHome, { recursive: true, force: true }));

  const host = createHostServer({
    home: tmpHome,
    port: 0,
    quiet: true,
    checkProviderBinary: () => ({
      provider: 'antigravity',
      available: true,
      appAvailable: true,
      cliAvailable: false,
      cliBinary: null,
      binary: '/Applications/Antigravity.app',
    }),
  });
  const info = await host.start();
  t.after(() => host.stop());
  const base = `http://127.0.0.1:${info.port}`;
  const enterRes = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
  const cookie = enterRes.headers.get('set-cookie').split(';')[0];

  const res = await fetch(`${base}/term/new`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ launchCli: 'antigravity', floor: 2 }),
  });
  assert.equal(res.status, 400);
  const err = await res.json();
  assert.equal(err.error, 'binary_missing');
  assert.equal(err.binary, 'agy');
});

test('launcher prepends -- before claude and codex prompts in buildCliCommand', () => {
  assert.equal(
    buildCliCommand({ providerId: 'claude', prompt: '--dangerously-skip-permissions', binPath: '/usr/local/bin/claude' }),
    "'/usr/local/bin/claude' -- '--dangerously-skip-permissions'",
  );
  assert.equal(
    buildCliCommand({ providerId: 'codex', prompt: 'Audit', binPath: '/usr/local/bin/codex' }),
    "'/usr/local/bin/codex' -- 'Audit'",
  );
});

test('host enforces ticket rotation/expiry, Sec-Fetch-Site on POST, safe /open, /keep, /read, /media, /term/new, and 413', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-sec-home-'));
  const tmpWork = mkdtempSync(join(tmpdir(), 'tao-sec-work-'));
  t.after(() => {
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(tmpWork, { recursive: true, force: true });
  });

  const spawned = [];
  const host = createHostServer({
    home: tmpHome,
    port: 0,
    quiet: false,
    ticketMs: 5000,
    spawnPty: (opts) => {
      spawned.push(opts);
      return Object.assign(new EventEmitter(), { kill() {} });
    },
  });
  const info = await host.start();
  t.after(() => host.stop());
  const base = `http://127.0.0.1:${info.port}`;

  // 1. GET / redirect must NOT leak #ticket in Location
  const redir = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(redir.status, 302);
  assert.equal(redir.headers.get('location'), '/?demo=live');

  // 2. Single-use ticket invalidates after first POST /enter (even when quiet=false)
  const enter1 = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
  assert.equal(enter1.status, 204);
  const cookie = enter1.headers.get('set-cookie').split(';')[0];
  const enter2 = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
  assert.equal(enter2.status, 403);

  // 3. Sec-Fetch-Site enforced on POST as well as GET
  const crossPost = await fetch(`${base}/keep`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' },
    body: '{"ok":true}',
  });
  assert.equal(crossPost.status, 403);

  // 4. /term/new ignores caller-supplied payload.command injection
  const termRes = await fetch(`${base}/term/new`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ floor: 2, cwd: tmpWork, command: 'rm -rf /tmp/evil' }),
  });
  assert.equal(termRes.status, 200);
  const termJson = await termRes.json();
  assert.equal(termJson.terminal.command, '');
  assert.equal(spawned[0].command, '');

  // 5. /open rejects Windows shell metacharacters and non-http(s) URLs
  for (const badUrl of ['https://example.com/?a=1&calc.exe', 'https://example.com/^foo', 'file:///etc/passwd']) {
    const openRes = await fetch(`${base}/open?u=${encodeURIComponent(badUrl)}`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(openRes.status, 400);
  }

  // 6. /keep validates JSON and returns serialized JSON
  const badKeep = await fetch(`${base}/keep`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: '{"broken":',
  });
  assert.equal(badKeep.status, 400);
  const goodKeep = await fetch(`${base}/keep`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ at: 123 }),
  });
  assert.equal(goodKeep.status, 204);
  const gotKeep = await fetch(`${base}/keep`, { headers: { Cookie: cookie } }).then((r) => r.json());
  assert.deepEqual(gotKeep, { fell: false, kept: { at: 123 } });

  // 7. /read blocks homeDir files and handles normal files; /media handles 0-byte files cleanly
  const secretFile = join(tmpHome, 'live.json');
  assert.equal((await fetch(`${base}/read?p=${encodeURIComponent(secretFile)}`, { headers: { Cookie: cookie } })).status, 415);

  const emptyClip = join(tmpWork, 'empty.mp4');
  writeFileSync(emptyClip, Buffer.alloc(0));
  const media200 = await fetch(`${base}/media?p=${encodeURIComponent(emptyClip)}`, { headers: { Cookie: cookie } });
  assert.equal(media200.status, 200);
  assert.equal(media200.headers.get('content-length'), '0');
  const media416 = await fetch(`${base}/media?p=${encodeURIComponent(emptyClip)}`, {
    headers: { Cookie: cookie, Range: 'bytes=0-10' },
  });
  assert.equal(media416.status, 416);

  // 8. Oversized JSON body returns 413
  const bigBody = JSON.stringify({ data: 'a'.repeat(5000) });
  const res413 = await fetch(`${base}/term/bind?id=nonexistent`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: bigBody,
  });
  assert.equal(res413.status, 413);
});

test('TerminalManager escalates stuck closing tabs and pty-runner.py handles invalid input & stdin EOF cleanly', async (t) => {
  const tm = new TerminalManager({
    closeGraceMs: 40,
    spawnPty: () => Object.assign(new EventEmitter(), { kill() {} }),
  });
  const term = tm.create({ floor: 2, provider: 'codex', sessionId: 'cx_stuck', cwd: tmpdir(), argv: ['codex'] });
  assert.equal(tm.close(term.id), true);
  assert.equal(tm.findManagedSessionTerminal('cx_stuck')?.status, 'closing');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(tm.findManagedSessionTerminal('cx_stuck'), null);

  // pty-runner.py tolerates bad base64 & disallowed signal names, and exits cleanly when stdin closes
  const runner = fileURLToPath(new URL('../host/pty-runner.py', import.meta.url));
  const proc = spawn('python3', ['-u', runner, '--cwd', tmpdir(), '--cols', '80', '--rows', '24', '--', '/bin/sh', '-c', 'sleep 30'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => { try { proc.kill('SIGKILL'); } catch {} });

  proc.stdin.write(JSON.stringify({ t: 'in', b64: '!!!not-base64!!!' }) + '\n');
  proc.stdin.write(JSON.stringify({ t: 'sig', sig: 'SIGEVIL' }) + '\n');
  proc.stdin.end();

  const exitCode = await new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => rejectExit(new Error('pty-runner did not exit on stdin EOF')), 3000);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
  });
  assert.equal(exitCode, 0);
});
