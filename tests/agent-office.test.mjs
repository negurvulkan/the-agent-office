import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  getProvider,
  normalizeSessionId,
  PROVIDERS,
} from '../host/providers/registry.mjs';
import { buildCanonicalHistoryBundle, canonicalizeTool, makeContextMeasure, tailJsonlFile } from '../host/providers/base.mjs';
import { summarizeClaudeEntries, ClaudeProvider } from '../host/providers/claude.mjs';
import { AntigravityProvider } from '../host/providers/antigravity.mjs';
import { summarizeCodexEntries, CodexProvider, parseCodexToolCall } from '../host/providers/codex.mjs';
import { OpenCodeProvider } from '../host/providers/opencode.mjs';
import { MultiProviderWatcher } from '../host/watcher.mjs';
import { createHostServer } from '../host/server.mjs';
import { buildLaunchCommand, launchSession, shellQuote } from '../host/launcher.mjs';
import { TerminalManager } from '../host/terminals.mjs';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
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
  assert.ok(events.some((ev) => ev.e === 'permission.ask' && ev.d.tool === 'Bash' && ev.d.input?.command === 'npm test'));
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

test('Codex status reflects the latest event when a scan reads several turn events', async (t) => {
  const project = mkdtempSync(join(tmpdir(), 'tao-codex-status-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const file = join(project, 'rollout-status.jsonl');
  const id = 'cx_rollout-status';
  const event = (type, extra = {}) => ({ type: 'event_msg', payload: { type, ...extra } });

  for (const hookLive of [false, true]) {
    const watcher = new MultiProviderWatcher({ onSessionActive() {}, onEvents() {} });
    watcher.providers.antigravity.discover = () => [];
    watcher.providers.claude.discover = () => [];
    watcher.providers.opencode.scan = async () => {};
    watcher.providers.codex.discover = () => {
      const { mtimeMs, size } = statSync(file);
      return [{ id, rawId: 'rollout-status', transcriptPath: file, mtimeMs, size }];
    };

    const entries = [
      { type: 'session_meta', payload: { cwd: project, title: 'Original title' } },
      event('task_started'),
    ];
    const scan = async (...newEntries) => {
      entries.push(...newEntries);
      writeFileSync(file, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
      await watcher.scan();
    };
    const assertStatus = async (expected) => {
      const [session] = watcher.getSessionShelf();
      assert.equal(session.status, expected);
      assert.equal(session.title, 'Original title');
      const [past] = await watcher.getHistoryRows(id);
      assert.equal(past.d.state, expected);
    };

    await scan();
    if (hookLive) watcher.markHookActive(id, 'codex');
    await scan(event('task_complete'), event('user_message', { message: 'A new request' }));
    await assertStatus('busy');
    await scan(event('task_started'), event('exec_approval_request', { command: ['npm', 'test'] }));
    await assertStatus('wait');
    await scan(event('task_started'), event('task_complete'));
    await assertStatus('idle');
  }
});

test('a Codex hook and rollout UUID share the reserved floor when the hook arrives first', async (t) => {
  const project = mkdtempSync(join(tmpdir(), 'tao-codex-uuid-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const uuid = '01940abc-0000-7000-8000-000000000001';
  const rolloutName = `rollout-2027-01-01T10-00-00-${uuid}`;
  const file = join(project, rolloutName + '.jsonl');
  const contents = JSON.stringify({ type: 'session_meta', payload: { id: uuid, cwd: project } }) + '\n';
  writeFileSync(file, contents);

  const replaced = [];
  const watcher = new MultiProviderWatcher({
    onSessionActive() {},
    onEvents() {},
    onPendingReplaced: (...ids) => replaced.push(ids),
  });
  watcher.providers.antigravity.discover = () => [];
  watcher.providers.claude.discover = () => [];
  watcher.providers.opencode.scan = async () => {};
  const id = `cx_${uuid}`;
  const pending = watcher.createPendingOffice({ provider: 'codex', cwd: project });
  assert.equal(watcher.markHookActive(uuid.toUpperCase(), 'codex').id, id);

  watcher.providers.codex.discover = () => [{
    id: `cx_${rolloutName}`, rawId: rolloutName, transcriptPath: file, mtimeMs: 1, size: contents.length,
  }];
  await watcher.scan();
  await watcher.scan();
  assert.deepEqual(replaced, [[pending.id, id]]);
  assert.deepEqual(watcher.getSessionShelf().map(s => [s.id, s.floor]), [[id, pending.floor]]);
  assert.equal(watcher.getSessionMeta(id).resumeId, uuid);
});

test('parallel Codex launches in the same project cannot be reused by an ambiguous session ID', () => {
  const tm = new TerminalManager({ spawnPty: () => Object.assign(new EventEmitter(), { kill() {} }) });
  const watcher = new MultiProviderWatcher({
    onSessionActive() {},
    onEvents() {},
    onPendingReplaced: (...args) => tm.retargetSessionId(...args),
  });
  const cwd = tmpdir();
  for (let i = 0; i < 2; i++) {
    const pending = watcher.createPendingOffice({ provider: 'codex', cwd });
    tm.create({ floor: pending.floor, provider: 'codex', sessionId: pending.id, cwd, argv: ['codex'] });
  }
  watcher.assignFloor('cx_first', 'codex', cwd);
  watcher.assignFloor('cx_second', 'codex', cwd);
  assert.equal(tm.findManagedSessionTerminal('cx_first')?.resumeUncertain, true);
  assert.equal(tm.findManagedSessionTerminal('cx_second')?.resumeUncertain, true);
});

test('Codex resume uses the known UUID and directory, reuses only managed tabs, and serializes restarts', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-resume-'));
  t.after(() => rmSync(tmpHome, { recursive: true, force: true }));
  const project = join(tmpHome, "two projects' shared directory");
  mkdirSync(project);
  const uuid = '01940abc-0000-7000-8000-000000000001';
  const secondId = '01940abc-0000-7000-8000-000000000002';
  const transcripts = [uuid, secondId].map((id, index) => {
    const rawId = `rollout-2027-01-01T10-00-00-${id}`;
    const transcriptPath = join(tmpHome, rawId + '.jsonl');
    const entries = [
      { type: 'session_meta', payload: { id, cwd: project, title: `Session ${index + 1}` } },
      { type: 'event_msg', timestamp: new Date().toISOString(), payload: { type: index ? 'task_started' : 'task_complete' } },
    ];
    const contents = entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
    writeFileSync(transcriptPath, contents);
    return { id: `cx_${rawId}`, rawId, transcriptPath, mtimeMs: Date.now(), size: contents.length };
  });
  t.mock.method(CodexProvider.prototype, 'discover', () => transcripts);

  const spawned = [];
  const host = createHostServer({
    home: tmpHome,
    port: 0,
    quiet: true,
    checkProviderBinary: () => ({ available: true, binary: '/usr/local/bin/codex' }),
    spawnPty: (options) => {
      const proc = new EventEmitter();
      proc.kill = () => {};
      spawned.push({ ...options, proc });
      return proc;
    },
  });
  const info = await host.start();
  try {
    const base = `http://127.0.0.1:${info.port}`;
    const entry = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
    const cookie = entry.headers.get('set-cookie').split(';')[0];
    const post = (path, body) => fetch(base + path, {
      method: 'POST',
      headers: { Cookie: cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const id = `cx_${uuid}`;
    const shelf = await fetch(`${base}/sessions`, { headers: { Cookie: cookie } }).then(r => r.json());
    const session = shelf.find(s => s.id === id);
    assert.ok(session);
    const shell = host.terminalManager.create({ floor: session.floor, provider: 'codex', sessionId: id, cwd: project });

    const resume = (sessionId = id) => post('/term/resume', { sessionId, floor: 999, cwd: tmpHome, command: 'ignored' });
    const responses = await Promise.all([resume(), resume()]);
    assert.deepEqual(responses.map(r => r.status), [200, 200]);
    const [opened, repeated] = await Promise.all(responses.map(r => r.json()));
    assert.notEqual(opened.terminal.id, shell.id);
    assert.equal(opened.terminal.id, repeated.terminal.id);
    assert.equal(opened.terminal.floor, session.floor);
    assert.equal(opened.terminal.cwd, project);
    assert.equal(spawned.length, 2);
    assert.deepEqual(spawned[1].argv, ['/usr/local/bin/codex', 'resume', '-C', project, uuid]);
    assert.equal(spawned[1].command, '');

    const busy = await resume(`cx_${secondId}`);
    assert.equal(busy.status, 409);
    assert.equal((await busy.json()).error, 'session_busy');
    assert.equal((await resume('cx_unknown')).status, 404);
    assert.equal(spawned.length, 2);

    const close = await post(`/term/close?id=${opened.terminal.id}`, {});
    assert.equal(close.status, 204);
    const closing = await resume();
    assert.equal(closing.status, 409);
    assert.equal((await closing.json()).error, 'terminal_closing');
    spawned[1].proc.emit('exit', 0);
    assert.equal((await resume()).status, 200);
    assert.equal(spawned.length, 3);
    spawned[2].proc.emit('exit', 0);
    rmSync(project, { recursive: true, force: true });
    const missingDir = await resume();
    assert.equal(missingDir.status, 409);
    assert.equal((await missingDir.json()).error, 'invalid_cwd');
    assert.equal(spawned.length, 3);
  } finally {
    await host.stop();
  }
});

test('resume verifies each provider’s native session and skips desktop, active, and missing sessions', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-provider-resume-'));
  t.after(() => rmSync(tmpHome, { recursive: true, force: true }));
  const project = join(tmpHome, 'Project with spaces');
  mkdirSync(project);
  const timestamp = new Date(Date.now() - 60_000).toISOString();
  const cliId = '01940abc-0000-7000-8000-000000000003';
  const appId = '01940abc-0000-7000-8000-000000000004';
  const claudeId = '01940abc-0000-7000-8000-000000000005';
  const ocId = 'ses_native_123';

  function transcript(rawId, prefix, entries) {
    const transcriptPath = join(tmpHome, rawId + '.jsonl');
    const contents = entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
    writeFileSync(transcriptPath, contents);
    return { id: `${prefix}_${rawId}`, rawId, transcriptPath, mtimeMs: Date.now(), size: contents.length };
  }
  const claudeRows = [transcript(claudeId, 'cc', [{
    type: 'user', sessionId: appId, cwd: tmpHome, timestamp,
    message: { content: 'Inherited conversation in a different project' },
  }, {
    type: 'user', sessionId: claudeId, cwd: project, timestamp,
    message: { content: 'Existing task' },
  }])];
  t.mock.method(ClaudeProvider.prototype, 'discover', () => claudeRows);
  t.mock.method(CodexProvider.prototype, 'discover', () => []);
  const agRows = [
    { ...transcript(cliId, 'ag', [{ type: 'USER_INPUT', cwd: project, created_at: timestamp, content: 'Existing task' }]), product: 'antigravity-cli' },
    { ...transcript(appId, 'ag', [{ type: 'USER_INPUT', cwd: project, created_at: timestamp, content: 'App task' }]), product: 'antigravity' },
  ];
  t.mock.method(AntigravityProvider.prototype, 'discover', () => agRows);
  const { DatabaseSync } = await import('node:sqlite');
  const dbPath = join(tmpHome, 'opencode.db');
  const db = new DatabaseSync(dbPath);
  const previousDb = process.env.OPENCODE_DB;
  process.env.OPENCODE_DB = dbPath;
  t.after(() => {
    if (previousDb === undefined) delete process.env.OPENCODE_DB;
    else process.env.OPENCODE_DB = previousDb;
    db.close();
  });
  db.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT, directory TEXT, time_created INTEGER, time_updated INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER);
  `);
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?)').run(ocId, 'OpenCode task', project, Date.parse(timestamp), Date.parse(timestamp));

  const spawned = [];
  const agBinary = join(tmpHome, 'agy');
  writeFileSync(agBinary, '#!/bin/sh\n[ "$*" = "conversations list --limit 0" ] || exit 2\ncat "$(dirname "$0")/conversations"\n', { mode: 0o755 });
  const setAgStatus = (status) => writeFileSync(join(tmpHome, 'conversations'), [
    'ID  SIZE  LAST MODIFIED  STATUS  TITLE',
    `${appId}  2.8 KB  2026-07-14 16:00  idle  ${cliId} idle`,
    `${cliId}  19.5 KB  2026-07-14 16:01  ${status}  Existing task`,
  ].join('\n'));
  setAgStatus('active');
  const host = createHostServer({
    home: join(tmpHome, 'host'), port: 0, quiet: true,
    checkProviderBinary: (provider) => ({ available: true, binary: `/cli/${provider}`, cliBinary: agBinary }),
    spawnPty: (options) => {
      const proc = Object.assign(new EventEmitter(), { kill() {} });
      spawned.push({ ...options, proc });
      return proc;
    },
  });
  const info = await host.start();
  try {
    const base = `http://127.0.0.1:${info.port}`;
    const enter = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
    const Cookie = enter.headers.get('set-cookie').split(';')[0];
    const post = (path, body) => fetch(base + path, {
      method: 'POST', headers: { Cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const resume = (sessionId) => post('/term/resume', { sessionId, cwd: tmpHome });
    const list = () => fetch(base + '/sessions', { headers: { Cookie } }).then((res) => res.json());
    const waitForSession = async (id) => {
      for (let i = 0; i < 50; i++) {
        const found = (await list()).find((session) => session.id === id);
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail(`Missing session ${id}`);
    };

    const blockedApp = await resume(`ag_${appId}`);
    assert.equal((await blockedApp.json()).error, 'desktop_conversation');
    const activeAg = await resume(`ag_${cliId}`);
    assert.equal((await activeAg.json()).error, 'session_busy');
    const cliSession = await waitForSession(`ag_${cliId}`);
    assert.equal(cliSession.terminalResume, true);
    assert.equal((await waitForSession(`ag_${appId}`)).terminalResume, false);
    setAgStatus('idle');

    const ocSession = await waitForSession(`oc_${ocId}`);
    const updatedAt = Date.now();
    db.prepare('UPDATE session SET time_updated = ? WHERE id = ?').run(updatedAt, ocId);
    db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('msg_active', ocId, JSON.stringify({ role: 'user' }));
    db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('prt_active', 'msg_active', ocId, '{}', updatedAt);
    assert.equal((await (await resume(ocSession.id)).json()).error, 'session_busy');
    db.prepare('DELETE FROM part WHERE id = ?').run('prt_active');
    db.prepare('DELETE FROM message WHERE id = ?').run('msg_active');
    const liveOc = await resume(ocSession.id);
    assert.equal(liveOc.status, 200);
    const ocTerminal = (await liveOc.json()).terminal;
    assert.deepEqual(spawned.at(-1).argv, ['/cli/opencode', '--standalone', '--session', ocId, project]);
    assert.deepEqual(spawned.at(-1).env, { OPENCODE_DB: dbPath });
    const ocProc = spawned.at(-1).proc;
    await post(`/term/close?id=${ocTerminal.id}`, {});
    assert.equal((await (await resume(ocSession.id)).json()).error, 'terminal_closing');
    ocProc.emit('exit', 0);
    db.prepare('DELETE FROM session WHERE id = ?').run(ocId);
    assert.equal((await (await resume(ocSession.id)).json()).error, 'session_unavailable');
    assert.equal(spawned.length, 1);

    const claude = await resume(`cc_${claudeId}`);
    assert.equal(claude.status, 200);
    assert.deepEqual(spawned.at(-1).argv, ['/cli/claude', '--resume', claudeId]);
    assert.equal(spawned.at(-1).cwd, project);

    const before = spawned.length;
    const agResponses = await Promise.all([resume(cliSession.id), resume(cliSession.id)]);
    assert.deepEqual(agResponses.map(r => r.status), [200, 200]);
    const agTabs = await Promise.all(agResponses.map(r => r.json()));
    assert.equal(agTabs[0].terminal.id, agTabs[1].terminal.id);
    assert.equal(spawned.length, before + 1);
    assert.deepEqual(spawned.at(-1).argv, [agBinary, '--conversation', cliId]);

    const newClaude = await post('/sessions/new', { provider: 'claude', cwd: project, prompt: 'Start a task' }).then(r => r.json());
    const [, flag, nativeUuid] = spawned.at(-1).argv;
    assert.equal(flag, '--session-id');
    assert.match(nativeUuid, /^[0-9a-f-]{36}$/);
    assert.equal((await (await resume(newClaude.id)).json()).terminal.id, newClaude.terminalId);
    claudeRows.push(transcript(nativeUuid, 'cc', [{ type: 'user', sessionId: nativeUuid, cwd: project, message: { content: 'Start a task' } }]));
    const realClaude = await waitForSession(`cc_${nativeUuid}`);
    assert.equal(realClaude.floor, newClaude.floor);
    assert.equal((await (await resume(realClaude.id)).json()).terminal.id, newClaude.terminalId);
  } finally {
    await host.stop();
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

test('a Claude hook arriving before its transcript keeps the reserved office floor', async (t) => {
  const project = mkdtempSync(join(tmpdir(), 'tao-claude-floor-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const file = join(project, 'new-session.jsonl');
  const id = 'cc_new-session';
  writeFileSync(file, JSON.stringify({
    type: 'user',
    cwd: project,
    message: { content: 'Start working' },
  }) + '\n');

  for (const initialScan of [true, false]) {
    const replaced = [];
    const watcher = new MultiProviderWatcher({
      onEvents() {},
      onSessionActive() {},
      onPendingReplaced: (...ids) => replaced.push(ids),
    });
    watcher.providers.antigravity.discover = () => [];
    watcher.providers.codex.discover = () => [];
    watcher.providers.opencode.scan = async () => {};
    watcher.providers.claude.discover = () => [];
    if (!initialScan) await watcher.scan();

    const otherOffice = watcher.createPendingOffice({ provider: 'claude', cwd: join(project, 'other') });
    const pending = watcher.createPendingOffice({ provider: 'claude', cwd: project });
    watcher.markHookActive('new-session', 'claude');
    assert.deepEqual(replaced, []);

    watcher.providers.claude.discover = () => [{
      id, rawId: 'new-session', transcriptPath: file, mtimeMs: Date.now(), size: 1,
    }];
    await watcher.scan();
    assert.deepEqual(replaced, [[pending.id, id]]);
    assert.deepEqual(new Set(watcher.getSessionShelf().map((session) => session.id)), new Set([id, otherOffice.id]));
    assert.equal(watcher.getSessionMeta(id).floor, pending.floor);
    assert.equal((await watcher.getHistoryRows(id))[0].d.floor, pending.floor);

    assert.equal(watcher.markHookActive('new-session', 'claude').floor, pending.floor);
    await watcher.scan();
    assert.deepEqual(replaced, [[pending.id, id]]);
  }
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
  assert.equal(claudeCmd.command, "cd '/tmp/my repo' && '/usr/local/bin/claude' -- 'fix '\\''bug'\\'''");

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

test('POST /sessions/new reserves a Claude floor that follows the session in the live feed and terminal', async (t) => {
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
  const transcripts = [];
  t.mock.method(ClaudeProvider.prototype, 'discover', () => transcripts);
  const host = createHostServer({
    home: tmpHome,
    port: 0,
    quiet: true,
    checkProviderBinary: () => ({ available: true, binary: '/usr/local/bin/claude' }),
    launchRunner: () => ({ launched: true }),
    spawnPty: () => Object.assign(new EventEmitter(), { kill() {} }),
  });
  const feedController = new AbortController();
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

    const terminal = host.terminalManager.create({ sessionId: created.id, floor: created.floor, cwd: tmpProj });
    const feed = await fetch(`${base}/feed`, {
      headers: { Cookie: cookie },
      signal: AbortSignal.any([feedController.signal, AbortSignal.timeout(5000)]),
    });
    assert.equal(feed.status, 200);
    const hook = await fetch(`${base}/rows?s=real-session&p=claude`, {
      method: 'POST',
      headers: { 'x-key': info.key },
      body: JSON.stringify({ e: 'session.state', d: { status: 'busy' } }) + '\n',
    });
    assert.equal(hook.status, 200);

    const id = 'cc_real-session';
    const file = join(tmpProj, 'real-session.jsonl');
    const contents = JSON.stringify({ type: 'user', cwd: tmpProj, message: { content: 'Inspect repo' } }) + '\n';
    writeFileSync(file, contents);
    transcripts.push({ id, rawId: 'real-session', transcriptPath: file, mtimeMs: Date.now(), size: contents.length });

    const reader = feed.body.pipeThrough(new TextDecoderStream()).getReader();
    let feedText = '';
    let past;
    while (!past) {
      const { value, done } = await reader.read();
      assert.equal(done, false, 'feed closed before Claude received the inherited floor');
      feedText += value;
      const prefix = `${id}\t`;
      past = feedText.split('\n').slice(0, -1)
        .filter((line) => line.startsWith(prefix))
        .map((line) => JSON.parse(line.slice(prefix.length)))
        .find((event) => event.e === 'past' && event.d.on);
    }
    assert.equal(past.d.floor, created.floor);
    assert.ok(feedText.includes(JSON.stringify({ off: created.id, why: 'end', replacedBy: id })));
    assert.equal(host.rooms.has(created.id), false);
    assert.equal(host.terminalManager.list().find((item) => item.id === terminal.id).sessionId, id);
    const updatedShelf = await fetch(`${base}/sessions`, { headers: { Cookie: cookie } }).then((res) => res.json());
    assert.deepEqual(updatedShelf.filter((s) => s.id === id || s.id === created.id).map((s) => [s.id, s.floor]), [[id, created.floor]]);
  } finally {
    feedController.abort();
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

test('avatar catalog, provider defaults, and /avatars endpoint discover bundled VRMs cleanly', async () => {
  const {
    BUILTIN_AVATARS,
    mergeAvatarList,
    providerDefaultAvatar,
    resolveAvatarEntry,
  } = await import('../sketch/src/avatars.js');

  assert.ok(BUILTIN_AVATARS.length >= 6);
  assert.equal(providerDefaultAvatar('antigravity'), 'mira');
  assert.equal(providerDefaultAvatar('claude'), 'claude-chan');
  assert.equal(providerDefaultAvatar('codex'), 'cyberpal');
  assert.equal(providerDefaultAvatar('opencode'), 'botbunny');

  const merged = mergeAvatarList([
    { id: 'cyberpal', name: 'Cyberpal VRM', license: 'CC0' },
    { id: 'custom-bot', name: 'Custom Bot', author: 'User', license: 'CC0' },
  ]);
  assert.equal(resolveAvatarEntry(merged, 'cyberpal').name, 'Cyberpal');
  assert.equal(resolveAvatarEntry(merged, 'custom-bot').file, './hero/custom-bot.vrm');

  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-av-home-'));
  const host = createHostServer({ home: tmpHome, noWindow: true, port: 0, quiet: true, autoWatch: false });
  try {
    const info = await host.start();
    const base = `http://127.0.0.1:${info.port}`;
    const enterRes = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
    assert.equal(enterRes.status, 204);
    const cookie = enterRes.headers.get('set-cookie').split(';')[0];

    const avRes = await fetch(`${base}/avatars`, { headers: { Cookie: cookie } });
    assert.equal(avRes.status, 200);
    const avJson = await avRes.json();
    const ids = new Set(avJson.avatars.map((a) => a.id));
    for (const reqId of ['claude-chan', 'mira', 'cyberpal', 'botbunny', 'agnes', 'olivia']) {
      assert.ok(ids.has(reqId), `Expected bundled avatar ${reqId}`);
    }

    const vrmRes = await fetch(`${base}/hero/cyberpal.vrm`, { headers: { Cookie: cookie } });
    assert.equal(vrmRes.status, 200);
    const buf = Buffer.from(await vrmRes.arrayBuffer());
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF');
  } finally {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('normalizeSessionId guards empty/whitespace IDs and makeContextMeasure populates tokens/window', async () => {
  assert.deepEqual(normalizeSessionId('', 'claude').id, 'cc_default');
  assert.deepEqual(normalizeSessionId('   ', 'claude').id, 'cc_default');
  assert.deepEqual(normalizeSessionId('cc_', 'claude').id, 'cc_default');

  const ctx = makeContextMeasure(50_000, 200_000);
  assert.equal(ctx.tokens, 50_000);
  assert.equal(ctx.window, 200_000);
  assert.equal(ctx.used, 50_000);
  assert.equal(ctx.limit, 200_000);
  assert.equal(ctx.pct, 0.25);
});

test('tailJsonlFile tails incrementally, defers partial lines, and resets on truncation', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tao-tail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'log.jsonl');
  const state = { byteOffset: 0, ino: null };

  writeFileSync(file, '{"a":1}\n{"b":');
  const first = tailJsonlFile(file, state);
  assert.equal(first.reset, false);
  assert.deepEqual(first.entries, [{ a: 1 }]);
  assert.equal(state.byteOffset, Buffer.byteLength('{"a":1}\n'));

  appendFileSync(file, '2}\n');
  const second = tailJsonlFile(file, state);
  assert.equal(second.reset, false);
  assert.deepEqual(second.entries, [{ b: 2 }]);

  // Truncate/shrink file resets offset to 0
  writeFileSync(file, '{"c":3}\n');
  const third = tailJsonlFile(file, state);
  assert.equal(third.reset, true);
  assert.deepEqual(third.entries, [{ c: 3 }]);
});

test('ClaudeProvider and CodexProvider maintain internal state under hookLive and emit canonical events', () => {
  const claude = new ClaudeProvider();
  const cState = { id: 'cc_hl', stepCounter: 0, emittedModel: '', toolMap: new Map(), activeSubagents: new Map() };
  const cEvents = [];
  // Partial streaming message with stop_reason: null must NOT emit turn.complete
  claude.translateEntry(cState, {
    type: 'assistant',
    timestamp: '2027-01-01T12:00:00Z',
    message: {
      model: 'claude-sonnet-4-5',
      stop_reason: null,
      content: [{ type: 'text', text: 'Streaming...' }],
    },
  }, cEvents, false);
  assert.equal(cEvents.some((e) => e.e === 'turn.complete'), false);

  // Under hookLive, toolMap and activeSubagents still update for background Agent
  const hlEvents = [];
  claude.translateEntry(cState, {
    type: 'assistant',
    timestamp: '2027-01-01T12:00:01Z',
    message: {
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'tu_hl_bg', name: 'Agent', input: { run_in_background: true, description: 'BG' } }],
    },
  }, hlEvents, true);
  assert.ok(cState.toolMap.has('tu_hl_bg'));
  assert.ok(cState.activeSubagents.has('tu_hl_bg'));
  assert.equal(hlEvents.some((e) => e.e === 'step.open'), false);

  claude.translateEntry(cState, {
    type: 'user',
    timestamp: '2027-01-01T12:00:02Z',
    message: { content: [{ type: 'tool_result', tool_use_id: 'tu_hl_bg', content: 'agentId: bg_hl_1' }] },
  }, hlEvents, true);
  assert.equal(cState.activeSubagents.has('tu_hl_bg'), false);
  assert.equal(cState.activeSubagents.get('bg_hl_1'), 'sub_tu_hl_bg');

  // CodexProvider under hookLive keeps toolMap, aliases, activeSubagents, and resets activeTurnId
  const codex = new CodexProvider();
  const xState = { id: 'cx_hl', stepCounter: 0, emittedModel: '', toolMap: new Map(), activeSubagents: new Map(), agentIdAliases: new Map(), activeTurnId: 't1' };
  const xEvents = [];
  codex.translateEntry(xState, {
    type: 'response_item',
    timestamp: '2027-01-01T12:00:00Z',
    payload: { type: 'function_call', call_id: 'c_sa', name: 'spawn_agent', arguments: '{"agent_type":"explorer"}' },
  }, xEvents, true);
  assert.ok(xState.toolMap.has('c_sa'));
  assert.ok(xState.activeSubagents.has('sub_c_sa'));
  assert.equal(xEvents.some((e) => e.e === 'step.open'), false);

  codex.translateEntry(xState, {
    type: 'event_msg',
    timestamp: '2027-01-01T12:00:05Z',
    payload: { type: 'turn_aborted', reason: 'user_interrupt' },
  }, xEvents, true);
  assert.equal(xState.activeTurnId, '');
  assert.equal(xState.activeSubagents.size, 0);
  assert.ok(xEvents.some((e) => e.e === 'interrupt'));
  assert.equal(xEvents.some((e) => e.e === 'stop'), false);
});

test('OpenCodeProvider emits session.measure, handles streaming text, avoids LIMIT 25 parent crowding, and ignores hookLive drops', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = mkdtempSync(join(tmpdir(), 'tao-oc-adv-'));
  const prevData = process.env.OPENCODE_DATA;
  const prevDb = process.env.OPENCODE_DB;
  delete process.env.OPENCODE_DB;
  process.env.OPENCODE_DATA = tmpDir;
  t.after(() => {
    if (prevData === undefined) delete process.env.OPENCODE_DATA;
    else process.env.OPENCODE_DATA = prevData;
    if (prevDb !== undefined) process.env.OPENCODE_DB = prevDb;
    rmSync(tmpDir, { recursive: true, force: true });
  });

  const db = new DatabaseSync(join(tmpDir, 'opencode.db'));
  db.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, title TEXT, directory TEXT, time_created INTEGER, time_updated INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER);
  `);

  const t0 = Date.now() - 50_000;
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?)').run('ses_top', null, 'Parent Session', '/tmp/p', t0, t0);
  // Insert 30 newer child sessions so naive LIMIT 25 would crowd out ses_top
  for (let i = 0; i < 30; i++) {
    db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?)').run(`ses_c_${i}`, 'ses_top', `Child ${i}`, '/tmp/p', t0 + i + 1, t0 + i + 1);
  }

  const prov = new OpenCodeProvider();
  const active = [];
  const emitted = [];
  const hooks = {
    assignFloor: () => 2,
    onSessionActive: (s) => active.push(s.id),
    onEvents: (_s, evs) => emitted.push(...evs),
  };

  await prov.scan(hooks);
  assert.ok(active.includes('oc_ses_top'));

  // Mark hookLive active, then stream an incomplete assistant text part with advancing tokens
  prov.markHookActive('oc_ses_top');
  const t1 = Date.now();
  db.prepare('INSERT INTO message VALUES (?, ?, ?)').run(
    'msg_stream',
    'ses_top',
    JSON.stringify({ role: 'assistant', time: { created: t1 }, tokens: { input: 1200, cache: { read: 300 } } }),
  );
  db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run(
    'prt_stream',
    'msg_stream',
    'ses_top',
    JSON.stringify({ type: 'text', text: 'Partial' }),
    t1,
  );
  db.prepare('UPDATE session SET time_updated = ? WHERE id = ?').run(t1, 'ses_top');
  await prov.scan(hooks);

  // Streaming text must NOT emit turn.complete yet, while session.measure emits
  assert.equal(emitted.some((e) => e.e === 'turn.complete'), false);
  assert.ok(emitted.some((e) => e.e === 'session.measure' && e.d.context.tokens === 1500));

  // Complete the message and advance tokens
  const t2 = t1 + 500;
  db.prepare('UPDATE message SET data = ? WHERE id = ?').run(
    JSON.stringify({ role: 'assistant', time: { created: t1, completed: t2 }, tokens: { input: 1400, cache: { read: 600 } } }),
    'msg_stream',
  );
  db.prepare('UPDATE part SET data = ? WHERE id = ?').run(
    JSON.stringify({ type: 'text', text: 'Final answer ready.' }),
    'prt_stream',
  );
  db.prepare('UPDATE session SET time_updated = ? WHERE id = ?').run(t2, 'ses_top');
  await prov.scan(hooks);
  db.close();

  assert.ok(emitted.some((e) => e.e === 'turn.complete' && e.d.answer === 'Final answer ready.'));
  assert.ok(emitted.some((e) => e.e === 'session.measure' && e.d.context.tokens === 2000));
});

test('MultiProviderWatcher getSessionMeta is read-only, prunes expired pending offices, and respects stop() after await', async () => {
  const active = [];
  const watcher = new MultiProviderWatcher({
    onSessionActive: (id) => active.push(id),
    onEvents: () => {},
  });
  const meta = watcher.getSessionMeta('never-seen', 'claude');
  assert.equal(meta.floor, null);
  assert.equal(watcher.floorMap.has('cc_never-seen'), false);
  assert.equal(watcher.nextFloor, 2);

  const pending = watcher.createPendingOffice({ provider: 'claude', cwd: '/tmp/exp' });
  watcher.pendingOffices.get(pending.id).createdAt = Date.now() - 200_000;
  watcher.pruneExpiredPending();
  assert.equal(watcher.pendingOffices.has(pending.id), false);
  assert.equal(watcher.sessions.has(pending.id), false);
  assert.equal(watcher.floorMap.has(pending.id), false);

  watcher.providers.antigravity.discover = () => [];
  watcher.providers.claude.discover = () => [];
  watcher.providers.codex.discover = () => [];
  watcher.providers.opencode.scan = async (hooks) => {
    await new Promise((r) => setTimeout(r, 20));
    hooks.onSessionActive({ id: 'oc_late', provider: 'opencode', lastTimestamp: Date.now() });
  };
  const scanPromise = watcher.scan();
  watcher.stop();
  await scanPromise;
  assert.equal(active.length, 0);
});
