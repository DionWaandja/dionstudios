import './editor.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExportProgress, ExportResult, MusicId } from '../types';
import { MUSIC_META } from '../lib/planner';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { clamp, errorMessage, round2, uid } from '../lib/utils';
import type { EditorApi, CutInfo } from './api';
import {
  getMusicPcm,
  getSoundPcm,
  inspectAudioFile,
  mixProjectAudio,
  waveformFromPcm,
  type Pcm,
} from './audio';
import { exportEditorVideo, probeEditorExportSupport } from './export';
import { loadEditorMedia } from './load';
import {
  AdjustPanel,
  AiVideoPanel,
  AudioPanel,
  CanvasPanel,
  EffectsPanel,
  ExportDialog,
  FiltersPanel,
  MediaPanel,
  SpeedPanel,
  StickersPanel,
  TextPanel,
  TransitionsPanel,
} from './Panels';
import { Preview, type PreviewHandle } from './Preview';
import { Timeline, type MoveKind, type TrimKind, MAX_PX, MIN_PX } from './Timeline';
import {
  applyTextPreset,
  avgSpeed,
  clipSpans,
  durationForSource,
  exportFrameSize,
  newTextClip,
  soundLength,
  soundName,
  sourceOffsetAt,
  totalDuration,
} from './presets';
import { defaultAdjust, defaultProject } from './types';
import { backgroundRemovalSupported, renderFrame } from './render';
import { assetRuntime } from '../lib/media';
import { isAndroidApk, saveBlobToDevice } from '../lib/appMode';
import type { EditorAppSettings } from '../lib/appSettings';
import { readAutosave, savedAudioToAsset, savedMediaToAsset, writeAutosave, type SavedAudio, type SavedMedia } from '../lib/autosave';
import type {
  AudioAsset,
  AudioClip,
  EditorAspect,
  EditorProject,
  MediaAsset,
  SelectedItem,
  StickerClip,
  TextClip,
  ToolId,
  VideoClip,
} from './types';

interface EditorPageProps {
  active: boolean;
  notify: (message: string) => void;
  appSettings: EditorAppSettings;
  onOpenAppSettings: () => void;
}

/* ---------- Speech recognition (keyless browser API) ---------- */

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
  length: number;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function speechErrorText(code?: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow the microphone in your browser, then try again.';
    case 'audio-capture':
      return 'No microphone was found on this device.';
    case 'no-speech':
      return 'No speech was heard. Try again and speak clearly.';
    case 'network':
      return 'The browser speech service is not reachable. Type the captions by hand instead.';
    default:
      return 'Speech recognition stopped. You can type the captions by hand.';
  }
}

/* ---------- Tool bar ---------- */

const TOOLS: { id: ToolId; label: string; icon: IconName }[] = [
  { id: 'media', label: 'Media', icon: 'image' },
  { id: 'ai', label: 'AI video', icon: 'sparkles' },
  { id: 'audio', label: 'Audio', icon: 'music' },
  { id: 'text', label: 'Text', icon: 'text' },
  { id: 'stickers', label: 'Stickers', icon: 'sparkles' },
  { id: 'effects', label: 'Effects', icon: 'camera' },
  { id: 'transitions', label: 'Transitions', icon: 'layers' },
  { id: 'filters', label: 'Filters', icon: 'sliders' },
  { id: 'speed', label: 'Speed', icon: 'clock' },
  { id: 'adjust', label: 'Adjust', icon: 'settings' },
  { id: 'canvas', label: 'Canvas', icon: 'studio' },
];

const TOOL_TITLES: Record<ToolId, string> = {
  media: 'Media · crop, rotate, flip',
  audio: 'Audio · music, voice, fades',
  text: 'Text · titles, captions, auto captions',
  stickers: 'Stickers · shapes & emoji',
  effects: 'Effects · camera moves',
  transitions: 'Transitions & cut sounds',
  filters: 'Filters',
  speed: 'Speed · slow motion, reverse, freeze',
  adjust: 'Adjust · colour',
  canvas: 'Canvas · ratio & background',
  ai: 'AI video · prompt to clip (fal.ai · Wan 3)',
};

/* ---------- Clip factory ---------- */

function newClipForAsset(asset: MediaAsset): VideoClip {
  const isImage = asset.kind === 'image';
  return {
    id: uid('c'),
    kind: isImage ? 'image' : 'video',
    mediaId: asset.id,
    name: asset.name,
    sourceStart: 0,
    sourceDuration: isImage ? 0 : asset.duration,
    duration: isImage ? 3 : Math.max(0.2, round2(asset.duration)),
    speed: 1,
    ramp: 'none',
    interpolate: true,
    pitch: 'follow',
    reverse: false,
    motion: 'none',
    motionStrength: 0.6,
    fit: 'fill',
    rotate: 0,
    flipH: false,
    flipV: false,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    filter: 'none',
    filterStrength: 100,
    adjust: defaultAdjust(),
    bgEffect: 'none',
    muted: false,
    volume: 1,
    transitionOut: null,
  };
}

export function EditorPage({ active, notify, appSettings, onOpenAppSettings }: EditorPageProps) {
  const appSettingsRef = useRef(appSettings);
  appSettingsRef.current = appSettings;

  /* ---------- Project + history ---------- */
  const [project, setProjectState] = useState<EditorProject>(() => ({ ...defaultProject(), aspect: appSettings.aspect }));
  const projectRef = useRef(project);
  const pastRef = useRef<EditorProject[]>([]);
  const futureRef = useRef<EditorProject[]>([]);
  const lastCommitRef = useRef({ label: '', at: 0 });
  const [, setHistTick] = useState(0);

  const setProject = useCallback((next: EditorProject) => {
    projectRef.current = next;
    setProjectState(next);
  }, []);

  const commit = useCallback(
    (label: string, updater: (p: EditorProject) => EditorProject) => {
      const prev = projectRef.current;
      const next = updater(prev);
      if (next === prev) return;
      const now = performance.now();
      const coalesce = label !== '' && label === lastCommitRef.current.label && now - lastCommitRef.current.at < 650;
      if (!coalesce) {
        pastRef.current.push(prev);
        if (pastRef.current.length > 80) pastRef.current.shift();
      }
      lastCommitRef.current = { label, at: now };
      futureRef.current = [];
      setProject(next);
      setHistTick((n) => n + 1);
    },
    [setProject]
  );

  const undo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) {
      notify('Nothing to undo.');
      return;
    }
    futureRef.current.push(projectRef.current);
    lastCommitRef.current = { label: '', at: 0 };
    setProject(prev);
    setHistTick((n) => n + 1);
  }, [notify, setProject]);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) {
      notify('Nothing to redo.');
      return;
    }
    pastRef.current.push(projectRef.current);
    lastCommitRef.current = { label: '', at: 0 };
    setProject(next);
    setHistTick((n) => n + 1);
  }, [notify, setProject]);

  /* ---------- Media + audio libraries ---------- */
  const [media, setMedia] = useState<MediaAsset[]>([]);
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const mediaMap = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const mediaMapRef = useRef(mediaMap);
  mediaMapRef.current = mediaMap;
  const [audioAssets, setAudioAssets] = useState<AudioAsset[]>([]);
  const mediaBlobsRef = useRef(new Map<string, Blob>());
  const audioBlobsRef = useRef(new Map<string, Blob>());
  const [autosaveReady, setAutosaveReady] = useState(false);

  /* ---------- UI state ---------- */
  const [selected, setSelected] = useState<SelectedItem>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [tool, setTool] = useState<ToolId | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pxPerSec, setPxPerSec] = useState(64);
  const [pcm, setPcm] = useState<Pcm | null>(null);
  const previewRef = useRef<PreviewHandle>(null);

  const duration = useMemo(() => totalDuration(project), [project]);

  const select = useCallback((s: SelectedItem) => {
    setSelected(s);
    if (s?.type === 'cut') setTool('transitions');
  }, []);

  const seek = useCallback((t: number) => {
    previewRef.current?.seekTo(t);
  }, []);

  const playFrom = useCallback((t: number) => {
    previewRef.current?.seekTo(t);
    previewRef.current?.play();
  }, []);

  /* ---------- Preview sound mix ---------- */
  useEffect(() => {
    if (!active || duration <= 0.05) {
      setPcm(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      mixProjectAudio(projectRef.current, mediaRef.current, audioAssets, Math.max(0.25, duration), 48000)
        .then((res) => {
          if (!cancelled) setPcm(res.pcm);
        })
        .catch(() => {
          if (!cancelled) setPcm(null);
        });
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [project, media, audioAssets, duration, active]);

  // Keep the playhead inside the timeline.
  useEffect(() => {
    if (time > duration) {
      setTime(duration);
      previewRef.current?.seekTo(duration);
    }
  }, [duration, time]);

  /* ---------- Media ---------- */
  const addMediaFiles = useCallback(
    async (files: File[]) => {
      const { assets, errors, blobs } = await loadEditorMedia(files);
      if (assets.length) {
        blobs.forEach((blob, id) => mediaBlobsRef.current.set(id, blob));
        setMedia((prev) => [...prev, ...assets]);
        mediaRef.current = [...mediaRef.current, ...assets];
        commit('Add media', (p) => {
          const clips = [...p.clips];
          assets.forEach((a) => clips.push(newClipForAsset(a)));
          return { ...p, clips };
        });
        notify(`${assets.length} file${assets.length === 1 ? '' : 's'} added to the timeline.`);
      }
      if (errors.length) notify(errors.slice(0, 2).join(' '));
    },
    [commit, notify]
  );

  const addAssetToTimeline = useCallback(
    (assetId: string) => {
      const asset = mediaRef.current.find((m) => m.id === assetId);
      if (!asset) return;
      commit('Add to timeline', (p) => ({ ...p, clips: [...p.clips, newClipForAsset(asset)] }));
      notify(`${asset.name} added to the timeline.`);
    },
    [commit, notify]
  );

  /* ---------- Audio ---------- */
  const addAudioClipFromAsset = useCallback(
    (assetId: string, name: string, dur: number, waveform: number[], startAt: number) => {
      const clip: AudioClip = {
        id: uid('au'),
        source: 'upload',
        assetId,
        name,
        timelineStart: Math.max(0, round2(startAt)),
        sourceStart: 0,
        duration: Math.max(0.2, round2(dur)),
        volume: 0.9,
        fadeIn: 0,
        fadeOut: 0,
        waveform,
      };
      commit('Add audio', (p) => ({ ...p, audio: [...p.audio, clip] }));
    },
    [commit]
  );

  const addAudioFiles = useCallback(
    async (files: File[]) => {
      const added: string[] = [];
      const errors: string[] = [];
      const startAt = Math.max(0, time);
      for (const file of files) {
        try {
          const asset = await inspectAudioFile(file);
          audioBlobsRef.current.set(asset.id, file);
          setAudioAssets((prev) => [...prev, asset]);
          addAudioClipFromAsset(asset.id, asset.name, asset.duration, asset.waveform, startAt);
          added.push(asset.name);
        } catch (err) {
          errors.push(errorMessage(err));
        }
      }
      if (added.length) notify(`${added.length} audio file${added.length === 1 ? '' : 's'} added at the playhead.`);
      if (errors.length) notify(errors.slice(0, 2).join(' '));
    },
    [addAudioClipFromAsset, notify, time]
  );

  const addAudioAssetToTimeline = useCallback(
    (assetId: string) => {
      const a = audioAssets.find((x) => x.id === assetId);
      if (!a) return;
      addAudioClipFromAsset(a.id, a.name, a.duration, a.waveform, time);
      notify(`${a.name} added at the playhead.`);
    },
    [addAudioClipFromAsset, audioAssets, notify, time]
  );

  const addMusicTrack = useCallback(
    (style: MusicId) => {
      const dur = projectRef.current.clips.length ? Math.max(5, Math.round((totalDuration(projectRef.current) + 1) * 10) / 10) : 15;
      const pcmTrack = getMusicPcm(style, dur + 0.3, 48000, 110);
      const clip: AudioClip = {
        id: uid('au'),
        source: 'music',
        musicStyle: style,
        name: `${MUSIC_META[style].name} (made by app)`,
        timelineStart: 0,
        sourceStart: 0,
        duration: dur,
        volume: 0.8,
        fadeIn: 0.3,
        fadeOut: 0.8,
        waveform: waveformFromPcm(pcmTrack, 120),
      };
      commit('Add music', (p) => ({ ...p, audio: [...p.audio, clip] }));
      notify(`${MUSIC_META[style].name} added on the audio track. It is generated on this device.`);
    },
    [commit, notify]
  );

  const addSoundAtPlayhead = useCallback(
    (soundId: string) => {
      const len = soundLength(soundId);
      const clip: AudioClip = {
        id: uid('au'),
        source: 'sfx',
        soundId,
        name: `${soundName(soundId)} (browser-made)`,
        timelineStart: Math.max(0, round2(time)),
        sourceStart: 0,
        duration: len,
        volume: 0.9,
        fadeIn: 0,
        fadeOut: 0.06,
        waveform: waveformFromPcm(getSoundPcm(soundId, 48000), 60),
      };
      commit('Add sound', (p) => ({ ...p, audio: [...p.audio, clip] }));
      notify(`${soundName(soundId)} added at the playhead.`);
    },
    [commit, notify, time]
  );

  /* ---------- Voice-over recording ---------- */
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const recRef = useRef<{ recorder: MediaRecorder; stream: MediaStream; chunks: Blob[]; startAt: number; timer: number } | null>(null);
  const recCountRef = useRef(0);

  const stopRecording = useCallback(() => {
    const rig = recRef.current;
    if (!rig) return;
    window.clearInterval(rig.timer);
    try {
      if (rig.recorder.state !== 'inactive') rig.recorder.stop();
    } catch {
      // ignore
    }
    setRecording(false);
  }, []);

  const startRecording = useCallback(() => {
    if (recRef.current || !navigator.mediaDevices?.getUserMedia) {
      if (!navigator.mediaDevices?.getUserMedia) notify('This browser has no microphone recorder. Upload an audio file instead.');
      return;
    }
    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        const chunks: Blob[] = [];
        const startAt = previewRef.current?.getTime() ?? time;
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          const rig = recRef.current;
          if (rig) window.clearInterval(rig.timer);
          recRef.current = null;
          setRecSeconds(0);
          try {
            const type = recorder.mimeType || 'audio/webm';
            const extName = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
            recCountRef.current += 1;
            const file = new File([new Blob(chunks, { type })], `voice-over-${recCountRef.current}.${extName}`, { type });
            const asset = await inspectAudioFile(file);
            setAudioAssets((prev) => [...prev, asset]);
            addAudioClipFromAsset(asset.id, asset.name, asset.duration, asset.waveform, startAt);
            notify(`${asset.name} recorded (${asset.duration.toFixed(1)}s) and added at the playhead.`);
          } catch (err) {
            notify(`The recording could not be decoded by this browser: ${errorMessage(err)}`);
          }
        };
        recorder.start(250);
        const timer = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
        recRef.current = { recorder, stream, chunks, startAt, timer };
        setRecSeconds(0);
        setRecording(true);
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        notify(name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in the browser, then try again.' : 'The microphone could not start on this device.');
      }
    };
    void start();
  }, [addAudioClipFromAsset, notify, time]);

  useEffect(() => {
    return () => {
      const rig = recRef.current;
      if (rig) {
        window.clearInterval(rig.timer);
        try {
          rig.recorder.stop();
        } catch {
          // ignore
        }
        rig.stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  /* ---------- Text + auto captions ---------- */
  const addText = useCallback(
    (role: 'title' | 'caption') => {
      const start = time;
      const clip = newTextClip(role, role === 'title' ? 'Your title' : 'Caption text', start, role === 'title' ? 3 : 2.5);
      // captions default to bold caption style, titles to gold title
      const styled = role === 'caption' ? applyTextPreset(clip, 'caption-bold') : applyTextPreset(clip, 'title-gold');
      const finalClip: TextClip = { ...styled, timelineStart: Math.max(0, round2(start)) };
      commit('Add text', (p) => ({ ...p, texts: [...p.texts, finalClip] }));
      setSelected({ type: 'text', id: finalClip.id });
      setTool('text');
    },
    [commit, time]
  );

  const addCaptionLines = useCallback(
    (text: string) => {
      const lines = text
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (!lines.length) return;
      const clips: TextClip[] = [];
      let cursor = Math.max(0, time);
      lines.forEach((line) => {
        const words = line.split(/\s+/).length;
        const dur = clamp(words * 0.36 + 0.8, 1.4, 6);
        const base = newTextClip('caption', line, cursor, round2(dur));
        clips.push({ ...applyTextPreset(base, 'caption-bold'), timelineStart: round2(cursor) });
        cursor += dur + 0.05;
      });
      commit('Add captions', (p) => ({ ...p, texts: [...p.texts, ...clips] }));
      setSelected({ type: 'text', id: clips[0].id });
      notify(`${clips.length} caption${clips.length === 1 ? '' : 's'} added.`);
    },
    [commit, notify, time]
  );

  const [dictation, setDictation] = useState<{ supported: boolean; active: boolean; interim: string; error: string | null }>({
    supported: false,
    active: false,
    interim: '',
    error: null,
  });
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const dictCursorRef = useRef(0);

  const stopDictation = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    setDictation((d) => ({ ...d, active: false, interim: '' }));
  }, []);

  const startDictation = useCallback(() => {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      setDictation((d) => ({ ...d, supported: false, error: 'This browser has no speech recognition. Type captions by hand.' }));
      return;
    }
    if (recognitionRef.current) {
      stopDictation();
      return;
    }
    setDictation({ supported: true, active: false, interim: '', error: null });
    try {
      const rec = new Ctor();
      recognitionRef.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      dictCursorRef.current = Math.max(0, previewRef.current?.getTime() ?? time);
      rec.onstart = () => setDictation((d) => ({ ...d, active: true, error: null }));
      rec.onresult = (event) => {
        let interim = '';
        const finals: string[] = [];
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result[0]?.transcript?.trim() ?? '';
          if (!transcript) continue;
          if (result.isFinal) finals.push(transcript);
          else interim += `${transcript} `;
        }
        setDictation((d) => ({ ...d, interim: interim.trim() }));
        finals.forEach((transcript) => {
          const words = transcript.split(/\s+/).length;
          const dur = clamp(words * 0.38 + 0.7, 1.3, 5);
          const cursor = Math.max(0, dictCursorRef.current);
          const base = newTextClip('caption', transcript, cursor, round2(dur));
          const clip: TextClip = { ...applyTextPreset(base, 'caption-bold'), timelineStart: round2(cursor) };
          dictCursorRef.current = cursor + dur + 0.05;
          commit('Auto caption', (p) => ({ ...p, texts: [...p.texts, clip] }));
        });
      };
      rec.onerror = (event) => {
        setDictation((d) => ({ ...d, active: false, error: speechErrorText(event.error) }));
        recognitionRef.current = null;
      };
      rec.onend = () => {
        if (recognitionRef.current === rec) recognitionRef.current = null;
        setDictation((d) => ({ ...d, active: false, interim: '' }));
      };
      rec.start();
    } catch {
      setDictation((d) => ({ ...d, active: false, error: 'Speech recognition could not start. Type captions by hand.' }));
    }
  }, [commit, stopDictation, time]);

  useEffect(() => {
    setDictation((d) => ({ ...d, supported: Boolean(getSpeechCtor()) }));
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
    };
  }, []);

  /* ---------- Stickers ---------- */
  const addSticker = useCallback(
    (kind: 'shape' | 'emoji', value: string) => {
      const clip: StickerClip = {
        id: uid('st'),
        kind,
        value,
        timelineStart: Math.max(0, round2(time)),
        duration: 3,
        x: 0.5,
        y: 0.38,
        size: kind === 'emoji' ? 0.22 : 0.18,
        rotation: 0,
        color: '#f0b552',
        opacity: 1,
      };
      commit('Add sticker', (p) => ({ ...p, stickers: [...p.stickers, clip] }));
      setSelected({ type: 'sticker', id: clip.id });
    },
    [commit, time]
  );

  /* ---------- Clip updates ---------- */
  const updateClip = useCallback(
    (id: string, patch: Partial<VideoClip>, label = 'Clip edit') => {
      commit(label, (p) => {
        let changed = false;
        const clips = p.clips.map((c) => {
          if (c.id !== id) return c;
          const next = { ...c, ...patch };
          changed = true;
          return next;
        });
        return changed ? { ...p, clips } : p;
      });
    },
    [commit]
  );

  const updateAdjust = useCallback(
    (id: string, patch: Partial<VideoClip['adjust']>) => {
      commit(`Adjust ${Object.keys(patch).join(',')}`, (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === id ? { ...c, adjust: { ...c.adjust, ...patch } } : c)),
      }));
    },
    [commit]
  );

  const reverseClip = useCallback(
    (id: string) => {
      commit('Reverse', (p) => ({ ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, reverse: !c.reverse } : c)) }));
      notify('Clip playback direction reversed.');
    },
    [commit, notify]
  );

  /* ---------- Timeline operations ---------- */
  const reorderClip = useCallback(
    (clipId: string, targetIndex: number) => {
      commit('Reorder clip', (p) => {
        const from = p.clips.findIndex((c) => c.id === clipId);
        if (from < 0) return p;
        const clips = [...p.clips];
        const [item] = clips.splice(from, 1);
        clips.splice(clamp(targetIndex, 0, clips.length), 0, item);
        return { ...p, clips };
      });
    },
    [commit]
  );

  const trimItem = useCallback(
    (kind: TrimKind, id: string, edge: 'start' | 'end', deltaSec: number) => {
      if (!Number.isFinite(deltaSec) || Math.abs(deltaSec) < 0.0001) return;
      const label = `Trim ${kind} ${edge} ${id}`;
      commit(label, (p) => {
        if (kind === 'clip') {
          const asset = mediaMapRef.current.get(p.clips.find((c) => c.id === id)?.mediaId ?? '');
          return {
            ...p,
            clips: p.clips.map((c) => {
              if (c.id !== id) return c;
              if (c.kind === 'video') {
                const avg = avgSpeed(c.speed, c.ramp);
                if (edge === 'start') {
                  const minD = -c.sourceStart / avg;
                  const maxD = c.duration - 0.2;
                  const d = clamp(deltaSec, minD, maxD);
                  const newSrcStart = c.sourceStart + d * avg;
                  const newSrcDur = c.sourceDuration - d * avg;
                  return { ...c, sourceStart: round2(newSrcStart), sourceDuration: round2(newSrcDur), duration: durationForSource(newSrcDur, c.speed, c.ramp) };
                }
                const maxSrc = Math.max(0.15, (asset?.duration ?? c.sourceStart + c.sourceDuration) - c.sourceStart);
                const newSrcDur = round2(clamp(c.sourceDuration + deltaSec * avg, 0.15, maxSrc));
                return { ...c, sourceDuration: newSrcDur, duration: durationForSource(newSrcDur, c.speed, c.ramp) };
              }
              if (edge === 'start') {
                const d = clamp(deltaSec, -(c.duration - 0.2), c.duration - 0.2);
                return { ...c, duration: round2(c.duration - d) };
              }
              return { ...c, duration: round2(clamp(c.duration + deltaSec, 0.2, 3600)) };
            }),
          };
        }
        if (kind === 'audio') {
          return {
            ...p,
            audio: p.audio.map((a) => {
              if (a.id !== id) return a;
              if (edge === 'start') {
                const d = clamp(deltaSec, -Math.min(a.timelineStart, a.sourceStart), a.duration - 0.2);
                return { ...a, timelineStart: round2(a.timelineStart + d), sourceStart: round2(Math.max(0, a.sourceStart + d)), duration: round2(a.duration - d) };
              }
              return { ...a, duration: round2(clamp(a.duration + deltaSec, 0.2, 900)) };
            }),
          };
        }
        if (kind === 'text') {
          return {
            ...p,
            texts: p.texts.map((t) => {
              if (t.id !== id) return t;
              if (edge === 'start') {
                const d = clamp(deltaSec, -t.timelineStart, t.duration - 0.3);
                return { ...t, timelineStart: round2(t.timelineStart + d), duration: round2(t.duration - d) };
              }
              return { ...t, duration: round2(clamp(t.duration + deltaSec, 0.3, 600)) };
            }),
          };
        }
        return {
          ...p,
          stickers: p.stickers.map((s) => {
            if (s.id !== id) return s;
            if (edge === 'start') {
              const d = clamp(deltaSec, -s.timelineStart, s.duration - 0.3);
              return { ...s, timelineStart: round2(s.timelineStart + d), duration: round2(s.duration - d) };
            }
            return { ...s, duration: round2(clamp(s.duration + deltaSec, 0.3, 600)) };
          }),
        };
      });
    },
    [commit]
  );

  const moveItem = useCallback(
    (kind: MoveKind, id: string, deltaSec: number) => {
      if (!Number.isFinite(deltaSec) || Math.abs(deltaSec) < 0.0001) return;
      commit(`Move ${kind} ${id}`, (p) => {
        if (kind === 'audio') {
          return { ...p, audio: p.audio.map((a) => (a.id === id ? { ...a, timelineStart: Math.max(0, round2(a.timelineStart + deltaSec)) } : a)) };
        }
        if (kind === 'text') {
          return { ...p, texts: p.texts.map((t) => (t.id === id ? { ...t, timelineStart: Math.max(0, round2(t.timelineStart + deltaSec)) } : t)) };
        }
        return { ...p, stickers: p.stickers.map((s) => (s.id === id ? { ...s, timelineStart: Math.max(0, round2(s.timelineStart + deltaSec)) } : s)) };
      });
    },
    [commit]
  );

  const splitClipById = useCallback(
    (clipId: string, localTime: number) => {
      commit('Split clip', (p) => {
        const clips: VideoClip[] = [];
        let did = false;
        for (const c of p.clips) {
          if (c.id !== clipId || did) {
            clips.push(c);
            continue;
          }
          const local = clamp(localTime, 0.05, c.duration - 0.05);
          if (c.kind === 'video') {
            const off = clamp(sourceOffsetAt(c, local), 0.05, Math.max(0.06, c.sourceDuration - 0.05));
            const a: VideoClip = { ...c, id: uid('c'), sourceStart: c.sourceStart, sourceDuration: round2(off), duration: durationForSource(off, c.speed, c.ramp), transitionOut: null };
            const b: VideoClip = { ...c, id: uid('c'), sourceStart: round2(c.sourceStart + off), sourceDuration: round2(c.sourceDuration - off), duration: durationForSource(c.sourceDuration - off, c.speed, c.ramp) };
            clips.push(a, b);
          } else {
            const a: VideoClip = { ...c, id: uid('c'), duration: round2(local), transitionOut: null };
            const b: VideoClip = { ...c, id: uid('c'), duration: round2(c.duration - local) };
            clips.push(a, b);
          }
          did = true;
        }
        return did ? { ...p, clips } : p;
      });
      notify('Clip split at the playhead.');
    },
    [commit, notify]
  );

  const splitAtPlayhead = useCallback(() => {
    const t = previewRef.current?.getTime() ?? time;
    const p = projectRef.current;
    const sel = selectedRef.current;
    if (sel?.type === 'audio') {
      const ac = p.audio.find((a) => a.id === sel.id);
      if (ac && t > ac.timelineStart + 0.1 && t < ac.timelineStart + ac.duration - 0.1) {
        const left = round2(t - ac.timelineStart);
        const right = round2(ac.duration - left);
        const a: AudioClip = { ...ac, duration: left, fadeOut: Math.min(ac.fadeOut, left / 2) };
        const b: AudioClip = { ...ac, id: uid('au'), timelineStart: round2(t), sourceStart: round2(ac.sourceStart + left), duration: right, fadeIn: Math.min(ac.fadeIn, right / 2), linkedCutClipId: undefined };
        commit('Split audio', (pp) => ({ ...pp, audio: pp.audio.flatMap((x) => (x.id === ac.id ? [a, b] : [x])) }));
        notify('Audio split at the playhead.');
        return;
      }
      notify('Put the playhead inside the selected audio clip to split it.');
      return;
    }
    const span = clipSpans(p.clips).find((s) => t > s.start + 0.08 && t < s.end - 0.08);
    if (!span) {
      notify('Move the playhead over a clip to split it.');
      return;
    }
    splitClipById(span.clip.id, t - span.start);
  }, [commit, notify, splitClipById, time]);

  const duplicateSelected = useCallback(() => {
    const sel = selectedRef.current;
    if (!sel || sel.type === 'cut') {
      notify('Select a clip, audio, text or sticker to duplicate it.');
      return;
    }
    if (sel.type === 'clip') {
      commit('Duplicate clip', (p) => {
        const i = p.clips.findIndex((c) => c.id === sel.id);
        if (i < 0) return p;
        const copy: VideoClip = { ...p.clips[i], id: uid('c') };
        const clips = [...p.clips];
        clips.splice(i + 1, 0, copy);
        return { ...p, clips };
      });
      notify('Clip duplicated.');
    } else if (sel.type === 'audio') {
      commit('Duplicate audio', (p) => {
        const src = p.audio.find((a) => a.id === sel.id);
        if (!src) return p;
        return { ...p, audio: [...p.audio, { ...src, id: uid('au'), timelineStart: round2(src.timelineStart + src.duration), linkedCutClipId: undefined }] };
      });
      notify('Audio clip duplicated.');
    } else if (sel.type === 'text') {
      commit('Duplicate text', (p) => {
        const src = p.texts.find((t) => t.id === sel.id);
        if (!src) return p;
        return { ...p, texts: [...p.texts, { ...src, id: uid('t'), timelineStart: round2(src.timelineStart + src.duration) }] };
      });
      notify('Text clip duplicated.');
    } else {
      commit('Duplicate sticker', (p) => {
        const src = p.stickers.find((s) => s.id === sel.id);
        if (!src) return p;
        return { ...p, stickers: [...p.stickers, { ...src, id: uid('st'), timelineStart: round2(src.timelineStart + src.duration) }] };
      });
      notify('Sticker duplicated.');
    }
  }, [commit, notify]);

  const deleteSelected = useCallback(() => {
    const sel = selectedRef.current;
    if (!sel) {
      notify('Select something on the timeline first.');
      return;
    }
    if (sel.type === 'cut') {
      commit('Delete transition', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === sel.clipId ? { ...c, transitionOut: null } : c)),
        audio: p.audio.filter((a) => a.linkedCutClipId !== sel.clipId),
      }));
      notify('Transition and its sound removed from this cut.');
      return;
    }
    if (sel.type === 'clip') {
      commit('Delete clip', (p) => ({
        ...p,
        clips: p.clips.filter((c) => c.id !== sel.id),
        audio: p.audio.filter((a) => a.linkedCutClipId !== sel.id),
      }));
      notify('Clip deleted.');
    } else if (sel.type === 'audio') {
      commit('Delete audio', (p) => ({ ...p, audio: p.audio.filter((a) => a.id !== sel.id) }));
      notify('Audio clip deleted.');
    } else if (sel.type === 'text') {
      commit('Delete text', (p) => ({ ...p, texts: p.texts.filter((t) => t.id !== sel.id) }));
      notify('Text clip deleted.');
    } else {
      commit('Delete sticker', (p) => ({ ...p, stickers: p.stickers.filter((s) => s.id !== sel.id) }));
      notify('Sticker deleted.');
    }
    setSelected(null);
  }, [commit, notify]);

  /* ---------- Freeze frame ---------- */
  const freezeFrame = useCallback(() => {
    const t = previewRef.current?.getTime() ?? time;
    const p = projectRef.current;
    const spans = clipSpans(p.clips);
    const sel = selectedRef.current;
    const span = (sel?.type === 'clip' ? spans.find((s) => s.clip.id === sel.id) : undefined) ?? spans.find((s) => t >= s.start && t <= s.end);
    if (!span || span.clip.kind !== 'video') {
      notify('Select a video clip on the timeline to add a freeze frame.');
      return;
    }
    const clip = span.clip;
    const asset = mediaMapRef.current.get(clip.mediaId);
    const assetDur = asset?.duration ?? clip.sourceStart + clip.sourceDuration;
    const local = clamp(t - span.start, 0, clip.duration);
    const off = clamp(sourceOffsetAt(clip, local), 0.02, Math.max(0.03, clip.sourceDuration - 0.02));
    const srcAt = clamp(clip.reverse ? clip.sourceStart + clip.sourceDuration - off : clip.sourceStart + off, 0, Math.max(0.02, assetDur - 0.03));
    const before: VideoClip | null =
      local > 0.1
        ? {
            ...clip,
            id: uid('c'),
            sourceStart: clip.reverse ? round2(clip.sourceStart + clip.sourceDuration - off) : clip.sourceStart,
            sourceDuration: round2(off),
            duration: durationForSource(off, clip.speed, clip.ramp),
            transitionOut: null,
          }
        : null;
    const freeze: VideoClip = {
      ...clip,
      id: uid('c'),
      kind: 'freeze',
      name: `${clip.name} (freeze)`,
      sourceStart: round2(srcAt),
      sourceDuration: 0,
      duration: 3,
      speed: 1,
      ramp: 'none',
      reverse: false,
      interpolate: false,
      transitionOut: null,
    };
    const rest = clip.sourceDuration - off;
    const after: VideoClip | null =
      rest > 0.06
        ? {
            ...clip,
            id: uid('c'),
            sourceStart: clip.reverse ? clip.sourceStart : round2(clip.sourceStart + off),
            sourceDuration: round2(rest),
            duration: durationForSource(rest, clip.speed, clip.ramp),
            transitionOut: clip.transitionOut,
          }
        : null;
    const replacement: VideoClip[] = [];
    if (before) replacement.push(before);
    replacement.push(freeze);
    if (after) replacement.push(after);
    if (!before && !after) freeze.transitionOut = clip.transitionOut;
    commit('Freeze frame', (pp) => ({ ...pp, clips: pp.clips.flatMap((c) => (c.id === clip.id ? replacement : [c])) }));
    setSelected({ type: 'clip', id: freeze.id });
    notify('Freeze frame added (3 seconds). It can be trimmed like any clip.');
  }, [commit, notify, time]);

  /* ---------- Transitions ---------- */
  const applyTransition = useCallback(
    (clipId: string, type: string, sound: string, dur: number) => {
      const durationSec = clamp(round2(dur), 0.2, 2);
      commit('Transition', (p) => {
        const hasSound = sound !== 'none' && sound !== '';
        const defaultVolume = clamp(appSettingsRef.current.transitionSoundVolume, 0, 1.5);
        const nextSetting = type === 'none' && !hasSound ? null : { type, duration: durationSec, sound, soundVolume: defaultVolume };
        const clips = p.clips.map((c) => (c.id === clipId ? { ...c, transitionOut: nextSetting } : c));
        const spans = clipSpans(clips);
        const idx = spans.findIndex((s) => s.clip.id === clipId);
        const cutTime = idx >= 0 ? spans[idx].end : 0;
        const hasNext = idx >= 0 && idx < spans.length - 1;
        let audio = p.audio.filter((a) => a.linkedCutClipId !== clipId);
        if (hasSound && hasNext) {
          const len = soundLength(sound);
          audio = [
            ...audio,
            {
              id: uid('au'),
              source: 'sfx',
              soundId: sound,
              name: `${soundName(sound)} · cut`,
              timelineStart: Math.max(0, round2(cutTime - 0.1)),
              sourceStart: 0,
              duration: len,
              volume: defaultVolume,
              fadeIn: 0,
              fadeOut: 0.06,
              waveform: waveformFromPcm(getSoundPcm(sound, 48000), 60),
              linkedCutClipId: clipId,
            },
          ];
        }
        return { ...p, clips, audio };
      });
    },
    [commit]
  );

  const setTransitionDuration = useCallback(
    (clipId: string, dur: number) => {
      commit('Transition duration', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId && c.transitionOut ? { ...c, transitionOut: { ...c.transitionOut, duration: clamp(round2(dur), 0.2, 2) } } : c)),
      }));
    },
    [commit]
  );

  const setSoundVolume = useCallback(
    (clipId: string, volume: number) => {
      commit('Sound volume', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId && c.transitionOut ? { ...c, transitionOut: { ...c.transitionOut, soundVolume: clamp(volume, 0, 1.5) } } : c)),
        audio: p.audio.map((a) => (a.linkedCutClipId === clipId ? { ...a, volume: clamp(volume, 0, 1.5) } : a)),
      }));
    },
    [commit]
  );

  // Resolve the cut for the transitions panel.
  const cutClipId = useMemo(() => {
    const spans = clipSpans(project.clips);
    if (spans.length < 2) return null;
    if (selected?.type === 'cut') {
      const ok = spans.slice(0, -1).some((s) => s.clip.id === selected.clipId);
      if (ok) return selected.clipId;
      return spans[0].clip.id;
    }
    if (selected?.type === 'clip') {
      const i = spans.findIndex((s) => s.clip.id === selected.id);
      if (i >= 0) return spans[Math.min(i, spans.length - 2)].clip.id;
    }
    // nearest cut to the playhead
    let best = spans[0].clip.id;
    let bestDist = Infinity;
    spans.slice(0, -1).forEach((s) => {
      const d = Math.abs(s.end - time);
      if (d < bestDist) {
        bestDist = d;
        best = s.clip.id;
      }
    });
    return best;
  }, [project.clips, selected, time]);

  const cutInfo: CutInfo | null = useMemo(() => {
    if (!cutClipId) return null;
    const spans = clipSpans(project.clips);
    const i = spans.findIndex((s) => s.clip.id === cutClipId);
    if (i < 0 || i >= spans.length - 1) return null;
    return {
      clipId: cutClipId,
      fromName: spans[i].clip.name,
      toName: spans[i + 1].clip.name,
      cutTime: spans[i].end,
      setting: spans[i].clip.transitionOut,
    };
  }, [cutClipId, project.clips]);

  /* ---------- Export ---------- */
  const [exportOpen, setExportOpen] = useState(false);
  const [quality, setQuality] = useState<'hd' | 'full'>(() => appSettings.exportQuality);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [support, setSupport] = useState<{ h264: boolean; recorder: boolean } | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    setResultUrl(exportResult ? URL.createObjectURL(exportResult.blob) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportResult]);

  useEffect(() => {
    let cancelled = false;
    probeEditorExportSupport()
      .then((s) => {
        if (!cancelled) setSupport(s);
      })
      .catch(() => {
        if (!cancelled) setSupport({ h264: false, recorder: false });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openExport = () => {
    previewRef.current?.pause();
    setQuality(appSettingsRef.current.exportQuality);
    setExportOpen(true);
    setExportError(null);
    setExportResult(null);
    setExportProgress(null);
  };

  const handleExport = async () => {
    if (exporting) return;
    const current = projectRef.current;
    const total = totalDuration(current);
    if (total <= 0.1) {
      setExportError('The timeline is empty. Add media first.');
      return;
    }
    previewRef.current?.pause();
    if (recognitionRef.current) stopDictation();
    const size = exportFrameSize(current.aspect, quality);
    const fps = 30;
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportProgress({ phase: 'audio', frame: 0, totalFrames: Math.round(total * fps), ratio: 0.01, message: 'Mixing the sound track' });
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      const mixed = await mixProjectAudio(current, mediaRef.current, audioAssets, total + 0.05, 48000);
      const mapSnapshot = new Map(mediaRef.current.map((m) => [m.id, m]));
      const slowCount = current.clips.filter((c) => c.kind === 'video' && c.interpolate && avgSpeed(c.speed, c.ramp) < 0.985).length;
      const result = await exportEditorVideo({
        width: size.width,
        height: size.height,
        fps,
        duration: total,
        pcm: mixed.pcm,
        filenameBase: `dionstudios-${current.aspect.replace(':', 'x')}-${quality === 'hd' ? '720p' : '1080p'}${slowCount ? '-blended-slowmo' : ''}`,
        signal: controller.signal,
        onProgress: (p) => setExportProgress(p),
        drawFrame: (ctx, t) => renderFrame(ctx, current, mapSnapshot, t),
      });
      setExportResult(result);
      notify(`${result.container.toUpperCase()} ready. Press Download.`);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') setExportError('Render cancelled. Nothing was saved.');
      else setExportError(errorMessage(error));
    } finally {
      setExporting(false);
      exportAbortRef.current = null;
    }
  };

  const handleCancelExport = () => exportAbortRef.current?.abort();

  const handleDownload = async () => {
    if (!exportResult) return;
    if (isAndroidApk()) {
      notify(`Saving ${exportResult.filename} to your phone…`);
      const saved = await saveBlobToDevice(exportResult.blob, exportResult.filename);
      if (saved) {
        notify(saved.ok ? `${exportResult.filename} saved to ${saved.message.replace(/^Saved to /, '')}` : `Could not save the video: ${saved.message}`);
        return;
      }
    }
    const url = URL.createObjectURL(exportResult.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportResult.filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    notify(`Download started: ${exportResult.filename}`);
  };

  /* ---------- Auto-save: restore the last project on open, save changes while editing ---------- */
  useEffect(() => {
    let cancelled = false;
    const finish = () => {
      if (!cancelled) setAutosaveReady(true);
    };
    if (!appSettingsRef.current.autoSave) {
      finish();
      return;
    }
    readAutosave()
      .then((rec) => {
        if (cancelled) return;
        const emptySaved =
          !rec ||
          !rec.project ||
          (!rec.project.clips.length && !rec.project.audio.length && !rec.project.texts.length && !rec.project.stickers.length);
        if (rec && rec.project && Array.isArray(rec.project.clips) && !emptySaved) {
          const assets: MediaAsset[] = [];
          const blobs = new Map<string, Blob>();
          for (const m of rec.media || []) {
            try {
              const url = URL.createObjectURL(m.blob);
              const asset = savedMediaToAsset(m, url);
              assets.push(asset);
              blobs.set(asset.id, m.blob);
              assetRuntime.add({ id: asset.id, name: asset.name, kind: asset.kind, mime: asset.mime, url, duration: asset.duration, width: asset.width, height: asset.height, size: asset.size });
            } catch {
              // skip a broken entry
            }
          }
          mediaBlobsRef.current = blobs;
          const audios: AudioAsset[] = [];
          const ab = new Map<string, Blob>();
          for (const a of rec.audio || []) {
            try {
              const url = URL.createObjectURL(a.blob);
              audios.push(savedAudioToAsset(a, url));
              ab.set(a.id, a.blob);
            } catch {
              // skip a broken entry
            }
          }
          audioBlobsRef.current = ab;
          setMedia(assets);
          mediaRef.current = assets;
          setAudioAssets(audios);
          setProject(rec.project);
          notify('Last edits restored from auto-save.');
        } else {
          // An untouched, empty project follows the default aspect ratio from App settings.
          setProject({ ...defaultProject(), aspect: appSettingsRef.current.aspect });
        }
        finish();
      })
      .catch(() => finish());
    return () => {
      cancelled = true;
    };
  }, [notify, setProject]);

  useEffect(() => {
    if (!autosaveReady || !appSettings.autoSave) return;
    const timer = window.setTimeout(() => {
      const savedMedia: SavedMedia[] = [];
      for (const m of media) {
        const blob = mediaBlobsRef.current.get(m.id);
        if (blob) savedMedia.push({ id: m.id, name: m.name, kind: m.kind, mime: m.mime, duration: m.duration, width: m.width, height: m.height, size: m.size, blob });
      }
      const savedAudio: SavedAudio[] = [];
      for (const a of audioAssets) {
        const blob = audioBlobsRef.current.get(a.id);
        if (blob) savedAudio.push({ id: a.id, name: a.name, duration: a.duration, waveform: a.waveform, blob });
      }
      writeAutosave({ savedAt: Date.now(), project: projectRef.current, media: savedMedia, audio: savedAudio }).catch(() => undefined);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [project, media, audioAssets, autosaveReady, appSettings.autoSave]);

  /* ---------- Keyboard shortcuts ---------- */
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      if (typing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (previewRef.current?.isPlaying()) previewRef.current.pause();
        else previewRef.current?.play();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedRef.current) {
        e.preventDefault();
        deleteSelected();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, deleteSelected, redo, undo]);

  /* ---------- Derived selection ---------- */
  const selectedClip = selected?.type === 'clip' ? project.clips.find((c) => c.id === selected.id) ?? null : null;
  const selectedAudio = selected?.type === 'audio' ? project.audio.find((a) => a.id === selected.id) ?? null : null;
  const selectedText = selected?.type === 'text' ? project.texts.find((t) => t.id === selected.id) ?? null : null;
  const selectedSticker = selected?.type === 'sticker' ? project.stickers.find((s) => s.id === selected.id) ?? null : null;

  const api: EditorApi = {
    project,
    media,
    mediaMap,
    audioAssets,
    selected,
    selectedClip,
    selectedAudio,
    selectedText,
    selectedSticker,
    cutClipId,
    cutInfo,
    time,
    duration,
    notify,
    select,
    commit,
    seek,
    playFrom,
    addMediaFiles,
    addAssetToTimeline,
    addAudioFiles,
    addAudioAssetToTimeline,
    addMusicTrack,
    addSoundAtPlayhead,
    recording,
    recSeconds,
    startRecording,
    stopRecording,
    addText,
    addCaptionLines,
    addSticker,
    dictation,
    startDictation,
    stopDictation,
    applyTransition,
    setTransitionDuration,
    setSoundVolume,
    updateClip,
    updateAdjust,
    freezeFrame,
    reverseClip,
    bgRemovalSupported: backgroundRemovalSupported(),
  };

  const panel =
    tool === 'media' ? <MediaPanel api={api} /> :
    tool === 'ai' ? <AiVideoPanel api={api} videoKey={appSettings.videoApiKey} onOpenKeySettings={onOpenAppSettings} /> :
    tool === 'audio' ? <AudioPanel api={api} /> :
    tool === 'text' ? <TextPanel api={api} /> :
    tool === 'stickers' ? <StickersPanel api={api} /> :
    tool === 'effects' ? <EffectsPanel api={api} /> :
    tool === 'transitions' ? <TransitionsPanel api={api} /> :
    tool === 'filters' ? <FiltersPanel api={api} /> :
    tool === 'speed' ? <SpeedPanel api={api} /> :
    tool === 'adjust' ? <AdjustPanel api={api} /> :
    tool === 'canvas' ? <CanvasPanel api={api} /> :
    null;

  const canUndo = pastRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;
  const slowCount = project.clips.filter((c) => c.kind === 'video' && c.interpolate && avgSpeed(c.speed, c.ramp) < 0.985).length;
  const transitionCount = project.clips.filter((c) => c.transitionOut && c.transitionOut.type !== 'none').length;

  return (
    <div className="ed-root" aria-label="DionStudios video editor">
      <header className="ed-topbar">
        <div className="ed-topbar-title">
          <span className="ed-title">Editor</span>
          <span className="ed-sub">{project.aspect} · {duration.toFixed(1)}s</span>
        </div>
        <div className="ed-topbar-actions">
          <button type="button" className="ed-icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
            <Icon name="restart" size={18} />
          </button>
          <button
            type="button"
            className="ed-icon-btn ed-redo"
            onClick={redo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
          >
            <Icon name="restart" size={18} />
          </button>
          <button type="button" className="ed-export-btn" onClick={openExport}>
            <Icon name="download" size={16} /> Export
          </button>
        </div>
      </header>

      <div className="ed-stage-col">
        <Preview
          ref={previewRef}
          project={project}
          media={mediaMap}
          duration={duration}
          pcm={pcm}
          version={project}
          active={active}
          onTime={setTime}
          onPlaying={setPlaying}
        />
        <div className="ed-quickbar" role="toolbar" aria-label="Timeline tools">
          <button type="button" className="ed-quick" onClick={splitAtPlayhead} title="Split at playhead">
            ✂ <span>Split</span>
          </button>
          <button type="button" className="ed-quick" onClick={duplicateSelected} title="Duplicate selected">
            ⧉ <span>Duplicate</span>
          </button>
          <button type="button" className="ed-quick ed-quick-danger" onClick={deleteSelected} title="Delete selected">
            <Icon name="trash" size={15} /> <span>Delete</span>
          </button>
          <span className="ed-quick-sep" />
          <button
            type="button"
            className="ed-quick"
            onClick={() => {
              setTool('media');
            }}
            title="Add media"
          >
            <Icon name="plus" size={15} /> <span>Add media</span>
          </button>
        </div>
      </div>

      {tool && (
        <section className="ed-panel" aria-label={TOOL_TITLES[tool]}>
          <div className="ed-panel-head">
            <span>{TOOL_TITLES[tool]}</span>
            <button type="button" className="ed-icon-btn ed-icon-sm" onClick={() => setTool(null)} aria-label="Close tool panel">
              <Icon name="close" size={16} />
            </button>
          </div>
          <div className="ed-panel-scroll">{panel}</div>
        </section>
      )}

      <Timeline
        project={project}
        media={mediaMap}
        duration={duration}
        time={time}
        playing={playing}
        pxPerSec={pxPerSec}
        selected={selected}
        onSelect={select}
        onScrub={(t) => {
          previewRef.current?.seekTo(t);
        }}
        onScrubStart={() => previewRef.current?.pause()}
        onZoom={(px) => setPxPerSec(clamp(px, MIN_PX, MAX_PX))}
        onReorderClip={reorderClip}
        onTrim={trimItem}
        onMove={moveItem}
        notify={notify}
      />

      <nav className="ed-toolbar" aria-label="Editing tools">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`ed-tool ${tool === t.id ? 'is-active' : ''}`}
            onClick={() => setTool((cur) => (cur === t.id ? null : t.id))}
            aria-pressed={tool === t.id}
          >
            <span className="ed-tool-icon">
              <Icon name={t.icon} size={20} />
            </span>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <ExportDialog
        open={exportOpen}
        onClose={() => {
          if (!exporting) setExportOpen(false);
        }}
        aspect={project.aspect as EditorAspect}
        duration={duration}
        quality={quality}
        onQuality={setQuality}
        exporting={exporting}
        progress={exportProgress}
        error={exportError}
        result={exportResult}
        resultUrl={resultUrl}
        support={support}
        onExport={() => void handleExport()}
        onCancel={handleCancelExport}
        onDownload={() => void handleDownload()}
        clipCount={project.clips.length}
        audioCount={project.audio.length}
        slowCount={slowCount}
        transitionCount={transitionCount}
      />
    </div>
  );
}
