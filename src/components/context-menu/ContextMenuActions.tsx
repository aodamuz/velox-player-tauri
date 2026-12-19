import type { TargetedPointerEvent } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import {
  ConversionFormatId,
  ConversionFormatOption,
  ResolvedContextTarget,
} from '../../converter';
import { __ } from '../../localization';
import { FolderOpenIcon, PauseIcon, PlayIcon, RefreshIcon, SettingsIcon, TrashIcon } from '../Icons';
import type { PaletteId, SensitivityId, VisualizerMode } from '../visualizer/visualizerOptions';
import { ContextMenuItem } from './ContextMenuItem';
import { ConvertSubmenu } from './ConvertSubmenu';
import { getViewportBounds, shouldOpenSubmenuOnHover } from './floatingPosition';
import { LanguageSubmenu } from './LanguageSubmenu';
import { VisualizerSubmenu } from './VisualizerSubmenu';

type SubmenuId = 'visualizer' | 'convert' | 'language';

const SUBMENU_CLOSE_GRACE_MS = 280;
const SUBMENU_SWITCH_INTENT_MS = 150;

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
  visualizerMode: VisualizerMode;
  visualizerPalette: PaletteId;
  visualizerSensitivity: SensitivityId;
  visualizerTitleVisible: boolean;
  keepAwake: boolean;
  onRunAndClose: (action: () => void) => void;
  onTogglePlayPause: () => void;
  onOpenFile: () => void;
  onPlayHistoryItem: (id: string) => void;
  onToggleSelectHistoryItem: (id: string) => void;
  onRemoveHistoryItem: (id: string) => void;
  onRemoveSelectedHistory: () => void;
  onClearHistory: () => void;
  onClearSelection: () => void;
  onConvert: (items: ResolvedContextTarget['items'], format: ConversionFormatId) => void;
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
  visualizerMode,
  visualizerPalette,
  visualizerSensitivity,
  visualizerTitleVisible,
  keepAwake,
  onRunAndClose,
  onTogglePlayPause,
  onOpenFile,
  onPlayHistoryItem,
  onToggleSelectHistoryItem,
  onRemoveHistoryItem,
  onRemoveSelectedHistory,
  onClearHistory,
  onClearSelection,
  onConvert,
  onOpenConvertFile,
  onSelectVisualizerMode,
  onSelectVisualizerPalette,
  onSelectVisualizerSensitivity,
  onToggleVisualizerTitle,
  onToggleKeepAwake,
  onSelectLocale,
  onOpenSettings,
  onCheckUpdates,
}: ContextMenuActionsProps) {
  const historyItem = target.mode === 'history-item' ? target.items[0] : undefined;
  const isCurrentAudio = target.mode === 'current' && Boolean(target.items[0]?.isAudio);
  const canClearSelection =
    (target.mode === 'selected-history' || target.mode === 'all-history') && selectedCount > 0;

  const [openSubmenu, setOpenSubmenu] = useState<SubmenuId | null>(null);
  const openSubmenuRef = useRef<SubmenuId | null>(null);
  openSubmenuRef.current = openSubmenu;

  const closeTimerRef = useRef<number | null>(null);
  const switchTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearTimers();
    setOpenSubmenu(null);
  }, [submenuResetKey, clearTimers]);

  useEffect(() => clearTimers, [clearTimers]);

  const handleSubmenuEnter = useCallback(
    (id: SubmenuId, pointerType?: string) => {
      if (pointerType === 'touch') return;
      const vp = getViewportBounds();
      if (
        !shouldOpenSubmenuOnHover({
          viewportWidth: vp.width,
          submenuWidth: id === 'visualizer' ? 216 : 192,
        })
      ) {
        return;
      }
      clearTimers();
      const current = openSubmenuRef.current;
      if (current === null || current === id) {
        setOpenSubmenu(id);
        return;
      }
      switchTimerRef.current = window.setTimeout(() => {
        switchTimerRef.current = null;
        setOpenSubmenu(id);
      }, SUBMENU_SWITCH_INTENT_MS);
    },
    [clearTimers],
  );

  const handleSubmenuLeave = useCallback(
    (id: SubmenuId, pointerType?: string) => {
      if (pointerType === 'touch') return;
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
        switchTimerRef.current = null;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setOpenSubmenu((cur) => (cur === id ? null : cur));
      }, SUBMENU_CLOSE_GRACE_MS);
    },
    [],
  );

  const handleSubmenuToggle = useCallback(
    (id: SubmenuId, openOnly = false) => {
      clearTimers();
      setOpenSubmenu((prev) => (openOnly ? id : prev === id ? null : id));
    },
    [clearTimers],
  );

  const targetItemsRef = useRef(target.items);
  targetItemsRef.current = target.items;

  const handleVisualizerEnter = useCallback(
    (e: TargetedPointerEvent<HTMLDivElement>) => handleSubmenuEnter('visualizer', e.pointerType),
    [handleSubmenuEnter],
  );
  const handleVisualizerLeave = useCallback(
    (e: TargetedPointerEvent<HTMLDivElement>) => handleSubmenuLeave('visualizer', e.pointerType),
    [handleSubmenuLeave],
  );
  const handleVisualizerToggle = useCallback(
    () => handleSubmenuToggle('visualizer', true),
    [handleSubmenuToggle],
  );
  const handleCloseSubmenu = useCallback(() => {
    clearTimers();
    setOpenSubmenu(null);
  }, [clearTimers]);
  const handleSelectMode = useCallback(
    (m: VisualizerMode) => onRunAndClose(() => onSelectVisualizerMode(m)),
    [onRunAndClose, onSelectVisualizerMode],
  );
  const handleSelectPalette = useCallback(
    (p: PaletteId) => onRunAndClose(() => onSelectVisualizerPalette(p)),
    [onRunAndClose, onSelectVisualizerPalette],
  );
  const handleSelectSensitivity = useCallback(
    (s: SensitivityId) => onRunAndClose(() => onSelectVisualizerSensitivity(s)),
    [onRunAndClose, onSelectVisualizerSensitivity],
  );

  const handleConvertEnter = useCallback(
    (e: TargetedPointerEvent<HTMLDivElement>) => handleSubmenuEnter('convert', e.pointerType),
    [handleSubmenuEnter],
  );
  const handleConvertLeave = useCallback(
    (e: TargetedPointerEvent<HTMLDivElement>) => handleSubmenuLeave('convert', e.pointerType),
    [handleSubmenuLeave],
  );
  const handleConvertOpen = useCallback(
    () => handleSubmenuToggle('convert', true),
    [handleSubmenuToggle],
  );
  const handleSelectConvertFormat = useCallback(
    (formatId: ConversionFormatId) => onRunAndClose(() => onConvert(targetItemsRef.current, formatId)),
    [onRunAndClose, onConvert],
  );
  const handlePickOtherConvertFile = useCallback(
    () => onRunAndClose(onOpenConvertFile),
    [onRunAndClose, onOpenConvertFile],
  );
  const handleLanguageEnter = useCallback(
    (e: TargetedPointerEvent<HTMLDivElement>) => handleSubmenuEnter('language', e.pointerType),
    [handleSubmenuEnter],
  );
  const handleLanguageLeave = useCallback(
    (e: TargetedPointerEvent<HTMLDivElement>) => handleSubmenuLeave('language', e.pointerType),
    [handleSubmenuLeave],
  );
  const handleLanguageToggle = useCallback(
    () => handleSubmenuToggle('language', true),
    [handleSubmenuToggle],
  );
  const handleSelectLanguage = useCallback(
    (locale: string) => onRunAndClose(() => onSelectLocale(locale)),
    [onRunAndClose, onSelectLocale],
  );

  return (
    <>
      {target.mode === 'current' && (
        <ContextMenuItem
          icon={isPlaying ? <PauseIcon className="size-4" /> : <PlayIcon className="size-4" />}
          label={isPlaying ? __('Pause') : __('Play')}
          onSelect={() => onRunAndClose(onTogglePlayPause)}
        />
      )}

      {isCurrentAudio && (
        <>
          <VisualizerSubmenu
            open={openSubmenu === 'visualizer'}
            mode={visualizerMode}
            palette={visualizerPalette}
            sensitivity={visualizerSensitivity}
            openLeft={openSubmenuLeft}
            openUpward={openSubmenuUpward}
            onPointerEnter={handleVisualizerEnter}
            onPointerLeave={handleVisualizerLeave}
            onToggle={handleVisualizerToggle}
            onCloseSubmenu={handleCloseSubmenu}
            onSelectMode={handleSelectMode}
            onSelectPalette={handleSelectPalette}
            onSelectSensitivity={handleSelectSensitivity}
          />
          <ContextMenuItem
            icon={<span className="text-sky-400 font-semibold">{visualizerTitleVisible ? '◉' : '○'}</span>}
            label={visualizerTitleVisible ? __('Hide title') : __('Show title')}
            onSelect={() => onRunAndClose(onToggleVisualizerTitle)}
          />
        </>
      )}

      {historyItem && (
        <>
          <ContextMenuItem
            icon={<PlayIcon className="size-4" />}
            label={__('Play')}
            onSelect={() => onRunAndClose(() => onPlayHistoryItem(historyItem.id))}
          />
          <ContextMenuItem
            icon={
              <span className="text-sky-400 font-semibold">
                {clickedHistorySelected ? '✓' : '○'}
              </span>
            }
            label={clickedHistorySelected ? __('Deselect') : __('Select')}
            onSelect={() => onRunAndClose(() => onToggleSelectHistoryItem(historyItem.id))}
          />
        </>
      )}

      <ConvertSubmenu
        open={openSubmenu === 'convert'}
        label={convertLabel}
        formats={formats}
        openLeft={openSubmenuLeft}
        openUpward={openSubmenuUpward}
        onPointerEnter={handleConvertEnter}
        onPointerLeave={handleConvertLeave}
        onOpen={handleConvertOpen}
        onCloseSubmenu={handleCloseSubmenu}
        onSelectFormat={handleSelectConvertFormat}
        onPickOtherFile={handlePickOtherConvertFile}
      />

      {canClearSelection && (
        <>
          <ContextMenuItem
            icon={<span className="text-ink-soft">✕</span>}
            label={__('Deselect (:count)', { count: selectedCount })}
            onSelect={() => onRunAndClose(onClearSelection)}
          />
          <ContextMenuItem
            icon={<TrashIcon className="size-4" />}
            label={__('Remove selected (:count)', { count: selectedCount })}
            tone="danger"
            onSelect={() => onRunAndClose(onRemoveSelectedHistory)}
          />
        </>
      )}

      {!canClearSelection && target.mode === 'all-history' && target.items.length > 0 && (
        <ContextMenuItem
          icon={<TrashIcon className="size-4" />}
          label={__('Clear history (:count)', { count: target.items.length })}
          tone="danger"
          onSelect={() => onRunAndClose(onClearHistory)}
        />
      )}

      {historyItem && (
        <>
          <ContextMenuItem
            icon={<TrashIcon className="size-4" />}
            label={__('Remove from history')}
            tone="danger"
            onSelect={() => onRunAndClose(() => onRemoveHistoryItem(historyItem.id))}
          />
          {clickedHistorySelected && selectedCount > 1 && (
            <ContextMenuItem
              icon={<TrashIcon className="size-4" />}
              label={__('Remove selected (:count)', { count: selectedCount })}
              tone="danger"
              onSelect={() => onRunAndClose(onRemoveSelectedHistory)}
            />
          )}
        </>
      )}

      {target.mode !== 'history-item' && (
        <>
          <ContextMenuItem
            icon={
              <span className={keepAwake ? 'text-sky-400 font-semibold' : 'text-ink-soft font-semibold'}>
                {keepAwake ? '◉' : '○'}
              </span>
            }
            label={__('Keep screen awake')}
            divided
            onSelect={() => onRunAndClose(onToggleKeepAwake)}
          />
          <ContextMenuItem
            icon={<FolderOpenIcon className="size-4" />}
            label={__('Open file…')}
            divided
            onSelect={() => onRunAndClose(onOpenFile)}
          />
          <LanguageSubmenu
            open={openSubmenu === 'language'}
            onPointerEnter={handleLanguageEnter}
            onPointerLeave={handleLanguageLeave}
            onToggle={handleLanguageToggle}
            onCloseSubmenu={handleCloseSubmenu}
            onSelectLocale={handleSelectLanguage}
          />
          <ContextMenuItem
            icon={<SettingsIcon className="size-4" />}
            label={__('Settings…')}
            onSelect={() => onRunAndClose(onOpenSettings)}
          />
          <ContextMenuItem
            icon={<RefreshIcon className="size-4" />}
            label={__('Check for updates…')}
            onSelect={() => onRunAndClose(onCheckUpdates)}
          />
        </>
      )}
    </>
  );
}
