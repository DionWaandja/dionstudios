import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaItem } from '../types';
import type { EditPlan, ExportProgress, ExportQuality, ExportResult, CameraMove, Aspect, CaptionStyle, LookId, MusicId, OverlayPosition, OverlayStyle } from '../types';
import { assetRuntime, loadMediaFiles } from '../lib/media';
import {
  CAMERA_META,
  CAPTION_STYLE_META,
  LOOK_META,
  MUSIC_META,
  addCaptionCue,
  addOverlay,
  changeSceneDuration,
  fitPlanDuration,
  moveScene,
  planDuration,
  planEdit,
  removeScene,
  setBeatCuts,
  setPlanAspect,
  setPlanMusic,
  setSceneMotion,
} from '../lib/planner';
import { exportSize, drawEditFrame } from '../lib/render';
import { exportVideo, probeExportSupport } from '../lib/export';
import { clamp, errorMessage, formatBytes, formatTime, round2, slugify } from '../lib/utils';
import { Icon } from '../components/Icon';
import { StagePreview } from '../components/StagePreview';
import type { StageHandle } from '../components/StagePreview';

interface StudioPageProps {
  active: boolean;
  notify: (message: string) => void;
}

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

const GOAL_CHIPS = [
  'Make a 20 second 9:16 reel with big captions and beat cuts.',
  'Make a 15 second 16:9 film with warm film look and slow push in.',
  'Make a 12 second 1:1 cut with handheld camera and gold noir look.',
];

function speechErrorText(code?: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow the microphone in your browser, then try again.';
    case 'audio-capture':
      return 'No microphone was found on this device.';
    case 'no-speech':
      return 'No speech was heard. Press dictate again and speak clearly.';
    case 'network':
      return 'The browser speech service needs a network connection. Type the captions by hand if you are offline.';
    case 'aborted':
      return '';
    default:
      return `Speech recognition stopped${code ? ` (${code})` : ''}. Type the captions by hand if it keeps failing.`;
  }
}

/* ---------- Scene card with a local duration field ---------- */

interface SceneCardProps {
  scene: EditPlan['scenes'][number];
  index: number;
  total: number;
  media?: MediaItem;
  disabled: boolean;
  onDuration: (sceneId: string, duration: number) => void;
  onMotion: (sceneId: string, motion: CameraMove) => void;
  onMove: (sceneId: string, direction: -1 | 1) => void;
  onRemove: (sceneId: string) => void;
}

function SceneCard({ scene, index, total, media, disabled, onDuration, onMotion, onMove, onRemove }: SceneCardProps) {
  const duration = round2(scene.end - scene.start);
  const [text, setText] = useState(String(duration));

  useEffect(() => {
    setText(String(round2(scene.end - scene.start)));
  }, [scene.start, scene.end]);

  const commit = () => {
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0) {
      setText(String(duration));
      return;
    }
    const safe = clamp(round2(value), 0.4, 90);
    setText(String(safe));
    if (safe !== duration) onDuration(scene.id, safe);
  };

  return (
    <article className="scene-card">
      <div className="scene-top">
        <div className="scene-thumb">
          {media?.poster ? <img src={media.poster} alt="" /> : <Icon name={media?.kind === 'video' ? 'film' : 'image'} size={22} />}
          <span className="scene-index">{String(index + 1).padStart(2, '0')}</span>
        </div>
        <div className="scene-info">
          <p className="scene-name" title={media?.name}>{media?.name ?? 'Missing media'}</p>
          <p className="scene-time">
            {formatTime(scene.start, 2)} <span>→</span> {formatTime(scene.end, 2)}
            <span className="scene-kind">{media?.kind === 'video' ? 'video' : 'photo'}</span>
          </p>
        </div>
        <div className="scene-order">
          <button type="button" className="icon-btn icon-btn-small" onClick={() => onMove(scene.id, -1)} disabled={disabled || index === 0} aria-label="Move scene earlier" title="Move earlier">
            <Icon name="chevronUp" size={17} />
          </button>
          <button type="button" className="icon-btn icon-btn-small" onClick={() => onMove(scene.id, 1)} disabled={disabled || index === total - 1} aria-label="Move scene later" title="Move later">
            <Icon name="chevronDown" size={17} />
          </button>
          <button type="button" className="icon-btn icon-btn-small danger-hover" onClick={() => onRemove(scene.id)} disabled={disabled || total <= 1} aria-label="Remove scene" title="Remove scene">
            <Icon name="trash" size={16} />
          </button>
        </div>
      </div>
      <div className="scene-controls">
        <label className="mini-field">
          <span>Length</span>
          <div className="unit-input">
            <input
              type="number"
              inputMode="decimal"
              min={0.4}
              max={90}
              step={0.1}
              value={text}
              disabled={disabled}
              onChange={(event) => setText(event.target.value)}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.currentTarget.blur();
                } else if (event.key === 'Escape') {
                  setText(String(duration));
                  event.currentTarget.blur();
                }
              }}
              aria-label={`Scene ${index + 1} length in seconds`}
            />
            <span>s</span>
          </div>
        </label>
        <label className="mini-field mini-field-grow">
          <span>Camera move</span>
          <select value={scene.motion} disabled={disabled} onChange={(event) => onMotion(scene.id, event.target.value as CameraMove)} aria-label={`Camera move for scene ${index + 1}`}>
            {CAMERA_META.map((move) => (
              <option key={move.id} value={move.id}>
                {move.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="scene-motion-note">{CAMERA_META.find((m) => m.id === scene.motion)?.hint}</p>
    </article>
  );
}

/* ---------- Main page ---------- */

export function StudioPage({ active, notify }: StudioPageProps) {
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [mediaErrors, setMediaErrors] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [goal, setGoal] = useState('');
  const [captionScript, setCaptionScript] = useState('');
  const [plan, setPlan] = useState<EditPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [staleMedia, setStaleMedia] = useState(false);
  const [targetText, setTargetText] = useState('15');
  const [targetError, setTargetError] = useState<string | null>(null);

  const [exportQuality, setExportQuality] = useState<ExportQuality>('hd');
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSupport, setExportSupport] = useState<{ h264: boolean; recorder: boolean } | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  const [speechSupported, setSpeechSupported] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [interim, setInterim] = useState('');
  const [speechError, setSpeechError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<StageHandle>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechCursorRef = useRef(0);
  const dictatingRef = useRef(false);
  const planRef = useRef<EditPlan | null>(null);
  planRef.current = plan;

  const duration = plan ? planDuration(plan) : 0;
  const assetsMap = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const dims = plan ? exportSize(plan.aspect, exportQuality) : null;

  useEffect(() => {
    setSpeechSupported(Boolean(getSpeechCtor()));
    let cancelled = false;
    probeExportSupport()
      .then((support) => {
        if (!cancelled) setExportSupport(support);
      })
      .catch(() => {
        if (!cancelled) setExportSupport({ h264: false, recorder: false });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Create and revoke a local URL for the rendered file preview.
  useEffect(() => {
    if (!exportResult) {
      setResultUrl(null);
      return;
    }
    const url = URL.createObjectURL(exportResult.blob);
    setResultUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [exportResult]);

  // Pause playback and dictation when this tab is hidden.
  useEffect(() => {
    if (!active) {
      stageRef.current?.pause();
      if (dictatingRef.current) {
        recognitionRef.current?.stop();
        dictatingRef.current = false;
        setDictating(false);
        setInterim('');
      }
      exportAbortRef.current?.abort();
    }
  }, [active]);

  // Remove runtime media elements when leaving the studio.
  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
      setMedia((current) => {
        current.forEach((item) => {
          assetRuntime.remove(item.id);
          URL.revokeObjectURL(item.url);
        });
        return [];
      });
    };
  }, []);

  const clearExportState = () => {
    setExportResult(null);
    setExportError(null);
    setExportProgress(null);
  };

  const updatePlan = useCallback((updater: (current: EditPlan) => EditPlan) => {
    setPlan((prev) => (prev ? updater(prev) : prev));
    setExportResult(null);
    setExportError(null);
    setExportProgress(null);
  }, []);

  const handleFiles = useCallback(
    async (files: File[]) => {
      if (!files.length || adding) return;
      setAdding(true);
      setMediaErrors([]);
      try {
        const result = await loadMediaFiles(files, media.length);
        if (result.items.length) {
          result.items.forEach((item) => assetRuntime.add(item));
          setMedia((prev) => [...prev, ...result.items]);
          if (planRef.current) setStaleMedia(true);
          notify(`${result.items.length} ${result.items.length === 1 ? 'file' : 'files'} added`);
        }
        if (result.errors.length) setMediaErrors(result.errors);
      } catch (error) {
        setMediaErrors([errorMessage(error)]);
      } finally {
        setAdding(false);
        if (inputRef.current) inputRef.current.value = '';
      }
    },
    [adding, media.length, notify]
  );

  const removeMedia = (id: string) => {
    const item = media.find((m) => m.id === id);
    if (!item) return;
    assetRuntime.remove(id);
    URL.revokeObjectURL(item.url);
    const next = media.filter((m) => m.id !== id);
    setMedia(next);
    if (plan) {
      setPlan(null);
      setStaleMedia(false);
      clearExportState();
      notify('Clip removed. The plan was cleared — plan the edit again.');
    } else {
      notify('Clip removed');
    }
    if (!next.length) setMediaErrors([]);
  };

  const handlePlan = () => {
    if (planning) return;
    setPlanError(null);
    if (!media.length) {
      setPlanError('Add at least one video or photo before planning.');
      return;
    }
    if (!goal.trim()) {
      setPlanError('Type the edit you want. Example: “Make a 20 second 9:16 reel with big captions and beat cuts.”');
      return;
    }
    setPlanning(true);
    window.setTimeout(() => {
      try {
        stageRef.current?.pause();
        const next = planEdit({ goal, captionScript, media });
        setPlan(next);
        setTargetText(String(round2(planDuration(next))));
        setTargetError(null);
        setStaleMedia(false);
        clearExportState();
        notify('Edit planned. Check the cut, then render.');
        window.setTimeout(() => stageRef.current?.seekTo(0), 60);
      } catch (error) {
        setPlanError(errorMessage(error));
      } finally {
        setPlanning(false);
      }
    }, 20);
  };

  const applyFit = () => {
    if (!plan) return;
    const target = Number(targetText);
    if (!Number.isFinite(target) || target < 2) {
      setTargetError('Enter a target length of 2 seconds or more.');
      return;
    }
    setTargetError(null);
    const next = fitPlanDuration(plan, target);
    updatePlan(() => next);
    setTargetText(String(round2(planDuration(next))));
    notify(`Cuts fitted to ${formatTime(planDuration(next))}`);
  };

  const handleMusicChange = (music: MusicId) => {
    if (!plan) return;
    const next = setPlanMusic(plan, music);
    updatePlan(() => next);
    setTargetText(String(round2(planDuration(next))));
  };

  const handleBeatToggle = (checked: boolean) => {
    if (!plan) return;
    const next = setBeatCuts(plan, checked);
    updatePlan(() => next);
    setTargetText(String(round2(planDuration(next))));
    if (checked) notify('Beat cuts on. Cuts snap to the music beat.');
  };

  const handleMotionStrength = (value: number) => {
    updatePlan((current) => ({
      ...current,
      motionStrength: value,
      scenes: current.scenes.map((s) => ({ ...s, motionStrength: value })),
    }));
  };

  /* ---------- Captions ---------- */

  const stopDictation = useCallback(() => {
    dictatingRef.current = false;
    setDictating(false);
    setInterim('');
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
  }, []);

  const startDictation = () => {
    if (!plan) return;
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      setSpeechError('This browser has no speech recognition. Type the captions by hand.');
      return;
    }
    if (dictatingRef.current) {
      stopDictation();
      return;
    }
    setSpeechError(null);
    setInterim('');
    try {
      const rec = new Ctor();
      recognitionRef.current = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      speechCursorRef.current = stageRef.current?.getTime() ?? 0;
      rec.onstart = () => {
        dictatingRef.current = true;
        setDictating(true);
      };
      rec.onresult = (event) => {
        let interimText = '';
        const finals: string[] = [];
        const total = planRef.current ? planDuration(planRef.current) : 0;
        const playhead = stageRef.current?.getTime() ?? 0;
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result[0]?.transcript?.trim() ?? '';
          if (!transcript) continue;
          if (result.isFinal) finals.push(transcript);
          else interimText += `${transcript} `;
        }
        setInterim(interimText.trim());
        finals.forEach((transcript) => {
          const rawStart = Math.max(speechCursorRef.current, playhead - 0.25);
          const start = clamp(rawStart, 0, Math.max(0, total - 0.6));
          const words = Math.max(1, transcript.split(/\s+/).filter(Boolean).length);
          const end = clamp(round2(start + Math.max(1.5, Math.min(5.5, words * 0.4 + 0.5))), start + 0.5, Math.max(start + 0.5, total));
          speechCursorRef.current = end;
          updatePlan((current) => ({
            ...current,
            captionsDraft: false,
            captions: [
              ...current.captions,
              { id: `cap_${Math.random().toString(36).slice(2, 10)}`, text: transcript, start: round2(start), end: round2(end) },
            ].sort((a, b) => a.start - b.start),
          }));
        });
      };
      rec.onerror = (event) => {
        const message = speechErrorText(event.error);
        if (message) setSpeechError(message);
        dictatingRef.current = false;
        setDictating(false);
        setInterim('');
      };
      rec.onend = () => {
        dictatingRef.current = false;
        setDictating(false);
        setInterim('');
      };
      rec.start();
    } catch (error) {
      setSpeechError(errorMessage(error));
      dictatingRef.current = false;
      setDictating(false);
    }
  };

  const addCaptionAtPlayhead = () => {
    if (!plan) return;
    const at = stageRef.current?.getTime() ?? 0;
    const next = addCaptionCue(plan, at);
    updatePlan(() => next);
    notify('Caption added at the playhead');
  };

  const updateCaptionText = (id: string, text: string) => {
    updatePlan((current) => ({
      ...current,
      captionsDraft: false,
      captions: current.captions.map((c) => (c.id === id ? { ...c, text } : c)),
    }));
  };

  const updateCaptionTime = (id: string, field: 'start' | 'end', value: number) => {
    if (!Number.isFinite(value)) return;
    updatePlan((current) => {
      const total = planDuration(current);
      return {
        ...current,
        captionsDraft: false,
        captions: current.captions
          .map((c) => {
            if (c.id !== id) return c;
            if (field === 'start') {
              const start = clamp(round2(value), 0, Math.max(0, total - 0.3));
              return { ...c, start, end: Math.min(total, Math.max(c.end, start + 0.3)) };
            }
            const end = clamp(round2(value), 0.1, total);
            return { ...c, end: Math.max(end, c.start + 0.3) };
          })
          .sort((a, b) => a.start - b.start),
      };
    });
  };

  const removeCaption = (id: string) => {
    updatePlan((current) => ({ ...current, captions: current.captions.filter((c) => c.id !== id) }));
  };

  /* ---------- Overlays ---------- */

  const updateOverlay = (id: string, patch: Partial<EditPlan['overlays'][number]>) => {
    updatePlan((current) => ({ ...current, overlays: current.overlays.map((o) => (o.id === id ? { ...o, ...patch } : o)) }));
  };

  const updateOverlayTime = (id: string, field: 'start' | 'end', value: number) => {
    if (!Number.isFinite(value)) return;
    updatePlan((current) => {
      const total = planDuration(current);
      return {
        ...current,
        overlays: current.overlays
          .map((o) => {
            if (o.id !== id) return o;
            if (field === 'start') {
              const start = clamp(round2(value), 0, Math.max(0, total - 0.3));
              return { ...o, start, end: Math.min(total, Math.max(o.end, start + 0.4)) };
            }
            const end = clamp(round2(value), 0.1, total);
            return { ...o, end: Math.max(end, o.start + 0.4) };
          })
          .sort((a, b) => a.start - b.start),
      };
    });
  };

  const removeOverlay = (id: string) => {
    updatePlan((current) => ({ ...current, overlays: current.overlays.filter((o) => o.id !== id) }));
  };

  /* ---------- Export ---------- */

  const handleExport = async () => {
    if (!plan || exporting) return;
    const currentPlan = plan;
    const total = planDuration(currentPlan);
    if (!total) {
      setExportError('The timeline is empty.');
      return;
    }
    stageRef.current?.pause();
    if (dictatingRef.current) stopDictation();
    const size = exportSize(currentPlan.aspect, exportQuality);
    const fps = 30;
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportProgress({ phase: 'render', frame: 0, totalFrames: Math.round(total * fps), ratio: 0, message: 'Preparing the render' });
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      const baseName = `dionstudios-${slugify(currentPlan.title)}-${currentPlan.aspect.replace(':', 'x')}`;
      const result = await exportVideo({
        width: size.width,
        height: size.height,
        fps,
        duration: total,
        filenameBase: baseName,
        audio: { style: currentPlan.music, volume: currentPlan.musicVolume, bpm: currentPlan.bpm },
        signal: controller.signal,
        onProgress: (progress) => setExportProgress(progress),
        drawFrame: (ctx, t) => drawEditFrame(ctx, currentPlan, new Map(media.map((m) => [m.id, m])), t),
      });
      setExportResult(result);
      notify(`${result.container.toUpperCase()} ready. Press Download.`);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setExportError('Render cancelled. Nothing was saved.');
      } else {
        setExportError(errorMessage(error));
      }
    } finally {
      setExporting(false);
      exportAbortRef.current = null;
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const handleDownload = () => {
    if (!exportResult) return;
    const blob = exportResult.blob;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportResult.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    notify(`Download started: ${exportResult.filename}`);
  };

  const aspectSegment: { id: Aspect; label: string }[] = [
    { id: '9:16', label: '9:16 · Reel' },
    { id: '1:1', label: '1:1 · Square' },
    { id: '16:9', label: '16:9 · Wide' },
  ];
  const captionStyles: CaptionStyle[] = ['bold', 'editorial', 'minimal'];
  const lookIds: LookId[] = ['gold-noir', 'warm-film', 'cool-clean', 'mono-luxe', 'none'];
  const musicOptions: MusicId[] = ['none', 'gold-rise', 'midnight-pulse', 'afro-groove', 'soft-focus'];

  return (
    <div className="page studio-page">
      <section className="page-hero">
        <p className="eyebrow"><span>01</span> Editing agent</p>
        <h1>
          Give it a goal.
          <br />
          <em>Get a finished cut.</em>
        </h1>
        <p className="lede">
          Drop in your clips and photos, describe the edit, and review the plan before anything renders. Your media stays on this device. No upload,
          no render queue, no server bill.
        </p>
        <div className="hero-facts">
          <span><Icon name="lock" size={14} /> Media never leaves your browser</span>
          <span><Icon name="film" size={14} /> Real MP4 render</span>
          <span><Icon name="music" size={14} /> Original music made on device</span>
        </div>
      </section>

      <div className="studio-input-grid">
        <section className="panel media-panel" aria-labelledby="media-heading">
          <div className="panel-heading">
            <div>
              <p className="step-label">Step 01</p>
              <h2 id="media-heading">Your media</h2>
            </div>
            {media.length > 0 && <span className="count-pill">{media.length} / 20</span>}
          </div>

          <div
            className={`dropzone ${dragging ? 'is-dragging' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void handleFiles(Array.from(event.dataTransfer.files));
            }}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
            role="button"
            tabIndex={0}
            aria-label="Add video clips or photos"
          >
            <input
              ref={inputRef}
              type="file"
              accept="video/*,image/*"
              multiple
              className="visually-hidden"
              onChange={(event) => {
                const files = event.target.files ? Array.from(event.target.files) : [];
                void handleFiles(files);
              }}
            />
            <span className="dropzone-icon"><Icon name={adding ? 'refresh' : 'upload'} size={24} /></span>
            <span className="dropzone-title">{adding ? 'Reading your files…' : 'Drop clips or photos here'}</span>
            <span className="dropzone-sub">or tap to choose from your phone or laptop · MP4, WebM, MOV, JPG, PNG, WebP</span>
          </div>

          {mediaErrors.length > 0 && (
            <div className="notice notice-warn" role="alert">
              <Icon name="alert" size={16} />
              <div>
                {mediaErrors.map((message, i) => (
                  <p key={i}>{message}</p>
                ))}
              </div>
            </div>
          )}

          {media.length > 0 && (
            <div className="media-grid">
              {media.map((item) => (
                <div className="media-card" key={item.id}>
                  <div className="media-thumb">
                    {item.poster ? <img src={item.poster} alt="" /> : <Icon name={item.kind === 'video' ? 'film' : 'image'} size={20} />}
                    <span className="media-kind">{item.kind === 'video' ? 'Video' : 'Photo'}</span>
                  </div>
                  <div className="media-meta">
                    <p className="media-name" title={item.name}>{item.name}</p>
                    <p className="media-sub">
                      {item.kind === 'video' ? `${formatTime(item.duration, 1)} · ` : ''}
                      {item.width}×{item.height} · {formatBytes(item.size)}
                    </p>
                  </div>
                  <button type="button" className="icon-btn icon-btn-small danger-hover" onClick={() => removeMedia(item.id)} aria-label={`Remove ${item.name}`} title="Remove file">
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {plan && staleMedia && (
            <div className="notice notice-info">
              <Icon name="refresh" size={16} />
              <p>You added media after planning. The current plan still uses the earlier clips.</p>
              <button type="button" className="btn btn-ghost btn-small" onClick={handlePlan}>Re-plan now</button>
            </div>
          )}
        </section>

        <section className="panel brief-panel" aria-labelledby="brief-heading">
          <div className="panel-heading">
            <div>
              <p className="step-label">Step 02</p>
              <h2 id="brief-heading">The brief</h2>
            </div>
            <span className="agent-chip"><Icon name="sparkles" size={14} /> Edit planner</span>
          </div>

          <label className="field">
            <span>What should the edit do?</span>
            <textarea
              rows={3}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder="Make a 20 second 9:16 reel with big captions and beat cuts."
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') handlePlan();
              }}
            />
          </label>
          <div className="chip-row" aria-label="Example briefs">
            {GOAL_CHIPS.map((chip) => (
              <button key={chip} type="button" className="chip" onClick={() => setGoal(chip)}>
                {chip.replace(/^Make a /, '').replace(/\.$/, '')}
              </button>
            ))}
          </div>

          <label className="field">
            <span>Caption script <em>optional · one line per caption</em></span>
            <textarea
              rows={3}
              value={captionScript}
              onChange={(event) => setCaptionScript(event.target.value)}
              placeholder={'GOLD HOUR ON THE COAST\nCUT ON THE BEAT\nSAVE THIS FOR LATER'}
            />
          </label>
          <p className="field-note">Used when you plan. Leave it empty and the agent drafts title captions if you asked for captions.</p>

          {planError && (
            <div className="notice notice-warn" role="alert">
              <Icon name="alert" size={16} />
              <p>{planError}</p>
            </div>
          )}

          <button type="button" className="btn btn-gold btn-large btn-full" onClick={handlePlan} disabled={planning || adding}>
            <Icon name="sparkles" size={18} /> {planning ? 'Planning…' : plan ? 'Re-plan the edit' : 'Plan the edit'}
          </button>
          <p className="field-note center-note">You can change every cut, caption, camera move and sound after planning.</p>
        </section>
      </div>

      {plan && media.length > 0 && (
        <div className="studio-workspace">
          <div className="preview-col">
            <section className="panel preview-panel" aria-labelledby="preview-heading">
              <div className="panel-heading">
                <div>
                  <p className="step-label">Preview</p>
                  <h2 id="preview-heading">{plan.title}</h2>
                </div>
                <span className="count-pill">{formatTime(duration, 1)} · {plan.aspect}</span>
              </div>
              <StagePreview
                ref={stageRef}
                aspect={plan.aspect}
                draw={(ctx, t) => drawEditFrame(ctx, plan, assetsMap, t)}
                duration={duration}
                version={plan}
                music={plan.music}
                musicVolume={plan.musicVolume}
                bpm={plan.bpm}
                ariaLabel="Edit preview"
              />
              <div className="plan-summary-row">
                <span><Icon name="layers" size={14} /> {plan.scenes.length} scene{plan.scenes.length === 1 ? '' : 's'}</span>
                <span><Icon name="camera" size={14} /> {plan.beatCuts ? `Beat cuts · ${plan.bpm} BPM` : 'Free cuts'}</span>
                <span><Icon name="sliders" size={14} /> {LOOK_META[plan.look].name}</span>
                <span><Icon name="text" size={14} /> {CAPTION_STYLE_META[plan.captionStyle]}</span>
              </div>
            </section>

            <section className="panel export-panel" aria-labelledby="export-heading">
              <div className="panel-heading">
                <div>
                  <p className="step-label">Export</p>
                  <h2 id="export-heading">Render your cut</h2>
                </div>
                <span className="count-pill">MP4 · 30 fps</span>
              </div>

              <div className="export-row">
                <div className="segmented" role="group" aria-label="Export quality">
                  <button
                    type="button"
                    className={exportQuality === 'hd' ? 'is-active' : ''}
                    onClick={() => setExportQuality('hd')}
                    disabled={exporting}
                  >
                    Fast · 720p
                  </button>
                  <button
                    type="button"
                    className={exportQuality === 'full' ? 'is-active' : ''}
                    onClick={() => setExportQuality('full')}
                    disabled={exporting}
                  >
                    Full · 1080p
                  </button>
                </div>
                {dims && <span className="dims-label">{dims.width} × {dims.height}</span>}
              </div>

              <p className="encoder-line">
                {exportSupport === null && 'Checking this browser’s video encoder…'}
                {exportSupport?.h264 && 'H.264 encoder ready (WebCodecs). Renders frame by frame and writes a real MP4 on this device.'}
                {exportSupport && !exportSupport.h264 && exportSupport.recorder && 'No H.264 WebCodecs encoder here. Render will use the browser’s real-time recorder and save WebM (or MP4 if the browser supports it).'}
                {exportSupport && !exportSupport.h264 && !exportSupport.recorder && 'This browser cannot encode video. Use a recent Chrome, Edge, Safari or Firefox.'}
              </p>

              {!exporting && (
                <button
                  type="button"
                  className="btn btn-gold btn-large btn-full"
                  onClick={() => void handleExport()}
                  disabled={!exportSupport || (!exportSupport.h264 && !exportSupport.recorder)}
                >
                  <Icon name="film" size={18} /> Render {dims ? `${dims.width}×${dims.height}` : ''} video
                </button>
              )}

              {exporting && exportProgress && (
                <div className="progress-box" role="status" aria-live="polite">
                  <div className="progress-top">
                    <span>{exportProgress.message}</span>
                    <span>{Math.round(exportProgress.ratio * 100)}%</span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${clamp(exportProgress.ratio * 100, 2, 100)}%` }} />
                  </div>
                  <div className="progress-bottom">
                    <span>
                      {exportProgress.phase === 'render' && `Frame ${exportProgress.frame} of ${exportProgress.totalFrames}`}
                      {exportProgress.phase === 'audio' && 'Music bed encoding'}
                      {exportProgress.phase === 'mux' && 'Writing the file'}
                      {exportProgress.phase === 'fallback' && 'Real-time recording in progress'}
                    </span>
                    <button type="button" className="btn btn-ghost btn-small" onClick={handleCancelExport}>Cancel</button>
                  </div>
                </div>
              )}

              {exportError && (
                <div className="notice notice-warn" role="alert">
                  <Icon name="alert" size={16} />
                  <p>{exportError}</p>
                </div>
              )}

              {exportResult && (
                <div className="result-card">
                  <div className="result-head">
                    <span className="result-icon"><Icon name="check" size={18} /></span>
                    <div>
                      <h3>Your cut is ready</h3>
                      <p>
                        {exportResult.container.toUpperCase()} · {exportResult.width}×{exportResult.height} · {exportResult.fps} fps · {formatBytes(exportResult.blob.size)} ·{' '}
                        {exportResult.hasAudio ? 'music included' : 'no audio track'}
                      </p>
                    </div>
                  </div>
                  {resultUrl && (
                    <video className="result-video" src={resultUrl} controls playsInline preload="metadata" aria-label="Rendered video preview" />
                  )}
                  {exportResult.note && (
                    <div className="notice notice-soft">
                      <Icon name="alert" size={16} />
                      <p>{exportResult.note}</p>
                    </div>
                  )}
                  <button type="button" className="btn btn-gold btn-full btn-large" onClick={handleDownload}>
                    <Icon name="download" size={18} /> Download {exportResult.filename}
                  </button>
                  <p className="field-note center-note">The file is in your browser. Save it to your phone or laptop with the button above.</p>
                </div>
              )}
            </section>
          </div>

          <div className="editor-col">
            <section className="panel editor-panel">
              <div className="panel-heading">
                <div>
                  <p className="step-label">Director’s plan</p>
                  <h2>Shape the cut</h2>
                </div>
                <span className="count-pill">Edits show live</span>
              </div>

              <div className="editor-section">
                <h3 className="editor-title"><Icon name="sliders" size={16} /> Format &amp; timing</h3>
                <div className="segmented segmented-wide" role="group" aria-label="Aspect ratio">
                  {aspectSegment.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={plan.aspect === item.id ? 'is-active' : ''}
                      onClick={() => {
                        stageRef.current?.pause();
                        updatePlan((current) => setPlanAspect(current, item.id));
                      }}
                      disabled={exporting}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <div className="inline-control-row">
                  <label className="mini-field">
                    <span>Target length</span>
                    <div className="unit-input">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={2}
                        max={180}
                        step={1}
                        value={targetText}
                        onChange={(event) => setTargetText(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') applyFit();
                        }}
                        disabled={exporting}
                        aria-label="Target length in seconds"
                      />
                      <span>s</span>
                    </div>
                  </label>
                  <button type="button" className="btn btn-ghost btn-small fit-btn" onClick={applyFit} disabled={exporting}>
                    <Icon name="refresh" size={15} /> Fit cuts
                  </button>
                  <span className="timing-actual">Timeline: {formatTime(duration, 1)}</span>
                </div>
                {targetError && <p className="field-error">{targetError}</p>}
                {plan.beatCuts && (
                  <p className="field-note">Beat grid: {plan.bpm} BPM · one beat = {(60 / plan.bpm).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}s. Cuts land on the grid.</p>
                )}
                <div className="toggle-row">
                  <label className="switch-row">
                    <input type="checkbox" checked={plan.beatCuts} onChange={(event) => handleBeatToggle(event.target.checked)} disabled={exporting} />
                    <span className="switch-ui" aria-hidden="true" />
                    <span>Beat cuts</span>
                  </label>
                  <label className="switch-row">
                    <input type="checkbox" checked={plan.watermark} onChange={(event) => updatePlan((current) => ({ ...current, watermark: event.target.checked }))} disabled={exporting} />
                    <span className="switch-ui" aria-hidden="true" />
                    <span>Brand mark</span>
                  </label>
                </div>
              </div>

              <div className="editor-section">
                <div className="editor-title-row">
                  <h3 className="editor-title"><Icon name="camera" size={16} /> Scenes &amp; camera</h3>
                  <span className="tiny-label">{plan.scenes.length} clips in order</span>
                </div>
                <div className="scene-list">
                  {plan.scenes.map((scene, index) => (
                    <SceneCard
                      key={scene.id}
                      scene={scene}
                      index={index}
                      total={plan.scenes.length}
                      media={assetsMap.get(scene.mediaId)}
                      disabled={exporting}
                      onDuration={(id, value) => updatePlan((current) => changeSceneDuration(current, id, value))}
                      onMotion={(id, move) => updatePlan((current) => setSceneMotion(current, id, move))}
                      onMove={(id, dir) => updatePlan((current) => moveScene(current, id, dir))}
                      onRemove={(id) => {
                        updatePlan((current) => removeScene(current, id));
                        notify('Scene removed. Remaining cuts closed up.');
                      }}
                    />
                  ))}
                </div>
                <label className="range-field">
                  <span>Camera move strength <strong>{Math.round(plan.motionStrength * 100)}%</strong></span>
                  <input
                    type="range"
                    min={0.25}
                    max={1.2}
                    step={0.05}
                    value={plan.motionStrength}
                    onChange={(event) => handleMotionStrength(Number(event.target.value))}
                    disabled={exporting}
                  />
                </label>
                <p className="field-note">Moves are applied as real frame transforms to every clip and photo: push in, pull out, orbit, whip pan, handheld and dolly zoom.</p>
              </div>

              <div className="editor-section">
                <h3 className="editor-title"><Icon name="music" size={16} /> Sound &amp; colour</h3>
                <div className="field-row">
                  <label className="field">
                    <span>Music bed</span>
                    <select value={plan.music} onChange={(event) => handleMusicChange(event.target.value as MusicId)} disabled={exporting}>
                      {musicOptions.map((id) => (
                        <option key={id} value={id}>{MUSIC_META[id].name}</option>
                      ))}
                    </select>
                    <em className="field-help">{MUSIC_META[plan.music].note}</em>
                  </label>
                  <label className="field">
                    <span>Colour look</span>
                    <select value={plan.look} onChange={(event) => updatePlan((current) => ({ ...current, look: event.target.value as LookId }))} disabled={exporting}>
                      {lookIds.map((id) => (
                        <option key={id} value={id}>{LOOK_META[id].name}</option>
                      ))}
                    </select>
                    <em className="field-help">{LOOK_META[plan.look].note}</em>
                  </label>
                </div>
                <div className="field-row">
                  <label className="range-field">
                    <span>Music volume <strong>{Math.round(plan.musicVolume * 100)}%</strong></span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={plan.musicVolume}
                      onChange={(event) => updatePlan((current) => ({ ...current, musicVolume: Number(event.target.value) }))}
                      disabled={exporting || plan.music === 'none'}
                    />
                  </label>
                  <label className="range-field">
                    <span>Look intensity <strong>{Math.round(plan.lookIntensity * 100)}%</strong></span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={plan.lookIntensity}
                      onChange={(event) => updatePlan((current) => ({ ...current, lookIntensity: Number(event.target.value) }))}
                      disabled={exporting || plan.look === 'none'}
                    />
                  </label>
                </div>
                <div className="field">
                  <span>Caption style</span>
                  <div className="segmented segmented-wide" role="group" aria-label="Caption style">
                    {captionStyles.map((style) => (
                      <button
                        key={style}
                        type="button"
                        className={plan.captionStyle === style ? 'is-active' : ''}
                        onClick={() => updatePlan((current) => ({ ...current, captionStyle: style }))}
                        disabled={exporting}
                      >
                        {CAPTION_STYLE_META[style]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="editor-section">
                <div className="editor-title-row">
                  <h3 className="editor-title"><Icon name="text" size={16} /> Captions</h3>
                  <div className="title-actions">
                    <button type="button" className="btn btn-ghost btn-small" onClick={addCaptionAtPlayhead} disabled={exporting}>
                      <Icon name="plus" size={15} /> Add at playhead
                    </button>
                    <button
                      type="button"
                      className={`btn btn-small ${dictating ? 'btn-live' : 'btn-ghost'}`}
                      onClick={startDictation}
                      disabled={exporting || !speechSupported}
                      title={speechSupported ? 'Listen through your microphone and add captions at the playhead' : 'Speech recognition is not available in this browser'}
                    >
                      <Icon name={dictating ? 'stop' : 'mic'} size={15} /> {dictating ? 'Stop dictation' : 'Dictate (mic)'}
                    </button>
                  </div>
                </div>
                {!speechSupported && (
                  <p className="field-note">Speech recognition is not available in this browser. Type your captions by hand below.</p>
                )}
                {speechSupported && (
                  <p className="field-note">
                    Dictation uses your microphone and the browser’s speech service while the cut plays. Captions land at the playhead. You can also type or edit every line.
                  </p>
                )}
                {dictating && (
                  <div className="dictation-live" role="status" aria-live="polite">
                    <span className="live-dot" /> Listening… {interim || 'Speak clearly into your microphone.'}
                  </div>
                )}
                {speechError && (
                  <div className="notice notice-warn" role="alert">
                    <Icon name="alert" size={16} />
                    <p>{speechError}</p>
                  </div>
                )}
                {plan.captionsDraft && (
                  <div className="notice notice-soft">
                    <Icon name="sparkles" size={16} />
                    <p>These are draft title captions from your brief and file names. Edit them, or dictate the real speech. They are burned into the render.</p>
                  </div>
                )}
                {plan.captions.length === 0 ? (
                  <p className="empty-note">No captions yet. Add one at the playhead, dictate with the mic, or put your lines in the caption script and re-plan.</p>
                ) : (
                  <div className="cue-list">
                    {plan.captions.map((cue, index) => (
                      <div className="cue-card" key={cue.id}>
                        <div className="cue-top">
                          <span className="cue-index">Caption {String(index + 1).padStart(2, '0')}</span>
                          <button type="button" className="icon-btn icon-btn-small danger-hover" onClick={() => removeCaption(cue.id)} disabled={exporting} aria-label={`Remove caption ${index + 1}`} title="Remove caption">
                            <Icon name="trash" size={15} />
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={cue.text}
                          onChange={(event) => updateCaptionText(cue.id, event.target.value)}
                          disabled={exporting}
                          placeholder="Type the spoken line"
                          aria-label={`Caption ${index + 1} text`}
                        />
                        <div className="time-pair">
                          <label className="mini-field">
                            <span>Start</span>
                            <div className="unit-input">
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                max={duration}
                                step={0.1}
                                value={round2(cue.start)}
                                onChange={(event) => updateCaptionTime(cue.id, 'start', Number(event.target.value))}
                                disabled={exporting}
                                aria-label={`Caption ${index + 1} start time`}
                              />
                              <span>s</span>
                            </div>
                          </label>
                          <label className="mini-field">
                            <span>End</span>
                            <div className="unit-input">
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                max={duration}
                                step={0.1}
                                value={round2(cue.end)}
                                onChange={(event) => updateCaptionTime(cue.id, 'end', Number(event.target.value))}
                                disabled={exporting}
                                aria-label={`Caption ${index + 1} end time`}
                              />
                              <span>s</span>
                            </div>
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="editor-section">
                <div className="editor-title-row">
                  <h3 className="editor-title"><Icon name="text" size={16} /> Text overlays</h3>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => {
                      updatePlan((current) => addOverlay(current, stageRef.current?.getTime() ?? 0));
                      notify('Text overlay added at the playhead');
                    }}
                    disabled={exporting}
                  >
                    <Icon name="plus" size={15} /> Add overlay
                  </button>
                </div>
                {plan.overlays.length === 0 ? (
                  <p className="empty-note">No text overlays. Add a title, a bold line or a small tag.</p>
                ) : (
                  <div className="cue-list">
                    {plan.overlays.map((overlay, index) => (
                      <div className="cue-card" key={overlay.id}>
                        <div className="cue-top">
                          <span className="cue-index">Overlay {String(index + 1).padStart(2, '0')}</span>
                          <button type="button" className="icon-btn icon-btn-small danger-hover" onClick={() => removeOverlay(overlay.id)} disabled={exporting} aria-label={`Remove overlay ${index + 1}`} title="Remove overlay">
                            <Icon name="trash" size={15} />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={overlay.text}
                          onChange={(event) => updateOverlay(overlay.id, { text: event.target.value })}
                          disabled={exporting}
                          placeholder="Overlay text"
                          aria-label={`Overlay ${index + 1} text`}
                        />
                        <div className="time-pair time-pair-three">
                          <label className="mini-field">
                            <span>Start</span>
                            <div className="unit-input">
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                max={duration}
                                step={0.1}
                                value={round2(overlay.start)}
                                onChange={(event) => updateOverlayTime(overlay.id, 'start', Number(event.target.value))}
                                disabled={exporting}
                                aria-label={`Overlay ${index + 1} start time`}
                              />
                              <span>s</span>
                            </div>
                          </label>
                          <label className="mini-field">
                            <span>End</span>
                            <div className="unit-input">
                              <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                max={duration}
                                step={0.1}
                                value={round2(overlay.end)}
                                onChange={(event) => updateOverlayTime(overlay.id, 'end', Number(event.target.value))}
                                disabled={exporting}
                                aria-label={`Overlay ${index + 1} end time`}
                              />
                              <span>s</span>
                            </div>
                          </label>
                          <label className="mini-field">
                            <span>Position</span>
                            <select
                              value={overlay.position}
                              onChange={(event) => updateOverlay(overlay.id, { position: event.target.value as OverlayPosition })}
                              disabled={exporting}
                              aria-label={`Overlay ${index + 1} position`}
                            >
                              <option value="center">Centre</option>
                              <option value="top">Top</option>
                              <option value="lower">Lower third</option>
                            </select>
                          </label>
                        </div>
                        <label className="mini-field">
                          <span>Style</span>
                          <select
                            value={overlay.style}
                            onChange={(event) => updateOverlay(overlay.id, { style: event.target.value as OverlayStyle })}
                            disabled={exporting}
                            aria-label={`Overlay ${index + 1} style`}
                          >
                            <option value="title">Editorial title</option>
                            <option value="bold">Bold gold caps</option>
                            <option value="tag">Small tag</option>
                          </select>
                        </label>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {!plan && (
        <section className="panel empty-plan-panel">
          <div className="empty-plan-art" aria-hidden="true">
            <span className="empty-frame empty-frame-one" />
            <span className="empty-frame empty-frame-two" />
            <span className="empty-frame empty-frame-three" />
            <span className="empty-play"><Icon name="play" size={22} /></span>
          </div>
          <div>
            <p className="step-label">After you plan</p>
            <h2>Your plan appears here</h2>
            <p>
              The agent will list the clip order, every cut time, captions, text overlays, music, colour look and aspect ratio. You can change each
              part, watch the live preview, then render a real video file.
            </p>
            <ul className="tick-list">
              <li><Icon name="check" size={15} /> Cuts snap to the beat when you ask for beat cuts.</li>
              <li><Icon name="check" size={15} /> Camera moves preview on the real frame before export.</li>
              <li><Icon name="check" size={15} /> Export writes H.264 MP4 on device, or WebM when a browser has no MP4 encoder.</li>
            </ul>
          </div>
        </section>
      )}
    </div>
  );
}
