import { useCallback, useMemo, useRef } from 'preact/hooks';
import {
  clampContextMenuPosition,
  getAvailableFormatsForItems,
  getContextMenuLabels,
} from '../converter';
import { ContextMenuActions } from './context-menu/ContextMenuActions';
import type { ContextMenuProps } from './context-menu/types';
import { useContextMenuDismiss } from './context-menu/useContextMenuDismiss';

export type { ContextMenuProps, ContextMenuState } from './context-menu/types';

const ESTIMATED_MENU_WIDTH = 248;
const ESTIMATED_MENU_HEIGHT = 304;
const SUBMENU_WIDTH = 220;
const VIEWPORT_PADDING = 8;
const SUBMENU_FLIP_BOTTOM_THRESHOLD = 430;

export function ContextMenu({
  menu,
  isPlaying,
  selectedCount,
  visualizerMode,
  visualizerPalette,
  visualizerSensitivity,
  visualizerTitleVisible,
  keepAwake,
  onClose,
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
  onCheckUpdates,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useContextMenuDismiss(menuRef, onClose);

  const formats = useMemo(
    () => getAvailableFormatsForItems(menu.target.items),
    [menu.target.items],
  );
  const { headerLabel, convertLabel } = useMemo(
    () => getContextMenuLabels(menu.target),
    [menu.target],
  );

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const pos = clampContextMenuPosition(
    menu.x,
    menu.y,
    ESTIMATED_MENU_WIDTH,
    ESTIMATED_MENU_HEIGHT,
    vw,
    vh,
    SUBMENU_WIDTH,
    VIEWPORT_PADDING,
  );

  const runAndClose = useCallback(
    (action: () => void) => {
      action();
      onClose();
    },
    [onClose],
  );

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    const root = menuRef.current;
    if (!root) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;

    const items = Array.from(
      root.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])'),
    );
    if (items.length === 0) return;

    e.preventDefault();
    const activeIdx = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIdx = 0;
    if (e.key === 'ArrowDown') {
      nextIdx = activeIdx >= 0 ? (activeIdx + 1) % items.length : 0;
    } else if (e.key === 'ArrowUp') {
      nextIdx = activeIdx >= 0 ? (activeIdx - 1 + items.length) % items.length : items.length - 1;
    } else if (e.key === 'End') {
      nextIdx = items.length - 1;
    }
    items[nextIdx]?.focus();
  }, []);

  const submenuResetKey = `${menu.x}:${menu.y}:${menu.target.mode}:${menu.target.items[0]?.id ?? ''}`;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Menú contextual"
      onKeyDown={handleKeyDown}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
      className="fixed z-50 w-62 rounded-xl bg-surface/97 border border-border-strong shadow-2xl py-1.5 text-label text-ink-primary"
    >
      <div
        title={headerLabel}
        className="px-3.5 py-2 text-micro font-semibold text-ink-soft truncate border-b border-border-subtle mb-1"
      >
        {headerLabel}
      </div>

      <ContextMenuActions
        target={menu.target}
        convertLabel={convertLabel}
        formats={formats}
        isPlaying={isPlaying}
        selectedCount={selectedCount}
        clickedHistorySelected={menu.clickedHistorySelected}
        openSubmenuLeft={pos.openSubmenuLeft}
        openSubmenuUpward={pos.y > vh - SUBMENU_FLIP_BOTTOM_THRESHOLD}
        submenuResetKey={submenuResetKey}
        visualizerMode={visualizerMode}
        visualizerPalette={visualizerPalette}
        visualizerSensitivity={visualizerSensitivity}
        visualizerTitleVisible={visualizerTitleVisible}
        keepAwake={keepAwake}
        onRunAndClose={runAndClose}
        onTogglePlayPause={onTogglePlayPause}
        onOpenFile={onOpenFile}
        onPlayHistoryItem={onPlayHistoryItem}
        onToggleSelectHistoryItem={onToggleSelectHistoryItem}
        onRemoveHistoryItem={onRemoveHistoryItem}
        onRemoveSelectedHistory={onRemoveSelectedHistory}
        onClearHistory={onClearHistory}
        onClearSelection={onClearSelection}
        onConvert={onConvert}
        onOpenConvertFile={onOpenConvertFile}
        onSelectVisualizerMode={onSelectVisualizerMode}
        onSelectVisualizerPalette={onSelectVisualizerPalette}
        onSelectVisualizerSensitivity={onSelectVisualizerSensitivity}
        onToggleVisualizerTitle={onToggleVisualizerTitle}
        onToggleKeepAwake={onToggleKeepAwake}
        onCheckUpdates={onCheckUpdates}
      />
    </div>
  );
}
