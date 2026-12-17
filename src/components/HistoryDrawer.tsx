import veloxIcon from '../assets/icon.webp';
import type { HistoryEntry } from '../storage';

interface HistoryDrawerProps {
  history: HistoryEntry[];
  currentItemId: string | null;
  onSelectEntry: (entry: HistoryEntry) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export function HistoryDrawer({
  history,
  currentItemId,
  onSelectEntry,
  onMouseEnter,
  onMouseLeave,
}: HistoryDrawerProps) {
  return (
    <aside
      data-velox-drawer="true"
      aria-label="Historial reciente"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed left-3.5 top-3.5 bottom-25.5 w-77.5 max-w-drawer-max rounded-xl bg-drawer/95 border border-border-strong/90 shadow-2xl flex flex-col z-30"
    >
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2.5 border-b border-border-subtle/70">
        <span className="flex items-center gap-2 text-label font-semibold text-ink-primary">
          <img
            src={veloxIcon}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="size-4.5 object-contain shrink-0"
          />
          Historial reciente
        </span>
        <span className="text-micro text-ink-subtle">
          {history.length} archivos
        </span>
      </div>

      <div className="flex-1 overflow-y-auto velox-scroll px-2.5 py-1.5 space-y-1">
        {history.length === 0 ? (
          <div className="pt-8 text-center text-caption font-semibold text-ink-subtle">
            Aún no has reproducido archivos
          </div>
        ) : (
          history.map((entry) => {
            const isCurrent = currentItemId === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => onSelectEntry(entry)}
                className={`w-full text-left rounded-lg px-2.5 py-drawer-item transition-colors ${
                  isCurrent
                    ? 'bg-sky-400/18 text-sky-400'
                    : 'hover:bg-white/8 text-ink-item'
                }`}
              >
                <div className="truncate text-label font-semibold leading-drawer-title">
                  {entry.title}
                </div>
                <div className="truncate text-tiny text-ink-secondary leading-4">
                  {entry.subtitle}
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
