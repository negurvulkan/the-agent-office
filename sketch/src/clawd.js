// 十五只小助手 clawd：排队进门、走到工位、拉椅子跳上去、干活、把结果递给总管、下班。
// 桌椅和屏幕归 desks.js，小门归 room.js，这里只有小螃蟹。会动的小方块全走一个实例网格，满员也不过七次绘制。
import { THREE, W, bus, clamp, lerp, damp, smooth, ease, angDelta, numByTime, rng, lasted } from 'cw/core.js';
import { zh } from 'cw/lang.js';
import { path, clear } from 'cw/nav.js';
import { CREW, RIG, U, SEAT } from 'cw/crew.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

// 底色比官方的 #D97757 提亮一点：过一遍灯光和色调映射后，正面看到的才是它
const ORANGE = '#DC8A67', EYE = '#1D1638', MILK = '#FFF6E8', STEEL = '#C9CED6', INK = '#3A4152', LEAF = '#5FAE72';
const TAU = Math.PI * 2, BH = 0.72 * U, BD = 0.35 * U, LH = 0.25 * U, HW = 0.11 * U, HH = 0.25 * U;   // 身高、身厚、腿长、手的宽和高
const FRONT = 0.2;                                                        // 坐垫前沿离坐垫中心多远，腿从这儿垂下去
const saw = v => v - Math.floor(v), bump = k => (k > 0 && k < 1 ? 4 * k * (1 - k) : 0);          // 一次起跳的抛物线
const hashOf = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
const MODE = { read: 'read', search: 'search', write: 'write', run: 'run', think: 'think', wait: 'wait', permit: 'wait' };
const ACTIVE_STATES = new Set(['walk', 'queue', 'hand', 'grab', 'hop']);
const DODGE_F = [1, 0.7, 0.45];
const V_KEYS = ['lean', 'roll', 'twist', 'ex', 'ey', 'es', 'fwd'];
const LEG_X = [-0.385, -0.195, 0.195, 0.385];
const LR_SIGN = [-1, 1];
const _local = new THREE.Matrix4();

// ---------- 随身小物：坐满以后从背后也认得出谁是谁，每件都和他桌上的东西对得上 ----------
// 写在身体坐标里（原点在肚皮底下、脸朝 +z）。top 是比头顶高出多少：举着纸的手要让开它。眼睛占 |x| 0.11–0.24、高 0.17–0.38，一律绕开
function wearables() {
  const T = BH, Bz = BD / 2, X = U / 2, part = (g, c) => [g, c], put = (g, x, y, z, rx = 0, ry = 0, rz = 0) => g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
  const box = (w, h, d, c, x, y, z, rz = 0) => part(put(new RoundedBoxGeometry(w, h, d, 1, Math.min(w, h, d) * 0.35), x, y, z, 0, 0, rz), c), mirror = a => [...a, ...a.slice(0, -1).reverse().map(([x, y, z, i, j, k, w]) => [-x, y, z, -i, j, k, w])];
  // 贴着身体绕一圈的带子。点是 [位置, 朝外的方向, 宽]，厚 t；c 可以按第几段给颜色
  const strip = (pts, t, c, seg = 3) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal'), m = pts.length - 1, rings = [], out = [], v = () => new THREE.Vector3();
    for (let i = 0; i <= m * seg; i++) {
      const u = i / (m * seg), k = Math.min(m - 1, Math.floor(i / seg)), f = i / seg - k, a = pts[k], b = pts[k + 1], o = curve.getPoint(u), d = curve.getTangent(u), q = v().set(lerp(a[3], b[3], f), lerp(a[4], b[4], f), lerp(a[5], b[5], f)); q.addScaledVector(d, -q.dot(d)).normalize(); const s = v().crossVectors(d, q), w = lerp(a[6], b[6], f) / 2;
      rings.push([[-1, 0], [-1, 0.55], [-0.82, 1], [0.82, 1], [1, 0.55], [1, 0]].map(([x, y]) => o.clone().addScaledVector(s, x * w).addScaledVector(q, y * t)));
    }
    const geo = tris => { const b = new THREE.BufferGeometry().setFromPoints(tris), g = toCreasedNormals(b, 0.9); if (g !== b) b.dispose(); return g; }, cap = (r, back) => { const l = []; for (let j = 1; j < 5; j++) l.push(...(back ? [r[0], r[j + 1], r[j]] : [r[0], r[j], r[j + 1]])); return l; };
    for (let k = 0; k < m; k++) { const l = []; for (let i = k * seg; i < (k + 1) * seg; i++) for (let j = 0; j < 6; j++) { const a = rings[i][j], b = rings[i][(j + 1) % 6], e = rings[i + 1][(j + 1) % 6], d = rings[i + 1][j]; l.push(a, b, e, a, e, d); } if (!k) l.push(...cap(rings[0], true)); if (k === m - 1) l.push(...cap(rings.at(-1))); out.push(part(geo(l), typeof c === 'function' ? c(Math.min(k, m - 1 - k)) : c)); }
    return out;
  };
  // 从身前翻过头顶到背后：xa 是前面的横坐标，xb 是背后的，贴着圆角走
  const over = (xa, xb, w) => [[xa, T - 0.026, Bz, 0, 0, 1, w], [xa, T - 0.006, Bz - 0.006, 0, 0.7, 0.7, w], [xa, T, Bz - 0.026, 0, 1, 0, w], [xb, T, -Bz + 0.026, 0, 1, 0, w], [xb, T - 0.006, -Bz + 0.006, 0, 0.7, -0.7, w], [xb, T - 0.026, -Bz, 0, 0, -1, w]];
  const cut = (pts, d, bev) => { const s = new THREE.Shape(pts.map(p => new THREE.Vector2(...p))), b = new THREE.ExtrudeGeometry(s, { depth: d - bev * 2, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: 2 }), g = toCreasedNormals(b, 0.9); if (g !== b) b.dispose(); return g.translate(0, 0, bev - d / 2); };
  const leaf = (len, w, colLeaf, x, y, z, ry, rz) => { const g = new THREE.SphereGeometry(1, 12, 6), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = (p.getX(i) + 1) / 2, s = p.getZ(i) * w * (1.15 - 0.6 * a); p.setXYZ(i, a * len, p.getY(i) * 0.006 - a * a * len * 0.28 + Math.abs(s) * 0.45, s); } const creased = toCreasedNormals(g, 1.1); if (creased !== g) g.dispose(); return part(put(creased, x, y, z, 0, ry, rz), colLeaf); };
  const turn = (pts, n = 18) => { const b = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(...p)), n), g = toCreasedNormals(b, 0.95); if (g !== b) b.dispose(); return g; };
  const NAVY = '#3D4A78', cream = '#F3E7D2', roast = '#5E3D30', set = {};

  set.plant = { top: 0.05, parts: [part(put(new THREE.CylinderGeometry(0.006, 0.008, 0.045, 7), 0, T + 0.018, -0.03), '#4E9A62'), leaf(0.14, 0.041, LEAF, 0, T + 0.036, -0.03, 0.5, 0.62), leaf(0.1, 0.033, '#8CCB7E', 0, T + 0.036, -0.03, 2.75, 0.5)] };
  set.music = { top: 0.03, parts: [
    ...strip(mirror([[-X - 0.018, 0.345, -0.045, -1, 0, 0, 0.032], [-X - 0.02, 0.4, -0.045, -1, 0.1, 0, 0.036], [-X + 0.004, T + 0.012, -0.045, -0.7, 0.7, 0, 0.04], [-X + 0.06, T + 0.025, -0.045, -0.2, 1, 0, 0.044], [0, T + 0.032, -0.045, 0, 1, 0, 0.05]]), 0.015, '#4B4F6E'),
    ...[-1, 1].flatMap(s => [part(put(turn([[0, 0], [0.047, 0], [0.049, 0.014], [0, 0.014]]), s * (X + 0.001), 0.342, -0.047, 0, 0, -s * Math.PI / 2), '#4B4F6E'), part(put(turn([[0, 0], [0.053, 0], [0.054, 0.022], [0.045, 0.032], [0, 0.034]]), s * (X + 0.015), 0.342, -0.047, 0, 0, -s * Math.PI / 2), '#A78BFA'), part(put(turn([[0, 0], [0.024, 0], [0.022, 0.004], [0, 0.004]], 14), s * (X + 0.048), 0.342, -0.047, 0, 0, -s * Math.PI / 2), '#E6DEFF')])] };
  set.gym = { top: 0.02, parts: strip(mirror([...[0.232, 0.25, 0.27, 0.282, 0.302].map(y => [0.277, y, Bz, 0, 0, 1, 0.044]), ...over(0.275, 0.262, 0.052), [0.2, 0.342, -Bz, 0, 0, -1, 0.074], [0.1, 0.306, -Bz, 0, 0, -1, 0.086], [0, 0.294, -Bz, 0, 0, -1, 0.09]]), 0.015, k => (k === 1 || k === 3 ? '#3FBF95' : '#F6F4EE'), 2) };
  { // 眼罩推到脑门上：两瓣鼓鼓的，绣着两只闭着的眼
    const pts = []; for (let i = 0; i < 28; i++) { const a = i / 28 * TAU, x = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.75 * 0.158, y = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.75 * 0.05; pts.push([x, y + (y < 0 ? 0.026 : -0.006) * Math.exp(-((x / 0.035) ** 2))]); }
    const at = (g, z = 0) => put(g.translate(0, 0, z), 0, T + 0.004, Bz - 0.012, -0.72), lid = s => at(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([-1, -0.5, 0, 0.5, 1].map(k => new THREE.Vector3(s * 0.076 + k * 0.03, -0.004 - 0.014 * (1 - k * k), 0.018))), 8, 0.0032, 5));
    set.nap = { top: 0.045, parts: [part(at(cut(pts, 0.034, 0.013)), '#6E68B4'), part(lid(-1), '#EFEAFB'), part(lid(1), '#EFEAFB'), ...strip(mirror([[0.14, T - 0.012, Bz - 0.002, 0, 0.6, 0.8, 0.03], [0.24, 0.408, Bz + 0.001, 0.05, 0, 1, 0.03], [X - 0.01, 0.402, Bz - 0.008, 0.7, 0, 0.7, 0.03], [X, 0.396, 0.06, 1, 0, 0, 0.032], [X, 0.38, -0.06, 1, 0, 0, 0.034], [X - 0.01, 0.374, -Bz + 0.008, 0.7, 0, -0.7, 0.036], [0.24, 0.37, -Bz, 0, 0, -1, 0.036], [0, 0.362, -Bz, 0, 0, -1, 0.038]]), 0.009, '#B9A7E8')] };
  }
  set.newbie = { top: 0.01, parts: [
    ...strip(mirror([[0.004, 0.16, Bz + 0.003, 0, 0, 1, 0.022], [0.028, 0.25, Bz, 0, 0, 1, 0.022], [0.052, 0.345, Bz, 0, 0, 1, 0.022], ...over(0.07, 0.1, 0.024), [0.08, 0.35, -Bz, 0, 0, -1, 0.024], [0.04, 0.322, -Bz, 0, 0, -1, 0.024], [0, 0.314, -Bz, 0, 0, -1, 0.024]]), 0.006, NAVY),
    box(0.026, 0.02, 0.012, STEEL, 0, 0.162, Bz + 0.01), box(0.104, 0.134, 0.01, MILK, 0, 0.088, Bz + 0.01), box(0.098, 0.03, 0.004, NAVY, 0, 0.134, Bz + 0.015), box(0.036, 0.042, 0.004, '#F3B78F', -0.026, 0.09, Bz + 0.015), ...[[0.024, 0.1, 0.04], [0.02, 0.082, 0.032], [0, 0.052, 0.082], [-0.012, 0.038, 0.058]].map(([x, y, w]) => box(w, 0.008, 0.003, '#A5AEC4', x, y, Bz + 0.015))] };
  // 咖啡师的围裙：前面到肚子，背带在背后交叉，腰上打个蝴蝶结
  set.coffee = { top: 0.01, parts: [box(0.574, 0.142, 0.012, roast, 0, 0.09, Bz), box(0.574, 0.008, 0.004, cream, 0, 0.146, Bz + 0.006), box(0.15, 0.068, 0.006, '#7A5341', -0.1, 0.066, Bz + 0.008),
    ...[-1, 1].flatMap((s, i) => strip([[s * 0.274, 0.14, Bz, 0, 0, 1, 0.034], ...over(s * 0.274, s * 0.255, 0.038), [s * 0.21, 0.372, -Bz - 0.001 - i * 0.004, 0, 0, -1, 0.04], [-s * 0.18, 0.1, -Bz - 0.001 - i * 0.004, 0, 0, -1, 0.034]], 0.006, roast)),
    ...strip(mirror([[X - 0.02, 0.09, Bz - 0.004, 0.5, 0, 0.8, 0.028], [X, 0.09, Bz - 0.028, 1, 0, 0, 0.028], [X, 0.09, -Bz + 0.026, 1, 0, 0, 0.028], [X - 0.026, 0.09, -Bz, 0, 0, -1, 0.028], [0, 0.09, -Bz, 0, 0, -1, 0.028]]), 0.008, roast, 2),
    box(0.034, 0.036, 0.026, roast, 0, 0.092, -Bz - 0.018), ...[-1, 1].flatMap(s => [box(0.075, 0.044, 0.016, roast, s * 0.05, 0.104, -Bz - 0.018, s * 0.32), box(0.022, 0.08, 0.008, roast, s * 0.026, 0.05, -Bz - 0.014, s * 0.3)])] };
  set.pen = { top: 0.055, parts: [part(put(turn([[0, 0], [0.088, 0], [0.092, 0.012], [0.128, 0.026], [0.133, 0.038], [0.112, 0.054], [0.06, 0.063], [0, 0.065]], 28), -0.1, T - 0.012, -0.004, -0.06, 0, 0.13), '#F39AB4'), box(0.012, 0.026, 0.012, '#C96F8C', -0.108, T + 0.06, -0.004, 0.13)] };

  // 合成一份，外面再套一层翻过来的深色壳：跟身体一样的描边，不用多画一遍
  const col = new THREE.Color(), pos = new THREE.Vector3();
  for (const w of Object.values(set)) {
    const list = w.parts.map(([src, c]) => { const g = src.index ? src.toNonIndexed() : src; if (g !== src) src.dispose(); for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const a = new Float32Array(g.attributes.position.count * 3); col.set(c); for (let i = 0; i < a.length; i += 3) col.toArray(a, i); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; });
    const shell = list.map(g => {
      const s = g.clone(), p = s.attributes.position, m = s.attributes.normal, a = s.attributes.color, sum = new Map(), key = i => `${Math.round(p.getX(i) * 5e3)},${Math.round(p.getY(i) * 5e3)},${Math.round(p.getZ(i) * 5e3)}`; for (let i = 0; i < p.count; i++) { const k = key(i), v = sum.get(k); pos.fromBufferAttribute(m, i); if (v) v.add(pos); else sum.set(k, pos.clone()); }
      const ks = Array.from({ length: p.count }, (_, i) => key(i)); for (let i = 0; i < p.count; i++) { pos.copy(sum.get(ks[i])).normalize(); p.setXYZ(i, p.getX(i) + pos.x * 0.0042, p.getY(i) + pos.y * 0.0042, p.getZ(i) + pos.z * 0.0042); m.setXYZ(i, -pos.x, -pos.y, -pos.z); }
      for (const q of [p, m]) for (let i = 0; i < q.count; i += 3) for (let k = 0; k < 3; k++) { const x = q.array[i * 3 + 3 + k]; q.array[i * 3 + 3 + k] = q.array[i * 3 + 6 + k]; q.array[i * 3 + 6 + k] = x; }
      for (let i = 0; i < a.array.length; i++) a.array[i] *= 0.36; return s;
    });
    w.geo = mergeGeometries([...list, ...shell]);
    for (const g of list) g.dispose();
    for (const g of shell) g.dispose();
    delete w.parts;
  }
  return set;
}

export async function init() {
  const L = W.layout, DK = W.mods.desks; if (!DK?.seats) return {};
  const N = DK.seats.length, order = L.order, door = L.items.crewDoor, B = L.boss, HEAD = LH + BH;
  const root = new THREE.Group(); root.name = 'clawd'; W.scene.add(root);

  // ---------- 座位、门口、她跟前的站位：全从布局推 ----------
  const PULL = clamp(0.2 / (DK.travel ?? 0.42));                          // 椅子只拉开二十厘米：够它转身，又不堵后面的过道
  const place = (s, x, z) => ({ x: s.seat.x + x * Math.cos(s.seat.ry) + z * Math.sin(s.seat.ry), z: s.seat.z - x * Math.sin(s.seat.ry) + z * Math.cos(s.seat.ry) });
  const inSeat = (s, x, z) => { const dx = x - s.seat.x, dz = z - s.seat.z, c = Math.cos(s.seat.ry), n = Math.sin(s.seat.ry); return [dx * c - dz * n, dx * n + dz * c]; };
  const dn = { x: Math.sin(door.ry), z: Math.cos(door.ry) }, doorIn = { x: door.x - dn.x * 0.5, z: door.z - dn.z * 0.5 }, doorOut = { x: door.x + dn.x * 0.55, z: door.z + dn.z * 0.55 };
  const seats = DK.seats.map((s, i) => {
    const D = L.desk.d / 2 + 0.24, k = s.keys ?? { x: 0, z: -0.2 }, near = Math.hypot(k.x - s.x, k.z - s.z) < 0.8 && Math.hypot(s.x, s.z) > 0.8, [kx, kz] = near ? inSeat(s, k.x, k.z) : [k.x, k.z + D];
    const main = RIG[CREW[s.who].rig][0], idle = { pull: s.pull ?? 0, turn: s.turn ?? 0 };                       // 人走了，椅子回到原来随手一放的样子
    return { ...s, i, occ: null, idle, floor: L.floorY(s.seat.x, s.seat.z), keys: { x: kx, y: s.deskY - s.seatY + 0.03, z: kz }, lap: k.kind === 'laptop', look: Math.abs(main.x) > 0.1 ? Math.sign(main.x * s.side) : 0, lift: 0.1 };
  });

  // 走法一次算好。椅子对玩家是障碍、对它们不是，可从椅背里穿过去不像话：算的时候先当成实心的，算完还原
  const len = p => p.reduce((s, q, i) => (i ? s + Math.hypot(q.x - p[i - 1].x, q.z - p[i - 1].z) : 0), 0);
  const fine = p => p.every((q, i) => { if (!i) return true; const a = p[i - 1], n = Math.ceil(Math.hypot(q.x - a.x, q.z - a.z) / 0.1); for (let k = 1; k < n; k++) if (clear(lerp(a.x, q.x, k / n), lerp(a.z, q.z, k / n)) < 0.06) return false; return true; });
  const route = (a, b) => { let best = null; for (const r of [0.22, 0.17, 0.13]) { const p = [a, ...path(a, b, r)]; if (fine(p)) return p; best ??= p; } return best; };
  const soft = W.solids.filter(s => s.pass), dummy = { x: 999, z: 999, r: 0.01 };
  soft.forEach(s => { s.pass = false; }); W.solids.push(dummy);
  // 往哪儿递：环台外沿、小助手过来的那一侧，让开台上的屏幕
  const cx = L.desks.reduce((s, t) => s + t.x, 0) / N, cz = L.desks.reduce((s, t) => s + t.z, 0) / N, crewSide = Math.sign(angDelta(B.ry, Math.atan2(cx - B.x, cz - B.z))) || 1;
  const ledge = B.r + clamp(B.plat - B.r, 0.35, 0.41), free = []; for (let a = -84; a <= 84; a += 3) {
    const p = B.at(a, ledge); if (!L.inside(p.x, p.z, 0.2) || clear(p.x, p.z) < 0.12) continue;
    if (B.screens.some(q => Math.abs(q.a - a) < q.w / 2 / (B.r - 0.24) * 57.3 + 13)) continue;                    // 躲在屏幕后面她看不见
    free.push({ a, ...p, by: B.at(a, B.r + 1.05), y: L.floorY(p.x, p.z), ry: Math.atan2(B.x - p.x, B.z - p.z), far: Math.abs(a - crewSide * 26), occ: null });
  }
  free.sort((p, q) => p.far - q.far); const spots = []; for (const p of free) if (spots.length < 3 && spots.every(q => Math.hypot(p.x - q.x, p.z - q.z) > 0.8)) spots.push(p);
  if (!spots.length) { const p = B.at(crewSide * 26, ledge); spots.push({ a: crewSide * 26, ...p, by: B.at(crewSide * 26, B.r + 1.05), y: L.floorY(p.x, p.z), ry: Math.atan2(B.x - p.x, B.z - p.z), occ: null }); }
  const D0 = [doorIn, doorOut];
  for (const s of seats) {
    let best = null; for (const sx of [1, -1]) {                          // 从椅子哪一侧上：挑走得到、又近的那边
      const p = place(s, sx * 0.62, -0.16), ok = L.inside(p.x, p.z, 0.16) && clear(p.x, p.z) > 0.12, way = route(doorOut, p), cost = len(way) + (ok && fine(way) ? 0 : 50);
      if (!best || cost < best.cost) best = { sx, p, way, cost };
    }
    s.sx = best.sx; s.slot = { ...best.p, y: L.floorY(best.p.x, best.p.z) }; s.in = [doorIn, ...best.way]; s.far = len(s.in);
    s.toBoss = spots.map(q => [...route(s.slot, q.by), q]);              // 先走到台前再正着凑上去，不从别人身上蹭过去
  }
  const home = spots.map(p => [p, ...route(p.by, doorOut)]);
  // 坐满以后在小门边上贴着墙等，最多露三只
  const wait3 = []; for (const [k, e] of [[1.0, 1], [1.0, -1], [1.75, 1], [1.75, -1], [2.5, 1], [2.5, -1], [3.2, 1], [3.2, -1]]) {
    const p = { x: door.x + dn.x * 0.3 + dn.z * k * e, z: door.z + dn.z * 0.3 - dn.x * k * e }; if (wait3.length < 3 && L.inside(p.x, p.z, 0.2) && clear(p.x, p.z) > 0.16) wait3.push(p);
  }
  soft.forEach(s => { s.pass = true; }); W.solids.splice(W.solids.indexOf(dummy), 1); clear(0, 0);
  const RUSH = clamp(Math.max(...seats.map(s => s.far)) / 3.5, 3.1, 3.7);             // 上班高峰跑多快：最远的那位也要三秒多就到
  const reroute = (from, to) => route({ x: from.x, z: from.z }, to);

  // 名字高低错开：站在首页镜头那里排一遍，近的先占位置，挤着的往上挪
  {
    const c = L.cams.board, cam = new THREE.PerspectiveCamera(c.fov ?? 52, 16 / 9, 0.1, 60), v = new THREE.Vector3(), taken = []; cam.position.set(...c.pos); cam.lookAt(...c.look); cam.updateMatrixWorld();
    const box = (s, up) => { v.set(s.seat.x, s.seatY + BH + up, s.seat.z); const d = v.distanceTo(cam.position), h = clamp(0.0142 * d, 0.1, 0.17); v.project(cam); const px = 1 / (Math.tan(c.fov * Math.PI / 360) * d); return v.z < 1 ? [v.x * 16 / 9, v.y + h * px / 2, h * 2.3 * px, h * 0.62 * px] : null; };
    for (const s of [...seats].sort((a, b) => Math.hypot(a.x - c.pos[0], a.z - c.pos[2]) - Math.hypot(b.x - c.pos[0], b.z - c.pos[2]))) {
      let best = null; for (const up of [0.09, 0.2, 0.31, 0.42]) { const b = box(s, up); if (!b) break; let hit = up * 0.02; for (const t of taken) hit += Math.max(0, Math.min(b[0] + b[2], t[0] + t[2]) - Math.max(b[0] - b[2], t[0] - t[2])) * Math.max(0, Math.min(b[1] + b[3], t[1] + t[3]) - Math.max(b[1] - b[3], t[1] - t[3])) * 400; if (!best || hit < best.hit - 1e-6) best = { hit, up, b }; }
      if (best) { s.lift = best.up; taken.push(best.b); }
    }
  }

  // ---------- 画法：圆角小方块 + 深色描边 + 地上的软影子 ----------
  const CAP = 460, M = new THREE.Matrix4(), M2 = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), P = new THREE.Vector3(), S = new THREE.Vector3(), V = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1);
  const flat = { value: 0.14 }, skinOf = o => {
    const m = new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.88, ...o }); m.name = 'clawd';
    m.onBeforeCompile = sh => {                                           // 按自身颜色垫一点自发光：平涂感，夜里也认得出
      sh.uniforms.uFlat = flat; sh.fragmentShader = 'uniform float uFlat;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * uFlat;');
    };
    m.customProgramCacheKey = () => 'clawd'; W.airy?.(m); return m;
  }, skin = skinOf();
  const boxes = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 1, 0.055), skin, CAP); boxes.frustumCulled = false; boxes.castShadow = boxes.receiveShadow = true;
  const colors = new Map(), col = c => { let v = colors.get(c); if (!v) colors.set(c, v = new THREE.Color(c)); return v; };
  for (let i = 0; i < CAP; i++) boxes.setColorAt(i, col(ORANGE)); root.add(boxes);
  // 描边：同一批方块翻过来画背面，往外撑一圈，颜色取自身压暗。眼睛和薄片不描
  const rimMat = new THREE.MeshBasicMaterial({ color: '#fff', side: THREE.BackSide });
  rimMat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 rs = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      if (dot(instanceColor, vec3(1.0)) <= 0.08 || min(rs.x, min(rs.y, rs.z)) < 0.0125) transformed = vec3(0.0); else transformed += sign(position) * 0.0055 / rs;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= 0.42;');
  };
  const rimOf = (m, cap, g = m.geometry) => { const r = new THREE.InstancedMesh(g, rimMat, cap); r.instanceMatrix = m.instanceMatrix; r.instanceColor = m.instanceColor; r.frustumCulled = false; root.add(r); return r; }, rims = rimOf(boxes, CAP, new THREE.BoxGeometry(1, 1, 1));       // 小件的描边用直角方块就够，省一大半面
  // 身体单独一份几何：走近了看，四边的圆角要一样大。最多同时三十三只在场：十五只在走、十五只刚来、门口排着三只
  const BODIES = 34, body = new THREE.InstancedMesh(new RoundedBoxGeometry(U, BH, BD, 2, 0.024), skin, BODIES); body.name = 'clawd-body'; body.frustumCulled = false; body.castShadow = body.receiveShadow = true; for (let i = 0; i < BODIES; i++) body.setColorAt(i, col(ORANGE)); root.add(body); const bodyRims = rimOf(body, BODIES);
  // 随身小物攒进一个批次，主画面和影子各画一次。每样备三份：一个下班在路上，换班的已经坐下了
  const WEAR = wearables(), wears = Object.values(WEAR), wearMesh = new THREE.BatchedMesh(wears.length * 3, wears.reduce((s, w) => s + w.geo.attributes.position.count, 0), 0, skinOf({ vertexColors: true })); wearMesh.name = 'clawd-wear'; wearMesh.frustumCulled = wearMesh.perObjectFrustumCulled = wearMesh.sortObjects = false; wearMesh.castShadow = wearMesh.receiveShadow = true;
  for (const w of wears) { const g = wearMesh.addGeometry(w.geo); w.ids = [0, 1, 2].map(() => { const i = wearMesh.addInstance(g); wearMesh.setVisibleAt(i, false); return i; }); w.n = 0; w.geo.dispose(); delete w.geo; } root.add(wearMesh);
  const sc = document.createElement('canvas'); sc.width = sc.height = 64; { const g = sc.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 64, 64); g.filter = 'blur(7px)'; g.fillStyle = '#fff'; g.beginPath(); g.roundRect(14, 14, 36, 36, 12); g.fill(); }
  const shades = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#2a1c33', alphaMap: new THREE.CanvasTexture(sc), transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), BODIES);
  shades.frustumCulled = false; shades.renderOrder = 1; root.add(shades);
  let n = 0, bn = 0, shN = 0;
  const seatM = new THREE.Matrix4(), bodyM = new THREE.Matrix4();         // 坐垫（或脚下）那一点的坐标系；身体自己的坐标系（会前倾、会压扁）
  const cube = (m, c, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) => { if (n >= CAP) return; M.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(w, h, d)); boxes.setMatrixAt(n, M2.multiplyMatrices(m, M)); boxes.setColorAt(n, col(c)); n++; };
  const link = (m, c, a, b, t) => { if (n >= CAP) return; V.subVectors(b, a); const l = V.length(); if (l < 0.02) return; M.compose(P.addVectors(a, b).multiplyScalar(0.5), Q.setFromUnitVectors(Z, V.multiplyScalar(1 / l)), S.set(t, t, l)); boxes.setMatrixAt(n, M2.multiplyMatrices(m, M)); boxes.setColorAt(n, col(c)); n++; };
  const shade = (x, y, z, w, d, ry) => { if (shN >= BODIES) return; M.compose(P.set(x, y + 0.008, z), Q.setFromEuler(E.set(0, ry, 0)), S.set(w, 1, d)); shades.setMatrixAt(shN++, M); };

  // ---------- 名册 ----------
  const list = new Map(), queue = [], pending = [];                       // id → 小助手；没座位排着的；在门外等着进来的
  let serial = 0, nextEnter = 0, nextExit = 0, lastReport = -9, flock = null, pace = 1.9, doorOn = 0;
  const label = () => W.mods.label, tag = id => 'clawd:' + id, clip = (s, m) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); let w = 0, i = 0; for (const c of s) { w += c.charCodeAt(0) < 256 ? 0.55 : 1; if (w > m) return s.slice(0, i).trimEnd() + '…'; i += c.length; } return s; };      // 按宽度截：英文字母算半个字，长英文名能多留几个字母
  const chirp = (c, kind) => bus.emit('clawd:sound', { kind, id: c.id, note: c.serial % 5, pos: c.head });
  const set = (c, state, o) => { c.state = state; c.t0 = W.t; Object.assign(c, o); };
  const trips = () => { let k = 0; for (const c of list.values()) if (c.trip) k++; return k; };                   // 离开座位在路上的（送结果、下班），同时最多三只
  const chair = (i, pull, turn) => DK.chair(i, pull, turn), sit = {};
  const screen = (c, mode) => { if (c.seat < 0 || c.mode === mode) return; c.mode = mode; DK.screen(c.seat, mode, { seed: c.hash % 997 }); };

  function make(id, name, what) {
    const k = serial++, hash = hashOf(id), r = rng(hash ^ 0x9e37);
    const c = { id, name, what, serial: k, hash, r: [r(), r(), r(), r(), r(), r()], ph: r() * 40, seat: -1, who: null, state: 'hidden', t0: W.t, x: doorIn.x, y: 0, z: doorIn.z, yaw: door.ry, path: [], dx: dn.x, dz: dn.z, off: 0, gait: 0, tool: 'think', text: '', last: W.t, stepAt: 0, sat: 0, land: -9,
      result: null, pending: null, resultAt: 0, leaving: false, trip: false, crowd: false, taken: 0, spot: null, mode: '', head: new THREE.Vector3(doorOut.x, HEAD, doorOut.z), tagged: '', p: null,
      v: { lean: 0, roll: 0, fwd: 0, twist: 0, ex: 0, ey: 0, es: 1 }, h: [0, 1].map(i => ({ x: (i ? 1 : -1) * U * 0.55, y: LH + BH / 2, z: 0, r: 0, f: 0 })) };
    list.set(id, c); return c;
  }
  function remove(c) {
    list.delete(c.id); if (c.tagged) label()?.drop?.(tag(c.id)); c.tagged = ''; vacate(c); if (c.spot?.occ === c) c.spot.occ = null;
    for (const l of [queue, pending]) { const i = l.indexOf(c); if (i >= 0) l.splice(i, 1); }
  }
  const take = (c, i) => { c.seat = i; c.who = CREW[seats[i].who]; c.dressed = c.state === 'hidden' ? -9 : W.t; c.mode = ''; seats[i].occ = c; };
  function vacate(c) { if (c.seat < 0) return; const s = seats[c.seat]; if (s.occ === c) { s.occ = null; if (c.mode) DK.screen(s.i, 'off'); chair(s.i, s.idle.pull, s.idle.turn); } c.seat = -1; c.mode = ''; }

  // ---------- 走、上椅子、下椅子 ----------
  const walk = (c, pts, next, speed = 0) => set(c, 'walk', { path: pts.map(p => ({ x: p.x, z: p.z })), next, speed });
  const hop = (c, to, next, dur = 0.42) => set(c, 'hop', { from: { x: c.x, y: c.y, z: c.z, yaw: c.yaw }, to, next, dur });
  const goSeat = (c, pts, speed) => walk(c, pts, () => getUp(c), speed);
  // 站在椅子旁边：拉开、转过来、跳上去、转回去、滑进桌下
  function getUp(c) {
    const s = seats[c.seat]; c.stairs = null; c.y = s.slot.y;
    set(c, 'grab', { until: W.t + 1.6, next: () => {
      chirp(c, 'sit');
      hop(c, 'seat', () => { chair(s.i, PULL, 0); set(c, 'roll', { land: W.t, next: () => { c.trip = false; set(c, 'sit', { sat: W.t }); if (c.pending) { const r = c.pending; c.pending = null; apply(c, r); } } }); });
    } });
  }
  function getDown(c, next) {
    const s = seats[c.seat]; c.trip = true; chair(s.i, PULL, s.sx * 1.35);
    set(c, 'turn', { next: () => hop(c, s.slot, () => { c.land = W.t; next(s); }, 0.4) });
  }
  // 地面高低变了就蹦一下
  function ground(c, dt) {
    const up = L.floorY(c.x + c.dx * 0.36, c.z + c.dz * 0.36), here = L.floorY(c.x, c.z), want = up > c.fy + 0.02 ? up : here < c.fy - 0.02 && up < c.fy - 0.02 ? here : c.fy;
    if (Math.abs(want - c.fy) > 0.02 && !c.stairs) c.stairs = { from: c.fy, to: want, k: 0 };
    if (c.stairs) { const s = c.stairs; s.k += dt / 0.24; const k = clamp(s.k); c.y = lerp(s.from, s.to, ease.out(k)) + bump(k) * 0.1; c.fy = s.to; if (s.k >= 1) { c.y = s.to; c.stairs = null; c.land = W.t; } } else c.y = c.fy;
  }

  const enter = c => { if (!pending.includes(c)) pending.push(c); set(c, 'hidden', { x: doorIn.x, z: doorIn.z, fy: 0, y: 0, since: W.t }); };
  function letIn() {
    if (!pending.length || W.t < nextEnter) return;
    // 一大批一起来：座位最远的先进，后面的不用等他让路
    const crowd = pending.length > 3, c = crowd ? pending.reduce((a, b) => ((seats[b.seat]?.far ?? 0) > (seats[a.seat]?.far ?? 0) + 0.3 ? b : a)) : pending[0];
    if (W.t - c.since < 0.2) return;
    pending.splice(pending.indexOf(c), 1); nextEnter = W.t + (pending.length >= 4 || pace > 2.4 ? 0.78 / RUSH : 0.42); chirp(c, 'hello');
    if (c.seat >= 0) goSeat(c, seats[c.seat].in); else { const k = queue.indexOf(c); if (k >= 0 && wait3[k]) walk(c, [...D0, wait3[k]], () => set(c, 'queue')); else set(c, 'hidden', { since: Infinity }); }
  }
  function leave(c) {
    if (c.leaving) return; const q = queue.indexOf(c); if (q >= 0) queue.splice(q, 1); c.leaving = true;
    if (c.state === 'hidden') return remove(c);
    c.goAt = nextExit = Math.max(W.t, nextExit + 0.3);
    if (c.state === 'walk' || c.state === 'queue') out(c, [{ x: c.x, z: c.z }, ...reroute(c, doorOut)]);           // 已经在路上的直接回头；坐着的轮到了再走
  }
  const out = (c, pts) => { if (c.spot?.occ === c) c.spot.occ = null; c.spot = null; vacate(c); c.trip = true; walk(c, [...pts, doorIn], () => remove(c), [...list.values()].filter(o => o.leaving).length > 4 ? 3.0 : 2.3); };

  // 递上去以后举着不放，等她接走（她接的那一刻写 c.taken）。她正忙着别的就最多等 6 秒，人不在台前就放下便走。返回交出去多久了，还举着就是 -1
  const given = c => { const h = W.mods.hero; if (!c.taken && W.t - c.t0 > (h && h.where === 'desk' && !h.moving ? 6 : 1.05)) c.taken = W.t; return c.taken ? W.t - c.taken : -1; };
  // 送结果：举着纸跑到环台外面，踮起脚递上去
  function report(c) {
    const p = spots.find(q => !q.occ) ?? spots[0]; p.occ = c; c.spot = p; c.reported = true; lastReport = W.t; screen(c, 'idle');
    getDown(c, s => {
      chair(s.i, 0, s.sx * 0.3);
      const go = s.toBoss[spots.indexOf(p)]; walk(c, go, () => set(c, 'hand', { taken: 0, next: () => {
        p.occ = null; c.spot = null; const back = [...go].reverse();
        if (c.leaving || (queue.length && c.result)) { c.leaving = true; out(c, home[spots.indexOf(p)]); } else goSeat(c, back, 2.0);
      } }), 2.1);
    });
  }
  function apply(c, r) { c.result = r; c.resultAt = W.t; c.reported = false; chirp(c, r === 'done' ? 'done' : 'fail'); }

  // ---------- 接口 ----------
  const api = {
    spots,                                                                // 它们把纸递到哪几处 {a 环台方位角, x, y, z, ry}
    spawn({ id, name, what, seated: here } = {}) {                         // seated：中途进来，他本来就坐在那儿
      if (id == null) return -1; let c = list.get(id);
      if (c && !c.leaving) { c.name = name ?? c.name; c.what = what ?? c.what; c.last = W.t; return c.seat; }
      if (c) remove(c); c = make(id, name || zh`小助手`, what);
      const i = order.find(k => !seats[k].occ);
      if (i == null) { queue.push(c); const temp = [...list.values()].find(o => o.crowd && !o.leaving && o.seat >= 0); if (temp) leave(temp); if (queue.length <= wait3.length) enter(c); else set(c, 'hidden', { since: Infinity }); return -1; }
      take(c, i); if (here) seatNow(c); else enter(c); return i;
    },
    step(id, { tool, text } = {}) {
      const c = list.get(id); if (!c || c.leaving) return;
      if (tool !== c.tool || !c.stepAt) c.toolAt = W.t; c.tool = MODE[tool] ? tool : 'think'; c.text = text ?? ''; c.last = c.stepAt = W.t;
      if (c.result === 'done' || c.result === 'fail') c.result = null; c.pending = c.took = null;                    // 被叫起来接着干
    },
    finish(id, result = 'done', took = null) {                            // took：从开工到做完用了几秒，写在名字下面
      const c = list.get(id); if (!c || c.leaving) return; c.last = W.t; c.took = took;
      if (c.state === 'sit') apply(c, result);
      else if (queue.includes(c)) { c.result = result; c.resultAt = W.t; if (result !== 'fail') c.leaveAt = W.t + 1.4; }   // 还没轮到座位就做完了；没做成的要让你看见，等着坐下
      else c.pending = result;
    },
    dismiss(id) { if (id == null) { for (const c of [...list.values()]) leave(c); return; } const c = list.get(id); if (c) leave(c); },
    clear() { for (const c of [...list.values()]) remove(c); flock = null; nextEnter = nextExit = 0; lastReport = -9; },
    list: () => [...list.values()].map(c => ({ id: c.id, name: c.name, what: c.what, seat: c.seat, tool: c.tool, text: c.text, crowd: c.crowd, down: c.state === 'sit' || c.state === 'roll', state: c.leaving ? 'leaving' : c.result ?? (queue.includes(c) ? 'queued' : MODE[c.tool] === 'wait' ? 'wait' : 'run') })),
    spill: () => queue.length,                                            // 坐不下的有几个
    headTop(id, o = new THREE.Vector3()) { const c = list.get(id); return c ? o.copy(c.head) : null; },
    crowd(data) {
      if (!data) { if (flock) for (const c of [...list.values()]) if (c.crowd) leave(c); flock = null; return; }
      const { name = '', run = 0, done = 0, fail = 0 } = data;
      if (!flock || flock.name !== name) flock = { name, done, fail, owedDone: 0, owedFail: 0, at: 0 };
      flock.owedDone += Math.max(0, done - flock.done); flock.owedFail += Math.max(0, fail - flock.fail); Object.assign(flock, { run, done, fail });
      if (flock.owedDone + flock.owedFail > 8) flock.owedDone = flock.owedFail = 0;                                // 积压太多就只让数字走
    },
    update,
  };
  function seatNow(c) { const s = seats[c.seat]; chair(s.i, 0, 0); DK.sit(s.i, sit); set(c, 'sit', { x: sit.x, z: sit.z, y: sit.y, fy: s.floor, yaw: s.seat.ry, sat: W.t - 5, land: -9 }); }

  // 工作流：在跑几个就坐几只。做完一件的，路上不挤就换一只来，挤就原地接下一件
  function runCrowd() {
    const mine = [...list.values()].filter(c => c.crowd && !c.leaving);
    for (const c of mine) if (c.result && c.state === 'sit' && W.t - c.resultAt > 1.8) { const over = mine.filter(o => !o.result).length >= flock.run; if (over || trips() < 2) leave(c); else { c.result = null; c.sat = c.stepAt = c.toolAt = W.t; } }
    const busy = mine.filter(c => !c.result);
    if ((flock.owedDone || flock.owedFail) && W.t >= flock.at) {
      const c = busy.filter(o => o.state === 'sit' && W.t - o.sat >= 1.2).sort((a, b) => a.sat - b.sat)[0];
      if (c) { const r = flock.owedFail ? 'fail' : 'done'; flock[r === 'fail' ? 'owedFail' : 'owedDone']--; apply(c, r); flock.at = W.t + 0.35; }
    }
    const want = Math.min(N, flock.run + Math.min(flock.owedDone + flock.owedFail, busy.length)), resting = mine.length - busy.length;
    if (queue.length) return;
    for (let k = busy.length + Math.min(resting, Math.max(0, trips() - 1)); k < want; k++) { const i = order.find(q => !seats[q].occ); if (i == null) break; const c = make(`crowd-${serial}`, zh`小助手`); c.crowd = true; c.tool = ['write', 'read', 'run', 'write', 'think'][c.hash % 5]; c.stepAt = W.t; take(c, i); enter(c); }
    if (busy.length > want) { const c = busy.find(o => o.state === 'sit' && W.t - o.sat >= 1.2); if (c) leave(c); }
  }

  // ---------- 状态推进 ----------
  const near = (a, b, r) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < r * r;
  // 有同事正要从这把椅子后面过，先别拉
  const passing = (c, s) => { const back = place(s, 0, -0.55); for (const o of list.values()) if (o !== c && o.state === 'walk' && !(W.t - o.held < 0.2) && near(o, back, 1.5) && o.path.length && (o.path[0].x - o.x) * (back.x - o.x) + (o.path[0].z - o.z) * (back.z - o.z) > 0 && len([o, ...o.path]) > Math.hypot(back.x - o.x, back.z - o.z) + 0.75) return true; return false; };
  const half = (o, nx, nz) => Math.abs(Math.cos(o.yaw) * nx - Math.sin(o.yaw) * nz) * U / 2 + Math.abs(Math.sin(o.yaw) * nx + Math.cos(o.yaw) * nz) * BD / 2;      // 身子往这个方向占多宽（一半）
  const room = (x, z) => seats.reduce((m, s) => Math.min(m, Math.hypot(s.solid.x - x, s.solid.z - z) - s.solid.r), clear(x, z));      // 离家具多远，椅子也算
  const anyWalkingNear = (c, px, pz, r) => {
    const r2 = r * r;
    for (const o of list.values()) {
      if (o !== c && o.state === 'walk' && (o.x - px) ** 2 + (o.z - pz) ** 2 < r2) return true;
    }
    return false;
  };
  function logic(c, dt) {
    const age = W.t - c.t0, s = seats[c.seat];
    switch (c.state) {
      case 'walk': {
        let v = c.speed || (c.trip ? 2.0 : pace), side = 0, close = 1.7; const nx = c.dz, nz = -c.dx;
        for (const o of list.values()) {                                  // 同路的不踩前面的脚后跟；迎面的、站着的，按两边实际占多宽让开，整个身子错过去了才走回来
          if (o === c || !ACTIVE_STATES.has(o.state)) continue; const on = o.state === 'walk', at = o.state === 'hop' && o.to !== 'seat' ? o.to : o, ex = at.x + (on ? o.dz * o.off : 0) - c.x, ez = at.z - (on ? o.dx * o.off : 0) - c.z, d = Math.hypot(ex, ez), ahead = ex * c.dx + ez * c.dz; if (d > 1.7) continue;
          if (on && o.dx * c.dx + o.dz * c.dz > 0.25) { if (ahead > 0.02) v *= clamp((d - 0.5) / 0.28, 0.08, 1); continue; }
          const q = on && o.path[0]; let gap = half(c, nx, nz) + half(o, nx, nz) + 0.05; const qLat = q ? (q.x - c.x) * nx + (q.z - c.z) * nz : 9; let lat = ex * nx + ez * nz, both = on && !(o.path.length === 1 && near(o, q, 0.7));
          if (q && Math.abs(lat) >= gap && Math.abs(qLat) < gap && (q.x - c.x) * c.dx + (q.z - c.z) * c.dz > 0) { lat = qLat; gap = BD + 0.05; both = false; }      // 他正要拐到我这条道上：先给他让出来
          if (ahead < -0.62 || Math.abs(ahead) >= close || Math.abs(lat) >= gap) continue; close = Math.abs(ahead);
          const free = s => Math.abs(s) < 0.75 && room(c.x + nx * s, c.z + nz * s) > 0.1 && room(c.x + c.dx * ahead + nx * s, c.z + c.dz * ahead + nz * s) > 0.1, mid = both ? (lat + c.off) / 2 : lat, w = both ? gap / 2 : gap, a0 = lat - c.off > 0.05 ? mid - w : mid + w, a1 = lat - c.off > 0.05 ? mid + w : mid - w; side = free(a0) ? a0 : free(a1) ? a1 : 0;     // 迎面的各让一半
          if (both && ahead > 0 && c.path.length === 1 && near(c, c.path[0], 0.7)) v *= 0.1;                          // 快到自己位子了，对面正好有人过来：等他先过
          if (!side && !on && ahead > 0) { v *= clamp((ahead - 0.65) / 0.3, o.state === 'queue' ? 0.1 : 0, 1); c.held = W.t; }        // 两边都过不去就等他上了椅子再走
        }
        const heroPos = W.mods.hero?.root?.position;
        if (heroPos) { const ex = heroPos.x - c.x, ez = heroPos.z - c.z, ahead = ex * c.dx + ez * c.dz, lat = ex * c.dz - ez * c.dx; if (ahead > 0 && ahead < 1.2 && Math.abs(lat) < 0.45 && Math.abs((heroPos.y ?? 0) - c.y) < 0.6) side = lat > 0 ? -0.4 : 0.4; }
        const playerPos = W.mods.player?.mode === 'walk' ? W.mods.player.me : null;
        if (playerPos) { const ex = playerPos.x - c.x, ez = playerPos.z - c.z, ahead = ex * c.dx + ez * c.dz, lat = ex * c.dz - ez * c.dx; if (ahead > 0 && ahead < 1.2 && Math.abs(lat) < 0.45 && Math.abs((playerPos.y ?? 0) - c.y) < 0.6) side = lat > 0 ? -0.4 : 0.4; }
        if (!side) for (const q of seats) if (q !== s) {                   // 隔壁转过椅子来挥手，会占掉半条过道：侧身绕开，道窄就少让一点
          const ex = q.solid.x - c.x, ez = q.solid.z - c.z, ahead = ex * c.dx + ez * c.dz, lat = ex * nx + ez * nz; if (ahead < -0.35 || ahead > 0.9 || Math.abs(lat) >= 0.46) continue;
          const to = lat > 0 ? lat - 0.5 : lat + 0.5;
          for (let fi = 0; fi < DODGE_F.length; fi++) {
            const w = to * DODGE_F[fi], wx = c.x + nx * w, wz = c.z + nz * w;
            if (room(wx, wz) > 0.02 && clear(wx, wz) > 0.1 && !anyWalkingNear(c, wx, wz, 0.5)) { side = w; break; }
          }
          if (side) break;
        }
        if (side && clear(c.x + c.dz * side, c.z - c.dx * side) < 0.1) side = clear(c.x - c.dz * side, c.z + c.dx * side) < 0.13 ? 0 : -side;
        if (c.path.length === 1) side *= clamp(Math.hypot(c.path[0].x - c.x, c.path[0].z - c.z) / 0.5); c.off = damp(c.off, side, close < 1 ? 18 : 11, dt);
        let left = v * dt; while (left > 0 && c.path.length) {
          const p = c.path[0], dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz); if (d > 1e-4) { c.dx = dx / d; c.dz = dz / d; }
          if (d <= left) { c.x = p.x; c.z = p.z; left -= d; c.path.shift(); } else { c.x += dx / d * left; c.z += dz / d * left; left = 0; }
        }
        c.gait += v * dt * 1.75; c.fy ??= L.floorY(c.x, c.z); ground(c, dt);
        if (s && c.path.length < 2 && !c.trip && !c.leaving && !c.pulled && near(c, s.slot, 0.7) && !passing(c, s)) { c.pulled = true; chair(s.i, PULL, s.sx * 1.35); }
        if (!c.path.length) { c.x += c.dz * c.off; c.z -= c.dx * c.off; c.off = 0; c.next(); } break;
      }
      case 'grab': if (!c.pulled) { if (W.t < c.until && passing(c, s)) { c.t0 = W.t; break; } c.pulled = true; chair(s.i, PULL, s.sx * 1.35); c.t0 = W.t; } else if (age > (pace > 2.4 ? 0.18 : 0.36)) { c.pulled = false; c.next(); } break;
      case 'hop': if (age >= c.dur) { if (c.to !== 'seat') { c.x = c.to.x; c.z = c.to.z; c.y = c.fy = c.to.y; } c.next(); } break;
      case 'roll': if (age > 0.16 && !c.slid) { c.slid = true; chair(s.i, 0, 0); } if (age > 0.45) screen(c, 'idle'); if (age > 0.7) { c.slid = false; c.next(); } break;
      case 'turn': if (age > 0.42) c.next(); break;
      case 'hand': { const got = given(c); if (got > 0.65 && (got > 2.15 || !anyWalkingNear(c, c.spot.by.x, c.spot.by.z, 1.15))) c.next(); break; }      // 正好有同事走过来，等他过去再动身
      case 'queue': break;
      case 'sit': seatLogic(c, s); break;
    }
    if (c.leaveAt && W.t >= c.leaveAt) { c.leaveAt = 0; leave(c); }
  }
  function seatLogic(c, s) {
    const t = W.t - c.resultAt, road = trips() < 3;
    if (c.leaving) { screen(c, c.result === 'done' || c.result === 'fail' || c.result === 'stop' ? c.result : 'idle'); if (W.t >= c.goAt && (road || (queue.length && trips() < 5)) && !passing(c, s)) getDown(c, q => { chair(q.i, 0, q.sx * 0.3); const pts = [...q.in].slice(1).reverse(); out(c, pts); }); return; }
    if (c.result === 'done') {
      screen(c, t < 5 ? 'done' : 'idle');
      if (t < 2.05) { const a = Math.atan2(W.camera.position.x - s.seat.x, W.camera.position.z - s.seat.z); if (c.facing !== c.resultAt) { c.facing = c.resultAt; c.wave = clamp(angDelta(s.seat.ry, a), -2.2, 2.2); } chair(s.i, PULL, c.wave * smooth(0.12, 0.4, t)); }     // 转过来朝你挥手
      else if (!c.home) { c.home = true; chair(s.i, 0, 0); }
      if (t > 2.05 && !c.crowd) { if (!c.reported) { if (road && spots.some(p => !p.occ) && W.t - lastReport > 0.7 && !passing(c, s)) { c.home = false; report(c); } } else if (queue.length && t > 3) leave(c); }
      return;
    }
    if (c.home || c.facing) { c.home = false; c.facing = 0; chair(s.i, 0, 0); }
    if (c.result === 'fail') return screen(c, 'fail');                    // 没做成的留在座位上，等你看见
    if (c.result === 'stop') { screen(c, 'stop'); if (t > 0.9) leave(c); return; }
    const quiet = W.t - c.last > 60 && !c.crowd && MODE[c.tool] !== 'wait'; screen(c, quiet ? 'idle' : c.crowd ? 'run' : MODE[c.tool]);
    chair(s.i, 0, c.tool === 'think' && !quiet && !W.reduce ? Math.sin((W.t + c.ph) * 0.9) * 0.1 : 0);
  }

  // ---------- 姿势。手的目标写在坐垫（脚下）的坐标系里，跟手有惯性，换动作不会跳 ----------
  const p = { x: 0, y: 0, z: 0, yaw: 0, sit: 0, sx: 1, sy: 1, lift: 0, eyes: 'open', legs: [0, 0, 0, 0], kick: 0, tap: [0, 0], paper: 0, prop: null, lean: 0, roll: 0, fwd: 0, twist: 0, ex: 0, ey: 0, es: 1, rate: 9, hand: [0, 1].map(() => ({ x: 0, y: 0, z: 0, r: 0, body: true, rz: 0 })) };
  const rest = k => Object.assign(p.hand[k], { x: (k ? 1 : -1) * (U / 2 + HW / 2 - 0.003), y: BH * 0.5, z: 0, r: 0, body: true, rz: 0, bend: 0, elbow: 0.98, flat: 0 });
  const raise = (k, up, sway = 0) => { const s = k ? 1 : -1; Object.assign(p.hand[k], { x: s * (U * 0.6 + sway), y: lerp(BH * 0.5, BH * 1.24, up), z: 0.02, r: up, body: true, rz: -s * 0.3 * up }); };
  const carry = (c, up = 1) => { const top = WEAR[c.who?.key]?.top ?? 0; for (const k of [0, 1]) { const s = k ? 1 : -1; Object.assign(p.hand[k], { x: s * lerp(U * 0.55, 0.15, up), y: lerp(BH * 0.5, BH + 0.06 + top, up), z: 0.01, r: up, body: true, rz: 0, bend: up }); } };      // 两手举过头顶捏着纸
  const front = (k, x, y, z, r = 1) => Object.assign(p.hand[k], { x, y, z, r, body: true, rz: 0 });               // 举到身前：身体坐标
  const beside = (s, k, off, back) => reach(k, s.keys.x + (k ? 1 : -1) * (s.lap ? 0.12 : off), s.keys.y - (s.lap ? 0.012 : 0), s.keys.z - (s.lap ? 0.15 : back));      // 手歇在键盘边上；只用笔记本的人两边就是手机和鼠标，收回到掌托跟前的桌沿
  const reach = (k, x, y, z) => Object.assign(p.hand[k], { x, y, z, r: 1, body: false, rz: 0 });                    // 伸到桌上：坐垫坐标

  function figure(c, dt) {
    const t = W.t, age = t - c.t0, calm = W.reduce ? 0 : 1, s = seats[c.seat], v = c.v;
    Object.assign(p, { x: c.x, y: c.y, z: c.z, sit: 0, sx: 1, sy: 1, lift: 0, eyes: 'open', kick: 0, paper: 0, prop: null, lean: 0, roll: 0, fwd: 0, twist: 0, ex: 0, ey: 0, es: 1, rate: 9 }); p.legs.fill(0); p.tap[0] = p.tap[1] = 0; rest(0); rest(1);
    let yawTo = c.yaw, rate = 12; const blink = saw((t + c.ph) / (3.1 + c.r[0] * 1.9)) < 0.04;
    p.sy = 1 + Math.sin(t * TAU / 2.8 + c.ph) * 0.012 * calm;
    if (c.state === 'sit' || c.state === 'roll' || c.state === 'turn') { DK.sit(c.seat, sit); c.x = p.x = sit.x; c.y = p.y = sit.y; c.z = p.z = sit.z; c.yaw = yawTo = sit.ry; p.sit = 1; p.fwd = 0.06; p.kick = 1; }

    switch (c.state) {
      case 'walk': {
        p.x += c.dz * c.off; p.z -= c.dx * c.off;
        // 横着走：脸和前进方向垂直，两边里挑朝着镜头的那边；差不多就不换，免得来回翻
        let a = Math.atan2(-c.dz, c.dx); const cam = Math.atan2(W.camera.position.x - c.x, W.camera.position.z - c.z), pref = Math.cos(angDelta(a, cam)) + Math.cos(angDelta(a, c.yaw)) * 0.8; if (pref < 0) a += Math.PI; yawTo = a;
        const w = c.gait * TAU; for (let k = 0; k < 4; k++) p.legs[k] = Math.max(0, Math.sin(w + (k % 2) * Math.PI)) * LH * 0.5;
        const quick = clamp((pace - 1.6) / 1.2); if (!c.stairs) p.lift = Math.abs(Math.sin(w)) * lerp(0.022, 0.045, quick) * calm; p.roll = Math.sin(w) * 0.05 * calm; p.ex = (c.dx * Math.cos(c.yaw) - c.dz * Math.sin(c.yaw)) * 0.05 * U;
        for (let k = 0; k < 2; k++) p.hand[k].y += Math.sin(w + k * Math.PI) * 0.016; if (c.spot) { p.paper = 2; carry(c); p.eyes = 'happy'; } break;
      }
      case 'queue': {
        const q = queue.indexOf(c), o = wait3[q]; yawTo = door.ry + Math.sin(t * 0.5 + c.ph) * 0.3; p.ex = Math.sin(t * 0.8 + c.ph * 2) * 0.05 * U; p.lift = Math.max(0, Math.sin(t * 2.2 + c.ph)) * 0.01 * calm; if (c.result === 'fail') { p.eyes = 'shut'; p.sy = 0.8; }
        if (o && !near(c, o, 0.05)) walk(c, [o], () => set(c, 'queue'), 1.0); break;
      }
      case 'grab': yawTo = Math.atan2(sit0(s).x - c.x, sit0(s).z - c.z); if (c.pulled) { const k = clamp(age / 0.24); reach(0, -0.17, 0.42, 0.24 - 0.06 * k); reach(1, 0.17, 0.42, 0.24 - 0.06 * k); p.lean = -0.12 * bump(k * 0.9); p.eyes = 'open'; } else p.ey = 0.01; break;      // 扒着椅子往后拽
      case 'hop': {
        const k = clamp(age / c.dur), h = clamp((k - 0.14) / 0.86), a = c.from, onto = c.to === 'seat', b = onto ? DK.sit(c.seat, sit) : c.to, up = b.y > a.y;
        // 上去先拔高再往里落，下来先往外蹦再落地，才不会从桌沿、椅边穿过去
        const mx = up ? ease.in(h) : ease.out(h), my = up ? ease.out(h) : ease.in(h); p.x = lerp(a.x, b.x, mx); p.z = lerp(a.z, b.z, mx); p.y = lerp(a.y, b.y, my) + bump(h) * (up ? 0.2 : 0.14);
        p.sy = k < 0.14 ? 1 - 0.22 * bump(k / 0.14) : 1 + 0.1 * bump((k - 0.14) / 0.8); p.sx = 2 - p.sy; p.sit = onto ? smooth(0.45, 1, h) : 1 - smooth(0, 0.5, h); p.fwd = 0.06 * p.sit; raise(0, 0.6 * bump(k)); raise(1, 0.6 * bump(k)); p.eyes = k > 0.2 && k < 0.8 ? 'happy' : 'open';
        if (onto) { yawTo = a.yaw + angDelta(a.yaw, b.ry) * smooth(0.15, 0.9, k); c.yaw = yawTo; } if (c.spot) { p.paper = 2; carry(c); } break;
      }
      case 'roll': p.lean = 0.1 * bump(age / 0.5); p.roll = -s.sx * 0.12 * bump(age / 0.4) * calm; reach(0, -0.2, 0.05, 0.22); reach(1, 0.2, 0.05, 0.22); p.fwd = 0.02; p.es = 1.1; break;
      case 'turn': p.fwd = 0.02; p.roll = s.sx * 0.08 * bump(age / 0.4) * calm; if (c.spot) { p.paper = 2; carry(c, ease.out(clamp(age / 0.3))); p.eyes = 'happy'; } break;
      case 'hand': {
        const q = c.spot ?? spots[0], up = smooth(0, 0.25, age); yawTo = q.ry; p.eyes = 'happy'; const j = age < 1.05 ? bump(saw(age / 0.42 + 0.02)) : 0; p.lift = (0.05 * up + j * 0.09) * calm; p.sy = 1 + 0.05 * up;     // 个子矮，踮脚再蹦两下才够得着
        const got = given(c); if (got < 0) { p.paper = 2; carry(c); } else if (got < 0.65) { const k = bump(got / 0.65); raise(1, k, Math.sin(age * 16) * 0.03 * k); yawTo = Math.atan2(W.camera.position.x - c.x, W.camera.position.z - c.z); } break;
      }
      case 'sit': seated(c, s, dt, calm); break;
    }
    if (blink && p.eyes === 'open') p.eyes = 'flat';
    const since = t - c.land; if (since < 0.6 && calm) { const w = Math.exp(-since * 8) * Math.cos(since * 24) * 0.2; p.sy *= 1 - w; p.sx *= 1 + w * 0.6; }      // 落地回弹
    c.yaw += angDelta(c.yaw, yawTo) * (1 - Math.exp(-rate * dt)); p.yaw = c.yaw;
    for (const k of V_KEYS) v[k] = damp(v[k], p[k], c.state === 'hop' ? 16 : p.rate, dt);
  }
  const sit0 = s => DK.sit(s.i, sit);

  function seated(c, s, dt, calm) {
    const t = W.t + c.ph, r = c.r, K = s.keys, lk = s.look * 0.045 * U, tool = MODE[c.tool], since = W.t - (c.toolAt ?? 0); p.kick = 1;
    if (c.result === 'done') {
      const a = W.t - c.resultAt; p.eyes = 'happy';
      if (a < 2.05) { const u = bump(a / 0.5); p.lift = u * 0.13; raise(0, u); raise(1, u); if (a > 0.5) { const k = smooth(0.5, 0.68, a) * (1 - smooth(1.75, 2.05, a)); raise(1, k, Math.sin(a * 13) * 0.05 * k); p.hand[1].rz = Math.sin(a * 13) * 0.35 * k; p.roll = -0.06 * k; } if (a > 0.5 && a < 1.1 && calm) { const w = Math.exp(-(a - 0.5) * 8) * Math.cos((a - 0.5) * 24) * 0.18; p.sy *= 1 - w; p.sx *= 1 + w * 0.6; } }
      else { p.fwd = -0.03; p.lean = -0.1; p.roll = Math.sin(t * 1.3) * 0.05 * calm; }                             // 等着去交：往后一靠，脚一晃一晃
      return;
    }
    if (c.result === 'fail') { const k = ease.outCubic(clamp((W.t - c.resultAt) / 0.7)); p.sy = 1 - 0.24 * k; p.sx = 1 + 0.1 * k; p.eyes = 'shut'; p.kick = 0; p.lean = 0.12 * k; for (const q of p.hand) q.y -= HH * 0.6 * k; p.roll = Math.sin(clamp((W.t - c.resultAt) / 0.5) * TAU * 1.5) * 0.06 * (1 - k); return; }
    if (c.result === 'stop' || c.leaving) { p.kick = 0; p.twist = s.look ? -s.look * 0.2 : 0.2; p.ey = 0.01; return; }
    if (tool === 'wait') {                                                // 举手等你：真的在等，才举
      const k = clamp((W.t - c.stepAt) / 0.3), a = clamp(angDelta(s.seat.ry, Math.atan2(W.camera.position.x - s.seat.x, W.camera.position.z - s.seat.z)), -0.4, 0.4); raise(0, ease.back(k), Math.sin(t * 6) * 0.025 * calm); p.hand[0].rz = 0.25 + Math.sin(t * 6) * 0.2 * calm; p.twist = a; p.es = 1.14; p.sy *= 1.04; p.fwd = 0; beside(s, 1, 0.2, 0.06); return;
    }
    if (W.t - c.last > 60 && !c.crowd) { p.fwd = -0.02; p.lean = -0.06; p.kick = 0.4; if (saw(t / 4) < 0.09) p.eyes = 'flat'; p.ex = lk * 0.6; return; }       // 很久没动静：不演，只是坐着

    // 小习惯：各有各的周期，只在真的在忙的时候冒出来几秒
    const T = 19 + r[1] * 15, q = (W.t + r[2] * T) / T, u = saw(q) * T / 3.2; if (u < 1 && W.t - c.sat > 5 && since > 1.6) { const e = smooth(0, 0.14, u) * (1 - smooth(0.86, 1, u)), own = hashOf(c.id + Math.floor(q)) % 10 < 7; reach(1, K.x + 0.11, K.y, K.z); reach(0, K.x - 0.11, K.y, K.z); p.fwd = 0.03; p.ex = lk; (own ? HABIT[CREW[s.who].key] : HABIT.stretch)?.(u, e, t, calm, c, K); return; }

    if (tool === 'write') {                                               // 一阵一阵地敲，停下来抬眼看看屏幕
      const on = saw(t / (3.4 + r[3] * 2)) < 0.8, w = t * TAU * (2.7 + r[4] * 0.9), far = 0.085 + r[5] * 0.03; p.fwd = 0.08; p.lean = 0.11; p.ex = on ? lk * 0.4 + Math.sin(t * 1.7) * 0.012 * U : lk; p.ey = on ? -0.03 * U : 0.015 * U;
      reach(0, K.x - far + Math.sin(t * 2.3) * 0.02, K.y, K.z); reach(1, K.x + far + Math.sin(t * 1.9 + 1) * 0.02, K.y, K.z); if (on) { p.tap[0] = Math.max(0, Math.sin(w)) * 0.038; p.tap[1] = Math.max(0, -Math.sin(w * (1 + 0.02 * r[5]))) * 0.038; p.lift = Math.abs(Math.sin(w)) * 0.003 * calm; }
    } else if (tool === 'read') {                                         // 凑近屏幕，一行一行扫，手搭在桌上翻页
      p.fwd = 0.09; p.lean = 0.09; p.twist = s.look * 0.12; p.ex = lk + (saw(t / (1.5 + r[3] * 0.7)) - 0.5) * 0.085 * U; p.ey = 0.02 * U - saw(t / 9) * 0.04 * U; beside(s, 0, 0.24, 0.03); beside(s, 1, 0.17, 0.07); p.tap[0] = saw(t / 1.5) < 0.12 ? 0.022 : 0; p.kick = 0.5; if (saw(t / 7) < 0.16) p.lean += Math.sin(saw(t / 7) / 0.16 * TAU * 2) * 0.05 * calm;
    } else if (tool === 'search') {                                       // 手搭凉棚左右找，另一只手点来点去
      const a = Math.sin(t * (1.7 + r[3] * 0.7)); p.fwd = 0.07; p.lean = 0.06; p.ex = a * 0.06 * U; p.twist = a * 0.2; p.roll = a * 0.05 * calm; front(1, U * 0.41, BH * 1.07, BD / 2 + 0.04); Object.assign(p.hand[1], { rz: -0.1, bend: 1, elbow: 0.8, flat: 1 }); beside(s, 0, 0.22, 0); p.hand[0].x += Math.sin(t * 2.6) * 0.03; p.tap[0] = saw(t / 0.8) < 0.16 ? 0.024 : 0;
    } else if (tool === 'run') {                                          // 敲下回车，靠回去等结果，手指在桌上点
      const k = saw(t / (6 + r[3] * 2)) * (6 + r[3] * 2); if (k < 0.9) { p.fwd = 0.08; p.lean = 0.1; reach(0, K.x - 0.1, K.y + 0.13 * bump(k / 0.45), K.z); reach(1, K.x + 0.08, K.y, K.z); if (k > 0.45 && k < 0.6) p.lift = 0.012 * calm; } else { p.lean = -0.05; p.ex = lk * 1.2; p.ey = 0.012 * U; beside(s, 0, 0.2, 0.05); beside(s, 1, 0.2, 0.05); const d = saw(k / 1.6); p.tap[0] = d < 0.5 ? Math.max(0, Math.sin(k * 15)) * 0.02 : 0; }
    } else {                                                              // 想：往后靠，托着下巴看天花板
      const a = Math.sin(t * TAU / 5); p.fwd = -0.03; p.lean = -0.1; p.ey = 0.045 * U; p.ex = Math.sin(t * TAU / 7) * 0.045 * U; p.roll = a * 0.05 * calm; front(1, U * 0.2, BH * 0.1 + Math.sin(t * 3) * 0.006, BD / 2 + 0.05); beside(s, 0, 0.2, 0.07); p.kick = 1.3; if (saw(t / 6.4) < 0.1) p.tap[0] = Math.max(0, Math.sin(t * 16)) * 0.02;
    }
  }

  // ---------- 小习惯：u 走到哪 0..1，e 进出的渐变 ----------
  const cup = c => (x, y, z, tip) => { cube(seatM, c, x, y + 0.035, z + 0.03, 0.062, 0.078, 0.062, -tip * 0.9); cube(seatM, MILK, x, y + 0.076, z + 0.03 - tip * 0.03, 0.066, 0.011, 0.066, -tip * 0.9); };
  const sip = c => (u, e) => { const k = smooth(0.12, 0.3, u) * (1 - smooth(0.72, 0.88, u)); front(1, lerp(0.2, 0.07, k), lerp(BH * 0.1, BH * 0.34, k), BD / 2 + lerp(0.12, 0.075, k)); const tip = smooth(0.34, 0.46, u) * (1 - smooth(0.6, 0.7, u)); p.lean = -0.16 * tip; if (k > 0.8) p.eyes = u > 0.6 ? 'happy' : 'flat'; if (e > 0.3) p.prop = (a, b) => cup(c)(b.x, b.y, b.z, tip); };
  const hold = (e, y = 0.3) => { front(0, -0.075, BH * y, BD / 2 + 0.1); front(1, 0.075, BH * y, BD / 2 + 0.1); };
  const HABIT = {
    stretch(u, e, t, calm) { raise(0, e, 0.03); raise(1, e, 0.03); p.sy *= 1 + 0.09 * e; p.roll = Math.sin(u * TAU) * 0.12 * calm; p.eyes = 'shut'; p.lean = -0.12 * e; p.fwd = -0.02; },                                       // 伸懒腰
    plant(u, e, t) { hold(e); p.ey = -0.03 * U; p.eyes = u > 0.4 ? 'happy' : 'open'; p.roll = Math.sin(u * TAU * 1.5) * 0.06; if (e > 0.3) p.prop = (a, b) => { const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, z = b.z + 0.015; cube(seatM, '#D98F6A', x, y, z, 0.075, 0.07, 0.075); cube(seatM, LEAF, x, y + 0.075, z, 0.022, 0.09, 0.022); cube(seatM, '#79C286', x - 0.036, y + 0.09, z, 0.055, 0.026, 0.03, 0, 0, 0.5); cube(seatM, LEAF, x + 0.038, y + 0.11, z, 0.055, 0.026, 0.03, 0, 0, -0.5); }; },      // 捧起小盆栽瞧瞧
    figure(u, e) { front(0, -0.06, BH * 0.14, BD / 2 + 0.11); front(1, 0.05, BH * 0.42 + bump(saw(u * 4)) * 0.045, BD / 2 + 0.09); p.eyes = 'happy'; if (e > 0.3) p.prop = a => { cube(seatM, '#6FB4EA', a.x + 0.05, a.y + 0.03, a.z + 0.02, 0.06, 0.06, 0.045); cube(seatM, MILK, a.x + 0.05, a.y + 0.085, a.z + 0.02, 0.075, 0.055, 0.055); }; },           // 摸摸手办的头
    coffee: sip('#8A5F42'), tea: sip('#4F6B52'),
    pen(u, e) { front(1, U * 0.66, BH * 0.72, BD / 2 + 0.12); p.eyes = u > 0.25 && u < 0.75 ? 'wink' : 'open'; p.roll = 0.09 * e; if (e > 0.3) p.prop = (a, b) => { cube(seatM, INK, b.x, b.y + 0.07, b.z, 0.016, 0.16, 0.016); cube(seatM, '#F39AB4', b.x, b.y + 0.005, b.z, 0.018, 0.035, 0.018); }; },                                                  // 举着笔比一比
    music(u, e, t, calm) { const w = Math.sin(t * TAU * 1.9); p.lean = 0.05 + w * 0.09 * calm; p.roll = Math.sin(t * TAU * 0.95) * 0.1 * calm; p.eyes = 'happy'; p.kick = 1.6; p.tap[0] = Math.max(0, w) * 0.03; p.tap[1] = Math.max(0, -w) * 0.03; p.rate = 22; },     // 跟着拍子点头
    snack(u, e) { const k = smooth(0.1, 0.28, u), bite = u > 0.3 && u < 0.85; front(1, lerp(0.2, 0.05, k), lerp(0.05, BH * 0.36, k), BD / 2 + 0.07); if (bite) { p.sy *= 1 + Math.sin(u * 90) * 0.014; p.eyes = 'happy'; } const z = 1 - 0.65 * smooth(0.3, 0.85, u); if (e > 0.3 && u < 0.88) p.prop = (a, b) => { cube(seatM, '#E0A860', b.x, b.y + 0.035, b.z + 0.035, 0.07 * z, 0.07, 0.018); cube(seatM, '#7A4A2E', b.x + 0.012, b.y + 0.045, b.z + 0.046, 0.014 * z, 0.014, 0.008); }; },      // 咔嚓咔嚓
    toy(u, e) { hold(e, 0.32); p.ey = -0.025 * U; p.ex = 0; const w = Math.floor(u * 7) + smooth(0.2, 0.7, saw(u * 7)); if (e > 0.3) p.prop = (a, b) => { const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2 + 0.01, z = b.z + 0.02; cube(seatM, '#F0765A', x, y - 0.018, z, 0.068, 0.032, 0.068, 0, 0.3); cube(seatM, '#6FB4EA', x, y + 0.018, z, 0.068, 0.032, 0.068, 0, 0.3 + w * TAU / 4); }; if (u > 0.8) p.eyes = 'happy'; },         // 转两下方块
    camera(u, e) { hold(e, 0.6); p.lean = -0.04; if (e > 0.3) p.prop = (a, b) => { const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, z = b.z - 0.01; cube(seatM, INK, x, y, z, 0.13, 0.085, 0.045); cube(seatM, '#59657C', x, y - 0.004, z + 0.04, 0.055, 0.055, 0.05); cube(seatM, STEEL, x + 0.035, y + 0.048, z, 0.03, 0.014, 0.024); }; p.roll = u > 0.5 && u < 0.56 ? 0.05 : 0; },                                             // 取个景
    paper(u, e) { const k = saw(u * 3); front(1, 0.1, BH * 0.18 + (k < 0.6 ? 0.1 * smooth(0, 0.4, k) : 0.1 * (1 - smooth(0.6, 0.68, k))), BD / 2 + 0.12); p.lean = 0.08; p.ey = -0.03 * U; if (e > 0.3) p.prop = (a, b) => { cube(seatM, '#C98A5A', b.x, b.y + 0.045, b.z, 0.03, 0.05, 0.03); cube(seatM, '#F7B7C8', b.x, b.y - 0.03, b.z, 0.05, 0.03, 0.05); }; },                                                    // 盖个章
    phones(u, e, t) { front(0, -0.05, BH * 0.3, BD / 2 + 0.11); front(1, 0.05, BH * 0.34, BD / 2 + 0.13); p.tap[1] = Math.max(0, Math.sin(t * 17)) * 0.02; p.ey = -0.03 * U; p.ex = -0.03 * U; if (e > 0.3) p.prop = a => { cube(seatM, INK, a.x + 0.03, a.y + 0.04, a.z + 0.02, 0.062, 0.125, 0.013, -0.35); }; },                          // 戳手机
    gym(u, e) { const k = Math.max(0, Math.sin(u * TAU * 3.5)); front(1, U * 0.62, BH * (0.2 + 0.42 * k), BD / 2 + 0.03); p.sy *= 1 - 0.04 * k; p.eyes = k > 0.5 ? 'shut' : 'open'; p.roll = -0.05 * k; if (e > 0.3) p.prop = (a, b) => { cube(seatM, STEEL, b.x, b.y, b.z + 0.045, 0.15, 0.022, 0.022); for (const s of [-1, 1]) cube(seatM, INK, b.x + s * 0.075, b.y, b.z + 0.045, 0.04, 0.075, 0.075); }; },                      // 举两下小哑铃
    nap(u, e) { const k = smooth(0, 0.62, u) * (1 - smooth(0.68, 0.74, u)); p.lean = 0.26 * k; p.sy *= 1 - 0.07 * k; p.eyes = u < 0.68 ? 'shut' : 'open'; if (u > 0.7) { p.es = 1.22; p.rate = 20; p.lift = bump((u - 0.7) / 0.14) * 0.03; } },     // 点头打瞌睡，猛地醒过来
    newbie(u, e) { const a = u < 0.35 ? -1 : u < 0.68 ? 1 : 0; p.twist = a * 0.45 * e; p.ex = a * 0.05 * U; p.es = 1.12; if (!a) { p.sy *= 1.05; reach(0, -0.19, 0.04, 0.2); reach(1, 0.19, 0.04, 0.2); } },                                     // 左右看看，赶紧坐正
    plain(u, e, t) { p.eyes = 'flat'; p.lean = -0.06 * e; p.sy *= 1 + Math.sin(u * TAU) * 0.035; p.kick = 0; rest(0); rest(1); },                                                                  // 闭眼深呼吸
  };

  const A = new THREE.Vector3(), J = new THREE.Vector3(), T = [new THREE.Vector3(), new THREE.Vector3()];
  function emit(c, dt) {
    const v = c.v, close = near(c, W.camera.position, 8.5), y0 = LH * (1 - p.sit), tint = (c.who ?? CREW[c.hash % CREW.length]).tint, wear = WEAR[c.who?.key];
    seatM.compose(P.set(p.x, p.y + p.lift, p.z), Q.setFromEuler(E.set(0, p.yaw, 0)), S.setScalar(1));
    M.compose(P.set(0, y0, v.fwd), Q.setFromEuler(E.set(v.lean, v.twist, v.roll)), S.set(p.sx, p.sy, p.sx)); bodyM.multiplyMatrices(seatM, M); _local.copy(M);
    if (bn < BODIES) { M.makeTranslation(0, BH / 2, 0); body.setMatrixAt(bn++, M2.multiplyMatrices(bodyM, M)); }
    if (wear?.n < 3) { const i = wear.ids[wear.n++]; wearMesh.setMatrixAt(i, M2.copy(bodyM).scale(S.setScalar(lerp(0.88, 1, ease.back(clamp((W.t - c.dressed) / 0.35)))))); wearMesh.setVisibleAt(i, true); }
    // 腿：站着在身子底下，坐下就从坐垫前沿垂下去，一晃一晃
    for (let k = 0; k < 4; k++) {
      const x = LEG_X[k] * U, a = -(0.22 + Math.sin(W.t * 3.1 + c.ph + k * (k > 1 ? 1.1 : 2.2)) * 0.26 * p.kick) * p.sit, l = LH + 0.008;
      if (p.sit < 0.5) cube(seatM, ORANGE, x, l / 2 + p.legs[k], 0, HW, l, BD * 0.62); else cube(seatM, ORANGE, x, 0.028 - Math.cos(a) * l / 2, FRONT + 0.028 - Math.sin(a) * l / 2, HW, l, BD * 0.4, a);
    }
    for (let k = 0; k < 2; k++) {
      const q = p.hand[k], h = c.h[k]; T[k].set(q.x, q.y, q.z); if (q.body) T[k].applyMatrix4(_local);
      const quick = c.state === 'hop' || c.state === 'walk' ? 30 : 17; if (c.fresh !== false) h.x = T[k].x, h.y = T[k].y, h.z = T[k].z, h.r = q.r; else { h.x = damp(h.x, T[k].x, quick, dt); h.y = damp(h.y, T[k].y, quick, dt); h.z = damp(h.z, T[k].z, quick, dt); h.r = damp(h.r, q.r, quick, dt); } h.f = damp(h.f, q.flat, quick, dt);
      T[k].set(h.x, h.y + p.tap[k], h.z); const g = smooth(0, 0.8, h.r);
      if (g > 0.02) { A.set((k ? 1 : -1) * U * 0.475, BH * 0.46, BD * 0.22).applyMatrix4(_local); const t = 0.062 * lerp(0.7, 1, g); if (q.bend > 0.5) { J.set((k ? 1 : -1) * U * 0.62, BH * q.elbow, 0.01).applyMatrix4(_local); link(seatM, ORANGE, A, J, t); link(seatM, ORANGE, J, T[k], t * (1 - 0.45 * h.f)); } else link(seatM, ORANGE, A, T[k], t); }
      cube(seatM, ORANGE, T[k].x, T[k].y, T[k].z, lerp(HW + 0.004, 0.084 + 0.03 * h.f, g), lerp(HH, 0.07 - 0.026 * h.f, g), lerp(BD * 0.72, 0.096 + 0.014 * h.f, g), v.lean * (1 - g), 0, q.rz);
    }
    c.fresh = false;
    // 眼睛：几个像素小方块拼形状
    const ey = BH / 2 + 0.1 * U + v.ey, z = BD / 2 + 0.004, px = 0.062 * U;
    for (const s of LR_SIGN) {
      const x = s * 0.29 * U + v.ex, m = p.eyes === 'wink' ? (s > 0 ? 'open' : 'flat') : p.eyes;
      if (m === 'happy') { cube(bodyM, EYE, x, ey + px * 0.45, z, px * 1.2, px, 0.012); cube(bodyM, EYE, x - px, ey - px * 0.45, z, px, px, 0.012); cube(bodyM, EYE, x + px, ey - px * 0.45, z, px, px, 0.012); }
      else if (m === 'shut') { cube(bodyM, EYE, x + s * px * 0.55, ey + px, z, px * 1.15, px, 0.012); cube(bodyM, EYE, x - s * px * 0.45, ey, z, px * 1.15, px, 0.012); cube(bodyM, EYE, x + s * px * 0.55, ey - px, z, px * 1.15, px, 0.012); }
      else if (m === 'flat') cube(bodyM, EYE, x, ey - 0.02 * U, z, 0.14 * U, 0.042 * U, 0.012); else cube(bodyM, EYE, x, ey, z, 0.1 * U * v.es, 0.24 * U * v.es, 0.012);
    }
    if (close && c.who?.key !== 'newbie') { cube(bodyM, MILK, U * 0.3, BH * 0.2, BD / 2 + 0.004, 0.062, 0.08, 0.006); cube(bodyM, tint, U * 0.3, BH * 0.2 + 0.028, BD / 2 + 0.008, 0.062, 0.024, 0.004); }                    // 工牌
    if (p.prop) p.prop(T[0], T[1]);
    if (p.paper) { const w = 0.21, h = 0.27; A.addVectors(T[0], T[1]).multiplyScalar(0.5); cube(seatM, MILK, A.x, A.y + h * 0.3, A.z + 0.03, w * 1.25, h * 0.8, 0.007, 0.12); if (close) for (let i = 0; i < 3; i++) cube(seatM, '#8A93B8', -0.02 * (i % 2), A.y + h * (0.5 - i * 0.19), A.z + 0.038, w * (i % 2 ? 0.7 : 0.9), 0.016, 0.004, 0.12); }
    c.head.set(p.x, p.y + p.lift + (y0 + BH) * p.sy + 0.02, p.z).addScaledVector(V.set(Math.sin(p.yaw), 0, Math.cos(p.yaw)), v.fwd + v.lean * BH);
  }

  // ---------- 名字 ----------
  const WORD = { read: zh`读取中`, search: zh`搜索中`, write: zh`编辑中`, run: zh`运行命令中`, think: zh`思考中`, wait: zh`等待批准` };
  const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  let priv = false; bus.on('privacy', v => { priv = !!v; });              // 遮挡时名字和正在碰的文件都不露，只说在干哪类活
  function caption(c) {
    const l = label(); if (!l?.person) return; const queued = queue.includes(c);
    if (c.state === 'hidden' || (queued && !c.result) || (c.crowd && !c.result)) { if (c.tagged) { l.drop?.(tag(c.id)); c.tagged = ''; } return; }
    let sub = '', mark = null; const m = MODE[c.tool], down = c.state === 'sit' || c.state === 'roll';
    if (c.result) { mark = c.result; sub = { done: zh`已完成`, fail: zh`失败`, stop: zh`已停止` }[c.result] ?? ''; if (sub && c.took != null) sub += ` · ${lasted(c.took)}`; }
    else if (m === 'wait') { mark = 'wait'; sub = (!priv && c.text) || WORD.wait; }
    else if (!c.crowd && c.state === 'sit' && W.t - c.last > 60) sub = zh`等待中 ${mmss(W.t - c.last)}`;
    else sub = (!priv && c.text) || (c.stepAt ? WORD[m] : priv ? '' : c.what) || '';
    if (c.crowd || (c.state !== 'sit' && !c.result)) sub = '';            // 走着的只留名字，字才不叠在一起
    const far = c.head.distanceTo(W.camera.position); c.full = far < (c.full ? 4.8 : 4.2);
    const text = priv ? zh`小助手` : clip(c.name, c.full ? 26 : 12), h = Math.round(clamp(0.0142 * far, 0.1, 0.17) * 50) / 50; sub = c.result ? sub : clip(sub, 13);          // 离得远字就大一号，屏幕上看着一样大。走近了，再长的名字也写全
    const lift = down ? seats[c.seat].lift : c.spot ? 0.26 : 0.1, key = `${text}|${sub}|${mark}|${lift}|${h}`; if (key === c.tagged) return; c.tagged = key;
    l.person(tag(c.id), { text, sub, follow: () => c.head, h, lift, near: 15, mark, stripe: mark === 'wait' });
  }

  let spilled = 0, prevN = -1, prevBn = -1, prevShN = -1;
  const _iter = [];
  function update(dt) {
    const t = W.t; if (flock) runCrowd();
    // 有空位就叫队首进来（没做成的优先，好让你看见），其余往前挪
    if (queue.length) {
      const i = order.find(k => !seats[k].occ);
      if (i != null) { const c = queue.splice(Math.max(0, queue.findIndex(o => o.result === 'fail')), 1)[0]; take(c, i); if (c.result) { c.pending = c.result; c.result = null; } if (c.state === 'hidden') enter(c); else goSeat(c, reroute(c, seats[i].slot)); }
      queue.forEach((c, k) => { if (k < wait3.length && c.state === 'hidden' && !pending.includes(c)) enter(c); });
    }
    if (queue.length !== spilled) { spilled = queue.length; bus.emit('crew:spill'); }
    letIn();
    let going = pending.length, want = pending.length && t > nextEnter - 0.25 ? 1 : 0;
    for (const c of list.values()) if (c.state === 'walk') { if (!c.trip) going++; if (near(c, door, 0.95)) want = 1; }
    pace = damp(pace, going >= 5 ? RUSH : 1.9, going >= 5 ? 14 : 2, dt); if (want !== doorOn) { doorOn = want; W.mods.room?.crewDoor?.(want); }

    n = bn = shN = 0;
    if (list.size) {
      for (const w of wears) w.n = 0;
      _iter.length = 0;
      for (const c of list.values()) _iter.push(c);
      for (let i = 0; i < _iter.length; i++) {
        const c = _iter[i];
        logic(c, dt); if (!list.has(c.id)) continue;
        if (c.state === 'hidden') { caption(c); continue; }
        figure(c, dt); emit(c, dt);
        if (!p.sit || c.state === 'hop') { const fy = c.state === 'hop' ? (c.to === 'seat' ? c.from.y : c.to.y) : c.stairs?.to ?? c.fy ?? 0, k = clamp(1 - (p.y + p.lift - fy) * 1.6, 0.3, 1); shade(p.x, fy, p.z, U * 1.4 * k, BD * 2.3 * k, p.yaw); }
        caption(c);
      }
      _iter.length = 0;
      for (const w of wears) for (let i = w.n; i < 3; i++) wearMesh.setVisibleAt(w.ids[i], false);
    } else if (prevBn > 0) {
      for (const w of wears) { w.n = 0; for (let i = 0; i < 3; i++) wearMesh.setVisibleAt(w.ids[i], false); }
    }
    if (n !== prevN || n > 0) {
      boxes.count = rims.count = n;
      if (n > 0) boxes.instanceMatrix.needsUpdate = boxes.instanceColor.needsUpdate = true;
      prevN = n;
    }
    if (bn !== prevBn || bn > 0) {
      body.count = bodyRims.count = bn;
      if (bn > 0) body.instanceMatrix.needsUpdate = true;
      prevBn = bn;
    }
    if (shN !== prevShN || shN > 0) {
      shades.count = shN;
      if (shN > 0) shades.instanceMatrix.needsUpdate = true;
      prevShN = shN;
    }
    if (n > 0 || bn > 0) flat.value = numByTime(0.1, 0.08, 0.13);
  }
  update(0);
  return api;
}
