import { useEffect, useRef, useState } from 'preact/hooks';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import { pure } from '../pure';

export interface ActiveErrorState {
  title: string;
  detail: string;
}

interface ErrorBannerProps {
  error: ActiveErrorState;
  hasBottomBar: boolean;
  onDismiss: () => void;
}

function ErrorBannerInner({ error, hasBottomBar, onDismiss }: ErrorBannerProps) {
  useLocale();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [error.title, error.detail]);

  const handleCopy = () => {
    const text = `${error.title}\n${error.detail}`;
    if (!navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  return (
    <section
      role="alert"
      aria-live="assertive"
      className={`fixed left-1/2 -translate-x-1/2 z-50 w-[min(560px,calc(100vw-24px))] rounded-panel border border-rose-500/40 bg-surface/96 backdrop-blur-md px-4 py-3 shadow-2xl ${
        hasBottomBar ? 'bottom-24' : 'bottom-6'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-caption font-semibold text-rose-300 leading-snug">
            {error.title}
          </h2>
          <p className="mt-1 text-micro font-mono text-ink-control/90 break-words whitespace-pre-wrap select-text max-h-28 overflow-y-auto velox-scroll">
            {error.detail}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-8 px-2.5 rounded-lg border border-border-strong bg-panel text-micro font-medium text-ink-btn hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {copied ? __('Copied') : __('Copy')}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={__('Close error')}
            className="min-h-8 px-2.5 rounded-lg border border-border-strong bg-panel text-micro font-medium text-ink-btn hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {__('Close')}
          </button>
        </div>
      </div>
    </section>
  );
}

export const ErrorBanner = pure(ErrorBannerInner);
