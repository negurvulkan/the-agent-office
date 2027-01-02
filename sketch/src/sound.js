// 声音：全部用 WebAudio 现场合成，不用音频文件。默认关，按 M 开。
// 有音高的提示只从 D E 升F A B 里取，叠在一起不打架；泛音只用八度，免得带出调外的音。
import { W, bus, clamp, rng, numByTime, v3 } from 'cw/core.js';

const HZ = { A2: 110, A3: 220, D4: 293.66, A4: 440, B4: 493.88, D5: 587.33, E5: 659.26, Fs5: 739.99, A5: 880, B5: 987.77,
  D6: 1174.66, E6: 1318.51, Fs6: 1479.98, A6: 1760, B6: 1975.53, D7: 2349.32 };
const CRAB = [HZ.D6, HZ.E6, HZ.Fs6, HZ.A6, HZ.B6];

// 目标响度：相对提问音的分贝（一样样听着定的；没单独定的按同类给）。响度取 50 毫秒滑窗的最大 RMS
const DB = {
  key: -14, enter: -12, paper: -16, paperDown: -16, note: -16, step: -20, foot: -24, crab: -24, crabHi: -12, crabDone: -12,
  accept: -6, ask1: 0, ask2: 0, permit: -2, done: -3, fail: -12, stop: -8, pick: -22, choose: -10,
  send: -10, vend: -26, drop: -12, lift: -12, whoosh: -16, card: -18, click: -18, toast: -10, amb: -34,
};
// 每个配方原始响度到目标的换算系数（离线渲染实测后填进来的，改配方要重新量）
const TRIM = {                                                  // 提问音最响的 50 毫秒定在 -11 dBFS
  key: 1.185, enter: 0.588, paper: 0.223, paperDown: 0.261, note: 0.184, step: 0.12, foot: 0.075, crab: 0.102, crabHi: 0.262, crabDone: 0.17,
  accept: 0.234, ask1: 0.439, ask2: 0.428, permit: 0.647, done: 0.286, fail: 0.169, stop: 0.174, pick: 0.105, choose: 0.207,
  send: 0.279, vend: 0.0194, drop: 0.253, lift: 0.108, whoosh: 0.318, card: 0.255, click: 0.164, toast: 0.155, amb: 0.0545,
};

const MAX_VOICES = 24, GAP = 0.035;
const URGENT = new Set(['ask', 'ask1', 'ask2', 'permit']);   // 失焦时只留这几声
const LOOPS = new Set(['vend', 'amb']);

// ---- 合成的小零件。v 是一次发声：{ c 上下文, out 出口, t 起点, k 音高倍率, src, nodes, rand, end }
const noises = new WeakMap();
function noiseBuf(c) {                                          // 固定种子：每次渲染一样，好量好比
  let b = noises.get(c);
  if (!b) {
    b = c.createBuffer(1, c.sampleRate * 4, c.sampleRate); const d = b.getChannelData(0), r = rng(7);
    for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
    noises.set(c, b);
  }
  return b;
}
const node = (v, n) => (v.nodes.push(n), n);
const gainNode = (v, g = 1, to) => { const n = node(v, v.c.createGain()); n.gain.value = g; if (to) n.connect(to); return n; };
const filt = (v, type, f, q, to) => { const n = node(v, v.c.createBiquadFilter()); n.type = type; n.frequency.value = f; if (q != null) n.Q.value = q; if (to) n.connect(to); return n; };

const PAD = 0.006;                                              // 收到 0 之后再留几毫秒静音，停源不咬到尾巴

// 包络：从 0 起、到 0 收，头尾都不会"啪"。len 是总长（含起音 a 和收尾 r）
function envelope(v, t, a, len, peak, to, r = 0.006) {
  const e = gainNode(v, 0, to), p = e.gain;
  p.setValueAtTime(0, t); p.linearRampToValueAtTime(peak, t + a);
  p.exponentialRampToValueAtTime(peak * 0.004, t + len - r); p.linearRampToValueAtTime(0, t + len);
  v.end = Math.max(v.end, t + len + PAD - v.t);
  return e;
}
function start(v, s, t, len) { s.start(t); s.stop(t + len + 0.002); v.src.push(s); }

function tone(v, { f, at = 0, len = 0.2, a = 0.004, g = 1, type = 'sine', to, glide, r, bend }) {
  const t = v.t + at / v.k, L = len / v.k, o = node(v, v.c.createOscillator());
  o.type = type; o.frequency.setValueAtTime(f * v.k, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(glide * v.k, t + (bend ?? L));
  o.connect(envelope(v, t, a, L, g, to ?? v.out, r));
  start(v, o, t, L);
}
function noise(v, { at = 0, len = 0.05, a = 0.002, g = 1, type = 'bandpass', f = 2000, q = 1, f2, to, shape, r }) {
  const t = v.t + at / v.k, L = len / v.k, s = node(v, v.c.createBufferSource());
  s.buffer = noiseBuf(v.c); s.loop = true; s.loopStart = 0; s.loopEnd = 4;
  const fl = filt(v, type, f * v.k, q);
  if (f2) { fl.frequency.setValueAtTime(f * v.k, t); fl.frequency.exponentialRampToValueAtTime(f2 * v.k, t + L); }
  let e;
  if (shape) {                                                  // 鼓起来再落下的气声（纸、嗖）
    e = gainNode(v, 0, to ?? v.out);
    e.gain.setValueAtTime(0, t); shape.forEach(([x, y]) => e.gain.linearRampToValueAtTime(y * g, t + L * x)); e.gain.linearRampToValueAtTime(0, t + L);
    v.end = Math.max(v.end, t + L + PAD - v.t);
  } else e = envelope(v, t, a, L, g, to ?? v.out, r);
  s.connect(fl); fl.connect(e);
  const off = v.rand() * 3; s.start(t, off); s.stop(t + L + 0.002); v.src.push(s);
}
// 玻璃铃：基音 + 两个八度泛音，越高的越早散
function glass(v, f, at, len, g = 1) {
  tone(v, { f, at, len, g });
  tone(v, { f: f * 2, at, len: len * 0.55, g: g * 0.22 });
  tone(v, { f: f * 4, at, len: len * 0.18, g: g * 0.07, a: 0.002 });
}
// 木头敲击：短促基音 + 高两个八度的"笃" + 一丁点接触噪声
function wood(v, f, at, len = 0.1, g = 1) {
  tone(v, { f, at, len, g, a: 0.0025 });
  tone(v, { f: f * 4, at, len: len * 0.3, g: g * 0.3, a: 0.0015 });
  noise(v, { at, len: 0.012, g: g * 0.25, f: f * 5, q: 1.2 });
}

// 纸纤维的细碎响：几颗随机的小噪声粒，少了它只是一声'嘘'
// （频率跟着扫的方向走）
function crackle(v, f0, f1) {
  for (let i = 0; i < 6; i++) noise(v, { at: 0.012 + i * 0.019 + v.rand() * 0.008, len: 0.006, a: 0.001, r: 0.002, f: f0 + (f1 - f0) * i / 5, q: 1.5, g: 0.5 + v.rand() * 0.8 });
}

// ---- 配方 ----
const R = {
  key(v) {
    v.k *= 0.85 + v.rand() * 0.3;                               // 每下音高随机，连敲才不像机关枪
    noise(v, { len: 0.012, f: 2950, q: 1.6, g: 1, a: 0.001, r: 0.002 });
    tone(v, { f: 180, len: 0.025, g: 0.24, a: 0.002 });
  },
  enter(v) {                                                    // 低四度、长一倍
    v.k *= 0.749 * (0.97 + v.rand() * 0.06);
    noise(v, { len: 0.018, f: 2950, q: 1.4, g: 1, a: 0.001, r: 0.003 });
    tone(v, { f: 180, len: 0.05, g: 0.45, a: 0.002 });
  },
  paper(v) { noise(v, { len: 0.15, f: 2000, f2: 6000, q: 0.9, shape: [[0.12, 0.7], [0.35, 0.3], [0.55, 1], [0.8, 0.4]] }); crackle(v, 2600, 5200); },
  paperDown(v) { noise(v, { len: 0.15, f: 6000, f2: 2000, q: 0.9, shape: [[0.2, 0.55], [0.45, 0.3], [0.7, 1], [0.85, 0.3]] }); crackle(v, 4800, 2400); },
  note(v) {
    noise(v, { len: 0.04, f: 3600, q: 0.8, g: 0.8 });
    tone(v, { f: HZ.A3, at: 0.012, len: 0.07, g: 0.9 });
  },
  step(v) {
    v.side ^= 1; v.k *= v.side ? 1.025 : 0.975;                 // 左右脚差一点
    tone(v, { f: 92, glide: 72, len: 0.06, g: 1, a: 0.005 });
    noise(v, { len: 0.03, type: 'lowpass', f: 900, q: 0.5, g: 0.7 });
  },
  foot(v, o) {                                                  // 你自己的脚步：脚跟一下，前掌跟着轻轻一下
    v.k *= (o.left ? 1.03 : 0.97) * (0.98 + v.rand() * 0.04); const at = o.run ? 0.03 : 0.055, g = 0.9 + v.rand() * 0.2, p = node(v, v.c.createStereoPanner()), to = gainNode(v, Math.SQRT2, p); p.pan.value = o.left ? -0.15 : 0.15; p.connect(v.out);      // 左脚偏左一点、右脚偏右一点，戴耳机听得出来
    if (o.kind === 'wood') { tone(v, { f: 112, glide: 84, len: 0.06, g, to }); tone(v, { f: 400, len: 0.022, g: 0.22 * g, a: 0.002, to }); noise(v, { len: 0.016, f: 1300, g: 0.4 * g, to }); noise(v, { at, len: 0.03, type: 'lowpass', f: 800, q: 0.5, g: 0.3 * g, a: 0.004, to }); }
    else if (o.kind === 'stone') { tone(v, { f: 104, glide: 82, len: 0.045, g: g * 1.1, to }); noise(v, { len: 0.02, f: 1900, q: 1.2, g: 1.2 * g, a: 0.0015, to }); noise(v, { at, len: 0.025, f: 1500, g: 0.45 * g, a: 0.003, to }); }
    else { tone(v, { f: 80, glide: 62, len: 0.07, g: 0.63 * g, a: 0.007, to }); noise(v, { len: 0.045, type: 'lowpass', f: 520, q: 0.5, g: 0.32 * g, a: 0.004, to }); }
  },
  crab(v) {
    const lp = filt(v, 'lowpass', 1800, 0.5, v.out);
    tone(v, { f: 620 + v.rand() * 160, type: 'square', len: 0.02, g: 1, to: lp, a: 0.003, r: 0.005 });
  },
  crabHi(v, o) {
    const f = CRAB[noteOf(o.id)];
    tone(v, { f, type: 'triangle', len: 0.11, g: 1, a: 0.006 });
    tone(v, { f: f * 2, len: 0.05, g: 0.12 });
  },
  crabDone(v, o) {                                              // 同一个音：轻一下、实一下，带点余音
    const f = CRAB[noteOf(o.id)];
    tone(v, { f, type: 'triangle', len: 0.08, g: 0.7, a: 0.006 });
    tone(v, { f, type: 'triangle', at: 0.1, len: 0.34, g: 1, a: 0.006 });
    tone(v, { f: f * 2, at: 0.1, len: 0.2, g: 0.14 });
  },
  accept(v) { glass(v, HZ.D5, 0, 0.3, 0.85); glass(v, HZ.A5, 0.12, 0.72, 1); },
  ask1(v) { glass(v, HZ.A5, 0, 1.0); tone(v, { f: HZ.A4, len: 0.4, g: 0.2, a: 0.008 }); },
  ask2(v) { glass(v, HZ.D6, 0, 1.2); tone(v, { f: HZ.D5, len: 0.5, g: 0.2, a: 0.008 }); },
  permit(v) { wood(v, HZ.A4, 0, 0.11); wood(v, HZ.A4, 0.16, 0.13); },
  done(v) { [HZ.D5, HZ.Fs5, HZ.A5, HZ.D6].forEach((f, i) => glass(v, f, i * 0.09, i < 3 ? 0.7 : 1.25, i < 3 ? 0.75 : 1)); },
  fail(v) { tone(v, { f: HZ.Fs5, len: 0.1, g: 0.9, a: 0.008 }); tone(v, { f: HZ.D5, at: 0.085, len: 0.19, g: 1, a: 0.008 }); },
  stop(v) {                                                     // 余音还在响就被掐掉：衰到一半左右，6 毫秒收住
    const t = v.t, e = gainNode(v, 0, v.out), p = e.gain, L = 0.2 / v.k;
    p.setValueAtTime(0, t); p.linearRampToValueAtTime(1, t + 0.004); p.exponentialRampToValueAtTime(0.4, t + L - 0.006); p.linearRampToValueAtTime(0, t + L);
    for (const [m, g] of [[1, 1], [2, 0.18]]) { const o = node(v, v.c.createOscillator()); o.frequency.value = HZ.B4 * m * v.k; const x = gainNode(v, g, e); o.connect(x); start(v, o, t, L); }
    v.end = Math.max(v.end, L + PAD);
  },
  pick(v) { tone(v, { f: HZ.E6, len: 0.045, g: 1, a: 0.004 }); },
  choose(v) { wood(v, HZ.A5, 0, 0.08, 0.8); glass(v, HZ.E6, 0.065, 0.28, 0.9); },
  send(v) {
    noise(v, { len: 0.16, f: 900, f2: 4200, q: 1.4, g: 0.6, shape: [[0.55, 1]] });
    tone(v, { f: HZ.D5, glide: HZ.A5, len: 0.2, g: 0.7, a: 0.02, bend: 0.1 });
  },
  drop(v) {                                                     // 罐子：闷一下，铝皮响两下
    tone(v, { f: 130, glide: 90, len: 0.09, g: 0.9 });
    noise(v, { len: 0.04, type: 'lowpass', f: 1500, g: 0.7 });
    for (const [at, g] of [[0.004, 0.8], [0.13, 0.65], [0.21, 0.38]]) {
      noise(v, { at, len: 0.045, f: 2600, q: 7, g: g * 1.6 });
      tone(v, { f: HZ.B5, at, len: 0.09, g: g * 0.35, a: 0.002 });
    }
  },
  lift(v) { glass(v, HZ.Fs5, 0, 1.3); glass(v, HZ.D5, 0.3, 1.5, 0.8); },
  whoosh(v) { noise(v, { len: 0.42, f: 500, f2: 4800, q: 1.8, shape: [[0.3, 0.35], [0.65, 1], [0.85, 0.35]] }); },
  card(v) {
    noise(v, { len: 0.05, f: 4200, q: 1, g: 0.8, a: 0.008 });
    tone(v, { f: HZ.D7, at: 0.015, len: 0.09, g: 0.3 });
    tone(v, { f: HZ.D6, at: 0.015, len: 0.07, g: 0.3 });
  },
  click(v) { wood(v, HZ.B5, 0, 0.05, 1); },
  toast(v) { glass(v, HZ.B5, 0, 0.28, 0.8); glass(v, HZ.E6, 0.1, 0.55, 1); },
};

// 持续音：返回时已经开始响，停由外面管
const L = {
  vend(v) {                                                     // 低哼 + 每 4 秒一下继电器"咔"
    const hum = gainNode(v, 1, v.out);
    for (const [f, g, type] of [[HZ.A2, 1, 'sine'], [HZ.A3, 0.35, 'triangle'], [HZ.A2 + 0.35, 0.1, 'sine']]) {
      const o = node(v, v.c.createOscillator()); o.type = type; o.frequency.value = f; const x = gainNode(v, g, hum); o.connect(x); o.start(v.t); v.src.push(o);
    }
    const c = v.c, buf = c.createBuffer(1, c.sampleRate * 4, c.sampleRate), d = buf.getChannelData(0), r = rng(31);
    const at = 1.7 * c.sampleRate | 0, n = 0.014 * c.sampleRate | 0;
    for (let i = 0; i < n; i++) d[at + i] = (r() * 2 - 1) * Math.exp(-i / (n * 0.18)) * Math.min(1, i / 40);
    const s = node(v, c.createBufferSource()); s.buffer = buf; s.loop = true;
    s.connect(filt(v, 'bandpass', 1900, 1.5, gainNode(v, 3, v.out))); s.start(v.t); v.src.push(s);
  },
  amb(v) {                                                      // 房间底噪 + 窗外车流（20 秒起伏一次）
    const src = (off) => { const s = node(v, v.c.createBufferSource()); s.buffer = noiseBuf(v.c); s.loop = true; s.start(v.t, off); v.src.push(s); return s; };
    src(0).connect(filt(v, 'lowpass', 400, 0.3, filt(v, 'highpass', 60, 0.3, gainNode(v, 0.55, v.out))));
    const car = gainNode(v, 0.8, v.out), far = gainNode(v, 0.22, v.out);
    src(1.3).connect(filt(v, 'bandpass', 260, 0.7, car));
    src(2.6).connect(filt(v, 'bandpass', 1100, 0.9, filt(v, 'lowpass', 1600, 0.3, far)));
    for (const [f, depth, p] of [[0.05, 0.62, car], [0.085, 0.14, far]]) {
      const o = node(v, v.c.createOscillator()); o.frequency.value = f; const x = gainNode(v, depth, p.gain); o.connect(x); o.start(v.t); v.src.push(o);
    }
  },
};

function noteOf(id = 0) {                                       // 编号决定固定音高；"c1""c2" 这种按尾数排开
  if (typeof id === 'number') return ((Math.round(id) % 5) + 5) % 5;
  const s = String(id), m = s.match(/(\d+)\D*$/);
  if (m) return Number(m[1]) % 5;
  let h = 0; for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 5;
}

function newVoice(c, t, rate, rand) { return { c, t, k: rate || 1, src: [], nodes: [], rand, end: 0, side: 0, out: null }; }

// 位置：等功率声像 + 距离衰减
function panner(v, pos, to, vend) {
  const p = node(v, v.c.createPanner());
  p.panningModel = 'equalpower';
  if (vend) { p.distanceModel = 'linear'; p.refDistance = 1; p.maxDistance = 3; p.rolloffFactor = 1; }   // 贩卖机 3 米外听不见
  else { p.distanceModel = 'inverse'; p.refDistance = 3; p.rolloffFactor = 0.8; }
  setPos(p, pos); p.connect(to); return p;
}
const xyz = pos => Array.isArray(pos) ? pos : [pos.x ?? 0, pos.y ?? 1, pos.z ?? 0];
function setPos(p, pos) {
  const [x, y, z] = xyz(pos);
  if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
}
const fwd = v3(), up = v3();
function setListener(c) {
  const cam = W.camera, l = c.listener, p = cam.position;
  cam.getWorldDirection(fwd); up.set(0, 1, 0).applyQuaternion(cam.quaternion);
  if (l.positionX) {
    l.positionX.value = p.x; l.positionY.value = p.y; l.positionZ.value = p.z;
    l.forwardX.value = fwd.x; l.forwardY.value = fwd.y; l.forwardZ.value = fwd.z;
    l.upX.value = up.x; l.upY.value = up.y; l.upZ.value = up.z;
  } else { l.setPosition(p.x, p.y, p.z); l.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z); }
}
// 没给位置时，这几样按布局里的设施摆
function homeOf(name) {
  const it = W.layout?.items, o = name === 'lift' ? it?.lift : (name === 'vend' || name === 'drop') ? it?.vend : null;
  return o ? [o.x, 1, o.z] : null;
}

export async function init() {
  let ctx = null, master, urgent, duck, focusG;                 // urgent 直通；其余经 duck（提问时让路）和 focus（失焦静音）
  let on = false, volume = 0.4, gestured = false, focused = true, wantAmb = true, side = 0, ambLevel = -1;
  const voices = new Set(), last = new Map(), loops = new Map(), want = new Map();
  const count = { played: 0, dropped: 0 };

  const ramp = (param, to, tc = 0.05) => { const t = ctx.currentTime; param.cancelScheduledValues(t); param.setTargetAtTime(to, t, tc); };

  function ensure() {
    if (!on || !gestured) return false;
    if (!ctx) {
      const AC = window.AudioContext ?? window.webkitAudioContext; if (!AC) return false;
      ctx = new AC({ latencyHint: 'interactive' });
      master = ctx.createGain(); master.gain.value = volume; master.connect(ctx.destination);
      urgent = ctx.createGain(); urgent.connect(master);
      duck = ctx.createGain(); duck.connect(master);
      focusG = ctx.createGain(); focusG.gain.value = focused ? 1 : 0; focusG.connect(duck);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return true;
  }

  function release(vo) { if (!voices.delete(vo)) return; vo.nodes.forEach(n => n.disconnect()); vo.nodes.length = vo.src.length = 0; }
  function kill(vo) { vo.src.forEach(s => { try { s.stop(); } catch {} }); release(vo); }

  function play(name, o = {}) {
    if (!on || !ensure()) return;
    if (name === 'ask') { play('ask1', o); play('ask2', { ...o, delay: (o.delay ?? 0) + 0.45 }); return; }
    const make = R[name]; if (!make) return;
    const hot = URGENT.has(name);
    if (!focused && !hot) return;
    const t = ctx.currentTime + (o.delay ?? 0) + 0.008;
    const prev = last.get(name); if (prev !== undefined && Math.abs(t - prev) < GAP) { count.dropped++; return; }
    if (name.startsWith('crab')) {                              // clawd 最多两只同时响（脚步和叫声分开数）
      const step = name === 'crab'; let n = 0;
      for (const x of voices) if (x.name.startsWith('crab') && (x.name === 'crab') === step) n++;
      if (n >= 2) { count.dropped++; return; }
    }
    if (voices.size >= MAX_VOICES) {
      if (!hot) { count.dropped++; return; }
      for (const x of voices) if (!URGENT.has(x.name)) { kill(x); break; }
    }
    last.set(name, t);
    const vo = newVoice(ctx, t, o.rate, Math.random); vo.name = name; vo.side = side;
    const pos = o.pos ?? homeOf(name), bus_ = hot ? urgent : focusG;
    const g = (TRIM[name] ?? 1) * (o.gain ?? 1);
    if (pos) setListener(ctx);
    // 等功率声像居中时每边少 3 分贝，这里补回来
    vo.out = gainNode(vo, pos ? g * Math.SQRT2 : g, pos ? panner(vo, pos, bus_) : bus_);
    make(vo, o);
    side = vo.side;
    voices.add(vo); count.played++;
    let left = vo.src.length;
    vo.src.forEach(s => { s.onended = () => { if (--left <= 0) release(vo); }; });
    if (name === 'ask1' || name === 'ask2') {                   // 提问音响时别的压低 6 分贝
      ramp(duck.gain, 0.5, 0.03); duck.gain.setTargetAtTime(1, t + 0.9, 0.2);
    }
  }

  // ---- 持续音 ----
  function startLoop(name) {
    if (loops.has(name) || !ensure()) return;
    const w = want.get(name) ?? {}, vo = newVoice(ctx, ctx.currentTime + 0.01, 1, Math.random);
    const pos = name === 'amb' ? null : (w.pos ?? homeOf(name));
    const fade = gainNode(vo, 0, pos ? (vo.pan = panner(vo, pos, focusG, name === 'vend')) : focusG);
    vo.level = (TRIM[name] ?? 1) * (w.gain ?? 1) * (pos ? Math.SQRT2 : 1);
    vo.fade = fade; vo.out = fade;
    if (pos) setListener(ctx);
    L[name](vo);
    loops.set(name, vo);
    if (name === 'amb') ambLevel = numByTime(1, 1, 0.5);        // 夜里减半
    fade.gain.setValueAtTime(0, vo.t); fade.gain.linearRampToValueAtTime(vo.level * (name === 'amb' ? ambLevel : 1), vo.t + 0.4);
  }
  function stopLoop(name) {
    const vo = loops.get(name); if (!vo) return;
    loops.delete(name);
    const t = ctx.currentTime, p = vo.fade.gain;
    p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(0, t + 0.25);
    let left = vo.src.length;
    vo.src.forEach(s => { s.onended = () => { if (--left <= 0) vo.nodes.forEach(n => n.disconnect()); }; s.stop(t + 0.27); });
  }
  function loop(name, flag = true, o = {}) {
    if (!L[name]) return;
    if (name === 'amb') { ambience(flag); return; }
    if (!flag) { want.delete(name); stopLoop(name); return; }
    want.set(name, o);
    const vo = loops.get(name);
    if (vo) { if (o.pos && vo.pan) setPos(vo.pan, o.pos); } else if (on) startLoop(name);
  }
  function ambience(flag = true) {
    wantAmb = !!flag;
    if (!flag) stopLoop('amb'); else if (on) startLoop('amb');
  }

  function stopAll() { for (const x of [...voices]) kill(x); for (const n of [...loops.keys()]) stopLoop(n); }

  function resumeAll() {
    if (!ensure()) return;
    ramp(master.gain, volume, 0.02);
    if (wantAmb) startLoop('amb');
    for (const n of want.keys()) startLoop(n);
  }
  function setOn(flag) {
    if (W.embed) return;
    flag = !!flag; if (flag === on) return;
    on = flag;
    if (on) resumeAll();
    else if (ctx) { ramp(master.gain, 0, 0.02); stopAll(); }
    bus.emit('sound:on', on);
  }

  // 浏览器规定：第一次点击或按键之后才准出声
  const gesture = () => { gestured = true; if (on) resumeAll(); };
  addEventListener('pointerdown', gesture, true);
  addEventListener('keydown', e => {
    gesture();
    if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target?.closest?.('input,textarea,[contenteditable]')) return;
    const before = on;
    setTimeout(() => { if (on === before) setOn(!on); }, 0);    // 别的模块这次已经切过就不重复切
  }, true);

  const setFocus = f => { focused = f; if (ctx) ramp(focusG.gain, f ? 1 : 0, 0.02); };
  addEventListener('blur', () => setFocus(false));
  addEventListener('focus', () => setFocus(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) setFocus(false); else if (document.hasFocus()) setFocus(true); });

  bus.on('sound', d => (typeof d === 'string' ? play(d) : d && play(d.name, d)));

  // ---- 离线渲染，给自测用：不需要手势，不经过总音量 ----
  async function test(name, o = {}) {
    if (name === 'ask') name = 'ask1';
    const isLoop = LOOPS.has(name);
    if (!(isLoop ? L[name] : R[name])) return null;
    const sr = 48000, len = isLoop ? (o.dur ?? (name === 'amb' ? 20 : 8)) : 4;
    const probe = new OfflineAudioContext(2, sr * len, sr);
    let c = probe, seconds = len;
    const build = ctx2 => {
      const vo = newVoice(ctx2, 0, o.rate, rng(11));
      const pos = o.pos ?? null;
      if (pos) setListener(ctx2);
      const g = (TRIM[name] ?? 1) * (o.gain ?? 1) * (pos ? Math.SQRT2 : 1);
      vo.out = gainNode(vo, g, pos ? panner(vo, pos, ctx2.destination, name === 'vend') : ctx2.destination);
      if (isLoop) {                                             // 首尾淡入淡出，和实际开关时一样
        vo.out.gain.setValueAtTime(0, 0); vo.out.gain.linearRampToValueAtTime(g, 0.3);
        vo.out.gain.setValueAtTime(g, seconds - 0.3); vo.out.gain.linearRampToValueAtTime(0, seconds);
        L[name](vo);
      } else R[name](vo, o);
      return vo;
    };
    if (!isLoop) {                                              // 先空搭一遍问总长，再按正好的长度渲染，结尾爆不爆音看得见
      seconds = build(probe).end + 0.002;
      c = new OfflineAudioContext(2, Math.ceil(sr * seconds), sr);
    }
    build(c);
    const buf = await c.startRendering();
    const l = buf.getChannelData(0), r = buf.getChannelData(1), n = l.length, win = sr * 0.05, tail = sr * 0.005 | 0;
    let peak = 0, sum = 0, loud = 0, acc = 0, bad = false, end = 0, sl = 0, sr2 = 0, dc = 0;
    const sq = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = l[i], y = r[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) bad = true;
      const a = Math.max(Math.abs(x), Math.abs(y)); if (a > peak) peak = a; if (a > 1e-4) end = i;
      sq[i] = (x * x + y * y) / 2; sum += sq[i]; sl += x * x; sr2 += y * y; dc += x;
      acc += sq[i]; if (i >= win) acc -= sq[i - win];
      if (acc / win > loud) loud = acc / win;
    }
    let tailPeak = 0; for (let i = Math.max(0, n - tail); i < n; i++) tailPeak = Math.max(tailPeak, Math.abs(l[i]), Math.abs(r[i]));
    let mid = 0; const m0 = sr * 0.4 | 0, m1 = n - m0; for (let i = m0; i < m1; i++) mid += sq[i];
    const out = {
      // rms：一次性声音取最响的那 50 毫秒；持续音取去掉淡入淡出后的平均
      peak, rms: Math.sqrt(isLoop ? mid / (m1 - m0) : loud), dur: (end + 1) / sr,
      rmsAll: Math.sqrt(sum / Math.max(1, end + 1)), nan: bad, first: Math.abs(l[0]), dc: Math.abs(dc / n), tail: tailPeak,
      last: Math.abs(l[n - 1]), l: Math.sqrt(sl / n), r: Math.sqrt(sr2 / n), target: DB[name],
    };
    if (o.buffer) out.data = l;
    return out;
  }

  return {
    play, loop, ambience, test,
    stop(name) { if (name) loop(name, false); else if (ctx) { want.clear(); stopAll(); } },
    toggle() { setOn(!on); return on; },
    get on() { return on; }, set on(v) { setOn(v); },
    get volume() { return volume; }, set volume(v) { volume = clamp(Number(v) || 0); if (ctx && on) ramp(master.gain, volume, 0.03); },
    names: [...Object.keys(R), ...Object.keys(L)],
    stats: () => ({ voices: voices.size, loops: [...loops.keys()], ...count, state: ctx?.state ?? null, focused, duck: duck?.gain.value, focusGain: focusG?.gain.value, master: master?.gain.value, amb: loops.has('amb') ? loops.get('amb').fade.gain.value / loops.get('amb').level : 0 }),
    update() {
      if (!on || !ctx) return;
      if (voices.size || loops.size) setListener(ctx);
      const amb = loops.get('amb');
      if (amb) {
        const k = numByTime(1, 1, 0.5);
        if (Math.abs(k - ambLevel) > 0.02 && ctx.currentTime > amb.t + 0.45) { ambLevel = k; ramp(amb.fade.gain, amb.level * k, 0.3); }
      }
    },
  };
}
