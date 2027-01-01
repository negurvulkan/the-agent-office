// 窗外的东京：天空、云、楼、塔、路、灯。全部自带着色器，不吃室内的灯，也不投影。
// 坐标约定：街道网格正对东京塔。u = 朝塔走多远，v = 往右偏多少（米），这样大道会把视线领到塔脚。
// 塔在哪边、哪几面有窗、太阳从哪来，全从布局读；没有窗的方向不搭楼。
import { THREE, W, rng, clamp, lerp, smooth, deg } from 'cw/core.js';

const GRID = { pu: 78, pv: 58, v0: -20, minor: 4.5, main: 13 };   // 地面着色器和摆楼共用这组数
const LITE = 640;                                                 // 这个距离以外不再摆楼顶小件

// ---- 共用的 GLSL ----
const vec = c => { const q = new THREE.Color(c); return `vec3(${q.r.toFixed(4)},${q.g.toFixed(4)},${q.b.toFixed(4)})`; };
const three = (a, b, c) => `(${vec(a)}*uE.x+${vec(b)}*uE.y+${vec(c)}*uE.z)`;     // 白天、黄昏、夜晚按权重混
const num = (a, b, c) => `(${a.toFixed(4)}*uE.x+${b.toFixed(4)}*uE.y+${c.toFixed(4)}*uE.z)`;

const COMMON = `
uniform vec3 uE, uSun; uniform float uT, uExp;
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
// 后期会压高光、提对比。先反着算一遍，画面上才是这里写的颜色；上限卡在泛光线以下
vec3 paint(vec3 c){ float p=max(c.r,max(c.g,c.b)); if(p>.76) c*=(.0576/(1.-min(p,.88))+.52)/p;
  float m=min(c.r,min(c.g,c.b)); c+=(m<.04?sqrt(max(m,0.)/6.25):m+.04)-m; return c/uExp; }
vec3 skyCol(vec3 d){
  float h=max(d.y,0.), a=.5+.5*dot(normalize(d.xz+1e-5),normalize(uSun.xz));
  vec3 day=mix(${vec('#E2F3FF')},${vec('#7CC3F8')},1.-exp(-h*7.)); day=mix(day,${vec('#3F9AEC')},smoothstep(.12,.8,h));
  vec3 low=mix(${vec('#F593A8')},${vec('#FFB070')},a*a);
  vec3 dusk=mix(low,${vec('#B48BE8')},smoothstep(.0,.2,h)); dusk=mix(dusk,${vec('#3B4A8C')},smoothstep(.1,.62,h));
  vec3 night=mix(${vec('#3A3F78')},${vec('#1B2350')},1.-exp(-h*9.)); night=mix(night,${vec('#0E1430')},smoothstep(.1,.7,h));
  night+=${vec('#6B4A6A')}*.55*exp(-h*16.);                                  // 城市把天边映亮
  vec3 c=day*uE.x+dusk*uE.y+night*uE.z; float s=max(dot(d,uSun),0.);
  c+=vec3(1.,.95,.85)*uE.x*(.16*pow(s,14.));
  float gl=uE.y*exp(-h*1.6); c=mix(c,${vec('#FF9DAE')},gl*.62*pow(s,3.)); c=mix(c,${vec('#FFB45E')},gl*.85*pow(s,12.)); c=mix(c,${vec('#FFE39A')},uE.y*.9*pow(s,90.));
  return c; }
vec3 hazeCol(vec3 d){ return skyCol(normalize(vec3(d.x,.012*length(d.xz),d.z))); }
// 越远越融进天色，贴地更浓
vec3 air(vec3 c, vec3 wp, float k){ vec3 d=wp-cameraPosition; float L=length(d);
  float f=1.-exp(-L/${num(2700, 3100, 3000)}*k); f+=(1.-f)*(1.-exp(-L/2600.))*.35*exp(-max(wp.y-uG,0.)/45.);
  return mix(c,hazeCol(d/L),f); }
`;
// 车灯：s 沿路，y 横向（靠左行驶，左侧离开是红尾灯，右侧迎面是白灯）。远处细过一个像素时改用平均亮度，免得闪
const CARS = `
vec3 cars(float s,float y,float lanes,float id,float px,float ps){
  float dir=y>0.?-1.:1., a=abs(y)-1., n=floor(a/3.2); if(a<0.||n>=lanes) return vec3(0.);
  float o=(fract(a/3.2)-.5)*3.2, w=max(.55,px*.8), core=exp(-o*o/(w*w))*sqrt(.55/w);
  float r=h11(n*7.3+id*3.1+dir), gap=mix(34.,58.,r), q=(s-dir*uT*mix(7.,12.,h11(r*91.)))/gap+r*17.;
  float f=dir>0.?fract(q):1.-fract(q), on=step(.32,h11(floor(q)+id*13.+n));
  float st=on*smoothstep(.1,.62,f)*(1.-smoothstep(.62,.66,f)); st=mix(st,.2,smoothstep(.25,.9,ps/gap));
  return (dir>0.?vec3(1.,.13,.09):vec3(1.,.8,.52))*st*core; }
`;

export async function init() {
  const L = W.layout, { tower, groundY: G, cams, glass } = L, scene = W.scene, R = rng(20261222);
  const az = tower.az, [ex, ey, ez] = cams.board.pos, eye = ey - G, U = [Math.sin(az), -Math.cos(az)], V = [Math.cos(az), Math.sin(az)];
  // 塔尖不能被窗上沿切掉：首页镜头望过去要是窗顶不够高，就把塔往后挪一点
  let reach = 9; for (const w of glass) { const c = -(U[0] * w.nx + U[1] * w.nz), t = c > 0.05 ? ((ex - w.a[0]) * w.nx + (ez - w.a[1]) * w.nz) / c : 0, s = (ex + U[0] * t - w.a[0]) * w.ux + (ez + U[1] * t - w.a[1]) * w.uz; if (t > 0 && s > 0 && s < w.len) reach = t; }
  const D = clamp((333 - eye) * reach / (L.room.h - 0.24 - ey), tower.dist ?? 1400, 2600);
  const sector = (x, z) => { const l = Math.hypot(x, z) || 1; return glass.some(w => -(x * w.nx + z * w.nz) / l > 0.1); };   // 这个方向有没有哪面窗看得到
  const xz = (u, v) => [u * U[0] + v * V[0], u * U[1] + v * V[1]];

  const shared = { uE: { value: new THREE.Vector3(1, 0, 0) }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uT: { value: 0 }, uExp: { value: 1 }, uG: { value: G } };
  const root = new THREE.Group(); root.name = 'city'; scene.add(root);
  const shader = (vs, fs, o = {}) => new THREE.ShaderMaterial({ uniforms: { ...shared, ...o.uniforms }, vertexShader: 'uniform float uG;\n' + COMMON + vs, fragmentShader: 'uniform float uG;\n' + COMMON + CARS + fs, ...o.set });
  const put = (geo, m, order) => { const x = new THREE.Mesh(geo, m); x.frustumCulled = false; x.renderOrder = order; x.castShadow = x.receiveShadow = false; x.matrixAutoUpdate = false; root.add(x); return x; };
  const inst = (base, attrs, n) => { const g = new THREE.InstancedBufferGeometry(); g.index = base.index; for (const k of ['position', 'normal']) if (base.attributes[k]) g.setAttribute(k, base.attributes[k]); for (const [k, [a, s]] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(a), s)); g.instanceCount = n; return g; };

  // ---- 天空 ----
  put(new THREE.SphereGeometry(100, 32, 20), shader(
    'varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position=p.xyww; }',
    `varying vec3 vD;
    float roofs(float a,float n,float s){ float x=a*n, i=floor(x); return h11(i+s)*h11(floor(x*.21)+s*2.); }
    void main(){ vec3 d=normalize(vD); float a=atan(d.x,-d.z); vec3 c=skyCol(d);
      float disc=dot(d,uSun); vec3 on=smoothstep(.7,1.,uE);                     // 换时段的半途先藏起来，免得日月叠在一起
      c+=(on.x*vec3(1.,.97,.9)+on.y*vec3(1.,.8,.5))*smoothstep(.99935,.9995,disc);
      vec3 mc=normalize(uSun+vec3(.012,.006,0.)); c=mix(c,vec3(.86,.86,.74),on.z*smoothstep(.99968,.99974,disc)*(1.-smoothstep(.9997,.99976,dot(d,mc))));
      if(uE.z>.01){ vec2 g=vec2(a*46.*cos(.45),asin(d.y)*46.); vec2 i=floor(g); float r=h21(i); vec2 o=vec2(h21(i+7.),h21(i+13.))*.7+.15;
        float sz=mix(.02,.045,h21(i+3.)), px=fwidth(g.y); c+=vec3(.8,.86,1.)*uE.z*step(.94,r)*(1.-smoothstep(sz,sz+px*1.2,length(fract(g)-o)))*smoothstep(.05,.3,d.y)*mix(.25,.9,h21(i+5.)); }
      // 最远的山和楼影，只比天色深一点点
      float m=.012+.022*pow(.5+.5*sin(a*3.1+.9),3.)+.007*sin(a*13.)+.004*sin(a*31.+1.)+.0015*sin(a*83.), px=fwidth(d.y)+1e-5;
      vec3 hz=hazeCol(d); c=mix(c,mix(hz,${three('#8FB9E6', '#8E6FB4', '#262C5C')},.42),smoothstep(m+px,m-px,d.y));
      float r1=.002+.022*roofs(a,150.,3.); c=mix(c,mix(hz,${three('#86AEDA', '#7D64AC', '#222A58')},.5),smoothstep(r1+px,r1-px,d.y));
      c+=(h21(gl_FragCoord.xy)-.5)/255.;
      gl_FragColor=vec4(paint(c),1.); }`, { set: { side: THREE.BackSide, depthWrite: false } }), 20);

  // ---- 云 ----
  const cloudTex = bakeClouds();
  const cl = [], cb = [];
  const cloud = (azd, base, wide, shape, flip = 0, speed = 1) => { cl.push(deg(azd - 24) + az, deg(base), deg(wide), shape); cb.push(flip, speed); };   // 云的方位都跟着塔走，塔尖后面留一块干净的天
  // 远处的大积云铺底，近处的小朵压在上面
  [[-3, -1, 46, 0, 0], [47, -1, 40, 1, 1], [92, -1, 48, 0, 1], [140, -1, 40, 1, 0], [186, -1, 46, 0, 0], [-52, -1, 44, 1, 0], [-98, -1, 46, 0, 1], [-140, -1, 40, 1, 1]].forEach(c => cloud(...c));
  [[13, 7.2, 13, 2, 0], [36, 9, 17, 3, 1], [-16, 13, 24, 3, 0], [58, 12, 22, 2, 1], [78, 20, 30, 3, 0], [5, 23, 30, 2, 0], [35, 27, 34, 3, 1], [112, 13, 26, 2, 0], [-44, 19, 28, 2, 1], [150, 17, 28, 3, 0], [-75, 12, 22, 3, 0], [100, 32, 34, 2, 1], [-20, 36, 36, 3, 0], [60, 42, 40, 2, 0], [205, 15, 28, 2, 0], [-110, 18, 28, 2, 0]].forEach(c => cloud(...c, 1.7));
  put(inst(new THREE.PlaneGeometry(1, 1), { iA: [cl, 4], iB: [cb, 2] }, cl.length / 4), shader(
    `attribute vec4 iA; attribute vec2 iB; varying vec2 vQ; varying vec3 vDir, vL; flat varying float vS;
    void main(){ float a=iA.x+uT*.00032*iB.y; vec3 f=vec3(sin(a),0.,-cos(a)), r=vec3(cos(a),0.,sin(a));
      float R=4400., w=2.*R*tan(iA.z*.5), asp=abs(iA.w-1.)<.5?.25:.5; vec3 up=normalize(vec3(-f.x*sin(iA.y),cos(iA.y),-f.z*sin(iA.y))), c=f*cos(iA.y)*R+vec3(0.,sin(iA.y)*R,0.);
      vec2 q=vec2(position.x,position.y+.5); vDir=c+r*q.x*w+up*q.y*w*asp; vQ=vec2(mix(q.x,-q.x,iB.x)+.5,q.y); vS=iA.w;
      vL=normalize(vec3(dot(uSun,r)*mix(.9,-.9,iB.x),max(uSun.y,.2)*.6+.35,.32)); gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*vDir,1.); }`,
    `uniform sampler2D uC; varying vec2 vQ; varying vec3 vDir, vL; flat varying float vS;
    void main(){ vec2 q=vQ; float asp=abs(vS-1.)<.5?.25:.5; vec2 m=vec2(q.x,q.y*asp);
      q+=(vec2(vnoise(m*46.),vnoise(m*46.+9.))-.5)*vec2(.012,.012/asp)+(vec2(vnoise(m*130.),vnoise(m*130.+5.))-.5)*vec2(.005,.005/asp);
      q=clamp(q,.004,.996); vec2 at=vS<.5?vec2(q.x,.5+q.y*.5):vS<1.5?vec2(q.x,q.y*.25+.25):vS<2.5?vec2(q.x*.5,q.y*.25):vec2(.5+q.x*.5,q.y*.25); vec4 t=texture2D(uC,at), tb=texture2D(uC,at,3.);
      if(t.a<.02) discard; vec3 n=normalize(mix(normalize(tb.rgb/max(tb.a,.02)*2.-1.),normalize(t.rgb/t.a*2.-1.),.42));   // 底图是预乘过透明度的
      float l=dot(n,vL)+(vQ.y-.4)*.45-.55*smoothstep(.16,.0,vQ.y)+(vnoise(m*30.)-.5)*.12;
      vec3 d=normalize(vDir); float lit=smoothstep(.24,.36,l), hi=smoothstep(.62,.80,l), low=smoothstep(.42,.05,vQ.y+(n.y)*.12);
      vec3 sh=mix(${three('#C3DAF4', '#B98BCB', '#2A3266')},${three('#A6C7EC', '#9A80CC', '#222A58')},low);
      vec3 c=mix(sh,${three('#EFF6FF', '#F7A6AC', '#39437A')},lit); c=mix(c,${three('#FFFFFF', '#FFCBA6', '#46508A')},hi);
      float el=max(d.y,0.); c=mix(c,hazeCol(d),exp(-el*22.)*.8);
      gl_FragColor=vec4(paint(c),smoothstep(.3,.62,t.a)); }`, { uniforms: { uC: { value: cloudTex } }, set: { transparent: true, depthWrite: false } }), -30);

  // ---- 高架路的走线（先定下来，摆楼时要让开）----
  const curve = new THREE.CatmullRomCurve3([[250, -1900], [470, -900], [560, -420], [600, -120], [655, 130], [640, 420], [470, 760], [180, 1050], [-260, 1500]].map(([u, v]) => { const [x, z] = xz(u, v); return new THREE.Vector3(x, 0, z); }));
  const LEN = curve.getLength(), way = curve.getSpacedPoints(260), wayTan = way.map((_, i) => curve.getTangentAt(i / 260));
  const nearWay = (x, z) => { let m = 1e9; for (const p of way) m = Math.min(m, (p.x - x) ** 2 + (p.z - z) ** 2); return Math.sqrt(m); };

  // ---- 楼 ----
  const box = { iP: [], iS: [], iC: [] }, cyl = { iP: [], iS: [], iC: [] }, tree = { iP: [], iC: [] }, bush = { iP: [], iC: [] }, dot = { iP: [], iC: [] }, lamp = { iP: [], iC: [] };
  const _k = new THREE.Color();
  const push = (to, x, y, z, ry, w, h, d, style, c, seed = R()) => { _k.set(c); to.iP.push(x, y, z, ry); to.iS.push(w, h, d, style); to.iC.push(_k.r, _k.g, _k.b, seed); };
  const pick = a => a[R() * a.length | 0];
  const WALL = ['#F8F2E6', '#F4EADB', '#EDE4D6', '#FBFAF5', '#DCE5EE', '#CEDAE7', '#C5D2E2', '#F5DDC6', '#EFD0B4', '#E6E2E6'], ACCENT = ['#C98672', '#B9746A', '#BFE3D4', '#A9D3C6', '#D9B48E'], GLASS = ['#9DC0DC', '#8FB4D2', '#A9CBD8', '#B4C6DE'];
  const SIGN = ['#FC8416', '#1A94F2', '#E3264A', '#3FCF9F', '#FFD92B', '#FF8FB6', '#A78BFA', '#F7F4EC'];
  // 楼的样子：0 横条办公楼 1 方格办公楼 2 带阳台的公寓 3 玻璃高楼 4 小旧楼 5 素面 6 招牌
  const plant = (x, y, z, r, tint = R()) => { const l = Math.hypot(x, z), to = l < 130 ? bush : l < 330 ? tree : dot; to.iP.push(x, y, z, r); to.iC.push(tint); };
  function tall(x, z, w, h, d, dist, o = {}) {
    const ry = o.ry ?? -az, c = Math.cos(ry), s = Math.sin(ry), at = (a, b) => [x + a * c + b * s, z - a * s + b * c];
    const style = o.style ?? (h > 95 ? pick([3, 3, 0, 1]) : h > 26 ? pick([0, 0, 1, 1, 2, 2, 2, 3]) : pick([4, 4, 2, 1]));
    const col = style === 3 ? pick(GLASS) : R() < 0.1 ? pick(ACCENT) : pick(WALL), seed = R();
    push(box, x, G, z, ry, w, h, d, style, col, seed);
    let top = h, tw = w, td = d;
    if (h > 40 && R() < 0.4) { const k = lerp(0.6, 0.82, R()), h2 = h * lerp(0.08, 0.2, R()); push(box, x, G + h, z, ry, w * k, h2, d * k, style, col, seed + 0.3); top += h2; tw *= k; td *= k; }   // 上面收一圈
    const [px, pz] = at((R() - 0.5) * tw * 0.35, (R() - 0.5) * td * 0.35), ph = lerp(3, 5.5, R());
    if (dist < 1500 || h > 90) push(box, px, G + top, pz, ry, Math.min(tw * 0.45, 14), ph, Math.min(td * 0.45, 12), 5, col);
    if (h > 95) { const [ax, az2] = at(tw * 0.18, 0); if (R() < 0.6) push(cyl, ax, G + top, az2, 0, 1.1, lerp(14, 30, R()), 1.1, 5, '#E9E4E4'); [[-0.47, -0.47], [0.47, 0.47], [0.47, -0.47], [-0.47, 0.47]].forEach(([a, b]) => { const [lx, lz] = at(tw * a, td * b); red(lx, G + top + 1.5, lz, dist); }); if (h > 120) [[-0.5, 0.5], [0.5, 0.5]].forEach(([a, b]) => { const [lx, lz] = at(w * a, d * b); red(lx, G + h * 0.55, lz, dist); }); }
    if (dist > LITE) return;
    // 楼顶小件：水箱、空调排、栏杆角柱、天线、花园
    const kind = R(), spot = () => at((R() - 0.5) * tw * 0.78, (R() - 0.5) * td * 0.78);
    if (h < 60 && R() < 0.55) { const [a, b] = spot(), r = lerp(2.2, 3.4, R()); push(box, a, G + top, b, ry, r * 0.8, 2, r * 0.8, 5, '#B9C3D0'); push(cyl, a, G + top + 2, b, 0, r, lerp(2.2, 3.2, R()), r, 5, pick(['#F3EFE6', '#E8D9C4', '#CFE3EC', '#D6C0AC'])); }
    const n = dist < 450 ? 2 + (R() * 3 | 0) : 0, [ax, bz] = [(R() - 0.5) * tw * 0.3, (R() < 0.5 ? -1 : 1) * td * 0.3];
    for (let i = 0; i < n; i++) { const [a, b] = at(ax + (i - n / 2) * 2.4, bz); push(box, a, G + top, b, ry, 1.7, 1.5, 1.3, 5, '#DCE2E8'); }
    if (R() < 0.35) { const [a, b] = spot(); push(box, a, G + top, b, 0, 0.3, lerp(5, 11, R()), 0.3, 5, '#8A93A8'); }
    if (kind < 0.16 && dist < 480) for (let i = 0; i < 5; i++) { const [a, b] = spot(); plant(a, G + top + 0.6, b, lerp(1.2, 2.2, R())); }
    // 招牌挂在朝着我们的那一面，哪边开窗都看得见
    const la = z * s - x * c, lb = -x * s - z * c, turn = Math.abs(la) > Math.abs(lb), fw = turn ? d : w, fd = turn ? w : d, sg = Math.sign(turn ? la : lb) || 1, sr = ry + (turn ? sg * Math.PI / 2 : sg < 0 ? Math.PI : 0), face = (p, q) => (turn ? at(q * sg, -p * sg) : at(p * sg, q * sg));
    if (R() < 0.13 && fw > 11 && h > 14) { const hh = lerp(4, 6.5, R()), ww = Math.min(fw * 0.7, 14), [a, b] = face(0, fd * 0.5 - 1.2); push(box, a, G + h + 1.6, b, sr, ww, hh, 0.6, 6, pick(SIGN)); push(box, a, G + h, b, sr, ww * 0.8, 1.6, 0.4, 5, '#7C879C'); }
    else if (R() < 0.3 && h > 12) { const side = R() < 0.5 ? -1 : 1, hh = Math.min(h * 0.45, lerp(7, 13, R())), [a, b] = face(side * (fw * 0.5 - 0.4), fd * 0.5 + 0.8); push(box, a, G + h * 0.42, b, sr, 0.5, hh, 1.6, 6, pick(SIGN)); }
  }
  const glow = (x, y, z, size, c, phase = -1) => { _k.set(c); lamp.iP.push(x, y, z, size); lamp.iC.push(_k.r, _k.g, _k.b, phase); };
  function red(x, y, z, dist) { if (dist < 2600) glow(x, y, z, 2.2, '#FF3B30', R()); }

  // 天际线上的主角，位置手摆：[在塔右边多少度, 距离, 宽, 高, 深, 样子]。塔的左右各留一段空天；更偏的方向按同样的疏密接着排
  const HERO = [[-37, 900, 40, 172, 34, 3], [-30.5, 1250, 46, 226, 40, 0], [-27, 800, 34, 128, 30, 1], [-22.5, 1500, 52, 248, 42, 3], [-19, 1020, 36, 158, 32, 2], [-15, 1750, 58, 262, 46, 1], [-10.5, 1250, 40, 150, 34, 3], [7.5, 1500, 46, 196, 38, 3], [11, 980, 38, 158, 30, 0], [14.5, 1650, 54, 262, 44, 1], [19, 760, 34, 132, 30, 3], [26, 1200, 50, 214, 40, 3], [33, 900, 40, 140, 34, 2], [41, 1500, 56, 250, 44, 0]];
  for (const s of [-1, 1]) for (let a = s > 0 ? 50 : 47, i = 0; a < 180; a += lerp(6, 13, R()), i++) { const near = i % 2, w = lerp(36, 40, R()) + (near ? 0 : 12); HERO.push([s * a, near ? lerp(760, 980, R()) : lerp(1150, 1700, R()), w, near ? lerp(130, 175, R()) : lerp(196, 262, R()), w * 0.82, [3, 0, 1, 3, 2][R() * 5 | 0]]); }
  // 窄窗正对着的方向留一块空天，别让一栋近楼把整扇窗堵死：[方位, 半宽]，只管塔以外的
  const gaps = glass.filter(w => w.len < 3).map(w => [Math.atan2(-w.nx, w.nz), 13]), open = (x, z) => { const a = Math.atan2(x, -z); return gaps.some(([g, k]) => Math.abs(Math.atan2(Math.sin(a - g), Math.cos(a - g))) < deg(k)); };
  const taken = [];
  for (const [a, dd, w, h, d, style] of HERO) { if (open(Math.sin(az + deg(a)) * dd, -Math.cos(az + deg(a)) * dd)) continue; const x = Math.sin(az + deg(a)) * dd, z = -Math.cos(az + deg(a)) * dd; if (!sector(x, z)) continue; tall(x, z, w, h, d, dd, { style }); taken.push([x, z, Math.max(w, d) * 0.62]); }

  const lump = (x, z) => 0.5 + 0.25 * Math.sin(x * 0.0061 + 1.3) + 0.25 * Math.sin(z * 0.0074 + x * 0.002);   // 哪片高哪片矮
  function lot(u, v, w, d) {
    const [x, z] = xz(u, v), dist = Math.hypot(x, z), off = Math.abs(Math.atan2(v, u)) * 180 / Math.PI, r = Math.max(w, d) / 2;
    if (dist < 44 + r) { for (let i = 0; i < 6; i++) { const [a, b] = xz(u + (R() - 0.5) * d, v + (R() - 0.5) * w); if (Math.hypot(a, b) > 22) plant(a, G + 3, b, lerp(2.2, 4.4, R())); } return; }
    if (Math.hypot(u - D, v) < 175 + r || (dist < 1700 && nearWay(x, z) < 15 + r)) return;
    if (taken.some(t => Math.hypot(t[0] - x, t[1] - z) < t[2] + r * 0.8)) return;
    const l = lump(x, z); let h = lerp(11, dist < 260 ? 34 : 46, R()) * lerp(0.7, 1.35, l);
    if (R() < 0.13 * l * 2) h *= lerp(1.5, 2.3, R());
    if (dist > LITE && R() < 0.07) h = lerp(80, 170, R()) * lerp(0.7, 1.2, l);
    const cut = lerp(0.68, 1, R());                                        // 压高度时也留点参差，免得削成一条平线
    h = Math.min(h, (dist < 260 ? 46 : 74 + Math.max(0, dist - 600) * 0.1) * cut);
    // 望塔的视线走廊：近的不许挡塔脚，再往两边慢慢放开
    if (u > 0 && dist < D) h = Math.min(h, lerp(Math.max(7, eye * (1 - dist / (D - 120)) * 0.9 * cut), 200, smooth(3.4, 8, off)));
    if (u > 300 && u < 640 && off < 40) h = Math.min(h, Math.max(9, (eye - (eye - 17) / 610 * dist) * cut));
    if (u > D && off < 3.2) h = Math.min(h, 60);
    if (open(x, z)) h = Math.min(h, (dist < 700 ? 50 : 82) * cut);
    tall(x, z, w, h, d, dist);
  }
  function split(u0, u1, v0, v1, max) {
    const a = u1 - u0, b = v1 - v0; if (a < 7 || b < 7) return;
    if (Math.max(a, b) > max * lerp(0.8, 1.3, R())) { const k = lerp(0.36, 0.64, R()); if (a > b) { split(u0, u0 + a * k - 0.8, v0, v1, max); split(u0 + a * k + 0.8, u1, v0, v1, max); } else { split(u0, u1, v0, v0 + b * k - 0.8, max); split(u0, u1, v0 + b * k + 0.8, v1, max); } return; }
    lot((u0 + u1) / 2, (v0 + v1) / 2, b - lerp(0.4, 2.5, R()), a - lerp(0.4, 2.5, R()));
  }
  const half = i => (((i % 4) + 4) % 4 === 0 ? GRID.main : GRID.minor) + 3;
  const N1 = Math.ceil(1500 / GRID.pv), N2 = Math.ceil(1500 / GRID.pu);
  for (let i = -N1; i < N1; i++) for (let j = -N2; j < N2; j++) {
    const u0 = j * GRID.pu + half(j), u1 = (j + 1) * GRID.pu - half(j + 1), v0 = GRID.v0 + i * GRID.pv + half(i), v1 = GRID.v0 + (i + 1) * GRID.pv - half(i + 1);
    const [x, z] = xz((u0 + u1) / 2, (v0 + v1) / 2), dist = Math.hypot(x, z); if (dist > 1500 || !sector(x, z)) continue;
    if (dist < 1000 && R() < 0.05) { for (let k = 0; k < 9; k++) { const [a, b] = xz(lerp(u0 + 4, u1 - 4, R()), lerp(v0 + 4, v1 - 4, R())); if (nearWay(a, b) > 18 && Math.hypot(a, b) > 40) plant(a, G + 3, b, lerp(3.5, 6, R())); } continue; }   // 口袋公园
    split(u0, u1, v0, v1, dist < LITE ? 26 : 44);
  }
  // 1500 米外一格一两栋，只要一层层的体块
  for (let u = -4400; u < 4400; u += 150) for (let v = -4400; v < 4400; v += 118) {
    const [x, z] = xz(u + (R() - 0.5) * 60, v + (R() - 0.5) * 50), dist = Math.hypot(x, z);
    if (dist < 1500 || dist > 4400 || !sector(x, z) || Math.hypot(u - D, v) < 230) continue;
    const l = lump(x * 0.6, z * 0.6), off = Math.abs(Math.atan2(v, u)) * 180 / Math.PI; let h = lerp(24, 74, R()) * lerp(0.8, 1.25, l); if (R() < 0.16 * l) h = lerp(110, 215, R()); if (off < 3 || open(x, z)) h = Math.min(h, dist > 2600 ? 150 : 88);
    push(box, x, G, z, -az + (R() - 0.5) * 0.5, lerp(46, 105, R()), h, lerp(40, 80, R()), h > 100 ? pick([0, 1, 3]) : pick([0, 1, 2]), pick(WALL)); if (h > 100 && dist < 2600) red(x, G + h + 2, z, dist);
  }

  // 行道树、塔脚的绿地
  for (let i = -4; i <= 4; i++) for (let u = -300; u < 640; u += 17) { const v = GRID.v0 + i * 4 * GRID.pv; for (const s of [-1, 1]) { const [x, z] = xz(u + (R() - 0.5) * 5, v + s * (GRID.main + 1)); if (sector(x, z) && Math.hypot(x, z) > 26 && Math.hypot(x, z) < 620 && nearWay(x, z) > 16 && Math.abs(((u + 39) % GRID.pu + GRID.pu) % GRID.pu - 39) > 8) plant(x, G + 4, z, lerp(2.4, 3.6, R())); } }
  for (let i = 0; i < 330; i++) { const a = R() * 6.283, r = lerp(50, 172, Math.sqrt(R())), v = Math.sin(a) * r; const [x, z] = xz(D + Math.cos(a) * r, v); if (Math.abs(v - GRID.v0) < 14 && Math.cos(a) * r < -118) continue; plant(x, G + 5, z, lerp(5, 9.5, R())); }
  { const [x, z] = xz(D, 0); push(box, x, G, z, -az, 46, 19, 46, 0, '#F4EADB'); }                       // 塔脚下的馆

  // 路灯
  for (let i = -4; i <= 4; i++) for (let u = 30; u < (i ? 900 : D - 170); u += 34) for (const s of [-1, 1]) { const [x, z] = xz(u, GRID.v0 + i * 4 * GRID.pv + s * (GRID.main - 0.5)); if (sector(x, z)) glow(x, G + 9, z, 1.5, i ? '#8A5A2C' : '#C98A48'); }
  way.forEach((p, i) => { if (i % 2 === 0 && sector(p.x, p.z)) for (const s of [-1, 1]) glow(p.x - wayTan[i].z * s * 10, G + 27, p.z + wayTan[i].x * s * 10, 1.7, '#E0954A'); if (i % 4 === 0 && sector(p.x, p.z)) push(box, p.x, G, p.z, -Math.atan2(wayTan[i].z, wayTan[i].x), 3, 17, 8, 5, '#C9D0DA'); });
  { const y = G + 333, [x, z] = xz(D, 0); glow(x, y, z, 3, '#FF4A38', 0.2); }

  const cube = new THREE.BoxGeometry(1, 1, 1); cube.translate(0, 0.5, 0); cube.setIndex([...cube.index.array].filter((_, i) => i < 18 || i >= 24));   // 去掉看不见的底面
  const tube = new THREE.CylinderGeometry(1, 1, 1, 10); tube.translate(0, 0.5, 0); tube.setIndex([...tube.index.array].slice(0, 90));
  const wall = shader(
    `attribute vec4 iP,iS,iC; flat varying vec4 vS,vC; varying vec3 vP,vN,vM,vX;
    void main(){ vS=iS; vC=iC; vN=normal; vec3 p=position*iS.xyz; vP=p+vec3(iS.x*.5,0.,iS.z*.5); float c=cos(iP.w),s=sin(iP.w);
      vM=vec3(normal.x*c+normal.z*s,normal.y,-normal.x*s+normal.z*c); vX=vec3(p.x*c+p.z*s,p.y,-p.x*s+p.z*c)+iP.xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vX,1.); }`,
    `flat varying vec4 vS,vC; varying vec3 vP,vN,vM,vX;
    float duty(float x,float a,float b,float w){ w=max(w,1e-4); float l=b-a, p=x-a+w*.5, q=x-a-w*.5; return clamp((floor(p)*l+min(fract(p),l)-floor(q)*l-min(fract(q),l))/w,0.,1.); }   // 按像素宽度取平均的横竖条，远了不闪
    float band(float x,float a,float b,float w){ return clamp((min(x+w*.5,b)-max(x-w*.5,a))/max(w,1e-4),0.,1.); }
    void main(){ vec3 n=normalize(vM), alb=vC.rgb, glow=vec3(0.); float st=vS.w, sd=vC.a*61.7, fine=0.;
      vec3 L=normalize(vec3(uSun.x,uSun.y+.15,uSun.z*.35)); float lam=dot(n,L), lit=smoothstep(.0,.12,lam); bool roof=vN.y>.5;
      float dist=length(vX-cameraPosition), up=vP.y, H=vS.y, u=abs(vN.x)>.5?vP.z:vP.x, wd=abs(vN.x)>.5?vS.z:vS.x, face=vN.x*1.7+vN.z*.9; float pu=fwidth(u), pv=fwidth(up);
      vec2 pr=fwidth(vP.xz);
      if(roof){ if(st<4.5){ vec2 e=min(vP.xz,vS.xz-vP.xz); float rim=min(e.x,e.y), w=max(pr.x,pr.y);
          bool grn=fract(sd*1.7)<.16&&H<70.; alb=mix(mix(alb,vec3(.62,.66,.72),.45),${vec('#8FC486')},grn?.85:0.);
          if(grn) alb*=.86+.28*step(.5,vnoise(vP.xz*.35+sd)); else alb*=.94+.06*step(.5,fract((vP.x+vP.z*.2)*.12+sd));
          alb=mix(alb,vC.rgb*1.04,1.-smoothstep(.7-w,.7+w,rim)); alb*=1.-.2*band(rim,.7,1.9,w)*step(rim,1.9+w);
          if(H>95.&&fract(sd*3.1)<.5){ float r=length(vP.xz-vS.xz*.5); alb=mix(alb,vec3(.95),band(r,7.,7.9,w)); } } }
      else if(st<4.5){
        float fh=st<1.5?4.:st<2.5?3.1:st<3.5?4.2:3.3, bw=st<.5?6.:st<1.5?3.4:st<2.5?6.2:st<3.5?2.6:3.6, gf=4.6;
        float nb=max(1.,floor(wd/bw)), nf=max(1.,floor((H-gf-1.2)/fh)); bw=wd/nb; fh=(H-gf-1.2)/nf;
        vec2 c=vec2(u/bw,(up-gf)/fh), w=vec2(pu/bw,pv/fh), id=floor(c); fine=max(w.x,w.y);
        float body=step(0.,c.y)*step(c.y,nf), blind=step(fract(sd*2.3+face*.37),st>1.5&&st<2.5?.5:st>3.5?.4:0.)*step(.5,abs(vN.x)); vec4 r=st<.5?vec4(.02,.98,.3,.84):st<1.5?vec4(.16,.84,.26,.82):st<2.5?vec4(.08,.92,.42,.95):st<3.5?vec4(.04,.96,.05,.95):vec4(.2,.8,.3,.76);
        float win=duty(c.x,r.x,r.y,w.x)*duty(c.y,r.z,r.w,w.y)*body; win*=mix(1.,step(.72,h11(id.x+sd)),blind);
        float a=h21(id+sd+face), b=h21(id*1.7+sd+face+3.), fl=h21(vec2(id.y,sd+face));
        float far=smoothstep(.35,1.,fine);
        // 墙：楼层线、柱子、阳台
        float line=duty(c.y,.0,.07,w.y)*body; if(st<1.5) alb*=1.-.1*line; alb*=1.-.07*step(.94,h21(id+9.))*(1.-far);
        if(st>1.5&&st<2.5&&blind<.5){ float rec=duty(c.y,.4,.99,w.y)*body, sep=duty(c.x,.0,.05,w.x); alb*=1.-.3*rec*(1.-sep); alb*=1.+.05*duty(c.y,.02,.38,w.y)*body; alb*=1.-.16*duty(c.y,.36,.41,w.y)*body;
          alb=mix(alb,vec3(.93,.95,.97),rec*duty(c.x,.8,.9,w.x)*band(fract(c.y),.42,.62,w.y)*.6*(1.-far)); }
        // 玻璃：映着天，每块深浅不同，少数拉着帘子
        vec3 rf=reflect(normalize(vX-cameraPosition),n); rf.y=abs(rf.y); vec3 sk=skyCol(normalize(vec3(rf.x,rf.y+.12,rf.z)));
        vec3 gl=mix(${three('#7896B4', '#3E3A78', '#141B3E')},sk,st>2.5&&st<3.5?.5+.25*step(.5,fract((up*.8+u*1.3)*.012+sd)):.12+.3*mix(a,.5,far)); gl=mix(gl,vec3(.93,.9,.84)*${three('#F2F2F2', '#A08AB4', '#22284C')},step(.84,b)*(1.-far)*(st>2.5&&st<3.5?0.:.75));
        gl*=1.-.22*smoothstep(r.w-.14,r.w,fract(c.y))*(1.-far);                                              // 窗楣的一道阴影
        float mull=duty(c.x*(st<.5?3.:2.),.0,.07,w.x*(st<.5?3.:2.))*.5; if(st<3.5) win*=1.-mull*.7;
        // 亮窗：办公楼成片亮，公寓一户一户亮；远了合并成大一点的光点
        float want=${num(0, .3, .5)}, p=want*mix(.35,1.45,fract(sd*4.3))*(st<1.5||st>2.5&&st<3.5?mix(.15,1.75,fl):mix(.8,1.2,fl)); float on=step(a,p)*mix(.18,1.,b*b);
        vec2 i2=floor(c/vec2(2.,2.)); float a2=h21(i2+sd+face+5.); float on2=step(a2,want*mix(.2,1.,fract(sd*4.3)))*mix(.25,1.,h11(a2*77.)); float lum=mix(mix(on,on2,far),want*.42,smoothstep(1.2,3.,fine));
        float cool=step(st<1.5||st>2.5?.8:.9,h11(id.y*3.+floor(id.x/5.)+sd)); vec3 lc=mix(${vec('#FFDFA0')},${vec('#BFE6FF')},cool*(1.-far));
        glow=lc*win*lum*${num(0, .95, 1.0)}*(.72+.42*smoothstep(r.z,r.w,fract(c.y))*(1.-far));
        // 底层铺面
        float shop=band(up,.6,3.6,pv)*duty(u/7.,.06,.94,pu/7.); alb*=1.-.35*shop; glow+=${vec('#FFC98A')}*shop*step(.35,h11(floor(u/7.)+sd))*${num(0, .5, .8)};
        alb=mix(alb,alb*.9,band(up,4.0,4.6,pv)); float calm=mix(1.,.42,smoothstep(350.,1300.,dist)), hard=win*mix(calm,1.,uE.z*.7+uE.y*.3);
        // 邻楼斜斜投过来的影子：动画背景常见的一笔
        float sl=H*mix(.05,.62,fract(sd*5.3))+(u-wd*.5)*mix(.5,1.1,fract(sd*7.1)); lit*=mix(1.,smoothstep(sl-pv,sl+pv,up),step(fract(sd*9.7),.75));
        vec3 day=mix(vec3(.73,.785,.90),vec3(1.05,1.0,.93),lit), dsk=mix(vec3(.185,.165,.36),vec3(1.0,.52,.36),lit), ngt=mix(vec3(.050,.058,.135),vec3(.062,.072,.165),lit);
        vec3 k=day*uE.x+dsk*uE.y+ngt*uE.z; float gnd=exp(-up/16.); k*=1.-.22*gnd*(1.-uE.z); k+=${vec('#FF9A55')}*gnd*${num(0, .05, .10)};
        vec3 wl=alb*k, g2=gl*mix(1.,1.08,lit)*(1.-.45*uE.z-.3*uE.y); vec3 c3=mix(wl,g2,hard);
        c3=air(c3,vX,1.); float fd=exp(-dist/${num(9999, 3600, 4200)}); gl_FragColor=vec4(paint(c3)+glow*fd,1.); return; }
      if(st>5.5){ // 招牌：只有抽象色块，不写字
        vec2 q=vec2(u/wd,up/H); bool tl=H>wd; vec2 s=tl?vec2(q.x,q.y*5.):vec2(q.x*6.,q.y); float bar=tl?step(.22,q.x)*step(q.x,.78)*step(.25,fract(s.y))*step(.35,h11(floor(s.y)+sd))*step(.06,q.y)*step(q.y,.94):step(.3,q.y)*step(q.y,.68)*step(.18,fract(s.x))*step(.3,h11(floor(s.x)+sd));
        alb=mix(alb,dot(alb,vec3(.3,.6,.1))>.6?${vec('#1E2A5A')}:vec3(.96,.94,.9),bar*(1.-smoothstep(.15,.5,pv))); glow=alb*${num(0, .45, .85)}; }
      float gi=roof?1.:lit; vec3 k=mix(vec3(.62,.72,.9),vec3(1.,.975,.93),gi)*uE.x+mix(vec3(.19,.17,.36),roof?vec3(.46,.29,.40):vec3(1.,.52,.36),gi)*uE.y+mix(vec3(.052,.06,.14),vec3(.06,.07,.155),gi)*uE.z;
      gl_FragColor=vec4(paint(air(alb*k,vX,1.))+glow*exp(-dist/4200.),1.); }`);
  put(inst(cube, { iP: [box.iP, 4], iS: [box.iS, 4], iC: [box.iC, 4] }, box.iP.length / 4), wall, 10);
  put(inst(tube, { iP: [cyl.iP, 4], iS: [cyl.iS, 4], iC: [cyl.iC, 4] }, cyl.iP.length / 4), wall, 10);

  // ---- 树：一团一团，两层绿 ----
  const leaf = shader(
    `attribute vec4 iP; attribute float iC; varying vec3 vN,vX; flat varying float vT; void main(){ vN=normalize(position); vT=iC; vec3 p=vN*(1.+.22*sin(vN.x*5.+iC*40.)*sin(vN.z*6.+iC*20.))*iP.w; p.y*=1.05; vX=p+iP.xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vX,1.); }`,
    `varying vec3 vN,vX; flat varying float vT; void main(){ vec3 n=normalize(vN); float l=dot(n,normalize(uSun+vec3(0.,.35,0.)))+(vnoise(vX.xy*.55+vX.z*.3)-.5)*.5, a=smoothstep(.12,.24,l);
      vec3 c=mix(${three('#4F9A86', '#55667A', '#17203F')},${three('#93CE7C', '#B09A7E', '#20304E')},a); c*=.88+.24*vT; c=mix(c,${three('#C6E68E', '#E8AC78', '#243250')},smoothstep(.72,.8,l)*.7); gl_FragColor=vec4(paint(air(c,vX,.8)),1.); }`);
  for (const [set, fine] of [[bush, 2], [tree, 1], [dot, 0]]) put(inst(new THREE.IcosahedronGeometry(1, fine), { iP: [set.iP, 4], iC: [set.iC, 1] }, set.iC.length), leaf, 10);

  // ---- 地面：街道、人行道、斑马线、绿地、车灯，全画在一张面上 ----
  const [tx, tz] = xz(D, 0), ground = new THREE.CircleGeometry(5600, 48); ground.rotateX(-Math.PI / 2); ground.translate(0, G, 0);
  put(ground, shader('varying vec3 vX; void main(){ vX=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }',
    `uniform vec2 uU,uV,uTw; varying vec3 vX;
    float line(float d,float w,float px){ return clamp((w-d)/px+.5,0.,1.); }
    void main(){ vec2 p=vec2(dot(vX.xz,uU),dot(vX.xz,uV)), g=vec2(${GRID.pu.toFixed(1)},${GRID.pv.toFixed(1)}), q=p-vec2(0.,${GRID.v0.toFixed(1)}), k=floor(q/g+.5), o=q-k*g; vec2 px=max(fwidth(p),.001);
      vec2 mj=step(mod(k,4.),vec2(.5)), hw=mix(vec2(${GRID.minor.toFixed(1)}),vec2(${GRID.main.toFixed(1)}),mj), ao=abs(o); float dist=length(vX-cameraPosition), near=1.-smoothstep(250.,700.,dist);
      vec3 blk=mix(vec3(.60,.64,.70),vec3(.70,.70,.70),h21(k+floor(q/g))); blk*=.93+.14*vnoise(p*.09);
      float walk=max(line(ao.x,hw.x+3.,px.x),line(ao.y,hw.y+3.,px.y)), road=max(line(ao.x,hw.x,px.x),line(ao.y,hw.y,px.y)); bool alongU=ao.y-hw.y<ao.x-hw.x;   // alongU：这一点属于朝塔方向的路
      vec3 c=mix(blk,vec3(.80,.78,.75),walk); c=mix(c,vec3(.40,.44,.52),road);
      vec2 r=alongU?vec2(p.x,o.y):vec2(p.y,o.x); vec2 rp=alongU?px:px.yx; float big=alongU?mj.y:mj.x, crossd=alongU?ao.x-hw.x:ao.y-hw.y, clear=step(5.5,crossd);
      float mark=big>.5?line(abs(abs(r.y)-.35),.12,rp.y)+line(abs(mod(abs(r.y)-1.,3.2)-0.),.1,rp.y)*step(.5,fract(r.x/9.))*step(4.,abs(r.y))*step(abs(r.y),11.5):line(abs(r.y),.1,rp.y)*step(.5,fract(r.x/8.));
      float zebra=step(1.,crossd)*step(crossd,4.6)*step(.5,fract(r.y/1.05))*step(abs(r.y),(big>.5?${GRID.main.toFixed(1)}:${GRID.minor.toFixed(1)})-.6); c=mix(c,vec3(.93,.94,.95),clamp(mark*clear+zebra,0.,1.)*road*near*.85);
      // 白天路上停着的小车，夜里换成流动的灯
      float ly=(abs(r.y)-1.)/3.2; vec2 cc=vec2(r.x/9.5+floor(ly)*.37+step(0.,r.y)*.21,ly), ci=floor(cc), cf=(fract(cc)-.5)*vec2(9.5,3.2); float ch=h21(ci+k*3.+sign(r.y));
      if(big>.5&&cc.y>0.&&cc.y<3.) { float car=step(ch,.3)*line(abs(cf.x),2.2,rp.x)*line(abs(cf.y),.9,rp.y)*clear*road*(1.-uE.z); vec3 cl=fract(ch*47.)<.5?vec3(.93):fract(ch*47.)<.7?vec3(.25,.3,.42):fract(ch*47.)<.85?${vec('#E8963E')}:${vec('#5C9BD6')}; c=mix(c,cl*mix(1.,.55,line(abs(cf.x+.2),1.2,rp.x)*line(abs(cf.y),.7,rp.y)),car*near); }
      float td=length(vX.xz-uTw), pk=1.-smoothstep(168.,176.,td); vec3 grass=mix(${vec('#7DB878')},${vec('#A3D184')},step(.5,vnoise(p*.05))); c=mix(c,grass,pk*(1.-road*step(p.x,length(uTw)-118.)*step(ao.y,14.)*mj.y));
      vec3 kk=vec3(.86,.91,.97)*uE.x+vec3(.27,.21,.38)*uE.y+vec3(.055,.06,.135)*uE.z; c*=kk;
      vec3 e=vec3(0.); if(big>.5) e+=cars(r.x,r.y,4.,(alongU?k.y:k.x+40.),rp.y,rp.x)*clear*(alongU?1.:.8);
      float pool=big>.5?exp(-pow((abs(r.y)-11.)/6.,2.))*(.45+.55*cos(r.x*.1848)*(1.-smoothstep(4.,20.,rp.x))):.25*exp(-r.y*r.y/12.); e*=1.5; e+=${vec('#FF9C4E')}*pool*road*.16; e+=${vec('#FF9C4E')}*.03*walk;
      gl_FragColor=vec4(paint(air(c,vX,1.))+e*${num(0, .5, 1)}*(1.-pk*.7)*exp(-dist/3200.),1.); }`,
    { uniforms: { uU: { value: new THREE.Vector2(...U) }, uV: { value: new THREE.Vector2(...V) }, uTw: { value: new THREE.Vector2(tx, tz) } } }), 12);

  // ---- 高架路 ----
  put(ribbon(way, wayTan, LEN, G), shader('attribute vec3 a; varying vec3 vX,vA; void main(){ vX=position; vA=a; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }',
    `varying vec3 vX,vA; void main(){ vec2 px=max(fwidth(vA.xy),.001); vec3 c,e=vec3(0.); float s=vA.x,y=vA.y, top=step(.5,vA.z);
      if(top>.5){ c=vec3(.47,.51,.59); float mk=clamp((.14-abs(abs(y)-.5))/px.y+.5,0.,1.)+clamp((.12-abs(abs(y)-4.3))/px.y+.5,0.,1.)*step(.5,fract(s/12.)); c=mix(c,vec3(.92),mk*.8); e=cars(s,y,2.,77.,px.y,px.x)*1.7+${vec('#FF9C4E')}*.10; }
      else { c=mix(vec3(.78,.82,.88),vec3(.93,.94,.95),step(1.6,y)); c*=.94+.06*step(.04,fract(s/14.)); e=${vec('#FF9C4E')}*step(3.4,y)*.75; }
      vec3 k=(top>.5?vec3(.98,.97,.95):vec3(.72,.80,.94))*uE.x+(top>.5?vec3(.62,.42,.48):vec3(.42,.34,.56))*uE.y+vec3(.06,.066,.15)*uE.z;
      gl_FragColor=vec4(paint(air(c*k,vX,1.))+e*${num(0, .5, 1)}*exp(-length(vX-cameraPosition)/3200.),1.); }`, { set: { side: THREE.DoubleSide } }), 11);

  // ---- 东京塔 ----
  const tw = buildTower(); tw.rotateY(-az + deg(20)); tw.translate(tx, G, tz);   // 转一点，能同时看到两面，更立体
  put(tw, shader('attribute float k; uniform vec2 uTw; varying vec3 vX,vN; varying float vK,vB; void main(){ vX=position; vN=normal; vK=k; vB=dot(position.xz-uTw,normalize(cameraPosition.xz-uTw)); gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }',
    `varying vec3 vX,vN; varying float vK,vB; void main(){ vec3 n=normalize(vN); float y=vX.y-uG, b=floor(y/47.6), org=step(.5,mod(b+1.,2.)); float lam=dot(n,normalize(vec3(uSun.x,uSun.y*.8+.2,uSun.z*.3))), lit=smoothstep(-.1,.25,lam);
      vec3 al=mix(${vec('#F6F2EE')},${vec('#EE5A20')},org); bool glass=vK>1.5; if(vK>.5) al=${vec('#F7F3EC')}; if(glass) al=${three('#6F93B8', '#5A4A86', '#2A2444')};
      vec3 k=mix(vec3(.88,.80,.84),vec3(1.06,1.,.95),lit)*uE.x+mix(vec3(.40,.24,.42),vec3(.98,.62,.46),lit)*uE.y+vec3(.10,.08,.14)*uE.z; float bk=smoothstep(-6.,5.,vB+(vK>.5?20.:0.)); k*=mix(mix(vec3(.66,.70,.86),vec3(.6,.5,.7),uE.y),vec3(1.),bk); vec3 c=air(al*k,vX,.16-.12*uE.y);
      // 亮灯：从下往上打，腿根和展望台最亮
      float up=.62+.5*exp(-y/38.)+.42*exp(-pow((y-112.)/26.,2.))+.3*exp(-pow((y-214.)/20.,2.)); vec3 wm=mix(${vec('#FFB45A')},${vec('#FF7A1E')},org); if(vK>.5) wm=${vec('#FFC27A')}; if(glass) wm=${vec('#FFF0C4')}*1.15;
      wm*=up*mix(.72,1.12,lit)*mix(.5,1.,bk); gl_FragColor=vec4(paint(c)+wm*${num(0, .32, 1.05)},1.); }`, { uniforms: { uTw: { value: new THREE.Vector2(tx, tz) } }, set: { side: THREE.DoubleSide } }), 10);
  // 夜里塔周围一圈暖雾
  put(new THREE.PlaneGeometry(1, 1), shader(`uniform vec3 uAt; varying vec2 vQ; void main(){ vQ=position.xy*2.; vec4 p=viewMatrix*vec4(uAt,1.); p.xy+=position.xy*vec2(330.,480.); gl_Position=projectionMatrix*p; }`,
    `varying vec2 vQ; void main(){ float r=length(vQ); float a=pow(max(1.-r,0.),2.2); gl_FragColor=vec4(${vec('#FF8A3A')}*a*${num(0, .06, .15)},1.); }`,
    { uniforms: { uAt: { value: new THREE.Vector3(tx, G + 135, tz) } }, set: { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } }), -20);

  // ---- 小光点：路灯常亮，障碍灯慢慢明灭 ----
  put(inst(new THREE.PlaneGeometry(1, 1), { iP: [lamp.iP, 4], iC: [lamp.iC, 4] }, lamp.iP.length / 4), shader(
    `uniform float uB; attribute vec4 iP,iC; varying vec2 vQ; varying vec3 vC; void main(){ vQ=position.xy*2.; vec4 p=viewMatrix*vec4(iP.xyz,1.); float L=length(p.xyz), night=${num(0, .55, 1)};
      float bl=iC.w<0.?1.:.12+.88*pow(.5+.5*sin(uB*1.7+iC.w*6.283),2.); vC=iC.rgb*bl*night*exp(-L/3000.)*(iC.w<0.?1.:1.5); float s=max(iP.w*2.4,L*.0052)*step(.01,night); p.xy+=position.xy*s; gl_Position=projectionMatrix*p; }`,
    `varying vec2 vQ; varying vec3 vC; void main(){ float r=length(vQ); float a=pow(max(1.-r,0.),2.)*.9+smoothstep(.4,.2,r)*.8; gl_FragColor=vec4(vC*a,1.); }`,
    { uniforms: { uB: { value: 0 } }, set: { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } }), -10);
  const blink = root.children.at(-1).material.uniforms.uB;

  // ---- 飞机：白天拖一道淡淡的尾迹，夜里只看见灯在闪。绕着窗外慢慢飞过去，歇一会儿再来 ----
  const jet = new THREE.Group(); jet.rotation.order = 'YXZ'; jet.scale.setScalar(1.7); root.add(jet);
  const fly = (geo, m, order) => { const x = new THREE.Mesh(geo, m); x.frustumCulled = false; x.renderOrder = order; x.matrixAutoUpdate = false; jet.add(x); return x; };
  const JV = 'varying vec3 vN,vX,vP; void main(){ vP=position; vN=mat3(modelMatrix)*normal; vec4 p=modelMatrix*vec4(position,1.); vX=p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }';
  fly(buildJet(), shader(JV, `varying vec3 vN,vX,vP; void main(){ float l=smoothstep(-.1,.3,dot(normalize(vN),normalize(uSun+vec3(0.,.4,0.)))); vec3 c=mix(${three('#B4C6DE', '#8A6FA6', '#20264A')},${three('#FFFFFF', '#FFD2B4', '#2E3560')},l); gl_FragColor=vec4(paint(air(c,vX,.16)),1.); }`, { set: { side: THREE.DoubleSide } }), 9);
  const wake = new THREE.PlaneGeometry(900, 1); wake.translate(-480, 0, 0); const trail = fly(wake, shader('varying vec2 vQ; void main(){ vQ=vec2(-(position.x+30.)/900.,position.y*2.); vec3 p=position; p.y=position.y*mix(5.,26.,vQ.x); gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(p,1.); }',
    `varying vec2 vQ; void main(){ float a=(1.-smoothstep(.1,1.,vQ.x))*smoothstep(0.,.03,vQ.x)*(1.-vQ.y*vQ.y)*(.7+.3*vnoise(vec2(vQ.x*40.,vQ.y*2.))); gl_FragColor=vec4(paint(${three('#FFFFFF', '#FFD0B8', '#4A5490')}),a*${num(0.7, 0.75, 0.08)}); }`, { set: { transparent: true, depthWrite: false, side: THREE.DoubleSide } }), -25);
  const spots = new THREE.PlaneGeometry(1, 1), winks = fly(inst(spots, { iP: [[0, -4, 0, 0, 2, -1, 31, 1, 2, -1, -31, 2, -30, 6, 0, 3], 4] }, 4), shader(`uniform float uB; attribute vec4 iP; varying vec2 vQ; varying vec3 vC; void main(){ vQ=position.xy*2.; vec4 p=viewMatrix*modelMatrix*vec4(iP.xyz,1.); float k=iP.w, f=fract(uB*.8+k*.13); vC=(k<.5?vec3(1.,.95,.85)*(.6+1.6*step(.88,f)):k<1.5?vec3(.3,1.,.5):k<2.5?vec3(1.,.25,.2):vec3(1.)*2.2*step(.92,f))*${num(0, 0.5, 1)}; p.xy+=position.xy*length(p.xyz)*.0075; gl_Position=projectionMatrix*p; }`,
    'varying vec2 vQ; varying vec3 vC; void main(){ float r=length(vQ); gl_FragColor=vec4(vC*(pow(max(1.-r,0.),2.)+smoothstep(.35,.15,r)),1.); }', { uniforms: { uB: blink }, set: { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } }), -9);
  const ways = glass.map(w => Math.atan2(-w.nx, w.nz)), mid = Math.atan2(ways.reduce((s, a, i) => s + Math.sin(a) * glass[i].len, 0), ways.reduce((s, a, i) => s + Math.cos(a) * glass[i].len, 0));      // 窗大致朝哪边

  // 太阳方向跟着室内的主光走，屋里的光斑和窗外的亮面才对得上
  const SUN = Object.fromEntries(['day', 'dusk', 'night'].map(n => [n, new THREE.Vector3(...L.sun[n]).normalize()]));
  let drift = 3200;                                                          // 从这一刻开场：云峰正好在塔的左边，塔尖后面是干净的天
  const update = dt => {
    const e = W.env; shared.uE.value.set(e.day, e.dusk, e.night);
    shared.uSun.value.set(0, 0, 0).addScaledVector(SUN.day, e.day).addScaledVector(SUN.dusk, e.dusk).addScaledVector(SUN.night, e.night).normalize();
    if (!W.reduce) drift += dt; shared.uT.value = drift; blink.value = W.t; shared.uExp.value = W.renderer.toneMappingExposure;
    const k = ((drift - 3182) % 110 + 110) % 110 / 75; jet.visible = k < 1 && !W.reduce; if (!jet.visible) return;
    const a = mid + (k - 0.5) * 2.3, r = 1750; jet.position.set(Math.sin(a) * r, 285 - 40 * k, -Math.cos(a) * r); jet.rotation.set(0.42, -a, -0.02); trail.visible = e.night < 0.9; winks.visible = e.day < 0.9;
  };
  const baseFloor = Math.max(2, Math.round(-G / 3.9) + 1);
  const setFloor = floorNum => {
    const f = Number.isFinite(floorNum) ? Math.max(1, floorNum) : baseFloor;
    const dy = (baseFloor - f) * 3.9;
    root.position.y = dy;
    root.updateMatrixWorld(true);
    shared.uG.value = G + dy;
  };
  root.traverse(o => { o.updateMatrix(); }); update(0);
  return { update, setFloor };
}

// 客机：机头朝 +x，长 62 米
function buildJet() {
  const pos = [], nor = [], q = new THREE.Vector3(), add = (g, x, y, z, m) => { g = g.toNonIndexed(); if (m) g.applyMatrix4(m); g.translate(x, y, z); g.computeVertexNormals(); pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); };
  add(new THREE.LatheGeometry([[0.01, -31], [0.8, -29], [2.4, -20], [2.9, -12], [2.9, 20], [2.3, 26], [1.2, 30], [0.01, 31]].map(p => q.clone().set(p[0], p[1], 0)).map(p => new THREE.Vector2(p.x, p.y)), 10).rotateZ(-Math.PI / 2), 0, 0, 0);
  const wing = (x, y, span, root, tip, sweep, up, side) => { const g = new THREE.BufferGeometry(), a = [x + root / 2, y, 0], b = [x - root / 2, y, 0], c = [x - sweep - tip / 2, y + up, side * span], d = [x - sweep + tip / 2, y + up, side * span], t = 0.5; const tri = (...p) => p.flat(); g.setAttribute('position', new THREE.Float32BufferAttribute([...tri(a, b, c), ...tri(a, c, d), ...tri([a[0], y - t, 0], c, [b[0], y - t, 0]), ...tri([a[0], y - t, 0], d, c)], 3)); g.computeVertexNormals(); pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); };
  for (const s of [-1, 1]) { wing(3, -1.4, 30, 11, 2.6, 14, 2.6, s); wing(-26, 1, 10, 6, 2.4, 6, 0.8, s); add(new THREE.CylinderGeometry(1.5, 1.2, 6, 8).rotateZ(-Math.PI / 2), 3, -3.2, s * 10); }
  const fin = new THREE.BufferGeometry(); fin.setAttribute('position', new THREE.Float32BufferAttribute([-21, 2, 0, -29, 2, 0, -33, 11, 0, -21, 2, 0, -33, 11, 0, -29.5, 11, 0], 3)); fin.computeVertexNormals(); pos.push(...fin.attributes.position.array); nor.push(...fin.attributes.normal.array);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); return g;
}

// 高架路的带子：桥面一条，两侧护栏连着梁
function ribbon(way, tan, len, G) {
  const pos = [], at = [], idx = [], strips = [[-10, 19, 10, 19, 1], [-10, 16, -10, 20, 0], [10, 16, 10, 20, 0]];
  for (const [o0, y0, o1, y1, top] of strips) {
    const base = pos.length / 3;
    way.forEach((p, i) => { const s = i / (way.length - 1) * len, t = tan[i]; for (const [o, y] of [[o0, y0], [o1, y1]]) { pos.push(p.x - t.z * o, G + y, p.z + t.x * o); at.push(s, top ? o : y - 16, top); } });
    for (let i = 0; i < way.length - 1; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('a', new THREE.Float32BufferAttribute(at, 3)); g.setIndex(idx); return g;
}

// 塔：四条内收的腿，每条腿自己是一根格子柱；展望台以上收成一根
function buildTower() {
  const pos = [], nor = [], kind = [], a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), s = new THREE.Vector3(), t = new THREE.Vector3();
  const tri = (p, q, r, n, k) => { for (const v of [p, q, r]) { pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); kind.push(k); } };
  const strut = (p, q, w, k = 0) => {
    a.set(...p); b.set(...q); d.subVectors(b, a).normalize(); s.set(0, 1, 0); if (Math.abs(d.y) > 0.9) s.set(1, 0, 0);
    t.crossVectors(d, s).normalize(); s.crossVectors(t, d).normalize(); const c = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => t.clone().multiplyScalar(x * w / 2).addScaledVector(s, y * w / 2));
    for (let i = 0; i < 4; i++) { const u = c[i], v = c[(i + 1) % 4], n = u.clone().add(v).normalize(), p0 = a.clone().add(u), p1 = a.clone().add(v), q0 = b.clone().add(u), q1 = b.clone().add(v); tri(p0, p1, q1, n, k); tri(p0, q1, q0, n, k); }
  };
  const drum = (y0, r0, y1, r1, k, n = 8, cap = false) => {
    for (let i = 0; i < n; i++) {
      const f = (j, r, y) => { const g = (j + 0.5) / n * Math.PI * 2; return new THREE.Vector3(Math.cos(g) * r, y, Math.sin(g) * r); };
      const p0 = f(i, r0, y0), p1 = f(i + 1, r0, y0), q0 = f(i, r1, y1), q1 = f(i + 1, r1, y1), nn = p0.clone().add(p1); nn.y = (r0 - r1) * 2; nn.normalize(); tri(p0, p1, q1, nn, k); tri(p0, q1, q0, nn, k);
      if (cap) tri(q0, q1, new THREE.Vector3(0, y1, 0), new THREE.Vector3(0, 1, 0), k);
    }
  };
  const prof = [[0, 44], [15, 37.5], [30, 32], [50, 26], [75, 20.4], [100, 16.2], [125, 13], [150, 10.4], [175, 8.4], [200, 6.8], [223, 5.6], [262, 3.4]];
  const hw = y => { let i = 0; while (i < prof.length - 2 && prof[i + 1][0] < y) i++; const [y0, w0] = prof[i], [y1, w1] = prof[i + 1]; return lerp(w0, w1, clamp((y - y0) / (y1 - y0))); };
  const leg = y => lerp(13, 7.5, clamp(y / 100));                        // 腿自己有多粗
  const Q = [[1, 1], [-1, 1], [-1, -1], [1, -1]], low = [0, 10, 21, 33, 46, 60, 75, 90, 105, 119], high = [131, 144, 156, 168, 179, 190, 200, 210, 220];
  for (let i = 0; i < low.length - 1; i++) {
    const y0 = low[i], y1 = low[i + 1], h0 = hw(y0), h1 = hw(y1), l0 = leg(y0), l1 = leg(y1);
    for (const [sx, sz] of Q) {
      const c = (y, h, l) => [[sx * h, y, sz * h], [sx * (h - l), y, sz * h], [sx * (h - l), y, sz * (h - l)], [sx * h, y, sz * (h - l)]], A = c(y0, h0, l0), B = c(y1, h1, l1);
      for (let j = 0; j < 4; j++) { strut(A[j], B[j], j === 0 ? 2.7 : 1.9); strut(A[j], B[(j + 1) % 4], 1.0); strut(A[(j + 1) % 4], B[j], 1.0); strut(B[j], B[(j + 1) % 4], 1.2); }
    }
    if (y1 >= 46) for (let j = 0; j < 4; j++) {                           // 腿之间：上半段才有横梁和大叉
      const [p, q] = [Q[j], Q[(j + 1) % 4]], P = (y, h, z) => [z[0] * h, y, z[1] * h]; strut(P(y1, h1, p), P(y1, h1, q), y1 === 46 ? 2.6 : 1.7);
      if (y0 >= 46) { strut(P(y0, h0, p), P(y1, h1, q), 1.1); strut(P(y0, h0, q), P(y1, h1, p), 1.1); }
    }
  }
  for (let j = 0; j < 4; j++) {                                           // 腿间的拱
    const p = Q[j], q = Q[(j + 1) % 4]; let last = null;
    for (let i = 0; i <= 10; i++) { const k = i / 10, y = 22 + 20 * Math.sin(k * Math.PI), h = hw(y), m = (k - 0.5) * 2 * (h - leg(y) * 0.6) / h, now = [lerp(p[0], q[0], (m + 1) / 2) * h, y, lerp(p[1], q[1], (m + 1) / 2) * h]; if (last) strut(last, now, 1.7); last = now; }
  }
  for (let i = 0; i < high.length - 1; i++) {
    const y0 = high[i], y1 = high[i + 1], h0 = hw(y0), h1 = hw(y1);
    for (let j = 0; j < 4; j++) { const p = Q[j], q = Q[(j + 1) % 4], P = (y, h, z) => [z[0] * h, y, z[1] * h]; strut(P(y0, h0, p), P(y1, h1, p), 2.3); strut(P(y0, h0, p), P(y1, h1, q), 1.05); strut(P(y0, h0, q), P(y1, h1, p), 1.05); strut(P(y1, h1, p), P(y1, h1, q), 1.3); }
  }
  strut([0, 46, 0], [0, 222, 0], 4.2);                                    // 中间的电梯井
  // 大展望台：两层
  drum(116.5, 15, 120, 20.5, 1); drum(120, 20.5, 121.6, 20.5, 1); drum(121.6, 20.1, 124.8, 20.1, 2); drum(124.8, 20.5, 126.4, 20.5, 1); drum(126.4, 20.1, 129.4, 20.1, 2); drum(129.4, 20.5, 131, 20.5, 1); drum(131, 20.5, 134, 12, 1, 8, true);
  // 特别展望台
  drum(217, 6.5, 220, 10, 1, 10); drum(220, 10, 221.4, 10, 1, 10); drum(221.4, 9.7, 225, 9.7, 2, 10); drum(225, 10, 226.6, 10, 1, 10); drum(226.6, 10, 230, 5.2, 1, 10, true);
  // 塔尖
  drum(230, 4.6, 254, 3.5, 0, 6); drum(254, 4.6, 256, 4.6, 0, 6, true); drum(256, 2.9, 284, 2.4, 0, 6); drum(284, 3.4, 285.6, 3.4, 0, 6, true); drum(285.6, 2.0, 312, 1.6, 0, 6); drum(312, 1.25, 333, 0.7, 0, 6);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('k', new THREE.Float32BufferAttribute(kind, 1)); return g;
}

// 云的底图：把一堆球按积云的长法堆起来，只存朝向和轮廓。明暗到了天上再按太阳算两层色块，所以边是干净的
function bakeClouds() {
  const rand = rng(77), at = [], ns = [];
  const rt = new THREE.WebGLRenderTarget(2048, 2048, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); rt.texture.anisotropy = 4;
  // 每朵云占一格：格子左下角 ox/oy、宽 w、高 h（画布 0 到 1）；shape 是轮廓高度
  const cell = (ox, oy, w, h, shape, n, r0) => {
    const asp = h / w, one = (x, y, z, r, k, c) => { if (x - r < 0.012 || x + r > 0.988 || y + r > asp * 0.985) return; at.push(ox + x * w, oy + y * w, z * w, r * w); ns.push(ox + c[0] * w, oy + c[1] * w, k, oy); };
    const kids = (x, y, z, r, lv, c) => {
      one(x, y, z, r, [0.55, 0.7, 1][lv], c); if (lv === 0) return;
      const k = lv === 2 ? 8 : 6;
      for (let i = 0; i < k; i++) { const a = -0.25 + (i + rand()) / k * 3.64, rr = r * lerp(0.34, 0.56, rand()), s = r * lerp(0.7, 0.92, rand()); kids(x + Math.cos(a) * s, y + Math.sin(a) * s, z + (rand() - 0.35) * r * 0.5, rr, lv - 1, c); }
    };    for (let i = 0; i < n; i++) { const x = (i + 0.5) / n + (rand() - 0.5) * 0.6 / n, top = shape(x) * asp; let y = 0; while (y < top - 0.001) { const r = r0 * lerp(0.7, 1.15, rand()) * lerp(1, 0.72, y / asp); const q = [x + (rand() - 0.5) * r * 0.9, Math.min(y, Math.max(0, top - r))]; kids(...q, rand() * 0.09 - y * 0.25, Math.min(r, Math.max(top * 0.6, 0.012)), 2, q); y += r * 0.9; } }
  };
  const hill = (x, c, w) => Math.exp(-((x - c) ** 2) / (w * w));
  cell(0, 0.5, 1, 0.5, x => 0.8 * hill(x, 0.4, 0.13) + 0.52 * hill(x, 0.62, 0.12) + 0.3 * hill(x, 0.2, 0.12) + 0.2 * hill(x, 0.85, 0.09) + 0.05, 11, 0.085);
  cell(0, 0.25, 1, 0.25, x => 0.78 * hill(x, 0.66, 0.11) + 0.5 * hill(x, 0.45, 0.13) + 0.34 * hill(x, 0.2, 0.12) + 0.3 * hill(x, 0.87, 0.07) + 0.06, 14, 0.055);
  cell(0, 0, 0.5, 0.25, x => 0.46 * hill(x, 0.45, 0.2) + 0.26 * hill(x, 0.74, 0.13), 7, 0.085);
  cell(0.5, 0, 0.5, 0.25, x => 0.36 * hill(x, 0.3, 0.15) + 0.48 * hill(x, 0.62, 0.17) + 0.12 * hill(x, 0.87, 0.07), 8, 0.08);
  const g = new THREE.InstancedBufferGeometry(), s = new THREE.IcosahedronGeometry(1, 3); g.setAttribute('position', s.attributes.position);
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(at), 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(ns), 4)); g.instanceCount = at.length / 4;
  const m = new THREE.ShaderMaterial({
    vertexShader: 'attribute vec4 iA,iB; varying vec3 n; varying vec2 y; void main(){ vec3 q=normalize(position); vec3 p=q*iA.w+iA.xyz; vec2 e=(p.xy-iB.xy); vec3 m=vec3(e,.06); n=normalize(mix(normalize(m),q,iB.z)); y=vec2(p.x,p.y-iB.w); gl_Position=vec4(p.xy*2.-1.,-p.z*2.,1.); }',
    fragmentShader: 'varying vec3 n; varying vec2 y; void main(){ if(y.y<.006+.003*sin(y.x*70.)+.002*sin(y.x*173.)) discard; gl_FragColor=vec4(normalize(n)*.5+.5,1.); }',
  });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; const sc = new THREE.Scene(); sc.add(mesh);
  const r = W.renderer, was = r.getRenderTarget(), cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
  r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(); r.render(sc, new THREE.Camera()); r.setRenderTarget(was); r.setClearColor(cc, ca);
  g.dispose(); s.dispose(); m.dispose(); return rt.texture;
}
