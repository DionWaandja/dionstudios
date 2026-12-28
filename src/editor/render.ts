import { assetRuntime } from '../lib/media';
import { clamp, hashString } from '../lib/utils';
import { fontFamily, filterCss, FILTERS, easeInOut, easeOut, clipSpans, sourceOffsetAt, avgSpeed, SHAPES } from './presets';
import type { EditorProject, MediaAsset, MotionId, StickerClip, TextClip, VideoClip } from './types';

const B = (min: number, max: number, v: number) => Math.min(max, Math.max(min, v));

/* ---------- Scratch canvases ---------- */

const scratchPool = new Map<string, HTMLCanvasElement>();

function scratch(key: string, W: number, H: number): HTMLCanvasElement {
  const k = `${key}@${W}x${H}`;
  let c = scratchPool.get(k);
  if (!c) {
    c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    scratchPool.set(k, c);
    if (scratchPool.size > 14) {
      const first = scratchPool.keys().next().value;
      if (first && first !== k) scratchPool.delete(first);
    }
  }
  return c;
}

function ctxOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const c = canvas.getContext('2d');
  if (!c) throw new Error('This browser cannot create a 2D canvas for rendering.');
  return c;
}

/* ---------- Background segmentation hook (optional, browser-provided) ---------- */

interface SegmenterHook {
  segment: (source: HTMLCanvasElement) => Promise<HTMLCanvasElement | ImageData | null> | HTMLCanvasElement | ImageData | null;
}

function getSegmenter(): SegmenterHook | null {
  if (typeof window === 'undefined') return null;
  const hook = (window as unknown as { DionBackgroundRemoval?: SegmenterHook }).DionBackgroundRemoval;
  const mp = (window as unknown as { SelfieSegmentation?: unknown }).SelfieSegmentation;
  if (hook && typeof hook.segment === 'function') return hook;
  if (mp) return null;
  return null;
}

export function backgroundRemovalSupported(): boolean {
  return Boolean(getSegmenter());
}

/* ---------- Source frames + slow-motion interpolation ---------- */

const FRAME_STEP = 1 / 30;
const frameCache = new Map<string, HTMLCanvasElement>();

function cacheFrame(key: string, canvas: HTMLCanvasElement): void {
  frameCache.set(key, canvas);
  while (frameCache.size > 5) {
    const first = frameCache.keys().next().value;
    if (first && first !== key) frameCache.delete(first);
    else break;
  }
}

async function captureVideoFrame(asset: MediaAsset, time: number): Promise<HTMLCanvasElement | null> {
  const video = assetRuntime.getVideo(asset.id);
  if (!video) return null;
  const target = clamp(time, 0, Math.max(0, asset.duration - 0.03));
  await assetRuntime.seekVideo(asset.id, target);
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
  const c = canvas.getContext('2d');
  if (!c) return null;
  c.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Frame-blended slow motion: the two nearest source frames are decoded and
 * cross-faded, so 0.5x, 0.25x and 0.2x play smoothly instead of stepping.
 */
async function getBlendedFrame(
  asset: MediaAsset,
  srcTime: number,
  W: number,
  H: number
): Promise<{ source: CanvasImageSource; w: number; h: number } | null> {
  const f = Math.max(0, srcTime / FRAME_STEP);
  const i0 = Math.floor(f);
  const frac = f - i0;
  const k0 = `${asset.id}:${i0}`;
  let c0 = frameCache.get(k0);
  if (!c0) {
    const captured = await captureVideoFrame(asset, i0 * FRAME_STEP);
    if (!captured) return null;
    c0 = captured;
    cacheFrame(k0, c0);
  }
  if (frac < 0.05) return { source: c0, w: c0.width, h: c0.height };
  const k1 = `${asset.id}:${i0 + 1}`;
  let c1 = frameCache.get(k1);
  if (!c1) {
    const captured = await captureVideoFrame(asset, (i0 + 1) * FRAME_STEP);
    if (!captured) return { source: c0, w: c0.width, h: c0.height };
    c1 = captured;
    cacheFrame(k1, c1);
  }
  const mix = scratch('blend', c0.width, c0.height);
  const mctx = ctxOf(mix);
  mctx.globalAlpha = 1;
  mctx.drawImage(c0, 0, 0);
  mctx.globalAlpha = clamp(frac, 0, 1);
  mctx.drawImage(c1, 0, 0);
  mctx.globalAlpha = 1;
  return { source: mix, w: mix.width, h: mix.height };
  void W;
  void H;
}

/* ---------- Motion ---------- */

interface MotionT {
  scale: number;
  scaleX: number;
  tx: number;
  ty: number;
  rot: number;
  skew: number;
  blur: number;
}

function seededPhase(seed: string): number {
  return ((hashString(seed) % 1000) / 1000) * Math.PI * 2;
}

function motionAt(motion: MotionId, strength: number, p: number, seed: string, W: number, H: number): MotionT {
  const s = clamp(strength, 0.1, 1.6);
  const e = easeInOut(clamp(p, 0, 1));
  const ph = seededPhase(seed);
  const out: MotionT = { scale: 1, scaleX: 1, tx: 0, ty: 0, rot: 0, skew: 0, blur: 0 };
  switch (motion) {
    case 'push-in':
      out.scale = 1 + 0.24 * s * e;
      break;
    case 'pull-out':
      out.scale = 1 + 0.24 * s * (1 - e) + 0.01;
      break;
    case 'zoom-in':
      out.scale = 1 + 0.55 * s * e;
      out.scaleX = 1 + 0.08 * s * e;
      break;
    case 'zoom-out':
      out.scale = 1 + 0.55 * s * (1 - e);
      break;
    case 'pan-left':
      out.scale = 1.2 + 0.04 * s;
      out.tx = (0.5 - e) * 0.18 * W * s;
      break;
    case 'pan-right':
      out.scale = 1.2 + 0.04 * s;
      out.tx = (e - 0.5) * 0.18 * W * s;
      break;
    case 'pan-up':
      out.scale = 1.2 + 0.04 * s;
      out.ty = (0.5 - e) * 0.18 * H * s;
      break;
    case 'pan-down':
      out.scale = 1.2 + 0.04 * s;
      out.ty = (e - 0.5) * 0.18 * H * s;
      break;
    case 'shake': {
      out.scale = 1.14 + 0.03 * s;
      const env = 1;
      out.tx = (Math.sin(p * Math.PI * 22 + ph) * 0.02 + Math.sin(p * Math.PI * 37) * 0.008) * W * s * env;
      out.ty = (Math.cos(p * Math.PI * 19 + ph) * 0.018 + Math.sin(p * Math.PI * 31 + ph) * 0.007) * H * s * env;
      out.rot = Math.sin(p * Math.PI * 24 + ph) * 0.014 * s;
      break;
    }
    case 'orbit-left':
    case 'orbit-right': {
      const dir = motion === 'orbit-left' ? -1 : 1;
      out.scale = 1.2 + 0.04 * s;
      out.tx = dir * (e - 0.5) * 0.14 * W * s;
      out.rot = dir * (e - 0.5) * 0.04 * s;
      out.scaleX = 1 - 0.05 * Math.sin(Math.PI * e) * s;
      out.skew = dir * 0.03 * Math.sin(Math.PI * e) * s;
      out.ty = (0.5 - e) * 0.016 * H * s;
      break;
    }
    case 'whip-left':
    case 'whip-right': {
      const dir = motion === 'whip-left' ? -1 : 1;
      out.scale = 1.28 + 0.05 * s;
      out.tx = dir * (e - 0.5) * 0.22 * W * s;
      out.blur = Math.pow(Math.sin(Math.PI * clamp(p, 0, 1)), 2) * 0.016 * W * s;
      out.rot = dir * (e - 0.5) * 0.03 * s;
      break;
    }
    case 'handheld':
      out.scale = 1.14 + 0.03 * s;
      out.tx = (Math.sin(p * Math.PI * 3.3 + ph) * 0.016 + Math.sin(p * Math.PI * 8.1 + ph * 2) * 0.006) * W * s;
      out.ty = (Math.cos(p * Math.PI * 2.7 + ph * 1.3) * 0.014 + Math.sin(p * Math.PI * 7.3 + ph) * 0.005) * H * s;
      out.rot = (Math.sin(p * Math.PI * 2.1 + ph) * 0.02 + Math.sin(p * Math.PI * 6.7) * 0.008) * s;
      break;
    case 'dolly-zoom':
      out.scale = 1 + 0.38 * s * e;
      out.scaleX = 1 - 0.085 * Math.sin(Math.PI * e) * s;
      out.rot = (e - 0.5) * 0.045 * s;
      break;
    case 'none':
    default:
      out.scale = 1.001;
  }
  return out;
}

function setFilter(ctx: CanvasRenderingContext2D, value: string): void {
  try {
    ctx.filter = value;
  } catch {
    // Canvas filters are optional.
  }
}

/* ---------- One clip frame ---------- */

function drawPlaceholder(ctx: CanvasRenderingContext2D, W: number, H: number, label: string): void {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#17120d');
  g.addColorStop(1, '#2a1d0c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(240,181,82,0.85)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const base = Math.min(W, H);
  ctx.font = `600 ${Math.round(base * 0.05)}px 'Cormorant Garamond', Georgia, serif`;
  ctx.fillText('Media missing', W / 2, H / 2 - base * 0.03);
  ctx.font = `500 ${Math.round(base * 0.026)}px 'Manrope', Arial, sans-serif`;
  ctx.fillStyle = 'rgba(246,239,226,0.65)';
  ctx.fillText(label.slice(0, 34), W / 2, H / 2 + base * 0.035);
}

interface SourceLayerOpts {
  fit: 'fill' | 'fit';
  motion: MotionT | null;
  filter: string;
}

function drawCroppedLayer(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  clip: VideoClip,
  W: number,
  H: number,
  opts: SourceLayerOpts
): void {
  const crop = clip.crop;
  const cw = Math.max(2, sw * clamp(crop.w, 0.05, 1));
  const ch = Math.max(2, sh * clamp(crop.h, 0.05, 1));
  const cx = clamp(crop.x, 0, 1 - clamp(crop.w, 0.05, 1)) * sw;
  const cy = clamp(crop.y, 0, 1 - clamp(crop.h, 0.05, 1)) * sh;
  const rot = (clip.rotate * Math.PI) / 180;
  const m = opts.motion;
  const totalRot = rot + (m?.rot ?? 0);
  const cos = Math.abs(Math.cos(totalRot));
  const sin = Math.abs(Math.sin(totalRot));
  const rw = cw * cos + ch * sin;
  const rh = cw * sin + ch * cos;
  const scale = opts.fit === 'fill' ? Math.max(W / rw, H / rh) : Math.min(W / rw, H / rh);
  const zoom = m ? m.scale : 1;
  ctx.save();
  setFilter(ctx, opts.filter || 'none');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(W / 2 + (m?.tx ?? 0), H / 2 + (m?.ty ?? 0));
  if (totalRot) ctx.rotate(totalRot);
  ctx.transform((clip.flipH ? -1 : 1) * (m?.scaleX ?? 1) * zoom, 0, (m?.skew ?? 0) * zoom, (clip.flipV ? -1 : 1) * zoom, 0, 0);
  const dw = cw * scale;
  const dh = ch * scale;
  ctx.drawImage(source, cx, cy, cw, ch, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

function drawVignetteAndGrain(ctx: CanvasRenderingContext2D, W: number, H: number, clip: VideoClip, seed: string): void {
  const a = clip.adjust;
  const base = Math.min(W, H);
  if (Math.abs(a.temperature) > 0.5) {
    const warm = a.temperature > 0;
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = clamp(Math.abs(a.temperature) / 100, 0, 1) * 0.75;
    ctx.fillStyle = warm ? '#ff9a3c' : '#3c8cff';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  if (a.vignette > 0.5) {
    const k = clamp(a.vignette / 100, 0, 1);
    const g = ctx.createRadialGradient(W / 2, H * 0.48, base * 0.3, W / 2, H * 0.48, Math.hypot(W, H) * 0.62);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.62, `rgba(0,0,0,${0.16 * k})`);
    g.addColorStop(1, `rgba(0,0,0,${0.72 * k})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  const preset = FILTERS.find((f) => f.id === clip.filter);
  if (preset?.tint) {
    const k = clamp(clip.filterStrength / 100, 0, 1);
    if (k > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = preset.tint.mode;
      ctx.globalAlpha = preset.tint.alpha * k;
      ctx.fillStyle = preset.tint.color;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }
  if (a.grain > 0.5) {
    const k = clamp(a.grain / 100, 0, 1);
    let h = hashString(seed) || 1;
    const rnd = () => {
      h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
      return h / 0x100000000;
    };
    const count = Math.round(base * 0.16);
    ctx.save();
    for (let i = 0; i < count; i += 1) {
      const x = rnd() * W;
      const y = rnd() * H;
      const alpha = (0.04 + rnd() * 0.14) * k;
      const s = Math.max(1, base * 0.0016 * (rnd() > 0.85 ? 2 : 1));
      ctx.fillStyle = rnd() > 0.5 ? `rgba(255,240,214,${alpha})` : `rgba(0,0,0,${alpha})`;
      ctx.fillRect(x, y, s, s);
    }
    ctx.restore();
  }
}

async function drawClipFrame(
  ctx: CanvasRenderingContext2D,
  project: EditorProject,
  media: Map<string, MediaAsset>,
  clip: VideoClip,
  localTime: number,
  W: number,
  H: number,
  globalTime: number
): Promise<void> {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = project.background;
  ctx.fillRect(0, 0, W, H);
  const asset = media.get(clip.mediaId);
  if (!asset) {
    drawPlaceholder(ctx, W, H, clip.name || 'Clip');
    ctx.restore();
    return;
  }

  let source: CanvasImageSource | null = null;
  let sw = asset.width;
  let sh = asset.height;
  const dur = Math.max(0.01, clip.duration);
  const p = clamp(localTime / dur, 0, 1);
  const isVideo = clip.kind !== 'image';

  if (clip.kind === 'image') {
    const img = assetRuntime.getImage(asset.id);
    if (img && img.complete && img.naturalWidth) {
      source = img;
      sw = img.naturalWidth;
      sh = img.naturalHeight;
    }
  } else {
    const video = assetRuntime.getVideo(asset.id);
    if (video) {
      const offset = clip.kind === 'freeze' ? 0 : sourceOffsetAt(clip, localTime);
      let srcTime: number;
      if (clip.kind === 'freeze') srcTime = clip.sourceStart;
      else if (clip.reverse) srcTime = clip.sourceStart + clip.sourceDuration - offset;
      else srcTime = clip.sourceStart + offset;
      srcTime = clamp(srcTime, 0, Math.max(0, asset.duration - 0.03));
      const slow = clip.interpolate && clip.kind === 'video' && avgSpeed(clip.speed, clip.ramp) < 0.985 && offset < clip.sourceDuration + 0.02;
      if (slow) {
        const blended = await getBlendedFrame(asset, srcTime, W, H);
        if (blended) {
          source = blended.source;
          sw = blended.w;
          sh = blended.h;
        }
      } else {
        await assetRuntime.seekVideo(asset.id, srcTime);
        if (video.readyState >= 2 && video.videoWidth) {
          source = video;
          sw = video.videoWidth;
          sh = video.videoHeight;
        }
      }
    }
  }

  if (!source) {
    drawPlaceholder(ctx, W, H, clip.name || asset.name);
    ctx.restore();
    return;
  }

  // Combined filter string.
  const parts: string[] = [];
  const fcss = filterCss(clip.filter, clamp(clip.filterStrength / 100, 0, 1));
  if (fcss !== 'none') parts.push(fcss);
  const a = clip.adjust;
  if (a.brightness) parts.push(`brightness(${clamp(1 + a.brightness / 100, 0.1, 3)})`);
  if (a.contrast) parts.push(`contrast(${clamp(1 + a.contrast / 100, 0.1, 3)})`);
  if (a.saturation) parts.push(`saturate(${clamp(1 + a.saturation / 100, 0, 3)})`);
  const motion = motionAt(clip.motion, clip.motionStrength, p, clip.id, W, H);
  const blur = motion.blur;
  if (blur > 0.3) parts.push(`blur(${blur.toFixed(2)}px)`);
  const filter = parts.join(' ') || 'none';

  const wantBlurBg = (clip.bgEffect === 'blur' || clip.bgEffect === 'remove') && clip.fit === 'fit';
  if (wantBlurBg) {
    // Blurred fill behind the fitted footage.
    const bgFilter = ['blur(28px)', 'brightness(0.55)', 'saturate(1.15)'].join(' ');
    drawCroppedLayer(ctx, source, sw, sh, clip, W, H, { fit: 'fill', motion: null, filter: bgFilter });
    ctx.fillStyle = 'rgba(11,10,9,0.28)';
    ctx.fillRect(0, 0, W, H);
    let fg: CanvasImageSource | null = null;
    if (clip.bgEffect === 'remove') {
      const seg = getSegmenter();
      if (seg) {
        try {
          const srcCanvas = scratch('seg-src', Math.min(640, Math.round((sw / sh) * 360 || 360)), 360);
          ctxOf(srcCanvas).drawImage(source, 0, 0, srcCanvas.width, srcCanvas.height);
          const cut = await seg.segment(srcCanvas);
          if (cut instanceof HTMLCanvasElement) fg = cut;
          else if (cut && 'data' in cut) {
            const t = scratch('seg-cut', srcCanvas.width, srcCanvas.height);
            const tc = ctxOf(t);
            tc.putImageData(cut as ImageData, 0, 0);
            tc.globalCompositeOperation = 'destination-in';
            tc.drawImage(srcCanvas, 0, 0);
            fg = t;
          }
        } catch {
          fg = null;
        }
      }
    }
    drawCroppedLayer(ctx, fg ?? source, fg ? 640 : sw, fg ? 360 : sh, clip, W, H, { fit: 'fit', motion, filter });
  } else {
    drawCroppedLayer(ctx, source, sw, sh, clip, W, H, { fit: clip.fit, motion, filter });
  }

  drawVignetteAndGrain(ctx, W, H, clip, `${clip.id}:${Math.floor(globalTime * 20)}`);
  ctx.restore();
}

/* ---------- Text ---------- */

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const next = `${current} ${words[i]}`;
      if (ctx.measureText(next).width > maxWidth && current) {
        lines.push(current);
        current = words[i];
      } else {
        current = next;
      }
    }
    lines.push(current);
  }
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawTextClip(ctx: CanvasRenderingContext2D, clip: TextClip, t: number, W: number, H: number): void {
  const local = t - clip.timelineStart;
  const dur = Math.max(0.1, clip.duration);
  if (local < -0.01 || local > dur + 0.01) return;
  const lp = clamp(local, 0, dur);
  const base = Math.min(W, H);
  const size = clip.size * base;
  const family = fontFamily(clip.font);
  const anim = clip.animation;
  const inDur = Math.min(0.35, dur * 0.3);
  const outDur = Math.min(0.25, dur * 0.2);
  const inP = clamp(lp / Math.max(0.01, inDur), 0, 1);
  const outP = clamp((dur - lp) / Math.max(0.01, outDur), 0, 1);
  const edgeAlpha = Math.min(inP, outP);
  let alpha = 1;
  let scale = 1;
  let dx = 0;
  let dy = 0;
  let blurPx = 0;
  switch (anim) {
    case 'fade':
      alpha = edgeAlpha;
      break;
    case 'pop': {
      alpha = Math.min(1, inP * 2) * outP;
      const overshoot = 1 + 0.18 * Math.sin(Math.PI * clamp(lp / (inDur * 1.6), 0, 1));
      scale = (0.55 + 0.45 * easeOut(inP)) * overshoot;
      break;
    }
    case 'slide':
      alpha = edgeAlpha;
      dy = (1 - easeOut(inP)) * base * 0.1;
      break;
    case 'bounce': {
      alpha = Math.min(1, inP * 2.5) * outP;
      const b = easeOut(inP);
      dy = -(1 - b) * base * 0.14 - Math.abs(Math.sin(lp * 9)) * base * 0.018 * Math.exp(-lp * 2.5);
      scale = 0.85 + 0.15 * b;
      break;
    }
    case 'blur':
      alpha = edgeAlpha;
      blurPx = (1 - easeOut(inP)) * base * 0.02;
      scale = 0.94 + 0.06 * easeOut(inP);
      break;
    case 'typewriter':
    case 'karaoke':
      alpha = outP;
      break;
    default:
      alpha = 1;
  }
  if (alpha <= 0.001) return;

  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  if (blurPx > 0.2) setFilter(ctx, `blur(${blurPx.toFixed(2)}px)`);
  const text = clip.uppercase ? clip.text.toUpperCase() : clip.text;
  ctx.font = `${clip.weight} ${size}px ${family}`;
  const maxWidth = W * (clip.role === 'title' ? 0.86 : 0.88);
  let lines = wrapLines(ctx, text, maxWidth);
  const lineH = size * 1.14;
  const totalH = lines.length * lineH;
  const cx = clip.x * W + dx;
  const cy = clip.y * H + dy;

  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));

  const typeReveal = anim === 'typewriter' ? Math.floor(lp * 24) : Number.POSITIVE_INFINITY;
  let remaining = typeReveal;
  if (anim === 'typewriter') {
    lines = lines.map((line) => {
      if (remaining <= 0) return '';
      const shown = line.slice(0, remaining);
      remaining -= line.length + 1;
      return shown;
    });
  }

  if (clip.box) {
    const padX = size * 0.62;
    const padY = size * 0.4;
    ctx.save();
    if (clip.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = base * 0.03;
      ctx.shadowOffsetY = base * 0.006;
    }
    roundRect(ctx, -widest / 2 - padX, -totalH / 2 - padY + size * 0.08, widest + padX * 2, totalH + padY * 2 - size * 0.14, size * 0.34);
    ctx.fillStyle = clip.boxColor;
    ctx.fill();
    ctx.strokeStyle = 'rgba(240,181,82,0.5)';
    ctx.lineWidth = Math.max(1, base * 0.002);
    ctx.stroke();
    ctx.restore();
  }

  const top = -totalH / 2 + size * 0.82;
  const drawLines = (fill: string | null, highlightPortion = 1, stroke = false) => {
    lines.forEach((line, i) => {
      const y = top + i * lineH;
      if (!line) return;
      ctx.save();
      if (highlightPortion < 1) {
        const w = ctx.measureText(line).width;
        ctx.beginPath();
        ctx.rect(-w / 2 - 4, y - size * 1.1, (w + 8) * highlightPortion, size * 1.5);
        ctx.clip();
      }
      if (stroke && clip.strokeWidth > 0.0005) {
        ctx.lineWidth = clip.strokeWidth * base;
        ctx.strokeStyle = clip.strokeColor;
        ctx.strokeText(line, 0, y);
      } else {
        if (clip.shadow) {
          ctx.shadowColor = 'rgba(0,0,0,0.62)';
          ctx.shadowBlur = size * 0.26;
          ctx.shadowOffsetY = size * 0.05;
        }
        ctx.fillStyle = fill ?? clip.color;
        ctx.fillText(line, 0, y);
      }
      ctx.restore();
    });
  };

  if (anim === 'karaoke') {
    drawLines(null, 1, true);
    drawLines(null, 1, false);
    const kp = clamp(lp / (dur * 0.85), 0, 1);
    const totalChars = Math.max(1, lines.reduce((n, l) => n + l.length, 0));
    let consumed = 0;
    lines.forEach((line, i) => {
      const y = top + i * lineH;
      const share = clamp((kp * totalChars - consumed) / Math.max(1, line.length), 0, 1);
      consumed += line.length;
      if (share <= 0 || !line) return;
      const w = ctx.measureText(line).width;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-w / 2 - 4, y - size * 1.1, (w + 8) * share, size * 1.5);
      ctx.clip();
      if (clip.shadow) {
        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = size * 0.2;
      }
      ctx.fillStyle = '#f0b552';
      ctx.fillText(line, 0, y);
      ctx.restore();
    });
  } else {
    drawLines(null, 1, true);
    drawLines(null, 1, false);
  }
  ctx.restore();
}

/* ---------- Stickers ---------- */

function drawStickerClip(ctx: CanvasRenderingContext2D, clip: StickerClip, t: number, W: number, H: number): void {
  const local = t - clip.timelineStart;
  const dur = Math.max(0.1, clip.duration);
  if (local < -0.01 || local > dur + 0.01) return;
  const lp = clamp(local, 0, dur);
  const fade = Math.min(1, lp / 0.18, (dur - lp) / 0.18);
  if (fade <= 0.001) return;
  const base = Math.min(W, H);
  const size = clip.size * base;
  const pop = 1 + 0.12 * Math.sin(Math.PI * clamp(lp / 0.32, 0, 1));
  ctx.save();
  ctx.globalAlpha = clamp(clip.opacity, 0, 1) * clamp(fade, 0, 1);
  ctx.translate(clip.x * W, clip.y * H);
  ctx.rotate((clip.rotation * Math.PI) / 180);
  ctx.scale(pop, pop);
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = size * 0.1;
  ctx.shadowOffsetY = size * 0.03;
  if (clip.kind === 'emoji') {
    ctx.font = `${Math.round(size)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.fillText(clip.value, 0, size * 0.06);
  } else {
    const shape = SHAPES.find((s) => s.id === clip.value);
    if (shape?.text) {
      ctx.font = `800 ${Math.round(size * 0.34)}px 'Manrope', 'Arial Black', sans-serif`;
      const tw = ctx.measureText(shape.text).width;
      const padX = size * 0.2;
      const bw = tw + padX * 2;
      const bh = size * 0.56;
      roundRect(ctx, -bw / 2, -bh / 2, bw, bh, bh * 0.28);
      ctx.fillStyle = clip.color;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#0b0a09';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(shape.text, 0, size * 0.02);
    } else if (shape?.path) {
      const path = new Path2D(shape.path);
      ctx.scale(size / 24, size / 24);
      ctx.translate(-12, -12);
      ctx.fillStyle = clip.color;
      ctx.fill(path, 'evenodd');
      if (shape.stroke) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = clip.color;
        ctx.lineWidth = 1.1;
        ctx.stroke(path);
      }
    }
  }
  ctx.restore();
}

function drawWatermark(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  const base = Math.min(W, H);
  const size = Math.max(11, base * 0.026);
  const text = 'DION STUDIOS';
  ctx.save();
  ctx.font = `800 ${size}px 'Manrope', Arial, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = size * 0.5;
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = '#f0b552';
  try {
    (ctx as unknown as { letterSpacing: string }).letterSpacing = `${size * 0.18}px`;
  } catch {
    // optional
  }
  ctx.fillText(text, W - base * 0.045, H - base * 0.035);
  ctx.restore();
}

/* ---------- Transitions ---------- */

function bounceOut(t: number): number {
  let x = clamp(t, 0, 1);
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

function drawScaled(
  ctx: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  W: number,
  H: number,
  sx: number,
  sy: number,
  ox = 0,
  oy = 0,
  rot = 0,
  filter = 'none'
): void {
  ctx.save();
  if (filter !== 'none') setFilter(ctx, filter);
  ctx.translate(W / 2 + ox, H / 2 + oy);
  if (rot) ctx.rotate(rot);
  ctx.scale(sx, sy);
  ctx.drawImage(img, -W / 2, -H / 2, W, H);
  ctx.restore();
}

function tinted(src: HTMLCanvasElement, W: number, H: number, color: string): HTMLCanvasElement {
  const t = scratch('tint', W, H);
  const c = ctxOf(t);
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  c.clearRect(0, 0, W, H);
  c.drawImage(src, 0, 0);
  c.globalCompositeOperation = 'multiply';
  c.fillStyle = color;
  c.fillRect(0, 0, W, H);
  c.globalCompositeOperation = 'source-over';
  return t;
}

function drawTransition(ctx: CanvasRenderingContext2D, type: string, pRaw: number, A: HTMLCanvasElement, B: HTMLCanvasElement, W: number, H: number): void {
  const p = clamp(pRaw, 0, 1);
  const base = Math.min(W, H);
  const diag = Math.hypot(W, H);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  setFilter(ctx, 'none');

  const dip = (color: string) => {
    if (p < 0.5) {
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = p * 2;
    } else {
      ctx.drawImage(B, 0, 0);
      ctx.globalAlpha = (1 - p) * 2;
    }
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
  };

  const rgbSplit = (strength: number, alpha: number) => {
    // A under, B crossfaded, with red/cyan fringes.
    ctx.drawImage(A, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.drawImage(B, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'screen';
    const d = strength * Math.sin(Math.PI * p);
    ctx.globalAlpha = Math.min(1, alpha + 0.35);
    ctx.drawImage(tinted(B, W, H, '#ff2a2a'), -d, 0);
    ctx.drawImage(tinted(B, W, H, '#2affff'), d, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  };

  const slidePair = (ax: number, ay: number, bx: number, by: number, alpha = 1) => {
    ctx.globalAlpha = alpha;
    ctx.drawImage(A, ax, ay);
    ctx.drawImage(B, bx, by);
    ctx.globalAlpha = 1;
  };

  const dirX = (dir: 'left' | 'right' | 'up' | 'down') => dir;

  switch (type) {
    case 'fade':
    case 'dissolve':
    case 'sepia-fade': {
      if (type === 'sepia-fade') {
        dip('rgba(196,150,92,0.95)');
        break;
      }
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = p;
      ctx.drawImage(B, 0, 0);
      break;
    }
    case 'dip-black':
      dip('#000000');
      break;
    case 'dip-white':
      dip('#ffffff');
      break;
    case 'flash': {
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = p * 0.9;
      ctx.drawImage(B, 0, 0);
      ctx.globalAlpha = Math.sin(Math.PI * p) * 0.9;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
      break;
    }
    case 'light-leak': {
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = p;
      ctx.drawImage(B, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'screen';
      const g = ctx.createLinearGradient(W * (1 - p) * 0.9 - W * 0.2, 0, W * (1 - p) * 0.9 + W * 0.35, H);
      g.addColorStop(0, 'rgba(255,120,40,0)');
      g.addColorStop(0.4, `rgba(255,150,60,${0.55 * Math.sin(Math.PI * p)})`);
      g.addColorStop(0.6, `rgba(255,90,140,${0.4 * Math.sin(Math.PI * p)})`);
      g.addColorStop(1, 'rgba(255,90,140,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      break;
    }
    case 'film-burn': {
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = p;
      ctx.drawImage(B, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'screen';
      const q = Math.sin(Math.PI * p);
      const r = ctx.createRadialGradient(W * 0.3, H * 0.4, 0, W * 0.3, H * 0.4, diag * (0.15 + p * 0.6));
      r.addColorStop(0, `rgba(255,230,170,${0.95 * q})`);
      r.addColorStop(0.35, `rgba(255,140,40,${0.8 * q})`);
      r.addColorStop(0.7, `rgba(160,40,0,${0.45 * q})`);
      r.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = r;
      ctx.fillRect(0, 0, W, H);
      const r2 = ctx.createRadialGradient(W * 0.82, H * 0.72, 0, W * 0.82, H * 0.72, diag * (0.05 + p * 0.4));
      r2.addColorStop(0, `rgba(255,200,120,${0.7 * q})`);
      r2.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = r2;
      ctx.fillRect(0, 0, W, H);
      break;
    }
    case 'slide-left':
      slidePair(-p * W, 0, (1 - p) * W, 0);
      break;
    case 'slide-right':
      slidePair(p * W, 0, -(1 - p) * W, 0);
      break;
    case 'slide-up':
      slidePair(0, -p * H, 0, (1 - p) * H);
      break;
    case 'slide-down':
      slidePair(0, p * H, 0, -(1 - p) * H);
      break;
    case 'push-left':
      slidePair(-p * W, 0, W - p * W, 0);
      break;
    case 'push-right':
      slidePair(p * W, 0, -W + p * W, 0);
      break;
    case 'push-up':
      slidePair(0, -p * H, 0, H - p * H);
      break;
    case 'push-down':
      slidePair(0, p * H, 0, -H + p * H);
      break;
    case 'wipe-left':
      ctx.drawImage(A, 0, 0);
      ctx.beginPath();
      ctx.rect(W - p * W, 0, p * W, H);
      ctx.clip();
      ctx.drawImage(B, 0, 0);
      break;
    case 'wipe-right':
      ctx.drawImage(A, 0, 0);
      ctx.beginPath();
      ctx.rect(0, 0, p * W, H);
      ctx.clip();
      ctx.drawImage(B, 0, 0);
      break;
    case 'wipe-up':
      ctx.drawImage(A, 0, 0);
      ctx.beginPath();
      ctx.rect(0, H - p * H, W, p * H);
      ctx.clip();
      ctx.drawImage(B, 0, 0);
      break;
    case 'wipe-down':
      ctx.drawImage(A, 0, 0);
      ctx.beginPath();
      ctx.rect(0, 0, W, p * H);
      ctx.clip();
      ctx.drawImage(B, 0, 0);
      break;
    case 'wipe-diagonal': {
      ctx.drawImage(A, 0, 0);
      const k = (1 - p) * (W + H);
      if (k <= 0) {
        ctx.drawImage(B, 0, 0);
      } else if (k < W + H) {
        ctx.beginPath();
        if (k <= W) {
          ctx.moveTo(k, 0);
          ctx.lineTo(W, 0);
          ctx.lineTo(W, H);
          ctx.lineTo(0, H);
          ctx.lineTo(0, k);
        } else {
          ctx.moveTo(W, k - W);
          ctx.lineTo(W, H);
          ctx.lineTo(k - H, H);
        }
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(B, 0, 0);
      }
      break;
    }
    case 'wipe-soft': {
      ctx.drawImage(A, 0, 0);
      const T = scratch('mask', W, H);
      const tc = ctxOf(T);
      tc.globalCompositeOperation = 'source-over';
      tc.globalAlpha = 1;
      tc.clearRect(0, 0, W, H);
      tc.drawImage(B, 0, 0);
      const soft = Math.max(8, W * 0.16);
      const edge = p * (W + soft) - soft;
      const g = tc.createLinearGradient(edge, 0, edge + soft, 0);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,1)');
      tc.globalCompositeOperation = 'destination-in';
      tc.fillStyle = g;
      tc.fillRect(0, 0, W, H);
      tc.globalCompositeOperation = 'source-over';
      ctx.drawImage(T, 0, 0);
      break;
    }
    case 'luminance-wipe': {
      ctx.drawImage(A, 0, 0);
      const T = scratch('mask', W, H);
      const tc = ctxOf(T);
      tc.globalCompositeOperation = 'source-over';
      tc.globalAlpha = 1;
      tc.clearRect(0, 0, W, H);
      tc.drawImage(B, 0, 0);
      const R = p * diag * 0.8;
      if (R > 1) {
        const g = tc.createRadialGradient(W / 2, H / 2, Math.max(0, R * 0.6), W / 2, H / 2, R);
        g.addColorStop(0, 'rgba(0,0,0,1)');
        g.addColorStop(0.75, 'rgba(0,0,0,0.85)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        tc.globalCompositeOperation = 'destination-in';
        tc.fillStyle = g;
        tc.fillRect(0, 0, W, H);
        tc.globalCompositeOperation = 'source-over';
        ctx.drawImage(T, 0, 0);
      }
      break;
    }
    case 'clock-wipe': {
      ctx.drawImage(A, 0, 0);
      if (p > 0) {
        ctx.beginPath();
        ctx.moveTo(W / 2, H / 2);
        ctx.arc(W / 2, H / 2, diag, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(B, 0, 0);
      }
      break;
    }
    case 'circle-open': {
      ctx.drawImage(A, 0, 0);
      const T = scratch('mask', W, H);
      const tc = ctxOf(T);
      tc.globalCompositeOperation = 'source-over';
      tc.clearRect(0, 0, W, H);
      tc.drawImage(B, 0, 0);
      const R = Math.max(0.01, p * diag * 0.78);
      const g = tc.createRadialGradient(W / 2, H / 2, Math.max(0, R * 0.72), W / 2, H / 2, R);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      tc.globalCompositeOperation = 'destination-in';
      tc.fillStyle = g;
      tc.fillRect(0, 0, W, H);
      tc.globalCompositeOperation = 'source-over';
      ctx.drawImage(T, 0, 0);
      break;
    }
    case 'circle-close': {
      ctx.drawImage(B, 0, 0);
      const T = scratch('mask', W, H);
      const tc = ctxOf(T);
      tc.globalCompositeOperation = 'source-over';
      tc.clearRect(0, 0, W, H);
      tc.drawImage(A, 0, 0);
      const inner = (1 - p) * diag * 1.05;
      const outer = inner + diag * 0.16;
      const g = tc.createRadialGradient(W / 2, H / 2, Math.max(0, inner), W / 2, H / 2, Math.max(1, outer));
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,1)');
      tc.globalCompositeOperation = 'destination-in';
      tc.fillStyle = g;
      tc.fillRect(0, 0, W, H);
      tc.globalCompositeOperation = 'source-over';
      ctx.drawImage(T, 0, 0);
      break;
    }
    case 'diamond-open': {
      ctx.drawImage(A, 0, 0);
      const R = p * diag * 0.82;
      if (R > 1) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(W / 2, H / 2 - R * (H / diag) * 1.35);
        ctx.lineTo(W / 2 + R * (W / diag) * 1.35, H / 2);
        ctx.lineTo(W / 2, H / 2 + R * (H / diag) * 1.35);
        ctx.lineTo(W / 2 - R * (W / diag) * 1.35, H / 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(B, 0, 0);
        ctx.restore();
      }
      break;
    }
    case 'split-bars': {
      ctx.drawImage(A, 0, 0);
      const N = 8;
      const bh = H / N;
      for (let k = 0; k < N; k += 1) {
        const prog = clamp(p * 1.6 - Math.abs(k - (N - 1) / 2) * 0.08, 0, 1);
        if (prog <= 0) continue;
        const y = k * bh;
        const h = bh + 1;
        const fromLeft = k % 2 === 0;
        const w = prog * W;
        ctx.drawImage(B, fromLeft ? 0 : W - w, y, w, h, fromLeft ? 0 : W - w, y, w, h);
      }
      break;
    }
    case 'blinds': {
      ctx.drawImage(A, 0, 0);
      const N = 10;
      const sh = H / N;
      for (let k = 0; k < N; k += 1) {
        const prog = clamp(p * 1.5 - k * 0.05, 0, 1);
        if (prog <= 0) continue;
        const w = prog * W;
        ctx.drawImage(B, 0, k * sh, w, sh + 1, 0, k * sh, w, sh + 1);
      }
      break;
    }
    case 'shutter': {
      ctx.drawImage(A, 0, 0);
      const hh = p * (H / 2);
      if (hh > 0.5) {
        ctx.drawImage(B, 0, 0, W, hh, 0, 0, W, hh);
        ctx.drawImage(B, 0, H - hh, W, hh, 0, H - hh, W, hh);
      }
      if (p > 0.6) {
        ctx.globalAlpha = (p - 0.6) / 0.4;
        ctx.drawImage(B, 0, 0);
        ctx.globalAlpha = 1;
      }
      break;
    }
    case 'mirror': {
      ctx.drawImage(A, 0, 0);
      ctx.drawImage(B, 0, 0);
      drawScaled(ctx, A, W, H, 1 - p, 1);
      break;
    }
    case 'prism': {
      ctx.drawImage(A, 0, 0);
      ctx.drawImage(B, 0, 0);
      ctx.globalAlpha = p;
      const q = (1 - p) * 0.25;
      ctx.drawImage(tinted(B, W, H, '#ff2a2a'), 0, -H * 0.04 * p);
      ctx.globalAlpha = 1;
      // three bands with slight vertical offsets
      for (let k = -1; k <= 1; k += 2) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, H / 2 + k * H * 0.34 - H * 0.16, W, H * 0.32);
        ctx.clip();
        ctx.globalAlpha = p * 0.85;
        ctx.drawImage(B, k * W * q, 0);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'zoom-in': {
      drawScaled(ctx, A, W, H, 1 + 0.12 * p, 1 + 0.12 * p);
      ctx.globalAlpha = p;
      drawScaled(ctx, B, W, H, 1.4 - 0.4 * p, 1.4 - 0.4 * p);
      break;
    }
    case 'zoom-out': {
      drawScaled(ctx, A, W, H, 1 + 0.22 * p, 1 + 0.22 * p);
      ctx.globalAlpha = p;
      drawScaled(ctx, B, W, H, 0.72 + 0.28 * p, 0.72 + 0.28 * p);
      break;
    }
    case 'zoom-blur': {
      const q = Math.sin(Math.PI * p);
      const f = `blur(${(q * base * 0.028).toFixed(1)}px)`;
      ctx.save();
      setFilter(ctx, f);
      drawScaled(ctx, A, W, H, 1 + 0.1 * p, 1 + 0.1 * p);
      ctx.globalAlpha = p;
      drawScaled(ctx, B, W, H, 1.22 - 0.22 * p, 1.22 - 0.22 * p);
      ctx.restore();
      break;
    }
    case 'zoom-rotate': {
      drawScaled(ctx, A, W, H, 1 + 0.2 * p, 1 + 0.2 * p, 0, 0, p * 0.4);
      ctx.globalAlpha = p;
      drawScaled(ctx, B, W, H, 0.6 + 0.4 * p, 0.6 + 0.4 * p, 0, 0, -(1 - p) * 0.6);
      break;
    }
    case 'spin':
    case 'spin-blur': {
      const q = Math.sin(Math.PI * p);
      const blur = type === 'spin-blur' ? `blur(${(q * base * 0.03).toFixed(1)}px)` : 'none';
      ctx.save();
      setFilter(ctx, blur);
      drawScaled(ctx, A, W, H, 1 + 0.08 * p, 1 + 0.08 * p, 0, 0, p * 0.5);
      ctx.globalAlpha = p;
      drawScaled(ctx, B, W, H, 0.72 + 0.28 * p, 0.72 + 0.28 * p, 0, 0, -(1 - p) * Math.PI * 0.5);
      ctx.restore();
      break;
    }
    case 'whip-left':
    case 'whip-right':
    case 'whip-up':
    case 'whip-down': {
      const q = Math.pow(Math.sin(Math.PI * p), 1.2);
      const blur = q * base * 0.045;
      const f = `blur(${blur.toFixed(1)}px)`;
      const dir = type === 'whip-left' ? -1 : type === 'whip-right' ? 1 : 0;
      const vdir = type === 'whip-up' ? -1 : type === 'whip-down' ? 1 : 0;
      ctx.save();
      setFilter(ctx, f);
      ctx.drawImage(A, dir * p * W * 1.1, vdir * p * H * 1.1);
      ctx.globalAlpha = clamp(0.35 + p, 0, 1);
      ctx.drawImage(B, -dir * (1 - p) * W * 1.1, -vdir * (1 - p) * H * 1.1);
      ctx.restore();
      break;
    }
    case 'shake': {
      const q = Math.sin(Math.PI * p);
      const amp = q * base * 0.035;
      const dx = Math.sin(p * 70) * amp;
      const dy = Math.cos(p * 61) * amp;
      const rot = Math.sin(p * 83) * 0.025 * q;
      ctx.save();
      ctx.translate(W / 2 + dx, H / 2 + dy);
      ctx.rotate(rot);
      ctx.translate(-W / 2, -H / 2);
      ctx.drawImage(A, 0, 0);
      const cross = clamp((p - 0.38) / 0.24, 0, 1);
      ctx.globalAlpha = cross;
      ctx.drawImage(B, 0, 0);
      ctx.restore();
      break;
    }
    case 'swing': {
      const outA = clamp(1 - p * 1.6, 0, 1);
      const inB = clamp((p - 0.3) * 1.6, 0, 1);
      ctx.save();
      ctx.translate(W / 2, 0);
      ctx.rotate(p * 0.4);
      ctx.translate(-W / 2, 0);
      ctx.globalAlpha = outA;
      ctx.drawImage(A, 0, 0);
      ctx.restore();
      ctx.save();
      ctx.translate(W / 2, 0);
      ctx.rotate(-(1 - p) * 0.4);
      ctx.translate(-W / 2, 0);
      ctx.globalAlpha = inB;
      ctx.drawImage(B, 0, 0);
      ctx.restore();
      break;
    }
    case 'bounce': {
      ctx.drawImage(A, 0, 0);
      const y = (1 - bounceOut(p)) * -H;
      ctx.drawImage(B, 0, y);
      break;
    }
    case 'flip-3d-h':
    case 'flip-3d-v': {
      const horizontal = type === 'flip-3d-h';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      if (p < 0.5) {
        const sx = Math.max(0.02, Math.cos(p * Math.PI));
        drawScaled(ctx, A, W, H, horizontal ? sx : 1, horizontal ? 1 : sx);
        ctx.fillStyle = `rgba(0,0,0,${(1 - sx) * 0.55})`;
        ctx.fillRect(0, 0, W, H);
      } else {
        const sx = Math.max(0.02, -Math.cos(p * Math.PI));
        drawScaled(ctx, B, W, H, horizontal ? sx : 1, horizontal ? 1 : sx);
        ctx.fillStyle = `rgba(0,0,0,${(1 - sx) * 0.55})`;
        ctx.fillRect(0, 0, W, H);
      }
      break;
    }
    case 'fold-h':
    case 'fold-v': {
      const horizontal = type === 'fold-h';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      const half = horizontal ? W / 2 : H / 2;
      if (p < 0.5) {
        const shift = easeInOut(p * 2) * half;
        for (let k = 0; k < 2; k += 1) {
          ctx.save();
          if (horizontal) {
            ctx.beginPath();
            ctx.rect(k * half, 0, half, H);
            ctx.clip();
            ctx.drawImage(A, k === 0 ? -shift : shift, 0);
          } else {
            ctx.beginPath();
            ctx.rect(0, k * half, W, half);
            ctx.clip();
            ctx.drawImage(A, 0, k === 0 ? -shift : shift);
          }
          ctx.restore();
        }
      } else {
        const shift = (1 - easeInOut((p - 0.5) * 2)) * half;
        for (let k = 0; k < 2; k += 1) {
          ctx.save();
          if (horizontal) {
            ctx.beginPath();
            ctx.rect(k * half, 0, half, H);
            ctx.clip();
            ctx.drawImage(B, k === 0 ? -shift : shift, 0);
          } else {
            ctx.beginPath();
            ctx.rect(0, k * half, W, half);
            ctx.clip();
            ctx.drawImage(B, 0, k === 0 ? -shift : shift);
          }
          ctx.restore();
        }
      }
      break;
    }
    case 'page-peel': {
      ctx.drawImage(B, 0, 0);
      const edgeX = W - p * (W * 1.15);
      const skew = p * H * 0.35;
      if (p < 0.999) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(edgeX, 0);
        ctx.lineTo(edgeX - skew, H);
        ctx.lineTo(0, H);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(A, 0, 0);
        ctx.restore();
        // Curl highlight along the peeled edge.
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const g = ctx.createLinearGradient(edgeX - skew, 0, edgeX, H);
        g.addColorStop(0, 'rgba(255,240,210,0)');
        g.addColorStop(0.5, `rgba(255,240,210,${0.45 * Math.sin(Math.PI * p)})`);
        g.addColorStop(1, 'rgba(255,240,210,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(edgeX, 0);
        ctx.lineTo(edgeX + skew * 0.6, H);
        ctx.lineTo(edgeX - skew, H);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.moveTo(edgeX, 0);
        ctx.lineTo(edgeX - skew, H);
        ctx.lineTo(edgeX - skew - base * 0.03, H);
        ctx.lineTo(edgeX - base * 0.03, 0);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'glitch': {
      ctx.drawImage(A, 0, 0);
      const q = Math.sin(Math.PI * p);
      let h = hashString(`g${Math.floor(p * 24)}`) || 1;
      const rnd = () => {
        h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
        return h / 0x100000000;
      };
      const N = 16;
      const sh = H / N;
      const d = W * 0.035 * q;
      for (let k = 0; k < N; k += 1) {
        const r = rnd();
        if (r < 0.3) continue;
        const off = (rnd() - 0.5) * W * 0.16 * q;
        const cmdAlpha = clamp((p - 0.08) / 0.3 + (r > 0.55 ? 0.4 : 0), 0, 1);
        ctx.globalAlpha = cmdAlpha;
        ctx.drawImage(B, 0, k * sh, W, sh, off, k * sh, W, sh);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.5 * q;
      ctx.drawImage(tinted(B, W, H, '#ff2a2a'), -d, 0);
      ctx.drawImage(tinted(B, W, H, '#2affff'), d, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      if (rnd() > 0.4) {
        ctx.fillStyle = `rgba(255,255,255,${0.25 * q})`;
        ctx.fillRect(0, rnd() * H, W, Math.max(2, H * 0.012));
      }
      break;
    }
    case 'rgb-split':
      rgbSplit(W * 0.045, p);
      break;
    case 'mosaic': {
      ctx.drawImage(A, 0, 0);
      const block = Math.max(1, Math.round((base * 0.075) * (1 - p) * 1.05));
      if (block <= 1) {
        ctx.globalAlpha = p;
        ctx.drawImage(B, 0, 0);
        ctx.globalAlpha = 1;
      } else {
        const smallW = Math.max(2, Math.ceil(W / block));
        const smallH = Math.max(2, Math.ceil(H / block));
        const small = scratch('mosaic', smallW, smallH);
        const sc = ctxOf(small);
        sc.imageSmoothingEnabled = true;
        sc.drawImage(B, 0, 0, smallW, smallH);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = p;
        ctx.drawImage(small, 0, 0, W, H);
        ctx.restore();
      }
      break;
    }
    case 'ripple': {
      ctx.drawImage(A, 0, 0);
      const N = 36;
      const bh = H / N;
      const amp = Math.sin(Math.PI * p) * W * 0.035;
      ctx.globalAlpha = Math.min(1, p * 1.15);
      for (let k = 0; k < N; k += 1) {
        const y = k * bh;
        const dx = Math.sin((k / N) * Math.PI * 7 + p * 12) * amp;
        ctx.drawImage(B, 0, y, W, bh + 1, dx, y, W, bh + 1);
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'invert': {
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = clamp(p * 1.15, 0, 1);
      ctx.drawImage(B, 0, 0);
      ctx.globalAlpha = Math.sin(Math.PI * p);
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      break;
    }
    case 'saturation-dip': {
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = clamp(p * 1.2 - 0.1, 0, 1);
      ctx.drawImage(B, 0, 0);
      ctx.globalAlpha = Math.sin(Math.PI * p);
      ctx.globalCompositeOperation = 'saturation';
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      break;
    }
    case 'blur-dissolve': {
      const q = Math.sin(Math.PI * p);
      ctx.save();
      setFilter(ctx, `blur(${Math.max(0.1, q * base * 0.03).toFixed(1)}px)`);
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = p;
      ctx.drawImage(B, 0, 0);
      ctx.restore();
      break;
    }
    default: {
      ctx.drawImage(A, 0, 0);
      ctx.globalAlpha = p;
      ctx.drawImage(B, 0, 0);
    }
  }
  ctx.restore();
  void dirX;
}

/* ---------- Whole frame ---------- */

export async function renderFrame(
  ctx: CanvasRenderingContext2D,
  project: EditorProject,
  media: Map<string, MediaAsset>,
  t: number
): Promise<void> {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  setFilter(ctx, 'none');
  ctx.fillStyle = project.background;
  ctx.fillRect(0, 0, W, H);

  const spans = clipSpans(project.clips);
  let done = false;

  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i];
    const tr = span.clip.transitionOut;
    if (!tr || tr.type === 'none' || i + 1 >= spans.length) continue;
    const next = spans[i + 1];
    const eff = Math.min(tr.duration, span.clip.duration * 0.9, next.clip.duration * 0.9);
    if (eff < 0.06) continue;
    const cut = span.end;
    if (t >= cut - eff / 2 && t <= cut + eff / 2) {
      const p = (t - (cut - eff / 2)) / eff;
      const A = scratch('A', W, H);
      const Bc = scratch('B', W, H);
      const actx = ctxOf(A);
      const bctx = ctxOf(Bc);
      await drawClipFrame(actx, project, media, span.clip, clamp(t - span.start, 0, span.clip.duration), W, H, t);
      await drawClipFrame(bctx, project, media, next.clip, clamp(t - next.start, 0, next.clip.duration), W, H, t);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      drawTransition(ctx, tr.type, clamp(p, 0, 1), A, Bc, W, H);
      done = true;
      break;
    }
  }

  if (!done) {
    let active = spans.find((s) => t >= s.start && t < s.end);
    if (!active && spans.length && t >= spans[spans.length - 1].start) active = spans[spans.length - 1];
    if (active) {
      await drawClipFrame(ctx, project, media, active.clip, clamp(t - active.start, 0, active.clip.duration), W, H, t);
    } else if (spans.length) {
      await drawClipFrame(ctx, project, media, spans[0].clip, 0, W, H, t);
    }
  }

  for (const tx of project.texts) drawTextClip(ctx, tx, t, W, H);
  for (const st of project.stickers) drawStickerClip(ctx, st, t, W, H);
  if (project.watermark) drawWatermark(ctx, W, H);
  ctx.restore();
}

/** Small helper for the timeline to know whether a clip is marked for blended slow motion. */
export function isInterpolated(clip: VideoClip): boolean {
  return clip.kind === 'video' && clip.interpolate && avgSpeed(clip.speed, clip.ramp) < 0.985;
}

export { easeInOut, easeOut };
export type { FilterPreset } from './presets';
export { FILTERS };
