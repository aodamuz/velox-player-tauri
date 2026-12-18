import type { TargetedPointerEvent } from 'preact';
import { useMemo } from 'preact/hooks';
import {
  ConversionFormatGroup,
  ConversionFormatId,
  ConversionFormatOption,
  groupConversionFormats,
} from '../../converter';
import { ChevronRightIcon, ConvertIcon } from '../Icons';
import { pure } from '../pure';

interface ConvertSubmenuProps {
  open: boolean;
  label: string;
  formats: readonly ConversionFormatOption[];
  openLeft: boolean;
  openUpward: boolean;
  onPointerEnter: (e: TargetedPointerEvent<HTMLDivElement>) => void;
  onPointerLeave: (e: TargetedPointerEvent<HTMLDivElement>) => void;
  onOpen: () => void;
  onSelectFormat: (format: ConversionFormatId) => void;
  onPickOtherFile: () => void;
}

function ConvertSubmenuInner({
  open,
  label,
  formats,
  openLeft,
  openUpward,
  onPointerEnter,
  onPointerLeave,
  onOpen,
  onSelectFormat,
  onPickOtherFile,
}: ConvertSubmenuProps) {
  const formatGroups = useMemo(() => groupConversionFormats(formats), [formats]);
  const isOpen = open;

  return (
    <div
      className="relative"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <button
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
          className={`absolute ${openUpward ? 'bottom-0' : 'top-0'} ${
            openLeft ? 'right-[calc(100%-6px)] pr-2' : 'left-[calc(100%-6px)] pl-2'
          } z-50`}
        >
          <div
            role="menu"
            aria-label="Formatos de conversión"
            className="w-48 max-h-[min(20rem,calc(100vh-16px))] overflow-y-auto velox-scroll rounded-xl bg-surface border border-border-strong shadow-2xl py-1.5"
          >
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
                <span>Elegir otro archivo…</span>
              </button>
            </div>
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
      <div className="px-3.5 py-1 text-tiny font-semibold text-ink-subtle">{group.title}</div>
      {group.formats.map((fmt) => (
        <button
          key={fmt.id}
          type="button"
          role="menuitem"
          onClick={() => onSelectFormat(fmt.id)}
          className="w-full px-3.5 py-1.5 flex items-center justify-between text-left text-label text-ink-primary hover:bg-white/8 hover:text-white transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400"
        >
          <span>Convertir a {fmt.label}</span>
          <span className="text-tiny text-ink-subtle font-mono">.{fmt.extension}</span>
        </button>
      ))}
    </div>
  );
}
