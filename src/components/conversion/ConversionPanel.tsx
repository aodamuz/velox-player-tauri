import { formatBytes } from '../../converter';
import type { ConversionProgressState } from '../../ffmpegRunner';
import { CheckIcon, CloseIcon, ConvertIcon } from '../Icons';
import { pure } from '../pure';

interface ConversionPanelProps {
  state: ConversionProgressState;
  onCancel: () => void;
  onDismiss: () => void;
}

function ConversionPanelInner({
  state,
  onCancel,
  onDismiss,
}: ConversionPanelProps) {
  const isRunning =
    state.status === 'resolving' ||
    state.status === 'downloading' ||
    state.status === 'loading' ||
    state.status === 'converting';
  const pct = Math.round(Math.max(0, Math.min(1, state.progress)) * 100);
  const currentNum = Math.min(Math.max(1, state.totalJobs), state.jobIndex + 1);

  const statusText = (() => {
    switch (state.status) {
      case 'resolving':
        return state.message || 'Buscando FFmpeg…';
      case 'downloading':
        return state.message || 'Descargando FFmpeg mínimo…';
      case 'loading':
        return state.message || 'Cargando motor FFmpeg…';
      case 'converting':
        return state.totalJobs > 1
          ? `Convirtiendo ${currentNum}/${state.totalJobs} a ${state.targetFormat.toUpperCase()}`
          : `Convirtiendo a ${state.targetFormat.toUpperCase()}`;
      case 'done':
        return state.message || 'Conversión completada';
      case 'cancelled':
        return state.message || 'Conversión cancelada';
      case 'error':
        return state.message || 'Error en la conversión';
    }
  })();

  const statusIcon = (() => {
    if (state.status === 'done') {
      return <CheckIcon className="size-4 shrink-0 text-emerald-400" />;
    }
    if (state.status === 'error') {
      return <CloseIcon className="size-4 shrink-0 text-rose-400" />;
    }
    return <ConvertIcon className="size-4 shrink-0 text-sky-400" />;
  })();

  const engineSuffix = (() => {
    if (!state.engineUsed) return null;
    if (state.engineUsed === 'system') return 'Sistema';
    if (state.engineUsed === 'cached') return 'Mínimo local';
    if (state.engineUsed === 'wasm') return 'Web';
    return null;
  })();

  const progressWidth = (() => {
    if (state.status === 'resolving' || state.status === 'loading') return 15;
    return Math.max(4, pct);
  })();

  return (
    <section
      aria-label="Progreso de conversión FFmpeg"
      aria-live="polite"
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed top-4 right-4 z-40 w-84 max-w-[calc(100vw-32px)] rounded-2xl bg-surface/96 border border-border-strong shadow-2xl p-4 text-ink-primary"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {statusIcon}
          <span className="text-label font-semibold truncate">{statusText}</span>
        </div>
        <span className="font-mono text-caption text-ink-soft tabular-nums shrink-0">
          {state.status === 'done' ? '100%' : isRunning ? `${pct}%` : ''}
        </span>
      </div>

      {state.fileName && state.status !== 'downloading' && (
        <p className="mt-1.5 text-micro text-ink-soft truncate">{state.fileName}</p>
      )}

      {state.status === 'downloading' && state.downloadedBytes !== undefined && (
        <p className="mt-1.5 font-mono text-tiny text-ink-soft tabular-nums">
          {formatBytes(state.downloadedBytes)}
          {state.totalBytes && state.totalBytes > 0 ? ` / ${formatBytes(state.totalBytes)}` : ''}
        </p>
      )}

      {isRunning && (
        <div className="mt-3 h-1.5 w-full rounded-full bg-track overflow-hidden">
          <div
            className="h-full rounded-full bg-sky-400 transition-[width] duration-150"
            style={{ width: `${progressWidth}%` }}
          />
        </div>
      )}

      {engineSuffix && (
        <p className="mt-2 text-tiny text-ink-subtle">Motor: {engineSuffix}</p>
      )}

      {state.outputDir && state.status === 'done' && (
        <p className="mt-1 text-tiny text-ink-subtle truncate">
          Carpeta: {state.outputDir}
        </p>
      )}

      {state.warnings.length > 0 && (
        <p className="mt-2 text-tiny text-amber-300 leading-snug">
          {state.warnings[0]}
          {state.warnings.length > 1 ? ` (+${state.warnings.length - 1})` : ''}
        </p>
      )}

      {state.failed.length > 0 && state.status !== 'error' && (
        <p className="mt-1.5 text-tiny text-rose-300 leading-snug truncate">
          {state.failed[0]}
        </p>
      )}

      <div className="mt-3.5 flex items-center justify-end gap-2">
        {isRunning ? (
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-lg text-caption font-medium text-ink-btn hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            Cancelar
          </button>
        ) : (
          <button
            type="button"
            onClick={onDismiss}
            className="px-3.5 py-1.5 rounded-lg text-caption font-semibold bg-white/10 text-ink-primary hover:bg-white/16 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            Cerrar
          </button>
        )}
      </div>
    </section>
  );
}

export const ConversionPanel = pure(ConversionPanelInner);
