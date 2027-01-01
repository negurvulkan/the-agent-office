// 平面图：照布局数据画，像建筑师的手绘图纸。大图、缩略图、小地图都是这一个函数，字和细节随比例尺增减。
// drawPlan(画布, L, { w, h, labels, me, her, route, cam, span, pad }) → { s 每米几像素, at(x,z) → [像素x, 像素y] }
//   labels：true 全标 | 'few' 只标要紧的 | false 不标；me：{x,z,yaw} 你在哪；her：{x,z} 她在哪；span：{w,d} 按这么大的屋子定比例（几张并排时用同一个，大小才能比）
import { PAL, FONT, rng, clamp, W } from 'cw/core.js';
import { CREW } from 'cw/crew.js';
import { PROPS, d as rad } from 'cw/layout-kit.js';
import { gap } from 'cw/nav.js';
import { zh, EN } from 'cw/lang.js';

const INK = PAL.navy, ink = a => `rgba(30,42,90,${a})`, PI = Math.PI;
const FLOOR = { carpet: '#E3EAF2', wood: '#F5E7CF', stone: '#F4F0E8', dark: '#CBD5E3', light: '#EFF3F8', terrazzo: '#EFEAE1' }, WALL = { wall: INK, slat: '#D9B384', stone: '#DAD2C4', panel: '#E2D3BC', dark: '#4C5B78' };
const WOOD = '#F1DAB4', WALNUT = '#C39A78', CREAM = '#FFFDF8', CLOTH = '#C6D3E2', STEEL = '#E8ECF1', GREEN = '#A9D3A6';

// ---- 动线：自己找路，没进去的那几版也要能画 ----
export function solidsOf(L) {
  const b = L.boss, I = L.items, D = L.desk, out = [{ x: b.x, z: b.z, ry: b.ry, r0: b.r - b.deep, r1: b.r, half: rad(b.arc / 2) }], box = (o, w = o.w, d = o.d) => out.push({ x: o.x, z: o.z, ry: o.ry ?? 0, w, d });
  for (const t of L.desks) { box(t, D.w, D.d); out.push({ ...t.seat, r: 0.26 }); }
  if (I.vend) box(I.vend, I.vend.w, I.vend.d ?? 0.5); if (I.board && !I.board.wall) box(I.board, I.board.w, 0.4); if (I.big?.stand === 'stand') box(I.big, I.big.w, 0.35);
  for (const p of L.props) if (!PROPS[p.k]?.wall && !PROPS[p.k]?.flat) box(p, p.w + (p.k === 'round' ? 0.8 : 0), p.d + (p.k === 'round' ? 0.8 : p.k === 'meet' ? 1.2 : 0));
  for (const c of L.columns ?? []) box(c, c.w, c.d ?? c.w); for (const z of L.rooms ?? []) for (const s of sides(z)) for (const [p, e] of s.runs) out.push(s.hor ? { x: (p + e) / 2, z: s.c, ry: 0, w: e - p, d: 0.08 } : { x: s.c, z: (p + e) / 2, ry: 0, w: 0.08, d: e - p });
  return out;
}
// 屋中屋的四边：贴外墙的不写；有门的一边断成两截
const sides = z => ['n', 'e', 's', 'w'].filter(n => z[n]).map(n => { const hor = n === 'n' || n === 's', c = { n: z.z0, s: z.z1, e: z.x1, w: z.x0 }[n], [lo, hi] = hor ? [z.x0, z.x1] : [z.z0, z.z1], d = z.door?.side === n ? z.door : null; return { n, kind: z[n], hor, c, door: d, runs: (d ? [[lo, d.at - d.w / 2], [d.at + d.w / 2, hi]] : [[lo, hi]]).filter(r => r[1] - r[0] > 0.04) }; });

const S = 0.15, routes = new WeakMap();
function routesOf(L) {
  if (routes.has(L)) return routes.get(L);
  const B = L.box, nx = Math.ceil(B.w / S), nz = Math.ceil(B.d / S), list = solidsOf(L), clr = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const x = B.x0 + (i + 0.5) * S, z = B.z0 + (j + 0.5) * S; let c = 1; for (const w of L.walls) c = Math.min(c, (x - w.a[0]) * w.nx + (z - w.a[1]) * w.nz); for (const s of list) if (c > 0) c = Math.min(c, gap(s, x, z)); clr[j * nx + i] = c; }
  const free = p => { let best = -1, bd = 1e9; for (let k = 0; k < clr.length; k++) if (clr[k] >= 0.26) { const e = Math.hypot(B.x0 + (k % nx + 0.5) * S - p.x, B.z0 + (Math.floor(k / nx) + 0.5) * S - p.z); if (e < bd) { bd = e; best = k; } } return bd < 1.2 ? best : -1; };
  const leg = (a, b) => {
    const s = free(a), t = free(b); if (s < 0 || t < 0) return null; const cost = new Float32Array(clr.length).fill(1e9), from = new Int32Array(clr.length).fill(-1); let wave = [s]; cost[s] = 0;      // 越贴着东西走越费劲，画出来的线自然走在过道中间
    while (wave.length) { const next = []; for (const k of wave) { const i = k % nx, j = Math.floor(k / nx); for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) { const m = i + u, n = j + v, q = n * nx + m; if ((!u && !v) || m < 0 || n < 0 || m >= nx || n >= nz || clr[q] < 0.26) continue; const c = cost[k] + Math.hypot(u, v) * (1 + Math.max(0, 0.75 - clr[q]) * 5); if (c < cost[q] - 1e-3) { cost[q] = c; from[q] = k; next.push(q); } } } wave = next; }
    if (cost[t] > 1e8) return null; const p = []; for (let k = t; k >= 0; k = from[k]) p.unshift([B.x0 + (k % nx + 0.5) * S, B.z0 + (Math.floor(k / nx) + 0.5) * S]);
    return p;
  };
  const front = (o, k) => ({ x: o.x + Math.sin(o.ry) * k, z: o.z + Math.cos(o.ry) * k }), I = L.items, A = L.anchors, chain = pts => { const out = []; for (let i = 1; i < pts.length; i++) { const p = leg(pts[i - 1], pts[i]); if (p) out.push(...(out.length ? p.slice(1) : p)); } for (let r = 0; r < 40; r++) for (let i = 1; i < out.length - 1; i++) out[i] = [0, 1].map(n => (out[i - 1][n] + out[i][n] * 2 + out[i + 1][n]) / 4); return out; };      // 把一格一格的锯齿和拐角揉顺
  const r = { you: chain([front(I.door, 0.5), L.boss.at(L.boss.talk, L.boss.r + 0.95), A.window]), crab: chain([front(I.crewDoor, 0.4), L.desks[L.order[7] ?? 0].aisle]) }; routes.set(L, r); return r;
}

// ---- 家具：都画在自己的局部坐标里，1 就是 1 米，正面朝下（+y）----
function furniture(g, p, lw, fine) {
  const { w, h } = p, d = p.d ?? 0.05, box = (x, y, a, b, c, r = 0.03) => { g.beginPath(); g.roundRect(x, y, a, b, Math.min(r, a / 2, b / 2)); if (c) { g.fillStyle = c; g.fill(); } g.stroke(); }, dot = (x, y, r, c) => { g.beginPath(); g.arc(x, y, r, 0, PI * 2); if (c) { g.fillStyle = c; g.fill(); } g.stroke(); };
  const line = (...q) => { g.beginPath(); for (let i = 0; i < q.length; i += 4) { g.moveTo(q[i], q[i + 1]); g.lineTo(q[i + 2], q[i + 3]); } g.stroke(); }, chair = (x, y, a, c = CREAM) => { g.save(); g.translate(x, y); g.rotate(a); box(-0.21, -0.2, 0.42, 0.4, c, 0.1); g.lineWidth *= 1.9; line(-0.18, -0.24, 0.18, -0.24); g.restore(); };
  const leaf = (x, y, r, n = 7) => { g.fillStyle = GREEN; g.beginPath(); for (let i = 0; i <= n * 8; i++) { const a = i / (n * 8) * PI * 2, q = r * (0.8 + 0.2 * Math.cos(a * n)); g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath(); g.fill(); g.stroke(); if (fine) for (let i = 0; i < n; i++) { const a = i / n * PI * 2; line(x, y, x + Math.cos(a) * r * 0.72, y + Math.sin(a) * r * 0.72); } };
  switch (p.k) {
    case 'rug': g.save(); g.globalAlpha = 0.75; box(-w / 2, -d / 2, w, d, '#E9DDC9', 0.05); g.setLineDash([0.08, 0.06]); box(-w / 2 + 0.12, -d / 2 + 0.12, w - 0.24, d - 0.24, null, 0.03); g.restore(); break;
    case 'meet': { const n = Math.max(2, Math.round(w / 0.8)); for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * (w - 0.3) / n; chair(x, -d / 2 - 0.3, 0); chair(x, d / 2 + 0.3, PI); } box(-w / 2, -d / 2, w, d, WALNUT, 0.14); if (fine) line(-w * 0.28, 0, w * 0.28, 0); break; }
    case 'round': if (h > 0.9) for (const [a, q] of [[2, 0.2], [-1, 0.09]]) dot(Math.sin(a) * (w / 2 + q), Math.cos(a) * (w / 2 + q), 0.16, CREAM); else for (const a of [0, 2.1, 4.2]) chair(Math.sin(a) * (w / 2 + 0.24), Math.cos(a) * (w / 2 + 0.24), PI - a); dot(0, 0, w / 2, CREAM); break;
    case 'sofa': case 'armchair': { box(-w / 2, -d / 2, w, d, CLOTH, 0.12); const a = 0.16, n = Math.max(1, Math.round((w - a * 2) / 0.75)), u = (w - a * 2) / n; for (let i = 0; i < n; i++) box(-w / 2 + a + i * u, -d / 2 + 0.22, u, d - 0.26, '#DCE5EF', 0.07); break; }
    case 'coffee': if (Math.abs(w - d) < 0.1) dot(0, 0, w / 2, CREAM); else box(-w / 2, -d / 2, w, d, CREAM, 0.08); break;
    case 'guest': chair(0, 0, 0, CLOTH); break;
    case 'pantry': box(-w / 2, -d / 2, w, d, CREAM); if (fine) { box(w * 0.12, -d * 0.24, w * 0.16, d * 0.5, STEEL, 0.05); dot(w * 0.2, 0, 0.03); box(-w * 0.34, -d * 0.3, 0.3, d * 0.55, STEEL, 0.04); box(w * 0.36, -d / 2, w * 0.14, d, STEEL, 0.02); } break;
    case 'bar': for (const s of [-1, 0, 1]) dot(s * w * 0.32, d / 2 + 0.2, 0.16, CREAM); box(-w / 2, -d / 2, w, d, WOOD); break;
    case 'printer': box(-w / 2, -d / 2, w, d, STEEL); if (fine) { box(-w * 0.42, -d * 0.36, w * 0.4, d * 0.72, CREAM); line(0.06, -d / 2, 0.06, d / 2, w * 0.27, -d / 2, w * 0.27, d / 2); } break;
    case 'lockers': case 'shelf': case 'credenza': { box(-w / 2, -d / 2, w, d, p.k === 'credenza' ? WALNUT : p.k === 'shelf' ? WOOD : CREAM, 0.02); const n = Math.max(2, Math.round(w / 0.45)); if (fine) for (let i = 1; i < n; i++) line(-w / 2 + w * i / n, -d / 2, -w / 2 + w * i / n, d / 2); break; }
    case 'booth': box(-w / 2, -d / 2, w, d, '#D3DBE7', 0.05); box(-w * 0.32, -d * 0.38, w * 0.64, 0.3, CREAM, 0.03); chair(0, d * 0.08, PI); g.save(); g.lineWidth *= 2; g.strokeStyle = PAL.sky; line(-w / 2 + 0.05, d / 2, w / 2 - 0.05, d / 2); g.restore(); break;
    case 'plant': leaf(0, 0, clamp((p.h ?? 1.6) * 0.21, 0.24, 0.4)); break;
    case 'planter': { box(-w / 2, -d / 2, w, d, CREAM); const n = Math.max(3, Math.round(w / 0.32)); for (let i = 0; i < n; i++) leaf(-w / 2 + w * (i + 0.5) / n, 0, Math.min(0.17, d * 0.55), 5); break; }
    case 'bench': box(-w / 2, -d / 2, w, d, WOOD, 0.06); if (fine) line(-w / 2, 0, w / 2, 0); break;
    case 'coat': dot(0, 0, w * 0.34, CREAM); line(-w * 0.34, 0, w * 0.34, 0, 0, -w * 0.34, 0, w * 0.34); break;
    default: box(-w / 2, -d / 2, w, d, { reception: '#EFE8DB', bins: STEEL, water: CREAM, ext: PAL.apricot }[p.k] ?? CREAM);
  }
}

const NAME = { big: zh.of('plan')`大屏`, board: zh.of('plan')`待办板`, vend: zh.of('plan')`贩卖机`, lift: zh.of('plan')`电梯`, sessions: zh.of('plan')`会话牌`, flow: zh.of('plan')`记数牌`, door: zh.of('plan')`大门`, crewDoor: zh.of('plan')`小助手的门` };
const WORD = { sofa: zh.of('plan')`休息角`, lockers: zh.of('plan')`储物柜`, shelf: zh.of('plan')`书架`, bar: zh.of('plan')`吧台`, planter: zh.of('plan')`花箱`, bench: zh.of('plan')`长凳`, coat: zh.of('plan')`衣架`, credenza: zh.of('plan')`边柜`, water: zh.of('plan')`饮水机`, meet: '', guest: '', tv: '' };
const STILL = new Map();                                                    // 画过的底图存着，小地图每帧只补画你自己

export function drawPlan(canvas, L, o = {}) {
  const w = Math.round(o.w ?? canvas.clientWidth ?? 600), h = Math.round(o.h ?? canvas.clientHeight ?? 420), D = o.dpr ?? Math.min(2, globalThis.devicePixelRatio || 1), ready = document.fonts.check(`20px ${FONT.head}`, zh.of('plan')`总管`);
  const key = [L.id, w, h, D, o.labels, o.route, o.cam, o.span?.w, o.span?.d, o.pad, o.bg, ready].join('|'); let e = STILL.get(key);
  if (!e || e.L !== L) { e = still(L, w, h, D, o); e.L = L; STILL.set(key, e); if (STILL.size > 14) STILL.delete(STILL.keys().next().value); }
  if (canvas.width !== e.c.width || canvas.height !== e.c.height) { canvas.width = e.c.width; canvas.height = e.c.height; } const g = canvas.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.drawImage(e.c, 0, 0); g.setTransform(D, 0, 0, D, 0, 0);
  const pin = (x, z, t, c) => { const [px, py] = e.at(x, z); g.beginPath(); g.arc(px, py, clamp(e.s * 0.2, 4.5, 9), 0, 7); g.fillStyle = c; g.fill(); g.lineWidth = 2; g.strokeStyle = INK; g.stroke(); if (t) { g.font = `700 ${clamp(e.s * 0.42, 12, 18)}px ${FONT.body}`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.lineWidth = 4; g.strokeStyle = CREAM; g.lineJoin = 'round'; g.strokeText(t, px + 11, py + 0.5); g.fillStyle = INK; g.fillText(t, px + 11, py + 0.5); } };
  if (o.her) pin(o.her.x, o.her.z, W.agentName?.() || zh.of('pin')`她`, PAL.apricot);
  if (o.me) {
    const [px, py] = e.at(o.me.x, o.me.z), r = clamp(e.s * 0.34, 8, 14); g.save(); g.translate(px, py); g.rotate(-o.me.yaw);               // yaw 0 是朝画面里（上）
    const q = g.createRadialGradient(0, 0, 0, 0, 0, r * 5); q.addColorStop(0, ink(0.34)); q.addColorStop(1, ink(0)); g.fillStyle = q; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, r * 5, -PI / 2 - 0.62, -PI / 2 + 0.62); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(0, -r); g.lineTo(r * 0.72, r * 0.78); g.lineTo(0, r * 0.36); g.lineTo(-r * 0.72, r * 0.78); g.closePath(); g.lineJoin = 'round'; g.lineWidth = 5; g.strokeStyle = CREAM; g.stroke(); g.fillStyle = INK; g.fill(); g.restore();
  }
  return { s: e.s, at: e.at };
}

function still(L, w, h, D, o) {
  const c = document.createElement('canvas'); c.width = Math.round(w * D); c.height = Math.round(h * D); const g = c.getContext('2d'); g.scale(D, D);
  const B = L.box, labels = o.labels ?? true, span = o.span ?? { w: B.w, d: B.d }, r = rng(7), out = 0.55;                                       // out：墙外留的一圈，窗外的天、电梯井画在这里
  let pad = o.pad ?? (labels === true ? 1.15 : 0.35); const s = Math.min(w / (span.w + (pad + out) * 2), h / (span.d + (pad + out) * 2)), ox = w / 2 - B.cx * s, oy = h / 2 - B.cz * s, at = (x, z) => [ox + x * s, oy + z * s];
  const fine = s > 24, mid = s > 13, thin = clamp(s * 0.035, 0.6, 1.5), pathOf = (pts, close = true) => { g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...at(...p))); if (close) g.closePath(); }, room = L.walls.map(q => q.a);
  const inPlace = (q, fn, ry = q.ry ?? 0) => { g.save(); g.translate(...at(q.x, q.z)); g.scale(s, s); g.rotate(-ry); g.lineWidth = thin / s; g.strokeStyle = INK; g.lineJoin = g.lineCap = 'round'; fn(); g.restore(); };
  const drop = (q, a, b) => { if (!mid) return; g.save(); const [x, y] = at(q.x, q.z); g.translate(x + s * 0.05, y + s * 0.07); g.scale(s, s); g.rotate(-(q.ry ?? 0)); g.fillStyle = ink(0.13); g.beginPath(); g.roundRect(-a / 2, -b / 2, a, b, 0.05); g.fill(); g.restore(); };
  // 手画的一笔：中间稍稍弯一点，两头出头一点
  const stroke = (x0, y0, x1, y1, lw, col = INK, over = 0) => { const l = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / l, uy = (y1 - y0) / l, b = (r() - 0.5) * Math.min(2.2, l * 0.008) * (mid ? 1 : 0); g.beginPath(); g.moveTo(x0 - ux * over, y0 - uy * over); g.quadraticCurveTo((x0 + x1) / 2 - uy * b, (y0 + y1) / 2 + ux * b, x1 + ux * over, y1 + uy * over); g.lineWidth = lw; g.strokeStyle = col; g.lineCap = 'round'; g.stroke(); };

  // ---- 纸和一米的格子 ----
  if (o.bg !== null) { g.fillStyle = o.bg ?? '#FFFCF5'; g.fillRect(0, 0, w, h); }
  if (mid) for (const [n, max, q] of [[0, w, ox], [1, h, oy]]) for (let v = ((q % s) + s) % s; v < max; v += s) { g.beginPath(); n ? (g.moveTo(0, v), g.lineTo(w, v)) : (g.moveTo(v, 0), g.lineTo(v, h)); g.lineWidth = 1; g.strokeStyle = ink(0.05); g.stroke(); }

  // ---- 窗外的天，往外淡掉 ----
  for (const q of L.glass) { const [ax, ay] = at(...q.a), [bx, by] = at(...q.b), k = s * (labels === true ? 1.3 : 0.8), G = g.createLinearGradient(ax, ay, ax - q.nx * k, ay - q.nz * k); G.addColorStop(0, 'rgba(108,188,246,.5)'); G.addColorStop(1, 'rgba(108,188,246,0)'); g.fillStyle = G; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.lineTo(bx - q.nx * k, by - q.nz * k); g.lineTo(ax - q.nx * k, ay - q.nz * k); g.fill(); }

  // ---- 地面 ----
  g.save(); pathOf(room); g.fillStyle = FLOOR.carpet; g.fill(); g.clip();
  for (const z of L.floor?.zones ?? []) {
    if (z.pts) pathOf(z.pts); else if (z.r) { g.beginPath(); g.arc(...at(z.x, z.z), z.r * s, 0, 7); } else { g.beginPath(); g.rect(...at(z.x0, z.z0), (z.x1 - z.x0) * s, (z.z1 - z.z0) * s); }
    g.save(); g.clip(); g.fillStyle = FLOOR[z.kind] ?? FLOOR.light; g.fillRect(0, 0, w, h);
    if (mid && z.kind === 'wood') { g.lineWidth = 0.7; g.strokeStyle = 'rgba(158,112,62,.2)'; for (let y = oy + B.z0 * s, n = 0; y < oy + B.z1 * s; y += s * 0.3, n++) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); if (fine) for (let x = ox + (B.x0 + (n * 0.77) % 2) * s; x < ox + B.x1 * s; x += s * 2) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + s * 0.3); g.stroke(); } } }
    if (mid && z.kind === 'terrazzo') { const q = rng(11), u = 0.24; for (let x = B.x0; x < B.x1; x += u) for (let v = B.z0; v < B.z1; v += u) { const [px, py] = at(x + q() * u, v + q() * u); g.beginPath(); g.arc(px, py, clamp(s * (0.018 + q() * 0.022), 0.6, 1.7), 0, 7); g.fillStyle = q() < 0.35 ? 'rgba(92,112,140,.34)' : 'rgba(150,118,82,.4)'; g.fill(); } }      // 水磨石的石子
    if (mid && z.kind === 'stone') { g.lineWidth = 0.7; g.strokeStyle = 'rgba(120,108,92,.2)'; for (let v = B.z0; v < B.z1; v += 0.9) { const y = oy + v * s; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } for (let v = B.x0; v < B.x1; v += 0.9) { const x = ox + v * s; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } }
    g.restore();
  }
  // 台阶：一级比一级亮，边上一道实线一道虚线，看得出是抬高的
  const high = Math.max(0, ...L.levels.map(l => l.y)); for (const l of L.levels) { pathOf(l.pts); g.save(); g.fillStyle = FLOOR.carpet; g.fill(); g.fillStyle = `rgba(255,255,255,${0.2 + 0.6 * l.y / high})`; g.fill(); g.clip(); pathOf(l.pts); g.lineWidth = clamp(s * 0.1, 2, 6); g.strokeStyle = ink(0.13); g.stroke(); g.lineWidth = clamp(s * 0.03, 0.8, 1.6); g.strokeStyle = ink(0.55); g.stroke(); g.restore(); }
  for (const z of L.rooms ?? []) { g.fillStyle = 'rgba(255,255,255,.38)'; g.fillRect(...at(z.x0, z.z0), (z.x1 - z.x0) * s, (z.z1 - z.z0) * s); }

  // ---- 首页镜头看出去的那一片 ----
  const cam = o.cam !== false && L.cams?.board, eye = cam && { x: cam.pos[0], z: cam.pos[2], a: Math.atan2(cam.look[0] - cam.pos[0], cam.look[2] - cam.pos[2]), f: Math.atan(Math.tan(rad((cam.fov ?? 50) / 2)) * 16 / 9) };
  if (eye) { const [x, y] = at(eye.x, eye.z), R = Math.hypot(B.w, B.d) * s * 0.9, m = PI / 2 - eye.a, q = g.createRadialGradient(x, y, 0, x, y, R); q.addColorStop(0, 'rgba(255,205,60,.34)'); q.addColorStop(1, 'rgba(255,217,43,.02)'); g.fillStyle = q; g.beginPath(); g.moveTo(x, y); g.arc(x, y, R, m - eye.f, m + eye.f); g.closePath(); g.fill(); if (mid) { g.setLineDash([s * 0.18, s * 0.14]); g.lineWidth = thin; g.strokeStyle = 'rgba(178,120,0,.55)'; for (const k of [-1, 1]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(m + k * eye.f) * R, y + Math.sin(m + k * eye.f) * R); g.stroke(); } g.setLineDash([]); } }
  g.restore();

  // ---- 家具 ----
  const props = [...L.props].sort((a, b) => (PROPS[b.k]?.flat ? 1 : 0) - (PROPS[a.k]?.flat ? 1 : 0));
  for (const p of props) { const q = PROPS[p.k]; if (q?.wall) { if (fine) inPlace(p, () => { g.fillStyle = p.k === 'tv' ? INK : PAL.apricot; g.beginPath(); g.rect(-p.w / 2, 0, p.w, 0.08); g.fill(); g.stroke(); }); continue; } if (!q?.flat && p.k !== 'plant') drop(p, p.w, p.d); inPlace(p, () => furniture(g, p, thin, fine)); }

  // ---- 十五个工位：桌、屏、椅，椅垫是各人的颜色 ----
  const DK = L.desk; for (const t of L.desks) {
    drop(t, DK.w, DK.d); inPlace(t, () => {
      g.fillStyle = WOOD; g.beginPath(); g.roundRect(-DK.w / 2, -DK.d / 2, DK.w, DK.d, 0.04); g.fill(); g.stroke();
      if (mid) { const x = 0.24 * (t.side ?? 1); g.save(); g.translate(x, DK.d * 0.22); g.rotate(-rad(14) * (t.side ?? 1)); g.fillStyle = INK; g.fillRect(-0.27, -0.03, 0.54, 0.06); g.restore(); g.fillStyle = CREAM; g.beginPath(); g.rect(-0.18, -DK.d * 0.36, 0.36, 0.12); g.fill(); g.lineWidth *= 0.7; g.stroke(); }
    });
    inPlace(t.seat, () => { g.fillStyle = CREW[t.who]?.tint ?? CLOTH; g.beginPath(); g.arc(0, 0, mid ? 0.22 : 0.26, 0, 7); g.fill(); g.stroke(); if (mid) { g.lineWidth *= 2.2; g.beginPath(); g.arc(0, 0, 0.27, PI * 1.22, PI * 1.78); g.stroke(); } });
  }

  // ---- 总管的环台 ----
  const b = L.boss; inPlace(b, () => {
    const hf = rad(b.arc / 2), A = a => PI / 2 - a; g.beginPath(); g.arc(0, 0, b.plat, 0, 7); g.fillStyle = '#E9D3BC'; g.fill(); g.stroke(); if (mid) { g.save(); g.globalAlpha = 0.35; g.beginPath(); g.arc(0, 0, b.plat - 0.09, 0, 7); g.stroke(); g.restore(); }
    const ring = () => { g.beginPath(); g.arc(0, 0, b.r, A(-hf), A(hf), true); g.arc(0, 0, b.r - b.deep, A(hf), A(-hf), false); g.closePath(); }; if (mid) { g.save(); g.translate(0.05, 0.07); g.fillStyle = ink(0.16); ring(); g.fill(); g.restore(); } ring(); g.fillStyle = '#FBF6EC'; g.fill(); g.lineWidth *= 1.35; g.stroke();
    if (mid) { g.beginPath(); g.arc(0, 0, b.r - 0.09, A(-hf + 0.05), A(hf - 0.05), true); g.lineWidth = thin * 1.2 / s; g.strokeStyle = '#C9A873'; g.stroke(); g.strokeStyle = INK; }
    for (const q of b.screens ?? []) { const a = rad(q.a), R = b.r - 0.25; g.save(); g.translate(Math.sin(a) * R, Math.cos(a) * R); g.rotate(-a); g.fillStyle = INK; g.fillRect(-q.w / 2, -0.035, q.w, 0.07); g.restore(); }
  });
  const seat = b.seat(b.work); inPlace(seat, () => { g.fillStyle = '#F7EFE0'; g.beginPath(); g.roundRect(-0.29, -0.27, 0.58, 0.54, 0.16); g.fill(); g.stroke(); g.lineWidth *= 2.6; g.beginPath(); g.moveTo(-0.24, -0.33); g.quadraticCurveTo(0, -0.41, 0.24, -0.33); g.stroke(); g.beginPath(); g.arc(0, 0.02, 0.15, 0, 7); g.fillStyle = PAL.orange; g.fill(); g.lineWidth = thin / s; g.stroke(); });

  // ---- 屋中屋、柱、外墙 ----
  // 门照真的画：大门两扇、往外开，会议室一扇、往里开，门轴在靠墙角那头。局部 +y 是屋里，-x 是 hinge -1
  const door = (x, z, ry, dw, wall, { col = CREAM, out = false, two = false, hinge = -1 } = {}) => inPlace({ x, z, ry }, () => {
    g.fillStyle = col; g.fillRect(-dw / 2, -wall, dw, wall + 0.02); const y = out ? -wall : 0, v = out ? -1 : 1, l = two ? dw / 2 : dw;
    for (const q of two ? [-1, 1] : [hinge]) { const c = q * dw / 2; g.setLineDash([]); g.lineWidth = thin * 1.5 / s; g.beginPath(); g.moveTo(c, y); g.lineTo(c, y + v * l); g.stroke(); g.setLineDash([0.07, 0.06]); g.lineWidth = thin * 0.8 / s; g.beginPath(); g.arc(c, y, l, q > 0 ? PI : 0, v * PI / 2, q > 0 === v > 0); g.stroke(); }
  });
  for (const z of L.rooms ?? []) for (const q of sides(z)) {
    for (const [p, e] of q.runs) { const [x0, y0] = q.hor ? at(p, q.c) : at(q.c, p), [x1, y1] = q.hor ? at(e, q.c) : at(q.c, e), lw = clamp(s * 0.1, 1.6, 6); if (q.kind === 'glass') { stroke(x0, y0, x1, y1, lw, '#A9D6F5'); stroke(x0, y0, x1, y1, thin, INK, 1); } else { stroke(x0, y0, x1, y1, lw + thin * 1.6, INK); stroke(x0, y0, x1, y1, lw, WALL[q.kind] ?? INK); } }
    if (q.door) { const a = q.door.at, [lo, hi] = q.hor ? [z.x0, z.x1] : [z.z0, z.z1]; door(q.hor ? a : q.c, q.hor ? q.c : a, { n: 0, s: PI, w: PI / 2, e: -PI / 2 }[q.n], q.door.w, 0.05, { hinge: (a - lo > hi - a ? 1 : -1) * (q.n === 'n' || q.n === 'e' ? 1 : -1) }); }
  }
  for (const q of L.columns ?? []) { g.fillStyle = INK; g.fillRect(...at(q.x - q.w / 2, q.z - (q.d ?? q.w) / 2), q.w * s, (q.d ?? q.w) * s); }
  const T = 0.2; for (const q of [...L.walls].sort((x, y) => (x.kind === 'glass') - (y.kind === 'glass'))) {
    const n = L.walls.indexOf(q), k = L.walls.length, prev = L.walls[(n + k - 1) % k], next = L.walls[(n + 1) % k], ease = (e, f) => { const c = e.nx * f.nx + e.nz * f.nz; return c > 0.999 ? 0 : T * Math.tan(Math.acos(clamp(c, -1, 1)) / 2); };      // 转角处两面墙往外接到一起
    const quad = [q.a, q.b, [q.b[0] - q.nx * T + q.ux * ease(q, next), q.b[1] - q.nz * T + q.uz * ease(q, next)], [q.a[0] - q.nx * T - q.ux * ease(q, prev), q.a[1] - q.nz * T - q.uz * ease(q, prev)]]; pathOf(quad);
    if (q.kind === 'glass') { g.fillStyle = '#D8EEFC'; g.fill(); const P = quad.map(p => at(...p)); stroke(...P[0], ...P[1], thin * 1.2); stroke(...P[3], ...P[2], thin * 1.2); if (mid) { const m = Math.max(1, Math.round(q.len / (q.pitch ?? 1.5))); for (let i = 0; i <= m; i++) { const x = q.a[0] + q.ux * q.len * i / m, z = q.a[1] + q.uz * q.len * i / m; stroke(...at(x, z), ...at(x - q.nx * T, z - q.nz * T), thin * 2.2); } } else { g.strokeStyle = PAL.sky; g.lineWidth = 1.2; g.stroke(); } }
    else { g.fillStyle = g.strokeStyle = WALL[q.kind] ?? INK; g.fill(); g.lineWidth = 0.8; g.stroke(); if (WALL[q.kind] !== INK && WALL[q.kind]) { g.lineWidth = thin * 1.3; g.strokeStyle = INK; g.lineJoin = 'miter'; g.stroke(); if (fine && q.kind === 'slat') { g.lineWidth = thin * 0.7; for (let i = 0.12; i < q.len; i += 0.16) { const x = q.a[0] + q.ux * i, z = q.a[1] + q.uz * i; g.beginPath(); g.moveTo(...at(x, z)); g.lineTo(...at(x - q.nx * T, z - q.nz * T)); g.stroke(); } } } }
  }

  // ---- 设施 ----
  const I = L.items; if (I.door) door(I.door.x, I.door.z, I.door.ry, I.door.w, T + 0.02, { out: true, two: true }); if (I.crewDoor) door(I.crewDoor.x, I.crewDoor.z, I.crewDoor.ry, I.crewDoor.w * 0.8, T + 0.02, { col: PAL.apricot, out: true });
  if (I.lift) inPlace(I.lift, () => { const q = I.lift.w / 2; g.fillStyle = STEEL; g.beginPath(); g.rect(-q, -T - (labels === true ? 0.75 : 0.45), q * 2, labels === true ? 0.75 : 0.45); g.fill(); g.stroke(); if (mid) { g.lineWidth *= 0.7; g.beginPath(); g.moveTo(-q, -T); g.lineTo(q, -T - 0.75); g.moveTo(q, -T); g.lineTo(-q, -T - 0.75); g.stroke(); } g.fillStyle = STEEL; g.beginPath(); g.rect(-q, -T, q, T); g.rect(0, -T, q, T); g.fill(); g.stroke(); });
  const slab = (q, d, col, y = 0) => q && inPlace(q, () => { g.fillStyle = col; g.beginPath(); g.roundRect(-q.w / 2, y, q.w, d, 0.02); g.fill(); g.stroke(); });
  if (I.big) { if (I.big.stand === 'stand') inPlace(I.big, () => { g.beginPath(); for (const k of [-0.3, 0.3]) { g.moveTo(I.big.w * k, -0.28); g.lineTo(I.big.w * k, 0.28); } g.stroke(); }); slab(I.big, 0.13, '#7FC1F5', -0.05); }
  if (I.board && !I.board.wall) inPlace(I.board, () => { g.beginPath(); for (const k of [-0.42, 0.42]) { g.moveTo(I.board.w * k, -0.2); g.lineTo(I.board.w * k, 0.2); } g.stroke(); }); slab(I.board, 0.09, CREAM, -0.03); slab(I.sessions, 0.08, CREAM);
  if (I.vend) { drop(I.vend, I.vend.w, I.vend.d); slab(I.vend, I.vend.d, '#BFE9DA', -I.vend.d / 2); if (mid) inPlace(I.vend, () => { g.lineWidth *= 2; g.beginPath(); g.moveTo(-I.vend.w * 0.4, I.vend.d * 0.32); g.lineTo(I.vend.w * 0.16, I.vend.d * 0.32); g.stroke(); }); }
  if (I.flow && mid) inPlace(I.flow, () => { g.setLineDash([0.09, 0.07]); g.strokeRect(-I.flow.w / 2, -0.05, I.flow.w, 0.1); });                                      // 虚线：吊在半空的
  if (fine) for (const q of L.ceiling?.rings ?? []) { g.setLineDash([3, 5]); g.beginPath(); g.arc(...at(q.x, q.z), q.r * s, 0, 7); g.lineWidth = thin; g.strokeStyle = 'rgba(178,130,60,.6)'; g.stroke(); g.setLineDash([]); }

  // ---- 动线 ----
  if (o.route !== false && mid) for (const [n, col] of [['crab', '#D8683C'], ['you', INK]]) {
    const p = routesOf(L)[n]; if (p.length < 3) continue; const q = p.map(v => at(...v)), lw = clamp(s * 0.065, 1.4, 3); for (const [c2, l2, dash] of [['rgba(255,253,248,.8)', lw + 2.4, []], [col, lw, [lw * 3.2, lw * 2.4]]]) { g.beginPath(); q.forEach((v, i) => g[i ? 'lineTo' : 'moveTo'](...v)); g.setLineDash(dash); g.lineWidth = l2; g.strokeStyle = c2; g.lineJoin = 'round'; g.lineCap = 'butt'; g.stroke(); } g.setLineDash([]);
    const [ex, ey] = q.at(-1), [fx, fy] = q.at(-Math.min(6, q.length)), a = Math.atan2(ey - fy, ex - fx), k = lw * 3.6; g.beginPath(); g.moveTo(ex + Math.cos(a) * k, ey + Math.sin(a) * k); for (const t of [2.5, -2.5]) g.lineTo(ex + Math.cos(a + t) * k * 0.8, ey + Math.sin(a + t) * k * 0.8); g.closePath(); g.fillStyle = col; g.fill();
  }
  // 首页的镜头
  if (eye && s > 9) { const [x, y] = at(eye.x, eye.z), k = clamp(s * 0.3, 5, 12); g.save(); g.translate(x, y); g.rotate(PI / 2 - eye.a); g.fillStyle = INK; g.strokeStyle = CREAM; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath(); g.roundRect(-k * 1.25, -k * 0.62, k * 1.5, k * 1.24, k * 0.22); g.moveTo(k * 0.25, -k * 0.2); g.lineTo(k * 0.95, -k * 0.62); g.lineTo(k * 0.95, k * 0.62); g.lineTo(k * 0.25, k * 0.2); g.stroke(); g.fill(); g.restore(); }

  if (labels) words(g, L, { w, h, s, at, eye, all: labels === true, stroke, thin });
  return { c, s, at };
}

// 三排怎么排的：挨着的算一排，隔开了就是下一排
const rowsOf = L => { const n = []; L.desks.forEach((t, i, a) => { if (i && Math.hypot(t.x - a[i - 1].x, t.z - a[i - 1].z) < L.desk.w * 1.4) n[n.length - 1]++; else n.push(1); }); return n.every(k => k === n[0]) ? zh.of('plan')`工位 ${n.length} 排 ×${n[0]}` : zh.of('plan')`工位 ${n.join('+')}`; };

// ---- 字：要紧的先占位置，挤的往旁边挪、拉一根细线；实在没地方的小东西就不写 ----
function words(g, L, { w, h, s, at, eye, all, stroke, thin }) {
  const f = clamp(s * 0.4, all ? 12 : 11, 19), B = L.box, taken = [], list = [], I = L.items, b = L.boss, add = (t, x, z, p, o = {}) => t && list.push({ t, x, z, p, ...o });
  const mean = a => [a.reduce((q, t) => q + t.x, 0) / a.length, a.reduce((q, t) => q + t.z, 0) / a.length], ahead = (q, k) => [q.x + Math.sin(q.ry) * k, q.z + Math.cos(q.ry) * k];
  add(zh.of('plan')`总管`, b.x, b.z, 0, { head: 1.25, ring: b.r + 0.1 }); add(s < 14 ? zh.of('plan')`工位` : rowsOf(L), ...mean(L.desks), 0, { head: 1.25, over: s < 14 }); if (eye) add(zh.of('plan')`第一眼`, eye.x, eye.z, 1, { off: 0.55 }); for (const z of L.rooms ?? []) { const big = (z.x1 - z.x0) * (z.z1 - z.z0) > 4; if (big || s > 28) add(z.name, (z.x0 + z.x1) / 2, (z.z0 + z.z1) / 2, big ? 1 : 3, big ? { head: 1.08, over: true } : { small: true }); }
  for (const [k, n] of Object.entries(NAME)) if (I[k] && (s > 28 || !['sessions', 'flow', 'crewDoor'].includes(k))) add(n, ...ahead(I[k], ['door', 'crewDoor'].includes(k) ? 0.5 : k === 'vend' ? 0.75 : 0.35), ['door', 'big'].includes(k) ? 1 : 2, { small: true });
  if (all) { const seen = {}; for (const p of L.props) { const n = p.name ?? WORD[p.k] ?? PROPS[p.k]?.name, was = (seen[n] ??= []); if (!n || (s <= 28 && !PROPS[p.k]?.name && p.k !== 'sofa') || was.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 3)) continue; if (PROPS[p.k]?.wall || (L.rooms ?? []).some(z => p.x > z.x0 && p.x < z.x1 && p.z > z.z0 && p.z < z.z1)) continue; was.push(p); add(n, ...ahead(p, p.d / 2 + 0.3), 3, { small: true }); } }
  L.levels.forEach((l, i, a) => { if (all && l.y * 10 % 2 < 0.01 && l.pts.length > 24 && !a.slice(i + 1).some(m => m.y === l.y)) add(`+${l.y.toFixed(1)}`, l.pts[23][0] + 0.1, l.pts[23][1] - 0.35, 2, { small: true }); });      // 台阶多高，写在弧的右头
  // 桌椅上尽量不压字
  const spots = [...L.desks.map(t => [...at(t.x, t.z), s * 0.55]), ...L.desks.map(t => [...at(t.seat.x, t.seat.z), s * 0.3]), [...at(b.seat(b.work).x, b.seat(b.work).z), s * 0.45], [...at(b.x, b.z), s * 0.3]]; if (eye) spots.push([...at(eye.x, eye.z), s * 0.4]);
  // 也别压在墙线上：外墙、隔墙每隔二十厘米取一点
  const brick = [], wallDots = (x0, z0, x1, z1) => { const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.2); for (let i = 0; i <= n; i++) brick.push(at(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n)); };
  for (const q of L.walls) wallDots(q.a[0] - q.nx * 0.1, q.a[1] - q.nz * 0.1, q.b[0] - q.nx * 0.1, q.b[1] - q.nz * 0.1); for (const z of L.rooms ?? []) for (const q of sides(z)) for (const [p, e] of q.runs) q.hor ? wallDots(p, q.c, e, q.c) : wallDots(q.c, p, q.c, e);
  if (all) taken.push([at(B.cx, 0)[0], Math.min(h - f * 0.7, at(0, B.z1)[1] + s * 1.3), f * 2, f * 0.5]);      // 底下那行尺寸先占住
  list.sort((x, y) => x.p - y.p); g.textBaseline = 'middle'; g.textAlign = 'center'; g.lineJoin = 'round';
  for (const q of list) {
    if (!all && q.p > (s > 17 ? 1 : 0)) continue; const size = f * (q.head ?? (q.small ? 0.92 : 1)); g.font = q.head ? `400 ${size * 1.12}px ${FONT.head}` : `700 ${size * 0.92}px ${FONT.body}`; const tw = g.measureText(q.t).width / 2 + 3, th = size * 0.68, [px, py] = at(q.x, q.z); let best = null;
    for (let k = 0; k < (q.p ? 41 : 91); k++) {                              // 大标题多找几圈，找到桌子外头去
      const ring = Math.ceil(k / 10), a = k * 0.628 + ring * 0.31, R = ring * size * 1.05 + (k ? (q.off ?? 0) * s : 0), x = clamp(px + Math.cos(a) * (R + (k ? tw * 0.55 * Math.abs(Math.cos(a)) : 0)), tw + 3, w - tw - 3), y = clamp(py + Math.sin(a) * R, th + 3, h - th - 3); if (!k && q.off) continue;
      let cost = Math.hypot(x - px, y - py) / size * (q.p ? 1 : 0.45); for (const t of taken) if (Math.abs(x - t[0]) < tw + t[2] && Math.abs(y - t[1]) < th + t[3]) cost += 100; if (!q.over) for (const [sx, sy, r] of spots) if (Math.abs(x - sx) < tw + r * 0.75 && Math.abs(y - sy) < th + r * 0.6) cost += q.p ? 2.2 : 5; if (brick.some(p => Math.abs(x - p[0]) < tw && Math.abs(y - p[1]) < th + s * 0.08)) cost += 3; if (!best || cost < best[0]) best = [cost, x, y];
    }
    const [cost, x, y] = best; if (cost > (q.p < 2 ? 1e3 : 60)) continue; taken.push([x, y, tw, th]);
    if (Math.hypot(x - px, y - py) > size * 1.9 && !q.off && !q.head) { const l = Math.hypot(px - x, py - y), k = Math.min(1, Math.min((tw + 1) / Math.abs(px - x || 1), (th + 1) / Math.abs(py - y || 1))); if (l * (1 - k) > 5) { stroke(x + (px - x) * k, y + (py - y) * k, px, py, thin * 0.9, ink(0.6)); g.beginPath(); g.arc(px, py, 1.8, 0, 7); g.fillStyle = INK; g.fill(); } }
    g.font = q.head ? `400 ${size * 1.12}px ${FONT.head}` : `700 ${size * 0.92}px ${FONT.body}`; g.lineWidth = size * 0.34; g.strokeStyle = 'rgba(255,253,248,.92)'; g.strokeText(q.t, x, y); g.fillStyle = INK; g.fillText(q.t, x, y);
  }
  if (!all) return;
  // 墙外：塔在哪边（从屋子中间朝它的方位画到图纸边上）、落地窗、屋子多大
  const a = L.tower?.az ?? 0, dx = Math.sin(a), dy = -Math.cos(a), [cx, cy] = at(B.cx, B.cz), reach = Math.min(Math.abs((dx > 0 ? w - f * 1.6 - cx : cx - f * 1.6) / (dx || 1e-6)), Math.abs((dy > 0 ? h - f * 1.5 - cy : cy - f * 1.5) / (dy || 1e-6))), tx = cx + dx * reach, ty = cy + dy * reach, u = f * 1.05;
  const along = (t, x, z, a, col = '#0B62B0') => { g.save(); g.translate(...at(x, z)); if (a > PI / 2 + 0.01) a -= PI; if (a <= -PI / 2 - 0.01) a += PI; g.rotate(a); g.font = `700 ${f * 0.86}px ${FONT.body}`; g.lineWidth = f * 0.3; g.strokeStyle = 'rgba(255,253,248,.85)'; g.strokeText(t, 0, 0); g.fillStyle = col; g.fillText(t, 0, 0); g.restore(); };
  for (const q of L.glass) if (q.len > 2.4) { const spot = k => [q.a[0] + q.ux * q.len * k - q.nx * 0.62, q.a[1] + q.uz * q.len * k - q.nz * 0.62], [px, py] = at(...spot(0.5)); along(zh.of('plan')`落地窗`, ...spot(Math.hypot(px - tx - f, py - ty) < f * (EN ? 7 : 4) ? 0.2 : 0.5), Math.atan2(q.uz, q.ux)); }
  const [x0, y0] = at(B.x0, B.z0), [x1, y1] = at(B.x1, B.z1), side = (n, a, c, t, txt) => { const [ax, ay, bx, by] = n ? [c, a, c, t] : [a, c, t, c]; stroke(ax, ay, bx, by, thin, ink(0.55), 4); for (const [u, v] of [[ax, ay], [bx, by]]) stroke(u - 4, v + 4, u + 4, v - 4, thin * 1.3, ink(0.75)); g.save(); g.translate((ax + bx) / 2, (ay + by) / 2); if (n) g.rotate(-PI / 2); g.font = `500 ${f * 0.82}px ${FONT.code}`; const k = g.measureText(txt).width / 2 + 5; g.fillStyle = '#FFFCF5'; g.fillRect(-k, -f * 0.5, k * 2, f); g.fillStyle = ink(0.8); g.fillText(txt, 0, 0.5); g.restore(); };
  side(0, x0, Math.min(h - f * 0.7, y1 + s * 1.3), x1, zh`${B.w.toFixed(1)} 米`); const left = tx > x0 - s; side(1, y0, left ? Math.max(f * 0.7, x0 - s * 1.3) : Math.min(w - f * 0.7, x1 + s * 1.3), y1, zh`${B.d.toFixed(1)} 米`);
  if (!L.tower) return;
  g.save(); g.translate(tx, ty); g.fillStyle = '#E8603C'; g.strokeStyle = INK; g.lineWidth = thin; g.beginPath(); g.moveTo(0, -u); g.quadraticCurveTo(u * 0.1, u * 0.15, u * 0.45, u * 0.75); g.lineTo(u * 0.2, u * 0.75); g.quadraticCurveTo(0, u * 0.35, -u * 0.2, u * 0.75); g.lineTo(-u * 0.45, u * 0.75); g.quadraticCurveTo(-u * 0.1, u * 0.15, 0, -u); g.fill(); g.stroke(); g.restore();
  g.font = `700 ${f * 0.86}px ${FONT.body}`; g.textAlign = 'left'; g.lineWidth = f * 0.3; g.strokeStyle = 'rgba(255,253,248,.9)'; const tn = zh`东京塔`, tl = EN && tx + u * 0.6 + g.measureText(tn).width > w - 3 ? tx - u * 0.6 - g.measureText(tn).width : tx + u * 0.6; g.strokeText(tn, tl, ty); g.fillStyle = INK; g.fillText(tn, tl, ty);
}
