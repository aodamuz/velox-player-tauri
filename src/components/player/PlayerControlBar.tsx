import type { ComponentChildren, RefObject } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { PlaybackClock, useIsLongDuration, usePlaybackSeconds } from '../../playbackClock';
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
import { computeControlBarLayout } from './controlBarLayout';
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
  onHoverChange?: (hovering: boolean) => void;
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
  compact = false,
  className = '',
}: {
  clock: PlaybackClock;
  compact?: boolean;
  className?: string;
}) {
  const { currentTime, duration } = usePlaybackSeconds(clock);
  return (
    <span
      className={`${
        compact ? 'text-micro' : 'text-caption'
      } font-mono text-ink-time whitespace-nowrap shrink-0 tabular-nums leading-none ${className}`}
    >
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
  onHoverChange,
  onDragSeekChange,
  onDragVolumeChange,
  onSeekRatio,
  onVolumeAtClientX,
  onAction,
  onCycleSpeed,
  onOpenConverter,
}: PlayerControlBarProps) {
  const dockRef = useRef<HTMLDivElement | null>(null);
  const volRectRef = useRef<DOMRect | null>(null);
  const draggingVolumeRef = useRef<boolean>(draggingVolume);
  draggingVolumeRef.current = draggingVolume;

  const isLongDuration = useIsLongDuration(playbackClock);

  // Measure the outer dock container width directly (zero CSS breakpoint guessing,
  // zero feedback loop with internal padding) so layout adapts cleanly to ANY width.
  const [outerWidth, setOuterWidth] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const cap = hasVideo ? 1024 : 896;
      return Math.min(cap, Math.max(0, window.innerWidth - 28));
    }
    return 960;
  });

  useLayoutEffect(() => {
    const el = dockRef.current;
    if (!el) return;
    const w = Math.floor(el.getBoundingClientRect().width);
    if (w > 0) {
      setOuterWidth((prev) => (prev === w ? prev : w));
    }
  }, [hasVideo]);

  useEffect(() => {
    const el = dockRef.current;
    if (!el) return;

    const updateWidth = (raw: number) => {
      const next = Math.max(0, Math.floor(raw));
      if (next > 0) {
        setOuterWidth((prev) => (prev === next ? prev : next));
      }
    };

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const boxSize = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
        updateWidth(boxSize);
      });
      ro.observe(el);
      return () => ro.disconnect();
    }

    const onResize = () => updateWidth(el.getBoundingClientRect().width);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Subtract conservative card horizontal border + max padding reserve (40px total)
  // so inner width is strictly <= real content box width in every mode.
  const layout = useMemo(
    () =>
      computeControlBarLayout({
        width: Math.max(0, outerWidth - 40),
        isLongDuration,
      }),
    [outerWidth, isLongDuration],
  );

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

  const iconClass =
    layout.iconSize >= 18
      ? 'size-4.5 shrink-0'
      : layout.iconSize >= 16
        ? 'size-4 shrink-0'
        : 'size-3.5 shrink-0';
  const rowGapStyle = { gap: `${layout.gap}px` };
  const row1BtnSize = layout.rows === 2 ? Math.min(layout.buttonSize, 34) : layout.buttonSize;

  const renderVolumeSlider = () => (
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
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const rect = measureVolBar();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors on synthetic events
        }
        draggingVolumeRef.current = true;
        onDragVolumeChange(true);
        onVolumeAtClientX(e.clientX, rect);
      }}
      onPointerMove={(e) => {
        if (draggingVolumeRef.current) {
          onVolumeAtClientX(e.clientX, volRectRef.current ?? measureVolBar());
        }
      }}
      onPointerUp={(e) => {
        if (draggingVolumeRef.current) {
          draggingVolumeRef.current = false;
          onDragVolumeChange(false);
          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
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
        draggingVolumeRef.current = false;
        onDragVolumeChange(false);
      }}
      style={{ width: `${layout.volumeSliderWidth}px`, height: `${row1BtnSize}px` }}
      className="mx-1 flex items-center shrink-0 touch-none cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 group"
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
  );

  const renderSpeedButton = (height: number, minWidth: number, compactFont: boolean) => (
    <button
      type="button"
      onClick={onCycleSpeed}
      aria-label={`Velocidad ${formatSpeed(speed)}`}
      style={{ height: `${height}px`, minWidth: `${minWidth}px` }}
      className={`group relative px-1.5 rounded-lg font-mono font-medium tabular-nums transition-colors flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
        compactFont ? 'text-tiny' : 'text-micro'
      } ${
        Math.abs(speed - 1.0) > 0.01
          ? 'bg-sky-400/18 hover:bg-sky-400/26 text-sky-300'
          : 'hover:bg-white/10 text-ink-btn hover:text-white'
      }`}
    >
      {formatSpeed(speed)}
      {layout.rows === 1 && <TooltipLabel text="Velocidad ([ / ])" />}
    </button>
  );

  const renderUtilityControls = (btnSize: number, speedH: number, speedMinW: number, compact: boolean) => (
    <div className="flex items-center shrink-0" style={{ gap: `${Math.min(layout.gap, 3)}px` }}>
      <ControlButton
        size={btnSize}
        active={muted}
        showTooltip={layout.rows === 1}
        tooltip={muted ? 'Activar sonido (M)' : 'Silenciar (M)'}
        onClick={handleToggleMute}
      >
        <SpeakerIcon muted={muted} volume={volume} className={iconClass} />
      </ControlButton>

      {layout.showVolumeSlider && renderVolumeSlider()}

      <ControlButton
        size={btnSize}
        active={compressorEnabled}
        showTooltip={layout.rows === 1}
        tooltip={
          compressorEnabled
            ? 'Nivelador de volumen: Activo (C)'
            : 'Nivelador de volumen: Inactivo (C)'
        }
        onClick={handleToggleCompressor}
      >
        <CompressorIcon className={iconClass} />
      </ControlButton>

      {renderSpeedButton(speedH, speedMinW, compact)}

      <ControlButton
        size={btnSize}
        active={looping}
        showTooltip={layout.rows === 1}
        tooltip="Repetir (R)"
        onClick={handleToggleLoop}
      >
        <LoopIcon className={iconClass} />
      </ControlButton>
    </div>
  );

  const dockContent = (
    <div
      ref={dockRef}
      data-control-layout={layout.mode}
      style={{ paddingLeft: `${layout.padX}px`, paddingRight: `${layout.padX}px` }}
      className={
        hasVideo
          ? 'mx-auto w-full max-w-5xl rounded-2xl bg-[#0b0d14]/86 border border-white/10 py-2.5 shadow-[0_18px_48px_rgba(0,0,0,0.55)] flex flex-col gap-1.5'
          : 'mx-auto w-full max-w-4xl rounded-2xl bg-[#0c0e16]/95 border border-white/12 py-2.5 shadow-[0_22px_56px_rgba(0,0,0,0.6)] flex flex-col gap-1.5'
      }
    >
      <SeekBar
        clock={playbackClock}
        dragging={draggingSeek}
        onDragChange={onDragSeekChange}
        onSeekRatio={onSeekRatio}
      />

      {layout.rows === 2 ? (
        <div className="flex flex-col gap-1.5">
          {/* Row 1: Clock readout + audio utilities (with fluid volume slider whenever width allows) */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <PlaybackTimeReadout clock={playbackClock} compact className="ml-0.5" />
            {renderUtilityControls(row1BtnSize, layout.speedHeight, layout.speedMinWidth, true)}
          </div>

          {/* Row 2: Transport & file/view actions */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center min-w-0" style={rowGapStyle}>
              <ControlButton
                size={layout.buttonSize}
                active={drawerOpen}
                showTooltip={false}
                tooltip="Historial (H)"
                onClick={handleToggleHistory}
              >
                <HistoryIcon className={iconClass} />
              </ControlButton>

              <ControlButton
                size={layout.buttonSize}
                showTooltip={false}
                tooltip="Anterior (P)"
                onClick={handlePrevTrack}
              >
                <PrevIcon className={iconClass} />
              </ControlButton>

              <button
                type="button"
                onClick={handleTogglePlayPause}
                aria-label={isPlaying ? 'Pausar (Space)' : 'Reproducir (Space)'}
                style={{ width: `${layout.playButtonSize}px`, height: `${layout.playButtonSize}px` }}
                className="group relative mx-0.5 rounded-full bg-white text-zinc-950 hover:bg-linear-to-br hover:from-[#ffd19c] hover:to-[#7be3ff] active:scale-[0.95] transition-all duration-150 flex items-center justify-center shrink-0 shadow-[0_6px_22px_rgba(0,0,0,0.45)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {isPlaying ? (
                  <PauseIcon className={iconClass} />
                ) : (
                  <PlayIcon className={`${iconClass} translate-x-px`} />
                )}
              </button>

              <ControlButton
                size={layout.buttonSize}
                showTooltip={false}
                tooltip="Siguiente (N)"
                onClick={handleNextTrack}
              >
                <NextIcon className={iconClass} />
              </ControlButton>
            </div>

            <div className="flex items-center shrink-0" style={rowGapStyle}>
              <ControlButton
                size={layout.buttonSize}
                showTooltip={false}
                tooltip="Convertir archivo"
                onClick={onOpenConverter}
              >
                <ConvertIcon className={iconClass} />
              </ControlButton>

              <ControlButton
                size={layout.buttonSize}
                showTooltip={false}
                tooltip="Abrir archivo (O)"
                onClick={handleOpenFile}
              >
                <FolderOpenIcon className={iconClass} />
              </ControlButton>

              <ControlButton
                size={layout.buttonSize}
                active={fullscreen}
                showTooltip={false}
                tooltip={fullscreen ? 'Salir de pantalla completa (F)' : 'Pantalla completa (F)'}
                onClick={handleToggleFullscreen}
              >
                {fullscreen ? (
                  <ExitFullscreenIcon className={iconClass} />
                ) : (
                  <FullscreenIcon className={iconClass} />
                )}
              </ControlButton>
            </div>
          </div>
        </div>
      ) : (
        /* Single-row layout: guaranteed mathematically to fit every button + clock + volume slider */
        <div className="flex items-center justify-between gap-4 min-h-10.5">
          <div className="flex items-center shrink-0" style={rowGapStyle}>
            <ControlButton
              size={layout.buttonSize}
              active={drawerOpen}
              showTooltip
              tooltipAlign="left"
              tooltip="Historial (H)"
              onClick={handleToggleHistory}
            >
              <HistoryIcon className={iconClass} />
            </ControlButton>

            <ControlButton
              size={layout.buttonSize}
              showTooltip
              tooltip="Anterior (P)"
              onClick={handlePrevTrack}
            >
              <PrevIcon className={iconClass} />
            </ControlButton>

            <button
              type="button"
              onClick={handleTogglePlayPause}
              aria-label={isPlaying ? 'Pausar (Space)' : 'Reproducir (Space)'}
              style={{ width: `${layout.playButtonSize}px`, height: `${layout.playButtonSize}px` }}
              className="group relative mx-0.5 rounded-full bg-white text-zinc-950 hover:bg-linear-to-br hover:from-[#ffd19c] hover:to-[#7be3ff] active:scale-[0.95] transition-all duration-150 flex items-center justify-center shrink-0 shadow-[0_6px_22px_rgba(0,0,0,0.45)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              {isPlaying ? (
                <PauseIcon className={iconClass} />
              ) : (
                <PlayIcon className={`${iconClass} translate-x-px`} />
              )}
              <TooltipLabel text={isPlaying ? 'Pausar (Space)' : 'Reproducir (Space)'} />
            </button>

            <ControlButton
              size={layout.buttonSize}
              showTooltip
              tooltip="Siguiente (N)"
              onClick={handleNextTrack}
            >
              <NextIcon className={iconClass} />
            </ControlButton>

            <PlaybackTimeReadout
              clock={playbackClock}
              compact={layout.compactTime}
              className="ml-2"
            />
          </div>

          <div className="flex items-center shrink-0" style={rowGapStyle}>
            {renderUtilityControls(
              layout.buttonSize,
              layout.speedHeight,
              layout.speedMinWidth,
              layout.compactTime,
            )}

            <ControlButton
              size={layout.buttonSize}
              showTooltip
              tooltip="Convertir archivo"
              onClick={onOpenConverter}
            >
              <ConvertIcon className={iconClass} />
            </ControlButton>

            <ControlButton
              size={layout.buttonSize}
              showTooltip
              tooltip="Abrir archivo (O)"
              onClick={handleOpenFile}
            >
              <FolderOpenIcon className={iconClass} />
            </ControlButton>

            <ControlButton
              size={layout.buttonSize}
              active={fullscreen}
              showTooltip
              tooltipAlign="right"
              tooltip={fullscreen ? 'Salir de pantalla completa (F)' : 'Pantalla completa (F)'}
              onClick={handleToggleFullscreen}
            >
              {fullscreen ? (
                <ExitFullscreenIcon className={iconClass} />
              ) : (
                <FullscreenIcon className={iconClass} />
              )}
            </ControlButton>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div
      onMouseEnter={() => {
        onHoverChange?.(true);
        onActivity();
      }}
      onMouseLeave={() => {
        onHoverChange?.(false);
        onActivity();
      }}
      onMouseMove={onActivity}
      onPointerDown={onActivity}
      className={`fixed bottom-0 inset-x-0 z-30 transition-opacity duration-150 ${
        hasVideo
          ? 'bg-linear-to-t from-black/78 via-black/30 to-transparent pt-10 pb-[max(0.875rem,env(safe-area-inset-bottom))] px-3 sm:px-5'
          : 'px-3 sm:px-5 pb-[max(0.875rem,env(safe-area-inset-bottom))]'
      } ${showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
    >
      {dockContent}
    </div>
  );
}

export const PlayerControlBar = pure(PlayerControlBarInner);

interface ControlButtonProps {
  size: number;
  active?: boolean;
  showTooltip?: boolean;
  tooltipAlign?: 'center' | 'left' | 'right';
  tooltip: string;
  onClick: () => void;
  children: ComponentChildren;
}

function ControlButton({
  size,
  active = false,
  showTooltip = true,
  tooltipAlign = 'center',
  tooltip,
  onClick,
  children,
}: ControlButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={tooltip}
      style={{ width: `${size}px`, height: `${size}px` }}
      className={`group relative rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
        active
          ? 'bg-sky-400/18 hover:bg-sky-400/28 text-sky-300'
          : 'hover:bg-white/10 text-ink-btn hover:text-white'
      }`}
    >
      {children}
      {showTooltip && <TooltipLabel text={tooltip} align={tooltipAlign} />}
    </button>
  );
}

function TooltipLabel({
  text,
  align = 'center',
}: {
  text: string;
  align?: 'center' | 'left' | 'right';
}) {
  const posClass =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';
  return (
    <span
      className={`hidden md:block pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-75 absolute -top-9 ${posClass} px-2.5 py-1 rounded-md bg-surface border border-border-strong text-tiny font-medium text-ink-primary whitespace-nowrap shadow-lg z-50`}
    >
      {text}
    </span>
  );
}
