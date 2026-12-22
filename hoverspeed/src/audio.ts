// Tiny synthesized sound effects (no asset files).

let ctx: AudioContext | null = null;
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
  } catch { ctx = null; }
}
export function setMuted(m: boolean) { muted = m; if (master) master.gain.value = m ? 0 : 0.35; }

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
  goal: () => { [523, 659, 784, 1047].forEach((f, i) => tone("triangle", f, f, 0.22, 0.3, i * 0.08)); },
  win: () => { [392, 523, 659, 784, 1047, 1319].forEach((f, i) => { tone("triangle", f, f, 0.6, 0.28, i * 0.13); tone("sine", f / 2, f / 2, 0.6, 0.2, i * 0.13); }); },
  pickup: () => { tone("sine", 500, 1000, 0.18, 0.25); tone("triangle", 750, 1500, 0.18, 0.15, 0.06); },
  dry: () => tone("square", 150, 110, 0.05, 0.12),
  jump: () => tone("sine", 180, 620, 0.3, 0.22),
  warp: (vol = 1) => { tone("sawtooth", 90, 1500, 0.35, 0.14 * vol); tone("sine", 1500, 200, 0.45, 0.2 * vol, 0.12); },
  heal: () => tone("sine", 500, 900, 0.15, 0.08),
  respawn: () => tone("triangle", 200, 800, 0.35, 0.25),
};
