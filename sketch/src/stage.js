// 渲染器、灯光、昼夜、后期。其他模块不要自己加投影灯。
// 屋里的基础光来自 air.js 算好的光场，下面的"份量"就是它落在白色桌面上的亮度（1 = 白墙正好 sRGB 240 上下）：
//            天光  窗下反光  太阳   灯带  环形灯 | 补光：环形灯 入口 工位  曝光  泛光
//   白天     0.44   0.27    4.5   0.62  0.34  |        0.8   0.3  0.3  1.00  0.16
//   黄昏     0.18   0.08    6.4   0.54  0.36  |        2.8   0.6  0.8  1.02  0.30
//   夜里     0.05   0.03    0.25  0.78  0.66  |        5.4   1.0  3.0  1.06  0.40
import { THREE, W, bus, byTime, numByTime, damp, clamp, tween } from 'cw/core.js';
import { air, bakeRoom, makeAO, makeTop, makeCast, pass, draw, compilePasses } from 'cw/air.js';

const T = {
  day: { sun: ['#FFF1D8', 4.5], up: ['#EDF4FF', 0.44], low: ['#F3F5F6', 0.27], lamp: ['#F8FAFF', 0.62], ring: ['#FFF6EA', 0.34] },
  dusk: { sun: ['#FFAE62', 6.4], up: ['#CECCEE', 0.18], low: ['#FFE4D0', 0.08], lamp: ['#FCFBF6', 0.54], ring: ['#FFE8CC', 0.36] },
  night: { sun: ['#9DB2FF', 0.25], up: ['#6C7CC4', 0.05], low: ['#A79AB8', 0.03], lamp: ['#FFFAF4', 0.78], ring: ['#FFE8CB', 0.66] },
};
const TIMES = ['day', 'dusk', 'night'];

// 影子用五乘五的软边，不用自带的随机取样（那个近看有噪点）
const CH = THREE.ShaderChunk, cut = CH.shadowmap_pars_fragment, from = cut.indexOf('float phi = interleavedGradientNoise'), to = cut.indexOf(') * 0.2;', from);
if (from > 0 && to > from) CH.shadowmap_pars_fragment = cut.slice(0, from) + `vec2 g = shadowCoord.xy * shadowMapSize + 0.5, b = floor(g), s = g - b; vec4 z = vec4((b - 1.0) * texelSize, shadowCoord.z, 0.0);
				vec3 wu = vec3(4.0 - 3.0 * s.x, 7.0, 1.0 + 3.0 * s.x), wv = vec3(4.0 - 3.0 * s.y, 7.0, 1.0 + 3.0 * s.y), ou = (vec3((3.0 - 2.0 * s.x) / wu.x - 2.0, (3.0 + s.x) / 7.0, s.x / wu.z + 2.0) + 0.5) * texelSize.x, ov = (vec3((3.0 - 2.0 * s.y) / wv.x - 2.0, (3.0 + s.y) / 7.0, s.y / wv.z + 2.0) + 0.5) * texelSize.y;
				shadow = 0.0; for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) shadow += wu[i] * wv[j] * texture( shadowMap, vec3( z.xy + vec2( ou[i], ov[j] ), z.z ) );
				shadow /= 144.0;` + cut.slice(to + 8);

export async function init() {
  const r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: W.q.has('shot') });
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false;
  r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1;
  r.domElement.id = 'view'; document.body.prepend(r.domElement);
  W.renderer = r;
  r.domElement.addEventListener('webglcontextrestored', () => location.reload());   // 显卡重置过：画布贴图都丢了，重新进一遍最干净
  const { scene, camera, layout: L } = W, P = L.lights, B = L.box, H = L.room.h, SUN = Object.fromEntries(TIMES.map(n => [n, new THREE.Vector3(...L.sun[n]).normalize()]));

  const sun = new THREE.DirectionalLight('#fff', 3); sun.castShadow = true; sun.target.position.set(B.cx, H / 2, B.cz);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.018; scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight('#fff', '#ccc', 1); scene.add(hemi);       // 这两盏只管没套 airy 的东西
  const fill = new THREE.DirectionalLight('#fff', 1); { const g = L.glass.reduce((s, w) => [s[0] - w.nx * w.len, s[1] - w.nz * w.len], [0, 0]); fill.position.set(g[0], 3, g[1]); } scene.add(fill);
  // 室内的灯数量固定（增减灯会让全部材质重新编译），只改强度。前五盏在 airy 里只往下照，换顺序要一起改
  const lamp = (x, y, z, c, dist) => { const l = new THREE.PointLight(c, 0, dist, 1.7); l.position.set(x, y, z); scene.add(l); return l; };
  const lights = {
    sun, hemi, fill,
    desk: lamp(...P.desk, '#FFE9CE', 7),             // 总管头顶的环形灯
    room: lamp(...P.room[0], '#FFE6C8', 9),          // 入口这边
    crew: P.crew.map(p => lamp(...p, '#FFE8CC', 8)), // 三排工位头顶各一盏
    screen: lamp(...P.screen, '#DDE6FF', 6),         // 大屏的光，强度由 screens 改 W.glow.screen
    vend: lamp(...P.vend, '#FFF6E8', 3.2),           // 贩卖机的光，由 gear 改 W.glow.vend
  };
  W.lights = lights; W.glow = { screen: 0.5, vend: 0 }; W.power = 1; let power = 1;   // W.power：断线、收工时调低，屋里的灯跟着暗

  // 太阳只能从窗进来：给实墙、楼板和窗顶的梁各立一片看不见的挡板，外壳自己投不投影都不会漏光
  { const pos = [], wallAt = (w, y0, y1) => { const e = 0.05, o = 0.05, p = [w.a[0] - w.nx * o - w.ux * e, w.a[1] - w.nz * o - w.uz * e], q = [w.b[0] - w.nx * o + w.ux * e, w.b[1] - w.nz * o + w.uz * e]; pos.push(p[0], y0, p[1], q[0], y0, q[1], q[0], y1, q[1], p[0], y0, p[1], q[0], y1, q[1], p[0], y1, p[1]); };
    for (const w of L.walls) if (w.kind === 'glass') { wallAt(w, H - 0.2, H + 0.1); wallAt(w, -0.3, 0.1); } else wallAt(w, -0.3, H + 0.1);
    const c = L.walls.map(w => { const x = w.a[0] - B.cx, z = w.a[1] - B.cz, k = 1 + 0.2 / Math.hypot(x, z); return [B.cx + x * k, B.cz + z * k]; }); for (let i = 1; i < c.length - 1; i++) for (const p of [c[0], c[i], c[i + 1]]) pos.push(p[0], H + 0.06, p[1]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide })); m.castShadow = true; m.frustumCulled = false; m.renderOrder = -99; m.name = 'sun-shutter'; scene.add(m); }

  const room = bakeRoom(L, [SUN.day.toArray(), SUN.dusk.toArray()]);

  // ---- 混光 ----
  const mix = new Float32Array(18), done = new Float32Array(18).fill(-1), shown = new Float32Array(18).fill(-1), c = new THREE.Color(), soft = new THREE.Color('#F4E6DA'), sky = { up: new THREE.Color(), low: new THREE.Color(), edge: new THREE.Color() };
  const tint = (n, i, k = 1) => { let s = 0; mix.fill(0, i, i + 3); for (const t of TIMES) { const [col, v] = T[t][n]; c.set(col); const e = W.env[t] * v * k; s += e; mix[i] += c.r * e; mix[i + 1] += c.g * e; mix[i + 2] += c.b * e; } return s; };
  const far = (a, b) => { let m = 0; for (let i = 0; i < 18; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
  const pm = new THREE.PMREMGenerator(r); let env = null;
  const reflect = () => {                                                  // 反射跟着时段重画一张
    byTime(sky.up, '#CFE4FF', '#B9A6E4', '#1B2350').multiplyScalar(numByTime(1.9, 1.0, 0.16)); byTime(sky.edge, '#FFFFFF', '#FFC48C', '#4A4A86').multiplyScalar(numByTime(2.2, 1.9, 0.3)); byTime(sky.low, '#C9D2DC', '#A8808E', '#5A4630').multiplyScalar(numByTime(0.8, 0.7, 0.3));
    room.paint(mix, sky); const old = env; env = pm.fromScene(room.scene, 0.012, 0.05, 60, { position: room.eye }); scene.environment = env.texture; old?.dispose(); shown.set(mix);
  };

  // ---- 画面：场景 → 泛光 → 一遍合成（色调、调色、暗角） ----
  let low = W.low; const hdr = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: low ? 2 : 4, depthTexture: new THREE.DepthTexture(4, 4) });
  const ao = makeAO(r), top = makeTop(r, scene, L); ao.on = W.q.get('ao') !== '0' && !low; sun.shadow.mapSize.setScalar(low ? 2048 : 4096);
  const LV = 6, chain = Array.from({ length: LV }, () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
  const down = pass(`uniform sampler2D t; uniform vec2 e; uniform float first; vec3 g(float x, float y){ vec3 c = min(texture2D(t, v + vec2(x, y) * e).rgb, 5.); if (first > .5) { float m = max(c.r, max(c.g, c.b)), k = clamp(m - 1.1, 0., .6); c *= max(k * k / 1.2, m - 1.4) / max(m, 1e-4); } return c; }
    void main(){ gl_FragColor = vec4((g(-1., -1.) + g(1., -1.) + g(-1., 1.) + g(1., 1.)) * .125 + (g(-2., 0.) + g(2., 0.) + g(0., 2.) + g(0., -2.)) * .0625 + g(0., 0.) * .25, 1.); }`, { t: { value: null }, e: { value: new THREE.Vector2() }, first: { value: 0 } });      // 只有 power 大于 1.4 的自发光才泛光
  const up = pass(`uniform sampler2D t; uniform vec2 e; void main(){ vec3 c = vec3(0.); for (int i = -1; i < 2; i++) for (int j = -1; j < 2; j++) c += texture2D(t, v + vec2(i, j) * e).rgb * float((2 - abs(i)) * (2 - abs(j))); gl_FragColor = vec4(c / 16. * .85, 1.); }`, { t: { value: null }, e: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
  const last = pass(`uniform sampler2D tMain, tGlow; uniform float uGlow, uExp, uSat, uCon, uVig, uDim; uniform vec3 uLift;
    void main(){ vec3 c = (texture2D(tMain, v).rgb + texture2D(tGlow, v).rgb * uGlow) * uExp;
      float x = min(c.r, min(c.g, c.b)); c -= x < .08 ? x - 6.25 * x * x : .04; float p = max(c.r, max(c.g, c.b)); if (p > .76) { float q = 1. - .0576 / (p - .52); c *= q / p; c = mix(vec3(q), c, 1. / (.15 * (p - q) + 1.)); }      // 和 three 的 Neutral 一样，城市那边按它反着算
      c = clamp(c, 0., 1.); c = mix(1.055 * pow(c, vec3(1. / 2.4)) - .055, c * 12.92, vec3(lessThanEqual(c, vec3(.0031308))));
      c = mix(c, c * c * (3. - 2. * c), uCon); float l = dot(c, vec3(.299, .587, .114)); c = mix(vec3(l), c, uSat); c += uLift * (1. - l) * (1. - l);
      c *= 1. - uVig * smoothstep(.42, .92, distance(v, vec2(.5))); c *= 1. - uDim * .45; c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.; gl_FragColor = vec4(c, 1.); }`,
  { tMain: { value: hdr.texture }, tGlow: { value: chain[0].texture }, uGlow: { value: 0.3 }, uExp: { value: 1 }, uSat: { value: 1.06 }, uCon: { value: 0.1 }, uLift: { value: new THREE.Color(0, 0, 0) }, uVig: { value: 0.1 }, uDim: { value: 0 } });
  W.grade = last.uniforms;

  // ---- 昼夜 ----
  let was = { ...W.env }, moving = null;
  const setTime = (name, instant) => {
    if (!SUN[name]) return;
    moving?.cancel(); was = { day: W.env.day, dusk: W.env.dusk, night: W.env.night }; W.env.name = name;
    const go = k => { for (const n of TIMES) W.env[n] = was[n] + ((n === name ? 1 : 0) - was[n]) * k; bus.emit('env', W.env); };
    if (instant) go(1); else moving = tween(1.6, go);
    bus.emit('time', name);
  };
  const dir = new THREE.Vector3(), aim = new THREE.Vector3(9, 9, 9), q = new THREE.Vector3(), corners = L.walls.flatMap(w => [[w.a[0], -0.1, w.a[1]], [w.a[0], H + 0.1, w.a[1]]]);
  let shadowDue = 2, topDue = 1, frame = 0, cast = null;
  const fit = () => {                                                      // 影子图刚好框住这间屋子，格子最细
    const s = sun.shadow.camera; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; s.position.copy(sun.position); s.lookAt(sun.target.position); s.updateMatrixWorld();
    for (const p of corners) { q.set(...p).applyMatrix4(s.matrixWorldInverse); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    Object.assign(s, { left: x0 - 0.1, right: x1 + 0.1, bottom: y0 - 0.1, top: y1 + 0.1, near: 1, far: 50 }); s.updateProjectionMatrix();
  };
  const apply = dt => {
    power = damp(power, W.power, 2.2, dt || 1);
    dir.set(0, 0, 0); for (const n of TIMES) dir.addScaledVector(SUN[n], W.env[n]); dir.normalize();
    if (dir.distanceToSquared(aim) > 1e-7) { aim.copy(dir); sun.position.copy(dir).multiplyScalar(25).add(sun.target.position); fit(); shadowDue = Math.max(shadowDue, 1); }
    byTime(sun.color, T.day.sun[0], T.dusk.sun[0], T.night.sun[0]); sun.intensity = numByTime(T.day.sun[1], T.dusk.sun[1], T.night.sun[1]);
    const lit = 0.12 + 0.88 * power; tint('up', 0); tint('low', 3); tint('lamp', 12, lit); tint('ring', 15, lit);
    // 夕阳落在哪儿哪儿才橙；弹到屋里深处的压淡，白墙还是白墙
    for (const [i, n, k, v] of [[6, 'day', 0.45, 1], [9, 'dusk', 0.8, 0.66]]) { c.set(T[n].sun[0]).lerp(soft, k).multiplyScalar(T[n].sun[1] * v / Math.PI * W.env[n]); mix[i] = c.r; mix[i + 1] = c.g; mix[i + 2] = c.b; }
    if (far(mix, done) > 0.002) { room.blend(mix); done.set(mix); }
    byTime(hemi.color, '#F4F6FF', '#F1E4E0', '#ECE4DA'); byTime(hemi.groundColor, '#E8D8C4', '#DCC2AA', '#9A8C82'); hemi.intensity = numByTime(2.2, 1.7, 1.5) * (0.5 + 0.5 * power);
    byTime(fill.color, '#E3F0FF', '#FFD6B8', '#8EA0E8'); fill.intensity = numByTime(0.5, 0.45, 0.15);
    lights.desk.intensity = numByTime(0.8, 2.8, 5.4) * power; lights.room.intensity = numByTime(0.3, 0.6, 1.0) * power; for (const l of lights.crew) l.intensity = numByTime(0.3, 0.8, 3.0) * power;
    air.uSunUp.value = clamp(0.55 / Math.max(aim.y, 0.05), 1, 2.0);
    lights.screen.intensity = damp(lights.screen.intensity, W.glow.screen * numByTime(0.6, 1.4, 2.4), 5, dt || 1);
    lights.vend.intensity = damp(lights.vend.intensity, W.glow.vend * numByTime(0.5, 0.9, 1.3), 5, dt || 1);
    r.toneMappingExposure = last.uniforms.uExp.value = numByTime(1.0, 1.02, 1.06);
    last.uniforms.uGlow.value = numByTime(0.16, 0.3, 0.4); last.uniforms.uVig.value = numByTime(0.06, 0.12, 0.16);
    last.uniforms.uLift.value.setRGB(numByTime(0.0, 0.010, 0.01), numByTime(0.0, 0.006, 0.01), numByTime(0.008, 0.017, 0.028));
  };

  const size = new THREE.Vector2(), eye = new THREE.Vector3(), look = new THREE.Quaternion(), still = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  const resize = () => {
    const s = clamp(Number(W.q.get('scale')) || W.scale || Math.min(devicePixelRatio, low ? 1 : 2), 0.4, 2);
    r.setPixelRatio(s); r.setSize(innerWidth, innerHeight); r.getDrawingBufferSize(size); hdr.setSize(size.x, size.y); ao.size(size.x, size.y); chain.forEach((t, i) => t.setSize(Math.max(2, size.x >> i + 1), Math.max(2, size.y >> i + 1)));
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); bus.emit('resize');
  };
  addEventListener('resize', resize); W.resize = resize; resize();
  r.info.autoReset = false;   // 一帧有好几遍绘制，自己清零才数得准
  setTime(W.q.get('time') || 'day', true); apply(0); reflect();

  // 一帧最多画一样额外的：反射、俯视图、影子各挑各的帧，最忙的一帧也不会突然翻倍
  cast = makeCast(r, scene);
  // 开门前的准备。着色器、贴图、几何第一次用到时都要停一下（着色器一个就几十毫秒），全放在开门画面底下做完：
  // 藏着的、换时段才出现的也算；分成小段，每段之间让开门画面动一下
  const frame1 = () => new Promise(res => { const id = setTimeout(res, 80); requestAnimationFrame(() => { clearTimeout(id); setTimeout(res); }); });
  const compile = (what, sec = 12) => { const was = r.getRenderTarget(); r.setRenderTarget(hdr); const p = r.compileAsync(what, camera, scene); r.setRenderTarget(was); return Promise.race([p, new Promise(res => setTimeout(res, sec * 1000))]).catch(() => {}); };      // 显卡驱动在别的线程里编译，这边只等
  const settle = async () => { const gl = r.getContext(), s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), t0 = performance.now(); gl.flush(); while (s && gl.getSyncParameter(s, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - t0 < 4000) await frame1(); gl.deleteSync(s); };      // 等显卡把手上的活干完
  const keep = () => { for (const p of r.info.programs) if (!p.kept) { p.kept = true; p.usedTimes++; } };                    // 卡片、名牌收掉时别把着色器也扔了，下次还要用
  const late = Promise.all([compilePasses(r, hdr, last), compilePasses(r, null, last)]).catch(() => {});
  async function warm(tell = () => {}) {
    const hid = [], mesh = [], none = [], loose = [], tex = new Set(), pick = v => { if (v?.isTexture && !v.isRenderTargetTexture && v.image) tex.add(v); };
    scene.traverse(o => {
      if (!o.visible && !o.userData.standIn) hid.push(o); if (!(o.isMesh || o.isPoints || o.isLine) || o.userData.standIn) return; mesh.push(o); if (o.isInstancedMesh && !o.count) none.push(o); if (o.frustumCulled) loose.push(o);
      for (const m of [o.material].flat()) { for (const k in m) pick(m[k]); if (m.uniforms) for (const k in m.uniforms) pick(m.uniforms[k]?.value); }
    });
    await Promise.all([compile(scene), late]); tell(0.5); let t0 = performance.now(), n = 0;
    for (const x of tex) { r.initTexture(x); n++; if (performance.now() - t0 > 14) { tell(0.5 + 0.2 * n / tex.size); await frame1(); t0 = performance.now(); } }
    for (const o of hid) o.visible = true; for (const o of none) o.count = 1; for (const o of loose) o.frustumCulled = false;
    const eye1 = camera.clone(false), port = hdr.viewport.clone(), lamps = []; eye1.layers.set(30); scene.traverse(o => { if (o.isLight) { lamps.push(o); o.layers.enable(30); } }); hdr.viewport.set(0, 0, 8, 8); r.shadowMap.needsUpdate = false;
    try {
      for (let i = 0; i < mesh.length;) {                                    // 只画八个像素见方，几何就都传上去了
        const some = []; let v = 0; while (i < mesh.length && some.length < 60 && v < 4e5) { v += mesh[i].geometry.attributes.position?.count ?? 0; some.push(mesh[i++]); }
        for (const o of some) o.layers.enable(30); r.setRenderTarget(hdr); r.render(scene, eye1); for (const o of some) o.layers.disable(30); tell(0.7 + 0.2 * i / mesh.length); await frame1();
      }
      hdr.viewport.copy(port); r.shadowMap.needsUpdate = true; r.setRenderTarget(hdr); r.render(scene, camera);                  // 影子那一遍用的是另一套着色器
    } finally { hdr.viewport.copy(port); for (const o of lamps) o.layers.disable(30); for (const o of hid) o.visible = false; for (const o of none) o.count = 0; for (const o of loose) o.frustumCulled = true; r.setRenderTarget(null); }
    keep(); await frame1(); cast.pack(); for (let i = 0; i < 3; i++) { shadowDue = 2; topDue = i ? 0 : 1; await frame1(); render(); } keep(); topAt = -99; cast.shifted = true; tell(1); await frame1();
  }
  // 走路的起伏（player.js 算好放在 W.sway）只加在画出来的那一眼上，用完还原：她的眼神、名牌、提示读到的都是稳的镜头。返回的就是还原
  const sway = W.swayed = () => { const s = W.sway; if (!s?.on || W.holdCamera?.on) return () => {}; still.p.copy(camera.position); still.q.copy(camera.quaternion); camera.position.add(s.p); camera.quaternion.multiply(s.q); return () => { camera.position.copy(still.p); camera.quaternion.copy(still.q); camera.updateMatrixWorld(); }; };
  let drawn = 0, topAt = -99;
  const render = () => {
    r.info.reset(); frame++; const since = frame - drawn, m = cast.moved();
    if (m > 0.002 && since >= (m < 0.035 ? 12 : m / since > 0.008 ? 2 : 5)) shadowDue = Math.max(shadowDue, 1);      // 走动（每秒半米以上）隔一帧重画一次影子；抬手转椅子五帧一次；坐着打字、喘气一秒五次就够
    if (cast.shifted && frame - topAt > 20) topDue = 1;
    if (far(mix, shown) > (frame % 6 ? 0.25 : 0.003)) reflect();
    else if (topDue) { topDue = 0; topAt = frame; cast.shifted = false; cast.swap(true); top(); cast.swap(false); }
    else if (shadowDue) { shadowDue--; drawn = frame; r.shadowMap.needsUpdate = true; }
    const calm = sway(); camera.updateMatrixWorld(); if (eye.distanceToSquared(camera.position) > 0.16 || Math.abs(look.dot(camera.quaternion)) < 0.995) ao.miss(); eye.copy(camera.position); look.copy(camera.quaternion);      // 镜头一下跳走：上一帧的接触阴影对不上，这一帧先不用
    r.setRenderTarget(hdr); r.clear(); r.render(scene, camera); ao.render(hdr.depthTexture, camera);
    calm();
    let src = hdr.texture, w = size.x, h = size.y; chain.forEach((t, i) => { down.uniforms.t.value = src; down.uniforms.e.value.set(1 / w, 1 / h); down.uniforms.first.value = i ? 0 : 1; draw(r, down, t); src = t.texture; w = t.width; h = t.height; });
    const auto = r.autoClear; r.autoClear = false; for (let i = LV - 1; i > 0; i--) { up.uniforms.t.value = chain[i].texture; up.uniforms.e.value.set(1 / chain[i].width, 1 / chain[i].height); draw(r, up, chain[i - 1]); } r.autoClear = auto;
    draw(r, last, null);
  };
  // 画质：low 关掉接触阴影、影子减半、边缘平滑减半，高分屏按普通屏画，慢的机器用（在菜单里换，main.js 记着；网址加 ?q=low 也行；?ao=0 只关接触阴影）
  const quality = v => { low = v === 'low'; ao.on = !low; ao.miss(); hdr.samples = low ? 2 : 4; hdr.dispose(); resize(); sun.shadow.mapSize.setScalar(low ? 2048 : 4096); sun.shadow.map?.dispose(); sun.shadow.map = null; shadowDue = 1; };
  const cost = () => { const gl = r.getContext(), px = new Uint8Array(4), one = () => { const t0 = performance.now(); render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t0; }; one(); return Math.min(one(), one()); };      // 画一帧、等显卡交活，真实要多少毫秒。第一帧还带着之前没干完的活，不算
  return { setTime, lights, quality, cost, ao: v => { ao.on = !!v; }, shadows: () => { shadowDue = Math.max(shadowDue, 1); }, refresh: () => { cast.shifted = true; topAt = -99; shadowDue = Math.max(shadowDue, 1); }, update: apply, render, warm, settle, ready: compile };      // shadows()：只重画影子；refresh()：连桌底的暗也重算
}
