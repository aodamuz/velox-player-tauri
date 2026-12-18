import type { ComponentChildren, RefObject } from 'preact';
import { useCallback, useRef } from 'preact/hooks';
import { PlaybackClock, usePlaybackSeconds } from '../../playbackClock';
import type { PlayerAction } from '../../shortcuts';
import { formatDuration } from '../../shortcuts';
import {
  CompressorIcon,
  ConvertIcon,
  ExitFullscreenIcon,
  FolderOpenIcon,
  FullscreenIcon,
  HistoryIcon,
  LoopIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  SpeakerIcon,
} from '../Icons';
import { pure } from '../pure';
import { SeekBar } from './SeekBar';

interface PlayerControlBarProps {
  hasVideo: boolean;
  isPlaying: boolean;
  playbackClock: PlaybackClock;
  volume: number;
  muted: boolean;
  compressorEnabled: boolean;
  speed: number;
  looping: boolean;
  fullscreen: boolean;
  drawerOpen: boolean;
  draggingSeek: boolean;
  draggingVolume: boolean;
  showControls: boolean;
  volBarRef: RefObject<HTMLDivElement | null>;
  onActivity: () => void;
  onDragSeekChange: (dragging: boolean) => void;
  onDragVolumeChange: (dragging: boolean) => void;
  onSeekRatio: (ratio: number) => void;
  onVolumeAtClientX: (clientX: number, cachedRect?: DOMRect | null) => void;
  onAction: (action: PlayerAction) => void;
  onCycleSpeed: () => void;
  onOpenConverter: () => void;
}

function formatSpeed(speed: number): string {
  const fixed = speed.toFixed(2);
  const trimmed = fixed.replace(/0+$/, '').replace(/\.$/, '');
  return `${trimmed}x`;
}

const PlaybackTimeReadout = pure(function PlaybackTimeReadout({
  clock,
}: {
  clock: PlaybackClock;
}) {
  const { currentTime, duration } = usePlaybackSeconds(clock);
  return (
    <span className="ml-1 sm:ml-2.5 font-mono text-micro sm:text-caption text-ink-time whitespace-nowrap shrink-0 tabular-nums">
      {formatDuration(currentTime)} <span className="text-ink-subtle">/</span> {formatDuration(duration)}
    </span>
  );
});

function PlayerControlBarInner({
  hasVideo,
  isPlaying,
  playbackClock,
  volume,
  muted,
  compressorEnabled,
  speed,
  looping,
  fullscreen,
  drawerOpen,
  draggingSeek,
  draggingVolume,
  showControls,
  volBarRef,
  onActivity,
  onDragSeekChange,
  onDragVolumeChange,
  onSeekRatio,
  onVolumeAtClientX,
  onAction,
  onCycleSpeed,
  onOpenConverter,
}: PlayerControlBarProps) {
  const volRectRef = useRef<DOMRect | null>(null);
  const volRatio = muted ? 0 : Math.min(1, Math.max(0, volume));
  const volPct = volRatio * 100;

  const measureVolBar = useCallback((): DOMRect | null => {
    const rect = volBarRef.current?.getBoundingClientRect() ?? null;
    volRectRef.current = rect;
    return rect;
  }, [volBarRef]);

  const handleToggleHistory = useCallback(() => onAction({ type: 'ToggleHistory' }), [onAction]);
  const handlePrevTrack = useCallback(() => onAction({ type: 'PrevTrack' }), [onAction]);
  const handleTogglePlayPause = useCallback(() => onAction({ type: 'TogglePlayPause' }), [onAction]);
  const handleNextTrack = useCallback(() => onAction({ type: 'NextTrack' }), [onAction]);
  const handleToggleMute = useCallback(() => onAction({ type: 'ToggleMute' }), [onAction]);
  const handleToggleCompressor = useCallback(() => onAction({ type: 'ToggleCompressor' }), [onAction]);
  const handleToggleLoop = useCallback(() => onAction({ type: 'ToggleLoop' }), [onAction]);
  const handleOpenFile = useCallback(() => onAction({ type: 'OpenFile' }), [onAction]);
  const handleToggleFullscreen = useCallback(() => onAction({ type: 'ToggleFullscreen' }), [onAction]);

  const dockContent = (
    <div
      className={
        hasVideo
          ? 'mx-auto w-full max-w-5xl flex flex-col gap-2'
          : 'mx-auto w-full max-w-4xl rounded-2xl bg-surface/96 border border-border-bar px-3.5 sm:px-5 py-2.5 shadow-2xl flex flex-col gap-1.5'
      }
    >
      <SeekBar
        clock={playbackClock}
        dragging={draggingSeek}
        onDragChange={onDragSeekChange}
        onSeekRatio={onSeekRatio}
      />

      <div className="flex items-center justify-between gap-2 min-h-10.5">
        {/* Left Transport Cluster */}
        <div className="flex items-center gap-1 min-w-0">
          <ControlButton
            active={drawerOpen}
            tooltip="Historial (H)"
            onClick={handleToggleHistory}
          >
            <HistoryIcon />
          </ControlButton>

          <ControlButton
            tooltip="Anterior (P)"
            hideOnNarrow
            onClick={handlePrevTrack}
          >
            <PrevIcon />
          </ControlButton>

          <button
            type="button"
            onClick={handleTogglePlayPause}
            aria-label={isPlaying ? 'Pausar (Space)' : 'Reproducir (Space)'}
            className="group relative mx-0.5 size-10.5 rounded-full bg-white text-zinc-950 hover:bg-sky-300 transition-colors duration-75 flex items-center justify-center shrink-0 shadow-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {isPlaying ? <PauseIcon className="size-4.5" /> : <PlayIcon className="size-4.5 translate-x-px" />}
            <TooltipLabel text={isPlaying ? 'Pausar (Space)' : 'Reproducir (Space)'} />
          </button>

          <ControlButton
            tooltip="Siguiente (N)"
            hideOnNarrow
            onClick={handleNextTrack}
          >
            <NextIcon />
          </ControlButton>

          <PlaybackTimeReadout clock={playbackClock} />
        </div>

        {/* Right Utility Cluster */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          <ControlButton
            active={muted}
            hideOnNarrow
            tooltip={muted ? 'Activar sonido (M)' : 'Silenciar (M)'}
            onClick={handleToggleMute}
          >
            <SpeakerIcon muted={muted} volume={volume} />
          </ControlButton>

          <div
            ref={volBarRef}
            role="slider"
            tabIndex={0}
            aria-label="Volumen"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(volPct)}
            aria-valuetext={`${Math.round(volPct)}%`}
            onPointerEnter={measureVolBar}
            onPointerDown={(e) => {
              const rect = measureVolBar();
              e.currentTarget.setPointerCapture(e.pointerId);
              onDragVolumeChange(true);
              onVolumeAtClientX(e.clientX, rect);
            }}
            onPointerMove={(e) => {
              if (draggingVolume) {
                onVolumeAtClientX(e.clientX, volRectRef.current ?? measureVolBar());
              }
            }}
            onPointerUp={(e) => {
              if (draggingVolume) {
                onDragVolumeChange(false);
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
              volRectRef.current = null;
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                onAction({ type: 'AdjustVolume', delta: 0.05 });
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                onAction({ type: 'AdjustVolume', delta: -0.05 });
              }
            }}
            onPointerCancel={() => {
              volRectRef.current = null;
              onDragVolumeChange(false);
            }}
            className="w-20 h-10 mx-1.5 items-center touch-none cursor-pointer hidden sm:flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 group"
          >
            <div className="relative w-full h-1 rounded-full bg-white/18">
              <div
                className="h-full w-full origin-left rounded-full bg-ink-control"
                style={{ transform: `scaleX(${volRatio})` }}
              />
              <div
                className="pointer-events-none absolute inset-0"
                style={{ transform: `translate3d(${volPct}%, 0, 0)` }}
              >
                <div className="absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1/2 size-2.5 rounded-full bg-white shadow transition-transform group-hover:scale-125" />
              </div>
            </div>
          </div>

          <ControlButton
            active={compressorEnabled}
            tooltip={
              compressorEnabled
                ? 'Nivelador de volumen: Activo (C)'
                : 'Nivelador de volumen: Inactivo (C)'
            }
            onClick={handleToggleCompressor}
          >
            <CompressorIcon />
          </ControlButton>

          <button
            type="button"
            onClick={onCycleSpeed}
            aria-label={`Velocidad ${formatSpeed(speed)}`}
            className={`group relative h-10 min-w-10 sm:min-w-11 px-2 rounded-lg font-mono text-micro font-medium tabular-nums transition-colors flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
              Math.abs(speed - 1.0) > 0.01
                ? 'bg-sky-400/18 hover:bg-sky-400/26 text-sky-300'
                : 'hover:bg-white/10 text-ink-btn hover:text-white'
            }`}
          >
            {formatSpeed(speed)}
            <TooltipLabel text="Velocidad ([ / ])" />
          </button>

          <ControlButton
            active={looping}
            hideOnNarrow
            tooltip="Repetir (R)"
            onClick={handleToggleLoop}
          >
            <LoopIcon />
          </ControlButton>

          <ControlButton
            tooltip="Convertir archivo"
            onClick={onOpenConverter}
          >
            <ConvertIcon className="size-4.5" />
          </ControlButton>

          <ControlButton
            tooltip="Abrir archivo (O)"
            onClick={handleOpenFile}
          >
            <FolderOpenIcon />
          </ControlButton>

          <ControlButton
            active={fullscreen}
            tooltip={fullscreen ? 'Salir de pantalla completa (F)' : 'Pantalla completa (F)'}
            onClick={handleToggleFullscreen}
          >
            {fullscreen ? <ExitFullscreenIcon /> : <FullscreenIcon />}
          </ControlButton>
        </div>
      </div>
    </div>
  );

  return (
    <div
      onMouseEnter={onActivity}
      onMouseMove={onActivity}
      onPointerDown={onActivity}
      className={`fixed bottom-0 inset-x-0 z-30 transition-opacity duration-100 ${
        hasVideo
          ? 'bg-gradient-to-t from-black/88 via-black/48 to-transparent pt-12 pb-[max(1rem,env(safe-area-inset-bottom))] px-4 sm:px-6'
          : 'px-3.5 sm:px-5 pb-[max(1rem,env(safe-area-inset-bottom))]'
      } ${showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
    >
      {dockContent}
    </div>
  );
}

export const PlayerControlBar = pure(PlayerControlBarInner);

interface ControlButtonProps {
  active?: boolean;
  hideOnNarrow?: boolean;
  tooltip: string;
  onClick: () => void;
  children: ComponentChildren;
}

function ControlButton({
  active = false,
  hideOnNarrow = false,
  tooltip,
  onClick,
  children,
}: ControlButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={tooltip}
      className={`group relative size-10 rounded-lg items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
        hideOnNarrow ? 'hidden sm:flex' : 'flex'
      } ${
        active
          ? 'bg-sky-400/18 hover:bg-sky-400/28 text-sky-300'
          : 'hover:bg-white/10 text-ink-btn hover:text-white'
      }`}
    >
      {children}
      <TooltipLabel text={tooltip} />
    </button>
  );
}

function TooltipLabel({ text }: { text: string }) {
  return (
    <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-75 absolute -top-9 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-md bg-surface border border-border-strong text-tiny font-medium text-ink-primary whitespace-nowrap shadow-lg z-50">
      {text}
    </span>
  );
}
