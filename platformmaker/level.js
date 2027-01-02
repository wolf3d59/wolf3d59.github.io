// Levels: the PC editor's JSON <-> this game's bytes.  Used by the build (node) and by the web page.
// One file, no dependencies: `require("./level.js")` in node, `<script src="level.js">` (-> window.L) in a browser.
//
//   L.fromJSON(json, tables, name, opts) -> { name, sections: [section], unknown: [..], notes: [..] }
//                                        opts.asMade: the JSON was written by L.toJSON (see there)
//   L.toJSON(file, tables, notes)     -> the PC editor's JSON (the cells we know, by their plainest equivalent)
//   L.stringify(json)                 -> that JSON as text, laid out the way the PC editor writes it
//   L.encodeSection(section)          -> { head: Uint8Array, cols: [Uint8Array] }
//   L.decodeSection(bytes, at, banked)-> section   (bytes in one piece as in battery RAM; banked: ROM banks, see below)
//   L.sectionBytes(section)           -> Uint8Array: header, warps, columns in one piece
//   L.packRom(files, firstBank, font, maxBanks) -> { bytes: whole 8 KB banks with the directory in front, banks: used }
//   L.unpackRom(bankBytes, firstBank, font)     -> [{ name, sections }]   (the mirror of packRom)
//   L.packSave(section)               -> Uint8Array(8192): battery RAM holding the section as the editor's level
//   L.putSave(sram, section)          -> the same, written into an existing 8 KB image
//   L.readSave(sram)                  -> section, or null when there is no valid level
//
// section = { name, w, h, theme, music, flags, sx, sy, warps: [{x,y,kind,sec,dx,dy,exit}], cells: Uint8Array(w*h) [x*h+y] }
// tables  = { tiles: build/tiles.json, tilemap: {"tx,ty": NAME}, objmap: {NAME: {cell, mods}}, collision: {...} }
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.L = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const BANK = 0x2000;
  const LEVEL_BANKS = 39;                 // PRG banks 3..41 hold the levels (nes.cfg)
  // the PC editor's backgrounds, in the order of the theme number a section carries (tools/art.py has the same list)
  const THEME_NAMES = ["CLASSIC", "CAVE", "CASTLE", "UNDERWATER", "STARRY NIGHT", "SNOW", "DESERT", "GHOST", "CLOUDS", "BLUE CAVE", "CAVE ENTRANCE",
    "DESERT BRICKS", "CASTLE GARDEN", "MOUNTAIN", "HILLS", "SKY HILLS", "SNOW HILLS", "ICE", "METAL", "PIPES", "WATERFALL", "FOREST", "BONUS", "HOUSE",
    "MINIGAME", "DUNGEON", "VOLCANO", "FORT", "AIRSHIP", "STORM"];
  const THEMES = {};
  THEME_NAMES.forEach((n, i) => { THEMES[n] = i; });
  THEMES.NIGHT = THEMES["STARRY NIGHT"];
  const THEME_OF = { NIGHT: "STARRY NIGHT", SPACE: "STARRY NIGHT", FACTORY: "CAVE", TOWER: "CASTLE", BEACH: "DESERT", "GHOST HOUSE": "GHOST" };   // other names met in files
  // the music number of a section = the place of its MUSIC name here; every tune of the PC game has one
  // (0-7 are what they always were: levels made on the console have them).  src/sound_ids.inc LEVEL_SONGS is
  // the cartridge's side of this list; tools/mml2nes.py checks that the two agree.
  const MUSIC_NAMES = ["LAND", "CAVE", "CASTLE", "SWIM", "SECRET", "ATHLETIC", "BOSS", "GHOST",
    "BLOCKS", "WATER", "FOREST", "RAILROAD", "ROAD", "SAFARI", "SUBCON", "SUBCON CAVE", "SUBCON BOSS",
    "TOWER", "WINE", "YOSHI", "FACTORY", "VOLCANO", "BONUS", "HAMMER BATTLE", "FORT", "AIRSHIP",
    "CIRCUIT", "CHOCO", "MUSIC BOX", "GRASS", "DESERT", "BEACH", "GIANT", "GROUND", "SKY", "ICE",
    "PIPE", "DARK", "FINAL BOSS", "NO MUSIC"];
  const MUSIC = {}; MUSIC_NAMES.forEach((n, i) => { MUSIC[n] = i; });
  const MUSIC_OF = { DREAM: "SUBCON", "DREAM CAVE": "SUBCON CAVE", "DREAM BOSS": "SUBCON BOSS", MARSH: "YOSHI", MIRE: "CHOCO" };   // the names the PC game shows for some
  const FLAG_WATER = 1, FLAG_CLASSIC = 2;
  const WARP_KIND = { "WARP TOP": 0, "WARP BOTTOM": 1, "WARP LEFT": 2, "WARP RIGHT": 3, DOOR: 4, "LOCKED DOOR": 4, "BOSS DOOR": 4 };
  const EXIT = { NONE: 0, UP: 1, DOWN: 2, LEFT: 3, RIGHT: 4, DOOR: 5 };
  const MIN_W = 17, MIN_H = 13;
  const MAX_FILES = 63;                   // the title menu works out a directory entry's place in 8 bits (src/edit.s @name)
  // battery RAM (8 KB at CPU $6000): see src/edit.s save_check / new_level
  const SAVE_SIZE = 0x2000, SAVE_CPU = 0x6000, SAVE_BASE = 0x800, SAVE_LEVEL = 0x810, SAVE_LIMIT = 0x1FF0, MAX_EDIT_H = 224;

  function names(tables) {
    const byName = {}, byCode = {}, cls = {};
    for (const c of tables.tiles.cells) { byName[c.name] = c.code; byCode[c.code] = c.name; cls[c.code] = c.cls; }
    return { byName, byCode, cls };
  }
  const key = (x, y) => x + "," + y;
  const xy = (k) => k.split(",").map(Number);

  // ------------------------------------------------------------------ JSON -> sections
  function fromJSON(json, tables, fileName, opts) {
    const N = names(tables), C = N.byName;
    // asMade: the JSON is L.toJSON's own.  Then the slots and objects toJSON borrowed for cells the PC editor has
    // no name for mean those cells again, ground and lava stay exactly as written (no grass put on, no lava
    // surface taken off), the start gets its mark, and a pole only runs down through air: so that what the
    // on-console editor made comes back cell for cell.  Without it everything is read as a PC level, as before.
    const asMade = !!(opts && opts.asMade);
    const own = asMade ? exportTable(tables) : { ownTile: {}, ownObj: {} };
    const tileOf = (slot, bg) => own.ownTile[slot] || tileCell(slot, tables, bg);
    // the game starts in section 0: that is MAIN, wherever the PC editor happened to write it
    const secNames = Object.keys(json);
    if (secNames.indexOf("MAIN") > 0) { secNames.splice(secNames.indexOf("MAIN"), 1); secNames.unshift("MAIN"); }
    const out = { name: fileName || "LEVEL", sections: [], notes: [] };
    const unknown = {};
    const dests = {};                                        // destination name -> {sec, x, y, exit}
    const pending = [];
    secNames.forEach((sn, si) => {
      const s = json[sn];
      const w0 = Math.round(s.WIDTH), h0 = Math.round(s.HEIGHT);
      // objects may sit outside WIDTH x HEIGHT: grow to hold everything
      let w = w0, h = h0;
      for (const layer of ["TILES", "OBJECTS"]) for (const k in (s[layer] || {})) { const [x, y] = xy(k); if (x >= w) w = x + 1; if (y >= h) h = y + 1; }
      const padTop = Math.max(0, MIN_H - h); h += padTop; w = Math.max(w, MIN_W);
      const cells = new Uint8Array(w * h);
      const put = (x, y, c) => { y += padTop; if (x >= 0 && y >= 0 && x < w && y < h) cells[x * h + y] = c; };
      const get = (x, y) => { y += padTop; return x >= 0 && y >= 0 && x < w && y < h ? cells[x * h + y] : 0; };
      const marks = s.MARKERS || {}, mods = s.MODIFIERS || {};
      for (const k in (s.TILES_BG || {})) { const [x, y] = xy(k); const n = tileOf(s.TILES_BG[k], true); if (n && n !== "AIR" && N.cls[C[n]] === "AIR") put(x, y, C[n]); }
      for (const k in (s.TILES || {})) { const [x, y] = xy(k); const n = tileOf(s.TILES[k], false); if (n === undefined) unknown["tile " + s.TILES[k]] = 1; else if (n !== "AIR") put(x, y, C[n]); }
      let sx = 2, sy = h - 3 - padTop, haveStart = false;
      const poles = [];
      for (const k in (s.OBJECTS || {})) {
        const [x, y] = xy(k); const o = s.OBJECTS[k]; const m = mods[k], mk = marks[k];
        const n = own.ownObj[o + "|" + (m || "")] || objCell(o, m, mk, tables);
        if (!n) { unknown["object " + o] = 1; continue; }
        if (C[n] === undefined) { unknown["cell " + n] = 1; continue; }
        if (n === "START") { if (!haveStart) { sx = x; sy = y + 1; haveStart = true; } continue; }
        if (n === "POLE_TOP") {                              // the pole runs down to the ground
          put(x, y, C.POLE_TOP);
          if (asMade) { poles.push([x, y]); continue; }
          for (let yy = y + 1; yy < h - padTop && solidCls(N.cls[get(x, yy)]) === false; yy++) put(x, yy, C.POLE);
          continue;
        }
        if (n === "LAVA_TOP" && !asMade) { put(x, y, get(x, y - 1) === C.LAVA_TOP || get(x, y - 1) === C.LAVA ? C.LAVA : C.LAVA_TOP); continue; }
        if (n === "CHECKPOINT") { put(x, y + 2, C[n]); continue; }   // the PC flag is three cells tall, named by its top: ours is the cell one walks through
        put(x, y, C[n]);
      }
      if (asMade) {
        for (const [x, y] of poles) for (let yy = y + 1; yy < h - padTop && get(x, yy) === 0; yy++) put(x, yy, C.POLE);
        if (haveStart) put(sx, sy, C.START);                 // the editor's start mark, on the cell he stands in
      }
      // lava under lava is plain lava; ground with nothing on it gets its top
      if (!asMade) for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
        const c = cells[x * h + y];
        if (c === C.GROUND && (y === 0 || !solidCls(N.cls[cells[x * h + y - 1]]))) cells[x * h + y] = C.GROUND_TOP;
        if (c === C.LAVA_TOP && y > 0 && (cells[x * h + y - 1] === C.LAVA_TOP || cells[x * h + y - 1] === C.LAVA)) cells[x * h + y] = C.LAVA;
      }
      // a coin under the dark wall, or under such a coin, is in a room filled with it: it has that behind it
      for (let x = 0; x < w; x++) for (let y = 1; y < h; y++)
        if (cells[x * h + y] === C.COIN && C.COIN_DARK && (cells[x * h + y - 1] === C.WINDOW || cells[x * h + y - 1] === C.COIN_DARK)) cells[x * h + y] = C.COIN_DARK;
      for (const k in marks) if (marks[k] === "DOOR" || marks[k] === "LOCKED DOOR" || marks[k] === "BOSS DOOR") { const [x, y] = xy(k); put(x, y, C.DOOR_TOP); put(x, y + 1, C.DOOR_BOT); }
      const sec = { name: sn, w, h, theme: THEMES[THEME_OF[s.BACKGROUND] || s.BACKGROUND] || 0, music: MUSIC[MUSIC_OF[s.MUSIC] || s.MUSIC] || 0,
        flags: (s.BACKGROUND === "UNDERWATER" ? FLAG_WATER : 0) | (s.CLASSIC_SCROLL ? FLAG_CLASSIC : 0), sx, sy: sy + padTop, warps: [], cells, haveStart };
      out.sections.push(sec);
      // destinations: a DESTINATION:name modifier; the way out is a direction marker close by, or a door
      for (const k in mods) if (mods[k].startsWith("DESTINATION:")) {
        const [x, y] = xy(k); let exit = EXIT.NONE, ex = x;
        if (WARP_KIND[marks[k]] === 4) exit = EXIT.DOOR;
        else for (const d of [0, 1, 2, -1, -2]) { const mk = marks[key(x + d, y)]; if (mk && EXIT[mk]) { exit = EXIT[mk]; break; } }
        const d = { sec: si, x: ex, y: y + padTop, exit };
        dests[sn + "|" + mods[k].slice(12)] = d; if (!(mods[k].slice(12) in dests)) dests[mods[k].slice(12)] = d;
      }
      // entrances: the marker says how one goes in; the TEXT:dest,section modifier is on it or on the nearest WARP MARKER
      // (asMade: toJSON writes the ways in first and then their WARP MARKERs in the same order, so they pair up by
      //  their order, and a door after the last of them leads nowhere; "nearest" could give it a neighbour's link)
      const texts = asMade ? Object.keys(marks).filter((k2) => marks[k2] === "WARP MARKER" && mods[k2] && mods[k2].startsWith("TEXT:")) : [];
      let ti = 0;
      for (const k in marks) if (marks[k] in WARP_KIND) {
        const [x, y] = xy(k); let t = mods[k] && mods[k].startsWith("TEXT:") ? mods[k] : null;
        if (!t && asMade) t = ti < texts.length ? mods[texts[ti++]] : null;
        else if (!t) {
          let best = 1e9;
          for (const k2 in marks) if (marks[k2] === "WARP MARKER" && mods[k2] && mods[k2].startsWith("TEXT:")) {
            const [x2, y2] = xy(k2); const d = Math.abs(x2 - x) * 2 + Math.abs(y2 - y);
            if (d < best) { best = d; t = mods[k2]; }
          }
          if (best > 40) t = null;
        }
        if (t && t.includes(",")) { const [dn, ds] = t.slice(5).split(","); pending.push({ sec, x, y: y + padTop, kind: WARP_KIND[marks[k]], dest: dn, dsec: ds }); }
      }
    });
    for (const p of pending) {
      const d = dests[p.dsec + "|" + p.dest] || dests[p.dest];        // (a misspelt section name: any section that has the place)
      if (!d) { out.notes.push("warp to " + p.dest + " leads nowhere"); continue; }
      p.sec.warps.push({ x: p.x, y: p.y, kind: p.kind, sec: d.sec, dx: d.x, dy: d.y, exit: d.exit });
    }
    out.unknown = Object.keys(unknown);
    return out;
  }
  const solidCls = (c) => c === "SOLID" || c === "BLOCK" || c === "BRICK" || c === "HURT" || c === "NOTE" || c === "ICE";
  function tileCell(slot, tables, bg) {
    if (tables.tilemap && slot in tables.tilemap) return tables.tilemap[slot];
    const col = tables.collision && tables.collision[slot];
    if (!col) return "AIR";
    const kinds = col.map((c) => c[0]);
    if (kinds.includes("solid")) return "GROUND";
    if (kinds.includes("solidtop")) return "SEMI";
    return "AIR";
  }
  // the cell an object stands for: its own, or what its modifier (what a block holds) or marker (which way) makes it
  function objCell(o, m, mk, tables) {
    const e = tables.objmap && tables.objmap[o];
    let n = e ? e.cell : FALLBACK_OBJ[o];
    if (e && m && e.mods && e.mods[m]) n = e.mods[m];
    if (n === "FIREBAR_CW" && mk === "COUNTERCLOCKWISE") n = "FIREBAR_CCW";
    if (n === "PLATFORM_H" && (mk === "UP" || mk === "DOWN")) n = "PLATFORM_V";
    return n;
  }
  const FALLBACK_OBJ = { MARIO: "START", GOOMBA: "GOOMBA", KOOPA: "KOOPA", "RED KOOPA": "KOOPA_RED", COIN: "COIN", "QUESTION BLOCK": "Q_COIN",
    BRICK: "BRICK", "BUMP BLOCK": "STONE", CHECKPOINT: "CHECKPOINT", FLAGPOLE: "POLE_TOP", "SPIKED BLOCK": "SPIKE", LAVA: "LAVA_TOP",
    "PIRANHA PLANT": "PIRANHA", SPRING: "SPRING", AXE: "AXE", "COLLAPSING BRIDGE": "BRIDGE" };

  // ------------------------------------------------------------------ sections -> bytes
  function encodeColumn(cells, x, h) {
    let n = h; while (n > 0 && cells[x * h + n - 1] === 0) n--;
    const t = [];
    for (let y = 0; y < n;) {
      const c = cells[x * h + y]; let run = 1;
      while (y + run < n && cells[x * h + y + run] === c) run++;
      t.push(c); let more = run - 1;
      while (more > 0) { const k = Math.min(more, 64); t.push(0xC0 + k - 1); more -= k; }
      y += run;
    }
    if (t.length > 250) t.length = 250;
    return Uint8Array.from([t.length, ...t, t.length]);
  }
  function encodeSection(s) {
    const head = [s.w & 255, s.w >> 8, s.h & 255, s.h >> 8, s.theme, s.music, s.flags, s.sx & 255, s.sx >> 8, s.sy & 255, s.sy >> 8, s.warps.length];
    for (const w of s.warps) head.push(w.x & 255, w.x >> 8, w.y & 255, w.y >> 8, w.kind, w.sec, w.dx & 255, w.dx >> 8, w.dy & 255, w.dy >> 8, w.exit);
    const cols = []; for (let x = 0; x < s.w; x++) cols.push(encodeColumn(s.cells, x, s.h));
    return { head: Uint8Array.from(head), cols };
  }
  // bytes in one piece (battery RAM).  banked: the bytes are whole 8 KB ROM banks, where a column never crosses
  // a bank: an $FF where a column's length should be, or the bank's last byte, means "go on in the next bank".
  function decodeSection(b, at, banked) {
    const u16 = (i) => b[at + i] | (b[at + i + 1] << 8);
    const s = { w: u16(0), h: u16(2), theme: b[at + 4], music: b[at + 5], flags: b[at + 6], sx: u16(7), sy: u16(9), warps: [] };
    let p = at + 12;
    for (let i = 0; i < b[at + 11]; i++, p += 11)
      s.warps.push({ x: b[p] | b[p + 1] << 8, y: b[p + 2] | b[p + 3] << 8, kind: b[p + 4], sec: b[p + 5], dx: b[p + 6] | b[p + 7] << 8, dy: b[p + 8] | b[p + 9] << 8, exit: b[p + 10] });
    s.cells = new Uint8Array(s.w * s.h);
    for (let x = 0; x < s.w; x++) {
      if (banked && ((p & (BANK - 1)) === BANK - 1 || b[p] === 0xFF)) p = (p & ~(BANK - 1)) + BANK;
      if (p >= b.length) throw new Error("level data runs past its end");
      const n = b[p]; let y = 0, cur = 0;
      for (let i = 1; i <= n; i++) {
        const t = b[p + i];
        if (t < 0xC0) { cur = t; if (y < s.h) s.cells[x * s.h + y] = cur; y++; }
        else for (let k = 0; k <= t - 0xC0; k++) { if (y < s.h) s.cells[x * s.h + y] = cur; y++; }
      }
      p += n + 2;
    }
    s.end = p;
    return s;
  }
  function sectionBytes(s) {
    const e = encodeSection(s); let n = e.head.length; for (const c of e.cols) n += c.length;
    const out = new Uint8Array(n); out.set(e.head, 0); let p = e.head.length;
    for (const c of e.cols) { out.set(c, p); p += c.length; }
    return out;
  }

  function fontBytes(name, font, n) {
    const out = new Uint8Array(n);
    const up = name.toUpperCase();
    for (let i = 0; i < n && i < up.length; i++) { const k = font.indexOf(up[i]); out[i] = k < 0 ? 0 : k; }
    return out;
  }

  // ROM: directory, section tables, sections.  A column never crosses a bank (see src/scroll.s).
  function packRom(files, firstBank, font, maxBanks) {
    if (files.length > MAX_FILES) throw new Error("the cartridge's menu holds " + MAX_FILES + " levels, not " + files.length);
    const banks = [new Uint8Array(BANK).fill(0xFF)]; let cur = 0;
    const b = () => banks[banks.length - 1];
    const closeBank = () => { const bk = b(); if (cur < BANK - 1) bk[cur] = 0xFF; bk[BANK - 1] = BANK - 1 - cur; banks.push(new Uint8Array(BANK).fill(0xFF)); cur = 0; };
    const room = (n) => { if (cur + n > BANK - 1) closeBank(); };
    const here = () => [firstBank + banks.length - 1, cur & 255, 0xA0 + (cur >> 8)];
    const write = (bytes) => { b().set(bytes, cur); cur += bytes.length; };
    const dirSize = 3 + files.length * 20;
    const dir = new Uint8Array(dirSize); dir[0] = 0x4C; dir[1] = 0x56; dir[2] = files.length;
    write(dir);
    files.forEach((f, fi) => {
      const tabSize = f.sections.length * 3; room(tabSize);
      const tabAt = [banks.length - 1, cur], tabPtr = here();
      write(new Uint8Array(tabSize));
      const e = 3 + fi * 20;
      banks[0].set(fontBytes(f.name, font, 16), e); banks[0][e + 16] = f.sections.length; banks[0].set(tabPtr, e + 17);
      f.sections.forEach((s, si) => {
        const enc = encodeSection(s);
        room(enc.head.length + enc.cols[0].length);
        banks[tabAt[0]].set(here(), tabAt[1] + si * 3);
        write(enc.head);
        for (const c of enc.cols) { room(c.length); write(c); }
      });
    });
    b()[BANK - 1] = BANK - 1 - cur; if (cur < BANK - 1) b()[cur] = 0xFF;
    if (maxBanks && banks.length > maxBanks) throw new Error("levels need " + banks.length + " banks, the cartridge has " + maxBanks);
    const out = new Uint8Array((maxBanks || banks.length) * BANK).fill(0xFF);
    banks.forEach((bk, i) => out.set(bk, i * BANK));
    return { bytes: out, banks: banks.length };
  }

  // The mirror of packRom: the level banks back into files.  `font` is build/tiles.json's font string (or the
  // tables themselves); names come back as text, without the spaces that pad them.
  function unpackRom(b, firstBank, font) {
    if (font && typeof font !== "string") font = font.tiles ? font.tiles.font : font.font;
    if (!b || b.length < 3 || b[0] !== 0x4C || b[1] !== 0x56) throw new Error("no level directory in these banks");
    // a pointer as packRom writes it (bank, address at $A000) -> offset into b
    const at = (p) => {
      const o = (b[p] - firstBank) * BANK + ((b[p + 1] | b[p + 2] << 8) - 0xA000);
      if (b[p] < firstBank || o < 0 || o >= b.length) throw new Error("a level pointer leads outside the level banks");
      return o;
    };
    const files = [];
    for (let fi = 0; fi < b[2]; fi++) {
      const e = 3 + fi * 20; let name = "";
      for (let i = 0; i < 16; i++) name += (font && font[b[e + i]]) || " ";
      const tab = at(e + 17), sections = [];
      for (let si = 0; si < b[e + 16]; si++) { const s = decodeSection(b, at(tab + si * 3), true); delete s.end; sections.push(s); }
      files.push({ name: name.replace(/ +$/, ""), sections });
    }
    return files;
  }

  // ------------------------------------------------------------------ battery RAM: the editor's level
  // At SAVE_BASE: 'P' 'E' 1, then the CPU address of the first byte after the level; the level (one section, as
  // sectionBytes makes it) at SAVE_LEVEL, ending before SAVE_LIMIT.  Below SAVE_BASE is the game's scratch memory.
  function oneSection(x) {
    if (x && x.sections) {
      if (x.sections.length !== 1) throw new Error("the editor holds one section; this level has " + x.sections.length);
      x = x.sections[0];
    }
    return x;
  }
  function putSave(sram, section) {
    const s = oneSection(section);
    if (!sram || sram.length !== SAVE_SIZE) throw new Error("battery RAM must be " + SAVE_SIZE + " bytes");
    if (s.h > MAX_EDIT_H) throw new Error("the editor cannot edit a level taller than " + MAX_EDIT_H + " rows (this one has " + s.h + ")");
    if (s.w < MIN_W || s.h < MIN_H) throw new Error("a level must be at least " + MIN_W + " x " + MIN_H + " cells");
    for (const w of s.warps) if (w.sec !== 0) throw new Error("a pipe or door leads to another section; the editor holds one section");
    const bytes = sectionBytes(s), room = SAVE_LIMIT - SAVE_LEVEL;
    if (bytes.length > room) throw new Error("the level needs " + bytes.length + " bytes; the editor's memory holds " + room);
    const end = SAVE_CPU + SAVE_LEVEL + bytes.length;
    sram.fill(0, SAVE_BASE, SAVE_SIZE);
    sram.set([0x50, 0x45, 1, end & 255, end >> 8], SAVE_BASE);
    sram.set(bytes, SAVE_LEVEL);
    return sram;
  }
  const packSave = (section) => putSave(new Uint8Array(SAVE_SIZE), section);
  function readSave(sram) {
    if (!sram || sram.length < SAVE_SIZE) return null;
    if (sram[SAVE_BASE] !== 0x50 || sram[SAVE_BASE + 1] !== 0x45 || sram[SAVE_BASE + 2] !== 1) return null;
    const end = (sram[SAVE_BASE + 3] | sram[SAVE_BASE + 4] << 8) - SAVE_CPU;
    if (end <= SAVE_LEVEL + 12 || end > SAVE_LIMIT) return null;
    const w = sram[SAVE_LEVEL] | sram[SAVE_LEVEL + 1] << 8, h = sram[SAVE_LEVEL + 2] | sram[SAVE_LEVEL + 3] << 8;
    // every column takes two bytes at least: a width that cannot be in there is not a level
    if (w < 1 || h < 1 || h > MAX_EDIT_H || SAVE_LEVEL + 12 + sram[SAVE_LEVEL + 11] * 11 + w * 2 > end) return null;
    const s = decodeSection(sram.subarray(0, SAVE_SIZE), SAVE_LEVEL);
    if (s.end !== end) return null;
    delete s.end;
    return s;
  }

  // ------------------------------------------------------------------ sections -> JSON
  // What toJSON writes for a cell.  Blocks, coins and enemies are OBJECTS (what a block holds: a MODIFIER; which way
  // a thing turns or moves: a MARKER); terrain and pipes are TILES by tileset slot; scenery is TILES_BG.
  const PLAIN_OBJ = { STONE: ["BUMP BLOCK"], BRICK: ["BRICK"], BRICK_BLUE: ["BLUE BRICK"], BRICK_MUSH: ["BRICK", "MUSHROOM"], BRICK_FLOWER: ["BRICK", "FIRE FLOWER"],
    BRICK_STAR: ["BRICK", "STAR"], BRICK_1UP: ["BRICK", "1UP"], BRICK_VINE: ["BRICK", "BEANSTALK"], BRICK_COIN: ["BRICK", "SPRING"],
    Q_COIN: ["QUESTION BLOCK"], Q_MUSH: ["QUESTION BLOCK", "MUSHROOM"], Q_FLOWER: ["QUESTION BLOCK", "FIRE FLOWER"], Q_STAR: ["QUESTION BLOCK", "STAR"],
    Q_1UP: ["QUESTION BLOCK", "1UP"], Q_MULTI: ["COIN CHAIN BLOCK"], Q_VINE: ["QUESTION BLOCK", "BEANSTALK"], Q_POISON: ["QUESTION BLOCK", "POISON SHROOM"],
    HID_COIN: ["HIDDEN BLOCK"], HID_MUSH: ["HIDDEN BLOCK", "MUSHROOM"], HID_FLOWER: ["HIDDEN BLOCK", "FIRE FLOWER"], HID_STAR: ["HIDDEN BLOCK", "STAR"],
    HID_1UP: ["HIDDEN BLOCK", "1UP"], HID_VINE: ["HIDDEN BLOCK", "BEANSTALK"], COIN: ["COIN"], SPIKE: ["SPIKED BLOCK"], LAVA_TOP: ["LAVA"], NOTE: ["NOTE BLOCK"],
    SPRING: ["SPRING"], VINE: ["VINE"], BRIDGE: ["COLLAPSING BRIDGE"], CHECKPOINT: ["CHECKPOINT"], POLE_TOP: ["FLAGPOLE"], AXE: ["AXE"],
    GOOMBA: ["GOOMBA"], KOOPA: ["KOOPA"], KOOPA_RED: ["RED KOOPA"], PARAGOOMBA: ["PARAGOOMBA"], PARAKOOPA: ["PARAKOOPA"], PARAKOOPA_RED: ["RED PARAKOOPA"],
    BUZZY: ["BUZZY BEETLE"], SPINY: ["SPINY"], PIRANHA: ["PIRANHA PLANT"], PIRANHA_DOWN: ["DOWN RED FIRE PIRANHA PLANT"], CHEEP: ["CHEEP CHEEP"], BLOOPER: ["BLOOPER"],
    BULLET: ["BULLET GENERATOR"], PODOBOO: ["BOUNCE PODOBOO"], FIREBAR_CW: ["FIREBAR", null, "CLOCKWISE"], FIREBAR_CCW: ["FIREBAR", null, "COUNTERCLOCKWISE"],
    HAMMER_BRO: ["HAMMER BRO"], PLATFORM_H: ["MOVING PLATFORM", null, "RIGHT"], PLATFORM_V: ["MOVING PLATFORM", null, "UP"], PLATFORM_FALL: ["FALLING PLATFORM"],
    BOSS: ["BOWSER"], THWOMP: ["THWOMP"], BOO: ["BOO"], MUSHROOM: ["BUBBLE ITEM", "MUSHROOM"], ONEUP: ["BUBBLE ITEM", "1UP"] };
  // the slot to use where the tileset has several for a cell (else: the first one the tile map has)
  const PLAIN_TILE = { GROUND: "1,5", PIPE_TL: "18,16", PIPE_TR: "19,16", PIPE_L: "18,17", PIPE_R: "19,17", HPIPE_LT: "20,16", HPIPE_LB: "20,17",
    HPIPE_T: "21,16", HPIPE_B: "21,17" };
  // Cells the PC editor has no name of its own for go out as something close.  A PC level reads them back as that
  // close thing; fromJSON with asMade reads them back as what they were.
  //   [layer of the look-alike, the look-alike (a cell name for a tile, an object name for an object), preferred slot]
  const BORROW = { GROUND_TOP: ["tile", "GROUND", "1,4"], PINE: ["tile", "TREE_TOP"], CASTLE_TOP: ["tile", "CASTLE_BG"], BRICK_MULTI: ["obj", "MULTICOIN BLOCK"] };
  // cells that only exist while playing go out as what they were before
  const SAME_AS = { USED: "STONE", CHECK_ON: "CHECKPOINT", COIN_DARK: "COIN" };

  // -> { how: { CELL: { layer, v, mod, mark } }, ownTile: { slot: CELL }, ownObj: { "OBJECT|MODIFIER": CELL } }
  // Every entry is checked against the tables, so that fromJSON reads each one back as the cell it was written for.
  function exportTable(tables) {
    const tm = tables.tilemap || {}, how = {}, ownTile = {}, ownObj = {}, slots = {}, cls = {};
    for (const k in tm) (slots[tm[k]] = slots[tm[k]] || []).push(k);
    for (const c of tables.tiles.cells) cls[c.name] = c.cls;
    const layerOf = (n) => (cls[n] === "AIR" ? "TILES_BG" : "TILES");
    for (const c of tables.tiles.cells) {
      const n = c.name, o = PLAIN_OBJ[n];
      if (o && objCell(o[0], o[1], o[2], tables) === n) how[n] = { layer: "OBJECTS", v: o[0], mod: o[1] || null, mark: o[2] || null };
      else if (slots[n]) how[n] = { layer: layerOf(n), v: PLAIN_TILE[n] && tm[PLAIN_TILE[n]] === n ? PLAIN_TILE[n] : slots[n][0] };
    }
    for (const n in BORROW) {
      if (how[n] || !(n in cls)) continue;
      const [kind, like, pref] = BORROW[n];
      if (kind === "obj") { how[n] = { layer: "OBJECTS", v: like, mod: null, mark: null }; ownObj[like + "|"] = n; continue; }
      const taken = how[like] && how[like].v;
      const slot = pref && tm[pref] === like && pref !== taken ? pref : (slots[like] || []).find((s) => s !== taken);
      if (slot) { how[n] = { layer: layerOf(n), v: slot }; ownTile[slot] = n; }
    }
    for (const n in SAME_AS) if (!how[n] && how[SAME_AS[n]]) how[n] = how[SAME_AS[n]];
    return { how, ownTile, ownObj };
  }

  // the cells at distance r (the larger of across and down) around a cell
  function ring(r) {
    const out = [];
    for (let dy = r; dy >= -r; dy--) for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) === r) out.push([dx, dy]);
    return out;
  }
  const KIND_NAME = ["WARP TOP", "WARP BOTTOM", "WARP LEFT", "WARP RIGHT", "DOOR"], EXIT_NAME = [null, "UP", "DOWN", "LEFT", "RIGHT", "DOOR"];
  const nameOf = (table, v, dflt) => Object.keys(table).find((k) => table[k] === v) || dflt;

  // The PC editor's JSON for a file, the inverse of fromJSON:
  //   - the start is the MARIO object, one row above the cell he stands in;
  //   - a door is a DOOR marker on its top cell; a pole is a FLAGPOLE object at its top;
  //   - a way in (pipe mouth or door) is its marker, and next to it a WARP MARKER with the modifier
  //     TEXT:place,section; the place it leads to is a DESTINATION:place modifier on that cell, with an
  //     UP/DOWN/LEFT/RIGHT marker beside it for the way one comes out (a door: its DOOR marker).
  // Cells with no PC equivalent are left out.  When `notes` (an array) is given it is told, in words, how much
  // would not come back the same through fromJSON(.., { asMade: true }).
  function toJSON(file, tables, notes) {
    const N = names(tables), X = exportTable(tables), out = {};
    // section names: MAIN first, then their own where they can be told apart
    const secName = [];
    file.sections.forEach((s, si) => {
      let n = si === 0 ? "MAIN" : String(s.name || "");
      // (a name that is a whole number would move in front of MAIN when JavaScript reads the JSON again)
      if (si > 0 && (!n || n === "MAIN" || /^\d+$/.test(n) || n.includes(",") || n.includes("|") || secName.includes(n))) n = "S" + si;
      secName.push(n);
    });
    // places warps lead to; warps to the same place share one
    const dests = [], destOf = {};
    const destName = (w) => {
      const k = [w.sec, w.dx, w.dy, w.exit].join(",");
      if (!destOf[k]) { destOf[k] = "D" + (dests.length + 1); dests.push({ name: destOf[k], sec: w.sec, x: w.dx, y: w.dy, exit: w.exit }); }
      return destOf[k];
    };
    // the cells ways in lead to are kept free for their DESTINATION (under a hanging pipe that is the first free cell)
    const arrivals = new Set();
    for (const s of file.sections) for (const w of s.warps) arrivals.add(w.sec + "|" + key(w.dx, w.dy));
    file.sections.forEach((s, si) => {
      const water = (s.flags & FLAG_WATER) !== 0;
      let bg = water ? "UNDERWATER" : nameOf(THEMES, s.theme, "CLASSIC");
      // (the keys in the order the PC editor writes them)
      const o = { MUSIC: nameOf(MUSIC, s.music, "LAND"), OBJECTS: {}, CLASSIC_SCROLL: s.flags & FLAG_CLASSIC ? 1 : 0, DAREDEVIL: 0, TILES_BG: {},
        WIDTH: s.w, MODIFIERS: {}, HEIGHT: s.h, BACKGROUND: bg, MARKERS: {}, KEEP_POWERUP: 0, RAIN: 0, TILES: {}, SNOW: 0 };
      const marks = o.MARKERS, mods = o.MODIFIERS;
      const inside = (x, y) => x >= 0 && y >= 0 && x < s.w && y < s.h;
      // the ways in first, in their order: fromJSON numbers warps in the order of these markers
      const ways = [];                                     // (one link to a pipe or door: a second on the same cell cannot be said)
      for (const w of s.warps) { const k = key(w.x, w.y); if (!marks[k]) { marks[k] = KIND_NAME[w.kind] || "WARP TOP"; ways.push(w); } }
      o.OBJECTS[key(s.sx, s.sy - 1)] = "MARIO";
      for (let x = 0; x < s.w; x++) for (let y = 0; y < s.h; y++) {
        const n = N.byCode[s.cells[x * s.h + y]];
        const k = n === "CHECKPOINT" || n === "CHECK_ON" ? key(x, y - 2) : key(x, y);              // (the PC flag is three cells tall, named by its top)
        if (!n || n === "AIR" || n === "START" || n === "DOOR_BOT" || n === "POLE") continue;      // (said by something else)
        if (n === "DOOR_TOP") { if (!marks[k]) marks[k] = "DOOR"; continue; }
        const e = X.how[n];
        if (!e) continue;                                                                          // no PC equivalent
        if (e.layer !== "OBJECTS") { o[e.layer][k] = e.v; continue; }
        if (o.OBJECTS[k]) continue;                                                                // (the start is there)
        o.OBJECTS[k] = e.v;
        if (e.mod) mods[k] = e.mod;
        if (e.mark && !marks[k]) marks[k] = e.mark;
      }
      // each way in gets its WARP MARKER on a free cell beside it (below first, as PC levels have it)
      const free = (x, y) => inside(x, y) && !marks[key(x, y)] && !mods[key(x, y)] && !arrivals.has(si + "|" + key(x, y));
      for (const w of ways) {
        const text = "TEXT:" + destName(w) + "," + (secName[w.sec] || secName[si]);
        let near = null;
        for (let r = 1; r <= 4 && !near; r++)                // the nearest free cell, looking under it first
          for (const [dx, dy] of r === 1 ? [[0, 1], [1, 1], [-1, 1], [1, 0], [-1, 0], [0, -1], [1, -1], [-1, -1]] : ring(r))
            if (free(w.x + dx, w.y + dy)) { near = [w.x + dx, w.y + dy]; break; }
        if (near) { marks[key(near[0], near[1])] = "WARP MARKER"; mods[key(near[0], near[1])] = text; }
        else if (!mods[key(w.x, w.y)]) mods[key(w.x, w.y)] = text;                                 // no room: on the way in itself
      }
      out[secName[si]] = o;
    });
    for (const d of dests) {
      const o = out[secName[d.sec]]; if (!o) continue;
      const marks = o.MARKERS, mods = o.MODIFIERS, k = key(d.x, d.y);
      if (mods[k]) continue;                                                                       // (the cell already says something else)
      mods[k] = "DESTINATION:" + d.name;
      if (d.exit >= EXIT.UP && d.exit <= EXIT.RIGHT)
        // fromJSON takes the first direction marker it meets going through these cells
        for (const dx of [0, 1, 2, -1, -2]) { const c = key(d.x + dx, d.y); if (!marks[c]) { marks[c] = EXIT_NAME[d.exit]; break; } if (EXIT[marks[c]]) break; }
    }
    if (notes) {
      // read it back and say what is not the same (cells with no PC name, things two of which wanted one cell)
      let cells = 0, warps = 0;
      const back = fromJSON(out, tables, file.name, { asMade: true });
      file.sections.forEach((s, si) => {
        const b = back.sections[si];
        if (!b || b.w !== s.w || b.h !== s.h) { cells += s.w * s.h; warps += s.warps.length; return; }
        for (let i = 0; i < s.cells.length; i++) if (s.cells[i] !== b.cells[i]) cells++;
        if (b.sx !== s.sx || b.sy !== s.sy) cells++;
        const sig = (w) => [w.x, w.y, w.kind, w.sec, w.dx, w.dy, w.exit].join(",");
        const have = b.warps.map(sig);
        for (const w of s.warps) { const i = have.indexOf(sig(w)); if (i < 0) warps++; else have.splice(i, 1); }
        warps += have.length;
      });
      if (cells) notes.push(cells + (cells === 1 ? " cell has" : " cells have") + " no exact equivalent in the PC editor");
      if (warps) notes.push(warps + (warps === 1 ? " pipe or door link" : " pipe or door links") + " could not be written exactly");
    }
    return out;
  }

  // JSON text the way the PC editor writes it: `{ "KEY": value, ... }`, numbers with six decimals.
  function stringify(v) {
    if (typeof v === "number") return v.toFixed(6);
    if (typeof v === "string") return JSON.stringify(v);
    const parts = Object.keys(v).map((k) => JSON.stringify(k) + ": " + stringify(v[k]));
    return parts.length ? "{ " + parts.join(", ") + " }" : "{ }";
  }

  return { fromJSON, toJSON, stringify, encodeSection, decodeSection, sectionBytes, packRom, unpackRom, packSave, putSave, readSave, exportTable,
    THEMES, THEME_NAMES, LEVEL_BANKS, MUSIC, MUSIC_NAMES, EXIT, WARP_KIND, BANK, MAX_FILES, SAVE_SIZE, SAVE_BASE, SAVE_LEVEL, SAVE_LIMIT, MAX_EDIT_H };
});
