// 鼠标：走动时收起来，动一动就是转头；带按钮的界面一开就放出来，关掉就自己收回去。
// 收不住的地方（浏览器不给、窗口太小、触屏）照旧按住左键拖着看。
import { W, bus } from 'cw/core.js';

export async function init() {
  const el = W.renderer.domElement, root = document.documentElement, want = new Set(), now = () => performance.now() / 1000, nap = ms => new Promise(r => setTimeout(r, ms));
  let play = false, real = false, mine = false, asking = false, ever = false, none = false, tries = 0, again = 0, raw = true, moved = false, since = 0, freeAt = -9, escAt = -9, alt = false, spike = false, gain = 1; try { gain = +localStorage.getItem('cw-turn') || 1; } catch {}      // play：你在走动；real：浏览器真的收住了；mine：是我们自己放开的
  // 鼠标的样子：一只指着的橙色小手，画在 ui.css 里。看惯大鼠标的人可以换回系统的
  const SKINS = ['hand', 'plain']; let skin = SKINS[0]; const wear = v => { skin = SKINS.includes(v) ? v : SKINS[0]; root.dataset.mouse = skin; }; try { wear(localStorage.getItem('cw-mouse')); } catch { wear(); }
  // 按下去的那一下。光标图自己不会动，只能一张换一张。小手只有食指弯一点：长短、粗细都不变，最多二十度，别的地方一点不动，松开就弹直。放大镜没有手指，整个缩一下。选字的竖线、系统的鼠标不动。
  // 小手每张写着 [食指的轮廓, 食指的高光]，拿去换掉静止那张里的 STILL。放大镜的写着 { 缩到几倍, 转几度 }
  const STILL = ['V2.4C-2.5-.8 2.5-.8 2.5 2.4V10.9', 'M-.8 2.9V9.7'], HALF = ['V8.6A3.5 3.5 0 0 0-2.55 7.99L-3.43 3.02A2.5 2.5 0 0 1 1.49 2.15L2.37 7.12A8.5 8.5 0 0 1 2.5 8.6V10.9', 'M-.75 9.2V8.6A5.25 5.25 0 0 0-.83 7.69L-1.49 3.96'], BENT = ['V8.6A3.5 3.5 0 0 0-2.71 7.4L-4.08 3.64A2.5 2.5 0 0 1 .62 1.93L1.99 5.69A8.5 8.5 0 0 1 2.5 8.6V10.9', 'M-.6 9.2V8.6A5.4 5.4 0 0 0-.93 6.75L-1.95 3.93'], SPRING = ['V1.9C-2.5-1.3 2.5-1.3 2.5 1.9V10.9', 'M-.8 2.4V9.7'];      // 弯十度、弯二十度、弹直时多伸一丁点
  const HAND = { down: [HALF, BENT], up: [HALF, SPRING] }, LENS = { down: [{ s: 0.92, a: 0 }, { s: 0.84, a: 0 }], up: [{ s: 0.96, a: -3 }, { s: 1, a: -4 }] }, TAP = { a: HAND, h: HAND, i: LENS, o: LENS }, NAME = { a: 'arrow', h: 'hand', i: 'in', o: 'out' };
  const seen = new Map(), look = k => { if (!seen.has(k)) { const m = getComputedStyle(root).getPropertyValue(`--cur-${k}`).match(/<svg[^>]*>(.*)<\/svg>"\)\s*(\d+) (\d+)/s); if (m) seen.set(k, { g: m[1], x: +m[2], y: +m[3] }); } return seen.get(k); };
  const frame = (kind, f) => {
    const key = kind + JSON.stringify(f), a = look(NAME[kind]); if (seen.has(key) || !a) return seen.get(key) ?? '';
    const g = f.s ? `<g transform='translate(${a.x} ${a.y})rotate(${f.a})scale(${f.s})translate(${-a.x} ${-a.y})'>${a.g}</g>` : a.g.replaceAll(STILL[0], f[0]).replace(STILL[1], f[1]);
    const v = `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'>${g}</svg>") ${a.x} ${a.y},pointer`; seen.set(key, v); return v;
  };
  // 只给指着的那一个东西换光标，不动整页的样式。按着的时候每一帧看一眼指着谁：有的按钮一点就重画自己，换上来的那个也得接着
  let held = false, tap = 0, rise = 0, eye = 0, spot = null, at = null, shown = null, downAt = 0; const kindOf = n => (skin === 'plain' ? '' : getComputedStyle(n).cursor.match(/<svg id='(\w)'/)?.[1] ?? '');
  const off = () => { const n = spot?.box; spot = null; if (!n?.hasAttribute('data-tap')) return; n.removeAttribute('data-tap'); n.style.removeProperty('--tap'); if (!n.getAttribute('style')) n.removeAttribute('style'); };
  const put = f => {
    shown = f; const n = f && !on() && at && document.elementFromPoint(at.x, at.y); if (!n) return off(); if (spot?.n !== n) { off(); const kind = kindOf(n); let box = n; if (kind !== 'a') while (box.parentElement && kindOf(box.parentElement) === kind) box = box.parentElement; spot = { n, box, kind }; }      // 指着按钮里的小零件，就贴在整个按钮上，零件换了也不闪
    const v = TAP[spot.kind] && frame(spot.kind, TAP[spot.kind][f[0]][f[1]]); if (v) { spot.box.style.setProperty('--tap', v); spot.box.setAttribute('data-tap', ''); }
  };
  const watch = () => { if (!shown) { eye = 0; return; } if (at && document.elementFromPoint(at.x, at.y) !== (spot?.n ?? null)) put(shown); eye = requestAnimationFrame(watch); };
  const roll = (way, i = 0) => { clearTimeout(tap); if (i < 2) { put([way, i]); tap = setTimeout(roll, 40, way, i + 1); } else if (way === 'up') { shown = null; off(); } };
  const lift = () => { if (!held) return; held = false; rise = setTimeout(roll, Math.max(0, 110 - (performance.now() - downAt)), 'up', W.reduce ? 2 : 0); };      // 点得再快，也让人看见摁下去那一下
  addEventListener('pointerdown', e => { if (e.button || e.pointerType !== 'mouse') return; clearTimeout(rise); off(); held = true; downAt = performance.now(); at = { x: e.clientX, y: e.clientY }; W.reduce ? put(['down', 1]) : roll('down'); eye ||= requestAnimationFrame(watch); }, true);
  addEventListener('pointermove', e => { if (!(e.buttons & 1)) lift(); if (!shown) return; at = { x: e.clientX, y: e.clientY }; if (e.target !== spot?.n) put(shown); }, true);
  for (const n of ['pointerup', 'pointercancel']) addEventListener(n, lift, true); addEventListener('blur', lift);      // 播放条、小窗里松开，这边收不到松开的信儿：上面看见左键没按着，也算松开
  addEventListener('click', () => { lift(); setTimeout(() => { if (shown) put(shown); }); }, true);      // 等按钮重画完，赶在下一帧之前接上
  const able = () => !!el.requestPointerLock && !none && innerWidth >= 620 && innerHeight >= 420, can = () => able() && !W.tape && document.hasFocus(), open = () => want.size > 0 || alt, on = () => play && !open();
  const paint = () => { const v = on(); if (root.classList.contains('nomouse') === v) return; root.classList.toggle('nomouse', v); bus.emit('mouse', v); };
  // 真的收住它。刚按过 Esc 的一秒多里浏览器不许再收，那会儿先藏着，到点了自己补上。
  // Esc 还按着的时候也不收：收了，一抬手浏览器又给放掉，还当成你想停下
  async function grab() {
    if (real || asking || !on() || !document.hasFocus()) return; const w = Math.max(freeAt + 1.5, escAt + 1.2) - now();
    if (w > 0) { clearTimeout(again); again = setTimeout(() => { if (navigator.userActivation?.isActive !== false) grab(); }, w * 1000 + 30); return; }      // 你刚点过、按过键它才许收；这会儿硬试会失败，还会误当成这台机器收不住
    asking = true; let bad = null;
    try { await Promise.race([el.requestPointerLock(raw ? { unadjustedMovement: true } : undefined), nap(1500)]); for (let i = 0; i < 12 && document.pointerLockElement !== el; i++) await nap(25); if (document.pointerLockElement !== el && on()) bad = { name: 'Quiet' }; } catch (e) { bad = e; }
    asking = false; if (!bad) { ever = true; tries = 0; return; } if (!on() || !document.hasFocus()) return;
    if (raw && (!ever || bad.name === 'NotSupportedError')) { raw = false; return grab(); }
    if (!ever || ++tries > 4) { none = true; play = false; paint(); bus.emit('mouse:none'); }
  }
  const drop = () => { if (real) { mine = true; document.exitPointerLock(); } }, sync = () => { paint(); on() ? grab() : drop(); }, pause = () => { if (play) { play = false; sync(); } };
  document.addEventListener('pointerlockchange', () => {
    const had = real; real = document.pointerLockElement === el; if (real) { since = now(); moved = false; if (!on()) drop(); return; }
    if (!had) return; if (mine) { mine = false; return; } freeAt = now();
    setTimeout(() => { if (!document.hasFocus() || document.hidden) return; const e = new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }); e.byLock = true; document.body.dispatchEvent(e); }, 60);      // 窗口还在前面就没了：是你按的 Esc。浏览器不把这一下告诉网页，这里替它补上
  });
  document.addEventListener('mousemove', e => {
    if (!on()) return; const x = e.movementX, y = e.movementY; if (!x && !y) return; moved = true;
    if (Math.abs(x) > 260 || Math.abs(y) > 260) { if (!spike) { spike = true; return; } } else spike = false;             // 偶尔冒出来的一下大跳不算
    W.mods.player?.turn?.(x * gain, y * gain);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !e.byLock) escAt = now(); if (e.key === 'Alt') { if (play) { e.preventDefault(); if (!alt) { alt = true; sync(); } } return; } if (!e.byLock && e.key !== 'Escape') grab(); }, true);      // 按住 Alt 把鼠标放出来一会儿
  addEventListener('keyup', e => { if (e.key === 'Escape') setTimeout(() => { escAt = -9; grab(); }, 60); if (e.key === 'Alt' && alt) { e.preventDefault(); alt = false; sync(); } }, true);
  addEventListener('pointerdown', () => grab(), true);
  addEventListener('blur', () => setTimeout(() => { if (document.hasFocus()) return; alt = false; pause(); }));               // 切去别的窗口：停在原地，鼠标还给你；点进预览的小窗口里不算
  addEventListener('resize', () => { if (play && !able()) pause(); });
  return {
    need(n, v) { if (want.has(n) === !!v) return; v ? want.add(n) : want.delete(n); sync(); },                                 // 哪个界面要用鼠标
    go() { if (play) return true; if (!can()) return false; play = true; bus.emit('play'); sync(); return true; }, pause, can, able,
    get on() { return on(); }, get play() { return play; }, get real() { return real; }, get gain() { return gain; }, set gain(v) { gain = v; try { localStorage.setItem('cw-turn', v); } catch {} },
    get skin() { return skin; }, set skin(v) { wear(v); try { localStorage.setItem('cw-mouse', skin); } catch {} },
    update() { if (real && raw && !moved && now() - since > 6) { raw = false; since = now(); el.requestPointerLock()?.catch?.(() => {}); } },      // 触摸板、远程桌面有时不报"原始移动"：走了几秒一下都没动过，就换成普通的
  };
}