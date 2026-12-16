import { useState } from 'react';
import { motion } from 'motion/react';
import {
  ChevronDown,
  Heart,
  Image as ImageIcon,
  ListPlus,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AmbientPalette,
  LyricsViewMode,
  PlaybackEngineMode,
  SongAnalysis,
  Track,
  VocabularyEntry,
} from '../types/music';
import { formatTime } from '../utils/lrcParser';
import { usePlaybackTime } from '../hooks/usePlaybackTime';
import { CoverImage } from './CoverImage';
import { SyncedLyricsView } from './SyncedLyricsView';

interface NowPlayingViewProps {
  track: Track;
  isPlaying: boolean;
  isAudioLoading: boolean;
  duration: number;
  volume: number;
  playbackMode: PlaybackEngineMode;
  audioError: string | null;
  isFavorite: boolean;
  palette: AmbientPalette;
  analysis: SongAnalysis | null;
  isLyricsLoading: boolean;
  isAiLoading: boolean;
  aiError: string | null;
  lyricsViewMode: LyricsViewMode;
  onChangeLyricsViewMode: (mode: LyricsViewMode) => void;
  onRequestAi: (force?: boolean) => void;
  onRetryAudio: () => void;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onChangeVolume: (vol: number) => void;
  onToggleFavorite: (track: Track) => void;
  onOpenPlaylistPicker: (track: Track) => void;
  onOpenEqualizer: () => void;
  onOpenLyricCard: () => void;
  onClose: () => void;
  vocabulary: VocabularyEntry[];
  onSaveWord: (entry: VocabularyEntry) => void;
}

function IsolatedSeekbar({
  duration,
  onSeek,
}: {
  duration: number;
  onSeek: (seconds: number) => void;
}) {
  const currentTime = usePlaybackTime();
  const effectiveDuration = duration > 0 ? duration : 30;
  const progressPercent = Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100));

  return (
    <div className="space-y-1.5">
      <div className="relative flex items-center">
        <input
          type="range"
          min={0}
          max={effectiveDuration}
          step={0.2}
          value={Math.min(currentTime, effectiveDuration)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Qo‘shiq vaqt chizig‘i"
          className="audio-range w-full"
          style={{
            background: `linear-gradient(to right, rgba(255,255,255,0.92) ${progressPercent}%, rgba(255,255,255,0.16) ${progressPercent}%)`,
            height: '4px',
            borderRadius: '9999px',
          }}
        />
      </div>
      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-zinc-400">
        <span>{formatTime(currentTime)}</span>
        <span>{formatTime(effectiveDuration)}</span>
      </div>
    </div>
  );
}

export function NowPlayingView({
  track,
  isPlaying,
  isAudioLoading,
  duration,
  volume,
  playbackMode,
  audioError,
  isFavorite,
  palette,
  analysis,
  isLyricsLoading,
  isAiLoading,
  aiError,
  lyricsViewMode,
  onChangeLyricsViewMode,
  onRequestAi,
  onRetryAudio,
  onTogglePlay,
  onSeek,
  onPrev,
  onNext,
  onChangeVolume,
  onToggleFavorite,
  onOpenPlaylistPicker,
  onOpenEqualizer,
  onOpenLyricCard,
  onClose,
  vocabulary,
  onSaveWord,
}: NowPlayingViewProps) {
  const [mobilePanel, setMobilePanel] = useState<'player' | 'lyrics'>('player');
  const effectiveDuration = duration > 0 ? duration : track.duration || 180;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="fixed inset-0 z-40 h-[100dvh] flex flex-col overflow-hidden bg-[#09090B]"
      data-testid="now-playing-view"
    >
      {/* Dynamic Ambient Mesh Background */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-500"
        style={{
          background: `radial-gradient(circle at 18% 22%, ${palette.primary} 0%, transparent 54%), radial-gradient(circle at 84% 78%, ${palette.secondary} 0%, transparent 56%), #09090B`,
        }}
      />

      {/* Mobile Swipe-Down Header Handle */}
      <motion.div
        drag="y"
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.35 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 95 || info.velocity.y > 420) {
            onClose();
          }
        }}
        className="relative z-10 shrink-0 safe-top px-4 sm:px-6 lg:px-8 pt-3 pb-2 flex items-center justify-between gap-4 border-b border-white/[0.07]"
      >
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] px-3 -ml-2 rounded-xl hover:bg-white/10 text-zinc-300 hover:text-white transition-colors inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap"
          aria-label="Ijro oynasini yopish"
        >
          <ChevronDown className="w-5 h-5" aria-hidden="true" />
          <span className="hidden sm:inline">Ortga qaytish</span>
        </button>

        {/* Mobile drag pill + Panel Switcher */}
        <div className="flex flex-col items-center gap-2 md:hidden">
          <div className="w-9 h-1 rounded-full bg-white/25" aria-hidden="true" />
          <div className="inline-flex items-center p-0.5 rounded-xl bg-white/8 border border-white/10">
            <button
              type="button"
              onClick={() => setMobilePanel('player')}
              className={`min-h-[34px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                mobilePanel === 'player' ? 'bg-white text-zinc-950' : 'text-zinc-300'
              }`}
            >
              Pleyer
            </button>
            <button
              type="button"
              onClick={() => setMobilePanel('lyrics')}
              className={`min-h-[34px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                mobilePanel === 'lyrics' ? 'bg-white text-zinc-950' : 'text-zinc-300'
              }`}
            >
              Matn va AI
            </button>
          </div>
        </div>

        <div className="hidden md:flex items-center gap-2 text-xs text-zinc-400 truncate">
          <span>Hozir ijroda</span>
          <span aria-hidden="true">·</span>
          <span className="text-zinc-200 font-medium truncate max-w-xs">{track.album}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenEqualizer}
            className="min-h-[44px] min-w-[44px] sm:px-3.5 rounded-xl bg-white/[0.07] hover:bg-white/14 text-zinc-200 hover:text-white transition-colors inline-flex items-center justify-center gap-2 text-xs font-medium whitespace-nowrap"
            aria-label="Ekvalayzerni ochish"
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">Ekvalayzer</span>
          </button>
          <button
            type="button"
            onClick={onOpenLyricCard}
            className="min-h-[44px] min-w-[44px] sm:px-3.5 rounded-xl bg-white/[0.07] hover:bg-white/14 text-zinc-200 hover:text-white transition-colors inline-flex items-center justify-center gap-2 text-xs font-medium whitespace-nowrap"
            aria-label="Matn kartasini yaratish"
          >
            <ImageIcon className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">Matn kartasi</span>
          </button>
        </div>
      </motion.div>

      {/* Main Split-View Body */}
      <div className="relative z-10 flex-1 min-h-0 max-w-[1440px] w-full mx-auto px-5 sm:px-8 lg:px-10 py-5 lg:py-8 grid grid-cols-1 md:grid-cols-12 gap-6 lg:gap-12 overflow-hidden">
        {/* LEFT COLUMN: Album Art, Hybrid Audio Mode Switcher, Seekbar, Controls */}
        <section
          className={`md:col-span-5 flex flex-col justify-center min-h-0 ${
            mobilePanel === 'lyrics' ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="w-full max-w-[400px] mx-auto flex flex-col gap-4 sm:gap-5">
            {/* Album Cover */}
            <div className="relative aspect-square w-full max-w-[270px] sm:max-w-[330px] mx-auto rounded-3xl overflow-hidden shadow-[0_20px_56px_rgba(0,0,0,0.6)] border border-white/12">
              <CoverImage
                src={track.artworkUrl}
                alt={`${track.title} — ${track.artist} muqovasi`}
                className="w-full h-full"
              />
            </div>

            {/* Track Title, Artist, Quick Actions */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
                  {track.title}
                </h1>
                <p className="text-sm sm:text-base text-zinc-300 truncate mt-0.5">
                  {track.artist}
                </p>
                <p className="text-xs text-zinc-500 mt-1 flex items-center gap-1.5">
                  <span>
                    {playbackMode === 'local' ? 'Oflayn fayl (EQ faol)' : 'To‘liq format'}
                  </span>
                  {track.releaseYear && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{track.releaseYear}</span>
                    </>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleFavorite(track)}
                  className={`min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center transition-colors ${
                    isFavorite
                      ? 'text-rose-400 bg-rose-500/15'
                      : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                  aria-label={isFavorite ? 'Sevimlilardan olib tashlash' : 'Sevimlilarga qo‘shish'}
                >
                  <Heart
                    className={`w-5 h-5 ${isFavorite ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenPlaylistPicker(track)}
                  className="min-h-[44px] min-w-[44px] rounded-full text-zinc-300 hover:bg-white/10 hover:text-white flex items-center justify-center transition-colors"
                  aria-label="Pleylistga qo‘shish"
                >
                  <ListPlus className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Isolated 60 FPS Seekbar */}
            <IsolatedSeekbar duration={effectiveDuration} onSeek={onSeek} />

            {/* Transport Controls */}
            <div className="flex items-center justify-center gap-6">
              <button
                type="button"
                onClick={onPrev}
                className="min-h-[48px] min-w-[48px] rounded-full text-zinc-200 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
                aria-label="Oldingi qo‘shiq"
              >
                <SkipBack className="w-6 h-6 fill-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                className="w-16 h-16 rounded-full bg-white text-zinc-950 hover:scale-[1.03] active:scale-[0.97] transition-transform flex items-center justify-center shadow-[0_10px_28px_rgba(255,255,255,0.2)]"
                aria-label={isPlaying ? 'Pauza' : 'Ijro etish'}
              >
                {isAudioLoading ? (
                  <Loader2 className="w-7 h-7 animate-spin" aria-hidden="true" />
                ) : isPlaying ? (
                  <Pause className="w-7 h-7 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="w-7 h-7 fill-current ml-0.5" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={onNext}
                className="min-h-[48px] min-w-[48px] rounded-full text-zinc-200 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
                aria-label="Keyingi qo‘shiq"
              >
                <SkipForward className="w-6 h-6 fill-current" aria-hidden="true" />
              </button>
            </div>

            {/* Volume Control */}
            <div className="hidden sm:flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onChangeVolume(volume > 0 ? 0 : 0.85)}
                className="text-zinc-400 hover:text-white transition-colors"
                aria-label={volume === 0 ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
              >
                {volume === 0 ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={(e) => onChangeVolume(Number(e.target.value))}
                aria-label="Ovoz balandligi"
                className="audio-range flex-1"
              />
            </div>

            {audioError && (
              <div className="flex flex-col items-center gap-2 pt-1">
                <p className="text-xs text-amber-300 text-center">{audioError}</p>
                <button
                  type="button"
                  onClick={onRetryAudio}
                  className="min-h-[36px] px-3.5 rounded-lg bg-white/10 hover:bg-white/16 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Qayta yuklash</span>
                </button>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Full-Height Synced Lyrics & On-Demand AI Suite */}
        <section
          className={`md:col-span-7 flex flex-col min-h-0 glass-surface rounded-3xl p-4 sm:p-6 ${
            mobilePanel === 'player' ? 'hidden md:flex' : 'flex'
          }`}
        >
          <SyncedLyricsView
            track={track}
            analysis={analysis}
            isLyricsLoading={isLyricsLoading}
            isAiLoading={isAiLoading}
            aiError={aiError}
            viewMode={lyricsViewMode}
            onChangeViewMode={onChangeLyricsViewMode}
            onRequestAi={onRequestAi}
            onSeek={onSeek}
            vocabulary={vocabulary}
            onSaveWord={onSaveWord}
          />
        </section>
      </div>
    </motion.div>
  );
}
