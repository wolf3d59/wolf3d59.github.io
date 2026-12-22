// The soundtrack: a little techno machine that plays itself, no audio files.
// A lookahead scheduler walks 16th notes; layers come and go in eight-bar
// sections, and the state of play pushes on it (see Mood).

export interface Mood {
  scene: "menu" | "city" | "classic";
  /** 0..1: goals found, robots closing in. Opens filters and brings layers in early. */
  heat: number;
  /** heard through a wall: paused, or waiting to rez */
  muffled: boolean;
  /** level won: the drums drop out until the next one starts */
  won: boolean;
}

export const BPM = { menu: 122, city: 138, classic: 124 };
const hz = (n: number) => 55 * Math.pow(2, n / 12); // n semitones above A1

/** Roots, two bars each: brooding in the city, tighter and more menacing in the arenas. */
const ROOTS = { menu: [0, -4, 3, -2], city: [0, 0, -4, -2], classic: [0, 1, 0, -2] };
const THIRD: Record<number, number> = { 0: 3, 3: 4, 1: 4, "-4": 4, "-2": 4 };

// k kick, h hats, c clap, b bass, a arp, x acid line, p pad
const SECTIONS = { menu: ["pa", "pab", "pabh", "pah"], city: ["khb", "khba", "khcbx", "khcbax", "pa", "khcbaxp", "khbx", "khcba"], classic: ["kb", "kbp", "khbx", "khbax", "pb", "khcbxp"] };
const BASS = [-1, 0, 0, 12, -1, 0, 0, 7, -1, 0, 0, 12, -1, 0, 10, 12];
const ACID = [[0, 0, 12, 0, 3, 0, 10, 12, 0, 0, 15, 0, 7, 0, 10, 3], [0, 12, 0, 1, 0, 0, 7, 12, 0, 12, 0, 3, 0, 10, 0, 1]];
const ARP = [0, 3, 1, 2, 4, 1, 3, 2, 0, 4, 1, 3, 2, 4, 3, 1];

export class Music {
  mood: Mood = { scene: "menu", heat: 0, muffled: false, won: false };
  private out: GainNode; private lp: BiquadFilterNode; private pump: GainNode; private echo: GainNode;
  private noise: AudioBuffer;
  private step = 0; private next = 0; private scene: Mood["scene"] = "menu"; private heat = 0;

  constructor(private ctx: BaseAudioContext, dest: AudioNode, volume: number) {
    const c = ctx;
    this.out = c.createGain(); this.out.gain.value = volume;
    const squash = c.createDynamicsCompressor();
    squash.threshold.value = -16; squash.ratio.value = 5; squash.attack.value = 0.004; squash.release.value = 0.12;
    this.lp = c.createBiquadFilter(); this.lp.type = "lowpass"; this.lp.frequency.value = 16000; this.lp.Q.value = 0.4;
    this.lp.connect(squash); squash.connect(this.out); this.out.connect(dest);
    // everything but the drums ducks under the kick
    this.pump = c.createGain(); this.pump.connect(this.lp);
    const d = c.createDelay(1), fb = c.createGain(), tone = c.createBiquadFilter();
    d.delayTime.value = (60 / BPM.city) * 0.75; fb.gain.value = 0.42; tone.type = "bandpass"; tone.frequency.value = 1500; tone.Q.value = 0.5;
    this.echo = c.createGain(); this.echo.gain.value = 0.45;
    this.echo.connect(d); d.connect(tone); tone.connect(fb); fb.connect(d); tone.connect(this.pump);
    this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const n = this.noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  }

  setVolume(v: number) { this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }

  /** Queue everything due before the given time. */
  schedule(until: number) {
    const now = this.ctx.currentTime;
    if (this.next < now - 0.25) this.next = now + 0.05; // was asleep: pick up from here
    while (this.next < until) {
      if (this.step % 16 === 0 && this.scene !== this.mood.scene) { this.scene = this.mood.scene; this.step = 0; }
      this.play(this.step, this.next);
      this.next += 60 / BPM[this.scene] / 4;
      this.step++;
    }
  }

  private play(s: number, t: number) {
    const { won, muffled } = this.mood, sc = this.scene;
    const beat = 60 / BPM[sc], in16 = s % 16, bar = Math.floor(s / 16), list = SECTIONS[sc];
    this.heat += (this.mood.heat - this.heat) * 0.06;
    const heat = this.heat, sec = Math.floor(bar / 8) % list.length;
    let on = list[sec];
    if (heat > 0.55 && sc !== "menu") on += "khcb" + (heat > 0.75 ? "x" : "");
    if (won) on = "pa";
    const has = (c: string) => on.includes(c);
    const root = ROOTS[sc][Math.floor(bar / 2) % 4], third = THIRD[root];
    if (in16 % 4 === 0) this.lp.frequency.setTargetAtTime(muffled ? 420 : 16000, t, 0.12);

    const lastBar = bar % 8 === 7, slow = 0.5 - 0.5 * Math.cos((s / (16 * 16)) * Math.PI * 2); // filter tide, 16 bars
    if (has("k") && in16 % 4 === 0 && !(lastBar && in16 === 12)) this.kick(t, sc === "classic" ? 0.58 : 0.66);
    if (has("h")) { if (in16 % 4 === 2) this.hiss(t, 0.09, 7500, 0.16); else if (in16 % 2 === 1 || heat > 0.5) this.hiss(t, 0.025, 9500, 0.06); }
    if (has("c") && in16 % 8 === 4) this.hiss(t, 0.16, 1800, 0.2, "bandpass");
    if (lastBar && !won && sc !== "menu" && in16 >= 8) this.hiss(t, 0.05, 1200 + in16 * 260, 0.03 + (in16 - 8) * 0.014, "bandpass"); // roll into the next section
    if (has("b") && BASS[in16] >= 0) this.voice(t, beat * 0.22, hz(root + BASS[in16]), "sawtooth", 0.4, 210 + 500 * slow + 900 * heat, 5, 0);
    if (has("a")) {
      const chord = [0, third, 7, 12, 12 + third], n = chord[ARP[(s + bar * 3) % 16]];
      if (sc !== "classic" || in16 % 3 !== 1) this.voice(t, beat * 0.2, hz(root + n + 36), "square", won ? 0.15 : 0.115, 900 + 2600 * slow + 1500 * heat, 2, 0.8);
    }
    if (has("x")) {
      const line = ACID[Math.floor(bar / 4) % 2], n = line[in16];
      if ((in16 * 7 + bar) % 5 !== 0) this.voice(t, beat * 0.21, hz(root + n + 12), "sawtooth", 0.19, 350 + 1700 * (1 - slow) + 1800 * heat, 13, 0.35);
    }
    if (has("p") && in16 === 0 && bar % 2 === 0) for (const n of [0, 7, 12 + third, 19, 22]) this.pad(t, beat * 8, hz(root + n + 24));
  }

  private kick(t: number, vol: number) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.07); o.frequency.exponentialRampToValueAtTime(38, t + 0.3);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g); g.connect(this.lp); o.start(t); o.stop(t + 0.32);
    this.pump.gain.cancelScheduledValues(t); this.pump.gain.setValueAtTime(0.28, t); this.pump.gain.linearRampToValueAtTime(1, t + 0.24);
  }
  private hiss(t: number, dur: number, freq: number, vol: number, type: BiquadFilterType = "highpass") {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = type === "bandpass" ? 1.2 : 0.7;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.lp); s.start(t, Math.random() * 0.7, dur + 0.02);
  }
  /** Plucked synth note with a snapping filter: bass, arp and acid are all this. */
  private voice(t: number, dur: number, freq: number, type: OscillatorType, vol: number, cut: number, q: number, send: number) {
    const c = this.ctx, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = type; o.frequency.value = freq;
    f.type = "lowpass"; f.Q.value = q; f.frequency.setValueAtTime(Math.min(9000, cut * 3.2), t); f.frequency.exponentialRampToValueAtTime(Math.max(90, cut), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.004); g.gain.setValueAtTime(vol, t + dur * 0.55); g.gain.exponentialRampToValueAtTime(0.001, t + dur * 1.25);
    o.connect(f); f.connect(g); g.connect(this.pump);
    if (send) { const e = c.createGain(); e.gain.value = send; g.connect(e); e.connect(this.echo); }
    o.start(t); o.stop(t + dur * 1.3);
  }
  private pad(t: number, dur: number, freq: number) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = "lowpass"; f.Q.value = 1; f.frequency.setValueAtTime(350, t); f.frequency.linearRampToValueAtTime(1500, t + dur * 0.6); f.frequency.linearRampToValueAtTime(400, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.055, t + dur * 0.25); g.gain.setValueAtTime(0.055, t + dur * 0.8); g.gain.linearRampToValueAtTime(0.0001, t + dur * 1.05);
    f.connect(g); g.connect(this.pump);
    for (const cents of [-9, 8]) { const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.value = freq; o.detune.value = cents; o.connect(f); o.start(t); o.stop(t + dur * 1.06); }
  }
}
