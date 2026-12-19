import type {
  TargetedDragEvent,
  TargetedMouseEvent,
  TargetedWheelEvent,
} from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isTauri } from '@tauri-apps/api/core';
import { EmptyStage } from './components/player/EmptyStage';
import { ErrorBanner, type ActiveErrorState } from './components/feedback/ErrorBanner';
import { HistoryIcon } from './components/Icons';
import { LazyAudioVisualizer } from './components/visualizer/LazyAudioVisualizer';
import {
  LazyConfirmDialog,
  LazyContextMenu,
  LazyConversionDialog,
  LazyConversionPanel,
  LazyHistoryDrawer,
  LazyPlayerControlBar,
  LazyUpdatePanel,
  LazyVideoEnginePrompt,
  preloadContextMenu,
  preloadPlayerOverlays,
} from './components/LazyOverlays';
import type { ContextMenuState } from './components/context-menu/ContextMenu';
import { PlaybackClock } from './playbackClock';
import type { PaletteId, SensitivityId, VisualizerMode } from './components/visualizer/visualizerOptions';
import { ContextZone, resolveContextTarget } from './converter';
import {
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
import { getKeepAwakeStatus } from './keepAwake';
import {
  createIdlePlaybackSnapshot,
  dedupeById,
  formatErrorDetail,
  formatMediaPlaybackError,
  getNextPlaylistIndexOnEnd,
  isAbortError,
  mergePlaylistItems,
  resolveHistoryEntryPath,
  resolveNextAction,
  resolvePlaybackBackend,
  resolvePrevAction,
  shouldMergeOsOpenBurst,
  shouldShowVideoEnginePrompt,
  shouldUseTransparentWebview,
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
import { useInputMode } from './useInputMode';

const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
const DRAWER_HIDE_DELAY_MS = 500;
const CONTROLS_HIDE_DELAY_MS = 2200;
const LEFT_TRIGGER_PX = 24;
const OSD_DURATION_MS = 1350;
const PERSIST_DEBOUNCE_MS = 250;

type PendingHistoryDelete =
  | { kind: 'single'; entry: HistoryEntry }
  | { kind: 'selected'; ids: string[] }
  | { kind: 'all'; count: number };

export function App() {
  const isDesktopTauri = useMemo(() => isTauri(), []);
  const initialPrefs = useMemo(() => loadPersistedState(isDesktopTauri), [isDesktopTauri]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const convertFileInputRef = useRef<HTMLInputElement | null>(null);
  const volBarRef = useRef<HTMLDivElement | null>(null);

  // Keep in-session File/URL map so clicking items in History Drawer replays immediately
  const sessionFilesRef = useRef<Map<string, MediaItem>>(new Map());

  const [playlist, setPlaylist] = useState<MediaItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const playbackClockRef = useRef<PlaybackClock | null>(null);
  if (!playbackClockRef.current) {
    playbackClockRef.current = new PlaybackClock();
  }
  const [volume, setVolume] = useState<number>(initialPrefs.volume);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const [muted, setMuted] = useState<boolean>(initialPrefs.muted);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [compressorEnabled, setCompressorEnabled] = useState<boolean>(
    initialPrefs.compressorEnabled,
  );
  const compressorRef = useRef(compressorEnabled);
  compressorRef.current = compressorEnabled;
  const [keepAwake, setKeepAwake] = useState<boolean>(initialPrefs.keepAwake);
  const keepAwakeRef = useRef(keepAwake);
  keepAwakeRef.current = keepAwake;
  const [speed, setSpeed] = useState<number>(1.0);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const [looping, setLooping] = useState<boolean>(false);
  const loopingRef = useRef(looping);
  loopingRef.current = looping;
  const [fullscreen, setFullscreen] = useState<boolean>(false);
  const lastOsOpenTimeRef = useRef<number>(0);

  const { usingMouse, showHistoryButton } = useInputMode();
  const usingMouseRef = useRef(usingMouse);
  usingMouseRef.current = usingMouse;

  const [history, setHistory] = useState<HistoryEntry[]>(initialPrefs.history);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<Set<string>>(() => new Set());
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const drawerOpenRef = useRef(false);
  drawerOpenRef.current = drawerOpen;
  const drawerLeaveTimerRef = useRef<number | null>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const contextMenuOpenRef = useRef(false);
  contextMenuOpenRef.current = Boolean(contextMenu);
  const [pendingDelete, setPendingDelete] = useState<PendingHistoryDelete | null>(null);
  const confirmOpenRef = useRef(false);
  confirmOpenRef.current = Boolean(pendingDelete);

  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const controlsVisibleRef = useRef<boolean>(true);
  controlsVisibleRef.current = controlsVisible;
  const hoveringControlsRef = useRef<boolean>(false);
  const [hoveringControls, setHoveringControls] = useState<boolean>(false);
  const hideControlsTimerRef = useRef<number | null>(null);
  const lastControlsBumpMsRef = useRef<number>(0);
  const [draggingSeek, setDraggingSeek] = useState<boolean>(false);
  const [draggingVolume, setDraggingVolume] = useState<boolean>(false);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const [osdText, setOsdText] = useState<string | null>(null);
  const [osdVisible, setOsdVisible] = useState<boolean>(false);
  const osdTimerRef = useRef<number | null>(null);
  const [activeError, setActiveError] = useState<ActiveErrorState | null>(null);

  const [visualizerMode, setVisualizerMode] = useState<VisualizerMode>('orbital');
  const [visualizerPalette, setVisualizerPalette] = useState<PaletteId>('cobalt');
  const [visualizerSensitivity, setVisualizerSensitivity] = useState<SensitivityId>('high');
  const [visualizerTitleVisible, setVisualizerTitleVisible] = useState<boolean>(true);

  const historyRef = useRef(history);
  historyRef.current = history;
  const lastOsdPctRef = useRef<number>(-1);

  const reportError = useCallback((title: string, err: unknown) => {
    const detail = formatErrorDetail(err);
    setActiveError((prev) =>
      prev && prev.title === title && prev.detail === detail ? prev : { title, detail },
    );
  }, []);

  const clearError = useCallback(() => {
    setActiveError(null);
  }, []);

  const showOsd = useCallback((text: string) => {
    setOsdText((prev) => (prev === text ? prev : text));
    setOsdVisible(true);
    if (osdTimerRef.current !== null) {
      window.clearTimeout(osdTimerRef.current);
    }
    osdTimerRef.current = window.setTimeout(() => {
      setOsdVisible(false);
    }, OSD_DURATION_MS - 250);
  }, []);

  const playlistRef = useRef<MediaItem[]>(playlist);
  playlistRef.current = playlist;
  const currentItem = playlist[currentIndex] ?? null;
  const currentItemRef = useRef<MediaItem | null>(null);
  currentItemRef.current = currentItem;
  const hasSource = currentItem !== null;
  const hasVideo = currentItem !== null && !currentItem.isAudio;

  const playbackRefs = useRef({
    looping,
    currentIndex,
    playlistLength: playlist.length,
    onAdvanceNext: (_idx: number) => {},
  });
  playbackRefs.current.looping = looping;
  playbackRefs.current.currentIndex = currentIndex;
  playbackRefs.current.playlistLength = playlist.length;
  playbackRefs.current.onAdvanceNext = (idx: number) => {
    const nextItem = playlistRef.current[idx];
    if (!nextItem) return;
    playbackClockRef.current?.reset();
    setCurrentIndex(idx);
    setHistory((prev) =>
      recordHistoryEntry(prev, {
        id: nextItem.id,
        title: nextItem.title,
        subtitle: nextItem.subtitle,
        isAudio: nextItem.isAudio,
      }),
    );
    showOsd(nextItem.title);
  };

  const handleVideoEndReached = useCallback(() => {
    const nextIdx = getNextPlaylistIndexOnEnd(
      playbackRefs.current.currentIndex,
      playbackRefs.current.playlistLength,
      playbackRefs.current.looping,
    );
    if (nextIdx !== null) {
      playbackRefs.current.onAdvanceNext(nextIdx);
    }
  }, []);

  // =========================================================================
  // Independent Engine 1: Format Conversion (external FFmpeg, MP3/WAV/MP4)
  // =========================================================================
  const conversionEngine = useConversionEngine({
    currentItem,
    sessionFilesRef,
    convertFileInputRef,
    onShowOsd: showOsd,
    onReportError: reportError,
  });

  // =========================================================================
  // Independent Engine: Signed Automatic & Manual Updates (Tauri v2 Updater)
  // =========================================================================
  const { updater, checkForUpdates, installUpdate, dismissPanel: dismissUpdatePanel } =
    useUpdater(showOsd);

  // =========================================================================
  // Independent Engine 2: Native 4K60 Desktop Video (libmpv gpu-next+d3d11va)
  // =========================================================================
  // Track backend decision using mpvAvailable from the video engine state.
  // useVideoEngine exposes availability cleanly; we pass active computed below via ref-safe effect.
  const [mpvActiveHint, setMpvActiveHint] = useState<boolean>(false);
  const videoEngine = useVideoEngine({
    isDesktop: isDesktopTauri,
    playbackClockRef,
    currentItem,
    active: mpvActiveHint,
    volume,
    muted,
    speed,
    looping,
    compressorEnabled,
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
  const transparentMpvSurface =
    shouldUseTransparentWebview(isMpvMode, hasVideo, videoEngine.surfaceReady) &&
    !showVideoPrompt;

  // Keep root CSS transparency synchronized synchronously before paint so neither
  // audio->video nor video->audio can expose the desktop for even a single frame.
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('velox-mpv-video', transparentMpvSurface);
  }, [transparentMpvSurface]);

  useEffect(() => {
    setMpvActiveHint(isMpvMode);
  }, [isMpvMode]);

  // =========================================================================
  // Independent Engine 3: Audio Engine (HTML5 + Web Audio; also web video)
  // =========================================================================
  const audioEngine = useAudioEngine({
    mediaRef: videoRef,
    playbackClockRef,
    currentItem,
    active: isHtmlEngineActive,
    volume,
    muted,
    speed,
    looping,
    compressorEnabled,
    onPlayingChange: setIsPlaying,
    onReportError: reportError,
  });

  useKeepAwake({
    enabled: keepAwake,
    hasSource,
    isPlaying,
    isDesktop: isDesktopTauri,
  });

  // Debounce localStorage writes so rapid volume drags don't serialize JSON on every pixel
  const latestStateRef = useRef({ volume, muted, compressorEnabled, keepAwake, history });
  latestStateRef.current = { volume, muted, compressorEnabled, keepAwake, history };
  const isInitialPersistRef = useRef(true);
  const dirtyPersistRef = useRef(false);

  const persistedHistoryDep = isDesktopTauri ? history : null;

  useEffect(() => {
    if (isInitialPersistRef.current) {
      isInitialPersistRef.current = false;
      return;
    }
    dirtyPersistRef.current = true;
    const timer = window.setTimeout(() => {
      savePersistedState(latestStateRef.current, isDesktopTauri);
      dirtyPersistRef.current = false;
    }, PERSIST_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [volume, muted, compressorEnabled, keepAwake, isDesktopTauri, persistedHistoryDep]);

  useEffect(() => {
    const flush = () => {
      if (!dirtyPersistRef.current) return;
      savePersistedState(latestStateRef.current, isDesktopTauri);
      dirtyPersistRef.current = false;
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [isDesktopTauri]);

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

  const bumpControlsActivity = useCallback(() => {
    const now = performance.now();
    if (controlsVisibleRef.current && now - lastControlsBumpMsRef.current < 120) {
      return;
    }
    lastControlsBumpMsRef.current = now;
    if (!controlsVisibleRef.current) {
      controlsVisibleRef.current = true;
      setControlsVisible(true);
    }
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = window.setTimeout(() => {
      if (hoveringControlsRef.current) return;
      controlsVisibleRef.current = false;
      setControlsVisible(false);
    }, CONTROLS_HIDE_DELAY_MS);
  }, []);

  const handleControlBarHoverChange = useCallback(
    (hovering: boolean) => {
      hoveringControlsRef.current = hovering;
      setHoveringControls(hovering);
      if (hovering) {
        if (hideControlsTimerRef.current !== null) {
          window.clearTimeout(hideControlsTimerRef.current);
          hideControlsTimerRef.current = null;
        }
        if (!controlsVisibleRef.current) {
          controlsVisibleRef.current = true;
          setControlsVisible(true);
        }
      } else {
        bumpControlsActivity();
      }
    },
    [bumpControlsActivity],
  );

  useEffect(() => {
    bumpControlsActivity();
    return () => {
      if (hideControlsTimerRef.current !== null) {
        window.clearTimeout(hideControlsTimerRef.current);
      }
      if (drawerLeaveTimerRef.current !== null) {
        window.clearTimeout(drawerLeaveTimerRef.current);
      }
      if (osdTimerRef.current !== null) {
        window.clearTimeout(osdTimerRef.current);
      }
    };
  }, [bumpControlsActivity]);

  // Keep window/document title synced
  useEffect(() => {
    if (!currentItem) {
      document.title = 'Velox Player';
      return;
    }
    const pos = playlist.length > 0 ? `[${currentIndex + 1}/${playlist.length}] ` : '';
    document.title = `${currentItem.title} ${pos}— Velox Player`;
  }, [currentItem, currentIndex, playlist.length]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const loadPaths = useCallback(
    (incoming: string[], options?: { mergeBurst?: boolean }) => {
      const paths = incoming.filter(isSupportedMediaPath);
      if (paths.length === 0) {
        showOsd('Formato no compatible');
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
        showOsd('Formato no compatible');
        return;
      }

      const now = performance.now();
      const shouldMerge =
        Boolean(options?.mergeBurst) &&
        playlistRef.current.length > 0 &&
        shouldMergeOsOpenBurst(lastOsOpenTimeRef.current, now);

      if (options?.mergeBurst) {
        lastOsOpenTimeRef.current = now;
      } else {
        lastOsOpenTimeRef.current = 0;
      }

      if (shouldMerge) {
        const merged = mergePlaylistItems(
          playlistRef.current,
          items,
          currentItemRef.current?.id ?? null,
          naturalCompare,
        );
        if (merged.addedCount > 0) {
          playlistRef.current = merged.items;
          setPlaylist(merged.items);
          setCurrentIndex(merged.currentIndex);
          showOsd(
            `${merged.items.length} archivos en la lista (${merged.currentIndex + 1}/${merged.items.length})`,
          );
          bumpControlsActivity();
        }
        return;
      }

      const first = items[0];
      clearError();
      playbackClockRef.current?.reset();
      playlistRef.current = items;
      setPlaylist(items);
      setCurrentIndex(0);
      setHistory((prev) =>
        recordHistoryEntry(prev, {
          id: first.id,
          title: first.title,
          subtitle: first.subtitle,
          isAudio: first.isAudio,
        }),
      );
      showOsd(items.length > 1 ? `${first.title} (1/${items.length})` : first.title);
      bumpControlsActivity();
    },
    [bumpControlsActivity, clearError, showOsd],
  );

  const openFilePicker = useCallback(async () => {
    if (isTauri()) {
      try {
        const paths = await openNativeMediaDialog();
        if (paths && paths.length > 0) {
          loadPaths(paths);
        }
      } catch (err) {
        reportError('No se pudo abrir el selector de archivos', err);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [loadPaths, reportError]);

  const resetPlayer = useCallback(() => {
    const idle = createIdlePlaybackSnapshot();

    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
      drawerLeaveTimerRef.current = null;
    }
    if (osdTimerRef.current !== null) {
      window.clearTimeout(osdTimerRef.current);
      osdTimerRef.current = null;
    }

    audioEngine.stop();
    videoEngine.stop();
    videoEngine.resetInstallState();
    setMpvActiveHint(false);

    playbackClockRef.current?.set(idle.currentTime, idle.duration);
    clearError();
    lastOsOpenTimeRef.current = 0;
    playlistRef.current = [];
    setPlaylist([]);
    setCurrentIndex(idle.currentIndex);
    setIsPlaying(idle.isPlaying);
    setDrawerOpen(idle.drawerOpen);
    setFullscreen(idle.fullscreen);
    setOsdVisible(idle.osdVisible);
    setOsdText(idle.osdText);
    setContextMenu(null);
    setPendingDelete(null);
    setIsDragOver(false);
    setControlsVisible(true);
  }, [audioEngine.stop, clearError, videoEngine.stop, videoEngine.resetInstallState]);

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

        // Subscribe BEFORE draining pending files so single-instance events arriving during startup are never missed
        const unlistenOpen = await listenOpenFiles((paths) => {
          shellCallbacksRef.current.loadPaths(paths, { mergeBurst: true });
        });
        if (disposed) {
          unlistenOpen();
          return;
        }
        unlisteners.push(unlistenOpen);

        const pending = await takePendingFiles((err) =>
          shellCallbacksRef.current.reportError('Error al leer archivos iniciales', err),
        );
        if (!disposed && pending.length > 0) {
          shellCallbacksRef.current.loadPaths(pending, { mergeBurst: true });
        }

        const unlistenDrop = await listenNativeDrop(setIsDragOver, (paths) => {
          shellCallbacksRef.current.loadPaths(paths);
        });
        if (disposed) {
          unlistenDrop();
          return;
        }
        unlisteners.push(unlistenDrop);
      } catch (err) {
        if (!disposed) {
          shellCallbacksRef.current.reportError('Error al iniciar integración de escritorio', err);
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

  const loadFiles = useCallback(
    (incoming: FileList | File[], startWithId?: string) => {
      const files = Array.from(incoming).filter(isSupportedMediaFile);
      if (files.length === 0) {
        showOsd('Formato no compatible');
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
        showOsd('Formato no compatible');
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
      playbackClockRef.current?.reset();
      playlistRef.current = items;
      setPlaylist(items);
      setCurrentIndex(targetIdx);
      setHistory((prev) =>
        recordHistoryEntry(prev, {
          id: first.id,
          title: first.title,
          subtitle: first.subtitle,
          isAudio: first.isAudio,
        }),
      );
      showOsd(
        items.length > 1 ? `${first.title} (${targetIdx + 1}/${items.length})` : first.title,
      );
      bumpControlsActivity();
    },
    [bumpControlsActivity, clearError, showOsd],
  );

  const selectPlaylistIndex = useCallback(
    (idx: number) => {
      const item = playlistRef.current[idx];
      if (!item) return;
      clearError();
      playbackClockRef.current?.reset();
      setCurrentIndex(idx);
      setHistory((prev) =>
        recordHistoryEntry(prev, {
          id: item.id,
          title: item.title,
          subtitle: item.subtitle,
          isAudio: item.isAudio,
        }),
      );
      showOsd(item.title);
      bumpControlsActivity();
    },
    [clearError, showOsd, bumpControlsActivity],
  );

  const openHistoryEntry = useCallback(
    (entry: HistoryEntry) => {
      const existingIdx = playlist.findIndex((it) => it.id === entry.id);
      if (existingIdx !== -1) {
        selectPlaylistIndex(existingIdx);
        setDrawerOpen(false);
        return;
      }

      const cached = sessionFilesRef.current.get(entry.id);
      if (cached) {
        clearError();
        playbackClockRef.current?.reset();
        setPlaylist([cached]);
        setCurrentIndex(0);
        setHistory((prev) =>
          recordHistoryEntry(prev, {
            id: cached.id,
            title: cached.title,
            subtitle: cached.subtitle,
            isAudio: cached.isAudio,
          }),
        );
        showOsd(cached.title);
        setDrawerOpen(false);
        bumpControlsActivity();
        return;
      }

      if (isTauri()) {
        const nativePath = resolveHistoryEntryPath(entry.id);
        if (nativePath) {
          loadPaths([nativePath]);
          setDrawerOpen(false);
          return;
        }
      }

      showOsd('Archivo no disponible en esta sesión');
      void openFilePicker();
    },
    [
      playlist,
      selectPlaylistIndex,
      clearError,
      showOsd,
      bumpControlsActivity,
      openFilePicker,
      loadPaths,
    ],
  );

  const toggleSelectHistoryItem = useCallback((id: string) => {
    setSelectedHistoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const toggleSelectAllHistory = useCallback(() => {
    setSelectedHistoryIds((prev) => {
      if (history.length === 0) {
        return prev.size === 0 ? prev : new Set();
      }
      const allSelected = history.every((h) => prev.has(h.id));
      if (allSelected) {
        return prev.size === 0 ? prev : new Set();
      }
      return new Set(history.map((h) => h.id));
    });
  }, [history]);

  const selectHistoryRange = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setSelectedHistoryIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of ids) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const clearHistorySelection = useCallback(() => {
    setSelectedHistoryIds((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);

  const executeRemoveIds = useCallback(
    (idsToRemove: string[]) => {
      if (idsToRemove.length === 0) return;
      const removeSet = new Set(idsToRemove);
      setHistory((prev) => prev.filter((item) => !removeSet.has(item.id)));
      setSelectedHistoryIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of idsToRemove) {
          if (next.delete(id)) changed = true;
        }
        return changed ? next : prev;
      });
      const activePlaylistIds = new Set(playlist.map((item) => item.id));
      for (const id of idsToRemove) {
        const cached = sessionFilesRef.current.get(id);
        if (cached && !activePlaylistIds.has(id)) {
          if (cached.url.startsWith('blob:')) {
            URL.revokeObjectURL(cached.url);
          }
          sessionFilesRef.current.delete(id);
        }
      }
    },
    [playlist],
  );

  const requestRemoveHistoryItem = useCallback(
    (id: string) => {
      const entry = history.find((item) => item.id === id);
      if (!entry) return;
      setPendingDelete({ kind: 'single', entry });
    },
    [history],
  );

  const requestRemoveSelectedHistory = useCallback(() => {
    const ids = history.filter((item) => selectedHistoryIds.has(item.id)).map((item) => item.id);
    if (ids.length === 0) return;
    setPendingDelete({ kind: 'selected', ids });
  }, [history, selectedHistoryIds]);

  const requestClearHistory = useCallback(() => {
    if (history.length === 0) return;
    setPendingDelete({ kind: 'all', count: history.length });
  }, [history.length]);

  const handleConfirmDelete = useCallback(() => {
    if (!pendingDelete) return;
    if (pendingDelete.kind === 'single') {
      executeRemoveIds([pendingDelete.entry.id]);
      showOsd('Elemento quitado del historial');
    } else if (pendingDelete.kind === 'selected') {
      const count = pendingDelete.ids.length;
      executeRemoveIds(pendingDelete.ids);
      showOsd(
        count === 1
          ? 'Elemento quitado del historial'
          : `${count} elementos eliminados del historial`,
      );
    } else {
      executeRemoveIds(history.map((item) => item.id));
      showOsd('Historial vaciado');
    }
    setPendingDelete(null);
  }, [executeRemoveIds, history, pendingDelete, showOsd]);

  const openContextMenuAt = useCallback(
    (x: number, y: number, zone: ContextZone, clickedHistoryId?: string) => {
      bumpControlsActivity();
      const target = resolveContextTarget({
        zone,
        clickedHistoryId,
        currentItem,
        history,
        selectedHistoryIds: Array.from(selectedHistoryIds),
      });
      setContextMenu({
        x,
        y,
        target,
        clickedHistorySelected: clickedHistoryId
          ? selectedHistoryIds.has(clickedHistoryId)
          : undefined,
      });
    },
    [bumpControlsActivity, currentItem, history, selectedHistoryIds],
  );

  const actionStateRef = useRef({
    currentIndex,
    fullscreen,
    hasSource,
    hasVideo,
    isMpvMode,
    needsMpvInstall,
    isPlaying,
    muted,
    playlistLength: playlist.length,
  });
  actionStateRef.current = {
    currentIndex,
    fullscreen,
    hasSource,
    hasVideo,
    isMpvMode,
    needsMpvInstall: showVideoPrompt,
    isPlaying,
    muted,
    playlistLength: playlist.length,
  };

  const toggleFullscreen = useCallback(async () => {
    if (isDesktopTauri) {
      const next = !actionStateRef.current.fullscreen;
      const ok = await setNativeFullscreen(next, (err) =>
        reportError('No se pudo cambiar pantalla completa', err),
      );
      if (ok) {
        setFullscreen(next);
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
  }, [isDesktopTauri, reportError]);

  const handleAction = useCallback(
    (action: PlayerAction) => {
      bumpControlsActivity();
      const el = videoRef.current;
      const snap = actionStateRef.current;

      if (!snap.isMpvMode && !snap.needsMpvInstall) {
        audioEngine.unlockIfNeeded();
      }

      switch (action.type) {
        case 'TogglePlayPause': {
          if (!snap.hasSource) {
            void openFilePicker();
            return;
          }
          if (snap.needsMpvInstall) return;
          if (snap.isMpvMode) {
            const next = !snap.isPlaying;
            void videoEngine.api.playPause(next).catch((err) => {
              setIsPlaying(false);
              reportError('Error al reproducir o pausar en libmpv', err);
            });
            setIsPlaying(next);
            showOsd(next ? 'Reproduciendo' : 'Pausa');
            break;
          }
          if (!el) return;
          if (el.paused) {
            void el
              .play()
              .then(() => {
                setIsPlaying(true);
                showOsd('Reproduciendo');
              })
              .catch((err) => {
                setIsPlaying(false);
                if (isAbortError(err)) return;
                if (el.error) {
                  const title = formatMediaPlaybackError(
                    el.error.code,
                    Boolean(currentItemRef.current?.isAudio),
                  );
                  const detail =
                    el.error.message?.trim() ||
                    `${formatErrorDetail(err)} (MediaError code ${el.error.code})`;
                  showOsd(title);
                  reportError(title, detail);
                  return;
                }
                showOsd('Error de reproducción');
                reportError('Error de reproducción', err);
              });
          } else {
            el.pause();
            setIsPlaying(false);
            showOsd('Pausa');
          }
          break;
        }
        case 'SeekRelative': {
          if (!snap.hasSource || snap.needsMpvInstall) return;
          const clock = playbackClockRef.current!;
          const nowTime = clock.getCurrentTime();
          const nowDuration = clock.getDuration();
          if (snap.isMpvMode) {
            const target = Math.max(0, Math.min(nowDuration || Infinity, nowTime + action.delta));
            void videoEngine.api
              .seek(action.delta, true)
              .catch((err) => reportError('Error al buscar posición en libmpv', err));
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
          if (!snap.hasSource || snap.needsMpvInstall) return;
          const clock = playbackClockRef.current!;
          const nowDuration = clock.getDuration();
          if (snap.isMpvMode) {
            if (nowDuration > 0) {
              const target = nowDuration * (action.percent / 100);
              void videoEngine.api
                .seek(target, false)
                .catch((err) => reportError('Error al buscar posición en libmpv', err));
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
          if (!snap.hasVideo || snap.needsMpvInstall) return;
          if (snap.isMpvMode) {
            void videoEngine.api
              .frameStep(action.forward)
              .catch((err) => reportError('Error al avanzar cuadro en libmpv', err));
            setIsPlaying(false);
            showOsd(action.forward ? 'Cuadro +1' : 'Cuadro -1');
            break;
          }
          if (!el) return;
          if (!el.paused) {
            el.pause();
            setIsPlaying(false);
          }
          const step = action.forward ? 1 / 30 : -1 / 30;
          const clock = playbackClockRef.current!;
          const dur = Number.isFinite(el.duration) ? el.duration : clock.getDuration();
          const target = Math.max(0, Math.min(dur || Infinity, el.currentTime + step));
          el.currentTime = target;
          clock.setCurrentTime(target);
          showOsd(action.forward ? 'Cuadro +1' : 'Cuadro -1');
          break;
        }
        case 'AdjustVolume': {
          const next = Math.min(1, Math.max(0, volumeRef.current + action.delta));
          volumeRef.current = next;
          setVolume(next);
          if (mutedRef.current && next > 0) {
            mutedRef.current = false;
            setMuted(false);
          }
          showOsd(`Volumen ${Math.round(next * 100)}%`);
          break;
        }
        case 'ToggleMute': {
          const next = !mutedRef.current;
          mutedRef.current = next;
          setMuted(next);
          showOsd(next ? 'Silenciado' : 'Sonido activado');
          break;
        }
        case 'ToggleCompressor': {
          const next = !compressorRef.current;
          compressorRef.current = next;
          setCompressorEnabled(next);
          showOsd(next ? 'Nivelador de volumen: Activado' : 'Nivelador de volumen: Desactivado');
          break;
        }
        case 'ToggleHistory': {
          setDrawerOpen((prev) => !prev);
          if (drawerLeaveTimerRef.current !== null) {
            window.clearTimeout(drawerLeaveTimerRef.current);
            drawerLeaveTimerRef.current = null;
          }
          break;
        }
        case 'ToggleFullscreen': {
          void toggleFullscreen();
          break;
        }
        case 'ExitFullscreen': {
          if (isDesktopTauri && snap.fullscreen) {
            void setNativeFullscreen(false, (err) =>
              reportError('No se pudo salir de pantalla completa', err),
            ).then((ok) => {
              if (ok) setFullscreen(false);
            });
          } else if (document.fullscreenElement) {
            void document.exitFullscreen();
          } else if (drawerOpenRef.current) {
            setDrawerOpen(false);
          }
          break;
        }
        case 'AdjustSpeed': {
          const next = Math.min(
            4.0,
            Math.max(0.25, Number((speedRef.current + action.delta).toFixed(2))),
          );
          speedRef.current = next;
          setSpeed(next);
          showOsd(`Velocidad ${next.toFixed(2)}x`);
          break;
        }
        case 'ResetSpeed': {
          speedRef.current = 1.0;
          setSpeed(1.0);
          showOsd('Velocidad 1.00x');
          break;
        }
        case 'NextTrack': {
          const res = resolveNextAction(
            snap.currentIndex,
            snap.playlistLength,
            snap.hasSource,
          );
          if (res.kind === 'none') return;
          if (res.kind === 'single') {
            showOsd('Solo hay un archivo en la lista');
            return;
          }
          selectPlaylistIndex(res.index);
          break;
        }
        case 'PrevTrack': {
          const res = resolvePrevAction(
            snap.currentIndex,
            snap.playlistLength,
            snap.hasSource,
          );
          if (res.kind === 'none') return;
          if (res.kind === 'restart') {
            if (snap.needsMpvInstall) return;
            const clock = playbackClockRef.current!;
            if (snap.isMpvMode) {
              void videoEngine.api
                .seek(0, false)
                .then(() => videoEngine.api.playPause(true))
                .catch((err) => reportError('Error al reiniciar video en libmpv', err));
              clock.setCurrentTime(0);
              setIsPlaying(true);
              showOsd('Inicio del archivo');
              break;
            }
            if (!el) return;
            el.currentTime = 0;
            clock.setCurrentTime(0);
            if (el.paused || el.ended) {
              void el
                .play()
                .then(() => {
                  setIsPlaying(true);
                })
                .catch((err) => {
                  setIsPlaying(false);
                  if (isAbortError(err) || (err instanceof Error && err.name === 'NotAllowedError')) {
                    return;
                  }
                  reportError('Error al reiniciar reproducción', err);
                });
            }
            showOsd('Inicio del archivo');
            break;
          }
          selectPlaylistIndex(res.index);
          break;
        }
        case 'ToggleLoop': {
          const next = !loopingRef.current;
          loopingRef.current = next;
          setLooping(next);
          showOsd(next ? 'Repetir: Sí' : 'Repetir: No');
          break;
        }
        case 'OpenFile': {
          void openFilePicker();
          break;
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      bumpControlsActivity,
      isDesktopTauri,
      openFilePicker,
      reportError,
      selectPlaylistIndex,
      showOsd,
      toggleFullscreen,
      videoEngine.api,
    ],
  );

  const cycleSpeed = useCallback(() => {
    const next = SPEED_PRESETS.find((p) => p > speedRef.current + 0.01) ?? SPEED_PRESETS[0];
    speedRef.current = next;
    setSpeed(next);
    showOsd(`Velocidad ${next.toFixed(2)}x`);
    bumpControlsActivity();
  }, [bumpControlsActivity, showOsd]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmOpenRef.current || conversionEngine.dialogOpenRef.current) return;
      const action = mapKeyDown(e);
      if (!action) return;
      e.preventDefault();
      handleAction(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [conversionEngine.dialogOpenRef, handleAction]);

  const handleSeekRatio = useCallback(
    (ratio: number) => {
      const clock = playbackClockRef.current!;
      const nowDuration = clock.getDuration();
      if (isMpvMode) {
        if (nowDuration > 0) {
          const t = nowDuration * ratio;
          void videoEngine.api
            .seek(t, false)
            .catch((err) => reportError('Error al buscar posición en libmpv', err));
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
    [isMpvMode, reportError, videoEngine.api],
  );

  const volumeAtClientX = useCallback(
    (clientX: number, cachedRect?: DOMRect | null) => {
      const rect = cachedRect ?? volBarRef.current?.getBoundingClientRect();
      if (!rect) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
      if (Math.abs(volumeRef.current - ratio) >= 0.001) {
        volumeRef.current = ratio;
        setVolume(ratio);
      }
      if (mutedRef.current && ratio > 0) {
        mutedRef.current = false;
        setMuted(false);
      }
      const pct = Math.round(ratio * 100);
      if (lastOsdPctRef.current !== pct) {
        lastOsdPctRef.current = pct;
        showOsd(`Volumen ${pct}%`);
      }
    },
    [showOsd],
  );

  // Left-edge drawer hover tracking (mouse-only; touch/mobile uses explicit History button)
  const openDrawerFromTrigger = useCallback(() => {
    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
      drawerLeaveTimerRef.current = null;
    }
    if (!drawerOpenRef.current) {
      setDrawerOpen(true);
    }
    bumpControlsActivity();
  }, [bumpControlsActivity]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const cancelPendingDelete = useCallback(() => {
    setPendingDelete(null);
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
      const entry = historyRef.current.find((h) => h.id === id);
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

  const handleSelectVisualizerMode = useCallback(
    (m: VisualizerMode) => {
      setVisualizerMode(m);
      bumpControlsActivity();
    },
    [bumpControlsActivity],
  );

  const handleSelectVisualizerPalette = useCallback(
    (p: PaletteId) => {
      setVisualizerPalette(p);
      bumpControlsActivity();
    },
    [bumpControlsActivity],
  );

  const handleSelectVisualizerSensitivity = useCallback(
    (s: SensitivityId) => {
      setVisualizerSensitivity(s);
      bumpControlsActivity();
    },
    [bumpControlsActivity],
  );

  const handleToggleVisualizerTitle = useCallback(() => {
    setVisualizerTitleVisible((prev) => !prev);
    bumpControlsActivity();
  }, [bumpControlsActivity]);

  const handleToggleKeepAwake = useCallback(() => {
    const next = !keepAwakeRef.current;
    keepAwakeRef.current = next;
    setKeepAwake(next);
    showOsd(
      next
        ? 'Pantalla encendida: Activado'
        : 'Pantalla encendida: Desactivado',
    );
    bumpControlsActivity();
  }, [bumpControlsActivity, showOsd]);

  const handleContextMenuHistoryItem = useCallback(
    (e: TargetedMouseEvent<HTMLElement>, entry: HistoryEntry) => {
      openContextMenuAt(e.clientX, e.clientY, 'history-item', entry.id);
    },
    [openContextMenuAt],
  );

  const handleContextMenuDrawer = useCallback(
    (e: TargetedMouseEvent<HTMLElement>) => {
      openContextMenuAt(e.clientX, e.clientY, 'history-empty');
    },
    [openContextMenuAt],
  );

  const handleStageMouseMove = useCallback(
    (e: TargetedMouseEvent<HTMLDivElement>) => {
      // Always wake controls & cursor on movement regardless of viewport width!
      bumpControlsActivity();
      if (!usingMouseRef.current) return;
      if (e.clientX <= LEFT_TRIGGER_PX && e.clientX >= 0) {
        if (drawerLeaveTimerRef.current !== null) {
          window.clearTimeout(drawerLeaveTimerRef.current);
          drawerLeaveTimerRef.current = null;
        }
        if (!drawerOpenRef.current) {
          setDrawerOpen(true);
        }
      }
    },
    [bumpControlsActivity],
  );

  const handleDrawerEnter = useCallback(() => {
    if (!usingMouseRef.current) return;
    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
      drawerLeaveTimerRef.current = null;
    }
  }, []);

  const handleDrawerLeave = useCallback(() => {
    if (!usingMouseRef.current) return;
    if (contextMenuOpenRef.current || confirmOpenRef.current) return;
    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
    }
    drawerLeaveTimerRef.current = window.setTimeout(() => {
      if (!contextMenuOpenRef.current && !confirmOpenRef.current) {
        setDrawerOpen(false);
      }
    }, DRAWER_HIDE_DELAY_MS);
  }, []);

  const handleStageWheel = useCallback(
    (e: TargetedWheelEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-velox-drawer="true"]')) {
        return;
      }
      const delta = e.deltaY < 0 ? 0.05 : -0.05;
      handleAction({ type: 'AdjustVolume', delta });
    },
    [handleAction],
  );

  const handleDrop = useCallback(
    (e: TargetedDragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);

      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        loadFiles(e.dataTransfer.files);
      }
    },
    [loadFiles],
  );

  const handleStagePrimaryClick = useCallback(() => {
    if (drawerOpenRef.current) {
      setDrawerOpen(false);
    } else {
      handleAction({ type: 'TogglePlayPause' });
    }
  }, [handleAction]);

  const handleStageDblClick = useCallback(() => {
    if (!drawerOpenRef.current) {
      handleAction({ type: 'ToggleFullscreen' });
    }
  }, [handleAction]);

  const showControlBar = hasSource && !showVideoPrompt;
  const showControls =
    showControlBar &&
    (!hasVideo ||
      !isPlaying ||
      hoveringControls ||
      draggingSeek ||
      draggingVolume ||
      drawerOpen ||
      Boolean(contextMenu) ||
      Boolean(pendingDelete) ||
      conversionEngine.conversionDialog.open ||
      controlsVisible);

  const hideCursor =
    usingMouse &&
    hasVideo &&
    !showVideoPrompt &&
    isPlaying &&
    !showControls &&
    !hoveringControls &&
    !drawerOpen &&
    !contextMenu &&
    !pendingDelete &&
    !conversionEngine.conversionDialog.open;
  const selectedCount = useMemo(
    () => history.filter((h) => selectedHistoryIds.has(h.id)).length,
    [history, selectedHistoryIds],
  );

  const confirmDialogCopy = useMemo(() => {
    if (!pendingDelete) return null;
    if (pendingDelete.kind === 'single') {
      return {
        title: '¿Quitar del historial?',
        description: `Se quitará «${pendingDelete.entry.title}» del historial reciente. Los archivos originales no se borrarán.`,
        confirmLabel: 'Quitar',
      };
    }
    if (pendingDelete.kind === 'selected') {
      const count = pendingDelete.ids.length;
      return {
        title:
          count === 1
            ? '¿Eliminar 1 archivo del historial?'
            : `¿Eliminar ${count} archivos del historial?`,
        description:
          count === 1
            ? 'Se quitará el elemento seleccionado del historial reciente. El archivo original no se borrará.'
            : `Se quitarán ${count} elementos seleccionados del historial reciente. Los archivos originales no se borrarán.`,
        confirmLabel: `Eliminar (${count})`,
      };
    }
    return {
      title: '¿Limpiar todo el historial?',
      description: `Se quitarán ${pendingDelete.count} ${
        pendingDelete.count === 1 ? 'elemento' : 'elementos'
      } del historial reciente. Los archivos originales no se borrarán.`,
      confirmLabel: 'Limpiar historial',
    };
  }, [pendingDelete]);

  const keepAwakeStatus = getKeepAwakeStatus(keepAwake, hasSource, isPlaying);

  return (
    <div
      ref={containerRef}
      data-keep-awake={keepAwakeStatus}
      onMouseMove={handleStageMouseMove}
      onPointerMove={() => {
        bumpControlsActivity();
      }}
      onPointerDown={() => {
        bumpControlsActivity();
      }}
      onWheel={handleStageWheel}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenuAt(e.clientX, e.clientY, hasSource ? 'player' : 'stage-empty');
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragOver(false);
      }}
      onDrop={handleDrop}
      className={`relative size-full ${
        transparentMpvSurface ? 'bg-transparent' : 'bg-canvas'
      } overflow-hidden flex items-center justify-center ${
        hideCursor ? 'cursor-none' : 'cursor-default'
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
          audioEngine.handlePauseEvent();
        }}
        onEnded={() => {
          if (isMpvModeRef.current || !isHtmlEngineActive) return;
          setIsPlaying(false);
          const nextIdx = getNextPlaylistIndexOnEnd(currentIndex, playlist.length, looping);
          if (nextIdx !== null) {
            selectPlaylistIndex(nextIdx);
          }
        }}
        onError={(e) => {
          if (isMpvModeRef.current || !isHtmlEngineActive || !currentItem) return;
          if (!e.currentTarget.getAttribute('src')) return;
          const mediaError = e.currentTarget.error;
          const title = formatMediaPlaybackError(mediaError?.code, currentItem.isAudio);
          const detail =
            mediaError?.message?.trim() ||
            `MediaError code ${mediaError?.code ?? 'desconocido'} — ${currentItem.title}`;
          setIsPlaying(false);
          showOsd(title);
          reportError(title, detail);
        }}
        className={playbackBackend === 'video-html-web' ? 'size-full object-contain bg-canvas block' : 'hidden'}
      />

      {/* Empty Stage: solely the large Velox logo and dual-tone 3D animation */}
      {!hasSource && <EmptyStage onOpenFile={handleOpenFileClick} />}

      {/* Now-Playing Top Bar (active video only; audio uses center stage title) */}
      {hasSource && hasVideo && !showVideoPrompt && currentItem && (
        <header
          className={`pointer-events-none fixed top-0 inset-x-0 z-20 pl-4 sm:pl-6 pt-[max(1rem,env(safe-area-inset-top))] pb-4 flex items-center justify-between gap-4 transition-opacity duration-150 bg-linear-to-b from-black/75 to-transparent ${
            showHistoryButton ? 'pr-32 sm:pr-36' : 'pr-4 sm:pr-6'
          } ${showControls ? 'opacity-100' : 'opacity-0'}`}
        >
          <div className="min-w-0 flex items-center gap-2.5">
            <h1 className="truncate text-sm font-semibold text-ink-bright">
              {currentItem.title}
            </h1>
            {playlist.length > 1 && (
              <span className="text-micro text-ink-soft tabular-nums whitespace-nowrap shrink-0">
                · {currentIndex + 1}/{playlist.length}
              </span>
            )}
          </div>
        </header>
      )}

      {/* Audio Stage (lazy-loaded to keep Three.js & GSAP out of initial bundle) */}
      {hasSource && !hasVideo && currentItem && (
        <LazyAudioVisualizer
          isPlaying={isPlaying}
          title={currentItem.title}
          subtitle={
            playlist.length > 1 ? `Pista ${currentIndex + 1} de ${playlist.length}` : 'Pista de audio'
          }
          compressorEnabled={compressorEnabled}
          audioGraph={audioEngine.audioGraphRef.current}
          mode={visualizerMode}
          palette={visualizerPalette}
          sensitivity={visualizerSensitivity}
          titleVisible={visualizerTitleVisible}
          reserveTopRight={showHistoryButton}
          onClick={handleStagePrimaryClick}
        />
      )}

      {/* Drag & drop visual highlight */}
      {isDragOver && (
        <div className="pointer-events-none fixed inset-3 rounded-2xl border-2 border-dashed border-[#00c2ff]/75 bg-[radial-gradient(ellipse_at_center,rgba(255,106,0,0.08),rgba(0,194,255,0.06)_60%,transparent)] z-40" />
      )}

      {/* History Trigger: shown when media is loaded so the initial screen stays pure logo + 3D animation */}
      {hasSource && !drawerOpen && showHistoryButton && (
        <button
          type="button"
          onClick={openDrawerFromTrigger}
          aria-label={
            history.length > 0
              ? `Mostrar historial (${history.length})`
              : 'Mostrar historial'
          }
          className={`fixed top-[max(0.875rem,env(safe-area-inset-top))] right-3.5 z-20 inline-flex items-center gap-1.5 min-h-10 px-3 rounded-xl bg-surface/96 border border-border-strong text-caption font-medium text-ink-primary hover:text-white hover:bg-panel active:scale-[0.98] shadow-lg transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            showControls || !hasVideo ? 'opacity-100' : 'opacity-55'
          }`}
        >
          <HistoryIcon className="size-4 text-sky-400 shrink-0" />
          <span>Historial</span>
          {history.length > 0 && (
            <span className="text-micro text-ink-soft tabular-nums">({history.length})</span>
          )}
        </button>
      )}

      {hasSource && !drawerOpen && !showHistoryButton && (showControls || !hasVideo) && (
        <button
          type="button"
          aria-label="Abrir historial reciente"
          onMouseEnter={openDrawerFromTrigger}
          onClick={openDrawerFromTrigger}
          className="fixed left-edge-offset top-1/2 -translate-y-edge-center-offset w-1 h-14 rounded-full bg-white/15 hover:bg-sky-400/80 transition-colors cursor-pointer z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        />
      )}

      {/* Click-away backdrop when History Drawer is open */}
      {drawerOpen && (
        <div
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
          className={`fixed inset-0 z-25 ${
            showHistoryButton ? 'bg-black/55' : 'bg-transparent'
          }`}
        />
      )}

      {/* Left-Edge Recent Files History Drawer */}
      {drawerOpen && (
        <LazyHistoryDrawer
          history={history}
          currentItemId={currentItem?.id ?? null}
          selectedIds={selectedHistoryIds}
          hasBottomBar={showControlBar}
          usingMouse={usingMouse}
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
          onMouseLeave={handleDrawerLeave}
        />
      )}

      {/* Custom Context Menu */}
      {contextMenu && (
        <LazyContextMenu
          menu={contextMenu}
          isPlaying={isPlaying}
          selectedCount={selectedCount}
          visualizerMode={visualizerMode}
          visualizerPalette={visualizerPalette}
          visualizerSensitivity={visualizerSensitivity}
          visualizerTitleVisible={visualizerTitleVisible}
          keepAwake={keepAwake}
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
          onCheckUpdates={checkForUpdates}
        />
      )}

      {/* Independent Conversion Module: FFmpeg Dialog & Progress Panel */}
      {conversionEngine.conversionDialog.open && (
        <LazyConversionDialog
          open={conversionEngine.conversionDialog.open}
          initialFormat={conversionEngine.conversionDialog.format}
          sources={conversionEngine.conversionDialog.sources}
          onPickMoreFiles={handlePickMoreConversionFiles}
          onAddDroppedFiles={conversionEngine.addFilesFromList}
          onRemoveSource={conversionEngine.removeSource}
          onStart={conversionEngine.startBatch}
          onClose={conversionEngine.closeDialog}
        />
      )}

      {conversionEngine.conversionState && (
        <LazyConversionPanel
          state={conversionEngine.conversionState}
          onCancel={conversionEngine.cancelBatch}
          onDismiss={conversionEngine.dismissStatus}
        />
      )}

      {/* OSD Top Pill (positioned below mobile header safe zone to prevent overlap) */}
      {osdText && (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed top-20 sm:top-5 left-1/2 -translate-x-1/2 max-w-[calc(100vw-32px)] min-w-40 px-4 h-8.5 rounded-full bg-[#0e111a]/95 border border-white/14 flex items-center justify-center text-caption font-medium text-ink-osd shadow-[0_12px_32px_rgba(0,0,0,0.5)] transition-opacity duration-150 z-40 ${
            osdVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="truncate">{osdText}</span>
        </div>
      )}

      {showControlBar && (
        <LazyPlayerControlBar
          hasVideo={hasVideo}
          isPlaying={isPlaying}
          playbackClock={playbackClockRef.current!}
          volume={volume}
          muted={muted}
          compressorEnabled={compressorEnabled}
          speed={speed}
          looping={looping}
          fullscreen={fullscreen}
          drawerOpen={drawerOpen}
          draggingSeek={draggingSeek}
          draggingVolume={draggingVolume}
          showControls={showControls}
          volBarRef={volBarRef}
          onActivity={bumpControlsActivity}
          onHoverChange={handleControlBarHoverChange}
          onDragSeekChange={setDraggingSeek}
          onDragVolumeChange={setDraggingVolume}
          onSeekRatio={handleSeekRatio}
          onVolumeAtClientX={volumeAtClientX}
          onAction={handleAction}
          onCycleSpeed={cycleSpeed}
          onOpenConverter={conversionEngine.openFromUi}
        />
      )}

      {activeError && (
        <ErrorBanner
          error={activeError}
          hasBottomBar={showControlBar}
          onDismiss={clearError}
        />
      )}

      {updater.panelOpen && (
        <LazyUpdatePanel
          snapshot={updater}
          hasBottomBar={showControlBar}
          onCheckNow={checkForUpdates}
          onInstall={installUpdate}
          onDismiss={dismissUpdatePanel}
        />
      )}

      {confirmDialogCopy && (
        <LazyConfirmDialog
          open={true}
          title={confirmDialogCopy.title}
          description={confirmDialogCopy.description}
          confirmLabel={confirmDialogCopy.confirmLabel}
          onConfirm={handleConfirmDelete}
          onCancel={cancelPendingDelete}
        />
      )}
    </div>
  );
}

export default App;
