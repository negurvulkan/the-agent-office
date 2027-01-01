// 各个区域的家具：会议室、茶水间、打印区、休息角、储物、前台、电话间、绿植、墙上的东西、署名牌。
// 位置和尺寸全从布局的 props 读。每种 k 在 build 表里有一个函数，写在"脚底中心为原点、正面朝 +z、背在 -z"的局部坐标里，按 p.w/d/h 伸缩。
import { THREE, W, PAL, FONT, rng, clamp, lerp, smooth, group, canvasTex, needFont, numByTime, clockNow, damp } from 'cw/core.js';
import { Kit, roundShape } from 'cw/kit.js';
import { PROPS, toLocal } from 'cw/layout-kit.js';
import { airy } from 'cw/air.js';
import { zh, EN } from 'cw/lang.js';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PI = Math.PI, TAU = PI * 2;
const C = {
  white: '#F3F4F6', milk: PAL.milk, warm: '#F6F1E7', wall: '#FBF6EC', oak: '#EBD6B4', oak2: '#DDBB92', walnut: '#8A5F42', stone: '#F1EADF', alu: '#C9CED6',
  slate: '#5F6673', ink: '#2F3442', dark: '#454953', gap: '#8E8577', soil: '#5A4740', felt: '#87909C', navy: PAL.navy, apricot: PAL.apricot, clay: '#C48D6E', sage: '#9DB8A0', mist: '#B7BEC7', cream: '#E2D8C6',
};
const MUG = ['#FFF8EC', '#33407A', '#FFD0A6', '#8FB4DE', '#D98F5F', '#F3F4F6', '#9BC4AE', '#EFB6C4', '#59657C', '#F2D27A'];
const SPINE = ['#33407A', '#F1E7D8', '#D98F5F', '#F6F1E7', '#C9D6EC', '#D9B98C', '#FFF8EC', '#5C6BA8', '#E8B7A0', '#F3F4F6', '#7FA08C', '#59657C'];

let k, R, bag, soft, ART, LAY;                                             // 正在搭的这一批：工具箱、随机数、叶子、接地影、印刷品、布局
const here = () => k.stack.at(-1), pick = l => l[R() * l.length | 0], jit = a => (R() - 0.5) * 2 * a;

// ================================================================ 几何小工具
// 软垫：圆角方块，各面鼓起来一点，顶面坐塌一点
function cushion(w, h, d, { r = 0.03, q = 1, m = 5, puff = 0.012, side = 0.006, sag = 0 } = {}) {
  const ax = [w, h, d].map((s, i) => { const rr = Math.min(r, s / 2.05), n = i === 1 && h < 0.24 ? 1 : m, a = s / 2 - rr, o = []; for (let j = q; j >= 0; j--) o.push(-a - rr * Math.tan(PI / 4 * j / q)); for (let j = 1; j < n; j++) o.push(-a + 2 * a * j / n); for (let j = 0; j <= q; j++) o.push(a + rr * Math.tan(PI / 4 * j / q)); return { o, a, rr }; });
  let g = new THREE.BoxGeometry(2, 2, 2, ...ax.map(a => a.o.length - 1)); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-4);
  const p = g.attributes.position, rr = Math.min(...ax.map(a => a.rr)), f = u => 1 - Math.pow(Math.min(1, Math.abs(u)), 2.6), v = new THREE.Vector3(), c = new THREE.Vector3(), H = [w / 2, h / 2, d / 2];
  for (let i = 0; i < p.count; i++) {
    v.fromArray(ax.map((a, j) => a.o[Math.round((p.getComponent(i, j) + 1) / 2 * (a.o.length - 1))])); c.set(...['x', 'y', 'z'].map((n, j) => clamp(v[n], rr - H[j], H[j] - rr))); v.sub(c).setLength(rr).add(c);
    const x = v.x / H[0], y = v.y / H[1], z = v.z / H[2];
    p.setXYZ(i, v.x + side * x * f(y) * f(z), v.y + puff * y * f(x) * f(z) - (y > 0 ? sag * y * Math.exp(-(x * x + (z - 0.1) ** 2) * 3) : 0), v.z + side * z * f(x) * f(y));
  }
  g.computeVertexNormals(); return g;
}
// 抱枕：中间鼓、四边薄、四角尖出来
function pillow(s, t) {
  let g = new THREE.BoxGeometry(s, s, t, 9, 9, 1); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-5); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) / s * 2, y = p.getY(i) / s * 2, b = Math.pow(Math.max(0, (1 - Math.abs(x) ** 2.4) * (1 - Math.abs(y) ** 2.4)), 0.75), pin = 1 - 0.09 * (1 - Math.abs(x * y)) * Math.max(Math.abs(x), Math.abs(y)); p.setXYZ(i, x * s / 2 * pin, y * s / 2 * pin, p.getZ(i) * (0.1 + 1.1 * b)); }
  g.computeVertexNormals(); return g;
}
// 放样：一圈圈轮廓连成一张皮，两头封口。绕反了自己会翻过来
function loft(rings, cap = true) {
  const m = rings[0].length, p = rings.flat(2), ix = [];
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < m; j++) { const a = i * m + j, b = i * m + (j + 1) % m; ix.push(a, b, a + m, b, b + m, a + m); }
  if (cap) for (const e of [0, 1]) { const r = rings[e ? rings.length - 1 : 0], s = p.length / 3, c = [0, 1, 2].map(n => r.reduce((t, q) => t + q[n], 0) / m); p.push(...r.flat(), ...c); for (let j = 0; j < m; j++) e ? ix.push(s + m, s + j, s + (j + 1) % m) : ix.push(s + m, s + (j + 1) % m, s + j); }
  let vol = 0; const [ox, oy, oz] = p; for (let i = 0; i < ix.length; i += 3) { const [a, b, c] = [0, 1, 2].map(n => { const q = ix[i + n] * 3; return [p[q] - ox, p[q + 1] - oy, p[q + 2] - oz]; }); vol += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]); }
  if (vol < 0) for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
}
const curveOf = pts => new THREE.CatmullRomCurve3(pts.map(q => new THREE.Vector3(...q)), false, 'centripetal');
// 沿曲线走，每一步给出位置和两根横向轴（不打转）
function along(pts, n, fn) {
  const cu = curveOf(pts), N = new THREE.Vector3(), B = new THREE.Vector3(), out = [];
  for (let i = 0; i <= n; i++) { const P = cu.getPoint(i / n), T = cu.getTangent(i / n); if (!i) N.crossVectors(T, Math.abs(T.y) < 0.9 ? THREE.Object3D.DEFAULT_UP : new THREE.Vector3(1, 0, 0)); N.addScaledVector(T, -N.dot(T)).normalize(); B.crossVectors(T, N); out.push(fn(i / n, P, N, B, T)); }
  return out;
}
const limb = (pts, r0, r1, c, o = {}) => { const m = o.n ?? 6; k.put(loft(along(pts, o.len ?? pts.length * 3, (t, P, N, B) => Array.from({ length: m }, (_, j) => { const a = j / m * TAU, r = lerp(r0, r1, t), s = Math.cos(a) * r, u = Math.sin(a) * r * (o.flat ?? 1); return [P.x + N.x * s + B.x * u, P.y + N.y * s + B.y * u, P.z + N.z * s + B.z * u]; }))), c, 0, 0, 0, o); };      // 越来越细的枝条、袖子
// 一条有厚度的布：沿着 path 走，宽 w 朝 dir 方向（毯子、毛巾、围巾、包带）
const strap = (path, w, t, c, o = {}) => { const D = new THREE.Vector3(...(o.dir ?? [0, 0, 1])).normalize(), N = new THREE.Vector3(), m = o.cols ?? 1; k.put(loft(along(path, o.len ?? path.length * 4, (u, P, _n, _b, T) => { N.crossVectors(T, D).normalize(); const ring = []; for (const s of [1, -1]) for (let i = 0; i <= m; i++) { const v = (s > 0 ? i : m - i) / m, q = (v - 0.5) * w * (1 - (o.taper ?? 0) * u), l = s * t / 2 + (o.wave ?? 0) * Math.sin(v * (o.folds ?? 2) * TAU + u * 2) * (0.35 + 0.65 * u); ring.push([P.x + D.x * q + N.x * l, P.y + D.y * q + N.y * l, P.z + D.z * q + N.z * l]); } return ring; })), c, 0, 0, 0, { m: 'cloth', ...o, len: undefined }); };
// 逐点上深浅：褶子的沟里暗一点，光打平了也看得出起伏
function dye(g, sh, c, o = {}) { const ix = g.index.array; k.put(g, c, 0, 0, 0, o); const a = k.bins.get((o.m ?? 'matte') + '|true').list.at(-1).attributes.color; for (let i = 0; i < ix.length; i++) { const s = sh[ix[i]] ?? 1; a.setXYZ(i, a.getX(i) * s, a.getY(i) * s, a.getZ(i) * s); } }
// 一块软布：at(u, v) 给布面上的点，往两面各撑开半个厚度，四边折一道边
function drape(nu, nv, at, t, c, o = {}) {
  const edge = (n, e) => e === 0 ? Array.from({ length: n + 1 }, (_, i) => i / n) : [0, e * 0.35, e, ...Array.from({ length: n - 1 }, (_, i) => lerp(e, 1 - e, (i + 1) / n)), 1 - e, 1 - e * 0.35, 1], U = edge(nu, o.eu ?? 0.02), V = edge(nv, o.ev ?? 0.03), n = V.length, m = U.length, p = [], sh = [], ix = [], a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Vector3(), E = 2e-3, hem = (i, l, e) => (e !== 0 && [0.3, 1.5, 1.45][Math.min(i, l - 1 - i)]) || 1;
  for (const s of [1, -1]) U.forEach((u, i) => V.forEach((v, j) => { q.set(...at(u, v)); a.set(...at(Math.min(1, u + E), v)).sub(b.set(...at(Math.max(0, u - E), v))); const d = b.set(...at(u, Math.min(1, v + E))).clone().sub(b.set(...at(u, Math.max(0, v - E)))); a.cross(d).normalize().multiplyScalar(s * t / 2 * Math.min(hem(i, m, o.eu), hem(j, n, o.ev))); q.add(a); p.push(q.x, q.y, q.z); sh.push(o.sh?.(u, v) ?? 1); }));
  const N = m * n, quad = (x, y, z, w) => ix.push(x, y, z, y, w, z); for (let i = 0; i < m - 1; i++) for (let j = 0; j < n - 1; j++) { const e = i * n + j; quad(e, e + n, e + 1, e + n + 1); quad(N + e, N + e + 1, N + e + n, N + e + n + 1); }
  for (let i = 0; i < m - 1; i++) { const e = i * n, f = e + n - 1; quad(e, N + e, e + n, N + e + n); quad(f, f + n, N + f, N + f + n); } for (let j = 0; j < n - 1; j++) { const f = (m - 1) * n + j; quad(j, j + 1, N + j, N + j + 1); quad(f, N + f, f + 1, N + f + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); dye(g, sh, c, { m: 'cloth', ...o, sh: undefined });
}
const spline = l => { const c = new THREE.SplineCurve(l.map((v, i) => new THREE.Vector2(i, v))); return t => c.getPoint(clamp(t)).y; };
// 绕着人围一圈的靠背：a 从 -A 到 A（正中在 -z），上沿下沿各是一个函数
const wrapBack = (r, t, y0, y1, A, { n = 16, lean = 0 } = {}) => { const rings = []; for (let i = 0; i <= n; i++) { const v = i / n * 2 - 1, a = A * lerp(v, Math.sin(v * PI / 2), 0.75), u = Math.abs(a) / A, lo = y0(u), hi = y1(u), e = t / 2, mid = (lo + hi) / 2, sn = Math.sin(a), cs = -Math.cos(a); rings.push([[-e, lo + e], [-e * 0.6, lo + e * 0.2], [e * 0.6, lo + e * 0.2], [e, lo + e], [e * 1.12, mid], [e, hi - e], [e * 0.6, hi - e * 0.2], [0, hi], [-e * 0.6, hi - e * 0.2], [-e, hi - e], [-e * 1.12, mid]].map(([p, y]) => { const q = r + p + lean * (y - y0(0)); return [sn * q, y, cs * q]; })); } return loft(rings); };

// 模子：同样的东西只搭一次，之后盖印
const molds = new Map();
function stamp(key, make, x = 0, y = 0, z = 0, ry = 0) {
  if (!molds.has(key)) { const was = k; k = new Kit(null); make(); molds.set(key, [...k.bins].map(([n, b]) => ({ n, m: b.m, cast: b.cast, g: mergeGeometries(b.list) }))); k = was; }
  k.at(x, y, z, ry, () => { for (const b of molds.get(key)) { if (!k.bins.has(b.n)) k.bins.set(b.n, { m: b.m, cast: b.cast, list: [] }); k.bins.get(b.n).list.push(b.g.clone().applyMatrix4(here())); } });
}
// 瓶子花瓶：给几个控制点，顺成圆滑的轮廓再旋出来
const vase = (pts, c, o = {}) => k.lathe(new THREE.SplineCurve(pts.map(p => new THREE.Vector2(...p))).getPoints(pts.length * 3).map(p => [Math.max(0, p.x), p.y]), c, 0, 0, 0, { m: 'satin', n: 24, ...o });
// 走路要绕开的地方（局部坐标）。圆的写 r
function solid(o) { const m = here().elements, x = o.x ?? 0, z = o.z ?? 0, p = { x: m[0] * x + m[8] * z + m[12], z: m[2] * x + m[10] * z + m[14] }; W.solids.push(o.r ? { ...p, r: o.r } : { ...p, ry: Math.atan2(m[8], m[10]) + (o.ry ?? 0), w: o.w, d: o.d }); }

// 接地的软影子：全场攒成一个网格。s 是边缘晕开多宽
function shade(w, d, o = {}) {
  const { x = 0, y = 0.007, z = 0, s = 0.1, a = 0.42, ry = 0 } = o, m = here(), v = new THREE.Vector3(), base = soft.p.length / 3, cs = Math.cos(ry), sn = Math.sin(ry), side = l => { const q = Math.min(s, l / 2); return [-l / 2 - s, -l / 2 + q, l / 2 - q, l / 2 + s]; }, X = side(w), Z = side(d), U = [0, 0.5, 0.5, 1];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { v.set(x + X[i] * cs + Z[j] * sn, y, z - X[i] * sn + Z[j] * cs).applyMatrix4(m); soft.p.push(v.x, v.y, v.z); soft.u.push(U[i], U[j]); soft.c.push(1, 1, 1, a); }
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const q = base + i * 4 + j; soft.i.push(q, q + 1, q + 4, q + 1, q + 5, q + 4); }
}
const shade2 = (w, h, x, y, a) => k.at(x, y, 0, 0, () => shade(w, h, { y: 0, s: 0.07, a }), { rx: PI / 2 });     // 贴着墙面的影子
const drop = (x, y, z, r, a = 0.3) => shade(r * 2, r * 2, { x, y: y + 0.0012, z, s: r * 0.7, a });     // 桌面上小东西底下的影子

// ================================================================ 叶子：全部攒成一个网格，一张小图里分四种叶脉
const cols = new Map(), col = c => { if (!cols.has(c)) cols.set(c, new THREE.Color(c)); return cols.get(c); };
function sheet(rows, n, at, cell, c0, c1, b = 1) {
  const base = bag.p.length / 3, m = here(), v = new THREE.Vector3(), a = col(c0), e = col(c1);
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= n; j++) { const t = i / rows; v.set(...at(t, j / n)).applyMatrix4(m); bag.p.push(v.x, v.y, v.z); bag.u.push((cell + 0.03 + 0.94 * j / n) / 4, 0.01 + 0.98 * t); bag.c.push(lerp(a.r, e.r, t) * b, lerp(a.g, e.g, t) * b, lerp(a.b, e.b, t) * b); }
  for (let i = 0; i < rows; i++) for (let j = 0; j < n; j++) { const q = base + i * (n + 1) + j; bag.i.push(q, q + 1, q + n + 1, q + 1, q + n + 2, q + n + 1); }
}
const table = l => t => { const x = clamp(t) * (l.length - 1), i = Math.min(l.length - 2, x | 0), f = x - i; return lerp(l[i], l[i + 1], f * f * (3 - 2 * f)); };
const LEAF = { oval: table([0.06, 0.62, 0.95, 1, 0.82, 0.46, 0.02]), fiddle: table([0.05, 0.42, 0.5, 0.46, 0.62, 0.9, 1, 0.9, 0.5, 0.02]), blade: table([0.62, 0.86, 1, 0.97, 0.8, 0.45, 0.02]), strip: table([0.5, 1, 0.75, 0.05]) };
// 一片叶：从 o 朝方位 a 长出去。lean 是起头离竖直多少，bend 是一路弯下去多少，fold 是两边翘起多少
function leaf([ox, oy, oz], a, { l, w, lean = 0.5, bend = 0.6, fold = 0.25, wave = 0, roll = 0, n = 6, half = 2, prof = LEAF.oval, cell = 0, c0 = '#3E7449', c1 = '#6DA563', b = 1 }) {
  const sa = Math.sin(a), ca = Math.cos(a), cr = Math.cos(roll), sr = Math.sin(roll), mid = [[0, 0]], sd = R() * 9;
  for (let i = 0; i < n; i++) { const g = lean + bend * (i + 0.5) / n, q = mid[i]; mid.push([q[0] + Math.sin(g) * l / n, q[1] + Math.cos(g) * l / n]); }
  sheet(n, half ? half * 2 : 1, (t, j) => { const i = Math.round(t * n), g = lean + bend * t, s = j * 2 - 1, q = s * w / 2 * prof(t), up = Math.abs(q) * fold + Math.sin(t * 11 + sd + s) * Math.abs(s) * wave, x = q * cr - up * sr, y = q * sr + up * cr, f = mid[i][0] - Math.cos(g) * y; return [ox + sa * f + ca * x, oy + mid[i][1] + Math.sin(g) * y, oz + ca * f - sa * x]; }, cell, c0, c1, b);
}
const leafTex = () => canvasTex(1024, 512, (g, w, h) => {
  const r = rng(6), c = w / 4; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  const cell = (i, fn) => { g.save(); g.beginPath(); g.rect(i * c, 0, c, h); g.clip(); g.translate(i * c, 0); fn(); g.restore(); }, base = v => { g.fillStyle = v; g.fillRect(0, 0, c, h); }, ln = (x0, y0, x1, y1, x2, y2, s, lw) => { g.strokeStyle = s; g.lineWidth = lw; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(x1, y1, x2, y2); g.stroke(); };
  cell(0, () => { base('#D8DDD2'); for (let i = 0; i < 13; i++) for (const s of [-1, 1]) { const y = h - i * 40 - 6; ln(c / 2, y, c / 2 + s * 60, y - 26, c / 2 + s * 130, y - 74, '#FBFFF0', 3.4); ln(c / 2, y - 6, c / 2 + s * 60, y - 34, c / 2 + s * 130, y - 84, 'rgba(120,140,110,.35)', 5); } ln(c / 2, h, c / 2, h / 2, c / 2, 0, '#FFFFE8', 8); });                      // 羽状脉
  cell(1, () => { base('#E4E8DE'); for (let i = 0; i < 26; i++) { const x = r() * c; ln(x, 0, x, h / 2, x, h, r() < 0.5 ? 'rgba(120,140,100,.25)' : 'rgba(255,255,240,.7)', 1 + r() * 3); } ln(c / 2, h, c / 2, h / 2, c / 2, 0, '#FFFFE8', 9); });                                          // 平行脉
  cell(2, () => { base('#7FA383'); for (let i = 0; i < 46; i++) { const y = i * 11.4 + r() * 6, t = 3 + r() * 6; g.fillStyle = r() < 0.75 ? 'rgba(46,84,60,.72)' : 'rgba(196,214,178,.5)'; g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= c; x += 16) g.lineTo(x, y + jag(r) * 7); for (let x = c; x >= 0; x -= 16) g.lineTo(x, y + t + jag(r) * 7); g.fill(); } g.fillStyle = '#E6DB95'; g.fillRect(0, 0, 22, h); g.fillRect(c - 22, 0, 22, h); });      // 虎尾兰：横纹加黄边
  cell(3, () => { base('#D6DCD0'); ln(c / 2, h, c / 2, h / 2, c / 2, 0, '#F6FCE6', 7); for (let i = 0; i < 7; i++) for (const s of [-1, 1]) ln(c / 2, h - i * 70, c / 2 + s * 60, h - i * 70 - 40, c / 2 + s * 130, h - i * 70 - 66, 'rgba(250,255,236,.6)', 2.4); g.fillStyle = '#F6FCE6'; g.fillRect(0, h - 8, c, 8); });    // 龟背竹的一瓣
});
const jag = r => r() - 0.5;

// ================================================================ 印刷品：海报一张图，牌子和小字一张图
const disc = (g, x, y, r, c, a = 0, b = TAU) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, y); g.arc(x, y, r, a, b); g.fill(); };
const lines = (g, r, x, y, w, n, gap, c, t = 5) => { g.fillStyle = c; for (let i = 0; i < n; i++) g.fillRect(x, y + i * gap, w * (i === n - 1 ? 0.35 + r() * 0.3 : 0.78 + r() * 0.22), t); };     // 看不清内容的排版块
const POSTERS = [
  ['p0', 682, 955, (g, w, h) => {                                          // 晨光里的城市
    const s = g.createLinearGradient(0, 0, 0, h); s.addColorStop(0, '#F9E7CF'); s.addColorStop(0.62, '#FFD0A6'); s.addColorStop(1, '#F3B489'); g.fillStyle = s; g.fillRect(0, 0, w, h); disc(g, w * 0.62, h * 0.36, 150, '#F08A3C');
    const r = rng(12); [['#E9A88A', 0.52, 90], ['#B98AA6', 0.62, 70], ['#6D73A6', 0.72, 84], ['#33407A', 0.83, 64]].forEach(([c, y, bw], n) => { let x = -20; while (x < w) { const b = bw * (0.6 + r() * 0.8), t = h * y - r() * h * 0.13; g.fillStyle = c; g.fillRect(x, t, b + 1, h); if (r() < 0.4) g.fillRect(x + b / 2 - 2, t - 34, 4, 36); if (n > 1) { g.fillStyle = n > 2 ? '#FFD9A8' : '#A9AACB'; for (let i = 0; i < 5; i++) for (let j = 0; j < 12; j++) if (r() < 0.28) g.fillRect(x + 8 + i * (b - 12) / 5, t + 14 + j * 24, (b - 12) / 5 - 7, 11); } x += b + r() * 10; } });
    g.strokeStyle = '#33407A'; g.lineWidth = 4; for (const [x, y] of [[150, 180], [196, 152], [244, 190]]) { g.beginPath(); g.moveTo(x - 20, y - 8); g.quadraticCurveTo(x - 9, y - 16, x, y); g.quadraticCurveTo(x + 9, y - 16, x + 20, y - 8); g.stroke(); }
  }],
  ['p1', 682, 955, (g, w, h) => {                                          // 四分之一圆拼格
    g.fillStyle = '#F3E9DA'; g.fillRect(0, 0, w, h); const s = 138, r = rng(42), cs = ['#33407A', '#F08A3C', '#FFD0A6', '#FFF8EC', '#8FB4DE', '#E8B7A0', '#7FA08C']; g.translate((w - s * 4) / 2, (h - s * 6) / 2);
    for (let j = 0; j < 6; j++) for (let i = 0; i < 4; i++) { const b = r() * 7 | 0, c = (b + 1 + (r() * 5 | 0)) % 7, q = r() * 5 | 0; g.fillStyle = cs[b]; g.fillRect(i * s, j * s, s + 0.5, s + 0.5); if (q < 4) { const a = [0, PI / 2, PI * 1.5, PI][q]; disc(g, (i + q % 2) * s, (j + (q >> 1)) * s, s, cs[c], a, a + PI / 2); } else { disc(g, (i + 0.5) * s, (j + 0.5) * s, s * 0.36, cs[c]); disc(g, (i + 0.5) * s, (j + 0.5) * s, s * 0.16, cs[b]); } }
  }],
  ['p2', 682, 955, (g, w, h) => {                                          // 夜里的窗：每格一户人家
    g.fillStyle = '#26325F'; g.fillRect(0, 0, w, h); const r = rng(8), nx = 5, ny = 7, m = 54, gx = (w - m * 2 + 22) / nx, gy = (h - m * 2 + 22) / ny, cs = ['#FFD9A0', '#FFE9C4', '#F6B27A', '#8FB4DE', '#3B4A80', '#3B4A80', '#33407A', '#E8B7A0'];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = m + i * gx, y = m + j * gy, a = gx - 22, b = gy - 22, c = pickR(r, cs); g.save(); g.beginPath(); g.rect(x, y, a, b); g.clip(); g.fillStyle = c; g.fillRect(x, y, a, b); const lit = !['#3B4A80', '#33407A'].includes(c), q = r() * 6 | 0; g.fillStyle = lit ? '#33407A' : '#46558C';
      if (q === 0) { disc(g, x + a * 0.5, y + b * 0.62, 17, g.fillStyle); g.beginPath(); g.ellipse(x + a * 0.5, y + b * 1.04, 32, 36, 0, 0, TAU); g.fill(); } else if (q === 1) { g.fillRect(x + a * 0.62, y + b * 0.74, 24, b * 0.3); for (const t of [-0.7, -0.2, 0.35, 0.8]) { g.beginPath(); g.ellipse(x + a * 0.62 + 12 + t * 20, y + b * 0.58, 7, 24, t, 0, TAU); g.fill(); } } else if (q === 2) { g.fillRect(x + a / 2 - 1.5, y, 3, b * 0.24); g.beginPath(); g.arc(x + a / 2, y + b * 0.38, 25, PI, 0); g.fill(); } else if (q === 3) { g.beginPath(); g.ellipse(x + a * 0.35, y + b * 0.88, 27, 19, 0, 0, TAU); g.fill(); disc(g, x + a * 0.6, y + b * 0.74, 12, g.fillStyle); g.beginPath(); g.moveTo(x + a * 0.6 - 11, y + b * 0.71); g.lineTo(x + a * 0.6 - 8, y + b * 0.58); g.lineTo(x + a * 0.6, y + b * 0.68); g.lineTo(x + a * 0.6 + 8, y + b * 0.58); g.lineTo(x + a * 0.6 + 11, y + b * 0.71); g.fill(); } else if (q === 4) for (let t = 0; t < 7; t++) g.fillRect(x, y + t * 9, a, 3); g.restore(); }
  }],
  ['l0', 1022, 682, (g, w, h) => {                                         // 海边的电车
    const s = g.createLinearGradient(0, 0, 0, h); s.addColorStop(0, '#8FB4DE'); s.addColorStop(0.5, '#F3E9DA'); s.addColorStop(1, '#FFD0A6'); g.fillStyle = s; g.fillRect(0, 0, w, h); disc(g, 760, 200, 62, '#FFF8EC');
    [['#A9BEDC', 330, 60, 0.4, 3], ['#7C95C4', 390, 50, 2.2, 4], ['#5C6BA8', 446, 34, 4, 3]].forEach(([c, y, a, p, f]) => { g.fillStyle = c; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 8) g.lineTo(x, y - a * Math.sin(x / w * f + p) - a * 0.3 * Math.sin(x / w * 13 + p)); g.lineTo(w, h); g.fill(); });
    g.fillStyle = '#33407A'; g.fillRect(0, 498, w, 200); g.fillStyle = '#8FB4DE'; const r = rng(3); for (let i = 0; i < 46; i++) g.fillRect(r() * w, 540 + r() * 130, 20 + r() * 70, 3);
    g.fillStyle = '#F3E9DA'; g.fillRect(0, 486, w, 12); for (let i = 0; i < 3; i++) { const x = 236 + i * 190; g.fillStyle = i ? '#FFF8EC' : '#F08A3C'; g.beginPath(); g.roundRect(x, 404, 182, 74, 12); g.fill(); g.fillStyle = '#F08A3C'; g.fillRect(x + 4, 454, 174, 9); g.fillStyle = '#33407A'; for (let j = 0; j < 4; j++) g.fillRect(x + 14 + j * 40, 418, 31, 26); disc(g, x + 36, 480, 9, '#26325F'); disc(g, x + 146, 480, 9, '#26325F'); }
  }],
  ['l1', 1022, 682, (g, w, h) => {                                         // 抽象：几块石头和一道光
    g.fillStyle = '#F6EFE2'; g.fillRect(0, 0, w, h); const blob = (x, y, a, b, t, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, a, b, t, 0, TAU); g.fill(); };
    g.fillStyle = '#FFD0A6'; g.fillRect(0, 430, w, 260); blob(300, 420, 190, 132, -0.12, '#33407A'); blob(520, 470, 150, 92, 0.1, '#D98F5F'); blob(690, 432, 104, 128, 0.2, '#8FA9C9'); blob(360, 262, 104, 62, 0.16, '#E8B7A0'); blob(392, 172, 58, 40, -0.1, '#7FA08C'); disc(g, 820, 176, 74, '#F08A3C');
    g.strokeStyle = '#33407A'; g.lineWidth = 5; g.beginPath(); g.moveTo(60, 590); g.bezierCurveTo(300, 540, 520, 640, 962, 566); g.stroke(); g.lineWidth = 2.5; for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(640 + i * 26, 60); g.lineTo(560 + i * 26, 330); g.stroke(); }
  }],
];
const pickR = (r, l) => l[r() * l.length | 0];
// 照片和白板角上画的小助手：橙色方块身子、两只小手、四条短腿。脚底在 y + 23s
function crab(g, x, y, s, o = {}) {
  g.save(); g.translate(x, y); g.rotate(o.r ?? 0); g.scale(s, s); g.fillStyle = o.c ?? '#E08660'; g.beginPath(); g.roundRect(-25, -18, 50, 32, 5); g.fill(); const [l, r] = o.up ?? [0, 0]; g.fillRect(-33, -6 - l * 14, 9, 11); g.fillRect(24, -6 - r * 14, 9, 11); for (const q of [-20, -9, 4, 15]) g.fillRect(q, 12, 6, 11);
  if (!o.back) { g.fillStyle = g.strokeStyle = '#2B2036'; g.lineWidth = 3; for (const q of [-10, 10]) if (o.joy) { g.beginPath(); g.moveTo(q - 5, -2); g.lineTo(q, -8); g.lineTo(q + 5, -2); g.stroke(); } else g.fillRect(q - 2.5, -9, 5, 10); } o.add?.(g); g.restore();
}
const wash = (g, w, h, ...c) => { const s = g.createLinearGradient(0, 0, 0, h); c.forEach((v, i) => s.addColorStop(i / (c.length - 1), v)); g.fillStyle = s; g.fillRect(0, 0, w, h); }, poly = (g, c, ...p) => { g.fillStyle = c; g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.fill(); };
const mast = (g, x, y, h, c = '#D8573F') => { const w = h * 0.36, at = t => w / 2 * (0.06 + 0.94 * t ** 2.2); for (const s of [-1, 1]) { g.fillStyle = c; g.beginPath(); g.moveTo(x, y - h * 1.14); for (let i = 0; i <= 12; i++) g.lineTo(x + s * at(i / 12), y - h + h * i / 12); for (let i = 12; i >= 0; i--) g.lineTo(x + s * at(i / 12) * 0.62, y - h + h * i / 12); g.fill(); } for (const t of [0.42, 0.7, 0.8]) { g.fillStyle = t === 0.42 || t === 0.7 ? '#FFF8EC' : c; g.fillRect(x - at(t) * 1.25, y - h + h * t, at(t) * 2.5, h * 0.035); } };      // 窗外那座塔
const PHOTOS = [
  ['ph0', 400, 300, (g, w, h) => {                                         // 全员合影
    wash(g, w, h, '#F8EEDD', '#EFDFC6'); g.fillStyle = '#A9CBE8'; g.fillRect(40, 26, 320, 130); const r = rng(4); for (let i = 0; i < 15; i++) { const t = 40 + r() * 60; g.fillStyle = ['#D9E4EF', '#C2D3E6', '#E9EEF2'][i % 3]; g.fillRect(40 + i * 21.4, 156 - t, 19, t); } mast(g, 282, 156, 96); g.fillStyle = '#5F6673'; for (const x of [40, 146, 252, 356]) g.fillRect(x, 26, 5, 130); g.fillStyle = '#D9BE96'; g.fillRect(0, 214, w, 86);
    [[88, 0, 0], [160, 0, 1], [236, 1, 1], [310, 1, 0]].forEach(([x, a, b], i) => crab(g, x, 172, 1.05, { up: [a, b], joy: i % 2 })); [[58, 1], [130, 0], [204, 1], [278, 0], [348, 1]].forEach(([x, j], i) => crab(g, x, 232, 1.25, { joy: j, up: i === 2 ? [1, 1] : i === 4 ? [0, 1] : [0, 0], add: i === 1 ? q => { q.fillStyle = '#33407A'; q.fillRect(-27, -22, 54, 7); q.fillRect(14, -17, 20, 4); } : i === 3 ? q => { q.strokeStyle = '#F2D27A'; q.lineWidth = 5; q.beginPath(); q.arc(0, -14, 24, PI, 0); q.stroke(); } : null }));
  }],
  ['ph1', 300, 400, (g, w, h) => {                                         // 傍晚，两只趴在窗边看塔
    wash(g, w, h, '#5C6BA8', '#E8A58C', '#FFD9A8', '#FFE6BF'); disc(g, 78, 214, 26, '#FFF3D8'); const r = rng(9); for (const [c, y] of [['#B98AA6', 250], ['#6D73A6', 288]]) for (let x = 0; x < w; x += 26) { const t = r() * 60; g.fillStyle = c; g.fillRect(x, y - t, 24, h); g.fillStyle = '#FFD9A8'; for (let i = 0; i < 4; i++) if (r() < 0.5) g.fillRect(x + 5 + (i % 2) * 9, y - t + 10 + i * 13, 5, 6); } mast(g, 190, 300, 190, '#C94A38'); g.fillStyle = '#3C3550'; g.fillRect(0, 318, w, 82); crab(g, 96, 300, 1.3, { back: 1, c: '#E08660' }); crab(g, 176, 303, 1.15, { back: 1, c: '#E08660', up: [0, 1] });
  }],
  ['ph2', 400, 300, (g, w, h) => {                                         // 爬到山顶
    wash(g, w, h, '#7FB4E0', '#DDEBF2'); disc(g, 78, 62, 30, '#FFF8EC'); poly(g, '#A9BEDC', 0, 190, 90, 110, 170, 176, 260, 86, 400, 190, 400, 300, 0, 300); poly(g, '#FFF8EC', 260, 86, 226, 124, 248, 118, 262, 130, 280, 116, 302, 118); poly(g, '#7FA08C', 0, 226, 110, 176, 230, 222, 400, 178, 400, 300, 0, 300); poly(g, '#5F8A6C', 0, 300, 70, 262, 200, 214, 330, 256, 400, 300);
    crab(g, 150, 214, 0.95, { joy: 1, r: -0.12 }); crab(g, 206, 196, 1.1, { joy: 1, up: [1, 1] }); crab(g, 264, 216, 0.95, { r: 0.14, add: q => { q.fillStyle = '#33407A'; q.fillRect(-20, -34, 40, 17); } }); g.fillStyle = '#8A6E55'; g.fillRect(238, 118, 4, 66); poly(g, '#F2C14E', 242, 120, 284, 132, 242, 146);
  }],
  ['ph3', 400, 300, (g, w, h) => {                                         // 海边
    wash(g, w, h, '#8FC4E8', '#E6F1F2'); g.fillStyle = '#4E93C4'; g.fillRect(0, 130, w, 80); g.fillStyle = '#77B2D6'; for (let i = 0; i < 9; i++) g.fillRect(i * 47 - 10, 142 + (i * 17) % 50, 34, 3); poly(g, '#FFF8EC', 0, 196, 120, 206, 260, 194, 400, 208, 400, 216, 0, 210); poly(g, '#EED9AE', 0, 204, 120, 214, 260, 202, 400, 216, 400, 300, 0, 300); g.save(); g.translate(96, 236); g.rotate(-0.16); g.fillStyle = '#F6F1E7'; g.fillRect(-3, -110, 6, 124); disc(g, 0, -86, 66, '#E4715A', PI, TAU); g.fillStyle = '#FFF8EC'; poly(g, '#FFF8EC', 0, -152, -24, -86, 24, -86); g.restore();
    crab(g, 108, 244, 1.05, {}); crab(g, 222, 232, 1.15, { joy: 1, up: [1, 1] }); crab(g, 334, 240, 1.1, { joy: 1, up: [1, 0] }); disc(g, 278, 148, 18, '#FFF8EC'); disc(g, 278, 148, 18, '#F2C14E', 0, 1.6); disc(g, 278, 148, 18, '#33407A', 3.1, 4.7);
  }],
  ['ph4', 300, 400, (g, w, h) => {                                         // 生日
    wash(g, w, h, '#EBD9C0', '#F6E9D3'); const r = rng(17); for (let i = 0; i < 40; i++) { g.fillStyle = ['#E4715A', '#F2C14E', '#7FA08C', '#8FB4DE'][i % 4]; g.fillRect(r() * w, r() * 210, 8, 5); } crab(g, 150, 178, 2.5, { joy: 1, up: [1, 1], add: q => { poly(q, '#33407A', -13, -18, 13, -18, 2, -48); disc(q, 2, -48, 5, '#F2C14E'); } }); g.fillStyle = '#C79B6B'; g.fillRect(0, 332, w, 68); g.fillStyle = '#FFF8EC'; g.beginPath(); g.roundRect(82, 276, 136, 62, 9); g.fill(); g.fillStyle = '#EFB6C4'; g.fillRect(82, 292, 136, 12); for (let i = 0; i < 4; i++) { g.fillStyle = '#8FB4DE'; g.fillRect(104 + i * 29, 250, 6, 27); disc(g, 107 + i * 29, 244, 6, '#F2A33C'); }
  }],
  ['ph5', 400, 300, (g, w, h) => {                                         // 搬家那天
    wash(g, w, h, '#F3EADB', '#E5D7C0'); g.fillStyle = '#C8AE88'; g.fillRect(0, 226, w, 74); g.fillStyle = '#B98B58'; g.fillRect(18, 150, 86, 80); g.fillRect(34, 92, 66, 58); g.fillStyle = '#D9B98C'; g.fillRect(54, 150, 12, 80); g.fillRect(60, 92, 12, 58); g.fillStyle = '#C99A63'; g.fillRect(172, 132, 128, 62); g.fillStyle = '#E3C79C'; g.fillRect(228, 132, 14, 62); crab(g, 172, 212, 1.4, { up: [1, 1] }); crab(g, 302, 212, 1.4, { up: [1, 1], joy: 1 }); g.fillStyle = '#5F9A60'; for (const a of [-0.7, 0, 0.6]) { g.beginPath(); g.ellipse(358 + a * 26, 92 - Math.abs(a) * -14, 9, 34, a, 0, TAU); g.fill(); } g.fillStyle = '#C48D6E'; g.fillRect(338, 122, 40, 34); g.fillStyle = '#8A6E55'; g.fillRect(326, 156, 64, 6);
  }],
];
// 玻璃白板上的草稿：手抖的框、箭头、涂掉又重写的地方，字一概看不清
const sketch = (g, w, h) => {
  const r = rng(31), pen = (c, l = 4) => { g.strokeStyle = c; g.lineWidth = l; g.lineCap = g.lineJoin = 'round'; }, ln = (...p) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) { const x0 = p[i - 2], y0 = p[i - 1]; for (let q = 1; q <= 6; q++) g.lineTo(lerp(x0, p[i], q / 6) + jag(r) * 3, lerp(y0, p[i + 1], q / 6) + jag(r) * 3); } g.stroke(); };
  const word = (x, y, l, s = 18) => { for (let q = x; q < x + l; q += s * 1.15) { g.beginPath(); for (let i = 0; i < 3 + r() * 2; i++) { const a = q + r() * s * 0.8, b = y + jag(r) * s; r() < 0.5 ? (g.moveTo(a - s * 0.3, b), g.lineTo(a + s * 0.42, b + jag(r) * 4)) : (g.moveTo(a, b - s * 0.4), g.lineTo(a + jag(r) * 8, b + s * 0.5)); } g.stroke(); } }, bx = (x, y, a, b) => ln(x, y, x + a, y + 3, x + a - 3, y + b, x + 2, y + b - 2, x - 2, y - 5), go = (x0, y0, x1, y1) => { ln(x0, y0, x1, y1); const a = Math.atan2(y1 - y0, x1 - x0); for (const s of [-1, 1]) ln(x1, y1, x1 - Math.cos(a + s * 0.5) * 20, y1 - Math.sin(a + s * 0.5) * 20); };
  g.fillStyle = '#F4F8F6'; g.fillRect(0, 0, w, h); for (let i = 0; i < 26; i++) { g.strokeStyle = 'rgba(70,90,120,.018)'; g.lineWidth = 34; g.beginPath(); const x = 640 + r() * 300, y = 470 + r() * 190; g.moveTo(x, y); g.quadraticCurveTo(x + 90, y - 60, x + 200, y + jag(r) * 50); g.stroke(); }
  pen('#2F3A66', 5); word(60, 66, 270, 30); pen('#E07A45', 5); ln(56, 104, 350, 98);
  pen('#2F3A66'); bx(70, 170, 190, 96); word(94, 206, 130); word(94, 238, 90); bx(370, 160, 200, 110); word(394, 198, 150); word(394, 232, 100); bx(690, 176, 180, 92); word(712, 210, 120); word(712, 242, 90); go(266, 218, 360, 214); go(578, 214, 680, 220); ln(470, 330, 556, 384, 468, 440, 384, 382, 470, 330); word(432, 384, 70, 16); go(468, 276, 470, 322); go(382, 384, 170, 278); word(236, 372, 60, 15);
  pen('#C94B4B'); go(556, 384, 742, 384); bx(752, 340, 176, 92); word(776, 386, 124, 20); g.beginPath(); g.ellipse(840, 388, 124, 78, -0.06, 0.2, TAU + 0.5); g.stroke(); pen('#3E7F68'); for (let i = 0; i < 4; i++) { bx(70, 500 + i * 48, 22, 22); word(112, 512 + i * 48, 170 + r() * 110, 19); if (i < 2) { ln(72, 512 + i * 48, 82, 524 + i * 48, 104, 492 + i * 48); } }
  pen('#2F3A66', 3.5); ln(470, 520, 470, 690, 700, 690); pen('#E07A45', 5); ln(480, 670, 530, 636, 575, 652, 630, 586, 690, 548); pen('#2F3A66', 3.5); word(1010, 640, 210, 20); word(1010, 676, 150, 20); crab(g, 960, 652, 0.95, { joy: 1, up: [0, 1] });
};
const weave = (g, w, h) => {                                               // 藤编：细条一上一下绕着立筋
  const r = rng(12), n = 26, m = 22, a = w / n, b = h / m; g.fillStyle = '#C2B391'; g.fillRect(0, 0, w, h); for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const up = (i + j) % 2, v = r() * 14 | 0, x = i * a, y = j * b, s = g.createLinearGradient(x, 0, x + a, 0), hi = `rgb(${up ? 244 - v : 228 - v},${up ? 236 - v : 218 - v},${up ? 218 - v : 196 - v})`, lo = up ? '#DACDB0' : '#C8BA99'; s.addColorStop(0, lo); s.addColorStop(0.5, hi); s.addColorStop(1, lo); g.fillStyle = s; g.fillRect(x, y + (up ? 0.4 : 1.4), a, b - (up ? 1.2 : 3)); g.fillStyle = 'rgba(255,250,235,.28)'; if (up) g.fillRect(x + a * 0.2, y + 2, a * 0.6, 2); }
};
const credits = [zh`角色设计　ZipZipPipe`, zh`参考图像　ApprenTice`, zh`三维模型　lazy088`, zh`用到的工具　Claude Code, GPT, Tripo`];      // 照 hero/LICENSE.md，那边改了这里跟着改
const NOTE = ['#FFE58A', '#FFC2D4', '#BFE3F5', '#CDEBC6'];
const label = (c, t, fg = C.navy) => (g, w, h) => { g.fillStyle = c; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 ${h * 0.5}px ${FONT.body}`; g.fillText(t, w / 2, h * 0.53); };
const TEXTS = names => [
  ['credit', 560, 720, (g, w, h) => {                                      // 署名：一字不改
    g.fillStyle = '#FFFBF4'; g.fillRect(0, 0, w, h); g.fillStyle = '#F08A3C'; g.fillRect(56, 60, 46, 7); g.fillStyle = C.navy; g.textBaseline = 'middle'; g.textAlign = 'left';
    credits.forEach((s, i) => { const [a, b] = s.split('　'); g.font = `500 26px ${FONT.body}`; g.globalAlpha = 0.68; g.fillText(a, 56, 122 + i * 104); g.globalAlpha = 1; g.font = `700 38px ${FONT.body}`; g.fillText(b, 56, 164 + i * 104); });
    g.globalAlpha = 0.22; g.fillRect(56, 548, w - 112, 2); g.globalAlpha = 1; g.font = `500 29px ${FONT.body}`; g.fillText('CC BY-NC-SA 4.0', 56, 594); g.font = `38px ${FONT.head}`; g.fillText(zh`非官方同人`, 56, 650);
  }],
  ['flow', 1280, 750, sketch], ...PHOTOS, ['weave', 400, 300, weave], ['tote', 160, 160, (g, w, h) => { g.fillStyle = '#F6EFE2'; g.fillRect(0, 0, w, h); crab(g, 80, 72, 1.7, { joy: 1 }); lines(g, rng(5), 46, 126, 70, 1, 0, '#8A7A68', 5); }],
  ['dial', 512, 512, (g, w) => { g.fillStyle = '#FFFBF4'; g.fillRect(0, 0, w, w); g.translate(w / 2, w / 2); for (let i = 0; i < 60; i++) { g.save(); g.rotate(i * PI / 30); const b = i % 5 === 0; g.fillStyle = C.navy; g.globalAlpha = b ? 1 : 0.35; g.fillRect(b ? -4 : -1.5, -w * 0.44, b ? 8 : 3, i % 15 === 0 ? 52 : b ? 34 : 14); g.restore(); } }],
  ['num', 640, 320, (g, w, h) => { g.fillStyle = C.wall; g.fillRect(0, 0, w, h); g.fillStyle = C.slate; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 34px ${FONT.body}`; for (let i = 0; i < 40; i++) g.fillText(String(i + 1).padStart(2, '0'), (i % 8 + 0.5) * 80, ((i >> 3) + 0.53) * 64); }],
  ...NOTE.map((c, i) => ['note' + i, 128, 128, (g, w, h) => { const r = rng(i + 3); g.fillStyle = c; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.05)'; g.fillRect(0, 0, w, 20); g.strokeStyle = C.ink; g.lineWidth = 3; for (let j = 0; j < 3 + i % 2; j++) { g.beginPath(); g.moveTo(16, 42 + j * 22); for (let x = 16; x < 80 + r() * 30; x += 7) g.lineTo(x, 42 + j * 22 + (r() - 0.5) * 11); g.stroke(); } }]),
  ...[0, 1, 2].map(i => ['doc' + i, 300, 424, (g, w, h) => { const r = rng(20 + i); g.fillStyle = '#FFFEFA'; g.fillRect(0, 0, w, h); g.fillStyle = C.ink; g.fillRect(28, 30, 130 + i * 30, 13); lines(g, r, 28, 62, 244, 5, 15, '#A9AFBC'); if (i === 1) { [70, 110, 84, 136, 120].forEach((v, j) => { g.fillStyle = j === 3 ? '#D98F5F' : '#9FB4D4'; g.fillRect(40 + j * 46, 300 - v, 30, v); }); } else { g.fillStyle = i ? '#E6DBC8' : '#C9D6EC'; g.fillRect(28, 154, 244, 104); lines(g, r, 28, 274, 116, 4, 15, '#A9AFBC'); lines(g, r, 158, 274, 114, 4, 15, '#A9AFBC'); } lines(g, r, 28, 338, 244, 4, 15, '#A9AFBC'); }]),
  ...['#F08A3C', '#33407A', '#7FA08C'].map((c, i) => ['mag' + i, 300, 400, (g, w, h) => { const r = rng(30 + i); g.fillStyle = i === 1 ? '#F3E9DA' : c; g.fillRect(0, 0, w, h); if (i === 0) { disc(g, 170, 240, 100, '#FFF8EC'); disc(g, 170, 240, 62, '#33407A'); } else if (i === 1) { g.fillStyle = c; g.fillRect(0, 130, w, 270); disc(g, 210, 150, 54, '#F08A3C'); g.fillStyle = '#8FB4DE'; g.fillRect(40, 210, 70, 190); g.fillRect(130, 260, 60, 140); } else { for (let j = 0; j < 5; j++) disc(g, 60 + j * 48, 330 - j * 44, 40, j % 2 ? '#FFF8EC' : '#E8B7A0'); } g.fillStyle = i === 1 ? C.navy : '#FFF8EC'; g.fillRect(24, 26, 170, 30); g.fillRect(24, 68, 90, 9); lines(g, r, 24, 356, 120, 2, 14, i === 1 ? '#FFF8EC' : 'rgba(255,248,236,.8)', 6); }]),
  ...[[zh.of('bin')`瓶罐`, '#C9DDF0'], [zh.of('bin')`纸类`, '#DCEBD3'], [zh.of('bin')`其他`, '#F3DCC4']].map(([t, c], i) => ['bin' + i, 260, 96, label(c, t)]),
  ['ext', 160, 220, (g, w, h) => { const r = rng(2); g.fillStyle = '#FBFBF8'; g.fillRect(0, 0, w, h); g.fillStyle = '#C62F45'; g.fillRect(0, 0, w, 50); g.fillStyle = '#fff'; g.font = `700 ${EN ? 19 : 30}px ${FONT.body}`; g.textAlign = 'center'; g.textBaseline = 'middle'; zh`灭火器`.split(' ').forEach((t, i, a) => g.fillText(t, w / 2, a.length > 1 ? 14 + i * 19 : 27, w - 8)); for (let i = 0; i < 3; i++) { g.fillStyle = '#DDE3EA'; g.fillRect(12 + i * 48, 64, 40, 52); } lines(g, r, 14, 132, 132, 5, 16, '#8A93A3', 6); }],
  ['mfp', 320, 180, (g, w, h) => { g.fillStyle = '#E8F0F8'; g.fillRect(0, 0, w, h); g.fillStyle = C.slate; g.fillRect(0, 0, w, 26); for (let i = 0; i < 6; i++) { g.fillStyle = i ? '#FFFFFF' : '#9FC1E6'; g.beginPath(); g.roundRect(14 + i % 3 * 74, 40 + (i / 3 | 0) * 66, 64, 56, 8); g.fill(); g.fillStyle = '#7F8FA8'; g.fillRect(26 + i % 3 * 74, 78 + (i / 3 | 0) * 66, 40, 6); disc(g, 46 + i % 3 * 74, 60 + (i / 3 | 0) * 66, 9, '#B9C8DA'); } g.fillStyle = '#7FA08C'; g.beginPath(); g.roundRect(242, 40, 64, 122, 10); g.fill(); }],
  ['brew', 200, 130, (g, w, h) => { g.fillStyle = '#2B3350'; g.fillRect(0, 0, w, h); for (let i = 0; i < 6; i++) { const x = 38 + i % 3 * 62, y = 36 + (i / 3 | 0) * 58; g.fillStyle = '#E6DBC8'; g.beginPath(); g.roundRect(x - 12, y - 11, 24, 22, 5); g.fill(); g.fillStyle = '#8A93AB'; g.fillRect(x - 15, y + 17, 30, 4); } }],
  ['oven', 110, 260, (g, w, h) => { g.fillStyle = '#E9ECF0'; g.fillRect(0, 0, w, h); g.fillStyle = '#26304C'; g.fillRect(12, 14, w - 24, 38); for (let i = 0; i < 9; i++) { g.fillStyle = '#FFFFFF'; g.beginPath(); g.roundRect(14 + i % 3 * 29, 70 + (i / 3 | 0) * 34, 24, 26, 5); g.fill(); } g.fillStyle = '#B9C4D2'; g.fillRect(14, 182, 82, 26); g.fillStyle = '#F6D9BE'; g.fillRect(14, 216, 82, 28); }],
  ['tile', 512, 512, (g, w, h) => { const r = rng(9); g.fillStyle = '#D9D2C6'; g.fillRect(0, 0, w, h); for (let j = 0; j < 8; j++) for (let i = -1; i < 4; i++) { const v = 246 + r() * 8; g.fillStyle = `rgb(${v},${v - 3},${v - 10})`; g.beginPath(); g.roundRect(i * 128 + (j % 2) * 64 + 2, j * 64 + 2, 124, 60, 3); g.fill(); g.fillStyle = 'rgba(255,255,255,.6)'; g.fillRect(i * 128 + (j % 2) * 64 + 5, j * 64 + 4, 116, 3); } }],
  ...names.map((t, i) => ['sign' + i, 900, 180, (g, w, h) => { g.fillStyle = '#ECE4D6'; g.fillRect(0, 0, w, h); g.fillStyle = C.navy; g.textAlign = 'center'; g.textBaseline = 'middle'; if (t.includes('\n')) { g.font = `68px ${FONT.head}`; t.split('\n').forEach((q, j) => g.fillText(q, w / 2, h * (0.32 + j * 0.42), 250)); return; } let s = 96; do g.font = `${s -= 4}px ${FONT.head}`; while (g.measureText(t).width > w - 170 && s > 30); const l = g.measureText(t).width / 2; g.fillText(t, w / 2, h * 0.53); g.fillStyle = '#A8906C'; g.fillRect(w / 2 - l - 54, h / 2 - 1.5, 30, 3); g.fillRect(w / 2 + l + 24, h / 2 - 1.5, 30, 3); }]),
];
function atlas(list, w) {                                                  // 一格格排进一张图，记下每格的位置
  let x = 0, y = 0, row = 0; const cells = list.map(([n, a, b, fn]) => { if (x + a > w) { x = 0; y += row + 4; row = 0; } const c = { n, a, b, fn, x, y }; x += a + 4; row = Math.max(row, b); return c; }), h = y + row;
  const tex = canvasTex(w, h, g => { for (const c of cells) { g.save(); g.beginPath(); g.rect(c.x, c.y, c.a, c.b); g.clip(); g.translate(c.x, c.y); c.fn(g, c.a, c.b); g.restore(); } }).tex;
  const m = airy(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, vertexColors: true })); m.name = 'print';
  for (const c of cells) ART[c.n] = { m, rect: [(c.x + 1) / w, 1 - (c.y + c.b - 1) / h, (c.x + c.a - 1) / w, 1 - (c.y + 1) / h] };
}
const pic = (n, w, h, x, y, z, o = {}) => { let [a, b, c, d] = ART[n].rect; if (o.part) { const [p, q, s, t] = o.part, W2 = c - a, H2 = d - b; [a, b, c, d] = [a + W2 * p, b + H2 * q, a + W2 * s, b + H2 * t]; } k.decal(ART[n].m, [a, b, c, d], w, h, x, y, z, o); };

// ================================================================ 小东西
const mug = (x, y, z, c, ry = 0, o = {}) => k.at(x, y, z, ry, () => { k.lathe([[0, 0.002], [0.03, 0], [0.036, 0.004], [0.039, 0.03], [0.039, 0.09], [0.0375, 0.0925], [0.0355, 0.09], [0.035, 0.012], [0, 0.01]], c, 0, 0, 0, { m: 'gloss', n: 16 }); k.ring(0.024, 0.0048, c, 0.037, 0.048, 0, { m: 'gloss', k: 6, n: 10, arc: PI, rz: -PI / 2 }); if (o.fill) k.cyl(0.0352, 0.0352, 0.002, o.fill, 0, 0.076, 0, { m: 'gloss', n: 18 }); }, o);
const paperCup = (x, y, z, c = C.milk, o = {}) => k.at(x, y, z, 0, () => { k.lathe([[0, 0.004], [0.028, 0], [0.038, 0.088], [0.0405, 0.09], [0.0385, 0.092], [0.0265, 0.008], [0, 0.007]], c, 0, 0, 0, { n: 16 }); if (o.sleeve) k.cyl(0.0372, 0.0325, 0.046, C.oak2, 0, 0.045, 0, { n: 16, open: true }); if (o.lid) k.lathe([[0.0425, 0.088], [0.0425, 0.094], [0.038, 0.102], [0.034, 0.102], [0.033, 0.098], [0, 0.098]], C.ink, 0, 0, 0, { m: 'satin', n: 16 }); });
const bottle = (x, y, z, c = '#8FB4DE', full = 0.8) => k.at(x, y, z, 0, () => { drop(0, 0, 0, 0.033); k.lathe([[0, 0.004], [0.028, 0], [0.0325, 0.01], [0.0325, 0.14], [0.029, 0.165], [0.0135, 0.19], [0.0135, 0.2]], '#E3F1FA', 0, 0, 0, { m: 'glass', n: 14 }); k.cyl(0.0305, 0.0305, 0.15 * full, '#CFE6F5', 0, 0.075 * full + 0.004, 0, { m: 'glass', n: 14 }); k.cyl(0.0333, 0.0333, 0.052, c, 0, 0.09, 0, { m: 'satin', n: 14, open: true }); k.cyl(0.0336, 0.0336, 0.012, C.milk, 0, 0.09, 0, { m: 'satin', n: 14, open: true }); k.cyl(0.0148, 0.0148, 0.018, C.white, 0, 0.206, 0, { m: 'satin', n: 12 }); });
const pen = (x, y, z, ry, c = C.navy) => k.at(x, y, z, ry, () => { k.cyl(0.0045, 0.0045, 0.128, c, 0, 0.0048, 0, { m: 'satin', n: 7, rz: PI / 2 }); k.cyl(0.0008, 0.0042, 0.013, C.alu, -0.07, 0.0048, 0, { m: 'steel', n: 7, rz: PI / 2 }); k.box(0.036, 0.0018, 0.003, C.alu, 0.042, 0.0102, 0, { m: 'steel', r: 0 }); });
const notebook = (x, y, z, ry, c, o = {}) => k.at(x, y, z, ry, () => { shade(0.15, 0.21, { y: 0.0012, s: 0.018, a: 0.3 }); for (const q of [0.0011, 0.0149]) k.box(0.148, 0.0022, 0.21, c, 0, q, 0, { m: 'leather', r: 0 }); k.box(0.002, 0.016, 0.21, c, -0.074, 0.008, 0, { m: 'leather', r: 0 }); k.box(0.143, 0.0116, 0.203, '#F7F1E4', 0.001, 0.008, 0, { m: 'paper', r: 0 }); k.box(0.005, 0.0168, 0.211, o.band ?? C.clay, 0.058, 0.008, 0, { r: 0 }); k.box(0.004, 0.0006, 0.05, o.band ?? C.clay, -0.02, 0.006, 0.118, { r: 0 }); if (o.pen) pen(0.004, 0.016, 0.02, 1.25, o.pen); });
const paper = (x, y, z, ry, n = 'doc0', w = 0.21, h = 0.297) => k.at(x, y, z, ry, () => { k.box(w, 0.001, h, '#FFFEFA', 0, 0.0005, 0, { m: 'paper', r: 0 }); pic(n, w, h, 0, 0.0014, 0, { rx: -PI / 2 }); });
const mag = (i, x, y, z, ry, t = 0.007) => k.at(x, y, z, ry, () => { shade(0.21, 0.28, { y: 0.001, s: 0.014, a: 0.28 }); k.box(0.208, t, 0.278, '#F7F1E4', 0, t / 2, 0, { m: 'paper', r: 0 }); pic('mag' + i % 3, 0.21, 0.28, 0, t + 0.0005, 0, { rx: -PI / 2 }); });
const ream = (x, y, z, ry, c = '#DCE6F2') => k.at(x, y, z, ry, () => { k.box(0.215, 0.05, 0.3, C.white, 0, 0.025, 0, { m: 'satin', r: 0.003 }); k.box(0.217, 0.05, 0.13, c, 0, 0.0253, 0, { m: 'satin', r: 0.003 }); });
const note = (i, x, y, z, rz = 0, s = 0.075) => pic('note' + i % 4, s, s, x, y, z + 0.004, { rz, rx: 0.07 });
const box = (w, h, d, c, x, y, z, o) => k.box(w, h, d, c, x, y + h / 2, z, o);        // y 是底
const tray = (x, y, z, w, d, h, c, o = {}) => k.at(x, y, z, o.ry ?? 0, () => { const t = 0.008; box(w, t, d, c, 0, 0, 0, o); for (const s of [-1, 1]) { box(t, h, d, c, s * (w - t) / 2, 0, 0, { r: 0.002, ...o }); box(w - t * 2, h, t, c, 0, 0, s * (d - t) / 2, { r: 0.002, ...o }); } });      // 敞口的盘子、盒子
const lidBox = (x, y, z, w, h, d, c, o = {}) => k.at(x, y, z, o.ry ?? 0, () => { box(w, h - 0.05, d, c, 0, 0, 0, { r: 0.006 }); if (o.ajar) for (let i = 0; i < 3; i++) k.box(w * 0.5, 0.0012, 0.05, '#FFFEFA', -w * 0.08 + i * 0.02, h - 0.047 + i * 0.002, d / 2 + 0.012 + i * 0.008, { m: 'paper', r: 0, ry: i * 0.05 }); k.at(0, h - 0.05 + (o.ajar ? 0.014 : 0), 0, 0, () => box(w + 0.008, 0.052, d + 0.008, c, 0, 0, 0, { r: 0.008 }), { rx: o.ajar ? -0.07 : 0, rz: o.ajar ? 0.02 : 0 }); box(0.07, 0.034, 0.003, C.milk, 0, h * 0.42, d / 2 + 0.001, { r: 0 }); k.box(0.042, 0.003, 0.0006, C.slate, -0.006, h * 0.42 + 0.021, d / 2 + 0.003, { r: 0 }); });
const fileBox = (x, y, z, c, h = 0.27) => { box(0.095, h, 0.23, c, x, y, z, { r: 0.004, m: 'satin' }); box(0.055, 0.075, 0.002, C.milk, x, y + h * 0.56, z + 0.116, { r: 0 }); k.cyl(0.011, 0.011, 0.002, C.ink, x, y + 0.06, z + 0.1155, { rx: PI / 2, n: 12 }); };
// 一本书：书脊、两片封皮、里面的纸，从上面看得见书页
const book = (t, h, d, c, lite) => { if (lite) { k.box(t, h, d, c, 0, h / 2, 0, { r: 0, m: 'satin' }); k.box(t - 0.005, 0.0012, d - 0.008, '#F5EDDD', 0, h, -0.002, { m: 'paper', r: 0 }); return; } k.box(t, h, 0.0025, c, 0, h / 2, d / 2, { r: 0, m: 'satin' }); for (const s of [-1, 1]) k.box(0.0022, h, d, c, s * (t / 2 - 0.0011), h / 2, 0, { r: 0, m: 'satin' }); k.box(t - 0.004, h - 0.007, d - 0.006, '#F5EDDD', 0, h / 2, -0.001, { m: 'paper', r: 0 }); };
function books(x0, x1, y, z, d, hmax, lean = x1 - x0 > 0.16) {              // 从 x0 立到 x1：散本里夹着成套的，有的没推到头；lean 时最后一两本斜着靠
  let x = x0, last = -1, set = 0, t, h, dd, c, mark; const end = x1 - (lean ? 0.1 : 0), front = z + d / 2;
  while (x < end - 0.015) {
    if (set-- <= 0) { set = R() < 0.3 ? 2 + (R() * 4 | 0) : 0; t = set ? 0.012 + R() * 0.012 : 0.009 + R() * R() * 0.042; h = hmax * (0.56 + 0.44 * R() ** 0.7); dd = d * (0.62 + R() * 0.34); c = R() * SPINE.length | 0; if (c === last) c = (c + 1) % SPINE.length; last = c; mark = R() < 0.65 && [0.08 + R() * 0.22, 0.6 + R() * 0.14]; }
    if (x + t > end) break; k.at(x + t / 2, y, front - dd / 2 - 0.004 - (R() < 0.15 ? 0.03 : R() * 0.01), 0, () => { book(t, h, dd, SPINE[c], true); if (mark) k.box(t * 0.62, h * mark[0], 0.0012, c % 2 ? C.navy : C.milk, 0, h * mark[1], dd / 2 + 0.0015, { r: 0 }); }); x += t + 0.0012;
  }
  if (lean) { const a = 0.16 + R() * 0.24; for (let i = 0, b = x + 0.008; i < 1 + (R() * 2 | 0); i++, b += 0.026) { const l = hmax * (0.86 - i * 0.12); k.at(b + Math.sin(a) * l, y + 0.004, z + 0.01 * i, 0, () => book(0.019, l, d * 0.76, pick(SPINE)), { rz: a }); } }
}
const pile = (x, y, z, n, max = 1) => { const y0 = y; for (let i = 0; i < n && y - y0 < max; i++) { const t = 0.016 + R() * 0.018, w = 0.2 - i * 0.01 + jit(0.01); k.at(x + jit(0.006), y + t / 2, z + jit(0.006), PI / 2 + jit(0.22), () => k.at(0, 0, 0, 0, () => book(t, w, 0.145, SPINE[(i * 5 + (R() * 3 | 0)) % SPINE.length]), { rz: PI / 2 })); y += t + 0.0005; } return y; };      // 平着摞的书
const toy = (x, y, z, ry = 0, s = 1) => k.at(x, y, z, ry, () => { drop(0, 0, 0, 0.036); const c = '#E08660', o = { m: 'satin' }; box(0.08, 0.05, 0.04, c, 0, 0.017, 0, { ...o, r: 0.006 }); for (const q of [-1, 1]) { box(0.013, 0.018, 0.016, c, q * 0.046, 0.034, 0, { ...o, r: 0 }); k.box(0.008, 0.016, 0.002, C.ink, q * 0.016, 0.05, 0.0205, { r: 0 }); for (const e of [0.012, 0.031]) box(0.01, 0.02, 0.018, c, q * e, 0, 0, { ...o, r: 0 }); } }, { s });      // 架子上的小助手摆件
// 书架上的小摆件
const trinket = (x, y, z, n) => [
  () => toy(x, y, z + 0.03, jit(0.4), 1.15),
  () => sprig(x, y, z, 0.05, pick([C.milk, C.clay, C.mist])),
  () => k.at(x, y, z, 0, () => { drop(0, 0, 0, 0.045); vase(pick([[[0.038, 0], [0.062, 0.05], [0.054, 0.11], [0.025, 0.15], [0.029, 0.172], [0.023, 0.168], [0.019, 0.145]], [[0.03, 0], [0.036, 0.03], [0.05, 0.08], [0.042, 0.12], [0.044, 0.126], [0.038, 0.122], [0.034, 0.1]]]), pick([C.slate, C.clay, C.sage, C.stone])); }),
  () => k.at(x, y, z + 0.02, jit(0.3), () => { box(0.17, 0.13, 0.014, pick([C.oak2, C.white]), 0, 0, 0, { m: 'satin', r: 0.003 }); pic('ph' + pick([0, 2, 3, 5]), 0.148, 0.111, 0, 0.065, 0.0075); }, { rx: -0.13 }),
  () => k.at(x, y, z + 0.02, 0.3 + jit(0.2), () => { drop(0, 0, 0, 0.05); box(0.11, 0.066, 0.038, C.dark, 0, 0, 0, { m: 'leather', r: 0.006 }); box(0.11, 0.013, 0.036, C.alu, 0, 0.06, 0, { m: 'metal', r: 0.004 }); k.cyl(0.027, 0.029, 0.034, C.ink, 0.008, 0.034, 0.034, { m: 'satin', rx: PI / 2, n: 20 }); k.cyl(0.02, 0.02, 0.002, '#4A5C86', 0.008, 0.034, 0.0515, { m: 'gloss', rx: PI / 2, n: 18 }); k.cyl(0.007, 0.007, 0.008, C.alu, -0.036, 0.077, 0, { m: 'metal', n: 10 }); }),      // 老相机
  () => k.at(x, y, z + 0.02, jit(0.25), () => { drop(0, 0, 0, 0.05); box(0.1, 0.09, 0.05, C.oak2, 0, 0, 0, { m: 'oak', r: 0.01 }); k.cyl(0.034, 0.034, 0.002, C.milk, 0, 0.046, 0.0255, { rx: PI / 2, n: 24 }); k.box(0.003, 0.022, 0.001, C.navy, 0, 0.056, 0.027, { r: 0 }); k.box(0.003, 0.017, 0.001, C.navy, 0.007, 0.043, 0.027, { r: 0, rz: 1.1 }); }),
][n]();
// 一格书架：从左往右一段段随手放，段和段之间常常空着，同样的不连着来
function stock(a, b, y, D, H, low, last = {}) {
  let x = a, was = ''; const hb = Math.min(H * 0.9, 0.29), kinds = { run: 3, lean: 3, pile: 2, bit: 2, gap: 1.6, files: low ? 2 : 1, box: low ? 5 : 1.3 }, need = { run: 0.12, lean: 0.24, pile: 0.25, bit: 0.16, gap: 0.07, files: 0.2, box: 0.27 };
  while (b - x > 0.07) {
    const l = b - x, ok = Object.keys(kinds).filter(n => need[n] <= l && n !== was && !(n === 'lean' && was === 'run') && !(n === 'run' && was === 'lean') && !(x === a && n === last.first)); if (!ok.length) break; let q = R() * ok.reduce((s, n) => s + kinds[n], 0), n = ok.at(-1); for (const e of ok) if ((q -= kinds[e]) < 0) { n = e; break; } if (x === a) last.first = n; was = n; let w;
    if (n === 'run') { w = Math.min(l, 0.12 + R() * 0.22); books(x, x + w, y, 0, D, hb, false); w += 0.012; }
    else if (n === 'lean') { w = Math.min(l, 0.24 + R() * 0.2); books(x, x + w, y, 0, D, hb, true); }
    else if (n === 'pile') { w = 0.25; const t = pile(x + 0.12, y, 0.01, 2 + (R() * 4 | 0), H - 0.12); if (R() < 0.6 && t - y < H - 0.12) R() < 0.5 && !last.toy++ ? toy(x + 0.12, t, 0.03, jit(0.5), 0.9) : mug(x + 0.12, t, 0.02, pick(MUG), 1 + jit(0.6)); }
    else if (n === 'bit') { w = 0.17; let t = R() * 6 | 0; if (t === last.bit || (!t && last.toy++)) t = 1 + (last.bit + 1) % 5; last.bit = t; trinket(x + 0.09 + jit(0.01), y, 0.01, t); }
    else if (n === 'gap') w = 0.06 + R() * 0.12;
    else if (n === 'files') { const m = 2 + (R() < 0.4 && l > 0.32 ? 1 : 0), e = R() * m | 0; for (let i = 0; i < m; i++) k.at(x + 0.055 + i * 0.099, 0, 0, jit(0.02), () => fileBox(0, y, 0.01 + jit(0.012), i === e ? pick([C.slate, C.clay, C.sage]) : C.milk, Math.min(0.27, H * 0.92))); w = m * 0.1 + 0.02; }
    else { w = Math.min(l, 0.27 + R() * 0.1); lidBox(x + w / 2, y, jit(0.012), w - 0.035, Math.min(H - 0.03, H * (0.5 + R() * 0.28)), D * (0.86 + R() * 0.1), pick([C.cream, C.mist, C.cream, C.sage]), { ry: jit(0.05), ajar: R() < 0.22 }); }
    x += w;
  }
}
const jar = (x, y, z, r, h, c, bits) => k.at(x, y, z, 0, () => { drop(0, 0, 0, r); k.lathe([[0, 0.003], [r * 0.92, 0], [r, 0.008], [r, h * 0.86], [r * 0.86, h * 0.93], [r * 0.86, h]], '#EAF4F8', 0, 0, 0, { m: 'glass', n: 18 }); k.cyl(r * 0.93, r * 0.9, h * 0.55, c, 0, h * 0.285, 0, { n: 16 }); for (let i = 0; i < 9; i++) { const a = i * 2.4, q = r * 0.75 * Math.sqrt(i / 9); k.ball(r * 0.24, bits[i % bits.length], Math.cos(a) * q, h * 0.57 + R() * 0.006, Math.sin(a) * q, { n: 6 }); } k.cyl(r * 0.96, r * 0.96, 0.02, C.oak2, 0, h + 0.008, 0, { m: 'oak', n: 18 }); });
const spread = (x, y, z, ry, a, b) => k.at(x, y, z, ry, () => { shade(0.38, 0.27, { y: 0.001, s: 0.02, a: 0.25 }); for (const s of [-1, 1]) k.at(s * 0.0945, 0.007, 0, 0, () => { k.box(0.19, 0.004, 0.27, '#FFFDF6', 0, 0, 0, { m: 'paper', r: 0 }); pic(s < 0 ? a : b, 0.186, 0.264, 0, 0.0024, 0, { rx: -PI / 2 }); }, { rz: -s * 0.05 }); });      // 翻开的杂志
// 这个圆占的地方（局部坐标）还空着吗：不碰别的家具、柱子，也不堵门
function vacant(x, z, r) {
  const v = new THREE.Vector3(x, 0, z).applyMatrix4(here()), hit = (q, w, d) => { const [a, b] = toLocal(q, v.x, v.z); return Math.abs(a) < w / 2 + r && Math.abs(b) < d / 2 + r; }, I = LAY.items;
  return LAY.inside(v.x, v.z, r) && !LAY.props.some(q => !PROPS[q.k].wall && q.k !== 'rug' && hit(q, q.w, q.d)) && !LAY.columns.some(q => hit({ ry: 0, ...q }, q.w, q.d ?? q.w)) && ![I.door, I.crewDoor, I.lift].some(q => q && hit(q, q.w + 0.1, 1.8));
}

// ---- 小盆栽：架子、柜面、茶几上用
function sprig(x, y, z, s = 0.055, c = C.milk, kind = R() * 3 | 0) {
  k.at(x, y, z, R() * 6, () => {
    drop(0, 0, 0, s); k.lathe([[0, 0], [s * 0.72, 0], [s * 0.78, 0.004], [s * 0.98, s * 1.45], [s, s * 1.5], [s * 0.9, s * 1.5], [s * 0.86, s * 1.3], [0, s * 1.3]], c, 0, 0, 0, { m: 'satin', n: 18 }); k.cyl(s * 0.85, s * 0.85, 0.004, C.soil, 0, s * 1.31, 0, { n: 14 });
    const o = [0, s * 1.3, 0];
    if (kind === 0) for (let i = 0; i < 15; i++) leaf([Math.sin(i * 2.4) * s * 0.3, o[1], Math.cos(i * 2.4) * s * 0.3], i * 2.4, { l: s * (1.7 + R()), w: s * 0.75, lean: 0.12 + 0.75 * R(), bend: 0.9 + R() * 0.6, n: 4, half: 1, b: 0.85 + R() * 0.3 });
    else if (kind === 1) for (let i = 0; i < 9; i++) leaf([Math.sin(i * 2.4) * s * 0.35, o[1], Math.cos(i * 2.4) * s * 0.35], i * 2.4, { l: s * (2 + R() * 1.6), w: s * 0.42, lean: 0.04 + 0.12 * R(), bend: 0.2, fold: 0.5, n: 4, half: 1, prof: LEAF.blade, cell: 2, c0: '#fff', c1: '#fff' });
    else for (let i = 0; i < 9; i++) { const a = i * 2.4, q = s * (0.7 + R() * 1.1), up = s * (2.2 + R() * 1.5); limb([[0, o[1], 0], [Math.sin(a) * q * 0.4, up * 0.75, Math.cos(a) * q * 0.4], [Math.sin(a) * q, up, Math.cos(a) * q]], 0.0022, 0.0014, '#86AD6C', { n: 4, len: 4 }); leaf([Math.sin(a) * q, up, Math.cos(a) * q], a, { l: s * 1.15, w: s * 1.2, lean: 1.1, bend: 0.5, n: 4, half: 1, fold: 0.1, c0: '#5D9A60', c1: '#86BE78', b: 0.85 + R() * 0.3 }); }
  });
}
function vine(x, y, z, s, c, falls) {                                       // 从架子上垂下来的绿萝
  sprig(x, y, z, s, c, 0); k.at(x, y, z, 0, () => { for (const [a, l] of falls) { const dx = Math.sin(a), dz = Math.cos(a), pts = [[dx * s * 0.6, s * 1.4, dz * s * 0.6], [dx * s * 1.7, s * 1.5, dz * s * 1.7], [dx * s * 2.1, -l * 0.4, dz * s * 2.1], [dx * s * 1.8 + jit(0.03), -l, dz * s * 1.8]], cu = curveOf(pts); limb(pts, 0.0024, 0.0015, '#86AD6C', { n: 4, len: 9 }); const m = Math.round(l * 24); for (let i = 1; i <= m; i++) { const q = cu.getPoint(i / m); leaf([q.x, q.y, q.z], a + (i % 2 ? 1 : -1) + jit(0.3), { l: 0.062 * (1.15 - 0.4 * i / m), w: 0.046, lean: 1.5 + R() * 0.6, bend: 0.7, n: 3, half: 1, c0: '#4F8A55', c1: '#93C47C', b: 0.85 + R() * 0.3 }); } } });
}

// ================================================================ 椅子
// 会议椅：弹力网背、软坐垫、四星脚。人坐着面朝 +z
const meetChair = c => () => {
  for (let i = 0; i < 4; i++) k.at(0, 0, 0, PI / 4 + i * PI / 2, () => { k.box(0.27, 0.02, 0.034, C.alu, 0.145, 0.075, 0, { m: 'metal', rz: -0.13, r: 0.007 }); k.cyl(0.02, 0.024, 0.045, C.slate, 0.268, 0.0225, 0, { m: 'satin', n: 12 }); });
  k.cyl(0.036, 0.042, 0.06, C.alu, 0, 0.1, 0, { m: 'metal', n: 16 }); k.cyl(0.021, 0.021, 0.26, C.alu, 0, 0.25, 0, { m: 'metal', n: 12 }); k.box(0.2, 0.028, 0.24, C.slate, 0, 0.382, -0.01, { m: 'satin', r: 0.008 });
  k.put(cushion(0.485, 0.07, 0.475, { r: 0.032, q: 2, puff: 0.012, sag: 0.012 }), c, 0, 0.428, 0.015, { m: 'cloth' });
  k.at(0, 0, 0.2, 0, () => { k.put(wrapBack(0.44, 0.017, u => 0.53 + 0.02 * u ** 4, u => 0.865 - 0.06 * u ** 7, 0.545, { n: 11, lean: 0.12 }), C.slate, 0, 0, 0, { m: 'satin' }); k.put(wrapBack(0.44, 0.027, u => 0.547 + 0.02 * u ** 4, u => 0.847 - 0.06 * u ** 7, 0.505, { n: 11, lean: 0.12 }), '#BCC3CB', 0, 0, 0, { m: 'cloth' }); });      // 深色边框绷着一张网布
  k.tube([[0, 0.372, -0.1], [0, 0.378, -0.23], [0, 0.44, -0.268], [0, 0.6, -0.275], [0, 0.72, -0.29]], 0.013, C.alu, { m: 'metal', n: 8, len: 14 });
  for (const s of [-1, 1]) { k.tube([[s * 0.09, 0.38, 0], [s * 0.24, 0.392, 0], [s * 0.283, 0.44, 0], [s * 0.287, 0.6, -0.005], [s * 0.287, 0.632, 0.0]], 0.0105, C.alu, { m: 'metal', n: 7, len: 16 }); k.box(0.046, 0.022, 0.235, C.slate, s * 0.287, 0.643, 0.02, { m: 'satin', r: 0.01 }); }
};
// 壳椅：一整张弯靠背加四条木腿，圆桌和会客用
const shellChair = (c, c2 = C.oak2) => () => {
  for (const x of [-1, 1]) for (const z of [-1, 1]) limb([[x * 0.13, 0.41, z * 0.13 + 0.01], [x * 0.215, 0, z * 0.21]], 0.0165, 0.0105, c2, { m: 'oak', n: 8, len: 1 });
  k.box(0.3, 0.02, 0.3, C.slate, 0, 0.405, 0.01, { m: 'satin', r: 0.006 }); k.put(cushion(0.47, 0.075, 0.46, { r: 0.034, q: 2, puff: 0.014, sag: 0.014 }), c, 0, 0.44, 0.02, { m: 'cloth' });
  k.at(0, 0, 0.0, 0, () => k.put(wrapBack(0.25, 0.034, u => 0.445 + 0.02 * u, u => 0.79 - 0.17 * u ** 1.8, 1.72, { n: 18, lean: 0.13 }), c, 0, 0, 0, { m: 'cloth' }));
};
const barStool = c => () => {
  k.put(cushion(0.35, 0.055, 0.33, { r: 0.026, puff: 0.01, sag: 0.008 }), c, 0, 0.75, 0, { m: 'cloth' }); k.box(0.31, 0.018, 0.29, C.oak2, 0, 0.716, 0, { m: 'oak', r: 0.006 });
  for (const x of [-1, 1]) for (const z of [-1, 1]) limb([[x * 0.13, 0.71, z * 0.12], [x * 0.185, 0, z * 0.175]], 0.011, 0.011, C.white, { m: 'satin', n: 7, len: 1 });
  for (const [y, s] of [[0.27, 0.166], [0.271, 0.158]]) for (const e of [-1, 1]) y === 0.27 ? k.cyl(0.008, 0.008, s * 2, C.white, 0, y, e * 0.157, { m: 'satin', n: 7, rz: PI / 2 }) : k.cyl(0.008, 0.008, s * 2 - 0.01, C.white, e * 0.166, y, 0, { m: 'satin', n: 7, rx: PI / 2 });
};
const seatAt = (key, make, x, z, ry, r = 0.24) => { stamp(key, make, x, 0, z, ry); k.at(x, 0, z, ry, () => shade(0.4, 0.4, { s: 0.16, a: 0.4 })); solid({ x, z, r }); };

// 搭在沙发扶手上的毯子：原点在扶手正下方，里头那截短，外头那截长还歪一点；越往两头褶子越松
const blanket = (c, c2) => {
  const cu = curveOf([[-0.1, 0.435, 0], [-0.092, 0.5, 0], [-0.07, 0.566, 0], [0, 0.592, 0], [0.07, 0.566, 0], [0.091, 0.5, 0], [0.096, 0.4, 0], [0.1, 0.29, 0], [0.104, 0.17, 0]]), P = new THREE.Vector3(), T = new THREE.Vector3(), sd = R() * 6;
  const rip = (s, v) => { const l = Math.abs(s - 0.38) / 0.62; return (0.008 + 0.017 * l ** 1.2) * (0.5 + 0.5 * Math.sin(v * 17 + s * 2.2 + 1.4 * Math.sin(v * 6.3 + sd) + sd)); };
  const at = (lift = 0) => (u, v) => { const s = lerp(0.045 * Math.sin(v * 5 + sd), 0.985 - 0.17 * v + 0.012 * Math.sin(v * 13), u), w = 0.4 + 0.09 * Math.abs(s - 0.4); cu.getPoint(clamp(s), P); cu.getTangent(clamp(s), T); const h = 0.008 + rip(s, v) + lift; return [P.x - T.y * h, P.y + T.x * h, (v - 0.5) * w + 0.05 * (s - 0.4) + 0.006 * Math.sin(s * 9)]; };
  const sh = (u, v) => 0.84 + 0.16 * clamp(rip(lerp(0, 1, u), v) / 0.014); drape(18, 23, at(), 0.012, c, { eu: 0.02, ev: 0.025, sh });
  for (const [a, b] of [[0.8, 0.825], [0.85, 0.89], [0.915, 0.94]]) { const f = at(0.0006); drape(1, 23, (u, v) => f(lerp(a, b, u), v), 0.0125, c2, { eu: 0, ev: 0.025 }); }
  const f = at(); for (let i = 0; i < 27; i++) { const [x, y, z] = f(1, 0.012 + i * 0.976 / 26); k.box(0.0045, 0.05, 0.006, c2, x, y - 0.022, z, { r: 0, rx: jit(0.22), rz: jit(0.12) }); }
};
const tent = n => { for (const s of [-1, 1]) k.at(s * 0.052, 0.036, 0, 0, () => { k.box(0.128, 0.006, 0.2, '#F7F1E4', 0, -0.003, 0, { m: 'paper', r: 0 }); k.box(0.134, 0.002, 0.206, C.sage, 0, 0.0012, 0, { m: 'satin', r: 0 }); if (s > 0) pic(n, 0.13, 0.2, 0, 0.0025, 0, { rx: -PI / 2 }); }, { rz: -s * 0.62 }); };      // 看到一半扣着放的书
const umbrella = (c, c2 = C.oak2) => { const L = 11, rings = []; for (let i = 0; i <= 8; i++) { const t = i / 8, r = [0.006, 0.013, 0.018, 0.022, 0.0255, 0.028, 0.03, 0.026, 0.009][i]; rings.push(Array.from({ length: 24 }, (_, j) => { const a = j / 24 * TAU + t * 0.9, q = r * (1 + 0.16 * Math.cos(a * 8 - t * 7.2)); return [Math.sin(a) * q, 0.05 + t * 0.6, Math.cos(a) * q]; })); } k.put(loft(rings), c, 0, 0, 0, { m: 'satin' }); k.cyl(0.0335, 0.0335, 0.014, c2 === C.oak2 ? C.milk : c2, 0, 0.5, 0, { n: 14, m: 'satin' }); k.cyl(0.004, 0.003, 0.06, C.alu, 0, 0.03, 0, { m: 'metal', n: 8 }); k.tube([[0, 0.64, 0], [0, 0.78, 0], [0.004, 0.83, 0], [0.026, 0.856, 0], [0.05, 0.84, 0], [0.056, 0.806, 0]], 0.0088, c2, { m: 'oak', n: 8, len: 20 }); };
// 衣帽架上的东西：原点就在钩子尖上，往下挂，+z 朝外
// 大衣只有后领一个挂环吃劲：肩膀塌下来，布全往下坠，褶子从领口散开，越往下越深
function hungCoat(len, c, lin) {
  const W1 = spline([0.028, 0.044, 0.072, 0.098, 0.11, 0.11, 0.108, 0.113, 0.126, 0.142, 0.158]), D1 = spline([0.02, 0.03, 0.04, 0.049, 0.052, 0.05, 0.048, 0.05, 0.054, 0.058, 0.063]), top = -0.016;
  const deep = (g, t) => (0.003 + 0.027 * smooth(0.03, 0.75, t)) * (1 - 0.5 * Math.exp(-((2 * Math.sin(g / 2)) ** 2) / 0.16)), rid = (g, t) => { const f = g + 0.3 * Math.sin(g * 2 + 1.1) + 0.14 * Math.sin(t * 3); return Math.abs(Math.cos(f * 3.5)) ** 0.85 * (0.8 + 0.3 * Math.sin(g * 3 + 0.7)); };
  const at = (g, t, off = 0) => { const q = clamp(t) ** 0.625, e = deep(g, t) * (rid(g, t) - 0.6) + off; return [Math.sin(g) * (W1(q) + e) + 0.018 * Math.sin(t * 2.6), top - t * len - 0.014 * t * Math.sin(g * 2 + 0.6) - 0.016 * Math.sin(g) * smooth(0.02, 0.12, t), Math.cos(g) * (D1(q) + e) - 0.012 * (1 - t)]; };
  const M = 60, N = 17, rows = [], sh = []; for (let i = 0; i <= N; i++) { const t = (i / N) ** 1.5; rows.push(Array.from({ length: M }, (_, j) => { const g = j / M * TAU; sh.push(1 - 0.5 * smooth(0.03, 0.5, t) * (1 - clamp(rid(g, t))) * (deep(g, t) / 0.03)); return at(g, t); })); } dye(loft(rows), sh, c, { m: 'cloth' });
  drape(8, 4, (u, v) => at((v - 0.5) * lerp(2.2, 0.12, u ** 0.8), lerp(0.004 + 0.045 * (1 - (2 * v - 1) ** 2), 0.3, u), 0.003), 0.003, lin, { m: 'satin', sh: u => 0.7 + 0.3 * u });      // 领口里露出的衬里
  drape(14, 3, (u, v) => at(lerp(-0.13, 0.62, v), lerp(0.285, 1.004, u), 0.0055 + 0.002 * Math.sin(v * PI)), 0.005, c, { ev: 0.05, eu: 0.01 }); for (let i = 0; i < 4; i++) { const [x, y, z] = at(0.08, 0.34 + i * 0.12, 0.0155); k.cyl(0.0105, 0.0105, 0.0035, C.ink, x, y, z, { rx: PI / 2, n: 12, m: 'satin' }); }      // 门襟搭过来一条，扣子没扣
  for (const s of [-1, 1]) {
    const up = s > 0 ? 0.018 : 0, puff = v => 0.006 + 0.013 * Math.sin(v * PI * 0.75);
    drape(12, 4, (u, v) => { const t = lerp(-0.022, 0.095 - up, u ** 1.5) + v * lerp(0.062, 0.07, u); return at(s * (lerp(PI, 0.62, u) - v * 0.12 * u), t - (1 - u) * 0.012 * v, puff(v)); }, 0.006, c, { eu: 0.03, ev: 0.08, sh: (u, v) => 0.88 + 0.12 * v });      // 翻领：从后颈绕到前头
    drape(10, 4, (u, v) => { const t = lerp(0.1 - up, 0.3, u), w = 0.62 * (1 - u) ** 0.75 + 0.02; return at(s * (lerp(0.42, 0.03, u ** 0.8) + v * w), t - v * 0.028 * (1 - u), puff(v) + 0.001); }, 0.006, c, { eu: 0.04, ev: 0.08, sh: (u, v) => 0.86 + 0.14 * v });      // 驳头，和翻领之间留一个缺口
    const A = s > 0 ? 0.012 : 0, B = s > 0 ? -0.016 : 0.012, P = [[s * 0.06, top - 0.085 + B, -0.008], [s * 0.1, top - 0.17 + B, 0.004], [s * 0.121, top - 0.32 + B, 0.02 + A], [s * 0.122 - A, top - 0.48 + B, 0.036 + A * 2], [s * 0.128 - A, top - 0.655 + B, 0.04 + A * 2]], sd = s > 0 ? 0.4 : 2, sv = []; const g = loft(along(P, 15, (t, p, n, b) => Array.from({ length: 16 }, (_, j) => { const a = j / 16 * TAU, cr = Math.exp(-(((t - 0.5) / 0.06) ** 2)) * Math.sin(a + sd), f = Math.cos(a * 4 + t * 2.4 + sd), r = lerp(0.03, 0.053, smooth(0, 0.3, t)) * (1 + 0.1 * f * smooth(0.1, 0.5, t) - 0.13 * cr); sv.push(0.9 + 0.1 * f - 0.12 * Math.abs(cr)); return [0, 1, 2].map(e => { const q = 'xyz'[e]; return p[q] + n[q] * Math.cos(a) * r + b[q] * Math.sin(a) * r * 0.5; }); }))); dye(g, sv, c, { m: 'cloth' });
    k.put(new THREE.CylinderGeometry(1, 1, 0.004, 16), lin, s * 0.128 - A, top - 0.6565 + B, 0.04 + A * 2, { s: [0.021, 1, 0.044], m: 'satin' }); for (let i = 0; i < 2; i++) k.cyl(0.006, 0.006, 0.003, C.ink, s * 0.154 - A, top - 0.6 - i * 0.022 + B, 0.034 + A * 2, { rz: PI / 2, n: 8, m: 'satin' });
  }
  k.box(0.03, 0.014, 0.001, C.milk, 0, top - 0.018, -0.0035, { r: 0, rx: -0.3 }); k.tube([[-0.02, top - 0.006, -0.026], [-0.008, 0.004, -0.014], [0, 0.009, -0.008], [0.008, 0.004, -0.014], [0.02, top - 0.006, -0.026]], 0.0022, lin, { m: 'satin', n: 5, len: 14 });
}
// 围巾：在钩子上收成一把，往下散开，两头不一样长
function hungScarf(c, c2) {
  const cu = curveOf([[0, -0.66, -0.026], [0, -0.42, -0.026], [0, -0.16, -0.022], [0, -0.03, -0.016], [0, 0.012, -0.002], [0, -0.03, 0.02], [0, -0.16, 0.03], [0, -0.34, 0.034], [0, -0.52, 0.034]]), P = new THREE.Vector3(), wide = s => lerp(0.05, 0.155, smooth(0.0, 0.8, Math.abs(s - 0.5) * 2)), rip = (s, v) => Math.sin(v * 15 + 1.3 * Math.sin(v * 5) + s * 1.6);
  const at = (u, v) => { cu.getPoint(clamp(u), P); const w = wide(u); return [P.x + (v - 0.5) * w + 0.018 * Math.sin(u * 5), P.y - 0.012 * v * (u > 0.5 ? 1 : -1), P.z + (u > 0.5 ? 1 : -1) * 0.0085 * rip(u, v) * (0.6 + 0.6 * (1 - w / 0.155))]; }, sh = (u, v) => 0.86 + 0.14 * rip(u, v) * (u > 0.5 ? 1 : -1);
  drape(22, 13, at, 0.007, c, { eu: 0.012, ev: 0.05, sh }); for (const [a, b] of [[0.86, 0.88], [0.9, 0.94], [0.96, 0.98], [0.1, 0.14], [0.05, 0.07]]) drape(1, 14, (u, v) => at(lerp(a, b, u), v), 0.0085, c2, { eu: 0, ev: 0.05 }); for (const e of [0, 1]) for (let i = 0; i < 13; i++) { const [x, y, z] = at(e, 0.03 + i * 0.078); k.box(0.005, 0.045, 0.0035, c, x, y - 0.02, z, { r: 0, rz: jit(0.12), rx: jit(0.1) }); }
}
// 帆布袋：挂着时两根提手勒在钩子上，袋口中间被提起来一点；放着时提手软下来搭在前后
function hungTote(c, c2, sit) {
  const y1 = -0.27, H = 0.37, m = 40, rows = [], sh = []; for (let i = 0; i <= 12; i++) { const t = i / 12, w = lerp(0.158, 0.172, t) - (t > 0.94 ? 0.01 : 0), d = lerp(0.008, 0.042, smooth(0, 0.75, t)) - (t > 0.94 ? 0.012 : 0); rows.push(Array.from({ length: m }, (_, j) => { const a = j / m * TAU, x = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.55, z = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.7, f = Math.sin(x * 9 + t * 2) * 0.004 * (1 - t); sh.push(0.9 + f * 18); return [x * w, y1 - t * H - 0.022 * Math.abs(Math.abs(x) - 0.42) * (1 - t), z * d + f]; })); } dye(loft(rows), sh, c, { m: 'cloth' });
  for (const s of [-1, 1]) sit ? strap([[-0.075, y1 - 0.06, s * 0.019], [-0.074, y1 + 0.02, s * 0.018], [-0.05, y1 + 0.06, s * 0.034], [0.005, y1 + (s > 0 ? 0.03 : 0.085), s * 0.056], [0.055, y1 + 0.055, s * 0.036], [0.074, y1 + 0.015, s * 0.018], [0.075, y1 - 0.06, s * 0.019]], 0.02, 0.004, c2, { dir: [0, 0.25, 1], len: 26 }) : [-1, 1].forEach(e => strap([[e * 0.075, y1 - 0.06, s * 0.021], [e * 0.072, y1 + 0.01, s * 0.014], [e * 0.036, y1 + 0.15, s * 0.009], [e * 0.007, -0.012, s * 0.006], [e * 0.003, 0.004, s * 0.001]], 0.02, 0.004, c2, { dir: [1, 0, 0], len: 16 }));
  pic('tote', 0.17, 0.17, 0.004, y1 - 0.2, 0.0415, { rx: 0.02 });
}

// ================================================================ 每种家具一个函数
const boat = (w, d, r = 0.09, belly = 0.15) => { const at = x => { const u = Math.abs(x) / (w / 2), h = d / 2 * (1 - belly * u * u), e = w / 2 - Math.abs(x); return h - (e < r ? r - Math.sqrt(Math.max(0, r * r - (r - e) ** 2)) : 0); }, xs = []; for (let i = 0; i <= 5; i++) xs.push(-w / 2 + r * (1 - Math.cos(i / 5 * PI / 2))); for (let i = 1; i < 10; i++) xs.push(lerp(-w / 2 + r, w / 2 - r, i / 10)); for (let i = 5; i >= 0; i--) xs.push(w / 2 - r * (1 - Math.cos(i / 5 * PI / 2))); return [...xs.map(x => [x, -at(x)]), ...xs.reverse().map(x => [x, at(x)])]; };
const FABRIC = [[C.mist, '#A3ACB7'], [C.cream, '#D3C7B1'], ['#C4C9BC', '#B2B8A9']];
const legs = (w, d, h, c = C.oak2, r = 0.017) => { for (const x of [-1, 1]) for (const z of [-1, 1]) limb([[x * (w / 2 - 0.05), h, z * (d / 2 - 0.05)], [x * (w / 2 - 0.02), 0, z * (d / 2 - 0.02)]], r, r * 0.65, c, { m: 'oak', n: 8, len: 1 }); };
const seam = (w, d, y, r, c, z = 0) => { const q = [], a = w / 2 - r, b = d / 2 - r; for (const [x, s, t] of [[a, b, 0], [-a, b, 1], [-a, -b, 2], [a, -b, 3]]) for (let i = 0; i <= 2; i++) { const g = t * PI / 2 + i * PI / 4; q.push([x + Math.cos(g) * r, y, z + s + Math.sin(g) * r]); } k.tube(q, 0.0042, c, { closed: true, m: 'cloth', n: 5, len: 36 }); };      // 坐垫边上那道滚边

export const build = {
  meet(p) {
    const { w, d, h } = p, n = w >= 2.95 ? 4 : w >= 1.8 ? 3 : 2, step = (w - 0.3) / n, room = Math.min(0.24, (p.out ?? 0.7) - 0.4);
    k.slab(boat(w, d), 0.022, C.milk, h - 0.03, { m: 'satin', bev: 0.005 }); k.slab(boat(w - 0.026, d - 0.026, 0.08), 0.008, C.walnut, h - 0.008, { m: 'walnut', bev: 0.002 });
    k.box(w * 0.66, 0.05, 0.1, C.white, 0, h - 0.058, 0, { m: 'satin' });
    for (const s of [-1, 1]) k.at(s * w * 0.31, 0, 0, 0, () => { box(0.06, 0.028, d * 0.66, C.white, 0, 0, 0, { m: 'satin', r: 0.01 }); k.box(0.06, 0.03, d * 0.56, C.white, 0, h - 0.046, 0, { m: 'satin', r: 0.006 }); for (const q of [-1, 1]) k.box(0.05, h - 0.06, 0.042, C.white, 0, h / 2 - 0.01, q * d * 0.23, { m: 'satin', r: 0.01, rx: q * -0.07 }); shade(0.06, d * 0.66, { s: 0.09 }); });
    // 线槽：铝框、两条毛刷缝，插座盖翻开一个，插着一根线
    k.box(0.62, 0.003, 0.12, C.alu, 0, h + 0.0012, 0, { m: 'steel', r: 0 }); for (const q of [-1, 1]) k.box(0.6, 0.0008, 0.006, C.ink, 0, h + 0.0031, q * 0.046, { r: 0 });
    k.box(0.2, 0.0012, 0.072, C.ink, 0.17, h + 0.0032, 0, { r: 0 }); for (let i = 0; i < 3; i++) { k.box(0.046, 0.003, 0.052, C.white, 0.11 + i * 0.058, h + 0.0045, 0, { m: 'satin', r: 0 }); for (const q of [-1, 1]) k.box(0.003, 0.0008, 0.011, C.ink, 0.11 + i * 0.058 + q * 0.007, h + 0.0063, 0, { r: 0 }); }
    k.box(0.2, 0.004, 0.072, C.alu, 0.17, h + 0.034, -0.052, { m: 'steel', rx: 1.15, r: 0.0015 }); k.box(0.2, 0.0016, 0.07, C.alu, -0.13, h + 0.0036, 0, { m: 'steel', r: 0 });
    k.box(0.03, 0.026, 0.026, C.white, 0.11, h + 0.018, 0, { m: 'satin' }); k.tube([[0.11, h + 0.03, 0], [0.1, h + 0.06, 0.03], [0.02, h + 0.007, 0.13], [-0.1, h + 0.006, 0.17], [-0.2, h + 0.006, 0.12], [-0.262, h + 0.0055, 0.166]], 0.0028, C.white, { m: 'satin', n: 5, len: 30 }); k.at(-0.31, h, 0.21, -0.83, () => { drop(0, 0, 0, 0.045); box(0.074, 0.0075, 0.154, C.slate, 0, 0, 0, { m: 'satin', r: 0.0035 }); box(0.069, 0.001, 0.149, C.ink, 0, 0.0072, 0, { m: 'gloss', r: 0 }); });
    k.cyl(0.03, 0.03, h - 0.09, C.slate, 0, (h - 0.08) / 2, 0, { m: 'satin', n: 14 }); box(0.2, 0.012, 0.2, C.alu, 0, 0, 0, { m: 'steel' });
    // 会议电话：三个圆瓣，中间按键
    k.at(-0.36, h, 0.01, 0.5, () => { const s = new THREE.Shape(); for (let i = 0; i <= 42; i++) { const a = i / 42 * TAU, r = 0.108 + 0.022 * Math.cos(a * 3); s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } drop(0, 0, 0, 0.11); k.top(0, 0, 0.03, 0, C.ink, 0, 0.022, 0, { shape: s, bev: 0.01, m: 'satin' }); k.cyl(0.055, 0.06, 0.006, C.dark, 0, 0.038, 0, { m: 'satin', n: 24 }); for (let i = 0; i < 12; i++) k.box(0.013, 0.003, 0.01, '#A9B2C2', (i % 3 - 1) * 0.02, 0.042, ((i / 3 | 0) - 1) * 0.0165 + 0.004, { r: 0 }); k.box(0.054, 0.002, 0.018, '#C9D6EC', 0, 0.0415, -0.033, { r: 0 }); for (let i = 0; i < 3; i++) k.at(0, 0, 0, i * TAU / 3 + PI / 2, () => { for (let j = 0; j < 4; j++) k.box(0.05 - j * 0.007, 0.0016, 0.003, C.slate, 0, 0.0372, 0.076 + j * 0.008, { r: 0 }); }); });
    const near = x => d / 2 * (1 - 0.15 * (x / w * 2) ** 2), c = p.color ?? '#9AA1AB', off = R() * n | 0;
    bottle(-w * 0.2, h, near(w * 0.2) - 0.17, '#8FB4DE', 0.9); bottle(w * 0.36, h, 0.06, '#9BC4AE', 0.45); bottle(w * 0.31, h, -near(w * 0.31) + 0.16, '#8FB4DE', 0.7);
    notebook(w * 0.12, h, near(0) - 0.2, 0.32, C.navy, { pen: C.clay }); for (let i = 0; i < 3; i++) paper(-w * 0.33 + i * 0.012, h + 0.0005 + i * 0.0012, -near(w * 0.33) + 0.24, 0.2 + i * 0.16, 'doc' + i); mug(-w * 0.12, h, -near(0) + 0.15, C.milk, 2.2, { fill: '#6B4A35' }); drop(-w * 0.12, h, -near(0) + 0.15, 0.04);
    for (const s of [-1, 1]) for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * step, out = (i + (s > 0 ? off : off + 1)) % n === 0, z = s * (near(x) + 0.1 + (out ? room : jit(0.02) + 0.02)); seatAt('meet' + c, meetChair(c), x + (out ? jit(0.05) : jit(0.012)), z, (s > 0 ? PI : 0) + (out ? (R() < 0.5 ? -1 : 1) * (0.32 + R() * 0.3) : jit(0.07))); }
    solid({ w: w - 0.06, d: d - 0.1 });
  },
  round(p) {
    if (p.h > 0.9) return standing(p); const { w, h } = p, r = w / 2; k.fan(0, r, -PI, PI, 0.024, C.milk, 0, h - 0.024, 0, { bev: 0.006, m: 'satin', curve: 40 }); k.cyl(r - 0.012, r - 0.012, 0.003, C.oak, 0, h + 0.0005, 0, { m: 'oak', n: 48 });
    k.cyl(0.03, 0.03, h - 0.05, C.white, 0, h / 2, 0, { m: 'satin', n: 18 }); k.lathe([[0, 0.022], [0.04, 0.022], [r * 0.52, 0.012], [r * 0.55, 0.005], [r * 0.55, 0]].reverse(), C.white, 0, 0, 0, { m: 'satin', n: 36 }); k.cyl(0.11, 0.05, 0.03, C.white, 0, h - 0.04, 0, { m: 'satin', n: 20 }); shade(r * 1.1, r * 1.1, { s: 0.16, a: 0.4 });
    sprig(0.03, h + 0.002, -0.05, 0.045, C.clay, 0); mug(-r * 0.45, h + 0.002, r * 0.35, MUG[3], 2, { fill: '#6B4A35' }); drop(-r * 0.45, h + 0.002, r * 0.35, 0.04); notebook(r * 0.42, h + 0.002, r * 0.3, -0.5, C.sage, { pen: C.navy }); paperCup(r * 0.3, h + 0.002, -r * 0.5, C.milk, { sleeve: true, lid: true }); drop(r * 0.3, h + 0.002, -r * 0.5, 0.03);
    const a0 = 0.35, cs = [C.clay, C.mist, C.mist]; for (let i = 0; i < 3; i++) { const a = a0 + i * TAU / 3 + jit(0.1), q = r + (i ? 0.1 : 0.24), c = cs[i]; seatAt('shell' + c, shellChair(c), Math.sin(a) * q, Math.cos(a) * q, a + PI + (i ? jit(0.15) : 0.5)); }
    solid({ r: r - 0.04 });
  },
  sofa(p) {
    const { w, d, h } = p, [c, c2] = p.color ? [p.color, p.color] : FABRIC[(p.i ?? 0) % 2], n = w > 2.3 ? 3 : w > 1.2 ? 2 : 1, aw = 0.13, iw = w - aw * 2, cw = iw / n, o = { m: 'cloth' };
    legs(w - 0.06, d - 0.08, 0.13); k.box(w - 0.04, 0.12, d - 0.07, c2, 0, 0.185, 0, { ...o, r: 0.03 }); k.put(cushion(w - 0.03, h - 0.15, 0.13, { r: 0.055, side: 0.01 }), c2, 0, 0.15 + (h - 0.15) / 2, -d / 2 + 0.075, o);
    for (const s of [-1, 1]) k.put(cushion(aw, 0.42, d - 0.03, { r: 0.05, q: 2, puff: 0.01, side: 0.012 }), c, s * (w - aw) / 2, 0.36, 0, o);
    for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * cw; k.put(cushion(cw - 0.006, 0.17, d - 0.2, { r: 0.045, q: 2, puff: 0.022, side: 0.008, sag: 0.02 + R() * 0.012 }), c, x, 0.322, 0.09, { ...o, rx: 0.025 }); k.at(x, 0.322, 0.09, 0, () => { seam(cw - 0.022, d - 0.214, 0.073, 0.042, c2); seam(cw - 0.022, d - 0.214, -0.073, 0.042, c2); }, { rx: 0.025 }); k.at(x, 0, 0, 0, () => k.put(cushion(cw - 0.012, h - 0.3, 0.17, { r: 0.065, q: 2, puff: 0.01, side: 0.026 }), c, jit(0.006), 0.385 + (h - 0.3) / 2, -d / 2 + 0.215, { ...o, rx: -0.17, rz: jit(0.015) })); }
    k.at(-iw / 2 + 0.24, 0.61, -d / 2 + 0.4, 0.24, () => k.put(pillow(0.43, 0.17), p.i % 2 ? C.navy : C.clay, 0, 0, 0, o), { rx: -0.25, rz: 0.1 }); if (w > 1.3) k.at(iw / 2 - 0.21, 0.6, -d / 2 + 0.4, -0.36, () => k.put(pillow(0.38, 0.15), '#F3E3CC', 0, 0, 0, o), { rx: -0.27, rz: -0.28 });
    if (w > 1.7) k.at(w / 2 - aw / 2, 0, 0.06, 0, () => blanket(pick(['#EACFB4', '#E2BFA2', '#CDD5C8']), C.milk)); else k.at(iw / 2 - 0.3, 0.432, 0.16, -0.5, () => tent('mag1'));
    shade(w - 0.08, d - 0.1, { s: 0.14, a: 0.5 }); solid({ w, d });
  },
  armchair(p) {
    const { w, d, h } = p, r = Math.min(w, d) / 2 - 0.045, c = p.color ?? ['#CDB39F', '#C4C9BC', C.mist][(p.i ?? 0) % 3], o = { m: 'cloth' };
    for (let i = 0; i < 4; i++) { const a = PI / 4 + i * PI / 2; limb([[Math.sin(a) * r * 0.72, 0.2, Math.cos(a) * r * 0.72], [Math.sin(a) * r * 0.88, 0, Math.cos(a) * r * 0.88]], 0.017, 0.011, C.oak2, { m: 'oak', n: 8, len: 1 }); }
    k.lathe([[0, 0.17], [r * 0.86, 0.17], [r * 0.93, 0.2], [r * 0.93, 0.26], [0, 0.28]], c, 0, 0, 0.0, { ...o, n: 36 }); k.put(cushion(r * 1.62, 0.17, r * 1.72, { r: 0.075, q: 2, puff: 0.024, side: 0.012, sag: 0.026 }), c, 0, 0.34, 0.05, o);
    k.put(wrapBack(r - 0.01, 0.085, () => 0.19, u => h - (h - 0.55) * clamp((u - 0.28) / 0.5) ** 2 * (3 - 2 * clamp((u - 0.28) / 0.5)), 2.25, { n: 34, lean: 0.1 }), c, 0, 0, 0, o);
    k.at(jit(0.05), 0.56, -r + 0.21, 0.12, () => k.put(pillow(0.36, 0.14), C.milk, 0, 0, 0, o), { rx: -0.3, rz: 0.2 }); shade(r * 1.7, r * 1.7, { s: 0.16, a: 0.46 }); solid({ r: r + 0.03 });
  },
  coffee(p) {
    const { w, d, h } = p, rnd = Math.abs(w - d) < 0.1, r = w / 2;
    if (rnd) { k.fan(0, r, -PI, PI, 0.022, C.stone, 0, h - 0.022, 0, { bev: 0.007, m: 'stone', curve: 48 }); for (let i = 0; i < 3; i++) { const a = i * TAU / 3 + 0.5; limb([[Math.sin(a) * r * 0.42, h - 0.02, Math.cos(a) * r * 0.42], [Math.sin(a) * r * 0.78, 0, Math.cos(a) * r * 0.78]], 0.013, 0.01, C.dark, { m: 'satin', n: 8, len: 1 }); } k.ring(r * 0.55, 0.006, C.dark, 0, h * 0.42, 0, { rx: PI / 2, m: 'satin', k: 6, n: 30 }); }
    else { k.top(w, d, 0.022, 0.08, C.stone, 0, h - 0.011, 0, { m: 'stone', bev: 0.006 }); box(w - 0.24, 0.016, d - 0.16, C.oak, 0, h * 0.36, 0, { m: 'oak' }); for (const x of [-1, 1]) for (const z of [-1, 1]) k.cyl(0.012, 0.01, h - 0.02, C.dark, x * (w / 2 - 0.08), h / 2 - 0.01, z * (d / 2 - 0.08), { m: 'satin', n: 10 }); }
    const s = Math.min(w, d) / 0.8; mag(0, -0.14 * s, h, 0.06 * s, 0.35); mag(1, -0.13 * s, h + 0.0075, 0.05 * s, 0.08); mag(2, -0.15 * s, h + 0.015, 0.055 * s, -0.24, 0.006); mug(0.17 * s, h, 0.14 * s, MUG[6], -0.6, { fill: '#6B4A35' }); drop(0.17 * s, h, 0.14 * s, 0.045); sprig(0.13 * s, h, -0.17 * s, 0.05, C.milk, 2);
    shade(w * 0.8, d * 0.8, { s: 0.2, a: 0.3 }); solid(rnd ? { r } : { w, d });
  },
  rug(p) {
    const { w, d } = p; k.top(w, d, 0.011, 0.05, '#CFC3AF', 0, 0.0056, 0, { m: 'cloth', bev: 0.003 }); k.decal(ART.rug, [0, 0, 1, 1], w - 0.03, d - 0.03, 0, 0.0118, 0, { rx: -PI / 2 }); shade(w - 0.02, d - 0.02, { s: 0.03, a: 0.35, y: 0.0045 });
  },
  bench(p) {
    const { w, d, h } = p; k.box(w, 0.032, d, C.oak, 0, h - 0.016, 0, { m: 'oak', r: 0.01 }); for (const x of [-1, 1]) k.at(x * (w / 2 - 0.12), 0, 0, 0, () => { for (const z of [-1, 1]) k.box(0.032, h - 0.03, 0.032, C.white, 0, h / 2 - 0.016, z * (d / 2 - 0.04), { m: 'satin', r: 0.006 }); for (const y of [0.016, h - 0.046]) k.box(0.032, 0.03, d - 0.06, C.white, 0, y, 0, { m: 'satin', r: 0.006 }); shade(0.03, d - 0.05, { s: 0.06 }); });
    k.box(w - 0.26, 0.03, 0.03, C.white, 0, h - 0.05, 0, { m: 'satin' }); const cw = w * 0.56; const D = LAY.items.door, wait = Math.hypot(D.x - p.x, D.z - p.z) < 4.2, cx = -w / 2 + cw / 2 + 0.03; k.put(cushion(cw, 0.055, d - 0.03, { r: 0.024, puff: 0.012, sag: 0.008 }), wait ? '#DDB498' : C.mist, cx, h + 0.026, 0, { m: 'cloth' }); k.at(cx, 0, 0, 0, () => seam(cw - 0.004, d - 0.034, h + 0.026, 0.024, wait ? '#C99C80' : '#A3ACB7')); k.at(w / 2 - 0.27, h + 0.64, -0.05, -0.12, () => hungTote(C.milk, C.clay, true), { rx: -0.05 }); k.at(w / 2 - 0.27, h, -0.05, -0.12, () => shade(0.31, 0.08, { y: 0.001, s: 0.03, a: 0.4 }));
    if (wait) {                                                            // 大门边等人的地方：小边几、杂志、伞桶，哪边空放哪边
      spread(cx - 0.12, h + 0.062, 0.02, 0.35, 'doc2', 'doc1'); const T = [1, -1].map(s => s * (w / 2 + 0.25)).find(x => vacant(x, 0, 0.19)), U = [1, -1].map(s => s * (w / 2 + 0.16)).find(x => (T === undefined || x * T < 0) && vacant(x, 0, 0.11));
      if (T !== undefined) k.at(T, 0, 0.0, 0, () => { const y = 0.47; k.cyl(0.19, 0.185, 0.02, C.oak, 0, y - 0.01, 0, { m: 'oak', n: 40 }); k.cyl(0.011, 0.011, y - 0.02, C.white, 0, y / 2, 0, { m: 'satin', n: 12 }); k.lathe([[0, 0], [0.13, 0], [0.132, 0.005], [0.12, 0.012], [0, 0.014]], C.white, 0, 0, 0, { m: 'satin', n: 32 }); mag(0, -0.025, y, 0.03, 0.5); mag(1, -0.015, y + 0.0075, 0.025, 0.12, 0.006); paperCup(0.115, y, -0.075, C.milk, { sleeve: true, lid: true }); drop(0.115, y, -0.075, 0.03); shade(0.22, 0.22, { s: 0.08, a: 0.4 }); solid({ r: 0.19 }); });
      if (U !== undefined) k.at(U, 0, 0, 0, () => { k.lathe([[0, 0], [0.098, 0], [0.103, 0.008], [0.106, 0.43], [0.109, 0.436], [0.104, 0.44], [0.1, 0.43], [0.098, 0.02], [0, 0.02]], '#E7E1D5', 0, 0, 0, { m: 'satin', n: 30 }); k.ring(0.107, 0.004, C.oak2, 0, 0.33, 0, { rx: PI / 2, m: 'oak', k: 6, n: 30 }); k.at(-0.035, 0.022, 0.01, 0.4, () => umbrella(C.navy), { rz: 0.075, rx: 0.03 }); k.at(0.04, 0.022, -0.02, 2.4, () => umbrella('#D7A08A', C.white), { rz: 0.06, rx: 0.08 }); shade(0.18, 0.18, { s: 0.07, a: 0.42 }); solid({ r: 0.11 }); });
    }
    shade(w - 0.1, d - 0.05, { s: 0.16, a: 0.26 }); solid({ w, d });
  },
  guest(p) { const c = p.color ?? '#C9B79E'; stamp('shell' + c, shellChair(c), 0, 0, 0, 0); shade(0.42, 0.42, { s: 0.16, a: 0.42 }); solid({ r: 0.26 }); },
  pantry(p) {
    const { w, d, h } = p, T = p.tall ?? PROPS.pantry.tall, n = Math.max(2, Math.round(w / 0.58)), mw = w / n, F = d / 2 - 0.02, y0 = 0.09, top = h - 0.03;
    box(w - 0.03, y0, d - 0.12, C.slate, 0, 0, -0.03); box(w - 0.02, h - 0.215 - y0, d - 0.045, C.gap, 0, y0, -0.02, { r: 0 }); box(w - 0.02, 0.19, 0.02, C.gap, 0, top - 0.19, F - 0.024, { r: 0 }); for (const s of [-1, 1]) box(0.018, top, d - 0.02, C.warm, s * (w / 2 - 0.009), 0, -0.01, { m: 'satin', r: 0.002 });
    // 台面留出水槽的洞
    const items = [['brew', 0.36, 0], ['sink', 0.6, 3], ['kettle', 0.27, 1], ['oven', 0.52, 5], ['jars', 0.32, 2], ['roll', 0.16, 4]], use = []; let sum = 0; for (const it of items) if (sum + it[1] <= w - 0.1) { use.push(it); sum += it[1]; } use.sort((a, b) => a[2] - b[2]); const gap = (w - 0.06 - sum) / use.length, X = {}; { let x = -w / 2 + 0.03; for (const [nm, a] of use) { X[nm] = x + gap / 2 + a / 2; x += a + gap; } }
    const s = roundShape(w + 0.01, d, 0.006), sx = X.sink, sz = 0.03; if (sx !== undefined) s.holes.push(roundShape(0.44, 0.35, 0.05, sx - 0.22, -sz - 0.175, THREE.Path)); k.top(0, 0, 0.03, 0, C.stone, 0, h - 0.015, 0, { shape: s, bev: 0.004, m: 'stone' });
    // 柜门：隔一格换个开法，最右一格是小冰箱
    for (let i = 0; i < n; i++) k.at((i - (n - 1) / 2) * mw, 0, F, 0, () => {
      const fh = top - y0 - 0.03, dw = mw - 0.005, o = { m: 'oak', r: 0.003, grain: 'y' }; k.box(dw, 0.026, 0.004, C.dark, 0, top - 0.014, -0.004, { r: 0 });
      if (i === n - 1) { box(dw, fh * 0.99, 0.024, C.white, 0, y0 + 0.004, 0.002, { m: 'satin', r: 0.008 }); k.box(0.018, 0.3, 0.02, C.alu, -dw / 2 + 0.045, y0 + fh * 0.62, 0.034, { m: 'metal', r: 0.007 }); for (const q of [-1, 1]) k.box(0.014, 0.014, 0.022, C.alu, -dw / 2 + 0.045, y0 + fh * 0.62 + q * 0.13, 0.02, { m: 'metal' }); note(0, 0.06, y0 + fh * 0.75, 0.014, 0.06); note(1, 0.15, y0 + fh * 0.7, 0.014, -0.09); note(2, 0.08, y0 + fh * 0.58, 0.014, -0.03); k.cyl(0.013, 0.013, 0.006, C.clay, 0.18, y0 + fh * 0.88, 0.017, { rx: PI / 2, n: 14, m: 'satin' }); }
      else if (i === 0 && n > 2) for (let j = 0; j < 3; j++) { const u = j === 2 ? 0.032 : 0; box(dw, fh / 3 - 0.004, 0.02, C.oak, 0, y0 + j * fh / 3 + 0.003, u, o); if (u) box(dw - 0.03, fh / 3 - 0.05, u + 0.01, C.warm, 0, y0 + j * fh / 3 + 0.012, u / 2 - 0.008, { r: 0 }); } else { for (const q of [-1, 1]) box(dw / 2 - 0.0025, fh, 0.02, C.oak, q * dw / 4 + q * 0.00125, y0 + 0.002, 0, o); }
    });
    if (n > 2) k.at((1 - (n - 1) / 2) * mw, 0, F, 0, () => { k.cyl(0.006, 0.006, 0.34, C.alu, 0, top - 0.12, 0.05, { m: 'metal', rz: PI / 2, n: 8 }); for (const q of [-1, 1]) k.cyl(0.005, 0.005, 0.04, C.alu, q * 0.16, top - 0.12, 0.03, { m: 'metal', rx: PI / 2, n: 8 }); strap([[0.03, top - 0.33, 0.034], [0.03, top - 0.2, 0.036], [0.03, top - 0.124, 0.042], [0.03, top - 0.1105, 0.052], [0.03, top - 0.124, 0.061], [0.03, top - 0.25, 0.063], [0.03, top - 0.43, 0.06]], 0.2, 0.004, C.milk, { dir: [1, 0, 0], cols: 6, wave: 0.003, len: 20 }); k.box(0.202, 0.014, 0.001, C.mist, 0.03, top - 0.4, 0.0645, { r: 0 }); });
    // 墙砖、吊柜、层板
    const uy = h + 0.55, uh = T - uy, cw = Math.round(n * 0.5) * mw, bz = -d / 2, uw = w - cw; k.box(w, uy - h, 0.01, '#E4DDD0', 0, (h + uy) / 2, bz + 0.005, { r: 0 });
    for (let x = 0; x < w - 0.01; x += 0.6) { const a = Math.min(0.6, w - x); pic('tile', a, 0.55, -w / 2 + x + a / 2, h + 0.275, bz + 0.0108, { part: [0, 0, a / 0.6, 0.55 / 0.6] }); }
    k.at(-w / 2 + cw / 2, uy, bz + 0.175, 0, () => { box(cw - 0.02, uh - 0.02, 0.33, C.gap, 0, 0.01, -0.008, { r: 0 }); for (const q of [-1, 1]) box(0.016, uh, 0.35, '#DDD6C9', q * (cw / 2 - 0.008), 0, 0, { m: 'satin', r: 0.002 }); box(cw, 0.018, 0.35, C.wall, 0, 0, 0, { m: 'satin', r: 0.002 }); box(cw, 0.018, 0.35, C.wall, 0, uh - 0.018, 0, { m: 'satin', r: 0.002 }); const m = Math.max(1, Math.round(cw / 0.42)); for (let i = 0; i < m; i++) { const x = (i - (m - 1) / 2) * cw / m, e = i % 2 ? 1 : -1, a = cw / m / 2; k.at(x + e * a, 0, 0.17, i ? 0 : e * 0.09, () => { box(a * 2 - 0.005, uh - 0.006, 0.018, '#DDD6C9', -e * a, 0.003, 0, { m: 'satin', r: 0.003 }); k.box(0.05, 0.008, 0.014, C.oak2, -e * (a * 2 - 0.05), 0.012, 0.014, { m: 'oak' }); }); } k.box(cw - 0.1, 0.006, 0.02, '#FFE9C8', 0, -0.004, 0.06, { m: 'glow', r: 0 }); k.put(new THREE.PlaneGeometry(cw + 0.3, 0.9), '#FFD9A8', 0, -0.3, -0.161, { m: soft.pool, cast: false }); k.put(new THREE.PlaneGeometry(cw + 0.2, 0.62), '#FFD9A8', 0, -0.5465, 0.12, { m: soft.pool, cast: false, rx: -PI / 2 }); const dx = i => (Math.min(i, m - 1) - (m - 1) / 2) * cw / m; note(3, dx(2) - 0.05, uh * 0.45, 0.18, 0.05); note(0, dx(2) + 0.045, uh * 0.42, 0.18, -0.06); k.at(dx(1) + 0.02, uh * 0.52, 0.1802, 0, () => { pic('doc2', 0.148, 0.21, 0, 0, 0); for (const s of [-1, 1]) k.box(0.036, 0.014, 0.0004, '#EFE3B8', s * 0.066, 0.098, 0.0004, { r: 0, rz: s * -0.7 }); }, { rz: -0.045 }); });
    k.at(w / 2 - uw / 2, 0, bz, 0, () => {
      const y1 = uy + 0.02, y2 = uy + 0.35, sw = uw - 0.03; for (const y of [y1, y2]) { box(sw, 0.026, 0.25, C.oak, 0.005, y, 0.125, { m: 'oak', r: 0.005 }); for (const q of [-1, 1]) box(0.012, 0.1, 0.17, C.white, q * (sw / 2 - 0.12), y - 0.1, 0.09, { m: 'satin', r: 0.003 }); }
      const m = Math.floor((sw - 0.06) / 0.108); for (let i = 0; i < m; i++) if (i !== m - 3) mug((i - (m - 1) / 2) * 0.108, y1 + 0.026, 0.13 + jit(0.02), MUG[(i * 3 + (R() * 2 | 0)) % 10], jit(0.9) + PI / 2 * (i % 2 ? 1 : -1));
      const hk = Math.min(4, Math.floor(sw / 0.2)); for (let i = 0; i < hk; i++) { const x = (i - (hk - 1) / 2) * 0.13; k.tube([[x, y1, 0.2], [x, y1 - 0.02, 0.2], [x, y1 - 0.032, 0.21], [x, y1 - 0.022, 0.222]], 0.0025, C.alu, { m: 'metal', n: 5, len: 8 }); k.at(x, y1 - 0.082, 0.207, PI / 2 + jit(0.1), () => mug(0, 0, 0, MUG[(i * 3 + 4) % 10]), { rz: 1.45 }); }
      const x0 = -sw / 2 + 0.06; let x = x0 + 0.05; for (const [c, b] of [['#C49A6A', ['#C49A6A', '#B98A5C']], ['#F2D27A', ['#F2D27A', '#EFB6C4', '#9BC4AE']], ['#6B4A35', ['#6B4A35', '#59402F']]]) { if (x > sw / 2 - 0.3) break; jar(x, y2 + 0.026, 0.12, 0.048, 0.15, c, b); x += 0.115; }
      for (let i = 0; i < 6; i++) k.lathe([[0, 0], [0.05, 0], [0.095, 0.014], [0.093, 0.017], [0.05, 0.004], [0, 0.004]], i % 4 ? C.milk : MUG[3], x + 0.08, y2 + 0.026 + i * 0.006, 0.125, { m: 'gloss', n: 22 }); if (sw / 2 - x > 0.3) vine(sw / 2 - 0.09, y2 + 0.026, 0.13, 0.055, C.milk, [[0.3, 0.26], [1.2, 0.4]]);
    });
    k.at(0, 0, bz + 0.0116, 0, () => { shade2(w, 0.1, 0, uy - 0.04, 0.6); shade2(w, 0.06, 0, h + 0.02, 0.4); });
    // 台面上的东西
    const at = (n2, fn) => { if (X[n2] !== undefined) k.at(X[n2], h, 0, 0, fn); };
    at('brew', () => { const D = C.dark, z = -0.08; k.at(-0.03, 0, z, 0, () => { shade(0.27, 0.38, { y: 0.001, s: 0.04, a: 0.4 }); box(0.27, 0.36, 0.2, D, 0, 0, -0.08, { m: 'satin', r: 0.014 }); box(0.27, 0.15, 0.38, D, 0, 0.21, 0.01, { m: 'satin', r: 0.014 }); box(0.27, 0.045, 0.38, D, 0, 0, 0.01, { m: 'satin', r: 0.01 }); box(0.19, 0.17, 0.004, C.alu, 0, 0.042, 0.022, { m: 'steel', r: 0 }); box(0.2, 0.006, 0.13, C.alu, 0, 0.045, 0.115, { m: 'steel', r: 0 }); for (let i = 0; i < 7; i++) box(0.18, 0.002, 0.005, C.ink, 0, 0.051, 0.07 + i * 0.016, { r: 0 }); box(0.09, 0.05, 0.07, C.alu, 0, 0.168, 0.12, { m: 'metal', r: 0.008 }); for (const q of [-1, 1]) k.cyl(0.006, 0.005, 0.026, C.alu, q * 0.018, 0.158, 0.12, { m: 'metal', n: 8 }); pic('brew', 0.15, 0.0975, 0, 0.292, 0.2012); mug(0, 0.052, 0.12, C.milk, 0.7); k.cyl(0.085, 0.07, 0.07, '#EAF4F8', 0, 0.395, -0.06, { m: 'glass', n: 20 }); k.cyl(0.076, 0.066, 0.045, '#59402F', 0, 0.384, -0.06, { n: 18 }); k.cyl(0.088, 0.088, 0.01, D, 0, 0.435, -0.06, { m: 'satin', n: 20 }); }); for (let i = 0; i < 7; i++) k.lathe([[0.027, 0.002], [0.037, 0.086], [0.0395, 0.088]], C.milk, 0.155, i * 0.011, 0.02, { n: 14 }); });
    at('kettle', () => { k.at(0.045, 0, 0.2, 0, () => { mug(0, 0, 0, pick(MUG), 0.5 + jit(0.8), { fill: '#7A5640' }); drop(0, 0, 0, 0.045); k.cyl(0.0022, 0.0022, 0.12, C.alu, 0.012, 0.085, 0.004, { m: 'metal', n: 6, rz: -0.3 }); }); shade(0.17, 0.17, { y: 0.001, s: 0.03, a: 0.35 }); k.cyl(0.082, 0.086, 0.02, C.dark, 0, 0.01, 0, { m: 'satin', n: 26 }); k.lathe([[0, 0.022], [0.074, 0.022], [0.08, 0.035], [0.074, 0.12], [0.056, 0.185], [0.05, 0.192], [0, 0.196]], '#D3D6DA', 0, 0, 0, { m: 'steel', n: 28 }); k.cyl(0.012, 0.014, 0.02, C.dark, 0, 0.204, 0, { m: 'satin', n: 12 }); k.tube([[0.062, 0.165, 0], [0.1, 0.178, 0], [0.126, 0.15, 0], [0.118, 0.09, 0], [0.078, 0.06, 0]], 0.0095, C.dark, { m: 'satin', n: 8, len: 20 }); k.tube([[-0.07, 0.06, 0], [-0.105, 0.09, 0], [-0.108, 0.15, 0], [-0.14, 0.185, 0]], 0.0085, '#D3D6DA', { m: 'steel', n: 8, len: 16 }); });
    at('jars', () => { tray(0, 0, 0.02, 0.29, 0.2, 0.05, C.oak2, { m: 'oak' }); const c = ['#D98F5F', '#8FB4DE', '#EFB6C4', '#F2D27A', '#9BC4AE']; for (let i = 0; i < 11; i++) k.box(0.036, 0.022, 0.1, c[i % 5], -0.11 + i * 0.022, 0.05 + R() * 0.012, 0.02 + jit(0.02), { m: 'satin', r: 0.005, rx: jit(0.3), rz: 0.9 + jit(0.4), ry: jit(0.2) }); jar(-0.08, 0, -0.16, 0.05, 0.16, '#E8C48C', ['#E8C48C', '#D9A86A']); jar(0.05, 0, -0.17, 0.045, 0.13, '#8A5F42', ['#6B4A35', '#EFB6C4', '#F2D27A']); });
    at('sink', () => {
      const o = { m: 'steel', r: 0.002 }, y = -0.19; k.at(0, 0, sz, 0, () => { box(0.45, 0.004, 0.36, '#BFC4CA', 0, y, 0, { m: 'satin', r: 0 }); for (const q of [-1, 1]) { box(0.004, 0.16, 0.36, '#B4B9C0', q * 0.222, y, 0, { m: 'satin', r: 0 }); box(0.45, 0.16, 0.004, '#B4B9C0', 0, y, q * 0.177, { m: 'satin', r: 0 }); } k.cyl(0.035, 0.035, 0.004, C.dark, 0, y + 0.005, -0.02, { m: 'metal', n: 20 }); k.ring(0.036, 0.004, C.alu, 0, y + 0.006, -0.02, { m: 'metal', rx: PI / 2, k: 6, n: 20 }); });
      k.at(0.02, 0, -0.2, 0, () => { k.cyl(0.024, 0.027, 0.03, C.alu, 0, 0.015, 0, { m: 'metal', n: 18 }); k.tube([[0, 0.02, 0], [0, 0.2, 0], [0, 0.275, 0.02], [0, 0.305, 0.075], [0, 0.285, 0.13], [0, 0.23, 0.145]], 0.0115, C.alu, { m: 'metal', n: 10, len: 30 }); k.box(0.012, 0.012, 0.075, C.alu, 0.04, 0.05, 0.014, { m: 'metal', ry: 0.5, rx: -0.3 }); k.cyl(0.009, 0.009, 0.03, C.alu, 0.026, 0.04, 0, { m: 'metal', n: 10, rz: PI / 2 }); });
      for (const [x, c] of [[0.17, '#9BC4AE'], [0.235, C.milk]]) k.at(x, 0, -0.205, 0, () => { drop(0, 0, 0, 0.028); k.lathe([[0, 0], [0.026, 0], [0.028, 0.005], [0.028, 0.105], [0.012, 0.125], [0.012, 0.135], [0, 0.135]], c, 0, 0, 0, { m: 'satin', n: 14 }); k.cyl(0.004, 0.004, 0.03, C.dark, 0, 0.15, 0, { n: 6 }); k.box(0.012, 0.008, 0.036, C.dark, 0, 0.167, 0.01, { m: 'satin', r: 0.003 }); }); k.box(0.1, 0.03, 0.065, '#F2D27A', -0.19, 0.016, -0.2, { m: 'cloth', r: 0.007, ry: 0.15 }); k.box(0.1, 0.009, 0.065, '#7FA08C', -0.19, 0.035, -0.2, { m: 'cloth', r: 0.003, ry: 0.15 });
      // 卷了一半撂在池边的抹布、池子里没洗的碗
      k.at(0.285, 0.004, 0.13, 0.35, () => { shade(0.09, 0.17, { y: -0.003, s: 0.02, a: 0.35 }); drape(10, 10, (u, v) => { const a = u * 9, r = 0.021 - 0.0125 * u, t = u < 0.12 ? (0.12 - u) * 0.75 : 0; return [r * Math.sin(a) + t + 0.003 * Math.sin(v * 9), 0.021 - r * Math.cos(a) * (0.88 + 0.12 * Math.sin(v * 7)) + 0.002 * Math.sin(v * 14 + u * 5), (v - 0.5) * 0.17 + 0.012 * Math.sin(u * 4)]; }, 0.004, '#A9BFD3', { eu: 0.02, ev: 0.04 }); });
      k.at(-0.06, -0.185, 0.07, 0, () => { k.lathe([[0, 0.004], [0.03, 0], [0.034, 0.006], [0.062, 0.045], [0.066, 0.056], [0.063, 0.057], [0.03, 0.014], [0, 0.012]], C.milk, 0, 0, 0, { m: 'gloss', n: 24 }); k.cyl(0.0025, 0.0025, 0.13, C.alu, 0.03, 0.055, 0.01, { m: 'metal', n: 6, rz: 1.05 }); }); mug(0.09, -0.186, 0.02, pick(MUG), 2.2);
    });
    at('roll', () => { drop(0, 0, -0.1, 0.07); k.cyl(0.07, 0.072, 0.014, C.oak2, 0, 0.007, -0.1, { m: 'oak', n: 22 }); k.cyl(0.056, 0.056, 0.22, '#FFFDF8', 0, 0.126, -0.1, { m: 'paper', n: 24 }); k.cyl(0.02, 0.02, 0.002, C.oak2, 0, 0.237, -0.1, { n: 12 }); k.cyl(0.006, 0.006, 0.28, C.oak2, 0, 0.14, -0.1, { m: 'oak', n: 8 }); k.ball(0.011, C.oak2, 0, 0.284, -0.1, { m: 'oak', n: 10 }); });
    at('oven', () => k.at(0, 0, -0.08, -0.03, () => { shade(0.46, 0.33, { y: 0.001, s: 0.04, a: 0.42 }); for (const a of [-1, 1]) for (const b of [-1, 1]) k.cyl(0.012, 0.012, 0.012, C.dark, a * 0.19, 0.006, b * 0.12, { n: 8 }); box(0.47, 0.27, 0.34, C.white, 0, 0.012, 0, { m: 'satin', r: 0.012 }); box(0.345, 0.25, 0.014, C.white, -0.056, 0.022, 0.174, { m: 'satin', r: 0.006 }); box(0.27, 0.16, 0.003, '#2F3954', -0.07, 0.068, 0.1815, { m: 'gloss', r: 0 }); box(0.014, 0.2, 0.018, C.alu, 0.098, 0.046, 0.19, { m: 'metal', r: 0.006 }); pic('oven', 0.09, 0.213, 0.176, 0.148, 0.1712); k.at(-0.05, 0.282, 0, 0.1, () => { box(0.2, 0.03, 0.14, '#D8C6A8', 0, 0, 0, { m: 'cloth', r: 0.01 }); for (let i = 0; i < 8; i++) k.box(0.05, 0.001, 0.13, '#FFFDF8', -0.01, 0.032 + i * 0.0012, 0, { m: 'paper', r: 0, ry: jit(0.03) }); }); }));
    shade(w, d - 0.08, { s: 0.12, a: 0.45, z: -0.02 }); solid({ w, d });
  },
  bar(p) {
    const { w, d, h } = p; k.box(w, 0.036, d, C.oak, 0, h - 0.018, 0, { m: 'oak', r: 0.01 }); for (const x of [-1, 1]) k.at(x * (w / 2 - 0.06), 0, 0, 0, () => { for (const z of [-1, 1]) k.box(0.036, h - 0.036, 0.036, C.white, 0, (h - 0.036) / 2, z * (d / 2 - 0.05), { m: 'satin', r: 0.006 }); for (const y of [0.018, h - 0.054]) k.box(0.034, 0.034, d - 0.13, C.white, 0, y, 0, { m: 'satin', r: 0.006 }); shade(0.04, d - 0.06, { s: 0.07 }); });
    k.box(w - 0.15, 0.03, 0.03, C.white, 0, h - 0.052, -d / 2 + 0.05, { m: 'satin', r: 0.006 }); k.box(w - 0.15, 0.026, 0.026, C.white, 0, 0.24, -d / 2 + 0.05, { m: 'satin', r: 0.006 });
    const n = w > 1.35 ? 3 : 2, a = w / n, c = '#C9B79E'; for (let i = 0; i < n; i++) seatAt('stool' + c, barStool(c), (i - (n - 1) / 2) * a + jit(0.03), d / 2 + (i === 1 ? 0.13 : 0.03), PI + (i === 1 ? 0.4 : jit(0.1)), 0.17);
    sprig(w * 0.38, h, -d * 0.2, 0.055, C.milk, 0); k.at(-w * 0.4, h, -0.08, 0, () => { drop(0, 0, 0, 0.07, 0.25); k.lathe([[0, 0.003], [0.045, 0], [0.078, 0.01], [0.076, 0.013], [0.044, 0.005], [0, 0.006]], C.mist, 0, 0, 0, { m: 'gloss', n: 26 }); for (const [x, z, y] of [[-0.018, 0.01, 0.007], [0.022, -0.012, 0.0095]]) { k.cyl(0.027, 0.029, 0.01, '#C99A63', x, y + 0.006, z, { n: 14, rz: x * 2 }); for (let i = 0; i < 4; i++) k.box(0.006, 0.004, 0.006, '#6B4A35', x + 0.014 * Math.cos(i * 2.2), y + 0.0115, z + 0.014 * Math.sin(i * 2.2), { r: 0 }); } }); mug(-w * 0.28, h, 0.03, MUG[4], 0.4, { fill: '#6B4A35' }); drop(-w * 0.28, h, 0.03, 0.045); mag(2, -w * 0.12, h, 0.06, 0.22); k.at(w * 0.2, h, -d * 0.22, 0.1, () => { tray(0, 0, 0, 0.13, 0.13, 0.05, C.oak2, { m: 'oak' }); box(0.108, 0.06, 0.108, '#FFFDF8', 0, 0.006, 0, { m: 'paper', r: 0.004 }); }); paperCup(w * 0.07, h, -0.1, C.milk, { sleeve: true }); drop(w * 0.07, h, -0.1, 0.03); solid({ w, d });
  },
  water(p) {
    const { w, d, h } = p, b = h - 0.32, y1 = b * 0.62, D = d - 0.02; box(w - 0.02, 0.05, D - 0.02, C.slate, 0, 0, 0); box(w, y1 - 0.04, D, C.white, 0, 0.04, 0, { m: 'satin', r: 0.014 }); box(w, b - y1 - 0.15, D, C.white, 0, y1 + 0.15, 0, { m: 'satin', r: 0.014 }); box(w - 0.004, 0.2, D * 0.55, C.dark, 0, y1 - 0.02, -D * 0.2, { m: 'satin' }); for (const s of [-1, 1]) box(0.02, 0.2, D * 0.9, C.white, s * (w / 2 - 0.0105), y1 - 0.02, 0, { m: 'satin', r: 0.004 });
    box(w - 0.06, 0.014, D * 0.4, C.alu, 0, y1, D * 0.26, { m: 'steel' }); for (let i = 0; i < 6; i++) box(w - 0.09, 0.001, 0.004, C.ink, 0, y1 + 0.0142, D * 0.12 + i * 0.016, { r: 0 }); for (const [x, c] of [[-0.05, '#8FB4DE'], [0.05, '#D9707F']]) { k.box(0.03, 0.05, 0.04, C.alu, x, y1 + 0.135, D * 0.2, { m: 'satin', r: 0.008 }); k.box(0.024, 0.008, 0.026, c, x, y1 + 0.163, D * 0.33, { m: 'satin', r: 0.003 }); k.cyl(0.006, 0.006, 0.025, C.alu, x, y1 + 0.1, D * 0.24, { m: 'metal', n: 8 }); }
    k.box(w * 0.7, 0.003, 0.004, C.gap, 0, y1 * 0.9, D / 2, { r: 0 }); k.cyl(0.075, 0.09, 0.03, C.white, 0, b + 0.012, 0, { m: 'satin', n: 24 }); const r = Math.min(w, d) * 0.41; k.lathe([[0.05, 0], [0.055, 0.03], [r, 0.075], [r, 0.12], [r * 0.955, 0.135], [r, 0.15], [r, 0.2], [r * 0.955, 0.215], [r, 0.23], [r, 0.285], [r * 0.9, 0.3], [0, 0.302]], '#CFE6F5', 0, b, 0, { m: 'glass', n: 28 }); k.lathe([[0.045, 0.01], [r * 0.965, 0.078], [r * 0.965, 0.118], [r * 0.93, 0.135], [r * 0.965, 0.152], [r * 0.965, 0.198], [r * 0.93, 0.215], [r * 0.965, 0.232], [r * 0.965, 0.262], [0, 0.262]], '#A8CFE6', 0, b, 0, { m: 'gloss', n: 24 }); note(2, -w * 0.18, b - 0.1, D / 2, 0.06, 0.06);
    k.at(w / 2 + 0.034, b - 0.36, 0.02, 0, () => { k.cyl(0.04, 0.04, 0.3, C.alu, 0, 0.15, 0, { m: 'glass', n: 16 }); for (let i = 0; i < 9; i++) k.lathe([[0.03, 0], [0.034, 0.05], [0.036, 0.052]], C.milk, 0, 0.02 + i * 0.024, 0, { n: 14 }); k.cyl(0.042, 0.042, 0.016, C.white, 0, 0.3, 0, { m: 'satin', n: 16 }); k.cyl(0.042, 0.042, 0.012, C.white, 0, 0.004, 0, { m: 'satin', n: 16 }); }); shade(w, d, { s: 0.09 }); solid({ w, d });
  },
  printer(p) {
    const { w, d, h } = p, mw = 0.62, md = Math.min(0.64, d - 0.04), q = h / 1.15, bz = -d / 2 + md / 2 + 0.01, G = '#E6EAEF', o = { m: 'satin' };
    k.at(-w / 2 + mw / 2, 0, bz, 0, () => {                                // 复合机
      const f = md / 2; for (const a of [-1, 1]) for (const b of [-1, 1]) k.cyl(0.025, 0.025, 0.03, C.dark, a * 0.26, 0.025, b * (f - 0.06), { rz: PI / 2, n: 12 }); box(mw - 0.02, 0.02, md - 0.02, C.dark, 0, 0.045, 0, o); box(mw, 0.56 * q, md - 0.02, G, 0, 0.06, -0.01, { ...o, r: 0.01 });
      for (let i = 0; i < 3; i++) { const y = 0.075 + i * 0.18 * q, u = i === 1 ? 0.034 : 0, e = f + u; box(mw - 0.03, 0.17 * q, 0.016, C.white, 0, y, e - 0.012, { ...o, r: 0.006 }); if (u) box(mw - 0.07, 0.13 * q, u, '#C9CED6', 0, y + 0.012, e - 0.012 - u / 2, { r: 0 }); box(0.22, 0.026, 0.004, C.slate, 0, y + 0.118 * q, e - 0.003, { r: 0 }); box(0.03, 0.02, 0.002, '#9FB4D4', mw / 2 - 0.06, y + 0.12 * q, e - 0.0035, { r: 0 }); } note(0, -mw / 2 + 0.09, 0.73 * q, f - 0.041, 0.08, 0.07);      // 第二层纸盒没推到底
      box(mw, 0.2 * q, md - 0.04, G, 0, 0.625 * q + 0.01, -0.02, { ...o, r: 0.008 }); k.box(0.004, 0.13 * q, 0.3, C.gap, mw / 2 + 0.0005, 0.72 * q, 0, { r: 0 }); k.at(mw / 2 + 0.006, 0.66 * q, 0, 0, () => k.box(0.012, 0.18, 0.28, C.white, 0.03, 0.08, 0, { ...o, rz: -0.35 }));
      const y = 0.84 * q; box(mw, 0.16 * q, md * 0.35, G, 0, y, -md * 0.3, { ...o, r: 0.006 }); box(0.07, 0.16 * q, md - 0.1, G, -mw / 2 + 0.035, y, -0.03, { ...o, r: 0.006 }); k.box(mw - 0.1, 0.012, md * 0.6, C.dark, 0.03, y + 0.004, 0.05, { ...o, rx: 0.05 });
      for (let i = 0; i < 5; i++) paper(0.06 + jit(0.008), y + 0.016 + i * 0.0014, 0.09 + jit(0.012), jit(0.05), 'doc' + i % 3); box(mw, 0.07 * q, md - 0.05, C.white, 0, 0.995 * q, -0.02, { ...o, r: 0.012 }); box(mw - 0.05, 0.075 * q, md * 0.66, G, -0.01, 1.066 * q, -0.07, { ...o, r: 0.02 });
      k.box(0.27, 0.008, 0.24, C.slate, -0.13, 1.155 * q, -0.06, { ...o, rz: -0.12 }); k.at(-0.13, 1.163 * q, -0.06, PI / 2, () => paper(0, 0, 0, 0, 'doc1'), { rx: 0.12 });
      k.at(0.1, 0.99 * q, f + 0.03, 0, () => { k.box(0.33, 0.026, 0.16, C.slate, 0, 0.012, 0, { ...o, r: 0.008 }); pic('mfp', 0.2, 0.1125, -0.045, 0.0258, 0, { rx: -PI / 2 }); k.cyl(0.013, 0.013, 0.004, '#9BC4AE', 0.105, 0.027, 0.03, { ...o, n: 14 }); for (let i = 0; i < 6; i++) k.box(0.016, 0.003, 0.011, C.white, 0.085 + i % 3 * 0.022, 0.027, -0.035 + (i / 3 | 0) * 0.02, { r: 0 }); }, { rx: 0.42 });
      shade(mw, md, { s: 0.1, a: 0.5 });
    });
    const cw = clamp(w - mw - 0.42, 0.46, 0.85), cx = -w / 2 + mw + 0.03 + cw / 2, cd = Math.min(0.42, d - 0.1), cz = -d / 2 + cd / 2 + 0.01, ch = 0.74;
    if (w - mw > 0.5) k.at(cx, 0, cz, 0, () => {                            // 矮柜：上面待取件、文具，里头整包的纸
      const t = 0.02; box(cw, 0.026, cd, C.oak, 0, ch - 0.026, 0, { m: 'oak', r: 0.006 }); for (const s of [-1, 1]) box(t, ch - 0.026, cd - 0.01, C.wall, s * (cw / 2 - t / 2), 0, 0, o); for (const y of [0.05, 0.36]) box(cw - t * 2, t, cd - 0.02, C.wall, 0, y, 0, o); box(cw - t * 2, ch - 0.08, 0.008, C.wall, 0, 0.05, -cd / 2 + 0.012, o); box(cw - t * 2, 0.05, cd - 0.05, C.slate, 0, 0, 0);
      const m = Math.floor((cw - 0.06) / 0.23); for (let i = 0; i < m; i++) for (let j = 0; j < 3 + i % 2; j++) ream((i - (m - 1) / 2) * 0.235, 0.07 + j * 0.0505, 0.02 + jit(0.01), jit(0.04), j % 3 ? '#DCE6F2' : '#F3DCC4'); lidBox(-cw / 2 + 0.17, 0.38, 0.02, 0.27, 0.2, 0.3, C.mist); if (cw > 0.6) for (let i = 0; i < 3; i++) fileBox(cw / 2 - 0.08 - i * 0.1, 0.38, 0.04, [C.milk, C.slate, C.milk][i]);
      for (let j = 0; j < 3; j++) k.at(-cw / 2 + 0.16, ch + j * 0.062, 0, 0, () => { box(0.25, 0.004, 0.32, C.white, 0, 0.002, 0, o); for (const s of [-1, 1]) box(0.004, 0.056, 0.32, C.white, s * 0.125, 0.002, 0, { ...o, r: 0 }); if (j !== 1) for (let i = 0; i < 3; i++) paper(jit(0.01), 0.007 + i * 0.0012, 0.01 + jit(0.015), jit(0.03), 'doc' + (i + j) % 3); }); drop(-cw / 2 + 0.16, ch, 0, 0.12, 0.25);
      if (cw > 0.6) k.at(0.05, ch, 0.03, -0.14, () => { shade(0.21, 0.29, { y: 0.001, s: 0.025, a: 0.3 }); k.box(0.214, 0.026, 0.3, '#DCE6F2', 0, 0.013, 0, { ...o, r: 0.002 }); k.box(0.208, 0.004, 0.294, '#FFFEFA', 0.003, 0.027, 0.002, { m: 'paper', r: 0 }); k.at(0.09, 0.03, 0, 0, () => k.box(0.075, 0.0012, 0.3, '#DCE6F2', 0.03, 0.004, 0, { ...o, r: 0 }), { rz: 0.35 }); });      // 拆开用了一半的一包纸
      k.at(cw / 2 - 0.11, ch, 0.05, 0.4, () => { drop(0, 0, 0, 0.05); box(0.034, 0.014, 0.14, C.ink, 0, 0, 0, { ...o, r: 0.005 }); k.box(0.032, 0.02, 0.13, C.ink, 0, 0.038, -0.002, { ...o, r: 0.008, rx: 0.12 }); }); k.at(cw / 2 - 0.09, ch, -0.1, 0, () => { drop(0, 0, 0, 0.036); k.lathe([[0, 0], [0.036, 0], [0.038, 0.095], [0.034, 0.095], [0.033, 0.006], [0, 0.006]], C.sage, 0, 0, 0, { ...o, n: 18 }); [[C.navy, 0.1, 0], [C.clay, -0.13, 0.08], [C.milk, 0.02, -0.14], ['#8FB4DE', 0.16, 0.1]].forEach(([c, a, b], i) => k.cyl(0.004, 0.004, 0.14, c, a * 0.1, 0.085, b * 0.1, { ...o, n: 6, rz: -a, rx: b })); });
      shade(cw, cd, { s: 0.1, a: 0.45 });
    });
    const sx = w / 2 - 0.18; if (w - mw - cw > 0.3) k.at(sx, 0, -d / 2 + 0.16, 0, () => { box(0.33, 0.44, 0.24, C.dark, 0, 0.03, 0, { ...o, r: 0.02 }); box(0.33, 0.13, 0.26, C.ink, 0, 0.45, 0, { ...o, r: 0.02 }); box(0.24, 0.002, 0.012, '#11182E', 0, 0.58, 0.02, { r: 0 }); box(0.06, 0.012, 0.004, C.alu, 0.09, 0.535, 0.13, { m: 'steel', r: 0 }); box(0.2, 0.2, 0.004, '#6F7D96', 0, 0.12, 0.1185, { m: 'gloss', r: 0 }); for (let i = 0; i < 26; i++) k.box(0.004, 0.05, 0.001, '#FFFEFA', -0.09 + i * 0.0072, 0.145 + R() * 0.05, 0.1212, { m: 'paper', r: 0, rz: jit(0.6) }); k.box(0.2, 0.1, 0.001, '#FFFEFA', 0, 0.62, 0.012, { m: 'paper', r: 0, rx: -0.12 }); shade(0.32, 0.23, { s: 0.07 }); });
    if (d > 0.62 && w > 1.5) k.at(sx - 0.0, 0, d / 2 - 0.13, -0.1, () => { const c = '#C9A06B'; tray(0, 0, 0, 0.32, 0.22, 0.24, c, { r: 0 }); for (const s of [-1, 1]) k.box(0.3, 0.075, 0.004, '#D3AE7C', 0, 0.225, s * 0.146, { r: 0, rx: s * 1.15 }); for (let i = 0; i < 6; i++) k.at(jit(0.05), 0.17 + i * 0.006, jit(0.02), 0, () => paper(0, 0, 0, PI / 2 + jit(0.25), 'doc' + i % 3, 0.19, 0.28), { rz: jit(0.12) }); k.ball(0.045, '#FFFEFA', -0.08, 0.24, 0.02, { m: 'paper', n: 7 }); k.ball(0.04, '#F7F1E4', 0.09, 0.235, -0.03, { m: 'paper', n: 6 }); shade(0.32, 0.22, { s: 0.06 }); });
    solid({ w, d: d - 0.04, z: -0.02 });
  },
  lockers(p) {
    const { w, d, h } = p, n = Math.max(2, Math.round(w / 0.38)), m = Math.max(2, Math.round((h - 0.1) / 0.37)), cw = w / n, y0 = 0.07, ch = (h - y0 - 0.025) / m, F = d / 2, o = { m: 'satin', r: 0.003 }, open = (m - 2) * n + (n > 2 ? 1 : 0), wood = h < 1.3;
    box(w - 0.03, y0, d - 0.06, C.slate, 0, 0, -0.01); for (let i = 0; i <= n; i++) box(0.016, h - y0 - 0.02, d - 0.034, C.warm, clamp(-w / 2 + i * cw, -w / 2 + 0.008, w / 2 - 0.008), y0, -0.003, o); for (let j = 0; j <= m; j++) box(w - 0.01, 0.014, d - 0.034, C.warm, 0, y0 + j * ch, -0.003, { r: 0, m: 'satin' }); box(w, h - y0 - 0.02, 0.014, C.warm, 0, y0, -d / 2 + 0.008, { m: 'satin', r: 0.003 }); box(w + 0.006, 0.026, d + 0.004, wood ? C.oak : C.warm, 0, h - 0.026, 0, { m: wood ? 'oak' : 'satin', r: 0.005 });
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      const id = (m - 1 - j) * n + i, x = -w / 2 + (i + 0.5) * cw, y = y0 + j * ch + 0.006, dw = cw - 0.008, dh = ch - 0.006, me = j * n + i === open, tint = (i * 7 + j * 5) % 11 === 3 ? C.mist : (i * 5 + j * 3) % 13 === 6 ? C.oak : C.wall;
      k.at(x - dw / 2, y, F - 0.012, me ? -0.62 : j === 1 && i === n - 1 ? -0.09 : 0, () => { box(dw, dh, 0.018, tint, dw / 2, 0, 0, { m: tint === C.oak ? 'oak' : 'satin', r: 0.003 }); pic('num', 0.052, 0.042, dw / 2, dh - 0.06, 0.0098, { part: [(id % 8) / 8, 1 - ((id % 40 >> 3) + 1) / 5, (id % 8 + 1) / 8, 1 - (id % 40 >> 3) / 5] }); box(0.02, 0.075, 0.003, C.slate, dw - 0.036, dh * 0.4, 0.009, { r: 0 }); k.box(0.012, 0.055, 0.012, C.alu, dw - 0.036, dh * 0.4 + 0.037, 0.013, { m: 'steel', r: 0.003 }); k.cyl(0.0085, 0.0085, 0.008, C.alu, dw - 0.036, dh * 0.4 + 0.1, 0.012, { m: 'metal', rx: PI / 2, n: 12 }); for (let q = 0; q < 3; q++) box(dw * 0.34, 0.004, 0.0012, C.gap, dw / 2, 0.034 + q * 0.012, 0.009, { r: 0 }); if (id % 9 === 4) note(id, dw * 0.36, dh * 0.55, 0.009, 0.08, 0.06); });
      if (me) { box(cw - 0.03, ch - 0.02, 0.004, C.warm, x, y, -d / 2 + 0.03, { r: 0 }); k.at(x - 0.02, y + 0.008, -0.04, 0.2, () => { k.put(cushion(0.22, 0.2, 0.13, { r: 0.05, puff: 0.01, side: 0.02 }), C.clay, 0, 0.1, 0, { m: 'cloth' }); k.tube([[-0.05, 0.19, 0], [-0.03, 0.235, 0], [0.03, 0.235, 0], [0.05, 0.19, 0]], 0.007, C.ink, { m: 'leather', n: 6, len: 10 }); }); bottle(x + cw * 0.3, y + 0.006, 0.06, '#D98F5F', 0.6); }
    }
    { const x = -w / 2 + cw * 0.2, y = y0 + (m - 1) * ch; strap([[x, y + 0.012, F - 0.022], [x, y + 0.006, F - 0.004], [x + 0.002, y - 0.02, F + 0.002], [x + 0.004, y - 0.1, F + 0.003], [x + 0.002, y - 0.17, F + 0.004]], 0.085, 0.005, C.clay, { dir: [1, 0, 0], cols: 6, wave: 0.004, folds: 1.5, len: 12 }); for (let i = 0; i < 8; i++) k.box(0.004, 0.03, 0.003, C.milk, x - 0.034 + i * 0.0105, y - 0.183, F + 0.005, { r: 0, rz: jit(0.15) }); }      // 夹在柜门底下的围巾角
    if (h < 1.5) { const a = w / 2; sprig(-a + 0.16, h, 0, 0.07, C.milk, 0); pile(-a + 0.48, h, 0, 3); lidBox(a - 0.24, h, -0.02, 0.32, 0.2, 0.26, C.mist); if (w > 1.7) { books(-0.2, 0.28, h, -0.04, 0.2, 0.25); box(0.012, 0.2, 0.16, C.white, 0.3, h, -0.04, o); vine(0.52, h, 0.02, 0.06, C.clay, [[0.2, 0.3], [-0.5, 0.2]]); } } else { lidBox(-w * 0.28, h, -0.02, 0.36, 0.22, 0.3, C.cream); lidBox(-w * 0.28 + 0.4, h, -0.01, 0.34, 0.18, 0.3, C.mist); }
    shade(w, d, { s: 0.11, a: 0.46 }); solid({ w, d });
  },
  shelf(p) {
    const { w, d, h } = p, n = Math.max(1, Math.round(w / 0.8)), m = Math.max(2, Math.round((h - 0.08) / 0.38)), cw = (w - 0.022) / n, y0 = 0.07, ch = (h - y0 - 0.024) / m, o = { m: 'oak', r: 0.004 };
    for (let i = 0; i <= n; i++) box(0.022, h, d, C.oak, -w / 2 + 0.011 + i * cw, 0, 0, o); for (let j = 0; j <= m; j++) for (let i = 0; i < n; i++) box(cw - 0.022, 0.022, d - 0.012, C.oak, -w / 2 + 0.011 + (i + 0.5) * cw, y0 + j * ch, -0.002, o); box(w - 0.03, h - y0, 0.007, C.warm, 0, y0, -d / 2 + 0.006, { r: 0 });
    const last = { toy: 0, bit: 2 }; for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const a = -w / 2 + 0.022 + i * cw + 0.012; stock(a, a + cw - 0.046, y0 + j * ch + 0.0225, d - 0.06, ch - 0.03, j === 0, last); }
    if (h < 1.6) { sprig(-w / 2 + 0.2, h, 0, 0.075, C.clay, 1); pile(-w / 2 + 0.55, h, 0, 2); vine(w / 2 - 0.2, h, 0, 0.065, C.milk, [[0.2, 0.4], [-0.5, 0.26], [0.8, 0.3]]); if (w > 1.6) lidBox(0.2, h, 0, 0.32, 0.17, 0.24, C.mist); } else { vine(w / 2 - 0.22, h, 0.01, 0.075, C.milk, [[0.1, 0.55], [-0.6, 0.35], [0.7, 0.42]]); lidBox(-w / 2 + 0.3, h, 0, 0.38, 0.2, 0.28, C.cream); }
    shade(w, d, { s: 0.11, a: 0.44 }); solid({ w, d });
  },
  credenza(p) {
    if (p.wood === 'walnut') return sideboard(p); const { w, d, h } = p, n = Math.max(2, Math.round(w / 0.62)), cw = (w - 0.05) / n, y0 = 0.12, F = d / 2, o = { m: 'oak', r: 0.005 };
    box(w, 0.026, d, C.oak, 0, h - 0.026, 0, { m: 'oak', r: 0.008 }); for (const s of [-1, 1]) box(0.024, h - y0 - 0.02, d, C.oak, s * (w / 2 - 0.012), y0, 0, o); box(w - 0.04, 0.022, d - 0.01, C.oak, 0, y0, 0, o); box(w - 0.05, h - y0 - 0.04, d - 0.06, C.gap, 0, y0 + 0.015, -0.02, { r: 0 }); for (const x of [-1, 1]) for (const z of [-1, 1]) box(0.028, y0, 0.028, C.white, x * (w / 2 - 0.12), 0, z * (d / 2 - 0.07), { m: 'satin', r: 0.004 }); for (const z of [-1, 1]) box(w - 0.2, 0.02, 0.022, C.white, 0, y0 - 0.02, z * (d / 2 - 0.07), { m: 'satin' });
    for (let i = 0; i < n; i++) k.at((i - (n - 1) / 2) * cw, y0 + 0.026, F - 0.018, 0, () => { const dh = h - y0 - 0.058, dw = cw - 0.006; box(dw, dh, 0.018, i % 3 === 1 ? C.oak : C.wall, 0, 0, 0, { m: i % 3 === 1 ? 'oak' : 'satin', r: 0.003, grain: 'y' }); if (i % 3 === 1) for (let q = 0; q < Math.floor(dw / 0.028); q++) box(0.016, dh - 0.01, 0.008, C.oak, -dw / 2 + 0.02 + q * 0.028, 0.005, 0.011, { m: 'oak', r: 0.003, grain: 'y' }); k.box(0.09, 0.012, 0.012, C.slate, (i % 2 ? -1 : 1) * (dw / 2 - 0.08), dh - 0.04, 0.02, { m: 'satin', r: 0.003 }); });
    const a = w / 2, low = h < 0.62; if (low) { pile(-a + 0.22, h, 0, 3); sprig(-a + 0.52, h, 0, 0.055, C.milk, 0); tray(a - 0.36, h, 0, 0.32, 0.24, 0.05, C.cream, { m: 'cloth' }); notebook(a - 0.36, h + 0.009, 0, 1.4, C.slate); mug(a - 0.72, h, 0.04, MUG[7], 2.4); } else {
      k.at(-a + 0.2, h, -0.03, 0.4, () => { drop(0, 0, 0, 0.05); vase([[0.044, 0], [0.075, 0.06], [0.068, 0.14], [0.03, 0.2], [0.034, 0.222], [0.028, 0.218], [0.025, 0.19]], C.stone); for (let i = 0; i < 4; i++) { const g = i * 1.7, q = 0.07 + 0.05 * i, y = 0.42 + 0.06 * (i % 3), P = [[0, 0.17, 0], [Math.sin(g) * q * 0.35, y * 0.72, Math.cos(g) * q * 0.35], [Math.sin(g) * q, y, Math.cos(g) * q]], cu = curveOf(P); limb(P, 0.003, 0.0016, '#8A6B52', { n: 5, len: 6 }); for (let j = 0; j < 8; j++) { const v = cu.getPoint(0.42 + j * 0.08); leaf([v.x, v.y, v.z], g + j * 2.4, { l: 0.05, w: 0.036, lean: 0.9, bend: 0.4, n: 3, half: 1, c0: '#7FA58A', c1: '#A9C6A4' }); } } });
      if (w > 1.2) { books(-a + 0.42, -a + 0.78, h, -0.03, 0.22, 0.26); } k.at(a - 0.28, h, -0.08, -0.2, () => { box(0.27, 0.21, 0.016, C.oak2, 0, 0, 0, { m: 'oak', r: 0.003 }); pic('ph3', 0.24, 0.18, 0, 0.105, 0.0086); }, { rx: -0.12 });
      if (w > 1.7) k.at(0.18, h, 0.02, 0.06, () => {                       // 会议室的杂物盘：遥控器、绕成一圈的线、两支笔
        tray(0, 0, 0, 0.34, 0.24, 0.05, C.cream, { m: 'cloth' }); k.at(-0.09, 0.008, 0, 0.35, () => { box(0.044, 0.016, 0.165, C.ink, 0, 0, 0, { m: 'satin', r: 0.006 }); for (let i = 0; i < 8; i++) k.box(0.009, 0.002, 0.009, i ? '#8A93A8' : '#D9707F', (i % 2 - 0.5) * 0.02, 0.017, -0.06 + (i >> 1) * 0.022, { r: 0 }); }); for (let i = 0; i < 4; i++) k.ring(0.043 + i * 0.002, 0.0026, C.white, 0.075, 0.012 + i * 0.005, -0.02 + jit(0.004), { m: 'satin', rx: PI / 2 + jit(0.06), k: 5, n: 24 }); k.box(0.02, 0.012, 0.034, C.white, 0.09, 0.018, 0.04, { m: 'satin', ry: 0.5 }); pen(0.07, 0.008, 0.085, 0.15, C.clay); pen(0.05, 0.008, 0.07, -0.05, C.navy);
      });
    }
    shade(w - 0.1, d, { s: 0.12, a: 0.42 }); solid({ w, d });
  },
  booth(p) {
    const { w, d, h } = p, t = 0.06, G = C.slate, o = { m: 'satin' }, iw = w - t * 2, F = d / 2, f = 0.045; box(w, 0.06, d, C.dark, 0, 0, 0, { ...o, r: 0.006 }); box(w, 0.1, d, '#E3E0D8', 0, h - 0.1, 0, { ...o, r: 0.012 });
    for (const s of [-1, 1]) { box(t, h - 0.16, d - 0.02, '#E3E0D8', s * (w - t) / 2, 0.06, 0, { ...o, r: 0.008 }); for (const z of [-1, 1]) box(0.003, h - 0.2, 0.004, C.gap, s * (w / 2 + 0.0002), 0.08, z * d / 6, { r: 0 }); } box(w, h - 0.16, t, '#E3E0D8', 0, 0.06, -(d - t) / 2, o); box(iw, 0.008, d - t, '#79828F', 0, 0.06, t / 2, { m: 'cloth', r: 0 });
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const hh = (h - 0.2) / 3; k.box(iw / 3 - 0.008, hh - 0.008, 0.03, (i + j) % 4 === 1 ? '#9BA3AE' : C.felt, (i - 1) * iw / 3, 0.075 + (j + 0.5) * hh, -d / 2 + t + 0.014, { m: 'cloth', r: 0.012 }); for (const s of [-1, 1]) k.box(0.03, hh - 0.008, (d - t - 0.08) / 3 - 0.008, (i + j) % 4 === 2 ? '#9BA3AE' : C.felt, s * (iw / 2 - 0.014), 0.075 + (j + 0.5) * hh, (i - 1) * (d - t - 0.08) / 3 + 0.02, { m: 'cloth', r: 0.012 }); }
    for (const s of [-1, 1]) box(f, h - 0.16, 0.05, G, s * (w / 2 - f / 2 - 0.004), 0.06, F - 0.026, { ...o, r: 0.005 }); box(w - 0.02, f, 0.05, G, 0, h - 0.1 - f, F - 0.026, { ...o, r: 0.005 }); box(w - 0.1, 0.03, 0.05, G, 0, 0.06, F - 0.026, o);
    const gw = w - 0.3; k.box(gw, h - 0.25, 0.01, '#DCEFFA', -w / 2 + f + 0.012 + gw / 2, h / 2 - 0.01, F - 0.026, { m: 'glass', r: 0 }); box(0.16, h - 0.24, 0.036, C.oak, w / 2 - f - 0.086, 0.09, F - 0.028, { m: 'oak', r: 0.004, grain: 'y' }); box(0.034, h - 0.24, 0.036, G, -w / 2 + f + 0.018, 0.09, F - 0.026, o); k.box(gw, 0.12, 0.002, '#F6F9FC', -w / 2 + f + 0.012 + gw / 2, 1.25, F - 0.019, { m: 'glass', r: 0 }); k.box(gw, 0.04, 0.002, '#F6F9FC', -w / 2 + f + 0.012 + gw / 2, 1.36, F - 0.019, { m: 'glass', r: 0 });
    for (const y of [0.9, 1.24]) k.cyl(0.007, 0.007, 0.05, C.alu, w / 2 - f - 0.12, y, F + 0.012, { m: 'metal', rx: PI / 2, n: 8 }); k.box(0.02, 0.42, 0.018, C.oak2, w / 2 - f - 0.12, 1.07, F + 0.04, { m: 'oak', r: 0.007 }); pic(p.sign, 0.11, 0.073, w / 2 - f - 0.086, 1.56, F - 0.0095, { part: [0.35, 0, 0.65, 1] });
    box(iw - 0.02, 0.026, 0.34, C.oak, 0, 0.98, -d / 2 + t + 0.19, { m: 'oak', r: 0.008 }); for (const s of [-1, 1]) box(0.02, 0.09, 0.22, C.white, s * (iw / 2 - 0.09), 0.89, -d / 2 + t + 0.14, o); k.box(0.12, 0.07, 0.01, C.white, 0.24, 1.09, -d / 2 + t + 0.035, { ...o, r: 0.004 }); for (const q of [-1, 1]) k.box(0.03, 0.03, 0.002, C.alu, 0.24 + q * 0.026, 1.09, -d / 2 + t + 0.041, { r: 0 }); notebook(-0.2, 1.006, -d / 2 + t + 0.2, 0.25, C.clay, { pen: C.navy }); paperCup(0.08, 1.006, -d / 2 + t + 0.2, C.milk, { sleeve: true, lid: true });
    k.at(-0.03, 1.006, -d / 2 + t + 0.33, 0, () => { k.at(0.3, 0.012, -0.02, 0.5, () => { k.ring(0.078, 0.0065, C.white, 0, 0, 0, { m: 'satin', k: 6, n: 24, arc: PI, rx: -PI / 2 }); for (const s of [-1, 1]) { k.cyl(0.034, 0.034, 0.022, C.white, s * 0.078, 0.02, 0.012, { m: 'satin', n: 20, rz: PI / 2 }); k.cyl(0.031, 0.031, 0.014, C.dark, s * 0.063, 0.02, 0.012, { m: 'cloth', n: 20, rz: PI / 2 }); } }); }); pic('doc0', 0.148, 0.21, -w * 0.18, 1.62, F - 0.0195, { rz: 0.05 }); k.box(0.148, 0.21, 0.0008, '#FFFEFA', -w * 0.18, 1.62, F - 0.0202, { m: 'paper', r: 0, rz: 0.05 });
    k.at(0.06, 0.068, 0.12, 0, () => stamp('stool' + '#C9B79E', barStool('#C9B79E'), 0, 0, 0, 0.3)); k.cyl(0.1, 0.1, 0.012, '#FFE9C8', 0, h - 0.108, 0, { m: 'glow', n: 28 }); k.put(new THREE.PlaneGeometry(iw - 0.02, h - 0.4), '#FFD9A8', 0, h * 0.62, -d / 2 + t + 0.032, { m: soft.pool, cast: false }); k.ring(0.106, 0.008, C.white, 0, h - 0.104, 0, { rx: PI / 2, ...o, k: 6, n: 32 }); for (let i = 0; i < 7; i++) k.box(0.2, 0.004, 0.006, C.slate, 0, h - 0.1005, -d / 2 + 0.16 + i * 0.014, { r: 0 });
    shade(w, d, { s: 0.12, a: 0.5 }); solid({ w, d });
  },
  reception(p) {
    const { w, d, h } = p, F = d / 2, o = { m: 'satin' }; box(w - 0.08, 0.09, 0.1, C.slate, 0, 0, F - 0.13); box(w - 0.1, h - 0.13, 0.05, C.warm, 0, 0.09, F - 0.08, { ...o, r: 0.004 }); for (const s of [-1, 1]) { box(0.05, h - 0.13, d - 0.06, C.warm, s * (w / 2 - 0.025), 0.09, -0.03, { ...o, r: 0.006 }); box(0.04, 0.09, d - 0.2, C.slate, s * (w / 2 - 0.04), 0, -0.04); }
    // 胡桃木只贴左边一段，其余是暖白板
    const sw = w * 0.42, n = Math.floor(sw / 0.052); k.box(sw, h - 0.13, 0.008, '#6E4C35', -w / 2 + sw / 2, 0.09 + (h - 0.13) / 2, F - 0.052, { m: 'walnut', r: 0 }); k.box(0.004, h - 0.14, 0.004, C.gap, w * 0.2, 0.09 + (h - 0.13) / 2, F - 0.0545, { r: 0 }); for (let i = 0; i < n; i++) box(0.03, h - 0.14, 0.02, C.walnut, -w / 2 + (i + 0.5) * sw / n, 0.095, F - 0.044, { m: 'walnut', r: 0.004, grain: 'y' }); k.box(w - 0.1, 0.006, 0.02, '#FFE3BC', 0, 0.088, F - 0.09, { m: 'glow', r: 0 });
    k.top(w + 0.02, 0.32, 0.036, 0.012, C.stone, 0, h - 0.018, F - 0.16, { m: 'stone', bev: 0.005 }); box(w - 0.1, 0.026, d - 0.14, C.oak, 0, 0.72, -0.07, { m: 'oak', r: 0.006 }); box(0.4, 0.56, d - 0.24, C.wall, -w / 2 + 0.26, 0.15, -0.06, o); for (let i = 0; i < 3; i++) box(0.385, 0.18, 0.014, C.white, -w / 2 + 0.26, 0.155 + i * 0.186, -d / 2 + 0.056, { ...o, r: 0.004 });
    k.at(w * 0.33, h, F - 0.17, 0, () => { drop(0, 0, 0, 0.05); vase([[0.04, 0], [0.056, 0.04], [0.05, 0.11], [0.034, 0.14], [0.038, 0.155], [0.032, 0.152], [0.029, 0.13]], C.mist, { m: 'gloss' }); for (let i = 0; i < 7; i++) { const a = i * 2.4, q = 0.03 + 0.012 * i, y = 0.26 + 0.05 * (i % 3), X = Math.sin(a) * q, Z = Math.cos(a) * q; limb([[0, 0.12, 0], [X * 0.4, y * 0.75, Z * 0.4], [X, y, Z]], 0.0022, 0.0016, '#86AD6C', { n: 4, len: 4 }); for (let j = 0; j < 6; j++) leaf([X, y, Z], j * TAU / 6 + i, { l: 0.036, w: 0.03, lean: 0.55 + 0.1 * (i % 4), bend: 0.7, n: 2, half: 1, cell: 1, c0: '#F6D9BE', c1: ['#FFF8EC', '#EFB6C4', '#FFD0A6'][i % 3] }); k.ball(0.006, '#F2D27A', X, y + 0.006, Z, { n: 6 }); if (i % 2) leaf([X * 0.5, y * 0.75, Z * 0.5], a, { l: 0.07, w: 0.03, lean: 0.8, n: 3, half: 1 }); } });
    k.at(-w * 0.1, h, F - 0.18, 0.12, () => { drop(0, 0, 0, 0.09); k.box(0.24, 0.012, 0.17, C.dark, 0, 0.085, 0, { ...o, rx: 1.15, r: 0.005 }); pic('mfp', 0.22, 0.15, 0, 0.0877, 0.0056, { rx: 1.15 - PI / 2 }); k.box(0.1, 0.008, 0.1, C.alu, 0, 0.004, -0.03, { m: 'steel' }); k.box(0.05, 0.1, 0.006, C.alu, 0, 0.05, -0.035, { m: 'steel', rx: -0.2 }); }); tray(-w * 0.32, h, F - 0.17, 0.12, 0.08, 0.03, C.oak2, { m: 'oak' }); for (let i = 0; i < 7; i++) k.box(0.09, 0.0008, 0.055, C.milk, -w * 0.32, h + 0.01 + i * 0.001, F - 0.17, { r: 0, m: 'paper' });
    notebook(0.1, 0.746, -0.1, 0.2, C.navy, { pen: C.clay }); mug(0.38, 0.746, -0.12, MUG[2], 1); shade(w - 0.05, d - 0.12, { s: 0.13, a: 0.46 }); solid({ w, d });
  },
  coat(p) {
    const h = p.h, o = { m: 'oak' }; k.lathe([[0, 0], [0.17, 0], [0.175, 0.008], [0.17, 0.02], [0.03, 0.03], [0, 0.03]], C.oak2, 0, 0, 0, { ...o, n: 32 }); k.cyl(0.015, 0.02, h - 0.04, C.oak2, 0, h / 2, 0, { ...o, n: 12 }); k.ball(0.024, C.oak2, 0, h - 0.01, 0, { ...o, n: 14 });
    const peg = i => 0.32 + (i - 1) * PI / 3; for (let i = 0; i < 6; i++) k.at(0, i % 2 ? h - 0.09 : h - 0.24, 0, peg(i), () => { limb([[0, 0, 0.008], [0, -0.012, 0.06], [0, -0.008, 0.115], [0, 0.022, 0.145], [0, 0.062, 0.143]], 0.0098, 0.0078, C.oak2, { ...o, n: 8, len: 12 }); k.ball(0.0115, C.oak2, 0, 0.066, 0.142, { ...o, n: 10 }); });
    const [c, c2, s1, s2, t1] = [['#CFBFA3', '#77685A', C.clay, '#F3E3CC', C.milk], ['#5B6A86', '#C9BBA4', '#D3A08A', C.milk, '#DCE3DC']][p.x > 0 ? 1 : 0], hang = (i, r, fn) => k.at(0, h - 0.09, 0, peg(i), () => k.at(0, 0.004, r, 0, fn));
    hang(1, 0.125, () => hungCoat(Math.min(1.02, h * 0.58), c, c2)); hang(5, 0.125, () => hungScarf(s1, s2)); hang(3, 0.12, () => hungTote(t1, C.clay));
    if (!LAY.props.some(q => q.k === 'bench' && Math.hypot(q.x - p.x, q.z - p.z) < 3)) { limb([[0, 0.32, 0], [0.05, 0.32, -0.045]], 0.006, 0.006, C.white, { m: 'satin', n: 6, len: 1 }); k.ring(0.075, 0.006, C.white, 0.1, 0.32, -0.09, { rx: PI / 2, m: 'satin', k: 6, n: 22 }); k.at(0.1, 0.02, -0.09, 0.6, () => umbrella(C.navy), { rz: 0.07, rx: 0.05 }); }      // 旁边有等候区的伞桶，伞就不插这儿
    shade(0.32, 0.32, { s: 0.15, a: 0.4 }); solid({ r: 0.22 });
  },
  bins(p) {
    const { w, d, h } = p, n = Math.max(2, Math.round(w / 0.33)), a = w / n, G = '#E3E6EA', o = { m: 'satin' }; for (let i = 0; i < n; i++) k.at((i - (n - 1) / 2) * a, 0, 0, 0, () => {
      const b = a - 0.008, H = h - 0.13; box(b - 0.03, 0.03, d - 0.03, C.slate, 0, 0, 0); box(b, H - 0.03, d, G, 0, 0.03, 0, { ...o, r: 0.012 }); const lid = ['#B4C6DC', '#B9CDB4', '#DDBFA0'][i % 3]; box(b + 0.002, 0.13, d + 0.002, lid, 0, H, 0, { ...o, r: 0.016 }); box(b, 0.004, d, C.gap, 0, H - 0.002, 0, { r: 0 });
      if (i % 3 === 0) k.cyl(0.062, 0.062, 0.004, C.ink, 0, H + 0.07, d / 2 + 0.0002, { rx: PI / 2, n: 26 }), k.ring(0.064, 0.006, C.white, 0, H + 0.07, d / 2 + 0.002, { ...o, k: 6, n: 28 }); else if (i % 3 === 1) k.box(b * 0.66, 0.026, 0.004, C.ink, 0, H + 0.075, d / 2 + 0.0004, { r: 0 }); else k.box(b * 0.62, 0.075, 0.004, C.ink, 0, H + 0.072, d / 2 + 0.0004, { r: 0 }), k.box(b * 0.6, 0.07, 0.006, lid, 0, H + 0.078, d / 2 - 0.0, { ...o, rx: -0.2 });
      pic('bin' + i % 3, 0.15, 0.0554, 0, H * 0.72, d / 2 + 0.0008); k.box(b * 0.36, 0.012, 0.006, C.slate, 0, 0.08, d / 2, { ...o, r: 0.002 });
    }); shade(w, d, { s: 0.09, a: 0.45 }); solid({ w, d });
  },
  ext(p) {
    const q = p.h / 0.6, r = 0.07, o = { m: 'gloss' }, red = '#CF3348'; k.lathe([[0, 0], [0.1, 0], [0.105, 0.01], [0.1, 0.028], [0.085, 0.03], [0.082, 0.014], [0, 0.014]], C.white, 0, 0, 0, { m: 'satin', n: 28 });
    k.at(0, 0.016, 0, 0, () => { k.lathe([[0, 0.004], [r * 0.9, 0], [r, 0.012], [r, 0.36], [r * 0.9, 0.4], [r * 0.6, 0.43], [0.022, 0.445], [0.022, 0.465]], red, 0, 0, 0, { ...o, n: 28 }); k.cyl(0.02, 0.024, 0.04, C.alu, 0, 0.482, 0, { m: 'metal', n: 14 }); k.box(0.022, 0.012, 0.13, C.ink, 0, 0.535, 0.02, { m: 'satin', rx: 0.24 }); k.box(0.022, 0.01, 0.12, C.ink, 0, 0.506, 0.03, { m: 'satin', rx: -0.05 }); k.ring(0.011, 0.002, '#F2D27A', 0.02, 0.51, 0.01, { m: 'satin', k: 5, n: 14, ry: PI / 2 }); k.cyl(0.013, 0.013, 0.012, C.white, 0, 0.488, -0.026, { rx: PI / 2, n: 14, m: 'satin' }); k.tube([[0.02, 0.482, 0], [0.075, 0.475, 0.005], [0.098, 0.4, 0.015], [0.09, 0.24, 0.02], [0.082, 0.14, 0.02]], 0.0085, C.ink, { m: 'satin', n: 7, len: 22 }); k.cyl(0.011, 0.016, 0.07, C.ink, 0.081, 0.11, 0.02, { m: 'satin', n: 10 }); k.box(0.02, 0.016, 0.03, C.ink, 0.074, 0.22, 0.015, { r: 0.004 }); }, { s: q });
    k.at(0, 0, 0, 0, () => { const c = ART.ext, g = new THREE.CylinderGeometry(r * q + 0.0008, r * q + 0.0008, 0.17 * q, 10, 1, true, -0.85, 1.7), uv = g.attributes.uv, [a, b, e, f] = c.rect; for (let i = 0; i < uv.count; i++) uv.setXY(i, lerp(a, e, uv.getX(i)), lerp(b, f, uv.getY(i))); k.put(g, '#fff', 0, 0.23 * q, 0, { m: c.m, cast: false }); }); shade(0.18, 0.18, { s: 0.06 }); solid({ r: 0.11 });
  },
  plant(p) { const h = p.h; k.at(0, 0, 0, R() * TAU, () => (GROW[p.kind] ?? GROW.fig)(h, clamp(h / 1.7, 0.62, 1.15), p)); },
  planter(p) {
    const { w, d, h } = p, bh = Math.min(0.42, h * 0.46), c = C.warm; for (const x of [-1, 1]) box(0.04, 0.05, d - 0.08, C.slate, x * (w / 2 - 0.12), 0, 0); tray(0, 0.045, 0, w, d, bh - 0.045, c, { m: 'satin', r: 0.004 }); for (const s of [-1, 1]) { k.box(w + 0.004, 0.02, 0.02, C.oak, 0, bh - 0.004, s * (d / 2 - 0.008), { m: 'oak' }); k.box(0.02, 0.02, d + 0.004, C.oak, s * (w / 2 - 0.008), bh - 0.004, 0, { m: 'oak' }); } box(w - 0.02, 0.01, d - 0.02, C.soil, 0, bh - 0.045, 0, { r: 0 }); for (let i = 0; i < w * 46; i++) k.put(chip, ['#6B5145', '#7A6051', '#5F483E', '#8A6E5C'][i % 4], (R() - 0.5) * (w - 0.06), bh - 0.032, (R() - 0.5) * (d - 0.06), { ry: R() * 6, rx: jit(0.5), rz: jit(0.5), s: [0.012 + R() * 0.012, 0.006, 0.008 + R() * 0.006] });
    const y = bh - 0.036, H = h - bh, n = Math.max(3, Math.round(w / 0.21)); for (let i = 0; i < n; i++) k.at((i - (n - 1) / 2) * (w - 0.18) / (n - 1) + jit(0.02), y, jit(d * 0.12), R() * 6, () => {
      const t = [0, 1, 2, 0, 2, 1, 0, 2][i % 8], g = 0.78 + R() * 0.3;
      if (t === 0) for (let j = 0; j < 8; j++) leaf([Math.sin(j * 2.4) * 0.045 * Math.sqrt(j / 3), 0, Math.cos(j * 2.4) * 0.045 * Math.sqrt(j / 3)], j * 2.4, { l: H * g * (1 - 0.06 * j), w: 0.05, lean: 0.03 + 0.02 * j, bend: 0.12, fold: 0.5, n: 5, half: 1, prof: LEAF.blade, cell: 2, c0: '#fff', c1: '#fff', b: 0.85 + R() * 0.3 });
      else if (t === 1) for (let j = 0; j < 6; j++) { const a = j * 1.05 + jit(0.3), q = 0.1 + 0.05 * R(), u = H * g * (0.6 + 0.4 * R()), P = [[0, 0, 0], [Math.sin(a) * q * 0.35, u * 0.6, Math.cos(a) * q * 0.35], [Math.sin(a) * q, u, Math.cos(a) * q]], cu = curveOf(P); limb(P, 0.0065, 0.003, '#6E9A5C', { n: 5, len: 6 }); for (let e = 0; e < 14; e++) { const v = cu.getPoint(0.25 + e * 0.054); leaf([v.x, v.y, v.z], a + (e % 2 ? 1.45 : -1.45), { l: 0.062, w: 0.034, lean: 0.85, bend: 0.35, fold: 0.2, n: 2, half: 1, cell: 1, c0: '#356B45', c1: '#5D9A60', b: 0.85 + R() * 0.3 }); } }
      else for (let j = 0; j < 15; j++) leaf([jit(0.03), 0, jit(0.03)], j * 2.4, { l: 0.17 + R() * 0.12, w: 0.075, lean: 0.25 + R() * 0.75, bend: 1.1, n: 4, half: 1, c0: '#4F8A55', c1: '#93C47C', b: 0.8 + R() * 0.35 });
    }); shade(w, d, { s: 0.11, a: 0.42 }); solid({ w, d });
  },
  // ---- 墙上的：原点在中心，墙面在 z=0
  tv(p) {
    const { w, h } = p; k.box(w * 0.4, h * 0.45, 0.025, C.slate, 0, 0, 0.0125, { m: 'satin' }); k.box(w, h, 0.032, C.ink, 0, 0, 0.041, { m: 'satin', r: 0.008 }); k.box(w * 0.7, h * 0.6, 0.02, C.ink, 0, -h * 0.1, 0.024, { m: 'satin', r: 0.008 }); const m = tvScreen(p); k.decal(m, [0, 0, 1, 1], w - 0.022, h - 0.026, 0, 0.004, 0.0576); k.box(0.02, 0.003, 0.002, C.alu, 0, -h / 2 + 0.005, 0.0576, { r: 0 });
    k.box(Math.min(0.9, w * 0.62), 0.06, 0.07, C.dark, 0, -h / 2 - 0.075, 0.037, { m: 'cloth', r: 0.02 });
  },
  poster(p) {
    if (p.x !== undefined) { const near = LAY.props.filter(q => q.k === 'poster' && Math.hypot(q.x - LAY.boss.x, q.z - LAY.boss.z) < 3.5); if (near.includes(p)) { if (near[0] === p) k.at(near.reduce((s, q) => s + toLocal(p, q.x, q.z)[0], 0) / near.length, 0, 0, 0, photoWall); return; } }      // 总管身边那面墙挂团队照片，不挂装饰画
    const { w, h } = p, wide = w > h, n = wide ? ['l0', 'l1'][post.l++ % 2] : ['p0', 'p1', 'p2'][post.p++ % 3], a = wide ? 1.4985 : 0.7141, b = 0.018, m = Math.min(w, h) * 0.08, fw = w - b * 2, fh = h - b * 2; let iw = fw - m * 2, ih = iw / a; if (ih > fh - m * 2) { ih = fh - m * 2; iw = ih * a; }
    k.box(fw + 0.004, fh + 0.004, 0.012, '#FFFDF8', 0, 0, 0.008, { r: 0 }); for (const s of [-1, 1]) { k.box(b, h, 0.026, C.oak2, s * (w - b) / 2, 0, 0.014, { m: 'oak', r: 0.003 }); k.box(fw, b, 0.026, C.oak2, 0, s * (h - b) / 2, 0.014, { m: 'oak', r: 0.003 }); } pic(n, iw, ih, 0, h * 0.008, 0.0147); k.put(wallShade(w, h), '#fff', 0, 0, 0.001, { m: soft.wall, cast: false });
  },
  clock(p) {
    const r = p.w / 2; k.cyl(r, r, 0.03, C.milk, 0, 0, 0.015, { rx: PI / 2, n: 44, m: 'satin' }); k.ring(r - 0.004, 0.0105, C.oak2, 0, 0, 0.029, { m: 'oak', k: 8, n: 52 }); const c = ART.dial, g = new THREE.CircleGeometry(r - 0.006, 40), uv = g.attributes.uv, [a, b, e, f] = c.rect; for (let i = 0; i < uv.count; i++) uv.setXY(i, lerp(a, e, uv.getX(i)), lerp(b, f, uv.getY(i))); k.put(g, '#fff', 0, 0, 0.0306, { m: c.m, cast: false });
    k.cyl(0.0085, 0.0085, 0.012, C.navy, 0, 0, 0.036, { rx: PI / 2, n: 14, m: 'satin' }); k.put(wallShade(r * 1.8, r * 1.8), '#fff', 0, 0, 0.001, { m: soft.wall, cast: false }); const m = here(), hand = (l, w, z) => { const H = group(soft.root), q = new Kit(H), s = r / 0.17; m.decompose(H.position, H.quaternion, H.scale); H.translateZ(z); const v = new THREE.Group(); H.add(v); q.parent = v; q.box(w * s, l * s, 0.003, C.navy, 0, (l * 0.36) * s, 0, { m: 'satin', r: 0.001, cast: false }); q.done(); return v; }; clocks.push([hand(0.1, 0.011, 0.034), hand(0.145, 0.0072, 0.0385)]);
  },
  sign(p) {
    if (p.raised) return letters(p); const { w, h } = p, H = Math.min(h, w / 4.2), W2 = H * 5; k.box(W2 - 0.1, H - 0.1, 0.014, C.slate, 0, 0, 0.007, { r: 0 }); k.plate(W2, H, 0.012, 0.016, '#ECE4D6', 0, 0, 0.021, { m: 'satin', bev: 0.002 }); pic(p.sign, W2 - 0.03, H - 0.024, 0, 0, 0.0278); k.put(wallShade(W2, H), '#fff', 0, 0, 0.001, { m: soft.wall, cast: false });
  },
};
let post, clocks, screens;
// 门口的名字：一个个哑光的立体字直接钉在墙上，不发光、不衬底板。五层镂空的薄片叠出 1 厘米厚，侧边深一点
function letters({ name, w, h, raised }) {
  const m = airy(new THREE.MeshStandardMaterial({ roughness: 0.85, vertexColors: true, alphaTest: 0.5 })), px = 1024, py = Math.round(px * h / w); m.name = 'letters'; needFont(`96px ${FONT.head}`, name);
  m.map = canvasTex(px, py, (g, a, b) => { g.clearRect(0, 0, a, b); g.fillStyle = 'rgba(255,255,255,.004)'; g.fillRect(0, 0, a, b); g.fillStyle = '#fff'; g.textAlign = 'center'; let s = b, t; do { g.font = `${s -= 4}px ${FONT.head}`; t = g.measureText(name); } while (t.width > a * 0.97); g.fillText(name, a / 2, (b + t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2); }).tex;      // 照字真正的上下边居中：f、l 比别的字母高，按行高摆会削掉头
  for (let i = 0; i < 6; i++) k.put(new THREE.PlaneGeometry(w, h), i < 5 ? '#' + new THREE.Color(raised).multiplyScalar(0.62).getHexString() : raised, 0, 0, 0.002 + i * 0.002, { m, cast: false });
}
// 站着碰头的小高桌（round 写 h 大于 0.9）：圆底盘、中柱带踏脚圈、两把吧凳，桌上是刚说到一半的样子
function standing({ w, h }) {
  const r = w / 2, y = h + 0.002; k.fan(0, r, -PI, PI, 0.026, C.milk, 0, h - 0.026, 0, { bev: 0.007, m: 'satin', curve: 40 }); k.cyl(r - 0.013, r - 0.013, 0.003, C.oak, 0, h + 0.0005, 0, { m: 'oak', n: 48 });
  k.cyl(0.028, 0.028, h - 0.05, C.white, 0, h / 2, 0, { m: 'satin', n: 18 }); k.cyl(0.13, 0.05, 0.03, C.white, 0, h - 0.041, 0, { m: 'satin', n: 20 }); k.lathe([[r * 0.58, 0], [r * 0.58, 0.006], [r * 0.52, 0.014], [0.05, 0.026], [0, 0.026]], C.white, 0, 0, 0, { m: 'satin', n: 36 }); k.ring(r * 0.42, 0.009, C.white, 0, 0.3, 0, { rx: PI / 2, m: 'satin', k: 7, n: 32 }); for (const a of [0, PI / 2]) k.cyl(0.007, 0.007, r * 0.84, C.white, 0, 0.3, 0, { m: 'satin', n: 7, rz: PI / 2, ry: a }); shade(r * 1.2, r * 1.2, { s: 0.18, a: 0.42 });
  paper(-r * 0.12, y, -r * 0.02, 0.2, 'doc1'); paper(r * 0.1, y + 0.0012, r * 0.06, -0.16, 'doc0'); pen(r * 0.02, y + 0.003, r * 0.42, 0.5, C.clay); notebook(-r * 0.6, y, r * 0.18, 0.5, C.navy, { pen: C.clay }); paperCup(r * 0.62, y, -r * 0.3, C.milk, { sleeve: true, lid: true }); drop(r * 0.62, y, -r * 0.3, 0.03); mug(-r * 0.34, y, -r * 0.62, MUG[8], 2.2, { fill: '#6B4A35' }); drop(-r * 0.34, y, -r * 0.62, 0.042); sprig(r * 0.3, y, -r * 0.66, 0.042, C.clay, 2);
  for (const [a, q, turn] of [[2.0, 0.08, 0.35], [-1.0, 0.05, -0.12]]) seatAt('stool' + '#C9B79E', barStool('#C9B79E'), Math.sin(a) * (r + q), Math.cos(a) * (r + q), a + PI + turn, 0.17); solid({ r: r - 0.03 });
}
// 总管背后的矮边柜：和环台同一块胡桃、同一种石台面。左边一列敞着放书和纸盒，右边两扇平门；台上是她自己的东西
function sideboard({ w, d, h }) {
  const WAL = '#B08D6F', STONE = '#EAE1D3', o = { m: 'walnut', r: 0.004 }, y0 = 0.08, T = h - 0.034, cw = (w - 0.024) / 3, bh = T - y0, a = w / 2, F = d / 2;
  box(w - 0.12, y0, d - 0.1, C.dark, 0, 0, -0.01, { r: 0 }); box(w - 0.04, 0.014, d - 0.05, C.dark, 0, T, -0.01, { r: 0 }); k.box(w + 0.012, 0.022, d + 0.01, STONE, 0, h - 0.011, 0.003, { m: 'stone', r: 0.005 });      // 台面和柜身之间留一道暗缝，跟环台一样
  for (const x of [-a + 0.011, -a + 0.012 + cw, a - 0.011]) box(0.022, bh, d, WAL, x, y0, 0, { ...o, grain: 'y' }); for (const y of [y0, T - 0.022]) box(w - 0.024, 0.022, d - 0.004, WAL, 0, y, -0.001, o); box(w - 0.04, bh - 0.02, 0.01, '#8C6B50', 0, y0 + 0.01, -F + 0.008, { m: 'walnut', r: 0 });
  for (const s of [0, 1]) box(cw - 0.012, bh - 0.05, 0.02, WAL, -a + 0.012 + cw * (s + 1.5) + 0.002, y0 + 0.025, F - 0.013, { ...o, grain: 'y' }); k.box(0.007, bh * 0.42, 0.009, '#D8B47E', -a + 0.012 + cw * 2 - 0.03, y0 + bh * 0.56, F + 0.0025, { m: 'satin', r: 0.002 });
  const m = y0 + 0.022, sy = m + (bh - 0.044) * 0.54, x0 = -a + 0.03, x1 = x0 + cw - 0.034; box(cw - 0.02, 0.018, d - 0.05, WAL, (x0 + x1) / 2, sy - 0.018, -0.01, o); books(x0, x1 - 0.06, m, 0.02, d - 0.12, sy - m - 0.035); lidBox((x0 + x1) / 2 + 0.03, sy, 0.02, cw * 0.66, T - sy - 0.06, d * 0.6, C.cream);
  // 台上：一摞横着的书压着小摆件、一盆绿植、一张合影、她的奶油色小包
  books(-a + 0.08, -a + 0.34, h, -0.03, 0.2, 0.23, false); box(0.012, 0.15, 0.13, STONE, -a + 0.352, h, -0.03, { m: 'stone' }); const top = pile(-a + 0.53, h, 0.01, 3); k.at(-a + 0.53, top, 0.02, -0.4, () => { k.cyl(0.036, 0.04, 0.05, C.milk, 0, 0.025, 0, { m: 'gloss', n: 24 }); k.cyl(0.03, 0.03, 0.002, '#F3D9B4', 0, 0.051, 0, { m: 'satin', n: 20 }); });
  sprig(0.05, h, -0.03, 0.068, C.milk, 0); k.at(a - 0.42, h, -0.06, 0.12, () => { box(0.2, 0.155, 0.014, WAL, 0, 0, 0, { m: 'walnut', r: 0.003 }); pic('ph0', 0.172, 0.129, 0, 0.0775, 0.0075); }, { rx: -0.13 });
  k.at(a - 0.165, h, 0.05, -0.2, () => { const L = { m: 'leather' }, c = '#EADFCB'; shade(0.24, 0.1, { y: 0.001, s: 0.03, a: 0.45 }); k.put(cushion(0.25, 0.17, 0.095, { r: 0.03, q: 2, puff: 0.004, side: 0.008 }), c, 0, 0.086, 0, L); k.plate(0.235, 0.1, 0.006, 0.03, c, 0, 0.128, 0.0535, { ...L, rx: -0.03 }); k.box(0.022, 0.026, 0.008, '#D8B47E', 0, 0.084, 0.06, { m: 'satin', r: 0.003 }); k.tube([[-0.075, 0.16, 0], [-0.07, 0.22, 0.004], [0, 0.262, 0.006], [0.07, 0.22, 0.004], [0.075, 0.16, 0]], 0.0065, c, { ...L, n: 8, len: 20 });
    k.at(-0.072, 0.172, 0.063, 0, () => { for (const s of [-1, 1]) { k.put(new THREE.ConeGeometry(0.021, 0.044, 10, 1), C.navy, s * 0.024, 0.001, 0, { m: 'cloth', rz: s * PI / 2, s: [1, 1, 0.42] }); k.box(0.013, 0.055, 0.003, C.navy, s * 0.012, -0.028, 0, { m: 'cloth', r: 0.001, rz: s * 0.3 }); } k.ball(0.0085, C.navy, 0, 0, 0.004, { m: 'cloth', n: 10 }); }); });
  shade(w - 0.08, d, { s: 0.13, a: 0.46 }); solid({ w, d });
}

const chip = new THREE.OctahedronGeometry(1, 0);                         // 盆面上的碎树皮

// ================================================================ 绿植
function pot(r, h, kind, c) {
  if (kind === 2) {                                                        // 藤编筐：相邻两根一里一外，看得出经纬
    const E = '#DCCBA8', { m, rect: [u0, v0, u1, v1] } = ART.weave, side = Array.from({ length: 11 }, (_, i) => new THREE.Vector2(r * (0.8 + 0.2 * Math.sin(i / 10 * PI * 0.62)), 0.004 + i / 10 * h)); for (let s = 0; s < 3; s++) { const g = new THREE.LatheGeometry(side, 14, s * TAU / 3, TAU / 3), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, lerp(u0, u1, uv.getX(i)), lerp(v0, v1, uv.getY(i))); k.put(g, '#fff', 0, 0, 0, { m, cast: false }); }
    k.cyl(r * 0.92, r * 0.78, h - 0.05, '#A8946F', 0, h / 2 - 0.02, 0, { n: 24 }); for (const [q, e] of [[0, 0], [0.012, PI / 26]]) k.put(new THREE.TorusGeometry(r * 0.955, 0.0075, 6, 52), E, 0, h - q, 0, { rx: PI / 2, rz: e });
    for (const s of [-1, 1]) for (const q of [0, 0.009]) k.tube([[s * r * 0.96, h - 0.03, -0.052 + q], [s * (r + 0.012), h + 0.036, -0.032 + q], [s * (r + 0.012), h + 0.036, 0.024 + q], [s * r * 0.96, h - 0.03, 0.046 + q]], 0.0056, E, { n: 6, len: 12 });
  } else {
    k.lathe(kind ? [[0, 0], [r * 0.88, 0], [r * 0.9, 0.006], [r * 0.985, h * 0.6], [r, h - 0.004], [r * 0.99, h], [r * 0.87, h], [r * 0.86, h - 0.004], [r * 0.85, h - 0.06]] : [[0, 0], [r * 0.7, 0], [r * 0.73, 0.006], [r * 0.93, h * 0.55], [r, h * 0.9], [r, h - 0.004], [r * 0.99, h], [r * 0.9, h], [r * 0.88, h - 0.06]], c, 0, 0.012, 0, { n: 34, m: kind ? 'matte' : 'satin' });
    k.lathe([[0, 0], [r * 1.02, 0], [r * 1.08, 0.016], [r * 1.05, 0.018], [r * 0.98, 0.008], [0, 0.008]], kind ? '#B9B5AD' : c, 0, 0, 0, { n: 34, m: 'satin' });
  }
  const y = h - 0.035; k.cyl(r * 0.9, r * 0.9, 0.006, C.soil, 0, y, 0, { n: 24 }); for (let i = 0; i < 32; i++) { const a = i * 2.4 + jit(0.3), q = r * 0.84 * Math.sqrt((i + 0.5) / 32); k.put(chip, ['#6B5145', '#7A6051', '#5F483E', '#8A6E5C'][i % 4], Math.sin(a) * q, y + 0.005, Math.cos(a) * q, { ry: R() * 6, rx: jit(0.5), rz: jit(0.5), s: [0.011 + R() * 0.011, 0.005, 0.007 + R() * 0.006] }); }
  shade(r * 1.5, r * 1.5, { s: r * 0.55, a: 0.5 }); solid({ r: r + 0.03 }); return y + 0.003;
}
const POT = [[0, C.milk], [1, '#C6C3BC'], [2, ''], [0, '#C98A66'], [1, '#8F9299']], potOf = p => POT[(p.i * 3 + 2) % 5];                      // 前五盆的盆都不一样
const GROW = {
  // 琴叶榕：木质主干带两三根分枝，提琴形的大叶一圈圈朝外，越靠顶越密越嫩
  fig(h, s, p) {
    const [t, c] = potOf(p), y = pot(0.2 * s, (t === 2 ? 0.36 : 0.38) * s, t, c), T = '#8A6E55'; const stem = (P, r0, r1, n, a0, top) => {
      limb(P, r0, r1, T, { n: 8, len: 10 }); const cu = curveOf(P); for (let i = 0; i < n; i++) { const u = lerp(a0, 1, i / (n - 1)), v = cu.getPoint(u), a = i * 2.4 + P[0][1] * 40, up = u ** 2, l = (0.33 - 0.1 * up + jit(0.03)) * s; leaf([v.x, v.y, v.z], a, { l, w: l * 0.66, lean: lerp(1.0, 0.28, up) + jit(0.12), bend: lerp(0.95, 0.5, up) + jit(0.15), fold: 0.16, wave: 0.007, roll: jit(0.22), n: 9, prof: LEAF.fiddle, c0: up > 0.8 && top ? '#5F9A50' : '#356B41', c1: up > 0.8 && top ? '#97C173' : '#568F55', b: 0.86 + R() * 0.26 }); }
    };
    const H = h - 0.17 * s; stem([[0.01, y - 0.02, 0], [0.025, h * 0.4, 0.015], [-0.02, h * 0.64, 0.02], [0.015, H, 0]], 0.0165 * s, 0.007 * s, 21, 0.4, true); stem([[0.02, h * 0.44, 0.015], [0.1 * s, h * 0.56, 0.05 * s], [0.145 * s, H * 0.86, 0.07 * s]], 0.0095 * s, 0.006 * s, 11, 0.42, true); stem([[-0.01, h * 0.52, 0.02], [-0.08 * s, h * 0.62, -0.05 * s], [-0.12 * s, H * 0.77, -0.09 * s]], 0.009 * s, 0.006 * s, 9, 0.45, false);
  },
  // 散尾葵：一丛细竿，羽状长叶朝外弧下来，小叶成 V 形两排
  palm(h, s, p) {
    const [t, c] = potOf(p), y = pot(0.2 * s, 0.36 * s, t, c), n = 10; for (let i = 0; i < n; i++) {
      const a = i * 2.4 + jit(0.25), k1 = i / (n - 1), top = lerp(h, h * 0.62, k1), out = lerp(0.16, 0.52, k1) * s, dx = Math.sin(a), dz = Math.cos(a), b = 0.05 * s, P = [[dx * b * 0.8, y - 0.01, dz * b * 0.8], [dx * (b + out * 0.12), top * 0.45, dz * (b + out * 0.12)], [dx * (b + out * 0.45), top * 0.86, dz * (b + out * 0.45)], [dx * (b + out * 0.82), top * 0.97, dz * (b + out * 0.82)], [dx * (b + out * 1.22), top * lerp(0.93, 0.8, k1), dz * (b + out * 1.22)]], cu = curveOf(P);
      limb(P, 0.0085 * s, 0.002, i % 3 ? '#9DB66A' : '#B8BE70', { n: 6, len: 14 }); const m = 21; for (let j = 0; j < m; j++) { const u = 0.42 + 0.575 * j / (m - 1), v = cu.getPoint(u), q = Math.sin(PI * (0.16 + 0.76 * j / (m - 1))), side = lerp(1.25, 0.45, j / (m - 1)); for (const e of [-1, 1]) leaf([v.x, v.y, v.z], a + e * side + jit(0.06), { l: (0.12 + 0.2 * q) * s, w: 0.024 * s, lean: 0.95 + 0.5 * j / m + jit(0.1), bend: 0.75, fold: 0, roll: e * 0.5, n: 3, half: 0, prof: LEAF.strip, cell: 1, c0: '#5F9350', c1: '#A3C56E', b: 0.82 + R() * 0.3 }); }
    }
  },
  // 虎尾兰：直立的厚剑叶，横纹黄边，高矮错落，各拧一点
  snake(h, s, p) {
    const r = clamp(h * 0.16, 0.12, 0.19), [t, c] = potOf(p), ph = r * 1.65, y = pot(r, ph, t, c), n = 19, H = h - ph; for (let i = 0; i < n; i++) { const a = i * 2.4, q = r * 0.7 * Math.sqrt(i / n), l = H * (1.02 - 0.55 * (i / n) ** 0.8) * (0.86 + R() * 0.18); leaf([Math.sin(a) * q, y - 0.01, Math.cos(a) * q], a + jit(0.5), { l, w: 0.05 + l * 0.03, lean: 0.02 + 0.13 * i / n, bend: 0.05 + R() * 0.16, fold: 0.42, wave: 0.004, roll: jit(0.35), n: 8, half: 1, prof: LEAF.blade, cell: 2, c0: '#E9EEE2', c1: '#FFFFFF', b: 0.82 + R() * 0.28 }); }
  },
  // 龟背竹：长柄从盆心散开，心形大叶从边上裂进来
  monstera(h, s, p) {
    s = clamp(h / 1.15, 0.7, 1.35); const [t, c] = potOf(p), y = pot(0.2 * s, 0.32 * s, t, c), n = 12, rad = table([1, 0.9, 0.78, 0.7, 0.62, 0.52, 0.4]); limb([[0, y, 0], [0.03, y + 0.1 * s, 0.01], [0.02, y + 0.24 * s, -0.02]], 0.017 * s, 0.013 * s, '#64874E', { n: 8 });
    for (let i = 0; i < n; i++) {
      const k1 = i / (n - 1), a = i * 2.4 + jit(0.2), out = lerp(0.12, 0.36, k1) * s, up = lerp(h - 0.03, h * 0.5, k1), dx = Math.sin(a), dz = Math.cos(a), L = lerp(0.15, 0.2, R()) * s * (k1 < 0.12 ? 0.8 : 1), b = 0.84 + R() * 0.3, split = k1 > 0.1 || h > 1; limb([[0.02, y + 0.12 * s, 0], [dx * out * 0.45, y + (up - y) * 0.68, dz * out * 0.45], [dx * out * 0.9, up, dz * out * 0.9], [dx * (out + 0.03), up + 0.004, dz * (out + 0.03)]], 0.0074 * s, 0.0032 * s, '#5C8A4B', { n: 6, len: 12 });
      const g = lerp(1.25, 1.75, k1) + jit(0.15), roll = jit(0.3), cr = Math.cos(roll), sr = Math.sin(roll), sg = Math.sin(g), cg = Math.cos(g), O = [dx * (out + 0.03), up + 0.004, dz * (out + 0.03)], place = (x, f) => { const z = Math.abs(x) * 0.16 - (x * x * 1.5 + f * Math.abs(f) * 0.75) / L * 0.55, x1 = x * cr - z * sr, z1 = x * sr + z * cr, F = f * sg - z1 * cg, U = f * cg + z1 * sg; return [O[0] + dx * F + dz * x1, O[1] + U, O[2] + dz * F - dx * x1]; };
      const m = 6, c0 = k1 < 0.12 ? '#6FA653' : '#2F6B40', c1 = k1 < 0.12 ? '#A4CC78' : '#4C8C52'; for (const e of [-1, 1]) for (let j = 0; j < m; j++) sheet(3, 2, (v, w) => { const shrink = split ? [0, 0, 0.17, 0.6][Math.round(v * 3)] : 0, u0 = j / m, mid = (j + 0.5) / m, u = (() => { const q = (j + w) / m; return j === 0 && w === 0 ? u0 : mid + (q - mid) * (1 - shrink); })(), th = u * 2.88, r = rad(u) * L * 1.25 * (v > 0.99 && w === 0.5 && split ? 1.06 : 1), my = 0.86 * L * Math.max(0, 1 - u / 0.74), ex = Math.sin(th) * r, ey = Math.cos(th) * r, q = [0, 0.4, 0.74, 1][Math.round(v * 3)]; return place(e * ex * q, lerp(my, ey, q)); }, 3, c0, c1, b);
    }
  },
  // 橄榄树：细干，枝条层层分开，灰绿小叶成对，冠是松的
  olive(h, s, p) {
    const [t, c] = potOf(p), y = pot(0.2 * s, 0.4 * s, t, c), B = '#8F8172', fork = h * 0.52; limb([[0, y - 0.02, 0], [0.03 * s, h * 0.34, 0.01], [-0.015, fork, -0.01]], 0.019 * s, 0.012 * s, B, { n: 8, len: 9 });
    const twig = (o, a, up, l, dense) => { const dx = Math.sin(a), dz = Math.cos(a), P = [o, [o[0] + dx * l * 0.45 * up[0], o[1] + l * 0.5 * up[1], o[2] + dz * l * 0.45 * up[0]], [o[0] + dx * l * up[0] * 1.05, o[1] + l * up[1] * 0.92, o[2] + dz * l * up[0] * 1.05]], cu = curveOf(P); limb(P, 0.0036 * s, 0.0014, '#9A9080', { n: 4, len: 4 }); for (let j = 0; j < dense; j++) { const v = cu.getPoint(0.16 + 0.84 * j / (dense - 1)); for (const e of [-1, 1]) leaf([v.x, v.y, v.z], a + e * (1.15 + jit(0.3)) + (j % 2 ? 0.5 : 0), { l: (0.066 + R() * 0.022) * s, w: 0.02 * s, lean: 0.7 + R() * 0.6, bend: 0.3, fold: 0.15, roll: jit(0.6), n: 2, half: 0, prof: q => [0.35, 1, 0.12][Math.round(q * 2)], cell: 1, c0: '#7E9676', c1: R() < 0.25 ? '#C6D0B8' : '#9DB08C', b: 0.86 + R() * 0.28 }); } return cu; };
    const N = 7; for (let i = 0; i < N; i++) { const a = i * 2.4 + jit(0.2), lead = i === 0, out = (lead ? 0.03 : 0.17 + R() * 0.07) * s, top = lead ? h - 0.12 * s : lerp(h * 0.9, h * 0.7, i / N), o = [-0.012, fork - 0.05 * i * s, -0.01], P = [o, [Math.sin(a) * out * 0.5, lerp(o[1], top, 0.5), Math.cos(a) * out * 0.5], [Math.sin(a) * out, top, Math.cos(a) * out]]; limb(P, 0.0085 * s, 0.0036 * s, B, { n: 6, len: 6 }); const cu = curveOf(P); for (let j = 0; j < 6; j++) { const v = cu.getPoint(0.36 + j * 0.128); twig([v.x, v.y, v.z], a + (j % 2 ? 1.2 : -1.2) + jit(0.5), [0.75 + jit(0.2), 0.5 + jit(0.35)], (0.21 - 0.012 * j) * s, 8); } }
  },
};

// ================================================================ 会议室的屏：待机，只写时间、日期和这间叫什么
function tvScreen(p) {
  const name = p.name ?? W.layout.rooms.find(r => p.x > r.x0 - 0.3 && p.x < r.x1 + 0.3 && p.z > r.z0 - 0.3 && p.z < r.z1 + 0.3)?.name ?? zh`会议室`; needFont(`96px ${FONT.head}`, name + '0123456789:月日星期一二三四五六' + (EN ? 'SunMonTueWedThuFriSatJanFebMarAprMayJunJulAugSepOctNovDecSoMoDiMiDoFrSaMärMaiOktDezäöüÄÖÜß., ' : ''));
  const t = canvasTex(1280, 720, (g, w, h) => {
    g.globalAlpha = 1; const d = clockNow(), s = g.createLinearGradient(0, 0, w, h); s.addColorStop(0, '#33407A'); s.addColorStop(1, '#55699F'); g.fillStyle = s; g.fillRect(0, 0, w, h); disc(g, 1080, 640, 330, 'rgba(255,208,166,.16)'); disc(g, 1200, 470, 200, 'rgba(255,248,236,.10)'); disc(g, 940, 720, 160, 'rgba(143,180,222,.22)');
    g.fillStyle = PAL.milk; g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.font = `56px ${FONT.head}`; g.fillText(name, 84, 128); g.font = `270px ${FONT.head}`; g.fillText(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, 72, 440); g.globalAlpha = 0.78; g.font = `52px ${FONT.head}`; g.fillText(zh`${d.getMonth() + 1} 月 ${d.getDate()} 日　星期${'日一二三四五六'[d.getDay()]}`, 84, 540);
  }), m = new THREE.MeshBasicMaterial({ map: t.tex, vertexColors: true }); m.name = 'glow'; screens.push({ t, m }); return m;
}
const wallShade = (w, h) => new THREE.PlaneGeometry(w + 0.12, h + 0.12).translate(0.006, -0.018, 0);
const rugTex = () => canvasTex(1024, 768, (g, w, h) => {                   // 手织毯：大块素色，边上一圈细线，纱线有深浅
  const r = rng(3); g.fillStyle = '#EFE6D6'; g.fillRect(0, 0, w, h); g.fillStyle = '#D2D0CA'; g.fillRect(0, h * 0.58, w * 0.62, h); g.fillStyle = '#E3CFBB'; g.beginPath(); g.arc(w * 0.72, h * 0.44, 170, 0, TAU); g.fill(); g.fillStyle = '#B7B9BA'; g.fillRect(w * 0.12, h * 0.16, w * 0.2, h * 0.3); g.strokeStyle = '#94979D'; g.lineWidth = 4; g.strokeRect(30, 30, w - 60, h - 60);
  for (let i = 0; i < 24000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(90,80,70,.07)' : 'rgba(255,255,255,.12)'; g.fillRect(r() * w, r() * h, 3 + r() * 9, 1.6); } for (let y = 0; y < h; y += 6) { g.fillStyle = 'rgba(80,70,60,.05)'; g.fillRect(0, y, w, 2); }
});

// 牌子没写名字，就看它挨着哪一片
const ZONE = { meet: zh.of('sign')`会议区`, round: zh.of('sign')`洽谈角`, pantry: zh.of('sign')`茶水间`, bar: zh.of('sign')`茶水间`, printer: zh.of('sign')`打印区`, lockers: zh.of('sign')`储物区`, sofa: zh.of('sign')`休息区`, armchair: zh.of('sign')`休息区`, bench: zh.of('sign')`等候区`, reception: zh.of('sign')`前台`, shelf: zh.of('sign')`资料角`, booth: zh.of('sign')`电话间`, coat: zh.of('sign')`衣帽间` };
const over = (p, o) => o && Math.hypot(o.x - p.x, o.z - p.z) < 0.7;      // 牌子正挂在这扇门上头
const signName = (p, L) => { if (p.name) return p.name; if (over(p, L.items.door)) return zh.of('sign')`出入口`; if (over(p, L.items.lift)) return zh.of('sign')`电梯`; let best = zh.of('sign')`休息区`, bd = 3.2; for (const q of L.props) { if (!ZONE[q.k]) continue; const l = Math.hypot(q.x - p.x, q.z - p.z); if (l < bd) { bd = l; best = q.name ?? ZONE[q.k]; } } return best; };

// 会议室里还空着的墙：每一面扣掉门、玻璃和已经靠墙放着的东西，剩下一段段。hang 只管挂着的，矮柜上头也算空
function spare(L, r, hang) {
  const out = []; for (const [n, at, nx, nz] of [['n', r.z0, 0, 1], ['s', r.z1, 0, -1], ['w', r.x0, 1, 0], ['e', r.x1, -1, 0]]) {
    const hor = !nx, a = hor ? r.x0 : r.z0, b = hor ? r.x1 : r.z1, sg = nx + nz, cut = [[a, a + 0.12], [b - 0.12, b]]; if (r[n] === 'glass') continue;
    for (const w of L.glass) { const [p, q, e] = hor ? [w.a[0], w.b[0], w.a[1]] : [w.a[1], w.b[1], w.a[0]]; if (!r[n] && Math.abs(hor ? w.uz : w.ux) < 0.1 && Math.abs(e - at) < 0.2) cut.push([Math.min(p, q), Math.max(p, q)]); }
    if (r.door?.side === n) cut.push([r.door.at - r.door.w, r.door.at + r.door.w]);
    for (const p of L.props) { const e = ((hor ? p.z : p.x) - at) * sg, q = hor ? p.x : p.z, l = p.w / 2 + 0.22, wall = PROPS[p.k].wall; if (e > -0.06 && e < 0.45 && q > a && q < b && (wall || !hang || p.h > 1)) cut.push([q - l, q + l]); }
    cut.sort((s, t) => s[0] - t[0]); let x = a; for (const [s, t] of [...cut, [b, b]]) { if (s - x > 0.8) { const m = (x + s) / 2, off = r[n] ? 0.054 : 0.001; out.push({ n, l: s - x, x: hor ? m : at + sg * off, z: hor ? at + sg * off : m, ry: Math.atan2(nx, nz) }); } x = Math.max(x, t); }
  } return out.sort((s, t) => t.l - s.l);
}
function dress(L) {
  for (const r of L.rooms) {
    if (!L.props.some(p => p.k === 'meet' && p.x > r.x0 && p.x < r.x1 && p.z > r.z0 && p.z < r.z1)) continue; R = rng(Math.abs(Math.round(r.x0 * 77 + r.z0 * 41))); const y = L.floorY((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
    const b = spare(L, r)[0]; if (b?.l > 1.3) k.at(b.x, y + 1.46, b.z, b.ry, () => glassBoard(Math.min(1.8, b.l - 0.3)));
    if (L.props.some(p => p.k === 'poster' && p.x > r.x0 - 0.1 && p.x < r.x1 + 0.1 && p.z > r.z0 - 0.1 && p.z < r.z1 + 0.1)) continue;
    const q = spare(L, r, true).find(s => s.n !== b?.n); if (q) k.at(q.x, y + 1.72, q.z, q.ry, () => build.poster(q.l > 1.6 ? { w: 1.0, h: 0.72 } : { w: 0.5, h: 0.7 }));
  }
}
// 磁性玻璃白板：四颗钢钉撑离墙面，底下一条笔槽
function glassBoard(w) {
  const h = w * 0.586, z = 0.03; k.plate(w, h, 0.008, 0.012, '#EAF1EE', 0, 0, z, { m: 'gloss', bev: 0.002 }); pic('flow', w - 0.016, h - 0.016, 0, 0, z + 0.0045); k.put(wallShade(w + 0.06, h + 0.06), '#fff', 0, 0, 0.001, { m: soft.wall, cast: false }); for (const x of [-1, 1]) for (const y of [-1, 1]) k.cyl(0.011, 0.011, 0.03, C.alu, x * (w / 2 - 0.05), y * (h / 2 - 0.05), 0.022, { rx: PI / 2, m: 'metal', n: 16 });
  k.at(w * 0.16, -h / 2 - 0.035, 0, 0, () => { k.box(0.5, 0.012, 0.062, C.alu, 0, 0, 0.035, { m: 'steel', r: 0.003 }); k.box(0.5, 0.022, 0.004, C.alu, 0, 0.006, 0.066, { m: 'steel', r: 0.0015 }); [[C.navy, -0.16], ['#C94B4B', 0.0], ['#3E7F68', 0.13]].forEach(([c, x], i) => { k.cyl(0.0085, 0.0085, 0.1, C.white, x, 0.015, 0.03 + i * 0.006, { m: 'satin', n: 10, rz: PI / 2, ry: 0.04 * (i - 1) }); k.cyl(0.009, 0.009, 0.036, c, x - 0.058, 0.015, 0.03 + i * 0.006, { m: 'satin', n: 10, rz: PI / 2, ry: 0.04 * (i - 1) }); }); box(0.1, 0.026, 0.044, C.slate, 0.2, 0.007, 0.034, { m: 'cloth', r: 0.006 }); box(0.1, 0.012, 0.046, C.white, 0.2, 0.032, 0.034, { m: 'satin', r: 0.004 }); });
  const f = z + 0.0052; [[0, 0.79, 0.86, 0.05], [1, 0.86, 0.85, -0.07], [2, 0.8, 0.71, -0.04], [3, 0.872, 0.7, 0.06], [0, 0.935, 0.79, 0.1]].forEach(([n, x, y, a]) => note(n, (x - 0.5) * w, (y - 0.5) * h, f, a, 0.076)); k.at(0.4 * w, -0.08 * h, f, -0.03, () => { k.plate(0.21, 0.297, 0.0012, 0.001, '#FFFEFA', 0, 0, 0.001, { m: 'paper', bev: 0 }); pic('doc1', 0.206, 0.292, 0, 0, 0.0022); for (const [x, c] of [[-0.07, '#E0654F'], [0.075, C.navy]]) k.cyl(0.013, 0.014, 0.008, c, x, 0.13, 0.006, { rx: PI / 2, m: 'satin', n: 16 }); }, { rz: -0.035 }); for (const [x, y, c] of [[-0.02, 0.42, C.sage], [0.012, 0.4, '#F2C14E']]) k.cyl(0.013, 0.014, 0.008, c, x * w, y * h, f + 0.004, { rx: PI / 2, m: 'satin', n: 16 });
}
// 总管位边上的照片墙：大小、框色、高低都不齐，有一张没扶正
function photoWall() {
  [[0, 0.46, 0.35, -0.17, 0.14, 1, 0], [1, 0.27, 0.355, 0.265, 0.172, 0, 0], [3, 0.35, 0.27, 0.288, -0.2, 2, 0.012], [4, 0.24, 0.31, -0.068, -0.245, 1, 0], [2, 0.28, 0.215, -0.385, -0.178, 0, -0.014], [5, 0.2, 0.2, -0.565, 0.075, 2, 0]].forEach(([n, w, h, x, y, f, a]) => k.at(x * 1.16, y * 1.16, 0, 0, () => {
    const b = 0.013, c = [C.white, C.walnut, C.oak2][f], o = { m: ['satin', 'walnut', 'oak'][f], r: 0.003 }, m = f === 2 ? 0 : 0.026, iw = w - b * 2 - m * 2, ih = h - b * 2 - m * 2, r = ART['ph' + n].rect, at = [4 / 3, 0.75][n === 1 || n === 4 ? 1 : 0], q = iw / ih / at, part = q < 1 ? [(1 - q) / 2, 0, (1 + q) / 2, 1] : [0, (1 - 1 / q) / 2, 1, (1 + 1 / q) / 2];
    k.box(w - b, h - b, 0.012, '#FFFDF8', 0, 0, 0.008, { r: 0 }); for (const s of [-1, 1]) { k.box(b, h, 0.024, c, s * (w - b) / 2, 0, 0.013, o); k.box(w - b * 2, b, 0.024, c, 0, s * (h - b) / 2, 0.013, o); } pic('ph' + n, iw, ih, 0, 0, 0.0147, { part }); k.put(wallShade(w, h), '#fff', 0, 0, 0.001, { m: soft.wall, cast: false });
  }, { rz: a, s: [1.16, 1.16, 1] }));
}

// 把一份布局的家具全摆进场景。返回每帧要跑的函数
export function furnish(L, parent) {
  LAY = L; const root = group(parent, 0, 0, 0, 0, 'zones'), names = []; ART = {}; post = { l: 0, p: 0 }; clocks = []; screens = []; bag = { p: [], u: [], c: [], i: [] }; k = new Kit(root, { name: 'zones' });
  const fall = canvasTex(64, 64, g => { const q = g.createImageData(64, 64), f = v => { const t = 1 - Math.abs(v - 31.5) / 32; return t * t * (3 - 2 * t); }; for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4; q.data[i] = 42; q.data[i + 1] = 28; q.data[i + 2] = 51; q.data[i + 3] = 255 * f(x) * f(y); } g.putImageData(q, 0, 0); }, { mip: false }).tex;
  soft = { p: [], u: [], c: [], i: [], root, wall: new THREE.MeshBasicMaterial({ map: fall, transparent: true, opacity: 0.4, depthWrite: false }), pool: new THREE.MeshBasicMaterial({ map: canvasTex(64, 64, g => { const q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, '#fff'); q.addColorStop(0.45, '#777'); q.addColorStop(1, '#000'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); }, { mip: false }).tex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }) };      // wall 墙上的影子，pool 小灯照出来的一团暖光
  for (const p of L.props) if (p.k === 'sign' && !p.raised || p.k === 'booth') { let t = p.k === 'sign' ? signName(p, L) : p.name ?? zh.of('sign')`电话间`; if (EN && p.k === 'booth') t = t.replace(' ', '\n'); let i = names.indexOf(t); if (i < 0) i = names.push(t) - 1; p.sign = 'sign' + i; }
  needFont(`96px ${FONT.head}`, names.join('') + zh`非官方同人`); needFont(`700 38px ${FONT.body}`, credits.join('') + '瓶罐纸类其他灭火器0123456789' + (EN ? zh.of('bin')`瓶罐` + zh.of('bin')`纸类` + zh.of('bin')`其他` + zh`灭火器` : '')); needFont(`500 26px ${FONT.body}`, credits.join('') + 'CC BY-NC-SA 4.0');      // 不等：字体到了画布会自己重画
  atlas(POSTERS, 2052); atlas(TEXTS(names), 2048); ART.rug = airy(new THREE.MeshStandardMaterial({ map: L.props.some(p => p.k === 'rug') ? rugTex().tex : null, roughness: 1, vertexColors: true })); ART.rug.name = 'rug';
  const count = {}; L.props.forEach((p, i) => {                            // p.i 是同类里的第几个：颜色、花盆、画都按它轮换
    if (!build[p.k]) return; p.i = count[p.k] = (count[p.k] ?? -1) + 1; R = rng(Math.abs(Math.round(p.x * 97) * 31 + Math.round(p.z * 89) * 7 + p.k.length * 17)); const q = PROPS[p.k]; k.at(p.x, q.wall ? L.floorY(p.x, p.z) + (p.y ?? 1.5) : L.floorY(p.x, p.z), p.z, p.ry, () => build[p.k](p));
  });
  dress(L); const o = L.items.credit; if (o) k.at(o.x, o.y ?? 1.5, o.z, o.ry, () => {  // 署名牌：四颗小钢钉撑起来的暖白小板，衬一块薄木
    k.plate(0.33, 0.42, 0.01, 0.012, C.oak2, 0, 0, 0.006, { m: 'oak' }); k.plate(0.3, 0.386, 0.006, 0.008, '#FFFBF4', 0, 0, 0.018, { m: 'satin', bev: 0.0015 }); pic('credit', 0.286, 0.3677, 0, 0, 0.0214); for (const x of [-1, 1]) for (const y of [-1, 1]) k.cyl(0.0042, 0.0042, 0.016, C.alu, x * 0.139, y * 0.182, 0.0165, { rx: PI / 2, m: 'metal', n: 12 }); k.put(wallShade(0.33, 0.42), '#fff', 0, 0, 0.0008, { m: soft.wall, cast: false });
  });
  k.done();
  const mesh = (b, m, cast) => { if (!b.i.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(b.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(b.c, b.c.length / (b.p.length / 3))); g.setIndex(b.i); g.computeVertexNormals(); const e = new THREE.Mesh(g, m); e.castShadow = cast; e.receiveShadow = cast; e.name = 'zones'; root.add(e); return e; };
  mesh(bag, airy(new THREE.MeshStandardMaterial({ map: leafTex().tex, vertexColors: true, roughness: 0.55, side: THREE.DoubleSide })), true); const s = mesh(soft, new THREE.MeshBasicMaterial({ map: fall, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), false); if (s) s.renderOrder = 1;

  let minute = -1, on = 1; const hands = clocks, tvs = screens, pool = soft.pool;
  return dt => {
    on = damp(on, W.power ?? 1, 2.2, dt || 1); pool.opacity = numByTime(0.05, 0.2, 0.32) * on; for (const q of tvs) q.m.color.setScalar(numByTime(1, 0.86, 0.74) * on);
    const d = clockNow(), m = d.getHours() * 60 + d.getMinutes(); if (m === minute) return; minute = m; for (const [a, b] of hands) { a.rotation.z = -(m % 720) / 720 * TAU; b.rotation.z = -(m % 60) / 60 * TAU; } for (const q of tvs) q.t.paint();
  };
}
export async function init() { const update = furnish(W.layout, W.scene); update(0); return { update }; }
