// 全部模块共用的底子：色卡、共享状态、事件、时间、材质、几何、画布贴图。
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { zh, EN } from 'cw/lang.js';
import { BUILTIN_AVATARS, discoverAvatars, providerDefaultAvatar } from 'cw/avatars.js';
export { THREE };

// ---- 色卡（设计文档里的十色，别处不要再写新的主色）----
export const PAL = {
  orange: '#FC8416', ember: '#EA6410', apricot: '#FFD0A6', milk: '#FFF8EC', navy: '#1E2A5A', lemon: '#FFD92B',
  melon: '#E3264A', mint: '#3FCF9F', grape: '#A78BFA', pink: '#FF8FB6', sky: '#1A94F2',
};
export const FONT = {      // 英文界面前面多一套标点，见 ui.css 开头
  head: (EN ? "'CW Dots'," : '') + "'Smiley Sans','Noto Sans SC','Microsoft YaHei UI',sans-serif",
  body: (EN ? "'CW Marks'," : '') + "'Noto Sans SC','Microsoft YaHei UI','Yu Gothic UI',sans-serif",
  code: "'JetBrains Mono','Cascadia Mono',Consolas,'Noto Sans SC','Microsoft YaHei UI',monospace",
};

function readJsonMap(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeJsonMap(key, map) {
  try {
    if (map && Object.keys(map).length) localStorage.setItem(key, JSON.stringify(map));
    else localStorage.removeItem(key);
  } catch { /* ignore */ }
}

// ---- 共享状态 ----
const _q = new URLSearchParams(location.search);
const _qFps = Number(_q.get('fps'));
export const W = {
  scene: new THREE.Scene(),
  camera: new THREE.PerspectiveCamera(52, 16 / 9, 0.05, 6000),
  renderer: null,
  t: 0, dt: 0, ut: 0,                            // t：世界时间（秒），所有动画只看它，不用 setTimeout。ut：界面的时间，只管"打开多久了才收按键"这类，重演停住时照走
  q: _q,
  embed: _q.get('embed') === '1',
  embedSession: _q.get('session') || '',
  embedCam: _q.get('cam') || 'board',
  pausedRender: false,
  ...(Number.isFinite(_qFps) && _qFps >= 5 && _qFps <= 60 ? { fps: _qFps } : {}),
  env: { name: 'day', day: 1, dusk: 0, night: 0 }, // 三个权重加起来是 1，切换时平滑过渡
  solids: [],                                    // 走路要绕开的东西，三种形状见 nav.js
  hot: [],                                       // 能互动的东西 {id,name,pos:Vector3,r,verb,act}
  anchors: {},                                   // 站位 {x,z,ry}
  layout: null,
  mods: {},                                      // 各模块的接口，按名字取
  reduce: false,                                 // 减少动态
  customAgentName: (() => { try { return localStorage.getItem('cw-agent-name') ?? ''; } catch { return ''; } })(),
  floorAgentNames: readJsonMap('cw-floor-agent-names'),
  floorNames: readJsonMap('cw-floor-names'),
  avatarMode: (() => { try { const v = localStorage.getItem('cw-avatar-mode'); return v === 'manual' ? 'manual' : 'auto'; } catch { return 'auto'; } })(),
  customAvatarId: (() => { try { return localStorage.getItem('cw-avatar-id') ?? ''; } catch { return ''; } })(),
  floorAvatars: readJsonMap('cw-floor-avatars'),
  avatars: [...BUILTIN_AVATARS],
  sessionModel: '',
  sessionProvider: '',
  sessionProviderLabel: '',
  sessionRoot: '',
  sessionFloor: 2,
  sessionAccent: '#FC8416',
  floorKey(f = this.sessionFloor) {
    return String(Math.max(1, Math.round(Number(f) || this.sessionFloor || 2)));
  },
  floorName(f = this.sessionFloor) {
    return String(this.floorNames?.[this.floorKey(f)] ?? '').trim();
  },
  setFloorName(floor, v) {
    const key = this.floorKey(floor);
    const clean = String(v ?? '').trim().slice(0, 40);
    if (clean) this.floorNames[key] = clean;
    else delete this.floorNames[key];
    writeJsonMap('cw-floor-names', this.floorNames);
    bus.emit('floor:name', { floor: Number(key), name: clean });
    bus.emit('floor:change', {
      provider: this.sessionProvider,
      providerLabel: this.sessionProviderLabel,
      floor: this.sessionFloor,
      accent: this.sessionAccent,
    });
  },
  floorAvatarId(f = this.sessionFloor) {
    return String(this.floorAvatars?.[this.floorKey(f)] ?? '').trim();
  },
  floorAgentName(f = this.sessionFloor) {
    return String(this.floorAgentNames?.[this.floorKey(f)] ?? '').trim();
  },
  agentName(f = this.sessionFloor) {
    return this.floorAgentName(f) || this.customAgentName || this.sessionModel || this.sessionProviderLabel || 'The Agent Office';
  },
  activeAvatarId(f = this.sessionFloor) {
    const qHero = this.q.get('hero');
    if (qHero === '0') return '';
    if (qHero) return qHero;
    const perFloor = this.floorAvatarId(f);
    if (perFloor) return perFloor;
    if (this.avatarMode === 'manual' && this.customAvatarId) return this.customAvatarId;
    return providerDefaultAvatar(this.sessionProvider);
  },
  setFloorAvatar(floor, idOrAuto) {
    const key = this.floorKey(floor);
    const clean = String(idOrAuto ?? 'auto').trim();
    if (!clean || clean === 'auto') delete this.floorAvatars[key];
    else this.floorAvatars[key] = clean;
    writeJsonMap('cw-floor-avatars', this.floorAvatars);
    const target = this.activeAvatarId();
    bus.emit('avatar:select', target);
    bus.emit('avatar:change', { mode: this.avatarMode, id: target, floor: Number(key) });
  },
  setAvatar(idOrAuto, opts = {}) {
    if (opts && opts.floor != null) return this.setFloorAvatar(opts.floor, idOrAuto);
    const clean = String(idOrAuto ?? 'auto').trim();
    if (!clean || clean === 'auto') {
      this.avatarMode = 'auto';
      this.customAvatarId = '';
      try {
        localStorage.setItem('cw-avatar-mode', 'auto');
        localStorage.removeItem('cw-avatar-id');
      } catch { /* ignore */ }
    } else {
      this.avatarMode = 'manual';
      this.customAvatarId = clean;
      try {
        localStorage.setItem('cw-avatar-mode', 'manual');
        localStorage.setItem('cw-avatar-id', clean);
      } catch { /* ignore */ }
    }
    const target = this.activeAvatarId();
    bus.emit('avatar:select', target);
    bus.emit('avatar:change', { mode: this.avatarMode, id: target });
  },
  async refreshAvatars() {
    this.avatars = await discoverAvatars();
    bus.emit('avatar:list', this.avatars);
    return this.avatars;
  },
  setFloorAgentName(floor, v) {
    const key = this.floorKey(floor);
    const clean = String(v ?? '').trim().slice(0, 40);
    if (clean) this.floorAgentNames[key] = clean;
    else delete this.floorAgentNames[key];
    writeJsonMap('cw-floor-agent-names', this.floorAgentNames);
    bus.emit('agent:name', this.agentName());
  },
  setAgentName(v, opts = {}) {
    if (opts && opts.floor != null) return this.setFloorAgentName(opts.floor, v);
    const clean = String(v ?? '').trim().slice(0, 40);
    this.customAgentName = clean;
    try { if (clean) localStorage.setItem('cw-agent-name', clean); else localStorage.removeItem('cw-agent-name'); } catch { /* ignore */ }
    bus.emit('agent:name', this.agentName());
  },
  setSessionModel(m) {
    const clean = String(m ?? '').trim();
    if (clean === this.sessionModel) return;
    this.sessionModel = clean;
    bus.emit('agent:name', this.agentName());
  },
  setSessionContext(o = {}) {
    const prevAvatar = this.activeAvatarId();
    if (o.provider !== undefined) this.sessionProvider = String(o.provider || '');
    if (o.providerLabel !== undefined) this.sessionProviderLabel = String(o.providerLabel || '');
    if (o.root !== undefined) this.sessionRoot = String(o.root || '');
    if (Number.isFinite(o.floor)) this.sessionFloor = Math.max(1, Math.round(o.floor));
    if (o.accent) this.sessionAccent = String(o.accent);
    if (o.model !== undefined) this.sessionModel = String(o.model || '').trim();
    bus.emit('floor:change', {
      provider: this.sessionProvider,
      providerLabel: this.sessionProviderLabel,
      floor: this.sessionFloor,
      accent: this.sessionAccent,
    });
    bus.emit('agent:name', this.agentName());
    const nextAvatar = this.activeAvatarId();
    if (nextAvatar !== prevAvatar) {
      bus.emit('avatar:select', nextAvatar);
      bus.emit('avatar:change', { mode: this.avatarMode, id: nextAvatar });
    }
  },
};

// ---- 事件 ----
const subs = new Map();
export const bus = {
  on(type, fn) { if (!subs.has(type)) subs.set(type, new Set()); subs.get(type).add(fn); return () => subs.get(type).delete(fn); },
  emit(type, data) {
    for (const key of [type, '*']) subs.get(key)?.forEach(fn => {
      try { key === '*' ? fn(type, data) : fn(data); } catch (e) { console.error('[bus ' + type + ']', e); }
    });
  },
};

// ---- 数学 ----
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, k) => a + (b - a) * k;
// 摆不下全部时摆哪几个：照原来的先后取靠前的。一定要露面的（must）在后头，就连同它的上级一起摆，挤掉最靠后的那几个普通的，先后不变
export function fewer(list, n, must) {
  if (list.length <= n) return list; const at = new Map(list.map(s => [s.id, s])), keep = new Set(list.filter(must).slice(0, n));
  for (const x of [...keep]) for (let p = at.get(x.parent), k = 0; p && k < 20 && keep.size < n; p = at.get(p.parent), k++) keep.add(p);
  for (const x of list) { if (keep.size >= n) break; keep.add(x); } return list.filter(x => keep.has(x));
}
export const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));   // rate 越大越快
const two = n => String(Math.floor(n)).padStart(2, '0');
export const lasted = s => (s < 60 ? zh`${Math.max(1, Math.floor(s))}秒` : s < 3600 ? zh`${Math.floor(s / 60)}分钟 ${two(s % 60)}秒` : zh`${Math.floor(s / 3600)}小时 ${two(s % 3600 / 60)}分钟`);      // 用了多久，写法和客户端一样：13秒、1分钟 04秒
export const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
export const angDelta = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const deg = d => d * Math.PI / 180;
export const ease = {
  linear: k => k, in: k => k * k, out: k => 1 - (1 - k) * (1 - k), io: k => k * k * (3 - 2 * k),
  outCubic: k => 1 - Math.pow(1 - k, 3), back: k => 1 + 2.7 * Math.pow(k - 1, 3) + 1.7 * Math.pow(k - 1, 2),
};
export function rng(seed = 1) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---- 世界时间上的定时和补间 ----
const jobs = new Set();
export function tween(dur, fn, e = ease.io) {                 // 返回 Promise；p.cancel() 可取消
  const job = { at: W.t, dur: Math.max(dur, 1e-6), fn, e }; jobs.add(job);
  const p = new Promise(res => { job.res = res; });
  p.cancel = () => { jobs.delete(job); job.res(false); };
  fn(e(0)); return p;
}
export const wait = sec => tween(sec, () => {});
export function after(sec, fn) { const p = wait(sec); p.then(ok => { if (ok !== false) fn(); }); return p; }
export function runJobs() {
  if (late.size) catchUp();
  if (!jobs.size) return;
  for (const j of [...jobs]) {
    if (!jobs.has(j)) continue;
    const k = clamp((W.t - j.at) / j.dur); try { j.fn(j.e(k)); } catch (e) { jobs.delete(j); j.res(false); console.error('[动画]', e); continue; }      // 一段动画坏了只停它自己，不拖住整间屋子
    if (k >= 1) { jobs.delete(j); j.res(true); }
  }
}

// ---- 颜色 ----
export const color = c => new THREE.Color(PAL[c] ?? c);
const _c = [new THREE.Color(), new THREE.Color(), new THREE.Color()];
export function byTime(out, day, dusk, night) {               // 按昼夜权重混色
  _c[0].set(PAL[day] ?? day); _c[1].set(PAL[dusk] ?? dusk); _c[2].set(PAL[night] ?? night);
  const { day: a, dusk: b, night: c } = W.env;
  return out.setRGB(_c[0].r * a + _c[1].r * b + _c[2].r * c, _c[0].g * a + _c[1].g * b + _c[2].g * c, _c[0].b * a + _c[1].b * b + _c[2].b * c);
}
export const numByTime = (day, dusk, night) => day * W.env.day + dusk * W.env.dusk + night * W.env.night;
// 屋里所有的钟都看它：平时是真的时间，重演时是录制那会儿的时间，截图时按时段定死，几张图对得上
export const clockNow = () => { const d = W.now?.() ?? new Date(); if (W.q.has('shot')) d.setHours(...({ dusk: [17, 48], night: [21, 36] }[W.env.name] ?? [10, 24]), 0, 0); return d; };

// ---- 材质和几何（都带缓存，能共用就共用）----
const mats = new Map(), geos = new Map();
export function mat(c, o = {}) {
  const { rough = 0.82, metal = 0, glow, power = 1, alpha = 1, side = THREE.FrontSide, fresh = false } = o;
  const key = [PAL[c] ?? c, rough, metal, glow && (PAL[glow] ?? glow), power, alpha, side].join('|');
  if (!fresh && mats.has(key)) return mats.get(key);
  const m = new THREE.MeshStandardMaterial({ color: color(c), roughness: rough, metalness: metal, side });
  if (glow) { m.emissive = color(glow); m.emissiveIntensity = power; }   // power > 1 才会泛光
  if (alpha < 1) { m.transparent = true; m.opacity = alpha; m.depthWrite = alpha > 0.6; }
  W.airy?.(m);                                                           // 跟屋里其他东西吃同一份窗光
  if (!fresh) mats.set(key, m);
  return m;
}
function geo(key, make) { if (!geos.has(key)) geos.set(key, make()); return geos.get(key); }
export function add(parent, geometry, material, x = 0, y = 0, z = 0, o = {}) {
  const m = new THREE.Mesh(geometry, material); m.position.set(x, y, z);
  if (o.ry) m.rotation.y = o.ry; if (o.rx) m.rotation.x = o.rx; if (o.rz) m.rotation.z = o.rz;
  m.castShadow = o.cast ?? true; m.receiveShadow = o.receive ?? true; if (o.name) m.name = o.name;
  parent.add(m); return m;
}
// 圆角方块。x/y/z 是中心。r 是圆角半径（家具 0.015 到 0.04，玩具感的东西可以更大）
export function block(parent, w, h, d, c, x, y, z, o = {}) {
  const r = Math.min(o.r ?? 0.02, w / 2.01, h / 2.01, d / 2.01);
  const g = r < 0.002 ? geo(`b${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d))
    : geo(`r${w}|${h}|${d}|${r}`, () => new RoundedBoxGeometry(w, h, d, 3, r));
  return add(parent, g, c.isMaterial ? c : mat(c, o), x, y, z, o);
}
export function rod(parent, rt, rb, h, c, x, y, z, o = {}) {
  const n = o.seg ?? 20;
  return add(parent, geo(`c${rt}|${rb}|${h}|${n}`, () => new THREE.CylinderGeometry(rt, rb, h, n)), c.isMaterial ? c : mat(c, o), x, y, z, o);
}
export function ball(parent, r, c, x, y, z, o = {}) {
  return add(parent, geo(`s${r}|${o.seg ?? 20}`, () => new THREE.SphereGeometry(r, o.seg ?? 20, (o.seg ?? 20) * 0.7 | 0)), c.isMaterial ? c : mat(c, o), x, y, z, o);
}
export function group(parent, x = 0, y = 0, z = 0, ry = 0, name) {
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; if (name) g.name = name; parent?.add(g); return g;
}

// 家具脚下的软影子（便宜，又能让东西"落"在地上）。w/d 是物体占地，soft 是向外晕开的宽度
const contactMats = new Map();
export function contact(parent, w, d, o = {}) {
  const { soft = 0.22, a = 0.34, x = 0, z = 0, y = 0.006, round = 0.06, fresh = false } = o;
  const W2 = w + soft * 2, D2 = d + soft * 2, S = 128;
  const tex = geo(`shadow${w.toFixed(2)}|${d.toFixed(2)}|${soft}|${round}`, () => {
    const c = document.createElement('canvas'); c.width = S; c.height = Math.max(16, Math.round(S * D2 / W2)); const g = c.getContext('2d');
    const k = S / W2; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);   // 必须先铺黑底，透明像素上传后会把模糊边吃掉
    g.filter = `blur(${soft * k * 0.45}px)`; g.fillStyle = '#fff';
    g.beginPath(); g.roundRect(soft * k, soft * k, w * k, d * k, round * k); g.fill();
    const t = new THREE.CanvasTexture(c); return t;
  });
  const matKey = `${tex.uuid}|${a}`;
  let cm = !fresh ? contactMats.get(matKey) : null;
  if (!cm) {
    cm = new THREE.MeshBasicMaterial({ color: '#2a1c33', alphaMap: tex, transparent: true, opacity: a, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    if (!fresh) contactMats.set(matKey, cm);
  }
  const m = new THREE.Mesh(geo('plane1', () => new THREE.PlaneGeometry(1, 1)), cm);
  m.rotation.x = -Math.PI / 2; m.scale.set(W2, D2, 1); m.position.set(x, y, z); m.renderOrder = 1; parent.add(m); return m;
}

// ---- 画布贴图 ----
const repaint = new Set(), late = new Set(), fill = CanvasRenderingContext2D.prototype.fillText;      // late：字体到了、排队等重画的
export function canvasTex(w, h, paint, o = {}) {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d'); const tex = new THREE.CanvasTexture(canvas); g.fillText = (...a) => { api.words = true; fill.apply(g, a); };      // 记下谁写了字：字体到了只重画它们
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = o.aniso ?? 8; tex.generateMipmaps = o.mip ?? true;
  tex.minFilter = tex.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  let disposed = false;
  const api = {
    canvas, g, tex, w, h,
    paint: (...a) => { if (disposed) return; api.last = a; paint(g, w, h, ...a); tex.needsUpdate = true; },
    dispose: () => { if (disposed) return; disposed = true; repaint.delete(api); late.delete(api); tex.dispose(); },
  };
  if (o.auto !== false) { api.paint(); repaint.add(api); }
  return api;
}
// 网页字体是分段加载的：先 await 这一句再画，中文才不会掉回系统字体。四张字体清单不挡开门画面（index.html 里先当成打印用的取），这里等它们到齐再问
const lists = Promise.all([...document.querySelectorAll('link[media=print]')].map(l => {
  if (l.sheet) return Promise.resolve();
  return new Promise(res => {
    const done = () => { clearTimeout(tid); res(); };
    const tid = setTimeout(done, 4000);
    l.addEventListener('load', done, { once: true });
    l.addEventListener('error', done, { once: true });
  });
}));
export const needFont = (font, text) => lists.then(() => document.fonts.load(font, text)).catch(() => []);
document.fonts.addEventListener?.('loadingdone', () => repaint.forEach(a => { if (a.words) late.add(a); }));
export function catchUp(ms = 0) {                             // 一帧补画一张；开门前给足时间一次补完
  const t0 = performance.now(); for (const a of late) { late.delete(a); a.paint(...(a.last ?? [])); if (performance.now() - t0 >= ms) break; }
  return late.size;
}

export function roundRect(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
// 一个字一个词各量一次就记住（按字号的比例记，换字号也能用）：以前每加一个字都把整行重量一遍，六张网页卡片要五十毫秒
const widths = new Map();
export function ruler(g) {
  const f = g.font, mPx = /([\d.]+)px/.exec(f), px = (mPx && parseFloat(mPx[1])) || 16, k = mPx ? f.replace(/[\d.]+px/, '') : f; if (!widths.has(k)) widths.set(k, new Map());
  const m = widths.get(k); if (m.size > 6000) m.clear(); return s => { let w = m.get(s); if (w === undefined) m.set(s, w = g.measureText(s).width / px); return w * px; };
}
export const WORDS = EN ? /[(“‘"'[]*[\p{sc=Latin}\p{sc=Cyrillic}\p{sc=Greek}\p{sc=Hangul}\p{sc=Arabic}\p{sc=Hebrew}\p{sc=Devanagari}\p{M}0-9_\-./:@#%’'&+=$]+[,.;:!?)”’"'…\]]*|\s|./gu : /[A-Za-z0-9_\-./:@#%]+|\s|./gu;      // 换行时不拆开的一截：英文连着前后的标点，免得逗号、引号落到行首；俄文、韩文这些用空格分词的也整个词走，系统不是中文的都看这一版
export function wrapText(g, text, maxW) {                     // 中英文混排换行
  const wide = ruler(g), out = []; for (const para of String(text).split('\n')) {
    let line = '', w = 0; for (const tk of para.match(WORDS) ?? []) {
      const tw = wide(tk); if (w + tw > maxW && line) { out.push(line); line = tk.trim() ? tk : ''; w = line ? tw : 0; } else { line += tk; w += tw; }
    } out.push(line);
  } return out;
}
