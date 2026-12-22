// Shared scene pieces used by both the game and the editor: the static
// level mesh (obstacles, ground grid, fence, health pads) and the markers.

import { Vec3, TAU, model, rng } from "./math.js";
import { Mesh } from "./mesh.js";
import { GOAL_RADIUS, PAD_HALF, Tile, World } from "./level.js";
import { TILE_HALF, colourGroup, classicSky } from "./classic.js";
import { Renderer } from "./renderer.js";

export const GOLD: Vec3 = [1.0, 0.82, 0.25];
export const HEAL: Vec3 = [0.15, 1.0, 0.4];
export const DONE: Vec3 = [0.15, 0.55, 0.6];

/** Supply tile: a glowing square with a plus, centred on the origin. */
export const padMesh = (() => {
  const m = new Mesh(), s = PAD_HALF, y = 0.04, a = s * 0.62, b = s * 0.2, y2 = 0.07;
  m.center = [0, -1, 0];
  m.poly([[-s, y, -s], [s, y, -s], [s, y, s], [-s, y, s]], [0.05, 0.4, 0.16], 0.5, false);
  m.poly([[-a, y2, -b], [a, y2, -b], [a, y2, b], [-a, y2, b]], HEAL, 1, false);
  m.poly([[-b, y2, -a], [b, y2, -a], [b, y2, a], [-b, y2, a]], HEAL, 1, false);
  const q: Vec3[] = [[-s, y2, -s], [s, y2, -s], [s, y2, s], [-s, y2, s]];
  for (let i = 0; i < 4; i++) m.lin.push(...q[i], ...q[(i + 1) % 4], HEAL[0], HEAL[1], HEAL[2], 1);
  m.lin.push(-a, y2, 0, a, y2, 0, HEAL[0], HEAL[1], HEAL[2], 0);
  m.lin.push(0, y2, -a, 0, y2, a, HEAL[0], HEAL[1], HEAL[2], 0);
  return m;
})();

export const GATE: Vec3 = [0.1, 0.95, 1.0];
const ACID: Vec3 = [0.45, 1.0, 0.05], MUD: Vec3 = [0.5, 0.3, 0.12], PUSH: Vec3 = [1.0, 0.55, 0.1];

const tileMeshes = (() => {
  const S = TILE_HALF - 0.15;
  const flat = (n: number, a0: number, rad: number, fill: Vec3, emis: number, edge: Vec3) => {
    const m = new Mesh(); m.center = [0, -1, 0];
    const p: Vec3[] = [];
    for (let i = 0; i < n; i++) p.push([Math.sin(a0 + (i / n) * TAU) * rad, 0.04, Math.cos(a0 + (i / n) * TAU) * rad]);
    m.poly(p, fill, emis, true, edge);
    return m;
  };
  const acid = flat(6, 0, S, [0.12, 0.3, 0.02], 0.5, ACID), mud = flat(6, 0, S, [0.16, 0.09, 0.04], 0.4, MUD);
  const push = flat(4, Math.PI / 4, S * 1.41, [0.12, 0.05, 0.01], 0.4, PUSH);
  // teleporter: a tall hexagonal hoop standing across the way out
  const gate = new Mesh();
  for (let i = 0; i < 6; i++) for (const [r0, z] of [[3.5, -0.35], [3.5, 0.35], [2.9, 0]] as const) {
    const at = (k: number): Vec3 => [Math.sin((k / 6) * TAU) * r0, 3.1 + Math.cos((k / 6) * TAU) * r0, z];
    gate.line(at(i), at(i + 1), GATE);
  }
  for (const m of [acid, mud, push, gate]) for (let i = 9; i < m.lin.length; i += 10) m.lin[i] = 1;
  return { acid, mud, push, gate };
})();

/** The film of light inside a hexagonal hoop that faces (fx, fz). */
function hoopFill(r: Renderer, x: number, z: number, fx: number, fz: number, rad: number, y: number, col: Vec3, a: number) {
  const at = (k: number): Vec3 => { const s = Math.sin((k / 6) * TAU) * rad; return [x + fz * s, y + Math.cos((k / 6) * TAU) * rad, z - fx * s]; };
  for (let i = 0; i < 6; i++) r.addTri([x, y, z], at(i), at(i + 1), col, a);
}

const PORTAL: Vec3 = [0.75, 0.3, 1.0];
/**
 * The way from the city to the classic arenas: two hoops turning through one
 * another under a violet beam. charge (0..1) is how far it has opened for you.
 */
export function drawPortal(r: Renderer, x: number, z: number, t: number, charge: number) {
  const spin = t * (0.7 + charge * 6);
  for (const [a, s, col] of [[spin, 1.25, GATE], [-spin * 0.8 + 1, 1.0, PORTAL]] as const) {
    r.mesh(tileMeshes.gate, model(x, 0.1, z, a, 0, 0, s), 1 + charge);
    hoopFill(r, x, z, Math.sin(a), Math.cos(a), 2.9 * s, 0.1 + 3.1 * s, col, 0.1 + charge * 0.25);
  }
  r.glow(x, 3.6, z, 5 + charge * 5, PORTAL, 0.35 + charge * 0.6);
  const w = 0.5 + charge * 2, h = 200;
  r.addQuad([x - w, 0, z], [x + w, 0, z], [x + w, h, z], [x - w, h, z], PORTAL, 0.4);
  r.addQuad([x, 0, z - w], [x, 0, z + w], [x, h, z + w], [x, h, z - w], PORTAL, 0.4);
}

/** The moving parts of the arena floor. */
export function drawTiles(r: Renderer, tiles: Tile[], t: number) {
  for (const q of tiles) {
    const fx = Math.sin(q.r), fz = Math.cos(q.r);
    if (q.k === "push") {
      // chevrons running the way it throws you
      for (let i = 0; i < 2; i++) {
        const f = (t * 1.6 + i * 0.5) % 1, d = (f - 0.5) * 6, a = Math.sin(f * Math.PI) * 1.4;
        const P = (u: number, s: number): Vec3 => [q.x + fx * u - fz * s, 0.09, q.z + fz * u + fx * s];
        r.line(P(d - 1.4, 2), P(d, 0), PUSH, a); r.line(P(d - 1.4, -2), P(d, 0), PUSH, a);
      }
    } else if (q.k === "gate") {
      hoopFill(r, q.x, q.z, fx, fz, 2.9, 3.1, GATE, 0.16 + 0.07 * Math.sin(t * 4 + q.x));
      r.glow(q.x, 3.1, q.z, 2.4 + 0.3 * Math.sin(t * 6), GATE, 0.2);
    } else if (q.k === "acid" && Math.random() < 0.25) {
      const x = q.x + (Math.random() - 0.5) * 6, z = q.z + (Math.random() - 0.5) * 6;
      r.sprite(x, 0.3, z, 0.18, ACID, 0.7);
    }
  }
}

export function buildStatic(w: World, withPads = true, solid = false): Mesh {
  const m = new Mesh();
  const H = w.level.half;
  for (const o of w.obstacles) m.append((solid && o.built.solid?.mesh) || o.built.mesh, model(o.spec.x, 0, o.spec.z, o.spec.r, 0, 0, o.spec.s));

  if (w.level.classic) {
    classicGround(m, w.level.classic, H);
    for (const t of w.level.tiles ?? []) m.append(tileMeshes[t.k], model(t.x, 0, t.z, t.r));
    return m;
  }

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
  if (withPads) for (const p of w.level.pads) m.append(padMesh, model(p.x, 0, p.z));
  return m;
}

/** Bare black ground with a scatter of specks for a sense of speed, and a low border. */
function classicGround(m: Mesh, n: number, H: number) {
  const hz = classicSky(n).hz, r = rng(n * 31 + colourGroup(n)), dim: Vec3 = [0.12, 0.42, 0.16];
  const step = 9;
  for (let x = -H + step / 2; x < H; x += step) for (let z = -H + step / 2; z < H; z += step) {
    const px = x + (r() - 0.5) * step, pz = z + (r() - 0.5) * step;
    m.lin.push(px - 0.12, 0.02, pz, px + 0.12, 0.02, pz, dim[0], dim[1], dim[2], 1);
    m.lin.push(px, 0.02, pz - 0.12, px, 0.02, pz + 0.12, dim[0], dim[1], dim[2], 1);
  }
  const e: Vec3 = [hz[0] * 0.9 + 0.1, hz[1] * 0.9 + 0.1, hz[2] * 0.9 + 0.1], c = [[-H, -H], [H, -H], [H, H], [-H, H]];
  for (let i = 0; i < 4; i++) for (const y of [0.05, 1.2]) m.lin.push(c[i][0], y, c[i][1], c[(i + 1) % 4][0], y, c[(i + 1) % 4][1], e[0], e[1], e[2], 1);
}

/** Light a classic shape throws off in the solid view: spill on the floor, a breathing crown, runners. */
function showLights(r: Renderer, o: { k: string; x: number; z: number; r: number }, s: { a: Vec3; b: Vec3; crown: number }, radius: number, t: number) {
  const beat = 0.5 + 0.5 * Math.sin(t * 1.7 + o.x * 0.05 + o.z * 0.07); // rolls across the arena
  const fx = Math.sin(o.r), fz = Math.cos(o.r);
  if (o.k === "crail") {
    // a faint film between the beams, a flicker, and a pulse running down the line
    const L = 8.3, a = 0.1 + 0.05 * beat + 0.03 * Math.sin(t * 23 + o.x);
    r.addQuad([o.x - fx * L, 0.16, o.z - fz * L], [o.x + fx * L, 0.16, o.z + fz * L], [o.x + fx * L, 0.75, o.z + fz * L], [o.x - fx * L, 0.75, o.z - fz * L], s.a, a);
    for (const u of [-5.5, 0, 5.5]) r.pool(o.x + fx * u, o.z + fz * u, 3.6, s.a, 0.2 + 0.06 * beat);
    const u = (((t * 0.7) % 1) * 2 - 1) * L;
    r.glow(o.x + fx * u, 0.56, o.z + fz * u, 0.7, s.a, 0.9);
    return;
  }
  if (o.k === "cwall") {
    const half = 4.3;
    for (const u of [-0.66, 0, 0.66]) r.pool(o.x + fx * half * u, o.z + fz * half * u, 4.2, u < 0 ? s.b : s.a, 0.2 + 0.08 * beat);
    const u = (((t * 0.5 + o.x * 0.03) % 1) * 2 - 1) * half;
    r.glow(o.x + fx * u, 3.75, o.z + fz * u, 1.3, s.a, 0.8);
    return;
  }
  r.pool(o.x, o.z, radius * 2.3 + 2, s.b, 0.3 + 0.16 * beat);
  if (s.crown) r.glow(o.x, s.crown, o.z, 2.4 + beat * 1.2, s.a, 0.22 + 0.16 * beat);
  if (o.k === "cpyramid") {
    // a thread of light holding up the capstone
    const w = 0.12 + beat * 0.1;
    r.addQuad([o.x - w, 3.6, o.z], [o.x + w, 3.6, o.z], [o.x + w, 22, o.z], [o.x - w, 22, o.z], s.a, 0.35);
    r.addQuad([o.x, 3.6, o.z - w], [o.x, 3.6, o.z + w], [o.x, 22, o.z + w], [o.x, 22, o.z - w], s.a, 0.35);
  }
}

export function drawFloaters(r: Renderer, w: World, t: number, solid = false) {
  for (const o of w.obstacles) {
    const show = solid ? o.built.solid : undefined;
    if (show) showLights(r, o.spec, show, o.built.radius, t);
    const f = show ? show.floater : o.built.floater;
    if (!f) continue;
    const s = o.spec.s;
    if (f.wheel !== undefined) {
      const d = f.wheel * s;
      r.mesh(f.mesh, model(o.spec.x + Math.sin(o.spec.r) * d, f.y * s, o.spec.z + Math.cos(o.spec.r) * d, o.spec.r, 0, t * f.spin + o.spec.x, s));
      continue;
    }
    r.mesh(f.mesh, model(o.spec.x, (f.y + Math.sin(t * 1.3 + o.spec.v + (show ? o.spec.x : 0)) * (show ? 0.25 : 0.8)) * s, o.spec.z, t * f.spin + o.spec.r, 0, 0, s));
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
  r.glow(x, bob, z, 3.4, GOLD, 0.35);
}
