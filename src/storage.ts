const STORAGE_KEY = 'velox_player_state_v1';
const MAX_HISTORY_ITEMS = 30;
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
  history: HistoryEntry[];
}

interface StoredPersistedState extends Partial<PersistedState> {
  audioDefaultVersion?: number;
}

export function defaultState(): PersistedState {
  return {
    volume: 0.85,
    muted: false,
    compressorEnabled: false,
    history: [],
  };
}

export function loadPersistedState(persistHistory = true): PersistedState {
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
    const trimmed: PersistedState & { audioDefaultVersion: number } = {
      volume: Math.min(1, Math.max(0, state.volume)),
      muted: state.muted,
      compressorEnabled: state.compressorEnabled,
      history: persistHistory ? state.history.slice(0, MAX_HISTORY_ITEMS) : [],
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
