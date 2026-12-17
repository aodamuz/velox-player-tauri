import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  ConversionFormatGroup,
  ConversionFormatId,
  ConversionFormatOption,
  groupConversionFormats,
} from '../../converter';
import { ChevronRightIcon, ConvertIcon } from '../Icons';

interface ConvertSubmenuProps {
  label: string;
  formats: readonly ConversionFormatOption[];
  openLeft: boolean;
  openUpward: boolean;
  resetKey: string;
  onSelectFormat: (format: ConversionFormatId) => void;
}

export function ConvertSubmenu({
  label,
  formats,
  openLeft,
  openUpward,
  resetKey,
  onSelectFormat,
}: ConvertSubmenuProps) {
  const [open, setOpen] = useState(false);

  const formatGroups = useMemo(() => groupConversionFormats(formats), [formats]);
  const canConvert = formatGroups.length > 0;

  useEffect(() => {
    setOpen(false);
  }, [resetKey]);

  return (
    <div
      className="relative"
      onMouseEnter={() => {
        if (canConvert) setOpen(true);
      }}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!canConvert}
        onClick={() => {
          if (canConvert) setOpen(true);
        }}
        className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400 ${
          canConvert
            ? 'hover:bg-white/8 hover:text-white text-ink-primary'
            : 'text-ink-subtle/60 cursor-not-allowed'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <ConvertIcon className="size-4 shrink-0 text-sky-400" />
          <span className="truncate">{label}</span>
        </span>
        <ChevronRightIcon className="size-3.5 shrink-0 text-ink-soft" />
      </button>

      {canConvert && open && (
        <div
          role="menu"
          aria-label="Formatos de conversión"
          className={`absolute ${openUpward ? 'bottom-0' : 'top-0'} ${
            openLeft ? 'right-full mr-1.5' : 'left-full ml-1.5'
          } w-46 max-h-80 overflow-y-auto velox-scroll rounded-xl bg-surface border border-border-strong shadow-2xl py-1.5 z-50`}
        >
          {formatGroups.map((group, idx) => (
            <FormatGroupSection
              key={group.kind}
              group={group}
              divided={idx > 0}
              onSelectFormat={onSelectFormat}
            />
          ))}
        </div>
      )}
    </div>
  );
}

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
