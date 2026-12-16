import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ListPlus, Plus, X } from 'lucide-react';
import type { Playlist, Track } from '../types/music';

interface PlaylistPickerModalProps {
  open: boolean;
  onClose: () => void;
  track: Track | null;
  playlists: Playlist[];
  onToggleTrackInPlaylist: (playlistId: string, track: Track) => void;
  onCreatePlaylist: (name: string, initialTrack?: Track) => void;
}

export function PlaylistPickerModal({
  open,
  onClose,
  track,
  playlists,
  onToggleTrackInPlaylist,
  onCreatePlaylist,
}: PlaylistPickerModalProps) {
  const [newName, setNewName] = useState('');
  const [error, setError] = useState('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Pleylist nomini kiriting.');
      return;
    }
    onCreatePlaylist(trimmed, track ?? undefined);
    setNewName('');
    setError('');
  };

  return (
    <AnimatePresence>
      {open && track && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70 backdrop-blur-md p-0 md:p-6"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="playlist-picker-title"
            initial={{ y: 28, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="glass-elevated w-full max-w-md rounded-t-3xl md:rounded-3xl p-6 safe-bottom"
          >
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <ListPlus className="w-5 h-5 text-white/80 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <h2 id="playlist-picker-title" className="text-base font-semibold text-white">
                    Pleylistga qo‘shish
                  </h2>
                  <p className="text-xs text-zinc-400 truncate">
                    {track.title} · {track.artist}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] rounded-full bg-white/8 hover:bg-white/15 flex items-center justify-center text-zinc-300"
                aria-label="Pleylist oynasini yopish"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mb-4">
              <label htmlFor="quick-playlist-name" className="sr-only">
                Yangi pleylist nomi
              </label>
              <div className="flex gap-2">
                <input
                  id="quick-playlist-name"
                  type="text"
                  value={newName}
                  onChange={(e) => {
                    setNewName(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Yangi pleylist nomi..."
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-white/8 border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-xl bg-white text-zinc-950 font-medium text-sm hover:bg-zinc-200 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Yaratish</span>
                </button>
              </div>
              {error && <p className="text-xs text-rose-400 mt-1.5">{error}</p>}
            </form>

            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {playlists.length === 0 ? (
                <p className="text-xs text-zinc-400 text-center py-6">
                  Hozircha pleylistlar yo‘q. Yuqoridan yangisini yarating.
                </p>
              ) : (
                playlists.map((pl) => {
                  const contains = pl.tracks.some((t) => t.id === track.id);
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => onToggleTrackInPlaylist(pl.id, track)}
                      className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/8 flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0 text-left">
                        <p className="text-sm font-medium text-white truncate">{pl.name}</p>
                        <p className="text-xs text-zinc-400 tabular-nums">
                          {pl.tracks.length} ta qo‘shiq
                        </p>
                      </div>
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center border transition-colors ${
                          contains
                            ? 'bg-white text-zinc-950 border-white'
                            : 'border-white/25 text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
