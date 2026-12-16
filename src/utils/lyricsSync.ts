import type { AmbientPalette, EqPreset, LyricLine } from '../types/music';

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', labelUz: 'Flat (Tekis)', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass-boost', labelUz: 'Bass Boost', gains: [6.5, 5.5, 4, 2, 0, 0, 0.5, 1, 1.5, 1.5] },
  { id: 'vocal', labelUz: 'Vocal', gains: [-2, -1.5, -0.5, 1.5, 4, 4.5, 3.5, 2, 0.5, -1] },
  { id: 'pop', labelUz: 'Pop', gains: [-1, 1.5, 3, 2.5, 1, -0.5, -1, 1, 2.5, 3] },
  { id: 'rock', labelUz: 'Rock', gains: [4.5, 3.5, 2, 0.5, -1, -0.5, 2, 3.5, 4.5, 4] },
  { id: 'hip-hop', labelUz: 'Hip-Hop', gains: [5.5, 4.5, 2, 2.5, -1, -0.5, 1.5, 1, 2.5, 3.5] },
  { id: 'jazz', labelUz: 'Jazz', gains: [3, 2.5, 1, 2, -1.5, -1.5, 0, 1.5, 3, 3.5] },
  { id: 'hall', labelUz: 'Hall (Zal)', gains: [4, 3.5, 2.5, 1, 0, -1, 1, 2.5, 3.5, 4.5] },
  { id: 'club', labelUz: 'Club (Klub)', gains: [3.5, 3, 2, 2.5, 3.5, 2, 1, 0.5, 1.5, 2] },
  { id: 'classical', labelUz: 'Classical', gains: [4, 3, 2, 1.5, -1, -1, 0, 2, 3, 4] },
];

/**
 * Finds the active lyric line index for the current audio playback time.
 * Returns -1 when lyrics are unsynced or before the first timed line.
 */
export function findActiveLineIndex(lines: LyricLine[], currentTime: number): number {
  if (!lines.length || !Number.isFinite(currentTime)) return -1;

  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].time;
    if (t === null || t === undefined) continue;
    if (currentTime + 0.12 >= t) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

/**
 * Computes scrollTop to vertically center an active lyric line inside its scroll container.
 */
export function computeCenteredScrollTop(
  lineOffsetTop: number,
  lineHeight: number,
  containerHeight: number,
): number {
  const target = lineOffsetTop - containerHeight / 2 + lineHeight / 2;
  return Math.max(0, Math.round(target));
}

/**
 * Safely parses JSON returned by AI or remote cache, stripping markdown code fences if present.
 */
export function safeParseJson<T>(raw: string, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        // ignore
      }
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        // ignore
      }
    }
    return fallback;
  }
}

/**
 * Converts an RGB seed into a deep, subtle Apple-style dark ambient mesh palette.
 */
export function buildAmbientPaletteFromRgb(r: number, g: number, b: number): AmbientPalette {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const pr = clamp(r * 0.42 + 12);
  const pg = clamp(g * 0.42 + 12);
  const pb = clamp(b * 0.42 + 18);

  const sr = clamp(b * 0.34 + 14);
  const sg = clamp(r * 0.24 + 12);
  const sb = clamp(g * 0.36 + 22);

  const ar = clamp(Math.max(r, 110));
  const ag = clamp(Math.max(g, 110));
  const ab = clamp(Math.max(b, 130));

  return {
    primary: `rgb(${pr}, ${pg}, ${pb})`,
    secondary: `rgb(${sr}, ${sg}, ${sb})`,
    accent: `rgb(${ar}, ${ag}, ${ab})`,
  };
}

export function buildDeterministicPalette(seedText: string): AmbientPalette {
  const palettes: AmbientPalette[] = [
    { primary: 'rgb(34, 44, 72)', secondary: 'rgb(20, 26, 44)', accent: 'rgb(129, 161, 224)' },
    { primary: 'rgb(64, 38, 32)', secondary: 'rgb(28, 22, 34)', accent: 'rgb(218, 152, 118)' },
    { primary: 'rgb(26, 54, 58)', secondary: 'rgb(18, 28, 38)', accent: 'rgb(108, 192, 198)' },
    { primary: 'rgb(52, 36, 66)', secondary: 'rgb(22, 22, 36)', accent: 'rgb(178, 142, 220)' },
    { primary: 'rgb(58, 48, 28)', secondary: 'rgb(24, 24, 30)', accent: 'rgb(212, 182, 118)' },
  ];

  let hash = 0;
  for (let i = 0; i < seedText.length; i++) {
    hash = (hash * 31 + seedText.charCodeAt(i)) >>> 0;
  }
  return palettes[hash % palettes.length];
}
