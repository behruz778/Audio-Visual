/**
 * Pure server-side helpers for YouTube metadata parsing, TTL caching,
 * language detection, HTML entity decoding, and lyric line deduplication.
 */

export interface YouTubeSearchItem {
  videoId: string;
  title: string;
  artist: string;
  duration: number;
  artworkUrl: string;
}

export class TtlCache<T> {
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

export function parseClockDuration(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export function cleanYouTubeTitle(rawTitle: string, channelName: string): {
  artist: string;
  title: string;
} {
  let clean = rawTitle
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
    return {
      artist: dashMatch[1].trim(),
      title: dashMatch[2].trim(),
    };
  }

  return {
    artist: cleanChannel || 'YouTube Audio',
    title: clean || rawTitle.trim(),
  };
}

export function extractYouTubeItemsFromHtml(html: string, limit = 12): YouTubeSearchItem[] {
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
      // Skip livestreams (0s), shorts (<45s), and 1-hour+ full album mixes (>720s)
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

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, '');
}

export function detectSourceLangForTranslation(text: string): 'uz' | 'ru' | 'tr' | 'en' {
  const sample = text.slice(0, 600);
  const cyrillicMatches = sample.match(/[а-яА-ЯёЁ]/g) || [];
  if (cyrillicMatches.length > 8) return 'ru';

  const uzMarkers = /\b(men|sen|uchun|bilan|yuragim|sevgi|hayot|yolg['‘’]iz|ko['‘’]z|qalb|bo['‘’]lsa|yo['‘’]q|kerak|dunyoda|o['‘’]zbek)\b/i;
  if (uzMarkers.test(sample) || /[oOgG][‘'ʻ]/.test(sample)) return 'uz';

  const trMarkers = /[ğĞşŞıİçÇöÖüÜ]/g;
  if ((sample.match(trMarkers) || []).length >= 3) return 'tr';

  return 'en';
}

export function deduplicateLines(lines: Array<{ time: number | null; text: string }>): {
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

export function scoreTrackRelevance(
  track: { title?: unknown; artist?: unknown; audioUrl?: unknown; youtubeVideoId?: unknown; artworkUrl?: unknown },
  query: string,
  originalOrderIndex: number,
): number {
  const qLower = query.toLowerCase().trim();
  const title = String(track.title || '').toLowerCase().trim();
  const artist = String(track.artist || '').toLowerCase().trim();
  const combined = `${artist} ${title}`;
  const tokens = qLower.split(/\s+/).filter((t) => t.length >= 2);

  let score = 0;

  // Preserve native iTunes/Deezer/YouTube popularity ranking slightly
  score += Math.max(0, 24 - originalOrderIndex);

  if (track.audioUrl) score += 18;
  if (track.youtubeVideoId) score += 10;
  if (track.artworkUrl && !String(track.artworkUrl).includes('default_album')) score += 10;

  // Exact artist match (e.g. searching "Konsta" -> artist "Konsta" beats a random song titled "Konsta")
  if (artist === qLower) score += 65;
  else if (artist.includes(qLower)) score += 28;

  // Exact title match (when title isn't stuffing the whole query including artist)
  if (title === qLower && tokens.length <= 3) score += 48;
  else if (title.startsWith(qLower)) score += 26;

  // Multi-word query (e.g. "Blinding Lights The Weeknd"): huge boost when BOTH artist and title match distinct tokens!
  if (tokens.length >= 2) {
    const allMatched = tokens.every((tok) => combined.includes(tok));
    const artistMatched = tokens.some((tok) => artist.includes(tok));
    const titleMatched = tokens.some((tok) => title.includes(tok));
    if (allMatched && artistMatched && titleMatched) {
      score += 85;
    } else if (allMatched) {
      score += 30;
    }
    // Penalize bootlegs that cram the entire artist+title query into track title while artist is unrelated
    if (title.includes(qLower) && !artistMatched) {
      score -= 55;
    }
  }

  // Penalize low-quality covers / karaoke / tributes / lullabies unless explicitly searched
  const junkWords = ['karaoke', 'tribute', 'lullaby', 'ringtone', '8-bit', 'music box', 'piano version'];
  for (const w of junkWords) {
    if (title.includes(w) && !qLower.includes(w)) {
      score -= 35;
    }
  }

  return score;
}

/**
 * Deduplicates merged multi-source track lists by BOTH exact track `id`
 * (preventing duplicate React keys when regional iTunes storefronts return the same trackId
 * with localized names) AND normalized `artist::title` (merging YouTube videoId onto iTunes tracks).
 */
export function dedupeTrackList(
  tracks: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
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

export interface FullAudioCandidate {
  title: string;
  artist: string;
  duration: number;
  streamUrl: string;
}

function normalizeMatchTokens(raw: string): string[] {
  return decodeHtmlEntities(raw)
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9а-яёўқғҳ\s]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['feat', 'ft', 'the', 'and', 'with', 'official', 'audio'].includes(w));
}

/**
 * Picks the best full-length studio audio stream candidate only when BOTH title and artist
 * meaningfully match the requested track (prevents mismatched artists like Konsta -> Guy Voitier).
 */
export function pickBestFullAudioMatch(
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

    // Skip obvious karaoke/nightcore/8-bit/tribute unless requested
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


