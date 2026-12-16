import { useState } from 'react';
import {
  Check,
  ChevronLeft,
  HardDrive,
  Heart,
  ListMusic,
  Pencil,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Playlist, Track } from '../types/music';
import { OFFLINE_BACKDROP_ART } from '../services/musicSearch';
import { formatTime } from '../utils/lrcParser';
import { CoverImage } from './CoverImage';

interface LibraryViewProps {
  playlists: Playlist[];
  localTracks: Track[];
  favorites: Track[];
  recentTracks: Track[];
  currentTrackId: string | null;
  onPlayTrack: (track: Track, queue: Track[]) => void;
  onCreatePlaylist: (name: string) => void;
  onRenamePlaylist: (id: string, newName: string) => void;
  onDeletePlaylist: (id: string) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  onDeleteLocalTrack: (id: string) => void;
  onToggleFavorite: (track: Track) => void;
  onTriggerUpload: () => void;
  selectedPlaylistId: string | null;
  onSelectPlaylistId: (id: string | null) => void;
}

type LibraryTab = 'playlists' | 'offline' | 'favorites' | 'recent';

export function LibraryView({
  playlists,
  localTracks,
  favorites,
  recentTracks,
  currentTrackId,
  onPlayTrack,
  onCreatePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onRemoveTrackFromPlaylist,
  onDeleteLocalTrack,
  onToggleFavorite,
  onTriggerUpload,
  selectedPlaylistId,
  onSelectPlaylistId,
}: LibraryViewProps) {
  const [activeTab, setActiveTab] = useState<LibraryTab>('playlists');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [formError, setFormError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const activePlaylist = selectedPlaylistId
    ? playlists.find((p) => p.id === selectedPlaylistId) ?? null
    : null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) {
      setFormError('Iltimos, pleylist nomini kiriting.');
      return;
    }
    onCreatePlaylist(trimmed);
    setNewPlaylistName('');
    setFormError('');
  };

  const handleSaveRename = (id: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    onRenamePlaylist(id, trimmed);
    setEditingId(null);
    setEditingName('');
  };

  const tabs: Array<{ id: LibraryTab; label: string; count: number }> = [
    { id: 'playlists', label: 'Pleylistlar', count: playlists.length },
    { id: 'offline', label: 'Oflayn fayllar', count: localTracks.length },
    { id: 'favorites', label: 'Sevimlilar', count: favorites.length },
    { id: 'recent', label: 'Yaqinda', count: recentTracks.length },
  ];

  // Playlist Detail Sub-View
  if (activePlaylist) {
    return (
      <div className="space-y-6 pb-8">
        <button
          type="button"
          onClick={() => onSelectPlaylistId(null)}
          className="min-h-[44px] px-3 -ml-3 rounded-xl text-sm text-zinc-300 hover:text-white hover:bg-white/10 inline-flex items-center gap-1.5 transition-colors"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          <span>Kutubxonaga qaytish</span>
        </button>

        <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-white/10">
          <div>
            <p className="text-xs text-zinc-400">Pleylist</p>
            <h1 className="text-2xl sm:text-3xl font-bold text-white mt-1">
              {activePlaylist.name}
            </h1>
            <p className="text-sm text-zinc-400 mt-1 tabular-nums">
              {activePlaylist.tracks.length} ta qo‘shiq
            </p>
          </div>

          {activePlaylist.tracks.length > 0 && (
            <button
              type="button"
              onClick={() => onPlayTrack(activePlaylist.tracks[0], activePlaylist.tracks)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              <span>Barchasini ijro etish</span>
            </button>
          )}
        </div>

        {activePlaylist.tracks.length === 0 ? (
          <div className="rounded-2xl glass-surface p-10 text-center space-y-2">
            <p className="text-base font-semibold text-white">Pleylist bo‘sh</p>
            <p className="text-sm text-zinc-400">
              Qidiruv yoki oflayn kutubxonadan istalgan qo‘shiqni ushbu pleylistga qo‘shing.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] rounded-2xl glass-surface overflow-hidden">
            {activePlaylist.tracks.map((track) => (
              <div
                key={track.id}
                className={`flex items-center gap-3 p-3 sm:px-4 ${
                  track.id === currentTrackId ? 'bg-white/[0.09]' : 'hover:bg-white/[0.05]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onPlayTrack(track, activePlaylist.tracks)}
                  className="flex-1 min-w-0 flex items-center gap-3.5 text-left"
                >
                  <CoverImage
                    src={track.artworkUrl}
                    alt={track.title}
                    className="w-11 h-11 rounded-xl shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{track.title}</p>
                    <p className="text-xs text-zinc-400 truncate">
                      {track.artist} · {track.isLocal ? 'Oflayn' : 'Onlayn'}
                    </p>
                  </div>
                </button>
                <span className="text-xs font-mono tabular-nums text-zinc-500">
                  {formatTime(track.duration)}
                </span>
                <button
                  type="button"
                  onClick={() => onRemoveTrackFromPlaylist(activePlaylist.id, track.id)}
                  className="min-h-[44px] min-w-[44px] rounded-xl text-zinc-400 hover:text-rose-400 hover:bg-white/10 flex items-center justify-center transition-colors"
                  aria-label={`${track.title} qo‘shig‘ini pleylistdan o‘chirish`}
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Kutubxona
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Oflayn fayllaringiz, pleylistlar va sevimli qo‘shiqlar bir joyda.
          </p>
        </div>
        <button
          type="button"
          onClick={onTriggerUpload}
          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
        >
          <Upload className="w-4 h-4" aria-hidden="true" />
          <span>Audio fayl yuklash</span>
        </button>
      </div>

      {/* Segmented Tabs */}
      <div
        role="tablist"
        aria-label="Kutubxona bo‘limlari"
        className="flex sm:inline-flex flex-nowrap items-center gap-1 p-1 rounded-xl bg-white/[0.06] border border-white/8 overflow-x-auto max-w-full"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                active ? 'bg-white text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-xs font-mono tabular-nums ${
                  active ? 'text-zinc-600' : 'text-zinc-500'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Playlists CRUD */}
      {activeTab === 'playlists' && (
        <div className="space-y-5">
          <form onSubmit={handleCreate} className="glass-surface rounded-2xl p-4 sm:p-5">
            <label
              htmlFor="new-playlist-input"
              className="block text-xs font-medium text-zinc-400 mb-2"
            >
              Yangi pleylist yaratish
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="new-playlist-input"
                type="text"
                value={newPlaylistName}
                onChange={(e) => {
                  setNewPlaylistName(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="Masalan: Kechki tinchlik, Mashg‘ulot..."
                className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
              />
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Pleylist yaratish</span>
              </button>
            </div>
            {formError && <p className="text-xs text-rose-400 mt-2">{formError}</p>}
          </form>

          {playlists.length === 0 ? (
            <div className="rounded-2xl glass-surface p-10 text-center space-y-2">
              <ListMusic className="w-8 h-8 text-zinc-500 mx-auto" aria-hidden="true" />
              <p className="text-base font-semibold text-white">Pleylistlar hali yaratilmagan</p>
              <p className="text-sm text-zinc-400">
                Onlayn va oflayn qo‘shiqlarni bitta pleylistda jamlash uchun yangi pleylist yarating.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {playlists.map((pl) => (
                <div
                  key={pl.id}
                  className="rounded-2xl glass-surface p-4 flex flex-col justify-between gap-4"
                >
                  {editingId === pl.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        aria-label="Pleylist yangi nomi"
                        className="flex-1 min-h-[40px] px-3 rounded-xl bg-white/10 border border-white/20 text-sm text-white focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveRename(pl.id)}
                        className="min-h-[40px] min-w-[40px] rounded-xl bg-white text-zinc-950 flex items-center justify-center"
                        aria-label="Nomni saqlash"
                      >
                        <Check className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectPlaylistId(pl.id)}
                      className="text-left group"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-xl overflow-hidden bg-white/10 shrink-0 flex items-center justify-center">
                          {pl.tracks[0]?.artworkUrl ? (
                            <CoverImage
                              src={pl.tracks[0].artworkUrl}
                              alt={pl.name}
                              className="w-full h-full"
                            />
                          ) : (
                            <ListMusic className="w-5 h-5 text-zinc-400" aria-hidden="true" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-base font-semibold text-white group-hover:underline truncate">
                            {pl.name}
                          </h3>
                          <p className="text-xs text-zinc-400 tabular-nums mt-0.5">
                            {pl.tracks.length} ta qo‘shiq
                          </p>
                        </div>
                      </div>
                    </button>
                  )}

                  <div className="flex items-center justify-between pt-3 border-t border-white/[0.07]">
                    <button
                      type="button"
                      onClick={() => onSelectPlaylistId(pl.id)}
                      className="text-xs font-medium text-zinc-300 hover:text-white"
                    >
                      Ochish
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(pl.id);
                          setEditingName(pl.name);
                        }}
                        className="min-h-[38px] min-w-[38px] rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center"
                        aria-label={`"${pl.name}" nomini o‘zgartirish`}
                      >
                        <Pencil className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeletePlaylist(pl.id)}
                        className="min-h-[38px] min-w-[38px] rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-white/10 flex items-center justify-center"
                        aria-label={`"${pl.name}" pleylistini o‘chirish`}
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Offline IndexedDB Audio Files */}
      {activeTab === 'offline' && (
        <div className="space-y-5">
          {localTracks.length === 0 ? (
            <div className="relative rounded-3xl overflow-hidden border border-white/10 p-8 sm:p-10 text-center space-y-4">
              <img
                src={OFFLINE_BACKDROP_ART}
                alt="Oflayn kutubxona foni"
                className="absolute inset-0 w-full h-full object-cover opacity-40"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/75 to-[#09090B]/55" />
              <div className="relative z-10 max-w-md mx-auto space-y-3">
                <HardDrive className="w-9 h-9 text-zinc-300 mx-auto" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-white">
                  Oflayn audio fayllar yo‘q
                </h2>
                <p className="text-sm text-zinc-300 leading-relaxed">
                  MP3, M4A, WAV yoki FLAC fayllaringizni yuklang. Ular IndexedDB xotirasida doimiy saqlanadi, 10-polosali ekvalayzer bilan ishlaydi va matnlari avtomatik keshlanadi.
                </p>
                <button
                  type="button"
                  onClick={onTriggerUpload}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors inline-flex items-center gap-2"
                >
                  <Upload className="w-4 h-4" aria-hidden="true" />
                  <span>Fayl tanlash</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] rounded-2xl glass-surface overflow-hidden">
              {localTracks.map((track) => (
                <div
                  key={track.id}
                  className={`flex items-center gap-3 p-3 sm:px-4 ${
                    track.id === currentTrackId ? 'bg-white/[0.09]' : 'hover:bg-white/[0.05]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onPlayTrack(track, localTracks)}
                    className="flex-1 min-w-0 flex items-center gap-3.5 text-left"
                  >
                    <CoverImage
                      src={track.artworkUrl}
                      alt={track.title}
                      className="w-12 h-12 rounded-xl shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{track.title}</p>
                      <p className="text-xs text-zinc-400 truncate">
                        {track.artist} · Oflayn xotira (EQ faol)
                      </p>
                    </div>
                  </button>
                  <span className="text-xs font-mono tabular-nums text-zinc-500">
                    {formatTime(track.duration)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteLocalTrack(track.id)}
                    className="min-h-[44px] min-w-[44px] rounded-xl text-zinc-400 hover:text-rose-400 hover:bg-white/10 flex items-center justify-center"
                    aria-label={`${track.title} oflayn faylini o‘chirish`}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Favorites */}
      {activeTab === 'favorites' && (
        <div>
          {favorites.length === 0 ? (
            <div className="rounded-2xl glass-surface p-10 text-center space-y-2">
              <Heart className="w-8 h-8 text-zinc-500 mx-auto" aria-hidden="true" />
              <p className="text-base font-semibold text-white">Sevimli qo‘shiqlar yo‘q</p>
              <p className="text-sm text-zinc-400">
                Yoqqan qo‘shiqlaringizdagi yurak belgisini bosib bu yerga saqlang.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] rounded-2xl glass-surface overflow-hidden">
              {favorites.map((track) => (
                <div
                  key={track.id}
                  className="flex items-center gap-3 p-3 sm:px-4 hover:bg-white/[0.05]"
                >
                  <button
                    type="button"
                    onClick={() => onPlayTrack(track, favorites)}
                    className="flex-1 min-w-0 flex items-center gap-3.5 text-left"
                  >
                    <CoverImage
                      src={track.artworkUrl}
                      alt={track.title}
                      className="w-11 h-11 rounded-xl shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{track.title}</p>
                      <p className="text-xs text-zinc-400 truncate">{track.artist}</p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(track)}
                    className="min-h-[44px] min-w-[44px] rounded-xl text-rose-400 hover:bg-white/10 flex items-center justify-center"
                    aria-label={`${track.title} sevimlilardan olib tashlash`}
                  >
                    <Heart className="w-4 h-4 fill-current" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Recently Played */}
      {activeTab === 'recent' && (
        <div>
          {recentTracks.length === 0 ? (
            <div className="rounded-2xl glass-surface p-10 text-center space-y-2">
              <p className="text-base font-semibold text-white">Tinglash tarixi bo‘sh</p>
              <p className="text-sm text-zinc-400">
                Qo‘shiq ijro etganingizda ular bu yerda avtomatik ko‘rinadi.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] rounded-2xl glass-surface overflow-hidden">
              {recentTracks.map((track) => (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => onPlayTrack(track, recentTracks)}
                  className="w-full flex items-center gap-3.5 p-3 sm:px-4 hover:bg-white/[0.05] text-left"
                >
                  <CoverImage
                    src={track.artworkUrl}
                    alt={track.title}
                    className="w-11 h-11 rounded-xl shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white truncate">{track.title}</p>
                    <p className="text-xs text-zinc-400 truncate">{track.artist}</p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-zinc-500">
                    {formatTime(track.duration)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
