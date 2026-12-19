import gsap from 'gsap';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { VeloxAudioGraph } from '../../audioCompressor';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { MusicNoteIcon } from '../Icons';
import { AudioStage3D } from './AudioStage3D';
import type { PaletteId, SensitivityId, VisualizerMode } from './visualizerOptions';
import { pure } from '../pure';

interface AudioVisualizerProps {
  isPlaying: boolean;
  title: string;
  subtitle: string;
  compressorEnabled?: boolean;
  audioGraph: VeloxAudioGraph | null;
  mode: VisualizerMode;
  palette: PaletteId;
  sensitivity: SensitivityId;
  titleVisible: boolean;
  reserveTopRight?: boolean;
  onClick: () => void;
}

function AudioVisualizerInner({
  isPlaying,
  title,
  subtitle,
  compressorEnabled = false,
  audioGraph,
  mode,
  palette,
  sensitivity,
  titleVisible,
  reserveTopRight = false,
  onClick,
}: AudioVisualizerProps) {
  useLocale();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<AudioStage3D | null>(null);
  const headerTextRef = useRef<HTMLDivElement | null>(null);

  const [sampleRate, setSampleRate] = useState<number>(48000);
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;

  // Mount Three.js + GSAP stage once
  useEffect(() => {
    gsap.ticker.lagSmoothing(0);
    const container = mountRef.current;
    if (!container) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let stage: AudioStage3D | null = null;
    try {
      stage = new AudioStage3D({
        container,
        audioGraph,
        initialPlaying: isPlaying,
        initialMode: mode,
        initialPalette: palette,
        initialSensitivity: sensitivity,
        reducedMotion,
        onPrimaryClick: () => onClickRef.current(),
        onSampleRateChange: (sr) => setSampleRate(sr),
        onContextLost: (lost) => setContextLost(lost),
      });
      stageRef.current = stage;
      setWebglFailed(false);
    } catch {
      setWebglFailed(true);
    }

    return () => {
      stage?.dispose();
      stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    stageRef.current?.setAudioGraph(audioGraph);
  }, [audioGraph]);

  useEffect(() => {
    stageRef.current?.setPlaying(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    stageRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    stageRef.current?.setPalette(palette);
  }, [palette]);

  useEffect(() => {
    stageRef.current?.setSensitivity(sensitivity);
  }, [sensitivity]);

  // Notify 3D stage immediately on track change without entrance delay
  useEffect(() => {
    stageRef.current?.triggerTrackEntrance();
  }, [title, titleVisible]);

  return (
    <div
      className="relative size-full overflow-hidden bg-canvas select-none"
      aria-label={
        isPlaying
          ? __('Audio visualizer: :title', { title })
          : __('Audio paused: :title', { title })
      }
    >
      {/* Dedicated WebGL Mount Container */}
      <div
        ref={mountRef}
        className="absolute inset-0 size-full cursor-grab active:cursor-grabbing"
      />

      {/* Fallback surface if WebGL is unavailable or context lost */}
      {(webglFailed || contextLost) && (
        <button
          type="button"
          onClick={onClick}
          className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-canvas px-6 text-center cursor-pointer"
        >
          <MusicNoteIcon className="size-10 text-sky-400 mb-4" />
          <h1 className="text-xl sm:text-2xl font-semibold text-ink-bright max-w-xl truncate">
            {title}
          </h1>
          <p className="mt-2 text-caption text-ink-muted">
            {subtitle} · {contextLost ? __('Restoring 3D scene…') : __('Compatibility mode')}
          </p>
        </button>
      )}

      {/* Persistent Top-Left Track Info (hidden only when intentionally toggled off) */}
      {titleVisible && (
        <header
          className={`pointer-events-none fixed top-0 left-0 right-0 z-20 pl-4 sm:pl-7 pt-[max(1rem,env(safe-area-inset-top))] pb-3 ${
            reserveTopRight ? 'pr-32 sm:pr-36' : 'pr-4 sm:pr-7'
          }`}
        >
          <div ref={headerTextRef} className="min-w-0 max-w-xl">
            <h1 className="truncate text-base sm:text-xl font-semibold tracking-[-0.015em] text-ink-bright text-balance">
              {title}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro sm:text-caption text-ink-soft tabular-nums">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-primary">
                <MusicNoteIcon className="size-3.5 text-sky-400 shrink-0" />
                <span>{isPlaying ? __('Playing') : __('Paused')}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">{subtitle}</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">
                {compressorEnabled ? __('Volume leveler') : __('Direct audio')}
              </span>
              <span aria-hidden="true" className="hidden sm:inline">
                ·
              </span>
              <span className="hidden sm:inline font-mono text-tiny text-ink-muted">
                {(sampleRate / 1000).toFixed(1)} kHz
              </span>
            </div>
          </div>
        </header>
      )}
    </div>
  );
}

export const AudioVisualizer = pure(AudioVisualizerInner);
