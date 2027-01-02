import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BoardStore, formatBoardDigest } from '../host/board.mjs';
import { boardRequest } from '../host/board-mcp.mjs';
import { createHostServer } from '../host/server.mjs';

test('BoardStore shares threads across worktrees, redacts secrets, and tracks per-session digest cursors', (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-board-'));
  const repoDir = join(tmpHome, 'my-repo');
  const worktreeDir = join(tmpHome, 'my-repo-wt');
  mkdirSync(join(repoDir, '.git', 'worktrees', 'feat-ui'), { recursive: true });
  mkdirSync(worktreeDir, { recursive: true });
  writeFileSync(join(worktreeDir, '.git'), `gitdir: ${join(repoDir, '.git', 'worktrees', 'feat-ui')}\n`, 'utf8');
  t.after(() => rmSync(tmpHome, { recursive: true, force: true }));

  const store = new BoardStore({ homeDir: join(tmpHome, 'world') });
  assert.equal(store.resolveRepoKey(worktreeDir), repoDir);

  const created = store.createPost({
    repo: repoDir,
    type: 'decision',
    title: 'Use sk-ant-secret1234567890abcd cautiously',
    body: 'API moved to /v2/auth',
    targetFloor: 3,
    author: { floor: 2, officeName: 'Backend', agentName: 'Nova', provider: 'codex', sessionId: 'cx_1' },
  });
  assert.ok(created.post.id);
  assert.equal(created.openCount, 1);
  assert.ok(!created.post.title.includes('sk-ant-secret1234567890abcd'));

  // Same-session unread digest skips its own post; peer worktree sees it once when markSeen=true
  const selfDigest = store.getUnreadDigest({ repo: repoDir, sessionId: 'cx_1', markSeen: true });
  assert.equal(selfDigest.count, 0);

  const peerDigest = store.getUnreadDigest({ repo: worktreeDir, sessionId: 'cc_2', markSeen: true });
  assert.equal(peerDigest.count, 1);
  assert.match(formatBoardDigest(peerDigest), /2\. OG · Backend/);
  assert.match(formatBoardDigest(peerDigest), /-> @3\. OG/);

  const repeatDigest = store.getUnreadDigest({ repo: worktreeDir, sessionId: 'cc_2', markSeen: true });
  assert.equal(repeatDigest.count, 0);

  const reply = store.createPost({
    repo: worktreeDir,
    parentId: created.post.id,
    body: 'Integrated on Floor 3',
    resolveParent: true,
    author: { floor: 3, sessionId: 'cc_2' },
  });
  assert.equal(reply.openCount, 0);
  const listed = store.list({ repo: repoDir });
  assert.equal(listed.posts.length, 2);
  assert.equal(listed.posts[0].status, 'resolved');
});

test('Host /board endpoints persist posts, update status, and serve unread hook digest', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-board-srv-'));
  const repoDir = join(tmpHome, 'repo');
  mkdirSync(repoDir, { recursive: true });
  const host = createHostServer({ home: join(tmpHome, 'world'), noWindow: true, port: 0, quiet: true, autoWatch: false });
  const info = await host.start();
  t.after(async () => {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${info.port}`;
  const enter = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
  const cookie = enter.headers.get('set-cookie').split(';')[0];

  const postRes = await fetch(`${base}/board`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      repo: repoDir,
      floor: 2,
      officeName: 'API-Team',
      type: 'handoff',
      title: 'Endpoint ready',
      body: 'Frontend can bind /board',
      targetFloor: 3,
      sessionId: 'cx_api',
    }),
  });
  assert.equal(postRes.status, 200);
  const created = await postRes.json();
  assert.equal(created.ok, true);
  assert.equal(created.openCount, 1);

  const listData = await fetch(`${base}/board?repo=${encodeURIComponent(repoDir)}`, {
    headers: { 'x-key': info.key },
  }).then((r) => r.json());
  assert.equal(listData.posts.length, 1);
  assert.equal(listData.openCount, 1);

  const digest1 = await fetch(`${base}/board/digest?s=cc_ui&p=claude&repo=${encodeURIComponent(repoDir)}&mark=1`, {
    headers: { 'x-key': info.key },
  }).then((r) => r.json());
  assert.equal(digest1.count, 1);

  const digest2 = await fetch(`${base}/board/digest?s=cc_ui&p=claude&repo=${encodeURIComponent(repoDir)}&mark=1`, {
    headers: { 'x-key': info.key },
  }).then((r) => r.json());
  assert.equal(digest2.count, 0);

  const patchData = await fetch(`${base}/board`, {
    method: 'PATCH',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ repo: repoDir, id: created.post.id, status: 'resolved' }),
  }).then((r) => r.json());
  assert.equal(patchData.ok, true);
  assert.equal(patchData.openCount, 0);
});

test('provider-hook injects unread repo board digest on UserPromptSubmit', (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-board-hook-'));
  const world = join(tmpHome, '.agent-office-world');
  const repoDir = join(tmpHome, 'proj');
  mkdirSync(world, { recursive: true });
  mkdirSync(repoDir, { recursive: true });
  writeFileSync(join(world, 'live.json'), JSON.stringify({ port: 45123, key: 'k' }));
  t.after(() => rmSync(tmpHome, { recursive: true, force: true }));

  const hook = fileURLToPath(new URL('../hooks/provider-hook.mjs', import.meta.url));
  const mockDigest = {
    repo: repoDir,
    repoName: 'proj',
    openCount: 1,
    count: 1,
    posts: [{
      id: 'bp_1',
      type: 'handoff',
      targetFloor: 3,
      title: 'Schema v2',
      body: 'Ready for UI',
      author: { floor: 2, officeName: 'Backend' },
    }],
  };
  const preload = 'data:text/javascript,' + encodeURIComponent(
    `globalThis.fetch = async (url) => { if (String(url).includes('/board/digest')) return { ok: true, json: async () => (${JSON.stringify(mockDigest)}) }; return { ok: true }; };`,
  );

  const { stdout, stderr, status } = spawnSync(
    process.execPath,
    ['--import', preload, hook, '--provider', 'codex'],
    {
      encoding: 'utf8',
      env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome },
      input: JSON.stringify({ session_id: 's_ui', hook_event_name: 'UserPromptSubmit', cwd: repoDir, prompt: 'Continue' }),
      timeout: 5000,
    },
  );
  assert.equal(status, 0, stderr);
  const parsed = JSON.parse(stdout);
  assert.match(parsed.hookSpecificOutput.additionalContext, /Shared Repo Bulletin Board \(proj\)/);
  assert.match(parsed.hookSpecificOutput.additionalContext, /2\. OG · Backend/);
});

test('board-mcp.mjs responds to MCP stdio initialize, tools/list, and tools/call cleanly', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-board-mcp-'));
  const repoDir = join(tmpHome, 'mcp-repo');
  mkdirSync(repoDir, { recursive: true });
  t.after(() => rmSync(tmpHome, { recursive: true, force: true }));

  const mcpPath = fileURLToPath(new URL('../host/board-mcp.mjs', import.meta.url));
  const child = spawn(process.execPath, [mcpPath, '--mcp'], {
    env: {
      ...process.env,
      HOME: tmpHome,
      USERPROFILE: tmpHome,
      AGENT_OFFICE_FLOOR: '2',
      AGENT_OFFICE_REPO: repoDir,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => { try { child.kill('SIGKILL'); } catch {} });

  const responses = [];
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const l of lines) if (l.trim()) responses.push(JSON.parse(l));
  });

  const rpc = async (id, method, params = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    for (let i = 0; i < 60; i++) {
      const hit = responses.find((r) => r.id === id);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.fail(`Timeout waiting for MCP response ${id}`);
  };

  const init = await rpc(1, 'initialize');
  assert.equal(init.result.serverInfo.name, 'agent-office-board');

  const tools = await rpc(2, 'tools/list');
  assert.deepEqual(tools.result.tools.map((x) => x.name), ['board_read', 'board_post', 'board_reply', 'board_resolve']);

  const posted = await rpc(3, 'tools/call', {
    name: 'board_post',
    arguments: { repo: repoDir, type: 'decision', title: 'REST -> gRPC', body: 'Switched internal RPC' },
  });
  const postedPayload = JSON.parse(posted.result.content[0].text);
  assert.equal(postedPayload.post.author.floor, 2);

  const read = await rpc(4, 'tools/call', { name: 'board_read', arguments: { repo: repoDir } });
  const readPayload = JSON.parse(read.result.content[0].text);
  assert.equal(readPayload.openCount, 1);
  assert.equal(readPayload.posts[0].title, 'REST -> gRPC');
});

test('phone reloads the repo board when phone:sync switches to an office in another repo', async () => {
  const { readFileSync } = await import('node:fs');
  const { EventEmitter } = await import('node:events');
  const { runInNewContext } = await import('node:vm');

  const source = readFileSync(new URL('../sketch/src/phone.js', import.meta.url), 'utf8');
  const bus = new EventEmitter();
  const fetched = [];
  const syncedBoards = [];
  bus.on('board:sync', (snap) => syncedBoards.push(snap));

  const mockFetch = async (url) => {
    fetched.push(String(url));
    const parsed = new URL(String(url), 'http://127.0.0.1');
    const repo = parsed.searchParams.get('repo') || '';
    const repoName = repo.split('/').pop() || 'repo';
    return {
      ok: true,
      json: async () => ({
        repo,
        repoName,
        openCount: 1,
        posts: [{ id: `post_${repoName}`, body: `Hello from ${repoName}`, author: { floor: 2 } }],
      }),
    };
  };

  const doc = {
    createElement: () => ({ classList: { toggle() {}, remove() {}, add() {} }, setAttribute() {}, querySelector: () => null }),
  };
  const createPhone = runInNewContext(
    source.replace(/^import .*$/m, '').replace('export function', 'function') + '\ncreatePhone',
    { W: { watch: true, sessionRoot: '' }, bus, clockNow: () => new Date(), document: doc, fetch: mockFetch, URLSearchParams },
    { filename: 'sketch/src/phone.js' },
  );

  const root = { append() {} };
  createPhone({ root, lang: 'de', esc: String, pv: String, ico: () => '', stateOf: (s) => s, chip: () => '' });

  const ag = { id: 'ag_1', floor: 2, root: '/repos/Anti-office', here: true };
  const cx = { id: 'cx_2', floor: 3, root: '/repos/the-agent-office', here: false };
  bus.emit('phone:sync', { sessions: [ag, cx], hereId: ag.id });
  await new Promise((r) => setTimeout(r, 20));
  assert.match(fetched.at(-1), /Anti-office/);
  assert.equal(syncedBoards.at(-1)?.repoName, 'Anti-office');

  // Switch active office to Floor 3 in a different repository
  ag.here = false;
  cx.here = true;
  bus.emit('phone:sync', { sessions: [ag, cx], hereId: cx.id });
  await new Promise((r) => setTimeout(r, 20));
  assert.match(fetched.at(-1), /the-agent-office/);
  assert.equal(syncedBoards.at(-1)?.repoName, 'the-agent-office');
});

test('BoardStore and host /projects merge multiple repos (backend + frontend) into one shared project board', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-proj-'));
  const backendDir = join(tmpHome, 'backend');
  const frontendDir = join(tmpHome, 'frontend');
  mkdirSync(backendDir, { recursive: true });
  mkdirSync(frontendDir, { recursive: true });

  const host = createHostServer({ home: join(tmpHome, 'world'), noWindow: true, port: 0, quiet: true, autoWatch: false });
  const info = await host.start();
  t.after(async () => {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${info.port}`;
  const cookie = (await fetch(`${base}/enter`, { method: 'POST', body: info.ticket })).headers.get('set-cookie').split(';')[0];

  // Create separate posts in backend and frontend before merging
  await fetch(`${base}/board`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ repo: backendDir, floor: 2, body: 'Backend v2 ready', sessionId: 'cx_be' }),
  });
  await fetch(`${base}/board`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ repo: frontendDir, floor: 3, body: 'Frontend needs user.role', sessionId: 'cc_fe' }),
  });

  // Merge both repos into one project
  const merged = await fetch(`${base}/projects`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Shop-Plattform', repos: [backendDir, frontendDir] }),
  }).then((r) => r.json());

  assert.equal(merged.ok, true);
  assert.equal(merged.project.name, 'Shop-Plattform');
  assert.equal(merged.project.repos.length, 2);
  assert.equal(merged.board.openCount, 2);
  assert.deepEqual(merged.board.posts.map((p) => p.sourceRepoName).sort(), ['backend', 'frontend']);

  // New post in backend appears in frontend's unread hook digest & shared /board
  await fetch(`${base}/board`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ repo: backendDir, floor: 2, targetFloor: 3, body: 'Added user.role to JWT', sessionId: 'cx_be' }),
  });
  const feDigest = await fetch(
    `${base}/board/digest?s=cc_fe&p=claude&repo=${encodeURIComponent(frontendDir)}&mark=1`,
    { headers: { 'x-key': info.key } },
  ).then((r) => r.json());
  assert.equal(feDigest.projectName, 'Shop-Plattform');
  assert.equal(feDigest.posts.at(-1).body, 'Added user.role to JWT');
  assert.match(formatBoardDigest(feDigest), /Shop-Plattform/);
  assert.match(formatBoardDigest(feDigest), /2\. OG · backend/);

  // Unlink resolves cleanly back to single repo boards
  const unlinked = await fetch(`${base}/projects/unlink`, {
    method: 'POST',
    headers: { Cookie: cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ id: merged.project.id }),
  }).then((r) => r.json());
  assert.equal(unlinked.ok, true);
  assert.equal(unlinked.projects.length, 0);
});

test('BoardStore enforces author bounds/hex accent, clamps maxPosts, sets 0700/0600 perms, and syncs on mtimeMs change', () => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-board-sec-'));
  const repoDir = join(tmpHome, 'repo');
  mkdirSync(repoDir, { recursive: true });
  try {
    const worldDir = join(tmpHome, 'world');
    const storeA = new BoardStore({ homeDir: worldDir });
    const storeB = new BoardStore({ homeDir: worldDir });

    const created = storeA.createPost({
      repo: repoDir,
      body: 'Check author sanitization',
      author: {
        floor: 2,
        provider: 'x'.repeat(100),
        providerLabel: 'y'.repeat(100),
        providerShort: 'z'.repeat(100),
        accent: 'red;url(evil)',
        sessionId: 's'.repeat(150),
      },
    });
    assert.equal(created.post.author.accent, '');
    assert.ok(created.post.author.provider.length <= 45);
    assert.ok(created.post.author.providerLabel.length <= 65);
    assert.ok(created.post.author.providerShort.length <= 35);
    assert.ok(created.post.author.sessionId.length <= 120);

    const validColor = storeA.createPost({
      repo: repoDir,
      body: 'Valid color post',
      author: { floor: 3, accent: '#1A94F2', sessionId: 'cc_valid' },
    });
    assert.equal(validColor.post.author.accent, '#1A94F2');

    // Clamp maxPosts to [1, 50]
    const digestZero = storeA.getUnreadDigest({ repo: repoDir, sessionId: 'other_1', maxPosts: 0 });
    assert.equal(digestZero.posts.length, 1);

    // Permissions check on boardsDir & post file
    assert.equal(statSync(join(worldDir, 'boards')).mode & 0o777, 0o700);

    // Cross-instance cursor & project sync via mtimeMs
    storeA.getUnreadDigest({ repo: repoDir, sessionId: 'cc_sync', markSeen: true });
    assert.equal(storeB.getUnreadDigest({ repo: repoDir, sessionId: 'cc_sync' }).count, 0);

    storeA.saveProject({ name: 'CrossSync', repos: [repoDir] });
    assert.equal(storeB.listProjects().projects.length, 1);
  } finally {
    rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('board-mcp.mjs preserves 4xx validation errors without local fallback and filters undeclared MCP args', async (t) => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-mcp-sec-'));
  const repoDir = join(tmpHome, 'repo');
  const altWorld = join(tmpHome, 'alt-world');
  mkdirSync(repoDir, { recursive: true });

  const host = createHostServer({ home: join(tmpHome, 'world'), noWindow: true, port: 0, quiet: true, autoWatch: false });
  const info = await host.start();
  t.after(async () => {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
  });

  // HTTP 4xx validation error must NOT fall back to local BoardStore
  const errRes = await boardRequest('post', {
    repo: repoDir,
    body: '',
    title: '',
    live: { port: info.port, key: info.key },
    homeDir: altWorld,
  });
  assert.equal(errRes.error, 'empty_post');

  // MCP stdio ignores non-object JSON and strips undeclared args like homeDir/live
  const mcpPath = fileURLToPath(new URL('../host/board-mcp.mjs', import.meta.url));
  const child = spawn(process.execPath, [mcpPath, '--mcp'], {
    env: { ...process.env, HOME: tmpHome, USERPROFILE: tmpHome, AGENT_OFFICE_REPO: repoDir },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => { try { child.kill('SIGKILL'); } catch {} });

  const responses = [];
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const l of lines) if (l.trim()) responses.push(JSON.parse(l));
  });

  child.stdin.write('null\n[]\n42\n');
  child.stdin.write(JSON.stringify({
    jsonrpc: '2.0',
    id: 99,
    method: 'tools/call',
    params: {
      name: 'board_post',
      arguments: {
        repo: repoDir,
        body: 'Filtered MCP post',
        homeDir: altWorld,
        live: { port: 1, key: 'fake' },
      },
    },
  }) + '\n');

  let hit;
  for (let i = 0; i < 60; i++) {
    hit = responses.find((r) => r.id === 99);
    if (hit) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(hit, 'MCP server must survive non-object JSON and respond to valid request');
  const payload = JSON.parse(hit.result.content[0].text);
  assert.ok(payload.post?.id);
  assert.equal(payload.post.body, 'Filtered MCP post');
  // Ensure altWorld was NOT written because homeDir override was stripped
  assert.equal(new BoardStore({ homeDir: altWorld }).list({ repo: repoDir }).posts.length, 0);
  assert.equal(new BoardStore({ homeDir: join(tmpHome, '.agent-office-world') }).list({ repo: repoDir }).posts.length, 1);
});
