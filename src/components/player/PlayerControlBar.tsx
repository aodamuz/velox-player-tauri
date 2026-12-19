import type { ComponentChildren, RefObject } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { PlaybackClock, useIsLongDuration, usePlaybackSeconds } from '../../playbackClock';
import type { PlayerAction } from '../../shortcuts';
import { formatDuration } from '../../shortcuts';
import type { RepeatMode } from '../../playerState';
import {
  CheckIcon,
  CompressorIcon,
  ConvertIcon,
  ExitFullscreenIcon,
  FolderOpenIcon,
  FullscreenIcon,
  HistoryIcon,
  LoopIcon,
  LoopOneIcon,
  MoreVerticalIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  SettingsIcon,
  ShuffleIcon,
  SpeakerIcon,
} from '../Icons';
import { pure } from '../pure';
import { computeControlBarLayout } from './controlBarLayout';
import { SeekBar } from './SeekBar';

const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

interface PlayerControlBarProps {
  hasVideo: boolean;
  isPlaying: boolean;
  playbackClock: PlaybackClock;
  volume: number;
  muted: boolean;
  compressorEnabled: boolean;
  speed: number;
  looping: boolean;
  repeatMode?: RepeatMode;
  shuffleEnabled?: boolean;
  fullscreen: boolean;
  drawerOpen: boolean;
  draggingSeek: boolean;
  draggingVolume: boolean;
  showControls: boolean;
  volBarRef: RefObject<HTMLDivElement | null>;
  onActivity: () => void;
  onHoverChange?: (hovering: boolean) => void;
  onMenuOpenChange?: (open: boolean) => void;
  onDragSeekChange: (dragging: boolean) => void;
  onDragVolumeChange: (dragging: boolean) => void;
  onSeekRatio: (ratio: number) => void;
  onVolumeAtClientX: (clientX: number, cachedRect?: DOMRect | null) => void;
  onAction: (action: PlayerAction) => void;
  onSelectSpeed: (speed: number) => void;
  onOpenConverter: () => void;
  onOpenSettings: () => void;
  onToggleShuffle?: () => void;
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
  repeatMode,
  shuffleEnabled = false,
  fullscreen,
  drawerOpen,
  draggingSeek,
  draggingVolume,
  showControls,
  volBarRef,
  onActivity,
  onHoverChange,
  onMenuOpenChange,
  onDragSeekChange,
  onDragVolumeChange,
  onSeekRatio,
  onVolumeAtClientX,
  onAction,
  onSelectSpeed,
  onOpenConverter,
  onOpenSettings,
  onToggleShuffle,
}: PlayerControlBarProps) {
  useLocale();
  const dockRef = useRef<HTMLDivElement | null>(null);
  const moreWrapRef = useRef<HTMLDivElement | null>(null);
  const volRectRef = useRef<DOMRect | null>(null);
  const draggingVolumeRef = useRef<boolean>(draggingVolume);
  draggingVolumeRef.current = draggingVolume;

  const [moreOpen, setMoreOpen] = useState<boolean>(false);
  const isLongDuration = useIsLongDuration(playbackClock);

  const setMenuOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setMoreOpen((prev) => {
        const value = typeof next === 'function' ? next(prev) : next;
        if (value !== prev) {
          onMenuOpenChange?.(value);
        }
        return value;
      });
    },
    [onMenuOpenChange],
  );

  // Close overflow menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (moreWrapRef.current && !moreWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [moreOpen, setMenuOpen]);

  // Measure the outer dock container width directly so layout adapts cleanly to ANY width.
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

  // Subtract conservative card horizontal border + max padding reserve (40px total).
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

  const handleToggleHistory = useCallback(() => {
    setMenuOpen(false);
    onAction({ type: 'ToggleHistory' });
  }, [onAction, setMenuOpen]);
  const handlePrevTrack = useCallback(() => onAction({ type: 'PrevTrack' }), [onAction]);
  const handleTogglePlayPause = useCallback(() => onAction({ type: 'TogglePlayPause' }), [onAction]);
  const handleNextTrack = useCallback(() => onAction({ type: 'NextTrack' }), [onAction]);
  const handleToggleMute = useCallback(() => onAction({ type: 'ToggleMute' }), [onAction]);
  const handleToggleCompressor = useCallback(() => onAction({ type: 'ToggleCompressor' }), [onAction]);
  const handleToggleLoop = useCallback(() => onAction({ type: 'ToggleLoop' }), [onAction]);
  const handleOpenFile = useCallback(() => {
    setMenuOpen(false);
    onAction({ type: 'OpenFile' });
  }, [onAction, setMenuOpen]);
  const handleOpenConverter = useCallback(() => {
    setMenuOpen(false);
    onOpenConverter();
  }, [onOpenConverter, setMenuOpen]);
  const handleOpenSettings = useCallback(() => {
    setMenuOpen(false);
    onOpenSettings();
  }, [onOpenSettings, setMenuOpen]);
  const handleToggleFullscreen = useCallback(() => onAction({ type: 'ToggleFullscreen' }), [onAction]);
  const handleToggleMore = useCallback(() => {
    onActivity();
    setMenuOpen((prev) => !prev);
  }, [onActivity, setMenuOpen]);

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
      aria-label={__('Volume')}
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

  const renderMoreMenu = (btnSize: number) => (
    <div ref={moreWrapRef} className="relative shrink-0">
      <ControlButton
        size={btnSize}
        active={moreOpen}
        showTooltip={layout.rows === 1 && !moreOpen}
        tooltipAlign="right"
        tooltip={__('More options')}
        ariaHasPopup="menu"
        ariaExpanded={moreOpen}
        onClick={handleToggleMore}
      >
        <MoreVerticalIcon className={iconClass} />
      </ControlButton>

      {moreOpen && (
        <div
          role="menu"
          aria-label={__('More options')}
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute right-0 bottom-full mb-3 w-64 max-w-[calc(100vw-2rem)] rounded-2xl bg-surface/97 border border-border-strong shadow-[0_20px_50px_rgba(0,0,0,0.65)] py-2 text-label text-ink-primary z-50"
        >
          {/* Playback speed presets */}
          <div className="px-3.5 pt-1 pb-2.5 border-b border-border-subtle">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-micro font-medium text-ink-soft">
                {__('Playback speed')}
              </span>
              <span className="font-mono text-micro text-sky-300 tabular-nums">
                {formatSpeed(speed)}
              </span>
            </div>
            <div className="grid grid-cols-6 gap-1">
              {SPEED_OPTIONS.map((preset) => {
                const selected = Math.abs(speed - preset) < 0.01;
                return (
                  <button
                    key={preset}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => onSelectSpeed(preset)}
                    className={`h-7 rounded-lg font-mono text-tiny tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      selected
                        ? 'bg-sky-400/22 text-sky-200 font-semibold'
                        : 'bg-white/[0.04] text-ink-soft hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {formatSpeed(preset)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Toggle rows */}
          <div className="py-1 border-b border-border-subtle">
            {(() => {
              const mode: RepeatMode = repeatMode ?? (looping ? 'one' : 'off');
              const isActive = mode !== 'off';
              const modeLabel =
                mode === 'one'
                  ? __('One')
                  : mode === 'all'
                    ? __('All')
                    : __('Off');
              return (
                <MenuItem
                  role="menuitemcheckbox"
                  checked={isActive}
                  icon={
                    mode === 'one' ? (
                      <LoopOneIcon className="size-4 text-sky-300 shrink-0" />
                    ) : (
                      <LoopIcon
                        className={`size-4 shrink-0 ${isActive ? 'text-sky-300' : 'text-ink-soft'}`}
                      />
                    )
                  }
                  label={__('Repeat')}
                  trailing={
                    <span className={`text-micro ${isActive ? 'text-sky-300' : 'text-ink-subtle'}`}>
                      {modeLabel}
                    </span>
                  }
                  onClick={handleToggleLoop}
                />
              );
            })()}
            {onToggleShuffle && (
              <MenuItem
                role="menuitemcheckbox"
                checked={shuffleEnabled}
                icon={
                  <ShuffleIcon
                    className={`size-4 shrink-0 ${shuffleEnabled ? 'text-sky-300' : 'text-ink-soft'}`}
                  />
                }
                label={__('Shuffle')}
                trailing={
                  <span
                    className={`text-micro ${shuffleEnabled ? 'text-sky-300' : 'text-ink-subtle'}`}
                  >
                    {shuffleEnabled ? __('On') : __('Off')}
                  </span>
                }
                onClick={onToggleShuffle}
              />
            )}
            <MenuItem
              role="menuitemcheckbox"
              checked={compressorEnabled}
              icon={<CompressorIcon className="size-4 text-ink-soft shrink-0" />}
              label={__('Volume leveler')}
              trailing={
                <span
                  className={`text-micro ${compressorEnabled ? 'text-sky-300' : 'text-ink-subtle'}`}
                >
                  {compressorEnabled ? __('On') : __('Off')}
                </span>
              }
              onClick={handleToggleCompressor}
            />
          </div>

          {/* File & navigation actions */}
          <div className="py-1 border-b border-border-subtle">
            <MenuItem
              icon={<HistoryIcon className={`size-4 shrink-0 ${drawerOpen ? 'text-sky-300' : 'text-ink-soft'}`} />}
              label={__('History')}
              trailing={drawerOpen ? <CheckIcon className="size-3.5 text-sky-300 shrink-0" /> : undefined}
              onClick={handleToggleHistory}
            />
            <MenuItem
              icon={<FolderOpenIcon className="size-4 text-ink-soft shrink-0" />}
              label={__('Open file…')}
              onClick={handleOpenFile}
            />
            <MenuItem
              icon={<ConvertIcon className="size-4 text-ink-soft shrink-0" />}
              label={__('Convert file')}
              onClick={handleOpenConverter}
            />
          </div>

          {/* Settings */}
          <div className="pt-1">
            <MenuItem
              icon={<SettingsIcon className="size-4 text-sky-400 shrink-0" />}
              label={__('Settings…')}
              onClick={handleOpenSettings}
            />
          </div>
        </div>
      )}
    </div>
  );

  const renderTransport = () => (
    <div className="flex items-center shrink-0" style={rowGapStyle}>
      <ControlButton
        size={layout.buttonSize}
        showTooltip={layout.rows === 1}
        tooltipAlign="left"
        tooltip={__('Previous (P)')}
        onClick={handlePrevTrack}
      >
        <PrevIcon className={iconClass} />
      </ControlButton>

      <button
        type="button"
        onClick={handleTogglePlayPause}
        aria-label={isPlaying ? __('Pause (Space)') : __('Play (Space)')}
        style={{ width: `${layout.playButtonSize}px`, height: `${layout.playButtonSize}px` }}
        className="group relative mx-0.5 rounded-full bg-white text-zinc-950 hover:bg-linear-to-br hover:from-[#ffd19c] hover:to-[#7be3ff] active:scale-[0.95] transition-all duration-150 flex items-center justify-center shrink-0 shadow-[0_6px_22px_rgba(0,0,0,0.45)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        {isPlaying ? (
          <PauseIcon className={iconClass} />
        ) : (
          <PlayIcon className={`${iconClass} translate-x-px`} />
        )}
        {layout.rows === 1 && (
          <TooltipLabel text={isPlaying ? __('Pause (Space)') : __('Play (Space)')} />
        )}
      </button>

      <ControlButton
        size={layout.buttonSize}
        showTooltip={layout.rows === 1}
        tooltip={__('Next (N)')}
        onClick={handleNextTrack}
      >
        <NextIcon className={iconClass} />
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
          {/* Row 1: Clock readout + Mute / Volume */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <PlaybackTimeReadout clock={playbackClock} compact className="ml-0.5" />
            <div className="flex items-center shrink-0" style={{ gap: `${Math.min(layout.gap, 3)}px` }}>
              <ControlButton
                size={row1BtnSize}
                active={muted}
                showTooltip={false}
                tooltip={muted ? __('Unmute (M)') : __('Mute (M)')}
                onClick={handleToggleMute}
              >
                <SpeakerIcon muted={muted} volume={volume} className={iconClass} />
              </ControlButton>
              {layout.showVolumeSlider && renderVolumeSlider()}
            </div>
          </div>

          {/* Row 2: Transport + Fullscreen + More (⋮) */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            {renderTransport()}
            <div className="flex items-center shrink-0" style={rowGapStyle}>
              <ControlButton
                size={layout.buttonSize}
                active={fullscreen}
                showTooltip={false}
                tooltip={fullscreen ? __('Exit fullscreen (F)') : __('Fullscreen (F)')}
                onClick={handleToggleFullscreen}
              >
                {fullscreen ? (
                  <ExitFullscreenIcon className={iconClass} />
                ) : (
                  <FullscreenIcon className={iconClass} />
                )}
              </ControlButton>
              {renderMoreMenu(layout.buttonSize)}
            </div>
          </div>
        </div>
      ) : (
        /* Streamlined single-row layout: Prev / Play / Next / Time  ···  Mute / Slider / Fullscreen / More (⋮) */
        <div className="flex items-center justify-between gap-4 min-h-10.5">
          <div className="flex items-center shrink-0" style={rowGapStyle}>
            {renderTransport()}
            <PlaybackTimeReadout
              clock={playbackClock}
              compact={layout.compactTime}
              className="ml-2"
            />
          </div>

          <div className="flex items-center shrink-0" style={rowGapStyle}>
            <div className="flex items-center shrink-0" style={{ gap: `${Math.min(layout.gap, 3)}px` }}>
              <ControlButton
                size={layout.buttonSize}
                active={muted}
                showTooltip
                tooltip={muted ? __('Unmute (M)') : __('Mute (M)')}
                onClick={handleToggleMute}
              >
                <SpeakerIcon muted={muted} volume={volume} className={iconClass} />
              </ControlButton>

              {layout.showVolumeSlider && renderVolumeSlider()}
            </div>

            <ControlButton
              size={layout.buttonSize}
              active={fullscreen}
              showTooltip
              tooltip={fullscreen ? __('Exit fullscreen (F)') : __('Fullscreen (F)')}
              onClick={handleToggleFullscreen}
            >
              {fullscreen ? (
                <ExitFullscreenIcon className={iconClass} />
              ) : (
                <FullscreenIcon className={iconClass} />
              )}
            </ControlButton>

            {renderMoreMenu(layout.buttonSize)}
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

interface MenuItemProps {
  role?: 'menuitem' | 'menuitemcheckbox';
  checked?: boolean;
  icon: ComponentChildren;
  label: string;
  trailing?: ComponentChildren;
  onClick: () => void;
}

function MenuItem({
  role = 'menuitem',
  checked,
  icon,
  label,
  trailing,
  onClick,
}: MenuItemProps) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === 'menuitemcheckbox' ? checked : undefined}
      onClick={onClick}
      className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-label text-ink-primary hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
    >
      <span className="flex items-center gap-2.5 min-w-0">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      {trailing && <span className="shrink-0">{trailing}</span>}
    </button>
  );
}

interface ControlButtonProps {
  size: number;
  active?: boolean;
  showTooltip?: boolean;
  tooltipAlign?: 'center' | 'left' | 'right';
  tooltip: string;
  ariaHasPopup?: 'menu';
  ariaExpanded?: boolean;
  onClick: () => void;
  children: ComponentChildren;
}

function ControlButton({
  size,
  active = false,
  showTooltip = true,
  tooltipAlign = 'center',
  tooltip,
  ariaHasPopup,
  ariaExpanded,
  onClick,
  children,
}: ControlButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={tooltip}
      aria-haspopup={ariaHasPopup}
      aria-expanded={ariaExpanded}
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
