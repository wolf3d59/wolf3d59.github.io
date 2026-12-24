// Level data (plain JSON, so it is editable and can be sent to peers),
// the seeded generator, and 2D collision against obstacle footprints.

import { rng, TAU } from "./math.js";
import { BuiltObstacle, CLASSIC_KINDS, Collider, ObstacleKind, OBSTACLE_KINDS, buildObstacle } from "./mesh.js";

export interface ObstacleSpec { k: ObstacleKind; x: number; z: number; r: number; s: number; v: number }
export interface Pt { x: number; z: number }
/** Ground that does something (classic arenas): teleporter gate, pusher, acid, mud. */
export interface Tile { k: "gate" | "push" | "acid" | "mud"; x: number; z: number; r: number }
const TILE_KINDS = ["gate", "push", "acid", "mud"];

export interface Level {
  name: string;
  seed: number;
  /** Half the side length of the square arena. */
  half: number;
  spawn: Pt;
  obstacles: ObstacleSpec[];
  goals: Pt[];
  pads: Pt[];
  enemies: Pt[];
  /** Set on classic levels: the level number, which decides the rules in play. */
  classic?: number;
  tiles?: Tile[];
  /** City sectors: an optional way through to the classic arenas. */
  portal?: Pt;
}

export const PAD_HALF = 4.5;
export const GOAL_RADIUS = 4.5;

/**
 * A vast abstract city laid out as a maze. Blocks are mostly solid stepped
 * towers, so you travel by avenue; some streets are built over (dead ends),
 * some pass through tunnels, some blocks are split by an alley, and some
 * are forests of slim needles to weave through. A spanning tree over the
 * intersections guarantees everything stays reachable. The open plazas are
 * where the enemies camp. A few blocks are neon-walled mazes hiding a goal.
 */
export interface CitySize { blocks: number; goals: number; pads: number; enemies: number; name: string }

export function generateLevel(seed: number, size?: CitySize): Level {
  const r = rng(seed ^ 0x9e3779b9);
  const PITCH = 60, B = 22, N = size?.blocks ?? 9, half = (PITCH * N) / 2; // block half-size 22 -> 16-wide streets
  const spawn = { x: -half + PITCH * (Math.floor(N / 2) + 1), z: -half + 30 }; // on an avenue, facing the sunset
  const want = size ?? { goals: 8, pads: 14, enemies: 14 };
  const obstacles: ObstacleSpec[] = [];
  const placed: { x: number; z: number; rad: number }[] = [];
  const R = (a: number, b: number) => a + r() * (b - a);
  const Q = Math.PI / 2;

  const put = (k: ObstacleKind, x: number, z: number, rot = 0, s = 1): boolean => {
    const v = Math.floor(r() * 1e6);
    const rad = built(k, v).radius * s;
    if (Math.abs(x) > half - 3 || Math.abs(z) > half - 3) return false;
    if (Math.hypot(x - spawn.x, z - spawn.z) < 14 + Math.min(rad, 6)) return false;
    obstacles.push({ k, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, r: Math.round(rot * 100) / 100, s: Math.round(s * 100) / 100, v });
    placed.push({ x, z, rad });
    return true;
  };
  const centre = (i: number) => -PITCH * ((N - 1) / 2) + PITCH * i; // block centres
  const cross = (i: number) => -half + PITCH * i; // street lines / intersections, 0..N

  // ---- street maze: spanning tree over the (N+1)^2 intersections
  const M = N + 1, id = (i: number, j: number) => i * M + j;
  const tree = new Set<string>();
  const seen = new Set<number>([id(0, 0)]);
  const stack: [number, number][] = [[0, 0]];
  while (stack.length) {
    const [i, j] = stack[stack.length - 1];
    const opts = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][])
      .map(([di, dj]): [number, number] => [i + di, j + dj])
      .filter(([a, b]) => a >= 0 && b >= 0 && a < M && b < M && !seen.has(id(a, b)));
    if (!opts.length) { stack.pop(); continue; }
    const [a, b] = opts[Math.floor(r() * opts.length)];
    seen.add(id(a, b));
    tree.add(Math.min(id(i, j), id(a, b)) + "-" + Math.max(id(i, j), id(a, b)));
    stack.push([a, b]);
  }
  const street = (i0: number, j0: number, i1: number, j1: number) => {
    const ring = (i0 === i1 && (i0 === 0 || i0 === N)) || (j0 === j1 && (j0 === 0 || j0 === N));
    if (ring) return; // the narrow perimeter road is always open
    const x = (cross(i0) + cross(i1)) / 2, z = (cross(j0) + cross(j1)) / 2, alongZ = i0 === i1;
    const inTree = tree.has(id(i0, j0) + "-" + id(i1, j1)), q = r();
    const rot = alongZ ? 0 : Q, off = R(-8, 8);
    const px = alongZ ? x : x + off, pz = alongZ ? z + off : z;
    if (inTree) {
      if (q < 0.26) put("tunnel", px, pz, rot);
      else if (q < 0.36) put("arch", px, pz, rot);
      else if (q > 0.92) { const s = r() < 0.5 ? 2.2 : -2.2; put("neonwall", px + (alongZ ? s : 0), pz + (alongZ ? 0 : s), rot); } // half-closed
    } else if (q < 0.5) put("block", px, pz, rot);
    else if (q < 0.68) put("tunnel", px, pz, rot);
  };
  for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) {
    if (i + 1 < M) street(i, j, i + 1, j);
    if (j + 1 < M) street(i, j, i, j + 1);
  }

  // ---- blocks
  const open: Pt[] = []; // open plazas: enemy camps
  const goals: Pt[] = [];
  let mazes = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const cx = centre(i), cz = centre(j), t = r();
    if (t < 0.3) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) put("highrise", cx + sx * 11, cz + sz * 11, 0);
    } else if (t < 0.45) {
      // two slabs with an alley to cut through
      const rot = r() < 0.5 ? 0 : Q;
      for (const s of [-1, 1]) put("slab", cx + (rot ? s * 12.75 : 0), cz + (rot ? 0 : s * 12.75), rot);
    } else if (t < 0.53) {
      // three towers around a courtyard
      const skip = Math.floor(r() * 4);
      let n = 0;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        if (n++ === skip) put("pylon", cx + sx * 4, cz + sz * 4);
        else put("highrise", cx + sx * 11, cz + sz * 11, 0);
      }
    } else if (t < 0.71) {
      // forest of needles to weave through
      for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
        if (r() < 0.14) continue;
        put("needle", cx - 16.5 + a * 11 + R(-1, 1), cz - 16.5 + b * 11 + R(-1, 1), 0);
      }
    } else if (t < 0.77 && mazes < 4) {
      // neon-walled maze, 4x4 cells, a goal inside
      mazes++;
      const C = 11, G = 4, o = -B;
      const wall = new Set<string>();
      for (let a = 0; a < G; a++) for (let b = 0; b <= G; b++) { wall.add(`h${a},${b}`); wall.add(`v${b},${a}`); }
      const vis = new Set<string>(["0,0"]), st: [number, number][] = [[0, 0]];
      while (st.length) {
        const [a, b] = st[st.length - 1];
        const nb = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]).map(([da, db]): [number, number] => [a + da, b + db])
          .filter(([p, q]) => p >= 0 && q >= 0 && p < G && q < G && !vis.has(p + "," + q));
        if (!nb.length) { st.pop(); continue; }
        const [p, q] = nb[Math.floor(r() * nb.length)];
        vis.add(p + "," + q);
        wall.delete(p !== a ? `v${Math.max(a, p)},${b}` : `h${a},${Math.max(b, q)}`);
        st.push([p, q]);
      }
      // one way in on every side
      wall.delete(`h${Math.floor(r() * G)},0`); wall.delete(`h${Math.floor(r() * G)},${G}`);
      wall.delete(`v0,${Math.floor(r() * G)}`); wall.delete(`v${G},${Math.floor(r() * G)}`);
      for (const w of wall) {
        const [a, b] = w.slice(1).split(",").map(Number);
        if (w[0] === "h") put("neonwall", cx + o + (a + 0.5) * C, cz + o + b * C, 0);
        else put("neonwall", cx + o + a * C, cz + o + (b + 0.5) * C, Q);
      }
      const g = { x: Math.round(cx + C / 2), z: Math.round(cz - C / 2) };
      goals.push(g);
      placed.push({ x: g.x, z: g.z, rad: 6 });
    } else if (t < 0.9) {
      // plaza: open ground around a monument
      open.push({ x: cx, z: cz });
      put(r() < 0.6 ? "beacon" : "ziggurat", cx, cz, r() < 0.5 ? 0 : Math.PI / 4);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) if (r() < 0.7) put("pylon", cx + sx * 19, cz + sz * 19);
    } else {
      // empty square ringed with lights
      open.push({ x: cx, z: cz });
      for (let k = 0; k < 8; k++) if (r() < 0.8) put("pylon", cx + Math.sin((k / 8) * TAU) * 17, cz + Math.cos((k / 8) * TAU) * 17);
      if (r() < 0.5) put("obelisk", cx + R(-6, 6), cz + R(-6, 6));
    }
  }

  const ok = (x: number, z: number, clear: number, minSpawn: number) =>
    Math.hypot(x - spawn.x, z - spawn.z) >= minSpawn && !placed.some((p) => Math.hypot(x - p.x, z - p.z) < p.rad + clear);
  const scatter = (out: Pt[], n: number, clear: number, minSpawn: number, minApart: number, maxSpawn = 1e9): Pt[] => {
    for (let tries = 0; out.length < n && tries < 9000; tries++) {
      const x = (r() * 2 - 1) * (half - 12), z = (r() * 2 - 1) * (half - 12);
      if (!ok(x, z, clear, minSpawn) || Math.hypot(x - spawn.x, z - spawn.z) > maxSpawn) continue;
      if (out.some((p) => Math.hypot(x - p.x, z - p.z) < minApart)) continue;
      const pt = { x: Math.round(x), z: Math.round(z) };
      out.push(pt);
      placed.push({ x: pt.x, z: pt.z, rad: clear });
    }
    return out;
  };
  // (the distances shrink with the sector, and are the old ones at full size)
  goals.length = Math.min(goals.length, want.goals);
  scatter(goals, want.goals, 6, Math.min(90, half * 0.45), Math.min(95, half * 0.5));
  const pads = scatter([], want.pads, 6.5, Math.min(45, half * 0.3), Math.min(70, half * 0.4));
  // enemies camp in the plazas first, then wherever there is room
  const enemies: Pt[] = [];
  for (const c of open.sort(() => r() - 0.5)) {
    if (enemies.length >= Math.min(12, want.enemies)) break;
    for (let k = 0; k < 2; k++) for (let tries = 0; tries < 14; tries++) {
      const x = c.x + R(-17, 17), z = c.z + R(-17, 17);
      if (!ok(x, z, 4, Math.min(70, half * 0.5))) continue;
      enemies.push({ x: Math.round(x), z: Math.round(z) });
      placed.push({ x, z, rad: 5 });
      break;
    }
  }
  scatter(enemies, want.enemies, 5, Math.min(85, half * 0.55), Math.min(40, half * 0.3));
  enemies.length = Math.min(enemies.length, want.enemies);
  return { name: size?.name ?? `Sector ${seed}`, seed, half, spawn, obstacles, goals, pads, enemies };
}

/**
 * City level n, from 1: the reward for a good run at the questions. It starts
 * as a few blocks with two goals and grows by turns in size and in what is in
 * it, up to the full sector.
 */
export function cityLevel(n: number): Level {
  n = Math.max(1, Math.floor(n) || 1);
  const blocks = Math.min(9, 3 + Math.floor((n - 1) / 2));
  return generateLevel(7000 + n * 131, {
    blocks, goals: Math.min(8, 2 + Math.floor(n / 2)), enemies: Math.min(14, 1 + n),
    pads: Math.max(2, Math.min(14, Math.round((blocks * blocks) / 6))), name: `City ${n}`,
  });
}

/** Throws on anything that is not a usable level (imported JSON, peers). */
export function validateLevel(o: any): Level {
  const num = (v: any) => typeof v === "number" && isFinite(v);
  const pts = (a: any, max: number): Pt[] => {
    if (!Array.isArray(a) || a.length > max) throw new Error("bad point list");
    return a.map((p: any) => {
      if (!p || !num(p.x) || !num(p.z)) throw new Error("bad point");
      return { x: p.x, z: p.z };
    });
  };
  if (!o || typeof o !== "object") throw new Error("not a level");
  if (!num(o.half) || o.half < 40 || o.half > 600) throw new Error("bad size");
  if (!Array.isArray(o.obstacles) || o.obstacles.length > 1500) throw new Error("bad obstacles");
  const obstacles: ObstacleSpec[] = o.obstacles.map((s: any) => {
    if (!s || !([...OBSTACLE_KINDS, ...CLASSIC_KINDS] as string[]).includes(s.k) || !num(s.x) || !num(s.z)) throw new Error("bad obstacle");
    return { k: s.k, x: s.x, z: s.z, r: num(s.r) ? s.r : 0, s: num(s.s) ? Math.min(4, Math.max(0.3, s.s)) : 1, v: num(s.v) ? Math.floor(s.v) : 0 };
  });
  const goals = pts(o.goals, 30);
  if (goals.length < 1) throw new Error("a level needs at least one goal");
  const spawn = pts([o.spawn], 1)[0];
  const extra: Pick<Level, "classic" | "tiles"> = {};
  if (Number.isInteger(o.classic) && o.classic >= 1 && o.classic <= 999) {
    extra.classic = o.classic;
    if (!Array.isArray(o.tiles) || o.tiles.length > 200) throw new Error("bad tiles");
    extra.tiles = o.tiles.map((t: any) => {
      if (!t || !TILE_KINDS.includes(t.k) || !num(t.x) || !num(t.z)) throw new Error("bad tile");
      return { k: t.k, x: t.x, z: t.z, r: num(t.r) ? t.r : 0 };
    });
  }
  return {
    name: String(o.name ?? "Custom").slice(0, 40),
    seed: num(o.seed) ? o.seed : 0,
    half: o.half, spawn, obstacles, goals,
    pads: pts(o.pads ?? [], 60),
    enemies: pts(o.enemies ?? [], 40),
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Built world: meshes + world-space colliders
// ---------------------------------------------------------------------------

export interface WorldObstacle { spec: ObstacleSpec; built: BuiltObstacle }

export interface World {
  level: Level;
  obstacles: WorldObstacle[];
  colliders: Collider[];
}

const cache = new Map<string, BuiltObstacle>();
export function built(k: ObstacleKind, v: number): BuiltObstacle {
  const key = k + ":" + v;
  let b = cache.get(key);
  if (!b) {
    if (cache.size > 3000) cache.clear();
    cache.set(key, (b = buildObstacle(k, v)));
  }
  return b;
}

export function buildWorld(level: Level): World {
  const obstacles: WorldObstacle[] = [];
  const colliders: Collider[] = [];
  for (const spec of level.obstacles) {
    const b = built(spec.k, spec.v);
    obstacles.push({ spec, built: b });
    const c = Math.cos(spec.r), s = Math.sin(spec.r);
    for (const col of b.colliders) {
      const x = spec.x + (col.x * c + col.z * s) * spec.s;
      const z = spec.z + (-col.x * s + col.z * c) * spec.s;
      if (col.t === "c") colliders.push({ t: "c", x, z, r: col.r * spec.s, low: col.low });
      else colliders.push({ t: "b", x, z, hw: col.hw * spec.s, hd: col.hd * spec.s, rot: col.rot + spec.r, low: col.low, rail: col.rail });
    }
  }
  return { level, obstacles, colliders };
}

/**
 * Push a circle out of every collider and the arena edge. Returns the
 * corrected position and the last contact normal (nx, nz), or null normal
 * when nothing was touched. A craft in the air clears the rails.
 */
export function resolveCircle(w: World, x: number, z: number, rad: number, air = false): { x: number; z: number; nx: number; nz: number; hit: boolean } {
  let nx = 0, nz = 0, hit = false;
  for (const c of w.colliders) {
    if (c.t === "c") {
      const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), min = rad + c.r;
      if (d < min) {
        const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0;
        x = c.x + ux * min; z = c.z + uz * min; nx = ux; nz = uz; hit = true;
      }
    } else {
      if (air && c.rail) continue;
      const far = rad + c.hw + c.hd;
      if (Math.abs(x - c.x) > far || Math.abs(z - c.z) > far) continue;
      const cs = Math.cos(c.rot), sn = Math.sin(c.rot);
      const dx = x - c.x, dz = z - c.z;
      // into box-local space (inverse of the rotY used for meshes)
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      const qx = Math.max(-c.hw, Math.min(c.hw, lx)), qz = Math.max(-c.hd, Math.min(c.hd, lz));
      let ex = lx - qx, ez = lz - qz;
      const d = Math.hypot(ex, ez);
      let px: number, pz: number;
      if (d > 1e-5) {
        if (d >= rad) continue;
        ex /= d; ez /= d;
        px = qx + ex * rad; pz = qz + ez * rad;
      } else {
        // centre is inside the box: exit through the nearest face
        const ox = c.hw - Math.abs(lx), oz = c.hd - Math.abs(lz);
        if (ox < oz) { ex = Math.sign(lx) || 1; ez = 0; px = ex * (c.hw + rad); pz = lz; }
        else { ex = 0; ez = Math.sign(lz) || 1; px = lx; pz = ez * (c.hd + rad); }
      }
      x = c.x + px * cs + pz * sn; z = c.z - px * sn + pz * cs;
      nx = ex * cs + ez * sn; nz = -ex * sn + ez * cs; hit = true;
    }
  }
  const lim = w.level.half - rad;
  if (x > lim) { x = lim; nx = -1; nz = 0; hit = true; }
  if (x < -lim) { x = -lim; nx = 1; nz = 0; hit = true; }
  if (z > lim) { z = lim; nx = 0; nz = -1; hit = true; }
  if (z < -lim) { z = -lim; nx = 0; nz = 1; hit = true; }
  return { x, z, nx, nz, hit };
}

function touches(c: Collider, x: number, z: number, rad: number): boolean {
  if (c.t === "c") return Math.hypot(x - c.x, z - c.z) < c.r + rad;
  const dx = x - c.x, dz = z - c.z;
  if (Math.abs(dx) > c.hw + c.hd + rad || Math.abs(dz) > c.hw + c.hd + rad) return false;
  const cs = Math.cos(c.rot), sn = Math.sin(c.rot);
  const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
  return Math.abs(lx) < c.hw + rad && Math.abs(lz) < c.hd + rad;
}

/**
 * Is the point (with a small radius) inside any collider or outside the
 * arena? With tallOnly, things the camera can see over do not count; with
 * overRails, neither do rails.
 */
export function blocked(w: World, x: number, z: number, rad = 0.4, tallOnly = false, overRails = false): boolean {
  if (Math.abs(x) > w.level.half || Math.abs(z) > w.level.half) return true;
  for (const c of w.colliders) if (!(tallOnly && c.low) && !(overRails && c.t === "b" && c.rail) && touches(c, x, z, rad)) return true;
  return false;
}

/** Coarse line-of-sight test by sampling the segment. */
export function clearLine(w: World, x0: number, z0: number, x1: number, z1: number): boolean {
  const d = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(d / 2.5));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (blocked(w, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 0.2, false, true)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Navigation grid: lets the enemies find their way through the maze
// ---------------------------------------------------------------------------

export interface Nav { n: number; cell: number; half: number; free: Uint8Array }
export const NAV_FAR = 65535;

/** Grid of cells a craft can occupy (colliders rasterised with clearance). */
export function buildNav(w: World, cell = 3, rad = 2.0): Nav {
  const half = w.level.half, n = Math.ceil((2 * half) / cell), free = new Uint8Array(n * n).fill(1);
  const at = (i: number) => -half + (i + 0.5) * cell;
  for (const c of w.colliders) {
    const ext = (c.t === "c" ? c.r : Math.hypot(c.hw, c.hd)) + rad;
    const i0 = Math.max(0, Math.floor((c.x - ext + half) / cell)), i1 = Math.min(n - 1, Math.floor((c.x + ext + half) / cell));
    const j0 = Math.max(0, Math.floor((c.z - ext + half) / cell)), j1 = Math.min(n - 1, Math.floor((c.z + ext + half) / cell));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (free[i * n + j] && touches(c, at(i), at(j), rad)) free[i * n + j] = 0;
  }
  return { n, cell, half, free };
}

const navI = (nav: Nav, v: number) => Math.max(0, Math.min(nav.n - 1, Math.floor((v + nav.half) / nav.cell)));
const navPos = (nav: Nav, i: number) => -nav.half + (i + 0.5) * nav.cell;

/** Index of the free cell at (x, z), or the nearest free one within two rings; -1 if none. */
export function navCell(nav: Nav, x: number, z: number): number {
  const ci = navI(nav, x), cj = navI(nav, z), n = nav.n;
  if (nav.free[ci * n + cj]) return ci * n + cj;
  let best = -1, bd = 1e9;
  for (let i = Math.max(0, ci - 2); i <= Math.min(n - 1, ci + 2); i++) for (let j = Math.max(0, cj - 2); j <= Math.min(n - 1, cj + 2); j++) {
    if (!nav.free[i * n + j]) continue;
    const d = Math.hypot(navPos(nav, i) - x, navPos(nav, j) - z);
    if (d < bd) { bd = d; best = i * n + j; }
  }
  return best;
}

/** Travel distance (in cells) from every cell to (x, z). */
export function navField(nav: Nav, x: number, z: number, out?: Uint16Array): Uint16Array {
  const n = nav.n, f = out ?? new Uint16Array(n * n);
  f.fill(NAV_FAR);
  const start = navCell(nav, x, z);
  if (start < 0) return f;
  const q = new Int32Array(n * n);
  let head = 0, tail = 0;
  q[tail++] = start; f[start] = 0;
  while (head < tail) {
    const c = q[head++], d = f[c] + 1, i = (c / n) | 0, j = c - i * n;
    if (i > 0 && nav.free[c - n] && f[c - n] === NAV_FAR) { f[c - n] = d; q[tail++] = c - n; }
    if (i < n - 1 && nav.free[c + n] && f[c + n] === NAV_FAR) { f[c + n] = d; q[tail++] = c + n; }
    if (j > 0 && nav.free[c - 1] && f[c - 1] === NAV_FAR) { f[c - 1] = d; q[tail++] = c - 1; }
    if (j < n - 1 && nav.free[c + 1] && f[c + 1] === NAV_FAR) { f[c + 1] = d; q[tail++] = c + 1; }
  }
  return f;
}

/** Distance (cells) from (x, z) to the field's origin; NAV_FAR when unreachable. */
export function navDist(nav: Nav, f: Uint16Array, x: number, z: number): number {
  const c = navCell(nav, x, z);
  return c < 0 ? NAV_FAR : f[c];
}

function navLine(nav: Nav, x0: number, z0: number, x1: number, z1: number): boolean {
  const d = Math.hypot(x1 - x0, z1 - z0), k = Math.max(1, Math.ceil(d / (nav.cell * 0.5)));
  for (let s = 1; s < k; s++) {
    const t = s / k;
    if (!nav.free[navI(nav, x0 + (x1 - x0) * t) * nav.n + navI(nav, z0 + (z1 - z0) * t)]) return false;
  }
  return true;
}

/**
 * Where to steer from (x, z) to follow the field downhill: the farthest
 * point along the path that can still be reached in a straight line.
 */
export function navSteer(nav: Nav, f: Uint16Array, x: number, z: number): Pt | null {
  let c = navCell(nav, x, z);
  if (c < 0 || f[c] === NAV_FAR) return null;
  const n = nav.n;
  let best: Pt | null = null;
  for (let step = 0; step < 9 && f[c] > 0; step++) {
    let nx = c, nd = f[c];
    const i = (c / n) | 0, j = c - i * n;
    if (i > 0 && f[c - n] < nd) { nd = f[c - n]; nx = c - n; }
    if (i < n - 1 && f[c + n] < nd) { nd = f[c + n]; nx = c + n; }
    if (j > 0 && f[c - 1] < nd) { nd = f[c - 1]; nx = c - 1; }
    if (j < n - 1 && f[c + 1] < nd) { nd = f[c + 1]; nx = c + 1; }
    if (nx === c) break;
    c = nx;
    const p = { x: navPos(nav, (c / n) | 0), z: navPos(nav, c % n) };
    if (step > 0 && !navLine(nav, x, z, p.x, p.z)) break;
    best = p;
  }
  return best;
}
