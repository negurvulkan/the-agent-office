import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cover, COVERED, cut, trim } from '../anti-office-plugin/lib/redact.mjs';
import {
  buildEditResult,
  buildHistoryBundle,
  cleanUserInput,
  formatModelName,
  normalizeToolArgs,
} from '../anti-office-plugin/lib/antigravity-mapper.mjs';
import { createHostServer } from '../host/server.mjs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');

test('redact masks keys, tokens, PEM blocks, and secret fields', () => {
  assert.equal(cover('token is sk-1234567890abcdef12345'), `token is ${COVERED}`);
  assert.equal(cover('AIzaSyA1234567890abcdef123'), COVERED);
  assert.equal(cover('Authorization: Bearer abcdef1234567890'), `Authorization: Bearer ${COVERED}`);
  assert.match(cut('-----BEGIN RSA PRIVATE KEY-----\nabcdef1234567890\n-----END RSA PRIVATE KEY-----'), /\[hidden\]/);

  const trimmed = trim({
    apiKey: 'super-secret-value',
    safeField: 'hello world',
    transcriptPath: '/tmp/secret/transcript.jsonl',
  });
  assert.equal(trimmed.apiKey, COVERED);
  assert.equal(trimmed.safeField, 'hello world');
  assert.equal('transcriptPath' in trimmed, false);
});

test('antigravity-mapper normalizes user input, tools, steps, and diffs', () => {
  const prompt = cleanUserInput('<USER_REQUEST>\nFix the bug\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>');
  assert.equal(prompt, 'Fix the bug');

  const readArgs = normalizeToolArgs('read_file', { Path: '/Users/dev/app.ts', StartLine: 1 });
  assert.equal(readArgs.file_path, '/Users/dev/app.ts');

  const todoArgs = normalizeToolArgs('update_steps', {
    steps: [
      { title: 'Inspect', status: 'done' },
      { title: 'Implement', status: 'in_progress' },
      { title: 'Verify', status: 'pending' },
    ],
  });
  assert.deepEqual(todoArgs.todos, [
    { content: 'Inspect', status: 'completed' },
    { content: 'Implement', status: 'in_progress' },
    { content: 'Verify', status: 'pending' },
  ]);

  const patch = buildEditResult('edit_file', {
    Path: '/Users/dev/app.ts',
    Target: 'const a = 1;',
    Replacement: 'const a = 2;\nconst b = 3;',
  });
  assert.deepEqual(patch.structuredPatch[0].lines, ['-const a = 1;', '+const a = 2;', '+const b = 3;']);

  const bundle = buildHistoryBundle('conv_123', [
    { type: 'USER_INPUT', created_at: '2027-01-01T10:00:00Z', content: '<USER_REQUEST>Build it</USER_REQUEST>' },
    {
      type: 'PLANNER_RESPONSE',
      created_at: '2027-01-01T10:00:05Z',
      step_index: 1,
      input_tokens: 1000,
      output_tokens: 200,
      tool_calls: [{ name: 'write_file', args: { Path: '/tmp/out.md', Content: '# Hello' } }],
    },
    {
      type: 'PLANNER_RESPONSE',
      created_at: '2027-01-01T10:00:10Z',
      step_index: 2,
      status: 'DONE',
      content: 'All done!',
    },
  ]);

  assert.equal(bundle[0].e, 'past');
  assert.equal(bundle[0].d.on, true);
  assert.equal(bundle[1].e, 'history');
  assert.equal(bundle[1].d.rows.length, 3);
  assert.equal(bundle[2].e, 'session.measure');
  assert.equal(bundle[3].e, 'past');
  assert.equal(bundle[3].d.on, false);
});

test('host server auth, feed, rows, read, and hook bridge end-to-end', async () => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'anti-office-home-'));
  const tmpProject = mkdtempSync(join(tmpdir(), 'anti-office-proj-'));
  const tmpPluginDst = join(tmpHome, 'installed-plugin');
  const sampleFile = join(tmpProject, 'notes.md');
  const privateFile = join(tmpHome, 'secret.md');
  writeFileSync(sampleFile, '# Hello Anti-Office\nLine 2\n', 'utf8');
  writeFileSync(privateFile, 'private', 'utf8');

  const host = createHostServer({
    home: tmpHome,
    pluginDst: tmpPluginDst,
    port: 0,
    quiet: true,
  });

  const info = await host.start();
  try {
    const base = `http://127.0.0.1:${info.port}`;

    // Unauthenticated /sessions is rejected
    const unauth = await fetch(`${base}/sessions`);
    assert.equal(unauth.status, 403);

    // Ticket exchange -> Set-Cookie
    const enterRes = await fetch(`${base}/enter`, { method: 'POST', body: info.ticket });
    assert.equal(enterRes.status, 204);
    const setCookie = enterRes.headers.get('set-cookie');
    assert.ok(setCookie?.includes('pass='));
    const cookie = setCookie.split(';')[0];

    // Read local POSIX text file safely
    const readRes = await fetch(`${base}/read?p=${encodeURIComponent(sampleFile)}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(readRes.status, 200);
    assert.equal(await readRes.text(), '# Hello Anti-Office\nLine 2\n');

    // Files inside ~/.anti-office-world are blocked (415)
    const blockedRes = await fetch(`${base}/read?p=${encodeURIComponent(privateFile)}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(blockedRes.status, 415);

    // Check mod status
    const modRes = await fetch(`${base}/mod`, { headers: { Cookie: cookie } });
    assert.equal(modRes.status, 200);
    const modJson = await modRes.json();
    assert.equal(modJson.state, 'none');

    // Install plugin via /mod?do=put into temp plugin dir
    const putModRes = await fetch(`${base}/mod?do=put`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(putModRes.status, 200);
    const putModJson = await putModRes.json();
    assert.equal(putModJson.state, 'ok');

    // Open /feed stream and send a real hook event via bridge.mjs
    const feedController = new AbortController();
    const feedRes = await fetch(`${base}/feed`, {
      headers: { Cookie: cookie },
      signal: feedController.signal,
    });
    assert.equal(feedRes.status, 200);

    const reader = feedRes.body.getReader();
    const decoder = new TextDecoder();
    let collected = '';
    const readLoop = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          collected += decoder.decode(value, { stream: true });
          if (collected.includes('"tool.done"')) break;
        }
      } catch {
        // Aborted once test assertion finishes
      }
    })();

    const hookPayload = {
      conversationId: 'test_conv_01',
      workspacePaths: [ROOT],
      hookEventName: 'PostToolUse',
      stepIdx: 4,
      toolCall: {
        id: 'toolu_abc123',
        name: 'edit_file',
        args: {
          Path: sampleFile,
          Target: 'Line 2',
          Replacement: 'Line 2 updated',
        },
      },
    };

    const fakeUserHome = join(tmpHome, 'fakehome');
    const fakeWorld = join(fakeUserHome, '.anti-office-world');
    mkdirSync(fakeWorld, { recursive: true });
    writeFileSync(
      join(fakeWorld, 'live.json'),
      JSON.stringify({ port: info.port, key: info.key, reply: info.reply }),
      'utf8',
    );

    const bridge = spawnSync('node', [join(ROOT, 'anti-office-plugin', 'hooks', 'bridge.mjs')], {
      input: JSON.stringify(hookPayload),
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeUserHome },
    });
    assert.equal(bridge.status, 0);
    assert.equal(bridge.stdout, '{}');

    await Promise.race([readLoop, new Promise((r) => setTimeout(r, 2500))]);
    feedController.abort();

    assert.match(collected, /test_conv_01\t/);
    assert.match(collected, /"e":"tool\.done"/);
    assert.match(collected, /Line 2 updated/);
  } finally {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
    rmSync(tmpProject, { recursive: true, force: true });
  }
});

test('i18n translation dictionaries en.js and de.js have 100% key parity', async () => {
  const en = (await import('../sketch/src/en.js')).default;
  const de = (await import('../sketch/src/de.js')).default;
  const missingInDe = Object.keys(en).filter((k) => !(k in de));
  const extraInDe = Object.keys(de).filter((k) => !(k in en));
  assert.deepEqual(missingInDe, []);
  assert.deepEqual(extraInDe, []);
});

test('formatModelName converts model IDs to readable display names', () => {
  assert.equal(formatModelName('auto'), '');
  assert.equal(formatModelName(''), '');
  assert.equal(formatModelName('gemini-2.5-pro'), 'Gemini 2.5 Pro');
  assert.equal(formatModelName('gemini-3-flash'), 'Gemini 3 Flash');
  assert.equal(formatModelName('claude-sonnet-4-5'), 'Claude Sonnet 4.5');
  assert.equal(formatModelName('gemini-4-hydrogen-high'), 'Gemini 4 Hydrogen (High)');
});
