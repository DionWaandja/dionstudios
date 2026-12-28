import type {
  EditorAspect,
  EditorProject,
  MotionId,
  RampId,
  TextClip,
  VideoClip,
} from './types';
import { clamp, round2 } from '../lib/utils';

/* ---------- Timeline model helpers ---------- */

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeInOut(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

export function easeOut(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - (1 - x) ** 3;
}

export const MAX_SPEED = 8;
export const MIN_SPEED = 0.1;

/** Speed at a point of the clip (0..1 progress). A ramp moves between the chosen speed and 1x. */
export function speedAt(p: number, speed: number, ramp: RampId): number {
  const s = clamp(speed, MIN_SPEED, MAX_SPEED);
  if (ramp === 'none') return s;
  const fast = s < 1 ? 1 : Math.max(1, s);
  const slow = s < 1 ? s : Math.min(1, s);
  const e = easeInOut(p);
  if (ramp === 'in') return lerp(fast, slow, e);
  if (ramp === 'out') return lerp(slow, fast, e);
  // mid: fast → slow → fast (slow motion in the middle)
  const mid = p < 0.5 ? lerp(fast, slow, easeInOut(p * 2)) : lerp(slow, fast, easeInOut((p - 0.5) * 2));
  return mid;
}

export function avgSpeed(speed: number, ramp: RampId): number {
  if (ramp === 'none') return clamp(speed, MIN_SPEED, MAX_SPEED);
  const N = 32;
  let sum = 0;
  for (let i = 0; i < N; i += 1) sum += speedAt((i + 0.5) / N, speed, ramp);
  return sum / N;
}

/** Timeline duration for a trimmed source length at the chosen speed/ramp. */
export function durationForSource(sourceDuration: number, speed: number, ramp: RampId): number {
  const avg = Math.max(0.05, avgSpeed(speed, ramp));
  return round2(clamp(sourceDuration / avg, 0.1, 1800));
}

/** Source seconds consumed from the start of the clip after `localTime` seconds on the timeline. */
export function sourceOffsetAt(clip: Pick<VideoClip, 'duration' | 'speed' | 'ramp'>, localTime: number): number {
  const dur = Math.max(0.01, clip.duration);
  const p = clamp(localTime / dur, 0, 1);
  if (clip.ramp === 'none') return p * dur * clamp(clip.speed, MIN_SPEED, MAX_SPEED);
  const N = 48;
  let sum = 0;
  let prev = speedAt(0, clip.speed, clip.ramp);
  for (let i = 1; i <= N; i += 1) {
    const q = (i / N) * p;
    const s = speedAt(q, clip.speed, clip.ramp);
    sum += ((prev + s) / 2) * (p / N);
    prev = s;
  }
  return sum * dur;
}

export interface ClipSpan {
  clip: VideoClip;
  index: number;
  start: number;
  end: number;
}

export function clipSpans(clips: VideoClip[]): ClipSpan[] {
  let cursor = 0;
  return clips.map((clip, index) => {
    const start = round2(cursor);
    const end = round2(cursor + clip.duration);
    cursor += clip.duration;
    return { clip, index, start, end };
  });
}

export function totalDuration(project: Pick<EditorProject, 'clips' | 'audio' | 'texts' | 'stickers'>): number {
  let max = 0;
  for (const span of clipSpans(project.clips)) max = Math.max(max, span.end);
  for (const a of project.audio) max = Math.max(max, a.timelineStart + a.duration);
  for (const t of project.texts) max = Math.max(max, t.timelineStart + t.duration);
  for (const s of project.stickers) max = Math.max(max, s.timelineStart + s.duration);
  return round2(max);
}

/* ---------- Frame sizes ---------- */

export const ASPECTS: { id: EditorAspect; label: string; note: string }[] = [
  { id: '9:16', label: '9:16', note: 'Reels · TikTok · Shorts' },
  { id: '16:9', label: '16:9', note: 'YouTube · landscape' },
  { id: '1:1', label: '1:1', note: 'Square post' },
  { id: '4:5', label: '4:5', note: 'Instagram portrait' },
];

export function aspectRatio(aspect: EditorAspect): number {
  if (aspect === '16:9') return 16 / 9;
  if (aspect === '1:1') return 1;
  if (aspect === '4:5') return 4 / 5;
  return 9 / 16;
}

/** Preview canvas size (short side = 432 px, scaled to fit the layout). */
export function previewFrameSize(aspect: EditorAspect): { width: number; height: number } {
  const short = 432;
  const r = aspectRatio(aspect);
  if (r >= 1) return { width: Math.round(short * r), height: short };
  return { width: short, height: Math.round(short / r) };
}

export function exportFrameSize(aspect: EditorAspect, quality: 'hd' | 'full'): { width: number; height: number } {
  const short = quality === 'hd' ? 720 : 1080;
  const r = aspectRatio(aspect);
  if (r >= 1) return { width: Math.round(short * r), height: short };
  return { width: short, height: Math.round(short / r) };
}

/* ---------- Filters ---------- */

export interface FilterPreset {
  id: string;
  name: string;
  css: (k: number) => string;
  tint?: { color: string; alpha: number; mode: GlobalCompositeOperation };
}

export const FILTERS: FilterPreset[] = [
  { id: 'none', name: 'Original', css: () => 'none' },
  {
    id: 'gold-noir',
    name: 'Gold Noir',
    css: (k) => `contrast(${1 + 0.18 * k}) brightness(${1 - 0.04 * k}) saturate(${1 - 0.12 * k}) sepia(${0.14 * k})`,
    tint: { color: '#f0b552', alpha: 0.12, mode: 'soft-light' },
  },
  {
    id: 'warm-film',
    name: 'Warm Film',
    css: (k) => `contrast(${1 + 0.08 * k}) brightness(${1 + 0.03 * k}) saturate(${1 + 0.16 * k}) sepia(${0.3 * k})`,
    tint: { color: '#ff9d4d', alpha: 0.1, mode: 'soft-light' },
  },
  {
    id: 'cool-clean',
    name: 'Cool Clean',
    css: (k) => `contrast(${1 + 0.12 * k}) saturate(${1 + 0.04 * k}) hue-rotate(${-8 * k}deg)`,
    tint: { color: '#3d7bff', alpha: 0.1, mode: 'soft-light' },
  },
  {
    id: 'mono-luxe',
    name: 'Mono Luxe',
    css: (k) => `grayscale(1) contrast(${1 + 0.26 * k}) brightness(${1 - 0.02 * k})`,
  },
  {
    id: 'vivid',
    name: 'Vivid Pop',
    css: (k) => `saturate(${1 + 0.55 * k}) contrast(${1 + 0.14 * k}) brightness(${1 + 0.03 * k})`,
  },
  {
    id: 'teal-orange',
    name: 'Teal & Gold',
    css: (k) => `contrast(${1 + 0.14 * k}) saturate(${1 + 0.2 * k}) hue-rotate(${-6 * k}deg)`,
    tint: { color: '#0d7f86', alpha: 0.14, mode: 'soft-light' },
  },
  {
    id: 'vintage',
    name: 'Vintage',
    css: (k) => `sepia(${0.45 * k}) contrast(${1 - 0.08 * k}) brightness(${1 + 0.02 * k}) saturate(${1 - 0.2 * k})`,
    tint: { color: '#b98a4a', alpha: 0.12, mode: 'soft-light' },
  },
  {
    id: 'faded',
    name: 'Faded Matte',
    css: (k) => `contrast(${1 - 0.22 * k}) saturate(${1 - 0.24 * k}) brightness(${1 + 0.08 * k})`,
    tint: { color: '#d8c9b4', alpha: 0.12, mode: 'screen' },
  },
  {
    id: 'noir',
    name: 'High Noir',
    css: (k) => `grayscale(1) contrast(${1 + 0.55 * k}) brightness(${1 - 0.06 * k})`,
  },
  {
    id: 'dreamy',
    name: 'Dreamy',
    css: (k) => `brightness(${1 + 0.1 * k}) saturate(${1 - 0.08 * k}) contrast(${1 - 0.08 * k}) blur(${0.6 * k}px)`,
    tint: { color: '#ffd6e8', alpha: 0.12, mode: 'soft-light' },
  },
  {
    id: 'sunset',
    name: 'Sunset',
    css: (k) => `sepia(${0.3 * k}) saturate(${1 + 0.35 * k}) contrast(${1 + 0.08 * k}) hue-rotate(${-12 * k}deg)`,
    tint: { color: '#ff6a3d', alpha: 0.16, mode: 'soft-light' },
  },
  {
    id: 'arctic',
    name: 'Arctic',
    css: (k) => `saturate(${1 - 0.1 * k}) brightness(${1 + 0.05 * k}) contrast(${1 + 0.1 * k}) hue-rotate(${12 * k}deg)`,
    tint: { color: '#7fd4ff', alpha: 0.12, mode: 'soft-light' },
  },
  {
    id: 'emerald',
    name: 'Emerald',
    css: (k) => `saturate(${1 + 0.2 * k}) contrast(${1 + 0.1 * k}) hue-rotate(${18 * k}deg)`,
    tint: { color: '#16a36a', alpha: 0.12, mode: 'soft-light' },
  },
];

export function filterCss(id: string, k: number): string {
  const preset = FILTERS.find((f) => f.id === id) ?? FILTERS[0];
  return preset.css(clamp(k, 0, 1));
}

/* ---------- Motion (keyframe-like camera moves) ---------- */

export const MOTIONS: { id: MotionId; name: string; hint: string }[] = [
  { id: 'none', name: 'Static', hint: 'No camera move' },
  { id: 'push-in', name: 'Push in', hint: 'Slow zoom toward the subject' },
  { id: 'pull-out', name: 'Pull out', hint: 'Start tight, reveal the frame' },
  { id: 'zoom-in', name: 'Zoom in', hint: 'Hard zoom in' },
  { id: 'zoom-out', name: 'Zoom out', hint: 'Hard zoom out' },
  { id: 'pan-left', name: 'Pan left', hint: 'Glide across to the left' },
  { id: 'pan-right', name: 'Pan right', hint: 'Glide across to the right' },
  { id: 'pan-up', name: 'Pan up', hint: 'Tilt up the frame' },
  { id: 'pan-down', name: 'Pan down', hint: 'Tilt down the frame' },
  { id: 'shake', name: 'Shake', hint: 'Beat-style camera shake' },
  { id: 'orbit-left', name: 'Orbit left', hint: 'Swing around from the right' },
  { id: 'orbit-right', name: 'Orbit right', hint: 'Swing around from the left' },
  { id: 'whip-left', name: 'Whip left', hint: 'Fast pan with motion blur' },
  { id: 'whip-right', name: 'Whip right', hint: 'Fast pan with motion blur' },
  { id: 'handheld', name: 'Handheld', hint: 'Organic hand-held drift' },
  { id: 'dolly-zoom', name: 'Dolly zoom', hint: 'Vertigo push with lens twist' },
];

export const CAMERA_MOTION_FX = MOTIONS.filter((m) => m.id !== 'none');

/* ---------- Text presets ---------- */

export const FONTS: { id: string; name: string; family: string; weight: number }[] = [
  { id: 'Manrope', name: 'Manrope · modern', family: "'Manrope', 'Helvetica Neue', Arial, sans-serif", weight: 800 },
  { id: 'Cormorant', name: 'Cormorant · luxury serif', family: "'Cormorant Garamond', 'Palatino Linotype', Georgia, serif", weight: 600 },
  { id: 'Georgia', name: 'Georgia · editorial', family: "Georgia, 'Times New Roman', serif", weight: 700 },
  { id: 'Impact', name: 'Impact · bold block', family: "Impact, 'Arial Black', 'Manrope', sans-serif", weight: 800 },
  { id: 'Mono', name: 'Courier · typewriter', family: "'Courier New', 'Lucida Console', monospace", weight: 700 },
];

export function fontFamily(id: string): string {
  return (FONTS.find((f) => f.id === id) ?? FONTS[0]).family;
}

export const TEXT_COLORS = ['#ffffff', '#f0b552', '#0b0a09', '#ff5a5a', '#53d1ff', '#7dff8a', '#ff8ad8', '#ffe9c2'];

export interface TextStylePreset {
  id: string;
  name: string;
  values: Partial<TextClip>;
}

export const TEXT_PRESETS: TextStylePreset[] = [
  {
    id: 'title-gold',
    name: 'Gold title',
    values: { role: 'title', font: 'Cormorant', weight: 600, size: 0.115, color: '#f0b552', strokeColor: '#0b0a09', strokeWidth: 0, shadow: true, box: false, animation: 'fade', uppercase: false, y: 0.42 },
  },
  {
    id: 'title-white',
    name: 'Bold title',
    values: { role: 'title', font: 'Manrope', weight: 800, size: 0.1, color: '#ffffff', strokeColor: '#0b0a09', strokeWidth: 0.012, shadow: true, box: false, animation: 'pop', uppercase: true, y: 0.42 },
  },
  {
    id: 'title-serif',
    name: 'Editorial serif',
    values: { role: 'title', font: 'Georgia', weight: 700, size: 0.1, color: '#fbf3e4', strokeColor: '#0b0a09', strokeWidth: 0, shadow: true, box: false, animation: 'slide', uppercase: false, y: 0.45 },
  },
  {
    id: 'caption-bold',
    name: 'Bold caption',
    values: { role: 'caption', font: 'Manrope', weight: 800, size: 0.064, color: '#ffffff', strokeColor: '#0b0a09', strokeWidth: 0.012, shadow: true, box: false, animation: 'pop', uppercase: true, y: 0.82 },
  },
  {
    id: 'caption-pill',
    name: 'Pill caption',
    values: { role: 'caption', font: 'Manrope', weight: 700, size: 0.048, color: '#fbf7ef', strokeColor: '#0b0a09', strokeWidth: 0, shadow: false, box: true, boxColor: 'rgba(11,10,9,0.72)', animation: 'fade', uppercase: false, y: 0.84 },
  },
  {
    id: 'caption-editorial',
    name: 'Editorial caption',
    values: { role: 'caption', font: 'Cormorant', weight: 600, size: 0.062, color: '#fbf5e8', strokeColor: '#0b0a09', strokeWidth: 0, shadow: true, box: false, animation: 'fade', uppercase: true, y: 0.84 },
  },
  {
    id: 'caption-karaoke',
    name: 'Karaoke caption',
    values: { role: 'caption', font: 'Manrope', weight: 800, size: 0.064, color: '#ffffff', strokeColor: '#0b0a09', strokeWidth: 0.012, shadow: true, box: false, animation: 'karaoke', uppercase: true, y: 0.82 },
  },
  {
    id: 'neon',
    name: 'Neon pop',
    values: { role: 'title', font: 'Manrope', weight: 800, size: 0.085, color: '#53d1ff', strokeColor: '#043a52', strokeWidth: 0.01, shadow: true, box: false, animation: 'bounce', uppercase: true, y: 0.5 },
  },
  {
    id: 'gold-tag',
    name: 'Gold tag',
    values: { role: 'title', font: 'Manrope', weight: 700, size: 0.045, color: '#f0b552', strokeColor: '#0b0a09', strokeWidth: 0, shadow: false, box: true, boxColor: 'rgba(11,10,9,0.66)', animation: 'slide', uppercase: true, y: 0.1 },
  },
];

export const TEXT_ANIMATIONS: { id: string; name: string }[] = [
  { id: 'none', name: 'None' },
  { id: 'fade', name: 'Fade' },
  { id: 'pop', name: 'Pop' },
  { id: 'slide', name: 'Slide' },
  { id: 'typewriter', name: 'Typewriter' },
  { id: 'karaoke', name: 'Karaoke' },
  { id: 'bounce', name: 'Bounce' },
  { id: 'blur', name: 'Blur in' },
];

export function applyTextPreset(base: TextClip, presetId: string): TextClip {
  const preset = TEXT_PRESETS.find((p) => p.id === presetId);
  if (!preset) return base;
  return { ...base, ...preset.values, preset: preset.id };
}

export function newTextClip(role: 'title' | 'caption', text: string, start: number, duration: number): TextClip {
  const base: TextClip = {
    id: `t_${Math.random().toString(36).slice(2, 10)}`,
    text,
    role,
    timelineStart: round2(Math.max(0, start)),
    duration,
    x: 0.5,
    y: role === 'caption' ? 0.82 : 0.42,
    preset: role === 'caption' ? 'caption-bold' : 'title-gold',
    font: 'Manrope',
    weight: 800,
    size: 0.08,
    color: '#ffffff',
    strokeColor: '#0b0a09',
    strokeWidth: 0.01,
    shadow: true,
    box: false,
    boxColor: 'rgba(11,10,9,0.72)',
    animation: 'fade',
    uppercase: false,
  };
  return applyTextPreset(base, base.preset);
}

/* ---------- Stickers ---------- */

export interface ShapeDef {
  id: string;
  name: string;
  /** SVG path in a 24×24 box. */
  path?: string;
  /** Text sticker instead of a path. */
  text?: string;
  stroke?: boolean;
}

export const SHAPES: ShapeDef[] = [
  { id: 'star', name: 'Star', path: 'M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8L12 2z' },
  { id: 'sparkle', name: 'Sparkle', path: 'M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2L12 2z' },
  { id: 'burst', name: 'Burst', path: 'M12 1.5l2.4 5.4 5.7-1.7-1.7 5.7L23.8 12l-5.4 2.4 1.7 5.7-5.7-1.7L12 23.8l-2.4-5.4-5.7 1.7 1.7-5.7L.2 12l5.4-2.4-1.7-5.7 5.7 1.7L12 1.5z' },
  { id: 'heart', name: 'Heart', path: 'M12 21s-8.5-5.2-8.5-11A4.9 4.9 0 0112 6.8 4.9 4.9 0 0120.5 10c0 5.8-8.5 11-8.5 11z' },
  { id: 'circle', name: 'Circle', path: 'M12 2a10 10 0 100 20 10 10 0 000-20z' },
  { id: 'ring', name: 'Ring', path: 'M12 2a10 10 0 100 20 10 10 0 000-20zm0 3.5a6.5 6.5 0 110 13 6.5 6.5 0 010-13z', stroke: true },
  { id: 'square', name: 'Square', path: 'M3 3h18v18H3z' },
  { id: 'triangle', name: 'Triangle', path: 'M12 2l10.5 19h-21L12 2z' },
  { id: 'diamond', name: 'Diamond', path: 'M12 1.5L22.5 12 12 22.5 1.5 12 12 1.5z' },
  { id: 'arrow', name: 'Arrow', path: 'M2 9h11V3l9 9-9 9v-6H2z' },
  { id: 'arrow-up', name: 'Arrow up', path: 'M12 2l9 9h-6v11H9V11H3l9-9z' },
  { id: 'underline', name: 'Brush line', path: 'M2 12c4-4 7 3 11-1s6 1 9-2v5c-3 3-6 0-9 2s-7-2-11 2v-6z' },
  { id: 'frame', name: 'Frame', path: 'M2 2h20v20H2zm3 3v14h14V5z', stroke: true },
  { id: 'crown', name: 'Crown', path: 'M2 8l4.5 4L12 4l5.5 8L22 8l-2 11H4L2 8z' },
  { id: 'play', name: 'Play', path: 'M6 4l14 8-14 8V4z' },
  { id: 'check', name: 'Check', path: 'M3.5 12.5l5.5 5.5L20.5 6.5l-2.4-2.4-9.1 9.1-3.1-3.1-2.4 2.4z' },
  { id: 'bolt', name: 'Lightning', path: 'M13 2L4 14h6l-1 8 9-12h-6l1-8z' },
  { id: 'plus', name: 'Plus', path: 'M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7V3z' },
  { id: 'quote', name: 'Quote', path: 'M3 5h7v8c0 4-2 6-5 6v-3c1.2 0 2-.8 2-2H3V5zm11 0h7v8c0 4-2 6-5 6v-3c1.2 0 2-.8 2-2h-4V5z' },
  { id: 'badge-new', name: 'NEW badge', text: 'NEW' },
  { id: 'badge-hot', name: 'HOT badge', text: 'HOT' },
  { id: 'badge-gold', name: 'GOLD badge', text: 'GOLD' },
  { id: 'badge-vip', name: 'VIP badge', text: 'VIP' },
  { id: 'badge-sale', name: 'SALE badge', text: 'SALE' },
];

export const EMOJIS = ['✨', '🔥', '❤️', '⭐', '🎬', '🎥', '💫', '👑', '📍', '🎵', '💎', '🙌', '😍', '😂', '👍', '💯', '🚀', '🌙', '☀️', '💥', '🥂', '🎉', '📸', '🦁'];

/* ---------- Transitions ---------- */

export interface TransitionDef {
  id: string;
  name: string;
  group: string;
}

export const TRANSITIONS: TransitionDef[] = [
  { id: 'fade', name: 'Fade', group: 'Basic' },
  { id: 'dissolve', name: 'Cross dissolve', group: 'Basic' },
  { id: 'dip-black', name: 'Dip to black', group: 'Basic' },
  { id: 'dip-white', name: 'Dip to white', group: 'Basic' },
  { id: 'flash', name: 'Flash', group: 'Light' },
  { id: 'light-leak', name: 'Light leak', group: 'Light' },
  { id: 'film-burn', name: 'Film burn', group: 'Light' },
  { id: 'sepia-fade', name: 'Sepia fade', group: 'Basic' },
  { id: 'slide-left', name: 'Slide left', group: 'Slide' },
  { id: 'slide-right', name: 'Slide right', group: 'Slide' },
  { id: 'slide-up', name: 'Slide up', group: 'Slide' },
  { id: 'slide-down', name: 'Slide down', group: 'Slide' },
  { id: 'push-left', name: 'Push left', group: 'Slide' },
  { id: 'push-right', name: 'Push right', group: 'Slide' },
  { id: 'push-up', name: 'Push up', group: 'Slide' },
  { id: 'push-down', name: 'Push down', group: 'Slide' },
  { id: 'wipe-left', name: 'Wipe left', group: 'Wipe' },
  { id: 'wipe-right', name: 'Wipe right', group: 'Wipe' },
  { id: 'wipe-up', name: 'Wipe up', group: 'Wipe' },
  { id: 'wipe-down', name: 'Wipe down', group: 'Wipe' },
  { id: 'wipe-diagonal', name: 'Diagonal wipe', group: 'Wipe' },
  { id: 'wipe-soft', name: 'Soft wipe', group: 'Wipe' },
  { id: 'luminance-wipe', name: 'Luminance wipe', group: 'Wipe' },
  { id: 'clock-wipe', name: 'Clock wipe', group: 'Wipe' },
  { id: 'circle-open', name: 'Circle open', group: 'Shape' },
  { id: 'circle-close', name: 'Circle close', group: 'Shape' },
  { id: 'diamond-open', name: 'Diamond open', group: 'Shape' },
  { id: 'split-bars', name: 'Split bars', group: 'Shape' },
  { id: 'blinds', name: 'Blinds', group: 'Shape' },
  { id: 'shutter', name: 'Shutter', group: 'Shape' },
  { id: 'mirror', name: 'Mirror', group: 'Shape' },
  { id: 'prism', name: 'Prism', group: 'Shape' },
  { id: 'zoom-in', name: 'Zoom in', group: 'Zoom' },
  { id: 'zoom-out', name: 'Zoom out', group: 'Zoom' },
  { id: 'zoom-blur', name: 'Zoom blur', group: 'Zoom' },
  { id: 'zoom-rotate', name: 'Zoom rotate', group: 'Zoom' },
  { id: 'spin', name: 'Spin', group: 'Zoom' },
  { id: 'spin-blur', name: 'Spin blur', group: 'Zoom' },
  { id: 'whip-left', name: 'Whip pan left', group: 'Motion' },
  { id: 'whip-right', name: 'Whip pan right', group: 'Motion' },
  { id: 'whip-up', name: 'Whip pan up', group: 'Motion' },
  { id: 'whip-down', name: 'Whip pan down', group: 'Motion' },
  { id: 'shake', name: 'Shake', group: 'Motion' },
  { id: 'swing', name: 'Swing', group: 'Motion' },
  { id: 'bounce', name: 'Bounce', group: 'Motion' },
  { id: 'flip-3d-h', name: '3D flip', group: '3D' },
  { id: 'flip-3d-v', name: '3D flip vertical', group: '3D' },
  { id: 'fold-h', name: 'Fold', group: '3D' },
  { id: 'fold-v', name: 'Fold vertical', group: '3D' },
  { id: 'page-peel', name: 'Page peel', group: '3D' },
  { id: 'glitch', name: 'Glitch', group: 'FX' },
  { id: 'rgb-split', name: 'RGB split', group: 'FX' },
  { id: 'mosaic', name: 'Mosaic', group: 'FX' },
  { id: 'ripple', name: 'Ripple', group: 'FX' },
  { id: 'invert', name: 'Invert', group: 'FX' },
  { id: 'saturation-dip', name: 'Saturation dip', group: 'FX' },
  { id: 'blur-dissolve', name: 'Blur dissolve', group: 'FX' },
];

export function transitionName(id: string): string {
  return TRANSITIONS.find((t) => t.id === id)?.name ?? id;
}

/* ---------- Transition sounds (all made in the browser) ---------- */

export interface SoundDef {
  id: string;
  name: string;
  group: string;
  /** Target length in seconds. */
  length: number;
}

export const SOUNDS: SoundDef[] = [
  { id: 'whoosh', name: 'Whoosh', group: 'Whoosh', length: 0.7 },
  { id: 'whoosh-soft', name: 'Soft whoosh', group: 'Whoosh', length: 0.8 },
  { id: 'whoosh-deep', name: 'Deep whoosh', group: 'Whoosh', length: 0.9 },
  { id: 'swoosh', name: 'Swoosh', group: 'Whoosh', length: 0.5 },
  { id: 'swish', name: 'Swish', group: 'Whoosh', length: 0.35 },
  { id: 'swish-fast', name: 'Fast swish', group: 'Whoosh', length: 0.22 },
  { id: 'air-sweep', name: 'Air sweep', group: 'Whoosh', length: 0.9 },
  { id: 'fire-whoosh', name: 'Fire whoosh', group: 'Whoosh', length: 0.9 },
  { id: 'riser', name: 'Riser', group: 'Riser', length: 1.2 },
  { id: 'riser-long', name: 'Long riser', group: 'Riser', length: 2.0 },
  { id: 'riser-tone', name: 'Tone riser', group: 'Riser', length: 1.2 },
  { id: 'swell', name: 'Swell', group: 'Riser', length: 1.4 },
  { id: 'reverse-cymbal', name: 'Reverse cymbal', group: 'Riser', length: 1.2 },
  { id: 'downlifter', name: 'Downlifter', group: 'Riser', length: 0.9 },
  { id: 'drop', name: 'Drop', group: 'Impact', length: 1.0 },
  { id: 'impact', name: 'Impact', group: 'Impact', length: 0.9 },
  { id: 'impact-soft', name: 'Soft impact', group: 'Impact', length: 0.8 },
  { id: 'boom', name: 'Boom', group: 'Impact', length: 1.2 },
  { id: 'sub-hit', name: 'Sub hit', group: 'Impact', length: 0.8 },
  { id: 'punch', name: 'Punch', group: 'Impact', length: 0.3 },
  { id: 'thump', name: 'Thump', group: 'Impact', length: 0.35 },
  { id: 'kick', name: 'Kick', group: 'Impact', length: 0.4 },
  { id: 'explosion', name: 'Explosion', group: 'Impact', length: 1.2 },
  { id: 'pop', name: 'Pop', group: 'Pop', length: 0.15 },
  { id: 'pop-high', name: 'High pop', group: 'Pop', length: 0.12 },
  { id: 'bubble', name: 'Bubble', group: 'Pop', length: 0.25 },
  { id: 'water-drop', name: 'Water drop', group: 'Pop', length: 0.25 },
  { id: 'click', name: 'Click', group: 'UI', length: 0.08 },
  { id: 'tick', name: 'Tick', group: 'UI', length: 0.06 },
  { id: 'blip', name: 'Blip', group: 'UI', length: 0.12 },
  { id: 'blink', name: 'Blink', group: 'UI', length: 0.1 },
  { id: 'switch', name: 'Switch', group: 'UI', length: 0.12 },
  { id: 'camera-shutter', name: 'Camera shutter', group: 'UI', length: 0.25 },
  { id: 'coin', name: 'Coin', group: 'UI', length: 0.4 },
  { id: 'shutter-mech', name: 'Shutter door', group: 'UI', length: 0.35 },
  { id: 'tape-stop', name: 'Tape stop', group: 'Tape', length: 0.7 },
  { id: 'tape-start', name: 'Tape start', group: 'Tape', length: 0.5 },
  { id: 'vinyl-stop', name: 'Vinyl stop', group: 'Tape', length: 0.8 },
  { id: 'glitch', name: 'Glitch', group: 'Glitch', length: 0.35 },
  { id: 'glitch-short', name: 'Short glitch', group: 'Glitch', length: 0.18 },
  { id: 'zap', name: 'Zap', group: 'Glitch', length: 0.25 },
  { id: 'radio-static', name: 'Radio static', group: 'Glitch', length: 0.5 },
  { id: 'shatter', name: 'Shatter', group: 'Glitch', length: 0.6 },
  { id: 'sparkle', name: 'Sparkle', group: 'Magical', length: 0.8 },
  { id: 'sparkle-long', name: 'Long sparkle', group: 'Magical', length: 1.4 },
  { id: 'chime', name: 'Chime', group: 'Magical', length: 1.0 },
  { id: 'chime-gold', name: 'Gold chime', group: 'Magical', length: 1.2 },
  { id: 'bell', name: 'Bell', group: 'Magical', length: 1.2 },
  { id: 'triangle-ding', name: 'Triangle ding', group: 'Magical', length: 1.0 },
  { id: 'gong', name: 'Gong', group: 'Magical', length: 1.8 },
  { id: 'laser', name: 'Laser', group: 'Sci-fi', length: 0.4 },
  { id: 'laser-long', name: 'Long laser', group: 'Sci-fi', length: 0.8 },
  { id: 'zoom-in', name: 'Zoom in tone', group: 'Sci-fi', length: 0.5 },
  { id: 'zoom-out', name: 'Zoom out tone', group: 'Sci-fi', length: 0.5 },
  { id: 'whip-crack', name: 'Whip crack', group: 'Motion', length: 0.4 },
  { id: 'flutter', name: 'Flutter', group: 'Motion', length: 0.5 },
  { id: 'heartbeat', name: 'Heartbeat', group: 'Motion', length: 0.9 },
  { id: 'snare-roll', name: 'Snare roll', group: 'Motion', length: 0.6 },
  { id: 'cymbal', name: 'Cymbal', group: 'Motion', length: 1.0 },
  { id: 'crash', name: 'Crash', group: 'Motion', length: 1.0 },
];

export function soundName(id: string): string {
  return SOUNDS.find((s) => s.id === id)?.name ?? id;
}

export function soundLength(id: string): number {
  return SOUNDS.find((s) => s.id === id)?.length ?? 0.6;
}
