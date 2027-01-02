// 会随真实状态变化的设施：环台上的输出内容、贩卖机、纸堆、会话牌、记数牌、电梯和收件口。
// 位置和尺寸全从布局读。省绘制的办法：不动的零件都进同一个 Kit；状态图形、翻牌、会话条各用一次实例画完。
import { THREE, W, bus, PAL, FONT, add, group, contact, canvasTex, needFont, roundRect, color, clamp, damp, lerp, ease, tween, numByTime, rng, v3, fewer } from 'cw/core.js';
import { zh, EN } from 'cw/lang.js';
import { Kit, surf, roundShape } from 'cw/kit.js';
import { PROPS } from 'cw/layout-kit.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PI = Math.PI, OAK = '#EBD6B4', OAK2 = '#DDBB92', STEEL = '#F3F4F6', ALU = '#C9CED6', SLATE = '#59657C', INK = '#2B3350', KRAFT = '#E3C39B', GREY = '#98A0B8', SHELL = '#F4F0E8';
const quad = new THREE.PlaneGeometry(1, 1);
const _v = v3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = v3(), _m = new THREE.Matrix4(), _c = new THREE.Color();

// ---------- 会发一点光的纸面：夜里也读得清 ----------
const papers = []; let toneK = 0;
const glowing = (m, k) => { m.userData.k = k; m.emissiveIntensity = toneK * k; papers.push(m); return m; };
const paper = (tex, k = 1, o = {}) => { const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.86, emissive: '#fff', emissiveMap: tex, ...o }); m.onBeforeCompile = s => { s.fragmentShader = W.inky(s.fragmentShader); }; m.customProgramCacheKey = () => 'gear-paper'; return glowing(W.airy(m), k); };

const font = (g, px, f = FONT.body, w = 700) => { g.font = `${w} ${px}px ${f}`; };
// 放不下先缩字，再从中间省略（留住后缀名）
function fit(g, text, maxW, px, min, f, w) {
  text = String(text ?? ''); for (; px > min; px -= 2) { font(g, px, f, w); if (g.measureText(text).width <= maxW) return text; }
  font(g, px = min, f, w); if (g.measureText(text).width <= maxW) return text;
  const a = [...text], dot = text.lastIndexOf('.'), tail = dot > 0 && text.length - dot <= 6 ? [...text.slice(dot)].length + 1 : 0;
  for (let n = a.length - 1; n > tail + 1; n--) { const s = a.slice(0, n - tail).join('') + '…' + (tail ? a.slice(-tail).join('') : ''); if (g.measureText(s).width <= maxW) return s; }
  return a[0] + '…';
}

// ---------- 一张贴图切成很多格，一次画完；每个实例自己说用哪一格 ----------
function sliced(geo, n, matOpts, k) {
  const at = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); geo.setAttribute('aUv', at);
  const m = new THREE.MeshStandardMaterial({ roughness: 0.8, ...matOpts });
  m.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aUv;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = aUv.xy + vMapUv * aUv.zw;\n#ifdef USE_EMISSIVEMAP\nvEmissiveMapUv = vMapUv;\n#endif'); };
  m.customProgramCacheKey = () => 'gear-sliced'; W.airy(m); if (k) glowing(m, k);
  const mesh = new THREE.InstancedMesh(geo, m, n); mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true;
  for (let i = 0; i < n; i++) { mesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); mesh.setColorAt(i, _c.set('#fff')); }
  return { mesh, cell(i, u, v, w, h) { at.setXYZW(i, u, v, w, h); at.needsUpdate = true; } };
}

// ---------- 状态图形：一个着色器画完，形状和颜色一起变；全场共用一批 ----------
const KIND = { none: 0, wait: 1, fail: 2, new: 3, busy: 4, idle: 5, lost: 6, done: 7, stop: 5, out: 5 };
const glyphMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  uniforms: { uT: { value: 0 }, uGain: { value: 1 }, cO: { value: color('orange') }, cR: { value: color('melon') }, cP: { value: color('pink') }, cB: { value: color('sky') }, cN: { value: color('navy') }, cG: { value: color(GREY) }, cM: { value: color('mint') }, cW: { value: color('milk') } },
  vertexShader: 'attribute float aKind; varying vec2 vP; varying float vK; void main(){ vP = position.xy * 2.4; vK = aKind; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
  fragmentShader: `varying vec2 vP; varying float vK; uniform float uT, uGain; uniform vec3 cO, cR, cP, cB, cN, cG, cM, cW;
    float seg(vec2 p, vec2 a, vec2 b){ vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
    void main(){
      vec2 p = vP; float w = fwidth(p.x) * 0.8 + 1e-5, d = 1e3; vec3 c = cN; int k = int(vK + 0.5);
      if (k == 0) discard;
      if (k == 1) { vec2 q = abs(p) - 0.72; d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.2; float s = (p.x + p.y) * 0.95 - uT * 0.55, fw = fwidth(s); c = mix(cW, cO, smoothstep(-fw, fw, 0.27 - abs(fract(s) - 0.5))); if (d > -0.13) c = cO; }
      else if (k == 2) { d = min(seg(p, vec2(-0.62), vec2(0.62)), seg(p, vec2(-0.62, 0.62), vec2(0.62, -0.62))) - 0.23; c = cR; }
      else if (k == 3) { d = min(abs(length(p) - 0.74) - 0.15, length(p) - 0.3); c = cP; }
      else if (k == 4) { float a = -uT * 3.4; p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p; float g = atan(p.y, p.x); d = abs(length(p) - 0.7) - 0.17; vec2 e1 = 0.7 * vec2(cos(2.35), sin(2.35)); vec2 e2 = vec2(e1.x, -e1.y); if (abs(g) > 2.35) d = min(length(p - e1), length(p - e2)) - 0.17; c = cB; }
      else if (k == 5) { d = abs(length(p) - 0.7) - 0.085; c = mix(cN, cG, 0.55); }
      else if (k == 6) { d = min(min(seg(p, vec2(-0.95, 0.0), vec2(-0.42, 0.0)), seg(p, vec2(0.42, 0.0), vec2(0.95, 0.0))), min(seg(p, vec2(-0.26, -0.42), vec2(-0.06, 0.42)), seg(p, vec2(0.06, -0.42), vec2(0.26, 0.42)))) - 0.11; c = cG; }
      else { d = min(seg(p, vec2(-0.72, 0.02), vec2(-0.2, -0.5)), seg(p, vec2(-0.2, -0.5), vec2(0.74, 0.56))) - 0.21; c = cM; }
      float a = 1.0 - smoothstep(-w, w, d); if (a < 0.01) discard; gl_FragColor = vec4(c * uGain, a);
      #include <colorspace_fragment>
    }`,
});
const signs = { n: 0, mesh: null, kind: null };
function signsReady(parent, max) {
  const g = quad.clone(); signs.kind = new THREE.InstancedBufferAttribute(new Float32Array(max), 1); g.setAttribute('aKind', signs.kind);
  signs.mesh = new THREE.InstancedMesh(g, glyphMat, max); signs.mesh.frustumCulled = false; signs.mesh.renderOrder = 4; parent.add(signs.mesh); for (let i = 0; i < max; i++) signs.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
}
// 从公共的一批里领 n 个，坐标写在 host 的局部坐标里
function glyphs(host, n) {
  const from = signs.n; signs.n += n; host.updateWorldMatrix(true, false); const base = host.matrixWorld.clone();
  return (i, k, x, y, z, size, sy = 1) => { signs.kind.setX(from + i, KIND[k] ?? 0); signs.kind.needsUpdate = true; signs.mesh.setMatrixAt(from + i, _m.makeScale(size, size * sy, size).setPosition(x, y, z).premultiply(base)); signs.mesh.instanceMatrix.needsUpdate = true; };
}

// ---------- 印刷品：贩卖机的海报、价签、按键面，电梯按钮，纸堆最上面那页 ----------
const AW = 2048, AH = 1024, R = { poster: [0, 0, 1240, 330], tagA: [0, 340, 1376, 80], tagB: [0, 430, 1376, 80], tagC: [0, 520, 1376, 80], head: [0, 612, 1240, 200], money: [1400, 0, 416, 320], lift: [1840, 0, 176, 440], page: [1400, 460, 300, 424], label: [1720, 460, 240, 160] };
const uvOf = ([x, y, w, h]) => [x / AW, 1 - (y + h) / AH, (x + w) / AW, 1 - y / AH];
function paintPrint(g) {
  const r = rng(5), bar = (x, y, w, h, c, q = h / 2) => { g.fillStyle = PAL[c] ?? c; roundRect(g, x, y, w, h, q); g.fill(); }, clip = ([x, y, w, h], fn) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); fn(w, h); g.restore(); };
  g.fillStyle = '#F4F0E8'; g.fillRect(0, 0, AW, AH);
  const slice = (x, y, q, a) => {                                         // 切开的橙子
    g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = '#F08A24'; g.beginPath(); g.arc(0, 0, q, 0, 7); g.fill(); g.fillStyle = '#FFF1DA'; g.beginPath(); g.arc(0, 0, q * 0.9, 0, 7); g.fill();
    for (let i = 0; i < 9; i++) { g.save(); g.rotate(i / 9 * PI * 2); g.fillStyle = i % 2 ? '#FFB04E' : '#FFA63C'; g.beginPath(); g.moveTo(0, -q * 0.08); g.quadraticCurveTo(q * 0.3, -q * 0.66, q * 0.2, -q * 0.8); g.quadraticCurveTo(0, -q * 0.88, -q * 0.2, -q * 0.8); g.quadraticCurveTo(-q * 0.3, -q * 0.66, 0, -q * 0.08); g.fill(); g.restore(); } g.restore();
  };
  const leaf = (x, y, q, a, c) => { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = c; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(q * 0.42, -q * 0.5, 0, -q); g.quadraticCurveTo(-q * 0.42, -q * 0.5, 0, 0); g.fill(); g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = q * 0.03; g.beginPath(); g.moveTo(0, -q * 0.05); g.lineTo(0, -q * 0.85); g.stroke(); g.restore(); };
  clip(R.poster, (w, h) => {
    const s = g.createLinearGradient(0, 0, 0, h); s.addColorStop(0, '#FFF3E0'); s.addColorStop(1, '#FFDDB8'); g.fillStyle = s; g.fillRect(0, 0, w, h);
    g.fillStyle = '#FFD0A6'; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 10) g.lineTo(x, h * 0.72 + Math.sin(x / 120) * 26); g.lineTo(w, h); g.fill();
    for (const [x, y, q, a] of [[1010, 170, 150, 0.3], [760, 262, 92, 1], [1180, 300, 78, 2]]) slice(x, y, q, a); leaf(880, 120, 120, -0.9, '#8DB98A'); leaf(905, 105, 95, 0.2, '#6FA477'); leaf(690, 190, 80, -1.2, '#8DB98A');
    for (let i = 0; i < 22; i++) { g.fillStyle = 'rgba(255,255,255,.65)'; g.beginPath(); g.arc(r() * w, r() * h, 3 + r() * 9, 0, 7); g.fill(); }
    bar(56, 78, 330, 44, '#C96A1E', 10); bar(56, 146, 236, 20, '#E9B27A'); bar(56, 184, 280, 20, '#E9B27A'); bar(56, 238, 120, 34, '#FFFDF7', 17);       // 字只留排版的影子，不编广告词
  });
  for (const [key, c, n] of [['tagA', '#A9CBE4', 1], ['tagB', '#A9CBE4', 2], ['tagC', '#EBAE86', 3]]) clip(R[key], (w, h) => {        // 每样东西一张小价签；上沿一条色带，冷的蓝、热的暖
    g.fillStyle = '#E8EAEE'; g.fillRect(0, 0, w, h); g.fillStyle = c; g.fillRect(0, 0, w, 14); const q = rng(n);
    for (let i = 0; i < 8; i++) { const x = (i + 0.5) / 8 * w; bar(x - 58, 20, 116, 24, '#FFFFFF', 4); bar(x - 50, 27, 12, 10, '#8D95AD', 2); for (let k = 0; k < 3; k++) bar(x - 32 + k * 15, 25, 10, 14, '#59657C', 3); bar(x + 20, 28, 20 + q() * 12, 7, '#B7BDCB', 3); }
  });
  clip(R.head, (w, h) => {                                                // 灯箱：自己画的波浪和气泡
    const s = g.createLinearGradient(0, 0, w, 0); s.addColorStop(0, '#FFF6E6'); s.addColorStop(1, '#FFE9CC'); g.fillStyle = s; g.fillRect(0, 0, w, h);
    for (const [c, y, a, p] of [['#FFDDB6', 0.55, 22, 0], ['#FFC688', 0.72, 16, 1.6], ['#F7A65A', 0.88, 11, 3]]) { g.fillStyle = c; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 8) g.lineTo(x, h * y + Math.sin(x / 95 + p) * a); g.lineTo(w, h); g.fill(); }
    slice(1080, 96, 66, 0.4); slice(962, 140, 38, 1.4); leaf(1000, 84, 62, -0.8, '#8DB98A'); bar(70, 52, 300, 46, '#B5662A', 12); bar(70, 116, 190, 20, '#D9A06A'); for (let i = 0; i < 16; i++) { g.fillStyle = 'rgba(255,255,255,.75)'; g.beginPath(); g.arc(420 + r() * 480, 20 + r() * 110, 4 + r() * 10, 0, 7); g.fill(); }
  });
  clip(R.money, (w, h) => {                                               // 投币区的面板：槽口旁边的小图示
    g.fillStyle = '#D5D9DF'; g.fillRect(0, 0, w, h); for (let i = 0; i < 160; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,.18)' : 'rgba(40,50,80,.05)'; g.fillRect(0, r() * h, w, 1); }
    bar(28, 24, 176, 70, '#BCC2CC', 10); g.strokeStyle = '#7C869C'; g.lineWidth = 5; g.lineJoin = 'round'; g.strokeRect(44, 74, 40, 0); for (const x of [104, 128, 152]) { g.beginPath(); g.moveTo(x - 7, 42); g.lineTo(x, 34); g.lineTo(x + 7, 42); g.stroke(); }
    g.fillStyle = '#7C869C'; for (const [x, q] of [[262, 9], [292, 11], [326, 13]]) { g.beginPath(); g.arc(x, 40, q, 0, 7); g.fill(); g.fillStyle = '#D5D9DF'; g.beginPath(); g.arc(x, 40, q * 0.35, 0, 7); g.fill(); g.fillStyle = '#7C869C'; }
    bar(28, 128, 164, 164, INK, 22); g.strokeStyle = '#8FA0C8'; g.lineWidth = 8; g.lineCap = 'round'; for (const q of [22, 40, 58]) { g.beginPath(); g.arc(82, 210, q, -0.7, 0.7); g.stroke(); }
    bar(232, 262, 120, 8, '#9AA3B5'); bar(232, 278, 80, 8, '#B1B8C6');
  });
  clip(R.lift, (w, h) => {
    g.fillStyle = '#D3D7DD'; g.fillRect(0, 0, w, h); for (let i = 0; i < 200; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,.16)' : 'rgba(40,50,80,.05)'; g.fillRect(r() * w, 0, 1, h); }
    bar(48, 384, 80, 7, '#9AA3B5'); bar(62, 400, 52, 7, '#B1B8C6');
  });
  clip(R.page, (w, h) => {                                                // 一页打印稿：标题、几段、一张小图
    g.fillStyle = '#FFFEFA'; g.fillRect(0, 0, w, h); bar(34, 34, 150, 15, '#46506E', 3); bar(34, 58, 92, 7, '#B3B9C9', 2); let y = 88; for (const n of [4, 3, 5]) { for (let i = 0; i < n; i++) { bar(34, y, (i === n - 1 ? 0.55 : 0.93 + r() * 0.07) * 232, 6, '#A9B0C3', 2); y += 14; } y += 12; }
    bar(34, y, 108, 84, '#E9ECF3', 3); g.fillStyle = '#A78BFA'; [0.4, 0.7, 0.5, 0.9].forEach((k, i) => g.fillRect(48 + i * 22, y + 74 - k * 58, 13, k * 58)); for (let i = 0; i < 6; i++) bar(156, y + 4 + i * 14, i === 5 ? 60 : 110, 6, '#A9B0C3', 2); g.fillStyle = 'rgba(255,217,43,.45)'; g.fillRect(32, 128, 170, 13);
  });
  clip(R.label, (w, h) => { g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, w, h); bar(12, 14, 90, 14, '#59657C', 3); for (let i = 0; i < 6; i++) { bar(12, 44 + i * 18, 60 + r() * 40, 6, '#A9B0C3', 2); bar(130, 44 + i * 18, 50 + r() * 40, 6, '#C3C8D6', 2); } });
}

const place = (o, y = 0, name) => group(W.scene, o.x, y, o.z, o.ry, name);
const worldOf = (o, x, y, z, out = v3()) => out.set(o.x + x * Math.cos(o.ry) + z * Math.sin(o.ry), y, o.z - x * Math.sin(o.ry) + z * Math.cos(o.ry));
const solid = (o, w = o.w, d = o.d) => W.solids.push({ x: o.x, z: o.z, ry: o.ry, w, d });
const hot = (id, name, verb, pos, r = 1.6, box) => W.hot.push({ id, name, verb, pos, r, box, act() { bus.emit('use', id); } });      // box：外框的八个角，看板时鼠标落在框里就算指着它
const label = (id, o) => W.mods.label?.thing?.(id, o);
const mmss = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, p = n => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };

let linked = true, lit = 1;                         // 没连上时所有自己发光的东西一起暗
let hide = false; const veil = s => !hide || !s ? s : '■'.repeat(clamp(Math.ceil([...String(s)].length / 2), 2, 6));   // 隐私遮挡：文件名、会话名、工作流名都换成方块

export async function init() {
  const L = W.layout, I = L.items, root = group(W.scene, 0, 0, 0, 0, 'gear'), K = new Kit(root, { name: 'gear' }); signsReady(root, 24 * 2 + 14);
  const print = canvasTex(AW, AH, paintPrint), printMat = W.airy(new THREE.MeshStandardMaterial({ map: print.tex, vertexColors: true, roughness: 0.55 }));
  const ctx = { K, root, print, printMat };

  const goods = makeGoods(ctx), vend = makeVend(I.vend, ctx), stack = makeStack(ctx);
  const board = makeSessions(I.sessions, ctx), flow = makeFlow(I.flow, ctx), lift = makeLift(I.lift, ctx), bulletin = makeBulletin(I.lift, ctx); K.done();

  solid(I.vend);
  const box = (o, h, y = L.floorY(o.x, o.z)) => [-1, 1].flatMap(s => [-1, 1].flatMap(t => [0, h].map(k => worldOf(o, s * o.w / 2, y + k, t * o.d / 2))));
  const sized = o => o ? ({ ...o, w: o.w ?? PROPS[o.k]?.w ?? 1.8, d: o.d ?? PROPS[o.k]?.d ?? 0.65, h: o.h ?? PROPS[o.k]?.h ?? 1.0 }) : null;
  const pantryProp = sized(L.props.find(p => p.k === 'pantry'));
  const printerProp = sized(L.props.find(p => p.k === 'printer'));
  let errandWishStation = null;
  const sayStations = () => {
    if (pantryProp) {
      const py = L.floorY(pantryProp.x, pantryProp.z);
      label('pantry', {
        text: zh.of('sign')`茶水间`,
        sub: errandWishStation === 'pantry' ? zh`等待点单 · 按 E` : zh`按 E 做饮品或点心`,
        state: errandWishStation === 'pantry' ? 'run' : null,
        pos: worldOf(pantryProp, 0, py + (pantryProp.tall ?? 2.2) + 0.14, pantryProp.d / 2 + 0.04).toArray(),
        ry: pantryProp.ry ?? 0,
        h: 0.14,
        near: errandWishStation === 'pantry' ? 9 : 4.2,
      });
    }
    if (printerProp) {
      const ry = L.floorY(printerProp.x, printerProp.z);
      label('printer', {
        text: zh.of('sign')`打印区`,
        sub: errandWishStation === 'printer' ? zh`需要取纸 · 按 E` : zh`按 E 领取文件`,
        state: errandWishStation === 'printer' ? 'run' : null,
        pos: worldOf(printerProp, 0, ry + printerProp.h + 0.24, printerProp.d / 2 + 0.04).toArray(),
        ry: printerProp.ry ?? 0,
        h: 0.14,
        near: errandWishStation === 'printer' ? 9 : 4.2,
      });
    }
  };

  hot('vend', zh.of('去看')`贩卖机`, zh`看看`, worldOf(I.vend, 0, L.floorY(I.vend.x, I.vend.z) + 1.1, I.vend.d / 2), 1.7, box(I.vend, I.vend.h));
  if (pantryProp) {
    const py = L.floorY(pantryProp.x, pantryProp.z);
    hot('pantry', zh.of('sign')`茶水间`, zh`看看`, worldOf(pantryProp, 0, py + 1.05, pantryProp.d / 2), 2.1, box(pantryProp, 1.5, py));
  }
  if (printerProp) {
    const ry = L.floorY(printerProp.x, printerProp.z);
    hot('printer', zh.of('sign')`打印区`, zh`看看`, worldOf(printerProp, 0, ry + 0.95, printerProp.d / 2), 1.9, box(printerProp, printerProp.h, ry));
  }
  hot('stack', zh.of('去看')`纸堆`, zh`看看`, stack.pos.clone().setY(stack.pos.y + 0.1), 1.5);
  hot('sessions', zh.of('去看')`会话牌`, zh`看看`, v3(I.sessions.x, I.sessions.y, I.sessions.z), 1.8);
  hot('lift', zh.of('去看')`电梯`, zh.of('去看')`换会话`, worldOf(I.lift, 0, 1.2, 0), 1.6);
  hot('bulletin', zh`仓库公告板`, zh`看看`, bulletin.pos, 1.9, bulletin.box);
  const deskPhone = W.mods.boss?.phone;
  if (deskPhone) hot('deskphone', zh`虚拟手机`, zh`查看`, deskPhone.position.clone().add(v3(0, 0.08, 0)), 1.3);

  const tone = () => { toneK = numByTime(0.14, 0.18, 0.24) * lerp(0.35, 1, lit); for (const m of papers) m.emissiveIntensity = toneK * m.userData.k; glyphMat.uniforms.uGain.value = numByTime(1, 0.95, 0.85) * lerp(0.45, 1, lit); };
  bus.on('env', () => { tone(); vend.dirty(); }); tone();
  bus.on('ready', () => { stack.say(); goods.say(); vend.say(); bulletin.say(); sayStations(); });      // 悬浮字模块比这里晚加载，开门后补说一次
  bus.on('errand:state', st => { const next = st?.wish?.station ?? null; if (next !== errandWishStation) { errandWishStation = next; sayStations(); } });
  bus.on('privacy', v => { hide = !!v; goods.repaint(); board.repaint(); flow.repaint(); bulletin.repaint(); });

  return {
    stack: stack.set, stackTop: stack.top, deliver: goods.set, pickGoods: goods.pick, picked: o => goods.picked(o), topOf: goods.topOf, markOf: goods.markOf,
    vend: vend.set, canPos: vend.canPos, sessions: board.set, flow: flow.set, lift: lift.set, travelLift: lift.travel, setFloor: lift.setFloor,
    link(v) { linked = v !== false; vend.power(); },
    now: () => ({ jobs: vend.jobs(), stack: stack.val() }),        // 现在的真状态，总管桌上那块总览屏要读
    update(dt, t) {
      const was = lit; lit = damp(lit, linked ? 1 : 0, 4, dt); if (Math.abs(was - lit) > 1e-4) { tone(); vend.dirty(); }
      if (!W.reduce) glyphMat.uniforms.uT.value = t;
      stack.update(dt); goods.update(dt); vend.update(dt, t); flow.update(dt); lift.update(dt);
    },
  };
}

// ==================== 纸堆：上下文占用。一张张纸、一沓沓装订好的稿子、几个文件夹摞起来 ====================
function makeStack({ root, printMat }) {
  const N = 52, FULL = 0.27, PW = 0.21, PD = 0.297, rr = rng(21), b = W.layout.boss, B = W.mods.boss;
  const pos = v3(), rad = b.ry + ((b.read + 30) * PI) / 180; if (B?.spot) { const p = B.spot('stack'); if (p) pos.copy(p); } else pos.set(b.x + Math.sin(rad) * (b.r - 0.3), b.lift + b.h, b.z + Math.cos(rad) * (b.r - 0.3));
  const ry = (B?.spotRy?.('stack') ?? rad) + PI + 0.12, g = group(root, pos.x, pos.y, pos.z, ry, 'stack');       // 纸头朝外，她坐着看是正的
  const layers = []; let y = 0;
  for (let i = 0; i < N; i++) {
    const kind = i % 11 === 6 ? 'folder' : rr() < 0.42 ? 'sheet' : 'pile', h = kind === 'folder' ? 0.42 : kind === 'sheet' ? 0.07 : 0.55 + rr() * 0.9, far = kind === 'sheet' ? 0.05 : 0.018;
    layers.push({ kind, h, x: (rr() - 0.5) * far, z: (rr() - 0.5) * far, ry: (rr() - 0.5) * (kind === 'sheet' ? 0.22 : 0.09), tab: kind === 'folder' || i % 7 === 2, clip: kind === 'pile' && i % 5 === 1, tx: (rr() - 0.5) * 0.6, messy: 1 }); y += h;
  }
  let acc = 0; for (const q of layers) { q.h *= FULL / y; q.y = acc; acc += q.h; }
  const tex = canvasTex(64, 256, (c, w, h) => { const q = rng(2); c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); for (let i = 0; i < 30; i++) { c.globalAlpha = 0.16 + q() * 0.3; c.fillStyle = '#8F8272'; c.fillRect(0, 2 + i * 4.1, w, 1.2); } c.globalAlpha = 1; });      // 下半张是一道道纸边，上半张留白给正面
  const geo = new THREE.BoxGeometry(1, 1, 1), uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) { const top = i >= 8 && i < 16; uv.setXY(i, uv.getX(i), top ? 0.25 : 0.5 + uv.getY(i) * 0.5); }
  const mesh = new THREE.InstancedMesh(geo, W.airy(new THREE.MeshStandardMaterial({ map: tex.tex, roughness: 0.92 })), N); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; g.add(mesh);
  const bits = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 1, 0.12), W.airy(new THREE.MeshStandardMaterial({ roughness: 0.55 })), N * 2 + 1); bits.frustumCulled = false; g.add(bits);     // 索引贴、长尾夹、扎带
  layers.forEach((q, i) => { mesh.setColorAt(i, color(q.kind === 'folder' ? ['#D9CDF2', KRAFT, '#C3D2EA'][(i / 11 | 0) % 3] : i % 2 ? '#FFFDF7' : '#F8F1E4')); bits.setColorAt(i, color(i % 3 ? 'grape' : '#CBBBFB')); bits.setColorAt(N + i, color(INK)); }); bits.setColorAt(N * 2, color('grape'));
  const sheet = new THREE.PlaneGeometry(PW, PD, 6, 8), p = sheet.attributes.position; for (let i = 0; i < p.count; i++) { const a = p.getX(i) / PW + 0.5, c = 0.5 - p.getY(i) / PD, k = Math.max(0, a + c - 1.35); p.setZ(i, 0.0012 + k * k * 0.05); } sheet.rotateX(-PI / 2); sheet.computeVertexNormals();   // 右上角微微翘起
  for (let i = 0, u = sheet.attributes.uv, [u0, v0, u1, v1] = uvOf(R.page); i < u.count; i++) u.setXY(i, lerp(u0, u1, u.getX(i)), lerp(v0, v1, u.getY(i))); sheet.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3).fill(1), 3));
  const page = add(g, sheet, printMat, 0, 0, 0, { cast: false }), shade = contact(g, PW, PD, { soft: 0.05, a: 0.3, y: 0.0015, round: 0.01 });
  g.visible = false;

  let val = null, H = 0, tidying = 0, tidy = false, moving = true, saidH = -1;
  const front = b.at(b.talk, b.r + 0.9), say = () => val === null ? W.mods.label?.drop?.('stack') : label('stack', { text: zh.of('牌子')`纸堆`, sub: zh`上下文约 ${Math.round(val * 100)}%`, pos: [pos.x, pos.y + H + 0.16, pos.z], ry: Math.atan2(front.x - pos.x, front.z - pos.z), h: 0.09, near: 3, roomy: true });      // 正对着你跟她说话时站的地方      // 走近了才出现，门口看左上角就够了
  const bit = (i, on, x, yy, z, w, h, d) => bits.setMatrixAt(i, _m.compose(_v.set(x, yy, z), _q, on ? _s.set(w, h, d) : _s.setScalar(0)));
  return {
    say, pos, val: () => val, top: () => H,
    set(v, o = {}) {
      const first = val === null; val = v == null ? null : clamp(v); moving = true;
      if (val === null) { tidy = false; say(); return; }
      if (o.tidy) { tidy = true; tidying = 0.0001; } else if (val * FULL > H + 0.004) tidy = false;
      if (first && W.t < 1) H = val * FULL;                              // 中途打开：直接是现在的高度
      saidH = H; say();
    },
    update(dt) {
      if (!moving) return;
      const goal = val === null ? 0 : val * FULL; H = damp(H, goal, tidying ? 5 : 1.6, dt);
      let press = 0; if (tidying) { tidying += dt; press = W.reduce ? 0 : Math.sin(clamp(tidying / 0.9) * PI * 2) * 0.05 * (1 - clamp(tidying / 0.9)); if (tidying > 1.6) tidying = 0; }
      g.visible = H > 0.001; let busy = Math.abs(H - goal) > 0.0004 || tidying > 0, tj = 0, tl = layers[0];
      layers.forEach((q, i) => {
        const s = clamp((H - q.y) / q.h), want = tidy ? 0.06 : s <= 0 ? 1 : q.messy; if (Math.abs(q.messy - want) > 0.002) { q.messy = s <= 0 && !tidy ? 1 : damp(q.messy, want, 6, dt); busy = true; }
        const j = q.messy, e = q.kind === 'folder' ? 0.014 : 0, on = s > 0.02 ? 1 : 0, z1 = q.z * j + PD / 2; if (on) { tl = q; tj = j; }
        _q.setFromEuler(_e.set(0, q.ry * j, 0)); mesh.setMatrixAt(i, _m.compose(_v.set(q.x * j, (q.y + q.h * s / 2) * (1 - press), q.z * j), _q, _s.set((PW + e) * on, Math.max(q.h * s * 0.94, 1e-5), (PD + e) * on)));
        bit(i, q.tab && s > 0.6, q.x * j + q.tx * PW, q.y + q.h * s / 2, z1 + 0.004 + e / 2, 0.024, 0.0022, 0.026); bit(N + i, q.clip && s > 0.9, q.x * j - q.tx * PW * 0.8, q.y + q.h / 2, z1 - 0.004, 0.026, q.h + 0.004, 0.016);
      });
      _q.setFromEuler(_e.set(0, tl.ry * tj, 0)); bit(N * 2, tidy && H < 0.16 && H > 0.004 && (!tidying || tidying > 0.8), 0.05, H / 2, 0, 0.024, H + 0.003, PD + 0.006);                 // 理好以后扎一条带子
      mesh.instanceMatrix.needsUpdate = bits.instanceMatrix.needsUpdate = true; page.position.set(tl.x * tj, H * (1 - press) + 0.0006, tl.z * tj); page.rotation.y = tl.ry * tj; shade.visible = H > 0.004;
      if (val !== null && Math.abs(H - saidH) > 0.012) { saidH = H; say(); }
      if (!busy) { moving = false; if (val !== null) say(); }
    },
  };
}

// ==================== 输出内容：摆在总管台正面靠外的那道皮垫上 ====================
const TAG = [0.17, 0.042], PPM = 1900, CW = 384, CH = 512;     // 每件东西一张画布：上面是正面，底下一条是名签
const FACE = { page: [0.198, 0.148], file: [0.15, 0.196], image: [0.168, 0.128], folder: [0.112, 0.066], edit: [0.17, 0.13], note: [0.145, 0.19], stop: [0.042, 0.042] };
const itemGeos = {}, one = k => k.done()[0].geometry;           // 单件的零件都用半光漆，合成一个几何体
function itemGeo(kind) {
  if (itemGeos[kind]) return itemGeos[kind];
  const k = new Kit(null), S = o => ({ m: 'satin', ...o }), [fw, fh] = FACE[kind], faces = []; let top = 0.2, right = 0.09;
  const face = (x, y, z, rx = 0, bend = 0) => {
    const g = new THREE.PlaneGeometry(fw, fh, 1, bend ? 8 : 1), p = g.attributes.position; if (bend) { for (let i = 0; i < p.count; i++) { const t = p.getY(i) / fh + 0.5; p.setZ(i, -bend * t * t); } g.computeVertexNormals(); }
    for (let i = 0, uv = g.attributes.uv; i < uv.count; i++) uv.setXY(i, uv.getX(i) * fw * PPM / CW, 1 - (1 - uv.getY(i)) * fh * PPM / CH);
    if (rx) g.rotateX(rx); g.translate(x, y, z); const ni = g.toNonIndexed(); g.dispose(); faces.push(ni);
  };
  const lean = (rx, y, z, fn) => k.at(0, y, z, 0, fn, { rx }), up = (a, l) => [l * Math.cos(a), l * Math.sin(a)];
  if (kind === 'page') {                                        // 网页：立在木座上的一块小屏
    const a = -0.22; lean(a, 0.022, 0.01, () => k.plate(0.216, 0.166, 0.013, 0.012, INK, 0, 0.083, 0, S({ bev: 0.003, curve: 4 }))); k.top(0.13, 0.075, 0.022, 0.018, OAK2, 0, 0.011, -0.008, S({ bev: 0.004, curve: 4 })); k.box(0.05, 0.09, 0.008, ALU, 0, 0.05, -0.034, S({ rx: 0.35, r: 0.003 }));
    const [cy, cz] = up(a, 0.083); face(0, 0.022 + cy - Math.sin(a) * 0.007, 0.01 + cz + Math.cos(a) * 0.007, a); top = 0.185; right = 0.103;
  } else if (kind === 'file') {
    const a = -0.13; lean(a, 0.012, 0.006, () => k.plate(fw, fh, 0.005, 0.008, '#FFFDF6', 0, fh / 2, 0, S({ bev: 0.0015, curve: 4 }))); k.top(0.12, 0.05, 0.026, 0.01, OAK2, 0, 0.013, 0, S({ bev: 0.004, curve: 4 }));
    const [cy, cz] = up(a, fh / 2); face(0, 0.012 + cy, 0.006 + cz + 0.0031, a); top = 0.205; right = 0.07;
  } else if (kind === 'image') {                                // 图片：木相框，背后再压两张冲印出来的
    const a = -0.2; lean(a, 0.004, 0.02, () => { k.plate(0.206, 0.166, 0.016, 0.006, OAK2, 0, 0.083, 0, S({ bev: 0.004, curve: 3 })); k.box(0.184, 0.144, 0.004, '#FFFDF6', 0, 0.083, 0.0076, S({ r: 0.0005 })); }); k.box(0.04, 0.13, 0.008, OAK2, 0, 0.062, -0.04, S({ rx: 0.3, r: 0.003 }));
    k.box(0.1, 0.0016, 0.075, '#FFFFFF', 0.052, 0.001, 0.068, S({ r: 0, ry: 0.35 })); k.box(0.09, 0.0018, 0.064, '#9DB9DC', 0.052, 0.0014, 0.068, S({ r: 0, ry: 0.35 }));
    const [cy, cz] = up(a, 0.083); face(0, 0.004 + cy + 0.002, 0.02 + cz + 0.01, a); top = 0.17; right = 0.1;
  } else if (kind === 'folder') {                               // 文件夹：带盖子和拉手的档案盒
    k.box(0.172, 0.15, 0.108, '#F0D2AA', 0, 0.075, -0.005, S({ r: 0.004 })); k.box(0.18, 0.034, 0.116, SLATE, 0, 0.158, -0.005, S({ r: 0.005 })); k.box(0.12, 0.074, 0.003, ALU, 0, 0.086, 0.0495, S({ r: 0.001 }));
    k.ring(0.011, 0.0028, SLATE, 0, 0.03, 0.051, S({ k: 6, n: 18 })); face(0, 0.086, 0.0515); top = 0.178; right = 0.085;
  } else if (kind === 'edit') {                                 // 改动：对折立着的卡
    const a = -0.42; lean(a, 0, 0.055, () => k.box(0.176, 0.136, 0.0025, '#FFF6E6', 0, 0.068, 0, S({ r: 0.0005 }))); lean(-a, 0, -0.055, () => k.box(0.176, 0.136, 0.0025, KRAFT, 0, 0.068, 0, S({ r: 0.0005 })));
    const [cy, cz] = up(a, 0.068); face(0, cy + 0.001, 0.055 + cz + 0.0018, a); top = 0.128; right = 0.085;
  } else if (kind === 'note') {
    const a = -0.1; face(0, 0.014 + fh / 2, 0.02, a, 0.05); const g = faces[0].clone(), q = g.attributes.position.array; for (let i = 0; i < q.length; i += 9) for (let j = 0; j < 3; j++) { const t = q[i + j]; q[i + j] = q[i + 3 + j]; q[i + 3 + j] = t; } g.computeVertexNormals(); k.put(g, '#F4E8D4', 0, 0, -0.0008, S());
    k.cyl(0.011, 0.011, 0.11, SLATE, 0, 0.011, 0.022, S({ rz: PI / 2 })); top = 0.205; right = 0.07;
  } else {
    k.cyl(0.05, 0.055, 0.012, GREY, 0, 0.006, -0.005, S({ n: 24 })); k.cyl(0.007, 0.007, 0.08, GREY, 0, 0.045, -0.005, S()); const o = new THREE.CylinderGeometry(0.082, 0.082, 0.01, 8, 1); o.rotateY(PI / 8); o.rotateX(PI / 2); k.put(o, GREY, 0, 0.142, -0.005, S());
    face(0, 0.142, 0.0006); top = 0.218; right = 0.07;
  }
  k.at(0, 0.004, 0.112, 0, () => k.box(TAG[0] + 0.006, TAG[1] + 0.006, 0.004, SLATE, 0, 0.022, 0, S({ r: 0.0018 })), { rx: -0.62 });
  const t = new THREE.PlaneGeometry(...TAG); for (let i = 0, uv = t.attributes.uv; i < 4; i++) uv.setXY(i, 0.01 + uv.getX(i) * 0.98, uv.getY(i) * CW * TAG[1] / TAG[0] / CH);
  t.translate(0, 0.022, 0.0024); t.rotateX(-0.62); t.translate(0, 0.004, 0.112); const ti = t.toNonIndexed(); t.dispose(); faces.push(ti);
  const faceGeo = mergeGeometries(faces); for (const f of faces) f.dispose();
  return itemGeos[kind] = { body: one(k), face: faceGeo, top, right };
}
const EXT = { js: 'orange', ts: 'sky', css: 'sky', html: 'orange', md: 'navy', json: 'navy', py: 'sky' };
function paintItem(g, w, h, f) {
  g.fillStyle = PAL.milk; g.fillRect(0, 0, w, h); if (!f) return; f = { ...f, name: String(f.name ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '' };       // 名签只写文件名，不写整条路径
  const kind = FACE[f.kind] ? f.kind : 'file', W0 = FACE[kind][0] * PPM, H0 = FACE[kind][1] * PPM, bar = (x, y, bw, bh, c, r = bh / 2) => { g.fillStyle = PAL[c] ?? c; roundRect(g, x, y, bw, bh, r); g.fill(); };
  const ext = /\.([a-z0-9]{1,5})$/i.exec(f.name ?? '')?.[1]?.toLowerCase() ?? ''; if (hide) f = { ...f, name: veil(f.name), draw: null, photo: null };
  g.save(); g.beginPath(); g.rect(0, 0, W0, H0); g.clip(); g.textBaseline = 'middle';
  if (f.draw) f.draw(g, W0, H0);
  else if (f.photo) g.drawImage(f.photo, 0, 0, W0, H0);
  else if (kind === 'page') {
    g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, W0, H0); g.fillStyle = PAL.navy; g.fillRect(0, 0, W0, 34); ['orange', 'apricot', 'milk'].forEach((c, i) => { g.fillStyle = PAL[c]; g.beginPath(); g.arc(20 + i * 20, 17, 6, 0, 7); g.fill(); });
    g.fillStyle = PAL.milk; g.fillText(fit(g, f.name, W0 - 100, 20, 16, FONT.code, 500), 84, 18);
    bar(22, 56, W0 - 44, 104, 'apricot', 12); bar(42, 80, 130, 20, 'navy'); bar(42, 110, 90, 12, '#fff'); bar(42, 132, 58, 16, 'orange'); g.fillStyle = '#fff'; g.beginPath(); g.arc(W0 - 84, 108, 34, 0, 7); g.fill();
    for (let i = 0; i < 3; i++) { const x = 22 + i * (W0 - 32) / 3; bar(x, 176, (W0 - 62) / 3, 46, ['#DDEBFB', '#FBE6D2', '#E3F3EA'][i], 8); bar(x, 234, (W0 - 62) / 3, 9, '#C9CFE0'); bar(x, 250, (W0 - 62) / 3 * 0.6, 9, '#DDE1EC'); }
  } else if (kind === 'file') {
    g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, W0, H0); g.fillStyle = PAL.navy; g.fillRect(0, 0, W0, 92); g.fillStyle = PAL[EXT[ext]] === PAL.navy || !EXT[ext] ? PAL.apricot : PAL[EXT[ext]]; g.fillRect(0, 92, W0, 9);
    g.fillStyle = PAL.milk; g.textAlign = 'left'; const e = ext ? ext.toUpperCase() : zh.of('封面')`文件`; font(g, 60, FONT.head, 400); g.fillText(e, 20, 49);
    [[0, .5], [1, .62], [1, .4], [2, .5], [1, .3], [0, .22]].forEach(([n, l], i) => { bar(20 + n * 24, 126 + i * 27, W0 * l * 0.45, 11, i % 3 ? '#B9C3DC' : 'orange'); bar(20 + n * 24 + W0 * l * 0.45 + 10, 126 + i * 27, W0 * l * 0.4, 11, '#D9DEEA'); });
    g.fillStyle = PAL.navy; g.textAlign = 'center'; g.fillText(fit(g, f.name, W0 - 24, 30, 20, FONT.code, 500), W0 / 2, H0 - 50); g.textAlign = 'left';
  } else if (kind === 'image') {
    const s = g.createLinearGradient(0, 0, 0, H0); s.addColorStop(0, '#8CC8F5'); s.addColorStop(1, '#FFE9D2'); g.fillStyle = s; g.fillRect(0, 0, W0, H0); g.fillStyle = '#FFF8EC'; g.beginPath(); g.arc(W0 * .7, H0 * .34, 26, 0, 7); g.fill();
    for (const [c, a, b, p] of [['#9DB4E6', .62, .2, 1], ['#6C82C2', .76, .14, 2.4], ['#3C4C8C', .9, .08, 4]]) { g.fillStyle = c; g.beginPath(); g.moveTo(0, H0); for (let x = 0; x <= W0; x += 6) g.lineTo(x, H0 * (a - b * Math.abs(Math.sin(x / W0 * 4 + p)))); g.lineTo(W0, H0); g.fill(); }
  } else if (kind === 'folder') { g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, W0, H0); g.fillStyle = PAL.navy; g.textAlign = 'center'; g.fillText(fit(g, f.name, W0 - 20, 38, 22, FONT.body, 700), W0 / 2, H0 / 2 - 8); bar(30, H0 - 34, W0 - 60, 5, 'orange'); g.textAlign = 'left'; }
  else if (kind === 'edit') {
    g.fillStyle = '#FFF6E6'; g.fillRect(0, 0, W0, H0); g.fillStyle = PAL.navy; g.fillRect(0, 0, W0, 12); bar(24, 36, 150, 13, '#C3CBDF'); bar(24, 64, 210, 13, '#C3CBDF'); g.fillStyle = PAL.melon; g.fillRect(18, 69, 222, 4);
    bar(14, 94, W0 - 28, 42, '#FFD9B0', 8); bar(56, 108, 200, 14, 'navy'); g.fillStyle = PAL.navy; font(g, 36, FONT.body); g.fillText('+', 26, 113); bar(24, 160, 180, 13, '#C3CBDF'); bar(24, 188, 120, 13, '#C3CBDF');
    g.save(); g.translate(W0 - 56, 190); g.rotate(-0.75); g.fillStyle = PAL.orange; g.fillRect(-9, -42, 18, 58); g.fillStyle = PAL.navy; g.fillRect(-9, -52, 18, 12); g.fillStyle = PAL.milk; g.beginPath(); g.moveTo(-9, 16); g.lineTo(9, 16); g.lineTo(0, 34); g.fill(); g.restore();
  } else if (kind === 'note') { g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, W0, H0); bar(24, 30, 120, 18, 'navy'); [.8, .72, .8, .5, 0, .78, .6].forEach((l, i) => l && bar(24, 76 + i * 30, (W0 - 48) * l, 10, '#C3CBDF')); bar(24, 296, 54, 10, 'orange'); }

  g.restore();
  const th = w * TAG[1] / TAG[0], y = h - th; g.fillStyle = PAL.milk; g.fillRect(0, y, w, th); g.fillStyle = PAL.navy; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(fit(g, f.name || (kind === 'stop' ? zh`已停止` : ''), w - 26, 52, 32, FONT.body, 700), w / 2, y + th / 2 + 2); g.textAlign = 'left';
}

// 一件一格，沿台沿排成一道弧，都朝着来看的人。五格放不下的收进最后一格的小纸箱
function makeGoods({ root }) {
  const b = W.layout.boss, q = W.mods.boss?.goods ?? { a: b.talk, half: 23, r: b.r - 0.215, y: b.lift + b.h + 0.003, face: b.r - 0.088, low: b.lift + 0.38 }, a0 = b.ry + q.a * PI / 180, R0 = q.r, WIDE = 2 * R0 * q.half * PI / 180 - 0.04, SLOT = 5;
  const g = group(root, b.x, q.y, b.z, a0, 'goods');                            // 原点在环心：+z 朝外，+x 是你看过去的右手边
  const at = (x, y, r = R0, o = v3()) => o.set(b.x + Math.sin(a0 + x / R0) * r, y, b.z + Math.cos(a0 + x / R0) * r), onArc = (o, x, y, r = R0) => { o.position.set(Math.sin(x / R0) * r, y, Math.cos(x / R0) * r); o.rotation.y = x / R0; };
  const glow = fn => { const k = new Kit(null); fn(k, { m: 'glow', power: 1 }); return one(k); };
  const dots = new THREE.InstancedMesh(glow((k, o) => { k.cyl(0.0095, 0.0095, 0.006, PAL.pink, 0, 0, 0, { ...o, rx: PI / 2 }); k.ring(0.0162, 0.0021, PAL.pink, 0, 0, 0, { ...o, k: 5, n: 24 }); }), surf('glow'), SLOT); dots.frustumCulled = false; for (let i = 0; i < SLOT; i++) dots.setMatrixAt(i, _m.makeScale(0, 0, 0)); dots.instanceMatrix.needsUpdate = true; g.add(dots);
  const dotWas = Array(SLOT).fill(false), dotPos = Array.from({ length: SLOT }, () => [0, 0, 0, 0, 0]);
  const mark = add(g, glow((k, o) => k.box(0.19, 0.005, 0.011, PAL.orange, 0, 0.0025, 0, { ...o, r: 0.002 })), surf('glow'), 0, 0, 0, { cast: false }); mark.visible = false;      // 看到哪件，哪件跟前亮一道橙线
  const pool = [], live = [], leaving = []; let more = 0, count = 0, news = 0, early = false, sel = -1, loud = false, crateX = 0, crateS = 1, crateUp = 0;
  const take = () => { const it = pool.pop(); if (it) return it; const r = group(g), sheet = canvasTex(CW, CH, paintItem), body = add(r, quad, surf('satin')), face = add(r, quad, paper(sheet.tex, 1.6), 0, 0, 0, { cast: false }); return { root: r, sheet, body, face }; };
  // 相框里放真图：只取本机给的，缩成相框那么大再留下；取不到就还是那张示意画
  const photo = it => {
    const f = it.f; if (f.kind !== 'image' || f.draw || f.photo !== undefined || !f.url || !(/^(blob|data):/.test(f.url) || new URL(f.url, location.href).origin === location.origin)) return; f.photo = null; const i = new Image();
    i.onload = () => { const w = FACE.image[0] * PPM, h = FACE.image[1] * PPM, k = Math.max(w / i.naturalWidth, h / i.naturalHeight), c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(i, (w - i.naturalWidth * k) / 2, 0, i.naturalWidth * k, i.naturalHeight * k); f.photo = c; live.find(x => x.f === f)?.sheet.paint(f); }; i.src = f.url;      // 载好的时候，它可能已经挪了位置
  };
  const crate = group(g); crate.visible = false; { const k = new Kit(crate), p = { m: 'paper', r: 0.002 }; k.box(0.172, 0.13, 0.16, KRAFT, 0, 0.065, 0, p); k.box(0.18, 0.01, 0.168, '#D9B58B', 0, 0.134, 0.001, { ...p, r: 0.003 }); k.box(0.034, 0.0112, 0.169, '#F6E7CF', 0, 0.134, 0.001, { ...p, r: 0.001 }); k.done(); }
  const crateFace = canvasTex(384, 288, (c, w2, h2) => { c.fillStyle = KRAFT; c.fillRect(0, 0, w2, h2); if (!more) return; c.fillStyle = PAL.milk; roundRect(c, 24, 28, w2 - 48, h2 - 56, 18); c.fill(); c.fillStyle = PAL.navy; c.textAlign = 'center'; c.textBaseline = 'middle'; font(c, 76, FONT.head, 400); c.fillText(zh.of('纸箱')`另有`, w2 / 2, 90); c.fillText(fit(c, zh.of('纸箱')`${more} 个`, w2 - 64, 118, 70, FONT.head, 400), w2 / 2, 188); });
  add(crate, new THREE.PlaneGeometry(0.17, 0.128), paper(crateFace.tex, 0.5), 0, 0.065, 0.0806, { cast: false });
  const say = () => !count ? W.mods.label?.drop?.('goods') : label('goods', { text: news && news < count ? zh`输出内容新增 ${news} 个` : early ? zh`最近输出内容 ${count} 个` : zh`输出内容 ${count} 个`, pos: at(0, q.low, q.face).toArray(), ry: a0, h: 0.12, near: 6.5, ink: 'milk' });      // 印在台子正面的皮软包上
  const arrange = () => {                                                       // 件数少就摆大一点、松一点
    const n = Math.max(1, live.length + (more > 0 ? 1 : 0)), pitch = Math.min(0.3, WIDE / n), sc = Math.min(1.2, pitch / 0.215); live.forEach((it, i) => { it.tx = (i - (n - 1) / 2) * pitch; it.sc = sc; if (it.x === undefined) it.x = it.tx; }); crateX = (live.length - (n - 1) / 2) * pitch; crateS = Math.min(1.15, sc);
  };
  W.hot.push({ id: 'goods', name: zh.of('去看')`输出内容`, verb: zh`看看`, pos: at(0, q.y + 0.1), r: 1.9, box: [-1, 1].flatMap(s => [R0 - 0.1, R0 + 0.16].flatMap(r => [0, 0.26].map(h => at(s * WIDE / 2, q.y + h, r)))), off: () => !live.length, act: () => bus.emit('use', 'goods') });
  return {
    say, pick(i = -1) { sel = i; }, picked(o = v3()) { return sel < 0 ? null : this.topOf(sel, o); }, repaint() { for (const it of live) it.sheet.paint(it.f); },
    topOf(i, o = v3()) { const it = live[i]; return it ? at(it.x, q.y + it.G.top * it.sc, R0, o) : at(crateX, q.y + 0.14 * crateS, R0, o); },
    markOf(i, o = v3()) { const it = live[i], s = it ? it.sc : crateS; return at(it ? it.x : crateX, q.y + 0.003, R0 + 0.143 * s, o); },
    set(files, { show = false, hop, early: some = false } = {}) {                                    // show：当着你的面一件件摆上，每件落下响一声；不写就是本来就在那儿的。hop：早就在台上、这会儿要轻轻跳一下的
      const all = files ?? [], list = all.length > SLOT ? all.slice(0, SLOT - 1) : all, keep = new Map(live.map(it => [it.key, it])), same = {}; let born = 0;
      more = all.length - list.length; count = all.filter(f => f.kind !== 'stop').length; news = all.filter(f => f.kind !== 'stop' && f.fresh !== false).length; live.length = 0; loud = show; early = some; let k = 0; if (!all.length) sel = -1;      // early：小模组的账不全，这几个只是最近的
      for (const f of list) {
        const base = f.kind + '|' + (f.path ?? f.name), id = base + '#' + (same[base] = (same[base] ?? 0) + 1); let it = keep.get(id);        // 同名的也各算一件
        if (it) { keep.delete(id); if (show && f.fresh !== false && (it.f !== f || hop?.includes(f))) it.hop = -0.1 * k++; if (it.f !== f && (it.f.path !== f.path || !f.url)) it.sheet.paint(f); }      // 同名的换了先后，画面跟着换；同一张图又写了一次的，新的载好了再换
        else {
          it = take(); const G = itemGeo(FACE[f.kind] ? f.kind : 'file'); Object.assign(it, { key: id, x: undefined, hop: undefined, G, age: show ? -0.1 - 0.22 * born++ : 0, up: 0, down: !show }); it.root.visible = false;
          it.body.geometry = G.body; it.face.geometry = G.face; it.sheet.paint(f); needFont(`700 40px ${FONT.body}`, f.name ?? '').then(() => { if (it.key === id) it.sheet.paint(it.f); });
        }
        it.f = f; live.push(it); photo(it);
      }
      for (const it of keep.values()) { it.away = 0; leaving.push(it); } if (more) crateFace.paint(); arrange(); say();
    },
    update(dt) {
      live.forEach((it, i) => {
        it.age += dt; if (it.age < 0) return; it.x = damp(it.x, it.tx, 9, dt); it.root.visible = true; it.up = damp(it.up, sel === i ? 1 : 0, 12, dt);
        if (it.hop !== undefined && ((it.hop += dt) > 0.3 || W.reduce)) { it.hop = undefined; it.age = 0.17; it.down = false; }      // 跳完落地，和刚摆上来时一样压一下、响一声
        const a = it.age, fall = W.reduce ? 1 : clamp(a / 0.17), hit = W.reduce ? 0 : Math.sin(clamp((a - 0.17) / 0.17) * PI) * 0.06, s = it.sc * Math.min(1, 0.6 + a * 5) * (1 + 0.07 * it.up);
        onArc(it.root, it.x, 0.12 * (1 - fall * fall) + 0.028 * it.up + (it.hop > 0 ? 0.05 * Math.sin(it.hop / 0.3 * PI) : 0)); it.root.scale.set(s * (1 + hit * 0.5), s * (1 - hit), s * (1 + hit * 0.5)); it.face.material.emissiveIntensity = toneK * (1.6 + 0.35 * it.up);
        if (!it.down && a > 0.17) { it.down = true; if (loud) bus.emit('goods:land', at(it.x, q.y)); }
      });
      let dotsDirty = false;
      for (let i = 0; i < SLOT; i++) {                                            // 粉色圆点：新输出内容，还没看
        const it = live[i], s = it && it.f.fresh !== false && it.root.visible ? it.root.scale.x : 0;
        if (!s) { if (dotWas[i]) { dots.setMatrixAt(i, _m.makeScale(0, 0, 0)); dotWas[i] = false; dotsDirty = true; } continue; }
        const o = it.root, r = o.rotation.y, x = it.G.right * s, z = (it.f.kind === 'folder' ? 0.058 : 0.02) * s;
        const px = o.position.x + x * Math.cos(r) + z * Math.sin(r), py = o.position.y + (it.G.top - 0.005) * s, pz = o.position.z - x * Math.sin(r) + z * Math.cos(r);
        const prev = dotPos[i];
        if (!dotWas[i] || Math.abs(prev[0] - px) > 1e-5 || Math.abs(prev[1] - py) > 1e-5 || Math.abs(prev[2] - pz) > 1e-5 || Math.abs(prev[3] - s) > 1e-5 || Math.abs(prev[4] - r) > 1e-5) {
          dotWas[i] = true; prev[0] = px; prev[1] = py; prev[2] = pz; prev[3] = s; prev[4] = r;
          _q.setFromEuler(_e.set(0, r, 0)); dots.setMatrixAt(i, _m.compose(_v.set(px, py, pz), _q, _s.setScalar(s)));
          dotsDirty = true;
        }
      }
      if (dotsDirty) dots.instanceMatrix.needsUpdate = true;
      for (let i = leaving.length - 1; i >= 0; i--) { const it = leaving[i]; it.away += dt / 0.38; const k = ease.in(clamp(it.away)); it.root.position.y = k * 0.32; it.root.scale.setScalar(it.sc * (1 - k)); it.root.rotation.y = it.x / R0 + k * 0.8; if (it.away >= 1) { it.root.visible = false; pool.push(it); leaving.splice(i, 1); } }
      const on = more > 0 && (live[live.length - 1]?.age ?? 1) > 0.16, boxed = on && sel >= live.length, cs = damp(crate.visible ? crate.scale.x : 0.01, on ? crateS : 0, on ? 14 : 18, dt); crate.visible = on || cs > 0.03; crate.scale.setScalar(Math.max(cs, 0.01)); crateUp = damp(crateUp, boxed ? 1 : 0, 12, dt); onArc(crate, crateX, 0.028 * crateUp);
      const it = live[sel]; mark.visible = boxed || !!it?.root.visible; if (mark.visible) { const s = boxed ? crateS : it.sc; onArc(mark, boxed ? crateX : it.x, 0.0006, R0 + 0.143 * s); mark.scale.x = s; }
    },
  };
}

// ==================== 贩卖机 ====================
// 三排八列，每样饮料的位子就是一个后台任务：在跑的那格亮起来慢慢转，做完掉到取物口，失败的歪在架上打叉
const COLS = 8, SLOTS = COLS * 3, ROWS = [1.418, 1.176, 0.94], TALL = [0.205, 0.122, 0.104], FAT = [0.0325, 0.033, 0.0265];   // 上排大瓶、中排易拉罐、下排小罐，都是真实尺寸
const lathe = pts => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(...p)), 16), top = pts.at(-1)[1], u = g.attributes.uv; for (let i = 0; i < u.count; i++) u.setY(i, g.attributes.position.getY(i) / top); return g.translate(0, -top / 2, 0); };
const drinks = () => [
  lathe([[0, 0], [0.026, 0], [0.0315, 0.005], [0.0325, 0.02], [0.0325, 0.058], [0.0308, 0.063], [0.0325, 0.068], [0.0325, 0.128], [0.0305, 0.146], [0.02, 0.172], [0.0128, 0.182], [0.0128, 0.186], [0.0148, 0.187], [0.0148, 0.203], [0.013, 0.205], [0, 0.205]]),
  lathe([[0, 0], [0.026, 0], [0.033, 0.007], [0.033, 0.106], [0.027, 0.118], [0.0275, 0.122], [0.0245, 0.122], [0.024, 0.119], [0, 0.119]]),
  lathe([[0, 0], [0.022, 0], [0.0265, 0.005], [0.0265, 0.092], [0.0225, 0.1], [0.023, 0.104], [0.0205, 0.104], [0.02, 0.101], [0, 0.101]]),
];
function paintDrinks(c, w, h) {
  const s = w / COLS, H = h / 3, M = '#DCE1E8';
  const D = [
    [['#B9C98A', '#4E8A55', '#FFF8EC', 3], ['#C08A52', '#8A4B2A', '#FFF1DA', 5], ['#DCEBF4', '#3F8FCB', '#FFFFFF', 1], ['#FFB765', '#F08A24', '#FFF8EC', 0], ['#E3C4A0', '#A8693F', '#FFF8EC', 4], ['#F9E39A', '#E3B92E', '#FFFFFF', 0], ['#EAF0F5', '#5C6BA8', '#FFFFFF', 6], ['#D6B7C9', '#A85A7E', '#FFF8EC', 2]],
    [['#F39A3D', '#FFF8EC', '#C96A1E', 0], ['#5AA5DC', '#FFFFFF', '#2E6FA8', 1], ['#FFF3DF', '#D9607E', '#D9607E', 2], ['#8CBF9A', '#FFF8EC', '#4E8A55', 3], ['#3E4C7E', '#FFD0A6', '#FFD0A6', 4], ['#F4F6F8', '#5C6BA8', '#E07A5A', 6], ['#F5D465', '#FFFFFF', '#B98A1E', 0], ['#C9B9EC', '#FFFFFF', '#7A62B8', 5]],
    [['#6B4632', '#E9CFA8', '#E9CFA8', 7], ['#EADBC4', '#8A5F42', '#8A5F42', 7], ['#33405F', '#D9DEE8', '#D9DEE8', 6], ['#B5794A', '#FFF1DA', '#FFF1DA', 7], ['#8E3B35', '#F6E2C4', '#F6E2C4', 4], ['#F1E8DA', '#6FA477', '#6FA477', 3], ['#54392B', '#C9A873', '#C9A873', 1], ['#D9B48F', '#6B4632', '#6B4632', 2]],
  ];
  const art = (n, a, b) => {
    c.lineCap = 'round'; c.lineWidth = 6; c.fillStyle = b; c.strokeStyle = b;
    if (n === 0) { c.beginPath(); c.arc(0, 0, 32, 0, 7); c.fill(); c.fillStyle = a; c.beginPath(); c.arc(0, 0, 25, 0, 7); c.fill(); c.strokeStyle = b; c.lineWidth = 4; for (let i = 0; i < 4; i++) { c.rotate(PI / 4); c.beginPath(); c.moveTo(-24, 0); c.lineTo(24, 0); c.stroke(); } }
    if (n === 1) for (let i = 0; i < 3; i++) { c.beginPath(); for (let u = -34; u <= 34; u += 4) c.lineTo(u, -20 + i * 20 + Math.sin(u / 8) * 6); c.stroke(); }
    if (n === 2) for (const [u, v] of [[-15, -10], [6, -16], [-4, 7], [17, 4], [4, 24]]) { c.beginPath(); c.arc(u, v, 10, 0, 7); c.fill(); }
    if (n === 3) for (const r of [-0.5, 0.5]) { c.save(); c.rotate(r); c.beginPath(); c.moveTo(0, 26); c.quadraticCurveTo(22, -4, 0, -32); c.quadraticCurveTo(-22, -4, 0, 26); c.fill(); c.restore(); }
    if (n === 4) { c.beginPath(); for (let i = 0; i < 10; i++) { const q = i % 2 ? 14 : 32, t = i / 10 * 6.283 - 1.57; c.lineTo(Math.cos(t) * q, Math.sin(t) * q); } c.fill(); }
    if (n === 5) { c.beginPath(); c.moveTo(-36, 24); c.lineTo(-10, -20); c.lineTo(6, 4); c.lineTo(16, -10); c.lineTo(36, 24); c.fill(); }
    if (n === 6) for (let i = -2; i <= 2; i++) { c.save(); c.translate(i * 15, 0); c.rotate(0.35); c.fillRect(-4, -34, 8, 68); c.restore(); }
    if (n === 7) { c.save(); c.rotate(0.5); c.beginPath(); c.ellipse(0, 0, 21, 31, 0, 0, 7); c.fill(); c.strokeStyle = a; c.lineWidth = 5; c.beginPath(); c.moveTo(-3, -28); c.quadraticCurveTo(9, 0, -3, 28); c.stroke(); c.restore(); }
  };
  D.forEach((row, r) => row.forEach(([a, b, t, n], i) => {
    c.save(); c.translate(i * s, r * H); c.beginPath(); c.rect(0, 0, s, H); c.clip(); c.fillStyle = a; c.fillRect(0, 0, s, H);
    const y0 = r ? 0.14 : 0.37, y1 = r ? 0.92 : 0.74; if (!r) { c.fillStyle = 'rgba(255,255,255,.22)'; c.fillRect(0, 0, s, H * 0.3); c.fillStyle = b; c.fillRect(0, H * y0, s, H * (y1 - y0)); c.fillStyle = i % 2 ? '#FFFFFF' : b; c.fillRect(0, 0, s, H * 0.095); } else { c.fillStyle = M; c.fillRect(0, 0, s, H * 0.1); c.fillRect(0, H * 0.955, s, H); }
    for (const x of [s * 0.25, s * 0.75]) { c.save(); c.translate(x, H * (r ? 0.46 : 0.5)); const q = r ? 1 : 0.8; c.scale(q, q); art(n, r ? a : b, r ? b : t); c.restore(); c.fillStyle = r ? t : t; roundRect(c, x - 26, H * (r ? 0.74 : 0.65), 52, 10, 4); c.fill(); c.globalAlpha = 0.6; roundRect(c, x - 18, H * (r ? 0.74 : 0.65) + 16, 36, 5, 2); c.fill(); c.globalAlpha = 1; }      // 每种图案画两遍，转到哪边都看得见
    c.restore();
  }));
}
function makeVend(V, { K, root, print, printMat }) {
  const fy = W.layout.floorY(V.x, V.z), S = [V.w / 0.98, V.h / 1.9, V.d / 0.72], g = place(V, fy, 'vend'); g.scale.set(...S);     // 按 0.98×1.9×0.72 画，尺寸变了整体缩
  const F = 0.36, WIN = [-0.43, 0.872, 0.86, 0.79], PORT = [-0.27, 0.13, 0.54, 0.19], X = i => (i - (COLS - 1) / 2) * 0.1055, hole = ([x, y, w, h], cy, r) => roundShape(w, h, r, x, y - cy, THREE.Path), s = { m: 'satin' };
  K.at(V.x, fy, V.z, V.ry, () => {
    K.box(0.9, 0.06, 0.62, '#4A5570', 0, 0.03, -0.01, { ...s, r: 0.006 }); K.box(0.98, 1.84, 0.5, SHELL, 0, 0.98, -0.11, { ...s, r: 0.012 }); K.box(0.955, 1.81, 0.016, INK, 0, 0.98, 0.147, { ...s, r: 0 });   // 踢脚、机柜、门缝
    const door = roundShape(0.98, 1.84, 0.02); door.holes.push(hole(WIN, 0.98, 0.016), hole(PORT, 0.98, 0.014)); K.plate(0.98, 1.84, 0.206, 0.02, SHELL, 0, 0.98, 0.257, { ...s, shape: door, bev: 0.008, curve: 4 });
    for (const y of [0.32, 1.62]) K.cyl(0.012, 0.012, 0.09, ALU, -0.488, y, 0.15, { m: 'steel', n: 10 });                     // 门铰链
    // 橱窗的铝边框
    const [wx, wy, ww, wh] = WIN; for (const [w, h, x, y] of [[ww + 0.03, 0.014, 0, wy - 0.004], [ww + 0.03, 0.014, 0, wy + wh + 0.004], [0.014, wh, wx - 0.006, wy + wh / 2], [0.014, wh, -wx + 0.006, wy + wh / 2]]) K.box(w, h, 0.012, ALU, x, y, F + 0.002, { m: 'steel', r: 0.004 });
    // 三层货架：层板、挂价签的前沿
    ROWS.forEach((y, r) => { K.box(ww, 0.008, 0.1, '#EEF0F3', 0, y - 0.004, 0.2, { ...s, r: 0 }); K.box(ww, 0.056, 0.01, '#EEF0F3', 0, y - 0.028, 0.253, { ...s, r: 0.002 }); K.decal(printMat, uvOf(R[['tagA', 'tagB', 'tagC'][r]]), ww, 0.05, 0, y - 0.026, 0.2584); });
    K.box(ww, wh, 0.003, '#E9EDF2', 0, wy + wh / 2, 0.1565, { r: 0 });
    // 下半截：信息窗、投币区、海报、取物口
    K.plate(0.52, 0.146, 0.012, 0.014, INK, -0.17, 0.757, F + 0.003, { ...s, bev: 0.003 });
    K.decal(printMat, uvOf(R.money), 0.286, 0.22, 0.29, 0.722, F + 0.0065); K.box(0.3, 0.234, 0.008, ALU, 0.29, 0.722, F + 0.0016, { m: 'steel', r: 0.004 });
    K.box(0.122, 0.02, 0.018, '#3A4152', 0.219, 0.786, F + 0.012, { ...s, r: 0.006 }); K.box(0.092, 0.005, 0.004, INK, 0.219, 0.787, F + 0.021, { r: 0 });                                                                    // 纸币口
    K.box(0.056, 0.026, 0.012, ALU, 0.346, 0.775, F + 0.01, { m: 'metal', r: 0.008 }); K.box(0.034, 0.0045, 0.003, INK, 0.346, 0.775, F + 0.0165, { r: 0 });                                                                     // 投币口
    K.cyl(0.019, 0.021, 0.012, ALU, 0.345, 0.702, F + 0.012, { m: 'metal', rx: PI / 2, n: 24 }); K.box(0.012, 0.046, 0.012, ALU, 0.345, 0.69, F + 0.022, { m: 'metal', r: 0.004 });                                                   // 退币扳手
    K.plate(0.86, 0.236, 0.006, 0.01, ALU, 0, 0.482, F + 0.001, { m: 'steel', bev: 0.002 }); K.decal(printMat, uvOf(R.poster), 0.842, 0.22, 0, 0.482, F + 0.0048);
    K.box(PORT[2] + 0.03, 0.012, 0.022, ALU, 0, PORT[1] + PORT[3] + 0.002, F + 0.006, { m: 'steel' }); K.box(PORT[2] - 0.002, PORT[3], 0.004, '#3A4664', 0, PORT[1] + PORT[3] / 2, 0.1575, { r: 0 }); K.box(PORT[2] - 0.002, 0.006, 0.19, '#4A5570', 0, PORT[1] + 0.003, 0.255, { r: 0 });
    K.box(0.13, 0.1, 0.01, ALU, 0.375, 0.235, F + 0.002, { m: 'steel', r: 0.004 }); K.box(0.1, 0.062, 0.004, '#3A4664', 0.375, 0.236, F + 0.0065, { ...s, r: 0.002 }); K.box(0.1, 0.022, 0.012, ALU, 0.375, 0.256, F + 0.01, { m: 'metal', r: 0.004 });      // 退币盒
    for (let i = 0; i < 4; i++) K.box(0.5, 0.005, 0.003, '#8B93A6', 0, 0.078 + i * 0.011, F + 0.001, { r: 0 });
    K.decal(printMat, uvOf(R.label), 0.09, 0.06, 0.4905, 0.24, -0.05, { ry: PI / 2 }); for (let i = 0; i < 7; i++) K.box(0.003, 0.006, 0.26, '#B9BFCB', -0.4905, 0.2 + i * 0.022, -0.12, { r: 0 });          // 侧面：铭牌、散热缝
  }, { s: S });
  contact(g, 0.96, 0.7, { a: 0.4, soft: 0.16 });

  const headMat = W.airy(new THREE.MeshStandardMaterial({ map: print.tex, emissiveMap: print.tex, emissive: '#fff', emissiveIntensity: 0.1, roughness: 0.4 })), hg = new THREE.PlaneGeometry(0.86, 0.139), [u0, v0, u1, v1] = uvOf(R.head); for (let i = 0, u = hg.attributes.uv; i < 4; i++) u.setXY(i, lerp(u0, u1, u.getX(i)), lerp(v0, v1, u.getY(i)));
  add(g, hg, headMat, 0, 1.783, F + 0.0012, { cast: false });

  // 每格背后一块柔光板，中间亮、边上暗；最后一个是橱窗顶上的灯管
  const soft = canvasTex(64, 128, (c, w, h) => { const q = c.createRadialGradient(w / 2, h * 0.52, 4, w / 2, h * 0.52, h * 0.62); q.addColorStop(0, '#fff'); q.addColorStop(1, '#C9CBD0'); c.fillStyle = q; c.fillRect(0, 0, w, h); });
  const cells = new THREE.InstancedMesh(quad, new THREE.MeshBasicMaterial({ map: soft.tex }), SLOTS + 1), bays = [0.243, 0.186, 0.18]; for (let i = 0; i < SLOTS; i++) { const r = i / COLS | 0; cells.setMatrixAt(i, _m.makeScale(0.1055, bays[r], 1).setPosition(X(i % COLS), ROWS[r] + bays[r] / 2, 0.1585)); cells.setColorAt(i, _c.set(1, 1, 1)); } cells.setMatrixAt(SLOTS, _m.makeScale(0.82, 0.012, 1).setPosition(0, 1.654, 0.3)); cells.setColorAt(SLOTS, _c.set(1, 1, 1)); g.add(cells);
  // 每样东西下面一个选择键，有任务的那个亮白
  const keys = new THREE.InstancedMesh(new RoundedBoxGeometry(0.074, 0.021, 0.008, 1, 0.004), new THREE.MeshBasicMaterial(), SLOTS); for (let i = 0; i < SLOTS; i++) { keys.setMatrixAt(i, _m.makeTranslation(X(i % COLS), ROWS[i / COLS | 0] - 0.0415, 0.2585)); keys.setColorAt(i, _c.set(1, 1, 1)); } g.add(keys);
  const art = canvasTex(1792, 960, paintDrinks), canMat = { map: art.tex, roughness: 0.32, metalness: 0.08, emissiveMap: art.tex, emissive: '#fff', emissiveIntensity: 0.05 };
  const cans = drinks().map((geo, r) => { const q = sliced(geo, COLS, canMat); for (let i = 0; i < COLS; i++) q.cell(i, i / COLS + 0.002, (2 - r) / 3 + 0.002, 1 / COLS - 0.004, 1 / 3 - 0.004); g.add(q.mesh); return q.mesh; });

  // 玻璃：两道很淡的斜反光；取物口是一片推开的活门
  const shine = canvasTex(256, 256, (c, w, h) => { c.clearRect(0, 0, w, h); c.fillStyle = 'rgba(214,232,250,.05)'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(255,255,255,.13)'; c.beginPath(); c.moveTo(20, h); c.lineTo(110, 0); c.lineTo(160, 0); c.lineTo(70, h); c.fill(); c.fillStyle = 'rgba(255,255,255,.08)'; c.beginPath(); c.moveTo(92, h); c.lineTo(182, 0); c.lineTo(196, 0); c.lineTo(106, h); c.fill(); });
  const panes = [WIN, PORT].map(([x, y, w, h], i) => new THREE.PlaneGeometry(w, h).translate(x + w / 2, y + h / 2, i ? 0.346 : 0.35));
  const panesGeo = mergeGeometries(panes); for (const p of panes) p.dispose();
  add(g, panesGeo, new THREE.MeshBasicMaterial({ map: shine.tex, transparent: true, depthWrite: false }), 0, 0, 0, { cast: false, receive: false }).renderOrder = 3;
  const portGlow = new THREE.MeshBasicMaterial({ color: color('mint') }); add(g, new THREE.BoxGeometry(0.5, 0.01, 0.012), portGlow, 0, PORT[1] + PORT[3] - 0.01, 0.33, { cast: false, receive: false });

  const DW = 960, DH = 232, disp = canvasTex(DW, DH, (c, w, h, a = '', b = '', on = false) => {
    c.fillStyle = on ? '#1C2648' : '#2B3350'; c.fillRect(0, 0, w, h); c.textBaseline = 'middle'; c.fillStyle = on ? PAL.milk : '#97A3C8';
    c.fillText(fit(c, a, w - 72, b ? 88 : 104, 54, FONT.head, 400), 36, b ? 68 : h / 2 + 3); if (b) { c.fillStyle = PAL.apricot; c.fillText(fit(c, b, w - 72, 84, 54, FONT.head, 400), 36, 168); }
  });
  const dispMat = W.airy(new THREE.MeshStandardMaterial({ map: disp.tex, emissiveMap: disp.tex, emissive: '#fff', emissiveIntensity: 0.3, roughness: 0.3 })); add(g, new THREE.PlaneGeometry(0.496, 0.12), dispMat, -0.17, 0.757, F + 0.0095, { cast: false });
  const sign = glyphs(g, SLOTS * 2);

  const slots = Array.from({ length: SLOTS }, (_, i) => ({ i, r: i / COLS | 0, c: i % COLS, id: null, state: null, drop: -1, size: 1, spin: 0, port: -1, seq: 0 })), mid = [3, 4, 2, 5, 1, 6, 0, 7], order = [1, 0, 2].flatMap(r => mid.map(c => r * COLS + c)), since = new Map();
  let list = [], dirty = true, runs = 0, lineA = null, lineB = null, headK = 0, seq = 0, sec = -1;
  const slotOf = id => slots.find(q => q.id === id);
  const tellGlow = () => { W.glow.vend = linked ? (runs ? 0.75 : 0.35) : 0; };
  const say = () => { const f = list.filter(j => j.state === 'fail').length, d = list.filter(j => j.state === 'done').length; label('vend', { text: zh.of('牌子')`贩卖机`, sub: !linked ? null : runs ? zh.of('几个')`运行中 ${runs}` : f ? zh.of('几个')`失败 ${f}` : d ? zh.of('几个')`完成 ${d}` : null, state: !linked ? null : runs ? 'run' : f ? 'fail' : null, pos: worldOf(V, 0, fy + V.h + (list.length ? 0.27 : 0.17), V.d / 2 + 0.03).toArray(), ry: V.ry, h: 0.17, near: list.length ? 11 : 4.5 }); };
  function screen(t) {
    const f = list.filter(j => j.state === 'fail').length, d = list.filter(j => j.state === 'done').length; let a = zh`空闲`, b = '';
    if (runs) { const old = Math.max(...list.filter(j => j.state === 'run').map(j => t - since.get(j.id))); a = [zh.of('几个')`运行中 ${runs}`, d && zh.of('几个')`完成 ${d}`, f && zh.of('几个')`失败 ${f}`].filter(Boolean).join(' · '); b = zh`已运行 ${mmss(old)}`; } else if (d || f) a = [d && zh.of('几个')`完成 ${d}`, f && zh.of('几个')`失败 ${f}`].filter(Boolean).join(' · ');
    if (a === lineA && b === lineB) return; lineA = a; lineB = b; disp.paint(a, b, !!list.length);
  }
  function pose(q) {                                       // 一罐现在在哪；t 是它自己的时间
    const cx = X(q.c), half = TALL[q.r] / 2, cy = ROWS[q.r] + half, t = q.drop, low = PORT[1] + 0.006 + FAT[q.r]; _e.set(0, q.spin + PI / 2, 0);      // 转四分之一圈，图案正对外面
    if (t < 0) { if (q.state === 'fail') _e.set(0.12, PI / 2, 0.17); return _v.set(cx, cy, 0.206); }
    if (t < 0.16) return _v.set(cx, cy, 0.206 + 0.09 * ease.out(t / 0.16));
    const px = [0, -0.165, 0.165][q.port] ?? 0, f = clamp((t - 0.16) / 0.42), y = lerp(cy, low, f * f), roll = clamp((t - 0.5) / 0.5);
    _e.set(PI * 0.4 - 2.2 * (1 - ease.out(roll)), 0, PI / 2 * ease.out(clamp((t - 0.4) / 0.2)));          // 躺下来滚半圈
    return _v.set(lerp(cx, px, ease.out(clamp((t - 0.2) / 0.5))), y + (t > 0.58 ? Math.abs(Math.sin((t - 0.58) * 11)) * 0.035 * Math.max(0, 1 - (t - 0.58) / 0.42) : 0), lerp(0.296, 0.252, clamp((t - 0.55) / 0.2)));
  }
  const rowBusy = [false, false, false];
  return {
    say, jobs: () => list, dirty() { dirty = true; },
    power() { tellGlow(); say(); dirty = true; },
    set({ jobs = [] } = {}) {
      list = jobs; const seen = new Set(jobs.map(j => j.id));
      for (const q of slots) if (q.id !== null && !seen.has(q.id)) { if (q.drop >= 0) q.size = 0; Object.assign(q, { id: null, state: null, drop: -1, port: -1, spin: 0 }); }     // 领走了，货架补一罐
      for (const id of since.keys()) if (!seen.has(id)) since.delete(id);
      for (const j of jobs) {
        if (!since.has(j.id)) since.set(j.id, W.t - (j.sec ?? 0));
        let q = slotOf(j.id); const born = !q; if (!q) { q = slots[order.find(i => slots[i].id === null)]; if (!q) continue; q.id = j.id; }
        if (q.state === j.state) continue; q.state = j.state;
        if (j.state === 'done') { const inPort = slots.filter(o => o.port >= 0); if (inPort.length >= 3) { const o = inPort.sort((a, b) => a.seq - b.seq)[0]; q.port = o.port; o.port = -2; o.size = 0; } else q.port = [0, 1, 2].find(n => !inPort.some(o => o.port === n)); q.seq = ++seq; q.drop = born || W.reduce ? 9 : 0; }
      }
      runs = jobs.filter(j => j.state === 'run').length; tellGlow(); screen(W.t); say(); dirty = true;
    },
    canPos(id, out = v3()) { const q = slotOf(id); if (!q) return null; pose(q); return worldOf(V, _v.x * S[0], fy + _v.y * S[1], _v.z * S[2], out); },
    update(dt, t) {
      let busy = dirty; rowBusy[0] = rowBusy[1] = rowBusy[2] = dirty;
      if (runs && linked && Math.floor(t) !== sec) { sec = Math.floor(t); screen(t); }          // 计时一秒重画一次
      for (const q of slots) {
        let qb = false;
        if (q.drop >= 0 && q.drop < 1.2) { q.drop += dt; qb = true; }
        if (q.size < 1 && q.port !== -2) { q.size = Math.min(1, q.size + dt * 3); qb = true; }
        if (q.state === 'run' && linked && !W.reduce) { q.spin += dt * 0.9; qb = true; }
        if (qb) { rowBusy[q.r] = true; busy = true; }
      }
      const on = runs && linked ? 1 : 0, was = headK; headK = damp(headK, on, 5, dt); if (Math.abs(was - headK) > 1e-4) busy = true;
      if (!busy) return;
      if (rowBusy[0] || rowBusy[1] || rowBusy[2]) {
        for (const q of slots) { if (!rowBusy[q.r]) continue; pose(q); cans[q.r].setMatrixAt(q.c, _m.compose(_v, _q.setFromEuler(_e), _s.setScalar(q.port === -2 ? 0 : q.size))); }
        for (let r = 0; r < 3; r++) if (rowBusy[r]) cans[r].instanceMatrix.needsUpdate = true;
      }
      if (dirty || Math.abs(headK - on) > 1e-3) {
        dirty = Math.abs(headK - on) > 1e-3; const dim = numByTime(0.86, 0.8, 0.72) * lerp(0.35, 1, lit) * lerp(1, 0.72, headK), hi = numByTime(1.12, 1.16, 1.14) * lit, off = numByTime(0.62, 0.42, 0.3);
        for (const q of slots) {
          const run = q.state === 'run' && linked, bad = q.state === 'fail', used = q.id !== null && linked;             // 有任务在跑时，别的格子退暗一点，亮的才跳得出来
          cells.setColorAt(q.i, run ? _c.setRGB(0.9 * hi, 1.0 * hi, 1.08 * hi) : bad ? _c.setRGB(dim, dim * 0.6, dim * 0.6) : _c.setRGB(dim, dim * 0.965, dim * 0.9)); cans[q.r].setColorAt(q.c, _c.setScalar(q.port >= 0 ? 0.95 : run ? 0.95 : bad ? 0.6 : lerp(0.86, 0.6, headK))); keys.setColorAt(q.i, _c.set(used ? '#FFFDF6' : '#AEB5C4').multiplyScalar(used ? lerp(0.6, 1, lit) : off));
          const x = X(q.c), y = ROWS[q.r]; sign(q.i, run ? 'busy' : q.state === 'done' ? 'done' : bad ? 'fail' : q.state === 'run' ? 'lost' : 'none', x, y - 0.0415, 0.264, 0.028); sign(SLOTS + q.i, bad ? 'fail' : 'none', x, y + TALL[q.r] / 2, 0.262, 0.075);
        }
        cells.setColorAt(SLOTS, _c.setScalar(numByTime(1.05, 1.15, 1.2) * lerp(0.3, 1, lit))); cells.instanceColor.needsUpdate = keys.instanceColor.needsUpdate = true; for (const m of cans) { m.instanceColor.needsUpdate = true; m.material.emissiveIntensity = numByTime(0.16, 0.28, 0.34) * lit; }
        headMat.emissiveIntensity = lerp(numByTime(0.12, 0.26, 0.3), numByTime(0.3, 0.42, 0.44), headK) * lit; dispMat.emissiveIntensity = (list.length ? numByTime(0.65, 0.7, 0.72) : 0.2) * lerp(0.15, 1, lit);
        const got = slots.some(q => q.port >= 0); portGlow.color.set(got ? PAL.mint : '#59657C').multiplyScalar(got ? numByTime(1.05, 1.1, 1.1) * lit : numByTime(0.5, 0.35, 0.25));
      }
    },
  };
}

// ==================== 会话牌：木框里插着一条条可以翻面的牌子 ====================
const SAY = { wait: zh`等待回答`, fail: zh`出错`, new: zh`未查看`, busy: zh`进行中`, idle: zh`空闲`, lost: zh`未连接`, stop: zh`已停止`, out: zh`体力用完` };
function makeSessions(S, { K, root }) {
  const g = place(S, S.y, 'sessions'), { w, h } = S, RW = w - 0.1, HH = 0.158, GAP = 0.009, RH = (h - 0.1 - HH) / 6 - GAP, HW = 1280, RP = Math.round(HW * RH / RW), HP = Math.round(HW * HH / RW), top = h / 2 - 0.045 - HH, FIELD = '#E4E8EE';
  K.at(S.x, S.y, S.z, S.ry, () => {
    K.box(w - 0.02, h - 0.02, 0.02, FIELD, 0, 0, 0.012, { r: 0.002 }); for (const s of [-1, 1]) { K.box(0.022, h, 0.036, OAK, s * (w / 2 - 0.011), 0, 0.018, { m: 'oak', r: 0.004 }); K.box(w - 0.044, 0.022, 0.036, OAK, 0, s * (h / 2 - 0.011), 0.018, { m: 'oak', r: 0.004 }); K.box(0.01, RH * 6 + GAP * 6, 0.014, ALU, s * (RW / 2 + 0.008), top - (RH + GAP) * 3, 0.028, { m: 'steel', r: 0.002 }); }
    for (const x of [-1, 1]) for (const y of [-1, 1]) K.cyl(0.006, 0.006, 0.003, ALU, x * (w / 2 - 0.011), y * (h / 2 - 0.011), 0.037, { m: 'metal', rx: PI / 2, n: 12 });
  });
  // 六个以内，一条写两行；多了就分得密一点，一条写一行，最多摆 MOST 个。N：现在分几条，rh、rp：每条多高（米、像素）
  const MOST = 14, ALL = Array.from({ length: MOST }, (_, i) => i), FULL = (RH + GAP) * 6; let rows = [], more = 0, N = 6, rh = RH, rp = RP;
  const drawHead = (c, W1) => { c.fillStyle = FIELD; c.fillRect(0, 0, W1, HP); c.fillStyle = PAL.navy; c.textBaseline = 'middle'; font(c, HP * 0.56, FONT.head, 400); c.fillText(zh.of('牌子')`会话`, 20, HP * 0.52); if (more) { c.textAlign = 'right'; font(c, HP * 0.24); c.fillText(zh`另有 ${more} 个`, W1 - 24, HP * 0.6); c.textAlign = 'left'; } };
  const sheet = canvasTex(HW, HP + RP * 6, (c, W1, H1, i) => {
    if (i === undefined || i === 'head') drawHead(c, W1); const u = rp / 206, tight = N > 6;
    for (const n of i === undefined ? ALL.slice(0, N) : i === 'head' ? [] : [i]) {
      const s = rows[n], y = HP + n * rp; c.save(); c.beginPath(); c.rect(0, y, W1, rp); c.clip(); c.fillStyle = '#FFFDF8'; c.fillRect(0, y, W1, rp);
      if (s) {
        const x = tight ? (s.parent ? 216 : 138) : (208 + (s.parent ? 105 : 0)), mid = y + rp / 2, say = s.say ?? SAY[s.state] ?? ''; if (s.here) { c.fillStyle = '#FFEBD5'; c.fillRect(0, y, W1, rp); c.fillStyle = PAL.orange; c.fillRect(0, y, 20, rp); }
        if (s.tree) {                                                             // 从上级一直连到它最后一个子会话：上级从圈底下引出来，中间的穿过去，最后一个拐进去
          const at = (tight ? 0.066 : 0.092) * W1, r = tight ? Math.min(rp * 0.24, 38) : rp * 0.19; c.strokeStyle = '#7B86AD'; c.lineWidth = tight ? 8 : 10; c.lineCap = 'butt'; c.beginPath();
          if (s.tree === 'top') { c.moveTo(at, mid + r); c.lineTo(at, y + rp); } else { c.moveTo(at, y); c.lineTo(at, s.tree === 'end' ? mid + c.lineWidth / 2 : y + rp); c.moveTo(at, mid); c.lineTo(at + (tight ? 34 : 55), mid); } c.stroke();
        }
        c.fillStyle = PAL.navy; c.textBaseline = 'middle';
        if (tight) {
          const r = s.here ? zh`你在这里` : say; font(c, 74 * u, FONT.body, s.here ? 700 : 500); const rw = c.measureText(r).width; c.textAlign = 'right'; c.globalAlpha = s.here ? 1 : s.off ? 0.62 : 0.78; c.fillText(r, W1 - 28, mid + 3 * u); c.textAlign = 'left';
          const tag = s.floor ? `${s.floor}F${s.providerShort ? ' ' + s.providerShort : ''} · ` : '';
          c.globalAlpha = s.off ? 0.7 : 1; c.fillText(fit(c, tag + veil(s.title), W1 - x - rw - 64, 104 * u, 88 * u, FONT.body, 700), x, mid + 3 * u); c.globalAlpha = 1;
        } else {
          const tag = s.floor ? `${s.floor}. OG${s.providerLabel ? ' · ' + s.providerLabel : ''} · ` : '';
          c.globalAlpha = s.off ? 0.55 : 1; c.fillText(fit(c, tag + veil(s.title), W1 - x - 24, 78 * u, 46 * u, FONT.body, 700), x, mid - 38 * u); let hw = 0; if (EN && s.here) { font(c, 50 * u, FONT.body, 700); hw = c.measureText(zh`你在这里`).width + 40; } c.globalAlpha = s.off ? 0.5 : 0.78; c.fillText(fit(c, say, W1 - x - 28 - hw, 52 * u, 36 * u, FONT.body, 500), x, mid + 52 * u); c.globalAlpha = 1;
          if (s.here) { c.textAlign = 'right'; font(c, 50 * u, FONT.body, 700); c.fillText(zh`你在这里`, W1 - 28, mid + 52 * u); c.textAlign = 'left'; }
        }
      }
      c.restore();
    }
  });
  const geo = new THREE.BoxGeometry(1, 1, 0.007), uv = geo.attributes.uv; for (let n = 0; n < uv.count; n++) if (n < 16 || n >= 20) uv.setXY(n, 0.5, 0.012);       // 只有正面有字，侧边和背面用纸色
  const inst = sliced(geo, MOST + 1, { map: sheet.tex, emissiveMap: sheet.tex, emissive: '#fff', roughness: 0.7 }, 0.8), m = inst.mesh, sign = glyphs(g, MOST), H1 = HP + RP * 6; g.add(m);
  inst.cell(MOST, 0, 1 - HP / H1, 1, HP / H1); m.setMatrixAt(MOST, _m.makeScale(RW, HH, 1).setPosition(0, h / 2 - 0.036 - HH / 2, 0.02));
  const plates = ALL.map(i => ({ i, on: false, y: 0, key: '' }));
  const divide = n => { N = n; rp = RP * 6 / n; rh = FULL / n - (n > 6 ? 0.005 : GAP); for (const o of plates) { o.y = top - FULL / n * o.i - rh / 2; if (o.i < n) inst.cell(o.i, 0, 1 - (HP + rp * (o.i + 1)) / H1, 1, rp / H1); } };
  const pose = (o, a = 0, z = 0) => { m.setMatrixAt(o.i, _m.compose(_v.set(0, o.y, 0.031 + z), _q.setFromEuler(_e.set(a, 0, 0)), o.on ? _s.set(RW, rh, 1) : _s.setScalar(0))); m.instanceMatrix.needsUpdate = true; };
  const glyph = (o, on = true) => { const s = rows[o.i], tight = N > 6; sign(o.i, s && o.on && on ? s.state : 'none', -RW / 2 + (tight ? (s?.parent ? 0.126 : 0.066) : s?.parent ? 0.183 : 0.092) * RW, o.y, 0.0365, tight ? Math.min(rh * 0.6, 0.055) : rh * 0.42); }; divide(6); plates.forEach(o => pose(o));
  return {
    repaint() { sheet.paint(); },
    set(list) {
      list ??= []; const n = list.length > 6 ? clamp(list.length, 8, MOST) : 6, few = fewer(list, n, s => s.here || s.state === 'wait'), kid = s => !!s && few.some(p => p.id === s.parent), next = few.map((s, i) => ({ ...s, parent: kid(s) && s.parent, tree: kid(s) ? (kid(few[i + 1]) ? 'mid' : 'end') : kid(few[i + 1]) ? 'top' : '' })), had = more; more = list.length - next.length;      // 上级没摆下的，不画那根线
      if (n !== N) {                                                              // 换成密的、换回疏的：整块重排，不翻牌
        divide(n); rows = next; for (const o of plates) { const s = next[o.i]; o.tw?.cancel(); o.key = s ? keyOf(s) : ''; o.on = !!s; pose(o); glyph(o); } sheet.paint(); sheet.last = [];
      } else if (had !== more) { sheet.paint('head'); sheet.last = []; }
      rows = rows.slice(); needFont(`700 60px ${FONT.body}`, next.map(s => s.title).join('')).then(() => sheet.paint());
      plates.forEach((o, i) => {
        const s = next[i], key = s ? keyOf(s) : ''; if (key === o.key) return; const blank = !o.key; o.key = key;
        o.tw?.cancel(); let swapped = false; const swap = () => { if (swapped) return; swapped = true; rows[i] = next[i]; if (i < N) sheet.paint(i); sheet.last = []; o.on = !!s; };      // last：字体到了要重画整张，不只这一行
        if (blank || W.reduce) { swap(); pose(o); glyph(o); return; }
        o.tw = tween(0.42, q => { if (q >= 0.5) swap(); pose(o, q < 0.5 ? q * PI : (q - 1) * PI, Math.sin(q * PI) * 0.07); glyph(o, q <= 0 || q >= 1); }, ease.io);
      });
    },
  };
}
const keyOf = s => [s.title, s.state, s.here, s.tree, s.off, s.say].join('|');      // 只看画出来的：上级换了编号、线没变的，不翻

// ==================== 记数牌：车站那种一片片翻的牌子，从顶上吊下来，两面都看得到 ====================
const FLAPS = 11;                                               // 空白、0 到 9
const TALLY = [[zh.of('牌子')`进行中`, '#58B4F6'], [zh.of('牌子')`已完成`, '#5FDDB5'], [zh`失败`, '#FF8296']];      // 首页离得远，先靠颜色认，走近再看字；是 0 就不上色，免得看着像出了事
function makeFlow(F, { K }) {
  const L = W.layout, { w, h } = F, g = place(F, F.y, 'flow'), IW = w - 0.05, IH = h - 0.05, up = L.room.h - F.y - h / 2, FIELD = '#3B4663';
  K.at(F.x, F.y, F.z, F.ry, () => {
    const frame = roundShape(w, h, 0.028); frame.holes.push(roundShape(IW, IH, 0.012, -IW / 2, -IH / 2, THREE.Path)); K.plate(w, h, 0.09, 0, STEEL, 0, 0, 0, { m: 'satin', shape: frame, bev: 0.004 }); K.plate(w - 0.02, h - 0.02, 0.018, 0.02, STEEL, 0, 0, 0, { m: 'satin', bev: 0.002 });
    for (const s of [-1, 1]) { K.cyl(0.008, 0.008, up, ALU, s * w * 0.34, h / 2 + up / 2, 0, { m: 'steel', n: 10 }); K.cyl(0.016, 0.02, 0.03, ALU, s * w * 0.34, h / 2 + 0.014, 0, { m: 'steel', n: 14 }); K.cyl(0.04, 0.04, 0.012, STEEL, s * w * 0.34, h / 2 + up - 0.007, 0, { m: 'satin' }); }
  });
  // 字和数字的排法（占里面高度的几成）。底下那行没话说时，上面三栏往下匀开
  const PX = 1400, PY = Math.round(PX * IH / IW), COL = IW / 3, dh = IH * 0.36, Y = f => (planOf(f).length ? { cap: 0.375, num: 0.635 } : { cap: 0.4, num: 0.705 });
  const planOf = f => (f?.plan ?? []).map(p => typeof p === 'string' ? p : p.name ?? p.title ?? '').filter(Boolean), sum = f => (f.run ?? 0) + (f.done ?? 0) + (f.fail ?? 0) + (f.stop ?? 0);
  const strip = (c, W1, y, hh, f) => {                           // 名字那一整条：上下两半的翻片，右头写一共几个
    c.save(); c.translate(0, y); for (const k of [0, 1]) { const q = c.createLinearGradient(0, k * hh / 2, 0, (k + 1) * hh / 2); q.addColorStop(0, k ? '#2A3250' : '#36405F'); q.addColorStop(1, k ? '#323B5A' : '#2D3553'); c.fillStyle = q; roundRect(c, 26, k * hh / 2 + 2, W1 - 52, hh / 2 - 4, 10); c.fill(); }
    c.textBaseline = 'middle'; const all = f && (f.total != null ? zh`共 ${f.total}` : zh`已派 ${sum(f)}`); let r = 0; if (all) { font(c, hh * (EN ? 0.42 : 0.56), FONT.body, 700); r = c.measureText(all).width + 40; c.textAlign = 'right'; c.fillStyle = PAL.apricot; c.fillText(all, W1 - 54, hh * 0.53); c.textAlign = 'left'; }
    c.fillStyle = f ? PAL.milk : '#97A3C8'; c.fillText(fit(c, f ? veil(f.name) : zh`小助手空闲`, W1 - 110 - r, hh * (f ? 0.68 : 0.5), hh * 0.34, FONT.head, 400), 54, hh * 0.53); c.fillStyle = 'rgba(20,26,48,.7)'; c.fillRect(26, hh / 2 - 2, W1 - 52, 4); c.restore();
  };
  const sheet = canvasTex(PX, PY, (c, W1, H1, f, q = 1, was = null) => {
    c.fillStyle = FIELD; c.fillRect(0, 0, W1, H1); const nh = H1 * 0.24, ny = H1 * 0.035;
    if (q >= 1) strip(c, W1, ny, nh, f); else {                   // 翻到一半：上半是新的、下半还是旧的，中间那片正倒下来
      const half = (k, fn) => { c.save(); c.beginPath(); c.rect(0, ny + k * nh / 2, W1, nh / 2); c.clip(); fn(); c.restore(); }; half(0, () => strip(c, W1, ny, nh, f)); half(1, () => strip(c, W1, ny, nh, was));
      const a = Math.cos(q * PI), k = a > 0 ? 0 : 1; c.save(); c.translate(0, ny + nh / 2); c.scale(1, Math.abs(a)); c.translate(0, -ny - nh / 2); half(k, () => { strip(c, W1, ny, nh, k ? f : was); c.fillStyle = `rgba(20,26,48,${0.4 * (1 - Math.abs(a))})`; c.fillRect(0, ny, W1, nh); }); c.restore();
    }
    const y = H1 * Y(f).cap, ph = H1 * 0.142; c.textBaseline = 'middle'; c.textAlign = 'center';
    TALLY.forEach(([n, col], i) => { const x = W1 * (i + 0.5) / 3, on = f && [f.run, f.done, f.fail][i] > 0; c.fillStyle = on ? col : '#4F5C80'; roundRect(c, x - W1 * 0.144, y - ph / 2, W1 * 0.288, ph, ph * 0.24); c.fill(); font(c, ph * (EN ? 0.6 : 0.76)); c.fillStyle = on ? PAL.navy : '#C9D2EA'; c.fillText(n, x, y + ph * 0.05); });
    c.textAlign = 'left'; const plan = planOf(f).map(veil); if (plan.length) { c.fillStyle = PAL.apricot; const s = f.head ? plan.join(' › ') : zh`工作流　${plan.join(' › ')}`; c.fillText(fit(c, s, W1 - 100, H1 * 0.088, H1 * 0.056, FONT.body, 700), 50, H1 * 0.915); }
  });
  const CWX = 124, CHX = 256, digits = canvasTex(CWX * FLAPS, CHX, (c, W1, H1) => {
    for (let i = 0; i < FLAPS; i++) {
      const x = i * CWX; c.fillStyle = '#20273F'; c.fillRect(x, 0, CWX, H1); for (const k of [0, 1]) { const q = c.createLinearGradient(0, k * H1 / 2, 0, (k + 1) * H1 / 2); q.addColorStop(0, k ? '#29314E' : '#38425F'); q.addColorStop(1, k ? '#333C5B' : '#2C3452'); c.fillStyle = q; roundRect(c, x + 3, k * H1 / 2 + 2, CWX - 6, H1 / 2 - 4, 9); c.fill(); }
      if (i) { c.save(); c.translate(x + CWX / 2, H1 / 2 + 8); c.scale(0.8, 1); c.fillStyle = PAL.milk; c.textAlign = 'center'; c.textBaseline = 'middle'; font(c, 222, FONT.body, 700); c.fillText(String(i - 1), 0, 0); c.restore(); } c.fillStyle = '#1B2138'; c.fillRect(x, H1 / 2 - 3, CWX, 6); for (const e of [0, CWX - 6]) { c.fillStyle = '#55607F'; c.fillRect(x + e, H1 / 2 - 11, 6, 22); }
    }
  });
  const inst = sliced(quad.clone(), 27, { map: digits.tex, emissiveMap: digits.tex, emissive: '#fff', roughness: 0.6 }, 2), mesh = inst.mesh, face = paper(sheet.tex, 2), plane = new THREE.PlaneGeometry(IW, IH);
  // 背面是同一套字：小助手抬头也看得到，数据只算一遍
  const rear = group(g, 0, 0, 0, PI), twin = new THREE.InstancedMesh(mesh.geometry, mesh.material, 27); twin.instanceMatrix = mesh.instanceMatrix; twin.instanceColor = mesh.instanceColor; twin.frustumCulled = twin.castShadow = false; twin.receiveShadow = true;
  g.add(mesh); rear.add(twin); for (const o of [g, rear]) add(o, plane, face, 0, 0, 0.0125, { cast: false });
  let dy = 0, places = 0, dw = 0.1; const cells = Array.from({ length: 9 }, () => ({ x: 0, w: 0, cur: 0, next: 0, want: 0, k: 1 }));
  const flap = (n, v, half, o, a) => {                          // half 0 上半片、1 下半片；a 是绕中缝翻起来的角度
    inst.cell(n, v / FLAPS, half ? 0 : 0.5, 1 / FLAPS, 0.5); _q.setFromEuler(_e.set(a, 0, 0)); _v.set(0, (half ? -1 : 1) * dh / 4, 0).applyQuaternion(_q); mesh.setMatrixAt(n, _m.compose(_v.set(o.x, dy + _v.y, _v.z + (n % 3 === 2 ? 0.019 : 0.017)), _q, _s.set(o.w, dh / 2, 1)));
  };
  const show = (o, i) => { const next = o.k < 1 ? o.next : o.cur, a = o.k * PI; flap(i * 3, next, 0, o, 0); flap(i * 3 + 1, o.cur, 1, o, 0); if (o.k >= 1) mesh.setMatrixAt(i * 3 + 2, _m.makeScale(0, 0, 0)); else if (a < PI / 2) flap(i * 3 + 2, o.cur, 0, o, a); else flap(i * 3 + 2, next, 1, o, a - PI); mesh.instanceMatrix.needsUpdate = true; };
  // 平时每栏两位，数字大、也正；有一栏过百才排三位
  const settle = f => {
    const y = IH / 2 - IH * Y(f).num, p = f && Math.max(f.run ?? 0, f.done ?? 0, f.fail ?? 0) > 99 ? 3 : 2; if (y === dy && p === places) return; dy = y; places = p; dw = Math.min(COL / p - 0.012, dh * 0.52);
    cells.forEach((o, i) => { const d = i % 3 - 3 + p; o.w = d < 0 ? 0 : dw; o.x = -IW / 2 + COL * ((i / 3 | 0) + 0.5) + (d - (p - 1) / 2) * (dw + 0.005); show(o, i); });
  };
  settle(null); let now = null, key = '', name = null, tw = null;
  const digitsOf = v => { const s = String(clamp(Math.round(v), 0, 999)); return [2, 1, 0].map(k => (k < s.length ? Number(s[s.length - 1 - k]) + 1 : 0)); };
  return {
    repaint() { sheet.paint(now, 1); },
    set(f) {
      const k = f ? JSON.stringify([f.head, f.name, f.run, f.done, f.fail, f.stop, f.total, f.plan]) : ''; if (k === key) return; key = k; const last = now, was = name; now = f || null; name = f ? f.name : null; settle(now);
      [f?.run, f?.done, f?.fail].forEach((v, c) => { const q = f ? digitsOf(v ?? 0) : [0, 0, 0]; for (let d = 0; d < 3; d++) cells[c * 3 + d].want = q[d]; });
      tw?.cancel(); if (was !== name && !W.reduce) { const at = now; tw = tween(0.36, q => { if (now === at) sheet.paint(at, q, last); }, ease.in); } else sheet.paint(now, 1);
      if (f) needFont(`96px ${FONT.head}`, f.name + (f.plan ?? []).join('')).then(() => { if (key === k) sheet.paint(now, 1); });
    },
    update(dt) { cells.forEach((o, i) => { if (o.k >= 1) { if (o.cur === o.want) return; if (W.reduce) { o.cur = o.want; show(o, i); return; } o.k = 0; o.next = o.want; } o.k += dt / 0.2; if (o.k >= 1) { o.k = 1; o.cur = o.next; } show(o, i); }); },       // 一下翻到要写的数，中间不经过别的数字：哪一刻抬头看都是真的
  };
}
// ==================== 电梯和收件口 ====================
function makeLift(L0, { K, root, printMat }) {
  const L = W.layout, fy = L.floorY(L0.x + Math.sin(L0.ry) * 0.4, L0.z + Math.cos(L0.ry) * 0.4), g = place(L0, fy, 'lift'), { w, h } = L0, J = 0.105, TOP = 0.17, D = 0.13, iw = w - J * 2, ih = h - TOP;
  // 按钮面板放在哪一侧：看哪边离墙角和墙上别的东西远
  const room = s => { const p = worldOf(L0, s * (w / 2 + 0.2), 0, 0.3); let k = L.inside(p.x, p.z, 0.1) ? 2 : -2; for (const n of ['sessions', 'door', 'crewDoor', 'vend', 'credit', 'big']) { const o = L.items[n]; if (o) k = Math.min(k, Math.hypot(p.x - o.x, p.z - o.z) - (o.w ?? 0.4) / 2); } for (const o of L.props) k = Math.min(k, Math.hypot(p.x - o.x, p.z - o.z) - o.w / 2); return k; };
  const side = room(-1) >= room(1) - 0.05 ? -1 : 1, bx = side * (w / 2 + 0.13), px = side * (w / 2 + 0.24), py = 1.73, steel = { m: 'steel', grain: 'y', r: 0.004 };
  K.at(L0.x, fy, L0.z, L0.ry, () => {                            // 不锈钢门套、门楣、地坎
    for (const s of [-1, 1]) { K.box(J, h, D, '#D3D7DD', s * (w - J) / 2, h / 2, D / 2, steel); K.box(0.012, ih, 0.05, '#AEB4BF', s * (iw / 2 - 0.004), ih / 2, 0.055, { ...steel, r: 0.001 }); }
    K.box(iw + 0.004, TOP, D, '#D3D7DD', 0, h - TOP / 2, D / 2, { m: 'steel', r: 0.004 }); K.box(iw * 0.52, 0.084, 0.006, INK, 0, h - TOP / 2, D + 0.001, { m: 'gloss', r: 0.002 });
    K.box(w, 0.01, D + 0.03, '#B9BFC9', 0, 0.005, (D + 0.03) / 2, { m: 'steel', r: 0.002 }); for (const z of [0.05, 0.07]) K.box(iw, 0.002, 0.006, INK, 0, 0.0105, z, { r: 0 });
    K.box(0.12, 0.3, 0.012, '#D3D7DD', bx, 1.16, 0.006, { m: 'steel', r: 0.004 }); K.decal(printMat, uvOf(R.lift), 0.112, 0.28, bx, 1.16, 0.0126); for (const y of [1.215, 1.135]) { K.cyl(0.023, 0.023, 0.008, ALU, bx, y, 0.015, { m: 'metal', rx: PI / 2, n: 28 }); K.cyl(0.0175, 0.0175, 0.006, '#F6F7F9', bx, y, 0.018, { m: 'satin', rx: PI / 2, n: 24 }); }
    for (const [y, a] of [[1.215, 0], [1.135, PI]]) K.put(new THREE.CircleGeometry(0.008, 3).rotateZ(PI / 2), SLATE, bx, y, 0.0215, { rz: a });
    K.box(0.22, 0.09, 0.026, STEEL, bx, 0.9, 0.013, { m: 'satin', r: 0.006 }); K.box(0.178, 0.012, 0.004, INK, bx, 0.905, 0.0255, { r: 0 });                   // 收件口
    K.box(0.44, 0.22, 0.014, '#D3D7DD', px, py, 0.007, { m: 'steel', r: 0.006 });
    K.box(0.408, 0.194, 0.004, INK, px, py, 0.0145, { m: 'gloss', r: 0.003 });
  });
  // 轿厢：一块平面里按视线算出的假纵深，墙后面不用真挖洞
  const cab = new THREE.ShaderMaterial({ uniforms: { uBox: { value: v3(iw / 2 + 0.12, ih + 0.12, 1.4) }, uOn: { value: v3() }, a: { value: color('#F1EADF') }, b: { value: color(OAK2) }, c: { value: color(ALU) }, e: { value: color('#FFEFD6') }, uInv: { value: new THREE.Matrix4() } },
    vertexShader: 'varying vec3 vP; void main(){ vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vP; uniform vec3 uOn, uBox, a, b, c, e; uniform mat4 uInv;
      void main(){ vec3 o = (uInv * vec4(cameraPosition, 1.0)).xyz, p = (uInv * vec4(vP, 1.0)).xyz, d = normalize(p - o);
        float tx = (sign(d.x) * uBox.x - p.x) / d.x, ty = ((d.y > 0.0 ? uBox.y : 0.0) - p.y) / d.y, tz = (-uBox.z - p.z) / d.z; float t = min(tx, min(ty, tz)); vec3 q = p + d * t, k;
        if (t == ty) { k = d.y > 0.0 ? mix(a * 0.95, e * 1.25, smoothstep(0.42, 0.36, max(abs(q.x), abs(q.z + uBox.z * 0.5) * 0.85))) : a * 0.62; }
        else { float u = t == tx ? q.z : q.x; k = mix(b, a, step(0.92, q.y)); k *= 1.0 - 0.22 * smoothstep(0.006, 0.0, abs(fract(u / 0.42) - 0.5) * 0.42) - 0.25 * smoothstep(0.006, 0.0, abs(q.y - 0.92)); float r = abs(q.y - 0.86); k = mix(k, c * (1.15 - r * 22.0), smoothstep(0.019, 0.016, r)); k *= smoothstep(-0.02, 0.1, q.y) * 0.5 + 0.5; k *= t == tx ? 0.84 : 1.0; k *= 0.74 + 0.26 * smoothstep(0.0, 1.9, q.y); }
        gl_FragColor = vec4(k * uOn, 1.0);
        #include <colorspace_fragment>
      }` });
  g.updateMatrixWorld(true); cab.uniforms.uInv.value.copy(g.matrixWorld).invert();
  const back = add(g, new THREE.PlaneGeometry(iw, ih), cab, 0, ih / 2, 0.052, { cast: false, receive: false }); back.visible = false;
  const leaf = (() => { const q = new Kit(null), hw = iw / 2; q.box(hw - 0.002, ih - 0.012, 0.016, '#BFC7D3', hw / 2, 0, 0, { m: 'steel', grain: 'y', r: 0.003 }); q.box(0.003, ih - 0.03, 0.002, '#9CA3B0', 0.03, 0, 0.0085, { m: 'steel', r: 0 }); return one(q); })();
  const doors = [-1, 1].map(s => { const q = group(g, 0, ih / 2 + 0.006, 0.062); add(q, s < 0 ? leaf.clone().rotateZ(PI) : leaf, surf('steel')); return { s, q }; });
  // 楼层显示：支持多楼层与不同 AI 供应商切换（电梯大堂标牌 + 实时楼层 LED）
  const FL = Math.max(2, Math.round(-L.groundY / 3.9) + 1);
  let targetFloor = FL, badgeShort = 'AG', accentCol = PAL.apricot, provLabel = 'Antigravity';
  const led = canvasTex(384, 72, (c, w1, h1, n = FL, k = 0, tag = badgeShort, col = accentCol) => {
    c.fillStyle = '#1D2440'; c.fillRect(0, 0, w1, h1); c.textBaseline = 'middle'; c.textAlign = 'center';
    font(c, 52, FONT.body, 700); c.fillStyle = PAL.apricot; c.fillText(String(n), w1 * 0.42, h1 / 2 + 3);
    c.globalAlpha = k ? 1 : 0.25; c.beginPath();
    if (k < 0) { c.moveTo(w1 * 0.16, 22); c.lineTo(w1 * 0.21, 50); c.lineTo(w1 * 0.26, 22); }
    else { c.moveTo(w1 * 0.16, 50); c.lineTo(w1 * 0.21, 22); c.lineTo(w1 * 0.26, 50); }
    c.fill(); c.globalAlpha = 1;
    if (tag) {
      c.fillStyle = col || PAL.orange; roundRect(c, w1 * 0.62, 14, w1 * 0.3, h1 - 28, 10); c.fill();
      c.fillStyle = '#1D2440'; font(c, 34, FONT.body, 700); c.fillText(tag, w1 * 0.77, h1 / 2 + 2);
    }
  });
  const ledM = W.airy(new THREE.MeshStandardMaterial({ map: led.tex, emissiveMap: led.tex, emissive: '#fff', emissiveIntensity: 0.9, roughness: 0.3 })); add(g, new THREE.PlaneGeometry(0.4, 0.075), ledM, 0, h - TOP / 2, D + 0.0046, { cast: false });
  // 电梯旁墙面楼层/办公室铭牌：显示自定义办公室名称、楼层编号与智能体名称
  const plaque = canvasTex(512, 256, (c, w1, h1, n = FL, tag = badgeShort, col = accentCol, pLabel = provLabel) => {
    const fl = Math.max(1, Math.round(n || FL));
    const customName = W.floorName?.(fl) || '';
    const title = veil(customName || zh`${fl} 楼办公室`);
    const agent = veil(W.agentName?.(fl) || pLabel || 'Agent');
    c.fillStyle = '#FFFDF7'; c.fillRect(0, 0, w1, h1);
    c.fillStyle = col || PAL.orange; c.fillRect(0, 0, 14, h1);
    c.fillStyle = '#F2EBE0'; c.fillRect(14, 0, w1 - 14, 68);
    c.textBaseline = 'middle';
    c.fillStyle = INK; roundRect(c, 34, 15, 118, 38, 10); c.fill();
    c.fillStyle = '#FFFDF7'; c.textAlign = 'center'; font(c, 24, FONT.body, 700);
    c.fillText(`${fl}. OG`, 93, 35);
    c.fillStyle = SLATE; c.textAlign = 'left'; font(c, 22, FONT.body, 700);
    c.fillText(fit(c, `${tag ? `${tag} · ` : ''}${pLabel || ''}`, w1 - 188, 22, 15, FONT.body, 700), 166, 35);
    c.fillStyle = INK; c.textAlign = 'left';
    const drawnTitle = fit(c, title, w1 - 68, 48, 24, FONT.head, 400);
    c.fillText(drawnTitle, 36, 134);
    c.fillStyle = col || PAL.orange; c.beginPath(); c.arc(44, 210, 7, 0, PI * 2); c.fill();
    c.fillStyle = SLATE; font(c, 22, FONT.body, 600);
    c.fillText(fit(c, agent, w1 - 86, 22, 15, FONT.body, 600), 62, 211);
  });
  add(g, new THREE.PlaneGeometry(0.396, 0.184), paper(plaque.tex, 0.45), px, py, 0.0172, { cast: false });
  const paintPlaque = () => plaque.paint(targetFloor, badgeShort, accentCol, provLabel);
  bus.on('floor:name', paintPlaque);
  bus.on('agent:name', paintPlaque);
  bus.on('privacy', paintPlaque);
  bus.on('floor:change', o => {
    if (Number.isFinite(o?.floor)) targetFloor = Math.max(1, Math.round(o.floor));
    if (o?.providerLabel) provLabel = o.providerLabel;
    if (o?.accent) accentCol = o.accent;
    paintPlaque();
  });
  document.fonts?.ready?.then(paintPlaque);
  const ringM = new THREE.MeshBasicMaterial(); add(g, new THREE.TorusGeometry(0.0195, 0.0016, 6, 32), ringM, bx, 1.215, 0.0205, { cast: false, receive: false });       // 上行键外面那一圈光
  contact(g, w, 0.1, { z: 0.09, soft: 0.1, a: 0.26 });

  let open = 0, glow = 0, shown = -1, floor = FL, lastDir = 0, run = -1, rideFrom = FL, rideTo = FL, rideDur = 0.8;
  return {
    set(o = 0, gl = o) { if (gl > 0.05 && glow <= 0.05 && !W.reduce) { rideFrom = Math.max(1, targetFloor - 2); rideTo = targetFloor; rideDur = 0.8; run = 0; } open = clamp(o); glow = clamp(gl); },
    setFloor(n, meta = {}) {
      targetFloor = Math.max(1, Math.round(n || FL));
      floor = targetFloor;
      lastDir = 0;
      if (meta.providerShort) badgeShort = meta.providerShort;
      if (meta.accent) accentCol = meta.accent;
      if (meta.providerLabel) provLabel = meta.providerLabel;
      led.paint(targetFloor, 0, badgeShort, accentCol);
      paintPlaque();
    },
    travel(fromFloor, toFloor, meta = {}) {
      rideFrom = Math.max(1, Math.round(fromFloor || floor));
      rideTo = Math.max(1, Math.round(toFloor || FL));
      targetFloor = rideTo;
      if (meta.providerShort) badgeShort = meta.providerShort;
      if (meta.accent) accentCol = meta.accent;
      if (meta.providerLabel) provLabel = meta.providerLabel;
      paintPlaque();
      open = 0.95; glow = 1; run = 0; rideDur = 0.72;
      if (W.reduce) { floor = targetFloor; lastDir = 0; run = -1; led.paint(targetFloor, 0, badgeShort, accentCol); }
    },
    update(dt) {
      if (open !== shown) { shown = open; const k = Math.max(1 - open, 0.03); for (const o of doors) { o.q.scale.x = k; o.q.position.x = o.s * iw / 2 * (1 - k); } back.visible = open > 0.002; }    // 门扇套叠收进门框
      if (run >= 0) {
        run += dt;
        const p = clamp(run / rideDur);
        const dir = p < 1 ? (rideTo === rideFrom ? 0 : rideTo > rideFrom ? 1 : -1) : 0;
        const n = Math.round(lerp(rideFrom, rideTo, p));
        if (n !== floor || dir !== lastDir) {
          floor = n;
          lastDir = dir;
          led.paint(n, dir, badgeShort, accentCol);
        }
        if (run >= rideDur + 0.35) {
          run = -1;
          if (floor !== targetFloor || lastDir !== 0) {
            floor = targetFloor;
            lastDir = 0;
            led.paint(targetFloor, 0, badgeShort, accentCol);
          }
          open = 0; glow = 0;
        }
      }
      if (back.visible) { cab.uniforms.uOn.value.set(1, numByTime(0.97, 0.9, 0.88), numByTime(0.93, 0.8, 0.74)).multiplyScalar(lerp(numByTime(0.5, 0.3, 0.2), 0.95, glow) * lerp(0.4, 1, lit)); }
      ledM.emissiveIntensity = numByTime(0.7, 0.8, 0.85) * lerp(0.2, 1, lit); ringM.color.set(glow > 0.05 ? accentCol : '#B9BFC9').multiplyScalar(glow > 0.05 ? lerp(0.7, 1.15, glow) : numByTime(0.8, 0.5, 0.35));
    },
  };
}

// ==================== 电梯走廊共享公告板（同仓库跨办公室协作 Pinnwand） ====================
function makeBulletin(L0, { K, root }) {
  const L = W.layout, fy = L.floorY(L0.x + Math.sin(L0.ry) * 0.4, L0.z + Math.cos(L0.ry) * 0.4);
  const { w } = L0;
  const sideRoom = s => {
    const p = worldOf(L0, s * (w / 2 + 0.2), 0, 0.3);
    let k = L.inside(p.x, p.z, 0.1) ? 2 : -2;
    for (const n of ['sessions', 'door', 'crewDoor', 'vend', 'credit', 'big']) {
      const o = L.items[n];
      if (o) k = Math.min(k, Math.hypot(p.x - o.x, p.z - o.z) - (o.w ?? 0.4) / 2);
    }
    for (const o of L.props) k = Math.min(k, Math.hypot(p.x - o.x, p.z - o.z) - o.w / 2);
    return k;
  };
  const plaqueSide = sideRoom(-1) >= sideRoom(1) - 0.05 ? -1 : 1;

  // 找电梯同面墙上最空旷不遮挡的一段放置软木公告板
  const distSeg = (px, pz, [ax, az], [bx, bz]) => {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    if (!l2) return Math.hypot(px - ax, pz - az);
    const t = clamp(((px - ax) * dx + (pz - az) * dz) / l2);
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  };
  const solidWalls = L.walls.filter(wl => wl.kind !== 'glass' && distSeg(L0.x, L0.z, wl.a, wl.b) < 0.2);
  let bestLx = plaqueSide * 1.48, bestScore = -1e9;
  for (let lx = -3.4; lx <= 3.41; lx += 0.12) {
    if (Math.abs(lx) < w / 2 + 0.36) continue;
    if (Math.sign(lx) === plaqueSide && Math.abs(lx) < w / 2 + 0.8) continue;
    const pWall = worldOf(L0, lx, 0, 0.02);
    const pFront = worldOf(L0, lx, 0, 0.35);
    if (!L.inside(pFront.x, pFront.z, 0.15)) continue;
    if (solidWalls.length && Math.min(...solidWalls.map(wl => distSeg(pWall.x, pWall.z, wl.a, wl.b))) > 0.12) continue;
    let clear = 1.5;
    for (const n of ['sessions', 'door', 'crewDoor', 'vend', 'credit']) {
      const o = L.items[n];
      if (!o) continue;
      clear = Math.min(clear, Math.hypot(pWall.x - o.x, pWall.z - o.z) - (o.w ?? 0.5) / 2 - 0.32);
    }
    for (const o of L.props) {
      if (['bins', 'ext', 'bench', 'rug', 'planter', 'plant', 'coat'].includes(o.k)) continue;
      clear = Math.min(clear, Math.hypot(pWall.x - o.x, pWall.z - o.z) - (o.w ?? 0.6) / 2 - 0.3);
    }
    for (const o of [L.items.vend, ...L.props.filter(p => ['booth', 'pantry', 'lockers', 'printer', 'meet'].includes(p.k))]) {
      if (!o) continue;
      for (const zOff of [0.35, 0.9, 1.45]) {
        const pTest = worldOf(L0, lx, 0, zOff);
        if (Math.hypot(pTest.x - o.x, pTest.z - o.z) < (o.w ?? 0.7) / 2 + 0.42) clear -= 1.0;
      }
    }
    const score = clear - Math.abs(lx) * 0.04;
    if (clear > -0.1 && score > bestScore) { bestScore = score; bestLx = lx; }
  }

  const BW = 0.56, BH = 0.38, BY = fy + 1.46;
  const g = place({ x: worldOf(L0, bestLx, 0, 0).x, z: worldOf(L0, bestLx, 0, 0).z, ry: L0.ry }, BY, 'bulletin');
  K.at(L0.x, fy, L0.z, L0.ry, () => {
    K.box(BW + 0.036, BH + 0.036, 0.018, OAK2, bestLx, 1.46, 0.009, { m: 'satin', r: 0.004 });
    K.box(BW, BH, 0.006, '#D9C2A3', bestLx, 1.46, 0.016, { m: 'satin', r: 0.002 });
  });

  let state = { repoName: 'Workspace', openCount: 0, posts: [] };
  const tex = canvasTex(512, 348, (c, cw, ch) => {
    c.fillStyle = '#DFC6A4'; c.fillRect(0, 0, cw, ch);
    for (let i = 0; i < 120; i++) {
      c.fillStyle = i % 2 ? 'rgba(130,90,45,.08)' : 'rgba(255,248,236,.12)';
      c.fillRect((i * 73) % cw, (i * 41) % ch, 4, 3);
    }
    c.fillStyle = INK; c.fillRect(0, 0, cw, 54);
    c.textBaseline = 'middle'; c.textAlign = 'left';
    c.fillStyle = '#FFFDF7'; font(c, 21, FONT.body, 700);
    const headerTitle = state.projectName || state.repoName || 'Repo';
    const repoCountTag = state.projectRepos?.length > 1 ? ` (${state.projectRepos.length} Repos)` : '';
    c.fillText(fit(c, `${zh`仓库公告板`} · ${veil(headerTitle)}${repoCountTag}`, cw - 130, 21, 14, FONT.body, 700), 18, 28);
    c.fillStyle = state.openCount > 0 ? PAL.orange : '#59657C';
    roundRect(c, cw - 96, 12, 80, 30, 9); c.fill();
    c.fillStyle = state.openCount > 0 ? INK : '#FFFDF7';
    c.textAlign = 'center'; font(c, 18, FONT.body, 700);
    c.fillText(String(state.openCount), cw - 56, 28);

    const openTop = (state.posts || []).filter(p => !p.parentId && p.status !== 'resolved').slice(-3).reverse();
    if (!openTop.length) {
      c.fillStyle = '#6A533B'; c.textAlign = 'center'; font(c, 20, FONT.body, 600);
      c.fillText(zh`暂无共享通知`, cw / 2, ch / 2 + 18);
      return;
    }
    const noteCols = ['#FFF6C5', '#DDF7EC', '#E7EEFF'];
    openTop.forEach((p, idx) => {
      const y = 68 + idx * 90;
      c.fillStyle = 'rgba(30,42,90,.12)'; roundRect(c, 18, y + 3, cw - 36, 78, 8); c.fill();
      c.fillStyle = noteCols[idx % noteCols.length]; roundRect(c, 16, y, cw - 36, 78, 8); c.fill();
      c.fillStyle = p.author?.accent || PAL.orange; c.beginPath(); c.arc(32, y + 20, 6, 0, PI * 2); c.fill();
      const fl = p.author?.floor ?? 2;
      const srcTag = state.projectRepos?.length > 1 && p.sourceRepoName ? ` [${p.sourceRepoName}]` : '';
      const head = veil(`${fl}. OG${srcTag}${p.targetFloor ? ` → ${p.targetFloor}. OG` : ''}${p.title ? ` · ${p.title}` : ''}`);
      c.fillStyle = INK; c.textAlign = 'left'; font(c, 17, FONT.body, 700);
      c.fillText(fit(c, head, cw - 72, 17, 13, FONT.body, 700), 46, y + 21);
      c.fillStyle = SLATE; font(c, 15, FONT.body, 500);
      c.fillText(fit(c, veil(p.body || ''), cw - 56, 15, 12, FONT.body, 500), 28, y + 51);
    });
  });

  add(g, new THREE.PlaneGeometry(BW - 0.02, BH - 0.02), paper(tex.tex, 0.42), 0, 0, 0.021, { cast: false });
  const pos = worldOf(L0, bestLx, BY, 0.05);
  const box = [-1, 1].flatMap(sx => [-1, 1].flatMap(sy => [0, 0.04].map(sz => worldOf(L0, bestLx + sx * BW / 2, BY + sy * BH / 2, sz))));
  const say = () => label('bulletin', {
    text: zh`仓库公告板`,
    sub: state.openCount > 0 ? zh`${state.openCount} 条未解决 · 按 E 打开` : zh`暂无共享通知`,
    pos: [pos.x, BY + BH / 2 + 0.09, pos.z],
    ry: L0.ry,
    h: 0.08,
    near: 3.4,
    roomy: true,
  });

  const repaint = () => { tex.paint(); say(); };
  bus.on('board:sync', next => {
    if (!next) return;
    state = next;
    repaint();
  });
  document.fonts?.ready?.then(() => tex.paint());

  return { pos, box, say, repaint };
}
