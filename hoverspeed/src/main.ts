// Entry point: menu, HUD, room flow, and the frame loop.
//
// Every level is earned: the only way into one is a run at the questions on the
// quiz road (quiz.ts), which decides what kind of level comes next.

import { Mesh } from "./mesh.js";
import { Level, cityLevel, generateLevel, validateLevel } from "./level.js";
import { SECTIONS, skyAt } from "./sky.js";
import { ENERGY, JUMP_COST, LAST_CLASSIC, ROUNDS_PER_AMMO, VEHICLES, VEHICLE_MAX, VEHICLE_POINTS, Vehicle, classicLevel, classicSky, guessLevel } from "./classic.js";
import { Renderer } from "./renderer.js";
import { Music } from "./music.js";
import { Quiz, QuizResult, cityChance } from "./quiz.js";
import { addBank, addExtra, bankCount, bankReady, clearBank, clearExtra, extraCount } from "./words.js";
import { readPdf } from "./bank.js";
import { AMMO_FOR, Game, HULL_FOR, LOADOUT_POINTS, Loadout, SPEED_FOR } from "./game.js";
import { Editor, CUSTOM_KEY, EDITS_PER_RIGHT, addEdits, edits, setMisses, fitToRun, ranOnce, setRan } from "./editor.js";
import { Net, lobbyErrorText } from "./net.js";
import { holdButton, initInput, pollPad, readControls, releaseInput } from "./input.js";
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

type Mode = "menu" | "quiz" | "game" | "editor";
let mode: Mode = "menu";
let wire = store.get("hoverspeed.wire") === "1";
let game: Game | null = null;
let net: Net | null = null;
let editor: Editor | null = null;
let paused = false;
let fromEditor = false;
let helloTimer = 0;
const quiz = new Quiz();

// ---------------------------------------------------------------------------
// menu fields
// ---------------------------------------------------------------------------

const nameIn = $<HTMLInputElement>("name"), codeIn = $<HTMLInputElement>("code");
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

/** How far along: the classic level and the city level that come next. */
const classicAt = () => Math.max(1, Math.min(LAST_CLASSIC, parseInt(store.get("hoverspeed.level") || "1", 10) || 1));
const cityAt = () => Math.max(1, parseInt(store.get("hoverspeed.city") || "1", 10) || 1);
function refreshMenu() {
  ($("edit") as HTMLButtonElement).disabled = !ranOnce() || edits() < 1; // shut until a run has earned something
  $("progress").textContent = `NEXT · CLASSIC ${classicAt()} · CITY ${cityAt()}`;
  const box = $("extra"), bank = bankCount(), n = bank.vocab + bank.other || extraCount();
  box.textContent = bank.vocab + bank.other ? `${bank.vocab} vocabulary + ${bank.other} other questions loaded` : n ? `+${n} of your own` : "";
  if (n) {
    const b = document.createElement("button");
    b.className = "ghost"; b.textContent = "Remove";
    b.onclick = () => { if (bank.vocab + bank.other) void clearBank().then(refreshMenu); else { clearExtra(); refreshMenu(); } };
    box.appendChild(b);
  }
}

// ---- loadout: six points to split between ammo, speed and armor
let loadout: Loadout = { ammo: 2, speed: 2, armor: 2 };
try {
  const l = JSON.parse(store.get("hoverspeed.loadout") || "null");
  const ok = (v: any) => Number.isInteger(v) && v >= 1 && v <= 4;
  if (l && ok(l.ammo) && ok(l.speed) && ok(l.armor) && l.ammo + l.speed + l.armor <= LOADOUT_POINTS) loadout = { ammo: l.ammo, speed: l.speed, armor: l.armor };
} catch { /* keep the default */ }
// ---- classic mode: pick one of four vehicles; the last is yours to balance
let vehicleIx = Math.max(0, Math.min(3, parseInt(store.get("hoverspeed.vehicle") || "0", 10) || 0));
const custom: Vehicle = { ...VEHICLES[3] };
try {
  const v = JSON.parse(store.get("hoverspeed.vehicle3") || "null");
  const ok = (k: keyof typeof VEHICLE_MAX) => Number.isInteger(v[k]) && v[k] >= 1 && v[k] <= VEHICLE_MAX[k];
  if (v && ok("speed") && ok("shields") && ok("ammo") && v.speed + v.shields + v.ammo <= VEHICLE_POINTS) Object.assign(custom, { speed: v.speed, shields: v.shields, ammo: v.ammo });
} catch { /* keep the default */ }
const vehicle = (): Vehicle => (vehicleIx === 3 ? custom : VEHICLES[vehicleIx]);

const status = (s: string) => { $("menu-status").textContent = s; };
const pilot = () => (nameIn.value.trim() || "PILOT").slice(0, 14);

function show(m: Mode) {
  mode = m;
  releaseInput();
  $("menu").classList.toggle("show", m === "menu");
  $("hud").classList.toggle("show", m === "game" || m === "quiz");
  $("hud").classList.toggle("quizzing", m === "quiz");
  $("editor").classList.toggle("show", m === "editor");
  for (const id of ["pause", "ed-dialog"]) $(id).classList.remove("show");
  paused = false;
  if (m !== "quiz") quiz.stop();
  if (m === "menu" || m === "quiz") renderer.setStatic(new Mesh()); // the road is drawn afresh every frame
  if (m === "menu") { refreshMenu(); $("solo").focus(); }
}

// ---------------------------------------------------------------------------
// starting / leaving games
// ---------------------------------------------------------------------------

/** What the player set out to do, which decides where a finished run at the questions leads. */
let intent: { coop: boolean; custom: Level | null } = { coop: false, custom: null };
/** The level the last run at the questions earned. Only passing it moves the counters on. */
let earned: { kind: "city" | "classic" | "guess" | "custom"; n: number; level: Level } | null = null;
let launching = false;
/** Misses on the road are hits taken before the level starts: one miss is one, two or three are two, more are three. */
let dents = 0;
/** What one hit costs in a city level (an enemy shot is 14 hull); in the arenas it is one shield. */
const DENT_HULL = 15;

/** The only way into a level. */
function startQuiz(coop: boolean, custom: Level | null = null) {
  if (coop && !/^[A-Za-z0-9_-]{4,24}$/.test(codeIn.value.trim())) { status("Room codes are 4–24 letters, digits, - or _."); codeIn.focus(); return; }
  unlockAudio();
  store.set("hoverspeed.name", pilot());
  status("");
  net?.close();
  net = null; game = null; earned = null; launching = false;
  clearInterval(helloTimer);
  intent = { coop, custom };
  show("quiz");
  quiz.begin();
}

/** The run is over: straight into whatever it earned, with nothing said about it. */
quiz.onDone = (res: QuizResult) => {
  dents = res.wrong === 0 ? 0 : res.wrong === 1 ? 1 : res.wrong < 4 ? 2 : 3;
  setMisses(res.wrong);
  if (res.verdict !== "guess") { addEdits(res.right * EDITS_PER_RIGHT); setRan(); }
  if (res.verdict === "guess") earned = { kind: "guess", n: 0, level: guessLevel() };
  else if (intent.custom) earned = { kind: "custom", n: 0, level: fitToRun(intent.custom, res.wrong) };
  else {
    // a coin toss, but never three of a kind running: after two city levels the next is classic,
    // and after two classic ones a clean run is sure of the city
    const past = store.get("hoverspeed.kinds") || "";
    const city = past.endsWith("cc") ? false : past.endsWith("aa") && res.wrong === 0 ? true : Math.random() < cityChance(res.wrong);
    store.set("hoverspeed.kinds", (past + (city ? "c" : "a")).slice(-2));
    earned = city ? { kind: "city", n: cityAt(), level: cityLevel(cityAt()) } : { kind: "classic", n: classicAt(), level: classicLevel(classicAt()) };
  }
  sfx.warp();
  if (intent.coop && earned.kind !== "guess") void joinRoom(earned.level);
  else startGame(earned.level, 1);
};

function startGame(level: Level, gen: number, elapsed = 0, mask = 0, pads = "", sky = -1) {
  launching = false;
  clearInterval(helloTimer);
  if (sky < 0) {
    // a different time of day each time out
    const plays = (parseInt(store.get("hoverspeed.plays") || "0", 10) || 0) + 1;
    store.set("hoverspeed.plays", String(plays));
    sky = plays % SECTIONS.length;
  }
  game = new Game(level, net, pilot(), gen, loadout, earned?.kind === "guess" ? VEHICLES[0] : vehicle());
  game.oneLife = true;
  game.me.hp = level.classic ? Math.max(0, game.me.hp - dents) : Math.max(DENT_HULL, game.me.hp - dents * DENT_HULL);
  game.elapsed = elapsed;
  game.sky0 = sky;
  game.collected = game.collected.map((_, i) => !!(mask & (1 << i)));
  game.syncPads(pads, true);
  $("hud").classList.toggle("classic", !!level.classic);
  game.onToast = toast;
  const pips = $("pips");
  pips.innerHTML = "";
  hudHp = hudAmmo = hudEnergy = -1;
  level.goals.forEach(() => pips.appendChild(document.createElement("i")));
  $("room").textContent = net ? `ROOM ${net.code}` : level.name.toUpperCase();
  show("game");
  game.flash = 0.6;
}

function leave() {
  net?.close();
  net = null; game = null; earned = null; launching = false;
  clearInterval(helloTimer);
  if (fromEditor) { fromEditor = false; openEditor(); } else show("menu");
}

/** After a level, won or lost: the next one has to be earned again. */
function again() {
  if (fromEditor) { leave(); return; }
  startQuiz(intent.coop);
}

/** Levels offered by the pilots already in the room, while joining. */
let offers: { from: number; gen: number; level: Level; elapsed: number; mask: number; pads: string; sky: number; over: boolean }[] = [];

async function joinRoom(mine: Level) {
  const code = codeIn.value.trim().toUpperCase();
  launching = true;
  let n: Net;
  // no lobby, no waiting about: play it alone
  try { n = await Net.connect(code); } catch { if (launching && mode === "quiz") startGame(mine, 1); return; }
  if (mode !== "quiz" || !launching) { n.close(); return; }
  net = n;
  history.replaceState(null, "", location.pathname + "?room=" + encodeURIComponent(code));
  n.onMessage = onNet;
  n.onLeave = (id) => game?.dropRemote(id);
  n.onFatal = (why) => { leave(); status("Disconnected: " + why); };
  if (n.others().length === 0) { startGame(mine, 1); return; }
  // someone is already here: play their level if it is still going, else bring this one
  offers = [];
  let tries = 0;
  const ask = () => {
    if (!net || game) { clearInterval(helloTimer); return; }
    const live = offers.filter((o) => !o.over).sort((a, b) => b.gen - a.gen || a.from - b.from)[0];
    if (live) { startGame(live.level, live.gen, live.elapsed, live.mask, live.pads, live.sky); return; }
    if (offers.length || ++tries > 8) {
      const gen = Math.max(0, ...offers.map((o) => o.gen)) + 1;
      startGame(mine, gen);
      return;
    }
    net.sure(["hello"]);
  };
  ask();
  helloTimer = window.setInterval(ask, 600);
}

function onNet(from: number, m: any[]) {
  if (!net) return;
  if (m[0] === "hello") {
    if (game) net.sure(["lvl", game.gen, game.level, +game.elapsed.toFixed(2), game.mask, game.padBits, game.sky0, game.won ? 1 : 0], from);
    return;
  }
  if (m[0] === "lvl") {
    // only while joining: nobody is moved to another level in the middle of one
    if (game || !launching) return;
    let level: Level;
    try { level = validateLevel(m[2]); } catch { return; }
    const num = (v: any) => (typeof v === "number" && isFinite(v) ? v : 0), mask = num(m[4]);
    const over = !!m[7] || level.goals.every((_, i) => mask & (1 << i));
    offers.push({ from, gen: num(m[1]), level, elapsed: num(m[3]), mask, pads: typeof m[5] === "string" ? m[5] : "", sky: m[6] >= 0 && m[6] < 1e4 ? num(m[6]) : 0, over });
    return;
  }
  game?.onNet(from, m);
}

function openEditor() {
  editor?.destroy();
  editor = new Editor(renderer, customLevel() ?? generateLevel(1 + Math.floor(Math.random() * 9999)), (l) => {
    fromEditor = true;
    editor?.destroy(); editor = null;
    startQuiz(false, noPortal(l)); // an edited level is earned like any other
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
    $("hp-txt").textContent = g.me.alive || g.won ? `${g.classic ? "SHIELDS" : "HULL"} ${hp}` : g.lost ? "DEREZZED" : "REZZING…";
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
  // won or destroyed, it is straight back to the words; only the level this pilot
  // earned (not one a friend brought to the room) moves the counters on
  if (g.won && g.wonFor > 2.6) {
    if (earned && (earned.kind === "city" || earned.kind === "classic") && earned.level.name === g.level.name && earned.level.seed === g.level.seed) {
      if (earned.kind === "classic") store.set("hoverspeed.level", String(Math.min(LAST_CLASSIC, earned.n + 1)));
      else store.set("hoverspeed.city", String(earned.n + 1));
    }
    again();
  } else if (g.lost && g.lostFor > 1.8) again();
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
  m.scene = g ? (g.level.classic ? "classic" : "city") : mode === "quiz" ? "quiz" : "menu";
  m.won = !!g?.won; m.muffled = g ? !g.won && (paused || !g.me.alive) : paused;
  if (!g) { m.heat = mode === "quiz" ? 0.15 + quiz.heat * 0.6 : 0; return; }
  const found = g.collected.filter(Boolean).length / g.collected.length;
  let near = 0;
  for (const e of g.enemies) if (e.alive) near = Math.max(near, 1 - Math.hypot(e.x - g.me.x, e.z - g.me.z) / 80);
  m.heat = Math.min(1, 0.1 + found * 0.45 + Math.max(0, near) * 0.6);
}
function setPause(p: boolean) {
  if (mode !== "game" && mode !== "quiz") return;
  paused = p;
  releaseInput();
  $("pause").classList.toggle("show", p);
  $("pause").querySelector("h2")!.textContent = net ? "MENU" : "PAUSED";
  $("pause-info").textContent = net ? `Room ${net.code} — the game keeps running for everyone.` : "";
  $("p-invite").style.display = net ? "" : "none";
}

$("solo").onclick = () => startQuiz(false);
// an answer can simply be tapped (or clicked), and so can the explanation after a miss, to move on
for (let i = 0; i < 5; i++) $("ch" + i).addEventListener("pointerdown", (e) => { e.preventDefault(); if (mode === "quiz" && !paused) quiz.choose(i); });
$("q-why").addEventListener("click", () => { if (mode === "quiz" && !paused) quiz.dismiss(); });
$("coop").onclick = () => startQuiz(true);
$("edit").onclick = () => { unlockAudio(); if (ranOnce() && edits() > 0) openEditor(); };
codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") $("coop").click(); });
$("b-view").onclick = () => setWire(!wire);
$("b-top").onclick = () => setTop(!topDown);
$("b-mute").onclick = () => { setMuted(!muted); $("b-mute").style.opacity = muted ? "0.4" : "1"; };
$("b-menu").onclick = () => setPause(!paused);
$("p-resume").onclick = () => setPause(false);
$("p-quit").onclick = leave;
$("p-invite").onclick = () => {
  if (!net) return;
  const url = location.origin + location.pathname + "?room=" + encodeURIComponent(net.code);
  navigator.clipboard?.writeText(url).then(() => { $("pause-info").textContent = "Invite link copied."; }, () => { $("pause-info").textContent = url; });
};

// ---- your own questions: drop a file anywhere on the menu, or choose one. A PDF is
// read as a question-bank export (bank.ts), anything else as one question per line.
let reading = false;
async function takeFiles(files: File[]) {
  if (reading || mode !== "menu") return;
  reading = true;
  try {
    for (const f of files) {
      if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") {
        status("Reading " + f.name + "…");
        const found = await readPdf(f, (done, of) => status(`Reading page ${done} of ${of}…`));
        status(!found.length ? "No questions found in that file." : (await addBank(found)) ? `${found.length} questions read.` : "This browser would not store them.");
      } else if (f.size < 2e6) status(`${addExtra(await f.text())} questions added.`);
    }
  } catch (e) { status("Could not read that file: " + (e as Error).message); }
  reading = false;
  refreshMenu();
}
window.addEventListener("dragover", (e) => { if (mode === "menu") { e.preventDefault(); document.body.classList.add("dropping"); } });
window.addEventListener("dragleave", () => document.body.classList.remove("dropping"));
window.addEventListener("drop", (e) => {
  e.preventDefault();
  document.body.classList.remove("dropping");
  void takeFiles([...(e.dataTransfer?.files ?? [])]);
});
const pickIn = $<HTMLInputElement>("pick");
$("load").onclick = () => pickIn.click();
pickIn.onchange = () => { void takeFiles([...(pickIn.files ?? [])]).then(() => { pickIn.value = ""; }); };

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
  if ((mode === "quiz" || (mode === "game" && !net)) && !paused) setPause(true);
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
  let phase = 11 + 0.95 * Math.sin(clock * 0.04); // the word road is driven by night, under the moon

  // the controller: fire starts a run from the menu and carries on from a pause; Start is the menu key
  const press = pollPad();
  if (press.fire || press.start) unlockAudio();
  if (press.start && (mode === "game" || mode === "quiz")) setPause(!paused);
  else if (press.fire && paused) setPause(false);
  else if ((press.fire || press.start) && mode === "menu") $("solo").click();

  if (mode === "game" && game) {
    if (!paused || net) {
      // fixed-size substeps, so a slow device still runs the world in real time
      const c = paused || game.won ? { thrust: 0, turn: 0, strafe: 0, fire: false, jump: false, hyper: false } : readControls();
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
    // the road: behind the menu with nobody on it, or with the questions over it
    const asking = mode === "quiz" && !paused && !launching;
    if (!paused) quiz.update(dt, asking ? readControls() : undefined);
    quiz.draw(renderer);
    hit = quiz.hit; flash = quiz.flash;
  }
  updateMusic(mode === "game" ? game : null);
  renderer.render({ gloss: retro && !wire && !(topDown && mode === "game") ? 0.38 : 0, wire, hit, flash, time: clock, tint: [1, 0.12, 0.08], sky: retro ? classicSky(retro) : skyAt(phase) });
}
requestAnimationFrame(frame);
void bankReady.then(() => { if (mode === "menu") refreshMenu(); });

// debugging / automated test hooks
(window as any).hoverspeed = { get game() { return game; }, quiz, Music, get editor() { return editor; }, get net() { return net; }, renderer, setWire, setTop, sfx, get music() { return music; } };
