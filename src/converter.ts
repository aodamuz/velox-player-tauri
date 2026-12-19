import { __ } from './localization';

export type ConversionFormatId = 'mp3' | 'wav' | 'mp4';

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
  { id: 'mp4', label: 'MP4', extension: 'mp4', mimeType: 'video/mp4', kind: 'video' },
] as const;

const FORMAT_BY_ID: ReadonlyMap<ConversionFormatId, ConversionFormatOption> = new Map(
  CONVERSION_FORMATS.map((fmt) => [fmt.id, fmt]),
);

export type SampleRateOption = 'original' | 44100 | 48000 | 96000;
export type ChannelsOption = 'original' | 1 | 2;
export type Mp3BitrateMode = 'cbr' | 'vbr';
export type WavCodecOption = 'pcm_s16le' | 'pcm_s24le' | 'pcm_f32le';
export type Mp4VideoMode = 'crf' | 'bitrate' | 'copy';
export type Mp4ResolutionPreset =
  | 'original'
  | '2160p'
  | '1440p'
  | '1080p'
  | '720p'
  | '480p'
  | 'custom';
export type Mp4FpsOption = 'original' | 24 | 30 | 60;
export type Mp4PresetOption = 'ultrafast' | 'veryfast' | 'fast' | 'medium' | 'slow';

export interface ConversionOptions {
  preserveMetadata: boolean;
  extractCoverOnWav: boolean;
  extractVideoFrameAsCover: boolean;
  videoCoverTimePercent: number;
  sampleRate: SampleRateOption;
  channels: ChannelsOption;
  mp3Mode: Mp3BitrateMode;
  mp3BitrateKbps: number;
  mp3VbrQuality: number;
  wavCodec: WavCodecOption;
  mp4VideoMode: Mp4VideoMode;
  mp4Crf: number;
  mp4VideoBitrateKbps: number;
  mp4Resolution: Mp4ResolutionPreset;
  mp4CustomWidth?: number;
  mp4CustomHeight?: number;
  mp4Fps: Mp4FpsOption;
  mp4Preset: Mp4PresetOption;
  mp4AudioBitrateKbps: number;
}

/** Lowest widely-compatible frame rate for static-image MP4 video streams. */
export const STILL_IMAGE_FPS = 1;
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'bmp'] as const;
export const VIDEO_COVER_POSITION_PRESETS = [
  { value: 0, label: '0%' },
  { value: 10, label: '10%' },
  { value: 25, label: '25%' },
  { value: 50, label: '50%' },
] as const;

export const MP3_BITRATE_PRESETS = [128, 192, 256, 320] as const;
export const MP3_VBR_PRESETS = [
  { value: 0, label: 'V0 (~245 kbps)' },
  { value: 1, label: 'V1 (~225 kbps)' },
  { value: 2, label: 'V2 (~190 kbps)' },
  { value: 3, label: 'V3 (~175 kbps)' },
  { value: 4, label: 'V4 (~165 kbps)' },
] as const;
export const AAC_BITRATE_PRESETS = [96, 128, 192, 256, 320] as const;

export const MP4_RESOLUTION_PRESETS: readonly {
  id: Mp4ResolutionPreset;
  label: string;
  height?: number;
}[] = [
  { id: 'original', label: 'Original' },
  { id: '2160p', label: '4K (2160p)', height: 2160 },
  { id: '1440p', label: '2K (1440p)', height: 1440 },
  { id: '1080p', label: 'Full HD (1080p)', height: 1080 },
  { id: '720p', label: 'HD (720p)', height: 720 },
  { id: '480p', label: 'SD (480p)', height: 480 },
  { id: 'custom', label: 'Custom' },
] as const;

export const DEFAULT_CONVERSION_OPTIONS: ConversionOptions = {
  preserveMetadata: true,
  extractCoverOnWav: false,
  extractVideoFrameAsCover: false,
  videoCoverTimePercent: 10,
  sampleRate: 'original',
  channels: 'original',
  mp3Mode: 'cbr',
  mp3BitrateKbps: 192,
  mp3VbrQuality: 2,
  wavCodec: 'pcm_s16le',
  mp4VideoMode: 'crf',
  mp4Crf: 23,
  mp4VideoBitrateKbps: 4500,
  mp4Resolution: 'original',
  mp4CustomWidth: 1280,
  mp4CustomHeight: 720,
  mp4Fps: 'original',
  mp4Preset: 'veryfast',
  mp4AudioBitrateKbps: 192,
};

export interface MediaProbeInfo {
  durationSecs?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  hasCoverArt: boolean;
  coverArtStreamIndex?: number;
  coverArtCodec?: string;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  fps?: number;
  sampleRate?: number;
  channels?: number;
  bitrateKbps?: number;
}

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

export const CONVERSION_PREFS_STORAGE_KEY = 'velox_conversion_options_v1';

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
      convertLabel: target.mode === 'current' ? __('Convert current to') : __('Convert to'),
    };
  }

  if (target.mode === 'selected-history') {
    return {
      headerLabel: __(':count selected', { count }),
      convertLabel: __('Convert selected (:count)', { count }),
    };
  }

  return {
    headerLabel: count > 0 ? __('Full history (:count)', { count }) : __('No active file'),
    convertLabel: count > 0 ? __('Convert history (:count)', { count }) : __('Convert file'),
  };
}

/**
 * Returns the supported target formats (MP3, WAV, MP4).
 * Audio inputs can also be converted to MP4 (audio AAC + optional embedded cover art).
 */
export function getAvailableFormatsForItems(
  items: readonly Pick<ConvertSourceRef, 'isAudio'>[],
): ConversionFormatOption[] {
  if (items.length === 0) {
    return [];
  }
  return [...CONVERSION_FORMATS];
}

export interface ResolveContextTargetInput {
  zone: ContextZone;
  clickedHistoryId?: string | null;
  currentItem: ConvertSourceRef | null;
  history: readonly ConvertSourceRef[];
  selectedHistoryIds: readonly string[];
}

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
  const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName || 'file';
  const currentExt = dotIdx > 0 ? baseName.slice(dotIdx + 1).toLowerCase() : '';

  if (currentExt === fmt.extension) {
    return `${stem}_converted.${fmt.extension}`;
  }
  return `${stem}.${fmt.extension}`;
}

export function buildCoverFilename(inputName: string, coverCodec?: string): string {
  const slashIdx = Math.max(inputName.lastIndexOf('/'), inputName.lastIndexOf('\\'));
  const baseName = slashIdx >= 0 ? inputName.slice(slashIdx + 1) : inputName;
  const dotIdx = baseName.lastIndexOf('.');
  const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName || 'file';
  const codec = (coverCodec ?? '').toLowerCase();
  const ext = codec === 'png' ? 'png' : 'jpg';
  return `${stem}_cover.${ext}`;
}

export function sanitizeConversionOptions(raw: unknown): ConversionOptions {
  const def = DEFAULT_CONVERSION_OPTIONS;
  if (!raw || typeof raw !== 'object') {
    return { ...def };
  }
  const obj = raw as Record<string, unknown>;

  const sampleRate: SampleRateOption =
    obj.sampleRate === 44100 || obj.sampleRate === 48000 || obj.sampleRate === 96000
      ? obj.sampleRate
      : 'original';

  const channels: ChannelsOption =
    obj.channels === 1 || obj.channels === 2 ? obj.channels : 'original';

  const mp3Mode: Mp3BitrateMode = obj.mp3Mode === 'vbr' ? 'vbr' : 'cbr';
  const mp3BitrateKbps =
    typeof obj.mp3BitrateKbps === 'number' && Number.isFinite(obj.mp3BitrateKbps)
      ? Math.min(320, Math.max(32, Math.round(obj.mp3BitrateKbps)))
      : def.mp3BitrateKbps;

  const mp3VbrQuality =
    typeof obj.mp3VbrQuality === 'number' && Number.isFinite(obj.mp3VbrQuality)
      ? Math.min(9, Math.max(0, Math.round(obj.mp3VbrQuality)))
      : def.mp3VbrQuality;

  const wavCodec: WavCodecOption =
    obj.wavCodec === 'pcm_s24le' || obj.wavCodec === 'pcm_f32le' ? obj.wavCodec : 'pcm_s16le';

  const mp4VideoMode: Mp4VideoMode =
    obj.mp4VideoMode === 'bitrate' || obj.mp4VideoMode === 'copy' ? obj.mp4VideoMode : 'crf';

  const mp4Crf =
    typeof obj.mp4Crf === 'number' && Number.isFinite(obj.mp4Crf)
      ? Math.min(40, Math.max(14, Math.round(obj.mp4Crf)))
      : def.mp4Crf;

  const mp4VideoBitrateKbps =
    typeof obj.mp4VideoBitrateKbps === 'number' && Number.isFinite(obj.mp4VideoBitrateKbps)
      ? Math.min(50000, Math.max(250, Math.round(obj.mp4VideoBitrateKbps)))
      : def.mp4VideoBitrateKbps;

  const validRes = new Set<Mp4ResolutionPreset>([
    'original',
    '2160p',
    '1440p',
    '1080p',
    '720p',
    '480p',
    'custom',
  ]);
  const mp4Resolution: Mp4ResolutionPreset = validRes.has(obj.mp4Resolution as Mp4ResolutionPreset)
    ? (obj.mp4Resolution as Mp4ResolutionPreset)
    : 'original';

  const mp4CustomWidth =
    typeof obj.mp4CustomWidth === 'number' && Number.isFinite(obj.mp4CustomWidth)
      ? Math.round(obj.mp4CustomWidth)
      : def.mp4CustomWidth;

  const mp4CustomHeight =
    typeof obj.mp4CustomHeight === 'number' && Number.isFinite(obj.mp4CustomHeight)
      ? Math.round(obj.mp4CustomHeight)
      : def.mp4CustomHeight;

  const mp4Fps: Mp4FpsOption =
    obj.mp4Fps === 24 || obj.mp4Fps === 30 || obj.mp4Fps === 60 ? obj.mp4Fps : 'original';

  const validPresets = new Set<Mp4PresetOption>([
    'ultrafast',
    'veryfast',
    'fast',
    'medium',
    'slow',
  ]);
  const mp4Preset: Mp4PresetOption = validPresets.has(obj.mp4Preset as Mp4PresetOption)
    ? (obj.mp4Preset as Mp4PresetOption)
    : def.mp4Preset;

  const mp4AudioBitrateKbps =
    typeof obj.mp4AudioBitrateKbps === 'number' && Number.isFinite(obj.mp4AudioBitrateKbps)
      ? Math.min(512, Math.max(64, Math.round(obj.mp4AudioBitrateKbps)))
      : def.mp4AudioBitrateKbps;

  const videoCoverTimePercent =
    typeof obj.videoCoverTimePercent === 'number' && Number.isFinite(obj.videoCoverTimePercent)
      ? Math.min(95, Math.max(0, Math.round(obj.videoCoverTimePercent)))
      : def.videoCoverTimePercent;

  return {
    preserveMetadata:
      typeof obj.preserveMetadata === 'boolean' ? obj.preserveMetadata : def.preserveMetadata,
    extractCoverOnWav:
      typeof obj.extractCoverOnWav === 'boolean' ? obj.extractCoverOnWav : def.extractCoverOnWav,
    extractVideoFrameAsCover:
      typeof obj.extractVideoFrameAsCover === 'boolean'
        ? obj.extractVideoFrameAsCover
        : def.extractVideoFrameAsCover,
    videoCoverTimePercent,
    sampleRate,
    channels,
    mp3Mode,
    mp3BitrateKbps,
    mp3VbrQuality,
    wavCodec,
    mp4VideoMode,
    mp4Crf,
    mp4VideoBitrateKbps,
    mp4Resolution,
    mp4CustomWidth,
    mp4CustomHeight,
    mp4Fps,
    mp4Preset,
    mp4AudioBitrateKbps,
  };
}

export function loadConversionOptions(): ConversionOptions {
  try {
    const raw = localStorage.getItem(CONVERSION_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONVERSION_OPTIONS };
    return sanitizeConversionOptions(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CONVERSION_OPTIONS };
  }
}

export function saveConversionOptions(options: ConversionOptions): void {
  try {
    localStorage.setItem(CONVERSION_PREFS_STORAGE_KEY, JSON.stringify(options));
  } catch {
    // ignore storage quota errors
  }
}

export function validateConversionOptions(
  targetFormat: ConversionFormatId,
  options: ConversionOptions,
): string | null {
  if (targetFormat === 'mp3' && options.mp3Mode === 'cbr') {
    if (
      !Number.isFinite(options.mp3BitrateKbps) ||
      options.mp3BitrateKbps < 32 ||
      options.mp3BitrateKbps > 320
    ) {
      return __('MP3 bitrate must be between 32 and 320 kbps.');
    }
  }

  if (targetFormat === 'mp4') {
    if (options.mp4VideoMode === 'bitrate') {
      if (
        !Number.isFinite(options.mp4VideoBitrateKbps) ||
        options.mp4VideoBitrateKbps < 250 ||
        options.mp4VideoBitrateKbps > 50000
      ) {
        return __('MP4 video bitrate must be between 250 and 50,000 kbps.');
      }
    }
    if (options.mp4VideoMode === 'crf') {
      if (!Number.isFinite(options.mp4Crf) || options.mp4Crf < 14 || options.mp4Crf > 40) {
        return __('CRF value must be between 14 and 40.');
      }
    }
    if (options.mp4VideoMode !== 'copy' && options.mp4Resolution === 'custom') {
      const w = options.mp4CustomWidth ?? 0;
      const h = options.mp4CustomHeight ?? 0;
      if (!Number.isInteger(w) || !Number.isInteger(h) || w < 160 || h < 120 || w > 7680 || h > 4320) {
        return __('Custom resolution must be between 160×120 and 7680×4320.');
      }
      if (w % 2 !== 0 || h % 2 !== 0) {
        return __('Width and height must be even numbers for H.264 encoding.');
      }
    }
    if (
      !Number.isFinite(options.mp4AudioBitrateKbps) ||
      options.mp4AudioBitrateKbps < 64 ||
      options.mp4AudioBitrateKbps > 512
    ) {
      return __('AAC audio bitrate must be between 64 and 512 kbps.');
    }
  }

  return null;
}

export function buildMp4ScaleFilter(options: ConversionOptions): string {
  if (options.mp4Resolution === 'custom' && options.mp4CustomWidth && options.mp4CustomHeight) {
    const w = Math.max(160, Math.floor(options.mp4CustomWidth / 2) * 2);
    const h = Math.max(120, Math.floor(options.mp4CustomHeight / 2) * 2);
    return `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2`;
  }

  const preset = MP4_RESOLUTION_PRESETS.find((p) => p.id === options.mp4Resolution);
  if (preset?.height) {
    return `scale=-2:'min(ih,${preset.height})',pad=ceil(iw/2)*2:ceil(ih/2)*2`;
  }

  return 'pad=ceil(iw/2)*2:ceil(ih/2)*2';
}

export interface BuildCodecArgsContext {
  inputIsAudioOnly: boolean;
  probe?: MediaProbeInfo | null;
  native?: boolean;
  options?: Partial<ConversionOptions>;
}

function isCompatibleCoverCodec(codec?: string): boolean {
  const c = (codec ?? '').toLowerCase();
  return c === 'mjpeg' || c === 'png';
}

function pushCommonAudioArgs(args: string[], options: ConversionOptions): void {
  if (options.sampleRate !== 'original') {
    args.push('-ar', String(options.sampleRate));
  }
  if (options.channels !== 'original') {
    args.push('-ac', String(options.channels));
  }
}

export interface BuildFfmpegExtraOptions {
  /** Input 1 is a static image to encode into an MP4 video matching the audio duration at STILL_IMAGE_FPS. */
  hasImageInput?: boolean;
  /** Input 1 is an extracted JPEG video frame to embed as ID3v2.3 album cover on MP3 output. */
  hasExternalCoverInput?: boolean;
}

/**
 * Builds FFmpeg input flags for looping a static image as input 1 at 1 fps.
 * Caps the image loop to floor(audioDuration) seconds so the container duration
 * matches the audio exactly without overshooting or truncating VBR audio.
 */
export function buildAudioImageInputArgs(
  imagePath: string,
  durationSecs?: number | null,
): string[] {
  if (durationSecs !== undefined && durationSecs !== null && Number.isFinite(durationSecs) && durationSecs > 0) {
    if (durationSecs < 1) {
      // Omit -loop 1 for sub-second clips to avoid hanging FFmpeg; output -t trims container duration.
      return ['-framerate', String(STILL_IMAGE_FPS), '-i', imagePath];
    }
    return [
      '-loop',
      '1',
      '-framerate',
      String(STILL_IMAGE_FPS),
      '-t',
      String(Math.floor(durationSecs)),
      '-i',
      imagePath,
    ];
  }
  return ['-loop', '1', '-framerate', String(STILL_IMAGE_FPS), '-i', imagePath];
}

export function computeVideoCoverSeekSecs(
  durationSecs: number | undefined | null,
  percent: number,
): number {
  if (!durationSecs || !Number.isFinite(durationSecs) || durationSecs <= 0) {
    return 0;
  }
  const clampedPercent = Number.isFinite(percent) ? Math.min(99, Math.max(0, percent)) : 0;
  const raw = (durationSecs * clampedPercent) / 100;
  const clamped = Math.max(0, Math.min(raw, Math.max(0, durationSecs - 0.1)));
  return Math.round(clamped * 100) / 100;
}

export function buildVideoFrameExtractArgs(
  inputPath: string,
  outputCoverPath: string,
  seekSecs: number,
): string[] {
  const args = ['-y', '-nostdin', '-loglevel', 'error'];
  if (Number.isFinite(seekSecs) && seekSecs > 0) {
    args.push('-ss', seekSecs.toFixed(2));
  }
  args.push('-i', inputPath, '-map', '0:V:0', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '2', outputCoverPath);
  return args;
}

export function buildFfmpegCodecArgs(
  targetFormat: ConversionFormatId,
  inputIsAudioOnly: boolean,
  native = false,
  customOptions?: Partial<ConversionOptions>,
  probe?: MediaProbeInfo | null,
  extra?: BuildFfmpegExtraOptions,
): string[] {
  const merged: ConversionOptions = sanitizeConversionOptions({
    ...DEFAULT_CONVERSION_OPTIONS,
    mp4Preset: native ? 'veryfast' : 'ultrafast',
    ...customOptions,
  });

  const hasCover = Boolean(probe?.hasCoverArt);
  const coverIdx = probe?.coverArtStreamIndex;
  const coverCodec = probe?.coverArtCodec;
  const effectiveAudioOnly = probe ? !probe.hasVideo : inputIsAudioOnly;
  const x264Preset = customOptions?.mp4Preset
    ? merged.mp4Preset
    : native
      ? 'veryfast'
      : 'ultrafast';

  if (targetFormat === 'mp3') {
    const args: string[] = [];
    if (merged.preserveMetadata) {
      args.push('-map_metadata', '0', '-id3v2_version', '3');
    } else {
      args.push('-map_metadata', '-1');
    }

    if (merged.preserveMetadata && extra?.hasExternalCoverInput) {
      args.push(
        '-map',
        '0:a:0',
        '-map',
        '1:v:0',
        '-c:v',
        'copy',
        '-disposition:v:0',
        'attached_pic',
        '-metadata:s:v',
        'title=Album cover',
        '-metadata:s:v',
        'comment=Cover (Front)',
      );
    } else if (merged.preserveMetadata && hasCover && coverIdx !== undefined) {
      args.push('-map', '0:a:0', '-map', `0:${coverIdx}`);
      if (isCompatibleCoverCodec(coverCodec)) {
        args.push('-c:v', 'copy');
      } else {
        args.push('-c:v', 'mjpeg', '-q:v', '2');
      }
      args.push(
        '-disposition:v:0',
        'attached_pic',
        '-metadata:s:v',
        'title=Album cover',
        '-metadata:s:v',
        'comment=Cover (Front)',
      );
    } else if (merged.preserveMetadata && !probe && inputIsAudioOnly) {
      // Without probe info on audio inputs, map audio and optional attached picture safely
      args.push('-map', '0:a:0', '-map', '0:v?');
      args.push('-c:v', 'copy');
    } else {
      args.push('-map', '0:a:0', '-vn');
    }

    args.push('-c:a', 'libmp3lame');
    if (merged.mp3Mode === 'vbr') {
      args.push('-q:a', String(merged.mp3VbrQuality));
    } else {
      args.push('-b:a', `${merged.mp3BitrateKbps}k`);
    }
    pushCommonAudioArgs(args, merged);
    return args;
  }

  if (targetFormat === 'wav') {
    const args: string[] = [];
    if (merged.preserveMetadata) {
      args.push('-map_metadata', '0');
    } else {
      args.push('-map_metadata', '-1');
    }
    // Standard FFmpeg WAV muxer accepts exactly one audio stream and rejects attached cover pictures.
    args.push('-map', '0:a:0', '-vn', '-c:a', merged.wavCodec);
    pushCommonAudioArgs(args, merged);
    return args;
  }

  // MP4 target
  const args: string[] = [];
  if (merged.preserveMetadata) {
    args.push('-map_metadata', '0');
  } else {
    args.push('-map_metadata', '-1');
  }

  if (effectiveAudioOnly && extra?.hasImageInput) {
    args.push('-map', '1:v:0', '-map', '0:a:0');
    args.push('-vf', buildMp4ScaleFilter(merged));
    args.push('-c:v', 'libx264', '-tune', 'stillimage', '-preset', x264Preset);
    if (merged.mp4VideoMode === 'bitrate') {
      args.push('-b:v', `${merged.mp4VideoBitrateKbps}k`);
    } else {
      args.push('-crf', String(merged.mp4Crf));
    }
    args.push('-pix_fmt', 'yuv420p', '-r', String(STILL_IMAGE_FPS));
    args.push('-c:a', 'aac', '-b:a', `${merged.mp4AudioBitrateKbps}k`);
    pushCommonAudioArgs(args, merged);
    const dur = probe?.durationSecs;
    if (dur !== undefined && Number.isFinite(dur) && dur > 0 && dur < 1) {
      args.push('-t', dur.toFixed(3));
    } else if (!dur || !Number.isFinite(dur) || dur <= 0) {
      args.push('-shortest');
    }
    args.push('-movflags', '+faststart');
    return args;
  }

  if (effectiveAudioOnly) {
    args.push('-map', '0:a:0');
    if (merged.preserveMetadata && hasCover && coverIdx !== undefined) {
      args.push('-map', `0:${coverIdx}`);
      if (isCompatibleCoverCodec(coverCodec)) {
        args.push('-c:v', 'copy');
      } else {
        args.push('-c:v', 'mjpeg', '-q:v', '2');
      }
      args.push('-disposition:v:0', 'attached_pic');
    }
    args.push('-c:a', 'aac', '-b:a', `${merged.mp4AudioBitrateKbps}k`);
    pushCommonAudioArgs(args, merged);
    args.push('-movflags', '+faststart');
    return args;
  }

  // Video -> MP4
  if (merged.mp4VideoMode === 'copy') {
    args.push('-map', '0:V:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart');
    return args;
  }

  args.push('-map', '0:V:0', '-map', '0:a:0?');
  args.push('-vf', buildMp4ScaleFilter(merged));
  args.push('-c:v', 'libx264', '-preset', x264Preset);

  if (merged.mp4VideoMode === 'bitrate') {
    args.push('-b:v', `${merged.mp4VideoBitrateKbps}k`);
  } else {
    args.push('-crf', String(merged.mp4Crf));
  }

  args.push('-pix_fmt', 'yuv420p');
  if (merged.mp4Fps !== 'original') {
    args.push('-r', String(merged.mp4Fps));
  }

  args.push('-c:a', 'aac', '-b:a', `${merged.mp4AudioBitrateKbps}k`);
  pushCommonAudioArgs(args, merged);
  args.push('-movflags', '+faststart');
  return args;
}

export function buildFfmpegArgs(
  inputPath: string,
  outputPath: string,
  targetFormat: ConversionFormatId,
  inputIsAudioOnly: boolean,
  native = false,
  customOptions?: Partial<ConversionOptions>,
  probe?: MediaProbeInfo | null,
  extraInputArgs?: readonly string[],
  extra?: BuildFfmpegExtraOptions,
): string[] {
  return [
    '-i',
    inputPath,
    ...(extraInputArgs ?? []),
    ...buildFfmpegCodecArgs(targetFormat, inputIsAudioOnly, native, customOptions, probe, extra),
    outputPath,
  ];
}

export function buildCoverExtractArgs(
  inputPath: string,
  outputCoverPath: string,
  coverStreamIndex: number,
  coverCodec?: string,
): string[] {
  const args = ['-y', '-nostdin', '-loglevel', 'error', '-i', inputPath, '-map', `0:${coverStreamIndex}`, '-frames:v', '1'];
  if (isCompatibleCoverCodec(coverCodec)) {
    args.push('-c:v', 'copy');
  } else {
    args.push('-c:v', 'mjpeg', '-q:v', '2');
  }
  args.push(outputCoverPath);
  return args;
}

export function parseFfmpegDurationSecs(stderr: string): number | undefined {
  const match = stderr.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/i);
  if (!match) return undefined;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  const secs = Number(match[3]);
  const total = hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total > 0 ? total : undefined;
}

/**
 * Parses `ffmpeg -i <file> -hide_banner` stderr output so we can inspect media
 * tracks and cover art without requiring or bundling a separate `ffprobe` binary.
 */
export function parseFfmpegProbeStderr(stderr: string): MediaProbeInfo {
  const durationSecs = parseFfmpegDurationSecs(stderr);

  const bitrateMatch = stderr.match(/Duration:[^\n]*bitrate:\s*(\d+)\s*kb\/s/i);
  const bitrateKbps = bitrateMatch ? Number(bitrateMatch[1]) : undefined;

  let hasVideo = false;
  let hasAudio = false;
  let hasCoverArt = false;
  let coverArtStreamIndex: number | undefined;
  let coverArtCodec: string | undefined;
  let videoCodec: string | undefined;
  let audioCodec: string | undefined;
  let width: number | undefined;
  let height: number | undefined;
  let fps: number | undefined;
  let sampleRate: number | undefined;
  let channels: number | undefined;

  const lines = stderr.split(/\r?\n/);
  for (const line of lines) {
    const streamMatch = line.match(
      /^\s*Stream\s+#\d+:(\d+)(?:\[[^\]]*\]|\([^)]*\))*:\s*(Video|Audio):\s*(.+)$/i,
    );
    if (!streamMatch) continue;

    const streamIndex = Number(streamMatch[1]);
    const streamType = streamMatch[2].toLowerCase();
    const details = streamMatch[3];
    const codec = details.split(/[,\s]/)[0]?.trim().toLowerCase() || undefined;

    if (streamType === 'video') {
      const isAttachedPic =
        /\(attached pic\)/i.test(details) ||
        codec === 'mjpeg' ||
        codec === 'png' ||
        codec === 'bmp' ||
        codec === 'webp';

      if (isAttachedPic && (/\(attached pic\)/i.test(details) || !/\b\d+(?:\.\d+)?\s*fps\b/i.test(details))) {
        if (!hasCoverArt) {
          hasCoverArt = true;
          coverArtStreamIndex = streamIndex;
          coverArtCodec = codec;
        }
        continue;
      }

      if (!hasVideo) {
        hasVideo = true;
        videoCodec = codec;
        const dimMatch = details.match(/\b(\d{2,5})x(\d{2,5})\b/);
        if (dimMatch) {
          width = Number(dimMatch[1]);
          height = Number(dimMatch[2]);
        }
        const fpsMatch = details.match(/\b(\d+(?:\.\d+)?)\s*fps\b/i);
        if (fpsMatch) {
          fps = Number(fpsMatch[1]);
        }
      }
    } else if (streamType === 'audio') {
      if (!hasAudio) {
        hasAudio = true;
        audioCodec = codec;
        const srMatch = details.match(/\b(\d{4,6})\s*Hz\b/i);
        if (srMatch) {
          sampleRate = Number(srMatch[1]);
        }
        if (/\bmono\b/i.test(details)) {
          channels = 1;
        } else if (/\bstereo\b/i.test(details)) {
          channels = 2;
        } else {
          const chMatch = details.match(/\b(\d+)\s*channels?\b/i);
          if (chMatch) {
            channels = Number(chMatch[1]);
          }
        }
      }
    }
  }

  return {
    durationSecs,
    hasVideo,
    hasAudio,
    hasCoverArt,
    coverArtStreamIndex,
    coverArtCodec,
    videoCodec,
    audioCodec,
    width,
    height,
    fps,
    sampleRate,
    channels,
    bitrateKbps,
  };
}

export function formatProbeSummary(probe: MediaProbeInfo): string {
  const parts: string[] = [];
  if (probe.durationSecs && probe.durationSecs > 0) {
    const mins = Math.floor(probe.durationSecs / 60);
    const secs = Math.floor(probe.durationSecs % 60);
    parts.push(`${mins}:${String(secs).padStart(2, '0')}`);
  }
  if (probe.hasVideo && probe.width && probe.height) {
    parts.push(`${probe.width}×${probe.height}`);
  }
  if (probe.hasVideo && probe.fps) {
    parts.push(`${Number(probe.fps.toFixed(2))} fps`);
  }
  if (probe.videoCodec) {
    parts.push(probe.videoCodec.toUpperCase());
  }
  if (probe.audioCodec) {
    parts.push(probe.audioCodec.toUpperCase());
  }
  if (probe.sampleRate) {
    parts.push(`${(probe.sampleRate / 1000).toFixed(probe.sampleRate % 1000 === 0 ? 0 : 1)} kHz`);
  }
  if (probe.channels === 1) {
    parts.push(__('Mono'));
  } else if (probe.channels === 2) {
    parts.push(__('Stereo'));
  } else if (probe.channels && probe.channels > 2) {
    parts.push(`${probe.channels} ch`);
  }
  if (probe.bitrateKbps) {
    parts.push(`${probe.bitrateKbps} kbps`);
  }
  if (probe.hasCoverArt) {
    parts.push(__('With cover art'));
  }
  return parts.join(' · ');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ContextMenuPosition {
  x: number;
  y: number;
  openSubmenuLeft: boolean;
}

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
