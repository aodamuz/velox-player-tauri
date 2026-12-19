import type { ReadonlySignal } from '@preact/signals';
import type { RefObject, TargetedMouseEvent } from 'preact';
import type { VeloxAudioGraph } from '../../audioCompressor';
import type {
  ConversionFormatId,
  ConversionOptions,
  ConvertSourceRef,
} from '../../converter';
import type {
  ConversionImageSource,
  ConversionProgressState,
  ConversionSourceItem,
  FfmpegDownloadVariant,
} from '../../ffmpegRunner';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import type { ConversionDialogState } from '../../modules/useConversionEngine';
import type { PlaybackClock } from '../../playbackClock';
import type { PlayerAction } from '../../shortcuts';
import type { HistoryEntry } from '../../storage';
import type { UpdaterSnapshot } from '../../updaterLogic';
import {
  activeErrorSignal,
  clearError,
  compressorEnabledSignal,
  contextMenuSignal,
  currentIndexSignal,
  currentItemSignal,
  draggingSeekSignal,
  draggingVolumeSignal,
  drawerOpenSignal,
  drawerTabSignal,
  fullscreenSignal,
  hasSourceSignal,
  hasVideoSignal,
  historySignal,
  isDragOverSignal,
  isPlayingSignal,
  keepAwakeSignal,
  loopingSignal,
  mutedSignal,
  osdTextSignal,
  osdVisibleSignal,
  pendingDeleteSignal,
  playerMenuOpenSignal,
  playlistSignal,
  repeatModeSignal,
  selectedHistoryCountSignal,
  selectedHistoryIdsSignal,
  settingsOpenSignal,
  showControlBarSignal,
  showControlsSignal,
  showVideoPromptSignal,
  showWheelVolumeHudSignal,
  shuffleEnabledSignal,
  speedSignal,
  type DrawerTab,
  visualizerModeSignal,
  visualizerPaletteSignal,
  visualizerSensitivitySignal,
  visualizerTitleVisibleSignal,
  volumeSignal,
} from '../../state/appSignals';
import type {
  PaletteId,
  SensitivityId,
  VisualizerMode,
} from '../visualizer/visualizerOptions';
import { ErrorBanner } from '../feedback/ErrorBanner';
import { HistoryIcon, SpeakerIcon } from '../Icons';
import {
  LazyConfirmDialog,
  LazyContextMenu,
  LazyConversionDialog,
  LazyConversionPanel,
  LazyHistoryDrawer,
  LazyPlayerControlBar,
  LazySettingsDialog,
  LazyUpdatePanel,
} from '../LazyOverlays';
import { pure } from '../pure';
import { LazyAudioVisualizer } from '../visualizer/LazyAudioVisualizer';

export const DragOverlay = pure(function DragOverlay() {
  if (!isDragOverSignal.value) return null;
  return (
    <div className="pointer-events-none fixed inset-3 rounded-2xl border-2 border-dashed border-[#00c2ff]/75 bg-[radial-gradient(ellipse_at_center,rgba(255,106,0,0.08),rgba(0,194,255,0.06)_60%,transparent)] z-40" />
  );
});

export const OsdPill = pure(function OsdPill() {
  const text = osdTextSignal.value;
  if (!text) return null;
  const visible = osdVisibleSignal.value;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed top-20 sm:top-5 left-1/2 -translate-x-1/2 max-w-[calc(100vw-32px)] min-w-40 px-4 h-8.5 rounded-full bg-[#0e111a]/95 border border-white/14 flex items-center justify-center text-caption font-medium text-ink-osd shadow-[0_12px_32px_rgba(0,0,0,0.5)] transition-opacity duration-150 z-40 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <span className="truncate">{text}</span>
    </div>
  );
});

export const WheelVolumeHudSlot = pure(function WheelVolumeHudSlot() {
  const visible = showWheelVolumeHudSignal.value;
  const muted = mutedSignal.value;
  const volume = volumeSignal.value;
  const effectiveRatio = muted ? 0 : Math.min(1, Math.max(0, volume));
  const pct = Math.round(effectiveRatio * 100);
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed right-5 sm:right-6 top-1/2 -translate-y-1/2 z-40 flex flex-col items-center gap-2.5 px-2.5 py-3 rounded-full bg-[#0e111a]/92 border border-white/14 backdrop-blur-md shadow-[0_12px_32px_rgba(0,0,0,0.5)] transition-[opacity,transform] duration-150 ease-out ${
        visible ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-2'
      }`}
    >
      <span className="font-mono text-tiny font-medium text-ink-osd tabular-nums leading-none min-w-[4ch] text-center">
        {pct}%
      </span>
      <div className="relative w-1.5 h-32 rounded-full bg-white/18 overflow-hidden">
        <div
          className={`h-full w-full origin-bottom rounded-full ${
            muted || effectiveRatio <= 0.001 ? 'bg-white/30' : 'bg-sky-400'
          }`}
          style={{ transform: `scaleY(${effectiveRatio})` }}
        />
      </div>
      <SpeakerIcon
        muted={muted}
        volume={volume}
        className={`size-4 shrink-0 ${
          muted || effectiveRatio <= 0.001 ? 'text-ink-subtle' : 'text-ink-control'
        }`}
      />
    </div>
  );
});

export const NowPlayingHeader = pure(function NowPlayingHeader({
  showHistoryButton,
}: {
  showHistoryButton: boolean;
}) {
  const item = currentItemSignal.value;
  if (!item || item.isAudio || showVideoPromptSignal.value) return null;
  const showControls = showControlsSignal.value;
  const total = playlistSignal.value.length;
  const index = currentIndexSignal.value;
  return (
    <header
      className={`pointer-events-none fixed top-0 inset-x-0 z-20 pl-4 sm:pl-6 pt-[max(1rem,env(safe-area-inset-top))] pb-4 flex items-center justify-between gap-4 transition-opacity duration-150 bg-linear-to-b from-black/75 to-transparent ${
        showHistoryButton ? 'pr-32 sm:pr-36' : 'pr-4 sm:pr-6'
      } ${showControls ? 'opacity-100' : 'opacity-0'}`}
    >
      <div className="min-w-0 flex items-center gap-2.5">
        <h1 className="truncate text-sm font-semibold text-ink-bright">{item.title}</h1>
        {total > 1 && (
          <span className="text-micro text-ink-soft tabular-nums whitespace-nowrap shrink-0">
            · {index + 1}/{total}
          </span>
        )}
      </div>
    </header>
  );
});

export const AudioStageSlot = pure(function AudioStageSlot({
  audioGraphRef,
  reserveTopRight,
  onClick,
}: {
  audioGraphRef: RefObject<VeloxAudioGraph | null>;
  reserveTopRight: boolean;
  onClick: () => void;
}) {
  useLocale();
  const item = currentItemSignal.value;
  if (!item || !item.isAudio) return null;
  const total = playlistSignal.value.length;
  const index = currentIndexSignal.value;
  return (
    <LazyAudioVisualizer
      isPlaying={isPlayingSignal.value}
      title={item.title}
      subtitle={
        total > 1
          ? __('Track :current of :total', { current: index + 1, total })
          : __('Audio track')
      }
      compressorEnabled={compressorEnabledSignal.value}
      audioGraph={audioGraphRef.current}
      mode={visualizerModeSignal.value}
      palette={visualizerPaletteSignal.value}
      sensitivity={visualizerSensitivitySignal.value}
      titleVisible={visualizerTitleVisibleSignal.value}
      reserveTopRight={reserveTopRight}
      onClick={onClick}
    />
  );
});

export const HistoryTrigger = pure(function HistoryTrigger({
  showHistoryButton,
  onOpen,
}: {
  showHistoryButton: boolean;
  onOpen: () => void;
}) {
  useLocale();
  if (!hasSourceSignal.value || drawerOpenSignal.value || !showHistoryButton) return null;
  const count = historySignal.value.length;
  const showControls = showControlsSignal.value;
  const hasVideo = hasVideoSignal.value;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={count > 0 ? __('Show history (:count)', { count }) : __('Show history')}
      className={`fixed top-[max(0.875rem,env(safe-area-inset-top))] right-3.5 z-20 inline-flex items-center gap-1.5 min-h-10 px-3 rounded-xl bg-surface/96 border border-border-strong text-caption font-medium text-ink-primary hover:text-white hover:bg-panel active:scale-[0.98] shadow-lg transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
        showControls || !hasVideo ? 'opacity-100' : 'opacity-55'
      }`}
    >
      <HistoryIcon className="size-4 text-sky-400 shrink-0" />
      <span>{__('History')}</span>
      {count > 0 && <span className="text-micro text-ink-soft tabular-nums">({count})</span>}
    </button>
  );
});

export const EdgeHistoryHandle = pure(function EdgeHistoryHandle({
  showHistoryButton,
  onOpen,
}: {
  showHistoryButton: boolean;
  onOpen: () => void;
}) {
  useLocale();
  if (!hasSourceSignal.value || drawerOpenSignal.value || showHistoryButton) return null;
  if (!showControlsSignal.value && hasVideoSignal.value) return null;
  return (
    <button
      type="button"
      aria-label={__('Open recent history')}
      onMouseEnter={onOpen}
      onClick={onOpen}
      className="fixed left-edge-offset top-1/2 -translate-y-edge-center-offset w-1 h-14 rounded-full bg-white/15 hover:bg-sky-400/80 transition-colors cursor-pointer z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
    />
  );
});

export const DrawerBackdrop = pure(function DrawerBackdrop({
  showHistoryButton,
  onClose,
}: {
  showHistoryButton: boolean;
  onClose: () => void;
}) {
  if (!drawerOpenSignal.value) return null;
  return (
    <div
      aria-hidden="true"
      onClick={onClose}
      className={`fixed inset-0 z-25 ${showHistoryButton ? 'bg-black/55' : 'bg-transparent'}`}
    />
  );
});

const handleDrawerTabChange = (tab: DrawerTab) => {
  drawerTabSignal.value = tab;
};

export const HistoryDrawerSlot = pure(function HistoryDrawerSlot({
  usingMouse,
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
}: {
  usingMouse: boolean;
  onSelectQueueIndex: (index: number) => void;
  onRemoveQueueIndex: (index: number) => void;
  onToggleShuffle: () => void;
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
}) {
  if (!drawerOpenSignal.value) return null;
  return (
    <LazyHistoryDrawer
      history={historySignal.value}
      currentItemId={currentItemSignal.value?.id ?? null}
      selectedIds={selectedHistoryIdsSignal.value}
      hasBottomBar={showControlBarSignal.value}
      usingMouse={usingMouse}
      activeTab={drawerTabSignal.value}
      playlist={playlistSignal.value}
      currentIndex={currentIndexSignal.value}
      shuffleEnabled={shuffleEnabledSignal.value}
      onTabChange={handleDrawerTabChange}
      onSelectQueueIndex={onSelectQueueIndex}
      onRemoveQueueIndex={onRemoveQueueIndex}
      onToggleShuffle={onToggleShuffle}
      onSelectEntry={onSelectEntry}
      onToggleSelected={onToggleSelected}
      onSelectRange={onSelectRange}
      onToggleSelectAll={onToggleSelectAll}
      onClearSelection={onClearSelection}
      onDeleteSelected={onDeleteSelected}
      onClearHistory={onClearHistory}
      onClose={onClose}
      onContextMenuItem={onContextMenuItem}
      onContextMenuDrawer={onContextMenuDrawer}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    />
  );
});

export const ContextMenuSlot = pure(function ContextMenuSlot({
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
}: {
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
  onSelectLocale: (code: string) => void;
  onOpenSettings: () => void;
  onCheckUpdates: () => void;
}) {
  const menu = contextMenuSignal.value;
  if (!menu) return null;
  return (
    <LazyContextMenu
      menu={menu}
      isPlaying={isPlayingSignal.value}
      selectedCount={selectedHistoryCountSignal.value}
      visualizerMode={visualizerModeSignal.value}
      visualizerPalette={visualizerPaletteSignal.value}
      visualizerSensitivity={visualizerSensitivitySignal.value}
      visualizerTitleVisible={visualizerTitleVisibleSignal.value}
      keepAwake={keepAwakeSignal.value}
      onClose={onClose}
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
  );
});

export const ConversionDialogSlot = pure(function ConversionDialogSlot({
  dialogSignal,
  onPickMoreFiles,
  onAddDroppedFiles,
  onRemoveSource,
  onStart,
  onClose,
}: {
  dialogSignal: ReadonlySignal<ConversionDialogState>;
  onPickMoreFiles: () => void;
  onAddDroppedFiles: (files: FileList | File[]) => void;
  onRemoveSource: (id: string) => void;
  onStart: (
    sources: ConversionSourceItem[],
    format: ConversionFormatId,
    options: ConversionOptions,
    ffmpegVariant?: FfmpegDownloadVariant,
    videoCoverImage?: ConversionImageSource | null,
  ) => void;
  onClose: () => void;
}) {
  const dialog = dialogSignal.value;
  if (!dialog.open) return null;
  return (
    <LazyConversionDialog
      open={dialog.open}
      initialFormat={dialog.format}
      sources={dialog.sources}
      onPickMoreFiles={onPickMoreFiles}
      onAddDroppedFiles={onAddDroppedFiles}
      onRemoveSource={onRemoveSource}
      onStart={onStart}
      onClose={onClose}
    />
  );
});

export const ConversionPanelSlot = pure(function ConversionPanelSlot({
  stateSignal,
  onCancel,
  onDismiss,
}: {
  stateSignal: ReadonlySignal<ConversionProgressState | null>;
  onCancel: () => void;
  onDismiss: () => void;
}) {
  const state = stateSignal.value;
  if (!state) return null;
  return <LazyConversionPanel state={state} onCancel={onCancel} onDismiss={onDismiss} />;
});

const handleDragSeekChange = (dragging: boolean) => {
  draggingSeekSignal.value = dragging;
};

const handleDragVolumeChange = (dragging: boolean) => {
  draggingVolumeSignal.value = dragging;
};

const handlePlayerMenuOpenChange = (open: boolean) => {
  playerMenuOpenSignal.value = open;
};

export const ControlBarSlot = pure(function ControlBarSlot({
  playbackClock,
  volBarRef,
  onActivity,
  onHoverChange,
  onSeekRatio,
  onVolumeAtClientX,
  onAction,
  onSelectSpeed,
  onOpenConverter,
  onOpenSettings,
  onToggleShuffle,
}: {
  playbackClock: PlaybackClock;
  volBarRef: RefObject<HTMLDivElement | null>;
  onActivity: () => void;
  onHoverChange: (hovering: boolean) => void;
  onSeekRatio: (ratio: number) => void;
  onVolumeAtClientX: (clientX: number, cachedRect?: DOMRect | null) => void;
  onAction: (action: PlayerAction) => void;
  onSelectSpeed: (speed: number) => void;
  onOpenConverter: () => void;
  onOpenSettings: () => void;
  onToggleShuffle: () => void;
}) {
  if (!showControlBarSignal.value) return null;
  return (
    <LazyPlayerControlBar
      hasVideo={hasVideoSignal.value}
      isPlaying={isPlayingSignal.value}
      playbackClock={playbackClock}
      volume={volumeSignal.value}
      muted={mutedSignal.value}
      compressorEnabled={compressorEnabledSignal.value}
      speed={speedSignal.value}
      looping={loopingSignal.value}
      repeatMode={repeatModeSignal.value}
      shuffleEnabled={shuffleEnabledSignal.value}
      fullscreen={fullscreenSignal.value}
      drawerOpen={drawerOpenSignal.value}
      draggingSeek={draggingSeekSignal.value}
      draggingVolume={draggingVolumeSignal.value}
      showControls={showControlsSignal.value}
      volBarRef={volBarRef}
      onActivity={onActivity}
      onHoverChange={onHoverChange}
      onMenuOpenChange={handlePlayerMenuOpenChange}
      onDragSeekChange={handleDragSeekChange}
      onDragVolumeChange={handleDragVolumeChange}
      onSeekRatio={onSeekRatio}
      onVolumeAtClientX={onVolumeAtClientX}
      onAction={onAction}
      onSelectSpeed={onSelectSpeed}
      onOpenConverter={onOpenConverter}
      onOpenSettings={onOpenSettings}
      onToggleShuffle={onToggleShuffle}
    />
  );
});

export const UpdatePanelSlot = pure(function UpdatePanelSlot({
  snapshotSignal,
  onCheckNow,
  onInstall,
  onDismiss,
}: {
  snapshotSignal: ReadonlySignal<UpdaterSnapshot>;
  onCheckNow: () => void;
  onInstall: () => void;
  onDismiss: () => void;
}) {
  const snapshot = snapshotSignal.value;
  if (!snapshot.panelOpen) return null;
  return (
    <LazyUpdatePanel
      snapshot={snapshot}
      hasBottomBar={showControlBarSignal.value}
      onCheckNow={onCheckNow}
      onInstall={onInstall}
      onDismiss={onDismiss}
    />
  );
});

export const ErrorBannerSlot = pure(function ErrorBannerSlot() {
  const activeError = activeErrorSignal.value;
  if (!activeError) return null;
  return (
    <ErrorBanner
      error={activeError}
      hasBottomBar={showControlBarSignal.value}
      onDismiss={clearError}
    />
  );
});

export const ConfirmDialogSlot = pure(function ConfirmDialogSlot({
  onConfirm,
  onCancel,
}: {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useLocale();
  const pendingDelete = pendingDeleteSignal.value;
  if (!pendingDelete) return null;

  let title: string;
  let description: string;
  let confirmLabel: string;

  if (pendingDelete.kind === 'single') {
    title = __('Remove from history?');
    description = __(
      '":title" will be removed from recent history. Original files will not be deleted.',
      { title: pendingDelete.entry.title },
    );
    confirmLabel = __('Remove');
  } else if (pendingDelete.kind === 'selected') {
    const count = pendingDelete.ids.length;
    title =
      count === 1
        ? __('Remove 1 file from history?')
        : __('Remove :count files from history?', { count });
    description =
      count === 1
        ? __('The selected item will be removed from recent history. The original file will not be deleted.')
        : __(':count selected items will be removed from recent history. Original files will not be deleted.', {
            count,
          });
    confirmLabel = __('Remove (:count)', { count });
  } else {
    title = __('Clear all history?');
    description =
      pendingDelete.count === 1
        ? __('1 item will be removed from recent history. Original files will not be deleted.')
        : __(':count items will be removed from recent history. Original files will not be deleted.', {
            count: pendingDelete.count,
          });
    confirmLabel = __('Clear history');
  }

  return (
    <LazyConfirmDialog
      open={true}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
});

export const SettingsDialogSlot = pure(function SettingsDialogSlot({
  onSelectLocale,
  onToggleKeepAwake,
  onToggleCompressor,
  onCheckUpdates,
  onClose,
}: {
  onSelectLocale: (code: string) => void;
  onToggleKeepAwake: () => void;
  onToggleCompressor: () => void;
  onCheckUpdates: () => void;
  onClose: () => void;
}) {
  if (!settingsOpenSignal.value) return null;
  return (
    <LazySettingsDialog
      open={true}
      keepAwake={keepAwakeSignal.value}
      compressorEnabled={compressorEnabledSignal.value}
      onSelectLocale={onSelectLocale}
      onToggleKeepAwake={onToggleKeepAwake}
      onToggleCompressor={onToggleCompressor}
      onCheckUpdates={onCheckUpdates}
      onClose={onClose}
    />
  );
});
