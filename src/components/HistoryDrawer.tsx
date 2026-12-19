import type { TargetedMouseEvent } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { __ } from '../localization';
import { useLocale } from '../modules/useLocale';
import type { HistoryEntry } from '../storage';
import type { MediaItem } from '../playlist';
import type { DrawerTab } from '../state/appSignals';
import {
  CheckIcon,
  CloseIcon,
  FilmIcon,
  HistoryIcon,
  MoreVerticalIcon,
  MusicNoteIcon,
  QueueIcon,
  SearchIcon,
  ShuffleIcon,
  TrashIcon,
} from './Icons';
import { filterHistoryEntries, getHighlightSegments } from './historySearch';
import { pure } from './pure';

interface HistoryDrawerProps {
  history: HistoryEntry[];
  currentItemId: string | null;
  selectedIds: Set<string>;
  hasBottomBar: boolean;
  usingMouse?: boolean;
  activeTab?: DrawerTab;
  playlist?: MediaItem[];
  currentIndex?: number;
  shuffleEnabled?: boolean;
  onTabChange?: (tab: DrawerTab) => void;
  onSelectQueueIndex?: (index: number) => void;
  onRemoveQueueIndex?: (index: number) => void;
  onToggleShuffle?: () => void;
  onSelectEntry: (entry: HistoryEntry) => void;
  onToggleSelected: (id: string) => void;
  onSelectRange: (ids: string[]) => void;
  onToggleSelectAll: () => void;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
  onClearHistory: () => void;
  onClose: () => void;
  onContextMenuItem: (e: TargetedMouseEvent<HTMLElement>, entry: HistoryEntry) => void;
  onContextMenuDrawer: (e: TargetedMouseEvent<HTMLElement>) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

function HistoryDrawerInner({
  history,
  currentItemId,
  selectedIds,
  hasBottomBar,
  usingMouse = true,
  activeTab = 'history',
  playlist = [],
  currentIndex = 0,
  shuffleEnabled = false,
  onTabChange,
  onSelectQueueIndex,
  onRemoveQueueIndex,
  onToggleShuffle,
  onSelectEntry,
  onToggleSelected,
  onSelectRange,
  onToggleSelectAll,
  onClearSelection,
  onDeleteSelected,
  onClearHistory,
  onClose,
  onContextMenuItem,
  onContextMenuDrawer,
  onMouseEnter,
  onMouseLeave,
}: HistoryDrawerProps) {
  useLocale();
  const isQueueTab = Boolean(onTabChange) && activeTab === 'queue';
  const [searchQuery, setSearchQuery] = useState('');
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const anchorIdRef = useRef<string | null>(null);

  const trimmedQuery = searchQuery.trim();
  const hasQuery = trimmedQuery.length > 0;

  const filteredHistory = useMemo(
    () => filterHistoryEntries(history, searchQuery),
    [history, searchQuery],
  );
  const visibleHistoryRef = useRef(filteredHistory);
  visibleHistoryRef.current = filteredHistory;

  const selectedCount = useMemo(
    () => history.filter((h) => selectedIds.has(h.id)).length,
    [history, selectedIds],
  );
  const allVisibleSelected =
    filteredHistory.length > 0 && filteredHistory.every((h) => selectedIds.has(h.id));

  useEffect(() => {
    if (history.length === 0 && searchQuery) {
      setSearchQuery('');
    }
  }, [history.length, searchQuery]);

  useEffect(() => {
    const drawerEl = drawerRef.current;
    if (drawerEl && !drawerEl.contains(document.activeElement)) {
      if (usingMouse && history.length > 0 && searchInputRef.current) {
        searchInputRef.current.focus({ preventScroll: true });
      } else {
        closeBtnRef.current?.focus({ preventScroll: true });
      }
    }
  }, []);

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
    searchInputRef.current?.focus({ preventScroll: true });
  }, []);

  const handleSelectAllClick = useCallback(() => {
    if (hasQuery) {
      onSelectRange(visibleHistoryRef.current.map((item) => item.id));
      return;
    }
    onToggleSelectAll();
  }, [hasQuery, onSelectRange, onToggleSelectAll]);

  const handleRowClick = useCallback(
    (e: TargetedMouseEvent<HTMLButtonElement>, entry: HistoryEntry, idx: number) => {
      if (e.shiftKey && anchorIdRef.current) {
        e.preventDefault();
        const curHistory = visibleHistoryRef.current;
        const anchorIdx = curHistory.findIndex((item) => item.id === anchorIdRef.current);
        if (anchorIdx !== -1) {
          const start = Math.min(anchorIdx, idx);
          const end = Math.max(anchorIdx, idx);
          onSelectRange(curHistory.slice(start, end + 1).map((item) => item.id));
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
    },
    [onSelectEntry, onSelectRange, onToggleSelected],
  );

  const handleRowContextMenu = useCallback(
    (e: TargetedMouseEvent<HTMLElement>, entry: HistoryEntry) => {
      anchorIdRef.current = entry.id;
      onContextMenuItem(e, entry);
    },
    [onContextMenuItem],
  );

  const headerCount =
    selectedCount > 0
      ? `${selectedCount}/${history.length}`
      : hasQuery
        ? `${filteredHistory.length}/${history.length}`
        : String(history.length);

  return (
    <aside
      ref={drawerRef}
      data-velox-drawer="true"
      aria-label={__('Recent history')}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenuDrawer(e);
      }}
      className={`fixed left-3.5 top-[max(0.875rem,env(safe-area-inset-top))] ${
        hasBottomBar
          ? 'bottom-[max(6.25rem,calc(env(safe-area-inset-bottom)+5.5rem))]'
          : 'bottom-[max(0.875rem,env(safe-area-inset-bottom))]'
      } w-84 max-w-drawer-max rounded-2xl bg-drawer/96 border border-border-strong shadow-2xl flex flex-col z-30`}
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
            {isQueueTab ? __('Queue') : __('Recent history')}
          </span>
          <span className="text-micro text-ink-subtle tabular-nums whitespace-nowrap">
            {isQueueTab
              ? playlist.length > 0
                ? `${Math.min(currentIndex + 1, playlist.length)}/${playlist.length}`
                : '0'
              : headerCount}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isQueueTab && filteredHistory.length > 0 && !allVisibleSelected && (
            <button
              type="button"
              onClick={handleSelectAllClick}
              className="px-2 py-1 rounded-md text-micro font-medium text-sky-400 hover:bg-white/8 hover:text-sky-300 transition-colors duration-75 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              {__('All')}
            </button>
          )}
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={isQueueTab ? __('Close queue') : __('Close history')}
            className="size-7 rounded-lg flex items-center justify-center text-ink-soft hover:text-white hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
      </div>

      {onTabChange && (
        <div
          role="tablist"
          aria-label={__('History & Queue')}
          className="px-2.5 pt-2 pb-1.5 border-b border-border-subtle grid grid-cols-2 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!isQueueTab}
            onClick={() => onTabChange('history')}
            className={`h-8 rounded-lg inline-flex items-center justify-center gap-1.5 text-micro font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
              !isQueueTab
                ? 'bg-white/10 text-ink-bright'
                : 'text-ink-soft hover:text-ink-primary hover:bg-white/[0.05]'
            }`}
          >
            <HistoryIcon className="size-3.5 shrink-0" />
            <span>{__('History')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isQueueTab}
            onClick={() => onTabChange('queue')}
            className={`h-8 rounded-lg inline-flex items-center justify-center gap-1.5 text-micro font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
              isQueueTab
                ? 'bg-white/10 text-ink-bright'
                : 'text-ink-soft hover:text-ink-primary hover:bg-white/[0.05]'
            }`}
          >
            <QueueIcon className="size-3.5 shrink-0" />
            <span>{__('Queue')}</span>
            {playlist.length > 0 && (
              <span className="text-[10px] text-ink-subtle tabular-nums">({playlist.length})</span>
            )}
          </button>
        </div>
      )}

      {!isQueueTab && history.length > 0 && (
        <div className="px-2.5 py-2 border-b border-border-subtle">
          <div className="group relative flex items-center">
            <SearchIcon className="pointer-events-none absolute left-2.5 size-4 text-ink-subtle group-focus-within:text-sky-400 transition-colors" />
            <input
              ref={searchInputRef}
              type="text"
              role="searchbox"
              value={searchQuery}
              aria-label={__('Search history')}
              placeholder={__('Search history…')}
              autoComplete="off"
              spellcheck={false}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
              onContextMenu={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (searchQuery) {
                    setSearchQuery('');
                  } else {
                    onClose();
                  }
                } else if (e.key === 'Enter' && hasQuery && filteredHistory.length > 0) {
                  e.preventDefault();
                  onSelectEntry(filteredHistory[0]);
                }
              }}
              className="w-full h-9 pl-8.5 pr-8 rounded-xl bg-white/[0.05] hover:bg-white/[0.07] focus:bg-white/[0.08] border border-border-subtle focus:border-sky-400/60 text-caption text-ink-primary placeholder:text-ink-subtle select-text outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label={__('Clear search')}
                className="absolute right-1.5 size-6 rounded-md flex items-center justify-center text-ink-subtle hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <CloseIcon className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {isQueueTab ? (
        <>
          {playlist.length > 0 && onToggleShuffle && (
            <div className="px-2.5 py-2 border-b border-border-subtle flex items-center justify-between gap-2">
              <span className="text-micro text-ink-subtle pl-1 truncate">
                {playlist.length === 1
                  ? __('1 item in queue')
                  : __(':count items in queue', { count: playlist.length })}
              </span>
              <button
                type="button"
                aria-pressed={shuffleEnabled}
                onClick={onToggleShuffle}
                className={`inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-lg text-micro font-medium transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                  shuffleEnabled
                    ? 'bg-sky-400/20 text-sky-300 border border-sky-400/35'
                    : 'bg-white/[0.05] text-ink-soft hover:text-white hover:bg-white/10 border border-transparent'
                }`}
              >
                <ShuffleIcon className="size-3.5 shrink-0" />
                <span>{shuffleEnabled ? __('Shuffle: On') : __('Shuffle')}</span>
              </button>
            </div>
          )}

          <div
            role="list"
            className="flex-1 overflow-y-auto velox-scroll px-2.5 py-2 space-y-1.5"
          >
            {playlist.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <p className="text-caption font-medium text-ink-soft">{__('Queue is empty')}</p>
                <p className="mt-1.5 text-micro text-ink-subtle">
                  {__('Open one or more files to build the active queue.')}
                </p>
              </div>
            ) : (
              playlist.map((item, idx) => {
                const isCurrent = idx === currentIndex;
                return (
                  <div
                    key={item.id}
                    role="listitem"
                    className={`group flex items-center gap-2 rounded-xl px-2.5 py-2 border transition-colors ${
                      isCurrent
                        ? 'bg-white/[0.08] border-white/15 text-ink-bright'
                        : 'border-transparent hover:bg-white/[0.06] hover:border-border-subtle text-ink-item'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectQueueIndex?.(idx)}
                      className="min-w-0 flex-1 flex items-center gap-2.5 text-left cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <span
                        className={`size-8 rounded-lg flex items-center justify-center shrink-0 ${
                          isCurrent
                            ? 'bg-sky-400/20 text-sky-300'
                            : 'bg-white/6 text-ink-soft group-hover:text-ink-primary'
                        }`}
                      >
                        {item.isAudio ? (
                          <MusicNoteIcon className="size-4" />
                        ) : (
                          <FilmIcon className="size-4" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate text-label leading-drawer-title ${
                            isCurrent ? 'font-medium text-sky-300' : 'font-medium text-ink-item'
                          }`}
                        >
                          {item.title}
                        </span>
                        <span className="block truncate text-tiny leading-4 text-ink-secondary">
                          {item.subtitle}
                        </span>
                      </span>
                    </button>
                    {onRemoveQueueIndex && (
                      <button
                        type="button"
                        aria-label={__('Remove :title', { title: item.title })}
                        onClick={() => onRemoveQueueIndex(idx)}
                        className="size-7 rounded-lg flex items-center justify-center shrink-0 text-ink-subtle hover:text-rose-300 hover:bg-rose-500/12 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                      >
                        <CloseIcon className="size-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        <div
          role="list"
          className="flex-1 overflow-y-auto velox-scroll px-2.5 py-2 space-y-1.5"
        >
          {history.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <p className="text-caption font-medium text-ink-soft">
                {__('No recent files yet')}
              </p>
              <p className="mt-1.5 text-micro text-ink-subtle">
                {__('Open or drag a video or audio file to see it here.')}
              </p>
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <p className="text-caption font-medium text-ink-soft">
                {__('No matching files')}
              </p>
              <p className="mt-1.5 text-micro text-ink-subtle break-words">
                {__('No history entries match ":query".', { query: trimmedQuery })}
              </p>
              <button
                type="button"
                onClick={handleClearSearch}
                className="mt-3.5 inline-flex items-center px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-border-subtle text-micro font-medium text-sky-400 hover:text-sky-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {__('Clear search')}
              </button>
            </div>
          ) : (
            filteredHistory.map((entry, idx) => (
              <HistoryRow
                key={entry.id}
                entry={entry}
                idx={idx}
                highlightQuery={trimmedQuery}
                isCurrent={currentItemId === entry.id}
                isSelected={selectedIds.has(entry.id)}
                onRowClick={handleRowClick}
                onRowContextMenu={handleRowContextMenu}
              />
            ))
          )}
        </div>
      )}

      {!isQueueTab && history.length > 0 && (
        <div className="px-3 py-2.5 border-t border-border-subtle flex items-center justify-between gap-2">
          {selectedCount > 0 ? (
            <>
              <button
                type="button"
                onClick={onClearSelection}
                aria-label={__('Deselect files')}
                className="min-h-8.5 px-2.5 py-1.5 rounded-lg text-micro font-medium text-ink-soft hover:text-white hover:bg-white/8 transition-colors duration-75 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {__('Deselect')}
              </button>
              <button
                type="button"
                onClick={onDeleteSelected}
                aria-label={
                  selectedCount === 1
                    ? __('Remove 1 selected file from history')
                    : __('Remove :count selected files from history', { count: selectedCount })
                }
                className="inline-flex items-center gap-1.5 min-h-8.5 px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-400/30 text-micro font-semibold text-rose-300 hover:bg-rose-500/25 hover:text-rose-200 transition-colors duration-75 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                <TrashIcon className="size-3.5" />
                <span>{__('Remove (:count)', { count: selectedCount })}</span>
              </button>
            </>
          ) : (
            <>
              <span className="truncate text-tiny text-ink-subtle pl-1">
                {usingMouse ? __('Ctrl / Shift + click') : __('Tap ⋮ for options')}
              </span>
              <button
                type="button"
                onClick={onClearHistory}
                aria-label={__('Clear all history')}
                className="inline-flex items-center gap-1.5 min-h-8.5 px-2.5 py-1.5 rounded-lg text-micro font-medium text-ink-soft hover:text-rose-300 hover:bg-rose-500/12 transition-colors duration-75 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              >
                <TrashIcon className="size-3.5" />
                <span>{__('Clear history')}</span>
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

export const HistoryDrawer = pure(HistoryDrawerInner);

interface HistoryRowProps {
  entry: HistoryEntry;
  idx: number;
  highlightQuery: string;
  isCurrent: boolean;
  isSelected: boolean;
  onRowClick: (e: TargetedMouseEvent<HTMLButtonElement>, entry: HistoryEntry, idx: number) => void;
  onRowContextMenu: (e: TargetedMouseEvent<HTMLElement>, entry: HistoryEntry) => void;
}

function HighlightedText({
  text,
  query,
  isSelected,
}: {
  text: string;
  query: string;
  isSelected: boolean;
}) {
  if (!query) return <>{text}</>;
  const segments = getHighlightSegments(text, query);
  return (
    <>
      {segments.map((segment, i) =>
        segment.matched ? (
          <mark
            key={i}
            className={`rounded-xs px-0.5 ${
              isSelected ? 'bg-white/20 text-white' : 'bg-sky-400/20 text-sky-200'
            }`}
          >
            {segment.text}
          </mark>
        ) : (
          segment.text
        ),
      )}
    </>
  );
}

const HistoryRow = pure(function HistoryRow({
  entry,
  idx,
  highlightQuery,
  isCurrent,
  isSelected,
  onRowClick,
  onRowContextMenu,
}: HistoryRowProps) {
  return (
    <div
      role="listitem"
      data-history-item-id={entry.id}
      data-selected={isSelected ? 'true' : 'false'}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onRowContextMenu(e, entry);
      }}
      className={`group relative overflow-hidden flex items-center gap-2 rounded-xl px-2.5 py-2 border transition-colors [content-visibility:auto] [contain-intrinsic-size:auto_56px] ${
        isSelected
          ? 'bg-sky-400/15 border-sky-400/65 text-white'
          : isCurrent
            ? 'bg-white/[0.08] border-white/15 text-ink-bright'
            : 'border-transparent hover:bg-white/[0.06] hover:border-border-subtle text-ink-item'
      }`}
    >
      <button
        type="button"
        onClick={(e) => onRowClick(e, entry, idx)}
        aria-label={isSelected ? __(':title (selected)', { title: entry.title }) : entry.title}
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
            <HighlightedText text={entry.title} query={highlightQuery} isSelected={isSelected} />
          </span>
          <span
            className={`block truncate text-tiny leading-4 ${
              isSelected ? 'text-sky-200/80' : 'text-ink-secondary'
            }`}
          >
            <HighlightedText text={entry.subtitle} query={highlightQuery} isSelected={isSelected} />
          </span>
        </span>
      </button>

      <button
        type="button"
        aria-label={__('Actions for :title', { title: entry.title })}
        onClick={(e) => {
          e.stopPropagation();
          onRowContextMenu(e, entry);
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
});

