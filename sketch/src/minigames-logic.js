// Pure zero-token minigame & errand mechanics (shared by browser UI and Node tests).

export const ERRAND_ITEMS = {
  // Küche / Pantry (Barista-Timing)
  coffee:   { id: 'coffee',   station: 'pantry',  kind: 'drink', icon: '☕', de: 'Frischer Espresso', en: 'Fresh Espresso', zh: '现磨浓缩咖啡', act: 'tea' },
  matcha:   { id: 'matcha',   station: 'pantry',  kind: 'drink', icon: '🍵', de: 'Matcha Latte',      en: 'Matcha Latte',   zh: '抹茶拿铁',     act: 'tea' },
  cookie:   { id: 'cookie',   station: 'pantry',  kind: 'snack', icon: '🍪', de: 'Warme Kekse',       en: 'Warm Cookies',   zh: '现烤曲奇',     act: 'praise' },
  // Getränke- & Snackautomat (Automaten-Wahl)
  cola:     { id: 'cola',     station: 'vend',    kind: 'drink', icon: '🥤', de: 'Eiskalte Cola',     en: 'Ice-Cold Cola',  zh: '冰镇可乐',     act: 'tea' },
  mate:     { id: 'mate',     station: 'vend',    kind: 'drink', icon: '⚡', de: 'Club Mate',         en: 'Sparkling Mate', zh: '气泡提神饮',   act: 'tea' },
  pretzel:  { id: 'pretzel',  station: 'vend',    kind: 'snack', icon: '🥨', de: 'Laugen-Brezel',     en: 'Salted Pretzel', zh: '脆烤碱水结',   act: 'praise' },
  // Drucker (Druck & Sortier-Sprint)
  report:   { id: 'report',   station: 'printer', kind: 'paper', icon: '📄', de: 'Statusbericht',     en: 'Status Report',  zh: '进度报告',     act: 'praise' },
  arch:     { id: 'arch',     station: 'printer', kind: 'paper', icon: '📐', de: 'Architektur-Plan',  en: 'Blueprint',      zh: '架构图纸',     act: 'praise' },
  contract: { id: 'contract', station: 'printer', kind: 'paper', icon: '📋', de: 'Freigabe-Papiere',  en: 'Sign-off Pack',  zh: '审批文件',     act: 'praise' },
};

export const STATION_ITEMS = {
  pantry: ['coffee', 'matcha', 'cookie'],
  vend: ['cola', 'mate', 'pretzel'],
  printer: ['report', 'arch', 'contract'],
};

const clamp01 = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));

export function itemLabel(id, lang = 'de') {
  const it = ERRAND_ITEMS[id];
  if (!it) return String(id || '');
  return lang === 'de' ? it.de : lang === 'zh' ? it.zh : it.en;
}

export function evaluateBrewPosition(pos) {
  const p = clamp01(Number(pos) || 0, 0, 1);
  if (p >= 0.38 && p <= 0.62) return { ok: true, tier: 'perfect', bonus: 25 };
  if (p >= 0.22 && p <= 0.78) return { ok: true, tier: 'good', bonus: 15 };
  return { ok: false, tier: 'miss', bonus: 0 };
}

export function evaluateVendingSlot(clawX, targetIndex, totalSlots = 3) {
  const span = 1 / totalSlots;
  const idx = Math.min(totalSlots - 1, Math.max(0, Math.floor(clamp01(clawX, 0, 0.9999) / span)));
  if (idx === targetIndex) {
    const center = (targetIndex + 0.5) * span;
    const dist = Math.abs(clawX - center);
    return { ok: true, hitIndex: idx, tier: dist < span * 0.24 ? 'perfect' : 'good', bonus: dist < span * 0.24 ? 25 : 15 };
  }
  return { ok: false, hitIndex: idx, tier: 'miss', bonus: 0 };
}

export function createPrinterSequence(seed = Math.random()) {
  const shift = Math.floor(clamp01(seed, 0, 0.9999) * 6);
  const perms = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]];
  return { tiles: perms[shift], expect: 1, done: [] };
}

export function applyErrandDelivery(state, { now = 0 } = {}) {
  if (!state?.held) return { ok: false, state };
  const held = state.held;
  const it = ERRAND_ITEMS[held.id];
  if (!it) return { ok: false, state };
  const matchedWish = !!state.wish && state.wish.itemId === held.id;
  const gain = (matchedWish ? 25 : 12) + (held.quality === 'perfect' ? 8 : 0);
  const next = {
    ...state,
    held: null,
    wish: matchedWish ? null : state.wish,
    delivered: (state.delivered || 0) + 1,
    mood: clamp01((state.mood ?? 65) + gain, 0, 100),
    lastDeliveredAt: now,
  };
  return { ok: true, item: it, quality: held.quality, matchedWish, gain, state: next };
}
