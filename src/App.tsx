import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  BookOpen,
  Disc3,
  Home,
  Library,
  ListMusic,
  Loader2,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import type {
  AmbientPalette,
  EqPresetId,
  LyricsViewMode,
  NavTab,
  Playlist,
  SongAnalysis,
  Track,
  VocabularyEntry,
} from './types/music';
import { audioEngine, type AudioEngineSnapshot } from './services/audioEngine';
import {
  deleteLocalAudioTrack,
  deletePlaylistById,
  deleteVocabularyEntry,
  getAllLocalAudioTracks,
  getAllPlaylists,
  getAllVocabulary,
  getFavorites,
  getRecentlyPlayed,
  saveFavorites,
  saveLocalAudioTrack,
  savePlaylist,
  saveRecentlyPlayed,
  saveVocabularyEntry,
} from './services/db';
import {
  DEFAULT_COVER_ART,
  fetchDiscoveryCollections,
  type DiscoveryCollections,
} from './services/musicSearch';
import {
  loadFastLyricsOnly,
  requestAiTranslationAndAnalysis,
} from './services/lyricsPipeline';
import { extractAmbientPalette } from './utils/colorExtractor';
import { formatTime, parseAudioFilename } from './utils/lrcParser';
import { buildDeterministicPalette, EQ_PRESETS } from './utils/lyricsSync';
import { chooseNextTrackFromQueue } from './utils/audioSessionHelpers';
import { usePlaybackTime } from './hooks/usePlaybackTime';
import { CoverImage } from './components/CoverImage';
import { HomeView } from './components/HomeView';
import { SearchView } from './components/SearchView';
import { LibraryView } from './components/LibraryView';
import { DictionaryView } from './components/DictionaryView';
import { NowPlayingView } from './components/NowPlayingView';
import { EqualizerModal } from './components/EqualizerModal';
import { LyricCardModal } from './components/LyricCardModal';
import { PlaylistPickerModal } from './components/PlaylistPickerModal';

function readAudioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = new Audio();
    const cleanup = () => URL.revokeObjectURL(url);
    const timer = window.setTimeout(() => {
      cleanup();
      resolve(180);
    }, 3000);
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration) : 180;
      cleanup();
      resolve(dur);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(180);
    };
    el.src = url;
  });
}

function MiniPlayerClock({ artist, duration }: { artist: string; duration: number }) {
  const currentTime = usePlaybackTime();
  return (
    <p className="text-xs text-zinc-400 truncate tabular-nums">
      {artist} · {formatTime(currentTime)} / {formatTime(duration)}
    </p>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);

  // Rich Home Discovery Collections (cached server-side)
  const [collections, setCollections] = useState<DiscoveryCollections>({
    globalHits: [],
    uzbekHits: [],
    russianHits: [],
  });
  const [discoveryLoading, setDiscoveryLoading] = useState(true);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  // Persistent Offline + Unified Library state
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [favorites, setFavorites] = useState<Track[]>([]);
  const [recentTracks, setRecentTracks] = useState<Track[]>([]);
  const [vocabulary, setVocabulary] = useState<VocabularyEntry[]>([]);

  // Slow-changing Player & Queue state (currentTime is isolated in usePlaybackTime for 60 FPS!)
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [isNowPlayingOpen, setIsNowPlayingOpen] = useState(false);
  const [audioSnap, setAudioSnap] = useState<AudioEngineSnapshot>({
    isPlaying: false,
    isLoading: false,
    duration: 0,
    volume: 0.85,
    playbackMode: 'full',
    youtubeVideoId: null,
    eqActive: false,
    eqBypassReason: null,
    error: null,
  });

  // Dynamic ambient mesh color palette
  const [palette, setPalette] = useState<AmbientPalette>(() =>
    buildDeterministicPalette('Audio Visual'),
  );

  // Fast Synced Lyrics + On-Demand AI Analysis state
  const [analysis, setAnalysis] = useState<SongAnalysis | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [lyricsViewMode, setLyricsViewMode] = useState<LyricsViewMode>('original');
  const lyricsAbortRef = useRef<AbortController | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  // Modals (on-demand)
  const [eqOpen, setEqOpen] = useState(false);
  const [eqPreset, setEqPreset] = useState<EqPresetId>('flat');
  const [eqGains, setEqGains] = useState<number[]>([...EQ_PRESETS[0].gains]);
  const [lyricCardOpen, setLyricCardOpen] = useState(false);
  const [playlistPickerTrack, setPlaylistPickerTrack] = useState<Track | null>(null);

  // Toast message (clean Uzbek confirmation)
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  // Hydrate persisted IndexedDB / localStorage data on mount
  useEffect(() => {
    const hydrate = async () => {
      const [storedLocal, storedPlaylists, storedFavs, storedRecent, storedVocab] =
        await Promise.all([
          getAllLocalAudioTracks(),
          getAllPlaylists(),
          getFavorites(),
          getRecentlyPlayed(),
          getAllVocabulary(),
        ]);

      setLocalTracks(
        storedLocal.map((rec) => ({
          id: rec.id,
          title: rec.title,
          artist: rec.artist,
          album: rec.album,
          duration: rec.duration,
          artworkUrl: rec.artworkUrl || DEFAULT_COVER_ART,
          source: 'local',
          isLocal: true,
          localFileKey: rec.id,
          addedAt: rec.addedAt,
        })),
      );
      setPlaylists(storedPlaylists);
      setFavorites(storedFavs);
      setRecentTracks(storedRecent);
      setVocabulary(storedVocab);
    };

    void hydrate();
  }, []);

  // Load rich Home catalog
  const loadDiscovery = useCallback(async () => {
    setDiscoveryLoading(true);
    setDiscoveryError(null);
    try {
      const data = await fetchDiscoveryCollections();
      setCollections(data);
      if (
        data.globalHits.length === 0 &&
        data.uzbekHits.length === 0 &&
        data.russianHits.length === 0
      ) {
        setDiscoveryError(
          'Onlayn katalog hozircha mavjud emas. Oflayn fayllaringizdan foydalanishingiz mumkin.',
        );
      }
    } catch {
      setDiscoveryError('Internet aloqasi mavjud emas yoki server javob bermadi.');
    } finally {
      setDiscoveryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDiscovery();
  }, [loadDiscovery]);

  // Subscribe ONLY to slow player state (never re-renders App on timeupdate!)
  useEffect(() => {
    return audioEngine.subscribe(setAudioSnap);
  }, []);

  // Extract dynamic ambient mesh palette whenever current track changes
  useEffect(() => {
    if (!currentTrack) return;
    let active = true;
    void extractAmbientPalette(
      currentTrack.artworkUrl,
      `${currentTrack.artist}-${currentTrack.title}`,
    ).then((p) => {
      if (active) setPalette(p);
    });
    return () => {
      active = false;
    };
  }, [currentTrack]);

  // FAST PHASE: Load cached/LRCLIB/Lyrics.ovh lyrics immediately with 0 AI wait
  const fetchFastLyricsForTrack = useCallback((track: Track) => {
    if (lyricsAbortRef.current) lyricsAbortRef.current.abort();
    if (aiAbortRef.current) aiAbortRef.current.abort();

    const controller = new AbortController();
    lyricsAbortRef.current = controller;

    setAnalysis(null);
    setAiError(null);
    setAiLoading(false);
    setLyricsLoading(true);

    void loadFastLyricsOnly(track, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        setAnalysis(res);
        // If user already had cached Uzbek translation for this song, show bilingual right away;
        // otherwise start cleanly on Original so song plays instantly!
        if (res?.hasTranslation) {
          setLyricsViewMode('bilingual');
        } else {
          setLyricsViewMode('original');
        }
      })
      .catch((err: Error) => {
        if (controller.signal.aborted || err.name === 'AbortError') return;
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLyricsLoading(false);
        }
      });
  }, []);

  // ON-DEMAND AI PHASE: Called ONLY when the user requests Uzbek translation / deep meaning
  const handleRequestAi = useCallback(
    (force = false) => {
      if (!currentTrack) return;
      if (!force && analysis?.hasTranslation && analysis?.hasDeepAnalysis) return;

      if (aiAbortRef.current) aiAbortRef.current.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;

      setAiLoading(true);
      setAiError(null);

      void requestAiTranslationAndAnalysis(currentTrack, analysis, {
        signal: controller.signal,
      })
        .then((full) => {
          if (controller.signal.aborted) return;
          setAnalysis(full);
          setAiError(null);
          showToast('O‘zbekcha tarjima va tahlil tayyor');
        })
        .catch((err: Error) => {
          if (controller.signal.aborted || err.name === 'AbortError') return;
          setAiError(err.message || 'AI tahlilini yuklab bo‘lmadi');
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setAiLoading(false);
          }
        });
    },
    [currentTrack, analysis, showToast],
  );

  // Play track INSTANTLY (strictly single active audio source via audioEngine)
  const handlePlayTrack = useCallback(
    (track: Track, nextQueue?: Track[], openNowPlaying = true) => {
      setCurrentTrack(track);
      if (nextQueue && nextQueue.length > 0) {
        setQueue(nextQueue);
      } else {
        setQueue((prev) => (prev.some((t) => t.id === track.id) ? prev : [track, ...prev]));
      }
      if (openNowPlaying) {
        setIsNowPlayingOpen(true);
      }

      void audioEngine.loadAndPlay(track, true);
      fetchFastLyricsForTrack(track);

      setRecentTracks((prev) => {
        const updated = [track, ...prev.filter((t) => t.id !== track.id)].slice(0, 30);
        void saveRecentlyPlayed(updated);
        return updated;
      });
    },
    [fetchFastLyricsForTrack],
  );

  // Retry full-length playback for current track if needed
  const handleRetryAudio = useCallback(() => {
    if (currentTrack) {
      void audioEngine.loadAndPlay(currentTrack, true);
    }
  }, [currentTrack]);

  // Queue navigation (Prev / Next / Ended)
  const handleStepQueue = useCallback(
    (direction: 1 | -1) => {
      if (!currentTrack || queue.length === 0) return;
      const idx = queue.findIndex((t) => t.id === currentTrack.id);
      const nextIdx = idx === -1 ? 0 : (idx + direction + queue.length) % queue.length;
      const target = queue[nextIdx];
      if (target) {
        handlePlayTrack(target, queue, isNowPlayingOpen);
      }
    },
    [currentTrack, queue, handlePlayTrack, isNowPlayingOpen],
  );

  // Pre-resolve the next queued track's direct stream URL ahead of time for zero-latency background auto-next
  useEffect(() => {
    const upcoming = chooseNextTrackFromQueue(queue, currentTrack?.id ?? null);
    audioEngine.prefetchNextTrack(upcoming);
  }, [queue, currentTrack?.id]);

  // Sync UI state when audioEngine synchronously auto-advances inside `ended` (no duplicate loadAndPlay)
  const handleAutoAdvancedTrack = useCallback(
    (nextTrack: Track) => {
      setCurrentTrack(nextTrack);
      fetchFastLyricsForTrack(nextTrack);
      setRecentTracks((prev) => {
        const updated = [nextTrack, ...prev.filter((t) => t.id !== nextTrack.id)].slice(0, 30);
        void saveRecentlyPlayed(updated);
        return updated;
      });
    },
    [fetchFastLyricsForTrack],
  );

  useEffect(() => {
    const canAdvance = () => {
      // Never yank the user away from a song while they are reading Uzbek translation,
      // deep meaning analysis, AI Q&A, or waiting for an AI response.
      if (
        isNowPlayingOpen &&
        (aiLoading ||
          lyricsViewMode === 'bilingual' ||
          lyricsViewMode === 'analysis' ||
          lyricsViewMode === 'qa')
      ) {
        return false;
      }
      return true;
    };

    audioEngine.setTrackHandlers({
      onNext: () => handleStepQueue(1),
      onPrev: () => handleStepQueue(-1),
      canAutoAdvance: canAdvance,
      onAutoAdvanced: handleAutoAdvancedTrack,
      onEnded: () => {
        if (!canAdvance()) return;
        handleStepQueue(1);
      },
      onNotice: showToast,
    });
  }, [
    handleStepQueue,
    handleAutoAdvancedTrack,
    isNowPlayingOpen,
    aiLoading,
    lyricsViewMode,
    showToast,
  ]);

  // Local Offline Audio Upload -> IndexedDB
  const handleLocalFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: Track[] = [];

    for (const file of Array.from(files)) {
      const { artist, title } = parseAudioFilename(file.name);
      const duration = await readAudioDuration(file);
      const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      await saveLocalAudioTrack({
        id,
        title,
        artist,
        album: 'Oflayn kutubxona',
        duration,
        artworkUrl: DEFAULT_COVER_ART,
        blob: file,
        mimeType: file.type || 'audio/mpeg',
        addedAt: Date.now(),
      });

      added.push({
        id,
        title,
        artist,
        album: 'Oflayn kutubxona',
        duration,
        artworkUrl: DEFAULT_COVER_ART,
        source: 'local',
        isLocal: true,
        localFileKey: id,
        addedAt: Date.now(),
      });
    }

    if (added.length > 0) {
      setLocalTracks((prev) => [...added, ...prev]);
      showToast(
        added.length === 1
          ? `“${added[0].title}” oflayn kutubxonaga saqlandi`
          : `${added.length} ta audio fayl oflayn kutubxonaga saqlandi`,
      );
      handlePlayTrack(added[0], [...added, ...localTracks], true);
    }
  };

  const favoriteIds = useMemo(() => new Set(favorites.map((t) => t.id)), [favorites]);

  const handleToggleFavorite = useCallback((track: Track) => {
    setFavorites((prev) => {
      const exists = prev.some((t) => t.id === track.id);
      const next = exists ? prev.filter((t) => t.id !== track.id) : [track, ...prev];
      void saveFavorites(next);
      return next;
    });
  }, []);

  const handleCreatePlaylist = useCallback(
    (name: string, initialTrack?: Track) => {
      const pl: Playlist = {
        id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        tracks: initialTrack ? [initialTrack] : [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setPlaylists((prev) => [pl, ...prev]);
      void savePlaylist(pl);
      showToast(`“${name}” pleylisti yaratildi`);
    },
    [showToast],
  );

  const handleRenamePlaylist = useCallback((id: string, newName: string) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== id) return pl;
        const updated = { ...pl, name: newName, updatedAt: Date.now() };
        void savePlaylist(updated);
        return updated;
      }),
    );
  }, []);

  const handleDeletePlaylist = useCallback(
    (id: string) => {
      setPlaylists((prev) => prev.filter((p) => p.id !== id));
      if (selectedPlaylistId === id) setSelectedPlaylistId(null);
      void deletePlaylistById(id);
      showToast('Pleylist o‘chirildi');
    },
    [selectedPlaylistId, showToast],
  );

  const handleToggleTrackInPlaylist = useCallback((playlistId: string, track: Track) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const exists = pl.tracks.some((t) => t.id === track.id);
        const tracks = exists
          ? pl.tracks.filter((t) => t.id !== track.id)
          : [...pl.tracks, track];
        const updated = { ...pl, tracks, updatedAt: Date.now() };
        void savePlaylist(updated);
        return updated;
      }),
    );
  }, []);

  const handleRemoveTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const updated = {
          ...pl,
          tracks: pl.tracks.filter((t) => t.id !== trackId),
          updatedAt: Date.now(),
        };
        void savePlaylist(updated);
        return updated;
      }),
    );
  }, []);

  const handleDeleteLocalTrack = useCallback(
    (id: string) => {
      setLocalTracks((prev) => prev.filter((t) => t.id !== id));
      void deleteLocalAudioTrack(id);
      showToast('Oflayn fayl o‘chirildi');
    },
    [showToast],
  );

  const handleSaveWord = useCallback(
    (entry: VocabularyEntry) => {
      setVocabulary((prev) => {
        if (prev.some((v) => v.word.toLowerCase() === entry.word.toLowerCase())) return prev;
        return [entry, ...prev];
      });
      void saveVocabularyEntry(entry);
      showToast(`“${entry.word}” lug‘atingizga saqlandi`);
    },
    [showToast],
  );

  const handleDeleteWord = useCallback((id: string) => {
    setVocabulary((prev) => prev.filter((v) => v.id !== id));
    void deleteVocabularyEntry(id);
  }, []);

  const handleSelectEqPreset = (presetId: EqPresetId) => {
    setEqPreset(presetId);
    setEqGains(audioEngine.applyEqPreset(presetId));
  };

  const handleChangeEqBand = (bandIndex: number, gainDb: number) => {
    setEqGains(audioEngine.setBandGain(bandIndex, gainDb));
  };

  const handleGoSearch = useCallback(() => setActiveTab('search'), []);
  const handleTriggerUpload = useCallback(() => fileInputRef.current?.click(), []);
  const handleRetryDiscovery = useCallback(() => void loadDiscovery(), [loadDiscovery]);
  const handlePlayFromList = useCallback(
    (t: Track, q: Track[]) => handlePlayTrack(t, q, true),
    [handlePlayTrack],
  );

  const navItems: Array<{ id: NavTab; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Asosiy', icon: Home },
    { id: 'search', label: 'Qidiruv', icon: Search },
    { id: 'library', label: 'Kutubxona', icon: Library },
    { id: 'dictionary', label: 'Lug‘at', icon: BookOpen },
  ];

  return (
    <div className="relative min-h-[100dvh] bg-[#09090B] text-zinc-100 flex flex-col md:flex-row overflow-x-hidden">
      {/* Subtle Dynamic Ambient Mesh Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-70"
        style={{
          background: `radial-gradient(circle at 14% 12%, ${palette.primary} 0%, transparent 48%), radial-gradient(circle at 88% 82%, ${palette.secondary} 0%, transparent 52%), #09090B`,
        }}
      />

      {/* Hidden File Input for Offline Audio Uploads */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.wav,.flac"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleLocalFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* DESKTOP & TABLET COLLAPSIBLE LEFT SIDEBAR */}
      <aside
        className={`hidden md:flex flex-col shrink-0 z-20 h-screen sticky top-0 border-r border-white/[0.08] bg-black/50 backdrop-blur-md transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-[78px]' : 'w-64'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-white/[0.07]">
          <button
            type="button"
            onClick={() => {
              setActiveTab('home');
              setSelectedPlaylistId(null);
            }}
            className="flex items-center gap-2.5 min-w-0 text-left"
          >
            <span className="w-9 h-9 rounded-xl bg-white text-zinc-950 flex items-center justify-center shrink-0">
              <Disc3 className="w-5 h-5" aria-hidden="true" />
            </span>
            {!sidebarCollapsed && (
              <span className="font-display font-bold text-base tracking-tight text-white whitespace-nowrap truncate">
                Audio Visual
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="min-h-[38px] min-w-[38px] rounded-xl text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors shrink-0"
            aria-label={sidebarCollapsed ? 'Yon panelni kengaytirish' : 'Yon panelni yig‘ish'}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav aria-label="Asosiy navigatsiya" className="p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  if (item.id !== 'library') setSelectedPlaylistId(null);
                }}
                className={`w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-zinc-950'
                    : 'text-zinc-300 hover:text-white hover:bg-white/[0.07]'
                } ${sidebarCollapsed ? 'justify-center' : ''}`}
                title={sidebarCollapsed ? item.label : undefined}
              >
                <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                {!sidebarCollapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="px-3 pt-2">
          <button
            type="button"
            onClick={handleTriggerUpload}
            className={`w-full min-h-[42px] px-3 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.10] text-zinc-200 text-xs font-medium flex items-center gap-2.5 transition-colors whitespace-nowrap ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
            aria-label="Oflayn audio fayl yuklash"
          >
            <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
            {!sidebarCollapsed && <span>Oflayn fayl yuklash</span>}
          </button>
        </div>

        {!sidebarCollapsed && (
          <div className="mt-5 px-3 flex-1 overflow-y-auto min-h-0">
            <p className="px-2 text-xs font-medium text-zinc-500 mb-2">Pleylistlar</p>
            {playlists.length === 0 ? (
              <p className="px-2 text-xs text-zinc-600">Hozircha pleylist yo‘q</p>
            ) : (
              <div className="space-y-0.5">
                {playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      setActiveTab('library');
                      setSelectedPlaylistId(pl.id);
                    }}
                    className={`w-full min-h-[38px] px-2.5 rounded-lg flex items-center gap-2.5 text-left text-xs transition-colors ${
                      activeTab === 'library' && selectedPlaylistId === pl.id
                        ? 'bg-white/12 text-white font-medium'
                        : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
                    }`}
                  >
                    <ListMusic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate flex-1">{pl.name}</span>
                    <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                      {pl.tracks.length}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="p-3 border-t border-white/[0.07]">
          <button
            type="button"
            onClick={() => setEqOpen(true)}
            className={`w-full min-h-[42px] px-3 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.08] flex items-center gap-2.5 transition-colors whitespace-nowrap ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
            aria-label="Ekvalayzerni ochish"
          >
            <SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
            {!sidebarCollapsed && <span>Ekvalayzer</span>}
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT SHELL */}
      <div className="relative z-10 flex-1 min-w-0 flex flex-col min-h-[100dvh]">
        <header className="md:hidden safe-top px-4 h-14 flex items-center justify-between border-b border-white/[0.07] bg-[#09090B]/85 backdrop-blur-md sticky top-0 z-20">
          <span className="font-display font-bold text-base tracking-tight text-white flex items-center gap-2 whitespace-nowrap">
            <Disc3 className="w-5 h-5 text-white" aria-hidden="true" />
            <span>Audio Visual</span>
          </span>
          <button
            type="button"
            onClick={() => setEqOpen(true)}
            className="min-h-[44px] min-w-[44px] rounded-xl text-zinc-300 hover:text-white flex items-center justify-center"
            aria-label="Ekvalayzerni ochish"
          >
            <SlidersHorizontal className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        <main
          className={`flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 pt-6 ${
            currentTrack ? 'pb-40 md:pb-28' : 'pb-24 md:pb-10'
          }`}
        >
          {activeTab === 'home' && (
            <HomeView
              collections={collections}
              isLoading={discoveryLoading}
              error={discoveryError}
              recentTracks={recentTracks}
              currentTrackId={currentTrack?.id ?? null}
              favoriteIds={favoriteIds}
              onPlayTrack={handlePlayFromList}
              onToggleFavorite={handleToggleFavorite}
              onOpenPlaylistPicker={setPlaylistPickerTrack}
              onRetryDiscovery={handleRetryDiscovery}
              onGoSearch={handleGoSearch}
              onTriggerUpload={handleTriggerUpload}
            />
          )}

          {activeTab === 'search' && (
            <SearchView
              currentTrackId={currentTrack?.id ?? null}
              favoriteIds={favoriteIds}
              onPlayTrack={handlePlayFromList}
              onToggleFavorite={handleToggleFavorite}
              onOpenPlaylistPicker={setPlaylistPickerTrack}
            />
          )}

          {activeTab === 'library' && (
            <LibraryView
              playlists={playlists}
              localTracks={localTracks}
              favorites={favorites}
              recentTracks={recentTracks}
              currentTrackId={currentTrack?.id ?? null}
              onPlayTrack={handlePlayFromList}
              onCreatePlaylist={(name) => handleCreatePlaylist(name)}
              onRenamePlaylist={handleRenamePlaylist}
              onDeletePlaylist={handleDeletePlaylist}
              onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
              onDeleteLocalTrack={handleDeleteLocalTrack}
              onToggleFavorite={handleToggleFavorite}
              onTriggerUpload={handleTriggerUpload}
              selectedPlaylistId={selectedPlaylistId}
              onSelectPlaylistId={setSelectedPlaylistId}
            />
          )}

          {activeTab === 'dictionary' && (
            <DictionaryView entries={vocabulary} onDeleteEntry={handleDeleteWord} />
          )}
        </main>

        {/* FLOATING GLASS MINI-PLAYER */}
        {currentTrack && !isNowPlayingOpen && (
          <div
            className={`fixed left-3 right-3 bottom-[68px] md:bottom-4 md:right-6 z-30 transition-[left] duration-200 ${
              sidebarCollapsed ? 'md:left-[94px]' : 'md:left-[272px]'
            }`}
          >
            <div className="glass-elevated rounded-2xl px-3 py-2 sm:px-4 sm:py-2.5 shadow-2xl flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setIsNowPlayingOpen(true)}
                className="flex-1 min-w-0 flex items-center gap-3 text-left"
                aria-label="To‘liq ijro oynasi va sinxron matnlarni ochish"
              >
                <CoverImage
                  src={currentTrack.artworkUrl}
                  alt={currentTrack.title}
                  className="w-11 h-11 rounded-xl shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">
                    {currentTrack.title}
                  </p>
                  <MiniPlayerClock
                    artist={currentTrack.artist}
                    duration={audioSnap.duration || currentTrack.duration}
                  />
                </div>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStepQueue(-1)}
                  className="hidden sm:flex min-h-[40px] min-w-[40px] rounded-full text-zinc-300 hover:text-white hover:bg-white/10 items-center justify-center"
                  aria-label="Oldingi qo‘shiq"
                >
                  <SkipBack className="w-4 h-4 fill-current" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void audioEngine.togglePlay()}
                  className="min-h-[44px] min-w-[44px] rounded-full bg-white text-zinc-950 flex items-center justify-center hover:bg-zinc-200 transition-colors"
                  aria-label={audioSnap.isPlaying ? 'Pauza' : 'Ijro etish'}
                >
                  {audioSnap.isLoading ? (
                    <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                  ) : audioSnap.isPlaying ? (
                    <Pause className="w-5 h-5 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="w-5 h-5 fill-current ml-0.5" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleStepQueue(1)}
                  className="hidden sm:flex min-h-[40px] min-w-[40px] rounded-full text-zinc-300 hover:text-white hover:bg-white/10 items-center justify-center"
                  aria-label="Keyingi qo‘shiq"
                >
                  <SkipForward className="w-4 h-4 fill-current" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsNowPlayingOpen(true)}
                  className="min-h-[44px] min-w-[44px] rounded-full text-zinc-300 hover:text-white hover:bg-white/10 flex items-center justify-center"
                  aria-label="Matn va pleyerni kengaytirish"
                >
                  <Maximize2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MOBILE BOTTOM NAVIGATION BAR (<768px) */}
        <nav
          aria-label="Mobil navigatsiya"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#09090B]/92 backdrop-blur-md border-t border-white/[0.09] safe-bottom"
        >
          <div className="grid grid-cols-4 h-14 items-center">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    if (item.id !== 'library') setSelectedPlaylistId(null);
                  }}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    active ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  <Icon className="w-5 h-5" aria-hidden="true" />
                  <span className="text-[11px] font-medium leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* FULL SPLIT-VIEW / MOBILE SHEET NOW PLAYING */}
      <AnimatePresence>
        {isNowPlayingOpen && currentTrack && (
          <NowPlayingView
            track={currentTrack}
            isPlaying={audioSnap.isPlaying}
            isAudioLoading={audioSnap.isLoading}
            duration={audioSnap.duration}
            volume={audioSnap.volume}
            playbackMode={audioSnap.playbackMode}
            audioError={audioSnap.error}
            isFavorite={favoriteIds.has(currentTrack.id)}
            palette={palette}
            analysis={analysis}
            isLyricsLoading={lyricsLoading}
            isAiLoading={aiLoading}
            aiError={aiError}
            lyricsViewMode={lyricsViewMode}
            onChangeLyricsViewMode={setLyricsViewMode}
            onRequestAi={handleRequestAi}
            onRetryAudio={handleRetryAudio}
            onTogglePlay={() => void audioEngine.togglePlay()}
            onSeek={(t) => audioEngine.seek(t)}
            onPrev={() => handleStepQueue(-1)}
            onNext={() => handleStepQueue(1)}
            onChangeVolume={(v) => audioEngine.setVolume(v)}
            onToggleFavorite={handleToggleFavorite}
            onOpenPlaylistPicker={setPlaylistPickerTrack}
            onOpenEqualizer={() => setEqOpen(true)}
            onOpenLyricCard={() => setLyricCardOpen(true)}
            onClose={() => setIsNowPlayingOpen(false)}
            vocabulary={vocabulary}
            onSaveWord={handleSaveWord}
          />
        )}
      </AnimatePresence>

      {/* ON-DEMAND 10-PRESET EQUALIZER MODAL */}
      <EqualizerModal
        open={eqOpen}
        onClose={() => setEqOpen(false)}
        presetId={eqPreset}
        gains={eqGains}
        eqActive={audioSnap.eqActive}
        eqBypassReason={audioSnap.eqBypassReason}
        onSelectPreset={handleSelectEqPreset}
        onChangeBand={handleChangeEqBand}
      />

      {/* 9:16 LYRIC CARD GENERATOR MODAL */}
      <LyricCardModal
        open={lyricCardOpen}
        onClose={() => setLyricCardOpen(false)}
        track={currentTrack}
        lines={analysis?.lines ?? []}
        palette={palette}
      />

      {/* PLAYLIST PICKER MODAL */}
      <PlaylistPickerModal
        open={Boolean(playlistPickerTrack)}
        onClose={() => setPlaylistPickerTrack(null)}
        track={playlistPickerTrack}
        playlists={playlists}
        onToggleTrackInPlaylist={handleToggleTrackInPlaylist}
        onCreatePlaylist={handleCreatePlaylist}
      />

      {/* CLEAN UZBEK TOAST NOTIFICATION */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 right-4 md:top-4 z-50 glass-elevated px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium text-white shadow-xl max-w-[calc(100vw-2rem)]"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
