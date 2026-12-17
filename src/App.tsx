import type {
  ComponentChildren,
  TargetedDragEvent,
  TargetedMouseEvent,
  TargetedWheelEvent,
} from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isTauri } from '@tauri-apps/api/core';
import { VeloxAudioGraph } from './audioCompressor';
import veloxLogo from './assets/logo.webp';
import { AudioVisualizer } from './components/AudioVisualizer';
import { ContextMenu, ContextMenuState } from './components/ContextMenu';
import { ConversionPanel } from './components/ConversionPanel';
import { HistoryDrawer } from './components/HistoryDrawer';
import {
  CompressorIcon,
  ExitFullscreenIcon,
  FolderOpenIcon,
  FullscreenIcon,
  HistoryIcon,
  LoopIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  SpeakerIcon,
} from './components/Icons';
import { SeekBar } from './components/SeekBar';
import {
  ContextZone,
  ConversionFormatId,
  ConvertSourceRef,
  resolveContextTarget,
} from './converter';
import {
  ConversionController,
  ConversionProgressState,
  ConversionSourceItem,
  startConversionBatch,
} from './ffmpegRunner';
import {
  detectMpvBackend,
  listenMpvState,
  listenNativeDrop,
  listenOpenFiles,
  listenResetPlayer,
  mpvApi,
  openNativeMediaDialog,
  resolveWebMediaUrl,
  setNativeFullscreen,
  takePendingFiles,
} from './mediaEngine';
import {
  createIdlePlaybackSnapshot,
  getNextPlaylistIndexOnEnd,
  resolveHistoryEntryPath,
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

const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
const DRAWER_HIDE_DELAY_MS = 500;
const CONTROLS_HIDE_DELAY_MS = 2200;
const LEFT_TRIGGER_PX = 24;
const OSD_DURATION_MS = 1350;
const PERSIST_DEBOUNCE_MS = 250;

function formatSpeed(speed: number): string {
  const fixed = speed.toFixed(2);
  const trimmed = fixed.replace(/0+$/, '').replace(/\.$/, '');
  return `${trimmed}x`;
}

export function App() {
  const initialPrefs = useMemo(() => loadPersistedState(), []);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [volume, setVolume] = useState<number>(initialPrefs.volume);
  const [muted, setMuted] = useState<boolean>(initialPrefs.muted);
  const [compressorEnabled, setCompressorEnabled] = useState<boolean>(
    initialPrefs.compressorEnabled,
  );
  const [speed, setSpeed] = useState<number>(1.0);
  const [looping, setLooping] = useState<boolean>(false);
  const [fullscreen, setFullscreen] = useState<boolean>(false);

  const [history, setHistory] = useState<HistoryEntry[]>(initialPrefs.history);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<Set<string>>(() => new Set());
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const drawerLeaveTimerRef = useRef<number | null>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [conversionState, setConversionState] = useState<ConversionProgressState | null>(null);
  const conversionCtrlRef = useRef<ConversionController | null>(null);

  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const hideControlsTimerRef = useRef<number | null>(null);
  const [draggingSeek, setDraggingSeek] = useState<boolean>(false);
  const [draggingVolume, setDraggingVolume] = useState<boolean>(false);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const [osdText, setOsdText] = useState<string | null>(null);
  const [osdVisible, setOsdVisible] = useState<boolean>(false);
  const osdTimerRef = useRef<number | null>(null);

  const [isMpvMode, setIsMpvMode] = useState<boolean>(false);
  const isMpvModeRef = useRef<boolean>(false);
  isMpvModeRef.current = isMpvMode;

  const currentItem = playlist[currentIndex] ?? null;
  const hasSource = currentItem !== null;
  const hasVideo = currentItem !== null && !currentItem.isAudio;
  const transparentMpvSurface = shouldUseTransparentWebview(isMpvMode, hasVideo);

  // Toggle transparent webview only when libmpv actively renders video behind it
  useEffect(() => {
    document.documentElement.classList.toggle('velox-mpv-video', transparentMpvSurface);
  }, [transparentMpvSurface]);

  // Debounce localStorage writes so rapid volume drags don't serialize JSON on every pixel
  const latestStateRef = useRef({ volume, muted, compressorEnabled, history });
  latestStateRef.current = { volume, muted, compressorEnabled, history };
  const isInitialPersistRef = useRef(true);

  useEffect(() => {
    if (isInitialPersistRef.current) {
      isInitialPersistRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      savePersistedState(latestStateRef.current);
    }, PERSIST_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [volume, muted, compressorEnabled, history]);

  useEffect(() => {
    const flush = () => savePersistedState(latestStateRef.current);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // Unlock/resume Web Audio synchronously on any user gesture so AudioContext never stays suspended
  useEffect(() => {
    const unlock = () => {
      if (!isMpvModeRef.current) {
        audioGraphRef.current?.unlock();
      }
    };
    window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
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
    setControlsVisible(true);
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = window.setTimeout(() => {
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

  // Granular media sync effects (avoid resetting mpv af filter or other properties on volume change)
  useEffect(() => {
    if (isMpvMode) {
      void mpvApi.setVolume(volume, muted);
    } else if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = muted;
    }
  }, [isMpvMode, volume, muted]);

  useEffect(() => {
    if (isMpvMode) {
      void mpvApi.setSpeed(speed);
    } else if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [isMpvMode, speed]);

  useEffect(() => {
    if (isMpvMode) {
      void mpvApi.setLoop(looping);
    } else if (videoRef.current) {
      videoRef.current.loop = looping;
    }
  }, [isMpvMode, looping]);

  useEffect(() => {
    if (isMpvMode) {
      void mpvApi.setCompressor(compressorEnabled);
    } else {
      audioGraphRef.current?.setEnabled(compressorEnabled);
    }
  }, [isMpvMode, compressorEnabled]);

  // Load new item into libmpv (desktop) or <video> + AudioWorklet (iOS/Web)
  useEffect(() => {
    if (!currentItem) return;

    if (isMpvMode && currentItem.path) {
      void mpvApi.load(currentItem.path, !currentItem.isAudio);
      return;
    }

    const el = videoRef.current;
    if (!el) return;

    audioGraphRef.current?.reset();
    el.src = currentItem.url;
    el.volume = latestStateRef.current.volume;
    el.muted = latestStateRef.current.muted;
    el.playbackRate = speed;
    el.loop = looping;
    el.load();

    void audioGraphRef.current?.attach(el).then(() => {
      audioGraphRef.current?.resume();
    });

    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        setIsPlaying(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentItem?.id, isMpvMode]);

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

      const useMpv = isMpvModeRef.current;
      const items: MediaItem[] = paths.map((p) => {
        const id = `path::${p}`;
        const existing = sessionFilesRef.current.get(id);
        if (existing) return existing;
        const item = createMediaItemFromPath(p, useMpv ? '' : resolveWebMediaUrl(p));
        sessionFilesRef.current.set(id, item);
        return item;
      });

      const first = items[0];
      setPlaylist(items);
      setCurrentIndex(0);
      setCurrentTime(0);
      setDuration(0);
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
    [bumpControlsActivity, showOsd],
  );

  const openFilePicker = useCallback(async () => {
    if (!isMpvModeRef.current) {
      audioGraphRef.current?.unlock();
    }
    if (isTauri()) {
      const paths = await openNativeMediaDialog();
      if (paths && paths.length > 0) {
        loadPaths(paths);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [loadPaths]);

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

    setPlaylist([]);
    setCurrentIndex(idle.currentIndex);
    setIsPlaying(idle.isPlaying);
    setCurrentTime(idle.currentTime);
    setDuration(idle.duration);
    setDrawerOpen(idle.drawerOpen);
    setFullscreen(idle.fullscreen);
    setOsdVisible(idle.osdVisible);
    setOsdText(idle.osdText);
    setContextMenu(null);
    setIsDragOver(false);
    setControlsVisible(true);
  }, []);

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
    setCurrentIndex(idx);
    setCurrentTime(0);
    setDuration(0);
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
      const unlistenReset = await listenResetPlayer(() => {
        resetPlayer();
      });
      if (disposed) {
        unlistenReset();
        return;
      }
      unlisteners.push(unlistenReset);

      const mpvOk = await detectMpvBackend();
      if (disposed) return;
      isMpvModeRef.current = mpvOk;
      setIsMpvMode(mpvOk);

      if (mpvOk) {
        const unlistenMpv = await listenMpvState((s) => {
          setCurrentTime(s.currentTime);
          setDuration(s.duration);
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
        });
        unlisteners.push(unlistenMpv);
      }

      const pending = await takePendingFiles();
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
    })();

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, [loadPaths, resetPlayer]);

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

      setPlaylist(items);
      setCurrentIndex(targetIdx);
      setCurrentTime(0);
      setDuration(0);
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
    [bumpControlsActivity, showOsd],
  );

  const selectPlaylistIndex = useCallback(
    (idx: number) => {
      const item = playlist[idx];
      if (!item) return;
      setCurrentIndex(idx);
      setCurrentTime(0);
      setDuration(0);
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
    [playlist, showOsd, bumpControlsActivity],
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
        setPlaylist([cached]);
        setCurrentIndex(0);
        setCurrentTime(0);
        setDuration(0);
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
    [playlist, selectPlaylistIndex, showOsd, bumpControlsActivity, openFilePicker, loadPaths],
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

  const clearHistorySelection = useCallback(() => {
    setSelectedHistoryIds(new Set());
  }, []);

  const removeHistoryItem = useCallback((id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
    setSelectedHistoryIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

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

  const handleStartConversion = useCallback(
    (items: ConvertSourceRef[], format: ConversionFormatId) => {
      if (
        conversionState &&
        (conversionState.status === 'loading' || conversionState.status === 'converting')
      ) {
        showOsd('Ya hay una conversión en curso');
        return;
      }

      const sources: ConversionSourceItem[] = items.map((item) => {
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
      });

      conversionCtrlRef.current = startConversionBatch(sources, format, (nextState) => {
        setConversionState(nextState);
        if (nextState.status === 'done') {
          showOsd(nextState.message || 'Conversión completada');
        } else if (nextState.status === 'error') {
          showOsd('Error en la conversión');
        }
      });
    },
    [conversionState, currentItem, showOsd],
  );

  const toggleFullscreen = useCallback(async () => {
    if (isTauri()) {
      const next = !fullscreen;
      const ok = await setNativeFullscreen(next);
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
  }, [fullscreen]);

  const handleAction = useCallback(
    (action: PlayerAction) => {
      bumpControlsActivity();
      const el = videoRef.current;

      if (!isMpvMode) {
        audioGraphRef.current?.unlock();
      }

      switch (action.type) {
        case 'TogglePlayPause': {
          if (!hasSource) {
            void openFilePicker();
            return;
          }
          if (isMpvMode) {
            const next = !isPlaying;
            void mpvApi.playPause(next);
            setIsPlaying(next);
            showOsd(next ? 'Reproduciendo' : 'Pausa');
            break;
          }
          if (!el) return;
          if (el.paused) {
            void el.play().then(() => {
              setIsPlaying(true);
              showOsd('Reproduciendo');
            });
          } else {
            el.pause();
            setIsPlaying(false);
            showOsd('Pausa');
          }
          break;
        }
        case 'SeekRelative': {
          if (!hasSource) return;
          if (isMpvMode) {
            const target = Math.max(0, Math.min(duration || Infinity, currentTime + action.delta));
            void mpvApi.seek(action.delta, true);
            setCurrentTime(target);
            const sign = action.delta >= 0 ? '+' : '';
            showOsd(`${sign}${Math.round(action.delta)}s  (${formatDuration(target)})`);
            break;
          }
          if (!el) return;
          const dur = Number.isFinite(el.duration) ? el.duration : duration;
          const target = Math.max(0, Math.min(dur || Infinity, el.currentTime + action.delta));
          el.currentTime = target;
          setCurrentTime(target);
          const sign = action.delta >= 0 ? '+' : '';
          showOsd(`${sign}${Math.round(action.delta)}s  (${formatDuration(target)})`);
          break;
        }
        case 'SeekPercent': {
          if (!hasSource) return;
          if (isMpvMode) {
            if (duration > 0) {
              const target = duration * (action.percent / 100);
              void mpvApi.seek(target, false);
              setCurrentTime(target);
              showOsd(`${action.percent}%  (${formatDuration(target)})`);
            }
            break;
          }
          if (!el) return;
          const dur = Number.isFinite(el.duration) ? el.duration : duration;
          if (dur > 0) {
            const target = dur * (action.percent / 100);
            el.currentTime = target;
            setCurrentTime(target);
            showOsd(`${action.percent}%  (${formatDuration(target)})`);
          }
          break;
        }
        case 'FrameStep': {
          if (!hasVideo) return;
          if (isMpvMode) {
            void mpvApi.frameStep(action.forward);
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
          const dur = Number.isFinite(el.duration) ? el.duration : duration;
          const target = Math.max(0, Math.min(dur || Infinity, el.currentTime + step));
          el.currentTime = target;
          setCurrentTime(target);
          showOsd(action.forward ? 'Cuadro +1' : 'Cuadro -1');
          break;
        }
        case 'AdjustVolume': {
          setVolume((prev) => {
            const next = Math.min(1, Math.max(0, prev + action.delta));
            if (muted && next > 0) setMuted(false);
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
            showOsd(next ? 'Compresor 0 dB: Activado' : 'Compresor 0 dB: Desactivado');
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
          if (isTauri() && fullscreen) {
            void setNativeFullscreen(false).then((ok) => {
              if (ok) setFullscreen(false);
            });
          } else if (document.fullscreenElement) {
            void document.exitFullscreen();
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
          if (playlist.length <= 1) {
            showOsd('Fin de la carpeta');
            return;
          }
          const nextIdx = (currentIndex + 1) % playlist.length;
          selectPlaylistIndex(nextIdx);
          break;
        }
        case 'PrevTrack': {
          if (playlist.length <= 1) {
            showOsd('Inicio de la carpeta');
            return;
          }
          const prevIdx = currentIndex === 0 ? playlist.length - 1 : currentIndex - 1;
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
      currentIndex,
      currentTime,
      duration,
      fullscreen,
      hasSource,
      hasVideo,
      isMpvMode,
      isPlaying,
      muted,
      openFilePicker,
      playlist.length,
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
      if (isMpvMode) {
        if (duration > 0) {
          const t = duration * ratio;
          void mpvApi.seek(t, false);
          setCurrentTime(t);
        }
        return;
      }
      const el = videoRef.current;
      if (!el) return;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
      if (dur > 0) {
        const t = dur * ratio;
        el.currentTime = t;
        setCurrentTime(t);
      }
    },
    [duration, isMpvMode],
  );

  const volumeAtClientX = useCallback(
    (clientX: number) => {
      const rect = volBarRef.current?.getBoundingClientRect();
      if (!rect) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
      setVolume(ratio);
      if (muted && ratio > 0) setMuted(false);
      showOsd(`Volumen ${Math.round(ratio * 100)}%`);
    },
    [muted, showOsd],
  );

  // Left-edge drawer hover tracking
  const handleStageMouseMove = (e: TargetedMouseEvent<HTMLDivElement>) => {
    bumpControlsActivity();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    if (x <= LEFT_TRIGGER_PX && x >= 0) {
      if (drawerLeaveTimerRef.current !== null) {
        window.clearTimeout(drawerLeaveTimerRef.current);
        drawerLeaveTimerRef.current = null;
      }
      setDrawerOpen(true);
    }
  };

  const handleDrawerEnter = () => {
    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
      drawerLeaveTimerRef.current = null;
    }
  };

  const handleDrawerLeave = () => {
    if (drawerLeaveTimerRef.current !== null) {
      window.clearTimeout(drawerLeaveTimerRef.current);
    }
    drawerLeaveTimerRef.current = window.setTimeout(() => {
      setDrawerOpen(false);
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
    if (!isMpvModeRef.current) {
      audioGraphRef.current?.unlock();
    }

    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      loadFiles(e.dataTransfer.files);
    }
  };

  const handleStagePrimaryClick = () => {
    if (drawerOpen) {
      setDrawerOpen(false);
    } else {
      handleAction({ type: 'TogglePlayPause' });
    }
  };

  const showControls =
    !hasSource ||
    !hasVideo ||
    !isPlaying ||
    draggingSeek ||
    draggingVolume ||
    drawerOpen ||
    Boolean(contextMenu) ||
    controlsVisible;

  const hideCursor =
    hasVideo && isPlaying && !showControls && !drawerOpen && !contextMenu;
  const volPct = muted ? 0 : Math.min(100, Math.max(0, volume * 100));
  const selectedCount = history.filter((h) => selectedHistoryIds.has(h.id)).length;

  return (
    <div
      ref={containerRef}
      onMouseMove={handleStageMouseMove}
      onWheel={handleStageWheel}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenuAt(e.clientX, e.clientY, hasSource ? 'player' : 'stage-empty');
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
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
      {/* Hidden native file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.wmv,.flv,.m4v,.flac,.opus,.alac,.m4a"
        className="hidden"
        onChange={(e) => {
          if (!isMpvModeRef.current) {
            audioGraphRef.current?.unlock();
          }
          const files = e.currentTarget.files;
          if (files && files.length > 0) {
            loadFiles(files);
            e.currentTarget.value = '';
          }
        }}
      />

      {/* Native libmpv transparent hit-surface (desktop) or HTML5/AVPlayer <video> (iOS/Web) */}
      {isMpvMode ? (
        hasVideo && (
          <div
            onClick={handleStagePrimaryClick}
            onDblClick={() => {
              if (!drawerOpen) {
                handleAction({ type: 'ToggleFullscreen' });
              }
            }}
            className="size-full bg-transparent"
          />
        )
      ) : (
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
            const el = e.currentTarget;
            setDuration(Number.isFinite(el.duration) ? el.duration : 0);
          }}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            if (!looping && playlist.length > 1) {
              const nextIdx = (currentIndex + 1) % playlist.length;
              selectPlaylistIndex(nextIdx);
            }
          }}
          onError={() => {
            if (currentItem) {
              showOsd('Error de reproducción');
            }
          }}
          className={`size-full object-contain bg-canvas ${
            hasVideo ? 'block' : 'hidden'
          }`}
        />
      )}

      {/* Empty State */}
      {!hasSource && (
        <button
          type="button"
          onClick={() => void openFilePicker()}
          aria-label="Abrir archivo de video o audio"
          className="mb-17.5 w-125 max-w-dropzone-max rounded-panel bg-panel border border-border-subtle px-6 py-7 text-center shadow-2xl cursor-pointer transition-colors hover:border-sky-400/60"
        >
          <div className="relative mx-auto -mt-3 mb-1 w-64 flex items-center justify-center">
            <img
              src={veloxLogo}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-auto object-contain blur-md opacity-80 saturate-150 scale-105"
            />
            <img
              src={veloxLogo}
              alt="Velox Player"
              draggable={false}
              className="relative w-full h-auto object-contain"
            />
          </div>
          <h1 className="sr-only">Velox Player</h1>
          <p className="text-caption font-semibold text-ink-soft">
            Arrastra un video o audio aquí, o presiona O para abrir
          </p>
          <p className="mt-2.5 text-micro text-sky-400/90">
            Space Pausa &nbsp;·&nbsp; Flechas ±5s (Ctrl ±10s · Ctrl+Shift ±60s) &nbsp;·&nbsp; Borde izq: Historial
          </p>
        </button>
      )}

      {/* Audio Stage */}
      {hasSource && !hasVideo && currentItem && (
        <AudioVisualizer
          isPlaying={isPlaying}
          title={currentItem.title}
          subtitle={
            playlist.length > 0 ? `Pista ${currentIndex + 1}/${playlist.length}` : 'Audio'
          }
          audioGraph={audioGraphRef.current}
          onClick={handleStagePrimaryClick}
        />
      )}

      {/* Drag & drop visual highlight */}
      {isDragOver && (
        <div className="pointer-events-none fixed inset-3 rounded-2xl border-2 border-dashed border-sky-400/80 bg-sky-400/5 z-40" />
      )}

      {/* Left-Edge Hint Bar */}
      {!drawerOpen && (showControls || !hasSource || !hasVideo) && (
        <div
          onMouseEnter={() => {
            handleDrawerEnter();
            setDrawerOpen(true);
          }}
          className="fixed left-edge-offset top-1/2 -translate-y-edge-center-offset w-1 h-14 rounded-xs bg-sky-400/45 hover:bg-sky-400/90 transition-colors cursor-pointer z-20"
        />
      )}

      {/* Left-Edge Recent Files History Drawer */}
      {drawerOpen && (
        <HistoryDrawer
          history={history}
          currentItemId={currentItem?.id ?? null}
          selectedIds={selectedHistoryIds}
          onSelectEntry={openHistoryEntry}
          onToggleSelected={toggleSelectHistoryItem}
          onToggleSelectAll={toggleSelectAllHistory}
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
        <ContextMenu
          menu={contextMenu}
          isPlaying={isPlaying}
          selectedCount={selectedCount}
          onClose={() => setContextMenu(null)}
          onTogglePlayPause={() => handleAction({ type: 'TogglePlayPause' })}
          onOpenFile={() => void openFilePicker()}
          onPlayHistoryItem={(id) => {
            const entry = history.find((h) => h.id === id);
            if (entry) openHistoryEntry(entry);
          }}
          onToggleSelectHistoryItem={toggleSelectHistoryItem}
          onRemoveHistoryItem={removeHistoryItem}
          onClearSelection={clearHistorySelection}
          onConvert={handleStartConversion}
        />
      )}

      {/* FFmpeg Conversion Progress Panel */}
      {conversionState && (
        <ConversionPanel
          state={conversionState}
          onCancel={() => conversionCtrlRef.current?.cancel()}
          onDismiss={() => setConversionState(null)}
        />
      )}

      {/* OSD Top Pill (solid translucent surface without GPU backdrop blur) */}
      {osdText && (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed top-5.5 left-1/2 -translate-x-1/2 w-60 h-8 rounded-lg bg-surface/95 border border-sky-400/75 flex items-center justify-center px-3 text-caption font-semibold text-ink-osd shadow-lg transition-opacity duration-200 z-40 ${
            osdVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="truncate">{osdText}</span>
        </div>
      )}

      {/* Floating Control Bar (solid translucent surface without GPU backdrop blur over video) */}
      <div
        onMouseEnter={bumpControlsActivity}
        onMouseMove={bumpControlsActivity}
        className={`fixed bottom-4 left-4.5 right-4.5 h-18.5 rounded-xl bg-surface/95 border border-border-bar/85 shadow-2xl px-4 transition-opacity duration-200 z-30 flex flex-col justify-between py-2.5 ${
          showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <SeekBar
          currentTime={currentTime}
          duration={duration}
          dragging={draggingSeek}
          onDragChange={setDraggingSeek}
          onSeekRatio={handleSeekRatio}
        />

        {/* Transport & Tool Buttons Row */}
        <div className="flex items-center justify-between gap-2 h-8.5">
          {/* Left Cluster */}
          <div className="flex items-center gap-1 min-w-0">
            <ControlButton
              active={drawerOpen}
              tooltip="Historial (H)"
              onClick={() => handleAction({ type: 'ToggleHistory' })}
            >
              <HistoryIcon />
            </ControlButton>

            <ControlButton
              tooltip="Anterior (P)"
              onClick={() => handleAction({ type: 'PrevTrack' })}
            >
              <PrevIcon />
            </ControlButton>

            <ControlButton
              active
              wide
              tooltip={isPlaying ? 'Pausar (Space)' : 'Reproducir (Space)'}
              onClick={() => handleAction({ type: 'TogglePlayPause' })}
            >
              {isPlaying ? <PauseIcon /> : <PlayIcon />}
            </ControlButton>

            <ControlButton
              tooltip="Siguiente (N)"
              onClick={() => handleAction({ type: 'NextTrack' })}
            >
              <NextIcon />
            </ControlButton>

            <span className="ml-2 font-mono text-caption text-ink-time whitespace-nowrap tabular-nums">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </span>
          </div>

          {/* Right Cluster */}
          <div className="flex items-center gap-1 shrink-0">
            <ControlButton
              active={muted}
              tooltip={muted ? 'Activar sonido (M)' : 'Silenciar (M)'}
              onClick={() => handleAction({ type: 'ToggleMute' })}
            >
              <SpeakerIcon muted={muted} volume={volume} />
            </ControlButton>

            {/* Volume Slider */}
            <div
              ref={volBarRef}
              role="slider"
              tabIndex={0}
              aria-label="Volumen"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(volPct)}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDraggingVolume(true);
                volumeAtClientX(e.clientX);
              }}
              onPointerMove={(e) => {
                if (draggingVolume) {
                  volumeAtClientX(e.clientX);
                }
              }}
              onPointerUp={(e) => {
                if (draggingVolume) {
                  setDraggingVolume(false);
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
              onPointerLeave={() => setDraggingVolume(false)}
              className="w-19 h-8.5 mx-1.5 items-center cursor-pointer hidden sm:flex"
            >
              <div className="relative w-full h-1 rounded-xs bg-track/90">
                <div
                  className="h-full rounded-xs bg-ink-control"
                  style={{ width: `${volPct}%` }}
                />
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-vol-thumb rounded-full bg-ink-control"
                  style={{ left: `${volPct}%` }}
                />
              </div>
            </div>

            <ControlButton
              active={compressorEnabled}
              tooltip={
                compressorEnabled
                  ? 'Compresor 0 dB: Activo (C)'
                  : 'Compresor 0 dB: Inactivo (C)'
              }
              onClick={() => handleAction({ type: 'ToggleCompressor' })}
            >
              <CompressorIcon />
            </ControlButton>

            <button
              type="button"
              onClick={cycleSpeed}
              aria-label={`Velocidad ${formatSpeed(speed)}`}
              title="Velocidad ([ / ])"
              className={`group relative h-8.5 min-w-11.5 px-2 rounded-lg text-caption font-semibold transition-colors flex items-center justify-center ${
                Math.abs(speed - 1.0) > 0.01
                  ? 'bg-sky-400/18 hover:bg-sky-400/28 text-sky-400'
                  : 'hover:bg-white/10 text-ink-btn hover:text-white'
              }`}
            >
              {formatSpeed(speed)}
              <TooltipLabel text="Velocidad ([ / ])" />
            </button>

            <ControlButton
              active={looping}
              tooltip="Repetir (R)"
              onClick={() => handleAction({ type: 'ToggleLoop' })}
            >
              <LoopIcon />
            </ControlButton>

            <ControlButton
              tooltip="Abrir archivo (O)"
              onClick={() => handleAction({ type: 'OpenFile' })}
            >
              <FolderOpenIcon />
            </ControlButton>

            <ControlButton
              active={fullscreen}
              tooltip={fullscreen ? 'Salir de pantalla completa (F)' : 'Pantalla completa (F)'}
              onClick={() => handleAction({ type: 'ToggleFullscreen' })}
            >
              {fullscreen ? <ExitFullscreenIcon /> : <FullscreenIcon />}
            </ControlButton>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ControlButtonProps {
  active?: boolean;
  wide?: boolean;
  tooltip: string;
  onClick: () => void;
  children: ComponentChildren;
}

function ControlButton({
  active = false,
  wide = false,
  tooltip,
  onClick,
  children,
}: ControlButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={tooltip}
      className={`group relative h-8.5 ${
        wide ? 'w-9' : 'w-8'
      } rounded-lg flex items-center justify-center transition-colors ${
        active
          ? 'bg-sky-400/18 hover:bg-sky-400/28 text-sky-400'
          : 'hover:bg-white/10 text-ink-btn hover:text-white'
      }`}
    >
      {children}
      <TooltipLabel text={tooltip} />
    </button>
  );
}

function TooltipLabel({ text }: { text: string }) {
  return (
    <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute -top-8.5 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-md bg-surface/95 border border-border-strong/90 text-micro font-normal text-ink-primary whitespace-nowrap shadow z-50">
      {text}
    </span>
  );
}

export default App;
