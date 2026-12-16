import { useMemo, useState } from 'react';
import { BookOpen, Search, Trash2 } from 'lucide-react';
import type { VocabularyEntry } from '../types/music';

interface DictionaryViewProps {
  entries: VocabularyEntry[];
  onDeleteEntry: (id: string) => void;
}

export function DictionaryView({ entries, onDeleteEntry }: DictionaryViewProps) {
  const [filter, setFilter] = useState('');

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.word.toLowerCase().includes(q) ||
        e.translationUz.toLowerCase().includes(q) ||
        e.songTitle.toLowerCase().includes(q) ||
        e.artist.toLowerCase().includes(q),
    );
  }, [entries, filter]);

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Mening lug‘atim
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Qo‘shiq matnlaridan saqlab olingan so‘z va iboralar to‘plami.
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-zinc-400">
          {entries.length} ta so‘z
        </span>
      </div>

      {entries.length > 0 && (
        <div className="relative">
          <label htmlFor="vocab-search" className="sr-only">
            Lug‘atdan qidirish
          </label>
          <Search
            className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="vocab-search"
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Saqlangan so‘z yoki qo‘shiq nomi bo‘yicha filtrlash..."
            className="w-full min-h-[46px] pl-11 pr-4 rounded-2xl glass-surface text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
          />
        </div>
      )}

      {entries.length === 0 ? (
        <div className="rounded-3xl glass-surface p-10 sm:p-12 text-center space-y-3">
          <BookOpen className="w-9 h-9 text-zinc-500 mx-auto" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-white">Lug‘atingiz hozircha bo‘sh</h2>
          <p className="text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
            Biror qo‘shiqni ijro eting va sinxron matndagi istalgan so‘zni bosing — kontekstual o‘zbekcha tarjima ochiladi va uni bu yerga saqlashingiz mumkin.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl glass-surface p-8 text-center">
          <p className="text-sm text-zinc-400">“{filter}” bo‘yicha saqlangan so‘z topilmadi.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => (
            <article
              key={item.id}
              className="rounded-2xl glass-surface p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-baseline gap-2.5 flex-wrap">
                      <h3 className="text-lg font-bold text-white">{item.word}</h3>
                      <span className="text-xs text-zinc-400">{item.partOfSpeechUz}</span>
                    </div>
                    <p className="text-sm font-semibold text-zinc-100 mt-0.5">
                      {item.translationUz}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteEntry(item.id)}
                    className="min-h-[40px] min-w-[40px] rounded-xl text-zinc-500 hover:text-rose-400 hover:bg-white/10 flex items-center justify-center shrink-0"
                    aria-label={`"${item.word}" so‘zini lug‘atdan o‘chirish`}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                {item.contextMeaningUz && (
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    {item.contextMeaningUz}
                  </p>
                )}

                {item.exampleUz && (
                  <p className="text-xs text-zinc-400 italic">Misol: {item.exampleUz}</p>
                )}
              </div>

              <div className="pt-3 border-t border-white/[0.07] text-xs text-zinc-500 flex items-center justify-between gap-2">
                <span className="truncate">
                  {item.songTitle} · {item.artist}
                </span>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
