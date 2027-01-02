// VRM 形象装入与每帧驱动：支持 Claude-chan 专属渲染与任意 VRM 0.x / 1.0 通用人形。
import { THREE, W, clamp, lerp, damp, byTime, numByTime, v3 } from 'cw/core.js';
import { wear, sit, settle, hand, carrier, setLight, irisReady } from 'cw/claude-chan.js';
import * as CC from 'cw/claude-chan.js';
import { shades } from 'cw/hero-shade.js';

// 手臂姿势的名字 → 手指怎么摆；没写的都是自然放松
const GRIP = { EDGE: 'desk', EDGE1: 'desk', ARM: 'rest', ARMB: 'rest', ARMr: 'lay', ARMBr: 'lay', LAPr: 'lapd', H4: 'fold', H4r: 'overf', H5r: 'cup', H5sr: 'cup', KB: 'type', KBup: 'type', ENT: 'type', ENTd: 'type', PHD: 'type', POINT: 'point', H10: 'open', H10b: 'open', H8: 'open', SHOW: 'open', SHOWd: 'open', SWIPE: 'flat', SWIPE2: 'flat', SWIPEu: 'flat', PAT: 'flat', PATd: 'flat', CUPD: 'cupo', H5: 'cup', H5s: 'cup', BOARD: 'hold', PLAN: 'hold', FOLD: 'foldd', FOLDR: 'overd', LAP: 'lapu', LAPR: 'lapd', LAPs: 'fold', LAPsr: 'over', CHIN: 'chin', H3: 'fold', H15: 'chin', H4c: 'over', H7L: 'fold', H7R: 'over', H12c: 'fold', H13: 'over', H14: 'over', H6: 'hold', H6w: 'hold', PEN: 'hold', CELL: 'hold' };

// 两只手叠着的那几种（左手姿势 右手姿势）：上面那只跟着下面那只走，见 claude-chan.js 的 PAIRS
const PAIR = { 'LAP LAPR': 'lap', 'LAP LAPr': 'lap', 'FOLD FOLDR': 'desk', 'H4 H4r': 'front' };

let _loaderPromise = null;
async function getVrmLoader() {
  if (!_loaderPromise) {
    _loaderPromise = Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('@pixiv/three-vrm'),
    ]).then(([{ GLTFLoader }, { VRMLoaderPlugin, VRMUtils }]) => {
      const loader = new GLTFLoader();
      loader.register(p => new VRMLoaderPlugin(p));
      return { loader, VRMUtils };
    }).catch(e => {
      _loaderPromise = null;
      throw e;
    });
  }
  return _loaderPromise;
}

const CLAUDE_KINDS = new Set([
  'weave', 'mane', 'palm', 'cloth', 'skin', 'eyeWhite', 'iris', 'glint',
  'mouthIn', 'mouthLine', 'lid', 'brow', 'lash', 'hair', 'petal', 'core',
  'satin', 'cream', 'gold', 'tassel',
]);
const CLAUDE_SPECIFIC = /^(weave|mane|palm|eyeWhite|glint|mouthIn|mouthLine|petal|tassel)$/;

export async function build(buf, bones, TALL, opts = {}) {
  const aborted = () => !!(opts?.shouldAbort?.() || opts?.signal?.aborted);
  const { loader, VRMUtils } = await getVrmLoader();
  if (aborted()) return null;
  const vrm = (await loader.parseAsync(buf, '')).userData.vrm;
  if (!vrm) throw new Error('模型里没有人形');

  const S = vrm.scene;
  if (aborted()) {
    VRMUtils.deepDispose(S);
    return null;
  }
  const isVrm0 = vrm.meta?.metaVersion === '0';
  if (isVrm0) VRMUtils.rotateVRM0(vrm);

  let kindHits = 0, hasSpecificKind = false;
  const big = [];
  S.traverse(o => {
    if (!o.isMesh) return;
    const kind = o.userData?.kind;
    if (typeof kind === 'string' && CLAUDE_KINDS.has(kind)) {
      kindHits++;
      if (CLAUDE_SPECIFIC.test(kind)) hasSpecificKind = true;
    }
    o.frustumCulled = false;
    if (o.geometry?.index?.count > 1500 && /^(mane|weave|palm|skin)$/.test(kind)) big.push(o);
  });
  const hasKind = hasSpecificKind || (kindHits >= 3 && !!S.getObjectByName('headFrame'));

  S.scale.setScalar(1);
  S.position.set(0, 0, 0);
  S.updateMatrixWorld(true);

  const box = new THREE.Box3(), p = v3();
  const calibrateGenericMat = m => {
    if (!m || m.userData?.taoCalibrated) return;
    m.userData.taoCalibrated = true;
    if (m.emissive && m.emissiveIntensity > 0.28) m.emissiveIntensity = 0.28;
    if (m.isMToonMaterial) {
      const was = m.onBeforeCompile;
      m.onBeforeCompile = (sh, ren) => {
        was?.call(m, sh, ren);
        sh.fragmentShader = sh.fragmentShader
          .replace(
            '#include <aomap_fragment>',
            '#include <aomap_fragment>\nreflectedLight.directDiffuse *= 0.28; reflectedLight.indirectDiffuse *= 0.28; reflectedLight.directSpecular *= 0.28;',
          )
          .replace(
            'gl_FragColor = vec4( col, diffuseColor.a );',
            '{ float pk = max(col.r, max(col.g, col.b)); if (pk > 1.05) col *= (1.05 + 0.12 * (pk - 1.05) / (1.0 + pk - 1.05)) / pk; }\ngl_FragColor = vec4( col, diffuseColor.a );',
          );
      };
      const key = m.customProgramCacheKey;
      m.customProgramCacheKey = () => 'tao-mtoon|' + (key ? key.call(m) : '');
      m.needsUpdate = true;
    } else if (m.isMeshStandardMaterial) {
      W.airy?.(m);
      const was = m.onBeforeCompile;
      m.onBeforeCompile = (sh, ren) => {
        was?.call(m, sh, ren);
        sh.fragmentShader = sh.fragmentShader.replace(
          '#include <opaque_fragment>',
          '{ float pk = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b)); if (pk > 1.05) outgoingLight *= 1.05 / pk; }\n#include <opaque_fragment>',
        );
      };
      const key = m.customProgramCacheKey;
      m.customProgramCacheKey = () => 'tao-pbr|' + (key ? key.call(m) : '');
      m.needsUpdate = true;
    }
  };
  if (hasKind && big.length) {
    for (const o of big) {
      const P = o.geometry.attributes.position;
      for (let i = 0; i < P.count; i += 7) box.expandByPoint(p.fromBufferAttribute(P, i));
    }
  } else {
    S.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (!hasKind && mats.every(m => !m?.isOutline)) {
        o.castShadow = true;
        o.receiveShadow = false;
      }
      if (!hasKind) for (const m of mats) calibrateGenericMat(m);
    });
    box.setFromObject(S);
  }

  let k = 1;
  const rawHeight = Number.isFinite(box.max.y) && Number.isFinite(box.min.y) ? box.max.y - box.min.y : 0;
  if (!hasKind) {
    k = rawHeight > 0.2 ? clamp(TALL / rawHeight, 0.2, 5) : 1;
    S.scale.setScalar(k);
    if (Number.isFinite(box.min.y)) S.position.y = -box.min.y * k;
  }
  S.updateMatrixWorld(true);

  const H = {}, at = {};
  for (const n of bones) {
    const node = vrm.humanoid.getNormalizedBoneNode(n);
    H[n] = node;
    if (node) {
      at[n] = node.getWorldPosition(v3());
    } else if (n === 'upperChest' && at.chest) {
      at[n] = at.chest.clone();
    } else if (n.endsWith('Shoulder') && at.upperChest) {
      at[n] = at.upperChest.clone();
    }
  }

  if (hasKind) {
    await irisReady;
    if (aborted()) {
      VRMUtils.deepDispose(S);
      return null;
    }
    wear(vrm);
    for (const o of big) o.castShadow = true;
  }

  S.traverse(o => {
    if (o.isSkinnedMesh) {
      o.boundingSphere = new THREE.Sphere(v3(0, 0.8, 0), 2.2);
      o.frustumCulled = true;
    }
  });

  const ink = [];
  if (hasKind) {
    S.traverse(o => {
      if (o.userData.lookExtra && /^(weave|mane)$/.test(o.parent?.userData?.kind)) ink.push(o);
    });
  }

  const scaledHeight = rawHeight * k || TALL;
  const headY = at.head?.y ?? (0.845 * TALL);
  const headOffset = hasKind ? 0.158 * TALL : Math.max(0.16 * TALL, scaledHeight - headY + 0.045);

  const E = vrm.expressionManager;
  const sun = v3(0, 1, 1), win = v3(1, 0, 0);
  const C = () => new THREE.Color();
  const L = { color: C(), sky: C(), ground: C(), rim: C(), dir: sun, rimDir: win, rimWide: 1 };
  let fresh = true, open = 0, sat = false, lit = 1, drift = [0, 0], next = 0, yaw = 0, pitch = 0;

  const soft = shades(S, vrm);
  if (vrm.lookAt) vrm.lookAt.autoUpdate = false;
  const C2 = carrier(vrm), fwd = v3();

  const TAPS = [], PAD = { Index: .0164, Middle: .0194, Ring: .0164, Little: .0146 };
  const v0Sign = isVrm0 ? -1 : 1;
  for (const [s, side, sg] of [['L', 'left', 1], ['R', 'right', -1]]) {
    Object.keys(PAD).forEach((f, i) => {
      const bone = n => vrm.humanoid.getNormalizedBoneNode(side + f + n);
      const b = bone('Proximal'), d = bone('Distal');
      if (b && d) TAPS.push({ b, d, s, i, sg: sg * v0Sign, pad: PAD[f], was: b.quaternion.clone(), on: false });
    });
  }

  const Z = v3(0, 0, 1), turn = new THREE.Quaternion(), _p = v3(), _d = v3();
  const ease = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const stroke = t => t < -.07 || t > .24 ? .2 : t < -.02 ? lerp(.2, 1, ease(-.07, -.02, t)) : t < .03 ? lerp(1, 0, ease(-.02, .03, t)) : t < .06 ? 0 : t < .13 ? lerp(0, .6, ease(.06, .13, t)) : lerp(.6, .2, ease(.13, .24, t));
  const lift = () => { for (const o of TAPS) if (o.on) { o.b.quaternion.copy(o.was); o.on = false; } };
  const press = tap => {
    if (!tap) return;
    const { c, n } = tap;
    for (const o of TAPS) {
      if (!tap.near[o.s]) continue;
      o.b.getWorldPosition(_p);
      o.d.getWorldPosition(_d);
      const h = _d.x * n.x + _d.y * n.y + _d.z * n.z - (c.x * n.x + c.y * n.y + c.z * n.z) - o.pad;
      const side = _d.x - c.x, deep = _d.z - c.z;
      if (side * side + deep * deep > .04 || h > .05) continue;
      const K0 = tap[o.s];
      let go = stroke(K0[o.i]);
      for (let j = 0; j < 4; j++) if (Math.abs(j - o.i) === 1) go = Math.max(go, .2 + .3 * (stroke(K0[j]) - .2));
      let e = Math.max(0, .0004 - h);
      if (tap.on[o.s]) e = lerp(e, go * .008 - h, tap.on[o.s]);
      if (!e) continue;
      _p.subVectors(_d, _p);
      const up = _p.dot(n), arm = Math.sqrt(Math.max(1e-4, _p.lengthSq() - up * up)) + .013;
      o.was.copy(o.b.quaternion);
      o.on = true;
      o.b.quaternion.multiply(turn.setFromAxisAngle(Z, o.sg * clamp(e / arm, -.2, .32)));
    }
  };

  const setFace = (n, v) => { if (E) E.setValue(n, v); };

  return {
    vrm,
    vrm0: isVrm0,
    hasKind,
    headOffset,
    H,
    at,
    k,
    hipsLocal: H.hips?.position?.clone() ?? v3(),
    height: scaledHeight,
    face: setFace,
    frame(dt, { K, pose, props, desk, tap, far, gaze, sunDir, winDir }) {
      S.updateWorldMatrix(true, false);
      if (hasKind && ink.length && ink[0].visible === !!W.low) for (const o of ink) o.visible = !W.low;

      fwd.set(0, 0, isVrm0 ? -1 : 1).transformDirection(S.matrixWorld);
      const held = props ? C2.reach(props, fwd, desk, dt) : {};

      if (hasKind) CC.arms?.(vrm, { K, dt, hold: held.hold, pair: PAIR[pose.L + ' ' + pose.R], walk: pose.L === 'WALK' });
      if (hasKind) sit(vrm, K);

      const h = 1 - Math.exp(-dt * 13);
      const quick = n => (/^phone[olhi]$/.test(n) ? 1 - Math.exp(-dt * 28) : h);
      const grip = (s, was) => was ?? (far?.[s] > .5 ? 'relax' : GRIP[pose[s]] ?? 'relax');
      lift();
      hand(vrm, 'left', grip('L', held.left), quick(held.left));
      hand(vrm, 'right', grip('R', held.right), quick(held.right));
      press(tap);
      if (props) C2.pen(props);

      let ty = 0, tp = 0;
      if (gaze && vrm.lookAt) {
        vrm.lookAt.lookAt(gaze);
        ty = clamp(vrm.lookAt.yaw, -45, 45);
        tp = clamp(vrm.lookAt.pitch, -30, 30);
      }
      if (W.t > next) {
        next = W.t + .6 + Math.random() * 2.2;
        const a = gaze ? 1.5 : 7;
        drift = [(Math.random() - .5) * a * 2, (Math.random() - .5) * a];
      }
      yaw = damp(yaw, ty + drift[0], 26, dt);
      pitch = damp(pitch, tp + drift[1], 26, dt);
      if (vrm.lookAt) {
        vrm.lookAt.yaw = yaw;
        vrm.lookAt.pitch = pitch;
        vrm.lookAt._needsUpdate = true;
      }
      setFace('lookUp', clamp(-pitch / 15));
      setFace('lookDown', .55 * clamp(pitch / 24));

      if (hasKind) {
        const seated = W.mods?.hero?.seated !== false && K > .99;
        if (seated) sat = true;
        else if (K < .01) sat = false;
        open = damp(open, sat && !seated ? 1 : 0, sat && !seated ? 9 : 3.2, dt);
        CC.furniture?.(vrm, { chair: W.mods?.boss?.chair, open, still: seated, dt });
      }

      vrm.humanoid.update();
      S.updateMatrixWorld(true);
      if (hasKind) settle(vrm);

      if (fresh) {
        vrm.update(0);
        S.updateMatrixWorld(true);
        vrm.springBoneManager?.reset();
        fresh = false;
      } else {
        vrm.lookAt?.update(dt);
        E?.update?.();
      }
      const s = vrm.springBoneManager, d = W.reduce ? 0 : Math.min(dt, .1), n = Math.max(1, Math.ceil(d * 60 - 1e-3));
      if (s && d) for (let i = 0; i < n; i++) s.update(d / n);
      else if (s && W.reduce) s.reset();

      soft({ K, pose });

      if (hasKind) {
        byTime(L.color, '#FFFDFA', '#FFEEDE', '#F2DDD2');
        byTime(L.sky, '#F4EEF2', '#DECDD8', '#BFB4CA');
        byTime(L.ground, '#FAEDE8', '#F1D2BF', '#CBB4AE');
        byTime(L.rim, '#FFFDF6', '#FFCB9C', '#B9CCFF');
        L.rimWide = numByTime(1, 1.7, 1.7);
        L.side = numByTime(.20, .50, .13);
        lit = damp(lit, W.power ?? 1, 2.2, dt);
        const dim = 1 - (1 - lit) * numByTime(.12, .22, .3);
        for (const c of ['color', 'sky', 'ground']) L[c].multiplyScalar(dim);
        L.post = W.renderer?.toneMappingExposure ?? 1;
        sun.copy(sunDir);
        _d.set(0, 0, 1).transformDirection(S.matrixWorld);
        const a = sun.dot(_d);
        if (a < .55) sun.addScaledVector(_d, .55 - a).normalize();
        win.copy(winDir);
        setLight(S, L);
      }
    },
    settle() { fresh = true; },
    attach() { soft.attach?.(); },
    detach() { soft.detach?.(); },
    dispose() {
      soft.dispose?.();
      if (hasKind) CC.undress?.(S);
      VRMUtils.deepDispose(S);
    },
  };
}
