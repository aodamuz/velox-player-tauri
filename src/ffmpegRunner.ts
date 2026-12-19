import type { FFmpeg } from '@ffmpeg/ffmpeg';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  buildAudioImageInputArgs,
  buildCoverExtractArgs,
  buildCoverFilename,
  buildFfmpegArgs,
  buildFfmpegCodecArgs,
  buildOutputFilename,
  buildVideoFrameExtractArgs,
  computeVideoCoverSeekSecs,
  ConversionFormatId,
  ConversionOptions,
  DEFAULT_CONVERSION_OPTIONS,
  getFormatOption,
  MediaProbeInfo,
  parseFfmpegProbeStderr,
} from './converter';
import { __ } from './localization';
import { resolveHistoryEntryPath } from './playerState';
import { getExtension } from './playlist';

export interface ConversionImageSource {
  name: string;
  path?: string;
  file?: File;
}

export interface ConversionSourceItem {
  id: string;
  title: string;
  isAudio: boolean;
  file?: File;
  path?: string;
  url?: string;
  probe?: MediaProbeInfo | null;
}

export type FfmpegEngineKind = 'system' | 'cached' | 'wasm' | 'missing';

export type FfmpegDownloadVariant = 'minimal' | 'full';

export interface FfmpegSourceStatus {
  kind: FfmpegEngineKind;
  path?: string | null;
  version?: string | null;
  hasRequiredEncoders: boolean;
  missingEncoders: string[];
}

export type ConversionStatus =
  | 'resolving'
  | 'downloading'
  | 'loading'
  | 'converting'
  | 'done'
  | 'error'
  | 'cancelled';

export interface ConversionProgressState {
  status: ConversionStatus;
  engineUsed?: FfmpegEngineKind;
  jobIndex: number;
  totalJobs: number;
  fileName: string;
  targetFormat: ConversionFormatId;
  progress: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
  outputDir?: string;
  failed: string[];
  warnings: string[];
  completed: number;
}

export interface ConversionController {
  cancel: () => void;
}

interface NativeFfmpegJobRequest {
  inputPath: string;
  fileName: string;
  outputFilename: string;
  targetFormat: string;
  codecArgs: string[];
  durationSecs: number | null;
  coverOutputFilename: string | null;
  coverStreamIndex: number | null;
  coverCodec: string | null;
  extraInputArgs?: string[];
  extractVideoFrameSeekSecs?: number | null;
  extractVideoFramePercent?: number | null;
  fallbackCodecArgs?: string[] | null;
}

interface NativeFfmpegProgressPayload {
  jobIndex: number;
  totalJobs: number;
  fileName: string;
  targetFormat: string;
  progress: number;
  status: string;
  outputPath: string | null;
  error: string | null;
  warning: string | null;
}

interface NativeFfmpegDownloadPayload {
  status: string;
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
  message: string | null;
}

interface NativeFfmpegBatchResult {
  completed: number;
  failed: string[];
  warnings: string[];
  cancelled: boolean;
  outputPaths: string[];
  engineUsed: string;
}

const FFMPEG_CORE_CDN_BASES = [
  'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm',
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm',
] as const;

let wasmFfmpeg: FFmpeg | null = null;
let wasmLoadPromise: Promise<FFmpeg> | null = null;

export async function getFfmpegStatus(): Promise<FfmpegSourceStatus> {
  if (!isTauri()) {
    return {
      kind: 'wasm',
      path: null,
      version: null,
      hasRequiredEncoders: true,
      missingEncoders: [],
    };
  }
  try {
    return await invoke<FfmpegSourceStatus>('ffmpeg_get_status');
  } catch {
    return {
      kind: 'missing',
      path: null,
      version: null,
      hasRequiredEncoders: false,
      missingEncoders: ['libmp3lame', 'libx264', 'aac', 'pcm_s16le'],
    };
  }
}

function probeBrowserMediaElement(url: string, isAudio: boolean): Promise<MediaProbeInfo | null> {
  return new Promise((resolve) => {
    const el = document.createElement(isAudio ? 'audio' : 'video');
    el.preload = 'metadata';
    el.muted = true;
    const timer = window.setTimeout(() => {
      cleanup();
      resolve(null);
    }, 3500);

    const cleanup = () => {
      window.clearTimeout(timer);
      el.onloadedmetadata = null;
      el.onerror = null;
      el.removeAttribute('src');
      el.load();
    };

    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : undefined;
      const isVid = el instanceof HTMLVideoElement && el.videoWidth > 0 && el.videoHeight > 0;
      const info: MediaProbeInfo = {
        durationSecs: dur,
        hasVideo: isVid,
        hasAudio: true,
        hasCoverArt: false,
        width: isVid ? el.videoWidth : undefined,
        height: isVid ? el.videoHeight : undefined,
      };
      cleanup();
      resolve(info);
    };

    el.onerror = () => {
      cleanup();
      resolve(null);
    };

    el.src = url;
  });
}

/**
 * Probes media metadata without downloading heavy WASM when possible.
 * On desktop uses the resolved native FFmpeg (`ffmpeg -i`, no `ffprobe` needed).
 */
export async function probeConversionSource(
  source: ConversionSourceItem,
): Promise<MediaProbeInfo | null> {
  if (source.probe) return source.probe;

  if (isTauri()) {
    const nativePath = source.path ?? resolveHistoryEntryPath(source.id);
    if (nativePath) {
      try {
        const stderr = await invoke<string>('ffmpeg_probe', { inputPath: nativePath });
        return parseFfmpegProbeStderr(stderr);
      } catch {
        // Fallback to lightweight metadata element if FFmpeg isn't downloaded yet
      }
    }
  }

  if (source.url) {
    return probeBrowserMediaElement(source.url, source.isAudio);
  }
  if (source.file) {
    const tempUrl = URL.createObjectURL(source.file);
    try {
      return await probeBrowserMediaElement(tempUrl, source.isAudio);
    } finally {
      URL.revokeObjectURL(tempUrl);
    }
  }
  return null;
}

async function ensureWasmFfmpeg(): Promise<FFmpeg> {
  if (wasmFfmpeg && wasmFfmpeg.loaded) {
    return wasmFfmpeg;
  }
  if (wasmLoadPromise) {
    return wasmLoadPromise;
  }

  wasmLoadPromise = (async () => {
    const [{ FFmpeg: FFmpegCtor }, { toBlobURL }] = await Promise.all([
      import('@ffmpeg/ffmpeg'),
      import('@ffmpeg/util'),
    ]);

    let lastError: unknown = null;
    for (const baseURL of FFMPEG_CORE_CDN_BASES) {
      try {
        const instance = new FFmpegCtor();
        const [coreURL, wasmURL] = await Promise.all([
          toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
          toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
        ]);
        await instance.load({ coreURL, wasmURL });
        wasmFfmpeg = instance;
        return instance;
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(__('Could not load FFmpeg WebAssembly from CDN.'));
  })();

  try {
    return await wasmLoadPromise;
  } catch (err) {
    wasmLoadPromise = null;
    wasmFfmpeg = null;
    throw err;
  }
}

function triggerBrowserDownload(bytes: Uint8Array, filename: string, mimeType: string): void {
  const blobPart: BlobPart =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : (() => {
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          return copy.buffer;
        })();
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 4000);
}

function createProgressGate(
  minDelta = 0.01,
  minIntervalMs = 65,
): (progress: number, force?: boolean) => boolean {
  let lastProgress = -1;
  let lastTime = 0;
  return (progress: number, force = false): boolean => {
    const now = performance.now();
    if (
      force ||
      progress <= 0 ||
      progress >= 0.99 ||
      lastProgress < 0 ||
      Math.abs(progress - lastProgress) >= minDelta ||
      now - lastTime >= minIntervalMs
    ) {
      lastProgress = progress;
      lastTime = now;
      return true;
    }
    return false;
  };
}

async function probeWithWasm(ffmpeg: FFmpeg, inputMemName: string): Promise<MediaProbeInfo | null> {
  let logs = '';
  const onLog = ({ message }: { message: string }) => {
    logs += `${message}\n`;
  };
  ffmpeg.on('log', onLog);
  try {
    await ffmpeg.exec(['-hide_banner', '-i', inputMemName]);
  } catch {
    // `ffmpeg -i` without output exits non-zero by design; stderr/logs hold stream details.
  } finally {
    ffmpeg.off('log', onLog);
  }
  if (!logs) return null;
  return parseFfmpegProbeStderr(logs);
}

export function startConversionBatch(
  items: ConversionSourceItem[],
  targetFormat: ConversionFormatId,
  options: ConversionOptions = DEFAULT_CONVERSION_OPTIONS,
  onProgress: (state: ConversionProgressState) => void,
  ffmpegVariant?: FfmpegDownloadVariant,
  videoCoverImage?: ConversionImageSource | null,
): ConversionController {
  let cancelled = false;
  let activeTauriMode = false;

  const cancel = () => {
    cancelled = true;
    if (activeTauriMode && isTauri()) {
      void invoke('ffmpeg_cancel').catch(() => {});
    } else if (wasmFfmpeg) {
      wasmFfmpeg.terminate();
      wasmFfmpeg = null;
      wasmLoadPromise = null;
    }
  };

  void (async () => {
    if (items.length === 0) {
      onProgress({
        status: 'error',
        jobIndex: 0,
        totalJobs: 0,
        fileName: '',
        targetFormat,
        progress: 0,
        message: __('No files to convert.'),
        failed: [__('No files')],
        warnings: [],
        completed: 0,
      });
      return;
    }

    const fallbackWarnings: string[] = [];

    // Tier 1 & 2: Native FFmpeg (System PATH -> Minimal cached download) on Tauri desktop
    if (isTauri()) {
      const hasNativePaths = items.every((item) => Boolean(item.path ?? resolveHistoryEntryPath(item.id)));
      if (hasNativePaths) {
        activeTauriMode = true;
        onProgress({
          status: 'resolving',
          jobIndex: 0,
          totalJobs: items.length,
          fileName: items[0].title,
          targetFormat,
          progress: 0,
          message: __('Looking for FFmpeg on the system...'),
          failed: [],
          warnings: [],
          completed: 0,
        });

        let status = await getFfmpegStatus();
        if (cancelled) return;

        if (!status.hasRequiredEncoders) {
          if (!ffmpegVariant) {
            onProgress({
              status: 'cancelled',
              engineUsed: 'missing',
              jobIndex: 0,
              totalJobs: items.length,
              fileName: items[0].title,
              targetFormat,
              progress: 0,
              message: __(
                'FFmpeg is not installed. Choose to download the minimal prebuilt or full build.',
              ),
              failed: [],
              warnings: [],
              completed: 0,
            });
            return;
          }

          const variantLabel =
            ffmpegVariant === 'full' ? __('Full FFmpeg') : __('FFmpeg prebuilt (minimal)');
          const { listen } = await import('@tauri-apps/api/event');
          const unlistenDl = await listen<NativeFfmpegDownloadPayload>(
            'velox://ffmpeg-download-progress',
            (ev) => {
              if (cancelled) return;
              const p = ev.payload;
              onProgress({
                status: 'downloading',
                engineUsed: 'cached',
                jobIndex: 0,
                totalJobs: items.length,
                fileName: items[0].title,
                targetFormat,
                progress: p.progress,
                downloadedBytes: p.downloadedBytes,
                totalBytes: p.totalBytes,
                message: p.message || __('Downloading :variant...', { variant: variantLabel }),
                failed: [],
                warnings: [],
                completed: 0,
              });
            },
          );

          try {
            status = await invoke<FfmpegSourceStatus>('ffmpeg_ensure_binary', {
              variant: ffmpegVariant,
            });
          } catch (dlErr) {
            if (cancelled) {
              unlistenDl();
              return;
            }
            const reason = dlErr instanceof Error ? dlErr.message : String(dlErr);
            onProgress({
              status: 'error',
              engineUsed: 'missing',
              jobIndex: 0,
              totalJobs: items.length,
              fileName: items[0].title,
              targetFormat,
              progress: 0,
              message: reason,
              failed: [reason],
              warnings: [],
              completed: 0,
            });
            return;
          } finally {
            unlistenDl();
          }
        }

        if (cancelled) return;

        if (status.hasRequiredEncoders) {
          const [{ open: openDialog }, { listen }] = await Promise.all([
            import('@tauri-apps/plugin-dialog'),
            import('@tauri-apps/api/event'),
          ]);

          const pickedDir = await openDialog({
            directory: true,
            multiple: false,
            title: __('Select output folder'),
          });

          if (!pickedDir || typeof pickedDir !== 'string') {
            onProgress({
              status: 'cancelled',
              engineUsed: status.kind,
              jobIndex: 0,
              totalJobs: items.length,
              fileName: items[0].title,
              targetFormat,
              progress: 0,
              message: __('Conversion cancelled.'),
              failed: [],
              warnings: [],
              completed: 0,
            });
            return;
          }

          // Build job requests with fresh native probe for accurate cover art & metadata handling.
          const nativeJobs: NativeFfmpegJobRequest[] = [];
          const jobWarnings: string[] = [];

          for (const item of items) {
            const nativePath = item.path ?? resolveHistoryEntryPath(item.id);
            if (!nativePath) continue;

            let probe = item.probe ?? null;
            const probeIncomplete =
              !probe ||
              !probe.durationSecs ||
              (!item.isAudio && !probe.hasVideo) ||
              (!probe.hasVideo && !probe.hasAudio && !probe.hasCoverArt);
            if (probeIncomplete) {
              try {
                const stderr = await invoke<string>('ffmpeg_probe', { inputPath: nativePath });
                const nativeProbe = parseFfmpegProbeStderr(stderr);
                if (
                  nativeProbe.hasVideo ||
                  nativeProbe.hasAudio ||
                  nativeProbe.hasCoverArt ||
                  nativeProbe.durationSecs
                ) {
                  probe = nativeProbe;
                }
              } catch {
                // Keep previous probe (if any) when native probe fails
              }
            }

            if (targetFormat === 'wav' && probe?.hasCoverArt) {
              jobWarnings.push(
                options.extractCoverOnWav
                  ? __(':title: WAV does not support embedded cover art; it will be saved separately.', {
                      title: item.title,
                    })
                  : __(':title: WAV does not support embedded cover art (text metadata only).', {
                      title: item.title,
                    }),
              );
            }

            const shouldExtractCover =
              targetFormat === 'wav' &&
              options.extractCoverOnWav &&
              Boolean(probe?.hasCoverArt) &&
              probe?.coverArtStreamIndex !== undefined;

            const effectiveAudioOnly = probe ? !probe.hasVideo : item.isAudio;
            const useImageInput =
              targetFormat === 'mp4' && effectiveAudioOnly && Boolean(videoCoverImage?.path);
            const useVideoFrameCover =
              targetFormat === 'mp3' &&
              options.preserveMetadata &&
              options.extractVideoFrameAsCover &&
              !effectiveAudioOnly;

            const extraInputArgs = useImageInput
              ? buildAudioImageInputArgs(videoCoverImage!.path!, probe?.durationSecs)
              : undefined;
            const extractVideoFrameSeekSecs = useVideoFrameCover
              ? computeVideoCoverSeekSecs(probe?.durationSecs, options.videoCoverTimePercent)
              : null;

            const codecArgs = buildFfmpegCodecArgs(
              targetFormat,
              item.isAudio,
              true,
              options,
              probe,
              {
                hasImageInput: useImageInput,
                hasExternalCoverInput: useVideoFrameCover,
              },
            );
            const fallbackCodecArgs = useVideoFrameCover
              ? buildFfmpegCodecArgs(targetFormat, item.isAudio, true, options, probe, {
                  hasExternalCoverInput: false,
                })
              : null;

            nativeJobs.push({
              inputPath: nativePath,
              fileName: item.title,
              outputFilename: buildOutputFilename(item.title, targetFormat),
              targetFormat,
              codecArgs,
              durationSecs: probe?.durationSecs ?? null,
              coverOutputFilename: shouldExtractCover
                ? buildCoverFilename(item.title, probe?.coverArtCodec)
                : null,
              coverStreamIndex: shouldExtractCover ? probe!.coverArtStreamIndex! : null,
              coverCodec: shouldExtractCover ? (probe?.coverArtCodec ?? null) : null,
              extraInputArgs,
              extractVideoFrameSeekSecs,
              extractVideoFramePercent: useVideoFrameCover ? options.videoCoverTimePercent : null,
              fallbackCodecArgs,
            });
          }

          onProgress({
            status: 'converting',
            engineUsed: status.kind,
            jobIndex: 0,
            totalJobs: nativeJobs.length,
            fileName: nativeJobs[0].fileName,
            targetFormat,
            progress: 0,
            outputDir: pickedDir,
            failed: [],
            warnings: jobWarnings,
            completed: 0,
          });

          let latestCompleted = 0;
          let lastJobIndex = 0;
          const liveWarnings = [...jobWarnings];
          const shouldEmit = createProgressGate();
          const unlisten = await listen<NativeFfmpegProgressPayload>(
            'velox://ffmpeg-progress',
            (ev) => {
              const p = ev.payload;
              const isJobDone = p.status === 'done';
              if (isJobDone) {
                latestCompleted += 1;
              }
              if (p.warning) {
                liveWarnings.push(p.warning);
              }
              const jobChanged = p.jobIndex !== lastJobIndex;
              lastJobIndex = p.jobIndex;
              if (!shouldEmit(p.progress, isJobDone || jobChanged)) {
                return;
              }
              onProgress({
                status: 'converting',
                engineUsed: status.kind,
                jobIndex: p.jobIndex,
                totalJobs: p.totalJobs,
                fileName: p.fileName,
                targetFormat,
                progress: p.progress,
                outputDir: pickedDir,
                failed: [],
                warnings: [...liveWarnings],
                completed: latestCompleted,
              });
            },
          );

          try {
            const result = await invoke<NativeFfmpegBatchResult>('ffmpeg_convert_batch', {
              jobs: nativeJobs,
              outputDir: pickedDir,
            });

            const allWarnings = [...jobWarnings, ...result.warnings];

            if (result.cancelled || cancelled) {
              onProgress({
                status: 'cancelled',
                engineUsed: status.kind,
                jobIndex: result.completed,
                totalJobs: nativeJobs.length,
                fileName: '',
                targetFormat,
                progress: 0,
                outputDir: pickedDir,
                message: __('Conversion cancelled.'),
                failed: result.failed,
                warnings: allWarnings,
                completed: result.completed,
              });
            } else if (result.completed === 0 && result.failed.length > 0) {
              onProgress({
                status: 'error',
                engineUsed: status.kind,
                jobIndex: nativeJobs.length - 1,
                totalJobs: nativeJobs.length,
                fileName: nativeJobs[nativeJobs.length - 1].fileName,
                targetFormat,
                progress: 0,
                outputDir: pickedDir,
                message: result.failed[0],
                failed: result.failed,
                warnings: allWarnings,
                completed: 0,
              });
            } else {
              onProgress({
                status: 'done',
                engineUsed: status.kind,
                jobIndex: nativeJobs.length - 1,
                totalJobs: nativeJobs.length,
                fileName: nativeJobs[nativeJobs.length - 1].fileName,
                targetFormat,
                progress: 1,
                outputDir: pickedDir,
                message:
                  result.failed.length > 0
                    ? __(':completed converted, :failed failed', {
                        completed: result.completed,
                        failed: result.failed.length,
                      })
                    : result.completed === 1
                      ? __('File saved successfully')
                      : __(':count files saved', { count: result.completed }),
                failed: result.failed,
                warnings: allWarnings,
                completed: result.completed,
              });
            }
          } catch (err) {
            onProgress({
              status: 'error',
              engineUsed: status.kind,
              jobIndex: 0,
              totalJobs: nativeJobs.length,
              fileName: nativeJobs[0].fileName,
              targetFormat,
              progress: 0,
              outputDir: pickedDir,
              message: err instanceof Error ? err.message : String(err),
              failed: [String(err)],
              warnings: jobWarnings,
              completed: 0,
            });
          } finally {
            unlisten();
          }
          return;
        }
      }
      activeTauriMode = false;
    }

    // Tier 3 (last resort / Web): Load @ffmpeg/core dynamically from CDN under demand (0 bytes bundled!)
    onProgress({
      status: 'loading',
      engineUsed: 'wasm',
      jobIndex: 0,
      totalJobs: items.length,
      fileName: items[0].title,
      targetFormat,
      progress: 0,
      message: __('Loading FFmpeg engine on demand...'),
      failed: [],
      warnings: [...fallbackWarnings],
      completed: 0,
    });

    let ffmpeg: FFmpeg;
    try {
      ffmpeg = await ensureWasmFfmpeg();
    } catch (err) {
      if (cancelled) return;
      onProgress({
        status: 'error',
        engineUsed: 'wasm',
        jobIndex: 0,
        totalJobs: items.length,
        fileName: items[0].title,
        targetFormat,
        progress: 0,
        message: __('Could not start FFmpeg: :error', {
          error: err instanceof Error ? err.message : String(err),
        }),
        failed: [__('Initialization error')],
        warnings: [...fallbackWarnings],
        completed: 0,
      });
      return;
    }

    if (cancelled) return;

    const fmt = getFormatOption(targetFormat);
    const hasFileItem = items.some((it) => Boolean(it.file));
    const ffmpegFsMod = hasFileItem ? await import('@ffmpeg/ffmpeg') : null;
    const failed: string[] = [];
    const warnings: string[] = [...fallbackWarnings];
    let completed = 0;

    for (let i = 0; i < items.length; i++) {
      if (cancelled) {
        onProgress({
          status: 'cancelled',
          engineUsed: 'wasm',
          jobIndex: i,
          totalJobs: items.length,
          fileName: items[i].title,
          targetFormat,
          progress: 0,
          message: __('Conversion cancelled.'),
          failed,
          warnings: [...warnings],
          completed,
        });
        return;
      }

      const item = items[i];
      const sourceInput = item.file ?? item.url;
      if (!sourceInput) {
        failed.push(__(':title: file not available in this session', { title: item.title }));
        continue;
      }

      const ext = getExtension(item.title) || 'bin';
      const mountDir = `/velox_work_${i}`;
      let inMemName = `velox_in_${i}.${ext}`;
      let usedWorkerFs = false;
      const outFilename = buildOutputFilename(item.title, targetFormat);
      const outMemName = `velox_out_${i}.${fmt.extension}`;
      let coverOutMemName: string | null = null;
      const failedSnapshot = [...failed];
      const shouldEmit = createProgressGate();

      onProgress({
        status: 'converting',
        engineUsed: 'wasm',
        jobIndex: i,
        totalJobs: items.length,
        fileName: item.title,
        targetFormat,
        progress: 0,
        failed: failedSnapshot,
        warnings: [...warnings],
        completed,
      });

      const handleProgress = ({ progress }: { progress: number }) => {
        if (cancelled) return;
        const clamped = Number.isFinite(progress) ? Math.max(0, Math.min(0.99, progress)) : 0;
        if (!shouldEmit(clamped)) return;
        onProgress({
          status: 'converting',
          engineUsed: 'wasm',
          jobIndex: i,
          totalJobs: items.length,
          fileName: item.title,
          targetFormat,
          progress: clamped,
          failed: failedSnapshot,
          warnings: [...warnings],
          completed,
        });
      };

      ffmpeg.on('progress', handleProgress);
      try {
        if (item.file && ffmpegFsMod) {
          try {
            await ffmpeg.createDir(mountDir);
            await ffmpeg.mount(ffmpegFsMod.FFFSType.WORKERFS, { files: [item.file] }, mountDir);
            inMemName = `${mountDir}/${item.file.name}`;
            usedWorkerFs = true;
          } catch {
            await ffmpeg.deleteDir(mountDir).catch(() => {});
            inMemName = `velox_in_${i}.${ext}`;
            usedWorkerFs = false;
          }
        }
        if (!usedWorkerFs) {
          const { fetchFile } = await import('@ffmpeg/util');
          const data = await fetchFile(sourceInput);
          if (cancelled) break;
          await ffmpeg.writeFile(inMemName, data);
        }

        const wasmProbe = await probeWithWasm(ffmpeg, inMemName);
        const wasmProbeValid =
          wasmProbe &&
          (wasmProbe.hasVideo ||
            wasmProbe.hasAudio ||
            wasmProbe.hasCoverArt ||
            Boolean(wasmProbe.durationSecs));
        const probe = (wasmProbeValid ? wasmProbe : null) ?? item.probe ?? null;

        if (targetFormat === 'wav' && probe?.hasCoverArt) {
          warnings.push(
            options.extractCoverOnWav
              ? __(':title: WAV does not support embedded cover art; it will be downloaded separately.', {
                  title: item.title,
                })
              : __(':title: WAV does not support embedded cover art (text metadata only).', {
                  title: item.title,
                }),
          );
        }

        const effectiveAudioOnly = probe ? !probe.hasVideo : item.isAudio;
        let extraInputArgs: string[] | undefined;
        let hasImageInput = false;
        let hasExternalCoverInput = false;
        const tempMemFiles: string[] = [];

        if (targetFormat === 'mp4' && effectiveAudioOnly && videoCoverImage?.file) {
          const { fetchFile } = await import('@ffmpeg/util');
          const imgExt = getExtension(videoCoverImage.name) || 'jpg';
          const imgMemName = `velox_img_${i}.${imgExt}`;
          const imgData = await fetchFile(videoCoverImage.file);
          if (cancelled) break;
          await ffmpeg.writeFile(imgMemName, imgData);
          tempMemFiles.push(imgMemName);
          extraInputArgs = buildAudioImageInputArgs(imgMemName, probe?.durationSecs);
          hasImageInput = true;
        }

        if (
          targetFormat === 'mp3' &&
          options.preserveMetadata &&
          options.extractVideoFrameAsCover &&
          !effectiveAudioOnly
        ) {
          const frameMemName = `velox_frame_cover_${i}.jpg`;
          const seekSecs = computeVideoCoverSeekSecs(
            probe?.durationSecs,
            options.videoCoverTimePercent,
          );
          const toWasmExtractArgs = (seek: number) => {
            const raw = buildVideoFrameExtractArgs(inMemName, frameMemName, seek);
            const filtered: string[] = [];
            for (let k = 0; k < raw.length; k++) {
              if (raw[k] === '-q:v') {
                k += 1;
                continue;
              }
              filtered.push(raw[k]);
            }
            return filtered;
          };
          let frameCode = await ffmpeg.exec(toWasmExtractArgs(seekSecs));
          if (frameCode !== 0 && seekSecs > 0) {
            frameCode = await ffmpeg.exec(toWasmExtractArgs(0));
          }
          if (frameCode === 0) {
            tempMemFiles.push(frameMemName);
            extraInputArgs = ['-i', frameMemName];
            hasExternalCoverInput = true;
          } else {
            warnings.push(
              __(':title: could not extract a video frame as cover art.', { title: item.title }),
            );
          }
        }

        const args = buildFfmpegArgs(
          inMemName,
          outMemName,
          targetFormat,
          item.isAudio,
          false,
          options,
          probe,
          extraInputArgs,
          { hasImageInput, hasExternalCoverInput },
        );
        let exitCode: number;
        try {
          exitCode = await ffmpeg.exec(args);
        } finally {
          if (ffmpeg.loaded) {
            for (const tmpName of tempMemFiles) {
              await ffmpeg.deleteFile(tmpName).catch(() => {});
            }
          }
        }
        if (cancelled) break;
        if (exitCode !== 0) {
          throw new Error(__('FFmpeg exited with code :code', { code: exitCode }));
        }
        const outData = await ffmpeg.readFile(outMemName);
        if (outData instanceof Uint8Array) {
          triggerBrowserDownload(outData, outFilename, fmt.mimeType);
        } else {
          const encoded = new TextEncoder().encode(outData);
          triggerBrowserDownload(encoded, outFilename, fmt.mimeType);
        }

        if (
          targetFormat === 'wav' &&
          options.extractCoverOnWav &&
          probe?.hasCoverArt &&
          probe.coverArtStreamIndex !== undefined
        ) {
          const coverFilename = buildCoverFilename(item.title, probe.coverArtCodec);
          const coverExt = coverFilename.endsWith('.png') ? 'png' : 'jpg';
          coverOutMemName = `velox_cover_${i}.${coverExt}`;
          const coverArgs = buildCoverExtractArgs(
            inMemName,
            coverOutMemName,
            probe.coverArtStreamIndex,
            probe.coverArtCodec,
          );
          const coverCode = await ffmpeg.exec(coverArgs);
          if (coverCode === 0) {
            const coverBytes = await ffmpeg.readFile(coverOutMemName);
            const coverMime = coverExt === 'png' ? 'image/png' : 'image/jpeg';
            if (coverBytes instanceof Uint8Array) {
              triggerBrowserDownload(coverBytes, coverFilename, coverMime);
            }
          } else {
            warnings.push(__(':title: could not extract cover art separately.', { title: item.title }));
          }
        }

        completed += 1;
      } catch (err) {
        if (cancelled) {
          onProgress({
            status: 'cancelled',
            engineUsed: 'wasm',
            jobIndex: i,
            totalJobs: items.length,
            fileName: item.title,
            targetFormat,
            progress: 0,
            message: __('Conversion cancelled.'),
            failed,
            warnings: [...warnings],
            completed,
          });
          return;
        }
        failed.push(`${item.title}: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        ffmpeg.off('progress', handleProgress);
        if (ffmpeg.loaded) {
          if (usedWorkerFs) {
            await ffmpeg.unmount(mountDir).catch(() => {});
            await ffmpeg.deleteDir(mountDir).catch(() => {});
          } else {
            await ffmpeg.deleteFile(inMemName).catch(() => {});
          }
          await ffmpeg.deleteFile(outMemName).catch(() => {});
          if (coverOutMemName) {
            await ffmpeg.deleteFile(coverOutMemName).catch(() => {});
          }
        }
      }
    }

    if (cancelled) {
      onProgress({
        status: 'cancelled',
        engineUsed: 'wasm',
        jobIndex: completed,
        totalJobs: items.length,
        fileName: '',
        targetFormat,
        progress: 0,
        message: __('Conversion cancelled.'),
        failed,
        warnings: [...warnings],
        completed,
      });
      return;
    }

    if (completed === 0 && failed.length > 0) {
      onProgress({
        status: 'error',
        engineUsed: 'wasm',
        jobIndex: items.length - 1,
        totalJobs: items.length,
        fileName: items[items.length - 1].title,
        targetFormat,
        progress: 0,
        message: failed[0],
        failed,
        warnings: [...warnings],
        completed: 0,
      });
      return;
    }

    onProgress({
      status: 'done',
      engineUsed: 'wasm',
      jobIndex: items.length - 1,
      totalJobs: items.length,
      fileName: items[items.length - 1].title,
      targetFormat,
      progress: 1,
      message:
        failed.length > 0
          ? __(':completed converted, :failed failed', { completed, failed: failed.length })
          : completed === 1
            ? __('Conversion complete')
            : __(':count files converted', { count: completed }),
      failed,
      warnings: [...warnings],
      completed,
    });
  })();

  return { cancel };
}
