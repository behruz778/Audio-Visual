import type { Playlist, SongAnalysis, Track, VocabularyEntry } from '../types/music';

const DB_NAME = 'audio_visual_db_v1';
const DB_VERSION = 1;

const STORES = {
  SONGS_CACHE: 'songs_cache',
  LOCAL_TRACKS: 'local_tracks',
  PLAYLISTS: 'playlists',
  VOCABULARY: 'vocabulary',
  KV: 'kv_store',
} as const;

export interface StoredLocalTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  artworkUrl: string;
  blob: Blob;
  mimeType: string;
  addedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORES.SONGS_CACHE)) {
          db.createObjectStore(STORES.SONGS_CACHE, { keyPath: 'cacheKey' });
        }
        if (!db.objectStoreNames.contains(STORES.LOCAL_TRACKS)) {
          db.createObjectStore(STORES.LOCAL_TRACKS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.PLAYLISTS)) {
          db.createObjectStore(STORES.PLAYLISTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.VOCABULARY)) {
          db.createObjectStore(STORES.VOCABULARY, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.KV)) {
          db.createObjectStore(STORES.KV, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  try {
    const db = await openDb();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).put(value);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Graceful fallback handled by callers / localStorage
  }
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore
  }
}

// Songs cache (offline synced lyrics & Uzbek AI analysis)
export async function getCachedSongAnalysis(cacheKey: string): Promise<SongAnalysis | null> {
  const fromIdb = await idbGet<SongAnalysis>(STORES.SONGS_CACHE, cacheKey);
  if (fromIdb) return fromIdb;
  try {
    const raw = localStorage.getItem(`av_song_${cacheKey}`);
    return raw ? (JSON.parse(raw) as SongAnalysis) : null;
  } catch {
    return null;
  }
}

export async function saveCachedSongAnalysis(analysis: SongAnalysis): Promise<void> {
  await idbPut(STORES.SONGS_CACHE, analysis);
  try {
    localStorage.setItem(`av_song_${analysis.cacheKey}`, JSON.stringify(analysis));
  } catch {
    // Quota exceeded on localStorage is fine since IndexedDB stores it
  }
}

export async function getAllCachedSongs(): Promise<SongAnalysis[]> {
  return idbGetAll<SongAnalysis>(STORES.SONGS_CACHE);
}

// Local offline audio files (Blobs stored permanently in IndexedDB)
export async function saveLocalAudioTrack(record: StoredLocalTrack): Promise<void> {
  await idbPut(STORES.LOCAL_TRACKS, record);
}

export async function getAllLocalAudioTracks(): Promise<StoredLocalTrack[]> {
  const items = await idbGetAll<StoredLocalTrack>(STORES.LOCAL_TRACKS);
  return items.sort((a, b) => b.addedAt - a.addedAt);
}

export async function getLocalAudioBlob(id: string): Promise<Blob | null> {
  const record = await idbGet<StoredLocalTrack>(STORES.LOCAL_TRACKS, id);
  return record?.blob ?? null;
}

export async function deleteLocalAudioTrack(id: string): Promise<void> {
  await idbDelete(STORES.LOCAL_TRACKS, id);
}

// Playlists
export async function getAllPlaylists(): Promise<Playlist[]> {
  const fromIdb = await idbGetAll<Playlist>(STORES.PLAYLISTS);
  if (fromIdb.length > 0) {
    return fromIdb.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  try {
    const raw = localStorage.getItem('av_playlists');
    return raw ? (JSON.parse(raw) as Playlist[]) : [];
  } catch {
    return [];
  }
}

export async function savePlaylist(playlist: Playlist): Promise<void> {
  await idbPut(STORES.PLAYLISTS, playlist);
  try {
    const all = await getAllPlaylists();
    const merged = [playlist, ...all.filter((p) => p.id !== playlist.id)];
    localStorage.setItem('av_playlists', JSON.stringify(merged));
  } catch {
    // ignore
  }
}

export async function deletePlaylistById(id: string): Promise<void> {
  await idbDelete(STORES.PLAYLISTS, id);
  try {
    const raw = localStorage.getItem('av_playlists');
    if (raw) {
      const parsed = JSON.parse(raw) as Playlist[];
      localStorage.setItem(
        'av_playlists',
        JSON.stringify(parsed.filter((p) => p.id !== id)),
      );
    }
  } catch {
    // ignore
  }
}

// Vocabulary ("Mening lug'atim")
export async function getAllVocabulary(): Promise<VocabularyEntry[]> {
  const fromIdb = await idbGetAll<VocabularyEntry>(STORES.VOCABULARY);
  if (fromIdb.length > 0) {
    return fromIdb.sort((a, b) => b.savedAt - a.savedAt);
  }
  try {
    const raw = localStorage.getItem('av_vocabulary');
    return raw ? (JSON.parse(raw) as VocabularyEntry[]) : [];
  } catch {
    return [];
  }
}

export async function saveVocabularyEntry(entry: VocabularyEntry): Promise<void> {
  await idbPut(STORES.VOCABULARY, entry);
  try {
    const all = await getAllVocabulary();
    const merged = [entry, ...all.filter((v) => v.id !== entry.id)];
    localStorage.setItem('av_vocabulary', JSON.stringify(merged));
  } catch {
    // ignore
  }
}

export async function deleteVocabularyEntry(id: string): Promise<void> {
  await idbDelete(STORES.VOCABULARY, id);
  try {
    const raw = localStorage.getItem('av_vocabulary');
    if (raw) {
      const parsed = JSON.parse(raw) as VocabularyEntry[];
      localStorage.setItem(
        'av_vocabulary',
        JSON.stringify(parsed.filter((v) => v.id !== id)),
      );
    }
  } catch {
    // ignore
  }
}

// Favorites & Recently Played
export async function getFavorites(): Promise<Track[]> {
  const rec = await idbGet<{ key: string; value: Track[] }>(STORES.KV, 'favorites');
  if (rec?.value) return rec.value;
  try {
    const raw = localStorage.getItem('av_favorites');
    return raw ? (JSON.parse(raw) as Track[]) : [];
  } catch {
    return [];
  }
}

export async function saveFavorites(tracks: Track[]): Promise<void> {
  await idbPut(STORES.KV, { key: 'favorites', value: tracks });
  try {
    localStorage.setItem('av_favorites', JSON.stringify(tracks));
  } catch {
    // ignore
  }
}

export async function getRecentlyPlayed(): Promise<Track[]> {
  const rec = await idbGet<{ key: string; value: Track[] }>(STORES.KV, 'recent');
  if (rec?.value) return rec.value;
  try {
    const raw = localStorage.getItem('av_recent');
    return raw ? (JSON.parse(raw) as Track[]) : [];
  } catch {
    return [];
  }
}

export async function saveRecentlyPlayed(tracks: Track[]): Promise<void> {
  const trimmed = tracks.slice(0, 30);
  await idbPut(STORES.KV, { key: 'recent', value: trimmed });
  try {
    localStorage.setItem('av_recent', JSON.stringify(trimmed));
  } catch {
    // ignore
  }
}
