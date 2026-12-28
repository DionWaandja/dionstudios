import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Aspect, MusicId } from '../types';
import { generateMusic } from '../lib/music';
import { MUSIC_META } from '../lib/planner';
import { previewSize } from '../lib/render';
import { clamp, errorMessage, formatClock } from '../lib/utils';
import { Icon } from './Icon';

export interface StageHandle {
  getTime: () => number;
  seekTo: (time: number) => void;
  play: () => void;
  pause: () => void;
  isPlaying: () => boolean;
}

interface StagePreviewProps {
  aspect: Aspect;
  draw: (ctx: CanvasRenderingContext2D, time: number, width: number, height: number) => Promise<void> | void;
  duration: number;
  version: unknown;
  music: MusicId;
  musicVolume: number;
  bpm: number;
  ariaLabel?: string;
}

interface AudioRig {
  ctx: AudioContext;
  gain: GainNode;
  source: AudioBufferSourceNode | null;
  buffer: AudioBuffer | null;
  key: string;
}

export const StagePreview = forwardRef<StageHandle, StagePreviewProps>(function StagePreview(
  { aspect, draw, duration, version, music, musicVolume, bpm, ariaLabel = 'Video preview' },
  ref
) {
  const size = previewSize(aspect);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const musicRef = useRef(music);
  musicRef.current = music;
  const volumeRef = useRef(musicVolume);
  volumeRef.current = musicVolume;
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const playingRef = useRef(false);
  const busyRef = useRef(false);
  const pendingRef = useRef<number | null>(null);
  const currentRef = useRef(0);
  const rafRef = useRef(0);
  const startWallRef = useRef(0);
  const startAtRef = useRef(0);
  const lastUiRef = useRef(0);
  const audioRef = useRef<AudioRig | null>(null);
  const audioCacheRef = useRef<{ key: string; buffer: AudioBuffer } | null>(null);

  const [displayTime, setDisplayTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopSource = useCallback(() => {
    const rig = audioRef.current;
    if (rig?.source) {
      try {
        rig.source.onended = null;
        rig.source.stop();
      } catch {
        // already stopped
      }
      try {
        rig.source.disconnect();
      } catch {
        // ignore
      }
      rig.source = null;
    }
  }, []);

  const startAudio = useCallback(
    async (at: number): Promise<void> => {
      const style = musicRef.current;
      if (style === 'none' || volumeRef.current <= 0.005) {
        stopSource();
        return;
      }
      let rig = audioRef.current;
      if (!rig) {
        const AudioCtor: typeof AudioContext | undefined =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) return;
        const ctx = new AudioCtor();
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        rig = { ctx, gain, source: null, buffer: null, key: '' };
        audioRef.current = rig;
      }
      try {
        await rig.ctx.resume();
      } catch {
        // if the browser blocks audio, the picture still plays
      }
      const sr = rig.ctx.sampleRate;
      const total = Math.max(0.5, durationRef.current);
      const key = `${style}|${bpmRef.current}|${Math.round(total * 10)}|${sr}`;
      if (rig.key !== key || !rig.buffer) {
        let cached = audioCacheRef.current;
        if (!cached || cached.key !== key) {
          const pcm = generateMusic(style, total, bpmRef.current, sr);
          const buffer = rig.ctx.createBuffer(2, pcm.left.length, sr);
          buffer.copyToChannel(pcm.left, 0);
          buffer.copyToChannel(pcm.right, 1);
          cached = { key, buffer };
          audioCacheRef.current = cached;
        }
        rig.buffer = cached.buffer;
        rig.key = key;
      }
      stopSource();
      const source = rig.ctx.createBufferSource();
      source.buffer = rig.buffer;
      source.connect(rig.gain);
      rig.gain.gain.value = clamp(volumeRef.current, 0, 1);
      rig.source = source;
      const offset = clamp(at, 0, Math.max(0, rig.buffer.duration - 0.02));
      try {
        source.start(0, offset);
      } catch {
        // ignore start failure
      }
    },
    [stopSource]
  );

  const runPaint = useCallback(async (t: number): Promise<void> => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    if (busyRef.current) {
      pendingRef.current = t;
      return;
    }
    busyRef.current = true;
    const fromPlayback = playingRef.current;
    try {
      await drawRef.current(ctx, t, canvas.width, canvas.height);
      if (!fromPlayback) setError(null);
    } catch (err) {
      setError(errorMessage(err));
      if (playingRef.current) {
        playingRef.current = false;
        setIsPlaying(false);
        window.cancelAnimationFrame(rafRef.current);
        stopSource();
      }
    } finally {
      busyRef.current = false;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending !== null && !playingRef.current) {
        void runPaint(pending);
      }
    }
  }, [stopSource]);

  const step = useCallback(() => {
    if (!playingRef.current) return;
    const dur = durationRef.current;
    const now = performance.now();
    const t = Math.min(dur, startAtRef.current + (now - startWallRef.current) / 1000);
    currentRef.current = t;
    if (now - lastUiRef.current > 80) {
      lastUiRef.current = now;
      setDisplayTime(t);
    }
    if (!busyRef.current) {
      void runPaint(t);
    }
    if (t >= dur) {
      playingRef.current = false;
      setIsPlaying(false);
      setDisplayTime(dur);
      stopSource();
      return;
    }
    rafRef.current = window.requestAnimationFrame(step);
  }, [runPaint, stopSource]);

  const pause = useCallback(() => {
    if (!playingRef.current) return;
    playingRef.current = false;
    setIsPlaying(false);
    window.cancelAnimationFrame(rafRef.current);
    stopSource();
    setDisplayTime(currentRef.current);
  }, [stopSource]);

  const play = useCallback(() => {
    const dur = durationRef.current;
    if (!dur) return;
    if (currentRef.current >= dur - 0.03) {
      currentRef.current = 0;
      setDisplayTime(0);
    }
    playingRef.current = true;
    setIsPlaying(true);
    setError(null);
    window.cancelAnimationFrame(rafRef.current);
    void (async () => {
      await startAudio(currentRef.current);
      if (!playingRef.current) {
        stopSource();
        return;
      }
      startAtRef.current = currentRef.current;
      startWallRef.current = performance.now();
      lastUiRef.current = startWallRef.current;
      rafRef.current = window.requestAnimationFrame(step);
    })();
  }, [startAudio, step, stopSource]);

  const togglePlay = useCallback(() => {
    if (playingRef.current) pause();
    else play();
  }, [pause, play]);

  const seekTo = useCallback(
    (value: number) => {
      const dur = durationRef.current;
      const t = clamp(Number.isFinite(value) ? value : 0, 0, dur);
      currentRef.current = t;
      setDisplayTime(t);
      if (playingRef.current) {
        startAtRef.current = t;
        startWallRef.current = performance.now();
        void startAudio(t);
      } else {
        void runPaint(t);
      }
    },
    [runPaint, startAudio]
  );

  useImperativeHandle(
    ref,
    () => ({
      getTime: () => currentRef.current,
      seekTo,
      play,
      pause,
      isPlaying: () => playingRef.current,
    }),
    [pause, play, seekTo]
  );

  // Resize the canvas and repaint when the aspect ratio changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = size.width;
    canvas.height = size.height;
    if (currentRef.current > durationRef.current) {
      currentRef.current = 0;
      setDisplayTime(0);
    }
    void runPaint(currentRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aspect]);

  // Repaint when the plan changes and the player is paused.
  useEffect(() => {
    if (!playingRef.current) void runPaint(currentRef.current);
  }, [version, duration, runPaint]);

  // If music settings change during playback, restart the bed from the same point.
  useEffect(() => {
    if (playingRef.current) {
      void startAudio(currentRef.current);
    } else if (audioCacheRef.current && audioCacheRef.current.key.indexOf(`${music}|`) !== 0) {
      stopSource();
    }
  }, [music, bpm, musicVolume, startAudio, stopSource]);

  useEffect(() => {
    return () => {
      playingRef.current = false;
      window.cancelAnimationFrame(rafRef.current);
      const rig = audioRef.current;
      if (rig) {
        if (rig.source) {
          try {
            rig.source.stop();
          } catch {
            // ignore
          }
        }
        void rig.ctx.close().catch(() => undefined);
        audioRef.current = null;
      }
    };
  }, []);

  const musicLabel = music === 'none' || musicVolume <= 0.005 ? 'Silent' : MUSIC_META[music].name;
  const progress = duration > 0 ? (displayTime / duration) * 100 : 0;

  return (
    <div className="stage-card">
      <div className="stage-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="stage-canvas"
          style={{ aspectRatio: `${size.width} / ${size.height}` }}
          onClick={togglePlay}
          onKeyDown={(event) => {
            if (event.key === ' ' || event.key === 'Enter') {
              event.preventDefault();
              togglePlay();
            }
          }}
          role="button"
          tabIndex={0}
          aria-label={`${ariaLabel}. Press to play or pause.`}
        />
        {error && (
          <div className="stage-error" role="alert">
            <Icon name="alert" size={18} />
            <span>{error}</span>
          </div>
        )}
        <div className="stage-badges" aria-hidden="true">
          <span className="stage-badge">{aspect}</span>
          <span className="stage-badge">
            <Icon name="music" size={12} /> {musicLabel}
          </span>
        </div>
      </div>
      <div className="stage-controls">
        <button type="button" className="play-btn" onClick={togglePlay} aria-label={isPlaying ? 'Pause preview' : 'Play preview'}>
          <Icon name={isPlaying ? 'pause' : 'play'} size={20} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => seekTo(0)}
          aria-label="Back to start"
          title="Back to start"
        >
          <Icon name="restart" size={18} />
        </button>
        <div className="scrub-wrap">
          <input
            className="scrub"
            type="range"
            min={0}
            max={Math.max(0.1, duration)}
            step={0.01}
            value={Math.min(displayTime, duration)}
            onChange={(event) => seekTo(Number(event.target.value))}
            aria-label="Preview position"
            style={{ background: `linear-gradient(to right, var(--gold) 0%, var(--gold) ${progress}%, rgba(255,255,255,0.14) ${progress}%, rgba(255,255,255,0.14) 100%)` }}
          />
          <div className="scrub-meta">
            <span className="timecode">
              {formatClock(displayTime)} <span className="time-sep">/</span> {formatClock(duration)}
            </span>
            <span className="stage-hint">Tap the frame to play or pause</span>
          </div>
        </div>
      </div>
    </div>
  );
});
