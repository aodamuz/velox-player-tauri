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
    return 'Formato de audio no compatible con el motor web';
  }
  // HTMLMediaElement MediaError codes: 1=ABORTED, 2=NETWORK, 3=DECODE, 4=SRC_NOT_SUPPORTED
  switch (errorCode) {
    case 2:
      return 'Error de red al cargar el video';
    case 3:
      return 'Error al decodificar el video';
    case 4:
      return 'Formato o códec de video no compatible';
    default:
      return 'Error de reproducción';
  }
}

export function formatErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name || 'Error desconocido';
  }
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return trimmed.length > 0 ? trimmed : 'Error desconocido';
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
  return fallback && fallback !== '[object Object]' ? fallback : 'Error desconocido';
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

