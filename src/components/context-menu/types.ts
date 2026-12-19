import type {
  ConversionFormatId,
  ConvertSourceRef,
  ResolvedContextTarget,
} from '../../converter';
import type { PaletteId, SensitivityId, VisualizerMode } from '../visualizer/visualizerOptions';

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
  visualizerMode: VisualizerMode;
  visualizerPalette: PaletteId;
  visualizerSensitivity: SensitivityId;
  visualizerTitleVisible: boolean;
  keepAwake: boolean;
  onClose: () => void;
  onTogglePlayPause: () => void;
  onOpenFile: () => void;
  onPlayHistoryItem: (id: string) => void;
  onToggleSelectHistoryItem: (id: string) => void;
  onRemoveHistoryItem: (id: string) => void;
  onRemoveSelectedHistory: () => void;
  onClearHistory: () => void;
  onClearSelection: () => void;
  onConvert: (items: ConvertSourceRef[], format: ConversionFormatId) => void;
  onOpenConvertFile: () => void;
  onSelectVisualizerMode: (mode: VisualizerMode) => void;
  onSelectVisualizerPalette: (palette: PaletteId) => void;
  onSelectVisualizerSensitivity: (sensitivity: SensitivityId) => void;
  onToggleVisualizerTitle: () => void;
  onToggleKeepAwake: () => void;
  onSelectLocale: (locale: string) => void;
  onOpenSettings: () => void;
  onCheckUpdates: () => void;
}
