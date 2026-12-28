import type {
  Aspect,
  CameraMove,
  CaptionCue,
  CaptionStyle,
  EditPlan,
  EditScene,
  LookId,
  MediaItem,
  MusicId,
  TextOverlay,
} from '../types';
import { clamp, round2, titleCase, uid } from './utils';

export const MUSIC_META: Record<MusicId, { name: string; bpm: number; note: string }> = {
  none: { name: 'No music', bpm: 120, note: 'Silent video track' },
  'gold-rise': { name: 'Gold Rise', bpm: 100, note: 'Cinematic pads · soft pulse' },
  'midnight-pulse': { name: 'Midnight Pulse', bpm: 120, note: 'Four-on-the-floor · beat ready' },
  'afro-groove': { name: 'Afro Groove', bpm: 112, note: 'Syncopated drums · marimba' },
  'soft-focus': { name: 'Soft Focus', bpm: 84, note: 'Ambient keys · no drums' },
};

export const CAMERA_META: { id: CameraMove; name: string; hint: string }[] = [
  { id: 'none', name: 'Static', hint: 'No camera move' },
  { id: 'push-in', name: 'Push in', hint: 'Slow zoom toward the subject' },
  { id: 'pull-out', name: 'Pull out', hint: 'Start tight, reveal the frame' },
  { id: 'orbit-left', name: 'Orbit left', hint: 'Swing around from the right' },
  { id: 'orbit-right', name: 'Orbit right', hint: 'Swing around from the left' },
  { id: 'whip-left', name: 'Whip pan left', hint: 'Fast pan with motion blur' },
  { id: 'whip-right', name: 'Whip pan right', hint: 'Fast pan with motion blur' },
  { id: 'handheld', name: 'Handheld', hint: 'Organic hand-held drift' },
  { id: 'dolly-zoom', name: 'Dolly zoom', hint: 'Vertigo push with lens twist' },
];

export const LOOK_META: Record<LookId, { name: string; note: string }> = {
  'gold-noir': { name: 'Gold Noir', note: 'Warm blacks, golden highlights' },
  'warm-film': { name: 'Warm Film', note: 'Soft sepia, sun-baked colour' },
  'cool-clean': { name: 'Cool Clean', note: 'Crisp contrast, cool shadows' },
  'mono-luxe': { name: 'Mono Luxe', note: 'High-contrast black and white' },
  none: { name: 'Natural', note: 'No colour look' },
};

export const CAPTION_STYLE_META: Record<CaptionStyle, string> = {
  bold: 'Bold Impact',
  editorial: 'Editorial Serif',
  minimal: 'Minimal Caps',
};

export function planDuration(plan: Pick<EditPlan, 'scenes'>): number {
  if (!plan.scenes.length) return 0;
  return plan.scenes[plan.scenes.length - 1].end;
}

export function reflowScenes(scenes: EditScene[]): EditScene[] {
  let cursor = 0;
  return scenes.map((scene) => {
    const duration = Math.max(0.3, scene.end - scene.start);
    const start = round2(cursor);
    const end = round2(cursor + duration);
    cursor += duration;
    return { ...scene, start, end };
  });
}

function clampCues(captions: CaptionCue[], overlays: TextOverlay[], duration: number): { captions: CaptionCue[]; overlays: TextOverlay[] } {
  const maxEnd = Math.max(0.4, duration);
  return {
    captions: captions
      .filter((c) => c.text.trim().length > 0 && c.start < maxEnd - 0.05)
      .map((c) => ({ ...c, start: clamp(c.start, 0, maxEnd), end: clamp(Math.max(c.end, c.start + 0.4), c.start + 0.4, maxEnd) })),
    overlays: overlays
      .filter((o) => o.text.trim().length > 0 && o.start < maxEnd - 0.05)
      .map((o) => ({ ...o, start: clamp(o.start, 0, maxEnd), end: clamp(Math.max(o.end, o.start + 0.5), o.start + 0.5, maxEnd) })),
  };
}

/* ---------- Goal parsing ---------- */

function parseAspect(text: string): Aspect {
  if (/16\s*[:x]\s*9|landscape|youtube|wide|horizontal/.test(text)) return '16:9';
  if (/1\s*[:x]\s*1|square/.test(text)) return '1:1';
  if (/9\s*[:x]\s*16|vertical|reel|tiktok|tik tok|story|portrait/.test(text)) return '9:16';
  return '9:16';
}

function parseDuration(text: string): number | null {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  return clamp(n, 4, 180);
}

function parseLook(text: string): { look: LookId; intensity: number } {
  let look: LookId = 'gold-noir';
  if (/no filter|no colour grade|no color grade|natural look|natural colour|natural color|ungraded|^none\b/.test(text)) look = 'none';
  else if (/mono|black and white|black & white|b&w|noir monochrome/.test(text)) look = 'mono-luxe';
  else if (/warm film|warm look|warm tone|film look|sepia|sunset look/.test(text)) look = 'warm-film';
  else if (/cool clean|cool look|cool tone|blue look|crisp look/.test(text)) look = 'cool-clean';
  else if (/gold noir|gold look|golden look|dark and gold|luxury|cinematic|noir|rich blacks/.test(text)) look = 'gold-noir';
  const intensity = /subtle|light grade|gentle/.test(text) ? 0.55 : /strong|heavy|dramatic|bold look/.test(text) ? 1 : 0.8;
  return { look, intensity };
}

function parseCamera(text: string): CameraMove | null {
  if (/dolly\s*zoom|vertigo/.test(text)) return 'dolly-zoom';
  if (/orbit\s*(to the )?left|orbit left/.test(text)) return 'orbit-left';
  if (/orbit\s*(to the )?right|orbit right|orbit/.test(text)) return 'orbit-right';
  if (/whip\s*(pan\s*)?left/.test(text)) return 'whip-left';
  if (/whip\s*(pan\s*)?right|whip pan|whip/.test(text)) return 'whip-right';
  if (/handheld|hand-held/.test(text)) return 'handheld';
  if (/pull\s*out|pull\s*back|zoom out/.test(text)) return 'pull-out';
  if (/push\s*in|zoom in|slow zoom/.test(text)) return 'push-in';
  if (/static|still camera|no camera move/.test(text)) return 'none';
  return null;
}

function parseMusic(text: string, beatCuts: boolean): MusicId {
  if (/no music|without music|silent|no audio|no sound/.test(text)) return 'none';
  if (/midnight pulse|punchy|high energy|dance|house/.test(text)) return 'midnight-pulse';
  if (/afro|amapiano|groove|marimba/.test(text)) return 'afro-groove';
  if (/soft focus|ambient|calm|soft music|piano|quiet/.test(text)) return 'soft-focus';
  if (/gold rise|cinematic|epic|luxur|orchestral/.test(text)) return 'gold-rise';
  return beatCuts ? 'midnight-pulse' : 'gold-rise';
}

const TOPIC_NOISE = new RegExp(
  '\\b(' +
    [
      'make', 'create', 'edit', 'cut', 'build', 'turn', 'give', 'me', 'my', 'our', 'a', 'an', 'the', 'this', 'that',
      'into', 'to', 'for', 'with', 'and', 'of', 'in', 'on', 'at', 'from', 'by', 'using', 'use', 'please', 'can', 'you',
      'reel', 'reels', 'video', 'videos', 'clip', 'clips', 'short', 'shorts', 'film', 'edit', 'cut', 'montage',
      'tiktok', 'instagram', 'insta', 'youtube', 'story', 'post', 'social', 'media',
      'vertical', 'square', 'landscape', 'horizontal', 'portrait', 'wide',
      'big', 'bold', 'huge', 'large', 'caption', 'captions', 'subtitle', 'subtitles', 'text', 'words',
      'beat', 'beats', 'beatcut', 'beatcuts', 'sync', 'synced', 'cut', 'cuts', 'on', 'the', 'to',
      'music', 'song', 'track', 'audio', 'sound', 'soundtrack', 'background',
      'style', 'look', 'vibe', 'mood', 'colour', 'color', 'grade', 'filter', 'tone', 'feel',
      'cinematic', 'luxury', 'luxurious', 'dark', 'moody', 'clean', 'punchy', 'energetic', 'fast', 'fast-paced', 'quick',
      'camera', 'move', 'moves', 'motion', 'push', 'pull', 'orbit', 'whip', 'pan', 'handheld', 'dolly', 'zoom', 'in', 'out',
      'seconds', 'second', 'sec', 'secs', 's', 'video', 'final', 'ready', 'for', 'socials',
      'add', 'plus', 'overlay', 'overlays', 'title', 'titles', 'transition', 'transitions', 'fade', 'fades',
    ].join('|') +
    ')\\b',
  'gi'
);

function cleanPhrases(text: string): string {
  return text
    .replace(/\b\d+(?:\.\d+)?\s*(?:seconds?|secs?|s)\b/gi, ' ')
    .replace(/\b\d+\s*[:x]\s*\d+\b/gi, ' ')
    .replace(/\b(gold|warm|cool|natural|film|vintage|mono|black and white)\s+(look|tone|grade|filter|colour|color)\b/gi, ' ')
    .replace(/\b(no|without)\s+(music|audio|sound|filter|captions|colour grade|color grade)\b/gi, ' ');
}

function topicFromGoal(goal: string): string {
  let text = cleanPhrases(goal.toLowerCase());
  text = text.replace(/[^a-z0-9\s'-]/g, ' ');
  text = text.replace(TOPIC_NOISE, ' ');
  const words = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w.length > 0 && !/^\d+$/.test(w));
  return words.slice(0, 7).join(' ').trim();
}

function topicFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_.]+/g, ' ');
  if (/^(img|vid|video|photo|image|dsc|mov|clip|final|export|untitled|screen ?record(ing)?)[\s\d-]*$/i.test(base.trim())) return '';
  const cleaned = base
    .replace(/\b(1080p|720p|4k|hd|uhd|final|export|copy|edit|raw|draft|mp4|mov)\b/gi, ' ')
    .replace(/\b\d{3,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 3) return '';
  return cleaned.split(' ').slice(0, 5).join(' ');
}

const DRAFT_CAPTIONS = [
  'SET THE MOOD',
  'CUT ON THE BEAT',
  'HOLD THE GOLD',
  'SAVE THIS FOR LATER',
  'MADE IN SWAKOPMUND',
];

function scriptLines(script: string): string[] {
  return script
    .split(/\r?\n|[;]+/)
    .map((line) => line.replace(/^[\s\-–—*•\d.)]+/, '').trim())
    .filter(Boolean)
    .slice(0, 12);
}

function makeCaptionCues(
  lines: string[],
  duration: number,
  sceneCount: number,
  topic: string,
  draft: boolean
): CaptionCue[] {
  let texts = lines;
  if (!texts.length && draft) {
    const first = topic && topic !== 'THE GOLD CUT' ? topic.toUpperCase() : DRAFT_CAPTIONS[0];
    const rest = DRAFT_CAPTIONS.filter((line) => line !== first);
    texts = [first, ...rest].slice(0, Math.max(1, Math.min(sceneCount, 4)));
  }
  if (!texts.length) return [];
  const startPad = 0.25;
  const endPad = 0.25;
  const usable = Math.max(0.8, duration - startPad - endPad);
  const weights = texts.map((t) => clamp(t.split(/\s+/).length * 0.42, 1.4, 5));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let cursor = startPad;
  return texts.map((text, i) => {
    const span = (usable * weights[i]) / totalWeight;
    const start = round2(cursor);
    const end = round2(i === texts.length - 1 ? duration - endPad : cursor + span - 0.04);
    cursor += span;
    return { id: uid('cap'), text, start, end: Math.max(end, start + 0.5) };
  });
}

function defaultMove(media: MediaItem, index: number): CameraMove {
  const videoCycle: CameraMove[] = ['push-in', 'orbit-left', 'handheld', 'push-in', 'pull-out', 'orbit-right'];
  const photoCycle: CameraMove[] = ['push-in', 'pull-out', 'orbit-left', 'dolly-zoom', 'handheld', 'orbit-right'];
  const cycle = media.kind === 'image' ? photoCycle : videoCycle;
  return cycle[index % cycle.length];
}

export function planEdit(input: {
  goal: string;
  captionScript?: string;
  media: MediaItem[];
}): EditPlan {
  const goal = input.goal.trim();
  const media = input.media;
  if (!media.length) throw new Error('Add at least one video or photo first.');
  if (!goal) throw new Error('Describe the edit you want first.');

  const lower = goal.toLowerCase();
  const aspect = parseAspect(lower);
  const beatCuts = /beat\s*cut|cut(s|ting)?\s*(to|on)\s*(the\s*)?beat|beat[- ]sync|sync\s*(cuts\s*)?to\s*(the\s*)?beat/.test(lower);
  const music = parseMusic(lower, beatCuts);
  const bpm = MUSIC_META[music].bpm;
  const { look, intensity: lookIntensity } = parseLook(lower);
  const parsedMotion = parseCamera(lower);
  const strength = /subtle|gentle|slow/.test(lower) ? 0.5 : /strong|dramatic|fast|intense|whip/.test(lower) ? 1 : 0.75;
  const captionsRequested = /caption|subtitle|text on|words on/.test(lower);
  const captionStyle: CaptionStyle = /big|bold|impact|huge|large/.test(lower)
    ? 'bold'
    : /serif|editorial|elegant|lux/.test(lower)
      ? 'editorial'
      : /minimal|small|clean/.test(lower)
        ? 'minimal'
        : 'bold';

  const goalTopic = topicFromGoal(goal);
  const fileTopic = topicFromFileName(media[0].name);
  const topic = goalTopic || fileTopic || 'THE GOLD CUT';
  const title = titleCase(topic);

  const requested = parseDuration(lower) ?? (beatCuts ? 20 : 15);
  const target = clamp(Math.max(requested, media.length * 0.6), 4, 180);

  const n = media.length;
  const scenes: EditScene[] = [];
  if (beatCuts) {
    const beat = 60 / bpm;
    const totalUnits = Math.max(n, Math.round(target / beat));
    const base = Math.floor(totalUnits / n);
    const rem = totalUnits % n;
    let cursor = 0;
    for (let i = 0; i < n; i += 1) {
      const units = base + (i < rem ? 1 : 0);
      const start = round2(cursor * beat);
      const end = round2((cursor + units) * beat);
      cursor += units;
      scenes.push({
        id: uid('sc'),
        mediaId: media[i].id,
        start,
        end,
        motion: parsedMotion ?? defaultMove(media[i], i),
        motionStrength: strength,
        sourceStart: 0,
      });
    }
  } else {
    for (let i = 0; i < n; i += 1) {
      const start = round2((i * target) / n);
      const end = round2(((i + 1) * target) / n);
      scenes.push({
        id: uid('sc'),
        mediaId: media[i].id,
        start,
        end,
        motion: parsedMotion ?? defaultMove(media[i], i),
        motionStrength: strength,
        sourceStart: 0,
      });
    }
  }

  const duration = planDuration({ scenes });
  const lines = scriptLines(input.captionScript ?? '');
  const captionsDraft = lines.length === 0 && captionsRequested;
  const captions = makeCaptionCues(lines, duration, scenes.length, topic, captionsDraft);

  const overlays: TextOverlay[] = [
    {
      id: uid('ov'),
      text: title,
      start: 0.35,
      end: round2(Math.min(3.4, Math.max(1.4, duration * 0.26))),
      position: 'center',
      style: 'title',
    },
  ];

  return {
    version: 1,
    title,
    goal,
    aspect,
    scenes,
    captions,
    captionsDraft,
    overlays,
    music,
    musicVolume: 0.55,
    look,
    lookIntensity,
    beatCuts,
    bpm,
    captionStyle,
    watermark: true,
    motionStrength: strength,
  };
}

/* ---------- Plan editing helpers ---------- */

export function setPlanAspect(plan: EditPlan, aspect: Aspect): EditPlan {
  return { ...plan, aspect };
}

export function fitPlanDuration(plan: EditPlan, target: number): EditPlan {
  const scenes = plan.scenes;
  if (!scenes.length) return plan;
  const n = scenes.length;
  const wanted = clamp(target, Math.max(4, n * 0.4), 180);
  const oldDurations = scenes.map((s) => Math.max(0.3, s.end - s.start));
  const totalOld = oldDurations.reduce((a, b) => a + b, 0) || 1;
  let nextScenes: EditScene[];

  if (plan.beatCuts) {
    const beat = 60 / plan.bpm;
    const totalUnits = Math.max(n, Math.round(wanted / beat));
    const rawUnits = oldDurations.map((d) => (d / totalOld) * totalUnits);
    const units = rawUnits.map((u) => Math.max(1, Math.floor(u)));
    let diff = totalUnits - units.reduce((a, b) => a + b, 0);
    let idx = 0;
    let guard = 0;
    while (diff !== 0 && guard < 500) {
      if (diff > 0) {
        units[idx % n] += 1;
        diff -= 1;
      } else if (units[idx % n] > 1) {
        units[idx % n] -= 1;
        diff += 1;
      }
      idx += 1;
      guard += 1;
    }
    let cursor = 0;
    nextScenes = scenes.map((s, i) => {
      const start = round2(cursor * beat);
      const end = round2((cursor + units[i]) * beat);
      cursor += units[i];
      return { ...s, start, end };
    });
  } else {
    let cursor = 0;
    nextScenes = scenes.map((s, i) => {
      const duration = (oldDurations[i] / totalOld) * wanted;
      const start = round2(cursor);
      cursor += duration;
      const end = round2(i === n - 1 ? wanted : cursor);
      return { ...s, start, end };
    });
  }
  const duration = planDuration({ scenes: nextScenes });
  const cues = clampCues(plan.captions, plan.overlays, duration);
  return { ...plan, scenes: nextScenes, ...cues };
}

export function changeSceneDuration(plan: EditPlan, sceneId: string, duration: number): EditPlan {
  const safe = clamp(Number.isFinite(duration) ? duration : 2, 0.4, 90);
  const scenes = reflowScenes(
    plan.scenes.map((s) => (s.id === sceneId ? { ...s, end: s.start + safe } : s))
  );
  const total = planDuration({ scenes });
  const cues = clampCues(plan.captions, plan.overlays, total);
  return { ...plan, scenes, ...cues };
}

export function moveScene(plan: EditPlan, sceneId: string, direction: -1 | 1): EditPlan {
  const index = plan.scenes.findIndex((s) => s.id === sceneId);
  const swap = index + direction;
  if (index < 0 || swap < 0 || swap >= plan.scenes.length) return plan;
  const scenes = [...plan.scenes];
  [scenes[index], scenes[swap]] = [scenes[swap], scenes[index]];
  return { ...plan, scenes: reflowScenes(scenes) };
}

export function removeScene(plan: EditPlan, sceneId: string): EditPlan {
  if (plan.scenes.length <= 1) return plan;
  const scenes = reflowScenes(plan.scenes.filter((s) => s.id !== sceneId));
  const duration = planDuration({ scenes });
  const cues = clampCues(plan.captions, plan.overlays, duration);
  return { ...plan, scenes, ...cues };
}

export function setSceneMotion(plan: EditPlan, sceneId: string, motion: CameraMove): EditPlan {
  return { ...plan, scenes: plan.scenes.map((s) => (s.id === sceneId ? { ...s, motion } : s)) };
}

export function setPlanMusic(plan: EditPlan, music: MusicId): EditPlan {
  const bpm = MUSIC_META[music].bpm;
  const next = { ...plan, music, bpm };
  return plan.beatCuts ? fitPlanDuration(next, planDuration(plan)) : next;
}

export function setBeatCuts(plan: EditPlan, beatCuts: boolean): EditPlan {
  const next = { ...plan, beatCuts };
  return beatCuts ? fitPlanDuration(next, planDuration(plan)) : next;
}

export function addCaptionCue(plan: EditPlan, start: number): EditPlan {
  const duration = planDuration(plan);
  const s = clamp(round2(start), 0, Math.max(0, duration - 0.6));
  const existingEnd = plan.captions.reduce((max, c) => Math.max(max, c.end), 0);
  const cueStart = plan.captions.length && s < existingEnd && s > 0.1 && s < existingEnd ? existingEnd : s;
  const startSafe = cueStart >= duration - 0.4 ? Math.max(0, duration - 2) : cueStart;
  const cue: CaptionCue = {
    id: uid('cap'),
    text: 'New caption',
    start: round2(startSafe),
    end: round2(Math.min(duration, startSafe + 2.2)),
  };
  return { ...plan, captions: [...plan.captions, cue].sort((a, b) => a.start - b.start), captionsDraft: false };
}

export function addOverlay(plan: EditPlan, start: number): EditPlan {
  const duration = planDuration(plan);
  const s = clamp(round2(start), 0, Math.max(0, duration - 0.8));
  const overlay: TextOverlay = {
    id: uid('ov'),
    text: 'Your text',
    start: s,
    end: round2(Math.min(duration, s + 2.5)),
    position: 'lower',
    style: 'bold',
  };
  return { ...plan, overlays: [...plan.overlays, overlay].sort((a, b) => a.start - b.start) };
}
