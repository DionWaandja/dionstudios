import { assetRuntime } from '../lib/media';
import { uid } from '../lib/utils';
import type { MediaAsset } from './types';

const BAD_EXT = /\.(heic|heif|avi|mkv|wmv|flv|mts|m4v)$/i;

function ext(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function once(el: HTMLMediaElement, ok: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      el.removeEventListener(ok, onOk);
      el.removeEventListener('error', onErr);
      window.clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    const onOk = () => finish();
    const onErr = () => finish(new Error('This browser could not decode the file.'));
    const timer = window.setTimeout(() => finish(), ms);
    el.addEventListener(ok, onOk);
    el.addEventListener('error', onErr);
  });
}

async function inspectImage(url: string): Promise<{ width: number; height: number }> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  if (typeof img.decode === 'function') await img.decode();
  else {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('decode failed'));
    });
  }
  if (!img.naturalWidth || !img.naturalHeight) throw new Error('The photo has no readable image data.');
  return { width: img.naturalWidth, height: img.naturalHeight };
}

async function inspectVideo(url: string): Promise<{ width: number; height: number; duration: number }> {
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await once(video, 'loadedmetadata', 15000);
    const d = video.duration;
    if (!Number.isFinite(d) || d <= 0.05) throw new Error('The video has no readable duration.');
    return { width: video.videoWidth || 720, height: video.videoHeight || 1280, duration: Math.round(d * 100) / 100 };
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

export async function loadEditorMedia(files: File[]): Promise<{ assets: MediaAsset[]; errors: string[]; blobs: Map<string, Blob> }> {
  const assets: MediaAsset[] = [];
  const errors: string[] = [];
  const blobs = new Map<string, Blob>();
  for (const file of files) {
    const mime = file.type || '';
    const isImage = mime.startsWith('image/') || (!mime && /^(png|jpe?g|webp|gif|avif|bmp)$/i.test(ext(file.name)));
    const isVideo = mime.startsWith('video/') || (!mime && /^(mp4|webm|mov|m4v|ogv)$/i.test(ext(file.name)));
    if (BAD_EXT.test(file.name)) {
      errors.push(`${file.name}: this format is not supported in the browser. Use MP4/WebM/MOV video or JPG/PNG/WebP photos.`);
      continue;
    }
    if (!isImage && !isVideo) {
      errors.push(`${file.name}: not a photo or video file.`);
      continue;
    }
    const url = URL.createObjectURL(file);
    try {
      const info = isImage ? await inspectImage(url) : await inspectVideo(url);
      const asset: MediaAsset = {
        id: uid('m'),
        name: file.name,
        kind: isImage ? 'image' : 'video',
        mime: mime || (isImage ? 'image/*' : 'video/*'),
        url,
        size: file.size,
        width: info.width,
        height: info.height,
        duration: isImage ? 0 : (info as unknown as { duration: number }).duration,
      };
      assetRuntime.add({
        id: asset.id,
        name: asset.name,
        kind: asset.kind,
        mime: asset.mime,
        url: asset.url,
        duration: asset.duration,
        width: asset.width,
        height: asset.height,
        size: asset.size,
      });
      assets.push(asset);
      blobs.set(asset.id, file);
    } catch (error) {
      URL.revokeObjectURL(url);
      errors.push(`${file.name}: ${error instanceof Error ? error.message : 'could not load this file.'}`);
    }
  }
  return { assets, errors, blobs };
}

export function releaseEditorMedia(asset: MediaAsset): void {
  assetRuntime.remove(asset.id);
  try {
    URL.revokeObjectURL(asset.url);
  } catch {
    // ignore
  }
}
