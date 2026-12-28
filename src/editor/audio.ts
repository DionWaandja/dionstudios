import type { MusicId } from '../types';
import { generateMusic } from '../lib/music';
import { clamp } from '../lib/utils';
import { avgSpeed, sourceOffsetAt, soundLength } from './presets';
import type { AudioAsset, EditorProject, MediaAsset, VideoClip } from './types';

export interface Pcm {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

/* ---------- Small DSP toolkit ---------- */

function rng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

class Buf {
  L: Float32Array;
  R: Float32Array;
  sr: number;
  constructor(sr: number, dur: number) {
    this.sr = sr;
    this.L = new Float32Array(Math.max(1, Math.ceil(dur * sr)));
    this.R = new Float32Array(Math.max(1, Math.ceil(dur * sr)));
  }
  /** Add a generator to the mix. fn(t seconds, u 0..1) -> sample. pan -1..1 */
  add(start: number, dur: number, fn: (t: number, u: number) => number, gain = 1, pan = 0): void {
    const i0 = Math.floor(start * this.sr);
    const n = Math.max(1, Math.floor(dur * this.sr));
    const gl = gain * Math.min(1, 1 - pan * 0.8);
    const gr = gain * Math.min(1, 1 + pan * 0.8);
    for (let j = 0; j < n; j += 1) {
      const i = i0 + j;
      if (i < 0) continue;
      if (i >= this.L.length) break;
      const s = fn(j / this.sr, n > 1 ? j / (n - 1) : 0);
      this.L[i] += s * gl;
      this.R[i] += s * gr;
    }
  }
  master(peakTarget = 0.88): Pcm {
    let peak = 0;
    for (let i = 0; i < this.L.length; i += 1) peak = Math.max(peak, Math.abs(this.L[i]), Math.abs(this.R[i]));
    const g = peak > 0.001 ? peakTarget / peak : 1;
    for (let i = 0; i < this.L.length; i += 1) {
      this.L[i] = Math.tanh(this.L[i] * g * 1.05) * 0.96;
      this.R[i] = Math.tanh(this.R[i] * g * 1.05) * 0.96;
    }
    return { left: this.L, right: this.R, sampleRate: this.sr };
  }
}

/** Band-pass filtered noise with a moving centre frequency (state-variable filter). */
function noiseSweep(
  b: Buf,
  start: number,
  dur: number,
  f0: number,
  f1: number,
  q: number,
  gain: number,
  panFrom = 0,
  panTo = 0,
  seed = 1,
  shape: 'swell' | 'decay' | 'rise' | 'flat' = 'swell'
): void {
  const r = rng(seed);
  let low = 0;
  let band = 0;
  let pan = panFrom;
  b.add(
    start,
    dur,
    (t, u) => {
      const f = f0 * Math.pow(f1 / Math.max(20, f0), u);
      const fc = 2 * Math.sin((Math.PI * clamp(f, 30, 9000)) / b.sr);
      const high = r() - low - q * band;
      band += fc * high;
      low += fc * band;
      let env: number;
      if (shape === 'swell') env = Math.sin(Math.PI * u) ** 1.4;
      else if (shape === 'decay') env = Math.pow(1 - u, 2.2) * Math.min(1, u * 40);
      else if (shape === 'rise') env = Math.pow(u, 2.4) * Math.min(1, (1 - u) * 40);
      else env = 1;
      pan = panFrom + (panTo - panFrom) * u;
      return band * env;
    },
    gain,
    0
  );
  if (panFrom !== 0 || panTo !== 0) {
    // Simple stereo movement: rebuild with explicit pan.
    const tmp = new Buf(b.sr, dur);
    const r2 = rng(seed);
    let lo2 = 0;
    let ba2 = 0;
    tmp.add(
      0,
      dur,
      (t, u) => {
        const f = f0 * Math.pow(f1 / Math.max(20, f0), u);
        const fc = 2 * Math.sin((Math.PI * clamp(f, 30, 9000)) / b.sr);
        const high = r2() - lo2 - q * ba2;
        ba2 += fc * high;
        lo2 += fc * ba2;
        let env: number;
        if (shape === 'swell') env = Math.sin(Math.PI * u) ** 1.4;
        else if (shape === 'decay') env = Math.pow(1 - u, 2.2) * Math.min(1, u * 40);
        else if (shape === 'rise') env = Math.pow(u, 2.4) * Math.min(1, (1 - u) * 40);
        else env = 1;
        return ba2 * env;
      },
      1,
      (panFrom + panTo) / 2
    );
    const i0 = Math.floor(start * b.sr);
    for (let j = 0; j < tmp.L.length && i0 + j < b.L.length; j += 1) {
      if (i0 + j < 0) continue;
      b.L[i0 + j] += tmp.L[j] * gain;
      b.R[i0 + j] += tmp.R[j] * gain;
    }
  }
}

function tone(
  b: Buf,
  start: number,
  dur: number,
  f0: number,
  f1: number,
  gain: number,
  opts: { wave?: 'sine' | 'square' | 'saw' | 'tri'; decay?: number; attack?: number; pan?: number } = {}
): void {
  const wave = opts.wave ?? 'sine';
  const decay = opts.decay ?? 0;
  const attack = opts.attack ?? 0.005;
  b.add(
    start,
    dur,
    (t, u) => {
      const f = f0 * Math.pow(f1 / Math.max(10, f0), u);
      const ph = (f * t) % 1;
      let s: number;
      if (wave === 'square') s = ph < 0.5 ? 1 : -1;
      else if (wave === 'saw') s = 2 * ph - 1;
      else if (wave === 'tri') s = 1 - 4 * Math.abs(ph - 0.5);
      else s = Math.sin(2 * Math.PI * f * t);
      const env = Math.min(1, t / Math.max(0.0005, attack)) * Math.min(1, (dur - t) / 0.01) * (decay > 0 ? Math.exp(-t * decay) : 1);
      return s * env;
    },
    gain,
    opts.pan ?? 0
  );
}

function noiseBurst(
  b: Buf,
  start: number,
  dur: number,
  gain: number,
  decay: number,
  lp = 0.6,
  seed = 7,
  pan = 0
): void {
  const r = rng(seed);
  let y = 0;
  b.add(
    start,
    dur,
    (t) => {
      y += lp * (r() - y);
      return y * Math.exp(-t * decay) * Math.min(1, t * 4000);
    },
    gain,
    pan
  );
}

function partials(b: Buf, start: number, dur: number, base: number, ratios: number[], gain: number, decay: number, pan = 0): void {
  ratios.forEach((ratio, i) => {
    tone(b, start, dur, base * ratio, base * ratio, gain / (1 + i * 0.55), { decay: decay * (1 + i * 0.25), attack: 0.003, pan });
  });
}

/* ---------- Synthesised transition sounds ---------- */

export function synthSound(id: string, sr: number): Pcm {
  const len = soundLength(id);
  const b = new Buf(sr, len + 0.05);
  switch (id) {
    case 'whoosh':
      noiseSweep(b, 0, len, 280, 2600, 0.9, 1, -0.4, 0.4, 11, 'swell');
      noiseSweep(b, 0, len, 5200, 900, 1.3, 0.3, 0.4, -0.4, 12, 'swell');
      break;
    case 'whoosh-soft':
      noiseSweep(b, 0, len, 180, 1500, 1.6, 0.9, -0.25, 0.25, 21, 'swell');
      break;
    case 'whoosh-deep':
      noiseSweep(b, 0, len, 70, 700, 1.1, 1.1, -0.3, 0.3, 31, 'swell');
      tone(b, 0, len, 60, 40, 0.35, { decay: 2 });
      break;
    case 'swoosh':
      noiseSweep(b, 0, len, 500, 3800, 0.8, 0.95, -0.6, 0.6, 41, 'swell');
      break;
    case 'swish':
      noiseSweep(b, 0, len, 1800, 5200, 1.2, 0.85, 0.5, -0.5, 51, 'swell');
      break;
    case 'swish-fast':
      noiseSweep(b, 0, len, 2600, 6200, 1.1, 0.9, -0.5, 0.5, 52, 'swell');
      break;
    case 'air-sweep':
      noiseSweep(b, 0, len, 240, 900, 2.2, 0.9, -0.3, 0.3, 61, 'swell');
      noiseSweep(b, 0, len, 1400, 400, 2.4, 0.4, 0.3, -0.3, 62, 'swell');
      break;
    case 'fire-whoosh':
      noiseSweep(b, 0, len, 160, 1900, 0.7, 1, -0.4, 0.4, 63, 'swell');
      noiseSweep(b, 0, len, 40, 220, 1.0, 0.5, 0, 0, 64, 'decay');
      break;
    case 'riser':
      tone(b, 0, len, 180, 1400, 0.55, { wave: 'saw', attack: 0.3 });
      noiseSweep(b, 0, len, 500, 5200, 1.2, 0.55, 0, 0, 71, 'rise');
      break;
    case 'riser-long':
      tone(b, 0, len, 120, 1700, 0.5, { wave: 'saw', attack: 0.5 });
      noiseSweep(b, 0, len, 300, 6800, 1.1, 0.6, -0.2, 0.2, 72, 'rise');
      break;
    case 'riser-tone':
      tone(b, 0, len, 240, 1900, 0.7, { wave: 'tri', attack: 0.2 });
      tone(b, 0, len, 480, 3800, 0.25, { wave: 'sine', attack: 0.2 });
      break;
    case 'swell':
      noiseSweep(b, 0, len, 300, 2600, 0.9, 0.7, 0, 0, 73, 'rise');
      tone(b, 0, len, 220, 880, 0.4, { attack: 0.5 });
      break;
    case 'reverse-cymbal':
      noiseSweep(b, 0, len, 5200, 7600, 0.7, 1, -0.2, 0.2, 74, 'rise');
      tone(b, 0, len, 6400, 8200, 0.2, { attack: 0.7 });
      break;
    case 'downlifter':
      noiseSweep(b, 0, len, 4600, 300, 1.0, 0.8, 0.3, -0.3, 75, 'decay');
      tone(b, 0, len, 900, 120, 0.45, { wave: 'saw', decay: 2 });
      break;
    case 'drop':
      tone(b, 0, len, 140, 34, 1, { decay: 3.2 });
      noiseBurst(b, 0, 0.25, 0.5, 18, 0.3, 81);
      noiseSweep(b, 0, 0.5, 2200, 200, 0.8, 0.45, 0, 0, 82, 'decay');
      break;
    case 'impact':
      tone(b, 0, len, 95, 38, 1, { decay: 4 });
      noiseBurst(b, 0, 0.3, 0.9, 22, 0.75, 83);
      partials(b, 0, 0.6, 130, [1, 2.4, 3.7], 0.3, 9);
      break;
    case 'impact-soft':
      tone(b, 0, len, 80, 42, 0.9, { decay: 4.5, attack: 0.02 });
      noiseBurst(b, 0, 0.35, 0.4, 16, 0.35, 84);
      break;
    case 'boom':
      tone(b, 0, len, 62, 28, 1.1, { decay: 2.4 });
      tone(b, 0.02, len, 124, 46, 0.4, { decay: 3.2 });
      noiseBurst(b, 0, 0.9, 0.55, 4.5, 0.18, 85);
      break;
    case 'sub-hit':
      tone(b, 0, len, 58, 30, 1.15, { decay: 4.2, attack: 0.008 });
      break;
    case 'punch':
      tone(b, 0, len, 170, 48, 1, { decay: 22 });
      noiseBurst(b, 0, 0.06, 0.8, 60, 0.5, 86);
      break;
    case 'thump':
      tone(b, 0, len, 110, 46, 1, { decay: 16 });
      noiseBurst(b, 0, 0.04, 0.4, 70, 0.3, 87);
      break;
    case 'kick':
      tone(b, 0, len, 160, 44, 1, { decay: 12 });
      noiseBurst(b, 0, 0.03, 0.4, 80, 0.6, 88);
      break;
    case 'explosion':
      noiseBurst(b, 0, len, 1, 3.2, 0.12, 89);
      noiseBurst(b, 0, 0.4, 0.6, 14, 0.5, 90);
      tone(b, 0, len, 56, 26, 0.9, { decay: 2.2 });
      break;
    case 'pop':
      tone(b, 0, len, 900, 210, 0.9, { decay: 34, attack: 0.001 });
      noiseBurst(b, 0, 0.03, 0.5, 90, 0.6, 91);
      break;
    case 'pop-high':
      tone(b, 0, len, 1500, 480, 0.9, { decay: 40, attack: 0.001 });
      break;
    case 'bubble':
      tone(b, 0, len, 300, 720, 0.8, { decay: 16, attack: 0.01 });
      tone(b, 0.07, len - 0.07, 520, 980, 0.4, { decay: 20 });
      break;
    case 'water-drop':
      tone(b, 0, len, 420, 1300, 0.75, { decay: 22, attack: 0.004 });
      tone(b, 0.09, len - 0.09, 760, 1650, 0.4, { decay: 26 });
      break;
    case 'click':
      noiseBurst(b, 0, len, 1, 140, 0.9, 92);
      tone(b, 0, len, 2200, 900, 0.5, { decay: 90 });
      break;
    case 'tick':
      noiseBurst(b, 0, len, 0.9, 180, 0.95, 93);
      tone(b, 0, len, 3600, 2400, 0.4, { decay: 120 });
      break;
    case 'blip':
      tone(b, 0, len, 880, 1320, 0.8, { wave: 'square', decay: 30 });
      break;
    case 'blink':
      tone(b, 0, len, 1320, 660, 0.7, { wave: 'tri', decay: 40 });
      break;
    case 'switch':
      noiseBurst(b, 0, 0.03, 0.8, 120, 0.9, 94);
      tone(b, 0.04, len - 0.04, 640, 980, 0.5, { wave: 'square', decay: 50 });
      break;
    case 'camera-shutter':
      noiseBurst(b, 0, 0.05, 1, 50, 0.9, 95);
      noiseBurst(b, 0.09, 0.07, 0.8, 40, 0.85, 96);
      tone(b, 0.09, 0.1, 1600, 1100, 0.25, { decay: 60 });
      break;
    case 'coin':
      partials(b, 0, len, 1975, [1, 1.5, 2.01], 0.8, 14);
      partials(b, 0.08, len - 0.08, 2637, [1, 1.5, 2.01], 0.8, 11);
      break;
    case 'shutter-mech':
      noiseBurst(b, 0, 0.08, 0.8, 40, 0.5, 97);
      tone(b, 0.03, 0.25, 140, 80, 0.5, { decay: 18 });
      noiseBurst(b, 0.2, 0.1, 0.5, 30, 0.4, 98);
      break;
    case 'tape-stop':
      tone(b, 0, len, 520, 42, 0.85, { wave: 'saw', attack: 0.01 });
      tone(b, 0, len, 260, 21, 0.5, { wave: 'saw' });
      noiseSweep(b, 0, len, 2400, 120, 1.0, 0.3, 0, 0, 99, 'decay');
      break;
    case 'tape-start':
      tone(b, 0, len, 48, 640, 0.85, { wave: 'saw' });
      tone(b, 0, len, 24, 320, 0.45, { wave: 'saw' });
      break;
    case 'vinyl-stop':
      noiseSweep(b, 0, len, 3400, 180, 1.2, 0.8, 0.2, -0.2, 101, 'decay');
      tone(b, 0, len, 320, 38, 0.5, { wave: 'tri', decay: 0.6 });
      break;
    case 'glitch':
      for (let i = 0; i < 9; i += 1) {
        const at = (i / 9) * (len - 0.04);
        const f = [2200, 480, 3300, 140, 1800, 760, 4100, 260, 1200][i];
        tone(b, at, 0.035, f, f * (i % 2 ? 0.4 : 2.2), 0.55, { wave: 'square' });
        noiseBurst(b, at, 0.03, 0.55, 70, 0.95, 110 + i);
      }
      break;
    case 'glitch-short':
      tone(b, 0, 0.05, 2600, 320, 0.6, { wave: 'square' });
      noiseBurst(b, 0.05, 0.06, 0.6, 60, 0.95, 120);
      tone(b, 0.1, 0.07, 380, 2400, 0.5, { wave: 'saw' });
      break;
    case 'zap':
      tone(b, 0, len, 5200, 320, 0.8, { wave: 'saw', decay: 12 });
      noiseBurst(b, 0, len, 0.5, 16, 0.95, 121);
      break;
    case 'radio-static':
      noiseBurst(b, 0, len, 0.9, 0.6, 0.95, 122, -0.2);
      noiseBurst(b, 0, len, 0.8, 0.4, 0.8, 123, 0.2);
      for (let i = 0; i < 5; i += 1) tone(b, i * 0.1, 0.06, 700 + i * 300, 500 + i * 120, 0.25, { wave: 'square' });
      break;
    case 'shatter':
      noiseBurst(b, 0, 0.1, 1, 35, 0.9, 124);
      for (let i = 0; i < 12; i += 1) {
        const at = 0.03 + (i / 12) * 0.45;
        const f = 1800 + ((i * 977) % 3600);
        partials(b, at, 0.12, f, [1, 1.47], 0.3, 40 + i * 3, i % 2 ? 0.5 : -0.5);
      }
      break;
    case 'sparkle':
      for (let i = 0; i < 9; i += 1) {
        const at = i * 0.075;
        const f = [2637, 3136, 3520, 4186, 4699, 5274, 6272, 7040, 8372][i];
        partials(b, at, 0.35, f, [1, 2.01], 0.4, 16, i % 2 ? 0.45 : -0.45);
      }
      break;
    case 'sparkle-long':
      for (let i = 0; i < 18; i += 1) {
        const at = i * 0.075;
        const f = 2093 * Math.pow(2, ((i * 5) % 19) / 12);
        partials(b, at, 0.5, f, [1, 2.01], 0.32, 10, Math.sin(i) * 0.6);
      }
      break;
    case 'chime':
      partials(b, 0, len, 880, [1, 2, 3, 4.2], 0.6, 5, -0.15);
      partials(b, 0.12, len - 0.12, 1318.5, [1, 2, 3], 0.45, 5, 0.2);
      break;
    case 'chime-gold':
      partials(b, 0, len, 659.3, [1, 2, 3, 4.2, 5.4], 0.55, 4, -0.2);
      partials(b, 0.18, len - 0.18, 987.8, [1, 2, 3, 4], 0.45, 4, 0.2);
      partials(b, 0.36, len - 0.36, 1318.5, [1, 2], 0.35, 4, 0);
      break;
    case 'bell':
      partials(b, 0, len, 622.3, [0.5, 1, 1.19, 1.5, 2, 2.51, 3.01], 0.6, 3.4, 0);
      break;
    case 'triangle-ding':
      partials(b, 0, len, 1661, [1, 2.72, 4.9, 6.6], 0.55, 4.2, 0.1);
      break;
    case 'gong':
      partials(b, 0, len, 98, [1, 1.48, 2.01, 2.73, 3.5, 4.6, 5.9], 0.65, 1.6, 0);
      noiseBurst(b, 0, 0.3, 0.4, 12, 0.2, 125);
      break;
    case 'laser':
      tone(b, 0, len, 4200, 260, 0.8, { wave: 'saw', decay: 5 });
      tone(b, 0, len, 2100, 130, 0.4, { wave: 'square', decay: 5 });
      break;
    case 'laser-long':
      tone(b, 0, len, 3600, 150, 0.8, { wave: 'saw', decay: 2 });
      tone(b, 0, len, 1800, 75, 0.4, { wave: 'square', decay: 2 });
      noiseSweep(b, 0, len, 5000, 400, 1.2, 0.3, 0, 0, 126, 'decay');
      break;
    case 'zoom-in':
      tone(b, 0, len, 200, 1800, 0.75, { wave: 'saw', attack: 0.05 });
      break;
    case 'zoom-out':
      tone(b, 0, len, 1800, 200, 0.75, { wave: 'saw', decay: 1 });
      break;
    case 'whip-crack':
      noiseSweep(b, 0, 0.2, 900, 5200, 1.3, 0.8, -0.5, 0.5, 127, 'rise');
      noiseBurst(b, 0.2, 0.08, 1, 45, 0.95, 128);
      break;
    case 'flutter':
      for (let i = 0; i < 7; i += 1) noiseSweep(b, i * 0.065, 0.07, 600, 1600, 1.0, 0.6, i % 2 ? 0.5 : -0.5, i % 2 ? -0.5 : 0.5, 130 + i, 'swell');
      break;
    case 'heartbeat':
      tone(b, 0, 0.22, 92, 42, 1, { decay: 14 });
      tone(b, 0.24, 0.26, 84, 38, 0.8, { decay: 12 });
      break;
    case 'snare-roll':
      for (let i = 0; i < 14; i += 1) {
        const at = (i / 14) * (len - 0.05);
        noiseBurst(b, at, 0.07, 0.35 + i * 0.04, 26, 0.95, 140 + i);
        tone(b, at, 0.05, 190, 150, 0.2, { decay: 40 });
      }
      break;
    case 'cymbal':
      noiseSweep(b, 0, len, 5200, 4200, 0.7, 0.85, -0.1, 0.1, 151, 'decay');
      noiseSweep(b, 0, len, 7800, 6400, 0.8, 0.4, 0.2, -0.2, 152, 'decay');
      break;
    case 'crash':
      noiseSweep(b, 0, len, 3600, 1800, 0.55, 0.95, 0.15, -0.15, 153, 'decay');
      noiseSweep(b, 0, len * 0.8, 6800, 3000, 0.6, 0.5, -0.2, 0.2, 154, 'decay');
      tone(b, 0, 0.25, 320, 180, 0.4, { decay: 12 });
      break;
    default:
      noiseSweep(b, 0, len, 400, 2400, 1, 0.9, -0.3, 0.3, 5, 'swell');
  }
  return b.master(0.86);
}

const soundCache = new Map<string, Pcm>();

export function getSoundPcm(id: string, sr = 48000): Pcm {
  const key = `${id}@${sr}`;
  let pcm = soundCache.get(key);
  if (!pcm) {
    pcm = synthSound(id, sr);
    soundCache.set(key, pcm);
  }
  return pcm;
}

const musicCache = new Map<string, Pcm>();

export function getMusicPcm(style: MusicId, dur: number, sr = 48000, bpm = 110): Pcm {
  const key = `${style}@${sr}@${Math.round(dur * 20)}@${bpm}`;
  let pcm = musicCache.get(key);
  if (!pcm) {
    const raw = generateMusic(style, dur, bpm, sr);
    pcm = { left: raw.left as unknown as Float32Array, right: raw.right as unknown as Float32Array, sampleRate: sr };
    musicCache.set(key, pcm);
    if (musicCache.size > 12) {
      const first = musicCache.keys().next().value;
      if (first) musicCache.delete(first);
    }
  }
  return pcm;
}

/* ---------- Decoding + waveform ---------- */

let sharedCtx: AudioContext | null = null;

export function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor: typeof AudioContext | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) sharedCtx = new Ctor();
  return sharedCtx;
}

const decodeCache = new Map<string, Promise<AudioBuffer | null>>();

export function decodeAudioUrl(url: string): Promise<AudioBuffer | null> {
  let entry = decodeCache.get(url);
  if (!entry) {
    entry = (async () => {
      try {
        const ctx = getAudioContext();
        if (!ctx) return null;
        const res = await fetch(url);
        const bytes = await res.arrayBuffer();
        return await ctx.decodeAudioData(bytes.slice(0));
      } catch {
        return null;
      }
    })();
    decodeCache.set(url, entry);
  }
  return entry;
}

export function waveformFromBuffer(buffer: AudioBuffer, buckets = 96): number[] {
  const out: number[] = [];
  const ch = buffer.numberOfChannels;
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / buckets));
  for (let i = 0; i < buckets; i += 1) {
    let peak = 0;
    const start = i * step;
    const end = Math.min(data.length, start + step);
    for (let j = start; j < end; j += Math.max(1, Math.floor(step / 48))) {
      const v = Math.abs(data[j]);
      if (v > peak) peak = v;
    }
    out.push(clamp(peak, 0, 1));
  }
  void ch;
  return out;
}

export function waveformFromPcm(pcm: Pcm, buckets = 96): number[] {
  const out: number[] = [];
  const len = pcm.left.length;
  const step = Math.max(1, Math.floor(len / buckets));
  for (let i = 0; i < buckets; i += 1) {
    let peak = 0;
    const start = i * step;
    const end = Math.min(len, start + step);
    for (let j = start; j < end; j += Math.max(1, Math.floor(step / 48))) {
      const v = Math.max(Math.abs(pcm.left[j]), Math.abs(pcm.right[j]));
      if (v > peak) peak = v;
    }
    out.push(clamp(peak, 0, 1));
  }
  return out;
}

export async function inspectAudioFile(file: File): Promise<AudioAsset> {
  const url = URL.createObjectURL(file);
  const buffer = await decodeAudioUrl(url);
  if (!buffer || !buffer.duration) {
    URL.revokeObjectURL(url);
    throw new Error(`${file.name} is not an audio file this browser can decode. Use MP3, WAV, M4A or OGG.`);
  }
  return {
    id: `a_${Math.random().toString(36).slice(2, 10)}`,
    name: file.name,
    url,
    duration: Math.round(buffer.duration * 100) / 100,
    waveform: waveformFromBuffer(buffer, 120),
  };
}

export function previewSound(id: string, volume = 0.9): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  void ctx.resume().catch(() => undefined);
  const pcm = getSoundPcm(id, ctx.sampleRate);
  const buffer = ctx.createBuffer(2, pcm.left.length, pcm.sampleRate);
  buffer.copyToChannel(pcm.left as Float32Array<ArrayBuffer>, 0);
  buffer.copyToChannel(pcm.right as Float32Array<ArrayBuffer>, 1);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  src.connect(gain).connect(ctx.destination);
  src.start();
}

/** Plays a short preview at a timeline start (used for "Preview cut" on the transitions panel). */
export function previewSoundAt(id: string, atTime: number, volume = 0.9): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  void ctx.resume().catch(() => undefined);
  const pcm = getSoundPcm(id, ctx.sampleRate);
  const buffer = ctx.createBuffer(2, pcm.left.length, pcm.sampleRate);
  buffer.copyToChannel(pcm.left as Float32Array<ArrayBuffer>, 0);
  buffer.copyToChannel(pcm.right as Float32Array<ArrayBuffer>, 1);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  src.connect(gain).connect(ctx.destination);
  src.start(Math.max(0, ctx.currentTime + atTime));
}

/* ---------- Timeline audio mixdown ---------- */

function addResampled(
  out: Pcm,
  srcL: Float32Array,
  srcR: Float32Array,
  srcRate: number,
  atTime: number,
  srcOffset: number,
  dur: number,
  volume: number,
  fadeIn = 0,
  fadeOut = 0
): boolean {
  const sr = out.sampleRate;
  const startIdx = Math.floor(atTime * sr);
  const count = Math.floor(dur * sr);
  const inSrc = srcL.length / srcRate;
  if (count <= 0 || srcOffset >= inSrc) return false;
  const maxCount = Math.min(count, Math.floor((inSrc - srcOffset) * srcRate));
  let added = false;
  for (let i = 0; i < maxCount; i += 1) {
    const o = startIdx + i;
    if (o < 0) continue;
    if (o >= out.left.length) break;
    const t = i / sr;
    let g = volume;
    if (fadeIn > 0.001 && t < fadeIn) g *= t / fadeIn;
    if (fadeOut > 0.001 && dur - t < fadeOut) g *= Math.max(0, (dur - t) / fadeOut);
    const pos = (srcOffset + t) * srcRate;
    const i0 = Math.floor(pos);
    const a = pos - i0;
    if (i0 + 1 >= srcL.length) break;
    out.left[o] += (srcL[i0] * (1 - a) + srcL[i0 + 1] * a) * g;
    out.right[o] += (srcR[i0] * (1 - a) + srcR[i0 + 1] * a) * g;
    added = true;
  }
  return added;
}

function addClipOriginalAudio(out: Pcm, clip: VideoClip, timelineStart: number, buffer: AudioBuffer): boolean {
  if (clip.muted || clip.volume <= 0.004 || clip.kind !== 'video') return false;
  const sr = out.sampleRate;
  const bufSr = buffer.sampleRate;
  const L = buffer.getChannelData(0);
  const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const startIdx = Math.floor(timelineStart * sr);
  const count = Math.floor(clip.duration * sr);
  const avg = avgSpeed(clip.speed, clip.ramp);
  const keepPitch = clip.pitch === 'keep' && clip.ramp === 'none' && Math.abs(avg - 1) > 0.02;
  const srcDur = clip.sourceDuration;
  const srcStart = clip.sourceStart;
  let added = false;

  const sampleAt = (srcT: number): [number, number] => {
    let tt = srcT;
    if (clip.reverse) tt = srcStart + srcDur - (tt - srcStart);
    const pos = tt * bufSr;
    const i0 = Math.floor(pos);
    if (i0 < 0 || i0 + 1 >= L.length) return [0, 0];
    const a = pos - i0;
    return [L[i0] * (1 - a) + L[i0 + 1] * a, R[i0] * (1 - a) + R[i0 + 1] * a];
  };

  for (let i = 0; i < count; i += 1) {
    const o = startIdx + i;
    if (o >= out.left.length) break;
    const tLocal = i / sr;
    let l = 0;
    let r = 0;
    if (keepPitch) {
      // Granular overlap-add: keeps pitch while the clip plays faster or slower.
      const step = 0.09;
      const fade = 0.03;
      const g = Math.floor(tLocal / step);
      const rt = tLocal - g * step;
      const a = sampleAt(srcStart + g * step * avg + rt * avg);
      const b2 = sampleAt(srcStart + (g + 1) * step * avg + rt * avg);
      const w = clamp((rt - (step - fade)) / fade, 0, 1);
      l = a[0] * (1 - w) + b2[0] * w;
      r = a[1] * (1 - w) + b2[1] * w;
    } else {
      const offset = sourceOffsetAt(clip, tLocal);
      if (offset > srcDur) continue;
      const s = sampleAt(srcStart + offset);
      l = s[0];
      r = s[1];
    }
    out.left[o] += l * clip.volume;
    out.right[o] += r * clip.volume;
    added = true;
  }
  return added;
}

export async function mixProjectAudio(
  project: EditorProject,
  media: MediaAsset[],
  audioAssets: AudioAsset[],
  total: number,
  sampleRate = 48000
): Promise<{ pcm: Pcm | null; hasAudio: boolean }> {
  const length = Math.max(1, Math.ceil(total * sampleRate));
  const out: Pcm = { left: new Float32Array(length), right: new Float32Array(length), sampleRate };
  let added = false;
  let cursor = 0;
  const mediaMap = new Map(media.map((m) => [m.id, m]));
  const audioMap = new Map(audioAssets.map((a) => [a.id, a]));

  for (const clip of project.clips) {
    const start = cursor;
    cursor += clip.duration;
    if (clip.kind === 'video') {
      const asset = mediaMap.get(clip.mediaId);
      if (asset) {
        const buffer = await decodeAudioUrl(asset.url);
        if (buffer) added = addClipOriginalAudio(out, clip, start, buffer) || added;
      }
    }
  }

  for (const ac of project.audio) {
    try {
      if (ac.source === 'upload') {
        const asset = audioMap.get(ac.assetId ?? '');
        if (!asset) continue;
        const buffer = await decodeAudioUrl(asset.url);
        if (!buffer) continue;
        const L = buffer.getChannelData(0);
        const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
        added =
          addResampled(out, L, R, buffer.sampleRate, ac.timelineStart, ac.sourceStart, ac.duration, ac.volume, ac.fadeIn, ac.fadeOut) || added;
      } else if (ac.source === 'music') {
        const pcm = getMusicPcm(ac.musicStyle ?? 'gold-rise', ac.sourceStart + ac.duration + 0.3, sampleRate);
        added = addResampled(out, pcm.left, pcm.right, sampleRate, ac.timelineStart, ac.sourceStart, ac.duration, ac.volume, ac.fadeIn, ac.fadeOut) || added;
      } else {
        const pcm = getSoundPcm(ac.soundId ?? 'whoosh', sampleRate);
        added = addResampled(out, pcm.left, pcm.right, sampleRate, ac.timelineStart, ac.sourceStart, ac.duration, ac.volume, ac.fadeIn, ac.fadeOut) || added;
      }
    } catch {
      // a broken audio clip must not stop the render
    }
  }

  // Soft limit so stacked tracks do not clip.
  if (added) {
    for (let i = 0; i < length; i += 1) {
      out.left[i] = Math.tanh(out.left[i] * 0.95);
      out.right[i] = Math.tanh(out.right[i] * 0.95);
    }
  }
  return { pcm: added ? out : null, hasAudio: added };
}
