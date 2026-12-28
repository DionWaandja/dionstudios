import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { clamp, errorMessage, formatClock } from '../lib/utils';
import { getAudioContext, type Pcm } from './audio';
import { previewFrameSize } from './presets';
import { renderFrame } from './render';
import type { EditorProject, MediaAsset } from './types';

export interface PreviewHandle {
  seekTo: (t: number) => void;
  play: () => void;
  pause: () => void;
  getTime: () => number;
  isPlaying: () => boolean;
}

interface PreviewProps {
  project: EditorProject;
  media: Map<string, MediaAsset>;
  duration: number;
  pcm: Pcm | null;
  version: unknown;
  active: boolean;
  onTime: (t: number) => void;
  onPlaying?: (playing: boolean) => void;
}

export const Preview = forwardRef<PreviewHandle, PreviewProps>(function Preview(
  { project, media, duration, pcm, version, active, onTime, onPlaying },
  ref
) {
  const size = previewFrameSize(project.aspect);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const projectRef = useRef(project);
  projectRef.current = project;
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const pcmRef = useRef(pcm);
  pcmRef.current = pcm;
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;
  const onPlayingRef = useRef(onPlaying);
  onPlayingRef.current = onPlaying;

  const currentRef = useRef(0);
  const playingRef = useRef(false);
  const busyRef = useRef(false);
  const pendingRef = useRef<number | null>(null);
  const rafRef = useRef(0);
  const startAtRef = useRef(0);
  const startWallRef = useRef(0);
  const lastUiRef = useRef(0);
  const audioSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const audioKeyRef = useRef('');

  const [displayTime, setDisplayTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  useEffect(() => {
    onPlayingRef.current?.(isPlaying);
  }, [isPlaying]);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  const stopAudio = useCallback(() => {
    const src = audioSrcRef.current;
    if (src) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // already stopped
      }
      try {
        src.disconnect();
      } catch {
        // ignore
      }
      audioSrcRef.current = null;
    }
  }, []);

  const startAudio = useCallback(
    async (at: number): Promise<void> => {
      stopAudio();
      const mix = pcmRef.current;
      const ctx = getAudioContext();
      if (!mix || !ctx || mix.left.length < 2) return;
      try {
        await ctx.resume();
      } catch {
        return;
      }
      const key = `${mix.left.length}@${mix.sampleRate}:${Math.round(at * 10)}`;
      const buffer = ctx.createBuffer(2, mix.left.length, mix.sampleRate);
      buffer.copyToChannel(mix.left as Float32Array<ArrayBuffer>, 0);
      buffer.copyToChannel(mix.right as Float32Array<ArrayBuffer>, 1);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      audioSrcRef.current = src;
      audioKeyRef.current = key;
      try {
        src.start(0, clamp(at, 0, Math.max(0, buffer.duration - 0.01)));
      } catch {
        // ignore start failure
      }
    },
    [stopAudio]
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
    try {
      // Paint into an offscreen buffer first and copy it in one step, so the
      // visible canvas keeps the last good frame while a video seek is pending.
      let off = offRef.current;
      if (!off) {
        off = document.createElement('canvas');
        offRef.current = off;
      }
      if (off.width !== canvas.width || off.height !== canvas.height) {
        off.width = canvas.width;
        off.height = canvas.height;
      }
      const octx = off.getContext('2d', { alpha: false });
      if (octx) {
        await renderFrame(octx, projectRef.current, mediaRef.current, t);
        ctx.save();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(off, 0, 0);
        ctx.restore();
      } else {
        await renderFrame(ctx, projectRef.current, mediaRef.current, t);
      }
      setError((prev) => (prev ? null : prev));
    } catch (err) {
      setError(errorMessage(err));
      if (playingRef.current) {
        playingRef.current = false;
        setIsPlaying(false);
        window.cancelAnimationFrame(rafRef.current);
        stopAudio();
      }
    } finally {
      busyRef.current = false;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending !== null && !playingRef.current) void runPaint(pending);
    }
  }, [stopAudio]);

  const step = useCallback(() => {
    if (!playingRef.current) return;
    const dur = durationRef.current;
    const now = performance.now();
    const t = Math.min(dur, startAtRef.current + (now - startWallRef.current) / 1000);
    currentRef.current = t;
    if (now - lastUiRef.current > 70) {
      lastUiRef.current = now;
      setDisplayTime(t);
      onTimeRef.current(t);
    }
    if (!busyRef.current) void runPaint(t);
    if (t >= dur) {
      playingRef.current = false;
      setIsPlaying(false);
      setDisplayTime(dur);
      onTimeRef.current(dur);
      stopAudio();
      return;
    }
    rafRef.current = window.requestAnimationFrame(step);
  }, [runPaint, stopAudio]);

  const pause = useCallback(() => {
    if (!playingRef.current) return;
    playingRef.current = false;
    setIsPlaying(false);
    window.cancelAnimationFrame(rafRef.current);
    stopAudio();
    setDisplayTime(currentRef.current);
    onTimeRef.current(currentRef.current);
  }, [stopAudio]);

  const play = useCallback(() => {
    const dur = durationRef.current;
    if (!dur || dur <= 0.05) return;
    if (currentRef.current >= dur - 0.04) {
      currentRef.current = 0;
      setDisplayTime(0);
      onTimeRef.current(0);
    }
    playingRef.current = true;
    setIsPlaying(true);
    setError(null);
    window.cancelAnimationFrame(rafRef.current);
    void (async () => {
      await startAudio(currentRef.current);
      if (!playingRef.current) {
        stopAudio();
        return;
      }
      startAtRef.current = currentRef.current;
      startWallRef.current = performance.now();
      lastUiRef.current = startWallRef.current;
      rafRef.current = window.requestAnimationFrame(step);
    })();
  }, [startAudio, step, stopAudio]);

  const seekTo = useCallback(
    (value: number) => {
      const dur = durationRef.current;
      const t = clamp(Number.isFinite(value) ? value : 0, 0, Math.max(0, dur));
      currentRef.current = t;
      setDisplayTime(t);
      onTimeRef.current(t);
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
      seekTo,
      play,
      pause,
      getTime: () => currentRef.current,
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
      onTimeRef.current(0);
    }
    void runPaint(currentRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.aspect]);

  // Repaint when paused and an edit lands.
  useEffect(() => {
    if (!playingRef.current) void runPaint(currentRef.current);
  }, [version, duration, runPaint]);

  // If the mixed sound track changes during playback, restart it at the same point.
  useEffect(() => {
    if (playingRef.current) {
      void startAudio(currentRef.current);
    } else {
      stopAudio();
      void audioKeyRef.current;
    }
  }, [pcm, startAudio, stopAudio]);

  useEffect(() => {
    if (!active) pause();
  }, [active, pause]);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    return () => {
      playingRef.current = false;
      window.cancelAnimationFrame(rafRef.current);
      stopAudio();
    };
  }, [stopAudio]);

  const togglePlay = () => {
    if (playingRef.current) pause();
    else play();
  };

  const toggleFullscreen = async () => {
    const el = wrapRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else {
        setError('Fullscreen is not available in this browser.');
      }
    } catch {
      setError('Fullscreen was blocked by the browser.');
    }
  };

  const progress = duration > 0 ? (displayTime / duration) * 100 : 0;

  return (
    <div className="ed-preview" ref={wrapRef}>
      <div className="ed-stage">
        <canvas
          ref={canvasRef}
          className="ed-canvas"
          style={{ aspectRatio: `${size.width} / ${size.height}` }}
          onClick={() => {
            if (window.matchMedia('(pointer: coarse)').matches) togglePlay();
          }}
          aria-label={`Video preview, ${project.aspect}. Current time ${displayTime.toFixed(1)} seconds of ${duration.toFixed(1)} seconds.`}
        />
        {error && (
          <div className="ed-stage-error" role="alert">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        )}
        <span className="ed-stage-badge">{project.aspect}</span>
      </div>
      <div className="ed-transport">
        <button type="button" className="ed-play" onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'}>
          <Icon name={isPlaying ? 'pause' : 'play'} size={20} />
        </button>
        <button
          type="button"
          className="ed-icon-btn"
          onClick={() => seekTo(0)}
          aria-label="Back to start"
          title="Back to start"
        >
          <Icon name="restart" size={18} />
        </button>
        <div className="ed-transport-time" aria-hidden="true">
          <strong>{formatClock(displayTime)}</strong>
          <span>/ {formatClock(duration)}</span>
        </div>
        <div className="ed-transport-bar" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </div>
        <button type="button" className="ed-icon-btn" onClick={toggleFullscreen} aria-label="Fullscreen" title="Fullscreen">
          <Icon name={fullscreen ? 'close' : 'external'} size={18} />
        </button>
      </div>
    </div>
  );
});
