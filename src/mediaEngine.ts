import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import type { UnlistenFn } from '@tauri-apps/api/event';

export interface MpvStatePayload {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  eofReached: boolean;
  voConfigured?: boolean;
}

export interface MpvErrorPayload {
  message: string;
  source?: string;
}

export interface MpvDownloadProgressPayload {
  status: 'checking' | 'downloading' | 'extracting' | 'verifying' | 'done' | 'cancelled' | 'error';
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
  message?: string | null;
}

export const MEDIA_EXTENSIONS = [
  'mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'wmv', 'ogv', '3gp', 'mpeg', 'mpg', 'ts', 'flv',
  'mp3', 'flac', 'wav', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'alac', 'weba',
];

export async function detectMpvBackend(
  onError?: (error: unknown) => void,
): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    return await invoke<boolean>('mpv_is_available');
  } catch (err) {
    onError?.(err);
    return false;
  }
}

export async function takePendingFiles(
  onError?: (error: unknown) => void,
): Promise<string[]> {
  if (!isTauri()) return [];
  try {
    return await invoke<string[]>('take_pending_files');
  } catch (err) {
    onError?.(err);
    return [];
  }
}

export async function checkMediaPathExists(path: string): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    return await invoke<boolean>('check_media_path_exists', { path });
  } catch {
    return true;
  }
}

export async function listenOpenFiles(cb: (paths: string[]) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string[]>('velox://open-files', (e) => {
    if (Array.isArray(e.payload) && e.payload.length > 0) {
      cb(e.payload);
    }
  });
}

export async function listenResetPlayer(cb: () => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen('velox://reset-player', () => {
    cb();
  });
}

export async function listenNativeDrop(
  onHover: (hovering: boolean) => void,
  onDrop: (paths: string[]) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  return getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type === 'enter' || event.payload.type === 'over') {
      onHover(true);
    } else if (event.payload.type === 'leave') {
      onHover(false);
    } else if (event.payload.type === 'drop') {
      onHover(false);
      if (event.payload.paths.length > 0) {
        onDrop(event.payload.paths);
      }
    }
  });
}

export async function openNativeMediaDialog(): Promise<string[] | null> {
  if (!isTauri()) return null;
  const { open: openDialog } = await import('@tauri-apps/plugin-dialog');
  const selected = await openDialog({
    multiple: true,
    filters: [
      {
        name: 'Audio & Video',
        extensions: MEDIA_EXTENSIONS,
      },
    ],
  });
  if (!selected) return null;
  return Array.isArray(selected) ? selected : [selected];
}

export async function openNativeAnyFileDialog(): Promise<string[] | null> {
  if (!isTauri()) return null;
  const { open: openDialog } = await import('@tauri-apps/plugin-dialog');
  const selected = await openDialog({
    multiple: true,
    directory: false,
    title: 'Seleccionar archivo(s) para convertir',
  });
  if (!selected) return null;
  return Array.isArray(selected) ? selected : [selected];
}

export async function openNativeImageDialog(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open: openDialog } = await import('@tauri-apps/plugin-dialog');
  const selected = await openDialog({
    multiple: false,
    directory: false,
    filters: [
      {
        name: 'Images',
        extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'],
      },
    ],
  });
  if (!selected) return null;
  return Array.isArray(selected) ? (selected[0] ?? null) : selected;
}

export function resolveWebMediaUrl(path: string): string {
  return isTauri() ? convertFileSrc(path) : path;
}

export async function setNativeFullscreen(
  fullscreen: boolean,
  onError?: (error: unknown) => void,
): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    await win.setFullscreen(fullscreen);
    return true;
  } catch (err) {
    onError?.(err);
    return false;
  }
}

export async function setNativeKeepAwake(enabled: boolean): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke<void>('set_keep_awake', { enabled });
  } catch {
    // Non-fatal: web wake lock or libmpv screensaver guard remains active.
  }
}

export async function listenMpvState(cb: (state: MpvStatePayload) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<MpvStatePayload>('mpv://state', (e) => cb(e.payload));
}

export async function listenMpvError(cb: (payload: MpvErrorPayload) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<MpvErrorPayload>('mpv://error', (e) => {
    if (e.payload && typeof e.payload.message === 'string') {
      cb(e.payload);
    }
  });
}

export async function listenMpvDownloadProgress(
  cb: (payload: MpvDownloadProgressPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<MpvDownloadProgressPayload>('velox://mpv-download-progress', (e) => {
    if (e.payload && typeof e.payload.status === 'string') {
      cb(e.payload);
    }
  });
}

export const mpvApi = {
  ensureBinary: () => invoke<boolean>('mpv_ensure_binary'),
  cancelDownload: () => invoke<void>('mpv_cancel_download'),
  load: (path: string, isVideo = true) => invoke<void>('mpv_load', { path, isVideo }),
  playPause: (play?: boolean) => invoke<void>('mpv_play_pause', { play: play ?? null }),
  seek: (seconds: number, relative: boolean) => invoke<void>('mpv_seek', { seconds, relative }),
  frameStep: (forward: boolean) => invoke<void>('mpv_frame_step', { forward }),
  setVolume: (volume: number, muted: boolean) => invoke<void>('mpv_set_volume', { volume, muted }),
  setSpeed: (speed: number) => invoke<void>('mpv_set_speed', { speed }),
  setLoop: (looping: boolean) => invoke<void>('mpv_set_loop', { looping }),
  setCompressor: (enabled: boolean) => invoke<void>('mpv_set_compressor', { enabled }),
  stop: () => invoke<void>('mpv_stop'),
};
