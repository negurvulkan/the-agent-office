// 攒零件的工具箱：家具和杂物都用它搭。一件件放进来，最后按材质合成几个网格，绘制调用很少。
// 用法：const k = new Kit(parent); k.at(x, y, z, ry, () => { k.box(1.35, 0.025, 0.7, '#EBD9BD', 0, 0.73, 0, { m: 'oak', r: 0.006 }); }); k.done();
// 表面 o.m：matte 哑光漆 | satin 半光 | gloss 亮釉 | metal 抛光金属 | steel 拉丝金属 | oak 浅木 | walnut 深木 | stone 石材 | cloth 布 | leather 皮 | leaf 叶子（两面）
//          paper 纸（夜里也读得清一点）| glow 自发光（o.power 大于 1 会泛光）| glass 透明；也可以直接给一个 THREE.Material
// 颜色写进顶点；木纹、石纹、布纹按真实尺寸贴，纹路默认顺着最长的那条边（o.grain: 'x' | 'y' | 'z' 改方向）
import { THREE, PAL, canvasTex, rng } from 'cw/core.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { airy } from 'cw/air.js';

const PI = Math.PI, _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _s = new THREE.Vector3(), _c = new THREE.Color();

// ---- 贴图：每张代表真实的几米 ----
const SIZE = { oak: [1.7, 0.85], walnut: [1.7, 0.85], stone: [2.4, 2.4], cloth: [0.12, 0.12], leather: [0.3, 0.3], steel: [0.6, 0.6] };
const veneer = (seed, dark, light, n, k) => canvasTex(1024, 512, (g, w, h) => {
  const r = rng(seed); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  const line = (y, a, m, ph, c, al, lw) => { g.strokeStyle = c; g.globalAlpha = al; g.lineWidth = lw; g.beginPath(); for (let x = -8; x <= w + 8; x += 16) g.lineTo(x, y + Math.sin(x / w * PI * 2 * m + ph) * a); g.stroke(); };   // 波纹取整数个周期，左右能接上
  for (let i = 0; i < 7; i++) line(r() * h, 10 + r() * 26, 1 + (r() * 2 | 0), r() * 7, dark, 0.05 * k, 30 + r() * 60);
  for (let i = 0; i < n; i++) line(r() * h, 1 + r() * 5, 1 + (r() * 3 | 0), r() * 7, r() < 0.68 ? dark : light, (0.05 + r() * 0.14) * k, 0.8 + r() * r() * 7);
  for (let i = 0; i < 260; i++) { g.globalAlpha = 0.1 * k + r() * 0.1 * k; g.fillStyle = dark; g.fillRect(r() * w, r() * h, 10 + r() * 34, 0.9); } g.globalAlpha = 1;    // 短短的木孔
});
const TEX = {
  oak: () => ({ map: veneer(3, '#8A5A2C', '#FFFFFF', 90, 0.7).tex }), walnut: () => ({ map: veneer(11, '#3A2214', '#FFE8CF', 120, 0.8).tex }),
  stone: () => ({ map: canvasTex(1024, 1024, (g, w, h) => {
    const r = rng(5); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) { const x = r() * w, y = r() * h, R = 60 + r() * 200; for (const [dx, dy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) { const q = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, R); q.addColorStop(0, r() < 0.5 ? 'rgba(196,178,156,.10)' : 'rgba(170,172,184,.08)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, w, h); } }
    for (let i = 0; i < 7; i++) { let x = r() * w, y = r() * h, a = 0.6 + r() * 0.5; g.strokeStyle = `rgba(150,132,116,${0.1 + r() * 0.12})`; g.lineWidth = 0.8 + r() * 1.8; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 26; k++) { a += (r() - 0.5) * 0.5; x += Math.cos(a) * 30; y += Math.sin(a) * 30; g.lineTo(x, y); } g.stroke(); }
  }).tex }),
  cloth: () => ({ bumpMap: canvasTex(128, 128, (g, w) => { const n = 16, s = w / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const up = (i + j) % 2, q = g.createLinearGradient(i * s, j * s, up ? (i + 1) * s : i * s, up ? j * s : (j + 1) * s); q.addColorStop(0, '#333'); q.addColorStop(0.5, '#fff'); q.addColorStop(1, '#333'); g.fillStyle = q; g.fillRect(i * s, j * s, s, s); } }).tex, bumpScale: 0.6 }),
  leather: () => ({ bumpMap: canvasTex(256, 256, (g, w, h) => { const r = rng(9); g.fillStyle = '#bbb'; g.fillRect(0, 0, w, h); for (let i = 0; i < 1500; i++) { const x = r() * w, y = r() * h, a = r() * 7, l = 3 + r() * 7; g.strokeStyle = r() < 0.7 ? 'rgba(30,30,30,.35)' : 'rgba(255,255,255,.4)'; g.lineWidth = 0.8 + r(); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); } }).tex, bumpScale: 0.5 }),
  steel: () => ({ bumpMap: canvasTex(256, 256, (g, w, h) => { const r = rng(4); g.fillStyle = '#888'; g.fillRect(0, 0, w, h); for (let i = 0; i < 700; i++) { g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.12)'; g.fillRect(r() * w - 60, r() * h, 60 + r() * 160, 1); } }).tex, bumpScale: 0.25 }),
};
const LOOK = {
  matte: { roughness: 0.88 }, satin: { roughness: 0.5 }, gloss: { roughness: 0.18 }, metal: { roughness: 0.24, metalness: 1 }, steel: { roughness: 0.46, metalness: 0.85 },
  oak: { roughness: 0.56 }, walnut: { roughness: 0.42 }, stone: { roughness: 0.24 }, cloth: { roughness: 1 }, leather: { roughness: 0.46 }, leaf: { roughness: 0.6, side: THREE.DoubleSide },
  paper: { roughness: 0.92, emissive: '#fff', emissiveIntensity: 0.05 }, glass: { roughness: 0.06, transparent: true, opacity: 0.2, depthWrite: false },
};
const surfs = new Map();
export function surf(n) {                                                 // 全场共用同一份材质，stage 要统一调的时候也从这里取
  if (surfs.has(n)) return surfs.get(n);
  let m; if (n === 'glow') { m = new THREE.MeshBasicMaterial({ vertexColors: true }); }
  else {
    if (!LOOK[n]) throw new Error(`没有这种表面：${n}`); const t = TEX[n]?.() ?? {}; for (const k of ['map', 'bumpMap']) if (t[k]) { t[k].wrapS = t[k].wrapT = THREE.RepeatWrapping; if (k === 'bumpMap') t[k].colorSpace = THREE.NoColorSpace; }
    m = airy(new THREE.MeshStandardMaterial({ vertexColors: true, ...LOOK[n], ...t }));
  }
  m.name = n; surfs.set(n, m); return m;
}

// ---- 几何 ----
export function roundShape(w, h, r, x = -w / 2, y = -h / 2, P = THREE.Shape) {
  const s = new P(); r = Math.min(r, w / 2.001, h / 2.001);
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, PI / 2, PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, PI, PI * 1.5); return s;
}
const extrude = (s, d, bev, curve) => { bev = Math.min(bev, d / 2.01); const g = new THREE.ExtrudeGeometry(s, bev > 0 ? { depth: d - bev * 2, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: bev < 0.005 ? 1 : 2, curveSegments: curve } : { depth: d, bevelEnabled: false, curveSegments: curve }); g.translate(0, 0, bev); return toCreasedNormals(g, 0.8); };
// 平着的扇形板：0 度朝 +z、正数往 +x 转；底在 y=0，厚 h
export function fanGeo(r0, r1, a0, a1, h, bev = 0, curve = 64) {
  const s = new THREE.Shape(), A = a => PI / 2 - a; s.absarc(0, 0, r1, A(a0), A(a1), true); if (r0 > 0) s.absarc(0, 0, r0, A(a1), A(a0), false); else s.lineTo(0, 0);
  return extrude(s, h, bev, curve).rotateX(PI / 2).translate(0, h, 0);
}

export class Kit {
  constructor(parent, o = {}) { this.parent = parent; this.o = o; this.bins = new Map(); this.stack = [new THREE.Matrix4()]; this.n = 0; }
  // 换到一个局部坐标系里搭，搭完自动回来；可以套着用
  at(x = 0, y = 0, z = 0, ry = 0, fn, o = {}) { this.stack.push(new THREE.Matrix4().multiplyMatrices(this.stack.at(-1), mtx(x, y, z, { ...o, ry }))); if (fn) { fn(this); this.stack.pop(); } return this; }
  back() { if (this.stack.length > 1) this.stack.pop(); return this; }
  // 任意几何体。o：m 表面、rx ry rz、s 缩放（数字或 [x,y,z]）、cast 投不投影子、power 自发光多强
  put(geo, c, x = 0, y = 0, z = 0, o = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone(), m = o.m ?? 'matte', own = m.isMaterial; g.clearGroups(); g.morphAttributes = {};
    for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n);
    const count = g.attributes.position.count; if (!own || !g.attributes.uv) boxUV(g, SIZE[m] ?? [1, 1], o.grain, this.n++);
    g.applyMatrix4(_m.multiplyMatrices(this.stack.at(-1), mtx(x, y, z, o)));
    const a = new Float32Array(count * 3); _c.set(PAL[c] ?? c ?? '#fff'); if (o.power) _c.multiplyScalar(o.power); for (let i = 0; i < count; i++) _c.toArray(a, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    const key = (own ? m.uuid : m) + '|' + (o.cast ?? this.o.cast ?? (m !== 'glow' && m !== 'glass')); if (!this.bins.has(key)) this.bins.set(key, { m: own ? m : surf(m), cast: key.endsWith('true'), list: [] }); this.bins.get(key).list.push(g); return this;
  }
  box(w, h, d, c, x, y, z, o = {}) { const r = Math.min(o.r ?? 0.004, w / 2.02, h / 2.02, d / 2.02); return this.put(r < 0.0015 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, o.seg ?? (r > 0.02 ? 3 : r > 0.008 ? 2 : 1), r), c, x, y, z, o); }      // x y z 是中心
  cyl(rt, rb, h, c, x, y, z, o = {}) { return this.put(new THREE.CylinderGeometry(rt, rb, h, o.n ?? 20, 1, !!o.open), c, x, y, z, o); }
  ball(r, c, x, y, z, o = {}) { const n = o.n ?? 16; return this.put(new THREE.SphereGeometry(r, n, n * 0.7 | 0), c, x, y, z, o); }
  lathe(pts, c, x, y, z, o = {}) { return this.put(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), o.n ?? 24), c, x, y, z, o); }                          // 从下往上给 [半径, 高]
  ring(R, r, c, x, y, z, o = {}) { return this.put(new THREE.TorusGeometry(R, r, o.k ?? 8, o.n ?? 40, o.arc ?? PI * 2), c, x, y, z, o); }                                           // 立着的圆环，平放就 rx: PI/2
  tube(pts, r, c, o = {}) { return this.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), !!o.closed, 'centripetal'), o.len ?? pts.length * 6, r, o.n ?? 6, !!o.closed), c, 0, 0, 0, o); }     // 顺着一串点拉一根管：线缆、弯管
  plate(w, h, d, r, c, x, y, z, o = {}) { return this.put(extrude(o.shape ?? roundShape(w, h, r), d, o.bev ?? 0.003, o.curve ?? 6).translate(0, 0, -d / 2), c, x, y, z, o); }      // 正面朝 +z 的圆角板
  top(w, d, h, r, c, x, y, z, o = {}) { return this.plate(w, d, h, r, c, x, y, z, { ...o, rx: -PI / 2 }); }                                                                        // 平放的圆角板，y 是中线
  fan(r0, r1, a0, a1, h, c, x, y, z, o = {}) { return this.put(fanGeo(r0, r1, a0, a1, h, o.bev ?? 0, o.curve ?? 64), c, x, y, z, o); }                                              // 平放的扇形板，y 是底
  slab(pts, h, c, y, o = {}) { const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], -p[1]))); return this.put(extrude(s, h, o.bev ?? 0, 6).rotateX(-PI / 2), c, 0, y, 0, o); }      // 平面图上的一圈点 [x,z] 往上拉 h，y 是底
  decal(m, rect, w, h, x, y, z, o = {}) { const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv, [u0, v0, u1, v1] = rect; for (let i = 0; i < 4; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i)); return this.put(g, '#fff', x, y, z, { cast: false, ...o, m }); }   // 从一张大图里裁一块贴上去，朝 +z；材质要自己建（开 vertexColors 才认颜色）
  done(o = {}) {
    const out = []; for (const b of this.bins.values()) { const g = mergeGeometries(b.list); b.list.forEach(x => x.dispose()); const m = new THREE.Mesh(g, b.m); m.castShadow = b.cast; m.receiveShadow = b.m.name !== 'glow'; if (b.m.name === 'glass') m.renderOrder = 2; m.name = o.name ?? this.o.name ?? ''; this.parent?.add(m); out.push(m); }
    this.bins.clear(); return out;
  }
}
const _m = new THREE.Matrix4();
const mtx = (x, y, z, o) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0)), typeof o.s === 'number' ? _s.setScalar(o.s) : _s.set(...(o.s ?? [1, 1, 1])));
function boxUV(g, [su, sv], grain, seed) {                                // 按面的朝向把真实尺寸摊成贴图坐标，每件错开一点，免得块块一样
  const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2), a = seed * 0.377 % 1, b = seed * 0.613 % 1;
  if (!grain) { g.computeBoundingBox(); g.boundingBox.getSize(_p); grain = _p.x >= _p.y && _p.x >= _p.z ? 'x' : _p.y >= _p.z ? 'y' : 'z'; }
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)), nz = Math.abs(n.getZ(i)); let u, v;
    if (nx > ny && nx > nz) [u, v] = grain === 'y' ? [y, z] : [z, y]; else if (ny > nz) [u, v] = grain === 'z' ? [z, x] : [x, z]; else [u, v] = grain === 'y' ? [y, x] : [x, y];
    uv[i * 2] = u / su + a; uv[i * 2 + 1] = v / sv + b;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
