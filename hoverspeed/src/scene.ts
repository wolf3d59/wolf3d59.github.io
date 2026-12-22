// Shared scene pieces used by both the game and the editor: the static
// level mesh (obstacles, ground grid, fence, health pads) and the markers.

import { Vec3, TAU, model } from "./math.js";
import { Mesh } from "./mesh.js";
import { GOAL_RADIUS, PAD_HALF, World } from "./level.js";
import { Renderer } from "./renderer.js";

export const GOLD: Vec3 = [1.0, 0.82, 0.25];
export const HEAL: Vec3 = [0.15, 1.0, 0.4];
export const DONE: Vec3 = [0.15, 0.55, 0.6];

export function buildStatic(w: World): Mesh {
  const m = new Mesh();
  const H = w.level.half;
  for (const o of w.obstacles) m.append(o.built.mesh, model(o.spec.x, 0, o.spec.z, o.spec.r, 0, 0, o.spec.s));

  // ground grid
  const g: Vec3 = [0.2, 0.07, 0.3];
  const step = 15;
  for (let v = -Math.floor(H / step) * step; v <= H; v += step) {
    m.lin.push(v, 0.02, -H, v, 0.02, H, g[0], g[1], g[2], 1);
    m.lin.push(-H, 0.02, v, H, 0.02, v, g[0], g[1], g[2], 1);
  }
  // arena fence
  const f: Vec3 = [1.0, 0.25, 0.6];
  const c: [number, number][] = [[-H, -H], [H, -H], [H, H], [-H, H]];
  for (let i = 0; i < 4; i++) {
    const [x0, z0] = c[i], [x1, z1] = c[(i + 1) % 4];
    for (const y of [0.05, 3]) m.lin.push(x0, y, z0, x1, y, z1, f[0], f[1], f[2], 1);
    const n = Math.round((2 * H) / 30);
    for (let k = 0; k < n; k++) {
      const x = x0 + ((x1 - x0) * k) / n, z = z0 + ((z1 - z0) * k) / n;
      m.lin.push(x, 0, z, x, 3, z, f[0], f[1], f[2], 1);
    }
  }
  // health pads: a glowing square with a plus
  for (const p of w.level.pads) {
    const s = PAD_HALF, y = 0.04;
    m.center = [p.x, -1, p.z];
    m.poly([[p.x - s, y, p.z - s], [p.x + s, y, p.z - s], [p.x + s, y, p.z + s], [p.x - s, y, p.z + s]], [0.05, 0.4, 0.16], 0.5, false);
    const a = s * 0.62, b = s * 0.2, y2 = 0.07;
    m.poly([[p.x - a, y2, p.z - b], [p.x + a, y2, p.z - b], [p.x + a, y2, p.z + b], [p.x - a, y2, p.z + b]], HEAL, 1, false);
    m.poly([[p.x - b, y2, p.z - a], [p.x + b, y2, p.z - a], [p.x + b, y2, p.z + a], [p.x - b, y2, p.z + a]], HEAL, 1, false);
    const q: Vec3[] = [[p.x - s, y2, p.z - s], [p.x + s, y2, p.z - s], [p.x + s, y2, p.z + s], [p.x - s, y2, p.z + s]];
    for (let i = 0; i < 4; i++) m.lin.push(...q[i], ...q[(i + 1) % 4], HEAL[0], HEAL[1], HEAL[2], 1);
    const pl: Vec3[] = [[p.x - a, y2, p.z], [p.x + a, y2, p.z], [p.x, y2, p.z - a], [p.x, y2, p.z + a]];
    m.lin.push(...pl[0], ...pl[1], HEAL[0], HEAL[1], HEAL[2], 0);
    m.lin.push(...pl[2], ...pl[3], HEAL[0], HEAL[1], HEAL[2], 0);
  }
  return m;
}

export function drawFloaters(r: Renderer, w: World, t: number) {
  for (const o of w.obstacles) {
    const f = o.built.floater;
    if (!f) continue;
    const s = o.spec.s;
    r.mesh(f.mesh, model(o.spec.x, (f.y + Math.sin(t * 1.3 + o.spec.v) * 0.8) * s, o.spec.z, t * f.spin + o.spec.r, 0, 0, s));
  }
}

const gem = new Mesh().octa(0, 0, 0, 1.0, 1.9, 1.0, GOLD, 1);
for (let i = 9; i < gem.lin.length; i += 10) gem.lin[i] = 1;

/**
 * Goal marker. Uncollected: a spinning gold key-gem inside four corner
 * brackets, a pulsing ring, and a beam into the sky you can spot from far
 * away. Collected: the beam and gem are gone and a dim tick remains.
 */
export function drawGoal(r: Renderer, x: number, z: number, t: number, collected: boolean, phase: number) {
  const R = GOAL_RADIUS, col = collected ? DONE : GOLD, gain = collected ? 0.55 : 1.5;
  const y = 0.08, k = R * 0.45;
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
    const cx = x + sx * R, cz = z + sz * R;
    r.line([cx, y, cz], [cx - sx * k, y, cz], col, gain);
    r.line([cx, y, cz], [cx, y, cz - sz * k], col, gain);
    if (!collected) r.line([cx, y, cz], [cx, 1.6, cz], col, gain);
  }
  if (collected) {
    r.line([x - 1.8, y, z + 0.2], [x - 0.5, y, z - 1.2], col, 0.8);
    r.line([x - 0.5, y, z - 1.2], [x + 2.0, y, z + 1.6], col, 0.8);
    return;
  }
  const bob = 3.4 + Math.sin(t * 2 + phase) * 0.5;
  r.mesh(gem, model(x, bob, z, t * 1.6 + phase), 1.6);
  // pulse ring
  const f = (t * 0.6 + phase * 0.37) % 1, rad = R * 1.25 * f, n = 16;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU, a1 = ((i + 1) / n) * TAU;
    r.line([x + Math.sin(a0) * rad, y, z + Math.cos(a0) * rad], [x + Math.sin(a1) * rad, y, z + Math.cos(a1) * rad], col, (1 - f) * 1.6);
  }
  // sky beam
  const w = 0.6 + Math.sin(t * 5 + phase) * 0.12, h = 240, a = 0.55;
  r.addQuad([x - w, 0, z], [x + w, 0, z], [x + w, h, z], [x - w, h, z], GOLD, a);
  r.addQuad([x, 0, z - w], [x, 0, z + w], [x, h, z + w], [x, h, z - w], GOLD, a);
  r.sprite(x, bob, z, 2.6, GOLD, 0.25);
}
