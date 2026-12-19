import type { TargetedKeyboardEvent } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { TrashIcon } from '../Icons';
import { pure } from '../pure';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function ConfirmDialogInner({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useLocale();
  const resolvedCancelLabel = cancelLabel ?? __('Cancel');
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousActiveRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    previousActiveRef.current = document.activeElement as HTMLElement | null;
    const rafId = window.requestAnimationFrame(() => {
      cancelBtnRef.current?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      previousActiveRef.current?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  const handleKeyDown = (e: TargetedKeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();

    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
      return;
    }

    if (e.key === 'Tab' && dialogRef.current) {
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div
      onClick={onCancel}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className="fixed inset-0 z-60 bg-black/65 flex items-center justify-center p-4"
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="velox-confirm-title"
        aria-describedby="velox-confirm-desc"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-surface border border-border-strong shadow-2xl p-5 text-ink-primary focus:outline-none"
      >
        <div className="flex items-start gap-3">
          <span className="size-10 rounded-xl bg-rose-500/15 border border-rose-400/25 text-rose-300 flex items-center justify-center shrink-0">
            <TrashIcon className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2
              id="velox-confirm-title"
              className="text-base font-semibold tracking-[-0.01em] text-ink-bright text-balance"
            >
              {title}
            </h2>
            <p
              id="velox-confirm-desc"
              className="mt-1.5 text-caption text-ink-soft leading-relaxed"
            >
              {description}
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="min-h-10 px-4 py-2 rounded-xl bg-white/[0.06] border border-border-strong text-label font-medium text-ink-primary hover:bg-white/[0.11] hover:text-white transition-colors duration-75 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {resolvedCancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-10 px-4 py-2 rounded-xl bg-rose-500 text-white text-label font-semibold hover:bg-rose-400 transition-colors duration-75 whitespace-nowrap cursor-pointer shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export const ConfirmDialog = pure(ConfirmDialogInner);
