// 走路：哪里能站、怎么绕过去。玩家、她、小助手共用。
// W.solids 里放三种形状（世界坐标）：长方块 {x,z,ry,w,d}、圆 {x,z,r}、环形台 {x,z,ry,r0,r1,half}。
// 加 pass:true 的，她和小助手可以穿过（椅子会自己让开），玩家不行。
import { W } from 'cw/core.js';

const wrap = a => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
// 到这件东西边缘还有多远，在里面是负数
export function gap(s, x, z) {
  const dx = x - s.x, dz = z - s.z;
  if (s.r !== undefined) return Math.hypot(dx, dz) - s.r;
  if (s.r1 !== undefined) {
    const R = Math.hypot(dx, dz), off = wrap(Math.atan2(dx, dz) - s.ry); if (Math.abs(off) < s.half) return Math.max(R - s.r1, s.r0 - R);
    let best = 9; for (const k of [-1, 1]) { const a = s.ry + k * s.half, sx = Math.sin(a), cz = Math.cos(a), t = Math.min(s.r1, Math.max(s.r0, dx * sx + dz * cz)); best = Math.min(best, Math.hypot(dx - sx * t, dz - cz * t)); } return best;
  }
  const c = Math.cos(s.ry ?? 0), n = Math.sin(s.ry ?? 0), a = Math.abs(dx * c - dz * n) - s.w / 2, b = Math.abs(dx * n + dz * c) - s.d / 2; return a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b);
}
const wallGap = (x, z) => { let c = 9; for (const w of W.layout.walls) c = Math.min(c, (x - w.a[0]) * w.nx + (z - w.a[1]) * w.nz); return c; };

// 把一个半径 r 的人推到东西外面、留在屋里。直接改 p
export function out(p, r = 0.27) {
  const e = 0.004; for (let n = 0; n < 4; n++) {
    let hit = false; for (const s of W.solids) { const d = gap(s, p.x, p.z); if (d >= r) continue; hit = true; const gx = gap(s, p.x + e, p.z) - gap(s, p.x - e, p.z), gz = gap(s, p.x, p.z + e) - gap(s, p.x, p.z - e), l = Math.hypot(gx, gz) || 1; p.x += gx / l * (r - d); p.z += gz / l * (r - d); }
    W.layout.keep(p, r); if (!hit) break;
  } return p;
}

// ---- 找路：0.1 米一格 ----
const S = 0.1; let G = null;
function grid() {
  if (G && G.count === W.solids.length) return G;
  const B = W.layout.box, nx = Math.ceil(B.w / S), nz = Math.ceil(B.d / S), clr = new Float32Array(nx * nz), list = W.solids.filter(s => !s.pass);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const x = B.x0 + (i + 0.5) * S, z = B.z0 + (j + 0.5) * S; let c = Math.min(1.2, wallGap(x, z)); for (const s of list) { if (c < -0.05) break; if (Math.abs(x - s.x) > 4 || Math.abs(z - s.z) > 4) continue; c = Math.min(c, gap(s, x, z)); } clr[j * nx + i] = c; }
  return G = { B, nx, nz, clr, count: W.solids.length };
}
export const clear = (x, z, clr = grid().clr) => { const g = grid(), i = Math.floor((x - g.B.x0) / S), j = Math.floor((z - g.B.z0) / S); return i < 0 || j < 0 || i >= g.nx || j >= g.nz ? -1 : clr[j * g.nx + i]; };
const see = (a, b, r, clr) => { const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.06); for (let i = 0; i <= n; i++) if (clear(a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n, clr) < r) return false; return true; };
// 在底图上再盖几件会动的圆东西（工位椅子此刻在哪），给 path 和 clear 当第四、第三个参数用
export function layer(list) {
  const g = grid(), clr = Float32Array.from(g.clr), R = 1.2;
  for (const s of list) {
    const i0 = Math.max(0, Math.floor((s.x - s.r - R - g.B.x0) / S)), i1 = Math.min(g.nx - 1, Math.ceil((s.x + s.r + R - g.B.x0) / S)), j0 = Math.max(0, Math.floor((s.z - s.r - R - g.B.z0) / S)), j1 = Math.min(g.nz - 1, Math.ceil((s.z + s.r + R - g.B.z0) / S));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * g.nx + i, c = Math.hypot(g.B.x0 + (i + 0.5) * S - s.x, g.B.z0 + (j + 0.5) * S - s.z) - s.r; if (c < clr[k]) clr[k] = c; }
  }
  return clr;
}

// 从 a 走到 b 要经过的点（含终点）。两头如果卡在东西边上，先挪到最近能站的地方；实在走不通就只给终点，走的人自己决定要不要换条宽松点的路
export function path(a, b, r = 0.26, clr = grid().clr) {
  const { nx, nz, B } = grid(), N = nx * nz, cell = p => { const i = Math.min(nx - 1, Math.max(0, Math.floor((p.x - B.x0) / S))), j = Math.min(nz - 1, Math.max(0, Math.floor((p.z - B.z0) / S))); return j * nx + i; };
  const pos = k => ({ x: B.x0 + (k % nx + 0.5) * S, z: B.z0 + (Math.floor(k / nx) + 0.5) * S });
  const free = p => { const k0 = cell(p); if (clr[k0] >= r) return k0; const i0 = k0 % nx, j0 = Math.floor(k0 / nx); let best = -1, bd = 1e9; for (let q = 1; q < 14 && best < 0; q++) for (let i = -q; i <= q; i++) for (let j = -q; j <= q; j++) { if (Math.max(Math.abs(i), Math.abs(j)) !== q) continue; const m = i0 + i, n = j0 + j; if (m < 0 || n < 0 || m >= nx || n >= nz || clr[n * nx + m] < r) continue; const d = i * i + j * j; if (d < bd) { bd = d; best = n * nx + m; } } return best; };
  const s = free(a), t = free(b); if (s < 0 || t < 0) return [{ x: b.x, z: b.z }];
  const cost = new Float32Array(N).fill(1e9), from = new Int32Array(N).fill(-1), heap = [[0, s]], tx = t % nx, tz = Math.floor(t / nx); cost[s] = 0;
  const push = v => { heap.push(v); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return top; };
  while (heap.length) {
    const [, k] = pop(); if (k === t) break; const i = k % nx, j = Math.floor(k / nx);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) { if (!di && !dj) continue; const m = i + di, n = j + dj; if (m < 0 || n < 0 || m >= nx || n >= nz) continue; const q = n * nx + m; if (clr[q] < r) continue; const c = cost[k] + (di && dj ? 1.414 : 1) * (1 + Math.max(0, 0.55 - clr[q]) * 2.2); if (c < cost[q] - 1e-4) { cost[q] = c; from[q] = k; push([c + Math.hypot(m - tx, n - tz), q]); } }
  }
  if (from[t] < 0 && s !== t) return [{ x: b.x, z: b.z }];
  const raw = []; for (let k = t; k >= 0; k = from[k]) raw.unshift(pos(k)); const res = []; let i = 0;
  while (i < raw.length - 1) { let j = raw.length - 1; while (j > i + 1 && !see(raw[i], raw[j], r - 0.03, clr)) j--; res.push(raw[j]); i = j; }      // 能直走就直走，把一格一格的弯拉直
  if (clr[cell(b)] >= r) res.pop(); res.push({ x: b.x, z: b.z }); return res;
}
