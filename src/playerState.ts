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

export function shouldUseTransparentWebview(isMpvMode: boolean, hasVideo: boolean): boolean {
  return isMpvMode && hasVideo;
}

export function shouldUseMpvForMedia(
  mpvAvailable: boolean,
  item: { isAudio: boolean; path?: string } | null,
): boolean {
  if (!mpvAvailable || !item || !item.path || item.isAudio) {
    return false;
  }
  return true;
}

export function shouldAllowMpvFallbackOnError(
  mpvAvailable: boolean,
  item: { isAudio: boolean; path?: string; id: string } | null,
  fallbackIds: ReadonlySet<string>,
): boolean {
  if (!mpvAvailable || !item || !item.path || item.isAudio) {
    return false;
  }
  return !fallbackIds.has(item.id);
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

