import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

test('phone sends to the selected office and does not redirect an existing draft', async () => {
  const source = readFileSync(new URL('../sketch/src/phone.js', import.meta.url), 'utf8');
  const bus = new EventEmitter();
  const input = { value: '' };
  const elements = [];
  const root = { append: (element) => elements.push(element) };
  const pickTarget = '[data-ph="pick-target"]';
  const select = { value: '', closest: (selector) => selector === pickTarget ? select : null };
  const compose = '[data-ph="compose"]';
  const form = {
    get dataset() {
      return { id: elements[1].innerHTML.match(/data-ph="compose" data-id="([^"]*)"/)?.[1] };
    },
    closest: (selector) => selector === compose ? form : null,
    querySelector: (selector) => {
      if (selector === '.ph-in') return input;
      if (selector === pickTarget && elements[1].innerHTML.includes('data-ph="pick-target"')) return select;
      return null;
    },
  };
  const document = {
    createElement: () => ({
      classList: { toggle() {} },
      setAttribute() {},
      querySelector: (selector) => {
        if (selector === '.ph-compose .ph-in') return input;
        if (selector === '.ph-compose') return form;
        return null;
      },
    }),
  };
  const createPhone = runInNewContext(
    source.replace(/^import .*$/m, '').replace('export function', 'function') + '\ncreatePhone',
    { W: { watch: true }, bus, clockNow: () => new Date(), document },
    { filename: 'sketch/src/phone.js' },
  );
  const phone = createPhone({ root, lang: 'de', esc: String, pv: String, ico: () => '', stateOf: (state) => state });
  const sent = [];
  bus.on('phone:send', ({ session, text }) => sent.push({ session, text }));
  const first = { id: 'cc_first', title: 'First', floor: 2, here: true };
  const second = { id: 'cx_second', title: 'Second', floor: 3 };
  const sync = (sessions) => bus.emit('phone:sync', { sessions, hereId: first.id });
  sync([first, second]);
  phone.open(true, 'inbox');
  const [, panel] = elements;
  assert.equal(form.dataset.id, first.id);

  input.value = 'For the second office';
  select.value = second.id;
  panel.onchange({ target: select });
  assert.equal(input.value, 'For the second office');
  await panel.onsubmit({ target: form, preventDefault() {} });
  assert.deepEqual(sent, [{ session: second.id, text: 'For the second office' }]);

  input.value = 'Another message';
  sync([first]);
  assert.match(panel.innerHTML, /<option value="" selected disabled>/);
  assert.equal(input.value, 'Another message');
  select.value = '';
  await panel.onsubmit({ target: form, preventDefault() {} });
  assert.equal(sent.length, 1);
  select.value = first.id;
  panel.onchange({ target: select });
  await panel.onsubmit({ target: form, preventDefault() {} });
  assert.deepEqual(sent[1], { session: first.id, text: 'Another message' });
});

for (const [provider, prefix] of [['claude', 'cc'], ['codex', 'cx']]) {
  test(`${provider} hook preserves queued replies until UserPromptSubmit and delivers them once`, (t) => {
    const userHome = mkdtempSync(join(tmpdir(), 'office-hook-'));
    t.after(() => rmSync(userHome, { recursive: true, force: true }));
    const world = join(userHome, '.agent-office-world');
    const inbox = join(world, 'inbox', `${prefix}_session.jsonl`);
    mkdirSync(join(world, 'inbox'), { recursive: true });
    writeFileSync(join(world, 'live.json'), JSON.stringify({ port: 12345, key: 'test-key' }));
    const queued = JSON.stringify({ id: 'reply-1', kind: 'say', text: 'Reply from the phone' }) + '\n';
    writeFileSync(inbox, queued);

    const hook = fileURLToPath(new URL('../hooks/provider-hook.mjs', import.meta.url));
    const mockHost = 'data:text/javascript,' + encodeURIComponent(
      'globalThis.fetch = async (_url, { body }) => { process.stderr.write(body); };',
    );
    function runHook(event) {
      const { stdout, stderr, status, error } = spawnSync(
        process.execPath, ['--import', mockHost, hook, '--provider', provider],
        {
          encoding: 'utf8',
          env: { ...process.env, HOME: userHome, USERPROFILE: userHome },
          input: JSON.stringify({ session_id: 'session', hook_event_name: event, prompt: 'Next task' }),
          timeout: 5000,
        },
      );
      assert.ifError(error);
      assert.equal(status, 0, stderr);
      return { stdout, events: stderr.trim().split('\n').filter(Boolean).map(JSON.parse) };
    }

    for (const event of ['SessionStart', 'Stop', 'Notification', 'PermissionRequest']) {
      const result = runHook(event);
      assert.equal(result.stdout, '');
      assert.ok(result.events.every(({ e }) => e !== 'mail.end'));
      assert.ok(existsSync(inbox), `${event} removed the queued reply`);
      assert.equal(readFileSync(inbox, 'utf8'), queued);
    }

    const delivery = runHook('UserPromptSubmit');
    assert.deepEqual(JSON.parse(delivery.stdout), {
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: 'User message from The Agent Office smartphone: Reply from the phone',
      },
    });
    assert.deepEqual(delivery.events.filter(({ e }) => e === 'mail.end').map(({ d }) => d), [
      { id: 'reply-1', state: 'in' },
    ]);
    assert.ok(!existsSync(inbox));
    const next = runHook('UserPromptSubmit');
    assert.equal(next.stdout, '');
    assert.ok(next.events.every(({ e }) => e !== 'mail.end'));
  });
}

test('phone validates accent hex, caps compose inbox at 30, preserves drafts/IME, and prevents duplicate board posts', async () => {
  const source = readFileSync(new URL('../sketch/src/phone.js', import.meta.url), 'utf8');
  const bus = new EventEmitter();
  const listeners = {};
  let activeElement = null;
  let fetchCalls = 0;
  let resolveFetch = null;

  function makeEl(cls = '') {
    const el = {
      className: cls,
      value: '',
      scrollTop: 0,
      selectionStart: null,
      selectionEnd: null,
      selectionDirection: 'none',
      dataset: {},
      _html: '',
      classList: {
        toggle() {},
        remove() {},
        add() {},
        contains: (c) => el.className.split(/\s+/).includes(c),
      },
      setAttribute() {},
      addEventListener: (ev, fn) => { listeners[ev] = fn; },
      contains: (node) => node === el || Object.values(el._children || {}).includes(node),
      focus: () => { activeElement = el; },
      setSelectionRange: (s, e) => { el.selectionStart = s; el.selectionEnd = e; },
      closest: () => null,
      _children: {},
      querySelector: (sel) => el._children[sel] || null,
      querySelectorAll: () => [],
    };
    Object.defineProperty(el, 'innerHTML', {
      get: () => el._html,
      set: (val) => {
        el._html = val;
        // Recreate fresh child controls on each render so DOM replacement is simulated accurately
        const body = makeEl('ph-body');
        const titleIn = makeEl('ph-in ph-board-title');
        const bodyIn = makeEl('ph-in ph-board-in');
        const composeIn = makeEl('ph-in');
        const mTitle = val.match(/class="ph-in ph-board-title"[^>]*value="([^"]*)"/);
        if (mTitle) titleIn.value = mTitle[1];
        const mBody = val.match(/class="ph-in ph-board-in"[^>]*value="([^"]*)"/);
        if (mBody) bodyIn.value = mBody[1];
        el._children = {
          '.ph-body': body,
          '.ph-board-title': titleIn,
          '.ph-board-in': bodyIn,
          '.ph-compose .ph-in': composeIn,
        };
      },
    });
    return el;
  }

  const elements = [];
  const root = { append: (el) => elements.push(el) };
  const document = {
    get activeElement() { return activeElement; },
    createElement: (tag) => makeEl(tag),
  };
  const mockFetch = async (url) => {
    if (String(url).startsWith('/board') && !String(url).includes('?')) {
      fetchCalls++;
      return new Promise((r) => { resolveFetch = () => r({ ok: true, json: async () => ({ ok: true }) }); });
    }
    return { ok: true, json: async () => ({ repo: '/repo', repoName: 'repo', posts: [] }) };
  };

  const createPhone = runInNewContext(
    source.replace(/^import .*$/m, '').replace('export function', 'function') + '\ncreatePhone',
    { W: { watch: true, sessionRoot: '/repo' }, bus, clockNow: () => new Date(), document, fetch: mockFetch, URLSearchParams },
    { filename: 'sketch/src/phone.js' },
  );
  const phone = createPhone({ root, lang: 'en', esc: String, pv: String, ico: () => '', stateOf: (s) => s, chip: () => '' });
  const [dock, panel] = elements;

  // XSS: invalid accent CSS injection must fall back to #FC8416
  bus.emit('phone:sync', {
    sessions: [{ id: 's1', title: 'One', floor: 2, here: true, accent: '#fff;background:url(javascript:1)' }],
    hereId: 's1',
  });
  assert.ok(dock.innerHTML.includes('--prov:#FC8416'));
  assert.equal(dock.innerHTML.includes('javascript:1'), false);

  // Preserve board draft, scrollTop, selection, and defer during IME composition
  phone.open(true, 'board');
  panel._children['.ph-body'].scrollTop = 120;
  const titleEl = panel._children['.ph-board-title'];
  titleEl.value = 'Draft Title';
  titleEl.focus();
  titleEl.setSelectionRange(2, 5);

  // While composing, phone:sync defers re-render
  listeners.compositionstart?.();
  bus.emit('phone:sync', { sessions: [{ id: 's1', title: 'Two', floor: 2, here: true }], hereId: 's1' });
  assert.equal(panel._children['.ph-board-title'], titleEl);

  // Composition ends -> deferred render executes and preserves draft, scroll, and selection
  listeners.compositionend?.();
  assert.notEqual(panel._children['.ph-board-title'], titleEl);
  assert.equal(panel._children['.ph-board-title'].value, 'Draft Title');
  assert.equal(panel._children['.ph-body'].scrollTop, 120);
  assert.equal(activeElement, panel._children['.ph-board-title']);
  assert.equal(activeElement.selectionStart, 2);
  assert.equal(activeElement.selectionEnd, 5);

  // Double-submit guard on board form
  const boardForm = {
    closest: (sel) => (sel === '[data-ph="board-form"]' ? boardForm : null),
    querySelector: (sel) => {
      if (sel === '.ph-board-title') return { value: 'Post 1' };
      if (sel === '.ph-board-in') return { value: 'Body 1' };
      if (sel === '[data-ph="board-type"]') return { value: 'info' };
      if (sel === '[data-ph="board-target"]') return { value: '' };
      return null;
    },
  };
  const firstSubmit = panel.onsubmit({ target: boardForm, preventDefault() {} });
  const secondSubmit = panel.onsubmit({ target: boardForm, preventDefault() {} });
  assert.equal(fetchCalls, 1);
  resolveFetch?.();
  await Promise.all([firstSubmit, secondSubmit]);

  // Compose send caps inbox at 30 items
  phone.open(true, 'inbox');
  const composeForm = {
    dataset: { id: 's1' },
    closest: (sel) => (sel === '[data-ph="compose"]' ? composeForm : null),
    querySelector: (sel) => (sel === '.ph-in' ? { value: 'msg' } : null),
  };
  for (let i = 0; i < 35; i++) {
    await panel.onsubmit({ target: composeForm, preventDefault() {} });
  }
  const msgCount = (panel.innerHTML.match(/class="ph-msg/g) || []).length;
  assert.equal(msgCount, 30);
});
