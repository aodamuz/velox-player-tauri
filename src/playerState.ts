import { __ } from './localization';

export interface PlaybackUiSnapshot {
  playlistLength: number;
  currentIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  drawerOpen: boolean;
  fullscreen: boolean;
  osdText: string | null;
  osdVisible: boolean;
}

export function createIdlePlaybackSnapshot(): PlaybackUiSnapshot {
  return {
    playlistLength: 0,
    currentIndex: 0,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    drawerOpen: false,
    fullscreen: false,
    osdText: null,
    osdVisible: false,
  };
}

export function shouldUseTransparentWebview(
  isMpvMode: boolean,
  hasVideo: boolean,
  surfaceReady = true,
): boolean {
  return isMpvMode && hasVideo && surfaceReady;
}

export function shouldRevealMpvSurface(
  active: boolean,
  loadResolved: boolean,
  voConfigured: boolean,
): boolean {
  return active && loadResolved && voConfigured;
}

export function shouldUseMpvForMedia(
  mpvAvailable: boolean,
  item: { isAudio: boolean; path?: string; id?: string } | null,
  htmlFallbackIds?: ReadonlySet<string>,
): boolean {
  if (!mpvAvailable || !item || !item.path || item.isAudio) {
    return false;
  }
  if (item.id && htmlFallbackIds?.has(item.id)) {
    return false;
  }
  return true;
}

export type PlaybackBackend =
  | 'idle'
  | 'audio-html'
  | 'video-mpv'
  | 'video-needs-mpv'
  | 'video-html-web';

export function resolvePlaybackBackend(
  isDesktop: boolean,
  mpvAvailable: boolean,
  item: { isAudio: boolean; path?: string; id?: string } | null,
): PlaybackBackend {
  if (!item) {
    return 'idle';
  }
  if (item.isAudio) {
    return 'audio-html';
  }
  if (isDesktop) {
    if (mpvAvailable && item.path) {
      return 'video-mpv';
    }
    return 'video-needs-mpv';
  }
  return 'video-html-web';
}

export function shouldBlockHtmlVideoOnDesktop(
  isDesktop: boolean,
  mpvAvailable: boolean,
  item: { isAudio: boolean; path?: string } | null,
): boolean {
  return resolvePlaybackBackend(isDesktop, mpvAvailable, item) === 'video-needs-mpv';
}

export type VideoEngineInstallStatus =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'extracting'
  | 'verifying'
  | 'initializing'
  | 'done'
  | 'cancelled'
  | 'error';

export function isVideoEngineInstallBusy(status: VideoEngineInstallStatus): boolean {
  return (
    status === 'checking' ||
    status === 'downloading' ||
    status === 'extracting' ||
    status === 'verifying' ||
    status === 'initializing'
  );
}

export function isVideoEngineIndeterminate(status: VideoEngineInstallStatus): boolean {
  return (
    status === 'checking' ||
    status === 'extracting' ||
    status === 'verifying' ||
    status === 'initializing'
  );
}

export function shouldShowVideoEnginePrompt(
  needsMpvInstall: boolean,
  isMpvMode: boolean,
  isBusyInstalling: boolean,
): boolean {
  return needsMpvInstall || (isMpvMode && isBusyInstalling);
}

export function shouldAllowMpvFallbackOnError(
  mpvAvailable: boolean,
  item: { isAudio: boolean; path?: string; id: string } | null,
  fallbackIds: ReadonlySet<string>,
  htmlFallbackIds?: ReadonlySet<string>,
): boolean {
  if (!mpvAvailable || !item || !item.path || item.isAudio) {
    return false;
  }
  if (htmlFallbackIds?.has(item.id)) {
    return false;
  }
  return !fallbackIds.has(item.id);
}

export function isFatalMpvInitError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String(error ?? '');
  return (
    message.includes('Failed to initialize libmpv') ||
    message.includes('Unsupported native window handle')
  );
}

export function formatMediaPlaybackError(
  errorCode: number | null | undefined,
  isAudio: boolean,
): string {
  if (isAudio) {
    return __('Audio format not supported by the web engine');
  }
  // HTMLMediaElement MediaError codes: 1=ABORTED, 2=NETWORK, 3=DECODE, 4=SRC_NOT_SUPPORTED
  switch (errorCode) {
    case 2:
      return __('Network error while loading video');
    case 3:
      return __('Error decoding video');
    case 4:
      return __('Unsupported video format or codec');
    default:
      return __('Playback error');
  }
}

export function formatErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name || __('Unknown error');
  }
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return trimmed.length > 0 ? trimmed : __('Unknown error');
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim().length > 0) {
      return msg.trim();
    }
  }
  try {
    const json = JSON.stringify(error);
    if (json && json !== '{}' && json !== 'null' && json !== 'undefined') {
      return json;
    }
  } catch {
    // ignore circular references
  }
  const fallback = String(error ?? '').trim();
  return fallback && fallback !== '[object Object]' ? fallback : __('Unknown error');
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof Error) {
    return error.name === 'AbortError';
  }
  if (error && typeof error === 'object' && 'name' in error) {
    return (error as { name?: unknown }).name === 'AbortError';
  }
  return false;
}

export function shouldShutdownMpv(
  mpvSessionActive: boolean,
  targetUsesMpv: boolean,
): boolean {
  return mpvSessionActive && !targetUsesMpv;
}

export function shouldAttachHtmlAudioGraph(
  item: { isAudio: boolean } | null,
  compressorEnabled: boolean,
): boolean {
  if (!item) {
    return false;
  }
  return item.isAudio || compressorEnabled;
}

export function resolveHistoryEntryPath(entryId: string): string | null {
  if (!entryId.startsWith('path::')) {
    return null;
  }
  const path = entryId.slice('path::'.length).trim();
  return path.length > 0 ? path : null;
}

export function getNextPlaylistIndexOnEnd(
  currentIndex: number,
  playlistLength: number,
  looping: boolean,
): number | null {
  if (looping || playlistLength <= 1) {
    return null;
  }
  if (currentIndex < 0 || currentIndex >= playlistLength) {
    return 0;
  }
  return (currentIndex + 1) % playlistLength;
}

export type PrevTrackResolution =
  | { kind: 'none' }
  | { kind: 'restart' }
  | { kind: 'track'; index: number };

export function resolvePrevAction(
  currentIndex: number,
  playlistLength: number,
  hasSource: boolean,
): PrevTrackResolution {
  if (!hasSource || playlistLength <= 0) {
    return { kind: 'none' };
  }
  if (playlistLength === 1) {
    return { kind: 'restart' };
  }
  const safeIndex =
    currentIndex >= 0 && currentIndex < playlistLength ? currentIndex : 0;
  return {
    kind: 'track',
    index: safeIndex === 0 ? playlistLength - 1 : safeIndex - 1,
  };
}

export type NextTrackResolution =
  | { kind: 'none' }
  | { kind: 'single' }
  | { kind: 'track'; index: number };

export function resolveNextAction(
  currentIndex: number,
  playlistLength: number,
  hasSource: boolean,
): NextTrackResolution {
  if (!hasSource || playlistLength <= 0) {
    return { kind: 'none' };
  }
  if (playlistLength === 1) {
    return { kind: 'single' };
  }
  const safeIndex =
    currentIndex >= 0 && currentIndex < playlistLength ? currentIndex : 0;
  return {
    kind: 'track',
    index: (safeIndex + 1) % playlistLength,
  };
}

export const OS_OPEN_BURST_WINDOW_MS = 1500;

export function shouldMergeOsOpenBurst(
  lastOpenAtMs: number,
  nowMs: number,
  windowMs: number = OS_OPEN_BURST_WINDOW_MS,
): boolean {
  if (lastOpenAtMs <= 0 || !Number.isFinite(lastOpenAtMs) || !Number.isFinite(nowMs)) {
    return false;
  }
  const elapsed = nowMs - lastOpenAtMs;
  return elapsed >= 0 && elapsed <= windowMs;
}

export function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

export function mergePlaylistItems<T extends { id: string; title: string }>(
  existing: readonly T[],
  incoming: readonly T[],
  currentItemId: string | null,
  compareTitles: (a: string, b: string) => number,
): { items: T[]; currentIndex: number; addedCount: number } {
  const existingIds = new Set(existing.map((it) => it.id));
  let addedCount = 0;
  const combined = [...existing];
  for (const item of incoming) {
    if (existingIds.has(item.id)) continue;
    existingIds.add(item.id);
    combined.push(item);
    addedCount += 1;
  }
  combined.sort((a, b) => compareTitles(a.title, b.title));
  const preservedIdx =
    currentItemId !== null ? combined.findIndex((it) => it.id === currentItemId) : -1;
  return {
    items: combined,
    currentIndex: preservedIdx >= 0 ? preservedIdx : 0,
    addedCount,
  };
}

export type PointerInputKind = 'mouse' | 'touch' | 'pen';

export interface InputModeSnapshot {
  hasFineHoverPointer: boolean;
  isNarrowViewport: boolean;
  lastPointerType: PointerInputKind | null;
}

export function shouldShowHistoryButton({
  hasFineHoverPointer,
  isNarrowViewport,
  lastPointerType,
}: InputModeSnapshot): boolean {
  if (!hasFineHoverPointer || isNarrowViewport) {
    return true;
  }
  return lastPointerType === 'touch' || lastPointerType === 'pen';
}

// =========================================================================
// Repeat Modes (off / all / one) & Shuffle Helpers
// =========================================================================
export type RepeatMode = 'off' | 'all' | 'one';

export function cycleRepeatMode(current: RepeatMode): RepeatMode {
  switch (current) {
    case 'off':
      return 'all';
    case 'all':
      return 'one';
    case 'one':
      return 'off';
  }
}

export function shouldNativeLoopTrack(repeatMode: RepeatMode, playlistLength: number): boolean {
  return repeatMode === 'one' || (repeatMode === 'all' && playlistLength === 1);
}

export function pickRandomOtherIndex(
  currentIndex: number,
  playlistLength: number,
  randomFn: () => number = Math.random,
): number {
  if (playlistLength <= 1) return 0;
  const safeCurrent = currentIndex >= 0 && currentIndex < playlistLength ? currentIndex : 0;
  const raw = Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * (playlistLength - 1));
  return raw >= safeCurrent ? raw + 1 : raw;
}

export function resolveNextIndexOnTrackEnd(
  currentIndex: number,
  playlistLength: number,
  repeatMode: RepeatMode,
  shuffleEnabled: boolean,
  randomFn: () => number = Math.random,
): number | null {
  if (playlistLength <= 0 || repeatMode === 'one') {
    return null;
  }
  if (playlistLength === 1) {
    // repeatMode === 'all' loops natively via shouldNativeLoopTrack
    return null;
  }
  if (shuffleEnabled) {
    return pickRandomOtherIndex(currentIndex, playlistLength, randomFn);
  }
  const safeCurrent = currentIndex >= 0 && currentIndex < playlistLength ? currentIndex : 0;
  if (safeCurrent + 1 < playlistLength) {
    return safeCurrent + 1;
  }
  return repeatMode === 'all' ? 0 : null;
}

export function resolveShuffledTrackStep(
  currentIndex: number,
  playlistLength: number,
  shuffleEnabled: boolean,
  direction: 'next' | 'prev',
  randomFn: () => number = Math.random,
): number | null {
  if (playlistLength <= 1) return null;
  if (shuffleEnabled) {
    return pickRandomOtherIndex(currentIndex, playlistLength, randomFn);
  }
  const safeCurrent = currentIndex >= 0 && currentIndex < playlistLength ? currentIndex : 0;
  if (direction === 'next') {
    return (safeCurrent + 1) % playlistLength;
  }
  return safeCurrent === 0 ? playlistLength - 1 : safeCurrent - 1;
}

export function removePlaylistItemAt<T>(
  items: readonly T[],
  currentIndex: number,
  removeIndex: number,
): { items: T[]; currentIndex: number; removedActive: boolean } {
  if (removeIndex < 0 || removeIndex >= items.length) {
    return { items: [...items], currentIndex, removedActive: false };
  }
  const nextItems = items.filter((_, i) => i !== removeIndex);
  if (nextItems.length === 0) {
    return { items: [], currentIndex: 0, removedActive: true };
  }
  if (removeIndex < currentIndex) {
    return { items: nextItems, currentIndex: currentIndex - 1, removedActive: false };
  }
  if (removeIndex === currentIndex) {
    return {
      items: nextItems,
      currentIndex: Math.min(currentIndex, nextItems.length - 1),
      removedActive: true,
    };
  }
  return { items: nextItems, currentIndex, removedActive: false };
}

// =========================================================================
// Playback Resume Position Helpers
// =========================================================================
export const MIN_RESUME_DURATION_SECS = 30;
export const MIN_RESUME_TIME_SECS = 5;
export const MIN_RESUME_REMAINING_SECS = 8;
export const MAX_RESUME_RATIO = 0.95;
export const MAX_RESUME_ENTRIES = 50;

export function shouldSaveResumePosition(currentTime: number, duration: number): boolean {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return false;
  if (duration < MIN_RESUME_DURATION_SECS) return false;
  if (currentTime < MIN_RESUME_TIME_SECS) return false;
  if (currentTime >= duration - MIN_RESUME_REMAINING_SECS) return false;
  if (currentTime / duration >= MAX_RESUME_RATIO) return false;
  return true;
}

export function resolveResumePosition(
  savedTime: number | undefined,
  duration: number,
): number | null {
  if (typeof savedTime !== 'number' || !Number.isFinite(savedTime)) return null;
  if (!shouldSaveResumePosition(savedTime, duration)) return null;
  return Math.floor(savedTime);
}

export function updateResumePositions(
  positions: Record<string, number>,
  id: string,
  currentTime: number,
  duration: number,
): Record<string, number> {
  if (!id) return positions;
  const shouldSave = shouldSaveResumePosition(currentTime, duration);
  if (!shouldSave) {
    if (!(id in positions)) return positions;
    const next = { ...positions };
    delete next[id];
    return next;
  }
  const rounded = Math.floor(currentTime);
  if (positions[id] === rounded) return positions;
  const next: Record<string, number> = {};
  for (const [k, v] of Object.entries(positions)) {
    if (k !== id) next[k] = v;
  }
  next[id] = rounded;
  const keys = Object.keys(next);
  if (keys.length > MAX_RESUME_ENTRIES) {
    const trimCount = keys.length - MAX_RESUME_ENTRIES;
    for (let i = 0; i < trimCount; i++) {
      delete next[keys[i]];
    }
  }
  return next;
}

export function clearResumePosition(
  positions: Record<string, number>,
  id: string,
): Record<string, number> {
  if (!(id in positions)) return positions;
  const next = { ...positions };
  delete next[id];
  return next;
}

export function removeResumePositionsForIds(
  positions: Record<string, number>,
  ids: readonly string[],
): Record<string, number> {
  if (ids.length === 0) return positions;
  let changed = false;
  const next = { ...positions };
  for (const id of ids) {
    if (id in next) {
      delete next[id];
      changed = true;
    }
  }
  return changed ? next : positions;
}
