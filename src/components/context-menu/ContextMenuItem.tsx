import type { ComponentChildren } from 'preact';

export type ContextMenuItemTone = 'default' | 'danger';

export interface ContextMenuItemProps {
  icon: ComponentChildren;
  label: string;
  onSelect: () => void;
  tone?: ContextMenuItemTone;
  divided?: boolean;
}

const TONE_CLASSES: Record<ContextMenuItemTone, string> = {
  default: 'hover:bg-white/8 hover:text-white',
  danger: 'text-rose-300 hover:bg-rose-500/15 hover:text-rose-200',
};

export function ContextMenuItem({
  icon,
  label,
  onSelect,
  tone = 'default',
  divided = false,
}: ContextMenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onSelect}
      className={`w-full px-3.5 py-2 flex items-center gap-2.5 text-left transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400 ${
        TONE_CLASSES[tone]
      } ${divided ? 'border-t border-border-subtle mt-1 pt-2' : ''}`}
    >
      <span className="size-4 shrink-0 flex items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}
