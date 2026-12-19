import { batch, computed, signal } from '@preact/signals';
import type { ContextMenuState } from '../components/context-menu/ContextMenu';
import type { ActiveErrorState } from '../components/feedback/ErrorBanner';
import type {
  PaletteId,
  SensitivityId,
  VisualizerMode,
} from '../components/visualizer/visualizerOptions';
import {
  formatErrorDetail,
  shouldNativeLoopTrack,
  type RepeatMode,
} from '../playerState';
import type { MediaItem } from '../playlist';
import type { HistoryEntry, PersistedState } from '../storage';

export const DRAWER_HIDE_DELAY_MS = 500;
export const CONTROLS_HIDE_DELAY_MS = 2200;
export const OSD_DURATION_MS = 1350;
export const WHEEL_VOLUME_HUD_DURATION_MS = 1100;

export type PendingHistoryDelete =
  | { kind: 'single'; entry: HistoryEntry }
  | { kind: 'selected'; ids: string[] }
  | { kind: 'all'; count: number };

// =========================================================================
// Playback & Playlist Signals
// =========================================================================
export const playlistSignal = signal<MediaItem[]>([]);
export const currentIndexSignal = signal<number>(0);
export const isPlayingSignal = signal<boolean>(false);

export const currentItemSignal = computed<MediaItem | null>(
  () => playlistSignal.value[currentIndexSignal.value] ?? null,
);
export const hasSourceSignal = computed<boolean>(() => currentItemSignal.value !== null);
export const hasVideoSignal = computed<boolean>(() => {
  const item = currentItemSignal.value;
  return item !== null && !item.isAudio;
});

// =========================================================================
// User Preference & Transport Signals
// =========================================================================
export const volumeSignal = signal<number>(0.9);
export const mutedSignal = signal<boolean>(false);
export const compressorEnabledSignal = signal<boolean>(false);
export const keepAwakeSignal = signal<boolean>(true);
export const localePrefSignal = signal<string>('en');
export const speedSignal = signal<number>(1.0);
export const repeatModeSignal = signal<RepeatMode>('off');
export const shuffleEnabledSignal = signal<boolean>(false);
export const loopingSignal = computed<boolean>(() =>
  shouldNativeLoopTrack(repeatModeSignal.value, playlistSignal.value.length),
);
export const fullscreenSignal = signal<boolean>(false);

// =========================================================================
// History, Queue & Selection Signals
// =========================================================================
export type DrawerTab = 'history' | 'queue';
export const drawerTabSignal = signal<DrawerTab>('history');
export const historySignal = signal<HistoryEntry[]>([]);
export const resumePositionsSignal = signal<Record<string, number>>({});
export const selectedHistoryIdsSignal = signal<Set<string>>(new Set());

export const selectedHistoryCountSignal = computed<number>(() => {
  const selected = selectedHistoryIdsSignal.value;
  if (selected.size === 0) return 0;
  const history = historySignal.value;
  let count = 0;
  for (let i = 0; i < history.length; i++) {
    if (selected.has(history[i].id)) count++;
  }
  return count;
});

// =========================================================================
// Visualizer Preference Signals
// =========================================================================
export const visualizerModeSignal = signal<VisualizerMode>('orbital');
export const visualizerPaletteSignal = signal<PaletteId>('cobalt');
export const visualizerSensitivitySignal = signal<SensitivityId>('high');
export const visualizerTitleVisibleSignal = signal<boolean>(true);

// =========================================================================
// UI Chrome, Overlays & Feedback Signals
// =========================================================================
export const drawerOpenSignal = signal<boolean>(false);
export const contextMenuSignal = signal<ContextMenuState | null>(null);
export const pendingDeleteSignal = signal<PendingHistoryDelete | null>(null);
export const settingsOpenSignal = signal<boolean>(false);
export const playerMenuOpenSignal = signal<boolean>(false);
export const conversionDialogOpenSignal = signal<boolean>(false);

export const controlsVisibleSignal = signal<boolean>(true);
export const hoveringControlsSignal = signal<boolean>(false);
export const draggingSeekSignal = signal<boolean>(false);
export const draggingVolumeSignal = signal<boolean>(false);
export const isDragOverSignal = signal<boolean>(false);

export const osdTextSignal = signal<string | null>(null);
export const osdVisibleSignal = signal<boolean>(false);
export const wheelVolumeHudVisibleSignal = signal<boolean>(false);
export const activeErrorSignal = signal<ActiveErrorState | null>(null);

// Synchronized from App's playback backend router so computed chrome signals stay pure
export const showVideoPromptSignal = signal<boolean>(false);
export const usingMouseSignal = signal<boolean>(true);

export const showControlBarSignal = computed<boolean>(
  () => hasSourceSignal.value && !showVideoPromptSignal.value,
);

export const anyOverlayOpenSignal = computed<boolean>(
  () =>
    drawerOpenSignal.value ||
    Boolean(contextMenuSignal.value) ||
    Boolean(pendingDeleteSignal.value) ||
    settingsOpenSignal.value ||
    playerMenuOpenSignal.value ||
    conversionDialogOpenSignal.value,
);

export const showControlsSignal = computed<boolean>(
  () =>
    showControlBarSignal.value &&
    (!hasVideoSignal.value ||
      !isPlayingSignal.value ||
      hoveringControlsSignal.value ||
      draggingSeekSignal.value ||
      draggingVolumeSignal.value ||
      anyOverlayOpenSignal.value ||
      controlsVisibleSignal.value),
);

export const showWheelVolumeHudSignal = computed<boolean>(
  () =>
    wheelVolumeHudVisibleSignal.value &&
    !showControlsSignal.value &&
    !anyOverlayOpenSignal.value,
);

export const hideCursorSignal = computed<boolean>(
  () =>
    usingMouseSignal.value &&
    hasVideoSignal.value &&
    !showVideoPromptSignal.value &&
    isPlayingSignal.value &&
    !showControlsSignal.value &&
    !hoveringControlsSignal.value &&
    !anyOverlayOpenSignal.value,
);

// =========================================================================
// Timer-backed UI Actions (keeps timers out of App render scope)
// =========================================================================
let osdTimer: number | null = null;
let wheelVolumeHudTimer: number | null = null;
let hideControlsTimer: number | null = null;
let drawerLeaveTimer: number | null = null;
let lastControlsBumpMs = 0;

export function initializeAppSignals(initialPrefs: PersistedState): void {
  batch(() => {
    volumeSignal.value = initialPrefs.volume;
    mutedSignal.value = initialPrefs.muted;
    compressorEnabledSignal.value = initialPrefs.compressorEnabled;
    keepAwakeSignal.value = initialPrefs.keepAwake;
    localePrefSignal.value = initialPrefs.locale;
    historySignal.value = initialPrefs.history;
    resumePositionsSignal.value = initialPrefs.resumePositions;
  });
}

export function reportError(title: string, err: unknown): void {
  const detail = formatErrorDetail(err);
  const prev = activeErrorSignal.peek();
  if (prev && prev.title === title && prev.detail === detail) return;
  activeErrorSignal.value = { title, detail };
}

export function clearError(): void {
  if (activeErrorSignal.peek() !== null) {
    activeErrorSignal.value = null;
  }
}

export function showOsd(text: string): void {
  batch(() => {
    if (osdTextSignal.peek() !== text) {
      osdTextSignal.value = text;
    }
    osdVisibleSignal.value = true;
  });
  if (osdTimer !== null) {
    window.clearTimeout(osdTimer);
  }
  osdTimer = window.setTimeout(() => {
    osdTimer = null;
    osdVisibleSignal.value = false;
  }, OSD_DURATION_MS - 250);
}

export function clearOsdTimer(): void {
  if (osdTimer !== null) {
    window.clearTimeout(osdTimer);
    osdTimer = null;
  }
}

export function hideWheelVolumeHud(): void {
  if (wheelVolumeHudTimer !== null) {
    window.clearTimeout(wheelVolumeHudTimer);
    wheelVolumeHudTimer = null;
  }
  if (wheelVolumeHudVisibleSignal.peek()) {
    wheelVolumeHudVisibleSignal.value = false;
  }
}

export function showWheelVolumeHud(): void {
  if (showControlsSignal.peek() || anyOverlayOpenSignal.peek()) {
    hideWheelVolumeHud();
    return;
  }
  wheelVolumeHudVisibleSignal.value = true;
  if (wheelVolumeHudTimer !== null) {
    window.clearTimeout(wheelVolumeHudTimer);
  }
  wheelVolumeHudTimer = window.setTimeout(() => {
    wheelVolumeHudTimer = null;
    wheelVolumeHudVisibleSignal.value = false;
  }, WHEEL_VOLUME_HUD_DURATION_MS);
}

export function bumpControlsActivity(): void {
  hideWheelVolumeHud();
  const now = performance.now();
  if (controlsVisibleSignal.peek() && now - lastControlsBumpMs < 120) {
    return;
  }
  lastControlsBumpMs = now;
  if (!controlsVisibleSignal.peek()) {
    controlsVisibleSignal.value = true;
  }
  if (hideControlsTimer !== null) {
    window.clearTimeout(hideControlsTimer);
  }
  hideControlsTimer = window.setTimeout(() => {
    hideControlsTimer = null;
    if (hoveringControlsSignal.peek()) return;
    controlsVisibleSignal.value = false;
  }, CONTROLS_HIDE_DELAY_MS);
}

export function setControlBarHovering(hovering: boolean): void {
  hoveringControlsSignal.value = hovering;
  if (hovering) {
    if (hideControlsTimer !== null) {
      window.clearTimeout(hideControlsTimer);
      hideControlsTimer = null;
    }
    if (!controlsVisibleSignal.peek()) {
      controlsVisibleSignal.value = true;
    }
  } else {
    bumpControlsActivity();
  }
}

export function clearDrawerLeaveTimer(): void {
  if (drawerLeaveTimer !== null) {
    window.clearTimeout(drawerLeaveTimer);
    drawerLeaveTimer = null;
  }
}

export function scheduleDrawerClose(): void {
  if (!usingMouseSignal.peek()) return;
  if (contextMenuSignal.peek() || pendingDeleteSignal.peek()) return;
  clearDrawerLeaveTimer();
  drawerLeaveTimer = window.setTimeout(() => {
    drawerLeaveTimer = null;
    if (!contextMenuSignal.peek() && !pendingDeleteSignal.peek()) {
      drawerOpenSignal.value = false;
    }
  }, DRAWER_HIDE_DELAY_MS);
}

export function cancelAllUiTimers(): void {
  if (hideControlsTimer !== null) {
    window.clearTimeout(hideControlsTimer);
    hideControlsTimer = null;
  }
  clearDrawerLeaveTimer();
  clearOsdTimer();
  hideWheelVolumeHud();
}
