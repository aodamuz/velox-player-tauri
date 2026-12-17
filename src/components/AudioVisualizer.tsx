import { useEffect, useRef } from 'preact/hooks';
import type { VeloxAudioGraph } from '../audioCompressor';

const BAR_COUNT = 9;
const IDLE_SCALE = 0.22;

interface AudioVisualizerProps {
  isPlaying: boolean;
  title: string;
  subtitle: string;
  audioGraph: VeloxAudioGraph | null;
  onClick: () => void;
}

export function AudioVisualizer({
  isPlaying,
  title,
  subtitle,
  audioGraph,
  onClick,
}: AudioVisualizerProps) {
  const barRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const applyIdle = () => {
      for (let i = 0; i < BAR_COUNT; i++) {
        const el = barRefs.current[i];
        if (el) {
          el.style.transform = `scaleY(${IDLE_SCALE})`;
        }
      }
    };

    if (!isPlaying) {
      applyIdle();
      return;
    }

    let rafId = 0;
    let active = true;

    const tick = () => {
      if (!active) return;
      if (document.hidden) {
        rafId = 0;
        return;
      }

      const bands = audioGraph?.getFrequencyBands(BAR_COUNT);
      let hasSignal = false;
      if (bands) {
        for (let i = 0; i < bands.length; i++) {
          if (bands[i] > 0.02) {
            hasSignal = true;
            break;
          }
        }
      }

      const now = performance.now() * 0.001;
      for (let i = 0; i < BAR_COUNT; i++) {
        const el = barRefs.current[i];
        if (!el) continue;
        const amp = hasSignal && bands
          ? Math.max(0.2, Math.min(1, 0.2 + bands[i] * 0.85))
          : 0.35 + 0.65 * (Math.sin(now * 7.5 + i * 0.85) * 0.5 + 0.5);
        el.style.transform = `scaleY(${amp.toFixed(3)})`;
      }

      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (!document.hidden && active && rafId === 0) {
        rafId = requestAnimationFrame(tick);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    rafId = requestAnimationFrame(tick);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [audioGraph, isPlaying]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={isPlaying ? `Pausar ${title}` : `Reproducir ${title}`}
      className="mb-22.5 flex flex-col items-center justify-center px-8 text-center cursor-pointer bg-transparent border-0"
    >
      <div className="size-27 rounded-full bg-visualizer-surface border-visualizer border-sky-400/85 flex items-center justify-center gap-visualizer-gap shadow-visualizer">
        {Array.from({ length: BAR_COUNT }, (_, i) => (
          <div
            key={i}
            ref={(el) => {
              barRefs.current[i] = el;
            }}
            className="w-1 h-9.5 rounded-xs bg-sky-400 origin-center will-change-transform"
            style={{ transform: `scaleY(${IDLE_SCALE})` }}
          />
        ))}
      </div>
      <h2 className="mt-6 max-w-stage-title truncate text-xl font-semibold text-ink-bright">
        {title}
      </h2>
      <p className="mt-1.5 text-caption font-semibold text-ink-muted">
        {subtitle}
      </p>
    </button>
  );
}
