import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ClaudeProvider } from '../host/providers/claude.mjs';
import { CodexProvider } from '../host/providers/codex.mjs';
import { OpenCodeProvider } from '../host/providers/opencode.mjs';
import { AntigravityProvider } from '../host/providers/antigravity.mjs';

test('ClaudeProvider emits agent.spawn, agent.spawned, and agent.report across foreground & background Agent calls', () => {
  const claude = new ClaudeProvider();
  const state = { id: 'cc_s1', stepCounter: 0, emittedModel: '', toolMap: new Map() };
  const events = [];

  // Foreground Agent spawn + tool_result
  claude.translateEntry(state, {
    type: 'assistant',
    timestamp: '2027-01-01T12:00:00Z',
    message: {
      model: 'claude-sonnet-4-5',
      stop_reason: 'tool_use',
      content: [{
        type: 'tool_use',
        id: 'tu_fg',
        name: 'Agent',
        input: { subagent_type: 'research', description: 'Check auth flow', prompt: 'Inspect login' },
      }],
    },
  }, events, false);

  assert.ok(events.some((e) => e.e === 'agent.spawn' && e.d.toolUseId === 'tu_fg'));
  assert.ok(events.some((e) => e.e === 'agent.spawned' && e.d.agentId === 'sub_tu_fg'));

  claude.translateEntry(state, {
    type: 'user',
    timestamp: '2027-01-01T12:00:05Z',
    message: {
      content: [{ type: 'tool_result', tool_use_id: 'tu_fg', content: 'Auth verified' }],
    },
  }, events, false);

  const fgReport = events.find((e) => e.e === 'agent.report' && e.d.agentId === 'sub_tu_fg');
  assert.ok(fgReport);
  assert.equal(fgReport.d.status, 'completed');
  assert.match(fgReport.d.text, /Auth verified/);

  // Background Agent spawn -> Async launch -> task-notification report
  const bgEvents = [];
  claude.translateEntry(state, {
    type: 'assistant',
    timestamp: '2027-01-01T12:01:00Z',
    message: {
      stop_reason: 'tool_use',
      content: [{
        type: 'tool_use',
        id: 'tu_bg',
        name: 'Agent',
        input: { run_in_background: true, description: 'Audit logs' },
      }],
    },
  }, bgEvents, false);

  claude.translateEntry(state, {
    type: 'user',
    timestamp: '2027-01-01T12:01:01Z',
    message: {
      content: [{ type: 'tool_result', tool_use_id: 'tu_bg', content: 'Async agent launched\nagentId: bg_99' }],
    },
  }, bgEvents, false);

  assert.equal(bgEvents.some((e) => e.e === 'agent.report' && e.d.agentId === 'sub_tu_bg'), false);

  claude.translateEntry(state, {
    type: 'user',
    timestamp: '2027-01-01T12:01:15Z',
    message: {
      content: '<task-notification><task-id>bg_99</task-id><status>completed</status><result>Audit clean</result></task-notification>',
    },
  }, bgEvents, false);

  const bgReport = bgEvents.find((e) => e.e === 'agent.report' && e.d.agentId === 'sub_tu_bg');
  assert.ok(bgReport);
  assert.equal(bgReport.d.status, 'completed');
  assert.match(bgReport.d.text, /Audit clean/);
});

test('CodexProvider handles spawn_agent, send_input activity, wait_agent completion, and task_complete fallback', () => {
  const codex = new CodexProvider();
  const state = { id: 'cx_1', stepCounter: 0, emittedModel: '', toolMap: new Map(), activeTurnId: 't1' };
  const events = [];

  codex.translateEntry(state, {
    type: 'response_item',
    timestamp: '2027-01-01T13:00:00Z',
    payload: {
      type: 'function_call',
      call_id: 'call_sa_1',
      name: 'spawn_agent',
      arguments: JSON.stringify({ agent_type: 'explorer', message: 'Find all board routes' }),
    },
  }, events, false);

  assert.ok(events.some((e) => e.e === 'agent.spawn' && e.d.toolUseId === 'call_sa_1' && e.d.name === 'explorer'));
  assert.ok(events.some((e) => e.e === 'agent.spawned' && e.d.agentId === 'sub_call_sa_1'));

  codex.translateEntry(state, {
    type: 'response_item',
    timestamp: '2027-01-01T13:00:01Z',
    payload: {
      type: 'function_call_output',
      call_id: 'call_sa_1',
      output: JSON.stringify({ agent_id: '019codex_sub_abc', nickname: 'Ada' }),
    },
  }, events, false);
  // Async spawn stays open until wait_agent / close_agent
  assert.equal(events.some((e) => e.e === 'agent.report'), false);

  codex.translateEntry(state, {
    type: 'response_item',
    timestamp: '2027-01-01T13:00:02Z',
    payload: {
      type: 'function_call',
      call_id: 'call_send_1',
      name: 'send_input',
      arguments: JSON.stringify({ id: '019codex_sub_abc', message: 'Also check auth' }),
    },
  }, events, false);
  assert.ok(events.some((e) => e.e === 'step.open' && e.d.agentId === 'sub_call_sa_1'));

  codex.translateEntry(state, {
    type: 'response_item',
    timestamp: '2027-01-01T13:00:04Z',
    payload: {
      type: 'function_call',
      call_id: 'call_wait_1',
      name: 'wait_agent',
      arguments: JSON.stringify({ ids: ['019codex_sub_abc'] }),
    },
  }, events, false);
  codex.translateEntry(state, {
    type: 'response_item',
    timestamp: '2027-01-01T13:00:08Z',
    payload: {
      type: 'function_call_output',
      call_id: 'call_wait_1',
      output: JSON.stringify({ status: { '019codex_sub_abc': { completed: 'Routes found in server.mjs' } } }),
    },
  }, events, false);

  const report = events.find((e) => e.e === 'agent.report' && e.d.agentId === 'sub_call_sa_1');
  assert.ok(report);
  assert.equal(report.d.status, 'completed');
  assert.match(report.d.text, /Routes found/);
});

test('OpenCodeProvider handles running->completed task tool updates and parent_id child subagent sessions', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const tmpDir = mkdtempSync(join(tmpdir(), 'tao-oc-sub-'));
  const prevEnv = process.env.OPENCODE_DATA;
  process.env.OPENCODE_DATA = tmpDir;
  t.after(() => {
    if (prevEnv === undefined) delete process.env.OPENCODE_DATA;
    else process.env.OPENCODE_DATA = prevEnv;
    rmSync(tmpDir, { recursive: true, force: true });
  });

  const db = new DatabaseSync(join(tmpDir, 'opencode.db'));
  db.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, title TEXT, directory TEXT, time_created INTEGER, time_updated INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER);
  `);

  const t0 = Date.now() - 10_000;
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?)').run('ses_parent', null, 'Main build', '/tmp/app', t0, t0);
  db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('m1', 'ses_parent', JSON.stringify({ role: 'user' }));
  db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('p1', 'm1', 'ses_parent', JSON.stringify({ type: 'text', text: 'Run checks' }), t0);

  const prov = new OpenCodeProvider();
  const collected = [];
  const active = [];
  const hooks = {
    assignFloor: () => 2,
    onSessionActive: (s) => active.push(s.id),
    onEvents: (_s, evs) => collected.push(...evs),
  };

  await prov.scan(hooks);
  assert.deepEqual(active, ['oc_ses_parent']);

  // Now parent spawns a running `task` tool AND a child session with `parent_id = 'ses_parent'`
  const t1 = Date.now();
  db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('m2', 'ses_parent', JSON.stringify({ role: 'assistant' }));
  db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run(
    'p_task', 'm2', 'ses_parent',
    JSON.stringify({ type: 'tool', tool: 'task', state: { status: 'running', input: { description: 'Lint UI', subagent_type: 'general' } } }),
    t1,
  );
  db.prepare('UPDATE session SET time_updated = ? WHERE id = ?').run(t1, 'ses_parent');

  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?)').run('ses_child', 'ses_parent', 'Inspect UI components', '/tmp/app', t1, t1);
  db.prepare('INSERT INTO message VALUES (?, ?, ?)').run('cm1', 'ses_child', JSON.stringify({ role: 'assistant' }));
  db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run(
    'cp1', 'cm1', 'ses_child',
    JSON.stringify({ type: 'tool', tool: 'read', state: { status: 'completed', input: { file_path: 'src/phone.js' }, output: 'ok' } }),
    t1,
  );
  db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run(
    'cp2', 'cm1', 'ses_child',
    JSON.stringify({ type: 'text', text: 'phone.js checked cleanly.' }),
    t1 + 5,
  );

  await prov.scan(hooks);
  // Child session was NOT promoted to its own floor!
  assert.ok(!active.includes('oc_ses_child'));
  assert.ok(collected.some((e) => e.e === 'agent.spawned' && e.d.agentId === 'sub_p_task'));
  assert.ok(collected.some((e) => e.e === 'agent.spawned' && e.d.agentId === 'oc_sub_ses_child'));
  assert.ok(collected.some((e) => e.e === 'step.tool' && e.d.agentId === 'oc_sub_ses_child' && e.d.name === 'Read'));
  assert.ok(collected.some((e) => e.e === 'agent.report' && e.d.agentId === 'oc_sub_ses_child' && e.d.status === 'completed'));

  // Parent `task` completes on next DB update (same part ID transitions running -> completed)
  const t2 = t1 + 1000;
  db.prepare('UPDATE part SET data = ? WHERE id = ?').run(
    JSON.stringify({ type: 'tool', tool: 'task', state: { status: 'completed', input: { description: 'Lint UI' }, output: '0 lint errors' } }),
    'p_task',
  );
  db.prepare('UPDATE session SET time_updated = ? WHERE id = ?').run(t2, 'ses_parent');
  await prov.scan(hooks);
  db.close();

  const taskDone = collected.find((e) => e.e === 'tool.done' && e.d.id === 'p_task');
  const taskReport = collected.find((e) => e.e === 'agent.report' && e.d.agentId === 'sub_p_task');
  assert.ok(taskDone);
  assert.ok(taskReport);
  assert.match(taskReport.d.text, /0 lint errors/);
});

test('AntigravityProvider and hooks complete swarm and Stop cleanup subagent reports', (t) => {
  const ag = new AntigravityProvider();
  const state = { id: 'ag_1', emittedModel: '' };
  const events = [];

  ag.translateEntry(state, {
    type: 'PLANNER_RESPONSE',
    step_index: 1,
    created_at: '2027-01-01T14:00:00Z',
    tool_calls: [{
      name: 'swarm',
      args: { name: 'review', brief: 'Check module', tasks: ['auth.js', 'phone.js'] },
    }],
  }, events, false);

  const spawned = events.filter((e) => e.e === 'agent.spawned');
  assert.equal(spawned.length, 2);

  ag.translateEntry(state, {
    type: 'PLANNER_RESPONSE',
    step_index: 2,
    created_at: '2027-01-01T14:00:05Z',
    tool_calls: [],
    content: 'All modules reviewed.',
  }, events, false);

  const reports = events.filter((e) => e.e === 'agent.report');
  assert.equal(reports.length, 2);
  assert.ok(reports.every((r) => r.d.status === 'completed'));

  // Test Antigravity bridge.mjs PostToolUse + Stop lifecycle + provider-hook SubagentStart/SubagentStop
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-hooks-sub-'));
  t.after(() => rmSync(tmpHome, { recursive: true, force: true }));
  const world = join(tmpHome, '.agent-office-world');
  mkdirSync(world, { recursive: true });
  writeFileSync(join(world, 'live.json'), JSON.stringify({ port: 12345, key: 'k', reply: 'r' }));

  const bridgePath = fileURLToPath(new URL('../anti-office-plugin/hooks/bridge.mjs', import.meta.url));
  const preload = 'data:text/javascript,' + encodeURIComponent(
    'globalThis.fetch = async (_u, opts) => { process.stderr.write(opts.body); return { ok: true, json: async () => ({ k: "r" }) }; };',
  );
  const runBridge = (payload) => {
    const res = spawnSync(process.execPath, ['--import', preload, bridgePath], {
      encoding: 'utf8',
      env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome },
      input: JSON.stringify(payload),
      timeout: 5000,
    });
    assert.equal(res.status, 0, res.stderr);
    return res.stderr.trim().split('\n').filter(Boolean).map(JSON.parse);
  };

  const postEvs = runBridge({
    hookEventName: 'PostToolUse',
    conversationId: 'conv_sub',
    stepIdx: 1,
    toolCall: { id: 'tc1', name: 'invoke_subagent', args: { Role: 'Code Reviewer', Prompt: 'Inspect PR' } },
  });
  assert.ok(postEvs.some((e) => e.e === 'agent.spawned' && e.d.agentId === 'sub_tc1'));

  const stopEvs = runBridge({
    hookEventName: 'Stop',
    conversationId: 'conv_sub',
    terminationReason: 'NO_TOOL_CALL',
  });
  assert.ok(stopEvs.some((e) => e.e === 'agent.report' && e.d.agentId === 'sub_tc1' && e.d.status === 'completed'));

  const hookPath = fileURLToPath(new URL('../hooks/provider-hook.mjs', import.meta.url));
  const runProvHook = (payload) => {
    const res = spawnSync(process.execPath, ['--import', preload, hookPath, '--provider', 'claude'], {
      encoding: 'utf8',
      env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome },
      input: JSON.stringify(payload),
      timeout: 5000,
    });
    assert.equal(res.status, 0, res.stderr);
    return res.stderr.trim().split('\n').filter(Boolean).map(JSON.parse);
  };

  const startHookEvs = runProvHook({ session_id: 's1', hook_event_name: 'SubagentStart', agent_id: 'ag9', agent_type: 'Explore' });
  assert.ok(startHookEvs.some((e) => e.e === 'agent.spawned' && e.d.agentId === 'sub_ag9'));
  const stopHookEvs = runProvHook({ session_id: 's1', hook_event_name: 'SubagentStop', agent_id: 'ag9', stop_hook_active: false, last_assistant_message: 'Done exploring' });
  assert.ok(stopHookEvs.some((e) => e.e === 'agent.report' && e.d.agentId === 'sub_ag9' && e.d.status === 'completed'));

  // Unified PreToolUse -> SubagentStart -> SubagentStop -> PostToolUse emits one spawn & one report
  const preEvs = runProvHook({ session_id: 's2', hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'tu_u1', tool_input: { subagent_type: 'Explore', description: 'Scan' } });
  assert.ok(preEvs.some((e) => e.e === 'agent.spawned' && e.d.agentId === 'sub_tu_u1'));
  const dupStartEvs = runProvHook({ session_id: 's2', hook_event_name: 'SubagentStart', agent_id: 'ag_u1', agent_type: 'Explore' });
  assert.equal(dupStartEvs.some((e) => e.e === 'agent.spawned'), false);
  const unifiedStopEvs = runProvHook({ session_id: 's2', hook_event_name: 'SubagentStop', agent_id: 'ag_u1', stop_hook_active: false, last_assistant_message: 'Unified done' });
  assert.ok(unifiedStopEvs.some((e) => e.e === 'agent.report' && e.d.agentId === 'sub_tu_u1' && e.d.status === 'completed'));
  const postToolEvs = runProvHook({ session_id: 's2', hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_use_id: 'tu_u1', tool_input: { subagent_type: 'Explore' }, tool_response: 'Unified done' });
  assert.equal(postToolEvs.some((e) => e.e === 'agent.report'), false);

  // provider-hook extraArgs[0] + SessionStart idle + PermissionRequest + Notification + inbox unlink cleanup
  const inboxDir = join(world, 'inbox');
  mkdirSync(inboxDir, { recursive: true });
  writeFileSync(join(inboxDir, 'cc_s3.jsonl'), JSON.stringify({ id: 'm1', kind: 'say', text: 'Check tests' }) + '\n');
  const promptRes = spawnSync(process.execPath, ['--import', preload, hookPath, '--provider', 'claude'], {
    encoding: 'utf8',
    env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome },
    input: JSON.stringify({ session_id: 's3', hook_event_name: 'UserPromptSubmit', prompt: 'Hi' }),
    timeout: 5000,
  });
  assert.equal(promptRes.status, 0);
  assert.deepEqual(readdirSync(inboxDir), []);

  const codexArgRes = spawnSync(process.execPath, ['--import', preload, hookPath, '--provider', 'codex', JSON.stringify({ thread_id: 'th1', type: 'SessionStart' })], {
    encoding: 'utf8',
    env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome },
    input: '',
    timeout: 5000,
  });
  assert.equal(codexArgRes.status, 0);
  const codexArgEvs = codexArgRes.stderr.trim().split('\n').filter(Boolean).map(JSON.parse);
  assert.ok(codexArgEvs.some((e) => e.e === 'session.state' && e.d.status === 'idle'));

  const permEvs = runProvHook({ session_id: 's3', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' } });
  assert.ok(permEvs.some((e) => e.e === 'permission.ask' && e.d.tool === 'Bash' && e.d.input?.command === 'npm test'));
  const noteEvs = runProvHook({ session_id: 's3', hook_event_name: 'Notification', message: 'Need approval' });
  assert.ok(noteEvs.some((e) => e.e === 'ask.open'));

  // bridge.mjs PostToolUse ordering (step.close before tool.done) + UUID lowercase + .take unlink
  const upperUuid = '01940ABC-0000-7000-8000-000000000099';
  writeFileSync(join(inboxDir, `ag_${upperUuid.toLowerCase()}.jsonl`), JSON.stringify({ kind: 'say', text: 'Ping' }) + '\n');
  const preInvRes = spawnSync(process.execPath, ['--import', preload, bridgePath], {
    encoding: 'utf8',
    env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome },
    input: JSON.stringify({ hookEventName: 'PreInvocation', conversationId: upperUuid, invocationNum: 0 }),
    timeout: 5000,
  });
  assert.equal(preInvRes.status, 0);
  assert.match(preInvRes.stdout, /Ping/);
  assert.deepEqual(readdirSync(inboxDir), []);

  const orderedPost = runBridge({
    hookEventName: 'PostToolUse',
    conversationId: upperUuid,
    stepIdx: 2,
    toolCall: { id: 'tc_ord', name: 'run_command', args: { CommandLine: 'ls' } },
  });
  const closeIdx = orderedPost.findIndex((e) => e.e === 'step.close');
  const doneIdx = orderedPost.findIndex((e) => e.e === 'tool.done');
  assert.ok(closeIdx >= 0 && doneIdx > closeIdx);
});

test('OpenCode plugin emits canonical turn.complete(error) and permission.ask events', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-oc-plugin-'));
  t.after(() => rmSync(tmpHome, { recursive: true, force: true }));
  const world = join(tmpHome, '.agent-office-world');
  mkdirSync(world, { recursive: true });
  writeFileSync(join(world, 'live.json'), JSON.stringify({ port: 12345, key: 'k' }));

  const pluginPath = fileURLToPath(new URL('../plugins/opencode/the-agent-office.js', import.meta.url));
  const script = `
    import plugin from ${JSON.stringify(pluginPath)};
    const sent = [];
    globalThis.fetch = async (_u, opts) => { sent.push(...opts.body.trim().split('\\n').map(JSON.parse)); return { ok: true }; };
    const hooks = await plugin();
    await hooks.event({ event: { type: 'session.error', properties: { sessionID: 'ses_p1', error: 'Boom' } } });
    await hooks.event({ event: { type: 'permission.updated', properties: { sessionID: 'ses_p1', title: 'Run npm test', type: 'bash', metadata: { command: 'npm test' } } } });
    process.stdout.write(JSON.stringify(sent));
  `;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome },
    timeout: 5000,
  });
  assert.equal(res.status, 0, res.stderr);
  const events = JSON.parse(res.stdout);
  assert.ok(events.some((e) => e.e === 'turn.complete' && e.d.reason === 'error' && e.d.error === 'Boom'));
  assert.ok(events.some((e) => e.e === 'permission.ask' && e.d.tool === 'Bash' && e.d.input?.command === 'npm test'));
});
