import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type { EqPresetId } from '../types/music';
import { EQ_FREQUENCIES, EQ_PRESETS } from '../utils/lyricsSync';

interface EqualizerModalProps {
  open: boolean;
  onClose: () => void;
  presetId: EqPresetId;
  gains: number[];
  eqActive: boolean;
  eqBypassReason: string | null;
  onSelectPreset: (presetId: EqPresetId) => void;
  onChangeBand: (bandIndex: number, gainDb: number) => void;
}

function formatFreq(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

export function EqualizerModal({
  open,
  onClose,
  presetId,
  gains,
  eqActive,
  eqBypassReason,
  onSelectPreset,
  onChangeBand,
}: EqualizerModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70 backdrop-blur-md p-0 md:p-6"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="eq-modal-title"
            initial={{ y: 32, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 24, opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="glass-elevated w-full max-w-2xl rounded-t-3xl md:rounded-3xl p-4 sm:p-6 safe-bottom max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-3 mb-4 sm:mb-5">
              <div className="flex items-center gap-3 min-w-0">
                <SlidersHorizontal className="w-5 h-5 text-white/80 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <h2 id="eq-modal-title" className="text-base sm:text-lg font-semibold text-white">
                    10-polosali ekvalayzer
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {eqActive
                      ? 'Web Audio API faol — tovush real vaqtda sozlanmoqda'
                      : eqBypassReason || 'Flat (Tekis) holatda — fon ijrosi uchun asosiy pleyer faol'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectPreset('flat')}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  aria-label="Ekvalayzerni tekis holatga qaytarish"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Tiklash</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] min-w-[44px] rounded-full bg-white/8 hover:bg-white/16 flex items-center justify-center text-zinc-300 hover:text-white transition-colors"
                  aria-label="Ekvalayzerni yopish"
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* 10 Presets Grid */}
            <div className="mb-6">
              <p className="text-xs text-zinc-400 mb-2.5">Tayyor sozlamalar (10 ta)</p>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {EQ_PRESETS.map((preset) => {
                  const active = preset.id === presetId;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onSelectPreset(preset.id)}
                      className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-medium transition-all whitespace-nowrap truncate ${
                        active
                          ? 'bg-white text-zinc-950 shadow-sm'
                          : 'bg-white/6 text-zinc-300 hover:bg-white/12 hover:text-white'
                      }`}
                    >
                      {preset.labelUz}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 10-Band Visual Sliders */}
            <div className="rounded-2xl bg-black/35 border border-white/8 p-3 sm:p-5">
              <div className="grid grid-cols-5 sm:grid-cols-10 gap-2.5 sm:gap-2">
                {EQ_FREQUENCIES.map((freq, idx) => {
                  const val = gains[idx] ?? 0;
                  return (
                    <div key={freq} className="flex flex-col items-center gap-1.5 sm:gap-2">
                      <span className="text-[11px] font-mono tabular-nums text-zinc-300">
                        {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
                      </span>
                      <div className="h-20 sm:h-28 flex items-center justify-center">
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={val}
                          onChange={(e) => onChangeBand(idx, Number(e.target.value))}
                          aria-label={`${formatFreq(freq)} Hz diapazoni`}
                          className="audio-range w-20 sm:w-24 -rotate-90 origin-center"
                        />
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                        {formatFreq(freq)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
