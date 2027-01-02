// Platform Maker in the browser.
//
// The cartridge (game.nes) runs in Mesen (mesen.js + mesen.wasm, its libretro core behind a small front end;
// loaded from the folder named by <html data-mesen>).  Around it:
//   - the cartridge's battery memory, where the on-console editor keeps its level, is kept in localStorage;
//   - levels from the PC editor (.json) are converted by level.js (window.L) and either packed into the ROM's
//     level banks in front of the ones it comes with, or written into battery memory as the editor's level;
//   - the editor's level is read out of battery memory and written as the PC editor's JSON.
// The parts, in order: small helpers, storage, sound, the console, the players' controls, the cartridge and its
// levels, the panels, the frame loop, the start.
"use strict";
(() => {
const L = window.L;
const $ = (id) => document.getElementById(id);
const BANK = 0x2000;
const FPS = 39375000 / 655171;                 // NTSC: 60.0988 frames a second
// the NES controller's buttons as the core's joypad bits (RETRO_DEVICE_ID_JOYPAD_*)
const BIT = { B: 0, select: 2, start: 3, up: 4, down: 5, left: 6, right: 7, A: 8 }, BUTTONS = Object.keys(BIT);

// ------------------------------------------------------------------ small helpers
const msg = $("msg");
let note = "", noteUntil = 0;
// a passing line over the hint under the screen
const say = (text, ms = 4000) => { note = text; noteUntil = performance.now() + ms; };
// FNV-1a over bytes or over a string's characters: to see whether something changed, not for safety
const hash = (data) => {
  let h = 0x811C9DC5;
  if (typeof data === "string") for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data.charCodeAt(i), 0x01000193);
  else for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  return (h >>> 0).toString(16) + ":" + data.length;
};
const toBase64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x4000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000)); return btoa(s); };
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const download = (bytes, name, type) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: type || "application/octet-stream" }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");

// ------------------------------------------------------------------ storage
// localStorage (written at once, also while the page is being left): the battery memory, and the marks of the
// JSON files this page wrote.  IndexedDB (room for more): the levels added to the cartridge.
const KEY_SRAM = "platformmaker:sram", KEY_MADE = "platformmaker:made", KEY_SKIN = "platformmaker:skin";
const lsGet = (k) => { try { return localStorage.getItem(k); } catch (err) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (err) { return false; } };
const db = () => new Promise((ok, no) => {
  const r = indexedDB.open("platformmaker", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const dbGet = async (k) => { const d = await db(); return new Promise((ok, no) => { const r = d.transaction("kv").objectStore("kv").get(k); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
const dbSet = async (k, v) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = () => ok(); t.onerror = () => no(t.error); }); };

// ------------------------------------------------------------------ sound
// The core's 16-bit stereo at the context's rate, queued in an AudioWorklet.  Browsers only let it start after
// a click or a key.
let ac = null;
try { ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000, latencyHint: "interactive" }); }
catch (err) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (err2) { /* no sound */ } }
const RATES = [11025, 22050, 44100, 48000, 96000];
const rate = ac && RATES.includes(ac.sampleRate) ? ac.sampleRate : 48000;
let node = null, queued = 0, queuedAt = 0, sent = 0;
const WORKLET = `class Q extends AudioWorkletProcessor{
  constructor(){super(); this.q=[]; this.off=0; this.n=0; this.k=0; this.port.onmessage=e=>{this.q.push(e.data); this.n+=e.data.length>>1;
    while(this.n>${Math.round(rate * 0.25)}){const b=this.q.shift(); this.n-=(b.length-this.off)>>1; this.off=0;}};}
  process(_,outs){const L=outs[0][0], R=outs[0][1]||L;
    for(let i=0;i<L.length;i++){ if(!this.q.length){L[i]=R[i]=0; continue;}
      const b=this.q[0]; L[i]=b[this.off]/32768; R[i]=b[this.off+1]/32768; this.off+=2; this.n--;
      if(this.off>=b.length){this.q.shift(); this.off=0;} }
    if(++this.k%4===0) this.port.postMessage(this.n);
    return true;}}
registerProcessor('q',Q);`;
const soundReady = (async () => {
  if (!ac || !ac.audioWorklet || rate !== ac.sampleRate) return;
  await ac.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })));
  node = new AudioWorkletNode(ac, "q", { outputChannelCount: [2] }); node.connect(ac.destination);
  node.port.onmessage = (e) => { queued = e.data; queuedAt = performance.now(); sent = 0; };
})().catch((err) => console.warn("no sound:", err));
const soundOn = () => node && ac.state === "running";
const waiting = () => queued + sent - Math.max(0, performance.now() - queuedAt) * rate / 1000;   // samples not yet played
let touched = false;
const unlock = () => { touched = true; if (ac && ac.state !== "running") ac.resume().catch(() => {}); };
for (const t of ["pointerdown", "keydown", "touchend", "click"]) addEventListener(t, unlock, true);

// ------------------------------------------------------------------ the console
let mesen = null;        // the emulator's module
let emu = null;          // { sram() } once a cartridge is in
let romPtr = 0;
const sramView = () => new Uint8Array(mesen.HEAPU8.buffer, mesen._nes_sram(), mesen._nes_sram_size());   // (made anew: memory can grow)

// Switch on with this ROM and this battery memory (8 KB, or null for an empty cartridge).  The memory is written
// right after the ROM is loaded, before the first frame, so the game finds it as a cartridge would have kept it.
function boot(romBytes, saveBytes) {
  const m = mesen;
  if (emu) { emu = null; m._nes_unload(); }
  if (romPtr) m._free(romPtr);
  romPtr = m._malloc(romBytes.length); m.HEAPU8.set(romBytes, romPtr);
  if (!m._nes_load(romPtr, romBytes.length)) throw new Error("the emulator refused the cartridge");
  if (m._nes_sram_size() !== L.SAVE_SIZE) throw new Error("the cartridge has no 8 KB battery memory");
  const s = sramView();
  if (saveBytes && saveBytes.length === L.SAVE_SIZE) s.set(saveBytes); else s.fill(0);
  emu = { sram: sramView };
  savedMark = saveBytes ? levelMark() : "";
  for (const seat of seats) seat.cur = -1;
}
// the battery memory as it is now (a copy), or what was stored when the console is not running yet
const sramNow = () => (emu ? emu.sram().slice() : null);
// what is kept of it: from $6800 on (below is the game's scratch memory, different every frame)
const levelMark = () => hash(emu.sram().subarray(L.SAVE_BASE));
let savedMark = "";
function persist() {
  if (!emu) return;
  const mark = levelMark();
  if (mark === savedMark) return;
  if (lsSet(KEY_SRAM, toBase64(emu.sram()))) savedMark = mark;
}
const storedSram = () => { try { const t = lsGet(KEY_SRAM), b = t && fromBase64(t); return b && b.length === L.SAVE_SIZE ? b : null; } catch (err) { return null; } };
// a new battery memory (a level opened in the editor, a .sav): switch off and on with it
function restartWith(saveBytes) { boot(rom, saveBytes); persist(); }

// ------------------------------------------------------------------ the players' controls
// Each player has keys, a gamepad, and (player 1) the touch buttons.
const seats = [
  { keys: { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", KeyZ: "B", KeyX: "A", Enter: "start", NumpadEnter: "start", ShiftLeft: "select", ShiftRight: "select" } },
  { keys: { KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right", KeyF: "B", KeyG: "A", Digit1: "start", Digit2: "select" } }];
for (const s of seats) Object.assign(s, { held: {}, downAt: {}, pad: {}, touch: {}, cur: -1 });
let frameNo = 0;
const bitsOf = (s) => {
  const on = { ...s.pad, ...s.touch };
  for (const c in s.held) on[s.keys[c]] = 1;
  if (on.left && on.right) on.left = on.right = 0;       // (a real d-pad cannot do both)
  if (on.up && on.down) on.up = on.down = 0;
  let b = 0; for (const k of BUTTONS) if (on[k]) b |= 1 << BIT[k];
  return b;
};
const applyPads = () => { if (!emu) return; seats.forEach((s, i) => { const b = bitsOf(s); if (b !== s.cur) { s.cur = b; mesen._nes_pad(i, b); } }); };
// typing in a text box is typing, not playing
const typing = (ev) => { const t = ev.target; return t && (t.tagName === "INPUT" && t.type === "text" || t.tagName === "TEXTAREA" || t.isContentEditable); };
addEventListener("keydown", (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || typing(ev)) return;
  const s = seats.find((x) => ev.code in x.keys); if (!s) return;
  ev.preventDefault();
  if (!ev.repeat) { s.held[ev.code] = 1; s.downAt[ev.code] = frameNo; applyPads(); }
});
// a tap lasts two frames at least: a key can go down and up between two readings of the controller
const releases = [];
addEventListener("keyup", (ev) => {
  const s = seats.find((x) => ev.code in x.keys); if (!s || !(ev.code in s.held)) return;
  if (frameNo < s.downAt[ev.code] + 2) releases.push({ s, code: ev.code, at: s.downAt[ev.code] + 2 });
  else { delete s.held[ev.code]; applyPads(); }
});
const releaseDue = () => { for (let i = releases.length - 1; i >= 0; i--) if (frameNo >= releases[i].at) { delete releases[i].s.held[releases[i].code]; releases.splice(i, 1); } };
addEventListener("blur", () => { for (const s of seats) s.held = {}; releases.length = 0; applyPads(); });
// a button clicked lets go of the focus: Enter is the game's START, not "press that button again"
addEventListener("click", (ev) => { const b = ev.target.closest && ev.target.closest("button"); if (b) b.blur(); });

// gamepads: the first is player 1's, the second player 2's
const pollPads = () => {
  const pads = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter((g) => g && g.connected);
  seats.forEach((s, i) => {
    const g = pads[i], p = {};
    if (g) {
      const B = (n) => g.buttons[n] && g.buttons[n].pressed;
      if (B(0) || B(1)) p.A = 1; if (B(2) || B(3)) p.B = 1; if (B(8)) p.select = 1; if (B(9)) p.start = 1;
      if (B(12)) p.up = 1; if (B(13)) p.down = 1; if (B(14)) p.left = 1; if (B(15)) p.right = 1;
      const x = g.axes[0] || 0, y = g.axes[1] || 0;
      if (y < -0.5) p.up = 1; if (y > 0.5) p.down = 1; if (x < -0.5) p.left = 1; if (x > 0.5) p.right = 1;
      if (Object.keys(p).length && !touched) unlock();
    }
    s.pad = p;
  });
};
addEventListener("gamepadconnected", (ev) => say("Controller connected: " + ev.gamepad.id.slice(0, 40), 3000));

// touch (player 1): the buttons, and the d-pad by where the finger is from its middle (eight ways)
const touch = seats[0].touch;
for (const b of document.querySelectorAll("#pads button[data-k]")) {
  const k = b.dataset.k, ids = new Set();
  const up = (ev) => { ids.delete(ev.pointerId); if (!ids.size) { delete touch[k]; b.classList.remove("on"); applyPads(); } };
  b.addEventListener("pointerdown", (ev) => { ids.add(ev.pointerId); touch[k] = 1; b.classList.add("on"); applyPads(); ev.preventDefault(); });
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(t, up);
}
{
  const pad = $("dpad"), arrows = { up: pad.querySelector(".u"), down: pad.querySelector(".d"), left: pad.querySelector(".l"), right: pad.querySelector(".r") };
  let id = null;
  const set = (ev) => {
    for (const k in arrows) delete touch[k];
    if (ev) {
      const r = pad.getBoundingClientRect(), dx = (ev.clientX - r.left) / r.width - 0.5, dy = (ev.clientY - r.top) / r.height - 0.5;
      if (Math.hypot(dx, dy) > 0.1) {                    // (the middle is no direction)
        const a = Math.atan2(dy, dx) * 180 / Math.PI;     // 0 right, 90 down
        if (a > -67.5 && a < 67.5) touch.right = 1; if (a > 112.5 || a < -112.5) touch.left = 1;
        if (a > 22.5 && a < 157.5) touch.down = 1; if (a < -22.5 && a > -157.5) touch.up = 1;
      }
    }
    for (const k in arrows) arrows[k].classList.toggle("on", !!touch[k]);
    applyPads();
  };
  pad.addEventListener("pointerdown", (ev) => { id = ev.pointerId; try { pad.setPointerCapture(id); } catch (err) { /* (not a pointer that can be captured) */ } set(ev); ev.preventDefault(); });
  pad.addEventListener("pointermove", (ev) => { if (ev.pointerId === id) set(ev); });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) pad.addEventListener(t, (ev) => { if (ev.pointerId === id) { id = null; set(null); } });
}
// no long-press menu or selection on the screen and the touch buttons
for (const t of ["contextmenu", "selectstart", "dragstart", "gesturestart"]) $("stage").addEventListener(t, (ev) => ev.preventDefault());

// ------------------------------------------------------------------ the cartridge and its levels
// ROM file: 16-byte header, PRG banks of 8 KB, CHR.  Banks 0-2 are code, the last two the fixed code; the
// level banks are the ones between, exactly what L.packRom(files, 3, font, n) makes.
const FIRST_LEVEL_BANK = 3;
let tables = null;       // tables.json: what level.js needs
let original = null;     // the cartridge chosen (noir, sunny or one's own) with the levels it comes with
const baseOf = new WeakMap();                                // the levels a cartridge comes with (Sunny has more creatures in them than noir)
function filesOf(r) {
  if (!baseOf.has(r)) baseOf.set(r, L.unpackRom(r.subarray(...levelArea(r)), FIRST_LEVEL_BANK, tables.tiles.font));
  return baseOf.get(r);
}
let added = [];          // levels put on it here, newest first (kept in IndexedDB)
let rom = null;          // the cartridge that is running: `original`, or it with [added..., its own levels...]
let banksUsed = 0;
const levelBanks = (r) => L.LEVEL_BANKS;                    // the PRG banks the levels may fill (the rest is backdrops and sound)
const levelArea = (r) => [16 + FIRST_LEVEL_BANK * BANK, 16 + (FIRST_LEVEL_BANK + levelBanks(r)) * BANK];
// a level's name as the cartridge's menu shows it
const cartName = (name) => [...String(name).toUpperCase().slice(0, 16)].map((c) => (tables.tiles.font.includes(c) ? c : " ")).join("").trim() || "LEVEL";
// -> the ROM with these levels in front of its own; throws (in words) when they do not fit
function buildRom(extra,base = original) {
  const packed = L.packRom([...extra, ...filesOf(base)], FIRST_LEVEL_BANK, tables.tiles.font, levelBanks(original));
  const out = base.slice();
  out.set(packed.bytes, levelArea(original)[0]);
  return { rom: out, banks: packed.banks };
}
// only what the cartridge needs of a converted level (and what IndexedDB can keep)
const plainFile = (f) => ({ name: f.name, sections: f.sections.map((s) => ({ w: s.w, h: s.h, theme: s.theme, music: s.music, flags: s.flags, sx: s.sx, sy: s.sy, warps: s.warps.map((w) => ({ ...w })), cells: s.cells })) });
async function setAdded(next) {
  const built = buildRom(next);                              // (throws before anything is changed)
  const save = sramNow();
  added = next; rom = next.length ? built.rom : original; banksUsed = built.banks;
  try { await dbSet("added", added); } catch (err) { say("This browser would not keep the added levels: they are gone when the page is closed", 8000); }
  boot(rom, save);
  showCart();
}
function showCart() {
  const n = filesOf(original).length + added.length;
  $("cartInfo").textContent = "On the cartridge: " + plural(n, "level") + (added.length ? " (" + added.length + " added here: " + added.map((f) => cartName(f.name)).join(", ") + ")" : "")
    + ", " + banksUsed + " of " + levelBanks(original) + " level banks used. The menu holds " + L.MAX_FILES + " levels.";
  $("original").hidden = !added.length;
}

// ------------------------------------------------------------------ bring a level
// The JSON files this page wrote are known by their marks: read back unchanged, they are taken exactly as made
// (fromJSON's asMade); any other file is read as a PC level.
const madeMarks = () => { try { return JSON.parse(lsGet(KEY_MADE) || "[]"); } catch (err) { return []; } };
const rememberMade = (text) => lsSet(KEY_MADE, JSON.stringify([hash(text), ...madeMarks().filter((m) => m !== hash(text))].slice(0, 40)));
const looksLikeLevel = (json) => json && typeof json === "object" && !Array.isArray(json) && Object.keys(json).length > 0
  && Object.values(json).every((s) => s && typeof s === "object" && typeof s.WIDTH === "number" && typeof s.HEIGHT === "number");
// The editor shows where the players start by a mark in the level; PC levels only say it in their header.
function withStartMark(section) {
  const start = tables.tiles.cells.find((c) => c.name === "START"), s = { ...section, cells: section.cells.slice() }, i = s.sx * s.h + s.sy;
  if (start && s.sx < s.w && s.sy < s.h && s.cells[i] === 0) s.cells[i] = start.code;
  return s;
}
let dropped = [];        // { name, file, error, editorError } for each file brought, in the list
async function bring(fileList) {
  for (const f of fileList) {
    if (/\.(sav|srm)$/i.test(f.name)) { await loadSav(f); continue; }
    const entry = { name: f.name.replace(/\.json$/i, "").trim() || "LEVEL", file: null, error: "", editorError: "" };
    try {
      const text = await f.text();
      let json; try { json = JSON.parse(text); } catch (err) { throw new Error("not a JSON file"); }
      if (!looksLikeLevel(json)) throw new Error("not a level of the PC editor");
      entry.file = L.fromJSON(json, tables, entry.name, { asMade: madeMarks().includes(hash(text)) });
      try { L.packSave(entry.file); } catch (err) { entry.editorError = err.message; }
    } catch (err) { entry.error = err.message; }
    dropped = dropped.filter((d) => d.name !== entry.name);
    dropped.push(entry);
  }
  showDropped();
}
function showDropped() {
  const list = $("dropped"); list.textContent = "";
  for (const d of dropped) {
    const li = el("li");
    li.append(el("span", "name", d.name));
    if (d.error) li.append(el("span", "what bad", d.error));
    else {
      const f = d.file, s0 = f.sections[0];
      li.append(el("span", "what", plural(f.sections.length, "section") + ", the first " + s0.w + " x " + s0.h + " cells"));
      const open = el("button", "", "Open in the editor");
      open.disabled = !!d.editorError;
      open.title = d.editorError ? "Not for the editor: " + d.editorError : "Make this the level MAKE A LEVEL and PLAY MY LEVEL use. It replaces the level in the editor.";
      open.addEventListener("click", () => openInEditor(d));
      li.append(open);
      // what the converter did not understand, briefly
      const lost = [...f.unknown, ...f.notes];
      if (lost.length) li.append(el("span", "warn", "Not understood, left out: " + lost.slice(0, 6).join("; ") + (lost.length > 6 ? "; and " + (lost.length - 6) + " more" : "")));
      if (d.editorError) li.append(el("span", "warn", "Not for the editor: " + d.editorError + "."));
    }
    const drop = el("button", "", "×"); drop.title = "Take it off this list";
    drop.addEventListener("click", () => { dropped = dropped.filter((x) => x !== d); showDropped(); });
    li.append(drop);
    list.append(li);
  }
  $("toCart").disabled = !dropped.some((d) => d.file);
  $("toCart").classList.toggle("go", !$("toCart").disabled);
  $("clearDropped").hidden = !dropped.length;
}
const bringNote = (text, bad) => { const p = $("bringNote"); p.textContent = text; p.classList.toggle("bad", !!bad); };
async function putOnCartridge() {
  const fresh = dropped.filter((d) => d.file).map((d) => plainFile(d.file));
  if (!fresh.length) return;
  const names = new Set(fresh.map((f) => cartName(f.name)));
  try {
    // a level brought again takes the place of the one added before under that name
    await setAdded([...fresh, ...added.filter((f) => !names.has(cartName(f.name)))]);
  } catch (err) {
    bringNote("The levels do not fit on the cartridge: " + err.message + ". Nothing was changed.", true);
    say("The levels do not fit on the cartridge", 6000);
    return;
  }
  bringNote("On the cartridge: " + fresh.map((f) => cartName(f.name)).join(", ") + ". The console was restarted: pick the level with left and right on the title.");
  say("Added " + plural(fresh.length, "level") + ": pick with left and right on the title", 6000);
  dropped = dropped.filter((d) => !d.file); showDropped();
}
function openInEditor(d) {
  if (!confirm("Open \"" + d.name + "\" in the editor?\n\nThis replaces the level that is in the editor now. (Take it out first if you want to keep it.)")) return;
  try {
    restartWith(L.packSave(withStartMark(d.file.sections[0])));
  } catch (err) { bringNote("Could not open it in the editor: " + err.message, true); return; }
  bringNote("\"" + d.name + "\" is in the editor. The console was restarted: choose MAKE A LEVEL or PLAY MY LEVEL on the title.");
  say("In the editor: choose MAKE A LEVEL on the title", 6000);
}
$("pick").addEventListener("change", (ev) => { bring([...ev.target.files]); ev.target.value = ""; });
$("toCart").addEventListener("click", putOnCartridge);
$("clearDropped").addEventListener("click", () => { dropped = []; showDropped(); });
$("original").addEventListener("click", async () => {
  if (!confirm("Take the added levels off the cartridge?\n\nThe level in the editor is kept.")) return;
  await setAdded([]);
  bringNote("The cartridge is the original one again.");
});
// ------------------------------------------------------------------ the three cartridges: the game in three looks
let stock = null;        // the noir cartridge, game.nes; one's own differs from it only in pictures and sound, Sunny also has more creatures
let sunny = null;        // sunny.nes, fetched when it is first wanted
let own = null;          // { rom, name }: the game with the graphics and sound of a file brought here
let skin = "noir", request = 0;
const SKIN_NAMES = { noir: "Noir", sunny: "Sunny" };
const skinInfo = (text, bad) => { $("skinInfo").textContent = text; $("skinInfo").classList.toggle("bad", !!bad); };
const withAdded = (base) => (added.length ? buildRom(added, base).rom : base);
const getSunny = async () => {
  if (sunny) return sunny;
  const bytes = new Uint8Array(await (await fetchOk("sunny.nes")).arrayBuffer());
  if (bytes.length !== stock.length || bytes[0] !== 0x4E || bytes[1] !== 0x45 || bytes[2] !== 0x53) throw new Error("sunny.nes is not the cartridge");
  return (sunny = bytes);
};
function showSkin() {
  for (const [id, name] of [["pickNoir", "noir"], ["pickSunny", "sunny"], ["playOwn", "own"]]) $(id).setAttribute("aria-pressed", String(skin === name));
  $("own").classList.toggle("on", skin === "own");
  $("playOwn").textContent = skin === "own" ? "Playing" : "Play here";
}
async function playSkin(name) {
  if (!emu) { skinInfo("Wait for the game to start, then try again."); return; }
  if (name === skin) return;
  const id = ++request;
  try {
    const next = name === "own" ? own.rom : name === "sunny" ? await getSunny() : stock;
    if (id !== request) return;                              // (another one was picked meanwhile)
    const current = withAdded(next);
    boot(current, sramNow());
    original = next; rom = current; skin = name;
    if (name !== "own") lsSet(KEY_SKIN, name);               // (a file brought here is not kept)
    showSkin();
    skinInfo("Now playing: " + (SKIN_NAMES[name] || "the game with " + own.name) + ". The level in the editor and the levels you added are kept.");
  } catch (err) { if (id === request) skinInfo("Could not change the cartridge: " + err.message, true); }
}
// a cartridge file: its graphics and sound go onto a copy of the game, which can then be played here or downloaded
async function bringCartridge(file) {
  if (!stock) { skinInfo("Wait for the game to start, then try again."); return; }
  const id = ++request;
  skinInfo("Preparing " + file.name + "…");
  try {
    const result = {}, { reskin } = await import("./cartridge.js?v=8");
    const made = await reskin(file, stock, await (await fetchOk("skin.json")).json(), result);
    if (id !== request) return;
    own = { rom: made, name: file.name };
    if (skin === "own") { skin = ""; }                       // (the one running is the file brought before)
    $("ownName").textContent = file.name; $("ownHint").textContent = "Ready. Click to pick another"; $("ownReady").hidden = false;
    showSkin();
    skinInfo((result.audio ? "Its graphics, music and sounds are" : "Its graphics are in; the music was not recognized, so the game keeps its own. It is") + " on the cartridge. Play it here, or download the .nes for an emulator or a flash cartridge.");
  } catch (err) { if (id === request) skinInfo(err.message, true); }
}
$("pickNoir").addEventListener("click", () => playSkin("noir"));
$("pickSunny").addEventListener("click", () => playSkin("sunny"));
$("playOwn").addEventListener("click", () => { if (own && skin !== "own") playSkin("own"); });
$("saveOwn").addEventListener("click", () => { if (own) download(withAdded(own.rom), "platform-maker-custom.nes"); });
$("choose").addEventListener("click", () => $("donor").click());
$("donor").addEventListener("change", (ev) => { const file = ev.target.files[0]; ev.target.value = ""; if (file) bringCartridge(file); });
// files dropped anywhere on the page
let dragDepth = 0;
addEventListener("dragenter", (ev) => { if (ev.dataTransfer && [...ev.dataTransfer.types].includes("Files")) { dragDepth++; document.body.classList.add("dragging"); } });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
addEventListener("dragover", (ev) => { if (ev.dataTransfer && [...ev.dataTransfer.types].includes("Files")) ev.preventDefault(); });
addEventListener("drop", (ev) => {
  dragDepth = 0; document.body.classList.remove("dragging");
  if (!ev.dataTransfer || !ev.dataTransfer.files.length) return;
  ev.preventDefault();
  const files = [...ev.dataTransfer.files];
  const donor = files.find(f => /\.(nes|fds)$/i.test(f.name));
  if (donor) { bringCartridge(donor); $("skins").scrollIntoView({ block: "nearest" }); return; }
  bring(files);
  $("bring").scrollIntoView({ block: "nearest" });
});

// ------------------------------------------------------------------ take my level out
$("takeOut").addEventListener("click", () => {
  const out = $("takeNote");
  const section = emu && L.readSave(emu.sram());
  if (!section) { out.textContent = "There is no level in the editor yet: choose MAKE A LEVEL on the title first."; return; }
  let name = $("outName").value.trim().replace(/[\\/:*?"<>|]/g, " ") || "MY LEVEL";
  if (!/\.json$/i.test(name)) name += ".json";
  const notes = [];
  const text = L.stringify(L.toJSON({ name: name.replace(/\.json$/i, ""), sections: [section] }, tables, notes));
  rememberMade(text);
  download(text, name, "application/json");
  out.textContent = "Saved " + name + ": " + section.w + " x " + section.h + " cells, " + plural(section.warps.length, "pipe or door link") + "."
    + (notes.length ? " Note: " + notes.join("; ") + "." : "");
});

// ------------------------------------------------------------------ the cartridge and the save, as files
$("dlRom").addEventListener("click", () => download(rom, "platform-maker" + (skin === "noir" ? "" : skin === "sunny" ? "-sunny" : "-custom") + (added.length ? "-with-my-levels" : "") + ".nes"));
$("dlSav").addEventListener("click", () => { if (emu) download(sramNow(), "platform-maker.sav"); });
async function loadSav(f) {
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (bytes.length !== L.SAVE_SIZE) { say("That is not this cartridge's save: it must be " + L.SAVE_SIZE + " bytes", 6000); return; }
  if (!confirm("Load " + f.name + "?\n\nThis replaces the level that is in the editor now.")) return;
  restartWith(bytes);
  say(L.readSave(bytes) ? "Save loaded: the level is in the editor" : "Save loaded (there was no level in it: the editor starts a new one)", 6000);
}
$("pickSav").addEventListener("change", (ev) => { if (ev.target.files[0]) loadSav(ev.target.files[0]); ev.target.value = ""; });
$("restart").addEventListener("click", () => { if (emu) { boot(rom, sramNow()); say("Restarted", 1500); } });
$("fs").addEventListener("click", () => {
  const st = $("stage");
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (st.requestFullscreen || st.webkitRequestFullscreen).call(st);
  } catch (err) { say("No full screen here", 3000); }
});

// ------------------------------------------------------------------ the frames
const canvas = $("screen"), ctx = canvas.getContext("2d");
let image = null;
const draw = () => {
  const m = mesen, w = m._nes_fb_w(), h = m._nes_fb_h();
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; image = null; }
  if (!image) image = ctx.createImageData(w, h);
  image.data.set(new Uint8Array(m.HEAPU8.buffer, m._nes_fb(), w * h * 4)); ctx.putImageData(image, 0, 0);
};
const frame = () => {
  const m = mesen;
  releaseDue(); pollPads(); applyPads();
  m._nes_frame(); frameNo++;
  const n = m._nes_audio_take();
  if (soundOn() && n) { const a = new Int16Array(n * 2); a.set(new Int16Array(m.HEAP16.buffer, m._nes_audio(), n * 2)); node.port.postMessage(a, [a.buffer]); sent += n; }
  if (frameNo % 120 === 0) persist();                        // the level, a moment after it changed
};
const showMsg = () => {
  const now = performance.now(), passing = now < noteUntil;
  const t = passing ? note
    : touched && ac && ac.state !== "running" ? "Sound is off: click or press a key"
    : !touched ? "Click the screen or press a key for sound"
    : matchMedia("(pointer:coarse)").matches ? "" : "Arrows · Z = B · X = A · Enter = START · Shift = SELECT";
  if (msg.textContent !== t) msg.textContent = t;
  msg.classList.toggle("act", passing);
};
// As many frames as the sound has room for (so it never runs dry or piles up); with no sound, as the clock says.
let acc = 0, last = performance.now(), errors = 0;
const stats = { frames: 0, ticks: 0 };
const tick = (now) => {
  requestAnimationFrame(tick);
  const dt = Math.min(now - last, 100); last = now;
  if (emu) try {
    let n = 0;
    if (soundOn()) { const per = rate / FPS, want = rate * 0.07; while (n < 4 && waiting() + n * per < want) n++; acc = 0; }
    else { acc += dt / 1000 * FPS; n = Math.min(4, Math.floor(acc)); acc -= Math.floor(acc); }
    for (let i = 0; i < n; i++) frame();
    if (n) draw();
    stats.frames += n; stats.ticks++;
  } catch (err) { if (errors++ < 3) console.error(err); }
  showMsg();
};
// the level is also kept when the page is put away or closed
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") persist(); });
addEventListener("pagehide", persist);

// ------------------------------------------------------------------ the start
const loadScript = (src) => new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("the emulator was not found at " + src)); document.head.append(s); });
const fetchOk = async (url) => { const r = await fetch(url, { cache: "no-cache" }); if (!r.ok) throw new Error("no " + url); return r; };
(async () => {
  try {
    const base = (document.documentElement.dataset.mesen || "./").replace(/\/?$/, "/");
    $("mesenLicence").href = base + "MESEN-LICENSE";
    const [, romBuf, tabs, kept] = await Promise.all([
      loadScript(base + "mesen.js"),
      fetchOk("game.nes").then((r) => r.arrayBuffer()),
      fetchOk("tables.json").then((r) => r.json()),
      dbGet("added").catch(() => null),
      soundReady]);
    tables = tabs; original = new Uint8Array(romBuf);
    if (original[0] !== 0x4E || original[1] !== 0x45 || original[2] !== 0x53 || levelBanks(original) < 1) throw new Error("game.nes is not the cartridge");
    filesOf(original);                                         // (throws if there are none)
    stock = original;
    if (lsGet(KEY_SKIN) === "sunny") try { original = await getSunny(); skin = "sunny"; } catch (err) { console.warn(err); }
    rom = original; banksUsed = buildRom([]).banks;
    if (Array.isArray(kept) && kept.length) {
      // the added levels are packed again onto the cartridge as it is today (the game may have been updated since)
      try { const built = buildRom(kept); added = kept; rom = built.rom; banksUsed = built.banks; }
      catch (err) { bringNote("The levels added before no longer fit on the cartridge (" + err.message + "): it is the original one.", true); }
    }
    mesen = await window.Mesen({ locateFile: (f) => base + f });
    mesen._nes_init(rate);
    boot(rom, storedSram());
    showSkin();
    showCart(); showDropped();
    requestAnimationFrame(tick);
  } catch (err) {
    console.error(err);
    msg.textContent = "Could not start: " + err.message; msg.classList.add("act");
  }
})();

// for tests (tools/t_web.mjs)
window.platformMaker = { L, stats, seats, bring, persist,
  get running() { return !!emu; }, get mesen() { return mesen; }, get tables() { return tables; }, get rom() { return rom; },
  get original() { return original; }, get added() { return added; }, get dropped() { return dropped; }, get baseFiles() { return filesOf(original); },
  get skin() { return skin; }, get own() { return own; }, sram: () => sramNow(), get sound() { return !!soundOn(); } };
})();
