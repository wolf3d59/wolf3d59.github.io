// The simulation. Trust-based co-op, same recipe as the lobbylink examples:
// every client simulates its own craft and decides when *it* was hit; the
// lowest-id player ("host") simulates the enemies and owns the clock.

import { SECTION_SECONDS } from "./sky.js";
import { Vec3, TAU, angDiff, clamp, model, project } from "./math.js";
import { ENEMY_RED, Mesh, TEALS, boltMesh, shipMesh } from "./mesh.js";
import { GOAL_RADIUS, Level, NAV_FAR, Nav, Pt, PAD_HALF, World, blocked, buildNav, buildWorld, clearLine, navDist, navField, navSteer, resolveCircle } from "./level.js";
import { Camera, Renderer } from "./renderer.js";
import { Fx } from "./fx.js";
import { GATE, GOLD, HEAL, buildStatic, drawFloaters, drawGoal, drawPortal, drawTiles, padMesh } from "./scene.js";
import * as C from "./classic.js";
import { Controls } from "./input.js";
import { Net } from "./net.js";
import { sfx } from "./audio.js";

const SHIP_R = 1.7;
const ACCEL = 58, TURN = 2.3;
const BOLT_SPEED = 130, BOLT_LIFE = 1.5, FIRE_CD = 0.2;
const EBOLT_SPEED = 70, EBOLT_LIFE = 2.6, EBOLT_DMG = 14;
const ENEMY_RESPAWN = 24, ENEMY_SIGHT = 95;
const ELITE_GREEN: Vec3 = [0.25, 1.0, 0.4];

/** Points spent on each of ammo / speed / armor, 1..4 each. */
export interface Loadout { ammo: number; speed: number; armor: number }
export const LOADOUT_POINTS = 6;
export const AMMO_FOR = [0, 16, 28, 40, 52];
export const SPEED_FOR = [0, 0.85, 1, 1.15, 1.3];
export const HULL_FOR = [0, 70, 100, 135, 170];
const RESPAWN = 3.5;
/** Seconds to stay in the portal, so that nobody goes through by accident. */
const PORTAL_HOLD = 1.1, PORTAL_R = 5;
/** A supply tile is absorbed by whoever touches it first: one-off, shared by the whole team. */
export const PAD_AMMO = 10, PAD_HULL = 25;
const GREEN: Vec3 = [0.25, 1.0, 0.3];
const EBOLT: Vec3 = [1.0, 0.4, 0.15];

interface Body { x: number; z: number; vx: number; vz: number; yaw: number; roll: number; pitch: number; thr: number; /** height above the ground, in a jump */ y?: number }

interface Remote extends Body {
  id: number; name: string; hp: number; alive: boolean;
  tx: number; tz: number; tyaw: number; seen: number; fresh: boolean;
}
interface Enemy extends Body {
  hp: number; alive: boolean; respawn: number; home: { x: number; z: number };
  wx: number; wz: number; wt: number; think: number; target: number; cd: number; flash: number;
  /** Elites are black with green outlines and take two hits. */
  elite: boolean;
  /** Seconds left of hunting the target after losing sight of it. */
  alert: number; sees: boolean;
  /** Classic: how many more times it comes back. */
  returns: number;
  tx: number; tz: number; tyaw: number;
}
interface Bolt { x: number; z: number; dx: number; dz: number; yaw: number; speed: number; life: number; enemy: boolean; mine: boolean; owner: number }

const greenBolt = boltMesh(GREEN);
const redBolt = boltMesh(EBOLT);
const enemyMesh = shipMesh(ENEMY_RED);
const eliteMesh = shipMesh([0.02, 0.02, 0.03], ELITE_GREEN);
const MEAN_ORANGE: Vec3 = [1.0, 0.55, 0.08];
const meanMesh = shipMesh(MEAN_ORANGE);
/** In the levels the players' engines run white hot. */
const WHITE_HOT: Vec3 = [1, 0.98, 0.92];
const teal: Mesh[] = TEALS.map((c) => shipMesh(c, undefined, WHITE_HOT));

export class Game {
  world: World;
  fx = new Fx();
  me: Body & { hp: number; alive: boolean; respawn: number; safe: number; cd: number; ammo: number };
  maxHp: number; maxAmmo: number; private accel: number;
  private nav: Nav | null = null;
  private homeF: (Uint16Array | undefined)[] = [];
  private fields = new Map<number, { f: Uint16Array; age: number }>();
  private camDist = 9.5;
  myId: number;
  remotes = new Map<number, Remote>();
  enemies: Enemy[] = [];
  bolts: Bolt[] = [];
  collected: boolean[];
  /** Supply tiles already absorbed (by anyone). */
  padsTaken: boolean[];
  /** Where the tiles are now: classic recharges move on each time they are used. */
  pads: Pt[];
  private padUses: number[];
  /** Classic mode only: the rules of this level and what my craft has going on. */
  classic: { rules: C.RobotRules; speed: number; energy: number; air: number; held: boolean; repair: number; gate: number; acid: number } | null = null;
  elapsed = 0;
  /** time-of-day section this level began in, and where the sky is now */
  sky0 = 0;
  get skyPhase() { return this.sky0 + (this.elapsed + this.wonFor) / SECTION_SECONDS; }
  won = false;
  finish = 0;
  wonFor = 0;
  hitPulse = 0;
  shake = 0;
  flash = 0;
  private camYaw = 0;
  private camX = 0; private camZ = 0;
  private t = 0;
  private sendS = 0; private sendE = 0;
  private staticDirty = true;
  /** How long I have been in the portal; negative = just came out of it, so it waits until I leave. */
  private portalT = 0;
  onPortal: () => void = () => {};
  /** One life: being destroyed ends the level instead of costing a few seconds. */
  oneLife = false;
  lost = false;
  lostFor = 0;
  onToast: (text: string, color?: string) => void = () => {};

  constructor(public level: Level, public net: Net | null, public name: string, public gen: number, loadout: Loadout = { ammo: 2, speed: 2, armor: 2 }, vehicle: C.Vehicle = C.VEHICLES[0]) {
    const lv = (v: number) => clamp(Math.round(v) || 2, 1, 4);
    this.maxAmmo = AMMO_FOR[lv(loadout.ammo)]; this.accel = ACCEL * SPEED_FOR[lv(loadout.speed)]; this.maxHp = HULL_FOR[lv(loadout.armor)];
    if (level.classic) {
      this.classic = { rules: C.robotRules(level.classic), speed: C.vehicleSpeed(vehicle), energy: C.ENERGY, air: 0, held: false, repair: 0, gate: -1, acid: 0 };
      this.maxAmmo = vehicle.ammo * C.ROUNDS_PER_AMMO; this.maxHp = vehicle.shields;
    }
    this.world = buildWorld(level);
    this.myId = net ? net.selfId : 0;
    this.collected = level.goals.map(() => false);
    this.padsTaken = level.pads.map(() => false);
    this.pads = level.pads.map((p) => ({ ...p })); this.padUses = level.pads.map(() => 0);
    this.me = { x: 0, z: 0, vx: 0, vz: 0, yaw: 0, roll: 0, pitch: 0, thr: 0, hp: this.maxHp, alive: true, respawn: 0, safe: 0, cd: 0, ammo: this.maxAmmo };
    this.spawnMe();
    this.camYaw = this.me.yaw; this.camX = this.me.x; this.camZ = this.me.z;
    const rules = this.classic?.rules, isElite = (i: number) => rules ? i >= level.enemies.length - rules.mean : i % 4 === 3;
    this.enemies = level.enemies.map((h, i) => ({
      x: h.x, z: h.z, vx: 0, vz: 0, yaw: (i * 2.4) % TAU, roll: 0, pitch: 0, thr: 0,
      hp: rules ? rules.hits[isElite(i) ? 1 : 0] : isElite(i) ? 2 : 1, elite: isElite(i), returns: rules ? rules.returns[isElite(i) ? 1 : 0] : 0, alert: 0, sees: false, alive: true, respawn: 0, home: h, wx: h.x, wz: h.z, wt: 0, think: Math.random() * 0.3, target: -1, cd: 1 + Math.random(), flash: 0,
      tx: h.x, tz: h.z, tyaw: 0,
    }));
  }

  get isHost() { return !this.net || this.net.isHost(); }
  get mask() { let m = 0; this.collected.forEach((c, i) => { if (c) m |= 1 << i; }); return m; }
  /** Absorbed tiles as a string of 0/1, for syncing. */
  get padBits() { return this.classic ? this.padUses.map((n) => (n % 36).toString(36)).join("") : this.padsTaken.map((t) => (t ? "1" : "0")).join(""); }
  /** Catch up with someone else's tiles. */
  syncPads(bits: string, quiet = false) {
    for (let i = 0; i < this.pads.length && i < bits.length; i++) {
      if (!this.classic) { if (bits[i] === "1") { if (quiet) this.padsTaken[i] = true; else this.takePad(i, false); } continue; }
      const n = parseInt(bits[i], 36), behind = (((n - this.padUses[i]) % 36) + 36) % 36;
      if (behind > 0 && behind < 18) { this.padUses[i] += behind - 1; this.takePad(i, false, quiet); }
    }
  }
  private enemyMesh(e: Enemy) { return !e.elite ? enemyMesh : this.classic ? meanMesh : eliteMesh; }
  private enemyCol(e: Enemy) { return !e.elite ? ENEMY_RED : this.classic ? MEAN_ORANGE : ELITE_GREEN; }
  get goalsLeft() { return this.collected.filter((c) => !c).length; }

  /** Coming back from the arenas: start at the portal instead of the spawn point. */
  startAtPortal() {
    const p = this.level.portal, m = this.me;
    if (!p) return;
    const at = resolveCircle(this.world, p.x + ((this.myId % 3) - 1) * 3, p.z, SHIP_R);
    m.x = this.camX = at.x; m.z = this.camZ = at.z; this.portalT = -1;
  }

  private spawnMe() {
    const s = this.level.spawn, m = this.me;
    m.x = s.x + ((this.myId % 3) - 1) * 5; m.z = s.z - Math.floor(this.myId / 3) * 7;
    const fix = resolveCircle(this.world, m.x, m.z, SHIP_R);
    m.x = fix.x; m.z = fix.z;
    m.vx = m.vz = 0; m.yaw = 0; m.hp = this.maxHp; m.ammo = this.maxAmmo; m.alive = true; m.safe = 2.5; m.y = 0;
    if (this.classic) Object.assign(this.classic, { energy: C.ENERGY, air: 0, repair: 0, gate: -1, acid: 0 });
  }

  // -------------------------------------------------------------------------
  // physics
  // -------------------------------------------------------------------------

  private stepBody(b: Body, thrust: number, turn: number, strafe: number, accel: number, dt: number): number {
    b.yaw -= turn * TURN * dt;
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), rx = -fz, rz = fx;
    const a = thrust * (thrust < 0 ? 0.6 : 1) * accel;
    b.vx += (fx * a + rx * strafe * accel * 0.7) * dt;
    b.vz += (fz * a + rz * strafe * accel * 0.7) * dt;
    let vf = b.vx * fx + b.vz * fz, vr = b.vx * rx + b.vz * rz;
    vf *= Math.exp(-1.1 * dt); vr *= Math.exp(-2.6 * dt);
    b.vx = fx * vf + rx * vr; b.vz = fz * vf + rz * vr;
    const res = resolveCircle(this.world, b.x + b.vx * dt, b.z + b.vz * dt, SHIP_R);
    b.x = res.x; b.z = res.z;
    let bump = 0;
    if (res.hit) {
      const vn = b.vx * res.nx + b.vz * res.nz;
      if (vn < 0) { b.vx -= res.nx * vn * 1.4; b.vz -= res.nz * vn * 1.4; bump = -vn; }
    }
    b.roll = 0; // no banking in turns: it read as jarring
    b.pitch += (-thrust * 0.07 - b.pitch) * Math.min(1, dt * 6);
    b.thr += (Math.max(0, thrust) - b.thr) * Math.min(1, dt * 8);
    return bump;
  }

  private fire(x: number, z: number, yaw: number, enemy: boolean, mine: boolean, owner = -1) {
    this.bolts.push({ owner, x, z, yaw, dx: Math.sin(yaw), dz: Math.cos(yaw), speed: this.classic ? C.SHOT_SPEED : enemy ? EBOLT_SPEED : BOLT_SPEED, life: this.classic ? C.SHOT_LIFE : enemy ? EBOLT_LIFE : BOLT_LIFE, enemy, mine });
    const d = Math.hypot(x - this.me.x, z - this.me.z), vol = clamp(1 - d / 150, 0, 1);
    if (vol > 0.02) (enemy ? sfx.enemyShoot : sfx.shoot)(mine ? 1 : vol * 0.7);
    this.fx.burst(x, 1.2, z, enemy ? EBOLT : GREEN, 3, 6);
  }

  private shipMatrix(b: Body, phase: number) {
    return model(b.x, (b.y ?? 0) + 0.6 + Math.sin(this.t * 2.6 + phase) * 0.1, b.z, b.yaw, b.pitch, b.roll);
  }

  private boom(x: number, z: number, big: number) {
    const d = Math.hypot(x - this.me.x, z - this.me.z), k = clamp(1 - d / 140, 0, 1);
    this.shake = Math.max(this.shake, k * big);
    this.flash = Math.max(this.flash, k * big * 0.22);
    sfx.derez(0.25 + k * 0.75);
  }

  private derezEnemy(e: Enemy) {
    if (!e.alive) return;
    e.alive = false; e.respawn = this.classic ? 8 : ENEMY_RESPAWN;
    this.fx.derez(this.enemyMesh(e), this.shipMatrix(e, 0), this.enemyCol(e), "explode", e.vx, e.vz);
    this.boom(e.x, e.z, 0.8);
  }

  private derezRemote(p: Remote, style: "explode" | "ascend") {
    this.fx.derez(teal[p.id % teal.length], this.shipMatrix(p, p.id), TEALS[p.id % TEALS.length], style, p.vx, p.vz);
    if (style === "explode") this.boom(p.x, p.z, 0.8);
  }

  private die() {
    const m = this.me;
    if (!m.alive) return;
    m.alive = false; m.respawn = RESPAWN; m.hp = 0;
    this.fx.derez(teal[this.myId % teal.length], this.shipMatrix(m, this.myId), TEALS[this.myId % TEALS.length], "explode", m.vx, m.vz);
    this.shake = 1.4; this.flash = 0.5;
    sfx.derez(1);
    this.net?.sure(["d"]);
    if (this.oneLife) this.lost = true;
    this.onToast("DEREZZED", "#ff5a4a");
  }

  private takePad(i: number, mine: boolean, quiet = false) {
    if (!Number.isInteger(i) || i < 0 || i >= this.padsTaken.length || this.padsTaken[i]) return;
    const p = this.pads[i];
    if (this.classic) this.pads[i] = C.rechargeSpot(this.world, i, ++this.padUses[i]);
    else this.padsTaken[i] = true;
    if (quiet) return;
    if (this.classic) this.fx.ring(this.pads[i].x, this.pads[i].z, HEAL, 8, 0.8);
    this.fx.burst(p.x, 0.5, p.z, HEAL, 40, 16, 0.8);
    this.fx.ring(p.x, p.z, HEAL, 12, 0.6);
    this.fx.column(p.x, p.z, HEAL, 0.5, 18, 2.5);
    if (mine) { sfx.pickup(); this.onToast(`+${PAD_AMMO} AMMO  +${this.classic ? "1 SHIELD" : PAD_HULL + " HULL"}`, "#4dff5a"); }
  }

  private collect(i: number, t: number, mine: boolean) {
    if (i < 0 || i >= this.collected.length || this.collected[i]) return;
    this.collected[i] = true;
    const g = this.level.goals[i];
    this.fx.burst(g.x, 3, g.z, GOLD, 60, 26, 0.7);
    this.fx.ring(g.x, g.z, GOLD, 30, 0.9);
    this.fx.ring(g.x, g.z, [1, 1, 1], 16, 0.5);
    this.fx.column(g.x, g.z, GOLD, 0.9, 150, 3);
    const near = Math.hypot(g.x - this.me.x, g.z - this.me.z) < 120;
    if (mine || near) { this.flash = Math.max(this.flash, 0.3); }
    sfx.goal();
    const left = this.goalsLeft;
    this.onToast(left ? `GOAL ${this.collected.length - left} / ${this.collected.length}` : "ALL GOALS FOUND", "#ffd040");
    if (left === 0) this.win(t);
  }

  private win(t: number) {
    if (this.won) return;
    this.won = true; this.finish = t; this.wonFor = 0;
    sfx.win();
    this.flash = 0.6;
    if (this.me.alive) {
      this.fx.derez(teal[this.myId % teal.length], this.shipMatrix(this.me, this.myId), TEALS[this.myId % TEALS.length], "ascend");
      this.me.alive = false;
    }
    for (const p of this.remotes.values()) if (p.alive) { this.derezRemote(p, "ascend"); p.alive = false; }
    for (const e of this.enemies) if (e.alive) { e.alive = false; this.fx.derez(this.enemyMesh(e), this.shipMatrix(e, 0), this.enemyCol(e), "explode"); }
    this.bolts = [];
  }

  // -------------------------------------------------------------------------
  // network
  // -------------------------------------------------------------------------

  onNet(from: number, m: any[]) {
    const n = (v: any) => (typeof v === "number" && isFinite(v) ? v : 0);
    switch (m[0]) {
      case "s": {
        if (m[1] !== this.gen) return;
        let p = this.remotes.get(from);
        if (!p) {
          p = { id: from, name: "", x: n(m[2]), z: n(m[3]), vx: 0, vz: 0, yaw: n(m[4]), roll: 0, pitch: 0, thr: 0, hp: 100, alive: false, tx: 0, tz: 0, tyaw: 0, seen: 0, fresh: true };
          this.remotes.set(from, p);
        }
        p.tx = n(m[2]); p.tz = n(m[3]); p.tyaw = n(m[4]); p.vx = n(m[5]); p.vz = n(m[6]); p.hp = n(m[7]);
        const alive = !!m[8] && !this.won;
        if (alive && !p.alive) { p.x = p.tx; p.z = p.tz; p.yaw = p.tyaw; if (!p.fresh) this.fx.ring(p.x, p.z, TEALS[p.id % TEALS.length], 10, 0.6); }
        p.alive = alive; p.fresh = false; p.seen = 0;
        p.name = String(m[11] ?? "").slice(0, 16);
        const mask = n(m[9]);
        for (let i = 0; i < this.collected.length; i++) if (mask & (1 << i)) this.collect(i, n(m[10]), false);
        if (this.net && from === this.net.hostId() && !this.won && Math.abs(n(m[10]) - this.elapsed) > 0.35) this.elapsed = n(m[10]);
        if (n(m[12]) > 0 && this.won) this.finish = Math.min(this.finish, n(m[12]));
        if (typeof m[13] === "string") this.syncPads(m[13]);
        p.y = clamp(n(m[14]), 0, 20);
        // through a gate or hyperspace: appear there instead of streaking across
        if (this.classic && Math.hypot(p.tx - p.x, p.tz - p.z) > 30) { p.x = p.tx; p.z = p.tz; p.yaw = p.tyaw; this.fx.ring(p.x, p.z, GATE, 10, 0.6); }
        break;
      }
      case "e": {
        if (m[1] !== this.gen || this.isHost || !this.net || from !== this.net.hostId() || !Array.isArray(m[2])) return;
        m[2].forEach((s: any, i: number) => {
          const e = this.enemies[i];
          if (!e || !Array.isArray(s)) return;
          e.tx = n(s[0]); e.tz = n(s[1]); e.tyaw = n(s[2]); e.hp = n(s[3]);
          if (e.hp > 0 && !e.alive && !this.won) { e.alive = true; e.x = e.tx; e.z = e.tz; e.yaw = e.tyaw; this.fx.ring(e.x, e.z, this.enemyCol(e), 10, 0.6); }
          else if (e.hp <= 0 && e.alive) this.derezEnemy(e);
        });
        break;
      }
      case "f": if (m[1] === this.gen && !this.won) this.fire(n(m[2]), n(m[3]), n(m[4]), false, false, from); break;
      case "ef": if (m[1] === this.gen && !this.won && !this.isHost) { this.fire(n(m[2]), n(m[3]), n(m[4]), true, false); const e = this.enemies[n(m[5])]; if (e) e.flash = 0.15; } break;
      case "g": if (m[1] === this.gen) this.collect(n(m[2]), n(m[3]), false); break;
      case "p": if (m[1] === this.gen && (!this.classic || m[3] === this.padUses[n(m[2])])) this.takePad(n(m[2]), false); break;
      case "d": { const p = this.remotes.get(from); if (p && p.alive) { this.derezRemote(p, "explode"); p.alive = false; } break; }
      case "ek": { const e = this.enemies[n(m[2])]; if (m[1] === this.gen && e) this.derezEnemy(e); break; }
    }
  }

  dropRemote(id: number) {
    const p = this.remotes.get(id);
    if (p && p.alive) this.derezRemote(p, "ascend");
    this.remotes.delete(id);
  }

  // -------------------------------------------------------------------------
  // update
  // -------------------------------------------------------------------------

  update(dt: number, c: Controls) {
    this.t += dt;
    const m = this.me, w = this.world;
    if (!this.won) this.elapsed += dt; else this.wonFor += dt;
    this.hitPulse = Math.max(0, this.hitPulse - dt * 1.15);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.flash = Math.max(0, this.flash - dt * 2.5);

    // --- my craft
    if (m.alive) {
      const bump = this.classic ? this.driveClassic(c, dt) : this.stepBody(m, c.thrust, c.turn, c.strafe, this.accel, dt);
      if (bump > 8) { this.shake = Math.max(this.shake, Math.min(0.6, bump / 60)); sfx.thud(Math.min(1, bump / 30)); this.fx.burst(m.x, 1, m.z, [1, 0.8, 0.5], 6, 10); }
      m.safe = Math.max(0, m.safe - dt);
      m.cd -= dt;
      if (m.alive && c.fire && m.cd <= 0 && (m.y ?? 0) < 1) {
        m.cd = this.classic ? C.FIRE_EVERY : FIRE_CD;
        if (m.ammo >= 1) {
          m.ammo -= 1;
          const x = m.x + Math.sin(m.yaw) * 3.4, z = m.z + Math.cos(m.yaw) * 3.4;
          this.fire(x, z, m.yaw, false, true, this.myId);
          this.net?.sure(["f", this.gen, +x.toFixed(2), +z.toFixed(2), +m.yaw.toFixed(3)]);
        } else sfx.dry();
      }
      const padHalf = this.classic ? C.RECHARGE_HALF : PAD_HALF;
      for (let i = 0; m.alive && i < this.pads.length; i++) {
        const p = this.pads[i];
        // absorbed on touch, but only if it would do some good
        if (this.padsTaken[i] || Math.abs(m.x - p.x) > padHalf || Math.abs(m.z - p.z) > padHalf) continue;
        if (m.hp >= this.maxHp && m.ammo >= this.maxAmmo) continue;
        m.hp = Math.min(this.maxHp, m.hp + (this.classic ? 1 : PAD_HULL));
        m.ammo = Math.min(this.maxAmmo, m.ammo + PAD_AMMO);
        this.net?.sure(["p", this.gen, i, this.padUses[i]]);
        this.takePad(i, true);
      }
      for (let i = 0; m.alive && i < this.level.goals.length; i++) {
        const g = this.level.goals[i];
        if (!this.collected[i] && Math.hypot(m.x - g.x, m.z - g.z) < GOAL_RADIUS + 1) {
          const at = +this.elapsed.toFixed(2);
          this.net?.sure(["g", this.gen, i, at]);
          this.collect(i, at, true);
        }
      }
      const gate = this.level.portal;
      if (gate && m.alive && !this.won) {
        if (Math.hypot(m.x - gate.x, m.z - gate.z) > PORTAL_R) this.portalT = 0;
        else if (this.portalT >= 0) {
          if (this.portalT === 0) { this.onToast("HOLD FOR CLASSIC", "#c98bff"); sfx.jump(); }
          this.portalT += dt;
          if (this.portalT >= PORTAL_HOLD) { this.portalT = -1; sfx.warp(); this.onPortal(); return; }
        }
      }
    } else if (this.lost) this.lostFor += dt;
    else if (!this.won) {
      m.respawn -= dt;
      if (m.respawn <= 0) {
        this.spawnMe();
        sfx.respawn();
        this.fx.ring(m.x, m.z, TEALS[this.myId % TEALS.length], 14, 0.8);
        this.fx.column(m.x, m.z, TEALS[this.myId % TEALS.length], 0.7, 40, 2);
      }
    }
    if (m.alive) this.thrusterTrail(m, [1, 1, 1], dt);

    // --- other players (dead-reckon, ease toward the last snapshot)
    for (const p of this.remotes.values()) {
      p.seen += dt;
      p.tx += p.vx * dt; p.tz += p.vz * dt;
      const k = Math.min(1, dt * 10);
      const turn = angDiff(p.tyaw, p.yaw);
      p.x += (p.tx - p.x) * k; p.z += (p.tz - p.z) * k; p.yaw += turn * k;
      p.thr = clamp(Math.hypot(p.vx, p.vz) / 40, 0, 1);
      if (p.alive) this.thrusterTrail(p, [0.5, 1, 1], dt);
    }
    for (const [id, p] of this.remotes) if (p.seen > 8) { void p; this.dropRemote(id); }

    // --- enemies
    if (this.isHost) (this.classic ? this.runRobots(dt) : this.runEnemies(dt));
    else for (const e of this.enemies) {
      if (!e.alive) continue;
      const k = Math.min(1, dt * 8), ox = e.x, oz = e.z;
      e.x += (e.tx - e.x) * k; e.z += (e.tz - e.z) * k;
      e.vx = (e.x - ox) / Math.max(dt, 1e-3); e.vz = (e.z - oz) / Math.max(dt, 1e-3);
      const turn = angDiff(e.tyaw, e.yaw);
      e.yaw += turn * k;
      e.thr = clamp(Math.hypot(e.vx, e.vz) / 25, 0, 1);
    }
    for (const e of this.enemies) { e.flash = Math.max(0, e.flash - dt); if (e.alive) this.thrusterTrail(e, e.elite ? this.enemyCol(e) : [1, 0.5, 0.2], dt); }

    // --- bolts
    for (const b of this.bolts) {
      b.life -= dt;
      const step = b.speed * dt, n = Math.max(1, Math.ceil(step / 1.5));
      for (let i = 0; i < n && b.life > 0; i++) {
        b.x += (b.dx * step) / n; b.z += (b.dz * step) / n;
        if (blocked(w, b.x, b.z, 0.45, false, true)) { b.life = 0; this.fx.burst(b.x, 1.3, b.z, b.enemy ? EBOLT : GREEN, 10, 12); break; }
        if (b.enemy) {
          if (m.alive && (m.y ?? 0) < 2 && Math.hypot(b.x - m.x, b.z - m.z) < 2.3) {
            b.life = 0;
            this.fx.burst(b.x, 1.3, b.z, EBOLT, 18, 16);
            if (m.safe <= 0) {
              m.hp -= this.classic ? 1 : EBOLT_DMG;
              this.hitPulse = 1; this.shake = Math.max(this.shake, 0.8);
              m.vx += b.dx * 9; m.vz += b.dz * 9;
              sfx.hit();
              if (this.classic ? m.hp < 0 : m.hp <= 0) this.die(); // classic: the last hit is the one after the shields run out
            }
            break;
          }
          for (const p of this.remotes.values()) if (p.alive && (p.y ?? 0) < 2 && Math.hypot(b.x - p.x, b.z - p.z) < 2.3) { b.life = 0; this.fx.burst(b.x, 1.3, b.z, EBOLT, 14, 14); break; }
        } else {
          for (let ei = 0; ei < this.enemies.length; ei++) {
            const e = this.enemies[ei];
            if (!e.alive || Math.hypot(b.x - e.x, b.z - e.z) > 2.5) continue;
            b.life = 0; e.flash = 0.12;
            this.fx.burst(b.x, 1.3, b.z, GREEN, 16, 16);
            if (this.isHost) {
              e.hp--;
              if (b.owner >= 0) { e.target = b.owner; e.alert = 12; } // survivors come looking for whoever shot them
              if (e.hp <= 0) { this.derezEnemy(e); this.net?.sure(["ek", this.gen, ei]); }
            }
            break;
          }
        }
      }
    }
    this.bolts = this.bolts.filter((b) => b.life > 0);

    this.fx.update(dt);

    // --- camera follow
    const k = Math.min(1, dt * 5);
    if (m.alive) { this.camYaw += angDiff(m.yaw, this.camYaw) * k; this.camX = m.x; this.camZ = m.z; }
    else if (this.won) this.camYaw += dt * 0.25;

    // --- broadcast
    if (this.net) {
      if ((this.sendS -= dt) <= 0) {
        this.sendS = 1 / 15;
        const r1 = (v: number) => Math.round(v * 10) / 10;
        this.net.fast(["s", this.gen, r1(m.x), r1(m.z), +m.yaw.toFixed(3), r1(m.vx), r1(m.vz), Math.round(m.hp), m.alive ? 1 : 0, this.mask, +this.elapsed.toFixed(2), this.name, this.won ? this.finish : 0, this.padBits, r1(m.y ?? 0)]);
      }
      if (this.isHost && (this.sendE -= dt) <= 0) {
        this.sendE = 0.1;
        this.net.fast(["e", this.gen, this.enemies.map((e) => [Math.round(e.x * 10) / 10, Math.round(e.z * 10) / 10, +e.yaw.toFixed(2), e.alive ? e.hp : 0])]);
      }
    }
  }

  // -------------------------------------------------------------------------
  // classic mode
  // -------------------------------------------------------------------------

  /** No drift and no strafe: full speed at once, a slow steady turn, and the things the floor does. */
  private driveClassic(c: Controls, dt: number): number {
    const m = this.me, k = this.classic!, w = this.world;
    m.yaw -= c.turn * C.TURN_RATE * dt;
    let sp = clamp(c.thrust, -1, 1) * k.speed;
    k.energy = Math.min(C.ENERGY, k.energy + C.ENERGY_RATE * dt);
    k.repair += dt;
    if (k.repair >= C.REPAIR_EVERY) { k.repair = 0; if (m.hp < this.maxHp) { m.hp++; sfx.heal(); } }

    // jump: over shots, rails and bad ground, but not over solids
    const press = (c.jump || c.hyper) && !k.held;
    k.held = c.jump || c.hyper;
    if (k.air > 0) k.air = Math.max(0, k.air - dt);
    else if (press && c.jump && !c.hyper) {
      if (k.energy >= C.JUMP_COST) { k.energy -= C.JUMP_COST; k.air = C.JUMP_TIME; sfx.jump(); this.fx.ring(m.x, m.z, [0.5, 1, 1], 6, 0.4); }
      else sfx.dry();
    }
    const f = k.air / C.JUMP_TIME;
    m.y = 4 * f * (1 - f) * C.JUMP_HEIGHT;
    const grounded = m.y < 1.2;

    if (press && c.hyper) {
      if (k.energy < C.JUMP_COST) sfx.dry();
      else {
        const full = k.energy / C.ENERGY;
        k.energy = 0; k.air = 0; m.y = 0;
        const to = C.openSpot(w, Math.random, this.enemies.filter((e) => e.alive), 50);
        this.warp(to.x, to.z, Math.atan2(-to.x, -to.z));
        // only a full charge is a safe one
        if (full < 0.99 && Math.random() < (1 - full) * 0.5) { this.die(); return 0; }
        m.safe = Math.max(m.safe, 0.6);
      }
    }

    let px = 0, pz = 0, onAcid = false, atGate = false;
    if (grounded) for (let i = 0; i < (this.level.tiles?.length ?? 0); i++) {
      const t = this.level.tiles![i], dx = m.x - t.x, dz = m.z - t.z;
      if (t.k === "gate") {
        if (Math.hypot(dx, dz) > C.GATE_RADIUS) continue;
        atGate = true;
        if (k.gate >= 0) continue; // still standing where the last one let me out
        const gates = this.level.tiles!.map((q, j) => (q.k === "gate" ? j : -1)).filter((j) => j >= 0);
        if (gates.length < 2) continue;
        k.gate = gates[(gates.indexOf(i) + 1) % gates.length];
        const g = this.level.tiles![k.gate];
        this.warp(g.x, g.z, g.r);
        return 0;
      }
      if (Math.abs(dx) > C.TILE_HALF || Math.abs(dz) > C.TILE_HALF) continue;
      if (t.k === "mud") sp *= C.MUD_FACTOR;
      else if (t.k === "push") { px = Math.sin(t.r) * C.PUSH_SPEED; pz = Math.cos(t.r) * C.PUSH_SPEED; }
      else onAcid = true;
    }
    if (!atGate) k.gate = -1;
    if (onAcid) {
      if ((k.acid -= dt) <= 0) {
        k.acid = C.ACID_EVERY;
        if (m.safe <= 0) {
          m.hp--; this.hitPulse = Math.max(this.hitPulse, 0.6); sfx.hit();
          this.fx.burst(m.x, 0.6, m.z, [0.45, 1, 0.05], 20, 12);
          if (m.hp < 0) { this.die(); return 0; }
        }
      }
    } else k.acid = Math.min(k.acid, 0.15);

    // a touch of easing so starts and stops do not look like glitches
    const e = 1 - Math.exp(-dt / 0.06), tx = Math.sin(m.yaw) * sp + px, tz = Math.cos(m.yaw) * sp + pz;
    m.vx += (tx - m.vx) * e; m.vz += (tz - m.vz) * e;
    const ox = m.x, oz = m.z, res = resolveCircle(w, m.x + m.vx * dt, m.z + m.vz * dt, SHIP_R, !grounded);
    m.x = res.x; m.z = res.z;
    if (res.hit && dt > 1e-4) { m.vx = (m.x - ox) / dt; m.vz = (m.z - oz) / dt; }
    m.pitch += ((k.air > 0 ? (0.5 - f) * 0.5 : -c.thrust * 0.03) - m.pitch) * Math.min(1, dt * 8);
    m.thr += (Math.max(0, c.thrust) - m.thr) * Math.min(1, dt * 8);
    return 0;
  }

  /** Put my craft somewhere else, with the flash that goes with it. */
  private warp(x: number, z: number, yaw: number) {
    const m = this.me;
    this.fx.ring(m.x, m.z, GATE, 12, 0.6);
    m.x = x; m.z = z; m.yaw = yaw; m.vx = m.vz = 0;
    this.camYaw = yaw; this.camX = x; this.camZ = z;
    this.fx.ring(x, z, GATE, 16, 0.8);
    this.fx.column(x, z, GATE, 0.5, 30, 2);
    this.flash = Math.max(this.flash, 0.35);
    sfx.warp();
  }

  /**
   * Classic robots (host only): they always know where the nearest craft is,
   * trundle toward it, stop at close quarters, back away when crowded, and
   * fire on a long count that shortens as they close in and as levels go by.
   */
  private runRobots(dt: number) {
    const w = this.world, m = this.me, R = this.classic!.rules, nav = (this.nav ??= buildNav(w));
    const targets: { id: number; x: number; z: number; vx: number; vz: number }[] = [];
    if (m.alive) targets.push({ id: this.myId, x: m.x, z: m.z, vx: m.vx, vz: m.vz });
    for (const p of this.remotes.values()) if (p.alive) targets.push({ id: p.id, x: p.x, z: p.z, vx: p.vx, vz: p.vz });
    for (const t of targets) {
      let fd = this.fields.get(t.id);
      if (!fd) this.fields.set(t.id, (fd = { f: new Uint16Array(nav.n * nav.n), age: 1e9 }));
      if ((fd.age += dt) > 0.45) { fd.age = Math.random() * 0.1; navField(nav, t.x, t.z, fd.f); }
    }
    const kind = (e: Enemy) => (e.elite ? 1 : 0);
    this.enemies.forEach((e, ei) => {
      if (!e.alive) {
        if (this.won || e.returns <= 0) return;
        if ((e.respawn -= dt) > 0) return;
        const p = C.openSpot(w, Math.random, targets, 80);
        e.returns--; e.alive = true; e.hp = R.hits[kind(e)]; e.x = p.x; e.z = p.z; e.vx = e.vz = 0; e.cd = 2.5;
        this.fx.ring(e.x, e.z, this.enemyCol(e), 10, 0.6);
        return;
      }
      e.cd -= dt; e.think -= dt;
      let t: (typeof targets)[number] | undefined, d = 1e9;
      for (const q of targets) { const l = Math.hypot(q.x - e.x, q.z - e.z); if (l < d) { d = l; t = q; } }
      if (e.think <= 0) { e.think = 0.25; e.sees = !!t && clearLine(w, e.x, e.z, t.x, t.z); }
      let gx = e.wx, gz = e.wz, sp = R.speed[kind(e)];
      if (t) {
        gx = t.x; gz = t.z;
        if (e.sees && e.elite) { const lead = d / C.SHOT_SPEED; gx += t.vx * lead; gz += t.vz * lead; } // the mean ones aim ahead
        // straight at it when the ground between is open, else by the shortest way round
        const direct = e.sees && !blocked(w, e.x + Math.sin(e.yaw) * 5, e.z + Math.cos(e.yaw) * 5, 1.9);
        if (!direct) { const p = navSteer(nav, this.fields.get(t.id)!.f, e.x, e.z); if (p && !(e.sees && d < C.ROBOT_HOLD * 2)) { gx = p.x; gz = p.z; } }
      } else {
        if (Math.hypot(gx - e.x, gz - e.z) < 6 || (e.wt -= dt) <= 0) { const p = C.openSpot(w, Math.random, [], 0); e.wx = p.x; e.wz = p.z; e.wt = 12; }
        const l = blocked(w, e.x + Math.sin(e.yaw) * 6, e.z + Math.cos(e.yaw) * 6, 1.8);
        if (l) { gx = e.x + Math.sin(e.yaw + 1.3) * 9; gz = e.z + Math.cos(e.yaw + 1.3) * 9; }
      }
      const diff = angDiff(Math.atan2(gx - e.x, gz - e.z), e.yaw);
      e.yaw += clamp(diff, -C.ROBOT_TURN * dt, C.ROBOT_TURN * dt);
      if (t && d < C.ROBOT_BACKOFF) sp = -C.ROBOT_BACK_SPEED;
      else if (t && e.sees && d < C.ROBOT_HOLD) sp = 0;
      else if (Math.abs(diff) > 0.8) sp *= 0.3;
      // keep them from stacking up
      let sx = 0, sz = 0;
      for (const o of this.enemies) if (o !== e && o.alive) { const l = Math.hypot(e.x - o.x, e.z - o.z); if (l < 7 && l > 1e-3) { sx += ((e.x - o.x) / l) * (7 - l); sz += ((e.z - o.z) / l) * (7 - l); } }
      const ease = 1 - Math.exp(-dt / 0.12);
      e.vx += (Math.sin(e.yaw) * sp + sx * 2 - e.vx) * ease; e.vz += (Math.cos(e.yaw) * sp + sz * 2 - e.vz) * ease;
      const res = resolveCircle(w, e.x + e.vx * dt, e.z + e.vz * dt, SHIP_R);
      e.x = res.x; e.z = res.z;
      e.thr = clamp(sp / 12, 0, 1);
      const range = C.SHOT_SPEED * C.SHOT_LIFE;
      if (t && e.sees && e.cd <= 0 && d < range && Math.abs(diff) < 0.06) {
        e.cd = R.reload(e.elite, d);
        const x = e.x + Math.sin(e.yaw) * 3.4, z = e.z + Math.cos(e.yaw) * 3.4;
        this.fire(x, z, e.yaw, true, false);
        e.flash = 0.15;
        this.net?.sure(["ef", this.gen, +x.toFixed(2), +z.toFixed(2), +e.yaw.toFixed(3), ei]);
      }
    });
  }

  private thrusterTrail(b: Body, col: Vec3, dt: number) {
    if (b.thr < 0.15 || Math.random() > dt * 70 * b.thr) return;
    const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), s = Math.random() < 0.5 ? 0.42 : -0.42;
    this.fx.spark(b.x - fx * 2.6 - fz * s, 1.05 + (b.y ?? 0), b.z - fz * 2.6 + fx * s, b.vx - fx * 9 + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 1.5, b.vz - fz * 9 + (Math.random() - 0.5) * 2, col, 0.22 + Math.random() * 0.2, 0.2);
  }

  /**
   * Enemy brains (host only). They camp near their post; when they see a
   * player, get shot, or one comes close by road, they hunt: shooting with
   * lead when there is a line of sight, otherwise following the shortest
   * route through the maze. They give up when the trail goes cold or they
   * are too far from home, and path back.
   */
  private runEnemies(dt: number) {
    const w = this.world, m = this.me;
    const nav = (this.nav ??= buildNav(w));
    const targets: { id: number; x: number; z: number; vx: number; vz: number }[] = [];
    if (m.alive) targets.push({ id: this.myId, x: m.x, z: m.z, vx: m.vx, vz: m.vz });
    for (const p of this.remotes.values()) if (p.alive) targets.push({ id: p.id, x: p.x, z: p.z, vx: p.vx, vz: p.vz });
    // route fields toward each player, refreshed a couple of times a second
    for (const t of targets) {
      let fd = this.fields.get(t.id);
      if (!fd) this.fields.set(t.id, (fd = { f: new Uint16Array(nav.n * nav.n), age: 1e9 }));
      if ((fd.age += dt) > 0.45) { fd.age = Math.random() * 0.1; navField(nav, t.x, t.z, fd.f); }
    }

    this.enemies.forEach((e, ei) => {
      if (!e.alive) {
        if (this.won) return;
        e.respawn -= dt;
        if (e.respawn <= 0 && !targets.some((t) => Math.hypot(t.x - e.home.x, t.z - e.home.z) < 50)) {
          e.alive = true; e.hp = e.elite ? 2 : 1; e.x = e.home.x; e.z = e.home.z; e.vx = e.vz = 0; e.target = -1; e.alert = 0; e.cd = 1.5;
          this.fx.ring(e.x, e.z, this.enemyCol(e), 10, 0.6);
        }
        return;
      }
      const homeF = (this.homeF[ei] ??= navField(nav, e.home.x, e.home.z));
      e.cd -= dt; e.wt -= dt; e.alert -= dt;
      if ((e.think -= dt) <= 0) {
        e.think = 0.25;
        // who can I see?
        let best = -1, bd = ENEMY_SIGHT;
        for (const t of targets) {
          const d = Math.hypot(t.x - e.x, t.z - e.z);
          if (d < bd && clearLine(w, e.x, e.z, t.x, t.z)) { bd = d; best = t.id; }
        }
        e.sees = best >= 0;
        if (best >= 0) { e.target = best; e.alert = e.elite ? 14 : 9; }
        else if (e.alert <= 0 || !targets.some((t) => t.id === e.target)) {
          // nobody in sight and no trail: does anyone come close by road?
          e.target = -1;
          let near = e.elite ? 34 : 24;
          for (const t of targets) {
            const d = navDist(nav, this.fields.get(t.id)!.f, e.x, e.z);
            if (d < near) { near = d; e.target = t.id; e.alert = 6; }
          }
        }
        // too far from the post: give up the chase
        if (e.target >= 0 && !e.sees && navDist(nav, homeF, e.x, e.z) > (e.elite ? 110 : 80)) { e.target = -1; e.alert = 0; }
        if (e.target < 0 && (e.wt <= 0 || Math.hypot(e.wx - e.x, e.wz - e.z) < 6)) {
          for (let i = 0; i < 8; i++) {
            const a = Math.random() * TAU, d = 10 + Math.random() * 30;
            const x = e.home.x + Math.sin(a) * d, z = e.home.z + Math.cos(a) * d;
            if (!blocked(w, x, z, 3) && clearLine(w, e.home.x, e.home.z, x, z)) { e.wx = x; e.wz = z; break; }
          }
          e.wt = 5 + Math.random() * 5;
        }
      }
      const t = targets.find((q) => q.id === e.target);
      let gx = e.wx, gz = e.wz, thrust = 0.5, probe = true, aim = false;
      if (t && e.sees) {
        // in sight: square up (leading the target) and keep a fighting distance
        const d = Math.hypot(t.x - e.x, t.z - e.z), lead = (d / EBOLT_SPEED) * (e.elite ? 0.9 : 0.6);
        gx = t.x + t.vx * lead; gz = t.z + t.vz * lead;
        thrust = d > 40 ? 0.9 : d < 18 ? -0.7 : 0.15;
        aim = true;
      } else if (t) {
        // out of sight: follow the route
        const p = navSteer(nav, this.fields.get(t.id)!.f, e.x, e.z);
        if (p) { gx = p.x; gz = p.z; thrust = 1; probe = false; }
      } else if (navDist(nav, homeF, e.x, e.z) > 14 && !clearLine(w, e.x, e.z, e.wx, e.wz)) {
        // strayed: path back to the post
        const p = navSteer(nav, homeF, e.x, e.z);
        if (p) { gx = p.x; gz = p.z; thrust = 0.7; probe = false; }
      }
      let want = Math.atan2(gx - e.x, gz - e.z);
      // steer around whatever is straight ahead
      const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
      if (probe && thrust > 0 && blocked(w, e.x + fx * 9, e.z + fz * 9, 1.8)) {
        const l = blocked(w, e.x + Math.sin(e.yaw + 0.9) * 9, e.z + Math.cos(e.yaw + 0.9) * 9, 1.8);
        want = e.yaw + (l ? -1.3 : 1.3);
        thrust = Math.min(thrust, 0.4);
        if (!t) e.wt -= dt * 3;
      }
      const diff = angDiff(want, e.yaw);
      const turn = clamp(-diff * 3.5, -1, 1);
      // slow down for sharp corners so they do not slide into walls
      if (!aim && Math.abs(diff) > 0.9) thrust = Math.min(thrust, 0.25);
      this.stepBody(e, thrust, turn, 0, e.elite ? 40 : 34, dt);
      if (aim && e.cd <= 0 && Math.abs(diff) < 0.14) {
        e.cd = e.elite ? 0.8 + Math.random() * 0.6 : 1.1 + Math.random() * 0.9;
        const yaw = e.yaw + (Math.random() - 0.5) * (e.elite ? 0.05 : 0.09);
        const x = e.x + Math.sin(e.yaw) * 3.4, z = e.z + Math.cos(e.yaw) * 3.4;
        this.fire(x, z, yaw, true, false);
        e.flash = 0.15;
        this.net?.sure(["ef", this.gen, +x.toFixed(2), +z.toFixed(2), +yaw.toFixed(3), ei]);
      }
    });
  }

  // -------------------------------------------------------------------------
  // draw
  // -------------------------------------------------------------------------

  /** Looking straight down, the way ahead always up the screen. */
  topDown = false;
  private cameraAbove(aspect: number): Camera {
    // from very high with a long lens, so that towers hide as little street as possible
    const H = 320, span = aspect < 1 ? 160 : 118, fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
    const sh = (this.shake + this.hitPulse * 0.5) * 1.5, x = this.camX + fx * span * 0.14 + (Math.random() - 0.5) * sh, z = this.camZ + fz * span * 0.14 + (Math.random() - 0.5) * sh;
    return { eye: [x, H, z], target: [x, 0, z], up: [fx, 0, fz], fov: 2 * Math.atan(span / 2 / H), fogScale: 0.12, near: 120 };
  }

  camera(aspect: number): Camera {
    if (this.topDown) return this.cameraAbove(aspect);
    const m = this.me;
    const speed = m.alive ? Math.hypot(m.vx, m.vz) : 0;
    let fov = 1.12 + clamp(speed / 55, 0, 1) * 0.22;
    if (aspect < 1) fov = Math.min(1.9, 2 * Math.atan(Math.tan(fov / 2) / Math.max(0.5, aspect) * 0.8));
    const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
    const sh = this.shake + this.hitPulse * 0.5;
    const jx = (Math.random() - 0.5) * sh * 1.2, jy = (Math.random() - 0.5) * sh * 0.9;
    const back = m.alive ? 9.5 : this.won ? 30 : 17, up = m.alive ? 4.3 : this.won ? 13 : 8;
    this.camBack += (back - this.camBack) * 0.05; this.camUp += (up - this.camUp) * 0.05;
    // never let a building get between the camera and the craft: find how far
    // back the view is clear, snap in when blocked, ease back out when free
    let clear = this.camBack;
    for (let d = 1; d <= this.camBack; d += 0.5) {
      if (blocked(this.world, this.camX - fx * d, this.camZ - fz * d, 1.0, true)) { clear = Math.max(0.6, d - 0.9); break; }
    }
    this.camDist += (clear - this.camDist) * (clear < this.camDist ? 0.5 : 0.08);
    // when squeezed, rise a little and look down at the craft instead of far ahead
    const cd = this.camDist, k = clamp(cd / 9.5, 0, 1), lift = (1 - clamp(cd / 6, 0, 1)) * 1.3, ahead = 1 + 9 * k;
    return {
      eye: [this.camX - fx * cd - fz * jx, this.camUp + lift + jy + (m.y ?? 0) * 0.7, this.camZ - fz * cd + fx * jx],
      target: [this.camX + fx * ahead, 1 + 0.9 * k + jy * 0.5 + (m.y ?? 0) * 0.7, this.camZ + fz * ahead],
      up: [0, 1, 0], fov, fogScale: 1,
    };
  }
  private camBack = 9.5; private camUp = 4.3;

  private drawnWire = false;
  draw(r: Renderer, wire = false) {
    // classic shapes come in two sets, one for each view
    if (this.staticDirty || (this.classic && wire !== this.drawnWire)) { r.setStatic(buildStatic(this.world, false, !wire)); this.staticDirty = false; this.drawnWire = wire; }
    const t = this.t;
    r.begin();
    r.setCamera(this.camera(r.width / r.height));
    drawFloaters(r, this.world, t, !wire);
    if (this.level.tiles) drawTiles(r, this.level.tiles, t);
    if (this.level.portal) drawPortal(r, this.level.portal.x, this.level.portal.z, t, clamp(this.portalT / PORTAL_HOLD, 0, 1));
    const padScale = this.classic ? C.RECHARGE_HALF / PAD_HALF : 1;
    this.level.goals.forEach((g, i) => drawGoal(r, g.x, g.z, t, this.collected[i], i * 1.7));
    this.pads.forEach((p, i) => {
      if (this.padsTaken[i]) return;
      const a = 0.1 + 0.07 * Math.sin(t * 3 + p.x), s = PAD_HALF * padScale;
      r.mesh(padMesh, model(p.x, 0, p.z, 0, 0, 0, padScale));
      r.addQuad([p.x - s, 0.09, p.z - s], [p.x + s, 0.09, p.z - s], [p.x + s, 0.09, p.z + s], [p.x - s, 0.09, p.z + s], HEAL, a);
    });

    const ship = (b: Body, mesh: Mesh, col: Vec3, phase: number, glow: number, engine: Vec3 = [1, 0.7, 0.3]) => {
      r.mesh(mesh, this.shipMatrix(b, phase), 1, glow);
      const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), sw = 1.7;
      const q = (f: number, s: number): Vec3 => [b.x + fx * f - fz * s, 0.06, b.z + fz * f + fx * s];
      r.addQuad(q(3.2, -sw * 0.6), q(3.2, sw * 0.6), q(-2.9, sw), q(-2.9, -sw), col, 0.1);
      if (b.thr > 0.1) {
        r.glow(b.x - fx * 2.75, 1.12 + (b.y ?? 0), b.z - fz * 2.75, 0.5 + b.thr * 0.4, engine, (engine === WHITE_HOT ? 0.6 : 0.45) * b.thr);
      }
    };
    const m = this.me;
    if (m.alive && (m.safe <= 0 || Math.floor(t * 12) % 2 === 0)) ship(m, teal[this.myId % teal.length], TEALS[this.myId % TEALS.length], this.myId, 0, WHITE_HOT);
    for (const p of this.remotes.values()) if (p.alive) ship(p, teal[p.id % teal.length], TEALS[p.id % TEALS.length], p.id, 0, WHITE_HOT);
    for (const e of this.enemies) if (e.alive) ship(e, this.enemyMesh(e), this.enemyCol(e), e.home.x, e.flash > 0 ? 1.2 : 0);

    for (const b of this.bolts) {
      r.mesh(b.enemy ? redBolt : greenBolt, model(b.x, 1.3, b.z, b.yaw, 0, t * 9 + b.x), 1.6);
      r.glow(b.x, 1.3, b.z, 1.5, b.enemy ? EBOLT : GREEN, 0.3);
    }
    this.fx.draw(r);
  }

  /** Screen-space name tags for the other players. */
  labels(r: Renderer): { name: string; x: number; y: number }[] {
    const out: { name: string; x: number; y: number }[] = [];
    for (const p of this.remotes.values()) {
      if (!p.alive) continue;
      const s = project(r.vp, p.x, 3.4 + (p.y ?? 0), p.z);
      if (s && (this.topDown || s[2] < 260) && Math.abs(s[0]) < 1.1 && Math.abs(s[1]) < 1.1) out.push({ name: p.name || `P${p.id + 1}`, x: (s[0] * 0.5 + 0.5) * 100, y: (1 - (s[1] * 0.5 + 0.5)) * 100 });
    }
    return out;
  }

  get viewYaw() { return this.camYaw; }
  get viewX() { return this.camX; }
  get viewZ() { return this.camZ; }
}
