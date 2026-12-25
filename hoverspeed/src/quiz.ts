// The quiz road: an endless skyway taken very fast, with a question hanging
// over the craft. Hold a direction and fire to answer: left and right are
// turn-offs, up and down are ramps, no direction is a boost straight on. The
// piece of road for the answer appears ahead and the craft takes it. A wrong
// answer brings a red craft up from behind for one shot.
//
// How many questions: a run is RUN questions and one more for every miss, which
// comes to RUN right answers. Meanwhile two explanations of the answers are
// weighed against each other, "guessing" (right one time in the number of
// choices) and "knows the words" (right P_KNOW of the time), starting at even
// odds; if guessing ever becomes SURE_GUESSING, about three more wrong than
// right, the run ends there with the least of levels.

import { Vec3, TAU, angDiff, clamp, lerp, model, rng } from "./math.js";
import { ENEMY_RED, LIN_STRIDE, Mesh, TEALS, boltMesh, shipMesh } from "./mesh.js";
import { Camera, Renderer } from "./renderer.js";
import { Fx } from "./fx.js";
import { Controls } from "./input.js";
import { sfx } from "./audio.js";
import { Question, pickQuestion, recordAnswer } from "./words.js";

const P_KNOW = 0.8, SURE_GUESSING = 0.98;
const RUN = 12;

export interface QuizResult { verdict: "pass" | "guess"; right: number; wrong: number }
/** A perfect run is an even chance of a city level; every miss halves it. */
export const cityChance = (wrong: number) => 0.5 * Math.pow(0.5, wrong);

// ---------------------------------------------------------------------------
// the road
// ---------------------------------------------------------------------------

const L = 40, W = 6, SPEED = 165, AHEAD = 17, VARIANTS = 6;
const TURN_R = 140, TURN_A = 0.62, RAMP_LEN = 90, RAMP_H = 20, BOOST_LEN = 100;
const ROAD: Vec3 = [0.05, 0.04, 0.1], RAIL: Vec3 = [0.1, 0.9, 0.85], PINK: Vec3 = [1, 0.25, 0.6], GOLD: Vec3 = [1, 0.82, 0.25];
const DASH: Vec3 = [0.75, 0.6, 0.2], CROSS: Vec3 = [0.32, 0.1, 0.5], EBOLT: Vec3 = [1, 0.4, 0.15];
const NEONS: Vec3[] = [[0.3, 0.75, 1.0], [1.0, 0.25, 0.8], [1.0, 0.5, 0.15], [0.62, 0.42, 1.0], [0.2, 0.95, 0.9]];

/**
 * One length of road, from z = 0 to L. The towers of the city stand far below
 * (never higher than 30 under the deck), so that a turn-off or a ramp from
 * another stretch of road can never run into one.
 */
function tileMesh(v: number, arch: boolean): Mesh {
  const m = new Mesh(), r = rng(v * 977 + 5);
  const lit = (from: number) => { for (let i = from + 9; i < m.lin.length; i += LIN_STRIDE) m.lin[i] = 1; };
  for (const s of [-1, 1, -1, 1]) {
    const x = s * (22 + r() * 90), w = 9 + r() * 15, top = -30 - r() * 55, col = NEONS[Math.floor(r() * NEONS.length)];
    m.box(x, top - 200, r() * L, w, 200, w, [0.13, 0.11, 0.22], 0.05, 0, col);
    m.box(x, top - 3, m.center[2], w + 0.6, 1.4, w + 0.6, col, 1);
    m.box(x, top - 14, m.center[2], w + 0.4, 0.8, w + 0.4, col, 0.8);
  }
  // the deck is a slab on a tall pier, so it reads as a bridge over all that
  const pier: Vec3 = [0.12, 0.08, 0.2];
  m.box(0, -220, L / 2, 2.6, 218.6, 2.6, pier, 0.05, 0, PINK);
  m.box(0, -3.2, L / 2, 2 * W - 2, 1.8, 5, pier, 0.05, 0, PINK);
  m.box(0, -1.4, L / 2, 2 * W, 1.4, L, ROAD, 0.2, 0, RAIL);
  const at = m.lin.length;
  for (const s of [-1, 1]) {
    m.line([s * W, 0.06, 0], [s * W, 0.06, L], RAIL); m.line([s * W, 0.8, 0], [s * W, 0.8, L], RAIL);
    m.line([s * W, 0.06, 0], [s * W, 0.8, 0], RAIL);
  }
  m.line([0, 0.05, 4], [0, 0.05, 18], DASH);
  m.line([-W, 0.05, 0], [W, 0.05, 0], CROSS);
  if (arch) {
    const dark: Vec3 = [0.09, 0.05, 0.14];
    for (const s of [-1, 1]) m.box(s * (W + 1.3), 0.02, 1, 1.3, 10, 1.3, dark, 0.1, 0, PINK);
    m.box(0, 10, 1, 2 * W + 3.9, 1.1, 1.3, dark, 0.1, 0, PINK);
  }
  lit(at);
  return m;
}
const TILES = Array.from({ length: VARIANTS }, (_, v) => tileMesh(v, v % 3 === 0));
const PLAIN = Array.from({ length: VARIANTS }, (_, v) => tileMesh(v, false));

/** A straight run of road: tile k covers k*L to (k+1)*L along it, from tile k0 on. No arches in the six tiles from `gap`. */
interface Frame { x: number; y: number; z: number; yaw: number; k0: number; gap: number; /** the road stops here: a ramp left it, and the road it leads to runs right above or below */ cut?: number }
interface Pose { x: number; y: number; z: number; yaw: number; pitch: number }
type Kind = "l" | "r" | "u" | "d" | "b";
/** The piece of road an answer calls up: it leaves `from` at s0 and is `len` long. */
interface Branch { kind: Kind; from: Frame; s0: number; len: number; end: Frame; age: number }

const KINDS: Kind[] = ["l", "r", "u", "d", "b"];

function framePose(f: Frame, s: number): Pose {
  return { x: f.x + Math.sin(f.yaw) * s, y: f.y, z: f.z + Math.cos(f.yaw) * s, yaw: f.yaw, pitch: 0 };
}
function branchPose(b: Branch, u: number): Pose {
  const p = framePose(b.from, b.s0);
  if (b.kind === "l" || b.kind === "r") {
    const g = b.kind === "l" ? 1 : -1, yaw = p.yaw + (g * u) / TURN_R;
    return { x: p.x + g * TURN_R * (Math.cos(p.yaw) - Math.cos(yaw)), y: p.y, z: p.z + g * TURN_R * (Math.sin(yaw) - Math.sin(p.yaw)), yaw, pitch: 0 };
  }
  if (b.kind === "b") return framePose(b.from, b.s0 + u);
  const g = b.kind === "u" ? 1 : -1, t = clamp(u / b.len, 0, 1), q = framePose(b.from, b.s0 + u);
  q.y += g * RAMP_H * t * t * (3 - 2 * t);
  q.pitch = -Math.atan((g * RAMP_H * 6 * t * (1 - t)) / b.len);
  return q;
}

/** On the road the engines burn low and red, like tail lights; the levels are where they run white. */
const TAIL: Vec3 = [1, 0.07, 0.04];
const ship = shipMesh(TEALS[0], undefined, TAIL), tank = shipMesh(ENEMY_RED), redBolt = boltMesh(EBOLT);
const NONE: Controls = { thrust: 0, turn: 0, strafe: 0, fire: false, jump: false, hyper: false };
const ease = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const $ = (id: string) => document.getElementById(id) as HTMLElement;

export class Quiz {
  // ---- the road and the craft on it
  private cur: Frame = { x: 0, y: 0, z: 0, yaw: 0, k0: -1e9, gap: -1e9 };
  private olds: Frame[] = [];
  private branches: Branch[] = [];
  private active: Branch | null = null;
  private s = 0;
  private t = 0;
  private car: Pose = framePose(this.cur, 0);
  private lat = 0; private lift = 0; private nose = 0; private roll = 0; private wob = 0;
  private camYaw = 0; private camY = 0; private camBack = 9.5; private camUp = 5.4;
  private boost = 0; private boostT = 0;
  private shake = 0;
  private fx = new Fx();
  hit = 0; flash = 0;

  // ---- the questions
  private phase: "idle" | "ask" | "move" | "tank" | "why" | "gap" = "idle";
  private q: Question | null = null;
  /** The choices as shown, A to E, and which of them is right. */
  private slots: string[] = [];
  private answer = 0;
  private sel = -2; private chosen = 0;
  private ok = true;
  private asked = new Set<string>();
  private right = 0; private wrong = 0;
  /** Log odds of "knows the words" against "guessing". */
  private odds = 0;
  private wait = 0; private fireHeld = true;
  private tankT = 0; private tankSide = 1; private fired = false; private struck = false;
  private idleT = 4;
  onDone: (r: QuizResult) => void = () => {};

  get asking() { return this.phase !== "idle"; }
  /** 0..1, for the music: how far toward a pass. */
  get heat() { return this.asking ? clamp(this.meter(), 0, 1) : 0; }

  begin() {
    this.right = this.wrong = 0; this.odds = 0; this.asked.clear();
    $("quiz").classList.add("on"); $("q-meter").classList.add("on");
    this.next();
  }
  /** Back to cruising with nothing asked. */
  stop() {
    this.phase = "idle"; this.idleT = 3;
    $("quiz").classList.remove("on"); $("q-meter").classList.remove("on"); $("q-why").classList.remove("on");
  }

  private verdict(): QuizResult["verdict"] | null {
    const know = 1 / (1 + Math.exp(-this.odds));
    if (1 - know >= SURE_GUESSING) return "guess";
    return this.right >= RUN ? "pass" : null;
  }
  /** Where the needle stands: it climbs to 1 as the run is completed, and sinks to 0 as the answers look like guesses. */
  private meter() {
    const lo = -Math.log(SURE_GUESSING / (1 - SURE_GUESSING));
    return 0.3 * clamp(1 - this.odds / lo, 0, 1) + 0.7 * (this.right / RUN);
  }

  private next() {
    const q = (this.q = pickQuestion(this.asked));
    this.asked.add(q.key);
    const order = q.choices.map((_, i) => i);
    if (!q.fixed) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    this.slots = order.map((i) => q.choices[i]);
    this.answer = q.fixed ? q.right ?? 0 : order.indexOf(0);
    const box = $("q-text"), [before, ...rest] = q.text.split("___");
    box.textContent = "";
    const size = q.text.length + this.slots.join("").length * 0.6;
    box.className = size > 420 ? "longer" : size > 200 ? "long" : "";
    const blank = document.createElement("span");
    blank.className = "blank"; blank.id = "q-blank";
    box.append(before);
    if (rest.length) box.append(blank, rest.join("___")); // (a question about a word already in the text has no gap)
    $("q-why").classList.remove("on"); $("q-choices").style.display = "";
    // answers that are whole sentences are listed, not laid out as a cross
    $("q-choices").classList.toggle("list", this.slots.some((c) => c.length > 30));
    box.scrollTop = 0;
    for (let i = 0; i < 5; i++) {
      const ch = $("ch" + i);
      ch.className = "ch " + KINDS[i];
      ch.style.display = i < this.slots.length ? "" : "none";
      ch.querySelector("span")!.textContent = this.slots[i] ?? "";
    }
    this.showMeter();
    this.phase = "ask"; this.wait = 0.12; this.sel = -2;
  }

  private showMeter() { $("q-fill").style.left = clamp(this.meter(), 0, 1) * 100 + "%"; }

  /** Which choice the stick is asking for: a direction, or the middle one when it is let go. -1 = no such choice. */
  private pointed(c: Controls): number {
    const ax = Math.abs(c.turn), ay = Math.abs(c.thrust);
    const i = Math.max(ax, ay) < 0.35 ? 4 : ax >= ay ? (c.turn < 0 ? 0 : 1) : c.thrust > 0 ? 2 : 3;
    return i < this.slots.length ? i : -1;
  }

  /** An answer tapped on the screen: the same as pointing at it and firing. */
  choose(i: number) { if (this.phase === "ask" && this.wait <= 0 && i >= 0 && i < this.slots.length) this.commit(i); }
  /** The explanation tapped: on with the next question. */
  dismiss() { if (this.phase === "why" && this.wait <= 0) { $("q-why").classList.remove("on"); this.phase = "gap"; this.wait = 0; } }

  private commit(i: number) {
    const q = this.q!, ok = (this.ok = i === this.answer), n = this.slots.length;
    if (ok) this.right++; else this.wrong++;
    this.odds += ok ? Math.log(P_KNOW * n) : Math.log((1 - P_KNOW) / (1 - 1 / n));
    recordAnswer(q.key, ok);
    for (let j = 0; j < n; j++) $("ch" + j).className = "ch " + KINDS[j] + (j === this.answer ? " good" : j === i ? " bad" : " dim");
    const blank = document.getElementById("q-blank");
    if (blank) { blank.textContent = this.slots[this.answer]; blank.classList.add("filled"); }
    this.chosen = i;
    this.showMeter();
    if (ok) { sfx.goal(); this.flash = Math.max(this.flash, 0.12); } else sfx.dry();
    this.launch(KINDS[i]);
    this.phase = "move";
  }

  // -------------------------------------------------------------------------
  // update
  // -------------------------------------------------------------------------

  /** Call up the piece of road for an answer, a little way ahead. */
  private launch(kind: Kind) {
    const from = this.cur, s0 = this.s + SPEED * 0.14;
    const len = kind === "b" ? BOOST_LEN : kind === "u" || kind === "d" ? RAMP_LEN : TURN_R * TURN_A;
    const b: Branch = { kind, from, s0, len, end: from, age: 0 };
    if (kind !== "b") {
      const e = branchPose(b, len);
      b.end = { x: e.x, y: e.y, z: e.z, yaw: e.yaw, k0: 0, gap: -1e9 };
      from.gap = Math.floor(s0 / L);
      if (kind === "u" || kind === "d") from.cut = s0;
    } else this.boostT = 0.7;
    this.active = b;
    this.branches.push(b);
    if (this.branches.length > 3) this.branches.shift();
    sfx.warp(0.5);
  }

  update(dt: number, c: Controls = NONE) {
    this.t += dt;
    this.hit = Math.max(0, this.hit - dt * 2.2);
    this.shake = Math.max(0, this.shake - dt * 2.5);
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.wob = Math.max(0, this.wob - dt * 2.5);

    // ---- along the road
    this.boostT = Math.max(0, this.boostT - dt);
    this.boost += ((this.boostT > 0.25 ? 1 : 0) - this.boost) * Math.min(1, dt * 7);
    this.s += SPEED * (1 + this.boost * 0.9) * dt;
    for (const b of this.branches) b.age += dt;
    const b = this.active;
    if (b && this.s >= b.s0 + b.len) {
      if (b.kind !== "b") {
        this.olds.push(this.cur);
        if (this.olds.length > 2) this.olds.shift();
        this.cur = b.end; this.s -= b.s0 + b.len;
      }
      this.active = null;
    }
    const on = this.active && this.active.kind !== "b" && this.s >= this.active.s0 ? this.active : null;
    const p = (this.car = on ? branchPose(on, this.s - on.s0) : framePose(this.cur, this.s));
    if (Math.abs(p.x) + Math.abs(p.y) + Math.abs(p.z) > 6000) this.shift(-p.x, -p.y, -p.z);

    // ---- the questions
    let want = -1;
    if (this.phase === "ask") {
      this.wait -= dt;
      want = this.pointed(c);
      if (want !== this.sel) {
        this.sel = want;
        for (let i = 0; i < this.slots.length; i++) $("ch" + i).classList.toggle("sel", i === want);
      }
      if (c.fire && !this.fireHeld && this.wait <= 0) { if (want >= 0) this.commit(want); else sfx.dry(); }
    } else if (this.phase === "move") {
      if (!this.active) {
        if (this.ok) { this.phase = "gap"; this.wait = 0.05; }
        else { this.phase = "tank"; this.tankT = 0; this.fired = this.struck = false; this.tankSide = Math.random() < 0.5 ? 1 : -1; }
      }
    } else if (this.phase === "tank") {
      this.tankT += dt;
      if (!this.fired && this.tankT >= 0.42) { this.fired = true; sfx.enemyShoot(1); }
      if (!this.struck && this.tankT >= 0.52) {
        this.struck = true; this.hit = 1; this.shake = 0.9; this.wob = 1; sfx.hit();
        this.sparks(EBOLT, 34);
      }
      if (this.tankT >= 1) {
        // the reason, if the question came with one, stays up until fire is let go and pressed again
        const why = this.q?.why, parts = why ? [why[this.answer], why[this.chosen]].filter(Boolean) : [];
        if (parts.length) {
          const box = $("q-why");
          box.textContent = "";
          parts.forEach((t, n) => { const p = document.createElement("p"); p.textContent = t; p.className = n ? "bad" : "good"; box.appendChild(p); });
          box.scrollTop = 0; box.classList.add("on"); $("q-choices").style.display = "none";
          this.phase = "why"; this.wait = 0.5;
        } else { this.phase = "gap"; this.wait = 0; }
      }
    } else if (this.phase === "why") {
      this.wait -= dt;
      if (c.fire && !this.fireHeld && this.wait <= 0) { $("q-why").classList.remove("on"); this.phase = "gap"; this.wait = 0; }
    } else if (this.phase === "gap") {
      if ((this.wait -= dt) <= 0) {
        const v = this.verdict();
        if (v) { this.stop(); this.onDone({ verdict: v, right: this.right, wrong: this.wrong }); }
        else this.next();
      }
    } else if (!this.active && (this.idleT -= dt) <= 0) {
      // nobody playing: show off what the road can do
      this.idleT = 4 + Math.random() * 4;
      this.launch(KINDS[Math.floor(Math.random() * 5)]);
    }
    this.fireHeld = c.fire;

    // ---- the craft leans the way the stick points, and into whatever it is driving
    const k = Math.min(1, dt * 8), turning = on && (on.kind === "l" || on.kind === "r") ? (on.kind === "l" ? 1 : -1) : 0;
    this.lat += ((want === 0 ? 2.4 : want === 1 ? -2.4 : 0) - this.lat) * k;
    this.lift += ((want === 2 ? 1.5 : want === 3 ? -0.35 : 0) - this.lift) * k;
    this.nose += ((want === 2 ? -0.14 : want === 3 ? 0.1 : -0.03 - this.boost * 0.05) - this.nose) * k;
    this.roll += (-turning * 0.38 - (want === 0 ? 0.16 : want === 1 ? -0.16 : 0) - this.roll) * k;

    // ---- things that only show how fast it is all going
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw), v = SPEED * (1 + this.boost * 0.9);
    for (let n = dt * 55; n > 0; n--) {
      if (n < 1 && Math.random() > n) break;
      const d = 180 + Math.random() * 420, side = (Math.random() < 0.5 ? -1 : 1) * (11 + Math.random() * 50);
      this.fx.spark(p.x + fx * d + fz * side, p.y - 6 + Math.random() * 26, p.z + fz * d - fx * side, 0, 0, 0, [0.55, 0.65, 1], 3.2, 0.14);
    }
    if (Math.random() < dt * 70) {
      const o = Math.random() < 0.5 ? 0.42 : -0.42, c2 = this.craft();
      this.fx.spark(c2[0] - fx * 2.6 - fz * o, c2[1] + 0.45, c2[2] - fz * 2.6 + fx * o, fx * (v - 14), (Math.random() - 0.5) * 2, fz * (v - 14), TAIL, 0.3, 0.2);
    }
    this.fx.update(dt);

    // ---- camera
    this.camYaw += angDiff(p.yaw, this.camYaw) * Math.min(1, dt * 6);
    this.camY += (p.y - this.camY) * Math.min(1, dt * 7);
    const far = this.phase === "tank";
    this.camBack += ((far ? 21 : 9.5 + this.boost * 3) - this.camBack) * Math.min(1, dt * 6);
    this.camUp += ((far ? 7.5 : 5.4) - this.camUp) * Math.min(1, dt * 6);
  }

  /** Sparks that keep up with the craft. */
  private sparks(col: Vec3, n: number) {
    const p = this.car, c = this.craft(), v = SPEED * (1 + this.boost * 0.9), vx = Math.sin(p.yaw) * v, vz = Math.cos(p.yaw) * v;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, k = 4 + Math.random() * 16, life = 0.3 + Math.random() * 0.6;
      this.fx.spark(c[0], c[1] + 0.6, c[2], vx + Math.sin(a) * k, (Math.random() - 0.2) * k, vz + Math.cos(a) * k, col, life, 0.12 + Math.random() * 0.2, 20);
    }
  }

  /** Keep the numbers small: move everything so the craft is at the origin again. */
  private shift(dx: number, dy: number, dz: number) {
    const frames = new Set<Frame>([this.cur, ...this.olds]);
    for (const b of this.branches) { frames.add(b.from); frames.add(b.end); }
    for (const f of frames) { f.x += dx; f.y += dy; f.z += dz; }
    for (const s of this.fx.sparks) { s.x += dx; s.y += dy; s.z += dz; }
    this.car.x += dx; this.car.y += dy; this.car.z += dz;
    this.camY += dy;
  }

  // -------------------------------------------------------------------------
  // draw
  // -------------------------------------------------------------------------

  /** Where the hull is drawn: on the road, pushed over by the stick. */
  private craft(): Vec3 {
    const p = this.car;
    return [p.x + Math.cos(p.yaw) * this.lat, p.y + 0.6 + this.lift + Math.sin(this.t * 2.6) * 0.1, p.z - Math.sin(p.yaw) * this.lat];
  }

  private camera(aspect: number): Camera {
    const p = this.car;
    let fov = 1.25 + this.boost * 0.3;
    if (aspect < 1) fov = Math.min(1.9, 2 * Math.atan((Math.tan(fov / 2) / Math.max(0.5, aspect)) * 0.8));
    const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw), sh = this.shake + this.hit * 0.5;
    const jx = (Math.random() - 0.5) * sh * 1.2, jy = (Math.random() - 0.5) * sh * 0.9;
    return {
      eye: [p.x - fx * this.camBack - fz * jx, this.camY + this.camUp + jy, p.z - fz * this.camBack + fx * jx],
      target: [p.x + fx * 12, p.y + 1.7 + jy * 0.5, p.z + fz * 12],
      up: [0, 1, 0], fov, fogScale: 1.5,
    };
  }

  private drawFrame(r: Renderer, f: Frame, current: boolean) {
    const p = this.car, fx = Math.sin(f.yaw), fz = Math.cos(f.yaw);
    const sp = (p.x - f.x) * fx + (p.z - f.z) * fz, side = Math.abs((p.x - f.x) * fz - (p.z - f.z) * fx);
    if (side > 640) return;
    const reach = current ? AHEAD * L : Math.sqrt(640 * 640 - side * side);
    let k1 = Math.floor((sp + reach) / L);
    if (f.cut !== undefined) {
      // whole tiles up to the fork, then a bare strip of deck: no piers, towers or arches past it
      const kc = Math.floor(f.cut / L), at = (s: number, side: number, up: number): Vec3 => [f.x + fx * s + fz * side * W, f.y + up, f.z + fz * s - fx * side * W];
      k1 = Math.min(k1, kc - 1);
      if (f.cut > kc * L + 0.01 && sp - f.cut < 700) {
        const a = at(kc * L, 1, 0), c = at(kc * L, -1, 0), d = at(f.cut, -1, 0), e = at(f.cut, 1, 0);
        r.tri(a, c, d, ROAD, 0.2); r.tri(a, d, e, ROAD, 0.2);
        for (const s of [1, -1]) for (const y of [0.06, 0.8]) r.line(at(kc * L, s, y), at(f.cut, s, y), RAIL, 1);
      }
    }
    for (let k = Math.max(f.k0, Math.floor((sp - (current ? 2 * L : 100)) / L)); k <= k1; k++) {
      const v = ((k % VARIANTS) + VARIANTS) % VARIANTS;
      r.mesh((k >= f.gap && k < f.gap + 6 ? PLAIN : TILES)[v], model(f.x + fx * k * L, f.y, f.z + fz * k * L, f.yaw));
    }
  }

  /** The piece an answer called up, in gold, building itself outward from the fork. */
  private drawBranch(r: Renderer, b: Branch) {
    const fresh = clamp(1 - b.age / 1.6, 0, 1);
    if (b.kind === "b") {
      // hoops to fly through
      for (let i = 0; i < 4; i++) {
        if (b.age < i * 0.05) break;
        const p = branchPose(b, 8 + i * 28), rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw), rad = 7.5;
        const at = (j: number): Vec3 => { const a = (j / 6) * TAU; return [p.x + rx * Math.sin(a) * rad, p.y + 3.4 + Math.cos(a) * rad, p.z + rz * Math.sin(a) * rad]; };
        for (let j = 0; j < 6; j++) {
          r.line(at(j), at(j + 1), GOLD, 1.2 + fresh);
          r.addTri([p.x, p.y + 3.4, p.z], at(j), at(j + 1), GOLD, 0.05 + fresh * 0.12);
        }
      }
      return;
    }
    const n = 12, edge = (u: number, side: number, up: number): Vec3 => {
      const p = branchPose(b, u);
      return [p.x + Math.cos(p.yaw) * side * W, p.y + up, p.z - Math.sin(p.yaw) * side * W];
    };
    for (let i = 0; i < n; i++) {
      if (b.age < i * 0.011) break;
      const u0 = (b.len * i) / n, u1 = (b.len * (i + 1)) / n;
      const a = edge(u0, 1, 0.02), c = edge(u0, -1, 0.02), d = edge(u1, -1, 0.02), e = edge(u1, 1, 0.02);
      r.tri(a, c, d, ROAD, 0.25); r.tri(a, d, e, ROAD, 0.25);
      r.addQuad(a, c, d, e, GOLD, 0.03 + fresh * 0.16);
      r.line(a, c, GOLD, 0.7 + fresh);
      for (const s of [1, -1]) for (const y of [0.08, 0.8]) r.line(edge(u0, s, y), edge(u1, s, y), GOLD, 1.1 + fresh);
      // chevrons pointing the way
      const tip = edge(u1 - 1, 0, 0.07);
      r.line(edge(u0 + 2, 0.45, 0.07), tip, GOLD, 0.8); r.line(edge(u0 + 2, -0.45, 0.07), tip, GOLD, 0.8);
    }
  }

  draw(r: Renderer) {
    r.begin();
    r.setCamera(this.camera(r.width / r.height));
    this.drawFrame(r, this.cur, true);
    for (const f of this.olds) this.drawFrame(r, f, false);
    for (const b of this.branches) if (b.age < 9) this.drawBranch(r, b);

    const p = this.car, c = this.craft(), fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    r.mesh(ship, model(c[0], c[1], c[2], p.yaw, p.pitch + this.nose, this.roll + Math.sin(this.t * 38) * this.wob * 0.22));
    r.glow(c[0] - fx * 2.75, c[1] + 0.5, c[2] - fz * 2.75, 0.8 + this.boost * 0.9, TAIL, 0.5 + this.boost * 0.4);

    if (this.phase === "tank") {
      // up from behind, one shot, and away again
      const T = this.tankT, back = T < 0.3 ? lerp(46, 11, ease(T / 0.3)) : T < 0.62 ? 11 : lerp(11, 70, ((T - 0.62) / 0.38) ** 2);
      const side = this.tankSide * 3.4, x = c[0] - fx * back + fz * side, z = c[2] - fz * back - fx * side, y = p.y + 0.6;
      const aim = Math.atan2(c[0] - x, c[2] - z);
      r.mesh(tank, model(x, y, z, aim, p.pitch, 0), 1, T > 0.4 && T < 0.56 ? 1.2 : 0);
      r.glow(x - Math.sin(aim) * 2.75, y + 0.5, z - Math.cos(aim) * 2.75, 0.9, [1, 0.5, 0.2], 0.45);
      const u = (T - 0.42) / 0.1;
      if (u >= 0 && u < 1) {
        const bx = lerp(x + Math.sin(aim) * 3.4, c[0], u), bz = lerp(z + Math.cos(aim) * 3.4, c[2], u);
        r.mesh(redBolt, model(bx, y + 0.7, bz, aim, 0, this.t * 9), 1.6);
        r.glow(bx, y + 0.7, bz, 1.6, EBOLT, 0.4);
      }
    }
    this.fx.draw(r);
  }
}
