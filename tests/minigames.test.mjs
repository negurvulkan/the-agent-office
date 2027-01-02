import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import {
  ERRAND_ITEMS,
  STATION_ITEMS,
  itemLabel,
  evaluateBrewPosition,
  evaluateVendingSlot,
  createPrinterSequence,
  applyErrandDelivery,
} from '../sketch/src/minigames-logic.js';

const ROOT = new URL('..', import.meta.url);

test('station catalog covers pantry, vending machine, and printer with DE/EN/ZH labels', () => {
  assert.deepEqual(Object.keys(STATION_ITEMS), ['pantry', 'vend', 'printer']);
  for (const [station, ids] of Object.entries(STATION_ITEMS)) {
    assert.equal(ids.length, 3);
    for (const id of ids) {
      const it = ERRAND_ITEMS[id];
      assert.equal(it.station, station);
      assert.ok(itemLabel(id, 'de').length > 2);
      assert.ok(itemLabel(id, 'en').length > 2);
      assert.ok(itemLabel(id, 'zh').length >= 2);
    }
  }
});

test('barista timing gauge scores perfect, good, and miss zones accurately', () => {
  assert.deepEqual(evaluateBrewPosition(0.5), { ok: true, tier: 'perfect', bonus: 25 });
  assert.deepEqual(evaluateBrewPosition(0.25), { ok: true, tier: 'good', bonus: 15 });
  assert.deepEqual(evaluateBrewPosition(0.05), { ok: false, tier: 'miss', bonus: 0 });
  assert.deepEqual(evaluateBrewPosition(0.95), { ok: false, tier: 'miss', bonus: 0 });
});

test('vending machine claw catch evaluates 3 slots cleanly', () => {
  assert.equal(evaluateVendingSlot(0.16, 0).tier, 'perfect');
  assert.equal(evaluateVendingSlot(0.50, 1).ok, true);
  assert.equal(evaluateVendingSlot(0.84, 2).ok, true);
  assert.equal(evaluateVendingSlot(0.16, 2).ok, false);
});

test('printer collate sequence creates a valid permutation of [1, 2, 3]', () => {
  for (let s = 0; s < 1; s += 0.2) {
    const seq = createPrinterSequence(s);
    assert.equal(seq.expect, 1);
    assert.deepEqual([...seq.tiles].sort((a, b) => a - b), [1, 2, 3]);
    assert.deepEqual(seq.done, []);
  }
});

test('delivering held items fulfills matching wishes cleanly and caps mood at 100%', () => {
  const initial = {
    held: { id: 'coffee', quality: 'perfect' },
    wish: { itemId: 'coffee', station: 'pantry', since: 10 },
    delivered: 2,
    mood: 80,
  };
  const res = applyErrandDelivery(initial, { now: 42 });
  assert.equal(res.ok, true);
  assert.equal(res.matchedWish, true);
  assert.equal(res.gain, 33);
  assert.equal(res.state.held, null);
  assert.equal(res.state.wish, null);
  assert.equal(res.state.delivered, 3);
  assert.equal(res.state.mood, 100);
  assert.equal(res.state.lastDeliveredAt, 42);

  // Unrequested surprise delivery still keeps mood boosted cleanly
  const surprise = applyErrandDelivery({
    held: { id: 'report', quality: 'good' },
    wish: { itemId: 'mate', station: 'vend', since: 5 },
    delivered: 0,
    mood: 60,
  }, { now: 50 });
  assert.equal(surprise.ok, true);
  assert.equal(surprise.matchedWish, false);
  assert.equal(surprise.state.wish?.itemId, 'mate');
  assert.equal(surprise.state.mood, 72);
});

test('zero-token guarantee: minigames module makes zero LLM or host prompt calls', () => {
  const src = readFileSync(new URL('sketch/src/minigames.js', ROOT), 'utf8');
  assert.equal(/\bfetch\s*\(/.test(src), false);
  assert.equal(/EventSource|WebSocket|\/say|\/reply|\/ask/.test(src), false);

  const gearSrc = readFileSync(fileURLToPath(new URL('sketch/src/gear.js', ROOT)), 'utf8');
  assert.ok(gearSrc.includes("hot('pantry'"));
  assert.ok(gearSrc.includes("hot('printer'"));
  assert.ok(gearSrc.includes("hot('vend'"));
});

test('minigames modal manages focus, aria-modal, focused button Enter/Space, and busy HUD guard', () => {
  const src = readFileSync(new URL('sketch/src/minigames.js', ROOT), 'utf8')
    .replace(/^import[\s\S]*?from 'cw\/minigames-logic\.js';/m, '')
    .replace(/export \{[\s\S]*?\};/, '')
    .replace('export function createMinigames', 'function createMinigames');

  const bus = new EventEmitter();
  const W = { mods: { ui: { busy: false } }, t: 0, agentName: () => 'Agent' };
  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const elements = [];
  let activeElement = null;

  const openerBtn = {
    isConnected: true,
    focusCalled: 0,
    focus() { this.focusCalled++; activeElement = this; },
  };
  activeElement = openerBtn;

  function makeNode() {
    const attrs = {};
    const listeners = {};
    let clickedClose = 0;
    const closeBtn = {
      closest: (s) => (s === 'button' ? closeBtn : null),
      click: () => { clickedClose++; listeners.click?.({ target: { closest: (s) => (s === '[data-act]' ? { dataset: { act: 'close' } } : null) } }); },
    };
    const node = {
      className: '',
      innerHTML: '',
      attrs,
      listeners,
      isConnected: true,
      focusCalled: 0,
      classList: {
        add(c) { node.className += ` ${c}`; },
        remove(c) { node.className = node.className.replace(c, '').trim(); },
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      addEventListener(ev, fn) { listeners[ev] = fn; },
      focus() { node.focusCalled++; activeElement = node; },
      contains(el) { return el === node || el === closeBtn; },
      querySelector(s) {
        if (s === '.mg-needle' || s === '.mg-claw') return { style: { left: '0%' } };
        return null;
      },
      _closeBtn: closeBtn,
      get _clickedClose() { return clickedClose; },
    };
    return node;
  }

  const document = {
    get activeElement() { return activeElement; },
    createElement: () => makeNode(),
  };
  const root = { append: (el) => elements.push(el) };

  const createMinigames = runInNewContext(src + '\ncreateMinigames', {
    W,
    bus,
    clamp,
    ERRAND_ITEMS,
    STATION_ITEMS,
    itemLabel,
    evaluateBrewPosition,
    evaluateVendingSlot,
    createPrinterSequence,
    applyErrandDelivery,
    document,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  }, { filename: 'sketch/src/minigames.js' });

  const mg = createMinigames({ root, esc: String, ico: () => '', toast: () => {}, lang: 'en' });
  const [nHud, nMod] = elements;

  assert.equal(nMod.getAttribute('aria-modal'), 'true');
  assert.equal(nMod.getAttribute('tabindex'), '-1');

  // HUD clicks must be ignored while UI is busy
  W.mods.ui.busy = true;
  nHud.listeners.click({ target: { closest: (s) => (s === '[data-act]' ? { dataset: { act: 'open', s: 'pantry' } } : null) } });
  assert.equal(mg.isOpen, false);

  // Opening moves focus into nMod; closing restores focus to openerBtn
  W.mods.ui.busy = false;
  mg.open('pantry');
  assert.equal(mg.isOpen, true);
  assert.equal(nMod.focusCalled, 1);
  assert.equal(activeElement, nMod);

  // Focused button inside modal receives Enter/Space click instead of triggerHit()
  activeElement = nMod._closeBtn;
  let prevented = false;
  const handled = mg.onKey({ code: 'Enter', repeat: false, preventDefault() { prevented = true; } });
  assert.equal(handled, true);
  assert.equal(prevented, true);
  assert.equal(nMod._clickedClose, 1);
  assert.equal(mg.isOpen, false);
  assert.equal(openerBtn.focusCalled, 1);
  assert.equal(activeElement, openerBtn);
});
