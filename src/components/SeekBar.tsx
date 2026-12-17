import { useRef } from 'preact/hooks';
import type { TargetedPointerEvent } from 'preact';
import { formatDuration } from '../shortcuts';

interface SeekBarProps {
  currentTime: number;
  duration: number;
  dragging: boolean;
  onDragChange: (dragging: boolean) => void;
  onSeekRatio: (ratio: number) => void;
}

export function SeekBar({
  currentTime,
  duration,
  dragging,
  onDragChange,
  onSeekRatio,
}: SeekBarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const computeRatio = (clientX: number): number => {
    const rect = barRef.current?.getBoundingClientRect();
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
    tip.textContent = formatDuration(duration * ratio);
    tip.style.opacity = '1';
  };

  const handlePointerDown = (e: TargetedPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    onDragChange(true);
    onSeekRatio(computeRatio(e.clientX));
  };

  const handlePointerMove = (e: TargetedPointerEvent<HTMLDivElement>) => {
    updateTooltip(e.clientX);
    if (dragging) {
      onSeekRatio(computeRatio(e.clientX));
    }
  };

  const handlePointerUp = (e: TargetedPointerEvent<HTMLDivElement>) => {
    if (dragging) {
      onDragChange(false);
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div
      ref={barRef}
      role="slider"
      tabIndex={0}
      aria-label="Posición de reproducción"
      aria-valuemin={0}
      aria-valuemax={Math.max(0, Math.round(duration))}
      aria-valuenow={Math.max(0, Math.round(currentTime))}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        updateTooltip(null);
        onDragChange(false);
      }}
      className="relative h-4 flex items-center cursor-pointer group"
    >
      <div
        ref={tooltipRef}
        className="pointer-events-none opacity-0 transition-opacity duration-75 absolute -top-7.5 -translate-x-1/2 px-2 py-0.5 rounded-md bg-surface/95 border border-border-strong/90 text-micro font-semibold text-ink-primary whitespace-nowrap shadow"
      />

      <div className="relative w-full h-1 rounded-xs bg-track/90">
        <div
          className="h-full rounded-xs bg-sky-400"
          style={{ width: `${progressPct}%` }}
        />
        <div
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-seek-thumb rounded-full bg-sky-400 shadow transition-transform group-hover:scale-110"
          style={{ left: `${progressPct}%` }}
        />
      </div>
    </div>
  );
}
