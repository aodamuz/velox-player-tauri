import type { TargetedPointerEvent } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import {
  __,
  detectSystemLocale,
  getLocaleDisplayName,
  getLocaleOptions,
} from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { ChevronRightIcon, GlobeIcon } from '../Icons';
import { pure } from '../pure';
import { useFloatingSubmenu } from './useFloatingSubmenu';

interface LanguageSubmenuProps {
  open: boolean;
  onPointerEnter: (e: TargetedPointerEvent<HTMLDivElement>) => void;
  onPointerLeave: (e: TargetedPointerEvent<HTMLDivElement>) => void;
  onToggle: () => void;
  onCloseSubmenu?: () => void;
  onSelectLocale: (locale: string) => void;
}

function LanguageSubmenuInner({
  open,
  onPointerEnter,
  onPointerLeave,
  onToggle,
  onCloseSubmenu,
  onSelectLocale,
}: LanguageSubmenuProps) {
  const activeLocale = useLocale();
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const options = useMemo(() => getLocaleOptions(), [open, activeLocale]);
  const systemLocale = useMemo(() => detectSystemLocale(), [open]);

  const floating = useFloatingSubmenu({
    open,
    anchorRef,
    panelRef,
    fallbackWidth: 216,
    fallbackHeight: 240,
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
          <GlobeIcon className="size-4 shrink-0 text-sky-400" />
          <span className="truncate">{__('Language')}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          <span className="font-mono text-tiny text-ink-subtle uppercase">{activeLocale}</span>
          <ChevronRightIcon className="size-3.5 text-ink-soft" />
        </span>
      </button>

      {open && (
        <div
          ref={panelRef}
          role="menu"
          aria-label={__('Language options')}
          data-submenu-placement={floating.placement}
          style={{
            left: `${floating.left}px`,
            top: `${floating.top}px`,
            maxWidth: `${floating.maxWidth}px`,
            maxHeight: `${Math.min(320, floating.maxHeight)}px`,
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

          {options.map((opt) => {
            const active = activeLocale === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => onSelectLocale(opt.code)}
                className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left text-label text-ink-primary hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="min-w-0 truncate">{opt.name}</span>
                  <span className="font-mono text-tiny text-ink-subtle uppercase shrink-0">
                    {opt.code}
                  </span>
                </span>
                {active && <span className="text-sky-400 font-semibold text-micro shrink-0">✓</span>}
              </button>
            );
          })}

          <div className="mt-1 pt-1 border-t border-border-subtle">
            <button
              type="button"
              role="menuitem"
              onClick={() => onSelectLocale(systemLocale)}
              className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left text-label text-sky-300 hover:bg-white/8 hover:text-sky-200 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
            >
              <span className="min-w-0 truncate">
                {__('Use system language')}
              </span>
              <span className="text-tiny text-ink-subtle shrink-0">
                {getLocaleDisplayName(systemLocale)}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export const LanguageSubmenu = pure(LanguageSubmenuInner);
