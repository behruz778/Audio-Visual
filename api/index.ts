import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import yts from 'yt-search';

const runYtSearch = (
  typeof yts === 'function' ? yts : (yts as unknown as { default?: typeof yts }).default
) as typeof yts;

// Self-contained pure helpers (inlined directly in api/index.ts so Vercel Node.js ESM
// has ZERO relative imports outside api/ and never fails with ERR_MODULE_NOT_FOUND)
interface YouTubeSearchItem {
  videoId: string;
  title: string;
  artist: string;
  duration: number;
  artworkUrl: string;
}

interface FullAudioCandidate {
  title: string;
  artist: string;
  duration: number;
  streamUrl: string;
}

class TtlCache<T> {
  private store = new Map<string, { value: T; expiresAt: number }>();

  constructor(private readonly maxEntries = 300) {}

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }
}

function parseClockDuration(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function cleanYouTubeTitle(rawTitle: string, channelName: string): { artist: string; title: string } {
  const clean = rawTitle
    .replace(/\s*\((?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics|audio|hd|4k|premyera|клип|премьера)[^)]*\)/gi, '')
    .replace(/\s*\[(?:official\s*(?:music\s*)?video|official\s*audio|lyrics|audio|hd|4k|premyera|клип)[^\]]*\]/gi, '')
    .replace(/\s*\|\s*(?:official.*|premyera.*|клип.*|music video.*|audio.*)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanChannel = channelName
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*Official$/i, '')
    .replace(/\s*VEVO$/i, '')
    .trim();

  const dashMatch = clean.match(/^(.+?)\s*[-–—]\s*(.+)$/);
  if (dashMatch && dashMatch[1].length <= 48 && dashMatch[2].length >= 2) {
    return { artist: dashMatch[1].trim(), title: dashMatch[2].trim() };
  }

  return {
    artist: cleanChannel || 'Audio Visual',
    title: clean || rawTitle.trim(),
  };
}

function extractYouTubeItemsFromHtml(html: string, limit = 12): YouTubeSearchItem[] {
  const marker = 'var ytInitialData = ';
  const start = html.indexOf(marker);
  if (start === -1) return [];
  const end = html.indexOf(';</script>', start);
  if (end === -1) return [];

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(html.slice(start + marker.length, end)) as Record<string, unknown>;
  } catch {
    return [];
  }

  const sections =
    (
      data as {
        contents?: {
          twoColumnSearchResultsRenderer?: {
            primaryContents?: {
              sectionListRenderer?: {
                contents?: Array<{
                  itemSectionRenderer?: {
                    contents?: Array<{
                      videoRenderer?: {
                        videoId?: string;
                        title?: { runs?: Array<{ text?: string }> };
                        ownerText?: { runs?: Array<{ text?: string }> };
                        lengthText?: { simpleText?: string };
                        thumbnail?: { thumbnails?: Array<{ url?: string }> };
                      };
                    }>;
                  };
                }>;
              };
            };
          };
        };
      }
    )?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

  const results: YouTubeSearchItem[] = [];
  const seen = new Set<string>();

  for (const section of sections) {
    const items = section?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const vr = item?.videoRenderer;
      if (!vr?.videoId || seen.has(vr.videoId)) continue;
      const lengthStr = vr.lengthText?.simpleText || '';
      const duration = parseClockDuration(lengthStr);
      if (duration < 45 || duration > 720) continue;

      const rawTitle = (vr.title?.runs || []).map((r) => r.text || '').join('').trim();
      const channel = (vr.ownerText?.runs || []).map((r) => r.text || '').join('').trim();
      if (!rawTitle) continue;

      seen.add(vr.videoId);
      const { artist, title } = cleanYouTubeTitle(rawTitle, channel);
      const thumbs = vr.thumbnail?.thumbnails || [];
      const bestThumb =
        thumbs[thumbs.length - 1]?.url ||
        `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`;

      results.push({
        videoId: vr.videoId,
        title,
        artist,
        duration,
        artworkUrl: bestThumb,
      });

      if (results.length >= limit) return results;
    }
  }

  return results;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, '');
}

function detectSourceLangForTranslation(text: string): 'uz' | 'ru' | 'tr' | 'en' {
  const sample = text.slice(0, 600);
  const cyrillicMatches = sample.match(/[а-яА-ЯёЁ]/g) || [];
  if (cyrillicMatches.length > 8) return 'ru';

  const uzMarkers = /\b(men|sen|uchun|bilan|yuragim|sevgi|hayot|yolg['‘’]iz|ko['‘’]z|qalb|bo['‘’]lsa|yo['‘’]q|kerak|dunyoda|o['‘’]zbek)\b/i;
  if (uzMarkers.test(sample) || /[oOgG][‘'ʻ]/.test(sample)) return 'uz';

  const trMarkers = /[ğĞşŞıİçÇöÖüÜ]/g;
  if ((sample.match(trMarkers) || []).length >= 3) return 'tr';

  return 'en';
}

function deduplicateLines(lines: Array<{ time: number | null; text: string }>): {
  uniqueLines: string[];
  lineUniqueIndices: number[];
} {
  const map = new Map<string, number>();
  const uniqueLines: string[] = [];
  const lineUniqueIndices = lines.map((line) => {
    const key = line.text.trim();
    let idx = map.get(key);
    if (idx === undefined) {
      idx = uniqueLines.length;
      map.set(key, idx);
      uniqueLines.push(key);
    }
    return idx;
  });
  return { uniqueLines, lineUniqueIndices };
}

function scoreTrackRelevance(
  track: { title?: unknown; artist?: unknown; audioUrl?: unknown; youtubeVideoId?: unknown; artworkUrl?: unknown },
  query: string,
  originalOrderIndex: number,
): number {
  const qLower = query.toLowerCase().trim();
  const title = String(track.title || '').toLowerCase().trim();
  const artist = String(track.artist || '').toLowerCase().trim();
  const combined = `${artist} ${title}`;
  const tokens = qLower.split(/\s+/).filter((t) => t.length >= 2);

  let score = Math.max(0, 24 - originalOrderIndex);
  if (track.audioUrl) score += 18;
  if (track.youtubeVideoId) score += 10;
  if (track.artworkUrl && !String(track.artworkUrl).includes('default_album')) score += 10;

  if (artist === qLower) score += 65;
  else if (artist.includes(qLower)) score += 28;

  if (title === qLower && tokens.length <= 3) score += 48;
  else if (title.startsWith(qLower)) score += 26;

  if (tokens.length >= 2) {
    const allMatched = tokens.every((tok) => combined.includes(tok));
    const artistMatched = tokens.some((tok) => artist.includes(tok));
    const titleMatched = tokens.some((tok) => title.includes(tok));
    if (allMatched && artistMatched && titleMatched) {
      score += 85;
    } else if (allMatched) {
      score += 30;
    }
    if (title.includes(qLower) && !artistMatched) {
      score -= 55;
    }
  }

  const junkWords = ['karaoke', 'tribute', 'lullaby', 'ringtone', '8-bit', 'music box', 'piano version'];
  for (const w of junkWords) {
    if (title.includes(w) && !qLower.includes(w)) {
      score -= 35;
    }
  }

  return score;
}

function dedupeTrackList(tracks: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = [];
  const byId = new Map<string, Record<string, unknown>>();
  const byMeta = new Map<string, Record<string, unknown>>();

  const mergeInto = (target: Record<string, unknown>, incoming: Record<string, unknown>) => {
    if (!target.youtubeVideoId && incoming.youtubeVideoId) {
      target.youtubeVideoId = incoming.youtubeVideoId;
    }
    if (!target.audioUrl && incoming.audioUrl) {
      target.audioUrl = incoming.audioUrl;
    }
    if (
      (!target.artworkUrl || String(target.artworkUrl).includes('ytimg')) &&
      incoming.artworkUrl &&
      !String(incoming.artworkUrl).includes('ytimg')
    ) {
      target.artworkUrl = incoming.artworkUrl;
    }
  };

  for (const t of tracks) {
    const id = String(t.id || '').trim();
    const metaKey = `${String(t.artist || '').toLowerCase().trim()}::${String(t.title || '')
      .toLowerCase()
      .replace(/\s*\([^)]*\)/g, '')
      .trim()}`;

    const existing = (id ? byId.get(id) : undefined) || byMeta.get(metaKey);
    if (!existing) {
      const copy = { ...t };
      result.push(copy);
      if (id) byId.set(id, copy);
      if (metaKey !== '::') byMeta.set(metaKey, copy);
    } else {
      mergeInto(existing, t);
      if (id && !byId.has(id)) byId.set(id, existing);
      if (metaKey !== '::' && !byMeta.has(metaKey)) byMeta.set(metaKey, existing);
    }
  }

  return result;
}

function normalizeMatchTokens(raw: string): string[] {
  return decodeHtmlEntities(raw)
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9а-яёўқғҳ\s]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['feat', 'ft', 'the', 'and', 'with', 'official', 'audio'].includes(w));
}

function pickBestFullAudioMatch(
  candidates: FullAudioCandidate[],
  requestedArtist: string,
  requestedTitle: string,
): FullAudioCandidate | null {
  const titleTokens = normalizeMatchTokens(requestedTitle);
  const artistTokens = normalizeMatchTokens(requestedArtist);
  if (titleTokens.length === 0) return null;

  let best: FullAudioCandidate | null = null;
  let bestScore = 0;

  for (const cand of candidates) {
    if (!cand.streamUrl || cand.duration < 45) continue;
    const candTitle = decodeHtmlEntities(cand.title).toLowerCase();
    const candArtist = decodeHtmlEntities(cand.artist).toLowerCase();
    const combined = `${candArtist} ${candTitle}`;

    const reqLower = requestedTitle.toLowerCase();
    if (
      ['karaoke', 'nightcore', 'lullaby', 'tribute', '8-bit', 'slowed', 'sped up'].some(
        (bad) => candTitle.includes(bad) && !reqLower.includes(bad),
      )
    ) {
      continue;
    }

    const titleHits = titleTokens.filter((t) => candTitle.includes(t)).length;
    const titleRatio = titleHits / titleTokens.length;
    if (titleRatio < 0.6) continue;

    const artistHits =
      artistTokens.length === 0
        ? 1
        : artistTokens.filter((a) => candArtist.includes(a) || combined.includes(a)).length;
    if (artistTokens.length > 0 && artistHits === 0) continue;

    const artistRatio = artistTokens.length > 0 ? artistHits / artistTokens.length : 1;
    let score = titleRatio * 60 + artistRatio * 50;
    if (candTitle.replace(/\s*\([^)]*\)/g, '').trim() === requestedTitle.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim()) {
      score += 25;
    }
    if (candTitle.includes('remix') && !reqLower.includes('remix')) {
      score -= 18;
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return bestScore >= 65 ? best : null;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

const apiRouter = express.Router();

const PRIMARY_GEMINI_MODEL = 'gemini-2.5-flash';
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';

// Fast In-Memory TTL Caches for sub-50ms repeat responses & quota conservation
const homeCatalogCache = new TtlCache<Record<string, unknown>>(4);
const searchCache = new TtlCache<Array<Record<string, unknown>>>(250);
const youtubeResolveCache = new TtlCache<{
  videoId: string;
  duration: number;
  title: string;
  artist: string;
  artworkUrl: string;
  candidates: Array<{ videoId: string; duration: number }>;
} | null>(500);
const fullAudioCache = new TtlCache<{
  fullAudioUrl: string | null;
  duration: number;
  youtubeVideoId: string | null;
  candidates: Array<{ videoId: string; duration: number }>;
}>(500);
const lyricsLookupCache = new TtlCache<Record<string, unknown>>(400);
const aiAnalysisCache = new TtlCache<Record<string, unknown>>(200);
const aiAskCache = new TtlCache<Record<string, unknown>>(300);
const aiWordCache = new TtlCache<Record<string, unknown>>(500);

// Quota circuit-breakers so 429 RESOURCE_EXHAUSTED never spams errors or wastes retries
let geminiQuotaCooldownUntil = 0;
let geminiSearchCooldownUntil = 0;

const YT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9,uz;q=0.8,ru;q=0.7',
};

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

function isQuotaExhaustedError(err: unknown): boolean {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : 0;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('quota')
  );
}

async function generateWithGeminiFallback(
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
) {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY sozlanmagan');
  }

  const now = Date.now();
  if (now < geminiQuotaCooldownUntil) {
    throw new Error('GEMINI_COOLDOWN');
  }

  const hasSearchTool = Boolean(
    params.config &&
      'tools' in params.config &&
      Array.isArray((params.config as { tools?: unknown[] }).tools) &&
      (params.config as { tools?: unknown[] }).tools!.length > 0,
  );

  // Strip Google Search Grounding automatically during search-quota cooldown
  const stripTools = (
    p: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  ): Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'> => {
    if (!p.config || !('tools' in p.config)) return p;
    const restConfig = { ...(p.config as Record<string, unknown>) };
    delete restConfig.tools;
    return { ...p, config: restConfig };
  };

  let effectiveParams =
    hasSearchTool && now < geminiSearchCooldownUntil ? stripTools(params) : params;
  let usingSearch = hasSearchTool && now >= geminiSearchCooldownUntil;

  const models = [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL];
  let lastErr: unknown;
  let sawQuotaOnPlain = false;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    try {
      return await ai.models.generateContent({
        model,
        ...effectiveParams,
      });
    } catch (err) {
      lastErr = err;
      const quotaHit = isQuotaExhaustedError(err);

      // Search Grounding has a stricter free-tier quota than standard generation:
      // if search hits 429, put search tool on cooldown and retry standard Gemini once.
      if (quotaHit && usingSearch) {
        geminiSearchCooldownUntil = Date.now() + 10 * 60 * 1000;
        usingSearch = false;
        effectiveParams = stripTools(params);
        try {
          return await ai.models.generateContent({
            model,
            ...effectiveParams,
          });
        } catch (plainErr) {
          lastErr = plainErr;
          if (isQuotaExhaustedError(plainErr)) {
            sawQuotaOnPlain = true;
          }
          continue;
        }
      }

      if (quotaHit) {
        sawQuotaOnPlain = true;
        continue;
      }

      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : 0;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable =
        status === 404 ||
        status === 500 ||
        status === 503 ||
        msg.includes('NOT_FOUND') ||
        msg.includes('404') ||
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('overloaded') ||
        msg.includes('500');
      if (!retryable) {
        throw err;
      }
    }
  }

  if (sawQuotaOnPlain) {
    geminiQuotaCooldownUntil = Date.now() + 90 * 1000;
  }

  throw lastErr;
}

/**
 * Tier 2 Free OpenAI-Compatible Fallback (Groq / OpenRouter if optional env key configured)
 */
async function callOptionalFreeOpenAiCompatible(
  systemPrompt: string,
  userPrompt: string,
  expectJson = false,
): Promise<{ text: string; provider: string } | null> {
  const providers: Array<{
    name: string;
    url: string;
    apiKey?: string;
    model: string;
  }> = [
    {
      name: 'Groq Llama 3.3',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: process.env.GROQ_API_KEY,
      model: 'llama-3.3-70b-versatile',
    },
    {
      name: 'OpenRouter Free',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: process.env.OPENROUTER_API_KEY,
      model: 'meta-llama/llama-3.3-70b-instruct:free',
    },
  ];

  for (const p of providers) {
    if (!p.apiKey) continue;
    try {
      const body: Record<string, unknown> = {
        model: p.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.3,
      };
      if (expectJson) {
        body.response_format = { type: 'json_object' };
      }
      const res = await fetch(p.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = json.choices?.[0]?.message?.content?.trim();
      if (text) return { text, provider: p.name };
    } catch {
      // try next provider
    }
  }
  return null;
}

/**
 * Tier 3 Zero-Key Free Machine Translation (MyMemory API)
 */
async function translateTextToUzbekFree(
  text: string,
  sourceLang?: 'uz' | 'ru' | 'tr' | 'en',
): Promise<string> {
  const clean = text.trim();
  if (!clean) return '';
  const detected = sourceLang || detectSourceLangForTranslation(clean);
  if (detected === 'uz') return clean;

  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      clean.slice(0, 480),
    )}&langpair=${detected}|uz`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return '';
    const data = (await res.json()) as {
      responseStatus?: number;
      responseData?: { translatedText?: string };
    };
    const translated = data.responseData?.translatedText || '';
    if (!translated || translated.includes('MYMEMORY WARNING')) return '';
    return decodeHtmlEntities(translated).trim();
  } catch {
    return '';
  }
}

async function translateLinesBatchFree(
  uniqueLines: string[],
  sourceLang: 'uz' | 'ru' | 'tr' | 'en',
): Promise<string[]> {
  if (sourceLang === 'uz') {
    return uniqueLines.map((l) => l);
  }

  const chunks: Array<{ startIdx: number; lines: string[] }> = [];
  let current: string[] = [];
  let currentLen = 0;
  let startIdx = 0;

  for (let i = 0; i < uniqueLines.length; i++) {
    const line = uniqueLines[i];
    if (current.length > 0 && currentLen + line.length + 3 > 400) {
      chunks.push({ startIdx, lines: current });
      current = [line];
      currentLen = line.length;
      startIdx = i;
    } else {
      current.push(line);
      currentLen += line.length + 3;
    }
  }
  if (current.length > 0) {
    chunks.push({ startIdx, lines: current });
  }

  const results = new Array<string>(uniqueLines.length).fill('');

  for (let i = 0; i < chunks.length; i += 4) {
    const slice = chunks.slice(i, i + 4);
    await Promise.all(
      slice.map(async (chunk) => {
        const joined = chunk.lines.join(' || ');
        const translatedJoined = await translateTextToUzbekFree(joined, sourceLang);
        if (translatedJoined) {
          const parts = translatedJoined.split(/\s*\|\|\s*/);
          if (parts.length === chunk.lines.length) {
            parts.forEach((part, offset) => {
              results[chunk.startIdx + offset] = part.trim();
            });
            return;
          }
        }
        await Promise.all(
          chunk.lines.map(async (line, offset) => {
            const single = await translateTextToUzbekFree(line, sourceLang);
            results[chunk.startIdx + offset] = single || '';
          }),
        );
      }),
    );
  }

  return results;
}

/**
 * Free Zero-Key Factual Lookup via Wikipedia (UZ -> EN -> RU)
 */
async function lookupWikipediaContext(
  query: string,
): Promise<{
  title: string;
  extract: string;
  lang: 'uz' | 'en' | 'ru';
  url: string;
} | null> {
  const langs: Array<'uz' | 'en' | 'ru'> = ['uz', 'en', 'ru'];

  for (const lang of langs) {
    try {
      const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        query,
      )}&format=json&srlimit=2`;
      const sRes = await fetch(searchUrl, {
        headers: { 'User-Agent': 'AudioVisual/1.0 (Music Lyrics App)' },
        signal: AbortSignal.timeout(4000),
      });
      if (!sRes.ok) continue;
      const sData = (await sRes.json()) as {
        query?: { search?: Array<{ title?: string }> };
      };
      const pageTitle = sData.query?.search?.[0]?.title;
      if (!pageTitle) continue;

      const summaryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
        pageTitle,
      )}`;
      const sumRes = await fetch(summaryUrl, {
        headers: { 'User-Agent': 'AudioVisual/1.0 (Music Lyrics App)' },
        signal: AbortSignal.timeout(4000),
      });
      if (!sumRes.ok) continue;
      const sumData = (await sumRes.json()) as {
        title?: string;
        extract?: string;
        content_urls?: { desktop?: { page?: string } };
      };
      if (sumData.extract && sumData.extract.length > 40) {
        return {
          title: sumData.title || pageTitle,
          extract: sumData.extract,
          lang,
          url:
            sumData.content_urls?.desktop?.page ||
            `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(pageTitle)}`,
        };
      }
    } catch {
      // continue to next wiki language
    }
  }
  return null;
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        // continue
      }
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // continue
      }
    }
    return fallback;
  }
}

const SOURCE_TIMEOUT_MS = 3500;

async function fetchDeezerTracks(
  term: string,
  limit = 15,
): Promise<Array<Record<string, unknown>>> {
  try {
    const url = `https://api.deezer.com/search?q=${encodeURIComponent(term)}&limit=${limit}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) });
    if (!r.ok) return [];
    const data = (await r.json()) as {
      data?: Array<{
        id?: number | string;
        title?: string;
        duration?: number;
        preview?: string;
        artist?: { name?: string; picture_big?: string };
        album?: { title?: string; cover_xl?: string; cover_big?: string; cover_medium?: string };
      }>;
    };
    const out: Array<Record<string, unknown>> = [];
    for (const item of data.data ?? []) {
      const title = String(item.title || '').trim();
      const artist = String(item.artist?.name || '').trim();
      if (!title || !artist) continue;
      const artworkUrl =
        item.album?.cover_xl ||
        item.album?.cover_big ||
        item.album?.cover_medium ||
        item.artist?.picture_big ||
        '';
      out.push({
        id: `deezer-${String(item.id || `${artist}-${title}`)}`,
        title,
        artist,
        album: String(item.album?.title || 'Singl'),
        duration: Number(item.duration || 0) || 180,
        artworkUrl,
        audioUrl: item.preview ? String(item.preview) : undefined,
        source: 'deezer',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchItunesTracks(
  term: string,
  country: 'us' | 'uz' | 'ru',
  limit = 15,
): Promise<Array<Record<string, unknown>>> {
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
      term,
    )}&media=music&entity=song&limit=${limit}&country=${country}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) });
    if (!r.ok) return [];
    const data = (await r.json()) as { results?: Array<Record<string, unknown>> };
    const out: Array<Record<string, unknown>> = [];
    for (const item of data.results ?? []) {
      const title = String(item.trackName || '').trim();
      const artist = String(item.artistName || '').trim();
      if (!title || !artist) continue;
      const rawArt = String(item.artworkUrl100 || '');
      const durationMs = Number(item.trackTimeMillis || 0);
      const releaseDate = String(item.releaseDate || '');
      out.push({
        id: `itunes-${String(item.trackId || `${artist}-${title}`)}`,
        title,
        artist,
        album: String(item.collectionName || 'Singl'),
        duration: durationMs > 0 ? Math.round(durationMs / 1000) : 30,
        artworkUrl: rawArt ? rawArt.replace('100x100bb', '600x600bb') : '',
        audioUrl: item.previewUrl ? String(item.previewUrl) : undefined,
        source: 'itunes',
        releaseYear: releaseDate ? releaseDate.slice(0, 4) : undefined,
        genre: item.primaryGenreName ? String(item.primaryGenreName) : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchYouTubeMusic(
  query: string,
  limit = 10,
  suffix = 'audio',
): Promise<YouTubeSearchItem[]> {
  const q = suffix ? `${query} ${suffix}` : query;

  // Primary: fast yt-search package capped strictly at 3500ms
  if (typeof runYtSearch === 'function') {
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), SOURCE_TIMEOUT_MS);
      });
      const ytsResult = await Promise.race([
        runYtSearch(q).catch(() => null),
        timeoutPromise,
      ]);
      if (timer) clearTimeout(timer);

      const videos = ytsResult?.videos ?? [];
      if (videos.length > 0) {
        const items: YouTubeSearchItem[] = [];
        const seen = new Set<string>();
        for (const v of videos) {
          const videoId = String(v.videoId || '').trim();
          const duration = Number(v.seconds || v.duration?.seconds || 0);
          if (!videoId || seen.has(videoId) || duration < 45 || duration > 720) continue;
          const rawTitle = String(v.title || '').trim();
          if (!rawTitle) continue;
          seen.add(videoId);
          const { artist, title } = cleanYouTubeTitle(rawTitle, String(v.author?.name || ''));
          items.push({
            videoId,
            title,
            artist,
            duration,
            artworkUrl: v.thumbnail || v.image || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          });
          if (items.length >= limit) break;
        }
        if (items.length > 0) return items;
      }
    } catch {
      // Fall back to direct YouTube HTML extraction below
    }
  }

  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      headers: YT_HEADERS,
      signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const html = await res.text();
    return extractYouTubeItemsFromHtml(html, limit);
  } catch {
    return [];
  }
}

/**
 * Resolves a verified full-length studio audio/mp4 stream (320kbps/160kbps) for Global, Russian,
 * and catalogued Uzbek tracks — plays natively in HTML5 <audio> with zero embed restrictions.
 */
async function fetchFullLengthStudioStream(
  artist: string,
  title: string,
): Promise<FullAudioCandidate | null> {
  try {
    const query = `${title} ${artist}`.trim();
    const url = `https://jiosaavn-api-privatecvc2.vercel.app/search/songs?query=${encodeURIComponent(
      query,
    )}&limit=8`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        results?: Array<{
          name?: string;
          primaryArtists?: string;
          duration?: string | number;
          downloadUrl?: Array<{ quality?: string; link?: string }>;
        }>;
      };
    };

    const rawResults = json.data?.results ?? [];
    const candidates: FullAudioCandidate[] = [];
    for (const item of rawResults) {
      const urls = item.downloadUrl ?? [];
      const bestLink = urls[urls.length - 1]?.link || urls[0]?.link || '';
      const dur = Number(item.duration || 0);
      if (!bestLink || !item.name) continue;
      candidates.push({
        title: decodeHtmlEntities(String(item.name)),
        artist: decodeHtmlEntities(String(item.primaryArtists || '')),
        duration: dur,
        streamUrl: bestLink,
      });
    }

    return pickBestFullAudioMatch(candidates, artist, title);
  } catch {
    return null;
  }
}

interface IncomingLine {
  time: number | null;
  text: string;
}

interface GroundingSource {
  title: string;
  uri: string;
}

apiRouter.get('/health', (_req, res) => {
  res.json({
    ok: true,
    model: PRIMARY_GEMINI_MODEL,
    runtime: 'nodejs',
    geminiConfigured: Boolean(getGeminiClient()),
  });
});

/**
 * Rich, Fast, Cached Home Catalog (Global, Uzbek, Russian/CIS)
 */
apiRouter.get('/catalog/home', async (_req, res) => {
  const cached = homeCatalogCache.get('home_v2');
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const [
      wknd,
      billie,
      coldplay,
      bruno,
      sevara,
      shohruhxon,
      munisa,
      konstaYt,
      xamdamYt,
      miyagi,
      jony,
      hammali,
    ] = await Promise.all([
      fetchItunesTracks('The Weeknd', 'us', 6),
      fetchItunesTracks('Billie Eilish', 'us', 5),
      fetchItunesTracks('Coldplay', 'us', 5),
      fetchItunesTracks('Bruno Mars', 'us', 4),
      fetchItunesTracks('Sevara Nazarkhan', 'uz', 5),
      fetchItunesTracks('Shohruhxon', 'uz', 5),
      fetchItunesTracks('Munisa Rizaeva', 'uz', 4),
      searchYouTubeMusic('Konsta qo‘shiq', 6),
      searchYouTubeMusic('Xamdam Sobirov Benom', 6),
      fetchItunesTracks('Miyagi', 'ru', 6),
      fetchItunesTracks('Jony', 'ru', 6),
      fetchItunesTracks('HammAli Navai', 'ru', 5),
    ]);

    const ytToTrack = (yt: YouTubeSearchItem): Record<string, unknown> => ({
      id: `yt-${yt.videoId}`,
      title: yt.title,
      artist: yt.artist,
      album: 'To‘liq format',
      duration: yt.duration,
      artworkUrl: yt.artworkUrl,
      youtubeVideoId: yt.videoId,
      source: 'youtube',
    });

    const globalHits = dedupeTrackList([...wknd, ...billie, ...coldplay, ...bruno])
      .filter((t) => Boolean(t.audioUrl || t.youtubeVideoId))
      .slice(0, 12);

    const uzbekHits = dedupeTrackList([
      ...konstaYt.map(ytToTrack),
      ...sevara,
      ...shohruhxon,
      ...munisa,
      ...xamdamYt.map(ytToTrack),
    ])
      .filter((t) => Boolean(t.audioUrl || t.youtubeVideoId))
      .slice(0, 12);

    const russianHits = dedupeTrackList([...miyagi, ...jony, ...hammali])
      .filter((t) => Boolean(t.audioUrl || t.youtubeVideoId))
      .slice(0, 12);

    const payload = { globalHits, uzbekHits, russianHits };
    if (globalHits.length + uzbekHits.length + russianHits.length > 0) {
      homeCatalogCache.set('home_v2', payload, 30 * 60 * 1000);
    }
    res.json(payload);
  } catch {
    res.status(502).json({ error: 'Katalogni yuklab bo‘lmadi' });
  }
});

/**
 * High-Speed Multi-Source Parallel Search (/api/search & /api/search/universal)
 * Combines Deezer Public API + iTunes Search API (US/UZ) + yt-search in parallel
 * with strict 3500ms timeout per source and 15-minute in-memory TTL cache (<50ms hits).
 */
const handleUniversalSearch = async (req: Request, res: Response) => {
  const query = String(req.query.q || '').trim();
  if (!query || query.length < 2) {
    res.json({ tracks: [] });
    return;
  }

  const cacheKey = query.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached) {
    res.setHeader('X-Cache', 'HIT');
    res.json({ tracks: cached });
    return;
  }

  try {
    const [deezerRes, itunesUsRes, itunesUzRes, ytRes] = await Promise.allSettled([
      fetchDeezerTracks(query, 15),
      fetchItunesTracks(query, 'us', 15),
      fetchItunesTracks(query, 'uz', 10),
      searchYouTubeMusic(query, 12, ''),
    ]);

    const deezerTracks = deezerRes.status === 'fulfilled' ? deezerRes.value : [];
    const usTracks = itunesUsRes.status === 'fulfilled' ? itunesUsRes.value : [];
    const uzTracks = itunesUzRes.status === 'fulfilled' ? itunesUzRes.value : [];
    const ytItems = ytRes.status === 'fulfilled' ? ytRes.value : [];

    const ytTracks: Array<Record<string, unknown>> = ytItems.map((yt) => ({
      id: `yt-${yt.videoId}`,
      title: yt.title,
      artist: yt.artist,
      album: 'To‘liq format',
      duration: yt.duration,
      artworkUrl: yt.artworkUrl,
      youtubeVideoId: yt.videoId,
      source: 'youtube',
    }));

    const merged = dedupeTrackList([
      ...deezerTracks,
      ...usTracks,
      ...uzTracks,
      ...ytTracks,
    ]).filter((t) => Boolean(t.audioUrl || t.youtubeVideoId));

    const ranked = merged
      .map((track, idx) => ({
        track,
        score: scoreTrackRelevance(track, query, idx),
      }))
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.track);

    const finalTracks = ranked.slice(0, 36);
    if (finalTracks.length > 0) {
      searchCache.set(cacheKey, finalTracks, 15 * 60 * 1000);
    }
    res.setHeader('X-Cache', 'MISS');
    res.json({ tracks: finalTracks });
  } catch {
    res.status(502).json({ error: 'Qidiruv xizmatiga ulanib bo‘lmadi' });
  }
};

apiRouter.get('/search/universal', handleUniversalSearch);
apiRouter.get('/search', handleUniversalSearch);

/**
 * On-demand Full-Length Audio Video Resolver (returns ranked embed-friendly candidates)
 */
apiRouter.get('/youtube/resolve', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) {
    res.status(400).json({ error: 'So‘rov kiritilmagan' });
    return;
  }

  const cacheKey = query.toLowerCase();
  const cached = youtubeResolveCache.get(cacheKey);
  if (cached !== undefined) {
    if (!cached) {
      res.status(404).json({ error: 'To‘liq audio manbasi topilmadi' });
      return;
    }
    res.json(cached);
    return;
  }

  // Query both lyrics/audio and general music results in parallel:
  // Lyrics/audio & Topic uploads rarely have Vevo embed restrictions (error 150/101)!
  const [lyricsAudioItems, officialAudioItems] = await Promise.all([
    searchYouTubeMusic(query, 6, 'lyrics audio'),
    searchYouTubeMusic(query, 6, 'official audio'),
  ]);

  const seenIds = new Set<string>();
  const combined: YouTubeSearchItem[] = [];
  for (const item of [...lyricsAudioItems, ...officialAudioItems]) {
    if (!item.videoId || seenIds.has(item.videoId)) continue;
    seenIds.add(item.videoId);
    combined.push(item);
  }

  // Prefer embed-friendly lyrics/audio/topic uploads first, keeping official ones as backups
  const rankForEmbeddability = (item: YouTubeSearchItem, idx: number) => {
    const ar = item.artist.toLowerCase();
    const ti = item.title.toLowerCase();
    let s = Math.max(0, 14 - idx);
    if (ar.includes('vevo')) s -= 10;
    if (ti.includes('official video') || ti.includes('music video')) s -= 6;
    if (ti.includes('lyric') || ti.includes('audio')) s += 8;
    if (item.duration >= 90 && item.duration <= 480) s += 6;
    return s;
  };

  const ranked = combined
    .map((item, idx) => ({ item, score: rankForEmbeddability(item, idx) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item)
    .slice(0, 8);

  const primary = ranked[0];
  const resolved = primary
    ? {
        ...primary,
        candidates: ranked.map((r) => ({ videoId: r.videoId, duration: r.duration })),
      }
    : null;

  youtubeResolveCache.set(cacheKey, resolved, 60 * 60 * 1000);

  if (!resolved) {
    res.status(404).json({ error: 'To‘liq audio manbasi topilmadi' });
    return;
  }
  res.json(resolved);
});

/**
 * Universal Full-Length Audio Resolver (/api/audio/full):
 * Returns a verified 320kbps full-length studio MP4 stream (works on every browser & Vercel with 0 embed blocks)
 * PLUS ranked YouTube full-track fallback candidates for local/rare tracks.
 */
apiRouter.get('/audio/full', async (req, res) => {
  const artist = String(req.query.artist || '').trim();
  const title = String(req.query.title || '').trim();
  if (!title) {
    res.status(400).json({ error: 'Qo‘shiq nomi kiritilmagan' });
    return;
  }

  const cacheKey = `${artist.toLowerCase()}::${title.toLowerCase()}`;
  const cached = fullAudioCache.get(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  const q = `${artist} ${title}`.trim();
  const [studioMatch, ytLyrics, ytOfficial] = await Promise.all([
    fetchFullLengthStudioStream(artist, title),
    searchYouTubeMusic(q, 5, 'lyrics audio'),
    searchYouTubeMusic(q, 5, 'official audio'),
  ]);

  const seen = new Set<string>();
  const ytCandidates: Array<{ videoId: string; duration: number }> = [];
  for (const item of [...ytLyrics, ...ytOfficial]) {
    if (!item.videoId || seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    ytCandidates.push({ videoId: item.videoId, duration: item.duration });
  }

  const payload = {
    fullAudioUrl: studioMatch?.streamUrl ?? null,
    duration: studioMatch?.duration || ytCandidates[0]?.duration || 0,
    youtubeVideoId: ytCandidates[0]?.videoId ?? null,
    candidates: ytCandidates.slice(0, 8),
  };

  if (payload.fullAudioUrl || payload.youtubeVideoId) {
    fullAudioCache.set(cacheKey, payload, 60 * 60 * 1000);
  }

  res.json(payload);
});

/**
 * Non-Blocking Parallel Lyrics Lookup (/api/lyrics & /api/lyrics/lookup)
 * Queries LRCLIB (/api/get + /api/search) and Lyrics.ovh in parallel and returns
 * synced/plain lyrics IMMEDIATELY without waiting for Gemini AI.
 */
const handleLyricsLookup = async (req: Request, res: Response) => {
  const artist = String(req.query.artist || '').trim();
  const title = String(req.query.title || '').trim();
  const album = String(req.query.album || '').trim();
  const duration = Number(req.query.duration || 0);

  if (!artist || !title) {
    res.status(400).json({ error: 'Ijrochi va qo‘shiq nomi kerak' });
    return;
  }

  const cacheKey = `${artist.toLowerCase()}::${title.toLowerCase()}`;
  const cached = lyricsLookupCache.get(cacheKey);
  if (cached) {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  const lrcParams = new URLSearchParams({ track_name: title, artist_name: artist });
  if (album && album !== 'Singl' && album !== 'To‘liq format' && album !== 'Oflayn kutubxona') {
    lrcParams.set('album_name', album);
  }
  if (duration > 40) {
    lrcParams.set('duration', String(Math.round(duration)));
  }

  const headers = { 'User-Agent': 'AudioVisual/1.0 (https://audiovisual.app)' };

  const exactPromise = fetch(`https://lrclib.net/api/get?${lrcParams.toString()}`, {
    headers,
    signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
  })
    .then((r) => (r.ok ? (r.json() as Promise<{ syncedLyrics?: string; plainLyrics?: string }>) : null))
    .catch(() => null);

  const fuzzyPromise = fetch(
    `https://lrclib.net/api/search?q=${encodeURIComponent(`${artist} ${title}`)}`,
    {
      headers,
      signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
    },
  )
    .then((r) => (r.ok ? (r.json() as Promise<Array<{ syncedLyrics?: string; plainLyrics?: string }>>) : null))
    .catch(() => null);

  const ovhPromise = fetch(
    `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
    { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) },
  )
    .then((r) => (r.ok ? (r.json() as Promise<{ lyrics?: string }>) : null))
    .catch(() => null);

  // Fast path: return immediately as soon as LRCLIB delivers synced lyrics without waiting for slow Lyrics.ovh
  const fastSyncedPromise = Promise.any<Record<string, unknown>>([
    exactPromise.then((exact) => {
      if (exact?.syncedLyrics?.trim()) {
        return { found: true, source: 'lrclib', syncedLyrics: exact.syncedLyrics };
      }
      throw new Error('no-exact-synced');
    }),
    fuzzyPromise.then((fuzzy) => {
      const match = Array.isArray(fuzzy)
        ? fuzzy.find((r) => r && typeof r.syncedLyrics === 'string' && r.syncedLyrics.trim())
        : null;
      if (match?.syncedLyrics) {
        return { found: true, source: 'lrclib', syncedLyrics: match.syncedLyrics };
      }
      throw new Error('no-fuzzy-synced');
    }),
  ]).catch(() => null);

  const allSettledFallback = Promise.allSettled([exactPromise, fuzzyPromise, ovhPromise]).then(
    ([exactSettled, fuzzySettled, ovhSettled]): Record<string, unknown> => {
      const exact = exactSettled.status === 'fulfilled' ? exactSettled.value : null;
      const fuzzy = fuzzySettled.status === 'fulfilled' ? fuzzySettled.value : null;
      const ovh = ovhSettled.status === 'fulfilled' ? ovhSettled.value : null;

      if (exact?.syncedLyrics?.trim()) {
        return { found: true, source: 'lrclib', syncedLyrics: exact.syncedLyrics };
      }
      if (Array.isArray(fuzzy)) {
        const withSynced = fuzzy.find((r) => r?.syncedLyrics?.trim());
        if (withSynced?.syncedLyrics) {
          return { found: true, source: 'lrclib', syncedLyrics: withSynced.syncedLyrics };
        }
        if (exact?.plainLyrics?.trim()) {
          return { found: true, source: 'lrclib', plainLyrics: exact.plainLyrics };
        }
        const withPlain = fuzzy.find((r) => r?.plainLyrics?.trim());
        if (withPlain?.plainLyrics) {
          return { found: true, source: 'lrclib', plainLyrics: withPlain.plainLyrics };
        }
      } else if (exact?.plainLyrics?.trim()) {
        return { found: true, source: 'lrclib', plainLyrics: exact.plainLyrics };
      }

      if (ovh?.lyrics?.trim()) {
        return { found: true, source: 'lyrics.ovh', plainLyrics: ovh.lyrics };
      }

      return { found: false };
    },
  );

  // Return fast synced lyrics immediately, or wait for allSettledFallback if none are synced
  const result = (await Promise.race([
    fastSyncedPromise.then((r) => (r ? r : allSettledFallback)),
    allSettledFallback,
  ])) as Record<string, unknown>;

  lyricsLookupCache.set(cacheKey, result, 30 * 60 * 1000);
  res.setHeader('X-Cache', 'MISS');
  res.json(result);
};

apiRouter.get('/lyrics/lookup', handleLyricsLookup);
apiRouter.get('/lyrics', handleLyricsLookup);

/**
 * Multi-Tier Free AI Song Translation & Deep Meaning Analysis (On-Demand, /api/analyze & /api/ai/analyze-song)
 * Tier 1: Gemini 2.5 Flash (strict JSON schema + optional Search Grounding)
 * Tier 2: Optional Groq / OpenRouter free models
 * Tier 3: Zero-Key MyMemory Uzbek Translator + Wikipedia Factual Context
 */
const handleAnalyzeSong = async (req: Request, res: Response) => {
  const title = String(req.body?.title || '').trim();
  const artist = String(req.body?.artist || '').trim();
  const album = String(req.body?.album || '').trim();
  const existingLines: IncomingLine[] = Array.isArray(req.body?.existingLines)
    ? req.body.existingLines
        .filter((l: unknown) => l && typeof (l as IncomingLine).text === 'string')
        .slice(0, 120)
    : [];

  if (!title || !artist) {
    res.status(400).json({ error: 'Qo‘shiq nomi va ijrochi talab qilinadi.' });
    return;
  }

  const analysisCacheKey = `${artist.toLowerCase()}::${title.toLowerCase()}::${existingLines.length}`;
  const cachedAnalysis = aiAnalysisCache.get(analysisCacheKey);
  if (cachedAnalysis) {
    res.json(cachedAnalysis);
    return;
  }

  const needsLyricsDiscovery = existingLines.length === 0;
  const systemInstruction = `Siz professional musiqashunos, badiiy tarjimon va o'zbek tili mutaxassisisiz.
Barcha tushuntirishlar, tarjimalar, tarix va ma'no tahlillari faqat tabiiy, adabiy va ravon O'ZBEK tilida bo'lsin (lotin yozuvida).
Agar qo'shiq matni allaqachon o'zbek tilida bo'lsa, translationUz maydonida har bir qatorning soddalashtirilgan ma'nosi yoki badiiy izohini bering.
JSON sxemasiga qat'iy rioya qiling.`;

  const { uniqueLines, lineUniqueIndices } = deduplicateLines(existingLines);

  let groundedNotes = '';
  const groundingSources: GroundingSource[] = [];

  // Tier 1: Gemini 2.5 Flash with strict JSON output
  try {
    if (needsLyricsDiscovery) {
      try {
        const groundingPrompt = `Find accurate song lyrics, original language, release background, cultural context, and key metaphors/slang for the song "${title}" by "${artist}"${album ? ` (album: "${album}")` : ''}. Return the lyrics followed by backstory and meaning notes.`;
        const groundedResponse = await generateWithGeminiFallback({
          contents: groundingPrompt,
          config: { tools: [{ googleSearch: {} }] },
        });
        groundedNotes = (groundedResponse.text || '').trim();
        const chunks = groundedResponse.candidates?.[0]?.groundingMetadata?.groundingChunks;
        if (Array.isArray(chunks)) {
          for (const chunk of chunks) {
            const web = (chunk as { web?: { title?: string; uri?: string } })?.web;
            if (web?.uri) {
              groundingSources.push({ title: web.title || web.uri, uri: web.uri });
            }
          }
        }
      } catch {
        // continue with direct Gemini / fallback
      }
    }

    if (!needsLyricsDiscovery) {
      const indexedLines = uniqueLines.map((text, idx) => `${idx}: ${text}`).join('\n');
      const prompt = `Qo'shiq: "${title}" — Ijrochi: "${artist}"${album ? ` (Albom: "${album}")` : ''}.

Noyob qatorlar (jami ${uniqueLines.length} ta):
${indexedLines}

Vazifa:
1. Har bir noyob qator uchun aniq, tabiiy o'zbekcha tarjima (translationUz) yozing.
2. Sleng, metafora, idioma yoki madaniy ishora bor qatorlar uchun qisqa izoh (explanationUz) yozing (oddiy qatorlarda "" qoldiring).
3. Qo'shiqning qisqa xulosasi (summaryUz), chuqur falsafiy/hissiy ma'nosi (deepMeaningUz), yaratilish tarixi (backstoryUz), 3-5 ta o'zbekcha kayfiyat teglari (moodTags) va 3-5 ta muhim metafora/sleng izohlari (keyMetaphors) ni qaytaring.`;

      const structured = await generateWithGeminiFallback({
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              language: { type: Type.STRING },
              summaryUz: { type: Type.STRING },
              deepMeaningUz: { type: Type.STRING },
              backstoryUz: { type: Type.STRING },
              moodTags: { type: Type.ARRAY, items: { type: Type.STRING } },
              keyMetaphors: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    phrase: { type: Type.STRING },
                    meaningUz: { type: Type.STRING },
                  },
                  required: ['phrase', 'meaningUz'],
                },
              },
              lineTranslations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    translationUz: { type: Type.STRING },
                    explanationUz: { type: Type.STRING },
                  },
                  required: ['index', 'translationUz'],
                },
              },
            },
            required: [
              'language',
              'summaryUz',
              'deepMeaningUz',
              'backstoryUz',
              'moodTags',
              'keyMetaphors',
              'lineTranslations',
            ],
          },
        },
      });

      const parsed = safeJsonParse<{
        language?: string;
        summaryUz?: string;
        deepMeaningUz?: string;
        backstoryUz?: string;
        moodTags?: string[];
        keyMetaphors?: Array<{ phrase: string; meaningUz: string }>;
        lineTranslations?: Array<{
          index: number;
          translationUz: string;
          explanationUz?: string;
        }>;
      }>(structured.text, {});

      const mapByIdx = new Map<number, { translationUz: string; explanationUz?: string }>();
      for (const item of parsed.lineTranslations || []) {
        mapByIdx.set(item.index, {
          translationUz: item.translationUz || '',
          explanationUz: item.explanationUz || '',
        });
      }

      const mergedLines = existingLines.map((line, idx) => {
        const tr = mapByIdx.get(lineUniqueIndices[idx]);
        return {
          id: `line-${idx}`,
          time: line.time,
          text: line.text,
          translationUz: tr?.translationUz || '',
          explanationUz: tr?.explanationUz || '',
        };
      });

      const resultPayload = {
        language: parsed.language || 'Inglizcha',
        lines: mergedLines,
        summaryUz: parsed.summaryUz || '',
        deepMeaningUz: parsed.deepMeaningUz || '',
        backstoryUz: parsed.backstoryUz || '',
        moodTags: Array.isArray(parsed.moodTags) ? parsed.moodTags.slice(0, 6) : [],
        keyMetaphors: Array.isArray(parsed.keyMetaphors) ? parsed.keyMetaphors.slice(0, 8) : [],
        groundingSources: groundingSources.slice(0, 5),
        aiProvider: 'Gemini AI',
      };
      aiAnalysisCache.set(analysisCacheKey, resultPayload, 24 * 60 * 60 * 1000);
      res.json(resultPayload);
      return;
    }

    // Discovery path when LRCLIB/Lyrics.ovh had no lyrics
    const discoveryPrompt = `Qo'shiq: "${title}" — Ijrochi: "${artist}"${album ? ` (Albom: "${album}")` : ''}.
${groundedNotes ? `Qidiruv natijalari:\n${groundedNotes.slice(0, 5000)}\n` : ''}
Vazifa:
1. Ushbu qo'shiqning aniq matnini qatorlarga ajratib (lines) keltiring. Har bir qator uchun original matn (text), o'zbekcha tarjima (translationUz) va metafora izohi (explanationUz) bering.
2. Qo'shiqning qisqa xulosasi (summaryUz), chuqur ma'nosi (deepMeaningUz), yaratilish tarixi (backstoryUz), 3-5 ta o'zbekcha kayfiyat teglari (moodTags) va asosiy metaforalar (keyMetaphors) ni qaytaring.`;

    const structuredDiscovery = await generateWithGeminiFallback({
      contents: discoveryPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            language: { type: Type.STRING },
            summaryUz: { type: Type.STRING },
            deepMeaningUz: { type: Type.STRING },
            backstoryUz: { type: Type.STRING },
            moodTags: { type: Type.ARRAY, items: { type: Type.STRING } },
            keyMetaphors: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  phrase: { type: Type.STRING },
                  meaningUz: { type: Type.STRING },
                },
                required: ['phrase', 'meaningUz'],
              },
            },
            lines: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING },
                  translationUz: { type: Type.STRING },
                  explanationUz: { type: Type.STRING },
                },
                required: ['text', 'translationUz'],
              },
            },
          },
          required: [
            'language',
            'summaryUz',
            'deepMeaningUz',
            'backstoryUz',
            'moodTags',
            'keyMetaphors',
            'lines',
          ],
        },
      },
    });

    const parsed = safeJsonParse<{
      language?: string;
      summaryUz?: string;
      deepMeaningUz?: string;
      backstoryUz?: string;
      moodTags?: string[];
      keyMetaphors?: Array<{ phrase: string; meaningUz: string }>;
      lines?: Array<{ text: string; translationUz: string; explanationUz?: string }>;
    }>(structuredDiscovery.text, {});

    const lines = (parsed.lines || [])
      .filter((l) => l.text && l.text.trim().length > 0)
      .map((l, idx) => ({
        id: `line-${idx}`,
        time: null,
        text: l.text.trim(),
        translationUz: l.translationUz || '',
        explanationUz: l.explanationUz || '',
      }));

    const discoveryPayload = {
      language: parsed.language || 'Aniqlangan',
      lines,
      summaryUz: parsed.summaryUz || '',
      deepMeaningUz: parsed.deepMeaningUz || '',
      backstoryUz: parsed.backstoryUz || '',
      moodTags: Array.isArray(parsed.moodTags) ? parsed.moodTags.slice(0, 6) : [],
      keyMetaphors: Array.isArray(parsed.keyMetaphors) ? parsed.keyMetaphors.slice(0, 8) : [],
      groundingSources: groundingSources.slice(0, 5),
      aiProvider: 'Gemini AI',
    };
    aiAnalysisCache.set(analysisCacheKey, discoveryPayload, 24 * 60 * 60 * 1000);
    res.json(discoveryPayload);
    return;
  } catch {
    // Gracefully fall back to Tier 2 / Tier 3
  }

  // Tier 2: Optional Free Cloud LLM (Groq / OpenRouter)
  try {
    const jsonInstruction = `Faqat haqiqiy JSON qaytaring: {"language": string, "summaryUz": string, "deepMeaningUz": string, "backstoryUz": string, "moodTags": string[], "keyMetaphors": [{"phrase": string, "meaningUz": string}], "lineTranslations": [{"index": number, "translationUz": string, "explanationUz": string}]}.`;
    const tier2Prompt = !needsLyricsDiscovery
      ? `Qo'shiq: "${title}" — "${artist}". Quyidagi noyob qatorlarni o'zbek tiliga tarjima qiling va tahlil bering:\n${uniqueLines
          .map((l, i) => `${i}: ${l}`)
          .join('\n')}`
      : `Qo'shiq: "${title}" — "${artist}" haqida o'zbek tilida chuqur tahlil, tarix va kayfiyat teglarini bering.`;

    const tier2 = await callOptionalFreeOpenAiCompatible(
      `${systemInstruction}\n${jsonInstruction}`,
      tier2Prompt,
      true,
    );

    if (tier2) {
      const parsed = safeJsonParse<{
        language?: string;
        summaryUz?: string;
        deepMeaningUz?: string;
        backstoryUz?: string;
        moodTags?: string[];
        keyMetaphors?: Array<{ phrase: string; meaningUz: string }>;
        lineTranslations?: Array<{
          index: number;
          translationUz: string;
          explanationUz?: string;
        }>;
      }>(tier2.text, {});

      const mapByIdx = new Map<number, { translationUz: string; explanationUz?: string }>();
      for (const item of parsed.lineTranslations || []) {
        mapByIdx.set(item.index, {
          translationUz: item.translationUz || '',
          explanationUz: item.explanationUz || '',
        });
      }

      const mergedLines = existingLines.map((line, idx) => {
        const tr = mapByIdx.get(lineUniqueIndices[idx]);
        return {
          id: `line-${idx}`,
          time: line.time,
          text: line.text,
          translationUz: tr?.translationUz || '',
          explanationUz: tr?.explanationUz || '',
        };
      });

      res.json({
        language: parsed.language || 'Aniqlangan',
        lines: mergedLines,
        summaryUz: parsed.summaryUz || '',
        deepMeaningUz: parsed.deepMeaningUz || '',
        backstoryUz: parsed.backstoryUz || '',
        moodTags: Array.isArray(parsed.moodTags) ? parsed.moodTags.slice(0, 6) : [],
        keyMetaphors: Array.isArray(parsed.keyMetaphors) ? parsed.keyMetaphors.slice(0, 8) : [],
        groundingSources: [],
        aiProvider: tier2.provider,
      });
      return;
    }
  } catch {
    // proceed to Tier 3 zero-key free fallback
  }

  // Tier 3: Zero-Key Always-Available Free Translator (MyMemory) + Wikipedia Factual Grounding
  try {
    const sampleText = uniqueLines.slice(0, 12).join(' ') || `${title} ${artist}`;
    const detectedLang = detectSourceLangForTranslation(sampleText);
    const langNameMap: Record<'uz' | 'ru' | 'tr' | 'en', string> = {
      uz: 'O‘zbekcha',
      ru: 'Ruscha',
      tr: 'Turkcha',
      en: 'Inglizcha',
    };

    const [translatedUnique, songWiki, artistWiki] = await Promise.all([
      uniqueLines.length > 0
        ? translateLinesBatchFree(uniqueLines, detectedLang)
        : Promise.resolve([]),
      lookupWikipediaContext(`${title} ${artist} song`),
      lookupWikipediaContext(`${artist} singer musician`),
    ]);

    const mergedLines = existingLines.map((line, idx) => {
      const tr = translatedUnique[lineUniqueIndices[idx]] || '';
      return {
        id: `line-${idx}`,
        time: line.time,
        text: line.text,
        translationUz: detectedLang === 'uz' ? '' : tr,
        explanationUz: '',
      };
    });

    const sources: GroundingSource[] = [];
    if (songWiki) sources.push({ title: `Wikipedia: ${songWiki.title}`, uri: songWiki.url });
    if (artistWiki && artistWiki.url !== songWiki?.url) {
      sources.push({ title: `Wikipedia: ${artistWiki.title}`, uri: artistWiki.url });
    }

    let summaryUz = '';
    let backstoryUz = '';

    if (songWiki) {
      summaryUz =
        songWiki.lang === 'uz'
          ? songWiki.extract
          : (await translateTextToUzbekFree(
              songWiki.extract.slice(0, 440),
              songWiki.lang === 'ru' ? 'ru' : 'en',
            )) || songWiki.extract;
    }
    if (artistWiki) {
      backstoryUz =
        artistWiki.lang === 'uz'
          ? artistWiki.extract
          : (await translateTextToUzbekFree(
              artistWiki.extract.slice(0, 440),
              artistWiki.lang === 'ru' ? 'ru' : 'en',
            )) || artistWiki.extract;
    }

    if (!summaryUz) {
      summaryUz = `“${title}” — ${artist} ijrosidagi qo‘shiq. ${
        mergedLines.length > 0
          ? 'Qatorbay o‘zbekcha tarjima tayyorlandi; istalgan satr yoki so‘zni bosib batafsil o‘rganishingiz mumkin.'
          : 'Ushbu qo‘shiq haqida qo‘shimcha savollaringizni “AI Savol-Javob” bo‘limida so‘rashingiz mumkin.'
      }`;
    }

    const deepMeaningUz =
      mergedLines.length > 0 && detectedLang !== 'uz'
        ? `Qo‘shiqning asosiy satrlari o‘zbek tiliga tarjima qilindi. Chuqur falsafiy va badiiy tahlil uchun Gemini AI yuqori yuklamadan bo‘shaganda “Qayta tahlil qilish” tugmasini bosishingiz mumkin.`
        : backstoryUz ||
          `“${title}” kompozitsiyasi ${artist} ijodiga mansub bo‘lib, tinglovchilarga kuchli hissiy kayfiyat ulashadi.`;

    res.json({
      language: langNameMap[detectedLang],
      lines: mergedLines,
      summaryUz,
      deepMeaningUz,
      backstoryUz:
        backstoryUz ||
        `${artist} ijrosidagi “${title}”${album ? ` (${album})` : ''} treki Audio Visual katalogida mavjud.`,
      moodTags: ['Lirik', 'Hissiy', 'Zamonaviy'],
      keyMetaphors: [],
      groundingSources: sources,
      aiProvider: 'Tezkor zaxira tarjimon + Wikipedia',
    });
  } catch {
    res.status(503).json({
      error: 'Tarjima xizmatiga vaqtincha ulanib bo‘lmadi. Qayta urinib ko‘ring.',
    });
  }
};

apiRouter.post('/ai/analyze-song', handleAnalyzeSong);
apiRouter.post('/analyze', handleAnalyzeSong);

/**
 * Interactive On-Demand AI Song Q&A & Music Info Search ("AI Savol-Javob")
 */
apiRouter.post('/ai/ask-song', async (req, res) => {
  const question = String(req.body?.question || '').trim();
  const title = String(req.body?.title || '').trim();
  const artist = String(req.body?.artist || '').trim();
  const album = String(req.body?.album || '').trim();
  const lyricsSnippet = String(req.body?.lyricsSnippet || '').trim().slice(0, 2600);

  if (!question) {
    res.status(400).json({ error: 'Iltimos, savolingizni kiriting.' });
    return;
  }

  const askCacheKey = `${artist.toLowerCase()}::${title.toLowerCase()}::${question.toLowerCase()}`;
  const cachedAsk = aiAskCache.get(askCacheKey);
  if (cachedAsk) {
    res.json(cachedAsk);
    return;
  }

  const systemPrompt = `Siz Audio Visual ilovasining aqlli musiqa yordamchisisiz.
Foydalanuvchi qo'shiq ma'nosi, tarjimasi, slenglar, ijrochi tarixi yoki qidirgan ma'lumotlari haqida savol bermoqda.
Javobni faqat aniq, tushunarli va ravon O'ZBEK tilida (lotin yozuvida) bering. Qisqa paragraflar bilan chiroyli tushuntiring.`;

  const userPrompt = `Joriy qo'shiq: "${title}" — Ijrochi: "${artist}"${album ? ` (Albom: "${album}")` : ''}.
${lyricsSnippet ? `\nQo'shiq matnidan parcha:\n${lyricsSnippet}\n` : ''}
Foydalanuvchi savoli: "${question}"

Aniq, faktlarga asoslangan va foydali javob bering.`;

  // Tier 1: Gemini 2.5 Flash (with Search Grounding when available; auto-downgrades cleanly)
  try {
    const response = await generateWithGeminiFallback({
      contents: userPrompt,
      config: {
        systemInstruction: systemPrompt,
        tools: [{ googleSearch: {} }],
      },
    });

    const answer = (response.text || '').trim();
    const sources: GroundingSource[] = [];
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
    if (Array.isArray(chunks)) {
      for (const chunk of chunks) {
        const web = (chunk as { web?: { title?: string; uri?: string } })?.web;
        if (web?.uri) {
          sources.push({ title: web.title || web.uri, uri: web.uri });
        }
      }
    }

    if (answer) {
      const payload = {
        answerUz: answer,
        sources: sources.slice(0, 4),
        providerLabel: sources.length > 0 ? 'Gemini AI + Veb Qidiruv' : 'Gemini AI',
      };
      aiAskCache.set(askCacheKey, payload, 6 * 60 * 60 * 1000);
      res.json(payload);
      return;
    }
  } catch {
    // Gracefully fall back to Tier 2 / Tier 3
  }

  // Tier 2: Optional Free Cloud LLM (Groq / OpenRouter)
  try {
    const tier2 = await callOptionalFreeOpenAiCompatible(systemPrompt, userPrompt, false);
    if (tier2?.text) {
      const payload = {
        answerUz: tier2.text,
        sources: [],
        providerLabel: tier2.provider,
      };
      aiAskCache.set(askCacheKey, payload, 6 * 60 * 60 * 1000);
      res.json(payload);
      return;
    }
  } catch {
    // proceed to Tier 3
  }

  // Tier 3: Zero-Key Factual Lookup (Wikipedia UZ/EN/RU + Lyrics excerpt translation)
  try {
    const qLower = question.toLowerCase();
    const wantsTranslation =
      qLower.includes('tarjima') || qLower.includes('o‘zbekcha') || qLower.includes("o'zbekcha");
    const wantsArtistOnly =
      qLower.includes('ijrochi') || qLower.includes('kim') || qLower.includes('biograf');

    const [songWiki, artistWiki, queryWiki] = await Promise.all([
      lookupWikipediaContext(`${title} ${artist} song`),
      lookupWikipediaContext(`${artist} singer`),
      lookupWikipediaContext(`${question} ${artist} ${title}`),
    ]);

    const parts: string[] = [];
    const sources: GroundingSource[] = [];

    if (wantsTranslation && lyricsSnippet) {
      const sampleLines = lyricsSnippet
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 8);
      const srcLang = detectSourceLangForTranslation(sampleLines.join(' '));
      const translated = await translateLinesBatchFree(sampleLines, srcLang);
      const pairs = sampleLines
        .map((orig, i) => (translated[i] ? `• ${orig}\n  → ${translated[i]}` : `• ${orig}`))
        .join('\n');
      parts.push(`Qo‘shiq matnidan asosiy qatorlar tarjimasi:\n${pairs}`);
    }

    const bestWiki = wantsArtistOnly
      ? artistWiki || songWiki || queryWiki
      : songWiki || queryWiki || artistWiki;

    if (bestWiki) {
      const translatedExtract =
        bestWiki.lang === 'uz'
          ? bestWiki.extract
          : (await translateTextToUzbekFree(
              bestWiki.extract.slice(0, 450),
              bestWiki.lang === 'ru' ? 'ru' : 'en',
            )) || bestWiki.extract;
      parts.push(translatedExtract);
      sources.push({ title: `Wikipedia: ${bestWiki.title}`, uri: bestWiki.url });
    }

    if (parts.length === 0) {
      parts.push(
        `“${title}” (${artist}) bo‘yicha ochiq ma’lumotlar bazasida batafsil maqola topilmadi. Bir necha soniyadan so‘ng savolingizni qayta yuboring yoki boshqacha so‘rov bilan urinib ko‘ring.`,
      );
    }

    const fallbackPayload = {
      answerUz: parts.join('\n\n'),
      sources,
      providerLabel: 'Ochiq bilimlar bazasi + Tarjimon',
    };
    aiAskCache.set(askCacheKey, fallbackPayload, 30 * 60 * 1000);
    res.json(fallbackPayload);
  } catch {
    res.status(503).json({
      error: 'Savolingizga javob topishda vaqtinchalik xatolik yuz berdi. Qayta urinib ko‘ring.',
    });
  }
});

/**
 * Contextual word translation in Uzbek for saving into "Mening lug'atim"
 */
apiRouter.post('/ai/translate-word', async (req, res) => {
  const word = String(req.body?.word || '').trim();
  const lineText = String(req.body?.lineText || '').trim();
  const songTitle = String(req.body?.songTitle || '').trim();
  const artist = String(req.body?.artist || '').trim();

  if (!word) {
    res.status(400).json({ error: 'Tarjima qilish uchun so‘z ko‘rsatilmagan.' });
    return;
  }

  const wordCacheKey = `${word.toLowerCase()}::${lineText.toLowerCase().slice(0, 80)}`;
  const cachedWord = aiWordCache.get(wordCacheKey);
  if (cachedWord) {
    res.json(cachedWord);
    return;
  }

  // Tier 1: Gemini 2.5 Flash strict JSON output
  try {
    const response = await generateWithGeminiFallback({
      contents: `So'z: "${word}"
Qo'shiq qatori: "${lineText}"
Qo'shiq: "${songTitle}" — ${artist}

Ushbu so'zni qo'shiq matni kontekstida o'zbek tiliga tarjima qiling. So'z turkumi, ushbu qatordagi aniq ma'nosi (sleng yoki ko'chma ma'no bo'lsa tushuntiring) va o'zbekcha qisqa misol bering.`,
      config: {
        systemInstruction:
          "Siz tilshunos tarjimonsiz. Barcha javoblar ravon, aniq va qisqa o'zbek tilida (lotin alifbosida) bo'lsin.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            word: { type: Type.STRING },
            translationUz: { type: Type.STRING },
            partOfSpeechUz: { type: Type.STRING },
            contextMeaningUz: { type: Type.STRING },
            exampleUz: { type: Type.STRING },
          },
          required: [
            'word',
            'translationUz',
            'partOfSpeechUz',
            'contextMeaningUz',
            'exampleUz',
          ],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      word,
      translationUz: '',
      partOfSpeechUz: 'So‘z',
      contextMeaningUz: '',
      exampleUz: '',
    });

    if (parsed.translationUz) {
      aiWordCache.set(wordCacheKey, parsed, 24 * 60 * 60 * 1000);
      res.json(parsed);
      return;
    }
  } catch {
    // Gracefully fall back to Tier 3
  }

  // Tier 3: Instant Zero-Key MyMemory Uzbek Translator
  try {
    const srcLang = detectSourceLangForTranslation(lineText || word);
    const [wordTr, lineTr] = await Promise.all([
      translateTextToUzbekFree(word, srcLang),
      lineText ? translateTextToUzbekFree(lineText, srcLang) : Promise.resolve(''),
    ]);

    const fallbackWord = {
      word,
      translationUz: wordTr || word,
      partOfSpeechUz: 'Kontekst so‘zi',
      contextMeaningUz: lineTr
        ? `Ushbu qatorda “${lineTr}” ma’nosida qo‘llanilgan.`
        : `“${word}” so‘zining o‘zbek tilidagi tarjimasi.`,
      exampleUz: lineTr || `“${songTitle}” qo‘shig‘idagi ibora.`,
    };
    aiWordCache.set(wordCacheKey, fallbackWord, 60 * 60 * 1000);
    res.json(fallbackWord);
  } catch {
    res.status(503).json({ error: 'So‘zni tarjima qilib bo‘lmadi. Qayta urinib ko‘ring.' });
  }
});

/**
 * Quiet Optional Supabase Shared Song Cache Proxy
 */
let supabaseSongsCacheAvailable: boolean | null = null;

function getSupabaseServerConfig(): { url: string; anonKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

apiRouter.get('/cache/song', async (req, res) => {
  const cacheKey = String(req.query.key || '').trim();
  const cfg = getSupabaseServerConfig();
  if (!cacheKey || !cfg || supabaseSongsCacheAvailable === false) {
    res.json({ available: false, payload: null });
    return;
  }

  try {
    const endpoint = `${cfg.url}/rest/v1/songs_cache?cache_key=eq.${encodeURIComponent(cacheKey)}&select=payload&limit=1`;
    const upstream = await fetch(endpoint, {
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(2500),
    });

    if (upstream.status === 404 || upstream.status === 401 || upstream.status === 403) {
      supabaseSongsCacheAvailable = false;
      res.json({ available: false, payload: null });
      return;
    }
    if (!upstream.ok) {
      res.json({ available: true, payload: null });
      return;
    }

    supabaseSongsCacheAvailable = true;
    const rows = (await upstream.json()) as Array<{ payload?: unknown }>;
    res.json({ available: true, payload: rows[0]?.payload ?? null });
  } catch {
    res.json({ available: false, payload: null });
  }
});

apiRouter.post('/cache/song', async (req, res) => {
  const analysis = req.body?.analysis as
    | { cacheKey?: string; title?: string; artist?: string }
    | undefined;
  const cfg = getSupabaseServerConfig();
  if (!analysis?.cacheKey || !cfg || supabaseSongsCacheAvailable === false) {
    res.json({ available: false });
    return;
  }

  try {
    const endpoint = `${cfg.url}/rest/v1/songs_cache`;
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        cache_key: analysis.cacheKey,
        title: analysis.title || '',
        artist: analysis.artist || '',
        payload: analysis,
        updated_at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(3000),
    });

    if (upstream.status === 404 || upstream.status === 401 || upstream.status === 403) {
      supabaseSongsCacheAvailable = false;
      res.json({ available: false });
      return;
    }
    supabaseSongsCacheAvailable = true;
    res.json({ available: true });
  } catch {
    res.json({ available: false });
  }
});

// Mount router on BOTH /api and / so Vercel rewrites match regardless of prefix handling
app.use('/api', apiRouter);
app.use('/', apiRouter);

// Global Express JSON error handler so serverless invocations never crash unhandled
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status) || 500
      : 500;
  res.status(status).json({
    error: 'Server so‘rovini qayta ishlashda xatolik yuz berdi.',
  });
});

export default app;
