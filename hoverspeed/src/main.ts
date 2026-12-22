// Entry point: menu, HUD, room flow, and the frame loop.

import { model } from "./math.js";
import { TEALS, shipMesh } from "./mesh.js";
import { Level, World, buildWorld, generateLevel, validateLevel } from "./level.js";
import { SECTIONS, nextSection, skyAt } from "./sky.js";
import { ENERGY, JUMP_COST, LAST_CLASSIC, ROUNDS_PER_AMMO, VEHICLES, VEHICLE_MAX, VEHICLE_POINTS, Vehicle, classicLevel, classicSky } from "./classic.js";
import { Renderer } from "./renderer.js";
import { buildStatic, drawFloaters, drawGoal, drawTiles } from "./scene.js";
import { AMMO_FOR, Game, HULL_FOR, LOADOUT_POINTS, Loadout, SPEED_FOR } from "./game.js";
import { Editor, CUSTOM_KEY } from "./editor.js";
import { Net, lobbyErrorText } from "./net.js";
import { holdButton, initInput, readControls, releaseInput } from "./input.js";
import { hushAudio, music, muted, setMusicVolume, setMuted, sfx, unlockAudio } from "./audio.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

let renderer: Renderer;
try {
  renderer = new Renderer($<HTMLCanvasElement>("view"));
} catch (e) {
  $("menu-status").textContent = "This browser cannot start WebGL, which the game needs.";
  throw e;
}

type Mode = "menu" | "game" | "editor";
let mode: Mode = "menu";
let wire = store.get("hoverspeed.wire") === "1";
let game: Game | null = null;
let net: Net | null = null;
let editor: Editor | null = null;
let paused = false;
let winShown = false;
let fromEditor = false;
let attract: World | null = null;
let attractSeed = "";
let helloTimer = 0;
let lastHello = 0;
const menuShip = shipMesh(TEALS[0]);

// ---------------------------------------------------------------------------
// menu fields
// ---------------------------------------------------------------------------

const nameIn = $<HTMLInputElement>("name"), seedIn = $<HTMLInputElement>("seed"), codeIn = $<HTMLInputElement>("code"), customIn = $<HTMLInputElement>("custom");
const params = new URLSearchParams(location.search);
nameIn.value = store.get("hoverspeed.name") || "PILOT-" + Math.floor(100 + Math.random() * 900);
codeIn.value = (params.get("room") || "").toUpperCase();

/** Edited levels have no portal: the editor cannot show or move one. */
const noPortal = (l: Level): Level => { delete l.portal; return l; };
function customLevel(): Level | null {
  const raw = store.get(CUSTOM_KEY);
  if (!raw) return null;
  try { return noPortal(validateLevel(JSON.parse(raw))); } catch { return null; }
}
function refreshCustom() { $("custom-row").classList.toggle("show", !!customLevel()); if (!customLevel()) customIn.checked = false; }
refreshCustom();

// ---- loadout: six points to split between ammo, speed and armor
let loadout: Loadout = { ammo: 2, speed: 2, armor: 2 };
try {
  const l = JSON.parse(store.get("hoverspeed.loadout") || "null");
  const ok = (v: any) => Number.isInteger(v) && v >= 1 && v <= 4;
  if (l && ok(l.ammo) && ok(l.speed) && ok(l.armor) && l.ammo + l.speed + l.armor <= LOADOUT_POINTS) loadout = { ammo: l.ammo, speed: l.speed, armor: l.armor };
} catch { /* keep the default */ }
function renderLoadout() {
  if (classic) { renderVehicles(); return; }
  const box = $("loadout"), left = LOADOUT_POINTS - loadout.ammo - loadout.speed - loadout.armor;
  $("load-label").textContent = `Loadout — trade ammo, speed and armor (${left} point${left === 1 ? "" : "s"} spare)`;
  box.innerHTML = "";
  const rows: [keyof Loadout, string, (v: number) => string][] = [
    ["ammo", "AMMO", (v) => `${AMMO_FOR[v]} rounds`],
    ["speed", "SPEED", (v) => (v === 2 ? "standard" : `${v < 2 ? "−" : "+"}${Math.abs(Math.round((SPEED_FOR[v] - 1) * 100))}% thrust`)],
    ["armor", "ARMOR", (v) => `${HULL_FOR[v]} hull`],
  ];
  for (const [key, label, describe] of rows) {
    const v = loadout[key], row = document.createElement("div");
    row.className = "lr";
    const name = document.createElement("span"); name.textContent = label;
    const btn = (text: string, d: number, enabled: boolean) => {
      const b = document.createElement("button");
      b.textContent = text; b.disabled = !enabled;
      b.setAttribute("aria-label", `${d < 0 ? "Less" : "More"} ${label.toLowerCase()}`);
      b.onclick = () => { loadout[key] += d; store.set("hoverspeed.loadout", JSON.stringify(loadout)); renderLoadout(); };
      return b;
    };
    const pips = document.createElement("div"); pips.className = "pips";
    for (let i = 1; i <= 4; i++) { const p = document.createElement("i"); if (i <= v) p.className = "on"; pips.appendChild(p); }
    const val = document.createElement("span"); val.className = "val"; val.textContent = describe(v);
    row.append(name, btn("−", -1, v > 1), pips, btn("+", 1, v < 4 && left > 0), val);
    box.appendChild(row);
  }
}

// ---- classic mode: pick one of four vehicles; the last is yours to balance
let vehicleIx = Math.max(0, Math.min(3, parseInt(store.get("hoverspeed.vehicle") || "0", 10) || 0));
const custom: Vehicle = { ...VEHICLES[3] };
try {
  const v = JSON.parse(store.get("hoverspeed.vehicle3") || "null");
  const ok = (k: keyof typeof VEHICLE_MAX) => Number.isInteger(v[k]) && v[k] >= 1 && v[k] <= VEHICLE_MAX[k];
  if (v && ok("speed") && ok("shields") && ok("ammo") && v.speed + v.shields + v.ammo <= VEHICLE_POINTS) Object.assign(custom, { speed: v.speed, shields: v.shields, ammo: v.ammo });
} catch { /* keep the default */ }
const vehicle = (): Vehicle => (vehicleIx === 3 ? custom : VEHICLES[vehicleIx]);
function renderVehicles() {
  const box = $("loadout"), v = vehicle(), mine = vehicleIx === 3, left = VEHICLE_POINTS - custom.speed - custom.shields - custom.ammo;
  $("load-label").textContent = mine ? `Vehicle — ${left} point${left === 1 ? "" : "s"} spare` : "Vehicle";
  box.innerHTML = "";
  const tabs = document.createElement("div"); tabs.className = "seg";
  VEHICLES.forEach((q, i) => {
    const b = document.createElement("button");
    b.textContent = q.name; b.setAttribute("aria-pressed", String(i === vehicleIx));
    b.onclick = () => { vehicleIx = i; store.set("hoverspeed.vehicle", String(i)); renderVehicles(); };
    tabs.appendChild(b);
  });
  box.appendChild(tabs);
  for (const key of ["speed", "shields", "ammo"] as const) {
    const row = document.createElement("div"); row.className = "lr";
    const name = document.createElement("span"); name.textContent = key.toUpperCase();
    const btn = (text: string, d: number, on: boolean) => {
      const b = document.createElement("button");
      b.textContent = text; b.disabled = !on; b.style.visibility = mine ? "" : "hidden";
      b.setAttribute("aria-label", `${d < 0 ? "Less" : "More"} ${key}`);
      b.onclick = () => { custom[key] += d; store.set("hoverspeed.vehicle3", JSON.stringify(custom)); renderVehicles(); };
      return b;
    };
    const pips = document.createElement("div"); pips.className = "pips";
    for (let i = 1; i <= VEHICLE_MAX[key]; i++) { const p = document.createElement("i"); if (i <= v[key]) p.className = "on"; pips.appendChild(p); }
    const val = document.createElement("span"); val.className = "val"; val.textContent = key === "ammo" ? `${v.ammo * ROUNDS_PER_AMMO} rounds` : String(v[key]);
    row.append(name, btn("−", -1, custom[key] > 1), pips, btn("+", 1, custom[key] < VEHICLE_MAX[key] && left > 0), val);
    box.appendChild(row);
  }
}

// ---- which game: hyperspeed in the city (the default), or straight to the classic
// arenas. A link with only a seed predates the choice and means a city sector.
const asked = params.get("mode") || (params.get("seed") ? "hyperspeed" : store.get("hoverspeed.mode"));
let classic = asked === "classic";
function setClassic(on: boolean) {
  classic = on;
  $("m-hyper").setAttribute("aria-pressed", String(!on)); $("m-classic").setAttribute("aria-pressed", String(on));
  $("menu").classList.toggle("classic", on);
  $("seed-label").textContent = on ? "Start level" : "Sector seed";
  seedIn.max = String(on ? LAST_CLASSIC : 999999);
  seedIn.value = on ? store.get("hoverspeed.level") || "1" : store.get("hoverspeed.seed") || String(1 + Math.floor(Math.random() * 9999));
  renderLoadout();
}
const pickMode = (on: boolean) => { store.set("hoverspeed.mode", on ? "classic" : "hyperspeed"); setClassic(on); };
$("m-hyper").onclick = () => pickMode(false);
$("m-classic").onclick = () => pickMode(true);
setClassic(classic);
if (params.get("seed")) seedIn.value = params.get("seed")!;

const seedValue = () => Math.max(1, Math.min(classic ? LAST_CLASSIC : 999999, parseInt(seedIn.value, 10) || 1));
const saveSeed = () => store.set(classic ? "hoverspeed.level" : "hoverspeed.seed", String(seedValue()));
function chosenLevel(): Level {
  if (classic) return classicLevel(seedValue());
  const c = customIn.checked ? customLevel() : null;
  return c ?? generateLevel(seedValue());
}
const status = (s: string) => { $("menu-status").textContent = s; };
const pilot = () => (nameIn.value.trim() || "PILOT").slice(0, 14);

function show(m: Mode) {
  mode = m;
  releaseInput();
  $("menu").classList.toggle("show", m === "menu");
  $("hud").classList.toggle("show", m === "game");
  $("editor").classList.toggle("show", m === "editor");
  for (const id of ["pause", "win", "ed-dialog"]) $(id).classList.remove("show");
  paused = false; winShown = false;
  if (m === "menu") { attractSeed = ""; refreshCustom(); }
}

// ---------------------------------------------------------------------------
// starting / leaving games
// ---------------------------------------------------------------------------

/** The city sector left behind through its portal, to come back to as it was. */
let away: { level: Level; elapsed: number; mask: number; pads: string; sky: number } | null = null;

function startGame(level: Level, gen: number, elapsed = 0, mask = 0, pads = "", sky = 0) {
  if (level.classic && game?.level.portal && !game.won) away = { level: game.level, elapsed: game.elapsed, mask: game.mask, pads: game.padBits, sky: game.sky0 };
  const back = !level.classic && !!away && away.level.seed === level.seed && elapsed > 0;
  if (!level.classic) away = null;
  game = new Game(level, net, pilot(), gen, loadout, vehicle());
  game.elapsed = elapsed;
  game.sky0 = sky;
  game.collected = game.collected.map((_, i) => !!(mask & (1 << i)));
  game.syncPads(pads, true);
  $("hud").classList.toggle("classic", !!level.classic);
  $("win").querySelector("h2")!.textContent = level.classic ? "LEVEL CLEARED" : "SECTOR CLEARED";
  $("w-next").textContent = level.classic ? "Next level ▶\uFE0E" : "Next sector ▶\uFE0E";
  $("p-restart").textContent = level.classic ? "Restart level" : "Restart sector";
  game.onToast = toast;
  game.onPortal = () => switchLevel(classicLevel(parseInt(store.get("hoverspeed.level") || "1", 10) || 1));
  if (back) game.startAtPortal();
  for (const id of ["w-city", "p-city"]) $(id).style.display = away ? "" : "none";
  const pips = $("pips");
  pips.innerHTML = "";
  hudHp = hudAmmo = hudEnergy = -1;
  level.goals.forEach(() => pips.appendChild(document.createElement("i")));
  $("room").textContent = net ? `ROOM ${net.code}` : level.name.toUpperCase();
  show("game");
  toast(level.name.toUpperCase(), "#19e0d0");
}

function leave() {
  net?.close();
  net = null; game = null; away = null;
  clearInterval(helloTimer);
  if (fromEditor) { fromEditor = false; openEditor(); } else show("menu");
}

/** Start a level for everyone in the room, at the next time of day unless told otherwise. */
function switchLevel(level: Level, sky = game ? nextSection(game.skyPhase) : 0) {
  const gen = (game?.gen ?? 0) + 1;
  startGame(level, gen, 0, 0, "", sky);
  net?.sure(["lvl", gen, level, 0, 0, "", sky]);
}

/** Back through the portal, for everyone, with the goals already found still found. */
function returnToCity() {
  if (!away) return;
  const a = away, gen = (game?.gen ?? 0) + 1;
  startGame(a.level, gen, a.elapsed, a.mask, a.pads, a.sky);
  net?.sure(["lvl", gen, a.level, a.elapsed, a.mask, a.pads, a.sky]);
}

async function joinRoom() {
  const code = codeIn.value.trim().toUpperCase();
  if (!/^[A-Za-z0-9_-]{4,24}$/.test(code)) { status("Room codes are 4–24 letters, digits, - or _."); codeIn.focus(); return; }
  status("Connecting to the lobby…");
  store.set("hoverspeed.name", pilot());
  let n: Net;
  try { n = await Net.connect(code); } catch (e) { status(lobbyErrorText(e)); return; }
  if (mode !== "menu") { n.close(); return; }
  net = n;
  history.replaceState(null, "", location.pathname + "?room=" + encodeURIComponent(code));
  n.onMessage = onNet;
  n.onLeave = (id) => game?.dropRemote(id);
  n.onFatal = (why) => { leave(); status("Disconnected: " + why); };
  if (n.others().length === 0) {
    status("");
    startGame(chosenLevel(), 1);
    return;
  }
  // someone is already playing: ask for their level until one answers
  status("Syncing the level from the room…");
  let tries = 0;
  const ask = () => {
    if (!net || game) { clearInterval(helloTimer); return; }
    if (++tries > 16) { clearInterval(helloTimer); status(""); startGame(chosenLevel(), 1); return; }
    net.sure(["hello"]);
  };
  ask();
  helloTimer = window.setInterval(ask, 750);
}

function onNet(from: number, m: any[]) {
  if (!net) return;
  if (m[0] === "hello") {
    // answered by the lowest id that is not the one asking
    if (game && Math.min(net.selfId, ...net.others().filter((i) => i !== from)) === net.selfId) {
      net.sure(["lvl", game.gen, game.level, +game.elapsed.toFixed(2), game.mask, game.padBits, game.sky0], from);
    }
    return;
  }
  if (m[0] === "lvl") {
    const gen = typeof m[1] === "number" ? m[1] : 0;
    const sky = typeof m[6] === "number" && m[6] >= 0 && m[6] < 1e4 ? m[6] : 0;
    // two pilots started the same level at once: agree on the lower id's sky
    if (game && gen === game.gen && from < net.selfId) game.sky0 = sky;
    if (game && (gen < game.gen || (gen === game.gen && (from > net.selfId || JSON.stringify(m[2]) === JSON.stringify(game.level))))) return;
    let level: Level;
    try { level = validateLevel(m[2]); } catch { return; }
    clearInterval(helloTimer);
    status("");
    startGame(level, gen, typeof m[3] === "number" ? m[3] : 0, typeof m[4] === "number" ? m[4] : 0, typeof m[5] === "string" ? m[5] : "", sky);
    return;
  }
  if (!game) return;
  // a peer is on a newer level than us: ask for it
  if (m[0] === "s" && typeof m[1] === "number" && m[1] > game.gen && performance.now() - lastHello > 1000) {
    lastHello = performance.now();
    net.sure(["hello"], from);
  }
  game.onNet(from, m);
}

function openEditor() {
  editor?.destroy();
  editor = new Editor(renderer, customLevel() ?? generateLevel(seedValue()), (l) => {
    fromEditor = true;
    editor?.destroy(); editor = null;
    startGame(noPortal(l), 1);
  }, () => { editor?.destroy(); editor = null; show("menu"); });
  show("editor");
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

function fmt(t: number) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
}
function toast(text: string, color = "#fff") {
  const el = $("toast");
  el.textContent = text;
  el.style.color = color;
  el.classList.remove("show");
  void el.offsetWidth;
  el.classList.add("show");
}

const radar = $<HTMLCanvasElement>("radar"), rc = radar.getContext("2d")!;
function drawRadar(g: Game) {
  const S = radar.width, c = S / 2, R = c - 6, range = 150;
  rc.clearRect(0, 0, S, S);
  rc.fillStyle = "rgba(4,2,10,.6)";
  rc.strokeStyle = "rgba(25,224,208,.7)";
  rc.lineWidth = 2;
  rc.beginPath(); rc.arc(c, c, R, 0, 7); rc.fill(); rc.stroke();
  rc.strokeStyle = "rgba(25,224,208,.2)";
  rc.beginPath(); rc.arc(c, c, R / 2, 0, 7); rc.moveTo(c, c - R); rc.lineTo(c, c + R); rc.moveTo(c - R, c); rc.lineTo(c + R, c); rc.stroke();
  const sn = Math.sin(g.viewYaw), cs = Math.cos(g.viewYaw);
  const dot = (x: number, z: number, col: string, size: number, shape: "sq" | "di" | "tri", edge: boolean) => {
    const dx = x - g.viewX, dz = z - g.viewZ;
    let f = dx * sn + dz * cs, r = -dx * cs + dz * sn;
    const d = Math.hypot(f, r);
    if (d > range) { if (!edge) return; f *= range / d; r *= range / d; }
    const px = c + (r / range) * R, py = c - (f / range) * R;
    rc.fillStyle = col;
    rc.beginPath();
    if (shape === "sq") rc.rect(px - size, py - size, size * 2, size * 2);
    else if (shape === "di") { rc.moveTo(px, py - size * 1.4); rc.lineTo(px + size * 1.4, py); rc.lineTo(px, py + size * 1.4); rc.lineTo(px - size * 1.4, py); }
    else { rc.moveTo(px, py - size * 1.5); rc.lineTo(px + size * 1.3, py + size); rc.lineTo(px - size * 1.3, py + size); }
    rc.fill();
  };
  for (const t of g.level.tiles ?? []) if (t.k === "gate") {
    dot(t.x, t.z, "#19f2ff", 6, "sq", false); dot(t.x, t.z, "#04121a", 3, "sq", false);
  } else if (t.k === "acid") dot(t.x, t.z, "rgba(130,255,20,.45)", 3, "sq", false);
  if (g.level.portal) { dot(g.level.portal.x, g.level.portal.z, "#c060ff", 7, "di", true); dot(g.level.portal.x, g.level.portal.z, "#12041c", 3.5, "di", true); }
  g.pads.forEach((p, i) => { if (!g.padsTaken[i]) dot(p.x, p.z, "#2dff66", 4, "sq", false); });
  g.level.goals.forEach((p, i) => { if (!g.collected[i]) dot(p.x, p.z, "#ffd040", 5, "di", true); });
  for (const e of g.enemies) if (e.alive) dot(e.x, e.z, e.elite ? (g.classic ? "#ff9a20" : "#5dff7a") : "#ff4030", e.elite ? 5 : 4, "tri", false);
  for (const p of g.remotes.values()) if (p.alive) dot(p.x, p.z, "#7ff", 4.5, "tri", true);
  rc.fillStyle = "#fff";
  rc.beginPath(); rc.moveTo(c, c - 9); rc.lineTo(c + 6, c + 6); rc.lineTo(c - 6, c + 6); rc.fill();
}

let hudHp = -1, hudT = "", hudAmmo = -1, hudEnergy = -1;
function updateHud(g: Game) {
  const hp = Math.max(0, Math.round(g.me.hp));
  if (hp !== hudHp) {
    hudHp = hp;
    $("hp-fill").style.width = Math.min(100, (hp / g.maxHp) * 100) + "%";
    $("hp-txt").textContent = g.me.alive || g.won ? `${g.classic ? "SHIELDS" : "HULL"} ${hp}` : "REZZING…";
  }
  const ammo = Math.floor(g.me.ammo);
  if (ammo !== hudAmmo) {
    hudAmmo = ammo;
    $("ammo-fill").style.width = (ammo / g.maxAmmo) * 100 + "%";
    $("ammo-txt").textContent = ammo > 0 ? `AMMO ${ammo}` : "AMMO OUT";
    $("ammo-txt").classList.toggle("dry", ammo === 0);
  }
  if (g.classic) {
    const e = Math.floor((g.classic.energy / ENERGY) * 100);
    if (e !== hudEnergy) {
      hudEnergy = e;
      $("en-fill").style.width = e + "%";
      const jumps = Math.floor(g.classic.energy / JUMP_COST);
      $("en-txt").textContent = e >= 99 ? "HYPERSPACE SAFE" : jumps ? `JUMPS ${jumps}` : "CHARGING";
    }
  }
  const t = fmt(g.won ? g.finish : g.elapsed);
  if (t !== hudT) { hudT = t; $("timer").textContent = t; }
  const pips = $("pips").children;
  for (let i = 0; i < pips.length; i++) pips[i].classList.toggle("on", !!g.collected[i]);
  drawRadar(g);
  const labels = g.labels(renderer), box = $("labels");
  while (box.children.length > labels.length) box.lastChild!.remove();
  while (box.children.length < labels.length) box.appendChild(document.createElement("span"));
  labels.forEach((l, i) => {
    const s = box.children[i] as HTMLElement;
    if (s.textContent !== l.name) s.textContent = l.name;
    s.style.left = l.x + "%"; s.style.top = l.y + "%";
  });
  if (net) {
    const txt = `ROOM ${net.code} · ${net.others().length + 1} PILOT${net.others().length ? "S" : ""}`;
    if ($("room").textContent !== txt) $("room").textContent = txt;
  }
  if (g.won && !winShown && g.wonFor > 3) {
    winShown = true;
    $("win-time").textContent = fmt(g.finish);
    let best = "";
    if (g.level.classic) { store.set("hoverspeed.level", String(Math.min(LAST_CLASSIC, g.level.classic + 1))); if (classic) seedIn.value = store.get("hoverspeed.level") || seedIn.value; }
    if (g.level.classic || g.level.name.startsWith("Sector")) {
      const key = "hoverspeed.best." + (g.level.classic ? "classic" : "") + g.level.seed, prev = parseFloat(store.get(key) || "");
      if (!(prev <= g.finish)) { store.set(key, g.finish.toFixed(2)); best = isFinite(prev) ? `NEW BEST · WAS ${fmt(prev)}` : "FIRST CLEAR"; }
      else best = `BEST ${fmt(prev)}`;
    }
    $("win-best").textContent = best;
    releaseInput();
    $("win").classList.add("show");
  }
}

// ---------------------------------------------------------------------------
// buttons & keys
// ---------------------------------------------------------------------------

function setWire(w: boolean) {
  wire = w;
  store.set("hoverspeed.wire", w ? "1" : "0");
  $("b-view").textContent = w ? "SOLID" : "WIRE";
}
setWire(wire);
let topDown = store.get("hoverspeed.top") === "1";
function setTop(on: boolean) {
  topDown = on;
  store.set("hoverspeed.top", on ? "1" : "0");
  $("b-top").textContent = on ? "CHASE" : "TOP";
}
setTop(topDown);

// ---- music volume: the same slider in the menu and the pause screen
const sliders = [...document.querySelectorAll<HTMLInputElement>("input.vol")];
function setVolume(v: number) {
  setMusicVolume(v / 100);
  store.set("hoverspeed.music", String(v));
  for (const s of sliders) { s.value = String(v); s.setAttribute("aria-valuetext", v ? `${v}%` : "off"); }
}
for (const s of sliders) s.oninput = () => { unlockAudio(); setVolume(Number(s.value)); };
setVolume(Math.max(0, Math.min(100, parseInt(store.get("hoverspeed.music") ?? "35", 10) || 0)));
function updateMusic(g: Game | null) {
  if (!music) return;
  const m = music.mood;
  m.scene = !g ? "menu" : g.level.classic ? "classic" : "city";
  m.won = !!g?.won; m.muffled = !!g && !g.won && (paused || !g.me.alive);
  if (!g) { m.heat = 0; return; }
  const found = g.collected.filter(Boolean).length / g.collected.length;
  let near = 0;
  for (const e of g.enemies) if (e.alive) near = Math.max(near, 1 - Math.hypot(e.x - g.me.x, e.z - g.me.z) / 80);
  m.heat = Math.min(1, 0.1 + found * 0.45 + Math.max(0, near) * 0.6);
}
function setPause(p: boolean) {
  if (mode !== "game" || winShown) return;
  paused = p;
  releaseInput();
  $("pause").classList.toggle("show", p);
  $("pause").querySelector("h2")!.textContent = net ? "MENU" : "PAUSED";
  $("pause-info").textContent = net ? `Room ${net.code} — the game keeps running for everyone.` : "";
  $("p-invite").style.display = net ? "" : "none";
}
const nextLevel = (): Level => game?.level.classic ? classicLevel(game.level.classic + 1) : generateLevel(game && game.level.name.startsWith("Sector") ? game.level.seed + 1 : 1 + Math.floor(Math.random() * 9999));

$("dice").onclick = () => { seedIn.value = String(1 + Math.floor(Math.random() * 9999)); customIn.checked = false; };
$("solo").onclick = () => { unlockAudio(); store.set("hoverspeed.name", pilot()); saveSeed(); status(""); startGame(chosenLevel(), 1); };
$("coop").onclick = () => { unlockAudio(); saveSeed(); void joinRoom(); };
$("edit").onclick = () => { unlockAudio(); openEditor(); };
codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") $("coop").click(); });
$("b-view").onclick = () => setWire(!wire);
$("b-top").onclick = () => setTop(!topDown);
$("b-mute").onclick = () => { setMuted(!muted); $("b-mute").style.opacity = muted ? "0.4" : "1"; };
$("b-menu").onclick = () => setPause(!paused);
$("p-resume").onclick = () => setPause(false);
$("p-quit").onclick = leave;
$("p-restart").onclick = () => { if (game) switchLevel(game.level, game.skyPhase % SECTIONS.length); };
$("p-invite").onclick = () => {
  if (!net) return;
  const url = location.origin + location.pathname + "?room=" + encodeURIComponent(net.code);
  navigator.clipboard?.writeText(url).then(() => { $("pause-info").textContent = "Invite link copied."; }, () => { $("pause-info").textContent = url; });
};
$("w-next").onclick = () => switchLevel(nextLevel());
$("w-again").onclick = () => { if (game) switchLevel(game.level); };
$("w-quit").onclick = leave;
$("w-city").onclick = $("p-city").onclick = returnToCity;

holdButton($("jump"), "jump"); holdButton($("hyper"), "hyper");
initInput($("stickzone"), $("stick"), $("knob"), $("fire"), $("strafe"), (code) => {
  unlockAudio();
  if (code === "KeyV") setWire(!wire);
  else if (code === "Tab" && mode === "game") setTop(!topDown);
  else if (code === "KeyM") $("b-mute").click();
  else if (code === "Escape" || code === "KeyP") setPause(!paused);
});
// browsers differ in which event may start sound, and phones stop it again after
// a call or an app switch, so every tap makes sure it is running
for (const t of ["pointerdown", "pointerup", "click"]) window.addEventListener(t, unlockAudio, true);
window.addEventListener("pagehide", () => net?.close());
window.addEventListener("pageshow", (e) => { if (e.persisted && net) { leave(); status("Left the room while the page was closed."); } });
document.addEventListener("visibilitychange", () => {
  hushAudio(document.hidden);
  if (!document.hidden) return;
  releaseInput();
  if (mode === "game" && !net && !paused) setPause(true);
});

// ---- touch devices
const setTouch = () => document.body.classList.add("touch-ui");
if (matchMedia("(pointer:coarse)").matches) setTouch();
window.addEventListener("pointerdown", (e) => { if (e.pointerType === "touch") setTouch(); }, true);
// no page zoom or long-press menus over the game (text fields keep theirs)
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("contextmenu", (e) => { if (!/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) e.preventDefault(); });
if (document.fullscreenEnabled) {
  $("full").classList.add("can");
  $("full").onclick = () => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: "hide" })).catch(() => {}); };
}

// ---------------------------------------------------------------------------
// frame loop
// ---------------------------------------------------------------------------

let last = performance.now(), clock = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000;
  last = now;
  const dt = Math.min(0.05, Math.max(0, raw));
  clock += dt;
  renderer.resize();
  if (raw < 0.25) renderer.perf(raw);
  let hit = 0, flash = 0;
  let retro = 0; // classic level whose sky to show, if any
  let phase = 4.5 - 4.5 * Math.cos(clock * 0.05); // the menu drifts through the sunsets

  if (mode === "game" && game) {
    if (!paused || net) {
      // fixed-size substeps, so a slow device still runs the world in real time
      const c = paused || winShown ? { thrust: 0, turn: 0, strafe: 0, fire: false, jump: false, hyper: false } : readControls();
      for (let rem = Math.min(0.25, Math.max(0, raw)); rem > 1e-4; rem -= 1 / 30) game.update(Math.min(rem, 1 / 30), c);
    }
    game.topDown = topDown;
    game.draw(renderer, wire);
    phase = game.skyPhase; retro = game.level.classic ?? 0;
    hit = game.hitPulse; flash = game.flash;
    updateHud(game);
  } else if (mode === "editor" && editor) {
    editor.draw(dt);
    phase = 0;
  } else {
    // attract mode: a slow drift through the sector the seed field describes
    const seed = (classic ? (wire ? "w" : "c") : "") + (!classic && customIn.checked ? 0 : seedValue());
    if (!attract || seed !== attractSeed) {
      attractSeed = seed;
      attract = buildWorld(chosenLevel());
      renderer.setStatic(buildStatic(attract, true, !wire));
    }
    const l = attract.level, sp = l.spawn, a = clock * 0.06;
    renderer.begin();
    renderer.setCamera({ eye: [sp.x + Math.sin(a * 3) * 4, 9 + Math.sin(clock * 0.21) * 3, sp.z - 22], target: [sp.x + Math.sin(a * 2) * 10, 12, sp.z + 60], up: [0, 1, 0], fov: 1.15, fogScale: 1 });
    drawFloaters(renderer, attract, clock, !wire);
    if (l.tiles) drawTiles(renderer, l.tiles, clock);
    retro = l.classic ?? 0;
    l.goals.forEach((g, i) => drawGoal(renderer, g.x, g.z, clock, false, i * 1.7));
    renderer.mesh(menuShip, model(sp.x, 0.6 + Math.sin(clock * 2.6) * 0.1, sp.z, Math.sin(clock * 0.4) * 0.3, 0, Math.sin(clock * 0.7) * 0.06));
  }
  updateMusic(mode === "game" ? game : null);
  renderer.render({ gloss: retro && !wire && !(topDown && mode === "game") ? 0.38 : 0, wire, hit, flash, time: clock, tint: [1, 0.12, 0.08], sky: retro ? classicSky(retro) : skyAt(phase) });
}
requestAnimationFrame(frame);

// debugging / automated test hooks
(window as any).hoverspeed = { get game() { return game; }, get editor() { return editor; }, get net() { return net; }, renderer, setWire, setTop, sfx, get music() { return music; } };
