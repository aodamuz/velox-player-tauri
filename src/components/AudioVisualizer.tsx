import gsap from 'gsap';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { VeloxAudioGraph } from '../audioCompressor';
import { MusicNoteIcon } from './Icons';
import { AudioStage3D } from './visualizer/AudioStage3D';
import type { PaletteId, SensitivityId, VisualizerMode } from './visualizer/visualizerOptions';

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
  onClick: () => void;
}

export function AudioVisualizer({
  isPlaying,
  title,
  subtitle,
  compressorEnabled = true,
  audioGraph,
  mode,
  palette,
  sensitivity,
  titleVisible,
  onClick,
}: AudioVisualizerProps) {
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

  // Choreograph track change entrance with GSAP
  useEffect(() => {
    stageRef.current?.triggerTrackEntrance();

    const headerEl = headerTextRef.current;
    if (!headerEl || !titleVisible) return;
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        headerEl,
        { opacity: 0, y: -10 },
        { opacity: 1, y: 0, duration: 0.45, ease: 'power3.out' },
      );
    }, headerEl);

    return () => ctx.revert();
  }, [title, titleVisible]);

  return (
    <div
      className="relative size-full overflow-hidden bg-canvas select-none"
      aria-label={isPlaying ? `Visualizador de audio: ${title}` : `Audio en pausa: ${title}`}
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
            {subtitle} · {contextLost ? 'Restaurando escena 3D…' : 'Modo de compatibilidad'}
          </p>
        </button>
      )}

      {/* Persistent Top-Left Track Info (hidden only when intentionally toggled off) */}
      {titleVisible && (
        <header className="pointer-events-none fixed top-0 left-0 right-0 z-20 px-5 sm:px-7 pt-[max(1rem,env(safe-area-inset-top))] pb-3">
          <div ref={headerTextRef} className="min-w-0 max-w-xl">
            <h1 className="truncate text-base sm:text-xl font-semibold tracking-[-0.015em] text-ink-bright text-balance">
              {title}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro sm:text-caption text-ink-soft tabular-nums">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-primary">
                <MusicNoteIcon className="size-3.5 text-sky-400 shrink-0" />
                <span>{isPlaying ? 'Reproduciendo' : 'En pausa'}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">{subtitle}</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">
                {compressorEnabled ? 'Compresor 0 dB' : 'Audio directo'}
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
