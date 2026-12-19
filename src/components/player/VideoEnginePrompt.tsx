import { __ } from '../../localization';
import { useLocale } from '../../modules/useLocale';
import {
  isVideoEngineIndeterminate,
  isVideoEngineInstallBusy,
  type VideoEngineInstallStatus,
} from '../../playerState';
import { FilmIcon } from '../Icons';
import { pure } from '../pure';

export interface VideoEngineInstallState {
  status: VideoEngineInstallStatus;
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
  message: string | null;
}

interface VideoEnginePromptProps {
  title: string;
  installState: VideoEngineInstallState;
  onDownload: () => void;
  onCancelDownload: () => void;
  onCloseVideo: () => void;
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function VideoEnginePromptInner({
  title,
  installState,
  onDownload,
  onCancelDownload,
  onCloseVideo,
}: VideoEnginePromptProps) {
  useLocale();
  const isBusy = isVideoEngineInstallBusy(installState.status);
  const isInitializing = installState.status === 'initializing';
  const isIndeterminate = isVideoEngineIndeterminate(installState.status);
  const percent = Math.round(Math.min(1, Math.max(0, installState.progress)) * 100);
  const isError = installState.status === 'error';
  const showBytes = installState.status === 'downloading' && installState.totalBytes > 0;
  const statusMessage = installState.message || __('Preparing download…');
  const descriptionTemplate = __(
    'On desktop, Velox does not play video with HTML to guarantee smooth 4K at 60fps. Download the external module :module (pipeline :pipeline, ~30 MB compressed).',
  );
  const [descBeforeModule = '', descAfterModule = ''] = descriptionTemplate.split(':module');
  const [descBetween = '', descAfterPipeline = ''] = descAfterModule.split(':pipeline');

  return (
    <section
      aria-labelledby="velox-video-engine-title"
      className="fixed inset-0 z-30 flex items-center justify-center p-6 bg-canvas"
    >
      <div className="w-full max-w-md rounded-2xl border border-border-strong bg-surface p-6 shadow-2xl space-y-5">
        <div className="flex items-start gap-3.5">
          <span className="size-10 rounded-xl bg-sky-400/12 border border-sky-400/30 text-sky-400 flex items-center justify-center shrink-0">
            <FilmIcon className="size-5" />
          </span>
          <div className="min-w-0">
            <h2
              id="velox-video-engine-title"
              className="text-base font-semibold text-ink-bright leading-snug"
            >
              {isInitializing ? __('Preparing 4K60 video engine') : __('4K60 video engine required')}
            </h2>
            <p className="mt-1 text-caption text-ink-soft truncate">{title}</p>
          </div>
        </div>

        <p className="text-caption text-ink-time leading-relaxed">
          {descBeforeModule}
          <span className="font-mono text-ink-bright">libmpv-2.dll</span>
          {descBetween}
          <span className="font-mono text-sky-300">gpu-next + d3d11va</span>
          {descAfterPipeline}
        </p>

        {isBusy && (
          <div className="space-y-2.5 rounded-xl border border-border-subtle bg-panel p-3.5">
            <div className="flex items-center justify-between gap-2 text-micro">
              <span className="flex items-center gap-2 min-w-0 text-ink-primary font-medium">
                {isIndeterminate && (
                  <span
                    aria-hidden="true"
                    className="size-3.5 rounded-full border-2 border-sky-400/30 border-t-sky-400 animate-spin shrink-0"
                  />
                )}
                <span className="truncate">{statusMessage}</span>
              </span>
              <span className="font-mono text-sky-300 tabular-nums shrink-0">{percent}%</span>
            </div>
            <div
              role="progressbar"
              aria-label={__('4K60 video engine installation progress')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-valuetext={`${statusMessage} (${percent}%)`}
              className="h-1.5 w-full rounded-full bg-track overflow-hidden"
            >
              <div
                className={`h-full rounded-full bg-sky-400 transition-all duration-200 ${
                  isIndeterminate ? 'animate-pulse' : ''
                }`}
                style={{ width: `${Math.max(4, percent)}%` }}
              />
            </div>
            {showBytes && (
              <p className="font-mono text-tiny text-ink-subtle tabular-nums">
                {formatMegabytes(installState.downloadedBytes)} / {formatMegabytes(installState.totalBytes)}
              </p>
            )}
            {isIndeterminate && (
              <p className="text-tiny text-ink-subtle leading-snug">
                {__('Do not close the window; the player will appear when the video is ready.')}
              </p>
            )}
          </div>
        )}

        {isError && installState.message && (
          <p
            role="alert"
            className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-micro text-rose-200 leading-relaxed break-words"
          >
            {installState.message}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {isBusy ? (
            isInitializing ? (
              <span className="px-3 py-2 text-caption font-medium text-ink-soft">
                {__('Starting engine…')}
              </span>
            ) : (
              <button
                type="button"
                onClick={onCancelDownload}
                className="px-4 py-2 rounded-lg border border-border-strong bg-panel text-caption font-medium text-ink-btn hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {__('Cancel download')}
              </button>
            )
          ) : (
            <>
              <button
                type="button"
                onClick={onCloseVideo}
                className="px-4 py-2 rounded-lg text-caption font-medium text-ink-btn hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {__('Cancel')}
              </button>
              <button
                type="button"
                onClick={onDownload}
                className="px-4 py-2 rounded-lg bg-white text-zinc-950 text-caption font-semibold hover:bg-sky-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {isError ? __('Retry download') : __('Download libmpv')}
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export const VideoEnginePrompt = pure(VideoEnginePromptInner);
