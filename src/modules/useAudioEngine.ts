import { effect, type ReadonlySignal } from '@preact/signals';
import { useCallback, useEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import { VeloxAudioGraph } from '../audioCompressor';
import { __ } from '../localization';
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
  volume: ReadonlySignal<number>;
  muted: ReadonlySignal<boolean>;
  speed: ReadonlySignal<number>;
  looping: ReadonlySignal<boolean>;
  compressorEnabled: ReadonlySignal<boolean>;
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
    audioGraphRef.current = new VeloxAudioGraph(compressorEnabled.peek());
  }

  const currentItemRef = useRef<MediaItem | null>(currentItem);
  currentItemRef.current = currentItem;

  useEffect(() => {
    audioGraphRef.current?.setErrorHandler((err) => {
      onReportError(__('Could not enable audio processor'), err);
    });
  }, [onReportError]);

  // Keep HTML5 element volume/muted synced via signal effect (zero App re-render)
  useEffect(() => {
    if (!active) return;
    return effect(() => {
      const nextVol = volume.value;
      const nextMuted = muted.value;
      if (!mediaRef.current) return;
      mediaRef.current.volume = nextVol;
      mediaRef.current.muted = nextMuted;
    });
  }, [active, mediaRef, volume, muted]);

  // Keep playback speed synced via signal effect
  useEffect(() => {
    if (!active) return;
    return effect(() => {
      const nextSpeed = speed.value;
      if (!mediaRef.current) return;
      mediaRef.current.playbackRate = nextSpeed;
    });
  }, [active, mediaRef, speed]);

  // Keep loop synced via signal effect
  useEffect(() => {
    if (!active) return;
    return effect(() => {
      const nextLoop = looping.value;
      if (!mediaRef.current) return;
      mediaRef.current.loop = nextLoop;
    });
  }, [active, mediaRef, looping]);

  // Attach/update Web Audio leveler graph via signal effect
  useEffect(() => {
    if (!active) return;
    return effect(() => {
      const nextComp = compressorEnabled.value;
      const item = currentItemRef.current;
      const el = mediaRef.current;
      if (
        item &&
        el &&
        shouldAttachHtmlAudioGraph(item, nextComp) &&
        !audioGraphRef.current?.isAttached()
      ) {
        audioGraphRef.current?.unlock();
        void audioGraphRef.current
          ?.attach(el)
          .then(() => {
            audioGraphRef.current?.resume();
          })
          .catch((err) => onReportError(__('Could not enable audio processor'), err));
      }
      audioGraphRef.current?.setEnabled(nextComp);
    });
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

    const useAudioGraph = shouldAttachHtmlAudioGraph(currentItem, compressorEnabled.peek());
    const alreadyAttached = Boolean(audioGraphRef.current?.isAttached());
    if (useAudioGraph) {
      audioGraphRef.current?.unlock();
      audioGraphRef.current?.reset();
    } else if (alreadyAttached) {
      audioGraphRef.current?.reset();
      audioGraphRef.current?.setEnabled(false);
    }

    el.src = currentItem.url;
    el.volume = volume.peek();
    el.muted = muted.peek();
    el.playbackRate = speed.peek();
    el.loop = looping.peek();
    el.load();

    if (useAudioGraph) {
      void audioGraphRef.current
        ?.attach(el)
        .then(() => {
          audioGraphRef.current?.resume();
        })
        .catch((err) => onReportError(__('Could not enable audio processor'), err));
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
        onReportError(__('Could not restart playback'), err);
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
    if (shouldAttachHtmlAudioGraph(currentItemRef.current, compressorEnabled.peek())) {
      audioGraphRef.current?.unlock();
    }
  }, [compressorEnabled]);

  const handlePlayEvent = useCallback(() => {
    if (
      audioGraphRef.current?.isAttached() ||
      shouldAttachHtmlAudioGraph(currentItemRef.current, compressorEnabled.peek())
    ) {
      audioGraphRef.current?.resume();
    }
    onPlayingChange(true);
  }, [compressorEnabled, onPlayingChange]);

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
