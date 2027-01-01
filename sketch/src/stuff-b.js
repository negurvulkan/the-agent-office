// CREW 后 7 个人的桌面杂物：tea paper phones gym nap newbie plain。写法和能放哪里见 stuff.js 顶上。
// 自己画的封面、包装、手机画面单独装一张贴图（不跟零件库抢地方），一共只多一次绘制；手机屏那几块带自发光，夜里会亮。
import { THREE, W, FONT, canvasTex, rng } from 'cw/core.js';
import { zh, EN } from 'cw/lang.js';
import { S, art, ink, sheet, puff, bar, pick, glassy, rim, lean } from 'cw/stuff.js';

const PI = Math.PI, TAU = PI * 2, ME = PI, DARK = '#3A4152', ALU = '#C9CED6', KRAFT = '#D2B287', CREAM = '#FBF6EA';

// ==== 贴图 ====
const AW = 2048, AH = 1344, pics = new Map(); let sheetMat = null;
const draw = (n, w, h, paint, lit = false) => pics.set(n, { w, h, paint, lit });
function paper() {
  if (sheetMat) return sheetMat;
  let x = 0, y = 0, row = 0; for (const a of [...pics.values()].sort((p, q) => q.h - p.h)) { if (x + a.w + 8 > AW) { x = 0; y += row; row = 0; } a.x = x + 4; a.y = y + 4; x += a.w + 8; row = Math.max(row, a.h + 8); } if (y + row > AH) throw new Error('stuff-b 的贴图装不下了');
  const one = (g, a) => { g.save(); g.beginPath(); g.rect(a.x, a.y, a.w, a.h); g.clip(); g.translate(a.x, a.y); a.paint(g, a.w, a.h); g.restore(); };
  const map = canvasTex(AW, AH, g => {
    g.clearRect(0, 0, AW, AH); for (const a of pics.values()) { one(g, a); if (a.lit) fill(g, 'rgba(24,30,50,.62)', a.x, a.y, a.w, a.h); }         // 屏幕本身是暗的，亮靠自发光那张
    g.globalCompositeOperation = 'destination-over'; for (const a of pics.values()) g.drawImage(g.canvas, a.x, a.y, a.w, a.h, a.x - 4, a.y - 4, a.w + 8, a.h + 8); g.globalCompositeOperation = 'source-over';
  });
  const glow = canvasTex(AW / 2, AH / 2, (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.save(); g.scale(0.5, 0.5); for (const a of pics.values()) if (a.lit) one(g, a); g.restore(); });
  sheetMat = W.airy(new THREE.MeshStandardMaterial({ map: map.tex, emissive: '#ffffff', emissiveMap: glow.tex, emissiveIntensity: 0.62, vertexColors: true, roughness: 0.72 })); sheetMat.name = 'stuff-b'; return sheetMat;
}
// part [第几块, 共几块]：一张画横着切成几格，只取一格
const rectOf = (n, part) => { paper(); const a = pics.get(n); if (!a) throw new Error(`没有这张画：${n}`); const [i, m] = part ?? [0, 1], w = a.w / m; return [(a.x + w * i) / AW, 1 - (a.y + a.h) / AH, (a.x + w * (i + 1)) / AW, 1 - a.y / AH]; };
const remap = (g, [u0, v0, u1, v1]) => { g = g.index ? g.toNonIndexed() : g; const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i)); return g; };
const skin = (k, n, g, x = 0, y = 0, z = 0, o = {}) => k.put(remap(g, rectOf(n, o.part)), o.tint ?? '#fff', x, y, z, { cast: false, rx: o.rx, ry: o.ry, rz: o.rz, m: paper() });
const tile = (k, n, w, h, x, y, z, o = {}) => skin(k, n, new THREE.PlaneGeometry(w, h), x, y, z, o);                       // 立着，朝 +z
const flat = (k, n, w, d, x, y, z, ry = 0, o = {}) => tile(k, n, w, d, x, y, z, { ...o, rx: -PI / 2, ry });                 // 平放，字朝 +z 那边的人
const wrap = (k, n, r, h, y, o = {}) => skin(k, n, new THREE.CylinderGeometry(o.r2 ?? r, r, h, o.n ?? 20, 1, true), 0, y, 0, o);

const fill = (g, c, x, y, w, h, r = 0) => { g.fillStyle = c; g.beginPath(); r ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); g.fill(); };
const dot = (g, c, x, y, r) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
const path = (g, c, lw, pts, close) => { g.strokeStyle = c; g.lineWidth = lw; g.lineCap = g.lineJoin = 'round'; g.beginPath(); pts.forEach(p => g.lineTo(p[0], p[1])); close && g.closePath(); g.stroke(); };
const bars = (g, c, x, y, w, n, gap, th, seed = 1) => { const r = rng(seed); for (let i = 0; i < n; i++) fill(g, c, x, y + i * gap, w * (i === n - 1 ? 0.5 : 0.8 + r() * 0.2), th, th / 2); };
const scrib = (g, c, x, y, w, n, gap, seed = 1, lw = 2.2) => { const r = rng(seed); for (let i = 0; i < n; i++) { let q = x; const end = x + w * (i === n - 1 ? 0.4 : 0.78 + r() * 0.2); while (q < end) { const l = 10 + r() * 22, p = []; for (let t = 0; t <= l; t += 3) p.push([q + t, y + i * gap + (r() - 0.5) * 6]); path(g, c, lw, p); q += l + 6; } } };       // 看不清内容的手写字
const petal = (g, c, x, y, r, n = 5, mid = '#F6CF63') => { for (let i = 0; i < n; i++) dot(g, c, x + Math.cos(i / n * TAU) * r * 0.62, y + Math.sin(i / n * TAU) * r * 0.62, r * 0.46); dot(g, mid, x, y, r * 0.32); };
const tilted = (g, x, y, a, fn) => { g.save(); g.translate(x, y); g.rotate(a); fn(); g.restore(); };
const dots = (g, w, h) => { g.fillStyle = '#D8CFBF'; for (let x = 14; x < w; x += 14) for (let y = 14; y < h; y += 14) g.fillRect(x, y, 1.6, 1.6); };
const land = (g, x, y, w, h, sky, cs) => { fill(g, sky, x, y, w, h); g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); cs.forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.ellipse(x + w * (0.25 + i * 0.4), y + h * (1.05 + i * 0.05), w * 0.5, h * (0.55 - i * 0.12), 0, 0, TAU); g.fill(); }); g.restore(); };

// 手帐：左页贴得满满，右页写到一半
draw('hoboL', 300, 420, (g, w, h) => {
  fill(g, CREAM, 0, 0, w, h); dots(g, w, h); fill(g, '#F7B7C8', 0, 26, w, 26); for (let x = 8; x < w; x += 18) dot(g, '#FFF3F6', x, 39, 4);
  tilted(g, 98, 146, -0.07, () => { fill(g, '#fff', -78, -66, 156, 138, 2); land(g, -70, -58, 140, 98, '#CFE6F5', ['#9CC9A9', '#7FB08E']); dot(g, '#FBE3A0', 34, -30, 12); fill(g, 'rgba(251,217,138,.85)', -30, -78, 60, 20); });
  petal(g, '#F29BB0', 238, 96, 26); petal(g, '#B9A7E8', 262, 146, 17); petal(g, '#F6C667', 214, 144, 14, 5, '#C98A4E'); path(g, '#8FB57E', 3, [[240, 122], [236, 170], [246, 214]]);
  scrib(g, '#5B5470', 26, 246, 240, 4, 22, 3); fill(g, '#BFE3D2', 24, 340, 118, 58, 8); bars(g, '#6FA58C', 34, 352, 92, 3, 14, 6, 4); ['#F7B7C8', '#FBD98A', '#A9B9E8', '#BFE3D2', '#F0A68A'].forEach((c, i) => dot(g, c, 176 + i * 24, 368, 9));
});
draw('hoboR', 300, 420, (g, w, h) => {
  fill(g, CREAM, 0, 0, w, h); dots(g, w, h); fill(g, '#A9B9E8', 24, 24, 54, 54, 10); g.fillStyle = '#fff'; g.font = `700 34px ${FONT.body}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('18', 51, 53); scrib(g, '#5B5470', 92, 38, 170, 2, 24, 5);
  tilted(g, 222, 150, 0.09, () => { fill(g, '#FFE9B8', -52, -46, 104, 92, 3); fill(g, '#fff', -20, -18, 34, 34, 6); path(g, '#C98A5E', 5, [[14, -8], [26, -6], [26, 8], [14, 10]]); path(g, '#C98A5E', 2.5, [[-10, -26], [-6, -34]]); path(g, '#C98A5E', 2.5, [[4, -26], [8, -34]]); });         // 画了个冒热气的杯子
  scrib(g, '#5B5470', 26, 106, 124, 5, 22, 7); scrib(g, '#5B5470', 26, 224, 244, 2, 22, 9);
});
const kiss = (n, bg, fn) => draw(n, 180, 250, (g, w, h) => { fill(g, bg, 0, 0, w, h); fill(g, '#fff', 8, 8, w - 16, h - 16, 6); fn(g, w, h); });
kiss('stickA', '#F9D3DC', g => { const c = ['#F29BB0', '#F6C667', '#9CC9A9', '#A9B9E8', '#F0A68A']; for (let i = 0; i < 12; i++) petal(g, c[i % 5], 38 + (i % 3) * 52, 40 + Math.floor(i / 3) * 56, 21, 5 + i % 2, i % 2 ? '#fff' : '#F6CF63'); });
kiss('stickB', '#CDE6DA', g => { for (let i = 0; i < 10; i++) { const x = 20 + (i % 2) * 74, y = 22 + Math.floor(i / 2) * 43; fill(g, ['#FBD98A', '#F7B7C8', '#BFE3D2', '#C9D9F5', '#E3D5F6'][i % 5], x, y, 66, 32, 8); bars(g, 'rgba(90,84,112,.55)', x + 9, y + 9, 46, 2, 10, 4, i); } });
kiss('stickC', '#D9DCF3', g => { const c = ['#A78BFA', '#F6C667', '#F29BB0', '#7FC7E8']; for (let i = 0; i < 20; i++) { const x = 30 + (i % 4) * 40, y = 32 + Math.floor(i / 4) * 46; if (i % 3 === 0) { g.fillStyle = c[i % 4]; g.beginPath(); for (let j = 0; j < 10; j++) { const a = j * PI / 5 - PI / 2, r = j % 2 ? 7 : 16; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.fill(); } else if (i % 3 === 1) { dot(g, c[i % 4], x, y, 14); dot(g, '#fff', x + 6, y - 5, 11); } else { dot(g, c[i % 4], x - 6, y - 3, 8); dot(g, c[i % 4], x + 6, y - 3, 8); g.beginPath(); g.moveTo(x - 13, y); g.lineTo(x + 13, y); g.lineTo(x, y + 15); g.fill(); } } });
draw('envelope', 240, 160, (g, w, h) => { fill(g, '#FBF4EC', 0, 0, w, h); path(g, '#BFAE9E', 2.5, [[2, 2], [w / 2, h * 0.56], [w - 2, 2]]); path(g, '#D6C8BA', 2, [[2, h - 2], [w * 0.4, h * 0.46]]); path(g, '#D6C8BA', 2, [[w - 2, h - 2], [w * 0.6, h * 0.46]]); });
draw('washi', 1920, 40, (g, w, h) => { const c = [['#F7B7C8', '#fff'], ['#FBE1A2', '#E8A05A'], ['#BFE3D2', '#5E9A7E'], ['#C9D9F5', '#fff'], ['#F4EEDF', '#D98B9B'], ['#D9CFF0', '#8F7BD8']]; c.forEach(([a, b], i) => { fill(g, a, i * 320, 0, 320, h); for (let j = 0; j < 16; j++) i % 3 === 1 ? fill(g, b, i * 320 + j * 20 + 4, 0, 6, h) : [0, 1].forEach(q => { const x = i * 320 + 10 + j * 20 + (q ? 0 : 5), y = 11 + q * 19; i % 3 ? petal(g, b, x, y, 8, 5, '#fff') : dot(g, b, x, y, 4); }); }); });

// 测试机的画面：底下带一条状态栏
const app = (n, w, h, bg, fn) => draw(n, w, h, (g) => { fill(g, bg, 0, 0, w, h); fn(g, w, h); fill(g, 'rgba(120,130,150,.75)', w * 0.35, h - 7, w * 0.3, 3, 1.5); }, true);
app('ph0', 100, 206, '#F4F7FB', (g, w) => { fill(g, '#5B86C8', 0, 0, w, 40); bars(g, '#fff', 12, 20, 50, 1, 9, 7); for (let i = 0; i < 4; i++) { fill(g, '#fff', 8, 50 + i * 36, 84, 30, 6); dot(g, ['#F0A68A', '#8FCFC9', '#F2C76B', '#B9A7E8'][i], 23, 65 + i * 36, 9); bars(g, '#B4BAC8', 38, 58 + i * 36, 46, 2, 9, 4, i); } });
app('ph1', 100, 206, '#20283F', (g, w) => { for (let i = 0; i < 9; i++) bars(g, ['#8FC3E8', '#C9B6E8', '#F2C76B', '#9CC9A9'][i % 4], 10 + (i % 3) * 8, 22 + i * 18, 60 - (i % 3) * 8, 1, 9, 6, i); });
app('ph2', 100, 206, '#fff', (g, w, h) => { land(g, 0, 0, w, 96, '#F9D3B8', ['#D98B7E', '#9A6A8E']); bars(g, '#59657C', 10, 108, 66, 1, 9, 8); bars(g, '#B4BAC8', 10, 126, 80, 3, 11, 5, 3); fill(g, '#F0A24A', 10, 164, 80, 24, 12); });
app('ph3', 100, 206, '#ECF5F0', (g) => { for (let i = 0; i < 6; i++) fill(g, ['#8FCFC9', '#F7B7C8', '#FBD98A', '#A9B9E8', '#BFE3B0', '#F0A68A'][i], 9 + (i % 2) * 43, 24 + Math.floor(i / 2) * 54, 39, 48, 7); });
app('ph4', 100, 206, '#F7F4FC', (g, w) => { path(g, '#8F7BD8', 4, [[10, 92], [26, 70], [42, 80], [58, 44], [74, 58], [90, 30]]); for (let i = 0; i < 6; i++) fill(g, i % 2 ? '#C9B6E8' : '#8FB7F2', 12 + i * 13, 176 - (18 + (i * 23) % 44), 9, 18 + (i * 23) % 44, 2); });
app('ph5', 100, 206, '#DDE9F6', (g, w) => { for (let i = 0; i < 5; i++) { const me = i % 2; fill(g, me ? '#8FD0B4' : '#fff', me ? 30 : 8, 22 + i * 33, 62, 25, 9); bars(g, me ? '#fff' : '#A9B0C0', me ? 38 : 16, 30 + i * 33, 42, 2, 8, 4, i); } });
app('crash', 100, 206, '#4A5A86', (g, w) => { for (const s of [-1, 1]) dot(g, '#fff', 50 + s * 13, 62, 4.5); g.strokeStyle = '#fff'; g.lineWidth = 4; g.lineCap = 'round'; g.beginPath(); g.arc(50, 92, 13, PI * 1.15, PI * 1.85); g.stroke(); bars(g, 'rgba(255,255,255,.8)', 20, 112, 60, 4, 11, 5, 4); g.globalAlpha = 0.9; const o = [78, 160]; for (const p of [[100, 128], [96, 206], [60, 206], [40, 172], [58, 138], [84, 126]]) path(g, '#E9EEF8', 1.3, [o, [(o[0] + p[0]) / 2 + 3, (o[1] + p[1]) / 2 - 4], p]); path(g, '#E9EEF8', 1, [[90, 146], [70, 146], [62, 164], [72, 180], [90, 178]]); g.globalAlpha = 1; });         // 崩了，屏还裂着一角
app('tab', 210, 300, '#F6F8FB', (g, w) => { fill(g, '#38445F', 0, 0, 52, 300); for (let i = 0; i < 5; i++) fill(g, i === 1 ? '#7FB6E8' : '#5A6888', 14, 26 + i * 36, 24, 24, 6); bars(g, '#59657C', 66, 24, 90, 1, 9, 9); for (let i = 0; i < 6; i++) { fill(g, '#fff', 66, 48 + i * 40, 132, 32, 6); dot(g, i < 4 ? '#8FCFAE' : '#D3D8E2', 82, 64 + i * 40, 7); bars(g, '#B4BAC8', 98, 57 + i * 40, 86, 2, 10, 4, i); } });
draw('nums', 384, 40, (g, w, h) => { ['#5E9FD8', '#E8A05A', '#6FB58E', '#D98BA5', '#8F7BC8', '#59657C'].forEach((c, i) => { fill(g, c, i * 64, 0, 64, h); g.fillStyle = '#fff'; g.font = `700 30px ${FONT.body}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(`${i + 1}`, i * 64 + 32, h / 2 + 2); }); });
draw('matrix', 240, 340, (g, w, h) => {                                        // 机型对功能的测试表，勾到一半
  fill(g, '#fff', 0, 0, w, h); fill(g, '#59657C', 18, 18, 110, 11, 4); ['#5E9FD8', '#E8A05A', '#6FB58E', '#D98BA5', '#8F7BC8', '#59657C'].forEach((c, i) => fill(g, c, 92 + i * 22, 44, 16, 14, 4)); const r = rng(6);
  for (let j = 0; j < 12; j++) { const y = 68 + j * 21; fill(g, '#E4E8EF', 18, y + 17, 206, 1.4); fill(g, '#A9B0C0', 18, y + 5, 40 + r() * 24, 5, 2); for (let i = 0; i < 6; i++) { const x = 93 + i * 22; g.strokeStyle = '#C3CAD6'; g.lineWidth = 1.4; g.strokeRect(x, y, 13, 13); if (j < 7 || (j === 7 && i < 3)) r() < 0.12 ? (path(g, '#D9574F', 2.6, [[x + 2, y + 2], [x + 11, y + 11]]), path(g, '#D9574F', 2.6, [[x + 11, y + 2], [x + 2, y + 11]])) : path(g, '#4E8FC8', 2.6, [[x + 1, y + 6], [x + 5, y + 11], [x + 15, y - 2]]); } }
});
draw('phbox', 110, 206, (g, w, h) => { const q = g.createLinearGradient(0, 0, w, h); q.addColorStop(0, '#FDFDFC'); q.addColorStop(1, '#EDF0F3'); g.fillStyle = q; g.fillRect(0, 0, w, h); fill(g, '#DDE6F0', 28, 34, 54, 112, 9); fill(g, '#A9C6E3', 32, 40, 46, 100, 6); bars(g, '#A9B0C0', 34, 166, 42, 2, 11, 5); });

// 健身：桶标、周计划、号码布
draw('tub', 512, 150, (g, w, h) => { fill(g, '#2F3A4E', 0, 0, w, h); for (let i = 0; i < 2; i++) { const x = i * 256; g.fillStyle = '#3FBF95'; g.beginPath(); g.moveTo(x + 30, 150); g.lineTo(x + 96, 0); g.lineTo(x + 124, 0); g.lineTo(x + 58, 150); g.fill(); fill(g, '#F4F6F8', x + 112, 30, 118, 22, 4); fill(g, '#A9E0CC', x + 112, 62, 84, 12, 3); bars(g, '#8E9AB0', x + 112, 92, 110, 3, 13, 5, i + 2); } });
draw('plan', 240, 340, (g, w, h) => {
  fill(g, '#fff', 0, 0, w, h); fill(g, '#3FBF95', 0, 0, w, 46); bars(g, '#fff', 20, 18, 120, 1, 9, 10); const c = ['#F0A68A', '#8FB7F2', '#A9E0CC', '#F2C76B', '#C9B6E8', '#F7B7C8', '#D9DEE6'];
  for (let i = 0; i < 7; i++) { const y = 62 + i * 38; fill(g, '#F3F6F8', 14, y, 212, 31, 6); fill(g, c[i], 14, y, 34, 31, 6); if (i !== 6) { fill(g, '#59657C', 60, y + 13, 34, 5, 2); fill(g, '#59657C', 60, y + 7, 6, 17, 2); fill(g, '#59657C', 88, y + 7, 6, 17, 2); } bars(g, '#A9B0C0', 106, y + 9, 70, 2, 10, 5, i); if (i < 4) path(g, '#E0554E', 3.4, [[188, y + 14], [197, y + 24], [216, y + 3]]); }
});
draw('bib', 300, 210, (g, w, h) => { fill(g, '#FDFDFC', 0, 0, w, h, 10); fill(g, '#3FBF95', 0, 0, w, 40); bars(g, '#fff', 70, 15, 160, 1, 9, 11); g.fillStyle = '#2F3A4E'; g.font = `700 96px ${FONT.body}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('0427', w / 2, 112); fill(g, '#F2C76B', 0, h - 28, w, 28); for (const x of [14, w - 14]) for (const y of [14, h - 14]) dot(g, '#AEB5C0', x, y, 5); });

// 养生：两只牛皮袋、喝水打卡、热敷贴
const pouchArt = (n, c, a, fn) => draw(n, 160, 220, (g, w, h) => { fill(g, a, 0, 0, w, h); fill(g, 'rgba(0,0,0,.07)', 0, 20, w, 5); fill(g, CREAM, 22, 118, w - 44, 72, 6); fn(g, w, h); bars(g, c, 40, 166, 80, 1, 9, 6); });
pouchArt('dates', '#9A3630', '#CFA877', g => { g.fillStyle = '#F4E6CE'; g.beginPath(); g.ellipse(80, 72, 46, 34, 0, 0, TAU); g.fill(); const r = rng(5); for (let i = 0; i < 13; i++) { g.save(); g.translate(48 + r() * 64, 54 + r() * 36); g.rotate(r() * 7); g.fillStyle = pick(r, ['#A83A34', '#8E302C', '#BE4A40']); g.beginPath(); g.ellipse(0, 0, 12, 8.5, 0, 0, TAU); g.fill(); fill(g, 'rgba(255,220,200,.4)', -5, -4, 8, 2, 1); g.restore(); } dot(g, '#A83A34', 80, 142, 12); });
draw('water', 200, 260, (g, w, h) => { fill(g, '#F3FAF6', 0, 0, w, h); fill(g, '#8FB7A0', 0, 0, w, 40); bars(g, '#fff', 40, 16, 120, 1, 9, 9); for (let i = 0; i < 8; i++) { const x = 34 + (i % 2) * 78, y = 56 + Math.floor(i / 2) * 50, full = i < 5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 34, y); g.lineTo(x + 29, y + 36); g.lineTo(x + 5, y + 36); g.closePath(); g.fillStyle = full ? '#8FC3E8' : '#fff'; g.fill(); g.strokeStyle = '#5E8FAE'; g.lineWidth = 3; g.stroke(); if (full) path(g, '#E0554E', 4, [[x + 24, y + 16], [x + 33, y + 27], [x + 52, y - 2]]); } });
draw('eyebox', 200, 116, (g, w, h) => { fill(g, '#E9E3F6', 0, 0, w, h); fill(g, '#B9A7E8', 0, h - 26, w, 26); g.fillStyle = '#8F7BC8'; g.beginPath(); g.ellipse(74, 46, 42, 20, 0, 0, TAU); g.fill(); fill(g, '#E9E3F6', 68, 56, 12, 14, 6); for (const s of [-1, 1]) path(g, '#fff', 3, [[74 + s * 22 - 9, 44], [74 + s * 22, 50], [74 + s * 22 + 9, 44]]); for (let i = 0; i < 3; i++) path(g, '#C9B6E8', 3, [[56 + i * 18, 22], [60 + i * 18, 15], [56 + i * 18, 8]]); bars(g, '#8078A0', 130, 26, 54, 3, 14, 6, 2); });
draw('snooze', 240, 140, (g, w, h) => { fill(g, '#5B5698', 0, 0, w, h, 0); dot(g, '#FBE3A0', 58, 66, 34); dot(g, '#5B5698', 74, 54, 30); g.fillStyle = '#F3EEFF'; g.textBaseline = 'alphabetic'; for (const [x, y, s] of [[104, 98, 56], [148, 78, 42], [184, 56, 30]]) { g.font = `700 ${s}px ${FONT.head}`; g.fillText('Z', x, y); } for (const [x, y] of [[30, 24], [120, 26], [212, 104], [26, 116]]) dot(g, '#C9B6E8', x, y, 3); });

// 新人：手册、欢迎卡、入职清单、鼠标盒
draw('handbook', 240, 340, (g, w, h) => { fill(g, '#2F4478', 0, 0, w, h); g.fillStyle = '#E8A05A'; g.beginPath(); g.moveTo(0, h); g.lineTo(0, 236); g.lineTo(w, 150); g.lineTo(w, h); g.fill(); g.fillStyle = '#F6D9A8'; g.beginPath(); g.moveTo(0, h); g.lineTo(0, 286); g.lineTo(w, 226); g.lineTo(w, h); g.fill(); bars(g, '#fff', 26, 40, 130, 2, 24, 13, 3); bars(g, '#9FB2D8', 26, 96, 90, 1, 9, 7); fill(g, 'rgba(0,0,0,.14)', 0, 0, 10, h); });
draw('welcome', 260, 176, (g, w, h) => { fill(g, '#FFF6E4', 0, 0, w, h); const r = rng(14); for (let i = 0; i < 34; i++) tilted(g, r() * w, r() < 0.5 ? r() * 40 : h - r() * 40, r() * 7, () => fill(g, pick(r, ['#F0A24A', '#F29BB0', '#8FC3E8', '#8FD0B4', '#F2C76B']), -6, -2.5, 12, 5, 2)); g.fillStyle = '#34436B'; g.font = `400 ${EN ? 62 : 72}px ${FONT.head}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(zh`欢迎`, w / 2 - 6, h / 2 + 2); path(g, '#F0A24A', 6, [[72, 134], [110, 140], [150, 133], [186, 138]]); });
draw('onboard', 240, 340, (g, w, h) => { fill(g, '#fff', 0, 0, w, h); fill(g, '#34436B', 20, 20, 130, 14, 5); for (let i = 0; i < 8; i++) { const y = 58 + i * 33; g.strokeStyle = '#8A93A8'; g.lineWidth = 2; g.strokeRect(20, y, 15, 15); if (i < 2) path(g, '#3F78C8', 4, [[20, y + 6], [27, y + 15], [42, y - 5]]); bars(g, i < 2 ? '#C3CAD6' : '#8A93A8', 50, y + 1, 160, 2, 11, 5, i + 3); } });
draw('mousebox', 150, 150, (g, w, h) => { fill(g, '#F7F8FA', 0, 0, w, h); g.fillStyle = '#C3CAD6'; g.beginPath(); g.ellipse(75, 66, 24, 38, 0, 0, TAU); g.fill(); fill(g, '#F7F8FA', 73.5, 28, 3, 34); bars(g, '#A9B0C0', 40, 122, 70, 1, 9, 7); fill(g, '#5E88C2', 0, 0, w, 10); });
draw('digits', 640, 60, (g, w, h) => { fill(g, '#EBD6B4', 0, 0, w, h); g.fillStyle = '#4B5568'; g.font = `700 48px ${FONT.body}`; g.textAlign = 'center'; g.textBaseline = 'middle'; for (let i = 0; i < 10; i++) g.fillText(`${i}`, i * 64 + 32, h / 2 + 3); });

// ==== 自己做的零件（正面都朝 +z）====
const sp = (a, e) => Math.sign(a) * Math.abs(a) ** e;
const at = (k, x, z, ry, o, fn) => k.at(x, o.y ?? 0, z, ry ?? 0, fn, { s: o.s });
const thin = (w, d, lift = 0.006) => sheet((u, v) => [(u - 0.5) * w, 0.0011 + lift * (Math.abs(u - 0.5) * 2) ** 4 * v * v, (0.5 - v) * d], 4, 3);       // 一张纸，远处两个角微微翘
const lay = (k, n, w, d, x, z, ry, o = {}) => at(k, x, z, ry, o, () => { if (o.h) k.box(w, o.h, d, o.c ?? '#FBFAF6', 0, o.h / 2, 0, { m: 'paper', r: 0 }); skin(k, n, thin(w, d, o.h ? 0 : o.lift), 0, (o.h ?? 0) - (o.h ? 0.0006 : 0), 0, o.tint ? { tint: o.tint } : {}); });
const pack = (k, n, w, h, d, c, x, z, ry, o = {}) => at(k, x, z, ry, o, () => { k.box(w, h, d, c, 0, h / 2, 0, { m: 'satin', r: 0.002 }); if (o.top) flat(k, n, w - 0.003, d - 0.003, 0, h + 0.0004, 0); else for (const a of [0, PI]) k.at(0, h / 2, 0, a, () => tile(k, n, w - 0.003, h - 0.003, 0, 0, d / 2 + 0.0004)); });
const hook = (k, x, z, dir) => { k.box(0.03, 0.004, 0.03, ALU, x, 0.002, z - dir * 0.014, { m: 'steel', r: 0.0012 }); k.box(0.03, 0.036, 0.003, ALU, x, -0.014, z + dir * 0.0025, { m: 'steel', r: 0 }); k.tube([[x, -0.028, z + dir * 0.004], [x, -0.036, z + dir * 0.012], [x, -0.03, z + dir * 0.022], [x, -0.022, z + dir * 0.024]], 0.0024, ALU, { m: 'steel', n: 6, len: 8 }); };        // 夹在桌沿上的小挂钩
const P = {
  // 茶
  pouch(k, n, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const { w = 0.105, h = 0.15, t = 0.05, c = '#CFA877' } = o; for (const s of [1, -1]) skin(k, n, sheet((u, v) => { const e = (1 - v) ** 0.7 * (0.55 + 0.45 * Math.sin(u * PI)) + 0.02; return [s * (u - 0.5) * w * (1 - 0.05 * Math.sin(v * PI)), v * h, s * (t / 2 * e + Math.sin(v * 9 + u * 4) * 0.0012)]; }, 7, 8)); k.box(w * 0.9, 0.003, t * 0.8, c, 0, 0.0015, 0, { r: 0 }); k.box(w * 1.0, 0.008, 0.005, '#F4F1EA', 0, h * 0.9, 0, { m: 'satin', r: 0.001 }); }); },
  pet(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const c = o.c ?? '#A8674A', b = (r, X, Y, Z, s) => k.ball(r, c, X, Y, Z, { m: 'gloss', n: 10, s }); b(0.019, 0, 0.018, -0.004, [1, 0.88, 1.2]); b(0.014, 0, 0.026, 0.019); k.cyl(0.0052, 0.006, 0.006, '#BC7A5C', 0, 0.025, 0.033, { m: 'gloss', n: 8, rx: PI / 2 }); for (const s of [-1, 1]) { k.cyl(0, 0.0055, 0.01, c, s * 0.0085, 0.04, 0.016, { m: 'gloss', n: 6, rz: -s * 0.5 }); b(0.0058, s * 0.011, 0.005, 0.01); b(0.0058, s * 0.011, 0.005, -0.016); k.ball(0.0014, '#2F2622', s * 0.006, 0.031, 0.0315, { n: 5 }); } }); },          // 茶宠小猪
  towel(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const c = o.c ?? '#D8D2C2'; k.box(0.1, 0.005, 0.075, c, 0, 0.0025, 0, { m: 'cloth', r: 0.002 }); k.box(0.097, 0.005, 0.071, c, 0.003, 0.0074, -0.002, { m: 'cloth', r: 0.002, ry: 0.05 }); for (const q of [-0.026, 0.022]) k.box(0.0965, 0.0006, 0.005, o.c2 ?? '#7C9A88', 0.003, 0.0101, q, { m: 'cloth', r: 0, ry: 0.05, cast: false }); }); },
  mumJar(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const r = 0.036, h = 0.1, q = rng(12); k.lathe([[r * 0.9, 0], [r, 0.005], [r, h * 0.84], [r * 0.86, h * 0.9]], '#D2E8EF', 0, 0, 0, glassy({ n: 24 })); rim(k, r * 0.95, 0.0025, 0.002); rim(k, r, h * 0.84); k.cyl(r * 0.8, r * 0.8, h * 0.56, '#E3C877', 0, h * 0.29, 0, { n: 12 }); for (let i = 0; i < 26; i++) { const top = i < 9, a = q() * TAU, e = top ? q() * 0.7 : 0.8; k.ball(0.0092, pick(q, ['#F6E7B4', '#F1D98E', '#FBF1D3']), Math.cos(a) * r * e, top ? h * 0.6 : 0.01 + q() * h * 0.52, Math.sin(a) * r * e, { n: 6, cast: false, s: [1, 0.7, 1] }); } k.cyl(r * 0.93, r * 0.93, 0.016, '#B98A5C', 0, h * 0.95, 0, { m: 'oak', n: 18 }); }); },
  neckRub(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const A = 2.2, c = o.c ?? '#FBFAF6'; k.put(sheet((u, v) => { const t = (u - 0.5) * 2 * A, b = v * TAU, f = 1 - 0.5 * Math.abs(u - 0.5) * 2, R = 0.068 + Math.cos(b) * 0.0085; return [Math.sin(t) * R, 0.021 + Math.sin(b) * 0.02 * f, -Math.cos(t) * R]; }, 24, 8), c, 0, 0, 0, { m: 'satin' }); for (const s of [-1, 1]) { k.ball(0.0125, ALU, s * 0.024, 0.022, -0.052, { m: 'metal', n: 10, s: [1, 1.15, 0.55] }); k.ball(0.0095, c, Math.sin(s * A) * 0.068, 0.021, -Math.cos(A) * 0.068, { m: 'satin', n: 8 }); } k.box(0.012, 0.004, 0.003, '#8FD0B4', 0, 0.03, -0.0768, { m: 'satin', r: 0 }); }); },         // 颈椎按摩仪，C 形
  // 手帐
  spread(k, l, r, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const { w = 0.148, d = 0.21, c = '#C98A8E' } = o; k.box(w * 2 + 0.012, 0.003, d + 0.009, c, 0, 0.0015, 0, { m: 'leather', r: 0.001 }); for (const s of [-1, 1]) { const f = u => 0.005 + 0.009 * Math.sin(Math.min(1, u * 1.3) * PI * 0.62 + 0.3); k.box(w * 0.985, 0.005, d * 0.985, '#EFE8DA', s * w * 0.5, 0.0052, 0, { r: 0 }); skin(k, s < 0 ? l : r, sheet((u, v) => { const q = s < 0 ? 1 - u : u; return [s < 0 ? -w * (1 - u) : w * u, f(q), (0.5 - v) * d]; }, 7, 1)); } k.put(sheet((u, v) => { const z = -d / 2 + v * (d + 0.045), e = Math.max(0, z - d / 2); return [0.004 + (u - 0.5) * 0.0036 + Math.sin(v * 5) * 0.003 + e * e * 9, e > 0 ? Math.max(0.001, 0.0128 - e * 0.5) : 0.0128, z]; }, 1, 16), '#D98B9B', 0, 0, 0, { m: 'leaf', cast: false }); }); },          // 摊开的手帐，中间夹一根书签带
  washiBar(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const n = o.n ?? 9, w = n * 0.0185 + 0.026; k.box(w, 0.008, 0.056, '#D9B98A', 0, 0.004, 0, { m: 'oak', r: 0.002 }); for (const s of [-1, 1]) k.plate(0.05, 0.05, 0.007, 0.014, '#D9B98A', s * (w / 2 - 0.0035), 0.032, 0, { m: 'oak', ry: PI / 2, curve: 3, bev: 0.001 }); k.cyl(0.005, 0.005, w - 0.004, '#C9A06C', 0, 0.036, 0, { m: 'oak', n: 8, rz: PI / 2 }); const q = rng(o.seed ?? 4); for (let i = 0; i < n; i++) { const R = 0.0185 + q() * 0.0075, X = (i - (n - 1) / 2) * 0.0185; k.at(X, 0.036 - 0.0125 + 0.0045, 0, 0, () => { k.lathe([[0.0125, -0.0074], [R, -0.0074], [R, 0.0074], [0.0125, 0.0074], [0.0125, -0.0074]], '#F1E6D0', 0, 0, 0, { m: 'satin', n: 14 }); wrap(k, 'washi', R + 0.0003, 0.0146, 0, { part: [Math.floor(q() * 6), 6], n: 14 }); }, { rz: PI / 2, rx: q() * 6 }); } }); },
  strips(k, x, z, ry, n = 4, o = {}) { at(k, x, z, ry, o, () => { const q = rng(o.seed ?? 3); for (let i = 0; i < n; i++) flat(k, 'washi', 0.045 + q() * 0.02, 0.0125, (i - (n - 1) / 2) * 0.017, 0.0016 + i * 0.0002, (q() - 0.5) * 0.012, PI / 2 + (q() - 0.5) * 0.24, { part: [(i * 4) % 12, 12] }); }); },       // 撕下来备用的胶带条
  clipDish(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.lathe([[0.024, 0], [0.036, 0.008], [0.039, 0.02], [0.037, 0.02], [0.033, 0.009], [0, 0.005]], o.c ?? '#F4F1EA', 0, 0, 0, { m: 'gloss', n: 20 }); const q = rng(6); for (let i = 0; i < 12; i++) k.ring(0.0046, 0.0008, pick(q, ['#F0A68A', '#8FB7F2', '#9CC9A9', '#F2C76B', ALU]), (q() - 0.5) * 0.036, 0.011 + q() * 0.008, (q() - 0.5) * 0.036, { m: 'metal', k: 4, n: 10, s: [1, 2.1, 1], rx: PI / 2 + (q() - 0.5), ry: q() * 6 }); }); },
  letter(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.box(0.16, 0.0022, 0.107, o.tint ?? '#F2C9C2', 0, 0.0011, 0, { m: 'paper', r: 0 }); flat(k, 'envelope', 0.16, 0.107, 0, 0.0027, 0, 0, { tint: o.tint ?? '#F7D3CE' }); k.cyl(0.0105, 0.012, 0.003, o.c ?? '#B5485A', 0, 0.0038, 0.004, { m: 'gloss', n: 12 }); }); },        // 火漆封口的信
  // 测试机
  dev(k, n, o = {}) { k.plate(0.073, 0.15, 0.0085, 0.011, o.c ?? DARK, 0, 0.075, 0, { m: 'satin', bev: 0.002, curve: 3 }); tile(k, n, 0.066, 0.142, 0, 0.075, 0.0047); },
  rack(k, x, z, ry, o = {}) {                                                 // 两层斜架，插着六台亮着的测试机，每格贴编号，线从底下拖到后面
    at(k, x, z, ry, o, () => { const cs = [DARK, '#F1F2F4', '#8FA9C2', '#E9D5CB', DARK, '#59657C'], wire = ['#5E9FD8', '#E8A05A', '#6FB58E', '#D98BA5', '#8F7BC8', '#F4F6F8'], w = 0.292;
      for (let j = 0; j < 2; j++) { const y = 0.006 + j * 0.032, Z = 0.058 - j * 0.098; k.box(w, 0.005, 0.098, '#F4F6F8', 0, y, Z, { m: 'satin', r: 0.0015 }); k.box(w, 0.018, 0.004, '#F4F6F8', 0, y + 0.008, Z + 0.047, { m: 'satin', r: 0.0015 }); if (j) k.box(w, 0.032, 0.004, '#E3E8EE', 0, y - 0.016, Z + 0.045, { m: 'satin', r: 0 });
        for (let i = 0; i < 3; i++) { const n = j * 3 + i, X = (i - 1) * 0.094, tl = 0.62 + (i % 2) * 0.03; if (!(o.skip ?? []).includes(n)) k.at(X + (n % 2) * 0.002, y + 0.0045, Z + 0.034, (n % 3 - 1) * 0.03, () => P.dev(k, 'ph' + n, { c: cs[n] }), { rx: -tl }); tile(k, 'nums', 0.028, 0.0135, X, y + 0.0085, Z + 0.0495, { part: [n, 6] }); k.box(0.07, 0.07, 0.003, '#E3E8EE', X, y + 0.036, Z - 0.009, { m: 'satin', r: 0, rx: -tl });
          S.cable(k, [[X + 0.02, y + 0.008, Z + 0.036], [X + 0.036, y + 0.01, Z + 0.02], [X + 0.04, y + 0.004, Z - 0.05], [X * 0.8 + 0.02, 0.006, -0.1], [X * 0.3 + (n - 2.5) * 0.007, 0.004, -0.15], ...(o.line ?? [])], wire[n], 0.0017); } }
      for (const s of [-1, 1]) k.box(0.005, 0.038, 0.098, '#E3E8EE', s * (w / 2 - 0.0025), 0.019, -0.04, { m: 'satin', r: 0 }); }); },
  tab(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.top(0.175, 0.245, 0.007, 0.012, o.c ?? DARK, 0, 0.0035, 0, { m: 'satin', bev: 0.002, curve: 3 }); if (o.off) k.box(0.163, 0.0005, 0.233, '#1F2638', 0, 0.0073, 0, { m: 'gloss', r: 0, cast: false }); else flat(k, 'tab', 0.163, 0.233, 0, 0.0076, 0); }); },
  labeler(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.box(0.066, 0.03, 0.125, o.c ?? '#F4F6F8', 0, 0.015, 0, { m: 'satin', r: 0.009, seg: 2 }); k.box(0.05, 0.001, 0.022, '#A9BBA6', 0, 0.0304, -0.04, { m: 'gloss', r: 0 }); for (let i = 0; i < 15; i++) k.box(0.0085, 0.003, 0.0085, i === 14 ? '#4FB7F5' : '#8E9AB0', (i % 5 - 2) * 0.0112, 0.031, -0.012 + Math.floor(i / 5) * 0.0125, { m: 'satin', r: 0, cast: false }); k.put(sheet((u, v) => [(u - 0.5) * 0.012, 0.016 + v * 0.012 - v * v * 0.026, -0.0625 - v * 0.05], 1, 6), '#FFFFFF', 0, 0, 0, { m: 'leaf', cast: false }); tile(k, 'nums', 0.03, 0.0125, 0, 0.0145, -0.0865, { part: [3, 6], rx: -PI / 2 - 0.12, rz: PI / 2 }); }); },         // 标签机，刚吐出一条
  sims(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.lathe([[0.026, 0], [0.036, 0.004], [0.04, 0.012], [0.038, 0.012], [0.03, 0.0045], [0, 0.0035]], '#8FA9C2', 0, 0, 0, { m: 'gloss', n: 20 }); for (let i = 0; i < 4; i++) k.at((i % 2 - 0.5) * 0.026, 0.006 + i * 0.0008, (Math.floor(i / 2) - 0.5) * 0.024, i * 1.3, () => { k.box(0.012, 0.0008, 0.015, i % 2 ? '#F4F6F8' : '#F0C9A0', 0, 0, 0, { r: 0 }); k.box(0.006, 0.0004, 0.007, '#C3CAD6', 0, 0.0007, 0.001, { m: 'steel', r: 0, cast: false }); }); k.ring(0.005, 0.0007, ALU, 0.03, 0.014, 0.008, { m: 'metal', k: 4, n: 12, rx: PI / 2 }); k.cyl(0.0007, 0.0007, 0.026, ALU, 0.012, 0.0135, 0.018, { m: 'metal', n: 5, rx: PI / 2, ry: -1.1 }); }); },           // 小碟里的卡和取卡针
  // 红黄绿三节的状态灯，没接线，不亮：桌上最高的一件，隔几排也认得出是测试的人
  tower(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.lathe([[0.034, 0], [0.036, 0.004], [0.034, 0.014], [0.012, 0.02], [0, 0.02]], '#4B5568', 0, 0, 0, { m: 'satin', n: 20 }); k.cyl(0.0062, 0.0062, 0.19, ALU, 0, 0.112, 0, { m: 'steel', n: 12 });
    ['#57B98C', '#EDB24C', '#DE6156'].forEach((c, i) => { k.cyl(0.0225, 0.0225, 0.037, c, 0, 0.232 + i * 0.041, 0, { m: 'gloss', n: 22 }); k.cyl(0.0232, 0.0232, 0.004, '#3A4256', 0, 0.2115 + i * 0.041, 0, { m: 'satin', n: 22 }); }); k.lathe([[0.0232, 0], [0.0232, 0.006], [0.017, 0.014], [0, 0.016]], '#3A4256', 0, 0.3345, 0, { m: 'satin', n: 22 }); }); },
  // 健身
  tub(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.lathe([[0.058, 0], [0.063, 0.005], [0.063, 0.132], [0.054, 0.142]], '#2F3A4E', 0, 0, 0, { m: 'satin', n: 24 }); wrap(k, 'tub', 0.0634, 0.108, 0.068, { n: 24 }); k.lathe([[0.058, 0.138], [0.06, 0.141], [0.06, 0.163], [0.056, 0.168], [0, 0.168]], '#3FBF95', 0, 0, 0, { m: 'satin', n: 24 }); for (let i = 0; i < 24; i++) k.box(0.002, 0.02, 0.0016, '#35A883', Math.sin(i / 24 * TAU) * 0.06, 0.151, Math.cos(i / 24 * TAU) * 0.06, { r: 0, ry: i / 24 * TAU, cast: false }); }); },         // 蛋白粉桶
  scoop(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.lathe([[0.016, 0], [0.019, 0.026], [0.0175, 0.026], [0.0145, 0.002], [0, 0.002]], '#F4F6F8', 0, 0, 0, { m: 'satin', n: 14 }); k.cyl(0.0155, 0.015, 0.008, '#EBDCC4', 0, 0.007, 0, { n: 12 }); k.box(0.009, 0.003, 0.06, '#F4F6F8', 0, 0.0235, 0.046, { m: 'satin', r: 0.001 }); }); },
  kettlebell(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const c = o.c ?? '#4B5568'; k.lathe([[0, 0], [0.05, 0], [0.074, 0.03], [0.08, 0.062], [0.07, 0.1], [0.042, 0.126], [0, 0.134]], c, 0, 0, 0, { m: 'satin', n: 22 }); k.tube([[-0.036, 0.11, 0], [-0.056, 0.15, 0], [-0.042, 0.19, 0], [0, 0.198, 0], [0.042, 0.19, 0], [0.056, 0.15, 0], [0.036, 0.11, 0]], 0.0145, c, { m: 'steel', n: 8, len: 22 }); k.cyl(0.03, 0.03, 0.003, '#3FBF95', 0, 0.062, 0.0785, { m: 'satin', n: 18, rx: PI / 2 }); }); },
  loop(k, x, y, z, c, L = 0.3, w = 0.03) { k.at(x, y, z, 0, () => k.put(sheet((u, v) => { const a = u * TAU, q = -Math.cos(a); return [Math.sin(a) * (0.004 + 0.034 * ((1 - q) / 2) ** 0.8), (q - 1) * L / 2, (v - 0.5) * w]; }, 26, 1), c, 0, 0, 0, { m: 'leaf' })); },            // 挂着的一圈弹力带
  eggs(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.box(0.105, 0.018, 0.058, '#CFC3AE', 0, 0.009, 0, { r: 0.005 }); k.ball(0.021, '#EBCDB0', -0.025, 0.032, 0, { m: 'satin', n: 14, s: [1, 1.24, 1] }); for (let i = 0; i < 7; i++) k.put(new THREE.TetrahedronGeometry(0.006 + (i % 3) * 0.002), '#EBCDB0', 0.018 + (i % 3) * 0.01, 0.02 + (i % 2) * 0.002, (i % 4 - 1.5) * 0.01, { m: 'satin', rx: i, ry: i * 2, s: [1, 0.35, 1] }); }); },       // 两个鸡蛋吃掉一个，剩一窝壳
  // 午睡
  napPillow(k, x, z, ry, o = {}) {                                            // 趴睡枕：软墩墩的一大团，中间留着放脸的洞，靠人那面一道伸手的口
    at(k, x, z, ry, o, () => { const c = o.c ?? '#CFC4E6', c2 = o.c2 ?? '#8E82BC', H = 0.054, dip = a => 1 - 0.22 * Math.max(0, Math.cos(a)) ** 3, rim2 = (a, X, Z) => [sp(Math.sin(a), 0.68) * X, 0, sp(Math.cos(a), 0.68) * Z];
      k.put(sheet((u, v) => { const a = u * TAU, b = v * TAU, m = sp(Math.cos(b), 0.86), [ox, , oz] = rim2(a, 0.174, 0.148), X = Math.sin(a) * 0.04, Z = Math.cos(a) * 0.03, t = (m + 1) / 2, h = H * dip(a), w = 1 + 0.012 * Math.sin(a * 7 + b * 2); return [(X + (ox - X) * t) * w, h + sp(Math.sin(b), 0.82) * h * (1 + 0.05 * Math.sin(a * 5)), (Z + (oz - Z) * t) * w]; }, 48, 18), c, 0, 0, 0, { m: 'cloth' });
      k.box(0.09, 0.01, 0.07, c2, 0, 0.02, 0, { m: 'cloth', r: 0.005 }); k.tube(Array.from({ length: 36 }, (_, i) => { const a = i / 36 * TAU, p = rim2(a, 0.1735, 0.1475), w = 1 + 0.012 * Math.sin(a * 7); return [p[0] * w, H * dip(a), p[2] * w]; }), 0.0018, '#B3A6D8', { m: 'cloth', n: 5, len: 72, closed: true });
      k.put(puff(0.11, 0.034, 0.008, 0.75, 24, 6), c2, 0, 0.043, 0.1445, { m: 'cloth' });
      k.box(0.024, 0.013, 0.003, CREAM, 0.118, 0.052, -0.14, { m: 'cloth', r: 0, ry: -0.5 }); }); },
  mask(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const c = '#5B5698', g = puff(0.194, 0.026, 0.088, 0.62, 32, 10), p = g.attributes.position;          // 鼓鼓的棉眼罩，下沿凹进去让鼻子
      for (let i = 0; i < p.count; i++) { const X = p.getX(i) / 0.097, z0 = p.getZ(i); p.setXYZ(i, p.getX(i), p.getY(i) + 0.011 - 0.008 * X * X, z0 > 0 ? z0 - 0.024 * Math.exp(-((X / 0.2) ** 2)) * (z0 / 0.044) : z0); } g.computeVertexNormals(); k.put(g, c, 0, 0, 0, { m: 'cloth' });
      for (const s of [-1, 1]) k.tube(Array.from({ length: 7 }, (_, i) => { const a = i / 6 * PI, X = s * 0.044 + Math.cos(a) * 0.017; return [X, 0.025 - 0.008 * (X / 0.097) ** 2, -0.004 + Math.sin(a) * 0.013]; }), 0.0016, '#E9E3F6', { m: 'cloth', n: 4, len: 12, cast: false });
      k.tube([[-0.094, 0.004, 0], [-0.088, 0.003, -0.036], [-0.066, -0.026, -0.068], [0, -0.05, -0.072], [0.066, -0.026, -0.068], [0.088, 0.003, -0.036], [0.094, 0.004, 0]], 0.0036, '#8E82BC', { m: 'cloth', n: 6, len: 26 }); }); },             // 绣着两只闭着的眼，松紧带搭在枕头后沿
  moon(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.lathe([[0.036, 0], [0.041, 0.004], [0.039, 0.013], [0.03, 0.016], [0, 0.016]], '#D9B98A', 0, 0, 0, { m: 'oak', n: 24 }); const R = 0.042, at2 = v => { const a = 0.75 + (TAU - 1.9) * v; return [Math.cos(a) * R, 0.066 + Math.sin(a) * R]; };           // 月牙小夜灯：中间鼓、两头尖
    k.put(sheet((u, v) => { const [X, Y] = at2(v), [nx, ny] = [X / R, (Y - 0.066) / R], w = Math.max(0.0006, Math.sin(Math.PI * v) ** 0.65), b = u * TAU; return [X + nx * Math.cos(b) * 0.019 * w, Y + ny * Math.cos(b) * 0.019 * w, Math.sin(b) * 0.014 * w]; }, 18, 30), '#FFD57E', 0, 0, 0, { m: 'satin' });
    k.tube(Array.from({ length: 12 }, (_, i) => { const [X, Y] = at2(0.16 + i / 11 * 0.68); return [X * 0.98, 0.066 + (Y - 0.066) * 0.98, 0.0136]; }), 0.0036, '#FFF0C4', { m: 'glow', n: 5, len: 24 }); k.box(0.012, 0.003, 0.002, '#8E96A3', 0, 0.0075, 0.0405, { r: 0 }); }); },
  plugs(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.box(0.052, 0.013, 0.036, '#E3EAF2', 0, 0.0065, 0, { m: 'gloss', r: 0.005 }); k.box(0.046, 0.001, 0.03, '#8E9AB0', 0, 0.0132, 0, { r: 0, cast: false }); k.box(0.052, 0.006, 0.036, '#F4F6F8', 0, 0.026, -0.024, { m: 'gloss', r: 0.0025, rx: -1.25 }); for (const s of [-1, 1]) k.at(s * 0.011 + (s > 0 ? 0.034 : 0), s > 0 ? 0.0065 : 0.018, s > 0 ? 0.024 : 0, s > 0 ? 0.7 : 0.1, () => { k.cyl(0.0058, 0.0064, 0.016, '#F0A24A', 0, 0, 0, { n: 10, rx: PI / 2 }); k.ball(0.0058, '#F0A24A', 0, 0, 0.008, { n: 8, s: [1, 1, 0.7] }); }); }); },           // 耳塞盒，一只掉在外面
  tent(k, n, w, h, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const t = 0.3; for (const s of [1, -1]) k.at(0, h / 2 * Math.cos(t), s * h / 2 * Math.sin(t), s > 0 ? 0 : PI, () => { k.box(w, h, 0.0012, o.c ?? CREAM, 0, 0, 0, { m: 'paper', r: 0 }); if (s > 0 || o.both) tile(k, n, w, h, 0, 0, 0.001); }, { rx: -t }); }); },        // 对折立着的卡片
  teaBag(k, a) { S.cable(k, [[0, 0.052, 0.02], [0.004, 0.092, 0.04], [0.006, 0.075, 0.0435], [0.008, 0.052, 0.0435]], '#F4F1EA', 0.0007, { n: 4 }); k.box(0.016, 0.02, 0.001, a, 0.009, 0.042, 0.0445, { m: 'paper', r: 0 }); },
  // 新人
  balloons(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { for (const [c, X, Y, r, Z] of [['#F7A15C', 0, 0.46, 0.064, 0.02], ['#FBF3E4', -0.078, 0.375, 0.05, -0.03]]) { k.tube([[0, 0.02, 0], [X * 0.25, Y * 0.45, Z * 0.3], [X, Y - r * 1.25, Z]], 0.0018, '#F4F6F8', { m: 'satin', n: 5, len: 14 }); k.ball(r, c, X, Y, Z, { m: 'gloss', n: 24, s: [1, 1.16, 1] }); k.cyl(0.0018, 0.0062, 0.009, c, X, Y - r * 1.19, Z, { m: 'gloss', n: 8 }); } }); },      // 礼盒角上插着的两只小气球
  openBox(k, x, z, ry, o = {}, fn) {                                          // 打开的入职礼盒：四壁、拉菲草，fn 里往里摆
    at(k, x, z, ry, o, () => { const { w = 0.3, d = 0.22, h = 0.075, c = '#34436B' } = o; k.box(w, 0.003, d, c, 0, 0.0015, 0, { r: 0 }); for (const s of [-1, 1]) { k.box(w, h, 0.004, c, 0, h / 2, s * (d / 2 - 0.002), { m: 'satin', r: 0.001 }); k.box(0.004, h, d - 0.004, c, s * (w / 2 - 0.002), h / 2, 0, { m: 'satin', r: 0.001 }); } k.box(w - 0.009, 0.002, d - 0.009, '#EFE3CB', 0, 0.03, 0, { r: 0 });
      const q = rng(9); for (let i = 0; i < 46; i++) { const a = q() * TAU, L = 0.03 + q() * 0.035, X = (q() - 0.5) * (w - 0.14), Z = (q() - 0.5) * (d - 0.14), b = 0.8 + q(); k.put(sheet((u, v) => [Math.sin(a + v * b) * L * v + (u - 0.5) * 0.004, 0.032 + Math.sin(v * PI) * 0.014 * (0.5 + (i % 3) * 0.3), Math.cos(a + v * b) * L * v], 1, 4), pick(q, ['#F6E7C8', '#EBD3A4', '#FBF3E0']), X, 0, Z, { m: 'leaf', cast: false }); } fn?.(k); }); },
  boxLid(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const { w = 0.306, d = 0.226, c = '#34436B' } = o; k.at(0, d / 2 * Math.cos(0.32) + 0.004, 0, 0, () => { k.box(w, d, 0.003, c, 0, 0, 0, { m: 'satin', r: 0 }); for (const s of [-1, 1]) { k.box(w, 0.003, 0.026, c, 0, s * (d / 2 - 0.0015), -0.0145, { m: 'satin', r: 0 }); k.box(0.003, d, 0.026, c, s * (w / 2 - 0.0015), 0, -0.0145, { m: 'satin', r: 0 }); } k.box(0.02, d + 0.001, 0.0008, '#E8A05A', -w * 0.24, 0, 0.002, { m: 'satin', r: 0 }); k.box(w + 0.001, 0.02, 0.0008, '#E8A05A', 0, d * 0.18, 0.0024, { m: 'satin', r: 0 }); for (const s of [-1, 1]) k.ring(0.017, 0.0045, '#F0B478', -w * 0.24 + s * 0.017, d * 0.18, 0.007, { m: 'satin', k: 5, n: 14, s: [1.25, 0.72, 0.8], rz: s * 0.35 }); k.ball(0.0065, '#F0B478', -w * 0.24, d * 0.18, 0.008, { m: 'satin', n: 8 }); }, { rx: -0.32 }); }); },       // 盒盖，斜靠着
  // 没撕完的保护膜，翘着一角。小拉片顺着同一张弧面往外接出去，才像粘在角上
  film(k, w, h) { const on = (x, y) => { const q = Math.max(0, (x / w + y / h - 0.35) / 0.65) ** 2; return [x - q * 0.036, y - q * 0.036, 0.0012 + q * 0.034]; }; k.put(sheet((u, v) => on((u - 0.5) * w, (v - 0.5) * h), 12, 12), '#E6F2FF', 0, 0, 0, { m: 'glass' }); const lip = [-0.5, -0.2, 0, 0.12, 0.22, 0.31, 0.4, 0.46, 0.5]; k.tube([...lip.map(v => on(w / 2, v * h)), ...lip.slice(0, -1).reverse().map(u => on(u * w, h / 2))], 0.0007, '#FFFFFF', { m: 'satin', n: 3, len: 64, cast: false });      // 膜是透的，描一道亮边才看得出它翘起来了
    k.put(sheet((u, v) => { const a = (u - 0.5) * 0.011, b = v * 0.024 - 0.013, p = on(w / 2 + b + a, h / 2 + b - a); p[2] += 0.0006; return p; }, 1, 5), '#E8604C', 0, 0, 0, { m: 'leaf', cast: false }); },
  // 极简
  lightBar(k, w) { const c = '#D5D9E0'; k.cyl(0.0085, 0.0085, w, c, 0, 0.0105, 0.012, { m: 'satin', n: 14, rz: PI / 2 }); for (const s of [-1, 1]) k.cyl(0.0088, 0.0088, 0.004, '#8E96A3', s * w / 2, 0.0105, 0.012, { m: 'satin', n: 14, rz: PI / 2 }); k.box(w - 0.02, 0.0016, 0.006, '#FFEBCB', 0, 0.0025, 0.013, { m: 'glow', r: 0 }); k.box(0.05, 0.012, 0.034, c, 0, 0.005, -0.008, { m: 'satin', r: 0.003 }); k.box(0.046, 0.04, 0.008, c, 0, -0.016, -0.03, { m: 'satin', r: 0.003 }); },
  deskMat(k, x, z, w, d, c = '#8A5F42') { k.top(w, d, 0.0046, 0.024, c, x, 0.0023, z, { m: 'leather', bev: 0.0014, curve: 5 }); for (const s of [-1, 1]) { k.box(w - 0.05, 0.0005, 0.0016, '#E3C9A4', x, 0.0047, z + s * (d / 2 - 0.012), { r: 0, cast: false }); k.box(0.0016, 0.0005, d - 0.05, '#E3C9A4', x + s * (w / 2 - 0.012), 0.0047, z, { r: 0, cast: false }); } },          // 一整块皮桌垫，沿边一道缝线
  // 手拉坯杯子：下半截素陶，上半截藏青釉挂下来，垫一只木杯垫
  finecup(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const glaze = '#22356E', clay = '#DCC29A'; k.lathe([[0, 0.001], [0.056, 0], [0.059, 0.004], [0.057, 0.009], [0, 0.009]], '#C9A06C', 0, 0, 0, { m: 'oak', n: 32 }); k.at(0, 0.009, 0, 0, () => {
      k.lathe([[0, 0.002], [0.029, 0.002], [0.032, 0], [0.0405, 0.01], [0.043, 0.038]], clay, 0, 0, 0, { m: 'matte', n: 32 }); k.lathe([[0.0433, 0.037], [0.0432, 0.074], [0.0415, 0.096], [0.0398, 0.0985], [0.038, 0.096], [0.0384, 0.05]], glaze, 0, 0, 0, { m: 'gloss', n: 32 });
      for (let i = 0; i < 9; i++) { const a = i * 0.7 + 0.2; k.ball(0.0068, glaze, Math.sin(a) * 0.0398, 0.037, Math.cos(a) * 0.0398, { m: 'gloss', n: 8, s: [1, 0.75 + (i % 3) * 0.45, 1], cast: false }); }
      k.cyl(0.0384, 0.0384, 0.001, '#6B4128', 0, 0.084, 0, { m: 'gloss', n: 28, cast: false }); k.tube([[0.041, 0.082, 0], [0.062, 0.084, 0], [0.07, 0.062, 0], [0.062, 0.038, 0], [0.04, 0.03, 0]], 0.0062, glaze, { m: 'gloss', n: 10, len: 18 }); }); }); },
  fountain(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const c = o.c ?? '#1E2A5A', m = '#D5D9E0', R = 0.0072, part = (p, col, mm) => k.lathe(p, col, 0, R, 0, { m: mm, n: 18, rx: PI / 2 });          // 笔尖朝 +z
      part([[0, -0.076], [0.0042, -0.0752], [0.0062, -0.07], [R, -0.052], [R, 0.014]], c, 'gloss'); part([[R + 0.0002, 0.014], [R + 0.0002, 0.0175]], m, 'metal'); part([[R + 0.0004, 0.0175], [R + 0.0004, 0.058], [0.0065, 0.069], [0.0045, 0.074], [0, 0.076]], c, 'gloss'); part([[R + 0.0007, 0.0225], [R + 0.0007, 0.0245]], m, 'metal'); part([[0.0046, -0.0765], [0.0046, -0.0735]], m, 'metal');
      k.box(0.0026, 0.0016, 0.042, m, 0, R * 2 + 0.0014, 0.044, { m: 'metal', r: 0.0006 }); k.ball(0.0022, m, 0, R * 2 + 0.0012, 0.023, { m: 'metal', n: 8 }); }); },
  // 素白小盆里一枝花：两片阔叶托着一朵橘红的，整张桌子就靠它提气
  bloom(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { k.lathe([[0, 0.001], [0.033, 0], [0.036, 0.004], [0.043, 0.072], [0.043, 0.078], [0.039, 0.078], [0.037, 0.064], [0, 0.064]], '#F7F4EE', 0, 0, 0, { m: 'satin', n: 28 }); k.cyl(0.038, 0.038, 0.002, '#6B4E3C', 0, 0.067, 0, { n: 20, cast: false });
      const top = [0.004, 0.265, -0.006]; k.tube([[0, 0.064, 0], [-0.006, 0.14, 0.004], [-0.004, 0.21, 0], top], 0.0032, '#6F9E62', { m: 'satin', n: 7, len: 18 });
      for (const [a, up, L, y] of [[1.7, 0.75, 0.095, 0.085], [-1.5, 0.95, 0.08, 0.11]]) S.leaf(k, '#6FA66E', L, 0.042, -0.002, y, 0, a, up, 0.45, 2.6);
      k.at(top[0], top[1], top[2], 0, () => { for (const [n, L, w, up, c, off] of [[14, 0.047, 0.018, 0.08, '#F0765A', 0], [11, 0.036, 0.016, 0.42, '#FB9C72', 0.22]]) for (let i = 0; i < n; i++) S.leaf(k, c, L, w, 0, off * 0.02, 0, i / n * TAU + off, up, 0.18, 2.2); k.ball(0.012, '#FFC44D', 0, 0.007, 0, { m: 'satin', n: 14, s: [1, 0.55, 1] }); k.ball(0.0062, '#C98A3E', 0, 0.012, 0, { n: 10, s: [1, 0.5, 1] }); }, { rx: -0.5 }); }); },
  dateBlocks(k, x, z, ry, o = {}) { at(k, x, z, ry, o, () => { const n = o.day; k.box(0.1, 0.01, 0.045, '#C9A06C', 0, 0.005, 0, { m: 'oak', r: 0.002 }); [Math.floor(n / 10), n % 10].forEach((v, i) => k.at((i - 0.5) * 0.044, 0.0305, 0, 0, () => { k.box(0.041, 0.041, 0.041, '#EBD6B4', 0, 0, 0, { m: 'oak', r: 0.0025 }); tile(k, 'digits', 0.034, 0.034, 0, 0, 0.0208, { part: [v, 10] }); })); }); },           // 木头日历：真的今天几号

};
const today = () => (W.q.has('shot') ? 23 : new Date().getDate());
// f 空着的那侧（正数往外）、fo 离那头桌边多远；x、xo 是屏幕那侧。桌子多宽每版不一样，靠边的都从桌边往里量
const spots = s => { const h = W.layout.desk.w / 2, q = s.side; return { h, f: v => -q * v, fo: v => -q * (h - v), x: v => q * v, xo: v => q * (h - v), q, open: !W.layout.desks.some(o => o.i !== s.i && Math.hypot(o.x - s.x - Math.sin(s.ry) * 0.7, o.z - s.z - Math.cos(s.ry) * 0.7) < 0.42) }; };       // open：桌子后沿没有跟别人拼着，可以挂东西

// ==== 七张桌子 ====
export const STUFF = {
  // 养生茶：左右手一套茶席，壶一直温着；屏幕那头是药盒、眼药水和按摩仪
  tea(k, s) {
    const { f, fo, x, xo, q } = spots(s);
    S.teaPot(k, fo(0.115), 0.235, q > 0 ? 0.5 : PI - 0.5, {});
    S.teaTray(k, f(0.425), 0.045, ME + 0.1 * q, { w: 0.29, d: 0.18 }, () => { S.gaiwan(k, -0.075, 0.012, 0.3, { band: '#7C9A88' }); S.pitcher(k, 0.015, -0.035, 0.6, {}); S.teaCups(k, 0.075, 0.045, 0.12, {}); P.pet(k, 0.105, -0.042, 0.5); });
    P.towel(k, f(0.27), -0.005, ME - 0.3 * q);
    S.tin(k, f(0.345), 0.262, 0.4, {}); S.tin(k, f(0.268), 0.28, 1.1, { art: 'tin1', lid: '#B5563F', h: 0.075 }); P.mumJar(k, f(0.305), 0.192, 0); P.pouch(k, 'dates', f(0.165), 0.275, ME + 0.22 * q);
    S.orange(k, f(0.17), 0.12, 0.5, { n: 2, peel: true });
    S.thermos(k, xo(0.07), 0.275, 0.4, { c: '#5F6F52', lid: '#4B5943', h: 0.24, r: 0.036 });
    P.neckRub(k, xo(0.105), 0.03, ME - 0.5 * q); S.pillBox(k, xo(0.115), -0.13, ME + 0.16 * q); S.eyedrops(k, x(0.415), -0.085, 0.3); S.handWarmer(k, x(0.365), 0.012, ME - 0.25 * q, { s: 0.85, c: '#C98A8E' });
    S.onScreen(k, s, 0, (w, h) => k.at(q * (w / 2 - 0.02), -h / 2 + 0.012, 0.004, 0, () => tile(k, 'water', 0.062, 0.08, 0, 0, 0), { rz: 0.05 * q }));
    S.heater(k, s.low.x * 0.2, 0.135, ME + 0.12, { y: s.floor }); S.slippers(k, s.low.x * 0.15, -0.06, 0.12, { y: s.floor, c: '#A9574E' });
  },
  // 文具手帐：左手边切割垫上摊着写到一半的手帐，胶带架、印章柜在后面，右手边一卷彩铅
  paper(k, s) {
    const { h } = spots(s);
    S.cutMat(k, 0.405, 0.02, ME - 0.07, { w: 0.37, d: 0.265 }); P.spread(k, 'hoboL', 'hoboR', 0.392, 0.018, ME + 0.06, { y: 0.003 }); S.pen(k, 0.33, 0.0, ME + 0.75, { c: '#5B5470', body: '#D9CFF0', y: 0.0145 });
    S.washi(k, 0.5, 0.095, 0.3, { cs: ['#F2A7BC'], pile: true, y: 0.0135 }); P.strips(k, 0.255, 0.115, ME, 3, { y: 0.003 }); lay(k, 'stickA', 0.085, 0.118, h - 0.075, -0.075, ME - 0.35, { y: 0.004 }); lay(k, 'stickC', 0.085, 0.118, h - 0.11, -0.115, ME + 0.12, { y: 0.0055 });
    S.drawers(k, h - 0.115, 0.255, ME - 0.06, { c: '#F6E7D8', front: '#FBF3E8', open: 1, w: 0.185, h: 0.155, d: 0.135 }); S.stamps(k, h - 0.125, 0.25, ME + 0.1, { y: 0.155, n: 5, s: 0.9 });
    k.at(h - 0.115, 0, 0.255, -0.06, () => { tile(k, 'washi', 0.186, 0.014, 0, 0.128, 0.069, { part: [0, 6] }); tile(k, 'washi', 0.186, 0.01, 0, 0.022, 0.069, { part: [3, 6] }); S.tile(k, 'st3', 0.05, 0.05, -0.045, 0.076, 0.069, { ink: true, rz: 0.2 }); S.tile(k, 'st4', 0.036, 0.036, 0.01, 0.062, 0.0691, { ink: true, rz: -0.3 }); }); P.washiBar(k, 0.3, 0.245, ME + 0.08, {}); P.letter(k, 0.115, 0.238, ME + 0.24); P.letter(k, 0.12, 0.244, ME - 0.08, { y: 0.004, c: '#5E86A8', tint: '#CFE0EE' }); S.notes(k, 0.155, 0.262, ME + 0.12, { y: 0.0068, w: 0.066, cs: ['#F7C9D4', '#D9CFF0', '#BFE3D2'] });
    S.pencilRoll(k, -h + 0.13, 0.07, PI / 2 + 0.09, { s: 0.88, c: '#D9A0AC' }); S.marker(k, -0.378, -0.035, 0.42, { c: '#F29BB0' }); S.marker(k, -0.362, 0.072, 0.95, { c: '#9CC9A9' });
    S.mug(k, -0.27, 0.05, 2.5, { c: '#FFF8F0', art: 'floral', drink: '#C98A5E' }); S.calendar(k, -0.298, 0.258, ME - 0.12, { c: '#E9BFC8' }); S.penCup(k, -0.452, 0.292, 0, { m: 'cup', c: '#BFD9CE', scissors: '#F2A7BC', pens: ['#F29BB0', '#A9B9E8', '#F6C667', '#9CC9A9', '#B9A7E8', '#F0A68A'] });
    S.flowers(k, -h + 0.075, 0.288, 0.3, { vase: '#F2D5CC', c: '#F2B8C6', c2: '#F6E3B8' }); P.clipDish(k, -0.15, 0.288, 0, { c: '#F7D9DF' });
    S.onScreen(k, s, 0, (w, hh) => { S.stick(k, w / 2 - 0.02, hh / 2 - 0.025, -0.09, { c: '#F7C9D4' }); });
  },
  // 测试机堆：两层斜架六台亮着的机子，编号色标；插满手机的充电座、平板、路由器，桌子中间一台崩了的
  phones(k, s) {
    const { f, fo, x, xo, q, h } = spots(s);
    P.rack(k, fo(0.166), -0.052, ME + 0.05 * q, {}); S.router(k, fo(0.055), 0.25, PI / 2 * q, { s: 0.92 }); S.charger(k, f(0.34), 0.272, 0.1, { s: 0.8, cs: ['#F4F6F8', '#E8A05A'] });
    S.station(k, xo(0.09), 0.292, ME - 0.08 * q, { n: 5, skip: [3] });
    P.tab(k, xo(0.115), -0.075, ME + 0.1 * q, { off: true, c: '#D5D9E0' }); P.tab(k, xo(0.125), -0.055, ME - 0.09 * q, { y: 0.0075 });
    S.watch(k, x(0.345), -0.03, ME + 0.4 * q, { c: '#8FA9C2' }); S.watch(k, x(0.29), 0.03, ME - 0.2 * q, { c: '#E8A05A' });
    lay(k, 'matrix', 0.148, 0.21, f(0.015), 0.035, ME + 0.13 * q); S.pen(k, f(0.075), 0.03, ME + 0.5, { c: '#4E8FC8' });
    k.at(x(0.12), 0.004, 0.06, ME - 0.35 * q, () => k.at(0, 0, 0.075, 0, () => P.dev(k, 'crash', { c: '#59657C' }), { rx: -PI / 2 })); S.note(k, x(0.17), 0.11, ME + 0.3 * q, { c: '#FBE28A', y: 0.0098 });
    P.labeler(k, f(0.16), 0.092, ME + 0.55 * q); P.sims(k, x(0.09), 0.215, 0.4); S.adapters(k, f(0.165), 0.268, 0.06 * q, { s: 0.92 });
    S.can(k, f(0.035), 0.198, 2, { art: 'can2' }); P.tower(k, xo(0.05), 0.155, 0);
    S.carton(k, s.low.x * 0.12, 0.04, 0.1, { y: s.floor, open: true, w: 0.23, h: 0.17, d: 0.19, fn: (kk, y) => { S.coil(k, -0.06, 0, 0.4, { y: y + 0.004, c: '#5E9FD8', r: 0.036 }); S.coil(k, 0.05, 0.03, 1.4, { y: y + 0.004, c: '#F4F6F8', seed: 5 }); S.coil(k, 0.03, -0.045, 2, { y: y + 0.02, c: '#E8A05A', seed: 8, r: 0.03 }); } });
    for (let i = 0; i < 2; i++) pack(k, 'phbox', 0.09, 0.045, 0.168, '#F7F8FA', s.ped.x + (i ? 0.004 : 0), -0.1, ME + 0.1 - i * 0.22, { y: s.ped.y + i * 0.0455, top: true }); pack(k, 'phbox', 0.09, 0.045, 0.168, '#F7F8FA', s.ped.x - 0.11, -0.11, ME - 0.12, { y: s.ped.y, top: true });
  },
  // 健身：蛋白粉桶、大水壶、哑铃；手边是吃了一半的鸡胸沙拉和摇摇杯；奖牌挂在显示器背后
  gym(k, s) {
    const { f, fo, x, xo, q, open } = spots(s), D = W.layout.desk;
    P.tub(k, fo(0.085), 0.25, ME + 0.4 * q); P.scoop(k, fo(0.175), 0.285, 0.8 * q); S.shaker(k, f(0.33), 0.195, ME + 0.3 * q, {}); S.dumbbell(k, fo(0.112), 0.12, -0.14 * q, {});
    S.lunchBox(k, f(0.375), -0.01, ME + 0.12 * q, { open: true, c: '#4B5568' }); k.at(f(0.375), 0.047, -0.03, ME + 0.5 * q, () => { k.box(0.006, 0.0016, 0.1, ALU, 0, 0, 0.055, { m: 'metal', r: 0, rx: 0.12 }); k.box(0.018, 0.0016, 0.02, ALU, 0, 0.0062, 0.0, { m: 'metal', r: 0, rx: 0.12 }); });
    P.eggs(k, fo(0.075), 0.005, ME - 0.5 * q); S.banana(k, f(0.195), 0.245, 0.9 * q, { n: 2 });
    S.jug(k, xo(0.072), 0.272, q > 0 ? PI + 0.4 : -0.4, { c: '#4FB79C' }); S.gripper(k, x(-0.022), 0.258, 1.25 * q, { s: 0.85 }); S.ball(k, x(0.14), 0.205, 0, { c: '#3FBF95', spikes: true }); S.bands(k, x(0.085), 0.27, 0, {});
    lay(k, 'plan', 0.148, 0.21, xo(0.115), -0.11, ME - 0.12 * q, { h: 0.003 }); S.marker(k, xo(0.215), -0.13, ME + 0.22 * q, { c: '#E0554E' }); S.watch(k, x(0.402), -0.022, ME + 0.3 * q, { c: '#3FBF95' });
    S.massageGun(k, x(0.29), -0.012, q > 0 ? PI - 0.45 : 0.45, { s: 0.9 });
    S.onScreen(k, s, 1, (w, h) => { const e = -q; k.at(-e * 0.118, 0.012, -0.0474, PI, () => { tile(k, 'bib', 0.15, 0.105, 0, 0, 0, { rz: 0.05 }); }); k.at(e * (w / 2 - 0.045), h / 2 + 0.01, 0, PI, () => { k.box(0.022, 0.0016, 0.026, '#5E88C2', 0, 0, 0.007, { m: 'cloth', r: 0 }); for (const a of [-1, 1]) k.put(sheet((u, v) => [(u - 0.5) * 0.02 + a * 0.004 * (1 - v), -v * 0.15, 0.021 + a * 0.0006], 1, 2), a > 0 ? '#5E88C2' : '#F4F6F8', 0, 0, 0, { m: 'leaf' }); k.put(new THREE.CylinderGeometry(0.031, 0.031, 0.004, 26), '#B9C2CF', 0, -0.178, 0.022, { m: 'steel', rx: PI / 2 }); k.ring(0.026, 0.0013, '#E3E8EE', 0, -0.178, 0.0242, { m: 'steel', k: 4, n: 24 }); S.tile(k, 'st4', 0.034, 0.034, 0, -0.178, 0.0247, { ink: true }); }); });
    if (open) { const X = f(0.3), Z = D.d / 2; hook(k, X, Z, 1); P.loop(k, X, -0.032, Z + 0.013, '#5DB99A', 0.29, 0.018); P.loop(k, X + 0.003, -0.034, Z + 0.013, '#A9E0CC', 0.21, 0.014); }
    const e = Math.sign(s.low.x) || 1, y = s.floor; S.gymBag(k, e * 0.27, 0.05, PI / 2 + 0.12, { y, s: 0.92 }); S.yogaMat(k, e * 0.47, 0.19, 0.3, { y, s: 0.97 }); P.kettlebell(k, e * -0.03, 0.125, 0.4, { y }); S.shoes(k, e * 0.03, -0.09, 0.35, { y });
  },
  // 午睡党：趴睡枕上压着眼罩，毯子叠好、颈枕搁上头；月牙灯、加湿器、一块"睡着了"的小牌朝外
  nap(k, s) {
    const { h } = spots(s), L = h - 0.215;
    P.napPillow(k, L, 0.03, ME - 0.12, {}); P.mask(k, L - 0.012, 0.115, ME + 0.05, { y: 0.106 });
    S.blanket(k, -h + 0.18, 0.185, ME + 0.07, { w: 0.31, d: 0.22, c: '#E3D9CB' }); S.neckPillow(k, -h + 0.18, 0.19, 0.5, { y: 0.092, c: '#5E6FA3', s: 0.88 });
    P.moon(k, 0.27, 0.262, -0.25, {}); S.humidifier(k, h - 0.2, 0.275, 0, { c2: '#B9A7E8' }); S.plush(k, h - 0.075, 0.235, 0.35, { c: '#CDB79A', scarf: '#8F7BC8', s: 0.88 });
    S.alarm(k, -0.245, 0.225, ME - 0.2, { c: '#A9B9E8', s: 0.95 }); P.tent(k, 'snooze', 0.12, 0.07, 0.115, 0.262, 0.1, { both: true, c: '#5B5698' });
    k.at(-0.333, 0.0, 0.012, 0.6, () => { S.coaster(k, 0, 0, 0, { c: '#C9B6E8', m: 'cloth' }); S.mug(k, 0, 0, 0, { y: 0.005, c: '#E9E3F6', drink: '#B9874E', fill: 0.5 }); k.at(0, 0.005, 0, 0, () => P.teaBag(k, '#9CC9A9')); });
    pack(k, 'eyebox', 0.12, 0.05, 0.07, '#E9E3F6', -h + 0.085, 0.012, ME + 0.3, {}); k.at(-h + 0.12, 0, -0.06, ME - 0.3, () => { k.put(puff(0.085, 0.006, 0.07, 0.25, 16, 5), '#D9CFF0', 0, 0.004, 0, { m: 'satin' }); k.box(0.05, 0.0006, 0.012, '#8F7BC8', 0, 0.0074, -0.006, { m: 'satin', r: 0, cast: false }); }); P.plugs(k, -0.375, -0.05, ME + 0.4);
    S.cream(k, 0.215, 0.13, ME + 0.4, { c: '#D9CFF0', lid: '#8F7BC8', s: 0.9 }); S.phone(k, -0.43, -0.175, ME + 0.16, { down: true, c: '#B9A7E8', c2: '#A492D6' });          // 手机搁在鼠标外侧：键盘两边各 20 厘米是等结果时放手的地方
    S.onScreen(k, s, 0, (w, hh) => S.stick(k, -w / 2 + 0.02, hh / 2 - 0.03, 0.08, { c: '#D9CFF0' }));
    S.footrest(k, Math.sign(s.low.x) * 0.105, 0.02, ME, { y: s.floor, c: '#7C76A8' });
  },
  // 新人：什么都是新的，摆得端端正正；礼盒刚拆开，保护膜撕了一半，清单只勾了两条
  newbie(k, s) {
    const { h } = spots(s), B = h - 0.195;
    P.boxLid(k, B + 0.01, 0.285, 0.03); P.openBox(k, B, 0.125, ME + 0.03, {}, () => { S.notebook(k, -0.065, 0.012, 0.08, { c: '#E8A05A', band: '#FBF3E4', y: 0.044, w: 0.13, d: 0.184 }); S.thermos(k, 0.075, -0.02, 0, { c: '#F4F1EA', lid: '#E8A05A', h: 0.17, r: 0.029, y: 0.031, loop: false }); });
    P.balloons(k, B + 0.085, 0.205, 0); S.badge(k, B + 0.06, -0.142, ME + 0.12, { c: '#E8A05A' }); S.mug(k, 0.222, 0.075, ME - 0.7, { c: '#34436B', fill: 0, band: '#E8A05A' });
    lay(k, 'handbook', 0.152, 0.214, -h + 0.095, 0.2, ME, { h: 0.012, c: '#F4F1EA' }); lay(k, 'onboard', 0.148, 0.21, -h + 0.09, -0.045, ME + 0.02); S.pen(k, -h + 0.18, -0.04, ME, { c: '#34436B' });
    S.notebook(k, -0.365, 0.2, ME, { c: '#59657C', band: '#E8A05A', w: 0.13, d: 0.19 }); P.tent(k, 'welcome', 0.13, 0.088, -0.218, 0.25, ME - 0.15, { both: true }); S.sprout(k, -0.085, 0.27, 0, { ribbon: '#E8604C', pot: '#F4F1EA', c: '#7FB56E' });
    pack(k, 'mousebox', 0.1, 0.05, 0.1, '#F7F8FA', 0.12, 0.262, ME - 0.05, { top: true }); S.coil(k, 0.03, 0.225, 0.5, { c: '#F4F6F8', tie: '#4B5568', r: 0.026 });
    S.note(k, -0.36, 0.06, ME - 0.2, { c: '#FBE28A' }); S.sweets(k, -0.35, 0.055, 0, { n: 3, w: 0.05, y: 0.003, cs: ['#F2A7BC', '#8FC3E8', '#F6C667'] });
    S.onScreen(k, s, 0, (w, hh) => { k.at(0, 0.0015, -0.0072, PI, () => P.film(k, w + 0.016, hh + 0.019)); });
    S.paperBag(k, Math.sign(s.low.x) * 0.02, 0.12, 0.2, { y: s.floor, w: 0.22, h: 0.26, d: 0.09, c: '#F4F1EA', rope: '#34436B', st: 1 });
  },
  // 极简：一整块皮桌垫、一只好杯子、一本本子、一支钢笔、一枝花。东西少，全摆得笔直
  plain(k, s) {
    const { f, q } = spots(s), px = Math.max(-0.31, (s.kb.x + s.mouse.x) / 2 - 0.02);
    P.deskMat(k, px + f(0.09), -0.135, 0.99, 0.42);                                             // 盖住底座那块小布垫
    S.notebook(k, f(0.385), -0.135, ME, { c: '#2B3350', band: '#E9DCC4', w: 0.14, d: 0.2, y: 0.0046 }); P.fountain(k, f(0.285), -0.135, 0, { y: 0.0046 });
    P.finecup(k, f(0.37), 0.015, PI / 2 * q, { y: 0.0046 });
    P.bloom(k, f(0.53), 0.2, 0, {}); P.dateBlocks(k, f(0.3), 0.285, ME, { day: today() });
    S.phone(k, -f(0.445), -0.135, ME, { down: true, c: '#D5D9E0', c2: '#C3C9D3', y: 0.0046 });
    S.onScreen(k, s, 0, (w, h) => k.at(0, h / 2 + 0.008, 0, 0, () => P.lightBar(k, 0.42)));
    k.at(-Math.sign(s.ped.x) * 0.02, s.floor, 0.262, 0, () => { k.box(0.3, 0.115, 0.13, '#4B5568', 0, 0.0635, 0, { m: 'satin', r: 0.012, seg: 2 }); k.box(0.296, 0.0015, 0.126, '#2F3446', 0, 0.104, 0, { r: 0 }); for (const a of [-1, 1]) for (const b of [-1, 1]) k.cyl(0.008, 0.008, 0.006, '#8E96A3', a * 0.12, 0.003, b * 0.045, { n: 8 }); });
  },

};
for (const [key, fill] of Object.entries(STUFF)) STUFF[key] = (k, s, S) => fill(lean(k), s, S);
