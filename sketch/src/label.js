// 场景里立着的字：设施字、头顶名、身后的大字。没有底板，会被人和家具挡住。
// 字形画在画布里当遮罩（红=笔画，绿=细边，蓝=柔边），墨色是着色器参数，换墨不用重画。
import { THREE, W, bus, PAL, FONT, needFont, clamp, damp, lerp, smooth, numByTime, v3 } from 'cw/core.js';
import { EN } from 'cw/lang.js';

const NAVY = new THREE.Color(PAL.navy), MILK = new THREE.Color(PAL.milk);
const ASH = NAVY.clone().lerp(MILK, 0.16);        // "被停下"的灰：藏青和牛奶白调出来的蓝灰，不用死灰
const quad = new THREE.PlaneGeometry(1, 1);
const THIN = EN ? /[\x20-\u024f\u2010-\u2027]/ : /[\x20-\x7e]/, LATIN = EN ? /^[\x20-\u024f\u2010-\u2027]+$/ : /^[\x20-\x7e]+$/;      // 半个字宽的：英文界面里弯引号、撇号、省略号、间隔点也算
const root = new THREE.Group(); root.name = 'labels';
const labels = new Map();          // id -> 标签
const dying = new Set();           // 正在收掉、等着释放的
let bigOne = null, bigSeq = 0;

// ---------- 画布字形（按内容缓存，没人用了就释放）----------
const texCache = new Map();
const meter = document.createElement('canvas').getContext('2d');
function setFont(g, em) { g.font = `${em}px ${FONT.head}`; g.letterSpacing = `${(em * 0.04).toFixed(1)}px`; g.textBaseline = 'alphabetic'; }
function acquire(text, em) {
  const key = em + '|' + text;
  let e = texCache.get(key);
  if (e) { e.refs++; return e; }
  let size = em, m, pad, cw;
  for (;;) {
    setFont(meter, size); m = meter.measureText(text);
    pad = Math.ceil(size * 0.24); cw = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight + pad * 2);
    if (cw <= 2048 || size <= 64) break;
    size = Math.floor(size * 2040 / cw);
  }
  const ref = meter.measureText('国'), mid = (ref.actualBoundingBoxDescent - ref.actualBoundingBoxAscent) / 2;   // 汉字视觉中线
  const c = document.createElement('canvas'); c.width = cw; c.height = Math.ceil(size * 1.24 + pad * 2);
  const g = c.getContext('2d'); setFont(g, size);
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'lighter'; g.lineJoin = g.lineCap = 'round';
  const x = pad + m.actualBoundingBoxLeft, y = c.height / 2 - mid;
  g.filter = `blur(${size * 0.07}px)`; g.strokeStyle = g.fillStyle = '#00f'; g.lineWidth = size * 0.11; g.strokeText(text, x, y); g.fillText(text, x, y);
  g.filter = 'none'; g.strokeStyle = '#0f0'; g.lineWidth = size * 0.065; g.strokeText(text, x, y);
  g.fillStyle = '#f00'; g.fillText(text, x, y);
  const tex = new THREE.CanvasTexture(c); tex.anisotropy = 8;
  e = { key, tex, refs: 1, w: c.width / size, h: c.height / size, ink: (c.width - pad * 2) / size };   // 尺寸以字高为单位
  texCache.set(key, e);
  return e;
}
function release(e) { if (e && --e.refs <= 0) { e.tex.dispose(); if (texCache.get(e.key) === e) texCache.delete(e.key); } }

// ---------- 着色器 ----------
const TEXT_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const TEXT_FS = `varying vec2 vUv;
uniform sampler2D map; uniform vec3 uInk, uCounter; uniform float uRim, uHalo, uAlpha, uGamma; uniform vec2 uSize, uWipe;
void main(){
  vec3 t = texture2D(map, vUv, -0.35).rgb;
  vec2 p = (vUv - 0.5) * uSize; float s = p.x - p.y * 0.7, w = fwidth(s) + 1e-5;   // 斜着刷出来，和斜纹同一个方向
  float m = smoothstep(-w, w, uWipe.x - s) * smoothstep(-w, w, s - uWipe.y);
  float fill = pow(clamp((t.r - 0.5) * 1.12 + 0.5, 0.0, 1.0), uGamma);
  float under = max(t.g * uRim, t.b * uHalo);
  float a = fill + under * (1.0 - fill);
  if (a * uAlpha * m < 0.004) discard;
  gl_FragColor = vec4((uInk * fill + uCounter * under * (1.0 - fill)) / a, a * uAlpha * m);
  #include <colorspace_fragment>
}`;

// 斜纹条、小标记和引线合在一块面片里画，一条字最多三次绘制
const DECO_VS = 'varying vec2 vP; uniform vec2 uSize, uOff; void main(){ vP = position.xy * uSize + uOff; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const DECO_FS = `varying vec2 vP;
uniform vec4 uBar0, uBar1; uniform vec2 uFlow, uShow; uniform float uHide, uGap, uPeriod, uRim, uAlpha;
uniform vec3 uBarCol, uBarEdge, uMarkCol, uMarkEdge, uMark; uniform int uKind; uniform float uMarkP, uEdge, uTime, uLeadW; uniform vec4 uLead; uniform vec3 uLeadCol, uLeadEdge;
float aaW;
vec4 over(vec4 top, vec4 low){ float a = top.a + low.a * (1.0 - top.a); return a <= 0.0 ? vec4(0.0) : vec4((top.rgb * top.a + low.rgb * low.a * (1.0 - top.a)) / a, a); }
float cover(float d){ return 1.0 - smoothstep(-aaW, aaW, d); }
vec4 bar(vec4 b, float flow, float show){                       // b = 中心x, 中心y, 半宽, 半高
  if (b.w <= 0.0 || show <= 0.0) return vec4(0.0);
  float x = (vP.x - b.x) - (vP.y - b.y), y = abs(vP.y - b.y) - b.w;   // 两头和缺口都切成 45 度
  float u = (x + b.z) / (2.0 * b.z);
  float edge = max(y, abs(x) - b.z);
  if (uGap > 0.001) edge = max(edge, uGap * 0.5 - abs(x));
  edge = max(edge, max(u - show, uHide - u) * 2.0 * b.z);
  float s = (x + b.z - flow) / uPeriod, fw = fwidth(s);           // 从左端起排，停着时两头不留细丝
  float d = abs(fract(s) - 0.5) - 0.25;
  float soft = smoothstep(0.22, 0.38, fw);                        // 太远时变成半透明实线，免得闪
  float fill = mix(1.0 - smoothstep(-fw, fw, d), 0.55, soft) * cover(edge);
  float rw = b.w * 0.34;
  float rim = mix(cover(max(d * uPeriod * 0.7 - rw, edge - rw * 0.45)), cover(edge - rw), soft);
  return over(vec4(uBarCol, fill), vec4(uBarEdge, rim * uRim * 0.8));
}
float seg(vec2 p, vec2 a, vec2 b, float k){                    // 只画到比例 k 的线段
  if (k <= 0.0) return 1e3;
  b = mix(a, b, min(k, 1.0)); vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0));
}
vec4 mark(){
  if (uKind == 0 || uMarkP <= 0.0) return vec4(0.0);
  vec2 p = (vP - uMark.xy) / uMark.z; float d = 1e3;
  if (uKind == 1) {                                             // 勾
    d = min(seg(p, vec2(-0.40, 0.0), vec2(-0.13, -0.26), uMarkP / 0.36), seg(p, vec2(-0.13, -0.26), vec2(0.40, 0.30), (uMarkP - 0.36) / 0.64)) - 0.105;
  } else if (uKind == 2) {                                      // 叉
    d = min(seg(p, vec2(-0.29, 0.29), vec2(0.29, -0.29), uMarkP * 2.0), seg(p, vec2(0.29, 0.29), vec2(-0.29, -0.29), uMarkP * 2.0 - 1.0)) - 0.105;
  } else if (uKind == 5) {                                      // 圆点：正在进行
    d = length(p) - 0.26 * uMarkP;
  } else if (uKind == 3) {                                      // 横杠：被停下
    d = seg(p, vec2(-0.31, 0.0), vec2(0.31, 0.0), uMarkP) - 0.11;
  } else {                                                      // 三个点，一个接一个冒出来再轻轻跳
    for (int i = 0; i < 3; i++) {
      float fi = float(i), k = clamp(uMarkP * 3.0 - fi, 0.0, 1.0);
      if (k <= 0.0) continue;
      float hop = uTime < 0.0 ? 0.0 : max(0.0, sin(uTime * 5.0 - fi * 0.9)) * 0.16;
      d = min(d, length(p - vec2((fi - 1.0) * 0.38, -0.08 + hop)) - 0.11 * k);
    }
  }
  d *= uMark.z;
  return over(vec4(uMarkCol, cover(d)), vec4(uMarkEdge, cover(d - uEdge) * 0.95));
}
void main(){
  aaW = fwidth(vP.x) * 0.75 + 1e-6;
  vec4 c = over(mark(), over(bar(uBar0, uFlow.x, uShow.x), bar(uBar1, uFlow.y, uShow.y)));
  if (uLeadW > 0.0) { float d = seg(vP, uLead.xy, uLead.zw, 1.0) - uLeadW; c = over(c, vec4(mix(uLeadEdge, uLeadCol, cover(d)), max(cover(d), cover(d - uLeadW * 1.3) * 0.55))); }      // 名字挪开以后，牵回主人头顶的细线
  if (c.a * uAlpha < 0.004) discard;
  gl_FragColor = vec4(c.rgb, c.a * uAlpha);
  #include <colorspace_fragment>
}`;

const MARKS = {   // 类型号、颜色、细边颜色、细边占字高
  done: [1, PAL.mint, PAL.navy, 0.065], fail: [2, PAL.melon, PAL.milk, 0.06],
  stop: [3, ASH, PAL.milk, 0.065], wait: [4, PAL.ember, PAL.milk, 0.055], dot: [5, '#5CB9FF', PAL.navy, 0.07],
};
const BAR_HUE = { ask: new THREE.Color(PAL.orange), done: new THREE.Color(PAL.mint), fail: new THREE.Color(PAL.melon) };   // 别的状态斜纹跟墨色走
const baseMat = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 };
function mesh(parent, material) { const m = new THREE.Mesh(quad, material); m.renderOrder = 5; m.visible = false; m.castShadow = m.receiveShadow = false; parent.add(m); return m; }
function textMesh(parent) {
  return mesh(parent, new THREE.ShaderMaterial({ ...baseMat, vertexShader: TEXT_VS, fragmentShader: TEXT_FS,
    uniforms: { map: { value: null }, uInk: { value: new THREE.Color() }, uCounter: { value: new THREE.Color() }, uRim: { value: 0.4 }, uHalo: { value: 0.2 }, uAlpha: { value: 1 }, uGamma: { value: 1 }, uSize: { value: new THREE.Vector2(1, 1) }, uWipe: { value: new THREE.Vector2(9, -9) } } }));
}
function decoMesh(parent) {
  return mesh(parent, new THREE.ShaderMaterial({ ...baseMat, vertexShader: DECO_VS, fragmentShader: DECO_FS,
    uniforms: {
      uSize: { value: new THREE.Vector2(1, 1) }, uOff: { value: new THREE.Vector2() },
      uBar0: { value: new THREE.Vector4() }, uBar1: { value: new THREE.Vector4() }, uFlow: { value: new THREE.Vector2() }, uShow: { value: new THREE.Vector2() },
      uHide: { value: 0 }, uGap: { value: 0 }, uPeriod: { value: 0.05 }, uRim: { value: 0.4 }, uAlpha: { value: 1 },
      uBarCol: { value: new THREE.Color() }, uBarEdge: { value: new THREE.Color() }, uMarkCol: { value: new THREE.Color() }, uMarkEdge: { value: new THREE.Color() },
      uMark: { value: new THREE.Vector3(0, 0, 0.1) }, uKind: { value: 0 }, uMarkP: { value: 0 }, uEdge: { value: 0.006 }, uTime: { value: 0 },
      uLead: { value: new THREE.Vector4() }, uLeadW: { value: 0 }, uLeadCol: { value: new THREE.Color() }, uLeadEdge: { value: new THREE.Color() } } }));
}

// ---------- 刷出 / 擦掉 ----------
class Reveal {
  rev = 0; hid = 0;
  step(want, dt, inDur, outDur) {
    if (want) { this.hid = 0; this.rev = Math.min(1, this.rev + dt / inDur); }
    else if (this.rev > 0) { this.hid += dt / outDur; if (this.hid >= 1) this.rev = this.hid = 0; }
  }
  get on() { return this.rev > 0; }
}
function wipe(m, r, alpha) {
  const u = m.material.uniforms, s = u.uSize.value, lo = -s.x / 2 - s.y * 0.36, hi = -lo;
  if (W.reduce) { u.uWipe.value.set(99, -99); u.uAlpha.value = alpha * r.rev * (1 - r.hid); }
  else { u.uWipe.value.set(r.rev >= 1 ? 99 : lerp(lo, hi, r.rev), r.hid <= 0 ? -99 : lerp(lo, hi, r.hid)); u.uAlpha.value = alpha; }
  m.visible = r.on && alpha > 0.004;
}

// ---------- 一条标签 ----------
let crewInk = null;                                   // 小助手们眼下用的是哪种墨：新来的直接跟着用，不先闪一下别的颜色
class Label {
  constructor(kind, id) {
    this.kind = kind; this.id = id; this.o = {}; this.gen = 0; this.ready = false; this.dead = false; this.outDur = 0.1;
    this.group = new THREE.Group(); this.inner = new THREE.Group(); this.group.add(this.inner); root.add(this.group);
    this.main = textMesh(this.inner); this.sub = textMesh(this.inner); this.deco = decoMesh(this.inner);
    this.tex = null; this.subTex = null;
    this.r = new Reveal(); this.rs = new Reveal(); this.rb = new Reveal(); this.rm = new Reveal();
    this.age = 0; this.doneAge = 0; this.gap = 0; this.flow = [0, 0];
    this.rim = 0.4; this.rimTo = 0.4; this.needInk = true; this.inked = false;
    this.inRange = false; this.facing = true;
    this.pos = v3(); this.placed = false; this.crew = kind === 'person' && id !== 'hero'; this.ink = this.inkTo = this.crew && crewInk !== null ? crewInk : W.env.name === 'night' ? 1 : 0; this.lod = 2; this.slot = 0; this.off = [0, 0]; this.px = 1; this.scale = 1; this.short = null;      // 名字这一层：lod 0 只有点、1 点加短名、2 全名、3 全名加小字；off 是挪开了多少像素
    this.to = null; this.out = false; this.stale = true; this.blink = 1; this.show = 1; this.nudge = [0, 0]; this.push = [0, 0]; this.cut = false;      // to 是 arrange 给它挑的位子；blink 换位子时淡一下；nudge 是设施字和大字为了留在画面里挪的米数
    this.subShown = null; this.subAt = -9; this.shrink = 0; this.turned = 0;
    if (this.crew) for (const m of [this.main, this.sub, this.deco]) { m.material.depthTest = false; m.renderOrder = 6; }      // 小助手的状态要紧：隔着显示器和柱子也看得见
  }
  get h() { return this.o.h ?? (this.kind === 'thing' ? 0.16 : this.kind === 'person' ? 0.1 : 0.42); }
  get subH() { const h = this.h; return this.kind === 'thing' ? Math.max(0.045, h * 0.55) : this.kind === 'person' ? h * 0.72 : h * 0.27; }
  get wantSub() { return !!this.subTex && (this.kind !== 'person' || (this.lod === 3 && !(this.o.mark === 'done' && this.doneAge > 6 && !this.hover))); }

  set(o) {
    const had = this.o; this.o = { ...had, ...o };
    if (o.mark !== undefined && o.mark !== had.mark) { this.rm.rev = 0; this.rm.hid = 0; this.doneAge = 0; }
    if (o.ink && o.ink !== 'auto') { this.inkTo = o.ink === 'milk' ? 1 : 0; if (!this.inked) this.ink = this.inkTo; }
    if (o.ink === 'auto' && had.ink && had.ink !== 'auto') this.needInk = true;
    this.build();
  }
  // 换字：等字体到了再画。头顶小字同一条至少停 0.8 秒再换
  build() {
    const text = String(this.o.text ?? ''); let sub = this.o.sub ? String(this.o.sub) : '';
    if (this.kind === 'person') {
      if (sub && this.subShown && sub !== this.subShown && W.t - this.subAt < 0.8) { this.subWait = true; sub = this.subShown; }
      else this.subWait = false;
      let wide = 0; const cs = [...sub], cut = cs.findIndex(c => (wide += THIN.test(c) ? 0.55 : 1) > (EN ? 16 : 13)); if (cut >= 0) sub = cs.slice(0, cut - 1).join('') + '…';      // 按宽度算，英文文件名不会只差两个字母就被截
    }
    const few = this.crew ? brief(text) : text;
    const key = text + '\n' + sub + '\n' + this.h;
    if (key === this.key) { this.layout(); return; }
    this.key = key;
    const gen = ++this.gen, big = this.kind === 'big';
    const load = needFont(`160px ${FONT.head}`, text + sub + few + '国');
    const draw = () => {
      if (gen !== this.gen || this.dead) return;
      const t = text ? acquire(text, big ? 256 : 192) : null, s = sub ? acquire(sub, 160) : null;
      if (this.ready && this.tex?.key !== t?.key && this.kind !== 'big') this.r.rev = 0;       // 名字变了，重新刷一遍
      if (s && this.subTex?.key !== s.key && !this.subTex) this.rs.rev = 0;
      release(this.tex); release(this.subTex); release(this.short); this.tex = t; this.subTex = s; this.short = few !== text ? acquire(few, 192) : null;
      this.main.material.uniforms.map.value = t?.tex ?? null; this.sub.material.uniforms.map.value = s?.tex ?? null;
      if (sub !== this.subShown) this.subAt = W.t;
      this.subShown = sub;
      const first = !this.ready; this.ready = this.stale = this.needInk = true;
      this.layout(); if (big && first) placeBig(this);
    };
    // 字体分段下载偶尔很慢：先用后备字体顶上，到了再换成得意黑
    Promise.race([load, new Promise(res => setTimeout(res, 1500, 'late'))]).then(v => {
      draw();
      if (v === 'late') load.then(() => { if (gen !== this.gen || this.dead) return; texCache.delete((big ? 256 : 192) + '|' + text); texCache.delete('160|' + sub); draw(); });
    });
  }
  // 各块的摆法（本地坐标，米）
  layout() {
    if (!this.ready) return;
    const h = this.h, sh = this.subH, o = this.o, t = this.kind === 'person' && this.lod === 1 && this.short ? this.short : this.tex, s = this.subTex; if (this.kind === 'person' && t) this.main.material.uniforms.map.value = t.tex;
    const mw = t ? t.ink * h : 0, sw = s ? s.ink * sh : 0;
    this.mw = mw; this.sw = sw;
    const place = (m, e, k, x, y) => { if (!e) return; m.scale.set(e.w * k, e.h * k, 1); m.material.uniforms.uSize.value.set(e.w * k, e.h * k); m.position.set(x, y, 0); };
    const subOn = this.rs.on ? 1 - this.rs.hid : 0;
    let x0m = 0, y0 = 0, subY = 0, barTop = null, barBot = null, halfW = mw / 2, bh = 0;
    this.mark = null;
    if (this.kind === 'thing') {
      bh = h * 0.07;
      const hasBar = this.wantBar() || this.rb.on;
      barBot = hasBar ? -h * 0.66 : null;
      subY = (hasBar ? -h * 0.66 - bh - h * 0.14 : -h * 0.6) - sh * 0.5;
    } else if (this.kind === 'person') {
      bh = h * 0.065;
      const bars = !!o.stripe, under = bars ? h * 0.3 : 0;
      this.subK = damp(this.subK ?? 0, subOn > 0 ? 1 : 0, 18, W.dt ?? 1);
      const subSpace = this.subK * sh * 1.35;
      subY = sh * 0.55;
      y0 = h * 0.5 + subSpace + under;
      if (bars || this.rb.on) { barTop = y0 + h * 0.74; barBot = y0 - h * 0.72; halfW = mw / 2; }
      if (this.lod === 0) this.mark = [0, y0, h * 1.12]; else if (this.crew) { x0m = h * 0.45; this.mark = [-mw / 2 - h * 0.23, y0, h * (o.mark ? 1 : 0.8)]; } else if (MARKS[o.mark]) this.mark = [mw / 2 + h * 0.66, y0, h];      // 小助手的状态写在名字左边，正好对着头顶那一侧
    } else {
      bh = 0.06 * h;
      subY = -h * (EN ? 0.67 : 0.54) - sh * 0.6;                                // 英文 y、g 往下伸的尾巴会压到小字，让开一点
      halfW = Math.max(mw, sw) / 2 + h * 0.19;
      if (o.stripe || this.rb.on) { barTop = h * 0.74; barBot = s ? subY - sh * 0.62 - h * 0.17 : -h * 0.74; }
    }
    this.y0 = y0; this.halfW = Math.max(mw, sw) / 2;
    place(this.main, t, h, x0m, y0); place(this.sub, s, sh, 0, subY);
    // 装饰面片的范围 = 两条斜纹和标记的外接框
    let x0 = 1e9, x1 = -1e9, yl = 1e9, yh = -1e9;
    const grow = (ax, ay, bx, by) => { x0 = Math.min(x0, ax); yl = Math.min(yl, ay); x1 = Math.max(x1, bx); yh = Math.max(yh, by); };
    const u = this.deco.material.uniforms;
    for (const [b, y] of [[u.uBar0.value, barTop], [u.uBar1.value, barBot]]) {
      if (y === null) { b.set(0, 0, 1, 0); continue; }
      const n = Math.max(3, Math.round(halfW * 2 / (bh * 4))), half = n * bh * 2;
      this.barN = n;
      b.set(0, y, half, bh); grow(-half - bh * 2.5, y - bh * 2, half + bh * 2.5, y + bh * 2);
    }
    if (this.mark) { const [mx, my, ms] = this.mark; u.uMark.value.set(mx, my, ms); grow(mx - ms * 0.65, my - ms * 0.65, mx + ms * 0.65, my + ms * 0.65); }
    const [lx, ly] = this.off, far = this.kind === 'person' && Math.hypot(lx, ly) > this.px * 0.75 && this.lod > 0; u.uLeadW.value = 0;
    if (far) { const k = 1 / (this.m2px * this.scale), ax = -lx * k, ay = -ly * k, tx = clamp(ax, -this.halfW * 0.8, this.halfW * 0.8), ty = subY && subOn > 0 ? subY - sh * 0.62 : y0 - h * 0.66; if (ay < ty - h * 0.2) { u.uLead.value.set(tx, ty, ax, ay + h * 0.1); u.uLeadW.value = 0.75 * k; grow(Math.min(tx, ax) - h * 0.1, ay, Math.max(tx, ax) + h * 0.1, ty); } }
    this.hasDeco = x1 > x0;
    if (this.hasDeco) {
      this.deco.position.set((x0 + x1) / 2, (yl + yh) / 2, 0); this.deco.scale.set(x1 - x0, yh - yl, 1);
      u.uSize.value.set(x1 - x0, yh - yl); u.uOff.value.set((x0 + x1) / 2, (yl + yh) / 2);
    }
    u.uPeriod.value = bh * 4;
    this.bottom = barBot !== null ? barBot - bh : s ? subY - sh / 2 : y0 - h / 2;
    this.top = barTop !== null ? barTop + bh : y0 + h / 2;
  }
  wantBar() {
    const o = this.o;
    if (this.kind === 'thing') return o.stripe !== false && (o.stripe === true || o.state === 'run' || o.state === 'fail');
    return !!o.stripe;
  }
  dismiss(dur = 0.1) { if (this.dead) return; this.dead = true; this.outDur = dur; this.gen++; dying.add(this); }
  dispose() {
    root.remove(this.group); release(this.tex); release(this.subTex); release(this.short); this.tex = this.subTex = this.short = null;
    for (const m of [this.main, this.sub, this.deco]) m.material.dispose();
  }

  update(dt) {
    if (!this.ready) { if (this.dead) return this.finish(); return; }
    const o = this.o, cam0 = W.camera, cam = cam0.position, h = this.h, g = this.group;
    let fade = 1, want = !this.dead;
    if (this.subWait && W.t - this.subAt >= 0.8) this.build();

    if (this.kind === 'thing') {
      const p = o.pos ?? [0, 1.3, 0]; g.position.set(p[0], p[1], p[2]); g.rotation.y = o.ry ?? 0;
      const dx = cam.x - p[0], dz = cam.z - p[2], d = Math.hypot(dx, cam.y - p[1], dz), near = o.near ?? 6.5;
      this.inRange = d < (this.inRange ? near + 1 : near);
      const front = (dx * Math.sin(g.rotation.y) + dz * Math.cos(g.rotation.y)) / (Math.hypot(dx, dz) || 1);   // 背面和几乎侧着时收掉，不会看到反字
      this.facing = front > (this.facing ? 0.08 : 0.2); this.slide(g.position, g.rotation.y, dt);
      want &&= this.inRange && this.facing && !this.cut && !talking && !(o.roomy && W.mods.player?.small);       // 说话和答题时设施字先收起来，不从对话框边上露半个字；roomy：小窗里地方不够就不写
      fade = smooth(0.4, 0.85, d) * (1 - smooth(0.32, 0.46, (p[1] - cam.y) / Math.hypot(dx, dz)));      // 走到跟前仰着头看，字会被柜子的顶切掉半截，不如收起来
    } else if (this.kind === 'person') {
      const f = this.dead ? null : o.follow?.();                          // 收掉时停在原地，跟的东西可能已经没了
      if (f) {
        const tx = f.x, ty = f.y + (o.lift ?? (h >= 0.115 ? 0.2 : 0.12)), tz = f.z;
        if (!this.placed || Math.hypot(tx - this.pos.x, ty - this.pos.y, tz - this.pos.z) > 0.8) { this.pos.set(tx, ty, tz); this.placed = true; }
        else this.pos.set(damp(this.pos.x, tx, 14, dt), damp(this.pos.y, ty, 14, dt), damp(this.pos.z, tz, 14, dt));
      }
      const d = cam.distanceTo(this.pos), near = o.near ?? 7;
      this.inRange = d < (this.crew ? 40 : this.inRange ? near + 1 : near);                   // 小助手再远也留着，只是越来越简单
      want &&= this.inRange && !!f && !this.out && !!this.to && !talking && !(this.id === 'hero' && bigOne);       // 对话框和大字上已经写着她是谁，头顶不用再写一遍
      const m2px = this.m2px = (W.renderer.domElement.clientHeight || innerHeight) / 2 / Math.tan(cam0.fov * Math.PI / 360) / (this.depth ?? Math.max(0.2, d)), to = this.to;
      this.scale = this.px / (h * m2px);
      if (to) {
        const far = (to.lod > 0) !== (this.lod > 0) || (to.slot !== this.slot && Math.hypot(to.x - this.off[0], to.y - this.off[1]) > this.px * 1.1), sit = () => { this.lod = to.lod; this.slot = to.slot; this.off[0] = to.x; this.off[1] = to.y; this.swap = false; };
        if (cutNow || !this.r.on) { sit(); this.blink = 1; this.show = to.hide ? 0 : 1; }                                // 换机位、刚出现：直接就位
        else if (this.swap ||= far) { this.blink = Math.max(0, this.blink - dt / 0.1); if (!this.blink) sit(); }          // 要挪一大步：淡掉，在新位子上再出来
        else { this.lod = to.lod; this.slot = to.slot; this.off[0] = damp(this.off[0], to.x, 13, dt); this.off[1] = damp(this.off[1], to.y, 13, dt); this.blink = Math.min(1, this.blink + dt / 0.16); }
        this.show = damp(this.show, to.hide ? 0 : 1, 12, dt);
      }
      const yaw = g.rotation.y = Math.atan2(cam0.matrixWorld.elements[8], cam0.matrixWorld.elements[10]);              // 跟画面平行地立着，在画面边上也不会被拉宽，算出来的框才准
      g.position.set(this.pos.x + Math.cos(yaw) * this.off[0] / m2px, this.pos.y + this.off[1] / m2px, this.pos.z - Math.sin(yaw) * this.off[0] / m2px); g.scale.setScalar(this.scale);      if (this.id === 'hero') this.main.material.depthTest = this.sub.material.depthTest = this.deco.material.depthTest = !this.slot;      // 挪到旁边时别被桌上的屏幕切掉一半
      fade = smooth(0.5, 1.0, d) * this.blink * this.show;
    } else {
      if (!this.spot) placeBig(this);
      const d = cam.distanceTo(g.position);
      fade = smooth(0.7, 1.5, d);
      if (!this.dead) {
        this.age += dt;
        const hold = o.hold ?? 3.5;
        if (hold !== Infinity && this.age > hold) { labels.delete(this.id); if (bigOne === this) bigOne = null; this.dismiss(0.18); return; }
        // 走到 65 度以外就按新位置重新立一次
        const dx = cam.x - this.spot.x, dz = cam.z - this.spot.z;
        const front = (dx * Math.sin(g.rotation.y) + dz * Math.cos(g.rotation.y)) / (Math.hypot(dx, dz) || 1);
        this.turned = front < 0.42 ? this.turned + dt : 0;
        if (this.turned > 0.35) { this.replacing = true; }
        if (this.replacing) { want = false; if (!this.r.on && !this.rb.on) { this.replacing = false; this.turned = 0; placeBig(this); want = true; } }
        if (this.cut || W.mods.ui?.asking) want = false;                  // 选项牌展开时，对话框和左上角已经说明白了，大字让开；收起来又回来
        this.shrink = damp(this.shrink, hold === Infinity && this.age > 4 ? 1 : 0, 9, dt);
      }
      g.position.copy(this.stand); this.slide(g.position, g.rotation.y, dt); g.scale.setScalar(this.fit * (1 - 0.3 * this.shrink));   // 只缩不变淡：半透明的字压在窗外楼群上会糊成一片
    }

    // 新出现的字先等一两帧，读到背后是亮是暗再出来，不拿错墨闪一下；半天读不回来也照样出
    this.asks = want && !this.inked && !this.r.on && (!o.ink || o.ink === 'auto'); if (this.asks) { this.held = (this.held ?? 0) + dt; if (this.held < (this.kind === 'big' ? 0.7 : 0.4)) want = false; } else if (!want && !this.r.on) this.needInk = true;

    // 刷出的先后：大字先拉条再出字，别的先出字、条最后
    const big = this.kind === 'big', person = this.kind === 'person', out = this.dead ? this.outDur : big ? 0.18 : 0.1;
    this.shownT = want ? (this.shownT ?? 0) + dt : 0;
    const mainDur = big ? 0.32 : person ? 0.2 : 0.25;
    this.r.step(want && (!big || this.shownT > 0.1), dt, mainDur, out);
    const subWant = want && this.shownT > 0.08 && this.wantSub;
    this.rs.step(subWant, dt, 0.2, out);
    this.rb.step(want && this.wantBar() && (big || this.shownT > mainDur), dt, big ? 0.2 : 0.15, out);
    this.rm.step(want && (this.crew || !!o.mark) && this.shownT > (this.r.rev < 1 ? mainDur : 0), dt, 0.25, out);
    if (o.mark === 'done' && this.rm.rev >= 1) this.doneAge += dt;
    this.layout();

    // 斜纹流动和断开
    const state = big ? o.stripe : o.state, broken = state === 'fail' || state === 'stop';
    const speed = W.reduce ? 0 : big ? (state === 'ask' ? 0.06 : 0) : person ? 0.03 : state === 'run' ? 0.04 : 0;
    this.flow[0] += speed * dt; this.flow[1] += (big ? -speed : speed) * dt;
    // 缺口取整数个周期，断口和两端一样干净
    const period = this.deco.material.uniforms.uPeriod.value;
    let cells = Math.max(2, Math.round((big ? h * 0.55 : 0.12 * h / 0.16) / period));
    if ((cells - (this.barN ?? 0)) % 2) cells++;
    this.gap = damp(this.gap, broken ? cells * period : 0, 14, dt);

    // 墨色
    if (!this.r.on) this.since = null;                                     // 收着的时候没有新读数，想换墨的计时也停掉
    this.ink = Math.abs(this.ink - this.inkTo) < 0.01 ? this.inkTo : damp(this.ink, this.inkTo, 14, dt);
    this.rim = damp(this.rim, this.rimTo, 8, dt);
    const dim = lerp(1, numByTime(1, 0.96, 0.9), this.ink);
    const ink = (out) => out.copy(NAVY).lerp(MILK, this.ink).multiplyScalar(dim), counter = out => out.copy(MILK).lerp(NAVY, this.ink);
    for (const m of [this.main, this.sub]) {
      const u = m.material.uniforms; ink(u.uInk.value); counter(u.uCounter.value);
      u.uRim.value = clamp(this.rim * (m === this.sub ? 1.4 : 1));
      u.uHalo.value = clamp((this.rim - 0.25) * (this.crew ? 1.15 : m === this.sub ? 0.85 : 0.6));
      u.uGamma.value = lerp(0.8, 1.1, this.ink);        // 线性空间混色时深字会变细、浅字会发胖，这里补回来
    }
    wipe(this.main, this.r, fade); wipe(this.sub, this.rs, fade * (big ? 0.95 : 1));
    if (!this.tex || (person && this.lod === 0)) this.main.visible = false;
    if (!this.subTex) this.sub.visible = false;

    // 斜纹：在等你是橙，做完是绿（彩色的条配藏青细边才压得住浅背景），其余跟墨色
    const u = this.deco.material.uniforms, hue = BAR_HUE[big ? o.stripe : person ? 'ask' : null];
    if (hue) { u.uBarCol.value.copy(hue); u.uBarEdge.value.copy(NAVY); u.uRim.value = 0.9; }
    else { ink(u.uBarCol.value); counter(u.uBarEdge.value); u.uRim.value = this.rim; }
    const hid = W.reduce ? 0 : this.rb.hid;
    const show = W.reduce ? (this.rb.on ? 1 : 0) : this.rb.rev;
    u.uShow.value.set(show, show); u.uHide.value = hid; u.uFlow.value.set(this.flow[0], this.flow[1]); u.uGap.value = this.gap;
    if (person) { ink(u.uLeadCol.value); counter(u.uLeadEdge.value); }
    const mk = MARKS[o.mark] ?? (this.crew ? MARKS.dot : null);
    u.uKind.value = mk && this.rm.on ? mk[0] : 0;
    if (mk) {
      u.uMarkCol.value.set(mk[1]); u.uMarkEdge.value.set(mk[2]); u.uEdge.value = mk[3] * h;   // 绿勾在白墙上只有 1.9:1，靠藏青细边
      if (o.mark === 'stop') counter(u.uMarkEdge.value);
    }
    u.uMarkP.value = W.reduce ? 1 : this.rm.rev * (1 - this.rm.hid);
    u.uTime.value = W.reduce ? -1 : W.t;
    u.uAlpha.value = fade * (W.reduce ? this.r.rev * (1 - this.r.hid) : 1);
    this.deco.visible = !!this.hasDeco && (this.rb.on || this.rm.on || (this.r.on && u.uLeadW.value > 0)) && u.uAlpha.value > 0.004;

    if (this.dead && !this.r.on && !this.rs.on && !this.rb.on && !this.rm.on) this.finish();
  }
  // 为了整条留在画面里，沿自己的牌面挪一点
  slide(p, ry, dt) {
    for (const i of [0, 1]) this.push[i] = cutNow || !this.r.on ? this.nudge[i] : damp(this.push[i], this.nudge[i], 13, dt);
    p.x += Math.cos(ry) * this.push[0]; p.z -= Math.sin(ry) * this.push[0]; p.y += this.push[1];
  }
  finish() { dying.delete(this); this.dispose(); }
}

// ---------- 大字摆位：立在她身后、偏一侧，让她挡住第一个字的三成 ----------
const _a = v3(), _b = v3(), _head = v3();
function headOfHero() {
  const hero = W.mods.hero;
  if (hero?.headTop) return hero.headTop(_head) ?? _head;
  const a = W.layout.boss.seat(W.layout.boss.work); return _head.set(a.x, 1.6, a.z);
}
function placeBig(L) {
  const cam = W.camera, o = L.o, h = L.h;
  cam.updateMatrixWorld();
  L.fit = 1; L.turned = 0;
  const blockW = Math.max(L.mw ?? 1, L.sw ?? 0) + h * 0.4;
  let pivot = 0, spot;
  if (o.pos) { spot = v3(...o.pos); if (o.max) L.fit = Math.min(1, o.max / (Math.max(L.mw ?? 1, L.sw ?? 0) + h * 0.52)); }      // 斜纹两头比字各宽出一点，一起算进去
  else if (W.mods.player?.small) {                                           // 小窗：她两边没地方摆字。按屏宽缩好，端端正正立在她头顶上方，一个字都不挡
    const c = headOfHero().clone().applyMatrix4(cam.matrixWorldInverse), z = Math.max(0.6, -c.z), t = Math.tan(cam.fov * Math.PI / 360);
    L.fit = Math.min(1, t * cam.aspect * z * 1.76 / blockW); spot = v3(0, Math.min(c.y + 0.14 - (L.bottom ?? -h) * L.fit, t * z * 0.72), -z).applyMatrix4(cam.matrixWorld);
  }
  else {
    const head = headOfHero(), d = v3(head.x - cam.position.x, 0, head.z - cam.position.z);
    const dist = Math.max(0.3, d.length()); d.normalize();
    if (!d.lengthSq()) d.set(0, 0, -1);
    const right = v3(-d.z, 0, d.x), cover = h * 0.22, mw = L.mw ?? 1;          // 头发和发饰比脑袋宽，这里少要一点，实际挡三成上下
    const solid = [screenBox(), ...uiNow()].filter(Boolean), tries = [...(o.over ? [[0, 0.2]] : []), [1, 1.15], [-1, 1.15], [1, 0.65], [-1, 0.65], [0, 1.0]];      // over：先试她头顶正上方
    let fallback = null;
    for (const [side, behind] of tries) {
      const s = (dist + behind) / dist, half = 0.15 * s;          // 她的半个脑袋投到字那一层有多宽
      const off = side * (half - cover + mw / 2);
      const p = v3(cam.position.x, 0, cam.position.z).addScaledVector(d, dist + behind).addScaledVector(right, off);
      p.y = side ? clamp(cam.position.y + (head.y - 0.11 - cam.position.y) * s, 1.2, 2.0) : head.y + (o.over ? 0.16 : 0.35) + h / 2;
      const c = { p, pivot: -side * (mw / 2 - cover) };
      let inRoom = true; const b = boxAt(p, blockW / 2, -h * 0.8, h * 0.8); let onScreen = !!b && !solid.some(q => over(b, q) > 0);      // 别压在大屏和界面上
      for (const e of [-1, 1]) {
        _a.copy(p).addScaledVector(right, e * blockW / 2);
        if (!W.layout.inside(_a.x, _a.z, 0.1)) inRoom = false;
        _b.copy(_a).project(cam); if (Math.abs(_b.x) > 0.95 || _b.z > 1) onScreen = false;
      }
      if (inRoom && onScreen) { spot = c.p; pivot = c.pivot; break; }
      if (inRoom && !fallback) fallback = c;
    }
    if (!spot) {
      const c = fallback ?? { p: v3(head.x, head.y + 0.5, head.z).addScaledVector(d, 0.5), pivot: 0 };
      spot = c.p; pivot = c.pivot;
      // 还是出画就整体缩小
      const depth = cam.position.distanceTo(spot), halfView = depth * Math.tan(cam.fov * Math.PI / 360) * cam.aspect;
      L.fit = clamp(halfView * 1.5 / blockW, 0.55, 1);
    }
  }
  L.spot = spot;
  const yaw = Math.atan2((o.from?.[0] ?? cam.position.x) - spot.x, (o.from?.[2] ?? cam.position.z) - spot.z);
  L.group.rotation.y = yaw;
  L.stand = v3(spot.x + Math.cos(yaw) * pivot, spot.y, spot.z - Math.sin(yaw) * pivot); L.group.position.copy(L.stand); L.group.scale.setScalar(L.fit);   // 缩小时绕着被她挡住的那一点缩
  L.inner.position.set(-pivot, 0, 0);
  L.needInk = true;
}

// ---------- 按字背后的亮度选墨 ----------
// 把场景（不含字）缩小画一张，读每条字背后那一块。夜里默认白字，背后明显很亮（白墙、亮屏）才用藏青；白天反过来
// 想换的念头要连着 0.8 秒（她的名字 2.5 秒）没变才换，换过 5 秒内不再换：几格亮窗、她转个身都不会让字来回翻。换了时段、换了机位是整个画面都变了，当场定
const crewTurn = {};
function turn(o, now, to, atOnce, wait = 0.8) {
  if (to === now) { o.since = null; return now; } if (atOnce) { o.since = null; o.turnedAt = W.t; return to; }
  o.since ??= W.t; if (W.t - o.since < wait || W.t - (o.turnedAt ?? -9) < 5) return now;
  o.since = null; o.turnedAt = W.t; return to;
}
const PW = 192, PH = 108;
let probeRT = null, nowBuf = null, laterBuf = null, probeAt = -9, probing = false, probeEnv = '', probeNo = 0, readNo = 0;
const probeCam = { p: v3(), q: new THREE.Quaternion() };
function probe(sync) {
  const r = W.renderer, cam = W.camera;
  if (!probeRT) { probeRT = new THREE.WebGLRenderTarget(PW, PH, { type: THREE.HalfFloatType }); nowBuf = new Uint16Array(PW * PH * 4); laterBuf = new Uint16Array(PW * PH * 4); }
  const first = cutNow || probeEnv !== W.env.name, later = !sync && !!r.readRenderTargetPixelsAsync, buf = later ? laterBuf : nowBuf, no = ++probeNo;
  const prev = r.getRenderTarget(), auto = r.shadowMap.autoUpdate, seen = root.visible;
  root.visible = false; r.shadowMap.autoUpdate = false;
  cam.updateMatrixWorld(); root.updateMatrixWorld(true);
  // 每条字要读的屏幕像素位置先记下来（异步读回时镜头可能已经动了）
  const jobs = [];
  for (const L of labels.values()) {
    if (!L.ready || (L.o.ink && L.o.ink !== 'auto') || (L.kind === 'big' && quietFor > 0 && quietFor < 0.3)) continue;      // 大字压着大屏：等屏里的内容淡下去再看
    const pts = [];
    const add = (m, w, hh, nx) => {
      for (let i = 0; i < nx; i++) for (const j of [-0.36, 0, 0.36]) {
        _a.set((i / (nx - 1) - 0.5) * w, j * hh, 0); m.parent.localToWorld(_a.add(m.position)); _a.project(cam);
        if (_a.z > 1 || Math.abs(_a.x) >= 1 || Math.abs(_a.y) >= 1) continue;
        pts.push((((_a.y + 1) / 2 * PH) | 0) * PW + (((_a.x + 1) / 2 * PW) | 0));
      }
    };
    if (L.tex && !(L.kind === 'person' && L.lod === 0)) add(L.main, L.mw, L.h, 9);
    if (L.subTex && L.rs.on) add(L.sub, L.sw, L.subH, 5);
    if (pts.length) jobs.push([L, pts]);
    L.needInk = false;
  }
  r.setRenderTarget(probeRT); r.render(W.scene, cam); r.setRenderTarget(prev);
  root.visible = seen; r.shadowMap.autoUpdate = auto;
  probeCam.p.copy(cam.position); probeCam.q.copy(cam.quaternion); probeEnv = W.env.name; probeAt = W.t;
  const read = () => {
    const F = THREE.DataUtils.fromHalfFloat, k = r.toneMappingExposure;
    const night = probeEnv === 'night', [lo, hi] = night ? [0.2, 0.34] : [0.16, 0.28], pool = [];
    for (const [L, pts] of jobs) {
      const lum = L.lum = pts.map(i => (0.2126 * F(buf[i * 4]) + 0.7152 * F(buf[i * 4 + 1]) + 0.0722 * F(buf[i * 4 + 2])) * k).sort((a, b) => a - b), med = lum[lum.length >> 1];
      L.own = med > hi ? 0 : med < lo ? 1 : L.inked && L.own !== undefined ? L.inkTo : med > (lo + hi) / 2 ? 0 : 1;      // 中间一大段维持现在用着的墨
      if (L.crew) pool.push(L.own); else { const her = L.kind === 'person'; L.inkTo = turn(L, L.inkTo, L.own, first || !L.inked || (!her && L.shownT < 0.3), her ? 2.5 : 0.8); }      // 查资料时网页会从她身后飞过，亮一两秒就走：她的名字多等一会儿再改口
    }
    // 小助手整片用同一种墨，一屏里黑白混着会很乱：偏离这个时段默认的墨要七成以上，换回来六成就够；才来两三个时先用默认的，免得人到齐了又改口
    if (pool.length) { const share = pool.reduce((a, b) => a + b) / pool.length, base = night ? 1 : 0, now = first ? base : crewInk ?? base, odd = pool.length < 4 ? 0 : base ? 1 - share : share; crewInk = turn(crewTurn, now, odd > 0.7 ? 1 - base : odd < 0.4 ? base : now, first || crewInk === null); }
    for (const [L] of jobs) {
      if (L.crew) L.inkTo = crewInk;
      // 反色边看两件事：背后有多少地方和这种墨太接近，以及背后花不花（窗外楼群）
      const lum = L.lum, bad = lum.filter(v => L.inkTo ? v > 0.3 : v < 0.14).length / lum.length;
      const busy = smooth(0.1, 0.4, lum[(lum.length * 0.9) | 0] - lum[(lum.length * 0.1) | 0]);
      L.rimTo = Math.max(L.crew ? 1 : L.kind === 'person' && L.inkTo ? 0.7 : 0, 0.12 + 0.76 * Math.max(clamp(bad * 2.4), busy * 0.8));      // 小助手的名字小，背后又常是显示器和楼群，描边一直给足；她的白字夜里常落在灯照亮的木墙上，也留个下限
      if (first || !L.inked || L.age + (L.shownT ?? 0) < 0.15) { L.ink = L.inkTo; L.rim = L.rimTo; }
      L.inked = true;
    }
  };
  if (!later) { r.readRenderTargetPixels(probeRT, 0, 0, PW, PH, buf); readNo = no; read(); return; }
  probing = true;                                     // 比已经读到的还旧，就不用了；显卡忙的时候晚一点回来的照样收
  r.readRenderTargetPixelsAsync(probeRT, 0, 0, PW, PH, buf).then(() => { if (no > readNo) { readNo = no; read(); } }).catch(() => {}).finally(() => { if (no === probeNo) probing = false; });
}
// 当场读要等显卡把手上的画完，一等就是二十几毫秒。所以平时都是先问、一两帧后再拿；只有镜头一下跳走的那一帧当场读：整个画面都换了，顿一下看不出来
const still = W.q.has('shot') || W.q.has('freeze'), lastCam = { p: v3(), q: new THREE.Quaternion() }; let cutNow = false;
function maybeProbe() {
  if (!root.visible || !W.renderer) return;
  const cam = W.camera; let fresh = false, any = false;
  for (const L of labels.values()) {
    if (!L.ready || (L.o.ink && L.o.ink !== 'auto') || !(L.asks || L.r.on || L.shownT > 0)) continue;
    any = true; if (L.needInk || (L.crew && !L.inked && !L.out && W.t - probeAt > 0.15)) fresh = true;      // 从画面外走进来、还没看过背后的，也算新的
  }
  if (!any) return;
  const jumped = probeCam.p.distanceTo(cam.position) > 0.7 || probeCam.q.angleTo(cam.quaternion) > 0.35 || probeEnv !== W.env.name;
  if (fresh || jumped) { if (cutNow || still) probe(true); else if (!probing || W.t - probeAt > 0.5) probe(false); }
  else if (W.t - probeAt > (probing ? 3 : 0.45)) probe(false);        // 偶尔迟迟不回，别让它堵住
}

// ---------- 摆位：全在屏幕上算，单位是像素，框是 [中心x, 中心y, 半宽, 半高]，y 向上，原点在画面正中 ----------
// 一套规矩管所有的字：
// 1. 字要完整留在画面里，四边留边；锚点出画就不写。
// 2. 界面块、大屏、待办板、会话牌、记数牌、设施字、别人的脸都是障碍，压上去要"付钱"（blocks 里的 flat 和 k），每条字挑最便宜的位子。
// 3. 近的先挑，远的让近的。走动时只有最近几只和正对着的那只写名字，别的收成状态点。
// 位子有惯性（KEEP）：好得不够多就不挪；要挪一大步时先淡掉再在新地方出来，不在画面上飞
const KEEP = 1.8, SEEK = 0.1;
const brief = s => { const c = [...s]; if (LATIN.test(s)) return c.length > 9 ? c.slice(0, 8).join('') + '…' : s; return c.length > 5 ? c.slice(0, 4).join('') + '…' : s; };
const mouse = { x: -1e4, y: -1e4 };
const over = (a, b) => { const x = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0] - a[2], b[0] - b[2]), y = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1] - a[3], b[1] - b[3]); return x > 0 && y > 0 ? x * y / (4 * Math.min(a[2] * a[3], b[2] * b[3])) : 0; };      // 压住了小的那块的几成
const view = () => [innerWidth, W.renderer.domElement.clientHeight || innerHeight];
const spotOf = p => { const [w, h] = view(); _b.copy(p).project(W.camera); return _b.z > 1 ? null : [_b.x * w / 2, _b.y * h / 2]; };
const bound = qs => { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const q of qs) { if (!q) return null; x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); } return [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2]; };
const boxAt = (p, hw, lo, hi) => { const cam = W.camera, dx = p.x - cam.position.x, dz = p.z - cam.position.z, l = Math.hypot(dx, dz) || 1, rx = -dz / l * hw, rz = dx / l * hw; return bound([[-1, lo], [1, lo], [-1, hi], [1, hi]].map(([s, y]) => spotOf(v3(p.x + rx * s, p.y + y, p.z + rz * s)))); };      // 朝着镜头立着的一块
// 墙上、桌上的一块板子占哪一块。走近了有一角在镜头背后，先沿镜头前面切一刀再投影
function panel(q) {
  const c = Math.cos(q.ry) * q.w / 2, s = -Math.sin(q.ry) * q.w / 2, y = q.y ?? (q.h ?? 1) / 2, h = (q.h ?? 1) / 2, near = -0.1, out = [];
  const p = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => v3(q.x + c * a, y + h * b, q.z + s * a).applyMatrix4(W.camera.matrixWorldInverse));
  for (let i = 0; i < 4; i++) { const a = p[i], b = p[(i + 1) % 4]; if (a.z < near) out.push(a); if ((a.z < near) !== (b.z < near)) out.push(a.clone().lerp(b, (near - a.z) / (b.z - a.z))); }
  const [vw, vh] = view(); return out.length ? bound(out.map(a => { a.applyMatrix4(W.camera.projectionMatrix); return [a.x * vw / 2, a.y * vh / 2]; })) : null;
}
const faces = q => { const cam = W.camera.position; return (cam.x - q.x) * Math.sin(q.ry) + (cam.z - q.z) * Math.cos(q.ry) > 0; };
const screenBox = () => { const q = W.layout.items.big; return q && faces(q) ? panel(q) : null; };
// 界面块在哪：一秒问五次就够，问一次浏览器要重排一遍
const UI = '.ses>*,.mt,.wt>*,.ban,.sub,.dlg,.opts>*,.pre,.goods,.tray,.tos>*,.map,.pk,.hn>*,.go1,.pop .b,.dev>*'; let uiBoxes = [], uiAt = -9;
function uiNow() {
  if (W.t - uiAt < 0.2 && W.t >= uiAt) return uiBoxes; uiAt = W.t; uiBoxes = [];
  for (const n of document.getElementById('ui')?.querySelectorAll(UI) ?? []) { const r = n.getBoundingClientRect(); if (r.width > 2 && r.height > 2) uiBoxes.push([r.left + r.width / 2 - innerWidth / 2, innerHeight / 2 - r.top - r.height / 2, r.width / 2, r.height / 2]); }
  return uiBoxes;
}
const fit = (b, f) => { b[0] = clamp(b[0], f.m - f.vw / 2 + b[2], f.vw / 2 - f.m - b[2]); b[1] = clamp(b[1], f.m - f.vh / 2 + b[3], f.vh / 2 - f.m - b[3]); return b; };      // 夹回画面里

// 立在场景里的字（设施字、大字）：被画面边切到、碰到界面块，就在它自己那块牌面上挪一点；要挪太多说明本来就没在看它，收掉
function hold(L, f) {
  const big = L.kind === 'big', g = L.group, sc = big ? g.scale.x : 1, ry = big ? g.rotation.y : L.o.ry ?? 0, rx = Math.cos(ry), rz = -Math.sin(ry), hw = (L.halfW + (big ? L.h * 0.3 : 0)) * sc, lo = L.bottom * sc, hi = L.top * sc;
  const p = big ? v3(L.stand.x + rx * L.inner.position.x * sc, L.stand.y, L.stand.z + rz * L.inner.position.x * sc) : v3(...(L.o.pos ?? [0, 1.3, 0]));
  const at = (a, y) => spotOf(v3(p.x + rx * a, p.y + y, p.z + rz * a)), b = bound([at(-hw, lo), at(hw, lo), at(-hw, hi), at(hw, hi)]), c = at(0, 0), ax = at(0.1, 0), ay = at(0, 0.1); if (!b || !c || !ax || !ay) { L.cut = true; return null; }
  const to = fit([...b], f); for (const q of f.ui) if (over(to, q) > 0) { to[1] = q[1] + Math.sign(to[1] - q[1] || -1) * (q[3] + to[3] + f.m / 2); fit(to, f); }
  const sx = to[0] - b[0], sy = to[1] - b[1], t = sx * 0.1 / (Math.abs(ax[0] - c[0]) > 0.5 ? ax[0] - c[0] : 1e-3), u = (sy - t * 10 * (ax[1] - c[1])) * 0.1 / (ay[1] - c[1] || 1e-3), k = L.cut ? 0.85 : 1;
  L.cut = Math.abs(t) > (hw * 1.15 + 0.05) * k || Math.abs(u) > ((hi - lo) * 1.2 + 0.05) * k || f.ui.some(q => over(to, q) > 0); if (!L.cut) L.nudge = [t, u];
  return L.cut ? null : to;
}
const hushScreen = () => { const b = bigOne?.r.on && !bigOne.dead && bigOne.box, s = b && screenBox(), on = !!s && over(b, s) > 0.03; quietFor = on ? quietFor + W.dt : 0; W.mods.screens?.mute?.(on); };      // 大字压到大屏上，屏里的内容就先淡下去
let quietFor = 0;

// ---- 名字 ----
const SIDE = [0, 0.55, -0.55, 1.05, -1.05];
const sizeOf = (L, lod) => { const h = L.px, t = lod === 1 && L.short ? L.short : L.tex, sub = lod === 3 && L.subTex ? L.subTex.ink * L.subH / L.h : 0; return [Math.max(t.ink + (L.crew ? 0.9 : 0), sub) * h / 2 + h * 0.32, (h * (L.o.stripe ? 1.75 : 1.12) + (sub ? h * 0.97 : 0)) / 2]; };
// 能放的位子：[编号, 横移, 字底边离锚点多高, 本身的价钱]。头顶最好，其次是身边，再不行往外找
function spots(L, hw, hh, f) {
  const h = L.px, k = L.nat / L.h, lift = (L.o.lift ?? (L.crew ? 0.12 : 0.2)) * k, out = [[0, 0, 0, 0]];
  if (L.crew) {
    for (let n = 0; n < 8; n++) for (let i = 0; i < 5; i++) if (n || (i && i < 3)) out.push([n * 5 + i, SIDE[i] * hw, n * h * 0.62, n + Math.abs(SIDE[i]) * 1.6]);
    for (const s of [1, -1]) for (const n of [0, 1]) out.push([50 + n * 2 + (s > 0 ? 1 : 0), s * (0.32 * k + hw), -lift - (0.16 + n * 0.22) * k - hh, 6 + n * 1.5]);      // 身体旁边
    for (const s of [0, 1, -1]) out.push([56 + s, s * hw, -lift - 0.62 * k - 2 * hh, 9 + Math.abs(s)]);                                                       // 桌沿下面
    return out;
  }
  const l = W.mods.hero?.hand?.('left'), r = W.mods.hero?.hand?.('right'), m = l && r ? spotOf(l.add(r).multiplyScalar(0.5)) : null, ahead = m ? m[0] - L.at[0] : 0, side = Math.max(0.26 * k, f.me ? Math.abs(f.me[0] - L.at[0]) + f.me[2] + 4 : 0) + hw, front = s => (s * ahead > 0.1 * k ? 1.4 : 0);      // 手在哪边，她就朝着哪边：名字尽量放她背后
  const beside = (id, s, dy, c) => out.push([id, s * (side + clamp(-dy - lift - 2 * hh, 0, 0.3 * k) * 0.6), dy, c + front(s)]);      // 越往下头发和裙子散得越开，字也让开些
  for (const s of [1, -1]) for (const n of [0, 1, 2]) beside(1 + n + (s > 0 ? 0 : 3), s, -lift - 2 * hh - n * hh * 0.6, 3 + n * 0.8);
  // 从大屏、待办板前面走过时头两边也还在屏上：贴着板子的下沿、左右沿再找一圈
  for (const q of f.boards) {
    const id = 10 + q.id * 4, x = L.at[0], gap = h * 0.4, lo = q[1] - q[3] - gap - 2 * hh - L.at[1], far = d => Math.abs(d) / k * 3;
    if (lo < 0) for (const s of [1, -1]) beside(id + (s > 0 ? 0 : 1), s, lo, 3.4 + far(lo + lift + 2 * hh));
    for (const s of [1, -1]) { const dx = q[0] + s * (q[2] + gap + hw) - x; if (Math.sign(dx) === s && Math.abs(dx) > side && Math.abs(dx) < side + 0.6 * k) out.push([id + (s > 0 ? 2 : 3), dx, -lift - 2 * hh, 3 + front(s) + far(Math.abs(dx) - side) * 1.7]); }
  }
  return out;
}
// 挑一个位子。how：'all' 全部比一遍；'same' 只看现在这个位子还行不行（路过的人和排在后面的名字不算）；'follow' 不算账，只跟着锚点走
function settle(L, lod, f, how) {
  const [hw, hh] = sizeOf(L, lod), was = L.to; let best = null;
  for (const [id, dx, dy, c0] of spots(L, hw, hh, f)) {
    const same = !!was && was.slot === id && was.lod > 0 && (how === 'follow' || L.r.on); if (how !== 'all' ? !same : best && c0 - KEEP >= best.c) continue;
    const x = L.at[0] + dx, y = L.at[1] + dy + hh, b = fit([x, y, hw, hh], f); let bad = 0;
    if (how !== 'follow') for (const q of f.blocks) {
      if (q.own === L || (q.only && q.only !== L) || (q.light && how === 'same')) continue; const o = over(b, q.b); if (o > 0.01) bad += q.flat + q.k * o;
      if (how === 'all' && q.name && dy > L.px && Math.abs(L.at[0] + dx * 0.4 - q.b[0]) < q.b[2] && L.at[1] < q.b[1] && b[1] - hh > q.b[1]) bad += 7;      // 细线别从别人的名字上穿过去
    }
    const c = c0 + bad + (Math.abs(b[0] - x) + Math.abs(b[1] - y)) / L.px * 0.5 - (same ? KEEP : 0);
    if (!best || c < best.c) best = { lod, slot: id, x: b[0] - L.at[0], y: b[1] - hh - L.at[1], b, c, c0, bad, hide: false };
  }
  return best;
}
// 坐得住就不动：先看原位行不行，行就留着；有明显更好的位子空出来，也要空够一秒半才搬过去
function choose(L, f, dt) {
  const top = L.best, floor = L.crew ? 1 : top, search = () => { let r = null; for (let lod = top; lod >= floor; lod--) { r = settle(L, lod, f, 'all'); if (r.c < (!L.crew ? 38 : lod === 1 ? 24 : lod === 2 ? 9 : 14) || (L.hover && lod === 3)) return r; } return !L.crew || r.c > 40 ? { ...r, hide: true } : r; };
  const sat = !!L.to?.lod && L.r.on;                                       // 还没露面的从头挑，不用管上回坐哪
  for (let lod = sat ? top : 0; lod >= floor; lod--) {
    const now = settle(L, lod, f, 'same'); if (!now || now.bad > 5) continue; if (now.c0 < 2.5) { L.better = 0; return now; }
    const r = search(); L.better = !r.hide && r.slot !== now.slot && r.c + 1 < now.c ? (L.better ?? 0) + dt : 0; if (L.better < 1.5) return now; break;
  }
  if (sat && W.t - (L.movedAt ?? -9) < 0.6) { const now = settle(L, Math.min(L.to.lod, top), f, 'follow'); if (now) return { ...now, hide: true }; }      // 刚搬过又被挡：先淡掉等一等，不连着跳
  const r = search(); if (L.to && r.slot !== L.to.slot) L.movedAt = W.t; L.better = 0; return r;
}
// 只剩一个状态点：落在板子和界面块上就往最近的边外让一让；挤着别人的名字或更近的点，就先不出来
function dot(L, f) {
  const h = L.px, r = h * 0.35, b = [L.at[0], L.at[1] + h * 0.5, r, r]; let hide = false;
  for (const q of [...f.boards, ...f.ui]) if (over(b, q) > 0) { const dx = Math.sign(b[0] - q[0]) * (q[2] + r) - b[0] + q[0], dy = Math.sign(b[1] - q[1]) * (q[3] + r) - b[1] + q[1]; if (Math.abs(dx) < Math.abs(dy)) b[0] += dx; else b[1] += dy; if (Math.min(Math.abs(dx), Math.abs(dy)) > h * 3) hide = true; }
  fit(b, f); if (f.blocks.some(q => (q.name || q.dot) && q.own !== L && over(b, q.b) > (L.to?.hide ? 0.02 : 0.2))) hide = true;
  return { lod: 0, slot: 0, x: b[0] - L.at[0], y: b[1] - h * 0.5 - L.at[1], b, c: 0, hide };
}
let soughtAt = -9;
function arrange() {
  const cam = W.camera; cam.updateMatrixWorld();
  const [vw, vh] = view(), s = clamp(vh / 900, 0.94, 1.5), low = vw < 720, L0 = W.layout, player = W.mods.player, ui = uiNow(), f = { vw, vh, m: 12 * s, ui, boards: [], blocks: [] };
  const block = (b, flat, k, o) => { if (b) f.blocks.push({ b, flat, k, ...o }); };
  for (const [i, n] of ['big', 'board', 'sessions', 'flow'].entries()) { const q = L0.items[n], b = q && faces(q) ? panel(q) : null; if (b) { b.id = i; f.boards.push(b); if (i) block(b, 10, 14); else block(b, 45, 20); } }
  for (const q of L0.props ?? []) if (q.k === 'sign' && faces(q) && Math.hypot(q.x - cam.position.x, q.z - cam.position.z) < 13) block(panel(q), 10, 14);      // 墙上的指示牌也是字
  for (const b of ui) block(b, 90, 0);
  for (const L of labels.values()) if (L.kind !== 'person' && L.ready && L.halfW && (L.kind === 'thing' ? L.inRange : L.stand)) { L.box = hold(L, f); if (L.r.on) block(L.box, 45, 0); }
  const list = []; for (const L of labels.values()) if (L.kind === 'person' && L.ready && L.placed && L.tex) list.push(L); if (!list.length) return;
  const hero = labels.get('hero'), head = headOfHero(); if (cam.position.distanceTo(head) < 14) { const b = boxAt(head, 0.19, -0.62, 0.1); block(b, 40, 0, { own: hero }); block(b, 12, 10, { only: hero }); f.me = b; block(boxAt(head, 0.3, -1.0, -0.4), 0, 5, { own: hero }); }
  for (const q of W.mods.boss?.screens ?? []) block(panel(q), 0, 8);
  // 布局里写好的机位（首页、看工位这些）名字都写全；走动、凑近看的时候只写几个
  const posed = player?.mode !== 'walk' && Object.values(L0.cams ?? {}).some(c => Math.hypot(c.pos[0] - cam.position.x, c.pos[1] - cam.position.y, c.pos[2] - cam.position.z) < 0.8);
  let aim = null, aimAt = 1e9; const seen = [];
  for (const L of list) {
    L.depth = Math.max(0.2, -_a.copy(L.pos).applyMatrix4(cam.matrixWorldInverse).z); const at = L.at = spotOf(L.pos), d = L.far = cam.position.distanceTo(L.pos), slack = (L.crew ? (L.out ? 0 : 0.03) : L.out ? -0.03 : 0) * vw, was = L.out; L.out = !at || Math.abs(at[0]) > vw / 2 + slack || Math.abs(at[1]) > vh / 2 + slack || (L.crew && d < 1.4 && player?.peek >= 0) || !!player?.walled?.(L.pos);
    if (L.out !== was) L.stale = true; if (L.out) { L.hover = L.named = false; continue; }
    const k = vh / 2 / Math.tan(cam.fov * Math.PI / 360) / L.depth, b = L.to?.b, hov = !talking && (Math.hypot(mouse.x - at[0], mouse.y - at[1] + 10) < 24 || (!!b && Math.abs(mouse.x - b[0]) < b[2] + 5 && Math.abs(mouse.y - b[1]) < b[3] + 5));
    if (hov !== L.hover) { L.hover = hov; L.stale = true; } L.nat = L.h * k; if (!L.crew) continue;
    if (W.dt > 0) { if (L.last && Math.hypot(L.pos.x - L.last.x, L.pos.z - L.last.z) > 0.25 * W.dt) L.wentAt = W.t; L.last = (L.last ?? v3()).copy(L.pos); } L.walks = W.t - (L.wentAt ?? -9) < 0.5; seen.push(L);
    const lift = (L.o.lift ?? 0.12) * k; block([at[0], at[1] - lift - 0.13 * k, 0.2 * k, 0.15 * k], 0, 9, { own: L, light: L.walks });
    const a = Math.hypot(at[0], at[1] - lift - 0.2 * k); if (!posed && a < Math.max(0.34 * k, 36 * s) * (L.aim ? 1.3 : 1) && d < aimAt) { aim = L; aimAt = d; }
  }
  const rank = L => L.far - (L.named ? 0.7 : 0) - (L.o.mark === 'wait' ? 3 : 0); if (!posed) seen.sort((a, b) => rank(a) - rank(b));
  for (const [i, L] of seen.entries()) { L.aim = L === aim; L.named = posed || L.aim || L.hover || i < (low ? 3 : 4); }
  for (const L of list) if (!L.out) {
    const loud = L.hover || L.aim; L.px = L.crew ? clamp(L.nat, (loud ? 16.5 : 14.2) * s, 18 * s) : clamp(L.nat, 20 * s, 30 * s);      // 小助手的字封顶比她的最小号还小
    const near3 = L.far < (L.o.subNear ?? 3) + (L.lod === 3 ? 0.4 : 0), near2 = L.far < (low ? 4.5 : 8.2) + (L.lod >= 2 ? 0.5 : 0); L.best = !L.crew ? (near3 ? 3 : 2) : !L.named ? 0 : loud || near3 ? 3 : near2 ? 2 : 1;
  }
  const seek = cutNow || W.t < soughtAt || W.t - soughtAt > SEEK || list.some(L => L.stale || (!L.out && !L.to));
  // 她最先挑，再是坐着的由近到远，走着的最后：有人路过时，坐着的那些名字不用跟着让
  const order = L => (L === hero ? -900 : L.best === 0 ? 1e3 : L.hover ? -1e2 : L.walks ? 1e2 : 0) + L.far - (L.o.mark === 'wait' ? 4 : 0);
  list.sort((a, b) => order(a) - order(b));
  for (const L of list) { if (L.out) { L.to = null; continue; } const t = L.to && (L.to.lod ? settle(L, L.to.lod, f, 'follow') : seek ? null : dot(L, f)); if (t) L.to = { ...t, hide: L.to.hide }; if (seek && t && L.best) block(t.b, 6, 0, { own: L, light: true }); }
  if (!seek) return; const gone = clamp(W.t - soughtAt, 0, 0.3); soughtAt = W.t;
  for (const L of list) {
    L.stale = false; if (L.out) continue; f.blocks = f.blocks.filter(q => !(q.own === L && q.light && q.flat));
    let pick = L.best ? choose(L, f, gone) : null; if (pick?.hide && L.crew && !posed) pick = null;                  // 走动时没地方写：收成一个点
    L.to = pick ?? dot(L, f); if (!L.to.hide) block(L.to.b, L.to.lod ? 45 : 6, 0, { own: L, name: L.to.lod > 0, dot: !L.to.lod });
  }
}

// ---------- 对外接口 ----------
let talking = false; bus.on('ui:modal', v => { talking = !!v; uiAt = -9; });
function upsert(kind, id, o) {
  let L = labels.get(id);
  if (L && L.kind !== kind) { remove(id); L = null; }
  if (!L) { L = new Label(kind, id); labels.set(id, L); }
  L.set(o);
}
function remove(id) { const L = labels.get(id); if (!L) return; labels.delete(id); L.dismiss(0.1); }

export async function init() {
  W.scene.add(root);
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !W.mods.mouse?.on) { mouse.x = e.clientX - innerWidth / 2; mouse.y = innerHeight / 2 - e.clientY; } }); document.addEventListener('pointerleave', () => { mouse.x = -1e4; }); bus.on('mouse', v => { if (v) mouse.x = -1e4; });      // 鼠标收着就没有"指着"这回事，看画面正中对着谁
  bus.on('time', () => { for (const L of labels.values()) { L.needInk = true; L.own = undefined; } });
  return {
    thing: (id, o = {}) => upsert('thing', id, o),
    person: (id, o = {}) => upsert('person', id, o),
    drop: id => remove(id),
    big(o = {}) {
      if (bigOne) remove(bigOne.id);
      const id = 'big:' + Math.round(W.t * 1000) + ':' + (bigSeq++);
      upsert('big', id, { hold: 3.5, stripe: null, sub: null, pos: null, ...o });
      bigOne = labels.get(id);
    },
    get bigOn() { return !!bigOne; },
    clearBig() { if (bigOne) { const L = bigOne; bigOne = null; labels.delete(L.id); L.dismiss(0.18); } },
    visible(v) { root.visible = !!v; },
    stats: () => ({ labels: labels.size, dying: dying.size, textures: texCache.size, meshes: root.children.length }),
    update(dt) {
      const cam = W.camera; cutNow = lastCam.p.distanceTo(cam.position) > 0.6 || lastCam.q.angleTo(cam.quaternion) > 1; lastCam.p.copy(cam.position); lastCam.q.copy(cam.quaternion);
      arrange(); hushScreen();
      for (const L of labels.values()) L.update(dt);
      for (const L of dying) L.update(dt);
      maybeProbe();
    },
  };
}
