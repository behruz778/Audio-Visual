export type TrackSource = 'itunes' | 'deezer' | 'youtube' | 'local' | 'lyrics-only';

export type PlaybackEngineMode = 'full' | 'local';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds
  artworkUrl: string;
  audioUrl?: string; // fast stream preview URL or runtime object URL for local blobs
  youtubeVideoId?: string; // full-length YouTube video ID
  source: TrackSource;
  releaseYear?: string;
  genre?: string;
  isLocal?: boolean;
  localFileKey?: string;
  addedAt?: number;
}

export interface LyricLine {
  id: string;
  time: number | null; // null if unsynced
  text: string;
  translationUz?: string;
  explanationUz?: string;
}

export interface SongMetaphor {
  phrase: string;
  meaningUz: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface SongAnalysis {
  cacheKey: string;
  title: string;
  artist: string;
  lyricsSource: 'lrclib' | 'lyrics.ovh' | 'gemini';
  isSynced: boolean;
  language: string;
  lines: LyricLine[];
  summaryUz: string;
  deepMeaningUz: string;
  backstoryUz: string;
  moodTags: string[];
  keyMetaphors: SongMetaphor[];
  groundingSources?: GroundingSource[];
  aiProvider?: string;
  hasTranslation?: boolean;
  hasDeepAnalysis?: boolean;
  updatedAt: number;
}

export interface SongQaMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: GroundingSource[];
  providerLabel?: string;
  createdAt: number;
}

export interface WordTranslation {
  word: string;
  translationUz: string;
  partOfSpeechUz: string;
  contextMeaningUz: string;
  exampleUz: string;
}

export interface VocabularyEntry extends WordTranslation {
  id: string;
  songTitle: string;
  artist: string;
  lineText: string;
  savedAt: number;
}

export interface Playlist {
  id: string;
  name: string;
  tracks: Track[];
  createdAt: number;
  updatedAt: number;
}

export type LyricsViewMode = 'original' | 'bilingual' | 'analysis' | 'qa';

export type NavTab = 'home' | 'search' | 'library' | 'dictionary';

export type EqPresetId =
  | 'flat'
  | 'bass-boost'
  | 'vocal'
  | 'pop'
  | 'rock'
  | 'hip-hop'
  | 'jazz'
  | 'hall'
  | 'club'
  | 'classical';

export interface EqPreset {
  id: EqPresetId;
  labelUz: string;
  gains: number[]; // 10 bands: 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k
}

export interface AmbientPalette {
  primary: string;
  secondary: string;
  accent: string;
}
