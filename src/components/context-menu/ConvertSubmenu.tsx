import type { TargetedPointerEvent } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import {
  ConversionFormatGroup,
  ConversionFormatId,
  ConversionFormatOption,
  groupConversionFormats,
} from '../../converter';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { ChevronRightIcon, ConvertIcon } from '../Icons';
import { pure } from '../pure';
import { useFloatingSubmenu } from './useFloatingSubmenu';

interface ConvertSubmenuProps {
  open: boolean;
  label: string;
  formats: readonly ConversionFormatOption[];
  openLeft?: boolean;
  openUpward?: boolean;
  onPointerEnter: (e: TargetedPointerEvent<HTMLDivElement>) => void;
  onPointerLeave: (e: TargetedPointerEvent<HTMLDivElement>) => void;
  onOpen: () => void;
  onCloseSubmenu?: () => void;
  onSelectFormat: (format: ConversionFormatId) => void;
  onPickOtherFile: () => void;
}

function ConvertSubmenuInner({
  open,
  label,
  formats,
  onPointerEnter,
  onPointerLeave,
  onOpen,
  onCloseSubmenu,
  onSelectFormat,
  onPickOtherFile,
}: ConvertSubmenuProps) {
  useLocale();
  const formatGroups = useMemo(() => groupConversionFormats(formats), [formats]);
  const isOpen = open;
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const floating = useFloatingSubmenu({
    open: isOpen,
    anchorRef,
    panelRef,
    fallbackWidth: 192,
    fallbackHeight: 260,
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
        aria-expanded={isOpen}
        onClick={onOpen}
        className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left transition-colors whitespace-nowrap hover:bg-white/8 hover:text-white text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <ConvertIcon className="size-4 shrink-0 text-sky-400" />
          <span className="truncate">{label}</span>
        </span>
        <ChevronRightIcon className="size-3.5 shrink-0 text-ink-soft" />
      </button>

      {isOpen && (
        <div
          ref={panelRef}
          role="menu"
          aria-label={__('Conversion formats')}
          data-submenu-placement={floating.placement}
          style={{
            left: `${floating.left}px`,
            top: `${floating.top}px`,
            maxWidth: `${floating.maxWidth}px`,
            maxHeight: `${Math.min(320, floating.maxHeight)}px`,
          }}
          className="fixed z-60 w-48 overflow-y-auto overflow-x-hidden velox-scroll rounded-xl bg-surface border border-border-strong shadow-2xl py-1.5"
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
          {formatGroups.map((group, idx) => (
            <FormatGroupSection
              key={group.kind}
              group={group}
              divided={idx > 0}
              onSelectFormat={onSelectFormat}
            />
          ))}
          <div className={formatGroups.length > 0 ? 'mt-1 pt-1 border-t border-border-subtle' : ''}>
            <button
              type="button"
              role="menuitem"
              onClick={onPickOtherFile}
              className="w-full px-3.5 py-1.5 flex items-center justify-between text-left text-label text-sky-300 hover:bg-white/8 hover:text-sky-200 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
            >
              <span className="min-w-0 truncate">{__('Choose another file…')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export const ConvertSubmenu = pure(ConvertSubmenuInner);

interface FormatGroupSectionProps {
  group: ConversionFormatGroup;
  divided: boolean;
  onSelectFormat: (format: ConversionFormatId) => void;
}

function FormatGroupSection({ group, divided, onSelectFormat }: FormatGroupSectionProps) {
  return (
    <div className={divided ? 'mt-1 pt-1 border-t border-border-subtle' : ''}>
      <div className="px-3.5 py-1 text-tiny font-semibold text-ink-subtle">{__(group.title)}</div>
      {group.formats.map((fmt) => (
        <button
          key={fmt.id}
          type="button"
          role="menuitem"
          onClick={() => onSelectFormat(fmt.id)}
          className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left text-label text-ink-primary hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
        >
          <span className="min-w-0 truncate">{__('Convert to :format', { format: fmt.label })}</span>
          <span className="text-tiny text-ink-subtle font-mono shrink-0">.{fmt.extension}</span>
        </button>
      ))}
    </div>
  );
}
