// Only accept the two known sound banks. The input contains executable 6502 code,
// so validate the entire imported range before using any of it.
const sources = {
  nes: [0x72d0, 0x60, "91a9a483e2edd7d498364b75e51aaca4f1b4d41e81d55e9e14f06437c5d472e4"],
  fds: [37934, 0x40, "f85769bf15fb4258616bb77a1814a781624b705dab636ce2e0ee659c826ee5d2"]
};

// Byte offsets of absolute references and song header pointers in the two builds.
const pages = [
  93,125,128,131,134,186,192,200,216,248,265,294,316,408,414,442,
  512,515,603,656,663,756,759,805,851,854,858,889,892,958,963,989,
  992,1022,1063,1067,1072,1077,1082,1087,1092,1190,1193,1196,1212,1217,1223,1251,
  1294,1307,1312,1318,1340,1373,1392,1468,1542,1581,1591,1595,1648,1653,1659,1664,
  1669,1674,1678,1683,1688,1693,1699,1704,1710,1716,1722,1728,1734,1740,1746,1752,
  1758,1764,
];
const state = [
  20,31,40,43,64,71,95,105,114,119,152,161,171,242,269,272,
  310,318,398,410,436,446,467,489,492,595,605,621,630,645,648,665,
  763,772,789,792,819,829,832,835,840,878,881,905,947,950,973,981,
  996,1001,1012,1026,1031,1040,1043,1094,1097,1102,1105,1108,1111,1118,1131,1148,
  1155,1174,1198,1219,1225,1228,1235,1242,1247,1265,1288,1296,1314,1324,1331,1336,
  1345,1357,1375,1394,1397,1400,1418,1444,1449,1452,1459,1462,1470,1537,1545,1573,
];

// The engine has fewer tracks than the editor. Use the outdoor theme for
// unmapped levels, and event music for one-shot game transitions.
const areas = {
  2: "SWIM WATER BEACH", 4: "CAVE SUBCONCAVE PIPE DARK SECRET GHOST",
  8: "CASTLE BOSS FINALBOSS SUBCONBOSS TOWER VOLCANO FORT AIRSHIP FACTORY",
  16: "SKY ATHLETIC", 64: "STAR SWITCH BONUS BONUSMUSIC"
};
const events = {1:"DEAD", 2:"GAMEOVER", 8:"BOSSCLEAR", 32:"FLAG"};
// Each row maps the eight request bits of one sound channel.
const effects = [
  ["BIGJUMP","BUMP WRONG","SWIM STOMP","KICK KICK2 KICK3 KICK4 THROW","PIPE HURT DOOR ENTER","FIREBALL","SPRING","JUMP"],
  ["COIN BIGCOIN","APPEAR","PLACE MESSAGE","FLAG","CURSOR","POWERUP CHECKPOINT","ONEUP THREEUP","BOSSFALL BOSSHIT"],
  ["BREAK ERASE CRUMBLE EXPLODE THWOMP","FLAMES PODOBOO BOO SKID"]
];

export async function importAudio(skin, data, kind, start) {
  const [offset, delta, expected] = sources[kind];
  const bank = data.slice(start+offset,start+offset+0xd2a);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",bank));
  if (Array.from(digest,x=>x.toString(16).padStart(2,"0")).join("") !== expected) return false;
  // Only the sound bank matters here: levels and the editor can change without touching it.
  const driver = new Uint8Array(await crypto.subtle.digest("SHA-256",skin.rom.slice(0x4010,0x6010)));
  if (Array.from(driver,x=>x.toString(16).padStart(2,"0")).join("") !== "c3a78e08c41f97f125c0fe98230009de53f8a0c258999e5034429a266e464b5e")
    throw new Error("Audio adapter requires the matching Platform Maker build.");

  // SOUND is PRG bank 2. Move the local engine to $92D0, its state
  // from $07B0..$07CA to $0110..$012A. Both drivers own $F0..$FF.
  const put = (addr,bytes) => skin.rom.set(bytes,0x4010+addr-0x8000);
  for (const i of pages) bank[i] -= delta;
  for (const i of state) { bank[i] -= 0xa0; bank[i+1] = 1; }
  put(0x92d0,bank);
  put(0x803c,[0x60]); // keep the existing APU and RAM initialization only

  const area = new Uint8Array(256), event = new Uint8Array(256);
  for (const id of Object.values(skin.m.songs.names)) area[id]=1;
  for (const [table,map] of [[area,areas],[event,events]]) {
    for (const [bit,names] of Object.entries(map)) for (const name of names.split(" ")) {
      const id = skin.m.songs.names[name];
      if (id === undefined) continue;
      area[id]=0;
      table[id]=Number(bit);
    }
  }
  event[255]=128; // silence
  // The old driver's song table is not read any more. Say in it which names share a
  // track, so that the editor's tune button passes over the repeats.
  const t = skin.m.songs.tables;
  for (const id of Object.values(skin.m.songs.names)) {
    skin.rom[t.bank+id-1]=0; skin.rom[t.lo+id-1]=area[id]; skin.rom[t.hi+id-1]=event[id];
  }
  put(0x8100,area);
  put(0x8200,event);
  effects.forEach((groups,channel)=>{
    const table = new Uint8Array(256);
    groups.forEach((names,bit)=>{
      for (const name of names.split(" ")) table[skin.m.sfx.names[name]]=1<<bit;
    });
    put(0x8300+channel*256,table);
  });

  // snd_update: translate requests, acknowledge them, handle pause transitions,
  // call the engine after its game-mode check, then report music activity.
  put(0x8060,[
    0xae,0,1,                      // LDX song request
    0xbd,0,0x81,0x85,0xfb,         // area queue
    0xbd,0,0x82,0x85,0xfc,         // event queue
    0xae,1,1,                      // LDX effect request
    0xbd,0,0x83,0x85,0xff,         // pulse 1
    0xbd,0,0x84,0x85,0xfe,         // pulse 2
    0xbd,0,0x85,0x85,0xfd,         // noise
    0xa9,0,0x8d,0,1,0x8d,1,1,     // clear requests
    0xad,2,1,0xcd,4,1,0xf0,15,    // skip if pause unchanged
    0x8d,4,1,0x49,1,0x18,0x69,1,0x85,0xfa, // pause=1, resume=2
    0xa9,0,0x8d,0x12,1,           // allow quick toggles
    0x20,0xd9,0x92,               // JSR engine
    0xa5,0xf4,0x0d,0x11,1,0x8d,3,1,0x60
  ]);
  return true;
}
