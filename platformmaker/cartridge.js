import { importAudio } from "./audio-import.js?v=2";
import { Skin } from "./skin.js?v=3";

// Read only a verified pair of NES pattern tables.
export async function reskin(file, base, manifest, result = {}) {
  const unsupported = new Error("Unsupported cartridge. Choose Super Mario Bros. (Japan/USA NES or Japan FDS) or Dark Luigi (.nes).");
  if (![40976,41488,65500,65516,786448].includes(file.size)) throw unsupported;
  const data = new Uint8Array(await file.arrayBuffer());
  const starts = (s, at=0) => [...s].every((c,i)=>data[at+i]===c.charCodeAt(0));
  let offset;
  const dark = data.length === 786448 && starts("NES\x1a") && data[4] === 32 && data[5] === 32 && !(data[6]&4);
  if (dark) {
    offset = 16 + 32 * 16384;
  } else if (starts("NES\x1a") && data[4]===2 && data[5]===1) {
    offset = 16 + 32768 + (data[6]&4 ? 512 : 0);
    if (data.length !== offset+8192) throw unsupported;
  } else {
    const header = starts("FDS\x1a") ? 16 : 0;
    if (data.length !== header+65500 || !starts("\x01*NINTENDO-HVC*",header)) throw unsupported;
    offset = header + 316;
  }
  const chr = data.subarray(offset,offset+8192);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",chr));
  if (Array.from(hash,x=>x.toString(16).padStart(2,"0")).join("") !==
      (dark ? "073a83fe59c1b0faa1777cfaef49b03a9a73b0096dda9fde8e1dd231a0fd3c81" :
      "6ae7ffd9795d670954b76c19706d4f355b53f49c38a1da14027faee2c9266f10")) throw unsupported;

  const skin = new Skin(base,manifest);
  // Row-major pairs of 8x8 tiles. Negative indices mirror a tile horizontally.
  function picture(ids, columns = 2) {
    return Array.from({length:ids.length*8/columns},(_,y)=>Array.from({length:8*columns},(_,x)=>{
      const id = ids[columns*(y>>3)+(x>>3)];
      if (id == null) return 0;
      const p = Math.abs(id)*16+(y&7), bit = id<0 ? x&7 : 7-(x&7);
      return ((chr[p]>>bit)&1) | (((chr[p+8]>>bit)&1)<<1);
    }));
  }
  const run = i => Array.from({length:8},(_,k)=>i+k);
  // The poses as the cartridge's own table of them has it (the big hero's eight tiles, the small one's four).
  const frames = {
    STAND:[[0,1,76,77,74,-74,75,-75],[58,55,79,-79]],
    WALK1:[run(0),[50,51,52,53]], WALK2:[run(8),[54,55,56,57]], WALK3:[run(16),[58,55,59,60]],
    JUMP:[run(32),[50,65,66,67]], SKID:[run(24),[61,62,63,64]],
    DUCK:[[null,null,8,9,88,89,90,-90],null], THROW:[[8,9,40,41,42,43,14,15],null],
    CLIMB1:[[8,9,40,41,42,43,92,93],[50,51,144,145]], CLIMB2:[[8,9,10,11,12,13,94,95],[58,55,146,147]],
    SWIM1:[[8,9,40,41,42,43,44,45],[50,51,68,69]], SWIM2:[[8,9,10,11,12,48,44,45],[50,51,68,71]],
    SWIM3:[[8,9,10,11,46,47,44,45],[50,51,72,73]],
    GROW:[[null,null,0,1,76,77,78,-78],null], HURT:[null,[158,-158,159,-159]]
  };
  for (const [name,[big,little]] of Object.entries(frames))
    skin.setHero(name,big&&picture(big),little&&picture(little));
  skin.setSpritePalette(0,[0x16,0x27,0x18]);
  skin.setSpritePalette(1,[0x30,0x27,0x19]);
  skin.setHeroColours(0,[0x16,0x27]);
  skin.setHeroColours(1,[0x30,0x27]);
  skin.setSpritePalette(2,[0x16,0x30,0x27]);
  skin.setSpritePalette(3,[0x0f,0x30,0x17]);
  applyGraphics(skin, picture);
  result.audio = !dark && (offset >= 32768
    ? await importAudio(skin, data, "nes", offset-32768)
    : await importAudio(skin, data, "fds", offset-316));
  return skin.rom;
}

function applyGraphics(skin, picture) {
  const blank = null;
  const pair = i => [i,-i];
  const quad = i => [i,i+1,i+2,i+3];
  const tall = (...ids) => [blank,blank,...ids];
  const goomba = quad(0x70), step = [-113,-112,-115,-114];
  const koopa = tall(blank,165,...quad(166)), walk = tall(blank,160,...quad(161));
  const wings = (i,body) => [-i,...body.slice(0,2),i,-(i+1),...body.slice(2),i+1];
  const sprites = {
    GOOMBA1:goomba, GOOMBA2:step, GOOMBA_FLAT:[blank,blank,...pair(239)],
    KOOPA1:koopa, KOOPA2:walk, KOOPAR1:koopa, KOOPAR2:walk,
    SHELL:[...pair(110),...pair(111)], SPINY1:quad(150), SPINY2:quad(154),
    BUZZY1:quad(170), BUZZY2:quad(174), WING1:wings(105,goomba), WING2:wings(107,step),
    PKOOPA1:tall(105,165,106,167,168,169), PKOOPA2:tall(107,160,108,162,163,164),
    PIRANHA1:tall(...pair(229),...pair(230),...pair(235)),
    PIRANHA2:tall(...pair(236),...pair(237),...pair(238)),
    CHEEP1:quad(178), CHEEP2:[182,179,183,181],
    BLOOPER1:[...pair(220),...pair(223)], BLOOPER2:[...pair(220),...pair(222)],
    BULLET:[232,231,234,233], PODOBOO:[...pair(208),...pair(215)],
    BRO1:tall(125,124,209,140,211,210), BRO2:tall(125,124,137,136,139,138),
    LAKITU:tall(185,184,187,186,...pair(188)),
    BOSS1:[...Array(12).fill(blank),191,190,196,195,193,192,198,197,194,blank,200,199],
    MUSH:quad(118), ONEUP:quad(118), POISON:quad(118),
    STAR:[...pair(141),...pair(228)], FLOWER:[...pair(214),...pair(217)],
    VINEHEAD:[...pair(224),...pair(225)], FLAG:[126,127,blank,126]
  };
  // Release old frames before allocating shared patterns. Keep the original
  // ghost and falling stone, which have no matching cartridge sprites.
  for (const name in sprites) {
    const [w,h] = skin.spriteSize(name);
    skin.setSprite(name,Array(h).fill(Array(w).fill(0)));
  }
  for (const [name,ids] of Object.entries(sprites)) {
    const rows = picture(ids,skin.spriteSize(name)[0]/8);
    if (name === "SHELL") rows.reverse();
    if (name === "GOOMBA_FLAT") rows.push(...rows.splice(8).reverse());   // the cartridge draws it upside down
    const palette = /^(GOOMBA|WING|BUZZY|BULLET|BLOOPER|POISON)/.test(name) ? 3 :
      /^(KOOPA[12]|PKOOPA|ONEUP|VINEHEAD|FLAG|PIRANHA|BRO|BOSS)/.test(name) ? 1 : 2;
    // Player two shares the green palette, with green in slot 3.
    skin.setSprite(name,palette === 1 ? rows.map(row=>row.map(v=>[0,3,1,2][v])) : rows,palette);
  }
  for (const [name,id] of Object.entries({BALL:100,SPARK:101,HAMMER:128,PLAT:91,BRICKBIT:132,COINSM:96}))
    skin.setSmall(name,picture([id],1));
  skin.setSmall("MASK",Array(8).fill(Array(8).fill(1)),3);   // black, solid: hides a player inside a pipe
  const bg = (ids,width=2) => picture(ids.map(i=>256+i),width);
  for (const [i,ch] of Array.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ").entries()) {
    const g = bg([i],1).map(row=>row.map(v=>v ? 3 : 0));
    skin.setGlyph(ch,g[7].some(Boolean) ? g : [g[7],...g.slice(0,7)]);   // one line down: the status bar hides a tile's top line
  }

  const rock = quad(180), brick = [69,69,71,71], shaft = [162,163,162,163];
  const cells = {
    GROUND_TOP:rock, GROUND:rock, STONE:[171,173,172,174], USED:quad(87),
    BRICK:brick, BRICK_BLUE:brick, Q_COIN:quad(83), COIN:quad(165),
    SEMI:[77,77,79,79], BRIDGE:[193,193,36,36], ICE:[93,93,94,94],
    CLOUD:[176,178,177,179], LAVA_TOP:[65,65,38,38], LAVA:[38,38,38,38],
    WATER_TOP:[65,65,38,38], POLE_TOP:[36,36,47,61], POLE:shaft,
    AXE:quad(123), CANNON:quad(198), CASTLE:[71,71,71,71],
    CASTLE_BG:[71,71,71,71], CASTLE_TOP:[157,158,71,71],
    PIPE_TL:[96,97,100,101], PIPE_TR:[98,99,102,103],
    PIPE_L:[104,105,104,105], PIPE_R:[38,106,38,106],
    PIPE_BL:[96,97,100,101], PIPE_BR:[98,99,102,103],
    HPIPE_LT:[134,135,138,139], HPIPE_LB:[142,143,145,146],
    HPIPE_T:[136,136,140,140], HPIPE_B:[38,38,147,147],
    HPIPE_RT:[134,135,138,139], HPIPE_RB:[142,143,145,146],
    BUSH:[54,55,37,37], CLOUD_DECO:[54,55,58,59], FENCE:[128,129,160,161],
    TREE_TOP:[184,185,188,189], TREE_TRUNK:[190,191,190,191],
    MUSH_DECO:[108,109,113,114], GRASS:[36,36,54,55],
    VINE:[225,-225,225,-225], SPRING:[242,-242,243,-243]
  };
  // Keep identical block variants linked but separate distinct objects that
  // happen to share the stock art. Clear all four references before repacking.
  // Extra editor terrain variants share patterns to fit the 160-tile bank.
  const aliases = {
    GROUND:"T49_4 T49_5 T49_3 T42_19 T21_4 T21_5 T21_6 T32_10 T27_6",
    STONE:"T11_13 T11_4 T11_12 T36_19 T17_6 T22_6 T36_26 T38_16",
    ICE:"T1_12 T1_13 T1_14 T43_3 T12_26", BRICK:"T12_5", PIPE_R:"T21_13",
    SEMI:"T40_12 T35_12 T36_12 T38_12 T39_12", BRIDGE:"T34_11 T3_19 T5_19",
    VINE:"T35_30", GRASS:"T37_11 T37_13 T37_10 T35_13 T36_11 T39_16 T38_17 T38_13 T36_10 T39_10",
    CASTLE_BG:"T17_21 T11_16 T50_4 T45_1 T49_20", CLOUD_DECO:"T31_1", COIN:"COIN_DARK"
  };
  const variants = new Map();
  for (const [key,list] of Object.entries(aliases))
    for (const name of list.split(" ")) variants.set(name,key);
  const groups = new Map();
  for (const [name,i] of Object.entries(skin.m.cells.names)) {
    const key = name.startsWith("Q_") ? "Q_COIN" :
      name.startsWith("BRICK_") && name !== "BRICK_BLUE" ? "BRICK" : variants.get(name) ?? name;
    if (!(key in cells)) continue;
    if (!groups.has(key)) groups.set(key,128+groups.size);
    for (const q of ["tl","tr","bl","br","bd"]) skin.rom[skin.table("cells",q,i)] = 0;
    skin.rom[skin.table("cells","pal",i)] = groups.get(key);
  }
  for (const [name,ids] of Object.entries(cells)) {
    const rows = /^(VINE|SPRING)$/.test(name) ? picture(ids) : bg(ids);
    if (/^PIPE_B/.test(name)) rows.reverse();
    if (/^HPIPE_R/.test(name)) for (const row of rows) row.reverse();
    const palette = /PIPE|BUSH|TREE_TOP|GRASS|VINE/.test(name) ? 2 :
      /^(COIN|Q_|LAVA|AXE|SPRING|MUSH_DECO)/.test(name) ? 3 : 1;
    // Keep index 3 bright for the status bar and the editor.
    const colours = palette === 3 ? [0,1,3,2] : [0,3,1,2];
    skin.setCell(name,rows.map(row=>row.map(v=>colours[v])),palette);
  }
  paintThemes(skin,bg);
  skin.seeThrough();
}

// Compose repeating scenery from the same pattern table as the foreground.
// Each backdrop gets just one four-colour palette, including the sky.
function paintThemes(skin,bg) {
  for (const {name,w,h} of skin.m.backdrops) {
    const cave = /CAVE|DUNGEON|BONUS/.test(name);
    const castle = /CASTLE|FORT|GHOST|HOUSE|VOLCANO|METAL|BRICKS/.test(name);
    const water = /WATER/.test(name);
    const snow = /ICE|SNOW/.test(name);
    const night = /NIGHT|STORM/.test(name);
    const sky = castle || cave || night ? 15 : water ? 18 : 34;
    const shade = cave ? 12 : castle ? 0 : water ? 33 : snow ? 44 : name==="DESERT" ? 39 : 26;
    skin.setThemePalette(name,0,[sky,48,shade,15]);
    skin.setThemePalette(name,1,[cave ? 28 : castle ? 16 : 23,15,48]);
    skin.setThemePalette(name,2,[26,15,41]);
    skin.setThemePalette(name,3,[39,15,48]);

    const rows = Array.from({length:h*16},()=>Array(w*16).fill(0));
    function stamp(x,y,ids,cols=2,colours=[0,1,2,3]) {
      bg(ids,cols).forEach((line,j)=>{
        const row = rows[y*16+j];
        if (row) line.forEach((v,i)=>{ if (v) row[(x*16+i)%row.length]=colours[v]; });
      });
    }
    if (castle || cave || h<=8) {
      const wall = cave ? [180,181,182,183] : [71,71,71,71];
      for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
        const window = castle && x%5===2 && y%6===2;
        stamp(x,y,window ? [155,156,39,39] : wall,2,[0,2,2,3]);
      }
    } else if (water) {
      for (let x=0;x<w;x++) {
        stamp(x,0,[65,65,38,38]);
        for (let i=0;i<2+x%3;i++) stamp(x,h-1-i,[130,132,131,133]);
        if (x%4===1) stamp(x,h-3-x%3,[164,234,233,235]);
      }
    } else {
      for (let y=h-12;y>=0;y-=6) {
        for (let x=(y*3)%7;x<w-2;x+=11)
          stamp(x,y,[36,36,54,55,36,36,36,53,37,37,56,36,
                     36,57,58,59,60,36],6,[0,1,0,3]);
      }
      if (!/CLOUDS|AIRSHIP|STORM/.test(name)) {
        for (let x=0;x+8<w;x+=11) {
          const height = 3+(x%2);
          for (let d=0;d<height;d++) {
            const y=h-height-2+d;
            if (!d) stamp(x+height,y,[36,36,49,50]);
            else {
              stamp(x+height-d,y,[36,48,48,38]);
              stamp(x+height+d,y,[51,36,38,51]);
              for(let k=1-d;k<d;k++) stamp(x+height+k,y,[38,38,38,38]);
            }
          }
          stamp(x+7,h-3,[36,36,54,55,36,36,36,53,37,37,56,36],6,[0,2,2,3]);
        }
      }
    }
    skin.setBackdrop(name,rows);
  }
}
