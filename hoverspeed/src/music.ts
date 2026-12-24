// The soundtrack: a machine that writes its own scores and plays them, with no
// audio files. A score is made up from a random seed: key, mode, tempo, chord
// progression, bass line, arpeggio, melody, drum pattern, which voices it uses
// and the order its sections bring them in. It plays once through (a couple of
// minutes) and then another is written, so nothing comes round twice.
//
// The start of a visit is the exception: the first stretch of road and the first
// level each get the hand-written score the game had before this machine could
// compose (VETTED below), and only then do the made-up ones take over.
//
// There are two kinds. On the word road the scores are calm: slow, mostly pads,
// soft bass, plucked arpeggios and a bell melody, sometimes a quiet half-time
// beat. In the levels they are techno: four on the floor or broken beats, acid
// lines, stabs and leads. The state of play pushes on a score as it goes (Mood).

import { rng } from "./math.js";

export interface Mood {
  scene: "menu" | "quiz" | "city" | "classic";
  /** 0..1: goals found, robots closing in. Opens filters and brings layers in early. */
  heat: number;
  /** heard through a wall: paused, or waiting to rez */
  muffled: boolean;
  /** level won: the drums drop out until the next one starts */
  won: boolean;
}

type Style = "calm" | "techno";
const styleOf = (s: Mood["scene"]): Style => (s === "menu" || s === "quiz" ? "calm" : "techno");
const hz = (n: number) => 55 * Math.pow(2, n / 12); // n semitones above A1

const MAJOR = [0, 2, 4, 5, 7, 9, 11], LYDIAN = [0, 2, 4, 6, 7, 9, 11], MIXO = [0, 2, 4, 5, 7, 9, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10], AEOLIAN = [0, 2, 3, 5, 7, 8, 10], PHRYGIAN = [0, 1, 3, 5, 7, 8, 10], HARMONIC = [0, 2, 3, 5, 7, 8, 11];
/** Chord roots as steps of the scale, one for every two bars. */
const BRIGHT = [[0, 4, 5, 3], [0, 5, 3, 4], [5, 3, 0, 4], [0, 3, 0, 4], [3, 4, 5, 5], [0, 5, 1, 4], [1, 4, 0, 0], [0, 2, 3, 4], [3, 0, 4, 5], [0, 0, 3, 3]];
const DARK = [[0, 5, 2, 6], [0, 6, 5, 6], [0, 3, 6, 2], [0, 2, 5, 4], [0, 0, 5, 6], [0, 3, 5, 4], [0, 5, 3, 4], [0, 0, 3, 4], [0, 0, 0, 0], [0, 6, 0, 5], [0, 0, 0, 1], [0, 1, 0, 6]];
// calm: p pad, b bass, a arp, l bell melody, d soft drums, s shimmer
const CALM_FORMS = [
  ["p", "pa", "pab", "pabl", "pbl", "pabld", "pabls", "pa"], ["pa", "pab", "pabd", "pabld", "pl", "pabls", "pabld", "pb"],
  ["pb", "pbl", "pabl", "pabs", "pa", "pabld", "pabl", "pl"], ["a", "pa", "pabd", "pabld", "pabd", "ps", "pabls", "pa"],
  ["pl", "pbl", "pab", "pabds", "pabl", "pb", "pabld", "p"], ["ps", "pas", "pab", "pabl", "pbd", "pabld", "pabl", "pas"],
];
// techno: k kick, h hats, c clap, b bass, a arp, x acid, s stabs, l lead, p pad
const TECHNO_FORMS = [
  ["khb", "khba", "khcbx", "khcbax", "pa", "khcbaxs", "khcbxl", "khcba"], ["kb", "khb", "khcbs", "khcbsx", "px", "khcbsxl", "khcbal", "khbx"],
  ["hb", "khb", "khcba", "khcbal", "pl", "khcbxs", "khcbaxl", "khcbs"], ["kx", "khx", "khcbx", "khcbxs", "pas", "khcbxa", "khcbxsl", "khbx"],
  ["khbs", "khcbs", "khcbsa", "khcbxl", "pb", "khcbax", "khcbsxl", "khcb"], ["ka", "khba", "khcbal", "khcbx", "pal", "khcbxs", "khcbaxl", "khcbax"],
];
const KICKS = [[0, 4, 8, 12], [0, 4, 8, 12, 14], [0, 4, 8, 11, 12], [0, 6, 8, 12], [0, 3, 8, 10, 12], [0, 4, 8, 12, 15]];
const BASSES = [
  [-1, -1, 0, -1, -1, -1, 0, -1, -1, -1, 0, -1, -1, -1, 0, 12], [-1, 0, 0, 12, -1, 0, 0, 7, -1, 0, 0, 12, -1, 0, 10, 12], [-1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0],
  [0, -1, 12, -1, 0, -1, 12, -1, 0, -1, 12, -1, 0, 12, 0, 12], [0, -1, 0, 0, -1, 0, -1, 0, 0, -1, 0, 0, -1, 0, 7, -1], [0, 0, -1, 0, 0, -1, 0, -1, 0, 0, -1, 0, 0, -1, 12, 10],
  [0, -1, -1, 0, -1, -1, 0, -1, 0, -1, -1, 0, -1, 12, -1, 0], [-1, -1, 0, 0, -1, -1, 0, 12, -1, -1, 0, 0, -1, 7, 0, 12],
];
const STABS = [[3, 6, 11, 14], [0, 3, 6], [2, 10], [0, 6, 12], [4, 7, 12, 15], [3, 11]];

// ---- the hand-written scores: a drifting one for the road (twice through), one for
// the city, and a tighter, more menacing one for the arenas
const VETTED = {
  road: { bpm: 122, roots: [0, -4, 3, -2], form: ["pa", "pab", "pabh", "pah", "pa", "pab", "pabh", "pah"] },
  city: { bpm: 138, roots: [0, 0, -4, -2], form: ["khb", "khba", "khcbx", "khcbax", "pa", "khcbaxp", "khbx", "khcba"] },
  classic: { bpm: 124, roots: [0, 1, 0, -2], form: ["kb", "kbp", "khbx", "khbax", "pb", "khcbxp"] },
};
const V_THIRD: Record<number, number> = { 0: 3, 3: 4, 1: 4, "-4": 4, "-2": 4 };
const V_BASS = [-1, 0, 0, 12, -1, 0, 0, 7, -1, 0, 0, 12, -1, 0, 10, 12];
const V_ACID = [[0, 0, 12, 0, 3, 0, 10, 12, 0, 0, 15, 0, 7, 0, 10, 3], [0, 12, 0, 1, 0, 0, 7, 12, 0, 12, 0, 3, 0, 10, 0, 1]];
const V_ARP = [0, 3, 1, 2, 4, 1, 3, 2, 0, 4, 1, 3, 2, 4, 3, 1];

interface Score {
  /** One of the hand-written ones, played by its own rules. */
  vetted?: keyof typeof VETTED;
  style: Style; bpm: number; key: number; scale: number[]; prog: number[]; form: string[];
  /** by 16th: semitones above the chord root, or -1 for a rest */
  bass: number[]; acid: number[]; accent: boolean[];
  /** by 16th: which chord tone, or -1 */
  arp: number[];
  /** two phrases of two bars, by 16th: steps of the scale above the chord root, or -1 */
  lead: number[][];
  kick: number[]; hat: number[]; clap: number[]; stab: number[];
  swing: number; arpWave: OscillatorType; leadWave: OscillatorType; bassWave: OscillatorType; drums: boolean; bright: number;
}

function compose(style: Style, menace: boolean, seed: number): Score {
  const r = rng(seed), pick = <T,>(a: T[]): T => a[Math.floor(r() * a.length)], calm = style === "calm";
  const dark = !calm || r() < 0.45;
  const scale = calm ? (dark ? pick([DORIAN, AEOLIAN, DORIAN]) : pick([MAJOR, LYDIAN, MIXO, MAJOR])) : menace ? pick([PHRYGIAN, HARMONIC, AEOLIAN]) : pick([AEOLIAN, DORIAN, PHRYGIAN, HARMONIC, AEOLIAN]);
  const prog = pick(dark ? DARK.slice(0, calm ? 8 : scale === PHRYGIAN ? 12 : 10) : BRIGHT);
  const steps = (density: number, f: (i: number) => number) => Array.from({ length: 16 }, (_, i) => (r() < density ? f(i) : -1));
  // a melody: a short motif, said again, answered, and said once more
  const motif = (density: number) => {
    let at = pick([0, 2, 4]);
    return Array.from({ length: 8 }, (_, i) => { at = Math.max(0, Math.min(9, at + pick([-2, -1, -1, 1, 1, 2]))); return r() < density || i === 0 ? at : -1; });
  };
  const phrase = (density: number) => { const a = motif(density), b = motif(density), c = motif(density); return [...a, ...b, ...a, ...c]; };
  const acidTones = [0, 0, 0, 12, scale[2], 7, scale[6], 12 + scale[2], -12 + scale[6]];
  const bass = calm ? steps(0, () => 0) : [...pick(BASSES)];
  if (!calm) for (let i = 0; i < 2; i++) { const k = Math.floor(r() * 16); bass[k] = bass[k] < 0 ? pick([0, 12, 7]) : -1; } // no two alike
  return {
    style, scale, prog, key: Math.floor(r() * 9) - 3,
    bpm: calm ? 70 + Math.floor(r() * 26) : menace ? 122 + Math.floor(r() * 12) : 128 + Math.floor(r() * 20),
    form: pick(calm ? CALM_FORMS : TECHNO_FORMS),
    bass, acid: steps(0.74, () => pick(acidTones)), accent: Array.from({ length: 16 }, () => r() < 0.3),
    arp: steps(calm ? 0.34 + r() * 0.3 : 0.85, () => Math.floor(r() * 5)),
    lead: [phrase(calm ? 0.42 : 0.5), phrase(calm ? 0.36 : 0.55)],
    kick: pick(r() < 0.6 ? KICKS.slice(0, 3) : KICKS), hat: steps(1, (i) => (i % 4 === 2 ? 2 : r() < (i % 2 ? 0.75 : 0.35) ? 1 : 0)),
    clap: r() < 0.7 ? [4, 12] : [4, 12, 15], stab: pick(STABS),
    swing: r() < 0.35 ? 0.1 + r() * 0.12 : 0, arpWave: pick(calm ? ["triangle", "sine", "triangle"] : ["square", "sawtooth", "square"]),
    leadWave: pick(["sawtooth", "square"]), bassWave: pick(["sawtooth", "sawtooth", "square"]), drums: r() < 0.55, bright: r(),
  };
}

export class Music {
  mood: Mood = { scene: "menu", heat: 0, muffled: false, won: false };
  private out: GainNode; private lp: BiquadFilterNode; private pump: GainNode; private echo: GainNode; private delay: DelayNode;
  private noise: AudioBuffer;
  private step = 0; private next = 0; private heat = 0;
  private score: Score; private scene: Mood["scene"] = "menu";
  private vettedDone = { calm: false, techno: false };

  constructor(private ctx: BaseAudioContext, dest: AudioNode, volume: number, private seed = Math.floor(Math.random() * 2 ** 31)) {
    const c = ctx;
    this.out = c.createGain(); this.out.gain.value = volume;
    const squash = c.createDynamicsCompressor();
    squash.threshold.value = -16; squash.ratio.value = 5; squash.attack.value = 0.004; squash.release.value = 0.12;
    this.lp = c.createBiquadFilter(); this.lp.type = "lowpass"; this.lp.frequency.value = 16000; this.lp.Q.value = 0.4;
    this.lp.connect(squash); squash.connect(this.out); this.out.connect(dest);
    // everything but the drums ducks under the kick
    this.pump = c.createGain(); this.pump.connect(this.lp);
    const d = (this.delay = c.createDelay(1.5)), fb = c.createGain(), tone = c.createBiquadFilter();
    fb.gain.value = 0.42; tone.type = "bandpass"; tone.frequency.value = 1500; tone.Q.value = 0.5;
    this.echo = c.createGain(); this.echo.gain.value = 0.45;
    this.echo.connect(d); d.connect(tone); tone.connect(fb); fb.connect(d); tone.connect(this.pump);
    this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const n = this.noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    this.score = this.write("menu", 0);
  }

  setVolume(v: number) { this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }

  /** A new score for the scene, and the echo retimed to its beat. */
  private write(scene: Mood["scene"], t: number): Score {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    const s = compose(styleOf(scene), scene === "classic", this.seed);
    if (!this.vettedDone[s.style]) {
      this.vettedDone[s.style] = true;
      s.vetted = s.style === "calm" ? "road" : scene === "classic" ? "classic" : "city";
      s.bpm = VETTED[s.vetted].bpm; s.form = VETTED[s.vetted].form; s.swing = 0;
    }
    this.delay.delayTime.setTargetAtTime((60 / (s.vetted ? VETTED.city.bpm : s.bpm)) * 0.75, t, 0.05);
    this.scene = scene; this.step = 0;
    return s;
  }

  /** Queue everything due before the given time. */
  schedule(until: number) {
    const now = this.ctx.currentTime;
    if (this.next < now - 0.25) this.next = now + 0.05; // was asleep: pick up from here
    while (this.next < until) {
      const sc = this.score, beatStart = this.step % 4 === 0;
      // another kind of place: change the music on the beat. The same kind: when this score has played through.
      if (beatStart && styleOf(this.mood.scene) !== sc.style) this.score = this.write(this.mood.scene, this.next);
      else if (this.step >= sc.form.length * 8 * 16) this.score = this.write(this.mood.scene, this.next);
      const s = this.score, six = 60 / s.bpm / 4;
      if (s.vetted) this.playVetted(s.vetted, this.step, this.next);
      else this.play(this.step, this.next + (this.step % 2 ? s.swing * six : 0));
      this.next += six;
      this.step++;
    }
  }

  private play(s: number, t: number) {
    const { won, muffled } = this.mood, sc = this.score, calm = sc.style === "calm";
    const beat = 60 / sc.bpm, in16 = s % 16, bar = Math.floor(s / 16), section = Math.floor(bar / 8) % sc.form.length;
    this.heat += (this.mood.heat - this.heat) * 0.06;
    const heat = this.heat;
    let on = sc.form[section];
    if (!calm && heat > 0.55) on += "khcb" + (heat > 0.75 ? "x" : "");
    if (won) on = "pa";
    const has = (c: string) => on.includes(c);
    if (in16 % 4 === 0) this.lp.frequency.setTargetAtTime(muffled ? 420 : 16000, t, 0.12);

    // the chord of the moment, as steps of the scale counted from its root
    const n = sc.scale.length, chordAt = sc.prog[Math.floor(bar / 2) % sc.prog.length];
    const tone = (d: number) => sc.key + sc.scale[(((chordAt + d) % n) + n) % n] + 12 * Math.floor((chordAt + d) / n);
    const root = tone(0) - (tone(0) - sc.key > 7 ? 12 : 0); // bass notes stay low
    const chord = [0, 2, 4, 7, 9].map(tone);
    const lastBar = bar % 8 === 7, slow = 0.5 - 0.5 * Math.cos((s / (16 * 16)) * Math.PI * 2); // filter tide, 16 bars
    const phraseAt = (s + (section % 2 ? 0 : 0)) % 32, line = sc.lead[Math.floor(bar / 4) % 2][phraseAt];

    if (calm) {
      if (has("p") && in16 === 0 && bar % 2 === 0) for (const d of [0, 2, 4, 6, 8]) this.pad(t, beat * 8, hz(tone(d) + 24), 0.05, 300 + 500 * sc.bright);
      if (has("b")) {
        if (in16 === 0) this.soft(t, beat * 3.4, hz(root + 12), 0.3);
        else if (in16 === 10 && bar % 2 === 1) this.soft(t, beat * 1.2, hz(root + 19), 0.17);
      }
      if (has("a") && sc.arp[(in16 + section * 3) % 16] >= 0) {
        const note = chord[sc.arp[(in16 + section * 3) % 16]] + 36;
        this.voice(t, beat * 0.5, hz(note), sc.arpWave, 0.085, 700 + 1300 * slow + 600 * sc.bright, 1.5, 0.9);
      }
      if (has("s") && in16 % 8 === 4) this.voice(t, beat * 0.9, hz(chord[(bar + in16 / 4) % 5] + 48), "sine", 0.045, 3000, 0.7, 1);
      if (has("l") && in16 % 2 === 0 && line >= 0) this.bell(t, hz(tone(line) + 36), 0.1, beat * 2.2);
      if (has("d") && sc.drums && !won) {
        if (in16 === 0 || in16 === 10) this.kick(t, 0.26, 0.72);
        if (in16 === 8) this.hiss(t, 0.07, 2400, 0.09, "bandpass");
        if (in16 % 4 === 2) this.hiss(t, 0.03, 9000, 0.035);
      }
      return;
    }

    if (has("k") && sc.kick.includes(in16) && !(lastBar && in16 >= 12)) this.kick(t, this.scene === "classic" ? 0.58 : 0.66, 0.28);
    if (has("h")) { const h = sc.hat[in16]; if (h === 2) this.hiss(t, 0.09, 7500, 0.16); else if (h === 1 || heat > 0.5) this.hiss(t, 0.025, 9500, 0.06); }
    if (has("c") && sc.clap.includes(in16)) this.hiss(t, 0.16, 1800, 0.2, "bandpass");
    if (lastBar && !won && in16 >= 8) this.hiss(t, 0.05, 1200 + in16 * 260, 0.03 + (in16 - 8) * 0.014, "bandpass"); // roll into the next section
    if (has("b") && sc.bass[in16] >= 0) this.voice(t, beat * 0.22, hz(root + sc.bass[in16]), sc.bassWave, 0.4, 210 + 500 * slow + 900 * heat, 5, 0);
    if (has("a") && sc.arp[(in16 + bar * 3) % 16] >= 0) {
      this.voice(t, beat * 0.2, hz(chord[sc.arp[(in16 + bar * 3) % 16]] + 36), sc.arpWave, won ? 0.15 : 0.105, 900 + 2600 * slow + 1500 * heat, 2, 0.8);
    }
    if (has("x") && sc.acid[in16] >= 0) {
      const hit = sc.accent[(in16 + bar) % 16] ? 1.9 : 1;
      this.voice(t, beat * (hit > 1 ? 0.3 : 0.21), hz(root + sc.acid[in16] + 12), "sawtooth", 0.18, (350 + 1700 * (1 - slow) + 1800 * heat) * hit, 13, 0.35);
    }
    if (has("s") && sc.stab.includes(in16)) for (const d of [0, 2, 4, 6]) this.voice(t, beat * 0.32, hz(tone(d) + 24), "sawtooth", 0.06, 1400 + 2200 * slow + 1200 * heat, 3, 0.6);
    if (has("l") && in16 % 2 === 0 && line >= 0) this.voice(t, beat * 0.45, hz(tone(line) + 36), sc.leadWave, 0.1, 1800 + 2500 * heat + 1500 * slow, 4, 0.9);
    if (has("p") && in16 === 0 && bar % 2 === 0) for (const d of [0, 4, 7, 9, 11]) this.pad(t, beat * 8, hz(tone(d) + 24), 0.055, 350);
  }

  /** The hand-written scores, note for note as they were. */
  private playVetted(which: keyof typeof VETTED, s: number, t: number) {
    const { won, muffled } = this.mood, v = VETTED[which], classic = which === "classic", road = which === "road";
    const beat = 60 / v.bpm, in16 = s % 16, bar = Math.floor(s / 16);
    this.heat += (this.mood.heat - this.heat) * 0.06;
    const heat = this.heat;
    let on = v.form[Math.floor(bar / 8) % v.form.length];
    if (heat > 0.55 && !road) on += "khcb" + (heat > 0.75 ? "x" : "");
    if (won) on = "pa";
    const has = (c: string) => on.includes(c);
    const root = v.roots[Math.floor(bar / 2) % 4], third = V_THIRD[root];
    if (in16 % 4 === 0) this.lp.frequency.setTargetAtTime(muffled ? 420 : 16000, t, 0.12);
    const lastBar = bar % 8 === 7, slow = 0.5 - 0.5 * Math.cos((s / (16 * 16)) * Math.PI * 2);
    if (has("k") && in16 % 4 === 0 && !(lastBar && in16 === 12)) this.kick(t, classic ? 0.58 : 0.66, 0.28);
    if (has("h")) { if (in16 % 4 === 2) this.hiss(t, 0.09, 7500, 0.16); else if (in16 % 2 === 1 || heat > 0.5) this.hiss(t, 0.025, 9500, 0.06); }
    if (has("c") && in16 % 8 === 4) this.hiss(t, 0.16, 1800, 0.2, "bandpass");
    if (lastBar && !won && !road && in16 >= 8) this.hiss(t, 0.05, 1200 + in16 * 260, 0.03 + (in16 - 8) * 0.014, "bandpass");
    if (has("b") && V_BASS[in16] >= 0) this.voice(t, beat * 0.22, hz(root + V_BASS[in16]), "sawtooth", 0.4, 210 + 500 * slow + 900 * heat, 5, 0);
    if (has("a")) {
      const chord = [0, third, 7, 12, 12 + third], n = chord[V_ARP[(s + bar * 3) % 16]];
      if (!classic || in16 % 3 !== 1) this.voice(t, beat * 0.2, hz(root + n + 36), "square", won ? 0.15 : 0.115, 900 + 2600 * slow + 1500 * heat, 2, 0.8);
    }
    if (has("x")) {
      const n = V_ACID[Math.floor(bar / 4) % 2][in16];
      if ((in16 * 7 + bar) % 5 !== 0) this.voice(t, beat * 0.21, hz(root + n + 12), "sawtooth", 0.19, 350 + 1700 * (1 - slow) + 1800 * heat, 13, 0.35);
    }
    if (has("p") && in16 === 0 && bar % 2 === 0) for (const n of [0, 7, 12 + third, 19, 22]) this.pad(t, beat * 8, hz(root + n + 24), 0.055, 350, 1500, 400);
  }

  private kick(t: number, vol: number, duck: number) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.07); o.frequency.exponentialRampToValueAtTime(38, t + 0.3);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g); g.connect(this.lp); o.start(t); o.stop(t + 0.32);
    this.pump.gain.cancelScheduledValues(t); this.pump.gain.setValueAtTime(duck, t); this.pump.gain.linearRampToValueAtTime(1, t + 0.24);
  }
  private hiss(t: number, dur: number, freq: number, vol: number, type: BiquadFilterType = "highpass") {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = type === "bandpass" ? 1.2 : 0.7;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.lp); s.start(t, Math.random() * 0.7, dur + 0.02);
  }
  /** Plucked synth note with a snapping filter: bass, arp, acid, stabs and leads are all this. */
  private voice(t: number, dur: number, freq: number, type: OscillatorType, vol: number, cut: number, q: number, send: number) {
    const c = this.ctx, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = type; o.frequency.value = freq;
    f.type = "lowpass"; f.Q.value = q; f.frequency.setValueAtTime(Math.min(9000, cut * 3.2), t); f.frequency.exponentialRampToValueAtTime(Math.max(90, cut), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.004); g.gain.setValueAtTime(vol, t + dur * 0.55); g.gain.exponentialRampToValueAtTime(0.001, t + dur * 1.25);
    o.connect(f); f.connect(g); g.connect(this.pump);
    if (send) { const e = c.createGain(); e.gain.value = send; g.connect(e); e.connect(this.echo); }
    o.start(t); o.stop(t + dur * 1.3);
  }
  /** A round, slow note: the bass of the calm scores. */
  private soft(t: number, dur: number, freq: number, vol: number) {
    const c = this.ctx, g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.05); g.gain.setValueAtTime(vol, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    g.connect(this.pump);
    for (const [type, k, v] of [["sine", 1, 1], ["triangle", 2, 0.18]] as const) {
      const o = c.createOscillator(), a = c.createGain();
      o.type = type; o.frequency.value = freq * k; a.gain.value = v; o.connect(a); a.connect(g); o.start(t); o.stop(t + dur + 0.02);
    }
  }
  /** A struck bell: a sine with a quick, slightly sharp overtone, ringing into the echo. */
  private bell(t: number, freq: number, vol: number, dur: number) {
    const c = this.ctx, g = c.createGain(), e = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    g.connect(this.pump); e.gain.value = 0.7; g.connect(e); e.connect(this.echo);
    for (const [k, v, d] of [[1, 1, dur], [2.003, 0.35, dur * 0.5], [4.01, 0.12, dur * 0.22]]) {
      const o = c.createOscillator(), a = c.createGain();
      o.frequency.value = freq * k; a.gain.setValueAtTime(v, t); a.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(a); a.connect(g); o.start(t); o.stop(t + d + 0.02);
    }
  }
  private pad(t: number, dur: number, freq: number, vol: number, cut: number, peak = cut * 4, end = cut * 1.15) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = "lowpass"; f.Q.value = 1; f.frequency.setValueAtTime(cut, t); f.frequency.linearRampToValueAtTime(peak, t + dur * 0.6); f.frequency.linearRampToValueAtTime(end, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.25); g.gain.setValueAtTime(vol, t + dur * 0.8); g.gain.linearRampToValueAtTime(0.0001, t + dur * 1.05);
    f.connect(g); g.connect(this.pump);
    for (const cents of [-9, 8]) { const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.value = freq; o.detune.value = cents; o.connect(f); o.start(t); o.stop(t + dur * 1.06); }
  }
}
