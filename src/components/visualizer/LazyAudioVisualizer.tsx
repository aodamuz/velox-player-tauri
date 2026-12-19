import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { VeloxAudioGraph } from '../../audioCompressor';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { MusicNoteIcon } from '../Icons';
import { pure } from '../pure';
import type { PaletteId, SensitivityId, VisualizerMode } from './visualizerOptions';

export interface LazyAudioVisualizerProps {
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

type AudioVisualizerComponent = ComponentType<LazyAudioVisualizerProps>;

let cachedComponent: AudioVisualizerComponent | null = null;
let loadPromise: Promise<AudioVisualizerComponent> | null = null;

export function preloadAudioVisualizer(): void {
  if (!cachedComponent && !loadPromise) {
    void loadAudioVisualizer().catch(() => {});
  }
}

function loadAudioVisualizer(): Promise<AudioVisualizerComponent> {
  if (cachedComponent) {
    return Promise.resolve(cachedComponent);
  }
  if (!loadPromise) {
    loadPromise = import('./AudioVisualizer')
      .then((mod) => {
        cachedComponent = mod.AudioVisualizer;
        return cachedComponent;
      })
      .catch((err) => {
        loadPromise = null;
        throw err;
      });
  }
  return loadPromise;
}

function LazyAudioVisualizerInner(props: LazyAudioVisualizerProps) {
  useLocale();
  const [LoadedComp, setLoadedComp] = useState<AudioVisualizerComponent | null>(
    () => cachedComponent,
  );
  const [loadFailed, setLoadFailed] = useState<boolean>(false);

  useEffect(() => {
    if (LoadedComp) return;
    let cancelled = false;
    void loadAudioVisualizer()
      .then((comp) => {
        if (!cancelled) {
          setLoadedComp(() => comp);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [LoadedComp]);

  if (LoadedComp) {
    return <LoadedComp {...props} />;
  }

  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-label={
        props.isPlaying
          ? __('Audio: :title', { title: props.title })
          : __('Audio paused: :title', { title: props.title })
      }
      className="relative size-full flex flex-col items-center justify-center bg-canvas px-6 text-center cursor-pointer select-none"
    >
      <MusicNoteIcon className="size-10 text-sky-400 mb-4" />
      <h1 className="text-xl sm:text-2xl font-semibold text-ink-bright max-w-xl truncate">
        {props.title}
      </h1>
      <p className="mt-2 text-caption text-ink-muted">
        {props.subtitle}
        {loadFailed ? ` · ${__('Compatibility mode')}` : ''}
      </p>
    </button>
  );
}

export const LazyAudioVisualizer = pure(LazyAudioVisualizerInner);
