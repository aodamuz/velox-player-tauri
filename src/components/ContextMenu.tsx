import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  clampContextMenuPosition,
  ConversionFormatId,
  ConvertSourceRef,
  getAvailableFormatsForItems,
  ResolvedContextTarget,
} from '../converter';
import {
  ChevronRightIcon,
  ConvertIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
} from './Icons';

export interface ContextMenuState {
  x: number;
  y: number;
  target: ResolvedContextTarget;
  clickedHistorySelected?: boolean;
}

interface ContextMenuProps {
  menu: ContextMenuState;
  isPlaying: boolean;
  selectedCount: number;
  onClose: () => void;
  onTogglePlayPause: () => void;
  onOpenFile: () => void;
  onPlayHistoryItem: (id: string) => void;
  onToggleSelectHistoryItem: (id: string) => void;
  onRemoveHistoryItem: (id: string) => void;
  onClearSelection: () => void;
  onConvert: (items: ConvertSourceRef[], format: ConversionFormatId) => void;
}

export function ContextMenu({
  menu,
  isPlaying,
  selectedCount,
  onClose,
  onTogglePlayPause,
  onOpenFile,
  onPlayHistoryItem,
  onToggleSelectHistoryItem,
  onRemoveHistoryItem,
  onClearSelection,
  onConvert,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [submenuOpen, setSubmenuOpen] = useState(false);

  const formats = useMemo(
    () => getAvailableFormatsForItems(menu.target.items),
    [menu.target.items],
  );
  const audioFormats = useMemo(
    () => formats.filter((f) => f.kind === 'audio'),
    [formats],
  );
  const videoFormats = useMemo(
    () => formats.filter((f) => f.kind === 'video'),
    [formats],
  );

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const estimatedWidth = 236;
  const estimatedHeight = 190;
  const pos = clampContextMenuPosition(
    menu.x,
    menu.y,
    estimatedWidth,
    estimatedHeight,
    vw,
    vh,
    176,
    8,
  );

  useEffect(() => {
    setSubmenuOpen(false);
  }, [menu]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onWindowBlur = () => onClose();

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onWindowBlur);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onWindowBlur);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [onClose]);

  const { target } = menu;
  const canConvert = target.items.length > 0 && formats.length > 0;

  const headerLabel = (() => {
    if (target.mode === 'current' && target.items[0]) {
      return target.items[0].title;
    }
    if (target.mode === 'history-item' && target.items[0]) {
      return target.items[0].title;
    }
    if (target.mode === 'selected-history') {
      return `${target.items.length} seleccionados`;
    }
    return target.items.length > 0
      ? `Historial completo (${target.items.length})`
      : 'Historial vacío';
  })();

  const convertLabel = (() => {
    if (target.mode === 'current') return 'Convertir actual a';
    if (target.mode === 'history-item') return 'Convertir a';
    if (target.mode === 'selected-history') {
      return `Convertir seleccionados (${target.items.length})`;
    }
    if (target.items.length > 0) {
      return `Convertir historial (${target.items.length})`;
    }
    return 'Convertir historial';
  })();

  const submenuVerticalClass =
    pos.y > vh - 320 ? 'bottom-0' : 'top-0';

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Menú contextual"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
      className="fixed z-50 w-59 rounded-xl bg-surface/98 border border-border-strong/95 shadow-2xl py-1.5 text-label text-ink-primary"
    >
      <div className="px-3 py-1.5 text-micro font-semibold text-ink-soft truncate border-b border-border-subtle/60 mb-1">
        {headerLabel}
      </div>

      {target.mode === 'current' && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onTogglePlayPause();
            onClose();
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-sky-400/15 hover:text-sky-300 transition-colors whitespace-nowrap"
        >
          {isPlaying ? <PauseIcon className="size-4 shrink-0" /> : <PlayIcon className="size-4 shrink-0" />}
          <span>{isPlaying ? 'Pausar' : 'Reproducir'}</span>
        </button>
      )}

      {target.mode === 'history-item' && target.items[0] && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onPlayHistoryItem(target.items[0].id);
              onClose();
            }}
            className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-sky-400/15 hover:text-sky-300 transition-colors whitespace-nowrap"
          >
            <PlayIcon className="size-4 shrink-0" />
            <span>Reproducir</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onToggleSelectHistoryItem(target.items[0].id);
              onClose();
            }}
            className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-sky-400/15 hover:text-sky-300 transition-colors whitespace-nowrap"
          >
            <span className="size-4 shrink-0 flex items-center justify-center text-sky-400 font-semibold">
              {menu.clickedHistorySelected ? '✓' : '○'}
            </span>
            <span>{menu.clickedHistorySelected ? 'Deseleccionar' : 'Seleccionar'}</span>
          </button>
        </>
      )}

      {/* FFmpeg Convert Submenu Trigger */}
      <div
        className="relative"
        onMouseEnter={() => {
          if (canConvert) setSubmenuOpen(true);
        }}
        onMouseLeave={() => setSubmenuOpen(false)}
      >
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={submenuOpen}
          disabled={!canConvert}
          onClick={() => {
            if (canConvert) setSubmenuOpen(true);
          }}
          className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors whitespace-nowrap ${
            canConvert
              ? 'hover:bg-sky-400/15 hover:text-sky-300 text-ink-primary'
              : 'text-ink-subtle/60 cursor-not-allowed'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <ConvertIcon className="size-4 shrink-0 text-sky-400" />
            <span className="truncate">{convertLabel}</span>
          </span>
          <ChevronRightIcon className="size-3.5 shrink-0 text-ink-soft" />
        </button>

        {canConvert && submenuOpen && (
          <div
            role="menu"
            aria-label="Formatos de conversión"
            className={`absolute ${submenuVerticalClass} ${
              pos.openSubmenuLeft ? 'right-full mr-1' : 'left-full ml-1'
            } w-44 max-h-80 overflow-y-auto velox-scroll rounded-xl bg-surface/98 border border-border-strong/95 shadow-2xl py-1.5 z-50`}
          >
            {audioFormats.length > 0 && (
              <div>
                <div className="px-3 py-1 text-tiny font-semibold text-ink-subtle">
                  Audio
                </div>
                {audioFormats.map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onConvert(target.items, fmt.id);
                      onClose();
                    }}
                    className="w-full px-3 py-1.5 flex items-center justify-between text-left text-label text-ink-primary hover:bg-sky-400/15 hover:text-sky-300 transition-colors whitespace-nowrap"
                  >
                    <span>Convertir a {fmt.label}</span>
                    <span className="text-tiny text-ink-subtle font-mono">.{fmt.extension}</span>
                  </button>
                ))}
              </div>
            )}

            {videoFormats.length > 0 && (
              <div className={audioFormats.length > 0 ? 'mt-1 pt-1 border-t border-border-subtle/60' : ''}>
                <div className="px-3 py-1 text-tiny font-semibold text-ink-subtle">
                  Video
                </div>
                {videoFormats.map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onConvert(target.items, fmt.id);
                      onClose();
                    }}
                    className="w-full px-3 py-1.5 flex items-center justify-between text-left text-label text-ink-primary hover:bg-sky-400/15 hover:text-sky-300 transition-colors whitespace-nowrap"
                  >
                    <span>Convertir a {fmt.label}</span>
                    <span className="text-tiny text-ink-subtle font-mono">.{fmt.extension}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {(target.mode === 'selected-history' || target.mode === 'all-history') && selectedCount > 0 && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClearSelection();
            onClose();
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-sky-400/15 hover:text-sky-300 transition-colors whitespace-nowrap"
        >
          <span className="size-4 shrink-0 flex items-center justify-center text-ink-soft">✕</span>
          <span>Limpiar selección ({selectedCount})</span>
        </button>
      )}

      {target.mode === 'history-item' && target.items[0] && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onRemoveHistoryItem(target.items[0].id);
            onClose();
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-rose-300 hover:bg-rose-500/15 transition-colors whitespace-nowrap"
        >
          <TrashIcon className="size-4 shrink-0" />
          <span>Quitar del historial</span>
        </button>
      )}

      {target.mode !== 'history-item' && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onOpenFile();
            onClose();
          }}
          className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-sky-400/15 hover:text-sky-300 transition-colors whitespace-nowrap border-t border-border-subtle/60 mt-1 pt-2"
        >
          <FolderOpenIcon className="size-4 shrink-0" />
          <span>Abrir archivo...</span>
        </button>
      )}
    </div>
  );
}
