import type { ConversionProgressState } from '../ffmpegRunner';
import { ConvertIcon } from './Icons';

interface ConversionPanelProps {
  state: ConversionProgressState;
  onCancel: () => void;
  onDismiss: () => void;
}

export function ConversionPanel({
  state,
  onCancel,
  onDismiss,
}: ConversionPanelProps) {
  const isRunning = state.status === 'loading' || state.status === 'converting';
  const pct = Math.round(Math.max(0, Math.min(1, state.progress)) * 100);
  const currentNum = Math.min(state.totalJobs, state.jobIndex + 1);

  const statusText = (() => {
    switch (state.status) {
      case 'loading':
        return state.message || 'Cargando motor FFmpeg...';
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

  return (
    <section
      aria-label="Progreso de conversión FFmpeg"
      aria-live="polite"
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed top-4 right-4 z-40 w-80 max-w-[calc(100vw-32px)] rounded-xl bg-surface/95 border border-border-strong/95 shadow-2xl p-3.5 text-ink-primary"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ConvertIcon className="size-4 shrink-0 text-sky-400" />
          <span className="text-label font-semibold truncate">{statusText}</span>
        </div>
        <span className="font-mono text-caption text-ink-soft tabular-nums shrink-0">
          {state.status === 'done' ? '100%' : isRunning ? `${pct}%` : ''}
        </span>
      </div>

      {state.fileName && (
        <p className="mt-1.5 text-micro text-ink-soft truncate">
          {state.fileName}
        </p>
      )}

      {isRunning && (
        <div className="mt-2.5 h-1.5 w-full rounded-xs bg-track/90 overflow-hidden">
          <div
            className="h-full bg-sky-400 transition-all duration-150"
            style={{ width: `${state.status === 'loading' ? 15 : Math.max(4, pct)}%` }}
          />
        </div>
      )}

      {state.outputDir && state.status === 'done' && (
        <p className="mt-1.5 text-tiny text-ink-subtle truncate">
          Carpeta: {state.outputDir}
        </p>
      )}

      <div className="mt-3 flex items-center justify-end gap-2">
        {isRunning ? (
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1 rounded-lg text-caption font-semibold text-ink-btn hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap"
          >
            Cancelar
          </button>
        ) : (
          <button
            type="button"
            onClick={onDismiss}
            className="px-3 py-1 rounded-lg text-caption font-semibold bg-sky-400/18 text-sky-300 hover:bg-sky-400/28 transition-colors whitespace-nowrap"
          >
            Cerrar
          </button>
        )}
      </div>
    </section>
  );
}
