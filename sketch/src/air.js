// 屋里的光。进门时把整间屋子算一遍：天光、窗外地面的反光、照进来的太阳、灯带、环形灯，各自在墙地顶之间弹三次，存成一格一格的小光场；
// 之后每个像素只查一次表，靠窗亮、往里暗、天花被窗边的地面映亮、木地板把暖色弹到墙脚，都是算出来的。换时段只是换各份光的颜色和多少。
// 用法：airy(material)，不动的东西都套上，看起来才在同一间屋里。混光的配方在 stage.js。
import { THREE, W } from 'cw/core.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const [NX, NY, NZ] = [18, 5, 18], C = 6;                                  // 光场的格子数；六份光：天光、窗下的反光、白天的太阳、黄昏的太阳、灯带、环形灯
const vol = new THREE.Data3DTexture(new Uint16Array(NX * NY * NZ * 12), NX, NY, NZ * 3); Object.assign(vol, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
export const air = {
  uVol: { value: vol }, uB0: { value: new THREE.Vector3() }, uB1: { value: new THREE.Vector3(1, 1, 1) },
  uAO: { value: null }, uSeen: { value: new THREE.Matrix4() }, uAOsize: { value: new THREE.Vector3(1, 1, 0) },     // 上一帧画面算出来的接触阴影，按世界坐标找回去；第三个数是开关
  uSunUp: { value: 1 },                                                                                          // 斜阳几乎贴着地走，照实算地上的光斑很淡；朝上的面多给几倍，光和影子才分得开
  uTop: { value: null }, uTopAt: { value: new THREE.Vector4(0, 0, 1, 1) },                                       // 从天花往下看的高度图（抹开了的），知道头顶有没有桌面
};

const PARS = `
varying vec3 vAir; uniform highp sampler3D uVol; uniform vec3 uB0, uB1, uAOsize; uniform sampler2D uAO, uTop; uniform mat4 uSeen; uniform vec4 uTopAt; uniform float uSunUp;
float airOne(vec4 s, vec3 n){ float l = length(s.xyz) + 1e-5, k = min(l / max(s.w, 1e-5), 0.95), p = 1.0 + 2.0 * k, a = (1.0 - k) / (1.0 + k); return s.w * (a + (1.0 - a) * (p + 1.0) * pow(0.5 + 0.5 * dot(n, s.xyz) / l, p)); }
vec3 airLight(vec3 p, vec3 n){
  const vec3 N = vec3(${NX}.0, ${NY}.0, ${NZ}.0); vec3 c = (clamp((p + n * 0.28 - uB0) / (uB1 - uB0), 0.0, 1.0) * (N - 1.0) + 0.5) / N; c.z /= 3.0;
  vec3 e = vec3(airOne(texture(uVol, c), n), airOne(texture(uVol, c + vec3(0.0, 0.0, 1.0 / 3.0)), n), airOne(texture(uVol, c + vec3(0.0, 0.0, 2.0 / 3.0)), n)); float l = max(e.r, max(e.g, e.b)), h = max(l - 0.8, 0.0);
  return e * (l - h + h / (1.0 + h * 1.1)) / max(l, 1e-4); }                  // 窗边比屋里亮好几倍，像眼睛适应那样压一压，窗边不糊、里面不暗
vec3 airBox(vec3 r){ vec3 q = mix(uB0, uB1, step(vec3(0.0), r)), t = (q - vAir) / (r + sign(r) * 1e-4 + 1e-6); return vAir + r * max(min(min(t.x, t.y), t.z), 0.0) - vec3(0.5 * (uB0.x + uB1.x), 1.4, 0.5 * (uB0.z + uB1.z)); }   // 反射打到这间屋子的哪面墙，窗的倒影才落在对的地方
float airUnder(){ return smoothstep(0.03, 0.62, texture2D(uTop, (vAir.xz - uTopAt.xy) * uTopAt.zw).r - vAir.y); }
float airNear(){                                                           // 半分辨率放大回来：只认深度对得上的邻居，边上不会有黑边
  if (uAOsize.z < 0.5) return 1.0; vec4 q = uSeen * vec4(vAir, 1.0); vec2 u = (q.xy / q.w * 0.5 + 0.5) * uAOsize.xy - 0.5; if (q.w < 0.0 || any(lessThan(u, vec2(-1.0))) || any(greaterThan(u, uAOsize.xy))) return 1.0;
  ivec2 i = ivec2(floor(u)), m = ivec2(uAOsize.xy) - 1; vec2 f = fract(u); float s = 0.0, w = 0.0;
  for (int k = 0; k < 4; k++) { ivec2 o = ivec2(k & 1, k >> 1); vec2 t = texelFetch(uAO, clamp(i + o, ivec2(0), m), 0).rg, b = mix(1.0 - f, f, vec2(o)); float g = b.x * b.y * exp(-60.0 * abs(t.y - q.w) / q.w) + 1e-6; s += t.x * g; w += g; }
  return mix(1.0, s / w, smoothstep(1e-5, 2e-3, w)); }
vec3 airTint(float x, vec3 c){ return max(vec3(x), ((x * (2.0404 * c - 0.3324) + (-4.7951 * c + 0.6417)) * x + (2.7552 * c + 0.6903)) * x); }   // 浅色的角落会自己弹亮一点，不发脏
`;
const swap = (s, a, b) => { if (!s.includes(a)) throw new Error('three 的着色器变了：' + a); return s.replace(a, b); };
const CH = THREE.ShaderChunk;
const ENV = swap(swap(swap(CH.envmap_physical_pars_fragment, 'textureLod( envMap, envMapRotation * worldNormal, ENVMAP_MAX_LOD )', 'vec4( airLight(vAir, worldNormal), 1.0 )'), 'return PI * envMapColor.rgb * envMapIntensity;', 'return PI * envMapColor.rgb;'),
  'envMapRotation * reflectVec, roughnessToMip( roughness )', 'airBox(reflectVec), roughnessToMip( roughness )');
// 前五盏点光是天花上的灯，只往下照，桌子底下照不到；第二盏平行光只给没套这层的东西用
const LIGHTS = swap(swap(swap(swap(CH.lights_fragment_begin, 'getPointLightInfo( pointLight, geometryPosition, directLight );', `getPointLightInfo( pointLight, geometryPosition, directLight );
		#if UNROLLED_LOOP_INDEX < 5
		directLight.color *= smoothstep(-0.05, 0.5, dot(directLight.direction, airUp)) * airLamp;
		#endif`), 'getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
		#if UNROLLED_LOOP_INDEX > 0
		directLight.color = vec3(0.0);
		#else
		directLight.color *= airLift;
		#endif`), 'irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );', ''),
'vec3 radiance = getIndirectLightRadiance( reflect( - geometryViewDir, radianceNormal ), radianceNormal, material.roughness );', 'vec3 radiance = vec3( 0.0 );');

export function airy(m) {
  if (m.userData.airy || !m.isMeshStandardMaterial) return m; m.userData.airy = true;
  const was = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    was?.call(m, s, r); Object.assign(s.uniforms, air);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAir;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 q = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nq = instanceMatrix * q;\n#endif\nvAir = (modelMatrix * q).xyz; }');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + PARS).replace('#include <envmap_physical_pars_fragment>', ENV)
      .replace('#include <lights_fragment_begin>', 'vec3 airUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz; float airDark = airUnder(), airLamp = 1.0 - 0.85 * airDark, airLift = mix(1.0, uSunUp, smoothstep(0.5, 0.95, dot(normal, airUp)));\n' + LIGHTS)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
      reflectedLight.directSpecular /= airLift;
      { float ao = airNear(); reflectedLight.indirectDiffuse *= airTint(ao * mix(1.0, 0.42, airDark), material.diffuseContribution); reflectedLight.indirectSpecular *= ao * mix(1.0, 0.45, airDark); reflectedLight.directDiffuse *= mix(1.0, ao, 0.3); }`);
  };
  const key = m.customProgramCacheKey; m.customProgramCacheKey = () => 'air|' + (key === THREE.Material.prototype.customProgramCacheKey ? '' : key.call(m));
  return m;
}
W.airy = airy;
// 印着字的面用：灯再亮，最亮也只到纸本来的颜色，不然墨字会被照灰
W.inky = src => src.replace('#include <opaque_fragment>', '{ const vec3 L = vec3(.2126, .7152, .0722); outgoingLight *= min(1., 1.03 * max(dot(diffuseColor.rgb, L), .012) / max(dot(outgoingLight, L), 1e-4)); }\n#include <opaque_fragment>');

// ---- 算光 ----
const lin = c => { const q = new THREE.Color(c); return [q.r, q.g, q.b]; };
const calm = a => { const l = a[0] * 0.3 + a[1] * 0.6 + a[2] * 0.1; return a.map(v => l + (v - l) * 0.28); };                 // 弹起来的颜色压淡：人眼会自己校白，照实算满屋都是橙的
const inPoly = (P, x, z) => { let k = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) k = !k; return k; };
const WALL = { wall: '#FBF6EC', slat: '#C9A070', stone: '#F1EADF', panel: '#E7DCCB', dark: '#59657C', glass: '#3A4152' }, FLOOR = { wood: '#DDBB92', stone: '#EDE8DF', dark: '#5B6A86', light: '#B5C0CC', terrazzo: '#D9D3C8' };

export function bakeRoom(L, suns) {                                       // suns：白天和黄昏的太阳在哪边（单位向量）
  const H = L.room.h, B = L.box, S = 0.9, sill = 0.12, head = H - 0.2, P = [], win = [], lamps = [[], []];
  const floorAt = (x, z) => { let c = '#9AA8BA'; for (const f of L.floor.zones) if (f.pts ? inPoly(f.pts, x, z) : f.r ? Math.hypot(x - f.x, z - f.z) < f.r : x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1) c = FLOOR[f.kind] ?? c; return calm(lin(c)).map((v, i) => v * 0.68 + [0.70, 0.67, 0.62][i] * 0.32); };   // 地上摆着浅色家具，匀进去一些
  const nx = Math.ceil(B.w / S), nz = Math.ceil(B.d / S), sx = B.w / nx, sz = B.d / nz, white = lin('#FBFAF6');
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const x = B.x0 + (i + 0.5) * sx, z = B.z0 + (j + 0.5) * sz; if (!L.inside(x, z, 0.02)) continue; const u = [sx / 2, 0, 0], v = [0, 0, sz / 2]; P.push({ p: [x, 0, z], n: [0, 1, 0], a: sx * sz, c: floorAt(x, z), u, v }, { p: [x, H, z], n: [0, -1, 0], a: sx * sz, c: white, u, v }); }
  for (const w of L.walls) {
    const n = Math.ceil(w.len / (w.kind === 'glass' ? 0.75 : S)), m = w.kind === 'glass' ? 5 : Math.round(H / S), du = w.len / n, y0 = w.kind === 'glass' ? sill : 0, dy = ((w.kind === 'glass' ? head : H) - y0) / m;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const k = (i + 0.5) * du, q = { p: [w.a[0] + w.ux * k, y0 + (j + 0.5) * dy, w.a[1] + w.uz * k], n: [w.nx, 0, w.nz], a: du * dy, c: calm(lin(WALL[w.kind] ?? WALL.wall)), u: [w.ux * du / 2, 0, w.uz * du / 2], v: [0, dy / 2, 0] }; if (w.kind === 'glass') win.push(q); else P.push(q); }
  }
  // 灯：天花上的灯带，加总管头顶那一圈
  const boss = L.boss, main = [...L.ceiling.rings].sort((a, b) => Math.hypot(a.x - boss.x, a.z - boss.z) - Math.hypot(b.x - boss.x, b.z - boss.z))[0];
  const put = (to, x, y, z, k) => { if (L.inside(x, z, 0.1)) to.push([x, Math.min(y, H - 0.08), z, k]); };
  const busy = (x, z) => { let m = 9; for (const t of L.desks) m = Math.min(m, Math.hypot(t.x - x, t.z - z)); return 0.5 + 0.5 * Math.min(1, Math.max(0, (2.6 - m) / 1.2)); };      // 过道和休息角的灯调暗一档，光集中在工位上
  for (const [x0, z0, x1, z1, y] of L.ceiling.lines) { const l = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(l / 0.7)); for (let i = 0; i < n; i++) { const x = x0 + (x1 - x0) * (i + 0.5) / n, z = z0 + (z1 - z0) * (i + 0.5) / n; put(lamps[0], x, y ?? H, z, l / n * busy(x, z)); } }
  for (const o of L.ceiling.rings) { const l = Math.PI * 2 * o.r, n = Math.max(12, Math.round(l / 0.7)); for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; put(lamps[o === main ? 1 : 0], o.x + Math.sin(a) * o.r, o.y ?? H, o.z + Math.cos(a) * o.r, l / n); } }
  for (const q of L.rooms) { const w = q.x1 - q.x0, l = q.z1 - q.z0; if ((q.h ?? H) < H - 0.05 || w < 1 || l < 1 || L.ceiling.lines.some(([x0, z0, x1, z1]) => { const x = (x0 + x1) / 2, z = (z0 + z1) / 2; return x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1; })) continue; for (const s of [0.3, 0.7]) for (const o of [-0.4, 0.4]) put(lamps[0], w > l ? q.x0 + w * s : q.x0 + w / 2 + o, H, w > l ? q.z0 + l / 2 + o : q.z0 + l * s, 1.1); }      // 会议室顶上那两块平板灯（room.js 画的）
  if (lamps[0].length < 8) for (const [x, , z] of [...L.lights.crew, ...L.lights.room]) put(lamps[0], x, H, z, 2);
  if (!lamps[1].length) lamps[1].push([boss.x, H - 0.6, boss.z, 1]);

  // 太阳从哪面窗、多高的地方穿进来
  const hit = (p, d) => { let t = 1e9, on = null; for (const w of L.walls) { const v = d[0] * w.nx + d[2] * w.nz; if (v > -1e-4) continue; const k = -((p[0] - w.a[0]) * w.nx + (p[2] - w.a[1]) * w.nz) / v; if (k > -0.01 && k < t) { t = k; on = w; } } const y = p[1] + d[1] * t; return on?.kind === 'glass' && y > sill && y < head ? 1 : 0; };
  // 一点往外看：每个光源从哪个方向来、多强。f(份, 方向x, y, z, 强度)
  const look = (x, y, z, f) => {
    for (const q of win) { const dx = q.p[0] - x, dy = q.p[1] - y, dz = q.p[2] - z, r2 = dx * dx + dy * dy + dz * dz, r = Math.sqrt(r2) + 1e-6, c = -(dx * q.n[0] + dz * q.n[2]) / r; if (c <= 0) continue; const w = 0.88 * q.a * c / (r2 + q.a * 0.32), up = Math.min(1, Math.max(0, dy / r * 6 + 0.4)); f(0, dx / r, dy / r, dz / r, w * up); f(1, dx / r, dy / r, dz / r, w * (1 - up)); }
    for (let g = 0; g < 2; g++) for (const q of lamps[g]) { const dx = q[0] - x, dy = q[1] - y, dz = q[2] - z, r2 = dx * dx + dy * dy + dz * dz, r = Math.sqrt(r2) + 1e-6, s = dy / r; f(4 + g, dx / r, s, dz / r, q[3] * (Math.max(s, 0) + (g ? 0.22 : 0.05)) / (r2 + 0.12)); }
  };
  const n = P.length, direct = new Float32Array(n * C), G = C * 3;
  P.forEach((q, i) => {
    const [a, b, c] = q.n; look(q.p[0] + a * 0.05, q.p[1] + b * 0.05, q.p[2] + c * 0.05, (g, x, y, z, w) => { direct[i * C + g] += w * Math.max(0, x * a + y * b + z * c) / Math.PI; });
    suns.forEach((d, g) => { const k = Math.max(0, d[0] * a + d[1] * b + d[2] * c); if (k > 0) for (const s of [-0.7, 0, 0.7]) for (const t of [-0.7, 0, 0.7]) direct[i * C + 2 + g] += k / 9 * hit([q.p[0] + q.u[0] * s + q.v[0] * t, q.p[1] + q.u[1] * s + q.v[1] * t, q.p[2] + q.u[2] * s + q.v[2] * t], d); });
  });
  // 四版的窗和灯多少不一样，先调到一样亮：天光和灯带按全屋地面的平均，环形灯按总管桌面
  const gain = new Float32Array(C).fill(1), mean = g => { let s = 0, k = 0; P.forEach((q, i) => { if (q.n[1] > 0.5) { s += direct[i * C + g]; k++; } }); return s / k; };
  gain[0] = gain[1] = 1 / (mean(0) + mean(1)); gain[4] = 1 / mean(4); { let s = 0; look(boss.x, 0.8, boss.z, (g, x, y, z, w) => { if (g === 5) s += w * Math.max(0, y) / Math.PI; }); gain[5] = 1 / s; }
  for (let i = 0; i < n; i++) for (let g = 0; g < C; g++) direct[i * C + g] *= gain[g];
  // 墙地顶互相弹三次
  const form = new Float32Array(n * n); for (let i = 0; i < n; i++) { const a = P[i]; for (let j = 0; j < i; j++) { const b = P[j], dx = b.p[0] - a.p[0], dy = b.p[1] - a.p[1], dz = b.p[2] - a.p[2], r2 = dx * dx + dy * dy + dz * dz, ca = dx * a.n[0] + dy * a.n[1] + dz * a.n[2], cb = -(dx * b.n[0] + dy * b.n[1] + dz * b.n[2]); if (ca <= 0.01 || cb <= 0.01) continue; const k = ca * cb / r2; form[i * n + j] = k * b.a / (Math.PI * r2 + b.a); form[j * n + i] = k * a.a / (Math.PI * r2 + a.a); } }
  const out = new Float32Array(n * G), sum = new Float32Array(G);
  for (let k = 0; k <= 3; k++) { const last = out.slice(); for (let i = 0; i < n; i++) { sum.fill(0); if (k) for (let j = 0; j < n; j++) { const f = form[i * n + j]; if (f > 1e-5) for (let c = 0; c < G; c++) sum[c] += f * last[j * G + c]; } for (let c = 0; c < G; c++) out[i * G + c] = P[i].c[c % 3] * (sum[c] + direct[i * C + (c / 3 | 0)]); } }
  // 屋里每一格四面八方来的光，存成"平均多亮 + 偏哪边"。贴着天花的那层不算嵌在顶上的灯：它们照不到天花
  const cells = NX * NY * NZ, V = new Float32Array(cells * G * 4), q0 = 1 / (4 * Math.PI), at = { x: 0, z: 0 };
  for (let k = 0, o = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++, o += G * 4) {
    at.x = B.x0 + B.w * i / (NX - 1); at.z = B.z0 + B.d * k / (NZ - 1); L.keep(at, 0.25); const x = at.x, y = Math.min(H - 0.12, Math.max(0.12, H * j / (NY - 1))), z = at.z;
    look(x, y, z, (g, dx, dy, dz, w) => { if (g > 3 && j === NY - 1 && dy > -0.05) return; w *= q0 * gain[g]; for (let c = 0; c < 3; c++) { const e = o + (g * 3 + c) * 4; V[e] += dx * w; V[e + 1] += dy * w; V[e + 2] += dz * w; V[e + 3] += w; } });
    for (let p = 0; p < n; p++) { const b = P[p], dx = b.p[0] - x, dy = b.p[1] - y, dz = b.p[2] - z, c = -(dx * b.n[0] + dy * b.n[1] + dz * b.n[2]); if (c <= 0) continue; const r2 = dx * dx + dy * dy + dz * dz, r = Math.sqrt(r2), w = q0 * b.a * c / r / (r2 + b.a * 0.32), ux = dx / r * w, uy = dy / r * w, uz = dz / r * w; for (let c2 = 0; c2 < G; c2++) { const l = out[p * G + c2]; if (l === 0) continue; const e = o + c2 * 4; V[e] += ux * l; V[e + 1] += uy * l; V[e + 2] += uz * l; V[e + 3] += w * l; } }
  }
  air.uB0.value.set(B.x0, 0, B.z0); air.uB1.value.set(B.x1, H, B.z1);

  // 混光：mix 是六份光各自的颜色乘多少（线性 RGB，18 个数）
  const half = THREE.DataUtils.toHalfFloat, data = vol.image.data, size = NX * NY * NZ * 4;
  const blend = mix => { for (let o = 0; o < cells; o++) for (let c = 0; c < 3; c++) for (let e = 0; e < 4; e++) { let s = 0; for (let g = 0; g < C; g++) s += mix[g * 3 + c] * V[(o * G + g * 3 + c) * 4 + e]; data[c * size + o * 4 + e] = half(s); } vol.needsUpdate = true; };

  // ---- 反射用的空屋子：墙地顶涂上刚算出来的亮度，窗是天和城，灯带是亮条 ----
  const scene = new THREE.Scene(), pos = [], idx = []; P.forEach((q, i) => { for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pos.push(q.p[0] + q.u[0] * s + q.v[0] * t, q.p[1] + q.u[1] * s + q.v[1] * t, q.p[2] + q.u[2] * s + q.v[2] * t); idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3); });
  const shell = new THREE.BufferGeometry(); shell.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); shell.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3)); shell.setIndex(idx); scene.add(new THREE.Mesh(shell, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  const see = { uUp: { value: new THREE.Color() }, uLow: { value: new THREE.Color() }, uEdge: { value: new THREE.Color() } };
  const pane = new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: see, vertexShader: 'varying vec3 p; varying vec2 q; void main(){ q = uv; p = (modelMatrix * vec4(position, 1.)).xyz - cameraPosition; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying vec3 p; varying vec2 q; uniform vec3 uUp, uLow, uEdge; void main(){ float h = normalize(p).y; float a = floor(atan(p.x, p.z) * 9.), t = fract(sin(a * 12.99) * 437.6); vec3 c = mix(uEdge, uUp, smoothstep(0., .35, h)); c = mix(mix(uLow, uEdge, .25), c, smoothstep(-.01, .01, h - .16 * t * t)); c = mix(uLow, c, smoothstep(-.03, .02, h)); float e = abs(fract(q.x) - .5); c *= 1. - .85 * smoothstep(.475, .485, e); gl_FragColor = vec4(c, 1.); }' });
  for (const w of L.glass) { const g = new THREE.PlaneGeometry(w.len, head - sill), k = Math.max(1, Math.round(w.len / (w.pitch ?? 1.5))); for (let i = 0; i < 4; i++) g.attributes.uv.setX(i, g.attributes.uv.getX(i) * k); const m = new THREE.Mesh(g, pane); m.position.set((w.a[0] + w.b[0]) / 2, (sill + head) / 2, (w.a[1] + w.b[1]) / 2); m.rotation.y = w.ry; scene.add(m); }
  const lampMats = [0, 1].map(() => new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), tubes = [[], []];      // 灯合成两件，不然乙版的弧形灯带切成一百小段，画一次反射就是六百多笔
  for (const [x0, z0, x1, z1, y] of L.ceiling.lines) tubes[0].push(new THREE.BoxGeometry(0.12, 0.04, Math.hypot(x1 - x0, z1 - z0)).rotateY(Math.atan2(x1 - x0, z1 - z0)).translate((x0 + x1) / 2, (y ?? H) - 0.03, (z0 + z1) / 2));
  for (const o of L.ceiling.rings) tubes[o === main ? 1 : 0].push(new THREE.TorusGeometry(o.r, 0.05, 6, 48).rotateX(Math.PI / 2).translate(o.x, (o.y ?? H) - 0.04, o.z));
  tubes.forEach((g, i) => { if (g.length) scene.add(new THREE.Mesh(mergeGeometries(g), lampMats[i])); });
  const paint = (mix, sky) => {
    const c = shell.attributes.color; for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { let s = 0; for (let g = 0; g < C; g++) s += mix[g * 3 + k] * out[i * G + g * 3 + k]; s *= P[i].n[1] > 0.5 ? 0.42 : P[i].n[1] < -0.5 ? 0.8 : 0.72; for (let v = 0; v < 4; v++) c.array[(i * 4 + v) * 3 + k] = s; } c.needsUpdate = true;
    see.uUp.value.copy(sky.up); see.uLow.value.copy(sky.low); see.uEdge.value.copy(sky.edge); for (const g of [0, 1]) { const o = 12 + g * 3, k = 9 / Math.max(0.35, mix[o]); lampMats[g].color.setRGB(mix[o], mix[o + 1], mix[o + 2]).multiplyScalar(k * Math.min(1, mix[o] * 4)); }      // 反射里的灯带要一直是亮条：铝、烤漆、关着的屏才有东西可映
  };
  return { blend, paint, scene, eye: new THREE.Vector3(B.cx, 1.4, B.cz) };
}

// ---- 接触阴影：从这一帧的深度算，下一帧用。半分辨率，两遍抹匀 ----
// 取深度要点名取哪一个像素：半分辨率的正中，正好落在原图两个像素的分界上，按位置去取会一会儿取这边、一会儿取那边。1440 行高的全屏，每隔 90 行就踩错一行，抹开以后是一条条淡淡的横纹
const quad = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)), null), flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); quad.frustumCulled = false;
export const passes = [], pass = (fragmentShader, uniforms, o = {}) => { const m = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms, vertexShader: 'varying vec2 v; void main(){ v = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'varying vec2 v;\n' + fragmentShader, ...o }); passes.push(m); return m; };
export const compilePasses = (r, to, last) => { const g = new THREE.Scene(); for (const m of passes) if ((m === last) === !to) g.add(new THREE.Mesh(quad.geometry, m)); r.setRenderTarget(to); const p = r.compileAsync(g, flat); r.setRenderTarget(null); return p; };      // 后期那几遍也提前编译。最后一遍直接画到屏幕上，参数不一样，要分开
export const draw = (r, m, to) => { quad.material = m; r.setRenderTarget(to); r.render(quad, flat); };

export function makeAO(r) {
  const o = { type: THREE.HalfFloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }, a = new THREE.WebGLRenderTarget(4, 4, o), b = a.clone();
  const near = pass(`uniform highp sampler2D tD; uniform vec4 uP; uniform vec2 uS, uNF; uniform float uK;
    vec3 at(vec2 u){ ivec2 s = textureSize(tD, 0), i = clamp(ivec2(floor(u)), ivec2(0), s - 1); float z = uNF.x * uNF.y / (uNF.y - texelFetch(tD, i, 0).r * (uNF.y - uNF.x)); return vec3(((vec2(i) + .5) / vec2(s) * 2. - 1. + uP.zw) * uP.xy * z, -z); }
    void main(){ vec2 m = floor(gl_FragCoord.xy) * 2. + .5; vec3 p = at(m); if (-p.z > 40.) { gl_FragColor = vec4(1., -p.z, 0., 1.); return; }
      vec3 l = p - at(m - vec2(2., 0.)), g = at(m + vec2(2., 0.)) - p, d = p - at(m - vec2(0., 2.)), t = at(m + vec2(0., 2.)) - p; vec3 n = normalize(cross(m.x > 1. && abs(l.z) < abs(g.z) ? l : g, m.y > 1. && abs(d.z) < abs(t.z) ? d : t));
      float R = .55, px = min(R / uP.y / -p.z * .5 * uS.y, uS.y * .3), ph = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2832, s = 0.;
      for (int i = 0; i < 18; i++) { float k = (float(i) + .5) / 18., c = ph + float(i) * 2.399963; vec3 q = at(m + vec2(cos(c), sin(c)) * max(k * k * px, 1. + float(i) * .45) * 2.) - p; float q2 = dot(q, q), f = max(1. - q2 / (R * R), 0.); s += f * f * (1. + 2.4 * exp(-q2 * 90.)) * max(dot(q, n) - .003 * -p.z - .0008 * p.z * p.z - .002, 0.) / sqrt(q2 + .0001); }
      gl_FragColor = vec4(.25 + .75 * exp(-uK * s / 18.), -p.z, 0., 1.); }`, { tD: { value: null }, uP: { value: new THREE.Vector4() }, uS: { value: new THREE.Vector2() }, uNF: { value: new THREE.Vector2() }, uK: { value: 16 } });
  const soft = pass(`uniform highp sampler2D tA; uniform vec2 uE; void main(){ vec2 c = texture2D(tA, v).rg; float s = c.r, w = 1.; for (int i = -4; i <= 4; i++) { if (i == 0) continue; vec2 t = textureLod(tA, v + uE * float(i), 0.).rg; float k = exp(-float(i * i) * .09 - 45. * abs(t.y - c.y) / c.y); s += t.r * k; w += k; } gl_FragColor = vec4(s / w, c.y, 0., 1.); }`, { tA: { value: null }, uE: { value: new THREE.Vector2() } });
  let on = true; air.uAO.value = a.texture;
  return {
    size(w, h) { w = Math.max(2, w >> 1); h = Math.max(2, h >> 1); a.setSize(w, h); b.setSize(w, h); near.uniforms.uS.value.set(w, h); air.uAOsize.value.set(w, h, 0); },
    set on(v) { on = v; if (!v) air.uAOsize.value.z = 0; }, get on() { return on; }, miss() { air.uAOsize.value.z = 0; },
    render(depth, cam) {
      if (!on) return; const e = cam.projectionMatrix.elements, u = near.uniforms, { x: w, y: h } = u.uS.value; u.tD.value = depth; u.uP.value.set(1 / e[0], 1 / e[5], e[8], e[9]); u.uNF.value.set(cam.near, cam.far); draw(r, near, a);
      soft.uniforms.tA.value = a.texture; soft.uniforms.uE.value.set(1 / w, 0); draw(r, soft, b); soft.uniforms.tA.value = b.texture; soft.uniforms.uE.value.set(0, 1 / h); draw(r, soft, a);
      air.uSeen.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); air.uAOsize.value.z = 1;
    },
  };
}

// ---- 俯视的高度图：桌子底下、柜子脚边那种大片的暗，画面之外的东西也算数 ----
export function makeTop(r, scene, L) {
  const S = 512, B = L.box, m = 0.8, w = B.w + m * 2, d = B.d + m * 2, y = 2.25, cam = new THREE.OrthographicCamera(-w / 2, w / 2, d / 2, -d / 2, 0, y + 0.1); cam.position.set(B.cx, y, B.cz); cam.up.set(0, 0, -1); cam.lookAt(B.cx, 0, B.cz); cam.updateMatrixWorld(); cam.layers.set(9);
  const rt = new THREE.WebGLRenderTarget(S, S, { depthTexture: new THREE.DepthTexture(S, S), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), o = { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false }, a = new THREE.WebGLRenderTarget(S / 2, S / 2, o), b = a.clone(), over = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
  const soft = pass(`uniform highp sampler2D tD; uniform vec2 uE; uniform float uY; void main(){ float s = 0., w = 0.; for (int i = -8; i <= 8; i++) { float k = exp(-float(i * i) / 34.), h = textureLod(tD, v + uE * float(i), 0.).r; if (uY > 0.) h = min((1. - h) * uY - .1, 1.05); s += k * h; w += k; } gl_FragColor = vec4(s / w); }`, { tD: { value: null }, uE: { value: new THREE.Vector2() }, uY: { value: 0 } });
  air.uTop.value = a.texture; air.uTopAt.value.set(B.cx - w / 2, B.cz + d / 2, 1 / w, -1 / d);
  return () => {
    const was = scene.overrideMaterial; scene.overrideMaterial = over; r.setRenderTarget(rt); r.clear(); r.render(scene, cam); scene.overrideMaterial = was;
    const e = 0.055, u = soft.uniforms; u.tD.value = rt.depthTexture; u.uE.value.set(e / w, 0); u.uY.value = y + 0.1; draw(r, soft, b); u.tD.value = b.texture; u.uE.value.set(0, e / d); u.uY.value = 0; draw(r, soft, a); r.setRenderTarget(null);
  };
}

// ---- 投影子的替身：硬的东西（不管在哪、动不动）攒进一两个大网格，影子和俯视图各画一两次就完，不用一件件来 ----
// 主画面照旧画原物；替身只在那两遍里露面。会变形的（她的身子、小助手的方块）还是自己投
export function makeCast(r, scene) {
  let bins = [], round = 0, fresh = 0; const kept = new Map(), loose = new Map(), busy = new WeakSet();
  const rigid = o => !o.isSkinnedMesh && !o.isInstancedMesh && !o.isBatchedMesh && !o.customDepthMaterial && !Array.isArray(o.material) && !(o.material.alphaTest > 0) && o.material.side !== THREE.BackSide && !o.morphTargetInfluences && o.geometry.attributes.position?.isBufferAttribute && o.geometry.drawRange.count === Infinity && !busy.has(o);
  const scan = () => { let n = 0; round++; scene.traverseVisible(o => { if (!o.isMesh || !o.castShadow || o.userData.standIn) return; let q = kept.get(o); if (q && (q.geo !== o.geometry || q.ver !== o.geometry.attributes.position.version)) { q.b.setVisibleAt(q.id, false); kept.delete(o); busy.add(o); q = null; } if (!q && !(q = loose.get(o))) { loose.set(o, q = { m: null, n: -1, v: -1, hard: rigid(o) }); } if (q.hard) n++; q.seen = round; }); fresh = n > 8 ? fresh + 1 : 0; };
  const drop = b => { scene.remove(b); b.geometry.dispose(); b.material.dispose(); b.dispose(); };
  const stash = (list, k) => {
    if (!list.length) return; const size = o => (o.geometry.index ?? o.geometry.attributes.position).count, m = new THREE.MeshBasicMaterial({ side: k ? THREE.DoubleSide : THREE.FrontSide }), b = new THREE.BatchedMesh(list.length, list.reduce((s, o) => s + size(o), 0), 0, m);
    b.sortObjects = b.perObjectFrustumCulled = b.frustumCulled = b.visible = false; b.castShadow = true; b.userData.standIn = true; b.name = 'stand-in'; b.raycast = () => {}; b.layers.enable(9);
    for (const o of list) { const p = o.geometry.attributes.position, i = o.geometry.index, n = size(o), a = new Float32Array(n * 3); if (!i && p.array instanceof Float32Array && p.itemSize === 3) a.set(p.array.subarray(0, n * 3)); else for (let v = 0; v < n; v++) { const w = i ? i.getX(v) : v; a[v * 3] = p.getX(w); a[v * 3 + 1] = p.getY(w); a[v * 3 + 2] = p.getZ(w); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); const id = b.addInstance(b.addGeometry(g)); b.setMatrixAt(id, o.matrixWorld); kept.set(o, { b, id, geo: o.geometry, ver: p.version, m: o.matrixWorld.clone(), on: true, seen: round }); }
    scene.add(b); bins.push(b);
  };
  const pack = () => {
    bins.forEach(drop); bins = []; kept.clear(); loose.clear(); fresh = 0; scene.updateMatrixWorld(); const two = [[], []];
    scene.traverseVisible(o => { if (o.isMesh && o.castShadow && rigid(o)) two[o.material.side === THREE.DoubleSide ? 1 : 0].push(o); }); two.forEach(stash);
  };
  // 后来的一批单独攒成一小包，不动原来那一大包（整个重攒要三十毫秒，画面会顿一下）；整包的主人都走了，就把那包扔掉
  const more = () => {
    const live = new Set(), two = [[], []]; for (const q of kept.values()) if (q.seen === round) live.add(q.b);
    bins = bins.filter((b, i) => { if (i < 2 || live.has(b)) return true; for (const [o, q] of kept) if (q.b === b) kept.delete(o); drop(b); return false; }); if (bins.length > 12) return pack();
    for (const [o, q] of loose) if (q.hard && q.seen === round) { two[o.material.side === THREE.DoubleSide ? 1 : 0].push(o); loose.delete(o); } fresh = 0; two.forEach(stash);
  };  const gap = (a, b, n) => { let d = 0; for (let i = 0; i < n; i++) { const k = Math.abs(a[i] - b[i]); if (k > d) d = k; } return d; };
  // 从上次画影子到现在，动得最多的那件挪了多远（米）
  const api = { shifted: false, pack,
    moved() {
      if (bins.length || round < 2) scan(); if (fresh > 90 && bins.length) { more(); api.shifted = true; return 1; } let d = 0;      // 新来了一批、又待住了：重新攒一次。纸条飞来飞去那种不算
      for (const [o, q] of kept) { const on = q.seen === round, k = on !== q.on ? 1 : on ? gap(o.matrixWorld.elements, q.m.elements, 16) : 0; if (k > 0.02) api.shifted = true; if (k > d) d = k; }
      for (const [o, q] of loose) {
        if (q.seen !== round) { d = 1; loose.delete(o); continue; } if (d > 0.035) continue;
        if (o.isSkinnedMesh) { const B = o.skeleton.bones; if (!q.m) d = 1; else for (let i = 0; i < B.length; i++) { const e = B[i].matrixWorld.elements; d = Math.max(d, Math.abs(e[12] - q.m[i * 3]), Math.abs(e[13] - q.m[i * 3 + 1]), Math.abs(e[14] - q.m[i * 3 + 2])); } }
        else { if (!q.m || gap(o.matrixWorld.elements, q.m, 16) > 0.002) d = 1; if (o.isInstancedMesh && d < 1) { if (o.count !== q.n) d = 1; else if (o.instanceMatrix.version !== q.v) d = Math.max(d, gap(o.instanceMatrix.array, q.a, o.count * 16)); } }
      }
      return d;
    },
    // 记下这次画影子时各自在哪
    note() {
      for (const [o, q] of kept) { const on = q.seen === round; if (on !== q.on) { q.b.setVisibleAt(q.id, on); q.on = on; } if (on && !q.m.equals(o.matrixWorld)) { q.m.copy(o.matrixWorld); q.b.setMatrixAt(q.id, q.m); } }
      for (const [o, q] of loose) { if (o.isSkinnedMesh) { const B = o.skeleton.bones; q.m ??= new Float32Array(B.length * 3); B.forEach((b, i) => { const e = b.matrixWorld.elements; q.m[i * 3] = e[12]; q.m[i * 3 + 1] = e[13]; q.m[i * 3 + 2] = e[14]; }); } else { q.m ??= new Float32Array(16); q.m.set(o.matrixWorld.elements); if (o.isInstancedMesh) { const n = o.count * 16; if (!q.a || q.a.length < n) q.a = new Float32Array(o.instanceMatrix.array.length); q.a.set(o.instanceMatrix.array.subarray(0, n)); q.n = o.count; q.v = o.instanceMatrix.version; } } }
    },
    swap(on) { if (on) api.note(); for (const b of bins) b.visible = on; for (const [o, q] of kept) if (q.on) o.castShadow = !on; },
  };
  const paint = r.shadowMap.render; r.shadowMap.render = (l, s, c) => { if (!r.shadowMap.needsUpdate || s !== scene) return paint.call(r.shadowMap, l, s, c); api.swap(true); paint.call(r.shadowMap, l, s, c); api.swap(false); };      // three 先定好主画面要画什么，再画影子，所以在这儿换人不影响主画面
  return api;
}
