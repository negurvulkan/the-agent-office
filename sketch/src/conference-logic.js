// Pure logic for Zoom-style multi-office conference mode:
// selectable splitscreen layouts, slot assignment, spotlight pinning, pagination, and embed URL building.

export const CONFERENCE_LAYOUTS = [
  {
    id: 'split-2',
    slots: 2,
    kind: 'grid',
    cols: 2,
    rows: 1,
    fpsMain: 24,
    fpsTile: 24,
    labels: { de: 'Splitscreen 1×2', en: 'Split 1×2', zh: '双屏 1×2' },
    short: '1×2',
  },
  {
    id: 'grid-4',
    slots: 4,
    kind: 'grid',
    cols: 2,
    rows: 2,
    fpsMain: 18,
    fpsTile: 18,
    labels: { de: 'Galerie 2×2', en: 'Gallery 2×2', zh: '四宫格 2×2' },
    short: '2×2',
  },
  {
    id: 'spotlight-4',
    slots: 4,
    kind: 'spotlight-side',
    cols: 2,
    rows: 3,
    fpsMain: 24,
    fpsTile: 14,
    labels: { de: 'Fokus 1+3', en: 'Spotlight 1+3', zh: '主讲 1+3' },
    short: '1+3',
  },
  {
    id: 'spotlight-5',
    slots: 5,
    kind: 'spotlight-top',
    cols: 4,
    rows: 2,
    fpsMain: 24,
    fpsTile: 12,
    labels: { de: 'Bühne 1+4', en: 'Stage 1+4', zh: '舞台 1+4' },
    short: '1+4',
  },
  {
    id: 'grid-6',
    slots: 6,
    kind: 'grid',
    cols: 3,
    rows: 2,
    fpsMain: 14,
    fpsTile: 14,
    labels: { de: 'Galerie 3×2', en: 'Gallery 3×2', zh: '六宫格 3×2' },
    short: '3×2',
  },
  {
    id: 'grid-9',
    slots: 9,
    kind: 'grid',
    cols: 3,
    rows: 3,
    fpsMain: 12,
    fpsTile: 12,
    labels: { de: 'Galerie 3×3', en: 'Gallery 3×3', zh: '九宫格 3×3' },
    short: '3×3',
  },
];

export const DEFAULT_LAYOUT_ID = 'grid-4';

export const CAMERA_PRESETS = [
  { id: 'board', labels: { de: 'Übersicht', en: 'Overview', zh: '全景' } },
  { id: 'side', labels: { de: 'Nah', en: 'Close-up', zh: '侧面' } },
  { id: 'crew', labels: { de: 'Schreibtische', en: 'Desks', zh: '工位' } },
  { id: 'window', labels: { de: 'Fenster', en: 'Window', zh: '窗边' } },
];

export function getConferenceLayout(id) {
  return CONFERENCE_LAYOUTS.find((l) => l.id === id) ?? CONFERENCE_LAYOUTS.find((l) => l.id === DEFAULT_LAYOUT_ID);
}

export function layoutLabel(layoutOrId, lang = 'de') {
  const layout = typeof layoutOrId === 'string' ? getConferenceLayout(layoutOrId) : layoutOrId;
  if (!layout?.labels) return '';
  return layout.labels[lang] ?? layout.labels.en ?? layout.id;
}

export function cameraPresetLabel(camId, lang = 'de') {
  const entry = CAMERA_PRESETS.find((c) => c.id === camId) ?? CAMERA_PRESETS[0];
  return entry.labels[lang] ?? entry.labels.en;
}

export function nextCameraPreset(current = 'board') {
  const idx = CAMERA_PRESETS.findIndex((c) => c.id === current);
  return CAMERA_PRESETS[(idx + 1) % CAMERA_PRESETS.length].id;
}

export function isSpotlightLayout(layoutOrId) {
  const layout = typeof layoutOrId === 'string' ? getConferenceLayout(layoutOrId) : layoutOrId;
  return layout?.kind === 'spotlight-side' || layout?.kind === 'spotlight-top';
}

/**
 * Sorts sessions deterministically for conference display:
 * floors ascending, with waiting/active sessions still discoverable in order.
 */
export function sortConferenceSessions(sessions = []) {
  return [...(Array.isArray(sessions) ? sessions : [])]
    .filter((s) => s && typeof s.id === 'string' && s.id.length > 0)
    .sort((a, b) => {
      const fa = Number.isFinite(a.floor) ? a.floor : 999;
      const fb = Number.isFinite(b.floor) ? b.floor : 999;
      if (fa !== fb) return fa - fb;
      return String(a.id).localeCompare(String(b.id));
    });
}

/**
 * Resolves which office sessions occupy each slot in the chosen Zoom-like layout.
 *
 * - Supports spotlight pinning (slot 0 in spotlight layouts).
 * - Supports per-slot manual overrides (`slotOverrides`: { [slotIndex]: sessionId }).
 * - Deduplicates sessions so the same office isn't rendered twice unless explicitly forced.
 * - Supports pagination when more sessions exist than layout slots.
 */
export function resolveConferenceSlots({
  sessions = [],
  layoutId = DEFAULT_LAYOUT_ID,
  spotlightId = '',
  hereId = '',
  slotOverrides = {},
  page = 0,
} = {}) {
  const layout = getConferenceLayout(layoutId);
  const sorted = sortConferenceSessions(sessions);
  const byId = new Map(sorted.map((s) => [s.id, s]));
  const spotlight = isSpotlightLayout(layout);

  // Determine active spotlight session (only used in spotlight layouts)
  let resolvedSpotlightId = '';
  if (spotlight) {
    if (spotlightId && byId.has(spotlightId)) resolvedSpotlightId = spotlightId;
    else if (hereId && byId.has(hereId)) resolvedSpotlightId = hereId;
    else if (sorted.length > 0) resolvedSpotlightId = sorted[0].id;
  }

  // Build ordered pool for pagination
  let pool = sorted;
  if (spotlight && resolvedSpotlightId) {
    const rest = sorted.filter((s) => s.id !== resolvedSpotlightId);
    const sideCapacity = Math.max(1, layout.slots - 1);
    const totalPages = Math.max(1, Math.ceil(rest.length / sideCapacity));
    const safePage = Math.max(0, Math.min(totalPages - 1, Math.floor(Number(page) || 0)));
    const pageSlice = rest.slice(safePage * sideCapacity, (safePage + 1) * sideCapacity);
    const defaults = [byId.get(resolvedSpotlightId), ...pageSlice];

    const slots = applyOverrides(layout, defaults, byId, slotOverrides, resolvedSpotlightId, true);
    return {
      layout,
      slots,
      page: safePage,
      totalPages,
      spotlightId: slots[0]?.session?.id || resolvedSpotlightId,
      totalSessions: sorted.length,
    };
  }

  const totalPages = Math.max(1, Math.ceil(pool.length / layout.slots));
  const safePage = Math.max(0, Math.min(totalPages - 1, Math.floor(Number(page) || 0)));
  const defaults = pool.slice(safePage * layout.slots, (safePage + 1) * layout.slots);
  const slots = applyOverrides(layout, defaults, byId, slotOverrides, '', false);

  return {
    layout,
    slots,
    page: safePage,
    totalPages,
    spotlightId: resolvedSpotlightId,
    totalSessions: sorted.length,
  };
}

function applyOverrides(layout, defaults, byId, slotOverrides, resolvedSpotlightId, spotlight) {
  const chosen = new Array(layout.slots).fill(null);
  const used = new Set();

  // First honor valid explicit overrides (skip slot 0 if spotlightId explicitly set)
  if (slotOverrides && typeof slotOverrides === 'object') {
    for (let i = 0; i < layout.slots; i++) {
      if (spotlight && i === 0 && resolvedSpotlightId) continue;
      const ovId = slotOverrides[i] ?? slotOverrides[String(i)];
      if (ovId && byId.has(ovId) && !used.has(ovId)) {
        chosen[i] = byId.get(ovId);
        used.add(ovId);
      }
    }
  }

  // Spotlight slot 0 gets resolvedSpotlightId if not already taken
  if (spotlight && resolvedSpotlightId && byId.has(resolvedSpotlightId) && !chosen[0]) {
    if (used.has(resolvedSpotlightId)) {
      const prevIdx = chosen.findIndex((s) => s?.id === resolvedSpotlightId);
      if (prevIdx > 0) chosen[prevIdx] = null;
    }
    chosen[0] = byId.get(resolvedSpotlightId);
    used.add(resolvedSpotlightId);
  }

  // Fill remaining slots from defaults without duplicates
  let dIdx = 0;
  for (let i = 0; i < layout.slots; i++) {
    if (chosen[i]) continue;
    while (dIdx < defaults.length && (!defaults[dIdx] || used.has(defaults[dIdx].id))) {
      dIdx++;
    }
    if (dIdx < defaults.length) {
      chosen[i] = defaults[dIdx++];
      used.add(chosen[i].id);
    }
  }

  // If overrides displaced a default session, fill any still-empty slot from remaining byId entries
  if (used.size < byId.size) {
    for (let i = 0; i < layout.slots; i++) {
      if (chosen[i]) continue;
      for (const s of byId.values()) {
        if (!used.has(s.id)) {
          chosen[i] = s;
          used.add(s.id);
          break;
        }
      }
    }
  }

  return chosen.map((session, index) => {
    const isPrimary = spotlight && index === 0;
    return {
      index,
      session,
      isPrimary,
      fps: isPrimary ? layout.fpsMain : layout.fpsTile,
    };
  });
}

/**
 * Picks a sensible initial layout when the user opens conference mode for the first time
 * based on how many offices are active.
 */
export function recommendLayoutForCount(count = 1) {
  const n = Math.max(0, Number(count) || 0);
  if (n <= 2) return 'split-2';
  if (n <= 4) return 'grid-4';
  if (n <= 6) return 'grid-6';
  return 'grid-9';
}

/**
 * Builds the same-origin embed URL for a live 3D office tile.
 */
export function buildTileEmbedUrl({
  baseHref = 'http://127.0.0.1:8080/?demo=live',
  sessionId = '',
  live = true,
  lang = '',
  roomLayout = '',
  time = '',
  cam = 'board',
  fps = 18,
} = {}) {
  const url = new URL(baseHref);
  url.hash = '';
  const q = new URLSearchParams();
  q.set('demo', live ? 'live' : 'main');
  q.set('embed', '1');
  if (sessionId) q.set('session', String(sessionId));
  if (lang) q.set('lang', String(lang));
  if (roomLayout) q.set('layout', String(roomLayout));
  if (time) q.set('time', String(time));
  if (cam && CAMERA_PRESETS.some((c) => c.id === cam)) q.set('cam', cam);
  q.set('q', 'low');
  q.set('ao', '0');
  const safeFps = Math.max(8, Math.min(30, Math.round(Number(fps) || 18)));
  q.set('fps', String(safeFps));
  url.search = q.toString();
  return url.toString();
}
