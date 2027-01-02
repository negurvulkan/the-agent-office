// 克劳德娘（Claude-chan）的上色和用法，一个文件，只依赖 three（0.188）。模型是 claude-chan.vrm，用 @pixiv/three-vrm 3.x 读。
// 角色设计：ZipZipPipe《大AI和小AI们》。画稿参考：ApprenTice《Claude-Girl》（CC BY-NC-SA 4.0）。这个文件里嵌着一张照它改的眼珠图，所以跟模型一样，按 CC BY-NC-SA 4.0 放出。非官方同人作品，跟 Anthropic 无关。
// Claude-chan shading and iris by lazy088 (iris adapted from ApprenTice, "Claude-Girl"). Character design: ZipZipPipe. License: CC BY-NC-SA 4.0, https://creativecommons.org/licenses/by-nc-sa/4.0/ . Not covered by the MIT license.
// 这个文件是由好几个小文件合成的。注释里说的 look.js、look-data.js、look-core.js、rig.js、arms.js、seat.js、veil.js、tools/scenes 是合并前的名字，仓库里没有：上色和手型的代码都在下面，做模型用的脚本没有放出来。
//
// 用的时候要的几样：穿上上色、坐下站起来、手型。跟 three-vrm 读出来的 vrm 一起用。
//   wear(vrm, opt)            刚读进来时调一次：换上我们的上色，手指放松
//   sit(vrm, k)               k 从 0 到 1：裙子换成坐着的样子，背后的长发往椅背两边让开；坐着时铺在腿上的裙子不再乱晃（不然会被大腿顶开）
//   hand(vrm, side, name, k)  手型：relax flat type point hold open fold pinch（捏着一张纸、一部手机）pen（捏着笔）cup（环住杯子）。k 小于 1 就只往那边靠一点，每帧调一次就是慢慢变过去
//
// ———— 上色 ————
// 克劳德娘的上色。three.js 0.188 的 WebGLRenderer 用，不要后期、不要模板缓冲。颜色都在 look-data.js 里。
//
//   dress(root, opt)   root 是她那一组（blueprint 的坐标）；按 mesh.userData.kind 换材质、加描边、加头发投影、让眉毛睫毛透出来
//                      opt：head 头那一组（默认就是 root）| line 线宽倍数，0 不描 | outer 头发最外圈加粗那一遍 | shadow 头发投影 | through 眉睫透出来的倍数 | order 排在世界里别的东西之前画
//   undress(root)      脱掉加上去的东西
//   setLight(root, { dir, color, sky, ground, rim, rimDir, rimWide })   换光；dir 指向光源（世界坐标）；rim 是边缘光的颜色，rimDir 是它从哪来（不给就跟着 dir），rimWide 是宽度倍数；
//                      post 是场景后期那一遍 Neutral 色调映射的曝光（没有后期就不写）
//   preset(root, 'day' | 'night')   两组现成的光：白天办公室、夜里。返回那一组的内容，里面的 bg 是配得上的背景色
//   azimuth(角度, 仰角)   把"光转到几度"变成 dir；0 在脸正前方，正数转到她的左手边（正面图的右边）
//
// 每个网格可以自己带几样：userData.color / shade / deep / hi 换颜色（写 '#RRGGBB'），userData.line 换墨线颜色（写 false 就不描），userData.lineWide 线宽倍数，userData.map 一张贴图（透明的地方露底色，绣花用）。
// 支持变形、骨骼、InstancedMesh（金链用得上）。
import * as THREE from 'three';

const data = (() => {
  // look.js 要用的几个数和两个小工具：她的配色，眼睛、鼻子、嘴在哪（头的坐标，单位 u，1u = 0.9 毫米，原点在下巴底，x 朝她的左手边，y 朝上，z 朝脸前方）。
  const B = {
    color: {
      hair: '#E9713B', hairD: '#B5471F', hairDD: '#7E2A14', hairL: '#F8995C', ring: '#FFC596', hairLine: '#471611',
      skin: '#FDEAE0', s1: '#F4C6B6', s2: '#D89686', blush: '#F5A596', skinLine: '#9C4A3C', lip: '#D9786A',
      iris: ['#6E2C14', '#B85A1E', '#EE9A38', '#FBC663', '#FFEAB2'], pupil: '#4A1D10', lash: '#2E1613', brow: '#A9502B', white: '#FFF9F4',
      cloth: '#FBF4EC', clothD: '#DCC7BE', clothDD: '#B4968C', clothLine: '#5A3A34',
      black: '#2B2123', blackL: '#524245', blackD: '#150F11', gold: '#C88D4A', goldL: '#F7DDA8', goldD: '#7B4525', cream: '#F6E6CC',
      petal: '#E2662C', petalD: '#A83C18', petalL: '#F6965A', petalT: '#FFD0A2', core: '#EFA66C', coreL: '#FFE6C2',
    },
    flower: { n: [.78, .16, .6] },
  };
  const tilt = q => q.map(([a, b]) => [18.6 + a * Math.cos(Math.PI / 60) - b * Math.sin(Math.PI / 60), 76.2 + a * Math.sin(Math.PI / 60) + b * Math.cos(Math.PI / 60)]);
  const FX = { eye: { x: 37.4, y: 79.2, rx: 9.7, ry: 11.6 }, lid: tilt([[-.8, -1.8], [2.2, -1.2], [4.6, 2.4], [10.2, 6.4], [18.6, 8.9], [27.6, 8.5], [35.4, 6.2]]), nose: 46, mouth: { y: 29, half: 7 } };
  const lerp = (a, b, t) => a + (b - a) * t, hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const mixHex = (a, b, t) => { const p = hex(a), q = hex(b); return '#' + p.map((v, i) => Math.round(lerp(v, q[i], t)).toString(16).padStart(2, '0')).join(''); };
  // 过点的平滑折线（向心 Catmull-Rom）
  function curve(pts, seg = 16) {
    const n = pts.length, at = i => i < 0 ? [2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]] : i >= n ? [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]] : pts[i], out = [];
    for (let i = 0; i < n - 1; i++) {
      const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2), e = 1e-6, t1 = Math.sqrt(far(a, b)) + e, t2 = t1 + Math.sqrt(far(b, c)) + e, t3 = t2 + Math.sqrt(far(c, d)) + e, L = (p, q, t, u, v) => [lerp(p[0], q[0], (t - u) / (v - u)), lerp(p[1], q[1], (t - u) / (v - u))];
      for (let k = 0; k < seg; k++) { const t = lerp(t1, t2, k / seg), A1 = L(a, b, t, 0, t1), A2 = L(b, c, t, t1, t2), A3 = L(c, d, t, t2, t3); out.push(L(L(A1, A2, t, 0, t2), L(A2, A3, t, t1, t3), t, t1, t2)); }
    }
    out.push(pts[n - 1].slice(0, 2)); return out;
  }
  return { B, FX, mixHex, curve };
})();

const core_ = (() => {
  const { B, FX, mixHex, curve } = data;
  // 上色共用的底子：颜色表、顶点着色器、片元里共用的几段。各部位的画法在 look-face / look-hair / look-cloth，穿上和换光在 look.js。
  // 头发就用定稿图上的原色；虹膜是金橙色，上深下亮；白布的亮面压下来，才有地方画第二档
  const K = { ...B.color, pupil: '#3A120B', iris: ['#552318', '#97492A', '#EB8A3F', '#FDB76C', '#FFE6C4'], cloth: '#F7ECE5', clothD: '#D8C0B8' }, C = h => new THREE.Color(h), U = v => ({ value: v }), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // 蓝图里没有直接写的中间色，都从蓝图的颜色调出来
  const PALETTE = {
    ...K, skinWarm: mixHex(K.s1, K.blush, .55), skinFringe: mixHex(K.skin, K.s1, .52), skin12: mixHex(K.s1, K.s2, .16),
    hairM: mixHex(K.hairD, K.hair, .56), hairDeep: mixHex(K.hairDD, K.hairLine, .35), ringSoft: '#FFC79C', hairGap: '#6A2A16', hairDrop: '#8A3A1F', petalRoot: '#8E3214', petalTip: '#FFD9A8', clothTint: '#E6D2CA', clothDrop: '#CDB4AB', hairRim: mixHex(K.ring, '#FFFFFF', .5), hairBounce: mixHex(K.hairD, K.blush, .3),
    white1: mixHex(K.white, K.clothD, .78), white2: mixHex(K.clothD, K.clothDD, .4), irisEdge: mixHex(K.pupil, K.iris[0], .45), lidLine: mixHex(K.skinLine, K.s2, .25), lashIn: mixHex(K.lash, K.hairDD, .45), lashOut: mixHex(K.lash, K.hairDD, .3),
    creamD: mixHex(K.cream, K.clothDD, .42), creamDD: mixHex(K.cream, K.clothDD, .85), creamL: mixHex(K.cream, '#FFFFFF', .7), coreD: mixHex(K.core, K.goldD, .5), tasselD: mixHex(K.cream, K.gold, .62), mouthIn: mixHex(K.s2, K.hairDD, .4),
  };

  // ———————————————————————————— 椅背、胳膊 ————————————————————————————
  // 坐着时长发夹在背和椅背中间，到腰那儿从两边垂下去。她往后靠、转身，头发会陷进椅背，再从木板的侧面、背面穿出来；手搭着扶手往后靠，胳膊肘顶着椅背，头发没处去，会从袖子里钻出来。画之前挪一下：
  //   陷进椅背的贴着它滑出来，靠边的绕过边角往外，中间的往前，越深的贴得越紧（前后次序不乱）；上臂中段到肘那么高的，一律留在袖子后面；让袖子的时候又退进椅背边上的，再往外挪出去。
  // 里层的发束和外层的长发是两张网，切法不一样：都退到同一个面上就会互相钻出碎斑，所以外层（layer = 1）比里层多退 layer 毫米数
  // 尺寸照办公室那把椅子（米，椅子自己的坐标，原点在坐垫中心正下方的地面）。uSeat 是世界 → 椅子，uSeatOn 是管几成，uArm 是左肩、左肘、右肩、右肘（椅子的坐标）。slip 是同一件事的 js 版，检查时量东西用，两边要一起改
  const SLIP = { edge: .252, soft: .018, layer: .010, round: .11, early: .28 };
  const slip = (p, on = 1, arm = null, rest = -50, outer = 0) => {
    const S = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, y = p.y - .48, g = SLIP.soft, h = on * S(-.08, -.005, y) * (1 - S(.565, .63, y));
    if (h > 0) { const e = SLIP.edge + .014 * Math.sin(clamp(y / .4, 0, 1) * Math.PI) - .011 * Math.max(0, (y - .36) / .2), q = (y - .19) / .13, x0 = Math.abs(p.x), b0 = -.213 - .15831 * y + .018 * Math.exp(-q * q) + .33 * Math.min(x0, e) ** 2 - p.z, x = x0 + SLIP.early * Math.max(e + .02 - x0, 0) * h * (1 - S(.28, .46, y)) * S(.10, .22, y) * S(-.05, .01, b0) * (1 - S(.12, .2, b0)) * S(.10, .18, x0); p.x = p.x < 0 ? -x : x; const c = Math.min(x, e), a = e - x + g, b = -.213 - .15831 * y + .018 * Math.exp(-q * q) + .33 * c * c - p.z + g, m = Math.min(a, b); if (m > 0) { const k = (1 - g * (1 - Math.exp(-m / g)) / m) * h * (1 - S(.22, .36, b)), R = SLIP.round, u = Math.max(R - a, 0), v = Math.max(R - b, 0), q = R / Math.max(u, v, .02) - 1, w = S(.01, .03, Math.max(u, v)); p.x += k * u * q * w * (p.x < 0 ? -1 : 1); p.z += k * (b + (v * q - b) * w); } }
    if (arm) { const s = p.x > 0 ? 1 : -1, A = arm[s > 0 ? 0 : 2], E = arm[s > 0 ? 1 : 3], d = A.y - E.y, t = (A.y - p.y) / Math.max(d, .02), u = clamp(t, 0, 1), cx = A.x + (E.x - A.x) * u, cz = A.z + (E.z - A.z) * u, e = p.z - cz + .040 + .018 * S(.3, .7, u) + .012 + SLIP.layer * outer; if (e > 0) p.z -= (e - .012 * (1 - Math.exp(-e / .012))) * on * S(.35, .6, t) * (1 - S(.08, .15, E.y - p.y)) * S(-.10, -.07, (p.x - cx) * s) * (1 - S(.07, .12, p.z - cz)) * (1 - S(20, 60, rest)) * S(.04, .10, d);
      if (h > 0) { const E2 = SLIP.edge + .014 * Math.sin(clamp(y / .4, 0, 1) * Math.PI) - .011 * Math.max(0, (y - .36) / .2), q = (y - .19) / .13, X = Math.abs(p.x), c = Math.min(X, E2), b = -.213 - .15831 * y + .018 * Math.exp(-q * q) + .33 * c * c - p.z, a = E2 - X + g, near = S(.2, .9, t) * (1 - S(.06, .20, E.y - p.y)) * S(.04, .10, d); if (a > 0) p.x += (a - g * (1 - Math.exp(-a / g))) * h * S(-.004 - .040 * near, .006, b) * (1 - S(.055, .085, a)) * (1 - S(.22, .36, b)) * s; } }
    return p;
  };
  const SEATBACK = /* glsl */`
  #ifdef CHAIR
    uniform mat4 uSeat; uniform float uSeatOn; uniform vec3 uArm[4];
    vec3 slip(vec3 w, float rest) {
      vec3 p = (uSeat * vec4(w, 1.)).xyz, p0 = p; float y = p.y - .48, g = ${SLIP.soft}, h = uSeatOn * smoothstep(-.08, -.005, y) * (1. - smoothstep(.565, .63, y));
      if (h > 0.) {
        float e = ${SLIP.edge} + .014 * sin(clamp(y / .4, 0., 1.) * PI) - .011 * max(0., (y - .36) / .2), q = (y - .19) / .13, x0 = abs(p.x), l0 = min(x0, e), b0 = -.213 - .15831 * y + .018 * exp(-q * q) + .33 * l0 * l0 - p.z;
        float x = x0 + ${SLIP.early} * max(e + .02 - x0, 0.) * h * (1. - smoothstep(.28, .46, y)) * smoothstep(.10, .22, y) * smoothstep(-.05, .01, b0) * (1. - smoothstep(.12, .2, b0)) * smoothstep(.10, .18, x0); p.x = p.x < 0. ? -x : x;   /* 腰这一段早一点往边上走，绕过垫子角的时候不折 */
        float c = min(x, e), a = e - x + g, b = -.213 - .15831 * y + .018 * exp(-q * q) + .33 * c * c - p.z + g, m = min(a, b);
        if (m > 0.) {   /* 从边角里头 round 深的一点朝外放射着推：靠前的往前，靠边的往外，中间渐变 */
          float k = (1. - g * (1. - exp(-m / g)) / m) * h * (1. - smoothstep(.22, .36, b)), u2 = max(${SLIP.round} - a, 0.), v2 = max(${SLIP.round} - b, 0.), r = max(u2, v2), q2 = ${SLIP.round} / max(r, .02) - 1., w2 = smoothstep(.01, .03, r);
          p.x += k * u2 * q2 * w2 * (p.x < 0. ? -1. : 1.); p.z += k * mix(b, v2 * q2, w2);
        }
      }
      float s = p.x > 0. ? 1. : -1.; vec3 A = s > 0. ? uArm[0] : uArm[2], E = s > 0. ? uArm[1] : uArm[3]; float d = A.y - E.y, t = (A.y - p.y) / max(d, .02), u = clamp(t, 0., 1.); vec3 c = mix(A, E, u); float e = p.z - c.z + .040 + .018 * smoothstep(.3, .7, u) + .012 + ${SLIP.layer} * float(CHAIR - 1);
      if (e > 0.) p.z -= (e - .012 * (1. - exp(-e / .012))) * uSeatOn * smoothstep(.35, .6, t) * (1. - smoothstep(.08, .15, E.y - p.y)) * smoothstep(-.10, -.07, (p.x - c.x) * s) * (1. - smoothstep(.07, .12, p.z - c.z)) * (1. - smoothstep(20., 60., rest)) * smoothstep(.04, .10, d);
      if (h > 0.) {
        float e2 = ${SLIP.edge} + .014 * sin(clamp(y / .4, 0., 1.) * PI) - .011 * max(0., (y - .36) / .2), q = (y - .19) / .13, X = abs(p.x), c2 = min(X, e2), b = -.213 - .15831 * y + .018 * exp(-q * q) + .33 * c2 * c2 - p.z, a = e2 - X + g, near = smoothstep(.2, .9, t) * (1. - smoothstep(.06, .20, E.y - p.y)) * smoothstep(.04, .10, d);   /* 胳膊附近早一点、慢一点往外让，不然会折出一个角 */
        if (a > 0.) p.x += (a - g * (1. - exp(-a / g))) * h * smoothstep(-.004 - .040 * near, .006, b) * (1. - smoothstep(.055, .085, a)) * (1. - smoothstep(.22, .36, b)) * s;
      }
      return w + (p - p0) * mat3(uSeat);
    }
  #endif`;
  // 坐着时贴在深色里衬背后的旧头发，有几个尖会从里衬里顶出来，深红上冒几粒亮橙。导出时分三片记了号（hero/veil.js 的 cover：1 从她右边看、2 正面、4 左边），记在 aLock.y 里（÷7）。
  // 从记了号的那片看过去就算几成"在里头"，上色那边照这个画成里衬的颜色。V 指向镜头，uSeat 是世界 → 椅子
  const TUCK = /* glsl */`
    float tuckOf(float mark, float y, vec3 V, mat3 seat) {
      float c = floor(mark * 7. + .5); if (c < .5) return 0.; vec3 v = seat * V; float l = smoothstep(.62, .80, v.x), r = smoothstep(.62, .80, -v.x);
      return (mod(c, 2.) * r + mod(floor(c * .5), 2.) * (1. - l - r) + floor(c * .25) * l) * uSit * smoothstep(.05, .20, v.z) * smoothstep(-690., -580., y) * smoothstep(-150., -190., y);
    }`;
  // ———————————————————————————— 着色器共用的几段 ————————————————————————————
  const VARY = /* glsl */`varying vec3 vP, vN, vNh, vW, vLock; varying vec2 vU; varying float vScale;
  uniform mat4 uHead; uniform vec3 uSun, uKey, uSky, uGround, uRim, uRimDir; uniform float uRimW, uView, uPost, uSide, uSit;`;
  // 顶点：vP 是网格没变形时在头坐标里的位置（u），表情、骨骼怎么动，画在脸上的东西都跟着走
  const vert = (body = '', normal = '#include <beginnormal_vertex>') => /* glsl */`
  #include <common>
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>
  attribute vec3 aLock; attribute vec3 aSmooth; uniform mat4 uLocal; ${VARY}
  #ifdef SIZE
    attribute vec2 aSize; varying vec2 vSize;
  #endif
  #ifdef ACROSS
    attribute vec3 aAcross; varying vec3 vAcross;
  #endif
  #ifdef BIG
    varying vec3 vBig;                                                              // 大形的朝向：两个数存在 aLock 的 x、y 里（八面体压缩），分大块明暗用
  #endif
  #ifdef ATLAS
    attribute vec2 uv1; varying vec2 vM;
  #endif
  uniform float uWide, uBack;
  ${SEATBACK}
  void main() {
    ${normal}
    #include <morphnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #ifdef SHEET
      vec3 outNormal = objectNormal; objectNormal = normal;                       // 布面自己的朝向也要跟着表情、骨骼转
      #include <morphnormal_vertex>
      #ifdef USE_SKINNING
        objectNormal = (skinMatrix * vec4(objectNormal, 0.)).xyz;
      #endif
      vec3 sheetNormal = objectNormal; objectNormal = outNormal;
    #endif
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
    vec3 at0 = position, n0 = normal;
    #ifdef USE_INSTANCING
      mat3 im = mat3(instanceMatrix); transformed = (instanceMatrix * vec4(transformed, 1.)).xyz; objectNormal = im * objectNormal; at0 = (instanceMatrix * vec4(at0, 1.)).xyz; n0 = im * n0;
    #endif
    vP = (uLocal * vec4(at0, 1.)).xyz; vNh = normalize(mat3(uLocal) * n0); vU = uv; vLock = aLock;
    #ifdef LEGS
      vLock.y = aLock.y > .5 ? 1. + transformed.y : 0.;                           // 裙子底下的腿：记下这会儿离地多高（米）
    #endif
    #ifdef ATLAS
      vM = uv; vU = uv1;
    #endif
    #ifdef SIZE
      vSize = aSize;
    #endif
    #ifdef ACROSS
      vAcross = aAcross;
      #ifdef USE_SKINNING
        vAcross = mat3(skinMatrix) * vAcross;
      #endif
      vAcross = mat3(modelMatrix) * vAcross;
    #endif
    #ifdef BIG
      vBig = vec3(aLock.xy, 1. - abs(aLock.x) - abs(aLock.y)); if (vBig.z < 0.) vBig.xy = (1. - abs(vBig.yx)) * vec2(vBig.x < 0. ? -1. : 1., vBig.y < 0. ? -1. : 1.);
      #ifdef USE_SKINNING
        vBig = mat3(skinMatrix) * vBig;
      #endif
      vBig = normalize(mat3(modelMatrix) * vBig);
    #endif
    vec4 w = modelMatrix * vec4(transformed, 1.);
    #ifdef CHAIR
      if (uSeatOn > 0.) w.xyz = slip(w.xyz, vP.z);
    #endif
    vW = w.xyz; vN = normalize(mat3(modelMatrix) * objectNormal);
    vec4 mv = viewMatrix * w; float mm = length(uHead[0].xyz);                       // 1u 在世界里多长
    float tall = 2. * (projectionMatrix[2][3] < -.5 ? -mv.z / projectionMatrix[1][1] : 1. / projectionMatrix[1][1]) / mm;   // 画面从上到下一共多少 u
    // 线宽按屏幕算：整颗头占满画面时约 2.2 像素（900 高的画面），拉近只粗一点，拉远最细 1.1 像素，不会断
    float px = clamp(2.2 * pow(uView / 900., .85) * pow(353. / max(tall, 1.), .32), 1.1, 5.5); vScale = px * tall / uView;
    ${body}
    gl_Position = projectionMatrix * mv;
  }`;
  // 沿视线往后（正）往前（负）挪几 u，屏幕上的位置不变
  const PUSH = 'mv.xyz *= 1. + (PUSHBY) * mm / max(-mv.z, 1e-4);';
  const FRAG = /* glsl */`
  #include <common>
  ${VARY}
  #ifdef ACROSS
    varying vec3 vAcross;
  #endif
  #ifdef BIG
    varying vec3 vBig;
  #endif
  float sat(float x) { return clamp(x, 0., 1.); }
  float edge(float d, float soft) { float w = max(fwidth(d) * .75, soft); return smoothstep(-w, w, d); }      // 一道边：d>0 是 1
  float hash(float n) { return fract(sin(n * 127.1 + 3.7) * 43758.5453); }
  float bell(float t, float a, float b) { return sin(PI * clamp((t - a) / (b - a), 0., 1.)); }
  float vn(float x, float s) { float i = floor(x) + floor(s * 97. + .5), f = fract(x); f = f * f * (3. - 2. * f); return mix(hash(mod(i, 289.)), hash(mod(i + 1., 289.)), f); }   // 一维的平滑噪声
  vec3 toEye() { return isOrthographic ? normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])) : normalize(cameraPosition - vW); }
  vec3 amb(vec3 n) { return mix(uGround, uSky, n.y * .5 + .5); }
  // 窗边光：朝着窗的那一侧整片染上窗外的颜色（白天淡，黄昏橙，夜里冷蓝），她才像坐在这间屋子里。uSide 是多重
  vec3 window(vec3 c, vec3 base, vec3 n, float ao) { return mix(c, base * uRim * 1.18, uSide * smoothstep(-.10, .90, dot(n, uRimDir)) * ao); }
  // uv 的 u、v 在世界里各朝哪边
  void axes(vec3 N, out vec3 T, out vec3 A) { vec3 a1 = dFdx(vW), a2 = dFdy(vW), n2 = cross(a2, N), n1 = cross(N, a1); T = n2 * dFdx(vU.x) + n1 * dFdy(vU.x); A = n2 * dFdx(vU.y) + n1 * dFdy(vU.y); T /= max(length(T), 1e-14); A /= max(length(A), 1e-14); }
  // 受光那侧的亮边。r 是这一处大概多弯（u），用它把"法线偏了多少"换成"离轮廓多远"，宽度才固定
  float rim(vec3 n, vec3 v, float r, float wide) {
    vec2 l = (viewMatrix * vec4(uRimDir, 0.)).xy, m = (viewMatrix * vec4(n, 0.)).xy; float k = length(l), side = dot(m, l) / max(length(m) * k, 1e-4), nv = sat(dot(n, v));
    float w = wide * uRimW * vScale * smoothstep(.12, .38, side) * smoothstep(.2, .5, k); return (1. - edge(.5 * r * nv * nv - w, .02)) * step(.02, w);
  }`;
  // 画面后面还有一遍 Neutral 色调映射的话（uPost 是它的曝光，0 是没有），先按它反着算一遍，最后落到屏幕上的才是画稿上的颜色
  const OUT = /* glsl */`
    if (uPost > 0.) {
      // 越鲜的颜色能亮到的顶越低：那一遍会把很亮的颜色往白里掺，掺多了反算不回来，橙色就偏粉。宁可暗一点点，色相不跑
      vec3 d = gl_FragColor.rgb; float q = max(d.r, max(d.g, d.b)), t = min(.98, min(d.r, min(d.g, d.b)) / max(q, 1e-4) + .008); t = .48 + t / (.15 * (1. - t)); t = min(.94, 1. - .5 * (t - sqrt(t * t - .2304))); if (q > t) { d *= t / q; q = t; }
      if (q > .76) { float p = .52 + .0576 / (1. - q), g = 1. / (.15 * (p - q) + 1.); d = max(vec3(0.), (d - (1. - g) * q) / g) * p / q; }
      float m = min(d.r, min(d.g, d.b)); gl_FragColor.rgb = (d + (m < .04 ? sqrt(max(m, 0.) / 6.25) - m : .04)) / uPost;
    }
    #include <colorspace_fragment>
  `;

  const V4 = new THREE.Vector4();
  const make = (R, o) => {
    const { uniforms = {}, defines = {}, vertex, fragment, local, eyes, color, shade, deep, hi, map, atlas, ...rest } = o;
    const m = new THREE.ShaderMaterial({ uniforms: { ...R, uLocal: U(local ?? new THREE.Matrix4()), uWide: U(0), uBack: U(0), ...uniforms }, defines, vertexShader: vertex ?? vert(), fragmentShader: fragment, toneMapped: false, ...rest });
    m.onBeforeRender = r => { R.uView.value = r.getCurrentViewport(V4).w; }; return m;
  };
  const colors = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, U(Array.isArray(v) ? v.map(C) : C(v))]));
  return { K, C, U, clamp, PALETTE, vert, PUSH, FRAG, OUT, TUCK, make, colors };
})();

const face_ = (() => {
  const { B, FX, mixHex, curve } = data; const { K, C, U, clamp, PALETTE, vert, PUSH, FRAG, OUT, TUCK, make, colors } = core_;
  // 脸和手：皮肤、眼白、虹膜、睫毛、眉毛、嘴线。画法照 gen/out/h1-1.png：软软的明暗，没有一块块硬影子，也不勾墨线；影子都落在同一条"暖白 → 桃粉 → 玫瑰棕"的色带上，不会发灰发脏。
  // 画在脸上的东西（腮红、鼻梁高光、唇、眼皮的红）都按"没做表情时的位置"算，表情怎么动都跟着皮肤走。

  // 刘海、鬓发投在脸上的影子：头发跟着头走、相对脸不动，所以穿上时把头发绕着头的竖轴展开、画成一张小图，着色时按光从哪来错开几 u 去查。
  // faceMap([[头发的几何, 它的坐标 → 头的坐标], …]) → 图：红 = 离发丝边多远（.5 正在边上，里面大，一格 ±4u），绿 = 头发离竖轴多远（抹匀过，没头发的地方按近旁的补）。不给东西就是一张空的（没有影子）
  const WRAP = { z: -8, a: 1.85, y0: -22, y1: 130, W: 512, H: 256, near: 4, r0: 40, r1: 104 };                      // 竖轴在 z = -8；左右各展开 106 度；高度从 y0 到 y1
  let blank = null; const wraps = new WeakMap();
  const faceMap = (list = []) => {
    if (!list.length) return blank ??= Object.assign(new THREE.DataTexture(new Uint8Array(4), 1, 1), { needsUpdate: true }); if (wraps.has(list[0][0])) return wraps.get(list[0][0]);
    const { z: Z, a: A, y0, y1, W, H, near, r0, r1 } = WRAP, w = W * 2, h = H * 2, hi = new Float32Array(w * h), lo = new Float32Array(w * h).fill(1e9), v = new THREE.Vector3(), mm = Math.min, mx = Math.max;
    // 一、把三角形画上去：每一点上头发最外面、最里面离竖轴多远
    for (const [geo, L] of list) {
      const P = geo.attributes.position, I = geo.index, n = P.count, X = new Float32Array(n), Y = new Float32Array(n), R = new Float32Array(n);
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(P, i).applyMatrix4(L); X[i] = (Math.atan2(v.x, v.z - Z) / A * .5 + .5) * w - .5; Y[i] = (v.y - y0) / (y1 - y0) * h - .5; R[i] = Math.hypot(v.x, v.z - Z); }
      for (let t = 0, m = I ? I.count : n; t < m; t += 3) {
        const a = I ? I.getX(t) : t, b = I ? I.getX(t + 1) : t + 1, c = I ? I.getX(t + 2) : t + 2, xa = X[a], xb = X[b], xc = X[c], ya = Y[a], yb = Y[b], yc = Y[c], l = mm(xa, xb, xc), r = mx(xa, xb, xc); if (r < 0 || l > w - 1 || r - l > w * .5) continue;
        const x0 = mx(0, Math.ceil(l)), x1 = mm(w - 1, Math.floor(r)), s0 = mx(0, Math.ceil(mm(ya, yb, yc))), s1 = mm(h - 1, Math.floor(mx(ya, yb, yc))), D = (xb - xa) * (yc - ya) - (xc - xa) * (yb - ya); if (x1 < x0 || s1 < s0 || Math.abs(D) < 1e-9) continue; const k = 1 / D, ra = R[a], rb = R[b], rc = R[c];
        for (let y = s0; y <= s1; y++) for (let x = x0; x <= x1; x++) { const u = ((x - xa) * (yc - ya) - (xc - xa) * (y - ya)) * k, q = ((xb - xa) * (y - ya) - (x - xa) * (yb - ya)) * k; if (u < -1e-6 || q < -1e-6 || u + q > 1.000001) continue; const d = ra + (rb - ra) * u + (rc - ra) * q, j = y * w + x; if (d > hi[j]) hi[j] = d; if (d < lo[j]) lo[j] = d; }
      }
    }
    // 二、离发丝边多远：先横着量，再竖着找最近的
    const px = 2 * A * 66 / w, py = (y1 - y0) / h, far = 99, T0 = new Float32Array(w * h), T1 = new Float32Array(w * h), out = new Uint8Array(W * H * 4), S = new Float32Array(W * H);
    for (let y = 0; y < h; y++) { let p = far, q = far; for (let x = 0, j = y * w; x < w; x++, j++) { const on = hi[j] > 0; p = on ? p + 1 : 0; q = on ? 0 : q + 1; T0[j] = p; T1[j] = q; } p = q = far; for (let x = w - 1, j = y * w + w - 1; x >= 0; x--, j--) { const on = hi[j] > 0; p = on ? p + 1 : 0; q = on ? 0 : q + 1; if (p < T0[j]) T0[j] = p; if (q < T1[j]) T1[j] = q; } }
    const reach = Math.ceil(near / py); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const j = (y * 2 + 1) * w + x * 2 + 1, on = hi[j] > 0, T = on ? T0 : T1; let d = near * near; for (let e = -reach; e <= reach; e++) { const yy = y * 2 + 1 + e; if (yy < 0 || yy >= h) continue; const a = T[yy * w + x * 2 + 1] * px, b = e * py, q = a * a + b * b; if (q < d) d = q; } S[y * W + x] = (on ? 1 : -1) * mx(0, Math.sqrt(d) - .5 * px); }
    // 三、离竖轴多远：缩到 64 × 32 抹匀，没头发的地方按近旁的补
    const gw = 64, gh = 32, N = new Float32Array(gw * gh), M = new Float32Array(gw * gh); for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const j = y * w + x; if (!hi[j]) continue; const g = (y * gh / h | 0) * gw + (x * gw / w | 0); N[g] += (hi[j] + mx(lo[j], hi[j] - 12)) / 2; M[g]++; }
    const blur = (F, s) => { const n = Math.ceil(s * 2.6), K = Array.from({ length: n + 1 }, (_, i) => Math.exp(-i * i / (2 * s * s))), G = new Float32Array(F.length), O = new Float32Array(F.length); for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { let t = 0; for (let e = -n; e <= n; e++) if (x + e >= 0 && x + e < gw) t += F[y * gw + x + e] * K[Math.abs(e)]; G[y * gw + x] = t; } for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { let t = 0; for (let e = -n; e <= n; e++) if (y + e >= 0 && y + e < gh) t += G[(y + e) * gw + x] * K[Math.abs(e)]; O[y * gw + x] = t; } return O; };
    const NN = [1.8, 4, 10].map(s => blur(N, s)), MM = [1.8, 4, 10].map(s => blur(M, s)), k = [1, .02, .0002], far2 = Float32Array.from(N, (_, g) => (k[0] * NN[0][g] + k[1] * NN[1][g] + k[2] * NN[2][g] + 72 * 1e-4) / (k[0] * MM[0][g] + k[1] * MM[1][g] + k[2] * MM[2][g] + 1e-4));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const o = y * W + x, at = (i, j) => S[mm(H - 1, mx(0, y + j)) * W + mm(W - 1, mx(0, x + i))], d = (at(0, 0) * 4 + (at(-1, 0) + at(1, 0) + at(0, -1) + at(0, 1)) * 2 + at(-1, -1) + at(1, -1) + at(-1, 1) + at(1, 1)) / 16, gx = mm(gw - 1.001, mx(0, (x + .5) * gw / W - .5)), gy = mm(gh - 1.001, mx(0, (y + .5) * gh / H - .5)), i = gx | 0, j = gy | 0, f = gx - i, g = gy - j, q = (far2[j * gw + i] * (1 - f) + far2[j * gw + i + 1] * f) * (1 - g) + (far2[(j + 1) * gw + i] * (1 - f) + far2[(j + 1) * gw + i + 1] * f) * g;
      out[o * 4] = mm(255, mx(0, (d / near * .5 + .5) * 255)); out[o * 4 + 1] = mm(255, mx(0, (q - r0) / (r1 - r0) * 255)); out[o * 4 + 3] = 255;
    }
    const tex = Object.assign(new THREE.DataTexture(out, W, H), { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true }); wraps.set(list[0][0], tex); return tex;
  };
  // 上眼皮的高度：x 从 12 起每 3u 取一个；眼白和虹膜上的睫毛影、眼皮上的红都跟着它
  const lidRow = pts => { const up = curve(pts); return Array.from({ length: 17 }, (_, i) => { const x = 12 + i * 3; if (x <= up[0][0]) return up[0][1]; if (x >= up.at(-1)[0]) return up.at(-1)[1]; const j = up.findIndex(q => q[0] >= x), a = up[j - 1], b = up[j]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0] || 1); }); }, LID = lidRow(FX.lid);

  const FACE = /* glsl */`
  uniform float uLid[17]; uniform vec4 uLids;
  // 皮肤和眼睛单独保底：夜里、黄昏的光再暗，脸也比四周亮一截、不发灰。白天的光本来就近白，几乎不变
  vec3 keyUp() { return mix(uKey, vec3(1., .985, .97), .42); }
  vec3 skinAmb(vec3 n) { vec3 a = amb(n); return mix(a, vec3(1., .93, .93), .36); }
  vec3 inHead(vec3 v) { return normalize(v * mat3(uHead)); }                          // 世界里的方向 → 头的方向
  float lidY(float x) { float t = clamp((abs(x) - 12.) / 3., 0., 15.999); int i = int(t); return mix(uLid[i], uLid[i + 1], t - float(i)); }
  float soft(vec2 p, vec2 r) { p /= r; return exp(-dot(p, p)); }
  float oval(vec2 p, vec2 r) { return (1. - length(p / r)) * min(r.x, r.y); }
  vec2 turn(vec2 p, float a) { return vec2(p.x * cos(a) + p.y * sin(a), p.y * cos(a) - p.x * sin(a)); }
  // 头发投下来的影子：0 没有，1 全在影子里。l 是光从哪来（头的坐标）。按表情动过以后的位置查，眼皮合上时影子留在原处
  uniform sampler2D tFace;
  vec2 wrapUv(float a, float y) { return vec2(a / ${(WRAP.a * 2).toFixed(4)} + .5, (y - ${WRAP.y0.toFixed(1)}) / ${(WRAP.y1 - WRAP.y0).toFixed(1)}); }
  float fringe(vec3 l) {
    vec3 p = (vW - uHead[3].xyz) * mat3(uHead) / dot(uHead[0].xyz, uHead[0].xyz); vec2 o = vec2(p.x, p.z - ${WRAP.z.toFixed(1)}); float r = max(length(o), 1.), a = atan(o.x, o.y); o /= r;
  #define GAP(u) clamp(texture2D(tFace, u).g * ${(WRAP.r1 - WRAP.r0).toFixed(1)} + ${WRAP.r0.toFixed(1)} - r, 0., reach)
    float reach = mix(5.5, 10., smoothstep(22., 48., p.y)), gap = GAP(wrapUv(a, p.y));                                                      // 头发离皮肤多远
    vec2 s = vec2(l.x * o.y - l.z * o.x, max(l.y, .30)) / max(l.x * o.x + l.z * o.y, .55); s.x *= 1.15; s *= min(1., 1.1 / length(s)); s.y = max(s.y, .5);      // 光斜着来就错开得多；总归往下落一点
    for (int i = 0; i < 2; i++) gap = mix(gap, GAP(wrapUv(a + s.x * gap / 66., p.y + s.y * gap)), .7);      // 照着挡住光的那一绺离多远，再错开一次
    float d = (texture2D(tFace, wrapUv(a + s.x * gap / 66., p.y + s.y * gap)).r - .5) * ${(WRAP.near * 2).toFixed(1)}, w = max(fwidth(p.y) + fwidth(a) * 40., .26); return smoothstep(-w, w, d + .12) * smoothstep(.4, 1.4, gap);
  }`;

  // ———————————————————————————— 眼皮怎么走 ————————————————————————————
  // 变形目标只会走直线：眨到一半，睁眼的上拱和闭眼的下弯一平均，上睫毛就成了一根平直的黑杠。这里让眼尾先落、中间后落，半闭时照样是中间高、两头往下弯的弧，合到底还是原来那条线。
  // 眨眼时别的表情给眼皮的那一份也按闭上几成收掉，合上以后都落在同一条线，不会叠过头（开心 + 眨眼、难过 + 眨眼）。LIDALL：整个网格都长在眼睛上；皮肤只动眼眶那一圈，眉毛、嘴在圈外不受影响
  const LIDS = /* glsl */`uniform mat4 uLocal;
  #ifdef USE_MORPHTARGETS
    uniform int uShut, uBlink, uFeel, uTalk, uMild, uJoy; uniform vec4 uLids; float lidM;
    // way：眨眼那一份给几成、别的表情乘几、带情绪的再乘几、眼尾的睫毛另外往下带多少 u。合上几成（uLids）在画之前一起算好，三个眨眼的变形自己不走，只走一份
    float felt(int i, vec4 way) {
      float w = morphTargetInfluences[i]; if ((uBlink >> i & 1) == 1) return 0.; if (i == uJoy) w = min(1., w * (1. + .163 * smoothstep(.55, .86, w)));      // 笑眯了也一样，八成六就合严
      if ((uFeel >> i & 1) == 0) return w * way.y; float up = w * (1. + .85 * clamp(1. - w, 0., 1.));      // 表情开到两三成就看得出来：低的那一段抬高一点，开满还是一样
      if ((uMild >> i & 1) == 1) up = mix(up, w * w * mix(.55, 1., w), lidM);      // 浅笑只动嘴和眉，眼睛照样睁着；笑开了眼皮才跟着弯
      return up * way.y * way.z;
    }
    vec4 lidWay() {
      vec3 h = (uLocal * vec4(position, 1.)).xyz; float x = abs(h.x), b = uShut < 0 ? 0. : h.x > 0. ? uLids.x : uLids.y, m = 1.;
      #ifndef LIDALL
        m = smoothstep(52., 58., h.y) * smoothstep(94., 86., h.y) * smoothstep(5., 10., x) * step(0., h.z);
      #endif
      lidM = m; float talk = 0., s = smoothstep(38., 58., x); for (int i = 0; i < MORPHTARGETS_COUNT; i++) if ((uTalk >> i & 1) == 1) talk += morphTargetInfluences[i];
      return vec4(b * (1. + 4. * (1. - b) * m * mix(-.15, .24, s * s)), 1. - b * m, 1. - .5 * clamp(talk * 1.3, 0., 1.) * smoothstep(46., 40., h.y) * step(0., h.z), 4. * b * (1. - b) * 3.4 * smoothstep(54., 68., x));      // 张嘴说话时表情给嘴的那一份让一半，不会笑着笑着嘴角翘成两个角
    }
  #endif
  `;
  const lidVert = body => vert(body).replace('uniform mat4 uLocal;', () => LIDS)
    .replace(/#include <morphnormal_vertex>/g, /* glsl */`#ifdef USE_MORPHNORMALS
      { vec4 way = lidWay(); objectNormal *= morphTargetBaseInfluence; for (int i = 0; i < MORPHTARGETS_COUNT; i++) if (morphTargetInfluences[i] != 0.) objectNormal += getMorph(gl_VertexID, i, 1).xyz * felt(i, way); if (uShut >= 0 && way.x > 0.) objectNormal += getMorph(gl_VertexID, uShut, 1).xyz * way.x; }
    #endif`).replace('#include <morphtarget_vertex>', /* glsl */`#ifdef USE_MORPHTARGETS
      { vec4 way = lidWay(); transformed *= morphTargetBaseInfluence; for (int i = 0; i < MORPHTARGETS_COUNT; i++) if (morphTargetInfluences[i] != 0.) transformed += getMorph(gl_VertexID, i, 0).xyz * felt(i, way); if (uShut >= 0 && way.x > 0.) transformed += getMorph(gl_VertexID, uShut, 0).xyz * way.x;
      #ifdef LASH
        if (uv.x < 1.1) transformed.y -= way.w / length(uLocal[1].xyz);
      #endif
      }
    #endif`);
  // 合眼那三个、带情绪的那几个变形在每个网格里排第几个不一样，画之前按网格填
  const BLINKS = ['blink', 'blinkLeft', 'blinkRight'], FEEL = ['happy', 'relaxed', 'sad', 'sorry', 'confused', 'serious', 'angry', 'surprised'], TALK = ['aa', 'ih', 'ou', 'ee', 'oh'], MILD = ['happy', 'relaxed'], bits = (L, D) => L.reduce((s, n) => n in D ? s | 1 << D[n] : s, 0);
  // 每个表情开满时让眼睛少睁几成（她左眼、右眼；负的是睁大）。眨眼、笑、低头叠在一起，剩下的眼缝不到两成就直接合到底，不留一条亮黄的缝
  const NARROW = { happy: [.30, .30], angry: [.33, .33], sad: [.14, .14], relaxed: [.29, .29], surprised: [-.35, -.35], sorry: [.33, .33], confused: [-.12, .33], serious: [.28, .28], sleepy: [.45, .45], lookUp: [-.11, -.11], lookDown: [.23, .23] }, step3 = (a, b, v) => { v = Math.min(1, Math.max(0, (v - a) / (b - a))); return v * v * (3 - 2 * v); };
  const lidState = (m, out) => {      // out：她左眼、右眼合上几成，还露出几成
    const D = m.morphTargetDictionary, I = m.morphTargetInfluences, at = n => I[D[n]] ?? 0, open = [1, 1], both = at('blink'); for (const n in NARROW) { const w = at(n); if (!w) continue; const f = MILD.includes(n) ? w * w * (.55 + .45 * w) : FEEL.includes(n) ? w * (1 + .85 * Math.max(0, 1 - w)) : w; open[0] -= f * NARROW[n][0]; open[1] -= f * NARROW[n][1]; }
    const [L, R] = ['blinkLeft', 'blinkRight'].map((n, k) => { let b = Math.min(1, both + at(n)); b = Math.min(1, b * (1 + .163 * step3(.55, .86, b))); const o = Math.max(0, (1 - b) * open[k]), s = step3(.16, .34, o); return [1 - (1 - b) * s, o * s * (1 - at('joy'))]; }); out.set(L[0], R[0], L[1], R[1]);      // 动作里闭眼常常只给到八成五：过了八成六就算合严；左右眼和一起眨叠在一起也不会合过头
  };
  const lidded = (R, o) => { const m = make(R, { ...o, uniforms: { ...o.uniforms, uShut: U(-1), uBlink: U(0), uFeel: U(0), uTalk: U(0), uMild: U(0), uJoy: U(-1) } }), was = m.onBeforeRender, u = m.uniforms; m.onBeforeRender = (r, scene, cam, geo, obj) => { was(r); const D = obj?.morphTargetDictionary; if (!D) return; u.uShut.value = D.blink ?? -1; u.uBlink.value = bits(BLINKS, D); lidState(R.uLids.from ?? obj, R.uLids.value); u.uFeel.value = bits(FEEL, D); u.uTalk.value = bits(TALK, D); u.uMild.value = bits(MILD, D); u.uJoy.value = D.joy ?? -1; m.uniformsNeedUpdate = true; }; return m; };

  // ———————————————————————————— 皮肤 ————————————————————————————
  // 一个数 d 说清一点有多暗：0 亮面，.35 桃粉，.7 玫瑰棕，1 下巴底下最深的那块。所有的影子都往 d 上加，颜色只查这一条色带
  const SKIN = { base: '#F9DDCE', s1: '#F2C6B2', s2: '#DDA48C', s3: '#BE7858', blush: '#FBA88D', lip: '#FAA893', lid: '#EC967A', hair: '#EFB19A' };
  const skin = (R, o = {}) => lidded(R, {
    ...o, vertex: lidVert(), defines: { ...(o.map ? { MAP: 1 } : {}), ...(o.map && o.atlas ? { ATLAS: 1 } : {}) }, uniforms: { ...(o.map && { tMap: U(o.map) }), ...colors({ cPaint: PALETTE.skin, cScalp: '#B9592B', cBase: SKIN.base, c1: SKIN.s1, c2: SKIN.s2, c3: SKIN.s3, cBlush: SKIN.blush, cLip: SKIN.lip, cLidRed: SKIN.lid, cHair: SKIN.hair, cWall: '#EEDFDB', cWall1: '#CDB6B4', cWall2: '#7B4A3F' }) },
    fragment: /* glsl */`${FRAG}${FACE}
  #ifdef MAP
    uniform sampler2D tMap;
    #ifdef ATLAS
      varying vec2 vM;
      #define UVM vM
    #else
      #define UVM vU
    #endif
  #endif
  uniform vec3 cPaint, cScalp, cBase, c1, c2, c3, cBlush, cLip, cLidRed, cHair, cWall, cWall1, cWall2; uniform vec2 uMark;
  vec3 ramp(float d) { d = sat(d); vec3 c = mix(cBase, c1, smoothstep(0., .36, d)); c = mix(c, c2, smoothstep(.30, .72, d)); return mix(c, c3, smoothstep(.68, 1., d)); }
  void main() {
    vec3 N = normalize(vN), H = normalize(vNh), V = toEye(), p = vP, l = inHead(uSun), e = inHead(V); float ax = abs(p.x);
    float head = 1. - smoothstep(-70., -100., p.y), ear = vLock.z * head;                 // 手、胳膊离头远，只按法线算，不画脸上的东西
    float neck = max(smoothstep(0., 1., vLock.y) * step(ear, .5), smoothstep(-12., -18., p.y)) * head;
    float front = smoothstep(18., 40., p.z) * (1. - neck) * head * (1. - ear), side = 1.;   // side：画上去的鼻梁亮点靠哪边，照新图固定在她左手边（和眼睛里的高光点同一边）
    float nose = p.z > 60. ? soft(vec2(p.x, p.y - uMark.x - 2.), vec2(9., 12.)) : 0.;
    // 明暗：法线往一个圆球上靠一半，鼻子、嘴唇就不会各自拖一块影子
    vec3 ball = normalize(mat3(uHead) * vec3(p.x * 1.05, (p.y - 58.) * .5, p.z + 14.)), M = normalize(mix(N, ball, .55 * front)); float hl = dot(M, uSun) * .5 + .5, sh = 1. - smoothstep(.24, .80, hl);
    float d = sh * mix(.62, .40, front), nv = sat(dot(N, V));
    d += mix(.10, .20, front) * pow(1. - nv, 2.2);                                       // 往边上转过去的地方暗一点，轮廓就圆
    // 被挡住的光：下颌底、下巴投在脖子上的影、头发底下、耳朵的沟
    d += .34 * smoothstep(.15, .95, -H.y) * (1. - neck) * head * (1. - ear) * (1. - .85 * nose);
    { float jaw = 1.2 * clamp(18. - p.z, 0., 40.), below = max(jaw - p.y, 0.); d = mix(d, .66 + .14 * sh + .44 * exp(-below / 15.), neck); }                       // 离上头的下颌线越近越暗
    d += (1. - neck) * (1. - ear) * head * .24 * smoothstep(100., 126., p.y) * smoothstep(-40., 30., p.z);
    d += front * (.10 * smoothstep(44., 62., ax) * smoothstep(20., 60., p.y)) + (1. - front) * (1. - neck) * (1. - ear) * head * .20 * smoothstep(20., 56., p.y);
    d = mix(d, min(d, mix(.66, .50, front)), smoothstep(62., 96., p.y));                 // 额头、太阳穴到后脑这一片（多半藏在头发里）最深只到这儿，露出来也不脏
    d = mix(d, .16 + .42 * sh + vLock.x * .85, ear);  d += (1. - ear) * vLock.x * .5;
    // 眼窝、鼻梁两侧、鼻底、下唇底下
    float up = p.y - lidY(p.x), ex = ax - 38.; float socket = front * smoothstep(33., 17., abs(ex)) * (up > 0. ? exp(-pow(up / 9.5, 2.)) : exp(-pow(up / 3.5, 2.)));
    d += front * (.22 * .80 * soft(vec2(ax - 12.5, p.y - 72.), vec2(6., 12.)) * (1. - .45 * side * sign(p.x)) + .21 * soft(vec2(p.x + side * 3.4, p.y - uMark.x + .5), vec2(3.4, 7.)) + .07 * soft(vec2(p.x, p.y - uMark.y + 5.8), vec2(5.6, 2.4)));
    float hs = fringe(l) * (1. - neck) * head;
    vec3 a = skinAmb(N), key = keyUp(), light = mix(key, a, sh * .72 + .2 * neck), c = ramp(d) * light; c = mix(c, min(c * vec3(.985, .93, .90), cHair * mix(light, a, .3)), hs);      // 头发投下来的影子：一层浅桃粉，本来就更深的地方只再压一点点
    // 发际线后面的头皮涂成发色：头发有一丝缝也不会露出白的
    float scalp = smoothstep(5., 13., p.y - 72. - 1.4 * (p.z - 5.)) * head * (1. - ear); c = mix(c, cScalp * light * (1. - .3 * sh), scalp);
    // 画上去的颜色
    vec2 b = vec2(ax - 44., p.y - uMark.x - 3.5); b.y += b.x * .10; c = mix(c, cBlush * light, front * .50 * soft(b, vec2(15., 8.5)));                        // 腮红
    c = mix(c, cLidRed * light, socket * .40);                                             // 眼皮上淡淡的红
    { float in1 = front * smoothstep(40., 34., p.y); c = mix(c, vec3(.60, .17, .12) * light, .85 * in1 * smoothstep(.04, .5, vLock.x)); c = mix(c, vec3(.17, .035, .035) * light, in1 * smoothstep(.45, 1., vLock.x)); }                       // 嘴唇翻进去的那一面：先是深一点的玫瑰色，再往里化进嘴里的暗处
    c = mix(c, cBlush * light, front * .24 * soft(vec2(ax - 38., p.y - 59.5), vec2(17., 3.6)));            // 下眼皮底下一点血色
    c = mix(c, cBlush * light, front * .16 * soft(vec2(p.x, p.y - uMark.x), vec2(6., 5.)));                  // 鼻头
    { vec2 q = vec2(p.x, p.y - uMark.y + 1.7); c = mix(c, cLip * light, front * .62 * smoothstep(1.2, .3, length(q / vec2(6.9, 3.3)))); q = vec2(p.x, p.y - uMark.y - .9); c = mix(c, cLip * light, front * .36 * smoothstep(1.1, .2, length(q / vec2(6.2, 2.1)))); }   // 唇：下面淡淡的粉橘，上面更淡
    { vec2 q = vec2(p.x + side * .25, p.y - uMark.x + 3.6); c = mix(c, vec3(.70, .19, .07) * light, front * .88 * smoothstep(1., .25, length(q / vec2(.58, 2.8)))); }                                                   // 鼻底一小点影子
    float ahead = smoothstep(.45, .8, e.z);
    float shine = (1. - smoothstep(.12, .62, sh)) * (1. - .85 * hs);                       // 亮点跟着脸的明暗走：脸转到暗处、头发的影子盖上来就淡掉
    { vec2 q = vec2(p.x - side * 1.7, p.y - uMark.x - 1.6); float w = mix(1.5, .5, smoothstep(-.5, 3.6, q.y)), k = length(vec2(q.x + side * .20 * max(q.y, 0.), q.y) / vec2(w, q.y > 0. ? 3.9 : 1.9)); c = mix(c, vec3(1., .955, .90) * light, front * ahead * .80 * shine * smoothstep(1.25, .30, k)); }                 // 鼻尖上一小点亮，边上揉软
    { float k = length(vec2(p.x - side * .9, p.y - uMark.y + 1.75) / vec2(2.9, .55)); c = mix(c, vec3(1., .96, .94) * light, front * ahead * .55 * mix(.35, 1., shine) * smoothstep(1.1, .3, k)); }                                                                                // 下唇一点亮
    #ifdef MAP
      c *= texture2D(tMap, UVM).rgb / cPaint;                                        // 皮肤的贴图：底子就是肤色，画深画粉了多少就乘多少
    #endif
    // 眼皮往里折的那一圈厚度（vLock.x 在眼睛这一带只有它有）：照眼白上色，侧着看时远边那只眼的眼白才连到睫毛，不会露出一块肉色；越靠上眼皮越深，和睫毛接上
    { float w = front * smoothstep(25., 33., ax) * smoothstep(54., 57., p.y) * smoothstep(97., 93., p.y) * smoothstep(.10, .34, vLock.x);      // 内眼角那头留着肉色
      if (w > .003) { ${EYELIT} float top = lidY(ax) - p.y; vec3 k = mix(cWall, cWall1, .55 * smoothstep(44., 54., ax)); k = mix(k, cWall1, .85 * smoothstep(9., 2.5, top)); k = mix(k, cWall2, .80 * smoothstep(4.2, .2, top)); k = mix(k, k * vec3(.90, .76, .74), .85 * hs); c = mix(c, k * light, w * mix(.55, 1., smoothstep(62., 67., p.y))); } }
    c = window(c, c, M, .7 * (1. - .6 * neck));
    // 边光：软软一道，越靠边越亮，不是硬切的一条；鼻子、眼窝这些凹凸的地方不要
    float dark = sat(1.5 - dot(uKey, vec3(.5))), r = pow(1. - nv, mix(3.4, 2.6, dark)) * smoothstep(.05, .75, dot(M, uRimDir)) * mix(.75, 1., front) * (1. - nose) * (1. - .7 * neck) * (1. - front * smoothstep(34., 24., ax)); c = mix(c, uRim, r * mix(.22, .85, dark));
    gl_FragColor = vec4(c, 1.);${OUT}}`,
  });

  // ———————————————————————————— 眼睛 ————————————————————————————
  const EYELIT = 'float lit = smoothstep(-.7, .55, dot(inHead(uSun), normalize(vec3(sign(vP.x) * .3, .15, 1.)))); vec3 light = mix(skinAmb(vec3(0.)) * .92, keyUp(), .35 + .65 * lit);';
  const eyeWhite = (R, o = {}) => lidded(R, {
    ...o, vertex: lidVert(), defines: { LIDALL: 1 }, uniforms: colors({ cBase: '#EEDFDB', c1: '#CDB6B4', c2: '#8E6A64', cIn: '#EFC4B3' }),
    fragment: /* glsl */`${FRAG}${FACE} uniform vec3 cBase, c1, c2, cIn;
  void main() {
    ${EYELIT} float x = abs(vP.x), top = lidY(x) - vP.y;                              // 离上眼皮多远
    vec3 c = mix(cBase, c1, .55 * smoothstep(44., 54., x)); c = mix(c, c1, .85 * smoothstep(9., 2.5, top)); c = mix(c, c2, .72 * smoothstep(4.2, .4, top));   // 外侧淡淡的灰紫；睫毛投下来的影，越往上越深
    c = mix(c, cIn, .85 * smoothstep(24., 19.8, x)); c = mix(c, cIn, .34 * smoothstep(67.5, 63.8, vP.y));                                                    // 内眼角、下眼皮边上带一点肉色
    c *= mix(vec3(1.), vec3(.62, .44, .40), smoothstep(.36, .12, vP.x > 0. ? uLids.z : uLids.w)); float hs = fringe(inHead(uSun)); c = mix(c, c * vec3(.90, .76, .74), .85 * hs);                                                                         // 刘海的影子也落在眼白上
    gl_FragColor = vec4(c * light, 1.);${OUT}}`,
  });
  // eyes: 两只虹膜的 [中心x, 中心y, 半宽, 半高]，左眼在前
  const EYE0 = [1, -1].map(s => [FX.eye.x * s, FX.eye.y, FX.eye.rx, FX.eye.ry]);
  // 虹膜的贴图（gen/out/iris-1.png 裁成整圆、缩到 512，同 hero/tex/iris.png）直接写在文件末尾，不用另外去读；图解开之前先用一张差不多颜色的小图顶着
  let irisTex = null; const irisMap = () => { if (irisTex) return irisTex; const w = 1, h = 8, d = new Uint8Array(h * 4); ['#FFC24A', '#F29A2C', '#DB7A22', '#A95218', '#7B3414', '#5A2210', '#46190C', '#3A130A'].forEach((k, i) => { const n = parseInt(k.slice(1), 16); d.set([n >> 16, n >> 8 & 255, n & 255, 255], i * 4); }); irisTex = new THREE.DataTexture(d, w, h); Object.assign(irisTex, { colorSpace: THREE.SRGBColorSpace, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true }); return irisTex; }, irisU = U(null);
  const irisReady = typeof Image === 'undefined' ? Promise.resolve() : (async () => { const im = new Image(); im.src = IRIS(); await im.decode(); const t = new THREE.Texture(im); Object.assign(t, { colorSpace: THREE.SRGBColorSpace, anisotropy: 8, needsUpdate: true }); irisU.value = irisTex = t; })().catch(() => {});
  const iris = (R, o = {}) => { irisU.value ??= irisMap(); return lidded(R, {
    ...o, vertex: lidVert(), defines: { LIDALL: 1 }, uniforms: { ...colors({ cPupil: '#32110A', cPupil2: '#6E2F17', cEdge: '#48231A', cGlow: '#FFD08A' }), tIris: irisU, uEyes: U((o.eyes ?? EYE0).map(e => new THREE.Vector4(...e))) },
    fragment: /* glsl */`${FRAG}${FACE} uniform sampler2D tIris; uniform vec3 cPupil, cPupil2, cEdge, cGlow; uniform vec4 uEyes[2];
  void main() {
    vec4 E = vP.x > 0. ? uEyes[0] : uEyes[1]; ${EYELIT} vec3 e = inHead(toEye()); vec2 par = clamp(e.xy / max(e.z, .4), -1., 1.) / E.zw;
    vec2 q = (vP.xy - E.xy) / E.zw; float r = length(q); float op = vP.x > 0. ? uLids.z : uLids.w; vec2 a = q - par * 1.1 * (1. - r * r); a.y = a.y * 1.02 - .03; a *= mix(1., .90, smoothstep(.45, 1., r)); a.y += .46 * smoothstep(.66, .34, op);      /* 眼皮盖到一半往下，瞳仁跟着沉下去：半闭的眼睛还看得见瞳孔，不是一条亮金缝 */                        // 里面的那层随镜头错开一点点
    vec3 c = texture2D(tIris, a * .5 + .5).rgb; float pu = 1. - smoothstep(.80, 1.16, length((a - vec2(0., .02)) / vec2(.20, .32)));
    c = max(c + (c - texture2D(tIris, a * .5 + .5, 3.).rgb) * vec3(.75), 0.);                                                              // 放射的细丝提清楚一点
    c *= vec3(.94, .84, 1.38); c = mix(c, c * vec3(.62, .56, .82) + vec3(.006, .004, .003), smoothstep(-.25, .11, a.y));                   // 照新图调色：下面偏蜜桃金，不那么黄；上半截压暗，压成暖棕，比瞳孔浅
    c = mix(c, mix(cPupil, cPupil2, .6 * smoothstep(.02, -.30, a.y)), .94 * pu);                                                       // 瞳孔最深，视线才聚得住；最下面透一点棕，不是一个死黑的洞
    c += cGlow * .08 * smoothstep(1., .1, length((a - vec2(0., -.72)) / vec2(.62, .46))) * (1. - smoothstep(.9, 1., r));                    // 底下那一弯透亮
    c = mix(c, c * vec3(1.04, 1.16, 1.6) + vec3(.05, .035, .012), smoothstep(-.10, -.55, a.y));                                           // 下半截再浅一点、奶一点
    c = mix(c, cEdge, .82 * smoothstep(.90, .985, r) * smoothstep(-1.15, -.6, q.y)); float lid = lidY(vP.x) - vP.y; c = mix(c, c * vec3(.42, .36, .40) + vec3(.014, .006, .005), .72 * smoothstep(6.5, .2, lid));     // 眼皮压在上面的影
    { float k = smoothstep(.46, .15, op); c *= vec3(1. - .70 * k * k, 1. - .92 * k, 1. - .92 * k); }                                          // 快合上时整片沉进眼皮的影子里，不会剩一条亮黄
    c *= mix(vec3(1.), vec3(.80, .72, .72), .7 * fringe(inHead(uSun)));                                                                     // 刘海的影子：虹膜上淡一点，不盖住眼神
    { vec2 g = turn(q - vec2(-.42, -.46), .75); c = mix(c, vec3(1., .90, .70), .62 * smoothstep(1., .15, length(g / vec2(.21, .13)))); }                     // 主高光斜对面一小片柔和的反光；画在虹膜里，半闭着眼也还亮着
    gl_FragColor = vec4(c * mix(vec3(1.), light, .8), 1.);${OUT}}`,
  }); };

  // ———————————————————————————— 睫毛、眉毛、嘴线这些平涂的 ————————————————————————————
  // mid 是主色；inner / outer 是眼角两头换的颜色；through > 0 是隔着刘海透出来的那一遍
  // 按 look.js 传进来的主色认是哪一样。as：LASH 睫毛（深棕，内眼角、眼尾、尖上发红），LIDLINE 双眼皮线（浅）和下眼线（深一点），MOUTH 嘴缝（中间深两头淡）
  const TONES = { '#FFFFFF': { mid: '#FBF4EE' }, [K.brow]: { mid: '#A94F2B', inner: '#BC6640', outer: '#B65C36', as: 'BROW', near: 60 }, [K.lash]: { mid: '#2C0F08', inner: '#6B2D1B', outer: '#8E3A1C', as: 'LASH', near: 46 }, [PALETTE.lidLine]: { mid: '#CF6C4B', inner: '#C65B39', outer: '#94432F', as: 'LIDLINE' }, [K.skinLine]: { mid: '#B5452F', inner: '#7E2F1E', outer: '#CC6550', as: 'MOUTH' } };
  const GAPE = { aa: 1, oh: .8, surprised: .8, joy: .8, ee: .5, ou: .4, ih: .35, sleepy: .3 };      // 每个表情把嘴张多大（全开算 1）：只张一条缝时牙沉在嘴唇的影子里，嘴角不会冒出一道白
  const gaped = (R, o) => { const m = lidded(R, { ...o, uniforms: { ...o.uniforms, uGape: U(1) } }), was = m.onBeforeRender; m.onBeforeRender = (r, scene, cam, geo, obj) => { was(r, scene, cam, geo, obj); const f = R.uLids.from ?? obj, D = f?.morphTargetDictionary; if (!D) return; let g = 0; for (const n in GAPE) g += GAPE[n] * (f.morphTargetInfluences[D[n]] ?? 0); m.uniforms.uGape.value = g; m.uniformsNeedUpdate = true; }; return m; };
  const flat = (R, o = {}) => { const { mid = K.lash, inner = mid, outer = mid, as = '', through = 0, near = 22, glow = 0, inside = 0, ...rest } = { ...o, ...(TONES[o.mid ?? K.lash]), inside: o.mid === PALETTE.mouthIn }; return (inside ? gaped : lidded)(R, {
    ...rest, uniforms: { ...colors({ cMid: rest.color ?? mid, cIn: rest.color ?? inner, cOut: rest.color ?? outer }), uA: U(through), uBack: U(through ? -near : 0) }, defines: { ...(through ? { THROUGH: 1 } : {}), ...(glow ? { GLOW: 1 } : {}), ...(inside ? { INSIDE: 1 } : {}), ...(glow || as === 'LASH' || as === 'LIDLINE' ? { LIDALL: 1 } : {}), ...(as && !rest.color ? { [as]: 1 } : {}) },
    vertex: lidVert(/* glsl */`#if defined(BROW) || defined(MOUTH)
      #ifdef BROW
        float thin = clamp(1.9 * tall / uView - 3., 0., 2.4);
      #else
        float thin = clamp(1.3 * tall / uView - 1., 0., 2.2);
      #endif
      mv.xyz += mat3(viewMatrix) * uHead[1].xyz * (.5 - vU.y) * thin;                                      // 站远了眉毛、嘴缝不足两个像素就看不出表情：按屏幕垫到这么粗，走近还是原来那样
    #endif
    ${PUSH.replace('PUSHBY', 'uBack')}`), side: THREE.DoubleSide,
    fragment: /* glsl */`${FRAG} uniform vec3 cMid, cIn, cOut; uniform float uA, uGape; uniform vec4 uLids;
  void main() {
    float x = abs(vP.x), a = 1.; vec3 c;
    #if defined(LASH)
      c = mix(cMid, cIn, .80 * smoothstep(31., 16., x)); c = mix(c, cIn, .50 * smoothstep(20., 28., x) * smoothstep(54., 36., x) * smoothstep(.06, .22, vU.y) * smoothstep(.62, .34, vU.y) * step(vU.x, .74));   // 靠里半截偏上一道棕色的亮
      c = mix(c, cIn, .62 * smoothstep(.56, 1., vU.y) * step(vU.x, .74) * smoothstep(58., 46., x));          // 贴着眼睛的下缘往暖褐里化开，不是一刀切的黑边
      c = mix(c, cOut, .85 * smoothstep(59., 71., x)); c = mix(c, cOut, .45 * smoothstep(85.5, 90.5, vP.y)); c = mix(c, cOut, .90 * smoothstep(78.5, 71., vP.y) * step(33., x)); c = mix(c, cOut * 1.5, .5 * smoothstep(69.5, 66., vP.y) * step(33., x));   // 尖上、外眼角往下那片、下睫毛发红
    #elif defined(LIDLINE)
      c = mix(mix(cMid, cIn, smoothstep(30., 17., x)), mix(cOut, cMid, smoothstep(44., 50., x)), step(vP.y, 75.5));
    #elif defined(MOUTH)
      c = mix(mix(cMid, cOut, smoothstep(.5, 4.2, x)), cIn, smoothstep(4.6, 7.6, x));                         // 中间一小段深，往外淡一点，嘴角再收成深深一点
    #else
      c = mix(mix(cMid, cIn, smoothstep(26., 16., x)), cOut, smoothstep(50., 60., x));
      #ifdef BROW
        float hair = sin(vU.y * 15. - vU.x * 13. + sin(vU.x * 31.) * .7); c *= 1. + .13 * hair * smoothstep(1., .75, vU.x); c *= 1. - .24 * smoothstep(.62, 1., vU.y);     // 一丝一丝的眉毛，下沿深一点
      #endif
    #endif
    #ifdef INSIDE
      { float tooth = smoothstep(.5, .8, cMid.g); c *= mix(vec3(.36, .22, .24), vec3(1.), smoothstep(46., 62., vP.z)); c *= mix(vec3(1.), vec3(.80, .64, .62), tooth * max(smoothstep(24.9, 27.6, vP.y), .6 * smoothstep(3.5, 8.5, x))); c = mix(c, vec3(.40, .15, .14), .86 * tooth * smoothstep(.32, .12, uGape)); }      // 嘴里：越往里越深；牙的上沿压着一层嘴唇的影子，两边往里头暗下去
    #endif
    #ifndef GLOW
      c *= mix(amb(vec3(0.)), uKey, .5);
    #else
      a = smoothstep(1., .74, vU.x) * smoothstep(.12, .34, vP.x > 0. ? uLids.z : uLids.w);                                                                       // 高光的边揉软一点，不是硬边小圆点
    #endif
    #ifdef THROUGH
      #ifdef BROW
        c *= vec3(.70, .58, .54);                                                                         // 压在橙色头发上的那一段深一档，才看得出眉毛往哪边走
      #endif
      vec3 e = normalize(toEye() * mat3(uHead)); a = uA * smoothstep(.36, .62, dot(e, normalize(vec3(sign(vP.x) * mix(36., 22., smoothstep(91., 97., vP.y)), 0., 52.)))) * smoothstep(.22, .6, e.z);     // 转到看不见那一侧时收掉：一只眼整条一起淡，不会只剩靠鼻子一小截，像一道划痕；眉毛晚一点收，斜着看还认得出表情
    #endif
    gl_FragColor = vec4(c, a);${OUT}}`,
    ...(through || glow ? { depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } : {}),
  }); };
  function IRIS() { return 'data:image/webp;base64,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'; }
  return { faceMap, lidRow, LID, skin, eyeWhite, iris, flat, EYE0, SKIN, irisReady };
})();

const hair_ = (() => {
  const { B, FX, mixHex, curve } = data; const { K, C, U, clamp, PALETTE, vert, PUSH, FRAG, OUT, TUCK, make, colors } = core_;
  // 头发，和头发、花投下来的影子。

  // ———————————————————————————— 头发 ————————————————————————————
  // 每个点自带：vU.x 藏得多深（0 露在最外面，1 埋在里层），vU.y 从根到梢，vLock.z 沟有多深，vBig 大形的朝向（平顺，不跟着一根根发丝碎）。
  const HAIR = { light: '#F07A3C', lit2: '#FB9450', shade: '#D25A28', deep: '#A8421C', dark: '#7F2F14', inner: '#A2431D', innerD: '#7C2E15', ring: '#FFA96A', core: '#FFDDB8', rim: '#FFD9BC' };
  const hair = (R, o = {}) => make(R, {
    ...o, uniforms: colors({ cL: HAIR.light, cLL: HAIR.lit2, cS: HAIR.shade, cD: HAIR.deep, cDD: HAIR.dark, cIn: HAIR.inner, cInD: HAIR.innerD, cRing: HAIR.ring, cCore: HAIR.core, cRimC: HAIR.rim }), defines: { BIG: 1 },
    fragment: /* glsl */`${FRAG}
  uniform vec3 cL, cLL, cS, cD, cDD, cIn, cInD, cRing, cCore, cRimC; uniform vec4 uBloom;
  void main() {
    vec3 V = toEye(), N = normalize(vN), B = normalize(vBig), p = vP; if (!gl_FrontFacing) N = -N; mat3 M = mat3(uHead); float mm = length(uHead[0].xyz), hid = sat(vU.x), v = sat(vU.y), cav = sat(vLock.z);
    const vec3 mid = vec3(0., 128., -6.); float onHead = smoothstep(18., 92., p.y); vec3 ball = normalize((p - mid) / vec3(92., 108., 104.)), Bw = normalize(M * ball), Q = normalize(M * vec3(p.x / 90., (p.y - 132.) / (p.y > 132. ? 122. : 420.), (p.z + 8.) / 104.));
    // 离远了，沟里的细节自己收掉，不闪
    float fine = smoothstep(3.2, .7, fwidth(p.y) + fwidth(p.x)), groove = smoothstep(.34, .92, cav), ridge = smoothstep(.30, .02, cav);
    // 大块明暗：七成看大形，三成看这一束自己的朝向，所以暗面的边顺着发束走，又不会碎成一根一根
    float nb = dot(normalize(mix(B, Bw, onHead * .55)), uSun), nl = dot(N, uSun), s = mix(nl, nb, .66) - .20 * (cav - .25) - hid * .55;
    float k1 = edge(s - .02, .035), k2 = edge(s + .42, .06), soft = smoothstep(-.25, .85, s);
    vec3 lit = mix(mix(cS, cL, .62), cL, smoothstep(.0, .42, s)); lit = mix(lit, cLL, .55 * smoothstep(.42, .95, mix(nl, nb, .35)) * ridge); vec3 dk = mix(cD, cS, .30 + .70 * k2);
    vec3 c = mix(dk, lit, k1);
    // 从根到梢：发根压一点深，发梢透一点亮
    c = mix(c, c * vec3(.86, .74, .70), .75 * smoothstep(.12, .0, v) + .28 * smoothstep(.34, .05, v) * onHead); c = mix(c, mix(c, cLL, .55), .5 * smoothstep(.72, 1., v) * (1. - hid));
    // 沟：软软地深一层，最深的地方再压一笔
    c = mix(c, mix(cD, cDD, .25), groove * mix(.34, .62, fine) * mix(.75, 1., k1)); c = mix(c, cDD, smoothstep(.80, 1., cav) * .40 * fine);
    // 埋在里面的：越深越暗越红
    c = mix(c, mix(cIn, cInD, smoothstep(.55, 1., hid)), smoothstep(.22, .80, hid) * .92);
    // 花压在头发上的地方暗一圈
    float hush = uBloom.w > 0. ? smoothstep(uBloom.w * 1.45, uBloom.w * .78, distance(p, uBloom.xyz)) : 0.; c = mix(c, cD, hush * .65);
    c *= mix(mix(amb(N), vec3(1.), .25), uKey, k1);
    // 头顶一圈光：位置跟着眼睛上下走，绕着头横过去是连着的，下沿被一束束头发切出长短不一的齿
    vec3 e = normalize((cameraPosition - (uHead * vec4(mid, 1.)).xyz) * M); float el = asin(clamp(ball.y, -1., 1.)), want = radians(40.) + .30 * asin(clamp(e.y, -1., 1.)), az = atan(ball.x, ball.z), wob = (dot(N, Bw) - 1.) * .9 + (N.y - Bw.y) * .30, tooth = vn(az * 13., 3.) * .6 + vn(az * 29., 9.) * .4;
    float q = (el - want) * 57.3 + wob * 26., f = dot(normalize(ball.xz + 1e-4), normalize(e.xz + 1e-4)), here = onHead * smoothstep(-.05, .55, f) * (1. - smoothstep(.45, .85, cav)) * (1. - hid) * (1. - hush) * mix(.35, 1., k1);
    float lo = 4.5 + 7.5 * tooth, hi = 5.5 + 2.5 * vn(az * 9., 21.), aa = 1.1 + fwidth(q), A = smoothstep(-aa, aa, q + lo) * smoothstep(-aa, aa, hi - q), A2 = smoothstep(-aa, aa, q + lo * .50 - .6) * smoothstep(-aa, aa, hi * .42 - q);
    c = mix(c, cRing * uKey, A * here * .80); c = mix(c, cCore * uKey, A2 * here * .85);
    // 垂下来的长发：每束鼓起来的地方一条软的长光
    vec3 Hh = normalize(vec3(uSun.x, .0, uSun.z) + vec3(V.x, 0., V.z)); float glide = smoothstep(.90, .995, dot(normalize(vec3(N.x, 0., N.z) + 1e-5), Hh)) * ridge * (1. - onHead) * k1 * (1. - hid) * smoothstep(1., .7, v); c = mix(c, cLL * uKey, glide * .45);
    // 边缘光：只在整头头发的最外圈，迎着光的那侧
    vec2 sq = (viewMatrix * vec4(mix(B, Q, .5), 0.)).xy, sl = (viewMatrix * vec4(uRimDir, 0.)).xy; float kl = length(sl), to = dot(sq, sl) / max(length(sq) * kl, 1e-4), nv = sat(dot(N, V)), cold = sat((uRim.b - uRim.r) * 4.), w = .62 * uRimW * vScale * smoothstep(.1, .5, to) * smoothstep(.2, .5, kl);
    float ro = (1. - edge(5.5 * nv * nv - w, .10)) * step(.03, w) * (1. - smoothstep(.10, .42, dot(B, V))) * (1. - hid) * smoothstep(-420., -120., p.y); c = mix(c, uRim * vec3(.24, .29, .58), cold * .38 * pow(1. - sat(dot(B, V)), 2.6) * smoothstep(-.1, .7, to) * smoothstep(.2, .5, kl)); c = mix(c, mix(cRimC, vec3(.92, .95, 1.), cold) * uRim, ro * .75);
    gl_FragColor = vec4(c, 1.);${OUT}}`,
  });
  // 头发投下来的影子：头发往光的反方向错开几 u、再往里推，只画在"挡在它前面"的东西上；和底色取较暗的那个，叠多少层都不会越叠越黑
  // warm：同一块影子往外胀一点、换成偏暖的浅色先画一遍，影子边上就有一圈过渡色。onCloth：投在衣服上的那一遍
  const hairShadow = (R, o = {}) => { const { warm, onCloth, faint, ...rest } = o; return make(R, {
    ...rest, uniforms: { ...colors({ c1: onCloth ? mixHex(PALETTE.clothD, K.cloth, faint ? .55 : 0) : warm ? PALETTE.skinFringe : PALETTE.s1, c2: onCloth ? mixHex(PALETTE.clothD, K.cloth, faint ? .55 : 0) : warm ? PALETTE.skinFringe : PALETTE.skin12 }), uGap: U(onCloth ? 5.5 : 6.5), uWide: U(faint ? 1.4 : warm ? .8 : 0) },
    vertex: vert(/* glsl */`vec3 c = (viewMatrix * uHead * vec4(0., 110., 0., 1.)).xyz, l = (viewMatrix * vec4(uSun, 0.)).xyz, n = normalize(mat3(viewMatrix) * vN); mv.xy += n.xy * uWide * mm; vScale = (mv.z - c.z) / mm;${onCloth ? ' { vec3 e = (cameraPosition - (uHead * vec4(0., 0., -17., 1.)).xyz) * mat3(uHead); vScale = min(vScale, 6. + 90. * (dot(normalize(vP.xz + vec2(0., 17.)), normalize(e.xz)) - .12)); }' : ''}
    vec2 go = -l.xy / max(l.z, .4) * uGap; go.y = min(go.y, -2.5); go *= min(1., ${onCloth ? '6.' : '8.'} / length(go));${onCloth ? ' go *= 1. + .45 * sin(vP.y * .085 + vP.x * .03) + .25 * sin(vP.y * .21 + 1.);' : ''} mv.xy += go * mm; ${PUSH.replace('PUSHBY', onCloth ? '46.' : '34.')}`, 'vec3 objectNormal = aSmooth;').replace('uniform float uWide', 'uniform float uGap, uWide'),
    fragment: /* glsl */`${FRAG} uniform vec3 c1, c2; void main() { if (vScale < 6.${onCloth ? '' : ' || vP.y < -24.'}) discard; gl_FragColor = vec4(mix(c1, c2, smoothstep(112., 165., vP.y)) * mix(vec3(1.), amb(vec3(0.)), .5), 1.);${OUT}}`,
    side: THREE.DoubleSide, depthWrite: false, depthFunc: THREE.GreaterDepth, blending: THREE.CustomBlending, blendEquation: THREE.MinEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  }); };
  // 花、缎带投下来的影子：也是往后推、错开几 u 再画在挡着它的东西上，和底色取较暗的。onHair 画在头发上，否则画在衣服上
  const dropShadow = (R, o = {}) => { const { onHair, ...rest } = o; return make(R, {
    ...rest, uniforms: { ...colors({ c1: onHair ? PALETTE.hairDrop : PALETTE.clothDrop }), uGap: U(onHair ? 2.6 : 6.5), uWide: U(onHair ? 3.2 : .6) },
    vertex: vert(/* glsl */`vec3 l = (viewMatrix * vec4(uSun, 0.)).xyz, n = normalize(mat3(viewMatrix) * vN); vec2 go = -l.xy / max(l.z, .4); go *= uGap / max(length(go), 1e-3);${onHair ? ` go += (viewMatrix * uHead * vec4(${B.flower.n.map(v => v.toFixed(3)).join()}, 0.)).xy / mm * 8.5;` : ''} mv.xy += (n.xy * uWide + go) * mm; ${PUSH.replace('PUSHBY', onHair ? '26.' : '16.')}`, 'vec3 objectNormal = aSmooth;').replace('uniform float uWide', 'uniform float uGap, uWide'),
    // 花背过去、转到看不见的那一侧时收掉，不然会透过整颗头印到另一面
    fragment: /* glsl */`${FRAG} uniform vec3 c1; void main() { vec3 e = normalize(toEye() * mat3(uHead)), d = ${onHair ? 'normalize(vP - vec3(0., 128., -6.))' : 'normalize(vec3(vP.x, 0., vP.z + 30.))'}; gl_FragColor = vec4(mix(vec3(1.), c1 * mix(vec3(1.), amb(vec3(0.)), .6), smoothstep(.04, .24, dot(e, d))), 1.);${OUT}}`,
    side: THREE.DoubleSide, depthWrite: false, depthFunc: THREE.GreaterDepth, blending: THREE.CustomBlending, blendEquation: THREE.MinEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  }); };

  return { hair, hairShadow, dropShadow };
})();

const stuff_ = (() => {
  const { B, FX, mixHex, curve } = data; const { K, C, U, clamp, PALETTE, vert, PUSH, FRAG, OUT, TUCK, make, colors } = core_;
  // 衣服和配件：白布、黑缎、橙布、金属、穗子、花瓣、珠子。

  // ———————————————————————————— 花瓣、珠子、缎子、金属、穗子、白布 ————————————————————————————
  const stuff = (R, o, code, more = {}) => make(R, {
    ...o, uniforms: { ...colors({ cBase: o.color, c1: o.shade, c2: o.deep ?? o.shade, cHi: o.hi ?? '#FFFFFF', ...more }), ...(o.map && { tMap: U(o.map) }) }, defines: { ...o.defines, ...(o.map ? { MAP: 1 } : {}), ...(o.map && o.atlas ? { ATLAS: 1 } : {}) },
    fragment: /* glsl */`${FRAG} uniform vec3 cBase, c1, c2, cHi${Object.keys(more).map(k => ', ' + k).join('')};
  #ifdef MAP
    uniform sampler2D tMap;
    #ifdef ATLAS
      varying vec2 vM;
      #define UVM vM
    #else
      #define UVM vU
    #endif
  #endif
  void main() {
    vec3 N = normalize(vN), V = toEye(), c; bool inner = !gl_FrontFacing; if (inner) N = -N; vec3 a = amb(N), T, A; axes(N, T, A); float nl = dot(N, uSun), nv = sat(dot(N, V)), u = vU.x, v = vU.y; vec3 h = normalize(uSun + V * 1.2); float nh = sat(dot(N, h));
    ${code}
    gl_FragColor = vec4(c, 1.);${OUT}}`,
  });
  // 贴图盖在底色上：放在算完底色、还没打光的地方
  const PRINT = `vec3 base = cBase, s1_ = c1, s2_ = c2;
    #ifdef MAP
      { vec4 m = texture2D(tMap, UVM); base = mix(base, m.rgb, m.a); s1_ = mix(s1_, m.rgb * .78, m.a); s2_ = mix(s2_, m.rgb * .6, m.a); }
    #endif
  `;
  // 花瓣：根深红褐、中间一道亮脊、两边的缝压暗、尖上统一一点米金。明暗都是软的，瓣上不留硬碎块。aLock.y：1 是外层，被里层压着，再暗一档
  const petal = (R, o = {}) => stuff(R, { color: K.petal, shade: K.petalD, deep: PALETTE.hairDD, hi: PALETTE.petalTip, defines: { ACROSS: 1 }, ...o }, /* glsl */`
    float s = abs(2. * u - 1.), k = (2. * u - 1.) * clamp(dot(vAcross / max(length(vAcross), 1e-9), uSun) * 4., -1., 1.), k1 = smoothstep(-.45, .40, nl + k * .14), body = smoothstep(.20, .52, v);
    vec3 base = mix(cRoot, cBase, body); base = mix(base, cL, smoothstep(.50, .90, v) * .28); base = mix(base, mix(c1, cBase, .30), smoothstep(.22, -.22, k) * .55 * body);
    base = mix(base, cL, smoothstep(.34, .06, s) * bell(v, .24, .98) * .80); base = mix(base, cRoot, smoothstep(.50, 1., s) * smoothstep(.98, .55, v) * .80);
    base = mix(base, cRoot * .72, vLock.y * smoothstep(.70, .46, v + .10 * s) * .85); base = mix(base, c2, .65 * smoothstep(.20, .02, v));
    float tip = smoothstep(.79, .87, v - .05 * s); base = mix(base, cHi, tip * .95);
    c = mix(base * vec3(.70, .56, .54) * a, base * uKey, k1); if (inner) c = mix(c, c1 * a, .55); c = mix(c, cHi * uRim, rim(N, V, 8., .5) * .35);`, { cL: K.petalL, cRoot: PALETTE.petalRoot });
  // 蜜色珠子：当成一颗球，暗面、亮面、一大块柔光加一粒硬高光，背光底下一弯反光
  const core = (R, o = {}) => stuff(R, { color: K.core, shade: PALETTE.coreD, deep: K.goldD, hi: K.coreL, ...o }, /* glsl */`
    c = mix(c2 * a, c1 * a, smoothstep(-.75, -.25, nl)); c = mix(c, cBase * uKey, smoothstep(-.28, .22, nl)); c = mix(c, mix(cBase, cHi, .5) * uKey, smoothstep(.45, .85, nl) * .8);
    c = mix(c, cHi * uKey, edge(nh - .925, .012) * .85); c = mix(c, vec3(1.) * uKey, edge(nh - .975, .005)); c = mix(c, mix(cBase, cHi, .35) * a, edge(.50 - nv, .05) * edge(nv - .22, .05) * smoothstep(-.1, -.5, nl) * .7);`);
  // 黑缎：暖黑的底，一大块柔和的光泽顺着鼓面走，褶谷沉下去；转到边上时提一点亮，和背后的黑分得开。
  // aLock.x 沟多深、aLock.y 被遮住几成（没有这个属性就都是 0）
  const INKY = { base: '#33241F', dark: '#1E1411', hi: '#55403A' };
  const satin = (R, o = {}) => stuff(R, { color: INKY.base, shade: INKY.dark, deep: INKY.dark, hi: INKY.hi, ...o }, /* glsl */`${PRINT}
    float cav = vLock.x, hid = vLock.y, g = nl - max(cav - .3, 0.) * .9 - hid * .5, k1 = smoothstep(-.30, .30, g); c = mix(s1_ * a, base * uKey, k1); c = mix(c, s2_ * a, smoothstep(.45, .95, cav) * .7);
    float t = sat(dot(N, normalize(uSun + V * .9 + vec3(0., .25, 0.)))), wide = smoothstep(.62, .97, t), core_ = smoothstep(.90, .99, t); vec3 sheen = mix(cHi, base * 1.7, .35);
    c = mix(c, sheen * uKey, (wide * .72 + core_ * .40) * (1. - smoothstep(.25, .7, cav)) * (1. - hid * .8));
    c = mix(c, mix(cHi, uRim, .15), (1. - smoothstep(.08, .42, nv)) * .42 * (1. - hid)); if (inner) c = mix(c, c2 * a, .6);`);
  const WASH = 'float k1 = edge(nl - .10, .02), k2 = edge(nl + .36, .03), sf = smoothstep(-.05, .60, nl); vec3 lit = mix(mix(base, s1_, .38), base, sf); c = mix(mix(s2_, s1_, k2 * .78 + .22 * smoothstep(-.6, .1, nl)) * a, lit * uKey, k1);';
  // 白布：亮面暖白，中间留大片干净；第一档影子是淡淡的暖灰，边利落、顺着褶走；第二档只在褶谷底和压在底下的那层。
  // 影子一律比底色只深一点点、不加红，隔一段看仍旧读成"白布在阴影里"。
  // aLock.x 沟多深、aLock.y 被遮住几成（没有这个属性就都是 0，只按朝向分明暗）
  const WHITE = { base: '#FAF1EA', s1: '#E7DCD7', s2: '#CFC3C0' };
  const CLOTH_TONE = (() => { const a = C(WHITE.base), b = C(B.color.cloth); return '#' + new THREE.Color(a.r / b.r, a.g / b.g, a.b / b.b).getHexString(); })();
  const cloth = (R, o = {}) => stuff(R, { color: WHITE.base, shade: WHITE.s1, deep: WHITE.s2, hi: o.color ? mixHex(o.color, '#FFFFFF', .16) : '#FFFAF4', ...o }, /* glsl */`${PRINT}
    #ifdef MAP
      base *= cTone; s1_ = base * c1 / cBase; s2_ = base * c2 / cBase;      // 贴图的底色是图纸上的白，换到这里用的白；影子跟着底色走，绣花也有深浅
    #endif
    vec3 key = mix(uKey, vec3(dot(uKey, vec3(.3333))), .4); a = mix(a, vec3(dot(a, vec3(.3333))), .55);      // 夜里、黄昏的灯色对布减半，白布还读成白布
    float cav = vLock.x, hid = vLock.y, dip = smoothstep(.26, .72, cav), g = nl - .15 - dip * .55 - smoothstep(.30, .85, hid) * .45, k1 = edge(g, .085);
    float deepest = smoothstep(.62, .95, cav) * smoothstep(.25, -.25, g) + smoothstep(.62, .95, hid) * .8, k2 = edge(deepest - .5, .22);
    vec3 lit = mix(mix(base, s1_, .30), base, smoothstep(-.02, .42, g)); lit = mix(lit, mix(base, cHi * base / cBase, .8), smoothstep(.55, .95, g));
    vec3 dk = mix(mix(s1_, base, .22 * smoothstep(-.7, .05, g)), s2_, k2 * .72); c = mix(dk * a, lit * key, k1);
    if (inner) c = mix(s1_ * vec3(.995, .972, .972) * a, s2_ * a, smoothstep(.5, 1., hid) * .5); else c = mix(c, mix(base, cHi, .6) * uRim, rim(N, V, 30., .8) * .55 * (1. - k2));`, { cTone: CLOTH_TONE });
  // 米白缎：比布亮一层，褶的鼓面上有一条顺着垂的绸光
  const cream = (R, o = {}) => stuff(R, { color: K.cream, shade: PALETTE.creamD, deep: PALETTE.creamDD, hi: PALETTE.creamL, ...o }, /* glsl */`${PRINT} ${WASH}
    float t = dot(reflect(-V, N), uSun) + (vn(u * 24., 5.) - .5) * .10; c = mix(c, cHi * uKey, smoothstep(.25, .62, t) * .65 * k1); c = mix(c, mix(cHi, vec3(1.), .25) * uKey, edge(t - .86, .02) * .6 * k1);
    c = mix(c, s1_ * a, .45 * smoothstep(.16, .0, v)); if (inner) c = mix(c, s1_ * a, .75); c = mix(c, cHi * uRim, rim(N, V, 12., .7) * .8);`);
  // 金属：两档明暗加一块亮斑，暗面底下一条反光
  const gold = (R, o = {}) => stuff(R, { color: K.gold, shade: K.goldD, deep: mixHex(K.goldD, K.hairLine, .45), hi: K.goldL, ...o }, /* glsl */`
    vec3 r = reflect(-V, N); float t = dot(r, uSun) * .55 + r.y * .30 + nl * .25; c = mix(c1 * a, cBase * uKey, edge(t - .02, .03)); c = mix(c, c2 * a, edge(-.52 - t, .04) * .7); c = mix(c, mix(cBase, cHi, .55) * uKey, edge(t - .40, .03));
    c = mix(c, cHi * uKey, edge(t - .66, .02)); c = mix(c, vec3(1.) * uKey, edge(dot(r, uSun) - .955, .008) * .9); c = mix(c, cBase * a, edge(.42 - nv, .04) * edge(-.1 - nl, .05) * .8);`);
  // 流苏穗子：竖着的细丝，深浅相间；扎口往下一小截压暗，梢上发亮
  const tassel = (R, o = {}) => stuff(R, { color: K.cream, shade: PALETTE.tasselD, deep: K.gold, hi: PALETTE.creamL, ...o }, /* glsl */`
    float x = u * 16. + sin(v * 3.) * .25, i = floor(x), fw = fwidth(x), far = smoothstep(.75, .3, fw), g = nl + (hash(i) - .5) * .7 * far, k1 = edge(g - .10, .05), k2 = edge(g + .45, .05); vec3 base = mix(cBase, cHi, smoothstep(.2, .9, v) * .5); c = mix(mix(c2, c1, k2) * a, base * uKey, k1);
    float w = .10 + .10 * hash(i * 1.7), ln = smoothstep(w + fw, w, abs(fract(x) - .5 - (hash(i + 4.) - .5) * .4)) * far * smoothstep(.02, .14, v) * step(.25, hash(i * 3.1)); c = mix(c, mix(c2, cLn, .45) * a, ln * .85); c = mix(c, cHi * uKey, k1 * .8 * far * step(.62, hash(i * 2.3 + 1.)) * smoothstep(.75, .4, abs(fract(x) - .5) * 2.) * bell(v, .1, .85));
    c = mix(c, c2 * a, .8 * smoothstep(.16, .03, v));`, { cLn: K.goldD });

  return { petal, core, satin, cloth, cream, gold, tassel };
})();

const baked_ = (() => {
  const { B, FX, mixHex, curve } = data; const { K, C, U, clamp, PALETTE, vert, PUSH, FRAG, OUT, TUCK, make, colors } = core_; const { SKIN } = face_;
  // 烤好贴图的部件：衣服和发饰（weave）、头发（mane）、手（palm）、它们的描边（edging）。颜色图是照原图贴上来的，明暗、光泽已经画在里面，所以这里的灯只轻轻压一层大明暗，再补会跟着视线走的光泽和边光。
  // 贴图三张：tMap 颜色、tNor 法线（glTF 的写法）、tAO 被挡住多少光（白 = 没挡）
  const TEX = /* glsl */`
  uniform sampler2D tMap, tNor, tAO;
  float occ() { return pow((texture2D(tAO, vU).r + .055) / 1.055, 2.4); }        // 被挡住多少光：一直是按 sRGB 解的，只存一个数以后自己解
  // 法线贴图：切线从屏幕上的变化里现算，骨骼、变形怎么动都对
  vec3 bump(vec3 N, float k) { vec3 q0 = dFdx(vW), q1 = dFdy(vW); vec2 s0 = dFdx(vU), s1 = dFdy(vU); vec3 a = cross(q1, N), b = cross(N, q0), T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y; float d = max(dot(T, T), dot(B, B)), s = d > 0. ? inversesqrt(d) : 0.; vec2 q = texture2D(tNor, vU).xy * 2. - 1.; vec3 m = vec3(q, sqrt(max(0., 1. - dot(q, q)))); return normalize(T * s * m.x * k - B * s * m.y * k + N * max(m.z, .15)); }
  float tint(vec3 c) { float a = max(c.r, max(c.g, c.b)), b = min(c.r, min(c.g, c.b)); return (a - b) / max(a, 1e-3); }                    // 有多鲜艳：白布 0 上下，头发 1 上下
  // 灯照不到的那面压暗多少：白布、皮肤淡淡一层，越鲜艳的压得越往红里走，不发灰
  vec3 dim(vec3 c) { float s = tint(c); return mix(vec3(.70, .635, .655), vec3(.70, .52, .44), smoothstep(.15, .85, s)); }
  `;
  // 头顶那块的下沿剪成发尖：vLock.x 是离下沿多远（.5 正好在下沿，1 = 往上 90 u）。藏在两翼后面的那段发尖短，两侧的长。by = 蝴蝶结和后面那一绺之间露出来的一小条：发尖放大，几个大尖，不是一排锯齿
  const TIPS = /* glsl */`
  #ifdef TIPS
  float tipCut(float more) { float d = (vLock.x - .5) * 180. - more; if (d > 34.) return 1.; float a = atan(vP.x, -vP.z - 24.), c = 1e3, by = smoothstep(1.02, 1.12, abs(a)) * smoothstep(1.52, 1.44, abs(a)) * smoothstep(120., 134., vP.y); for (int k = 0; k < 2; k++) { if (k > 0 && by > .5) break; float f = k > 0 ? 47. : by > .5 ? 6.5 : 21., u = a * f + float(k) * .37, i = floor(u), t = abs(fract(u) - .5) * 2.; c = min(c, mix(by > .5 ? 16. : 4., by > .5 ? 33. : k < 1 ? 26. : 15., hash(i + float(k) * 71.)) * (.12 + .88 * t)); } return d - c * mix(mix(.3, 1., smoothstep(1.2, 1.4, abs(a))), 1., by) * (1. - vLock.y * .8); }
  #endif
  `;
  const defs = o => o.tips || o.strands || o.legs || o.chair ? { defines: { ...(o.tips && { TIPS: 1 }), ...(o.strands && { STRANDS: 1 }), ...(o.legs && { LEGS: 1 }), ...(o.chair && { CHAIR: o.chair }) } } : {};
  const texOf = o => ({ tMap: U(o.map), tNor: U(o.normal), tAO: U(o.ao) }), clean = ({ map, normal, ao, tips, strands, legs, chair, ...o }) => o;
  // 裙子底下的腿只画离地 36 厘米以下的一截：再往上本来就看不见，坐下、起身时膝盖弯得比裙子快，会从裙子前面顶出来
  const LEGS = /* glsl */`
    #ifdef LEGS
      if (vLock.y > 1.36) discard;
    #endif`;
  // ———————————— 衣服、发饰 ————————————
  const weave = (R, o = {}) => make(R, {
    ...clean(o), ...defs(o), uniforms: { ...texOf(o), ...colors({ cSatin: '#C9A48F', cGold: '#FFE2A6' }) },
    fragment: /* glsl */`${FRAG}${TEX} uniform vec3 cSatin, cGold;
  void main() {${LEGS}
    bool back = !gl_FrontFacing && vLock.x < .5; vec3 V = toEye(), B = normalize(vN); if (back) B = -B; vec3 N = bump(B, .8), base = texture2D(tMap, vU).rgb; float ao = occ(), lum = dot(base, vec3(.3, .59, .11)), s0 = tint(base), nv = sat(dot(N, V));
    float black = smoothstep(.07, .025, lum), gold = (1. - black) * smoothstep(.34, .46, base.g / max(base.r, 1e-3)) * smoothstep(.55, .75, s0) * smoothstep(.10, .25, lum);
    // 大明暗：大形六成、褶皱四成
    float s = mix(dot(B, uSun), dot(N, uSun), .4) * .5 + .5, k = smoothstep(.10, .70, s); vec3 c = base * mix(amb(N) * dim(base), uKey * 1.04, k); c *= mix(1., .80 + .20 * ao, .6);
    // 缎子：宽宽一片绸光；金线、珠子：一粒亮，都跟着视线走
    vec3 h = normalize(uSun + V); float nh = sat(dot(N, h)), nh2 = sat(dot(N, normalize(uRimDir + V)));
    c += cSatin * uKey * black * ao * (pow(nh, 14.) * .045 + pow(nh, 60.) * .07 + pow(1. - nv, 3.) * .03);
    c += cGold * uKey * gold * ao * (smoothstep(.86, .99, nh) * .22 + smoothstep(.90, .99, nh2) * .08) * k;
    c = window(c, base, mix(B, N, .35), ao);
    // 边光
    float dark = sat(1.5 - dot(uKey, vec3(.5))), r = pow(1. - sat(dot(B, V)), 3.) * smoothstep(-.45, -.1, dot(B, V)) * smoothstep(.05, .75, dot(B, uRimDir)) * ao * (gl_FrontFacing ? 1. : .25); c = mix(c, uRim * mix(base, vec3(1.), .45), r * mix(.22, .80, dark));
    if (back) c *= vec3(.86, .82, .82); gl_FragColor = vec4(c, 1.);${OUT}}`,
  });
  // ———————————— 头发 ————————————
  const mane = (R, o = {}) => make(R, {
    ...clean(o), ...defs(o), uniforms: { ...texOf(o), ...colors({ cShine: '#FFD2A8', cGlow: '#FF9A5A', cIn: '#8E3817' }) },
    fragment: /* glsl */`${FRAG}${TEX}${TIPS}${TUCK} uniform vec3 cShine, cGlow, cIn; uniform mat4 uSeat;
  void main() {
    #ifdef TIPS
      if (tipCut(0.) < 0.) discard;
    #endif
    vec3 V = toEye(), B = normalize(vN); if (!gl_FrontFacing) B = -B; float bv = dot(B, V), inner = gl_FrontFacing ? smoothstep(-.02, -.3, bv) : 1.; vec3 N = bump(B, gl_FrontFacing ? 1. : .3), base = texture2D(tMap, vU, gl_FrontFacing ? 0. : 3.).rgb; float ao = occ();      /* 里子：正面画的发丝在背面是反的，看着像揉皱了，取糊一点的 */
    // 长发朝里的那面：原图是斜着照上去的，一块白一块红，收成一片匀的暗橙。腰以下跟着贴图里发丝的深浅走（silk），不然头发甩开、从侧面看是一块塑料片
    float silk = 1., hush = 0.;
    #ifndef STRANDS
      #ifndef TIPS
        base *= mix(vec3(1.), vec3(.42, .19, .11), vLock.x); ao *= 1. - vLock.x;      // 补上去的那几绺的根，藏在头顶底下：从缝里看进去是暗的
      #endif
      { const vec3 L = vec3(.3, .59, .11); silk = mix(1., clamp(dot(texture2D(tMap, vU, .4).rgb, L) / max(dot(texture2D(tMap, vU, 3.8).rgb, L), .02), .8, 1.28), smoothstep(-400., -540., vP.y) * mix(.4, 1., uSit)); }
      { float w = smoothstep(.05, .55, -dot(normalize(vNh.xz + 1e-5), normalize(vP.xz + vec2(0., 28.)))) * smoothstep(-170., -290., vP.y); float g = atan(vP.x, -vP.z - 28.) * 34. + vP.y * .012; base = mix(base, vec3(.50, .088, .016) * silk * mix(.82, 1.18, smoothstep(.08, .36, dot(base, vec3(.3, .59, .11)))) * (.62 + .50 * vn(g, .3) + .28 * vn(g * 3.1, .7)), .88 * w);
        base = mix(base, vec3(.60, .115, .026), .55 * smoothstep(-600., -740., vP.y) * smoothstep(.5, .85, abs(atan(vP.x, -vP.z - 28.)))); }      // 斜后方下摆：原图的明暗是一块一块的，压淡
    #endif
    // 坐着时长发往两边铺开，绺和绺之间会露出里层：提亮一些，看着是浅浅的影子，不像破洞
    float show = uSit * smoothstep(-90., -200., vP.y); base = mix(base, vec3(.70, .165, .036) * silk, .88 * show * inner); inner *= 1. - .95 * show; ao = mix(ao, 1., .5 * show);
    // 铺上去的发束：贴图最后四条是里面那一层，站着时在头发壳里头，越靠里越暗；坐下拢到身子两边，就亮起来
    #ifdef STRANDS
      float deep = vU.y > .75 ? 1. - floor((vU.y - .75) * 16.) / 3. : 0.; base *= mix(vec3(1.), vec3(.60, .42, .34), (vU.y > .75 ? .25 : 0.) * (1. - uSit) + deep * mix(.75, .30, uSit));
      // 肩膀后面往下拐的那一段：里层几绺照高度一起暗（跟上头的深色里衬同一个颜色），一起慢慢亮起来，不会这绺暗着、那绺亮着
      float under = vU.y > .75 ? smoothstep(-760., -470., vP.y) : 0.; base = mix(base, vec3(.27, .031, .0062) * mix(1., clamp(dot(base, vec3(.3, .59, .11)) / .30, .4, 1.7), .38), under);
      // 刚从里衬底下露出来的那一段：颜色、明暗都跟里衬一样，往下 15 厘米里慢慢变回一绺一绺的
      hush = vU.y > .75 ? smoothstep(-480., -315., vP.y) : 0.; base = mix(base, vec3(.27, .031, .0062), hush); N = normalize(mix(N, B, hush)); ao = mix(ao, .7235, hush); inner *= 1. - hush;
    #endif
    // 肩膀后面那张里衬整张只用一个贴图点（贴图坐标处处一样，拿这个认它）：一个颜色、一档明暗，不要云一样的花
    float lining = step(fwidth(vU.x) + fwidth(vU.y), 1e-7);
    // 坐着时贴在里衬背后的旧头发：跟里衬一个颜色、一个朝向，顶出来几个尖也看不出（look-core.js 的 TUCK）
    #ifdef CHAIR
      #if CHAIR == 2
        { vec3 E = normalize(vec3(0., .215, .977) * mat3(uSeat)); float tuck = tuckOf(vLock.y, vP.y, V, mat3(uSeat)); lining = max(lining, tuck); inner *= 1. - tuck; ao = mix(ao, .7235, tuck); B = normalize(mix(B, E, tuck)); N = normalize(mix(N, E, tuck)); bv = mix(bv, dot(E, V), tuck); }
      #endif
    #endif
    base = mix(base, vec3(.27, .031, .0062), lining);
    // 脖子后面、衣领后面那几层里头的头发：晒不到，整片沉在影子里
    float nape = smoothstep(98., 64., abs(vP.x)) * smoothstep(-54., -72., vP.z) * smoothstep(-146., -116., vP.z) * smoothstep(70., 30., vP.y) * smoothstep(-200., -120., vP.y) * smoothstep(-.05, .35, normalize(vNh).z); base = mix(base, cIn * (.38 + .9 * dot(base, vec3(.3, .59, .11))), nape * .88 * smoothstep(.10, .17, dot(base, vec3(.3, .59, .11))));      /* 本来就画成深色的不再压，不然同一片深色里压过的、没压的深浅两样 */
    // 大块明暗看整头头发的形，一绺一绺的起伏原图已经画好了
    vec3 p = vP, ball = normalize(mat3(uHead) * vec3(p.x, (p.y - 120.) * (p.y > 120. ? .9 : .12), p.z + 24.)); float top = smoothstep(-40., 60., p.y); vec3 F = normalize(mix(B, ball, .5 * top));
    float s = mix(dot(F, uSun), dot(N, uSun), .3) * .5 + .5 - .25 * inner; s = mix(s, .42, max(lining, hush) * .9); float k = smoothstep(.06, .66, s), dark = sat(1.5 - dot(uKey, vec3(.5))); vec3 am = amb(N); am = mix(am, dot(am, vec3(.35, .5, .15)) * vec3(1.14, .95, .82), .55 * dark); vec3 c = base * mix(am * dim(base), uKey * 1.04, k); c *= mix(1., .74 + .26 * ao, .7);      /* 夜里的环境光偏紫，照在浅色的发丝上会发灰：往暖里收一半 */
    // 光泽：原图画好的那圈不动，这里只加一道细的，人动、镜头动时跟着滑
    vec3 T0 = vec3(0., -1., 0.) + B * B.y; float lean = smoothstep(.12, .46, length(T0));      /* 头顶朝天的那一片说不准发丝往哪边走，硬算会亮出一块块硬边：越平越不加这道光 */
    vec3 T = normalize(T0 + 1e-4), h = normalize(uSun + V * 1.15 + vec3(0., .12, 0.)); float th = dot(normalize(T + N * ((N.y - B.y) * .30)), h), sh = sqrt(max(0., 1. - th * th)), here = k * ao * lean * (1. - inner) * smoothstep(.0, .6, dot(F, h));
    c += (cGlow * base * pow(sh, 30.) * .22 + cShine * smoothstep(.975, .999, sh) * mix(.03, .07, top)) * uKey * here;
    c = window(c, base, mix(F, N, .3), ao * (1. - inner));
    // 边光：迎着窗的那侧，薄薄一道透亮
    float r = pow(1. - sat(bv), 2.8) * smoothstep(.0, .75, dot(F, uRimDir)) * ao * (1. - inner);
    // 长发：只有整头头发的外轮廓才透亮。一绺一绺的侧边（朝外那面转到旁边去的地方）不算，不然夜里每绺都镶一道灰紫的细线
    float mass = mix(smoothstep(.45, .92, dot(normalize(vNh.xz + 1e-5), normalize(vP.xz + vec2(0., 28.)))), 1., top); r *= mix(.05, 1., mass) * mix(.62, 1., top);
    // 颜色：头发透亮是往浅橙里走，只沾一点窗外的蓝；直接盖上窗外的颜色，橙头发会发灰
    vec3 glow = mix(vec3(dot(uRim, vec3(.42, .42, .16))), uRim, .24) * mix(pow(base / max(max(base.r, base.g), max(base.b, .02)), vec3(.68)), vec3(1.), mix(.03, .12, top)); c = mix(c, glow, r * mix(.26, .60, dark));
    c *= mix(vec3(1.), vec3(.84, .70, .62), inner); gl_FragColor = vec4(c, 1.);${OUT}}`,   // 里层：照样是一绺一绺的头发，只是沉在影子里
  });
  // ———————————— 手：跟脸同一条肤色带，贴图只管指甲、关节比底色深浅多少 ————————————
  const palm = (R, o = {}) => make(R, {
    ...clean(o), uniforms: { ...texOf(o), ...colors({ cBase: SKIN.base, c1: SKIN.s1, c2: SKIN.s2, c3: SKIN.s3, cMean: o.mean ?? '#F2C0AE' }) },
    fragment: /* glsl */`${FRAG}${TEX} uniform vec3 cBase, c1, c2, c3, cMean;
  vec3 ramp(float d) { d = sat(d); vec3 c = mix(cBase, c1, smoothstep(0., .36, d)); c = mix(c, c2, smoothstep(.30, .72, d)); return mix(c, c3, smoothstep(.68, 1., d)); }
  void main() {
    vec3 V = toEye(), B = normalize(vN), N = bump(B, .8); float ao = occ(), nv = sat(dot(N, V)), hl = mix(dot(B, uSun), dot(N, uSun), .6) * .5 + .5, sh = 1. - smoothstep(.24, .80, hl);
    float d = sh * .56 + .10 * pow(1. - nv, 2.2) + (1. - ao) * .55; vec3 am = amb(N); am = mix(am, vec3(1., .93, .93), .36); vec3 key = mix(uKey, vec3(1., .985, .97), .42), c = ramp(d) * mix(key, am, sh * .72);
    c *= clamp(texture2D(tMap, vU).rgb / cMean, vec3(.62), vec3(1.12)); c = window(c, cBase, mix(B, N, .3), ao * .75); float dark = sat(1.5 - dot(uKey, vec3(.5))); c = mix(c, uRim, pow(1. - nv, 3.) * smoothstep(.05, .75, dot(B, uRimDir)) * mix(.22, .8, dark)); gl_FragColor = vec4(c, 1.);${OUT}}`,
  });
  // ———————————— 描边：颜色从贴图上取，压深压暖，不是一圈死黑 ————————————
  const edging = (R, o = {}) => { const { wide = .6, back = 1, two, ...rest } = o; return make(R, {
    ...clean(rest), ...defs(o), uniforms: { tMap: U(o.map), uWide: U(wide), uBack: U(back) },
    vertex: (rest.chair === 2 ? s => s.replace('void main() {', TUCK + '\nvoid main() {') : s => s)(vert(/* glsl */`vec3 n = normalize(mat3(viewMatrix) * vN); float wide = uWide * (1. - .3 * dot(n.xy, (viewMatrix * vec4(uSun, 0.)).xy)); mv.xy += n.xy * wide * vScale * mm; ${PUSH.replace('PUSHBY', rest.tips ? 'mix(uBack, .6, aLock.z)' : rest.chair === 2 ? 'mix(uBack, 90., max(aLock.z, tuckOf(aLock.y, vP.y, normalize(cameraPosition - w.xyz), mat3(uSeat))))' : 'mix(uBack, 90., aLock.z)')}`, 'vec3 objectNormal = aSmooth;')),      /* 藏在里衬后面的那些，从前面看时也不描边 */
    fragment: /* glsl */`${FRAG}${TIPS} uniform sampler2D tMap; void main() {${LEGS}
    #ifdef TIPS
      if (vLock.x < .705) discard;                                                  // 剪出发尖的那圈不描边
    #endif
    vec3 b = texture2D(tMap, vU, 2.).rgb; b = pow(b, vec3(1.35)) * vec3(.34, .21, .18); gl_FragColor = vec4(b * mix(amb(vec3(0.)), uKey, .5), 1.);${OUT}}`,
  }); };
  return { weave, mane, palm, edging };
})();

const look = (() => {
  const { B, FX, mixHex, curve } = data; const { K, C, U, clamp, PALETTE, vert, PUSH, FRAG, OUT, TUCK, make, colors } = core_; const { weave, mane, palm, edging } = baked_; const { faceMap, lidRow, LID, skin, eyeWhite, iris, flat, EYE0 } = face_, { hair, hairShadow, dropShadow } = hair_, { petal, core, satin, cloth, cream, gold, tassel } = stuff_;
  // 克劳德娘的上色。three.js 0.188 的 WebGLRenderer 用，不要后期、不要模板缓冲。颜色都在 look-data.js 里。
  //
  //   dress(root, opt)   root 是她那一组（blueprint 的坐标）；按 mesh.userData.kind 换材质、加描边、加头发投影、让眉毛睫毛透出来
  //                      opt：head 头那一组（默认就是 root）| line 线宽倍数，0 不描 | outer 头发最外圈加粗那一遍 | shadow 头发投影 | through 眉睫透出来的倍数 | order 排在世界里别的东西之前画
  //   undress(root)      脱掉加上去的东西
  //   setLight(root, { dir, color, sky, ground, rim, rimDir, rimWide })   换光；dir 指向光源（世界坐标）；rim 是边缘光的颜色，rimDir 是它从哪来（不给就跟着 dir），rimWide 是宽度倍数；
  //                      post 是场景后期那一遍 Neutral 色调映射的曝光（没有后期就不写）
  //   preset(root, 'day' | 'night')   两组现成的光：白天办公室、夜里。返回那一组的内容，里面的 bg 是配得上的背景色
  //   azimuth(角度, 仰角)   把"光转到几度"变成 dir；0 在脸正前方，正数转到她的左手边（正面图的右边）
  //
  // 每个网格可以自己带几样：userData.color / shade / deep / hi 换颜色（写 '#RRGGBB'），userData.line 换墨线颜色（写 false 就不描），userData.lineWide 线宽倍数，userData.map 一张贴图（透明的地方露底色，绣花用）。
  // 支持变形、骨骼、InstancedMesh（金链用得上）。

  // 一套光，整个人的材质共用。head 是头的那一组，它的朝向决定脸上影子怎么转
  function rig(head = new THREE.Object3D()) { return { uHead: U(head.matrixWorld), uSun: U(new THREE.Vector3(-1.2, 1.6, 1.8).normalize()), uKey: U(C('#FFFFFF')), uSky: U(C('#FFFFFF')), uGround: U(C('#FFF6F2')), uRim: U(C('#FFFFFF')), uRimDir: U(new THREE.Vector3(-1.2, 1.6, 1.8).normalize()), uRimW: U(1), uView: U(900), uPost: U(0), uSide: U(0), uSit: U(0), uSeat: U(new THREE.Matrix4()), uSeatOn: U(0), uArm: U(Array.from({ length: 4 }, () => new THREE.Vector3())), tFace: U(faceMap()), uLid: U(LID.slice()), uMark: U(new THREE.Vector2(FX.nose + 3.5, FX.mouth.y)), uBloom: U(new THREE.Vector4()), uLids: U(new THREE.Vector4(0, 0, 1, 1)) }; }

  // ———————————————————————————— 描边 ————————————————————————————
  // 反向外壳：沿抹平的法线胀出去，只画背面。脸的正中把外壳往后推，鼻翼、嘴唇、眼眶就不会冒出脏线，侧过来时鼻梁和下巴的轮廓还在
  // 头发另有一遍更粗、往后推得更远的（outer），只在整头头发的最外圈露出来，外轮廓就比里面粗
  const line = (R, o = {}) => { const { color = K.clothLine, wide = 1, back = .5, mode = '', tip, ...rest } = o; return make(R, {
    ...rest, uniforms: { ...colors({ cLine: color, cTip: tip ?? color }), uWide: U(wide), uBack: U(back) }, defines: mode ? { [mode]: 1 } : {},
    vertex: vert(/* glsl */`float wide = uWide, push = uBack; vec3 n = normalize(mat3(viewMatrix) * vN); vec2 l = (viewMatrix * vec4(uSun, 0.)).xy;
    wide *= 1. - .32 * dot(n.xy, l);                                                  // 背光那侧粗一点
    #ifdef HAIR
      wide *= mix(1., .35, smoothstep(.70, 1., vU.y)) * mix(1., .45, vU.x); if (uBack < 5.) wide *= clamp(1.3 / max(vScale, .1), .4, 1.);   // 发梢细下去；埋在里层的线也细
    #endif
    #ifdef SKIN
      float s = abs(atan(vP.x, vP.z - 6.)) * 70., mid = smoothstep(70., 56., s) * smoothstep(5., 13., vP.y) * smoothstep(150., 125., vP.y); push = mix(push, 7., mid); wide *= mix(1., .8, mid);
    #endif
    #ifdef SHEET
      vec3 g = normalize(mat3(viewMatrix) * mat3(modelMatrix) * sheetNormal); g.z = g.z < 0. ? min(g.z, -.08) : max(g.z, .08); push += clamp(dot(n.xy, g.xy) / g.z * wide * vScale * 2., 0., 16.);   // 单层的布斜着看时，外壳会从布面前头冒出来，按倾斜多往后推
    #endif
    mv.xy += n.xy * wide * vScale * mm; ${PUSH.replace('PUSHBY', 'push')}`, 'vec3 objectNormal = aSmooth;'),
    fragment: /* glsl */`${FRAG} uniform vec3 cLine, cTip; void main() { vec3 c = mix(cLine, cTip, smoothstep(.55, 1., vU.y)); gl_FragColor = vec4(c * mix(amb(vec3(0.)), uKey, .5), 1.);${OUT}}`,
  }); };
  // 抹平的法线：同一位置的点合起来按夹角加权；敞口的边再往外撇，薄片也描得出边。返回敞口边占几成
  function hull(geo) {
    if (geo.attributes.aSmooth) return geo.userData.open ?? 0;
    const P = geo.attributes.position, I = geo.index, n = P.count, id = new Uint32Array(n), seen = new Map(); geo.boundingBox ?? geo.computeBoundingBox(); const size = geo.boundingBox.getSize(new THREE.Vector3()).length(), q = 2e4 / (size || 1);
    for (let i = 0; i < n; i++) { const k = `${Math.round(P.getX(i) * q)},${Math.round(P.getY(i) * q)},${Math.round(P.getZ(i) * q)}`; let j = seen.get(k); if (j === undefined) seen.set(k, j = seen.size); id[i] = j; }
    const N = new Float64Array(seen.size * 3), B = new Float64Array(seen.size * 3), v = [0, 1, 2].map(() => new THREE.Vector3()), a = new THREE.Vector3(), b = new THREE.Vector3(), f = new THREE.Vector3(), E = new Map(), M = I ? I.count : n; let vol = 0;
    for (let t = 0; t < M; t += 3) {
      const k = [0, 1, 2].map(j => I ? I.getX(t + j) : t + j), g = k.map(j => id[j]); if (g[0] === g[1] || g[1] === g[2] || g[0] === g[2]) continue; k.forEach((j, i) => v[i].fromBufferAttribute(P, j));
      f.crossVectors(a.subVectors(v[1], v[0]), b.subVectors(v[2], v[0])); vol += f.dot(v[0]); if (f.lengthSq() < 1e-20) continue; f.normalize();
      for (let i = 0; i < 3; i++) { const p = v[i], x = a.subVectors(v[(i + 1) % 3], p).normalize(), y = b.subVectors(v[(i + 2) % 3], p).normalize(), w = Math.acos(clamp(x.dot(y), -1, 1)); N[g[i] * 3] += f.x * w; N[g[i] * 3 + 1] += f.y * w; N[g[i] * 3 + 2] += f.z * w; }
      for (let i = 0; i < 3; i++) { const s = g[i], e = g[(i + 1) % 3], key = Math.min(s, e) * seen.size + Math.max(s, e), o = E.get(key); if (o) o.n++; else { a.subVectors(v[(i + 1) % 3], v[i]).cross(f).normalize(); E.set(key, { n: 1, s, e, x: a.x, y: a.y, z: a.z }); } }
    }
    let open = 0; for (const e of E.values()) if (e.n === 1) { open++; for (const j of [e.s, e.e]) { B[j * 3] += e.x; B[j * 3 + 1] += e.y; B[j * 3 + 2] += e.z; } }
    const S = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const j = id[i] * 3; a.set(N[j], N[j + 1], N[j + 2]).normalize(); b.set(B[j], B[j + 1], B[j + 2]); if (b.lengthSq() > 1e-6) a.multiplyScalar(.5).add(b.normalize()).normalize(); a.toArray(S, i * 3); }
    geo.setAttribute('aSmooth', new THREE.BufferAttribute(S, 3)); if (vol < 0 && open / E.size < .06) console.warn('look: 有个网格的面朝里翻着，描边会盖住它'); return geo.userData.open = open / Math.max(1, E.size);
  }

  // 每个点上"横着从这边到那边"朝哪、多长（u 从 0 到 1 走多少 u）。同一圈（v 一样）的点一起算，只有一个点的梢接着上一圈的方向
  function across(geo, unit = 1) {
    if (geo.attributes.aAcross) return; const P = geo.attributes.position, T = geo.attributes.uv, A = geo.attributes.aLock, n = P.count, S = new Float32Array(n * 3), ok = new Uint8Array(n);
    if (T) for (let i = 0; i < n; i++) {
      const u = T.getX(i), v = T.getY(i), id = A ? A.getX(i) : 0; let x = 0, y = 0, z = 0, w = 0;
      for (const d of [1, -1]) for (let j = i + d, c = 0; c < 36 && j >= 0 && j < n && Math.abs(T.getY(j) - v) < 1e-5 && (!A || A.getX(j) === id); j += d, c++) { const e = T.getX(j) - u, g = Math.exp(-e * e * 5) * e; x += g * (P.getX(j) - P.getX(i)); y += g * (P.getY(j) - P.getY(i)); z += g * (P.getZ(j) - P.getZ(i)); w += g * e; }
      if (w > 1e-4 && Math.hypot(x, y, z) / w * unit > 1e-3) { S[i * 3] = x / w; S[i * 3 + 1] = y / w; S[i * 3 + 2] = z / w; ok[i] = 1; }
    }
    const take = (i, j) => { for (let k = 0; k < 3; k++) S[i * 3 + k] = S[j * 3 + k] * .05; ok[i] = 2; }; for (let i = 1; i < n; i++) if (!ok[i] && ok[i - 1] === 1 && T.getY(i) > T.getY(i - 1)) take(i, i - 1); for (let i = n - 2; i >= 0; i--) if (!ok[i] && ok[i + 1]) { for (let k = 0; k < 3; k++) S[i * 3 + k] = S[i * 3 + 3 + k] * (ok[i + 1] === 1 ? .05 : 1); ok[i] = 2; }
    geo.setAttribute('aAcross', new THREE.BufferAttribute(S, 3));
  }
  // 花心珠子一颗颗分开量：[中心, 半径]，都在头的坐标里
  function hearts(geo, L) {
    const P = geo.attributes.position, I = geo.index, n = P.count, up = Array.from({ length: n }, (_, i) => i), find = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, box = new Map(), p = new THREE.Vector3(); if (I) for (let t = 0; t < I.count; t += 3) { const a = find(I.getX(t)); up[find(I.getX(t + 1))] = a; up[find(I.getX(t + 2))] = a; }
    if (I) for (let t = 0; t < I.count; t++) { const i = I.getX(t), k = find(i); if (!box.has(k)) box.set(k, new THREE.Box3()); box.get(k).expandByPoint(p.fromBufferAttribute(P, i).applyMatrix4(L)); }
    return [...box.values()].map(b => { const s = b.getSize(new THREE.Vector3()); return { c: b.getCenter(new THREE.Vector3()), r: Math.max(s.x, s.y, s.z) / 2, far: 0 }; });
  }
  // 每一片花瓣属于哪朵花的哪一层，写进 aLock.y（1 外层，0 里层）；far 记下这朵花多大
  function layers(geo, L, cores) {
    if (geo.attributes.aLock || !geo.attributes.uv || !cores.length) return; const P = geo.attributes.position, T = geo.attributes.uv, n = P.count, S = new Float32Array(n * 3), p = new THREE.Vector3(), runs = [];
    for (let i = 0; i < n;) { let j = i + 1; while (j < n && T.getY(j) >= T.getY(j - 1) - .3) j++; let best = null, d = 1e9; p.fromBufferAttribute(P, i).applyMatrix4(L); for (const c of cores) { const q = p.distanceTo(c.c); if (q < d) { d = q; best = c; } } let m = 0; for (let k = i; k < j; k++) m = Math.max(m, p.fromBufferAttribute(P, k).applyMatrix4(L).distanceTo(best.c)); if (m < best.r * 5) { best.far = Math.max(best.far, m); runs.push([i, j, best, m]); } i = j; }
    runs.forEach(([i, j, c, m], t) => { for (let k = i; k < j; k++) { S[k * 3] = t * .618 % 1; S[k * 3 + 1] = m > c.far * .89 ? 1 : 0; S[k * 3 + 2] = 1; } }); geo.setAttribute('aLock', new THREE.BufferAttribute(S, 3));
  }

  // 量每一束头发的最大宽度和长度（顶点按束连着排、aLock.x 不同就算下一束），高光、发丝、亮带都按真尺寸画，宽束窄束粗细才一致
  function sizes(geo, unit = 1) {
    if (geo.attributes.aSize) return; const P = geo.attributes.position, T = geo.attributes.uv, A = geo.attributes.aLock, n = P.count, S = new Float32Array(n * 2), a = new THREE.Vector3(), b = new THREE.Vector3(), N = 12; if (!T || !A) { S.fill(40); geo.setAttribute('aSize', new THREE.BufferAttribute(S, 2)); return; }
    for (let i = 0; i < n;) {
      let j = i; const id = A.getX(i); while (j < n && A.getX(j) === id) j++; const bins = Array.from({ length: N + 1 }, () => ({ n: 0, c: new THREE.Vector3(), lo: 2, hi: -1, p: new THREE.Vector3(), q: new THREE.Vector3() })); let v0 = 2, v1 = -1;
      for (let k = i; k < j; k++) { const u = T.getX(k), v = T.getY(k), o = bins[Math.round(clamp(v, 0, 1) * N)]; a.fromBufferAttribute(P, k); o.n++; o.c.add(a); if (u < o.lo) { o.lo = u; o.p.copy(a); } if (u > o.hi) { o.hi = u; o.q.copy(a); } v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const L = bins.filter(o => o.n); let w = 0, l = 0; L.forEach((o, k) => { o.c.multiplyScalar(1 / o.n); if (o.hi - o.lo > .4) w = Math.max(w, o.p.distanceTo(o.q) / (o.hi - o.lo)); if (k) l += o.c.distanceTo(L[k - 1].c); });
      for (let k = i; k < j; k++) { S[k * 2] = w * unit || 12; S[k * 2 + 1] = l * unit / Math.max(.1, v1 - v0) || 100; } i = j;
    }
    geo.setAttribute('aSize', new THREE.BufferAttribute(S, 2));
  }

  // ———————————————————————————— 穿上、换光、脱下 ————————————————————————————
  // 每一种部位：用哪个材质、描边、先后。先衣服和它上面的头发影子，再皮肤、皮肤上的影子，再眼睛，再头发，再透出来的眉睫，最后配件
  const KINDS = {
    weave: { m: weave, at: -2, edge: { wide: .55, back: 7 } }, mane: { m: mane, at: 7, edge: { wide: .6, back: 5 } }, palm: { m: palm, at: 0, edge: { wide: .42, back: 1.5 } },
    cloth: { m: cloth, at: -2, line: { color: K.clothLine } },
    skin: { m: skin, at: 0, line: { color: K.skinLine, wide: .9, back: 2, mode: 'SKIN' } }, eyeWhite: { m: eyeWhite, at: 2 }, iris: { m: iris, at: 3 }, glint: { m: flat, o: { mid: '#FFFFFF', glow: 1 }, at: 4 },
    mouthIn: { m: flat, o: { mid: PALETTE.mouthIn }, at: 4 }, mouthLine: { m: flat, o: { mid: K.skinLine }, at: 5 }, lid: { m: flat, o: { mid: PALETTE.lidLine }, at: 5 },
    brow: { m: flat, o: { mid: K.brow }, at: 5, through: .72 }, lash: { m: flat, o: { mid: K.lash, inner: PALETTE.lashIn, outer: PALETTE.lashOut }, at: 6, through: .66 },
    hair: { m: hair, at: 7, line: { color: '#A5431E', tip: '#B5521F', wide: .42, back: .6, mode: 'HAIR' }, outer: { color: '#7A2A14', wide: 1.15, back: 26, mode: 'HAIR' } },
    petal: { m: petal, at: 9, line: { color: K.hairLine, wide: .8 }, outer: { color: K.hairLine, wide: 1.45, back: 12 } }, core: { m: core, at: 9, line: { color: K.hairLine, wide: .8 } }, satin: { m: satin, at: 9, line: { color: K.blackD } }, cream: { m: cream, at: 9, line: { color: K.clothLine, wide: .8 } },
    gold: { m: gold, at: 9, line: { color: mixHex(K.goldD, K.hairLine, .55), wide: .62 } }, tassel: { m: tassel, at: 9, line: { color: mixHex(K.goldD, K.hairLine, .4), wide: .75 } },
  };
  // 网格自己的坐标 → 头的坐标。带骨骼的按绑定时的样子算，跟她现在摆什么姿势无关
  function frameOf(m, head, inv) { if (m.isSkinnedMesh) { const rel = new THREE.Matrix4(); for (let o = head; o; o = o.parent) { const i = m.skeleton.bones.indexOf(o); if (i >= 0) return rel.invert().multiply(m.skeleton.boneInverses[i]).multiply(m.bindMatrix); o.updateMatrix(); rel.premultiply(o.matrix); } } return inv.clone().multiply(m.matrixWorld); }
  // 从 VRM 文件里读回来的：自带的属性换回这里的名字，贴图从原来的材质上接过来
  function adopt(m) { const g = m.geometry, A = g.attributes, D = m.userData; for (const [a, b] of [['_lock', 'aLock'], ['_smooth', 'aSmooth']]) if (A[a]) { g.setAttribute(b, A[a]); g.deleteAttribute(a); } if (D.open !== undefined) g.userData.open = D.open; const old = Array.isArray(m.material) ? m.material[0] : m.material; if (D.atlas && !D.map && old?.map) D.map = old.map; if (D.set && !D.tex && old?.map) { D.tex = { map: old.map, normal: old.normalMap, ao: old.shadingShiftTexture }; for (const t of Object.values(D.tex)) if (t) t.anisotropy = 8; const { normal: b, ao: s } = D.tex; if (b) b.format = THREE.RGFormat; if (s) { s.format = THREE.RedFormat; s.colorSpace = THREE.NoColorSpace; } } }      // 法线只存两个数、遮挡只存一个数：显存省一百兆，画面不变
  function undress(root) { const L = []; root.traverse(o => o.userData.lookExtra && L.push(o)); L.forEach(o => o.removeFromParent()); const s = root.userData.look; if (s) { s.materials.forEach(m => m.dispose()); delete root.userData.look; } }
  function dress(root, opt = {}) {
    const { head = root, line: lw = 1, outer = true, shadow = true, through = 1, order = -40 } = opt, keep = root.userData.look?.rig; undress(root); head.updateWorldMatrix(true, true); root.updateWorldMatrix(true, true);
    const R = keep ?? rig(head), inv = head.matrixWorld.clone().invert(), list = [], cache = new Map(), materials = []; R.uHead.value = head.matrixWorld; root.traverse(o => o.isMesh && list.push(o)); list.forEach(adopt);
    const cores = []; for (const m of list) { if (m.userData.kind === 'core' && !m.isInstancedMesh) cores.push(...hearts(m.geometry, frameOf(m, head, inv))); }
    for (const m of list) { const k = m.userData.kind; if (k === 'petal') layers(m.geometry, frameOf(m, head, inv), cores); if (k === 'petal') across(m.geometry, Math.cbrt(Math.abs(frameOf(m, head, inv).determinant()))); }
    const bloom = cores.find(c => c.c.y > 100 && c.far); R.uBloom.value.set(0, 0, 0, 0); if (bloom) { const f = new THREE.Vector3(...B.flower.n).normalize().multiplyScalar(-20).add(bloom.c); R.uBloom.value.set(f.x, f.y, f.z, bloom.far); }
    root.traverse(o => { const k = o.userData.mark; if (k?.nose?.tip && k?.mouth?.mid) R.uMark.value.set(k.nose.tip[1], k.mouth.mid[1]); if (k?.lid) R.uLid.value = lidRow(k.lid); });
    R.uLids.from = list.find(m => m.userData.kind === 'skin' && m.morphTargetDictionary?.blink !== undefined);      // 眼睛睁几成看脸皮这块网格上的表情（眼珠那几块上不全）
    R.tFace.value = faceMap(list.filter(m => m.userData.kind === 'mane' && m.userData.tips).map(m => [m.geometry, frameOf(m, head, inv)]));      // 刘海投在脸上的影子
    const eyes = [1, -1].map((s, i) => { const b = [1e9, 1e9, -1e9, -1e9], p = new THREE.Vector3(); for (const m of list) if (m.userData.kind === 'iris') { const P = m.geometry.attributes.position, L = frameOf(m, head, inv); for (let i = 0; i < P.count; i++) { p.fromBufferAttribute(P, i).applyMatrix4(L); if (p.x * s > 0) { b[0] = Math.min(b[0], p.x); b[1] = Math.min(b[1], p.y); b[2] = Math.max(b[2], p.x); b[3] = Math.max(b[3], p.y); } } } return b[2] > b[0] ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) / 2, (b[3] - b[1]) / 2] : EYE0[i]; });
    const get = (tag, L, f) => { const k = tag + L.elements.map(v => v.toFixed(4)).join(); if (!cache.has(k)) { const m = f(L); cache.set(k, m); materials.push(m); } return cache.get(k); };
    const extra = (m, mat, at) => { const o = m.isSkinnedMesh ? new THREE.SkinnedMesh(m.geometry, mat) : m.isInstancedMesh ? new THREE.InstancedMesh(m.geometry, mat, m.count) : new THREE.Mesh(m.geometry, mat); if (m.isInstancedMesh) o.instanceMatrix = m.instanceMatrix; if (m.isSkinnedMesh) o.bind(m.skeleton, m.bindMatrix); if (m.morphTargetInfluences) { o.morphTargetInfluences = m.morphTargetInfluences; o.morphTargetDictionary = m.morphTargetDictionary; } o.userData.lookExtra = true; o.renderOrder = order + at; o.frustumCulled = m.frustumCulled; o.raycast = () => {}; m.add(o); return o; };
    const hasCloth = list.some(m => !KINDS[m.userData.kind] || m.userData.kind === 'cloth');
    for (const m of list) { const D = m.userData, X = KINDS[D.kind]; if (!X?.edge) continue; const L = frameOf(m, head, inv), sheet = hull(m.geometry) > .06, tag = D.kind + D.tex?.map?.uuid + sheet; m.material = get(tag, L, local => X.m(R, { ...D.tex, tips: D.tips, strands: D.strands, legs: D.legs, chair: D.kind === 'mane' && (D.strands ? 1 : 2), local, side: D.kind === 'palm' ? THREE.FrontSide : THREE.DoubleSide }));  m.renderOrder = order + X.at; if (lw && X.edge.wide) extra(m, get('edge' + tag, L, local => edging(R, { ...X.edge, wide: X.edge.wide * lw, map: D.tex?.map, tips: D.tips, legs: D.legs, chair: D.kind === 'mane' && (D.strands ? 1 : 2), local, side: THREE.BackSide })), X.at); }
    for (const m of list) {
      if (KINDS[m.userData.kind]?.edge) continue; const D = m.userData, kind = KINDS[D.kind] ? D.kind : 'cloth', X = KINDS[kind], L = frameOf(m, head, inv), open = hull(m.geometry), sheet = open > .06, own = {}; for (const k of ['color', 'shade', 'deep', 'hi']) if (D[k]) own[k] = D[k]; if (own.color && !own.shade) { own.shade = mixHex(own.color, K.hairLine, .3); own.deep ??= mixHex(own.color, K.hairLine, .55); }
      const map = ['cloth', 'satin', 'cream', 'skin'].includes(kind) ? D.map : null, atlas = !!(map && m.geometry.attributes.uv1), tag = kind + JSON.stringify(own) + sheet + (map?.uuid ?? '') + atlas, two = sheet && kind !== 'skin';
      m.material = get(tag, L, local => X.m(R, { ...X.o, ...own, ...(map && { map, atlas }), local, ...(kind === 'iris' && { eyes }), ...(sheet && { side: THREE.DoubleSide }) })); m.renderOrder = order + X.at;
      if (X.line && lw && D.line !== false) { const LO = { ...X.line, ...(typeof D.line === 'string' && { color: D.line }), wide: (X.line.wide ?? 1) * lw * (D.lineWide ?? 1) }; extra(m, get('line' + tag + LO.color + LO.wide, L, local => line(R, { ...LO, local, side: two ? THREE.DoubleSide : THREE.BackSide, ...(two && { back: 1.4, mode: LO.mode || 'SHEET' }) })), X.at); }
      if (X.outer && lw && outer) extra(m, get('outer' + tag, L, local => line(R, { ...X.outer, wide: X.outer.wide * lw, local, side: two ? THREE.DoubleSide : THREE.BackSide })), X.at);
      if (X.through && through) extra(m, get('through' + tag, L, local => flat(R, { ...X.o, local, through: X.through * through })), 8);
      if (kind === 'hair' && shadow) { if (hasCloth) { extra(m, get('drapeSoft', L, local => hairShadow(R, { local, onCloth: true, faint: true })), -1.1); extra(m, get('drape', L, local => hairShadow(R, { local, onCloth: true })), -1); } extra(m, get('fringe', L, local => hairShadow(R, { local, warm: true })), .9); extra(m, get('shadow', L, local => hairShadow(R, { local })), 1); }
      if (shadow && D.drop !== false && ['petal', 'satin'].includes(kind) && !m.isInstancedMesh) { m.geometry.boundingBox ?? m.geometry.computeBoundingBox(); const y = m.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(L).y, onHair = y > 40; if (onHair ? kind === 'petal' : hasCloth) extra(m, get('drop' + onHair, L, local => dropShadow(R, { local, onHair })), onHair ? 7.5 : -1); }
    }
    root.userData.look = { rig: R, materials }; return root.userData.look;
  }
  function setLight(root, { dir, color, sky, ground, rim, rimDir, rimWide, side, post } = {}) {
    const R = root.userData.look?.rig ?? root, to = (u, d) => (d.isVector3 ? u.value.copy(d) : u.value.set(...d)).normalize(); if (dir) to(R.uSun, dir);
    if (dir || rimDir) { to(R.uRimDir, rimDir ?? dir); R.uRimW.value = rimWide ?? 1; } if (rim || color) R.uRim.value.set(rim ?? color);
    if (post !== undefined) R.uPost.value = post; if (side !== undefined) R.uSide.value = side; if (color) R.uKey.value.set(color); if (sky) R.uSky.value.set(sky); if (ground) R.uGround.value.set(ground);
  }
  const azimuth = (deg, up = 34) => { const a = deg * Math.PI / 180, e = up * Math.PI / 180; return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)); };
  // 白天办公室：窗在左前方，暖白的光，暗部吃一点天光，边缘光就是窗光。夜里：右前方一盏暖灯，窗外冷光从左后方打边，暗部偏紫
  const PRESETS = {
    day: { dir: azimuth(-36, 34), color: '#FFFDFA', sky: '#F4EEF2', ground: '#FAEDE8', rim: '#FFFDF6', bg: '#EEE8E1' },
    night: { dir: azimuth(46, 26), color: '#CFACA9', sky: '#7E7AB8', ground: '#977C9C', rim: '#B9CCFF', rimDir: azimuth(-128, 24), rimWide: 3.2, bg: '#23253C' },
  };
  function preset(root, name = 'day') { const p = PRESETS[name] ?? PRESETS.day; setLight(root, p); return p; }
  return { PALETTE, dress, undress, setLight, azimuth, PRESETS, preset, rig };
})();

const sleeve_ = (() => {
  const { Quaternion, Vector3 } = THREE;
  // 泡泡袖弯肘：肘弯那一团布交给 elbow 辅助骨（转八成，往肘尖外面稍稍鼓一点），袖口那圈荷叶边交给 cuff 辅助骨（留在小臂上，弯得越多越往手腕那头让，朝里那侧让得多）。
  // 肘窝里的布另有两根：tuck 跟着 elbow 走，crook 跟着上臂走，弯得越多越往肘尖那边收，小臂压进来的时候两块布才不会互相穿过去。
  // 骨头在 rig.js 里加（elbow、cuff、tuck、crook 各左右，权重是 arm 的 puff）。每帧调一次 sleeves(vrm)，放在 wings(vrm) 后面；没有这几根骨头的模型什么也不做
  const SLEEVE = { half: .82, out: 3, fat: -.05, slide: 13, tilt: .3, tuck: 26, crook: 30 };      // 转几成；弯到底往外推多少（0.888 毫米）、往四周撑圆几成、荷叶边往下让多少；荷叶边朝里歪多少（弧度）；肘窝里那半边布收多少：跟肘的、跟上臂的
  const sleeveOf = new WeakMap(), ax = new Vector3(), v0 = new Vector3(), v1 = new Vector3(), dir = new Vector3(), out = new Vector3(), S = new Quaternion(), I = new Quaternion(), q = new Quaternion();
  function sleeves(vrm) {
    let L = sleeveOf.get(vrm); if (!L) { L = []; for (const [s, k] of [['left', 1], ['right', -1]]) { const n = b => vrm.scene.getObjectByName(b + (k > 0 ? 'L' : 'R')), e = n('elbow'), c = n('cuff'), low = vrm.humanoid.getRawBoneNode(s + 'LowerArm'), nor = vrm.humanoid.getNormalizedBoneNode(s + 'LowerArm'); if (e && c && low?.userData.design) L.push({ e, c, t: n('tuck'), w: n('crook'), nor, k, u: low.position.length() / 247, D: new Quaternion().fromArray(low.userData.design), pe: e.position.clone(), pc: c.position.clone(), rc: c.quaternion.clone(), pw: n('crook')?.position.clone() }); } sleeveOf.set(vrm, L); }
    for (const { e, c, t, w: W, nor, k, u, D, pe, pc, rc, pw } of L) {
      ax.set(k, 0, 0); v0.copy(ax).applyQuaternion(D); v1.copy(ax).applyQuaternion(nor.quaternion); S.setFromUnitVectors(v0, v1);
      e.quaternion.slerpQuaternions(I, S, SLEEVE.half).multiply(D);
      const b = Math.sqrt(Math.max(0, (1 - ax.dot(v1)) / 2));      // sin(弯的角度的一半)：伸直 0，弯成直角 .71，折到底 1
      dir.copy(ax).sub(v1); if (dir.lengthSq() > 1e-6) dir.normalize(); e.position.copy(pe).addScaledVector(dir, SLEEVE.out * u * b * b); const w = 1 + SLEEVE.fat * b * b; e.scale.set(1, w, w);
      const far = Math.max(0, b - .25) / .75, k2 = far * far * (3 - 2 * far);
      if (t) { out.copy(ax).applyQuaternion(e.quaternion); out.multiplyScalar(-out.dot(ax)).add(ax); if (out.lengthSq() > 1e-6) out.normalize(); t.quaternion.copy(e.quaternion); t.scale.copy(e.scale); t.position.copy(e.position).addScaledVector(out, SLEEVE.tuck * u * k2); }
      if (W) { out.copy(ax).multiplyScalar(ax.dot(v1)).sub(v1); if (out.lengthSq() > 1e-6) out.normalize(); W.position.copy(pw).addScaledVector(out, SLEEVE.crook * u * k2); }
      c.position.copy(pc); c.position.x += k * SLEEVE.slide * u * b * b; dir.crossVectors(v1, ax); if (dir.lengthSq() > 1e-6) { dir.normalize().applyQuaternion(q.copy(nor.quaternion).invert()); c.quaternion.setFromAxisAngle(dir, SLEEVE.tilt * b * b).multiply(rc); } else c.quaternion.copy(rc);
    }
  }
  return { sleeves };
})();

const live = (() => {
  const { sleeves } = sleeve_; const { MathUtils, Matrix4, Quaternion, Vector3, Euler } = THREE, { dress } = look;
  // 用的时候要的几样：穿上上色、坐下站起来、手型。跟 three-vrm 读出来的 vrm 一起用。
  //   wear(vrm, opt)            刚读进来时调一次：换上我们的上色，手指放松
  //   sit(vrm, k)               k 从 0 到 1：裙子换成坐着的样子，背后的长发往椅背两边让开；坐着时铺在腿上的裙子不再乱晃（不然会被大腿顶开）
  //   hand(vrm, side, name, k)  手型：relax flat type point hold open fold pinch（捏着一张纸、一部手机）pen（捏着笔）cup（环住杯子）。k 小于 1 就只往那边靠一点，每帧调一次就是慢慢变过去
  function wear(vrm, opt = {}) { const look = dress(vrm.scene, { head: vrm.scene.getObjectByName('headFrame'), ...opt }); relax(vrm); return look; }

  // 每帧调一次（vrm.update 之前）：背后的长发垂在原处（坐着就搭在椅子上），不跟着她前倾、点头、仰头整片甩，不然会扎进裙子、椅背。头发根照样跟着脖子走，越往下越留在原处
  const pts = Array.from({ length: 16 }, () => new Vector3()), dirs = Array.from({ length: 16 }, () => new Quaternion());
  const SEATED_HIP = .58, rest = new Vector3(), chains = new WeakMap(), hq = new Quaternion(), nq = new Quaternion(), up = new Quaternion(), abs = new Quaternion(), tmpQ = new Quaternion(), hp = new Vector3(), cur = new Vector3(), off = new Vector3(), d0 = new Vector3(), d1 = new Vector3(), tmpV = new Vector3(), cut = new Matrix4(), FALL = [1, .74, .48, .26, .1, 0], TWIST = [.6, .3, .1, 0];
  function draped(vrm) { // 每条链子坐着时各点在哪（髋的坐标系）、每节朝哪
    let L = chains.get(vrm); if (L) return L; L = []; const hips = vrm.humanoid.getRawBoneNode('hips'), by = new Map(); for (const j of vrm.springBoneManager?.joints ?? []) by.set(j.bone, j);
    vrm.scene.traverse(b => { if (!/^back[LR]\d_0$/.test(b.name)) return; const bones = [b]; for (let c = b; (c = c.children.find(x => /^back/.test(x.name)));) bones.push(c); const S = [new Vector3()]; for (let p = b; p && p !== hips; p = p.parent) S[0].add(p.position); const U = [], u = new Quaternion(); for (let i = 0; i < bones.length - 1; i++) { if (bones[i].userData.sit) u.multiply(new Quaternion().fromArray(bones[i].userData.sit)); U.push(u.clone()); S.push(S[i].clone().add(bones[i + 1].position.clone().applyQuaternion(u))); } const S0 = [S[0].clone()]; for (let i = 0; i < bones.length - 1; i++) S0.push(S0[i].clone().add(bones[i + 1].position)); L.push({ bones, S, U, S0, joints: bones.map(x => by.get(x)), s: b.name[4] === 'L' ? 1 : -1, rank: RANK[+b.name[5]] ?? .5 }); }); chains.set(vrm, L); return L;
  }
  // 裙子的挡罩：长发荡过来时贴着裙子外面滑，不从裙摆里穿过去。读进来以后量一次裙子每个高度、每个方向撑开多远（站着、坐着各一份），坐下、站起来时两份之间按 k 变。
  // 每一节只挡到"原来离裙子多远"为止（最多 want），所以静下来的样子一点不变
  const GOWN = { n: 24, rows: 21, step: .036, want: .05 }, gowns = new WeakMap(), gv = new Vector3(), ID = new Matrix4(), SKIRT = /^(skirt|hips|spine|(left|right)(Upper|Lower)Leg)/;
  // 胳膊：侧面垂下来的长发永远留在胳膊后头，转身、走路甩起来也不会盖到小臂和手前面。arms() 每帧量一次肩、肘、腕、指尖在哪；THICK 是各处袖子加头发要让出多厚（米）
  const THICK = [.028, .058, .066, .05], ease = MathUtils.smoothstep, behindArm = (A, s, p, gap = 0, base) => {      // 这个高度上胳膊最靠后到哪；头发在它外侧又比它靠前，就要退多少。base 是这一节本来的前后位置：挡板每帧都推，给了它才会停在"该退的那么多"，不然总要推到底
    let z = 9, x = 0, d = 0; for (let i = 0; i < 3; i++) { const a = A[i], b = A[i + 1], dy = b.y - a.y; let t0 = 0, t1 = 1; if (Math.abs(dy) < 1e-4) { if (Math.abs(a.y - p.y) > .035) continue; } else { t0 = (p.y + .035 - a.y) / dy; t1 = (p.y - .035 - a.y) / dy; if (t0 > t1) [t0, t1] = [t1, t0]; if (t1 < 0 || t0 > 1) continue; t0 = Math.max(0, t0); t1 = Math.min(1, t1); } for (const t of [t0, t1]) { const q = a.z + (b.z - a.z) * t, w = THICK[i] + (THICK[i + 1] - THICK[i]) * t + gap * (i ? 1 : t * t); if (q - w < z) { z = q - w; x = a.x + (b.x - a.x) * t; d = 1; } } }
    if (!d) { const e = A[3], g = e.y - .035 - p.y; if (g < 0 || g > .16) return 0; z = e.z - THICK[3] - gap + g * .8; x = e.x; } const e = ease(p.x * s - x * s, -.1, -.03), w = Math.max(0, p.z - z) * e; return base === undefined ? w : Math.min(w, p.z - base + Math.max(0, base - z) * e); };
  // 往后让的时候五股一起让，里面的少让一点：只推最外面那股，它会钻到里面一股的后头，整片头发就翻了面
  const share = rank => .1 + .9 * rank * (.4 + .6 * rank), inner = rank => .14 * (1 - rank), deepAt = (c, i, k) => c.S0[i].z + (c.S[i].z - c.S0[i].z) * k, order = new WeakMap();
  // 每一股自己算：胳膊要它退多少，外面那股退了多少（坐垫以下，里面的不能落在外面的前头）。目标不能停在挡板里面：每帧哪怕只推它两毫米，整条都会跟着翘出去二十多厘米
  function yieldTo(o, chains, k) {
    let L = order.get(chains); if (!L) order.set(chains, L = [1, -1].map(s => chains.filter(c => c.s === s).sort((a, b) => b.rank - a.rank)));
    for (const side of L) for (let q = 0; q < side.length; q++) { const c = side[q], n = c.S0.length, w = c.lean ??= new Float32Array(n), A = c.rank > .5 && o.arm[c.s > 0 ? 'L' : 'R'], one = side[0], out = side[q - 1];
      for (let i = 0; i < n; i++) w[i] = A ? behindArm(A, c.s, cw.lerpVectors(c.S0[i], c.S[i], k), inner(c.rank)) : 0; for (let i = 1; i < n; i++) w[i] = Math.max(w[i], w[i - 1] * .7); for (let i = n - 2; i >= 0; i--) w[i] = Math.max(w[i], w[i + 1] * .5);
      if (out) for (let i = 0; i < n; i++) w[i] = Math.max(w[i], one.lean[i] * share(c.rank), (out.lean[i] - Math.max(0, deepAt(out, i, k) - deepAt(c, i, k)) * .45) * (1 - k * (1 - ease(-c.S[i].y, .3, .42)))); }
  }
  // 椅子：扶手和坐垫那么高的地方，长发要从扶手外侧垂下去，不能横穿过去。椅子还在身后往前推、正往后滑的时候都得让（open = 1）；坐稳了，头发本来就在扶手后头，慢慢松开。
  // 长度是米，都照椅子自己的坐标（原点在坐垫中心正下方的地面，x 已经翻到左边）。top 扶手面多高，out 让到离中线多远，fan 外面几股再多让一点
  const SEAT_ = { top: .694, gap: .03, rear: [-.2, -.16], front: [.55, .25], out: .37, fan: .07, most: .035, sag: [.35, .3, .2, .1, 0], on: 8, off: 1.7 };
  const must = (o, x, z) => o.on * (1 - ease(z, SEAT_.front[1] - .05 * o.open, SEAT_.front[0] - .23 * o.open)) * Math.max(ease(z, SEAT_.rear[0], SEAT_.rear[1]), ease(o.open, 0, 1)) * ease(x, -.5, -.22);
  const besideSeat = (o, rank, p) => { const y = SEAT_.top + SEAT_.gap, w = SEAT_.out + SEAT_.fan * rank - p.x; return w <= 0 || p.y > y + .05 ? 0 : w * (1 - ease(p.y, y - .02, y + .05)) * must(o, p.x, p.z); };      // 最后一道：已经压在扶手上的，往外推多少
  // 椅背：她一下子坐直、扭身的时候，头发根一动，中段会甩过头扎进椅背（断口像一排楔子）。坐稳了才管；只拦甩过头的部分：不许比这一节该在的地方更靠后 SPARE，本来搭在椅背外侧的不许往里钻。
  // 静下来的样子一点不变（目标不会停在挡板里）。尺寸照 seat.js 的椅背：米，椅子自己的坐标
  const REAR = { half: .255, low: .46, high: 1.2, deep: .13, pad: .045, spare: .004, most: .035 }, rearZ = y => { const h = y - .48; return -.213 - .15831 * h + .018 * Math.exp(-(((h - .19) / .13) ** 2)); };
  // 椅子从身后靠过来、她往后靠的时候：这一节该在的地方要是落进了椅背，先挪到椅背前面。S1 是坐稳时本来的位置，那儿本来贴多近就许贴多近
  function ahead(seat, S1, k, T) {
    if (!seat.rear) return; const deep = p => { cv.copy(p).applyMatrix4(seat.from); if (cv.y < REAR.low || cv.y > REAR.high) return 0; const e = ease(Math.abs(cv.x), REAR.half + .03, REAR.half - .02), d = rearZ(cv.y) + REAR.pad * (1 - k) + .01 - cv.z; return d > 0 && d < REAR.deep + REAR.pad ? d * e : 0; };
    const d = deep(T) - deep(S1) * k; if (d > 0) T.z += d * seat.rear;
  }
  function offBack(o, s, goal, p, out) {      // p 世界坐标；goal 这一节该在哪（髋的坐标系）。返回往外推多少，方向写进 out
    if (!o.seat.rear || !goal) return 0; cv.copy(p).applyMatrix4(o.seat.inv); if (cv.y < REAR.low || cv.y > REAR.high || Math.abs(cv.x) > REAR.half + .02) return 0; const d = rearZ(cv.y) + REAR.pad - cv.z; if (d <= 0 || d > REAR.deep + REAR.pad) return 0; gv.copy(p).sub(o.p).applyQuaternion(o.q);
    const gx = goal.x * s, side = ease(gx, REAR.half - .03, REAR.half + .01), a = Math.min(d, goal.z - REAR.spare - gv.z) * (1 - side), b = (Math.min(REAR.half, gx - REAR.spare) - gv.x * s) * side; if (a <= 0 && b <= 0) return 0; out.set(Math.max(0, b) * s, 0, Math.max(0, a)); const l = out.length(); out.multiplyScalar(1 / l).applyQuaternion(tmpQ.copy(o.q).invert()); return Math.min(REAR.most, l);
  }
  const RANK = [0, .27, .52, .77, 1], cv = new Vector3(), cw = new Vector3();
  // 五股一起甩：转椅子、坐下那一两秒，每一股甩的幅度不一样，夹在中间的大片里层就被扯成一张塑料布。每一股最多比这五股的平均多甩、少甩 TOGETHER 这么多（米；从肩到梢，站着和坐着各一份）。
  // 弯也封顶：一节跟上一节之间最多拐 CURVE 度，静下来本来就更弯的照原样；甩起来再放宽 SLACK 度。不然整条弯都压在一个骨节上，硬折成九十度
  const TOGETHER = { stand: [.03, .05], sit: [.008, .02] }, CURVE = { goal: 30 * Math.PI / 180, slack: 18 * Math.PI / 180 }, ea = new Vector3(), eb = new Vector3(), ec = new Vector3(), ce = new Vector3();
  const loose = (k, t) => { const a = TOGETHER.stand, b = TOGETHER.sit; return (a[0] + (a[1] - a[0]) * t) * (1 - k) + (b[0] + (b[1] - b[0]) * t) * k; };
  const angle = (a, b) => Math.acos(MathUtils.clamp(a.dot(b), -1, 1));
  function turnBy(a, b, lim) { const t = angle(a, b); if (t <= lim) return false; ec.crossVectors(a, b); const l = ec.length(); if (l < 1e-6) return false; ec.multiplyScalar(1 / l); b.crossVectors(ec, a).multiplyScalar(Math.sin(lim)).addScaledVector(a, Math.cos(lim)); return true; }      // b 转到离 a 只有 lim 那么远（都是单位长）
  // 一条链子各节该朝哪：拐得太急的地方，多出来的匀给前后两节（整条最后走到的地方基本不变，不会因此往外撇）。贴着脖子的头一节不动，第二节少动
  const PLAN = Array.from({ length: 16 }, () => new Vector3()), PRE = Array.from({ length: 16 }, () => new Quaternion());
  function round(W, n, lim) {
    for (let q = 0; q < 5; q++) { let bad = 0; for (let i = 1; i < n; i++) { const a = W[i - 1], b = W[i], e = angle(a, b) - lim[i]; if (e <= 1e-3) continue; bad++; const w = i < 2 ? 0 : i < 3 ? .3 : .5; ec.crossVectors(a, b); const l = ec.length(); if (l < 1e-6) continue; ec.multiplyScalar(1 / l); a.applyAxisAngle(ec, e * w); b.applyAxisAngle(ec, -e * (1 - w)); } if (!bad) return; }
  }
  function bunch(o, one, j, i, e, last) {
    const s = one.s > 0 ? 0 : 1, t = e / last; return [
      { colliderMatrix: ID, shape: { calculateCollision(_, p, r, out) { const g = one.goal?.[e], m = o.sway?.[s][e]; if (!g || !m) return 1; ea.copy(p).sub(o.p).applyQuaternion(o.q).sub(g).sub(m); const l = ea.length(), c = loose(o.k, t); if (l <= c) return 1; out.copy(ea).multiplyScalar(-1 / l).applyQuaternion(tmpQ.copy(o.q).invert()); return c - l; } } },
      { colliderMatrix: ID, shape: { calculateCollision(_, p, r, out) { const lim = one.bend?.[i]; if (!lim) return 1; eb.setFromMatrixPosition(j.bone.matrixWorld); ea.setFromMatrixPosition(j.bone.parent.matrixWorld); ea.subVectors(eb, ea).normalize(); out.copy(p).sub(eb); const l = out.length(); cw.copy(out).multiplyScalar(1 / l); if (!turnBy(ea, cw, lim + CURVE.slack)) return 1; out.negate().addScaledVector(cw, l); const d = out.length(); out.multiplyScalar(1 / Math.max(d, 1e-6)); return -d; } } }];
  }
  // 每帧量一次：五股平均甩开了多少（离各自该在的地方）。给个上限，越靠上越小：背上那一大片不会鼓成一个壳
  const SWAY = { top: .03, end: .50, pow: 1.5 };
  function swing(o, chains) {
    o.sway ??= [0, 1].map(() => Array.from({ length: 16 }, () => new Vector3())); for (const s of [0, 1]) { const L = chains.filter(c => (c.s > 0 ? 0 : 1) === s), n = L[0]?.S0.length ?? 0; for (let e = 1; e < n; e++) { const m = o.sway[s][e].set(0, 0, 0); let w = 0; for (const c of L) { const j = c.joints[e - 1], g = c.goal?.[e]; if (!j || !g) continue; m.add(ea.copy(j._currentTail).sub(o.p).applyQuaternion(o.q).sub(g)); w++; } if (w) m.multiplyScalar(1 / w).clampLength(0, SWAY.top + (SWAY.end - SWAY.top) * Math.pow(e / (n - 1), SWAY.pow)); } }
  }
  // hero-model.js 每帧告诉一声：chair 是椅子那个物体；still 是坐稳了（打字、转椅子、往前靠都算，头发就照坐着的样子，不用让扶手）；open 是刚要站起来，趁椅子没动先让开
  function furniture(vrm, { chair, open = 0, still = false, dt = 1 / 60 } = {}) { Object.assign(vrm.scene.userData, { chair: chair ?? null, open, still, dt }); }
  function gown(vrm, chains) {
    let o = gowns.get(vrm); if (o !== undefined) return o; let m = null; vrm.scene.traverse(x => { if (!m && x.isSkinnedMesh && x.name === 'dress' && x.geometry.attributes.skinIndex) m = x; }); if (!m) { gowns.set(vrm, null); return null; }
    const { n, rows, step, want } = GOWN, G = m.geometry, P = G.attributes.position, I = G.attributes.skinIndex, W = G.attributes.skinWeight, D = G.morphAttributes.position?.[m.morphTargetDictionary?.sit], B = m.skeleton.bones, ok = B.map(b => SKIRT.test(b.name)), h = tmpV.setFromMatrixPosition(cut.copy(m.skeleton.boneInverses[B.findIndex(b => b.name === 'hips')]).invert()).clone(), R = [new Float32Array(n * rows), new Float32Array(n * rows)], lo = new Float32Array(rows).fill(9), hi = new Float32Array(rows).fill(-9), V = [];
    for (let i = 0; i < P.count; i++) { let w = 0; for (let k = 0; k < 4; k++) if (ok[I.getComponent(i, k)]) w += W.getComponent(i, k); if (w < .6) continue; const p = [P.getX(i) - h.x, P.getY(i) - h.y, P.getZ(i) - h.z], q = D ? [p[0] + D.getX(i), p[1] + D.getY(i), p[2] + D.getZ(i)] : p; V.push([p, q]); const r = Math.round(-p[1] / step); if (r >= 0 && r < rows) { lo[r] = Math.min(lo[r], p[2]); hi[r] = Math.max(hi[r], p[2]); } }
    const mid = Array.from(lo, (a, r) => (a + hi[r]) / 2); for (const pq of V) pq.forEach((p, s) => { const r = Math.round(-p[1] / step); if (r < 0 || r >= rows) return; const x = p[0], z = p[2] - mid[r], a = ((Math.round(Math.atan2(x, z) / Math.PI * n / 2) % n) + n) % n, d = Math.hypot(x, z); if (d > R[s][r * n + a]) R[s][r * n + a] = d; });
    for (const T of R) { for (let r = 1; r < rows; r++) for (let a = 0; a < n; a++) if (!T[r * n + a]) T[r * n + a] = T[(r - 1) * n + a]; const C = T.slice(); for (let r = 0; r < rows; r++) for (let a = 0; a < n; a++) T[r * n + a] = C[r * n + a] * .5 + (C[r * n + (a + 1) % n] + C[r * n + (a + n - 1) % n]) * .25; }
    const at = (T, x, y, z) => { const v = Math.min(rows - 1.001, -y / step); if (v < 0) return [-9, 1, 0]; const r = Math.floor(v), f = v - r, c = mid[r] * (1 - f) + mid[r + 1] * f, d = Math.hypot(x, z - c), u = Math.atan2(x, z - c) / Math.PI * n / 2 + n, a = Math.floor(u), g = u - a, L = q => T[q * n + a % n] * (1 - g) + T[q * n + (a + 1) % n] * g; return [L(r) * (1 - f) + L(r + 1) * f, d, c]; };
    o = { q: new Quaternion(), p: new Vector3(), k: 0, arm: { L: null, R: null }, seat: { inv: new Matrix4(), on: 0, open: 0, side: new Vector3(), from: new Matrix4(), way: new Vector3() } }; const room = (T, s) => { const [r, d] = at(T, s.x, s.y, s.z); return Math.min(want, d - r - .003); };
    for (const one of chains) { const { S, S0, joints, s, rank } = one, next = chains.filter(c => c.s === s && c.rank > rank).sort((a, b) => a.rank - b.rank)[0]; joints.forEach((j, i) => { if (!j) return; const e = Math.min(i + 1, S0.length - 1), m0 = room(R[0], S0[e]), m1 = room(R[1], S[e]), L = [];
      if (i) L.push(...bunch(o, one, j, i, e, S0.length - 1));
      if (i && next?.joints[i]) { const n = next.joints[i], keep = Math.max(0, next.S0[e].z - S0[e].z) * .45, keep1 = (next.S[e].z - S[e].z) * (next.S[e].z > S[e].z ? .5 : 1.5) - .004; L.push({ colliderMatrix: ID, shape: { calculateCollision(_, p, r, out) { const z = gv.copy(n._currentTail).sub(o.p).applyQuaternion(o.q).z, w = Math.min(SEAT_.most, gv.copy(p).sub(o.p).applyQuaternion(o.q).z - z + keep + (keep1 - keep) * o.k) * (1 - o.k * (1 - ease(-gv.y, .3, .42))); if (w <= 0) return 1; out.set(0, 0, -1).applyQuaternion(tmpQ.copy(o.q).invert()); return -w; } } }); }      // 里面一股永远在外面一股的后头：外面的退多少，里面的跟多少，整片头发不会翻面。坐着时只管坐垫以下的发尾，上面那截贴着椅背，不许再往后推
      if (i) L.push({ colliderMatrix: ID, shape: { calculateCollision(_, p, r, out) { const w = offBack(o, s, one.goal?.[e], p, out); if (w <= 0) return 1; j._currentTail.addScaledVector(out, w); return -w; } } });      // 推开的那一下不算成速度（弹簧骨下一帧会接着往外飞），头发才不会被椅背扇开
      if (i) L.push({ colliderMatrix: ID, shape: { calculateCollision(_, p, r, out) { const A = rank > .5 && o.arm[s > 0 ? 'L' : 'R']; if (!A) return 1; gv.copy(p).sub(o.p).applyQuaternion(o.q); const w = Math.min(SEAT_.most, behindArm(A, s, gv, inner(rank), S0[e].z + (S[e].z - S0[e].z) * o.k)); if (w <= 0) return 1; out.set(0, 0, -1).applyQuaternion(tmpQ.copy(o.q).invert()); return -w; } } }, { colliderMatrix: ID, shape: { calculateCollision(_, p, r, out) { const c = o.seat; if (!c.on) return 1; cv.copy(p).applyMatrix4(c.inv); cv.x *= s; const w = Math.min(SEAT_.most, besideSeat(c, rank, cv)); if (w <= .002) return 1; out.copy(c.side).multiplyScalar(s); return -w; } } });
      if (S0[e].y > 0) { if (L.length) { j._gown = { name: 'gown', colliders: L }; j.colliderGroups = [...j.colliderGroups, j._gown]; } return; }
      const shape = { calculateCollision(_, p, r, out) { gv.copy(p).sub(o.p).applyQuaternion(o.q); const k = o.k, [r0, d, c] = at(R[0], gv.x, gv.y, gv.z); if (r0 < 0) return 1; const w = (k ? r0 * (1 - k) + at(R[1], gv.x, gv.y, gv.z)[0] * k : r0) + m0 * (1 - k) + m1 * k - d; if (w <= 0) return 1; out.set(gv.x, 0, gv.z - c).multiplyScalar(1 / Math.max(d, 1e-4)).applyQuaternion(tmpQ.copy(o.q).invert()); return -w; } };
      j._gown = { name: 'gown', colliders: [{ shape, colliderMatrix: ID }, ...L] }; if (!j.colliderGroups.includes(j._gown)) j.colliderGroups = [...j.colliderGroups, j._gown]; }); }
    gowns.set(vrm, o); return o;
  }
  // 坐下：身子往下沉的这一下，长发跟着脖子一起走 RIDE.down 成，不然每一节都留在原来的高度，整片横着翘起来。站起来只跟 RIDE.up 成，头发拖在下面，自然收拢
  const RIDE = { down: .94, up: .2 }, rode = new WeakMap(), sunk = new Vector3(), lift = new Vector3();
  function ride(vrm, root, joints, k) {
    sunk.copy(cur); vrm.scene.worldToLocal(sunk); const o = rode.get(root); if (!o) { rode.set(root, { p: sunk.clone(), k }); return; }
    if (k > 0 && k < 1 || o.k > 0 && o.k < 1) { lift.copy(sunk).sub(o.p).transformDirection(vrm.scene.matrixWorld).multiplyScalar(sunk.distanceTo(o.p)); if (lift.length() < .2) for (const j of joints) if (j) for (const t of [j._currentTail, j._prevTail]) t.addScaledVector(lift, lift.y < 0 ? RIDE.down : RIDE.up); } o.p.copy(sunk); o.k = k;
  }
  // 走路、转身、椅子滑动：身子这一帧整个挪了多少，飘的那些点先跟着挪 KEEP 成（走 go、转 turn；坐在椅子上转得快，跟得更紧 seat），头发裙子只感到剩下的那点，不会像刮大风。跳得太远（换地方）就整个搬过去
  const KEEP = { go: .981, turn: .952, seat: 1, slide: 1 }, was = new WeakMap(), step = new Matrix4(), moved = new Vector3(), slid = new Vector3();
  function along(vrm) {
    const m = vrm.scene.matrixWorld, o = was.get(vrm); if (!o) { was.set(vrm, m.clone()); return; } step.copy(o).invert().premultiply(m); o.copy(m); const e = step.elements; if (Math.abs(e[12]) + Math.abs(e[13]) + Math.abs(e[14]) + Math.abs(e[8]) + Math.abs(e[1]) + Math.abs(e[6]) < 1e-7) return;
    slid.setFromMatrixPosition(m).sub(tmpV.setFromMatrixPosition(m).applyMatrix4(cut.copy(step).invert())); const far = slid.length() > .4, a = far ? 1 : KEEP.go + (KEEP.slide - KEEP.go) * (vrm.scene.userData.sat ?? 0), b = far ? 1 : KEEP.turn + (KEEP.seat - KEEP.turn) * (vrm.scene.userData.sat ?? 0); for (const j of vrm.springBoneManager.joints) for (const t of [j._currentTail, j._prevTail]) if (t) { moved.copy(t).applyMatrix4(step).sub(t).sub(slid); t.addScaledVector(moved, b).addScaledVector(slid, a); }
  }
  // 每帧量一次：两条胳膊、椅子各在哪（胳膊换到髋的坐标里，跟头发的链子同一套）
  const ARM = { L: 'left', R: 'right' }, facing = new Vector3();
  function around(vrm, o) {
    for (const k in ARM) { const A = o.arm[k] ??= Array.from({ length: 4 }, () => new Vector3()), n = ARM[k]; ['UpperArm', 'LowerArm', 'Hand', 'MiddleDistal'].forEach((b, i) => { const e = vrm.humanoid.getRawBoneNode(n + b) ?? vrm.humanoid.getRawBoneNode(n + 'Hand'); A[i].setFromMatrixPosition(e.matrixWorld).sub(o.p).applyQuaternion(o.q); }); }
    const c = vrm.scene.userData.chair, t = o.seat, R = vrm.scene.userData.look?.rig; t.on = 0; t.rear = 0; t.open = vrm.scene.userData.open ?? 0; if (R?.uSeatOn) R.uSeatOn.value = 0; if (!c) return; c.updateWorldMatrix(true, false); t.inv.copy(c.matrixWorld).invert(); t.side.set(1, 0, 0).transformDirection(c.matrixWorld); t.way.copy(t.side).applyQuaternion(o.q); t.from.compose(o.p, tmpQ.copy(o.q).invert(), ONE).premultiply(t.inv); const same = ease(facing.set(1, 0, 0).applyQuaternion(tmpQ).dot(t.side), .62, .88); t.rear = vrm.scene.userData.still ? 1 : same; t.on = vrm.scene.userData.still ? 0 : same;      // 椅子跟她朝着差不多的方向时才算（不然是搁在一边的）
    if (R?.uSeatOn) { R.uSeat.value.copy(t.inv); R.uSeatOn.value = t.rear * ease(o.k, 0, .35); let i = 0; for (const k in ARM) for (const b of ['UpperArm', 'LowerArm']) R.uArm.value[i++].setFromMatrixPosition(vrm.humanoid.getRawBoneNode(ARM[k] + b).matrixWorld).applyMatrix4(t.inv); }      // 上色那边照这个把陷进椅背的头发滑出来（look-core.js 的 slip）。站着的时候不管
  }
  const ONE = new Vector3(1, 1, 1);
  // 一节一节往下走：还在扶手上方的，斜着奔扶手外沿去（开头陡一点，像披着垂下来，不是横着伸出去）；过了外沿的，贴着外面往下垂。节的长短不变
  function aside(seat, s, rank, m, from, d, len) {
    cv.copy(from).applyMatrix4(seat.from); const x = cv.x * s, y = cv.y, X = SEAT_.out + SEAT_.fan * rank - x, Y = y - SEAT_.top - SEAT_.gap, dx = d.dot(seat.way) * s, a = Math.atan2(dx, -d.y);
    const b = Y > .02 ? Math.atan2(X, Y) * (1 - SEAT_.sag[Math.round(rank * 4)] * ease(Y, .03, .16)) : Math.asin(MathUtils.clamp(X / len, -.9, .9)); if (b <= a) return; const f = a + (b - a) * m, r = Math.hypot(dx, d.y); d.addScaledVector(seat.way, (r * Math.sin(f) - dx) * s); d.y = -r * Math.cos(f); d.normalize();
  }
  // 裙子也一样：坐下时跟着髋一起往下沉，不然整条裙摆兜着风往前往上翘
  const SKIRTED = { down: .9, up: .7 }, hem = new WeakMap(), hipAt = new Vector3();
  function skirted(vrm, k) {
    let o = hem.get(vrm); const h = vrm.humanoid.getRawBoneNode('hips'); vrm.scene.worldToLocal(h.getWorldPosition(hipAt)); if (!o) { hem.set(vrm, { p: hipAt.clone(), k, joints: [...vrm.springBoneManager.joints].filter(j => /^skirt\d/.test(j.bone.name)) }); return; }
    if (k > 0 && k < 1 || o.k > 0 && o.k < 1) { const l = hipAt.distanceTo(o.p); if (l > 1e-6 && l < .2) { lift.copy(hipAt).sub(o.p).transformDirection(vrm.scene.matrixWorld).multiplyScalar(l); const s = lift.y < 0 ? SKIRTED.down : SKIRTED.up; for (const j of o.joints) for (const t of [j._currentTail, j._prevTail]) t.addScaledVector(lift, s); } } o.p.copy(hipAt); o.k = k;
  }
  function settle(vrm) {
    // 参照物：朝向只跟她整个人转（髋前倾、侧歪都不算），坐着时位置钉在椅子上，不跟着髋挪
    wings(vrm); sleeves(vrm); locks(vrm); const k = vrm.scene.userData.sat ?? 0; if (!vrm.springBoneManager) return; along(vrm); skirted(vrm, k); const hips = vrm.humanoid.getRawBoneNode('hips'); vrm.scene.getWorldQuaternion(hq); hips.getWorldPosition(hp); if (k) { rest.copy(vrm.humanoid.normalizedRestPose.hips?.position ? cur.fromArray(vrm.humanoid.normalizedRestPose.hips.position) : hips.position).setY(SEATED_HIP); hp.lerp(vrm.scene.localToWorld(rest), k); } hq.invert();
    const chainList = draped(vrm), skirt = gown(vrm, chainList); if (skirt) { skirt.q.copy(hq); skirt.p.copy(hp); skirt.k = k; around(vrm, skirt); yieldTo(skirt, chainList, k); }
    for (const chain of chainList) { const { bones, S: S1, U: U1, S0, joints, s, rank } = chain, S = S0.map((p, i) => pts[i].lerpVectors(p, S1[i], k)), U = U1.map((q, i) => dirs[i].identity().slerp(q, k));
      if (skirt) S.forEach((p, i) => { if (i > 1) p.z -= chain.lean[i]; }); const seat = skirt && vrm.scene.userData.chair ? skirt.seat : null; let m = 0; if (seat) { cv.copy(S[4]).applyMatrix4(seat.from); m = must(seat, cv.x * s, cv.z); } else chain.m = 0; const dt = vrm.scene.userData.dt ?? 1 / 60; chain.m = m > (chain.m ?? 0) ? Math.min(m, (chain.m ?? 0) + dt * SEAT_.on) : Math.max(m, (chain.m ?? 0) - dt * (SEAT_.off + 3.6 * (seat?.open ?? 0))); m = ease(chain.m, 0, 1);      // 让开要快；坐稳了慢慢收回来，站起来的时候快点落下
      bones[0].parent.getWorldQuaternion(nq).premultiply(hq); bones[0].getWorldPosition(cur); ride(vrm, bones[0], joints, k); cur.sub(hp).applyQuaternion(hq); off.copy(cur).sub(S[0]); up.copy(nq);
      const n = U.length, from = ce.copy(cur); for (let i = 0; i < n; i++) { abs.copy(U[i]); if (TWIST[i]) abs.slerp(tmpQ.copy(nq).multiply(U[i]), TWIST[i]); PRE[i].copy(abs); d1.copy(S[i + 1]).addScaledVector(off, FALL[i + 1] ?? 0); if (skirt && vrm.scene.userData.chair) ahead(skirt.seat, S1[i + 1], k, d1); d1.sub(cur).normalize(); if (seat && m > .01 && i) aside(seat, s, rank, m, cur, d1, bones[i + 1].position.length()); PLAN[i].copy(d1); cur.addScaledVector(d1, bones[i + 1].position.length()); if (i) (chain.bend ??= [])[i] = Math.max(CURVE.goal, angle(ea.subVectors(S[i], S[i - 1]).normalize(), eb.subVectors(S[i + 1], S[i]).normalize())); }
      if (chain.bend) round(PLAN, n, chain.bend); cur.copy(from);
      for (let i = 0; i < n; i++) { const j = joints[i]; abs.copy(PRE[i]); d0.copy(bones[i + 1].position).applyQuaternion(abs).normalize(); abs.premultiply(tmpQ.setFromUnitVectors(d0, PLAN[i])); cur.add(d1.copy(bones[i + 1].position).applyQuaternion(abs)); (chain.goal ??= S0.map(() => new Vector3()))[i + 1].copy(cur); if (j) { j._initialLocalRotation.copy(up).invert().multiply(abs); j._initialLocalMatrix.compose(j.bone.position, j._initialLocalRotation, j.bone.scale); } up.copy(abs); }
    }
    if (skirt) swing(skirt, chainList);
  }

  // 披肩：布只跟着胳膊摆，不跟着胳膊拧；胳膊往身子里夹的时候，它撑在外面，只跟进去一点（不然胸前那朵绣花会被卷进胸口）。每帧调一次，settle 里已经带上了
  const LAPEL = { axis: new Vector3(.7886, .0898, -.6083), way: [-.29, -.2, .94], from: .3, to: .95, most: .36 };      // 大翻领前片：胳膊朝领角那个方向（way）抬得越正，整块掀得越高（most 弧度），搭在胳膊上头，不拧。合页的位置在 rig.js 的 LAPEL
  const WING = { keep: .6, drop: .125 }, wingOf = new WeakMap(), ax = new Vector3(), wd = new Vector3(), wa = new Vector3(), wq = new Quaternion();
  function wings(vrm) {
    let L = wingOf.get(vrm); if (!L) { L = []; for (const [s, k] of [['left', 1], ['right', -1]]) { const w = vrm.scene.getObjectByName(k > 0 ? 'wingL' : 'wingR'), arm = vrm.humanoid.getRawBoneNode(s + 'UpperArm'), nor = vrm.humanoid.getNormalizedBoneNode(s + 'UpperArm'); if (w && arm?.userData.design) L.push({ w, nor, k, D: new Quaternion().fromArray(arm.userData.design), flap: vrm.scene.getObjectByName(k > 0 ? 'lapelL' : 'lapelR') }); } wingOf.set(vrm, L); }
    for (const { w, nor, k, D, flap } of L) { ax.set(k, 0, 0); wd.copy(ax).applyQuaternion(D); wa.copy(ax).applyQuaternion(nor.quaternion); if (flap) { flap.quaternion.setFromAxisAngle(LAPEL.axis, -LAPEL.most * MathUtils.smoothstep(wa.x * k * LAPEL.way[0] + wa.y * LAPEL.way[1] + wa.z * LAPEL.way[2], LAPEL.from, LAPEL.to)); if (k < 0) { flap.quaternion.y *= -1; flap.quaternion.z *= -1; } } const inn = (wd.x - wa.x) * k; if (inn > 0) wa.x += k * inn * WING.keep; wa.normalize(); const up = MathUtils.smoothstep(wa.y - wd.y, .12, .6); if (up > 0) { wa.y -= WING.drop * up * Math.sqrt(1 - wa.y * wa.y); wa.normalize(); } /* 胳膊抬起来，披肩往下坠一点，搭在袖子上，不撑成空筒 */ w.quaternion.copy(nor.quaternion).invert().multiply(wq.setFromUnitVectors(wd, wa)).multiply(D); }
  }

  // 胸前两缕：胳膊往前伸、往里收的时候，袖子会吃掉它们的下半截。每帧量一下袖子离得多近，挤到了就让这两缕往正中、往前让开
  const LOCK = { way: new Vector3(-.92, 0, .39), part: [0, .04, .16, .42, .72, 1, 1.2, 1.3], share: .45, wide: 15, least: 40 }, lockOf = new WeakMap(), LP = Array.from({ length: 8 }, () => new Vector3()), aq = new Quaternion(), fq = new Quaternion(), pU = new Vector3(), pM = new Vector3(), pE = new Vector3(), pW = new Vector3(), way = new Vector3(), at = new Vector3(), ab = new Vector3(), ne = new Vector3();
  const off1 = (p, a, b, r) => { ab.copy(b).sub(a); const t = MathUtils.clamp(ne.copy(p).sub(a).dot(ab) / ab.lengthSq(), 0, 1); return r - ne.copy(a).addScaledVector(ab, t).sub(p).length(); };
  function locks(vrm) {
    let L = lockOf.get(vrm); if (!L) { L = []; const by = new Map(); for (const j of vrm.springBoneManager?.joints ?? []) by.set(j.bone, j); for (const [s, k] of [['left', 1], ['right', -1]]) { const b0 = vrm.scene.getObjectByName(k > 0 ? 'frontL_0' : 'frontR_0'), B = n => vrm.humanoid.getRawBoneNode(s + n), N = n => vrm.humanoid.getNormalizedBoneNode(s + n); if (!b0 || !B('LowerArm')) continue; const bones = [b0]; for (let c = b0; (c = c.children.find(x => /^front/.test(x.name)));) bones.push(c); const S = [b0.position.clone()]; for (let i = 1; i < bones.length; i++) S.push(S[i - 1].clone().add(bones[i].position)); L.push({ k, bones, S, tip: S.at(-2).clone().addScaledVector(bones.at(-1).position, 3), joints: bones.map(b => by.get(b)), sh: N('Shoulder'), up: N('UpperArm'), lo: N('LowerArm'), pS: B('Shoulder').position, pU: B('UpperArm').position, pE: B('LowerArm').position, pW: B('Hand').position, u: B('LowerArm').position.length() / 247, was: -1 }); } lockOf.set(vrm, L); }
    for (const o of L) {
      aq.copy(o.sh.quaternion); pU.copy(o.pU).applyQuaternion(aq).add(o.pS); aq.multiply(o.up.quaternion); pE.copy(o.pE).applyQuaternion(aq); pM.copy(pU).addScaledVector(pE, .5); pE.add(pU); fq.copy(aq).multiply(o.lo.quaternion); pW.copy(o.pW).applyQuaternion(fq).add(pE); way.copy(LOCK.way); way.x *= o.k; const u = o.u, w = LOCK.wide * u, n = o.S.length;
      let need = 0; for (let i = 2; i <= n; i++) { const p = i < n ? o.S[i] : o.tip, f = i < n ? LOCK.part[i] : 1.9, top = Math.max(0, Math.abs(p.x) - LOCK.least * u) / .92; let s = 0; for (let t = 0; t < 5; t++) { at.copy(p).addScaledVector(way, s); const d = Math.max(off1(at, pU, pM, 62 * u), off1(at, pM, pE, 80 * u), off1(at, pE, pW, 56 * u)) + w; if (d <= 0) break; s = Math.min(top, s + d * 1.05); if (s === top) break; } need = Math.max(need, Math.min(s / f, top / Math.min(f, 1.2))); }
      // 喝茶时右边小臂竖在这缕前头，往正中让会一头扎进胸口的荷叶边：杯子到嘴边这会儿不让，也不拿右胳膊挡它，垂在袖子后头正好
      if (o.k < 0) { const sip = vrm.scene.userData.sip ?? 0, loose = sip > .02; need += (Math.min(need, .05) - need) * sip; if (loose !== !!o.loose) { o.loose = loose; for (const j of o.joints) if (j) { o.groups ??= j.colliderGroups; j.colliderGroups = loose ? o.groups.filter(g => !/^(upperArmR|puffR|lowerArmR)$/.test(g.name)) : o.groups; } } }
      if (Math.abs(need - o.was) < 1e-5) continue; o.was = need; up.identity(); for (let i = 0; i < n; i++) LP[i].copy(o.S[i]).addScaledVector(way, need * LOCK.part[Math.min(i, 7)] / LOCK.share);
      for (let i = 0; i < n - 1; i++) { const j = o.joints[i]; d0.copy(o.bones[i + 1].position).normalize(); d1.copy(LP[i + 1]).sub(LP[i]).normalize(); abs.setFromUnitVectors(d0, d1); if (j) { j._initialLocalRotation.copy(up).invert().multiply(abs); j._initialLocalMatrix.compose(j.bone.position, j._initialLocalRotation, j.bone.scale); } up.copy(abs); }
    }
  }

  const LOW = /^(skirt\d|back[LR]\d_)/, CHAIN = /^(skirt\d|back[LR]\d_)/, GOWNED = /^skirt\d/, still = new Quaternion(), goal = new Quaternion();
  function sit(vrm, k = 1) {
    if (vrm.scene.userData.sat === k) return; vrm.scene.userData.sat = k; if (vrm.scene.userData.look) vrm.scene.userData.look.rig.uSit.value = k; vrm.expressionManager?.setValue('sit', k); const m = vrm.springBoneManager; if (!m) return; const on = k > .5;
    for (const j of m.joints) {
      if (!CHAIN.test(j.bone.name)) continue; const s = j.settings, q = j.bone.userData.sit;
      if (q) { goal.fromArray(q); j._initialLocalRotation.copy(still).slerp(goal, k); j._initialLocalMatrix.compose(j.bone.position, j._initialLocalRotation, j.bone.scale); }      // 静止时该是什么样，换成坐着的；飘还是照样飘
      const was = j._stand ??= { stiffness: s.stiffness, dragForce: s.dragForce, gravityPower: s.gravityPower, groups: j.colliderGroups }, low = LOW.test(j.bone.name);
      s.stiffness = MathUtils.lerp(was.stiffness, low ? (q ? 1.4 : 4) : was.stiffness, k); s.dragForce = MathUtils.lerp(was.dragForce, low ? (q ? .55 : .9) : was.dragForce, k); s.gravityPower = MathUtils.lerp(was.gravityPower, 0, k); const G = (GOWNED.test(j.bone.name) ? k > .02 : on && low) ? [] : was.groups; j.colliderGroups = j._gown && !G.includes(j._gown) ? [...G, j._gown] : G;
    }
  }

  const D = Math.PI / 180, turn = (x = 0, y = 0, z = 0) => new Quaternion().setFromEuler(new Euler(x * D, y * D, z * D, 'YXZ')), flip = q => new Quaternion(q.x, -q.y, -q.z, q.w);
  const F = { Thumb: ['Metacarpal', 'Proximal', 'Distal'], Index: ['Proximal', 'Intermediate', 'Distal'], Middle: ['Proximal', 'Intermediate', 'Distal'], Ring: ['Proximal', 'Intermediate', 'Distal'], Little: ['Proximal', 'Intermediate', 'Distal'] };
  // 每根手指三节各弯几度（从伸直算起），最后一个是往外张开几度；拇指单独写 [往掌心那面合过去, 往指头那边靠, 中节弯, 梢节弯]
  const HANDS = {
    ease: { Index: [14, 14, 8, 1], Middle: [15, 18, 10, 0], Ring: [18, 20, 11, -1], Little: [18, 22, 12, 1], Thumb: [22, 8, 10, 8] },
    relax: { Index: [12, 16, 8, -3], Middle: [16, 20, 10, 0], Ring: [20, 24, 12, 3], Little: [24, 26, 14, 7], Thumb: [26, 10, 10, 8] },
    flat: { Index: [4, 4, 3, -2], Middle: [4, 4, 3, 0], Ring: [5, 5, 3, 2], Little: [6, 6, 4, 6], Thumb: [8, 18, 4, 2] }, type: { Index: [10, 28, 14, -3], Middle: [1.5, 30, 14, 0], Ring: [6, 30, 14, 3], Little: [21, 26, 12, 8], Thumb: [36, 16, 22, 10] },
    point: { Index: [4, 5, 3, 0], Middle: [66, 84, 46, 0], Ring: [74, 88, 48, 0], Little: [76, 84, 46, 0], Thumb: [100, 16, 26, 30] },
    fold: { Index: [7, 24, 13, 5], Middle: [3, 21, 11, 0], Ring: [7, 24, 14, -5], Little: [20, 28, 14, -9], Thumb: [38, 4, 7, 8] },      // 两手交叠：下面那只，四指并拢往下弯
    lapd: { Index: [9, 13.3, 8, 1], Middle: [8.7, 13.2, 7.2, 0], Ring: [15.2, 20.3, 13.1, -1], Little: [15.4, 20.8, 12.5, 1], Thumb: [20.4, 10.8, 9.4, 8] }, lapu: { Index: [4.4, 8.1, 5, 2], Middle: [8.6, 13.8, 8.5, 0], Ring: [11.6, 15.3, 9.2, -2], Little: [16.9, 17.5, 9.5, -3], Thumb: [24.5, 4.3, 2.4, 8] },      // 两手叠放在腿上：lapd 下面那只（右），指尖正好落在裙面的飘带上；lapu 上面那只（左），顺着另一只的手背弯下去。跟 arms.js 的 PAIRS.lap 是一套，一起调的
    foldd: { Index: [1.1, 22.2, 10.6, 5], Middle: [.2, 21.3, 8.9, 0], Ring: [5.2, 19.1, 8.8, -5], Little: [12.3, 21.7, 11.2, -9], Thumb: [35.9, 8.9, 8.1, 8] }, overd: { Index: [-3.1, 4.4, 2.9, 4], Middle: [-1.8, 11.4, 9.9, 0], Ring: [1.8, 11.6, 8.6, -4], Little: [8.2, 12.3, 6.7, -8], Thumb: [39.8, 25.4, 28.8, 14.3] },      // 两手叠在桌上：foldd 下面那只（左），指尖正好落在桌垫上；overd 上面那只（右）。跟 PAIRS.desk 一套
    overf: { Index: [-2.3, 3.5, 2.8, 4], Middle: [-1.3, 10.8, 9.8, 0], Ring: [2.6, 11.7, 8.5, -4], Little: [8.7, 13, 7.6, -8], Thumb: [37.6, 23, 34, 14.3] },      // 站着两手叠在身前，上面那只（右）。跟 PAIRS.front 一套
    lapc: { Index: [9.7, 12.9, 8.4, 1], Middle: [9.4, 11.2, 4.1, 0], Ring: [18, 19.6, 8.9, -1], Little: [21, 27.1, 7.3, 1], Thumb: [-.8, 23.9, 1.6, 7.7] },      // 托腮时搁在腿上的那只右手
    rest: { Index: [1, 28, 18, 2], Middle: [2, 36, 27, 0], Ring: [-12, 47, 26, -2], Little: [-15, 35, 25, -4], Thumb: [35, 15, 11, 8] },    // 搭在扶手上，指头弯过前端
    desk: { Index: [9, 27, 14, 4], Middle: [6, 25, 12, 0], Ring: [8, 29, 16, -4], Little: [22, 30, 15, -8], Thumb: [40, -6, 7, 8] },    // 手搁在桌面上
    lay: { Index: [-10, 33, 15, 3], Middle: [-7, 29, 26, 0], Ring: [-8, 28, 20, -3], Little: [-11, 31, 15, -6], Thumb: [35, 13, 15, 8] },    // 搭得靠后一点，指尖落在扶手面上
    sheet: { Index: [-6, 26, 13, 2], Middle: [-6, 26, 9, 0], Ring: [-6, 26, 18, -2], Little: [-1, 25, 15, -4], Thumb: [81, 5, 20, 40] },    // 两侧拿一张纸
    plate: { Index: [-10, 29, 13, 2], Middle: [-10, 29, 13, 0], Ring: [-10, 30, 15, -2], Little: [4, 12, 8, -4], Thumb: [104, 4, 14, 36] },    // 从下边托着板子
    phone: { Index: [9.1, 48, 25.5, 10.9], Middle: [3.3, 53.7, 32.3, 12.5], Ring: [13.5, 38.9, 27.1, 10], Little: [19.4, 40.3, 17.8, 10.4], Thumb: [31, -31.1, 24.9, 19.8] },    // 四指在背后托着，指尖扣住另一侧的边框，拇指贴着这一侧
    phonel: { Index: [-2, 12, 8, -4.5], Middle: [-2, 12, 9, -9.5], Ring: [-2, 16.5, 10, -7], Little: [7.5, 9, 5, -1.5], Thumb: [105.5, 20.5, 8.5, 8.5] },    // 刚掀起来、快放下的时候：四指平托在底下，拇指从上头按着边
    over: { Index: [-6, 6, 6, 4], Middle: [-6, 8, 24, 0], Ring: [-6, 7, 17, -4], Little: [3, 7, 7, -8], Thumb: [30, 32, 18, 14] },          // 上面那只，平搁在另一只手背上
    hold: { Index: [44, 46, 24, -2], Middle: [48, 50, 26, 0], Ring: [50, 52, 28, 2], Little: [50, 50, 26, 5], Thumb: [66, 14, 18, 16] }, open: { Index: [6, 9, 5, -5], Middle: [8, 11, 7, 0], Ring: [12, 14, 9, 5], Little: [14, 16, 11, 11], Thumb: [18, 5, 4, 2] },
    pinch: { Index: [-6, 26, 13, 2], Middle: [-6, 26, 9, 0], Ring: [-6, 26, 17, -2], Little: [-1, 25, 14, -4], Thumb: [86, -6, 21, 38] },
    pen: { Index: [.4, 81.6, 55, -7.1], Middle: [32.8, 76.5, 46.1, -6.2], Ring: [42, 74, 42, -4], Little: [47, 70, 38, -8], Thumb: [60.9, -8.2, 33.8, 7] },     // 拇指、食指、中指三点捏着，笔杆搁在虎口，后两根挨着中指往里收
    twirl: { Index: [26, 46, 12, -5], Middle: [36, 50, 16, -3], Ring: [60, 80, 36, -3], Little: [66, 84, 36, -6], Thumb: [66, 2, 12, 8] },      // 转笔
    cup: { Index: [2, 28.3, 18, 1.3], Middle: [8, 36.3, 21.3, -1.3], Ring: [16, 24.6, 15.6, -2], Little: [20.3, 15.3, 9, -4], Thumb: [46, -40, 20.2, 50] },      // 四指顺着杯壁弯，指尖停在把手两边；两个拇指在她那面碰头
    sip: { Index: [2, 28.3, 18, 1.3], Middle: [8, 36.3, 21.3, -1.3], Ring: [16, 24.6, 15.6, -2], Little: [20.3, 15.3, 9, -4], Thumb: [-24.5, 32.5, .8, 29] },      // 喝的时候：拇指从她嘴前头让开，顺着杯壁侧面朝前搁
    cupo: { Index: [6, 14, 5, 0], Middle: [8, 16, 5, 0], Ring: [8, 16, 5, -3], Little: [12, 14, 6, -6], Thumb: [44, -24, 18, 14] },      // 去拿杯子的路上：四指微弯、拇指张开，到位了才收成 cup
    phoneh: { Index: [4, 11, 7, -3], Middle: [4, 12, 8, -7], Ring: [5, 15, 9, -5], Little: [12, 9, 5, -2], Thumb: [31, -31.1, 24.9, 19.8] },      // 手正往手机背后滑、或者正往外退：指头一路贴着机身背面，拇指还在边外面，不从屏幕里蹭过去
    phonei: { Index: [13, 12, 8, 1], Middle: [13, 13, 9, -2], Ring: [14, 15, 10, 0], Little: [21, 10, 7, 2], Thumb: [31, -31.1, 24.9, 19.8] },
    phoneo: { Index: [-1, 9, 6, -3], Middle: [0, 9, 7, -6], Ring: [1, 12, 8, -5], Little: [8, 8, 5, -2], Thumb: [62, 2, 5, 3] }, plateo: { Index: [-6, 14, 8, 2], Middle: [-6, 14, 8, 0], Ring: [-6, 15, 9, -2], Little: [-2, 14, 8, -5], Thumb: [58, 2, 8, 14] },      // 同样，手机、板子和纸还没捏住的时候
    chin: { Index: [46, 42, 18, 3], Middle: [52, 54, 26, 0], Ring: [58, 58, 28, -3], Little: [64, 60, 30, -7], Thumb: [34, 10, 20, 14] },      // 托腮：四指松松地收着，指背托住下巴
    under: { Index: [-1.5, 37.5, 19.3, -1.5], Middle: [-2, 38.5, 18.8, 0], Ring: [0, 38.8, 19.3, 1.5], Little: [10, 28, 14.8, 4], Thumb: [105, -12, 24, 26.5] }, clasp: { Index: [-1.8, 38.3, 19.5, -1.5], Middle: [-1.8, 36.8, 19.3, 0], Ring: [.8, 35.3, 18.5, 1.5], Little: [6, 30.8, 16, 4], Thumb: [102.5, -11, 25, 26] },      // 文件夹：扣着两条侧边，四指弯过去、指尖压在封底上，拇指绕过来压在正面（从前四指伸直平贴，从侧面看像手摆在旁边）
    tray: { Index: [2, 2, 2, -1], Middle: [-3, 9, 10, 0], Ring: [2, 2, 6, 1], Little: [2, 2, 10, 2], Thumb: [72, 20, 14, 18] },
  };
  const known = new WeakMap(), BEND = new Vector3(.306, .886, -.3285).normalize();
  function fingers(vrm, side, name) {
    let all = known.get(vrm); if (!all) known.set(vrm, all = {}); const key = side + name; if (all[key]) return all[key]; const A = HANDS[name] ?? HANDS.relax, out = [];
    const isVrm0 = vrm.meta?.metaVersion === '0';
    for (const f in F) F[f].forEach((p, i) => {
      const n = side + f + p, b = vrm.humanoid.getNormalizedBoneNode(n); if (!b) return; let q;
      { if (f === 'Thumb') q = i ? new Quaternion().setFromAxisAngle(BEND, A[f][i + 1] * D) : turn(A[f][0], 0, 0).multiply(turn(0, A[f][1], 0)); else { q = turn(0, 0, -A[f][i]); if (!i) q.premultiply(turn(0, A[f][3] ?? 0, 0)); } if (side === 'right') q = flip(q); if (isVrm0) q.set(-q.x, q.y, -q.z, q.w); }
      out.push([b, q]);
    });
    return all[key] = out;
  }
  function hand(vrm, side, name = 'relax', k = 1) { for (const [b, q] of fingers(vrm, side, name)) k >= 1 ? b.quaternion.copy(q) : b.quaternion.slerp(q, k); }
  function relax(vrm, sides = ['left', 'right']) { for (const s of sides) hand(vrm, s, 'relax'); }
  return { wear, sit, settle, furniture, hand, relax, HANDS };
})();

const carry_ = (() => {
  const { Matrix4, Quaternion, Vector3 } = THREE;
  // 手里拿着东西：东西在哪，手就贴到哪（两段骨头的反解），指头真的捏在边上，不是飘在旁边。
  //   const C = carrier(vrm); 每帧在写手指、humanoid.update 之前：const held = C.reach(props, forward, desk)，held.left / held.right 是该用的手型（没拿就没有）；手指写好以后 C.pen(props)
  //   props[名字] = { obj, k 端起来几成, m 两只手拿几成, side 'L'|'R' }
  //   拿和放分两步时再给：g 手贴上去几成（0 → 1 以后 k 才开始走，放回去反过来）、r / rq 东西原来放在哪（世界坐标，藏在台面底下的也算）、to / toq 端稳以后在哪。东西在哪由这里摆：手没贴住，它一动不动。
  //   desk = { y 台面多高, bumps: [{ x, z, r, h }] 台面上碰不得的小东西 }：空着的手从它们上头绕过去
  const v = () => new Vector3(), q = () => new Quaternion(), clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;
  // 纸、板子、手机都当成一张卡片：卡片上哪一点压着手（at）、指头朝哪（to）、掌心朝哪一面（face：1 朝正面，-1 朝背面）、多厚。写的是左手，右手左右镜像。lie：躺着放的那种，正面是 y
  //   edge：at 那一点在手腕前面多远；skin：卡片离手的中线多厚；nod：指头往卡片那面翘几度；roll：绕指头转几度（正的：拇指那侧离卡片远）；pose：配哪个手型；half：竖着的一半有多长；back、up：伸到台沿底下以前，手先停在台沿里侧多远、多高（手离东西远的要写小，不然退到肩膀跟前）
  const CARD = {
    slip: { at: [.045, -.146], to: [-.38, .925], face: 1, thick: .008, edge: .036, skin: .0144, pose: 'plate', half: .146 }, plan: { at: [.150, -.135], to: [-.5, .87], face: 1, thick: .007, edge: .036, skin: .0145, pose: 'plate', half: .135 },      // 正面朝着别人的：从下边托，四指在背后，拇指扣在正面的边框上
    board: { at: [.1175, -.03], to: [-.82, .57], face: -1, thick: .01, edge: .026, skin: .017, half: .1575 }, repA: { at: [.092, -.03], to: [-.82, .57], face: -1, thick: .003, edge: .026, skin: .017, pose: 'sheet', half: .122 }, repB: { at: [.092, -.03], to: [-.82, .57], face: -1, thick: .003, edge: .026, skin: .017, pose: 'sheet', half: .122 },      // 自己看的：从两侧拿，拇指在自己这面
    board_l: { at: [.1175, -.095], to: [-.80, .60], face: -1, thick: .01, edge: .042, skin: .0138, nod: -14, roll: -3, pose: 'under' }, board_r: { at: [.1175, .012], low: -.112, to: [-.86, .5], face: -1, thick: .01, edge: .042, skin: .0132, nod: -14, pose: 'clasp' },      // 文件夹：两手扣着两条侧边，左手低、右手高；四指整根贴着封底，拇指压在正面
    pen: { at: [0, 0], to: [-.12, 1], face: 1, thick: 0, lie: true, edge: .10, skin: .02, half: 0, back: .06, up: 0 }, note: { at: [.046, -.045], to: [-.34, .94], face: 1, thick: .003, lie: true, edge: .050, skin: .0095, pose: 'tray', half: .045 }, phone: { at: [.037, -.040], to: [-.93, .3], face: 1, thick: .008, lie: true, late: .35, edge: .0265, skin: .0197, nod: -19.7, roll: 2.7, pose: 'phone', half: .076, lay: { edge: .065, skin: .0137, nod: 0, roll: -5, pose: 'phonel' } },      // 手机：掌根在边外面（袖口才不会从屏幕里戳出来），四指在背后，指尖扣住另一侧的边框。lay：刚掀起来、快放下的时候，手退到边上，指头只托在底下，拇指按着边
  };
  const EDGE = .042, SKIN = .010, RAD = Math.PI / 180;
  const CUP = { x: .048, y: .012, z: -.062, turn: 2, tilt: 14, out: .075, back: .02, skew: 24, rim: [.0424, .0548], lip: [.0195, .0812], full: .5 };      // 没写 edge、skin 的用这两个；杯子：手腕在杯心外面多少、多高、后面多少，再绕杯子转几度、指头往上斜几度；out / back：合拢以前手停在外面多远、靠后多少；rim：杯沿底下那一圈 [半径, 高]，喝的时候这一圈靠她那边的一点挨着下嘴唇；lip：下嘴唇在头骨上头、前头多远；full：杯子歪到这么多就是喝上了
  const PHONE = { out: .12, roll: .34, lift: [.58, .76], slide: [.52, .97], half: .037 }, UNDER = { up: .03, back: .085, dip: 1.25, pull: .125, short: .3 };      // 手机：手从外侧多远贴着背面滑进来，机身先掀起几弧度；台面底下的东西：手先到台沿里侧、指头朝下多少，再伸进去；抽出来时先往怀里退 pull 这么远，竖着的那几样刚抽出来只有 short 这么高，升上来的路上长到全高（整张平着抽会从台面和茶杯里切过去）
  const OPEN = { cup: 'cupo', phone: 'phoneo', phonel: 'phoneo', plate: 'plateo', under: 'plateo', clasp: 'plateo', pinch: 'plateo', sheet: 'plateo', tray: 'tray' };      // 还没贴住时，手是张开的
  // 笔在手里的样子（手掌的坐标：x 朝指尖、y 朝手背、z 朝拇指那侧）：捏在哪一点、笔杆往哪边靠（虎口）、捏的地方离笔尖多远；hub：转起来时绕着哪一点；转起来时笔离指尖多远
  const PEN = { at: [.065, -.0394, .0159], back: [-.379, .576, .249], tip: .035, hub: [.073, -.039, .014], axis: [.8, -.6, 0], out: .027 };
  function carrier(vrm) {
    const v0 = vrm.meta?.metaVersion === '0' ? -1 : 1;
    const N = n => vrm.humanoid.getNormalizedBoneNode(n), S = {}; for (const s of ['left', 'right']) S[s] = { k: s === 'left' ? 1 : -1, U: N(s + 'UpperArm'), L: N(s + 'LowerArm'), H: N(s + 'Hand'), P: N(s + 'UpperArm').parent, w: 0, p: v(), q: q(), pose: null, pole: 0, elbow: v(), who: null, had: null, hadW: 0, f: 0, up: 0, lp: v(), lq: q(), fp: v(), fq: q() };      // who 这只手这一帧归哪样东西；had、lp、lq 上一帧归谁、手在哪；f、fp、fq 换东西时从哪滑过来、还剩几成；up 抬了多高
    const a = v(), b = v(), c = v(), d = v(), e = v(), el = v(), wr = v(), x = v(), y = v(), z = v(), n = v(), f = v(), m = new Matrix4(), qu = q(), ql = q(), qh = q(), r = q(), pq = q(), t0 = q(), up = v(), out = {}, hold = {}, V = { position: v(), quaternion: q(), scale: { y: 1 } }, B = v(), B1 = v(), bu = v(), bv = v(), bx = v(), bq = q(), hd = v(), UP = new Vector3(0, 1, 0), XX = new Vector3(1, 0, 0), HD = N('head');
    const twist = p => { let t = 2 * Math.atan2(p.x, p.w); if (t > Math.PI) t -= 2 * Math.PI; if (t < -Math.PI) t += 2 * Math.PI; return t; };
    const facing = (k, to, palm, o) => { x.copy(to).multiplyScalar(k).normalize(); y.copy(palm).negate().addScaledVector(x, palm.dot(x)).normalize(); z.crossVectors(x, y); return o.setFromRotationMatrix(m.makeBasis(x, y, z)); };      // 指头朝 to、掌心朝 palm 时，手的朝向
    const MIX = {}, near = (g, k) => { const u = smooth(.05, .5, k); if (u >= 1) return g; Object.assign(MIX, g); for (const n of ['edge', 'skin', 'nod', 'roll']) MIX[n] = mix(g.lay[n], g[n], u); MIX.pose = u > .8 ? g.pose : u > .45 ? 'phonei' : u > .12 ? 'phoneh' : g.lay.pose; return MIX; };      // 从托着边到整只手拿稳，中间是滑过去的
    // 手该在哪：O 是那样东西（或者它的替身）的位置和朝向；off 杯子用，手往外让多少
    function want(s, name, O, w, fwd, off = 0, k = 1) {
      const o = S[s], g0 = CARD[name + '_' + s[0]] ?? CARD[name], g = g0?.lay ? near(g0, k) : g0; if (w <= o.w) return;      // 两只手拿法不一样的，另写一份 _l、_r
      if (g) {
        const X = a.set(1, 0, 0).applyQuaternion(O.quaternion), V = b.set(0, g.lie ? 0 : 1, g.lie ? 1 : 0).applyQuaternion(O.quaternion), F = c.set(0, g.lie ? 1 : 0, g.lie ? 0 : 1).applyQuaternion(O.quaternion).multiplyScalar(g.face);
        d.copy(X).multiplyScalar(g.to[0] * o.k).addScaledVector(V, g.to[1]).normalize(); o.p.copy(O.position).addScaledVector(X, g.at[0] * o.k).addScaledVector(V, (g.low == null ? g.at[1] : mix(g.low, g.at[1], smooth(.4, 1, k))) * (g.lie ? 1 : O.scale.y)).addScaledVector(F, -g.thick / 2);      // low：刚拿起来时手在下面这里，端稳的过程里顺着边滑上去
        if (g.nod) { n.crossVectors(d, F); d.applyAxisAngle(n, g.nod * RAD); F.applyAxisAngle(n, g.nod * RAD); } if (g.roll) F.applyAxisAngle(d, -g.roll * o.k * RAD);
        o.p.addScaledVector(d, -(g.edge ?? EDGE) - off).addScaledVector(F, -(g.skin ?? SKIN)); facing(o.k * v0, d, F, o.q); o.pose = g.pose ?? 'pinch';
      } else if (name === 'cup') {                                 // 认杯口朝上的方向和她的正前方；把手偏向哪边，两只手就跟着绕过去一点（最多 skew 度），指尖总是停在把手两边
        up.set(0, 1, 0).applyQuaternion(O.quaternion); f.copy(fwd).addScaledVector(up, -fwd.dot(up)).normalize(); e.set(1, 0, 0).applyQuaternion(O.quaternion); const hx = f.dot(e), hy = d.crossVectors(f, e).dot(up), sk = Math.atan2(hy, hx), lim = CUP.skew * RAD; f.applyAxisAngle(up, clamp(sk, -lim, lim) * smooth(2.4, 1.2, Math.abs(sk))); const X = a.crossVectors(up, f).multiplyScalar(o.k), cs = Math.cos(CUP.turn * RAD), sn = Math.sin(CUP.turn * RAD);
        d.copy(f).multiplyScalar(cs).addScaledVector(X, sn); n.copy(X).multiplyScalar(-cs).addScaledVector(f, sn); o.p.copy(O.position).addScaledVector(up, CUP.y).addScaledVector(n, -CUP.x - CUP.out * off).addScaledVector(d, CUP.z - CUP.back * off); if (CUP.tilt) d.applyAxisAngle(b.crossVectors(d, up).normalize(), CUP.tilt * RAD); facing(o.k * v0, d, n, o.q); o.pose = 'cup';
      } else return; o.w = w; o.who = name;
    }
    // 东西现在在哪。竖着的那几样从台面底下抽出来：先往她怀里退，再翻上来
    const upOf = (g, Q, o) => o.set(0, g.lie ? 0 : 1, g.lie ? 1 : 0).applyQuaternion(Q);
    function tilt(p, angle, O) { const s = p.side === 'L' ? 1 : -1; bx.set(s * -PHONE.half, 0, 0).applyQuaternion(p.rq); bq.setFromAxisAngle(bv.set(0, 0, 1), s * angle); O.quaternion.copy(p.rq).multiply(bq); O.position.copy(p.r).add(bx).sub(bx.set(s * -PHONE.half, 0, 0).applyQuaternion(O.quaternion)); }      // 手机绕着另一侧的长边掀起来
    function place(name, p) {
      const O = p.obj, g = CARD[name], k = p.k;
      if (name === 'cup') { const s = smooth(0, 1, k); O.position.lerpVectors(p.r, p.to, smooth(.08, 1, k)); O.position.y = mix(p.r.y, p.to.y, smooth(0, .8, k)) + .022 * Math.sin(s * Math.PI); O.quaternion.slerpQuaternions(p.rq, p.toq, smooth(.12, 1, k)); if (p.tip > .01) sip(p, O); return; }
      if (name === 'phone') { tilt(p, PHONE.roll * smooth(...PHONE.lift, p.g), O); if (k) { const y0 = O.position.y; O.position.lerp(p.to, smooth(.04, 1, k)); O.position.y = mix(y0, p.to.y, smooth(0, .75, k)) + .02 * Math.sin(k * Math.PI); O.quaternion.slerp(p.toq, smooth(.05, 1, k)); } return; }
      if (!g || name === 'pen') return; const u = smooth(.18, 1, k), sc = g.lie ? 1 : mix(UNDER.short, 1, smooth(.34, .92, k)), h = g.half * sc; O.quaternion.slerpQuaternions(p.rq, p.toq, smooth(.06, .74, k)); O.scale.set(1, sc, 1);
      upOf(g, p.rq, bu); B.copy(p.r).addScaledVector(bu, -g.half - UNDER.pull * smooth(0, .36, k)); B1.copy(B).addScaledVector(UP, .15); upOf(g, p.toq, bv); bv.multiplyScalar(-g.half).add(p.to); const A0 = (1 - u) * (1 - u), A1 = 2 * u * (1 - u), A2 = u * u; bu.copy(B).multiplyScalar(A0).addScaledVector(B1, A1).addScaledVector(bv, A2); O.position.copy(bu).add(upOf(g, O.quaternion, bv).multiplyScalar(h));
    }
    // 喝：杯子跟着嘴走，不管手摆在哪、头转没转，杯沿都正好挨着下嘴唇（从前只照两只手的中间摆，杯沿顶在鼻子底下）
    function sip(p, O) { HD.updateWorldMatrix(true, false); B.set(0, CUP.lip[0], CUP.lip[1]).applyMatrix4(HD.matrixWorld); bu.set(0, 1, 0).applyQuaternion(O.quaternion); bv.set(0, 0, -1).transformDirection(HD.matrixWorld); bv.addScaledVector(bu, -bv.dot(bu)).normalize(); O.position.lerp(B.addScaledVector(bu, -CUP.rim[1]).addScaledVector(bv, -CUP.rim[0]), smooth(.1, .9, p.tip / CUP.full)); }
    // 手贴上去以前，跟着一个"替身"走：替身从旁边滑到东西上，跟东西重合时手也就贴住了。返回 { 往外让多少 }
    function ghost(name, p) {
      const g = CARD[name], G = p.g; V.scale.y = 1; if (name === 'cup') { V.position.copy(p.r); V.quaternion.copy(p.rq); return 1 - smooth(.56, .86, G); }
      if (name === 'phone') { tilt(p, mix(.62, PHONE.roll, smooth(.25, .5, G)), V); return PHONE.out * (1 - smooth(...PHONE.slide, G)); }
      const s = smooth(.62, .97, G), low = 1 - smooth(.46, .78, G), h0 = g?.half ?? 0; V.scale.y = !g || g.lie ? 1 : UNDER.short; const h = h0 * V.scale.y; upOf(g ?? CARD.slip, p.rq, bu); B.copy(p.r).addScaledVector(bu, -h0).addScaledVector(bu, -(g?.back ?? UNDER.back) * (1 - s)); B.y += ((g?.up ?? UNDER.up) + p.lip) * low + .05 * (1 - smooth(.44, .62, G)); bx.set(1, 0, 0).applyQuaternion(p.rq); V.quaternion.setFromAxisAngle(bx, UNDER.dip * (1 - s) * smooth(.2, .46, G)).multiply(p.rq); V.position.copy(B).add(upOf(g ?? CARD.slip, V.quaternion, bv).multiplyScalar(h)); return 0;
    }
    // 手机的挂绳：一颗小珠子坠着。手机竖起来它就垂下去、晃两下；一落回桌上就往原来的样子转，趁手还盖在上头，不等手走了再自己滑
    const bob = v(), an = v(), lie0 = v(), sq = q(), NONE = q();
    function dangle(p, desk, dt) {
      const s = p.obj.userData.strap, far = s.userData.end; if (!p.k && (!(p.g > 0) || p.down)) { p.bob = null; if (dt) s.quaternion.slerp(NONE, 1 - Math.exp(-dt * 6)); return; } s.updateWorldMatrix(true, false); s.getWorldPosition(an); const L = far.length(); if (!p.bob) { p.bob = v().copy(far).applyMatrix4(s.matrixWorld); p.bv = v(); }
      for (let i = 0, n = Math.max(1, Math.ceil(dt * 120)); dt && i < n; i++) { const h = Math.min(dt, .1) / n; p.bv.multiplyScalar(Math.exp(-h * 5)); p.bv.y -= 9.8 * h; bob.copy(p.bob); p.bob.addScaledVector(p.bv, h); if (desk && an.y - desk.y < .12) p.bob.y = Math.max(p.bob.y, desk.y + .007); p.bob.sub(an).setLength(L).add(an); p.bv.subVectors(p.bob, bob).divideScalar(h); if (p.bv.length() > 2.5) p.bv.setLength(2.5); }
      s.parent.getWorldQuaternion(sq).invert(); s.quaternion.setFromUnitVectors(lie0.copy(far).normalize(), bob.subVectors(p.bob, an).applyQuaternion(sq).normalize());
    }
    // 空着的手从茶杯、鼠标上头过去：离得近了就抬高，走开了自己落下来
    function hop(p, Q, k, desk) {
      let lift = 0; if (!desk?.bumps) return 0; hd.set(k, 0, 0).applyQuaternion(Q); for (const o of desk.bumps) for (let i = 0; i < 5; i++) { const t = i * .042, X = p.x + hd.x * t - o.x, Z = p.z + hd.z * t - o.z, D = Math.hypot(X, Z), low = p.y + hd.y * t - (i > 2 ? .016 : .024); lift = Math.max(lift, (desk.y + o.h + .012 - low) * smooth(o.r + .105, o.r + .042, D)); } return lift;
    }
    function solve(o) {
      o.U.getWorldPosition(a); o.L.getWorldPosition(b); o.H.getWorldPosition(c); o.U.getWorldQuaternion(qu); o.L.getWorldQuaternion(ql); o.H.getWorldQuaternion(qh); const la = a.distanceTo(b), lb = b.distanceTo(c), tw0 = twist(r.copy(ql).invert().multiply(qh));
      d.copy(o.p).sub(a); const D = Math.min(Math.max(d.length(), .06), la + lb - .002); d.normalize(); e.subVectors(b, a); e.addScaledVector(d, -e.dot(d)); if (e.lengthSq() < 1e-8) e.set(0, -1, 0).addScaledVector(d, d.y); e.normalize(); if (o.pole > .001) { el.copy(o.elbow).addScaledVector(d, -d.dot(o.elbow)).normalize(); e.lerp(el, o.pole).normalize(); }      // 手伸到台沿底下时，肘往下、往外、往后，不往胸口夹
      const cs = Math.min(1, Math.max(-1, (la * la + D * D - lb * lb) / (2 * la * D))); el.copy(a).addScaledVector(d, la * cs).addScaledVector(e, la * Math.sqrt(1 - cs * cs)); wr.copy(a).addScaledVector(d, D);
      qu.premultiply(r.setFromUnitVectors(x.subVectors(b, a).normalize(), y.subVectors(el, a).normalize())); ql.premultiply(r.setFromUnitVectors(x.subVectors(c, b).normalize(), y.subVectors(wr, el).normalize())); qh.copy(o.q);
      ql.multiply(r.setFromAxisAngle(x.set(1, 0, 0), (twist(t0.copy(ql).invert().multiply(qh)) - tw0) * .5));      // 手腕多拧的那点，前臂分走一半
      if (o.w < .95) { t0.copy(ql).invert().multiply(qh); x.set(o.k * v0, 0, 0).applyQuaternion(t0); const w0 = Math.acos(clamp(x.x * o.k * v0, -1, 1)); if (w0 > 1.13) qh.copy(ql).multiply(r.setFromAxisAngle(y.set(0, -o.k * v0 * x.z, o.k * v0 * x.y).normalize(), (1.13 + .23 * (1 - Math.exp((1.13 - w0) / .23)) - w0) * (1 - smooth(.6, .95, o.w)))).multiply(t0); }      // 刚要拿、刚松手的半路，手的朝向一半归东西、一半归新动作，会拧成对折：手腕最多弯到 78 度
      o.P.getWorldQuaternion(pq); o.U.quaternion.copy(pq.invert()).multiply(qu); o.L.quaternion.copy(qu.invert()).multiply(ql); o.H.quaternion.copy(ql.invert()).multiply(qh); o.U.updateWorldMatrix(false, true);
    }
    return {
      reach(props, fwd, desk, dt) {
        if (props.phone?.obj.userData.strap) dangle(props.phone, desk, dt ?? 0);
        vrm.scene.userData.sip = Math.min(1, (props.cup?.tip ?? 0) / CUP.full) * (props.cup?.k ?? 0);      // 杯子送到嘴边几成：胸前那缕头发要知道
        for (const s in S) { S[s].w = 0; S[s].who = null; S[s].pose = null; S[s].busy = 0; S[s].load = null; S[s].pole = 0; S[s].elbow.crossVectors(UP, fwd).multiplyScalar(.6 * S[s].k).addScaledVector(UP, -1).addScaledVector(fwd, -.5); }
        for (const name in props) {
          const p = props[name], two = p.g > 0, load = two && (p.k || !p.at) ? p : null; if (!p.k && !two || p.drop != null) continue; if (two) place(name, p); else if (!p.obj.visible) continue;
          const side = p.side === 'L' ? 'left' : 'right', other = side === 'left' ? 'right' : 'left', far = two && !p.k, off = far ? ghost(name, p) : 0, O = far ? V : p.obj; let w = two ? smooth(0, .5, p.g) : smooth(CARD[name]?.late ?? 0, 1, p.k); if (two && !p.at) { const t = smooth(0, .4, p.g) * (1 - smooth(.35, .95, p.k)); S[side].pole = Math.max(S[side].pole, t); if (p.m > .02) S[other].pole = Math.max(S[other].pole, t * p.m); }
          if (name === 'pen') { const t = (p.spin ?? 0) % (2 * Math.PI); p.whirl = smooth(0, .7, Math.min(t, 2 * Math.PI - t)); if (two && p.k < 1) { if (!far) ghost(name, { ...p, g: 1 - .5 * smooth(0, .6, p.k) }); want(side, 'pen', V, w * (1 - smooth(.4, 1, p.k)), fwd); } if (p.k || p.g > .8) S[side].pose = p.whirl > .25 ? 'twirl' : 'pen'; continue; }
          want(side, name, O, w, fwd, off, p.k); if (name === 'phone' && p.k !== p.pk) { p.down = p.k < (p.pk ?? 0); p.pk = p.k; } if (name === 'phone' && p.down && S[side].pose === 'phone' && p.k < .43) S[side].pose = 'phonei';      // 往回放：指尖早一点从边框上松开，落桌时就是平托着的
          if (far && p.g < .9 && S[side].pose) S[side].pose = OPEN[S[side].pose] ?? S[side].pose; if (far) S[side].busy = smooth(.38, .62, p.g); else S[side].busy = 1;
          if (S[side].who === name) S[side].load = load; if (p.m > .02) { const j = smooth(.34, .78, p.m); want(other, name, O, w * (name === 'cup' ? smooth(.05, .42, p.m) : smooth(.2, .75, p.m)), fwd, name === 'cup' ? Math.max(off, 1 - j) : off, p.k); if (S[other].who === name) S[other].load = load; if (S[other].pose && (far && p.g < .9 || p.m < .8 && name === 'cup')) S[other].pose = OPEN[S[other].pose] ?? S[other].pose; S[other].busy = S[side].busy; }
          if (name === 'cup' && p.tip > .1) for (const s in S) if (S[s].pose === 'cup') S[s].pose = 'sip';
        }
        for (const s of ['left', 'right', 'left']) {               // 胳膊够不到那么远：东西往她这边让一点，手和东西不分家
          const o = S[s], p = o.load; if (!p || o.w < .5 || p.side !== (s === 'left' ? 'L' : 'R') && !(p.m > .9)) continue; o.U.getWorldPosition(a); o.L.getWorldPosition(b); o.H.getWorldPosition(c); const D = o.p.distanceTo(a), far = D - a.distanceTo(b) - b.distanceTo(c) + .003; if (far <= 0) continue; d.subVectors(a, o.p).multiplyScalar(far / D * (p.at ? smooth(0, p === props.phone || p.rush ? .3 : .12, p.k) : smooth(.3, .8, p.g))); p.obj.position.add(d); for (const t in S) if (S[t].load === p) S[t].p.add(d);
        }
        for (const s in S) {
          const o = S[s]; o.H.updateWorldMatrix(true, false); const free = 1 - o.busy; if (o.w > .001) { o.p.lerpVectors(o.H.getWorldPosition(c), o.p, o.w); o.q.copy(o.H.getWorldQuaternion(qh).slerp(o.q, o.w)); } else { o.H.getWorldPosition(o.p); o.H.getWorldQuaternion(o.q); }
          // 手里换了一样东西（手机刚放下，牌子又来了），或者东西一下子没了：从手刚才那儿滑过去，不是一帧跳到。记的是肩膀的坐标，她转身、走动都跟着
          if (o.who !== o.had && o.hadW > .02) { o.f = 1; o.fp.copy(o.lp); o.fq.copy(o.lq); } o.had = o.who; o.hadW = o.w; if (o.f > 0) { o.f = Math.max(0, o.f - (dt ?? 1) / .18); const u = smooth(0, 1, o.f); o.p.lerp(bu.copy(o.fp).applyMatrix4(o.P.matrixWorld), u); o.q.slerp(bq.copy(o.P.getWorldQuaternion(pq)).multiply(o.fq), u); }
          const over = free ? hop(o.p, o.q, o.k, desk) * free : 0, lift = o.up = dt == null ? over : Math.min(over, o.up + dt * 2.7); if (lift > 1e-4) o.p.y += lift; if (o.w > .001 || lift > 1e-4 || o.f > 0) solve(o);      // 抬手有快慢：一帧最多四五厘米，不然从台沿底下横着靠过来会一下子弹到杯子上头
          if (o.w > .02) { o.lp.copy(o.H.getWorldPosition(c)).applyMatrix4(m.copy(o.P.matrixWorld).invert()); o.lq.copy(o.P.getWorldQuaternion(pq).invert()).multiply(o.H.getWorldQuaternion(qh)); } out[s] = o.w > .06 || o.pose === 'pen' || o.pose === 'twirl' ? o.pose : null; hold[s] = o.w;
        } out.hold = hold; return out;
      },
      pen(props) {                                                 // 拇指、食指、中指三点捏着，笔杆靠在虎口。转笔（spin）的时候笔离开虎口，贴着指尖打转，不从手里穿
        const p = props?.pen; if (!p?.k && !(p?.g > .8) || !p.obj.visible) return; const o = S[p.side === 'L' ? 'left' : 'right'], w = p.whirl ?? 0; o.H.updateWorldMatrix(true, false); o.H.getWorldQuaternion(qh); a.set(PEN.at[0] * o.k, PEN.at[1], PEN.at[2]); b.set(PEN.back[0] * o.k, PEN.back[1], PEN.back[2]).normalize(); r.setFromUnitVectors(up.set(0, 1, 0), b);
        c.copy(a).addScaledVector(b, .055 - PEN.tip); if (w) { d.set(PEN.axis[0] * o.k, PEN.axis[1], PEN.axis[2]).normalize(); e.copy(b).addScaledVector(d, -b.dot(d)).normalize(); t0.setFromAxisAngle(d, p.spin * o.k).multiply(pq.setFromUnitVectors(up, e)); r.slerp(t0, w); c.lerp(a.set(PEN.hub[0] * o.k, PEN.hub[1], PEN.hub[2]).addScaledVector(d, PEN.out), w); }
        p.obj.quaternion.copy(qh).multiply(r); o.H.getWorldPosition(p.obj.position).add(c.applyQuaternion(qh));
      },
    };
  }
  return { carrier };
})();

const arms_ = (() => {
  const { Matrix4, Quaternion, Vector3 } = THREE;
  // 胳膊和手指不进裙子。站着、走着、坐下去、站起来，小臂、手腕、手指离裙面近了，就把整条胳膊从肩膀往外让一点，指尖还碰着的话手腕再顺着裙面偏一点；让得刚好，手像贴着裙子放着。
  //   arms(vrm, { K, dt, hold, walk })   每帧一次：骨头姿势都写好以后、humanoid.update 之前。K 坐下几成；hold = { left, right } 正拿着东西、按在桌上的手不动它（0~1）；now 坐姿那份一口气算完，不分摊（看模型的网页用）；walk 正走着（见 steady）
  // 裙子多大不是估的，从网格上量。站着的裙子上窄下宽，记成一圈一圈：每个方向、每个高度，最外面那层离轴多远（花和蝴蝶结也算）；坐着的裙子是铺开的，分成两厘米一格的小方块，每格记离裙面多远，里头是负的。
  // 裙摆飘到哪，按那十二条链子现在的位置跟着挪。
  const v = () => new Vector3(), q = () => new Quaternion(), clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const H = .02, NX = 64, NY = 38, NZ = 68, OX = -.63, OY = -.5, OZ = -.56, REACH = 4, DEEP = -.09, N = NX * NY * NZ, at = (i, j, k) => i + NX * (j + NY * k);      // 坐着那份：格子多大、几格、从哪开始（髋骨的坐标，米）
  const TH = 360, RN = 136, RY = -.50, RD = .005;      // 站着那份：一圈几格、几层、从多低开始、一层多高
  const GAP = .004, GAP1 = .005;      // 离裙面至少留多少：坐着 / 站着
  // 坐着时查哪几个点：在前臂上走到几成 / 在手上往指尖多远、往拇指那侧偏多少，那里有多粗
  const ARM = [[.45, .040], [.72, .038], [.93, .040]], HAND = [[.03, 0, .019], [.07, .026, .015], [.07, -.026, .013], [.115, .018, .011], [.115, -.018, .010], [.15, 0, .008]];
  // 站着时查真的指节：每一节那里有多粗；TIP 是最后一节往前再走多远到指肚（食指、中指、无名指、小指、拇指，从网格上量的）
  const FINGERS = ['Index', 'Middle', 'Ring', 'Little'], TIP = [.0145, .019, .0147, .0112, .0132];

  // pts：裙面上的点（髋骨的坐标，一串 x y z）→ 每格离裙面多远
  //   一口气算完要几十毫秒，世界里会顿一下，所以写成一段一段的：站着那份在开门前一口气算完（whole），坐着那份分摊到几十帧里，每帧走一小段
  const whole = g => { let r; do r = g.next(); while (!r.done); return r.value; };
  function* field(pts) {
    const F = new Float32Array(N).fill(1), top = new Float32Array(NX * NZ).fill(-9), seen = new Set(), n = pts.length / 3;
    for (let i = 0; i < n; i++) {
      if (seen.size % 700 === 699) { seen.add(-1 - i); yield; }
      const x = pts[i * 3], y = pts[i * 3 + 1], z = pts[i * 3 + 2], I = Math.round((x - OX) / H), K = Math.round((z - OZ) / H); if (I >= 0 && I < NX && K >= 0 && K < NZ) { const c = I + NX * K; if (y > top[c]) top[c] = y; }
      const a = Math.round((x - OX) / H * 1.6), b = Math.round((y - OY) / H * 1.6), c = Math.round((z - OZ) / H * 1.6), id = a + 256 * (b + 256 * c); if (seen.has(id)) continue; seen.add(id);       // 挨得太近的点算一个就够
      const i0 = Math.max(0, I - REACH), i1 = Math.min(NX - 1, I + REACH), J = Math.round((y - OY) / H), j0 = Math.max(0, J - REACH), j1 = Math.min(NY - 1, J + REACH), k0 = Math.max(0, K - REACH), k1 = Math.min(NZ - 1, K + REACH);
      for (let k = k0; k <= k1; k++) { const dz = OZ + k * H - z; for (let j = j0; j <= j1; j++) { const dy = OY + j * H - y, s = dz * dz + dy * dy; for (let i = i0, o = at(i0, j, k); i <= i1; i++, o++) { const dx = OX + i * H - x, d = s + dx * dx; if (d < F[o]) F[o] = d; } } }
    }
    yield;
    // 哪边算里头：从上往下看，裙面底下全算里头（裙子上窄下宽，正好）。漏掉的小格子拿周围的补
    for (let k = 0; k < NZ; k++) { let a = -1, b = -1; for (let i = 0; i < NX; i++) if (top[i + NX * k] > -9) { if (a < 0) a = i; b = i; } for (let i = a; a >= 0 && i <= b; i++) if (top[i + NX * k] === -9) { let m = -9; for (let r = 1; r < 14 && m === -9; r++) for (const [p, s] of [[i - r, k], [i + r, k], [i, k - r], [i, k + r]]) if (p >= 0 && p < NX && s >= 0 && s < NZ) m = Math.max(m, top[p + NX * s]); top[i + NX * k] = m; } }
    for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const o = at(i, j, k), d = Math.sqrt(F[o]), inn = OY + j * H < top[i + NX * k]; F[o] = inn ? Math.max(DEEP, -d) : Math.min(.09, d); } yield;
    // 抹平一点：褶子的小起伏不该让胳膊跟着抖
    const G = new Float32Array(N); for (let pass = 0; pass < 2; pass++) for (const [s, m, c] of [[1, NX, 0], [NX, NY, 1], [NX * NY, NZ, 2]]) { G.set(F); for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const t = c ? c > 1 ? k : j : i; if (!t || t === m - 1) continue; const o = at(i, j, k); F[o] = G[o] * .5 + (G[o - s] + G[o + s]) * .25; } yield; }
    return F;
  }
  function read(F, x, y, z) { // 三线性插值；格子外头当作离得很远
    const a = (x - OX) / H, b = (y - OY) / H, c = (z - OZ) / H; if (a < 0 || b < 0 || c < 0 || a >= NX - 1 || b >= NY - 1 || c >= NZ - 1) return .09; const i = a | 0, j = b | 0, k = c | 0, u = a - i, w = b - j, t = c - k, o = at(i, j, k), A = NX, B = NX * NY, f = o => F[o] + (F[o + 1] - F[o]) * u, g = o => { const p = f(o); return p + (f(o + A) - p) * w; }, p = g(o); return p + (g(o + B) - p) * t;
  }
  const sleeve = m => { const { skinIndex: si, skinWeight: sw } = m.geometry.attributes, arm = m.skeleton.bones.map(b => /Arm|Hand|Shoulder|elbow|cuff|tuck|crook|lapel|wing|head|neck/i.test(b.name)); return i => { let w = 0; for (let j = 0; j < 4; j++) if (arm[si.getComponent(i, j)]) w += sw.getComponent(i, j); return w > .2; }; };      // 袖子、披肩、头上的饰品不算裙子
  // 站着的裙子记成一圈一圈
  function* ring(cloth, h, K = 0) {      // K：坐下几成时的样子（裙子坐下是网格自己变形，不靠骨头）。一口气算完要几十毫秒，所以也写成一段一段的
    const R = new Float32Array(TH * RN), put = (a, y, r) => { const o = y * TH + ((a % TH) + TH) % TH; if (y >= 0 && y < RN && r > R[o]) R[o] = r; };
    for (const m of cloth) { const P = m.geometry.attributes.position, X = m.geometry.index, n = P.count, A = new Float32Array(n), Y = new Float32Array(n), D = new Float32Array(n), mine = sleeve(m), M = K ? m.geometry.morphAttributes.position?.[m.morphTargetDictionary?.sit ?? 0] : null; for (let i = 0; i < n; i++) { if (i % 9000 === 8999) yield; _p.fromBufferAttribute(P, i); if (M) _p.addScaledVector(_n.fromBufferAttribute(M, i), K); _p.applyMatrix4(h); A[i] = Math.atan2(_p.x, _p.z) / (2 * Math.PI) * TH; Y[i] = (_p.y - RY) / RD; D[i] = _p.y > .19 || mine(i) ? -1 : Math.hypot(_p.x, _p.z); if (D[i] > 0) put(Math.round(A[i]), Math.round(Y[i]), D[i]); }
      for (let t = 0; t < X.count; t += 3) { if (t % 36000 === 35997) yield; const a = X.getX(t), b = X.getX(t + 1), c = X.getX(t + 2); if (!(D[a] > 0 && D[b] > 0 && D[c] > 0)) continue; const y0 = Math.max(0, Math.ceil(Math.min(Y[a], Y[b], Y[c]))), y1 = Math.min(RN - 1, Math.floor(Math.max(Y[a], Y[b], Y[c]))); if (y1 < y0) continue; const near = x => { let d = x - A[a]; if (d > TH / 2) d -= TH; if (d < -TH / 2) d += TH; return A[a] + d; }, B = near(A[b]), C = near(A[c]), k = (B - A[a]) * (Y[c] - Y[a]) - (C - A[a]) * (Y[b] - Y[a]); if (Math.abs(k) < 1e-7) continue;
        for (let y = y0; y <= y1; y++) for (let x = Math.ceil(Math.min(A[a], B, C)); x <= Math.max(A[a], B, C); x++) { const u = ((x - A[a]) * (Y[c] - Y[a]) - (C - A[a]) * (y - Y[a])) / k, v = ((B - A[a]) * (y - Y[a]) - (x - A[a]) * (Y[b] - Y[a])) / k; if (u >= -.01 && v >= -.01 && u + v <= 1.01) put(x, y, D[a] + (D[b] - D[a]) * u + (D[c] - D[a]) * v); } } }
    const each = f => { const S = R.slice(); for (let y = 0; y < RN; y++) for (let x = 0; x < TH; x++) f(S, y * TH + x, x, y); }, get = (S, x, y) => y < 0 || y >= RN ? 0 : S[y * TH + (x + TH) % TH];
    yield; for (let k = 0; k < 6; k++) each((S, o, x, y) => { if (!S[o]) R[o] = Math.max(get(S, x - 1, y), get(S, x + 1, y), get(S, x, y - 1), get(S, x, y + 1)); });      // 漏掉的格子拿旁边的补
    each((S, o, x, y) => { if (!y || y === RN - 1) return; let s = 0; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) s += get(S, x + a, y + b); R[o] = Math.max(s / 9, S[o] - .003); });      // 抹平一点，褶子的小起伏不让胳膊跟着抖
    return R;
  }
  // 离站着的裙面多远：外头是正的，里头是负的
  function skirt(R, x, y, z) {
    const r = Math.hypot(x, z), a = (Math.atan2(x, z) / (2 * Math.PI) + 1) * TH, b = (y - RY) / RD; if (b < 2 || b >= RN - 3) return .09; const i = Math.floor(a), j = Math.floor(b), u = a - i, w = b - j, f = (p, q) => R[q * TH + p % TH], g = q => f(i, q) + (f(i + 1, q) - f(i, q)) * u, c = g(j) + (g(j + 1) - g(j)) * w; if (!(c > .02)) return .09;
    const sy = (g(j + 3) - g(j - 2)) / (5 * RD), sa = (f(i + 3, j) - f(i + TH - 2, j)) / (10 * Math.PI / TH) / c; return Math.min(.09, (r - c) / Math.hypot(1, Math.min(2, Math.abs(sy)), Math.min(1.5, Math.abs(sa))));
  }
  const all = new WeakMap(), _m = new Matrix4(), _p = v(), _n = v(), _a = v(), _b = v(), _c = v(), _s = v(), _x = v(), _z = v(), _q = q(), _r = q(), _t = q(), _w = q(), P = Array.from({ length: ARM.length + HAND.length }, v);
  function setup(vrm) {
    let o = all.get(vrm); if (o) return o; const raw = n => vrm.humanoid.getRawBoneNode(n), nor = n => vrm.humanoid.getNormalizedBoneNode(n), hips = raw('hips'), cloth = []; vrm.scene.traverse(m => { if (m.isSkinnedMesh && /^(dress|deco)$/.test(m.name)) cloth.push(m); });
    o = { hips, cloth, inv: new Matrix4(), stand: null, sit: null, wait: 0, side: {}, chains: [] };
    for (const [s, k] of [['left', 1], ['right', -1]]) { const F = FINGERS.map(f => ['Proximal', 'Intermediate', 'Distal'].map(j => nor(s + f + j))), T = ['Metacarpal', 'Proximal', 'Distal'].map(j => nor(s + 'Thumb' + j)), pt = (b, r, far = 0, from = null) => ({ b, r, far, from, p: v() });
      o.side[s] = { k, U: nor(s + 'UpperArm'), L: nor(s + 'LowerArm'), H: nor(s + 'Hand'), c: v(), go: v(), h: v(), gh: v(), fresh: true, n: v(), uo: q(), ub: q(), ho: q(), hb: q(), wrote: false,
        palm: [...F.filter((_, i) => i !== 1).map(f => pt(f[0], .010)), pt(T[0], .013)].filter(x => x.b), tips: [...F.flatMap((f, i) => [pt(f[1], .0075), pt(f[2], .0065), pt(f[2], .0055, TIP[i], f[1])]), pt(T[1], .009), pt(T[2], .0075), pt(T[2], .0065, TIP[4], T[1])].filter(x => x.b) }; }
    if (!cloth.length) { all.set(vrm, o); return o; } const bones = cloth[0].skeleton.bones, inv = cloth[0].skeleton.boneInverses, h = inv[bones.indexOf(hips)], where = b => v().setFromMatrixPosition(_m.copy(inv[bones.indexOf(b)]).invert()).applyMatrix4(h);
    o.stand = whole(ring(cloth, h)); o.mid = [o.stand]; o.job2 = (function* () { for (const K of [.35, .7, 1]) o.mid.push(yield* ring(cloth, h, K)); })();      // 站着：直接用绑定时的形状，不用算蒙皮。坐下途中那几份，开门以后每帧算一小段
    for (let k = 0; ; k++) { const L = []; for (let i = 0; ; i++) { const b = bones.find(x => x.name === `skirt${k}_${i}`); if (!b) break; L.push({ b, p: where(b), d: v() }); } if (!L.length) break; o.chains.push({ L, a: Math.atan2(L[2]?.p.x ?? L[0].p.x, L[2]?.p.z ?? L[0].p.z) }); } o.chains.sort((a, b) => a.a - b.a); all.set(vrm, o); return o;
  }
  // 坐着：等她坐稳了，照当时的样子量一次（分摊到几十帧）
  function* seated(o) { const pts = []; for (const m of o.cloth) { const p = m.geometry.attributes.position, mine = sleeve(m); m.updateMatrixWorld(true); for (let i = 0; i < p.count; i += 2) { if (i % 4000 === 3998) { yield; m.updateMatrixWorld(true); } if (p.getY(i) > 1.12 || mine(i)) continue; m.getVertexPosition(i, _p).applyMatrix4(m.matrixWorld).applyMatrix4(o.inv); if (_p.y < .15 && _p.y > OY - .1) pts.push(_p.x, _p.y, _p.z); } yield; } return yield* field(pts); }
  function sway(o) { const old = o.swung; o.swung = true; for (const c of o.chains) for (const j of c.L) { _s.setFromMatrixPosition(j.b.matrixWorld).applyMatrix4(o.inv).sub(j.p); _s.y = 0; j.w ??= v(); j.d.copy(_s); if (old) { _x.subVectors(_s, j.w).clampLength(0, .03); j.d.add(_x); } j.w.copy(_s); } }      // 裙摆现在飘开了多少。骨头上还是上一帧的位置，照它走的方向多估一帧，不然甩得快时手总慢一拍
  function drift(o, p, out) { const C = o.chains, n = C.length; out.set(0, 0, 0); if (!n) return out; const a = Math.atan2(p.x, p.z); let i = 0; while (i < n && C[i].a <= a) i++; const A = C[(i + n - 1) % n], B = C[i % n], span = ((B.a - A.a) + Math.PI * 4) % (Math.PI * 2) || 1, t = clamp((((a - A.a) + Math.PI * 4) % (Math.PI * 2)) / span); for (const [c, w] of [[A, 1 - t], [B, t]]) { const L = c.L; let k = 0; while (k < L.length - 2 && L[k + 1].p.y > p.y) k++; const u = clamp((L[k].p.y - p.y) / (L[k].p.y - L[k + 1].p.y)); out.addScaledVector(L[k].d, w * (1 - u)).addScaledVector(L[k + 1].d, w * u); } return out; }
  const LEVEL = [0, .35, .7, 1];
  const dist = (o, K, p) => {
    if (K >= 1) return o.sit ? read(o.sit, p.x, p.y, p.z) : skirt(o.stand, p.x, p.y, p.z); drift(o, p, _z); const x = p.x - _z.x, z = p.z - _z.z; if (!K) return skirt(o.stand, x, p.y, z); if (o.mid.length < 4) return (1 - K) * skirt(o.stand, x, p.y, z) + K * (o.sit ? read(o.sit, x, p.y, z) : skirt(o.stand, x, p.y, z));
    let i = 0; while (i < 2 && K > LEVEL[i + 1]) i++; const t = (K - LEVEL[i]) / (LEVEL[i + 1] - LEVEL[i]), a = skirt(o.mid[i], x, p.y, z), b = skirt(o.mid[i + 1], x, p.y, z); return a + (b - a) * t; };
  function slope(o, K, p, out) { const e = .012, g = (x, y, z) => dist(o, K, _x.set(p.x + x, p.y + y, p.z + z)); out.set(g(e, 0, 0) - g(-e, 0, 0), g(0, e, 0) - g(0, -e, 0), g(0, 0, e) - g(0, 0, -e)); if (out.length() < .004) out.set(p.x, .25 * Math.hypot(p.x, p.z), p.z); return out.normalize(); }      // 往哪边让最近；陷得太深看不出来时就朝外

  // 从 0 开始一点点加大角度，找头一个全都露在外面的；再在那一小段里对半分几次，找准。找不到就用露得最多的
  function least(clear, max, step) { let a = 0, best = clear(0), at = 0; if (best >= 0) return [0, true]; for (let x = step; x <= max + 1e-6; x += step) { const c = clear(x); if (c >= 0) { let lo = a, hi = x; for (let i = 0; i < 5; i++) { const m = (lo + hi) / 2; if (clear(m) >= 0) hi = m; else lo = m; } return [hi, true]; } if (c > best) { best = c; at = x; } a = x; } return [at, false]; }      // [多大, 找到没有]
  const MAXU = 1.1, MAXH = .62, D1 = v(), D2 = v(), W1 = v(), AX = v(), AH = v(), Q1 = q(), Q2 = q();
  // 站着、走着、起身、坐下：只往外这一个方向让，不会摸错方向。先看小臂和手掌，再看手指：手腕能偏的先偏手腕，不够再把胳膊往外抬
  function aside(o, A, K, S, E, W) {
    const k = A.k; knuckles(o, A);
    const mid = A.palm[0]?.p ?? W; D1.subVectors(mid, W).normalize(); const x = Math.max(k * mid.x, .03), z = Math.max(mid.z, -.35 * x); A.n.set(k * x, 1.1 * K * Math.hypot(x, z), z).normalize();      // 往外：髋的轴心到手的方向（坐着的裙子是平铺的，越坐下越往上）。手摆到身后时还是主要往侧面让，不往背后推
    AX.subVectors(W, S); AX.cross(A.n); if (AX.lengthSq() < 1e-6) return; AX.normalize(); ARM.forEach(([t], i) => P[i].lerpVectors(E, W, t));
    const gap = GAP1 + A.quick + (K > 0 ? .004 + .0095 * Math.min(1, 4 * K * (1 - K)) : 0), see = (p, r) => dist(o, K, p) - r - gap, move = (p, out) => out.copy(p).sub(S).applyQuaternion(Q1).add(S);
    const low = a => { Q1.setFromAxisAngle(AX, a); let c = 9; for (let i = 0; i < ARM.length && c > -.03; i++) c = Math.min(c, see(move(P[i], _p), ARM[i][1])); c = Math.min(c, see(move(W, _p), .02)); for (const t of A.palm) c = Math.min(c, see(move(t.p, _p), t.r)); return c; };
    const wrist = () => { move(W, W1); AH.copy(D1).applyQuaternion(Q1).cross(A.n); if (AH.lengthSq() < 1e-6) AH.set(0, 0, k); AH.normalize(); }, high = b => { Q2.setFromAxisAngle(AH, b); let c = 9; for (const t of A.tips) c = Math.min(c, see(move(t.p, _p).sub(W1).applyQuaternion(Q2).add(W1), t.r)); return c; };
    let [u] = least(low, MAXU, .07), b, ok; Q1.setFromAxisAngle(AX, u); wrist(); [b, ok] = least(high, MAXH, .08);
    if (!ok) { const at = u; u += least(a => { Q1.setFromAxisAngle(AX, at + a); wrist(); return high(MAXH); }, .8, .06)[0]; Q1.setFromAxisAngle(AX, u); wrist(); [b] = least(high, MAXH, .08); }
    A.go.copy(AX).multiplyScalar(u); A.gh.copy(AH).multiplyScalar(b); A.deep = Math.max(0, -low(0)); for (const [k, x, a] of [['su', u, AX], ['sb', b, AH]]) { const s = A[k] ??= { top: 0, x: 0, v: 0, ax: v() }; s.need = x; s.ax.copy(a); }
  }
  function knuckles(o, A) { for (const L of [A.palm, A.tips]) for (const t of L) { t.p.setFromMatrixPosition(t.b.matrixWorld).applyMatrix4(o.inv); if (t.far) { _a.setFromMatrixPosition(t.from.matrixWorld).applyMatrix4(o.inv); _a.subVectors(t.p, _a).normalize(); t.p.addScaledVector(_a, t.far); } } }      // 指节现在都在哪（弯了多少用上一帧的，手型是慢慢变的）
  // 坐稳了：找陷得最深的那一点，绕肩膀转到它刚好出来，再查一遍；指尖还陷着就把手腕抬一点
  function above(o, A, K, S, E, W, inv) {
    _q.copy(inv).multiply(A.H.getWorldQuaternion(_r)); _a.set(A.k, 0, 0).applyQuaternion(_q); _b.set(0, 0, 1).applyQuaternion(_q); ARM.forEach(([t], i) => P[i].lerpVectors(E, W, t)); HAND.forEach(([x, z], i) => P[ARM.length + i].copy(W).addScaledVector(_a, x).addScaledVector(_b, z)); const R = q(); let deep = 0;
    for (let it = 0; it < 9; it++) {
      let best = 0, bi = -1; for (let i = 0; i < P.length; i++) { _p.copy(P[i]).sub(S).applyQuaternion(R).add(S); const r = i < ARM.length ? ARM[i][1] : HAND[i - ARM.length][2], d = r + GAP + A.quick - dist(o, K, _p); if (d > best) { best = d; bi = i; } } if (!it) deep = best; if (bi < 0 || best < 5e-4) break;
      _p.copy(P[bi]).sub(S).applyQuaternion(R).add(S); slope(o, K, _p, _n); _s.copy(_p).sub(S); _c.crossVectors(_s, _n); const l = _c.length(); if (l < .05) break; R.premultiply(_r.setFromAxisAngle(_c.divideScalar(l), Math.min(.2, best / l * 1.02)));
    }
    if (R.w < 0) R.set(-R.x, -R.y, -R.z, -R.w); const m = Math.hypot(R.x, R.y, R.z), ang = 2 * Math.atan2(m, R.w); A.go.set(R.x, R.y, R.z).multiplyScalar(m > 1e-6 ? ang / m : 0); A.gh.set(0, 0, 0); A.deep = deep;
    knuckles(o, A); const put = p => _p.copy(p).sub(S).applyQuaternion(R).add(S); let low = 0, t0 = null; for (const t of A.tips) { const c = dist(o, K, put(t.p)) - t.r - A.quick; if (c < low) { low = c; t0 = t; } } if (!t0) return; slope(o, K, put(t0.p), _n); W1.copy(put(W)); AH.copy(put(t0.p)).sub(W1).cross(_n); if (AH.lengthSq() < 1e-8) return; AH.normalize();
    const [b] = least(a => { Q2.setFromAxisAngle(AH, a); let c = 9; for (const t of A.tips) c = Math.min(c, dist(o, K, put(t.p).sub(W1).applyQuaternion(Q2).add(W1)) - t.r - A.quick); return c; }, .4, .05); A.gh.copy(AH).multiplyScalar(b);
  }
  const spin = (node, r, T, inv) => { const w = r.length(); if (w < 1e-4) return; _r.setFromAxisAngle(_c.copy(r).divideScalar(w), w); _r.premultiply(T).multiply(inv); node.getWorldQuaternion(_q).premultiply(_r); node.parent.getWorldQuaternion(_w).invert(); node.quaternion.copy(_w.multiply(_q)); node.updateWorldMatrix(false, true); };      // r 是髋的坐标里转多少，换到骨头自己的坐标

  // 两手叠着：上面那只手永远照固定的相对位置搁在下面那只的手背上。两条胳膊各走各的、又各自被裙子顶开，不这么管手指就会扎进另一只手里
  //   [上面那只, 下面那只, 上面的手腕在下面那只手的坐标里的位置（米）, 朝向]：lap 腿上，desk 桌上，front 站着垂在身前。数是 tools/scenes/叠手.txt 调出来的
  const PAIRS = {
    lap: ['left', 'right', [-.0787, .0247, .071], [.0189, .6046, -.0485, .7948]],
    desk: ['right', 'left', [.1067, .0378, .045], [-.0507, -.4046, .1325, .9034]],
    front: ['right', 'left', [.1102, .0339, .0455], [-.0741, -.4091, .1006, .9039]],
  };
  const swing = (node, from, to) => { _r.setFromUnitVectors(from.normalize(), to.normalize()); node.getWorldQuaternion(_q).premultiply(_r); node.parent.getWorldQuaternion(_w).invert(); node.quaternion.copy(_w.multiply(_q)); node.updateWorldMatrix(false, true); };
  function stack(o, kind) {
    const [up, down, p, r] = PAIRS[kind], A = o.side[up], B = o.side[down]; B.H.updateWorldMatrix(true, false); A.H.updateWorldMatrix(true, false); const goal = v().fromArray(p).applyMatrix4(B.H.matrixWorld), W = A.H.getWorldPosition(v()), face = A.H.getWorldQuaternion(q()), want = B.H.getWorldQuaternion(q()).multiply(q().fromArray(r)), k = (1 - smooth(.026, .065, o.apart = W.distanceTo(goal))) * (1 - smooth(.35, 1, face.angleTo(want))); o.near = k; if (k <= 0) return;      // 还没凑到一起时不管，快到了才慢慢接手
    o.undo = [A.U, A.L, A.H].map(b => [b, b.quaternion.clone()]); const turn = face.slerp(want, k), S = A.U.getWorldPosition(v()), E = A.L.getWorldPosition(v()), a = S.distanceTo(E), b = E.distanceTo(W); goal.lerp(W, 1 - k);
    const D = goal.clone().sub(S), d = Math.min(D.length(), a + b - .002), c = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1); D.normalize(); const out = E.clone().sub(S); out.addScaledVector(D, -out.dot(D)).normalize(); const E2 = S.clone().addScaledVector(D, a * c).addScaledVector(out, a * Math.sqrt(1 - c * c));      // 肘还在原来那一侧，两段骨头重新够过去
    swing(A.U, E.sub(S), E2.clone().sub(S)); swing(A.L, A.H.getWorldPosition(W).sub(E2), goal.sub(E2)); A.L.getWorldQuaternion(_w).invert(); A.H.quaternion.copy(_w.multiply(turn)); A.H.updateWorldMatrix(false, true); for (const u of o.undo) u.push(u[0].quaternion.clone());
  }
  // 走路时手一摆一摆地靠近、离开裙子。每摆一下就让开、放回一次，手腕会一抽一抽的；所以记着这几步里要让得最多的那回，一直照它让着，慢慢才放
  function steady(s, c, dt) {
    if (!s.on) { s.on = true; s.x = s.top = c.length(); s.v = 0; } s.top = s.need > s.top ? s.need : s.top + (s.need - s.top) * (1 - Math.exp(-dt * .5));
    for (let left = dt; left > 1e-6; left -= .008) { const h = Math.min(left, .008); s.v += (196 * (s.top - s.x) - 28 * s.v) * h; s.x += s.v * h; } c.copy(s.ax).multiplyScalar(s.x);
  }
  function arms(vrm, { K = 0, dt = 0, hold, now, pair, walk } = {}) {
    const o = setup(vrm); if (!o.stand) return o; if (o.undo) { for (const [b, was, set] of o.undo) if (b.quaternion.equals(set)) b.quaternion.copy(was); o.undo = null; } const done = () => { if (PAIRS[pair]) stack(o, pair); return o; };
    if (o.job2) { if (now ? (whole(o.job2), true) : o.job2.next().done) o.job2 = null; } vrm.scene.updateWorldMatrix(true, false); o.inv.copy(o.hips.matrixWorld).invert();
    for (const s in o.side) { const A = o.side[s]; if (!A.wrote) continue; if (A.U.quaternion.equals(A.uo)) A.U.quaternion.copy(A.ub); if (A.H.quaternion.equals(A.ho)) A.H.quaternion.copy(A.hb); A.wrote = false; }      // 上一帧加的先拿掉（外头要是已经重写过骨头，就不用管）
    if (K >= 1 && !o.sit) { if (now) { if (++o.wait > 8) o.sit = whole(seated(o)); } else if (++o.wait > 45) { const r = (o.job ??= seated(o)).next(); if (r.done) { o.sit = r.value; o.job = null; } } } else if (K < 1) { o.wait = 0; o.job = null; } if (K < 1) sway(o); else o.swung = false; if (K > 0 && !o.sit && K >= 1) { vrm.humanoid.normalizedHumanBonesRoot.updateWorldMatrix(true, true); return done(); }
    vrm.humanoid.normalizedHumanBonesRoot.updateWorldMatrix(true, true); o.hips.getWorldQuaternion(_t); const inv = _t.clone().invert();
    for (const s in o.side) {
      const A = o.side[s], free = 1 - clamp(hold?.[s] ?? 0), S = A.U.getWorldPosition(v()).applyMatrix4(o.inv), E = A.L.getWorldPosition(v()).applyMatrix4(o.inv), W = A.H.getWorldPosition(v()).applyMatrix4(o.inv); A.go.set(0, 0, 0); A.gh.set(0, 0, 0);
      A.quick = dt && A.last ? Math.min(.006, .006 * W.distanceTo(A.last) / dt) : 0; (A.last ??= v()).copy(W);      // 手挪得越快，多留的空越大（最多六毫米）：裙摆和指节用的是上一帧的位置，动得快就会差几毫米
      if (K < 1) aside(o, A, K, S, E, W); else above(o, A, K, S, E, W, inv); A.go.multiplyScalar(free); A.gh.multiplyScalar(free);
      const ease = (c, g) => { if (A.fresh || !dt) c.copy(g); else if (g.lengthSq() <= c.lengthSq()) c.lerp(g, 1 - Math.exp(-dt * 9)); else if (K > 0 && K < 1) c.add(_s.subVectors(g, c).clampLength(0, dt * 3.6)); else c.lerp(g, 1 - Math.exp(-dt * 400)); };      // 要让的时候快，回来的时候慢。起身、坐下的半路上，裙子一边变形一边量，要让多少会突然跳一截：一帧最多挪三厘米，不让手闪一下
      if (walk && !K && dt && A.su) { steady(A.su, A.c, dt); steady(A.sb, A.h, dt); } else { if (A.su) A.su.on = A.sb.on = false; ease(A.c, A.go); ease(A.h, A.gh); } A.fresh = false; A.turn = A.c.length(); A.bend = A.h.length(); if (A.turn < 1e-4 && A.bend < 1e-4) continue;
      A.ub.copy(A.U.quaternion); A.hb.copy(A.H.quaternion); spin(A.U, A.c, _t, inv); spin(A.H, A.h, _t, inv); A.uo.copy(A.U.quaternion); A.ho.copy(A.H.quaternion); A.wrote = true;
    }
    return done();
  }
  arms.PAIRS = PAIRS;
  return { arms };
})();

export const { PALETTE, dress, undress, setLight, azimuth, PRESETS, preset } = look, { wear, sit, settle, furniture, hand, relax, HANDS } = live, { carrier } = carry_, { arms } = arms_, { irisReady } = face_;
