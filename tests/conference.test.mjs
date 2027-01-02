import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import {
  CONFERENCE_LAYOUTS,
  CAMERA_PRESETS,
  DEFAULT_LAYOUT_ID,
  getConferenceLayout,
  layoutLabel,
  cameraPresetLabel,
  nextCameraPreset,
  isSpotlightLayout,
  sortConferenceSessions,
  resolveConferenceSlots,
  recommendLayoutForCount,
  buildTileEmbedUrl,
} from '../sketch/src/conference-logic.js';
import { createHostServer } from '../host/server.mjs';

const ROOT = new URL('..', import.meta.url);

function makeSessions(count) {
  const providers = [
    { provider: 'antigravity', providerLabel: 'Antigravity', providerShort: 'AG', accent: '#FC8416' },
    { provider: 'claude', providerLabel: 'Claude Code', providerShort: 'CC', accent: '#D97757' },
    { provider: 'codex', providerLabel: 'Codex CLI', providerShort: 'CX', accent: '#10A37F' },
    { provider: 'opencode', providerLabel: 'OpenCode', providerShort: 'OC', accent: '#6366F1' },
  ];
  return Array.from({ length: count }, (_, i) => ({
    id: `s${i + 1}`,
    floor: i + 2,
    title: `Office ${i + 1}`,
    state: i === 1 ? 'wait' : i % 2 === 0 ? 'busy' : 'idle',
    ...providers[i % providers.length],
  }));
}

test('conference layout catalog exposes 6 Zoom-style splitscreen layouts with DE/EN/ZH labels', () => {
  assert.deepEqual(
    CONFERENCE_LAYOUTS.map((l) => l.id),
    ['split-2', 'grid-4', 'spotlight-4', 'spotlight-5', 'grid-6', 'grid-9'],
  );
  assert.deepEqual(
    CONFERENCE_LAYOUTS.map((l) => l.slots),
    [2, 4, 4, 5, 6, 9],
  );
  for (const layout of CONFERENCE_LAYOUTS) {
    assert.ok(layoutLabel(layout.id, 'de').length > 2);
    assert.ok(layoutLabel(layout.id, 'en').length > 2);
    assert.ok(layoutLabel(layout.id, 'zh').length >= 2);
    assert.ok(layout.fpsMain >= layout.fpsTile);
  }
  assert.equal(getConferenceLayout('unknown').id, DEFAULT_LAYOUT_ID);
  assert.equal(isSpotlightLayout('spotlight-4'), true);
  assert.equal(isSpotlightLayout('spotlight-5'), true);
  assert.equal(isSpotlightLayout('grid-4'), false);
});

test('resolveConferenceSlots fills grid layouts by floor order and leaves remaining slots empty', () => {
  const sessions = makeSessions(3).reverse();
  const sorted = sortConferenceSessions(sessions);
  assert.deepEqual(sorted.map((s) => s.floor), [2, 3, 4]);

  const res = resolveConferenceSlots({ sessions, layoutId: 'grid-4' });
  assert.equal(res.slots.length, 4);
  assert.equal(res.page, 0);
  assert.equal(res.totalPages, 1);
  assert.deepEqual(res.slots.map((sl) => sl.session?.id ?? null), ['s1', 's2', 's3', null]);
  assert.equal(res.slots.every((sl) => !sl.isPrimary), true);
});

test('resolveConferenceSlots pins spotlight session to primary slot 0 and paginates remaining offices', () => {
  const sessions = makeSessions(7);
  const page0 = resolveConferenceSlots({
    sessions,
    layoutId: 'spotlight-4',
    spotlightId: 's4',
    page: 0,
  });

  assert.equal(page0.totalPages, 2);
  assert.equal(page0.page, 0);
  assert.equal(page0.spotlightId, 's4');
  assert.equal(page0.slots[0].isPrimary, true);
  assert.equal(page0.slots[0].fps, 24);
  assert.equal(page0.slots[1].fps, 14);
  assert.deepEqual(page0.slots.map((sl) => sl.session?.id), ['s4', 's1', 's2', 's3']);

  const page1 = resolveConferenceSlots({
    sessions,
    layoutId: 'spotlight-4',
    spotlightId: 's4',
    page: 1,
  });
  assert.equal(page1.page, 1);
  assert.deepEqual(page1.slots.map((sl) => sl.session?.id), ['s4', 's5', 's6', 's7']);

  // Out-of-bounds page clamps safely to last page
  const clamped = resolveConferenceSlots({
    sessions,
    layoutId: 'spotlight-4',
    spotlightId: 's4',
    page: 99,
  });
  assert.equal(clamped.page, 1);
});

test('resolveConferenceSlots honors per-slot overrides without duplicating offices', () => {
  const sessions = makeSessions(5);
  const res = resolveConferenceSlots({
    sessions,
    layoutId: 'grid-4',
    slotOverrides: { 0: 's5', 2: 's3' },
  });
  const ids = res.slots.map((sl) => sl.session?.id);
  assert.equal(ids[0], 's5');
  assert.equal(ids[2], 's3');
  assert.equal(new Set(ids).size, 4);
});

test('recommendLayoutForCount and camera preset cycling behave predictably', () => {
  assert.equal(recommendLayoutForCount(1), 'split-2');
  assert.equal(recommendLayoutForCount(2), 'split-2');
  assert.equal(recommendLayoutForCount(4), 'grid-4');
  assert.equal(recommendLayoutForCount(6), 'grid-6');
  assert.equal(recommendLayoutForCount(8), 'grid-9');

  let cam = CAMERA_PRESETS[0].id;
  const seen = new Set();
  for (let i = 0; i < CAMERA_PRESETS.length; i++) {
    assert.ok(cameraPresetLabel(cam, 'de').length > 0);
    seen.add(cam);
    cam = nextCameraPreset(cam);
  }
  assert.equal(seen.size, CAMERA_PRESETS.length);
  assert.equal(cam, CAMERA_PRESETS[0].id);
});

test('buildTileEmbedUrl builds safe same-origin embed URLs, clamps FPS, and strips auth ticket hash', () => {
  const href = buildTileEmbedUrl({
    baseHref: 'http://127.0.0.1:4123/?demo=live#secret-ticket',
    sessionId: 'cc_abc123',
    live: true,
    lang: 'de',
    roomLayout: 'b',
    time: 'dusk',
    cam: 'side',
    fps: 120,
  });
  const u = new URL(href);
  assert.equal(u.hash, '');
  assert.equal(u.searchParams.get('demo'), 'live');
  assert.equal(u.searchParams.get('embed'), '1');
  assert.equal(u.searchParams.get('session'), 'cc_abc123');
  assert.equal(u.searchParams.get('lang'), 'de');
  assert.equal(u.searchParams.get('layout'), 'b');
  assert.equal(u.searchParams.get('time'), 'dusk');
  assert.equal(u.searchParams.get('cam'), 'side');
  assert.equal(u.searchParams.get('q'), 'low');
  assert.equal(u.searchParams.get('ao'), '0');
  assert.equal(u.searchParams.get('fps'), '30');

  const demoHref = buildTileEmbedUrl({
    baseHref: 'http://127.0.0.1:4123/?demo=main',
    sessionId: 's2',
    live: false,
    cam: 'invalid_cam',
    fps: 2,
  });
  const du = new URL(demoHref);
  assert.equal(du.searchParams.get('demo'), 'main');
  assert.equal(du.searchParams.get('cam'), null);
  assert.equal(du.searchParams.get('fps'), '8');
});

test('host CSP permits same-origin conference iframes and serves conference assets', async () => {
  const tmpHome = mkdtempSync(join(tmpdir(), 'tao-conf-'));
  const host = createHostServer({ home: tmpHome, port: 0, noWindow: true });
  const info = await host.start();
  try {
    const htmlRes = await fetch(`http://127.0.0.1:${info.port}/?demo=live`);
    assert.equal(htmlRes.status, 200);
    const csp = htmlRes.headers.get('content-security-policy') || '';
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'self'/);
    assert.match(csp, /frame-src 'self'/);

    const modRes = await fetch(`http://127.0.0.1:${info.port}/src/conference.js`);
    assert.equal(modRes.status, 200);
    assert.match(modRes.headers.get('content-type') || '', /javascript/);

    const logicRes = await fetch(`http://127.0.0.1:${info.port}/src/conference-logic.js`);
    assert.equal(logicRes.status, 200);
  } finally {
    await host.stop();
    rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('conference mode hooks cleanly into UI, phone, embed lifecycle, and render pause', () => {
  const uiSrc = readFileSync(fileURLToPath(new URL('sketch/src/ui.js', ROOT)), 'utf8');
  const mainSrc = readFileSync(fileURLToPath(new URL('sketch/src/main.js', ROOT)), 'utf8');
  const liveSrc = readFileSync(fileURLToPath(new URL('sketch/src/live.js', ROOT)), 'utf8');
  const phoneSrc = readFileSync(fileURLToPath(new URL('sketch/src/phone.js', ROOT)), 'utf8');
  const soundSrc = readFileSync(fileURLToPath(new URL('sketch/src/sound.js', ROOT)), 'utf8');

  assert.ok(uiSrc.includes("import { createConference } from 'cw/conference.js';"));
  assert.ok(uiSrc.includes("c === 'KeyV'"));
  assert.ok(uiSrc.includes('conference.syncDemo(o.sessions)'));
  assert.ok(mainSrc.includes('if (W.pausedRender)'));
  assert.ok(mainSrc.includes("e.data.type === 'ao:embed-camera'"));
  assert.ok(liveSrc.includes("bus.on('embed:session'"));
  assert.ok(phoneSrc.includes('data-ph="open-conf"'));
  assert.ok(soundSrc.includes('if (W.embed) return;'));
});
