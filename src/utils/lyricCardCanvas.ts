import type { AmbientPalette, LyricLine, Track } from '../types/music';

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    const timeout = window.setTimeout(() => resolve(null), 3000);
    img.onload = () => {
      window.clearTimeout(timeout);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timeout);
      resolve(null);
    };
    img.src = src;
  });
}

export async function renderLyricCardToCanvas(
  canvas: HTMLCanvasElement,
  params: {
    track: Track;
    selectedLines: LyricLine[];
    includeTranslation: boolean;
    palette: AmbientPalette;
    scale?: number;
  },
): Promise<void> {
  const scale = params.scale ?? 1;
  const W = 1080;
  const H = 1920;
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(scale, scale);

  // Base dark obsidian fill
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, W, H);

  // Ambient mesh gradients
  const grad1 = ctx.createRadialGradient(W * 0.2, H * 0.18, 60, W * 0.25, H * 0.25, W * 0.95);
  grad1.addColorStop(0, params.palette.primary);
  grad1.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = grad1;
  ctx.fillRect(0, 0, W, H);

  const grad2 = ctx.createRadialGradient(W * 0.85, H * 0.78, 40, W * 0.8, H * 0.75, W * 0.9);
  grad2.addColorStop(0, params.palette.secondary);
  grad2.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = grad2;
  ctx.fillRect(0, 0, W, H);

  // Fast soft ambient cover glow (downsampled offscreen canvas — instant even on CPU!)
  const coverImg = params.track.artworkUrl
    ? await loadImageSafe(params.track.artworkUrl)
    : null;

  if (coverImg) {
    const tiny = document.createElement('canvas');
    tiny.width = 24;
    tiny.height = 42;
    const tCtx = tiny.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(coverImg, 0, 0, 24, 42);
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tiny, -60, -60, W + 120, H + 120);
      ctx.restore();
    }
  }

  // Scrim for crisp WCAG contrast
  const scrim = ctx.createLinearGradient(0, 0, 0, H);
  scrim.addColorStop(0, 'rgba(9, 9, 11, 0.32)');
  scrim.addColorStop(0.5, 'rgba(9, 9, 11, 0.55)');
  scrim.addColorStop(1, 'rgba(9, 9, 11, 0.82)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, W, H);

  // Frosted inner glass frame
  const padX = 88;
  const cardY = 170;
  const cardW = W - padX * 2;
  const cardH = H - 340;

  ctx.save();
  drawRoundedRect(ctx, padX, cardY, cardW, cardH, 48);
  ctx.fillStyle = 'rgba(20, 22, 28, 0.52)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();
  ctx.restore();

  // Header: Album Art + Track Title + Artist
  const innerPad = 72;
  const artSize = 156;
  const artX = padX + innerPad;
  const artY = cardY + innerPad;

  ctx.save();
  drawRoundedRect(ctx, artX, artY, artSize, artSize, 26);
  ctx.clip();
  if (coverImg) {
    ctx.drawImage(coverImg, artX, artY, artSize, artSize);
  } else {
    const fallbackGrad = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
    fallbackGrad.addColorStop(0, params.palette.primary);
    fallbackGrad.addColorStop(1, params.palette.accent);
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(artX, artY, artSize, artSize);
  }
  ctx.restore();

  const metaX = artX + artSize + 38;
  const metaMaxW = cardW - innerPad * 2 - artSize - 38;

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 42px "Plus Jakarta Sans", -apple-system, sans-serif';
  const titleLines = wrapText(ctx, params.track.title, metaMaxW).slice(0, 2);
  titleLines.forEach((line, i) => {
    ctx.fillText(line, metaX, artY + 62 + i * 50);
  });

  ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
  ctx.font = '500 32px "DM Sans", -apple-system, sans-serif';
  const artistLines = wrapText(ctx, params.track.artist, metaMaxW).slice(0, 1);
  ctx.fillText(artistLines[0] || params.track.artist, metaX, artY + 62 + titleLines.length * 50 + 8);

  // Hairline divider
  const dividerY = artY + artSize + 56;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(artX, dividerY);
  ctx.lineTo(padX + cardW - innerPad, dividerY);
  ctx.stroke();

  // Lyric lines
  const textMaxW = cardW - innerPad * 2;
  let cursorY = dividerY + 110;
  const maxCursorY = cardY + cardH - 160;

  for (const line of params.selectedLines.slice(0, 4)) {
    if (cursorY > maxCursorY) break;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 54px "Plus Jakarta Sans", -apple-system, sans-serif';
    const wrappedOrig = wrapText(ctx, line.text, textMaxW);
    for (const wLine of wrappedOrig) {
      if (cursorY > maxCursorY) break;
      ctx.fillText(wLine, artX, cursorY);
      cursorY += 72;
    }

    if (params.includeTranslation && line.translationUz) {
      cursorY += 6;
      ctx.fillStyle = 'rgba(228, 228, 238, 0.72)';
      ctx.font = '500 36px "DM Sans", -apple-system, sans-serif';
      const wrappedUz = wrapText(ctx, line.translationUz, textMaxW);
      for (const uzLine of wrappedUz) {
        if (cursorY > maxCursorY) break;
        ctx.fillText(uzLine, artX, cursorY);
        cursorY += 50;
      }
    }

    cursorY += 44;
  }

  // Footer signature
  const footerY = cardY + cardH - 64;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
  ctx.font = '600 28px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('Audio Visual', artX, footerY);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.font = '500 24px "DM Sans", -apple-system, sans-serif';
  ctx.fillText('Sinxron matn va tarjima', padX + cardW - innerPad, footerY);
  ctx.textAlign = 'left';
  ctx.restore();
}
