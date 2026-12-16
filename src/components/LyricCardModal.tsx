import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Download, Image as ImageIcon, X } from 'lucide-react';
import type { AmbientPalette, LyricLine, Track } from '../types/music';
import { renderLyricCardToCanvas } from '../utils/lyricCardCanvas';

interface LyricCardModalProps {
  open: boolean;
  onClose: () => void;
  track: Track | null;
  lines: LyricLine[];
  palette: AmbientPalette;
}

export function LyricCardModal({
  open,
  onClose,
  track,
  lines,
  palette,
}: LyricCardModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [includeTranslation, setIncludeTranslation] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  // Initialize with first 2 lines when opened
  useEffect(() => {
    if (open && lines.length > 0) {
      setSelectedIds(lines.slice(0, Math.min(2, lines.length)).map((l) => l.id));
    }
  }, [open, track?.id, lines.length]);

  const selectedLines = useMemo(
    () => lines.filter((l) => selectedIds.includes(l.id)),
    [lines, selectedIds],
  );

  useEffect(() => {
    if (!open || !track || !canvasRef.current) return;
    let cancelled = false;
    const render = async () => {
      if (!canvasRef.current || cancelled) return;
      await renderLyricCardToCanvas(canvasRef.current, {
        track,
        selectedLines:
          selectedLines.length > 0
            ? selectedLines
            : [{ id: 'empty', time: null, text: track.title }],
        includeTranslation,
        palette,
        scale: 0.45,
      });
    };
    void render();
    return () => {
      cancelled = true;
    };
  }, [open, track?.id, selectedLines, includeTranslation, palette.primary, palette.secondary]);

  const toggleLine = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) return prev; // keep at least 1 line
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), id];
      }
      return [...prev, id];
    });
  };

  const handleDownload = async () => {
    if (!track) return;
    setIsExporting(true);
    try {
      const exportCanvas = document.createElement('canvas');
      await renderLyricCardToCanvas(exportCanvas, {
        track,
        selectedLines:
          selectedLines.length > 0
            ? selectedLines
            : [{ id: 'empty', time: null, text: track.title }],
        includeTranslation,
        palette,
        scale: 1,
      });
      const dataUrl = exportCanvas.toDataURL('image/png');
      const link = document.createElement('a');
      const safeName = `${track.artist}-${track.title}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-');
      link.download = `audio-visual-${safeName}.png`;
      link.href = dataUrl;
      link.click();
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && track && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/75 backdrop-blur-md p-0 md:p-6"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="lyric-card-title"
            initial={{ y: 32, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 24, opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="glass-elevated w-full max-w-4xl rounded-t-3xl md:rounded-3xl p-6 safe-bottom max-h-[92dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-4 mb-5">
              <div className="flex items-center gap-3">
                <ImageIcon className="w-5 h-5 text-white/80" aria-hidden="true" />
                <div>
                  <h2 id="lyric-card-title" className="text-lg font-semibold text-white">
                    9:16 Matn kartasi yaratish
                  </h2>
                  <p className="text-xs text-zinc-400">
                    1 tadan 4 tagacha qatorni tanlang ({selectedIds.length}/4 tanlandi)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] rounded-full bg-white/8 hover:bg-white/16 flex items-center justify-center text-zinc-300 hover:text-white transition-colors"
                aria-label="Matn kartasi oynasini yopish"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              {/* Line selector */}
              <div className="md:col-span-7 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-400">Qatorlarni tanlang</span>
                  <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeTranslation}
                      onChange={(e) => setIncludeTranslation(e.target.checked)}
                      className="rounded border-white/20 bg-white/10 accent-white"
                    />
                    <span>O‘zbekcha tarjimani qo‘shish</span>
                  </label>
                </div>

                <div className="max-h-72 md:max-h-[420px] overflow-y-auto space-y-1.5 pr-1">
                  {lines.length === 0 ? (
                    <p className="text-sm text-zinc-400 py-8 text-center">
                      Karta yaratish uchun avval qo‘shiq matni yuklanishi kerak.
                    </p>
                  ) : (
                    lines.map((line) => {
                      const active = selectedIds.includes(line.id);
                      return (
                        <button
                          key={line.id}
                          type="button"
                          onClick={() => toggleLine(line.id)}
                          className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-all flex items-start justify-between gap-3 ${
                            active
                              ? 'bg-white/14 border-white/30 text-white'
                              : 'bg-white/[0.03] border-white/6 text-zinc-300 hover:bg-white/[0.07]'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium leading-snug">{line.text}</p>
                            {line.translationUz && (
                              <p className="text-xs text-zinc-400 mt-0.5 leading-snug">
                                {line.translationUz}
                              </p>
                            )}
                          </div>
                          <span
                            className={`mt-0.5 shrink-0 w-5 h-5 rounded-full flex items-center justify-center border ${
                              active
                                ? 'bg-white text-zinc-950 border-white'
                                : 'border-white/25 text-transparent'
                            }`}
                          >
                            <Check className="w-3 h-3" aria-hidden="true" />
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* 9:16 Canvas Live Preview */}
              <div className="md:col-span-5 flex flex-col items-center gap-4">
                <div className="w-full max-w-[260px] aspect-[9/16] rounded-2xl overflow-hidden border border-white/15 shadow-2xl bg-zinc-950">
                  <canvas
                    ref={canvasRef}
                    data-testid="lyric-card-canvas"
                    className="w-full h-full object-contain block"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={isExporting || selectedLines.length === 0}
                  className="w-full max-w-[260px] min-h-[44px] px-5 py-2.5 rounded-xl bg-white text-zinc-950 font-semibold text-sm hover:bg-zinc-200 disabled:opacity-50 transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>PNG yuklab olish</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
