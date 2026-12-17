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

const WEB_NATIVE_AUDIO_EXTS = new Set([
  'mp3',
  'flac',
  'wav',
  'aac',
  'm4a',
  'ogg',
  'opus',
  'weba',
]);

export function shouldUseMpvForMedia(
  mpvAvailable: boolean,
  item: { isAudio: boolean; path?: string } | null,
): boolean {
  if (!mpvAvailable || !item || !item.path) {
    return false;
  }
  if (!item.isAudio) {
    return true;
  }
  const dot = item.path.lastIndexOf('.');
  const ext = dot >= 0 ? item.path.slice(dot + 1).toLowerCase() : '';
  return !WEB_NATIVE_AUDIO_EXTS.has(ext);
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

