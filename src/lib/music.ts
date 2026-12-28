import type { MusicId } from '../types';

export interface PcmTrack {
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
  sampleRate: number;
}

type AddFn = (t: number, u: number) => number;

class TrackBuilder {
  readonly left: Float32Array<ArrayBuffer>;
  readonly right: Float32Array<ArrayBuffer>;
  readonly sr: number;
  readonly duration: number;

  constructor(duration: number, sr: number) {
    this.duration = duration;
    this.sr = sr;
    const length = Math.max(1, Math.ceil(duration * sr));
    this.left = new Float32Array(length);
    this.right = new Float32Array(length);
  }

  add(start: number, length: number, fn: AddFn, gain = 1, pan = 0): void {
    const sr = this.sr;
    const i0 = Math.floor(start * sr);
    const count = Math.max(1, Math.floor(length * sr));
    const leftGain = gain * (1 - Math.max(0, pan) * 0.75);
    const rightGain = gain * (1 + Math.min(0, pan) * 0.75);
    for (let j = 0; j < count; j += 1) {
      const i = i0 + j;
      if (i < 0) continue;
      if (i >= this.left.length) break;
      const t = j / sr;
      const u = j / Math.max(1, count - 1);
      const s = fn(t, u);
      this.left[i] += s * leftGain;
      this.right[i] += s * rightGain;
    }
  }

  master(): PcmTrack {
    const sr = this.sr;
    const total = this.left.length;
    const fadeIn = Math.floor(Math.min(0.025, this.duration / 10) * sr);
    const fadeOut = Math.floor(Math.min(0.7, this.duration / 5) * sr);
    let peak = 0;
    for (let i = 0; i < total; i += 1) {
      let g = 1;
      if (i < fadeIn) g *= i / fadeIn;
      if (i > total - fadeOut) g *= Math.max(0, (total - i) / fadeOut);
      const l = Math.tanh(this.left[i] * 1.15) * g;
      const r = Math.tanh(this.right[i] * 1.15) * g;
      this.left[i] = l;
      this.right[i] = r;
      const a = Math.max(Math.abs(l), Math.abs(r));
      if (a > peak) peak = a;
    }
    const norm = peak > 0.9 ? 0.9 / peak : Math.min(1.25, 0.9 / Math.max(peak, 0.55));
    for (let i = 0; i < total; i += 1) {
      this.left[i] *= norm;
      this.right[i] *= norm;
    }
    return { left: this.left, right: this.right, sampleRate: sr };
  }
}

function noiseSource(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

function kick(b: TrackBuilder, at: number, gain = 1): void {
  b.add(
    at,
    0.42,
    (t) => {
      const f = 46 + 115 * Math.exp(-t * 26);
      return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 8.5);
    },
    gain * 0.95
  );
}

function subKick(b: TrackBuilder, at: number, gain = 1): void {
  b.add(
    at,
    0.6,
    (t) => Math.sin(2 * Math.PI * (44 + 28 * Math.exp(-t * 12)) * t) * Math.exp(-t * 5),
    gain * 0.7
  );
}

function snare(b: TrackBuilder, at: number, gain = 1, seed = 7): void {
  const n = noiseSource(seed);
  let prev = 0;
  b.add(
    at,
    0.24,
    (t) => {
      const raw = n();
      const bright = raw - prev * 0.7;
      prev = raw;
      const body = Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t * 26) * 0.35;
      return (bright * Math.exp(-t * 19) + body) * 0.85;
    },
    gain * 0.42
  );
}

function hat(b: TrackBuilder, at: number, gain = 1, open = false, pan = 0.2, seed = 11): void {
  const n = noiseSource(seed);
  let prev = 0;
  b.add(
    at,
    open ? 0.22 : 0.07,
    (t) => {
      const raw = n();
      const high = raw - prev;
      prev = raw;
      return high * Math.exp(-t * (open ? 16 : 72));
    },
    gain * 0.16,
    pan
  );
}

function shaker(b: TrackBuilder, at: number, gain = 1, pan = -0.25, seed = 23): void {
  const n = noiseSource(seed);
  let prev = 0;
  b.add(
    at,
    0.09,
    (t, u) => {
      const raw = n();
      const high = raw - prev * 0.85;
      prev = raw;
      const env = Math.sin(Math.PI * Math.min(1, u * 1.4)) * Math.exp(-t * 22);
      return high * env;
    },
    gain * 0.2,
    pan
  );
}

function clap(b: TrackBuilder, at: number, gain = 1, seed = 31): void {
  for (let k = 0; k < 3; k += 1) {
    const n = noiseSource(seed + k * 3);
    b.add(
      at + k * 0.011,
      0.18,
      (t) => n() * Math.exp(-t * (k === 2 ? 26 : 55)),
      gain * 0.3,
      0.08
    );
  }
}

function bass(b: TrackBuilder, at: number, length: number, freq: number, gain = 1): void {
  b.add(
    at,
    length,
    (t, u) => {
      const attack = Math.min(1, t / 0.012);
      const release = Math.min(1, (1 - u) * 6);
      const env = attack * (0.35 + 0.65 * Math.exp(-t * 2.2)) * release;
      return (Math.sin(2 * Math.PI * freq * t) * 0.8 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.14) * env;
    },
    gain * 0.62
  );
}

function pluck(b: TrackBuilder, at: number, freq: number, gain = 1, pan = 0, decay = 5, length = 1.4): void {
  b.add(
    at,
    length,
    (t) => {
      const env = Math.exp(-t * decay) * Math.min(1, t / 0.004);
      return (
        Math.sin(2 * Math.PI * freq * t) +
        Math.sin(2 * Math.PI * freq * 2 * t) * 0.32 * Math.exp(-t * 9) +
        Math.sin(2 * Math.PI * freq * 3 * t) * 0.12 * Math.exp(-t * 14)
      ) * env;
    },
    gain * 0.3,
    pan
  );
}

function bell(b: TrackBuilder, at: number, freq: number, gain = 1, pan = 0): void {
  b.add(
    at,
    2.2,
    (t) => {
      const env = Math.min(1, t / 0.01) * Math.exp(-t * 2.6);
      return (
        Math.sin(2 * Math.PI * freq * t) * 0.7 +
        Math.sin(2 * Math.PI * freq * 2.76 * t) * 0.22 * Math.exp(-t * 4) +
        Math.sin(2 * Math.PI * freq * 5.4 * t) * 0.08 * Math.exp(-t * 7)
      ) * env;
    },
    gain * 0.2,
    pan
  );
}

function padChord(b: TrackBuilder, at: number, length: number, freqs: number[], gain = 1): void {
  const attack = Math.min(1.4, length * 0.28);
  const release = Math.min(1.6, length * 0.35);
  freqs.forEach((freq, i) => {
    const pan = (i / Math.max(1, freqs.length - 1) - 0.5) * 0.9;
    b.add(
      at,
      length,
      (t) => {
        const env = Math.min(1, t / attack) * Math.min(1, Math.max(0, (length - t) / release));
        const lfo = 0.86 + 0.14 * Math.sin(2 * Math.PI * 0.21 * t + i);
        const detune = 1 + 0.0018 * Math.sin(2 * Math.PI * 0.13 * t + i * 1.7);
        return (
          Math.sin(2 * Math.PI * freq * t) * 0.6 +
          Math.sin(2 * Math.PI * freq * detune * t) * 0.28 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.06
        ) * env * lfo;
      },
      gain * 0.23,
      pan
    );
  });
}

function conga(b: TrackBuilder, at: number, freq: number, gain = 1, pan = 0): void {
  b.add(
    at,
    0.26,
    (t) => {
      const f = freq * (1 + 0.18 * Math.exp(-t * 40));
      return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 14);
    },
    gain * 0.32,
    pan
  );
}

function riser(b: TrackBuilder, at: number, length: number, gain = 1): void {
  const n = noiseSource(97);
  let lp = 0;
  b.add(
    at,
    length,
    (t, u) => {
      const smooth = 0.02 + u * 0.22;
      lp += (n() - lp) * smooth;
      return lp * Math.pow(u, 2.2);
    },
    gain * 0.35,
    0
  );
}

function midi(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

const GOLD_CHORDS: number[][] = [
  [50, 53, 57, 60, 64], // Dm9
  [46, 50, 53, 57, 60], // Bbmaj9
  [41, 45, 48, 52, 55], // Fmaj9
  [48, 52, 55, 59, 62], // Cadd9
];
const MIDNIGHT_CHORDS: number[][] = [
  [45, 48, 52, 55, 60], // Am
  [41, 45, 48, 52, 57], // F
  [48, 52, 55, 59, 64], // C add9
  [43, 47, 50, 55, 59], // G
];
const AFRO_CHORDS: number[][] = [
  [48, 52, 55, 59, 62], // C add9
  [45, 48, 52, 55, 59], // Am7
  [41, 45, 48, 52, 55], // Fmaj9
  [43, 47, 50, 55, 57], // G
];
const SOFT_CHORDS: number[][] = [
  [50, 57, 60, 64, 65], // Dm9
  [46, 53, 57, 60, 62], // Bbmaj9
  [43, 50, 53, 57, 58], // Gm7
  [45, 52, 55, 59, 60], // A7sus
];

function makeGoldRise(b: TrackBuilder, bpm: number): void {
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = Math.ceil(b.duration / bar) + 1;
  for (let barIndex = 0; barIndex < bars; barIndex += 1) {
    const t0 = barIndex * bar;
    const chord = GOLD_CHORDS[barIndex % GOLD_CHORDS.length];
    padChord(b, t0, bar * 1.06, chord.slice(1).map(midi), 0.95);
    padChord(b, t0, bar * 1.04, [midi(chord[0] - 12), midi(chord[0])], 0.45);
    bass(b, t0, beat * 1.85, midi(chord[0] - 12), 0.72);
    bass(b, t0 + beat * 2, beat * 1.8, midi(chord[0] - 12), 0.62);
    subKick(b, t0, 0.78);
    subKick(b, t0 + beat * 2.5, 0.36);
    if (barIndex % 2 === 1) subKick(b, t0 + beat * 3.5, 0.28);
    // high arpeggio, eighth notes
    for (let step = 0; step < 8; step += 1) {
      const note = chord[(step * 2 + barIndex) % chord.length] + 12;
      const swell = 0.32 + 0.28 * (step / 7);
      pluck(b, t0 + step * (beat / 2), midi(note), swell, step % 2 === 0 ? -0.32 : 0.32, 6.2, 1.1);
    }
    bell(b, t0 + beat * 0.25, midi(chord[chord.length - 1] + 24), 0.38, 0.18);
    if (barIndex % 2 === 1) bell(b, t0 + beat * 2.75, midi(chord[1] + 24), 0.26, -0.22);
    if (barIndex % 2 === 0) riser(b, t0 + bar - beat * 1.5, beat * 1.5, 0.24);
  }
}

function makeMidnightPulse(b: TrackBuilder, bpm: number): void {
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = Math.ceil(b.duration / bar) + 1;
  for (let barIndex = 0; barIndex < bars; barIndex += 1) {
    const t0 = barIndex * bar;
    const chord = MIDNIGHT_CHORDS[barIndex % MIDNIGHT_CHORDS.length];
    // drums
    for (let q = 0; q < 4; q += 1) {
      kick(b, t0 + q * beat, q === 0 ? 0.95 : 0.86);
      hat(b, t0 + q * beat + beat * 0.5, 0.82, true, q % 2 === 0 ? 0.22 : -0.22, 13 + q);
    }
    clap(b, t0 + beat, 0.82, 41 + barIndex);
    clap(b, t0 + beat * 3, 0.88, 47 + barIndex);
    for (let s = 0; s < 16; s += 1) {
      hat(b, t0 + s * beat * 0.25, s % 4 === 0 ? 0.25 : 0.4, false, s % 2 === 0 ? -0.3 : 0.3, 17 + s);
    }
    // bass 8ths, octave bounce
    const root = midi(chord[0] - 24);
    for (let e = 0; e < 8; e += 1) {
      const f = e === 3 || e === 7 ? root * 2 : root;
      bass(b, t0 + e * (beat / 2), beat * 0.42, f, e % 2 === 0 ? 0.88 : 0.6);
    }
    // chord stabs on off-beats
    [1.5, 2.5, 3.5].forEach((pos, i) => {
      padChord(b, t0 + pos * beat, beat * 0.32, chord.slice(1, 4).map((n) => midi(n + 12)), 0.55 + i * 0.06);
    });
    // bright pluck melody
    for (let i = 0; i < 4; i += 1) {
      const note = chord[(i * 2 + 1 + barIndex) % chord.length] + 24;
      pluck(b, t0 + i * beat + beat * 0.75, midi(note), 0.4, i % 2 === 0 ? 0.35 : -0.35, 8, 0.8);
    }
    if (barIndex % 4 === 3) riser(b, t0 + bar - beat * 2, beat * 2, 0.35);
  }
}

function makeAfroGroove(b: TrackBuilder, bpm: number): void {
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = Math.ceil(b.duration / bar) + 1;
  const kickPattern = [0, 0.75, 1.5, 2.5, 3.25];
  const congaPattern: [number, number, number][] = [
    [0.5, 196, -0.3],
    [1.0, 262, 0.3],
    [1.75, 175, -0.2],
    [2.25, 233, 0.25],
    [3.0, 196, 0.1],
    [3.5, 294, -0.3],
    [3.75, 220, 0.2],
  ];
  for (let barIndex = 0; barIndex < bars; barIndex += 1) {
    const t0 = barIndex * bar;
    const chord = AFRO_CHORDS[barIndex % AFRO_CHORDS.length];
    padChord(b, t0, bar * 1.02, chord.slice(1).map(midi), 0.6);
    kickPattern.forEach((pos, i) => kick(b, t0 + pos * beat, i === 0 ? 0.82 : 0.58));
    for (let s = 0; s < 16; s += 1) {
      shaker(b, t0 + s * beat * 0.25, s % 4 === 0 ? 0.7 : s % 2 === 0 ? 0.5 : 0.3, s % 2 === 0 ? -0.28 : 0.28, 51 + s);
    }
    congaPattern.forEach(([pos, freq, pan], i) => conga(b, t0 + pos * beat, freq, 0.62 + (i % 3) * 0.08, pan));
    clap(b, t0 + beat * 1, 0.48, 61 + barIndex);
    clap(b, t0 + beat * 3, 0.52, 67 + barIndex);
    // warm bass, syncopated
    const root = midi(chord[0] - 24);
    bass(b, t0, beat * 0.85, root, 0.8);
    bass(b, t0 + beat * 1.5, beat * 0.7, root, 0.68);
    bass(b, t0 + beat * 2.5, beat * 0.7, root * 1.5, 0.58);
    bass(b, t0 + beat * 3.25, beat * 0.6, root, 0.64);
    // marimba lead, sixteenth mix
    const motif = [0, 1, 2, 1, 3, 2, 1, 2, 3, 2, 4, 3, 2, 1, 0, 2];
    for (let s = 0; s < 16; s += 1) {
      if (s === 3 || s === 7 || s === 11 || s === 14) continue;
      const note = chord[motif[s] % chord.length] + 12;
      pluck(b, t0 + s * beat * 0.25, midi(note), 0.32 + (s % 4 === 0 ? 0.12 : 0), s % 2 === 0 ? -0.3 : 0.3, 11, 0.55);
    }
    if (barIndex % 2 === 1) bell(b, t0 + beat * 2.5, midi(chord[2] + 24), 0.3, 0.15);
  }
}

function makeSoftFocus(b: TrackBuilder, bpm: number): void {
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = Math.ceil(b.duration / bar) + 1;
  const notes = [0, 2, 1, 3, 2, 4, 3, 1];
  for (let barIndex = 0; barIndex < bars; barIndex += 1) {
    const t0 = barIndex * bar;
    const chord = SOFT_CHORDS[barIndex % SOFT_CHORDS.length];
    padChord(b, t0, bar * 1.08, chord.map(midi), 0.82);
    padChord(b, t0, bar * 1.05, [midi(chord[0] - 12), midi(chord[0])], 0.42);
    bass(b, t0, bar * 0.9, midi(chord[0] - 24), 0.42);
    for (let step = 0; step < 8; step += 1) {
      if (step === 4 && barIndex % 2 === 0) continue;
      const note = chord[notes[(step + barIndex) % notes.length] % chord.length] + 12;
      pluck(b, t0 + step * (beat / 2) + (step % 2 ? 0.015 : 0), midi(note), 0.34 + (step % 4 === 0 ? 0.12 : 0), step % 2 === 0 ? -0.3 : 0.3, 3.4, 2.2);
    }
    if (barIndex % 2 === 1) bell(b, t0 + beat * 3, midi(chord[chord.length - 1] + 24), 0.22, -0.15);
  }
}

/**
 * Builds an original, royalty-free music bed on the device.
 * No samples, no network. The same code feeds the preview and the export.
 */
export function generateMusic(style: MusicId, duration: number, bpm: number, sampleRate = 48000): PcmTrack {
  const length = Math.max(0.25, Math.min(300, duration));
  const b = new TrackBuilder(length, sampleRate);
  if (style === 'none') return b.master();
  const safeBpm = Number.isFinite(bpm) && bpm > 30 ? bpm : 120;
  switch (style) {
    case 'midnight-pulse':
      makeMidnightPulse(b, safeBpm);
      break;
    case 'afro-groove':
      makeAfroGroove(b, safeBpm);
      break;
    case 'soft-focus':
      makeSoftFocus(b, safeBpm);
      break;
    case 'gold-rise':
    default:
      makeGoldRise(b, safeBpm);
      break;
  }
  return b.master();
}
