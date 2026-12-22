// Small math helpers: seeded RNG, vectors, column-major 4x4 matrices.

export type Vec3 = [number, number, number];
export type Mat4 = Float32Array;

/** Deterministic PRNG (mulberry32). Same seed -> same level on every client. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const TAU = Math.PI * 2;

/** Shortest signed difference between two angles. */
export function angDiff(a: number, b: number): number {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function ident(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function mul(a: Mat4, b: Mat4, out: Mat4 = new Float32Array(16)): Mat4 {
  const t = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      t[c * 4 + r] = s;
    }
  out.set(t);
  return out;
}

export function perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export function lookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  const f = norm(sub(target, eye));
  const s = norm(cross(f, up));
  const u = cross(s, f);
  const m = ident();
  m[0] = s[0]; m[4] = s[1]; m[8] = s[2];
  m[1] = u[0]; m[5] = u[1]; m[9] = u[2];
  m[2] = -f[0]; m[6] = -f[1]; m[10] = -f[2];
  m[12] = -(s[0] * eye[0] + s[1] * eye[1] + s[2] * eye[2]);
  m[13] = -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]);
  m[14] = f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2];
  return m;
}

/**
 * Model matrix: translate * rotY(yaw) * rotX(pitch) * rotZ(roll) * scale.
 * Local +z is "forward"; yaw 0 faces world +z.
 */
export function model(
  x: number, y: number, z: number,
  yaw = 0, pitch = 0, roll = 0, scale = 1,
): Mat4 {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  // R = Ry * Rx * Rz
  const m = new Float32Array(16);
  m[0] = (cy * cz + sy * sx * sz) * scale;
  m[1] = cx * sz * scale;
  m[2] = (-sy * cz + cy * sx * sz) * scale;
  m[4] = (-cy * sz + sy * sx * cz) * scale;
  m[5] = cx * cz * scale;
  m[6] = (sy * sz + cy * sx * cz) * scale;
  m[8] = sy * cx * scale;
  m[9] = -sx * scale;
  m[10] = cy * cx * scale;
  m[12] = x; m[13] = y; m[14] = z; m[15] = 1;
  return m;
}

/** Project a world point; returns null when behind the camera. */
export function project(vp: Mat4, x: number, y: number, z: number): [number, number, number] | null {
  const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  if (w < 0.01) return null;
  const px = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w;
  const py = (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / w;
  return [px, py, w];
}
