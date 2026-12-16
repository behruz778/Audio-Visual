import { memo, useEffect, useRef, useState } from 'react';
import { Heart, ListPlus, Play, RefreshCw, Search, X } from 'lucide-react';
import type { Track } from '../types/music';
import { searchUniversalTracks } from '../services/musicSearch';
import { formatTime } from '../utils/lrcParser';
import { CoverImage } from './CoverImage';

interface SearchViewProps {
  currentTrackId: string | null;
  favoriteIds: Set<string>;
  onPlayTrack: (track: Track, queue: Track[]) => void;
  onToggleFavorite: (track: Track) => void;
  onOpenPlaylistPicker: (track: Track) => void;
}

const QUICK_QUERIES = [
  'Konsta',
  'The Weeknd',
  'Sevara Nazarkhan',
  'Xamdam Sobirov',
  'Miyagi',
  'Shohruhxon',
  'Billie Eilish',
  'Jony',
  'Benom',
  'Coldplay',
];

export const SearchView = memo(function SearchView({
  currentTrackId,
  favoriteIds,
  onPlayTrack,
  onToggleFavorite,
  onOpenPlaylistPicker,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [retryCounter, setRetryCounter] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // 250ms debounced universal search (Deezer + iTunes + yt-search) with instant skeleton feedback
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setError(null);
      setIsLoading(false);
      setHasSearched(false);
      return;
    }

    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      try {
        const tracks = await searchUniversalTracks(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setResults(tracks);
        setHasSearched(true);
      } catch (err) {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setError(
          err instanceof Error
            ? err.message
            : 'Qidiruvda xatolik yuz berdi. Internet ulanishini tekshiring.',
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, retryCounter]);

  return (
    <div className="space-y-6 pb-8">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">Qidiruv</h1>
        <p className="text-sm text-zinc-400">
          Jahon, o‘zbek va rus tilidagi istalgan qo‘shiqni toping — darhol tinglang va kerak bo‘lganda AI bilan tarjima qiling.
        </p>
      </div>

      {/* Search Input */}
      <div className="relative">
        <label htmlFor="universal-search-input" className="sr-only">
          Qo‘shiq, ijrochi yoki albom qidirish
        </label>
        <Search
          className="w-5 h-5 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          id="universal-search-input"
          type="text"
          inputMode="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Qo‘shiq, ijrochi yoki albom nomini yozing..."
          className="w-full min-h-[52px] pl-12 pr-12 rounded-2xl glass-surface text-base text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30 transition-colors"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            className="min-h-[40px] min-w-[40px] rounded-full hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2"
            aria-label="Qidiruv matnini tozalash"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Quick Discovery Buttons */}
      {!hasSearched && !isLoading && (
        <div className="space-y-3">
          <p className="text-xs font-medium text-zinc-400">Tezkor qidiruvlar</p>
          <div className="flex flex-wrap gap-2">
            {QUICK_QUERIES.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => setQuery(term)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-sm text-zinc-200 hover:text-white transition-colors whitespace-nowrap"
              >
                {term}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Loading Skeletons */}
      {isLoading && (
        <div className="space-y-2.5" aria-live="polite">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="flex items-center gap-3.5 p-3 rounded-2xl bg-white/[0.03] border border-white/[0.05] animate-pulse"
            >
              <div className="w-12 h-12 rounded-xl bg-white/10 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-48 rounded bg-white/10" />
                <div className="h-3 w-32 rounded bg-white/[0.06]" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {error && !isLoading && (
        <div className="rounded-2xl glass-surface p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <p className="text-sm text-zinc-300">{error}</p>
          <button
            type="button"
            onClick={() => setRetryCounter((c) => c + 1)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Qayta urinish</span>
          </button>
        </div>
      )}

      {/* Empty Search Result */}
      {hasSearched && !isLoading && !error && results.length === 0 && (
        <div className="rounded-2xl glass-surface p-10 text-center space-y-2">
          <p className="text-base font-semibold text-white">Hech narsa topilmadi</p>
          <p className="text-sm text-zinc-400">
            “{query}” bo‘yicha natija chiqmadi. Boshqa imlo yoki ijrochi nomini sinab ko‘ring.
          </p>
        </div>
      )}

      {/* Live Search Results */}
      {!isLoading && results.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-zinc-400 tabular-nums">
            {results.length} ta ijro etiladigan qo‘shiq topildi
          </p>
          <div className="divide-y divide-white/[0.06] rounded-2xl glass-surface overflow-hidden">
            {results.map((track) => {
              const isCurrent = track.id === currentTrackId;
              const isFav = favoriteIds.has(track.id);
              const subLabel =
                track.album && track.album !== 'To‘liq format' && track.album !== 'Singl'
                  ? track.album
                  : 'To‘liq format';

              return (
                <div
                  key={track.id}
                  className={`cv-auto flex items-center gap-3 p-3 sm:px-4 transition-colors ${
                    isCurrent ? 'bg-white/[0.09]' : 'hover:bg-white/[0.05]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onPlayTrack(track, results)}
                    className="flex-1 min-w-0 flex items-center gap-3.5 text-left"
                    aria-label={`${track.title} — ${track.artist} ijro etish`}
                  >
                    <div className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0">
                      <CoverImage
                        src={track.artworkUrl}
                        alt={track.title}
                        className="w-full h-full"
                      />
                      <span className="absolute inset-0 bg-black/40 opacity-0 hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Play className="w-4 h-4 text-white fill-current" aria-hidden="true" />
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="text-sm sm:text-base font-semibold text-white truncate">
                        {track.title}
                      </p>
                      <p className="text-xs sm:text-sm text-zinc-400 truncate">
                        {track.artist}
                        <span aria-hidden="true"> · </span>
                        {subLabel}
                      </p>
                    </div>
                  </button>

                  <span className="hidden sm:inline text-xs font-mono tabular-nums text-zinc-500">
                    {formatTime(track.duration)}
                  </span>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(track)}
                      className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
                        isFav
                          ? 'text-rose-400'
                          : 'text-zinc-400 hover:text-white hover:bg-white/10'
                      }`}
                      aria-label={`${track.title} sevimlilarga`}
                    >
                      <Heart
                        className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenPlaylistPicker(track)}
                      className="min-h-[44px] min-w-[44px] rounded-xl text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
                      aria-label={`${track.title} pleylistga qo‘shish`}
                    >
                      <ListPlus className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
