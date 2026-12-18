export type ConversionFormatId =
  | 'mp3'
  | 'wav'
  | 'flac'
  | 'aac'
  | 'ogg'
  | 'opus'
  | 'mp4'
  | 'mkv'
  | 'webm'
  | 'mov'
  | 'avi';

export type MediaKind = 'audio' | 'video';

export interface ConversionFormatOption {
  id: ConversionFormatId;
  label: string;
  extension: string;
  mimeType: string;
  kind: MediaKind;
}

export const CONVERSION_FORMATS: readonly ConversionFormatOption[] = [
  { id: 'mp3', label: 'MP3', extension: 'mp3', mimeType: 'audio/mpeg', kind: 'audio' },
  { id: 'wav', label: 'WAV', extension: 'wav', mimeType: 'audio/wav', kind: 'audio' },
  { id: 'flac', label: 'FLAC', extension: 'flac', mimeType: 'audio/flac', kind: 'audio' },
  { id: 'aac', label: 'AAC', extension: 'aac', mimeType: 'audio/aac', kind: 'audio' },
  { id: 'ogg', label: 'OGG', extension: 'ogg', mimeType: 'audio/ogg', kind: 'audio' },
  { id: 'opus', label: 'OPUS', extension: 'opus', mimeType: 'audio/opus', kind: 'audio' },
  { id: 'mp4', label: 'MP4', extension: 'mp4', mimeType: 'video/mp4', kind: 'video' },
  { id: 'mkv', label: 'MKV', extension: 'mkv', mimeType: 'video/x-matroska', kind: 'video' },
  { id: 'webm', label: 'WEBM', extension: 'webm', mimeType: 'video/webm', kind: 'video' },
  { id: 'mov', label: 'MOV', extension: 'mov', mimeType: 'video/quicktime', kind: 'video' },
  { id: 'avi', label: 'AVI', extension: 'avi', mimeType: 'video/x-msvideo', kind: 'video' },
] as const;

const FORMAT_BY_ID: ReadonlyMap<ConversionFormatId, ConversionFormatOption> = new Map(
  CONVERSION_FORMATS.map((fmt) => [fmt.id, fmt]),
);

const AUDIO_CONVERSION_FORMATS: readonly ConversionFormatOption[] = CONVERSION_FORMATS.filter(
  (fmt) => fmt.kind === 'audio',
);

export interface ConvertSourceRef {
  id: string;
  title: string;
  isAudio: boolean;
}

export type ContextZone = 'player' | 'history-item' | 'history-empty' | 'stage-empty';

export type ContextTargetMode = 'current' | 'history-item' | 'selected-history' | 'all-history';

export interface ResolvedContextTarget {
  mode: ContextTargetMode;
  items: ConvertSourceRef[];
}

export function getFormatOption(id: ConversionFormatId): ConversionFormatOption {
  const found = FORMAT_BY_ID.get(id);
  if (!found) {
    throw new Error(`Unsupported conversion format: ${id}`);
  }
  return found;
}

export interface ConversionFormatGroup {
  kind: MediaKind;
  title: string;
  formats: ConversionFormatOption[];
}

export function groupConversionFormats(
  formats: readonly ConversionFormatOption[],
): ConversionFormatGroup[] {
  const audioFormats: ConversionFormatOption[] = [];
  const videoFormats: ConversionFormatOption[] = [];
  for (let i = 0; i < formats.length; i++) {
    const f = formats[i];
    if (f.kind === 'audio') {
      audioFormats.push(f);
    } else {
      videoFormats.push(f);
    }
  }
  const groups: ConversionFormatGroup[] = [];
  if (audioFormats.length > 0) {
    groups.push({ kind: 'audio', title: 'Audio', formats: audioFormats });
  }
  if (videoFormats.length > 0) {
    groups.push({ kind: 'video', title: 'Video', formats: videoFormats });
  }
  return groups;
}

export interface ContextMenuLabels {
  headerLabel: string;
  convertLabel: string;
}

export function getContextMenuLabels(target: ResolvedContextTarget): ContextMenuLabels {
  const count = target.items.length;

  if ((target.mode === 'current' || target.mode === 'history-item') && target.items[0]) {
    return {
      headerLabel: target.items[0].title,
      convertLabel: target.mode === 'current' ? 'Convertir actual a' : 'Convertir a',
    };
  }

  if (target.mode === 'selected-history') {
    return {
      headerLabel: `${count} seleccionados`,
      convertLabel: `Convertir seleccionados (${count})`,
    };
  }

  return {
    headerLabel: count > 0 ? `Historial completo (${count})` : 'Historial vacío',
    convertLabel: count > 0 ? `Convertir historial (${count})` : 'Convertir historial',
  };
}

/**
 * Returns only formats valid for the given target item(s):
 * - Audio-only sources only offer audio formats (MP3, WAV, FLAC, AAC, OGG, OPUS).
 * - If at least one source is a video, offer both video formats and audio extraction formats.
 */
export function getAvailableFormatsForItems(
  items: readonly Pick<ConvertSourceRef, 'isAudio'>[],
): ConversionFormatOption[] {
  if (items.length === 0) {
    return [];
  }
  const hasVideo = items.some((item) => !item.isAudio);
  return hasVideo ? [...CONVERSION_FORMATS] : [...AUDIO_CONVERSION_FORMATS];
}

export interface ResolveContextTargetInput {
  zone: ContextZone;
  clickedHistoryId?: string | null;
  currentItem: ConvertSourceRef | null;
  history: readonly ConvertSourceRef[];
  selectedHistoryIds: readonly string[];
}

/**
 * Determines which file(s) a right-click context menu applies to:
 * 1. Right-click on a history item -> only that item.
 * 2. Right-click on the player while something is loaded -> currently playing item.
 * 3. Right-click anywhere else (idle player, history drawer background) ->
 *    selected history items if any are checked, otherwise all history items.
 */
export function resolveContextTarget(input: ResolveContextTargetInput): ResolvedContextTarget {
  if (input.zone === 'history-item' && input.clickedHistoryId) {
    const match = input.history.find((entry) => entry.id === input.clickedHistoryId);
    return {
      mode: 'history-item',
      items: match ? [match] : [],
    };
  }

  if (input.zone === 'player' && input.currentItem) {
    return {
      mode: 'current',
      items: [input.currentItem],
    };
  }

  if (input.selectedHistoryIds.length > 0) {
    const selectedSet = new Set(input.selectedHistoryIds);
    const selectedItems = input.history.filter((entry) => selectedSet.has(entry.id));
    if (selectedItems.length > 0) {
      return {
        mode: 'selected-history',
        items: selectedItems,
      };
    }
  }

  return {
    mode: 'all-history',
    items: [...input.history],
  };
}

export function buildOutputFilename(inputName: string, targetFormat: ConversionFormatId): string {
  const fmt = getFormatOption(targetFormat);
  const slashIdx = Math.max(inputName.lastIndexOf('/'), inputName.lastIndexOf('\\'));
  const baseName = slashIdx >= 0 ? inputName.slice(slashIdx + 1) : inputName;
  const dotIdx = baseName.lastIndexOf('.');
  const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName || 'archivo';
  const currentExt = dotIdx > 0 ? baseName.slice(dotIdx + 1).toLowerCase() : '';

  if (currentExt === fmt.extension) {
    return `${stem}_convertido.${fmt.extension}`;
  }
  return `${stem}.${fmt.extension}`;
}

export function buildFfmpegCodecArgs(
  targetFormat: ConversionFormatId,
  inputIsAudioOnly: boolean,
  native = false,
): string[] {
  const fmt = getFormatOption(targetFormat);
  const x264Preset = native ? 'veryfast' : 'ultrafast';

  if (fmt.kind === 'audio') {
    const base: string[] = [];
    if (!inputIsAudioOnly) {
      base.push('-vn');
    }
    switch (targetFormat) {
      case 'mp3':
        return [...base, '-c:a', 'libmp3lame', '-b:a', '192k'];
      case 'wav':
        return [...base, '-c:a', 'pcm_s16le'];
      case 'flac':
        return [...base, '-c:a', 'flac'];
      case 'aac':
        return [...base, '-c:a', 'aac', '-b:a', '192k', '-f', 'adts'];
      case 'ogg':
        return [...base, '-c:a', 'libvorbis', '-q:a', '5'];
      case 'opus':
        return [...base, '-c:a', 'libopus', '-b:a', '128k'];
    }
  }

  switch (targetFormat) {
    case 'mp4':
      return [
        '-vf',
        'pad=ceil(iw/2)*2:ceil(ih/2)*2',
        '-c:v',
        'libx264',
        '-preset',
        x264Preset,
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
      ];
    case 'mkv':
      return [
        '-c:v',
        'libx264',
        '-preset',
        x264Preset,
        '-crf',
        '23',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
      ];
    case 'webm':
      return [
        '-c:v',
        'libvpx',
        '-crf',
        '30',
        '-b:v',
        '1M',
        '-deadline',
        'realtime',
        '-cpu-used',
        '4',
        '-c:a',
        'libopus',
        '-b:a',
        '128k',
      ];
    case 'mov':
      return [
        '-vf',
        'pad=ceil(iw/2)*2:ceil(ih/2)*2',
        '-c:v',
        'libx264',
        '-preset',
        x264Preset,
        '-crf',
        '23',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
      ];
    case 'avi':
      return [
        '-c:v',
        'mpeg4',
        '-q:v',
        '5',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '192k',
      ];
    default:
      return [];
  }
}

export function buildFfmpegArgs(
  inputPath: string,
  outputPath: string,
  targetFormat: ConversionFormatId,
  inputIsAudioOnly: boolean,
  native = false,
): string[] {
  return [
    '-i',
    inputPath,
    ...buildFfmpegCodecArgs(targetFormat, inputIsAudioOnly, native),
    outputPath,
  ];
}

export interface ContextMenuPosition {
  x: number;
  y: number;
  openSubmenuLeft: boolean;
}

/**
 * Clamps context menu coordinates inside the viewport and flips submenu left if near right edge.
 */
export function clampContextMenuPosition(
  clientX: number,
  clientY: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  submenuWidth = 176,
  padding = 8,
): ContextMenuPosition {
  const maxX = Math.max(padding, viewportWidth - menuWidth - padding);
  const maxY = Math.max(padding, viewportHeight - menuHeight - padding);
  const x = Math.min(Math.max(padding, clientX), maxX);
  const y = Math.min(Math.max(padding, clientY), maxY);
  const openSubmenuLeft = x + menuWidth + submenuWidth + padding > viewportWidth;
  return { x, y, openSubmenuLeft };
}
