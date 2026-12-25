// Top-down level editor. Uses the same renderer and meshes as the game, so
// what you place is exactly what you fly through.

import { TAU, model } from "./math.js";
import { ENEMY_RED, OBSTACLE_KINDS, ObstacleKind, TEALS, shipMesh } from "./mesh.js";
import { Level, World, buildWorld, built, generateLevel, validateLevel } from "./level.js";
import { Renderer } from "./renderer.js";
import { buildStatic, drawFloaters, drawGoal } from "./scene.js";

type Sel = { t: "o" | "g" | "p" | "e" | "s"; i: number };
const FOV = 0.9;
const enemyMesh = shipMesh(ENEMY_RED), spawnMesh = shipMesh(TEALS[0]);
const $ = (id: string) => document.getElementById(id)!;

export const CUSTOM_KEY = "hoverspeed.custom";

// Credits are earned on the word road, one for each right answer, and spent
// here. Adding enemies and deleting buildings, walls, health and flags is free;
// most other changes cost one; a new flag or removing an enemy costs ten. The
// last run's misses set the fewest enemies a level may have.
const EDITS_KEY = "hoverspeed.edits", MISSES_KEY = "hoverspeed.misses";
/** Credits earned by each right answer of a run that was not guesswork. */
export const EDITS_PER_RIGHT = 1;
/** What a new flag, removing an enemy, or generating or importing a whole level costs. */
const BIG_EDIT = 10;
const num = (k: string) => { try { return Math.max(0, parseInt(localStorage.getItem(k) || "0", 10) || 0); } catch { return 0; } };
const put = (k: string, n: number) => { try { localStorage.setItem(k, String(n)); } catch { /* storage disabled */ } };
export const edits = () => num(EDITS_KEY);
export const addEdits = (n: number) => put(EDITS_KEY, Math.min(9999, edits() + n));
export const minEnemies = () => Math.min(40, num(MISSES_KEY));
export const setMisses = (n: number) => put(MISSES_KEY, n);
/** The most flags a level may have: fifteen after a clean run, one fewer for each miss. */
export const flagLimit = (misses: number) => Math.max(1, 15 - misses);
export const maxFlags = () => flagLimit(num(MISSES_KEY));
/** Hold a level to what a run with this many misses allows: enough enemies, and no more flags than the limit. */
export function fitToRun(l: Level, misses: number): Level {
  l.goals = l.goals.slice(0, flagLimit(misses));
  return ensureEnemies(l, misses);
}
/** The editor stays shut until one whole run of the road has been driven. */
export const ranOnce = () => num("hoverspeed.ran") > 0;
export const setRan = () => put("hoverspeed.ran", 1);
/** Add enemies, away from the start, until the level has at least `n`. */
export function ensureEnemies(l: Level, n: number): Level {
  const lim = l.half - 10;
  for (let tries = 0; l.enemies.length < Math.min(40, n) && tries < 4000; tries++) {
    const x = Math.round((Math.random() * 2 - 1) * lim), z = Math.round((Math.random() * 2 - 1) * lim);
    if (Math.hypot(x - l.spawn.x, z - l.spawn.z) > Math.min(60, lim * 0.6)) l.enemies.push({ x, z });
  }
  return l;
}

export class Editor {
  level: Level;
  private world!: World;
  private dirty = true;
  private tool = "select";
  private sel: Sel | null = null;
  private cx = 0; private cz = 0; private H = 680;
  private ptrs = new Map<number, { x: number; y: number }>();
  private downAt = { x: 0, y: 0 };
  private moved = false;
  private dragging = false;
  private pinch = 0;
  private t = 0;
  private paid = false;
  private broke = 0;

  constructor(private r: Renderer, level: Level, private onPlay: (l: Level) => void, private onExit: () => void) {
    this.level = ensureEnemies(JSON.parse(JSON.stringify(level)), minEnemies());
    this.cz = 0;
    this.buildUi();
    const c = r.canvas;
    c.addEventListener("pointerdown", this.down);
    c.addEventListener("pointermove", this.move);
    c.addEventListener("pointerup", this.up);
    c.addEventListener("pointercancel", this.up);
    c.addEventListener("wheel", this.wheel, { passive: false });
  }

  destroy() {
    const c = this.r.canvas;
    c.removeEventListener("pointerdown", this.down);
    c.removeEventListener("pointermove", this.move);
    c.removeEventListener("pointerup", this.up);
    c.removeEventListener("pointercancel", this.up);
    c.removeEventListener("wheel", this.wheel);
  }

  private buildUi() {
    const pal = $("ed-palette");
    pal.innerHTML = "";
    const tools: [string, string][] = [
      ["select", "Move"], ["erase", "Erase"], ["goal", "+ Goal"], ["pad", "+ Health"], ["enemy", "+ Enemy"], ["spawn", "Start"],
      ...OBSTACLE_KINDS.map((k): [string, string] => [k, k]),
    ];
    for (const [id, label] of tools) {
      const b = document.createElement("button");
      b.textContent = label;
      b.dataset.tool = id;
      b.onclick = () => this.setTool(id);
      pal.appendChild(b);
    }
    this.setTool("select");
    ($("ed-seed") as HTMLInputElement).value = String(this.level.seed || 1);
    $("ed-gen").onclick = () => {
      if (!this.spend(BIG_EDIT)) return;
      this.level = ensureEnemies(generateLevel(parseInt(($("ed-seed") as HTMLInputElement).value, 10) || 1), minEnemies());
      this.sel = null; this.dirty = true; this.cx = this.cz = 0;
    };
    $("ed-clear").onclick = () => {
      this.level.obstacles = []; this.level.pads = [];
      this.level.goals = this.level.goals.slice(0, 1);
      this.level.name = "Custom";
      this.sel = null; this.dirty = true;
    };
    $("ed-save").onclick = () => { this.save(); this.status("Saved to this browser"); };
    $("ed-play").onclick = () => { this.save(); this.onPlay(JSON.parse(JSON.stringify(this.level))); };
    $("ed-exit").onclick = () => { this.save(); this.onExit(); };
    $("ed-io").onclick = () => {
      ($("ed-json") as HTMLTextAreaElement).value = JSON.stringify(this.level);
      $("ed-dialog").classList.add("show");
    };
    $("ed-io-close").onclick = () => $("ed-dialog").classList.remove("show");
    $("ed-io-copy").onclick = () => {
      const ta = $("ed-json") as HTMLTextAreaElement;
      ta.select();
      navigator.clipboard?.writeText(ta.value).then(() => this.status("Copied"), () => document.execCommand("copy"));
    };
    $("ed-io-load").onclick = () => {
      try {
        const l = validateLevel(JSON.parse(($("ed-json") as HTMLTextAreaElement).value));
        if (!this.spend(BIG_EDIT)) return;
        this.level = ensureEnemies(l, minEnemies());
        this.sel = null; this.dirty = true;
        $("ed-dialog").classList.remove("show");
        this.status("Level loaded");
      } catch (e) { this.status("Not a valid level: " + (e as Error).message); }
    };
    const act = (id: string, f: () => void) => { $(id).onclick = () => { f(); this.dirty = true; }; };
    const so = () => (this.sel?.t === "o" ? this.level.obstacles[this.sel.i] : null);
    act("ed-rl", () => { const o = so(); if (o && this.spend()) o.r = (o.r + TAU - 0.2618) % TAU; });
    act("ed-rr", () => { const o = so(); if (o && this.spend()) o.r = (o.r + 0.2618) % TAU; });
    act("ed-sm", () => { const o = so(); if (o && this.spend()) o.s = Math.max(0.4, +(o.s - 0.1).toFixed(2)); });
    act("ed-sp", () => { const o = so(); if (o && this.spend()) o.s = Math.min(3, +(o.s + 0.1).toFixed(2)); });
    act("ed-rnd", () => { const o = so(); if (o && this.spend()) o.v = Math.floor(Math.random() * 1e6); });
    act("ed-del", () => { if (this.sel) this.remove(this.sel); });
    this.showSel();
  }

  /** Pay for a change; false, and nothing happens, when there is not enough left. */
  private spend(n = 1): boolean {
    if (edits() < n) { this.broke = 0.6; return false; }
    put(EDITS_KEY, edits() - n);
    return true;
  }

  private save() {
    this.level.name = this.level.name.startsWith("Sector") ? "Custom" : this.level.name;
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(this.level)); } catch { /* storage full or disabled */ }
  }
  private status(s: string) {
    const el = $("ed-status");
    el.textContent = s;
    setTimeout(() => { if (el.textContent === s) el.textContent = ""; }, 2500);
  }
  private setTool(id: string) {
    this.tool = id;
    $("ed-palette").querySelectorAll("button").forEach((b) => b.classList.toggle("on", (b as HTMLElement).dataset.tool === id));
  }
  private showSel() {
    $("ed-sel").classList.toggle("show", !!this.sel);
    $("ed-sel").classList.toggle("obst", this.sel?.t === "o");
  }

  private ground(px: number, py: number): { x: number; z: number } {
    const c = this.r.canvas, w = c.clientWidth, h = c.clientHeight, k = this.H * Math.tan(FOV / 2);
    const sx = (px / w) * 2 - 1, sy = 1 - (py / h) * 2;
    return { x: this.cx - sx * k * (w / h), z: this.cz + sy * k };
  }

  private pick(x: number, z: number): Sel | null {
    const l = this.level;
    let best: Sel | null = null, bd = 1e9;
    const tryPt = (t: Sel["t"], i: number, px: number, pz: number, rad: number) => {
      const d = Math.hypot(px - x, pz - z);
      if (d < rad && d < bd) { bd = d; best = { t, i }; }
    };
    const slack = this.H * 0.012;
    l.goals.forEach((p, i) => tryPt("g", i, p.x, p.z, 5 + slack));
    l.pads.forEach((p, i) => tryPt("p", i, p.x, p.z, 5 + slack));
    l.enemies.forEach((p, i) => tryPt("e", i, p.x, p.z, 4 + slack));
    tryPt("s", 0, l.spawn.x, l.spawn.z, 4 + slack);
    if (!best) l.obstacles.forEach((o, i) => tryPt("o", i, o.x, o.z, built(o.k, o.v).radius * o.s + 1 + slack));
    return best;
  }

  private pos(s: Sel): { x: number; z: number } {
    const l = this.level;
    return s.t === "o" ? l.obstacles[s.i] : s.t === "g" ? l.goals[s.i] : s.t === "p" ? l.pads[s.i] : s.t === "e" ? l.enemies[s.i] : l.spawn;
  }

  private remove(s: Sel) {
    const l = this.level;
    if (s.t === "s") return;
    if (s.t === "g" && l.goals.length <= 1) { this.status("A level needs at least one goal"); return; }
    if (s.t === "e" && l.enemies.length <= minEnemies()) { this.broke = 0.6; return; }
    if (s.t === "e" && !this.spend(BIG_EDIT)) return;
    if (s.t === "o") l.obstacles.splice(s.i, 1);
    else if (s.t === "g") l.goals.splice(s.i, 1);
    else if (s.t === "p") l.pads.splice(s.i, 1);
    else if (s.t === "e") l.enemies.splice(s.i, 1);
    this.sel = null; this.dirty = true; this.showSel();
  }

  private place(x: number, z: number) {
    const l = this.level, lim = l.half - 4;
    x = Math.round(Math.max(-lim, Math.min(lim, x))); z = Math.round(Math.max(-lim, Math.min(lim, z)));
    const t = this.tool;
    const obst = (OBSTACLE_KINDS as readonly string[]).includes(t);
    if ((t === "goal" && l.goals.length >= maxFlags()) || (t === "enemy" && l.enemies.length >= 40) || (obst && l.obstacles.length >= 1500)) return;
    if (!this.spend(t === "goal" ? BIG_EDIT : t === "enemy" ? 0 : 1)) return;
    if (t === "goal") { if (l.goals.length < maxFlags()) { l.goals.push({ x, z }); this.sel = { t: "g", i: l.goals.length - 1 }; } }
    else if (t === "pad") { l.pads.push({ x, z }); this.sel = { t: "p", i: l.pads.length - 1 }; }
    else if (t === "enemy") { if (l.enemies.length < 40) { l.enemies.push({ x, z }); this.sel = { t: "e", i: l.enemies.length - 1 }; } }
    else if (t === "spawn") { l.spawn = { x, z }; this.sel = { t: "s", i: 0 }; }
    else if ((OBSTACLE_KINDS as readonly string[]).includes(t)) {
      if (l.obstacles.length >= 1500) return;
      l.obstacles.push({ k: t as ObstacleKind, x, z, r: 0, s: 1, v: Math.floor(Math.random() * 1e6) });
      this.sel = { t: "o", i: l.obstacles.length - 1 };
    }
    if (l.name.startsWith("Sector")) l.name = "Custom";
    this.dirty = true; this.showSel();
  }

  private down = (e: PointerEvent) => {
    this.r.canvas.setPointerCapture(e.pointerId);
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.ptrs.size === 1) {
      this.downAt = { x: e.clientX, y: e.clientY }; this.moved = false; this.dragging = false; this.paid = false;
      if (this.tool === "select") {
        const g = this.ground(e.clientX, e.clientY);
        this.sel = this.pick(g.x, g.z);
        this.dragging = !!this.sel;
        this.showSel();
      }
    } else if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()];
      this.pinch = Math.hypot(a.x - b.x, a.y - b.y);
      this.moved = true; this.dragging = false;
    }
  };

  private move = (e: PointerEvent) => {
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 8) this.moved = true;
    const k = (2 * this.H * Math.tan(FOV / 2)) / this.r.canvas.clientHeight;
    if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinch > 0 && d > 0) this.H = Math.max(40, Math.min(1100, (this.H * this.pinch) / d));
      this.pinch = d;
      this.cx += dx * k * 0.5; this.cz += dy * k * 0.5;
    } else if (this.dragging && this.sel) {
      if (!this.moved) return;
      if (!this.paid && !this.spend()) { this.dragging = false; return; }
      this.paid = true;
      const g = this.ground(e.clientX, e.clientY), lim = this.level.half - 4, q = this.pos(this.sel);
      q.x = Math.round(Math.max(-lim, Math.min(lim, g.x)) * 2) / 2; q.z = Math.round(Math.max(-lim, Math.min(lim, g.z)) * 2) / 2;
      this.dirty = true;
    } else if (this.moved) {
      this.cx += dx * k; this.cz += dy * k;
    }
  };

  private up = (e: PointerEvent) => {
    if (!this.ptrs.delete(e.pointerId)) return;
    if (this.ptrs.size === 0 && !this.moved && e.type === "pointerup") {
      const g = this.ground(e.clientX, e.clientY);
      if (this.tool === "erase") { const s = this.pick(g.x, g.z); if (s) this.remove(s); }
      else if (this.tool !== "select") this.place(g.x, g.z);
    }
    this.dragging = false;
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.H = Math.max(40, Math.min(1100, this.H * Math.exp(e.deltaY * 0.0012)));
  };

  draw(dt: number) {
    const r = this.r, l = this.level;
    this.t += dt;
    if (this.dirty) {
      this.world = buildWorld(l);
      r.setStatic(buildStatic(this.world));
      this.dirty = false;
    }
    this.broke = Math.max(0, this.broke - dt);
    const count = `${l.obstacles.length} obstacles · ${l.goals.length} goals (max ${maxFlags()}) · ${l.pads.length} pads · ${l.enemies.length} enemies${minEnemies() ? ` (min ${minEnemies()})` : ""} · ${edits()} credits`;
    if ($("ed-count").textContent !== count) $("ed-count").textContent = count;
    $("ed-count").classList.toggle("broke", this.broke > 0);
    r.begin();
    r.setCamera({ eye: [this.cx, this.H, this.cz], target: [this.cx, 0, this.cz], up: [0, 0, 1], fov: FOV, fogScale: 0 });
    drawFloaters(r, this.world, this.t);
    l.goals.forEach((g, i) => drawGoal(r, g.x, g.z, this.t, false, i * 1.7));
    for (const e of l.enemies) r.mesh(enemyMesh, model(e.x, 0.6, e.z, this.t * 0.5, 0, 0, 1.6), 1, 0.4);
    r.mesh(spawnMesh, model(l.spawn.x, 0.6, l.spawn.z, 0, 0, 0, 1.8), 1, 0.4);
    if (this.sel) {
      const p = this.pos(this.sel);
      const rad = this.sel.t === "o" ? built(l.obstacles[this.sel.i].k, l.obstacles[this.sel.i].v).radius * l.obstacles[this.sel.i].s + 2 : 7;
      const n = 32, y = 0.3;
      for (let i = 0; i < n; i += 2) {
        const a0 = (i / n) * TAU + this.t, a1 = ((i + 1) / n) * TAU + this.t;
        r.line([p.x + Math.sin(a0) * rad, y, p.z + Math.cos(a0) * rad], [p.x + Math.sin(a1) * rad, y, p.z + Math.cos(a1) * rad], [1, 1, 1], 1.5);
      }
    }
  }
}
