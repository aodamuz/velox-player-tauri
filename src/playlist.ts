import { __ } from './localization';

const VIDEO_EXTS = new Set([
  'mp4',
  'm4v',
  'mkv',
  'webm',
  'mov',
  'avi',
  'wmv',
  'ogv',
  '3gp',
  'mpeg',
  'mpg',
  'ts',
  'flv',
]);

const AUDIO_EXTS = new Set([
  'mp3',
  'flac',
  'wav',
  'aac',
  'm4a',
  'ogg',
  'opus',
  'wma',
  'alac',
  'weba',
]);

export interface MediaItem {
  id: string;
  file?: File;
  path?: string;
  title: string;
  subtitle: string;
  isAudio: boolean;
  url: string;
}

export function isSupportedMediaPath(path: string): boolean {
  const ext = getExtension(path);
  return VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext);
}

export function isAudioPath(path: string): boolean {
  return AUDIO_EXTS.has(getExtension(path));
}

export function createMediaItemFromPath(path: string, url: string): MediaItem {
  const normalized = path.replace(/\\/g, '/');
  const parts = normalized.split('/');
  const title = parts[parts.length - 1] || path;
  const parent = parts.length >= 2 ? parts[parts.length - 2] : '';
  return {
    id: `path::${path}`,
    path,
    title,
    subtitle: parent || __('Local file'),
    isAudio: isAudioPath(path),
    url,
  };
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) return '';
  return filename.slice(idx + 1).toLowerCase();
}

export function isSupportedMediaFile(file: File): boolean {
  const ext = getExtension(file.name);
  if (VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext)) return true;
  if (file.type.startsWith('video/') || file.type.startsWith('audio/')) return true;
  return false;
}

export function isAudioFile(file: File): boolean {
  const ext = getExtension(file.name);
  if (AUDIO_EXTS.has(ext)) return true;
  if (VIDEO_EXTS.has(ext)) return false;
  return file.type.startsWith('audio/');
}

export function buildMediaId(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  const base = rel && rel.length > 0 ? rel : file.name;
  return `${base}::${file.size}::${file.lastModified}`;
}

export function extractSubtitle(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  if (rel && rel.includes('/')) {
    const parts = rel.split('/');
    if (parts.length >= 2) {
      return parts[parts.length - 2] || __('Local file');
    }
  }
  return __('Local file');
}

/// Natural alphanumeric comparison so `Episode 2.mkv` sorts before `Episode 10.mkv`.
export function naturalCompare(a: string, b: string): number {
  let ia = 0;
  let ib = 0;

  while (ia < a.length && ib < b.length) {
    const ca = a.charCodeAt(ia);
    const cb = b.charCodeAt(ib);
    const da = ca >= 48 && ca <= 57;
    const db = cb >= 48 && cb <= 57;

    if (da && db) {
      let na = 0;
      let lenA = 0;
      while (ia < a.length && a.charCodeAt(ia) >= 48 && a.charCodeAt(ia) <= 57) {
        na = na * 10 + (a.charCodeAt(ia) - 48);
        lenA++;
        ia++;
      }

      let nb = 0;
      let lenB = 0;
      while (ib < b.length && b.charCodeAt(ib) >= 48 && b.charCodeAt(ib) <= 57) {
        nb = nb * 10 + (b.charCodeAt(ib) - 48);
        lenB++;
        ib++;
      }

      if (na !== nb) return na - nb;
      if (lenA !== lenB) return lenA - lenB;
    } else {
      const la = a[ia].toLowerCase();
      const lb = b[ib].toLowerCase();
      if (la < lb) return -1;
      if (la > lb) return 1;
      ia++;
      ib++;
    }
  }

  return a.length - b.length;
}
