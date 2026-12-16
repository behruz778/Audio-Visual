import { memo } from 'react';
import { Heart, ListPlus, Play, RefreshCw, Search, Upload } from 'lucide-react';
import type { Track } from '../types/music';
import { HERO_STUDIO_ART } from '../services/musicSearch';
import type { DiscoveryCollections } from '../services/musicSearch';
import { formatTime } from '../utils/lrcParser';
import { CoverImage } from './CoverImage';

interface HomeViewProps {
  collections: DiscoveryCollections;
  isLoading: boolean;
  error: string | null;
  recentTracks: Track[];
  currentTrackId: string | null;
  favoriteIds: Set<string>;
  onPlayTrack: (track: Track, queue: Track[]) => void;
  onToggleFavorite: (track: Track) => void;
  onOpenPlaylistPicker: (track: Track) => void;
  onRetryDiscovery: () => void;
  onGoSearch: () => void;
  onTriggerUpload: () => void;
}

export const HomeView = memo(function HomeView({
  collections,
  isLoading,
  error,
  recentTracks,
  currentTrackId,
  favoriteIds,
  onPlayTrack,
  onToggleFavorite,
  onOpenPlaylistPicker,
  onRetryDiscovery,
  onGoSearch,
  onTriggerUpload,
}: HomeViewProps) {
  const renderSection = (title: string, subtitle: string, tracks: Track[]) => {
    if (!isLoading && tracks.length === 0) return null;

    return (
      <section className="space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">{title}</h2>
            <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">{subtitle}</p>
          </div>
          {!isLoading && tracks.length > 0 && (
            <span className="text-xs font-mono tabular-nums text-zinc-500">
              {tracks.length} ta qo‘shiq
            </span>
          )}
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="rounded-2xl bg-white/[0.04] border border-white/[0.06] p-3 animate-pulse space-y-3"
              >
                <div className="aspect-square rounded-xl bg-white/10" />
                <div className="h-4 w-3/4 rounded bg-white/10" />
                <div className="h-3 w-1/2 rounded bg-white/[0.06]" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {tracks.map((track) => {
              const isCurrent = track.id === currentTrackId;
              const isFav = favoriteIds.has(track.id);
              return (
                <article
                  key={track.id}
                  className={`cv-auto group rounded-2xl p-3 border transition-colors ${
                    isCurrent
                      ? 'bg-white/[0.10] border-white/25'
                      : 'bg-white/[0.035] border-white/[0.07] hover:bg-white/[0.07] hover:border-white/15'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onPlayTrack(track, tracks)}
                    className="w-full text-left focus-visible:outline-none"
                    aria-label={`${track.title} — ${track.artist} qo‘shig‘ini ijro etish`}
                  >
                    <div className="relative aspect-square rounded-xl overflow-hidden mb-3">
                      <CoverImage
                        src={track.artworkUrl}
                        alt={`${track.title} muqovasi`}
                        className="w-full h-full group-hover:scale-[1.03] transition-transform duration-300"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-end p-2.5">
                        <span className="w-10 h-10 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-lg">
                          <Play className="w-4 h-4 fill-current ml-0.5" aria-hidden="true" />
                        </span>
                      </div>
                    </div>

                    <h3 className="text-sm font-semibold text-white truncate">{track.title}</h3>
                    <p className="text-xs text-zinc-400 truncate mt-0.5">{track.artist}</p>
                  </button>

                  <div className="mt-2.5 pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                      {formatTime(track.duration)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(track)}
                        className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                          isFav
                            ? 'text-rose-400'
                            : 'text-zinc-500 hover:text-white hover:bg-white/10'
                        }`}
                        aria-label={`${track.title} sevimlilarga`}
                      >
                        <Heart
                          className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenPlaylistPicker(track)}
                        className="min-h-[36px] min-w-[36px] rounded-lg text-zinc-500 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
                        aria-label={`${track.title} pleylistga qo‘shish`}
                      >
                        <ListPlus className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-10 pb-8">
      {/* Editorial Hero Showcase */}
      <section className="relative rounded-3xl overflow-hidden border border-white/10 min-h-[230px] sm:min-h-[268px] flex items-end">
        <img
          src={HERO_STUDIO_ART}
          alt="Audio Visual studiya muhiti"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/70 to-[#09090B]/20" />
        <div className="relative z-10 p-6 sm:p-8 lg:p-10 max-w-2xl space-y-4">
          <p className="text-xs font-medium text-zinc-300">
            Audio Visual · To‘liq formatda musiqa, sinxron matn va AI tahlil
          </p>
          <h1 className="text-2xl sm:text-4xl font-bold text-white tracking-tight leading-tight">
            Istalgan qo‘shiqni darhol tinglang va ma’nosini o‘zbek tilida biling
          </h1>
          <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-xl">
            Jahon, o‘zbek va rus musiqalarini bir zumda topib eshiting — kerak bo‘lganda AI qatorbay tarjima, chuqur tahlil va savollaringizga javob beradi.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={onGoSearch}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>Qo‘shiq qidirish</span>
            </button>
            <button
              type="button"
              onClick={onTriggerUpload}
              className="min-h-[44px] px-5 py-2.5 rounded-xl glass-surface text-white font-medium text-sm hover:bg-white/15 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>Oflayn fayl yuklash</span>
            </button>
          </div>
        </div>
      </section>

      {/* Recently Played */}
      {recentTracks.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">
            Yaqinda tinglanganlar
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {recentTracks.slice(0, 6).map((track) => (
              <button
                key={track.id}
                type="button"
                onClick={() => onPlayTrack(track, recentTracks)}
                className="flex items-center gap-3 p-2.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] transition-colors text-left min-h-[64px]"
              >
                <CoverImage
                  src={track.artworkUrl}
                  alt={track.title}
                  className="w-12 h-12 rounded-xl shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white truncate">{track.title}</p>
                  <p className="text-xs text-zinc-400 truncate">{track.artist}</p>
                </div>
                <span className="text-xs font-mono tabular-nums text-zinc-500 pr-1">
                  {formatTime(track.duration)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Offline / Error Fallback for Discovery */}
      {error && !isLoading && (
        <div className="rounded-2xl glass-surface p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-white">Tavsiyalarni yuklab bo‘lmadi</h3>
            <p className="text-sm text-zinc-400 mt-0.5">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRetryDiscovery}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Qayta urinish</span>
          </button>
        </div>
      )}

      {renderSection(
        'Jahon xitlari',
        'To‘liq formatda tinglang, sinxron matn va AI tarjima bilan',
        collections.globalHits,
      )}
      {renderSection(
        'O‘zbek musiqasi',
        'Konsta, Sevara Nazarkhan, Shohruhxon, Munisa Rizaeva va boshqalar',
        collections.uzbekHits,
      )}
      {renderSection(
        'Ruscha va MDH xitlari',
        'Miyagi, Jony, HammAli & Navai va ommabop treklar',
        collections.russianHits,
      )}
    </div>
  );
});
