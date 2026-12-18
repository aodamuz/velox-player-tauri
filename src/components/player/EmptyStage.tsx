import type { TargetedMouseEvent } from 'preact';
import { useMemo } from 'preact/hooks';
import veloxLogo from '../../assets/logo.webp';
import type { HistoryEntry } from '../../storage';
import { CheckIcon, ConvertIcon, FilmIcon, FolderOpenIcon, MusicNoteIcon, TrashIcon } from '../Icons';
import { pure } from '../pure';

interface EmptyStageProps {
  history: HistoryEntry[];
  selectedIds: Set<string>;
  showFloatingHistoryButton?: boolean;
  onOpenFile: () => void;
  onConvertFile: () => void;
  onSelectHistory: (entry: HistoryEntry) => void;
  onToggleSelected: (id: string) => void;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
  onClearHistory: () => void;
  onOpenHistoryDrawer: () => void;
  onContextMenuHistoryItem: (e: TargetedMouseEvent<HTMLElement>, entry: HistoryEntry) => void;
}

function EmptyStageInner({
  history,
  selectedIds,
  showFloatingHistoryButton = false,
  onOpenFile,
  onConvertFile,
  onSelectHistory,
  onToggleSelected,
  onClearSelection,
  onDeleteSelected,
  onClearHistory,
  onOpenHistoryDrawer,
  onContextMenuHistoryItem,
}: EmptyStageProps) {
  const recentItems = useMemo(() => history.slice(0, 4), [history]);
  const selectedCount = useMemo(
    () => history.filter((h) => selectedIds.has(h.id)).length,
    [history, selectedIds],
  );

  return (
    <div
      className={`relative size-full overflow-y-auto velox-scroll flex flex-col items-center px-5 sm:px-8 pb-6 sm:py-8 ${
        showFloatingHistoryButton ? 'pt-16' : 'pt-6'
      }`}
    >
      {/* Subtle studio stage radial vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_55%_45%_at_50%_38%,rgba(56,189,248,0.06),transparent_70%)]"
      />

      <div className="relative my-auto w-full max-w-2xl flex flex-col items-center text-center">
        <img
          src={veloxLogo}
          alt="Velox Player"
          width={160}
          height={160}
          decoding="async"
          {...({ fetchpriority: 'high' } as Record<string, string>)}
          draggable={false}
          className="relative w-32 sm:w-36 md:w-40 h-auto object-contain select-none"
        />

        <h1 className="relative mt-3 text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-ink-bright text-balance">
          Arrastra un video o audio
        </h1>

        <p className="relative mt-1.5 max-w-md text-sm text-ink-soft leading-relaxed">
          Reproducción local sin latencia, nivelador de volumen transparente y conversión directa.
        </p>

        <div className="relative mt-5 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onOpenFile}
            className="inline-flex items-center gap-2 min-h-10.5 rounded-xl bg-white px-5 py-2.5 text-label font-semibold text-zinc-950 shadow-lg transition-colors duration-75 hover:bg-sky-300 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            <FolderOpenIcon className="size-4" />
            <span>Abrir archivo…</span>
          </button>

          <button
            type="button"
            onClick={onConvertFile}
            className="inline-flex items-center gap-2 min-h-10.5 rounded-xl bg-white/[0.06] border border-border-strong px-4 py-2.5 text-label font-medium text-ink-primary transition-colors duration-75 hover:bg-white/[0.11] hover:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <ConvertIcon className="size-4 text-sky-400" />
            <span>Convertir archivo…</span>
          </button>

          {history.length > 0 && (
            <button
              type="button"
              onClick={onOpenHistoryDrawer}
              className="inline-flex items-center gap-2 min-h-10.5 rounded-xl bg-white/[0.06] border border-border-strong px-4 py-2.5 text-label font-medium text-ink-primary transition-colors duration-75 hover:bg-white/[0.11] hover:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <span>Ver historial ({history.length})</span>
            </button>
          )}
        </div>

        {recentItems.length > 0 && (
          <section
            aria-label="Archivos recientes"
            className="relative mt-7 w-full text-left border-t border-border-subtle pt-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 mb-2.5">
              <h2 className="text-micro font-semibold text-ink-soft">
                {selectedCount > 0 ? `Recientes · ${selectedCount} sel.` : 'Recientes'}
              </h2>
              <div className="flex items-center gap-2.5 shrink-0">
                {selectedCount > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={onClearSelection}
                      className="text-micro font-medium text-ink-soft hover:text-white transition-colors duration-75 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded px-1.5 py-0.5"
                    >
                      Deseleccionar
                    </button>
                    <button
                      type="button"
                      onClick={onDeleteSelected}
                      className="inline-flex items-center gap-1 text-micro font-semibold text-rose-300 hover:text-rose-200 transition-colors duration-75 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 rounded px-1.5 py-0.5"
                    >
                      <TrashIcon className="size-3.5" />
                      <span>Eliminar ({selectedCount})</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onClearHistory}
                      className="text-micro font-medium text-ink-subtle hover:text-rose-300 transition-colors duration-75 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 rounded px-1 py-0.5"
                    >
                      Limpiar historial
                    </button>
                    {history.length > 4 && (
                      <button
                        type="button"
                        onClick={onOpenHistoryDrawer}
                        className="text-micro font-medium text-ink-subtle hover:text-sky-300 transition-colors duration-75 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded px-1 py-0.5"
                      >
                        Ver todos
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {recentItems.map((entry) => (
                <RecentItemCard
                  key={entry.id}
                  entry={entry}
                  isSelected={selectedIds.has(entry.id)}
                  onSelectHistory={onSelectHistory}
                  onToggleSelected={onToggleSelected}
                  onContextMenuHistoryItem={onContextMenuHistoryItem}
                />
              ))}
            </div>
          </section>
        )}

        <div
          className={`relative flex-wrap items-center justify-center gap-x-4 gap-y-2 text-micro text-ink-subtle ${
            recentItems.length > 0 ? 'mt-5 hidden sm:flex' : 'mt-7 flex'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <kbd className="rounded-md bg-white/[0.06] border border-border-subtle px-1.5 py-0.5 font-mono text-tiny text-ink-btn">
              Space
            </kbd>
            <span>Pausa</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <kbd className="rounded-md bg-white/[0.06] border border-border-subtle px-1.5 py-0.5 font-mono text-tiny text-ink-btn">
              ← / →
            </kbd>
            <span>Saltar ±5 s</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <kbd className="rounded-md bg-white/[0.06] border border-border-subtle px-1.5 py-0.5 font-mono text-tiny text-ink-btn">
              O
            </kbd>
            <span>Abrir</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <kbd className="rounded-md bg-white/[0.06] border border-border-subtle px-1.5 py-0.5 font-mono text-tiny text-ink-btn">
              H
            </kbd>
            <span>Historial</span>
          </span>
        </div>
      </div>
    </div>
  );
}

export const EmptyStage = pure(EmptyStageInner);

interface RecentItemCardProps {
  entry: HistoryEntry;
  isSelected: boolean;
  onSelectHistory: (entry: HistoryEntry) => void;
  onToggleSelected: (id: string) => void;
  onContextMenuHistoryItem: (e: TargetedMouseEvent<HTMLElement>, entry: HistoryEntry) => void;
}

const RecentItemCard = pure(function RecentItemCard({
  entry,
  isSelected,
  onSelectHistory,
  onToggleSelected,
  onContextMenuHistoryItem,
}: RecentItemCardProps) {
  return (
    <button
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
      className={`group relative overflow-hidden flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left border transition-colors duration-75 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
        isSelected
          ? 'bg-sky-400/15 border-sky-400/65 text-white'
          : 'bg-surface/85 border-border-subtle hover:bg-white/[0.06] hover:border-border-strong'
      }`}
    >
      <span
        className={`size-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
          isSelected
            ? 'bg-sky-400 text-zinc-950 shadow-sm'
            : 'bg-white/[0.06] text-ink-soft group-hover:text-sky-300'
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
});
