import type { MediaAsset } from './types';

const thumbCache = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

export function cachedThumb(key: string): string | undefined {
  return thumbCache.get(key);
}

/** Builds a small JPEG data URL for a video frame. Separate element so preview playback is not disturbed. */
export function loadVideoThumb(asset: MediaAsset, time: number): Promise<string | null> {
  const key = `${asset.id}:${time.toFixed(2)}`;
  const hit = thumbCache.get(key);
  if (hit) return Promise.resolve(hit);
  const existing = pending.get(key);
  if (existing) return existing;
  const job = new Promise<string | null>((resolve) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.src = asset.url;
    let done = false;
    const finish = (val: string | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        // ignore
      }
      pending.delete(key);
      if (val) thumbCache.set(key, val);
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), 5000);
    video.addEventListener('loadeddata', () => {
      try {
        video.currentTime = Math.min(Math.max(0, time), Math.max(0, (asset.duration || 1) - 0.05));
      } catch {
        finish(null);
      }
    });
    video.addEventListener('seeked', () => {
      try {
        const canvas = document.createElement('canvas');
        const cw = 120;
        const ch = asset.width && asset.height ? Math.max(24, Math.round((cw * asset.height) / asset.width)) : 80;
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) return finish(null);
        ctx.drawImage(video, 0, 0, cw, ch);
        finish(canvas.toDataURL('image/jpeg', 0.6));
      } catch {
        finish(null);
      }
    });
    video.addEventListener('error', () => finish(null));
  });
  pending.set(key, job);
  return job;
}
