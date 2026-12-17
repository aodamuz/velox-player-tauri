import type { TargetedMouseEvent } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { HistoryEntry } from '../storage';
import { CheckIcon, CloseIcon, FilmIcon, MoreVerticalIcon, MusicNoteIcon } from './Icons';

interface HistoryDrawerProps {
  history: HistoryEntry[];
  currentItemId: string | null;
  selectedIds: Set<string>;
  onSelectEntry: (entry: HistoryEntry) => void;
  onToggleSelected: (id: string) => void;
  onSelectRange: (ids: string[]) => void;
  onToggleSelectAll: () => void;
  onClearSelection: () => void;
  onClose: () => void;
  onContextMenuItem: (e: TargetedMouseEvent<HTMLElement>, entry: HistoryEntry) => void;
  onContextMenuDrawer: (e: TargetedMouseEvent<HTMLElement>) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export function HistoryDrawer({
  history,
  currentItemId,
  selectedIds,
  onSelectEntry,
  onToggleSelected,
  onSelectRange,
  onToggleSelectAll,
  onClearSelection,
  onClose,
  onContextMenuItem,
  onContextMenuDrawer,
  onMouseEnter,
  onMouseLeave,
}: HistoryDrawerProps) {
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const anchorIdRef = useRef<string | null>(null);
  const selectedCount = history.filter((h) => selectedIds.has(h.id)).length;
  const allSelected = history.length > 0 && selectedCount === history.length;

  useEffect(() => {
    const drawerEl = drawerRef.current;
    if (drawerEl && !drawerEl.contains(document.activeElement)) {
      closeBtnRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const handleRowClick = (e: TargetedMouseEvent<HTMLButtonElement>, entry: HistoryEntry, idx: number) => {
    if (e.shiftKey && anchorIdRef.current) {
      e.preventDefault();
      const anchorIdx = history.findIndex((item) => item.id === anchorIdRef.current);
      if (anchorIdx !== -1) {
        const start = Math.min(anchorIdx, idx);
        const end = Math.max(anchorIdx, idx);
        onSelectRange(history.slice(start, end + 1).map((item) => item.id));
        return;
      }
    }

    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      anchorIdRef.current = entry.id;
      onToggleSelected(entry.id);
      return;
    }

    onSelectEntry(entry);
  };

  return (
    <aside
      ref={drawerRef}
      data-velox-drawer="true"
      aria-label="Historial reciente"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenuDrawer(e);
      }}
      className="fixed left-3.5 top-[max(0.875rem,env(safe-area-inset-top))] bottom-[max(6rem,calc(env(safe-area-inset-bottom)+5.25rem))] w-84 max-w-drawer-max rounded-2xl bg-drawer/98 border border-border-strong shadow-2xl flex flex-col z-30"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-border-subtle">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/icon.webp"
            alt=""
            width={20}
            height={20}
            decoding="async"
            aria-hidden="true"
            draggable={false}
            className="size-5 object-contain shrink-0"
          />
          <span className="text-label font-semibold text-ink-primary truncate">
            Historial reciente
          </span>
          <span className="text-micro text-ink-subtle tabular-nums whitespace-nowrap">
            {selectedCount > 0 ? `${selectedCount}/${history.length}` : history.length}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {history.length > 0 && !allSelected && (
            <button
              type="button"
              onClick={onToggleSelectAll}
              className="px-2 py-1 rounded-md text-micro font-medium text-sky-400 hover:bg-white/8 hover:text-sky-300 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Todos
            </button>
          )}
          {selectedCount > 0 && (
            <button
              type="button"
              onClick={onClearSelection}
              className="px-2 py-1 rounded-md text-micro font-medium text-ink-soft hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Limpiar
            </button>
          )}
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Cerrar historial"
            className="size-7 rounded-lg flex items-center justify-center text-ink-soft hover:text-white hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
      </div>

      <div
        role="list"
        className="flex-1 overflow-y-auto velox-scroll px-2.5 py-2 space-y-1.5"
      >
        {history.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-caption font-medium text-ink-soft">
              Aún no hay archivos recientes
            </p>
            <p className="mt-1.5 text-micro text-ink-subtle">
              Abre o arrastra un video o audio para verlo aquí.
            </p>
          </div>
        ) : (
          history.map((entry, idx) => {
            const isCurrent = currentItemId === entry.id;
            const isSelected = selectedIds.has(entry.id);
            return (
              <div
                key={entry.id}
                role="listitem"
                data-history-item-id={entry.id}
                data-selected={isSelected ? 'true' : 'false'}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  anchorIdRef.current = entry.id;
                  onContextMenuItem(e, entry);
                }}
                className={`group relative overflow-hidden flex items-center gap-2 rounded-xl px-2.5 py-2 border transition-colors [content-visibility:auto] [contain-intrinsic-size:auto_56px] ${
                  isSelected
                    ? 'bg-sky-400/16 border-sky-400/65 text-white shadow-[0_0_0_1px_rgba(56,189,248,0.2)]'
                    : isCurrent
                      ? 'bg-white/8 border-white/15 text-ink-bright'
                      : 'border-transparent hover:bg-white/6 hover:border-border-subtle text-ink-item'
                }`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-sky-400"
                  />
                )}

                <button
                  type="button"
                  onClick={(e) => handleRowClick(e, entry, idx)}
                  aria-label={isSelected ? `${entry.title} (seleccionado)` : entry.title}
                  className="min-w-0 flex-1 flex items-center gap-2.5 text-left cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <span
                    className={`size-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-sky-400 text-zinc-950 shadow-sm'
                        : isCurrent
                          ? 'bg-sky-400/20 text-sky-300'
                          : 'bg-white/6 text-ink-soft group-hover:text-ink-primary'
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
                      className={`block truncate text-label leading-drawer-title ${
                        isSelected
                          ? 'font-semibold text-white'
                          : isCurrent
                            ? 'font-medium text-sky-300'
                            : 'font-medium text-ink-item'
                      }`}
                    >
                      {entry.title}
                    </span>
                    <span
                      className={`block truncate text-tiny leading-4 ${
                        isSelected ? 'text-sky-200/80' : 'text-ink-secondary'
                      }`}
                    >
                      {entry.subtitle}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  aria-label={`Acciones para ${entry.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    anchorIdRef.current = entry.id;
                    onContextMenuItem(e, entry);
                  }}
                  className={`size-7 rounded-lg flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    isSelected
                      ? 'text-sky-200 hover:text-white hover:bg-sky-400/25'
                      : 'text-ink-subtle hover:text-white hover:bg-white/10'
                  }`}
                >
                  <MoreVerticalIcon className="size-4" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {history.length > 0 && (
        <div className="px-4 py-2 border-t border-border-subtle flex items-center justify-between gap-2 text-tiny text-ink-subtle">
          <span className="truncate">
            {selectedCount > 0
              ? `${selectedCount} ${selectedCount === 1 ? 'archivo seleccionado' : 'archivos seleccionados'}`
              : 'Ctrl / Shift + clic para elegir'}
          </span>
          <span className="whitespace-nowrap shrink-0">Menú ⋮</span>
        </div>
      )}
    </aside>
  );
}

