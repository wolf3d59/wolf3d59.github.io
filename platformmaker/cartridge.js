import { importAudio } from "./audio-import.js";
import { Skin } from "./skin.js";

// Both supported releases carry the same two NES pattern tables.
export async function reskin(file, base, manifest, result = {}) {
  const unsupported = new Error("Unsupported cartridge. Choose Super Mario Bros. (Japan/USA NES or Japan FDS).");
  if (![40976,41488,65500,65516].includes(file.size)) throw unsupported;
  const data = new Uint8Array(await file.arrayBuffer());
  const starts = (s, at=0) => [...s].every((c,i)=>data[at+i]===c.charCodeAt(0));
  let offset;
  if (starts("NES\x1a") && data[4]===2 && data[5]===1) {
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
      "6ae7ffd9795d670954b76c19706d4f355b53f49c38a1da14027faee2c9266f10") throw unsupported;

  const skin = new Skin(base.slice(),manifest);
  // Row-major pairs of 8x8 tiles. Negative indices mirror a tile horizontally.
  function picture(ids) {
    return Array.from({length:ids.length*4},(_,y)=>Array.from({length:16},(_,x)=>{
      const id = ids[2*(y>>3)+(x>>3)];
      if (id == null) return 0;
      const p = Math.abs(id)*16+(y&7), bit = id<0 ? x&7 : 7-(x&7);
      return ((chr[p]>>bit)&1) | (((chr[p+8]>>bit)&1)<<1);
    }));
  }
  const run = i => Array.from({length:8},(_,k)=>i+k);
  const stand = [8,9,10,11,12,13,14,15];
  const small = [58,55,59,60];
  const frames = {
    STAND:[stand,small], WALK1:[run(16),[61,62,63,64]], WALK2:[run(24),[50,65,66,67]],
    JUMP:[run(0),[50,51,52,53]], HURT:[stand,[158,-158,159,-159]],
    DUCK:[[null,null,8,9,88,89,90,-90],small]
  };
  for (const [name,[big,little]] of Object.entries(frames))
    skin.setHero(name,picture(big),picture(little));
  skin.setSpritePalette(0,[0x16,0x27,0x18]);
  skin.setSpritePalette(1,[0x30,0x27,0x19]);
  skin.setHeroColours(0,[0x16,0x27]);
  skin.setHeroColours(1,[0x30,0x27]);
  skin.setSpritePalette(2,[0x16,0x30,0x27]);
  skin.setSpritePalette(3,[0x0f,0x30,0x17]);
  const sprites = {
    GOOMBA1:[112,113,114,115], GOOMBA2:[-113,-112,-115,-114],
    GOOMBA_FLAT:[null,null,239,-239], MUSH:[118,119,120,121],
    ONEUP:[118,119,120,121], STAR:[141,-141,228,-228],
    FLOWER:[214,-214,217,-217], KOOPA1:[null,null,null,165,166,167,168,169],
    KOOPA2:[null,null,null,160,161,162,163,164], SHELL:[110,-110,111,-111]
  };
  for (const [name,tiles] of Object.entries(sprites))
    skin.setSprite(name,picture(tiles),name.startsWith("GOOMBA")?3:2);
  const cells = {
    GROUND_TOP:[180,181,182,183], GROUND:[180,181,182,183],
    BRICK:[69,69,71,71], Q_COIN:[83,84,85,86], USED:[71,71,71,71],
  };
  // Free the old tiles together. Temporary palette IDs keep blank groups distinct.
  for (const [i,name] of Object.keys(cells).entries()) skin.setCell(name,picture([null,null,null,null]),128+i);
  // The donor's black is drawn with the (black) ground colour. The palette's third colour stays white: the bounce
  // blocks, springs, spikes, doors, goal pole and the editor's brush pictures are drawn in it.
  for (const [name,tiles] of Object.entries(cells))
    skin.setCell(name,picture(tiles.map(t=>256+t)).map(row=>row.map(v=>v===3?0:v)),1);
  for (const {name} of manifest.backdrops) {
    skin.setThemePalette(name,1,[0x36,0x17,0x30]);
  }
  result.audio = offset >= 32768
    ? await importAudio(skin, data, "nes", offset-32768)
    : await importAudio(skin, data, "fds", offset-316);
  return skin.rom;
}
