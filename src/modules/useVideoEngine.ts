import { effect, type ReadonlySignal } from '@preact/signals';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import type { VideoEngineInstallState } from '../components/player/VideoEnginePrompt';
import { __ } from '../localization';
import {
  detectMpvBackend,
  listenMpvDownloadProgress,
  listenMpvError,
  listenMpvState,
  mpvApi,
} from '../mediaEngine';
import type { PlaybackClock } from '../playbackClock';
import {
  formatErrorDetail,
  isFatalMpvInitError,
  isVideoEngineInstallBusy,
  shouldRevealMpvSurface,
  shouldShutdownMpv,
} from '../playerState';
import type { MediaItem } from '../playlist';

const IDLE_INSTALL_STATE: VideoEngineInstallState = {
  status: 'idle',
  downloadedBytes: 0,
  totalBytes: 0,
  progress: 0,
  message: null,
};

export interface UseVideoEngineParams {
  isDesktop: boolean;
  playbackClockRef: RefObject<PlaybackClock | null>;
  currentItem: MediaItem | null;
  active: boolean;
  volume: ReadonlySignal<number>;
  muted: ReadonlySignal<boolean>;
  speed: ReadonlySignal<number>;
  looping: ReadonlySignal<boolean>;
  compressorEnabled: ReadonlySignal<boolean>;
  onPlayingChange: (playing: boolean) => void;
  onEndReached: () => void;
  onShowOsd: (text: string) => void;
  onReportError: (title: string, err: unknown) => void;
}

/**
 * Independent Desktop Video Engine (4K60 native libmpv: gpu-next + d3d11va).
 * Loaded strictly on demand; never falls back to HTML <video> on Windows desktop.
 */
export function useVideoEngine({
  isDesktop,
  playbackClockRef,
  currentItem,
  active,
  volume,
  muted,
  speed,
  looping,
  compressorEnabled,
  onPlayingChange,
  onEndReached,
  onShowOsd,
  onReportError,
}: UseVideoEngineParams) {
  const [mpvAvailable, setMpvAvailable] = useState<boolean>(false);
  const [surfaceReady, setSurfaceReady] = useState<boolean>(false);
  const [installState, setInstallState] = useState<VideoEngineInstallState>(IDLE_INSTALL_STATE);
  const isBusyInstalling = isVideoEngineInstallBusy(installState.status);

  const mpvAvailableRef = useRef<boolean>(false);
  mpvAvailableRef.current = mpvAvailable;
  const activeRef = useRef<boolean>(active);
  activeRef.current = active;
  const surfaceReadyRef = useRef<boolean>(false);
  surfaceReadyRef.current = surfaceReady;
  const sessionActiveRef = useRef<boolean>(false);
  const awaitingInitRef = useRef<boolean>(false);
  const loadResolvedRef = useRef<boolean>(false);
  const lastVoConfiguredRef = useRef<boolean>(false);
  const initFinishTimerRef = useRef<number | null>(null);
  const listenerUnlistenRef = useRef<(() => void) | null>(null);
  const errorUnlistenRef = useRef<(() => void) | null>(null);
  const listenerPromiseRef = useRef<Promise<void> | null>(null);
  const latestRef = useRef({
    onPlayingChange,
    onEndReached,
    onShowOsd,
    onReportError,
  });
  latestRef.current = {
    onPlayingChange,
    onEndReached,
    onShowOsd,
    onReportError,
  };

  const clearInitTimer = useCallback(() => {
    if (initFinishTimerRef.current !== null) {
      window.clearTimeout(initFinishTimerRef.current);
      initFinishTimerRef.current = null;
    }
  }, []);

  const resetSurfaceReady = useCallback(() => {
    loadResolvedRef.current = false;
    lastVoConfiguredRef.current = false;
    if (surfaceReadyRef.current) {
      surfaceReadyRef.current = false;
      setSurfaceReady(false);
    }
  }, []);

  const markSurfaceReadyIfAllowed = useCallback(() => {
    if (
      !surfaceReadyRef.current &&
      shouldRevealMpvSurface(activeRef.current, loadResolvedRef.current, lastVoConfiguredRef.current)
    ) {
      surfaceReadyRef.current = true;
      setSurfaceReady(true);
    }
  }, []);

  const completePendingInit = useCallback(() => {
    if (!awaitingInitRef.current) return;
    clearInitTimer();
    awaitingInitRef.current = false;
    setInstallState(IDLE_INSTALL_STATE);
    latestRef.current.onShowOsd(__('4K60 video engine ready'));
  }, [clearInitTimer]);

  // Detect whether libmpv-2.dll exists on disk (without loading it into memory)
  useEffect(() => {
    if (!isDesktop) return;
    let disposed = false;
    void detectMpvBackend((err) => onReportError(__('Error detecting libmpv'), err)).then((ok) => {
      if (disposed) return;
      mpvAvailableRef.current = ok;
      setMpvAvailable(ok);
    });
    return () => {
      disposed = true;
    };
  }, [isDesktop, onReportError]);

  // Listen to on-demand libmpv download progress events
  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void listenMpvDownloadProgress((payload) => {
      if (payload.status === 'done') {
        setInstallState({
          status: 'initializing',
          downloadedBytes: payload.downloadedBytes,
          totalBytes: payload.totalBytes,
          progress: Math.max(0.93, payload.progress),
          message: __('Loading 4K60 video engine (gpu-next + d3d11va)…'),
        });
        return;
      }
      setInstallState({
        status: payload.status,
        downloadedBytes: payload.downloadedBytes,
        totalBytes: payload.totalBytes,
        progress: payload.progress,
        message: payload.message ?? null,
      });
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [isDesktop]);

  // Cleanup event listeners and init timers on unmount
  useEffect(() => {
    return () => {
      clearInitTimer();
      awaitingInitRef.current = false;
      loadResolvedRef.current = false;
      if (listenerUnlistenRef.current) {
        listenerUnlistenRef.current();
        listenerUnlistenRef.current = null;
      }
      if (errorUnlistenRef.current) {
        errorUnlistenRef.current();
        errorUnlistenRef.current = null;
      }
    };
  }, [clearInitTimer]);

  const ensureListeners = useCallback(async () => {
    if (listenerUnlistenRef.current && errorUnlistenRef.current) return;
    if (listenerPromiseRef.current) return listenerPromiseRef.current;

    listenerPromiseRef.current = (async () => {
      const unlistenState =
        listenerUnlistenRef.current ??
        (await listenMpvState((s) => {
          if (!activeRef.current) return;
          playbackClockRef.current?.set(s.currentTime, s.duration);
          latestRef.current.onPlayingChange(s.isPlaying);
          if (typeof s.voConfigured === 'boolean') {
            lastVoConfiguredRef.current = s.voConfigured;
            markSurfaceReadyIfAllowed();
          }
          if (awaitingInitRef.current && loadResolvedRef.current) {
            completePendingInit();
          }
          if (s.eofReached) {
            latestRef.current.onPlayingChange(false);
            latestRef.current.onEndReached();
          }
        }));
      listenerUnlistenRef.current = unlistenState;

      if (!errorUnlistenRef.current) {
        errorUnlistenRef.current = await listenMpvError((payload) => {
          if (!activeRef.current) return;
          if (awaitingInitRef.current) {
            clearInitTimer();
            awaitingInitRef.current = false;
            loadResolvedRef.current = false;
            setInstallState(IDLE_INSTALL_STATE);
          }
          if (payload.source === 'window') {
            latestRef.current.onReportError(__('Window transparency error'), payload.message);
            return;
          }
          latestRef.current.onPlayingChange(false);
          latestRef.current.onReportError(__('libmpv engine error'), payload.message);
        });
      }
    })().finally(() => {
      listenerPromiseRef.current = null;
    });

    return listenerPromiseRef.current;
  }, [clearInitTimer, completePendingInit, markSurfaceReadyIfAllowed, playbackClockRef]);

  // Granular property sync while native video is active (via signal effects: zero App re-render)
  useEffect(() => {
    if (!active) return;
    return effect(() => {
      const nextVol = volume.value;
      const nextMuted = muted.value;
      if (!sessionActiveRef.current) return;
      void mpvApi
        .setVolume(nextVol, nextMuted)
        .catch((err) => onReportError(__('Could not adjust volume in libmpv'), err));
    });
  }, [active, volume, muted, onReportError]);

  useEffect(() => {
    if (!active) return;
    return effect(() => {
      const nextSpeed = speed.value;
      if (!sessionActiveRef.current) return;
      void mpvApi
        .setSpeed(nextSpeed)
        .catch((err) => onReportError(__('Could not adjust speed in libmpv'), err));
    });
  }, [active, speed, onReportError]);

  useEffect(() => {
    if (!active) return;
    return effect(() => {
      const nextLoop = looping.value;
      if (!sessionActiveRef.current) return;
      void mpvApi
        .setLoop(nextLoop)
        .catch((err) => onReportError(__('Could not set repeat in libmpv'), err));
    });
  }, [active, looping, onReportError]);

  useEffect(() => {
    if (!active) return;
    return effect(() => {
      const nextComp = compressorEnabled.value;
      if (!sessionActiveRef.current) return;
      void mpvApi
        .setCompressor(nextComp)
        .catch((err) => onReportError(__('Audio leveler error (libmpv)'), err));
    });
  }, [active, compressorEnabled, onReportError]);

  // Load desktop video exclusively in libmpv, or shut down libmpv cleanly when leaving video mode
  useEffect(() => {
    if (!active || !currentItem || !currentItem.path) {
      resetSurfaceReady();
      if (shouldShutdownMpv(sessionActiveRef.current, false)) {
        sessionActiveRef.current = false;
        void mpvApi
          .stop()
          .catch((err) => onReportError(__('Could not stop libmpv'), err));
      }
      return;
    }

    if (!sessionActiveRef.current) {
      resetSurfaceReady();
    }

    let cancelled = false;
    void (async () => {
      await ensureListeners();
      if (cancelled) return;
      sessionActiveRef.current = true;
      await mpvApi.load(currentItem.path!, true);
      if (cancelled) return;
      loadResolvedRef.current = true;
      markSurfaceReadyIfAllowed();
      void mpvApi
        .setVolume(volume.peek(), muted.peek())
        .catch((err) => onReportError(__('Could not adjust volume in libmpv'), err));
      void mpvApi
        .setSpeed(speed.peek())
        .catch((err) => onReportError(__('Could not adjust speed in libmpv'), err));
      void mpvApi
        .setLoop(looping.peek())
        .catch((err) => onReportError(__('Could not set repeat in libmpv'), err));
      void mpvApi
        .setCompressor(compressorEnabled.peek())
        .catch((err) => onReportError(__('Audio leveler error (libmpv)'), err));

      if (awaitingInitRef.current) {
        setInstallState((prev) => ({
          status: 'initializing',
          downloadedBytes: prev.downloadedBytes,
          totalBytes: prev.totalBytes,
          progress: 0.98,
          message: __('Preparing first frame…'),
        }));
        clearInitTimer();
        initFinishTimerRef.current = window.setTimeout(() => {
          completePendingInit();
        }, 400);
      }
    })().catch((err) => {
      if (cancelled) return;
      clearInitTimer();
      awaitingInitRef.current = false;
      resetSurfaceReady();
      sessionActiveRef.current = false;
      onPlayingChange(false);

      if (isFatalMpvInitError(err)) {
        const msg = formatErrorDetail(err);
        if (msg.includes('libmpv-2.dll not found')) {
          setInstallState({
            status: 'error',
            downloadedBytes: 0,
            totalBytes: 0,
            progress: 0,
            message: __('libmpv-2.dll not found. Download the video engine again.'),
          });
          mpvAvailableRef.current = false;
          setMpvAvailable(false);
          return;
        }
        setInstallState(IDLE_INSTALL_STATE);
        showInitError(err);
        return;
      }

      setInstallState(IDLE_INSTALL_STATE);
      onShowOsd(__('Playback error'));
      onReportError(__('Playback error in libmpv'), err);
    });

    function showInitError(err: unknown) {
      onShowOsd(__('Could not start libmpv'));
      onReportError(__('Could not initialize 4K60 video engine (libmpv)'), err);
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, currentItem?.id, mpvAvailable]);

  const stop = useCallback(() => {
    clearInitTimer();
    awaitingInitRef.current = false;
    resetSurfaceReady();
    if (shouldShutdownMpv(sessionActiveRef.current, false)) {
      sessionActiveRef.current = false;
      void mpvApi
        .stop()
        .catch((err) => onReportError(__('Could not stop libmpv'), err));
    }
  }, [clearInitTimer, onReportError, resetSurfaceReady]);

  const installMpv = useCallback(async () => {
    clearInitTimer();
    awaitingInitRef.current = false;
    loadResolvedRef.current = false;
    setInstallState({
      status: 'checking',
      downloadedBytes: 0,
      totalBytes: 0,
      progress: 0.02,
      message: __('Looking for latest version of libmpv…'),
    });
    try {
      const ok = await mpvApi.ensureBinary();
      if (ok) {
        // Keep the progress prompt visible until LoadLibraryW, mpv_initialize,
        // and the first mpv_load cycle finish so the stage never shows a hung cursor.
        awaitingInitRef.current = true;
        loadResolvedRef.current = false;
        setInstallState((prev) => ({
          status: 'initializing',
          downloadedBytes: prev.downloadedBytes,
          totalBytes: prev.totalBytes,
          progress: Math.max(0.94, prev.progress),
          message: __('Loading 4K60 video engine (gpu-next + d3d11va)…'),
        }));
        mpvAvailableRef.current = true;
        setMpvAvailable(true);
      }
    } catch (err) {
      clearInitTimer();
      awaitingInitRef.current = false;
      loadResolvedRef.current = false;
      const detail = formatErrorDetail(err);
      const lower = detail.toLowerCase();
      if (lower.includes('cancelada') || lower.includes('cancelled') || lower.includes('canceled')) {
        setInstallState(IDLE_INSTALL_STATE);
        return;
      }
      setInstallState({
        status: 'error',
        downloadedBytes: 0,
        totalBytes: 0,
        progress: 0,
        message: detail,
      });
    }
  }, [clearInitTimer]);

  const cancelMpvInstall = useCallback(() => {
    void mpvApi.cancelDownload().catch(() => {});
  }, []);

  const resetInstallState = useCallback(() => {
    clearInitTimer();
    awaitingInitRef.current = false;
    loadResolvedRef.current = false;
    setInstallState(IDLE_INSTALL_STATE);
  }, [clearInitTimer]);

  return {
    mpvAvailable,
    mpvAvailableRef,
    surfaceReady,
    installState,
    isBusyInstalling,
    installMpv,
    cancelMpvInstall,
    resetInstallState,
    stop,
    api: mpvApi,
  };
}
