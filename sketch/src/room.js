// 写字楼的外壳：地、墙、顶、落地窗、柱、隔间、门、阳光。只负责"这栋楼"，不放家具。
// 所有坐标从 W.layout 推。不动的零件攒在一个 Kit 里；地毯、木地板、吊顶的花纹在着色器里按真实尺寸算，近看清楚、远看不闪。
import { THREE, W, FONT, group, clamp, damp, lerp, rng, byTime, numByTime, canvasTex, needFont, roundRect } from 'cw/core.js';
import { Kit, surf } from 'cw/kit.js';
import { zh, EN } from 'cw/lang.js';

const PI = Math.PI, HALF = PI / 2, V = (x, y, z) => new THREE.Vector3(x, y, z), f = n => Number(n).toFixed(4);
const C = { paint: '#F7F1E7', side: '#F1E9DC', trim: '#D8D0C3', gap: '#A29A8D', white: '#F8F6F1', alu: '#C9CED6', frame: '#555B66', slim: '#454C5A', door: '#D3B08E', oak2: '#CDAB89', back: '#7A6150', steel: '#AEB5BF' };       // 侧墙比主墙深一点点，墙角才分得开
const FLOOR = { carpet: ['carpet', '#8E959F'], dark: ['carpet', '#66707F'], light: ['carpet', '#ACB4BD'], wood: ['wood', '#DCC9B1'], stone: ['stone', '#E9E3D8'], terrazzo: ['terrazzo', '#D9D3C8'] };
const inPoly = (P, x, z) => { let k = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) k = !k; return k; };
const span = (n, fn) => { for (let i = 0; i < n; i++) fn(i); };

export async function init() {
  const L = W.layout, H = L.room.h, B = L.box, I = L.items, walls = L.walls, bare = L.ceiling.kind === 'open', root = group(W.scene, 0, 0, 0, 0, 'room'), k = new Kit(root, { cast: false, name: 'room' }), R = rng(L.id.charCodeAt(0) * 7 + 3);
  const lines = L.ceiling.lines.map(([x0, z0, x1, z1, y]) => ({ x0, z0, x1, z1, y, x: (x0 + x1) / 2, z: (z0 + z1) / 2, len: Math.hypot(x1 - x0, z1 - z0), ry: Math.atan2(x1 - x0, z1 - z0) })).filter(l => l.len > 0.1);
  const toLine = (l, x, z) => { const t = clamp(((x - l.x0) * (l.x1 - l.x0) + (z - l.z0) * (l.z1 - l.z0)) / l.len ** 2); return Math.hypot(x - lerp(l.x0, l.x1, t), z - lerp(l.z0, l.z1, t)); };
  const outline = walls.map(w => w.a), isGlass = w => w.kind === 'glass', near = (w, e) => walls[(walls.indexOf(w) + (e ? 1 : walls.length - 1)) % walls.length];

  // ================================================================ 材质
  const vecs = (n, list) => Array.from({ length: n }, (_, i) => list[i] ?? new THREE.Vector4(0, 0, 0, 0)), oakMap = surf('oak').map;
  const wide = L.floor.zones.filter(z => z.kind === 'wood').flatMap(z => zonePts(z)), size = a => (a.length ? Math.max(...a) - Math.min(...a) : 0);
  const U = {
    uH: { value: H }, uN: { value: walls.length }, uWall: { value: vecs(12, walls.map(w => new THREE.Vector4(w.a[0], w.a[1], w.nx, w.nz))) },
    uPane: { value: vecs(6, L.glass.map(w => new THREE.Vector4(w.a[0], w.a[1], w.ux, w.uz))) }, uLen: { value: Array.from({ length: 6 }, (_, i) => L.glass[i]?.len ?? 0) }, uPitch: { value: Array.from({ length: 6 }, (_, i) => (L.glass[i] ? L.glass[i].len / Math.max(1, Math.round(L.glass[i].len / (L.glass[i].pitch ?? 1.5))) : 1)) },
    uSkyHi: { value: new THREE.Color() }, uSkyLo: { value: new THREE.Color() }, uWash: { value: new THREE.Color() }, uGrid: { value: new THREE.Vector2(B.cx, B.cz) },
    uPix: { value: 0.001 }, tLime: { value: walls.some(w => w.kind === 'stone') || L.rooms.some(z => ['n', 'e', 's', 'w'].some(n => z[n] === 'stone')) ? limeTex() : null }, tOak: { value: oakMap }, tStone: { value: surf('stone').map }, tPile: { value: pileTex() }, tMin: { value: mineralTex() }, tTerra: { value: L.floor.zones.some(z => z.kind === 'terrazzo') ? terraTex() : null }, tHalo: { value: null }, uHalo: { value: new THREE.Color() }, uBox: { value: new THREE.Vector4(B.x0, B.z0, 1 / B.w, 1 / B.d) }, uAlong: { value: size(wide.map(p => p[0])) > size(wide.map(p => p[1])) ? 1 : 0 },
  };
  const HEAD = `varying vec3 vR, vN0; uniform float uH, uLen[6], uPitch[6], uAlong; uniform int uN; uniform vec4 uWall[12], uPane[6]; uniform vec3 uSkyHi, uSkyLo, uWash; uniform vec2 uGrid; uniform sampler2D tOak, tStone, tPile, tMin;
    float h1(vec2 p){ p = fract(p * vec2(0.1031, 0.1130) + 0.71); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
    float seam(float d, float w, float px){ return (1.0 - smoothstep(w, w + px * 1.3, d)) * min(1.0, w * 2.2 / (px + 1e-5)); }        // 缝比一个像素还细时按比例变淡，远看才不闪`;
  const EDGE = 'float ao = 1.0; for (int i = 0; i < 12; i++) { if (i >= uN) break; ao *= 1.0 - 0.3 * exp(-max(dot(vR.xz - uWall[i].xy, uWall[i].zw), 0.0) / 0.22); } reflectedLight.indirectDiffuse *= ao;';
  const HALO = 'reflectedLight.indirectDiffuse += diffuseColor.rgb * uHalo * texture2D(tHalo, (vR.xz - uBox.xy) * uBox.zw).r;', HALOS = '\nuniform sampler2D tHalo; uniform vec3 uHalo; uniform vec4 uBox;';      // 灯带两侧的顶被灯罩漫出来的光托亮：顶灯自己照不到顶，不补这一层，夜里灯带像贴在一块暗板上
  const MIRROR = (k0, k1) => `{ vec3 I = normalize(vR - cameraPosition), Q = vec3(I.x, -I.y, I.z); float fr = ${f(k0)} + ${f(k1)} * pow(1.0 - clamp(-I.y, 0.0, 1.0), 4.0); vec3 add = vec3(0.0);
    for (int i = 0; i < 6; i++) { if (uLen[i] <= 0.0) break; vec2 n = vec2(-uPane[i].w, uPane[i].z); float v = -dot(Q.xz, n); if (v < 0.01) continue; float t = dot(vR.xz - uPane[i].xy, n) / v; vec3 q = vR + Q * t; float s = dot(q.xz - uPane[i].xy, uPane[i].zw), b = 0.03 + 0.06 * t, m = abs(fract(s / uPitch[i] + 0.5) - 0.5) * uPitch[i];
      add += smoothstep(-b, b, s) * smoothstep(-b, b, uLen[i] - s) * smoothstep(0.1 - b, 0.1 + b, q.y) * (1.0 - smoothstep(uH - 0.2 - b, uH - 0.2 + b, q.y)) * mix(uSkyLo, uSkyHi, smoothstep(0.1, 2.6, q.y)) * (1.0 - 0.7 * (1.0 - smoothstep(0.03, 0.03 + b, m)) * 0.06 / (0.03 + b)); }
    reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * 0.35 + add * fr * ao; }`;                                      // 地面映出窗的亮影：按真实的窗求交，走动时会跟着变
  const skin = (name, p, o) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...p }); m.name = 'room-' + name;
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, U); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vR, vN0;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = position; vN0 = normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + HEAD + (o.head ?? '')).replace('#include <color_fragment>', `#include <color_fragment>\n{ ${o.body ?? ''} }`).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.norm ?? ''}`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emit ?? ''}`).replace('#include <aomap_fragment>', `#include <aomap_fragment>\n{ ${o.light ?? ''} }`);
    };
    m.customProgramCacheKey = () => m.name; return W.airy(m);
  };
  const M = {
    carpet: skin('carpet', { roughness: 1 }, { light: EDGE, body: `
      vec2 q = vR.xz / 0.5, id = floor(q), e = min(q - id, 1.0 - q + id) * 0.5, w = fwidth(vR.xz); float h = h1(id), odd = mod(id.x + id.y, 2.0), px = max(w.x, w.y);
      vec2 uv = odd > 0.5 ? vR.xz : vR.zx, g = uv / 0.25; vec3 p = textureGrad(tPile, g + h * 3.7, dFdx(vR.xz / 0.25), dFdy(vR.xz / 0.25)).rgb;
      vec3 tone = h < 0.42 ? vec3(1.0) : h < 0.76 ? vec3(0.965, 0.97, 0.985) : vec3(1.03, 1.03, 1.015);
      diffuseColor.rgb *= tone * (0.62 + 0.62 * p) * (0.985 + 0.03 * odd) * (1.0 - 0.34 * seam(min(e.x, e.y), 0.0011, px));` }),
    wood: skin('wood', { roughness: 0.5 }, { light: EDGE + MIRROR(0.022, 0.5), body: `
      vec2 q = uAlong > 0.5 ? vR.xz : vR.zx, w = fwidth(q); float row = floor(q.y / 0.15), off = h1(vec2(row, 3.0)) * 1.4, col = floor((q.x + off) / 1.4), h = h1(vec2(row, col + 5.0)), j = h1(vec2(col, row + 9.0));
      vec2 uv = q / vec2(1.5, 0.62), e = vec2(q.x + off - col * 1.4, q.y - row * 0.15); e = min(e, vec2(1.4, 0.15) - e);
      vec3 t = textureGrad(tOak, uv + vec2(h * 7.3, j * 5.1), dFdx(uv), dFdy(uv)).rgb; diffuseColor.rgb *= mix(vec3(1.0), t, 0.95) * mix(vec3(0.92, 0.905, 0.885), vec3(1.03, 1.035, 1.045), h) * (1.0 - 0.5 * max(seam(e.y, 0.0009, w.y), seam(e.x, 0.0008, w.x)));` }),
    stone: skin('stone', { roughness: 0.32 }, { light: EDGE + MIRROR(0.035, 0.62), body: `
      vec2 q = (vR.xz - uGrid) / vec2(1.2, 0.6), id = floor(q), e = min(q - id, 1.0 - q + id) * vec2(1.2, 0.6), uv = vR.xz / 2.2, w = fwidth(vR.xz); float h = h1(id + 4.0);
      vec3 t = textureGrad(tStone, uv + vec2(h * 5.0, h1(id.yx) * 3.0), dFdx(uv), dFdy(uv)).rgb; diffuseColor.rgb *= t * (0.965 + 0.05 * h) * (1.0 - 0.3 * max(seam(e.x, 0.0012, w.x), seam(e.y, 0.0012, w.y)));` }),
    terrazzo: skin('terrazzo', { roughness: 0.34 }, { head: '\nuniform sampler2D tTerra;', light: EDGE + MIRROR(0.03, 0.55), body: `
      vec2 w = fwidth(vR.xz), q = (vR.xz - uGrid) / 2.4, id = floor(q), e = min(q - id, 1.0 - q + id) * 2.4; float h = h1(id + 6.0);
      vec3 t = textureGrad(tTerra, (h > 0.5 ? vR.xz : vR.zx) + vec2(h, h1(id.yx + 2.0)) * 7.0, dFdx(vR.xz), dFdy(vR.xz)).rgb; diffuseColor.rgb = mix(t * vec3(0.95, 0.935, 0.91) * (0.985 + 0.03 * h), vec3(0.55, 0.50, 0.42), 0.8 * seam(min(e.x, e.y), 0.0016, max(w.x, w.y)));` }),       // 水磨石：石子画在一米见方的图上，2.4 米一格、每格错开取，看不出重复；格子之间压细铜条
    smooth: skin('smooth', { roughness: 0.95 }, { head: HALOS, light: EDGE + HALO }),
    ceil: skin('ceil', { roughness: 0.95 }, { head: HALOS, light: EDGE + HALO, body: bare ? `
      vec2 q = (vR.xz - uGrid) / vec2(1.2, 2.4), id = floor(q), e = min(q - id, 1.0 - q + id) * vec2(1.2, 2.4), w = fwidth(vR.xz); float h = h1(id + 2.0); vec3 t = texture2D(tStone, vR.xz / 2.9).rgb;
      diffuseColor.rgb *= (0.97 + 0.05 * h) * mix(vec3(1.0), t, 0.3) * (1.0 - 0.2 * max(seam(e.x, 0.002, w.x), seam(e.y, 0.002, w.y))) * (1.0 - 0.2 * (1.0 - smoothstep(0.011, 0.011 + max(w.x, w.y), length(e - vec2(0.3, 0.6)))));` : `
      vec2 q = (vR.xz - uGrid) / 0.6, id = floor(q), e = min(q - id, 1.0 - q + id) * 0.6, w = fwidth(vR.xz); float d = min(e.x, e.y), px = max(w.x, w.y), bar = 1.0 - smoothstep(0.0075, 0.0075 + px, d); vec2 g = vR.xz / 0.6;
      vec3 t = textureGrad(tMin, (h1(id) > 0.5 ? g : g.yx) + h1(id + 7.0) * 3.0, dFdx(g), dFdy(g)).rgb; diffuseColor.rgb *= mix(t * (0.975 + 0.03 * h1(id + 3.0)), vec3(1.03), bar) * (1.0 - 0.42 * seam(abs(d - 0.0098), 0.0021, px));` }),   // 龙骨面 15 毫米，两边各一条细影
    paint: skin('paint', { roughness: 0.9 }, { light: 'float s = 1.0 - abs(vN0.y); reflectedLight.indirectDiffuse *= 1.0 - s * (0.2 * exp(-max(vR.y, 0.0) / 0.16) + 0.16 * exp(-max(uH - vR.y, 0.0) / 0.22));' }),
    slab: skin('slab', { roughness: 0.55 }, { head: '\nuniform sampler2D tLime;', body: 'vec3 a = abs(vN0); vec2 q = a.x > a.z ? vR.zy : vR.xy; float id = floor(vColor.g * 2000.0 + 0.5); diffuseColor.rgb *= texture2D(tLime, q / 1.8 + vec2(h1(vec2(id, 1.0)), h1(vec2(id, 5.0))) * 3.0).rgb;', light: 'reflectedLight.indirectDiffuse *= 1.0 - 0.2 * exp(-max(vR.y, 0.0) / 0.14);' }),
    slat: skin('slat', { roughness: 0.6, map: oakMap }, { head: '\n#define airNear() 1.0\nuniform float uPix; float gFar; vec3 gN;', body: `
      vec3 I = normalize(cameraPosition - vR); bool back = vMapUv.x > 15.5, side = !back && vMapUv.x > 7.5; gN = side ? vec3(-vN0.z, 0.0, vN0.x) : vN0; if (dot(gN, I) < 0.0) gN = -gN; float s = dot(vR.xz, vec2(gN.z, -gN.x));
      float px = uPix * distance(cameraPosition, vR), c = dot(gN, I) / max(length(I.xz), 1e-3), sn = sqrt(max(1.0 - c * c, 0.0)), seen = back ? max(0.025 * c - 0.04 * sn, 0.0) : side ? min(0.04 * sn, 0.025 * c) : 0.03 * c;
      gFar = 1.0 - smoothstep(1.5, 4.0, 0.055 * c / px) * smoothstep(0.5, 1.9, seen / px);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.545, 0.385, 0.25) * (1.0 + 0.035 * cos(s * 16.3) + 0.03 * cos(s * 26.9 + 1.0)), gFar);`, norm: 'normal = normalize(mix(normal, normalize((viewMatrix * vec4(gN, 0.0)).xyz), gFar));', light: 'reflectedLight.indirectDiffuse *= 1.0 - 0.2 * exp(-max(vR.y, 0.0) / 0.12);', emit: 'totalEmissiveRadiance += diffuseColor.rgb * uWash * (exp(-max(uH - 0.1 - vR.y, 0.0) / 0.34) + 0.5 * exp(-max(vR.y - 0.1, 0.0) / 0.2));' }),    // 藏在格栅上下两头的灯带：只画它照出来的光。条子比接触阴影的格子还细，会叠出水波纹，所以这里不用那一层。一根条子在屏幕上不到四个像素时，连颜色带朝向一起淡成整面的平均色，只留很淡的竖纹；缝里只露出一线的背板和侧面也一样，免得断成一串点
    hall: skin('hall', { roughness: 0.8 }, { head: '\n#define airUnder() 0.0\n#define airNear() 1.0', light: 'float s = 1.0 - abs(vN0.y); reflectedLight.directDiffuse = reflectedLight.directSpecular = vec3(0.0); reflectedLight.indirectDiffuse *= 1.12 * (1.0 - s * (0.28 * exp(-max(vR.y, 0.0) / 0.12) + 0.1 * smoothstep(1.6, 0.0, vR.y))) * (vN0.y > 0.5 ? 0.86 : 1.0);' }),        // 门外那一小段：不在屋里的高度图和接触阴影范围内，查了反而一块块发灰；太阳也照不到这儿
    frost: W.airy(new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 1, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide })),
    lamp: new THREE.MeshBasicMaterial({ vertexColors: true }), warm: new THREE.MeshBasicMaterial({ vertexColors: true }), dim: new THREE.MeshBasicMaterial({ vertexColors: true }),
  };
  M.lamp.name = M.warm.name = M.dim.name = 'glow'; M.frost.name = 'frost';
  const P = { m: M.paint }, SAT = { m: 'satin' };

  // ================================================================ 工具
  const wall = (w, fn) => k.at(w.a[0], 0, w.a[1], w.ry, fn);                 // 墙的坐标系：x 从 a 走到 b，z 朝屋里
  const quads = (list, o) => { const p = []; for (const [a, b, c, d] of list) p.push(...a, ...b, ...c, ...a, ...c, ...d); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return g; };
  // 离墙 z 的那条线在墙角处该切到哪：同类墙斜接，不同类就顶到对面的墙皮
  const cut = (w, e, z) => { const q = near(w, e), a = q.nx * w.ux + q.nz * w.uz, b = q.nx * w.nx + q.nz * w.nz, at = e ? w.len : 0; return Math.abs(a) < 0.02 ? at : isGlass(q) === isGlass(w) ? at + z * a / (1 + b) : at - z * b / a; };
  // 沿墙拉一根型材：prof 是截面 [离墙多远, 高] 一圈（凸的），两头自动接好墙角；s0、s1 给了就平切
  const sweep = (w, prof, c, o = {}) => {
    let a = 0; prof.forEach((p, i) => { const q = prof[(i + 1) % prof.length]; a += p[0] * q[1] - q[0] * p[1]; }); if (a < 0) prof = [...prof].reverse();
    const pt = (e, [z, y]) => [(e ? o.s1 : o.s0) ?? cut(w, e, z), y, z], list = prof.map((p, i) => { const q = prof[(i + 1) % prof.length]; return [pt(0, p), pt(1, p), pt(1, q), pt(0, q)]; });
    for (let i = 1; i < prof.length - 1; i += 2) { const [p, q, r] = [prof[i], prof[i + 1], prof[i + 2] ?? prof[i + 1]]; list.push([pt(0, prof[0]), pt(0, p), pt(0, q), pt(0, r)], [pt(1, r), pt(1, q), pt(1, p), pt(1, prof[0])]); }
    k.put(quads(list), c, 0, 0, 0, { grain: 'x', ...o });
  };
  const rect = (z0, z1, y0, y1) => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]];
  const flat = (pts, y, c, m, down) => { const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], down ? p[1] : -p[1])))).rotateX(down ? HALF : -HALF); k.put(g, c, 0, y, 0, { m }); };
  const solid = (a, b, d = 0.1) => W.solids.push({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, ry: Math.atan2(-(b[1] - a[1]), b[0] - a[0]), w: Math.hypot(b[0] - a[0], b[1] - a[1]), d });
  const clip = pts => { for (const w of walls) { const d = p => (p[0] - w.a[0]) * w.nx + (p[1] - w.a[1]) * w.nz, out = []; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], a = d(p), b = d(q); if (a >= 0) out.push(p); if (a * b < 0) { const t = a / (a - b); out.push([lerp(p[0], q[0], t), lerp(p[1], q[1], t)]); } }); pts = out; } return pts; };       // 屋子是凸的，把伸出墙外的地面裁掉
  const onWall = o => { let best = null; for (const w of walls) { const s = (o.x - w.a[0]) * w.ux + (o.z - w.a[1]) * w.uz, d = (o.x - w.a[0]) * w.nx + (o.z - w.a[1]) * w.nz; if (!isGlass(w) && s > 0 && s < w.len && d < 0.4 && (!best || d < best.d)) best = { w, s, d }; } return best; };

  // ================================================================ 地面
  const LV = L.levels, zones = L.floor.zones.map(z => ({ kind: z.kind, pts: clip(zonePts(z)) })).filter(z => z.pts.length > 2);
  const rise = (x, z, but) => { let y = 0; for (const l of LV) if (l !== but && inPoly(l.pts, x, z)) y = l.y; return y; };
  // 一圈边走一遍，按外侧是什么分成段：tell 给出每一小段的种类，相同又在一条直线上的并起来
  const trace = (pts, tell, use) => {
    let s = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s += p[0] * q[1] - q[0] * p[1]; }); const sg = s > 0 ? 1 : -1;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < 1e-4) return; const ux = (q[0] - p[0]) / len, uz = (q[1] - p[1]) / len, ox = uz * sg, oz = -ux * sg, n = Math.max(1, Math.ceil(len / 0.12));
      let from = 0, was; for (let j = 0; j <= n; j++) { const t = (j + 0.5) / n * len, now = j < n ? tell(p[0] + ux * t, p[1] + uz * t, ox, oz) : undefined; if (j && now !== was) { if (was) use(was, [p[0] + ux * from, p[1] + uz * from], [p[0] + ux * j / n * len, p[1] + uz * j / n * len], ox, oz); from = j / n * len; } was = now; }
    });
  };
  const edges = l => { const out = []; trace(l.pts, (x, z, ox, oz) => { const a = x + ox * 0.03, b = z + oz * 0.03; if (!L.inside(a, b, 0.02)) return; const y = rise(a, b); return y < l.y - 0.02 ? 'y' + y : undefined; }, (t, a, b, ox, oz) => out.push({ y: Number(t.slice(1)), a, b, ox, oz }));
    for (const e of out) for (const [m, p, q] of [['ma', 'a', 'b'], ['mb', 'b', 'a']]) { const n = out.find(o => o !== e && Math.hypot(o[q][0] - e[p][0], o[q][1] - e[p][1]) < 0.01), d = n ? 1 + n.ox * e.ox + n.oz * e.oz : 2; e[m] = !n || d < 0.25 ? [e.ox, e.oz, !n] : [(e.ox + n.ox) / d, (e.oz + n.oz) / d]; } return out; };        // ma、mb：两头的斜接方向，收口条在转角才对得上
  // 数据里没写踏步就自己补：每级台沿的两头各垫半级，离座位近的不垫
  if (LV.length && !LV.some(l => edges(l).some(e => l.y - e.y < 0.14))) for (const l of [...LV]) {
    const run = edges(l).filter(e => l.y - e.y > 0.14 && Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) < 1.2); if (!run.length) continue;
    for (const side of [run, [...run].reverse()]) { let len = 0; const take = []; for (const e of side) { if (len > 1.05) break; take.push(e); len += Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]); }
      if (side !== run) take.reverse(); const inner = [take[0].a, ...take.map(e => e.b)], outer = [...take.map(e => [e.a[0] + e.ox * 0.3, e.a[1] + e.oz * 0.3]), [take.at(-1).b[0] + take.at(-1).ox * 0.3, take.at(-1).b[1] + take.at(-1).oz * 0.3]];
      if (outer.some(p => L.desks.some(t => Math.hypot(t.seat.x - p[0], t.seat.z - p[1]) < 0.62 || Math.hypot(t.x - p[0], t.z - p[1]) < 0.7))) continue; LV.splice(LV.indexOf(l), 0, { y: l.y - 0.1, c: 'wood', pts: [...outer, ...inner.reverse()] }); }
  }
  flat(outline, 0, FLOOR.carpet[1], M.carpet); k.slab(outline, 0.2, '#8C8A88', -0.21);
  zones.forEach((z, i) => { const [m, c] = FLOOR[z.kind] ?? FLOOR.carpet; flat(z.pts, 0.0016 * (i + 1), c, M[m]); });
  const kindAt = (x, z) => { let q = 'carpet'; for (const s of zones) if (inPoly(s.pts, x, z)) q = s.kind; return q; };
  const bead = (a, b, y, w, h, c, o) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); k.box(l + 0.003, h, w, c, (a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2, { ry: Math.atan2(-(b[1] - a[1]), b[0] - a[0]), r: 0, ...o }); };
  zones.forEach((z, i) => trace(z.pts, (x, q, ox, oz) => (L.inside(x + ox * 0.02, q + oz * 0.02, 0.01) && kindAt(x - ox * 0.02, q - oz * 0.02) === z.kind && zones.slice(i + 1).every(s => !inPoly(s.pts, x, q)) && kindAt(x + ox * 0.02, q + oz * 0.02) !== z.kind && !rise(x, q) ? 'x' : undefined), (_, a, b) => bead(a, b, 0.003 + 0.0016 * i, 0.01, 0.008, C.steel, { m: 'steel' })));       // 两种地面交接处压一条 10 毫米的金属收边
  for (const l of LV) {
    const [m, c] = FLOOR[l.c ?? 'carpet'] ?? FLOOR.carpet, wood = m === 'wood'; flat(clip(l.pts), l.y, c, M[m]);
    for (const e of edges(l)) {
      const at = (end, d, y) => { const p = e[end], m = e['m' + end]; return [p[0] + m[0] * d, y, p[1] + m[1] * d]; }, full = l.y - e.y > 0.14, turn = (e.b[0] - e.a[0]) * e.oz - (e.b[1] - e.a[1]) * e.ox > 0;
      const strip = (prof, c, o) => { const list = prof.slice(1).map((p, i) => { const q = prof[i]; return turn ? [at('a', ...q), at('a', ...p), at('b', ...p), at('b', ...q)] : [at('b', ...q), at('b', ...p), at('a', ...p), at('a', ...q)]; }); for (const end of ['a', 'b']) if (o.cap && e['m' + end][2]) for (let i = 1; i < prof.length; i++) { const t = [at(end, 0, l.y), at(end, ...prof[i - 1]), at(end, ...prof[i])]; list.push([...t, t[2]], [t[0], t[2], t[1], t[1]]); } k.put(quads(list), c, 0, 0, 0, { grain: 'x', ...o }); };
      const y = l.y, brass = wood ? '#8E7159' : '#AEB4BD'; strip([[0, y], [0, e.y]], wood ? '#D2B498' : '#DBC6AC', { m: 'oak' });
      strip([[-0.04, y + 0.001], [-0.037, y + 0.004], [0.006, y + 0.004], [0.009, y + 0.001], [0.009, y - 0.021], [0, y - 0.021]], brass, { ...SAT, cap: true }); for (const d of [-0.031, -0.021, -0.011]) strip([[d - 0.002, y + 0.0047], [d + 0.002, y + 0.0047]], wood ? '#5E4A3A' : '#7D848F', {});       // 踏步收口条：一根角铝包住台沿，上面三道防滑槽
      if (full) { strip([[0.004, y - 0.0215], [0.004, y - 0.029]], '#FFE2B0', { m: M.warm }); strip([[0.005, e.y + 0.013], [0.005, e.y]], '#B9B6B0', {}); }
    }
  }

  // ================================================================ 墙
  const gate = onWall(I.door), hatch = onWall(I.crewDoor), lift = onWall(I.lift);
  const holes = w => [[gate, I.door], [hatch, I.crewDoor]].filter(([g]) => g?.w === w).map(([g, o]) => [g.s - o.w / 2, g.s + o.w / 2, o.h]).sort((a, b) => a[0] - b[0]);
  const parts = (w, x0, x1) => { const out = []; let x = x0; for (const [a, b, h] of holes(w)) { out.push([x, a, 0, H]); out.push([a, b, h, H]); x = b; } out.push([x, x1, 0, H]); return out.filter(r => r[1] - r[0] > 0.01); };
  const grate = (x0, x1, y0, y1) => {                                       // 木格栅：条 30×40、隔 25，前脸在 z=0；背面看不见，不做
    const n = Math.max(1, Math.round((x1 - x0) / 0.055)), s = (x1 - x0) / n, b = 0.03, d = 0.04, a = y0 ? y0 : 0.1, t = y1 - (y1 > H - 0.01 ? 0.1 : 0);
    const lay = (g, f) => { const p = g.attributes.position, uv = new Float32Array(p.count * 2); for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getY(i) / 1.7 + f(i); uv[i * 2 + 1] = (p.getX(i) + p.getZ(i)) / 0.6; } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g; };       // 贴图坐标的整数部分顺便记着是正面、侧面还是背板
    const g = lay(quads([[[-b / 2, a, 0], [b / 2, a, 0], [b / 2, t, 0], [-b / 2, t, 0]], [[-b / 2, a, -d], [-b / 2, a, 0], [-b / 2, t, 0], [-b / 2, t, -d]], [[b / 2, a, 0], [b / 2, a, -d], [b / 2, t, -d], [b / 2, t, 0]]]), i => (i < 6 ? 0 : 8));
    k.put(lay(quads([[[x0, y0, -d], [x1, y0, -d], [x1, y1, -d], [x0, y1, -d]]]), () => 16), C.back, 0, 0, 0, { m: M.slat }); const q = rng(n + 5), tone = ['#DFC2A3', '#E4CAAD', '#D9BA99', '#E8D1B6'];
    const uv = g.attributes.uv, raw = uv.array.slice(); for (let i = 0; i < n; i++) { const a = q(), b = q(); for (let j = 0; j < uv.count; j++) uv.setXY(j, raw[j * 2] + a, raw[j * 2 + 1] + b); k.put(g, tone[q() * 4 | 0], x0 + (i + 0.5) * s, 0, 0, { m: M.slat }); }
    if (!y0) k.box(x1 - x0, 0.08, 0.02, '#86705D', (x0 + x1) / 2, 0.04, -0.03, { m: 'oak', r: 0 }); if (y1 > H - 0.01) { k.box(x1 - x0, 0.022, 0.05, C.oak2, (x0 + x1) / 2, H - 0.092, -0.02, { m: 'oak', r: 0.002 }); k.box(x1 - x0, 0.08, 0.02, '#FFF6E6', (x0 + x1) / 2, H - 0.04, -0.03, { r: 0 }); }
  };
  const blocks = (r, bw, bh, fn) => { const nx = Math.max(1, Math.round((r[1] - r[0]) / bw)), ny = Math.max(1, Math.round((r[3] - r[2]) / bh)), w = (r[1] - r[0]) / nx, h = (r[3] - r[2]) / ny; span(nx, i => span(ny, j => fn(r[0] + (i + 0.5) * w, r[2] + (j + 0.5) * h, w, h, i, j))); };
  const DEEP = { slat: 0.04, stone: 0.022, panel: 0.03 }, BASE = { dark: '#4F5E7A', slat: C.back, stone: '#94897A', panel: '#C9BCA6' }, tint = nz => (Math.abs(nz) > 0.7 ? C.paint : C.side), h01 = v => { const s = Math.sin(v * 12.9898 + 4.1) * 43758.5453; return s - Math.floor(s); };
  const clad = (kind, r) => {                                               // 墙的面层，前脸在 z=0；外墙和屋中屋的实墙共用
    if (kind === 'slat') grate(...r);
    if (kind === 'stone') blocks(r, 0.9, 1.6, (x, y, bw, bh, i, j) => { k.box(bw, bh, 0.022, new THREE.Color('#EEE7DB').lerp(new THREE.Color('#E5DCCE'), h01(i * 7 + j * 3 + r[0])), x, y, -0.011, { m: M.slab, r: 0 }); if (i) k.box(0.005, bh, 0.002, '#8C8172', x - bw / 2, y, 0, { r: 0 }); if (j) k.box(bw, 0.005, 0.002, '#8C8172', x, y - bh / 2, 0, { r: 0 }); });      // 缝直接画成一道细影，斜着看也不会亮出侧边
    if (kind === 'panel') { blocks(r[2] ? r : [r[0], r[1], 0.1, r[3] - 0.02], 0.75, 0.98, (x, y, bw, bh, i, j) => k.box(bw - 0.006, bh - 0.006, 0.034, ['#E9DFCF', '#E5DAC8', '#ECE3D4'][(i * 2 + j) % 3], x, y, -0.013, { m: 'cloth', r: 0.012, seg: 2 })); if (!r[2]) k.box(r[1] - r[0], 0.09, 0.03, C.oak2, (r[0] + r[1]) / 2, 0.045, -0.012, { m: 'oak', r: 0.002 }); }
  };
  for (const w of walls) if (!isGlass(w)) wall(w, () => {
    const back = DEEP[w.kind] ?? 0, ext = e => { const q = near(w, e); return Math.abs(q.nx * w.ux + q.nz * w.uz) < 0.02 ? 0 : isGlass(q) ? 0.06 : 0.2; }, col = BASE[w.kind] ?? tint(w.nz), deep = back ? back + 0.004 : 0;                 // 墙芯比面层的背板再退 4 毫米，两层贴在一个面上会闪
    for (const [a, b, y0, y1] of parts(w, -ext(0), w.len + ext(1))) k.box(b - a, y1 - y0 + 0.1, 0.18 - deep, col, (a + b) / 2, (y0 + y1 + 0.1) / 2, -deep - (0.18 - deep) / 2, { ...P, r: 0, cast: true });
    if (back) for (const y of [-0.01, H + 0.01]) k.box(w.len, 0.02, back + 0.02, col, w.len / 2, y, -back / 2, { ...P, r: 0 });      // 面层比墙线缩进去一点，上下把缝补严
    for (const r of parts(w, 0, w.len)) clad(w.kind, r);
    const gaps = holes(w).map(h => [h[0] - 0.055, h[1] + 0.055]); if (lift?.w === w) gaps.push([lift.s - I.lift.w / 2, lift.s + I.lift.w / 2]); gaps.sort((a, b) => a[0] - b[0]);
    if (!['slat', 'stone', 'panel'].includes(w.kind)) { let s0; const c = w.kind === 'dark' ? '#3E4B66' : C.trim, pr = [[0, 0], [0.012, 0], [0.012, 0.074], [0.006, 0.08], [0, 0.08]]; for (const g of [...gaps, null]) { if (!g || g[0] > (s0 ?? 0) + 0.02) sweep(w, pr, c, { ...SAT, s0, s1: g?.[0] }); s0 = g?.[1]; } }
    if (!bare) sweep(w, rect(0, 0.022, H - 0.01, H), C.white, SAT);          // 吊顶和墙交接的收边角，下面留一道阴角缝
    if (w.kind !== 'slat') { const d = w.kind === 'panel' ? 0.006 : 0.0015; sweep(w, rect(0, d, H - (bare ? 0.014 : 0.022), H - (bare ? 0 : 0.01)), C.gap, {}); }
  });

  // ================================================================ 吊顶
  flat(outline, H, bare ? '#D9D5CD' : '#E6E4DE', M.ceil, true); k.slab(outline, 0.1, C.white, H + 0.02, { cast: true });
  // layout.ceiling.flat：一圈平面点，圈里是无缝的白色石膏平顶，比方格低 4 毫米；边上一道白收口，外侧留一线影子。贴着墙的边不用收
  const smooth = L.ceiling.flat ? clip(L.ceiling.flat) : null, rim = [];
  if (smooth) { flat(smooth, H - 0.004, '#EAE8E3', M.smooth, true); trace(smooth, (x, z, ox, oz) => (L.inside(x + ox * 0.05, z + oz * 0.05, 0.02) ? 'x' : undefined), (_, a, b, ox, oz) => { const o = d => [[a[0] + ox * d, a[1] + oz * d], [b[0] + ox * d, b[1] + oz * d]]; rim.push({ x0: a[0], z0: a[1], x1: b[0], z1: b[1], len: Math.hypot(b[0] - a[0], b[1] - a[1]) }); bead(...o(0.014), H - 0.007, 0.03, 0.014, C.white, SAT); bead(...o(0.033), H - 0.001, 0.008, 0.004, C.gap); }); }
  const wire = (x, y0, y1, z, r = 0.0016, c = '#8E959F') => k.cyl(r, r, y1 - y0, c, x, (y0 + y1) / 2, z, { m: 'steel', n: 5, open: true });
  for (const l of lines) k.at(l.x, 0, l.z, l.ry, () => {
    const n = Math.max(1, Math.round(l.len / 1.5));
    if (l.y && l.y < H - 0.15) {                                             // 吊下来的线形灯：灯体、发光面、吊索、吸顶盘
      const y = l.y + 0.035; k.box(0.055, 0.07, l.len, '#F3F4F6', 0, y, 0, { m: 'satin', r: 0.005, cast: true }); k.box(0.041, 0.004, l.len - 0.02, '#FFFDF8', 0, l.y + 0.001, 0, { m: M.lamp, r: 0 }); k.box(0.03, 0.003, l.len - 0.06, '#FFF4E0', 0, y + 0.036, 0, { m: M.dim, r: 0 }); for (const s of [-1, 1]) k.box(0.057, 0.072, 0.006, '#D9DDE3', 0, y, s * l.len / 2, { m: 'satin', r: 0.002 });
      for (let i = 0; i <= n; i++) { const z = lerp(-l.len / 2 + 0.12, l.len / 2 - 0.12, i / n); wire(0, y + 0.03, H, z); k.cyl(0.005, 0.007, 0.025, C.steel, 0, y + 0.045, z, { m: 'steel', n: 8 }); k.cyl(0.03, 0.03, 0.018, '#F3F4F6', 0, H - 0.009, z, { ...SAT, n: 16 }); if (i && i < n) k.box(0.0565, 0.0715, 0.002, '#BFC5CE', 0, y, z + 0.4, { ...SAT, r: 0 }); }
      k.cyl(0.0028, 0.0028, H - y - 0.03, '#F3F4F6', 0.012, (H + y + 0.03) / 2, -l.len / 2 + 0.12, { n: 5, open: true });
    } else {                                                                // 嵌在吊顶里的灯带：细边框、乳白灯罩、一米半一个接缝
      const y = H - (bare ? 0.05 : 0); if (bare) k.box(0.085, 0.05, l.len + 0.01, '#F3F4F6', 0, H - 0.025, 0, { ...SAT, r: 0.004 }); else k.box(0.1, 0.012, l.len + 0.02, '#F1F0EC', 0, H - 0.003, 0, { ...SAT, r: 0.002 });
      k.box(0.074, 0.006, l.len - 0.006, '#FFFDF8', 0, y - (bare ? 0.001 : 0.0085), 0, { m: M.lamp, r: 0 }); for (let i = 1; i < n; i++) k.box(0.075, 0.003, 0.003, '#D9D6CE', 0, y - (bare ? 0.004 : 0.0115), lerp(-l.len / 2, l.len / 2, i / n), { r: 0 });
    }
  });
  // 总管头顶的环形吊灯：细铝圈夹着一圈朝里的光，三根钢索收到一个吸顶盘。半径很大的环当成嵌在顶上的弧形灯带
  for (const o of L.ceiling.rings) {
    if (o.r > 1.6) { const n = Math.round(o.r * 24); span(n, i => { const a0 = i / n * PI * 2, a1 = (i + 1) / n * PI * 2, m = (a0 + a1) / 2; if (L.inside(o.x + Math.sin(m) * o.r, o.z + Math.cos(m) * o.r, 0.7)) k.box(o.r * (a1 - a0) + 0.004, 0.006, 0.07, '#FFFDF8', o.x + Math.sin(m) * o.r, H - 0.006, o.z + Math.cos(m) * o.r, { ry: m, m: M.lamp, r: 0 }); }); continue; }
    const y = o.y ?? H - 0.65, r = o.r, t = 0.016, h = 0.046, q = { m: 'metal', n: 112 }, c = '#D3BF9C';
    k.at(o.x, y, o.z, 0, () => {
      const lip = 0.006, G = { ...q, cast: true }; k.lathe([[r, 0.002], [r, h - 0.002]], c, 0, 0, 0, G); k.lathe([[r - 0.002, 0], [r, 0.002]], c, 0, 0, 0, q); k.lathe([[r, h - 0.002], [r - 0.002, h]], c, 0, 0, 0, q);
      k.lathe([[r - 0.002, h], [r - t, h]], c, 0, 0, 0, q); k.lathe([[r - t, 0], [r - 0.002, 0]], c, 0, 0, 0, q); k.lathe([[r - t, lip], [r - t, 0]], c, 0, 0, 0, q); k.lathe([[r - t, h], [r - t, h - lip]], c, 0, 0, 0, q);
      k.lathe([[r - t + 0.003, h - lip], [r - t + 0.0015, h / 2], [r - t + 0.003, lip]], '#FFF1D8', 0, 0, 0, { m: M.warm, n: 112 });
      const top = H - y; k.lathe([[0, -0.034], [0.012, -0.034], [0.016, -0.026], [0.07, -0.02], [0.078, -0.014], [0.078, 0]], c, 0, top, 0, { m: 'metal', n: 40 });
      span(3, i => { const a = i * PI * 2 / 3 + 0.4, s = Math.sin(a), e = Math.cos(a), p = V(s * (r - t / 2), h + 0.012, e * (r - t / 2)), u = V(s * 0.05, top - 0.018, e * 0.05), d = u.clone().sub(p), m = p.clone().add(u).multiplyScalar(0.5); k.put(new THREE.CylinderGeometry(0.0013, 0.0013, d.length(), 5, 1, true).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())), '#D9DCE0', m.x, m.y, m.z, { m: 'steel' }); k.cyl(0.0035, 0.006, 0.024, c, p.x, h + 0.01, p.z, { m: 'metal', n: 10 }); });
      const pw = new THREE.CatmullRomCurve3([V(0.02, top - 0.02, 0.03), V(0.16 * r, top * 0.72 + h * 0.28, 0.2 * r), V(Math.sin(0.4) * (r - t / 2) * 0.99, h, Math.cos(0.4) * (r - t / 2) * 0.99)]); k.put(new THREE.TubeGeometry(pw, 16, 0.0019, 5), '#EFE9DD');
    });
  }
  // 顶上的设备都落在 600 格子的正中；taken 记着已经占了的格子。平顶上只放圆的小件，600 见方的风口和检修口留在方格里
  const plates = [], taken = [], pipes = [], side = z => [['n', [z.x0, z.z0], [z.x1, z.z0]], ['e', [z.x1, z.z0], [z.x1, z.z1]], ['s', [z.x1, z.z1], [z.x0, z.z1]], ['w', [z.x0, z.z1], [z.x0, z.z0]]].filter(s => z[s[0]]), segs = L.rooms.flatMap(z => side(z).map(s => ({ x0: s[1][0], z0: s[1][1], x1: s[2][0], z1: s[2][1], len: Math.hypot(s[2][0] - s[1][0], s[2][1] - s[1][1]) })));
  const openAt = (x, z, r) => L.inside(x, z, 0.75) && !(smooth && ((r > 0.25 && inPoly(smooth, x, z)) || rim.some(l => toLine(l, x, z) < r + 0.05))) && lines.every(l => toLine(l, x, z) > r + 0.1) && L.ceiling.rings.every(o => Math.abs(Math.hypot(x - o.x, z - o.z) - (o.r > 1.6 ? o.r : 0)) > r + 0.15) && L.columns.every(c => Math.max(Math.abs(x - c.x) - c.w / 2, Math.abs(z - c.z) - (c.d ?? c.w) / 2) > r) && segs.every(s => toLine(s, x, z) > r) && pipes.every(s => toLine(s, x, z) > r + s.r) && taken.every(t => Math.hypot(t[0] - x, t[1] - z) > r + t[2]);
  const cell = (x, z, r = 0.3) => { let best = null; const i0 = Math.floor((x - B.cx) / 0.6), j0 = Math.floor((z - B.cz) / 0.6); for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) { const a = B.cx + (i0 + i + 0.5) * 0.6, b = B.cz + (j0 + j + 0.5) * 0.6, d = Math.hypot(a - x, b - z); if ((!best || d < best.d) && openAt(a, b, r)) best = { x: a, z: b, d }; } if (best) taken.push([best.x, best.z, r * 0.9]); return best; };
  const spread = (n, off = 0) => Array.from({ length: n }, (_, i) => { const nx = Math.max(1, Math.round(Math.sqrt(n * B.w / B.d))), nz = Math.ceil(n / nx); return [B.x0 + ((i % nx) + 0.5 + off) / nx * B.w, B.z0 + (Math.floor(i / nx) + 0.5 + off * 0.6) / nz * B.d]; });
  const head = (x, y, z) => { k.cyl(0.032, 0.036, 0.005, C.white, x, y - 0.0025, z, { ...SAT, n: 16 }); k.cyl(0.008, 0.01, 0.02, '#E4E6E9', x, y - 0.014, z, { ...SAT, n: 8 }); k.cyl(0.0025, 0.0025, 0.012, '#D9532F', x, y - 0.029, z, { m: 'gloss', n: 6 }); k.cyl(0.012, 0.012, 0.0018, '#E4E6E9', x, y - 0.036, z, { ...SAT, n: 10 }); };
  for (const z of L.rooms) { const x0 = z.x0, w = z.x1 - z.x0, d = z.z1 - z.z0; if (lines.some(l => l.x > z.x0 && l.x < z.x1 && l.z > z.z0 && l.z < z.z1) || (z.h ?? H) < H - 0.05) continue; for (const s of [0.3, 0.7]) { const c = cell(w > d ? x0 + w * s : x0 + w / 2, w > d ? z.z0 + d / 2 : z.z0 + d * s, 0.32), t = bare ? 0.05 : 0.008; if (c) { plates.push(c); k.box(0.592, t, 0.592, '#F1F0EC', c.x, H - t / 2 + 0.002, c.z, { ...SAT, r: 0.003 }); k.box(0.555, 0.004, 0.555, '#FFFDF8', c.x, H - t, c.z, { m: M.lamp, r: 0 }); } } }     // 没有灯带经过的屋里，装两块平板灯
  if (!bare) {
    for (const [x, z] of spread(6, 0.1)) { const c = cell(x, z); if (!c) continue; k.at(c.x, H, c.z, 0, () => { k.box(0.594, 0.008, 0.594, C.white, 0, -0.002, 0, { ...SAT, r: 0.002 }); k.box(0.5, 0.002, 0.5, '#AEB2B8', 0, -0.0065, 0, { r: 0 }); const fin = []; span(4, i => { const a = 0.25 - i * 0.058, b = a - 0.042; for (const [c, s] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) { const p = (r, t, y) => [c * r - s * t, y, s * r + c * t]; fin.push([p(b, b, -0.007), p(b, -b, -0.007), p(a, -a, -0.016), p(a, a, -0.016)]); } }); k.put(quads(fin), C.white, 0, 0, 0, SAT); k.box(0.07, 0.004, 0.07, C.white, 0, -0.014, 0, { r: 0.001 }); }); }      // 方形散流器
    for (const [x, z] of spread(4, -0.12)) { const c = cell(x, z, 0.2); if (c) { k.cyl(0.1, 0.104, 0.006, C.white, c.x, H - 0.003, c.z, { ...SAT, n: 28 }); k.cyl(0.082, 0.082, 0.002, '#D5D6D6', c.x, H - 0.0068, c.z, { n: 28 }); } }                           // 喇叭
    for (const [x, z] of [[0.3, 0.32], [-0.34, -0.3]]) { const c = cell(B.cx + B.w * x, B.cz + B.d * z); if (c) k.at(c.x, H, c.z, 0, () => { for (const s of [-1, 1]) { k.box(0.47, 0.006, 0.012, '#F4F2EC', 0, -0.001, s * 0.229, { r: 0 }); k.box(0.012, 0.006, 0.446, '#F4F2EC', s * 0.229, -0.001, 0, { r: 0 }); k.box(0.446, 0.003, 0.004, '#8E8A82', 0, -0.0005, s * 0.221, { r: 0 }); k.box(0.004, 0.003, 0.438, '#8E8A82', s * 0.221, -0.0005, 0, { r: 0 }); k.cyl(0.009, 0.009, 0.003, '#B7BBC1', s * 0.12, -0.001, 0.195, { m: 'steel', n: 10 }); } }); }        // 检修口：细边框、一圈缝、两颗旋钮
    const nx = Math.round(B.w / 3), nz = Math.round(B.d / 3); span(nx, i => span(nz, j => { const c = cell(B.x0 + (i + 0.5) / nx * B.w, B.z0 + (j + 0.5) / nz * B.d, 0.08); if (c) head(c.x, H, c.z); }));
  } else services();
  for (const [x, z] of spread(3, 0.16)) { const c = cell(x, z, 0.12); if (c) { k.cyl(0.052, 0.056, 0.012, C.white, c.x, H - 0.006, c.z, { ...SAT, n: 24 }); k.cyl(0.03, 0.05, 0.024, C.white, c.x, H - 0.024, c.z, { ...SAT, n: 24 }); k.cyl(0.034, 0.034, 0.005, '#6B7280', c.x, H - 0.014, c.z, { n: 20 }); k.ball(0.0035, '#D9532F', c.x + 0.032, H - 0.028, c.z, { n: 6 }); } }        // 烟感
  for (const [x, z] of spread(4, 0.02)) { const c = cell(x, z, 0.12); if (c) { k.cyl(0.05, 0.053, 0.007, C.white, c.x, H - 0.0035, c.z, { ...SAT, n: 24 }); k.cyl(0.03, 0.038, 0.004, '#E8E6DF', c.x, H - 0.008, c.z, { m: 'gloss', n: 20 }); } }                                                             // 应急灯

  // 露明顶：主风管、桥架、消防管都顺着屋子的长边走，挑离灯最远的位置
  function services() {
    const longX = B.w > B.d, len = (longX ? B.w : B.d) - 0.5, half = (longX ? B.d : B.w) / 2, used = [], K = (fn) => k.at(B.cx, 0, B.cz, longX ? HALF : 0, fn);     // 局部 z 顺着长边
    const gapAt = u => { const x = longX ? B.cx : B.cx + u, z = longX ? B.cz - u : B.cz; return Math.min(...lines.map(l => { let d = 9; for (let i = -8; i <= 8; i++) d = Math.min(d, toLine(l, longX ? B.cx + i / 16 * len : x, longX ? z : B.cz + i / 16 * len)); return d; }), ...L.ceiling.rings.map(o => Math.abs(longX ? o.z - z : o.x - x) + 0.05), ...L.columns.map(c => (longX ? Math.abs(c.z - z) - (c.d ?? c.w) / 2 : Math.abs(c.x - x) - c.w / 2)), 9); };
    const lane = (w, want) => { let best = 0, bs = -9; for (let u = -half + 0.5; u <= half - 0.45; u += 0.05) { const g = Math.min(gapAt(u) - w, ...used.map(q => Math.abs(q[0] - u) - q[1] - w)), s = Math.min(g, 0.5) - Math.abs(u - want) * 0.08; if (s > bs) { bs = s; best = u; } } used.push([best, w]); return best; };
    const local = (x, z) => (longX ? [B.cz - z, x - B.cx] : [x - B.cx, z - B.cz]), world = (u, z) => (longX ? [B.cx + z, B.cz - u] : [B.cx + u, B.cz + z]), cuts = segs.map(s => [...local(s.x0, s.z0), ...local(s.x1, s.z1)]);
    const cross = (u, r) => cuts.filter(c => Math.abs(c[1] - c[3]) < 0.1 && u + r > Math.min(c[0], c[2]) && u - r < Math.max(c[0], c[2])).map(c => c[1]), across = (u0, u1, z) => cuts.some(c => Math.abs(c[0] - c[2]) < 0.1 && c[0] > Math.min(u0, u1) - 0.12 && c[0] < Math.max(u0, u1) + 0.12 && z > Math.min(c[1], c[3]) - 0.2 && z < Math.max(c[1], c[3]) + 0.2);      // 管线穿过哪道隔墙
    const run = (u, z0, z1, r) => { const [a, b] = world(u, z0), [c, d] = world(u, z1); pipes.push({ x0: a, z0: b, x1: c, z1: d, len: Math.hypot(c - a, d - b), r }); };
    const zinc = new THREE.MeshStandardMaterial({ vertexColors: true, color: '#FFFFFF', metalness: 0.12, roughness: 0.5, bumpMap: seamTex(), bumpScale: 1.4 }); zinc.name = 'zinc'; W.airy(zinc);
    const duct = (r, l, x, y, z) => { const g = new THREE.CylinderGeometry(r, r, l, 28, 1, true), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * l / 0.13 + uv.getX(i), 0); k.put(g, '#E9E8E4', x, y, z, { m: zinc, rx: HALF, cast: true }); };        // 喷成白的，和楼板一个颜色
    const r = 0.15, y = H - r - 0.05, ux = lane(r, half * 0.45), dl = len - 0.9;
    K(() => {
      duct(r, dl, ux, y, 0); run(ux, -dl / 2, dl / 2, r); for (const s of [-1, 1]) k.cyl(r, r, 0.004, '#DCDCD8', ux, y, s * dl / 2, { ...SAT, n: 28, rx: HALF });
      for (let z = -dl / 2 + 1.1; z < dl / 2 - 0.4; z += 2.4) { for (const s of [-1, 1]) { k.cyl(r + 0.012, r + 0.012, 0.007, '#D6D6D2', ux, y, z + s * 0.007, { ...SAT, n: 28, rx: HALF, open: true }); k.put(new THREE.RingGeometry(r - 0.005, r + 0.012, 28), '#D6D6D2', ux, y, z + s * 0.0105, { ...SAT, ry: s > 0 ? 0 : PI }); wire(ux + s * (r + 0.02), y - 0.01, H, z + 0.16, 0.004, '#C9CBCB'); k.box(0.03, 0.035, 0.05, '#C9CBCB', ux + s * (r + 0.012), y, z + 0.16, { ...SAT, r: 0.003 }); } k.put(new THREE.CylinderGeometry(r + 0.004, r + 0.004, 0.032, 28, 1, true), '#C9CBCB', ux, y, z + 0.16, { ...SAT, rx: HALF }); }       // 法兰接头和抱箍
      for (const z of cross(ux, r)) for (const s of [-1, 1]) { k.put(new THREE.RingGeometry(r - 0.004, r + 0.045, 32), '#F3F1EB', ux, y, z + s * 0.0635, { ...SAT, ry: s > 0 ? 0 : PI }); k.cyl(r + 0.045, r + 0.045, 0.01, '#E4E1DA', ux, y, z + s * 0.0585, { ...SAT, n: 32, rx: HALF, open: true }); }       // 穿墙的地方套一圈盖板
      for (let z = -dl / 2 + 2.9; z < dl / 2 - 1; z += 7.2) k.at(ux, y - 0.03, z, 0, () => { const s = Math.sign(-ux) || 1; k.box(0.012, 0.2, 0.28, '#E3E3DF', s * (r + 0.002), 0.03, 0, { ...SAT, r: 0.004 }); for (const q of [-0.1, 0.1]) k.box(0.012, 0.03, 0.02, '#A7ACB2', s * (r + 0.01), 0.03, q, { m: 'steel', r: 0.002 }); });       // 风管上的检修口
      for (let z = -dl / 2 + 2.3; z < dl / 2 - 0.6; z += 2.4) for (const s of [-1, 1]) k.at(ux, y, z, s > 0 ? HALF : -HALF, () => { k.box(0.5, 0.1, 0.03, '#E6E8EA', 0, -0.045, r - 0.012, { ...SAT, rx: 0.32, r: 0.003 }); span(4, i => k.box(0.46, 0.009, 0.004, '#5D6470', 0, -0.014 - i * 0.02, r + 0.0135 - i * 0.0066, { rx: 0.32, r: 0 })); });      // 管身上的侧送风口
      const tw = 0.24, tx = lane(tw / 2, -half * 0.3), ty = H - 0.24, q = { ...SAT, r: 0 }; run(tx, -len / 2, len / 2, tw / 2); for (const s of [-1, 1]) k.box(0.003, 0.06, len - 0.6, '#E6E6E2', tx + s * tw / 2, ty + 0.03, 0, q);
      for (let z = -len / 2 + 0.5; z < len / 2 - 0.4; z += 0.3) k.box(tw, 0.004, 0.035, '#DEDEDA', tx, ty + 0.004, z, q); for (let z = -len / 2 + 0.8; z < len / 2 - 0.4; z += 1.8) { k.box(tw + 0.08, 0.02, 0.03, '#BFC4CA', tx, ty - 0.012, z, { m: 'steel', r: 0.002 }); for (const s of [-1, 1]) wire(tx + s * (tw / 2 + 0.025), ty - 0.01, H, z, 0.004, '#A9AFB6'); }
      ['#E9E9E6', '#A9BBCB', '#F4F2EC', '#8892A2', '#D9DDE0', '#E9E9E6', '#B9C2CC'].forEach((c, i) => k.cyl(0.011, 0.011, len - 0.62, c, tx - tw / 2 + 0.035 + i * 0.028, ty + 0.017 + (i % 2) * 0.007, 0, { rx: HALF, n: 6, open: true }));
      const px = lane(0.03, half * 0.05), py = H - 0.11; run(px, -len / 2, len / 2, 0.03); k.cyl(0.024, 0.024, len - 0.4, '#E4E2DC', px, py, 0, { ...SAT, rx: HALF, n: 10, open: true });
      for (let z = -len / 2 + 1.2; z < len / 2 - 0.4; z += 3) { k.cyl(0.03, 0.03, 0.05, '#D5D3CC', px, py, z, { ...SAT, rx: HALF, n: 10 }); wire(px, py, H, z + 0.3, 0.004, '#A9AFB6'); for (const s of [-1, 1]) { const d = (ux - px) * s, b = Math.min(1.45, half - Math.abs(px) - 0.4, d > 0 ? d - r - 0.12 : 9); if (b < 0.4 || across(px, px + s * b, z)) continue; k.cyl(0.015, 0.015, b, '#E4E2DC', px + s * b / 2, py, z, { ...SAT, rz: HALF, n: 8, open: true }); k.ball(0.02, '#DAD8D1', px + s * b, py, z, { ...SAT, n: 8 }); k.cyl(0.012, 0.012, 0.06, '#E4E2DC', px + s * b, py - 0.03, z, { ...SAT, n: 8, open: true }); k.at(px + s * b, 0, z, 0, () => head(0, py - 0.05, 0)); wire(px + s * b * 0.7, py, H, z, 0.003, '#C9CBCB'); } }
      // 主风管隔几米分一根细支管，末端一只小静压箱带条缝风口；朝空的一边伸
      for (let z = -dl / 2 + 1.7, i = 0; z < dl / 2 - 0.8; z += 3.6, i++) for (const s of i % 2 ? [1, -1] : [-1, 1]) {
        const l = Math.min(1.3, ...used.filter(q => (q[0] - ux) * s > 0.05).map(q => Math.abs(q[0] - ux) - q[1] - 0.24), half - ux * s - 0.6), e = ux + s * l, at = [0.3, 0.6, 1].map(t => world(ux + s * l * t, z)); if (l < 0.62 || across(ux, e + s * 0.2, z) || !at.every(p => lines.every(q => toLine(q, ...p) > 0.24) && L.ceiling.rings.every(o => Math.hypot(p[0] - o.x, p[1] - o.z) > 0.45) && L.columns.every(c => Math.hypot(p[0] - c.x, p[1] - c.z) > 0.8))) continue;
        const w = l - 0.16, yb = y + 0.03; k.put(new THREE.CylinderGeometry(0.08, 0.08, w, 18, 1, true), '#E9E8E4', ux + s * w / 2, yb, z, { m: zinc, rz: HALF, cast: true }); k.cyl(0.1, 0.1, 0.02, '#D6D6D2', ux + s * (r + 0.012), yb, z, { ...SAT, n: 20, rz: HALF }); k.cyl(0.088, 0.088, 0.02, '#D6D6D2', ux + s * (w - 0.02), yb, z, { ...SAT, n: 18, rz: HALF });
        k.box(0.03, 0.012, 0.1, '#B9BDC2', ux + s * (r + 0.16), yb + 0.088, z + 0.02, { ...SAT, r: 0.003, ry: 0.5 }); k.box(0.32, 0.22, 0.46, '#ECEBE7', e, yb - 0.005, z, { ...SAT, r: 0.004, cast: true }); k.box(0.36, 0.01, 0.5, '#F6F5F1', e, yb - 0.118, z, { ...SAT, r: 0.002 }); for (const d of [-0.09, -0.03, 0.03, 0.09]) k.box(0.032, 0.002, 0.44, '#7C828C', e + d, yb - 0.1235, z, { r: 0 });
        for (const a of [-1, 1]) wire(e + s * 0.1, yb + 0.1, H, z + a * 0.2, 0.003, '#C9CBCB'); run(e, z - 0.2, z + 0.2, 0.2); break;
      }
    });
    // 线槽：贴着楼板跟着每条吊灯走，隔一段一只接线盒，再从桥架横拉一根管过来
    for (const l of lines) { const o = 0.11, [lu, lz] = local(l.x, l.z), z = lz + l.len * 0.23; k.at(l.x, 0, l.z, l.ry, () => { k.box(0.04, 0.024, l.len - 0.2, '#EDEBE5', o, H - 0.012, 0, { ...SAT, r: 0 }); k.box(0.0405, 0.002, l.len - 0.2, '#C2BEB4', o, H - 0.016, 0, { r: 0 }); for (const t of [-0.42, 0.02, 0.4]) k.box(0.1, 0.045, 0.1, '#F1EFEA', o, H - 0.022, l.len * t, { ...SAT, r: 0.004 }); }); if (Math.abs(lu - used[1][0]) > 0.4 && !across(lu, used[1][0], z)) K(() => { const a = lu + o, b = used[1][0]; k.cyl(0.01, 0.01, Math.abs(a - b), '#E4E2DC', (a + b) / 2, H - 0.013, z, { ...SAT, n: 8, rz: HALF, open: true }); for (const t of [0.25, 0.5, 0.75]) k.box(0.014, 0.03, 0.04, '#CFCEC9', lerp(a, b, t), H - 0.012, z, { ...SAT, r: 0 }); }); }
  }

  // ================================================================ 落地窗：矮地台带风口、竖梃、护栏、横梃、窗帘盒
  const panes = [], cells = [], glassy = (a, u, w, y0, y1) => panes.push([a, u, w, y0, y1]);     // panes 给玻璃用，cells 是一格一格的窗（卷帘、光柱）
  for (const w of L.glass) wall(w, () => {
    const n = Math.max(1, Math.round(w.len / (w.pitch ?? 1.5))), pw = w.len / n, F = { ...SAT, cast: true }, g0 = isGlass(near(w, 0)), g1 = isGlass(near(w, 1)), xs = Array.from({ length: n + 1 }, (_, i) => (i === 0 ? (g0 ? null : 0.03) : i === n ? (g1 ? null : w.len - 0.03) : i * pw));
    const runs = []; { const m = Math.ceil(w.len / 0.05); for (let i = 0; i < m; i++) { const s = (i + 0.5) / m * w.len, y = LV.length ? rise(w.a[0] + w.ux * s + w.nx * 0.26, w.a[1] + w.uz * s + w.nz * 0.26) : 0; if (!runs.length || Math.abs(runs.at(-1).y - y) > 0.02) runs.push({ y, s0: i ? i / m * w.len : undefined }); runs.at(-1).s1 = i < m - 1 ? (i + 1) / m * w.len : undefined; } }      // 窗下的地面一段一段有多高：阶梯地台顶到窗边时，窗台和护栏跟着抬
    const inRun = (r, s) => s >= (r.s0 ?? -1) && s < (r.s1 ?? w.len + 1);
    for (const r of runs) {
      const y = r.y, e = { s0: r.s0, s1: r.s1 }; sweep(w, [[0.19, y], [0.24, y], [0.24, y + 0.108], [0.234, y + 0.115], [0.19, y + 0.115]], '#E8E6E1', { ...SAT, ...e }); sweep(w, rect(-0.03, 0.076, y - (y ? 0.1 : 0.2), y + 0.115), '#E8E6E1', { ...SAT, ...e }); sweep(w, rect(0.07, 0.195, y + 0.05, y + 0.084), '#59606C', e); span(6, i => sweep(w, rect(0.083 + i * 0.0185, 0.0905 + i * 0.0185, y + 0.082, y + 0.114), '#CDD1D6', { ...SAT, ...e }));       // 条形送风格栅
      for (let i = 0; i <= n; i++) { const x = xs[i] ?? (i ? w.len - 0.12 : 0.12); if (inRun(r, x)) k.box(0.012, 0.03, 0.112, '#D5D9DE', x, y + 0.1, 0.133, { m: 'steel', r: 0 }); }
      sweep(w, [[-0.06, y + 0.112], [0.032, y + 0.112], [0.035, y + 0.115], [0.035, y + 0.154], [0.032, y + 0.157], [-0.06, y + 0.157]], C.frame, { ...F, ...e });
      sweep(w, Array.from({ length: 8 }, (_, i) => [0.105 + Math.cos(i * PI / 4) * 0.012, y + 1.1 + Math.sin(i * PI / 4) * 0.019]), '#D3D8DE', { m: 'metal', cast: true, ...e }); for (const x of xs) if (x !== null && inRun(r, x)) k.box(0.018, 0.03, 0.05, '#B4BBC4', x, y + 1.098, 0.082, { m: 'steel', r: 0.003 });       // 1.1 米护栏
      for (const q of [0, 1]) if (!(q ? g1 : g0) && (q ? r.s1 : r.s0) === undefined) k.cyl(0.032, 0.032, 0.008, '#C3C9D1', cut(w, q, 0.105) + (q ? -0.005 : 0.005), y + 1.1, 0.105, { m: 'steel', rz: HALF, n: 20 });
    }
    const endY = runs.at(-1).y;
    for (const x of xs) if (x !== null) { k.box(0.06, H - 0.1, 0.1, C.frame, x, H / 2 + 0.05, -0.012, { ...F, r: 0.003 }); k.box(0.046, H - 0.1, 0.006, '#2F343D', x, H / 2 + 0.05, 0.04, { r: 0 }); k.box(0.06, H - 0.1, 0.026, C.frame, x, H / 2 + 0.05, 0.055, { ...SAT, r: 0.004 }); }      // 竖梃分两截，中间一道凹缝
    const T = 2.5, bar = (y, h, z0, z1) => sweep(w, [[z0, y], [z1 - 0.003, y], [z1, y + 0.003], [z1, y + h - 0.003], [z1 - 0.003, y + h], [z0, y + h]], C.frame, F); if (H > 2.85) bar(T - 0.025, 0.05, -0.06, 0.035); bar(H - 0.09, 0.09, -0.06, 0.035);
    sweep(w, rect(0.206, 0.22, H - 0.15, H), C.white, SAT); sweep(w, rect(-0.06, 0.206, H - 0.012, H - 0.004), '#C9CBCE'); if (!bare) { sweep(w, rect(0.44, 0.57, H - 0.007, H), C.white, SAT); for (const z of [0.462, 0.514]) sweep(w, rect(z, z + 0.034, H - 0.0085, H - 0.004), '#7B818B'); }        // 窗帘盒；吊顶上顺着窗的条缝风口
    span(n, i => {
      const x0 = i * pw, a = [w.a[0] + w.ux * x0 - w.nx * 0.03, w.a[1] + w.uz * x0 - w.nz * 0.03], cut2 = H > 2.85; glassy(a, w, pw, 0.15, cut2 ? T - 0.025 : H - 0.09); if (cut2) glassy(a, w, pw, T + 0.025, H - 0.09);
      const x1 = i ? x0 : (xs[0] ?? 0.05), x2 = i < n - 1 ? x0 + pw : (xs[n] ?? w.len - 0.05), l0 = g0 && !i ? cut(w, 0, 0.145) + 0.02 : x1, l1 = g1 && i === n - 1 ? cut(w, 1, 0.145) - 0.02 : x2; cells.push({ w, x: (l0 + l1) / 2, pw: l1 - l0 - 0.024, x0, want: w.blind?.[i] });
      k.cyl(0.026, 0.026, l1 - l0 - 0.03, '#DAD7D0', (l0 + l1) / 2, H - 0.065, 0.145, { n: 10, rz: HALF }); for (const s of [-1, 1]) k.box(0.006, 0.09, 0.07, '#B9BEC5', (l0 + l1) / 2 + s * (l1 - l0 - 0.02) / 2, H - 0.06, 0.145, { ...SAT, r: 0 });
    });
    if (g1) { const q = near(w, 1), a = Math.atan2(w.nx + q.nx, w.nz + q.nz), m = 1 / Math.sqrt((1 + w.nx * q.nx + w.nz * q.nz) / 2); k.back(); k.at(w.b[0], 0, w.b[1], a, () => { k.box(0.11 * m, H - 0.1, 0.11, C.frame, 0, H / 2 + 0.05, -0.012, { ...F, r: 0.006 }); k.box(0.07 * m, H - 0.1, 0.008, '#2F343D', 0, H / 2 + 0.05, 0.046, { r: 0 }); k.box(0.1 * m, H - 0.1, 0.028, C.frame, 0, H / 2 + 0.05, 0.062, { ...SAT, r: 0.006 }); k.box(0.02, 0.03, 0.06 * m, '#B4BBC4', 0, endY + 1.098, 0.1 * m, { m: 'steel', r: 0.003 }); }); k.at(); }      // 两面玻璃相接：一根加宽的转角柱
  });

  // ================================================================ 柱
  for (const c of L.columns) {
    const w = c.w, d = c.d ?? c.w; k.at(c.x, 0, c.z, 0, () => {
      k.box(w - 0.05, H, d - 0.05, '#77716A', 0, H / 2, 0, { r: 0, cast: true }); const ys = [0.05, Math.min(2.35, H - 0.5), H - 0.03];                  // 里面一根深色芯，外面两截包板，缝自然露出来
      for (let i = 0; i < 2; i++) { const y0 = ys[i] + (i ? 0.003 : 0), h = ys[i + 1] - y0 - (i ? 0 : 0.003); for (const s of [-1, 1]) k.box(w / 2 - 0.002, h, d, C.paint, s * w / 4, y0 + h / 2, 0, { ...P, r: 0.007, cast: !i }); }
      k.box(w - 0.02, 0.05, d - 0.02, '#8B8F97', 0, 0.025, 0, { m: 'steel', r: 0.002 }); for (const [x, z, a] of [[1, 1, 0], [1, -1, HALF], [-1, -1, PI], [-1, 1, -HALF]]) k.at(x * w / 2, 0.71, z * d / 2, a, () => { k.box(0.03, 1.3, 0.003, '#DAD5CB', -0.0145, 0, 0.0012, { ...SAT, r: 0 }); k.box(0.003, 1.3, 0.03, '#DAD5CB', 0.0012, 0, -0.0145, { ...SAT, r: 0 }); });      // 阳角护角，一米三高，推车碰不坏
    }); W.solids.push({ x: c.x, z: c.z, ry: 0, w, d });
  }

  // ================================================================ 墙上的小东西：先列出哪些地方被占了，再找空处
  const busy = new Map(walls.map(w => [w, []]));
  { const mark = (o, hw, y0, y1, r = 0.3) => { for (const w of walls) { const s = (o.x - w.a[0]) * w.ux + (o.z - w.a[1]) * w.uz, d = (o.x - w.a[0]) * w.nx + (o.z - w.a[1]) * w.nz; if (d < r && s > -hw && s < w.len + hw) busy.get(w).push([s - hw, s + hw, y0, y1]); } };
    for (const n of ['big', 'board', 'sessions']) mark(I[n], I[n].w / 2 + 0.05, I[n].y - I[n].h / 2 - 0.05, I[n].y + I[n].h / 2 + 0.05); mark(I.credit, 0.34, I.credit.y - 0.24, I.credit.y + 0.24); mark(I.vend, I.vend.w / 2 + 0.1, 0, I.vend.h, 0.7); mark(I.lift, I.lift.w / 2 + 0.36, 0, I.lift.h + 0.25); mark(I.door, I.door.w / 2 + 0.07, 0, H); mark(I.crewDoor, I.crewDoor.w / 2 + 0.12, 0, I.crewDoor.h + 0.4);
    for (const p of L.props) mark(p, Math.max(p.w, p.k === 'sofa' ? p.w : p.d ?? 0) / 2 + 0.04, p.y ? p.y - p.h / 2 : 0, p.y ? p.y + p.h / 2 : p.k === 'pantry' ? 2.3 : p.k === 'plant' ? 2.2 : p.h + 0.05, (p.d ?? 0) / 2 + 0.35); for (const c of L.columns) mark(c, c.w / 2 + 0.05, 0, H, 0.8); for (const z of L.rooms) for (const s of side(z)) for (const e of [1, 2]) mark({ x: s[e][0], z: s[e][1] }, 0.12, 0, H); }
  const hall = (w, t) => { const x = w.a[0] + w.ux * t + w.nx * 0.4, z = w.a[1] + w.uz * t + w.nz * 0.4; return L.rooms.every(q => x < q.x0 || x > q.x1 || z < q.z0 || z > q.z1); };
  const spot = (w, s, hw, y0, y1, far = 9) => { let best = null; for (let t = hw + 0.1; t <= w.len - hw - 0.1; t += 0.05) { const d = Math.abs(t - s); if (d < far && (!best || d < best.d) && (y0 < 0.3 && y1 < 0.4 || hall(w, t)) && busy.get(w).every(b => t + hw < b[0] || t - hw > b[1] || y1 < b[2] || y0 > b[3])) best = { w, s: t, d }; } if (best) busy.get(w).push([best.s - hw - 0.03, best.s + hw + 0.03, y0, y1]); return best; };
  const REG = {}, sheet = printSheet(REG), print = W.airy(new THREE.MeshStandardMaterial({ map: sheet.tex, vertexColors: true, roughness: 0.75 })), lit = new THREE.MeshBasicMaterial({ map: sheet.tex, vertexColors: true }); print.name = 'print'; lit.name = 'glow';
  const stick = (n, w, x, y, z, o = {}) => { const [a, b, c, d] = REG[n]; k.decal(o.m ?? print, [a / 1024, 1 - (b + d) / 1024, (a + c) / 1024, 1 - b / 1024], w, w * d / c, x, y, z, o); };
  const closest = (list, hw, y0, y1) => { let best = null; const o = I.door; for (const w of list) { const keep = busy.get(w).length, p = spot(w, (o.x - w.a[0]) * w.ux + (o.z - w.a[1]) * w.uz, hw, y0, y1); busy.get(w).length = keep; if (p) { p.d = Math.hypot(w.a[0] + w.ux * p.s - o.x, w.a[1] + w.uz * p.s - o.z); if (!best || p.d < best.d) best = p; } } if (best) busy.get(best.w).push([best.s - hw - 0.04, best.s + hw + 0.04, y0, y1]); return best; };      // 离大门最近的空墙
  const plateAt = (p, fn) => p && wall(p.w, () => k.at(p.s, 0, 0, 0, fn));
  const solidWalls = walls.filter(w => !isGlass(w) && ['wall', 'dark'].includes(w.kind));
  if (gate) {
    const { w, s } = gate, hw = I.door.w / 2;
    const reader = spot(w, s + hw + 0.17, 0.045, 1.05, 1.25, 1.9); plateAt(reader, () => { k.plate(0.075, 0.125, 0.016, 0.012, '#30394E', 0, 1.15, 0.008, SAT); k.plate(0.05, 0.05, 0.002, 0.008, '#48546E', 0, 1.168, 0.0165, { m: 'gloss' }); k.box(0.03, 0.003, 0.002, '#7FD6B4', 0, 1.125, 0.017, { m: M.dim, r: 0 }); });      // 门禁
    plateAt(spot(w, s + hw + 0.32, 0.08, 1.05, 1.25, 2.4), () => { k.plate(0.146, 0.086, 0.009, 0.006, '#CFD2D6', 0, 1.15, 0.0045, SAT); for (const x of [-0.045, 0, 0.045]) k.box(0.041, 0.074, 0.006, '#F6F4EF', x, 1.15, 0.009, { ...SAT, r: 0.002, rx: x ? 0.05 : -0.05 }); });     // 三联开关
    plateAt(spot(w, s + hw + 0.32, 0.055, 1.33, 1.47, 2.6), () => { k.plate(0.09, 0.09, 0.014, 0.014, '#FBFAF7', 0, 1.4, 0.007, SAT); stick('temp', 0.062, 0, 1.4, 0.0145); });      // 温控器
    const signs = walls.filter(q => ['wall', 'dark', 'stone'].includes(q.kind)), undo = p => p && busy.get(p.w).pop(); let plan = closest(signs, 0.24, 1.3, 1.68); undo(plan); const roomy = closest(signs, 0.31, 1.3, 1.68); if (!roomy || roomy.w !== plan.w || Math.abs(roomy.s - plan.s) > 0.3) { undo(roomy); plan = closest(signs, 0.24, 1.3, 1.68); } else plan = roomy;      // 挪一点就能多留边才挪，不为留边跑到衣帽架后面去
    plateAt(plan, () => { k.box(0.45, 0.327, 0.012, '#DDE1E6', 0, 1.49, 0.006, { m: 'steel', r: 0.003 }); stick('plan', 0.42, 0, 1.49, 0.0128); });      // 疏散图：照真实平面画
  }
  let slimBox = false, hose = closest(solidWalls, 0.45, 0, 1.35); if (!hose) { slimBox = true; hose = closest(solidWalls, 0.37, 0, 1.35); }       // 左右最好各留十公分；墙实在紧就换窄一号的箱子
  plateAt(hose, () => k.at(0, 0, 0, 0, () => {                                              // 消火栓箱：嵌在墙里，只露面板
      k.box(0.7, 1.18, 0.02, '#D9D5CC', 0, 0.675, 0.004, { ...SAT, r: 0.004 }); k.box(0.655, 0.74, 0.012, '#F3F0E9', 0, 0.485, 0.016, { ...SAT, r: 0.003, cast: true }); k.box(0.655, 0.3, 0.012, '#F3F0E9', 0, 1.085, 0.016, { ...SAT, r: 0.003 }); stick('hydrant', 0.3, 0, 0.62, 0.0228);
      k.box(0.09, 0.03, 0.008, C.steel, 0.24, 0.79, 0.024, { m: 'steel', r: 0.003 }); k.cyl(0.05, 0.055, 0.014, '#D9D5CC', -0.18, 1.09, 0.026, { rx: HALF, n: 24, m: 'steel' }); k.ball(0.042, '#C8402F', -0.18, 1.09, 0.03, { s: [1, 1, 0.55], m: 'gloss', n: 20 }); k.cyl(0.042, 0.042, 0.008, '#C8402F', 0.0, 1.09, 0.025, { ...SAT, rx: HALF, n: 24 }); k.cyl(0.02, 0.02, 0.006, '#F3F0E9', 0.0, 1.09, 0.031, { ...SAT, rx: HALF, n: 16 }); k.box(0.12, 0.09, 0.003, '#DAD6CD', 0.2, 1.09, 0.0225, { r: 0.001 }); for (let i = 0; i < 5; i++) k.box(0.09, 0.004, 0.002, '#8B8F97', 0.2, 1.062 + i * 0.014, 0.0245, { r: 0 });
  }, slimBox ? { s: [0.88, 1, 1] } : {}));
  for (const w of solidWalls) for (let s = 1.4; s < w.len - 0.5; s += 3.1) plateAt(spot(w, s, 0.045, 0.24, 0.34, 0.7), () => { k.plate(0.086, 0.086, 0.008, 0.006, '#FDFCF9', 0, 0.29, 0.004, SAT); k.box(0.058, 0.058, 0.003, '#F0EEE8', 0, 0.29, 0.0085, { ...SAT, r: 0.001 }); for (const [x, y, r] of [[-0.011, 0.3, 0], [0.011, 0.3, 0], [-0.01, 0.279, 0.5], [0.01, 0.279, -0.5]]) k.box(0.0026, 0.0085, 0.002, '#4A4F59', x, y, 0.0102, { r: 0, rz: r }); });      // 插座

  // ================================================================ 屋中屋：玻璃隔断、实墙、门、名牌
  const DH = 2.2, facade = panes.length, balustrade = (a, b, top) => {       // 台边的玻璃护栏：细扁钢立柱、圆木扶手、夹具夹住的玻璃
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, at = s => [a[0] + ux * s, a[1] + uz * s], ok = s => L.inside(...at(s), 0.31); solid(a, b, 0.1);
    let s0 = 0.03, s1 = len - 0.03; while (s0 < s1 && !ok(s0)) s0 += 0.01; while (s1 > s0 && !ok(s1)) s1 -= 0.01; const m = at(len / 2), y0 = Math.max(rise(m[0] + uz * 0.1, m[1] - ux * 0.1), rise(m[0] - uz * 0.1, m[1] + ux * 0.1)), n = Math.max(1, Math.round((s1 - s0) / 0.95)), step = (s1 - s0) / n, rail = top - 0.021, dir = { ux, uz, nx: -uz, nz: ux }, c = '#B9BFC7';
    k.at(a[0], 0, a[1], Math.atan2(-uz, ux), () => {
      k.cyl(0.021, 0.021, s1 - s0 + 0.1, '#D6BB9F', (s0 + s1) / 2, rail, 0, { m: 'oak', rz: HALF, n: 18, cast: true, grain: 'y' }); for (const s of [-1, 1]) k.lathe([[0.0212, 0], [0.0212, 0.012], [0.017, 0.017], [0, 0.0185]], c, s > 0 ? s1 + 0.05 : s0 - 0.05, rail, 0, { m: 'steel', rz: -s * HALF, n: 18 });
      for (let i = 0; i <= n; i++) k.at(s0 + i * step, 0, 0, 0, () => {
        k.box(0.012, rail - y0 - 0.055, 0.042, c, 0, (rail - 0.055 + y0) / 2, 0, { m: 'steel', r: 0.002, cast: true }); k.cyl(0.006, 0.006, 0.05, c, 0, rail - 0.045, 0, { m: 'steel', n: 10 }); k.box(0.07, 0.004, 0.026, c, 0, rail - 0.0225, 0, { m: 'steel', r: 0.0015 });
        k.box(0.085, 0.008, 0.085, c, 0, y0 + 0.005, 0, { m: 'steel', r: 0.003 }); for (const x of [-1, 1]) for (const q of [-1, 1]) k.cyl(0.005, 0.0065, 0.006, '#8F959E', x * 0.03, y0 + 0.011, q * 0.03, { m: 'steel', n: 8 });
        for (const x of [-1, 1]) if (i + x >= 0 && i + x <= n) for (const y of [y0 + 0.2, rail - 0.2]) { k.box(0.046, 0.042, 0.026, c, x * 0.028, y, 0, { m: 'steel', r: 0.005 }); for (const q of [-1, 1]) k.cyl(0.006, 0.006, 0.003, '#7C828C', x * 0.034, y, q * 0.0138, { m: 'steel', rx: HALF, n: 10 }); }
      });
    }); span(n, i => glassy(at(s0 + i * step + 0.022), dir, step - 0.044, y0 + 0.07, rail - 0.085));
  };
  for (const z of L.rooms) {
    const y1 = z.h ?? H, low = y1 < H - 0.05, S = side(z), fr = C.slim, FO = { ...SAT, r: 0.003 }; if (Math.min(z.x1 - z.x0, z.z1 - z.z0) < 0.3) { for (const [, a, b] of S) balustrade(a, b, y1); continue; }      // 没有进深的那种「屋」其实是一道护栏
    for (const [n, a, b] of S) { const skinC = tint(n === 'n' || n === 's' ? 1 : 0);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, ry = Math.atan2(-uz, ux), d = z.door?.side === n ? z.door : null, ds = d ? (n === 'n' || n === 's' ? (d.at - a[0]) * ux : (d.at - a[1]) * uz) : 0, kind = z[n], at = s => [a[0] + ux * s, a[1] + uz * s], gl = kind === 'glass', dh = Math.min(DH, y1 - 0.1), thick = gl ? 0.05 : 0.11;
      k.at(a[0], 0, a[1], ry, () => {                                      // 局部 z 朝屋中屋里面
        const dir = { ux, uz, nx: -uz, nz: ux }, pane = (x0, x1, q0, q1) => { const m = Math.max(1, Math.ceil((x1 - x0) / 1.25)), w = (x1 - x0) / m; span(m, i => { glassy(at(x0 + i * w), dir, w, q0, q1); if (i) k.box(0.004, q1 - q0, 0.012, '#C6D3D8', x0 + i * w, (q0 + q1) / 2, 0, { ...SAT, r: 0 }); }); };
        const mist = (x0, x1) => { for (const [y, h] of [[1.1, 0.2], [1.235, 0.012], [0.965, 0.012]]) k.put(new THREE.PlaneGeometry(x1 - x0, h), '#FFFFFF', (x0 + x1) / 2, y, 0.007, { m: M.frost }); };       // 腰线：防撞的磨砂带
        for (const [p, e] of d ? [[0, ds - d.w / 2], [ds + d.w / 2, len]] : [[0, len]]) {
          if (e - p < 0.06) continue; const w = e - p, m = (p + e) / 2; solid(at(p), at(e), thick);
          if (gl) { for (const [y, h] of [[0.025, 0.05], [y1 - 0.025, 0.05]]) k.box(w, h, 0.05, fr, m, y, 0, { ...FO, cast: true }); for (const x of [p + 0.02, e - 0.02]) k.box(0.04, y1, 0.05, fr, x, y1 / 2, 0, { ...FO, cast: true }); pane(p + 0.04, e - 0.04, 0.05, y1 - 0.05); mist(p + 0.04, e - 0.04); for (const s of [-1, 1]) { k.box(w - 0.08, 0.006, 0.004, '#8A919D', m, 0.053, s * 0.01, { r: 0 }); k.box(w - 0.08, 0.006, 0.004, '#8A919D', m, y1 - 0.053, s * 0.01, { r: 0 }); } }       // 玻璃压条
          else { const deep = DEEP[kind] ?? 0, oak = kind === 'slat' || kind === 'panel'; const core = deep ? deep + 0.007 : 0, crown = s => { if (low) return; k.box(w, 0.01, 0.022, C.white, m, y1 - 0.005, s * 0.0635, { ...SAT, r: 0 }); k.box(w, 0.012, 0.003, C.gap, m, y1 - 0.016, s * 0.0525, { r: 0 }); };
            k.box(w, y1 - 0.002, 0.105 - core, deep ? '#FBF0DF' : skinC, m, y1 / 2, core / 2, { ...P, r: 0, cast: true }); k.box(w, 0.08, 0.012, C.trim, m, 0.04, 0.0585, FO); crown(1); if (kind === 'wall') crown(-1); if (deep) k.at(m, 0, -0.0525, PI, () => { k.box(w, y1 - 0.004, 0.004, BASE[kind], 0, y1 / 2, -deep - 0.004, { ...P, r: 0 }); clad(kind, [-w / 2, w / 2, 0, y1]); }); else k.box(w, 0.08, 0.012, C.trim, m, 0.04, -0.0585, FO); if (oak) for (const x of [p, e]) k.box(0.03, y1, 0.112, C.oak2, x + (x === p ? 0.015 : -0.015), y1 / 2, 0, { m: 'oak', r: 0.003 }); }
        }
        if (d) {
          const x0 = ds - d.w / 2, x1 = ds + d.w / 2, hinge = x0 > len - x1 ? 1 : -1, hx = hinge > 0 ? x1 : x0, lw = d.w - 0.012, lh = dh - 0.045;      // 门轴放在靠墙角的一侧，开了不挡路
          k.box(d.w, 0.045, 0.05, fr, ds, dh - 0.0225, 0, FO); if (gl) { pane(x0, x1, dh, y1 - 0.05); k.box(d.w, 0.05, 0.05, fr, ds, y1 - 0.025, 0, FO); } else { k.box(d.w, y1 - dh, 0.1, skinC, ds, (y1 + dh) / 2, 0, { ...P, r: 0, cast: true }); for (const x of [x0 + 0.015, x1 - 0.015]) k.box(0.03, dh, 0.12, fr, x, dh / 2, 0, FO); }
          k.box(d.w, 0.005, 0.05, C.steel, ds, 0.0025, 0, { m: 'steel', r: 0 });
          const open = 1.36, leaf = ry + (hinge > 0 ? open : -open), c = [at(hx)[0], at(hx)[1]], lx = -hinge * Math.cos(leaf), lz = hinge * Math.sin(leaf);
          k.back(); k.at(c[0], 0, c[1], leaf, () => {
            const X = x => -hinge * x; for (const x of [0.02, lw - 0.02]) k.box(0.04, lh, 0.036, fr, X(x), lh / 2 + 0.008, 0, { ...FO, cast: true }); for (const [y, h] of [[0.043, 0.07], [lh - 0.012, 0.04]]) k.box(lw - 0.08, h, 0.036, fr, X(lw / 2), y, 0, FO);
            for (const [y, h] of [[1.1, 0.2], [1.235, 0.012], [0.965, 0.012]]) k.put(new THREE.PlaneGeometry(lw - 0.08, h), '#FFFFFF', X(lw / 2), y, 0.005, { m: M.frost });
            for (const s of [-1, 1]) { k.cyl(0.0105, 0.0105, 0.5, C.steel, X(lw - 0.075), 1.05, s * 0.055, { m: 'steel', n: 12 }); for (const y of [0.87, 1.23]) k.cyl(0.006, 0.006, 0.05, C.steel, X(lw - 0.075), y, s * 0.033, { m: 'steel', n: 8, rx: HALF }); }
            for (const y of [0.25, lh - 0.2]) k.cyl(0.009, 0.009, 0.1, C.steel, X(0.0), y, 0.012, { m: 'steel', n: 10 });
          }); k.at(a[0], 0, a[1], ry);
          glassy([c[0] + lx * 0.04, c[1] + lz * 0.04], { ux: lx, uz: lz, nx: -lz, nz: lx }, lw - 0.08, 0.078, lh - 0.03); solid(c, [c[0] + lx * lw, c[1] + lz * lw], 0.04);
          const px = hinge > 0 ? x0 - 0.2 : x1 + 0.2; if (px > 0.12 && px < len - 0.12) k.at(px, 1.52, -thick / 2 - (gl ? -0.018 : 0.002), PI, () => { k.plate(0.2, 0.2, 0.008, 0.012, '#FDFBF6', 0, 0, 0.004, SAT); k.box(0.2, 0.012, 0.0095, C.oak2, 0, -0.088, 0.0045, { m: 'oak', r: 0.002 }); stick('room-' + z.id, 0.176, 0, 0.008, 0.0086); });
        }
      });
    }
    for (const [i, s] of S.entries()) for (const t of S.slice(i + 1)) for (const p of [s[1], s[2]]) for (const q of [t[1], t[2]]) if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.02) { const ks = [z[s[0]], z[t[0]]], both = ks[0] === 'glass' && ks[1] === 'glass', wood = ks.includes('slat'); k.box(both ? 0.054 : 0.12, y1, both ? 0.054 : 0.12, both ? fr : wood ? C.oak2 : C.paint, p[0], y1 / 2, p[1], { ...(both ? SAT : wood ? { m: 'oak' } : P), r: 0.004, cast: true }); }      // 两面隔断相接的转角柱
    if (low) k.box(z.x1 - z.x0 + 0.1, 0.08, z.z1 - z.z0 + 0.1, C.paint, (z.x0 + z.x1) / 2, y1 + 0.04, (z.z0 + z.z1) / 2, { ...P, r: 0.006, cast: true });
  }

  // ================================================================ 大门：双开木框玻璃门，外面是一小段电梯厅
  const niche = (a, b, h, d, back) => k.at((a + b) / 2, 0, 0, 0, () => { const w = b - a, q = { m: M.hall, r: 0 }, z = -0.18 - d / 2; k.box(w, 0.02, d, '#D9D2C6', 0, -0.012, z, q); k.box(w, 0.07, 0.012, '#C9BEAE', 0, 0.035, -0.18 - d + 0.006, q); for (const s of [-1, 1]) k.box(0.012, 0.07, d, '#C9BEAE', s * (w / 2 - 0.006), 0.035, z, q); k.box(w, 0.02, d, C.white, 0, h + 0.01, z, q); for (const s of [-1, 1]) k.box(0.02, h + 0.02, d, '#F3EBDD', s * (w / 2 + 0.01), h / 2 - 0.01, z, q); k.box(w, h + 0.02, 0.02, back, 0, h / 2 - 0.01, -0.18 - d - 0.01, q); });
  const swing = [], leafOf = (parent, x, z, side, fn) => { const g = group(parent, x, 0, z), q = new Kit(g, { name: 'door' }); fn(q, s => side * s); q.done(); swing.push(g); return g; };
  let leaves = [], small = null;
  if (I.door) { const { x, z, ry, w, h } = I.door, oak = C.oak2, q = { m: 'oak', r: 0.004 }; k.at(x, 0, z, ry, () => {
    let a = -w / 2 - 0.8, b = w / 2 + 0.8; { const o = I.crewDoor, dx = o.x - x, dz = o.z - z, s = dx * Math.cos(ry) - dz * Math.sin(ry), r = o.w / 2 + 0.16; if (Math.abs(dx * Math.sin(ry) + dz * Math.cos(ry)) < 0.3) { if (s > 0) b = Math.min(b, s - r); else a = Math.max(a, s + r); } }       // 小门就在旁边时，电梯厅让开它的门洞
    niche(a, b, h + 0.25, 1.5, '#EADFCB'); k.box(w, 0.05, 0.02, '#FFE8C2', 0, h + 0.08, -1.66, { m: M.warm, r: 0 }); { const q = { m: M.hall, r: 0.003 }, b = -1.68; k.box(1.1, 0.03, 0.26, '#C9A583', 0, 0.435, -1.52, q); for (const s of [-0.42, 0.42]) k.box(0.03, 0.42, 0.2, '#4A556B', s, 0.21, -1.52, q); for (const s of [-0.62, 0.62]) k.box(0.004, h + 0.2, 0.003, '#CBBDA6', s, h / 2 + 0.1, b + 0.0015, q);
      k.box(0.78, 0.56, 0.02, '#C9A583', 0, 1.5, b + 0.01, q); k.box(0.74, 0.52, 0.004, '#FBF7EE', 0, 1.5, b + 0.021, q); k.box(0.56, 0.14, 0.003, '#9DB7C9', 0, 1.38, b + 0.0235, q); k.box(0.56, 0.05, 0.003, '#D9C6A8', 0, 1.33, b + 0.0245, q); k.cyl(0.06, 0.06, 0.003, '#E9A77C', 0.12, 1.57, b + 0.0235, { m: M.hall, rx: HALF, n: 24 }); }       // 对面墙上一幅小画、一条换鞋凳
    for (const s of [-1, 1]) k.box(0.054, h + 0.05, 0.215, oak, s * (w / 2 + 0.025), (h + 0.05) / 2, -0.0825, { ...q, cast: true }); k.box(w, 0.054, 0.215, oak, 0, h + 0.025, -0.0825, q); for (const s of [-1, 1]) k.box(0.012, h, 0.03, oak, s * (w / 2 - 0.006), h / 2, -0.115, q); k.box(w, 0.012, 0.03, oak, 0, h - 0.006, -0.115, q);
    k.box(w, 0.006, 0.2, C.steel, 0, 0.003, -0.08, { m: 'steel', r: 0.001 }); k.box(w + 0.1, H - h - 0.062, 0.014, '#D5B595', 0, (H + h + 0.062) / 2, 0.007, { ...q, grain: 'x' }); k.box(w - 0.1, 0.006, 0.008, '#FFE8C2', 0, h + 0.056, 0.012, { m: M.warm, r: 0 });         // 门头：一块薄木板顶到吊顶，下沿一道细光
    const mw = w + 0.35, md = 0.86, mz = 0.08 + md / 2; k.box(mw, 0.009, md, '#9EA4AD', 0, 0.0055, mz, { m: 'steel', r: 0.003 }); k.box(mw - 0.05, 0.008, md - 0.05, '#4B5059', 0, 0.0075, mz, { m: 'cloth', r: 0.002 }); for (let i = 0; i < 15; i++) k.box(mw - 0.09, 0.004, 0.02, i % 2 ? '#585E69' : '#454A54', 0, 0.0125, mz - md / 2 + 0.07 + i * (md - 0.14) / 14, { m: 'cloth', r: 0.001 });      // 地垫
    k.at(0, H, 0.62, 0, () => { for (const s of [-1, 1]) k.cyl(0.004, 0.004, 0.12, C.steel, s * 0.13, -0.06, 0, { m: 'steel', n: 6 }); k.box(0.38, 0.15, 0.028, '#EEF1EE', 0, -0.19, 0, { ...SAT, r: 0.004 }); stick('exit', 0.36, 0, -0.19, 0.0146, { m: lit }); stick('exit', 0.36, 0, -0.19, -0.0146, { m: lit, ry: PI }); });      // 出口灯从顶上吊下来，不和门头上的钟抢地方
  });
    const g = group(root, x, 0, z, ry); leaves = [-1, 1].map(s => leafOf(g, s * (w / 2 - 0.004), -0.075, -s, (q, X) => {
      const lw = w / 2 - 0.007, a = 0.07, o = { m: 'oak', r: 0.004, cast: true }, hh = h - 0.02; for (const x of [a / 2, lw - a / 2]) q.box(a, hh, 0.042, C.door, X(x), hh / 2 + 0.008, 0, o); q.box(lw - a * 2, 0.1, 0.042, C.door, X(lw / 2), hh - 0.042, 0, o); q.box(lw - a * 2, 0.17, 0.042, C.door, X(lw / 2), 0.093, 0, o);
      q.box(lw - a * 2, hh - 0.26, 0.008, '#DDEBEE', X(lw / 2), hh / 2 + 0.04, 0, { m: 'glass', r: 0 }); q.put(new THREE.PlaneGeometry(lw - a * 2, 0.07), '#FFFFFF', X(lw / 2), 1.45, 0.006, { m: M.frost });
      for (const t of [-1, 1]) { q.cyl(0.011, 0.011, 0.62, '#3B4356', X(lw - 0.038), 1.08, t * 0.06, { m: 'steel', n: 12 }); for (const y of [0.84, 1.32]) q.cyl(0.006, 0.006, 0.042, '#3B4356', X(lw - 0.038), y, t * 0.04, { m: 'steel', n: 8, rx: HALF }); }
      q.box(0.2, 0.045, 0.035, C.alu, X(0.17), hh - 0.04, 0.038, { ...SAT, r: 0.006 }); q.box(0.2, 0.008, 0.016, C.alu, X(0.3), hh + 0.0, 0.05, { ...SAT, r: 0.002, ry: -s * 0.25 });         // 闭门器
    }));
  }

  // ================================================================ 小助手的小门：圆拱头、圆窗，一扇给螃蟹走的"员工通道"
  if (I.crewDoor) { const { x, z, ry, w, h } = I.crewDoor, r = 0.2, arch = (aw, ah, ar) => { const s = new THREE.Shape(); s.moveTo(-aw / 2, 0); s.lineTo(aw / 2, 0); s.lineTo(aw / 2, ah - ar); s.absarc(aw / 2 - ar, ah - ar, ar, 0, HALF); s.lineTo(-aw / 2 + ar, ah); s.absarc(-aw / 2 + ar, ah - ar, ar, HALF, PI); s.lineTo(-aw / 2, 0); return s; };
    k.at(x, 0, z, ry, () => {
      niche(-w / 2 - 0.12, w / 2 + 0.12, h + 0.12, 0.95, '#F6D9B4'); k.box(w - 0.2, 0.03, 0.012, '#FFE3B4', 0, h + 0.03, -1.115, { m: M.warm, r: 0 }); for (let i = 0; i < 4; i++) k.box(0.05, 0.014, 0.004, '#E59A62', 0, 0.12 + i * 0.09, -1.122, { r: 0, rz: i % 2 ? 0.5 : -0.5 });
      const bow = (ow, oh, or, iw, ih, ir) => { const s = new THREE.Shape(); s.moveTo(ow / 2, 0); s.lineTo(ow / 2, oh - or); s.absarc(ow / 2 - or, oh - or, or, 0, HALF); s.lineTo(-ow / 2 + or, oh); s.absarc(-ow / 2 + or, oh - or, or, HALF, PI); s.lineTo(-ow / 2, 0); s.lineTo(-iw / 2, 0); s.lineTo(-iw / 2, ih - ir); s.absarc(-iw / 2 + ir, ih - ir, ir, PI, HALF, true); s.lineTo(iw / 2 - ir, ih); s.absarc(iw / 2 - ir, ih - ir, ir, HALF, 0, true); s.lineTo(iw / 2, 0); return s; };
      const rim = bow(w + 0.13, h + 0.065, r + 0.01, w - 0.03, h - 0.015, r - 0.015); k.plate(0, 0, 0.034, 0, '#DFC1A2', 0, 0, 0.013, { shape: rim, bev: 0.006, curve: 14, m: 'oak', cast: true });
      const lin = bow(w + 0.004, h + 0.002, r, w - 0.026, h - 0.013, r - 0.013); k.plate(0, 0, 0.18, 0, C.oak2, 0, 0, -0.092, { shape: lin, bev: 0, curve: 14, m: 'oak' });
      k.box(w - 0.03, 0.008, 0.2, C.steel, 0, 0.004, -0.08, { m: 'steel', r: 0.002 });
      k.top(w - 0.04, 0.4, 0.011, 0.05, '#E6B08A', 0, 0.0065, 0.27, { m: 'cloth', bev: 0.003 }); k.top(w - 0.1, 0.34, 0.003, 0.03, '#F6E3C8', 0, 0.0125, 0.27, { m: 'cloth', bev: 0.001 }); for (let i = 0; i < 3; i++) k.box(w - 0.2, 0.002, 0.018, '#E6B08A', 0, 0.0148, 0.19 + i * 0.08, { m: 'cloth', r: 0 });
      k.at(0, h + 0.17, 0, 0, () => { k.plate(0.5, 0.125, 0.016, 0.03, '#FFFBF3', 0, 0, 0.01, { ...SAT, bev: 0.004 }); stick('crew', 0.45, 0, 0, 0.0186); for (const s of [-1, 1]) k.cyl(0.005, 0.005, 0.004, C.steel, s * 0.236, 0, 0.0195, { m: 'steel', rx: HALF, n: 10 }); });
      k.at(w / 2 + 0.13, 0.42, 0, 0, () => { k.plate(0.06, 0.085, 0.014, 0.014, '#30394E', 0, 0, 0.007, SAT); k.cyl(0.015, 0.015, 0.006, '#F0A566', 0, -0.006, 0.0155, { rx: HALF, n: 18, m: 'satin' }); k.box(0.02, 0.003, 0.002, '#7FD6B4', 0, 0.027, 0.0148, { m: M.dim, r: 0 }); });       // 矮矮的一只刷卡器，够得着
    });
    const g = group(root, x, 0, z, ry), lw = w - 0.036; small = leafOf(g, -lw / 2, -0.05, 1, q => {
      const s = arch(lw, h - 0.026, r - 0.02), cy = 0.5, p = new THREE.Path(); p.absarc(0, cy, 0.105, 0, PI * 2); s.holes.push(p); q.plate(0, 0, 0.034, 0, '#EDB58D', lw / 2, 0.006, 0, { shape: s, bev: 0.005, curve: 16, m: 'satin', cast: true });
      for (const t of [-1, 1]) { q.ring(0.108, 0.012, '#FFF6E8', lw / 2, cy + 0.006, t * 0.017, { ...SAT, n: 36, k: 8 }); q.plate(lw - 0.12, 0.15, 0.003, 0.02, '#D9DDE2', lw / 2, 0.115, t * 0.0185, { m: 'steel', bev: 0.001 }); q.cyl(0.013, 0.013, 0.02, '#4A556B', lw - 0.075, 0.36, t * 0.026, { rx: HALF, n: 14, m: 'steel' }); q.ball(0.021, '#4A556B', lw - 0.075, 0.36, t * 0.046, { n: 16, m: 'satin' }); }
      q.cyl(0.105, 0.105, 0.006, '#E8F4F4', lw / 2, cy + 0.006, 0, { rx: HALF, n: 32, m: 'glass' }); q.box(0.012, 0.2, 0.012, '#FFF6E8', lw / 2, cy + 0.006, 0, SAT); q.box(0.2, 0.012, 0.012, '#FFF6E8', lw / 2, cy + 0.006, 0, SAT); for (const y of [0.16, 0.56]) q.cyl(0.009, 0.009, 0.07, C.steel, 0.004, y, 0.02, { m: 'steel', n: 10 });
    });
  }

  // ================================================================ 卷帘：一格一幅，各放各的
  const sunH = V(L.sun.day[0], 0, L.sun.day[2]).normalize(), [ex, , ez] = L.cams.board.pos, look = Math.atan2(L.cams.board.look[0] - ex, -(L.cams.board.look[2] - ez)), top = H - 0.066; let habit = 0;
  cells.forEach((c, i) => {
    const { w } = c, x = w.a[0] + w.ux * (c.x0 + c.pw / 2), z = w.a[1] + w.uz * (c.x0 + c.pw / 2), a = Math.atan2(x - ex, -(z - ez)), face = Math.max(0, -(sunH.x * w.nx + sunH.z * w.nz)); if (!i || R() < 0.55) habit = R();                                // 相邻几幅常常是同一个人放的，放得差不多高
    const off = b => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))), d = 0.16 + face * 0.42 + habit * (0.2 + 0.55 * face) + (R() < 0.35 ? (R() - 0.5) * 0.18 : 0);
    c.rest = c.want ?? (off(L.tower.az) < 0.3 || off(look) < 0.24 ? 0.05 + R() * 0.03 : off(look) < 0.55 ? Math.min(d, 0.34) : d);
  });
  const cloth = W.airy(new THREE.MeshStandardMaterial({ color: '#CFCBC2', emissive: '#FFFFFF', emissiveIntensity: 0, roughness: 1, side: THREE.DoubleSide, transparent: true, opacity: 0.88 })), sheetG = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0);
  const fabric = new THREE.InstancedMesh(sheetG, cloth, Math.max(1, cells.length)), hem = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.026, 0.016), surf('satin'), Math.max(1, cells.length)); hem.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(72).fill(0.68), 3));
  for (const m of [fabric, hem]) { m.castShadow = m === fabric; m.receiveShadow = true; m.frustumCulled = false; root.add(m); }
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), UP = V(0, 1, 0); cells.forEach((c, i) => { const { w } = c, x = w.a[0] + w.ux * c.x + w.nx * 0.145, z = w.a[1] + w.uz * c.x + w.nz * 0.145; _q.setFromAxisAngle(UP, w.ry); fabric.setMatrixAt(i, _m.compose(V(x, top, z), _q, V(c.pw, c.rest, 1))); hem.setMatrixAt(i, _m.compose(V(x, top - c.rest - 0.012, z), _q, V(c.pw, 1, 1))); });

  // ================================================================ 玻璃：几乎看不见，边上一圈很淡的亮，夜里映出屋里的灯带。屋里的隔断多两道跟着视线走的斜光，看得出有玻璃
  const strips = lines.slice(0, 8), glassMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color() }, uA: { value: 0 }, uNight: { value: 0 }, uLine: { value: vecs(8, strips.map(l => new THREE.Vector4(l.x0, l.z0, l.x1, l.z1))) }, uLy: { value: Array.from({ length: 8 }, (_, i) => (strips[i] ? strips[i].y ?? H : 0)) } },
    vertexShader: 'attribute vec4 aE; varying vec4 e; varying vec3 p, n; void main(){ p = position; n = normal; e = aE; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec4 e; varying vec3 p, n; uniform vec3 uC; uniform float uA, uNight, uLy[8]; uniform vec4 uLine[8];
      void main(){ vec3 I = normalize(p - cameraPosition), R = reflect(I, normalize(n)); float c = abs(dot(I, normalize(n))), fr = pow(1.0 - c, 3.0), d = min(min(e.x, e.z - e.x), min(e.y, e.w - e.y)), g = (p.x + p.z) * 0.7 + p.y * 0.5;
        float a = uA * (0.22 + 1.5 * fr) + uA * 0.45 * smoothstep(0.12, 0.0, abs(fract(g * 0.27) - 0.4)) * smoothstep(0.3, 2.4, p.y), inn = step(1.5, length(n)), rim = (0.2 + 0.18 * inn) * smoothstep(0.012, 0.0, d) + 0.05 * smoothstep(0.09, 0.0, d);
        float t = (e.x + e.y * 0.42) / (e.z + e.w * 0.42) + (R.x - R.z) * 0.22, s = smoothstep(0.26, 0.29, t) * smoothstep(0.47, 0.44, t) + 0.7 * smoothstep(0.5, 0.515, t) * smoothstep(0.56, 0.545, t); a += inn * (0.075 * s * smoothstep(0.1, 1.6, e.y) + 0.12 * fr) * (1.0 - 0.45 * uNight); vec3 col = mix(uC, vec3(0.78, 0.94, 0.92), rim / (rim + a + 1e-4)); a += rim * (1.0 - 0.6 * uNight);
        float k = 0.0; if (R.y > 0.005) for (int i = 0; i < 8; i++) { if (uLy[i] <= 0.0) break; vec3 q = p + R * ((uLy[i] - p.y) / R.y); vec2 s = uLine[i].zw - uLine[i].xy, v = q.xz - uLine[i].xy; float t = clamp(dot(v, s) / dot(s, s), 0.0, 1.0); k += 1.0 - smoothstep(0.03, 0.11, length(v - s * t)); }
        k = min(k, 1.0) * uNight * (0.10 + 0.6 * fr); float w = uNight * (0.018 + 0.1 * fr); a += k + w; col = mix(col, vec3(1.0, 0.86, 0.64), (k + w) / max(a, 1e-4)); gl_FragColor = vec4(col, min(a, 0.55));
        #include <colorspace_fragment>
      }` });
  { const p = [], n = [], e = []; for (const [q, [a, u, w, y0, y1]] of panes.entries()) { const g = q < facade ? 1 : 2, X = a[0] + u.ux * w, Z = a[1] + u.uz * w, h = y1 - y0; for (const [i, j] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) { p.push(i ? X : a[0], j ? y1 : y0, i ? Z : a[1]); n.push(u.nx * g, 0, u.nz * g); e.push(i * w, j * h, w, h); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('aE', new THREE.Float32BufferAttribute(e, 4)); const m = new THREE.Mesh(g, glassMat); m.renderOrder = 2; m.name = 'glass'; m.frustumCulled = false; root.add(m); }

  // ================================================================ 光柱：很淡的几片，顺着太阳方向从窗口斜下来
  const bp = [], bl = [], bi = [], seg = 5; let bn = 0;
  for (const c of cells) if (-(sunH.x * c.w.nx + sunH.z * c.w.nz) > 0.12) { const m = Math.max(2, Math.round(c.pw / 0.36)); span(m, j => {
    const s = c.x + ((j + 0.5) / m - 0.5) * c.pw, x = c.w.a[0] + c.w.ux * s, z = c.w.a[1] + c.w.uz * s, a = bn * (seg + 1) * 2; for (let q = 0; q <= seg; q++) for (let i = 0; i < 2; i++) { bp.push(x, i ? top - c.rest : 0.16, z); bl.push(q / seg, i, bn * 0.618 % 1); } span(seg, q => { const v = a + q * 2; bi.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }); bn++;
  }); }
  const beamGeo = new THREE.BufferGeometry(); beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); beamGeo.setAttribute('aL', new THREE.Float32BufferAttribute(bl, 3)); beamGeo.setIndex(bi);
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uDir: { value: V(-1, -1, 0) }, uC: { value: new THREE.Color() }, uA: { value: 0 } },
    vertexShader: 'attribute vec3 aL; varying vec3 vL, p; uniform vec3 uDir; void main(){ vL = aL; p = position + uDir * aL.x * min(position.y / max(-uDir.y, 0.05), 6.5); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }',
    fragmentShader: `varying vec3 vL, p; uniform vec3 uC; uniform float uA;
      void main(){ if (p.x < ${f(B.x0)} || p.x > ${f(B.x1)} || p.z < ${f(B.z0)} || p.z > ${f(B.z1)}) discard; float d = distance(p, cameraPosition);
        float a = uA * (0.55 + 0.45 * vL.z) * pow(max(1.0 - vL.x, 0.0), 1.4) * smoothstep(0.0, 0.25, vL.y) * (1.0 - smoothstep(0.8, 1.0, vL.y)) * smoothstep(0.4, 2.0, d); gl_FragColor = vec4(uC * a, 1.0); }` });
  const beams = new THREE.Mesh(beamGeo, beamMat); beams.frustumCulled = false; beams.renderOrder = 5; root.add(beams);

  U.tHalo.value = haloTex(); k.done();

  // ================================================================ 每帧
  let on = 1; const doors = { big: [0, 0], small: [0, 0] }, mul = (c, v) => c.multiplyScalar(v);
  const update = dt => {
    U.uPix.value = 2 * Math.tan(W.camera.fov * PI / 360) / Math.max(1, W.renderer?.domElement.height ?? 900);
    on = damp(on, W.power ?? 1, 2.2, dt || 1); const dead = 1 - on;
    mul(byTime(M.lamp.color, '#FFFFFF', '#FFF1DC', '#FFEBCF'), lerp(numByTime(2.0, 1.6, 1.6), numByTime(0.62, 0.4, 0.16), dead)); mul(byTime(M.warm.color, '#FFF6E6', '#FFEBCB', '#FFE2B8'), lerp(numByTime(1.05, 1.45, 1.85), numByTime(0.6, 0.35, 0.14), dead)); mul(M.dim.color.set('#FFFFFF'), lerp(numByTime(0.9, 0.9, 0.9), 0.25, dead));
    mul(byTime(U.uHalo.value, '#FFFFFF', '#FFE9CC', '#FFE3BE'), numByTime(0.1, 0.27, 0.43) * on);
    lit.color.setScalar(numByTime(0.95, 1, 1.05)); mul(byTime(U.uWash.value, '#FFF0D8', '#FFD9A6', '#FFD09A'), numByTime(0.28, 0.75, 1.0) * on);
    byTime(U.uSkyHi.value, '#D6E9FB', '#A79BDC', '#26336E'); byTime(U.uSkyLo.value, '#F6F6F2', '#FFAE84', '#5A5488'); byTime(glassMat.uniforms.uC.value, '#FFFFFF', '#FFE0CC', '#9FB0F0'); glassMat.uniforms.uA.value = numByTime(0.045, 0.045, 0.03); glassMat.uniforms.uNight.value = numByTime(0, 0.3, 1) * on;
    byTime(cloth.emissive, '#FFFDF6', '#FFC79A', '#5C64A8'); cloth.emissiveIntensity = numByTime(0.14, 0.2, 0.03);
    const sun = W.lights?.sun; beams.visible = W.env.night < 0.98 && !!sun; if (beams.visible) { beamMat.uniforms.uDir.value.copy(sun.position).sub(sun.target.position).normalize().negate(); beamMat.uniforms.uC.value.copy(sun.color); beamMat.uniforms.uA.value = numByTime(0.035, 0.05, 0); }
    for (const n of ['big', 'small']) { const d = doors[n]; if (Math.abs(d[0] - d[1]) < 1e-4) continue; d[0] = damp(d[0], d[1], n === 'big' ? 4.5 : 8, dt); if (n === 'big') leaves.forEach((g, i) => { g.rotation.y = (i ? -1 : 1) * d[0] * 1.45; }); else if (small) small.rotation.y = d[0] * 1.75; }
  };
  update(0);
  return {
    crewDoor(v) { doors.small[1] = clamp(v); },                              // 小助手的门：0 关、1 开（往走廊那边推）
    door(v) { doors.big[1] = clamp(v); },
    ground(x, z) {                                                           // 脚下踩着什么：carpet、wood、stone
      if (L.props.some(p => { if (p.k !== 'rug') return false; const s = Math.sin(p.ry ?? 0), c = Math.cos(p.ry ?? 0), a = x - p.x, b = z - p.z; return Math.abs(a * c - b * s) < p.w / 2 && Math.abs(a * s + b * c) < p.d / 2; })) return 'carpet';
      if (Math.hypot(x - L.boss.x, z - L.boss.z) < L.boss.plat) return 'wood';
      let q = kindAt(x, z); for (const l of LV) if (inPoly(l.pts, x, z)) q = l.c ?? 'carpet';
      const m = (FLOOR[q] ?? FLOOR.carpet)[0]; return m === 'terrazzo' ? 'stone' : m;
    },
    update,
  };

  // ================================================================ 贴图
  function zonePts(z) { return z.pts ? z.pts : z.r ? Array.from({ length: 96 }, (_, i) => [z.x + Math.sin(i / 96 * PI * 2) * z.r, z.z + Math.cos(i / 96 * PI * 2) * z.r]) : [[z.x0, z.z0], [z.x1, z.z0], [z.x1, z.z1], [z.x0, z.z1]]; }
  function haloTex() {                                                      // 顶上每一点离最近的灯多远，算成一张亮度图：嵌灯两侧 0.8 米内化开，吊灯按离顶的高度摊开
    const nx = 160, nz = 160, a = new Uint8Array(nx * nz), glow = (d, h) => (h > 0.15 ? (h * h / (h * h + d * d)) ** 1.5 : (1 - clamp(d / 0.85)) ** 2);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = B.x0 + (i + 0.5) / nx * B.w, z = B.z0 + (j + 0.5) / nz * B.d; let v = 0; for (const l of lines) v = Math.max(v, glow(toLine(l, x, z), H - (l.y ?? H)));
      for (const o of L.ceiling.rings) { const big = o.r > 1.6; v = Math.max(v, glow(Math.abs(Math.hypot(x - o.x, z - o.z) - o.r), big ? 0 : H - (o.y ?? H - 0.65)) * (big ? 1 : 0.35)); }
      for (const p of plates) v = Math.max(v, glow(Math.hypot(Math.max(Math.abs(x - p.x) - 0.28, 0), Math.max(Math.abs(z - p.z) - 0.28, 0)), 0)); a[j * nx + i] = v * 255;
    }
    const t = new THREE.DataTexture(a, nx, nz, THREE.RedFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
  }
  function terraTex() {                                                     // 水磨石，1 米见方：大中小三档碎石子挤在一起，缝里是米白水泥
    const t = canvasTex(1024, 1024, (g, w) => {
      const r = rng(29), put = [], tone = [['#EFEAE0', 34], ['#C9C0B2', 24], ['#B3A896', 16], ['#C4A988', 12], ['#8E8A84', 9], ['#5C5D61', 5]], pick = () => { let v = r() * 100; for (const [c, n] of tone) if ((v -= n) < 0) return c; return tone[0][0]; };
      g.fillStyle = '#D8D1C5'; g.fillRect(0, 0, w, w);
      for (const [n, a, b, gap] of [[95, 8, 13, 1.02], [900, 3.6, 7, 0.98], [7000, 1.1, 2.6, 0.95]]) { const big = put.length; for (let i = 0; i < n; i++) {
        const R = a + r() * r() * (b - a), x = r() * w, y = r() * w; if ((a > 3 ? put : put.slice(0, big)).some(p => { let dx = Math.abs(p[0] - x), dy = Math.abs(p[1] - y); dx = Math.min(dx, w - dx); dy = Math.min(dy, w - dy); return dx * dx + dy * dy < ((p[2] + R) * gap) ** 2; })) continue;
        put.push([x, y, R]); const m = 5 + (r() * 3 | 0), q = r() * 7, s = 0.62 + r() * 0.38, k = r() * 3, P = Array.from({ length: m }, (_, i) => { const e = q + (i + (r() - 0.5) * 0.6) / m * Math.PI * 2, l = R * (0.86 + r() * 0.24), u = Math.cos(e) * l, v = Math.sin(e) * l * s; return [u * Math.cos(k) - v * Math.sin(k), u * Math.sin(k) + v * Math.cos(k)]; });
        g.fillStyle = pick(); g.globalAlpha = 0.72 + r() * 0.28; for (const ox of [-w, 0, w]) for (const oy of [-w, 0, w]) { const X = x + ox, Y = y + oy; if (X < -20 || X > w + 20 || Y < -20 || Y > w + 20) continue; g.beginPath(); P.forEach(p => g.lineTo(X + p[0], Y + p[1])); g.closePath(); g.fill(); }
      } } g.globalAlpha = 1;
    }, { aniso: 16 }).tex; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  }
  function pileTex() {                                                      // 圈绒：25 厘米见方，一个个小毛圈
    const t = canvasTex(512, 512, (g, w) => { const r = rng(31), n = 84, s = w / n; g.fillStyle = '#7d7d7d'; g.fillRect(0, 0, w, w); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = 150 + r() * 95 | 0, x = (i + 0.5 + (r() - 0.5) * 0.7) * s, y = (j + 0.5 + (i % 2) * 0.5 + (r() - 0.5) * 0.6) * s; g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.ellipse(x, y, s * 0.36, s * 0.56, (r() - 0.5) * 0.8, 0, 7); g.fill(); } }, { aniso: 16 }).tex; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  }
  function mineralTex() {                                                   // 矿棉板：细针眼加短裂纹，60 厘米见方
    const t = canvasTex(512, 512, (g, w) => { const r = rng(17); g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, w, w); for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(120,116,108,${0.1 + r() * 0.28})`; const q = 0.5 + r() * 0.9; g.fillRect(r() * w, r() * w, q, q); } g.strokeStyle = 'rgba(120,116,108,.3)'; for (let i = 0; i < 150; i++) { let x = r() * w, y = r() * w; g.lineWidth = 0.7 + r() * 0.9; g.beginPath(); g.moveTo(x, y); for (let j = 0; j < 3; j++) { x += (r() - 0.5) * 9; y += (r() - 0.5) * 9; g.lineTo(x, y); } g.stroke(); } }).tex; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  }
  function limeTex() {                                                      // 哑光石灰石，1.8 米见方：顺着一个方向的淡层纹，加零星的小孔洞
    const t = canvasTex(1024, 1024, (g, w) => { const r = rng(43); g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, w, w); const wrap = (y, fn) => { fn(y); if (y < 60) fn(y + w); if (y > w - 60) fn(y - w); };
      for (let i = 0; i < 46; i++) { const y = r() * w, a = 2 + r() * 9, p = r() * 7, n = 1 + (r() * 2 | 0), c = r() < 0.5 ? '#A08C76' : r() < 0.6 ? '#8E8C8A' : '#FFFFFF', al = 0.012 + r() * 0.03, lw = 6 + r() * 60; wrap(y, y => { g.strokeStyle = c; g.globalAlpha = al; g.lineWidth = lw; g.beginPath(); for (let x = -8; x <= w + 8; x += 16) g.lineTo(x, y + Math.sin(x / w * PI * 2 * n + p) * a + Math.sin(x / w * PI * 10 + p * 3) * 1.5); g.stroke(); }); }
      for (let i = 0; i < 16; i++) { const R = 90 + r() * 90, x = R + r() * (w - R * 2), y = R + r() * (w - R * 2), q = g.createRadialGradient(x, y, 0, x, y, R); q.addColorStop(0, r() < 0.6 ? 'rgba(150,130,106,.09)' : 'rgba(255,255,255,.3)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.globalAlpha = 1; g.fillStyle = q; g.fillRect(x - R, y - R, R * 2, R * 2); }
      for (let i = 0; i < 26; i++) { const x = r() * w, y = 80 + r() * (w - 160), n = 6 + r() * 26 | 0; for (let j = 0; j < n; j++) { const s = 0.6 + r() * r() * 3.4; g.globalAlpha = 0.12 + r() * 0.24; g.fillStyle = r() < 0.75 ? '#7E6A54' : '#FFFDF6'; g.beginPath(); g.ellipse((x + (r() - 0.5) * 420 + w) % w, y + (r() - 0.5) * 34, s * 1.5, s * 0.62, (r() - 0.5) * 0.3, 0, 7); g.fill(); } }
      g.globalAlpha = 0.09; for (let i = 0; i < 9000; i++) { g.fillStyle = r() < 0.6 ? '#6E5F4E' : '#FFFFFF'; g.fillRect(r() * w, r() * w, 1.5, 1.5); } g.globalAlpha = 1; }, { aniso: 8 }).tex; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  }
  function seamTex() { const t = canvasTex(128, 4, (g, w, h) => { const q = g.createLinearGradient(0, 0, w, 0); [[0, '#808080'], [0.4, '#808080'], [0.47, '#ffffff'], [0.53, '#ffffff'], [0.6, '#808080'], [1, '#808080']].forEach(s => q.addColorStop(...s)); g.fillStyle = q; g.fillRect(0, 0, w, h); }).tex; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; return t; }
  function printSheet(reg) {                                                // 所有印刷的东西画在一张图上：出口灯、疏散图、房间名牌、小门的牌子
    Object.assign(reg, { exit: [0, 0, 512, 200], plan: [0, 208, 768, 546], hydrant: [520, 0, 384, 120], temp: [912, 0, 112, 112], crew: [520, 128, 384, 76] }); L.rooms.slice(0, 5).forEach((z, i) => { reg['room-' + z.id] = [i % 5 * 200, 772, 196, 180]; });
    const more = EN ? zh`员工通道` + zh`疏散示意图` + zh`消火栓` + zh`安全出口` + zh`● 您在这里` : '';
    needFont(`60px ${FONT.head}`, '员工通道疏散示意图消火栓' + L.rooms.map(z => z.name).join('') + more); needFont(`700 30px ${FONT.body}`, '安全出口您在这里疏散示意图消火栓' + L.rooms.map(z => z.name).join('') + more);
    return canvasTex(1024, 1024, g => {
      const at = (n, fn) => { if (!reg[n]) return; const [x, y, w, h] = reg[n]; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); g.textBaseline = 'middle'; g.textAlign = 'center'; fn(w, h); g.restore(); };
      g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, 1024, 1024);
      at('exit', (w, h) => { g.fillStyle = '#138A5E'; g.fillRect(0, 0, w, h); g.fillStyle = g.strokeStyle = '#F7FFFA'; g.lineCap = g.lineJoin = 'round'; g.fillRect(62, 26, 84, 148); g.fillStyle = '#138A5E'; g.fillRect(72, 36, 64, 138); g.fillStyle = '#F7FFFA'; g.beginPath(); g.arc(122, 58, 13, 0, 7); g.fill(); g.lineWidth = 17; const ln = (...p) => { g.beginPath(); p.forEach(q => g.lineTo(...q)); g.stroke(); }; ln([112, 84], [100, 118]); g.lineWidth = 11; ln([112, 84], [138, 100], [154, 88]); ln([110, 82], [86, 92], [80, 112]); g.lineWidth = 13; ln([100, 118], [124, 136], [120, 164]); ln([100, 118], [88, 146], [62, 152]); g.font = `700 ${EN ? 104 : 62}px ${FONT.body}`; g.fillText(zh`安全出口`, 330, EN ? 104 : 84); if (!EN) { g.font = `700 26px ${FONT.code}`; g.fillText('EXIT', 330, 146); } });
      at('hydrant', (w, h) => { g.fillStyle = '#F3F0E9'; g.fillRect(0, 0, w, h); g.fillStyle = '#C8402F'; g.font = `700 ${EN ? 66 : 78}px ${FONT.body}`; g.fillText(zh`消火栓`, w / 2, h / 2 + 4, w - 24); });
      at('temp', (w, h) => { g.fillStyle = '#20283B'; roundRect(g, 4, 4, w - 8, h - 8, 14); g.fill(); g.fillStyle = '#EAF2FF'; g.font = `500 46px ${FONT.code}`; g.fillText('24', w / 2 - 8, 50); g.font = `500 20px ${FONT.code}`; g.fillText('°C', w / 2 + 32, 40); g.fillStyle = '#7F8CA8'; g.fillRect(24, 82, 64, 5); g.fillStyle = '#EAF2FF'; g.fillRect(24, 82, 36, 5); });
      at('crew', (w, h) => { g.fillStyle = '#FFFBF3'; g.fillRect(0, 0, w, h); g.fillStyle = '#EE7B57'; g.save(); g.translate(48, 38); roundRect(g, -25, -18, 50, 32, 5); g.fill(); g.fillRect(-33, -6, 9, 11); g.fillRect(24, -6, 9, 11); for (const x of [-20, -9, 4, 15]) g.fillRect(x, 12, 6, 11); g.fillStyle = '#2B2036'; g.fillRect(-12, -9, 5, 10); g.fillRect(7, -9, 5, 10); g.restore(); g.fillStyle = '#1E2A5A'; g.font = `50px ${FONT.head}`; g.fillText(zh`员工通道`, 228, 41, 280); });
      L.rooms.forEach(z => at('room-' + z.id, (w, h) => { g.fillStyle = '#FDFBF6'; g.fillRect(0, 0, w, h); g.fillStyle = '#1E2A5A'; const rows = EN ? z.name.split(' ') : [z.name], two = rows.length > 1; let px = two ? 46 : 54; g.textAlign = 'left'; do g.font = `${px}px ${FONT.head}`; while (rows.some(t => g.measureText(t).width > w - 28) && (px -= 2) > 20); rows.forEach((t, i) => g.fillText(t, 14, two ? 42 + i * 50 : 56)); g.fillStyle = '#59657C'; g.font = `500 21px ${FONT.code}`; if (!two) g.fillText('MEETING', 15, 100); g.fillStyle = '#E4DED2'; roundRect(g, 14, 126, w - 28, 28, 14); g.fill(); g.fillStyle = '#8FB7A0'; roundRect(g, 14, 126, (w - 28) / 2, 28, 14); g.fill(); }));
      at('plan', (w, h) => {
        g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, w, h); g.fillStyle = '#138A5E'; g.fillRect(0, 0, w, 64); g.fillStyle = '#FFFFFF'; g.font = `700 36px ${FONT.body}`; g.textAlign = 'left'; g.fillText(zh`疏散示意图`, 24, 34);
        const s = Math.min((w - 60) / B.w, (h - 110) / B.d), X = x => w / 2 + (x - B.cx) * s, Y = z => 80 + (h - 100) / 2 + (z - B.cz) * s, path = p => { g.beginPath(); p.forEach(q => g.lineTo(X(q[0]), Y(q[1]))); g.closePath(); };
        path(outline); g.fillStyle = '#F4F6F4'; g.fill(); g.fillStyle = '#D5DBE2'; for (const t of L.desks) { g.save(); g.translate(X(t.x), Y(t.z)); g.rotate(-t.ry); g.fillRect(-L.desk.w * s / 2, -L.desk.d * s / 2, L.desk.w * s - 1.5, L.desk.d * s); g.restore(); } g.strokeStyle = '#C2CAD4'; g.lineWidth = L.boss.deep * s; g.beginPath(); g.arc(X(L.boss.x), Y(L.boss.z), (L.boss.r - L.boss.deep / 2) * s, HALF - L.boss.ry - L.boss.arc * PI / 360, HALF - L.boss.ry + L.boss.arc * PI / 360); g.stroke();
        g.strokeStyle = '#3B4356'; g.lineWidth = 5; for (const z of L.rooms) for (const q of side(z)) { g.beginPath(); g.moveTo(X(q[1][0]), Y(q[1][1])); g.lineTo(X(q[2][0]), Y(q[2][1])); g.stroke(); } path(outline); g.lineWidth = 7; g.stroke();
        const o = I.door, a = L.anchors.crew; g.strokeStyle = '#19A974'; g.lineWidth = 7; g.setLineDash([16, 9]); g.beginPath(); g.moveTo(X(a.x), Y(a.z)); g.lineTo(X(L.start.x), Y(L.start.z)); g.lineTo(X(o.x), Y(o.z)); g.stroke(); g.setLineDash([]); g.fillStyle = '#C8402F'; g.beginPath(); g.arc(X(o.x + Math.sin(o.ry) * 0.5), Y(o.z + Math.cos(o.ry) * 0.5), 9, 0, 7); g.fill(); g.textAlign = 'right'; g.font = `700 24px ${FONT.body}`; g.fillStyle = '#FFFFFF'; g.fillText(zh`● 您在这里`, w - 24, 34);
      });
    });
  }
}
