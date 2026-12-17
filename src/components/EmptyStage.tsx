import type { TargetedMouseEvent } from 'preact';
import veloxLogo from '../assets/logo.webp';
import type { HistoryEntry } from '../storage';
import { CheckIcon, FilmIcon, FolderOpenIcon, MusicNoteIcon } from './Icons';

interface EmptyStageProps {
  history: HistoryEntry[];
  selectedIds: Set<string>;
  onOpenFile: () => void;
  onSelectHistory: (entry: HistoryEntry) => void;
  onToggleSelected: (id: string) => void;
  onOpenHistoryDrawer: () => void;
  onContextMenuHistoryItem: (e: TargetedMouseEvent<HTMLElement>, entry: HistoryEntry) => void;
}

export function EmptyStage({
  history,
  selectedIds,
  onOpenFile,
  onSelectHistory,
  onToggleSelected,
  onOpenHistoryDrawer,
  onContextMenuHistoryItem,
}: EmptyStageProps) {
  const recentItems = history.slice(0, 4);

  return (
    <div className="relative w-full max-w-3xl px-5 sm:px-8 pt-6 pb-28 max-h-full overflow-y-auto velox-scroll flex flex-col items-center text-center">
      {/* Subtle studio stage radial vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_55%_45%_at_50%_40%,rgba(56,189,248,0.06),transparent_70%)]"
      />

      <img
        src={veloxLogo}
        alt="Velox Player"
        width={192}
        height={192}
        {...({ fetchpriority: 'high' } as Record<string, string>)}
        draggable={false}
        className="relative w-40 sm:w-48 h-auto object-contain select-none"
      />

      <h1 className="relative mt-4 text-2xl sm:text-3xl font-semibold tracking-[-0.01em] text-ink-bright text-balance">
        Arrastra un video o audio
      </h1>

      <p className="relative mt-2 max-w-md text-caption sm:text-sm text-ink-soft leading-relaxed">
        Reproducción local sin latencia, compresor transparente de 0 dB y conversión directa.
      </p>

      <div className="relative mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={onOpenFile}
          className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-label font-semibold text-zinc-950 shadow-lg transition-colors duration-150 hover:bg-sky-300 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          <FolderOpenIcon className="size-4" />
          <span>Abrir archivo…</span>
        </button>

        {history.length > 0 && (
          <button
            type="button"
            onClick={onOpenHistoryDrawer}
            className="inline-flex items-center gap-2 rounded-xl bg-white/6 border border-border-strong px-4 py-2.5 text-label font-medium text-ink-primary transition-colors duration-150 hover:bg-white/10 hover:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <span>Ver historial ({history.length})</span>
          </button>
        )}
      </div>

      {recentItems.length > 0 ? (
        <section
          aria-label="Archivos recientes"
          className="relative mt-8 w-full max-w-2xl text-left border-t border-border-subtle pt-5"
        >
          <div className="flex items-center justify-between px-1 mb-2.5">
            <h2 className="text-micro font-semibold text-ink-soft">Recientes</h2>
            <span className="text-tiny text-ink-subtle tabular-nums">
              Clic derecho para convertir
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {recentItems.map((entry) => {
              const isSelected = selectedIds.has(entry.id);
              return (
                <button
                  key={entry.id}
                  type="button"
                  data-selected={isSelected ? 'true' : 'false'}
                  aria-label={isSelected ? `${entry.title} (seleccionado)` : entry.title}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey || e.shiftKey) {
                      e.preventDefault();
                      onToggleSelected(entry.id);
                      return;
                    }
                    onSelectHistory(entry);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onContextMenuHistoryItem(e, entry);
                  }}
                  className={`group relative overflow-hidden flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    isSelected
                      ? 'bg-sky-400/16 border-sky-400/65 text-white shadow-[0_0_0_1px_rgba(56,189,248,0.2)]'
                      : 'bg-panel/80 border-border-subtle hover:bg-white/7 hover:border-border-strong'
                  }`}
                >
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-sky-400"
                    />
                  )}
                  <span
                    className={`size-8.5 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-sky-400 text-zinc-950 shadow-sm'
                        : 'bg-white/6 text-ink-soft group-hover:text-sky-300'
                    }`}
                  >
                    {isSelected ? (
                      <CheckIcon className="size-4" />
                    ) : entry.isAudio ? (
                      <MusicNoteIcon className="size-4" />
                    ) : (
                      <FilmIcon className="size-4" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-label ${
                        isSelected ? 'font-semibold text-white' : 'font-medium text-ink-primary'
                      }`}
                    >
                      {entry.title}
                    </span>
                    <span
                      className={`block truncate text-tiny ${
                        isSelected ? 'text-sky-200/80' : 'text-ink-subtle'
                      }`}
                    >
                      {entry.subtitle}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="relative mt-8 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-micro text-ink-subtle">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <kbd className="rounded-md bg-white/6 border border-border-subtle px-1.5 py-0.5 font-mono text-tiny text-ink-btn">
              Space
            </kbd>
            <span>Pausa</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <kbd className="rounded-md bg-white/6 border border-border-subtle px-1.5 py-0.5 font-mono text-tiny text-ink-btn">
              ← / →
            </kbd>
            <span>Saltar ±5 s</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <kbd className="rounded-md bg-white/6 border border-border-subtle px-1.5 py-0.5 font-mono text-tiny text-ink-btn">
              O
            </kbd>
            <span>Abrir</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <kbd className="rounded-md bg-white/6 border border-border-subtle px-1.5 py-0.5 font-mono text-tiny text-ink-btn">
              H
            </kbd>
            <span>Historial</span>
          </span>
        </div>
      )}
    </div>
  );
}
