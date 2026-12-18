import type { FFmpeg } from '@ffmpeg/ffmpeg';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  buildFfmpegArgs,
  buildFfmpegCodecArgs,
  buildOutputFilename,
  ConversionFormatId,
  getFormatOption,
} from './converter';
import { resolveHistoryEntryPath } from './playerState';
import { getExtension } from './playlist';

export interface ConversionSourceItem {
  id: string;
  title: string;
  isAudio: boolean;
  file?: File;
  path?: string;
  url?: string;
}

export type ConversionStatus = 'loading' | 'converting' | 'done' | 'error' | 'cancelled';

export interface ConversionProgressState {
  status: ConversionStatus;
  jobIndex: number;
  totalJobs: number;
  fileName: string;
  targetFormat: ConversionFormatId;
  progress: number;
  message?: string;
  outputDir?: string;
  failed: string[];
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
}

interface NativeFfmpegBatchResult {
  completed: number;
  failed: string[];
  cancelled: boolean;
  outputPaths: string[];
}

let wasmFfmpeg: FFmpeg | null = null;
let wasmLoadPromise: Promise<FFmpeg> | null = null;
let nativeFfmpegChecked: boolean | null = null;

async function ensureWasmFfmpeg(): Promise<FFmpeg> {
  if (wasmFfmpeg && wasmFfmpeg.loaded) {
    return wasmFfmpeg;
  }
  if (wasmLoadPromise) {
    return wasmLoadPromise;
  }
  wasmLoadPromise = (async () => {
    const [{ FFmpeg: FFmpegCtor }, coreMod, wasmMod] = await Promise.all([
      import('@ffmpeg/ffmpeg'),
      import('@ffmpeg/core?url'),
      import('@ffmpeg/core/wasm?url'),
    ]);
    const instance = new FFmpegCtor();
    const absCore = new URL(coreMod.default, window.location.href).href;
    const absWasm = new URL(wasmMod.default, window.location.href).href;
    await instance.load({
      coreURL: absCore,
      wasmURL: absWasm,
    });
    wasmFfmpeg = instance;
    return instance;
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

function createProgressGate(minDelta = 0.01, minIntervalMs = 65): (progress: number, force?: boolean) => boolean {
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

export function startConversionBatch(
  items: ConversionSourceItem[],
  targetFormat: ConversionFormatId,
  onProgress: (state: ConversionProgressState) => void,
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
        message: 'No hay archivos para convertir.',
        failed: ['Sin archivos'],
        completed: 0,
      });
      return;
    }

    // Try Tauri native FFmpeg first when running in desktop shell
    if (isTauri()) {
      const nativeJobs: NativeFfmpegJobRequest[] = [];
      for (const item of items) {
        const nativePath = item.path ?? resolveHistoryEntryPath(item.id);
        if (nativePath) {
          nativeJobs.push({
            inputPath: nativePath,
            fileName: item.title,
            outputFilename: buildOutputFilename(item.title, targetFormat),
            targetFormat,
            codecArgs: buildFfmpegCodecArgs(targetFormat, item.isAudio, true),
          });
        }
      }

      if (nativeJobs.length > 0) {
        let nativeAvailable = nativeFfmpegChecked;
        if (nativeAvailable === null) {
          try {
            nativeAvailable = await invoke<boolean>('ffmpeg_is_available');
          } catch {
            nativeAvailable = false;
          }
          nativeFfmpegChecked = nativeAvailable;
        }

        if (nativeAvailable) {
          const [{ open: openDialog }, { listen }] = await Promise.all([
            import('@tauri-apps/plugin-dialog'),
            import('@tauri-apps/api/event'),
          ]);
          const pickedDir = await openDialog({
            directory: true,
            multiple: false,
            title: 'Seleccionar carpeta de destino',
          });

          if (!pickedDir || typeof pickedDir !== 'string') {
            onProgress({
              status: 'cancelled',
              jobIndex: 0,
              totalJobs: nativeJobs.length,
              fileName: nativeJobs[0].fileName,
              targetFormat,
              progress: 0,
              message: 'Conversión cancelada.',
              failed: [],
              completed: 0,
            });
            return;
          }

          activeTauriMode = true;
          onProgress({
            status: 'converting',
            jobIndex: 0,
            totalJobs: nativeJobs.length,
            fileName: nativeJobs[0].fileName,
            targetFormat,
            progress: 0,
            outputDir: pickedDir,
            failed: [],
            completed: 0,
          });

          let latestCompleted = 0;
          let lastJobIndex = 0;
          const shouldEmit = createProgressGate();
          const unlisten = await listen<NativeFfmpegProgressPayload>(
            'velox://ffmpeg-progress',
            (ev) => {
              const p = ev.payload;
              const isJobDone = p.status === 'done';
              if (isJobDone) {
                latestCompleted += 1;
              }
              const jobChanged = p.jobIndex !== lastJobIndex;
              lastJobIndex = p.jobIndex;
              if (!shouldEmit(p.progress, isJobDone || jobChanged)) {
                return;
              }
              onProgress({
                status: 'converting',
                jobIndex: p.jobIndex,
                totalJobs: p.totalJobs,
                fileName: p.fileName,
                targetFormat,
                progress: p.progress,
                outputDir: pickedDir,
                failed: [],
                completed: latestCompleted,
              });
            },
          );

          try {
            const result = await invoke<NativeFfmpegBatchResult>('ffmpeg_convert_batch', {
              jobs: nativeJobs,
              outputDir: pickedDir,
            });

            if (result.cancelled || cancelled) {
              onProgress({
                status: 'cancelled',
                jobIndex: result.completed,
                totalJobs: nativeJobs.length,
                fileName: '',
                targetFormat,
                progress: 0,
                outputDir: pickedDir,
                message: 'Conversión cancelada.',
                failed: result.failed,
                completed: result.completed,
              });
            } else if (result.completed === 0 && result.failed.length > 0) {
              onProgress({
                status: 'error',
                jobIndex: nativeJobs.length - 1,
                totalJobs: nativeJobs.length,
                fileName: nativeJobs[nativeJobs.length - 1].fileName,
                targetFormat,
                progress: 0,
                outputDir: pickedDir,
                message: result.failed[0],
                failed: result.failed,
                completed: 0,
              });
            } else {
              onProgress({
                status: 'done',
                jobIndex: nativeJobs.length - 1,
                totalJobs: nativeJobs.length,
                fileName: nativeJobs[nativeJobs.length - 1].fileName,
                targetFormat,
                progress: 1,
                outputDir: pickedDir,
                message:
                  result.failed.length > 0
                    ? `${result.completed} convertidos, ${result.failed.length} con error`
                    : result.completed === 1
                      ? 'Archivo guardado correctamente'
                      : `${result.completed} archivos guardados`,
                failed: result.failed,
                completed: result.completed,
              });
            }
          } catch (err) {
            onProgress({
              status: 'error',
              jobIndex: 0,
              totalJobs: nativeJobs.length,
              fileName: nativeJobs[0].fileName,
              targetFormat,
              progress: 0,
              outputDir: pickedDir,
              message: err instanceof Error ? err.message : String(err),
              failed: [String(err)],
              completed: 0,
            });
          } finally {
            unlisten();
          }
          return;
        }
      }
    }

    // Web / fallback path using @ffmpeg/ffmpeg (WASM)
    onProgress({
      status: 'loading',
      jobIndex: 0,
      totalJobs: items.length,
      fileName: items[0].title,
      targetFormat,
      progress: 0,
      message: 'Cargando motor FFmpeg...',
      failed: [],
      completed: 0,
    });

    let ffmpeg: FFmpeg;
    try {
      ffmpeg = await ensureWasmFfmpeg();
    } catch (err) {
      if (cancelled) return;
      onProgress({
        status: 'error',
        jobIndex: 0,
        totalJobs: items.length,
        fileName: items[0].title,
        targetFormat,
        progress: 0,
        message: `No se pudo iniciar FFmpeg: ${err instanceof Error ? err.message : String(err)}`,
        failed: ['Error de inicialización'],
        completed: 0,
      });
      return;
    }

    if (cancelled) return;

    const fmt = getFormatOption(targetFormat);
    const hasFileItem = items.some((it) => Boolean(it.file));
    const ffmpegFsMod = hasFileItem ? await import('@ffmpeg/ffmpeg') : null;
    const failed: string[] = [];
    let completed = 0;

    for (let i = 0; i < items.length; i++) {
      if (cancelled) {
        onProgress({
          status: 'cancelled',
          jobIndex: i,
          totalJobs: items.length,
          fileName: items[i].title,
          targetFormat,
          progress: 0,
          message: 'Conversión cancelada.',
          failed,
          completed,
        });
        return;
      }

      const item = items[i];
      const sourceInput = item.file ?? item.url;
      if (!sourceInput) {
        failed.push(`${item.title}: archivo no disponible en esta sesión`);
        continue;
      }

      const ext = getExtension(item.title) || 'bin';
      const mountDir = `/velox_work_${i}`;
      let inMemName = `velox_in_${i}.${ext}`;
      let usedWorkerFs = false;
      const outFilename = buildOutputFilename(item.title, targetFormat);
      const outMemName = `velox_out_${i}.${fmt.extension}`;
      const failedSnapshot = [...failed];
      const shouldEmit = createProgressGate();

      onProgress({
        status: 'converting',
        jobIndex: i,
        totalJobs: items.length,
        fileName: item.title,
        targetFormat,
        progress: 0,
        failed: failedSnapshot,
        completed,
      });

      const handleProgress = ({ progress }: { progress: number }) => {
        if (cancelled) return;
        const clamped = Number.isFinite(progress) ? Math.max(0, Math.min(0.99, progress)) : 0;
        if (!shouldEmit(clamped)) return;
        onProgress({
          status: 'converting',
          jobIndex: i,
          totalJobs: items.length,
          fileName: item.title,
          targetFormat,
          progress: clamped,
          failed: failedSnapshot,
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
        const args = buildFfmpegArgs(inMemName, outMemName, targetFormat, item.isAudio);
        const exitCode = await ffmpeg.exec(args);
        if (cancelled) break;
        if (exitCode !== 0) {
          throw new Error(`FFmpeg finalizó con código ${exitCode}`);
        }
        const outData = await ffmpeg.readFile(outMemName);
        if (outData instanceof Uint8Array) {
          triggerBrowserDownload(outData, outFilename, fmt.mimeType);
        } else {
          const encoded = new TextEncoder().encode(outData);
          triggerBrowserDownload(encoded, outFilename, fmt.mimeType);
        }
        completed += 1;
      } catch (err) {
        if (cancelled) {
          onProgress({
            status: 'cancelled',
            jobIndex: i,
            totalJobs: items.length,
            fileName: item.title,
            targetFormat,
            progress: 0,
            message: 'Conversión cancelada.',
            failed,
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
        }
      }
    }

    if (cancelled) {
      onProgress({
        status: 'cancelled',
        jobIndex: completed,
        totalJobs: items.length,
        fileName: '',
        targetFormat,
        progress: 0,
        message: 'Conversión cancelada.',
        failed,
        completed,
      });
      return;
    }

    if (completed === 0 && failed.length > 0) {
      onProgress({
        status: 'error',
        jobIndex: items.length - 1,
        totalJobs: items.length,
        fileName: items[items.length - 1].title,
        targetFormat,
        progress: 0,
        message: failed[0],
        failed,
        completed: 0,
      });
      return;
    }

    onProgress({
      status: 'done',
      jobIndex: items.length - 1,
      totalJobs: items.length,
      fileName: items[items.length - 1].title,
      targetFormat,
      progress: 1,
      message:
        failed.length > 0
          ? `${completed} convertidos, ${failed.length} con error`
          : completed === 1
            ? 'Conversión completada'
            : `${completed} archivos convertidos`,
      failed,
      completed,
    });
  })();

  return { cancel };
}
