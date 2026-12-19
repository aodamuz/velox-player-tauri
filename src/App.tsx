import { batch, effect } from '@preact/signals';
import type {
  TargetedDragEvent,
  TargetedMouseEvent,
  TargetedWheelEvent,
} from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isTauri } from '@tauri-apps/api/core';
import { EmptyStage } from './components/player/EmptyStage';
import {
  AudioStageSlot,
  ConfirmDialogSlot,
  ContextMenuSlot,
  ControlBarSlot,
  ConversionDialogSlot,
  ConversionPanelSlot,
  DragOverlay,
  DrawerBackdrop,
  EdgeHistoryHandle,
  ErrorBannerSlot,
  HistoryDrawerSlot,
  HistoryTrigger,
  NowPlayingHeader,
  OsdPill,
  SettingsDialogSlot,
  UpdatePanelSlot,
  WheelVolumeHudSlot,
} from './components/player/ReactiveSlots';
import {
  LazyVideoEnginePrompt,
  preloadContextMenu,
  preloadPlayerOverlays,
} from './components/LazyOverlays';
import { PlaybackClock } from './playbackClock';
import type {
  PaletteId,
  SensitivityId,
  VisualizerMode,
} from './components/visualizer/visualizerOptions';
import { ContextZone, resolveContextTarget } from './converter';
import {
  checkMediaPathExists,
  listenNativeDrop,
  listenOpenFiles,
  listenResetPlayer,
  openNativeMediaDialog,
  resolveWebMediaUrl,
  setNativeFullscreen,
  takePendingFiles,
} from './mediaEngine';
import { useAudioEngine } from './modules/useAudioEngine';
import { useConversionEngine } from './modules/useConversionEngine';
import { useKeepAwake } from './modules/useKeepAwake';
import { useUpdater } from './modules/useUpdater';
import { useVideoEngine } from './modules/useVideoEngine';
import { __, getLocaleDisplayName, loadLocale } from './localization';
import { getKeepAwakeStatus } from './keepAwake';
import {
  clearResumePosition,
  createIdlePlaybackSnapshot,
  cycleRepeatMode,
  dedupeById,
  formatErrorDetail,
  formatMediaPlaybackError,
  isAbortError,
  mergePlaylistItems,
  removePlaylistItemAt,
  removeResumePositionsForIds,
  resolveHistoryEntryPath,
  resolveNextAction,
  resolveNextIndexOnTrackEnd,
  resolvePlaybackBackend,
  resolvePrevAction,
  resolveResumePosition,
  resolveShuffledTrackStep,
  shouldMergeOsOpenBurst,
  shouldShowVideoEnginePrompt,
  shouldUseTransparentWebview,
  updateResumePositions,
} from './playerState';
import {
  buildMediaId,
  createMediaItemFromPath,
  extractSubtitle,
  isAudioFile,
  isSupportedMediaFile,
  isSupportedMediaPath,
  MediaItem,
  naturalCompare,
} from './playlist';
import { formatDuration, mapKeyDown, PlayerAction } from './shortcuts';
import {
  HistoryEntry,
  loadPersistedState,
  recordHistoryEntry,
  savePersistedState,
} from './storage';
import {
  anyOverlayOpenSignal,
  bumpControlsActivity,
  cancelAllUiTimers,
  clearDrawerLeaveTimer,
  clearError,
  clearOsdTimer,
  compressorEnabledSignal,
  contextMenuSignal,
  controlsVisibleSignal,
  conversionDialogOpenSignal,
  currentIndexSignal,
  currentItemSignal,
  drawerOpenSignal,
  fullscreenSignal,
  hasSourceSignal,
  hideCursorSignal,
  historySignal,
  hoveringControlsSignal,
  initializeAppSignals,
  isDragOverSignal,
  isPlayingSignal,
  keepAwakeSignal,
  localePrefSignal,
  loopingSignal,
  mutedSignal,
  osdTextSignal,
  osdVisibleSignal,
  pendingDeleteSignal,
  playlistSignal,
  repeatModeSignal,
  reportError,
  resumePositionsSignal,
  scheduleDrawerClose,
  selectedHistoryIdsSignal,
  setControlBarHovering,
  settingsOpenSignal,
  showOsd,
  showVideoPromptSignal,
  showWheelVolumeHud,
  shuffleEnabledSignal,
  speedSignal,
  usingMouseSignal,
  visualizerModeSignal,
  visualizerPaletteSignal,
  visualizerSensitivitySignal,
  visualizerTitleVisibleSignal,
  volumeSignal,
} from './state/appSignals';
import { useInputMode } from './useInputMode';

const LEFT_TRIGGER_PX = 24;
const PERSIST_DEBOUNCE_MS = 250;

const setIsPlaying = (playing: boolean) => {
  isPlayingSignal.value = playing;
};

const applyVolumeDelta = (delta: number): number => {
  const next = Math.min(1, Math.max(0, volumeSignal.peek() + delta));
  batch(() => {
    volumeSignal.value = next;
    if (mutedSignal.peek() && next > 0) {
      mutedSignal.value = false;
    }
  });
  return next;
};

const closeDrawer = () => {
  drawerOpenSignal.value = false;
};

const closeContextMenu = () => {
  contextMenuSignal.value = null;
};

const cancelPendingDelete = () => {
  pendingDeleteSignal.value = null;
};

const closeSettings = () => {
  settingsOpenSignal.value = false;
};

const setNativeDragOver = (over: boolean) => {
  isDragOverSignal.value = over;
};

const handleOpenSettings = () => {
  settingsOpenSignal.value = true;
  bumpControlsActivity();
};

const handleDrawerEnter = () => {
  if (!usingMouseSignal.peek()) return;
  clearDrawerLeaveTimer();
};

const handleSelectVisualizerMode = (m: VisualizerMode) => {
  visualizerModeSignal.value = m;
  bumpControlsActivity();
};

const handleSelectVisualizerPalette = (p: PaletteId) => {
  visualizerPaletteSignal.value = p;
  bumpControlsActivity();
};

const handleSelectVisualizerSensitivity = (s: SensitivityId) => {
  visualizerSensitivitySignal.value = s;
  bumpControlsActivity();
};

const handleToggleVisualizerTitle = () => {
  visualizerTitleVisibleSignal.value = !visualizerTitleVisibleSignal.peek();
  bumpControlsActivity();
};

const handleToggleKeepAwake = () => {
  const next = !keepAwakeSignal.peek();
  keepAwakeSignal.value = next;
  showOsd(next ? __('Keep screen awake: On') : __('Keep screen awake: Off'));
  bumpControlsActivity();
};

const handleSelectLocale = (code: string) => {
  void loadLocale(code).then((resolved) => {
    localePrefSignal.value = resolved;
    showOsd(__('Language: :lang', { lang: getLocaleDisplayName(resolved) }));
  });
  bumpControlsActivity();
};

const handleSelectSpeed = (nextSpeed: number) => {
  const clamped = Math.min(4.0, Math.max(0.25, Number(nextSpeed.toFixed(2))));
  speedSignal.value = clamped;
  showOsd(__('Speed :speedx', { speed: clamped.toFixed(2) }));
  bumpControlsActivity();
};

const openDrawerFromTrigger = () => {
  clearDrawerLeaveTimer();
  if (!drawerOpenSignal.peek()) {
    drawerOpenSignal.value = true;
  }
  bumpControlsActivity();
};

const toggleSelectHistoryItem = (id: string) => {
  const prev = selectedHistoryIdsSignal.peek();
  const next = new Set(prev);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  selectedHistoryIdsSignal.value = next;
};

const toggleSelectAllHistory = () => {
  const history = historySignal.peek();
  const prev = selectedHistoryIdsSignal.peek();
  if (history.length === 0) {
    if (prev.size > 0) selectedHistoryIdsSignal.value = new Set();
    return;
  }
  const allSelected = history.every((h) => prev.has(h.id));
  if (allSelected) {
    if (prev.size > 0) selectedHistoryIdsSignal.value = new Set();
    return;
  }
  selectedHistoryIdsSignal.value = new Set(history.map((h) => h.id));
};

const selectHistoryRange = (ids: string[]) => {
  if (ids.length === 0) return;
  const prev = selectedHistoryIdsSignal.peek();
  let changed = false;
  const next = new Set(prev);
  for (const id of ids) {
    if (!next.has(id)) {
      next.add(id);
      changed = true;
    }
  }
  if (changed) selectedHistoryIdsSignal.value = next;
};

const clearHistorySelection = () => {
  if (selectedHistoryIdsSignal.peek().size > 0) {
    selectedHistoryIdsSignal.value = new Set();
  }
};

const requestRemoveHistoryItem = (id: string) => {
  const entry = historySignal.peek().find((item) => item.id === id);
  if (!entry) return;
  pendingDeleteSignal.value = { kind: 'single', entry };
};

const requestRemoveSelectedHistory = () => {
  const selected = selectedHistoryIdsSignal.peek();
  const ids = historySignal
    .peek()
    .filter((item) => selected.has(item.id))
    .map((item) => item.id);
  if (ids.length === 0) return;
  pendingDeleteSignal.value = { kind: 'selected', ids };
};

const requestClearHistory = () => {
  const count = historySignal.peek().length;
  if (count === 0) return;
  pendingDeleteSignal.value = { kind: 'all', count };
};

const openContextMenuAt = (
  x: number,
  y: number,
  zone: ContextZone,
  clickedHistoryId?: string,
) => {
  bumpControlsActivity();
  const selected = selectedHistoryIdsSignal.peek();
  const target = resolveContextTarget({
    zone,
    clickedHistoryId,
    currentItem: currentItemSignal.peek(),
    history: historySignal.peek(),
    selectedHistoryIds: Array.from(selected),
  });
  contextMenuSignal.value = {
    x,
    y,
    target,
    clickedHistorySelected: clickedHistoryId ? selected.has(clickedHistoryId) : undefined,
  };
};

const handleContextMenuHistoryItem = (
  e: TargetedMouseEvent<HTMLElement>,
  entry: HistoryEntry,
) => {
  openContextMenuAt(e.clientX, e.clientY, 'history-item', entry.id);
};

const handleContextMenuDrawer = (e: TargetedMouseEvent<HTMLElement>) => {
  openContextMenuAt(e.clientX, e.clientY, 'history-empty');
};

const handleStageMouseMove = (e: TargetedMouseEvent<HTMLDivElement>) => {
  bumpControlsActivity();
  if (!usingMouseSignal.peek()) return;
  if (e.clientX <= LEFT_TRIGGER_PX && e.clientX >= 0) {
    clearDrawerLeaveTimer();
    if (!drawerOpenSignal.peek()) {
      drawerOpenSignal.value = true;
    }
  }
};

export function App() {
  const isDesktopTauri = useMemo(() => isTauri(), []);
  const initialPrefs = useMemo(
    () => loadPersistedState(isDesktopTauri, isDesktopTauri),
    [isDesktopTauri],
  );

  const signalsInitializedRef = useRef(false);
  if (!signalsInitializedRef.current) {
    signalsInitializedRef.current = true;
    initializeAppSignals(initialPrefs);
  }

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const convertFileInputRef = useRef<HTMLInputElement | null>(null);
  const volBarRef = useRef<HTMLDivElement | null>(null);

  // Keep in-session File/URL map so clicking items in History Drawer replays immediately
  const sessionFilesRef = useRef<Map<string, MediaItem>>(new Map());
  const playbackClockRef = useRef<PlaybackClock | null>(null);
  if (!playbackClockRef.current) {
    playbackClockRef.current = new PlaybackClock();
  }
  const lastOsOpenTimeRef = useRef<number>(0);
  const lastOsdPctRef = useRef<number>(-1);
  const lastResumeSavedAtMsRef = useRef<number>(0);
  const resumedTrackIdRef = useRef<string | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const persistDirtyRef = useRef<boolean>(false);

  const { usingMouse, showHistoryButton } = useInputMode();
  useLayoutEffect(() => {
    usingMouseSignal.value = usingMouse;
  }, [usingMouse]);

  // App ONLY subscribes to structural media identity (empty vs audio vs video).
  // All high-frequency UI, OSD, hover, drag, volume, speed, history, overlay,
  // visualizer, updater, and conversion updates bypass App() completely via signals.
  const currentItem = currentItemSignal.value;
  const hasSource = currentItem !== null;
  const hasVideo = currentItem !== null && !currentItem.isAudio;

  const persistCurrentResumePosition = useCallback((force = false) => {
    const item = currentItemSignal.peek();
    const clock = playbackClockRef.current;
    if (!item || !clock) return;
    const now = performance.now();
    if (!force && now - lastResumeSavedAtMsRef.current < 4000) return;
    lastResumeSavedAtMsRef.current = now;
    const prev = resumePositionsSignal.peek();
    const next = updateResumePositions(prev, item.id, clock.getCurrentTime(), clock.getDuration());
    if (next !== prev) {
      resumePositionsSignal.value = next;
    }
  }, []);

  const writePersistedSnapshotNow = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    savePersistedState(
      {
        volume: volumeSignal.peek(),
        muted: mutedSignal.peek(),
        compressorEnabled: compressorEnabledSignal.peek(),
        keepAwake: keepAwakeSignal.peek(),
        locale: localePrefSignal.peek(),
        history: historySignal.peek(),
        resumePositions: resumePositionsSignal.peek(),
      },
      isDesktopTauri,
    );
    persistDirtyRef.current = false;
  }, [isDesktopTauri]);

  const flushPersistedState = useCallback(() => {
    persistCurrentResumePosition(true);
    if (!persistDirtyRef.current) return;
    writePersistedSnapshotNow();
  }, [persistCurrentResumePosition, writePersistedSnapshotNow]);

  const advancePlaylistIndex = useCallback(
    (idx: number, clearCompletedCurrent = false) => {
      const prevItem = currentItemSignal.peek();
      const nextItem = playlistSignal.peek()[idx];
      if (!nextItem) return;
      if (clearCompletedCurrent && prevItem) {
        const cleared = clearResumePosition(resumePositionsSignal.peek(), prevItem.id);
        if (cleared !== resumePositionsSignal.peek()) {
          resumePositionsSignal.value = cleared;
        }
      } else {
        persistCurrentResumePosition(true);
      }
      resumedTrackIdRef.current = null;
      playbackClockRef.current?.reset();
      batch(() => {
        currentIndexSignal.value = idx;
        historySignal.value = recordHistoryEntry(historySignal.peek(), {
          id: nextItem.id,
          title: nextItem.title,
          subtitle: nextItem.subtitle,
          isAudio: nextItem.isAudio,
        });
      });
      showOsd(nextItem.title);
    },
    [persistCurrentResumePosition],
  );

  const handleVideoEndReached = useCallback(() => {
    const current = currentItemSignal.peek();
    const repeatMode = repeatModeSignal.peek();
    if (current && repeatMode !== 'one') {
      const cleared = clearResumePosition(resumePositionsSignal.peek(), current.id);
      if (cleared !== resumePositionsSignal.peek()) {
        resumePositionsSignal.value = cleared;
      }
    }
    const nextIdx = resolveNextIndexOnTrackEnd(
      currentIndexSignal.peek(),
      playlistSignal.peek().length,
      repeatMode,
      shuffleEnabledSignal.peek(),
    );
    if (nextIdx !== null) {
      advancePlaylistIndex(nextIdx, true);
    }
  }, [advancePlaylistIndex]);

  // =========================================================================
  // Independent Engine 1: Format Conversion (external FFmpeg, MP3/WAV/MP4)
  // =========================================================================
  const conversionEngine = useConversionEngine({
    currentItem: currentItemSignal,
    sessionFilesRef,
    convertFileInputRef,
    onShowOsd: showOsd,
    onReportError: reportError,
  });

  // =========================================================================
  // Independent Engine: Signed Automatic & Manual Updates (Tauri v2 Updater)
  // =========================================================================
  const { updaterSignal, checkForUpdates, installUpdate, dismissPanel: dismissUpdatePanel } =
    useUpdater(showOsd, flushPersistedState);

  // =========================================================================
  // Independent Engine 2: Native 4K60 Desktop Video (libmpv gpu-next+d3d11va)
  // =========================================================================
  const [mpvActiveHint, setMpvActiveHint] = useState<boolean>(false);
  const videoEngine = useVideoEngine({
    isDesktop: isDesktopTauri,
    playbackClockRef,
    currentItem,
    active: mpvActiveHint,
    volume: volumeSignal,
    muted: mutedSignal,
    speed: speedSignal,
    looping: loopingSignal,
    compressorEnabled: compressorEnabledSignal,
    onPlayingChange: setIsPlaying,
    onEndReached: handleVideoEndReached,
    onShowOsd: showOsd,
    onReportError: reportError,
  });

  // Strict router separating Audio (HTML5), Desktop Video (libmpv only), and Web Video (HTML5)
  const playbackBackend = resolvePlaybackBackend(
    isDesktopTauri,
    videoEngine.mpvAvailable,
    currentItem,
  );
  const isMpvMode = playbackBackend === 'video-mpv';
  const needsMpvInstall = playbackBackend === 'video-needs-mpv';
  const showVideoPrompt = shouldShowVideoEnginePrompt(
    needsMpvInstall,
    isMpvMode,
    videoEngine.isBusyInstalling,
  );
  const isHtmlEngineActive =
    playbackBackend === 'audio-html' || playbackBackend === 'video-html-web';
  const isMpvModeRef = useRef<boolean>(false);
  isMpvModeRef.current = isMpvMode;
  const showVideoPromptRef = useRef<boolean>(false);
  showVideoPromptRef.current = showVideoPrompt;
  const transparentMpvSurface =
    shouldUseTransparentWebview(isMpvMode, hasVideo, videoEngine.surfaceReady) &&
    !showVideoPrompt;

  // Keep root CSS transparency and prompt signal synchronized synchronously before paint
  useLayoutEffect(() => {
    showVideoPromptSignal.value = showVideoPrompt;
    document.documentElement.classList.toggle('velox-mpv-video', transparentMpvSurface);
  }, [showVideoPrompt, transparentMpvSurface]);

  useEffect(() => {
    setMpvActiveHint(isMpvMode);
  }, [isMpvMode]);

  // Direct DOM cursor + data-keep-awake sync via signal effect (zero App re-render)
  useEffect(() => {
    return effect(() => {
      const el = containerRef.current;
      if (!el) return;
      const hide = hideCursorSignal.value;
      el.classList.toggle('cursor-none', hide);
      el.classList.toggle('cursor-default', !hide);
    });
  }, []);

  useEffect(() => {
    return effect(() => {
      const el = containerRef.current;
      if (!el) return;
      el.dataset.keepAwake = getKeepAwakeStatus(
        keepAwakeSignal.value,
        hasSourceSignal.value,
        isPlayingSignal.value,
      );
    });
  }, []);

  // =========================================================================
  // Independent Engine 3: Audio Engine (HTML5 + Web Audio; also web video)
  // =========================================================================
  const audioEngine = useAudioEngine({
    mediaRef: videoRef,
    playbackClockRef,
    currentItem,
    active: isHtmlEngineActive,
    volume: volumeSignal,
    muted: mutedSignal,
    speed: speedSignal,
    looping: loopingSignal,
    compressorEnabled: compressorEnabledSignal,
    onPlayingChange: setIsPlaying,
    onReportError: reportError,
  });

  useKeepAwake({
    enabled: keepAwakeSignal,
    hasSource: hasSourceSignal,
    isPlaying: isPlayingSignal,
    isDesktop: isDesktopTauri,
  });

  // Load saved non-English translation pack automatically on startup
  useEffect(() => {
    if (initialPrefs.locale && initialPrefs.locale !== 'en') {
      void loadLocale(initialPrefs.locale);
    }
  }, [initialPrefs.locale]);

  // Debounce localStorage writes via signal effect (zero App re-render on pref/volume changes)
  useEffect(() => {
    let isFirst = true;

    const readSnapshot = () => ({
      volume: volumeSignal.value,
      muted: mutedSignal.value,
      compressorEnabled: compressorEnabledSignal.value,
      keepAwake: keepAwakeSignal.value,
      locale: localePrefSignal.value,
      history: isDesktopTauri ? historySignal.value : historySignal.peek(),
      resumePositions: isDesktopTauri ? resumePositionsSignal.value : resumePositionsSignal.peek(),
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPersistedState();
      }
    };

    const dispose = effect(() => {
      const next = readSnapshot();
      if (isFirst) {
        isFirst = false;
        return;
      }
      persistDirtyRef.current = true;
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        savePersistedState(next, isDesktopTauri);
        persistDirtyRef.current = false;
      }, PERSIST_DEBOUNCE_MS);
    });

    window.addEventListener('pagehide', flushPersistedState);
    window.addEventListener('beforeunload', flushPersistedState);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      dispose();
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      window.removeEventListener('pagehide', flushPersistedState);
      window.removeEventListener('beforeunload', flushPersistedState);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushPersistedState();
    };
  }, [flushPersistedState, isDesktopTauri]);

  // Throttled playback resume position tracking + automatic restore on track duration load
  useEffect(() => {
    const clock = playbackClockRef.current;
    if (!clock) return;
    return clock.subscribe(() => {
      const item = currentItemSignal.peek();
      if (!item) return;
      const duration = clock.getDuration();
      if (duration <= 0) return;

      if (resumedTrackIdRef.current !== item.id) {
        resumedTrackIdRef.current = item.id;
        const saved = resumePositionsSignal.peek()[item.id];
        const target = resolveResumePosition(saved, duration);
        if (target !== null && Math.abs(clock.getCurrentTime() - target) > 3) {
          if (isMpvModeRef.current) {
            void videoEngine.api.seek(target, false).catch(() => {});
          } else if (videoRef.current) {
            videoRef.current.currentTime = target;
          }
          clock.setCurrentTime(target);
          showOsd(__('Resumed at :time', { time: formatDuration(target) }));
        }
        return;
      }

      persistCurrentResumePosition(false);
    });
  }, [persistCurrentResumePosition, videoEngine.api]);

  // Keep window/document title synced via signal effect
  useEffect(() => {
    return effect(() => {
      const item = currentItemSignal.value;
      const total = playlistSignal.value.length;
      const idx = currentIndexSignal.value;
      if (!item) {
        document.title = 'Velox Player';
        return;
      }
      const pos = total > 0 ? `[${idx + 1}/${total}] ` : '';
      document.title = `${item.title} ${pos}— Velox Player`;
    });
  }, []);

  // Pre-warm lightweight UI overlays on idle; Three.js visualizer loads strictly when audio opens
  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const warmup = () => {
      preloadPlayerOverlays();
      preloadContextMenu();
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(warmup, { timeout: 1200 });
      return () => win.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(warmup, 350);
    return () => window.clearTimeout(timer);
  }, []);

  // Revoke object URLs on unmount
  useEffect(() => {
    const map = sessionFilesRef.current;
    return () => {
      for (const item of map.values()) {
        if (item.url.startsWith('blob:')) {
          URL.revokeObjectURL(item.url);
        }
      }
      map.clear();
    };
  }, []);

  useEffect(() => {
    bumpControlsActivity();
    return cancelAllUiTimers;
  }, []);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      fullscreenSignal.value = Boolean(document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const loadPaths = useCallback((incoming: string[], options?: { mergeBurst?: boolean }) => {
    const paths = incoming.filter(isSupportedMediaPath);
    if (paths.length === 0) {
      showOsd(__('Unsupported format'));
      return;
    }

    paths.sort((a, b) => naturalCompare(a, b));

    const rawItems: MediaItem[] = paths.map((p) => {
      const id = `path::${p}`;
      const existing = sessionFilesRef.current.get(id);
      if (existing) return existing;
      const item = createMediaItemFromPath(p, resolveWebMediaUrl(p));
      sessionFilesRef.current.set(id, item);
      return item;
    });
    const items = dedupeById(rawItems);
    if (items.length === 0) {
      showOsd(__('Unsupported format'));
      return;
    }

    const now = performance.now();
    const shouldMerge =
      Boolean(options?.mergeBurst) &&
      playlistSignal.peek().length > 0 &&
      shouldMergeOsOpenBurst(lastOsOpenTimeRef.current, now);

    lastOsOpenTimeRef.current = options?.mergeBurst ? now : 0;

    if (shouldMerge) {
      const merged = mergePlaylistItems(
        playlistSignal.peek(),
        items,
        currentItemSignal.peek()?.id ?? null,
        naturalCompare,
      );
      if (merged.addedCount > 0) {
        batch(() => {
          playlistSignal.value = merged.items;
          currentIndexSignal.value = merged.currentIndex;
        });
        showOsd(
          __(':count files in playlist (:current/:total)', {
            count: merged.items.length,
            current: merged.currentIndex + 1,
            total: merged.items.length,
          }),
        );
        bumpControlsActivity();
      }
      return;
    }

    const first = items[0];
    clearError();
    persistCurrentResumePosition(true);
    resumedTrackIdRef.current = null;
    playbackClockRef.current?.reset();
    batch(() => {
      playlistSignal.value = items;
      currentIndexSignal.value = 0;
      historySignal.value = recordHistoryEntry(historySignal.peek(), {
        id: first.id,
        title: first.title,
        subtitle: first.subtitle,
        isAudio: first.isAudio,
      });
    });
    showOsd(items.length > 1 ? `${first.title} (1/${items.length})` : first.title);
    bumpControlsActivity();
  }, [persistCurrentResumePosition]);

  const openFilePicker = useCallback(async () => {
    if (isTauri()) {
      try {
        const paths = await openNativeMediaDialog();
        if (paths && paths.length > 0) {
          loadPaths(paths);
        }
      } catch (err) {
        reportError(__('Could not open file picker'), err);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [loadPaths]);

  const resetPlayer = useCallback(() => {
    persistCurrentResumePosition(true);
    resumedTrackIdRef.current = null;
    const idle = createIdlePlaybackSnapshot();

    clearDrawerLeaveTimer();
    clearOsdTimer();

    audioEngine.stop();
    videoEngine.stop();
    videoEngine.resetInstallState();
    setMpvActiveHint(false);

    playbackClockRef.current?.set(idle.currentTime, idle.duration);
    clearError();
    lastOsOpenTimeRef.current = 0;
    batch(() => {
      playlistSignal.value = [];
      currentIndexSignal.value = idle.currentIndex;
      isPlayingSignal.value = idle.isPlaying;
      drawerOpenSignal.value = idle.drawerOpen;
      fullscreenSignal.value = idle.fullscreen;
      osdVisibleSignal.value = idle.osdVisible;
      osdTextSignal.value = idle.osdText;
      contextMenuSignal.value = null;
      pendingDeleteSignal.value = null;
      isDragOverSignal.value = false;
      hoveringControlsSignal.value = false;
      controlsVisibleSignal.value = true;
    });
  }, [audioEngine.stop, persistCurrentResumePosition, videoEngine.stop, videoEngine.resetInstallState]);

  const shellCallbacksRef = useRef({ loadPaths, reportError, resetPlayer });
  shellCallbacksRef.current = { loadPaths, reportError, resetPlayer };

  // Desktop shell integration (file associations, native drag-drop, reset on hide-to-tray)
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    void (async () => {
      try {
        const unlistenReset = await listenResetPlayer(() => {
          shellCallbacksRef.current.resetPlayer();
        });
        if (disposed) {
          unlistenReset();
          return;
        }
        unlisteners.push(unlistenReset);

        const unlistenOpen = await listenOpenFiles((paths) => {
          shellCallbacksRef.current.loadPaths(paths, { mergeBurst: true });
        });
        if (disposed) {
          unlistenOpen();
          return;
        }
        unlisteners.push(unlistenOpen);

        const pending = await takePendingFiles((err) =>
          shellCallbacksRef.current.reportError(__('Failed to read initial files'), err),
        );
        if (!disposed && pending.length > 0) {
          shellCallbacksRef.current.loadPaths(pending, { mergeBurst: true });
        }

        const unlistenDrop = await listenNativeDrop(setNativeDragOver, (paths) => {
          shellCallbacksRef.current.loadPaths(paths);
        });
        if (disposed) {
          unlistenDrop();
          return;
        }
        unlisteners.push(unlistenDrop);
      } catch (err) {
        if (!disposed) {
          shellCallbacksRef.current.reportError(__('Failed to initialize desktop integration'), err);
        }
      }
    })();

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, []);

  const loadFiles = useCallback((incoming: FileList | File[], startWithId?: string) => {
    const files = Array.from(incoming).filter(isSupportedMediaFile);
    if (files.length === 0) {
      showOsd(__('Unsupported format'));
      return;
    }

    files.sort((a, b) => naturalCompare(a.name, b.name));

    const rawItems: MediaItem[] = files.map((file) => {
      const id = buildMediaId(file);
      const existing = sessionFilesRef.current.get(id);
      if (existing) return existing;
      const item: MediaItem = {
        id,
        file,
        title: file.name,
        subtitle: extractSubtitle(file),
        isAudio: isAudioFile(file),
        url: URL.createObjectURL(file),
      };
      sessionFilesRef.current.set(id, item);
      return item;
    });
    const items = dedupeById(rawItems);
    if (items.length === 0) {
      showOsd(__('Unsupported format'));
      return;
    }

    const targetIdx = startWithId
      ? Math.max(
          0,
          items.findIndex((it) => it.id === startWithId),
        )
      : 0;
    const first = items[targetIdx];

    clearError();
    persistCurrentResumePosition(true);
    resumedTrackIdRef.current = null;
    playbackClockRef.current?.reset();
    batch(() => {
      playlistSignal.value = items;
      currentIndexSignal.value = targetIdx;
      historySignal.value = recordHistoryEntry(historySignal.peek(), {
        id: first.id,
        title: first.title,
        subtitle: first.subtitle,
        isAudio: first.isAudio,
      });
    });
    showOsd(items.length > 1 ? `${first.title} (${targetIdx + 1}/${items.length})` : first.title);
    bumpControlsActivity();
  }, [persistCurrentResumePosition]);

  const selectPlaylistIndex = useCallback(
    (idx: number) => {
      const item = playlistSignal.peek()[idx];
      if (!item) return;
      persistCurrentResumePosition(true);
      resumedTrackIdRef.current = null;
      clearError();
      playbackClockRef.current?.reset();
      batch(() => {
        currentIndexSignal.value = idx;
        historySignal.value = recordHistoryEntry(historySignal.peek(), {
          id: item.id,
          title: item.title,
          subtitle: item.subtitle,
          isAudio: item.isAudio,
        });
      });
      showOsd(item.title);
      bumpControlsActivity();
    },
    [persistCurrentResumePosition],
  );

  const handleRemoveQueueIndex = useCallback(
    (removeIdx: number) => {
      const currentList = playlistSignal.peek();
      const result = removePlaylistItemAt(currentList, currentIndexSignal.peek(), removeIdx);
      if (result.items.length === 0) {
        resetPlayer();
        return;
      }
      if (result.removedActive) {
        resumedTrackIdRef.current = null;
        playbackClockRef.current?.reset();
      }
      batch(() => {
        playlistSignal.value = result.items;
        currentIndexSignal.value = result.currentIndex;
      });
    },
    [resetPlayer],
  );

  const handleToggleShuffle = useCallback(() => {
    const next = !shuffleEnabledSignal.peek();
    shuffleEnabledSignal.value = next;
    showOsd(next ? __('Shuffle: On') : __('Shuffle: Off'));
    bumpControlsActivity();
  }, []);

  const openHistoryEntry = useCallback(
    (entry: HistoryEntry) => {
      const existingIdx = playlistSignal.peek().findIndex((it) => it.id === entry.id);
      if (existingIdx !== -1) {
        selectPlaylistIndex(existingIdx);
        drawerOpenSignal.value = false;
        return;
      }

      const cached = sessionFilesRef.current.get(entry.id);
      if (cached) {
        clearError();
        persistCurrentResumePosition(true);
        resumedTrackIdRef.current = null;
        playbackClockRef.current?.reset();
        batch(() => {
          playlistSignal.value = [cached];
          currentIndexSignal.value = 0;
          historySignal.value = recordHistoryEntry(historySignal.peek(), {
            id: cached.id,
            title: cached.title,
            subtitle: cached.subtitle,
            isAudio: cached.isAudio,
          });
          drawerOpenSignal.value = false;
        });
        showOsd(cached.title);
        bumpControlsActivity();
        return;
      }

      if (isTauri()) {
        const nativePath = resolveHistoryEntryPath(entry.id);
        if (nativePath) {
          drawerOpenSignal.value = false;
          void checkMediaPathExists(nativePath).then((exists) => {
            if (!exists) {
              const title = __('File not found');
              showOsd(title);
              reportError(title, nativePath);
              return;
            }
            loadPaths([nativePath]);
          });
          return;
        }
      }

      showOsd(__('File not available in this session'));
      void openFilePicker();
    },
    [loadPaths, openFilePicker, persistCurrentResumePosition, selectPlaylistIndex],
  );

  const executeRemoveIds = useCallback((idsToRemove: string[]) => {
    if (idsToRemove.length === 0) return;
    const removeSet = new Set(idsToRemove);
    batch(() => {
      historySignal.value = historySignal.peek().filter((item) => !removeSet.has(item.id));
      const prevResume = resumePositionsSignal.peek();
      const nextResume = removeResumePositionsForIds(prevResume, idsToRemove);
      if (nextResume !== prevResume) {
        resumePositionsSignal.value = nextResume;
      }
      const prevSelected = selectedHistoryIdsSignal.peek();
      let changed = false;
      const nextSelected = new Set(prevSelected);
      for (const id of idsToRemove) {
        if (nextSelected.delete(id)) changed = true;
      }
      if (changed) selectedHistoryIdsSignal.value = nextSelected;
    });
    writePersistedSnapshotNow();
    const activePlaylistIds = new Set(playlistSignal.peek().map((item) => item.id));
    for (const id of idsToRemove) {
      const cached = sessionFilesRef.current.get(id);
      if (cached && !activePlaylistIds.has(id)) {
        if (cached.url.startsWith('blob:')) {
          URL.revokeObjectURL(cached.url);
        }
        sessionFilesRef.current.delete(id);
      }
    }
  }, [writePersistedSnapshotNow]);

  const handleConfirmDelete = useCallback(() => {
    const pending = pendingDeleteSignal.peek();
    if (!pending) return;
    if (pending.kind === 'single') {
      executeRemoveIds([pending.entry.id]);
      showOsd(__('Item removed from history'));
    } else if (pending.kind === 'selected') {
      const count = pending.ids.length;
      executeRemoveIds(pending.ids);
      showOsd(
        count === 1
          ? __('Item removed from history')
          : __(':count items removed from history', { count }),
      );
    } else {
      const allIds = Array.from(
        new Set([
          ...historySignal.peek().map((item) => item.id),
          ...Object.keys(resumePositionsSignal.peek()),
        ]),
      );
      executeRemoveIds(allIds);
      showOsd(__('History cleared'));
    }
    pendingDeleteSignal.value = null;
  }, [executeRemoveIds]);

  const toggleFullscreen = useCallback(async () => {
    if (isDesktopTauri) {
      const next = !fullscreenSignal.peek();
      const ok = await setNativeFullscreen(next, (err) =>
        reportError(__('Could not toggle fullscreen'), err),
      );
      if (ok) {
        fullscreenSignal.value = next;
      }
      return;
    }
    try {
      if (!document.fullscreenElement) {
        await (containerRef.current ?? document.documentElement).requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial in restricted iframes
    }
  }, [isDesktopTauri]);

  const handleAction = useCallback(
    (action: PlayerAction) => {
      bumpControlsActivity();
      const el = videoRef.current;
      const activeItem = currentItemSignal.peek();
      const hasSrc = activeItem !== null;
      const hasVid = activeItem !== null && !activeItem.isAudio;
      const mpvMode = isMpvModeRef.current;
      const needsMpv = showVideoPromptRef.current;

      if (!mpvMode && !needsMpv) {
        audioEngine.unlockIfNeeded();
      }

      switch (action.type) {
        case 'TogglePlayPause': {
          if (!hasSrc) {
            void openFilePicker();
            return;
          }
          if (needsMpv) return;
          if (mpvMode) {
            const next = !isPlayingSignal.peek();
            void videoEngine.api.playPause(next).catch((err) => {
              isPlayingSignal.value = false;
              reportError(__('Could not play or pause in libmpv'), err);
            });
            isPlayingSignal.value = next;
            showOsd(next ? __('Playing') : __('Paused'));
            break;
          }
          if (!el) return;
          if (el.paused) {
            void el
              .play()
              .then(() => {
                isPlayingSignal.value = true;
                showOsd(__('Playing'));
              })
              .catch((err) => {
                isPlayingSignal.value = false;
                if (isAbortError(err)) return;
                if (el.error) {
                  const title = formatMediaPlaybackError(
                    el.error.code,
                    Boolean(currentItemSignal.peek()?.isAudio),
                  );
                  const detail =
                    el.error.message?.trim() ||
                    `${formatErrorDetail(err)} (MediaError code ${el.error.code})`;
                  showOsd(title);
                  reportError(title, detail);
                  return;
                }
                showOsd(__('Playback error'));
                reportError(__('Playback error'), err);
              });
          } else {
            el.pause();
            isPlayingSignal.value = false;
            showOsd(__('Paused'));
          }
          break;
        }
        case 'SeekRelative': {
          if (!hasSrc || needsMpv) return;
          const clock = playbackClockRef.current!;
          const nowTime = clock.getCurrentTime();
          const nowDuration = clock.getDuration();
          if (mpvMode) {
            const target = Math.max(0, Math.min(nowDuration || Infinity, nowTime + action.delta));
            void videoEngine.api
              .seek(action.delta, true)
              .catch((err) => reportError(__('Could not seek in libmpv'), err));
            clock.setCurrentTime(target);
            const sign = action.delta >= 0 ? '+' : '';
            showOsd(`${sign}${Math.round(action.delta)}s  (${formatDuration(target)})`);
            break;
          }
          if (!el) return;
          const dur = Number.isFinite(el.duration) ? el.duration : nowDuration;
          const target = Math.max(0, Math.min(dur || Infinity, el.currentTime + action.delta));
          el.currentTime = target;
          clock.setCurrentTime(target);
          const sign = action.delta >= 0 ? '+' : '';
          showOsd(`${sign}${Math.round(action.delta)}s  (${formatDuration(target)})`);
          break;
        }
        case 'SeekPercent': {
          if (!hasSrc || needsMpv) return;
          const clock = playbackClockRef.current!;
          const nowDuration = clock.getDuration();
          if (mpvMode) {
            if (nowDuration > 0) {
              const target = nowDuration * (action.percent / 100);
              void videoEngine.api
                .seek(target, false)
                .catch((err) => reportError(__('Could not seek in libmpv'), err));
              clock.setCurrentTime(target);
              showOsd(`${action.percent}%  (${formatDuration(target)})`);
            }
            break;
          }
          if (!el) return;
          const dur = Number.isFinite(el.duration) ? el.duration : nowDuration;
          if (dur > 0) {
            const target = dur * (action.percent / 100);
            el.currentTime = target;
            clock.setCurrentTime(target);
            showOsd(`${action.percent}%  (${formatDuration(target)})`);
          }
          break;
        }
        case 'FrameStep': {
          if (!hasVid || needsMpv) return;
          if (mpvMode) {
            void videoEngine.api
              .frameStep(action.forward)
              .catch((err) => reportError(__('Could not step frame in libmpv'), err));
            isPlayingSignal.value = false;
            showOsd(action.forward ? __('Frame +1') : __('Frame -1'));
            break;
          }
          if (!el) return;
          if (!el.paused) {
            el.pause();
            isPlayingSignal.value = false;
          }
          const step = action.forward ? 1 / 30 : -1 / 30;
          const clock = playbackClockRef.current!;
          const dur = Number.isFinite(el.duration) ? el.duration : clock.getDuration();
          const target = Math.max(0, Math.min(dur || Infinity, el.currentTime + step));
          el.currentTime = target;
          clock.setCurrentTime(target);
          showOsd(action.forward ? __('Frame +1') : __('Frame -1'));
          break;
        }
        case 'AdjustVolume': {
          const next = applyVolumeDelta(action.delta);
          showOsd(__('Volume :pct%', { pct: Math.round(next * 100) }));
          break;
        }
        case 'ToggleMute': {
          const next = !mutedSignal.peek();
          mutedSignal.value = next;
          showOsd(next ? __('Muted') : __('Unmuted'));
          break;
        }
        case 'ToggleCompressor': {
          const next = !compressorEnabledSignal.peek();
          compressorEnabledSignal.value = next;
          showOsd(next ? __('Volume leveler: On') : __('Volume leveler: Off'));
          break;
        }
        case 'ToggleHistory': {
          drawerOpenSignal.value = !drawerOpenSignal.peek();
          clearDrawerLeaveTimer();
          break;
        }
        case 'ToggleFullscreen': {
          void toggleFullscreen();
          break;
        }
        case 'ExitFullscreen': {
          if (isDesktopTauri && fullscreenSignal.peek()) {
            void setNativeFullscreen(false, (err) =>
              reportError(__('Could not exit fullscreen'), err),
            ).then((ok) => {
              if (ok) fullscreenSignal.value = false;
            });
          } else if (document.fullscreenElement) {
            void document.exitFullscreen();
          } else if (drawerOpenSignal.peek()) {
            drawerOpenSignal.value = false;
          }
          break;
        }
        case 'AdjustSpeed': {
          const next = Math.min(
            4.0,
            Math.max(0.25, Number((speedSignal.peek() + action.delta).toFixed(2))),
          );
          speedSignal.value = next;
          showOsd(__('Speed :speedx', { speed: next.toFixed(2) }));
          break;
        }
        case 'ResetSpeed': {
          speedSignal.value = 1.0;
          showOsd(__('Speed :speedx', { speed: '1.00' }));
          break;
        }
        case 'NextTrack': {
          const listLen = playlistSignal.peek().length;
          const res = resolveNextAction(currentIndexSignal.peek(), listLen, hasSrc);
          if (res.kind === 'none') return;
          if (res.kind === 'single') {
            showOsd(__('Only one file in playlist'));
            return;
          }
          const targetIdx =
            resolveShuffledTrackStep(
              currentIndexSignal.peek(),
              listLen,
              shuffleEnabledSignal.peek(),
              'next',
            ) ?? res.index;
          selectPlaylistIndex(targetIdx);
          break;
        }
        case 'PrevTrack': {
          const listLen = playlistSignal.peek().length;
          const res = resolvePrevAction(currentIndexSignal.peek(), listLen, hasSrc);
          if (res.kind === 'none') return;
          if (res.kind === 'restart') {
            if (needsMpv) return;
            const clock = playbackClockRef.current!;
            if (mpvMode) {
              void videoEngine.api
                .seek(0, false)
                .then(() => videoEngine.api.playPause(true))
                .catch((err) => reportError(__('Could not restart video in libmpv'), err));
              clock.setCurrentTime(0);
              isPlayingSignal.value = true;
              showOsd(__('Start of file'));
              break;
            }
            if (!el) return;
            el.currentTime = 0;
            clock.setCurrentTime(0);
            if (el.paused || el.ended) {
              void el
                .play()
                .then(() => {
                  isPlayingSignal.value = true;
                })
                .catch((err) => {
                  isPlayingSignal.value = false;
                  if (
                    isAbortError(err) ||
                    (err instanceof Error && err.name === 'NotAllowedError')
                  ) {
                    return;
                  }
                  reportError(__('Could not restart playback'), err);
                });
            }
            showOsd(__('Start of file'));
            break;
          }
          const targetIdx =
            resolveShuffledTrackStep(
              currentIndexSignal.peek(),
              listLen,
              shuffleEnabledSignal.peek(),
              'prev',
            ) ?? res.index;
          selectPlaylistIndex(targetIdx);
          break;
        }
        case 'ToggleLoop': {
          const next = cycleRepeatMode(repeatModeSignal.peek());
          repeatModeSignal.value = next;
          showOsd(
            next === 'one'
              ? __('Repeat: One')
              : next === 'all'
                ? __('Repeat: All')
                : __('Repeat: Off'),
          );
          break;
        }
        case 'OpenFile': {
          void openFilePicker();
          break;
        }
      }
    },
    [
      audioEngine.unlockIfNeeded,
      isDesktopTauri,
      openFilePicker,
      selectPlaylistIndex,
      toggleFullscreen,
      videoEngine.api,
    ],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        pendingDeleteSignal.peek() ||
        settingsOpenSignal.peek() ||
        conversionDialogOpenSignal.peek()
      ) {
        return;
      }
      const action = mapKeyDown(e);
      if (!action) return;
      e.preventDefault();
      handleAction(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAction]);

  const handleSeekRatio = useCallback(
    (ratio: number) => {
      const clock = playbackClockRef.current!;
      const nowDuration = clock.getDuration();
      if (isMpvModeRef.current) {
        if (nowDuration > 0) {
          const t = nowDuration * ratio;
          void videoEngine.api
            .seek(t, false)
            .catch((err) => reportError(__('Could not seek in libmpv'), err));
          clock.setCurrentTime(t);
        }
        return;
      }
      const el = videoRef.current;
      if (!el) return;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : nowDuration;
      if (dur > 0) {
        const t = dur * ratio;
        el.currentTime = t;
        clock.setCurrentTime(t);
      }
    },
    [videoEngine.api],
  );

  const volumeAtClientX = useCallback((clientX: number, cachedRect?: DOMRect | null) => {
    const rect = cachedRect ?? volBarRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    batch(() => {
      if (Math.abs(volumeSignal.peek() - ratio) >= 0.001) {
        volumeSignal.value = ratio;
      }
      if (mutedSignal.peek() && ratio > 0) {
        mutedSignal.value = false;
      }
    });
    const pct = Math.round(ratio * 100);
    if (lastOsdPctRef.current !== pct) {
      lastOsdPctRef.current = pct;
      showOsd(__('Volume :pct%', { pct }));
    }
  }, []);

  const handleOpenFileClick = useCallback(() => {
    void openFilePicker();
  }, [openFilePicker]);

  const handleDownloadMpv = useCallback(() => {
    void videoEngine.installMpv();
  }, [videoEngine.installMpv]);

  const handleTogglePlayPause = useCallback(() => {
    handleAction({ type: 'TogglePlayPause' });
  }, [handleAction]);

  const handlePlayHistoryItem = useCallback(
    (id: string) => {
      const entry = historySignal.peek().find((h) => h.id === id);
      if (entry) openHistoryEntry(entry);
    },
    [openHistoryEntry],
  );

  const handleOpenConvertFile = useCallback(() => {
    conversionEngine.openEmptyAndPick();
    void conversionEngine.pickAnyFile();
  }, [conversionEngine.openEmptyAndPick, conversionEngine.pickAnyFile]);

  const handlePickMoreConversionFiles = useCallback(() => {
    void conversionEngine.pickAnyFile();
  }, [conversionEngine.pickAnyFile]);

  const handleToggleCompressor = useCallback(() => {
    handleAction({ type: 'ToggleCompressor' });
  }, [handleAction]);

  const handleStageWheel = useCallback((e: TargetedWheelEvent<HTMLDivElement>) => {
    if (anyOverlayOpenSignal.peek() || e.deltaY === 0) {
      return;
    }
    const target = e.target;
    if (
      target instanceof Element &&
      target.closest(
        '[data-velox-drawer="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="alert"], [role="status"]',
      )
    ) {
      return;
    }
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    applyVolumeDelta(delta);
    showWheelVolumeHud();
  }, []);

  const handleDrop = useCallback(
    (e: TargetedDragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      isDragOverSignal.value = false;

      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        loadFiles(e.dataTransfer.files);
      }
    },
    [loadFiles],
  );

  const handleStagePrimaryClick = useCallback(() => {
    if (drawerOpenSignal.peek()) {
      drawerOpenSignal.value = false;
    } else {
      handleAction({ type: 'TogglePlayPause' });
    }
  }, [handleAction]);

  const handleStageDblClick = useCallback(() => {
    if (!drawerOpenSignal.peek()) {
      handleAction({ type: 'ToggleFullscreen' });
    }
  }, [handleAction]);

  return (
    <div
      ref={containerRef}
      data-keep-awake={getKeepAwakeStatus(
        keepAwakeSignal.peek(),
        hasSource,
        isPlayingSignal.peek(),
      )}
      onMouseMove={handleStageMouseMove}
      onPointerMove={bumpControlsActivity}
      onPointerDown={bumpControlsActivity}
      onWheel={handleStageWheel}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenuAt(e.clientX, e.clientY, hasSourceSignal.peek() ? 'player' : 'stage-empty');
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOverSignal.peek()) isDragOverSignal.value = true;
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) isDragOverSignal.value = false;
      }}
      onDrop={handleDrop}
      className={`relative size-full ${
        transparentMpvSurface ? 'bg-transparent' : 'bg-canvas'
      } overflow-hidden flex items-center justify-center ${
        hideCursorSignal.peek() ? 'cursor-none' : 'cursor-default'
      }`}
    >
      {/* Hidden native file input (playback) */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.wmv,.flv,.ts,.ogv,.3gp,.mpg,.mpeg,.m4v,.flac,.opus,.alac,.m4a,.wma"
        className="hidden"
        onChange={(e) => {
          const files = e.currentTarget.files;
          if (files && files.length > 0) {
            loadFiles(files);
            e.currentTarget.value = '';
          }
        }}
      />

      {/* Hidden unrestricted file input (convert any FFmpeg-compatible file) */}
      <input
        ref={convertFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.currentTarget.files;
          if (files && files.length > 0) {
            conversionEngine.addFilesFromList(files);
            e.currentTarget.value = '';
          }
        }}
      />

      {/* Video Engine: native libmpv transparent hit-surface (desktop video 4K60) */}
      {isMpvMode && hasVideo && !showVideoPrompt && (
        <div
          onClick={handleStagePrimaryClick}
          onDblClick={handleStageDblClick}
          className="size-full bg-transparent"
        />
      )}

      {/* Video Engine: prompt to download & initialize libmpv on desktop (never falls back to HTML) */}
      {showVideoPrompt && currentItem && (
        <LazyVideoEnginePrompt
          title={currentItem.title}
          installState={videoEngine.installState}
          onDownload={handleDownloadMpv}
          onCancelDownload={videoEngine.cancelMpvInstall}
          onCloseVideo={resetPlayer}
        />
      )}

      {/* Audio Engine (HTML5 + Web Audio visualizer) & Web-browser HTML5 video */}
      <video
        ref={videoRef}
        crossOrigin="anonymous"
        playsInline
        onClick={handleStagePrimaryClick}
        onDblClick={handleStageDblClick}
        onLoadedMetadata={(e) => {
          if (isMpvModeRef.current || !isHtmlEngineActive) return;
          audioEngine.handleLoadedMetadata(e.currentTarget.duration);
        }}
        onTimeUpdate={(e) => {
          if (isMpvModeRef.current || !isHtmlEngineActive) return;
          audioEngine.handleTimeUpdate(e.currentTarget.currentTime);
        }}
        onPlay={() => {
          if (isMpvModeRef.current || !isHtmlEngineActive) return;
          audioEngine.handlePlayEvent();
        }}
        onPause={() => {
          if (isMpvModeRef.current || !isHtmlEngineActive) return;
          persistCurrentResumePosition(true);
          audioEngine.handlePauseEvent();
        }}
        onEnded={() => {
          if (isMpvModeRef.current || !isHtmlEngineActive) return;
          isPlayingSignal.value = false;
          const item = currentItemSignal.peek();
          const repeatMode = repeatModeSignal.peek();
          if (item && repeatMode !== 'one') {
            const cleared = clearResumePosition(resumePositionsSignal.peek(), item.id);
            if (cleared !== resumePositionsSignal.peek()) {
              resumePositionsSignal.value = cleared;
            }
          }
          const nextIdx = resolveNextIndexOnTrackEnd(
            currentIndexSignal.peek(),
            playlistSignal.peek().length,
            repeatMode,
            shuffleEnabledSignal.peek(),
          );
          if (nextIdx !== null) {
            selectPlaylistIndex(nextIdx);
          }
        }}
        onError={(e) => {
          const item = currentItemSignal.peek();
          if (isMpvModeRef.current || !isHtmlEngineActive || !item) return;
          if (!e.currentTarget.getAttribute('src')) return;
          const mediaError = e.currentTarget.error;
          const title = formatMediaPlaybackError(mediaError?.code, item.isAudio);
          const detail =
            mediaError?.message?.trim() ||
            `MediaError code ${mediaError?.code ?? 'unknown'} — ${item.title}`;
          isPlayingSignal.value = false;
          showOsd(title);
          reportError(title, detail);
        }}
        className={
          playbackBackend === 'video-html-web'
            ? 'size-full object-contain bg-canvas block'
            : 'hidden'
        }
      />

      {/* Empty Stage: solely the large Velox logo and dual-tone 3D animation */}
      {!hasSource && <EmptyStage onOpenFile={handleOpenFileClick} />}

      {/* Signal-isolated UI slots: updating any of these never re-renders App() */}
      <NowPlayingHeader showHistoryButton={showHistoryButton} />

      <AudioStageSlot
        audioGraphRef={audioEngine.audioGraphRef}
        reserveTopRight={showHistoryButton}
        onClick={handleStagePrimaryClick}
      />

      <DragOverlay />

      <HistoryTrigger showHistoryButton={showHistoryButton} onOpen={openDrawerFromTrigger} />
      <EdgeHistoryHandle showHistoryButton={showHistoryButton} onOpen={openDrawerFromTrigger} />
      <DrawerBackdrop showHistoryButton={showHistoryButton} onClose={closeDrawer} />

      <HistoryDrawerSlot
        usingMouse={usingMouse}
        onSelectQueueIndex={selectPlaylistIndex}
        onRemoveQueueIndex={handleRemoveQueueIndex}
        onToggleShuffle={handleToggleShuffle}
        onSelectEntry={openHistoryEntry}
        onToggleSelected={toggleSelectHistoryItem}
        onSelectRange={selectHistoryRange}
        onToggleSelectAll={toggleSelectAllHistory}
        onClearSelection={clearHistorySelection}
        onDeleteSelected={requestRemoveSelectedHistory}
        onClearHistory={requestClearHistory}
        onClose={closeDrawer}
        onContextMenuItem={handleContextMenuHistoryItem}
        onContextMenuDrawer={handleContextMenuDrawer}
        onMouseEnter={handleDrawerEnter}
        onMouseLeave={scheduleDrawerClose}
      />

      <ContextMenuSlot
        onClose={closeContextMenu}
        onTogglePlayPause={handleTogglePlayPause}
        onOpenFile={handleOpenFileClick}
        onPlayHistoryItem={handlePlayHistoryItem}
        onToggleSelectHistoryItem={toggleSelectHistoryItem}
        onRemoveHistoryItem={requestRemoveHistoryItem}
        onRemoveSelectedHistory={requestRemoveSelectedHistory}
        onClearHistory={requestClearHistory}
        onClearSelection={clearHistorySelection}
        onConvert={conversionEngine.openDialog}
        onOpenConvertFile={handleOpenConvertFile}
        onSelectVisualizerMode={handleSelectVisualizerMode}
        onSelectVisualizerPalette={handleSelectVisualizerPalette}
        onSelectVisualizerSensitivity={handleSelectVisualizerSensitivity}
        onToggleVisualizerTitle={handleToggleVisualizerTitle}
        onToggleKeepAwake={handleToggleKeepAwake}
        onSelectLocale={handleSelectLocale}
        onOpenSettings={handleOpenSettings}
        onCheckUpdates={checkForUpdates}
      />

      <ConversionDialogSlot
        dialogSignal={conversionEngine.conversionDialog}
        onPickMoreFiles={handlePickMoreConversionFiles}
        onAddDroppedFiles={conversionEngine.addFilesFromList}
        onRemoveSource={conversionEngine.removeSource}
        onStart={conversionEngine.startBatch}
        onClose={conversionEngine.closeDialog}
      />

      <ConversionPanelSlot
        stateSignal={conversionEngine.conversionState}
        onCancel={conversionEngine.cancelBatch}
        onDismiss={conversionEngine.dismissStatus}
      />

      <OsdPill />

      <WheelVolumeHudSlot />

      <ControlBarSlot
        playbackClock={playbackClockRef.current!}
        volBarRef={volBarRef}
        onActivity={bumpControlsActivity}
        onHoverChange={setControlBarHovering}
        onSeekRatio={handleSeekRatio}
        onVolumeAtClientX={volumeAtClientX}
        onAction={handleAction}
        onSelectSpeed={handleSelectSpeed}
        onOpenConverter={conversionEngine.openFromUi}
        onOpenSettings={handleOpenSettings}
        onToggleShuffle={handleToggleShuffle}
      />

      <ErrorBannerSlot />

      <UpdatePanelSlot
        snapshotSignal={updaterSignal}
        onCheckNow={checkForUpdates}
        onInstall={installUpdate}
        onDismiss={dismissUpdatePanel}
      />

      <ConfirmDialogSlot onConfirm={handleConfirmDelete} onCancel={cancelPendingDelete} />

      <SettingsDialogSlot
        onSelectLocale={handleSelectLocale}
        onToggleKeepAwake={handleToggleKeepAwake}
        onToggleCompressor={handleToggleCompressor}
        onCheckUpdates={checkForUpdates}
        onClose={closeSettings}
      />
    </div>
  );
}

export default App;
