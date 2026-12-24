// Classic mode: a slower, more deliberate game on small open arenas, in the
// manner of early-90s tank arenas. Everything that sets its pace is here:
// vehicles, robots, tiles, colours, and how the levels follow one another.
//
// Distances were scaled so that a craft is the same size as in the city
// levels; TICK is the 18.2 Hz beat all the old rates were expressed in.

import { ARENAS } from "./arenas.js";
import { TAU, Vec3, rng } from "./math.js";
import type { ClassicKind } from "./mesh.js";
import { Level, ObstacleSpec, Pt, Tile, World, blocked, buildNav, buildWorld, navDist, navField, NAV_FAR } from "./level.js";
import { NO_MOON, Sky } from "./sky.js";

export const TICK = 1 / 18.2;
/** World units per old unit. */
export const UNIT = 0.13;
const perTick = (u: number) => (u * UNIT) / TICK;

export const CLASSIC_HALF = 1024 * UNIT;
export const TURN_RATE = ((2 / 256) * TAU) / TICK;
export const FIRE_EVERY = 5 * TICK;
export const SHOT_SPEED = perTick(32), SHOT_LIFE = 18 * TICK;
export const REPAIR_EVERY = 540 * TICK;
/** Jumping and hyperspace share one energy cell. */
export const ENERGY = 6400, ENERGY_RATE = 11 / TICK, JUMP_COST = 1600;
export const JUMP_TIME = 24 * TICK, JUMP_HEIGHT = 78 * UNIT;
export const TILE_HALF = 32 * UNIT;
export const PUSH_SPEED = perTick(18);
export const MUD_FACTOR = 0.75;
export const ACID_EVERY = 0.5;
export const GATE_RADIUS = 3;
/** Half-size of the recharge squares, and how many are out at once. */
export const RECHARGE_HALF = 2.7, RECHARGES = 6;

// ---- vehicles

export interface Vehicle { name: string; speed: number; shields: number; ammo: number }
export const VEHICLES: Vehicle[] = [
  { name: "Balanced", speed: 5, shields: 6, ammo: 4 },
  { name: "Speedy", speed: 8, shields: 4, ammo: 3 },
  { name: "Strong", speed: 3, shields: 8, ammo: 4 },
  { name: "Custom", speed: 8, shields: 4, ammo: 3 },
];
export const VEHICLE_POINTS = 15;
export const VEHICLE_MAX = { speed: 10, shields: 10, ammo: 5 };
export const ROUNDS_PER_AMMO = 10;
export const vehicleSpeed = (v: Vehicle) => perTick(Math.max(2, Math.floor((v.speed * 8) / 5)));

// ---- robots

export interface RobotRules {
  count: number; mean: number;
  /** by kind: [regular, mean] */
  hits: [number, number]; returns: [number, number]; speed: [number, number];
  /** seconds between shots at a distance */
  reload: (mean: boolean, dist: number) => number;
}

export function robotRules(n: number): RobotRules {
  const l = n - 1, i = Math.floor;
  const mean = Math.min(8, i((l + 4) / 9));
  const armor = l < 5 ? 0 : l <= 8 ? 1 : i((l + 1) / 5);
  return {
    count: Math.min(i((l + 2) / 4) + 2, 8), mean: l >= 5 ? mean : 0,
    hits: [Math.min(4, armor + 1), Math.min(5, armor + 2)],
    returns: [i(l / 5) + 1, mean + i(Math.max(0, (l - 6) % 9) / 3)],
    speed: [perTick(4 + i(l / 8)), perTick(7 + i(l / 8))],
    reload: (m, d) => {
      const u = d / UNIT;
      return TICK * Math.max(4, m ? Math.max(u / 16 - l / 2, 12 - l / 8) : Math.max(u / 8 - l / 2, 16 - l / 8));
    },
  };
}
export const ROBOT_TURN = ((6 / 256) * TAU) / TICK;
export const ROBOT_BACKOFF = 64 * UNIT, ROBOT_HOLD = 96 * UNIT, ROBOT_BACK_SPEED = perTick(10);

// ---- colours: three levels to a colour, thirty to a round

const rgb = (r: number, g: number, b: number): Vec3 => [r / 255, g / 255, b / 255];
const GLOWS: Vec3[] = [
  rgb(247, 0, 247), rgb(131, 0, 58), rgb(67, 67, 133), rgb(0, 88, 0), rgb(137, 255, 137),
  rgb(39, 0, 60), rgb(0, 127, 0), rgb(0, 0, 177), rgb(0, 239, 255), rgb(255, 209, 0),
];
export const colourGroup = (n: number) => Math.floor((n - 1) / 3) % GLOWS.length;
/** Scale a dark colour up until it reads as light. */
const lift = (c: Vec3, to: number): Vec3 => { const k = Math.max(1, to / Math.max(...c)); return [c[0] * k, c[1] * k, c[2] * k]; };

/** Black above, black below, and one band of colour along the horizon. */
export function classicSky(n: number): Sky {
  const g = lift(GLOWS[colourGroup(n)], 0.62), k = 1 - ((n - 1) % 3) * 0.08;
  const hz: Vec3 = [g[0] * k * 0.8, g[1] * k * 0.8, g[2] * k * 0.8], z: Vec3 = [0, 0, 0];
  return {
    hz, mg: z, ind: z, top: z, sunA: z, sunB: z, glow: z, sunEl: 0.35, moonEl: NO_MOON, stars: 0, day: 0, band: 0.17,
    light: [0.55 + hz[0] * 0.4, 0.55 + hz[1] * 0.4, 0.55 + hz[2] * 0.4], amb: [0.3, 0.3, 0.34], fog: [hz[0] * 0.12, hz[1] * 0.12, hz[2] * 0.12],
  };
}

// ---- levels

const KIND: [keyof typeof ARENAS[number], ClassicKind][] = [["c", "cbox"], ["p", "cpyramid"], ["b", "cbunker"], ["w", "cwall"], ["m", "cmill"], ["o", "ccolumn"], ["f", "crail"]];
const TILE: [keyof typeof ARENAS[number], Tile["k"]][] = [["G", "gate"], ["P", "push"], ["A", "acid"], ["M", "mud"]];

const onTile = (l: Level, x: number, z: number, pad: number) =>
  (l.tiles ?? []).some((t) => Math.abs(t.x - x) < TILE_HALF + pad && Math.abs(t.z - z) < TILE_HALF + pad);

/**
 * A clear spot for recharge i after it has been used n times. Everyone in the
 * room works out the same answer, so only the count needs to be shared.
 */
export function rechargeSpot(w: World, i: number, n: number): Pt {
  const r = rng((w.level.seed * 7919 + i * 104729 + n * 1299709) >>> 0), h = w.level.half - 8;
  let p = { x: 0, z: 0 };
  for (let k = 0; k < 60; k++) {
    p = { x: Math.round((r() * 2 - 1) * h), z: Math.round((r() * 2 - 1) * h) };
    if (!blocked(w, p.x, p.z, 4.5) && !onTile(w.level, p.x, p.z, 4) && !w.level.goals.some((g) => Math.hypot(g.x - p.x, g.z - p.z) < 9)) break;
  }
  return p;
}

/** A clear spot at least `away` from every one of `from`. */
export function openSpot(w: World, r: () => number, from: Pt[], away: number): Pt {
  const h = w.level.half - 10;
  for (let k = 0; k < 400; k++) {
    const p = { x: Math.round((r() * 2 - 1) * h), z: Math.round((r() * 2 - 1) * h) }, far = away * (1 - k / 400);
    if (!blocked(w, p.x, p.z, 4) && !onTile(w.level, p.x, p.z, 3) && from.every((q) => Math.hypot(q.x - p.x, q.z - p.z) >= far)) return p;
  }
  return { x: 0, z: 0 };
}

export const LAST_CLASSIC = 999;

/**
 * What a run of guesses earns: an empty arena, one flag two seconds' drive
 * straight ahead, and one robot.
 */
export function guessLevel(): Level {
  const reach = Math.round(vehicleSpeed(VEHICLES[0]) * 2);
  // (a lone pilot starts five to the right of the spawn point)
  return { name: "Short hop", seed: 0, half: 70, spawn: { x: 5, z: -40 }, obstacles: [], goals: [{ x: 0, z: -40 + reach }], pads: [], enemies: [{ x: 16, z: 48 }], classic: 1, tiles: [] };
}

/** Classic level n, from 1. The arenas repeat; the robots keep getting worse. */
export function classicLevel(n: number): Level {
  n = Math.max(1, Math.min(LAST_CLASSIC, Math.floor(n) || 1));
  const a = ARENAS[(n - 1) % ARENAS.length], r = rng(n * 65537 + 11), rad = (d: number) => (d * TAU) / 360;
  const obstacles: ObstacleSpec[] = [], tiles: Tile[] = [];
  for (const [key, k] of KIND) { const v = a[key] ?? []; for (let i = 0; i < v.length; i += 3) obstacles.push({ k, x: v[i], z: v[i + 1], r: +rad(v[i + 2]).toFixed(4), s: 1, v: colourGroup(n) }); }
  for (const [key, k] of TILE) { const v = a[key] ?? []; for (let i = 0; i < v.length; i += 3) tiles.push({ k, x: v[i], z: v[i + 1], r: +rad(v[i + 2]).toFixed(4) }); }
  const level: Level = { name: `Classic ${n}`, seed: n, half: CLASSIC_HALF, spawn: { x: 0, z: 0 }, obstacles, goals: [], pads: [], enemies: [], classic: n, tiles };
  const w = buildWorld(level);

  // start by the near edge, looking into the arena
  let bd = 1e9;
  for (let x = -100; x <= 100; x += 10) for (let z = -115; z <= -60; z += 5) {
    if (blocked(w, x, z, 6) || onTile(level, x, z, 5) || blocked(w, x, z + 9, 4)) continue;
    const d = Math.hypot(x - 55, z + 90);
    if (d < bd) { bd = d; level.spawn = { x, z }; }
  }
  // flags: fixed where the arena has its own, scattered elsewhere
  const want = Math.min(Math.floor((n - 1) / 2) + 3, 6);
  for (let i = 0; a.F && i < a.F.length && level.goals.length < want; i += 2) level.goals.push({ x: a.F[i], z: a.F[i + 1] });
  const nav = buildNav(w), reach = navField(nav, level.spawn.x, level.spawn.z);
  for (let tries = 0; level.goals.length < want && tries < 200; tries++) {
    const p = openSpot(w, r, [level.spawn, ...level.goals], 60);
    if (navDist(nav, reach, p.x, p.z) !== NAV_FAR) level.goals.push(p);
  }
  for (let i = 0; i < RECHARGES; i++) level.pads.push(rechargeSpot(w, i, 0));
  for (let i = 0; i < robotRules(n).count; i++) level.enemies.push(openSpot(w, r, [level.spawn, level.spawn, ...level.enemies], 75));
  return level;
}
