// Tiny synthesized sound effects (no asset files).

import { Music } from "./music.js";

let ctx: AudioContext | null = null;
let echo: GainNode | null = null;
export let music: Music | null = null;
let musicVolume = 0.35;
/** 0..1 from the slider; squared so that the low end has room to be quiet. */
const musicGain = () => (muted ? 0 : musicVolume * musicVolume * 0.9);
export function setMusicVolume(v: number) { musicVolume = Math.max(0, Math.min(1, v)); music?.setVolume(musicGain()); }
/** The browser throttles hidden pages, which would turn the beat to mush: stop instead. */
export function hushAudio(hidden: boolean) { if (ctx) void (hidden ? ctx.suspend() : ctx.resume()).catch(() => {}); }
let master: GainNode | null = null;
export let muted = false;

export function unlockAudio() {
  if (ctx) { if (ctx.state !== "running") void ctx.resume().catch(() => {}); return; } // iOS also has "interrupted"
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.35;
    master.connect(ctx.destination);
    // a dotted echo for the big moments
    const d = ctx.createDelay(1), fb = ctx.createGain();
    echo = ctx.createGain(); d.delayTime.value = 0.326; fb.gain.value = 0.45; echo.gain.value = 0.5;
    echo.connect(d); d.connect(fb); fb.connect(d); d.connect(master);
    music = new Music(ctx, ctx.destination, musicGain());
    const c = ctx;
    window.setInterval(() => { if (c.state === "running" && !document.hidden && musicGain() > 0) music!.schedule(c.currentTime + 0.18); }, 40);
  } catch { ctx = null; }
}
export function setMuted(m: boolean) { muted = m; if (master) master.gain.value = m ? 0 : 0.35; music?.setVolume(musicGain()); }

const N = (n: number) => 55 * Math.pow(2, n / 12); // semitones above A1: the soundtrack's key
/** Detuned saws through a closing filter: the big stab. */
function stab(notes: number[], delay: number, dur: number, vol: number, cut: number, send = 0.6) {
  if (!ctx || !master || muted) return;
  const t = ctx.currentTime + delay, f = ctx.createBiquadFilter(), g = ctx.createGain(), e = ctx.createGain();
  f.type = "lowpass"; f.Q.value = 4; f.frequency.setValueAtTime(cut, t); f.frequency.exponentialRampToValueAtTime(Math.max(200, cut * 0.15), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  f.connect(g); g.connect(master); e.gain.value = send; g.connect(e); if (echo) e.connect(echo);
  for (const n of notes) for (const c of [-11, 10]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = N(n); o.detune.value = c; o.connect(f); o.start(t); o.stop(t + dur + 0.02); }
}
/** Noise swept upward: something is about to happen. */
function riser(dur: number, vol: number) {
  if (!ctx || !master || muted) return;
  const t = ctx.currentTime, n = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (i / n);
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = buf; f.type = "bandpass"; f.Q.value = 3; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(7000, t + dur); g.gain.value = vol;
  s.connect(f); f.connect(g); g.connect(master); s.start(t);
}

function tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0) {
  if (!ctx || !master || muted) return;
  const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur: number, vol: number, freq: number, delay = 0) {
  if (!ctx || !master || muted) return;
  const n = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = buf; f.type = "lowpass"; f.frequency.value = freq; g.gain.value = vol;
  s.connect(f); f.connect(g); g.connect(master);
  s.start(ctx.currentTime + delay);
}

export const sfx = {
  shoot: (vol = 1) => tone("square", 880, 220, 0.12, 0.16 * vol),
  enemyShoot: (vol = 1) => tone("sawtooth", 300, 90, 0.2, 0.14 * vol),
  thud: (vol = 1) => noise(0.08, 0.25 * vol, 900),
  hit: () => { noise(0.35, 0.7, 700); tone("sine", 160, 40, 0.4, 0.5); },
  derez: (vol = 1) => {
    noise(0.7, 0.55 * vol, 2400);
    for (let i = 0; i < 9; i++) tone("square", 1400 - i * 130, 700 - i * 60, 0.07, 0.1 * vol, i * 0.05);
    tone("sine", 220, 30, 0.8, 0.45 * vol);
  },
  /** goal found: a quick run of acid plucks */
  goal: () => { [24, 31, 36, 39, 46].forEach((n, i) => stab([n], i * 0.054, 0.16, 0.2, 5200, 0.5)); tone("sine", 110, 45, 0.25, 0.4); },
  /** level cleared: riser, drop, gated chords over a sub, and an arp running off into the echo */
  win: () => {
    const s16 = 60 / 138 / 4, at = 4 * s16;
    riser(at, 0.7);
    tone("sine", 130, 33, 1.3, 0.5, at); noise(0.9, 0.35, 6000, at);
    [0, 3, 6, 8, 11, 14].forEach((k, i) => { stab(i < 3 ? [12, 24, 27, 31, 34] : [8, 24, 27, 32, 36], at + k * s16, i === 5 ? 0.9 : 0.17, 0.13, 6500 - i * 500); if (k % 4 === 0) tone("sine", 160, 42, 0.22, 0.6, at + k * s16); });
    [36, 39, 43, 46, 48, 51, 55, 58].forEach((n, i) => stab([n], at + (6 + i) * s16, 0.14, 0.09, 7000, 0.9));
  },
  pickup: () => { tone("sine", 500, 1000, 0.18, 0.25); tone("triangle", 750, 1500, 0.18, 0.15, 0.06); },
  dry: () => tone("square", 150, 110, 0.05, 0.12),
  jump: () => tone("sine", 180, 620, 0.3, 0.22),
  warp: (vol = 1) => { tone("sawtooth", 90, 1500, 0.35, 0.14 * vol); tone("sine", 1500, 200, 0.45, 0.2 * vol, 0.12); },
  heal: () => tone("sine", 500, 900, 0.15, 0.08),
  respawn: () => tone("triangle", 200, 800, 0.35, 0.25),
};
