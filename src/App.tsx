import type {
  TargetedDragEvent,
  TargetedMouseEvent,
  TargetedWheelEvent,
} from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isTauri } from '@tauri-apps/api/core';
import { VeloxAudioGraph } from './audioCompressor';
import { EmptyStage } from './components/EmptyStage';
import { ErrorBanner, type ActiveErrorState } from './components/ErrorBanner';
import { HistoryIcon } from './components/Icons';
import { LazyAudioVisualizer } from './components/LazyAudioVisualizer';
import {
  LazyConfirmDialog,
  LazyContextMenu,
  LazyConversionDialog,
  LazyConversionPanel,
  LazyHistoryDrawer,
  LazyPlayerControlBar,
  preloadContextMenu,
  preloadPlayerOverlays,
} from './components/LazyOverlays';
import type { ContextMenuState } from './components/ContextMenu';
import { PlaybackClock } from './playbackClock';
import type { PaletteId, SensitivityId, VisualizerMode } from './components/visualizer/visualizerOptions';
import {
  ContextZone,
  ConversionFormatId,
  ConversionOptions,
  ConvertSourceRef,
  resolveContextTarget,
} from './converter';
import type {
  ConversionController,
  ConversionProgressState,
  ConversionSourceItem,
} from './ffmpegRunner';
import {
  detectMpvBackend,
  listenMpvError,
  listenMpvState,
  listenNativeDrop,
  listenOpenFiles,
  listenResetPlayer,
  mpvApi,
  openNativeAnyFileDialog,
  openNativeMediaDialog,
  resolveWebMediaUrl,
  setNativeFullscreen,
  takePendingFiles,
} from './mediaEngine';
import {
  createIdlePlaybackSnapshot,
  formatErrorDetail,
  formatMediaPlaybackError,
  getNextPlaylistIndexOnEnd,
  isAbortError,
  isFatalMpvInitError,
  resolveHistoryEntryPath,
  shouldAllowMpvFallbackOnError,
  shouldAttachHtmlAudioGraph,
  shouldShutdownMpv,
  shouldUseMpvForMedia,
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

  const audioGraphRef = useRef<VeloxAudioGraph | null>(null);
  if (!audioGraphRef.current) {
    audioGraphRef.current = new VeloxAudioGraph(initialPrefs.compressorEnabled);
  }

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
  const [muted, setMuted] = useState<boolean>(initialPrefs.muted);
  const [compressorEnabled, setCompressorEnabled] = useState<boolean>(
    initialPrefs.compressorEnabled,
  );
  const [speed, setSpeed] = useState<number>(1.0);
  const [looping, setLooping] = useState<boolean>(false);
  const [fullscreen, setFullscreen] = useState<boolean>(false);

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
  const [conversionState, setConversionState] = useState<ConversionProgressState | null>(null);
  const conversionCtrlRef = useRef<ConversionController | null>(null);
  const [conversionDialog, setConversionDialog] = useState<{
    open: boolean;
    format: ConversionFormatId;
    sources: ConversionSourceItem[];
  }>({ open: false, format: 'mp3', sources: [] });
  const convertDialogOpenRef = useRef(false);
  convertDialogOpenRef.current = conversionDialog.open;

  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const controlsVisibleRef = useRef<boolean>(true);
  controlsVisibleRef.current = controlsVisible;
  const hideControlsTimerRef = useRef<number | null>(null);
  const lastControlsBumpMsRef = useRef<number>(0);
  const [draggingSeek, setDraggingSeek] = useState<boolean>(false);
  const [draggingVolume, setDraggingVolume] = useState<boolean>(false);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const [osdText, setOsdText] = useState<string | null>(null);
  const [osdVisible, setOsdVisible] = useState<boolean>(false);
  const osdTimerRef = useRef<number | null>(null);
  const [activeError, setActiveError] = useState<ActiveErrorState | null>(null);

  const reportError = useCallback((title: string, err: unknown) => {
    setActiveError({
      title,
      detail: formatErrorDetail(err),
    });
  }, []);

  const clearError = useCallback(() => {
    setActiveError(null);
  }, []);

  useEffect(() => {
    audioGraphRef.current?.setErrorHandler((err) => {
      reportError('No se pudo activar el procesador de audio', err);
    });
  }, [reportError]);

  const [mpvAvailable, setMpvAvailable] = useState<boolean>(false);
  const mpvAvailableRef = useRef<boolean>(false);
  mpvAvailableRef.current = mpvAvailable;
  const mpvSessionActiveRef = useRef<boolean>(false);
  const mpvListenerUnlistenRef = useRef<(() => void) | null>(null);
  const mpvErrorUnlistenRef = useRef<(() => void) | null>(null);
  const mpvListenerPromiseRef = useRef<Promise<void> | null>(null);
  const [mpvFallbackIds, setMpvFallbackIds] = useState<Set<string>>(() => new Set());
  const [htmlFallbackIds, setHtmlFallbackIds] = useState<Set<string>>(() => new Set());
  const htmlFallbackIdsRef = useRef<Set<string>>(htmlFallbackIds);
  htmlFallbackIdsRef.current = htmlFallbackIds;

  const [visualizerMode, setVisualizerMode] = useState<VisualizerMode>('orbital');
  const [visualizerPalette, setVisualizerPalette] = useState<PaletteId>('cobalt');
  const [visualizerSensitivity, setVisualizerSensitivity] = useState<SensitivityId>('high');
  const [visualizerTitleVisible, setVisualizerTitleVisible] = useState<boolean>(true);

  const currentItem = playlist[currentIndex] ?? null;
  const currentItemRef = useRef<MediaItem | null>(null);
  currentItemRef.current = currentItem;
  const hasSource = currentItem !== null;
  const hasVideo = currentItem !== null && !currentItem.isAudio;
  const isMpvMode = Boolean(
    currentItem &&
      (shouldUseMpvForMedia(mpvAvailable, currentItem, htmlFallbackIds) ||
        (mpvAvailable &&
          !currentItem.isAudio &&
          currentItem.path &&
          mpvFallbackIds.has(currentItem.id) &&
          !htmlFallbackIds.has(currentItem.id))),
  );
  const isMpvModeRef = useRef<boolean>(false);
  isMpvModeRef.current = isMpvMode;
  const transparentMpvSurface = shouldUseTransparentWebview(isMpvMode, hasVideo);

  // Toggle transparent webview only when libmpv actively renders video behind it
  useEffect(() => {
    document.documentElement.classList.toggle('velox-mpv-video', transparentMpvSurface);
  }, [transparentMpvSurface]);

  // Debounce localStorage writes so rapid volume drags don't serialize JSON on every pixel
  const latestStateRef = useRef({ volume, muted, compressorEnabled, history });
  latestStateRef.current = { volume, muted, compressorEnabled, history };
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
  }, [volume, muted, compressorEnabled, isDesktopTauri, persistedHistoryDep]);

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

  const showOsd = useCallback((text: string) => {
    setOsdText(text);
    setOsdVisible(true);
    if (osdTimerRef.current !== null) {
      window.clearTimeout(osdTimerRef.current);
    }
    osdTimerRef.current = window.setTimeout(() => {
      setOsdVisible(false);
    }, OSD_DURATION_MS - 250);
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
      controlsVisibleRef.current = false;
      setControlsVisible(false);
    }, CONTROLS_HIDE_DELAY_MS);
  }, []);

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

  // Granular media sync effects (avoid waking Rust during idle/audio or resetting af filter)
  useEffect(() => {
    if (isMpvMode && mpvSessionActiveRef.current) {
      void mpvApi
        .setVolume(volume, muted)
        .catch((err) => reportError('Error al ajustar volumen en libmpv', err));
    } else if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = muted;
    }
  }, [isMpvMode, volume, muted, reportError]);

  useEffect(() => {
    if (isMpvMode && mpvSessionActiveRef.current) {
      void mpvApi
        .setSpeed(speed)
        .catch((err) => reportError('Error al ajustar velocidad en libmpv', err));
    } else if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [isMpvMode, speed, reportError]);

  useEffect(() => {
    if (isMpvMode && mpvSessionActiveRef.current) {
      void mpvApi
        .setLoop(looping)
        .catch((err) => reportError('Error al configurar repetición en libmpv', err));
    } else if (videoRef.current) {
      videoRef.current.loop = looping;
    }
  }, [isMpvMode, looping, reportError]);

  useEffect(() => {
    if (isMpvMode) {
      if (mpvSessionActiveRef.current) {
        void mpvApi
          .setCompressor(compressorEnabled)
          .catch((err) => reportError('Error en nivelador de audio (libmpv)', err));
      }
      return;
    }
    const item = currentItemRef.current;
    const el = videoRef.current;
    if (
      item &&
      el &&
      shouldAttachHtmlAudioGraph(item, compressorEnabled) &&
      !audioGraphRef.current?.isAttached()
    ) {
      audioGraphRef.current?.unlock();
      void audioGraphRef.current
        ?.attach(el)
        .then(() => {
          audioGraphRef.current?.resume();
        })
        .catch((err) => reportError('No se pudo activar el procesador de audio', err));
    }
    audioGraphRef.current?.setEnabled(compressorEnabled);
  }, [isMpvMode, compressorEnabled, reportError]);

  const ensureMpvStateListener = useCallback(async () => {
    if (mpvListenerUnlistenRef.current && mpvErrorUnlistenRef.current) return;
    if (mpvListenerPromiseRef.current) {
      return mpvListenerPromiseRef.current;
    }
    mpvListenerPromiseRef.current = (async () => {
      const unlistenState =
        mpvListenerUnlistenRef.current ??
        (await listenMpvState((s) => {
          if (!isMpvModeRef.current) return;
          playbackClockRef.current?.set(s.currentTime, s.duration);
          setIsPlaying(s.isPlaying);
          if (s.eofReached) {
            setIsPlaying(false);
            const nextIdx = getNextPlaylistIndexOnEnd(
              playbackRefs.current.currentIndex,
              playbackRefs.current.playlistLength,
              playbackRefs.current.looping,
            );
            if (nextIdx !== null) {
              playbackRefs.current.onAdvanceNext(nextIdx);
            }
          }
        }));
      mpvListenerUnlistenRef.current = unlistenState;

      if (!mpvErrorUnlistenRef.current) {
        mpvErrorUnlistenRef.current = await listenMpvError((payload) => {
          if (!isMpvModeRef.current) return;
          if (payload.source === 'window') {
            reportError('Error de transparencia de ventana', payload.message);
            return;
          }
          setIsPlaying(false);
          reportError('Error del motor libmpv', payload.message);
        });
      }
    })().finally(() => {
      mpvListenerPromiseRef.current = null;
    });
    return mpvListenerPromiseRef.current;
  }, [reportError]);

  // Load new item into libmpv (desktop video only, strictly lazy) or HTML5 + JS (all audio & web video)
  useEffect(() => {
    if (!currentItem) return;

    const el = videoRef.current;

    if (isMpvMode && currentItem.path) {
      let cancelled = false;
      if (el) {
        el.pause();
        el.removeAttribute('src');
        el.load();
      }
      audioGraphRef.current?.reset();
      audioGraphRef.current?.suspend();

      void (async () => {
        await ensureMpvStateListener();
        if (cancelled) return;
        mpvSessionActiveRef.current = true;
        await mpvApi.load(currentItem.path!, !currentItem.isAudio);
        if (cancelled) return;
        void mpvApi
          .setVolume(latestStateRef.current.volume, latestStateRef.current.muted)
          .catch((err) => reportError('Error al ajustar volumen en libmpv', err));
        void mpvApi
          .setSpeed(speed)
          .catch((err) => reportError('Error al ajustar velocidad en libmpv', err));
        void mpvApi
          .setLoop(looping)
          .catch((err) => reportError('Error al configurar repetición en libmpv', err));
        void mpvApi
          .setCompressor(latestStateRef.current.compressorEnabled)
          .catch((err) => reportError('Error en nivelador de audio (libmpv)', err));
      })().catch((err) => {
        if (!cancelled) {
          mpvSessionActiveRef.current = false;
          document.documentElement.classList.remove('velox-mpv-video');

          if (isFatalMpvInitError(err)) {
            mpvAvailableRef.current = false;
            setMpvAvailable(false);
          }

          if (!mpvFallbackIds.has(currentItem.id) && !htmlFallbackIdsRef.current.has(currentItem.id)) {
            reportError('libmpv falló — usando respaldo web', err);
            setHtmlFallbackIds((prev) => {
              const next = new Set(prev);
              next.add(currentItem.id);
              return next;
            });
            return;
          }

          setIsPlaying(false);
          showOsd('Error de reproducción');
          reportError('Error de reproducción en libmpv', err);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    // Switching from desktop video to audio/web: shut down & release libmpv completely.
    // When already in audio/idle mode, emit zero IPC calls to Rust.
    if (shouldShutdownMpv(mpvSessionActiveRef.current, false)) {
      mpvSessionActiveRef.current = false;
      void mpvApi
        .stop()
        .catch((err) => reportError('Error al detener libmpv', err));
      document.documentElement.classList.remove('velox-mpv-video');
    }

    if (!el) return;

    const useAudioGraph = shouldAttachHtmlAudioGraph(
      currentItem,
      latestStateRef.current.compressorEnabled,
    );
    const alreadyAttached = Boolean(audioGraphRef.current?.isAttached());
    if (useAudioGraph) {
      audioGraphRef.current?.unlock();
      audioGraphRef.current?.reset();
    } else if (alreadyAttached) {
      audioGraphRef.current?.reset();
      audioGraphRef.current?.setEnabled(false);
    }

    el.src = currentItem.url;
    el.volume = latestStateRef.current.volume;
    el.muted = latestStateRef.current.muted;
    el.playbackRate = speed;
    el.loop = looping;
    el.load();

    if (useAudioGraph) {
      void audioGraphRef.current
        ?.attach(el)
        .then(() => {
          audioGraphRef.current?.resume();
        })
        .catch((err) => reportError('No se pudo activar el procesador de audio', err));
    } else if (alreadyAttached) {
      audioGraphRef.current?.resume();
    }

    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        setIsPlaying(false);
        const name = err instanceof Error ? err.name : '';
        if (isAbortError(err) || name === 'NotAllowedError') return;
        if (el.error) {
          const title = formatMediaPlaybackError(el.error.code, currentItem.isAudio);
          const detail =
            el.error.message?.trim() ||
            `${formatErrorDetail(err)} (MediaError code ${el.error.code})`;
          reportError(title, detail);
          return;
        }
        reportError('Error al iniciar reproducción', err);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentItem?.id, isMpvMode, mpvAvailable]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const loadPaths = useCallback(
    (incoming: string[]) => {
      const paths = incoming.filter(isSupportedMediaPath);
      if (paths.length === 0) {
        showOsd('Formato no compatible');
        return;
      }

      paths.sort((a, b) => naturalCompare(a, b));

      const items: MediaItem[] = paths.map((p) => {
        const id = `path::${p}`;
        const existing = sessionFilesRef.current.get(id);
        if (existing) return existing;
        const item = createMediaItemFromPath(p, resolveWebMediaUrl(p));
        sessionFilesRef.current.set(id, item);
        return item;
      });

      const first = items[0];
      clearError();
      playbackClockRef.current?.reset();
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
      showOsd(first.title);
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
    document.documentElement.classList.remove('velox-mpv-video');

    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
      drawerLeaveTimerRef.current = null;
    }
    if (osdTimerRef.current !== null) {
      window.clearTimeout(osdTimerRef.current);
      osdTimerRef.current = null;
    }

    const el = videoRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    audioGraphRef.current?.reset();
    audioGraphRef.current?.suspend();
    if (shouldShutdownMpv(mpvSessionActiveRef.current, false)) {
      mpvSessionActiveRef.current = false;
      void mpvApi
        .stop()
        .catch((err) => reportError('Error al detener libmpv', err));
    }

    playbackClockRef.current?.set(idle.currentTime, idle.duration);
    clearError();
    setMpvFallbackIds(new Set());
    setHtmlFallbackIds(new Set());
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
  }, [clearError, reportError]);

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
    playbackClockRef.current?.reset();
    setCurrentIndex(idx);
    const nextItem = playlist[idx];
    if (nextItem) {
      setHistory((prev) =>
        recordHistoryEntry(prev, {
          id: nextItem.id,
          title: nextItem.title,
          subtitle: nextItem.subtitle,
          isAudio: nextItem.isAudio,
        }),
      );
      showOsd(nextItem.title);
    }
  };

  // Initialize Tauri backend (libmpv on desktop, file associations, native drag-drop, reset on close)
  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    void (async () => {
      try {
        const unlistenReset = await listenResetPlayer(() => {
          resetPlayer();
        });
        if (disposed) {
          unlistenReset();
          return;
        }
        unlisteners.push(unlistenReset);

        const mpvOk = await detectMpvBackend((err) =>
          reportError('Error al detectar libmpv', err),
        );
        if (disposed) return;
        mpvAvailableRef.current = mpvOk;
        setMpvAvailable(mpvOk);

        const pending = await takePendingFiles((err) =>
          reportError('Error al leer archivos iniciales', err),
        );
        if (!disposed && pending.length > 0) {
          loadPaths(pending);
        }

        const unlistenOpen = await listenOpenFiles((paths) => {
          loadPaths(paths);
        });
        unlisteners.push(unlistenOpen);

        const unlistenDrop = await listenNativeDrop(setIsDragOver, (paths) => {
          loadPaths(paths);
        });
        unlisteners.push(unlistenDrop);
      } catch (err) {
        if (!disposed) {
          reportError('Error al iniciar integración de escritorio', err);
        }
      }
    })();

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) {
        unlisten();
      }
      if (mpvListenerUnlistenRef.current) {
        mpvListenerUnlistenRef.current();
        mpvListenerUnlistenRef.current = null;
      }
      if (mpvErrorUnlistenRef.current) {
        mpvErrorUnlistenRef.current();
        mpvErrorUnlistenRef.current = null;
      }
    };
  }, [loadPaths, reportError, resetPlayer]);

  const loadFiles = useCallback(
    (incoming: FileList | File[], startWithId?: string) => {
      const files = Array.from(incoming).filter(isSupportedMediaFile);
      if (files.length === 0) {
        showOsd('Formato no compatible');
        return;
      }

      files.sort((a, b) => naturalCompare(a.name, b.name));

      const items: MediaItem[] = files.map((file) => {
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

      const targetIdx = startWithId
        ? Math.max(
            0,
            items.findIndex((it) => it.id === startWithId),
          )
        : 0;
      const first = items[targetIdx];

      clearError();
      playbackClockRef.current?.reset();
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
      showOsd(first.title);
      bumpControlsActivity();
    },
    [bumpControlsActivity, clearError, showOsd],
  );

  const selectPlaylistIndex = useCallback(
    (idx: number) => {
      const item = playlist[idx];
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
    [playlist, clearError, showOsd, bumpControlsActivity],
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
      const allSelected = history.length > 0 && history.every((h) => prev.has(h.id));
      if (allSelected) {
        return new Set();
      }
      return new Set(history.map((h) => h.id));
    });
  }, [history]);

  const selectHistoryRange = useCallback((ids: string[]) => {
    setSelectedHistoryIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        next.add(id);
      }
      return next;
    });
  }, []);

  const clearHistorySelection = useCallback(() => {
    setSelectedHistoryIds(new Set());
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

  const resolveConversionSourceItems = useCallback(
    (items: ConvertSourceRef[]): ConversionSourceItem[] =>
      items.map((item) => {
        if (currentItem && currentItem.id === item.id) {
          return {
            id: currentItem.id,
            title: currentItem.title,
            isAudio: currentItem.isAudio,
            file: currentItem.file,
            path: currentItem.path,
            url: currentItem.url,
          };
        }
        const cached = sessionFilesRef.current.get(item.id);
        if (cached) {
          return {
            id: cached.id,
            title: cached.title,
            isAudio: cached.isAudio,
            file: cached.file,
            path: cached.path,
            url: cached.url,
          };
        }
        return {
          id: item.id,
          title: item.title,
          isAudio: item.isAudio,
          path: resolveHistoryEntryPath(item.id) ?? undefined,
        };
      }),
    [currentItem],
  );

  const openConversionDialog = useCallback(
    (items: ConvertSourceRef[], format: ConversionFormatId) => {
      setConversionDialog({
        open: true,
        format,
        sources: resolveConversionSourceItems(items),
      });
    },
    [resolveConversionSourceItems],
  );

  const addConversionFilesFromList = useCallback((fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    const mapped: ConversionSourceItem[] = incoming.map((file) => {
      const id = `conv::${buildMediaId(file)}`;
      const isAudio = isAudioFile(file);
      return {
        id,
        title: file.name,
        isAudio,
        file,
      };
    });
    setConversionDialog((prev) => {
      const seen = new Set(prev.sources.map((s) => s.id));
      const merged = [...prev.sources];
      for (const item of mapped) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
      return { ...prev, open: true, sources: merged };
    });
  }, []);

  const pickAnyFileForConversion = useCallback(async () => {
    if (isTauri()) {
      try {
        const paths = await openNativeAnyFileDialog();
        if (!paths || paths.length === 0) return;
        const mapped: ConversionSourceItem[] = paths.map((p) => {
          const item = createMediaItemFromPath(p, resolveWebMediaUrl(p));
          return {
            id: `conv::${item.id}`,
            title: item.title,
            isAudio: item.isAudio,
            path: item.path,
            url: item.url,
          };
        });
        setConversionDialog((prev) => {
          const seen = new Set(prev.sources.map((s) => s.id));
          const merged = [...prev.sources];
          for (const entry of mapped) {
            if (!seen.has(entry.id)) {
              seen.add(entry.id);
              merged.push(entry);
            }
          }
          return { ...prev, open: true, sources: merged };
        });
      } catch (err) {
        reportError('No se pudo abrir el selector de archivos', err);
      }
      return;
    }
    convertFileInputRef.current?.click();
  }, [reportError]);

  const handleOpenConverterFromUi = useCallback(() => {
    if (currentItem) {
      openConversionDialog([currentItem], currentItem.isAudio ? 'mp3' : 'mp4');
    } else {
      setConversionDialog((prev) => ({
        open: true,
        format: prev.format,
        sources: prev.sources,
      }));
    }
  }, [currentItem, openConversionDialog]);

  const handleStartConversion = useCallback(
    (
      sources: ConversionSourceItem[],
      format: ConversionFormatId,
      options: ConversionOptions,
    ) => {
      if (
        conversionState &&
        (conversionState.status === 'resolving' ||
          conversionState.status === 'downloading' ||
          conversionState.status === 'loading' ||
          conversionState.status === 'converting')
      ) {
        showOsd('Ya hay una conversión en curso');
        return;
      }

      void import('./ffmpegRunner')
        .then(({ startConversionBatch }) => {
          conversionCtrlRef.current = startConversionBatch(
            sources,
            format,
            options,
            (nextState) => {
              setConversionState(nextState);
              if (nextState.status === 'done') {
                showOsd(nextState.message || 'Conversión completada');
              } else if (nextState.status === 'error') {
                showOsd('Error en la conversión');
              }
            },
          );
        })
        .catch((err) => {
          showOsd('No se pudo cargar el motor de conversión');
          reportError('No se pudo cargar el motor de conversión', err);
        });
    },
    [conversionState, reportError, showOsd],
  );

  const actionStateRef = useRef({
    currentIndex,
    fullscreen,
    hasSource,
    hasVideo,
    isMpvMode,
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

      if (
        !snap.isMpvMode &&
        shouldAttachHtmlAudioGraph(currentItemRef.current, latestStateRef.current.compressorEnabled)
      ) {
        audioGraphRef.current?.unlock();
      }

      switch (action.type) {
        case 'TogglePlayPause': {
          if (!snap.hasSource) {
            void openFilePicker();
            return;
          }
          if (snap.isMpvMode) {
            const next = !snap.isPlaying;
            void mpvApi.playPause(next).catch((err) => {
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
          if (!snap.hasSource) return;
          const clock = playbackClockRef.current!;
          const nowTime = clock.getCurrentTime();
          const nowDuration = clock.getDuration();
          if (snap.isMpvMode) {
            const target = Math.max(0, Math.min(nowDuration || Infinity, nowTime + action.delta));
            void mpvApi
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
          if (!snap.hasSource) return;
          const clock = playbackClockRef.current!;
          const nowDuration = clock.getDuration();
          if (snap.isMpvMode) {
            if (nowDuration > 0) {
              const target = nowDuration * (action.percent / 100);
              void mpvApi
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
          if (!snap.hasVideo) return;
          if (snap.isMpvMode) {
            void mpvApi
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
          setVolume((prev) => {
            const next = Math.min(1, Math.max(0, prev + action.delta));
            if (actionStateRef.current.muted && next > 0) setMuted(false);
            showOsd(`Volumen ${Math.round(next * 100)}%`);
            return next;
          });
          break;
        }
        case 'ToggleMute': {
          setMuted((prev) => {
            const next = !prev;
            showOsd(next ? 'Silenciado' : 'Sonido activado');
            return next;
          });
          break;
        }
        case 'ToggleCompressor': {
          setCompressorEnabled((prev) => {
            const next = !prev;
            showOsd(next ? 'Nivelador de volumen: Activado' : 'Nivelador de volumen: Desactivado');
            return next;
          });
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
          setSpeed((prev) => {
            const next = Math.min(4.0, Math.max(0.25, Number((prev + action.delta).toFixed(2))));
            showOsd(`Velocidad ${next.toFixed(2)}x`);
            return next;
          });
          break;
        }
        case 'ResetSpeed': {
          setSpeed(1.0);
          showOsd('Velocidad 1.00x');
          break;
        }
        case 'NextTrack': {
          if (snap.playlistLength <= 1) {
            showOsd('Fin de la carpeta');
            return;
          }
          const nextIdx = (snap.currentIndex + 1) % snap.playlistLength;
          selectPlaylistIndex(nextIdx);
          break;
        }
        case 'PrevTrack': {
          if (snap.playlistLength <= 1) {
            showOsd('Inicio de la carpeta');
            return;
          }
          const prevIdx =
            snap.currentIndex === 0 ? snap.playlistLength - 1 : snap.currentIndex - 1;
          selectPlaylistIndex(prevIdx);
          break;
        }
        case 'ToggleLoop': {
          setLooping((prev) => {
            const next = !prev;
            showOsd(next ? 'Repetir: Sí' : 'Repetir: No');
            return next;
          });
          break;
        }
        case 'OpenFile': {
          void openFilePicker();
          break;
        }
      }
    },
    [
      bumpControlsActivity,
      isDesktopTauri,
      openFilePicker,
      reportError,
      selectPlaylistIndex,
      showOsd,
      toggleFullscreen,
    ],
  );

  const cycleSpeed = useCallback(() => {
    setSpeed((cur) => {
      const next = SPEED_PRESETS.find((p) => p > cur + 0.01) ?? SPEED_PRESETS[0];
      showOsd(`Velocidad ${next.toFixed(2)}x`);
      return next;
    });
    bumpControlsActivity();
  }, [bumpControlsActivity, showOsd]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmOpenRef.current || convertDialogOpenRef.current) return;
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
      if (isMpvMode) {
        if (nowDuration > 0) {
          const t = nowDuration * ratio;
          void mpvApi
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
    [isMpvMode, reportError],
  );

  const volumeAtClientX = useCallback(
    (clientX: number, cachedRect?: DOMRect | null) => {
      const rect = cachedRect ?? volBarRef.current?.getBoundingClientRect();
      if (!rect) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
      setVolume(ratio);
      if (actionStateRef.current.muted && ratio > 0) setMuted(false);
      showOsd(`Volumen ${Math.round(ratio * 100)}%`);
    },
    [showOsd],
  );

  // Left-edge drawer hover tracking (mouse-only; touch/mobile uses explicit History button)
  const openDrawerFromTrigger = useCallback(() => {
    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
      drawerLeaveTimerRef.current = null;
    }
    setDrawerOpen(true);
    bumpControlsActivity();
  }, [bumpControlsActivity]);

  const handleStageMouseMove = (e: TargetedMouseEvent<HTMLDivElement>) => {
    if (!usingMouseRef.current) return;
    bumpControlsActivity();
    if (e.clientX <= LEFT_TRIGGER_PX && e.clientX >= 0) {
      if (drawerLeaveTimerRef.current !== null) {
        window.clearTimeout(drawerLeaveTimerRef.current);
        drawerLeaveTimerRef.current = null;
      }
      setDrawerOpen(true);
    }
  };

  const handleDrawerEnter = () => {
    if (!usingMouseRef.current) return;
    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
      drawerLeaveTimerRef.current = null;
    }
  };

  const handleDrawerLeave = () => {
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
  };

  const handleStageWheel = (e: TargetedWheelEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-velox-drawer="true"]')) {
      return;
    }
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    handleAction({ type: 'AdjustVolume', delta });
  };

  const handleDrop = (e: TargetedDragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      loadFiles(e.dataTransfer.files);
    }
  };

  const handleStagePrimaryClick = useCallback(() => {
    if (drawerOpenRef.current) {
      setDrawerOpen(false);
    } else {
      handleAction({ type: 'TogglePlayPause' });
    }
  }, [handleAction]);

  const showControls =
    hasSource &&
    (!hasVideo ||
      !isPlaying ||
      draggingSeek ||
      draggingVolume ||
      drawerOpen ||
      Boolean(contextMenu) ||
      Boolean(pendingDelete) ||
      conversionDialog.open ||
      controlsVisible);

  const hideCursor =
    hasVideo &&
    isPlaying &&
    !showControls &&
    !drawerOpen &&
    !contextMenu &&
    !pendingDelete &&
    !conversionDialog.open;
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

  return (
    <div
      ref={containerRef}
      onMouseMove={handleStageMouseMove}
      onPointerDown={(e) => {
        if (e.pointerType !== 'mouse') {
          bumpControlsActivity();
        }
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
            addConversionFilesFromList(files);
            e.currentTarget.value = '';
          }
        }}
      />

      {/* Native libmpv transparent hit-surface (desktop video) */}
      {isMpvMode && hasVideo && (
        <div
          onClick={handleStagePrimaryClick}
          onDblClick={() => {
            if (!drawerOpen) {
              handleAction({ type: 'ToggleFullscreen' });
            }
          }}
          className="size-full bg-transparent"
        />
      )}

      {/* Persistent HTML5 media element (Web Audio visualizer for audio + Web/mobile video) */}
      <video
        ref={videoRef}
        crossOrigin="anonymous"
        playsInline
        onClick={handleStagePrimaryClick}
        onDblClick={() => {
          if (!drawerOpen) {
            handleAction({ type: 'ToggleFullscreen' });
          }
        }}
        onLoadedMetadata={(e) => {
          if (isMpvModeRef.current) return;
          const el = e.currentTarget;
          playbackClockRef.current?.setDuration(Number.isFinite(el.duration) ? el.duration : 0);
        }}
        onTimeUpdate={(e) => {
          if (isMpvModeRef.current) return;
          playbackClockRef.current?.setCurrentTime(e.currentTarget.currentTime);
        }}
        onPlay={() => {
          if (!isMpvModeRef.current) {
            if (
              audioGraphRef.current?.isAttached() ||
              shouldAttachHtmlAudioGraph(
                currentItemRef.current,
                latestStateRef.current.compressorEnabled,
              )
            ) {
              audioGraphRef.current?.resume();
            }
            setIsPlaying(true);
          }
        }}
        onPause={() => {
          if (!isMpvModeRef.current) {
            audioGraphRef.current?.scheduleIdleSuspend();
            setIsPlaying(false);
          }
        }}
        onEnded={() => {
          if (isMpvModeRef.current) return;
          setIsPlaying(false);
          if (!looping && playlist.length > 1) {
            const nextIdx = (currentIndex + 1) % playlist.length;
            selectPlaylistIndex(nextIdx);
          }
        }}
        onError={(e) => {
          if (isMpvModeRef.current || !currentItem) return;
          if (!e.currentTarget.getAttribute('src')) return;
          const mediaError = e.currentTarget.error;
          const title = formatMediaPlaybackError(mediaError?.code, currentItem.isAudio);
          const detail =
            mediaError?.message?.trim() ||
            `MediaError code ${mediaError?.code ?? 'desconocido'} — ${currentItem.title}`;
          setIsPlaying(false);
          if (
            shouldAllowMpvFallbackOnError(
              mpvAvailableRef.current,
              currentItem,
              mpvFallbackIds,
              htmlFallbackIdsRef.current,
            )
          ) {
            reportError(`${title} — intentando libmpv`, detail);
            setMpvFallbackIds((prev) => {
              const next = new Set(prev);
              next.add(currentItem.id);
              return next;
            });
            return;
          }
          showOsd(title);
          reportError(title, detail);
        }}
        className={!isMpvMode && hasVideo ? 'size-full object-contain bg-canvas block' : 'hidden'}
      />

      {/* Empty Stage */}
      {!hasSource && (
        <EmptyStage
          history={history}
          selectedIds={selectedHistoryIds}
          showFloatingHistoryButton={showHistoryButton}
          onOpenFile={() => void openFilePicker()}
          onConvertFile={handleOpenConverterFromUi}
          onSelectHistory={openHistoryEntry}
          onToggleSelected={toggleSelectHistoryItem}
          onClearSelection={clearHistorySelection}
          onDeleteSelected={requestRemoveSelectedHistory}
          onClearHistory={requestClearHistory}
          onOpenHistoryDrawer={openDrawerFromTrigger}
          onContextMenuHistoryItem={(e, entry) =>
            openContextMenuAt(e.clientX, e.clientY, 'history-item', entry.id)
          }
        />
      )}

      {/* Now-Playing Top Bar (video only; audio uses center stage title) */}
      {hasSource && hasVideo && currentItem && (
        <header
          className={`pointer-events-none fixed top-0 inset-x-0 z-20 pl-5 pt-[max(1rem,env(safe-area-inset-top))] pb-4 flex items-center justify-between gap-4 transition-opacity duration-100 bg-gradient-to-b from-black/75 to-transparent ${
            showHistoryButton ? 'pr-36' : 'pr-5'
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
          audioGraph={audioGraphRef.current}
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
        <div className="pointer-events-none fixed inset-3 rounded-2xl border-2 border-dashed border-sky-400/75 bg-sky-400/5 z-40" />
      )}

      {/* History Trigger: explicit button on touch/mobile/non-mouse, subtle edge bar on desktop mouse */}
      {!drawerOpen && showHistoryButton && (
        <button
          type="button"
          onClick={openDrawerFromTrigger}
          aria-label={
            history.length > 0
              ? `Mostrar historial (${history.length})`
              : 'Mostrar historial'
          }
          className={`fixed top-[max(0.875rem,env(safe-area-inset-top))] right-3.5 z-20 inline-flex items-center gap-1.5 min-h-10 px-3 rounded-xl bg-surface/96 border border-border-strong text-caption font-medium text-ink-primary hover:text-white hover:bg-panel active:scale-[0.98] shadow-lg transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            showControls || !hasSource || !hasVideo ? 'opacity-100' : 'opacity-55'
          }`}
        >
          <HistoryIcon className="size-4 text-sky-400 shrink-0" />
          <span>Historial</span>
          {history.length > 0 && (
            <span className="text-micro text-ink-soft tabular-nums">({history.length})</span>
          )}
        </button>
      )}

      {!drawerOpen && !showHistoryButton && (showControls || !hasSource || !hasVideo) && (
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
          hasBottomBar={hasSource}
          usingMouse={usingMouse}
          onSelectEntry={openHistoryEntry}
          onToggleSelected={toggleSelectHistoryItem}
          onSelectRange={selectHistoryRange}
          onToggleSelectAll={toggleSelectAllHistory}
          onClearSelection={clearHistorySelection}
          onDeleteSelected={requestRemoveSelectedHistory}
          onClearHistory={requestClearHistory}
          onClose={() => setDrawerOpen(false)}
          onContextMenuItem={(e, entry) =>
            openContextMenuAt(e.clientX, e.clientY, 'history-item', entry.id)
          }
          onContextMenuDrawer={(e) =>
            openContextMenuAt(e.clientX, e.clientY, 'history-empty')
          }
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
          onClose={() => setContextMenu(null)}
          onTogglePlayPause={() => handleAction({ type: 'TogglePlayPause' })}
          onOpenFile={() => void openFilePicker()}
          onPlayHistoryItem={(id) => {
            const entry = history.find((h) => h.id === id);
            if (entry) openHistoryEntry(entry);
          }}
          onToggleSelectHistoryItem={toggleSelectHistoryItem}
          onRemoveHistoryItem={requestRemoveHistoryItem}
          onRemoveSelectedHistory={requestRemoveSelectedHistory}
          onClearHistory={requestClearHistory}
          onClearSelection={clearHistorySelection}
          onConvert={openConversionDialog}
          onOpenConvertFile={() => {
            setConversionDialog({ open: true, format: 'mp3', sources: [] });
            void pickAnyFileForConversion();
          }}
          onSelectVisualizerMode={(m) => {
            setVisualizerMode(m);
            bumpControlsActivity();
          }}
          onSelectVisualizerPalette={(p) => {
            setVisualizerPalette(p);
            bumpControlsActivity();
          }}
          onSelectVisualizerSensitivity={(s) => {
            setVisualizerSensitivity(s);
            bumpControlsActivity();
          }}
          onToggleVisualizerTitle={() => {
            setVisualizerTitleVisible((prev) => !prev);
            bumpControlsActivity();
          }}
        />
      )}

      {/* FFmpeg Conversion Configuration Dialog */}
      {conversionDialog.open && (
        <LazyConversionDialog
          open={conversionDialog.open}
          initialFormat={conversionDialog.format}
          sources={conversionDialog.sources}
          onPickMoreFiles={() => void pickAnyFileForConversion()}
          onAddDroppedFiles={addConversionFilesFromList}
          onRemoveSource={(id) =>
            setConversionDialog((prev) => ({
              ...prev,
              sources: prev.sources.filter((s) => s.id !== id),
            }))
          }
          onStart={handleStartConversion}
          onClose={() => setConversionDialog((prev) => ({ ...prev, open: false }))}
        />
      )}

      {/* FFmpeg Conversion Progress Panel */}
      {conversionState && (
        <LazyConversionPanel
          state={conversionState}
          onCancel={() => conversionCtrlRef.current?.cancel()}
          onDismiss={() => setConversionState(null)}
        />
      )}

      {/* OSD Top Pill */}
      {osdText && (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed top-5 left-1/2 -translate-x-1/2 max-w-[calc(100vw-32px)] min-w-44 px-4 h-8.5 rounded-full bg-surface/96 border border-border-strong flex items-center justify-center text-caption font-medium text-ink-osd shadow-xl transition-opacity duration-100 z-40 ${
            osdVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="truncate">{osdText}</span>
        </div>
      )}

      {hasSource && (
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
          onDragSeekChange={setDraggingSeek}
          onDragVolumeChange={setDraggingVolume}
          onSeekRatio={handleSeekRatio}
          onVolumeAtClientX={volumeAtClientX}
          onAction={handleAction}
          onCycleSpeed={cycleSpeed}
          onOpenConverter={handleOpenConverterFromUi}
        />
      )}

      {activeError && (
        <ErrorBanner
          error={activeError}
          hasBottomBar={hasSource}
          onDismiss={clearError}
        />
      )}

      {confirmDialogCopy && (
        <LazyConfirmDialog
          open={true}
          title={confirmDialogCopy.title}
          description={confirmDialogCopy.description}
          confirmLabel={confirmDialogCopy.confirmLabel}
          onConfirm={handleConfirmDelete}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}

export default App;
