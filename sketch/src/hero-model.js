// 克劳德娘的模型：读进来、穿上上色。每帧接过 hero.js 算好的姿势，再管坐姿、头发裙子的飘动、手型、眼神和光。
import { THREE, W, clamp, lerp, damp, byTime, numByTime, v3 } from 'cw/core.js';
import { wear, sit, settle, hand, carrier, setLight, irisReady } from 'cw/claude-chan.js';
import * as CC from 'cw/claude-chan.js';
import { shades } from 'cw/hero-shade.js';

// 手臂姿势的名字 → 手指怎么摆；没写的都是自然放松
const GRIP = { EDGE: 'desk', EDGE1: 'desk', ARM: 'rest', ARMB: 'rest', ARMr: 'lay', ARMBr: 'lay', LAPr: 'lapd', H4: 'fold', H4r: 'overf', H5r: 'cup', H5sr: 'cup', KB: 'type', KBup: 'type', ENT: 'type', ENTd: 'type', PHD: 'type', POINT: 'point', H10: 'open', H10b: 'open', H8: 'open', SHOW: 'open', SHOWd: 'open', SWIPE: 'flat', SWIPE2: 'flat', SWIPEu: 'flat', PAT: 'flat', PATd: 'flat', CUPD: 'cupo', H5: 'cup', H5s: 'cup', BOARD: 'hold', PLAN: 'hold', FOLD: 'foldd', FOLDR: 'overd', LAP: 'lapu', LAPR: 'lapd', LAPs: 'fold', LAPsr: 'over', CHIN: 'chin', H3: 'fold', H15: 'chin', H4c: 'over', H7L: 'fold', H7R: 'over', H12c: 'fold', H13: 'over', H14: 'over', H6: 'hold', H6w: 'hold', PEN: 'hold', CELL: 'hold' };

// 两只手叠着的那几种（左手姿势 右手姿势）：上面那只跟着下面那只走，见 claude-chan.js 的 PAIRS
const PAIR = { 'LAP LAPR': 'lap', 'LAP LAPr': 'lap', 'FOLD FOLDR': 'desk', 'H4 H4r': 'front' };

export async function build(buf, bones, TALL) {
  const [{ GLTFLoader }, { VRMLoaderPlugin }] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('@pixiv/three-vrm')]);
  const loader = new GLTFLoader(); loader.register(p => new VRMLoaderPlugin(p)); const vrm = (await loader.parseAsync(buf, '')).userData.vrm; if (!vrm) throw new Error('模型里没有人形');
  const S = vrm.scene, big = []; S.traverse(o => { if (!o.isMesh) return; o.frustumCulled = false; if (o.geometry.index.count > 1500 && /mane|weave|palm|skin/.test(o.userData.kind)) big.push(o); });
  S.updateMatrixWorld(true); const box = new THREE.Box3(), p = v3(); for (const o of big) { const P = o.geometry.attributes.position; for (let i = 0; i < P.count; i += 7) box.expandByPoint(p.fromBufferAttribute(P, i)); }
  const k = 1; S.scale.setScalar(k); S.updateMatrixWorld(true); const H = {}, at = {}; for (const n of bones) { H[n] = vrm.humanoid.getNormalizedBoneNode(n); at[n] = H[n].getWorldPosition(v3()); }
  await irisReady; wear(vrm); for (const o of big) o.castShadow = true;               // 只有大块的投影子
  S.traverse(o => { if (o.isSkinnedMesh) { o.boundingSphere = new THREE.Sphere(v3(0, .8, 0), 1.7); o.frustumCulled = true; } });      // 包围球手工给一个大的：不用拿几十万个顶点去算；你背对着她时也不用画她
  const ink = []; S.traverse(o => { if (o.userData.lookExtra && /^(weave|mane)$/.test(o.parent.userData.kind)) ink.push(o); });      // 衣服和头发的描边，占她一半的面；省电画质时不画，脸和手的留着
  const E = vrm.expressionManager, eye = new THREE.Object3D(), sun = v3(0, 1, 1), win = v3(1, 0, 0), C = () => new THREE.Color(), L = { color: C(), sky: C(), ground: C(), rim: C(), dir: sun, rimDir: win, rimWide: 1 }; let fresh = true, open = 0, sat = false, lit = 1, drift = [0, 0], next = 0, yaw = 0, pitch = 0;
  const soft = shades(S, vrm); if (vrm.lookAt) vrm.lookAt.autoUpdate = false; const aim = v3(), C2 = carrier(vrm), fwd = v3();
  // 敲键盘：量出每个指腹离键帽顶面多高，从指根转一点点，让它正好搭在键帽上；轮到哪根，哪根自己抬起来、落下去、弹回来，不越过键帽顶面。
  // 先把上一帧加的拿掉，手型照常慢慢过渡，再加这一帧的
  const TAPS = [], PAD = { Index: .0164, Middle: .0194, Ring: .0164, Little: .0146 }; for (const [s, side, sg] of [['L', 'left', 1], ['R', 'right', -1]]) Object.keys(PAD).forEach((f, i) => { const bone = n => vrm.humanoid.getNormalizedBoneNode(side + f + n), b = bone('Proximal'), d = bone('Distal'); if (b && d) TAPS.push({ b, d, s, i, sg, pad: PAD[f], was: b.quaternion.clone(), on: false }); });
  const Z = v3(0, 0, 1), turn = new THREE.Quaternion(), _p = v3(), _d = v3(), ease = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, stroke = t => t < -.07 || t > .24 ? .2 : t < -.02 ? lerp(.2, 1, ease(-.07, -.02, t)) : t < .03 ? lerp(1, 0, ease(-.02, .03, t)) : t < .06 ? 0 : t < .13 ? lerp(0, .6, ease(.06, .13, t)) : lerp(.6, .2, ease(.13, .24, t));      // 一根手指离键帽多高（1 是抬到顶）
  const lift = () => { for (const o of TAPS) if (o.on) { o.b.quaternion.copy(o.was); o.on = false; } };
  const press = tap => { if (!tap) return; const { c, n } = tap; for (const o of TAPS) { if (!tap.near[o.s]) continue; o.b.getWorldPosition(_p); o.d.getWorldPosition(_d); const h = _d.x * n.x + _d.y * n.y + _d.z * n.z - (c.x * n.x + c.y * n.y + c.z * n.z) - o.pad, side = _d.x - c.x, deep = _d.z - c.z; if (side * side + deep * deep > .04 || h > .05) continue;
    const K0 = tap[o.s]; let go = stroke(K0[o.i]); for (let j = 0; j < 4; j++) if (Math.abs(j - o.i) === 1) go = Math.max(go, .2 + .3 * (stroke(K0[j]) - .2)); let e = Math.max(0, .0004 - h); if (tap.on[o.s]) e = lerp(e, go * .008 - h, tap.on[o.s]); if (!e) continue;
    _p.subVectors(_d, _p); const up = _p.dot(n), arm = Math.sqrt(Math.max(1e-4, _p.lengthSq() - up * up)) + .013; o.was.copy(o.b.quaternion); o.on = true; o.b.quaternion.multiply(turn.setFromAxisAngle(Z, o.sg * clamp(e / arm, -.2, .32))); } };
  return {
    vrm, H, at, k, hipsLocal: H.hips.position.clone(), height: box.max.y - box.min.y, face: (n, v) => E.setValue(n, v),
    // 每帧：hero.js 写完骨头以后调。K 坐下几成，pose 左右手现在的姿势名，props 手里的东西（手会贴上去捏住），gaze 眼睛看着世界里哪一点（没有就随头），sunDir / winDir 主光和窗光的方向
    frame(dt, { K, pose, props, desk, tap, far, gaze, sunDir, winDir }) {
      if (ink.length && ink[0].visible === !!W.low) for (const o of ink) o.visible = !W.low;
      const held = props ? C2.reach(props, fwd.set(0, 0, 1).transformDirection(S.matrixWorld), desk, dt) : {};
      CC.arms?.(vrm, { K, dt, hold: held.hold, pair: PAIR[pose.L + ' ' + pose.R], walk: pose.L === 'WALK' });                                                     // 胳膊别扎进裙子
      sit(vrm, K); const h = 1 - Math.exp(-dt * 13), quick = n => /^phone[olhi]$/.test(n) ? 1 - Math.exp(-dt * 28) : h, grip = (s, was) => was ?? (far?.[s] > .5 ? 'relax' : GRIP[pose[s]] ?? 'relax'); lift(); hand(vrm, 'left', grip('L', held.left), quick(held.left)); hand(vrm, 'right', grip('R', held.right), quick(held.right)); press(tap); if (props) C2.pen(props);
      let ty = 0, tp = 0; if (gaze) { vrm.humanoid.getNormalizedBoneNode('head').updateWorldMatrix(true, false); vrm.lookAt.lookAt(gaze); ty = clamp(vrm.lookAt.yaw, -45, 45); tp = clamp(vrm.lookAt.pitch, -30, 30); }
      if (W.t > next) { next = W.t + .6 + Math.random() * 2.2; const a = gaze ? 1.5 : 7; drift = [(Math.random() - .5) * a * 2, (Math.random() - .5) * a]; }              // 眼珠隔一会儿小小地挪一下，不是死盯着
      yaw = damp(yaw, ty + drift[0], 26, dt); pitch = damp(pitch, tp + drift[1], 26, dt); vrm.lookAt.yaw = yaw; vrm.lookAt.pitch = pitch; vrm.lookAt._needsUpdate = true; E.setValue('lookUp', clamp(-pitch / 15)); E.setValue('lookDown', .55 * clamp(pitch / 24));      // 眼皮跟着眼珠走：抬眼看人时上眼皮也抬，低头看键盘时落下来一点
      const seated = W.mods?.hero?.seated !== false && K > .99; if (seated) sat = true; else if (K < .01) sat = false; open = damp(open, sat && !seated ? 1 : 0, sat && !seated ? 9 : 3.2, dt); CC.furniture?.(vrm, { chair: W.mods?.boss?.chair, open, still: seated, dt });      // 刚要站起来：趁椅子还没往后滑，长发先让到扶手外侧。坐下的时候看椅子到哪了，不用提前说；坐稳了就不用让
      vrm.humanoid.update(); S.updateMatrixWorld(true); settle(vrm);                                    // 长发垂在原处，不跟着前倾、点头整片甩
      if (fresh) { vrm.update(0); S.updateMatrixWorld(true); vrm.springBoneManager?.reset(); fresh = false; }
      vrm.humanoid.update(); vrm.lookAt.update(dt); E.update(); const s = vrm.springBoneManager, d = W.reduce ? 0 : Math.min(dt, .1), n = Math.max(1, Math.ceil(d * 70)); if (s && d) for (let i = 0; i < n; i++) s.update(d / n); else if (s && W.reduce) s.reset();      // 减少动画：不飘，但跟着坐、站、走
      soft({ K, pose });
      // 光：白天是窗外的亮白，黄昏一边橙一边紫，夜里头顶一盏暖灯、窗外冷光打边
      byTime(L.color, '#FFFDFA', '#FFEEDE', '#F2DDD2'); byTime(L.sky, '#F4EEF2', '#DECDD8', '#BFB4CA'); byTime(L.ground, '#FAEDE8', '#F1D2BF', '#CBB4AE'); byTime(L.rim, '#FFFDF6', '#FFCB9C', '#B9CCFF'); L.rimWide = numByTime(1, 1.7, 1.7); L.side = numByTime(.20, .50, .13);
      lit = damp(lit, W.power ?? 1, 2.2, dt); const dim = 1 - (1 - lit) * numByTime(.12, .22, .3); for (const c of ['color', 'sky', 'ground']) L[c].multiplyScalar(dim); L.post = W.renderer?.toneMappingExposure ?? 1; sun.copy(sunDir); { _d.set(0, 0, 1).transformDirection(S.matrixWorld); const a = sun.dot(_d); if (a < .55) sun.addScaledVector(_d, .55 - a).normalize(); } win.copy(winDir); setLight(S, L);      // 主光总有一点从她正面来：背着灯走开时脸也不会闷成一片棕
    },
    settle() { fresh = true; },
  };
}
