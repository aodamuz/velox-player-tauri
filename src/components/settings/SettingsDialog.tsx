import { useEffect, useMemo, useRef } from 'preact/hooks';
import {
  __,
  detectSystemLocale,
  getLocaleDisplayName,
  getLocaleOptions,
} from '../../localization';
import { useLocale } from '../../modules/useLocale';
import {
  ChevronDownIcon,
  CloseIcon,
  GlobeIcon,
  KeyboardIcon,
  RefreshIcon,
  SettingsIcon,
} from '../Icons';
import { pure } from '../pure';

export interface SettingsDialogProps {
  open: boolean;
  keepAwake: boolean;
  compressorEnabled: boolean;
  onSelectLocale: (locale: string) => void;
  onToggleKeepAwake: () => void;
  onToggleCompressor: () => void;
  onCheckUpdates: () => void;
  onClose: () => void;
}

function SettingsDialogInner({
  open,
  keepAwake,
  compressorEnabled,
  onSelectLocale,
  onToggleKeepAwake,
  onToggleCompressor,
  onCheckUpdates,
  onClose,
}: SettingsDialogProps) {
  const activeLocale = useLocale();
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const localeOptions = useMemo(() => getLocaleOptions(), [open, activeLocale]);
  const systemLocale = useMemo(() => detectSystemLocale(), [open]);
  const systemLanguageName = useMemo(() => getLocaleDisplayName(systemLocale), [systemLocale]);

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="presentation"
      onClick={onClose}
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed inset-0 z-50 bg-black/72 flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="velox-settings-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[min(90vh,44rem)] rounded-2xl bg-surface border border-border-strong shadow-2xl flex flex-col overflow-hidden text-ink-primary"
      >
        <header className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-4 shrink-0">
          <h2
            id="velox-settings-title"
            className="text-base font-semibold text-ink-bright flex items-center gap-2 min-w-0"
          >
            <SettingsIcon className="size-4 text-sky-400 shrink-0" />
            <span className="truncate">{__('Settings')}</span>
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={__('Close settings')}
            className="size-8 rounded-lg flex items-center justify-center text-ink-soft hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <CloseIcon className="size-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto velox-scroll px-5 py-4 space-y-5">
          {/* Language section */}
          <section aria-labelledby="velox-language-heading" className="space-y-2">
            <div className="rounded-xl px-3.5 py-3 bg-canvas/55 border border-border-subtle flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <GlobeIcon className="size-4 text-sky-400 shrink-0" />
                <div className="min-w-0">
                  <label
                    id="velox-language-heading"
                    htmlFor="velox-language-select"
                    className="block text-caption font-medium text-ink-primary"
                  >
                    {__('Language')}
                  </label>
                  <p className="text-tiny text-ink-subtle leading-snug">
                    {__('Choose the display language.')}
                  </p>
                </div>
              </div>

              <div className="relative shrink-0 min-w-36">
                <select
                  id="velox-language-select"
                  value={activeLocale}
                  onChange={(e) => onSelectLocale(e.currentTarget.value)}
                  className="w-full appearance-none rounded-lg bg-surface border border-border-strong pl-3 pr-8 py-1.5 text-caption font-medium text-ink-primary hover:border-sky-400/50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  {localeOptions.map((opt) => (
                    <option key={opt.code} value={opt.code} className="bg-surface text-ink-primary">
                      {opt.name}
                    </option>
                  ))}
                </select>
                <ChevronDownIcon className="pointer-events-none size-3.5 text-ink-soft absolute right-2.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            {activeLocale !== systemLocale && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => onSelectLocale(systemLocale)}
                  className="text-tiny font-medium text-sky-300 hover:text-sky-200 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-md px-1.5 py-0.5"
                >
                  {__('System language (:lang)', { lang: systemLanguageName })}
                </button>
              </div>
            )}
          </section>

          {/* Playback & display preferences */}
          <section
            aria-labelledby="velox-playback-prefs-heading"
            className="pt-4 border-t border-border-subtle space-y-2.5"
          >
            <h3
              id="velox-playback-prefs-heading"
              className="text-caption font-semibold text-ink-primary"
            >
              {__('Playback & display')}
            </h3>

            <button
              type="button"
              role="switch"
              aria-checked={keepAwake}
              onClick={onToggleKeepAwake}
              className="w-full rounded-xl px-3.5 py-2.5 bg-canvas/55 border border-border-subtle hover:border-border-strong flex items-center justify-between gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <span className="min-w-0">
                <span className="block text-caption font-medium text-ink-primary">
                  {__('Keep screen awake')}
                </span>
                <span className="block text-tiny text-ink-subtle leading-snug">
                  {__('Prevent the display from turning off during playback.')}
                </span>
              </span>
              <span
                aria-hidden="true"
                className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
                  keepAwake ? 'bg-sky-400' : 'bg-white/15'
                }`}
              >
                <span
                  className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform ${
                    keepAwake ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={compressorEnabled}
              onClick={onToggleCompressor}
              className="w-full rounded-xl px-3.5 py-2.5 bg-canvas/55 border border-border-subtle hover:border-border-strong flex items-center justify-between gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <span className="min-w-0">
                <span className="block text-caption font-medium text-ink-primary">
                  {__('Volume leveler')}
                </span>
                <span className="block text-tiny text-ink-subtle leading-snug">
                  {__('Balance quiet and loud audio passages automatically.')}
                </span>
              </span>
              <span
                aria-hidden="true"
                className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
                  compressorEnabled ? 'bg-sky-400' : 'bg-white/15'
                }`}
              >
                <span
                  className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform ${
                    compressorEnabled ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </button>
          </section>

          {/* Keyboard shortcuts guide */}
          <section
            aria-labelledby="velox-shortcuts-heading"
            className="pt-4 border-t border-border-subtle space-y-2.5"
          >
            <h3
              id="velox-shortcuts-heading"
              className="text-caption font-semibold text-ink-primary flex items-center gap-2"
            >
              <KeyboardIcon className="size-4 text-sky-400 shrink-0" />
              <span>{__('Keyboard shortcuts')}</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {(
                [
                  ['Space / K', __('Play / Pause')],
                  ['← / →', __('Seek ±5s')],
                  ['J / L', __('Seek ±10s')],
                  ['0 – 9', __('Jump to 0–90%')],
                  [', / .', __('Frame step')],
                  ['↑ / ↓', __('Volume')],
                  ['M', __('Mute / Unmute')],
                  ['[ / ]', __('Playback speed')],
                  ['Backspace', __('Reset speed')],
                  ['N / P', __('Next / Previous track')],
                  ['R', __('Cycle repeat mode')],
                  ['H', __('History & Queue')],
                  ['C', __('Volume leveler')],
                  ['F / F11', __('Fullscreen')],
                  ['O / Ctrl+O', __('Open file')],
                ] as const
              ).map(([keys, label]) => (
                <div
                  key={keys}
                  className="rounded-lg px-2.5 py-1.5 bg-canvas/55 border border-border-subtle flex items-center justify-between gap-2 min-w-0"
                >
                  <span className="text-tiny text-ink-soft truncate">{label}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/10 font-mono text-[10px] font-medium text-ink-primary whitespace-nowrap shrink-0">
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          </section>

          {/* Updates */}
          <section className="pt-4 border-t border-border-subtle flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-caption font-semibold text-ink-primary">{__('Updates')}</p>
              <p className="text-tiny text-ink-subtle leading-snug">
                {__('Current version :version', { version: `v${__APP_VERSION__}` })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onCheckUpdates();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-caption font-medium text-ink-primary hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <RefreshIcon className="size-3.5" />
              <span>{__('Check for updates…')}</span>
            </button>
          </section>
        </div>

        <footer className="px-5 py-3 border-t border-border-subtle flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-caption font-semibold bg-white/10 text-ink-primary hover:bg-white/16 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {__('Close')}
          </button>
        </footer>
      </div>
    </div>
  );
}

export const SettingsDialog = pure(SettingsDialogInner);
