import type { TargetedMouseEvent } from 'preact';
import veloxIcon from '../assets/icon.webp';
import type { HistoryEntry } from '../storage';

interface HistoryDrawerProps {
  history: HistoryEntry[];
  currentItemId: string | null;
  selectedIds: Set<string>;
  onSelectEntry: (entry: HistoryEntry) => void;
  onToggleSelected: (id: string) => void;
  onToggleSelectAll: () => void;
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
  onToggleSelectAll,
  onContextMenuItem,
  onContextMenuDrawer,
  onMouseEnter,
  onMouseLeave,
}: HistoryDrawerProps) {
  const selectedCount = history.filter((h) => selectedIds.has(h.id)).length;
  const allSelected = history.length > 0 && selectedCount === history.length;

  return (
    <aside
      data-velox-drawer="true"
      aria-label="Historial reciente"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenuDrawer(e);
      }}
      className="fixed left-3.5 top-3.5 bottom-25.5 w-77.5 max-w-drawer-max rounded-xl bg-drawer/95 border border-border-strong/90 shadow-2xl flex flex-col z-30"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2.5 border-b border-border-subtle/70">
        <span className="flex items-center gap-2 text-label font-semibold text-ink-primary whitespace-nowrap">
          <img
            src={veloxIcon}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="size-4.5 object-contain shrink-0"
          />
          Historial reciente
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {history.length > 0 && (
            <button
              type="button"
              onClick={onToggleSelectAll}
              className="text-micro font-semibold text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap"
            >
              {allSelected ? 'Limpiar' : selectedCount > 0 ? `Todos (${selectedCount})` : 'Seleccionar'}
            </button>
          )}
          <span className="text-micro text-ink-subtle tabular-nums whitespace-nowrap">
            {history.length}
          </span>
        </div>
      </div>

      <div
        role="list"
        className="flex-1 overflow-y-auto velox-scroll px-2.5 py-1.5 space-y-1"
      >
        {history.length === 0 ? (
          <div className="pt-8 text-center text-caption font-semibold text-ink-subtle">
            Aún no has reproducido archivos
          </div>
        ) : (
          history.map((entry) => {
            const isCurrent = currentItemId === entry.id;
            const isChecked = selectedIds.has(entry.id);
            return (
              <div
                key={entry.id}
                role="listitem"
                data-history-item-id={entry.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onContextMenuItem(e, entry);
                }}
                className={`flex items-center gap-2 rounded-lg px-2 py-drawer-item transition-colors ${
                  isCurrent
                    ? 'bg-sky-400/18 text-sky-400'
                    : isChecked
                      ? 'bg-sky-400/10 text-ink-item'
                      : 'hover:bg-white/8 text-ink-item'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  aria-label={`Seleccionar ${entry.title}`}
                  onChange={() => onToggleSelected(entry.id)}
                  onClick={(e) => e.stopPropagation()}
                  className="size-4 rounded border border-border-strong accent-sky-400 cursor-pointer shrink-0"
                />
                <button
                  type="button"
                  onClick={() => onSelectEntry(entry)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="truncate text-label font-semibold leading-drawer-title">
                    {entry.title}
                  </div>
                  <div className="truncate text-tiny text-ink-secondary leading-4">
                    {entry.subtitle}
                  </div>
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
