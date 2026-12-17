import {
  ConversionFormatId,
  ConversionFormatOption,
  ResolvedContextTarget,
} from '../../converter';
import { FolderOpenIcon, PauseIcon, PlayIcon, TrashIcon } from '../Icons';
import { ContextMenuItem } from './ContextMenuItem';
import { ConvertSubmenu } from './ConvertSubmenu';

interface ContextMenuActionsProps {
  target: ResolvedContextTarget;
  convertLabel: string;
  formats: readonly ConversionFormatOption[];
  isPlaying: boolean;
  selectedCount: number;
  clickedHistorySelected?: boolean;
  openSubmenuLeft: boolean;
  openSubmenuUpward: boolean;
  submenuResetKey: string;
  onRunAndClose: (action: () => void) => void;
  onTogglePlayPause: () => void;
  onOpenFile: () => void;
  onPlayHistoryItem: (id: string) => void;
  onToggleSelectHistoryItem: (id: string) => void;
  onRemoveHistoryItem: (id: string) => void;
  onClearSelection: () => void;
  onConvert: (items: ResolvedContextTarget['items'], format: ConversionFormatId) => void;
}

export function ContextMenuActions({
  target,
  convertLabel,
  formats,
  isPlaying,
  selectedCount,
  clickedHistorySelected,
  openSubmenuLeft,
  openSubmenuUpward,
  submenuResetKey,
  onRunAndClose,
  onTogglePlayPause,
  onOpenFile,
  onPlayHistoryItem,
  onToggleSelectHistoryItem,
  onRemoveHistoryItem,
  onClearSelection,
  onConvert,
}: ContextMenuActionsProps) {
  const historyItem = target.mode === 'history-item' ? target.items[0] : undefined;
  const canClearSelection =
    (target.mode === 'selected-history' || target.mode === 'all-history') && selectedCount > 0;

  return (
    <>
      {target.mode === 'current' && (
        <ContextMenuItem
          icon={isPlaying ? <PauseIcon className="size-4" /> : <PlayIcon className="size-4" />}
          label={isPlaying ? 'Pausar' : 'Reproducir'}
          onSelect={() => onRunAndClose(onTogglePlayPause)}
        />
      )}

      {historyItem && (
        <>
          <ContextMenuItem
            icon={<PlayIcon className="size-4" />}
            label="Reproducir"
            onSelect={() => onRunAndClose(() => onPlayHistoryItem(historyItem.id))}
          />
          <ContextMenuItem
            icon={
              <span className="text-sky-400 font-semibold">
                {clickedHistorySelected ? '✓' : '○'}
              </span>
            }
            label={clickedHistorySelected ? 'Deseleccionar' : 'Seleccionar'}
            onSelect={() => onRunAndClose(() => onToggleSelectHistoryItem(historyItem.id))}
          />
        </>
      )}

      <ConvertSubmenu
        label={convertLabel}
        formats={formats}
        openLeft={openSubmenuLeft}
        openUpward={openSubmenuUpward}
        resetKey={submenuResetKey}
        onSelectFormat={(formatId) => onRunAndClose(() => onConvert(target.items, formatId))}
      />

      {canClearSelection && (
        <ContextMenuItem
          icon={<span className="text-ink-soft">✕</span>}
          label={`Limpiar selección (${selectedCount})`}
          onSelect={() => onRunAndClose(onClearSelection)}
        />
      )}

      {historyItem && (
        <ContextMenuItem
          icon={<TrashIcon className="size-4" />}
          label="Quitar del historial"
          tone="danger"
          onSelect={() => onRunAndClose(() => onRemoveHistoryItem(historyItem.id))}
        />
      )}

      {target.mode !== 'history-item' && (
        <ContextMenuItem
          icon={<FolderOpenIcon className="size-4" />}
          label="Abrir archivo..."
          divided
          onSelect={() => onRunAndClose(onOpenFile)}
        />
      )}
    </>
  );
}
