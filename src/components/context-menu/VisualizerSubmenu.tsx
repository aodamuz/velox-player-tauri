import type { TargetedPointerEvent } from 'preact';
import { useRef } from 'preact/hooks';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { ChevronRightIcon, MusicNoteIcon } from '../Icons';
import { pure } from '../pure';
import {
  PaletteId,
  SENSITIVITY_OPTIONS,
  SensitivityId,
  VISUALIZER_MODES,
  VISUALIZER_PALETTE_META,
  VisualizerMode,
} from '../visualizer/visualizerOptions';
import { useFloatingSubmenu } from './useFloatingSubmenu';

interface VisualizerSubmenuProps {
  open: boolean;
  mode: VisualizerMode;
  palette: PaletteId;
  sensitivity: SensitivityId;
  openLeft?: boolean;
  openUpward?: boolean;
  onPointerEnter: (e: TargetedPointerEvent<HTMLDivElement>) => void;
  onPointerLeave: (e: TargetedPointerEvent<HTMLDivElement>) => void;
  onToggle: () => void;
  onCloseSubmenu?: () => void;
  onSelectMode: (mode: VisualizerMode) => void;
  onSelectPalette: (palette: PaletteId) => void;
  onSelectSensitivity: (sensitivity: SensitivityId) => void;
}

const PALETTE_IDS: PaletteId[] = ['cobalt', 'amber', 'spectral', 'emerald', 'crimson', 'platinum'];

function VisualizerSubmenuInner({
  open,
  mode,
  palette,
  sensitivity,
  onPointerEnter,
  onPointerLeave,
  onToggle,
  onCloseSubmenu,
  onSelectMode,
  onSelectPalette,
  onSelectSensitivity,
}: VisualizerSubmenuProps) {
  useLocale();
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const floating = useFloatingSubmenu({
    open,
    anchorRef,
    panelRef,
    fallbackWidth: 216,
    fallbackHeight: 384,
  });

  return (
    <div
      className="relative"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <button
        ref={anchorRef}
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
        className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left text-ink-primary hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <MusicNoteIcon className="size-4 shrink-0 text-sky-400" />
          <span className="truncate">{__('3D Visualizer')}</span>
        </span>
        <ChevronRightIcon className="size-3.5 shrink-0 text-ink-soft" />
      </button>

      {open && (
        <div
          ref={panelRef}
          role="menu"
          aria-label={__('3D visualizer options')}
          data-submenu-placement={floating.placement}
          style={{
            left: `${floating.left}px`,
            top: `${floating.top}px`,
            maxWidth: `${floating.maxWidth}px`,
            maxHeight: `${Math.min(384, floating.maxHeight)}px`,
          }}
          className="fixed z-60 w-54 overflow-y-auto overflow-x-hidden velox-scroll rounded-xl bg-surface border border-border-strong shadow-2xl py-1.5"
        >
          {floating.placement === 'overlay' && onCloseSubmenu && (
            <button
              type="button"
              role="menuitem"
              onClick={onCloseSubmenu}
              className="w-full px-3.5 py-2 mb-1 border-b border-border-subtle flex items-center gap-2 text-left text-label font-medium text-sky-300 hover:bg-white/8 hover:text-sky-200 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
            >
              <ChevronRightIcon className="size-3.5 shrink-0 rotate-180" />
              <span className="min-w-0 truncate">{__('Back')}</span>
            </button>
          )}
          {/* Shapes / Modes */}
          <div className="px-3.5 py-1 text-tiny font-semibold text-ink-subtle">{__('Shape & scene')}</div>
          {VISUALIZER_MODES.map((m) => {
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => onSelectMode(m.id)}
                className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left text-label text-ink-primary hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
              >
                <span className="min-w-0 truncate">{__(m.label)}</span>
                {active && <span className="text-sky-400 font-semibold text-micro shrink-0">✓</span>}
              </button>
            );
          })}

          {/* Palettes */}
          <div className="mt-1 pt-1 border-t border-border-subtle">
            <div className="px-3.5 py-1 text-tiny font-semibold text-ink-subtle">{__('Color palette')}</div>
            {PALETTE_IDS.map((pid) => {
              const cfg = VISUALIZER_PALETTE_META[pid];
              const active = palette === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => onSelectPalette(pid)}
                  className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left text-label text-ink-primary hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className="size-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: cfg.swatchHex }}
                    />
                    <span className="min-w-0 truncate">{__(cfg.label)}</span>
                  </span>
                  {active && <span className="text-sky-400 font-semibold text-micro shrink-0">✓</span>}
                </button>
              );
            })}
          </div>

          {/* Sensitivity */}
          <div className="mt-1 pt-1 border-t border-border-subtle">
            <div className="px-3.5 py-1 text-tiny font-semibold text-ink-subtle">{__('Sensitivity')}</div>
            {SENSITIVITY_OPTIONS.map((opt) => {
              const active = sensitivity === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => onSelectSensitivity(opt.id)}
                  className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left text-label text-ink-primary hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
                >
                  <span className="min-w-0 truncate">{__(opt.label)}</span>
                  {active && <span className="text-sky-400 font-semibold text-micro shrink-0">✓</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export const VisualizerSubmenu = pure(VisualizerSubmenuInner);
