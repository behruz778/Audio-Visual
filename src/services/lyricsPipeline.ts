import type {
  GroundingSource,
  LyricLine,
  SongAnalysis,
  SongMetaphor,
  Track,
  WordTranslation,
} from '../types/music';
import { normalizeCacheKey, parseLrc, parsePlainLyrics } from '../utils/lrcParser';
import { getCachedSongAnalysis, saveCachedSongAnalysis } from './db';
import { fetchSongFromSupabase, upsertSongToSupabase } from './supabaseCache';

interface ServerLyricsLookupResponse {
  found?: boolean;
  source?: 'lrclib' | 'lyrics.ovh';
  syncedLyrics?: string;
  plainLyrics?: string;
}

interface AiAnalyzeResponse {
  language?: string;
  lines?: LyricLine[];
  summaryUz?: string;
  deepMeaningUz?: string;
  backstoryUz?: string;
  moodTags?: string[];
  keyMetaphors?: SongMetaphor[];
  groundingSources?: GroundingSource[];
  aiProvider?: string;
  error?: string;
}

export interface AskSongResponse {
  answerUz: string;
  sources: GroundingSource[];
  providerLabel: string;
}

/**
 * FAST PHASE (0 AI Wait):
 * 1. Check IndexedDB & optional Supabase cache -> 0ms instant load (includes past AI translations if already generated!)
 * 2. Fast server-cached LRCLIB + Lyrics.ovh lookup (~300ms) -> immediate synced/plain lyrics
 * NEVER blocks audio playback or consumes AI quota until the user explicitly asks for AI!
 */
export async function loadFastLyricsOnly(
  track: Track,
  options?: { signal?: AbortSignal },
): Promise<SongAnalysis | null> {
  const cacheKey = normalizeCacheKey(track.artist, track.title);

  // 1. Local IndexedDB (0ms offline-ready)
  const localCached = await getCachedSongAnalysis(cacheKey);
  if (localCached && (localCached.lines.length > 0 || localCached.summaryUz)) {
    return {
      ...localCached,
      hasTranslation:
        localCached.hasTranslation ??
        localCached.lines.some((l) => Boolean(l.translationUz && l.translationUz.trim())),
      hasDeepAnalysis:
        localCached.hasDeepAnalysis ?? Boolean(localCached.summaryUz || localCached.deepMeaningUz),
    };
  }

  // 2. Optional Supabase cloud cache
  const cloudCached = await fetchSongFromSupabase(cacheKey);
  if (cloudCached && (cloudCached.lines.length > 0 || cloudCached.summaryUz)) {
    const normalized: SongAnalysis = {
      ...cloudCached,
      hasTranslation: cloudCached.lines.some((l) => Boolean(l.translationUz?.trim())),
      hasDeepAnalysis: Boolean(cloudCached.summaryUz || cloudCached.deepMeaningUz),
    };
    await saveCachedSongAnalysis(normalized);
    return normalized;
  }

  // 3. Fast server-cached LRCLIB + Lyrics.ovh lookup
  try {
    const params = new URLSearchParams({
      artist: track.artist,
      title: track.title,
      album: track.album || '',
      duration: String(Math.round(track.duration || 0)),
    });
    const res = await fetch(`/api/lyrics/lookup?${params.toString()}`, {
      signal: options?.signal,
    });
    if (res.ok) {
      const data = (await res.json()) as ServerLyricsLookupResponse;
      if (data.found) {
        let lines: LyricLine[] = [];
        let isSynced = false;
        if (data.syncedLyrics) {
          lines = parseLrc(data.syncedLyrics);
          isSynced = lines.length > 0;
        } else if (data.plainLyrics) {
          lines = parsePlainLyrics(data.plainLyrics);
          isSynced = false;
        }

        if (lines.length > 0) {
          const baseAnalysis: SongAnalysis = {
            cacheKey,
            title: track.title,
            artist: track.artist,
            lyricsSource: data.source || 'lrclib',
            isSynced,
            language: 'Aniqlanmoqda',
            lines,
            summaryUz: '',
            deepMeaningUz: '',
            backstoryUz: '',
            moodTags: [],
            keyMetaphors: [],
            hasTranslation: false,
            hasDeepAnalysis: false,
            updatedAt: Date.now(),
          };
          await saveCachedSongAnalysis(baseAnalysis);
          return baseAnalysis;
        }
      }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }

  // 4. Direct CORS-open LRCLIB browser fallback (ensures lyrics still load even if serverless cold-start fails)
  try {
    const cleanTitle = track.title.replace(/\([^)]*\)|\[[^\]]*\]/g, '').trim();
    const lrcUrl = `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(track.artist)}`;
    const lrcRes = await fetch(lrcUrl, { signal: options?.signal });
    if (lrcRes.ok) {
      const items = (await lrcRes.json()) as Array<{
        syncedLyrics?: string;
        plainLyrics?: string;
      }>;
      const best =
        items.find((i) => i.syncedLyrics?.trim()) ||
        items.find((i) => i.plainLyrics?.trim());
      if (best) {
        const lines = best.syncedLyrics
          ? parseLrc(best.syncedLyrics)
          : parsePlainLyrics(best.plainLyrics || '');
        if (lines.length > 0) {
          const baseAnalysis: SongAnalysis = {
            cacheKey,
            title: track.title,
            artist: track.artist,
            lyricsSource: 'lrclib',
            isSynced: Boolean(best.syncedLyrics && lines.some((l) => l.time !== null)),
            language: 'Aniqlanmoqda',
            lines,
            summaryUz: '',
            deepMeaningUz: '',
            backstoryUz: '',
            moodTags: [],
            keyMetaphors: [],
            hasTranslation: false,
            hasDeepAnalysis: false,
            updatedAt: Date.now(),
          };
          await saveCachedSongAnalysis(baseAnalysis);
          return baseAnalysis;
        }
      }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }

  return null;
}

/**
 * ON-DEMAND AI PHASE:
 * Triggered ONLY when the user explicitly requests Uzbek translation, deep meaning, or missing lyrics discovery!
 * Uses our 3-tier free AI & translator cascade on the server and caches permanently to IndexedDB + Supabase.
 */
export async function requestAiTranslationAndAnalysis(
  track: Track,
  existing: SongAnalysis | null,
  options?: { signal?: AbortSignal },
): Promise<SongAnalysis> {
  const cacheKey = normalizeCacheKey(track.artist, track.title);
  const baseLines = existing?.lines ?? [];

  const aiRes = await fetch('/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      existingLines: baseLines.map((l) => ({ time: l.time, text: l.text })),
    }),
    signal: options?.signal,
  });

  const aiData = (await aiRes.json().catch(() => ({}))) as AiAnalyzeResponse;
  if (!aiRes.ok) {
    throw new Error(aiData.error || 'AI tarjima va tahlilni yuklab bo‘lmadi');
  }

  const finalLines: LyricLine[] =
    Array.isArray(aiData.lines) && aiData.lines.length > 0 ? aiData.lines : baseLines;

  const fullAnalysis: SongAnalysis = {
    cacheKey,
    title: track.title,
    artist: track.artist,
    lyricsSource: existing?.lyricsSource || 'gemini',
    isSynced: Boolean(existing?.isSynced && finalLines.some((l) => l.time !== null)),
    language: aiData.language || existing?.language || 'Aniqlangan',
    lines: finalLines,
    summaryUz: aiData.summaryUz || existing?.summaryUz || '',
    deepMeaningUz: aiData.deepMeaningUz || existing?.deepMeaningUz || '',
    backstoryUz: aiData.backstoryUz || existing?.backstoryUz || '',
    moodTags: Array.isArray(aiData.moodTags) ? aiData.moodTags : existing?.moodTags || [],
    keyMetaphors: Array.isArray(aiData.keyMetaphors)
      ? aiData.keyMetaphors
      : existing?.keyMetaphors || [],
    groundingSources: Array.isArray(aiData.groundingSources)
      ? aiData.groundingSources
      : existing?.groundingSources || [],
    aiProvider: aiData.aiProvider || 'Gemini AI',
    hasTranslation: finalLines.some((l) => Boolean(l.translationUz?.trim())),
    hasDeepAnalysis: Boolean(aiData.summaryUz || aiData.deepMeaningUz),
    updatedAt: Date.now(),
  };

  await saveCachedSongAnalysis(fullAnalysis);
  void upsertSongToSupabase(fullAnalysis);
  return fullAnalysis;
}

/**
 * Interactive On-Demand AI Song Q&A & Music Info Search ("AI Savol-Javob")
 */
export async function askAiAboutSong(params: {
  track: Track;
  question: string;
  lyricsLines?: LyricLine[];
}): Promise<AskSongResponse> {
  const lyricsSnippet = (params.lyricsLines || [])
    .slice(0, 45)
    .map((l) => l.text)
    .join('\n');

  const res = await fetch('/api/ai/ask-song', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: params.track.title,
      artist: params.track.artist,
      album: params.track.album,
      question: params.question,
      lyricsSnippet,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<AskSongResponse> & {
    error?: string;
  };
  if (!res.ok || !data.answerUz) {
    throw new Error(data.error || 'AI javobini olib bo‘lmadi. Qayta urinib ko‘ring.');
  }

  return {
    answerUz: data.answerUz,
    sources: Array.isArray(data.sources) ? data.sources : [],
    providerLabel: data.providerLabel || 'AI Yordamchi',
  };
}

const wordCache = new Map<string, WordTranslation>();

export async function translateWordInContext(params: {
  word: string;
  lineText: string;
  songTitle: string;
  artist: string;
}): Promise<WordTranslation> {
  const key = `${params.word.toLowerCase()}::${params.lineText.toLowerCase()}`;
  const cached = wordCache.get(key);
  if (cached) return cached;

  const res = await fetch('/api/ai/translate-word', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const data = (await res.json().catch(() => ({}))) as WordTranslation & { error?: string };
  if (!res.ok || !data.translationUz) {
    throw new Error(data.error || 'So‘z tarjimasini olishda xatolik yuz berdi');
  }

  wordCache.set(key, data);
  return data;
}
