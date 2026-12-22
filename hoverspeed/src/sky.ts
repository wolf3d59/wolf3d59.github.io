// Time of day. The clock is skewed: ten sections of sunset, three of night, then
// dawn, noon and dusk, and round again. Time runs continuously while a level is
// played; each new level starts at the beginning of the following section.

import { Vec3 } from "./math.js";

/** Seconds of play per section; a full cycle is 16 sections. */
export const SECTION_SECONDS = 40;

export interface Sky {
  /** gradient from the horizon to straight up */
  hz: Vec3; mg: Vec3; ind: Vec3; top: Vec3;
  /** sun disc, bottom and top; its glow; its height above the horizon (radians) */
  sunA: Vec3; sunB: Vec3; glow: Vec3; sunEl: number;
  moonEl: number; stars: number;
  /** 0 = evening or night, 1 = full daylight */
  day: number;
  /** classic mode: height of a single band of colour on a black sky (0 = a full sky) */
  band: number;
  /** light on the solid polygons */
  light: Vec3; amb: Vec3; fog: Vec3;
}

const c = (h: number): Vec3 => [(h >> 16) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const k = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];

export const NO_MOON = -0.35;
type Row = [hz: number, mg: number, ind: number, top: number, sunA: number, sunB: number, sunEl: number, stars: number];

const evening = ([hz, mg, ind, top, a, b, sunEl, stars]: Row): Sky => ({
  hz: c(hz), mg: c(mg), ind: c(ind), top: c(top), sunA: c(a), sunB: c(b), glow: k(c(hz), 0.55), sunEl, moonEl: NO_MOON, stars, day: 0, band: 0,
  light: k(c(hz), 1.25), amb: [0.12 + c(ind)[0] * 0.5, 0.09 + c(ind)[1] * 0.5, 0.14 + c(ind)[2] * 0.5], fog: k(c(mg), 0.17),
});

export const SECTIONS: Sky[] = [
  // ---- sunset, the sun sinking a little in each
  evening([0xffa23c, 0xd8485a, 0x3c1a5a, 0x0c0620, 0xff5a50, 0xfff0a0, 0.25, 0.3]), // amber
  evening([0xff7538, 0x9e216b, 0x1a0a3d, 0x050312, 0xff3880, 0xffeb73, 0.22, 0.7]), // classic
  evening([0xff5a8c, 0xa02ac0, 0x28105e, 0x080418, 0xff2ea0, 0xffd0a0, 0.195, 0.7]), // magenta
  evening([0xffc850, 0xc85a28, 0x4a1c30, 0x100612, 0xff7828, 0xfff8c0, 0.17, 0.5]), // gold
  evening([0xff8a78, 0x2f8a9e, 0x0e3058, 0x040a1c, 0xff4a6a, 0xffe0a0, 0.15, 0.7]), // coral over teal
  evening([0xff3a28, 0x8a1030, 0x2a0618, 0x080208, 0xff1838, 0xffb040, 0.125, 0.8]), // crimson
  evening([0xffa0b8, 0x7a5ad8, 0x20246a, 0x060620, 0xff60a8, 0xffecc8, 0.105, 0.8]), // rose and lavender
  evening([0xd8e060, 0x2a9a70, 0x0c3a50, 0x030c18, 0xff8a30, 0xf8ff90, 0.08, 0.9]), // green flash
  evening([0xff4ab0, 0x5a1cb8, 0x160a50, 0x040218, 0xff2090, 0xff9a70, 0.045, 1]), // violet
  evening([0xe85a30, 0x4a1a60, 0x100a38, 0x030210, 0xe02848, 0xff8848, -0.02, 1]), // embers
  // ---- night, lit by the moon
  { ...evening([0x4a2a78, 0x1c1650, 0x0a0a30, 0x02030e, 0x401040, 0x802850, -0.3, 1.5]), moonEl: 0.24, light: [0.4, 0.42, 0.8], glow: [0.06, 0.02, 0.1] },
  { ...evening([0x123a68, 0x0c1c4c, 0x060c2a, 0x01020a, 0x401040, 0x802850, -0.5, 2]), moonEl: 0.31, light: [0.35, 0.5, 0.9], glow: [0, 0, 0] },
  { ...evening([0x1a5a60, 0x102a58, 0x080e30, 0x02030c, 0x401040, 0x802850, -0.3, 1.6]), moonEl: 0.27, light: [0.35, 0.55, 0.8], glow: [0, 0.03, 0.04] },
  // ---- day
  { ...evening([0xffb48c, 0xc880a0, 0x5070b0, 0x203060, 0xff8060, 0xfff4c8, 0.09, 0.2]), day: 0.45, light: [1.3, 0.9, 0.75], amb: [0.26, 0.24, 0.36], fog: [0.2, 0.14, 0.18] },
  { ...evening([0x8cd4e0, 0x3c9cd0, 0x1e60b4, 0x103880, 0xfff0b0, 0xffffe8, 0.56, 0]), day: 1, glow: [0.4, 0.38, 0.25], light: [1.5, 1.45, 1.25], amb: [0.38, 0.44, 0.52], fog: [0.14, 0.24, 0.3] },
  { ...evening([0xffc47c, 0xc87c88, 0x54509a, 0x1c2050, 0xff8c50, 0xfff4b0, 0.31, 0.1]), day: 0.4, light: [1.4, 0.95, 0.65], amb: [0.26, 0.2, 0.32], fog: [0.18, 0.1, 0.14] },
];

/** The sky at a point in the cycle, blended between neighbouring sections. */
export function skyAt(phase: number): Sky {
  const n = SECTIONS.length, p = ((phase % n) + n) % n, i = Math.floor(p) % n, f = p - Math.floor(p);
  const a = SECTIONS[i], b = SECTIONS[(i + 1) % n], out = {} as Record<string, number | Vec3>;
  for (const key of Object.keys(a) as (keyof Sky)[]) {
    const u = a[key], v = b[key];
    out[key] = typeof u === "number" ? u + ((v as number) - u) * f : (u.map((x, j) => x + ((v as Vec3)[j] - x) * f) as Vec3);
  }
  return out as unknown as Sky;
}

/** Where the level after this one starts. */
export const nextSection = (phase: number) => (Math.floor(phase + 1e-6) + 1) % SECTIONS.length;
