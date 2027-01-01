// 坐姿的几个尺寸，和把椅子量一遍。裙子、头发坐下时的样子存在模型里，不在这里算。
// 这里的长度都是米。
import { THREE } from 'cw/core.js';

export const SIT = { hip: 0.58, seat: 0.48, back: -0.1 };                   // 坐着时髋离地、坐垫顶离地、髋在坐垫中心后面多少


// 把椅子量一遍：椅背前表面每 10 厘米高在哪、多宽，扶手多高。手搭在扶手上靠它
export function measure(chair, floor) {
  const m = { back: [], half: 0.26, arm: 0.69, armX: 0.31, seat: SIT.seat }; if (!chair) { for (let i = 0; i < 10; i++) m.back.push(-0.22 - i * 0.0155); return m; }
  chair.updateMatrixWorld(true); const ray = new THREE.Raycaster(), o = new THREE.Vector3(), d = new THREE.Vector3(), hit = (x, y, z, dx, dy, dz, far) => { o.set(x, y, z).applyMatrix4(chair.matrixWorld); d.set(dx, dy, dz).transformDirection(chair.matrixWorld); ray.set(o, d); ray.far = far; const h = ray.intersectObject(chair, true)[0]; return h ? h.distance : null; };
  const top = hit(0, 1, 0.05, 0, -1, 0, 0.8); if (top) m.seat = 1 - top;
  for (let i = 0; i < 10; i++) { let z = -9; for (const x of [-0.15, 0, 0.15]) { const h = hit(x, m.seat + 0.02 + i * 0.1, 0.3, 0, 0, -1, 1); if (h) z = Math.max(z, 0.3 - h); } m.back.push(z); }
  let last = -0.22; for (let i = 0; i < 10; i++) { if (m.back[i] < -0.6 || m.back[i] > 0) m.back[i] = i ? Math.min(last - 0.0155, 0) : -0.22; last = m.back[i]; }
  for (let x = 0.2; x < 0.4; x += 0.01) if (hit(x, m.seat + 0.35, 0, 0, 0, -1, 0.6)) m.half = x;
  for (let x = 0.24; x < 0.42; x += 0.01) { const h = hit(x, m.seat + 0.5, -0.02, 0, -1, 0, 0.45); if (h && m.seat + 0.5 - h > m.seat + 0.1) { m.arm = m.seat + 0.5 - h; (m.xs ??= []).push(x); } } if (m.xs) m.armX = (m.xs[0] + m.xs.at(-1)) / 2;
  return m;
}
