import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  getProvider,
  normalizeSessionId,
  PROVIDERS,
} from '../host/providers/registry.mjs';
import { buildCanonicalHistoryBundle, canonicalizeTool } from '../host/providers/base.mjs';
import { summarizeClaudeEntries, ClaudeProvider } from '../host/providers/claude.mjs';
import { summarizeCodexEntries, CodexProvider, parseCodexToolCall } from '../host/providers/codex.mjs';
import { OpenCodeProvider } from '../host/providers/opencode.mjs';
import { MultiProviderWatcher } from '../host/watcher.mjs';
import { createHostServer } from '../host/server.mjs';
import { buildLaunchCommand, launchSession, shellQuote } from '../host/launcher.mjs';
import { TerminalManager } from '../host/terminals.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));

test('provider registry normalizes prefixed and unprefixed session IDs cleanly', () => {
  assert.equal(getProvider('cc').id, 'claude');
  assert.equal(getProvider('cx').id, 'codex');
  assert.equal(getProvider('oc').id, 'opencode');
  assert.equal(getProvider('unknown').id, 'antigravity');

  const n1 = normalizeSessionId('abc-123', 'claude');
  assert.equal(n1.id, 'cc_abc-123');
  assert.equal(n1.provider.id, 'claude');

  const n2 = normalizeSessionId('cx_rollout_1', 'antigravity');
  assert.equal(n2.id, 'cx_rollout_1');
  assert.equal(n2.provider.id, 'codex');

  assert.equal(Object.keys(PROVIDERS).length, 4);
});

test('canonicalizeTool unifies Antigravity, Claude, Codex, and OpenCode tool names', () => {
  assert.equal(canonicalizeTool('exec_command', { command: ['npm', 'test'] })[0], 'Bash');
  assert.equal(canonicalizeTool('exec_command', { command: ['npm', 'test'] })[1].command, 'npm test');
  assert.equal(canonicalizeTool('apply_patch', { file_path: 'a.js', patch: '+ok' })[0], 'Edit');
  assert.equal(canonicalizeTool('view_file', { AbsolutePath: '/tmp/x.js' })[1].file_path, '/tmp/x.js');
});

test('ClaudeProvider summarizes and parses Claude Code JSONL transcripts', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'tao-claude-'));
  try {
    const file = join(tmpDir, 'sess1.jsonl');
    const lines = [
      JSON.stringify({
        type: 'user',
        timestamp: '2027-01-01T12:00:00Z',
        cwd: '/Users/dev/my-app',
        message: { role: 'user', content: 'Fix login bug' },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2027-01-01T12:00:05Z',
        message: {
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          stop_reason: 'end_turn',
          usage: { input_tokens: 1500 },
          content: [
            { type: 'tool_use', id: 'tu_1', name: 'Read', input: { file_path: 'src/auth.ts' } },
            { type: 'text', text: 'Fixed the bug in auth.ts.' },
          ],
        },
      }),
    ];
    writeFileSync(file, lines.join('\n') + '\n', 'utf8');

    const entries = lines.map((l) => JSON.parse(l));
    const meta = summarizeClaudeEntries(entries, 'sess1');
    assert.equal(meta.title, 'Fix login bug');
    assert.equal(meta.root, '/Users/dev/my-app');
    assert.equal(meta.model, 'claude-sonnet-4-5');

    const prov = new ClaudeProvider();
    prov.sessions.set('cc_sess1', {
      id: 'cc_sess1',
      rawId: 'sess1',
      provider: 'claude',
      floor: 3,
      transcriptPath: file,
      ...meta,
    });
    const bundle = prov.getHistoryRows('cc_sess1');
    assert.equal(bundle[0].d.provider, 'claude');
    assert.equal(bundle[0].d.floor, 3);
    assert.equal(bundle[1].d.rows.length, 3);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CodexProvider summarizes and translates Codex JSONL sessions', () => {
  const entries = [
    { type: 'session_meta', timestamp: '2027-01-01T12:10:00Z', payload: { cwd: '/tmp/codex-proj', model: 'gpt-5-codex', aiTitle: 'Refactor parser' } },
    { type: 'event_msg', timestamp: '2027-01-01T12:10:02Z', payload: { type: 'user_message', message: 'Refactor parser cleanly' } },
    { type: 'event_msg', timestamp: '2027-01-01T12:10:05Z', payload: { type: 'exec_approval_request', call_id: 'c1', command: ['npm', 'test'] } },
  ];
  const summary = summarizeCodexEntries(entries, 'rollout_1');
  assert.equal(summary.title, 'Refactor parser');
  assert.equal(summary.model, 'gpt-5-codex');
  assert.equal(summary.status, 'wait');

  const prov = new CodexProvider();
  const events = [];
  const state = { id: 'cx_rollout_1', emittedModel: '', toolMap: new Map(), stepCounter: 0 };
  for (const e of entries) prov.translateEntry(state, e, events, false);
  assert.ok(events.some((ev) => ev.e === 'session.model' && ev.d.model === 'gpt-5-codex'));
  assert.ok(events.some((ev) => ev.e === 'permit' && ev.d.what === 'npm test'));
});

test('CodexProvider handles Codex 0.180+ task_started, wrapper filtering, commentary, exec tool calls, and syncTerminalForSession', async () => {
  const { EventEmitter } = await import('node:events');
  const { PassThrough } = await import('node:stream');
  const entries = [
    { type: 'session_meta', timestamp: '2027-01-01T15:36:43Z', payload: { cwd: '/tmp/repo-codex', model_provider: 'openai' } },
    { type: 'event_msg', timestamp: '2027-01-01T15:36:44Z', payload: { type: 'task_started', turn_id: 'turn_1' } },
    { type: 'response_item', timestamp: '2027-01-01T15:36:44Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n<cwd>/tmp/repo-codex</cwd>' }] } },
    { type: 'turn_context', timestamp: '2027-01-01T15:36:45Z', payload: { cwd: '/tmp/repo-codex', model: 'gpt-6.3-astra' } },
    { type: 'response_item', timestamp: '2027-01-01T15:36:46Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Gibt es Bugs?' }] } },
    { type: 'response_item', timestamp: '2027-01-01T15:36:47Z', payload: { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'Prüfe Code.' }] } },
    { type: 'response_item', timestamp: '2027-01-01T15:36:48Z', payload: { type: 'custom_tool_call', call_id: 'c_exec', name: 'exec', input: 'text(await tools.exec_command({cmd:"npm test"}))' } },
    { type: 'response_item', timestamp: '2027-01-01T15:36:49Z', payload: { type: 'custom_tool_call_output', call_id: 'c_exec', output: [{ type: 'input_text', text: 'All passed' }] } },
    { type: 'token_usage_record', timestamp: '2027-01-01T15:36:50Z', payload: { model: 'gpt-6.2-sol' } },
  ];

  const midSummary = summarizeCodexEntries(entries, 'rollout_real');
  assert.equal(midSummary.title, 'Gibt es Bugs?');
  assert.equal(midSummary.model, 'gpt-6.2-sol');
  assert.equal(midSummary.status, 'busy');

  const [toolName, toolInput] = parseCodexToolCall('exec', 'text(await tools.exec_command({cmd:"npm test"}))');
  assert.equal(toolName, 'Bash');
  assert.equal(toolInput.command, 'npm test');

  const prov = new CodexProvider();
  const evs = [];
  const state = { id: 'cx_real', emittedModel: '', toolMap: new Map(), stepCounter: 0, activeTurnId: '' };
  for (const e of entries) prov.translateEntry(state, e, evs, false);

  assert.equal(evs.filter((e) => e.e === 'prompt.submit').length, 1);
  assert.equal(evs.find((e) => e.e === 'prompt.submit').d.text, 'Gibt es Bugs?');
  assert.equal(evs.filter((e) => e.e === 'turn.complete').length, 0);
  assert.ok(evs.some((e) => e.e === 'step.tool' && e.d.name === 'Bash'));
  assert.ok(evs.some((e) => e.e === 'tool.done' && e.d.tool === 'Bash'));
  assert.ok(evs.some((e) => e.e === 'session.model' && e.d.model === 'gpt-6.2-sol'));

  prov.translateEntry(state, { type: 'event_msg', timestamp: '2027-01-01T15:36:55Z', payload: { type: 'task_complete', last_agent_message: 'Fertig.' } }, evs, false);
  assert.equal(evs.filter((e) => e.e === 'turn.complete').length, 1);

  // TerminalManager automatically binds an unbound running shell in matching cwd to active session floor
  const tm = new TerminalManager({
    spawnPty: () => {
      const p = new EventEmitter();
      p.stdout = new PassThrough();
      p.stdin = new PassThrough();
      p.stdin.writable = true;
      p.kill = () => {};
      return p;
    },
  });
  const tmpProj = mkdtempSync(join(tmpdir(), 'tao-autobind-'));
  try {
    const term = tm.create({ floor: 2, cwd: tmpProj, title: 'zsh' });
    const synced = tm.syncTerminalForSession({
      id: 'cx_real',
      floor: 4,
      provider: 'codex',
      providerShort: 'CX',
      accent: '#10A37F',
      root: tmpProj,
    });
    assert.equal(synced.id, term.id);
    assert.equal(synced.floor, 4);
    assert.equal(synced.provider, 'codex');
  } finally {
    tm.closeAll();
    rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('OpenCodeProvider reads SQLite session, message, and part tables cleanly', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = mkdtempSync(join(tmpdir(), 'tao-oc-'));
  const prevEnv = process.env.OPENCODE_DATA;
  process.env.OPENCODE_DATA = tmpDir;
  try {
    const db = new DatabaseSync(join(tmpDir, 'opencode.db'));
    db.exec(`
      CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT, directory TEXT, time_created INTEGER, time_updated INTEGER);
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER);
    `);
    const now = Date.now();
    db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?)').run('ses_oc_1', 'Build API', '/tmp/api', now - 1000, now);
    db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('msg_1', 'ses_oc_1', JSON.stringify({ role: 'user' }));
    db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('prt_1', 'msg_1', 'ses_oc_1', JSON.stringify({ type: 'text', text: 'Create REST endpoint' }), now - 500);
    db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('msg_2', 'ses_oc_1', JSON.stringify({ role: 'assistant', providerID: 'anthropic', modelID: 'claude-sonnet-4-5' }));
    db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('prt_2', 'msg_2', 'ses_oc_1', JSON.stringify({ type: 'text', text: 'Endpoint created.' }), now);
    db.close();

    const prov = new OpenCodeProvider();
    const active = [];
    await prov.scan({
      assignFloor: () => 5,
      onSessionActive: (s) => active.push(s),
      onEvents: () => {},
    });
    assert.equal(active.length, 1);
    assert.equal(active[0].id, 'oc_ses_oc_1');
    assert.equal(active[0].floor, 5);
    assert.equal(active[0].model, 'anthropic/claude-sonnet-4-5');

    const bundle = await prov.getHistoryRows('oc_ses_oc_1');
    assert.equal(bundle[0].d.provider, 'opencode');
    assert.equal(bundle[1].d.rows.length, 2);
  } finally {
    if (prevEnv === undefined) delete process.env.OPENCODE_DATA;
    else process.env.OPENCODE_DATA = prevEnv;
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('MultiProviderWatcher assigns persistent skyscraper floors across hooks and providers', () => {
  const watcher = new MultiProviderWatcher({ onEvents: () => {}, onSessionActive: () => {} });
  const ag = watcher.markHookActive('conv_1', 'antigravity', { title: 'AG Task' });
  const cc = watcher.markHookActive('sess_2', 'claude', { title: 'Claude Task' });
  const cx = watcher.markHookActive('roll_3', 'codex', { title: 'Codex Task' });

  assert.equal(ag.id, 'ag_conv_1');
  assert.equal(ag.floor, 2);
  assert.equal(cc.floor, 3);
  assert.equal(cx.floor, 4);

  // Subsequent updates preserve assigned floor
  const ccAgain = watcher.markHookActive('sess_2', 'claude', { title: 'Updated' });
  assert.equal(ccAgain.floor, 3);
});

test('server serves /providers, /sessions, and /src/phone.js safely', async () => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-srv-'));
  const host = createHostServer({ home: tmpHome, port: 0, quiet: true });
  const info = await host.start();
  try {
    const base = `http://127.0.0.1:${info.port}`;
    const enterRes = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
    const cookie = enterRes.headers.get('set-cookie').split(';')[0];

    const provRes = await fetch(`${base}/providers`, { headers: { Cookie: cookie } });
    assert.equal(provRes.status, 200);
    const provs = await provRes.json();
    assert.deepEqual(provs.map((p) => p.id), ['antigravity', 'claude', 'codex', 'opencode']);

    const sesRes = await fetch(`${base}/sessions`, { headers: { Cookie: cookie } });
    assert.equal(sesRes.status, 200);
    assert.ok(Array.isArray(await sesRes.json()));

    const phoneJs = await fetch(`${base}/src/phone.js`, { headers: { Cookie: cookie } });
    assert.equal(phoneJs.status, 200);
  } finally {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('launcher safely quotes args, detects missing binaries, and launches mocked sessions', () => {
  assert.equal(shellQuote("a'b"), "'a'\\''b'");
  const claudeCmd = buildLaunchCommand({
    providerId: 'claude',
    cwd: '/tmp/my repo',
    prompt: "fix 'bug'",
    binPath: '/usr/local/bin/claude',
  });
  assert.equal(claudeCmd.command, "cd '/tmp/my repo' && '/usr/local/bin/claude' 'fix '\\''bug'\\'''");

  const missing = launchSession({
    provider: 'codex',
    cwd: tmpdir(),
    checkFn: () => ({ available: false, binary: 'codex' }),
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.error, 'binary_missing');

  const badDir = launchSession({
    provider: 'claude',
    cwd: '/nonexistent/agent-office-dir-xyz',
  });
  assert.equal(badDir.ok, false);
  assert.equal(badDir.error, 'invalid_cwd');

  let capturedPlan = null;
  const ok = launchSession({
    provider: 'codex',
    cwd: tmpdir(),
    prompt: 'Write unit tests',
    checkFn: () => ({ available: true, binary: '/usr/local/bin/codex' }),
    runner: (plan) => {
      capturedPlan = plan;
      return { launched: true };
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.provider, 'codex');
  assert.ok(capturedPlan?.command.includes('Write unit tests'));
});

test('MultiProviderWatcher inherits pending floor and POST /sessions/new creates a live floor', async () => {
  const replaced = [];
  const watcher = new MultiProviderWatcher({
    onEvents: () => {},
    onSessionActive: () => {},
    onPendingReplaced: (oldId, newId) => replaced.push([oldId, newId]),
  });
  const pending = watcher.createPendingOffice({ provider: 'claude', cwd: '/tmp/proj-a', prompt: 'Hello' });
  assert.equal(pending.floor, 2);

  const realFloor = watcher.assignFloor('cc_real_1', 'claude', '/tmp/proj-a');
  assert.equal(realFloor, 2);
  assert.deepEqual(replaced, [[pending.id, 'cc_real_1']]);

  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-new-'));
  const tmpProj = mkdtempSync(join(tmpdir(), 'tao-proj-'));
  const host = createHostServer({
    home: tmpHome,
    port: 0,
    quiet: true,
    checkProviderBinary: () => ({ available: true, binary: '/usr/local/bin/claude' }),
    launchRunner: () => ({ launched: true }),
  });
  const info = await host.start();
  try {
    const base = `http://127.0.0.1:${info.port}`;
    const enterRes = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
    const cookie = enterRes.headers.get('set-cookie').split(';')[0];

    const newRes = await fetch(`${base}/sessions/new`, {
      method: 'POST',
      headers: { Cookie: cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'claude', cwd: tmpProj, prompt: 'Inspect repo', target: 'external' }),
    });
    assert.equal(newRes.status, 200);
    const created = await newRes.json();
    assert.equal(created.ok, true);
    assert.equal(created.provider, 'claude');
    assert.ok(created.floor >= 2);

    const shelfRes = await fetch(`${base}/sessions`, { headers: { Cookie: cookie } });
    const shelf = await shelfRes.json();
    assert.ok(shelf.some((s) => s.id === created.id && s.floor === created.floor));
  } finally {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(tmpProj, { recursive: true, force: true });
  }
});

test('pty-runner.py spawns a real pseudo-terminal and emits JSON data + exit frames', () => {
  const runner = join(ROOT_DIR, 'host', 'pty-runner.py');
  const res = spawnSync(
    'python3',
    ['-u', runner, '--cwd', tmpdir(), '--cols', '80', '--rows', '24', '--', '/bin/sh', '-c', 'printf PTY_WORKS_OK'],
    { input: '', encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(res.status, 0);
  const frames = res.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const combined = frames
    .filter((f) => f.t === 'data')
    .map((f) => Buffer.from(f.b64, 'base64').toString('utf8'))
    .join('');
  assert.match(combined, /PTY_WORKS_OK/);
  assert.ok(frames.some((f) => f.t === 'exit' && f.code === 0));
});

test('host serves vendored xterm ESM assets and manages multi-tab sidebar terminals per floor', async () => {
  const { EventEmitter } = await import('node:events');
  const { PassThrough } = await import('node:stream');
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-term-'));
  const tmpProj = mkdtempSync(join(tmpdir(), 'tao-term-proj-'));

  const spawned = [];
  const fakeSpawnPty = ({ id, cwd, cols, rows, command }) => {
    const proc = new EventEmitter();
    proc.stdout = new PassThrough();
    proc.stdin = new PassThrough();
    proc.stdin.writable = true;
    proc.kill = () => {};
    spawned.push({ id, cwd, cols, rows, command, proc });
    setImmediate(() => {
      proc.stdout.write(JSON.stringify({ t: 'data', b64: Buffer.from(`ready:${command || 'zsh'}\r\n`).toString('base64') }) + '\n');
    });
    return proc;
  };

  const host = createHostServer({
    home: tmpHome,
    port: 0,
    quiet: true,
    spawnPty: fakeSpawnPty,
    checkProviderBinary: () => ({ available: true, binary: '/usr/local/bin/codex' }),
  });
  const info = await host.start();
  try {
    const base = `http://127.0.0.1:${info.port}`;
    const enterRes = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
    const cookie = enterRes.headers.get('set-cookie').split(';')[0];

    // Vendored xterm ESM + CSS assets
    const xtermRes = await fetch(`${base}/lib/@xterm/xterm/lib/xterm.mjs`, { headers: { Cookie: cookie } });
    assert.equal(xtermRes.status, 200);
    const fitRes = await fetch(`${base}/lib/@xterm/addon-fit/lib/addon-fit.mjs`, { headers: { Cookie: cookie } });
    assert.equal(fitRes.status, 200);

    // Create a shell tab bound to floor 3
    const termRes = await fetch(`${base}/term/new`, {
      method: 'POST',
      headers: { Cookie: cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ floor: 3, provider: 'claude', cwd: tmpProj, title: 'dev-shell' }),
    });
    assert.equal(termRes.status, 200);
    const { terminal } = await termRes.json();
    assert.equal(terminal.floor, 3);
    assert.equal(terminal.title, 'dev-shell');

    // Rebind floor & resize
    const bindRes = await fetch(`${base}/term/bind?id=${encodeURIComponent(terminal.id)}`, {
      method: 'POST',
      headers: { Cookie: cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ floor: 5 }),
    });
    assert.equal(bindRes.status, 200);
    const bound = await bindRes.json();
    assert.equal(bound.terminal.floor, 5);

    const resizeRes = await fetch(`${base}/term/resize?id=${encodeURIComponent(terminal.id)}`, {
      method: 'POST',
      headers: { Cookie: cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ cols: 110, rows: 35 }),
    });
    assert.equal(resizeRes.status, 204);

    // Create CLI office via elevator directly in sidebar
    const newSesRes = await fetch(`${base}/sessions/new`, {
      method: 'POST',
      headers: { Cookie: cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'codex', cwd: tmpProj, prompt: 'Run audit', target: 'sidebar' }),
    });
    assert.equal(newSesRes.status, 200);
    const newSes = await newSesRes.json();
    assert.equal(newSes.target, 'sidebar');
    assert.ok(newSes.terminalId);

    const listRes = await fetch(`${base}/term/list`, { headers: { Cookie: cookie } });
    const list = await listRes.json();
    assert.equal(list.length, 2);

    const closeRes = await fetch(`${base}/term/close?id=${encodeURIComponent(terminal.id)}`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(closeRes.status, 204);
  } finally {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(tmpProj, { recursive: true, force: true });
  }
});
