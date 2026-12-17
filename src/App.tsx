import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VeloxAudioGraph } from './audioCompressor';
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
import { isTauri } from '@tauri-apps/api/core';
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
  const seekBarRef = useRef<HTMLDivElement | null>(null);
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
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const drawerLeaveTimerRef = useRef<number | null>(null);

  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const hideControlsTimerRef = useRef<number | null>(null);
  const [draggingSeek, setDraggingSeek] = useState<boolean>(false);
  const [draggingVolume, setDraggingVolume] = useState<boolean>(false);
  const [hoverSeekRatio, setHoverSeekRatio] = useState<number | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const [osdText, setOsdText] = useState<string | null>(null);
  const [osdVisible, setOsdVisible] = useState<boolean>(false);
  const osdTimerRef = useRef<number | null>(null);

  const [eqBands, setEqBands] = useState<number[]>(() => new Array(9).fill(0.22));
  const [isMpvMode, setIsMpvMode] = useState<boolean>(false);

  const currentItem = playlist[currentIndex] ?? null;
  const hasSource = currentItem !== null;
  const hasVideo = currentItem !== null && !currentItem.isAudio;
  const transparentMpvSurface = shouldUseTransparentWebview(isMpvMode, hasVideo);

  // Toggle transparent webview only when libmpv actively renders video behind it
  useEffect(() => {
    document.documentElement.classList.toggle('velox-mpv-video', transparentMpvSurface);
  }, [transparentMpvSurface]);

  // Persist audio preferences and history
  useEffect(() => {
    savePersistedState({
      volume,
      muted,
      compressorEnabled,
      history,
    });
  }, [volume, muted, compressorEnabled, history]);

  // Revoke object URLs on unmount
  useEffect(() => {
    const map = sessionFilesRef.current;
    return () => {
      for (const item of map.values()) {
        URL.revokeObjectURL(item.url);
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

  // Keep browser document title synced like Windows titlebar
  useEffect(() => {
    if (!currentItem) {
      document.title = 'Velox Player';
      return;
    }
    const pos = playlist.length > 0 ? `[${currentIndex + 1}/${playlist.length}] ` : '';
    document.title = `${currentItem.title} ${pos}— Velox Player`;
  }, [currentItem, currentIndex, playlist.length]);

  // Sync media attributes whenever track/settings change
  useEffect(() => {
    if (isMpvMode) {
      void mpvApi.setVolume(volume, muted);
      void mpvApi.setSpeed(speed);
      void mpvApi.setLoop(looping);
      void mpvApi.setCompressor(compressorEnabled);
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    el.volume = volume;
    el.muted = muted;
    el.playbackRate = speed;
    el.loop = looping;
  }, [isMpvMode, volume, muted, speed, looping, compressorEnabled]);

  // Load new item into libmpv (desktop) or <video> + AudioWorklet (iOS/Web)
  useEffect(() => {
    if (!currentItem) return;

    if (isMpvMode && currentItem.path) {
      void mpvApi.setVolume(volume, muted);
      void mpvApi.setSpeed(speed);
      void mpvApi.setLoop(looping);
      void mpvApi.setCompressor(compressorEnabled);
      void mpvApi.load(currentItem.path, !currentItem.isAudio);
      return;
    }

    const el = videoRef.current;
    if (!el) return;

    audioGraphRef.current?.reset();
    el.src = currentItem.url;
    el.volume = volume;
    el.muted = muted;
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

  // Audio stage live equalizer bar animation
  useEffect(() => {
    if (!currentItem || !currentItem.isAudio) return;
    let rafId = 0;

    const tick = () => {
      if (isPlaying) {
        const bands = audioGraphRef.current?.getFrequencyBands(9) ?? [];
        const hasSignal = bands.some((b) => b > 0.02);
        const now = performance.now() * 0.001;
        setEqBands(
          Array.from({ length: 9 }, (_, i) => {
            if (hasSignal) {
              return Math.max(0.2, Math.min(1, 0.2 + bands[i] * 0.85));
            }
            const phase = now * 7.5 + i * 0.85;
            return 0.35 + 0.65 * (Math.sin(phase) * 0.5 + 0.5);
          }),
        );
      } else {
        setEqBands(new Array(9).fill(0.22));
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [currentItem, isPlaying]);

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
          audioGraphRef.current?.resume();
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
            if (isMpvMode) {
              void mpvApi.setCompressor(next);
            } else {
              audioGraphRef.current?.setEnabled(next);
            }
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

  // Seek bar scrubbing
  const seekAtClientX = useCallback(
    (clientX: number) => {
      const rect = seekBarRef.current?.getBoundingClientRect();
      if (!rect) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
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

  // Volume bar scrubbing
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
  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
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

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-velox-drawer="true"]')) {
      return;
    }
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    handleAction({ type: 'AdjustVolume', delta });
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      loadFiles(e.dataTransfer.files);
    }
  };

  const showControls =
    !hasSource ||
    !hasVideo ||
    !isPlaying ||
    draggingSeek ||
    draggingVolume ||
    drawerOpen ||
    controlsVisible;

  const hideCursor = hasVideo && isPlaying && !showControls && !drawerOpen;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const volPct = muted ? 0 : Math.min(100, Math.max(0, volume * 100));

  return (
    <div
      ref={containerRef}
      onMouseMove={handleStageMouseMove}
      onWheel={handleStageWheel}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragOver(false);
      }}
      onDrop={handleDrop}
      className={`relative w-screen h-screen ${
        transparentMpvSurface ? 'bg-transparent' : 'bg-[#0b0f17]'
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
          if (e.target.files && e.target.files.length > 0) {
            loadFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Native libmpv transparent hit-surface (desktop) or HTML5/AVPlayer <video> (iOS/Web) */}
      {isMpvMode ? (
        hasVideo && (
          <div
            onClick={() => {
              if (drawerOpen) {
                setDrawerOpen(false);
              } else {
                handleAction({ type: 'TogglePlayPause' });
              }
            }}
            onDoubleClick={() => {
              if (!drawerOpen) {
                handleAction({ type: 'ToggleFullscreen' });
              }
            }}
            className="w-full h-full bg-transparent"
          />
        )
      ) : (
        <video
          ref={videoRef}
          playsInline
          onClick={() => {
            if (drawerOpen) {
              setDrawerOpen(false);
            } else {
              handleAction({ type: 'TogglePlayPause' });
            }
          }}
          onDoubleClick={() => {
            if (!drawerOpen) {
              handleAction({ type: 'ToggleFullscreen' });
            }
          }}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            setDuration(Number.isFinite(el.duration) ? el.duration : 0);
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            setCurrentTime(el.currentTime);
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
          className={`w-full h-full object-contain bg-[#0b0f17] ${
            hasVideo ? 'block' : 'hidden'
          }`}
        />
      )}

      {/* Empty State */}
      {!hasSource && (
        <div
          onClick={() => void openFilePicker()}
          className="mb-[70px] w-[500px] max-w-[90vw] rounded-[14px] bg-[#141c2b] border border-[#2e3d57] px-6 py-8 text-center shadow-2xl cursor-pointer transition-colors hover:border-sky-400/60"
        >
          <h1 className="text-[20px] font-semibold tracking-tight text-[#f2f7ff]">
            Velox Player
          </h1>
          <p className="mt-2.5 text-[12.5px] font-semibold text-[#9eb0c9]">
            Arrastra un video o audio aquí, o presiona O para abrir
          </p>
          <p className="mt-3 text-[11.5px] text-sky-400/90">
            Space Pausa &nbsp;·&nbsp; Flechas ±5s (Ctrl ±10s · Ctrl+Shift ±60s) &nbsp;·&nbsp; Borde izq: Historial
          </p>
        </div>
      )}

      {/* Audio Stage */}
      {hasSource && !hasVideo && currentItem && (
        <div
          onClick={() => {
            if (drawerOpen) {
              setDrawerOpen(false);
            } else {
              handleAction({ type: 'TogglePlayPause' });
            }
          }}
          className="mb-[90px] flex flex-col items-center justify-center px-8 text-center cursor-pointer"
        >
          <div className="w-[108px] h-[108px] rounded-full bg-[#1c263b] border-[1.5px] border-sky-400/85 flex items-center justify-center gap-[5px] shadow-[0_0_40px_rgba(56,189,248,0.12)]">
            {eqBands.map((amp, i) => (
              <div
                key={i}
                className="w-[4px] rounded-[2px] bg-sky-400 transition-[height] duration-75"
                style={{ height: `${8 + 30 * amp}px` }}
              />
            ))}
          </div>
          <h2 className="mt-6 max-w-[80vw] truncate text-[20px] font-semibold text-[#f5f7fc]">
            {currentItem.title}
          </h2>
          <p className="mt-1.5 text-[12.5px] font-semibold text-[#94a6bf]">
            {playlist.length > 0 ? `Pista ${currentIndex + 1}/${playlist.length}` : 'Audio'}
          </p>
        </div>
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
          className="fixed left-[3px] top-1/2 -translate-y-[calc(50%+37px)] w-[4px] h-[56px] rounded-[2px] bg-sky-400/45 hover:bg-sky-400/90 transition-colors cursor-pointer z-20"
        />
      )}

      {/* Left-Edge Recent Files History Drawer */}
      {drawerOpen && (
        <aside
          data-velox-drawer="true"
          onMouseEnter={handleDrawerEnter}
          onMouseLeave={handleDrawerLeave}
          className="fixed left-[14px] top-[14px] bottom-[102px] w-[310px] max-w-[calc(100vw-28px)] rounded-[12px] bg-[#0d1421]/93 backdrop-blur-md border border-[#384761]/90 shadow-2xl flex flex-col z-30"
        >
          <div className="flex items-center justify-between px-[14px] pt-[12px] pb-[10px] border-b border-[#2e3d57]/70">
            <span className="text-[13px] font-semibold text-[#f2f7ff]">
              Historial reciente
            </span>
            <span className="text-[11.5px] text-[#8fa3c2]">
              {history.length} archivos
            </span>
          </div>

          <div className="flex-1 overflow-y-auto velox-scroll px-[10px] py-[6px] space-y-1">
            {history.length === 0 ? (
              <div className="pt-8 text-center text-[12.5px] font-semibold text-[#8fa3c2]">
                Aún no has reproducido archivos
              </div>
            ) : (
              history.map((entry) => {
                const isCurrent = currentItem?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => openHistoryEntry(entry)}
                    className={`w-full text-left rounded-[8px] px-[10px] py-[5px] transition-colors ${
                      isCurrent
                        ? 'bg-sky-400/18 text-sky-400'
                        : 'hover:bg-white/8 text-[#ebf2fc]'
                    }`}
                  >
                    <div className="truncate text-[13px] font-semibold leading-[19px]">
                      {entry.title}
                    </div>
                    <div className="truncate text-[11px] text-[#8c9ebd] leading-[16px]">
                      {entry.subtitle}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}

      {/* OSD Top Pill */}
      {osdText && (
        <div
          className={`pointer-events-none fixed top-[22px] left-1/2 -translate-x-1/2 w-[240px] h-[32px] rounded-[8px] bg-[#0f1724]/90 backdrop-blur-md border border-sky-400/75 flex items-center justify-center px-3 text-[12.5px] font-semibold text-[#f5faff] shadow-lg transition-opacity duration-200 z-40 ${
            osdVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="truncate">{osdText}</span>
        </div>
      )}

      {/* Floating Glass Control Bar */}
      <div
        onMouseEnter={bumpControlsActivity}
        onMouseMove={bumpControlsActivity}
        className={`fixed bottom-[16px] left-[18px] right-[18px] h-[74px] rounded-[12px] bg-[#0f1724]/90 backdrop-blur-md border border-[#33425c]/85 shadow-2xl px-[16px] transition-opacity duration-200 z-30 flex flex-col justify-between py-[10px] ${
          showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Seek Bar */}
        <div
          ref={seekBarRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDraggingSeek(true);
            seekAtClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
            setHoverSeekRatio(ratio);
            if (draggingSeek) {
              seekAtClientX(e.clientX);
            }
          }}
          onPointerUp={(e) => {
            if (draggingSeek) {
              setDraggingSeek(false);
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerLeave={() => {
            setHoverSeekRatio(null);
            setDraggingSeek(false);
          }}
          className="relative h-[16px] flex items-center cursor-pointer group"
        >
          {/* Hover Timestamp Preview */}
          {hoverSeekRatio !== null && duration > 0 && (
            <div
              className="pointer-events-none absolute -top-[30px] -translate-x-1/2 px-2 py-0.5 rounded-[6px] bg-[#0f1724]/95 border border-[#384761]/90 text-[11.5px] font-semibold text-[#f2f7ff] whitespace-nowrap shadow"
              style={{ left: `${hoverSeekRatio * 100}%` }}
            >
              {formatDuration(duration * hoverSeekRatio)}
            </div>
          )}

          <div className="relative w-full h-[4px] rounded-[2px] bg-[#38455c]/90">
            <div
              className="h-full rounded-[2px] bg-sky-400"
              style={{ width: `${progressPct}%` }}
            />
            <div
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[11px] h-[11px] rounded-full bg-sky-400 shadow transition-transform group-hover:scale-110"
              style={{ left: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Transport & Tool Buttons Row */}
        <div className="flex items-center justify-between gap-2 h-[34px]">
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

            <span className="ml-2 font-mono text-[12.5px] text-[#dbe6f5] whitespace-nowrap tabular-nums">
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
              className="w-[76px] h-[34px] mx-1.5 flex items-center cursor-pointer hidden sm:flex"
            >
              <div className="relative w-full h-[4px] rounded-[2px] bg-[#38455c]/90">
                <div
                  className="h-full rounded-[2px] bg-[#e6f0fc]"
                  style={{ width: `${volPct}%` }}
                />
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[9px] h-[9px] rounded-full bg-[#e6f0fc]"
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
              title="Velocidad ([ / ])"
              className={`group relative h-[34px] min-w-[46px] px-2 rounded-[8px] text-[12.5px] font-semibold transition-colors flex items-center justify-center ${
                Math.abs(speed - 1.0) > 0.01
                  ? 'bg-sky-400/18 hover:bg-sky-400/28 text-sky-400'
                  : 'hover:bg-white/10 text-[#d6e3f2] hover:text-white'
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
  children: React.ReactNode;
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
      className={`group relative h-[34px] ${
        wide ? 'w-[36px]' : 'w-[32px]'
      } rounded-[8px] flex items-center justify-center transition-colors ${
        active
          ? 'bg-sky-400/18 hover:bg-sky-400/28 text-sky-400'
          : 'hover:bg-white/10 text-[#d6e3f2] hover:text-white'
      }`}
    >
      {children}
      <TooltipLabel text={tooltip} />
    </button>
  );
}

function TooltipLabel({ text }: { text: string }) {
  return (
    <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute -top-[34px] left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-[6px] bg-[#0f1724]/95 border border-[#384761]/90 text-[11.5px] font-normal text-[#f2f7ff] whitespace-nowrap shadow z-50">
      {text}
    </span>
  );
}

export default App;
