import type { Track } from '../types/music';
import { pickBestFullAudioMatch, type FullAudioCandidate } from '../utils/serverHelpers';

export const DEFAULT_COVER_ART = '/src/assets/images/default_album_vinyl_1797328530093.jpg';
export const HERO_STUDIO_ART = '/src/assets/images/hero_studio_ambient_1797328531508.jpg';
export const OFFLINE_BACKDROP_ART = '/src/assets/images/offline_library_backdrop_1797328530949.jpg';

const clientSearchCache = new Map<string, Track[]>();

function dedupeTracksById(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const unique: Track[] = [];
  for (const track of tracks) {
    if (!track.id || seen.has(track.id)) continue;
    seen.add(track.id);
    unique.push(track);
  }
  return unique;
}

/**
 * Fast Multi-Source Universal Search (iTunes US/UZ/RU + YouTube full tracks via cached server proxy)
 */
export async function searchUniversalTracks(query: string, signal?: AbortSignal): Promise<Track[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const cacheKey = trimmed.toLowerCase();
  const cached = clientSearchCache.get(cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
      signal,
    });
    if (res.ok) {
      const data = (await res.json()) as { tracks?: Track[] };
      if (Array.isArray(data.tracks) && data.tracks.length > 0) {
        const normalized = dedupeTracksById(
          data.tracks.map((t) => ({
            ...t,
            artworkUrl: t.artworkUrl || DEFAULT_COVER_ART,
          })),
        );
        clientSearchCache.set(cacheKey, normalized);
        return normalized;
      }
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }

  // Direct CORS-open iTunes fallback
  const directUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(trimmed)}&media=music&entity=song&limit=20`;
  const directRes = await fetch(directUrl, { signal });
  if (!directRes.ok) {
    throw new Error('Qidiruv natijalarini yuklab bo‘lmadi');
  }
  const json = (await directRes.json()) as { results?: Array<Record<string, unknown>> };
  const tracks = dedupeTracksById(
    (json.results ?? [])
      .filter((item) => item.trackName && item.artistName && item.previewUrl)
      .map((item) => ({
        id: `itunes-${String(item.trackId)}`,
        title: String(item.trackName),
        artist: String(item.artistName),
        album: String(item.collectionName || 'Singl'),
        duration: item.trackTimeMillis ? Math.round(Number(item.trackTimeMillis) / 1000) : 30,
        artworkUrl: item.artworkUrl100
          ? String(item.artworkUrl100).replace('100x100bb', '600x600bb')
          : DEFAULT_COVER_ART,
        audioUrl: String(item.previewUrl),
        source: 'itunes' as const,
        releaseYear: item.releaseDate ? String(item.releaseDate).slice(0, 4) : undefined,
        genre: item.primaryGenreName ? String(item.primaryGenreName) : undefined,
      })),
  );

  if (tracks.length > 0) {
    clientSearchCache.set(cacheKey, tracks);
  }
  return tracks;
}

export interface ResolvedFullTrack {
  fullAudioUrl: string | null;
  videoId: string | null;
  duration: number;
  candidates: Array<{ videoId: string; duration: number }>;
}

export async function resolveFullAudioForTrack(
  artist: string,
  title: string,
): Promise<ResolvedFullTrack | null> {
  try {
    const params = new URLSearchParams({ artist, title });
    const res = await fetch(`/api/audio/full?${params.toString()}`);
    if (res.ok) {
      const data = (await res.json()) as {
        fullAudioUrl?: string | null;
        youtubeVideoId?: string | null;
        duration?: number;
        candidates?: Array<{ videoId: string; duration: number }>;
      };
      const candidates = Array.isArray(data.candidates) ? data.candidates : [];
      if (data.fullAudioUrl || data.youtubeVideoId || candidates.length > 0) {
        return {
          fullAudioUrl: data.fullAudioUrl || null,
          videoId: data.youtubeVideoId || candidates[0]?.videoId || null,
          duration: Number(data.duration || 0),
          candidates,
        };
      }
    }
  } catch {
    // Fall through to direct CORS-open full-length studio stream lookup
  }

  // Secondary direct CORS-open 320kbps full-length studio MP4 lookup
  try {
    const cleanTitle = title.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
    const query = `${artist} ${cleanTitle}`.trim();
    const directRes = await fetch(
      `https://jiosaavn-api-privatecvc2.vercel.app/search/songs?query=${encodeURIComponent(query)}&limit=8`,
    );
    if (directRes.ok) {
      const payload = (await directRes.json()) as {
        data?: {
          results?: Array<{
            name?: string;
            primaryArtists?: string;
            duration?: string | number;
            downloadUrl?: Array<{ quality?: string; link?: string }>;
          }>;
        };
      };
      const items = payload.data?.results || [];
      const candidates: FullAudioCandidate[] = [];
      for (const item of items) {
        const links = Array.isArray(item.downloadUrl) ? item.downloadUrl : [];
        const bestLink =
          links.find((l) => l.quality === '320kbps')?.link ||
          links.find((l) => l.quality === '160kbps')?.link ||
          links[links.length - 1]?.link ||
          '';
        if (!bestLink) continue;
        candidates.push({
          title: String(item.name || ''),
          artist: String(item.primaryArtists || ''),
          duration: Number(item.duration || 0),
          streamUrl: bestLink,
        });
      }
      const match = pickBestFullAudioMatch(candidates, artist, title);
      if (match) {
        return {
          fullAudioUrl: match.streamUrl,
          videoId: null,
          duration: match.duration,
          candidates: [],
        };
      }
    }
  } catch {
    // Ignore direct lookup failure
  }

  return null;
}

export async function resolveYouTubeForTrack(
  artist: string,
  title: string,
): Promise<ResolvedFullTrack | null> {
  return resolveFullAudioForTrack(artist, title);
}

export interface DiscoveryCollections {
  globalHits: Track[];
  uzbekHits: Track[];
  russianHits: Track[];
}

/**
 * Fetches rich, cached Global, Uzbek, and Russian/CIS playable catalogs from /api/catalog/home
 */
export async function fetchDiscoveryCollections(): Promise<DiscoveryCollections> {
  try {
    const res = await fetch('/api/catalog/home');
    if (res.ok) {
      const data = (await res.json()) as DiscoveryCollections;
      const fixArt = (list: Track[] = []) =>
        dedupeTracksById(list.map((t) => ({ ...t, artworkUrl: t.artworkUrl || DEFAULT_COVER_ART })));
      return {
        globalHits: fixArt(data.globalHits),
        uzbekHits: fixArt(data.uzbekHits),
        russianHits: fixArt(data.russianHits),
      };
    }
  } catch {
    // fallback below
  }

  const [globalRes, uzbekRes, russianRes] = await Promise.allSettled([
    searchUniversalTracks('The Weeknd'),
    searchUniversalTracks('Sevara Nazarkhan'),
    searchUniversalTracks('Miyagi'),
  ]);

  const pick = (res: PromiseSettledResult<Track[]>, limit: number) =>
    res.status === 'fulfilled' ? res.value.slice(0, limit) : [];

  return {
    globalHits: pick(globalRes, 10),
    uzbekHits: pick(uzbekRes, 10),
    russianHits: pick(russianRes, 10),
  };
}
