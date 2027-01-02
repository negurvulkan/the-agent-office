// 主角。分层：剧本（ACTS，每帧写目标 T）→ 弹簧追目标 → 自己算骨架位置 → 写进模型骨头。
// 她绝大部分时间坐在总管位的转椅上：椅子由这里每帧摆（boss.place），要去窗边、大屏时才起身走过去。
// 骨架位置不从模型里读，所以没有模型时（占位人形）手、头顶、走路、坐下的接口照样准。裙子、头发坐下的样子存在模型里；手指、眼神、飘动、光在 hero-model.js。
import { THREE, W, bus, PAL, FONT, mat, add, block, rod, ball, group, contact, canvasTex, roundRect, clamp, lerp, damp, smooth, angDelta, deg, v3, rng, wait } from 'cw/core.js';
import { zh } from 'cw/lang.js';
import { build as buildHer } from 'cw/hero-model.js';
import { resolveAvatarEntry } from 'cw/avatars.js';
import { path, out as nudgeOut, clear as room, layer } from 'cw/nav.js';
import { SIT, measure } from 'cw/hero-sit.js';

const TALL = 1.58, TAU = Math.PI * 2;
const SIDES = ['L', 'R'], SPINE_BONES = ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head'], LEGS = ['left', 'right'], MOODS = ['smile', 'sad', 'relax'], REPS = ['repA', 'repB'];
const rand = rng(20261222), between = (a, b) => a + (b - a) * rand();
const Q = () => new THREE.Quaternion(), X = v3(1, 0, 0), Y = v3(0, 1, 0), Z = v3(0, 0, 1);

// ---- 骨架静止位置（占身高的比例，y 从脚底算；模型到了会用真值覆盖）----
const REST = {
  hips: [-.002, .599, .067], spine: [-.002, .642, .075], chest: [-.002, .692, .088], upperChest: [-.002, .767, .084], neck: [-.002, .825, .063], head: [-.002, .845, .032],
  leftShoulder: [.019, .772, .073], leftUpperArm: [.08, .786, .041], leftLowerArm: [.21, .786, .041], leftHand: [.327, .786, .041],
  rightShoulder: [-.022, .772, .084], rightUpperArm: [-.084, .786, .084], rightLowerArm: [-.214, .786, .084], rightHand: [-.331, .786, .084],
  leftUpperLeg: [.041, .573, .077], leftLowerLeg: [.06, .315, .064], leftFoot: [.073, .054, .051],
  rightUpperLeg: [-.045, .573, .076], rightLowerLeg: [-.063, .315, .064], rightFoot: [-.077, .054, .05],
};
const R = {}; for (const n in REST) R[n] = v3(...REST[n]).multiplyScalar(TALL);

// ---- 手臂姿势库 ----
// 向量都是（外, 上, 前），左右手通用。u/f = 上臂和前臂的方向；或者 w = 手腕落点（米，按站着时从脚底正中量，坐着时跟着肩膀一起降），由反向解算出肘。
// at/p = 手腕钉在世界里的某样东西上：edge 台沿（p = 外、离台面多高、过台沿多远）、chair 椅子扶手（离扶手顶多高、多靠前）、keys cup doc… 桌上那样东西；身体怎么动手都不离开。
// d = 指尖方向，n = 掌心朝向，e = 肘往哪拐。shy = 茶杯正好在手底下时往旁边让。
export const POSE = {
  // 坐着：膝上、扶手、台面
  LAP: { at: 'lap', p: [.0481, .0685, .2593], d: [-.855, -.179, .487], n: [.193, -.981, -.023], e: [.75, -.61, -.27] }, LAPR: { at: 'lap', p: [.0542, .0333, .2522], d: [-.722, 0, .692], n: [-.073, -.994, -.078], e: [.76, -.57, -.31] }, LAPr: { at: 'lap', p: [.0542, .0333, .2522], d: [-.722, 0, .692], n: [-.073, -.994, -.078], e: [.76, -.57, -.31] }, LAPs: { w: [.06, 1.042, .19], d: [-.72, -.14, .62], n: [-.05, -1, -.1], e: [1, -.6, -.6] }, LAPsr: { w: [.071, 1.012, .206], d: [-.82, -.22, .46], n: [-.05, -1, -.1], e: [1, -.6, -.6] },      /* lap：从髋骨算的（外、上、前，米）。右手落在裙面上，左手叠在它上面；从前跟着胸口走，一靠一俯手就离开裙子好几厘米 */
  ARM: { at: 'chair', p: [-.036, .025, .035], d: [.12, -.32, 1], n: [-.08, -1, -.32], e: [.25, -.9, -.75], elbow: -.01 }, ARMr: { at: 'chair', p: [-.03, .023, .01], d: [.03, -.2, 1], n: [-.04, -1, -.2], e: [.25, -.9, -.75], elbow: -.01 },      /* elbow：胳膊肘离垫面多高。扶手比肩膀宽一截，肘就垂在扶手里侧，前臂从里侧斜着搭上来，掌根贴着垫子前头；从前肘也架在垫子上，两条胳膊平撑开像翅膀 */
  ARMB: { at: 'chair', p: [-.036, .025, .035], d: [.12, -.32, 1], n: [-.08, -1, -.32], e: [.3, -.9, -.8], elbow: -.01 }, ARMBr: { at: 'chair', p: [-.03, .023, .01], d: [.03, -.2, 1], n: [-.04, -1, -.2], e: [.3, -.9, -.8], elbow: -.01 },
  EDGE: { at: 'edge', p: [.16, .0445, .05], d: [-.6, -.08, 1], n: [0, -1, 0], e: [1, -.7, -.2], shy: 1 }, EDGE1: { at: 'edge', p: [.085, .042, .07], d: [-.9, -.05, .45], n: [0, -1, 0], e: [1, -.6, -.1], shy: 1 },
  FOLD: { at: 'edge', p: [.064, .038, .055], d: [-1, -.05, .2], n: [-.05, -1, .1], e: [1, -.5, -.1] }, FOLDR: { at: 'edge', p: [.05, .058, .033], d: [-.76, -.08, .65], n: [-.05, -1, .1], e: [1, -.5, -.1] },
  PUSH: { at: 'edge', p: [.17, .04, .02], d: [-.15, -.1, 1], n: [0, -1, .1], e: [1, -.3, -.6] },
  KB: { at: 'keys', p: [.085, .078, -.08], d: [-.22, -.12, 1], n: [-.1, -1, 0], e: [1, -.75, -.3] }, KBup: { at: 'keys', p: [.095, .085, -.095], d: [-.15, .1, 1], n: [-.1, -1, .1], e: [1, -.75, -.3] },
  ENT: { at: 'keys', p: [.09, .12, -.07], d: [-.05, .3, 1], n: [0, -1, .2], e: [1, -.6, -.3] }, ENTd: { at: 'keys', p: [.105, .064, -.06], d: [-.05, -.2, 1], n: [0, -1, 0], e: [1, -.6, -.3] },
  PHD: { at: 'phone', p: [.012, .055, -.075], d: [-.05, -.3, 1], n: [-.1, -1, 0], e: [1, -.6, -.3] },
  CUPD: { at: 'cup', p: [.072, .045, -.075], d: [-.05, .02, 1], n: [-1, .05, 0] }, SQ: { at: 'stack', p: [.15, .06, -.1], d: [-.1, .1, 1], n: [-1, 0, 0] },
  DOC: { at: 'doc', p: [.17, .042, -.12], d: [-.25, -.08, 1], n: [0, -1, 0] }, DOCa: { at: 'doc', p: [.17, .06, -.05], d: [-.35, -.15, 1], n: [-.3, -1, 0] }, DOCb: { at: 'doc', p: [-.02, .13, -.06], d: [-.8, .1, .8], n: [-.6, -.5, .2] },
  CHIN: { at: 'head', p: [.072, -.035, .087], d: [-.5, .8, -.4], n: [-.45, -.5, -.6], e: [.6, -.4, 1], elbow: .045 }, PEN: { at: 'edge', p: [.17, .2, .02], d: [-.45, .5, .74], n: [-.5, -.8, .1], e: [1, -.9, 0], elbow: .055 },
  SHOW: { w: [.24, 1.2, .29], d: [-.05, 1, .12], n: [-.2, .02, 1], e: [.8, -1, 0] }, SHOWd: { w: [.23, 1.16, .3], d: [-.05, 1, .3], n: [-.2, -.1, 1], e: [.8, -1, 0] }, PLAN: { w: [.225, 1.15, .175], d: [-.05, .75, .6], n: [-.6, .5, .6], e: [.5, -1, -.4] },
  BOARD: { w: [.155, 1.142, .225], d: [-.12, .6, .75], n: [-1, .05, -.1] }, BOARDf: { w: [.25, 1.105, .315], d: [.3, .6, .6], n: [-.6, .5, .6] }, GIVE: { w: [.062, 1.25, .275], d: [-.12, .1, 1], n: [-.3, 1, 0] }, OPEN: { w: [.23, 1.17, .33], d: [.25, .25, 1], n: [-.1, 1, .15] },
  H4c: { w: [.03, 1.108, .2], d: [-1, -.1, 0], n: [0, -.3, -1], e: [1, -.9, -.2] }, H12c: { w: [.045, 1.1, .142], d: [-1, .25, .05], n: [0, -.02, -1], e: [.9, -1, -.15] }, POINT: { u: [.2, -.22, 1], f: [.05, .22, 1], n: [-.55, -1, .1] }, CELL: { w: [.12, 1.17, .315], d: [-.12, .85, .5], n: [-.1, .6, -1], e: [.8, -1, 0] },
  UP: { u: [.72, .5, .22], f: [-.42, 1, .04], d: [-.75, .6, .05], n: [.35, .9, -.1] }, SWIPEu: { w: [.2, 1.31, .34], d: [-.2, .8, .7], n: [-.4, -.35, 1] },
  TAKE: { u: [.05, .02, 1], f: [-.12, .36, 1], d: [-.1, .2, 1], n: [-.5, .85, 0] }, LAY: { at: 'stack', p: [.075, .05, -.13], d: [-.3, -.15, 1], n: [-.25, 1, .1] },
  SWIPE: { w: [.2, 1.25, .35], d: [-.2, .55, .9], n: [-.4, -.35, 1] }, SWIPE2: { w: [.03, 1.23, .39], d: [-.6, .45, .8], n: [-.2, -.3, 1] }, REACH: { u: [-.1, -.12, 1], f: [-.22, .1, 1], d: [-.85, .15, .6], n: [0, .1, 1] }, SMOOTH: { w: [.2, 1.02, .16], d: [-.2, -.35, 1], n: [-.4, -1, 0] },
  // 站着、坐着都用
  H3: { w: [.004, 1.072, .176], d: [-1, .04, -.1], n: [0, .55, -.83], e: [1, -.5, .2] }, H4: { w: [.075, .93, .2], d: [-.92, -.45, 0], n: [-.05, -.1, -1], e: [.6, -1, -.5], still: 1 }, H4r: { w: [.045, .925, .231], d: [-.904, -.381, -.193], n: [.175, .0815, -.98], e: [.6, -1, -.5], still: 1 },      /* 站着两手叠在身前：胳膊垂下来，手搭在裙子前面。H4r 是照 H4 和 PAIRS.front 算出来的，改一个要一起改 */
  H5: { w: [.08, 1.15, .27], d: [-.4, .3, .85], n: [-1, .1, -.3] }, H5s: { w: [.084, 1.319, .1], d: [-.45, .5, .5], n: [-1, .1, -.3] }, H5r: { w: [.08, 1.15, .27], d: [-.4, .3, .85], n: [-1, .1, -.3], e: [.1, -1, .08] }, H5sr: { w: [.084, 1.319, .1], d: [-.45, .5, .5], n: [-1, .1, -.3], e: [.1, -1, .08] },      /* 右手另写一份：肘往下垂。从前肘架到肩膀那么高往外撑，正对玩家的是小臂没花纹的背面，像一截纸筒 */
  H6: { w: [.155, 1.02, .235], d: [-.12, .75, .6], n: [-1, .05, -.1] }, H6w: { w: [.232, 1.1, .2], d: [-.05, .75, .6], n: [-.6, .5, .6], e: [.5, -1, -.4] }, H6f: { w: [.25, 1.05, .3], d: [.3, .6, .6], n: [-.6, .5, .6] },
  H7L: { w: [0, 1.045, .145], d: [-1, .05, -.1], n: [0, 0, -1], e: [1, -.7, -.2] }, H7R: { w: [0, 1.085, .19], d: [-1, -.02, -.12], n: [0, -.15, -1], e: [1, -.7, -.2] },
  H8: { u: [.65, -.62, .5], f: [.55, .5, .7], d: [.55, .45, .7], n: [-.1, .8, .6] }, H10: { u: [.6, -.6, .4], f: [.12, 1, .2], d: [.15, 1, .1], n: [0, 0, 1] }, H10b: { u: [.6, -.6, .4], f: [.55, 1, .2], d: [.7, 1, .1], n: [0, 0, 1] },
  H11: { w: [.12, 1.06, .33], d: [-.12, .08, 1], n: [-.3, 1, 0] }, H11o: { w: [.2, 1.1, .3], d: [.1, .2, 1], n: [-.2, 1, .1] },
  // 手贴在自己身上的这几个（上面的 H3 H4c H7 H12c 也是），是照现在这个模型的身子量的：胸前最靠外 .15，束腰 .11，下巴在头骨前面 .075。换了模型要重新摆
  H13: { w: [.075, 1.12, .152], d: [-.76, .62, .03], n: [0, -.02, -1], e: [.9, -1, -.15] },
  H14: { at: 'head', p: [.066, .012, .108], d: [-.5, .84, -.1], n: [-.2, -.1, -.97], e: [.6, -1, .3] }, H15: { at: 'head', p: [.043, -.043, .108], d: [-.32, .86, -.4], n: [-.3, -.4, -.86], e: [.3, -1, .1] },
  H18: { w: [.2, 1.2, .3], d: [0, .9, .5], n: [0, -.4, 1] },
  PAT: { w: [.08, 1.18, .4], d: [-.05, .1, 1], n: [0, -1, .1] }, PATd: { w: [.08, 1.12, .42], d: [-.05, -.15, 1], n: [0, -1, 0] }, WALK: { u: [.47, -1, .06], f: [.40, -1, .36] }, PRESS: { w: [.3, .985, .09], d: [.08, -.85, .55], n: [-.85, -.45, -.3], e: [.9, -1, -.5] },
};
// 站着时没有台面和扶手可搭，坐着时手不能垂到大腿里：同一个名字换成合适的样子
const STAND = { LAP: 'H4', LAPR: 'H4', ARM: 'H4', ARMB: 'H4', EDGE: 'H4', EDGE1: 'H4', FOLD: 'H4', FOLDR: 'H4', PUSH: 'H4', KB: 'H4', KBup: 'H4', ENT: 'H4', ENTd: 'H4', PHD: 'H4', TAKE: 'H11', LAY: 'H11', CUPD: 'H4', SQ: 'H11', DOC: 'H4', DOCa: 'H4', DOCb: 'H4', CHIN: 'H15', PEN: 'H4', BOARD: 'H6', BOARDf: 'H6f', PLAN: 'H6w', GIVE: 'H11', OPEN: 'H11o' };
const SEATED = { H4: 'LAP', H6: 'BOARD', H6f: 'BOARDf', H6w: 'PLAN', H11: 'GIVE', H11o: 'OPEN', WALK: 'LAP' };

// ---- 弹簧 ----
const STEP = 1 / 90;
class Spring {
  constructor(x = 0) { this.x = x; this.v = 0; }
  to(target, w, z, dt) { for (let left = dt; left > 1e-5; left -= STEP) { const h = Math.min(left, STEP); this.v += (w * w * (target - this.x) - 2 * z * w * this.v) * h; this.x += this.v * h; } return this.x; }
}
const _dq = Q(), _iq = Q(), _ax = v3();
class QSpring {                                                // 旋转也走弹簧：中途改主意不会跳，停下时有一点回弹
  constructor() { this.q = Q(); this.v = v3(); }
  to(target, w, z, dt) {
    for (let left = dt; left > 1e-5; left -= STEP) {
      const h = Math.min(left, STEP);
      _dq.copy(target).multiply(_iq.copy(this.q).invert()); if (_dq.w < 0) _dq.set(-_dq.x, -_dq.y, -_dq.z, -_dq.w);
      const s = Math.hypot(_dq.x, _dq.y, _dq.z), a = s > 1e-6 ? 2 * Math.atan2(s, _dq.w) / s : 2;
      this.v.addScaledVector(_ax.set(_dq.x, _dq.y, _dq.z), a * w * w * h).multiplyScalar(Math.max(0, 1 - 2 * z * w * h));
      const m = this.v.length() * h; if (m > 1e-7) this.q.premultiply(_dq.setFromAxisAngle(_ax.copy(this.v).normalize(), m)).normalize();
    }
    return this.q;
  }
}

// ---- 取模型：支持内置及 hero 目录下的 VRM 模型 ----
async function fetchHer(avatarId, signal) {
  if (!avatarId || avatarId === 'claude-chan') {
    const inside = document.getElementById('her');
    if (inside) {
      const s = atob(inside.textContent), b = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
      return b.buffer;
    }
  }
  const entry = resolveAvatarEntry(W.avatars, avatarId);
  const r = await fetch(entry.file, signal ? { signal } : undefined);
  if (!r.ok) throw new Error('模型没读到 ' + r.status + ' (' + entry.file + ')');
  return r.arrayBuffer();
}
try { caches.delete('claude-office-model-v1').catch(() => {}); } catch { /* 没有就算了 */ }
const initialAvatarId = W.activeAvatarId?.() ?? 'claude-chan';
let earlyFailed = false;
const early = !initialAvatarId ? null : {
  id: initialAvatarId,
  p: fetchHer(initialAvatarId).catch(e => { earlyFailed = true; throw e; }),
};

// ---- 占位人形：同样的身高和位置，模型没到时先用它；坐着站着都跟着骨架走 ----
function dummy(parent) {
  const g = group(parent, 0, 0, 0, 0, 'hero-dummy'), lathe = (pts, c, p) => add(p, new THREE.LatheGeometry(pts.map(q => new THREE.Vector2(...q)), 28), mat(c));
  const top = group(g), h = R.hips.y; { const t = lathe([[0, -.02], [.17, -.02], [.12, .02], [.13, .1], [.15, .25], [.07, .325], [0, .33]], 'milk', top); t.position.z = .02; rod(top, .14, .145, .085, 'navy', 0, .025, .02); const tail = ball(top, .17, 'orange', 0, .2, -.13); tail.scale.set(1.05, 1.75, .42); }
  const head = group(top, 0, R.head.y - h, -.05); ball(head, .115, 'apricot', 0, .06, .03); const hair = ball(head, .135, 'orange', 0, .09, -.005); hair.scale.set(1, 1.05, .95); ball(head, .035, 'lemon', .12, .16, .07);
  const stand = group(g), lap = group(g); lathe([[0, .16], [.4, .16], [.37, .3], [.26, .62], [.15, .95], [0, .95]], 'milk', stand).position.z = R.hips.z;
  block(lap, .44, .15, .5, 'milk', 0, SIT.seat + .075, R.hips.z + .16, { r: .07 }); const fall = rod(lap, .2, .31, .42, 'milk', 0, .39, R.hips.z + .4); fall.scale.z = .5;
  const feet = [1, -1].map(s => block(g, .07, .1, .19, 'milk', s * .1, .05, .1, { r: .03 })), arms = [1, -1].map(() => [rod(g, .036, .046, 1, 'milk', 0, 0, 0), rod(g, .03, .036, 1, 'milk', 0, 0, 0), ball(g, .036, 'apricot', 0, 0, 0)]);
  return { g, top, head, stand, lap, feet, arms };
}

// ---- 手里的东西 ----
function makeProps(cup, phone) {
  const P = {}, tip = (name, obj, o) => { obj.visible = false; obj.traverse(m => { m.receiveShadow = false; }); P[name] = { obj, k: 0, from: v3(), ...o }; };
  if (cup) { P.cup = { obj: cup, k: 0, at: cup.position.clone(), q0: cup.quaternion.clone(), off: v3(0, -.03, 0) }; }
  if (phone) P.phone = { obj: phone, k: 0, at: phone.position.clone(), q0: phone.quaternion.clone(), off: v3(0, .03, 0), rx: .55 - Math.PI / 2, lit: phone.userData.lit };      // 桌上那部，躺着时屏幕朝上，拿起来朝她
  const pen = group(W.scene, 0, 0, 0, 0, 'heropen'); for (const [r0, r1, h, c, y] of [[.0045, .0045, .098, 'navy', .012], [.0012, .0044, .018, 'apricot', -.046], [.0048, .0048, .006, 'apricot', .02]]) rod(pen, r1, r0, h, c, 0, y, 0, { seg: 10, rough: .35 });
  tip('pen', pen, { off: v3() });
  const board = group(W.scene, 0, 0, 0, 0, 'board'); block(board, .235, .315, .01, 'navy', 0, 0, 0, { r: .005 });          // +z 那面朝外，纸在她那面
  block(board, .21, .28, .004, 'milk', 0, -.008, -.007, { r: .001 }); block(board, .075, .026, .02, 'orange', 0, .148, -.004, { r: .006 }); block(board, .235, .012, .0115, 'orange', 0, -.12, .0005, { r: .002 });
  tip('board', board, { off: v3(0, .045, .02), rx: .45 });
  const sheet = (w, h, paintFn) => { const c = canvasTex(Math.round(w * 1800), Math.round(h * 1800), paintFn); return { c, m: new THREE.MeshStandardMaterial({ map: c.tex, roughness: .85 }) }; };
  // 权限单：单手举在身侧，字朝玩家。只写"权限"和真实的工具名
  const slip = group(W.scene, 0, 0, 0, 0, 'slip'); block(slip, .222, .292, .008, 'navy', 0, 0, 0, { r: .012 });
  const ps = sheet(.2, .27, (g, w, h, text = '') => {
    g.fillStyle = PAL.milk; g.fillRect(0, 0, w, h); g.fillStyle = PAL.orange; g.fillRect(0, 0, w, h * .2);
    g.save(); g.beginPath(); g.rect(0, h * .2, w, h * .035); g.clip(); g.fillStyle = PAL.navy; for (let x = -40; x < w + 40; x += 26) { g.beginPath(); g.moveTo(x, h * .24); g.lineTo(x + 13, h * .24); g.lineTo(x + 30, h * .19); g.lineTo(x + 17, h * .19); g.fill(); } g.restore();
    g.fillStyle = PAL.navy; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `${h * .13}px ${FONT.head}`; g.fillText(zh.of('纸上')`权限`, w / 2, h * .105);
    let s = h * .085; g.font = `700 ${s}px ${FONT.code}`; while (s > 14 && g.measureText(text).width > w * .84) g.font = `700 ${--s}px ${FONT.code}`; g.fillText(text, w / 2, h * .36);
    g.fillStyle = '#1E2A5A33'; for (let i = 0; i < 3; i++) { roundRect(g, w * .12, h * (.48 + i * .075), w * [.76, .7, .5][i], h * .026, 6); g.fill(); }
    g.strokeStyle = PAL.navy; g.lineWidth = 6; for (const x of [.12, .54]) { roundRect(g, w * x, h * .77, w * .34, h * .14, 14); g.stroke(); }
    g.beginPath(); g.lineWidth = 9; g.lineCap = g.lineJoin = 'round'; g.moveTo(w * .24, h * .84); g.lineTo(w * .28, h * .87); g.lineTo(w * .35, h * .81); g.moveTo(w * .67, h * .815); g.lineTo(w * .75, h * .865); g.moveTo(w * .75, h * .815); g.lineTo(w * .67, h * .865); g.stroke();
  });
  add(slip, new THREE.PlaneGeometry(.2, .27), ps.m, 0, 0, .0046, { cast: false }); tip('slip', slip, { off: v3(.035, .105, .012), rx: -.06, tex: ps.c });
  // 计划：一张横着的图纸，两手摊开
  const plan = group(W.scene, 0, 0, 0, 0, 'plan'); block(plan, .39, .27, .007, 'sky', 0, 0, 0, { r: .003 });
  const pl = sheet(.37, .25, (g, w, h) => {
    g.fillStyle = PAL.milk; g.fillRect(0, 0, w, h); g.strokeStyle = '#1A94F226'; g.lineWidth = 2; for (let x = 0; x < w; x += w / 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } for (let y = 0; y < h; y += w / 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.fillStyle = PAL.navy; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `${h * .36}px ${FONT.head}`; g.fillText(zh.of('纸上')`计划`, w / 2, h * .52);      // 计划写了什么拿不到，图纸上就只有两个字和空格子
    g.strokeStyle = PAL.navy; g.lineWidth = 5; g.strokeRect(w * .05, h * .08, w * .9, h * .84);
  });
  add(plan, new THREE.PlaneGeometry(.37, .25), pl.m, 0, 0, .004, { cast: false }); tip('plan', plan, { off: v3(0, .05, .02), rx: -.62 });       // 往后仰着拿：你从上往下看得正，又不挡她的脸
  // 纸条：派活时递出去，收汇报时接过来
  const note = group(W.scene, 0, 0, 0, 0, 'note'); block(note, .13, .003, .09, 'milk', 0, 0, 0, { r: .001 }); block(note, .13, .0036, .016, 'orange', 0, 0, -.03, { r: .001 }); for (const z of [-.004, .012, .028]) block(note, .09, .0038, .005, 'navy', -.008, 0, z, { r: 0, cast: false });
  tip('note', note, { off: v3(0, .022, .02), rx: .3 });
  // 小助手交上来的报告：两张轮着用，后一张来了，前一张先攥在另一只手里。字朝她
  const typed = back => sheet(.18, .24, (g, w, h) => { g.fillStyle = '#FFFDF6'; g.fillRect(0, 0, w, h); if (back) { g.translate(w, 0); g.scale(-1, 1); g.globalAlpha = .16; } g.fillStyle = PAL.orange; g.fillRect(w * .1, h * .08, w * .42, h * .035); g.fillStyle = '#1E2A5A66'; for (let i = 0; i < 9; i++) g.fillRect(w * .1, h * (.19 + i * .08), w * [.8, .72, .78, .5, .8, .76, .66, .8, .4][i], h * .022); if (back) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; } }), rep = typed(false), thru = typed(true);      // 背面透出一点反着的字，不是一张白板
  for (const n of ['repA', 'repB']) { const o = group(W.scene, 0, 0, 0, 0, n); block(o, .184, .244, .0024, 'milk', 0, 0, 0, { r: 0 }); add(o, new THREE.PlaneGeometry(.18, .24), rep.m, 0, 0, -.0016, { cast: false, ry: Math.PI }); add(o, new THREE.PlaneGeometry(.18, .24), thru.m, 0, 0, .0016, { cast: false }); tip(n, o, { off: v3(0, .06, .03), rx: .45 }); }
  return P;
}

// ================= 主体 =================
export async function init() {
  const L = W.layout, b = L.boss, B = W.mods.boss ?? {}, hub = v3(b.x, 0, b.z), r0 = b.r - b.deep, F0 = B.floor ?? b.lift, DH = B.deskY ?? b.lift + b.h, yawOf = a => b.ry + deg(a);
  const SPOTS = { keys: [b.work, r0 + .2], cup: [b.work + 18, r0 + .16], phone: [b.work - 20.5, r0 + .18], doc: [b.read, r0 + .2], stack: [b.read + 40, r0 + .3] };    // 桌子没装时的估计位置
  const spotAt = (n, out) => B.spot ? B.spot(n, out) : out.set(b.at(...SPOTS[n]).x, DH, b.at(...SPOTS[n]).z), spotRy = n => B.spotRy ? B.spotRy(n) : yawOf(SPOTS[n][0]);
  const seatM = measure(B.chair, F0), root = group(W.scene, 0, 0, 0, 0, 'hero');
  const ghost = dummy(root), shade = [contact(root, .34, .26, { soft: .3, a: .3, z: .1, round: .15, fresh: true }), contact(root, .24, .12, { soft: .07, a: .32, z: .1, round: .06, fresh: true })], shadeA = shade.map(m => m.material.opacity);
  const props = makeProps(B.cup, B.phone);
  let rig = null;

  // ---- 方向：都是世界朝向。坐着时能朝哪转，由环台的开口决定 ----
  const angTo = p => Math.atan2(p.x - hub.x, p.z - hub.z), LIM = deg(b.arc / 2 - 36), inSeat = (y, m = LIM) => b.ry + clamp(angDelta(b.ry, y), -m, m);
  const YAW = { work: yawOf(b.work), talk: yawOf(b.talk), read: yawOf(b.read), team: yawOf(b.team) };
  const screens = B.screens?.length ? B.screens : b.screens.map(s => ({ ...b.at(s.a, b.r - .25), y: DH + .35 })), nearScr = y => screens.reduce((p, q) => (Math.abs(angDelta(angTo(q), y)) < Math.abs(angDelta(angTo(p), y)) ? q : p));
  const scrW = nearScr(YAW.work), scrR = nearScr(YAW.read), mid = (a, c, k) => inSeat(a + angDelta(a, c) * k); YAW.scrW = mid(YAW.work, angTo(scrW), .72); YAW.scrR = mid(YAW.read, angTo(scrR), .8);
  const crewAt = v3(); L.desks.forEach(t => crewAt.add(v3(t.x, t.y + .95, t.z))); crewAt.multiplyScalar(1 / L.desks.length);
  const big = L.items.big, bigAt = v3(big.x, big.y, big.z), winAt = v3(), panes = L.glass.map(w => { const t = clamp((hub.x - w.a[0]) * w.ux + (hub.z - w.a[1]) * w.uz, .8, w.len - .8); return v3(w.a[0] + w.ux * t, 1.5, w.a[1] + w.uz * t); });
  { const p = panes.reduce((m, q) => (Math.abs(angDelta(b.ry, angTo(q))) < Math.abs(angDelta(b.ry, angTo(m))) ? q : m), panes[0] ?? bigAt); winAt.copy(p); YAW.window = inSeat(angTo(p), deg(96)); }
  const cupAt = props.cup?.at ?? spotAt('cup', v3()), cupYaw = angTo(cupAt), cupR = Math.hypot(cupAt.x - hub.x, cupAt.z - hub.z), cupHand = angDelta(YAW.talk, cupYaw) >= -.02 ? 'L' : 'R', phoneHand = angDelta(YAW.work, spotRy('phone')) > 0 ? 'L' : 'R';
  if (props.cup) { props.cup.q0.setFromAxisAngle(Y, cupYaw + (cupHand === 'L' ? -.22 : .22) - Math.PI / 2); props.cup.obj.quaternion.copy(props.cup.q0); }      // 杯子把手朝外摆：她侧面伸手来端时虎口那边是空的，端起来也不用在手里转

  // ================= 剧本 =================
  let mode = 'sit', K = 1;                                       // sit 坐着 | rise 正站起来 | stand 站着、走着 | down 正坐下。K：坐下几成
  const ch = { x: 0, z: 0, ry: 0 }, pos = v3(), sat = () => mode === 'sit' && !(moving && !moving.seat);
  const S = { name: 'idle', at: 0, o: {}, pre: {}, v: -1, vAt: 0, vEnd: 0, res: null, keyEnd: 0, ph: '', tok: 0, nudge: -9, had: false, back: 0 };
  const T = {}; const clear = () => Object.assign(T, { L: 'ARM', R: 'ARM', look: null, hp: 3, hy: 0, hr: 0, cp: 0, cy: 0, cr: 0, hx: 0, nod: 0, shake: 0, smile: 0, sad: 0, relax: 0, shut: 0, prop: null, prop2: null, flat: 0, grip: 'mid', grip2: 'L', face: 'home', fast: 1, lag: .15, calm: 1, toe: 0, gap: .2, dL: null, dR: null, wristL: 0, wristR: 0, turn: 120, keep: false, twirl: 0, show: mode === 'sit' ? .62 : .87 }); clear();
  const bump = (x, a, d) => x > a && x < a + d ? Math.sin((x - a) / d * Math.PI) ** 2 : 0;       // 一下点头之类的脉冲
  const over = (x, a, c, r = .45) => smooth(a, a + r, x) * smooth(c, c - r, x);                    // a 到 c 之间是 1，两头缓进缓出
  const both = p => { T.L = T.R = p; };
  const sway = (x, amp = .008, per = 7) => { T.hx = amp * Math.sin(x / per * TAU); T.cr = -T.hx * 90; T.hy += 2.5 * Math.sin(x * .41); T.hr += 1.5 * Math.sin(x * .3 + 1); };
  const waveOnce = x => { if (x > 120 && x < 121.7) { T.L = (x - 120) % .56 < .28 ? 'H10' : 'H10b'; } };                 // 举了两分钟没人理：腾一只手招一下，只招这一次
  const other = h => (h === 'L' ? 'R' : 'L');

  // 端杯：先转过去伸手拿，放下时也送回碟子上。left 是这一套还剩几秒
  function cup(x, left = 99, hold = false) {
    if (!sat()) { sway(x); return; }
    const y = S.had ? x + 2 : x, back = left < 1.5; T.prop = y > .12 && !back ? 'cup' : null; T.gap = .22; T.cp = 2;
    if (y < 1.15 || back) { T[cupHand] = back ? 'EDGE' : 'CUPD'; T[other(cupHand)] = 'EDGE1'; T.grip = cupHand; T.fast = 1.2; if (sat()) { T.face = cupYaw + (cupHand === 'L' ? -.22 : .22); T.gap = .15; T.cp = 9; T.hy = cupHand === 'L' ? 14 : -14; T.hp = 20; } return; }
    const z = y % 12, sip = !hold && y > 3 && z > 3.2 && z < 5.4 && left > 2.6; both(sip ? 'H5s' : 'H5'); T.hp = sip ? 5 : 4; T.cp = sip ? -2 : 1; T.gap = .26; if (sip) T.shut = .55 * smooth(3.5, 3.9, z) * smooth(5.4, 5, z); T.relax = .3; T.smile = .12; sway(x, .006, 8); if (left < 2.3 && sat()) { T.face = cupYaw + (cupHand === 'L' ? -.22 : .22); T.gap = .17; T.cp = 7; T.hy = cupHand === 'L' ? 12 : -12; T.hp = 18; }      // 要放下了：身子先转过去，再送手
  }
  // 敲键盘：强度由外面给；没有就按"敲一阵、停一下"的固定节奏
  const keys = { next: 0, side: 1, l: 0, r: 0, jL: [0, 0, 0], jR: [0, 0, 0], dL: [0, 0, 0], dR: [0, 0, 0], tap: { L: [9, 9, 9, 9], R: [9, 9, 9, 9], on: { L: 0, R: 0 }, near: {}, c: v3(), n: v3() }, f: 0, up: false };      // tap：食指到小指，每根离它自己敲下去那一刻过了多久
  // 半路被叫去干别的，手里的茶杯、手机还没放回去：身子先朝着那边，把东西放稳了再转走。朝着玩家说话的时候不管，那边先回头
  const homing = dt => { if (!sat()) return; for (const n in props) { const p = props[n]; if (!p.at && p.g > .25 && T.prop !== n) T.gap = Math.max(T.gap, .25); } if (T.face === 'front' || T.face === 'hold') return; for (const [n, ry, s, gap, cp] of [['phone', spotRy('phone'), phoneHand, .115, 13], ['cup', cupYaw, cupHand, .16, 8]]) { const p = props[n]; if (p && T.prop !== n && (p.k > 0 || p.g > .55)) { T.face = ry + (n === 'cup' ? s === 'L' ? -.22 : .22 : s === 'L' ? .04 : -.04); T.gap = gap; T.cp = cp; T.L = T.R = 'EDGE'; if ((S.name === 'type' || S.name === 'run') && tailAt < 0 && W.t - S.at < .3) { S.at += dt; S.vAt += dt; S.vEnd += dt; } return; } } };      // 刚叫她敲键盘：等手空出来再从头敲，不然键盘先响
  const keyed = dt => { const p = keys.tap; let any = false; for (const s of SIDES) { const a = arm[s], n = a.key?.at === 'keys' && sat(); p.near[s] = n; any ||= n; p.on[s] = damp(p.on[s], n && T[s] === 'KB' && !(a.go > .05) ? 1 : 0, 14, dt); } if (!any) return null; const ry = spotRy('keys'); spotAt('keys', p.c); p.n.set(-Math.sin(ry) * .06, .9982, -Math.cos(ry) * .06); p.c.y += .0145; p.c.addScaledVector(p.n, .0148); return p; };      // 键帽顶面在哪、朝哪
  function typing(x, dt, slow = 1) {
    const p = S.o.pulse ? clamp(S.o.pulse() || 0) : (x % 3.4 < 2.7 ? .8 : 0); T.gap = .13; T.face = 'work'; if (!sat() || G.ph) return p;
    if (p > .05 && W.t > keys.next - .07 && x > .4 && !keys.up) { keys.up = true; keys.side = rand() < .82 ? -keys.side : keys.side; const r = rand(); keys.f = r < .36 ? 0 : r < .68 ? 1 : r < .88 ? 2 : 3; keys.tap[keys.side > 0 ? 'L' : 'R'][keys.f] = -.07; }      // 先抬这一根，再落
    if (p > .05 && W.t > keys.next && x > .45 && keys.up) {
      keys.next = W.t + between(.7, 1.35) / (lerp(3.2, 7, p) * slow); keys.up = false; const l = keys.side > 0; keys[l ? 'l' : 'r'] = between(.75, 1.15);
      if (rand() < .35) { const j = l ? keys.jL : keys.jR; j[0] = between(-.028, .03); j[2] = between(-.02, .02); }
      bus.emit('hero:key', { left: l });
    }
    keys.dL[0] = keys.jL[0]; keys.dL[1] = keys.l * .0012; keys.dL[2] = keys.jL[2];
    keys.dR[0] = keys.jR[0]; keys.dR[1] = keys.r * .0012; keys.dR[2] = keys.jR[2];
    T.dL = keys.dL; T.dR = keys.dR; both('KB');
    return p;
  }
  const nudge = () => W.t - S.nudge;
  const crossed = x => { T.L = 'H7L'; T.R = 'H7R'; T.gap = .34; T.cp = -4; T.hp = 5; T.hy = 6 * Math.sin(x * .35); T.hr = 3; T.toe = 1; T.hx = .005; };
  const chin = (x, h = 'R') => { T[h] = 'CHIN'; T[other(h)] = 'EDGE1'; T.gap = .13; T.cp = 17; T.cr = h === 'R' ? -4 : 4; T.hr = h === 'R' ? -9 : 9; T.lag = .05; };    // 单手托腮，肘撑在台面上

  // 每个动作：key = 演完要紧那段的秒数（act 返回的 Promise 这时兑现，之前 busy 为真）；rest = 几秒后自己回待机；
  // list = 轮换的几套 [最短, 最长, 函数(x 这一套的秒数, dt, left 还剩几秒)]；one = 只有一套
  // 等命令出结果：不敲键，盯着屏，二十多秒换一套姿势，隔几秒看你一眼
  function waiting(y) {
    T.face = 'scrW'; T.look = 'screen';
    if (y < 8) { T.L = 'EDGE'; T.R = 'EDGE1'; T.gap = .17; T.cp = 7 - 4 * smooth(1, 3, y); T.hr = 3 * smooth(2, 3, y); }
    else { const c = Math.floor((y - 8) / 26) % 3, z = (y - 8) % 26, f = T.face; if (c === 0) crossed(z); else if (c === 1) cup(z, 26 - z); else chin(z, 'L'); if (c === 1 && (z < 1.4 || z > 23.7)) return; T.face = f; }
    const g = y % 9; T.look = g < 6.4 ? 'screen' : y > 40 && g > 7.6 ? 'crew' : null; if (!T.look) T.hy = 12; T.nod = 4 * bump(y % 13, 5, .4);
  }
  // 等玩家：保持前倾带笑，半分钟后端杯，满两分钟招一次手，只这一次
  function forPlayer(x) {
    T.face = 'front'; T.look = 'player'; T.gap = .15; T.cp = 8; T.smile = .4; T.hr = 5; T.L = 'FOLD'; T.R = 'FOLDR'; T.hx = .006 * Math.sin(x / 7 * TAU); T.cr = -T.hx * 90;
    if (x > 600) { both('BOARD'); T.prop = 'board'; T.look = x % 20 < 14 ? null : 'player'; T.hp = 18; T.cp = 2; }
    else if (x > 120 && x < 121.4) { T.R = (x - 120) % .5 < .25 ? 'H10' : 'H10b'; }
    else if (x > 95 && x < 119) { chin(x); T.face = 'front'; T.look = 'player'; T.smile = .35; }
    else if (x > 30 && x < 92) { const y = x - 30; cup(y, 62 - y); T.look = y < 1.2 || y > 60.6 ? null : 'player'; T.smile = .4; }
  }
  // 想事情：坐着的几种，轮着来不重样
  const MULL = {
    chin: [7, 10, x => { T.face = 'work'; chin(x); T.hy = x < 4.5 ? -12 : 10; T.hp = x < 4.5 ? -6 : 3; T.nod = 5 * bump(x, 5.6, .5); }],
    pen: [7, 10, x => {                                          // 转笔：转两圈停一下，像有了点眉目
      T.face = 'work'; T.gap = .17; T.cp = 6; T.L = 'EDGE1'; T.R = 'PEN'; T.prop = x > .35 ? 'pen' : null; T.grip = 'R'; const y = Math.max(0, x - .75), z = y % 2.6; T.twirl = TAU * 2 * smooth(.4, 1.25, z) + (y > 5 ? TAU * smooth(1.5, 1.95, z) : 0); T.wristR = 9 * bump(z, .4, .85); T.dR = [0, .038 * (smooth(.08, .4, z) - smooth(y > 5 ? 1.95 : 1.25, y > 5 ? 2.35 : 1.6, z)), 0];      // 转笔时手抬起来一点，笔不扫进桌面
      T.hy = x < 5 ? 9 : -8; T.hp = x < 5 ? 11 : -4; T.hr = -4; }],
    roof: [7, 9, (x, _, left) => { T.face = 'talk'; const k = left > 1.1 ? 1 : 0; T.gap = lerp(.24, .42, k); T.cp = -12 * k; T.hp = -40 * k + 4; T.hy = 9 * Math.sin(x * .45); T.hr = 4; both('ARMB'); T.relax = .15; T.toe = .6; T.shut = .75 * over(x, 3, 4.6, .3); if (!k) T.nod = 6 * bump(left, .4, .4); }],      // 靠到椅背上看天花板，快想好了才坐回来
    window: [9, 12, (x, _, left) => { const k = left > 1.6; T.face = k ? 'window' : 'work'; T.look = k && x > .5 ? 'window' : null; T.gap = .5; T.turn = 80; T.cp = -3; T.L = 'H3'; T.R = x > 1.3 && k ? 'H15' : 'H4c'; T.hr = 3; T.relax = .2; sway(x, .005, 9); }],
    tap: [6, 9, x => {                                           // 手指轻点台面：三下一停
      T.face = 'work'; T.gap = .16; T.cp = 8; T.L = 'EDGE1'; T.R = 'EDGE'; const z = x % 1.9, a = bump(z, .3, .22) + bump(z, .52, .22) + bump(z, .74, .22); T.wristR = -11 * a; T.dR = [0, .006 * a, 0]; T.hp = 7; T.hy = 9 * Math.sin(x * .7); T.look = x % 5 < 2.4 ? 'screen' : null; T.hr = 3; }],
    cup: [13, 16, (x, dt, left) => { T.face = 'talk'; cup(x, left, true); if (x > 1.2 && left > 2.3) { T.hp = -7; T.hy = 13; T.hr = 4; if (x > 6 && x < 9.4) both('H5s'); T.shut = .4 * over(x, 7, 9, .3); } }],                    // 端起茶杯停在半空，忘了喝
    fold: [6, 9, x => { crossed(x); T.face = 'work'; T.look = x % 6 < 3 ? 'screen' : null; T.hp = 9; }],
  };
  const quietDesk = x => { T.face = 'talk'; T.L = 'EDGE1'; T.R = 'EDGE'; T.gap = .18; T.cp = 4; T.hp = 8; T.hy = 5 * Math.sin(x * .5); };
  const teamLook = x => {                                        // 看着工位：点点头，隔一会儿抬手指一下
    T.face = 'team'; T.look = 'crew'; T.gap = .24; T.L = 'EDGE1'; T.R = 'ARM'; T.cp = 2; T.smile = .28; const y = x % 9; T.nod = 8 * bump(y, 1.1, .38) + 5 * bump(y, 1.6, .34) + 7 * bump(y, 6.6, .4); if (y > 3 && y < 5.2) { T.R = 'POINT'; T.cp = 6; T.wristR = 8 * bump(y, 3.7, .4); } offStack();
  };
  // 递东西给人：先低眼看手里的，递到位了再抬眼看着他；眼睛抬起来那一下眨一次，嘴角带一点点笑
  const offer = (x, on, to = 'player', smile = .2) => { T.look = x < on ? 'held' : to; T.hp = x < on ? 9 : 4; T.smile = smile * smooth(on + .05, on + .5, x); if (x > on - .05 && !S.up) { S.up = true; blinkAt = W.t; } };
  const ACTS = {
    idle: { first: 0, list: [
      [9, 13, x => { T.face = 'talk'; T.gap = .3; T.cp = -4; both('ARM'); T.hy = 13 * Math.sin(x * .5 + .4); T.relax = .2; T.smile = .15; sway(x); }],
      [20, 28, (x, dt, left) => { T.face = 'talk'; cup(x, left); }],
      [9, 13, x => teamLook(x)],
      [9, 13, x => { T.face = 'talk'; T.gap = .17; T.cp = 6; T.L = 'FOLD'; T.R = 'FOLDR'; T.hy = 10 * Math.sin(x * .45); T.smile = .2; T.relax = .15; T.hr = 3; sway(x, .005, 9); }],
      [7, 9, (x, dt, left) => ACTS.phone.one(x, dt, left)],
      [8, 11, x => MULL.window[2](x, 0, 9)],
    ] },
    accept: { key: 1.8, rest: 5, one: x => {
      if (S.o.small) { S.keyEnd &&= .7; S.rest = 1.6; T.face = x < .35 ? 'front' : 'work'; T.look = x < .55 ? 'player' : null; T.R = x < .75 ? 'H13' : 'EDGE'; T.L = 'EDGE1'; T.nod = 10 * bump(x, .05, .28); T.smile = .4; T.lag = .05; return; }   // 收到回答：点一下头，手先转回去，头晚一点
      if (S.o.busy) { typing(x, W.dt); T.look = x < 1 ? 'player' : 'keys'; T.nod = 9 * bump(x, .4, .3); T.smile = .3; return; }     // 正忙时插话：手不停，只点一下头
      T.face = 'front'; T.look = 'player'; T.gap = .18; T.cp = 5 * smooth(.1, .5, x); T.smile = .6 * smooth(.2, .5, x) * (x < 4 ? 1 : .5); T.nod = 14 * bump(x, .55, .34) + 8 * bump(x, .98, .3);
      if (S.o.gift) { both(x < 2.2 ? 'GIVE' : 'EDGE1'); T.prop = x < 2.2 ? 'note' : null; if (x > .35 && x < 2.2) offer(x, 1.5, 'player', .3); }
      else { T.R = x < 2 ? 'H13' : 'FOLDR'; T.L = x < 2 ? 'EDGE1' : 'FOLD'; }
    } },
    think: { first: 0, list: ['chin', 'pen', 'roof', 'tap', 'window', 'cup', 'fold'].map(n => MULL[n]) },
    think2: { one: x => crossed(x) },
    think3: { one: x => {
      if (mode === 'stand') { const y = x % 14; T.R = y < 5 ? 'H15' : 'H4'; T.L = y < 5 ? 'H3' : 'H4'; T.hp = -4; T.hy = 6 * Math.sin(x * .3); T.hr = y < 5 ? 4 : 0; T.hx = .01 * Math.sin(x * .6); return; }       // 走到窗边想：看着外面
      MULL.window[2](x, 0, 9);
    } },
    search: { list: [
      [6, 8, x => {                                              // 朝屏一送，然后一条条往上划着看
        T.face = 'scrR'; T.look = 'screen'; T.gap = .15; T.L = 'EDGE1'; T.cp = 6; T.fast = x < 1 ? 1.3 : 1; if (x < 1.1) { T.R = x < .4 ? 'SWIPE' : 'SWIPE2'; T.cy = x < .4 ? -7 : 7; return; }
        const z = (x - 1.1) % 1.7; T.R = z < .55 ? 'SWIPE' : z < 1 ? 'SWIPEu' : 'SWIPE'; T.hp = 2; T.shake = 4 * Math.sin(x * 1.5); T.nod = 4 * bump(x, 4.3, .35); }],
      [6, 9, x => { chin(x, 'L'); T.R = 'EDGE'; T.face = 'scrR'; T.look = 'screen'; T.shake = 4.5 * Math.sin(x * 1.5); T.wristR = -8 * bump(x % 2.2, .4, .25); T.nod = 6 * bump(x, 3.6, .4); }],
    ] },
    read: { list: [[14, 20, x => {
      if (S.o.from === 'screen') { const y = x % 7; T.face = 'scrR'; T.look = 'screen'; T.gap = .15; T.L = 'EDGE1'; T.R = y < .5 ? 'SWIPE' : y < .95 ? 'SWIPEu' : y < 4.4 ? 'EDGE' : 'H15'; T.cp = 7; T.hr = y > 4.4 ? 5 : 0; T.shake = 4 * Math.sin(x * 1.6); return; }
      T.face = 'read'; T.gap = .26; T.cp = 1; both('BOARD'); T.prop = 'board'; const c = x % 4 / 4; T.hp = lerp(20, 13, smooth(0, 1, c)); T.hy = 6 + 4 * Math.sin(x * 1.9); T.hx = .005 * Math.sin(x * .8);     // 托着一份文件看
      if ((x > 2 && x % 5 < .38) || nudge() < .38) { T.R = 'BOARDf'; T.hr = 3; }
    }], [8, 12, x => {
      if (S.o.from === 'screen') { chin(x, 'L'); T.R = 'EDGE'; T.face = 'scrR'; T.look = 'screen'; T.shake = 4 * Math.sin(x * 1.5); T.nod = 5 * bump(x, 4, .4); return; }
      T.face = 'read'; T.look = 'doc'; T.gap = .13; T.cp = 11; T.L = 'DOC'; const z = x % 3.4; T.R = nudge() < .4 ? 'DOCb' : 'DOCa'; T.dR = [lerp(.05, -.09, smooth(.2, 1.5, z)), 0, lerp(.09, .02, z / 3.4)]; T.shake = 3 * Math.sin(x * 1.8); T.hr = 3;           // 摊在台上看：手指跟着行往下走
    }]] },
    type: { list: [
      [10, 16, (x, dt) => { if (S.o.edit && x < .85) { typing(0, dt); T.R = 'SWIPE'; T.look = 'screen'; T.cp = 7; return; } const lean = smooth(3.5, 5, x), p = typing(x, dt, 1 + .15 * lean); T.cp = 9 + 4 * lean; T.look = 'screen'; if (p < .05) T.hr = 3; T.shake = 3 * Math.sin(x * 1.25); }],
      [8, 12, (x, dt) => { T.cp = 12; T.hr = 4; typing(x, dt, 1.15); T.hp = 14; T.hy = 5 - 3 * Math.sin(x * 1.1); T.look = x % 6 < 4.4 ? 'screen' : 'keys'; T.hx = .005; }],
    ], tail: x => { T.face = 'work'; T.gap = x < .5 ? .13 : .2; both('KB'); if (x < .13) T.R = 'ENT'; else if (x < .26) T.R = 'ENTd'; else if (x > .34) T.R = 'KBup'; T.fast = 1.6; T.lag = 0; T.look = 'screen'; T.cp = x < .4 ? 11 : 3; if (x > .5) { T.smile = .2; T.nod = 6 * bump(x, .6, .3); } } },   // 敲完最后一下：直起身看半秒
    run: { one: (x, dt) => {
      const n = S.o.cmd ? clamp(S.o.cmd.length / 40, .5, 1.5) : .8;
      if (x < n) { typing(x + .3, dt, 1.2); T.look = x < .4 ? 'keys' : 'screen'; T.cp = 11; }
      else if (x < n + .55) { const y = x - n; T.face = 'work'; T.gap = .13; T.L = 'KB'; T.R = y < .13 ? 'ENT' : y < .3 ? 'ENTd' : 'KBup'; T.lag = 0; T.fast = 1.6; T.look = 'screen'; T.cp = 9; if (y > .15 && !S.ent) { S.ent = true; bus.emit('hero:key', { left: false, enter: true }); } }
      else waiting(x - n - .55);
    } },
    look: { list: [
      [5, 7, x => {
        T.face = 'scrW'; T.look = 'screen'; T.L = 'EDGE1'; T.R = 'EDGE'; T.gap = .17;
        if (S.o.small) { T.look = x < 1.3 ? 'screen' : null; T.cp = 7 - 6 * smooth(.6, 1, x); T.hy = 10; T.smile = .4 * smooth(.6, 1, x); T.nod = 7 * bump(x, 1.35, .3); T.hr = 3; return; }          // 看一眼结果：直起身，笑一下
        T.face = 'scrR'; T.cp = 4 + 9 * smooth(.4, .9, x); T.hr = 6; T.nod = 6 * bump(x, 3, .35);
      }],
      [5, 7, x => { T.face = 'scrR'; T.look = x % 5 < 3.4 ? 'screen' : null; T.gap = .28; T.cp = -3; T.hr = -5; T.R = 'H15'; T.L = 'H3'; }],
    ] },
    call: { key: 2, rest: 3.4, one: x => {                       // 派活：转向工位，招手 → 把纸条递出去
      T.face = 'team'; T.look = 'crew'; T.gap = .16; T.L = T.R = 'EDGE1'; offStack(); const many = (S.o.count ?? 1) >= 3, h = nearHand();
      if (many) { if (x < 1.7) T[h] = 'H8'; T.cy = lerp(-14, 12, smooth(.3, 1.4, x)); } else if (x < .5) T[h] = 'H10'; else if (x < 2.1) { both('GIVE'); T.prop = x < 1.4 ? 'note' : null; T.cp = 9; if (x < 1.4) offer(x, 1.12, 'crew', 0); }
      if (x > 1.2) T.smile = .3; T.nod = 7 * bump(x, 2.2, .35); if (x > 1.4 && !S.ent) { S.ent = true; fly(S.o.to ?? crewAt, S.o.count ?? 1); bus.emit('hero:hand', 'call'); }
    } },
    receive: { key: 2.1, rest: 3.2, one: x => {                  // 知道有人做完了：转过去看着他过来。人到了才伸手，接纸那一套在 handoff 里
      if (W.mods.clawd?.spots && !S.o.to) {
        const c = W.mods.clawd.spots.find(s => s.occ)?.occ, bad = S.o.fail || S.o.ok === false, h = nearHand(), y = x - .5; T.face = 'team'; T.look = c ? c.head : 'crew'; T.gap = .17; T.cp = 5; T.L = T.R = 'EDGE1'; offStack(); T.smile = .3; T.turn = 150;
        if (bad) { T.cp = 9; T.smile = .2; if (y > 0 && y < 1.2) T[h] = y % .6 < .3 ? 'PAT' : 'PATd'; } else T.nod = 8 * bump(x, .8, .34); return;      // 没做成也不皱眉，隔空拍两下
      }
      const c = giver(), at = S.o.to ?? c, bad = S.o.fail || S.o.ok === false, h = nearHand(); T.look = x < .8 || (x > 1.7 && x < 2.5) ? at : null; T.face = S.o.busy ? 'work' : clampTo(c); T.gap = .13; T.turn = 170; T.L = T.R = 'EDGE1';
      if (x < .95) { T[h] = x > .15 ? 'REACH' : 'EDGE'; T.cp = 15; T.grip = h; if (x > .45 && !S.ent) { S.ent = true; const n = props.note; n.from.copy(c); n.from.y += .35; n.in = 0; } T.prop = x > .5 ? 'note' : null; return; }
      if (bad) { T.cp = 9; T.look = at; const y = x - 1; T[h] = y < 1.2 ? (y % .6 < .3 ? 'PAT' : 'PATd') : 'EDGE'; T.smile = .2; return; }        // 没做成也不皱眉，隔空拍两下
      if (x < 2.4) { both(S.o.busy ? 'EDGE1' : 'GIVE'); T.prop = 'note'; T.grip = S.o.busy ? h : 'mid'; if (!T.look) { T.look = 'held'; T.hp = 11; } T.cp = 5; } T.smile = .45 * smooth(1.4, 1.8, x); T.nod = 9 * bump(x, 1.9, .32);
    } },
    // 瞬间一：停手 → 静 0.15 秒 → 回头。这里的时刻不要动
    ask: { key: 1.35, one: x => {
      const kb = S.pre.L === 'KB', p = S.pre; T.lag = 0;
      if (x < .4) { T.keep = true; T.calm = 1 - smooth(.08, .25, x); T.L = kb && x > .1 ? 'KBup' : p.L; T.R = p.R === 'KB' && x > .1 ? 'KBup' : p.R; T.prop = p.prop; T.grip = p.grip; T.fast = 1.7; T.hp = p.hp; T.hy = p.hy; T.cp = p.cp; T.gap = p.gap; T.look = p.look; T.face = 'hold'; return; }
      T.look = 'player'; T.turn = 260; T.face = x < .55 ? 'hold' : 'front'; T.chestWait = x < .5; T.gap = x < .55 ? p.gap : .15; T.cp = x < .5 ? p.cp : 8; if (x < .62) { T.L = kb ? 'KBup' : p.L; T.R = p.R === 'KB' ? 'KBup' : p.R; } else { T.L = 'FOLD'; T.R = 'FOLDR'; }
      T.smile = .5 * smooth(1.05, 1.35, x); T.hr = 5 * smooth(1, 1.6, x); if (x > 4) { T.hx = .006 * Math.sin((x - 4) / 7 * TAU); T.cr = -T.hx * 90; }
      if (x > 30) forPlayer(x);
    } },
    // opts.from: 'run' 等命令；'crew' 等小助手；'player' 等玩家。不带 from 是等回复，走 quiet 那套
    wait: { one: x => {
      if (S.o.from === 'player') return forPlayer(x); if (S.o.from !== 'crew') return waiting(x);
      const c = Math.floor(x / 13) % 4, z = x % 13; if (c === 0) teamLook(z); else if (c === 1) { crossed(z); T.gap = .3; } else if (c === 2) { chin(z, nearHand()); } else { T.L = 'FOLD'; T.R = 'FOLDR'; T.gap = .18; T.cp = 5; T.smile = .2; }
      T.face = 'team'; T.look = z % 6.5 < 4.6 ? 'crew' : null; if (!T.look) T.hy = 9;
    } },
    permit: { key: 1, one: x => { T.face = 'front'; T.look = 'player'; T.gap = .17; T.cp = 5; T.prop = 'slip'; T.grip = 'R'; T.R = x < 30 ? 'SHOW' : 'SHOWd'; T.L = 'EDGE1'; T.hx = .005 * Math.sin(x / 8 * TAU); waveOnce(x); } },   // 不笑、头不歪：和提问一眼能分
    allow: { key: 1, rest: 1.2, one: x => { T.face = 'front'; T.look = x < .8 ? 'player' : null; T.gap = .17; T.cp = 4; T.prop = x < .5 ? 'slip' : null; T.grip = 'R'; T.R = x < .5 ? 'SHOW' : 'EDGE'; T.L = 'EDGE1'; T.nod = 10 * bump(x, .1, .32); T.smile = .35; } },
    deny: { key: 1.1, rest: 1.4, one: x => { T.face = 'front'; T.look = x < .3 ? 'player' : null; T.gap = .17; T.cp = 6; T.shut = smooth(.05, .15, x) * smooth(.55, .45, x); T.prop = x < .75 ? 'slip' : null; T.grip = 'R'; T.R = x < .8 ? 'SHOWd' : 'EDGE'; T.L = 'EDGE1'; T.hp = 14; } },
    plan: { key: 1.4, one: x => { T.face = 'front'; T.look = 'player'; T.gap = .28; both('PLAN'); T.prop = 'plan'; T.smile = .35; T.nod = 7 * bump(x, .9, .32); T.hx = .005 * Math.sin(x / 8 * TAU); if (x > 40 && x % 20 < 3) { T.look = null; T.hp = 20; } waveOnce(x); } },
    compact: { one: x => {                                       // 转到纸堆前，往中间拢、压扁、对齐
      T.face = 'stack'; T.gap = .1; T.look = 'stack'; if (S.o.done) { T.cp = 12; both('SQ'); T.dL = T.dR = [x > .1 && x % .3 < .15 && x < .75 ? .035 : 0, .02, 0]; T.lag = 0; T.fast = 1.8; T.smile = .3; if (x > 1) { both('EDGE1'); T.cp = 3; T.look = null; T.nod = 7 * bump(x, 1.1, .3); } return; }
      both('SQ'); if (x < .8) { T.dL = T.dR = [.09, .12, 0]; T.cp = 8; } else if (x < 2.1) { T.dL = T.dR = [.03 * smooth(1.6, .8, x), lerp(.2, .03, smooth(.8, 2, x)), 0]; T.cp = 9 + 7 * smooth(.8, 1.7, x); }
      else { const c = (x - 2.1) % 2, a = .018 * (bump(c, .2, .5) - bump(c, 1.1, .5)); T.dL = [a, .04, 0]; T.dR = [-a, .04, 0]; T.cp = 14; }
    } },
    present: { one: x => {                                       // 交输出内容：一直坐着，往台沿一送 → 看一眼 → 抬头看你
      const p = S.ph; T.smile = .25; if (p === 'stretch') return stretch(x + .1);
      if (p === 'lay') { T.face = 'talk'; T.look = 'goods'; T.gap = .12; T.cp = 11; T.fast = 1.3; T.lag = 0; both('GIVE'); }
      else if (p === 'admire') { T.face = 'talk'; T.look = 'goods'; T.gap = .17; T.cp = 5; T.L = 'FOLD'; T.R = 'FOLDR'; T.smile = .4; T.nod = 6 * bump(x, .5, .34); }
      else { T.face = 'front'; T.look = 'player'; T.gap = .17; T.cp = 5; T.smile = .5; T.L = 'EDGE1'; T.R = x < 2.6 ? 'OPEN' : 'EDGE1'; T.hx = .006 * Math.sin(x); T.nod = 8 * bump(x, .35, .3); }
    } },
    sum: { one: x => {
      T.face = 'front'; T.look = x % 11 > 9.6 ? null : 'player'; T.hy = 14; T.smile = .3; T.cp = 5; T.gap = .17; T.L = 'FOLD'; T.R = 'FOLDR'; T.hx = .007 * Math.sin(x / 7 * TAU); T.cr = -T.hx * 80;
      const i = Math.floor(x / 3.4) % 4, y = x % 3.4; if (y < 1.5 && mouthOn) { if (i === 0) T.R = 'OPEN'; else if (i === 1) T.R = 'H13'; else if (i === 2) T.nod = 8 * bump(y, .2, .34); else T.L = T.R = 'OPEN'; } if (i === 2) T.hr = 5;
    } },
    // 小失败（opts.small）：仰一下、凑近看一秒，接着干。大失败：扶额 → 叹一口气 → 坐直，面对玩家
    fail: { key: 1.6, one: x => {
      if (S.o.small) { S.rest = 2.6; T.look = S.o.at ?? 'screen'; T.face = 'scrW'; T.L = 'EDGE1'; T.R = x < .3 || x > 1.7 ? 'EDGE' : 'H15'; T.gap = .16; T.hp = x < .3 ? -7 : 10; T.cp = x < .3 ? -5 : 5 + 9 * smooth(.45, .75, x); T.sad = .35 * smooth(.05, .15, x) * smooth(.9, .7, x); T.fast = 1.3; return; }
      if (x < 1.7) { T.R = 'H14'; T.L = 'EDGE1'; T.gap = .15; T.cp = 12; T.hp = 16; T.keep = true; T.shut = .85 * smooth(.25, .4, x) * smooth(1.6, 1.3, x); T.sad = .4; }
      else if (x < 3.4) { T.face = 'front'; both('ARM'); T.gap = .3; T.cp = -3 - 4 * over(x, 1.7, 3, .4); T.hp = 12; T.shut = .6 * over(x, 2, 2.9, .25); T.sad = .4; }                  // 往后一靠，叹口气
      else { T.face = 'front'; T.L = 'FOLD'; T.R = 'FOLDR'; T.gap = .16; T.look = x % 9 > 6.4 ? 'screen' : 'player'; T.sad = .4 * smooth(6, 3.8, x) + .12; T.cp = 7; T.hr = 4; T.nod = 6 * bump(x, 3.9, .4); T.smile = .12 * smooth(4, 6, x); T.hx = .005 * Math.sin(x); }      // 坐直了，看看屏再看看你：我们接着来
    } },
    halt: { key: 1.2, one: x => {
      T.lag = 0; T.fast = x < .6 ? 1.9 : 1; if (x < .6) { both('H18'); T.face = 'hold'; T.keep = true; T.calm = 0; T.hp = 2; T.cp = -3; T.gap = .22; return; }
      T.face = 'front'; T.look = 'player'; T.gap = .18; T.cp = 5; T.nod = 9 * bump(x, .95, .32); T.smile = .25 * smooth(1, 1.3, x); T.hx = .005 * Math.sin(x * .8); T.L = 'EDGE1'; T.R = x < 1.4 ? 'EDGE1' : x < 8 ? 'H13' : 'FOLDR'; if (x > 8) T.L = 'FOLD';      // 手按胸口：听到了，等你下一句
    } },
    sleep: { one: x => { T.face = 'talk'; T.gap = .34; T.cp = -4; both('LAP'); T.R = 'LAPR'; if (x > .8) { const c = x % 5.2 / 5.2; T.hp = c < .8 ? lerp(4, 20, smooth(0, .8, c)) : lerp(20, 4, smooth(.8, 1, c)); T.shut = 1; T.hr = 7; T.hy = 6; T.relax = .3; T.fast = .6; } } },   // 体力用完，靠在椅子上打盹：不难过
    wake: { key: 2, rest: 3, one: x => { T.face = 'talk'; if (x < 2) stretch(x); else { T.L = 'EDGE1'; T.R = 'EDGE'; T.cp = 5; } T.smile = .4 * smooth(1.6, 2.1, x); } },
    offline: { one: x => { T.L = x < .4 && S.pre.L === 'KB' ? 'KBup' : 'EDGE1'; T.R = x < .4 && S.pre.R === 'KB' ? 'KBup' : 'EDGE'; T.lag = 0; T.gap = .2; T.cp = 2; T.hy = 8; T.look = x > 1 && x % 16 < 5 ? 'window' : null; T.hp = 5; T.calm = .8; T.hx = .005 * Math.sin(x * .5); } },
    quiet: { first: 0, list: [                                              // 等回复：手搭桌沿看小屏，不托腮，因为不知道她在不在想
      [8, 11, x => { quietDesk(x); T.face = 'scrW'; T.look = x % 9 < 6.5 ? 'screen' : null; }],
      [12, 17, x => { T.face = 'talk'; T.gap = .28; T.cp = -3; T.hp = 3; T.hy = 8; sway(x, .007, 6); }],
      [22, 34, (x, dt, left) => { T.face = 'talk'; cup(x, left); }],
      [9, 12, x => teamLook(x)],
    ] },
    greet: { key: 1.6, rest: 3.5, one: x => { T.face = 'front'; T.look = 'player'; T.smile = .5; T.hr = 5; T.cp = 4; T.L = 'EDGE1'; T.R = x < 1.7 ? (x < .35 || (x - .35) % .56 < .28 ? 'H10' : 'H10b') : 'EDGE'; } },
    tea: { rest: 16, one: x => cup(x, 16 - x) },
    phone: { rest: 8, one: (x, dt, left) => {                    // 手机震了一下：把桌上那部拿起来看，拇指划两下，放回原处
      if (!sat()) { sway(x); return; } const end = left ?? 8 - x, h = phoneHand; T.face = 'work'; T.gap = .17; T[other(h)] = 'EDGE1'; T.grip = h; const go = x < 1.45 || end < 2.6; T.prop = x > .1 && end > 1.4 ? 'phone' : null; if (go) { T.face = spotRy('phone') + (h === 'R' ? -.04 : .04); T.gap = .115; T.cp = 13; T[other(h)] = 'EDGE'; } if (x < .95 || end < 1.4) { T[h] = end < 1.4 ? 'EDGE' : 'PHD'; T.look = 'phone'; T.fast = 1.2; return; }
      T[h] = 'CELL'; if (!go) { T.gap = .24; T.cp = 1; } T.look = 'held'; T.hp = 11; T.hy = h === 'L' ? 9 : -9; T.smile = .25 * smooth(2.5, 3.2, x); T[h === 'L' ? 'wristL' : 'wristR'] = 5 * (bump(x, 1.9, .3) + bump(x, 3.4, .3)); T.nod = 5 * bump(x, 4.4, .35); } },
    stretch: { key: 2, rest: 2.6, one: x => { if (x < 2) stretch(x); } },
    team: { rest: 18, one: x => teamLook(x) },
    praise: { key: 2.2, rest: 5, one: x => {                     // 被夸：肩膀一缩，手捂胸口笑，晃两下，又坐正
      T.face = 'front'; T.look = x > .5 && x < 1.3 ? null : 'player'; T.gap = .18; T.cp = 4 + 5 * bump(x, .3, .6); T.hp = 14; T.hr = 7 * smooth(.2, .7, x); T.smile = .6 * smooth(.15, .5, x); T.L = x < 2.6 ? 'H12c' : 'FOLD'; T.R = x < 2.6 ? 'H13' : 'FOLDR'; T.shut = .7 * over(x, .5, 1.4, .2); T.hx = .009 * Math.sin(x * 5.2) * over(x, .6, 2.6, .3); T.nod = 8 * bump(x, 1.9, .34); } },
    pose: { one: x => { Object.assign(T, S.o); if (S.o.prop === 'note' && !S.o.look) offer(x, 1.1); } },                   // 直接摆姿势：opts 就是 T 里的字段，例如 {L:'H8', look:'screen'}
  };
  function stretch(x) { T.gap = .4; if (x < 1.75) { both('UP'); T.cp = -9 * smooth(0, .6, x); T.hp = -14; T.shut = x > .3 && x < 1.5 ? .95 : 0; T.fast = .75; T.hr = 3 * Math.sin(x * 2.4); } else both('ARM'); }
  const offStack = () => { if (Math.abs(angDelta(YAW.team, spotRy('stack'))) < .3) { T.gap = .27; T.dL = T.dR = [.02, 0, -.055]; } };      // 朝工位时纸堆正好在跟前的：坐开一点，手也收回台沿上，纸堆再高也碰不到
  const nearHand = () => (angDelta(yaw, angTo(crewAt)) > 0 ? 'L' : 'R');                       // 靠工位那边的手
  const giver = () => { const q = W.mods.clawd?.spots, p = q?.find(s => s.occ) ?? q?.[0]; return p ? _g.set(p.x, p.y + .55, p.z) : _g.copy(crewAt).sub(hub).setLength(b.r + .24).add(hub).setY(.6); }, _g = v3(), clampTo = p => inSeat(angTo(p));
  // 接报告：听小助手的时间，不听剧本的。人快到了先转过去看着他，纸举起来才伸手；接过来看一眼，后面没人了就放到纸堆上。手头的动作停在原处，接完接着演。
  // 他身上有 taken 这一格，就是会举着等到她接；没有的话只在他举着的那一秒里接，赶不上就不伸手
  const G = { ph: '', at: 0, s: null, c: null, n: 0, i: 0, h: 'L', r: 0 }, took = new WeakMap(), BUSY = new Set(['ask', 'permit', 'allow', 'deny', 'plan', 'halt', 'present', 'fail', 'sum', 'sleep', 'wake', 'offline', 'greet', 'accept', 'compact', 'stretch', 'call', 'pose', 'praise']);
  const offers = (s, t) => { const c = s.occ; if (!c || took.get(c) === c.resultAt) return false; return c.state === 'hand' ? 'taken' in c ? !c.taken : t - c.t0 < .5 : c.state === 'walk' && Math.hypot(c.x - s.x, c.z - s.z) < 1.4; };
  const findOffer = (q, t) => q.find(s => offers(s, t) && s.occ.state === 'hand') ?? q.find(s => offers(s, t));
  const handoffTo = (ph, s, t) => { G.ph = ph; G.at = t; if (s) { G.s = s; G.c = s.occ; G.r = 0; } };
  const stackTop = o => { spotAt('stack', o); o.y += .008 + (W.mods.room?.stackTop?.() ?? clamp(W.mods.director?.S?.ctx?.pct ?? 0) * .27); return o; };
  function handoff(t, dt) {
    const q = W.mods.clawd?.spots; if (!q) return;
    if (!G.ph && !q.some(s => s.occ)) return;
    if (!sat() || moving || BUSY.has(S.name)) { G.ph = ''; G.n = 0; return; }
    if (!G.ph) { const s = findOffer(q, t); if (!s) return; G.n = 0; handoffTo('meet', s, t); if (props.cup?.k > .3) S.vEnd = t; }
    S.at += dt; S.vAt += dt; S.vEnd += dt; const x = t - G.at, c = G.c, keepSmile = Math.max(.3, T.smile);
    clear(); T.smile = keepSmile; T.L = T.R = 'EDGE1'; T.lag = .03; T.turn = 190; T.gap = .13; T.cp = 6; T.face = clampTo(G.s); const cur = REPS[G.i], old = REPS[1 - G.i];
    if (G.ph === 'meet') {
      T.look = c.head; if (x < .1) G.h = angDelta(yaw, angTo(G.s)) >= 0 ? 'L' : 'R'; if (G.n) { T.prop = cur; T.grip = other(G.h); T[other(G.h)] = 'BOARD'; }
      if (G.s.occ !== c || x > 5) { G.n ? handoffTo('file', null, t) : G.ph = ''; return; }
      if (c.state !== 'hand' || (!G.r && x < .4)) return; const a = t - c.t0; G.r ||= a > .2 ? t : 0; if (!G.r) return; T[G.h] = 'TAKE'; T.cp = 17; T.gap = .1;
      if (t - G.r > .45 || (!('taken' in c) && a > 1)) {
        G.i = 1 - G.i; G.n++; const p = props[REPS[G.i]]; p.from.copy(c.head); p.from.y += .13; p.k = 1; p.in = p.g = p.flat = 0; p.side = G.h; p.m = 0; p.grip = G.h; p.drop = null; c.taken = t; took.set(c, c.resultAt); bus.emit('hero:hand', 'take'); handoffTo('got', null, t);
      }
    } else if (G.ph === 'got') {
      T.prop = cur; if (G.n > 1) { T.prop2 = old; T.grip2 = other(G.h); } if (x < .4) { T.grip = G.h; T[G.h] = 'TAKE'; T.cp = 15 - 12 * x; T.look = c.head; if (G.n > 1) T[other(G.h)] = 'BOARD'; return; }
      both('BOARD'); T.gap = .17; if (x < 1.15) { T.look = 'held'; T.hp = 12; T.shake = 3 * Math.sin(x * 9); } else { T.look = c.head; T.nod = 10 * bump(x, 1.2, .34); T.smile = .5; }       // 看一眼，再抬头朝他点一下
      const s = x > .9 ? findOffer(q, t) : null; if (s) handoffTo('meet', s, t); else if (x > 1.65) handoffTo('file', null, t);
    } else {
      // 纸堆高的时候：先在跟前把纸举过堆顶再往前放，放完先抽回来再落手，两头都不从纸里穿。
      // 再高就到她脸前了，举纸会挡脸：坐开一点，手停在胸前往上一送，纸自己滑上堆顶
      T.face = 'stack'; T.look = 'stack'; T.flat = x > .3 ? .9 : 0; T.turn = 170; const h = stackTop(_g).y - DH, tall = h > .15, k = clamp((h - .06) / .14), a = .35 + .3 * k, out = a + .95, end = out + .35 * k, lift = 1 - smooth(a, a + .4, x), down = x > (tall ? .85 : a + .65);
      T.cp = 3 + (tall ? 3 : 9) * smooth(a - .05, a + .45, x); if (tall) { const s = bump(x, .85, .5); T.gap = .27; T.L = T.R = x < 1.25 ? 'BOARD' : 'EDGE1'; T.dL = T.dR = x < 1.25 ? [0, .06 * s - .04, .05 * s] : [.02, 0, -.055]; T.hp = 4; }
      else if (x > a && x < out) { T.L = T.R = 'LAY'; T.gap = .1; T.dL = T.dR = [0, h + k * (.02 + .08 * lift), -.1 * k * lift]; }
      else if (x < end) { both('BOARD'); T.gap = lerp(.1, .24, k); T.dL = T.dR = [0, h + .06 * k, -.12 * k]; }
      else { T.gap = lerp(.1, .27, k); T.dL = T.dR = [.02 * k, 0, -.055 * k]; }
      if (!down) { T.prop = cur; if (G.n > 1) T.prop2 = old; T.grip2 = 'mid'; } else for (const n of REPS) { const p = props[n]; if (p.k > .5 && p.drop == null) { p.drop = 0; p.up = tall; p.from.copy(p.obj.position); p.q0 = p.obj.quaternion.clone(); } }
      if (x > end + .2) { const s = findOffer(q, t); G.n = 0; if (s) handoffTo('meet', s, t); else G.ph = ''; }
    }
  }
  // 这些事得坐在台前做：她站在别处时先走回来，坐稳了再从头演
  const NEED = new Set(['type', 'run', 'read', 'search', 'look', 'compact', 'think', 'think2', 'call', 'receive', 'quiet', 'wait', 'wake', 'sleep', 'tea', 'phone', 'stretch', 'team', 'praise']);
  const HASTE = new Set(['type', 'run', 'read', 'search', 'look', 'call', 'compact']);      // 有活等着：走快些回来
  let tailAt = -1;
  function act(name, o = {}) {
    const said = name; if (!ACTS[name]) name = 'idle'; if (name === 'wait' && !o.from) name = 'quiet';
    if (name === 'type' && o.end) { tailAt = W.t; keys.next = W.t + .3; bus.emit('hero:key', { left: false, enter: true }); return wait(.8); }
    const same = S.name === name && (['call', 'receive'].includes(name) ? W.t - S.at < ACTS[name].key : !ACTS[name].key && name !== 'present' && !o.restart && !!o.done === !!S.o.done);      // 接连派几个、接连几个做完：同一下手势接着做，不从头来
    if (same) { Object.assign(S.o, o); S.nudge = W.t; return Promise.resolve(true); }                  // 已经在演：只更新参数，读文件时顺手翻一页
    S.res?.(false); S.tok++; tailAt = -1; S.back = 0;
    Object.assign(S, { name, at: W.t, o: { ...o }, pre: { L: T.L, R: T.R, hp: T.hp, hy: T.hy, cp: T.cp, gap: T.gap, look: T.look, prop: T.prop, grip: T.grip }, v: -1, vEnd: 0, ph: '', ent: false, up: false, rest: ACTS[name].rest ?? Infinity, keyEnd: ACTS[name].key ?? 0, had: props.cup ? props.cup.k > .5 : false });
    if (name === 'permit' && props.slip.tex.last?.[0] !== (o.text ?? '')) props.slip.tex.paint(o.text ?? '');
    api.state = said; holdYaw = faceTo;
    if (!sat() && !moving?.seat) {                                // 需要玩家的事：走到一半也先停下看着你，过一会儿回到座位上等
      if (['ask', 'permit', 'plan', 'halt'].includes(name)) { stopWalk(); S.back = W.t + 2.4; } else if (NEED.has(name)) go('desk', { inner: true, speed: HASTE.has(name) ? 1.8 : 1.1 });
    } else if (moving?.seat && HASTE.has(name)) moving.sp = Math.max(moving.sp, 1.8);
    return new Promise(res => { S.res = res; if (name === 'present') { S.keyEnd = Infinity; const tok = S.tok; deliver(tok, o).then(() => { if (S.tok === tok) S.keyEnd = 0; }); } else if (!ACTS[name].key) { res(true); S.res = null; } });
  }
  // 交付：坐稳 →（长单才）伸个懒腰 → 往台沿一送，输出内容在那儿一件件冒出来 → 看一眼 → 抬头看你。opts.card = 没有文件，只抬头摊手
  async function deliver(tok, o) {
    const on = () => S.tok === tok, ph = async (p, sec) => { S.ph = p; S.phAt = W.t; await wait(sec); return on(); };
    if (!sat() || moving) { await go('desk', { inner: true, speed: 1.4 }); if (!on()) return; }
    if (!o.card) { if (o.stretch && !await ph('stretch', 1.6)) return; if (!await ph('lay', .55)) return; bus.emit('hero:put'); if (!await ph('admire', 1.1)) return; }
    if (!await ph('turn', 1)) return; S.res?.(true); S.res = null; S.keyEnd = 0;
  }
  function direct(t, dt) {
    clear(); const a = ACTS[S.name]; if (NEED.has(S.name) && !sat()) { S.at += dt; S.vAt += dt; S.vEnd += dt; } const x = t - S.at;
    if (S.keyEnd && x >= S.keyEnd) { S.keyEnd = 0; S.res?.(true); S.res = null; }
    if (x > S.rest) { act('idle'); return direct(t, dt); }
    if (S.name === 'type' && tailAt >= 0) return a.tail(t - tailAt);
    if (S.name === 'present') return a.one(t - (S.phAt ?? S.at), dt);
    if (a.one) return a.one(x, dt);
    if (t >= S.vEnd) {                                          // 换一套，不和最近几套重样
      S.had = props.cup ? props.cup.k > .5 : false; const n = a.list.length, was = S.seen?.name === S.name ? S.seen.v : []; let v = S.v < 0 ? S.o.v ?? (a.first ?? -1) : -1; while (v < 0 || (S.o.v == null && n > 1 && was.includes(v))) v = Math.floor(rand() * n);
      S.v = v; S.seen = { name: S.name, v: [...was, v].slice(-Math.min(3, n - 1)) }; S.vAt = t; S.vEnd = t + between(a.list[v][0], a.list[v][1]);
    }
    a.list[S.v][2](t - S.vAt, dt, S.vEnd - t);
  }

  // 你插了一句话：手上的活不停，只抬头看你一眼、点点头
  let nodAt = -99, nods = 1; const nod = (n = 1) => { nodAt = W.t; nods = n; };
  const nodding = t => { const x = t - nodAt; if (x > 1.6) return; if (x < 1.2) T.gz = 'player'; T.nod += 11 * bump(x, .3, .34) + (nods > 1 ? 9 * bump(x, .74, .3) : 0); T.smile = Math.max(T.smile, .35 * over(x, 0, 1.6, .2)); };

  // ================= 椅子、起身、走路 =================
  const yawV = new Spring(YAW.talk), sR = new Spring(r0 - .2); let yaw = yawV.x, orbit = yaw, faceTo = yaw, holdYaw = yaw, homeRy = YAW.work, moving = null, speed = 0, park = null, cupSide = 1; const vel = v3(), step = { t: 0 }, way = { x: 0, z: 0 }, glide = { x: 0, z: 0 }; let spot = null;
  let HZ = SIT.back - R.hips.z, FZ = .385 - HZ; const OFF = .13, UP = .53;                                                  // 坐着时脚印原点在椅子中心后面多少；站起来时在椅子前面多少；站起来时离环心多远
  const dir = (y, r = 1) => ({ x: Math.sin(y) * r, z: Math.cos(y) * r }), standAt = y => { const d = dir(y, UP); return { x: hub.x + d.x, z: hub.z + d.z, ry: y }; };
  const putChair = (x, z, ry) => { ch.x = x; ch.z = z; ch.ry = ry; B.place?.(x, z, ry); };
  const inside = p => Math.hypot(p.x - hub.x, p.z - hub.z) < r0 - .2, toward = p => Math.atan2(p.x - pos.x, p.z - pos.z), isSeat = n => typeof n === 'string' && !!W.anchors[n]?.sit;
  const nearest = p => { let m = 'desk', d = 9e9; for (const n in W.anchors) { if (n === 'hub') continue; const a = W.anchors[n], e = Math.hypot(a.x - p.x, a.z - p.z); if (e < d - .01) { d = e; m = n; } } return m; };
  function stopWalk() { if (!moving) return; moving.res(false); moving = null; homeRy = yaw; speed = 0; spot = null; api.where = nearest(pos); }
  // 去哪：座位名（desk side front team）只是转椅子；站位名、坐标是走过去。站着要回座位，会自己走回来坐下
  function go(to, { speed: sp = 1.1, inner = false } = {}) {
    let a = typeof to === 'string' ? W.anchors[to] : to; if (!a) return Promise.resolve(false); const seat = isSeat(to), ry = a.ry ?? yaw; if (!seat && !inside(a)) a = nudgeOut({ x: a.x, z: a.z }, .24);      // 站位离家具太近时退开一点，裙子才不穿台子
    if (!moving && to === api.where && (seat ? mode === 'sit' : mode === 'stand' && Math.hypot(a.x - pos.x, a.z - pos.z) < .05)) { homeRy = ry; return Promise.resolve(true); }
    moving?.res(false); homeRy = ry; api.where = typeof to === 'string' ? to : nearest(a); if (!inner) { if (S.name === 'present' && S.keyEnd) act('idle'); S.back = 0; }
    return new Promise(res => { moving = { seat, x: a.x, z: a.z, ry, sp, res, inner, pts: null }; });
  }
  const arrive = () => { const m = moving; moving = null; m?.res(true); };
  // 椅子停到哪一边、人从哪一边进出：椅子和人各走一边
  const sideOf = p => (Math.sign(angDelta(b.ry, Math.atan2(p.x - hub.x, p.z - hub.z))) || 1), beside = (s, a, r) => { const p = b.at(s * a, r); return { x: p.x, z: p.z }; };
  let rear = 0;                                                               // 你站在她背后：她转到头就停住，记着是朝哪边转的，免得两边来回甩
  function faceYaw() {
    const f = T.face; if (typeof f === 'number') return mode === 'sit' ? inSeat(f, deg(100)) : f; if (f === 'hold') return holdYaw;
    if (mode === 'sit') {
      if (f === 'front') {
        const d = angDelta(b.ry, angTo(W.camera.position)); if (Math.abs(d) <= LIM + .3) { rear = 0; return inSeat(Math.atan2(W.camera.position.x - ch.x, W.camera.position.z - ch.z)); }
        if (!rear || (Math.sign(d) !== rear && Math.abs(d) < Math.PI - .15)) rear = Math.sign(d) || 1; return b.ry + rear * LIM;
      }
      if (f === 'stack') return inSeat(spotRy('stack'), LIM + .2); if (f === 'team') return inSeat(YAW.team);
      return YAW[f] ?? homeRy;
    }
    if (f === 'front') return toward(W.camera.position);
    if (f === 'scrW' || f === 'scrR') { const s = toward(bigAt), d = angDelta(s, toward(W.camera.position)); return s + clamp(d, -.85, .85); }
    if (f === 'team') return homeRy + clamp(angDelta(homeRy, toward(crewAt)), -.9, .9);
    return homeRy;
  }
  const spin = (want, rate, w, dt) => { const t = yawV.x + clamp(angDelta(yawV.x, want), -rate / w * 1.7, rate / w * 1.7); yaw = yawV.to(t, w, .84, dt); };
  const hang = () => { const d = dir(ch.ry, HZ); pos.x = ch.x + d.x; pos.z = ch.z + d.z; pos.y = F0; };            // 人跟着椅子
  function travel(dt) {
    let want = faceYaw();
    if (mode === 'sit') {
      if (moving && !moving.seat) { mode = 'rise'; Object.assign(step, { t: 0, x: ch.x, z: ch.z, k: moving.sp > 1.25 ? 1.25 : 1, side: 0 }); park = null; }
      else {
        // 身子先转，椅子再跟着滑过去。两手要搁台面上、茶杯又正好在跟前：椅子往旁边挪一点，不去压杯子
        let dodge = 0; if (T.L === 'FOLD' || T.R === 'FOLDR') { const c = cupR * Math.sin(angDelta(want, cupYaw)), g = angDelta(T.face === 'front' ? inSeat(angTo(W.camera.position)) : want, cupYaw); if (Math.abs(g) > .07) cupSide = Math.sign(g); if (c * cupSide < .215) dodge = Math.asin(clamp((c - cupSide * .215) / sR.x, -.5, .5)); }
        spin(want, deg(T.turn), 7, dt); orbit += angDelta(orbit, yaw + dodge) * (1 - Math.exp(-dt * 5));
        const off = Math.abs(angDelta(yaw, want)); sR.to(r0 - T.gap - Math.min(.15, off * .25), 5, .95, dt); const c = dir(orbit, sR.x); putChair(hub.x + c.x, hub.z + c.z, yaw); hang(); K = 1; if (moving && off < .08) arrive();
      }
    }
    if (mode === 'rise') {                                         // 手撑台沿 → 椅子往后滑 → 重心送到脚上站起来 → 椅子让到一边
      const t = step.t += dt * step.k, e = dir(yaw), back = smooth(.28, 1, t), r = UP - OFF; want = yaw; yawV.v *= Math.exp(-dt * 8); yaw = yawV.to(yaw, 7, .9, dt); const sl = .52 * smooth(.6, 1.15, t);      // 站起来那一下，椅子顺着往后再滑一截，座面不切进裙摆
      const cx = lerp(step.x, hub.x + e.x * r, back), cz = lerp(step.z, hub.z + e.z * r, back), up = smooth(.85, 1.5, t), ax = cx + e.x * HZ, az = cz + e.z * HZ;
      if (!step.side) { step.side = sideOf({ x: hub.x + e.x, z: hub.z + e.z }); step.park = beside(-step.side, 72, .6); }
      K = 1 - smooth(.92, 1.62, t); pos.x = lerp(ax, hub.x + e.x * UP, up); pos.z = lerp(az, hub.z + e.z * UP, up); pos.y = F0; const g = smooth(1.35, 2.1, t); putChair(lerp(cx - e.x * sl, step.park.x, g), lerp(cz - e.z * sl, step.park.z, g), yaw + step.side * .5 * g);
      if (t >= 1.7) { mode = 'stand'; K = 0; park = { ...step.park, ry: yaw + step.side * .5 }; if (moving) moving.pts = null; prev.copy(pos); }
    } else if (mode === 'down') {                                  // 椅子拉到身后 → 一手拢裙子坐下 → 手搭扶手，滑回台前
      const t = step.t += dt * step.k, e = dir(step.ry), g = smooth(0, .75, t), in2 = smooth(.72, 1.4, t), r = lerp(-.02, .36, in2), q = smooth(.72, 1.42, t); want = step.ry; spin(want, deg(200), 9, dt);
      const cx = lerp(step.x, hub.x + e.x * r, g), cz = lerp(step.z, hub.z + e.z * r, g), sl = .24 * (1 - smooth(1.32, 1.85, t)) * g; putChair(cx - e.x * sl, cz - e.z * sl, step.cy + angDelta(step.cy, step.ry) * g); K = smooth(.78, 1.5, t);
      pos.x = lerp(step.px, cx + e.x * HZ, q); pos.z = lerp(step.pz, cz + e.z * HZ, q); pos.y = F0;
      if (t >= 1.85) { mode = 'sit'; K = 1; sR.x = .36; sR.v = 0; orbit = yaw; if (moving?.seat) moving.pts = null; }
    } else if (mode === 'stand') {
      if (park) putChair(damp(ch.x, park.x, 5, dt), damp(ch.z, park.z, 5, dt), ch.ry + angDelta(ch.ry, park.ry) * (1 - Math.exp(-dt * 5)));
      if (moving && !moving.pts) plan();
      if (moving?.pts.length) {
        const m = moving, p = m.pts[0], dx = p.x - pos.x, dz = p.z - pos.z, d = Math.hypot(dx, dz), last = m.pts.length === 1; want = Math.atan2(dx, dz); let left = d; for (let i = 1; i < m.pts.length; i++) left += Math.hypot(m.pts[i].x - m.pts[i - 1].x, m.pts[i].z - m.pts[i - 1].z);
        const top = Math.min(m.sp * clamp(Math.cos(angDelta(yaw, want)) * 1.3, .12, 1), Math.sqrt(2 * 1.7 * left) + .05); speed += clamp(top - speed, -4 * dt, 2.8 * dt); const s = Math.min(speed * dt, d); if (d > 1e-4) { const k = 1 - Math.exp(-dt * (last ? 10 + 1.2 / Math.max(d, .02) : 10)); way.x += (dx / d - way.x) * k; way.z += (dz / d - way.z) * k; pos.x += way.x * s; pos.z += way.z * s; glide.x = way.x * speed; glide.z = way.z * speed; if (Math.hypot(way.x, way.z) > .5) want = Math.atan2(way.x, way.z); }      // 拐弯走一小段弧：路线上的拐角是折线，照着折，身子会一下子横过去
        if (d - s < (last ? .012 : .16)) { m.pts.shift(); if (!m.pts.length) { speed = 0; spot = p; } } spin(want, deg(330), 10, dt);
      } else {
        // 停下来带一点余势：到站了收在那一点上，半路被叫住就再滑出去十厘米，不是一下子钉死。拆成小步算：一帧只算一步的话，帧数低、重演开快了，会越拉越远，把她甩出屋子
        speed = Math.max(0, speed - 4 * dt); for (let left = dt; left > 1e-5; left -= STEP) { const h = Math.min(left, STEP), dampG = spot ? 24 : 10, kG = spot ? 144 : 0; glide.x += ((spot ? (spot.x - pos.x) * kG : 0) - glide.x * dampG) * h; pos.x += glide.x * h; glide.z += ((spot ? (spot.z - pos.z) * kG : 0) - glide.z * dampG) * h; pos.z += glide.z * h; } if (moving) want = moving.ry; spin(want, deg(T.turn * 1.25), 9, dt);
        if (moving) { const off = Math.abs(angDelta(yaw, want)); if (moving.seat) { if (off < .7) { mode = 'down'; Object.assign(step, { t: 0, k: moving.sp > 1.25 ? 1.35 : 1, x: ch.x, z: ch.z, cy: ch.ry, ry: moving.ry, px: pos.x, pz: pos.z, look: Math.sign(angDelta(moving.ry, toward(ch))) || 1 }); park = null; } } else if (off < .1) arrive(); }
      }
    }
    faceTo = want;
  }
  // 找路：裙摆有半米宽，宽敞的走法优先；绕太远就收窄一档。两头半米不算，站位本来就贴着东西。工位椅子也要绕开；真堵死了才当它们不在
  const route = (a, z) => routeOn(a, z, layer(W.solids.filter(s => s.seat))) ?? routeOn(a, z, undefined, true);
  function routeOn(a, z, clr, last) {
    let best = null, cost = 1e9; for (const [r, k] of [[.46, 1], [.36, 1.12], [.27, 1.35], [.2, 1.6]]) {
      const p = path(a, z, r, clr); let ok = true, q = a, len = 0; for (const n of p) { const d = Math.hypot(n.x - q.x, n.z - q.z), m = Math.ceil(d / .1); len += d; for (let i = 0; i <= m && ok; i++) { const x = q.x + (n.x - q.x) * i / m, y = q.z + (n.z - q.z) * i / m; if (Math.hypot(x - a.x, y - a.z) > .5 && Math.hypot(x - z.x, y - z.z) > .5 && room(x, y, clr) < r - .1) ok = false; } q = n; }
      if (!best || (ok && len * k < cost)) { best = p; if (ok) cost = len * k; }
    } return cost < 1e9 || last ? best : null;
  }
  function plan() {
    const m = moving, near =(p, r = .05) => Math.hypot(p.x - pos.x, p.z - pos.z) < r; m.pts = []; spot = null; if (speed < .1) way.x = way.z = 0;
    // 椅子那一侧站不进人：先朝中间坐下，再转过去
    if (m.seat) { const s = -sideOf(ch); m.ry = yawOf(s * Math.max(6, s * THREE.MathUtils.radToDeg(angDelta(b.ry, inSeat(homeRy))))); const at = standAt(m.ry); if (!inside(pos)) { const via = beside(s, 100, .52); m.pts.push(...route({ x: pos.x, z: pos.z }, via)); } if (!near(at)) m.pts.push(at); return; }
    if (near(m, .06)) return; if (inside(pos)) { const via = beside(-sideOf(ch), 104, .5); m.pts.push(via, ...route(via, { x: m.x, z: m.z })); } else m.pts.push(...route({ x: pos.x, z: pos.z }, { x: m.x, z: m.z }));
  }

  // ---- 脚：踩住地面不滑，差得多了才迈一步。坐着时跟着椅子小碎步 ----
  const foot = { left: { p: v3(), a: v3(), y: 0, y0: 0, t: 1, dur: .3, up: 0, pitch: 0, k: 1 }, right: { p: v3(), a: v3(), y: 0, y0: 0, t: 1, dur: .3, up: 0, pitch: 0, k: -1 } }; let lastFoot = 'right', footK = 1;
  const prev = v3(), _to = v3();
  const restFoot = (n, x, z, y, out) => {                          // 起身、坐下的半路上：一头是站着的那个点，一头跟着椅子
    const r = R[n + 'Foot'], c = Math.cos(y), s = Math.sin(y), a = mode === 'rise' ? hub.x + Math.sin(yaw) * UP : mode === 'down' ? step.px : x, e = mode === 'rise' ? hub.z + Math.cos(yaw) * UP : mode === 'down' ? step.pz : z, lx = foot[n].k * .042;
    out.set(lerp(a + r.x * c + r.z * s, x + lx * c + FZ * s, footK), 0, lerp(e - r.x * s + r.z * c, z - lx * s + FZ * c, footK)); out.y = r.y + Math.max(L.floorY(out.x, out.z), footK > .01 || mode === 'down' ? F0 : 0); return out; };
  function feet(dt) {
    footK = mode === 'sit' ? 1 : mode === 'rise' ? lerp(1, 0, smooth(.45, .9, step.t)) : mode === 'down' ? smooth(.95, 1.5, step.t) : 0;
    vel.set((pos.x - prev.x) / Math.max(dt, 1e-4), 0, (pos.z - prev.z) / Math.max(dt, 1e-4)); if (vel.length() > 4) { for (const n in foot) { restFoot(n, pos.x, pos.z, yaw, foot[n].p); foot[n].y = yaw; foot[n].t = 1; } vel.set(0, 0, 0); } prev.copy(pos);
    const v = vel.length(), walk = mode === 'stand' && v > .25, seat = mode !== 'stand', beat = clamp(.52 / Math.max(v, .1), .38, .56);
    if (foot.left.t >= 1 && foot.right.t >= 1 || seat && Math.min(foot.left.t, foot.right.t) > .55) {
      let pick = null, worst = 0; for (const n in foot) { const f = foot[n]; if (f.t < 1) continue; restFoot(n, pos.x, pos.z, yaw, _to); const e = Math.hypot(f.p.x - _to.x, f.p.z - _to.z) / .05 + Math.abs(angDelta(f.y, yaw)) / .24; if (e > worst) { worst = e; pick = n; } }
      if (walk && worst > .6) pick = lastFoot === 'left' ? 'right' : 'left';
      if (pick && worst > (walk ? .6 : 1)) { const f = foot[pick]; f.a.copy(f.p); f.y0 = f.y; f.t = 0; f.dur = walk ? beat * .92 : seat ? .2 : .24; f.walk = walk; lastFoot = pick; }
    }
    for (const n in foot) {
      const f = foot[n]; if (f.t < 1) {
        f.t = Math.min(1, f.t + dt / f.dur); const lead = f.walk ? (1 - f.t) * f.dur + beat * .5 : seat ? .12 : 0; restFoot(n, pos.x + vel.x * lead, pos.z + vel.z * lead, yaw + clamp(yawV.v * (seat ? .16 : .1), -.45, .45), _to);
        const u = f.t * f.t * (3 - 2 * f.t); f.p.lerpVectors(f.a, _to, u); f.y = f.y0 + angDelta(f.y0, yaw) * u; f.up = (f.walk ? .055 : .025) * Math.sin(Math.PI * f.t); f.pitch = f.walk ? .5 * Math.cos(Math.PI * Math.min(1, f.t * 1.25)) * (f.t < .8 ? 1 : 5 * (1 - f.t)) : .1 * Math.sin(Math.PI * f.t);
        if (f.t === 1) { f.up = 0; f.pitch = 0; if (f.walk) bus.emit('hero:step', n); }
      } else { const back = -((f.p.x - pos.x) * Math.sin(yaw) + (f.p.z - pos.z) * Math.cos(yaw)) + R[n + 'Foot'].z; f.up = walk ? clamp(back - .05, 0, .2) * .28 : damp(f.up, 0, 12, dt); f.pitch = walk ? clamp(back - .05, 0, .2) * 2 : damp(f.pitch, 0, 12, dt); }   // 身体过去以后脚跟先离地
    }
    if (mode === 'stand') { const l = foot.left.p.y - R.leftFoot.y, r = foot.right.p.y - R.rightFoot.y; pos.y = damp(pos.y, Math.min(l, r) + Math.abs(l - r) * .3, 11, dt); }      // 上下圆台那一级：身子跟着两只脚走
  }

  // ================= 看哪 =================
  let eyesOn = null; const _look = v3(); let gaze = null, glance = -99, wasNear = false; const _p = v3(), _eye = v3();
  const look = t => { gaze = t; };
  function lookPoint(t) {
    if (!t) return null; if (t === 'held') { const o = props[T.prop]; return o ? _p.copy(o.obj.position) : null; } if (t.isVector3) return t;      /* held：手里拿着的那样东西 */ if (Array.isArray(t)) return _p.set(...t);
    if (t === 'player') return _p.copy(W.camera.position); if (t === 'crew') return crewAt; if (t === 'window') return mode === 'stand' ? _p.set(pos.x + Math.sin(yaw) * 5, 1.7, pos.z + Math.cos(yaw) * 5) : winAt;
    if (t === 'screen') return mode === 'stand' ? bigAt : nearScr(T.face === 'scrR' ? angTo(scrR) : angTo(scrW)); if (t === 'keys' || t === 'doc' || t === 'stack' || t === 'phone') return spotAt(t, _p);
    if (t === 'goods') return B.goods?.pos ?? _p.set(b.at(b.talk, b.r - .2).x, DH, b.at(b.talk, b.r - .2).z); if (t === 'board') return _p.set(L.items.board.x, L.items.board.y, L.items.board.z); return null;
  }

  // ================= 骨架 =================
  const J = { hy: new Spring(yaw), hp: new Spring(deg(3)), hr: new Spring(), cy: new Spring(), cp: new Spring(), cr: new Spring(), hx: new Spring(), drop: new Spring() }; let lagY = 0, lagP = 0, lagR = 0, aimed = 0, tilt = 0;
  const arm = {}; for (const [s, k, n] of [['L', 1, 'left'], ['R', -1, 'right']]) arm[s] = { k, n, now: 'ARM', want: 'ARM', at: 0, uq: Q(), lq: Q(), hq: Q(), su: new QSpring(), sl: new QSpring(), sh: new QSpring(), key: '', palm: v3(), wrist: v3(), elbow: v3(), shoulder: v3(), dir: v3(), quat: Q(), U: Q(), F: Q(), H: Q() };
  const q = { hips: Q(), spine: Q(), chest: Q(), upperChest: Q(), neck: Q(), head: Q(), torso: Q(), headW: Q(), leg: {} }, chestP = v3(), headP = v3(), hipsP = v3();
  for (const n of ['left', 'right']) q.leg[n] = [Q(), Q(), Q()];
  const _u = v3(), _f = v3(), _d = v3(), _n = v3(), _e = v3(), _t = v3(), _a = v3(), _b = v3(), _c = v3(), _s = v3(), _q1 = Q(), _q2 = Q(), _q3 = Q(), _q4 = Q(), _m = new THREE.Matrix4(), _eu = new THREE.Euler(0, 0, 0, 'YXZ');
  const nameOf = (n, s) => { const m = mode === 'stand' || K < .3 ? STAND[n] ?? n : SEATED[n] ?? n; return s === 'R' && POSE[m + 'r'] ? m + 'r' : m; }, poseOf = (n, s) => POSE[nameOf(n, s)] ?? POSE.ARM;      // 名字后面带 r 的是右手另有一份的：两边别摆得一模一样
  // 手腕钉在世界里的哪一点。返回那样东西的朝向
  function pin(p, k, off, out) {
    let x = k * (p.p[0] + (off?.[0] ?? 0)), y = p.p[1] + (off?.[1] ?? 0), z = p.p[2] + (off?.[2] ?? 0), ry = yaw; out.set(pos.x, DH, pos.z);
    if (p.at === 'chair') { ry = ch.ry; out.set(ch.x, F0 + seatM.arm, ch.z); x += k * seatM.armX; }
    else if (p.at === 'lap') { _s.set(x, y, z).applyQuaternion(q.hips).add(hipsP); x = _s.x; y = _s.y; z = _s.z; out.y = pos.y; }
    else if (p.at === 'edge') {
      const c = Math.cos(ry), s = Math.sin(ry); if (p.shy && props.cup && !props.cup.k) { const g = x + k * p.d[0] * .07 - (cupAt.x - pos.x) * c + (cupAt.z - pos.z) * s; if (Math.abs(g) < .15 && (cupAt.x - pos.x) * s + (cupAt.z - pos.z) * c > 0) x += (g < 0 ? -.15 : .15) - g; }
      const dx = pos.x + x * c - hub.x, dz = pos.z - x * s - hub.z, f = dx * s + dz * c; z += Math.sqrt(Math.max(0, f * f - dx * dx - dz * dz + r0 * r0)) - f;     // 台沿是圆弧：算出这个侧移处往前多远碰到它
    }
    else { spotAt(p.at, out); ry = spotRy(p.at); }
    const c = Math.cos(ry), s = Math.sin(ry); out.x += x * c + z * s; out.y += y; out.z += z * c - x * s; return ry;
  }
  // 手从腿上伸到台面、从台面收回腿上：先抬过台沿再走，不从石板里穿。改的是这一帧的手腕落点 _t
  function overEdge(a, shoulder) {
    const now = world(a.wrist, _c), goal = world(_a.copy(_t).applyQuaternion(q.torso).add(shoulder), _b), far = p => Math.hypot(p.x - hub.x, p.z - hub.z), rn = far(now), rg = far(goal); if (rg > r0 + .6) return;
    if (goal.y > DH + .02 && rg > r0 - .06 && rn < r0 + .05) { const low = clamp((DH + .03 - now.y) / .05); if (!low) return; const f = lerp(1, clamp(rn, r0 - .22, rg) / rg, low); goal.x = hub.x + (goal.x - hub.x) * f; goal.z = hub.z + (goal.z - hub.z) * f; goal.y = lerp(goal.y, Math.max(goal.y, DH + .1), low); }
    else if (goal.y < DH - .05) {      /* 收回腿上：手指、袖口都退到台沿里侧了再往下放；放下以后离台沿留出一只手的地方。从前只看手腕，离得近了就一直悬在半空 */
      const lim = r0 - .095; if (rg > lim) { goal.x = hub.x + (goal.x - hub.x) * lim / rg; goal.z = hub.z + (goal.z - hub.z) * lim / rg; }
      const tip = far(world(_s.copy(a.wrist).addScaledVector(a.dir, .135), _s)), up = smooth(r0 - .04, r0 - .008, Math.max(rn + .045, tip + .01)) * smooth(DH - .09, DH - .02, now.y); if (!up && rg <= lim) return; goal.y = lerp(goal.y, DH + .06, up);
    } else return;
    _t.copy(goal).sub(pos).applyAxisAngle(Y, -yaw).sub(shoulder).applyQuaternion(_dq.copy(q.torso).invert());
  }
  // 半路上经过杯子：离杯口近了先抬高，从上面过去，手指不从杯沿里擦过去
  function overCup(a, shoulder) {
    const at = world(a.palm, _c), w = smooth(.27, .13, Math.hypot(at.x - cupAt.x, at.z - cupAt.z)) * clamp(a.go * 2) * smooth(DH + .24, DH + .13, at.y); if (w <= 0) return;
    const goal = world(_a.copy(_t).applyQuaternion(q.torso).add(shoulder), _b); goal.y = Math.max(goal.y, lerp(goal.y, DH + .27, w)); _t.copy(goal).sub(pos).applyAxisAngle(Y, -yaw).sub(shoulder).applyQuaternion(_dq.copy(q.torso).invert());
  }
  // 手臂解算：胸口坐标里算出上臂、前臂、手三段的局部旋转
  function solve(s, shoulder) {
    const a = arm[s], p = poseOf(a.now, s), k = a.k, off = s === 'L' ? T.dL : T.dR; if (!p.at && !p.w && a.key === p) return; a.key = p;
    const A = R[a.n + 'UpperArm'], E = R[a.n + 'LowerArm'], H = R[a.n + 'Hand'], la = A.distanceTo(E), lb = E.distanceTo(H); let turn = null;
    if (p.w || p.at) {
      if (p.at === 'head') { turn = _q3.copy(q.torso).invert().multiply(q.headW); _t.set(k * p.p[0], p.p[1], p.p[2]).applyQuaternion(q.headW).add(headP).sub(shoulder).applyQuaternion(_q4.copy(q.torso).invert()); }      // 托着脸：手跟着头走
      else if (p.at) { const ry = pin(p, k, off, _t); _t.sub(pos).applyAxisAngle(Y, -yaw).sub(shoulder).applyQuaternion(_q3.copy(q.torso).invert()); turn = p.at === 'lap' ? _q3.multiply(q.hips) : _q3.multiply(_q4.setFromAxisAngle(Y, angDelta(yaw, ry)));            // 钉在桌上：身体前倾时手不跟着沉
        const far = p.at === 'chair' || p.at === 'edge' ? 0 : smooth(.3, .8, Math.abs(angDelta(yaw, ry))), out = Math.atan2(k * _t.x, _t.z), keep = clamp(out, -.62, 1); if (far && keep !== out) { const h = Math.hypot(_t.x, _t.z), r = Math.min(h, lerp(h, .3, far)), f = lerp(out, keep, far); _t.x = k * Math.sin(f) * r; _t.z = Math.cos(f) * r; } }      // 椅子还没转过去时，手先在身前等着，不横穿胸口去够
      else _t.set(k * (p.w[0] + (off?.[0] ?? 0)), p.w[1] + (off?.[1] ?? 0), p.w[2] + (off?.[2] ?? 0)).sub(_a.copy(A));
      if (K > .5 && p.at !== 'chair') overEdge(a, shoulder); if (K > .5 && a.go && p.at !== 'cup' && props.cup && !props.cup.k) overCup(a, shoulder);
      a.go = p.at && K > .5 ? smooth(.07, .22, _s.copy(_t).applyQuaternion(q.torso).add(shoulder).distanceTo(a.wrist)) : 0;                        // 手离要去的地方还有多远
      const d = clamp(_t.length(), .06, la + lb - .003), c = clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1); _t.normalize();
      _e.set(k * (p.e?.[0] ?? .55), p.e?.[1] ?? -1, p.e?.[2] ?? -.3); _e.addScaledVector(_t, -_e.dot(_t)).normalize();
      if (p.elbow && K > .5) { _s.copy(Y).applyQuaternion(_q4.copy(q.torso).invert()); _n.crossVectors(_t, _e); const s0 = la * Math.sqrt(1 - c * c), A = s0 * _e.dot(_s), B = s0 * _n.dot(_s), m = Math.hypot(A, B), D = (p.at === 'chair' ? F0 + seatM.arm : DH) - pos.y + p.elbow - shoulder.y - la * c * _t.dot(_s), f0 = Math.atan2(B, A), f1 = Math.acos(clamp(D / m, -1, 1)), f = Math.abs(f0 - f1) < Math.abs(f0 + f1) ? f0 - f1 : f0 + f1; _e.multiplyScalar(Math.cos(f)).addScaledVector(_n, Math.sin(f)); }      // 肘正好落在台面上
      _u.copy(_t).multiplyScalar(c).addScaledVector(_e, Math.sqrt(1 - c * c)); _f.copy(_t).multiplyScalar(d).addScaledVector(_u, -la).normalize();
    } else { _u.set(k * p.u[0], p.u[1], p.u[2]).normalize(); _f.set(k * p.f[0], p.f[1], p.f[2]).normalize(); }
    const rest = _a.set(k, 0, 0); a.uq.setFromUnitVectors(rest, _u); _q1.copy(a.uq).invert(); a.lq.setFromUnitVectors(rest, _b.copy(_f).applyQuaternion(_q1)); a.hq.identity();
    if (p.n) {                                                  // 指定了掌心：手摆到位，前臂分走一半扭转，袖口才不拧成麻花
      p.d ? _d.set(k * p.d[0], p.d[1], p.d[2]) : _d.copy(_f); _n.set(k * p.n[0], p.n[1], p.n[2]); if (turn && p.d) { _d.applyQuaternion(turn); _n.applyQuaternion(turn); }
      if (a.go && !a.held) { _d.normalize().lerp(_s.copy(_f).setY(_f.y - .12), .9 * a.go); _n.normalize().lerp(_s.set(-.12 * k, -1, .1), .9 * a.go); }      // 还在半路上：手顺着前臂松松地带着走，到了跟前再摆成要的样子，手腕不折
      _d.normalize(); _n.addScaledVector(_d, -_n.dot(_d)).normalize(); _a.copy(_d).multiplyScalar(k); _b.copy(_n).negate(); _c.crossVectors(_a, _b);
      _q2.setFromRotationMatrix(_m.makeBasis(_a, _b, _c)); _q1.copy(a.uq).multiply(a.lq).invert().multiply(_q2);
      let tw = 2 * Math.atan2(_q1.x, _q1.w); if (tw > Math.PI) tw -= TAU; if (tw < -Math.PI) tw += TAU;
      a.lq.multiply(_dq.setFromAxisAngle(X, tw * .5)); a.hq.copy(a.uq).multiply(a.lq).invert().multiply(_q2);
    }
  }
  const linkBone = (from, to) => _a.subVectors(R[to], R[from]).applyQuaternion(q.torso);
  function body(t, dt) {
    for (const s of SIDES) { const a = arm[s]; if (T[s] !== a.want) { a.want = T[s]; a.at = t + T.lag; } if (t >= a.at) a.now = a.want; }
    // 看的目标 → 头管一大半，胸口补一点；头按世界方向追，身体转的时候眼睛还钉在目标上
    const slow = clamp(T.fast, .5, 1.6), walking = moving && !sat() && mode === 'stand' && moving.pts?.length; let hy = faceTo + deg(T.hy), hp = deg(T.hp); const tgt = lookPoint(walking ? null : T.keep ? T.look : T.gz ?? (gaze || T.look)); eyesOn = tgt ? _look.copy(tgt) : null;
    if (tgt) { world(headP, _eye).y += .06; const dx = tgt.x - _eye.x, dz = tgt.z - _eye.z; hy = Math.atan2(dx, dz) + deg(T.shake);
      const cam = toward(W.camera.position); if (Math.abs(angDelta(cam, yaw)) < 1.2) hy = cam + clamp(angDelta(cam, hy), -T.show, T.show);       // 看屏时让一点脸给玩家：最多转到侧脸，不给后脑勺
      hp = clamp(-Math.atan2(tgt.y - _eye.y, Math.hypot(dx, dz)), -.26, .42); if (T.look === 'held') hp = Math.min(hp, deg(T.hp || 9)); } else hy += deg(T.shake);      // 看手里的东西：头只低一点，剩下的靠眼睛往下看
    const held = arm.L.key?.at === 'head' || arm.R.key?.at === 'head', rel = clamp(angDelta(yaw, hy), held ? -.36 : -1, held ? .36 : 1); hy = J.hy.x + angDelta(J.hy.x, yaw + rel);
    if (Math.abs(angDelta(aimed, hy)) > .3 && blinkT > 1.1) { aimed = hy; blinkAt = Math.min(blinkAt, t + .03); }                        // 没有眼珠：转头时眨一下，盖住目光的跳变；一路转过去只眨一次
    J.hy.to(hy, 14 * slow, .72, dt); J.hp.to(hp, 13 * slow, .8, dt); J.hr.to(deg(T.hr), 9, .85, dt);
    const lag = 1 - Math.exp(-dt / .08); if (!T.chestWait) lagY += (clamp(rel * .4 + deg(T.cy), -.45, .45) - lagY) * lag; T.chestWait = false; lagP += (deg(T.cp) - lagP) * lag; lagR += (deg(T.cr) - lagR) * lag;
    const br = Math.sin(t / 3.6 * TAU) * T.calm, cy = J.cy.to(lagY, 10 * slow, .78, dt), cp = J.cp.to(lagP, lerp(10, 7.5, K) * slow, .85, dt) + deg(.6) * br, cr = J.cr.to(lagR, 8, .9, dt), hx = J.hx.to(T.hx, 3.2, 1, dt);
    const idleY = deg(.9) * (Math.sin(t * .53) + Math.sin(t * .31 + 2)) * T.calm, idleP = deg(.6) * Math.sin(t * .43 + 1) * T.calm;
    // 髋：站着时重心左右移，脚迈开时身体自然低一点；坐着时落在坐垫上
    let drop = 0; const leg = R.leftUpperLeg.y - R.leftFoot.y, cY = Math.cos(yaw), sY = Math.sin(yaw); if (K < 1) for (const n in foot) { const f = foot[n], r = R[n + 'UpperLeg'], h = Math.hypot(pos.x + r.x * cY + r.z * sY - f.p.x, pos.z - r.x * sY + r.z * cY - f.p.z); drop = Math.min(drop, Math.sqrt(Math.max(.3, (leg + .004) ** 2 - h * h)) + f.p.y + f.up - pos.y - r.y); }
    J.drop.to(Math.max(drop, -.09), 22, .9, dt); hipsP.set(R.hips.x + hx, lerp(R.hips.y + Math.min(0, J.drop.x) - .003, SIT.hip, K), R.hips.z - cp * .1 * (1 - K));
    q.hips.setFromEuler(_eu.set(cp * lerp(.12, .42, K), 0, -hx * lerp(1.6, 3, K))); tilt = damp(tilt, clamp(yawV.v * speed * .03, -.05, .05), 9, dt); const lean = tilt, cq = cp * lerp(1, .72, K);
    q.spine.setFromEuler(_eu.set(cq * .3 + deg(.4) * br, cy * .3, cr * .4 + hx * 1.6 + lean)); q.chest.setFromEuler(_eu.set(cq * .33 + deg(.5) * br, cy * .35, cr * .3)); q.upperChest.setFromEuler(_eu.set(cq * .25, cy * .35, cr * .3));
    const yl = clamp(angDelta(yaw + cy, J.hy.x), -.66, .66) + idleY, pl = clamp(J.hp.x + deg(T.nod) - cp + idleP, -.42, .5);
    q.neck.setFromEuler(_eu.set(pl * .38, yl * .42, -J.hr.x * .35 - cr * .5)); q.head.setFromEuler(_eu.set(pl * .62, yl * .58, -J.hr.x * .65 - cr * .4));
    // 正着推一遍骨架
    q.torso.copy(q.hips); chestP.copy(hipsP).add(linkBone('hips', 'spine')); q.torso.multiply(q.spine); chestP.add(linkBone('spine', 'chest')); q.torso.multiply(q.chest); chestP.add(linkBone('chest', 'upperChest')); q.torso.multiply(q.upperChest);
    headP.copy(chestP).add(linkBone('upperChest', 'neck')); q.headW.copy(q.torso).multiply(q.neck); headP.add(_a.subVectors(R.head, R.neck).applyQuaternion(q.headW)); q.headW.multiply(q.head);
    for (const s of SIDES) {
      const a = arm[s], sh = a.shoulder.copy(chestP).add(linkBone('upperChest', a.n + 'UpperArm')); solve(s, sh);
      const w = (a.key.at ? 15 : 12.5) * T.fast * (walking ? .8 : 1); a.su.to(a.uq, w, .82, dt); a.sl.to(a.lq, w * 1.08, .8, dt); a.sh.to(a.hq, w * 1.15, .78, dt);
      a.hold = (a.key.at === 'chair' || a.key.at === 'edge' || a.key.at === 'head' || a.key.at === 'lap') && a.su.q.angleTo(a.uq) < .07 ? Math.min(1, (a.hold ?? 0) + dt * 3) : 0; if (a.hold) { const g = 1 - Math.exp(-dt * 60 * a.hold); a.su.q.slerp(a.uq, g); a.sl.q.slerp(a.lq, g); a.sh.q.slerp(a.hq, g); } a.calm = damp(a.calm ?? 0, a.key.at || a.key.still ? 1 : 0, 6, dt);      // 搁稳了就钉住：呼吸只动身子，搭着扶手、按在桌上的手不跟着上下浮
      const wr = deg(s === 'L' ? T.wristL : T.wristR), swing = armSwing * a.k; a.U.copy(a.su.q); if (swing) a.U.premultiply(_dq.setFromAxisAngle(X, swing)); a.F.copy(a.sl.q); a.H.copy(a.sh.q).multiply(_dq.setFromAxisAngle(Z, -wr * a.k)); { _s.set(a.k, 0, 0).applyQuaternion(a.H); const w0 = Math.acos(clamp(_s.x * a.k, -1, 1)); if (w0 > 1.13) a.H.premultiply(_dq.setFromAxisAngle(_n.set(0, -a.k * _s.z, a.k * _s.y).normalize(), 1.13 + .23 * (1 - Math.exp((1.13 - w0) / .23)) - w0)); }      /* 手腕最多弯到 78 度：换动作时小臂先到、手后到，中间会对折 */
      _q2.copy(q.torso).multiply(a.U); a.elbow.copy(sh).add(_a.subVectors(R[a.n + 'LowerArm'], R[a.n + 'UpperArm']).applyQuaternion(_q2)); _q2.multiply(a.F); a.wrist.copy(a.elbow).add(_a.subVectors(R[a.n + 'Hand'], R[a.n + 'LowerArm']).applyQuaternion(_q2));
      a.quat.copy(_q2.multiply(a.H)); a.dir.set(a.k, 0, 0).applyQuaternion(a.quat); a.palm.copy(a.wrist).addScaledVector(a.dir, .078);
    }
    for (const n in foot) {                                     // 腿：脚踩在哪，膝盖自己弯
      const f = foot[n], [uq, lq, fq] = q.leg[n], U = R[n + 'UpperLeg'], N = R[n + 'LowerLeg'], F = R[n + 'Foot'], la = U.distanceTo(N), lb = N.distanceTo(F);
      _t.set(f.p.x - pos.x, 0, f.p.z - pos.z).applyAxisAngle(Y, -yaw); _t.y = f.p.y - pos.y + f.up; _t.sub(_a.subVectors(U, R.hips).applyQuaternion(q.hips).add(hipsP)).applyQuaternion(_q3.copy(q.hips).invert());
      const d = clamp(_t.length(), .2, la + lb - .0006), c = clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1); _t.normalize(); const fy = angDelta(yaw, f.y); _e.set(Math.sin(fy) * (1 - K), .6 * K, Math.cos(fy)).applyQuaternion(_q3); _e.addScaledVector(_t, -_e.dot(_t)).normalize();
      _u.copy(_t).multiplyScalar(c).addScaledVector(_e, Math.sqrt(1 - c * c)); _f.copy(_t).multiplyScalar(d).addScaledVector(_u, -la).normalize();
      uq.setFromUnitVectors(_a.subVectors(N, U).normalize(), _u); _q1.copy(uq).invert(); lq.setFromUnitVectors(_a.subVectors(F, N).normalize(), _b.copy(_f).applyQuaternion(_q1));
      const tap = T.toe && n === 'right' ? -.2 * T.toe * Math.max(0, Math.sin(t * TAU * .9)) : 0; _q2.setFromEuler(_eu.set(f.pitch + tap, fy, 0)); fq.copy(q.hips).multiply(uq).multiply(lq).invert().multiply(_q2);
    }
  }
  let armSwing = 0;

  // ================= 脸 =================
  let blinkAt = 1.5, blinkT = 9, mouthOn = false, mouth = 0, mouthTo = 0, mouthNext = 0, mouthOu = 0; const face = { smile: 0, sad: 0, relax: 0, shut: 0 };
  function mood(t, dt) {
    if (t >= blinkAt && blinkT > .3) { blinkT = 0; blinkAt = t + (rand() < .15 ? .32 : between(2.5, 6)); } blinkT += dt;
    if (T.calm < .3) blinkAt = Math.max(blinkAt, t + .1);
    const bl = blinkT < .07 ? blinkT / .07 : blinkT < .11 ? 1 : 1 - smooth(.11, .24, blinkT);
    for (const n of MOODS) face[n] = damp(face[n], T[n], 6, dt); face.shut = damp(face.shut, T.shut, 12, dt);
    if (mouthOn && t > mouthNext) { mouthNext = t + between(.11, .2); mouthTo = rand() < .2 ? .02 : between(.07, .21); mouthOu = rand() < .3 ? 1 : 0; } if (!mouthOn) mouthTo = 0; mouth = damp(mouth, mouthTo, 18, dt);
    if (!rig) return; const f = rig.face; f('blink', Math.max(bl, face.shut)); f('happy', face.smile); f('sad', face.sad); f('relaxed', face.relax); f('ee', mouth * (mouthOu ? .3 : 1)); f('ih', mouth * (mouthOu ? .8 : 0));          // 扁一点的嘴形；aa、oh 在这个模型上是个黑圆点
  }


  // ================= 光 =================
  // 轮廓光从最近的落地窗来，主光从看板机位那边偏窗一点来：换一版布局，光跟着换边
  const flat = (p, y) => v3(p.x - hub.x, 0, p.z - hub.z).normalize().setY(y), WIN = v3(), KEY = v3(); { const near = panes.reduce((m, p) => (p.distanceTo(hub) < m.distanceTo(hub) ? p : m), panes[0] ?? bigAt); WIN.copy(flat(near, .2)).normalize(); const [cx, , cz] = L.cams.board.pos; KEY.copy(flat({ x: cx, z: cz }, 0)).addScaledVector(flat(near, 0), .7).normalize().setY(.62).normalize(); }

  // ================= 手里的东西 =================
  const _x = v3(), _y = v3(), _w = v3(), _pq = Q(), flying = [];
  const world = (v, out) => out.copy(v).applyAxisAngle(Y, yaw).add(pos);
  // 拿、放都分两步：先是手贴上去（p.g），贴住了东西才跟着手走（p.k）；放回去反过来。[贴上去几秒, 端起来几秒]
  const PACE = { cup: [.9, .62], phone: [.74, .6], note: [.3, .36], pen: [.32, .36] }, HALF = { slip: .146, plan: .135, board: .1575, repA: .122, repB: .122, note: .045 }, desk = { y: DH, bumps: [] };
  const _bumpCup = { x: 0, z: 0, r: .05, h: .07 }, _bumpMouse = { x: 0, z: 0, r: .045, h: .03 }, _bumpPhone = { x: 0, z: 0, r: .05, h: .014 };
  function pace(n, p, held, dt, wait) {      // wait：要拿的那只手还占着（见 carry）。先赶紧放下（rush），放稳了手再去取，不然牌子没人拿、自己悬在半空
    if (held || !(p.g > 0)) p.rush = false; const [a, b] = PACE[n] ?? [.32, .54], go = held ? 1 : p.rush ? 2.4 : 1.1; if (wait && held && !(p.k > 0)) return; if (p.in === 1 && !held && p.k) { p.in = undefined; p.g = 1; (p.tl ??= v3()).copy(p.obj.position).sub(pos).applyAxisAngle(Y, -yaw); (p.tq ??= Q()).setFromAxisAngle(Y, -yaw).multiply(p.obj.quaternion); }
    if (p.in === undefined && (p.g > 0 || rig && mode === 'sit' && !(p.k > 0))) { if (held && !(p.g >= 1)) p.g = Math.min(1, (p.g ?? 0) + dt / a); else if (held) p.k = Math.min(1, p.k + dt / b); else if (p.k > 0) p.k = Math.max(0, p.k - dt * go / b); else p.g = Math.max(0, (p.g ?? 0) - dt * go / a); return; }
    p.k = clamp(p.k + (held ? dt / .32 : -dt / .26));
  }
  // 东西原来在哪：桌上那两样就在桌上；别的平放在台面底下的抽屉里，手伸到台沿下面去取，从正面看不见
  function stash(n, p) {
    p.r ??= v3(); p.rq ??= Q(); if (p.at) { p.r.copy(p.at); p.rq.copy(p.q0); return; } p.lip = n === 'pen' ? .125 : .085; const s = p.grip === 'L' ? 1 : -1, x = p.grip === 'mid' ? 0 : n === 'slip' ? .15 : .2;
    const ry = pin({ at: 'edge', p: [x, -p.lip, .012 + (HALF[n] ?? 0)] }, s, null, p.r); p.rq.setFromAxisAngle(Y, ry); if (n !== 'note' && n !== 'pen') p.rq.multiply(_dq.setFromAxisAngle(X, Math.PI / 2));
  }
  function bumps() {
    const L = desk.bumps; L.length = 0;
    if (props.cup && !props.cup.k) { _bumpCup.x = cupAt.x; _bumpCup.z = cupAt.z; L.push(_bumpCup); }
    if (B.spot) { const m = B.spot('mouse', _w); _bumpMouse.x = m.x; _bumpMouse.z = m.z; L.push(_bumpMouse); }
    if (props.phone && !props.phone.k) { const o = props.phone.at; _bumpPhone.x = o.x; _bumpPhone.z = o.z; L.push(_bumpPhone); }
    return desk;
  }
  function carry(dt) {
    let wait = false; if (rig && mode === 'sit' && T.prop) for (const n in props) { const p = props[n]; if (p.at && p.k > 0 && n !== T.prop && n !== T.prop2 && (T.prop2 || T.grip === 'mid' || T.grip === p.side)) wait = p.rush = true; }      // 举牌子、举计划时，那只手里还有手机、茶杯
    for (const n in props) {
      const p = props[n], second = T.prop2 === n, held = T.prop === n || second, o = p.obj;
      if (p.drop != null) {                                       // 报告落到纸堆上：放平，滑一小段，就算归进去了
        const T0 = p.up ? .4 : .24; p.drop += dt; const v = clamp(p.drop / T0), u = p.up ? smooth(.12, 1, v) : ease2(v); o.position.lerpVectors(p.from, stackTop(_x), u); if (p.up) o.position.y = lerp(p.from.y, _x.y, smooth(0, .55, v)) + .05 * Math.sin(v * Math.PI); o.quaternion.slerpQuaternions(p.q0, _pq.setFromEuler(_eu.set(Math.PI / 2, spotRy('stack') + .1, 0)), u); if (p.drop > T0 + .06) { p.drop = null; p.k = 0; o.visible = false; } continue;
      }
      pace(n, p, held, dt, wait); p.lit?.(p.k);
      if (p.at) { if (p.k === 0 && !(p.g > 0)) { o.position.copy(p.at); o.quaternion.copy(p.q0); continue; } } else { o.visible = p.k > .01 || p.g > .9; if (p.k <= .01 && !(p.g > 0)) { p.in = undefined; continue; } }      // 茶杯一直在场：不拿就在碟子上
      const g = held ? second ? T.grip2 : T.grip : p.at && p.side ? p.side : p.grip ?? 'mid'; if (g !== 'mid') p.side = g; p.grip = g; p.m = held && p.k < .1 ? +(g === 'mid') : damp(p.m ?? 0, +(g === 'mid'), n === 'cup' ? 6 : 11, dt); const h = arm[p.side ?? 'R'];
      _y.addVectors(arm.L.palm, arm.R.palm).multiplyScalar(.5); _x.copy(h.palm).add((n === 'cup' ? _a.set(-h.k * .046, 0, 0) : n === 'board' || n[0] === 'r' ? _a.set(-h.k * .085, 0, -.115 * (h.give = damp(h.give ?? 0, h.now === 'TAKE' ? 1 : 0, 9, dt))) : _a.set(0, 0, 0)).applyQuaternion(q.torso)).lerp(_y, p.m);      // 从一只手换到两只手，中间是滑过去的
      _pq.setFromAxisAngle(Y, yaw).multiply(q.torso); if (p.rx) _pq.multiply(_dq.setFromAxisAngle(X, p.rx + (n[0] === 'r' ? p.flat = damp(p.flat ?? 0, T.flat, 7, dt) : 0)));
      if (n === 'cup') { _pq.setFromAxisAngle(Y, yaw - Math.PI / 2 - .36); p.tip = damp(p.tip ?? 0, T.L === 'H5s' && held && p.m > .8 ? .5 : 0, 7, dt); if (p.tip > .01) _pq.premultiply(_dq.setFromAxisAngle(_a.set(Math.cos(yaw), 0, -Math.sin(yaw)), -p.tip)); }
      else if (n === 'pen') { _pq.setFromAxisAngle(Y, yaw).multiply(h.quat).multiply(_dq.setFromAxisAngle(Y, T.twirl)).multiply(_q1.setFromAxisAngle(X, -1.35)); p.spin = T.twirl; }
      const off = n === 'pen' ? _a.copy(h.dir).multiplyScalar(.045).addScaledVector(_b.set(0, -1, 0).applyQuaternion(h.quat), .02) : _a.copy(p.off).applyQuaternion(_q1.copy(q.torso)); _x.add(off); world(_x, _x); const k = smooth(0, 1, p.k);
      if (p.g > 0) { p.tl ??= v3(); p.tq ??= Q(); p.to ??= v3(); p.toq ??= Q(); _q1.setFromAxisAngle(Y, yaw); if (held) { p.tl.copy(_x).sub(pos).applyQuaternion(_q2.copy(_q1).invert()); p.tq.copy(_q2).multiply(_pq); } p.to.copy(p.tl).applyQuaternion(_q1).add(pos); p.toq.copy(_q1).multiply(p.tq); o.scale.setScalar(1); stash(n, p); continue; }      // 摆在哪由 claude-chan.js 里 carry_ 那段管；松手那一刻手里是什么样就从那儿送回去
      if (p.at) { o.position.lerpVectors(p.at, _x, k); o.position.y += .05 * Math.sin(k * Math.PI); o.quaternion.slerpQuaternions(p.q0, _pq, k); continue; }
      o.position.copy(_x); o.scale.setScalar(.25 + .75 * k); o.quaternion.copy(_pq);
      if (p.in !== undefined && p.in < 1) { p.in = Math.min(1, p.in + dt / .42); const u = ease2(p.in); o.position.lerpVectors(p.from, _x, u); o.position.y += .16 * Math.sin(u * Math.PI); o.scale.setScalar(1); }        // 小助手递上来的那张
    }
    for (let i = flying.length - 1; i >= 0; i--) { const f = flying[i]; f.t += dt; const k = clamp(f.t / .55); f.o.visible = f.t > 0; f.o.position.lerpVectors(f.a, f.b, ease2(k)); f.o.position.y += .5 * Math.sin(k * Math.PI); f.o.rotation.set(Math.sin(k * 9) * .4, f.t * 5, 0); f.o.scale.setScalar(1 - smooth(.85, 1, k)); if (k >= 1) { W.scene.remove(f.o); flying.splice(i, 1); } }
  }
  const ease2 = k => k * k * (3 - 2 * k);
  function fly(to, n) { const a = world(_x.addVectors(arm.L.palm, arm.R.palm).multiplyScalar(.5), v3()); for (let i = 0; i < Math.min(n, 6); i++) { const o = props.note.obj.clone(); o.visible = false; W.scene.add(o); const b2 = to.isVector3 ? to.clone() : v3(...to); if (n > 1) { b2.x += (i - (n - 1) / 2) * .45; } flying.push({ o, a: a.clone(), b: b2, t: -i * .12 }); } const p = props.note; p.k = p.g = 0; p.obj.visible = false; }      // 手里那张交出去了，不再收回桌下

  // ================= 每帧 =================
  const solid = { x: 0, z: 0, r: .26, pass: true }, hot = { id: 'hero', get name() { return W.agentName?.() || 'Antigravity'; }, pos: v3(), get r() { return mode === 'sit' ? b.r + b.reach + .35 : 1.6; }, get bias() { return mode === 'sit' ? -.7 : 0; }, verb: zh.of('纸上')`说话`, act() { bus.emit('use', 'hero'); } }; W.solids.push(solid); W.hot.push(hot);
  // 起身、坐下、走路时，手和身子听这几段的，不听剧本的
  function onTheMove(t) {
    const s = step.t, still = T.prop;
    if (mode === 'rise') {
      if (s < 1.15) { both(s < .1 && T.L !== 'PUSH' ? T.L : s < .62 ? 'PUSH' : 'PRESS'); T.fast = 1.3; } else both(K < .3 ? 'H4' : 'LAPs'); /* LAPs：站到一半，手先收在身前，别去够腿面（裙子正在落下来） */ T.lag = 0; T.prop = null; T.cp = 9 * smooth(0, .3, s) + 19 * bump(s, .5, 1.05); T.hp = 9; T.hy = T.hr = T.cy = T.cr = T.hx = T.nod = 0; T.shut = 0; T.look = null; T.face = 'hold';
    } else if (mode === 'down') {
      T.lag = 0; T.prop = null; T.look = null; T.hr = T.cr = T.hx = T.nod = T.cy = 0; T.shut = 0; T.cp = 22 * bump(s, .45, 1.1); T.hp = s < .7 ? 15 : 8; T.hy = s < .6 ? 48 * step.look : 0; if (s < 1.2) both('PRESS'); else { T.L = 'LAP'; T.R = 'LAPR'; }      /* 先坐在椅子前沿，手按着裙子；坐下就收到腿上，给滑进来的扶手让路 */ T.wristL = T.wristR = 0;
    } else if (moving?.pts?.length) { both('WALK'); T.prop = null; T.hp = 4; T.cp = 3; if (still) T.lag = 0; }
    if (moving?.pts?.length) { T.hy = T.hr = T.cy = T.cr = 0; T.lag = 0; T.hx = 0; T.shut = 0; T.wristL = T.wristR = 0; T.nod = T.toe = 0; }
  }
  const footFwd = (f, s, c) => (f.p.x - pos.x) * s + (f.p.z - pos.z) * c;
  const setQ = (node, src, v0) => {
    if (!node) return;
    if (v0) node.quaternion.set(-src.x, src.y, -src.z, src.w);
    else node.quaternion.copy(src);
  };
  const _pose = { L: 'ARM', R: 'ARM' }, _far = { L: 0, R: 0 }, _frame = { K: 1, pose: _pose, props, desk, tap: null, far: _far, gaze: null, sunDir: KEY, winDir: WIN };
  function update(dt, t) {
    dt = Math.min(dt, .1); keys.l *= Math.exp(-dt * 16); keys.r *= Math.exp(-dt * 16); for (const s of SIDES) for (let i = 0; i < 4; i++) keys.tap[s][i] += dt; direct(t, dt); handoff(t, dt); homing(dt); if (S.back && t > S.back) { S.back = 0; go('front', { inner: true }); }
    const near = Math.hypot(W.camera.position.x - pos.x, W.camera.position.z - pos.z) < (wasNear ? 2.3 : 2);
    if (near && !wasNear && t - glance > 20) glance = t; wasNear = near;                                                                   // 走近了看你一眼：闲就多看会儿带点笑，忙只瞥一下，手不停
    const free = S.name === 'idle' || S.name === 'quiet'; T.gz = null; if (!G.ph && t - glance < (free ? 3.2 : .85) && !busy() && T.look !== 'player' && (free || T.look !== 'held') && S.name !== 'sleep' && S.name !== 'offline') { T.gz = 'player'; if (free) T.smile = .4; } nodding(t);
    if (mode !== 'sit' || moving?.pts?.length) onTheMove(t); if (mode === 'sit' && moving && !moving.seat) T.prop = null;
    travel(dt); feet(dt); const l = foot.left, r = foot.right, c = Math.cos(yaw), s = Math.sin(yaw), stride = mode === 'stand' && speed > .1 ? footFwd(l, s, c) - footFwd(r, s, c) : 0;
    armSwing = damp(armSwing, T.prop ? 0 : .24 * Math.tanh(stride * 2.4), 12, dt); body(t, dt); mood(t, dt); carry(dt);
    root.position.copy(pos); root.rotation.y = yaw; solid.x = pos.x; solid.z = pos.z; hot.pos.set(pos.x, pos.y + lerp(1.2, .95, K), pos.z);
    for (let i = 0; i < shade.length; i++) { const m = shade[i]; m.material.opacity = shadeA[i] * (1 - K); m.visible = K < .98; }
    if (!rig) return stand();
    const H = rig.H, v0 = rig.vrm0;
    for (const n of SPINE_BONES) setQ(H[n], q[n], v0);
    if (H.hips) {
      const sg = v0 ? -1 : 1;
      H.hips.position.set(sg * (hipsP.x - R.hips.x), hipsP.y - R.hips.y, sg * (hipsP.z - R.hips.z)).divideScalar(rig.k).add(rig.hipsLocal);
    }
    for (const k of SIDES) {
      const a = arm[k];
      setQ(H[a.n + 'UpperArm'], a.U, v0);
      setQ(H[a.n + 'LowerArm'], a.F, v0);
      setQ(H[a.n + 'Hand'], a.H, v0);
      if (H[a.n + 'Shoulder']) {
        _dq.setFromAxisAngle(Z, a.k * deg(.9) * Math.sin(t / 3.6 * TAU) * T.calm * (1 - (a.calm ?? 0)));
        setQ(H[a.n + 'Shoulder'], _dq, v0);
      }
    }
    for (const n of LEGS) {
      const g = q.leg[n];
      setQ(H[n + 'UpperLeg'], g[0], v0);
      setQ(H[n + 'LowerLeg'], g[1], v0);
      setQ(H[n + 'Foot'], g[2], v0);
    }
    _pose.L = nameOf(arm.L.now, 'L');
    _pose.R = nameOf(arm.R.now, 'R');
    _far.L = arm.L.go ?? 0;
    _far.R = arm.R.go ?? 0;
    _frame.K = K;
    _frame.desk = bumps();
    _frame.tap = keyed(dt);
    _frame.gaze = eyesOn;
    rig.frame(dt, _frame);
  }
  // 占位人形也跟着同一副骨架坐、站、伸手
  function stand() {
    const g = ghost; g.top.position.copy(hipsP); g.top.quaternion.copy(q.torso); g.head.quaternion.copy(q.neck).multiply(q.head); g.stand.visible = K < .5; g.lap.visible = K >= .5; g.stand.position.y = Math.min(0, J.drop.x);
    [foot.left, foot.right].forEach((f, i) => { const o = g.feet[i]; o.position.set(f.p.x - pos.x, 0, f.p.z - pos.z).applyAxisAngle(Y, -yaw); o.position.y = f.p.y - pos.y + f.up - R.leftFoot.y + .05; o.rotation.y = angDelta(yaw, f.y); o.translateZ(.03); });
    ['L', 'R'].forEach((s, i) => { const a = arm[s], [up, low, hand] = g.arms[i]; for (const [m, p, e] of [[up, a.shoulder, a.elbow], [low, a.elbow, a.wrist]]) { m.position.addVectors(p, e).multiplyScalar(.5); _a.subVectors(p, e); m.scale.y = _a.length(); m.quaternion.setFromUnitVectors(Y, _a.normalize()); } hand.position.copy(a.palm).lerp(a.wrist, .5); });
  }
  const busy = () => S.keyEnd > 0 || (S.name === 'type' && tailAt >= 0 && W.t - tailAt < .8);

  const api = {
    root, act, go, look, nod, state: 'idle', where: 'desk', failed: false, loaded: false, avatarId: initialAvatarId, get seated() { return mode === 'sit' && !(moving && !moving.seat); },
    face(ry) { homeRy = ry; }, talk(on) { mouthOn = !!on; }, get busy() { return busy(); }, get moving() { return !!moving; },
    headTop: (o = v3()) => world(_x.set(-.002, rig?.headOffset ?? .158 * TALL, .01).applyQuaternion(q.headW).add(headP), o),
    hand: (side = 'right', o = v3()) => world(arm[side[0] === 'l' ? 'L' : 'R'].palm, o),
    update, acts: Object.keys(ACTS), setAvatar,
    // 没读到模型时跟你说的话。窗口里什么都在旁边，多半是没解压全；打成一个文件的草图，读模型用的库要联网取，多半是网的事
    lost: () => ({ title: zh`她的模型没读到`, text: location.protocol === 'file:' ? zh`先用替身站着，动作照样能看。多半是网没连上，看看网络，再按 F5` : zh`先用替身站着，动作照样能看。按 F5 再试；还不行，先关掉这个窗口，把压缩包重新解压一遍`, level: 'fail', safe: true }),
  };
  { const c = dir(orbit, sR.x); putChair(hub.x + c.x, hub.z + c.z, yaw); hang(); prev.copy(pos); for (const n in foot) { restFoot(n, pos.x, pos.z, yaw, foot[n].p); foot[n].y = yaw; } headP.set(0, 1.1, 0); update(0.001, W.t); for (let i = 0; i < 40; i++) update(.05, W.t); }      // 开门时她已经坐稳了

  const MAX_RIG_CACHE = 3;
  const rigCache = new Map();
  let swapSeq = 0, swapAbort = null, anyLoaded = false;
  function disposeRig(r) {
    if (!r) return;
    r.detach?.();
    if (typeof r.dispose === 'function') {
      r.dispose();
    } else if (r.vrm?.scene) {
      import('@pixiv/three-vrm').then(({ VRMUtils }) => VRMUtils.deepDispose(r.vrm.scene)).catch(() => {});
    }
  }
  function cacheRig(id, r) {
    if (rigCache.has(id)) rigCache.delete(id);
    rigCache.set(id, r);
    while (rigCache.size > MAX_RIG_CACHE) {
      const oldestId = rigCache.keys().next().value;
      const oldest = rigCache.get(oldestId);
      if (oldest === rig) {
        rigCache.delete(oldestId);
        rigCache.set(oldestId, oldest);
        break;
      }
      rigCache.delete(oldestId);
      disposeRig(oldest);
    }
  }
  function applyRig(id, r) {
    if (rig === r) return;
    rig?.vrm?.scene?.removeFromParent?.();
    rig?.detach?.();
    for (const n in REST) R[n].copy(r.at[n] ?? _x.set(...REST[n]).multiplyScalar(TALL));
    HZ = SIT.back - R.hips.z;
    FZ = .3035 - HZ;
    rig = r;
    if (rigCache.has(id)) { rigCache.delete(id); rigCache.set(id, r); }
    r.attach?.();
    root.add(r.vrm.scene);
    ghost.g.visible = false;
    anyLoaded = true;
    api.loaded = true;
    api.failed = false;
    api.vrm = r.vrm;
    api.avatarId = id;
    r.settle();
    for (let i = 0; i < 8; i++) update(.05, W.t);
    r.settle();
    update(.001, W.t);
    W.mods.stage?.shadows?.();
  }
  async function setAvatar(id) {
    const seq = ++swapSeq;
    swapAbort?.abort();
    const ac = swapAbort = new AbortController();
    const entry = resolveAvatarEntry(W.avatars, id);
    const wantId = entry.id;
    if (W.q.get('hero') === '0') return false;
    if (api.avatarId === wantId && rigCache.has(wantId) && rig === rigCache.get(wantId)) return true;
    let r = rigCache.get(wantId);
    if (r) {
      rigCache.delete(wantId);
      rigCache.set(wantId, r);
    } else {
      let buf;
      if (early && early.id === wantId && !rigCache.size && !earlyFailed && !anyLoaded) {
        try {
          buf = await early.p;
        } catch {
          earlyFailed = true;
          if (seq !== swapSeq || ac.signal.aborted) return false;
          buf = await fetchHer(wantId, ac.signal);
        }
      } else {
        buf = await fetchHer(wantId, ac.signal);
      }
      if (seq !== swapSeq || ac.signal.aborted) return false;
      r = await buildHer(buf, Object.keys(REST), TALL, { signal: ac.signal, shouldAbort: () => seq !== swapSeq });
      if (seq !== swapSeq || ac.signal.aborted || !r) {
        if (r) disposeRig(r);
        return false;
      }
      if (wantId === 'claude-chan') document.getElementById('her')?.remove();
      cacheRig(wantId, r);
    }
    const wasLoaded = anyLoaded;
    applyRig(wantId, r);
    if (!wasLoaded) bus.emit('hero:load', 1);
    return true;
  }
  bus.on('avatar:select', id => {
    if (!id) return;
    setAvatar(id).catch(e => {
      if (e?.name === 'AbortError') return;
      console.error(e);
      W.mods.ui?.toast?.({ title: zh`形象切换失败`, text: String(e?.message ?? e), level: 'fail', safe: true });
    });
  });

  // ---- 模型：等一会儿，多半就到了。机器慢的话先让占位坐着，到了再换 ----
  if (!early) return api;
  const say = p => { if (!anyLoaded) bus.emit('hero:load', clamp(p)); };
  const job = (async () => {
    say(.3);
    const buf = await early.p;
    say(.5);
    if (swapSeq !== 0) {
      if (!anyLoaded) say(1);
      return;
    }
    const r = await buildHer(buf, Object.keys(REST), TALL, { shouldAbort: () => swapSeq !== 0 });
    if (swapSeq !== 0 || !r) {
      if (r) disposeRig(r);
      if (!anyLoaded) say(1);
      return;
    }
    if (early.id === 'claude-chan') document.getElementById('her')?.remove();
    const wasLoaded = anyLoaded;
    cacheRig(early.id, r);
    if (swapSeq === 0 && (W.activeAvatarId?.() ?? early.id) === early.id) applyRig(early.id, r);
    if (!wasLoaded) say(1);
  })().catch(e => {
    console.error(e);
    earlyFailed = true;
    if (!anyLoaded) {
      api.failed = true;
      bus.emit('hero:load', 1);
      bus.emit('hero:fail', String(e?.message ?? e));
    }
  });
  await Promise.race([job, new Promise(r => setTimeout(r, 1500))]);
  return api;
}
