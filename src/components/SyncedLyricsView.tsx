import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookmarkCheck,
  BookmarkPlus,
  Compass,
  ExternalLink,
  Info,
  Languages,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  LyricLine,
  LyricsViewMode,
  SongAnalysis,
  SongQaMessage,
  Track,
  VocabularyEntry,
  WordTranslation,
} from '../types/music';
import { formatTime, tokenizeWords, type WordToken } from '../utils/lrcParser';
import { computeCenteredScrollTop, findActiveLineIndex } from '../utils/lyricsSync';
import { askAiAboutSong, translateWordInContext } from '../services/lyricsPipeline';
import { usePlaybackTime } from '../hooks/usePlaybackTime';

interface SyncedLyricsViewProps {
  track: Track;
  analysis: SongAnalysis | null;
  isLyricsLoading: boolean;
  isAiLoading: boolean;
  aiError: string | null;
  viewMode: LyricsViewMode;
  onChangeViewMode: (mode: LyricsViewMode) => void;
  onRequestAi: (force?: boolean) => void;
  onSeek: (seconds: number) => void;
  vocabulary: VocabularyEntry[];
  onSaveWord: (entry: VocabularyEntry) => void;
}

const QUICK_QA_PROMPTS = [
  'Bu qo‘shiq nima haqida?',
  'Ijrochi haqida ma’lumot ber',
  'Asosiy metafora va ma’nosini tushuntir',
  'Naqarotni o‘zbekchaga tarjima qil',
];

interface MemoLineProps {
  line: LyricLine;
  tokens: WordToken[];
  isActive: boolean;
  isDimmed: boolean;
  showTranslation: boolean;
  onSeek: (time: number) => void;
  onWordClick: (word: string, lineText: string) => void;
  onLineInfo: (line: LyricLine) => void;
  registerRef: (id: string, el: HTMLDivElement | null) => void;
}

const LyricRow = memo(function LyricRow({
  line,
  tokens,
  isActive,
  isDimmed,
  showTranslation,
  onSeek,
  onWordClick,
  onLineInfo,
  registerRef,
}: MemoLineProps) {
  return (
    <div
      ref={(node) => registerRef(line.id, node)}
      data-active={isActive ? 'true' : 'false'}
      className={`cv-auto group relative rounded-2xl px-3 py-2.5 -mx-3 transition-opacity duration-200 origin-left ${
        isActive
          ? 'bg-white/[0.07] text-white'
          : isDimmed
            ? 'opacity-40 hover:opacity-80 text-zinc-200'
            : 'text-zinc-100 hover:bg-white/[0.04]'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div
          className="flex-1 min-w-0 cursor-pointer"
          onClick={() => {
            if (line.time !== null) {
              onSeek(line.time);
            }
          }}
        >
          {line.time !== null && (
            <div className="flex items-center gap-2 mb-1">
              <span
                className={`text-[11px] font-mono tabular-nums transition-opacity ${
                  isActive
                    ? 'text-white/90 opacity-100'
                    : 'text-zinc-500 opacity-60 group-hover:opacity-100'
                }`}
              >
                {formatTime(line.time)}
              </span>
            </div>
          )}

          <p
            className={`font-display leading-snug tracking-tight ${
              isActive
                ? 'text-xl sm:text-2xl font-bold text-white'
                : 'text-lg sm:text-xl font-semibold'
            }`}
          >
            {tokens.map((tok, tIdx) =>
              tok.isWord ? (
                <button
                  key={tIdx}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onWordClick(tok.cleanWord, line.text);
                  }}
                  className="inline rounded px-0.5 -mx-0.5 hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 transition-colors text-left"
                  title={`"${tok.cleanWord}" so‘zini tarjima qilish`}
                >
                  {tok.text}
                </button>
              ) : (
                <span key={tIdx}>{tok.text}</span>
              ),
            )}
          </p>

          {showTranslation && line.translationUz && (
            <p
              className={`mt-1.5 text-sm sm:text-base leading-relaxed ${
                isActive ? 'text-zinc-200' : 'text-zinc-400'
              }`}
            >
              {line.translationUz}
            </p>
          )}
        </div>

        {(line.explanationUz || line.translationUz) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onLineInfo(line);
            }}
            className={`shrink-0 min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center transition-colors ${
              line.explanationUz
                ? 'text-zinc-300 bg-white/8 hover:bg-white/16 hover:text-white'
                : 'text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-white/10 hover:text-zinc-200'
            }`}
            aria-label={`"${line.text}" qatori tahlilini ko‘rish`}
          >
            <Info className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
});

export function SyncedLyricsView({
  track,
  analysis,
  isLyricsLoading,
  isAiLoading,
  aiError,
  viewMode,
  onChangeViewMode,
  onRequestAi,
  onSeek,
  vocabulary,
  onSaveWord,
}: SyncedLyricsViewProps) {
  const currentTime = usePlaybackTime();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const manualTimeoutRef = useRef<number | null>(null);

  const [isManualScroll, setIsManualScroll] = useState(false);
  const [selectedLineInfo, setSelectedLineInfo] = useState<LyricLine | null>(null);
  const [wordPopover, setWordPopover] = useState<{
    word: string;
    lineText: string;
    loading: boolean;
    data: WordTranslation | null;
    error: string | null;
  } | null>(null);

  // Interactive AI Q&A state scoped per track
  const [qaMessages, setQaMessages] = useState<SongQaMessage[]>([]);
  const [qaInput, setQaInput] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);

  const lines = analysis?.lines ?? [];
  const hasTranslation = Boolean(
    analysis?.hasTranslation || lines.some((l) => Boolean(l.translationUz?.trim())),
  );
  const hasDeepAnalysis = Boolean(
    analysis?.hasDeepAnalysis || analysis?.summaryUz || analysis?.deepMeaningUz,
  );

  // Pre-tokenize all lines once when lyrics load (massive 60 FPS speedup)
  const tokenizedLines = useMemo(
    () => lines.map((line) => tokenizeWords(line.text)),
    [lines],
  );

  const activeIndex = useMemo(
    () => (analysis?.isSynced ? findActiveLineIndex(lines, currentTime) : -1),
    [analysis?.isSynced, lines, currentTime],
  );

  const registerLineRef = useCallback((id: string, el: HTMLDivElement | null) => {
    lineRefs.current[id] = el;
  }, []);

  const scrollToActiveLine = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      if (activeIndex < 0) return;
      const activeLine = lines[activeIndex];
      if (!activeLine) return;
      const container = scrollContainerRef.current;
      const el = lineRefs.current[activeLine.id];
      if (!container || !el) return;

      const targetTop = computeCenteredScrollTop(
        el.offsetTop,
        el.offsetHeight,
        container.clientHeight,
      );
      container.scrollTo({ top: targetTop, behavior });
    },
    [activeIndex, lines],
  );

  // Auto-scroll ONLY when user is NOT manually scrolling and viewing lyrics
  useEffect(() => {
    if (viewMode === 'analysis' || viewMode === 'qa') return;
    if (isManualScroll) return;
    if (activeIndex < 0) return;
    scrollToActiveLine('smooth');
  }, [activeIndex, isManualScroll, viewMode, scrollToActiveLine]);

  // Reset per-track interactive states when track changes
  useEffect(() => {
    setIsManualScroll(false);
    setSelectedLineInfo(null);
    setWordPopover(null);
    setQaMessages([]);
    setQaInput('');
    setQaError(null);
    if (manualTimeoutRef.current) {
      window.clearTimeout(manualTimeoutRef.current);
    }
  }, [track.id]);

  // Allow Escape key to dismiss floating word translation or line analysis sheets
  useEffect(() => {
    if (!wordPopover && !selectedLineInfo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWordPopover(null);
        setSelectedLineInfo(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [wordPopover, selectedLineInfo]);

  useEffect(() => {
    return () => {
      if (manualTimeoutRef.current) {
        window.clearTimeout(manualTimeoutRef.current);
      }
    };
  }, []);

  const handleManualScrollIntent = useCallback(() => {
    if (!analysis?.isSynced) return;
    setIsManualScroll(true);
    if (manualTimeoutRef.current) {
      window.clearTimeout(manualTimeoutRef.current);
    }
    manualTimeoutRef.current = window.setTimeout(() => {
      setIsManualScroll(false);
      scrollToActiveLine('smooth');
    }, 5000);
  }, [analysis?.isSynced, scrollToActiveLine]);

  const handleSnapBackToActive = () => {
    if (manualTimeoutRef.current) {
      window.clearTimeout(manualTimeoutRef.current);
    }
    setIsManualScroll(false);
    scrollToActiveLine('smooth');
  };

  const handleWordClick = useCallback(
    async (word: string, lineText: string) => {
      setSelectedLineInfo(null);
      setWordPopover({
        word,
        lineText,
        loading: true,
        data: null,
        error: null,
      });

      try {
        const data = await translateWordInContext({
          word,
          lineText,
          songTitle: track.title,
          artist: track.artist,
        });
        setWordPopover({
          word,
          lineText,
          loading: false,
          data,
          error: null,
        });
      } catch (err) {
        setWordPopover({
          word,
          lineText,
          loading: false,
          data: null,
          error: err instanceof Error ? err.message : 'Tarjima qilib bo‘lmadi',
        });
      }
    },
    [track.title, track.artist],
  );

  const handleOpenLineInfo = useCallback((line: LyricLine) => {
    setWordPopover(null);
    setSelectedLineInfo(line);
  }, []);

  const isWordSaved = (word: string) =>
    vocabulary.some((v) => v.word.toLowerCase() === word.toLowerCase());

  const handleSavePopoverWord = () => {
    if (!wordPopover?.data) return;
    const entry: VocabularyEntry = {
      id: `vocab-${wordPopover.data.word.toLowerCase()}-${Date.now()}`,
      ...wordPopover.data,
      songTitle: track.title,
      artist: track.artist,
      lineText: wordPopover.lineText,
      savedAt: Date.now(),
    };
    onSaveWord(entry);
  };

  const handleAskQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || qaLoading) return;

    const userMsg: SongQaMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
      createdAt: Date.now(),
    };
    setQaMessages((prev) => [...prev, userMsg]);
    setQaInput('');
    setQaError(null);
    setQaLoading(true);

    try {
      const res = await askAiAboutSong({
        track,
        question: q,
        lyricsLines: lines,
      });
      const aiMsg: SongQaMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: res.answerUz,
        sources: res.sources,
        providerLabel: res.providerLabel,
        createdAt: Date.now(),
      };
      setQaMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      setQaError(
        err instanceof Error ? err.message : 'AI javobini olishda xatolik yuz berdi.',
      );
    } finally {
      setQaLoading(false);
    }
  };

  const segments: Array<{ id: LyricsViewMode; label: string }> = [
    { id: 'original', label: 'Original' },
    { id: 'bilingual', label: 'Tarjima' },
    { id: 'analysis', label: "Tahlil & Ma'no" },
    { id: 'qa', label: 'AI Savol-Javob' },
  ];

  return (
    <div className="relative flex flex-col h-full min-h-0">
      {/* Segmented Control Header (Single-Row Scrollable on narrow viewports) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10 shrink-0">
        <div
          role="tablist"
          aria-label="Matn va AI rejimlari"
          className="flex flex-nowrap items-center p-1 rounded-xl bg-white/[0.06] border border-white/8 overflow-x-auto max-w-full"
        >
          {segments.map((seg) => {
            const active = viewMode === seg.id;
            return (
              <button
                key={seg.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => onChangeViewMode(seg.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-zinc-950 shadow-sm'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                {seg.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs text-zinc-400">
          {analysis?.isSynced && <span>Sinxron matn</span>}
          {analysis?.language &&
            analysis.language !== 'Aniqlanmoqda' &&
            analysis.language !== 'Noma’lum' && (
              <>
                {analysis.isSynced && <span aria-hidden="true">·</span>}
                <span>{analysis.language}</span>
              </>
            )}
        </div>
      </div>

      {/* Main Scrollable Viewport */}
      <div
        ref={scrollContainerRef}
        onWheel={handleManualScrollIntent}
        onTouchStart={handleManualScrollIntent}
        onTouchMove={handleManualScrollIntent}
        data-testid="lyrics-scroll-container"
        className="relative flex-1 min-h-0 overflow-y-auto py-5 pr-2"
      >
        {/* Fast Lyrics Loading Skeleton */}
        {isLyricsLoading && lines.length === 0 && viewMode !== 'qa' && (
          <div className="space-y-5 py-3" aria-live="polite">
            <p className="text-sm text-zinc-300">Sinxron matn qidirilmoqda...</p>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="space-y-2 animate-pulse">
                <div
                  className="h-6 rounded-lg bg-white/10"
                  style={{ width: `${55 + ((i * 13) % 35)}%` }}
                />
              </div>
            ))}
          </div>
        )}

        {/* No Lyrics Yet in Fast Lookup -> On-Demand AI Lyrics Discovery Button */}
        {!isLyricsLoading && lines.length === 0 && (viewMode === 'original' || viewMode === 'bilingual') && (
          <div className="flex flex-col items-center justify-center text-center py-12 px-4 space-y-4">
            <p className="text-base font-semibold text-white">
              Tezkor matn bazasida bu qo‘shiq matni topilmadi
            </p>
            <p className="text-sm text-zinc-400 max-w-md">
              Qo‘shiqni bemalol tinglashingiz mumkin. Istasangiz AI yordamida matn va o‘zbekcha tarjimani qidirib topamiz yoki AI Savol-Javobda ma’nosini so‘rang.
            </p>
            {aiError && <p className="text-xs text-rose-400">{aiError}</p>}
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onRequestAi(true)}
                disabled={isAiLoading}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 disabled:opacity-60 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
              >
                {isAiLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>AI izlamoqda...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                    <span>AI bilan matn va tarjima topish</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => onChangeViewMode('qa')}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white font-medium text-sm transition-colors inline-flex items-center gap-2 whitespace-nowrap"
              >
                <MessageSquare className="w-4 h-4" aria-hidden="true" />
                <span>AI’dan so‘rash</span>
              </button>
            </div>
          </div>
        )}

        {/* VIEW MODE 1 & 2: Original & Tarjima */}
        {(viewMode === 'original' || viewMode === 'bilingual') && lines.length > 0 && (
          <div className="space-y-4 pb-28">
            {/* On-Demand Translation Banner when user switches to Tarjima and hasn't requested AI yet */}
            {viewMode === 'bilingual' && !hasTranslation && (
              <div className="rounded-2xl bg-white/[0.06] border border-white/12 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-white">
                    O‘zbekcha qatorbay tarjima tayyor emas
                  </p>
                  <p className="text-xs text-zinc-400">
                    Tugmani bosing — bepul AI va tezkor tarjimon barcha qatorlarni o‘zbek tiliga o‘giradi va saqlab qo‘yadi.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRequestAi(false)}
                  disabled={isAiLoading}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white text-zinc-950 font-semibold text-xs sm:text-sm hover:bg-zinc-200 disabled:opacity-60 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  {isAiLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Tarjima qilinmoqda...</span>
                    </>
                  ) : (
                    <>
                      <Languages className="w-4 h-4" aria-hidden="true" />
                      <span>O‘zbekchaga tarjima qilish</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {aiError && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.05] border border-white/10 px-4 py-2.5 text-xs text-zinc-300">
                <span>{aiError}</span>
                <button
                  type="button"
                  onClick={() => onRequestAi(true)}
                  className="text-white font-medium underline underline-offset-2 whitespace-nowrap"
                >
                  Qayta urinish
                </button>
              </div>
            )}

            <p className="text-xs text-zinc-500">
              {analysis?.isSynced
                ? 'Qatorni bosib o‘sha soniyaga o‘ting · So‘zni bosib darhol tarjima qiling'
                : 'Istalgan so‘zni bosib o‘zbekcha tarjimasini ko‘ring va lug‘atga saqlang'}
            </p>

            {lines.map((line, index) => {
              const isActive = analysis?.isSynced ? index === activeIndex : false;
              const isDimmed = Boolean(analysis?.isSynced && activeIndex >= 0 && !isActive);

              return (
                <LyricRow
                  key={line.id}
                  line={line}
                  tokens={tokenizedLines[index] ?? []}
                  isActive={isActive}
                  isDimmed={isDimmed}
                  showTranslation={viewMode === 'bilingual'}
                  onSeek={onSeek}
                  onWordClick={handleWordClick}
                  onLineInfo={handleOpenLineInfo}
                  registerRef={registerLineRef}
                />
              );
            })}
          </div>
        )}

        {/* VIEW MODE 3: On-Demand Tahlil & Ma'no */}
        {viewMode === 'analysis' && (
          <div className="space-y-6 pb-16">
            {isAiLoading ? (
              <div className="space-y-4 py-4 animate-pulse">
                <p className="text-sm text-zinc-300 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>AI qo‘shiqning chuqur ma’nosi, tarixi va metaforalarini tahlil qilmoqda...</span>
                </p>
                <div className="h-24 rounded-2xl bg-white/[0.06]" />
                <div className="h-32 rounded-2xl bg-white/[0.06]" />
              </div>
            ) : !hasDeepAnalysis ? (
              <div className="py-12 text-center space-y-4">
                <p className="text-base font-semibold text-white">
                  Qo‘shiq ma’nosi va tarixini AI orqali bilib oling
                </p>
                <p className="text-sm text-zinc-400 max-w-md mx-auto">
                  Bir bosishda qo‘shiqning falsafiy ma’nosi, yaratilish tarixi, sleng va metaforalari hamda to‘liq o‘zbekcha tarjimasi tayyorlanadi.
                </p>
                {aiError && <p className="text-xs text-rose-400">{aiError}</p>}
                <button
                  type="button"
                  onClick={() => onRequestAi(false)}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  <span>AI tahlil va tarjimani boshlash</span>
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                  {analysis?.moodTags && analysis.moodTags.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-zinc-500">Kayfiyat:</span>
                      {analysis.moodTags.map((tag, i) => (
                        <span key={tag} className="inline-flex items-center gap-2 text-zinc-200">
                          <span>{tag}</span>
                          {i < analysis.moodTags.length - 1 && (
                            <span className="text-zinc-600" aria-hidden="true">·</span>
                          )}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span />
                  )}

                  <div className="flex items-center gap-3">
                    {analysis?.aiProvider && (
                      <span className="text-zinc-500">{analysis.aiProvider}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => onRequestAi(true)}
                      className="text-zinc-300 hover:text-white inline-flex items-center gap-1 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Yangilash</span>
                    </button>
                  </div>
                </div>

                {analysis?.summaryUz && (
                  <section className="space-y-2">
                    <h3 className="text-sm font-semibold text-zinc-400">Qisqacha mazmuni</h3>
                    <p className="text-base sm:text-lg text-white leading-relaxed font-medium">
                      {analysis.summaryUz}
                    </p>
                  </section>
                )}

                {analysis?.deepMeaningUz && (
                  <section className="space-y-2 pt-5 border-t border-white/10">
                    <h3 className="text-sm font-semibold text-zinc-400">
                      Chuqur ma’no va falsafa
                    </h3>
                    <p className="text-sm sm:text-base text-zinc-200 leading-relaxed whitespace-pre-line">
                      {analysis.deepMeaningUz}
                    </p>
                  </section>
                )}

                {analysis?.backstoryUz && (
                  <section className="space-y-2 pt-5 border-t border-white/10">
                    <h3 className="text-sm font-semibold text-zinc-400">Yaratilish tarixi</h3>
                    <p className="text-sm sm:text-base text-zinc-300 leading-relaxed whitespace-pre-line">
                      {analysis.backstoryUz}
                    </p>
                  </section>
                )}

                {analysis?.keyMetaphors && analysis.keyMetaphors.length > 0 && (
                  <section className="space-y-3 pt-5 border-t border-white/10">
                    <h3 className="text-sm font-semibold text-zinc-400">
                      Sleng, metafora va iboralar
                    </h3>
                    <div className="divide-y divide-white/8">
                      {analysis.keyMetaphors.map((item, idx) => (
                        <div key={idx} className="py-3 first:pt-0">
                          <p className="text-sm font-semibold text-white">“{item.phrase}”</p>
                          <p className="text-sm text-zinc-300 mt-1 leading-relaxed">
                            {item.meaningUz}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {analysis?.groundingSources && analysis.groundingSources.length > 0 && (
                  <section className="space-y-2 pt-5 border-t border-white/10">
                    <h3 className="text-xs font-semibold text-zinc-500">Manbalar</h3>
                    <ul className="space-y-1.5">
                      {analysis.groundingSources.map((src, idx) => (
                        <li key={idx}>
                          <a
                            href={src.uri}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate max-w-md">{src.title}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}
          </div>
        )}

        {/* VIEW MODE 4: Interactive On-Demand AI Savol-Javob (Music & Info Assistant) */}
        {viewMode === 'qa' && (
          <div className="flex flex-col h-full min-h-[340px] justify-between gap-4 pb-2">
            <div className="space-y-4">
              {qaMessages.length === 0 && (
                <div className="space-y-4 py-2">
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-white">
                      “{track.title}” haqida AI’dan istalgan narsani so‘rang
                    </h3>
                    <p className="text-xs sm:text-sm text-zinc-400">
                      Qo‘shiq ma’nosi, tarjimasi, ijrochi tarixi yoki qidirgan ma’lumotlaringizni o‘zbek tilida topib beradi.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {QUICK_QA_PROMPTS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void handleAskQuestion(q)}
                        disabled={qaLoading}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs sm:text-sm text-zinc-200 hover:text-white transition-colors text-left"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {qaMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed space-y-2 ${
                      msg.role === 'user'
                        ? 'bg-white text-zinc-950 font-medium'
                        : 'bg-white/[0.06] border border-white/10 text-zinc-100'
                    }`}
                  >
                    <p className="whitespace-pre-line">{msg.text}</p>
                    {msg.sources && msg.sources.length > 0 && (
                      <div className="pt-2 border-t border-white/10 space-y-1">
                        {msg.sources.map((src, i) => (
                          <a
                            key={i}
                            href={src.uri}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">{src.title}</span>
                          </a>
                        ))}
                      </div>
                    )}
                    {msg.providerLabel && (
                      <p className="text-[11px] text-zinc-500">{msg.providerLabel}</p>
                    )}
                  </div>
                </div>
              ))}

              {qaLoading && (
                <div className="flex items-center gap-2 text-xs text-zinc-400 px-1">
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>AI ma’lumot qidirmoqda va o‘zbekcha javob yozmoqda...</span>
                </div>
              )}

              {qaError && <p className="text-xs text-rose-400 px-1">{qaError}</p>}
            </div>

            {/* Sticky Question Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAskQuestion(qaInput);
              }}
              className="sticky bottom-0 pt-2 bg-gradient-to-t from-[#13141a] via-[#13141a]/95 to-transparent"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={qaInput}
                  onChange={(e) => setQaInput(e.target.value)}
                  placeholder="Masalan: Bu qo‘shiq kimga bag‘ishlangan?"
                  aria-label="Qo‘shiq haqida AI’ga savol yozish"
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-white/[0.08] border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                />
                <button
                  type="submit"
                  disabled={!qaInput.trim() || qaLoading}
                  className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-1.5 shrink-0"
                  aria-label="Savolni yuborish"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">So‘rash</span>
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Floating Glassmorphic "Hozirgi qatorga qaytish" Sync Pill Button */}
      <AnimatePresence>
        {isManualScroll && (viewMode === 'original' || viewMode === 'bilingual') && activeIndex >= 0 && (
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.16 }}
            className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20"
          >
            <button
              type="button"
              onClick={handleSnapBackToActive}
              className="glass-elevated min-h-[44px] px-4 py-2 rounded-full text-xs sm:text-sm font-semibold text-white shadow-xl hover:bg-white/20 transition-colors flex items-center gap-2 whitespace-nowrap"
            >
              <Compass className="w-4 h-4" aria-hidden="true" />
              <span>Hozirgi qatorga qaytish</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Line Analysis Glass Popover / Bottom Sheet */}
      <AnimatePresence>
        {selectedLineInfo && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.16 }}
            className="absolute inset-x-0 bottom-3 z-30 glass-elevated rounded-2xl p-4 sm:p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <p className="text-xs text-zinc-400">Qator tahlili</p>
                <p className="text-sm sm:text-base font-semibold text-white">
                  “{selectedLineInfo.text}”
                </p>
                {selectedLineInfo.translationUz && (
                  <p className="text-sm text-zinc-200">{selectedLineInfo.translationUz}</p>
                )}
                {selectedLineInfo.explanationUz ? (
                  <p className="text-xs sm:text-sm text-zinc-300 pt-1 leading-relaxed">
                    {selectedLineInfo.explanationUz}
                  </p>
                ) : (
                  <p className="text-xs text-zinc-400 pt-1">
                    Ushbu qatorning ma’nosi to‘g‘ridan-to‘g‘ri berilgan.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedLineInfo(null)}
                className="min-h-[40px] min-w-[40px] rounded-full bg-white/8 hover:bg-white/16 flex items-center justify-center text-zinc-300 shrink-0"
                aria-label="Qator tahlilini yopish"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Interactive Word Translation Popover ("Mening lug'atim") */}
      <AnimatePresence>
        {wordPopover && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.16 }}
            className="absolute inset-x-0 bottom-3 z-30 glass-elevated rounded-2xl p-4 sm:p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <span className="text-base font-bold text-white">{wordPopover.word}</span>
                  {wordPopover.data?.partOfSpeechUz && (
                    <span className="text-xs text-zinc-400">
                      {wordPopover.data.partOfSpeechUz}
                    </span>
                  )}
                </div>

                {wordPopover.loading && (
                  <p className="text-xs text-zinc-400">Kontekst bo‘yicha tarjima qilinmoqda...</p>
                )}

                {wordPopover.error && (
                  <p className="text-xs text-rose-400">{wordPopover.error}</p>
                )}

                {wordPopover.data && (
                  <>
                    <p className="text-sm font-semibold text-white">
                      {wordPopover.data.translationUz}
                    </p>
                    <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                      {wordPopover.data.contextMeaningUz}
                    </p>
                    {wordPopover.data.exampleUz && (
                      <p className="text-xs text-zinc-400 italic">
                        Misol: {wordPopover.data.exampleUz}
                      </p>
                    )}

                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={handleSavePopoverWord}
                        disabled={isWordSaved(wordPopover.data.word)}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-white text-zinc-950 font-semibold text-xs hover:bg-zinc-200 disabled:bg-white/15 disabled:text-zinc-300 transition-colors inline-flex items-center gap-1.5"
                      >
                        {isWordSaved(wordPopover.data.word) ? (
                          <>
                            <BookmarkCheck className="w-4 h-4" aria-hidden="true" />
                            <span>Lug‘atda saqlangan</span>
                          </>
                        ) : (
                          <>
                            <BookmarkPlus className="w-4 h-4" aria-hidden="true" />
                            <span>Lug‘atga saqlash</span>
                          </>
                        )}
                      </button>
                    </div>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setWordPopover(null)}
                className="min-h-[40px] min-w-[40px] rounded-full bg-white/8 hover:bg-white/16 flex items-center justify-center text-zinc-300 shrink-0"
                aria-label="So‘z tarjimasini yopish"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
