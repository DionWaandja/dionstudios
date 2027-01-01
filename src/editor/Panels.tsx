import { useEffect, useRef, useState } from 'react';
import type { ExportProgress, ExportResult, MusicId } from '../types';
import { MUSIC_META } from '../lib/planner';
import { Icon } from '../components/Icon';
import { clamp, formatClock, formatTime } from '../lib/utils';
import type { EditorApi } from './api';
import { previewSound } from './audio';
import {
  ASPECTS,
  CAMERA_MOTION_FX,
  EMOJIS,
  FONTS,
  FILTERS,
  SHAPES,
  SOUNDS,
  TEXT_ANIMATIONS,
  TEXT_COLORS,
  TEXT_PRESETS,
  TRANSITIONS,
  applyTextPreset,
  clipSpans,
  durationForSource,
  exportFrameSize,
  soundName,
  transitionName,
} from './presets';
import type { EditorAspect, RampId, StickerClip, TextClip } from './types';
import { DEFAULT_VIDEO_PROVIDER, errorText, type VideoGenAspect, type VideoGenProgress, type VideoGenResolution } from '../lib/videoGen';

/* ---------- Small controls ---------- */

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  fmt?: (v: number) => string;
}) {
  const { label, value, min, max, step, onChange, fmt } = props;
  return (
    <label className="pn-slider">
      <span className="pn-slider-head">
        <span>{label}</span>
        <strong>{fmt ? fmt(value) : value}</strong>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function Seg<T extends string>(props: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; aria?: string }) {
  return (
    <div className="pn-seg" role="group" aria-label={props.aria}>
      {props.options.map((o) => (
        <button key={o.id} type="button" className={props.value === o.id ? 'is-active' : ''} onClick={() => props.onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className={`pn-toggle ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => onChange(!on)}>
      <span className="pn-toggle-dot" />
      {label}
    </button>
  );
}

function NeedClip({ what = 'Select a clip on the timeline first.' }: { what?: string }) {
  return <p className="pn-note pn-empty">{what}</p>;
}

/* ---------- Media ---------- */

export function MediaPanel({ api }: { api: EditorApi }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const clip = api.selectedClip;
  const asset = clip ? api.mediaMap.get(clip.mediaId) : undefined;

  const onFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setBusy(true);
    try {
      await api.addMediaFiles(Array.from(files));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const setCropPreset = (ratio: number | null) => {
    if (!clip || !asset) return;
    if (ratio === null) {
      api.updateClip(clip.id, { crop: { x: 0, y: 0, w: 1, h: 1 } }, 'Crop reset');
      return;
    }
    const sa = asset.width / Math.max(1, asset.height);
    if (sa > ratio) {
      const w = ratio / sa;
      api.updateClip(clip.id, { crop: { x: (1 - w) / 2, y: 0, w, h: 1 } }, 'Crop preset');
    } else {
      const h = sa / ratio;
      api.updateClip(clip.id, { crop: { x: 0, y: (1 - h) / 2, w: 1, h } }, 'Crop preset');
    }
  };

  return (
    <div className="pn-body">
      <div className="pn-actions">
        <button type="button" className="pn-primary" onClick={() => inputRef.current?.click()} disabled={busy}>
          <Icon name="upload" size={17} /> {busy ? 'Loading…' : 'Add videos & photos'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="video/*,image/*"
          multiple
          className="visually-hidden"
          onChange={(e) => void onFiles(e.target.files)}
          aria-label="Add videos and photos from this device"
        />
      </div>
      <p className="pn-note">MP4, WebM and MOV video · JPG, PNG and WebP photos. Files stay on this device.</p>

      {api.media.length > 0 && (
        <div className="pn-grid pn-media-grid">
          {api.media.map((m) => (
            <div key={m.id} className="pn-media-card">
              <div className="pn-media-thumb">
                {m.kind === 'image' ? (
                  <img src={m.url} alt="" />
                ) : (
                  <span className="pn-media-film">
                    <Icon name="film" size={22} />
                    <em>{formatTime(m.duration, 1)}</em>
                  </span>
                )}
              </div>
              <span className="pn-media-name" title={m.name}>
                {m.name}
              </span>
              <button type="button" className="pn-mini" onClick={() => api.addAssetToTimeline(m.id)}>
                + Add to timeline
              </button>
            </div>
          ))}
        </div>
      )}

      {!clip && <NeedClip what="Select a clip on the timeline to crop, rotate, flip and mute it." />}

      {clip && asset && (
        <div className="pn-section">
          <p className="pn-section-title">Selected clip · {clip.name}</p>
          <div className="pn-btn-row">
            <button type="button" className={`pn-chip ${clip.fit === 'fill' ? 'is-active' : ''}`} onClick={() => api.updateClip(clip.id, { fit: 'fill' })}>
              Fill frame
            </button>
            <button type="button" className={`pn-chip ${clip.fit === 'fit' ? 'is-active' : ''}`} onClick={() => api.updateClip(clip.id, { fit: 'fit' })}>
              Fit inside
            </button>
          </div>

          <p className="pn-section-title">Crop</p>
          <div className="pn-btn-row">
            <button type="button" className="pn-chip" onClick={() => setCropPreset(null)}>Full</button>
            <button type="button" className="pn-chip" onClick={() => setCropPreset(1)}>1:1</button>
            <button type="button" className="pn-chip" onClick={() => setCropPreset(4 / 5)}>4:5</button>
            <button type="button" className="pn-chip" onClick={() => setCropPreset(9 / 16)}>9:16</button>
            <button type="button" className="pn-chip" onClick={() => setCropPreset(16 / 9)}>16:9</button>
          </div>
          <Slider label="Crop X" value={Math.round(clip.crop.x * 100)} min={0} max={Math.round((1 - clip.crop.w) * 100)} step={1} onChange={(v) => api.updateClip(clip.id, { crop: { ...clip.crop, x: v / 100 } }, 'Crop X')} fmt={(v) => `${v}%`} />
          <Slider label="Crop Y" value={Math.round(clip.crop.y * 100)} min={0} max={Math.round((1 - clip.crop.h) * 100)} step={1} onChange={(v) => api.updateClip(clip.id, { crop: { ...clip.crop, y: v / 100 } }, 'Crop Y')} fmt={(v) => `${v}%`} />
          <Slider label="Crop width" value={Math.round(clip.crop.w * 100)} min={20} max={100} step={1} onChange={(v) => api.updateClip(clip.id, { crop: { ...clip.crop, w: Math.max(0.2, v / 100), x: Math.min(clip.crop.x, 1 - Math.max(0.2, v / 100)) } }, 'Crop width')} fmt={(v) => `${v}%`} />
          <Slider label="Crop height" value={Math.round(clip.crop.h * 100)} min={20} max={100} step={1} onChange={(v) => api.updateClip(clip.id, { crop: { ...clip.crop, h: Math.max(0.2, v / 100), y: Math.min(clip.crop.y, 1 - Math.max(0.2, v / 100)) } }, 'Crop height')} fmt={(v) => `${v}%`} />

          <p className="pn-section-title">Rotate & flip</p>
          <div className="pn-btn-row">
            <button type="button" className="pn-chip" onClick={() => api.updateClip(clip.id, { rotate: clip.rotate - 90 })}>⟲ Rotate left</button>
            <button type="button" className="pn-chip" onClick={() => api.updateClip(clip.id, { rotate: clip.rotate + 90 })}>⟳ Rotate right</button>
            <button type="button" className={`pn-chip ${clip.flipH ? 'is-active' : ''}`} onClick={() => api.updateClip(clip.id, { flipH: !clip.flipH })}>⇋ Flip H</button>
            <button type="button" className={`pn-chip ${clip.flipV ? 'is-active' : ''}`} onClick={() => api.updateClip(clip.id, { flipV: !clip.flipV })}>⇅ Flip V</button>
          </div>
          <Slider label="Rotation" value={Math.round(clip.rotate)} min={-180} max={180} step={1} onChange={(v) => api.updateClip(clip.id, { rotate: v }, 'Rotate')} fmt={(v) => `${v}°`} />

          <p className="pn-section-title">Background fill</p>
          <div className="pn-btn-row">
            <button type="button" className={`pn-chip ${clip.bgEffect === 'none' ? 'is-active' : ''}`} onClick={() => api.updateClip(clip.id, { bgEffect: 'none' })}>None</button>
            <button type="button" className={`pn-chip ${clip.bgEffect === 'blur' ? 'is-active' : ''}`} onClick={() => api.updateClip(clip.id, { bgEffect: 'blur', fit: 'fit' })}>Blur fill</button>
            <button
              type="button"
              className={`pn-chip ${clip.bgEffect === 'remove' ? 'is-active' : ''}`}
              onClick={() => {
                if (api.bgRemovalSupported) api.updateClip(clip.id, { bgEffect: 'remove', fit: 'fit' });
                else {
                  api.updateClip(clip.id, { bgEffect: 'blur', fit: 'fit' });
                  api.notify('Background removal is not supported in this browser. Blur fill was applied instead.');
                }
              }}
            >
              Remove background
            </button>
          </div>
          <p className="pn-note">
            {api.bgRemovalSupported
              ? 'Background removal uses the on-device segmentation model this browser provides.'
              : 'Background removal is not available in this browser (no on-device segmentation). Use Blur fill: it keeps the full clip and blurs the space around it.'}
          </p>

          {clip.kind === 'video' && (
            <>
              <p className="pn-section-title">Original clip sound</p>
              <Toggle label={clip.muted ? 'Original sound muted' : 'Original sound on'} on={!clip.muted} onChange={(on) => api.updateClip(clip.id, { muted: !on })} />
              <Slider label="Original volume" value={Math.round(clip.volume * 100)} min={0} max={150} step={5} onChange={(v) => api.updateClip(clip.id, { volume: v / 100 }, 'Clip volume')} fmt={(v) => `${v}%`} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- Audio ---------- */

const MUSIC_OPTIONS: MusicId[] = ['gold-rise', 'midnight-pulse', 'afro-groove', 'soft-focus'];

export function AudioPanel({ api }: { api: EditorApi }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const ac = api.selectedAudio;
  const recClock = `${Math.floor(api.recSeconds / 60)}:${String(Math.floor(api.recSeconds % 60)).padStart(2, '0')}`;

  const onFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setBusy(true);
    try {
      await api.addAudioFiles(Array.from(files));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="pn-body">
      <div className="pn-actions">
        <button type="button" className="pn-primary" onClick={() => inputRef.current?.click()} disabled={busy}>
          <Icon name="music" size={17} /> {busy ? 'Reading audio…' : 'Upload music or sound'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.ogg"
          multiple
          className="visually-hidden"
          onChange={(e) => void onFiles(e.target.files)}
          aria-label="Upload music, voice-over or sound effects"
        />
        <button type="button" className={`pn-secondary ${api.recording ? 'is-rec' : ''}`} onClick={() => (api.recording ? api.stopRecording() : api.startRecording())}>
          <Icon name="mic" size={17} /> {api.recording ? `Stop recording · ${recClock}` : 'Record voice-over'}
        </button>
      </div>
      <p className="pn-note">MP3, WAV, M4A and OGG music. The voice recorder uses this device microphone and adds the take at the playhead.</p>

      <p className="pn-section-title">Music made by this app (no copyright, no download)</p>
      <div className="pn-btn-row">
        {MUSIC_OPTIONS.map((m) => (
          <button key={m} type="button" className="pn-chip" onClick={() => api.addMusicTrack(m)}>
            ♫ {MUSIC_META[m].name}
          </button>
        ))}
      </div>

      {api.audioAssets.length > 0 && (
        <>
          <p className="pn-section-title">Your audio</p>
          <div className="pn-list">
            {api.audioAssets.map((a) => (
              <div key={a.id} className="pn-list-row">
                <span className="pn-list-main">
                  <strong>{a.name}</strong>
                  <small>{formatTime(a.duration, 1)}</small>
                </span>
                <button type="button" className="pn-mini" onClick={() => api.addAudioAssetToTimeline(a.id)}>
                  + Add at playhead
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      <p className="pn-note">Transition sounds are added together with a transition in the Transitions tool. They sit on the audio track and can be dragged.</p>

      {!ac && <p className="pn-note pn-empty">Select an audio clip on the timeline to set its volume, start, end and fades.</p>}
      {ac && (
        <div className="pn-section">
          <p className="pn-section-title">Selected audio · {ac.name}</p>
          <Slider label="Volume" value={Math.round(ac.volume * 100)} min={0} max={200} step={5} onChange={(v) => api.commit('Audio volume', (p) => ({ ...p, audio: p.audio.map((a) => (a.id === ac.id ? { ...a, volume: v / 100 } : a)) }))} fmt={(v) => `${v}%`} />
          <Slider label="Fade in" value={Math.round(ac.fadeIn * 10) / 10} min={0} max={5} step={0.1} onChange={(v) => api.commit('Audio fade in', (p) => ({ ...p, audio: p.audio.map((a) => (a.id === ac.id ? { ...a, fadeIn: v } : a)) }))} fmt={(v) => `${v.toFixed(1)}s`} />
          <Slider label="Fade out" value={Math.round(ac.fadeOut * 10) / 10} min={0} max={5} step={0.1} onChange={(v) => api.commit('Audio fade out', (p) => ({ ...p, audio: p.audio.map((a) => (a.id === ac.id ? { ...a, fadeOut: v } : a)) }))} fmt={(v) => `${v.toFixed(1)}s`} />
          <Slider
            label="Start on timeline"
            value={Math.round(ac.timelineStart * 10) / 10}
            min={0}
            max={Math.max(1, Math.round((api.duration + 5) * 10) / 10)}
            step={0.1}
            onChange={(v) => api.commit('Audio move', (p) => ({ ...p, audio: p.audio.map((a) => (a.id === ac.id ? { ...a, timelineStart: v } : a)) }))}
            fmt={(v) => `${v.toFixed(1)}s`}
          />
          <Slider
            label="Trim from start of source"
            value={Math.round(ac.sourceStart * 10) / 10}
            min={0}
            max={Math.max(0.1, Math.round(Math.max(ac.sourceStart, 0) * 10) / 10 + 10)}
            step={0.1}
            onChange={(v) => api.commit('Audio trim', (p) => ({ ...p, audio: p.audio.map((a) => (a.id === ac.id ? { ...a, sourceStart: v } : a)) }))}
            fmt={(v) => `${v.toFixed(1)}s`}
          />
          <Slider
            label="Length"
            value={Math.round(ac.duration * 10) / 10}
            min={0.2}
            max={Math.max(1, Math.round((ac.duration + 30) * 10) / 10)}
            step={0.1}
            onChange={(v) => api.commit('Audio length', (p) => ({ ...p, audio: p.audio.map((a) => (a.id === ac.id ? { ...a, duration: v } : a)) }))}
            fmt={(v) => `${v.toFixed(1)}s`}
          />
          <button
            type="button"
            className="pn-danger"
            onClick={() => {
              api.commit('Remove audio', (p) => ({ ...p, audio: p.audio.filter((a) => a.id !== ac.id) }));
              api.select(null);
            }}
          >
            <Icon name="trash" size={15} /> Remove audio clip
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- Text ---------- */

export function TextPanel({ api }: { api: EditorApi }) {
  const [lines, setLines] = useState('');
  const tx = api.selectedText;
  const upd = (patch: Partial<TextClip>, label = 'Text edit') => {
    if (!tx) return;
    api.commit(label, (p) => ({ ...p, texts: p.texts.map((t) => (t.id === tx.id ? { ...t, ...patch } : t)) }));
  };
  return (
    <div className="pn-body">
      <div className="pn-actions">
        <button type="button" className="pn-primary" onClick={() => api.addText('title')}>
          + Title
        </button>
        <button type="button" className="pn-secondary" onClick={() => api.addText('caption')}>
          + Caption
        </button>
      </div>

      <p className="pn-section-title">Auto captions (browser speech recognition, free, no key)</p>
      <div className="pn-btn-row">
        {api.dictation.supported ? (
          <button type="button" className={`pn-secondary ${api.dictation.active ? 'is-rec' : ''}`} onClick={() => (api.dictation.active ? api.stopDictation() : api.startDictation())}>
            <Icon name="mic" size={16} /> {api.dictation.active ? 'Stop listening' : 'Start auto captions'}
          </button>
        ) : (
          <span className="pn-note">This browser has no speech recognition. Type captions below — manual captions always work.</span>
        )}
      </div>
      {api.dictation.supported && (
        <p className="pn-note">
          Speak or play the video near the microphone. Captions appear at the playhead as you talk. Chrome may send audio to its speech service; no API key is used.
          {api.dictation.active && api.dictation.interim ? ` Hearing: “${api.dictation.interim}”` : ''}
        </p>
      )}
      {api.dictation.error && (
        <p className="pn-note pn-warn" role="alert">
          {api.dictation.error}
        </p>
      )}

      <p className="pn-section-title">Type captions by hand</p>
      <textarea
        className="pn-textarea"
        rows={2}
        placeholder="One caption line per line. Each line becomes a caption at the playhead."
        value={lines}
        onChange={(e) => setLines(e.target.value)}
        aria-label="Caption lines, one per line"
      />
      <button
        type="button"
        className="pn-secondary"
        onClick={() => {
          if (!lines.trim()) {
            api.notify('Type at least one caption line first.');
            return;
          }
          api.addCaptionLines(lines);
          setLines('');
        }}
      >
        Add caption lines
      </button>

      {!tx && <p className="pn-note pn-empty">Select a text clip on the timeline to change its words, style and animation.</p>}
      {tx && (
        <div className="pn-section">
          <p className="pn-section-title">Selected text</p>
          <textarea className="pn-textarea" rows={2} value={tx.text} onChange={(e) => upd({ text: e.target.value }, 'Text words')} aria-label="Text content" />
          <div className="pn-btn-row pn-scroll-row">
            {TEXT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`pn-chip ${tx.preset === p.id ? 'is-active' : ''}`}
                onClick={() => api.commit('Text style', (pr) => ({ ...pr, texts: pr.texts.map((t) => (t.id === tx.id ? applyTextPreset(t, p.id) : t)) }))}
              >
                {p.name}
              </button>
            ))}
          </div>
          <div className="pn-row2">
            <label className="pn-select-wrap">
              <span>Font</span>
              <select
                value={tx.font}
                onChange={(e) => {
                  const f = FONTS.find((x) => x.id === e.target.value);
                  upd({ font: e.target.value, weight: f?.weight ?? tx.weight }, 'Text font');
                }}
                aria-label="Font"
              >
                {FONTS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <Toggle label="UPPERCASE" on={tx.uppercase} onChange={(v) => upd({ uppercase: v })} />
          </div>
          <Slider label="Size" value={Math.round(tx.size * 1000) / 10} min={2.5} max={20} step={0.5} onChange={(v) => upd({ size: v / 100 }, 'Text size')} fmt={(v) => `${v}%`} />
          <div className="pn-swatches">
            <span className="pn-swatch-label">Colour</span>
            {TEXT_COLORS.map((c) => (
              <button key={c} type="button" className={`pn-swatch ${tx.color === c ? 'is-active' : ''}`} style={{ background: c }} onClick={() => upd({ color: c }, 'Text colour')} aria-label={`Text colour ${c}`} />
            ))}
          </div>
          <Slider label="Stroke" value={Math.round(tx.strokeWidth * 1000) / 10} min={0} max={4} step={0.1} onChange={(v) => upd({ strokeWidth: v / 100 }, 'Text stroke')} fmt={(v) => `${v}%`} />
          <div className="pn-swatches">
            <span className="pn-swatch-label">Stroke</span>
            {['#0b0a09', '#ffffff', '#f0b552', '#5a1a1a', '#1a2a5a'].map((c) => (
              <button key={c} type="button" className={`pn-swatch ${tx.strokeColor === c ? 'is-active' : ''}`} style={{ background: c }} onClick={() => upd({ strokeColor: c }, 'Text stroke colour')} aria-label={`Stroke colour ${c}`} />
            ))}
          </div>
          <div className="pn-btn-row">
            <Toggle label="Shadow" on={tx.shadow} onChange={(v) => upd({ shadow: v })} />
            <Toggle label="Box behind" on={tx.box} onChange={(v) => upd({ box: v })} />
          </div>
          <Slider label="Position X" value={Math.round(tx.x * 100)} min={5} max={95} step={1} onChange={(v) => upd({ x: v / 100 }, 'Text X')} fmt={(v) => `${v}%`} />
          <Slider label="Position Y" value={Math.round(tx.y * 100)} min={5} max={95} step={1} onChange={(v) => upd({ y: v / 100 }, 'Text Y')} fmt={(v) => `${v}%`} />
          <Slider
            label="Start"
            value={Math.round(tx.timelineStart * 10) / 10}
            min={0}
            max={Math.max(1, Math.round((api.duration + 5) * 10) / 10)}
            step={0.1}
            onChange={(v) => upd({ timelineStart: v }, 'Text start')}
            fmt={(v) => `${v.toFixed(1)}s`}
          />
          <Slider label="Length" value={Math.round(tx.duration * 10) / 10} min={0.4} max={30} step={0.1} onChange={(v) => upd({ duration: v }, 'Text length')} fmt={(v) => `${v.toFixed(1)}s`} />
          <p className="pn-section-title">Animation</p>
          <div className="pn-btn-row pn-scroll-row">
            {TEXT_ANIMATIONS.map((a) => (
              <button key={a.id} type="button" className={`pn-chip ${tx.animation === a.id ? 'is-active' : ''}`} onClick={() => upd({ animation: a.id }, 'Text animation')}>
                {a.name}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="pn-danger"
            onClick={() => {
              api.commit('Remove text', (p) => ({ ...p, texts: p.texts.filter((t) => t.id !== tx.id) }));
              api.select(null);
            }}
          >
            <Icon name="trash" size={15} /> Remove text clip
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- Stickers ---------- */

export function StickersPanel({ api }: { api: EditorApi }) {
  const st = api.selectedSticker;
  const upd = (patch: Partial<StickerClip>, label = 'Sticker edit') => {
    if (!st) return;
    api.commit(label, (p) => ({ ...p, stickers: p.stickers.map((s) => (s.id === st.id ? { ...s, ...patch } : s)) }));
  };
  return (
    <div className="pn-body">
      <p className="pn-section-title">Shapes (drawn on canvas)</p>
      <div className="pn-grid pn-sticker-grid">
        {SHAPES.map((s) => (
          <button key={s.id} type="button" className="pn-sticker-btn" onClick={() => api.addSticker('shape', s.id)} title={s.name}>
            {s.text ? (
              <span className="pn-sticker-textbadge">{s.text}</span>
            ) : (
              <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
                <path d={s.path} fill="currentColor" fillRule="evenodd" />
              </svg>
            )}
            <em>{s.name}</em>
          </button>
        ))}
      </div>
      <p className="pn-section-title">Emoji stickers</p>
      <div className="pn-grid pn-emoji-grid">
        {EMOJIS.map((e) => (
          <button key={e} type="button" className="pn-emoji-btn" onClick={() => api.addSticker('emoji', e)} aria-label={`Add ${e} sticker`}>
            {e}
          </button>
        ))}
      </div>
      <p className="pn-note">A sticker is added at the playhead for 3 seconds. Drag it along the timeline, or trim its edges.</p>
      {!st && <p className="pn-note pn-empty">Select a sticker on the timeline to change its size, angle, colour and opacity.</p>}
      {st && (
        <div className="pn-section">
          <p className="pn-section-title">Selected sticker</p>
          <Slider label="Size" value={Math.round(st.size * 100)} min={4} max={70} step={1} onChange={(v) => upd({ size: v / 100 }, 'Sticker size')} fmt={(v) => `${v}%`} />
          <Slider label="Angle" value={Math.round(st.rotation)} min={-180} max={180} step={1} onChange={(v) => upd({ rotation: v }, 'Sticker angle')} fmt={(v) => `${v}°`} />
          <Slider label="Position X" value={Math.round(st.x * 100)} min={0} max={100} step={1} onChange={(v) => upd({ x: v / 100 }, 'Sticker X')} fmt={(v) => `${v}%`} />
          <Slider label="Position Y" value={Math.round(st.y * 100)} min={0} max={100} step={1} onChange={(v) => upd({ y: v / 100 }, 'Sticker Y')} fmt={(v) => `${v}%`} />
          <Slider label="Opacity" value={Math.round(st.opacity * 100)} min={10} max={100} step={1} onChange={(v) => upd({ opacity: v / 100 }, 'Sticker opacity')} fmt={(v) => `${v}%`} />
          {st.kind === 'shape' && (
            <div className="pn-swatches">
              <span className="pn-swatch-label">Colour</span>
              {TEXT_COLORS.map((c) => (
                <button key={c} type="button" className={`pn-swatch ${st.color === c ? 'is-active' : ''}`} style={{ background: c }} onClick={() => upd({ color: c }, 'Sticker colour')} aria-label={`Sticker colour ${c}`} />
              ))}
            </div>
          )}
          <button
            type="button"
            className="pn-danger"
            onClick={() => {
              api.commit('Remove sticker', (p) => ({ ...p, stickers: p.stickers.filter((s) => s.id !== st.id) }));
              api.select(null);
            }}
          >
            <Icon name="trash" size={15} /> Remove sticker
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- Effects (camera moves) ---------- */

export function EffectsPanel({ api }: { api: EditorApi }) {
  const clip = api.selectedClip;
  if (!clip) return <div className="pn-body"><NeedClip what="Select a clip on the timeline, then pick a camera move. It becomes a keyframe-like move across the whole clip." /></div>;
  return (
    <div className="pn-body">
      <p className="pn-section-title">Camera moves for “{clip.name}”</p>
      <div className="pn-grid pn-fx-grid">
        {[{ id: 'none', name: 'Static', hint: 'No camera move' }, ...CAMERA_MOTION_FX].map((m) => (
          <button
            key={m.id}
            type="button"
            className={`pn-fx-btn ${clip.motion === m.id ? 'is-active' : ''}`}
            onClick={() => api.updateClip(clip.id, { motion: m.id as typeof clip.motion }, 'Clip motion')}
            title={m.hint}
          >
            <strong>{m.name}</strong>
            <small>{m.hint}</small>
          </button>
        ))}
      </div>
      <Slider label="Strength" value={Math.round(clip.motionStrength * 100)} min={20} max={150} step={5} onChange={(v) => api.updateClip(clip.id, { motionStrength: v / 100 }, 'Motion strength')} fmt={(v) => `${v}%`} />
      <p className="pn-note">The move is drawn from the first to the last frame of the clip (keyframe-like). It shows in the preview and renders into the export on videos and photos.</p>
    </div>
  );
}

/* ---------- Transitions ---------- */

export function TransitionsPanel({ api }: { api: EditorApi }) {
  const spans = clipSpans(api.project.clips);
  const cuts = spans.slice(0, -1).map((s, i) => ({ clipId: s.clip.id, from: s.clip.name, to: spans[i + 1].clip.name, time: s.end, index: i }));
  const info = api.cutInfo;
  const setting = info?.setting ?? null;
  const type = setting?.type ?? 'none';
  const sound = setting?.sound ?? 'none';
  const dur = setting?.duration ?? 0.6;
  const vol = setting?.soundVolume ?? 0.9;

  const chooseType = (t: string) => {
    if (!api.cutClipId) return;
    api.applyTransition(api.cutClipId, t, sound, dur);
  };
  const chooseSound = (s: string) => {
    if (!api.cutClipId) return;
    api.applyTransition(api.cutClipId, type, s, dur);
    if (s !== 'none') previewSound(s);
  };

  return (
    <div className="pn-body">
      {cuts.length === 0 && <p className="pn-note pn-empty">Add at least two clips to the timeline. Then you can put a transition and a sound on each cut.</p>}
      {cuts.length > 0 && (
        <>
          <p className="pn-section-title">Cut</p>
          <div className="pn-btn-row pn-scroll-row">
            {cuts.map((c) => (
              <button
                key={c.clipId}
                type="button"
                className={`pn-chip ${api.cutClipId === c.clipId ? 'is-active' : ''}`}
                onClick={() => api.select({ type: 'cut', clipId: c.clipId })}
              >
                Cut {c.index + 1} · {formatTime(c.time, 0)}
              </button>
            ))}
          </div>
          {info && (
            <>
              <p className="pn-cut-line">
                <strong>{info.fromName}</strong> → <strong>{info.toName}</strong> at {formatClock(info.cutTime)}
              </p>
              <Slider
                label="Transition duration"
                value={Math.round(dur * 10) / 10}
                min={0.2}
                max={2}
                step={0.1}
                onChange={(v) => api.cutClipId && api.setTransitionDuration(api.cutClipId, v)}
                fmt={(v) => `${v.toFixed(1)}s`}
              />
              <div className="pn-btn-row">
                <button type="button" className={`pn-chip ${type === 'none' ? 'is-active' : ''}`} onClick={() => chooseType('none')}>
                  No transition
                </button>
                {setting && type !== 'none' && (
                  <button type="button" className="pn-chip pn-chip-play" onClick={() => api.playFrom(Math.max(0, info.cutTime - dur / 2 - 0.15))}>
                    <Icon name="play" size={13} /> Preview cut
                  </button>
                )}
              </div>

              <p className="pn-section-title">Transition · {TRANSITIONS.length} styles</p>
              {Array.from(new Set(TRANSITIONS.map((t) => t.group))).map((group) => (
                <div key={group} className="pn-tr-group">
                  <span className="pn-tr-group-name">{group}</span>
                  <div className="pn-btn-row pn-wrap">
                    {TRANSITIONS.filter((t) => t.group === group).map((t) => (
                      <button key={t.id} type="button" className={`pn-chip ${type === t.id ? 'is-active' : ''}`} onClick={() => chooseType(t.id)}>
                        {t.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              <p className="pn-section-title">Sound on this cut · {SOUNDS.length} browser-made sounds</p>
              <p className="pn-note">Each sound is generated by Web Audio in this browser. No downloads and no copyright.</p>
              <div className="pn-btn-row pn-wrap">
                <button type="button" className={`pn-chip ${sound === 'none' ? 'is-active' : ''}`} onClick={() => chooseSound('none')}>
                  No sound
                </button>
                {SOUNDS.map((s) => (
                  <button key={s.id} type="button" className={`pn-chip ${sound === s.id ? 'is-active' : ''}`} onClick={() => chooseSound(s.id)} title={`${s.group} · ${s.length.toFixed(1)}s`}>
                    ♪ {s.name}
                  </button>
                ))}
              </div>
              {sound !== 'none' && (
                <Slider label={`Sound volume · ${soundName(sound)}`} value={Math.round(vol * 100)} min={0} max={150} step={5} onChange={(v) => api.cutClipId && api.setSoundVolume(api.cutClipId, v / 100)} fmt={(v) => `${v}%`} />
              )}
              <p className="pn-note">The sound is placed on the audio track at the cut. Drag it, trim it, or select it to change its volume and fades.</p>
            </>
          )}
        </>
      )}
    </div>
  );
}

/* ---------- Filters ---------- */

export function FiltersPanel({ api }: { api: EditorApi }) {
  const clip = api.selectedClip;
  if (!clip) return <div className="pn-body"><NeedClip what="Select a clip on the timeline to apply a filter." /></div>;
  return (
    <div className="pn-body">
      <p className="pn-section-title">Filters for “{clip.name}”</p>
      <div className="pn-grid pn-filter-grid">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`pn-filter-btn ${clip.filter === f.id ? 'is-active' : ''}`}
            onClick={() => api.updateClip(clip.id, { filter: f.id }, 'Filter')}
          >
            <span className={`pn-filter-swatch pn-fs-${f.id}`} />
            <span>{f.name}</span>
          </button>
        ))}
      </div>
      <Slider label="Filter strength" value={Math.round(clip.filterStrength)} min={0} max={100} step={1} onChange={(v) => api.updateClip(clip.id, { filterStrength: v }, 'Filter strength')} fmt={(v) => `${v}%`} />
      <p className="pn-note">Filters are rendered on the clip in preview and export. Combine them with Adjust for fine control.</p>
    </div>
  );
}

/* ---------- Speed + slow motion ---------- */

const SPEED_PRESETS = [0.1, 0.2, 0.25, 0.5, 1, 2, 4, 8];
const RAMPS: { id: RampId; label: string }[] = [
  { id: 'none', label: 'Constant' },
  { id: 'in', label: 'Ease into slow' },
  { id: 'out', label: 'Ease out of slow' },
  { id: 'mid', label: 'Slow in middle' },
];

export function SpeedPanel({ api }: { api: EditorApi }) {
  const clip = api.selectedClip;
  if (!clip) return <div className="pn-body"><NeedClip what="Select a video clip on the timeline to set its speed, slow motion, reverse or freeze frame." /></div>;
  if (clip.kind !== 'video') {
    return (
      <div className="pn-body">
        <p className="pn-note pn-empty">
          {clip.kind === 'image' ? 'This is a photo. Speed and slow motion apply to video clips.' : 'This is a freeze frame. Select a video clip to change speed.'}
        </p>
      </div>
    );
  }
  const setSpeed = (speed: number, ramp: RampId = clip.ramp) => {
    const s = clamp(speed, 0.1, 8);
    api.updateClip(clip.id, { speed: s, ramp, duration: durationForSource(clip.sourceDuration, s, ramp) }, 'Speed');
  };
  const slow = clip.speed < 1 || clip.ramp !== 'none';
  return (
    <div className="pn-body">
      <p className="pn-section-title">Speed for “{clip.name}”</p>
      <div className="pn-btn-row pn-wrap">
        {SPEED_PRESETS.map((s) => (
          <button key={s} type="button" className={`pn-chip ${Math.abs(clip.speed - s) < 0.001 ? 'is-active' : ''}`} onClick={() => setSpeed(s)}>
            {s}x
          </button>
        ))}
      </div>
      <Slider
        label="Speed"
        value={Math.round(clip.speed * 100) / 100}
        min={0.1}
        max={8}
        step={0.05}
        onChange={(v) => setSpeed(v)}
        fmt={(v) => `${v.toFixed(2)}x · ${formatTime(clip.duration, 1)}`}
      />

      <p className="pn-section-title">Slow motion curve (speed ramp)</p>
      <div className="pn-btn-row pn-wrap">
        {RAMPS.map((r) => (
          <button key={r.id} type="button" className={`pn-chip ${clip.ramp === r.id ? 'is-active' : ''}`} onClick={() => setSpeed(clip.speed, r.id)}>
            {r.label}
          </button>
        ))}
      </div>
      <p className="pn-note">A ramp moves smoothly between {clip.speed}x and 1x across the clip. Use Constant for a fixed speed.</p>

      <p className="pn-section-title">Smooth slow motion</p>
      <div className="pn-btn-row">
        <Toggle
          label={clip.interpolate ? 'Frame blending on' : 'Frame blending off'}
          on={clip.interpolate}
          onChange={(on) => {
            api.updateClip(clip.id, { interpolate: on }, 'Interpolation');
            api.notify(on ? 'Slow motion uses frame blending. The clip is marked “blended”.' : 'Frame blending off. Slow frames will repeat.');
          }}
        />
      </div>
      <p className="pn-note">
        {clip.interpolate && slow
          ? 'Interpolated: the renderer blends the two nearest source frames for every slow frame. 0.5x, 0.25x and 0.2x play smoothly and the export is labelled “blended”.'
          : 'Frame blending mixes the two nearest source frames. At 0.2x every frame is smoothed instead of repeated. The export renders the same blended frames.'}
      </p>

      <p className="pn-section-title">Audio pitch</p>
      <Seg
        aria="Audio pitch handling"
        value={clip.pitch}
        onChange={(v) => api.updateClip(clip.id, { pitch: v }, 'Pitch')}
        options={[
          { id: 'follow', label: 'Pitch follows speed' },
          { id: 'keep', label: 'Keep pitch' },
        ]}
      />
      <p className="pn-note">
        {clip.pitch === 'keep'
          ? 'Keep pitch time-stretches the clip audio at constant speeds. On a speed ramp the pitch follows the speed.'
          : 'Original audio plays faster or slower with the picture, like a tape.'}
      </p>

      <p className="pn-section-title">Reverse & freeze</p>
      <div className="pn-btn-row">
        <button type="button" className={`pn-chip ${clip.reverse ? 'is-active' : ''}`} onClick={() => api.reverseClip(clip.id)}>
          ⇄ {clip.reverse ? 'Reversed' : 'Reverse clip'}
        </button>
        <button type="button" className="pn-chip" onClick={() => api.freezeFrame()}>
          ❄ Freeze frame at playhead
        </button>
      </div>
      <p className="pn-note">Freeze frame splits the clip at the playhead and adds a 3 second still after it.</p>
    </div>
  );
}

/* ---------- Adjust ---------- */

export function AdjustPanel({ api }: { api: EditorApi }) {
  const clip = api.selectedClip;
  if (!clip) return <div className="pn-body"><NeedClip what="Select a clip on the timeline to adjust brightness, contrast, colour and more." /></div>;
  const a = clip.adjust;
  const set = (patch: Partial<typeof a>, label: string) => api.updateAdjust(clip.id, patch);
  return (
    <div className="pn-body">
      <p className="pn-section-title">Colour adjust for “{clip.name}”</p>
      <Slider label="Brightness" value={a.brightness} min={-60} max={60} step={1} onChange={(v) => set({ brightness: v }, 'brightness')} />
      <Slider label="Contrast" value={a.contrast} min={-60} max={60} step={1} onChange={(v) => set({ contrast: v }, 'contrast')} />
      <Slider label="Saturation" value={a.saturation} min={-100} max={100} step={1} onChange={(v) => set({ saturation: v }, 'saturation')} />
      <Slider label="Temperature (cool ↔ warm)" value={a.temperature} min={-100} max={100} step={1} onChange={(v) => set({ temperature: v }, 'temperature')} />
      <Slider label="Vignette" value={a.vignette} min={0} max={100} step={1} onChange={(v) => set({ vignette: v }, 'vignette')} fmt={(v) => `${v}%`} />
      <Slider label="Grain" value={a.grain} min={0} max={100} step={1} onChange={(v) => set({ grain: v }, 'grain')} fmt={(v) => `${v}%`} />
      <button type="button" className="pn-secondary" onClick={() => api.updateAdjust(clip.id, { brightness: 0, contrast: 0, saturation: 0, temperature: 0, vignette: 0, grain: 0 })}>
        Reset adjust
      </button>
    </div>
  );
}

/* ---------- Canvas ---------- */

const BACKGROUNDS = ['#0b0a09', '#15120e', '#ffffff', '#f0b552', '#1d2b3a', '#3a1d2b', '#123326', '#4a2a12'];

export function CanvasPanel({ api }: { api: EditorApi }) {
  const p = api.project;
  const clips = p.clips;
  const total = api.duration;
  return (
    <div className="pn-body">
      <p className="pn-section-title">Aspect ratio</p>
      <div className="pn-grid pn-aspect-grid">
        {ASPECTS.map((a) => (
          <button
            key={a.id}
            type="button"
            className={`pn-aspect-btn ${p.aspect === a.id ? 'is-active' : ''}`}
            onClick={() => api.commit('Aspect', (pr) => ({ ...pr, aspect: a.id as EditorAspect }))}
          >
            <span className={`pn-aspect-shape pn-shape-${a.id.replace(':', 'x')}`} />
            <strong>{a.label}</strong>
            <small>{a.note}</small>
          </button>
        ))}
      </div>
      <p className="pn-section-title">Background (shows behind “Fit inside” clips)</p>
      <div className="pn-swatches">
        {BACKGROUNDS.map((c) => (
          <button key={c} type="button" className={`pn-swatch ${p.background === c ? 'is-active' : ''}`} style={{ background: c }} onClick={() => api.commit('Background', (pr) => ({ ...pr, background: c }))} aria-label={`Background ${c}`} />
        ))}
      </div>
      <div className="pn-btn-row">
        <Toggle label="DionStudios watermark" on={p.watermark} onChange={(v) => api.commit('Watermark', (pr) => ({ ...pr, watermark: v }))} />
      </div>
      <div className="pn-stats">
        <span>
          <strong>{formatTime(total, 1)}</strong> total
        </span>
        <span>
          <strong>{clips.length}</strong> clips
        </span>
        <span>
          <strong>{p.audio.length}</strong> audio
        </span>
        <span>
          <strong>{p.texts.length}</strong> text
        </span>
        <span>
          <strong>{p.stickers.length}</strong> stickers
        </span>
        <span>
          <strong>{p.clips.filter((c) => c.transitionOut && c.transitionOut.type !== 'none').length}</strong> cuts
        </span>
      </div>
      <p className="pn-note">Export size: 720p = {exportFrameSize(p.aspect, 'hd').width}×{exportFrameSize(p.aspect, 'hd').height} · 1080p = {exportFrameSize(p.aspect, 'full').width}×{exportFrameSize(p.aspect, 'full').height} at 30 fps.</p>
    </div>
  );
}

/* ---------- AI video (prompt to clip) ---------- */

const PROMPT_EXAMPLES = [
  'A desert road at golden hour, drone shot pushing forward, dust in the light',
  'Waves break on a rocky beach in slow motion, low camera near the water',
  'A busy market street at night, warm lanterns, handheld camera walking through',
];

function aspectForProject(aspect: EditorAspect): VideoGenAspect {
  if (aspect === '16:9' || aspect === '1:1' || aspect === '9:16') return aspect;
  return '9:16';
}

export function AiVideoPanel({ api, videoKey, onOpenKeySettings }: { api: EditorApi; videoKey: string; onOpenKeySettings: () => void }) {
  const provider = DEFAULT_VIDEO_PROVIDER;
  const hasKey = Boolean(videoKey.trim());
  const [prompt, setPrompt] = useState('');
  const [duration, setDuration] = useState(5);
  const [aspect, setAspect] = useState<VideoGenAspect>(() => aspectForProject(api.project.aspect));
  const [resolution, setResolution] = useState<VideoGenResolution>('720p');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<VideoGenProgress | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [errorNeedsKey, setErrorNeedsKey] = useState(false);
  const [result, setResult] = useState<{ url: string; duration: number; name: string; model: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const cancel = () => {
    abortRef.current?.abort();
  };

  const generate = async () => {
    if (busy) return;
    const clean = prompt.trim();
    if (!clean) {
      setError('Type a prompt first. Describe the scene you want.');
      setErrorNeedsKey(false);
      return;
    }
    if (!hasKey) {
      setError('Add your fal.ai key in App settings first.');
      setErrorNeedsKey(true);
      return;
    }
    setError(null);
    setErrorNeedsKey(false);
    setResult(null);
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }
    setProgress({ phase: 'submitting', message: 'Sending the prompt to fal.ai…' });
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const out = await provider.generate(
        { prompt: clean, duration, aspect, resolution },
        {
          apiKey: videoKey,
          signal: controller.signal,
          onProgress: (p) => {
            if (mountedRef.current) setProgress(p);
          },
        }
      );
      const ext = out.mime.includes('webm') ? 'webm' : out.mime.includes('quicktime') ? 'mov' : 'mp4';
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const name = `ai-video-${stamp}.${ext}`;
      const file = new File([out.blob], name, { type: out.mime || 'video/mp4' });
      if (!mountedRef.current) return;
      setProgress({ phase: 'downloading', message: 'Adding the clip to the timeline…' });
      await api.addMediaFiles([file]);
      if (!mountedRef.current) return;
      const url = URL.createObjectURL(out.blob);
      resultUrlRef.current = url;
      setResult({ url, duration, name, model: out.model });
      setProgress(null);
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProgress(null);
        setError('Generation cancelled. No clip was added.');
        setErrorNeedsKey(false);
      } else {
        const text = errorText(err);
        setProgress(null);
        setError(text);
        setErrorNeedsKey(/key/i.test(text) && /rejected|no ai video key/i.test(text));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="pn-body">
      <p className="pn-section-title">Prompt to video · {provider.label}</p>
      <textarea
        className="pn-textarea pn-ai-prompt"
        rows={3}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Describe the clip you want. Example: a red panda walking through a bamboo forest at sunrise"
        aria-label="Video prompt"
        maxLength={2000}
        disabled={busy}
      />
      <div className="pn-btn-row">
        <span className="pn-ai-label">Try:</span>
        {PROMPT_EXAMPLES.map((ex, i) => (
          <button key={i} type="button" className="pn-chip" disabled={busy} onClick={() => setPrompt(ex)} title={ex}>
            Example {i + 1}
          </button>
        ))}
      </div>

      <div className="pn-row2">
        <div className="pn-ai-field">
          <span className="pn-ai-label">Length</span>
          <div className="pn-seg" role="group" aria-label="Clip length">
            {provider.durations.map((d) => (
              <button key={d} type="button" className={duration === d ? 'is-active' : ''} aria-pressed={duration === d} disabled={busy} onClick={() => setDuration(d)}>
                {d}s
              </button>
            ))}
          </div>
        </div>
        <div className="pn-ai-field">
          <span className="pn-ai-label">Aspect ratio</span>
          <div className="pn-seg" role="group" aria-label="Aspect ratio">
            {provider.aspects.map((a) => (
              <button key={a} type="button" className={aspect === a ? 'is-active' : ''} aria-pressed={aspect === a} disabled={busy} onClick={() => setAspect(a)}>
                {a}
              </button>
            ))}
          </div>
        </div>
        <div className="pn-ai-field">
          <span className="pn-ai-label">Quality</span>
          <div className="pn-seg" role="group" aria-label="Video quality">
            {(['480p', '720p', '1080p'] as VideoGenResolution[]).map((r) => (
              <button key={r} type="button" className={resolution === r ? 'is-active' : ''} aria-pressed={resolution === r} disabled={busy} onClick={() => setResolution(r)}>
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!hasKey && (
        <div className="pn-ai-notice">
          <p className="pn-note">Add your fal.ai key in App settings to generate a video. The key stays on this device only.</p>
          <button type="button" className="pn-secondary" onClick={onOpenKeySettings}>
            <Icon name="settings" size={16} /> Open App settings
          </button>
        </div>
      )}

      <div className="pn-actions">
        <button type="button" className="pn-primary" onClick={() => void generate()} disabled={!hasKey || !prompt.trim() || busy}>
          <Icon name="sparkles" size={17} /> {busy ? 'Generating…' : 'Generate clip'}
        </button>
        {busy && (
          <button type="button" className="pn-secondary" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
      <p className="pn-note">
        The free plan on fal.ai gives 5 Wan 3 clips a day. A clip usually takes 1 to 3 minutes. When it is ready it is added to the timeline as a normal clip: cut it, add transitions and export it like any other clip.
      </p>

      {busy && progress && (
        <div className="pn-ai-progress" role="status" aria-live="polite">
          <div className="pn-ai-progress-head">
            <strong>{progress.message}</strong>
            <span>{elapsed}s</span>
          </div>
          <div className="pn-ai-bar" aria-hidden="true">
            <span />
          </div>
          <p className="pn-note">Keep this tab open. You can press Cancel at any time.</p>
        </div>
      )}

      {error && (
        <div className="pn-ai-error" role="alert">
          <p>{error}</p>
          {errorNeedsKey && (
            <button type="button" className="pn-secondary" onClick={onOpenKeySettings}>
              <Icon name="settings" size={16} /> Open App settings
            </button>
          )}
        </div>
      )}

      {result && (
        <div className="pn-ai-result">
          <p className="pn-section-title">Clip ready · {result.name}</p>
          <video className="pn-ai-video" src={result.url} controls playsInline preload="metadata" aria-label="Generated video preview" />
          <p className="pn-note pn-ai-ok">
            Added to the timeline as a new clip ({result.model}). Go back to the timeline to cut it, add a transition or export it.
          </p>
        </div>
      )}
    </div>
  );
}

/* ---------- Export dialog ---------- */

interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
  aspect: EditorAspect;
  duration: number;
  quality: 'hd' | 'full';
  onQuality: (q: 'hd' | 'full') => void;
  exporting: boolean;
  progress: ExportProgress | null;
  error: string | null;
  result: ExportResult | null;
  resultUrl: string | null;
  support: { h264: boolean; recorder: boolean } | null;
  onExport: () => void;
  onCancel: () => void;
  onDownload: () => void;
  clipCount: number;
  audioCount: number;
  slowCount: number;
  transitionCount: number;
}

export function ExportDialog(props: ExportDialogProps) {
  if (!props.open) return null;
  const dims = exportFrameSize(props.aspect, props.quality);
  const { exporting, progress, result } = props;
  return (
    <div className="ed-modal-backdrop" role="dialog" aria-modal="true" aria-label="Export video">
      <div className="ed-modal">
        <div className="ed-modal-head">
          <div>
            <p className="step-label">Export</p>
            <h2>Render the finished cut</h2>
          </div>
          <button type="button" className="icon-btn" onClick={props.onClose} disabled={exporting} aria-label="Close export">
            <Icon name="close" size={18} />
          </button>
        </div>

        {!result && (
          <>
            <div className="ed-export-summary">
              <span>{dims.width} × {dims.height}</span>
              <span>30 fps</span>
              <span>MP4 with sound</span>
              <span>{formatTime(props.duration, 1)}</span>
            </div>
            <p className="pn-note">
              {props.clipCount} clip{props.clipCount === 1 ? '' : 's'} · {props.audioCount} audio clip{props.audioCount === 1 ? '' : 's'} · {props.transitionCount} transition
              {props.transitionCount === 1 ? '' : 's'}
              {props.slowCount > 0 ? ` · ${props.slowCount} slow-motion clip${props.slowCount === 1 ? '' : 's'} rendered with frame blending` : ''}
            </p>
            <div className="ed-export-row">
              <Seg
                aria="Export quality"
                value={props.quality}
                onChange={props.onQuality}
                options={[
                  { id: 'hd', label: '720p' },
                  { id: 'full', label: '1080p' },
                ]}
              />
              <span className="dims-label">{dims.width} × {dims.height}</span>
            </div>
            <p className="encoder-line">
              {props.support
                ? props.support.h264
                  ? 'WebCodecs H.264 renders an MP4 on this device. If the browser cannot encode audio for MP4, the video is exported without sound and the result says so.'
                  : props.support.recorder
                    ? 'This browser has no WebCodecs H.264. The cut is recorded in real time with MediaRecorder and saved as MP4 or WebM.'
                    : 'This browser has no video encoder that can render the cut. Use a recent Chrome, Edge, Safari or Firefox.'
                : 'Checking this browser’s video encoder…'}
            </p>
            {props.error && (
              <div className="notice notice-warn" role="alert">
                <Icon name="alert" size={16} />
                <span>{props.error}</span>
              </div>
            )}
            {exporting && progress && (
              <div className="progress-box" role="status" aria-live="polite">
                <div className="progress-top">
                  <span>{progress.message}</span>
                  <strong>{Math.round(progress.ratio * 100)}%</strong>
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${clamp(progress.ratio * 100, 2, 100)}%` }} />
                </div>
                <div className="progress-bottom">
                  <span>
                    Frame {progress.frame} of {progress.totalFrames}
                  </span>
                  <button type="button" className="btn btn-ghost btn-small" onClick={props.onCancel}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <button type="button" className="btn btn-gold btn-large btn-full" onClick={props.onExport} disabled={exporting || props.duration <= 0.1}>
              {exporting ? 'Rendering…' : `Render MP4 · ${dims.width}×${dims.height}`}
            </button>
            {props.duration <= 0.1 && <p className="pn-note pn-warn">The timeline is empty. Add media first.</p>}
          </>
        )}

        {result && (
          <div className="result-card">
            <div className="result-head">
              <span className="result-icon"><Icon name="check" size={18} /></span>
              <div>
                <strong>{result.container.toUpperCase()} ready · {result.width}×{result.height} · {result.fps} fps</strong>
                <small>
                  {formatTime(result.duration, 2)} · {result.hasAudio ? 'with sound' : 'no sound track'} · {(result.blob.size / 1024 / 1024).toFixed(1)} MB
                </small>
              </div>
            </div>
            {props.resultUrl && (
              <video className="result-video" src={props.resultUrl} controls playsInline preload="metadata" aria-label="Rendered video preview" />
            )}
            {result.note && (
              <div className="notice notice-soft">
                <Icon name="alert" size={16} />
                <span>{result.note}</span>
              </div>
            )}
            <button type="button" className="btn btn-gold btn-full btn-large" onClick={props.onDownload}>
              <Icon name="download" size={17} /> Download {result.filename}
            </button>
            <button type="button" className="btn btn-ghost btn-full" onClick={() => props.onExport()} disabled={exporting}>
              Render again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
