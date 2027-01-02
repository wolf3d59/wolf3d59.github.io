// Re-skinning the built cartridge: new pictures, colours, tunes and sound effects written straight into
// game.nes, with build/skin.json saying where everything is.  docs/RESKIN.md explains it; tools/skin.py is the
// same thing in Python and gives the same bytes.  Nothing here needs Node: it runs in a browser as it is.
//
//   const s = new Skin(romBytes, manifest);
//   s.setHero("STAND", bigRows, smallRows); s.setSpritePalette(0, [0x16, 0x27, 0x30]); ...
//   save(s.rom);
//
// A picture is an array of rows of colour numbers 0..3 (a string of digits per row will do; '.' is 0).  Colour 0
// is see-through in a sprite and the backdrop's dark tone in a cell.  Always start from the ROM the build made:
// the room for new tunes and effects is counted from skin.json, not found in the ROM.
const CPU_HZ = 1789773.0;
const FRAME_HZ = (CPU_HZ / (341 * 262 - 0.5)) * 3;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const QUARTERS = ["tl", "tr", "bl", "br"];
function rowsOf(pic, w, h) {
    const rows = pic.map((r) => (typeof r === "string" ? [...r].map((ch) => (ch === "." || ch === " " ? 0 : Number(ch))) : [...r]));
    if (rows.length !== h || rows.some((r) => r.length !== w))
        throw new Error(`picture must be ${w} x ${h}, got ${rows[0]?.length ?? 0} x ${rows.length}`);
    if (rows.some((r) => r.some((v) => !(v >= 0 && v <= 3))))
        throw new Error("colour numbers are 0..3");
    return rows;
}
/** the 8x8 tile at (x0, y0) of a picture -> its 16 bytes of CHR */
function tileBytes(rows, x0, y0) {
    const out = new Uint8Array(16);
    for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
            const v = rows[y0 + y][x0 + x];
            out[y] |= (v & 1) << (7 - x);
            out[8 + y] |= (v >> 1) << (7 - x);
        }
    return out;
}
/** 'A1' -> 0 ... 'G#7' -> 71 (the driver's period table); the triangle sounds an octave lower */
export function noteNumber(name) {
    const n = NOTE_NAMES.indexOf(name.slice(0, -1)) + 12 * (Number(name.slice(-1)) + 1) - 33;
    if (!(n >= 0 && n < 72) || !NOTE_NAMES.includes(name.slice(0, -1)))
        throw new Error("note out of range A1..G#7: " + name);
    return n;
}
export class Skin {
    constructor(rom, manifest) {
        this.heroGiven = { small: new Set(), big: new Set() };
        if (rom.length !== manifest.rom.size)
            throw new Error("this skin.json is not this ROM's");
        this.rom = Uint8Array.from(rom);
        this.m = manifest;
        this.songFree = manifest.songs.free.map((f) => ({ ...f }));
        this.sfxFree = { ...manifest.sfx.free };
    }
    put(at, data) { this.rom.set(data, at); }
    same(at, data) { return data.every((v, i) => this.rom[at + i] === v); }
    // ------------------------------------------------------------ colours
    /** sprite palette n (0 hero, 1 player 2, 2 and 3 creatures): three console colours ($00-$3F) */
    setSpritePalette(n, colours) {
        this.put(this.m.palettes.sprite + 4 * n + 1, colours.slice(0, 3));
        if (n < 2)
            this.setHeroColours(n, colours.slice(0, 2));
    }
    /** the first two colours of player 0 / 1, normally or while he has the fire power */
    setHeroColours(player, two, fire = false) {
        this.put(this.m.palettes.hero + 4 * player + (fire ? 2 : 0), two.slice(0, 2));
    }
    /** background palette n of a theme: 0 = the backdrop's (four colours, the first is the screen's ground colour),
     *  1..3 = the cells' (three colours) */
    setThemePalette(theme, n, colours) {
        const at = this.m.palettes.theme + 16 * this.theme(theme) + 4 * n;
        if (n === 0) {
            for (let k = 0; k < 4; k++)
                this.rom[at + 4 * k] = colours[0]; // (colour 0 is one colour for all four)
            this.put(at + 1, colours.slice(1, 4));
        }
        else
            this.put(at + 1, colours.slice(0, 3));
    }
    theme(t) {
        if (typeof t === "number")
            return t;
        const i = this.m.backdrops.findIndex((b) => b.name === t);
        if (i < 0)
            throw new Error("no theme " + t);
        return i;
    }
    /** RGBA bytes (as a canvas gives them) -> a picture: each pixel the nearest of the three console colours given
     *  (1..3); see-through pixels, and those nearest to the console colour `zero`, become 0 */
    quantize(rgba, w, h, colours, zero) {
        const pal = this.m.nes_rgb;
        const cands = colours.map((c, i) => [pal[c], i + 1]);
        if (zero !== undefined)
            cands.push([pal[zero], 0]);
        const out = [];
        for (let y = 0; y < h; y++) {
            const row = [];
            for (let x = 0; x < w; x++) {
                const o = 4 * (y * w + x);
                let best = 0, bestD = Infinity;
                if (rgba[o + 3] >= 128)
                    for (const [c, i] of cands) {
                        const d = (rgba[o] - c[0]) ** 2 + (rgba[o + 1] - c[1]) ** 2 + (rgba[o + 2] - c[2]) ** 2;
                        if (d < bestD || (d === bestD && i < best)) {
                            bestD = d;
                            best = i;
                        }
                    }
                row.push(best);
            }
            out.push(row);
        }
        return out;
    }
    // ------------------------------------------------------------ sprites
    spr(tile) { return this.m.sprites.offset + 16 * tile; }
    /** a creature's tile; those in the hero's pages are in every one of these pages */
    sprPut(tile, data) {
        const c = this.m.sprites.copies.find((c) => c.first <= tile && tile <= c.last);
        if (c)
            for (const o of c.offsets)
                this.put(o + 16 * (tile - c.first), data);
        else
            this.put(this.spr(tile), data);
    }
    /** frame: one of skin.json's sprites.hero.frames.  big is 16 x 32, small 16 x 16; both players use them.  Once STAND
     *  has been given in a size, the poses not given in that size borrow from those that are */
    setHero(frame, big, small) {
        const h = this.m.sprites.hero, f = h.frames.indexOf(frame);
        if (f < 0)
            throw new Error("no hero frame " + frame);
        for (const size of ["small", "big"]) {
            const pic = size === "big" ? big : small, n = size === "big" ? 4 : 2, k = size === "big" ? 1 : 0;
            if (!pic)
                continue;
            const rows = rowsOf(pic, 16, 8 * n);
            for (const at of h[size][f]) // (once in each player's pages)
                for (let i = 0; i < 2 * n; i++)
                    this.put(at + 16 * i, tileBytes(rows, 8 * (i % 2), 8 * (i >> 1)));
            const given = this.heroGiven[size].add(frame);
            if (!given.has("STAND"))
                continue;
            const show = h.frames.map((p) => h.frames.indexOf([p, ...h.borrow[p]].find((g) => given.has(g)) ?? "STAND"));
            const count = (c) => { let i = 0; while (i < 4 && given.has(c + (i + 1)))
                i++; return i; };
            const steps = h.cycles.map((c) => count(c) || (c === "RUN" ? count("WALK") : 0) || 1);
            this.put(h.show + show.length * k, show);
            this.put(h.steps + steps.length * k, steps);
        }
    }
    table(group, key, i) { return this.m[group].tables[key] + i; }
    /** the 16x16 blocks of a creature's frame: [column, level above the ground, block number] */
    blocks(name) {
        const out = [];
        if (!(name in this.m.sprites.frames))
            throw new Error("no sprite frame " + name);
        for (let col = this.m.sprites.frames[name], c = 0; col !== 255; col = this.rom[this.table("sprites", "wide", col)], c++)
            for (let b = col, lv = 0; b !== 255; b = this.rom[this.table("sprites", "up", b)], lv++)
                out.push([c, lv, b]);
        return out;
    }
    spriteSize(name) {
        const b = this.blocks(name);
        return [16 * (1 + Math.max(...b.map((x) => x[0]))), 16 * (1 + Math.max(...b.map((x) => x[1])))];
    }
    /** a creature or item frame (skin.json sprites.frames), in the size spriteSize() gives; the picture stands on the
     *  bottom line.  Where the frame has no block (above a short column) the picture must be empty. */
    setSprite(name, pic, palette) {
        const [w, h] = this.spriteSize(name), rows = rowsOf(pic, w, h), sp = this.m.sprites;
        const blocks = this.blocks(name), blank = sp.creature_tiles[0], small = new Set(Object.values(sp.small));
        for (const [, , b] of blocks)
            for (const q of QUARTERS)
                this.rom[this.table("sprites", q, b)] = blank;
        const used = new Set([blank, ...small]); // the blank tile and the 8x8 sprites stay
        for (let b = 0; b < sp.count; b++)
            for (const q of QUARTERS)
                used.add(this.rom[this.table("sprites", q, b)]);
        for (const [c, lv, b] of blocks) {
            QUARTERS.forEach((q, k) => {
                const data = tileBytes(rows, 16 * c + 8 * (k % 2), h - 16 * (lv + 1) + 8 * (k >> 1));
                let t = sp.creature_tiles.find((t) => used.has(t) && !small.has(t) && this.same(this.spr(t), data));
                if (t === undefined) {
                    t = sp.creature_tiles.find((t) => !used.has(t));
                    if (t === undefined)
                        throw new Error("no sprite tile left for " + name);
                    this.sprPut(t, data);
                    used.add(t);
                }
                this.rom[this.table("sprites", q, b)] = t;
            });
            if (palette !== undefined)
                this.rom[this.table("sprites", "pal", b)] = palette;
        }
    }
    /** an 8x8 sprite: BALL SPARK HAMMER PLAT BRICKBIT COINSM CURSOR */
    setSmall(name, pic, palette) {
        const sp = this.m.sprites;
        this.sprPut(sp.small[name], tileBytes(rowsOf(pic, 8, 8), 0, 0));
        if (palette !== undefined)
            this.rom[sp.small_pal + Object.keys(sp.small).indexOf(name)] = palette;
    }
    // ------------------------------------------------------------ cells, letters, backdrops
    bgOffsets(tile) {
        const c = this.m.cells;
        return tile < c.own_tiles ? [c.offset + 16 * tile] : c.shared_offsets.map((o) => o + 16 * (tile - c.own_tiles));
    }
    /** the 16x16 picture of a level cell (skin.json cells.names).  Cells that show the same picture now (the bricks
     *  with different things inside, say) change together.  palette: 1..3, or 0 for the backdrop's tones */
    setCell(name, pic, palette) {
        const c = this.m.cells, rows = rowsOf(pic, 16, 16);
        if (!(name in c.names))
            throw new Error("no cell " + name);
        const look = (i) => [...QUARTERS, "pal", "bd"].map((k) => this.rom[this.table("cells", k, i)]).join();
        const me = c.names[name], mine = look(me);
        const all = Array.from({ length: c.count }, (_, i) => i);
        const group = this.rom[this.table("cells", "bd", me)] === 0 ? all.filter((i) => look(i) === mine) : [me];
        for (const i of group) {
            for (const q of QUARTERS)
                this.rom[this.table("cells", q, i)] = 0;
            this.rom[this.table("cells", "bd", i)] = 0;
            if (palette !== undefined)
                this.rom[this.table("cells", "pal", i)] = palette;
        }
        const used = new Set([0]);
        for (const i of all)
            if (this.rom[this.table("cells", "bd", i)] === 0)
                for (const q of QUARTERS)
                    used.add(this.rom[this.table("cells", q, i)]);
        QUARTERS.forEach((q, k) => {
            const data = tileBytes(rows, 8 * (k % 2), 8 * (k >> 1));
            let t = [...used].sort((a, b) => a - b).find((t) => this.same(this.bgOffsets(t)[0], data));
            if (t === undefined) {
                t = Array.from({ length: c.tiles }, (_, i) => i).find((t) => !used.has(t));
                if (t === undefined)
                    throw new Error("no background tile left for " + name);
                for (const o of this.bgOffsets(t))
                    this.put(o, data);
                used.add(t);
            }
            for (const i of group)
                this.rom[this.table("cells", q, i)] = t;
        });
    }
    /** a letter of the status bar and menus (skin.json font.chars); 8x8, drawn with colour 3 */
    setGlyph(ch, pic) {
        const f = this.m.font, i = f.chars.indexOf(ch);
        if (i < 0)
            throw new Error("no letter " + ch);
        this.put(f.offset + 16 * i, tileBytes(rowsOf(pic, 8, 8), 0, 0));
    }
    /** the picture behind a theme's levels, in the size skin.json gives it (w x h cells of 16x16).  It may have at
     *  most 96 different 8x8 tiles and 256 different 16x16 pieces. */
    setBackdrop(theme, pic) {
        const b = this.m.backdrops[this.theme(theme)], W = b.w, H = b.h, rows = rowsOf(pic, 16 * W, 16 * H);
        const tiles = new Map(), pieces = new Map(), cells = [];
        for (let y = 0; y < H; y++)
            for (let x = 0; x < W; x++) {
                const p = [0, 1, 2, 3].map((k) => {
                    const data = tileBytes(rows, 16 * x + 8 * (k % 2), 16 * y + 8 * (k >> 1)), key = data.join();
                    if (!tiles.has(key))
                        tiles.set(key, [tiles.size, data]);
                    return tiles.get(key)[0];
                });
                if (!pieces.has(p.join()))
                    pieces.set(p.join(), [pieces.size, p]);
                cells.push(pieces.get(p.join())[0]);
            }
        if (tiles.size > b.tiles || pieces.size > 256)
            throw new Error(`backdrop has ${tiles.size} tiles (of ${b.tiles}) and ${pieces.size} pieces (of 256)`);
        for (const [i, data] of tiles.values())
            this.put(b.tiles_offset + 16 * i, data);
        for (const [i, p] of pieces.values())
            for (let q = 0; q < 4; q++)
                this.rom[b.offset + 256 * q + i] = b.first_tile + p[q];
        this.put(b.offset + 1024, cells);
    }
    /** Call this last, when the cells, backdrops and colours are in.  The console has one layer behind the sprites, so the
     *  see-through part of a coin shows the screen's one ground colour, not the backdrop: a black box on a grey wall.  Where a
     *  backdrop is mostly another colour, and the coin's palette has an entry to spare (one that only repeats the ground
     *  colour), that entry becomes the backdrop's commonest colour, and the see-through cells of that palette get it behind
     *  them; the coins in rooms filled with the dark wall keep the ground colour.  Returns {theme: colour} for those changed. */
    seeThrough() {
        const c = this.m.cells, rom = this.rom, themePal = this.m.palettes.theme;
        const T = (k, i) => rom[this.table("cells", k, i)];
        const cells = Array.from({ length: c.count }, (_, i) => i).filter((i) => T("bd", i) === 0), coin = c.names.COIN;
        const pixels = (at) => Array.from({ length: 64 }, (_, n) => ((rom[at + (n >> 3)] >> (7 - (n & 7))) & 1) | (((rom[at + 8 + (n >> 3)] >> (7 - (n & 7))) & 1) << 1));
        const tileAt = (t) => this.bgOffsets(t)[0];
        // for each theme: the colour its backdrop has most of, and for palettes 1..3 the entry to spare (0: none)
        const themes = [];
        this.m.backdrops.forEach((b, t) => {
            const pal = rom.slice(themePal + 16 * t, themePal + 16 * t + 16), seen = new Array(64).fill(0), tiles = new Map();
            for (let n = 0; n < b.w * b.h; n++)
                for (let q = 0; q < 4; q++) {
                    const v = rom[b.offset + 256 * q + rom[b.offset + 1024 + n]];
                    tiles.set(v, (tiles.get(v) ?? 0) + 1);
                }
            for (const [n, times] of tiles) {
                const at = n >= b.first_tile ? b.tiles_offset + 16 * (n - b.first_tile) : n >= c.own_tiles ? c.shared_offsets[t] + 16 * (n - c.own_tiles) : c.offset + 16 * n;
                for (const v of pixels(at))
                    seen[pal[v] & 63] += times;
            }
            const most = seen.indexOf(Math.max(...seen)), spare = [0, ...[1, 2, 3].map((p) => [1, 2, 3].find((k) => pal[4 * p + k] === pal[0]) ?? 0)];
            if (most !== pal[0] && spare[T("pal", coin) & 3])
                themes.push({ t, most, spare });
        });
        if (!themes.length)
            return {};
        const kinds = [...new Set(themes.map((s) => s.spare.join()))].sort().map((s) => s.split(",").map(Number));
        // what becomes of a tile's pixels in a cell of palette p: the spare colour was the ground colour, so it is 0 now,
        // and 0 becomes the spare colour if the cell is one to see through
        const turned = (at, p, see, kind, on) => {
            const k = on.has(p) ? kind[p] : 0;
            return pixels(at).map((v) => (!k ? v : v === 0 ? (see ? k : 0) : v === k ? 0 : v));
        };
        /** every tile in use -> what it becomes, in each kind of theme -> the cells' corners that want it so */
        const sorts = (see) => {
            const on = new Set(cells.filter((i) => see.has(i)).map((i) => T("pal", i) & 3)), out = new Map();
            for (const s of [false, true]) // (the plain ones first: they keep the tile's number)
                for (const i of cells) {
                    if (see.has(i) !== s)
                        continue;
                    for (const q of QUARTERS) {
                        const t = T(q, i), w = kinds.map((k) => turned(tileAt(t), T("pal", i) & 3, s, k, on).join("")).join();
                        if (!out.has(t))
                            out.set(t, new Map());
                        const m = out.get(t);
                        if (!m.has(w))
                            m.set(w, []);
                        m.get(w).push([q, i]);
                    }
                }
            return { on, out };
        };
        const room = (see) => {
            const { out } = sorts(see);
            return c.tiles - new Set([0, ...out.keys()]).size - [...out.values()].reduce((n, w) => n + w.size - 1, 0);
        };
        const see = new Set([coin]);
        while (room(see) < 0) { // the coin must have its tiles: let the two most alike be one
            const use = [...new Set(cells.flatMap((i) => QUARTERS.map((q) => T(q, i))))].sort((a, b) => a - b), px = use.map((t) => pixels(tileAt(t)));
            let best = [99, 0, 0];
            for (let a = 0; a < use.length; a++)
                for (let b = a + 1; b < use.length; b++) {
                    const d = px[a].reduce((n, v, i) => n + (v !== px[b][i] ? 1 : 0), 0);
                    if (d < best[0])
                        best = [d, use[a], use[b]];
                }
            if (best[0] > 4)
                throw new Error("no background tiles left for coins with the wall behind them");
            for (const i of cells)
                for (const q of QUARTERS)
                    if (T(q, i) === best[2])
                        rom[this.table("cells", q, i)] = best[1];
        }
        for (const n of c.see_through) { // the others as far as the tiles go
            const i = c.names[n];
            if (cells.includes(i) && !see.has(i) && room(new Set([...see, i])) >= 0)
                see.add(i);
        }
        const { on, out } = sorts(see), used = new Set([0, ...out.keys()]), become = new Map();
        for (const t of [...out.keys()].sort((a, b) => a - b))
            [...out.get(t)].forEach(([w, who], n) => {
                let to = t;
                if (n) {
                    to = Array.from({ length: c.tiles }, (_, i) => i).find((v) => !used.has(v));
                    used.add(to);
                    const data = rom.slice(tileAt(t), tileAt(t) + 16);
                    for (const o of this.bgOffsets(to))
                        this.put(o, data);
                    for (const [q, i] of who)
                        rom[this.table("cells", q, i)] = to;
                }
                become.set(to, w.split(","));
            });
        const raw = (v) => tileBytes(Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => Number(v[8 * y + x]))), 0, 0);
        const pages = [], changed = {};
        for (const { t, most, spare } of themes) {
            const n = kinds.findIndex((k) => k.join() === spare.join()), key = [1, 2, 3].map((p) => (on.has(p) ? spare[p] : 0)).join();
            if (!pages.includes(key)) {
                if (pages.length === c.alt.length)
                    throw new Error("too many kinds of themes");
                const alt = c.alt[pages.length], br = c.brushes, want = new Map();
                pages.push(key);
                this.put(alt.cells, rom.slice(c.offset, c.offset + 16 * c.own_tiles));
                for (const [v, w] of become)
                    if (v < c.own_tiles)
                        this.put(alt.cells + 16 * v, raw(w[n]));
                // the brushes' pictures stand on the status line, which has the ground colour
                this.put(alt.brushes, rom.slice(br.offset, br.offset + 2048));
                for (let i = 0; i < br.count; i++)
                    for (const q of QUARTERS) {
                        const v = rom[br.tables[q] + i];
                        want.set(v, (want.get(v) ?? new Set()).add((rom[br.tables.pal + i] >> 2) & 3));
                    }
                for (const [v, ps] of want)
                    if (v >= 128 && ps.size === 1)
                        this.put(alt.brushes + 16 * (v - 128), raw(turned(br.offset + 16 * (v - 128), [...ps][0], false, spare, on)));
            }
            rom[c.page_of_theme + t] = c.alt[pages.indexOf(key)].page;
            for (const [v, w] of become)
                if (v >= c.own_tiles)
                    this.put(c.shared_offsets[t] + 16 * (v - c.own_tiles), raw(w[n]));
            for (const p of on)
                if (spare[p])
                    rom[themePal + 16 * t + 4 * p + spare[p]] = most;
            changed[this.m.backdrops[t].name] = most;
        }
        return changed;
    }
    // ------------------------------------------------------------ tunes
    /** Replace a tune (skin.json songs.names).  A voice's notes are [note, ticks] with note "C4", "F#3" or "r" for a
     *  rest; the pulses also take duty (0..3), envelope [[volume 0..15, frames 1..16], ...] (the last is held),
     *  release (0 = cut .. 14 = slow), volume (1..15) and gate (frames a note sounds; 0 = all of it).  The noise
     *  voice has drums {name: [noise register value, envelope]} and its notes name drums. */
    setSong(name, song) {
        const tempo = Math.floor(((song.bpm * (song.ticks_per_beat ?? 4)) / 60.0 / FRAME_HZ) * 65536 + 0.5);
        if (!(tempo > 0 && tempo < 65536))
            throw new Error("too fast: at most one tick a frame");
        const out = new Array(12).fill(0);
        const fix = []; // (where, label) addresses to fill in
        const labels = {};
        const env = (e) => [...e.map(([v, f]) => ((f - 1) << 4) | v), 0xff];
        const drums = Object.entries(song.noise?.drums ?? {});
        fix.push([2, "drums"]);
        labels.drums = out.length;
        drums.forEach(([, [reg]], i) => { fix.push([out.length + 1, "env_d" + i]); out.push(reg, 0, 0, 0); });
        drums.forEach(([, [, e]], i) => { labels["env_d" + i] = out.length; out.push(...env(e)); });
        const voices = [song.pulse1, song.pulse2, song.triangle, song.noise];
        voices.forEach((v, ch) => {
            if (!v)
                return;
            if (ch < 3) {
                labels["env" + ch] = out.length;
                out.push(...env(ch < 2 ? v.envelope ?? [[12, 1]] : [[15, 1]]));
                labels["ins" + ch] = out.length;
                const ctl = 0x30 | ((v.duty ?? 2) << 6);
                fix.push([out.length + 3, "env" + ch]);
                out.push(ctl, ctl, 255, 0, 0, (v.release ?? 6) << 4, 0, 0, 0, 0, 1);
            }
            fix.push([4 + 2 * ch, "ch" + ch]);
            labels["ch" + ch] = out.length;
            if (ch < 3) {
                fix.push([out.length + 1, "ins" + ch]);
                out.push(0x67, 0, 0); // INST
                out.push(0x65, (v.volume ?? 15) << 4, 0x62, v.gate ?? 0); // VOL, GATE
            }
            labels["loop" + ch] = out.length;
            let length = -1;
            for (const [note, ticks0] of v.notes) {
                let code = note === "r" ? 0x60 : ch === 3 ? drums.findIndex(([d]) => d === note) : noteNumber(note);
                if (code < 0)
                    throw new Error("no drum " + note);
                for (let ticks = ticks0; ticks > 0;) {
                    const n = Math.min(ticks, 127);
                    if (n !== length) {
                        out.push(0x80 | n);
                        length = n;
                    }
                    out.push(code);
                    ticks -= n;
                    if (code !== 0x60)
                        code = 0x61; // TIE: the note goes on
                }
            }
            if (song.loop ?? true) {
                fix.push([out.length + 1, "loop" + ch]);
                out.push(0x6a, 0, 0);
            } // JUMP
            else
                out.push(0x6b); // END
        });
        out[0] = tempo & 255;
        out[1] = tempo >> 8;
        const slot = this.songFree.find((f) => f.size >= out.length);
        if (!slot)
            throw new Error("no room left for the tune " + name);
        for (const [where, label] of fix) {
            const a = slot.addr + labels[label];
            out[where] = a & 255;
            out[where + 1] = a >> 8;
        }
        this.put(slot.offset, out);
        if (!(name in this.m.songs.names))
            throw new Error("no tune " + name);
        const i = this.m.songs.names[name] - 1, t = this.m.songs.tables;
        this.rom[t.bank + i] = slot.bank;
        this.rom[t.lo + i] = slot.addr & 255;
        this.rom[t.hi + i] = slot.addr >> 8;
        slot.addr += out.length;
        slot.offset += out.length;
        slot.size -= out.length;
    }
    // ------------------------------------------------------------ sound effects
    /** Replace a sound effect (skin.json sfx.names).  One entry per frame (1/60 s) for each voice it uses:
     *  pulse [Hz, volume 0..15, duty 0..2], triangle Hz or null for silence, noise [period 0..15, volume 0..15] */
    setSfx(name, v) {
        const encode = (frames, isNoise) => {
            const b = [];
            let per = null;
            for (let i = 0; i < frames.length;) {
                const ctl = frames[i][0];
                const p = frames[i][1] ?? per ?? 0;
                let n = 1;
                while (i + n < frames.length && n < 256 && frames[i + n][0] === ctl &&
                    (frames[i + n][1] === p || frames[i + n][1] === null || (ctl & 15) === 0))
                    n++;
                let head = ctl | (p !== per ? 0x10 : 0) | (n > 1 ? 0x20 : 0);
                if (head === 0xff) {
                    head &= ~0x20;
                    n = 1;
                } // ($FF ends the effect)
                b.push(head);
                if (p !== per) {
                    if (isNoise)
                        b.push(p);
                    else
                        b.push(p & 255, p >> 8);
                    per = p;
                }
                if (n > 1)
                    b.push(n - 1);
                i += n;
            }
            b.push(0xff);
            return b;
        };
        const period = (hz, div) => Math.max(8, Math.min(2047, Math.floor(CPU_HZ / (div * hz) + 0.5) - 1));
        const voices = [
            v.pulse?.length ? encode(v.pulse.map(([hz, vol, d]) => (vol ? [(d << 6) | vol, period(hz, 16)] : [0, null])), false) : null,
            v.triangle?.length ? encode(v.triangle.map((hz) => (hz ? [15, period(hz, 32)] : [0, null])), false) : null,
            v.noise?.length ? encode(v.noise.map(([p, vol]) => (vol ? [vol, p] : [0, null])), true) : null,
        ];
        if (!(name in this.m.sfx.names))
            throw new Error("no sound effect " + name);
        const i = this.m.sfx.names[name] - 1, f = this.sfxFree;
        voices.forEach((data, k) => {
            const at = this.m.sfx.table + 6 * i + 2 * k;
            if (!data) {
                this.put(at, [0, 0]);
                return;
            }
            if (data.length > f.size)
                throw new Error("no room left for the sound effect " + name);
            this.put(f.offset, data);
            this.put(at, [f.addr & 255, f.addr >> 8]);
            f.addr += data.length;
            f.offset += data.length;
            f.size -= data.length;
        });
    }
}
