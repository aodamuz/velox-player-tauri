import { formatBytes } from '../../converter';
import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import {
  formatRelativeCheckTime,
  formatVersionLabel,
  type UpdaterSnapshot,
} from '../../updaterLogic';
import { CheckIcon, CloseIcon, DownloadIcon, RefreshIcon } from '../Icons';
import { pure } from '../pure';

export interface UpdatePanelProps {
  snapshot: UpdaterSnapshot;
  hasBottomBar: boolean;
  onCheckNow: () => void;
  onInstall: () => void;
  onDismiss: () => void;
}

function UpdatePanelInner({
  snapshot,
  hasBottomBar,
  onCheckNow,
  onInstall,
  onDismiss,
}: UpdatePanelProps) {
  useLocale();
  const { status } = snapshot;
  const isBusy = status === 'checking' || status === 'downloading' || status === 'installing';
  const isDownloading = status === 'downloading';
  const isIndeterminate = status === 'checking' || status === 'installing';
  const pct = Math.round(Math.min(1, Math.max(0, snapshot.progress)) * 100);
  const currentLabel = formatVersionLabel(snapshot.currentVersion);
  const nextLabel = snapshot.availableVersion ? formatVersionLabel(snapshot.availableVersion) : null;
  const relativeLastCheck = formatRelativeCheckTime(snapshot.lastCheckedAt, Date.now());

  const title = (() => {
    switch (status) {
      case 'checking':
        return __('Checking for updates…');
      case 'up-to-date':
        return __('Velox is up to date');
      case 'available':
        return nextLabel ? __('New version :version', { version: nextLabel }) : __('Update available');
      case 'downloading':
        return nextLabel ? __('Downloading :version', { version: nextLabel }) : __('Downloading update');
      case 'installing':
        return __('Installing update…');
      case 'unconfigured':
        return __('Update signature pending');
      case 'unsupported':
        return __('Updater is desktop only');
      case 'error':
        return __('Could not update');
      default:
        return __('Updates');
    }
  })();

  const icon = (() => {
    if (status === 'checking' || status === 'installing') {
      return (
        <span
          aria-hidden="true"
          className="size-4 rounded-full border-2 border-sky-400/30 border-t-sky-400 animate-spin shrink-0"
        />
      );
    }
    if (status === 'up-to-date') {
      return <CheckIcon className="size-4 text-emerald-400 shrink-0" />;
    }
    if (status === 'available' || status === 'downloading') {
      return <DownloadIcon className="size-4 text-sky-400 shrink-0" />;
    }
    if (status === 'error') {
      return <CloseIcon className="size-4 text-rose-400 shrink-0" />;
    }
    return <RefreshIcon className="size-4 text-amber-300 shrink-0" />;
  })();

  const accentBorder =
    status === 'error'
      ? 'border-rose-500/35'
      : status === 'available' || status === 'downloading'
        ? 'border-sky-400/35'
        : status === 'up-to-date'
          ? 'border-emerald-400/30'
          : 'border-border-strong';

  const iconBoxStyle =
    status === 'error'
      ? 'bg-rose-500/12 border-rose-500/25'
      : status === 'up-to-date'
        ? 'bg-emerald-500/12 border-emerald-400/25'
        : status === 'unconfigured' || status === 'unsupported'
          ? 'bg-amber-500/12 border-amber-400/25'
          : 'bg-sky-400/12 border-sky-400/25';

  const showBytes = isDownloading && snapshot.downloadedBytes > 0;
  const bodyMessage =
    status === 'available'
      ? snapshot.releaseNotes || __('A new signed version is ready to install.')
      : snapshot.message;

  return (
    <section
      role={status === 'error' ? 'alert' : 'status'}
      aria-live={status === 'error' ? 'assertive' : 'polite'}
      aria-label={__('Velox Player updates')}
      onContextMenu={(e) => e.stopPropagation()}
      className={`fixed inset-x-4 sm:left-auto sm:right-4 sm:w-88 z-40 rounded-2xl bg-surface/96 border ${accentBorder} shadow-2xl p-4 text-ink-primary transition-all duration-150 ${
        hasBottomBar ? 'bottom-24' : 'bottom-5'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <span
            className={`mt-0.5 size-8 rounded-xl border flex items-center justify-center shrink-0 ${iconBoxStyle}`}
          >
            {icon}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-label font-semibold text-ink-bright leading-snug truncate">
              {title}
            </h2>
            <p className="mt-0.5 font-mono text-tiny text-ink-subtle tabular-nums truncate">
              {status === 'available' && nextLabel
                ? `${currentLabel} → ${nextLabel}`
                : status === 'up-to-date'
                  ? __('Current version :version', { version: currentLabel })
                  : relativeLastCheck
                    ? __(':version · Checked :time', { version: currentLabel, time: relativeLastCheck })
                    : __('Current version :version', { version: currentLabel })}
            </p>
          </div>
        </div>

        {!isDownloading && status !== 'installing' && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={__('Close updates panel')}
            className="size-7 rounded-lg flex items-center justify-center text-ink-subtle hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <CloseIcon className="size-3.5" />
          </button>
        )}
      </div>

      {bodyMessage && status !== 'downloading' && status !== 'installing' && (
        <p
          className={`mt-3 text-micro leading-relaxed break-words max-h-24 overflow-y-auto velox-scroll ${
            status === 'error' ? 'text-rose-200' : 'text-ink-soft'
          }`}
        >
          {bodyMessage}
        </p>
      )}

      {(isDownloading || status === 'installing') && (
        <div className="mt-3 space-y-2 rounded-xl border border-border-subtle bg-panel p-3">
          <div className="flex items-center justify-between gap-2 text-micro">
            <span className="text-ink-primary font-medium truncate">
              {snapshot.message || __('Downloading…')}
            </span>
            <span className="font-mono text-sky-300 tabular-nums shrink-0">
              {isIndeterminate && status !== 'installing' ? '…' : `${pct}%`}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={__('Update download progress')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1.5 w-full rounded-full bg-track overflow-hidden"
          >
            <div
              className={`h-full rounded-full bg-sky-400 transition-[width] duration-150 ${
                status === 'installing' ? 'animate-pulse' : ''
              }`}
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>
          {showBytes && (
            <p className="font-mono text-tiny text-ink-subtle tabular-nums">
              {formatBytes(snapshot.downloadedBytes)}
              {snapshot.totalBytes > 0 ? ` / ${formatBytes(snapshot.totalBytes)}` : ''}
            </p>
          )}
        </div>
      )}

      {!isBusy && (
        <div className="mt-3.5 flex items-center justify-end gap-2">
          {status === 'available' ? (
            <>
              <button
                type="button"
                onClick={onDismiss}
                className="min-h-8.5 px-3 py-1.5 rounded-lg text-caption font-medium text-ink-btn hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {__('Later')}
              </button>
              <button
                type="button"
                onClick={onInstall}
                className="inline-flex items-center gap-1.5 min-h-8.5 px-3.5 py-1.5 rounded-lg bg-white text-zinc-950 text-caption font-semibold hover:bg-sky-300 transition-colors whitespace-nowrap cursor-pointer shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <DownloadIcon className="size-3.5" />
                <span>{__('Update and restart')}</span>
              </button>
            </>
          ) : (
            <>
              {status !== 'unsupported' && (
                <button
                  type="button"
                  onClick={onCheckNow}
                  className="inline-flex items-center gap-1.5 min-h-8.5 px-3 py-1.5 rounded-lg border border-border-strong bg-white/[0.05] text-caption font-medium text-ink-primary hover:bg-white/[0.11] hover:text-white transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <RefreshIcon className="size-3.5" />
                  <span>{status === 'error' ? __('Retry') : __('Check again')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onDismiss}
                className="min-h-8.5 px-3 py-1.5 rounded-lg text-caption font-medium text-ink-btn hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {__('Close')}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export const UpdatePanel = pure(UpdatePanelInner);
