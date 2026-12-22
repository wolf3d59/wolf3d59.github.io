// Effects: derez shards, spark "voxels", ground shock rings, light columns.

import { Mat4, Vec3, TAU } from "./math.js";
import { Mesh, TRI_STRIDE } from "./mesh.js";
import { Renderer } from "./renderer.js";

interface Shard {
  // triangle corners relative to the centroid
  r: Float32Array;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  ax: number; ay: number; az: number; spin: number;
  col: Vec3; life: number; max: number; delay: number; float: boolean; bounced: boolean;
}
interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; col: Vec3; life: number; max: number; size: number; g: number }
interface Ring { x: number; z: number; col: Vec3; life: number; max: number; rad: number }
interface Column { x: number; z: number; col: Vec3; life: number; max: number; h: number; w: number }

export class Fx {
  shards: Shard[] = [];
  sparks: Spark[] = [];
  rings: Ring[] = [];
  columns: Column[] = [];

  clear() { this.shards = []; this.sparks = []; this.rings = []; this.columns = []; }

  /**
   * Shatter a mesh (as placed by m) into its triangles. "explode" blasts the
   * pieces outward under gravity; "ascend" peels them off nose-to-tail and
   * lets them drift up and dissolve.
   */
  derez(mesh: Mesh, m: Mat4, col: Vec3, style: "explode" | "ascend", vx = 0, vz = 0) {
    const t = mesh.tri;
    const cx = m[12], cy = m[13] + 0.5, cz = m[14];
    const P = (i: number): Vec3 => {
      const x = t[i], y = t[i + 1], z = t[i + 2];
      return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    };
    const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    for (let i = 0; i < t.length; i += TRI_STRIDE * 3) {
      const a = P(i), b = P(i + TRI_STRIDE), c = P(i + TRI_STRIDE * 2);
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      const zl = t[i + 2]; // local z of first corner: nose is +
      const base: Vec3 = [t[i + 6], t[i + 7], t[i + 8]];
      const tint: Vec3 = [base[0] * 0.5 + col[0] * 0.5, base[1] * 0.5 + col[1] * 0.5, base[2] * 0.5 + col[2] * 0.5];
      for (const [p, q, s] of [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]] as [Vec3, Vec3, Vec3][]) {
        const x = (p[0] + q[0] + s[0]) / 3, y = (p[1] + q[1] + s[1]) / 3, z = (p[2] + q[2] + s[2]) / 3;
        let ox = x - cx, oy = y - cy, oz = z - cz;
        const ol = Math.hypot(ox, oy, oz) || 1;
        ox /= ol; oy /= ol; oz /= ol;
        const sh: Shard = {
          r: new Float32Array([p[0] - x, p[1] - y, p[2] - z, q[0] - x, q[1] - y, q[2] - z, s[0] - x, s[1] - y, s[2] - z]),
          x, y, z, vx: 0, vy: 0, vz: 0,
          ax: Math.random() - 0.5, ay: Math.random() - 0.5, az: Math.random() - 0.5, spin: 3 + Math.random() * 9,
          col: tint, life: 0, max: 0, delay: 0, float: style === "ascend", bounced: false,
        };
        const al = Math.hypot(sh.ax, sh.ay, sh.az) || 1;
        sh.ax /= al; sh.ay /= al; sh.az /= al;
        if (style === "explode") {
          const k = 7 + Math.random() * 19;
          sh.vx = ox * k + vx * 0.6; sh.vz = oz * k + vz * 0.6; sh.vy = 5 + Math.random() * 13 + oy * 4;
          sh.max = 1.2 + Math.random() * 1.3; sh.delay = Math.random() * 0.1;
        } else {
          sh.vx = ox * (0.5 + Math.random() * 2); sh.vz = oz * (0.5 + Math.random() * 2); sh.vy = 2.5 + Math.random() * 7;
          sh.max = 1.6 + Math.random() * 1.4; sh.delay = (2.7 - zl) * 0.22 + Math.random() * 0.12; sh.spin *= 0.4;
        }
        sh.life = sh.max;
        this.shards.push(sh);
      }
    }
    if (style === "explode") {
      this.burst(cx, cy, cz, col, 46, 22);
      this.burst(cx, cy, cz, [1, 1, 1], 14, 30);
      this.ring(cx, cz, col, 26, 0.7);
      this.ring(cx, cz, [1, 1, 1], 14, 0.45);
      this.column(cx, cz, col, 0.5, 26, 2.2);
    } else {
      this.ring(cx, cz, col, 18, 1.4);
      this.column(cx, cz, col, 1.8, 70, 0.8);
    }
  }

  burst(x: number, y: number, z: number, col: Vec3, n: number, speed: number, up = 0.5) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, e = (Math.random() - 0.5 + up) * 1.6, k = speed * (0.25 + Math.random() * 0.75);
      const max = 0.35 + Math.random() * 0.8;
      this.sparks.push({ x, y, z, vx: Math.sin(a) * Math.cos(e) * k, vy: Math.sin(e) * k, vz: Math.cos(a) * Math.cos(e) * k, col, life: max, max, size: 0.1 + Math.random() * 0.22, g: 24 });
    }
  }
  spark(x: number, y: number, z: number, vx: number, vy: number, vz: number, col: Vec3, life: number, size: number, g = 0) {
    if (this.sparks.length < 1500) this.sparks.push({ x, y, z, vx, vy, vz, col, life, max: life, size, g });
  }
  ring(x: number, z: number, col: Vec3, rad: number, life: number) { this.rings.push({ x, z, col, life, max: life, rad }); }
  column(x: number, z: number, col: Vec3, life: number, h: number, w: number) { this.columns.push({ x, z, col, life, max: life, h, w }); }

  update(dt: number) {
    for (const s of this.shards) {
      if (s.delay > 0) { s.delay -= dt; continue; }
      s.life -= dt;
      if (s.float) { s.vy += 5 * dt; s.vx *= 1 - dt; s.vz *= 1 - dt; }
      else s.vy -= 30 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      if (!s.float && s.y < 0.12 && s.vy < 0) {
        s.y = 0.12; s.vy *= -0.38; s.vx *= 0.6; s.vz *= 0.6; s.spin *= 0.5;
        if (!s.bounced) {
          s.bounced = true;
          for (let i = 0; i < 2; i++) this.spark(s.x, 0.2, s.z, (Math.random() - 0.5) * 9, 3 + Math.random() * 6, (Math.random() - 0.5) * 9, s.col, 0.5 + Math.random() * 0.4, 0.14, 24);
        }
      }
      // rotate the corner offsets about the shard's axis (Rodrigues)
      const an = s.spin * dt, c = Math.cos(an), sn = Math.sin(an), r = s.r;
      for (let i = 0; i < 9; i += 3) {
        const x = r[i], y = r[i + 1], z = r[i + 2];
        const d = (s.ax * x + s.ay * y + s.az * z) * (1 - c);
        r[i] = x * c + (s.ay * z - s.az * y) * sn + s.ax * d;
        r[i + 1] = y * c + (s.az * x - s.ax * z) * sn + s.ay * d;
        r[i + 2] = z * c + (s.ax * y - s.ay * x) * sn + s.az * d;
      }
    }
    this.shards = this.shards.filter((s) => s.life > 0);
    for (const p of this.sparks) {
      p.life -= dt;
      p.vy -= p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.08 && p.g > 0) { p.y = 0.08; p.vy *= -0.45; p.vx *= 0.7; p.vz *= 0.7; }
    }
    this.sparks = this.sparks.filter((p) => p.life > 0);
    for (const r of this.rings) r.life -= dt;
    this.rings = this.rings.filter((r) => r.life > 0);
    for (const c of this.columns) c.life -= dt;
    this.columns = this.columns.filter((c) => c.life > 0);
  }

  draw(r: Renderer) {
    for (const s of this.shards) {
      const k = s.delay > 0 ? 1 : Math.min(1, (s.life / s.max) * 2.2);
      const heat = s.delay > 0 ? 0.25 : 0.9 - 0.5 * (s.life / s.max);
      const q = s.r;
      const a: Vec3 = [s.x + q[0] * k, s.y + q[1] * k, s.z + q[2] * k];
      const b: Vec3 = [s.x + q[3] * k, s.y + q[4] * k, s.z + q[5] * k];
      const c: Vec3 = [s.x + q[6] * k, s.y + q[7] * k, s.z + q[8] * k];
      r.tri(a, b, c, s.col, heat);
      if (s.delay <= 0) {
        const lc: Vec3 = [s.col[0] * 0.8 + 0.2, s.col[1] * 0.8 + 0.2, s.col[2] * 0.8 + 0.2];
        const g = 0.7 + k * 0.6;
        r.line(a, b, lc, g); r.line(b, c, lc, g); r.line(c, a, lc, g);
      }
    }
    for (const p of this.sparks) {
      const f = p.life / p.max;
      r.sprite(p.x, p.y, p.z, p.size * (0.5 + f * 0.5), p.col, f * 1.6);
    }
    for (const g of this.rings) {
      const f = g.life / g.max, e = 1 - f, rad = g.rad * (1 - f * f), n = 28;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * TAU, a1 = ((i + 1) / n) * TAU;
        r.line([g.x + Math.sin(a0) * rad, 0.15 + e, g.z + Math.cos(a0) * rad], [g.x + Math.sin(a1) * rad, 0.15 + e, g.z + Math.cos(a1) * rad], g.col, f * 2.2);
      }
    }
    for (const c of this.columns) {
      const f = c.life / c.max, w = c.w * (0.4 + f);
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        r.addQuad([c.x - dx * w, 0, c.z - dz * w], [c.x + dx * w, 0, c.z + dz * w], [c.x + dx * w * 0.3, c.h, c.z + dz * w * 0.3], [c.x - dx * w * 0.3, c.h, c.z - dz * w * 0.3], c.col, f * 0.4);
      }
    }
  }
}
