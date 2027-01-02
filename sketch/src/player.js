// 玩家的眼睛和脚。两种状态：board 站在门口看全景（固定机位）、walk 走进屋里。
// 走路要像人在走：起伏跟着真实的脚步，只加在画出来的那一眼上；看字、说话、站住时收干净，设置里能调能关。
// 防晕的规矩：远距离换机位用一下淡切，不飞行；走动时谁也不许替玩家转头，只有你自己找她说话时才转过去看着她。
import { THREE, W, bus, v3, clamp, damp, smooth, tween, ease, angDelta } from 'cw/core.js';
import { gap } from 'cw/nav.js';
import { CREW } from 'cw/crew.js';
import { zh } from 'cw/lang.js';

const EYE = 1.6, BODY = 0.27, SOFT = 0.1, WALK = 1.8, RUN = 3.0, GAZE = 16;      // GAZE：走路时眼睛盯住正前方几米。盯得近，屋里四到八米的东西正好被抵消掉，看着又像平移
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || document.activeElement?.isContentEditable;
const MOVE = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };

export async function init() {
  const cam = W.camera, L = W.layout, el = W.renderer.domElement;
  const keys = new Set(), mouse = { x: 0, y: 0, drag: null, zoom: false, over: false };
  const me = { x: L.start.x, z: L.start.z, y: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0 };      // vx、vz：朝自己的右边、后边走多快，边走边转头才不打滑；vy：上下台阶
  let mode = 'board', locked = false, peekYaw = 0, peekPitch = 0, turnAt = -9, focusPose = null, zoom = 0, fovNow = 50, met = null, stood = null;      // met：正对着她说话时的视线；stood：回首页前站在哪、朝哪
  const cur = { p: v3(), yaw: 0, pitch: 0, fov: 50 };             // 现在的镜头
  let peeking = null, blend = null;                                               // blend：正在平移 {from, k}

  // 机位 → 位置加角度。窗口比 16:9 窄时锁左右视角，免得两边的设施被切掉
  const fit = fov => {
    const a = innerWidth / innerHeight, ref = 16 / 9; if (a >= ref) return fov;
    return clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * ref / a)), fov, 74);
  };
  const pose = c => {
    const p = v3(...c.pos), d = v3(...c.look).sub(p);
    return { p, yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)), fov: c.fov ?? 50 };
  };
  // 侧面和窗边两个机位，布局没写就自己找：侧面选她左右两边离墙远的那边；窗边站在落地窗前看塔
  if (L.cams && !L.cams.side) { const b = L.boss, spots = [100, -100, 80, -80, 120, -120].map(a => b.at(a, b.r + 1.7)), s = spots.find(p => L.inside(p.x, p.z, 0.3)) ?? spots[0]; L.cams.side = { pos: [s.x, 1.5, s.z], look: [b.x, 1.15, b.z], fov: 46 }; }
  if (L.cams && !L.cams.window && L.anchors?.window) { const w = L.anchors.window, a = L.tower?.az ?? 0; L.cams.window = { pos: [w.x, 1.6 + L.floorY(w.x, w.z), w.z], look: [w.x + Math.sin(a) * 12, 2.4, w.z - Math.cos(a) * 12], fov: 58 }; }
  if (L.cams) { const b = L.boss, p = b.at(b.talk, b.r + 1.15), q = b.at(b.talk, b.r - 0.35); L.cams.goods ??= { pos: [p.x, 1.6 + L.floorY(p.x, p.z), p.z], look: [q.x, 1.02, q.z], fov: 50 }; }      // 站在她对面，低头看台上那一排输出内容
  const camOf = n => (typeof n === 'string' ? L.cams[n] : n) ?? L.cams.board;
  const BASE = L.cams.board.fov ?? 52, small = () => innerWidth < 620 || innerHeight < 420;
  // 窗口又窄又高时，首页的左右视角会变小：镜头朝她转一点，她总留在画面里。够宽的窗口一点都不转，构图照布局写的来
  const lean = c => {
    const a = innerWidth / innerHeight, half = Math.tan(THREE.MathUtils.degToRad(fit(c.fov) / 2)) * a, whole = Math.tan(THREE.MathUtils.degToRad(c.fov / 2)) * 16 / 9, k = clamp((half / whole - 0.68) / 0.3); if (k >= 1) return;
    const s = L.boss.seat(L.boss.work), off = angDelta(c.yaw, Math.atan2(c.p.x - s.x, c.p.z - s.z)), at = Math.tan(Math.abs(off)) / whole; c.yaw += off - Math.sign(off) * Math.atan(Math.min(at, 0.42 + 0.58 * k) * half);
  };
  // 小窗里左右只看得见一小条，她坐着椅子一滑就出画：镜头跟着她慢慢转一点，脸总在中间那一半里
  let tilt = null;
  const chase = dt => {
    const t = mode === 'board' && small() ? top() : null; if (!t) { tilt = null; return; }
    const c = pose(camOf('small')), lim = Math.atan(half(fit(c.fov)) * innerWidth / innerHeight * 0.42), off = angDelta(c.yaw, Math.atan2(c.p.x - t.x, c.p.z - t.z)), want = off - clamp(off, -lim, lim); tilt = tilt === null || W.reduce ? want : damp(tilt, want, 2.5, dt);
  };
  let hang = null; const _pick = v3();                                       // hang：换一件、翻清单时，镜头慢慢跟过去，不一下跳过去
  const settleTray = dt => { if (!focusPose?.tray) { hang = null; return; } const t = beside(focusPose), k = 1 - Math.exp(-7 * dt); hang = !hang || W.reduce || blend ? { yaw: t.yaw, pitch: t.pitch, fov: t.fov } : { yaw: hang.yaw + angDelta(hang.yaw, t.yaw) * k, pitch: hang.pitch + (t.pitch - hang.pitch) * k, fov: hang.fov + (t.fov - hang.fov) * k }; };
  const wantPose = still => {                                                     // still：不算你这会儿歪头瞄的那一点
    const k = still ? 0 : 1; if (focusPose) return focusPose.tray ? { ...beside(focusPose), ...hang } : { ...focusPose, yaw: focusPose.yaw + k * peekYaw, pitch: clamp(focusPose.pitch + k * peekPitch, -1.2, 1.1) };
    if (mode === 'walk') { const a = met ?? me, j = met ? k : 0; return { p: v3(me.x, me.y + EYE, me.z), yaw: a.yaw + j * peekYaw, pitch: a.pitch + j * peekPitch, fov: a.fov ?? BASE }; }
    const c = pose(camOf(small() ? 'small' : 'board'));
    if (mode === 'board') { if (small()) c.yaw += tilt ?? 0; else lean(c); }
    c.yaw += peekYaw; c.pitch = clamp(c.pitch + peekPitch, -0.9, 0.7); return c;
  };

  // 看台上的输出内容：卡片在底下，镜头往下压一点，东西的脚都露在卡片上面，头跟着看的那件微微偏；翻出清单时它占着右边，镜头再转开、不够就放宽，台上那一排和她的脸都露在左边
  const beside = q => {
    const card = document.querySelector('#ui .tray:not(.off)'), n = document.querySelector('#ui .goods:not(.off)'), G = W.mods.boss?.goods, edge = (n?.offsetLeft ?? 0) - 0.02 * innerWidth, lo = 0.02 * innerWidth; if (!G) return q;
    if (card) {
      const fov = fit(q.fov), b = frame([-1, 0, 1].map(k => { const p = L.boss.at(G.a + k * G.half, G.r + 0.17); return { x: p.x, y: G.y, z: p.z }; }), { ...q, fov }), f = innerHeight / 2 / half(fov), at = y => Math.atan((y - innerHeight / 2) / f), t = card.offsetTop - 0.04 * innerHeight, p = W.mods.room?.picked?.(_pick);
      return { ...q, pitch: q.pitch - (b ? Math.max(0, at(b.y1) - at(t)) : 0), yaw: q.yaw + (p ? 0.22 * angDelta(q.yaw, Math.atan2(q.p.x - p.x, q.p.z - p.z)) : 0) };
    }
    if (edge < innerWidth * 0.3) return q;
    const pts = [-1, 1].flatMap(k => [0, 0.3].map(y => { const p = L.boss.at(G.a + k * G.half, G.r + 0.1); return { x: p.x, y: G.y + y, z: p.z }; })), h = top(); if (h) pts.push({ x: h.x, y: h.y - 0.1, z: h.z });
    let raw = q.fov, yaw = q.yaw; for (let i = 0; i < 8; i++) { const fov = fit(raw), b = frame(pts, { ...q, yaw, fov }), f = innerHeight / 2 / half(fov), at = x => Math.atan((x - innerWidth / 2) / f); if (!b) return q; yaw -= (at(b.x0) + at(b.x1) - at(lo) - at(edge)) / 2; if (b.x1 - b.x0 > edge - lo && raw < 62) raw *= 1.05; }
    return { ...q, yaw, fov: raw };
  };

  // 换机位：1.6 米以内平移，再远就淡一下直接切
  const travel = (dur = 0.6, turn = 0.9) => {
    const to = wantPose(), far = cur.p.distanceTo(to.p) > 1.6 || Math.abs(angDelta(cur.yaw, to.yaw)) > turn;
    blend?.cancel?.();
    if (W.reduce || dur <= 0) { blend = null; snap(); return Promise.resolve(); }
    if (far) {
      const dim = W.grade.uDim;
      blend = tween(0.13, k => { dim.value = k * 1.9; });
      const out = blend; return out.then(ok => { if (ok === false) { dim.value = 0; return; } blend = null; snap(); return tween(0.2, k => { dim.value = (1 - k) * 1.9; }); });
    }
    const from = { p: cur.p.clone(), yaw: cur.yaw, pitch: cur.pitch, fov: cur.fov };
    blend = tween(dur, k => {
      const t = wantPose(); cur.p.lerpVectors(from.p, t.p, k); cur.yaw = from.yaw + angDelta(from.yaw, t.yaw) * k;
      cur.pitch = from.pitch + (t.pitch - from.pitch) * k; cur.fov = from.fov + (t.fov - from.fov) * k;
    }, ease.io);
    const mine = blend; return mine.then(() => { if (blend === mine) blend = null; });
  };
  const snap = () => { const t = wantPose(); cur.p.copy(t.p); cur.yaw = t.yaw; cur.pitch = t.pitch; cur.fov = t.fov; };

  const set = (m, dur) => {
    trip = null; if (m !== 'walk') W.mods.mouse?.pause?.(); if (m === mode && !focusPose) return; const was = mode; mode = m; focusPose = met = null; peeking = null; peekYaw = peekPitch = 0;
    if (was === 'walk' && m !== 'walk') stood = { x: me.x, z: me.z, yaw: me.yaw, pitch: me.pitch };
    if (m === 'walk' && was !== 'walk') { Object.assign(me, stood ?? { x: cur.p.x, z: cur.p.z, yaw: cur.yaw, pitch: clamp(cur.pitch, -0.5, 0.4) }, { vx: 0, vz: 0, vy: 0 }); settle(); me.y = L.floorY(me.x, me.z); }      // 头一次从首页镜头的位置起步，以后接着上次站的地方走
    travel(dur ?? 0.5); bus.emit('mode', m);
  };
  const focus = (target, { dur = 0.6 } = {}) => { if (trip === 'cam' && target !== 'talk') trip = null; peeking = met = null; peekYaw = peekPitch = 0; const q = pose(camOf(target)); focusPose = { ...(target === 'talk' ? aside(q) : q), tray: target === 'goods' }; return travel(dur); };
  // 说话的窗口占着右边：镜头转开一点，让她的脸落在剩下那一块的中间；剩得窄，就放宽一点，整个头都装得下
  const aside = q => {
    const f = W.mods.ui?.room?.() ?? null, t = f === null ? null : top(); if (!t) return q; const dx = q.p.x - t.x, dz = q.p.z - t.z, need = 0.24 * innerHeight / (Math.hypot(dx, dz) * f * 2 * innerWidth); let fov = q.fov; while (half(fit(fov)) < need && fov < 60) fov++;
    return { ...q, fov, side: true, yaw: Math.atan2(dx, dz) + Math.atan((f * 2 - 1) * half(fit(fov)) * innerWidth / innerHeight) };
  };
  const look = (c, desk = -1) => { focus(c, { dur: 0.5 }); peeking = { desk }; };      // 自己凑近看的（工位、窗外）：迈步、按 E 或 Esc 就退回来
  const unfocus = (dur = 0.5, only) => { if (only && !focusPose?.tray) return Promise.resolve(); peeking = null; if (!focusPose) return Promise.resolve(); focusPose = null; peekYaw = peekPitch = 0; goHome(); return travel(dur); };      // only：只有还停在台前看输出内容时才退
  // 鼠标收着时，动它就是转头。凑近看东西、她对着你说话时只能稍微瞄开一点，过一会儿自己转回来
  const turn = (dx, dy) => {
    const k = 0.0018 * fovNow / 55; turnAt = W.t; if (mode === 'walk' && !met && !focusPose) { if (locked) return; me.yaw -= dx * k; me.pitch = clamp(me.pitch - dy * k, -1.2, 1.1); return; }
    const w = met ? 0.32 : peeking ? (peeking.desk < 0 ? 1.2 : 0.3) : 0; peekYaw = clamp(peekYaw - dx * k, -w, w); peekPitch = clamp(peekPitch - dy * k, -w * 0.7, w * 0.7);
  };

  // 推出家具、留在屋里。椅子是软的：能擦着边挤过去，不会有谁拉开椅子就把过道堵死
  const deep = () => { let d = 0; for (const s of W.solids) { const g = gap(s, me.x, me.z), r = s.pass ? SOFT : BODY; if (g < r) d = Math.max(d, r - g); } return d; };
  const free = { x: me.x, z: me.z };
  const push = () => {
    const e = 0.004; for (let n = 0; n < 10; n++) {
      let hit = false; for (const s of W.solids) { const r = s.pass ? SOFT : BODY, d = gap(s, me.x, me.z); if (!(d < r - 1e-4)) continue; const gx = gap(s, me.x + e, me.z) - gap(s, me.x - e, me.z), gz = gap(s, me.x, me.z + e) - gap(s, me.x, me.z - e), l = Math.hypot(gx, gz) || 1; hit = true; me.x += gx / l * (r - d); me.z += gz / l * (r - d); }
      L.keep(me, BODY); if (!hit) return true;
    } return deep() < 0.004;
  };
  const settle = () => {                                            // 夹在两样东西中间推不出来：回到上一个站得住的地方，不抖也不穿
    if (push()) { free.x = me.x; free.z = me.z; return; }
    const bad = deep(); if (Math.hypot(free.x - me.x, free.z - me.z) < 0.6) { const x = me.x, z = me.z; me.x = free.x; me.z = free.z; if (deep() > bad) { me.x = x; me.z = z; } }
  };

  // ---- 她在画面里的哪儿 ----
  const rad = THREE.MathUtils.degToRad, half = fov => Math.tan(rad(fov / 2)), now = () => ({ p: cur.p, yaw: cur.yaw, pitch: cur.pitch, fov: fovNow });
  // 一组点在镜头 q 里的外框（像素）。镜头背后的点按贴着镜头算，不会翻到另一边去；全在背后就没有
  const frame = (pts, q) => {
    const sy = Math.sin(q.yaw), cy = Math.cos(q.yaw), sp = Math.sin(q.pitch), cp = Math.cos(q.pitch), k = innerHeight / 2 / half(q.fov), b = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }; let seen = false;
    for (const p of pts) {
      const x = p.x - q.p.x, y = p.y - q.p.y, z = p.z - q.p.z, f = -x * sy - z * cy, w = f * cp + y * sp, u = innerWidth / 2 + (x * cy - z * sy) / Math.max(w, 0.06) * k, v = innerHeight / 2 - (y * cp - f * sp) / Math.max(w, 0.06) * k; seen ||= w > 0.06;
      b.x0 = Math.min(b.x0, u); b.x1 = Math.max(b.x1, u); b.y0 = Math.min(b.y0, v); b.y1 = Math.max(b.y1, v);
    }
    return seen && b.x1 > 0 && b.x0 < innerWidth && b.y1 > 0 && b.y0 < innerHeight ? b : null;
  };
  const _h = v3(), top = () => W.mods.hero?.headTop?.(_h) ?? null;
  // 她的头和上身。q 不写就按镜头要停的地方算：镜头还在转的时候，界面也能一次摆对
  const her = (q = { ...wantPose(true), aim: true }) => {
    const t = top(); if (!t) return null; if (q.aim) q.fov = fit(q.fov); const rx = Math.cos(q.yaw), rz = -Math.sin(q.yaw), slab = (w, a, b) => frame([-w, w].flatMap(s => [a, b].map(h => ({ x: t.x + rx * s, y: t.y + h, z: t.z + rz * s }))), q);
    const body = slab(0.25, 0.04, -0.6); return body && { ...body, head: slab(0.14, 0.04, -0.27) ?? body };
  };

  // ---- 你自己找她说话：人不动，镜头缓缓转到她脸上，说完、迈步或 Esc 再退回原来的视线 ----
  // 脸落在画面 40% 高的地方：下面留给对话框；要答题时她再让到左边一点，右边留给选项
  const aimHer = () => {
    const t = top(); if (!t) return null; const dx = t.x - me.x, dz = t.z - me.z, d = Math.max(0.3, Math.hypot(dx, dz)), fov = clamp(THREE.MathUtils.radToDeg(2 * Math.atan(0.72 / d)), 36, BASE), k = half(fit(fov));
    const fx = W.mods.ui?.room?.() ?? (!W.mods.director?.S?.ask ? 0.47 : innerWidth < 720 ? 0.24 : innerWidth < 1200 ? 0.33 : 0.45);
    return { yaw: Math.atan2(-dx, -dz) + Math.atan((fx * 2 - 1) * k * innerWidth / innerHeight), pitch: Math.atan2(t.y - 0.15 - me.y - EYE, d) - Math.atan(0.2 * k), fov };
  };
  const shutIn = () => !!L.rooms?.some(r => me.x > r.x0 && me.x < r.x1 && me.z > r.z0 && me.z < r.z1);
  const meet = () => {
    if (mode !== 'walk' || focusPose || met || !top() || shutIn()) return;      // 在会议室里隔着墙，转过去也看不见她
    for (let n = 0; n < 6; n++) { const dx = me.x - _h.x, dz = me.z - _h.z, d = Math.hypot(dx, dz), x = me.x, z = me.z; if (d > 1.05 || d < 0.01) break; me.x += dx / d * 0.08; me.z += dz / d * 0.08; settle(); if (Math.hypot(me.x - _h.x, me.z - _h.z) < d) { me.x = x; me.z = z; break; } }      // 贴着脸了：退半步，背后有东西就不退
    met = aimHer(); peekYaw = peekPitch = 0; return travel(0.6, 1.3);
  };
  // 按 R：不用自己走，眼前暗一下就到她跟前；说完送你回原来的地方。本来就在她跟前的，只是转过去看着她
  let trip = null; const goHome = () => { const t = trip; trip = null; if (t && t !== 'cam') { Object.assign(me, t, { vx: 0, vz: 0, vy: 0 }); settle(); me.y = L.floorY(me.x, me.z); } };
  // 离得远、隔着墙、站在她背后（她转不过来）：带你到她正面
  const come = () => {
    if (trip && focusPose?.tray) { focusPose = null; return meet(); }      // 按 R 过来、正看着输出内容，她又问你：人已经在这儿，转过去看她就行
    if (trip === 'cam' && focusPose) return focus('talk');                 // 正看着窗口，她又问你：人没动，把她转回中间
    if (met || trip || !top()) return; peeking = null; if (mode !== 'walk') { if (small()) return unfocus(); trip = 'cam'; return focus('talk'); }
    focusPose = null; if (Math.hypot(me.x - _h.x, me.z - _h.z) > 3.4 || shutIn() || Math.abs(angDelta(L.boss.ry, Math.atan2(me.x - L.boss.x, me.z - L.boss.z))) > 2.3) { trip = { x: me.x, z: me.z, yaw: me.yaw, pitch: me.pitch }; const b = L.boss, p = b.at(b.talk, b.r + 0.8); Object.assign(me, { x: p.x, z: p.z, vx: 0, vz: 0, vy: 0, y: L.floorY(p.x, p.z) }); settle(); }
    return meet();
  };
  // stay：你自己迈步走开的，就从这儿接着走，不送回去
  const part = (stay = false) => { if (stay && trip) { const cam1 = trip === 'cam'; trip = null; if (cam1) { stood = null; return set('walk'); } } if (!met) return trip === 'cam' ? unfocus() : undefined; if (met.mine || W.mods.mouse?.play) { const a = (!met.mine && aimHer()) || met; me.yaw = a.yaw + peekYaw; me.pitch = clamp(a.pitch + peekPitch, -1.2, 1.1); } met = null; peekYaw = peekPitch = 0; goHome(); return travel(0.5, 1.3); };      // 用鼠标转头的，说完就停在你看的地方，不替你扭回去；窗口收了、右边空出来，她就回到正中，再按 E 找的还是她。mine：按住拖着看过，也一样
  // 她说着话会转椅子、往前滑：挪开得多了才慢慢跟上，不跟着她的呼吸晃
  let eyed = false;                                                          // 她在忙也抬头看着你说，手上的活不停；每帧说一次，免得她换动作时又扭回去看屏
  const follow = dt => {
    if (met) { W.mods.hero?.look?.('player'); eyed = true; } else if (eyed) { W.mods.hero?.look?.(null); eyed = false; }
    if (focusPose?.side) { const a = aside(focusPose), dy = angDelta(focusPose.yaw, a.yaw); if (a !== focusPose) { if (Math.abs(dy) > 0.03) focusPose.chase = true; else if (Math.abs(dy) < 0.004) focusPose.chase = false; if (focusPose.chase) focusPose.yaw += W.reduce ? dy : dy * (1 - Math.exp(-4 * dt)); } }
    if (!met || met.mine || W.reduce) return; const a = aimHer(), dy = angDelta(met.yaw, a.yaw), dp = a.pitch - met.pitch, off = Math.hypot(dy, dp); if (off > 0.04) met.chase = true; else if (off < 0.006) met.chase = false; if (!met.chase) return;
    met.yaw += dy * (1 - Math.exp(-3 * dt)); met.pitch = damp(met.pitch, a.pitch, 3, dt); met.fov = damp(met.fov, a.fov, 3, dt);
  };

  // ---- 输入 ----
  const press = (code, key) => { for (const t of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(t, { code, key, bubbles: true, cancelable: true })); };
  addEventListener('keydown', e => {
    if (typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (MOVE[e.code]) {
      if (locked) return; if (e.code.startsWith('Arrow')) e.preventDefault();
      keys.add(e.code); if (peeking) unfocus(0.35); else if (met || trip) part(true); else if (focusPose && !locked && mode === 'walk') unfocus(0.35); else if (mode !== 'walk' && (!focusPose || !locked)) set('walk'); if (mode === 'walk' && !e.repeat) W.mods.mouse?.go?.();      // 迈开步子就把鼠标收起来
    }
    if (e.code.startsWith('Shift')) keys.add('run');
    if (e.repeat) return;
    if (e.code === 'KeyE' && !locked && W.near) { e.preventDefault(); bus.emit('sound', 'choose'); W.near.act?.(W.near); }
    if (e.code === 'Escape' && !locked) { if (focusPose) unfocus(); else if (met) part(); else W.mods.ui?.menu?.(); }      // 凑近看着什么就先退回来；没有别的可退，就打开菜单。回门口也在菜单里
  });
  addEventListener('keyup', e => { keys.delete(e.code); if (e.code.startsWith('Shift')) keys.delete('run'); });
  const letGo = () => { mouse.on = mouse.zoom = false; mouse.drag = null; };
  addEventListener('blur', () => { keys.clear(); letGo(); });
  addEventListener('contextmenu', e => { if (e.target === el || mouse.menu) { e.preventDefault(); mouse.menu = false; } });      // 在画面上按下的右键，移到牌子上松开也不弹菜单；在牌子上点右键照常能复制
  el.addEventListener('pointerdown', e => {
    const M = W.mods.mouse, left = e.button === 0; if (left && locked) return bus.emit('ui:back', e);      // 有界面开着，点了它外面
    if (M && e.pointerType === 'mouse') {
      if (M.on) { if (e.button === 2) mouse.zoom = mouse.menu = true; else if (left && M.real) press('KeyE', 'e'); return; }      // 鼠标收着：左键就是 E，右键凑近看
      if (left && M.play) return bus.emit('ui:back', e);                                 // 总览、草图控制开着：收起来接着走
      if (left && (mode === 'walk' || !focusPose) && M.go?.()) { if (mode !== 'walk') set('walk'); else if (focusPose && !locked && !peeking) unfocus(0.35); return; }      // 点一下画面就走进去
    }
    mouse.on = true; el.setPointerCapture(e.pointerId);                            // 抓住鼠标：移到界面牌子上再松手，这里也收得到
    if (e.button === 2) mouse.zoom = mouse.menu = true; else if (e.button === 0) mouse.drag = { x: e.clientX, y: e.clientY, moved: 0 };
  });
  el.addEventListener('pointermove', e => {
    if (W.mods.mouse?.on) { if (e.pointerType === 'mouse') mouse.zoom = !!(e.buttons & 2); return; }
    if (mouse.on && e.pointerType === 'mouse') {                                   // 左右键一起按时，浏览器只报移动，不报后一个键的按下和松开，所以每次照着 buttons 对一遍
      mouse.zoom = !!(e.buttons & 2); if (mouse.zoom) mouse.menu = true; if (!(e.buttons & 1)) mouse.drag = null; else mouse.drag ??= { x: e.clientX, y: e.clientY, moved: 99 };
    }
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.over = true; const d = mouse.drag; if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y; d.x = e.clientX; d.y = e.clientY; d.moved += Math.abs(dx) + Math.abs(dy);
    const k = 0.0032 * (cur.fov / 55);
    if (mode === 'walk') { const a = met ?? me; if (met) met.mine = true; a.yaw += dx * k; a.pitch = clamp(a.pitch + dy * k, -1.1, 0.9); }
    else { peekYaw = clamp(peekYaw + dx * k, -0.87, 0.87); peekPitch = clamp(peekPitch + dy * k, -0.4, 0.35); }
  });
  // 松手那一刻现查一遍指着谁，点得快也不落空。走动时在够得着的几样里挑鼠标指着的那样，点墙不算
  const up = e => {
    const d = mouse.drag; letGo(); if (!d || d.moved >= 6 || locked) return; if (W.tape) return W.tape.tap();      // 最后一个键松开时才会来这里。看重演时，点一下画面就是暂停
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.over = true; findNear(); let h = W.near;
    if (mode === 'walk') { if (peeking) return; h = least(W.hot, o => (reach(o) === null ? null : aim(o, Math.max((o.px ?? 74) * innerHeight / 1080, 0.34 * innerHeight / Math.max(0.4, o.pos.distanceTo(cam.position)))))); }
    h?.act?.(h);
  };
  addEventListener('pointerup', e => { if (e.button === 2) mouse.zoom = false; }, true);      // 按着右键时开了界面：在界面上松开也算松开
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', letGo); el.addEventListener('lostpointercapture', letGo); el.addEventListener('pointerleave', () => { mouse.over = false; });

  // 能互动的东西：走动时看距离、看画面正中对着谁；首页上点一下就是走进去，收不住鼠标时才看它指着谁。分数越小越优先，null 是够不着
  const reach = h => {                                              // off：它离画面正中多远，拿画面高度当 1；正对着就是 0
    const dist = Math.hypot(h.pos.x - cam.position.x, h.pos.z - cam.position.z); if (h.off?.() || dist > (h.id === 'hero' ? Math.max(h.r, 2.1) : h.r ?? 1.6)) return null;
    if ((cam.position.x - h.pos.x) * Math.sin(cur.yaw) + (cam.position.z - h.pos.z) * Math.cos(cur.yaw) < 0) return null;      // 在你背后的不提示
    const q = now(), b = h.id === 'hero' ? her(q) : frame(h.box ?? [h.pos], q), x = innerWidth / 2, y = innerHeight / 2, off = b ? Math.hypot(x - clamp(x, b.x0, b.x1), y - clamp(y, b.y0, b.y1)) / innerHeight : 9; return off > 0.6 && dist > 0.7 ? null : dist / 3 + off * 3 + (h.bias ?? 0);
  };
  const hit = b => !!b && mouse.x >= b.x0 && mouse.x <= b.x1 && mouse.y >= b.y0 && mouse.y <= b.y1;
  const aim = (h, px) => {                                          // 指着她的头和上身就是找她，后面是什么都不管；大件指着外框就算；小东西看离中心多少像素
    const q = now(); if (h.id === 'hero' && hit(her(q))) return -1; const c = frame([h.pos], q), l = c ? Math.hypot(c.x0 - mouse.x, c.y0 - mouse.y) : 1e9; return h.box && hit(frame(h.box, q)) ? Math.min(l, 30) : l > px ? null : l;
  };
  const least = (list, score) => { let best = null, low = 1e9; for (const h of list) { const s = score(h); if (s !== null && s < low) { low = s; best = h; } } return best; };
  const findNear = () => {
    const best = peeking || (mode === 'walk' && focusPose && !focusPose.tray && !locked) ? BACK : locked ? null : mode === 'walk' ? least(W.hot, reach) : !mouse.over || mouse.drag || W.mods.mouse?.can?.() ? null : least(W.hot, h => (h.off?.() ? null : aim(h, (h.px ?? 74) * innerHeight / 1080)));
    if (best !== W.near) { W.near = best; bus.emit('near', best); el.style.cursor = best && mode !== 'walk' ? 'var(--cur-hand)' : ''; }
  };
  // ---- 走动时才有的两种提示：十五个工位、落地窗 ----
  const BACK = { id: 'back', name: '', verb: zh`退回来`, pos: v3(), act: () => unfocus() }, walking = () => mode !== 'walk' || !!focusPose; let priv = false; bus.on('privacy', v => { priv = !!v; });
  for (const t of L.desks) {
    const s = Math.sin(t.ry), c = Math.cos(t.ry), at = (x, y, z) => [t.x + c * x + s * z, t.y + y, t.z - s * x + c * z], side = t.side ?? 1;
    const sits = () => W.mods.clawd?.list?.().find(o => o.seat === t.i && o.down);
    W.hot.push({
      id: `desk${t.i}`, verb: zh.of('desk')`看看`, pos: v3(...at(0, L.desk.h, -0.1)), r: 1.3, bias: 0.25, off: walking,
      get name() { const o = sits(), who = o && (priv ? zh.of('desk')`「小助手」` : zh.of('desk')`「${o.name}」`), own = CREW[t.who]?.name; return !o ? (own ? zh`「${own}」的桌子` : zh`「工位」的桌子`) : o.state === 'run' ? zh`${who}在忙什么` : o.state === 'wait' ? zh`${who}在等什么` : zh`${who}做得怎么样`; },
      act: () => look(sits() ? { pos: at(-0.24 * side, 1.92, -0.88), look: at(0.05 * side, 0.76, 0.1), fov: 48 } : { pos: at(-0.5 * side, 1.52, -0.98), look: at(0.1 * side, 0.82, 0.12), fov: 46 }, t.i),      // 空桌从椅子斜后方探头看；有人坐着就抬高一点，越过它的头顶看
    });
  }
  const pane = { id: 'pane', name: zh`窗外`, verb: zh.of('window')`看看`, pos: v3(), r: 1.15, bias: 0.6, w: null, off: () => walking() || !pane.w, act: () => { const p = pane.pos, w = pane.w, a = L.tower?.az ?? 0, tx = Math.sin(a), tz = -Math.cos(a), see = -(tx * w.nx + tz * w.nz) > 0.35, th0 = see ? Math.atan2(tx * w.ux + tz * w.uz, -(tx * w.nx + tz * w.nz)) : 0, th = clamp(th0, -0.7, 0.7), end = th === th0 ? 0 : Math.min(2, w.len / 2) * Math.sign(th0), dx = -w.nx * Math.cos(th) + w.ux * Math.sin(th), dz = -w.nz * Math.cos(th) + w.uz * Math.sin(th),      // 塔太偏：只斜到四十度，再离窗头远一点，不然看见的是墙
    n = Math.max(1, Math.round(w.len / (w.pitch ?? 1.5))), pw = w.len / n, k = clamp((p.x - w.a[0]) * w.ux + (p.z - w.a[1]) * w.uz, Math.max(0, -end), w.len - Math.max(0, end)), lean = 0.4 * (dx * w.ux + dz * w.uz) / -(dx * w.nx + dz * w.nz), mid = (clamp(Math.floor((k + lean) / pw), 0, n - 1) + 0.5) * pw, room = Math.max(0, pw / 2 - 0.45), to = clamp(clamp(k + lean, mid - room, mid + room) - lean, 0.3, Math.max(0.3, w.len - 0.3)), x = w.a[0] + w.ux * to, z = w.a[1] + w.uz * to;      // 左右挪一点，让视线从一格玻璃的中间穿出去，不正对着窗框
    look({ pos: [x + w.nx * 0.42, me.y + 1.55, z + w.nz * 0.42], look: [x + dx * 12, me.y + 2.1, z + dz * 12], fov: 58 }); } };      // 朝着塔的窗就看塔，别的窗看正前方
  if (L.glass?.length) W.hot.push(pane);
  const nearPane = () => { let best = 1.6; pane.w = null; for (const w of L.glass) { const k = clamp((me.x - w.a[0]) * w.ux + (me.z - w.a[1]) * w.uz, 0.3, Math.max(0.3, w.len - 0.3)), x = w.a[0] + w.ux * k, z = w.a[1] + w.uz * k, d = Math.hypot(me.x - x, me.z - z); if (d < best) { best = d; pane.w = w; pane.pos.set(x, 1.5, z); } } };

  // 隔着会议室的实墙（木格栅、石材）：看不见的人，名字不透过来，气泡写上还有几米。玻璃墙不算
  const walled = q => { const c = cam.position; return !!L.rooms?.some(r => [['n', r.z0, 0], ['s', r.z1, 0], ['w', r.x0, 1], ['e', r.x1, 1]].some(([k, at, v]) => { const a = v ? c.x : c.z, b = v ? q.x : q.z; if (!r[k] || r[k] === 'glass' || (a - at) * (b - at) >= 0) return false; const t = (at - a) / (b - a), o = v ? c.z + (q.z - c.z) * t : c.x + (q.x - c.x) * t; return v ? o > r.z0 && o < r.z1 : o > r.x0 && o < r.x1; })); };

  const _e = new THREE.Euler(0, 0, 0, 'YXZ');
  // 走路的手感。gait：r、b 是真正走出去的速度（朝右、朝后），s 是走到第几步（整数时脚落地，站着停在半步），from 是这一趟从哪儿起步，owe 是还欠一声并脚，k 是起伏放出来几成
  const gait = { r: 0, b: 0, s: 0.5, from: 0.5, owe: false, since: 9, k: 0, lag: 1 / 60 }, sway = W.sway = { on: false, p: v3(), q: new THREE.Quaternion() };
  const BOBS = [0, 0.5, 1]; let bob = W.reduce ? 0 : 1; try { const v = localStorage.getItem('cw-bob'); if (v && BOBS.includes(+v)) bob = +v; } catch {}      // 起伏：0 关、0.5 轻、1 正常。存过 0 也算选过；没选过、Windows 又关了动画效果的，先不晃
  const land = pace => { gait.since = 0; if (mode === 'walk') bus.emit('me:step', { x: me.x, z: me.z, left: !!(Math.floor(gait.s) & 1), run: pace > 2.4, gain: clamp(0.5 + 0.28 * pace, 0.5, 1.35) }); };
  const feel = (dt, mx, mz, own) => {                               // mx、mz：这一帧真挪了多少；own：自己最多能走多少，被椅子推开、被退回去的不算步子
    const s = Math.sin(me.yaw), c = Math.cos(me.yaw), far = Math.hypot(mx, mz), k = (far > own ? own / far : 1) / Math.max(dt, 1e-3);
    gait.r = damp(gait.r, (mx * c - mz * s) * k, 14, dt); gait.b = damp(gait.b, (mx * s + mz * c) * k, 14, dt); gait.since += dt; gait.lag = damp(gait.lag, dt, 2, dt);
    const pace = Math.hypot(gait.r, gait.b); if (pace > 0.3 && gait.owe && gait.s === gait.from) gait.s = --gait.from;      // 还没并上脚就又走了：下一脚还是那只
    const n = Math.floor(gait.s); if (pace > 0.3) { gait.s += pace * dt / (0.35 + 0.25 * pace); gait.owe = gait.s - gait.from > 0.25; if (Math.floor(gait.s) > n) land(pace); }
    else { if (gait.s !== gait.from) gait.s = gait.from = n + 1.5; if (gait.owe && gait.since > 0.32) { gait.owe = false; land(pace); } }      // 站住了：回到半步（这时起伏正好是 0，看不出跳），过一会儿后脚轻轻并上来
    gait.k = damp(gait.k, mode !== 'walk' || focusPose || met || locked || blend ? 0 : 1, 10, dt);
    const a = bob * gait.k * (1 - 0.7 * zoom) * (1 - smooth(0.045, 0.08, gait.lag)) * smooth(0.3, 1.1, pace); sway.on = a > 1e-3; if (!sway.on) return;
    const u = gait.s - 0.08, t = 2 * Math.PI * u, lr = Math.sin(Math.PI * u), up = -(0.019 + 0.0035 * pace) * a * (Math.cos(t) + 0.2 * Math.cos(2 * t)), side = 0.006 * a * lr;      // 走路上下 5 厘米、快走 6 厘米，和真人差不多；左右只有 1.2 厘米，两步一个来回，再大就嫌摆得慌。脚先着地，身子晚一点点压到最低
    sway.p.set(side * c, up, -side * s); sway.q.setFromEuler(_e.set(-up / GAZE, side / GAZE, -rad(a * (0.05 * pace * lr + 0.12 * gait.r))));
  };
  function update(dt) {
    const x0 = me.x, z0 = me.z; let own = 0;
    if (mode === 'walk' && !focusPose) {
      let ix = 0, iz = 0; if (!locked) for (const k of keys) { const m = MOVE[k]; if (m) { ix += m[0]; iz += m[1]; } }
      const n = Math.hypot(ix, iz), sp = n ? (keys.has('run') ? RUN : WALK) / n : 0, ex = ix * sp - me.vx, ez = iz * sp - me.vz, off = Math.hypot(ex, ez), rate = n ? 9 : 12;
      const k = off ? Math.min(1, Math.max(1 - Math.exp(-rate * dt), 0.5 * rate * dt / off)) : 0; me.vx += ex * k; me.vz += ez * k;      // 差不到半米每秒时匀速收尾，真的停住，不拖尾巴
      const s = Math.sin(me.yaw), c = Math.cos(me.yaw), wx = me.vx * c + me.vz * s, wz = -me.vx * s + me.vz * c; own = Math.hypot(wx, wz) * dt;
      const n2 = Math.max(1, Math.ceil(own / 0.08)); for (let i = 0; i < n2; i++) { me.x += wx * dt / n2; me.z += wz * dt / n2; settle(); }      // 卡顿时一步拆成几小步，不会跨过玻璃墙
      const y = L.floorY(me.x, me.z), d = me.y - y, q = (me.vy + 14 * d) * dt, e = Math.exp(-14 * dt); me.y = y + (d + q) * e; me.vy = (me.vy - 14 * q) * e;      // 上下台阶：起头是圆的，不冲过头
    } else me.vx = me.vz = me.vy = 0;                                 // 凑近看时清掉，退回来不会自己滑一段
    if (met && (peekYaw || peekPitch) && W.t - turnAt > 0.8) { peekYaw = Math.abs(peekYaw) < 1e-3 ? 0 : damp(peekYaw, 0, 3, dt); peekPitch = Math.abs(peekPitch) < 1e-3 ? 0 : damp(peekPitch, 0, 3, dt); }
    chase(dt); follow(dt); settleTray(dt); if (!blend) snap();
    zoom = damp(zoom, mouse.zoom ? 1 : 0, 12, dt); if (zoom < 0.001) zoom = 0;
    cam.position.copy(cur.p); _e.set(cur.pitch, cur.yaw, 0); cam.quaternion.setFromEuler(_e);
    const fov = fit(cur.fov) * (1 - 0.5 * zoom); if (Math.abs(fov - fovNow) > 0.01) { fovNow = fov; cam.fov = fov; cam.updateProjectionMatrix(); }
    feel(dt, me.x - x0, me.z - z0, own); if (mode === 'walk') nearPane(); findNear();
  }
  bus.on('resize', () => { fovNow = 0; });
  const applyEmbedCam = (camName, dur = 0.25) => {
    if (!camName || camName === 'board') unfocus(dur);
    else if (L.cams?.[camName]) focus(camName, { dur });
  };
  if (W.embed && W.embedCam && W.embedCam !== 'board') applyEmbedCam(W.embedCam, 0);
  bus.on('embed:camera', camName => applyEmbedCam(camName, 0.25));
  snap();

  return {
    get mode() { return mode; }, get small() { return small(); }, get focused() { return !!focusPose; }, get peek() { return peeking?.desk ?? -1; }, get me() { return me; }, get met() { return !!met; }, get bob() { return bob; }, set bob(v) { bob = v; try { localStorage.setItem('cw-bob', v); } catch {} }, get dragging() { return !!mouse.drag; },
    set, focus, unfocus, meet, come, part, turn, walled, her: () => her(), halt: () => keys.clear(), lock: v => { locked = !!v; if (v) keys.clear(); }, update,              // 有界面开着：人站住
  };
}
