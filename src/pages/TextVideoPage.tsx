import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  Aspect,
  ExportProgress,
  ExportQuality,
  ExportResult,
  MediaItem,
  MusicId,
  T2VPlan,
  T2VVisual,
} from '../types';
import { assetRuntime, loadMediaFiles } from '../lib/media';
import { MUSIC_META } from '../lib/planner';
import { drawT2VFrame, exportSize, t2vDuration } from '../lib/render';
import { exportVideo, probeExportSupport } from '../lib/export';
import { planStoryboard } from '../lib/story';
import { clamp, errorMessage, formatBytes, formatTime, slugify } from '../lib/utils';
import { Icon } from '../components/Icon';
import { StagePreview } from '../components/StagePreview';
import type { StageHandle } from '../components/StagePreview';

export interface T2VSeed {
  id: number;
  text: string;
}

interface TextVideoPageProps {
  active: boolean;
  notify: (message: string) => void;
  seed: T2VSeed | null;
  settings: AppSettings;
  onOpenSettings: () => void;
}

const SAMPLE_SCRIPTS: { label: string; text: string }[] = [
  {
    label: 'Swakopmund after dark',
    text: 'The coast goes quiet\nThe city turns gold\nThis is Swakopmund after dark\nShot on location. Cut with care\nFollow the gold',
  },
  {
    label: 'Phone editing tip',
    text: 'Stop editing like it is 2019\nThree moves change everything\nCut on the beat\nPush in on the detail\nSave this for your next reel',
  },
  {
    label: 'Namibia road film',
    text: 'Some places do not need a filter\nThe light does the work\nNamibia, from the road\nCome closer',
  },
];

const VISUAL_OPTIONS: { id: T2VVisual; name: string; note: string; swatch: string }[] = [
  { id: 'gold-noir', name: 'Gold Noir', note: 'Black · gold · serif', swatch: 'linear-gradient(135deg, #0b0a09 20%, #5a3a12 75%, #f0b552)' },
  { id: 'midnight', name: 'Midnight', note: 'Deep blue · heavy sans', swatch: 'linear-gradient(135deg, #050b17 15%, #14386d 65%, #6aaeff)' },
  { id: 'ivory', name: 'Ivory', note: 'Paper · editorial serif', swatch: 'linear-gradient(135deg, #f6efe2 15%, #e3d1b3 65%, #a4650f)' },
  { id: 'ember', name: 'Ember', note: 'Burnt orange · bold', swatch: 'linear-gradient(135deg, #160805 10%, #6a240d 60%, #ff8a4c)' },
];

const VARIANT_NAMES = ['Sun arcs', 'Perspective grid', 'Layered waves', 'Light beam', 'Geometric blocks', 'Flowing ribbons'];

const LENGTH_OPTIONS = [10, 15, 20, 30];
const MUSIC_OPTIONS: MusicId[] = ['none', 'gold-rise', 'midnight-pulse', 'afro-groove', 'soft-focus'];
const ASPECT_OPTIONS: { id: Aspect; label: string }[] = [
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '16:9', label: '16:9' },
];

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.name);
}

function kindLabel(kind: T2VPlan['scenes'][number]['kind']): string {
  if (kind === 'kinetic') return 'Kinetic type';
  if (kind === 'motion') return 'Motion backdrop';
  if (kind === 'photo') return 'Photo · Ken Burns';
  return 'End card';
}

export function TextVideoPage({ active, notify, seed, settings, onOpenSettings }: TextVideoPageProps) {
  const [script, setScript] = useState(SAMPLE_SCRIPTS[0].text);
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [duration, setDuration] = useState(15);
  const [visual, setVisual] = useState<T2VVisual>('gold-noir');
  const [music, setMusic] = useState<MusicId>('gold-rise');
  const [endText, setEndText] = useState('FOLLOW THE GOLD');
  const [photos, setPhotos] = useState<MediaItem[]>([]);
  const [photoErrors, setPhotoErrors] = useState<string[]>([]);
  const [photoAdding, setPhotoAdding] = useState(false);
  const [photoDragging, setPhotoDragging] = useState(false);
  const [stalePhotos, setStalePhotos] = useState(false);
  const [plan, setPlan] = useState<T2VPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);

  const [exportQuality, setExportQuality] = useState<ExportQuality>('hd');
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSupport, setExportSupport] = useState<{ h264: boolean; recorder: boolean } | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  const stageRef = useRef<StageHandle>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const photosRef = useRef<MediaItem[]>([]);
  photosRef.current = photos;
  const planRef = useRef<T2VPlan | null>(null);
  planRef.current = plan;
  const inputRef = useRef({ script, aspect, duration, visual, music, endText });
  inputRef.current = { script, aspect, duration, visual, music, endText };

  const total = plan ? t2vDuration(plan) : 0;
  const dims = plan ? exportSize(plan.aspect, exportQuality) : null;
  const photosMap = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const firstVisual = plan?.scenes.find((s) => s.kind !== 'end')?.visual ?? visual;
  const savedVideoKeys = [settings.videoModels.runway, settings.videoModels.luma, settings.videoModels.kling].filter((v) => v.trim()).length;

  useEffect(() => {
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

  useEffect(() => {
    if (!exportResult) {
      setResultUrl(null);
      return;
    }
    const url = URL.createObjectURL(exportResult.blob);
    setResultUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [exportResult]);

  useEffect(() => {
    if (!active) {
      stageRef.current?.pause();
      exportAbortRef.current?.abort();
    }
  }, [active]);

  // A script sent from the Content Agent arrives here.
  useEffect(() => {
    if (!seed) return;
    stageRef.current?.pause();
    setScript(seed.text);
    setPlan(null);
    setStalePhotos(false);
    setPlanError(null);
    setExportResult(null);
    setExportError(null);
    setExportProgress(null);
    notify('Script loaded from the Content Agent. Press Storyboard the film.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed?.id]);

  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      photosRef.current.forEach((p) => {
        assetRuntime.remove(p.id);
        URL.revokeObjectURL(p.url);
      });
    };
  }, []);

  const clearExportState = () => {
    setExportResult(null);
    setExportError(null);
    setExportProgress(null);
  };

  const updatePlan = useCallback((updater: (current: T2VPlan) => T2VPlan) => {
    setPlan((prev) => (prev ? updater(prev) : prev));
    setExportResult(null);
    setExportError(null);
    setExportProgress(null);
  }, []);

  const rebuild = (next: { aspect?: Aspect; duration?: number; scriptText?: string; visualId?: T2VVisual; musicId?: MusicId; end?: string }) => {
    if (!planRef.current) return;
    const current = inputRef.current;
    try {
      const nextPlan = planStoryboard({
        text: next.scriptText ?? current.script,
        aspect: next.aspect ?? current.aspect,
        duration: next.duration ?? current.duration,
        visual: next.visualId ?? current.visual,
        photos: photosRef.current,
        music: next.musicId ?? current.music,
        endText: next.end ?? current.endText,
      });
      setPlan(nextPlan);
      setStalePhotos(false);
      setPlanError(null);
      clearExportState();
      window.setTimeout(() => stageRef.current?.seekTo(0), 60);
    } catch (error) {
      setPlanError(errorMessage(error));
    }
  };

  const handleStoryboard = () => {
    if (planning) return;
    setPlanError(null);
    if (!script.trim()) {
      setPlanError('Write a script, a few lines, or one idea first.');
      return;
    }
    setPlanning(true);
    window.setTimeout(() => {
      try {
        stageRef.current?.pause();
        const current = inputRef.current;
        const next = planStoryboard({
          text: current.script,
          aspect: current.aspect,
          duration: current.duration,
          visual: current.visual,
          photos: photosRef.current,
          music: current.music,
          endText: current.endText,
        });
        setPlan(next);
        setStalePhotos(false);
        clearExportState();
        notify('Storyboard ready. Preview it, then render.');
        window.setTimeout(() => {
          stageRef.current?.seekTo(0);
          if (window.innerWidth < 980) workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      } catch (error) {
        setPlanError(errorMessage(error));
      } finally {
        setPlanning(false);
      }
    }, 20);
  };

  const handleFiles = async (files: File[]) => {
    if (!files.length || photoAdding) return;
    setPhotoAdding(true);
    setPhotoErrors([]);
    try {
      const imageFiles = files.filter(isImageFile);
      const skipped = files.length - imageFiles.length;
      const errors: string[] = [];
      if (skipped > 0) errors.push(`${skipped} file(s) skipped. Only still photos can be added here; use the Editing Agent for video clips.`);
      const room = Math.max(0, 6 - photos.length);
      if (imageFiles.length > room) errors.push(`You can add up to 6 photos. ${imageFiles.length - room} file(s) were skipped.`);
      const accepted = imageFiles.slice(0, room);
      if (accepted.length) {
        const result = await loadMediaFiles(accepted, photos.length);
        const newPhotos = result.items.filter((item) => item.kind === 'image');
        result.items.filter((item) => item.kind !== 'image').forEach((item) => URL.revokeObjectURL(item.url));
        errors.push(...result.errors);
        if (newPhotos.length) {
          newPhotos.forEach((item) => assetRuntime.add(item));
          setPhotos((prev) => [...prev, ...newPhotos]);
          if (planRef.current) setStalePhotos(true);
          notify(`${newPhotos.length} photo${newPhotos.length === 1 ? '' : 's'} added`);
        }
      }
      setPhotoErrors(errors);
    } catch (error) {
      setPhotoErrors([errorMessage(error)]);
    } finally {
      setPhotoAdding(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const removePhoto = (id: string) => {
    const item = photos.find((p) => p.id === id);
    if (!item) return;
    assetRuntime.remove(id);
    URL.revokeObjectURL(item.url);
    const next = photos.filter((p) => p.id !== id);
    setPhotos(next);
    if (planRef.current) {
      setPlan(null);
      setStalePhotos(false);
      clearExportState();
      notify('Photo removed. Storyboard the film again.');
    } else {
      notify('Photo removed');
    }
  };

  const handleAspectChange = (value: Aspect) => {
    stageRef.current?.pause();
    setAspect(value);
    if (planRef.current) {
      rebuild({ aspect: value });
      notify(`Storyboard rebuilt for ${value}.`);
    }
  };

  const handleDurationChange = (value: number) => {
    stageRef.current?.pause();
    setDuration(value);
    if (planRef.current) {
      rebuild({ duration: value });
      notify(`Storyboard rebuilt for ${value} seconds.`);
    }
  };

  const handleVisualChange = (value: T2VVisual) => {
    setVisual(value);
    if (planRef.current) {
      updatePlan((current) => ({ ...current, scenes: current.scenes.map((s) => ({ ...s, visual: value })) }));
    }
  };

  const handleMusicChange = (value: MusicId) => {
    setMusic(value);
    if (planRef.current) {
      updatePlan((current) => ({ ...current, music: value, bpm: MUSIC_META[value].bpm }));
    }
  };

  const handleEndTextChange = (value: string) => {
    setEndText(value);
    if (planRef.current) {
      updatePlan((current) => ({
        ...current,
        scenes: current.scenes.map((s) => (s.kind === 'end' ? { ...s, text: value } : s)),
      }));
    }
  };

  const updateSceneText = (id: string, text: string) => {
    updatePlan((current) => ({ ...current, scenes: current.scenes.map((s) => (s.id === id ? { ...s, text } : s)) }));
  };

  const handleExport = async () => {
    if (!plan || exporting) return;
    const currentPlan = plan;
    const totalSeconds = t2vDuration(currentPlan);
    const size = exportSize(currentPlan.aspect, exportQuality);
    const fps = 30;
    stageRef.current?.pause();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportProgress({ phase: 'render', frame: 0, totalFrames: Math.round(totalSeconds * fps), ratio: 0, message: 'Preparing the render' });
    try {
      if (document.fonts?.ready) await document.fonts.ready;
      const baseName = `dionstudios-text-film-${currentPlan.aspect.replace(':', 'x')}`;
      const result = await exportVideo({
        width: size.width,
        height: size.height,
        fps,
        duration: totalSeconds,
        filenameBase: baseName,
        audio: { style: currentPlan.music, volume: currentPlan.musicVolume, bpm: currentPlan.bpm },
        signal: controller.signal,
        onProgress: (progress) => setExportProgress(progress),
        drawFrame: (ctx, t) => drawT2VFrame(ctx, currentPlan, t),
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

  const handleDownload = () => {
    if (!exportResult) return;
    const url = URL.createObjectURL(exportResult.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportResult.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    notify(`Download started: ${exportResult.filename}`);
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  return (
    <div className="page t2v-page">
      <section className="page-hero">
        <p className="eyebrow"><span>03</span> Text → Video</p>
        <h1>
          Type a script.
          <br />
          <em>Watch it become a film.</em>
        </h1>
        <p className="lede">
          DionStudios makes real video from your words on this device: kinetic typography, generated backdrops, canvas motion scenes and Ken Burns
          moves on your own photos. It is not an AI video model, and it does not pretend to be one.
        </p>
        <div className="hero-facts">
          <span><Icon name="lock" size={14} /> No AI model is called</span>
          <span><Icon name="text" size={14} /> Typography, motion and photos render locally</span>
          <span><Icon name="film" size={14} /> Real downloadable video file</span>
        </div>
      </section>

      <section className="panel t2v-brief" aria-labelledby="t2v-brief-heading">
        <div className="panel-heading">
          <div>
            <p className="step-label">Step 01</p>
            <h2 id="t2v-brief-heading">Script &amp; look</h2>
          </div>
          <span className="agent-chip"><Icon name="text" size={14} /> Local film maker</span>
        </div>

        <div className="t2v-brief-grid">
          <div className="t2v-script-col">
            <div className="chip-row" aria-label="Sample scripts">
              {SAMPLE_SCRIPTS.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  className="chip"
                  onClick={() => {
                    setScript(sample.text);
                    setPlanError(null);
                    notify('Sample script loaded');
                  }}
                >
                  {sample.label}
                </button>
              ))}
            </div>
            <label className="field">
              <span>Your script or idea <em>one line per scene, or a paragraph</em></span>
              <textarea
                rows={7}
                value={script}
                onChange={(event) => setScript(event.target.value)}
                placeholder={'The coast goes quiet\nThe city turns gold\nThis is Swakopmund after dark\nFollow the gold'}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') handleStoryboard();
                }}
              />
            </label>
            <p className="field-note">Long lines split into short type scenes. Sentences get broken into readable beats. Up to nine text scenes plus an end card.</p>
            <label className="field">
              <span>End card line</span>
              <input type="text" value={endText} maxLength={40} onChange={(event) => handleEndTextChange(event.target.value)} placeholder="FOLLOW THE GOLD" />
            </label>
          </div>

          <div className="t2v-options-col">
            <div className="field-row">
              <div className="field">
                <span>Format</span>
                <div className="segmented segmented-wide" role="group" aria-label="Aspect ratio">
                  {ASPECT_OPTIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={aspect === item.id ? 'is-active' : ''}
                      onClick={() => handleAspectChange(item.id)}
                      disabled={exporting}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="field">
                <span>Length</span>
                <select value={duration} onChange={(event) => handleDurationChange(Number(event.target.value))} disabled={exporting}>
                  {LENGTH_OPTIONS.map((value) => (
                    <option key={value} value={value}>{value} seconds</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="field">
              <span>Look</span>
              <div className="style-picker" role="group" aria-label="Visual style">
                {VISUAL_OPTIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`style-option ${visual === item.id ? 'is-active' : ''}`}
                    onClick={() => handleVisualChange(item.id)}
                    disabled={exporting}
                    aria-pressed={visual === item.id}
                  >
                    <span className="style-swatch" style={{ background: item.swatch }} />
                    <span className="style-name">{item.name}</span>
                    <span className="style-note">{item.note}</span>
                  </button>
                ))}
              </div>
            </div>

            <label className="field">
              <span>Sound</span>
              <select value={music} onChange={(event) => handleMusicChange(event.target.value as MusicId)} disabled={exporting}>
                {MUSIC_OPTIONS.map((id) => (
                  <option key={id} value={id}>{MUSIC_META[id].name} — {MUSIC_META[id].note}</option>
                ))}
              </select>
            </label>

            <div className="field">
              <span>Your photos <em>optional · up to 6</em></span>
              <input
                ref={photoInputRef}
                id="t2v-photo-input"
                type="file"
                accept="image/*"
                multiple
                className="visually-hidden"
                onChange={(event) => {
                  const files = event.target.files ? Array.from(event.target.files) : [];
                  void handleFiles(files);
                }}
              />
              <div
                className={`photo-drop ${photoDragging ? 'is-dragging' : ''}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setPhotoDragging(true);
                }}
                onDragLeave={() => setPhotoDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setPhotoDragging(false);
                  void handleFiles(Array.from(event.dataTransfer.files));
                }}
                onClick={() => photoInputRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    photoInputRef.current?.click();
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label="Add photos for Ken Burns scenes"
              >
                <Icon name={photoAdding ? 'refresh' : 'image'} size={20} />
                <span>{photoAdding ? 'Reading photos…' : photos.length ? 'Add more photos' : 'Add photos for Ken Burns scenes'}</span>
              </div>
              <p className="field-note">Photos take every second scene with a real camera move. With no photos, generated motion scenes fill those beats.</p>
              {photos.length > 0 && (
                <div className="photo-strip">
                  {photos.map((photo) => (
                    <div className="photo-tile" key={photo.id}>
                      <img src={photo.poster ?? photo.url} alt="" />
                      <button type="button" className="photo-remove" onClick={() => removePhoto(photo.id)} aria-label={`Remove ${photo.name}`} title="Remove photo">
                        <Icon name="close" size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {photoErrors.length > 0 && (
                <div className="notice notice-warn" role="alert">
                  <Icon name="alert" size={16} />
                  <div>
                    {photoErrors.map((message, index) => (
                      <p key={index}>{message}</p>
                    ))}
                  </div>
                </div>
              )}
              {plan && stalePhotos && (
                <div className="notice notice-info">
                  <Icon name="refresh" size={16} />
                  <p>Photos changed after storyboarding. Rebuild to use the new set.</p>
                  <button type="button" className="btn btn-ghost btn-small" onClick={handleStoryboard}>Storyboard again</button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="t2v-honesty">
          <div className="honesty-icon"><Icon name="alert" size={18} /></div>
          <div>
            <h3>What this makes — and what it does not</h3>
            <p>
              This path writes real video from your script using typography, generated backdrops, canvas motion and your own photos. No prompt is sent
              to an AI video model. Slots for external video models are saved in Settings, but no connector is active yet.
              {savedVideoKeys > 0 ? ` (${savedVideoKeys} reserved key slot${savedVideoKeys === 1 ? '' : 's'} saved on this device — still not connected.)` : ''}
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-small" onClick={onOpenSettings}>
            <Icon name="settings" size={15} /> Video model slots
          </button>
        </div>

        {planError && (
          <div className="notice notice-warn" role="alert">
            <Icon name="alert" size={16} />
            <p>{planError}</p>
          </div>
        )}

        <div className="t2v-submit-row">
          <button type="button" className="btn btn-gold btn-large" onClick={handleStoryboard} disabled={planning || exporting}>
            <Icon name={planning ? 'refresh' : 'sparkles'} size={18} className={planning ? 'spin' : ''} /> {planning ? 'Storyboarding…' : plan ? 'Storyboard again' : 'Storyboard the film'}
          </button>
          <p className="field-note">Nothing renders until you press Render in the preview. Every scene is editable before export.</p>
        </div>
      </section>

      {plan && (
        <div className="studio-workspace t2v-workspace" ref={workspaceRef}>
          <div className="preview-col">
            <section className="panel preview-panel" aria-labelledby="t2v-preview-heading">
              <div className="panel-heading">
                <div>
                  <p className="step-label">Preview</p>
                  <h2 id="t2v-preview-heading">{plan.title}</h2>
                </div>
                <span className="count-pill">{formatTime(total, 1)} · {plan.aspect}</span>
              </div>
              <StagePreview
                ref={stageRef}
                aspect={plan.aspect}
                draw={(ctx, t) => drawT2VFrame(ctx, plan, t)}
                duration={total}
                version={plan}
                music={plan.music}
                musicVolume={plan.musicVolume}
                bpm={plan.bpm}
                ariaLabel="Text film preview"
              />
              <div className="plan-summary-row">
                <span><Icon name="layers" size={14} /> {plan.scenes.length} scenes</span>
                <span><Icon name="image" size={14} /> {plan.scenes.filter((s) => s.kind === 'photo').length} photo moves</span>
                <span><Icon name="music" size={14} /> {MUSIC_META[plan.music].name}</span>
                <span><Icon name="sparkles" size={14} /> {VISUAL_OPTIONS.find((v) => v.id === firstVisual)?.name}</span>
              </div>
            </section>

            <section className="panel export-panel" aria-labelledby="t2v-export-heading">
              <div className="panel-heading">
                <div>
                  <p className="step-label">Export</p>
                  <h2 id="t2v-export-heading">Render the film</h2>
                </div>
                <span className="count-pill">MP4 · 30 fps</span>
              </div>

              <div className="export-row">
                <div className="segmented" role="group" aria-label="Export quality">
                  <button type="button" className={exportQuality === 'hd' ? 'is-active' : ''} onClick={() => setExportQuality('hd')} disabled={exporting}>
                    Fast · 720p
                  </button>
                  <button type="button" className={exportQuality === 'full' ? 'is-active' : ''} onClick={() => setExportQuality('full')} disabled={exporting}>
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
                      <h3>Your film is ready</h3>
                      <p>
                        {exportResult.container.toUpperCase()} · {exportResult.width}×{exportResult.height} · {exportResult.fps} fps · {formatBytes(exportResult.blob.size)} ·{' '}
                        {exportResult.hasAudio ? 'music included' : 'no audio track'}
                      </p>
                    </div>
                  </div>
                  {resultUrl && (
                    <video className="result-video" src={resultUrl} controls playsInline preload="metadata" aria-label="Rendered text film preview" />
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
                  <p className="step-label">Storyboard</p>
                  <h2>Scenes &amp; words</h2>
                </div>
                <span className="count-pill">Edits show live</span>
              </div>
              <p className="field-note storyboard-note">Edit any line and the preview updates. To change the format, length or the script itself, press “Storyboard again” above.</p>
              <div className="storyboard-list">
                {plan.scenes.map((scene, index) => {
                  const photo = scene.mediaId ? photosMap.get(scene.mediaId) : undefined;
                  return (
                    <article className={`story-scene story-scene-${scene.kind}`} key={scene.id}>
                      <div className="story-head">
                        <span className="hook-no">{String(index + 1).padStart(2, '0')}</span>
                        <div className="story-title">
                          <strong>{kindLabel(scene.kind)}</strong>
                          <span>
                            {formatTime(scene.start, 2)} → {formatTime(scene.end, 2)}
                            {scene.kind === 'kinetic' && ` · ${VARIANT_NAMES[scene.variant % VARIANT_NAMES.length]}`}
                            {scene.kind === 'motion' && ` · ${VARIANT_NAMES[scene.variant % VARIANT_NAMES.length]}`}
                            {scene.kind === 'photo' && ` · ${scene.motion.replace('-', ' ')}`}
                          </span>
                        </div>
                        {photo && (
                          <div className="story-thumb">
                            <img src={photo.poster ?? photo.url} alt="" />
                          </div>
                        )}
                      </div>
                      {scene.kind === 'end' ? (
                        <div className="story-end-note">
                          <Icon name="sparkles" size={15} /> End card: “{scene.text || 'DionStudios'}” with the brand mark and Swakopmund sign-off.
                        </div>
                      ) : (
                        <textarea
                          rows={2}
                          value={scene.text}
                          onChange={(event) => updateSceneText(scene.id, event.target.value)}
                          disabled={exporting}
                          aria-label={`Scene ${index + 1} text`}
                        />
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
