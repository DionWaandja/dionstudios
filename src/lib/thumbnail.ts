import type { ContentPack } from '../types';
import { FONT_DISPLAY, FONT_HEAVY, FONT_SANS, fitWords, linesToStrings } from './render';
import { hashString } from './utils';

type Thumb = ContentPack['thumbnail'];

function seeded(seed: string): () => number {
  let h = hashString(seed) || 1;
  return () => {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    return h / 0x100000000;
  };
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

function brandFooter(ctx: CanvasRenderingContext2D, color: string, pillBg: string, pillText: string, cta: string, ctaInk: string): void {
  // 1280 x 720 canvas. Footer sits at the bottom.
  ctx.save();
  ctx.textBaseline = 'middle';
  const cy = 650;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(84, cy, 19, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.font = `700 25px ${FONT_DISPLAY}`;
  ctx.fillText('D', 84, cy + 2);
  ctx.textAlign = 'left';
  try {
    (ctx as unknown as { letterSpacing?: string }).letterSpacing = '4px';
  } catch {
    // optional
  }
  ctx.font = `700 20px ${FONT_SANS}`;
  ctx.fillText('DION STUDIOS', 118, cy + 1);
  try {
    (ctx as unknown as { letterSpacing?: string }).letterSpacing = '0px';
  } catch {
    // optional
  }
  ctx.font = `600 16px ${FONT_SANS}`;
  ctx.globalAlpha = 0.7;
  ctx.fillText('SWAKOPMUND · NAMIBIA', 420, cy + 1);
  ctx.globalAlpha = 1;

  ctx.font = `800 20px ${FONT_SANS}`;
  const tw = ctx.measureText(cta).width;
  const pw = Math.min(520, tw + 58);
  const px = 1220 - pw;
  roundRect(ctx, px, cy - 25, pw, 50, 25);
  ctx.fillStyle = pillBg;
  ctx.fill();
  ctx.fillStyle = ctaInk;
  ctx.textAlign = 'center';
  try {
    (ctx as unknown as { letterSpacing?: string }).letterSpacing = '1.4px';
  } catch {
    // optional
  }
  ctx.fillText(cta, px + pw / 2, cy + 1);
  try {
    (ctx as unknown as { letterSpacing?: string }).letterSpacing = '0px';
  } catch {
    // optional
  }
  ctx.restore();
}

function grain(ctx: CanvasRenderingContext2D, seed: string, light: boolean, strength = 1): void {
  const rng = seeded(seed);
  ctx.save();
  for (let i = 0; i < 230; i += 1) {
    const a = (0.015 + rng() * 0.08) * strength;
    ctx.fillStyle = light ? `rgba(255,238,205,${a})` : `rgba(40,25,5,${a * 0.6})`;
    const s = rng() > 0.86 ? 2.2 : 1.2;
    ctx.fillRect(rng() * 1280, rng() * 720, s, s);
  }
  ctx.restore();
}

function drawCoverBackdrop(ctx: CanvasRenderingContext2D, backdrop: CanvasImageSource, W: number, H: number): void {
  const img = backdrop as HTMLImageElement;
  const sw = img.naturalWidth || img.width || W;
  const sh = img.naturalHeight || img.height || H;
  const cover = Math.max(W / sw, H / sh);
  const dw = sw * cover;
  const dh = sh * cover;
  ctx.drawImage(backdrop, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

/** Renders the pack thumbnail on a 1280 x 720 canvas. The optional backdrop is a video poster frame. */
export function renderThumbnail(canvas: HTMLCanvasElement, thumb: Thumb, backdrop?: CanvasImageSource | null): void {
  const W = 1280;
  const H = 720;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const kicker = (thumb.kicker || 'DION STUDIOS').toUpperCase();
  const cta = (thumb.cta || 'SAVE THIS').toUpperCase();
  const headline = thumb.headline.trim() || 'The Gold Cut';
  const style = thumb.style;

  ctx.save();
  ctx.clearRect(0, 0, W, H);

  if (style === 'gold-noir') {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#100d0a');
    bg.addColorStop(0.55, '#0b0a09');
    bg.addColorStop(1, '#1c1308');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    if (backdrop) {
      ctx.save();
      ctx.globalAlpha = 0.56;
      drawCoverBackdrop(ctx, backdrop, W, H);
      ctx.restore();
      const shade = ctx.createLinearGradient(0, 0, W, 0);
      shade.addColorStop(0, 'rgba(11,10,9,0.93)');
      shade.addColorStop(0.52, 'rgba(11,10,9,0.68)');
      shade.addColorStop(1, 'rgba(11,10,9,0.42)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, W, H);
    }
    const glow = ctx.createRadialGradient(1030, 250, 10, 1030, 250, 500);
    glow.addColorStop(0, 'rgba(240,181,82,0.34)');
    glow.addColorStop(0.5, 'rgba(240,181,82,0.08)');
    glow.addColorStop(1, 'rgba(240,181,82,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    // Sun arcs on the right
    ctx.save();
    ctx.translate(1040, 400);
    for (let i = 0; i < 5; i += 1) {
      ctx.beginPath();
      ctx.arc(0, 0, 110 + i * 54, Math.PI, Math.PI * 2);
      ctx.strokeStyle = '#f0b552';
      ctx.globalAlpha = 0.42 - i * 0.07;
      ctx.lineWidth = i === 0 ? 7 : 2.5;
      ctx.stroke();
    }
    ctx.globalAlpha = 0.96;
    ctx.beginPath();
    ctx.arc(0, 0, 64, Math.PI, Math.PI * 2);
    ctx.fillStyle = '#f0b552';
    ctx.fill();
    ctx.restore();
    // Left rule
    ctx.fillStyle = '#f0b552';
    ctx.fillRect(76, 92, 5, 455);

    // Kicker
    const fittedKicker = fitWords(ctx, kicker, {
      maxWidth: 660,
      maxHeight: 56,
      maxLines: 1,
      startSize: 26,
      weight: 700,
      family: FONT_SANS,
      lineHeightFactor: 1.1,
    });
    ctx.font = `700 ${fittedKicker.size}px ${FONT_SANS}`;
    try {
      (ctx as unknown as { letterSpacing?: string }).letterSpacing = '5px';
    } catch {
      // optional
    }
    ctx.fillStyle = '#f0b552';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(fittedKicker.lines[0]?.join(' ') ?? kicker, 110, 128);
    try {
      (ctx as unknown as { letterSpacing?: string }).letterSpacing = '0px';
    } catch {
      // optional
    }

    // Headline
    const fitted = fitWords(ctx, headline, {
      maxWidth: 840,
      maxHeight: 350,
      maxLines: 4,
      startSize: 136,
      weight: 600,
      family: FONT_DISPLAY,
      lineHeightFactor: 0.98,
    });
    const lines = fitted.lines;
    const totalLines = lines.length;
    let wordIndex = 0;
    const totalWords = lines.reduce((n, l) => n + l.length, 0);
    const topY = 228;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    lines.forEach((line, li) => {
      let x = 110;
      line.forEach((word) => {
        const accent = totalWords > 1 && wordIndex === totalWords - 1;
        ctx.font = `${accent ? 'italic ' : ''}600 ${fitted.size}px ${FONT_DISPLAY}`;
        const w = ctx.measureText(word).width;
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = fitted.size * 0.12;
        ctx.fillStyle = accent ? '#f0b552' : '#f8f0e2';
        ctx.fillText(word, x, topY + li * fitted.lineHeight);
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        x += w + fitted.space;
        wordIndex += 1;
      });
    });
    void totalLines;
    brandFooter(ctx, '#f0b552', '#f0b552', '#f0b552', cta, '#120d07');
    grain(ctx, `thumb-${headline}`, true);
  } else if (style === 'bold-block') {
    ctx.fillStyle = '#f0b552';
    ctx.fillRect(0, 0, W, H);
    // Black geometric forms
    ctx.save();
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = '#0b0a09';
    ctx.beginPath();
    ctx.arc(1140, 50, 330, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(1110, 300);
    ctx.rotate(0.12);
    ctx.fillStyle = '#0b0a09';
    ctx.fillRect(-68, -200, 136, 400);
    ctx.restore();

    const fk = fitWords(ctx, kicker, { maxWidth: 620, maxHeight: 46, maxLines: 1, startSize: 22, weight: 800, family: FONT_SANS });
    const kw = ctx.measureText(fk.lines[0]?.join(' ') ?? kicker).width;
    roundRect(ctx, 72, 70, Math.min(720, kw + 52), 46, 23);
    ctx.fillStyle = '#0b0a09';
    ctx.fill();
    ctx.fillStyle = '#f0b552';
    ctx.font = `800 ${fk.size}px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    try {
      (ctx as unknown as { letterSpacing?: string }).letterSpacing = '2.5px';
    } catch {
      // optional
    }
    ctx.fillText(fk.lines[0]?.join(' ') ?? kicker, 72 + Math.min(720, kw + 52) / 2, 94);
    try {
      (ctx as unknown as { letterSpacing?: string }).letterSpacing = '0px';
    } catch {
      // optional
    }

    const fitted = fitWords(ctx, headline, {
      maxWidth: 1050,
      maxHeight: 400,
      maxLines: 4,
      startSize: 150,
      weight: 800,
      family: FONT_HEAVY,
      lineHeightFactor: 0.95,
      uppercase: true,
    });
    const lines = linesToStrings(fitted);
    const totalH = lines.length * fitted.lineHeight;
    const topY = 350 - totalH / 2 + fitted.size * 0.82;
    ctx.font = `800 ${fitted.size}px ${FONT_HEAVY}`;
    ctx.fillStyle = '#0b0a09';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    lines.forEach((line, i) => ctx.fillText(line, 66, topY + i * fitted.lineHeight));

    // Black footer band
    ctx.fillStyle = '#0b0a09';
    ctx.fillRect(0, 584, W, 136);
    ctx.save();
    ctx.strokeStyle = '#f0b552';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(84, 652, 19, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#f0b552';
    ctx.font = `700 25px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('D', 84, 654);
    try {
      (ctx as unknown as { letterSpacing?: string }).letterSpacing = '4px';
    } catch {
      // optional
    }
    ctx.font = `700 20px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText('DION STUDIOS', 118, 653);
    try {
      (ctx as unknown as { letterSpacing?: string }).letterSpacing = '0px';
    } catch {
      // optional
    }
    ctx.font = `600 16px ${FONT_SANS}`;
    ctx.globalAlpha = 0.65;
    ctx.fillStyle = '#f8f0e2';
    ctx.fillText('SWAKOPMUND · NAMIBIA', 420, 653);
    ctx.globalAlpha = 1;
    ctx.font = `800 20px ${FONT_SANS}`;
    const tw = ctx.measureText(cta).width;
    const pw = Math.min(520, tw + 58);
    roundRect(ctx, 1220 - pw, 627, pw, 50, 25);
    ctx.fillStyle = '#f0b552';
    ctx.fill();
    ctx.fillStyle = '#0b0a09';
    ctx.textAlign = 'center';
    ctx.fillText(cta, 1220 - pw / 2, 653);
    ctx.restore();
    grain(ctx, `thumb-${headline}`, false, 0.9);
  } else {
    // Editorial: ivory paper, black serif, gold arch
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#f6efe2');
    bg.addColorStop(0.6, '#efe4d0');
    bg.addColorStop(1, '#e7d8bf');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    if (backdrop) {
      ctx.save();
      ctx.globalAlpha = 0.3;
      drawCoverBackdrop(ctx, backdrop, W, H);
      ctx.restore();
      ctx.fillStyle = 'rgba(242,232,215,0.76)';
      ctx.fillRect(0, 0, W, H);
    }
    // Gold arch on the right
    ctx.save();
    const arch = ctx.createLinearGradient(900, 80, 1180, 560);
    arch.addColorStop(0, '#f0b552');
    arch.addColorStop(0.55, '#c9872a');
    arch.addColorStop(1, '#7a4a14');
    ctx.fillStyle = arch;
    ctx.beginPath();
    ctx.moveTo(930, 560);
    ctx.lineTo(930, 300);
    ctx.arc(1050, 300, 120, Math.PI, 0);
    ctx.lineTo(1170, 560);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(23,19,14,0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(1050, 300, 166, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(23,19,14,0.08)';
    ctx.beginPath();
    ctx.arc(1050, 300, 166, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Thin top rule + kicker
    ctx.fillStyle = '#17130e';
    ctx.fillRect(72, 76, 760, 3);
    ctx.font = `800 22px ${FONT_SANS}`;
    try {
      (ctx as unknown as { letterSpacing?: string }).letterSpacing = '4px';
    } catch {
      // optional
    }
    ctx.fillStyle = '#17130e';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(kicker, 74, 112);
    try {
      (ctx as unknown as { letterSpacing?: string }).letterSpacing = '0px';
    } catch {
      // optional
    }

    const fitted = fitWords(ctx, headline, {
      maxWidth: 800,
      maxHeight: 360,
      maxLines: 4,
      startSize: 138,
      weight: 600,
      family: FONT_DISPLAY,
      lineHeightFactor: 0.96,
    });
    const lines = fitted.lines;
    const totalWords = lines.reduce((n, l) => n + l.length, 0);
    let wordIndex = 0;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const topY = 226;
    lines.forEach((line, li) => {
      let x = 74;
      line.forEach((word) => {
        const accent = totalWords > 1 && wordIndex === totalWords - 1;
        ctx.font = `${accent ? 'italic ' : ''}600 ${fitted.size}px ${FONT_DISPLAY}`;
        const w = ctx.measureText(word).width;
        ctx.fillStyle = accent ? '#a4650f' : '#17130e';
        ctx.fillText(word, x, topY + li * fitted.lineHeight);
        x += w + fitted.space;
        wordIndex += 1;
      });
    });
    // Gold underline stroke
    ctx.strokeStyle = '#f0b552';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(74, 566);
    ctx.lineTo(260, 560);
    ctx.stroke();
    brandFooter(ctx, '#17130e', '#17130e', '#f0b552', cta, '#f0b552');
    grain(ctx, `thumb-${headline}`, false, 0.8);
  }
  ctx.restore();
}
