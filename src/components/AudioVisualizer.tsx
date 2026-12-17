import { useEffect, useRef } from 'preact/hooks';
import type { VeloxAudioGraph } from '../audioCompressor';
import { MusicNoteIcon } from './Icons';

const BAR_COUNT = 24;
const IDLE_SCALE = 0.16;

interface AudioVisualizerProps {
  isPlaying: boolean;
  title: string;
  subtitle: string;
  compressorEnabled?: boolean;
  audioGraph: VeloxAudioGraph | null;
  onClick: () => void;
}

export function AudioVisualizer({
  isPlaying,
  title,
  subtitle,
  compressorEnabled = true,
  audioGraph,
  onClick,
}: AudioVisualizerProps) {
  const barRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const applyIdle = () => {
      for (let i = 0; i < BAR_COUNT; i++) {
        const el = barRefs.current[i];
        if (el) {
          const wave = IDLE_SCALE + 0.08 * Math.sin((i / (BAR_COUNT - 1)) * Math.PI);
          el.style.transform = `scaleY(${wave.toFixed(3)})`;
        }
      }
    };

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!isPlaying || reducedMotion) {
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
        const amp =
          hasSignal && bands
            ? Math.max(0.14, Math.min(1, 0.16 + bands[i] * 0.88))
            : 0.28 + 0.62 * (Math.sin(now * 6.5 + i * 0.55) * 0.5 + 0.5);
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
      className="group mb-22 w-full max-w-2xl mx-4 rounded-2xl bg-panel/75 border border-border-subtle px-5 sm:px-8 py-8 sm:py-10 text-center shadow-visualizer cursor-pointer transition-colors duration-150 hover:border-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
    >
      <div className="mx-auto flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-caption font-medium text-ink-soft">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <MusicNoteIcon className="size-4 text-sky-400 shrink-0" />
          <span>{isPlaying ? 'Reproduciendo audio' : 'En pausa'}</span>
        </span>
        <span aria-hidden="true">·</span>
        <span className="whitespace-nowrap">
          {compressorEnabled ? 'Compresor 0 dB activo' : 'Audio directo'}
        </span>
      </div>

      <div
        aria-hidden="true"
        className="mt-6 mx-auto h-20 sm:h-24 w-full max-w-md rounded-xl bg-visualizer-surface border border-border-subtle px-4 sm:px-5 flex items-center justify-center gap-1.5"
      >
        {Array.from({ length: BAR_COUNT }, (_, i) => (
          <div
            key={i}
            ref={(el) => {
              barRefs.current[i] = el;
            }}
            className={`w-1.5 h-12 sm:h-14 rounded-full origin-center will-change-transform transition-colors duration-150 ${
              isPlaying
                ? 'bg-gradient-to-t from-sky-500 to-sky-300'
                : 'bg-white/25 group-hover:bg-sky-400/50'
            }`}
            style={{ transform: `scaleY(${IDLE_SCALE})` }}
          />
        ))}
      </div>

      <h2 className="mt-6 sm:mt-7 max-w-full truncate text-lg sm:text-2xl font-semibold tracking-[-0.01em] text-ink-bright">
        {title}
      </h2>
      <p className="mt-2 text-caption font-medium text-ink-muted tabular-nums">
        {subtitle}
      </p>
    </button>
  );
}
