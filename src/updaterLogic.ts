export const UPDATER_STORAGE_KEY = 'velox_updater_state_v1';
export const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const DISMISS_SNOOZE_MS = 24 * 60 * 60 * 1000; // 24 hours
export const AUTO_CHECK_DELAY_MS = 4_000; // Wait until startup settles
export const CHECK_TIMEOUT_MS = 15_000;
export const DOWNLOAD_TIMEOUT_MS = 120_000;

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'error'
  | 'unconfigured'
  | 'unsupported';

export interface UpdaterPersistedState {
  lastCheckedAt: number | null;
  dismissedVersion: string | null;
  dismissedAt: number | null;
}

export interface UpdaterSnapshot {
  status: UpdaterStatus;
  panelOpen: boolean;
  currentVersion: string;
  availableVersion: string | null;
  releaseDate: string | null;
  releaseNotes: string | null;
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
  message: string | null;
  lastCheckedAt: number | null;
}

export function defaultUpdaterPersistedState(): UpdaterPersistedState {
  return {
    lastCheckedAt: null,
    dismissedVersion: null,
    dismissedAt: null,
  };
}

export function parseUpdaterPersistedState(raw: string | null): UpdaterPersistedState {
  if (!raw) return defaultUpdaterPersistedState();
  try {
    const parsed = JSON.parse(raw) as Partial<UpdaterPersistedState>;
    const lastCheckedAt =
      typeof parsed.lastCheckedAt === 'number' &&
      Number.isFinite(parsed.lastCheckedAt) &&
      parsed.lastCheckedAt > 0
        ? parsed.lastCheckedAt
        : null;
    const dismissedVersion =
      typeof parsed.dismissedVersion === 'string' && parsed.dismissedVersion.trim()
        ? parsed.dismissedVersion.trim()
        : null;
    const dismissedAt =
      typeof parsed.dismissedAt === 'number' &&
      Number.isFinite(parsed.dismissedAt) &&
      parsed.dismissedAt > 0
        ? parsed.dismissedAt
        : null;

    return {
      lastCheckedAt,
      dismissedVersion,
      dismissedAt,
    };
  } catch {
    return defaultUpdaterPersistedState();
  }
}

export function serializeUpdaterPersistedState(state: UpdaterPersistedState): string {
  return JSON.stringify({
    lastCheckedAt: state.lastCheckedAt,
    dismissedVersion: state.dismissedVersion,
    dismissedAt: state.dismissedAt,
  });
}

export function shouldAutoCheck(
  state: UpdaterPersistedState,
  nowMs: number,
  isOnline: boolean,
  intervalMs: number = AUTO_CHECK_INTERVAL_MS,
): boolean {
  if (!isOnline) return false;
  if (state.lastCheckedAt === null) return true;
  if (nowMs < state.lastCheckedAt) return true;
  return nowMs - state.lastCheckedAt >= intervalMs;
}

export function shouldSuppressAutoPrompt(
  state: UpdaterPersistedState,
  version: string,
  nowMs: number,
  snoozeMs: number = DISMISS_SNOOZE_MS,
): boolean {
  if (!state.dismissedVersion || !state.dismissedAt) return false;
  if (state.dismissedVersion !== version.trim()) return false;
  if (nowMs < state.dismissedAt) return false;
  return nowMs - state.dismissedAt < snoozeMs;
}

export function computeDownloadProgress(downloadedBytes: number, totalBytes: number): number {
  if (!Number.isFinite(downloadedBytes) || downloadedBytes <= 0) return 0;
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return 0;
  return Math.min(1, Math.max(0, downloadedBytes / totalBytes));
}

export function formatRelativeCheckTime(lastCheckedAt: number | null, nowMs: number): string | null {
  if (lastCheckedAt === null || !Number.isFinite(lastCheckedAt) || lastCheckedAt <= 0) {
    return null;
  }
  const diffSec = Math.max(0, Math.floor((nowMs - lastCheckedAt) / 1000));
  if (diffSec < 60) return 'hace un momento';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  return `hace ${diffDays} d`;
}

export function formatVersionLabel(version: string): string {
  const clean = version.trim().replace(/^v/i, '');
  return clean ? `v${clean}` : 'v0.0.0';
}

export function formatUpdaterError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : String(err ?? 'Error desconocido');
  const lower = raw.toLowerCase();

  if (lower.includes('404') || lower.includes('not found')) {
    return 'No se encontró latest.json en GitHub Releases. Asegúrate de que el repositorio sea público y tenga una release firmada.';
  }
  if (lower.includes('signature') || lower.includes('minisign') || lower.includes('verify')) {
    return 'La firma digital de la actualización no coincide con la clave pública instalada. Descarga la última versión oficial.';
  }
  if (lower.includes('pubkey') || lower.includes('public key') || lower.includes('base64')) {
    return 'La clave pública del actualizador no está configurada correctamente en esta compilación.';
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return 'La conexión agotó el tiempo de espera al consultar GitHub Releases. Intenta de nuevo en unos segundos.';
  }
  if (
    lower.includes('network') ||
    lower.includes('dns') ||
    lower.includes('connect') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch')
  ) {
    return 'No hay conexión con el servidor de actualizaciones. Verifica tu acceso a internet.';
  }
  return raw;
}
