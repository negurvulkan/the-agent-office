// 总管位：环形大桌、矮圆台、高背办公椅、桌上的东西。她的动作在 hero.js，两块屏里的画面在 screens.js。
// 圆心在 L.boss，方位角 0 是环台正前、正数往 +x；半径、弧度、朝向、屏幕放哪全部从布局算，左右镜像的版本也自动对。
import { THREE, W, group, v3, damp, angDelta, rng, canvasTex, numByTime, contact } from 'cw/core.js';
import { Kit, surf } from 'cw/kit.js';
import { d as rad } from 'cw/layout-kit.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export const SEAT = 0.48;                                                 // 坐垫上沿离圆台多高
const { sin, cos, PI, abs, min, max, sign } = Math, TAU = PI * 2, deg = a => a * 180 / PI;
const C = { cream: '#E6DAC6', thread: '#E9CFA8', alu: '#DCE0E5', ink: '#2B3350', slate: '#59657C', white: '#F7F2E8' };      // 木、皮、石、金随版换，进门时从 W.layout.finish 抄进来
const tone = (k, c = C.wood) => { const n = parseInt(c.slice(1), 16); return '#' + [n >> 16, n >> 8 & 255, n & 255].map((v, i) => Math.round(min(255, max(0, v * k ** (1 + i * 0.17)))).toString(16).padStart(2, '0')).join(''); };      // 同一种料子深一点浅一点：越深越暖，不发灰

// ---- 几何 ----
const pw = (v, e) => sign(v) * abs(v) ** e;
// 一圈圈截面连成一张皮，法线自动朝外
function skin(rings) {
  const n = rings[0].length, p = rings.flat(2), ix = [];
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + (i + 1) % n; ix.push(a, b, b + n, a, b + n, a + n); }

  let vol = 0; const c = [0, 1, 2].map(k => { let s = 0; for (let i = k; i < p.length; i += 3) s += p[i]; return s * 3 / p.length; }), q = i => [p[i * 3] - c[0], p[i * 3 + 1] - c[1], p[i * 3 + 2] - c[2]];
  for (let i = 0; i < ix.length; i += 3) { const [a, b, d] = [q(ix[i]), q(ix[i + 1]), q(ix[i + 2])]; vol += a[0] * (b[1] * d[2] - b[2] * d[1]) + a[1] * (b[2] * d[0] - b[0] * d[2]) + a[2] * (b[0] * d[1] - b[1] * d[0]); }
  if (vol < 0) for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
}
// 软包：四面鼓起来的圆角块，e 越小越方。map 把每个点再挪一下（弯成椅背）；mid、bend 是竖向、横向中间多加几个点，要弯的才用
function pillow(w, h, d, { e1 = 0.35, e2 = 0.35, nu = 32, nv = 12, mid = 0, bend = false, map } = {}) {
  const ys = Array.from({ length: nv + 1 }, (_, j) => pw(sin(-PI / 2 + PI * j / nv), e1)); for (let i = 1; i < mid; i++) ys.push(-0.7 + 1.4 * i / mid); ys.sort((a, b) => a - b);
  const us = Array.from({ length: nu }, (_, i) => TAU * i / nu); if (bend) for (const x of [0.17, 0.34, 0.5]) { const a = Math.acos(x ** (1 / e2)); us.push(a, PI - a, PI + a, TAU - a); } us.sort((a, b) => a - b);
  return skin(ys.map(y => { const s = max(0, 1 - abs(y) ** (2 / e1)) ** (e1 / 2); return us.map(u => { const q = [w / 2 * s * pw(cos(u), e2), h / 2 * y, d / 2 * s * pw(sin(u), e2)]; return map ? map(...q) : q; }); }));
}
// 顺着一条线扫出扁条或圆管；w 宽、t 厚可以是 0–1 的函数，side 是宽的方向
function sweep(pts, w, t, { side = [1, 0, 0], closed = false, n = 24, k = 10, e = 0.6 } = {}) {
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), closed, 'centripetal'), f = typeof w === 'function' ? w : () => w, h = typeof t === 'function' ? t : () => t, S = new THREE.Vector3(), N = new THREE.Vector3(), rings = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, P = c.getPoint(u), T = c.getTangent(u); S.set(...side).addScaledVector(T, -T.dot(S)).normalize(); N.crossVectors(T, S);
    rings.push(Array.from({ length: k }, (_, j) => { const a = TAU * j / k, x = f(u) / 2 * pw(cos(a), e), y = h(u) / 2 * pw(sin(a), e); return [P.x + S.x * x + N.x * y, P.y + S.y * x + N.y * y, P.z + S.z * x + N.z * y]; }));
  }
  if (!closed) for (const i of [0, n]) { const r = rings[i === 0 ? 0 : rings.length - 1], m = [0, 1, 2].map(q => r.reduce((s, p) => s + p[q], 0) / k); rings[i === 0 ? 'unshift' : 'push'](r.map(() => [...m])); }
  return skin(rings);
}
// 弧形板的平面轮廓，四角倒圆 c
function arcPts(r0, r1, a0, a1, c = 0, n = 72) {
  const o = [], P = (a, r) => o.push([sin(a) * r, cos(a) * r]), Q = c ? 5 : 0;
  const corner = (outer, end, back) => { for (let i = 0; i <= Q; i++) { const t = (Q ? i / Q : 0) * PI / 2, k = back ? PI / 2 - t : t, r = outer ? r1 - c + c * cos(k) : r0 + c - c * cos(k), da = c / r * (1 - sin(k)); P(end ? a1 - da : a0 + da, r); } };
  corner(true, false, true); for (let i = 1; i < n; i++) P(a0 + c / r1 + (a1 - a0 - 2 * c / r1) * i / n, r1);
  corner(true, true, false); corner(false, true, true); for (let i = n - 1; i > 0; i--) P(a0 + c / r0 + (a1 - a0 - 2 * c / r0) * i / n, r0); corner(false, false, false); return o;
}
function slabGeo(pts, h, bev = 0) {                                       // 平面轮廓往上拉 h，底在 0
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], -p[1]))), bev ? { depth: h - bev * 2, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: bev > 0.0025 ? 2 : 1 } : { depth: h, bevelEnabled: false });
  const q = toCreasedNormals(g.translate(0, 0, bev).rotateX(-PI / 2), 0.6); q.deleteAttribute('uv'); return q;
}
let seed = 0;
function vein(g, grain = 'x') {                                           // 木纹按真实尺寸贴，每件错开；做法同 kit.js，只是给自己的木头材质用
  const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2), a = ++seed * 0.377 % 1, b = seed * 0.613 % 1;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), nx = abs(n.getX(i)), ny = abs(n.getY(i)), nz = abs(n.getZ(i)); let u, v;
    if (nx > ny && nx > nz) [u, v] = grain === 'y' ? [y, z] : [z, y]; else if (ny > nz) [u, v] = grain === 'z' ? [z, x] : [x, z]; else [u, v] = grain === 'y' ? [y, x] : [x, y];
    uv[i * 2] = u / 1.7 + a; uv[i * 2 + 1] = v / 0.85 + b;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g;
}
function upright(g) {                                                     // 弯的木件：纹路一律顺着 y 走
  const p = g.attributes.position, uv = new Float32Array(p.count * 2), a = ++seed * 0.377 % 1, b = seed * 0.613 % 1;
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getY(i) / 1.7 + a; uv[i * 2 + 1] = p.getX(i) / 0.85 + b; } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g;
}
// 环台上弯着走的木件：纹路绕着圆心摊平，不会在 45 度那里跳一下。竖纹从 t0 往 dir 那边铺，左右两张反着贴就是对纹；flow 是顺着弧走的横纹
function lap(g, R, { t0 = 0, dir = 1, flow = false, a = ++seed * 0.377 % 1, b = seed * 0.613 % 1 } = {}) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), s = (Math.atan2(x, z) - t0) * dir * R; uv[i * 2] = (flow ? s : y) / 1.7 + a; uv[i * 2 + 1] = (flow ? y + Math.hypot(x, z) : s) / 0.85 + b; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g;
}
function plank(r0, r1, a0, a1) {                                          // 圆台上的一块弧形拼板，只有朝上的面，纹路顺着弧走
  const n = max(1, Math.ceil((a1 - a0) / 0.09)), p = [], uv = [], ix = [], m = (r0 + r1) / 2, a = ++seed * 0.377 % 1, b = seed * 0.613 % 1;
  for (let i = 0; i <= n; i++) { const t = a0 + (a1 - a0) * i / n; for (const r of [r0, r1]) { p.push(sin(t) * r, 0, cos(t) * r); uv.push((t - a0) * m / 1.7 + a, (r - r0) / 0.85 + b); } if (i < n) ix.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); return g;
}
// 一条皮软包：四边圆着收进去，中间再鼓起一点，弯在半径 R 的弧上，底在 0。high(s, y) 是那一点鼓出多高，针脚靠它落在皮面上
function cushion(R, a0, a1, h, edge = 0.036, roll = 0.022, crown = 0.016) {
  const w = (a1 - a0) * R, round = d => Math.sqrt(max(0, 1 - (1 - min(1, d / edge)) ** 2)), high = (s, y) => roll * round(min(s, w - s)) * round(min(y, h - y)) + crown * (1 - (s * 2 / w - 1) ** 2) * (1 - (y * 2 / h - 1) ** 2);
  const cut = (l, n) => { const e = [0, 0.03, 0.12, 0.28, 0.5, 0.75, 1].map(k => k * edge), o = [...e]; for (let i = 1; i < n; i++) o.push(edge + (l - edge * 2) * i / n); return [...o, ...e.map(v => l - v).reverse()]; };      // 圆角那一段切得密，中间稀
  const xs = cut(w, Math.ceil(w / 0.05)), ys = cut(h, 3), n = xs.length, p = [], uv = [], ix = [];
  ys.forEach((y, j) => xs.forEach((s, i) => { const r = R + high(s, y), a = a0 + s / R; p.push(sin(a) * r, y, cos(a) * r); uv.push(s / 0.1, y / 0.1); if (i && j) { const q = j * n + i; ix.push(q - n - 1, q - n, q, q - n - 1, q, q - 1); } }));      // 皮纹的贴图缩到三分之一，不然像揉皱的纸
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals(); return { g, w, high };
}
// 一根竖木条：两侧平、前面圆，背面贴着底板不用画
function rib(w, d, h) {
  const prof = [[-w / 2, 0, -1, 0]], p = [], nm = [], ix = [], f = d - 0.011; for (let i = 0; i <= 8; i++) { const a = PI - PI * i / 8, l = Math.hypot(cos(a) / (w / 2), sin(a) / 0.011); prof.push([cos(a) * w / 2, f + sin(a) * 0.011, cos(a) / (w / 2) / l, sin(a) / 0.011 / l]); } prof.push([w / 2, 0, 1, 0]);
  prof.forEach(([x, z, nx, nz], i) => { for (const y of [0, h]) { p.push(x, y, z); nm.push(nx, 0, nz); } if (i) { const q = i * 2; ix.push(q - 2, q, q + 1, q - 2, q + 1, q - 1); } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nm, 3)); g.setIndex(ix); return g;
}
const keycap = (w, d, h) => { const g = new THREE.BoxGeometry(w, h, d), p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) - sign(p.getX(i)) * 0.0022); p.setZ(i, p.getZ(i) - sign(p.getZ(i)) * 0.0022); } g.computeVertexNormals(); return g; };

// ---- 材质 ----
// 胡桃木和正面的皮，外加两条藏着的灯带照出来的光：不加真灯，按每一点离灯带多远直接算。
// 台身正面这一圈（uBody：底板外皮的半径、石台面底、圆台面）不用整屋那张接触阴影：它只有半分辨率，斜着看木条只剩两三个像素一根，会糊成一团团水渍；
// 改成按凹进去多深、离石台面多近直接算暗处，条缝和拼缝远近看都是一道细影。
// nook = [缝底多亮, 从多深开始亮起来, 到多高全亮]（离底板外皮几米）；calm 木纹压淡多少；plump 朝上的面亮一点、朝下的暗一点，软包才显得鼓
function makeLit(b, Y, y0) {
  const u = { uRing: { value: new THREE.Vector4(b.x, b.z, b.ry, rad(b.arc / 2)) }, uStrip: { value: new THREE.Vector4(b.r - 0.052, Y - 0.052, b.r - 0.112, y0 + 0.068) }, uBody: { value: new THREE.Vector3(b.r - 0.117, Y - 0.045, y0 + 0.06) }, uWash: { value: new THREE.Color() } };
  const make = (name, gain, nook, calm, plump, o) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...o }), f = v => v.toFixed(4); m.name = name;
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 uRing, uStrip; uniform vec3 uBody, uWash;').replace('#include <map_fragment>', `#include <map_fragment>
        vec2 bq = vAir.xz - uRing.xy; float bR = max(length(bq), 0.01), bOff = abs(mod(atan(bq.x, bq.y) - uRing.z + 9.42478, 6.28319) - 3.14159), bAO = -1.0;
        bool bIn = bOff < uRing.w - 0.015 && bR > uBody.x - 0.05 && vAir.y > uBody.z && vAir.y < uBody.y;
        #ifdef USE_MAP
        if (bIn) diffuseColor.rgb = mix(diffuseColor.rgb, textureLod(map, vMapUv, 12.0).rgb, ${f(calm)});
        #endif`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 wn = inverseTransformDirection(normal, viewMatrix); vec2 n2 = vec2(dot(wn.xz, bq / bR), wn.y), a = vec2(uStrip.x - bR, uStrip.y - vAir.y), c = vec2(uStrip.z - bR, uStrip.w - vAir.y), t = vec2(uBody.y - vAir.y, max(uStrip.x + 0.052 - bR, 0.02));
          if (bIn && n2.x > -0.2) bAO = mix(${f(nook[0])}, 1.0, smoothstep(${f(nook[1])}, ${f(nook[2])}, bR - uBody.x)) * (0.45 + 0.55 * t.x / length(t)) * (1.0 - 0.3 * exp((uBody.z - vAir.y) / 0.07)) * (1.0 + ${f(plump)} * n2.y);
          float on = smoothstep(uRing.w + 0.03, uRing.w - 0.06, bOff) * step(uStrip.x - 0.075, bR), e = max(dot(n2, a), 0.0) / (dot(a, a) + 0.007) + 0.55 * max(dot(n2, c), 0.0) / (dot(c, c) + 0.006); totalEmissiveRadiance += diffuseColor.rgb * uWash * e * on * ${f(gain)}; }`);
    };
    m.customProgramCacheKey = () => name; W.airy(m); const air = m.onBeforeCompile;
    m.onBeforeCompile = (s, r) => { air.call(m, s, r); s.fragmentShader = s.fragmentShader.replace('airNear();', '(bAO > 0.0 ? bAO : airNear());'); }; return m;
  }, l = surf('leather');
  return [make('bosswood', 1, [0.16, 0.006, 0.03], 0.35, 0, { roughness: 0.42, map: surf('walnut').map }), make('bosshide', 0.35, [0.2, -0.012, 0.024], 0, 0.5, { roughness: 0.42, bumpMap: l.bumpMap, bumpScale: l.bumpScale }), u.uWash.value];
}
// 纸上的字：全是看不清内容的排版块
const printTex = () => canvasTex(1024, 1024, (g, w, h) => {
  const r = rng(23), bar = (x, y, l, t, c) => { g.fillStyle = c; g.fillRect(x, y, l, t); }, line = (x, y, l, c = '#8C90A3') => { let q = x; while (q < x + l - 14) { const s = min(12 + r() * 44, x + l - q); bar(q, y, s, 5, c); q += s + 7; } };
  g.fillStyle = '#FFFEFA'; g.fillRect(0, 0, w, h);
  bar(40, 44, 210, 18, C.ink); bar(40, 76, 130, 8, '#B9BCC9'); for (let i = 0; i < 9; i++) line(40, 112 + i * 17, i % 4 === 3 ? 190 : 280); [0.5, 0.75, 0.6, 1, 0.82].forEach((k, i) => bar(52 + i * 52, 400 - 100 * k, 30, 100 * k, i === 3 ? '#FC8416' : '#D9C6AE')); bar(40, 402, 280, 3, C.slate); for (let i = 0; i < 4; i++) line(40, 424 + i * 17, 280);      // 左上：正文加柱图 360×512
  bar(400, 44, 150, 14, C.ink); for (let i = 0; i < 11; i++) { if (!(i % 2)) bar(396, 78 + i * 24, 290, 24, '#F6EEE2'); line(404, 88 + i * 24, 90); line(510, 88 + i * 24, 60); bar(620, 87 + i * 24, 20 + r() * 50, 7, i === 4 ? '#FC8416' : '#C2B59F'); } g.globalAlpha = 0.5; bar(400, 178, 176, 16, '#FFD92B'); g.globalAlpha = 1; for (let i = 0; i < 6; i++) line(400, 372 + i * 17, 280);      // 右边一页：表格 360×512
  const pen = (x, y, l, c) => { g.strokeStyle = c; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); for (let q = x; q < x + l; q += 7) g.lineTo(q, y + (r() - 0.5) * 11); g.stroke(); };
  g.fillStyle = '#FFFCF3'; g.fillRect(0, 512, 360, 512); g.fillStyle = '#E3E8F2'; for (let y = 580; y < 1010; y += 34) g.fillRect(0, y, 360, 2); bar(52, 512, 2, 512, '#F3B8B0'); for (let i = 0; i < 9; i++) { pen(96, 568 + i * 34, 110 + r() * 120, '#3B4A7A'); g.strokeStyle = C.slate; g.lineWidth = 2.5; g.strokeRect(66, 558 + i * 34, 15, 15); if (i < 6) { g.strokeStyle = '#FC8416'; g.lineWidth = 4; g.beginPath(); g.moveTo(68, 564 + i * 34); g.lineTo(74, 572 + i * 34); g.lineTo(88, 552 + i * 34); g.stroke(); } }      // 左下：手写便签
  ['#FFE27A', '#FFC3D4', '#BFE6D3', '#FFD0A6'].forEach((c, i) => { const x = 380 + (i % 2) * 170, y = 530 + (i >> 1) * 170; g.fillStyle = c; g.fillRect(x, y, 160, 160); for (let k = 0; k < 3 + i % 2; k++) pen(x + 20, y + 42 + k * 28, 70 + r() * 50, '#4A4F6B'); });      // 四张便利贴
});

export async function init() {
  Object.assign(C, W.layout.finish);
  const b = W.layout.boss, y0 = b.lift, Y = y0 + b.h, r0 = b.r - b.deep, r1 = b.r, half = rad(b.arc / 2), under = Y - 0.045, R = rng(41);
  const root = group(W.scene, b.x, 0, b.z, b.ry, 'boss'), k = new Kit(root), [wood, hide, wash] = makeLit(b, Y, y0);
  const warm = W.airy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, emissive: '#FFC088' })), print = W.airy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, map: printTex().tex }));
  const shade = (c, j = 0.1) => '#' + new THREE.Color(c).multiplyScalar(1 - j / 2 + R() * j).getHexString();                       // 同一种木头，每块深浅差一点点
  const wd = (K, g, c, x = 0, y = 0, z = 0, o = {}) => K.put(vein(g, o.grain), c, x, y, z, { ...o, m: wood }), wbox = (K, w, h, d, c, x, y, z, o = {}) => wd(K, new RoundedBoxGeometry(w, h, d, 1, o.r ?? 0.003), c, x, y, z, o);
  const arc = (a, c, r, h, col, y, o = {}) => k.put(slabGeo(arcPts(a, c, -r, r, o.c ?? 0, o.n), h, o.bev), col, 0, y, 0, o);

  // ---- 矮圆台：同心弧拼板，外圈一道收口，踏步下面退进去藏一条很淡的灯 ----
  const P = b.plat, rim = P - 0.09;
  k.put(new THREE.CircleGeometry(rim + 0.01, 64).rotateX(-PI / 2), '#3E2A1E', 0, y0 - 0.004, 0, { m: 'matte', cast: false });
  for (let i = 0; i < 12; i++) wd(k, plank(0.012, 0.27, i * TAU / 12 + 0.004, (i + 1) * TAU / 12 - 0.004), shade(tone(i % 2 ? 0.93 : 1.05), 0.06), 0, y0, 0);
  const rows = Math.round((rim - 0.275) / 0.115), step = (rim - 0.275) / rows;
  for (let i = 0; i < rows; i++) { const a = 0.275 + i * step, m = a + step / 2, n = max(6, Math.round(TAU * m / 0.74)), s = R() * TAU; for (let j = 0; j < n; j++) k.put(plank(a, a + step - 0.0022, s + j * TAU / n, s + (j + 1) * TAU / n - 0.0022 / m), shade(C.wood, 0.2), 0, y0, 0, { m: wood }); }
  const nose = [[rim, 0], [P - 0.007, 0], [P - 0.002, -0.003], [P, -0.009], [P, -0.024], [P - 0.004, -0.03], [P - 0.014, -0.03], [P - 0.014, -(y0 - 0.034)], [P - 0.03, -(y0 - 0.034)], [P - 0.03, -(y0 - 0.002)]].reverse();
  const lathe = toCreasedNormals(new THREE.LatheGeometry(nose.map(p => new THREE.Vector2(p[0], p[1])), 96), 0.5); lathe.deleteAttribute('uv'); wd(k, lathe, tone(0.886), 0, y0, 0, { grain: 'x' });
  k.put(new THREE.CylinderGeometry(P - 0.027, P - 0.027, 0.012, 96, 1, true), '#FFF3E2', 0, 0.022, 0, { m: warm, cast: false });

  // ---- 环形大桌 ----
  arc(r0, r1, half, 0.045, C.stone, under, { m: 'stone', bev: 0.004, c: 0.035, n: 96 });
  // 木身分段：朝访客的正中是一段凹进去的平整皮面，两边各一段竖木条，有起有止，再往外是光面。
  // 一头的石台面折下来当侧板，另一头是抽屉柜。u 是从石侧板那头量的方位（正数往石侧板去），左右镜像的布局乘上 tip 就对了。
  // 石侧板放首页看得见的那头；首页正对着桌子时两头都看不见，就放朝小助手那头，走过去第一眼是它
  const [hx, , hz] = W.layout.cams.board.pos, seen = angDelta(b.ry, Math.atan2(hx - b.x, hz - b.z)), tip = sign(abs(seen) < 0.17 ? b.team : seen) || 1;
  const inset = (d, r) => half - d / r, back = r1 - 0.117, face = back + 0.03, high = under - 0.026, low = y0 + 0.072;      // back 底板外皮，face 木身最凸处；high 以上留一道暗缝，石台面像浮着
  const seg = (a, c, u0, u1, h, col, y, o = {}) => { const p = u0 * tip, q = u1 * tip, g = slabGeo(arcPts(a, c, min(p, q), max(p, q), 0, o.n ?? max(4, Math.ceil(abs(u1 - u0) / 0.035))), h, o.bev); k.put(o.m ? g : lap(g, c, o.lap), col, 0, y, 0, { m: wood, ...o }); };
  const u0 = -inset(0.03, back), u1 = inset(0.03, back), fold = half - 0.4 / r1, um = rad(b.talk) * tip, uw = 0.7 / face, run = 0.95 / face;
  const leaves = (r, a, c, col, y, h) => { const n = max(2, Math.round((c - a) * r / 0.36 / 2) * 2), w = (c - a) / n, s = { a: ++seed * 0.377 % 1, b: seed * 0.613 % 1 }; for (let i = 0; i < n; i++) { const p = a + w * i; seg(r - 0.018, r, p, p + w, h, col, y, { bev: 0.0012, lap: { ...s, t0: (i % 2 ? p + w : p) * tip, dir: i % 2 ? -1 : 1 } }); } };
  const stile = u => k.at(0, 0, 0, u * tip, () => wbox(k, 0.03, high - low - 0.03, 0.08, tone(0.92), 0, (high + low) / 2 + 0.002, face - 0.0395, { grain: 'y', r: 0.003 }));
  const sh = high - 0.014 - (low + 0.018), edge = 0.015 / face;
  const slats = (a, c) => { const n = Math.round((c - a - edge * 2) * back / 0.041), w = (c - a - edge * 2) / n; seg(back - 0.018, back, a, c, high - low, tone(0.886), low); for (let i = 0; i < n; i++) k.put(upright(rib(0.027, 0.03, sh)), shade(tone(0.86), 0.08), sin((a + edge + w * (i + 0.5)) * tip) * back, low + 0.018, cos((a + edge + w * (i + 0.5)) * tip) * back, { m: wood, ry: (a + edge + w * (i + 0.5)) * tip }); };
  const flank = (from, to) => { const d = sign(to - from), rest = abs(to - from) - run > 0.25, end = rest ? from + run * d : to; slats(min(from, end), max(from, end)); stile(from); if (rest) { stile(end); leaves(face - 0.004, min(end, to), max(end, to), tone(0.84), low + 0.016, high - low - 0.028); seg(back - 0.03, back - 0.012, min(end, to), max(end, to), high - low, tone(0.886), low); } };
  const pads = () => {                                                      // 凹板：三条横着的皮软包，跟两边的竖木条一横一竖。缝两边各走一行同色针脚，走近才看得见
    const n = 3, R = back - 0.012, base = low + 0.019, h = (high - 0.015 - base) / n, a = um * tip - uw + 0.0155 / R, c = cushion(R, a, a + uw * 2 - 0.031 / R, h), st = new THREE.PlaneGeometry(0.0054, 0.0013), sewn = '#' + new THREE.Color(C.hide).lerp(new THREE.Color(C.thread), 0.17).getHexString(); seg(back - 0.048, back - 0.016, um - uw, um + uw, high - low, tone(0.6), low);
    for (let j = 0; j < n; j++) { k.put(c.g, C.hide, 0, base + h * j, 0, { m: hide }); for (const y of [j && 0.034, j < n - 1 && h - 0.034]) if (y) for (let s = 0.034; s < c.w - 0.034; s += 0.0088) { const u = a + s / R, r = R + c.high(s, y) + 0.0007; k.put(st, sewn, sin(u) * r, base + h * j + y, cos(u) * r, { m: hide, ry: u }); } }
  };
  flank(um - uw, u0); flank(um + uw, u1); pads();
  seg(back - 0.045, face, u0, u1, 0.018, tone(0.84), low, { lap: { flow: true } }); seg(back - 0.045, face, u0, u1, 0.014, tone(0.84), high - 0.014, { lap: { flow: true } });      // 上下两道横档，把凹板框住
  seg(face - 0.004, face + 0.003, u0, u1, 0.006, C.gold, low + 0.006, { m: 'satin' });                    // 全桌只有这一条金线：嵌在下横档上，比木条最凸处还多出 3 毫米，从哪看都不断
  seg(back - 0.02, back - 0.008, u0, u1, 0.03, '#43332A', high - 0.002, { m: 'matte', cast: false });      // 暗缝里面
  {                                                                         // 石侧板：外形跟台面那头的圆角对齐，拐到正面 40 厘米，厚 45 毫米
    const o = [], P = (u, r) => o.push([sin(u * tip) * r, cos(u * tip) * r]), c = 0.035, t = 0.045, n = 10;
    for (let i = 0; i <= n; i++) P(fold + (half - c / r1 - fold) * i / n, r1); for (let i = 1; i <= 5; i++) { const q = i / 5 * PI / 2, r = r1 - c + c * cos(q); P(half - c / r * (1 - sin(q)), r); }
    for (let i = 0; i <= 5; i++) { const q = (1 - i / 5) * PI / 2, r = r0 + c - c * cos(q); P(half - c / r * (1 - sin(q)), r); } P(half - Math.asin(t / r0), r0);
    for (let i = 0; i <= n; i++) P(half - Math.asin(t / (r1 - t)) + (fold - half + Math.asin(t / (r1 - t))) * i / n, r1 - t);
    k.put(slabGeo(o, under + 0.006 - y0, 0.004), C.stone, 0, y0 + 0.002, 0, { m: 'stone' });               // 顶上 4 毫米埋进台面的倒角里，接缝看不见
  }
  for (const r of [r1 - 0.146, r1 - 0.17]) arc(r, r + 0.012, inset(0.06, r1), 0.074, '#6E5848', y0, { m: 'matte' });      // 踢脚退进去。要两层：影子是按板子背面算的，只有一层的话，紧贴板子里侧会漏一条亮线
  seg(back - 0.047, back - 0.039, u0, u1, high - low, tone(0.72), low);                                     // 木身里侧再衬一层板，道理一样，也把横档上那圈小台阶盖住
  arc(r1 - 0.058, r1 - 0.046, inset(0.06, r1), 0.005, '#FFF3E2', under - 0.005, { m: warm, cast: false }); arc(r1 - 0.131, r1 - 0.119, inset(0.06, r1), 0.006, '#FFF3E2', y0 + 0.065, { m: warm, cast: false });
  // 抽屉矮柜，在石侧板的另一头
  const cw = 0.42, box0 = r0 + 0.07, ca = cw / box0;
  {
    const s = -tip, at = (a0, a1) => s > 0 ? [half - a1, half - a0] : [-half + a0, -half + a1], fan = (a, c, e0, e1, h, col, y, o = {}) => { const g = slabGeo(arcPts(a, c, ...at(e0, e1), 0, 10), h, o.bev); o.m ? k.put(g, col, 0, y, 0, o) : wd(k, g, col, 0, y, 0, o); }, e = 0.034 / box0;
    fan(box0 + 0.02, back - 0.018, e, ca, under - y0 - 0.082, tone(0.886), y0 + 0.06, { grain: 'y' }); fan(box0 + 0.05, back - 0.05, e + 0.02, ca - 0.03, 0.06, '#6E5848', y0, { m: 'matte' });
    const H = under - y0 - 0.082, hs = [0.15, 0.2, H - 0.35 - 0.0075]; let y = y0 + 0.06 + H;
    for (const h of hs) { y -= h; fan(box0, box0 + 0.019, e, ca, h - 0.0035, shade(C.wood, 0.06), y, { bev: 0.0016 }); const [m0, m1] = at(e, ca), m = (m0 + m1) / 2, hy = y + h - 0.034, rr = box0 - 0.02, w = 0.075 / rr; k.tube(Array.from({ length: 5 }, (_, i) => { const a = m - w + w * 2 * i / 4; return [sin(a) * rr, hy, cos(a) * rr]; }), 0.0042, C.gold, { m: 'satin', len: 8, n: 7 }); for (const q of [-0.8, 0.8]) k.cyl(0.0032, 0.0032, 0.022, C.gold, sin(m + w * q) * (rr + 0.011), hy, cos(m + w * q) * (rr + 0.011), { m: 'satin', n: 7, rx: PI / 2, ry: m }); y -= 0.0035; }
    k.at(0, 0, 0, s * half, () => { const z0 = box0 - 0.012, z1 = r1 - 0.086; wbox(k, 0.022, under - y0 - 0.02, z1 - z0, tone(0.96), -s * 0.029, y0 + (under - y0 - 0.02) / 2 + 0.002, (z0 + z1) / 2, { grain: 'y', r: 0.004 }); });     // 收口的侧板，纹路竖着走
  }
  // 台下：托住台面的扁钢、走线槽和收成一束的线。中间全空着，膝盖不顶
  for (const a of [-0.62, -0.2, 0.2, 0.62]) k.at(0, 0, 0, a * half, () => { k.box(0.045, 0.01, 0.5, '#8F7A66', 0, under - 0.006, r1 - 0.39, { m: 'satin', r: 0.002 }); k.box(0.045, 0.16, 0.008, '#8F7A66', 0, under - 0.08, back - 0.052, { m: 'satin', r: 0.002 }); });
  arc(r1 - 0.27, r1 - 0.17, half * 0.6, 0.003, '#8F7A66', under - 0.12, { m: 'satin' }); arc(r1 - 0.272, r1 - 0.268, half * 0.6, 0.035, '#8F7A66', under - 0.12, { m: 'satin' });
  k.at(0, 0, 0, half * 0.6, () => k.tube([[0, under - 0.1, r1 - 0.2], [0.004, under - 0.3, r1 - 0.19], [-0.004, y0 + 0.2, r1 - 0.2], [0, y0 + 0.01, r1 - 0.24]], 0.013, '#A99782', { m: 'matte', len: 14 }));

  // ---- 台上怎么摆：m 是看资料那一侧的方向，左右镜像的布局靠它翻过来 ----
  const m = sign(b.read - b.talk) || 1, wide = s => deg((s.w / 2 + 0.03) / (r1 - 0.24)), byRead = [...b.screens].sort((p, q) => (q.a - p.a) * m), sR = byRead[0], sW = byRead.at(-1), end = b.arc / 2 - 9;
  const past = (s, dir) => dir * min(end, dir * s.a + wide(s) + 8);        // 某块屏外侧再让开几度
  // 每件东西先说想放哪（方位角、离环心），再按占地大小从那里往两边找最近的空位：四版的屏幕和坐向差得很远，写死会叠到一起。
  // 高过 9 cm 的不站在屏幕前后；高过 15 cm 的（纸堆、台灯、绿植）还要避开她脸朝玩家的那一片
  const busy = [], box = (a, r, w, d, turn = 0, tx = 0, tz = 0) => { const t = rad(a) + turn, x = sin(rad(a)) * r + cos(rad(a)) * tx + sin(rad(a)) * tz, z = cos(rad(a)) * r - sin(rad(a)) * tx + cos(rad(a)) * tz; return { x, z, u: [[cos(t), -sin(t)], [sin(t), cos(t)]], h: [w / 2 + 0.006, d / 2 + 0.006] }; };
  const apart = (p, q) => [...p.u, ...q.u].some(n => { const far = o => o.h[0] * abs(o.u[0][0] * n[0] + o.u[0][1] * n[1]) + o.h[1] * abs(o.u[1][0] * n[0] + o.u[1][1] * n[1]); return abs((p.x - q.x) * n[0] + (p.z - q.z) * n[1]) > far(p) + far(q); });
  const find = (a, r, w, d, h, turn = 0, more = []) => {
    const span = r => deg((w / 2) / r), ok = (A, r) => abs(A) + span(r - d / 2) + 1.5 < b.arc / 2 && (h <= 0.09 || b.screens.every(s => abs(A - s.a) > wide(s) + span(r))) && (h <= 0.15 || abs(A - b.talk) > 38 + span(r)) && busy.every(q => apart(q, box(A, r, w, d, turn)));
    for (let i = 0; i < 200; i++) for (const s of i ? [1, -1] : [1]) for (const q of [r, ...more]) if (ok(a + s * i, q)) { busy.push(box(a + s * i, q, w, d, turn)); return [a + s * i, q]; } return null;
  };
  for (const s of b.screens) busy.push(box(s.a, r1 - 0.188, 0.26, 0.18), box(s.a, r1 - 0.24, 0.18, 0.07, 0, -0.25, 0.1));
  // 台子正面靠外那一道留给输出内容，五件一排。先占住，别的摆件自己让开
  const GOODS = { a: b.talk, half: 23, r: r1 - 0.215, y: Y + 0.0022, face: r1 - 0.088, low: (low + high) / 2 + 0.002, pos: v3(b.at(b.talk, r1 - 0.2).x, Y + 0.06, b.at(b.talk, r1 - 0.2).z) }; for (let i = -2; i <= 2; i++) busy.push(box(b.talk + i * 9.2, r1 - 0.165, 0.26, 0.25));
  // 键盘右手边是鼠标和手机，左手边是茶杯，跟着她的手，不随布局翻。先放手要碰的，再放别的
  const SPOT = {}, lay = (n, ...o) => { SPOT[n] = find(...o); };
  lay('keys', b.work, r0 + 0.2, 0.37, 0.135, 0); lay('mouse', b.work - 13.5, r0 + 0.19, 0.066, 0.108, 0, 0.12); lay('cup', b.work + 18, r0 + 0.16, 0.142, 0.142, 0); lay('phone', b.work - 20.5, r0 + 0.23, 0.086, 0.154, 0, -0.16); lay('doc', b.read + m, r0 + 0.2, 0.45, 0.314, 0, 0.05);
  lay('stack', past(sR, m), r0 + 0.3, 0.25, 0.335, 0.3, 0.05); lay('tray', b.read - 14 * m, r1 - 0.225, 0.262, 0.336, 0.12, 0.07); lay('files', (b.work + b.talk) / 2, r1 - 0.235, 0.236, 0.314, 0.118, -0.1 * m); lay('pad', b.talk + 13 * m, r0 + 0.29, 0.154, 0.214, 0, -0.14 * m, [r0 + 0.17, r1 - 0.19]);
  lay('lamp', past(sW, -m), r1 - 0.2, 0.18, 0.18, 0.3); lay('plant', m * end, r1 - 0.24, 0.2, 0.2, 0.3, -0.2 * m); lay('pens', b.work - 18 * m, r1 - 0.19, 0.076, 0.076, 0.15); lay('notes', b.talk + 2.5 * m, r1 - 0.2, 0.079, 0.079, 0, 0.3); lay('plate', -m * end, r0 + 0.3, 0.25, 0.16, 0, 0.12 * m, [r1 - 0.2]);
  // 手和别的模块要用的几处一定得有着落
  const DEF = { mouse: [b.work - 13.5, r0 + 0.19], cup: [b.work + 18, r0 + 0.16], keys: [b.work, r0 + 0.2], phone: [b.work - 20.5, r0 + 0.23], doc: [b.read, r0 + 0.2], stack: [m * end, r0 + 0.3], tray: [b.read - 14 * m, r1 - 0.225], pad: [b.talk + 13 * m, r0 + 0.29], lamp: [-m * end, r1 - 0.2] }; for (const n in DEF) SPOT[n] ??= DEF[n];
  const pts = [b.work, b.talk, b.read], sa = min(...pts) - 25, sb = max(...pts) + 25, onSkin = (a, r) => r < r0 + 0.385 && a > sa && a < sb, marks = [];
  // 放一件东西：局部 +z 朝外（离她远的那边），+x 是她的左手。foot 是底下那圈软影子 [宽, 深, 圆?]
  const on = (a, r, turn, fn, foot) => { const x = sin(rad(a)) * r, z = cos(rad(a)) * r; k.at(x, Y + (onSkin(a, r) ? 0.002 : 0), z, rad(a) + turn, fn); if (foot) marks.push([x, z, rad(a) + turn, ...foot]); };
  const put = (n, turn, fn, foot) => SPOT[n] && on(...SPOT[n], turn, fn, foot), sheet = (u, v, w, h, sw, sd, x, y, z, ry = 0) => k.decal(print, [u / 1024, 1 - (v + h) / 1024, (u + w) / 1024, 1 - v / 1024], sw, sd, x, y, z, { rx: -PI / 2, ry: PI + ry });

  // 皮垫：嵌在内圈，沿边一道缝线
  k.put(slabGeo(arcPts(r0 + 0.028, r0 + 0.388, rad(sa), rad(sb), 0.022, 64), 0.006, 0.0012), C.tan, 0, Y - 0.004, 0, { m: 'leather', cast: false });
  const st = new THREE.PlaneGeometry(0.0062, 0.0013).rotateX(-PI / 2); for (const [r, d] of [[r0 + 0.036, 0], [r0 + 0.38, 0]]) for (let a = rad(sa) + 0.022; a < rad(sb) - 0.022; a += 0.0105 / r) k.put(st, C.thread, sin(a) * r, Y + 0.0024 + d, cos(a) * r, { m: 'paper', ry: a, cast: false });
  for (const a of [sa, sb]) for (let r = r0 + 0.062; r < r0 + 0.36; r += 0.0105) { const t = rad(a) + (a === sa ? 1 : -1) * 0.008 / r; k.put(st, C.thread, sin(t) * r, Y + 0.0024, cos(t) * r, { m: 'paper', ry: t + PI / 2, cast: false }); }

  // 放输出内容的那道皮垫：同一块皮，嵌在台沿里头
  { const a0 = rad(b.talk - GOODS.half - 0.7), a1 = rad(b.talk + GOODS.half + 0.7), g0 = r1 - 0.285, g1 = r1 - 0.045; k.put(slabGeo(arcPts(g0, g1, a0, a1, 0.022, 48), 0.006, 0.0012), C.tan, 0, Y - 0.004, 0, { m: 'leather', cast: false });
    for (const r of [g0 + 0.008, g1 - 0.008]) for (let a = a0 + 0.022; a < a1 - 0.022; a += 0.0105 / r) k.put(st, C.thread, sin(a) * r, Y + 0.0024, cos(a) * r, { m: 'paper', ry: a, cast: false });
    for (const [a, s] of [[a0, 1], [a1, -1]]) for (let r = g0 + 0.034; r < g1 - 0.03; r += 0.0105) { const t = a + s * 0.008 / r; k.put(st, C.thread, sin(t) * r, Y + 0.0024, cos(t) * r, { m: 'paper', ry: t + PI / 2, cast: false }); } }
  // 两块屏：薄边框、扁钢立柱、圆角底座。画面由 screens.js 贴上去，这里先放一块黑着的玻璃
  const screens = b.screens.map((s, i) => {
    const a = rad(s.a), rr = r1 - 0.24, h = s.h ?? s.w * 0.52, cy = 0.09 + h / 2;
    k.at(sin(a) * rr, Y, cos(a) * rr, a + PI, () => {
      k.plate(s.w + 0.014, h + 0.014, 0.012, 0.008, '#343B54', 0, cy, 0.005, { m: 'satin', bev: 0.0015 }); k.box(s.w - 0.002, h - 0.002, 0.001, '#20263F', 0, cy, 0.0108, { m: 'gloss', r: 0 }); k.box(0.016, 0.0035, 0.004, '#C9CED6', 0, 0.0855, 0.0085, { m: 'satin', r: 0.001 });
      k.plate(s.w + 0.006, h + 0.006, 0.012, 0.01, C.white, 0, cy, -0.006, { m: 'satin', bev: 0.004 }); k.plate(s.w * 0.62, h * 0.56, 0.02, 0.03, C.white, 0, cy - 0.02, -0.019, { m: 'satin', bev: 0.007 });
      for (let q = -7; q <= 7; q++) k.box(0.012, 0.003, 0.002, '#B9BDC6', q * 0.02, cy + h * 0.2, -0.0288, { m: 'satin', r: 0 });
      k.put(sweep([[0, 0.008, -0.075], [0, 0.07, -0.062], [0, 0.16, -0.05], [0, cy, -0.042]], 0.052, 0.011, { n: 12 }), C.alu, 0, 0, 0, { m: 'metal' }); k.box(0.09, 0.09, 0.014, C.alu, 0, cy, -0.034, { m: 'metal', r: 0.004 });
      k.top(0.25, 0.17, 0.008, 0.03, C.alu, 0, 0.0045, -0.052, { m: 'metal', bev: 0.002 });
      k.tube([[0.03, cy - 0.07, -0.032], [0.035, 0.1, -0.06], [0.05, 0.02, -0.12], [0.13, 0.004, -0.135], [0.2, 0.003, -0.105]], 0.0032, '#E9E6DF', { m: 'matte', len: 22 }); k.top(0.17, 0.06, 0.004, 0.01, C.alu, 0.25, 0.002, -0.1, { m: 'metal', bev: 0.001 }); k.box(0.12, 0.0012, 0.004, C.slate, 0.25, 0.0042, -0.082, { m: 'satin', r: 0 });
      if (i === b.screens.indexOf(sR)) { k.decal(print, [380 / 1024, 1 - 690 / 1024, 540 / 1024, 1 - 530 / 1024], 0.05, 0.05, -s.w / 2 + 0.05, 0.064, 0.0132, { rz: 0.06, rx: -0.12 }); k.decal(print, [550 / 1024, 1 - 690 / 1024, 710 / 1024, 1 - 530 / 1024], 0.05, 0.05, -s.w / 2 + 0.108, 0.062, 0.0132, { rz: -0.04, rx: -0.12 }); }
    }); marks.push([sin(a) * (rr + 0.052), cos(a) * (rr + 0.052), a, 0.25, 0.17]);
    const wa = b.ry + a, q = rr - 0.013; return { x: b.x + sin(wa) * q, y: Y + cy, z: b.z + cos(wa) * q, ry: wa + PI, w: s.w, h };
  });

  // 键盘（18 个键宽，左边从 +x 开始）、鼠标
  put('keys', 0, () => k.at(0, 0.0125, 0, 0, () => {
    k.box(0.362, 0.013, 0.128, C.white, 0, 0, 0, { m: 'satin', r: 0.005, seg: 2 }); k.box(0.35, 0.002, 0.117, '#CFC4B2', 0, 0.006, 0, { m: 'satin', r: 0 }); const one = Array(20).fill(1);
    [[...one.slice(0, 15)], [...one.slice(0, 13), 2], [1.5, ...one.slice(0, 12), 1.5], [1.75, ...one.slice(0, 11), 2.25], [2.25, ...one.slice(0, 10), 2.75], [1.25, 1.25, 1.25, 6.25, 1.25, 1.25, 1.25, 1.25]].forEach((row, j) => {
      const z = 0.0475 - j * 0.019; let x = 0.174; const key = (w, c) => { const d = w * 0.019; k.put(keycap(d - 0.0016, 0.0174, 0.0085), c, x - d / 2, 0.0105, z, { m: 'satin', cast: false }); x -= d; };
      row.forEach((w, i) => key(w, (j === 0 && i === 0) || (j === 3 && i === 12) ? 'orange' : w > 6 ? 'apricot' : w > 1 || j === 0 ? '#E8DBC6' : '#FFFDF8')); x -= 0.0065; for (let i = 0; i < 3; i++) if (j < 3 || j === 5 || (j === 4 && i === 1)) key(1, '#E8DBC6'); else x -= 0.019;
    });
  }, { rx: -0.06 }), [0.36, 0.13]);
  put('mouse', 0.12, () => { k.put(pillow(0.062, 0.036, 0.106, { e1: 0.8, e2: 0.85, nu: 36, nv: 16, map: (x, y, z) => [x, y < 0 ? y * 0.4 : y * (1 - z * 2.4), z] }), C.white, 0, 0.009, 0, { m: 'satin' }); k.cyl(0.0085, 0.0085, 0.0055, C.slate, 0, 0.0182, 0.03, { m: 'satin', rz: PI / 2, n: 18 }); }, [0.058, 0.1, 1]);

  // 手机：单独一件，她拿得起来，扣着一根橙色小挂绳。原点在机身中心，屏幕朝上；lit(0..1) 点亮屏幕
  const [ha, hr] = SPOT.phone, hp = b.at(ha, hr), phone = group(W.scene, hp.x, Y + 0.0065, hp.z, b.ry + rad(ha) - 0.16, 'bossphone'), glass = W.airy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, emissive: '#CFE2FF', emissiveIntensity: 0 })), ph = new Kit(phone);
  ph.plate(0.074, 0.152, 0.0082, 0.012, C.cream, 0, 0, 0, { m: 'satin', rx: PI / 2, bev: 0.002 }); ph.box(0.026, 0.003, 0.026, '#D9CDBA', 0.018, -0.0042, 0.054, { m: 'satin', r: 0.0014 }); ph.top(0.069, 0.147, 0.0008, 0.01, '#1F2540', 0, 0.0044, 0, { m: glass, bev: 0, cast: false });
  ph.done(); { const e = ha > b.work ? -1 : 1, s = phone.userData.strap = group(phone, e * 0.03, 0, -0.074, 0, 'bossstrap'), kt = new Kit(s); kt.tube([[0, 0, 0], [e * 0.01, -0.0015, -0.021], [e * -0.002, -0.0015, -0.038], [e * 0.015, -0.0015, -0.054]], 0.0014, 'orange', { m: 'satin', len: 16, n: 5 }); kt.ball(0.007, 'apricot', e * 0.019, 0.002, -0.059, { m: 'satin', n: 10 }); kt.done(); s.userData.end = new THREE.Vector3(e * 0.019, 0.002, -0.059); }      // 挂绳单独一件，扣在离手远的那个角上：拿起来时它自己垂下去（在 carry.js 里），不从手腕里穿
  phone.userData.lit = v => { glass.emissiveIntensity = 0.55 * v; };
  const phoneY = phone.position.y, phoneShade = contact(root, 0.074, 0.152, { soft: 0.014, a: 0.3, x: sin(rad(ha)) * hr, z: cos(rad(ha)) * hr, y: Y + 0.0032, round: 0.012 }); phoneShade.rotation.z = rad(ha) - 0.16;

  // 便签本、笔、一沓便利贴
  const penAt = (c, tip, x, y, z, ry, l = 0.138) => k.at(x, y, z, ry, () => { k.cyl(0.0045, 0.0045, l * 0.66, c, 0, 0, l * 0.1, { m: 'gloss', rx: PI / 2, n: 10 }); k.cyl(0.0012, 0.0043, l * 0.13, tip, 0, 0, -l * 0.295, { m: 'metal', rx: -PI / 2, n: 10 }); k.cyl(0.0047, 0.0047, 0.005, tip, 0, 0, 0, { m: 'metal', rx: PI / 2, n: 10 }); k.box(0.0022, 0.0015, 0.036, tip, 0, 0.0058, l * 0.28, { m: 'metal', r: 0 }); });
  put('pad', -0.14 * m, () => { k.box(0.15, 0.009, 0.208, '#F4EBDC', 0, 0.0055, 0, { m: 'paper', r: 0.002 }); k.box(0.154, 0.002, 0.212, C.slate, 0, 0.001, 0, { m: 'satin', r: 0 }); sheet(0, 512, 360, 512, 0.148, 0.205, 0, 0.0103, 0); for (let i = 0; i < 13; i++) k.ring(0.0055, 0.0009, C.alu, -0.066 + i * 0.011, 0.007, 0.103, { m: 'metal', ry: PI / 2, n: 10, k: 4 }); penAt(C.ink, C.gold, 0.03 * m, 0.0148, -0.03, 0.9 * m); }, [0.152, 0.21]);
  put('notes', 0.3, () => { ['#FFC3D4', '#FFE27A'].forEach((c, i) => k.box(0.076, 0.012, 0.076, c, i * 0.002, 0.006 + i * 0.012, 0, { m: 'paper', r: 0.0015, ry: i * 0.08 })); sheet(380, 530, 160, 160, 0.074, 0.074, 0.002, 0.0246, 0, 0.08); }, [0.077, 0.077]);

  // 摊开的资料夹：正对着"看资料"的方向
  put('doc', 0.05, () => {
    for (const s of [-1, 1]) { k.box(0.224, 0.0024, 0.312, '#6B7690', s * 0.113, 0.0015, 0, { m: 'satin', r: 0.001 }); for (let i = 0; i < 3; i++) k.box(0.206, 0.0014, 0.292, '#FBF6EC', s * 0.111, 0.0035 + i * 0.0015, 0, { m: 'paper', r: 0, ry: (R() - 0.5) * 0.03 }); }
    sheet(0, 0, 360, 512, 0.206, 0.292, 0.111, 0.0075, 0, 0.012); sheet(360, 0, 360, 512, 0.206, 0.292, -0.108, 0.0077, 0.004, -0.03); for (let i = 0; i < 3; i++) k.box(0.014, 0.0008, 0.022, ['#FF9F5C', '#8FCBB0', '#FFE27A'][i], -0.215, 0.0072, 0.08 - i * 0.045, { m: 'paper', r: 0 });
    penAt('#D9683C', C.alu, -0.09, 0.0125, -0.06, -0.5);
  }, [0.45, 0.312]);

  // 双层文件架：开口朝她，纸塞得有松有紧
  put('tray', 0.07, () => {
    [0.012, 0.074].forEach((y, t) => { k.box(0.236, 0.004, 0.318, C.white, 0, y, 0, { m: 'satin', r: 0.0015 }); for (const s of [-1, 1]) k.box(0.004, 0.024, 0.318, C.white, s * 0.118, y + 0.011, 0, { m: 'satin', r: 0.0015 }); k.box(0.236, 0.024, 0.004, C.white, 0, y + 0.011, 0.157, { m: 'satin', r: 0.0015 });
      let q = y + 0.002; for (let i = 0; i < (t ? 4 : 6); i++) { const h = 0.002 + R() * 0.005; k.box(0.21, h, 0.297, i === 2 ? '#FFD0A6' : i % 2 ? '#FFFDF8' : '#F6EFE2', (R() - 0.5) * 0.012, q + h / 2, -0.006 - R() * 0.014, { m: 'paper', r: 0, ry: (R() - 0.5) * 0.05 }); q += h + 0.0004; } if (t) sheet(0, 0, 360, 512, 0.21, 0.297, -0.002, q + 0.0006, -0.01, 0.03);
      for (let i = 0; i < 2 + t; i++) k.box(0.02, 0.0008, 0.014, ['#FF9F5C', '#A8C8E8', '#8FCBB0'][i], 0.06 - i * 0.045, q - 0.002, -0.166 - R() * 0.004, { m: 'paper', r: 0 }); });
    for (const x of [-1, 1]) for (const z of [-1, 1]) wbox(k, 0.012, 0.1, 0.012, C.wood, x * 0.125, 0.05, z * 0.13, { grain: 'y', r: 0.002 });
  }, [0.262, 0.32]);

  // 一摞文件，上面蹲着橙色小螃蟹玩偶，脸朝来的人
  put('files', -0.1 * m, () => {
    let y = 0; [['#C8CDD6', 0.012, 0.04], ['#E2B98C', 0.009, -0.07], ['#6B7690', 0.013, 0.03]].forEach(([c, h, ry]) => { k.at(0, y, 0, ry, () => { for (const q of [0.0012, h - 0.0012]) k.box(0.228, 0.0022, 0.306, c, 0, q, 0, { m: 'satin', r: 0.001 }); k.box(0.004, h, 0.306, c, 0.112, h / 2, 0, { m: 'satin', r: 0.0015 }); k.box(0.212, h - 0.005, 0.292, '#FBF6EC', -0.002, h / 2, 0, { m: 'paper', r: 0 }); k.box(0.012, 0.0008, 0.03, '#FFE27A', -0.114, h / 2, 0.06, { m: 'paper', r: 0 }); }); y += h + 0.0006; });
    k.at(-0.02, y, 0.03, 0.22 * m, () => {
      const O = '#E8987C', p = (w, h, d, c, x, yy, z, o = {}) => k.put(pillow(w, h, d, { e1: o.e ?? 0.6, e2: o.e ?? 0.6, nu: o.nu ?? 16, nv: 8 }), c, x, yy, z, { m: 'matte', ...o });
      p(0.092, 0.058, 0.058, O, 0, 0.041, 0, { e: 0.42, nu: 24 }); for (const s of [-1, 1]) { p(0.03, 0.02, 0.026, O, s * 0.054, 0.04, 0.004, { rz: s * 0.35 }); for (const x of [0.014, 0.034]) for (const z of [-0.014, 0.014]) p(0.013, 0.026, 0.013, '#DB876A', s * x, 0.011, z, { nu: 10 }); p(0.0085, 0.0165, 0.005, '#2A2140', s * 0.021, 0.047, 0.0285, { nu: 10, m: 'gloss' }); p(0.011, 0.006, 0.003, '#F7A58F', s * 0.034, 0.034, 0.0275, { nu: 8 }); p(0.017, 0.013, 0.009, C.ink, 0.026 + s * 0.0095, 0.0715, 0.006, { nu: 10, rz: s * 0.3 }); } p(0.007, 0.008, 0.01, '#3D4668', 0.026, 0.0715, 0.007, { nu: 8 });
    });
  }, [0.23, 0.31]);

  // 笔筒
  put('pens', 0, () => {
    k.lathe([[0, 0], [0.034, 0], [0.036, 0.002], [0.036, 0.09], [0.0345, 0.092], [0.032, 0.09], [0.032, 0.006], [0, 0.006]], C.tan, 0, 0, 0, { m: 'leather', n: 28 }); k.cyl(0.0364, 0.0364, 0.0014, C.thread, 0, 0.084, 0, { m: 'paper', n: 28, open: true, cast: false });
    [['#2B3350', 0.2, 0.14, 0], ['#F1E8DA', -0.17, 0.144, 1.1], ['#E0865A', 0.16, 0.138, 2.4], ['#8A5F42', -0.2, 0.135, 3.6], ['#8FA3BF', 0.13, 0.142, 5]].forEach(([c, t, h, a]) => k.at(cos(a) * 0.014, 0.006, sin(a) * 0.014, a, () => { k.cyl(0.0038, 0.0038, h - 0.01, c, t * h * 0.42, h / 2, 0, { m: 'gloss', n: 8, rz: -t }); k.cyl(0.0024, 0.0024, 0.006, C.alu, t * h * 0.9, h - 0.004, 0, { m: 'metal', n: 8, rz: -t }); }));
  }, [0.074, 0.074, 1]);

  // 大纸堆的位置（gear.js 按上下文往上堆），底下先垫一块皮和两张散页
  put('stack', 0.05, () => { k.top(0.25, 0.335, 0.003, 0.012, tone(0.9, C.tan), 0, 0.0015, 0, { m: 'leather', bev: 0.0008, cast: false }); k.box(0.204, 0.0012, 0.288, '#FBF6EC', 0.004, 0.0037, 0, { m: 'paper', r: 0, ry: 0.1 }); k.box(0.204, 0.0012, 0.288, '#FFFDF8', -0.003, 0.0049, 0.002, { m: 'paper', r: 0, ry: 0.04 }); }, [0.25, 0.335]);

  // 小台灯：胡桃木底、细杆、奶油色蘑菇罩
  put('lamp', 0, () => {
    k.put(upright(toCreasedNormals(new THREE.LatheGeometry([[0, 0], [0.058, 0], [0.06, 0.003], [0.06, 0.014], [0.056, 0.018], [0.012, 0.019], [0, 0.019]].map(p => new THREE.Vector2(...p)), 32), 0.6)), C.wood, 0, 0, 0, { m: wood });
    k.cyl(0.0055, 0.0055, 0.2, C.gold, 0, 0.115, 0, { m: 'satin', n: 12 }); k.cyl(0.011, 0.013, 0.012, C.gold, 0, 0.025, 0, { m: 'satin', n: 16 }); k.ball(0.007, C.gold, 0, 0.292, 0, { m: 'satin', n: 12 });
    k.lathe([[0.0, 0.205], [0.082, 0.205], [0.088, 0.207], [0.089, 0.212], [0.084, 0.236], [0.07, 0.262], [0.046, 0.28], [0.018, 0.287], [0, 0.288]], '#FFF1DC', 0, 0, 0, { m: warm, n: 36 });
  }, [0.12, 0.12, 1]);

  // 收口那头的小木盘：眼镜、发圈、几颗糖
  put('plate', 0.12 * m, () => {
    wd(k, new RoundedBoxGeometry(0.24, 0.006, 0.15, 1, 0.0028), '#9A6D4C', 0, 0.0035, 0); for (const s of [-1, 1]) { wbox(k, 0.24, 0.014, 0.006, '#80573C', 0, 0.007, s * 0.075, { r: 0.0025 }); wbox(k, 0.006, 0.014, 0.15, '#80573C', s * 0.12, 0.007, 0, { r: 0.0025, grain: 'z' }); }
    k.at(-0.035, 0.0075, -0.018, 0.25, () => { for (const s of [-1, 1]) { k.ring(0.021, 0.0011, C.gold, s * 0.027, 0.0215, 0, { m: 'metal', n: 28, k: 5, s: [1.08, 0.94, 1] }); k.tube([[s * 0.049, 0.027, 0], [s * 0.051, 0.027, 0.03], [s * 0.049, 0.024, 0.085], [s * 0.044, 0.008, 0.108]], 0.0011, C.gold, { m: 'metal', len: 14, n: 5 }); } k.tube([[-0.0065, 0.024, 0], [0, 0.027, -0.002], [0.0065, 0.024, 0]], 0.0011, C.gold, { m: 'metal', len: 6, n: 5 }); });
    k.ring(0.02, 0.0052, '#3A4268', 0.075, 0.012, -0.03, { m: 'matte', rx: PI / 2, n: 24, s: [1, 1.12, 1] }); [['#FC9A45', 0.062, 0.035, 0.4], ['#FFE27A', 0.09, 0.028, 1.7], ['#FFC3D4', 0.08, 0.052, 2.6]].forEach(([c, x, z, a]) => k.at(x, 0.013, z, a, () => { k.ball(0.0075, c, 0, 0, 0, { m: 'gloss', n: 10, s: [1.25, 0.85, 1] }); for (const s of [-1, 1]) k.cyl(0.0005, 0.007, 0.01, c, s * 0.0135, 0, 0, { m: 'gloss', n: 8, rz: s * PI / 2, s: [1, 1, 0.5] }); }));
  }, [0.246, 0.156]);

  // 另一头：两本书垫着一小盆绿植
  put('plant', -0.2 * m, () => {
    let y = 0; [['#EADFCB', 0.024, 0.06, 0.2, 0.145], ['#8B5A44', 0.019, -0.12, 0.185, 0.13]].forEach(([c, h, ry, w, d]) => { k.at(0, y, 0, ry, () => { for (const q of [0.0015, h - 0.0015]) k.box(w, 0.003, d, c, 0, q, 0, { m: 'satin', r: 0.001 }); k.box(w, h, 0.004, c, 0, h / 2, -d / 2, { m: 'satin', r: 0.0018 }); k.box(w - 0.008, h - 0.006, d - 0.006, '#F8F1E3', 0, h / 2, -0.001, { m: 'paper', r: 0 }); k.box(0.07, 0.006, 0.0008, C.thread, -0.02, h / 2, -d / 2 - 0.0022, { m: 'paper', r: 0 }); }); y += h; });
    k.at(0.01, y, 0, 0, () => {
      k.lathe([[0, 0.004], [0.05, 0.002], [0.054, 0.006], [0.054, 0.009], [0.036, 0.009], [0.04, 0.02], [0.048, 0.072], [0.05, 0.08], [0.0475, 0.082], [0.044, 0.078], [0.043, 0.07]], '#F6F0E6', 0, 0, 0, { m: 'gloss', n: 32 }); k.cyl(0.043, 0.043, 0.002, '#6B4A38', 0, 0.071, 0, { m: 'matte', n: 20 });
      for (let i = 0; i < 19; i++) {                                         // 圆叶子的镜面草：细柄从盆心散开，叶子像小伞一样顶在上面
        const a = i * 2.4 + R() * 0.5, t = (i + 1) / 19, l = 0.028 + t * 0.075, h = 0.175 - t * 0.075 + R() * 0.014, x = sin(a) * l, z = cos(a) * l, s = 0.021 + R() * 0.012;
        k.tube([[sin(a) * 0.008, 0.07, cos(a) * 0.008], [x * 0.4, 0.07 + (h - 0.07) * 0.6, z * 0.4], [x, h, z]], 0.0011, '#A9B87A', { m: 'leaf', len: 5, n: 4 });
        const g = new THREE.CircleGeometry(s, 14).rotateX(-PI / 2), q = g.attributes.position; for (let j = 0; j < q.count; j++) q.setY(j, -((q.getX(j) ** 2 + q.getZ(j) ** 2) / s) * 0.35); g.computeVertexNormals(); k.put(g, ['#5F9A5E', '#74AE6B', '#86BC76', '#4F8A57'][i % 4], x, h, z, { m: 'leaf', ry: a, rx: 0.25 + t * 0.55 });
      }
    });
  }, [0.2, 0.15]);

  // 茶杯：碟子留在桌上，杯子单独一件，她拿得起来。原点在杯底
  put('cup', 0, () => { k.lathe([[0, 0.003], [0.03, 0.002], [0.034, 0.004], [0.062, 0.01], [0.07, 0.0145], [0.0705, 0.016], [0.068, 0.0165], [0.05, 0.0105], [0.03, 0.0085], [0, 0.008]], '#FFFCF5', 0, 0, 0, { m: 'gloss', n: 40 }); k.ring(0.0695, 0.0008, C.tan, 0, 0.0165, 0, { m: 'gloss', rx: PI / 2, n: 40, k: 5 }); k.at(0.03, 0.0135, -0.043, 0.75, () => { k.put(pillow(0.02, 0.004, 0.03, { e1: 0.8, e2: 1, nu: 14, nv: 6 }), C.alu, 0, 0.001, 0.028, { m: 'metal' }); k.tube([[0, 0.001, 0.014], [0, 0.004, -0.02], [0, 0.007, -0.058]], 0.0018, C.alu, { m: 'metal', len: 8, n: 6 }); }); }, [0.12, 0.12, 1]);
  const [ka, kr] = SPOT.cup, cp = b.at(ka, kr), cup = group(W.scene, cp.x, Y + 0.0105, cp.z, b.ry + rad(ka) + 0.5, 'bosscup'), q = new Kit(cup);
  q.lathe([[0, 0.003], [0.019, 0.003], [0.021, 0], [0.0235, 0], [0.0245, 0.005], [0.0335, 0.016], [0.0395, 0.034], [0.0425, 0.056], [0.0418, 0.0578], [0.0402, 0.057], [0.037, 0.034], [0.031, 0.017], [0.02, 0.01], [0, 0.009]], '#FFFCF5', 0, 0, 0, { m: 'gloss', n: 40 }); q.ring(0.0421, 0.0009, C.tan, 0, 0.0572, 0, { m: 'gloss', rx: PI / 2, n: 40, k: 5 }); q.cyl(0.0392, 0.0392, 0.0006, '#B4622C', 0, 0.0465, 0, { m: 'gloss', n: 32, cast: false });
  // 杯把：两头像喇叭口一样张开，最外一圈正好落在杯壁上、朝向也照杯壁，看着就是从杯身上长出来的，没有断口
  const wall = h => { const L = [[0.0245, 0.005], [0.0335, 0.016], [0.0395, 0.034], [0.0425, 0.056]]; let i = 0; while (i < 2 && h > L[i + 1][1]) i++; const a = L[i], b = L[i + 1]; return a[0] + (b[0] - a[0]) * (h - a[1]) / (b[1] - a[1]); }, slope = h => (wall(h + 0.001) - wall(h - 0.001)) / 0.002;
  const ear = (() => {
    const c = new THREE.CatmullRomCurve3([[wall(0.0462), 0.0462], [0.0475, 0.0468], [0.0562, 0.0462], [0.0612, 0.0385], [0.0578, 0.0285], [0.0495, 0.0212], [0.0418, 0.0189], [wall(0.0211), 0.0211]].map(p => new THREE.Vector3(p[0], p[1], 0)), false, 'centripetal'), len = c.getLength(), n = 46, k = 18, D = 0.0042, V = [], ring = (n + 1) * k, Z = new THREE.Vector3(0, 0, 1), N = new THREE.Vector3();
    for (let i = 0; i <= n; i++) { const t = i / n, u = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2, P = c.getPointAt(u), T = c.getTangentAt(u), d = Math.min(u, 1 - u) * len, e = Math.max(0, 1 - d / D), out = D * (1 - Math.sqrt(1 - e * e)), near = 1 - Math.min(1, d / (D * 1.6)); N.crossVectors(T, Z);
      for (let j = 0; j < k; j++) { const a = TAU * j / k, x = cos(a) * (0.0037 + out), y = sin(a) * (0.0025 + out), p = new THREE.Vector3(P.x + N.x * y, P.y + N.y * y, x), r = wall(p.y) - 0.00015 + d, f = Math.atan2(p.z, p.x); V.push(p.lerp(new THREE.Vector3(cos(f) * r, p.y, sin(f) * r), near * near * (3 - 2 * near))); } }
    const pos = new Float32Array(ring * 3), nor = new Float32Array(ring * 3), ix = [], A = new THREE.Vector3(), B = new THREE.Vector3(); V.forEach((p, i) => p.toArray(pos, i * 3));
    for (let i = 0; i <= n; i++) for (let j = 0; j < k; j++) { const o = i * k + j; if (i === 0 || i === n) { const p = V[o], f = Math.atan2(p.z, p.x), s = slope(p.y); A.set(cos(f), -s, sin(f)).normalize(); } else { A.subVectors(V[o + k], V[o - k]); B.subVectors(V[i * k + (j + 1) % k], V[i * k + (j + k - 1) % k]); A.cross(B).normalize(); const P = c.getPointAt((t => t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2)(i / n)); if (B.subVectors(V[o], P).dot(A) < 0) A.negate(); } A.toArray(nor, o * 3); if (i < n) { const a = o, b = i * k + (j + 1) % k; ix.push(a, a + k, b, b, a + k, b + k); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); { const [a, b, d] = [ix[k * 60], ix[k * 60 + 1], ix[k * 60 + 2]].map(i => V[i]); A.subVectors(b, a).cross(B.subVectors(d, a)); N.fromArray(nor, ix[k * 60] * 3); if (A.dot(N) < 0) for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]]; } g.setIndex(ix); return g;
  })();
  q.put(ear, '#FFFCF5', 0, 0, 0, { m: 'gloss' }); q.done();

  // ---- 贴地的软影子和漫出来的光：各一张网格，不加灯 ----
  const S = r1 * 2, soft = canvasTex(2048, 1024, g => {                    // 左半张台面上，右半张圆台上
    g.filter = 'none'; g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, 2048, 1024); g.fillStyle = '#fff'; const X = v => (v / S + 0.5) * 1024, U = 1024 / S;
    const pad = (blur, a, grow) => { g.filter = `blur(${blur}px)`; g.globalAlpha = a; for (const [x, z, ry, w, d, round] of marks) { g.save(); g.translate(X(x), X(z)); g.rotate(-ry); g.beginPath(); if (round) g.ellipse(0, 0, (w / 2 + grow) * U, (d / 2 + grow) * U, 0, 0, TAU); else g.rect(-(w / 2 + grow) * U, -(d / 2 + grow) * U, (w + grow * 2) * U, (d + grow * 2) * U); g.fill(); g.restore(); } };
    pad(9, 0.5, 0.012); pad(2.5, 0.75, 0.002);
    const ring = (a, c, s, blur, al) => { g.save(); g.translate(1024, 0); g.beginPath(); g.rect(0, 0, 1024, 1024); g.clip(); g.filter = `blur(${blur}px)`; g.globalAlpha = al; g.beginPath(); arcPts(a, c, ...s).forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](X(p[0]), X(p[1]))); g.closePath(); g.fill(); g.restore(); };
    ring(r0 + 0.12, r1 - 0.16, [-half, half], 26, 0.7); ring(r1 - 0.24, r1 - 0.12, [-half, half], 9, 0.6); const [p, q] = [half - ca, half - 0.05].map(a => a * tip); ring(r0 + 0.07, r1 - 0.12, tip > 0 ? [-half, -p] : [-p, half], 9, 0.8); ring(r0, r1, tip > 0 ? [q, half] : [-half, q], 9, 0.8);
  }, { mip: true }).tex; soft.colorSpace = THREE.NoColorSpace;
  const dark = new THREE.MeshBasicMaterial({ color: '#2a1c33', alphaMap: soft, transparent: true, opacity: 0.36, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), under2 = new Kit(root); under2.decal(dark, [0, 0, 0.5, 1], S, S, 0, Y + 0.0032, 0, { rx: -PI / 2 }); under2.decal(dark, [0.5, 0, 1, 1], S, S, 0, y0 + 0.0025, 0, { rx: -PI / 2 }); under2.done()[0].renderOrder = 1;
  const halo = (() => {                                                    // 踏步灯缝洒在地上的一圈，和台灯在台面上照出的一小片
    const p = [], c = [], ix = [], n = 72, add = (cx, y, cz, ra, rb, kk) => { const M = 7, o = p.length / 3; for (let j = 0; j <= M; j++) for (let i = 0; i <= n; i++) { const t = j / M, r = ra + (rb - ra) * t, a = TAU * i / n, f = (1 - t) ** 2.2 * kk; p.push(cx + sin(a) * r, y, cz + cos(a) * r); c.push(f, f * 0.68, f * 0.4); if (j < M && i < n) { const q = o + j * (n + 1) + i; ix.push(q, q + n + 1, q + n + 2, q, q + n + 2, q + 1); } } };
    add(0, 0.006, 0, P - 0.03, P + 0.3, 0.5); const [la, lr] = SPOT.lamp; add(sin(rad(la)) * lr, Y + 0.0036, cos(rad(la)) * lr, 0.03, 0.3, 0.55);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.setIndex(ix);
    const h = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 })); h.renderOrder = 2; h.name = 'bosshalo'; root.add(h); return h.material.color;
  })();
  k.done({ name: 'boss' }); W.solids.push({ x: b.x, z: b.z, ry: b.ry, r0, r1, half });

  // ---- 椅子：原点在坐垫中心的正下方，脸朝 +z。五星脚单独一组，她转身时脚留在原地 ----
  const chair = group(W.scene, 0, y0, 0, 0, 'bosschair'), foot = group(chair, 0, 0, 0, 0, 'bosschairfoot'); buildChair(chair, foot, wood, wd);
  const solid = { x: 0, z: 0, ry: 0, pass: true, r: 0.34 }; W.solids.push(solid);
  // 五星脚转到哪个角度：她常坐的几个方向，脚跟都尽量落在两根椅腿之间，不碰轮子（看工位那边去得少，让一点）
  const apart5 = q => min(...[b.work, b.talk, b.read, b.team].map((a, i) => abs(((q - a) % 72 + 108) % 72 - 36) + (i === 3 ? 10 : 0))), yaw = b.ry + rad([...Array(72).keys()].reduce((p, q) => apart5(q) > apart5(p) ? q : p));
  const place = (x, z, ry) => { chair.position.set(x, y0, z); chair.rotation.y = ry; foot.rotation.y = yaw - ry; solid.x = x; solid.z = z; };
  const rest = { ...b.at(168, 0.1), ry: b.ry + 0.7 }; place(rest.x, rest.z, rest.ry);

  let power = 1; const light = dt => {
    power = damp(power, W.power ?? 1, 2.2, dt || 1); wash.set('#FFDAB6').multiplyScalar(numByTime(0.06, 0.16, 0.24) * power); warm.emissiveIntensity = numByTime(0.25, 0.75, 1.05) * power; halo.setScalar(numByTime(0.06, 0.3, 0.42) * power);
  }; light(0);
  return {
    deskY: Y, floor: y0, seatY: y0 + SEAT, chair, place, rest, screens, cup, phone, goods: GOODS,
    at: a => b.seat(a),                                                   // 坐着面朝这个角度时椅子在哪
    spot(n, out = v3()) { const p = b.at(...SPOT[n]); return out.set(p.x, Y, p.z); }, spotRy: n => b.ry + rad(SPOT[n][0]),
    home(dt) { const p = chair.position; place(damp(p.x, rest.x, 3, dt), damp(p.z, rest.z, 3, dt), chair.rotation.y + angDelta(chair.rotation.y, rest.ry) * min(1, dt * 3)); },      // 她走开了，椅子慢慢滑回原位
    update(dt) { light(dt); phoneShade.visible = phone.position.y - phoneY < 0.02; foot.rotation.y = yaw - chair.rotation.y; },
  };
}

function buildChair(chair, foot, wood, wd) {
  const c = new Kit(chair), L = { m: 'leather' };
  // 坐垫：三段软包，前沿往下弯；下面一圈皮边和胡桃木底壳
  const cut = [-0.238, -0.078, 0.076, 0.246], E = 0.24;
  for (let i = 0; i < 3; i++) { const a = cut[i] - 0.005, z1 = cut[i + 1] + 0.005; c.put(pillow(0.52, z1 - a, 0.092, { e1: E, e2: 0.3, nu: 40, nv: 20, map: (x, y, z) => { const q = y + (a + z1) / 2; return [x, SEAT - 0.046 + z - 0.05 * max(0, (q - 0.15) / 0.1) ** 2, q]; } }), C.cream, 0, 0, 0, L); }
  c.put(pillow(0.506, 0.05, 0.462, { e1: 0.4, e2: 0.22 }), C.tan, 0, SEAT - 0.087, -0.002, L); c.put(upright(pillow(0.47, 0.026, 0.43, { e1: 0.5, e2: 0.25 })), tone(0.886), 0, SEAT - 0.113, -0.004, { m: wood });
  c.box(0.16, 0.05, 0.25, '#454C62', 0, SEAT - 0.142, -0.015, { m: 'satin', r: 0.012 }); c.tube([[-0.07, SEAT - 0.14, 0.06], [-0.17, SEAT - 0.143, 0.065], [-0.235, SEAT - 0.146, 0.07]], 0.005, C.alu, { m: 'metal', len: 8, n: 8 }); c.box(0.055, 0.009, 0.024, '#454C62', -0.255, SEAT - 0.147, 0.071, { m: 'satin', r: 0.004 });

  // 椅背：y 从坐面量起。往后仰 9 度，腰那里顶出来一点，两边微微往前包
  const T9 = Math.tan(0.157), zf = y => -0.213 - T9 * y + 0.018 * Math.exp(-(((y - 0.19) / 0.13) ** 2)), wide = y => 0.47 + 0.028 * sin(min(1, max(0, y / 0.4)) * PI) - 0.022 * max(0, (y - 0.36) / 0.2), hug = x => 0.05 * x * x / 0.053;
  const TH = 0.076, seams = [0.012, 0.15, 0.288, 0.424, 0.556];
  const edge = y => (wide(y) / 2 + 0.002) * max(0.01, 1 - min(1, abs(y - 0.283) / 0.281) ** 10) ** 0.1;      // 四角跟着背壳的圆角收，不从滚边上冒出来
  for (let i = 0; i < 4; i++) { const a = seams[i] - 0.005, d = seams[i + 1] + 0.005; c.put(pillow(1, d - a, TH, { e1: E, e2: 0.24, bend: true, map: (x, y, z) => { const q = y + (a + d) / 2, m = edge(q), xx = min(m, max(-m, x * wide(q))); return [xx, SEAT + q, zf(q) - TH / 2 + z + hug(xx) * 0.35]; } }), C.cream, 0, 0, 0, L); }
  // 背壳：整张弯曲的胡桃木板，沿边一道焦糖色滚边
  c.put(upright(pillow(1, 0.558, 0.02, { e1: 0.17, e2: 0.2, nu: 36, nv: 16, mid: 8, bend: true, map: (x, y, z) => { const q = y + 0.283, xx = x * (wide(q) + 0.014); return [xx, SEAT + q, zf(q) - TH + 0.004 + z + hug(xx) * 0.35]; } })), C.wood, 0, 0, 0, { m: wood });
  const piping = (w, h, yc, e, dz, n = 56) => c.put(sweep(Array.from({ length: n }, (_, i) => { const u = TAU * (i + 0.5) / n, q = yc + h / 2 * pw(sin(u), e), x = (typeof w === 'function' ? w(q) : w) / 2 * pw(cos(u), e); return [x, SEAT + q, zf(q) + dz + hug(x) * 0.35]; }), 0.007, 0.007, { side: [0, 0, 1], closed: true, n: 84, k: 6, e: 1 }), C.tan, 0, 0, 0, L);
  piping(q => wide(q) + 0.012, 0.556, 0.283, 0.2, -TH + 0.018);
  // 头枕：单独一块，和椅背之间留一道缝，头发能从缝里和两边垂下去
  c.put(pillow(0.3, 0.142, 0.074, { e1: 0.42, e2: 0.4, map: (x, y, z) => [x, SEAT + 0.672 + y, zf(0.672 + y) + 0.014 - 0.037 + z + 0.25 * x * x] }), C.cream, 0, 0, 0, L); piping(0.302, 0.142, 0.672, 0.42, -0.028);
  for (const s of [-1, 1]) c.put(sweep([[s * 0.065, SEAT + 0.46, zf(0.46) - TH - 0.012], [s * 0.065, SEAT + 0.55, zf(0.55) - TH - 0.014], [s * 0.06, SEAT + 0.62, zf(0.62) - TH - 0.006], [s * 0.058, SEAT + 0.69, zf(0.69) - TH + 0.012]], 0.022, 0.006, { n: 14, k: 8 }), C.alu, 0, 0, 0, { m: 'metal' });
  c.put(sweep([[0, SEAT - 0.135, -0.1], [0, SEAT - 0.142, -0.22], [0, SEAT - 0.1, -0.305], [0, SEAT + 0.03, zf(0.03) - TH - 0.026], [0, SEAT + 0.2, zf(0.2) - TH - 0.014]], u => 0.085 - 0.03 * u, 0.013, { n: 26 }), C.alu, 0, 0, 0, { m: 'metal' });
  for (const [x, y] of [[-0.065, 0.475], [0.065, 0.475], [-0.065, 0.515], [0.065, 0.515], [0, 0.12], [0, 0.175]]) c.cyl(0.0052, 0.0052, 0.003, '#AEB4BE', x, SEAT + y, zf(y) - TH - (x ? 0.0165 : 0.027), { m: 'metal', rx: PI / 2 - 0.157, n: 12 });      // 固定用的螺丝
  // 走线：每道缝两边各一行针脚
  const pz = (x, y, e1, e2) => { const s = max(1e-4, 1 - abs(y) ** (2 / e1)) ** (e1 / 2); return s * max(0, 1 - (abs(x) / s) ** (2 / e2)) ** (e2 / 2); }, st = new THREE.BoxGeometry(0.0048, 0.0013, 0.0013);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { if ((i === 0 && s < 0) || (i === 3 && s > 0)) continue; const a = seams[i] - 0.005, d = seams[i + 1] + 0.005, y = s > 0 ? d - 0.018 : a + 0.018, w = wide(y), z = zf(y) - TH / 2; for (let x = -w * 0.43; x <= w * 0.43; x += 0.0088) c.put(st, '#CDA274', x, SEAT + y, z + TH / 2 * pz(x / w * 2, (y * 2 - a - d) / (d - a), E, 0.24) + hug(x) * 0.35 + 0.0004, { ...L, cast: false }); }
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) { if ((i === 0 && s < 0) || (i === 2 && s > 0)) continue; const a = cut[i] - 0.005, d = cut[i + 1] + 0.005, z = s > 0 ? d - 0.018 : a + 0.018; for (let x = -0.225; x <= 0.225; x += 0.0088) c.put(st, '#CDA274', x, SEAT - 0.046 + 0.046 * pz(x / 0.26, (z * 2 - a - d) / (d - a), E, 0.3) + 0.0002, z, { ...L, cast: false }); }

  // 扶手：抛光铝扁条弯成一圈，上面一块皮垫。顶面高出坐面 0.21，内侧净宽 0.55
  for (const s of [-1, 1]) {
    c.box(0.17, 0.012, 0.055, C.alu, s * 0.215, SEAT - 0.122, -0.03, { m: 'metal', r: 0.004 }); const x = s * 0.306;
    c.put(sweep([[x, SEAT - 0.122, 0.02], [x, SEAT - 0.122, -0.08], [x, SEAT - 0.09, -0.128], [x, SEAT + 0.04, -0.15], [x, SEAT + 0.15, -0.155], [x, SEAT + 0.17, -0.13], [x, SEAT + 0.172, 0.06], [x, SEAT + 0.15, 0.083], [x, SEAT + 0.04, 0.074], [x, SEAT - 0.09, 0.055]], 0.028, 0.011, { closed: true, n: 56, k: 8 }), C.alu, 0, 0, 0, { m: 'metal' });
    c.put(pillow(0.068, 0.036, 0.29, { e1: 0.5, e2: 0.3, nu: 28, nv: 10, map: (a, y, z) => [a, y - 0.012 * max(0, (z - 0.09) / 0.055) ** 2, z] }), C.cream, s * 0.311, SEAT + 0.192, -0.028, L); c.box(0.052, 0.008, 0.25, '#454C62', s * 0.311, SEAT + 0.175, -0.03, { m: 'satin', r: 0.003 });
  }
  c.done({ name: 'bosschair' });

  // 五星脚、气杆、双轮脚轮
  const f = new Kit(foot), M = { m: 'metal' }, D = { m: 'satin' };
  f.lathe([[0.02, 0.082], [0.046, 0.084], [0.05, 0.092], [0.05, 0.128], [0.042, 0.142], [0.032, 0.148], [0.03, 0.15]], C.alu, 0, 0, 0, { ...M, n: 28 }); f.cyl(0.0265, 0.0265, 0.12, '#454C62', 0, 0.205, 0, { ...D, n: 24 }); f.cyl(0.028, 0.028, 0.008, C.alu, 0, 0.262, 0, { ...M, n: 24 }); f.cyl(0.014, 0.014, 0.08, C.alu, 0, 0.3, 0, { ...M, n: 16 });
  const wheel = [[0.006, -0.009], [0.026, -0.009], [0.031, -0.0065], [0.0325, -0.002], [0.0325, 0.002], [0.031, 0.0065], [0.026, 0.009], [0.006, 0.009]], turn = [0.5, -0.9, 2.2, 0.15, -2.4];
  const tipOf = u => Math.sqrt(1 - max(0, (u - 0.92) / 0.085) ** 2);      // 椅腿末端收圆，不是一刀切平
  for (let i = 0; i < 5; i++) f.at(0, 0, 0, i * TAU / 5, () => {
    f.put(sweep([[0, 0.116, 0.03], [0, 0.112, 0.12], [0, 0.099, 0.23], [0, 0.084, 0.35]], u => (0.056 - 0.024 * u) * tipOf(u), u => (0.04 - 0.017 * u) * tipOf(u), { n: 24, k: 12, e: 0.7 }), C.alu, 0, 0, 0, M); f.cyl(0.0165, 0.0165, 0.012, C.alu, 0, 0.0795, 0.34, { ...M, n: 16 }); f.cyl(0.006, 0.006, 0.03, C.alu, 0, 0.066, 0.34, { ...M, n: 8 });
    f.at(0, 0.0325, 0.34, turn[i], () => { for (const s of [-1, 1]) { f.lathe(wheel, '#454C62', s * 0.0155, 0, -0.012, { ...D, n: 20, rz: PI / 2 }); f.cyl(0.013, 0.013, 0.0015, C.alu, s * 0.0252, 0, -0.012, { ...M, n: 14, rz: PI / 2 }); } f.put(pillow(0.012, 0.042, 0.05, { nu: 14, nv: 8, e1: 0.7, e2: 0.5 }), '#454C62', 0, 0.012, -0.006, D); });
  });
  f.done({ name: 'bosschairfoot' });
  contact(chair, 0.6, 0.6, { round: 0.3, soft: 0.16, a: 0.3, y: 0.0045 });
}
