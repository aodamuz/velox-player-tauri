import { convertFileSrc, isTauri } from '@tauri-apps/api/core';
import type { TargetedDragEvent, TargetedEvent } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  AAC_BITRATE_PRESETS,
  ChannelsOption,
  CONVERSION_FORMATS,
  ConversionFormatId,
  ConversionOptions,
  formatProbeSummary,
  loadConversionOptions,
  MP3_BITRATE_PRESETS,
  MP3_VBR_PRESETS,
  MP4_RESOLUTION_PRESETS,
  Mp4FpsOption,
  Mp4PresetOption,
  Mp4ResolutionPreset,
  SampleRateOption,
  saveConversionOptions,
  validateConversionOptions,
  VIDEO_COVER_POSITION_PRESETS,
  WavCodecOption,
} from '../../converter';
import {
  type ConversionImageSource,
  type ConversionSourceItem,
  type FfmpegDownloadVariant,
  type FfmpegSourceStatus,
  getFfmpegStatus,
  probeConversionSource,
} from '../../ffmpegRunner';
import { __ } from '../../localization';
import { openNativeImageDialog } from '../../mediaEngine';
import { useLocale } from '../../modules/useLocale';
import {
  CloseIcon,
  ConvertIcon,
  FilmIcon,
  FolderOpenIcon,
  ImageIcon,
  MusicNoteIcon,
  TrashIcon,
} from '../Icons';
import { pure } from '../pure';

interface ConversionDialogProps {
  open: boolean;
  initialFormat: ConversionFormatId;
  sources: ConversionSourceItem[];
  onPickMoreFiles: () => void;
  onAddDroppedFiles: (files: FileList) => void;
  onRemoveSource: (id: string) => void;
  onStart: (
    sources: ConversionSourceItem[],
    format: ConversionFormatId,
    options: ConversionOptions,
    ffmpegVariant?: FfmpegDownloadVariant,
    videoCoverImage?: ConversionImageSource | null,
  ) => void;
  onClose: () => void;
}

const VIDEO_BITRATE_PRESETS = [2000, 4500, 8000, 14000] as const;
const MP3_MODE_OPTIONS = ['cbr', 'vbr'] as const;
const MP4_VIDEO_MODE_OPTIONS = [
  { id: 'crf', label: 'Quality (CRF)' },
  { id: 'bitrate', label: 'Fixed bitrate' },
  { id: 'copy', label: 'Direct copy' },
] as const;
const OPTIONS_PERSIST_DEBOUNCE_MS = 250;

function ConversionDialogInner({
  open,
  initialFormat,
  sources,
  onPickMoreFiles,
  onAddDroppedFiles,
  onRemoveSource,
  onStart,
  onClose,
}: ConversionDialogProps) {
  const locale = useLocale();
  const [format, setFormat] = useState<ConversionFormatId>(initialFormat);
  const [options, setOptions] = useState<ConversionOptions>(() => loadConversionOptions());
  const [probes, setProbes] = useState<Record<string, ConversionSourceItem['probe']>>({});
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegSourceStatus | null>(null);
  const [downloadVariant, setDownloadVariant] = useState<FfmpegDownloadVariant>('minimal');
  const [isDragOver, setIsDragOver] = useState(false);
  const [videoCoverImage, setVideoCoverImage] = useState<ConversionImageSource | null>(null);
  const [videoCoverPreviewUrl, setVideoCoverPreviewUrl] = useState<string | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const probedIdsRef = useRef<Set<string>>(new Set());
  const optionsPersistTimerRef = useRef<number | null>(null);
  const latestOptionsRef = useRef<ConversionOptions>(options);
  latestOptionsRef.current = options;

  useEffect(() => {
    setFormat(initialFormat);
    if (!open) {
      setVideoCoverImage(null);
    }
  }, [initialFormat, open]);

  useEffect(() => {
    if (!videoCoverImage) {
      setVideoCoverPreviewUrl(null);
      return;
    }
    if (videoCoverImage.file) {
      const objectUrl = URL.createObjectURL(videoCoverImage.file);
      setVideoCoverPreviewUrl(objectUrl);
      return () => {
        URL.revokeObjectURL(objectUrl);
      };
    }
    if (videoCoverImage.path && isTauri()) {
      setVideoCoverPreviewUrl(convertFileSrc(videoCoverImage.path));
      return;
    }
    setVideoCoverPreviewUrl(null);
  }, [videoCoverImage]);

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus({ preventScroll: true });
    let cancelled = false;
    void getFfmpegStatus().then((status) => {
      if (!cancelled) setFfmpegStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || sources.length === 0) return;
    let cancelled = false;
    for (const src of sources) {
      if (src.probe || probedIdsRef.current.has(src.id)) continue;
      probedIdsRef.current.add(src.id);
      void probeConversionSource(src)
        .then((info) => {
          if (!cancelled) {
            setProbes((prev) => ({ ...prev, [src.id]: info }));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setProbes((prev) => ({ ...prev, [src.id]: null }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [open, sources]);

  useEffect(() => {
    return () => {
      if (optionsPersistTimerRef.current !== null) {
        window.clearTimeout(optionsPersistTimerRef.current);
        optionsPersistTimerRef.current = null;
        saveConversionOptions(latestOptionsRef.current);
      }
    };
  }, []);

  const enrichedSources = useMemo<ConversionSourceItem[]>(
    () =>
      sources.map((src) => ({
        ...src,
        probe: src.probe ?? probes[src.id] ?? null,
      })),
    [sources, probes],
  );

  const hasAnyVideo = useMemo(
    () =>
      enrichedSources.some((src) =>
        src.probe ? src.probe.hasVideo : !src.isAudio,
      ),
    [enrichedSources],
  );

  const hasAnyAudio = useMemo(
    () =>
      enrichedSources.some((src) =>
        src.probe ? !src.probe.hasVideo : src.isAudio,
      ),
    [enrichedSources],
  );

  const hasAnyCoverArt = useMemo(
    () => enrichedSources.some((src) => Boolean(src.probe?.hasCoverArt)),
    [enrichedSources],
  );

  const validationError = useMemo(
    () => validateConversionOptions(format, options),
    [format, options, locale],
  );

  const scheduleSaveOptions = useCallback((next: ConversionOptions) => {
    latestOptionsRef.current = next;
    if (optionsPersistTimerRef.current !== null) {
      window.clearTimeout(optionsPersistTimerRef.current);
    }
    optionsPersistTimerRef.current = window.setTimeout(() => {
      optionsPersistTimerRef.current = null;
      saveConversionOptions(latestOptionsRef.current);
    }, OPTIONS_PERSIST_DEBOUNCE_MS);
  }, []);

  const updateOption = useCallback(
    <K extends keyof ConversionOptions>(key: K, value: ConversionOptions[K]) => {
      setOptions((prev) => {
        if (Object.is(prev[key], value)) return prev;
        const next = { ...prev, [key]: value };
        scheduleSaveOptions(next);
        return next;
      });
    },
    [scheduleSaveOptions],
  );

  const handleSampleRateChange = useCallback(
    (v: SampleRateOption) => updateOption('sampleRate', v),
    [updateOption],
  );

  const handleChannelsChange = useCallback(
    (v: ChannelsOption) => updateOption('channels', v),
    [updateOption],
  );

  if (!open) return null;

  const needsFfmpegChoice = ffmpegStatus?.kind === 'missing';
  const canSubmit = enrichedSources.length > 0 && !validationError;

  const engineLabel = (() => {
    if (!ffmpegStatus) return __('Detecting engine…');
    if (ffmpegStatus.kind === 'system') return __('System FFmpeg');
    if (ffmpegStatus.kind === 'cached') return __('Cached FFmpeg');
    if (ffmpegStatus.kind === 'wasm') return __('On-demand web engine');
    return __('FFmpeg not detected');
  })();

  const handleDrop = (e: TargetedDragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      onAddDroppedFiles(e.dataTransfer.files);
    }
  };

  const handlePickImage = useCallback(async () => {
    if (isTauri()) {
      try {
        const pickedPath = await openNativeImageDialog();
        if (!pickedPath) return;
        const slashIdx = Math.max(pickedPath.lastIndexOf('/'), pickedPath.lastIndexOf('\\'));
        const name = slashIdx >= 0 ? pickedPath.slice(slashIdx + 1) : pickedPath;
        setVideoCoverImage({ name, path: pickedPath });
      } catch {
        // Ignore picker errors or cancellations
      }
      return;
    }
    imageInputRef.current?.click();
  }, []);

  const handleImageFileChange = useCallback((e: TargetedEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    setVideoCoverImage({ name: file.name, file });
  }, []);

  const handleSubmit = () => {
    if (!canSubmit) return;
    if (optionsPersistTimerRef.current !== null) {
      window.clearTimeout(optionsPersistTimerRef.current);
      optionsPersistTimerRef.current = null;
    }
    saveConversionOptions(options);
    const activeCoverImage = format === 'mp4' && hasAnyAudio ? videoCoverImage : null;
    onStart(
      enrichedSources,
      format,
      options,
      needsFfmpegChoice ? downloadVariant : undefined,
      activeCoverImage,
    );
    onClose();
  };

  return (
    <div
      role="presentation"
      onClick={onClose}
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed inset-0 z-50 bg-black/72 flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="velox-convert-title"
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragOver) setIsDragOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setIsDragOver(false);
        }}
        onDrop={handleDrop}
        className={`w-full max-w-2xl max-h-[min(92vh,52rem)] rounded-2xl bg-surface border shadow-2xl flex flex-col overflow-hidden text-ink-primary transition-colors ${
          isDragOver ? 'border-sky-400' : 'border-border-strong'
        }`}
      >
        {/* Header */}
        <header className="px-5 py-3.5 border-b border-border-subtle flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 id="velox-convert-title" className="text-base font-semibold text-ink-bright flex items-center gap-2">
              <ConvertIcon className="size-4 text-sky-400 shrink-0" />
              <span>{__('Convert file')}</span>
            </h2>
            <p className="mt-0.5 text-micro text-ink-soft leading-snug">
              {__('Any FFmpeg-compatible input · :engine', { engine: engineLabel })}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={__('Close conversion dialog')}
            className="size-8 rounded-lg flex items-center justify-center text-ink-soft hover:text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <CloseIcon className="size-4" />
          </button>
        </header>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto velox-scroll px-5 py-3.5 space-y-4">
          {needsFfmpegChoice && (
            <section
              aria-label={__('FFmpeg required')}
              className="rounded-xl border border-amber-400/35 bg-amber-400/[0.07] px-3.5 py-3 space-y-2.5"
            >
              <p className="text-caption font-semibold text-amber-200 leading-snug">
                {__('FFmpeg is not installed on this system')}
              </p>
              <p className="text-micro text-ink-soft leading-relaxed">
                {__('Velox Player does not bundle FFmpeg inside the executable. Choose which build to download before converting, or press Cancel to do nothing.')}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={downloadVariant === 'minimal'}
                  onClick={() => setDownloadVariant('minimal')}
                  className={`rounded-lg px-3 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    downloadVariant === 'minimal'
                      ? 'bg-sky-400/18 text-white border border-sky-400/55'
                      : 'bg-canvas/60 text-ink-soft hover:text-white border border-border-subtle'
                  }`}
                >
                  <span className="block text-caption font-semibold">{__('Minimal prebuilt')}</span>
                  <span className="block text-tiny text-ink-subtle leading-tight">
                    {__("Only what's needed (MP3, WAV, MP4) · Recommended")}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={downloadVariant === 'full'}
                  onClick={() => setDownloadVariant('full')}
                  className={`rounded-lg px-3 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    downloadVariant === 'full'
                      ? 'bg-sky-400/18 text-white border border-sky-400/55'
                      : 'bg-canvas/60 text-ink-soft hover:text-white border border-border-subtle'
                  }`}
                >
                  <span className="block text-caption font-semibold">{__('Full FFmpeg')}</span>
                  <span className="block text-tiny text-ink-subtle leading-tight">
                    {__('All codecs and filters (BtbN GPL)')}
                  </span>
                </button>
              </div>
            </section>
          )}

          {/* Source files queue */}
          <section aria-label={__('Input files')} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-caption font-semibold text-ink-primary">
                {__('Input files')}
                {enrichedSources.length > 0 && (
                  <span className="ml-1.5 font-mono text-micro font-normal text-ink-soft tabular-nums">
                    ({enrichedSources.length})
                  </span>
                )}
              </h3>
              {enrichedSources.length > 0 && (
                <button
                  type="button"
                  onClick={onPickMoreFiles}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-micro font-medium text-ink-primary hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <FolderOpenIcon className="size-3.5" />
                  <span>{__('Add another…')}</span>
                </button>
              )}
            </div>

            {enrichedSources.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border-strong bg-canvas/40 px-4 py-4 text-center">
                <p className="text-caption text-ink-primary font-medium">
                  {__('Drag files here or select from your device')}
                </p>
                <p className="mt-1 text-micro text-ink-subtle leading-snug">
                  {__('Supports audio and video in any FFmpeg-compatible format (.ogg, .mkv, .flac, .webm, .avi, .mov, .wmv…)')}
                </p>
                <button
                  type="button"
                  onClick={onPickMoreFiles}
                  className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white text-zinc-950 text-caption font-semibold hover:bg-sky-300 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <FolderOpenIcon className="size-4" />
                  <span>{__('Select file')}</span>
                </button>
              </div>
            ) : (
              <ConversionSourceList
                sources={enrichedSources}
                probes={probes}
                onRemoveSource={onRemoveSource}
              />
            )}
          </section>

          {/* Target Format Segmented Control */}
          <section aria-label={__('Output format')} className="space-y-2">
            <h3 className="text-caption font-semibold text-ink-primary">{__('Output format')}</h3>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-canvas/70 border border-border-subtle">
              {CONVERSION_FORMATS.map((fmt) => {
                const active = format === fmt.id;
                const desc =
                  fmt.id === 'mp3'
                    ? __('ID3 & cover art')
                    : fmt.id === 'wav'
                      ? __('Lossless')
                      : 'H.264 / AAC';
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFormat(fmt.id)}
                    className={`rounded-lg px-2.5 sm:px-3 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      active
                        ? 'bg-sky-400/18 text-white border border-sky-400/45'
                        : 'text-ink-soft hover:text-white hover:bg-white/[0.06] border border-transparent'
                    }`}
                  >
                    <span className="block font-mono text-caption font-semibold">{fmt.label}</span>
                    <span className="block text-tiny text-ink-subtle leading-tight">{desc}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Format-Specific Advanced Settings */}
          <section aria-label={__('Output settings')} className="space-y-3">
            <h3 className="text-caption font-semibold text-ink-primary">{__('Advanced options')}</h3>

            {format === 'mp3' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-caption text-ink-soft">{__('Bitrate mode')}</label>
                  <div className="inline-flex p-1 rounded-lg bg-canvas/70 border border-border-subtle gap-1">
                    {MP3_MODE_OPTIONS.map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={options.mp3Mode === mode}
                        onClick={() => updateOption('mp3Mode', mode)}
                        className={`px-3 py-1 rounded-md text-micro font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                          options.mp3Mode === mode
                            ? 'bg-white/14 text-white'
                            : 'text-ink-soft hover:text-white'
                        }`}
                      >
                        {mode === 'cbr' ? __('CBR (fixed)') : __('VBR (variable)')}
                      </button>
                    ))}
                  </div>
                </div>

                {options.mp3Mode === 'cbr' ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="mp3-bitrate" className="text-caption text-ink-soft">
                        {__('Audio bitrate (kbps)')}
                      </label>
                      <input
                        id="mp3-bitrate"
                        type="number"
                        min={32}
                        max={320}
                        step={8}
                        value={options.mp3BitrateKbps}
                        onInput={(e) =>
                          updateOption('mp3BitrateKbps', Number(e.currentTarget.value))
                        }
                        className="w-24 rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 text-right font-mono text-caption text-ink-primary tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {MP3_BITRATE_PRESETS.map((kbps) => (
                        <button
                          key={kbps}
                          type="button"
                          onClick={() => updateOption('mp3BitrateKbps', kbps)}
                          className={`px-2.5 py-1 rounded-md font-mono text-micro tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                            options.mp3BitrateKbps === kbps
                              ? 'bg-sky-400/20 text-sky-300 border border-sky-400/45'
                              : 'bg-white/[0.06] text-ink-soft hover:text-white border border-transparent'
                          }`}
                        >
                          {kbps} kbps
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="mp3-vbr" className="text-caption text-ink-soft">
                      {__('VBR quality')}
                    </label>
                    <select
                      id="mp3-vbr"
                      value={options.mp3VbrQuality}
                      onChange={(e) =>
                        updateOption('mp3VbrQuality', Number(e.currentTarget.value))
                      }
                      className="rounded-lg bg-canvas border border-border-strong px-3 py-1.5 text-caption text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      {MP3_VBR_PRESETS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <CommonAudioControls
                  sampleRate={options.sampleRate}
                  channels={options.channels}
                  include96k={false}
                  onSampleRate={handleSampleRateChange}
                  onChannels={handleChannelsChange}
                />

                <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={options.preserveMetadata}
                    onChange={(e) => updateOption('preserveMetadata', e.currentTarget.checked)}
                    className="mt-0.5 size-4 rounded accent-sky-400"
                  />
                  <span className="text-caption text-ink-primary leading-snug">
                    {__('Copy metadata and cover art (ID3v2.3)')}
                    <span className="block text-tiny text-ink-subtle">
                      {__('Keeps artist, album, title, year, and cover art when the source is audio.')}
                    </span>
                  </span>
                </label>

                {hasAnyVideo && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 space-y-2 transition-opacity ${
                      options.preserveMetadata
                        ? 'border-border-subtle bg-canvas/50'
                        : 'border-border-subtle/60 bg-canvas/25 opacity-55'
                    }`}
                  >
                    <label
                      className={`flex items-start gap-2.5 ${
                        options.preserveMetadata ? 'cursor-pointer' : 'cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!options.preserveMetadata}
                        checked={options.preserveMetadata && options.extractVideoFrameAsCover}
                        onChange={(e) =>
                          updateOption('extractVideoFrameAsCover', e.currentTarget.checked)
                        }
                        className="mt-0.5 size-4 rounded accent-sky-400 disabled:cursor-not-allowed"
                      />
                      <span className="text-caption text-ink-primary leading-snug">
                        {__('Use a frame from the video as cover art')}
                        <span className="block text-tiny text-ink-subtle">
                          {__('Extracts a frame and embeds it as ID3v2.3 album art (requires copying metadata).')}
                        </span>
                      </span>
                    </label>

                    {options.preserveMetadata && options.extractVideoFrameAsCover && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pl-6 pt-0.5">
                        <span className="text-micro text-ink-soft">{__('Frame position')}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {VIDEO_COVER_POSITION_PRESETS.map((preset) => (
                            <button
                              key={preset.value}
                              type="button"
                              aria-pressed={options.videoCoverTimePercent === preset.value}
                              onClick={() => updateOption('videoCoverTimePercent', preset.value)}
                              className={`px-2.5 py-1 rounded-md font-mono text-micro tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                                options.videoCoverTimePercent === preset.value
                                  ? 'bg-sky-400/20 text-sky-300 border border-sky-400/45'
                                  : 'bg-white/[0.06] text-ink-soft hover:text-white border border-transparent'
                              }`}
                            >
                              {preset.value === 0 ? __('Start (0%)') : preset.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {format === 'wav' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="wav-codec" className="text-caption text-ink-soft">
                    {__('Bit depth')}
                  </label>
                  <select
                    id="wav-codec"
                    value={options.wavCodec}
                    onChange={(e) =>
                      updateOption('wavCodec', e.currentTarget.value as WavCodecOption)
                    }
                    className="rounded-lg bg-canvas border border-border-strong px-3 py-1.5 text-caption text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    <option value="pcm_s16le">{__('16-bit PCM (CD standard)')}</option>
                    <option value="pcm_s24le">{__('24-bit PCM (high fidelity)')}</option>
                    <option value="pcm_f32le">{__('32-bit float (editing)')}</option>
                  </select>
                </div>

                <CommonAudioControls
                  sampleRate={options.sampleRate}
                  channels={options.channels}
                  include96k={true}
                  onSampleRate={handleSampleRateChange}
                  onChannels={handleChannelsChange}
                />

                <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={options.preserveMetadata}
                    onChange={(e) => updateOption('preserveMetadata', e.currentTarget.checked)}
                    className="mt-0.5 size-4 rounded accent-sky-400"
                  />
                  <span className="text-caption text-ink-primary leading-snug">
                    {__('Copy text metadata (RIFF INFO)')}
                  </span>
                </label>

                <div className="rounded-xl border border-amber-400/28 bg-amber-400/[0.06] px-3.5 py-2.5 space-y-2">
                  <p className="text-micro text-amber-200 leading-relaxed">
                    {hasAnyCoverArt
                      ? __('Standard WAV in FFmpeg cannot embed cover art inside the file (cover art detected in your selection).')
                      : __('Standard WAV in FFmpeg cannot embed cover art inside the file.')}
                  </p>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.extractCoverOnWav}
                      onChange={(e) =>
                        updateOption('extractCoverOnWav', e.currentTarget.checked)
                      }
                      className="size-4 rounded accent-amber-400"
                    />
                    <span className="text-micro text-ink-primary">
                      {__('Save cover art as a separate file (.jpg / .png)')}
                    </span>
                  </label>
                </div>
              </div>
            )}

            {format === 'mp4' && (
              <div className="space-y-3">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/bmp"
                  onChange={handleImageFileChange}
                  className="hidden"
                />

                {hasAnyAudio && (
                  <div className="rounded-xl border border-border-subtle bg-canvas/55 px-3.5 py-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-caption font-medium text-ink-primary flex items-center gap-2">
                        <ImageIcon className="size-4 text-sky-400 shrink-0" />
                        <span>{__('Image for video (optional)')}</span>
                      </span>
                      {videoCoverImage && (
                        <span className="font-mono text-tiny text-sky-300 tabular-nums shrink-0">
                          {__('1 fps · exact audio duration')}
                        </span>
                      )}
                    </div>

                    {videoCoverImage ? (
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {videoCoverPreviewUrl ? (
                            <img
                              src={videoCoverPreviewUrl}
                              alt={videoCoverImage.name}
                              className="size-11 rounded-lg object-cover border border-border-strong shrink-0 bg-black"
                            />
                          ) : (
                            <span className="size-11 rounded-lg bg-white/[0.06] text-ink-soft flex items-center justify-center shrink-0">
                              <ImageIcon className="size-5" />
                            </span>
                          )}
                          <div className="min-w-0">
                            <p className="text-label font-medium text-ink-primary truncate">
                              {videoCoverImage.name}
                            </p>
                            <p className="text-tiny text-ink-subtle leading-snug">
                              {__('Frame rate is locked to 1 fps for static-image videos.')}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handlePickImage()}
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-micro font-medium text-ink-primary hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                          >
                            {__('Change')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setVideoCoverImage(null)}
                            aria-label={__('Remove :title', { title: videoCoverImage.name })}
                            className="size-8 rounded-lg flex items-center justify-center text-ink-subtle hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                          >
                            <TrashIcon className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-micro text-ink-soft leading-relaxed flex-1 min-w-[12rem]">
                          {__('Combines the audio with an image at 1 fps and the exact duration of the audio.')}
                        </p>
                        <button
                          type="button"
                          onClick={() => void handlePickImage()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-micro font-medium text-ink-primary hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                        >
                          <ImageIcon className="size-3.5" />
                          <span>{__('Choose image…')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {hasAnyVideo || videoCoverImage ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-caption text-ink-soft">{__('Video mode')}</label>
                      <div className="inline-flex p-1 rounded-lg bg-canvas/70 border border-border-subtle gap-1">
                        {(hasAnyVideo
                          ? MP4_VIDEO_MODE_OPTIONS
                          : MP4_VIDEO_MODE_OPTIONS.filter((mode) => mode.id !== 'copy')
                        ).map((mode) => {
                          const effectiveMode =
                            !hasAnyVideo && options.mp4VideoMode === 'copy'
                              ? 'crf'
                              : options.mp4VideoMode;
                          return (
                            <button
                              key={mode.id}
                              type="button"
                              aria-pressed={effectiveMode === mode.id}
                              onClick={() => updateOption('mp4VideoMode', mode.id)}
                              className={`px-2.5 py-1 rounded-md text-micro font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                                effectiveMode === mode.id
                                  ? 'bg-white/14 text-white'
                                  : 'text-ink-soft hover:text-white'
                              }`}
                            >
                              {__(mode.label)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {(options.mp4VideoMode === 'crf' ||
                      (!hasAnyVideo && options.mp4VideoMode === 'copy')) && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-caption">
                          <label htmlFor="mp4-crf" className="text-ink-soft">
                            {__('CRF factor (lower = better quality)')}
                          </label>
                          <span className="font-mono text-ink-primary tabular-nums">
                            {options.mp4Crf}
                          </span>
                        </div>
                        <input
                          id="mp4-crf"
                          type="range"
                          min={14}
                          max={40}
                          step={1}
                          value={options.mp4Crf}
                          onInput={(e) => updateOption('mp4Crf', Number(e.currentTarget.value))}
                          className="w-full accent-sky-400"
                        />
                        <div className="flex justify-between text-tiny text-ink-subtle">
                          <span>{__('High quality (18)')}</span>
                          <span>{__('Balanced (23)')}</span>
                          <span>{__('Smallest size (30)')}</span>
                        </div>
                      </div>
                    )}

                    {options.mp4VideoMode === 'bitrate' && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <label htmlFor="mp4-bitrate" className="text-caption text-ink-soft">
                            {__('Video bitrate (kbps)')}
                          </label>
                          <input
                            id="mp4-bitrate"
                            type="number"
                            min={250}
                            max={50000}
                            step={250}
                            value={options.mp4VideoBitrateKbps}
                            onInput={(e) =>
                              updateOption('mp4VideoBitrateKbps', Number(e.currentTarget.value))
                            }
                            className="w-28 rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 text-right font-mono text-caption text-ink-primary tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                          />
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {VIDEO_BITRATE_PRESETS.map((kbps) => (
                            <button
                              key={kbps}
                              type="button"
                              onClick={() => updateOption('mp4VideoBitrateKbps', kbps)}
                              className={`px-2.5 py-1 rounded-md font-mono text-micro tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                                options.mp4VideoBitrateKbps === kbps
                                  ? 'bg-sky-400/20 text-sky-300 border border-sky-400/45'
                                  : 'bg-white/[0.06] text-ink-soft hover:text-white border border-transparent'
                              }`}
                            >
                              {(kbps / 1000).toFixed(kbps % 1000 === 0 ? 0 : 1)} Mbps
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {(!hasAnyVideo || options.mp4VideoMode !== 'copy') && (
                      <>
                        <div className={`grid grid-cols-1 gap-3 ${hasAnyVideo ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                          <div className="space-y-1">
                            <label htmlFor="mp4-res" className="block text-micro text-ink-soft">
                              {__('Resolution')}
                            </label>
                            <select
                              id="mp4-res"
                              value={options.mp4Resolution}
                              onChange={(e) =>
                                updateOption(
                                  'mp4Resolution',
                                  e.currentTarget.value as Mp4ResolutionPreset,
                                )
                              }
                              className="w-full rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 text-caption text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                            >
                              {MP4_RESOLUTION_PRESETS.map((res) => (
                                <option key={res.id} value={res.id}>
                                  {__(res.label)}
                                </option>
                              ))}
                            </select>
                          </div>

                          {hasAnyVideo && (
                            <div className="space-y-1">
                              <label htmlFor="mp4-fps" className="block text-micro text-ink-soft">
                                {__('Frame rate (FPS)')}
                              </label>
                              <select
                                id="mp4-fps"
                                value={options.mp4Fps}
                                onChange={(e) => {
                                  const val = e.currentTarget.value;
                                  updateOption(
                                    'mp4Fps',
                                    val === 'original' ? 'original' : (Number(val) as Mp4FpsOption),
                                  );
                                }}
                                className="w-full rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 text-caption text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                              >
                                <option value="original">{__('Original')}</option>
                                <option value="24">24 fps</option>
                                <option value="30">30 fps</option>
                                <option value="60">60 fps</option>
                              </select>
                            </div>
                          )}

                          <div className="space-y-1">
                            <label htmlFor="mp4-preset" className="block text-micro text-ink-soft">
                              {__('Speed / compression')}
                            </label>
                            <select
                              id="mp4-preset"
                              value={options.mp4Preset}
                              onChange={(e) =>
                                updateOption(
                                  'mp4Preset',
                                  e.currentTarget.value as Mp4PresetOption,
                                )
                              }
                              className="w-full rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 text-caption text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                            >
                              <option value="ultrafast">{__('Ultrafast')}</option>
                              <option value="veryfast">{__('Very fast')}</option>
                              <option value="fast">{__('Fast')}</option>
                              <option value="medium">{__('Balanced')}</option>
                              <option value="slow">{__('High compression')}</option>
                            </select>
                          </div>
                        </div>

                        {options.mp4Resolution === 'custom' && (
                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label htmlFor="mp4-width" className="block text-micro text-ink-soft">
                                {__('Max width (even px)')}
                              </label>
                              <input
                                id="mp4-width"
                                type="number"
                                min={160}
                                max={7680}
                                step={2}
                                value={options.mp4CustomWidth ?? ''}
                                onInput={(e) =>
                                  updateOption('mp4CustomWidth', Number(e.currentTarget.value))
                                }
                                className="w-full rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 font-mono text-caption text-ink-primary tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor="mp4-height" className="block text-micro text-ink-soft">
                                {__('Max height (even px)')}
                              </label>
                              <input
                                id="mp4-height"
                                type="number"
                                min={120}
                                max={4320}
                                step={2}
                                value={options.mp4CustomHeight ?? ''}
                                onInput={(e) =>
                                  updateOption('mp4CustomHeight', Number(e.currentTarget.value))
                                }
                                className="w-full rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 font-mono text-caption text-ink-primary tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                              />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <p className="text-micro text-ink-soft leading-relaxed">
                    {options.preserveMetadata
                      ? __('Source is audio-only: it will be muxed into MP4 with an AAC track and embedded cover art will be preserved if present.')
                      : __('Source is audio-only: it will be muxed into MP4 with an AAC track.')}
                  </p>
                )}

                {(!hasAnyVideo || options.mp4VideoMode !== 'copy') && (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <label htmlFor="mp4-audio-bitrate" className="text-caption text-ink-soft">
                        {__('AAC audio (kbps)')}
                      </label>
                      <select
                        id="mp4-audio-bitrate"
                        value={options.mp4AudioBitrateKbps}
                        onChange={(e) =>
                          updateOption('mp4AudioBitrateKbps', Number(e.currentTarget.value))
                        }
                        className="rounded-lg bg-canvas border border-border-strong px-3 py-1.5 font-mono text-caption text-ink-primary tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                      >
                        {AAC_BITRATE_PRESETS.map((kbps) => (
                          <option key={kbps} value={kbps}>
                            {kbps} kbps
                          </option>
                        ))}
                      </select>
                    </div>

                    <CommonAudioControls
                      sampleRate={options.sampleRate}
                      channels={options.channels}
                      include96k={false}
                      onSampleRate={handleSampleRateChange}
                      onChannels={handleChannelsChange}
                    />
                  </>
                )}

                <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={options.preserveMetadata}
                    onChange={(e) => updateOption('preserveMetadata', e.currentTarget.checked)}
                    className="mt-0.5 size-4 rounded accent-sky-400"
                  />
                  <span className="text-caption text-ink-primary leading-snug">
                    {!hasAnyVideo ? __('Copy metadata and cover art') : __('Copy metadata')}
                  </span>
                </label>
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <footer className="px-5 py-3.5 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            {validationError ? (
              <p role="alert" className="text-micro text-rose-300 font-medium">
                {validationError}
              </p>
            ) : (
              <p className="text-tiny text-ink-subtle truncate">
                {__('Output:')} <span className="font-mono text-ink-soft">.{format}</span>
                {enrichedSources.length > 0 &&
                  ` · ${
                    enrichedSources.length === 1
                      ? __(':count file', { count: enrichedSources.length })
                      : __(':count files', { count: enrichedSources.length })
                  }`}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-caption font-medium text-ink-btn hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              {__('Cancel')}
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleSubmit}
              className={`px-4 py-2 rounded-lg text-caption font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                canSubmit
                  ? 'bg-white text-zinc-950 hover:bg-sky-300 cursor-pointer'
                  : 'bg-white/12 text-ink-subtle cursor-not-allowed'
              }`}
            >
              {needsFfmpegChoice
                ? downloadVariant === 'full'
                  ? __('Download full & convert')
                  : __('Download minimal & convert')
                : enrichedSources.length > 1
                  ? __('Convert (:count)', { count: enrichedSources.length })
                  : __('Convert to :format', { format: format.toUpperCase() })}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export const ConversionDialog = pure(ConversionDialogInner);

interface ConversionSourceListProps {
  sources: ConversionSourceItem[];
  probes: Record<string, ConversionSourceItem['probe']>;
  onRemoveSource: (id: string) => void;
}

const ConversionSourceList = pure(function ConversionSourceList({
  sources,
  probes,
  onRemoveSource,
}: ConversionSourceListProps) {
  return (
    <ul className="divide-y divide-border-subtle border-y border-border-subtle max-h-40 overflow-y-auto velox-scroll">
      {sources.map((src) => {
        const summary = src.probe ? formatProbeSummary(src.probe) : '';
        const isVid = src.probe ? src.probe.hasVideo : !src.isAudio;
        return (
          <li
            key={src.id}
            className="py-2.5 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="size-8 rounded-lg bg-white/[0.06] text-ink-soft flex items-center justify-center shrink-0">
                {isVid ? (
                  <FilmIcon className="size-4" />
                ) : (
                  <MusicNoteIcon className="size-4" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-label font-medium text-ink-primary truncate">
                  {src.title}
                </p>
                <p className="font-mono text-tiny text-ink-subtle truncate tabular-nums">
                  {summary || (probes[src.id] === null ? __('Ready to convert') : __('Analyzing tracks…'))}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onRemoveSource(src.id)}
              aria-label={__('Remove :title', { title: src.title })}
              className="size-7 rounded-lg flex items-center justify-center text-ink-subtle hover:text-rose-300 hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <TrashIcon className="size-3.5" />
            </button>
          </li>
        );
      })}
    </ul>
  );
});

interface CommonAudioControlsProps {
  sampleRate: SampleRateOption;
  channels: ChannelsOption;
  include96k: boolean;
  onSampleRate: (val: SampleRateOption) => void;
  onChannels: (val: ChannelsOption) => void;
}

const CommonAudioControls = pure(function CommonAudioControls({
  sampleRate,
  channels,
  include96k,
  onSampleRate,
  onChannels,
}: CommonAudioControlsProps) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-1">
        <label htmlFor="conv-samplerate" className="block text-micro text-ink-soft">
          {__('Sample rate')}
        </label>
        <select
          id="conv-samplerate"
          value={sampleRate}
          onChange={(e) => {
            const val = e.currentTarget.value;
            onSampleRate(val === 'original' ? 'original' : (Number(val) as SampleRateOption));
          }}
          className="w-full rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 text-caption text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <option value="original">{__('Original')}</option>
          <option value="44100">44.1 kHz</option>
          <option value="48000">48 kHz</option>
          {include96k && <option value="96000">96 kHz</option>}
        </select>
      </div>

      <div className="space-y-1">
        <label htmlFor="conv-channels" className="block text-micro text-ink-soft">
          {__('Channels')}
        </label>
        <select
          id="conv-channels"
          value={channels}
          onChange={(e) => {
            const val = e.currentTarget.value;
            onChannels(val === 'original' ? 'original' : (Number(val) as ChannelsOption));
          }}
          className="w-full rounded-lg bg-canvas border border-border-strong px-2.5 py-1.5 text-caption text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <option value="original">{__('Original')}</option>
          <option value="2">{__('Stereo (2 ch)')}</option>
          <option value="1">{__('Mono (1 ch)')}</option>
        </select>
      </div>
    </div>
  );
});
