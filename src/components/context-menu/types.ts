import type {
  ConversionFormatId,
  ConvertSourceRef,
  ResolvedContextTarget,
} from '../../converter';

export interface ContextMenuState {
  x: number;
  y: number;
  target: ResolvedContextTarget;
  clickedHistorySelected?: boolean;
}

export interface ContextMenuProps {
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
