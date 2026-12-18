import { useCallback, useEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import { VeloxAudioGraph } from '../audioCompressor';
import type { PlaybackClock } from '../playbackClock';
import {
  formatErrorDetail,
  formatMediaPlaybackError,
  isAbortError,
  shouldAttachHtmlAudioGraph,
} from '../playerState';
import type { MediaItem } from '../playlist';

export interface UseAudioEngineParams {
  mediaRef: RefObject<HTMLVideoElement | null>;
  playbackClockRef: RefObject<PlaybackClock | null>;
  currentItem: MediaItem | null;
  active: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  looping: boolean;
  compressorEnabled: boolean;
  onPlayingChange: (playing: boolean) => void;
  onReportError: (title: string, err: unknown) => void;
}

/**
 * Independent Audio Engine (and web-browser HTML5 fallback).
 * Always handles audio playback via HTML5 + Web Audio graph on both desktop and web.
 */
export function useAudioEngine({
  mediaRef,
  playbackClockRef,
  currentItem,
  active,
  volume,
  muted,
  speed,
  looping,
  compressorEnabled,
  onPlayingChange,
  onReportError,
}: UseAudioEngineParams) {
  const audioGraphRef = useRef<VeloxAudioGraph | null>(null);
  if (!audioGraphRef.current) {
    audioGraphRef.current = new VeloxAudioGraph(compressorEnabled);
  }

  const latestRef = useRef({
    volume,
    muted,
    speed,
    looping,
    compressorEnabled,
    currentItem,
  });
  latestRef.current = { volume, muted, speed, looping, compressorEnabled, currentItem };

  useEffect(() => {
    audioGraphRef.current?.setErrorHandler((err) => {
      onReportError('No se pudo activar el procesador de audio', err);
    });
  }, [onReportError]);

  // Keep HTML5 element volume/muted synced while active
  useEffect(() => {
    if (!active || !mediaRef.current) return;
    mediaRef.current.volume = volume;
    mediaRef.current.muted = muted;
  }, [active, mediaRef, volume, muted]);

  // Keep playback speed synced while active
  useEffect(() => {
    if (!active || !mediaRef.current) return;
    mediaRef.current.playbackRate = speed;
  }, [active, mediaRef, speed]);

  // Keep loop synced while active
  useEffect(() => {
    if (!active || !mediaRef.current) return;
    mediaRef.current.loop = looping;
  }, [active, mediaRef, looping]);

  // Attach/update Web Audio leveler graph when active
  useEffect(() => {
    if (!active) return;
    const item = latestRef.current.currentItem;
    const el = mediaRef.current;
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
        .catch((err) => onReportError('No se pudo activar el procesador de audio', err));
    }
    audioGraphRef.current?.setEnabled(compressorEnabled);
  }, [active, compressorEnabled, mediaRef, onReportError]);

  // Load & start playback whenever active item changes, or release element when inactive
  useEffect(() => {
    const el = mediaRef.current;
    if (!active || !currentItem) {
      if (el && !el.paused) {
        el.pause();
      }
      if (!active && el && el.getAttribute('src')) {
        el.removeAttribute('src');
        el.load();
      }
      audioGraphRef.current?.reset();
      audioGraphRef.current?.suspend();
      return;
    }

    if (!el) return;

    const latest = latestRef.current;
    const useAudioGraph = shouldAttachHtmlAudioGraph(currentItem, latest.compressorEnabled);
    const alreadyAttached = Boolean(audioGraphRef.current?.isAttached());
    if (useAudioGraph) {
      audioGraphRef.current?.unlock();
      audioGraphRef.current?.reset();
    } else if (alreadyAttached) {
      audioGraphRef.current?.reset();
      audioGraphRef.current?.setEnabled(false);
    }

    el.src = currentItem.url;
    el.volume = latest.volume;
    el.muted = latest.muted;
    el.playbackRate = latest.speed;
    el.loop = latest.looping;
    el.load();

    if (useAudioGraph) {
      void audioGraphRef.current
        ?.attach(el)
        .then(() => {
          audioGraphRef.current?.resume();
        })
        .catch((err) => onReportError('No se pudo activar el procesador de audio', err));
    } else if (alreadyAttached) {
      audioGraphRef.current?.resume();
    }

    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        onPlayingChange(false);
        const name = err instanceof Error ? err.name : '';
        if (isAbortError(err) || name === 'NotAllowedError') return;
        if (el.error) {
          const title = formatMediaPlaybackError(el.error.code, currentItem.isAudio);
          const detail =
            el.error.message?.trim() ||
            `${formatErrorDetail(err)} (MediaError code ${el.error.code})`;
          onReportError(title, detail);
          return;
        }
        onReportError('Error al iniciar reproducción', err);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, currentItem?.id]);

  const stop = useCallback(() => {
    const el = mediaRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    audioGraphRef.current?.reset();
    audioGraphRef.current?.suspend();
  }, [mediaRef]);

  const unlockIfNeeded = useCallback(() => {
    if (shouldAttachHtmlAudioGraph(latestRef.current.currentItem, latestRef.current.compressorEnabled)) {
      audioGraphRef.current?.unlock();
    }
  }, []);

  const handlePlayEvent = useCallback(() => {
    if (
      audioGraphRef.current?.isAttached() ||
      shouldAttachHtmlAudioGraph(latestRef.current.currentItem, latestRef.current.compressorEnabled)
    ) {
      audioGraphRef.current?.resume();
    }
    onPlayingChange(true);
  }, [onPlayingChange]);

  const handlePauseEvent = useCallback(() => {
    audioGraphRef.current?.scheduleIdleSuspend();
    onPlayingChange(false);
  }, [onPlayingChange]);

  const handleLoadedMetadata = useCallback(
    (duration: number) => {
      playbackClockRef.current?.setDuration(Number.isFinite(duration) ? duration : 0);
    },
    [playbackClockRef],
  );

  const handleTimeUpdate = useCallback(
    (currentTime: number) => {
      playbackClockRef.current?.setCurrentTime(currentTime);
    },
    [playbackClockRef],
  );

  return {
    audioGraphRef,
    stop,
    unlockIfNeeded,
    handlePlayEvent,
    handlePauseEvent,
    handleLoadedMetadata,
    handleTimeUpdate,
  };
}
