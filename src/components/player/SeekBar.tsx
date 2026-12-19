import type { TargetedKeyboardEvent, TargetedPointerEvent } from 'preact';
import { useRef } from 'preact/hooks';
import { PlaybackClock, usePlaybackClock } from '../../playbackClock';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { formatDuration } from '../../shortcuts';
import { pure } from '../pure';

interface SeekBarProps {
  clock: PlaybackClock;
  dragging: boolean;
  onDragChange: (dragging: boolean) => void;
  onSeekRatio: (ratio: number) => void;
}

function SeekBarInner({
  clock,
  dragging,
  onDragChange,
  onSeekRatio,
}: SeekBarProps) {
  useLocale();
  const { currentTime, duration } = usePlaybackClock(clock);
  const barRef = useRef<HTMLDivElement | null>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const lastTooltipTextRef = useRef<string>('');
  const draggingRef = useRef<boolean>(dragging);
  draggingRef.current = dragging;

  const measureBar = (): DOMRect | null => {
    const rect = barRef.current?.getBoundingClientRect() ?? null;
    rectRef.current = rect;
    return rect;
  };

  const computeRatio = (clientX: number): number => {
    const rect = rectRef.current ?? measureBar();
    if (!rect) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
  };

  const updateTooltip = (clientX: number | null) => {
    const tip = tooltipRef.current;
    if (!tip) return;
    if (clientX === null || duration <= 0) {
      tip.style.opacity = '0';
      return;
    }
    const ratio = computeRatio(clientX);
    tip.style.left = `${(ratio * 100).toFixed(2)}%`;
    const nextText = formatDuration(duration * ratio);
    if (lastTooltipTextRef.current !== nextText) {
      lastTooltipTextRef.current = nextText;
      tip.textContent = nextText;
    }
    tip.style.opacity = '1';
  };

  const handlePointerDown = (e: TargetedPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    measureBar();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events
    }
    draggingRef.current = true;
    onDragChange(true);
    onSeekRatio(computeRatio(e.clientX));
  };

  const handlePointerMove = (e: TargetedPointerEvent<HTMLDivElement>) => {
    updateTooltip(e.clientX);
    if (draggingRef.current) {
      onSeekRatio(computeRatio(e.clientX));
    }
  };

  const handlePointerUp = (e: TargetedPointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) {
      draggingRef.current = false;
      onDragChange(false);
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
    rectRef.current = null;
  };

  const handleKeyDown = (e: TargetedKeyboardEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const currentRatio = Math.min(1, Math.max(0, currentTime / duration));
    const step = 5 / duration;
    let nextRatio: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      nextRatio = Math.min(1, currentRatio + step);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      nextRatio = Math.max(0, currentRatio - step);
    } else if (e.key === 'Home') {
      nextRatio = 0;
    } else if (e.key === 'End') {
      nextRatio = 1;
    }
    if (nextRatio !== null) {
      e.preventDefault();
      e.stopPropagation();
      onSeekRatio(nextRatio);
    }
  };

  const progressRatio =
    duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;
  const progressPct = progressRatio * 100;

  return (
    <div
      ref={barRef}
      role="slider"
      tabIndex={0}
      aria-label={__('Playback position')}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, Math.round(duration))}
      aria-valuenow={Math.max(0, Math.round(currentTime))}
      aria-valuetext={__(':current of :total', {
        current: formatDuration(currentTime),
        total: formatDuration(duration),
      })}
      onPointerEnter={measureBar}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        rectRef.current = null;
        updateTooltip(null);
        onDragChange(false);
      }}
      onKeyDown={handleKeyDown}
      onPointerLeave={() => {
        if (!dragging) {
          rectRef.current = null;
          updateTooltip(null);
        }
      }}
      className="relative h-5 flex items-center touch-none cursor-pointer group rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
    >
      <div
        ref={tooltipRef}
        className="pointer-events-none opacity-0 transition-opacity duration-75 absolute -top-8 -translate-x-1/2 px-2 py-0.5 rounded-md bg-surface border border-border-strong font-mono text-micro font-medium text-ink-primary whitespace-nowrap tabular-nums shadow-lg"
      />

      <div className="relative w-full h-1 group-hover:h-1.5 rounded-full bg-white/15 transition-[height] duration-150">
        <div
          className="h-full w-full origin-left rounded-full bg-linear-to-r from-[#ff6a00] via-[#ffaa3b] to-[#00c2ff]"
          style={{ transform: `scaleX(${progressRatio})` }}
        />
        <div
          className="pointer-events-none absolute inset-0"
          style={{ transform: `translate3d(${progressPct}%, 0, 0)` }}
        >
          <div
            className={`absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1/2 size-3 rounded-full bg-white shadow-[0_0_12px_rgba(0,194,255,0.55)] transition-transform duration-100 ${
              dragging ? 'scale-125' : 'scale-75 opacity-90 group-hover:scale-100 group-hover:opacity-100'
            }`}
          />
        </div>
      </div>
    </div>
  );
}

export const SeekBar = pure(SeekBarInner);
