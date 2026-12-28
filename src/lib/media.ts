import type { MediaItem } from '../types';
import { clamp, uid } from './utils';

const MAX_FILES = 20;
const unsupportedExt = /\.(heic|heif|avi|mkv|wmv|flv|mts|m4v)$/i;

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function waitForEvent(el: HTMLMediaElement, event: string, timeoutMs: number, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      el.removeEventListener(event, onOk);
      el.removeEventListener('error', onErr);
      window.clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    const onOk = () => finish();
    const onErr = () => finish(new Error(`${label} could not be decoded by this browser.`));
    const timer = window.setTimeout(() => finish(), timeoutMs);
    el.addEventListener(event, onOk);
    el.addEventListener('error', onErr);
  });
}

async function inspectImage(file: File, url: string): Promise<Omit<MediaItem, 'id' | 'name' | 'size' | 'mime' | 'url'>> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    if (typeof img.decode === 'function') {
      await img.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('decode failed'));
      });
    }
  } catch {
    throw new Error(`${file.name} could not be decoded. Use JPG, PNG, WebP or GIF.`);
  }
  if (!img.naturalWidth || !img.naturalHeight) {
    throw new Error(`${file.name} has no readable image data.`);
  }
  return {
    kind: 'image',
    duration: 0,
    width: img.naturalWidth,
    height: img.naturalHeight,
    poster: url,
  };
}

async function inspectVideo(file: File, url: string): Promise<Omit<MediaItem, 'id' | 'name' | 'size' | 'mime' | 'url'>> {
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await waitForEvent(video, 'loadedmetadata', 15_000, file.name);
    const rawDuration = video.duration;
    if (!Number.isFinite(rawDuration) || rawDuration <= 0.05) {
      throw new Error(`${file.name} has no readable duration.`);
    }
    const duration = Math.round(rawDuration * 100) / 100;
    const width = video.videoWidth || 720;
    const height = video.videoHeight || 1280;

    let poster: string | undefined;
    try {
      video.currentTime = Math.min(0.2, duration / 3);
      await waitForEvent(video, 'seeked', 4_000, file.name);
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 420 / Math.max(width, height));
      canvas.width = Math.max(2, Math.round(width * scale));
      canvas.height = Math.max(2, Math.round(height * scale));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        poster = canvas.toDataURL('image/jpeg', 0.72);
      }
    } catch {
      poster = undefined;
    }
    return { kind: 'video', duration, width, height, poster };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not read this video.';
    throw new Error(`${file.name}: ${message}`);
  } finally {
    video.pause();
    video.removeAttribute('src');
    try {
      video.load();
    } catch {
      // ignore
    }
  }
}

export interface LoadMediaResult {
  items: MediaItem[];
  errors: string[];
}

export async function loadMediaFiles(files: File[], existingCount: number): Promise<LoadMediaResult> {
  const items: MediaItem[] = [];
  const errors: string[] = [];
  const room = Math.max(0, MAX_FILES - existingCount);
  const accepted = files.slice(0, room);
  if (files.length > room) {
    errors.push(`You can add up to ${MAX_FILES} files. ${files.length - room} file(s) were skipped.`);
  }
  for (const file of accepted) {
    const mime = file.type || '';
    const isImage = mime.startsWith('image/') || (!mime && /^(png|jpe?g|webp|gif|avif|bmp)$/i.test(extensionOf(file.name)));
    const isVideo = mime.startsWith('video/') || (!mime && /^(mp4|webm|mov|m4v|ogv)$/i.test(extensionOf(file.name)));
    if (unsupportedExt.test(file.name)) {
      errors.push(`${file.name}: this format is not supported in the browser. Use MP4/WebM video or JPG/PNG/WebP images.`);
      continue;
    }
    if (!isImage && !isVideo) {
      errors.push(`${file.name}: not a photo or video file.`);
      continue;
    }
    const url = URL.createObjectURL(file);
    try {
      const inspected = isImage ? await inspectImage(file, url) : await inspectVideo(file, url);
      items.push({
        id: uid('m'),
        name: file.name,
        mime: mime || (isImage ? 'image/*' : 'video/*'),
        url,
        size: file.size,
        ...inspected,
      });
    } catch (error) {
      URL.revokeObjectURL(url);
      errors.push(error instanceof Error ? error.message : `${file.name}: could not load this file.`);
    }
  }
  return { items, errors };
}

/**
 * Holds one hidden media element per asset. The same element feeds both the
 * live preview and the exporter, so both show the same decode.
 */
class AssetRuntime {
  private host: HTMLElement | null = null;
  private els = new Map<string, HTMLImageElement | HTMLVideoElement>();
  private locks = new Map<string, Promise<void>>();

  attachHost(host: HTMLElement | null): void {
    this.host = host;
    if (!host) return;
    this.els.forEach((el) => {
      if (el.parentElement !== host) host.appendChild(el);
    });
  }

  add(item: MediaItem): void {
    if (this.els.has(item.id)) return;
    let el: HTMLImageElement | HTMLVideoElement;
    if (item.kind === 'image') {
      const img = new Image();
      img.decoding = 'async';
      img.src = item.url;
      el = img;
    } else {
      const video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.src = item.url;
      video.load();
      el = video;
    }
    el.setAttribute('data-asset-id', item.id);
    el.style.width = '1px';
    el.style.height = '1px';
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    this.els.set(item.id, el);
    if (this.host) this.host.appendChild(el);
  }

  remove(id: string): void {
    const el = this.els.get(id);
    if (!el) return;
    if (el instanceof HTMLVideoElement) {
      el.pause();
      el.removeAttribute('src');
      try {
        el.load();
      } catch {
        // ignore
      }
    }
    el.remove();
    this.els.delete(id);
    this.locks.delete(id);
  }

  clear(): void {
    Array.from(this.els.keys()).forEach((id) => this.remove(id));
  }

  getImage(id: string): HTMLImageElement | null {
    const el = this.els.get(id);
    return el instanceof HTMLImageElement ? el : null;
  }

  getVideo(id: string): HTMLVideoElement | null {
    const el = this.els.get(id);
    return el instanceof HTMLVideoElement ? el : null;
  }

  /** Seek a video and wait for the decoded frame. Calls for one video run in order. */
  seekVideo(id: string, time: number): Promise<void> {
    const video = this.getVideo(id);
    if (!video) return Promise.resolve();
    const previous = this.locks.get(id) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(
        () =>
          new Promise<void>((resolve) => {
            const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
            const target = clamp(time, 0, Math.max(0, duration - 0.04));
            if (video.readyState >= 2 && Math.abs(video.currentTime - target) < 0.008) {
              resolve();
              return;
            }
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              video.removeEventListener('seeked', finish);
              window.clearTimeout(timer);
              resolve();
            };
            const timer = window.setTimeout(finish, 1800);
            video.addEventListener('seeked', finish, { once: true });
            try {
              video.currentTime = target;
            } catch {
              finish();
            }
          })
      );
    this.locks.set(id, next);
    return next;
  }
}

export const assetRuntime = new AssetRuntime();
