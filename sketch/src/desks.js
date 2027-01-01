// 十五个打工人的工位：桌、椅、显示器和画面、键鼠、桌下的东西和线。
// 每个人的杂物在 stuff-a.js、stuff-b.js（用 stuff.js 的零件搭），小助手自己在 clawd.js。
// 不动的全进一个 Kit；十五把椅子合成一份蒙皮网格，每把两根"骨头"（脚、会转的上半身），所以椅子再多绘制调用也不涨。
import { THREE, W, FONT, group, damp, clamp, angDelta, canvasTex, numByTime, clockNow, rng } from 'cw/core.js';
import { Kit, surf, roundShape } from 'cw/kit.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CREW, RIG, SEAT } from 'cw/crew.js';
import { d as rad, toLocal } from 'cw/layout-kit.js';
import { S, KB, SAMPLE, art, ink, sheet, puff, bar } from 'cw/stuff.js';
import { STUFF as A } from 'cw/stuff-a.js';
import { STUFF as B } from 'cw/stuff-b.js';

const PI = Math.PI, TAU = PI * 2, WHITE = '#F3F4F6', DARK = '#3A4152', ALU = '#C9CED6', OAK = '#E6D5BA';
const EDGE = '#C9B189', GAP = '#7A8296';                                    // 桌沿封边、柜缝：比面子深一点，大白天每件东西的边也看得见
const mix = (a, b, k) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString();

// ---- 每个人用什么（键名是 crew.js 的 key）----
// kb 键盘；pad 鼠标垫 [宽, 深, 色]，art 印花；mouse 鼠标色；mon 屏幕外壳色；foot 底座：plate 方板 round 圆 v 两脚 arm 支架臂；pc 主机色（没有就是只用笔记本）；stickers 笔记本背面几张贴纸
const GEAR = {
  plant: { kb: { kind: 'k65', low: 1, c: '#E6E9E2', caps: '#FBFAF4', mods: '#DCE6D8', acc: '#8DBB94', legend: '#7C8A7E' }, mouse: '#FBFAF4', mon: '#F1F2F4', foot: 'round', stickers: 2 },
  figure: { kb: { kind: 'full', c: '#4B5A7A', caps: '#F4F5F7', mods: '#8FB4DC', acc: '#F2C14E', legend: '#4B5A7A' }, pad: [0.78, 0.29, '#4B5A7A'], art: 'mat0', mouse: '#4B5A7A', mon: DARK, foot: 'v', pc: '#F1F2F4' },
  coffee: { kb: { kind: 'tkl', c: '#7A5C46', caps: '#F1E6D6', mods: '#C7A684', acc: '#8A5A40', legend: '#7A5C46' }, mouse: '#F1E6D6', pad: [0.2, 0.17, '#B99472'], mon: DARK, foot: 'plate', stickers: 3 },
  pen: { kb: { kind: 'k65', low: 1, c: '#F1F2F4', caps: '#FFFFFF', mods: '#F6DCE4', acc: '#F39AB4', legend: '#8E96A3' }, mouse: '#FFFFFF', mon: '#D5D9E0', foot: 'plate', pc: '#F1F2F4' },
  music: { kb: { kind: 'k65', c: '#3B4058', caps: '#5A5F80', mods: '#8F7BD8', acc: '#F08FB0', legend: '#EDEAFF' }, pad: [0.62, 0.27, '#3A3F57'], mouse: '#3B4058', mon: DARK, foot: 'round', pc: '#3A4152' },
  snack: { stickers: 4, mouse: '#FFE3A3', pad: [0.2, 0.17, '#F6DDA8'] },
  toy: { kb: { kind: 'tkl', c: '#F4F4F1', caps: '#FFF8EC', mods: '#F2CF62', acc: '#E8604C', legend: '#8A7A5C' }, mouse: '#E8604C', pad: [0.2, 0.17, '#A9C9E4'], mon: '#F1F2F4', foot: 'plate', stickers: 3 },
  camera: { kb: { kind: 'k65', low: 1, c: '#59657C', caps: '#4B5568', mods: '#4B5568', acc: '#C9674E', legend: '#E3E8F0' }, mouse: '#4B5568', mon: DARK, foot: 'v', stickers: 1 },
  tea: { kb: { kind: 'full', low: 0, c: '#EFE9DC', caps: '#FBF8F0', mods: '#D9D3C4', acc: '#8FB7A0', legend: '#7C7A6C', wrist: '#8FA79A' }, mouse: '#FBF8F0', pad: [0.22, 0.19, '#C5D4C6'], mon: '#D5D9E0', foot: 'plate', pc: '#3A4152' },
  paper: { stickers: 5, mouse: '#F7C9D4', pad: [0.19, 0.16, '#F6E7D8'] },
  phones: { kb: { kind: 'split', c: '#3F475C', caps: '#E9ECF0', mods: '#9FB2C8', acc: '#4FB7F5' }, mouse: '#3F475C', pad: [0.17, 0.2, '#59657C'], mon: DARK, foot: 'round', pc: '#F1F2F4' },
  gym: { kb: { kind: 'tkl', low: 1, c: '#4B5568', caps: '#3F475C', mods: '#3F475C', acc: '#3FBF95', legend: '#E3E8F0' }, mouse: '#3F475C', pad: [0.22, 0.18, '#4B5568'], mon: DARK, foot: 'plate', stickers: 1 },
  nap: { stickers: 2, mouse: '#D9CFF0' },
  newbie: { stickers: 0, mouse: '#4B5568', pad: [0.2, 0.17, '#59657C'] },
  plain: { kb: { kind: 'k65', low: 1, c: '#D5D9E0', caps: '#FBFBFC', mods: '#FBFBFC', acc: '#FBFBFC', legend: '#A0A7B4' }, pad: [0.7, 0.28, '#A3AAB6'], mouse: '#FBFBFC', mon: '#D5D9E0', foot: 'arm', pc: '#F1F2F4' },
};
// 椅子：hi 高背网椅 | mid 中背网椅 | soft 布面椅。c 骨架色、n 网或布的颜色、arm 扶手、head 头枕、seat 坐垫款式 0 两块叠着 1 方厚垫 2 圆墩
const CHAIR = {
  plant: ['mid', WHITE, '#B9C4BE', 1, 0, 0], figure: ['hi', DARK, '#6A7488', 1, 1, 1], coffee: ['mid', DARK, '#7E8798', 1, 0, 1], pen: ['mid', WHITE, '#C9CED8', 0, 0, 2], music: ['hi', DARK, '#5E6680', 1, 0, 0],
  snack: ['soft', WHITE, '#C8B79A', 0, 0, 0], toy: ['mid', WHITE, '#A9B8C8', 1, 0, 2], camera: ['hi', DARK, '#7A8496', 1, 0, 0], tea: ['hi', WHITE, '#AEB9B4', 1, 0, 1], paper: ['soft', WHITE, '#B7A7B4', 0, 0, 2],
  phones: ['mid', DARK, '#6A7488', 1, 0, 1], gym: ['hi', DARK, '#6A7488', 0, 0, 1], nap: ['hi', WHITE, '#B4B2C8', 1, 1, 0], newbie: ['mid', DARK, '#7E8798', 1, 0, 1], plain: ['mid', WHITE, '#C9CED6', 1, 0, 1],
};
// 椅背上搭什么：hood jacket puffer 套在两角 | knit coat 对折搭着（第三个是里子的颜色）| corner 挂在一角 | throw 毯子 towel 毛巾 pillow 靠垫。没写的五把就空着，都搭满像服装店
const COAT = {
  plant: ['knit', '#D8CFBF', '#C2B6A2'], figure: ['hood', '#636978'], pen: ['jacket', '#8B9DB3', '#D8C7A6'], music: ['coat', '#5C5A6C', '#A79AB4'], snack: ['throw', '#DCD0B4'],
  tea: ['puffer', '#A98B8D', '#C9B3AE'], paper: ['pillow'], gym: ['towel', '#F6F4EE', '#8CA6BC'], nap: ['corner', '#B8B0C6'], newbie: ['coat', '#4A5670', '#A9B6C8'],
};
// 屏背上的便签：只有这四个人贴。每条 [从背后看横着多远, 高, 歪多少, 颜色, 字迹]；中间 12 厘米是支架，谁也不会往那儿贴。数组第几项对第几块屏
const NOTES = {
  coffee: [null, [[-0.127, 0.048, 0.1, '#F1DF9C'], [-0.121, -0.034, -0.07, '#F0CDB0', 'hand2']]], phones: [[[0.126, 0.036, -0.13, '#EBC9C6', 'hand2']], [[-0.13, -0.052, 0.05, '#CFE0D2'], [0.128, 0.05, 0.16, '#F1DF9C']]],
  pen: [null, [[-0.058, 0.104, 0.09, '#D5DCF0', 'hand2']]], toy: [null, [[0.13, 0.042, -0.21, '#F0CDB0']]],
};
// 这几张桌子没领到小柜，桌下只有主机或者自己的包
const NOPED = new Set(['figure', 'music', 'camera', 'newbie']);
// 桌下先替几个人放了点东西，都离垃圾桶和主机一拃远；e 是桶和主机那一侧
const LOW = {
  coffee: (k, s, e) => S.paperBag(k, e * 0.15, 0.12, 0.3, { y: s.floor, w: 0.2, d: 0.09, h: 0.26 }), snack: (k, s, e) => S.slippers(k, e * 0.09, -0.19, 2.9, { y: s.floor, c: '#D9C39A' }),
  nap: (k, s, e) => S.slippers(k, e * 0.07, -0.3, 3.3, { y: s.floor, c: '#A9A3B8' }), paper: (k, s, e) => S.tote(k, e * 0.14, 0.12, 0.3, { y: s.floor, st: 3 }), newbie: (k, s, e) => S.backpack(k, -e * 0.4, 0.1, PI - 0.25, { y: s.floor, s: 0.9 }),
  pen: (k, s, e) => S.tote(k, e * 0.15, 0.1, -0.3, { y: s.floor, st: 5, s: 0.9 }),
};

// ---- 机器背后那两张画：访客从过道看见的全是背面 ----
const fill = (g, c, x, y, w, h, r = 0) => { g.fillStyle = c; g.beginPath(); r ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); g.fill(); }, disc = (g, c, x, y, r) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
const mesh = (g, c, x0, y0, x1, y1, p, r) => { for (let j = 0, y = y0 + r; y < y1 - r / 2; y += p * 0.87, j++) for (let x = x0 + r + (j % 2) * p / 2; x < x1 - r / 2; x += p) disc(g, c, x, y, r); };
art.add('pcback', 234, 480, (g, w, h) => {                                    // 主机背面：左上接口板、右上风扇格栅、中间扩展槽、底下电源
  const HOLE = '#2B3144', DIM = '#7C8598', LITE = '#E3E7EC', FACE = '#B4BBC7'; fill(g, FACE, 0, 0, w, h); for (const x of [9, w - 9]) for (const y of [9, 196, 338, h - 9]) { disc(g, DIM, x, y, 4); disc(g, LITE, x, y, 2.4); }
  fill(g, '#4B5468', 18, 16, 62, 172, 3); const port = (x, y, a, b, c) => { fill(g, LITE, x - 2, y - 2, a + 4, b + 4, 2); fill(g, c, x, y, a, b, 1); }; port(26, 24, 15, 15, HOLE); port(52, 24, 20, 15, HOLE); for (let i = 0; i < 2; i++) { port(26, 50 + i * 12, 20, 6, i ? '#5E88C2' : HOLE); port(52, 50 + i * 12, 20, 6, i ? '#5E88C2' : HOLE); } port(28, 82, 36, 8, HOLE); port(28, 98, 30, 9, HOLE); port(26, 118, 22, 19, HOLE); port(54, 124, 16, 5, HOLE); port(54, 133, 16, 5, HOLE); ['#F0B6C6', '#A9CDB4', '#A9C6E3'].forEach((c, i) => { disc(g, c, 32 + i * 17, 158, 6.5); disc(g, HOLE, 32 + i * 17, 158, 3); }); for (let i = 0; i < 4; i++) fill(g, HOLE, 26 + i * 13, 174, 8, 6, 1);
  disc(g, DIM, 154, 102, 68); disc(g, HOLE, 154, 102, 64); g.strokeStyle = '#4B5468'; g.lineWidth = 12; for (let i = 0; i < 7; i++) { g.beginPath(); g.arc(154 + Math.cos(i * TAU / 7) * 26, 102 + Math.sin(i * TAU / 7) * 26, 31, i * TAU / 7 - 1.2, i * TAU / 7 + 0.7); g.stroke(); } g.strokeStyle = '#A3ABB9'; g.lineWidth = 2.4; for (let r = 18; r < 66; r += 9) { g.beginPath(); g.arc(154, 102, r, 0, TAU); g.stroke(); } for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(154, 102); g.lineTo(154 + Math.cos(i * PI / 2 + 0.79) * 66, 102 + Math.sin(i * PI / 2 + 0.79) * 66); g.stroke(); } disc(g, '#A3ABB9', 154, 102, 14); for (const a of [-1, 1]) for (const b of [-1, 1]) { disc(g, DIM, 154 + a * 57, 102 + b * 57, 5); disc(g, LITE, 154 + a * 57, 102 + b * 57, 3); }
  for (let i = 0; i < 6; i++) { const y = 204 + i * 22; fill(g, DIM, 18, y, 150, 18, 2); fill(g, i < 2 ? '#8E97A8' : LITE, 20, y + 2, 146, 14, 2); if (i > 1) for (let x = 0; x < 13; x++) fill(g, '#8E97A8', 30 + x * 10, y + 6, 6, 6, 2); disc(g, DIM, 178, y + 9, 4); disc(g, LITE, 178, y + 9, 2.2); }
  for (let i = 0; i < 3; i++) port(28 + i * 34, 209, 24, 8, HOLE); port(130, 209, 26, 8, HOLE); for (let x = 0; x < 13; x++) fill(g, HOLE, 26 + x * 10.6, 231, 6, 8, 2); mesh(g, HOLE, 192, 204, 220, 336, 8, 2.7);
  fill(g, DIM, 14, 346, w - 28, 122, 4); fill(g, '#59637A', 16, 348, w - 32, 118, 4); mesh(g, HOLE, 22, 354, 138, 460, 10, 3.9); fill(g, HOLE, 150, 372, 56, 40, 5); fill(g, '#1F2537', 156, 378, 44, 28, 4); for (const x of [168, 188]) fill(g, '#C9CED6', x, 384, 3, 9); fill(g, '#C9CED6', 178, 393, 3, 8); fill(g, HOLE, 158, 426, 40, 22, 3); fill(g, '#454E63', 160, 428, 18, 18, 2);
});
ink.add('monvent', 420, 56, g => { for (let j = 0; j < 2; j++) for (let i = 0; i < 24; i++) fill(g, '#fff', 6 + i * 17.2, 6 + j * 26, 7, 18, 3.5); });                                                       // 散热孔，白的，贴上去再染色
ink.add('monport', 300, 62, g => { fill(g, '#262C3B', 0, 0, 300, 62, 9); const p = (x, w, h, c = '#0F1422') => { fill(g, '#8E96A3', x - 2.5, 27 - h / 2, w + 5, h + 5, 4); fill(g, c, x, 29.5 - h / 2, w, h, 2); }; p(16, 34, 28); p(66, 44, 13); p(124, 44, 14); p(182, 24, 9); p(218, 22, 17, '#4F78AE'); disc(g, '#8E96A3', 262, 30, 9); disc(g, '#0F1422', 262, 30, 4.5); fill(g, '#0F1422', 280, 24, 12, 5, 2); });          // 凹进去的一排接口：电源、两种视频口、小口、耳机孔、锁孔

export async function init() {
  const L = W.layout, D = L.desk, H = D.h, root = group(W.scene, 0, 0, 0, 0, 'desks'), k = new Kit(root, { name: 'desks' }), seats = [], blobs = [], chairs = [], bones = [];
  const out = (t, x, z) => { const s = Math.sin(t.ry), c = Math.cos(t.ry); return { x: t.x + x * c + z * s, z: t.z - x * s + z * c }; };
  const near = (t, p, x, z, r) => Math.hypot(t.x + x * Math.cos(t.ry) + z * Math.sin(t.ry) - p.x, t.z - x * Math.sin(t.ry) + z * Math.cos(t.ry) - p.z) < r;

  // 谁和谁挨着：next 是左右邻桌，mate 是背对背拼的那张。桌板沿着两桌的中线裁，弧形排才接得严
  const link = L.desks.map(t => {
    const next = [-1, 1].map(q => { const p = out(t, q * D.w / 2, 0); return L.desks.find(o => o !== t && Math.abs(o.y - t.y) < 0.03 && Math.abs(angDelta(o.ry, t.ry)) < 0.7 && near(o, p, -q * D.w / 2, 0, 0.32)); });
    const back = out(t, 0, D.d / 2), mate = L.desks.find(o => o !== t && Math.abs(angDelta(o.ry, t.ry + PI)) < 0.2 && near(o, back, 0, D.d / 2, 0.3)); return { next, mate };
  });

  const sideOf = t => { let v = 0; for (const c of [L.cams.board, L.cams.crew]) { if (!c) continue; const [x, z] = toLocal(t, c.pos[0], c.pos[2]); if (z > 0.6) v += x / z; } return Math.abs(v) < 0.02 ? t.side : v > 0 ? -1 : 1; };       // 显示器让到两个机位都不挡脸的那一边
  for (const t of L.desks) {
    t.side = sideOf(t); const P = CREW[t.who], g = GEAR[P.key], q = rng(t.who * 97 + 13), side = t.side, { next, mate } = link[t.i], ped = q() < 0.5 ? -1 : 1, off = -ped;
    const s = {
      i: t.i, who: t.who, key: P.key, x: t.x, y: t.y, z: t.z, ry: t.ry, side, seat: t.seat, aisle: t.aisle, deskY: t.y + H, seatY: t.y + SEAT, screens: [], frames: [], keep: [], mode: 0, seed: 0, pull: 0, turn: 0, k: 0, a: 0, tris: {},
      rng: rng(t.who * 131 + 7), floor: -H, ped: { x: ped * (D.w / 2 - 0.29), y: -H + 0.6, z: 0.0 }, low: { x: off * (g.pc ? 0.3 : 0.46), z: g.pc ? 0.0 : 0.1 },
    }; seats.push(s);
    const count = () => { let n = 0; for (const b of k.bins.values()) for (const x of b.list) n += x.attributes.position.count / 3; return n; }, n0 = count();

    k.at(t.x, t.y, t.z, t.ry, () => {
      // 桌板四个角：有邻桌的那边收到中线上，没有的磨圆
      const edge = [-1, 1].map((e, n) => [-1, 1].map(zz => { const z = zz * D.d / 2, a = out(t, e * D.w / 2, z), o = next[n]; if (!o) return [e * D.w / 2, z]; const b = out(o, -e * D.w / 2, z), m = toLocal(t, (a.x + b.x) / 2, (a.z + b.z) / 2); return [m[0] - e * 0.0012, m[1]]; }));
      const r = 0.022, pts = [], corner = (e, zz) => { const p = edge[(e + 1) / 2][(zz + 1) / 2]; if (next[(e + 1) / 2]) return pts.push(p); const a0 = { '-1-1': PI, '1-1': 1.5 * PI, '11': 0, '-11': 0.5 * PI }[`${e}${zz}`]; for (let i = 0; i <= 5; i++) { const a = a0 + i / 5 * PI / 2; pts.push([p[0] - e * r + Math.cos(a) * r, p[1] - zz * r + Math.sin(a) * r]); } };
      corner(-1, -1); corner(1, -1); corner(1, 1); corner(-1, 1);
      k.slab(pts, 0.0225, OAK, H - 0.0225, { m: 'oak', bev: 0.0018, grain: 'x' }); { const b = k.bins.get('oak|true').list.at(-1), n = b.attributes.normal, c = b.attributes.color, a = new THREE.Color(EDGE); for (let i = 0; i < n.count; i++) if (Math.abs(n.getY(i)) < 0.9) c.setXYZ(i, a.r, a.g, a.b); }       // 桌沿一圈封边单独上色
      k.slab(pts.map(([x, z]) => [x * 0.9985, z * 0.997]), 0.0028, '#B59C76', H - 0.0252, { m: 'matte' });
      // 腿架：两桌之间共用一副；背对背的两排也共用，中间不落地
      const gap = mate ? Math.max(0, Math.hypot(...((m) => [m[0], m[1] - D.d / 2])(toLocal(t, out(mate, 0, D.d / 2).x, out(mate, 0, D.d / 2).z)))) : 0, square = mate && Math.abs(toLocal(t, mate.x, mate.z)[0]) < 0.08;
      [-1, 1].forEach((e, n) => {
        const o = next[n]; if ((o && o.i < t.i) || (square && mate.i < t.i)) return;
        const [a, b] = edge[n], in0 = o ? 0 : e * 0.05, za = a[1] + 0.045, zb = square ? D.d / 2 + gap + D.d - 0.045 : b[1] - 0.045, x = z => a[0] - in0 + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]), top = H - 0.0252;
        for (const z of square ? [za, zb] : [za, zb]) { k.box(0.032, top - 0.02, 0.06, WHITE, x(z), top / 2 + 0.005, z + (z === za ? 0.03 : -0.03), { m: 'satin', r: 0.006, ry: Math.atan2(b[0] - a[0], b[1] - a[1]) }); k.cyl(0.015, 0.018, 0.012, '#8E96A3', x(z), 0.006, z + (z === za ? 0.03 : -0.03), { m: 'satin', n: 12 }); }
        const by = top - (square ? 0.046 : 0.0225);                                                                       // 拼桌的那根通梁压低，从走线槽底下过
        bar(k, [x(za), by, za + 0.02], [x(zb), by, zb - 0.02], 0.032, 0.045, WHITE, { r: 0.005 });
      });
      const x0 = Math.max(edge[0][0][0], edge[0][1][0]) + (next[0] ? 0.016 : 0.066), x1 = Math.min(edge[1][0][0], edge[1][1][0]) - (next[1] ? 0.016 : 0.066), cx = (x0 + x1) / 2, len = x1 - x0;
      for (const z of [-0.2, 0.17]) k.box(len, 0.03, 0.04, WHITE, cx, H - 0.0402, z, { m: 'satin', r: 0.003 });                                             // 桌下两根横梁
      // 走线槽：一条折边的钢槽，里头是插座条、电源砖和一团线
      const tz = 0.255, ty = H - 0.13, tl = len - 0.14; k.box(tl, 0.0025, 0.1, '#E4E7EB', cx, ty, tz, { m: 'satin', r: 0 }); for (const e of [-1, 1]) k.box(tl, e > 0 ? 0.075 : 0.05, 0.0025, '#E4E7EB', cx, ty + (e > 0 ? 0.0375 : 0.025), tz + e * 0.05, { m: 'satin', r: 0 });
      for (const e of [-1, 1]) k.box(0.02, 0.1, 0.1, '#DDE1E6', cx + e * (tl / 2 - 0.05), ty + 0.052, tz, { m: 'satin', r: 0.002 });
      S.strip(k, cx - 0.12, tz, 0, { y: ty + 0.002, n: 5, plugs: [0, 2, 3] }); S.adapter(k, cx + 0.22, tz, PI / 2, { y: ty + 0.002 }); S.coil(k, cx + 0.38, tz, 0.4, { y: ty + 0.002, c: DARK, r: 0.028 });

      // 屏幕：先把每块屏的位置定下来（局部、朝着人），后面贴画面、贴便利贴都按它来
      RIG[P.rig].forEach((r, j) => {
        const f = { x: r.x * side, z: r.z, ry: rad(r.turn * side) + PI, w: r.w, h: r.h, lap: !!r.lap, tablet: !!r.tablet, cz: 0, who: t.who, notes: NOTES[P.key]?.[j] ?? [], vent: (t.who + j) % 3 };
        if (r.lap) { f.rx = -0.26; f.cy = 0.016 + Math.cos(0.26) * (r.h / 2 + 0.009); f.cz = -Math.sin(0.26) * (r.h / 2 + 0.009); } else if (r.tablet) { f.rx = -(PI / 2 - 0.3); f.cy = r.y + Math.sin(0.3) * r.h / 2; } else { f.rx = -0.05; f.cy = r.y + r.h / 2; }
        s.frames.push(f); f.m = new THREE.Matrix4().makeRotationY(t.ry).setPosition(t.x, t.y + H, t.z).multiply(new THREE.Matrix4().makeRotationY(f.ry).setPosition(f.x, 0, f.z)).multiply(new THREE.Matrix4().makeRotationX(f.rx).setPosition(0, f.cy, f.cz)).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.0008)); f.first = false;
        const w = new THREE.Vector3().setFromMatrixPosition(f.m); s.screens.push({ x: f.x, y: f.cy, z: f.z, ry: f.ry, w: r.w, h: r.h, world: { x: w.x, y: w.y, z: w.z, ry: t.ry + f.ry } });
        const c = Math.cos(f.ry), n = Math.sin(f.ry), box = (a, b, d, e) => { const X = [a, b].flatMap(u => [d, e].map(v => [f.x + u * c + v * n, f.z - u * n + v * c])); s.keep.push([Math.min(...X.map(p => p[0])), Math.max(...X.map(p => p[0])), Math.min(...X.map(p => p[1])), Math.max(...X.map(p => p[1]))]); };
        if (r.lap) box(-r.w / 2 - 0.01, r.w / 2 + 0.01, -0.02, 0.22); else if (r.tablet) box(-r.w / 2 - 0.04, r.w / 2 + 0.04, -0.15, 0.15); else if (g.foot !== 'arm') box(-0.11, 0.11, -0.15, 0.04);
      });
      (s.frames.find(f => f.tablet) ?? s.frames.find(f => !f.lap) ?? s.frames[0]).first = true;

      k.at(0, H, 0, 0, () => {
        const hole = x => { k.ring(0.03, 0.0035, '#8E96A3', x, 0.001, 0.3, { m: 'satin', k: 5, n: 20, rx: PI / 2 }); k.cyl(0.029, 0.029, 0.0012, '#59657C', x, 0.0008, 0.3, { m: 'satin', n: 18, cast: false }); k.box(0.024, 0.0008, 0.012, '#262C3B', x, 0.0018, 0.32, { r: 0, cast: false }); return { x, z: 0.3 }; };
        const port = hole(s.frames.at(-1).x * 0.72);                                                                        // 桌面走线孔，线从这儿下去；离得远的那块屏自己有一个，线不用横穿桌面
        for (const f of s.frames) (f.lap ? laptop : f.tablet ? tablet : monitor)(k, f, g, q, !f.lap && !f.tablet && Math.abs(f.x - port.x) > 0.4 ? hole(f.x * 0.72) : port, D, side);
        input(k, s, g, P, q, port);
        if (mate && gap > 0.04) trough(k, t, mate, next, gap, D, port);
        // 从线孔垂到走线槽
        for (let i = 0; i < 2; i++) S.cable(k, [[port.x + (i - 0.5) * 0.01, 0, port.z - 0.01], [port.x + (i - 0.5) * 0.02, -0.05, port.z - 0.018], [port.x + (i ? -0.05 : 0.04), -0.115, 0.255]], i ? DARK : '#E3E6EA', 0.003);
        s.low.x = clamp(s.low.x, -0.48, 0.48); under(k, s, g, q, off, D, ty - H, tz, cx); LOW[P.key]?.(k, s, off);
        tag(k, t, mate, D); [-1, 1].forEach((e, n) => { if (!next[n]) flank(k, s, e, (edge[n][0][0] + edge[n][1][0]) / 2, (Math.floor(t.i / 5) + (t.i % 5 ? 1 : 0)) % 3); });
      });
    });
    s.tris.base = count() - n0;

    // 他自己的东西。哪个人的写坏了只少他一桌
    const deep = k.stack.length, n1 = count();
    k.at(t.x, t.y + H, t.z, t.ry); try { ({ ...SAMPLE, ...A, ...B })[P.key]?.(k, s, S); } catch (e) { (W.note ?? ((w, x) => console.error(w, x)))('desks 杂物 ' + P.key, e); } k.stack.length = deep; s.tris.stuff = count() - n1;

    // 椅子：原点在坐垫中心正下方，脸朝 +z。上半身跟着转，五星脚不转
    s.chair = group(root, t.seat.x, t.y, t.seat.z, t.ry, 'chair'); s.legs = group(root, t.seat.x, t.y, t.seat.z, t.ry + q() * 1.2); bones.push(s.legs, s.chair);
    const c0 = new Kit(null), c1 = new Kit(null); chairLegs(c0, CHAIR[P.key]); chairBody(c1, CHAIR[P.key], P, COAT[P.key]); for (const m of c0.done()) chairs.push([m, s.i * 2]); for (const m of c1.done()) chairs.push([m, s.i * 2 + 1]);
    // 空着的时候：三成推进桌下，其余拉开一点、歪一点；每个座位固定
    const z = rng(t.i * 53 + 29), v = z(), w = z() < 0.5 ? -1 : 1; s.rest = P.key === 'plain' ? { pull: -0.2, turn: 0 } : v < 0.34 ? { pull: -0.18 + z() * 0.1, turn: (z() - 0.5) * 0.16 } : v < 0.72 ? { pull: 0.12 + z() * 0.25, turn: w * (0.2 + z() * 0.35) } : { pull: 0.45 + z() * 0.25, turn: w * (0.45 + z() * 0.5) };
    s.pull = s.k = s.rest.pull; s.turn = s.a = s.rest.turn; W.solids.push({ x: t.x, z: t.z, ry: t.ry, w: D.w, d: D.d }, s.solid = { x: t.seat.x, z: t.seat.z, r: 0.26, pass: true, seat: true }); place(s);

    // 脚下的软影子
    const F = (x, z2, w2, d2, ry = 0) => { const p = out(t, x, z2); blobs.push([p.x, t.y, p.z, w2, d2, t.ry + ry]); }; F(0, 0.02, D.w * 1.02, D.d * 1.05); if (!NOPED.has(P.key)) F(s.ped.x, 0, 0.5, 0.66); if (g.pc) F(off * (D.w / 2 - 0.125), 0.04, 0.3, 0.5); F(off * 0.24, 0.08, 0.36, 0.4);
    if (t.i % 3 === 2) await W.breathe?.();                  // 每摆好三张桌子歇一帧，开门画面不会定住
  }
  k.done(); skin(root, chairs, bones);

  // ---- 全部画面一次画完 ----
  const list = seats.flatMap(s => s.frames.map((f, j) => ({ s, f, j }))), N = list.length, geo = new THREE.PlaneGeometry(1, 1), a1 = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4), a2 = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3), a3 = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3), tint = new THREE.Color();
  geo.setAttribute('aA', a1); geo.setAttribute('aB', a2); geo.setAttribute('aC', a3); const clock = clockTex(), glass = new THREE.InstancedMesh(geo, screenMat(clock.tex), N), o = new THREE.Object3D(); glass.frustumCulled = false; glass.name = 'screens'; root.add(glass);
  const spill = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ map: soft(0), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }), N); spill.frustumCulled = false; spill.renderOrder = 2; root.add(spill);     // 屏幕照在桌面上的光
  list.forEach(({ s, f, j }, n) => {
    glass.setMatrixAt(n, new THREE.Matrix4().copy(f.m).scale(new THREE.Vector3(f.w, f.h, 1))); a2.setXYZ(n, f.w * 100, f.h * 100, f.tablet ? 2 : f.first ? 0 : 1); tint.set(CREW[s.who].tint); a3.setXYZ(n, tint.r, tint.g, tint.b); a1.setXYZW(n, 0, s.who * 3.7 + j * 1.3, 0, 0);
    const w = new THREE.Vector3(0, 0, 0.15).applyMatrix4(new THREE.Matrix4().makeRotationY(s.ry + f.ry)).add(new THREE.Vector3().setFromMatrixPosition(f.m)); o.position.set(w.x, s.deskY + (f.lap ? 0.019 : 0.0045), w.z); o.rotation.set(0, s.ry + f.ry, 0); o.scale.set(f.w * 1.5, 1, f.tablet ? 0.001 : 0.42); o.updateMatrix(); spill.setMatrixAt(n, o.matrix); spill.setColorAt(n, tint.setRGB(0, 0, 0));
  });
  const LIGHT = ['#000000', '#2A3552', '#FFF1DC', '#CFE2FA', '#39456F', '#1D2747', '#8F86D0', '#FFAA5C', '#6FD9B0', '#E0566F', '#8A92A2', '#B9B2C8', '#F6E6DA']; let dirty = true, lit = -1;
  const view = (m, f, s) => { const seed = s.who % 2; if (f.tablet) return m === 0 ? 1 : m === 1 || m > 6 ? m : 12; if (f.first) return m; if (P0(s) === 'pen' && m > 1 && m < 7) return 11; return { 2: 11, 3: 2, 4: seed ? 5 : 2, 5: 4, 6: 2 }[m] ?? m; };        // 第二块屏放跟着的东西：写代码的开着终端或文档，画图的开着参考图
  const P0 = s => s.key, paint = () => { list.forEach(({ s, f }, n) => a1.setXYZW(n, view(s.mode || s.lock, f, s), s.who * 3.7 + s.seed + (f.first ? 0 : 5.3), s.since ?? 0, 0)); a1.needsUpdate = true; dirty = true; };
  const rest = rng(77); for (const s of seats) s.lock = rest() < 0.42 ? 1 : 0; paint();                                    // lock：没人的时候这台停在锁屏上，不是全黑；mode 只记有人时在干什么

  // 软影子：家具的不动，椅子的跟着走
  const shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ color: '#2a1c33', alphaMap: soft(1), transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), blobs.length + seats.length); shade.frustumCulled = false; shade.renderOrder = 1; root.add(shade);
  const drop = (n, [x, y, z, w, d, ry]) => { o.position.set(x, y + 0.005, z); o.rotation.set(0, ry, 0); o.scale.set(w * 1.35, 1, d * 1.35); o.updateMatrix(); shade.setMatrixAt(n, o.matrix); shade.instanceMatrix.needsUpdate = true; }; blobs.forEach((b, n) => drop(n, b));
  function place(s) { const q = s.k * 0.42, p = s.chair.position; p.set(s.seat.x - Math.sin(s.ry) * q, s.y, s.seat.z - Math.cos(s.ry) * q); s.chair.rotation.y = s.ry + s.a; s.legs.position.copy(p); s.solid.x = p.x; s.solid.z = p.z; }
  const chairShade = s => drop(blobs.length + s.i, [s.chair.position.x, s.y, s.chair.position.z, 0.62, 0.62, s.ry]); seats.forEach(chairShade);

  const MODE = { off: 0, idle: 1, read: 2, search: 3, write: 4, run: 5, think: 6, wait: 7, done: 8, fail: 9, stop: 10 }, mat = glass.material.uniforms;
  return {
    seats, travel: 0.42,                                       // travel：pull 1 等于往后拉多少米
    // 他的屏幕在干什么：off idle read search write run think wait done fail stop。seed 换一份内容；没人坐的时候只该是 off 或 idle
    screen(i, mode, { seed = 0 } = {}) { const s = seats[i], m = MODE[mode] ?? 0; if (s.mode === m && s.seed === seed) return; if (s.mode !== m) s.since = W.t; s.mode = m; s.seed = seed; paint(); },
    chair(i, pull, turn = 0) { seats[i].pull = pull; seats[i].turn = turn; },             // pull 0 坐好、1 拉开；turn 转多少（弧度，正数往 +x 那侧转）
    rest(i) { const s = seats[i]; s.pull = s.rest.pull; s.turn = s.rest.turn; },            // 人走了，椅子停成这个座位平时的样子
    sit(i, out = {}) { const s = seats[i], p = s.chair.position; out.x = p.x; out.y = s.seatY; out.z = p.z; out.ry = s.chair.rotation.y; return out; },     // 坐垫顶面现在在哪、朝哪
    update(dt) {
      for (const s of seats) { if (Math.abs(s.k - s.pull) + Math.abs(s.a - s.turn) < 1e-4) continue; s.k = damp(s.k, s.pull, 7, dt); s.a = damp(s.a, s.turn, 7, dt); place(s); chairShade(s); }
      mat.uT.value = W.t; mat.uGain.value = numByTime(0.96, 0.95, 0.9); mat.uWin.value.setRGB(0.62, 0.8, 1).multiplyScalar(numByTime(1.9, 0.75, 0.05)); mat.uLamp.value = numByTime(1.5, 1.5, 1.3); mat.uWall.value = numByTime(0.85, 0.55, 0.3); clock.tick();
      const k2 = numByTime(0.035, 0.09, 0.2); if (dirty || Math.abs(k2 - lit) > 0.002) { dirty = false; lit = k2; list.forEach(({ f }, n) => spill.setColorAt(n, tint.set(LIGHT[a1.getX(n)] ?? '#000000').multiplyScalar(f.tablet ? 0 : k2))); spill.instanceColor.needsUpdate = true; }
    },
  };
}

// 屏上的一点（横、竖、离屏面多远）落在桌子局部的哪儿：线从壳上的插头接出来，差一截就看见断头
const onto = f => { const c = Math.cos(f.ry), n = Math.sin(f.ry), a = Math.cos(f.rx), b = Math.sin(f.rx); return (x, v, d) => { const z = f.cz + v * b + d * a; return [f.x + x * c + z * n, f.cy + v * a - d * b, f.z - x * n + z * c]; }; };
// ---- 显示器：前框、后壳、散热缝、接口、支架、底座、两根线 ----
function monitor(k, f, g, q, port, D, side) {
  const { w, h } = f, c = g.mon, dark = c === DARK, stand = dark ? '#4B5568' : c, tall = h > w, hb = h * (tall ? 0.6 : 0.72), y = f.cy - hb * 0.4 - 0.015, tie = Math.min(0.095, y - 0.05);        // hb 后壳多高，y 插头底，tie 理线扎在哪儿
  k.at(f.x, 0, f.z, f.ry, () => {
    k.at(0, f.cy, f.cz, 0, () => {
      k.plate(w + 0.014, h + 0.022, 0.009, 0.006, '#262C3B', 0, -0.004, -0.0048, { m: 'satin', bev: 0.0015, curve: 4 }); k.plate(w + 0.016, h + 0.024, 0.012, 0.007, c, 0, -0.004, -0.0125, { m: 'satin', bev: 0.003, curve: 4 });
      const bw = w * (tall ? 0.86 : 0.7), bh = hb; k.box(bw, bh, 0.03, c, 0, 0.005, -0.03, { m: 'satin', r: 0.012, seg: 2 });
      const back = (n, a, b, x, y, o) => S.tile(k, n, a, b, x, y, -0.0453, { ink: true, ry: PI, ...o }), slot = { tint: dark ? '#181D2C' : '#8E97A8' }; if (f.vent === 1) for (const e of [-1, 1]) back('monvent', bh * 0.66, 0.015, e * (bw / 2 - 0.017), bh * 0.08, { ...slot, rz: PI / 2 }); else back('monvent', bw * (f.vent ? 0.5 : 0.84), 0.019, 0, bh * 0.39, slot);          // 散热孔：三种开法，挨着的两台不一样
      k.box(bw - 0.03, 0.0012, 0.0008, dark ? '#262C3B' : '#AEB5C0', 0, -bh * 0.29, -0.0451, { r: 0, cast: false });
      k.box(0.11, 0.11, 0.008, dark ? '#4B5568' : mix(c, '#8E96A3', 0.25), 0, 0, -0.047, { m: 'satin', r: 0.003 }); for (const a of [-1, 1]) for (const b of [-1, 1]) k.cyl(0.0035, 0.0035, 0.002, '#8E96A3', a * 0.042, b * 0.042, -0.0515, { m: 'steel', n: 8, rx: PI / 2, cast: false });
      back('monport', 0.092, 0.019, -0.077, -bh * 0.4); for (const x of [-0.044, -0.069]) k.box(0.0135, 0.019, 0.0085, '#4B5568', x, -bh * 0.4 - 0.006, -0.0485, { m: 'satin', r: 0.002 }); k.box(0.006, 0.002, 0.001, '#8FC3E8', w / 2 - 0.02, -h / 2 - 0.0085, 0.0002, { m: 'glow', r: 0 });
    }, { rx: f.rx });
    if (g.foot !== 'arm') {
      const z = -0.066, top = f.cy + 0.03; k.box(0.05, top - 0.008, 0.016, stand, 0, top / 2 + 0.006, z, { m: 'satin', r: 0.005 }); k.box(0.062, 0.05, 0.022, stand, 0, f.cy, z + 0.008, { m: 'satin', r: 0.006 }); k.ring(0.013, 0.003, dark ? '#59657C' : '#AEB5C0', 0, tie, z - 0.0085, { m: 'satin', k: 5, n: 16 });        // 立柱上留个理线的圈
      if (g.foot === 'round') k.cyl(0.098, 0.102, 0.009, stand, 0, 0.0045, z + 0.022, { m: 'satin', n: 32 }); else if (g.foot === 'plate') k.top(0.22, 0.17, 0.009, 0.014, stand, 0, 0.0045, z + 0.026, { m: 'satin', bev: 0.002 }); else for (const e of [-1, 1]) bar(k, [e * 0.01, 0.008, z - 0.012], [e * 0.118, 0.006, z + 0.115], 0.026, 0.011, stand);
    }
  });
  const at = onto(f);
  k.at(f.x, 0, f.z, f.ry, () => k.at(0, f.cy, f.cz, 0, () => k.at(0, 0, -0.0455, PI, () => {       // 屏背对着过道的人：资产标签人人都有，有几个人还贴了便签
    const bw = w * (tall ? 0.27 : 0.28); k.box(0.05, 0.026, 0.0006, '#FBFAF6', bw, -h * 0.24, 0.0004, { r: 0, cast: false }); S.tile(k, 'bars', 0.038, 0.016, bw, -h * 0.24, 0.0011, { ink: true, tint: '#59657C' });
    for (const [x, y, a, c2, hand] of f.notes) S.stick(k, x, y, a, { c: c2, art: hand });
  }), { rx: f.rx }));
  if (g.foot === 'arm') {                                                   // 支架臂：夹在后沿，两节，末端接屏背
    const b = [f.x + 0.16 * side, 0, D.d / 2 - 0.035], e = [f.x + 0.08 * side, f.cy, D.d / 2 - 0.02], m = at(0, 0, -0.052); k.box(0.07, 0.014, 0.08, c, b[0], 0.007, b[2], { m: 'satin', r: 0.004 }); k.box(0.05, 0.012, 0.06, c, b[0], -0.032, b[2], { m: 'satin', r: 0.003 }); k.cyl(0.0165, 0.0165, f.cy - 0.03, c, b[0], (f.cy - 0.03) / 2 + 0.01, b[2], { m: 'steel', n: 16 });
    bar(k, [b[0], f.cy - 0.03, b[2]], [e[0], f.cy, e[2]], 0.03, 0.024, c); bar(k, e, m, 0.03, 0.026, c); k.cyl(0.019, 0.019, 0.05, '#AEB5C0', e[0], f.cy, e[2], { m: 'steel', n: 16 });
  }
  // 两根线从插头垂下来，在立柱后面用魔术贴扎成一束，再进线孔
  const on = (x, y, z) => at(x, y - f.cy, z), arm = g.foot === 'arm', T = arm ? [f.x + 0.16 * side, tie, D.d / 2 - 0.013] : on(0, tie, -0.086); for (const [i, c2] of [DARK, '#59657C'].entries()) {
    const x = -0.044 - i * 0.025, e = (i - 0.5) * 0.006, a = on(x * 0.97, y - 0.016, -0.05), d = [T[0] + e, tie, T[2]], m = arm ? [T[0] * 0.55 + a[0] * 0.45, y - 0.045 - i * 0.008, T[2] * 0.6 + a[2] * 0.4] : on(x * 0.55, y - 0.036, -0.066);
    S.cable(k, [on(x, y, -0.0485), a, m, d, [d[0] * 0.6 + port.x * 0.4, Math.min(0.03, tie * 0.4), d[2] * 0.6 + port.z * 0.4], [port.x + e * 2, 0.003, port.z + e]], c2, 0.0028, { len: 32 });
  }
  k.at(T[0], tie, T[2], arm ? 0 : f.ry, () => { k.box(0.017, 0.017, 0.012, '#8E96A3', 0, 0, 0, { m: 'cloth', r: 0.004 }); k.box(0.012, 0.0165, 0.0018, '#8E96A3', 0.012, -0.001, arm ? 0.004 : -0.004, { m: 'cloth', r: 0, ry: arm ? -0.5 : 0.5 }); });
}
// ---- 笔记本：底壳、键盘区、触摸板、翻开的盖子（背面朝着走道，贴几张贴纸）----
function laptop(k, f, g, q, port) {
  const w = f.w + 0.018, d = 0.222, c = g.mon === DARK || !g.kb ? '#C4C9D2' : '#D5D9E0';
  k.at(f.x, 0, f.z, f.ry, () => {
    k.top(w, d, 0.0125, 0.012, c, 0, 0.0082, d / 2 + 0.003, { m: 'satin', bev: 0.0025 }); S.flat(k, g.kb ? 'lapkb2' : 'lapkb', 0.278, 0.1, 0, 0.0149, 0.075); k.box(0.115, 0.0004, 0.068, mix(c, '#8E96A3', 0.18), 0, 0.0147, 0.173, { m: 'satin', r: 0, cast: false }); k.cyl(0.0055, 0.0055, w * 0.82, '#59657C', 0, 0.0135, 0.0, { m: 'satin', n: 10, rz: PI / 2 });
    for (const a of [-1, 1]) for (const b of [0.03, 0.2]) k.cyl(0.006, 0.006, 0.003, DARK, a * w * 0.42, 0.001, b, { n: 8, cast: false });
    for (let i = 0; i < 2; i++) k.box(0.0008, 0.0035, 0.01, '#262C3B', w / 2 + 0.0002, 0.008, 0.05 + i * 0.02, { r: 0, cast: false });
    k.at(0, f.cy, f.cz, 0, () => {
      k.plate(w, f.h + 0.021, 0.0025, 0.01, '#262C3B', 0, 0.0015, -0.001, { m: 'satin', bev: 0.0008, curve: 4 }); k.plate(w, f.h + 0.021, 0.0042, 0.01, c, 0, 0.0015, -0.0043, { m: 'satin', bev: 0.0014, curve: 4 }); k.cyl(0.0015, 0.0015, 0.0006, '#4B5568', 0, f.h / 2 + 0.006, 0.0004, { n: 8, rx: PI / 2, cast: false });
      const n = g.stickers ?? 0, order = [0, 1, 2, 3, 4, 5].map(i => (i * (f.vent === 1 ? 5 : 1) + f.who) % 6); k.at(0, 0, -0.0067, PI, () => { for (let i = 0; i < n; i++) { const z = 0.05 + q() * 0.018; S.tile(k, 'st' + order[i], z, z, (f.who % 2 ? -1 : 1) * [-0.1, 0.09, -0.04, 0.03, 0.105][i] + (q() - 0.5) * 0.03, (f.who % 3 ? 1 : -1) * [0.045, -0.03, -0.05, 0.05, 0.055][i] + (q() - 0.5) * 0.02, 0.0001 + i * 0.0001, { ink: true, rz: (q() - 0.5) * 0.8 }); } });
    }, { rx: f.rx });
  });
  const c1 = Math.cos(f.ry), s1 = Math.sin(f.ry), at = (x, z, y = 0.003) => [f.x + x * c1 + z * s1, y, f.z - x * s1 + z * c1], e = Math.sign(port.x - f.x) * Math.sign(c1) || 1, W2 = w / 2, col = g.mon === DARK ? DARK : '#F4F6F8', a = at(e * (W2 + 0.045), 0.045), b = at(e * (W2 + 0.066), 0.0);
  k.at(f.x, 0, f.z, f.ry, () => k.box(0.018, 0.0065, 0.011, col, e * (W2 + 0.008), 0.0085, 0.06, { m: 'satin', r: 0.002 })); S.cable(k, [at(e * (W2 + 0.015), 0.06, 0.0085), at(e * (W2 + 0.027), 0.059, 0.0065), a, b, [b[0] * 0.55 + port.x * 0.45 + Math.sign(port.x - b[0]) * -0.012, 0.003, b[2] * 0.42 + port.z * 0.58], [port.x - Math.sign(port.x - b[0]) * 0.022, 0.0035, port.z - 0.012], [port.x, 0.001, port.z]], col, 0.0024, { len: 40 });
}
// ---- 数位屏：斜放在架子上，右手边一支笔 ----
function tablet(k, f, g, q, port) {
  const w = f.w + 0.07, h = f.h + 0.045; k.at(f.x, 0, f.z, f.ry, () => {
    k.at(0, f.cy, f.cz, 0, () => { k.plate(w, h, 0.012, 0.014, DARK, 0, 0, -0.0062, { m: 'satin', bev: 0.003 }); for (let i = 0; i < 5; i++) k.box(0.009, 0.018, 0.002, '#59657C', -w / 2 + 0.014, 0.05 - i * 0.025, 0.0006, { m: 'satin', r: 0.0008, cast: false }); }, { rx: f.rx });
    // 折叠架：两条铝臂托着背，前头一个小钩兜住下沿，后腿撑在贴桌的底杆上
    const cs = Math.cos(f.rx), sn = Math.sin(f.rx), leg = [f.cy + h * 0.2 * cs + 0.019 * sn, h * 0.2 * sn - 0.019 * cs];
    for (const e of [-1, 1]) { k.at(0, f.cy, f.cz, 0, () => { k.box(0.024, h * 0.86, 0.005, ALU, e * 0.13, -h * 0.07 - 0.003, -0.0165, { m: 'steel', r: 0.0015 }); k.box(0.024, 0.004, 0.019, ALU, e * 0.13, -h / 2 - 0.003, -0.0095, { m: 'steel', r: 0.0012 }); k.box(0.024, 0.008, 0.003, '#59657C', e * 0.13, -h / 2 + 0.0005, 0.0008, { m: 'satin', r: 0.001 }); }, { rx: f.rx }); k.box(0.024, 0.005, 0.25, ALU, e * 0.13, 0.0045, 0.008, { m: 'steel', r: 0.0015 }); bar(k, [e * 0.13, 0.006, -0.108], [e * 0.13, ...leg], 0.018, 0.006, ALU, { m: 'steel' }); for (const z of [-0.1, 0.12]) k.cyl(0.009, 0.009, 0.0024, '#3A4152', e * 0.13, 0.0012, z, { n: 10, cast: false }); }
    k.cyl(0.004, 0.004, 0.284, ALU, 0, leg[0], leg[1], { m: 'steel', n: 8, rz: PI / 2 });
  });
  // 线插在上沿背后，弯下来贴着屏的后沿走，颜料盒和马克笔在另一头
  const on = onto(f), e = Math.sign(port.x), x = e * 0.12 * Math.sign(Math.cos(f.ry)), z = on(x, h / 2, 0)[2]; k.at(f.x, 0, f.z, f.ry, () => k.at(0, f.cy, f.cz, 0, () => k.box(0.012, 0.022, 0.0075, '#4B5568', x, h / 2 + 0.009, -0.0065, { m: 'satin', r: 0.002 }), { rx: f.rx }));
  S.cable(k, [on(x, h / 2 + 0.018, -0.0065), on(x, h / 2 + 0.034, -0.01), [f.x + e * 0.132, 0.05, z + 0.047], [f.x + e * 0.168, 0.004, z + 0.056], [(f.x + port.x) / 2 + e * 0.09, 0.003, z * 0.45 + port.z * 0.55], [port.x - e * 0.015, 0.0035, port.z - 0.022], [port.x, 0.001, port.z]], DARK, 0.0026, { len: 40 });
}
// ---- 键盘、鼠标、垫子。人坐在 -z，右手是 -x。键盘在世界里的位置写进 s.keys，小助手的爪子敲在上面 ----
function input(k, s, g, P, q, port) {
  const lap = s.frames.find(f => f.lap), tab = s.frames.find(f => f.tablet), world = (x, y, z, ry, w, d, kind) => { const c = Math.cos(s.ry), n = Math.sin(s.ry); return { x: s.x + x * c + z * n, y: s.deskY + y, z: s.z - x * n + z * c, ry: s.ry + ry, w, d, kind }; };
  const kind = g.kb?.kind, [kw, kd] = kind ? KB[kind] : [0, 0], skew = (q() - 0.5) * 0.09; let kx = kind === 'full' ? 0.035 : 0, kz = lap ? -0.256 : -0.215, mx, mz = -0.225;
  if (tab) { const o = W.layout.desk.w / 2; kx = -(o - 0.175) * s.side; kz = -0.13; s.keys = world(tab.x, 0.06, tab.z - 0.05, 0, tab.w, tab.h, 'tablet'); mx = -(o - 0.085) * s.side; mz = 0.06; }       // 桌子窄了跟着往里收
  else if (!g.kb) { s.keys = world(lap.x, 0.017, lap.z - 0.08, lap.ry - PI, 0.278, 0.1, 'laptop'); kx = lap.x; kz = lap.z - 0.12; mx = lap.x - 0.268; mz = -0.13; }
  else mx = kx - kw / 2 - (kind === 'full' ? 0.065 : 0.075);
  let y = 0; if (g.pad) {
    const big = g.pad[0] > 0.5, [w, d, c] = g.pad, x = big ? Math.max(-0.66 + w / 2, (kx + mx) / 2 - 0.02) : mx, z = big ? -0.2 : mz + 0.005, ry = (q() - 0.5) * (big ? 0.012 : 0.12); y = 0.0035;
    k.top(w, d, 0.003, big ? 0.012 : 0.016, c, x, 0.0016, z, { m: 'cloth', bev: 0.0008, ry, curve: 4 }); if (g.art) S.flat(k, g.art, w - 0.012, d - 0.012, x, 0.0036, z, PI + ry); s.keep.push([x - w / 2, x + w / 2, z - d / 2, z + d / 2]);
  }
  if (g.kb) { if (tab) S.keyboard(k, kx, kz, PI + 0.34 * s.side, { ...g.kb, s: 0.86 }); else { S.keyboard(k, kx, kz, PI + skew, { ...g.kb, y: g.pad?.[0] > 0.5 ? y : 0 }); s.keys = world(kx, g.kb.low ? 0.013 : 0.027, kz, skew, kw, kd, 'keys'); } s.keep.push([kx - kw / 2, kx + kw / 2, kz - kd / 2, kz + kd / 2]); if (!g.kb.low && !tab) S.cable(k, [[kx + 0.05, 0.012 + y, kz + kd / 2 - 0.004], [kx + 0.056, 0.006 + y, kz + kd / 2 + 0.02], ...(g.pad?.[0] > 0.5 ? [[kx + 0.075, 0.003 + y, -0.2 + g.pad[1] / 2]] : []), [kx + 0.2 * Math.sign(port.x), 0.003, lap ? 0.0 : 0.06], [port.x - 0.02, 0.003, 0.24], [port.x, 0.004, port.z]], g.kb.acc, 0.002); }
  S.mouse(k, mx, mz, PI + (q() - 0.5) * 0.3, { c: g.mouse, y }); s.keep.push([mx - 0.045, mx + 0.045, mz - 0.07, mz + 0.07]); s.mouse = { x: mx, z: mz }; s.kb = { x: kx, z: kz, w: kw || 0.3, d: kd || 0.2 };
}
// 主机后头插着的三样 [横, 高, 插头宽, 高, 线色]，位置照着 pcback 那张画：接口板上一根、显卡上一根、电源口一根
const JACKS = [[-0.0585, 0.373, 0.015, 0.0075, '#59657C'], [-0.0585, 0.266, 0.019, 0.0085, DARK], [0.0465, 0.13, 0.028, 0.02, DARK]];
// ---- 桌下：小柜、主机、垃圾桶、垂到地上的线 ----
function under(k, s, g, q, off, D, ty, tz, cx) {
  const y = s.floor, c = q() < 0.55 ? '#EEF0F3' : q() < 0.5 ? '#D3D9E1' : '#E6E1D8', open = q() < 0.4 ? (q() < 0.5 ? 1 : 2) : -1, ajar = q() < 0.5 ? 0 : 1, w = 0.39, h = 0.57, d = 0.52, half = D.w / 2;
  if (!NOPED.has(s.key)) k.at(s.ped.x, y + 0.035, s.ped.z, PI + (q() - 0.5) * 0.05, () => {                 // 三抽小柜，抽屉朝着人
    k.box(w, h, d, c, 0, h / 2, 0, { m: 'satin', r: 0.006 }); k.box(w - 0.012, h - 0.016, 0.004, GAP, 0, h / 2, d / 2, { r: 0 }); const hs = [0.135, 0.135, 0.272]; let yy = h - 0.008;
    hs.forEach((v, i) => { yy -= v; const o = i === open ? 0.045 : open < 0 && i === ajar ? 0.014 : 0, Y = yy + v / 2; k.box(w - 0.014, v - 0.007, 0.016, c, 0, Y - 0.0015, d / 2 + 0.008 + o, { m: 'satin', r: 0.0025 }); k.box(0.12, 0.012, 0.004, '#969EAC', 0, yy + v - 0.013, d / 2 + 0.0155 + o, { m: 'satin', r: 0.001 }); if (o) { for (const e of [-1, 1]) k.box(0.002, v - 0.03, 0.05, '#C9CED6', e * (w / 2 - 0.014), Y - 0.008, d / 2 - 0.018 + o, { r: 0 }); k.box(w - 0.03, 0.002, 0.05, '#FBFAF6', 0, Y + v * 0.2, d / 2 - 0.018 + o, { r: 0 }); } });
    k.cyl(0.006, 0.006, 0.003, ALU, w / 2 - 0.035, h - 0.035, d / 2 + 0.0165, { m: 'metal', n: 12, rx: PI / 2 }); if (q() < 0.5) S.tile(k, 'st' + Math.floor(q() * 6), 0.045, 0.045, -0.1 + q() * 0.06, h - 0.22, d / 2 + 0.0168, { ink: true, rz: (q() - 0.5) * 0.6 });
    for (const a of [-1, 1]) for (const b of [-1, 1]) { k.cyl(0.016, 0.016, 0.014, DARK, a * 0.15, -0.019, b * 0.2, { m: 'satin', n: 12, rz: PI / 2 }); k.box(0.02, 0.012, 0.024, '#8E96A3', a * 0.15, -0.004, b * 0.2, { r: 0.002 }); }
  });
  const X = off * (half - 0.125), bare = NOPED.has(s.key); if (g.pc) {     // 主机，垫在小车上，脸朝着人
    const pc = g.pc, dk = pc === DARK; k.at(X, y, 0.04, PI, () => {
      k.box(0.21, 0.014, 0.4, '#59657C', 0, 0.042, 0, { m: 'satin', r: 0.004 }); for (const a of [-1, 1]) for (const b of [-1, 1]) k.cyl(0.017, 0.017, 0.015, DARK, a * 0.08, 0.017, b * 0.16, { m: 'satin', n: 12, rz: PI / 2 });
      k.box(0.19, 0.39, 0.38, pc, 0, 0.246, 0, { m: 'satin', r: 0.007 }); k.box(0.165, 0.3, 0.004, dk ? '#2B3246' : '#DDE1E7', 0, 0.215, 0.1905, { m: 'satin', r: 0.0015 }); for (let i = 0; i < 9; i++) k.box(0.14, 0.004, 0.002, dk ? '#1C2233' : '#9BA3B2', 0, 0.1 + i * 0.028, 0.1928, { r: 0, cast: false }); k.cyl(0.008, 0.008, 0.003, ALU, 0.06, 0.405, 0.191, { m: 'metal', n: 14, rx: PI / 2 }); k.box(0.02, 0.0025, 0.002, '#8FC3E8', 0.03, 0.405, 0.1905, { m: 'glow', r: 0 }); for (let i = 0; i < 2; i++) k.box(0.012, 0.005, 0.002, '#262C3B', -0.03 - i * 0.02, 0.405, 0.1905, { r: 0, cast: false });
      S.tile(k, 'pcback', 0.178, 0.366, 0, 0.246, -0.1905, { ry: PI, tint: dk ? '#8D95A8' : '#fff' }); k.box(0.1912, 0.378, 0.0012, dk ? '#262C3B' : '#AEB5C0', 0, 0.246, -0.172, { r: 0, cast: false }); for (const e of [-1, 1]) for (const v of [0.12, 0.372]) k.cyl(0.0055, 0.0055, 0.005, '#C9CED6', e * 0.088, v, -0.1925, { m: 'steel', n: 8, rx: PI / 2, cast: false });
      const rim = dk ? '#59657C' : '#C9CED6', ring = r => k.tube(Array.from({ length: 21 }, (_, i) => [-0.0282 + Math.cos(i * TAU / 20) * r, 0.351 + Math.sin(i * TAU / 20) * r, -0.1925]), 0.0017, rim, { m: 'steel', n: 4, len: 20 });
      for (const r of [0.049, 0.033, 0.017]) ring(r); for (const a of [0.79, 2.36]) k.box(0.1, 0.003, 0.0016, rim, -0.0282, 0.351, -0.1938, { m: 'steel', r: 0, rz: a, cast: false }); for (let i = 1; i < 6; i++) k.box(0.112, 0.0118, 0.0022, rim, 0.0183, 0.2665 - i * 0.01676, -0.1914, { m: 'steel', r: 0.0008, cast: false });      // 贴着走过去也看得出是铁丝罩和一片片挡板
    });
    JACKS.forEach(([a, b, jw, jh, c], i) => { const x = X + a, v = y + b, m = X + a * 0.4 - off * (0.02 + i * 0.012); k.box(jw, jh, 0.026, '#4B5568', x, v, 0.243, { m: 'satin', r: 0.002 }); S.cable(k, [[x, v, 0.254], [x, v - 0.004, 0.276], [x + (m - x) * 0.3, v - 0.012 + i * 0.012, 0.298], [m, y + 0.42 + i * 0.01, 0.302], [X - off * (0.06 + i * 0.024), ty + 0.02, 0.318], [X - off * (0.08 + i * 0.024), ty + 0.082, 0.3], [X - off * (0.09 + i * 0.024), ty + 0.03, tz + 0.02]], c, i === 2 ? 0.0038 : 0.003, { len: 26 }); });
  } else S.bin(k, s.key === 'camera' ? -off * 0.44 : off * (half - 0.1), s.key === 'gym' ? -0.12 : -0.02, 0, { y, flat: true, c: q() < 0.5 ? '#DDD6C9' : '#C6CDD7', seed: s.who + 3, cups: s.key === 'coffee' });
  if (g.pc && s.key !== 'pen') S.bin(k, bare ? -off * 0.45 : X - off * 0.235, 0.08, 0, { y, flat: !bare, c: q() < 0.5 ? '#C6CDD7' : '#DDD6C9', bag: s.key !== 'plain', seed: s.who + 1, cups: s.key === 'music' });
  // 主线从线槽落到地上，扎了两道
  const bx = cx - off * 0.06; for (const e of [-1, 0, 1]) S.cable(k, [[bx + e * 0.012, ty + 0.006, tz], [bx + e * 0.008, ty - 0.12, tz + 0.012], [bx + e * 0.007 + 0.02, (y + ty) / 2, tz - 0.012], [bx + e * 0.008, y + 0.05, tz + 0.008], [bx + e * 0.012, y + 0.012, tz + 0.01]], [DARK, '#E3E6EA', '#59657C'][e + 1], 0.0042); for (const v of [0.34, 0.66]) k.box(0.034, 0.014, 0.016, '#8E96A3', bx + 0.012, y + (ty - y) * v, tz, { m: 'cloth', r: 0.004 }); k.box(0.12, 0.012, 0.12, '#8E96A3', bx, y + 0.006, tz + 0.01, { m: 'steel', r: 0.004 });
}
// ---- 桌子两头：靠过道的那一侧不能光着，夹个挂钩挂上包或耳机。x 桌沿，kind 0 布袋 1 耳机 2 伞 ----
function flank(k, s, e, x, kind) {
  const z = -0.1, X = x + e * 0.02; if (kind === 1 && s.key === 'music') kind = 0;
  k.box(0.05, 0.004, 0.034, '#8E96A3', x - e * 0.02, 0.002, z, { m: 'steel', r: 0.001 }); k.box(0.004, 0.036, 0.034, '#8E96A3', x + e * 0.003, -0.014, z, { m: 'steel', r: 0.001 }); k.tube([[x + e * 0.004, -0.024, z], [x + e * 0.012, -0.04, z], [x + e * 0.03, -0.042, z], [x + e * 0.04, -0.026, z]], 0.0035, '#8E96A3', { m: 'steel', n: 6, len: 8 });
  if (kind === 0) S.tote(k, X + e * 0.03, z, PI / 2 + e * 0.05, { y: -0.4, s: 0.9, st: s.who % 6, c: ['#E6DCC8', '#A9B4C2', '#B9C2AE', '#D3C2B4'][s.who % 4] });
  else if (kind === 1) k.at(X, -0.125, z, PI / 2, () => S.headphones(k, 0, 0, 0, { flat: true, c: '#7A8498', c2: '#4B5568', s: 0.9 }), { rx: PI / 2 - 0.05 });
  else { k.cyl(0.02, 0.009, 0.46, '#6F7F96', X + e * 0.012, -0.34, z, { m: 'cloth', n: 9 }); k.cyl(0.0035, 0.0025, 0.05, '#C9CED6', X + e * 0.012, -0.59, z, { m: 'steel', n: 6 }); k.tube([[X + e * 0.012, -0.11, z], [X + e * 0.012, -0.05, z], [X + e * 0.012, -0.034, z + 0.02], [X + e * 0.012, -0.05, z + 0.04], [X + e * 0.012, -0.07, z + 0.04]], 0.007, '#8A6A50', { m: 'satin', n: 7, len: 14 }); }
}
// ---- 面对面两排之间的走线槽：钢板折的浅色浅槽，沿口比台面低，只是一条分界线，不挡人。y=0 是台面
// 槽两张桌子合一段（编号小的那张搭），插座和从桌沿垂下去的线各管各的半边 ----
function trough(k, t, mate, next, gap, D, port) {
  const z0 = D.d / 2, zc = z0 + gap / 2, deep = -0.043;
  if (t.i < mate.i) {
    const x0 = -D.w / 2 + (next[0] ? 0 : 0.012), x1 = D.w / 2 - (next[1] ? 0 : 0.012), cx = (x0 + x1) / 2;
    k.box(x1 - x0, 0.003, gap, '#8A93A5', cx, deep, zc, { m: 'satin', r: 0 }); for (const e of [-1, 1]) k.box(x1 - x0, 0.037, 0.003, '#E9ECF0', cx, -0.0235, zc + e * (gap / 2 - 0.0015), { m: 'satin', r: 0 });
    [x0, x1].forEach((x, n) => { if (!next[n]) k.box(0.004, 0.039, gap + 0.004, '#E9ECF0', x, -0.0235, zc, { m: 'satin', r: 0.0015 }); });      // 岛的两头封口
  }
  const x = port.x * 0.3 + 0.24, px = x - 0.046;                                  // 两边的插座在各自右手边错开，不会撞到一起
  k.box(0.17, 0.02, 0.05, '#FBFAF6', x, deep + 0.0115, zc, { m: 'satin', r: 0.004 });
  for (const i of [0, 1, 2]) k.box(0.03, 0.001, 0.03, '#8E96A3', x + (i - 1) * 0.046, deep + 0.022, zc, { r: 0, cast: false });
  k.box(0.028, 0.017, 0.028, t.i % 2 ? '#3A4152' : '#E3E6EA', px, deep + 0.0295, zc, { m: 'satin', r: 0.004 });          // 插头
  S.cable(k, [[port.x + 0.008, 0.001, port.z], [port.x + 0.03, 0.0045, z0 - 0.016], [port.x * 0.6 + px * 0.4, 0.0035, z0 + 0.004], [port.x * 0.35 + px * 0.65, -0.012, z0 + 0.018], [px, deep + 0.037, zc]], t.i % 2 ? DARK : '#E3E6EA', 0.0032, { len: 28 });
}
// ---- 座位号：桌子前沿一块小牌；背对背的贴在桌角 ----
function tag(k, t, mate, D) {
  const x = -t.side * (D.w / 2 - 0.1); if (mate) { k.box(0.05, 0.002, 0.03, '#FBFAF6', x, 0.001, D.d / 2 - 0.026, { m: 'satin', r: 0.0008 }); S.flat(k, 'no' + (t.i + 1), 0.036, 0.0225, x, 0.0024, D.d / 2 - 0.026, PI, { ink: true, tint: '#59657C' }); return; }
  k.box(0.056, 0.02, 0.003, '#FBFAF6', x, -0.0125, D.d / 2 + 0.0015, { m: 'satin', r: 0.001 }); S.tile(k, 'no' + (t.i + 1), 0.03, 0.0187, x, -0.0125, D.d / 2 + 0.0034, { ink: true, tint: '#59657C' });
}

// ---- 椅子 ----
let _net, _fab;
const net = () => _net ??= (() => { const t = canvasTex(64, 64, (g, w) => { g.clearRect(0, 0, w, w); g.fillStyle = 'rgba(255,255,255,.4)'; g.fillRect(0, 0, w, w); g.strokeStyle = '#fff'; g.lineWidth = 8; for (let i = 0; i <= 4; i++) for (const o of [0, 1]) { g.beginPath(); for (let y = 0; y <= w; y += 4) g.lineTo(i * 16 + (o ? 1 : -1) * Math.cos(y / 32 * TAU) * 4, y); g.stroke(); } }).tex; t.wrapS = t.wrapT = THREE.RepeatWrapping; const m = new THREE.MeshStandardMaterial({ map: t, vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, transparent: true, depthWrite: false }); m.name = 'net'; return W.airy(m); })();        // 网布：半透，近看有孔
const fab = () => _fab ??= (() => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, bumpMap: surf('cloth').bumpMap, bumpScale: 0.6 }); m.name = 'fab'; return W.airy(m); })();     // 搭着的布，两面都看得见
const FOAM = 0.53, bz = (x, y) => -0.225 + x * x * 0.85 - y * 0.17 + 0.028 * Math.exp(-(((y - 0.15) / 0.09) ** 2));      // 椅背那张曲面：腰那里往前顶、往上往后仰、两边往前包
const loop = (w, y0, y1, r, dz = 0, n = 5) => { const s = roundShape(w, y1 - y0, r, -w / 2, y0), p = s.getPoints(n); p.pop(); const o = []; p.forEach((a, i) => { const b = p[(i + 1) % p.length], m = Math.max(1, Math.round(a.distanceTo(b) / 0.09)); for (let j = 0; j < m; j++) { const x = a.x + (b.x - a.x) * j / m, y = a.y + (b.y - a.y) * j / m; o.push([x, FOAM + y, bz(x, y) + dz]); } }); return o; };
// ease：行往上下两头挤，圆角才圆；要排网眼的不能用
const skinOf = (w, y0, y1, r, dz = 0, nu = 10, nv = 10, su = 1, sv = 1, puffy = 0, ease = 0) => sheet((u, v) => { if (ease) v = 0.5 - 0.5 * Math.cos(v * PI); const y = y0 + (y1 - y0) * v, e = Math.min(y - y0, y1 - y), hw = w / 2 - (e < r ? r - Math.sqrt(Math.max(0, r * r - (r - e) ** 2)) : 0), x = (u * 2 - 1) * hw; return [x, FOAM + y, bz(x, y) + dz + puffy * (Math.sin(u * PI) * Math.sin(v * PI)) ** 0.4]; }, nu, nv, su, sv);

function chairLegs(k, [, c]) {
  const metal = c === WHITE, col = metal ? ALU : DARK, m = metal ? 'steel' : 'satin'; k.cyl(0.03, 0.036, 0.05, col, 0, 0.098, 0, { m, n: 18 });
  for (let i = 0; i < 5; i++) k.at(0, 0, 0, i * TAU / 5, () => { k.put(new THREE.CylinderGeometry(0.0135, 0.024, 0.265, 10).rotateX(PI / 2), col, 0, 0.088, 0.155, { m, rx: 0.075, s: [1, 0.72, 1] }); k.cyl(0.006, 0.006, 0.03, '#8E96A3', 0, 0.066, 0.285, { m: 'steel', n: 8 }); k.at(0, 0, 0.285, i * 1.9, () => { for (const e of [-1, 1]) k.cyl(0.0265, 0.0265, 0.017, DARK, e * 0.0125, 0.0268, 0.012, { m: 'satin', n: 11, rz: PI / 2 }); k.put(new THREE.CylinderGeometry(0.0295, 0.0295, 0.046, 8, 1, false, -0.3, PI).rotateZ(PI / 2), metal ? '#AEB5C0' : '#4B5568', 0, 0.029, 0.012, { m: 'satin', rx: -PI / 2 }); }); });
  k.cyl(0.026, 0.026, 0.18, DARK, 0, 0.2, 0, { m: 'satin', n: 16 }); k.cyl(0.015, 0.015, 0.2, ALU, 0, 0.36, 0, { m: 'metal', n: 12 });
}
function chairBody(k, [style, c, n, arm, head, cushion], P, coat) {
  const dark = c === DARK, fr = dark ? '#4B5568' : c, soft = style === 'soft', y1 = style === 'hi' ? 0.55 : style === 'mid' ? 0.49 : 0.42, bw = style === 'hi' ? 0.46 : 0.44, y0 = soft ? 0.09 : 0.06, seatC = mix(n, dark ? '#3F475C' : '#FFFFFF', dark ? 0.45 : 0.15);
  // 底盘和坐垫
  k.box(0.17, 0.05, 0.24, DARK, 0, 0.445, -0.02, { m: 'satin', r: 0.012 }); k.tube([[-0.08, 0.45, 0.04], [-0.2, 0.452, 0.05], [-0.255, 0.448, 0.055]], 0.005, DARK, { m: 'satin', n: 6, len: 6 }); k.box(0.05, 0.007, 0.018, DARK, -0.265, 0.447, 0.056, { m: 'satin', r: 0.003 });
  k.top(0.47, 0.45, 0.018, 0.09, fr, 0, 0.474, 0.0, { m: 'satin', bev: 0.0045, curve: 5 }); k.top(0.49, 0.47, 0.058, 0.1, seatC, 0, 0.505, 0.005, { m: 'cloth', bev: 0.02, curve: 5 });
  // 椅背。软包的后壳往里收一圈、中间鼓出去，跟包边交得干脆，不磨出锯齿
  if (soft) { k.put(skinOf(bw, y0, y1, 0.09, 0.02, 10, 14, 3.6, 3, 0.012, 1), n, 0, 0, 0, { m: fab() }); k.put(skinOf(bw - 0.028, y0 + 0.014, y1 - 0.014, 0.076, -0.0132, 12, 16, 1, 1, -0.0075, 1), c, 0, 0, 0, { m: fab() }); k.tube(loop(bw, y0, y1, 0.09, 0), 0.02, mix(n, '#FFFFFF', 0.06), { m: 'cloth', n: 7, len: 54, closed: true }); }
  else {
    k.put(skinOf(bw - 0.01, y0, y1, 0.07, 0, 10, 12, bw / 0.022, (y1 - y0) / 0.022), n, 0, 0, 0, { m: net() }); k.tube(loop(bw, y0, y1, 0.07, 0, 4), 0.0115, fr, { m: 'satin', n: 6, len: 54, closed: true });
    k.put(skinOf(bw * 0.8, 0.1, 0.2, 0.03, -0.028, 8, 3), dark ? '#59657C' : '#DDE1E6', 0, 0, 0, { m: fab() }); for (const e of [-1, 1]) k.tube([[e * bw * 0.4, FOAM + 0.15, bz(bw * 0.4, 0.15) - 0.028], [e * bw * 0.3, FOAM + 0.16, bz(0, 0.16) - 0.05], [e * 0.02, FOAM + 0.17, bz(0, 0.17) - 0.05]], 0.0075, fr, { m: 'satin', n: 6, len: 8 });              // 腰托
    for (const e of [-1, 1]) k.tube([[e * 0.02, FOAM + 0.2, bz(0, 0.2) - 0.045], [e * 0.07, FOAM + y1 * 0.7, bz(0.07, y1 * 0.7) - 0.035], [e * bw * 0.34, FOAM + y1 - 0.012, bz(bw * 0.34, y1)]], 0.008, fr, { m: 'satin', n: 6, len: 10 });
  }
  k.tube([[0, 0.44, -0.1], [0, 0.44, -0.23], [0, 0.5, bz(0, 0) - 0.055], [0, FOAM + 0.1, bz(0, 0.1) - 0.05], [0, FOAM + (soft ? 0.3 : 0.24), bz(0, soft ? 0.3 : 0.24) - (soft ? 0.03 : 0.045)]], 0.017, fr, { m: 'satin', n: 8, len: 20, s: [1.5, 1, 1] });         // 背后那根弯梁
  if (head) { const a = y1 + 0.035, b = y1 + 0.165; k.put(skinOf(0.27, a, b, 0.045, 0.03, 14, 10, 2.2, 1, 0.016), seatC, 0, 0, 0, { m: fab() }); k.put(skinOf(0.252, a + 0.009, b - 0.009, 0.036, 0.0102, 10, 12, 1, 1, -0.0065, 1), fr, 0, 0, 0, { m: fab() }); k.tube(loop(0.27, a, b, 0.045, 0.018, 7), 0.0125, seatC, { m: 'cloth', n: 6, len: 44, closed: true }); for (const e of [-1, 1]) k.cyl(0.006, 0.006, 0.12, ALU, e * 0.045, FOAM + y1 + 0.03, bz(0, y1 + 0.03) - 0.006, { m: 'steel', n: 8, rx: -0.17 }); }
  if (arm) for (const e of [-1, 1]) { k.tube([[e * 0.12, 0.452, -0.03], [e * 0.25, 0.455, -0.03], [e * 0.29, 0.49, -0.03], [e * 0.292, 0.56, -0.03]], 0.0125, fr, { m: 'satin', n: 7, len: 9 }); k.box(0.03, 0.12, 0.05, fr, e * 0.292, 0.575, -0.03, { m: 'satin', r: 0.008 }); k.box(0.02, 0.06, 0.036, '#8E96A3', e * 0.292, 0.644, -0.03, { m: 'satin', r: 0.004 }); k.box(0.012, 0.016, 0.012, DARK, e * 0.31, 0.605, -0.03, { m: 'satin', r: 0.003 }); k.top(0.085, 0.25, 0.024, 0.036, DARK, e * 0.29, 0.681, 0.0, { m: 'satin', bev: 0.007, curve: 5 }); }
  // 给小助手垫高的坐垫：顶面正好在 SEAT
  const t = mix(P.tint, '#EFE8DC', 0.4), t2 = mix(P.tint, '#F1EBE0', 0.76), seam = mix(t, '#59657C', 0.22), G = SEAT - FOAM, rim = (w, d, r, y, col) => { const p = roundShape(w, d, r).getPoints(6); p.pop(); k.tube(p.map(v => [v.x, y, v.y]), 0.0045, col, { m: 'cloth', n: 4, len: 32, closed: true }); };
  if (cushion === 0) { k.put(puff(0.43, G * 0.6, 0.41, 0.3, 24, 7), t2, 0, FOAM + G * 0.27, 0.012, { m: 'cloth' }); k.put(puff(0.4, G * 0.58, 0.385, 0.32, 24, 7), t, 0.006, SEAT - G * 0.29, 0.008, { m: 'cloth', ry: 0.05 }); rim(0.402, 0.387, 0.06, SEAT - G * 0.29, seam); }
  else if (cushion === 1) { k.box(0.42, G + 0.008, 0.4, t, 0, SEAT - (G + 0.008) / 2, 0.008, { m: 'cloth', r: 0.034 }); for (const y of [FOAM + 0.026, SEAT - 0.03]) rim(0.424, 0.404, 0.038, y, t2); k.ball(0.012, seam, 0, SEAT - 0.0005, 0.008, { m: 'cloth', n: 12, s: [1, 0.3, 1] }); }
  else { k.put(new THREE.LatheGeometry([[0, -G / 2 - 0.004], [0.17, -G / 2 - 0.004], [0.2, -G / 2 + 0.018], [0.208, 0], [0.2, G / 2 - 0.022], [0.175, G / 2 - 0.004], [0, G / 2]].map(p => new THREE.Vector2(...p)), 32), t, 0, SEAT - G / 2, 0.008, { m: 'cloth' }); for (const y of [FOAM + 0.022, SEAT - 0.018]) k.ring(0.2, 0.0045, t2, 0, y, 0.008, { m: 'cloth', k: 5, n: 36, rx: PI / 2 }); k.ball(0.012, seam, 0, SEAT - 0.0005, 0.008, { m: 'cloth', n: 12, s: [1, 0.3, 1] }); }
  if (coat) drape(k, coat, FOAM + y1, bw, soft ? 0.016 : 0);
}
// ---- 椅背上搭的布 ----
// 软布的样子全靠褶：面先沿着椅背上沿垂直坠下来，再往外推出一道道褶，褶沟里颜色压暗。fn(u, v) → [x, y, z, 明暗]
function cloth(k, fn, nu, nv, c, w, l) {
  const m = fab(), g0 = []; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) g0.push(fn(i / nu, j / nv)); const at = (u, v) => g0[Math.round(v * nv) * (nu + 1) + Math.round(u * nu)], su = w / 0.05, sv = l / 0.05;
  k.put(sheet((u, v) => at(u, v).slice(0, 3), nu, nv, su, sv), c, 0, 0, 0, { m }); const g = k.bins.get(m.uuid + '|true').list.at(-1), uv = g.attributes.uv, col = g.attributes.color; for (let i = 0; i < uv.count; i++) { const q = at(uv.getX(i) / su, uv.getY(i) / sv)[3] ?? 1; col.setXYZ(i, col.getX(i) * q, col.getY(i) * q, col.getZ(i) * q); }
}
const crease = (sd, pitch) => q => { const p = q / pitch + 0.3 * Math.sin(q * 11 + sd) + 0.1 * Math.sin(q * 29 + sd * 2.3); return [(0.5 + 0.5 * Math.cos(p * TAU)) ** 0.8, 0.7 + 0.3 * Math.sin(q * 15 + sd * 1.7)]; };      // 褶子宽窄深浅都不一样
const crestOf = ({ T, hw, rc }) => x => { const e = Math.min(Math.abs(x), hw - 0.003) - hw + rc; return T - (e > 0 ? rc - Math.sqrt(rc * rc - e * e) : 0); };       // 椅背上沿那条线：两头是圆角，布就顺着塌下去
// 离上沿 l 米远的那一点（正数在背后、负数在胸前），R 是绕过上沿时弯得多紧，out 往外推多少
function hang(G, x, xc, l, R, out) {
  const y0 = G.crest(xc), b = bz(clamp(xc, -G.hw, G.hw), y0 - FOAM), a = Math.abs(l), q = R * PI / 2; if (a < q) return [x, y0 + (R + out) * Math.cos(a / R), b - Math.sign(l) * (R + out) * Math.sin(a / R)];
  const y = y0 - a + q; return [x, y, l > 0 ? b - R - out - (a - q) * 0.02 : bz(clamp(x, -G.hw, G.hw), y - FOAM) + R + out + G.puff * clamp((a - q) / 0.04)];      // 软包椅正面是鼓的，搭在胸前的布得让出来
}
// 对折搭在上沿、前后垂下来的一块布：外套对折、毯子、毛巾、从一角挂下来的都是它。w [胸前下摆, 上沿, 背后下摆] 的宽
// thick：两条侧边再滚一道这么粗的边，布看着有厚度
function folded(k, G, { c, lining, x0 = 0, w, back, front, R = 0.015, pitch = 0.055, amp = 0.012, sd = 1, slant = 0, nu = 28, nv = 14, from = 0, to = 1, hem = 1, edge = true, thick, tint }) {
  const cr = crease(sd, pitch), q = R * PI / 2, len = back + front + q * 2, W1 = Math.max(...w), fn = (dr, dx, more) => (u, s) => {
    let l = -(front + q) + s * len; const t = Math.max(0, Math.abs(l) - q) / (l > 0 ? back : front), e = u * 2 - 1, wide = w[1] + (w[l > 0 ? 2 : 0] - w[1]) * t ** 0.75; l *= 1 + t * (hem * (0.035 * Math.sin(u * 6.3 + sd) + 0.018 * Math.sin(u * 15 + sd * 2)) + more);
    const [f, g] = cr((u - 0.5) * W1 * (1 + 0.06 * Math.sin(t * 3 + sd))), A = amp * (0.12 + 0.88 * Math.min(1, t * 1.5)) * g, xc = x0 + (u - 0.5) * w[1], x = xc + (u - 0.5) * (wide - w[1]) + slant * t * (l > 0 ? 1 : 0.4) + dx, p = hang(G, x, xc, l, R - dr, A * f - 0.006 * Math.abs(e) ** 7 * clamp(t * 6)); p[3] = (1 - 0.34 * (1 - f) * A / amp) * (tint?.(u, t, l) ?? 1); return p;
  };
  // 绕过上沿那一小段单独分六行：整块按长短均分的话这儿摊不到一个点，布面抄近路从椅框里穿过去
  const rows = (a, b, n) => { const s0 = front / len, s1 = (front + q * 2) / len, n0 = Math.max(1, Math.round(n * (s0 - a) / (b - a - s1 + s0))), cut = a < s0 && b > s1 ? [[a, s0, n0], [s0, s1, 6], [s1, b, Math.max(1, n - n0)]] : [[a, b, n]]; return [a, ...cut.flatMap(([p, r, m]) => Array.from({ length: m }, (_, j) => p + (r - p) * (j + 1) / m))]; };
  const lay = (g, r, n, col, l) => cloth(k, (u, v) => g(u, r[Math.round(v * (r.length - 1))]), n, r.length - 1, col, W1, l), face = fn(0, 0, 0), main = rows(from, to, nv), top = (u, v) => face(u, from + (to - from) * v);
  lay(face, main, nu, c, len * (to - from)); if (thick) for (const u of [0, 1]) k.tube(main.map(s => face(u, s)), thick, c, { m: 'cloth', n: 5, len: main.length * 2 }); if (!edge) return top;
  for (const v of [0, 1]) k.tube(Array.from({ length: 19 }, (_, i) => top(i / 18, v)), 0.0026, c, { m: 'cloth', n: 4, len: 36 });
  if (lining) for (const [a, b] of [[0.6, 1], [0, 0.2]]) lay(fn(0.011, 0.013 * Math.sign(slant || 1), 0.05), rows(a, b, 5), 18, lining, len * 0.4);           // 里子比面子长出一点，从下摆和一侧露出来
  return top;
}
// 空袖子：瘪的扁筒，中间折一下。pts 走向，w 上宽下宽，turn 扁面朝哪边（弧度，0 是平行椅背）
function sleeve(k, c, pts, [w0, w1], [t0, t1], sd, cuff) {
  const cur = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal'), n = new THREE.Vector3(), d = new THREE.Vector3(); cloth(k, (u, v) => {
    const p = cur.getPoint(v), t = cur.getTangent(v), a = u * TAU, tn = t0 + (t1 - t0) * v, rib = cuff && v > 0.88, W = (w0 + (w1 - w0) * v) * Math.min(1, v * 4.5) ** 0.55 * (rib ? 0.78 : 1) * (1 + 0.09 * Math.sin(v * 17 + sd)), wr = 0.5 + 0.5 * Math.sin(v * 27 + Math.cos(a) * 1.9 + sd), H = W * (0.13 + 0.05 * Math.sin(v * 9 + sd)) + 0.005 * wr;
    d.set(Math.cos(tn), 0, Math.sin(tn)).addScaledVector(t, -d.dot(t)).normalize(); n.crossVectors(t, d); return [p.x + d.x * Math.cos(a) * W + n.x * Math.sin(a) * H, p.y + d.y * Math.cos(a) * W + n.y * Math.sin(a) * H, p.z + d.z * Math.cos(a) * W + n.z * Math.sin(a) * H, (0.78 + 0.24 * wr) * (rib ? 0.86 : 1)];
  }, 12, 15, c, 0.2, 0.5);
}
// 套在椅背两角上的外套（带帽卫衣、牛仔外套）：肩膀没人撑，顺着圆角塌下去；背后直直垂到底，两片前襟敞着
function worn(k, G, kind, c, c2, sd) {
  const { T, hw } = G, R = 0.014, len = { hood: 0.5, jacket: 0.47 }[kind], arc = 0.06, S0 = hw + arc + hw - 0.12, cr = crease(sd, 0.062), dark = mix(c, '#2B3350', 0.25), rib = kind === 'hood' ? 0.9 : 2;
  const body = (u, v) => {
    const s = (u * 2 - 1) * S0, e = Math.sign(s) || 1, a = Math.abs(s), k1 = clamp((a - hw) / arc), xa = a < hw ? a : a < hw + arc ? hw : 2 * hw + arc - a, y0 = G.crest(xa), fr = smooth3((a - hw) / (arc + 0.05)), hem = (T - len) * (1 - fr) + (SEAT + 0.012) * fr + 0.012 * Math.sin(s * 12 + sd) + 0.006 * Math.sin(s * 31), L = y0 + R - hem, t = L * v ** 1.35, q = t / L, ro = t < R ? Math.sqrt(R * R - (R - t) ** 2) : R, y = y0 + R - t;
    const b = bz(xa, y0 - FOAM), zr = b - ro - t * 0.03, zf = Math.max(b, bz(xa, y - FOAM)) + ro + 0.009 * smooth3(t / 0.05), ps = (k1 * 2 - 1) * PI / 2, [f, g] = cr(s * (1 - 0.1 * q)), A = 0.015 * (0.08 + 0.92 * q ** 0.7) * g * (a > hw + arc ? 0.5 : 1);
    let d = A * f, sh = 1 - 0.36 * (1 - f) * A / 0.015; const mid = 1 - Math.min(1, xa / hw) ** 2; if (a < hw) { const w = Math.sin((y + xa * xa * 1.3) * 88 + sd) * Math.exp(-(((q - 0.3) / 0.17) ** 2)) * mid; d += 0.0032 * w; sh += 0.07 * w; }     // 两肩之间那几道往下兜的弧褶

    if (q > rib) { d *= 0.55; sh *= 0.9; } const x = e * (xa * (1 + 0.02 * q) + Math.cos(ps) * (0.004 + ro * 0.7 + d) * (k1 > 0 && k1 < 1 ? 1 : 0)); return [x + 0.01 * q, y, k1 <= 0 ? zr - d : k1 >= 1 ? zf + d * 0.6 : (zr + zf) / 2 + (zf - zr) / 2 * Math.sin(ps) + d * 0.6 * Math.sin(ps), sh];
  };
  cloth(k, body, 56, 15, c, S0 * 2, len); k.tube(Array.from({ length: 29 }, (_, i) => body(i / 28, 1)), 0.003, kind === 'jacket' ? dark : c, { m: 'cloth', n: 4, len: 56 });
  for (const u of [0, 1]) k.tube([0.04, 0.2, 0.45, 0.7, 1].map(v => body(u, v)), 0.0035, dark, { m: 'cloth', n: 4, len: 10 });                    // 门襟
  const flap = (w, a, b, h, col) => cloth(k, (u, v) => { const e = u * 2 - 1, l = -a + (a + b * (1 - 0.35 * Math.abs(e) ** 3)) * v, p = hang(G, e * w * (1 + 0.1 * Math.abs(l) / b), e * w, l, R + 0.006 + h - 0.008 * e ** 6, 0.004 * Math.sin(u * 14 + sd) * v); return [...p, 0.86 + 0.14 * v]; }, 14, 6, col, w * 2, a + b);      // 领子和帽根要浮在后背的褶子外面，贴太近两层互相穿出碎块
  if (kind === 'hood') {                                                    // 帽子：一只空口袋，塌在背后，中缝凹下去，底下堆着两道
    const w = v => 0.1 + 0.032 * Math.sin(Math.min(1, v * 1.3) * PI) - 0.055 * v ** 5, hood = (u, v) => { const e = u * 2 - 1, r = Math.sqrt(Math.max(0, 1 - Math.abs(e) ** 2.6)), sag = Math.sin((v * 2.2 + e * e * 0.55) * PI + 0.6), x = e * w(v), y = T + 0.012 - v * (0.215 - 0.05 * e * e) , bag = 0.012 + 0.034 * Math.sin(Math.min(1, v * 1.08) * PI) ** 0.7 * r + 0.006 * sag * r * v - 0.011 * Math.exp(-((e / 0.13) ** 2)) * Math.sin(v * PI); return [x + 0.012 * v, y, bz(x, T - FOAM) - R - 0.004 - bag - v * 0.004, 0.87 + 0.1 * sag * v + 0.08 * r - 0.16 * Math.exp(-((e / 0.1) ** 2))]; };
    cloth(k, hood, 22, 14, mix(c, '#2B3350', 0.05), 0.24, 0.22); k.tube(Array.from({ length: 13 }, (_, i) => { const p = hood(i / 12, 0.03), e = i / 6 - 1; return [p[0], p[1] + 0.004 - 0.012 * (1 - e * e), p[2] - 0.004]; }), 0.0065, dark, { m: 'cloth', n: 5, len: 20 }); flap(0.105, 0.05, 0.02, 0.004, c);
    for (const e of [-1, 1]) k.tube([[e * 0.095, T - 0.03, bz(0.09, T - FOAM - 0.03) + 0.03], [e * 0.1, T - 0.1, bz(0.09, T - FOAM - 0.1) + 0.036], [e * 0.092, T - 0.17 - e * 0.02, bz(0.09, T - FOAM - 0.17) + 0.034]], 0.0022, '#E9E5DC', { m: 'cloth', n: 4, len: 8 });
  } else flap(0.115, 0.05, 0.062, 0.006, mix(c, '#2B3350', 0.1));
  if (kind === 'jacket') {                                                  // 牛仔外套：背后一道育克、两条竖缝、下摆一圈，都是浅色明线
    const u = x => (x / S0 + 1) / 2, st = pts => k.tube(pts.map(([x, v]) => { const p = body(u(x), v); return [p[0], p[1], p[2] - 0.003]; }), 0.0012, c2, { m: 'cloth', n: 3, len: pts.length * 2 }); st(Array.from({ length: 23 }, (_, i) => [(i / 11 - 1) * 0.2, 0.4 + 0.07 * (1 - Math.abs(i / 11 - 1)) ** 1.5])); for (const e of [-1, 1]) st([0.46, 0.6, 0.75, 0.93].map((v, i) => [e * (0.1 - i * 0.012), v])); st(Array.from({ length: 25 }, (_, i) => [(i / 12 - 1) * 0.215, 0.93]));
  }
  { const y = T - 0.075, z = bz(hw, T - FOAM - 0.07) - 0.012, x = hw + 0.006;     // 一只直直垂着，一只折进椅背和坐垫之间
    sleeve(k, c, [[-x + 0.02, y + 0.02, z], [-x - 0.018, y - 0.08, z - 0.016], [-x - 0.03, y - 0.25, z - 0.026], [-x - 0.012, y - 0.36, z - 0.02], [-x - 0.022, y - 0.49, z - 0.006]], [0.06, 0.043], [1.0, 0.35], sd, kind === 'hood');
    sleeve(k, c, [[x - 0.02, y + 0.02, z], [x + 0.02, y - 0.07, z + 0.002], [x + 0.026, y - 0.2, z + 0.03], [x + 0.002, SEAT + 0.035, z + 0.085], [x - 0.07, SEAT + 0.016, z + 0.125]], [0.06, 0.042], [1.1, 0.5], sd + 2, kind === 'hood'); }
}
// 羽绒马甲：背片和两片前襟分开裁，上半截各让出一道弧就是袖窿，椅背的两角从那儿露出来；腋下往下才缝在一起
function vest(k, G, c, c2, sd) {
  const { T, hw } = G, R = 0.016, arc = 0.06, half = hw + arc / 2, S0 = 2 * hw + arc - 0.085, ROW = 0.055, L = 0.45, HOLE = 0.21, edge = mix(c, '#2B3350', 0.3), cut = v => { const t = L * v ** 1.25; return t < HOLE ? 0.078 * Math.sqrt(1 - (t / HOLE) ** 2.4) : 0; };
  const on = (s, v, lift = 0) => {
    const e = Math.sign(s) || 1, a = Math.abs(s), k1 = clamp((a - hw) / arc), xa = a < hw ? a : a < hw + arc ? hw : 2 * hw + arc - a, y0 = G.crest(xa), fr = smooth3((a - hw) / (arc + 0.04)), hem = (T - L) * (1 - fr) + (SEAT + 0.014) * fr, t = (y0 + R - hem) * v ** 1.25, ro = t < R ? Math.sqrt(R * R - (R - t) ** 2) : R, y = y0 + R - t, b = bz(xa, y0 - FOAM);
    const z = (T + R - y) / ROW, i = Math.floor(z), p = Math.abs(Math.sin(z * PI)), d = lift + (0.003 + 0.013 * p ** 0.6 * (0.86 + 0.14 * Math.sin(s * 23 + i * 2.3 + sd))) * Math.min(1, t * 30), zr = b - ro - t * 0.04, zf = Math.max(b, bz(xa, y - FOAM)) + ro + 0.007 * smooth3(t / 0.05), ps = (k1 * 2 - 1) * PI / 2;
    return [e * (xa * (1 + 0.03 * v) + Math.cos(ps) * (0.004 + ro * 0.7 + d) * (k1 > 0 && k1 < 1 ? 1 : 0)), y, k1 <= 0 ? zr - d : k1 >= 1 ? zf + d : (zr + zf) / 2 + ((zf - zr) / 2 + d) * Math.sin(ps), 0.62 + 0.38 * p ** 0.55];
  };
  const seam = (pts, r, col, len) => k.tube(pts, r, col, { m: 'cloth', n: 5, len }), up = Array.from({ length: 11 }, (_, i) => (i / 10 * HOLE / L) ** 0.8);
  cloth(k, (u, v) => on((u * 2 - 1) * (half - cut(v)), v), 30, 42, c, hw * 2, L); seam(Array.from({ length: 25 }, (_, i) => on((i / 12 - 1) * half, 1)), 0.0055, c2, 48);
  for (const e of [-1, 1]) {
    cloth(k, (u, v) => { const a = half + cut(v), q = e > 0 ? u : 1 - u; return on(e * (a + (S0 - a) * q), v); }, 12, 42, c, hw, L); seam(Array.from({ length: 9 }, (_, i) => on(e * (half + (S0 - half) * i / 8), 1)), 0.0055, c2, 16);
    seam([...up].reverse().map(v => on(e * (half - cut(v)), v)).concat(up.slice(1).map(v => on(e * (half + cut(v)), v))), 0.0048, edge, 40);                       // 袖窿一圈包边
    seam(Array.from({ length: 33 }, (_, i) => on(e * S0, 0.02 + i * 0.98 / 32)), 0.0036, '#C9CED6', 40);                                                             // 拉链
  }
  // 立领：压扁的一圈，两格绗缝，领口朝前敞着
  const top = (a, v) => { const h = 1 - Math.abs(v * 2 - 1), q = Math.sin(h * 2 * PI) ** 2, th = (v < 0.5 ? 1 : -1) * (0.0035 + 0.0065 * Math.sqrt(q)) * (h > 0.97 ? 0.3 : 1), w = 1 + 0.12 * h; return [Math.sin(a) * (0.094 * w + th), T + R - 0.007 + h * 0.056 - 0.004 * Math.cos(a), bz(0, T - FOAM) - Math.cos(a) * (0.021 * w + th) - 0.012 * h * h, 0.66 + 0.34 * Math.sqrt(q)]; };
  cloth(k, (u, v) => top((u - 0.5) * 4.7, v), 26, 16, c, 0.4, 0.12); for (const e of [-1, 1]) seam([0.02, 0.25, 0.5, 0.75, 0.98].map(v => top(e * 2.35, v)), 0.0034, edge, 12); k.tube([[-0.016, T + 0.05, bz(0, T - FOAM) - 0.014], [0, T + 0.036, bz(0, T - FOAM) - 0.009], [0.016, T + 0.05, bz(0, T - FOAM) - 0.014]], 0.0018, c2, { m: 'cloth', n: 4, len: 8 });
  const p = on(-0.15, 0.93, 0.004); k.box(0.03, 0.014, 0.0014, '#F1EBE0', p[0], p[1], p[2], { m: 'cloth', r: 0, rx: 0.04 });        // 下摆角上一块小布标
}
const smooth3 = v => { v = clamp(v); return v * v * (3 - 2 * v); };
function drape(k, [kind, c, c2], T, bw, fat) {
  // 靠垫的花从正面往侧面接着展，不拉成条
  if (kind === 'pillow') { const g = puff(0.36, 0.28, 0.11, 0.65, 28, 10).toNonIndexed(), p = g.attributes.position, uv = g.attributes.uv, [u0, v0, u1, v1] = art.rect('floral'); for (let i = 0; i < p.count; i++) { const m = 1.35 - Math.min(1, Math.abs(p.getZ(i)) / 0.055) * 0.35; uv.setXY(i, u0 + (u1 - u0) * (p.getX(i) * m / 0.49 + 0.5), v0 + (v1 - v0) * (p.getY(i) * m / 0.4 + 0.5)); } k.put(g, '#fff', 0.01, SEAT + 0.13, bz(0, 0.26) + 0.075, { m: art.mat, rx: -0.2, rz: 0.06 }); return; }
  T += 0.007; const G = { T, hw: bw / 2 + 0.008, rc: fat ? 0.095 : 0.076, puff: fat ? 0.01 : 0 }, R = 0.016 + fat; G.crest = crestOf(G);       // R：布离椅框中线多远，框管半径一厘米出头
  if (kind === 'towel') { const o = { x0: 0.075, w: [0.235, 0.225, 0.25], back: 0.36, front: 0.22, R: R + 0.003, pitch: 0.075, amp: 0.007, sd: 2, nu: 14, hem: 0.5, edge: false, thick: 0.0045 }; for (const [a, b, s] of [[0, 0.05, 0], [0.05, 0.085, 1], [0.085, 0.115, 0], [0.115, 0.13, 1], [0.13, 0.87, 0], [0.87, 0.885, 1], [0.885, 0.915, 0], [0.915, 0.95, 1], [0.95, 1, 0]]) { const top = folded(k, G, { ...o, c: s ? c2 : c, from: a, to: b, nv: b - a > 0.2 ? 14 : 1 }), end = a === 0 ? 0 : b === 1 ? 1 : -1; if (end >= 0) k.tube(Array.from({ length: 9 }, (_, i) => top(i / 8, end)), o.thick, c, { m: 'cloth', n: 5, len: 16 }); } return; }       // 毛巾厚，四边都是圆的
  if (kind === 'throw') { const w = 0.37, top = folded(k, G, { c, x0: -0.015, w: [w * 1.02, w * 0.92, w * 1.06], back: 0.44, front: 0.24, R, pitch: 0.07, amp: 0.012, sd: 4, slant: 0.02, nv: 16, tint: (u, t, l) => (Math.floor(u * 7 + 0.5) % 2 ? 0.93 : 1) * (Math.floor((l + 2) / 0.055) % 2 ? 0.94 : 1) }); for (const v of [0, 1]) for (let i = 0; i < 17; i++) { const p = top((i + 0.5) / 17, v); k.cyl(0.0022, 0.0034, 0.026, mix(c, '#FFFFFF', 0.4), p[0], p[1] - 0.012, p[2], { m: 'cloth', n: 4 }); } return; }       // 毯子两头有穗
  if (kind === 'knit' || kind === 'coat') {                                 // 对折搭着：一层面子、一层里子，一只袖子从里头掉出来
    const kn = kind === 'knit', x0 = kn ? 0.035 : -0.03, top = folded(k, G, { c, lining: c2, x0, w: kn ? [0.33, 0.31, 0.36] : [0.34, 0.33, 0.37], back: kn ? 0.4 : 0.45, front: 0.28, R: R + (kn ? 0.004 : 0), pitch: kn ? 0.062 : 0.075, amp: kn ? 0.014 : 0.011, sd: kn ? 3 : 7, slant: kn ? -0.012 : 0.015, tint: kn ? (u, t) => (t > 0.9 ? 0.88 : 1) * (0.965 + 0.035 * Math.cos(u * 170)) : undefined }), e = kn ? 1 : -1, a = top(kn ? 0.86 : 0.14, 0.62), b = top(kn ? 0.9 : 0.1, 1);
    sleeve(k, mix(c, '#2B3350', 0.04), [[a[0] - e * 0.02, a[1], a[2] + 0.006], [a[0] + e * 0.03, (a[1] + b[1]) / 2, a[2] - 0.012], [b[0] + e * 0.022, b[1] + 0.02, b[2] - 0.004], [b[0] + e * 0.008, b[1] - 0.09, b[2] + 0.004], [b[0] + e * 0.02, b[1] - 0.15, b[2] + 0.01]], [0.05, 0.04], [0.5, -0.1], 5, kn); return;
  }
  if (kind === 'corner') {                                                  // 随手往一个角上一挂：布都从那一点散开，褶又深又长
    const x0 = G.hw - 0.045, top = folded(k, G, { c, x0, w: [0.17, 0.075, 0.27], back: 0.5, front: 0.15, R: R + 0.004, pitch: 0.045, amp: 0.02, sd: 6, slant: 0.03, nu: 30, nv: 16, hem: 2, tint: (u, t, l) => (l > 0 && t > 0.92 ? 0.86 : 1) }), a = top(0.12, 0.42), b = top(0.95, 0.5);
    sleeve(k, c, [[a[0], a[1], a[2] + 0.004], [a[0] - 0.05, a[1] - 0.13, a[2] - 0.014], [a[0] - 0.06, a[1] - 0.29, a[2] - 0.012], [a[0] - 0.035, a[1] - 0.44, a[2] + 0.004]], [0.055, 0.042], [0.2, 0.7], 3, true); sleeve(k, c, [[b[0] - 0.02, b[1], b[2]], [b[0] + 0.035, b[1] - 0.1, b[2] + 0.02], [b[0] + 0.05, b[1] - 0.3, b[2] + 0.028], [b[0] + 0.03, b[1] - 0.53, b[2] + 0.02]], [0.055, 0.042], [1.2, 0.6], 8, true); return;
  }
  if (kind === 'puffer') vest(k, G, c, c2, 8); else worn(k, G, kind, c, c2, kind === 'hood' ? 2 : 5);
}
// 把所有椅子按材质合成几份蒙皮网格，每个顶点只跟一根骨头
function skin(root, parts, bones) {
  const skel = new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())), bins = new Map(); for (const [m, b] of parts) { const id = m.material.uuid + m.castShadow; if (!bins.has(id)) bins.set(id, { m, list: [] }); const g = m.geometry, n = g.attributes.position.count, ix = new Uint8Array(n * 4), w = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { ix[i * 4] = b; w[i * 4] = 255; } g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(ix, 4)); g.setAttribute('skinWeight', new THREE.Uint8BufferAttribute(w, 4, true)); bins.get(id).list.push(g); }
  root.updateMatrixWorld(true); for (const { m, list } of bins.values()) { const s = new THREE.SkinnedMesh(mergeGeometries(list), m.material); list.forEach(g => g.dispose()); s.bind(skel, new THREE.Matrix4()); s.frustumCulled = false; s.castShadow = m.castShadow; s.receiveShadow = true; s.renderOrder = m.renderOrder; s.name = 'chairs'; root.add(s); }
}

// ---- 软边方块：kind 0 屏幕洒在桌上的光（靠屏那边亮），1 地上的影子 ----
function soft(kind) { return canvasTex(64, 64, (g, w) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, w); g.filter = `blur(${kind ? 6 : 8}px)`; g.fillStyle = '#fff'; g.beginPath(); kind ? g.roundRect(12, 12, 40, 40, 8) : g.roundRect(14, 4, 36, 34, 8); g.fill(); g.filter = 'none'; }).tex; }
// ---- 锁屏上的钟：真的时间；截图时按时段给个固定的 ----
function clockTex() {
  let now = ''; const read = () => { const t = clockNow(); return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; };
  const c = canvasTex(256, 96, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = `500 78px ${FONT.body}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(now, w / 2, h / 2 + 4); }); let at = -9, sky = ''; return { tex: c.tex, tick() { if (W.t - at < 1 && sky === W.env.name) return; at = W.t; sky = W.env.name; const n = read(); if (n !== now) { now = n; c.paint(); } } };
}

// ---- 屏幕画面：全在着色器里画，单位是厘米（原点左上），所以大屏小屏上字一样大。每条边都按像素宽度抹平，远看不闪 ----
function screenMat(clock) {
  const B = W.layout.box, side = (x, z) => (W.layout.glass.some(w => w.nx * x + w.nz * z > 0.8) ? 1 : 0);            // 屋子四面哪几面是窗，玻璃里照出来的窗才在对的方向
  return new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uGain: { value: 1 }, uClock: { value: clock }, uBox: { value: new THREE.Vector4(B.x0, B.x1, B.z0, B.z1) }, uH: { value: W.layout.room.h }, uGlass: { value: new THREE.Vector4(side(1, 0), side(-1, 0), side(0, 1), side(0, -1)) }, uWin: { value: new THREE.Color() }, uLamp: { value: 1 }, uWall: { value: 0.4 } },
    vertexShader: `attribute vec4 aA; attribute vec3 aB, aC; varying vec2 vUv; flat varying vec4 vA; flat varying vec3 vB, vC; varying vec3 vN, vE;
      void main(){ vUv=uv; vA=aA; vB=aB; vC=aC; vec4 w=modelMatrix*instanceMatrix*vec4(position,1.0); vN=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*vec3(0.,0.,1.)); vE=cameraPosition-w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec2 vUv; flat varying vec4 vA; flat varying vec3 vB, vC; varying vec3 vN, vE; uniform float uT,uGain,uH,uLamp,uWall; uniform vec4 uBox,uGlass; uniform vec3 uWin; uniform sampler2D uClock; float aa;
    vec3 room(vec3 p, vec3 r){                                                    // 屏面照出来的屋子：窗和吊顶灯。玻璃粗糙度约 0.16，离得越远越糊
      float tx=r.x>0.?(uBox.y-p.x)/max(r.x,1e-3):(uBox.x-p.x)/min(r.x,-1e-3), tz=r.z>0.?(uBox.w-p.z)/max(r.z,1e-3):(uBox.z-p.z)/min(r.z,-1e-3), ty=r.y>0.?(uH-p.y)/max(r.y,1e-3):1e4, t=min(tx,tz); vec3 wall=vec3(1.,.96,.9)*uWall;
      if(ty<t){ vec3 h=p+r*ty; float b=.05+.07*ty; vec2 q=abs(fract(h.xz/vec2(2.4,3.))-.5)*vec2(2.4,3.); return wall*1.1+uLamp*vec3(1.,.93,.82)*(1.-smoothstep(.14-b,.14+b,q.x))*(1.-smoothstep(.6-b,.6+b,q.y)); }
      vec3 h=p+r*t; float b=.04+.07*t, g=tx<tz?(r.x>0.?uGlass.y:uGlass.x):(r.z>0.?uGlass.w:uGlass.z), a=tx<tz?h.z:h.x, m=smoothstep(-b*.6,b,abs(fract(a/1.5)-.5)*1.5-.03), w=g*smoothstep(.2-b,.2+b,h.y)*(1.-smoothstep(uH-.4-b,uH-.4+b,h.y));
      return mix(wall*(r.y<0.?.75+.25*clamp(h.y,0.,1.):1.), uWin*(.35+.65*m), w); }
    vec3 C(float r,float g,float b){ return pow(vec3(r,g,b)/255.0, vec3(2.2)); }
    float H(float n){ return fract(sin(n*91.7+1.3)*4375.85); }
    float st(float x,float e){ return clamp((x-e)/aa+.5,0.,1.); }
    float bx(vec2 p,vec2 a,vec2 b){ return (st(p.x,a.x)-st(p.x,b.x))*(st(p.y,a.y)-st(p.y,b.y)); }
    float rr(vec2 p,vec2 a,vec2 b,float r){ vec2 d=abs(p-(a+b)*.5)-(b-a)*.5+r; return clamp(.5-(length(max(d,0.))+min(max(d.x,d.y),0.)-r)/aa,0.,1.); }
    float ci(vec2 p,vec2 c,float r){ return clamp(.5-(length(p-c)-r)/aa,0.,1.); }
    float sg(vec2 p,vec2 a,vec2 b,float w){ vec2 d=b-a; return clamp(.5-(length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.,1.))-w)/aa,0.,1.); }
    float words(vec2 p,float w,float pitch,float h,float sd){                      // 一段看不清内容的字
      float i=floor(p.y/pitch), f=p.y-i*pitch, l=w*(mod(i+floor(sd*7.),5.)>3.5?.3+.3*H(i+sd):.84+.16*H(i*3.1+sd)), in0=p.x<0.||p.x>l||p.y<0.?0.:1.;
      float v=st(f,(pitch-h)*.5)-st(f,(pitch+h)*.5), q=h*1.05, c=floor(p.x/q), g=p.x-c*q, u=st(g,h*.08)-st(g,h*.93), gap=step(.12,H(c*1.7+i*17.+sd)); return in0*mix(v*u*gap*(.7+.3*H(c+i*31.+sd)),h/pitch*.66,smoothstep(.25,.7,aa/h)); }
    vec3 pic(vec2 p,vec2 S,float sd){ vec2 q=p/S; vec3 a=mix(C(150.,200.,236.),C(250.,206.,170.),H(sd)), b=mix(C(255.,240.,220.),C(230.,226.,246.),H(sd+2.)), c=mix(a,b,q.y); c=mix(c,C(255.,236.,176.),ci(p,S*vec2(.25+.5*H(sd+4.),.36),S.y*.12)); for(int k=0;k<3;k++){ float fk=float(k), y=.55+.15*fk+.08*sin(q.x*(4.+fk)+H(sd+fk)*7.); c=mix(c,mix(vC,C(56.,74.,110.),.18+.26*fk)*(1.-.12*fk),st(q.y*S.y,y*S.y)); } return c; }
    vec3 pal(float h){ return h<.2?C(255.,150.,186.):h<.4?C(255.,220.,120.):h<.62?C(126.,202.,255.):h<.82?C(236.,232.,226.):C(134.,222.,184.); }

    vec3 code(vec2 p,vec2 S,float sd,float t){
      float m=mod(floor(sd),3.); vec3 bg=m<1.?C(40.,48.,84.):m<2.?C(36.,52.,64.):C(52.,44.,76.), c=bg; float sb=S.x>28.?6.2:0.;
      if(p.x<sb){ c=bg*.7; vec2 q=p-vec2(.7,1.9); float i=floor(q.y/.86), ind=floor(H(i+sd)*3.)*.6; if(i>=0.&&i<15.) c=mix(c,mix(bg,C(170.,184.,226.),.75),.8*bx(vec2(q.x-ind,q.y-i*.86),vec2(0.,.22),vec2(1.5+2.2*H(i*2.+sd),.6))); }
      else if(p.y<1.15){ c=bg*.58; c=mix(c,bg,bx(p,vec2(sb+.0,.0),vec2(sb+4.4,1.2))); c=mix(c,C(255.,220.,120.),bx(p,vec2(sb+.5,.45),vec2(sb+3.4,.75))*.8); c=mix(c,C(150.,160.,196.),bx(p,vec2(sb+5.,.45),vec2(sb+7.6,.75))*.6); }
      else { vec2 q=p-vec2(sb+1.9,1.7); float pt=.86, n=floor((S.y-2.6)/pt), l=t*.62+floor(H(sd)*60.)+n, first=max(0.,floor(l)-floor(n*.74)), r=floor(q.y/pt), id=r+first, f=q.y-r*pt;
      if(r>=0.&&r<n&&id<=floor(l)){ float now=step(floor(l)-.5,id); c=mix(c,bg*1.35,now); c=mix(c,C(120.,132.,170.),.6*bx(vec2(q.x,f),vec2(-1.2,.25),vec2(-.6,.58)));
        if(H(id*1.7+sd)>.12){ float x=(floor(H(floor(id/3.)+sd)*3.)+min(mod(id,3.),1.))*.85, end=now>.5?x+fract(l)*8.:99., v=st(f,.2)-st(f,.62), cnt=2.+4.*H(id+sd);
          for(int k=0;k<6;k++){ float fk=float(k); if(fk>cnt) break; float w=.6+2.3*H(id*3.1+fk*7.7+sd); c=mix(c,pal(H(id*1.3+fk*5.3+sd)),v*max(0.,st(q.x,x)-st(q.x,min(x+w,end)))*.95); x+=w+.34; if(x>S.x-sb-3.) break; if(now>.5&&x>end){ c=mix(c,vec3(1.),bx(vec2(q.x,f),vec2(end+.1,.12),vec2(end+.26,.72))*step(.5,fract(t*1.3))); break; } } } }
      c=mix(c,vC*.75,st(p.y,S.y-.55)); } return c; }
    vec3 term(vec2 p,vec2 S,float sd,float t){
      vec3 bg=C(24.,29.,52.), c=bg; if(p.y<1.05){ c=C(58.,68.,108.); for(int k=0;k<3;k++) c=mix(c,k==0?C(240.,140.,130.):k==1?C(246.,206.,120.):C(140.,214.,170.),ci(p,vec2(.8+float(k)*.75,.52),.2)); }
      else { vec2 q=p-vec2(.9,1.5); float pt=.84, n=floor((S.y-4.2)/pt), l=floor(t*2.4)+n+floor(H(sd)*50.), r=floor(q.y/pt), id=r+l-n+1., f=q.y-r*pt;
      if(r>=0.&&r<n){ float hd=step(mod(id,11.),.5), ok=step(H(id*2.3+sd),.55); vec3 ink=hd>.5?C(255.,232.,170.):H(id+sd)<.12?C(255.,176.,120.):C(178.,192.,222.);
        if(hd>.5) c=mix(c,C(255.,217.,43.),max(sg(vec2(q.x,f),vec2(.05,.2),vec2(.3,.42),.06),sg(vec2(q.x,f),vec2(.3,.42),vec2(.05,.64),.06))); else c=mix(c,ok>.5?C(110.,216.,166.):C(110.,128.,176.),bx(vec2(q.x,f),vec2(.05,.24),vec2(.4,.6)));
        c=mix(c,ink,.92*words(vec2(q.x-.75,f+id*pt),min(S.x-3.,6.+H(id*5.1+sd)*S.x*.62),pt,.42,sd)*step(0.,q.x-.75)); }
      vec2 a=vec2(.9,S.y-1.9), b=vec2(S.x-1.,S.y-1.2); float g=fract(t*.09+H(sd)); c=mix(c,C(60.,72.,116.),rr(p,a,b,.34)); c=mix(c,C(60.,170.,250.),rr(p,a,b,.34)*(1.-st(p.x,a.x+(b.x-a.x)*g))); } return c; }
    vec3 doc(vec2 p,vec2 S,float sd,float t){
      vec3 c=C(228.,222.,212.); float w=min(S.x-2.4,25.), x0=S.x>38.?6.6:(S.x-w)*.5; if(S.x>38.) x0=6.6+(S.x-6.6-w)*.5;
      if(p.y<1.2){ c=C(250.,246.,238.); for(int k=0;k<6;k++) c=mix(c,C(150.,158.,178.),.7*rr(p,vec2(1.+float(k)*1.1,.4),vec2(1.6+float(k)*1.1,.8),.1)); }
      else if(S.x>38.&&p.x<5.4){ c=C(240.,235.,226.); vec2 q=p-vec2(.9,2.); float i=floor(q.y/4.6); q.y-=i*4.6; if(i>=0.&&i<5.){ c=mix(c,C(255.,253.,248.),rr(q,vec2(0.),vec2(3.4,4.),.15)); c=mix(c,C(170.,176.,192.),.7*words(q-vec2(.4,.6),2.6,.5,.24,i+sd)*step(q.y,3.5)); c=mix(c,C(90.,170.,240.),i==1.?rr(q,vec2(-.15),vec2(3.55,4.15),.2)-rr(q,vec2(0.),vec2(3.4,4.),.15):0.); } }
      else if(p.x>x0&&p.x<x0+w){ c=C(255.,252.,246.); float y=p.y-1.2+t*.42+H(sd)*20.; vec2 q=vec2(p.x-x0-1.8,mod(y,19.)); float pg=floor(y/19.)+sd, iw=w-3.6;
      c=mix(c,C(48.,60.,104.),bx(q,vec2(0.,1.2),vec2(iw*(.45+.3*H(pg)),1.9))); if(q.y>2.6&&q.y<7.9) c=mix(c,C(96.,104.,128.),.82*words(q-vec2(0.,2.6),iw,.76,.4,pg)); if(q.y>8.4&&q.y<13.2){ vec2 z=q-vec2(0.,8.4), Z=vec2(iw*.62,4.6); c=mix(c,pic(z,Z,pg),rr(z,vec2(0.),Z,.25)); c=mix(c,C(96.,104.,128.),.8*words(z-vec2(iw*.68,.3),iw*.32,.76,.36,pg+3.)*step(z.y,4.4)); }
      if(q.y>14.&&q.y<18.) c=mix(c,C(96.,104.,128.),.82*words(q-vec2(0.,14.),iw,.76,.4,pg+7.)); float hy=S.y*.42+.76*2.*floor(mod(t*.5,4.)); c=mix(c,c*C(255.,240.,170.),bx(p,vec2(x0+1.5,hy),vec2(x0+1.5+iw*(.3+.6*fract(t*.5)),hy+.8))); } return c; }
    vec3 find(vec2 p,vec2 S,float sd,float t){
      vec3 c=C(206.,226.,248.); vec2 a=vec2(1.2,.8), b=vec2(min(S.x-1.2,26.),2.5); c=mix(c,vec3(1.),rr(p,a,b,.8)); vec2 o=vec2(2.2,1.58); c=mix(c,C(252.,150.,60.),max(ci(p,o,.42)-ci(p,o,.28),sg(p,o+.3,o+.62,.08))); float ty=fract(t*.11)*1.6; c=mix(c,C(70.,82.,120.),words(p-vec2(3.3,1.2),min(9.,9.*ty),.76,.42,floor(t*.11)+sd));
      vec2 q=p-vec2(1.2,3.3); float pt=3.5, i=floor(q.y/pt), wl=S.x>40.?S.x*.58:S.x-2.4, act=mod(floor(t*.9),max(1.,floor((S.y-3.3)/pt))); q.y-=i*pt; float id=i+sd+floor(t*.11)*9.;
      if(i>=0.&&q.x<wl+.5){ float on=step(abs(i-act),.5); c=mix(c,C(255.,217.,90.),on*rr(q,vec2(-.18),vec2(wl+.18,3.28),.45)); float k=rr(q,vec2(0.),vec2(wl,3.1),.35); c=mix(c,vec3(1.),k); c=mix(c,pic(q-vec2(.4),vec2(3.2,2.3),id),rr(q,vec2(.4),vec2(3.6,2.7),.2)); c=mix(c,C(40.,120.,220.),bx(q,vec2(4.2,.5),vec2(4.2+(wl-5.)*(.4+.4*H(id)),.95))); c=mix(c,C(130.,138.,160.),.8*words(q-vec2(4.2,1.2),wl-4.9,.7,.34,id)*step(q.y,2.6)); }
      if(S.x>40.&&q.x>wl+1.){ vec2 z=p-vec2(wl+2.4,3.3), g=vec2((S.x-wl-3.6)*.5,4.6); vec2 u=floor(z/g); z-=u*g; if(u.x<2.&&u.y>=0.) c=mix(c,pic(z,g-.5,u.x+u.y*3.+sd),rr(z,vec2(0.),g-.5,.3)); } return c; }
    vec3 board(vec2 p,vec2 S,float sd,float t){
      vec3 c=C(236.,232.,238.); float n=S.x>40.?3.:2., w=(S.x-.8)/n, i=clamp(floor((p.x-.4)/w),0.,n-1.); vec2 q=vec2(p.x-.4-i*w,p.y+t*.12+H(i+sd)*4.); for(int k=0;k<1;k++){ float hh=w*(.75+.5*H(i*3.+sd)), j=floor(q.y/hh); q.y-=j*hh; float id=i*5.+j+sd; vec2 a=vec2(.25), b=vec2(w-.25,hh-.25); c=mix(c,H(id)<.7?pic(q-a,b-a,id):mix(vC,vec3(1.),.35+.3*H(id+1.)),rr(q,a,b,.35)); } return c; }
    vec3 draw(vec2 p,vec2 S,float sd,float t){
      vec3 c=C(92.,98.,116.); vec2 a=vec2(3.,1.4), b=S-vec2(1.,1.2), q=p-a, Z=b-a; if(p.x<2.2){ c=C(66.,72.,90.); float i=floor((p.y-1.6)/1.7); vec2 z=vec2(p.x-1.1,p.y-1.6-i*1.7-.8); c=mix(c,i==2.?C(243.,154.,180.):C(176.,184.,204.),i>=0.&&i<9.?.85*rr(z,vec2(-.45),vec2(.45),.15):0.); }
      else { float in0=rr(p,a,b,.1), g=fract(t*.035+H(sd)); vec3 k=pic(q,Z,sd); float grown=st(q.y,Z.y*(1.-g*1.25)+sin(q.x*.8)*.6); k=mix(C(253.,250.,244.),k,grown); vec2 f=Z*vec2(.56,.52); k=mix(k,C(255.,226.,206.),ci(q,f,Z.y*.17)*step(.3,g)); k=mix(k,vC*.8,(ci(q,f+vec2(0.,-Z.y*.04),Z.y*.2)-ci(q,f+vec2(0.,Z.y*.05),Z.y*.19))*step(.2,g));
      vec2 u=Z*.5+vec2(sin(t*1.7)*Z.x*.26,cos(t*2.3)*Z.y*.22), v=Z*.5+vec2(sin(t*1.7-.35)*Z.x*.26,cos(t*2.3-.35)*Z.y*.22); k=mix(k,C(60.,66.,96.),sg(q,u,v,.09)); c=mix(c,k,in0); } return c; }
    vec3 wall(vec2 p,vec2 S,float sd){ float v=mod(floor(sd),3.); vec2 q=p/S; vec3 c; if(v<1.) c=pic(p,S,sd); else if(v<2.){ c=mix(vC,C(60.,70.,120.),.5+.4*q.y); float g=p.x*.6+p.y; c*=(1.+.35*(st(g,S.x*.5)-st(g,S.x*.62))+.2*(st(g,S.x*.68)-st(g,S.x*.71))); } else { c=mix(C(44.,54.,108.),C(140.,130.,190.),q.y); vec2 m=S*vec2(.76,.26); c=mix(c,C(255.,240.,205.),ci(p,m,S.y*.08)); c=mix(c,C(50.,58.,104.),st(p.y,S.y*(.72+.07*sin(q.x*5.+sd)))); } return c; }
    vec3 app(float m,vec2 p,vec2 S,float sd,float t){ vec3 c; if(m<2.5) c=doc(p,S,sd,t); else if(m<3.5) c=find(p,S,sd,t); else if(m<4.5) c=code(p,S,sd,t); else c=term(p,S,sd,t); return c; }

    void main(){
      vec2 S=vB.xy, p=vec2(vUv.x,1.-vUv.y)*S; aa=max(max(fwidth(p.x),fwidth(p.y)),.0001); float m=floor(vA.x+.5), sd=vA.y, t=uT+sd*3., age=uT-vA.z, u=min(S.x*.62,S.y), off=step(m,.5); vec2 q=p-S*.5; vec3 c=vec3(0.);
      if(m<.5) c=C(38.,42.,52.);
      else if(m<1.5){ c=wall(p,S,sd)*.17; vec2 z=q+vec2(0.,S.y*.16), k=vec2(u*.62,u*.2325); if(abs(z.x)<k.x*.5&&abs(z.y)<k.y*.5) c=mix(c,C(236.,238.,248.),texture2D(uClock,vec2(z.x,-z.y)/k+.5).a*.4); c=mix(c,C(200.,206.,226.),.2*rr(q,vec2(-u*.12,-u*.02),vec2(u*.12,u*.0),.1)); }
      else if(m<5.5){ float bar=S.y>25.?.95:0.; vec2 A=vec2(S.x,S.y-bar);
        if(p.y>A.y){ c=C(228.,232.,242.); for(int k=0;k<6;k++){ float x=S.x*.5+(float(k)-2.5)*1.05; c=mix(c,k==0?vC:pal(H(float(k)+3.)),rr(p,vec2(x-.32,A.y+.16),vec2(x+.32,A.y+.8),.16)); } }
        else if(S.x>60.){ float cut=S.x*.6; c=p.x<cut?app(m,p,vec2(cut,A.y),sd,t):app(m<3.5?m<2.5?3.:2.:m<4.5?5.:4.,p-vec2(cut,0.),vec2(S.x-cut,A.y),sd+2.,t); c=mix(c,C(20.,24.,40.),bx(p,vec2(cut-.06,0.),vec2(cut+.06,A.y))); }
        else c=app(m,p,A,sd,t); }
      else if(m<6.5){ c=mix(C(104.,100.,170.),C(146.,138.,206.),p.y/S.y); for(int k=0;k<5;k++){ float fk=float(k), h=H(fk+sd); c=mix(c,c*1.14,ci(p,S*vec2(fract(h*3.+t*.008*(1.+h)),H(fk*2.+sd)),u*(.12+.16*h))); } for(int k=0;k<3;k++){ float fk=float(k)-1.; c=mix(c,C(255.,250.,242.),ci(q,vec2(fk*u*.17,-u*.055*max(0.,sin(t*3.2-fk*.9))),u*.05)); } }
      else if(m<7.5){ float k=.5+.5*sin(t*4.); c=mix(C(252.,136.,30.),C(255.,176.,96.),k); if(vB.z<.5){ c=mix(c,C(255.,250.,242.),rr(q,vec2(-u*.42,-u*.32),vec2(u*.42,u*.32),u*.06)); c=mix(c,C(252.,132.,22.),max(rr(q,vec2(-u*.1,-u*.2),vec2(-u*.035,u*.04),u*.015),rr(q,vec2(u*.035,-u*.2),vec2(u*.1,u*.04),u*.015))); c=mix(c,C(252.,132.,22.),rr(q,vec2(-u*.3,u*.13),vec2(-u*.03,u*.23),u*.04)); c=mix(c,C(226.,220.,212.),rr(q,vec2(u*.03,u*.13),vec2(u*.3,u*.23),u*.04)); } }
      else if(m<8.5){ c=C(84.,206.,164.); if(vB.z<.5){ float k=clamp(age*3.,0.,1.), e=1.+.12*sin(k*3.14); c=mix(c,C(255.,252.,246.),ci(q,vec2(0.),u*.27*e)); vec2 a=vec2(-u*.11,u*.0), b=vec2(-u*.03,u*.09), d=vec2(u*.13,-u*.09); c=mix(c,C(40.,164.,122.),max(sg(q,a,mix(a,b,min(1.,k*2.)),u*.026),k>.5?sg(q,b,mix(b,d,k*2.-1.),u*.026):0.)); } }
      else if(m<9.5){ c=C(208.,82.,102.); if(vB.z<.5){ c=mix(c,C(255.,250.,246.),ci(q,vec2(0.),u*.27)); float d=u*.09; c=mix(c,C(222.,48.,82.),max(sg(q,vec2(-d),vec2(d),u*.026),sg(q,vec2(-d,d),vec2(d,-d),u*.026))); } }
      else if(m<10.5){ c=C(128.,136.,156.); if(vB.z<.5){ c=mix(c,C(244.,244.,246.),ci(q,vec2(0.),u*.27)); c=mix(c,C(110.,118.,140.),rr(q,vec2(-u*.09),vec2(u*.09),u*.02)); } }
      else if(m<11.5) c=board(p,S,sd,t); else c=draw(p,S,sd,t);
      vec3 E=normalize(vE), N=normalize(vN), R=reflect(-E,N); float fr=.052+.7*pow(1.-max(dot(E,N),0.),5.);
      c=c*mix(uGain,1.,off)+room(cameraPosition-vE,R)*fr*(m<.5?1.7:m<1.5?1.:.45); gl_FragColor=vec4(c,1.);
    }`,
  });
}
