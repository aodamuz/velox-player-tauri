import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  getAvailableFormatsForItems,
  getContextMenuLabels,
} from '../../converter';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { ContextMenuActions } from './ContextMenuActions';
import {
  computeMenuPosition,
  getViewportBounds,
  type FloatingBoxResult,
} from './floatingPosition';
import type { ContextMenuProps } from './types';
import { useContextMenuDismiss } from './useContextMenuDismiss';
import { pure } from '../pure';

export type { ContextMenuProps, ContextMenuState } from './types';

const FALLBACK_MENU_WIDTH = 248;
const FALLBACK_MENU_HEIGHT = 360;

function ContextMenuInner({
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
  onSelectLocale,
  onOpenSettings,
  onCheckUpdates,
}: ContextMenuProps) {
  useLocale();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useContextMenuDismiss(menuRef, onClose);

  const formats = useMemo(
    () => getAvailableFormatsForItems(menu.target.items),
    [menu.target.items],
  );
  const { headerLabel, convertLabel } = useMemo(
    () => getContextMenuLabels(menu.target),
    [menu.target],
  );

  const [pos, setPos] = useState<FloatingBoxResult>(() =>
    computeMenuPosition({
      clientX: menu.x,
      clientY: menu.y,
      menuWidth: FALLBACK_MENU_WIDTH,
      menuHeight: FALLBACK_MENU_HEIGHT,
      viewport: getViewportBounds(),
    }),
  );

  useLayoutEffect(() => {
    const update = () => {
      const root = menuRef.current;
      const body = bodyRef.current;
      const viewport = getViewportBounds();
      const headerHeight =
        root && body
          ? Math.max(0, root.offsetHeight - body.clientHeight)
          : 0;
      const naturalWidth = root
        ? Math.max(root.offsetWidth, Math.min(FALLBACK_MENU_WIDTH, viewport.width))
        : FALLBACK_MENU_WIDTH;
      const naturalHeight =
        root && body
          ? Math.max(root.offsetHeight, headerHeight + body.scrollHeight + 2)
          : FALLBACK_MENU_HEIGHT;

      const next = computeMenuPosition({
        clientX: menu.x,
        clientY: menu.y,
        menuWidth: naturalWidth,
        menuHeight: naturalHeight,
        viewport,
      });

      setPos((prev) =>
        prev.left === next.left &&
        prev.top === next.top &&
        prev.maxWidth === next.maxWidth &&
        prev.maxHeight === next.maxHeight
          ? prev
          : next,
      );
    };

    update();

    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    window.addEventListener('resize', update);
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function' && menuRef.current) {
      ro = new ResizeObserver(update);
      ro.observe(menuRef.current);
      if (bodyRef.current) ro.observe(bodyRef.current);
    }

    return () => {
      window.removeEventListener('resize', update);
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [menu.x, menu.y, menu.target.mode, menu.target.items.length, selectedCount]);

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
      root.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled]), button[role="menuitemradio"]:not([disabled])'),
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
      aria-label={__('Context menu')}
      onKeyDown={handleKeyDown}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        maxWidth: `${pos.maxWidth}px`,
        maxHeight: `${pos.maxHeight}px`,
      }}
      className="fixed z-50 w-62 flex flex-col rounded-xl bg-surface border border-border-strong shadow-2xl py-1.5 text-label text-ink-primary"
    >
      <div
        title={headerLabel}
        className="px-3.5 py-2 text-micro font-semibold text-ink-soft truncate border-b border-border-subtle mb-1 shrink-0"
      >
        {headerLabel}
      </div>

      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden velox-scroll">
        <ContextMenuActions
          target={menu.target}
          convertLabel={convertLabel}
          formats={formats}
          isPlaying={isPlaying}
          selectedCount={selectedCount}
          clickedHistorySelected={menu.clickedHistorySelected}
          openSubmenuLeft={false}
          openSubmenuUpward={false}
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
          onSelectLocale={onSelectLocale}
          onOpenSettings={onOpenSettings}
          onCheckUpdates={onCheckUpdates}
        />
      </div>
    </div>
  );
}

export const ContextMenu = pure(ContextMenuInner);
