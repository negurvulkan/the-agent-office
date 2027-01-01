// 布局的工具箱：排座位、画弧、家具目录，以及从数据推出边界、站位和灯位。
// 四版布局的数据在 layout-a/b/c/d.js，那里只写"什么放哪"。
// 单位米；平面图上 x 向右、z 向下（玩家这边），y 向上。ry 是朝向：0 = 面朝 +z，正数往 +x 转。
import { CREW } from 'cw/crew.js';
import { zh } from 'cw/lang.js';
export const d = a => a * Math.PI / 180;
const n3 = v => Math.round(v * 1000) / 1000, TAU = Math.PI * 2, clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 一排桌子：第一张在 (x,z)，往后每张挪 (sx,sz)。x,z 是桌面中心，人坐在桌子背后（局部 -z 侧），面朝 ry（度）
export const row = (n, x, z, sx, sz, ry, o = {}) => Array.from({ length: n }, (_, i) => ({ x: n3(x + sx * i), z: n3(z + sz * i), ry: d(ry), ...o }));
// 一道弧形排：圆心 (cx,cz)、半径 r、每张占 w。mid 是这一排正中的方位（度，从 -z 往 +x 量），人都朝圆心
export const arc = (n, cx, cz, r, w, mid, o = {}) => Array.from({ length: n }, (_, i) => { const a = d(mid) + (i - (n - 1) / 2) * 2 * Math.asin(w / 2 / r); return { x: n3(cx + Math.sin(a) * r), z: n3(cz - Math.cos(a) * r), ry: -a, ...o }; });
// 扇形地台的轮廓点（给 levels 用）：内外半径 r0、r1，方位 a0 到 a1（度，从 -z 往 +x 量）
export const fan = (cx, cz, r0, r1, a0, a1, n = 24) => {
  const at = (r, a) => [n3(cx + Math.sin(d(a)) * r), n3(cz - Math.cos(d(a)) * r)], out = [];
  for (let i = 0; i <= n; i++) out.push(at(r1, a0 + (a1 - a0) * i / n)); for (let i = n; i >= 0; i--) out.push(at(r0, a0 + (a1 - a0) * i / n)); return out;
};

// ---- 区域家具的目录：占地 w×d（局部 x×z）、高 h。背靠墙的东西，背是局部 -z ----
// 搭法在 zones.js；布局里写 { k:'sofa', x, z, ry }，要别的尺寸就另写 w/d/h 盖掉
export const PROPS = {
  meet: { w: 2.6, d: 1.15, h: 0.73, out: 0.75, name: zh.of('sign')`会议桌` },        // 长桌，两侧各三把椅子；out = 椅子往外多占多少
  round: { w: 1.0, d: 1.0, h: 0.73, out: 0.6, name: zh.of('sign')`小圆桌` },         // 圆桌配三把椅
  sofa: { w: 2.0, d: 0.85, h: 0.75 }, armchair: { w: 0.78, d: 0.78, h: 0.75 }, coffee: { w: 0.8, d: 0.8, h: 0.38 },
  rug: { w: 2.6, d: 1.9, h: 0, flat: true }, bench: { w: 1.6, d: 0.45, h: 0.43 }, guest: { w: 0.62, d: 0.62, h: 0.8 },
  pantry: { w: 2.8, d: 0.62, h: 0.9, tall: 2.2, name: zh.of('sign')`茶水间` },       // 台面、吊柜、咖啡机、水槽、小冰箱
  bar: { w: 1.8, d: 0.55, h: 1.05, out: 0.45 }, water: { w: 0.32, d: 0.34, h: 1.15 },
  printer: { w: 1.9, d: 0.7, h: 1.15, name: zh.of('sign')`打印区` },                 // 复合机、文件柜、纸箱
  lockers: { w: 1.8, d: 0.45, h: 2.0 }, shelf: { w: 2.0, d: 0.35, h: 2.1 }, credenza: { w: 2.4, d: 0.45, h: 0.7 },
  booth: { w: 1.2, d: 1.2, h: 2.3, name: zh.of('sign')`电话间` }, reception: { w: 1.9, d: 0.65, h: 1.05, name: zh.of('sign')`前台` },
  coat: { w: 0.5, d: 0.5, h: 1.75 }, bins: { w: 0.95, d: 0.36, h: 0.85 }, ext: { w: 0.3, d: 0.2, h: 0.6 },
  plant: { w: 0.5, d: 0.5, h: 1.7 },                                     // kind: fig 琴叶榕 | palm 散尾葵 | snake 虎尾兰 | monstera 龟背竹 | olive 橄榄树
  planter: { w: 1.6, d: 0.36, h: 0.95 },                                 // 矮长花箱，只当分界，不当挡板
  tv: { w: 1.45, h: 0.83, wall: true }, poster: { w: 0.5, h: 0.7, wall: true }, clock: { w: 0.34, h: 0.34, wall: true }, sign: { w: 1.6, h: 0.32, wall: true },   // 挂墙上的：写 y
};

const inPoly = (P, x, z) => { let k = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) k = !k; return k; };

// 把一份数据补全：边界、朝里的法线、地面多高、环台上各个方向的座位、默认站位和灯位
export function finish(L) {
  const xs = L.walls.map(w => w.a[0]), zs = L.walls.map(w => w.a[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  L.box = { x0, x1, z0, z1, w: x1 - x0, d: z1 - z0, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 }; L.room.w = L.box.w; L.room.d = L.box.d;
  for (const w of L.walls) { const ux = w.b[0] - w.a[0], uz = w.b[1] - w.a[1]; w.len = Math.hypot(ux, uz); w.ux = ux / w.len; w.uz = uz / w.len; w.nx = -w.uz; w.nz = w.ux; w.ry = Math.atan2(w.nx, w.nz); }   // 法线朝屋里；ry 是贴这面墙的东西该朝哪
  L.glass = L.walls.filter(w => w.kind === 'glass');
  L.inside = (x, z, m = 0) => L.walls.every(w => (x - w.a[0]) * w.nx + (z - w.a[1]) * w.nz >= m);
  L.keep = (p, m = 0) => { for (let n = 0; n < 2; n++) for (const w of L.walls) { const k = (p.x - w.a[0]) * w.nx + (p.z - w.a[1]) * w.nz; if (k < m) { p.x += w.nx * (m - k); p.z += w.nz * (m - k); } } return p; };

  const b = Object.assign(L.boss, { r: 1.8, deep: 0.72, arc: 220, h: 0.75, lift: 0.14, plat: 2.2, work: -26, talk: 4, read: 40, team: 72, ...L.boss });
  b.reach = b.r - b.deep - 0.36;                                        // 椅子往台边滑出多远，手刚好够到桌沿
  b.at = (deg, rr) => ({ x: b.x + Math.sin(b.ry + d(deg)) * rr, z: b.z + Math.cos(b.ry + d(deg)) * rr });
  b.seat = deg => ({ ...b.at(deg, b.reach), ry: b.ry + d(deg), a: deg });
  L.levels ??= []; L.floorY = (x, z) => { let y = 0; for (const l of L.levels) if (inPoly(l.pts, x, z)) y = l.y; if (Math.hypot(x - b.x, z - b.z) < b.plat) y = Math.max(y, b.lift); return y; };

  const D = L.desk = { w: 1.35, d: 0.7, h: 0.74, ...L.desk };
  L.desks.forEach((t, i) => { t.i = i; t.y ??= 0; const s = Math.sin(t.ry), c = Math.cos(t.ry), k = D.d / 2 + 0.24; t.seat = { x: t.x - s * k, z: t.z - c * k, ry: t.ry }; t.aisle = { x: t.x - s * (k + 0.55), z: t.z - c * (k + 0.55), ry: t.ry }; });
  L.order ??= L.desks.map((_, i) => i);                                 // 先坐哪几个：第一眼看得最清楚的在前
  const [hx, , hz] = L.cams.board.pos; for (const t of L.desks) {        // 谁坐这儿；显示器让到哪一边，第一眼才不会挡住脸
    const [lx, lz] = toLocal(t, hx, hz); t.who = L.who?.[t.i] ?? L.order.indexOf(t.i) % CREW.length; t.side ??= (lx > 0) === (lz > 0) ? -1 : 1;
  }

  L.finish = { wood: '#A8886D', hide: '#B98C66', stone: '#EAE1D3', tan: '#BC8E68', gold: '#D8B47E', ...L.finish };      // 总管台的料子：木、正面的皮、石台面、台上的皮垫、那条细金线。都要乘上贴图，比看到的颜色浅
  const A = L.anchors ??= {}; A.desk = { ...b.seat(b.work), sit: true }; A.side = { ...b.seat(b.read), sit: true }; A.front = { ...b.seat(b.talk), sit: true }; A.team = { ...b.seat(b.team), sit: true };
  A.hub = { x: b.x, z: b.z, ry: b.ry }; A.out ??= { ...b.at(180, b.r + 0.45), ry: b.ry + Math.PI };
  const I = L.items, front = (o, k, y) => [o.x + Math.sin(o.ry) * k, y, o.z + Math.cos(o.ry) * k], mid = l => [l.reduce((s, t) => s + t.x, 0) / l.length, L.room.h - 0.55 + Math.max(...l.map(t => t.y)), l.reduce((s, t) => s + t.z, 0) / l.length];
  L.lights = { desk: [b.x, 2.35 + b.lift, b.z], crew: [0, 5, 10].map(i => mid(L.desks.slice(i, i + 5))), room: [[L.start.x, L.room.h - 0.5, L.start.z - 1]], screen: front(I.big, 1.1, I.big.y), vend: front(I.vend, 0.7, 1.3), ...L.lights };
  // 整间屋的大字立在哪：ask 等你、出错这类，立在首页镜头到大屏中心的连线上，离镜头近一半，看过去整个压在屏里、字又够大（五个字刚好占满屏宽）
  { const { pos: [px, py, pz] } = L.cams.board, g = I.big, wide = g.w * Math.cos(wrap(Math.atan2(px - g.x, pz - g.z) - g.ry)), k = clamp(1.96 / wide, 0.4, 0.75), ask = [px + (g.x - px) * k, py + (g.y - py) * k, pz + (g.z - pz) * k];
    L.shout = { ask, max: wide * k * 0.95, ...L.shout }; }      // max：字再多也不宽过大屏
  for (const p of L.props) { const q = PROPS[p.k]; if (!q) throw new Error(`目录里没有这种家具：${p.k}`); for (const n of ['w', 'd', 'h', 'out']) if (q[n] !== undefined) p[n] ??= q[n]; p.ry ??= 0; }
  return L;
}

// 从世界坐标到某件东西的局部坐标（算碰撞、算挡没挡住用）
export const toLocal = (o, x, z) => { const s = Math.sin(o.ry), c = Math.cos(o.ry), dx = x - o.x, dz = z - o.z; return [dx * c - dz * s, dx * s + dz * c]; };
export const wrap = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
