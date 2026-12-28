import type { Aspect, CameraMove, MediaItem, MusicId, T2VPlan, T2VScene, T2VVisual } from '../types';
import { MUSIC_META } from './planner';
import { clamp, round2, titleCase, uid } from './utils';

const PHOTO_MOVES: CameraMove[] = ['push-in', 'orbit-left', 'handheld', 'pull-out', 'dolly-zoom', 'orbit-right'];

function stripLabels(line: string): string {
  return line
    .replace(/^\s*[-–—*•]\s*/, '')
    .replace(/^\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*[|·:\-]?\s*/, '')
    .replace(/^\s*(VO|V\.O\.|VOICEOVER|ON SCREEN|TEXT|CAPTION|LINE)\s*:\s*/i, '')
    .trim();
}

function chunkSentence(sentence: string, maxWords = 9): string[] {
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length <= 10) return [sentence];
  const chunks: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    current.push(word);
    if (current.length >= maxWords) {
      // Prefer to break after punctuation if it is close to the limit.
      const joined = current.join(' ');
      const last = current[current.length - 1];
      if (/[,;:.!?]$/.test(last) || current.length >= maxWords + 2) {
        chunks.push(joined);
        current = [];
      }
    }
  }
  if (current.length) chunks.push(current.join(' '));
  return chunks;
}

/** Turns a script or paragraph into short, readable type scenes. */
export function splitBeats(text: string): string[] {
  const lines = text
    .split(/\r?\n+/)
    .map(stripLabels)
    .filter(Boolean);
  const sentences: string[] = [];
  for (const line of lines) {
    const parts = line
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.replace(/^["“]+|["”]+$/g, '').trim())
      .filter(Boolean);
    if (parts.length) sentences.push(...parts);
  }
  let beats: string[] = [];
  for (const sentence of sentences) {
    beats.push(...chunkSentence(sentence.replace(/\s+/g, ' ').trim()));
  }
  beats = beats.filter(Boolean);
  if (beats.length === 1) {
    const words = beats[0].split(/\s+/).filter(Boolean);
    if (words.length >= 4) {
      const mid = Math.ceil(words.length / 2);
      beats = [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
    }
  }
  if (beats.length > 9) {
    const head = beats.slice(0, 8);
    const tail = beats.slice(8).join(' ');
    head.push(tail);
    beats = head;
  }
  return beats.map((b) => b.replace(/[.!?]+$/, '').trim()).filter(Boolean);
}

export interface StoryboardInput {
  text: string;
  aspect: Aspect;
  duration: number;
  visual: T2VVisual;
  photos: MediaItem[];
  music: MusicId;
  endText?: string;
}

export function planStoryboard(input: StoryboardInput): T2VPlan {
  const beats = splitBeats(input.text);
  if (!beats.length) throw new Error('Write a script, a few lines, or one idea first.');
  const duration = clamp(input.duration, 5, 150);
  const photos = input.photos.filter((p) => p.kind === 'image');
  const endText = (input.endText ?? 'FOLLOW THE GOLD').trim() || 'FOLLOW THE GOLD';
  const contentCount = beats.length;

  // Photos replace every second beat, so every photo scene still carries a script line.
  const photoForIndex = new Map<number, MediaItem>();
  let photoCursor = 0;
  for (let i = 1; i < contentCount && photoCursor < photos.length; i += 2) {
    photoForIndex.set(i, photos[photoCursor]);
    photoCursor += 1;
  }

  const endDuration = contentCount === 1 ? Math.max(2.2, duration * 0.45) : clamp(duration * 0.16, 2, 3.2);
  const contentDuration = duration - endDuration;
  const scenes: T2VScene[] = [];

  beats.forEach((text, i) => {
    const start = round2((i / contentCount) * contentDuration);
    const end = i === contentCount - 1 ? round2(contentDuration) : round2(((i + 1) / contentCount) * contentDuration);
    const photo = photoForIndex.get(i);
    const kind = photo ? 'photo' : i === 0 ? 'kinetic' : i % 2 === 1 ? 'motion' : 'kinetic';
    scenes.push({
      id: uid('t2v'),
      kind,
      start,
      end,
      text,
      visual: input.visual,
      variant: i % 6,
      mediaId: photo?.id,
      motion: photo ? PHOTO_MOVES[(i + photoCursor) % PHOTO_MOVES.length] : 'none',
    });
  });

  scenes.push({
    id: uid('t2v'),
    kind: 'end',
    start: round2(contentDuration),
    end: round2(duration),
    text: endText,
    visual: input.visual,
    variant: 0,
    motion: 'none',
  });

  return {
    title: titleCase(beats[0]).slice(0, 56),
    aspect: input.aspect,
    scenes,
    music: input.music,
    musicVolume: 0.55,
    bpm: MUSIC_META[input.music].bpm,
    watermark: true,
  };
}
