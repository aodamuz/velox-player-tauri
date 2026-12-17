const STORAGE_KEY = 'velox_player_state_v1';
const MAX_HISTORY_ITEMS = 30;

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
  history: HistoryEntry[];
}

export function defaultState(): PersistedState {
  return {
    volume: 0.85,
    muted: false,
    compressorEnabled: true,
    history: [],
  };
}

export function loadPersistedState(persistHistory = true): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const def = defaultState();
    const volume =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.min(1, Math.max(0, parsed.volume))
        : def.volume;
    const muted = typeof parsed.muted === 'boolean' ? parsed.muted : def.muted;
    const compressorEnabled =
      typeof parsed.compressorEnabled === 'boolean'
        ? parsed.compressorEnabled
        : def.compressorEnabled;

    if (!persistHistory) {
      if (Array.isArray(parsed.history) && parsed.history.length > 0) {
        savePersistedState({ volume, muted, compressorEnabled, history: [] }, false);
      }
      return { volume, muted, compressorEnabled, history: [] };
    }

    const history = Array.isArray(parsed.history)
      ? parsed.history
          .filter(
            (h): h is HistoryEntry =>
              Boolean(h) &&
              typeof h.id === 'string' &&
              typeof h.title === 'string' &&
              typeof h.subtitle === 'string',
          )
          .slice(0, MAX_HISTORY_ITEMS)
      : [];

    return { volume, muted, compressorEnabled, history };
  } catch {
    return defaultState();
  }
}

export function savePersistedState(state: PersistedState, persistHistory = true): void {
  try {
    const trimmed: PersistedState = {
      volume: Math.min(1, Math.max(0, state.volume)),
      muted: state.muted,
      compressorEnabled: state.compressorEnabled,
      history: persistHistory ? state.history.slice(0, MAX_HISTORY_ITEMS) : [],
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
