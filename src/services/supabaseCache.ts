import type { SongAnalysis } from '../types/music';

/**
 * Optional Supabase PostgreSQL shared cache adapter routed quietly through our Express server
 * so browsers NEVER log red 404 console errors if the optional `songs_cache` table is absent.
 */
export function isSupabaseEnabled(): boolean {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
  return Boolean(url && anonKey);
}

let cloudCacheDisabled = false;

export async function fetchSongFromSupabase(cacheKey: string): Promise<SongAnalysis | null> {
  if (cloudCacheDisabled || !isSupabaseEnabled()) return null;

  try {
    const res = await fetch(`/api/cache/song?key=${encodeURIComponent(cacheKey)}`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { available?: boolean; payload?: SongAnalysis | null };
    if (data.available === false) {
      cloudCacheDisabled = true;
      return null;
    }
    return data.payload ?? null;
  } catch {
    return null;
  }
}

export async function upsertSongToSupabase(analysis: SongAnalysis): Promise<void> {
  if (cloudCacheDisabled || !isSupabaseEnabled()) return;

  try {
    const res = await fetch('/api/cache/song', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ analysis }),
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      const data = (await res.json()) as { available?: boolean };
      if (data.available === false) {
        cloudCacheDisabled = true;
      }
    }
  } catch {
    // Graceful no-op; IndexedDB already persisted the analysis locally
  }
}
