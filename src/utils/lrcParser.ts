import type { LyricLine } from '../types/music';

const TIMESTAMP_REGEX = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const METADATA_TAG_REGEX = /^\[(ar|ti|al|by|offset|length|re|ve):.*\]$/i;

export function parseLrc(lrcText: string): LyricLine[] {
  if (!lrcText || !lrcText.trim()) return [];

  const entries: Array<{ time: number; text: string }> = [];
  const rawLines = lrcText.split(/\r?\n/);

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed || METADATA_TAG_REGEX.test(trimmed)) continue;

    const times: number[] = [];
    let match: RegExpExecArray | null;
    TIMESTAMP_REGEX.lastIndex = 0;

    while ((match = TIMESTAMP_REGEX.exec(trimmed)) !== null) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fracRaw = match[3] || '0';
      const fraction =
        fracRaw.length === 1
          ? Number(fracRaw) / 10
          : fracRaw.length === 2
            ? Number(fracRaw) / 100
            : Number(fracRaw) / 1000;
      times.push(minutes * 60 + seconds + fraction);
    }

    if (times.length === 0) continue;

    const text = trimmed.replace(TIMESTAMP_REGEX, '').trim();
    if (!text) continue;

    for (const time of times) {
      entries.push({ time, text });
    }
  }

  entries.sort((a, b) => a.time - b.time);

  return entries.map((entry, index) => ({
    id: `lrc-${index}`,
    time: Number(entry.time.toFixed(2)),
    text: entry.text,
  }));
}

export function parsePlainLyrics(plainText: string): LyricLine[] {
  if (!plainText || !plainText.trim()) return [];
  return plainText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((text, index) => ({
      id: `plain-${index}`,
      time: null,
      text,
    }));
}

export function normalizeCacheKey(artist: string, title: string): string {
  const clean = (value: string) =>
    value
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();

  return `${clean(artist)}::${clean(title)}`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function parseAudioFilename(filename: string): {
  artist: string;
  title: string;
} {
  const withoutExt = filename.replace(/\.[^/.]+$/, '').trim();
  const normalized = withoutExt.replace(/_/g, ' ').replace(/\s+/g, ' ');
  const parts = normalized.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return {
      artist: parts[0].trim() || 'Noma’lum ijrochi',
      title: parts.slice(1).join(' - ').trim() || normalized,
    };
  }
  return {
    artist: 'Mahalliy ijrochi',
    title: normalized || 'Nomsiz trek',
  };
}

export interface WordToken {
  text: string;
  isWord: boolean;
  cleanWord: string;
}

export function tokenizeWords(line: string): WordToken[] {
  const segments = line.match(/[\p{L}\p{N}'’‘`-]+|[^\p{L}\p{N}'’‘`-]+/gu);
  if (!segments) return [{ text: line, isWord: false, cleanWord: '' }];

  return segments.map((seg) => {
    const isWord = /[\p{L}]/u.test(seg);
    const cleanWord = isWord ? seg.replace(/^['’‘`-]+|['’‘`-]+$/g, '') : '';
    return {
      text: seg,
      isWord: isWord && cleanWord.length > 0,
      cleanWord,
    };
  });
}
