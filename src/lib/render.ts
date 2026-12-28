import type {
  Aspect,
  CameraMove,
  CaptionCue,
  CaptionStyle,
  EditPlan,
  EditScene,
  ExportQuality,
  LookId,
  MediaItem,
  OverlayPosition,
  OverlayStyle,
  T2VPlan,
  T2VScene,
  T2VVisual,
  TextOverlay,
} from '../types';
import { assetRuntime } from './media';
import { clamp, hashString, round2 } from './utils';

export const FONT_DISPLAY = "'Cormorant Garamond', 'Iowan Old Style', 'Palatino Linotype', Georgia, 'Times New Roman', serif";
export const FONT_SANS = "'Manrope', 'Helvetica Neue', Arial, sans-serif";
export const FONT_HEAVY = "'Manrope', 'Arial Black', Impact, sans-serif";

export function previewSize(aspect: Aspect): { width: number; height: number } {
  if (aspect === '1:1') return { width: 600, height: 600 };
  if (aspect === '16:9') return { width: 960, height: 540 };
  return { width: 432, height: 768 };
}

export function exportSize(aspect: Aspect, quality: ExportQuality): { width: number; height: number } {
  if (quality === 'hd') {
    if (aspect === '1:1') return { width: 720, height: 720 };
    if (aspect === '16:9') return { width: 1280, height: 720 };
    return { width: 720, height: 1280 };
  }
  if (aspect === '1:1') return { width: 1080, height: 1080 };
  if (aspect === '16:9') return { width: 1920, height: 1080 };
  return { width: 1080, height: 1920 };
}

/* ---------- Small math helpers ---------- */

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function setFont(ctx: CanvasRenderingContext2D, weight: number, size: number, family: string, italic = false): void {
  ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${family}`;
}

function setFilter(ctx: CanvasRenderingContext2D, value: string): void {
  try {
    ctx.filter = value;
  } catch {
    // Older browsers ignore canvas filters; the overlay grade still applies.
  }
}

function setTracking(ctx: CanvasRenderingContext2D, px: number): void {
  try {
    (ctx as unknown as { letterSpacing?: string }).letterSpacing = `${px}px`;
  } catch {
    // optional canvas feature
  }
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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

/* ---------- Text layout ---------- */

interface FitOptions {
  maxWidth: number;
  maxHeight: number;
  maxLines: number;
  startSize: number;
  minSize?: number;
  weight: number;
  family: string;
  lineHeightFactor?: number;
  uppercase?: boolean;
}

interface FittedWords {
  lines: string[][];
  size: number;
  lineHeight: number;
  space: number;
}

export function fitWords(ctx: CanvasRenderingContext2D, rawText: string, opts: FitOptions): FittedWords {
  const text = opts.uppercase ? rawText.toUpperCase() : rawText;
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return { lines: [], size: opts.startSize, lineHeight: opts.startSize, space: 0 };
  const minSize = opts.minSize ?? opts.startSize * 0.36;
  const factor = opts.lineHeightFactor ?? 1.08;
  let size = opts.startSize;
  let best: FittedWords | null = null;

  for (let guard = 0; guard < 28; guard += 1) {
    setFont(ctx, opts.weight, size, opts.family);
    const space = ctx.measureText(' ').width;
    const lines: string[][] = [];
    let current: string[] = [];
    let currentWidth = 0;
    for (const word of words) {
      const w = ctx.measureText(word).width;
      if (current.length > 0 && currentWidth + space + w > opts.maxWidth) {
        lines.push(current);
        current = [word];
        currentWidth = w;
      } else {
        current.push(word);
        currentWidth = current.length === 1 ? w : currentWidth + space + w;
      }
    }
    if (current.length) lines.push(current);
    const lineHeight = size * factor;
    const fitted: FittedWords = { lines, size, lineHeight, space };
    if (lines.length <= opts.maxLines && lines.length * lineHeight <= opts.maxHeight) {
      return fitted;
    }
    best = fitted;
    if (size <= minSize) break;
    size = Math.max(minSize, size * 0.93);
  }

  const safe = best ?? { lines: [words], size: minSize, lineHeight: minSize * factor, space: minSize * 0.3 };
  if (safe.lines.length > opts.maxLines) {
    const clipped = safe.lines.slice(0, opts.maxLines);
    const last = clipped[clipped.length - 1];
    if (last.length) last[last.length - 1] = `${last[last.length - 1]}…`;
    return { ...safe, lines: clipped };
  }
  return safe;
}

export function linesToStrings(fitted: FittedWords): string[] {
  return fitted.lines.map((line) => line.join(' '));
}

function drawCenteredLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  cx: number,
  topY: number,
  lineHeight: number,
  draw: (line: string, x: number, baseline: number) => void
): void {
  lines.forEach((line, i) => {
    draw(line, cx, topY + i * lineHeight);
  });
}

/* ---------- Look + camera ---------- */

function lookCss(look: LookId, intensity: number): string {
  const k = clamp(intensity, 0, 1);
  switch (look) {
    case 'gold-noir':
      return `contrast(${1 + 0.16 * k}) brightness(${1 - 0.04 * k}) saturate(${1 - 0.16 * k}) sepia(${0.12 * k})`;
    case 'warm-film':
      return `contrast(${1 + 0.06 * k}) brightness(${1 + 0.03 * k}) saturate(${1 + 0.18 * k}) sepia(${0.28 * k})`;
    case 'cool-clean':
      return `contrast(${1 + 0.12 * k}) saturate(${1 + 0.02 * k}) brightness(${1 - 0.01 * k}) hue-rotate(${-8 * k}deg)`;
    case 'mono-luxe':
      return `grayscale(1) contrast(${1 + 0.24 * k}) brightness(${1 - 0.02 * k})`;
    case 'none':
    default:
      return 'none';
  }
}

function applyLookOverlay(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  look: LookId,
  intensity: number,
  grainSeed: string
): void {
  const k = clamp(intensity, 0, 1);
  const base = Math.min(W, H);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';

  if (look === 'gold-noir') {
    const warm = ctx.createRadialGradient(W * 0.82, H * 0.12, 0, W * 0.82, H * 0.12, Math.max(W, H) * 0.9);
    warm.addColorStop(0, `rgba(240,181,82,${0.16 * k})`);
    warm.addColorStop(0.45, `rgba(240,150,60,${0.06 * k})`);
    warm.addColorStop(1, 'rgba(240,150,60,0)');
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, W, H);
    const low = ctx.createLinearGradient(0, H * 0.55, 0, H);
    low.addColorStop(0, 'rgba(15,8,2,0)');
    low.addColorStop(1, `rgba(15,8,2,${0.25 * k})`);
    ctx.fillStyle = low;
    ctx.fillRect(0, 0, W, H);
  } else if (look === 'warm-film') {
    const warm = ctx.createLinearGradient(0, 0, W, H);
    warm.addColorStop(0, `rgba(255,170,90,${0.12 * k})`);
    warm.addColorStop(0.5, `rgba(255,200,140,${0.04 * k})`);
    warm.addColorStop(1, `rgba(130,70,20,${0.14 * k})`);
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, W, H);
  } else if (look === 'cool-clean') {
    const cool = ctx.createLinearGradient(0, 0, 0, H);
    cool.addColorStop(0, `rgba(60,120,255,${0.10 * k})`);
    cool.addColorStop(0.55, 'rgba(20,60,120,0)');
    cool.addColorStop(1, `rgba(0,35,60,${0.22 * k})`);
    ctx.fillStyle = cool;
    ctx.fillRect(0, 0, W, H);
  } else if (look === 'mono-luxe') {
    // If canvas filters are missing, desaturate with a blend pass.
    setFilter(ctx, 'grayscale(1)');
    const filterWorks = ctx.filter !== 'none';
    setFilter(ctx, 'none');
    if (!filterWorks) {
      ctx.globalCompositeOperation = 'saturation';
      ctx.fillStyle = 'hsl(0, 0%, 50%)';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
    const silver = ctx.createLinearGradient(0, 0, W, H);
    silver.addColorStop(0, `rgba(255,255,255,${0.06 * k})`);
    silver.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = silver;
    ctx.fillRect(0, 0, W, H);
  }

  if (look !== 'none') {
    const radius = Math.hypot(W, H) * 0.62;
    const vignette = ctx.createRadialGradient(W / 2, H * 0.48, base * 0.28, W / 2, H * 0.48, radius);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(0.68, `rgba(0,0,0,${0.12 * k})`);
    vignette.addColorStop(1, `rgba(0,0,0,${0.56 * k})`);
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);

    // A little film dust, deterministic per frame.
    const rng = seeded(`${grainSeed}`);
    const count = Math.round(base * 0.12);
    for (let i = 0; i < count; i += 1) {
      const x = rng() * W;
      const y = rng() * H;
      const a = rng() * 0.08 * k + 0.015 * k;
      const s = Math.max(1, base * 0.0014 * (rng() > 0.85 ? 2 : 1));
      ctx.fillStyle = `rgba(255,236,200,${a})`;
      ctx.fillRect(x, y, s, s);
    }
  }
  ctx.restore();
}

function seeded(seed: string): () => number {
  let h = hashString(seed) || 1;
  return () => {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    return h / 0x100000000;
  };
}

interface CameraTransform {
  scale: number;
  scaleX: number;
  tx: number;
  ty: number;
  rot: number;
  skew: number;
  blur: number;
}

function cameraTransform(motion: CameraMove, strength: number, p: number, seed: string, W: number, H: number): CameraTransform {
  const s = clamp(strength, 0, 1.4);
  const e = easeInOutCubic(clamp(p, 0, 1));
  const phase = (hashString(seed) % 1000) / 1000 * Math.PI * 2;
  const out: CameraTransform = { scale: 1.04, scaleX: 1, tx: 0, ty: 0, rot: 0, skew: 0, blur: 0 };
  switch (motion) {
    case 'push-in':
      out.scale = 1.05 + 0.2 * s * e;
      out.ty = -H * 0.006 * s * e;
      break;
    case 'pull-out':
      out.scale = 1.05 + 0.24 * s * (1 - e);
      out.ty = H * 0.006 * s * (1 - e);
      break;
    case 'orbit-left':
    case 'orbit-right': {
      const dir = motion === 'orbit-left' ? -1 : 1;
      out.scale = 1.23 + 0.035 * s;
      out.tx = dir * (e - 0.5) * 0.125 * W * s;
      out.rot = dir * (e - 0.5) * 0.032 * s;
      out.scaleX = 1 - 0.045 * Math.sin(Math.PI * e) * s;
      out.skew = dir * 0.025 * Math.sin(Math.PI * e) * s;
      out.ty = (0.5 - e) * 0.014 * H * s;
      break;
    }
    case 'whip-left':
    case 'whip-right': {
      const dir = motion === 'whip-left' ? -1 : 1;
      out.scale = 1.32 + 0.04 * s;
      out.tx = dir * (e - 0.5) * 0.2 * W * s;
      out.blur = Math.pow(Math.sin(Math.PI * clamp(p, 0, 1)), 2) * 0.014 * W * s;
      out.rot = dir * (e - 0.5) * 0.028 * s;
      break;
    }
    case 'handheld':
      out.scale = 1.14 + 0.03 * s;
      out.tx = (Math.sin(p * Math.PI * 3.3 + phase) * 0.014 + Math.sin(p * Math.PI * 8.1 + phase * 2) * 0.005) * W * s;
      out.ty = (Math.cos(p * Math.PI * 2.7 + phase * 1.3) * 0.012 + Math.sin(p * Math.PI * 7.3 + phase) * 0.004) * H * s;
      out.rot = (Math.sin(p * Math.PI * 2.1 + phase) * 0.018 + Math.sin(p * Math.PI * 6.7) * 0.007) * s;
      break;
    case 'dolly-zoom':
      out.scale = 1.08 + 0.32 * s * e;
      out.scaleX = 1 - 0.075 * Math.sin(Math.PI * e) * s;
      out.rot = (e - 0.5) * 0.04 * s;
      out.ty = (e - 0.5) * -0.02 * H * s;
      break;
    case 'none':
    default:
      out.scale = 1.015;
      break;
  }
  return out;
}

function drawWithCamera(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  srcW: number,
  srcH: number,
  W: number,
  H: number,
  motion: CameraMove,
  strength: number,
  p: number,
  seed: string,
  lookFilter: string
): CameraTransform {
  const t = cameraTransform(motion, strength, p, seed, W, H);
  const cover = Math.max(W / Math.max(1, srcW), H / Math.max(1, srcH));
  const dw = srcW * cover;
  const dh = srcH * cover;
  ctx.save();
  const filters: string[] = [];
  if (lookFilter !== 'none') filters.push(lookFilter);
  if (t.blur > 0.25) filters.push(`blur(${t.blur.toFixed(2)}px)`);
  setFilter(ctx, filters.length ? filters.join(' ') : 'none');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(W / 2 + t.tx, H / 2 + t.ty);
  ctx.rotate(t.rot);
  ctx.transform(t.scaleX * t.scale, 0, t.skew * t.scale, t.scale, 0, 0);
  ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
  return t;
}

/* ---------- Shared labels ---------- */

function drawBrandMark(ctx: CanvasRenderingContext2D, W: number, H: number, aspect: Aspect, color = '#f0b552', opacity = 0.82): void {
  const base = Math.min(W, H);
  const x = aspect === '16:9' ? W * 0.035 : W * 0.068;
  const y = aspect === '16:9' ? H * 0.085 : H * 0.052;
  const r = base * 0.019;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = r * 1.2;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, base * 0.0018);
  ctx.beginPath();
  ctx.arc(x + r, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = color;
  setFont(ctx, 700, r * 1.35, FONT_DISPLAY);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('D', x + r, y + r * 0.06);
  setFont(ctx, 700, base * 0.021, FONT_SANS);
  setTracking(ctx, base * 0.0042);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('DION STUDIOS', x + r * 2.9, y + r * 0.08);
  setTracking(ctx, 0);
  ctx.restore();
}

/* ---------- Captions ---------- */

function drawCaptions(
  ctx: CanvasRenderingContext2D,
  captions: CaptionCue[],
  t: number,
  W: number,
  H: number,
  aspect: Aspect,
  style: CaptionStyle
): void {
  const active = captions.filter((c) => c.text.trim() && t >= c.start - 0.04 && t <= c.end + 0.04);
  if (!active.length) return;
  const cue = active.reduce((latest, c) => (c.start >= latest.start ? c : latest), active[0]);
  const base = Math.min(W, H);
  const fadeIn = clamp((t - cue.start + 0.04) / 0.16, 0, 1);
  const fadeOut = clamp((cue.end - t + 0.04) / 0.12, 0, 1);
  const alpha = Math.min(fadeIn, fadeOut);
  if (alpha <= 0) return;
  const pop = 0.94 + 0.06 * easeOutCubic(fadeIn);
  const centerX = W / 2;
  const anchorY = aspect === '16:9' ? H * 0.84 : H * 0.79;
  const maxWidth = aspect === '16:9' ? W * 0.66 : W * 0.82;
  const maxHeight = H * 0.23;

  ctx.save();
  // Soft lower scrim so captions stay readable on bright clips.
  const scrim = ctx.createLinearGradient(0, H * 0.58, 0, H);
  scrim.addColorStop(0, 'rgba(0,0,0,0)');
  scrim.addColorStop(0.7, 'rgba(0,0,0,0.34)');
  scrim.addColorStop(1, 'rgba(0,0,0,0.58)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, H * 0.58, W, H * 0.42);

  ctx.globalAlpha = alpha;
  ctx.translate(centerX, anchorY);
  ctx.scale(pop, pop);
  ctx.translate(-centerX, -anchorY);

  if (style === 'bold') {
    const fitted = fitWords(ctx, cue.text, {
      maxWidth,
      maxHeight,
      maxLines: 3,
      startSize: base * 0.098,
      weight: 800,
      family: FONT_HEAVY,
      lineHeightFactor: 1.02,
      uppercase: true,
    });
    const lines = linesToStrings(fitted);
    const totalH = lines.length * fitted.lineHeight;
    const topY = anchorY - totalH / 2 + fitted.size * 0.82;
    const step = fitted.lineHeight;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    setFont(ctx, 800, fitted.size, FONT_HEAVY);
    drawCenteredLines(ctx, lines, centerX, topY, step, (line, x, y) => {
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = fitted.size * 0.22;
      ctx.shadowOffsetY = fitted.size * 0.06;
      ctx.strokeStyle = 'rgba(8,7,6,0.92)';
      ctx.lineWidth = fitted.size * 0.14;
      ctx.strokeText(line, x, y);
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      const grad = ctx.createLinearGradient(0, y - fitted.size, 0, y + fitted.size * 0.12);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(1, '#f4e8d2');
      ctx.fillStyle = grad;
      ctx.fillText(line, x, y);
    });
  } else if (style === 'editorial') {
    const fitted = fitWords(ctx, cue.text, {
      maxWidth: maxWidth * 0.94,
      maxHeight,
      maxLines: 4,
      startSize: base * 0.074,
      weight: 600,
      family: FONT_DISPLAY,
      lineHeightFactor: 1.04,
      uppercase: true,
    });
    const lines = linesToStrings(fitted);
    const totalH = lines.length * fitted.lineHeight;
    const topY = anchorY - totalH / 2 + fitted.size * 0.8;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    // Gold rule above the block.
    ctx.strokeStyle = 'rgba(240,181,82,0.95)';
    ctx.lineWidth = Math.max(1.5, base * 0.0035);
    ctx.beginPath();
    ctx.moveTo(centerX - base * 0.055, anchorY - totalH / 2 - fitted.size * 0.2);
    ctx.lineTo(centerX + base * 0.055, anchorY - totalH / 2 - fitted.size * 0.2);
    ctx.stroke();
    setFont(ctx, 600, fitted.size, FONT_DISPLAY);
    drawCenteredLines(ctx, lines, centerX, topY, fitted.lineHeight, (line, x, y) => {
      ctx.shadowColor = 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = fitted.size * 0.24;
      ctx.shadowOffsetY = fitted.size * 0.04;
      ctx.fillStyle = '#fbf5e8';
      ctx.fillText(line, x, y);
    });
  } else {
    const fitted = fitWords(ctx, cue.text, {
      maxWidth: maxWidth * 0.78,
      maxHeight: maxHeight * 0.8,
      maxLines: 2,
      startSize: base * 0.05,
      weight: 600,
      family: FONT_SANS,
      lineHeightFactor: 1.22,
    });
    const lines = linesToStrings(fitted);
    setFont(ctx, 600, fitted.size, FONT_SANS);
    const widest = Math.max(...lines.map((line) => ctx.measureText(line).width), 1);
    const padX = fitted.size * 0.95;
    const padY = fitted.size * 0.62;
    const boxW = widest + padX * 2 + fitted.size * 0.7;
    const boxH = lines.length * fitted.lineHeight + padY * 2 - fitted.size * 0.18;
    const boxX = centerX - boxW / 2;
    const boxY = anchorY - boxH / 2;
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = base * 0.035;
    roundRectPath(ctx, boxX, boxY, boxW, boxH, fitted.size * 0.42);
    ctx.fillStyle = 'rgba(11,10,9,0.72)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(240,181,82,0.48)';
    ctx.lineWidth = Math.max(1, base * 0.0018);
    ctx.stroke();
    // Gold dot marker
    ctx.beginPath();
    ctx.arc(boxX + padX * 0.55, boxY + boxH / 2, fitted.size * 0.14, 0, Math.PI * 2);
    ctx.fillStyle = '#f0b552';
    ctx.fill();
    const textLeft = boxX + padX + fitted.size * 0.35;
    const topY = boxY + padY + fitted.size * 0.8;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    setFont(ctx, 600, fitted.size, FONT_SANS);
    lines.forEach((line, i) => {
      ctx.fillStyle = '#fbf7ef';
      ctx.fillText(line, textLeft, topY + i * fitted.lineHeight);
    });
  }
  ctx.restore();
}

/* ---------- Text overlays ---------- */

function overlayCenterY(position: OverlayPosition, W: number, H: number, aspect: Aspect): number {
  if (position === 'top') return aspect === '16:9' ? H * 0.2 : H * 0.16;
  if (position === 'lower') return aspect === '16:9' ? H * 0.68 : H * 0.64;
  return aspect === '16:9' ? H * 0.42 : W / 2 > H * 0.4 ? H * 0.42 : H * 0.44;
}

function drawOverlay(ctx: CanvasRenderingContext2D, overlay: TextOverlay, t: number, W: number, H: number, aspect: Aspect): void {
  if (t < overlay.start - 0.02 || t > overlay.end + 0.02) return;
  const base = Math.min(W, H);
  const local = t - overlay.start;
  const duration = Math.max(0.1, overlay.end - overlay.start);
  const inP = easeOutCubic(clamp(local / Math.min(0.55, duration * 0.35), 0, 1));
  const outP = clamp((overlay.end - t) / Math.min(0.35, duration * 0.25), 0, 1);
  const alpha = clamp(Math.min(clamp(local / 0.22, 0, 1), outP), 0, 1);
  if (alpha <= 0) return;
  const centerY = overlayCenterY(overlay.position, W, H, aspect) + (1 - inP) * base * 0.04;
  const maxWidth = aspect === '16:9' ? W * 0.74 : W * 0.84;

  ctx.save();
  ctx.globalAlpha = alpha;

  if (overlay.style === 'title') {
    const startSize = overlay.position === 'center' ? base * 0.14 : base * 0.1;
    const fitted = fitWords(ctx, overlay.text, {
      maxWidth,
      maxHeight: H * 0.34,
      maxLines: 3,
      startSize,
      weight: 600,
      family: FONT_DISPLAY,
      lineHeightFactor: 0.98,
    });
    const lines = linesToStrings(fitted);
    const totalH = lines.length * fitted.lineHeight;
    const topY = centerY - totalH / 2 + fitted.size * 0.8;
    setFont(ctx, 600, fitted.size, FONT_DISPLAY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0,0,0,0.66)';
    ctx.shadowBlur = fitted.size * 0.24;
    ctx.shadowOffsetY = fitted.size * 0.04;
    // Gold rules above and below.
    ctx.strokeStyle = 'rgba(240,181,82,0.92)';
    ctx.lineWidth = Math.max(1.4, base * 0.0028);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = base * 0.02;
    const ruleW = Math.min(maxWidth * 0.22, base * 0.13);
    const topRuleY = centerY - totalH / 2 - fitted.size * 0.16;
    ctx.beginPath();
    ctx.moveTo(W / 2 - ruleW, topRuleY);
    ctx.lineTo(W / 2 + ruleW, topRuleY);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(W / 2, topRuleY, Math.max(1.6, base * 0.0045), 0, Math.PI * 2);
    ctx.fillStyle = '#f0b552';
    ctx.fill();
    ctx.shadowColor = 'rgba(0,0,0,0.66)';
    ctx.shadowBlur = fitted.size * 0.24;
    drawCenteredLines(ctx, lines, W / 2, topY, fitted.lineHeight, (line, x, y) => {
      ctx.fillStyle = '#fbf3e4';
      ctx.fillText(line, x, y);
    });
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(240,181,82,0.92)';
    const bottomRuleY = centerY + totalH / 2 + fitted.size * 0.12;
    const shortW = ruleW * 0.52;
    ctx.beginPath();
    ctx.moveTo(W / 2 - shortW, bottomRuleY);
    ctx.lineTo(W / 2 + shortW, bottomRuleY);
    ctx.stroke();
  } else if (overlay.style === 'bold') {
    const fitted = fitWords(ctx, overlay.text, {
      maxWidth,
      maxHeight: H * 0.22,
      maxLines: 2,
      startSize: base * 0.088,
      weight: 800,
      family: FONT_HEAVY,
      lineHeightFactor: 1.0,
      uppercase: true,
    });
    const lines = linesToStrings(fitted);
    const totalH = lines.length * fitted.lineHeight;
    const topY = centerY - totalH / 2 + fitted.size * 0.82;
    setFont(ctx, 800, fitted.size, FONT_HEAVY);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    drawCenteredLines(ctx, lines, W / 2, topY, fitted.lineHeight, (line, x, y) => {
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = fitted.size * 0.18;
      ctx.strokeStyle = 'rgba(8,7,6,0.9)';
      ctx.lineWidth = fitted.size * 0.13;
      ctx.strokeText(line, x, y);
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#f0b552';
      ctx.fillText(line, x, y);
    });
  } else {
    // Tag / pill
    const fitted = fitWords(ctx, overlay.text, {
      maxWidth: maxWidth * 0.86,
      maxHeight: H * 0.1,
      maxLines: 1,
      startSize: base * 0.034,
      weight: 700,
      family: FONT_SANS,
      lineHeightFactor: 1.1,
      uppercase: true,
    });
    const text = fitted.lines[0]?.join(' ') ?? '';
    setFont(ctx, 700, fitted.size, FONT_SANS);
    setTracking(ctx, fitted.size * 0.14);
    const tw = ctx.measureText(text).width;
    const padX = fitted.size * 1.25;
    const padY = fitted.size * 0.72;
    const boxW = Math.min(maxWidth, tw + padX * 2);
    const boxH = fitted.size + padY * 2;
    const boxX = W / 2 - boxW / 2;
    const boxY = centerY - boxH / 2;
    roundRectPath(ctx, boxX, boxY, boxW, boxH, boxH / 2);
    ctx.fillStyle = 'rgba(11,10,9,0.58)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(240,181,82,0.85)';
    ctx.lineWidth = Math.max(1.2, base * 0.0022);
    ctx.stroke();
    ctx.fillStyle = '#f0b552';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, W / 2, centerY + fitted.size * 0.02);
    setTracking(ctx, 0);
  }
  ctx.restore();
}

/* ---------- Editor frame ---------- */

function drawMissingScene(ctx: CanvasRenderingContext2D, label: string, W: number, H: number): void {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#17120d');
  g.addColorStop(1, '#2a1d0c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(240,181,82,0.8)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  setFont(ctx, 600, Math.min(W, H) * 0.05, FONT_DISPLAY);
  ctx.fillText('Media unavailable', W / 2, H / 2 - Math.min(W, H) * 0.035);
  setFont(ctx, 500, Math.min(W, H) * 0.026, FONT_SANS);
  ctx.fillStyle = 'rgba(246,239,226,0.65)';
  ctx.fillText(label.slice(0, 36), W / 2, H / 2 + Math.min(W, H) * 0.035);
}

interface MediaDrawResult {
  camera: CameraTransform | null;
  missing: boolean;
}

async function drawMediaLayer(
  ctx: CanvasRenderingContext2D,
  scene: EditScene,
  media: MediaItem | undefined,
  localTime: number,
  sceneDuration: number,
  W: number,
  H: number,
  look: LookId,
  intensity: number,
  seed: string
): Promise<MediaDrawResult> {
  const p = clamp(localTime / Math.max(0.05, sceneDuration), 0, 1);
  const filter = lookCss(look, intensity);
  if (!media) {
    drawMissingScene(ctx, 'Clip was removed', W, H);
    return { camera: null, missing: true };
  }
  if (media.kind === 'image') {
    const img = assetRuntime.getImage(media.id);
    if (!img || !img.complete || !img.naturalWidth) {
      drawMissingScene(ctx, media.name, W, H);
      return { camera: null, missing: true };
    }
    const camera = drawWithCamera(
      ctx,
      img,
      img.naturalWidth || media.width,
      img.naturalHeight || media.height,
      W,
      H,
      scene.motion,
      scene.motionStrength,
      p,
      seed,
      filter
    );
    return { camera, missing: false };
  }
  const video = assetRuntime.getVideo(media.id);
  if (!video) {
    drawMissingScene(ctx, media.name, W, H);
    return { camera: null, missing: true };
  }
  const sourceDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : media.duration;
  const srcTime = (scene.sourceStart + localTime) % Math.max(0.2, sourceDuration - 0.04);
  await assetRuntime.seekVideo(media.id, srcTime);
  if (video.readyState < 2 || !video.videoWidth) {
    drawMissingScene(ctx, media.name, W, H);
    return { camera: null, missing: true };
  }
  const camera = drawWithCamera(
    ctx,
    video,
    video.videoWidth || media.width,
    video.videoHeight || media.height,
    W,
    H,
    scene.motion,
    scene.motionStrength,
    p,
    seed,
    filter
  );
  return { camera, missing: false };
}

export async function drawEditFrame(
  ctx: CanvasRenderingContext2D,
  plan: EditPlan,
  assets: Map<string, MediaItem>,
  t: number
): Promise<void> {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const base = Math.min(W, H);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#0b0a09';
  ctx.fillRect(0, 0, W, H);

  const scenes = plan.scenes;
  if (!scenes.length) {
    ctx.restore();
    return;
  }
  const duration = scenes[scenes.length - 1].end;
  const time = clamp(t, 0, duration);
  let scene = scenes[scenes.length - 1];
  for (const s of scenes) {
    if (time >= s.start && time < s.end) {
      scene = s;
      break;
    }
  }
  const localTime = clamp(time - scene.start, 0, scene.end - scene.start);
  const sceneDuration = Math.max(0.05, scene.end - scene.start);
  const media = assets.get(scene.mediaId);
  const frameSeed = hashString(`${scene.id}-${scene.mediaId}`);
  const lookSeed = `${scene.id}:${Math.floor(time * 12)}`;

  const result = await drawMediaLayer(
    ctx,
    scene,
    media,
    localTime,
    sceneDuration,
    W,
    H,
    plan.look,
    plan.lookIntensity,
    lookSeed
  );

  if (result.missing) {
    // keep the branded fallback readable
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, 'rgba(11,10,9,0.25)');
    g.addColorStop(1, 'rgba(11,10,9,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  } else {
    applyLookOverlay(ctx, W, H, plan.look, plan.lookIntensity, lookSeed);
    if (scene.motion === 'dolly-zoom') {
      const p = clamp(localTime / sceneDuration, 0, 1);
      const pulse = Math.sin(Math.PI * p);
      const vig = ctx.createRadialGradient(W / 2, H / 2, base * 0.22, W / 2, H / 2, Math.hypot(W, H) * 0.58);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, `rgba(0,0,0,${0.18 + 0.3 * pulse})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // Overlays then captions, so captions always stay on top.
  plan.overlays.forEach((overlay) => drawOverlay(ctx, overlay, time, W, H, plan.aspect));
  drawCaptions(ctx, plan.captions, time, W, H, plan.aspect, plan.captionStyle);
  if (plan.watermark) drawBrandMark(ctx, W, H, plan.aspect);

  // A thin progress rule at the very bottom gives the cut a finished frame.
  const barY = H - Math.max(3, base * 0.007);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, barY, W, Math.max(2, base * 0.004));
  ctx.fillStyle = 'rgba(240,181,82,0.9)';
  ctx.fillRect(0, barY, W * clamp(time / duration, 0, 1), Math.max(2, base * 0.004));
  ctx.restore();
  void frameSeed;
}

/* ---------- Text-to-video ---------- */

interface Palette {
  bg: string;
  bgDeep: string;
  bg2: string;
  ink: string;
  accent: string;
  accentSoft: string;
  dark: boolean;
}

const PALETTES: Record<T2VVisual, Palette> = {
  'gold-noir': {
    bg: '#0b0a09',
    bgDeep: '#070605',
    bg2: '#1c1409',
    ink: '#f7efe1',
    accent: '#f0b552',
    accentSoft: 'rgba(240,181,82,0.2)',
    dark: true,
  },
  midnight: {
    bg: '#050b17',
    bgDeep: '#03060e',
    bg2: '#0e2342',
    ink: '#f2f7ff',
    accent: '#6aaeff',
    accentSoft: 'rgba(106,174,255,0.2)',
    dark: true,
  },
  ivory: {
    bg: '#eee3cf',
    bgDeep: '#e4d6bd',
    bg2: '#f8f2e6',
    ink: '#17130e',
    accent: '#a4650f',
    accentSoft: 'rgba(164,101,15,0.16)',
    dark: false,
  },
  ember: {
    bg: '#160805',
    bgDeep: '#0d0402',
    bg2: '#3a1308',
    ink: '#fff1e2',
    accent: '#ff8a4c',
    accentSoft: 'rgba(255,138,76,0.22)',
    dark: true,
  },
};

function fillBg(ctx: CanvasRenderingContext2D, W: number, H: number, palette: Palette): void {
  const g = ctx.createLinearGradient(0, 0, W * 0.35, H);
  g.addColorStop(0, palette.bg2);
  g.addColorStop(0.5, palette.bg);
  g.addColorStop(1, palette.bgDeep);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  variant: number,
  palette: Palette,
  W: number,
  H: number,
  p: number,
  seed: string
): void {
  const base = Math.min(W, H);
  const aspectPortrait = H > W * 1.1;
  ctx.save();
  fillBg(ctx, W, H, palette);

  if (variant === 0) {
    // Sun arcs
    const glow = ctx.createRadialGradient(W * 0.74, H * (aspectPortrait ? 0.34 : 0.36), 0, W * 0.74, H * (aspectPortrait ? 0.34 : 0.36), base * 0.9);
    glow.addColorStop(0, palette.accentSoft);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    const cx = W * 0.6;
    const cy = H * (aspectPortrait ? 0.84 : 0.92);
    for (let i = 0; i < 6; i += 1) {
      const r = base * (0.26 + i * 0.095 + 0.02 * Math.sin(p * Math.PI + i));
      ctx.beginPath();
      ctx.arc(cx, cy, r, Math.PI, Math.PI * 2);
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = 0.42 - i * 0.055;
      ctx.lineWidth = Math.max(1.2, base * (i === 0 ? 0.006 : 0.0026));
      ctx.stroke();
    }
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.arc(cx, cy, base * 0.105, Math.PI, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.accent;
    ctx.fillRect(W * 0.06, cy, W * 0.88, Math.max(1, base * 0.0018));
    const rng = seeded(seed);
    for (let i = 0; i < 22; i += 1) {
      const x = rng() * W;
      const y = (rng() * H * 0.8 + p * H * 0.08) % (H * 0.82);
      const r = base * (0.002 + rng() * 0.0045);
      ctx.globalAlpha = 0.25 + rng() * 0.4;
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (variant === 1) {
    // Perspective grid + orbit ring
    const glow = ctx.createRadialGradient(W * 0.82, H * 0.18, 0, W * 0.82, H * 0.18, base * 0.82);
    glow.addColorStop(0, palette.accentSoft);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = palette.dark ? 0.1 : 0.12;
    ctx.lineWidth = Math.max(1, base * 0.0015);
    const cols = 12;
    for (let i = 1; i < cols; i += 1) {
      const x = (W * i) / cols;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(W / 2 + (x - W / 2) * 1.55, H);
      ctx.stroke();
    }
    const rows = 14;
    for (let i = 1; i < rows; i += 1) {
      const f = i / rows;
      const y = H * (1 - (1 - f) ** 1.55) + ((p * H * 0.05) % (H * 0.05));
      ctx.globalAlpha = (palette.dark ? 0.11 : 0.13) * (0.4 + f * 0.6);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const cx = W * 0.78;
    const cy = H * 0.2;
    const r = base * 0.16;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = Math.max(2, base * 0.004);
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.arc(cx, cy, r, p * 1.2, p * 1.2 + Math.PI * 1.45);
    ctx.stroke();
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = Math.max(1, base * 0.002);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.62, -p * 0.8, -p * 0.8 + Math.PI * 1.1);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(cx, cy, base * 0.022, 0, Math.PI * 2);
    ctx.fill();
  } else if (variant === 2) {
    // Layered waves
    const layers = 4;
    for (let l = 0; l < layers; l += 1) {
      const baseY = H * (0.5 + l * 0.09);
      const amp = H * (0.035 + l * 0.01);
      const phase = p * Math.PI * (1.2 + l * 0.35) + l * 1.3;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += Math.max(4, W / 90)) {
        const nx = x / W;
        const y = baseY + Math.sin(nx * Math.PI * 3.1 + phase) * amp + Math.sin(nx * Math.PI * 7.3 - phase * 0.7) * amp * 0.28;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, baseY - amp, 0, H);
      g.addColorStop(0, palette.accentSoft);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = 0.5 - l * 0.08;
      ctx.lineWidth = Math.max(1, base * 0.002);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(W * 0.26, H * 0.28, 0, W * 0.26, H * 0.28, base * 0.56);
    glow.addColorStop(0, palette.accentSoft);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  } else if (variant === 3) {
    // Light beam + ring
    ctx.save();
    ctx.translate(W * 0.6, H * 0.3);
    ctx.rotate(-0.5);
    const beam = ctx.createLinearGradient(-base * 0.1, 0, base * 0.3, 0);
    beam.addColorStop(0, 'rgba(255,255,255,0)');
    beam.addColorStop(0.5, palette.dark ? 'rgba(255,245,225,0.13)' : 'rgba(255,255,255,0.3)');
    beam.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = beam;
    ctx.fillRect(-base * 0.1, -H * 1.5, base * 0.42 + base * 0.1 * Math.sin(p * Math.PI), H * 3);
    ctx.restore();
    ctx.strokeStyle = palette.accent;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = Math.max(1, base * 0.0022);
    for (let i = 0; i < 5; i += 1) {
      const x = W * (0.08 + i * 0.021);
      ctx.beginPath();
      ctx.moveTo(x, H * 0.08);
      ctx.lineTo(x, H * 0.92);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const cx = W * 0.74;
    const cy = H * 0.26;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(2, base * 0.005);
    ctx.beginPath();
    ctx.arc(cx, cy, base * (0.19 + 0.02 * Math.sin(p * Math.PI)), p * 0.9, p * 0.9 + Math.PI * 1.2);
    ctx.stroke();
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.arc(cx, cy, base * 0.235, -p * 0.5, -p * 0.5 + Math.PI * 0.6);
    ctx.stroke();
    ctx.globalAlpha = 1;
  } else if (variant === 4) {
    // Geometric blocks
    ctx.fillStyle = palette.accent;
    ctx.save();
    ctx.globalAlpha = 0.9;
    const bw = W * (aspectPortrait ? 0.34 : 0.24);
    const bh = H * 0.36;
    const slide = (1 - easeOutCubic(clamp(p * 6, 0, 1))) * bw * 0.45;
    ctx.translate(W - bw * 0.72 + slide, H * 0.1 + Math.sin(p * Math.PI * 2) * H * 0.006);
    ctx.rotate(0.035);
    ctx.fillRect(0, 0, bw, bh);
    ctx.restore();
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = palette.dark ? 0.22 : 0.3;
    ctx.lineWidth = Math.max(1.5, base * 0.003);
    ctx.beginPath();
    ctx.arc(W * 0.2 + p * W * 0.03, H * 0.2, base * 0.18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = palette.accentSoft;
    ctx.fillRect(-W * 0.04, H * 0.7 + p * H * 0.02, W * 0.62, H * 0.12);
    ctx.globalAlpha = palette.dark ? 0.2 : 0.26;
    ctx.fillStyle = palette.ink;
    const dotGap = base * 0.036;
    for (let row = 0; row < 6; row += 1) {
      for (let col = 0; col < 7; col += 1) {
        ctx.beginPath();
        ctx.arc(W * 0.07 + col * dotGap, H * 0.12 + row * dotGap, base * 0.0045, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  } else {
    // Flowing ribbons
    const rng = seeded(seed + 'r');
    for (let i = 0; i < 5; i += 1) {
      const yBase = H * (0.2 + rng() * 0.68);
      const swing = H * (0.07 + rng() * 0.08);
      const xShift = Math.sin(p * Math.PI * (0.8 + i * 0.13) + i) * W * 0.08;
      ctx.beginPath();
      ctx.moveTo(-W * 0.08, yBase + swing);
      ctx.bezierCurveTo(
        W * 0.28 + xShift,
        yBase - swing * 1.6 + p * H * 0.04,
        W * 0.62 + xShift * 0.5,
        yBase + swing * 1.8,
        W * 1.08,
        yBase - swing * 0.5
      );
      ctx.strokeStyle = i % 2 === 0 ? palette.accent : palette.ink;
      ctx.globalAlpha = (i % 2 === 0 ? 0.55 : 0.14) * (0.75 + 0.25 * Math.sin(p * Math.PI + i));
      ctx.lineWidth = Math.max(1, base * (0.003 + i * 0.0028));
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const glow = ctx.createRadialGradient(W * 0.7, H * 0.26, 0, W * 0.7, H * 0.26, base * 0.7);
    glow.addColorStop(0, palette.accentSoft);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }

  // Gentle edge shade keeps the type crisp.
  const edge = ctx.createRadialGradient(W * 0.45, H * 0.45, base * 0.2, W * 0.45, H * 0.45, Math.hypot(W, H) * 0.62);
  edge.addColorStop(0, 'rgba(0,0,0,0)');
  edge.addColorStop(1, palette.dark ? 'rgba(0,0,0,0.48)' : 'rgba(80,55,20,0.16)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

interface KineticStyle {
  family: string;
  weight: number;
  uppercase: boolean;
  italicAccent: boolean;
  accentIsItalic: boolean;
}

function kineticStyle(visual: T2VVisual): KineticStyle {
  if (visual === 'gold-noir' || visual === 'ivory') {
    return { family: FONT_DISPLAY, weight: 600, uppercase: false, italicAccent: true, accentIsItalic: true };
  }
  return { family: FONT_HEAVY, weight: 800, uppercase: true, italicAccent: false, accentIsItalic: false };
}

interface WordTextOptions {
  text: string;
  palette: Palette;
  style: KineticStyle;
  maxWidth: number;
  maxHeight: number;
  maxLines: number;
  startSize: number;
  xLeft: number;
  centerY: number;
  tLocal: number;
  sceneDuration: number;
  seed: string;
  scrim?: boolean;
  scrimTop?: number;
  bar?: boolean;
}

function drawWordText(ctx: CanvasRenderingContext2D, W: number, H: number, o: WordTextOptions): void {
  const base = Math.min(W, H);
  const fitted = fitWords(ctx, o.text, {
    maxWidth: o.maxWidth,
    maxHeight: o.maxHeight,
    maxLines: o.maxLines,
    startSize: o.startSize,
    weight: o.style.weight,
    family: o.style.family,
    lineHeightFactor: 1.02,
    uppercase: o.style.uppercase,
  });
  if (!fitted.lines.length) return;
  const totalH = fitted.lines.length * fitted.lineHeight;
  const centerY = o.centerY;
  const topY = centerY - totalH / 2 + fitted.size * 0.82;
  const totalWords = fitted.lines.reduce((sum, line) => sum + line.length, 0);
  const spread = Math.min(o.sceneDuration * 0.44, 0.19 * totalWords + 0.45);
  let wordIndex = 0;

  if (o.scrim) {
    const top = o.scrimTop ?? H * 0.5;
    const g = ctx.createLinearGradient(0, top, 0, H);
    const c = o.palette.dark ? '0,0,0' : '238,227,207';
    g.addColorStop(0, `rgba(${c},0)`);
    g.addColorStop(0.55, `rgba(${c},0.62)`);
    g.addColorStop(1, `rgba(${c},0.94)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, top, W, H - top);
  }

  if (o.bar) {
    const barP = easeOutCubic(clamp(o.tLocal / 0.5, 0, 1));
    ctx.fillStyle = o.palette.accent;
    ctx.fillRect(o.xLeft, centerY - totalH / 2 - fitted.size * 0.36, Math.max(2, base * 0.085 * barP), Math.max(2, base * 0.007));
  }

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  fitted.lines.forEach((line, lineIndex) => {
    let x = o.xLeft;
    line.forEach((word) => {
      const isAccent = wordIndex === totalWords - 1 && totalWords > 1;
      const italic = isAccent && o.style.accentIsItalic;
      setFont(ctx, o.style.weight, fitted.size, o.style.family, italic);
      const w = ctx.measureText(word).width;
      const wordStart = totalWords <= 1 ? 0 : (wordIndex / totalWords) * spread;
      const wp = clamp((o.tLocal - wordStart + 0.05) / 0.4, 0, 1);
      const e = easeOutCubic(wp);
      if (wp > 0) {
        const y = topY + lineIndex * fitted.lineHeight + (1 - e) * fitted.size * 0.42;
        ctx.save();
        ctx.globalAlpha = Math.min(1, wp * 1.25);
        ctx.fillStyle = isAccent ? o.palette.accent : o.palette.ink;
        const strokeC = o.palette.dark ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.22)';
        ctx.shadowColor = o.palette.dark ? 'rgba(0,0,0,0.45)' : 'rgba(60,35,5,0.18)';
        ctx.shadowBlur = fitted.size * 0.18;
        ctx.shadowOffsetY = fitted.size * 0.035;
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(1, fitted.size * 0.035);
        ctx.strokeStyle = strokeC;
        ctx.strokeText(word, x, y);
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.fillText(word, x, y);
        ctx.restore();
      }
      x += w + fitted.space;
      wordIndex += 1;
    });
  });
  ctx.restore();
  void o.seed;
}

function drawGrain(ctx: CanvasRenderingContext2D, W: number, H: number, seed: string, light: boolean, strength = 1): void {
  const base = Math.min(W, H);
  const rng = seeded(seed);
  const count = Math.round(base * 0.16);
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const x = rng() * W;
    const y = rng() * H;
    const a = (0.015 + rng() * 0.075) * strength;
    const s = Math.max(1, base * 0.0015 * (rng() > 0.86 ? 2 : 1));
    ctx.fillStyle = light ? `rgba(255,240,210,${a})` : `rgba(40,25,5,${a * 0.55})`;
    ctx.fillRect(x, y, s, s);
  }
  ctx.restore();
}

function drawT2VChrome(
  ctx: CanvasRenderingContext2D,
  plan: T2VPlan,
  scene: T2VScene,
  sceneIndex: number,
  t: number,
  W: number,
  H: number,
  palette: Palette
): void {
  const base = Math.min(W, H);
  const aspect = plan.aspect;
  const x = aspect === '16:9' ? W * 0.045 : W * 0.07;
  const y = aspect === '16:9' ? H * 0.09 : H * 0.06;
  const total = plan.scenes[plan.scenes.length - 1]?.end ?? 1;
  ctx.save();
  if (plan.watermark) {
    ctx.globalAlpha = palette.dark ? 0.8 : 0.72;
    ctx.fillStyle = palette.ink;
    setFont(ctx, 700, base * 0.021, FONT_SANS);
    setTracking(ctx, base * 0.0042);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = palette.dark ? 'rgba(0,0,0,0.5)' : 'rgba(255,255,255,0.25)';
    ctx.shadowBlur = base * 0.02;
    ctx.fillText('DION STUDIOS', x, y);
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'right';
    const realIndex = plan.scenes.filter((s) => s.kind !== 'end').findIndex((s) => s.id === scene.id);
    const label = scene.kind === 'end' ? 'END' : `${String(Math.max(1, realIndex + 1)).padStart(2, '0')} / ${String(plan.scenes.filter((s) => s.kind !== 'end').length).padStart(2, '0')}`;
    ctx.fillText(label, W - x, y);
    setTracking(ctx, 0);
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
  }
  // Film progress rule
  const barW = W * (aspect === '16:9' ? 0.9 : 0.86);
  const barX = (W - barW) / 2;
  const barY = H - Math.max(10, H * (aspect === '16:9' ? 0.055 : 0.035));
  const barH = Math.max(2, base * 0.004);
  ctx.globalAlpha = 1;
  ctx.fillStyle = palette.dark ? 'rgba(255,255,255,0.16)' : 'rgba(23,19,14,0.16)';
  ctx.fillRect(barX, barY, barW, barH);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(barX, barY, barW * clamp(t / total, 0, 1), barH);
  ctx.restore();
  void sceneIndex;
}

function drawEndCard(
  ctx: CanvasRenderingContext2D,
  scene: T2VScene,
  plan: T2VPlan,
  tLocal: number,
  sceneDuration: number,
  W: number,
  H: number,
  palette: Palette
): void {
  const base = Math.min(W, H);
  const p = clamp(tLocal / Math.max(0.1, sceneDuration), 0, 1);
  drawBackdrop(ctx, 0, palette, W, H, p, `end-${scene.id}`);
  const reveal = easeOutCubic(clamp(tLocal / Math.min(0.9, sceneDuration * 0.45), 0, 1));
  const cx = W / 2;
  const cy = H * (plan.aspect === '16:9' ? 0.48 : 0.45);
  ctx.save();
  ctx.globalAlpha = reveal;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (scene.text.trim()) {
    setFont(ctx, 700, base * 0.028, FONT_SANS);
    setTracking(ctx, base * 0.006);
    ctx.fillStyle = palette.accent;
    ctx.fillText(scene.text.toUpperCase(), cx, cy - base * 0.2);
    setTracking(ctx, 0);
  }
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = Math.max(1.2, base * 0.0026);
  ctx.beginPath();
  ctx.moveTo(cx - base * 0.11 * reveal, cy - base * 0.135);
  ctx.lineTo(cx + base * 0.11 * reveal, cy - base * 0.135);
  ctx.stroke();

  // Wordmark: Dion (serif, warm) + Studios (serif italic, gold)
  const size = base * (plan.aspect === '16:9' ? 0.16 : 0.165);
  setFont(ctx, 600, size, FONT_DISPLAY);
  const wDion = ctx.measureText('Dion').width;
  setFont(ctx, 600, size, FONT_DISPLAY, true);
  const wStudios = ctx.measureText('Studios').width;
  const totalW = wDion + wStudios + base * 0.008;
  const left = cx - totalW / 2;
  const shift = (1 - reveal) * base * 0.035;
  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = size * 0.16;
  setFont(ctx, 600, size, FONT_DISPLAY);
  ctx.fillStyle = palette.ink;
  ctx.fillText('Dion', left, cy + shift);
  setFont(ctx, 600, size, FONT_DISPLAY, true);
  ctx.fillStyle = palette.accent;
  ctx.fillText('Studios', left + wDion + base * 0.008, cy + shift);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;

  setFont(ctx, 600, base * 0.026, FONT_SANS);
  setTracking(ctx, base * 0.0065);
  ctx.textAlign = 'center';
  ctx.fillStyle = palette.dark ? 'rgba(247,239,225,0.78)' : 'rgba(23,19,14,0.75)';
  ctx.fillText('SWAKOPMUND  ·  NAMIBIA', cx, cy + base * 0.135);
  setTracking(ctx, 0);

  // Pill
  const pillText = 'MADE ON YOUR DEVICE';
  setFont(ctx, 700, base * 0.021, FONT_SANS);
  setTracking(ctx, base * 0.0035);
  const ptw = ctx.measureText(pillText).width;
  const ph = base * 0.062;
  const pw = ptw + base * 0.065;
  roundRectPath(ctx, cx - pw / 2, cy + base * 0.19, pw, ph, ph / 2);
  ctx.fillStyle = palette.accent;
  ctx.fill();
  ctx.fillStyle = palette.dark ? '#120d07' : '#fff8ea';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, cx, cy + base * 0.19 + ph / 2 + base * 0.001);
  setTracking(ctx, 0);
  ctx.restore();
}

function drawPhotoScene(
  ctx: CanvasRenderingContext2D,
  scene: T2VScene,
  localTime: number,
  sceneDuration: number,
  W: number,
  H: number,
  palette: Palette,
  seed: string
): boolean {
  const media = scene.mediaId ? assetRuntime.getImage(scene.mediaId) : null;
  if (!media || !media.complete || !media.naturalWidth) return false;
  const p = clamp(localTime / Math.max(0.05, sceneDuration), 0, 1);
  drawWithCamera(
    ctx,
    media,
    media.naturalWidth,
    media.naturalHeight,
    W,
    H,
    scene.motion,
    scene.kind === 'photo' ? 0.85 : 0.75,
    p,
    seed,
    'none'
  );
  // Palette tint + bottom scrim for the type.
  const tint = ctx.createLinearGradient(0, 0, W, H);
  tint.addColorStop(0, palette.accentSoft);
  tint.addColorStop(0.55, 'rgba(0,0,0,0)');
  tint.addColorStop(1, palette.dark ? 'rgba(4,3,2,0.4)' : 'rgba(238,227,207,0.18)');
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, W, H);
  const bottom = ctx.createLinearGradient(0, H * 0.4, 0, H);
  const c = palette.dark ? '5,4,3' : '238,227,207';
  bottom.addColorStop(0, `rgba(${c},0)`);
  bottom.addColorStop(0.55, `rgba(${c},0.64)`);
  bottom.addColorStop(1, `rgba(${c},0.96)`);
  ctx.fillStyle = bottom;
  ctx.fillRect(0, H * 0.4, W, H * 0.6);
  return true;
}

function drawT2VScene(
  ctx: CanvasRenderingContext2D,
  scene: T2VScene,
  sceneIndex: number,
  plan: T2VPlan,
  localTime: number,
  W: number,
  H: number,
  palette: Palette
): void {
  const base = Math.min(W, H);
  const sceneDuration = Math.max(0.05, scene.end - scene.start);
  const p = clamp(localTime / sceneDuration, 0, 1);
  const seed = `${scene.id}-${sceneIndex}`;

  if (scene.kind === 'end') {
    drawEndCard(ctx, scene, plan, localTime, sceneDuration, W, H, palette);
    return;
  }

  let usedPhoto = false;
  if (scene.kind === 'photo') {
    ctx.save();
    usedPhoto = drawPhotoScene(ctx, scene, localTime, sceneDuration, W, H, palette, seed);
    if (!usedPhoto) {
      drawBackdrop(ctx, scene.variant, palette, W, H, p, seed);
    }
    ctx.restore();
  } else {
    drawBackdrop(ctx, scene.variant, palette, W, H, p, seed);
  }

  const style = kineticStyle(plan.aspect === '16:9' ? scene.visual : scene.visual);
  const portrait = plan.aspect === '9:16';
  const square = plan.aspect === '1:1';
  const landscape = plan.aspect === '16:9';

  if (scene.kind === 'kinetic') {
    if (!usedPhoto) {
      // Fine inner frame line for a designed poster feel.
      ctx.save();
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = palette.dark ? 0.32 : 0.4;
      ctx.lineWidth = Math.max(1, base * 0.0015);
      const inset = base * 0.04;
      ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
      ctx.restore();
    }
    drawWordText(ctx, W, H, {
      text: scene.text,
      palette,
      style,
      maxWidth: landscape ? W * 0.58 : W * 0.8,
      maxHeight: landscape ? H * 0.5 : H * 0.48,
      maxLines: 4,
      startSize: base * (landscape ? 0.17 : portrait ? 0.18 : 0.165),
      xLeft: landscape ? W * 0.075 : W * 0.085,
      centerY: landscape ? H * 0.52 : H * 0.48,
      tLocal: localTime,
      sceneDuration,
      seed,
      bar: true,
    });
  } else {
    // Motion backdrop or photo: editorial lower-third type.
    if (!usedPhoto) {
      const bottom = ctx.createLinearGradient(0, H * 0.45, 0, H);
      const c = palette.dark ? '5,4,3' : '238,227,207';
      bottom.addColorStop(0, `rgba(${c},0)`);
      bottom.addColorStop(0.6, `rgba(${c},0.68)`);
      bottom.addColorStop(1, `rgba(${c},0.95)`);
      ctx.fillStyle = bottom;
      ctx.fillRect(0, H * 0.45, W, H * 0.55);
    }
    drawWordText(ctx, W, H, {
      text: scene.text,
      palette,
      style,
      maxWidth: landscape ? W * 0.62 : W * 0.8,
      maxHeight: H * 0.3,
      maxLines: 3,
      startSize: base * (landscape ? 0.115 : portrait ? 0.105 : 0.1),
      xLeft: landscape ? W * 0.075 : W * 0.085,
      centerY: H * (landscape ? 0.72 : 0.745),
      tLocal: localTime,
      sceneDuration,
      seed,
      bar: true,
    });
  }
}

export async function drawT2VFrame(ctx: CanvasRenderingContext2D, plan: T2VPlan, t: number): Promise<void> {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const scenes = plan.scenes;
  ctx.save();
  ctx.fillStyle = '#0b0a09';
  ctx.fillRect(0, 0, W, H);
  if (!scenes.length) {
    ctx.restore();
    return;
  }
  const total = scenes[scenes.length - 1].end;
  const time = clamp(t, 0, total);
  let index = scenes.length - 1;
  for (let i = 0; i < scenes.length; i += 1) {
    if (time >= scenes[i].start && time < scenes[i].end) {
      index = i;
      break;
    }
  }
  const scene = scenes[index];
  // Determine the visual palette from the first real scene so the end card matches.
  const firstVisual = scenes.find((s) => s.kind !== 'end')?.visual ?? scene.visual;
  const palette = PALETTES[firstVisual];
  const localTime = clamp(time - scene.start, 0, scene.end - scene.start);

  // A quick fade-in from black at the head of each scene gives soft cuts without complex compositing.
  drawT2VScene(ctx, scene, index, plan, localTime, W, H, palette);
  const sceneDur = Math.max(0.05, scene.end - scene.start);
  const fadeIn = clamp(localTime / Math.min(0.16, sceneDur * 0.2), 0, 1);
  if (fadeIn < 1) {
    ctx.fillStyle = `rgba(5,4,3,${(1 - fadeIn) * 0.55})`;
    ctx.fillRect(0, 0, W, H);
  }
  drawGrain(ctx, W, H, `${scene.id}:${Math.floor(time * 10)}`, palette.dark, palette.dark ? 1 : 0.7);
  drawT2VChrome(ctx, plan, scene, index, time, W, H, palette);
  ctx.restore();
}

/* ---------- Timing summaries used by the UI ---------- */

export function scenesForPreview(plan: EditPlan): { cutTimes: number[]; duration: number } {
  return {
    cutTimes: plan.scenes.map((s) => round2(s.start)),
    duration: plan.scenes.length ? plan.scenes[plan.scenes.length - 1].end : 0,
  };
}

export function t2vDuration(plan: Pick<T2VPlan, 'scenes'>): number {
  return plan.scenes.length ? plan.scenes[plan.scenes.length - 1].end : 0;
}
