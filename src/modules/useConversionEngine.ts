import { useSignal, type ReadonlySignal } from '@preact/signals';
import { useCallback, useRef } from 'preact/hooks';
import { isTauri } from '@tauri-apps/api/core';
import type {
  ConversionFormatId,
  ConversionOptions,
  ConvertSourceRef,
} from '../converter';
import type {
  ConversionController,
  ConversionImageSource,
  ConversionProgressState,
  ConversionSourceItem,
  FfmpegDownloadVariant,
} from '../ffmpegRunner';
import { __ } from '../localization';
import { openNativeAnyFileDialog, resolveWebMediaUrl } from '../mediaEngine';
import { resolveHistoryEntryPath } from '../playerState';
import {
  buildMediaId,
  createMediaItemFromPath,
  isAudioFile,
  type MediaItem,
} from '../playlist';
import { conversionDialogOpenSignal } from '../state/appSignals';

export interface ConversionDialogState {
  open: boolean;
  format: ConversionFormatId;
  sources: ConversionSourceItem[];
}

export interface UseConversionEngineParams {
  currentItem: ReadonlySignal<MediaItem | null>;
  sessionFilesRef: { current: Map<string, MediaItem> };
  convertFileInputRef: { current: HTMLInputElement | null };
  onShowOsd: (text: string) => void;
  onReportError: (title: string, err: unknown) => void;
}

/**
 * Independent Format Conversion Engine (MP3, WAV, MP4 via external FFmpeg).
 * Zero FFmpeg bytes are bundled; prompts for system / minimal / full variants when missing.
 * State is stored in signals so dialog updates and FFmpeg progress ticks never re-render App.
 */
export function useConversionEngine({
  currentItem,
  sessionFilesRef,
  convertFileInputRef,
  onShowOsd,
  onReportError,
}: UseConversionEngineParams) {
  const conversionState = useSignal<ConversionProgressState | null>(null);
  const conversionCtrlRef = useRef<ConversionController | null>(null);
  const conversionDialog = useSignal<ConversionDialogState>({
    open: false,
    format: 'mp3',
    sources: [],
  });

  const updateDialog = useCallback(
    (next: ConversionDialogState | ((prev: ConversionDialogState) => ConversionDialogState)) => {
      const resolved =
        typeof next === 'function' ? next(conversionDialog.peek()) : next;
      conversionDialog.value = resolved;
      if (conversionDialogOpenSignal.peek() !== resolved.open) {
        conversionDialogOpenSignal.value = resolved.open;
      }
    },
    [conversionDialog],
  );

  const resolveSourceItems = useCallback(
    (items: ConvertSourceRef[]): ConversionSourceItem[] => {
      const activeItem = currentItem.peek();
      return items.map((item) => {
        if (activeItem && activeItem.id === item.id) {
          return {
            id: activeItem.id,
            title: activeItem.title,
            isAudio: activeItem.isAudio,
            file: activeItem.file,
            path: activeItem.path,
            url: activeItem.url,
          };
        }
        const cached = sessionFilesRef.current.get(item.id);
        if (cached) {
          return {
            id: cached.id,
            title: cached.title,
            isAudio: cached.isAudio,
            file: cached.file,
            path: cached.path,
            url: cached.url,
          };
        }
        return {
          id: item.id,
          title: item.title,
          isAudio: item.isAudio,
          path: resolveHistoryEntryPath(item.id) ?? undefined,
        };
      });
    },
    [currentItem, sessionFilesRef],
  );

  const openDialog = useCallback(
    (items: ConvertSourceRef[], format: ConversionFormatId) => {
      updateDialog({
        open: true,
        format,
        sources: resolveSourceItems(items),
      });
    },
    [resolveSourceItems, updateDialog],
  );

  const openEmptyAndPick = useCallback(() => {
    updateDialog({ open: true, format: 'mp3', sources: [] });
  }, [updateDialog]);

  const openFromUi = useCallback(() => {
    const activeItem = currentItem.peek();
    if (activeItem) {
      openDialog([activeItem], activeItem.isAudio ? 'mp3' : 'mp4');
    } else {
      updateDialog((prev) => ({
        open: true,
        format: prev.format,
        sources: prev.sources,
      }));
    }
  }, [currentItem, openDialog, updateDialog]);

  const addFilesFromList = useCallback(
    (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;
      const mapped: ConversionSourceItem[] = incoming.map((file) => ({
        id: `conv::${buildMediaId(file)}`,
        title: file.name,
        isAudio: isAudioFile(file),
        file,
      }));
      updateDialog((prev) => {
        const seen = new Set(prev.sources.map((s) => s.id));
        const merged = [...prev.sources];
        for (const item of mapped) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return { ...prev, open: true, sources: merged };
      });
    },
    [updateDialog],
  );

  const pickAnyFile = useCallback(async () => {
    if (isTauri()) {
      try {
        const paths = await openNativeAnyFileDialog();
        if (!paths || paths.length === 0) return;
        const mapped: ConversionSourceItem[] = paths.map((p) => {
          const item = createMediaItemFromPath(p, resolveWebMediaUrl(p));
          return {
            id: `conv::${item.id}`,
            title: item.title,
            isAudio: item.isAudio,
            path: item.path,
            url: item.url,
          };
        });
        updateDialog((prev) => {
          const seen = new Set(prev.sources.map((s) => s.id));
          const merged = [...prev.sources];
          for (const entry of mapped) {
            if (!seen.has(entry.id)) {
              seen.add(entry.id);
              merged.push(entry);
            }
          }
          return { ...prev, open: true, sources: merged };
        });
      } catch (err) {
        onReportError(__('Could not open file picker'), err);
      }
      return;
    }
    convertFileInputRef.current?.click();
  }, [convertFileInputRef, onReportError, updateDialog]);

  const removeSource = useCallback(
    (id: string) => {
      updateDialog((prev) => ({
        ...prev,
        sources: prev.sources.filter((s) => s.id !== id),
      }));
    },
    [updateDialog],
  );

  const closeDialog = useCallback(() => {
    updateDialog((prev) => ({ ...prev, open: false }));
  }, [updateDialog]);

  const startBatch = useCallback(
    (
      sources: ConversionSourceItem[],
      format: ConversionFormatId,
      options: ConversionOptions,
      ffmpegVariant?: FfmpegDownloadVariant,
      videoCoverImage?: ConversionImageSource | null,
    ) => {
      const activeState = conversionState.peek();
      if (
        activeState &&
        (activeState.status === 'resolving' ||
          activeState.status === 'downloading' ||
          activeState.status === 'loading' ||
          activeState.status === 'converting')
      ) {
        onShowOsd(__('A conversion is already in progress'));
        return;
      }

      void import('../ffmpegRunner')
        .then(({ startConversionBatch }) => {
          conversionCtrlRef.current = startConversionBatch(
            sources,
            format,
            options,
            (nextState) => {
              conversionState.value = nextState;
              if (nextState.status === 'done') {
                onShowOsd(nextState.message || __('Conversion complete'));
              } else if (nextState.status === 'error') {
                onShowOsd(__('Conversion error'));
              }
            },
            ffmpegVariant,
            videoCoverImage,
          );
        })
        .catch((err) => {
          onShowOsd(__('Could not load conversion engine'));
          onReportError(__('Could not load conversion engine'), err);
        });
    },
    [conversionState, onReportError, onShowOsd],
  );

  const cancelBatch = useCallback(() => {
    conversionCtrlRef.current?.cancel();
  }, []);

  const dismissStatus = useCallback(() => {
    conversionState.value = null;
  }, [conversionState]);

  return {
    conversionDialog,
    conversionState,
    openDialog,
    openEmptyAndPick,
    openFromUi,
    addFilesFromList,
    pickAnyFile,
    removeSource,
    closeDialog,
    startBatch,
    cancelBatch,
    dismissStatus,
  };
}
