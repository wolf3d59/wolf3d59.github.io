// Low-poly mesh building: flat-shaded polygons plus an outline edge list
// (the edges are what the wireframe mode draws).

import { Mat4, Vec3, cross, norm, sub, rng, TAU, model } from "./math.js";

export const TRI_STRIDE = 10; // pos3 normal3 rgb3 emissive1
export const LIN_STRIDE = 10; // a3 b3 rgb3 flag1  (flag 1 = also drawn in solid mode)

export class Mesh {
  tri: number[] = [];
  lin: number[] = [];
  /** Interior point of the solid being built; face normals point away from it. */
  center: Vec3 = [0, 0, 0];
  private seen = new Set<string>();

  /** Convex polygon (fan triangulated), flat normal, outlined. */
  poly(pts: Vec3[], col: Vec3, emis = 0, outline = true, lineCol?: Vec3): this {
    let n = norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
    const c = this.center;
    const mid: Vec3 = [0, 0, 0];
    for (const p of pts) { mid[0] += p[0] / pts.length; mid[1] += p[1] / pts.length; mid[2] += p[2] / pts.length; }
    if (n[0] * (mid[0] - c[0]) + n[1] * (mid[1] - c[1]) + n[2] * (mid[2] - c[2]) < 0) n = [-n[0], -n[1], -n[2]];
    for (let i = 1; i < pts.length - 1; i++) {
      for (const p of [pts[0], pts[i], pts[i + 1]]) {
        this.tri.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], emis);
      }
    }
    if (outline) {
      const lc = lineCol ?? brighten(col);
      for (let i = 0; i < pts.length; i++) this.line(pts[i], pts[(i + 1) % pts.length], lc);
    }
    return this;
  }

  /** Convex polygon with a colour and glow per corner; no outline. */
  grad(pts: Vec3[], cols: Vec3[], emis: number[]): this {
    const at = this.tri.length;
    this.poly(pts, cols[0], 0, false);
    let o = at;
    for (let i = 1; i < pts.length - 1; i++) for (const k of [0, i, i + 1]) {
      this.tri[o + 6] = cols[k][0]; this.tri[o + 7] = cols[k][1]; this.tri[o + 8] = cols[k][2]; this.tri[o + 9] = emis[k];
      o += TRI_STRIDE;
    }
    return this;
  }

  line(a: Vec3, b: Vec3, col: Vec3, flag = 0): this {
    const k = (p: Vec3) => `${Math.round(p[0] * 50)},${Math.round(p[1] * 50)},${Math.round(p[2] * 50)}`;
    const ka = k(a), kb = k(b);
    const key = ka < kb ? ka + "|" + kb : kb + "|" + ka;
    if (this.seen.has(key)) return this;
    this.seen.add(key);
    this.lin.push(a[0], a[1], a[2], b[0], b[1], b[2], col[0], col[1], col[2], flag);
    return this;
  }

  /** Append another mesh transformed by m. */
  append(o: Mesh, m: Mat4): this {
    const t = o.tri;
    for (let i = 0; i < t.length; i += TRI_STRIDE) {
      const x = t[i], y = t[i + 1], z = t[i + 2], nx = t[i + 3], ny = t[i + 4], nz = t[i + 5];
      let wx = m[0] * nx + m[4] * ny + m[8] * nz;
      let wy = m[1] * nx + m[5] * ny + m[9] * nz;
      let wz = m[2] * nx + m[6] * ny + m[10] * nz;
      const l = Math.hypot(wx, wy, wz) || 1;
      wx /= l; wy /= l; wz /= l;
      this.tri.push(
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
        wx, wy, wz, t[i + 6], t[i + 7], t[i + 8], t[i + 9],
      );
    }
    const s = o.lin;
    for (let i = 0; i < s.length; i += LIN_STRIDE) {
      for (let j = 0; j < 6; j += 3) {
        const x = s[i + j], y = s[i + j + 1], z = s[i + j + 2];
        this.lin.push(
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        );
      }
      this.lin.push(s[i + 6], s[i + 7], s[i + 8], s[i + 9]);
    }
    return this;
  }

  /** Axis-aligned box sitting with its base at y0. */
  box(cx: number, y0: number, cz: number, w: number, h: number, d: number, col: Vec3, emis = 0, rot = 0, lc?: Vec3): this {
    const hw = w / 2, hd = d / 2, c = Math.cos(rot), s = Math.sin(rot);
    const P = (x: number, y: number, z: number): Vec3 => [cx + x * c + z * s, y, cz - x * s + z * c];
    const y1 = y0 + h;
    const b = [P(-hw, y0, -hd), P(hw, y0, -hd), P(hw, y0, hd), P(-hw, y0, hd)];
    const t = [P(-hw, y1, -hd), P(hw, y1, -hd), P(hw, y1, hd), P(-hw, y1, hd)];
    this.center = [cx, y0 + h / 2, cz];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.poly([b[i], b[j], t[j], t[i]], col, emis, true, lc);
    }
    this.poly(t, col, emis, true, lc);
    if (y0 > 0.01) this.poly(b, col, emis, true, lc);
    return this;
  }

  /** n-gon prism / frustum / cone (r1 = 0) from y0 to y1. */
  prism(n: number, cx: number, cz: number, r0: number, r1: number, y0: number, y1: number, col: Vec3, emis = 0, a0 = 0, lc?: Vec3): this {
    this.center = [cx, (y0 + y1) / 2, cz];
    const bot: Vec3[] = [], top: Vec3[] = [];
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU;
      bot.push([cx + Math.sin(a) * r0, y0, cz + Math.cos(a) * r0]);
      top.push([cx + Math.sin(a) * r1, y1, cz + Math.cos(a) * r1]);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (r1 < 1e-3) this.poly([bot[i], bot[j], top[0]], col, emis, true, lc);
      else if (r0 < 1e-3) this.poly([bot[0], top[j], top[i]], col, emis, true, lc);
      else this.poly([bot[i], bot[j], top[j], top[i]], col, emis, true, lc);
    }
    if (r1 >= 1e-3) this.poly(top, col, emis, true, lc);
    if (y0 > 0.01 && r0 >= 1e-3) this.poly(bot, col, emis, true, lc);
    return this;
  }

  /** Octahedron with half-extents rx, ry, rz. */
  octa(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, col: Vec3, emis = 0): this {
    this.center = [cx, cy, cz];
    const X: Vec3[] = [[cx + rx, cy, cz], [cx - rx, cy, cz]];
    const Y: Vec3[] = [[cx, cy + ry, cz], [cx, cy - ry, cz]];
    const Z: Vec3[] = [[cx, cy, cz + rz], [cx, cy, cz - rz]];
    for (const x of X) for (const y of Y) for (const z of Z) this.poly([x, y, z], col, emis);
    return this;
  }
}

export function brighten(c: Vec3): Vec3 {
  const m = Math.max(c[0], c[1], c[2], 0.001);
  const k = 1 / m;
  return [Math.min(1, c[0] * k * 0.9 + 0.1), Math.min(1, c[1] * k * 0.9 + 0.1), Math.min(1, c[2] * k * 0.9 + 0.1)];
}

// ---------------------------------------------------------------------------
// The hero craft
// ---------------------------------------------------------------------------

export const TEALS: Vec3[] = [
  [0.08, 0.86, 0.8],
  [0.25, 0.75, 1.0],
  [0.2, 1.0, 0.6],
  [0.45, 0.9, 0.95],
  [0.1, 0.65, 0.75],
  [0.55, 1.0, 0.85],
];
export const ENEMY_RED: Vec3 = [1.0, 0.16, 0.12];

/**
 * Hovercraft, nose along +z. Bottom = trapezoid (nose) + rectangle; a sloped
 * trapezoid rises from the nose edge to the roof forming a wedge closed by two
 * triangles; flat roof; a trapezoid sloping/tapering down to a low thruster
 * panel; a trapezoid rising from the floor to meet it; side panels to match.
 */
export function shipMesh(body: Vec3, outline?: Vec3, engine: Vec3 = [1, 0.75, 0.35]): Mesh {
  const W = 1.265, NW = 0.66, H = 0.95, RW = 0.86, RT = 0.74, RB = 0.3; // 10% wider than v1, same height
  const ZN = 2.7, ZF = 0.7, ZR = -1.0, ZB = -2.5;
  const m = new Mesh();
  m.center = [0, 0.45, 0];
  const dark: Vec3 = [body[0] * 0.35, body[1] * 0.35, body[2] * 0.35];
  const mid: Vec3 = [body[0] * 0.75, body[1] * 0.75, body[2] * 0.75];
  const lc = outline ?? brighten(body);
  // floor: nose trapezoid + rectangle
  m.poly([[-NW, 0, ZN], [NW, 0, ZN], [W, 0, ZF], [-W, 0, ZF]], dark, 0, true, lc);
  m.poly([[-W, 0, ZF], [W, 0, ZF], [W, 0, ZR], [-W, 0, ZR]], dark, 0, true, lc);
  // wedge: sloped trapezoid + two triangles
  m.poly([[-NW, 0, ZN], [NW, 0, ZN], [W, H, ZF], [-W, H, ZF]], body, 0.3, true, lc);
  // black triangular cockpit lying on the wedge, point toward the nose
  {
    const on = (t: number, x: number): Vec3 => [x, H * t + 0.027, ZN + (ZF - ZN) * t + 0.013];
    const hw = (NW + (W - NW) * 0.6) * 0.5;
    m.poly([on(0.05, 0), on(0.6, hw), on(0.6, -hw)], [0.015, 0.015, 0.025], 0, true, lc);
  }
  m.poly([[NW, 0, ZN], [W, 0, ZF], [W, H, ZF]], mid, 0.22, true, lc);
  m.poly([[-NW, 0, ZN], [-W, 0, ZF], [-W, H, ZF]], mid, 0.22, true, lc);
  // roof
  m.poly([[-W, H, ZF], [W, H, ZF], [W, H, ZR], [-W, H, ZR]], body, 0.3, true, lc);
  // rear deck sloping down and tapering in
  m.poly([[-W, H, ZR], [W, H, ZR], [RW, RT, ZB], [-RW, RT, ZB]], body, 0.3, true, lc);
  // thruster panel
  m.poly([[-RW, RB, ZB], [RW, RB, ZB], [RW, RT, ZB], [-RW, RT, ZB]], dark, 0, true, lc);
  // underside rising to meet it
  m.poly([[-W, 0, ZR], [W, 0, ZR], [RW, RB, ZB], [-RW, RB, ZB]], dark, 0, true, lc);
  // side panels
  for (const s of [1, -1]) {
    m.poly([[s * W, 0, ZF], [s * W, H, ZF], [s * W, H, ZR], [s * W, 0, ZR]], mid, 0.22, true, lc);
    m.poly([[s * W, 0, ZR], [s * W, H, ZR], [s * RW, RT, ZB], [s * RW, RB, ZB]], mid, 0.22, true, lc);
  }
  // thruster nozzles (glow)
  const hot = engine;
  m.center = [0, 0.5, 0];
  for (const s of [1, -1]) {
    const x0 = s * 0.08, x1 = s * (RW - 0.06);
    m.poly([[x0, RB + 0.12, ZB - 0.02], [x1, RB + 0.12, ZB - 0.02], [x1, RT - 0.12, ZB - 0.02], [x0, RT - 0.12, ZB - 0.02]], hot, 1, true, hot);
  }
  // an explicit outline colour glows in solid mode too
  for (let i = 0; i < m.lin.length; i += LIN_STRIDE) m.lin[i + 9] = outline ? 1 : 0;
  return m;
}

/** Regular octahedron, one vertex pointing along +z. */
export function boltMesh(col: Vec3, r = 0.62): Mesh {
  return new Mesh().octa(0, 0, 0, r, r, r, col, 1);
}

// ---------------------------------------------------------------------------
// Obstacles
// ---------------------------------------------------------------------------

export type Collider =
  | { t: "c"; x: number; z: number; r: number; low?: boolean }
  | { t: "b"; x: number; z: number; hw: number; hd: number; rot: number; low?: boolean; rail?: boolean };
// "low" colliders are short enough for the chase camera to see over; a "rail" is
// lower still: shots pass over it and a jumping craft clears it.

// An abstract art-deco city: dark stepped masses, neon edges, bands of light.
export const OBSTACLE_KINDS = [
  "highrise", "slab", "block", "tunnel", "tower", "needle", "neonwall", "beacon", "pylon", "arch", "ziggurat", "obelisk",
] as const;
// Plain solids for the classic arenas; the variant picks their colour.
export const CLASSIC_KINDS = ["cbox", "cpyramid", "cbunker", "cwall", "cmill", "ccolumn", "crail"] as const;
export type ClassicKind = (typeof CLASSIC_KINDS)[number];
export type ObstacleKind = (typeof OBSTACLE_KINDS)[number] | ClassicKind;

export interface BuiltObstacle {
  mesh: Mesh;
  colliders: Collider[];
  /** Hovering, spinning part drawn every frame (local coords). */
  floater?: { mesh: Mesh; y: number; spin: number; /** a wheel facing local +z, this far out, instead of a turntable */ wheel?: number };
  /** Classic shapes: a showier stand-in for the solid view, with its two light colours. */
  solid?: { mesh: Mesh; floater?: BuiltObstacle["floater"]; a: Vec3; b: Vec3; /** height of the crown's glow, 0 = none */ crown: number };
  /** Rough footprint radius, for placement spacing. */
  radius: number;
}

const pick = <T,>(r: () => number, a: T[]): T => a[Math.floor(r() * a.length)];

const NEONS: Vec3[] = [[0.3, 0.75, 1.0], [1.0, 0.25, 0.8], [1.0, 0.5, 0.15], [0.62, 0.42, 1.0], [1.0, 0.9, 0.65], [0.2, 0.95, 0.9]];
const BODIES: Vec3[] = [[0.13, 0.12, 0.21], [0.17, 0.12, 0.19], [0.1, 0.14, 0.21], [0.18, 0.15, 0.23], [0.12, 0.11, 0.16]];

const rgb = (r: number, g: number, b: number): Vec3 => [r / 255, g / 255, b / 255];
const SOLIDS: Vec3[] = [
  rgb(255, 255, 0), rgb(0, 121, 255), rgb(219, 58, 121), rgb(136, 0, 215), rgb(0, 30, 255),
  rgb(216, 216, 0), rgb(0, 102, 255), rgb(219, 0, 101), rgb(136, 19, 136), rgb(0, 30, 255),
];
const solidColour = (group: number): Vec3 => SOLIDS[((group % SOLIDS.length) + SOLIDS.length) % SOLIDS.length];

/**
 * The old arena shapes at their old proportions, long side along local z, but
 * dressed like the city: near-black masses, neon edges in the level's colour,
 * bands of light and a lit crown. Decoration never leaves the collider's reach.
 */
function buildClassic(kind: ClassicKind, group: number): BuiltObstacle {
  const m = new Mesh(), neon = brighten(solidColour(group)), warm: Vec3 = [1, 0.86, 0.55];
  const body: Vec3 = [0.07 + neon[0] * 0.05, 0.065 + neon[1] * 0.05, 0.11 + neon[2] * 0.05];
  const edge: Vec3 = [neon[0] * 0.6 + 0.06, neon[1] * 0.6 + 0.06, neon[2] * 0.6 + 0.06], faint: Vec3 = [neon[0] * 0.35, neon[1] * 0.35, neon[2] * 0.35];
  const collide = (w: number, d: number, more: object = {}): Collider => ({ t: "b", x: 0, z: 0, hw: w / 2, hd: d / 2, rot: 0, ...more });
  /** always-lit square outline, just proud of the walls */
  const rim = (y: number, w: number, d: number, c: Vec3 = neon) => {
    const a = w / 2 + 0.05, b = d / 2 + 0.05, q: Vec3[] = [[-a, y, -b], [a, y, -b], [a, y, b], [-a, y, b]];
    for (let k = 0; k < 4; k++) m.line(q[k], q[(k + 1) % 4], c, 1);
  };
  /** upright pinstripes on the two faces across z (or x) */
  const stripes = (y0: number, y1: number, w: number, d: number, at: number[], alongX: boolean, c: Vec3 = faint) => {
    for (const f of at) for (const s of [-1, 1]) {
      const p = (y: number): Vec3 => alongX ? [f * w, y, s * (d / 2 + 0.05)] : [s * (w / 2 + 0.05), y, f * d];
      m.line(p(y0), p(y1), c, 1);
    }
  };
  let col: Collider[] = [], radius = 3, floater: BuiltObstacle["floater"];
  switch (kind) {
    case "cbox": {
      // a vault: a band of light round the waist, stepped roof, lit core
      m.box(0, 0, 0, 4.7, 3.9, 4.7, body, 0, 0, edge);
      m.box(0, 3.9, 0, 3.5, 0.55, 3.5, body, 0, 0, edge);
      m.box(0, 4.45, 0, 1.8, 0.25, 1.8, neon, 1, 0, neon);
      m.box(0, 2.5, 0, 4.78, 0.22, 4.78, neon, 0.9, 0, neon);
      rim(0.08, 4.7, 4.7, faint); rim(3.95, 4.7, 4.7);
      for (const x of [true, false]) stripes(0.1, 2.5, 4.7, 4.7, [-0.25, 0, 0.25], x);
      col = [collide(4.7, 4.7)]; radius = 3.4; break;
    }
    case "cpyramid": {
      // dark slopes, two contour lines, a glowing tip
      const H = 5.1, R = 4.7, a0 = Math.PI / 2, cut = 0.74;
      m.prism(3, 0, 0, R, R * (1 - cut), 0, H * cut, body, 0, a0, edge);
      m.prism(3, 0, 0, R * (1 - cut), 0, H * cut, H, neon, 0.9, a0, neon);
      for (const f of [0.02, 0.28, 0.51]) for (let k = 0; k < 3; k++) {
        const r = R * (1 - f) + 0.08, p = (n: number): Vec3 => [Math.sin(a0 + (n / 3) * TAU) * r, H * f + 0.03, Math.cos(a0 + (n / 3) * TAU) * r];
        m.line(p(k), p(k + 1), f < 0.1 ? neon : faint, 1);
      }
      col = [{ t: "c", x: 0, z: 0, r: 2.7 }]; radius = 4.7; break;
    }
    case "cbunker": {
      // gabled hall: lit slits in the walls, a ridge of light, a doorway at each end
      m.box(0, 0, 0, 6.5, 2.6, 6.5, body, 0, 0, edge);
      m.center = [0, 2.6, 0];
      const a: Vec3 = [0, 3.9, -3.25], b: Vec3 = [0, 3.9, 3.25], q = (x: number, z: number): Vec3 => [x * 3.25, 2.6, z * 3.25];
      m.poly([q(-1, -1), q(-1, 1), b, a], body, 0, true, edge); m.poly([q(1, -1), q(1, 1), b, a], body, 0, true, edge);
      m.poly([q(-1, -1), q(1, -1), a], body, 0, true, edge); m.poly([q(-1, 1), q(1, 1), b], body, 0, true, edge);
      m.box(0, 3.84, 0, 0.28, 0.16, 6.6, neon, 1, 0, neon);
      for (const z of [-1.9, 0, 1.9]) m.box(0, 1.55, z, 6.6, 0.3, 1.2, warm, 0.75, 0, warm);
      rim(2.62, 6.5, 6.5); rim(0.08, 6.5, 6.5, faint);
      for (const s of [-1, 1]) {
        const z = s * 3.31, d: Vec3[] = [[-0.9, 0.05, z], [-0.9, 1.7, z], [0.9, 1.7, z], [0.9, 0.05, z]];
        for (let k = 0; k < 3; k++) m.line(d[k], d[k + 1], neon, 1);
      }
      col = [collide(6.5, 6.5, { low: true })]; radius = 4.6; break;
    }
    case "cwall": {
      // a dark slab with a neon coping and slim uprights
      m.box(0, 0, 0, 0.5, 3.65, 9.1, body, 0, 0, edge);
      m.box(0, 3.65, 0, 0.56, 0.25, 9.1, neon, 1, 0, neon);
      stripes(0.1, 3.6, 0.5, 9.1, [-0.375, -0.25, -0.125, 0, 0.125, 0.25, 0.375], false);
      for (const s of [-1, 1]) { m.line([s * 0.3, 0.9, -4.5], [s * 0.3, 0.9, 4.5], neon, 1); m.box(0, 0, s * 4.4, 0.7, 3.9, 0.3, body, 0, 0, edge); }
      col = [collide(0.5, 9.1)]; radius = 4.6; break;
    }
    case "ccolumn": {
      // banded shaft under a lantern
      const a0 = Math.PI / 8;
      m.prism(8, 0, 0, 1.4, 1.4, 0, 0.5, body, 0, a0, edge);
      m.prism(8, 0, 0, 1.15, 1.15, 0.5, 5.3, body, 0, a0, faint);
      for (const y of [1.6, 3.7]) m.prism(8, 0, 0, 1.24, 1.24, y, y + 0.2, neon, 0.9, a0, neon);
      m.prism(8, 0, 0, 0.8, 0.8, 5.3, 6.0, warm, 0.9, a0, warm);
      m.prism(8, 0, 0, 1.4, 1.1, 6.0, 6.5, body, 0, a0, neon);
      col = [{ t: "c", x: 0, z: 0, r: 1.35 }]; radius = 1.4; break;
    }
    case "crail": {
      // a dark kerb with one strip of light along the top
      m.box(0, 0, 0, 0.8, 0.6, 17, body, 0, 0, edge);
      m.box(0, 0.6, 0, 0.3, 0.15, 17, neon, 1, 0, neon);
      col = [collide(0.8, 17, { low: true, rail: true })]; radius = 8.5; break;
    }
    case "cmill": {
      // tapering pylon, a beacon on top, sails rimmed with light
      m.prism(4, 0, 0, 1.1, 0.55, 0, 5.2, body, 0, Math.PI / 4, edge);
      for (const y of [1.3, 2.6]) { const w = (1.1 - (0.55 * y) / 5.2) * Math.SQRT2; rim(y, w, w); }
      m.octa(0, 5.6, 0, 0.32, 0.5, 0.32, warm, 1);
      const f = new Mesh(); f.center = [0, 0, -1];
      for (let k = 0; k < 4; k++) {
        const t = (k * TAU) / 4, s = Math.sin(t), o = Math.cos(t), P = (x: number, y: number, z = 0): Vec3 => [x * o + y * s, y * o - x * s, z];
        f.poly([P(0, 0), P(0.52, 3.25), P(-0.52, 3.25)], body, 0.1, true, neon);
        for (const z of [0.03, -0.03]) f.poly([P(0.42, 2.6, z), P(0.52, 3.25, z), P(-0.52, 3.25, z), P(-0.42, 2.6, z)], neon, 1, false); // seen from both sides
      }
      f.octa(0, 0, 0.1, 0.3, 0.3, 0.2, warm, 1);
      for (let i = 9; i < f.lin.length; i += LIN_STRIDE) f.lin[i] = 1;
      floater = { mesh: f, y: 3.8, spin: 1.6, wheel: 0.8 };
      col = [collide(1.5, 1.5)]; radius = 1.2; break;
    }
  }
  for (let i = 9; i < m.lin.length; i += LIN_STRIDE) m.lin[i] = 1;
  return { mesh: m, colliders: col, radius, floater, solid: buildShow(kind, group) };
}

/** Second colour for each group of levels, chosen to clash nicely with the first and the horizon. */
const ACCENTS: Vec3[] = [
  [1, 0.12, 0.7], [1, 0.3, 0.08], [0.1, 0.9, 1], [0.05, 0.9, 1], [0.2, 1, 0.65],
  [0.75, 0.2, 1], [0.15, 1, 0.45], [0.2, 0.5, 1], [0, 0.95, 1], [1, 0.65, 0.1],
];

/** The solid-view versions: same footprints, all colour. */
function buildShow(kind: ClassicKind, group: number): NonNullable<BuiltObstacle["solid"]> {
  const m = new Mesh(), A = brighten(solidColour(group)), B = ACCENTS[group % ACCENTS.length], W: Vec3 = [1, 0.95, 0.85];
  const k = (c: Vec3, s: number): Vec3 => [c[0] * s, c[1] * s, c[2] * s];
  const mix = (p: Vec3, q: Vec3, t: number): Vec3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  const night: Vec3 = [0.05 + B[0] * 0.05, 0.04 + B[1] * 0.05, 0.09 + B[2] * 0.05];
  /** glowing colour at the foot, night in the middle, the other colour at the brow */
  const ramp = (f: number): [Vec3, number] => f < 0.55 ? [mix(k(B, 0.75), night, f / 0.55), 0.55 * (1 - f / 0.55)] : [mix(night, k(A, 0.6), (f - 0.55) / 0.45), 0.35 * ((f - 0.55) / 0.45)];
  /** n-sided shaft with those colours washing up its faces */
  const wash = (n: number, r0: number, r1: number, y0: number, y1: number, a0: number, f0 = 0, f1 = 1, sz = 1) => {
    m.center = [0, (y0 + y1) / 2, 0];
    const p = (i: number, f: number): Vec3 => { const a = a0 + (i / n) * TAU, r = r0 + (r1 - r0) * f; return [Math.sin(a) * r, y0 + (y1 - y0) * f, Math.cos(a) * r * sz]; };
    const cuts = [0, 0.55, 1];
    for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) {
      const lo = cuts[c], hi = cuts[c + 1], [cl, el] = ramp(f0 + (f1 - f0) * lo), [ch, eh] = ramp(f0 + (f1 - f0) * hi);
      m.grad([p(i, lo), p(i + 1, lo), p(i + 1, hi), p(i, hi)], [cl, cl, ch, ch], [el, el, eh, eh]);
    }
    if (r1 > 0.01) { const t: Vec3[] = []; for (let i = 0; i < n; i++) t.push(p(i, 1)); m.poly(t, night, 0, false); }
    for (let i = 0; i < n; i++) { m.line(p(i, 1), p(i + 1, 1), A, 1); m.line(p(i, 0), p(i + 1, 0), B, 1); m.line(p(i, 0), p(i, 1), mix(A, B, 0.5), 1); }
  };
  /** lit bar without outline */
  const bar = (x: number, y: number, z: number, w: number, h: number, d: number, c: Vec3, e = 1) => { const n = m.lin.length; m.box(x, y, z, w, h, d, c, e); m.lin.length = n; };
  const Q = Math.PI / 4, R2 = Math.SQRT2;
  let floater: BuiltObstacle["floater"], crown = 0;
  const gem = (r: number, h: number, y: number, spin: number) => {
    const g = new Mesh(); g.octa(0, 0, 0, r, h, r, B, 0.85);
    for (let i = 0; i < g.lin.length; i += LIN_STRIDE) { g.lin[i + 6] = W[0]; g.lin[i + 7] = W[1]; g.lin[i + 8] = W[2]; g.lin[i + 9] = 1; }
    floater = { mesh: g, y, spin }; crown = y;
  };
  switch (kind) {
    case "cbox": {
      wash(4, 2.35 * R2, 2.35 * R2, 0, 3.9, Q);
      wash(4, 1.6 * R2, 1.25 * R2, 3.9, 4.7, Q, 0.55, 1);
      // an emblem on every face: nested squares round a lit diamond
      for (let f = 0; f < 4; f++) {
        const s = Math.sin(f * TAU / 4), c = Math.cos(f * TAU / 4), P = (x: number, y: number, o: number): Vec3 => [x * c + (2.35 + o) * s, y, -x * s + (2.35 + o) * c];
        m.center = [0, 2, 0];
        const frame = (h: number, t: number, col: Vec3) => {
          for (const [x0, x1, y0, y1] of [[-h, h, h - t, h], [-h, h, -h, t - h], [-h, t - h, t - h, h - t], [h - t, h, t - h, h - t]])
            m.poly([P(x0, 1.95 + y0, 0.04), P(x1, 1.95 + y0, 0.04), P(x1, 1.95 + y1, 0.04), P(x0, 1.95 + y1, 0.04)], col, 0.95, false);
        };
        frame(1.6, 0.2, A); frame(1.12, 0.14, B);
        m.grad([P(0, 1.25, 0.05), P(0.7, 1.95, 0.05), P(0, 2.65, 0.05), P(-0.7, 1.95, 0.05)], [B, A, W, A], [0.9, 0.9, 1, 0.9]);
      }
      gem(0.7, 1.15, 6.5, 1.4); break;
    }
    case "cpyramid": {
      // three floating tiers with light in the gaps, and a capstone that has lifted off
      const a0 = Math.PI / 2, R = 4.7, H = 5.1, at = (y: number) => R * (1 - y / H);
      for (const [y0, y1] of [[0, 1.25], [1.5, 2.55], [2.8, 3.6]]) wash(3, at(y0), at(y1), y0, y1, a0, y0 / 3.6, Math.min(1, y1 / 3.6 + 0.15));
      for (const y of [1.25, 2.55]) { const n = m.lin.length; m.prism(3, 0, 0, at(y) * 0.93, at(y + 0.25) * 0.93, y, y + 0.25, W, 1, a0); m.lin.length = n; }
      const g = new Mesh(); g.prism(3, 0, 0, 1.35, 0, -0.75, 0.75, A, 0.9, a0, W);
      for (let i = 9; i < g.lin.length; i += LIN_STRIDE) g.lin[i] = 1;
      floater = { mesh: g, y: 5.4, spin: 0.9 }; crown = 5.1; break;
    }
    case "cbunker": {
      // armoured blockhouse: sloped dark plating, a visor slit, circuit traces, a hologram turning over the deck
      const H = 2.3, slope = 0.6, half = (y: number) => 3.25 - (slope * y) / H, seam = k(A, 0.5);
      const plate = (r0: number, r1: number, y0: number, y1: number) => m.prism(4, 0, 0, r0 * R2, r1 * R2, y0, y1, night, 0, Q, seam);
      plate(3.25, 3.25 - slope, 0, H); plate(1.9, 1.5, H, 2.95);
      for (let f = 0; f < 4; f++) {
        const s = Math.sin((f * TAU) / 4), c = Math.cos((f * TAU) / 4);
        const P = (x: number, y: number, o = 0.03): Vec3 => { const d = half(y) + o; return [x * c + d * s, y, -x * s + d * c]; };
        const strip = (x0: number, x1: number, y0: number, y1: number, col: Vec3, e = 1) => m.poly([P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)], col, e, false);
        m.center = [0, 1, 0];
        strip(-half(1.5), half(1.5), 1.5, 1.78, A); // the visor runs right round
        strip(-half(0.05), half(0.05), 0.05, 0.13, B, 0.9);
        if (f % 2 === 0) {
          // blast door: a dark hexagon in a lit frame, one bright seam
          const d: [number, number][] = [[-0.75, 0.15], [-1.05, 0.65], [-0.75, 1.2], [0.75, 1.2], [1.05, 0.65], [0.75, 0.15]];
          for (let n = 0; n < 6; n++) m.line(P(...d[n], 0.05), P(...d[(n + 1) % 6], 0.05), B, 1);
          strip(-0.04, 0.04, 0.15, 1.2, B);
        }
        for (const side of [-1, 1]) for (const [x, drop, jog] of f % 2 === 0 ? [[1.7, 0.55, 0.3], [2.3, 0.8, -0.25]] : [[0.5, 0.8, 0.35], [1.2, 0.5, 0.35], [2.1, 0.75, -0.3]]) {
          // traces leave the visor, jog and end in a pad
          const a = P(side * x, 1.5), b = P(side * x, 1.5 - drop * 0.45), e = P(side * (x + jog), 1.5 - drop * 0.45 - Math.abs(jog)), y = 1.5 - drop * 0.45 - Math.abs(jog);
          m.line(a, b, seam, 1); m.line(b, e, seam, 1);
          strip(side * (x + jog) - 0.08, side * (x + jog) + 0.08, y - 0.16, y, B);
        }
      }
      for (const [x, z, h] of [[-2, -2, 1.5], [-1.7, -2.2, 0.9]]) { m.line([x, H, z], [x, H + h, z], seam, 1); m.octa(x, H + h, z, 0.07, 0.12, 0.07, [1, 0.15, 0.2], 1); }
      // the sign: three invented glyphs
      const g = new Mesh(), px = 0.17; g.center = [0, 0, -1];
      const glyphs = ["11111 00100 11111 10101 10111", "10101 11111 00100 01110 10001", "11110 00010 11111 10010 10011"];
      glyphs.forEach((gl, n) => gl.split(" ").forEach((row, r) => [...row].forEach((bit, c) => {
        if (bit === "0") return;
        const x = (n - 1) * px * 6.2 + (c - 2.5) * px, y = (2.5 - r) * px, q = px * 0.86;
        g.poly([[x, y, 0], [x + q, y, 0], [x + q, y - q, 0], [x, y - q, 0]], n === 1 ? A : B, 1, false);
      })));
      for (const y of [0.62, -0.62]) g.line([-1.75, y, 0], [1.75, y, 0], A, 1);
      floater = { mesh: g, y: 3.95, spin: 0.55 }; crown = 3.9; break;
    }
    case "cwall": {
      // a screen of slanting light between two pylons
      m.center = [0, 1.9, 0];
      for (const s of [-1, 1]) {
        const x = s * 0.2;
        m.grad([[x, 0, -4.4], [x, 0, 4.4], [x, 3.65, 4.4], [x, 3.65, -4.4]], [k(B, 0.55), k(A, 0.55), night, night], [0.5, 0.5, 0, 0]);
        for (let i = 0; i < 7; i++) {
          const z = -4.1 + i * 1.12, c = mix(B, A, i / 6), X = s * 0.24;
          m.grad([[X, 0.3, z], [X, 0.3, z + 0.42], [X, 3.4, z + 1.42], [X, 3.4, z + 1.0]], [k(c, 0.5), k(c, 0.5), c, c], [0.3, 0.3, 1, 1]);
        }
        bar(0, 0, s * 4.4, 0.6, 3.9, 0.34, night, 0);
        bar(0, 3.9, s * 4.4, 0.5, 0.35, 0.3, s < 0 ? B : A);
        for (const X of [-0.32, 0.32]) m.line([X, 0, s * 4.6], [X, 3.9, s * 4.6], s < 0 ? B : A, 1);
      }
      bar(0, 3.62, 0, 0.5, 0.14, 8.6, W); break;
    }
    case "ccolumn": {
      // a stair of light winding up a dark shaft, ringed by a halo
      wash(8, 1.2, 1.05, 0, 5.4, Math.PI / 8);
      m.center = [0, 3, 0];
      for (let i = 0; i < 20; i++) {
        const y = 0.3 + i * 0.24, a = Math.PI / 8 + (i / 8) * TAU, b = a + TAU / 8, r = 1.27 - (y / 5.4) * 0.15, c = mix(B, A, i / 19);
        const P = (g: number, h: number): Vec3 => [Math.sin(g) * r, h, Math.cos(g) * r];
        m.poly([P(a, y), P(b, y + 0.24), P(b, y + 0.6), P(a, y + 0.36)], c, 0.95, false);
      }
      const n = m.lin.length; m.prism(8, 0, 0, 0.75, 0.75, 5.4, 6.05, W, 1, Math.PI / 8); m.lin.length = n;
      m.prism(8, 0, 0, 1.4, 1.0, 6.05, 6.5, night, 0, Math.PI / 8, A);
      for (let i = 9; i < m.lin.length; i += LIN_STRIDE) m.lin[i] = 1;
      const h = new Mesh();
      for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; h.octa(Math.sin(a) * 1.9, Math.sin(a * 2) * 0.15, Math.cos(a) * 1.9, 0.16, 0.26, 0.16, i % 2 ? A : B, 1); }
      floater = { mesh: h, y: 5.7, spin: 1.1 }; crown = 5.7; break;
    }
    case "crail": {
      // laser fence: low dark emitters joined by two thin beams of a single colour
      const n = m.lin.length;
      m.box(0, 0, 0, 0.7, 0.16, 17, night, 0);
      m.lin.length = n;
      for (const s of [-1, 1]) m.line([s * 0.36, 0.05, -8.5], [s * 0.36, 0.05, 8.5], k(A, 0.35), 1);
      for (const z of [-8.3, -2.77, 2.77, 8.3]) {
        m.prism(4, 0, z, 0.5, 0.32, 0, 0.95, night, 0, Q, k(A, 0.6));
        bar(0, 0.95, z, 0.3, 0.07, 0.3, W);
      }
      for (const y of [0.4, 0.72]) bar(0, y, 0, 0.07, 0.07, 16.6, A);
      break;
    }
    case "cmill": {
      wash(4, 1.1, 0.55, 0, 5.2, Q);
      m.octa(0, 5.7, 0, 0.4, 0.6, 0.4, W, 1);
      const f = new Mesh(); f.center = [0, 0, -1];
      for (let i = 0; i < 4; i++) {
        const t = (i * TAU) / 4, s = Math.sin(t), o = Math.cos(t), P = (x: number, y: number, z: number): Vec3 => [x * o + y * s, y * o - x * s, z];
        for (const z of [0.03, -0.03]) f.grad([P(0, 0.2, z), P(0.62, 3.25, z), P(-0.62, 3.25, z)], [B, A, A], [0.5, 1, 1]);
        f.line(P(0, 0, 0), P(0.62, 3.25, 0), W, 1); f.line(P(0, 0, 0), P(-0.62, 3.25, 0), W, 1); f.line(P(0.62, 3.25, 0), P(-0.62, 3.25, 0), W, 1);
      }
      f.octa(0, 0, 0.1, 0.38, 0.38, 0.25, B, 1);
      floater = { mesh: f, y: 3.8, spin: 1.6, wheel: 0.85 }; crown = 3.8; break;
    }
  }
  return { mesh: m, floater, a: A, b: B, crown };
}

export function buildObstacle(kind: ObstacleKind, variant: number): BuiltObstacle {
  if ((CLASSIC_KINDS as readonly string[]).includes(kind)) return buildClassic(kind as ClassicKind, variant);
  const r = rng(variant * 7919 + 13);
  const m = new Mesh();
  const col: Collider[] = [];
  let radius = 4;
  const R = (a: number, b: number) => a + r() * (b - a);
  const neon = pick(r, NEONS), body = pick(r, BODIES);
  const edge: Vec3 = [neon[0] * 0.7 + 0.1, neon[1] * 0.7 + 0.1, neon[2] * 0.7 + 0.1];

  /** always-lit rectangle of neon just outside a box's rim */
  const rim = (y: number, w: number, d: number, c: Vec3 = neon) => {
    const hw = w / 2 + 0.06, hd = d / 2 + 0.06, q: Vec3[] = [[-hw, y, -hd], [hw, y, -hd], [hw, y, hd], [-hw, y, hd]];
    for (let k = 0; k < 4; k++) m.line(q[k], q[(k + 1) % 4], c, 1);
  };
  /** vertical neon pinstripes on all four faces */
  const stripes = (y0: number, y1: number, w: number, d: number, n: number) => {
    for (let k = 0; k < n; k++) {
      const f = (k + 1) / (n + 1) - 0.5;
      for (const s of [-1, 1]) {
        m.line([f * w, y0, s * (d / 2 + 0.06)], [f * w, y1, s * (d / 2 + 0.06)], neon, 1);
        m.line([s * (w / 2 + 0.06), y0, f * d], [s * (w / 2 + 0.06), y1, f * d], neon, 1);
      }
    }
  };
  /** stepped art-deco mass: setbacks, pinstripes, bands of light, a lit crown */
  const deco = (w: number, d: number, h: number) => {
    const tiers = h > 30 ? 3 + Math.floor(r() * 2) : h > 14 ? 2 + Math.floor(r() * 2) : 1 + Math.floor(r() * 2);
    const lit = pick<Vec3>(r, [[1, 0.85, 0.5], [1, 0.9, 0.7], neon]);
    let y = 0, cw = w, cd = d, left = h;
    for (let t = 0; t < tiers; t++) {
      const th = t === tiers - 1 ? left : t === 0 ? h * R(0.5, 0.62) : left * R(0.45, 0.6);
      m.box(0, y, 0, cw, th, cd, body, 0, 0, edge);
      rim(y + th + 0.05, cw, cd);
      if (t === 0) {
        stripes(0.1, th, cw, cd, 1 + Math.floor(r() * 3));
        const bands = 1 + Math.floor(r() * 3);
        for (let b = 0; b < bands; b++) m.box(0, th * ((b + 1) / (bands + 1)) - 0.25, 0, cw + 0.14, 0.5, cd + 0.14, lit, 0.8, 0, lit);
      } else if (th > 5 && r() < 0.6) m.box(0, y + th * 0.5, 0, cw + 0.14, 0.45, cd + 0.14, lit, 0.8, 0, lit);
      y += th; left -= th;
      const k = R(0.6, 0.8);
      cw *= k; cd *= k;
    }
    const crown = r();
    if (crown < 0.35) m.box(0, y, 0, cw / 0.7 * 0.6, 0.6, cd / 0.7 * 0.6, neon, 1, 0, neon);
    else if (crown < 0.7) {
      const a = R(4, 10) + h * 0.12;
      m.prism(4, 0, 0, Math.min(cw, cd) * 0.22, 0.05, y, y + a, neon, 0.9, Math.PI / 4, neon);
    } else {
      m.prism(4, 0, 0, Math.min(cw, cd) * 0.7, 0, y, y + Math.min(cw, cd) * 0.6, body, 0.1, Math.PI / 4, neon);
      m.octa(0, y + Math.min(cw, cd) * 0.6 + 0.6, 0, 0.5, 0.8, 0.5, neon, 1);
    }
    col.push({ t: "b", x: 0, z: 0, hw: w / 2, hd: d / 2, rot: 0 });
    radius = Math.hypot(w, d) / 2;
  };

  switch (kind) {
    // free-standing tower
    case "tower": deco(R(9, 16), R(9, 16), r() < 0.35 ? R(28, 60) : R(9, 26)); break;
    // a quarter of a city block; four of them make a solid block
    case "highrise": deco(22, 22, r() < 0.4 ? R(34, 90) : R(12, 32)); break;
    // half a block; two of them leave an alley between
    case "slab": deco(44, 18.5, R(10, 34)); break;
    // fills a street from kerb to kerb
    case "block": deco(17, 16, R(8, 22)); break;
    case "tunnel": {
      // a building over the street with a lit passage along z
      const W2 = 17, D = 20, pass = 3.7, hh = 6, sw = W2 / 2 - pass;
      for (const sx of [-1, 1]) {
        m.box(sx * (pass + sw / 2), 0, 0, sw, hh, D, body, 0, 0, edge);
        col.push({ t: "b", x: sx * (pass + sw / 2), z: 0, hw: sw / 2, hd: D / 2, rot: 0 });
      }
      const up = R(5, 18);
      m.box(0, hh, 0, W2, up, D, body, 0, 0, edge);
      rim(hh + up + 0.05, W2, D);
      m.box(0, hh + up * 0.5, 0, W2 + 0.14, 0.5, D + 0.14, [1, 0.88, 0.6], 0.8);
      for (let z = -D / 2 + 2.5; z < D / 2; z += 5) m.box(0, hh - 0.14, z, 1.8, 0.12, 0.6, [1, 0.92, 0.7], 1); // ceiling lights
      for (const sz of [-1, 1]) {
        const z = sz * (D / 2 + 0.06), q: Vec3[] = [[-pass, 0.05, z], [-pass, hh, z], [pass, hh, z], [pass, 0.05, z]];
        for (let k = 0; k < 3; k++) m.line(q[k], q[k + 1], neon, 1);
      }
      radius = 13;
      break;
    }
    case "needle": {
      // slim tower; planted in rows these make the forests
      const w = R(3.4, 4.8), h = r() < 0.3 ? R(40, 75) : R(12, 38);
      m.box(0, 0, 0, w, h, w, body, 0, 0, edge);
      rim(h + 0.05, w, w);
      stripes(0.1, h, w, w, 1);
      m.box(0, h, 0, w * 0.55, w * 0.55, w * 0.55, neon, 1, 0, neon);
      if (r() < 0.5) m.box(0, h * R(0.3, 0.7), 0, w + 0.14, 0.45, w + 0.14, neon, 0.9, 0, neon);
      col.push({ t: "b", x: 0, z: 0, hw: w / 2, hd: w / 2, rot: 0 });
      radius = w * 0.71;
      break;
    }
    case "neonwall": {
      const L = 11.6, h = R(3.2, 4.6);
      m.box(0, 0, 0, L, h, 1, body, 0, 0, edge);
      m.box(0, h, 0, L, 0.28, 1.06, neon, 1, 0, neon);
      col.push({ t: "b", x: 0, z: 0, hw: L / 2, hd: 0.5, rot: 0, low: true });
      radius = L / 2;
      break;
    }
    case "beacon": {
      // plaza monument: stepped dais and a tall needle of light
      m.prism(8, 0, 0, 4.2, 4.2, 0, 0.9, body, 0, 0, edge);
      m.prism(8, 0, 0, 3.0, 3.0, 0.9, 1.8, body, 0, 0, edge);
      m.prism(8, 0, 0, 1.8, 1.4, 1.8, 3.2, neon, 0.6, 0, neon);
      const h = R(34, 60);
      m.prism(4, 0, 0, 0.7, 0.12, 3.2, h, neon, 1, 0, neon);
      m.octa(0, h + 1.2, 0, 0.9, 1.4, 0.9, [1, 1, 1], 1);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU;
        m.line([Math.sin(a) * 4.3, 0.95, Math.cos(a) * 4.3], [Math.sin(a + TAU / 8) * 4.3, 0.95, Math.cos(a + TAU / 8) * 4.3], neon, 1);
      }
      col.push({ t: "c", x: 0, z: 0, r: 4.2, low: true });
      radius = 4.6;
      break;
    }
    case "pylon": {
      const h = R(4, 7);
      m.prism(4, 0, 0, 0.9, 0.6, 0, h, body, 0, Math.PI / 4, edge);
      m.prism(4, 0, 0, 0.6, 0, h, h + 1.6, neon, 1, Math.PI / 4, neon);
      col.push({ t: "c", x: 0, z: 0, r: 0.9, low: true });
      radius = 1.2;
      break;
    }
    case "arch": {
      // stepped gateway to fly through
      const gap = R(8, 11), h = R(10, 16), t = 3;
      for (const s of [1, -1]) {
        const x = s * (gap / 2 + t / 2);
        m.box(x, 0, 0, t, h, t, body, 0, 0, edge);
        m.box(x + s * t * 0.75, 0, 0, t * 0.5, h * 0.6, t * 0.8, body, 0, 0, edge);
        m.line([x - s * (t / 2 + 0.06), 0.1, t / 2 + 0.06], [x - s * (t / 2 + 0.06), h, t / 2 + 0.06], neon, 1);
        m.line([x - s * (t / 2 + 0.06), 0.1, -t / 2 - 0.06], [x - s * (t / 2 + 0.06), h, -t / 2 - 0.06], neon, 1);
        col.push({ t: "b", x: x + s * t * 0.25, z: 0, hw: t * 0.75, hd: t / 2, rot: 0 });
      }
      m.box(0, h, 0, gap + t * 2 + 1, 2, t + 0.6, body, 0, 0, edge);
      rim(h + 2.05, gap + t * 2 + 1, t + 0.6);
      m.box(0, h + 2, 0, gap * 0.5, 1.4, t * 0.6, neon, 1, 0, neon);
      radius = gap / 2 + t * 1.5 + 1;
      break;
    }
    case "ziggurat": {
      let w = R(15, 20), y = 0;
      const n = 4 + Math.floor(r() * 2), st = R(2.4, 3.6), base = w;
      for (let i = 0; i < n; i++) {
        m.box(0, y, 0, w, st, w, body, 0, 0, edge);
        rim(y + st + 0.05, w, w);
        y += st; w *= 0.72;
      }
      m.box(0, y, 0, w, w * 0.8, w, neon, 1, 0, neon);
      col.push({ t: "b", x: 0, z: 0, hw: base / 2, hd: base / 2, rot: 0 });
      radius = base * 0.71;
      break;
    }
    case "obelisk": {
      const b = R(2, 3.2), h = R(14, 26);
      m.prism(4, 0, 0, b, b * 0.55, 0, h, body, 0, Math.PI / 4, edge);
      m.prism(4, 0, 0, b * 0.55, 0, h, h + b * 1.4, neon, 1, Math.PI / 4, neon);
      col.push({ t: "b", x: 0, z: 0, hw: b * 0.7, hd: b * 0.7, rot: 0 });
      radius = b;
      break;
    }
  }
  return { mesh: m, colliders: col, radius };
}
