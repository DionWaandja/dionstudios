import type { MusicId } from '../types';

export type EditorAspect = '9:16' | '16:9' | '1:1' | '4:5';

export interface MediaAsset {
  id: string;
  name: string;
  kind: 'video' | 'image';
  mime: string;
  url: string;
  /** Source duration in seconds (0 for photos). */
  duration: number;
  width: number;
  height: number;
  size: number;
  hasAudio?: boolean;
}

export interface Adjust {
  /** -100..100 */
  brightness: number;
  contrast: number;
  saturation: number;
  /** -100 (cool) .. 100 (warm) */
  temperature: number;
  /** 0..100 */
  vignette: number;
  grain: number;
}

export type MotionId =
  | 'none'
  | 'push-in'
  | 'pull-out'
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'pan-up'
  | 'pan-down'
  | 'shake'
  | 'orbit-left'
  | 'orbit-right'
  | 'whip-left'
  | 'whip-right'
  | 'handheld'
  | 'dolly-zoom';

export type RampId = 'none' | 'in' | 'out' | 'mid';
export type BgEffect = 'none' | 'blur' | 'remove';

export interface TransitionSetting {
  type: string;
  duration: number;
  sound: string;
  soundVolume: number;
}

export interface VideoClip {
  id: string;
  kind: 'video' | 'image' | 'freeze';
  mediaId: string;
  name: string;
  /** Trim in-point in source seconds. For freeze clips this is the frozen frame time. */
  sourceStart: number;
  /** Trimmed source length in source seconds (video). 0 for images/freeze. */
  sourceDuration: number;
  /** Timeline length in seconds. */
  duration: number;
  speed: number;
  ramp: RampId;
  /** Frame blending for smooth slow motion. */
  interpolate: boolean;
  pitch: 'follow' | 'keep';
  reverse: boolean;
  motion: MotionId;
  motionStrength: number;
  fit: 'fill' | 'fit';
  /** Degrees. */
  rotate: number;
  flipH: boolean;
  flipV: boolean;
  /** Normalised crop in the source frame: 0..1. */
  crop: { x: number; y: number; w: number; h: number };
  filter: string;
  filterStrength: number;
  adjust: Adjust;
  bgEffect: BgEffect;
  muted: boolean;
  volume: number;
  /** Transition into the NEXT clip on this cut. */
  transitionOut: TransitionSetting | null;
}

export interface AudioAsset {
  id: string;
  name: string;
  url: string;
  duration: number;
  waveform: number[];
}

export interface AudioClip {
  id: string;
  source: 'upload' | 'music' | 'sfx';
  assetId?: string;
  musicStyle?: MusicId;
  soundId?: string;
  name: string;
  timelineStart: number;
  sourceStart: number;
  duration: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  waveform: number[];
  /** Set when this clip is the sound of a transition on a cut. */
  linkedCutClipId?: string;
}

export interface TextClip {
  id: string;
  text: string;
  role: 'title' | 'caption';
  timelineStart: number;
  duration: number;
  /** Normalised centre position. */
  x: number;
  y: number;
  preset: string;
  font: string;
  weight: number;
  /** Relative to the short side of the frame. */
  size: number;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  shadow: boolean;
  box: boolean;
  boxColor: string;
  animation: string;
  uppercase: boolean;
}

export interface StickerClip {
  id: string;
  kind: 'shape' | 'emoji';
  value: string;
  timelineStart: number;
  duration: number;
  x: number;
  y: number;
  size: number;
  rotation: number;
  color: string;
  opacity: number;
}

export interface EditorProject {
  aspect: EditorAspect;
  background: string;
  watermark: boolean;
  clips: VideoClip[];
  audio: AudioClip[];
  texts: TextClip[];
  stickers: StickerClip[];
}

export type SelectedItem =
  | { type: 'clip'; id: string }
  | { type: 'audio'; id: string }
  | { type: 'text'; id: string }
  | { type: 'sticker'; id: string }
  | { type: 'cut'; clipId: string }
  | null;

export type ToolId =
  | 'media'
  | 'audio'
  | 'text'
  | 'stickers'
  | 'effects'
  | 'transitions'
  | 'filters'
  | 'speed'
  | 'adjust'
  | 'canvas'
  | 'ai';

export function defaultAdjust(): Adjust {
  return { brightness: 0, contrast: 0, saturation: 0, temperature: 0, vignette: 0, grain: 0 };
}

export function defaultProject(): EditorProject {
  return {
    aspect: '9:16',
    background: '#0b0a09',
    watermark: false,
    clips: [],
    audio: [],
    texts: [],
    stickers: [],
  };
}
