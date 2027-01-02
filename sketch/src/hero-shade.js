// 她落在椅背、地面、桌面上的软影子：不加灯，几片很淡的黑晕，离得越近越深。没有它，人像贴在画面上。
import { THREE, W, clamp, v3 } from 'cw/core.js';
const ss = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mask = f => { const N = 96, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'), I = g.createImageData(N, N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const v = 255 * clamp(f((x + .5) / N, 1 - (y + .5) / N), 0, 1), o = (y * N + x) * 4; I.data[o] = I.data[o + 1] = I.data[o + 2] = v; I.data[o + 3] = 255; } g.putImageData(I, 0, 0); return new THREE.CanvasTexture(c); };
const ink = (alphaMap, name, color = '#2a1c33') => new THREE.MeshBasicMaterial({ name, color, alphaMap, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
const sheet = (geo, m, parent, order = 1) => { const o = new THREE.Mesh(geo, m); o.renderOrder = order; o.castShadow = o.receiveShadow = false; o.raycast = () => {}; parent.add(o); return o; };
export function shades(S, vrm) {
  const B = W.mods.boss ?? {}, b = W.layout.boss, hub = v3(b.x, 0, b.z), r0 = b.r - b.deep, top = B.deskY ?? b.lift + b.h, disc = mask((u, v) => (1 - ss(.10, .5, Math.hypot(u - .5, v - .5))) ** 1.4), flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  // 地上：裙子有多大，影子就有多大
  const floor = sheet(flat, ink(disc, 'hero-shade-floor'), S); floor.scale.set(1.12, 1, 1.06); floor.position.set(0, .007, .02);
  // 椅背：照着椅子真实的面贴一层，中间深、往边上散
  let back = null, backMask = null; const chair = B.chair; if (chair) { chair.updateWorldMatrix(true, true); const inv = chair.matrixWorld.clone().invert(), list = []; chair.traverse(o => { if (o.isMesh && o.visible && !o.material.transparent) list.push(o); }); const ray = new THREE.Raycaster(), NX = 12, NY = 18, g = new THREE.PlaneGeometry(1, 1, NX, NY), p = g.attributes.position, from = v3(), to = v3(), hit = v3(), ok = []; for (let i = 0; i < p.count; i++) { const x = p.getX(i) * .47, y = .5 + (p.getY(i) + .5) * .52; from.set(x, y, .3).applyMatrix4(chair.matrixWorld); to.set(x, y, -.7).applyMatrix4(chair.matrixWorld).sub(from).normalize(); ray.set(from, to); ray.far = 1.1; const h = ray.intersectObjects(list, false)[0]; ok.push(!!h); hit.copy(h ? h.point : to.clone().add(from)).applyMatrix4(inv); p.setXYZ(i, x, y, hit.z + .003); } const ix = g.index.array, keep = []; for (let t = 0; t < ix.length; t += 3) if (ok[ix[t]] && ok[ix[t + 1]] && ok[ix[t + 2]] && Math.max(p.getZ(ix[t]), p.getZ(ix[t + 1]), p.getZ(ix[t + 2])) - Math.min(p.getZ(ix[t]), p.getZ(ix[t + 1]), p.getZ(ix[t + 2])) < .08) keep.push(ix[t], ix[t + 1], ix[t + 2]); if (keep.length) { g.setIndex(keep); g.computeBoundingSphere(); backMask = mask((u, v) => (1 - ss(.20, .54, Math.abs(u - .5 ))) * ss(0, .10, v) * (1 - ss(.80, 1, v))); back = sheet(g, ink(backMask, 'hero-shade-back'), chair); } else { g.dispose(); } }
  // 桌上：两只手底下各一小团
  const hands = ['left', 'right'].map(s => {
    const a = vrm.humanoid.getNormalizedBoneNode(s + 'Hand') ?? vrm.humanoid.getRawBoneNode(s + 'Hand');
    const f = vrm.humanoid.getNormalizedBoneNode(s + 'MiddleProximal') ?? vrm.humanoid.getRawBoneNode(s + 'MiddleProximal') ?? a;
    return { s, a, f, o: sheet(flat, ink(disc, 'hero-shade-hand', '#2E1710'), W.scene) };
  }), P = v3(), Q = v3();
  const update = ({ K, pose }) => {
    floor.material.opacity = .52 * (1 - K); floor.visible = K < .98; if (back) { back.material.opacity = .40 * K; back.visible = K > .02; }
    for (const { s, a, f, o } of hands) {
      if (!a || !f) { o.visible = false; continue; }
      const n = pose[s === 'left' ? 'L' : 'R'] ?? '', y = top + (/^(KB|ENT)/.test(n) ? .027 : .004);
      P.setFromMatrixPosition(a.matrixWorld); Q.setFromMatrixPosition(f.matrixWorld);
      const dx = a === f ? 0 : Q.x - P.x, dz = a === f ? 0 : Q.z - P.z;
      const d = Math.hypot((P.x + Q.x) / 2 - hub.x, (P.z + Q.z) / 2 - hub.z), h = (P.y + Q.y) / 2 - y;
      const k = K * ss(.20, .03, h) * ss(-.03, 0, h + .03) * ss(r0 - .05, r0 + .02, d) * ss(b.r + .02, b.r - .04, d);
      o.visible = k > .02; if (!o.visible) continue;
      o.material.opacity = .40 * k; o.position.set(P.x + dx * 1.05, y, P.z + dz * 1.05); o.rotation.y = Math.atan2(dx, dz); o.scale.set(.17 + h * .3, 1, .23 + h * .3);
    }
  };
  update.attach = () => { if (back && chair && !back.parent) chair.add(back); for (const { o } of hands) if (!o.parent) W.scene.add(o); };
  update.detach = () => { if (back) back.removeFromParent(); for (const { o } of hands) o.removeFromParent(); };
  update.dispose = () => {
    update.detach();
    floor.removeFromParent();
    disc.dispose();
    flat.dispose();
    floor.material.dispose();
    if (back) {
      back.geometry.dispose();
      backMask?.dispose();
      back.material.dispose();
    }
    for (const { o } of hands) o.material.dispose();
  };
  return update;
}
