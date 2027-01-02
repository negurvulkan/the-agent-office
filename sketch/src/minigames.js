// Büro-Botengänge & Minispiele (Küche, Getränkeautomat, Drucker): 100 % lokal im Browser, 0 Token-Verbrauch.
import { W, bus, clamp } from 'cw/core.js';
import {
  ERRAND_ITEMS,
  STATION_ITEMS,
  itemLabel,
  evaluateBrewPosition,
  evaluateVendingSlot,
  createPrinterSequence,
  applyErrandDelivery,
} from 'cw/minigames-logic.js';

export {
  ERRAND_ITEMS,
  STATION_ITEMS,
  itemLabel,
  evaluateBrewPosition,
  evaluateVendingSlot,
  createPrinterSequence,
  applyErrandDelivery,
};

const STORAGE_KEY = 'tao-errands-v1';

function readStats() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { delivered: 0, mood: 68 };
    const parsed = JSON.parse(raw);
    return {
      delivered: Math.max(0, Number(parsed.delivered) || 0),
      mood: clamp(Number(parsed.mood ?? 68), 0, 100),
    };
  } catch {
    return { delivered: 0, mood: 68 };
  }
}

function saveStats({ delivered, mood }) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ delivered, mood }));
  } catch { /* ignore private mode */ }
}

export function createMinigames({ root, esc, ico, toast, lang = 'de', agentName = () => W.agentName?.() || 'Agent' }) {
  const de = lang === 'de';
  const zhMode = lang === 'zh';
  const t = (deText, enText, zhText) => (de ? deText : zhMode ? zhText : enText);

  const persisted = readStats();
  let state = {
    held: null,          // { id, quality: 'good' | 'perfect' }
    wish: null,          // { itemId, station, since }
    delivered: persisted.delivered,
    mood: persisted.mood,
    lastDeliveredAt: -10,
  };

  let modal = null;      // null | { station, itemId, phase, pos, dir, msg, kind, clawTarget, printer }
  let rafId = 0;
  let lastFrame = 0;
  let nextWishAt = 14;   // first casual wish after ~14s in browser time
  let hudKey = '';
  let animTarget = null;
  let prevFocus = null;

  const nHud = document.createElement('div');
  nHud.className = 'errand-hud';
  root.append(nHud);

  const nMod = document.createElement('section');
  nMod.className = 'minigame pl off';
  nMod.setAttribute('role', 'dialog');
  nMod.setAttribute('aria-modal', 'true');
  nMod.setAttribute('tabindex', '-1');
  nMod.setAttribute('aria-label', t('Büro-Minispiel', 'Office Minigame', '办公室小游戏'));
  root.append(nMod);

  const stationMeta = {
    pantry: {
      icon: '☕',
      title: t('Teeküche · Barista-Station', 'Kitchenette · Barista Station', '茶水间 · 手冲吧台'),
      sub: t('Wähle Getränk oder Gebäck und stoppe im grünen Bereich.', 'Pick a drink or cookie and stop inside the green zone.', '选择饮品或点心，在绿色最佳区间停下指针。'),
    },
    vend: {
      icon: '🥤',
      title: t('Getränke- & Snackautomat', 'Vending Machine', '自动贩卖机'),
      sub: t('Wähle ein Fach und fange den Greifarm genau über dem Slot ab.', 'Choose a slot and catch the claw right over it.', '选好货道，在机械爪对准时按下出货。'),
    },
    printer: {
      icon: '🖨️',
      title: t('Drucker & Dokumenten-Ausgabe', 'Printer & Collation', '打印与文件整理'),
      sub: t('Sammle die Seiten in der richtigen Reihenfolge (1 → 2 → 3).', 'Collect and sort the printed sheets in order (1 → 2 → 3).', '按顺序（1 → 2 → 3）整理刚刚印好的纸张。'),
    },
  };

  const wishPromptText = itemId => {
    const name = itemLabel(itemId, lang);
    const it = ERRAND_ITEMS[itemId];
    if (!it) return name;
    if (it.station === 'printer') {
      return t(`Könntest du mir „${name}“ vom Drucker mitbringen?`, `Could you bring "${name}" from the printer?`, `能帮我从打印区拿一份「${name}」吗？`);
    }
    if (it.station === 'vend') {
      return t(`Ein „${name}“ aus dem Automaten wäre jetzt perfekt!`, `Could really go for "${name}" from the vending machine!`, `真想来一份贩卖机的「${name}」！`);
    }
    return t(`Hast du Lust, mir „${name}“ aus der Küche zu machen?`, `Fancy making "${name}" in the kitchen for me?`, `能去茶水间帮我做一份「${name}」吗？`);
  };

  function emitWishUpdate() {
    bus.emit('errand:state', {
      held: state.held,
      wish: state.wish,
      mood: state.mood,
      delivered: state.delivered,
    });
  }

  function renderHud() {
    const heldIt = state.held ? ERRAND_ITEMS[state.held.id] : null;
    const wishIt = state.wish ? ERRAND_ITEMS[state.wish.itemId] : null;
    const nearId = W.near?.id || '';
    const wishStation = wishIt ? t(
      wishIt.station === 'pantry' ? 'Küche' : wishIt.station === 'vend' ? 'Automat' : 'Drucker',
      wishIt.station === 'pantry' ? 'Kitchen' : wishIt.station === 'vend' ? 'Vending' : 'Printer',
      wishIt.station === 'pantry' ? '茶水间' : wishIt.station === 'vend' ? '贩卖机' : '打印区',
    ) : '';

    const key = [
      heldIt?.id || '',
      state.held?.quality || '',
      wishIt?.id || '',
      nearId === 'hero' ? 'h' : '',
      state.delivered,
      state.mood,
      !!modal,
      lang,
    ].join('|');
    if (key === hudKey) return;
    hudKey = key;

    const zeroTag = t('Lokal · 0 Tokens', 'Local · 0 Tokens', '本地零消耗');
    const handHtml = heldIt
      ? `<button type="button" class="errand-deliver${nearId === 'hero' ? ' near' : ''}" data-act="deliver">
           <span class="kbd">B</span>
           <span>${heldIt.icon} <b>${esc(itemLabel(heldIt.id, lang))}</b>${state.held.quality === 'perfect' ? ' ★' : ''} · ${esc(t('Übergeben', 'Deliver', '送给她'))}</span>
         </button>`
      : '';

    const quickHtml = `<div class="errand-quick">
           <button type="button" class="errand-mini" data-act="open" data-s="pantry" title="${esc(t('Teeküche', 'Kitchenette', '茶水间'))}">☕ ${esc(t('Küche', 'Kitchen', '茶水间'))}</button>
           <button type="button" class="errand-mini" data-act="open" data-s="vend" title="${esc(t('Getränkeautomat', 'Vending Machine', '贩卖机'))}">🥤 ${esc(t('Automat', 'Vending', '贩卖机'))}</button>
           <button type="button" class="errand-mini" data-act="open" data-s="printer" title="${esc(t('Drucker', 'Printer', '打印区'))}">🖨️ ${esc(t('Drucker', 'Printer', '打印区'))}</button>
         </div>`;

    const wishHtml = wishIt
      ? `<div class="errand-wish">
           <button type="button" class="errand-wish-go" data-act="wish-open" title="${esc(zeroTag)}">
             <span class="errand-badge">${esc(wishIt.icon)} ${esc(t('Wunsch', 'Request', '心愿'))}</span>
             <span class="errand-wish-txt">${esc(itemLabel(wishIt.id, lang))} <em>(${esc(wishStation)})</em></span>
           </button>
           <button type="button" class="errand-x" data-act="wish-drop" aria-label="${esc(t('Später', 'Dismiss', '忽略'))}">×</button>
         </div>`
      : '';

    const statHtml = `<div class="errand-stat" title="${esc(zeroTag)}">♥ ${state.mood}% · ${state.delivered}×</div>`;

    nHud.innerHTML = `<div class="errand-bar pl"><i class="bg"></i>${statHtml}${wishHtml}${quickHtml}${handHtml}</div>`;
  }

  function renderModal() {
    if (!modal) {
      animTarget = null;
      nMod.classList.add('off');
      return;
    }
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const hadFocus = !!(active && nMod.contains(active));
    const focusPick = active?.dataset?.pick ?? null;
    const focusSheet = active?.dataset?.sheet ?? null;
    const focusAct = active?.dataset?.act ?? null;

    nMod.classList.remove('off');
    const meta = stationMeta[modal.station];
    const items = STATION_ITEMS[modal.station];
    const wishMatch = id => state.wish?.itemId === id;

    const tabs = items.map((id, i) => {
      const it = ERRAND_ITEMS[id];
      const on = modal.itemId === id;
      const w = wishMatch(id);
      return `<button type="button" class="mg-tab${on ? ' on' : ''}${w ? ' wish' : ''}" data-pick="${esc(id)}">
        <span class="kbd">${i + 1}</span>
        <span>${it.icon} ${esc(itemLabel(id, lang))}</span>
        ${w ? `<em>${esc(t('Gesucht', 'Wanted', '需要'))}</em>` : ''}
      </button>`;
    }).join('');

    let gameHtml = '';
    if (modal.station === 'pantry') {
      const pct = (modal.pos * 100).toFixed(1);
      gameHtml = `
        <div class="mg-stage">
          <div class="mg-gauge">
            <div class="mg-good"></div>
            <div class="mg-perf"></div>
            <div class="mg-needle" style="left:${pct}%"></div>
          </div>
          <div class="mg-legend">
            <span>${esc(t('Kalt', 'Cold', '偏凉'))}</span>
            <b>${esc(t('Optimale Brühzone', 'Optimal Brew Zone', '最佳萃取区'))}</b>
            <span>${esc(t('Zu heiß', 'Too Hot', '过烫'))}</span>
          </div>
          <div class="mg-acts">
            ${modal.phase === 'done'
              ? `<button type="button" class="pl mg-go" data-act="take-close"><i class="bg"></i><span>${esc(t('Mitnehmen & Zurück', 'Take & Back', '拿好回去'))}</span><span class="kbd">Enter</span></button>
                 <button type="button" class="pl mg-retry" data-act="retry"><i class="bg"></i><span>${esc(t('Nochmal brühen', 'Brew again', '再做一次'))}</span></button>`
              : `<button type="button" class="pl mg-go" data-act="hit"><i class="bg"></i><span>${esc(t('Jetzt stoppen!', 'Stop now!', '立即停止'))}</span><span class="kbd">${esc(t('Leertaste', 'Space', '空格'))}</span></button>`}
          </div>
        </div>`;
    } else if (modal.station === 'vend') {
      const span = 100 / items.length;
      const targetIdx = items.indexOf(modal.itemId);
      const clawPct = (modal.pos * 100).toFixed(1);
      gameHtml = `
        <div class="mg-stage">
          <div class="mg-vend-rail">
            <div class="mg-claw" style="left:${clawPct}%">▼</div>
          </div>
          <div class="mg-slots">
            ${items.map((id, i) => {
              const it = ERRAND_ITEMS[id];
              const code = ['A1', 'B2', 'C3'][i];
              return `<div class="mg-slot${i === targetIdx ? ' target' : ''}">
                <small>${code}</small>
                <span class="mg-big">${it.icon}</span>
                <b>${esc(itemLabel(id, lang))}</b>
              </div>`;
            }).join('')}
          </div>
          <div class="mg-meter-note">${esc(t('Ziel: Markierten Slot treffen', 'Goal: Stop over highlighted slot', '目标：在亮起货道上方停下'))} (${Math.round(span)}%)</div>
          <div class="mg-acts">
            ${modal.phase === 'done'
              ? `<button type="button" class="pl mg-go" data-act="take-close"><i class="bg"></i><span>${esc(t('Nehmen & Zurück', 'Take & Back', '拿走返回'))}</span><span class="kbd">Enter</span></button>
                 <button type="button" class="pl mg-retry" data-act="retry"><i class="bg"></i><span>${esc(t('Anderes Fach', 'Another slot', '再选一次'))}</span></button>`
              : `<button type="button" class="pl mg-go" data-act="hit"><i class="bg"></i><span>${esc(t('Auswerfen!', 'Dispense!', '出货！'))}</span><span class="kbd">${esc(t('Leertaste', 'Space', '空格'))}</span></button>`}
          </div>
        </div>`;
    } else if (modal.station === 'printer') {
      const pr = modal.printer;
      const doneCount = pr.done.length;
      const stepLabels = [
        t('Deckblatt', 'Cover sheet', '封面页'),
        t('Hauptteil', 'Body pages', '正文页'),
        t('Heftung & Stempel', 'Staple & Stamp', '装订盖章'),
      ];
      gameHtml = `
        <div class="mg-stage">
          <div class="mg-progress"><div class="mg-progress-fill" style="width:${(doneCount / 3) * 100}%"></div></div>
          <div class="mg-sheets">
            ${pr.tiles.map(num => {
              const collected = pr.done.includes(num);
              const isNext = num === pr.expect;
              return `<button type="button" class="mg-sheet${collected ? ' got' : ''}" data-sheet="${num}" ${collected ? 'disabled' : ''}>
                <span class="mg-num">${num}</span>
                <b>${esc(stepLabels[num - 1])}</b>
                <small>${collected ? '✓' : isNext ? esc(t('Jetzt klicken', 'Click next', '点击')) : esc(t('Reihenfolge', 'In order', '按序'))}</small>
              </button>`;
            }).join('')}
          </div>
          <div class="mg-acts">
            ${modal.phase === 'done'
              ? `<button type="button" class="pl mg-go" data-act="take-close"><i class="bg"></i><span>${esc(t('Stapel nehmen', 'Take stack', '拿走文件'))}</span><span class="kbd">Enter</span></button>
                 <button type="button" class="pl mg-retry" data-act="retry"><i class="bg"></i><span>${esc(t('Neuen Druck starten', 'Print another', '再印一份'))}</span></button>`
              : `<button type="button" class="pl mg-retry" data-act="hit"><i class="bg"></i><span>${esc(t(`Seite ${pr.expect} nehmen`, `Grab sheet ${pr.expect}`, `收取第 ${pr.expect} 份`))}</span><span class="kbd">${esc(t('Leertaste', 'Space', '空格'))}</span></button>`}
          </div>
        </div>`;
    }

    const msgCls = modal.msgKind ? ` ${modal.msgKind}` : '';
    nMod.innerHTML = `
      <i class="bg"></i>
      <header class="mg-hd">
        <div class="mg-title">
          <span class="mg-ico">${meta.icon}</span>
          <div>
            <h3>${esc(meta.title)}</h3>
            <p>${esc(meta.sub)}</p>
          </div>
        </div>
        <div class="mg-hd-r">
          <span class="mg-zero">${esc(t('Lokal · 0 Tokens', 'Local · 0 Tokens', '本地 · 0 消耗'))}</span>
          <button type="button" class="mg-close" data-act="close" aria-label="${esc(t('Schließen', 'Close', '关闭'))}"><span class="kbd">Esc</span></button>
        </div>
      </header>
      <div class="mg-tabs">${tabs}</div>
      ${gameHtml}
      ${modal.msg ? `<div class="mg-msg${msgCls}">${esc(modal.msg)}</div>` : ''}
    `;

    animTarget = modal.station === 'pantry'
      ? nMod.querySelector('.mg-needle')
      : modal.station === 'vend'
        ? nMod.querySelector('.mg-claw')
        : null;

    if (hadFocus) {
      const target = (focusPick && nMod.querySelector(`[data-pick="${focusPick}"]`))
        || (focusSheet && nMod.querySelector(`[data-sheet="${focusSheet}"]`))
        || (focusAct && nMod.querySelector(`[data-act="${focusAct}"]`))
        || nMod;
      target.focus?.({ preventScroll: true });
    }
  }

  function stepAnimation(ts) {
    if (!modal || modal.phase !== 'play' || modal.station === 'printer') {
      rafId = 0;
      return;
    }
    if (!lastFrame) lastFrame = ts;
    const dt = Math.min(0.05, (ts - lastFrame) / 1000);
    lastFrame = ts;
    const speed = modal.station === 'pantry' ? 1.15 : 1.05;
    modal.pos += modal.dir * speed * dt;
    if (modal.pos >= 1) { modal.pos = 1; modal.dir = -1; }
    else if (modal.pos <= 0) { modal.pos = 0; modal.dir = 1; }

    if (animTarget) animTarget.style.left = `${(modal.pos * 100).toFixed(1)}%`;
    rafId = requestAnimationFrame(stepAnimation);
  }

  function startAnimation() {
    if (rafId) cancelAnimationFrame(rafId);
    lastFrame = 0;
    if (modal && modal.phase === 'play' && modal.station !== 'printer') {
      rafId = requestAnimationFrame(stepAnimation);
    }
  }

  function open(station = 'pantry', preferredItemId = null) {
    if (!STATION_ITEMS[station]) station = 'pantry';
    const wasClosed = !modal;
    if (wasClosed) {
      prevFocus = typeof document !== 'undefined' ? document.activeElement : null;
    }
    const items = STATION_ITEMS[station];
    const wishMatch = state.wish?.station === station ? state.wish.itemId : null;
    const itemId = items.includes(preferredItemId) ? preferredItemId : (wishMatch || items[0]);
    modal = {
      station,
      itemId,
      phase: 'play',
      pos: 0.12,
      dir: 1,
      msg: '',
      msgKind: '',
      printer: createPrinterSequence(),
    };
    bus.emit('sound', 'click');
    renderModal();
    renderHud();
    startAnimation();
    if (wasClosed) nMod.focus?.({ preventScroll: true });
    bus.emit('minigame:open', true);
  }

  function close() {
    if (!modal) return;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    modal = null;
    renderModal();
    renderHud();
    bus.emit('minigame:open', false);
    const restore = prevFocus;
    prevFocus = null;
    if (restore?.isConnected && typeof restore.focus === 'function') {
      restore.focus({ preventScroll: true });
    }
  }

  function awardItem(quality = 'good', text = '') {
    const it = ERRAND_ITEMS[modal.itemId];
    state.held = { id: it.id, quality };
    modal.phase = 'done';
    modal.msg = text;
    modal.msgKind = 'ok';
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    bus.emit('sound', modal.station === 'vend' ? 'drop' : 'done');
    renderModal();
    renderHud();
    emitWishUpdate();
  }

  function triggerHit() {
    if (!modal || modal.phase !== 'play') return;
    if (modal.station === 'pantry') {
      const res = evaluateBrewPosition(modal.pos);
      if (res.ok) {
        const msg = res.tier === 'perfect'
          ? t('Perfekte Temperatur! ★ Ab in die Hand.', 'Perfect temperature! ★ Ready to deliver.', '温度刚刚好！★ 可以送过去了。')
          : t('Gut gebrüht! Jetzt zu deinem Agenten bringen.', 'Nicely brewed! Bring it to your agent.', '做好啦！快拿给主智能体吧。');
        awardItem(res.tier, msg);
      } else {
        modal.msg = t('Knapp daneben — einfach nochmal stoppen!', 'Just missed — try stopping inside the green zone!', '差一点点，再试一次！');
        modal.msgKind = 'warn';
        bus.emit('sound', 'fail');
        renderModal();
      }
      return;
    }

    if (modal.station === 'vend') {
      const targetIdx = STATION_ITEMS.vend.indexOf(modal.itemId);
      const res = evaluateVendingSlot(modal.pos, targetIdx, STATION_ITEMS.vend.length);
      if (res.ok) {
        const msg = res.tier === 'perfect'
          ? t('Volltreffer! ★ Klack — unten entnommen.', 'Bullseye! ★ Clunk — picked up from tray.', '正中货道！★ 叮当一声掉出来了。')
          : t('Ausgeworfen! Jetzt mit [B] übergeben.', 'Dispensed! Deliver with [B].', '顺利掉出！按 [B] 送过去吧。');
        awardItem(res.tier, msg);
      } else {
        modal.msg = t('Der Greifer war über einem anderen Fach — nochmal!', 'Claw missed that slot — try again!', '抓错货道啦，再来一次！');
        modal.msgKind = 'warn';
        bus.emit('sound', 'fail');
        renderModal();
      }
      return;
    }

    if (modal.station === 'printer') {
      pickPrinterSheet(modal.printer.expect);
    }
  }

  function pickPrinterSheet(num) {
    if (!modal || modal.station !== 'printer' || modal.phase !== 'play') return;
    const pr = modal.printer;
    if (num === pr.expect) {
      pr.done.push(num);
      pr.expect = num + 1;
      bus.emit('sound', 'paper');
      if (pr.done.length >= 3) {
        awardItem('perfect', t('Komplett sortiert & geheftet! ★ Ab damit zum Schreibtisch.', 'Sorted and stapled! ★ Ready to deliver.', '整理装订完毕！★ 可以拿去桌前啦。'));
      } else {
        modal.msg = t(`Seite ${num} eingesammelt — weiter mit Seite ${pr.expect}.`, `Sheet ${num} grabbed — next is ${pr.expect}.`, `已收第 ${num} 页，请接着点第 ${pr.expect} 页。`);
        modal.msgKind = '';
        renderModal();
      }
    } else {
      pr.done = [];
      pr.expect = 1;
      modal.msg = t('Falsche Reihenfolge! Druckstapel neu sortieren (1 → 2 → 3).', 'Wrong order! Sort again starting from 1.', '顺序乱啦！请从第 1 页重新整理。');
      modal.msgKind = 'warn';
      bus.emit('sound', 'fail');
      renderModal();
    }
  }

  function deliver() {
    const res = applyErrandDelivery(state, { now: W.t || 0 });
    if (!res.ok) return false;
    state = res.state;
    saveStats(state);

    // Freundliche lokale Animation — greift nie in aktive Arbeit/Prompts ein
    const h = W.mods.hero;
    const dir = W.mods.director?.S;
    if (h) {
      h.nod?.();
      const canAct = !h.busy && (!dir || (dir.model === 'idle' && !dir.ask && !dir.permit && !dir.plan));
      if (canAct) h.act?.(res.item.act || 'praise');
    }

    bus.emit('sound', 'accept');
    const who = agentName();
    const label = itemLabel(res.item.id, lang);
    const title = res.matchedWish
      ? t(`${res.item.icon} Wunsch erfüllt!`, `${res.item.icon} Wish fulfilled!`, `${res.item.icon} 心愿达成！`)
      : t(`${res.item.icon} ${label} übergeben`, `${res.item.icon} Delivered ${label}`, `${res.item.icon} 已送出 ${label}`);
    const body = res.matchedWish
      ? t(`${who} freut sich riesig über ${label}! (+${res.gain}% Laune · 0 Tokens)`, `${who} loves the ${label}! (+${res.gain}% mood · 0 tokens)`, `${who} 收到 ${label} 很开心！（心情 +${res.gain}% · 0 消耗）`)
      : t(`${who} bedankt sich freundlich! (+${res.gain}% Laune · 0 Tokens)`, `${who} says thanks! (+${res.gain}% mood · 0 tokens)`, `${who} 向你点点头道谢！（心情 +${res.gain}% · 0 消耗）`);
    toast({ title, text: body, safe: true, sec: 4.5 });

    if (res.matchedWish) {
      nextWishAt = (W.t || 0) + 45 + Math.random() * 25;
    }
    hudKey = '';
    renderHud();
    emitWishUpdate();
    return true;
  }

  function spawnWish(force = false) {
    if (state.wish && !force) return state.wish;
    const pool = Object.keys(ERRAND_ITEMS);
    const prevId = state.wish?.itemId;
    const candidates = pool.filter(id => id !== prevId && id !== state.held?.id);
    const itemId = candidates[Math.floor(Math.random() * candidates.length)] || pool[0];
    const it = ERRAND_ITEMS[itemId];
    state.wish = { itemId, station: it.station, since: W.t || 0 };
    hudKey = '';
    renderHud();
    emitWishUpdate();
    bus.emit('sound', 'toast');
    toast({
      title: `${it.icon} ${agentName()} (${t('Lokal · 0 Tokens', 'Local · 0 Tokens', '本地 · 0 消耗')})`,
      text: wishPromptText(itemId),
      safe: true,
      sec: 6,
    });
    return state.wish;
  }

  nHud.addEventListener('click', e => {
    if (W.mods.ui?.busy) return;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'open') open(b.dataset.s);
    else if (act === 'wish-open' && state.wish) open(state.wish.station, state.wish.itemId);
    else if (act === 'wish-drop') {
      state.wish = null;
      nextWishAt = (W.t || 0) + 45;
      hudKey = '';
      renderHud();
      emitWishUpdate();
    } else if (act === 'deliver') deliver();
  });

  nMod.addEventListener('click', e => {
    if (e.target === nMod) return close();
    const pick = e.target.closest('[data-pick]');
    if (pick && modal) {
      modal.itemId = pick.dataset.pick;
      modal.phase = 'play';
      modal.pos = 0.12;
      modal.dir = 1;
      modal.msg = '';
      modal.printer = createPrinterSequence();
      bus.emit('sound', 'click');
      renderModal();
      startAnimation();
      return;
    }
    const sh = e.target.closest('[data-sheet]');
    if (sh) {
      pickPrinterSheet(Number(sh.dataset.sheet));
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b || !modal) return;
    const act = b.dataset.act;
    if (act === 'close' || act === 'take-close') close();
    else if (act === 'hit') triggerHit();
    else if (act === 'retry') open(modal.station, modal.itemId);
  });

  function onKey(e) {
    if (!modal) return false;
    const c = e.code;
    if (c === 'Escape') { e.preventDefault(); if (!e.repeat) close(); return true; }
    const digit = /^(?:Digit|Numpad)([1-3])$/.exec(c)?.[1];
    if (digit && !e.repeat) {
      e.preventDefault();
      if (modal.station === 'printer' && modal.phase === 'play' && modal.printer.tiles.includes(+digit)) {
        // Auf Zifferntaste 1..3 im Drucker-Spiel direkte Seitenwahl oder Item-Auswahl? Direkt Seite 1..3 sammeln fühlt sich intuitiv an!
        pickPrinterSheet(+digit);
      } else {
        const items = STATION_ITEMS[modal.station];
        const nextId = items[+digit - 1];
        if (nextId) open(modal.station, nextId);
      }
      return true;
    }
    if (c === 'Space' || c === 'Enter' || c === 'NumpadEnter') {
      const activeBtn = document.activeElement?.closest?.('button');
      if (activeBtn && nMod.contains(activeBtn)) {
        if (!e.repeat) {
          e.preventDefault();
          activeBtn.click();
        }
        return true;
      }
    }
    if ((c === 'Space' || c === 'Enter' || c === 'NumpadEnter' || c === 'KeyE') && !e.repeat) {
      e.preventDefault();
      if (modal.phase === 'done') close();
      else triggerHit();
      return true;
    }
    return true; // Modal geöffnet: sonstige Bewegungstasten abfangen
  }

  function update({ t = 0, busy = false } = {}) {
    renderHud();
    if (!busy && !modal && !state.wish && !W.tape && !W.q?.has?.('shot') && t >= nextWishAt) {
      nextWishAt = t + 65;
      spawnWish(false);
    }
  }

  renderHud();
  emitWishUpdate();

  return {
    open,
    close,
    deliver,
    spawnWish,
    onKey,
    update,
    get isOpen() { return !!modal; },
    get held() { return state.held; },
    get wish() { return state.wish; },
    get stats() { return { mood: state.mood, delivered: state.delivered }; },
  };
}
