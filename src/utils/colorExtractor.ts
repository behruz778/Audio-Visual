import type { AmbientPalette } from '../types/music';
import { buildAmbientPaletteFromRgb, buildDeterministicPalette } from './lyricsSync';

const paletteCache = new Map<string, AmbientPalette>();

/**
 * Extracts dominant average RGB from album cover artwork with safe CORS fallback.
 */
export async function extractAmbientPalette(
  artworkUrl: string | undefined,
  fallbackSeed: string,
): Promise<AmbientPalette> {
  const cacheKey = artworkUrl || fallbackSeed;
  const cached = paletteCache.get(cacheKey);
  if (cached) return cached;

  if (!artworkUrl) {
    const fallback = buildDeterministicPalette(fallbackSeed);
    paletteCache.set(cacheKey, fallback);
    return fallback;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';

    const finishWithFallback = () => {
      const palette = buildDeterministicPalette(fallbackSeed);
      paletteCache.set(cacheKey, palette);
      resolve(palette);
    };

    const timer = window.setTimeout(finishWithFallback, 2500);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finishWithFallback();
          return;
        }
        ctx.drawImage(img, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (lum > 24 && lum < 235) {
            r += data[i];
            g += data[i + 1];
            b += data[i + 2];
            count++;
          }
        }

        if (count === 0) {
          finishWithFallback();
          return;
        }

        const palette = buildAmbientPaletteFromRgb(r / count, g / count, b / count);
        paletteCache.set(cacheKey, palette);
        resolve(palette);
      } catch {
        finishWithFallback();
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      finishWithFallback();
    };

    img.src = artworkUrl;
  });
}
