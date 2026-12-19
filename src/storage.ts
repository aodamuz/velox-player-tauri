const STORAGE_KEY = 'velox_player_state_v1';
const MAX_HISTORY_ITEMS = 30;
const MAX_RESUME_ITEMS = 50;
const AUDIO_DEFAULT_VERSION = 2;

export interface HistoryEntry {
  id: string;
  title: string;
  subtitle: string;
  lastPlayedSecs: number;
  isAudio: boolean;
}

export interface PersistedState {
  volume: number;
  muted: boolean;
  compressorEnabled: boolean;
  keepAwake: boolean;
  locale: string;
  history: HistoryEntry[];
  resumePositions: Record<string, number>;
}

export type PersistedStateInput = Omit<
  PersistedState,
  'keepAwake' | 'locale' | 'resumePositions'
> & {
  keepAwake?: boolean;
  locale?: string;
  resumePositions?: Record<string, number>;
};

interface StoredPersistedState extends Partial<PersistedState> {
  audioDefaultVersion?: number;
}

function isNonEmptyNativePathId(id: string): boolean {
  if (!id.startsWith('path::')) return false;
  return id.slice('path::'.length).trim().length > 0;
}

function isValidHistoryEntry(raw: unknown, requireNativePaths: boolean): raw is HistoryEntry {
  if (!raw || typeof raw !== 'object') return false;
  const h = raw as Partial<HistoryEntry>;
  if (typeof h.id !== 'string' || h.id.trim().length === 0) return false;
  if (typeof h.title !== 'string' || h.title.trim().length === 0) return false;
  if (typeof h.subtitle !== 'string') return false;
  if (typeof h.isAudio !== 'boolean') return false;
  if (typeof h.lastPlayedSecs !== 'number' || !Number.isFinite(h.lastPlayedSecs) || h.lastPlayedSecs < 0) {
    return false;
  }
  if (requireNativePaths && !isNonEmptyNativePathId(h.id)) {
    return false;
  }
  return true;
}

function sanitizeResumePositions(
  raw: unknown,
  requireNativePaths = false,
): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (entry): entry is [string, number] =>
      typeof entry[0] === 'string' &&
      entry[0].length > 0 &&
      (!requireNativePaths || isNonEmptyNativePathId(entry[0])) &&
      typeof entry[1] === 'number' &&
      Number.isFinite(entry[1]) &&
      entry[1] > 0,
  );
  const bounded = entries.slice(-MAX_RESUME_ITEMS);
  const out: Record<string, number> = {};
  for (const [id, secs] of bounded) {
    out[id] = secs;
  }
  return out;
}

export function defaultState(): PersistedState {
  return {
    volume: 0.85,
    muted: false,
    compressorEnabled: false,
    keepAwake: true,
    locale: 'en',
    history: [],
    resumePositions: {},
  };
}

export function loadPersistedState(
  persistHistory = true,
  requireNativePaths = false,
): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as StoredPersistedState;
    const def = defaultState();
    const volume =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.min(1, Math.max(0, parsed.volume))
        : def.volume;
    const muted = typeof parsed.muted === 'boolean' ? parsed.muted : def.muted;
    const compressorEnabled =
      parsed.audioDefaultVersion === AUDIO_DEFAULT_VERSION &&
      typeof parsed.compressorEnabled === 'boolean'
        ? parsed.compressorEnabled
        : def.compressorEnabled;
    const keepAwake = typeof parsed.keepAwake === 'boolean' ? parsed.keepAwake : def.keepAwake;
    const locale =
      typeof parsed.locale === 'string' && parsed.locale.trim()
        ? parsed.locale.trim().toLowerCase().replace(/_/g, '-')
        : def.locale;

    if (!persistHistory) {
      if (
        (Array.isArray(parsed.history) && parsed.history.length > 0) ||
        (parsed.resumePositions && Object.keys(parsed.resumePositions).length > 0)
      ) {
        savePersistedState(
          { volume, muted, compressorEnabled, keepAwake, locale, history: [], resumePositions: {} },
          false,
        );
      }
      return {
        volume,
        muted,
        compressorEnabled,
        keepAwake,
        locale,
        history: [],
        resumePositions: {},
      };
    }

    const rawHistory = Array.isArray(parsed.history) ? parsed.history : [];
    const history = rawHistory
      .filter((h): h is HistoryEntry => isValidHistoryEntry(h, requireNativePaths))
      .slice(0, MAX_HISTORY_ITEMS);
    const rawResumeCount =
      parsed.resumePositions && typeof parsed.resumePositions === 'object' && !Array.isArray(parsed.resumePositions)
        ? Object.keys(parsed.resumePositions).length
        : 0;
    const resumePositions = sanitizeResumePositions(parsed.resumePositions, requireNativePaths);
    const state: PersistedState = {
      volume,
      muted,
      compressorEnabled,
      keepAwake,
      locale,
      history,
      resumePositions,
    };

    if (
      history.length !== Math.min(rawHistory.length, MAX_HISTORY_ITEMS) ||
      Object.keys(resumePositions).length !== Math.min(rawResumeCount, MAX_RESUME_ITEMS)
    ) {
      savePersistedState(state, true);
    }

    return state;
  } catch {
    return defaultState();
  }
}

export function savePersistedState(state: PersistedStateInput, persistHistory = true): void {
  try {
    const trimmed: PersistedState & { audioDefaultVersion: number } = {
      volume: Math.min(1, Math.max(0, state.volume)),
      muted: state.muted,
      compressorEnabled: state.compressorEnabled,
      keepAwake: typeof state.keepAwake === 'boolean' ? state.keepAwake : true,
      locale:
        typeof state.locale === 'string' && state.locale.trim()
          ? state.locale.trim().toLowerCase().replace(/_/g, '-')
          : 'en',
      history: persistHistory ? state.history.slice(0, MAX_HISTORY_ITEMS) : [],
      resumePositions: persistHistory ? sanitizeResumePositions(state.resumePositions) : {},
      audioDefaultVersion: AUDIO_DEFAULT_VERSION,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function recordHistoryEntry(
  history: HistoryEntry[],
  entry: Omit<HistoryEntry, 'lastPlayedSecs'>,
): HistoryEntry[] {
  const next = history.filter((item) => item.id !== entry.id);
  next.unshift({
    ...entry,
    lastPlayedSecs: Math.floor(Date.now() / 1000),
  });
  return next.slice(0, MAX_HISTORY_ITEMS);
}
