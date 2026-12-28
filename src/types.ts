export type Aspect = '9:16' | '1:1' | '16:9';

export type MediaKind = 'video' | 'image';

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  mime: string;
  url: string;
  duration: number;
  width: number;
  height: number;
  size: number;
  poster?: string;
}

export type CameraMove =
  | 'none'
  | 'push-in'
  | 'pull-out'
  | 'orbit-left'
  | 'orbit-right'
  | 'whip-left'
  | 'whip-right'
  | 'handheld'
  | 'dolly-zoom';

export type LookId = 'gold-noir' | 'warm-film' | 'cool-clean' | 'mono-luxe' | 'none';

export type MusicId = 'none' | 'gold-rise' | 'midnight-pulse' | 'afro-groove' | 'soft-focus';

export type CaptionStyle = 'bold' | 'editorial' | 'minimal';

export interface EditScene {
  id: string;
  mediaId: string;
  start: number;
  end: number;
  motion: CameraMove;
  motionStrength: number;
  sourceStart: number;
}

export interface CaptionCue {
  id: string;
  start: number;
  end: number;
  text: string;
}

export type OverlayPosition = 'center' | 'top' | 'lower';
export type OverlayStyle = 'title' | 'bold' | 'tag';

export interface TextOverlay {
  id: string;
  text: string;
  start: number;
  end: number;
  position: OverlayPosition;
  style: OverlayStyle;
}

export interface EditPlan {
  version: 1;
  title: string;
  goal: string;
  aspect: Aspect;
  scenes: EditScene[];
  captions: CaptionCue[];
  captionsDraft: boolean;
  overlays: TextOverlay[];
  music: MusicId;
  musicVolume: number;
  look: LookId;
  lookIntensity: number;
  beatCuts: boolean;
  bpm: number;
  captionStyle: CaptionStyle;
  watermark: boolean;
  motionStrength: number;
}

/* ---------- Content agent ---------- */

export type Tone = 'luxury' | 'bold' | 'friendly' | 'cinematic' | 'educational';
export type ContentGoal = 'awareness' | 'engagement' | 'sales';

export interface ContentInput {
  idea: string;
  audience: string;
  tone: Tone;
  goal: ContentGoal;
  cta: string;
  videoName?: string;
}

export interface ScriptBeat {
  time: string;
  voiceover: string;
  shot: string;
}

export interface PostingSlot {
  day: string;
  time: string;
  format: string;
  note: string;
}

export interface ContentPack {
  id: string;
  title: string;
  idea: string;
  generator: 'builtin' | 'llm';
  generatorLabel: string;
  model?: string;
  hooks: string[];
  script: ScriptBeat[];
  captions: {
    tiktok: string;
    instagram: string;
    youtube: string;
  };
  hashtags: string[];
  postingPlan: PostingSlot[];
  thumbnail: {
    headline: string;
    kicker: string;
    style: 'gold-noir' | 'bold-block' | 'editorial';
    cta: string;
    sourcePoster?: string;
  };
  createdAt: string;
}

/* ---------- Text-to-video ---------- */

export type T2VVisual = 'gold-noir' | 'midnight' | 'ivory' | 'ember';
export type T2VSceneKind = 'kinetic' | 'motion' | 'photo' | 'end';

export interface T2VScene {
  id: string;
  kind: T2VSceneKind;
  start: number;
  end: number;
  text: string;
  visual: T2VVisual;
  variant: number;
  mediaId?: string;
  motion: CameraMove;
}

export interface T2VPlan {
  title: string;
  aspect: Aspect;
  scenes: T2VScene[];
  music: MusicId;
  musicVolume: number;
  bpm: number;
  watermark: boolean;
}

/* ---------- Export ---------- */

export interface ExportProgress {
  phase: 'render' | 'audio' | 'mux' | 'fallback';
  frame: number;
  totalFrames: number;
  ratio: number;
  message: string;
}

export interface ExportResult {
  blob: Blob;
  container: 'mp4' | 'webm';
  mime: string;
  hasAudio: boolean;
  width: number;
  height: number;
  fps: number;
  duration: number;
  filename: string;
  note?: string;
}

export type ExportQuality = 'hd' | 'full';

/* ---------- Settings ---------- */

export interface AppSettings {
  llm: {
    apiKey: string;
    endpoint: string;
    model: string;
  };
  videoModels: {
    runway: string;
    luma: string;
    kling: string;
  };
}
