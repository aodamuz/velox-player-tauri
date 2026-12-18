import { useCallback, useRef, useState } from 'preact/hooks';
import { isTauri } from '@tauri-apps/api/core';
import type {
  ConversionFormatId,
  ConversionOptions,
  ConvertSourceRef,
} from '../converter';
import type {
  ConversionController,
  ConversionProgressState,
  ConversionSourceItem,
  FfmpegDownloadVariant,
} from '../ffmpegRunner';
import { openNativeAnyFileDialog, resolveWebMediaUrl } from '../mediaEngine';
import { resolveHistoryEntryPath } from '../playerState';
import {
  buildMediaId,
  createMediaItemFromPath,
  isAudioFile,
  type MediaItem,
} from '../playlist';

export interface ConversionDialogState {
  open: boolean;
  format: ConversionFormatId;
  sources: ConversionSourceItem[];
}

export interface UseConversionEngineParams {
  currentItem: MediaItem | null;
  sessionFilesRef: { current: Map<string, MediaItem> };
  convertFileInputRef: { current: HTMLInputElement | null };
  onShowOsd: (text: string) => void;
  onReportError: (title: string, err: unknown) => void;
}

/**
 * Independent Format Conversion Engine (MP3, WAV, MP4 via external FFmpeg).
 * Zero FFmpeg bytes are bundled; prompts for system / minimal / full variants when missing.
 */
export function useConversionEngine({
  currentItem,
  sessionFilesRef,
  convertFileInputRef,
  onShowOsd,
  onReportError,
}: UseConversionEngineParams) {
  const [conversionState, setConversionState] = useState<ConversionProgressState | null>(null);
  const conversionStateRef = useRef<ConversionProgressState | null>(null);
  conversionStateRef.current = conversionState;
  const conversionCtrlRef = useRef<ConversionController | null>(null);
  const [conversionDialog, setConversionDialog] = useState<ConversionDialogState>({
    open: false,
    format: 'mp3',
    sources: [],
  });
  const dialogOpenRef = useRef(false);
  dialogOpenRef.current = conversionDialog.open;

  const resolveSourceItems = useCallback(
    (items: ConvertSourceRef[]): ConversionSourceItem[] =>
      items.map((item) => {
        if (currentItem && currentItem.id === item.id) {
          return {
            id: currentItem.id,
            title: currentItem.title,
            isAudio: currentItem.isAudio,
            file: currentItem.file,
            path: currentItem.path,
            url: currentItem.url,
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
      }),
    [currentItem, sessionFilesRef],
  );

  const openDialog = useCallback(
    (items: ConvertSourceRef[], format: ConversionFormatId) => {
      setConversionDialog({
        open: true,
        format,
        sources: resolveSourceItems(items),
      });
    },
    [resolveSourceItems],
  );

  const openEmptyAndPick = useCallback(() => {
    setConversionDialog({ open: true, format: 'mp3', sources: [] });
  }, []);

  const openFromUi = useCallback(() => {
    if (currentItem) {
      openDialog([currentItem], currentItem.isAudio ? 'mp3' : 'mp4');
    } else {
      setConversionDialog((prev) => ({
        open: true,
        format: prev.format,
        sources: prev.sources,
      }));
    }
  }, [currentItem, openDialog]);

  const addFilesFromList = useCallback((fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    const mapped: ConversionSourceItem[] = incoming.map((file) => ({
      id: `conv::${buildMediaId(file)}`,
      title: file.name,
      isAudio: isAudioFile(file),
      file,
    }));
    setConversionDialog((prev) => {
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
  }, []);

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
        setConversionDialog((prev) => {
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
        onReportError('No se pudo abrir el selector de archivos', err);
      }
      return;
    }
    convertFileInputRef.current?.click();
  }, [convertFileInputRef, onReportError]);

  const removeSource = useCallback((id: string) => {
    setConversionDialog((prev) => ({
      ...prev,
      sources: prev.sources.filter((s) => s.id !== id),
    }));
  }, []);

  const closeDialog = useCallback(() => {
    setConversionDialog((prev) => ({ ...prev, open: false }));
  }, []);

  const startBatch = useCallback(
    (
      sources: ConversionSourceItem[],
      format: ConversionFormatId,
      options: ConversionOptions,
      ffmpegVariant?: FfmpegDownloadVariant,
    ) => {
      const activeState = conversionStateRef.current;
      if (
        activeState &&
        (activeState.status === 'resolving' ||
          activeState.status === 'downloading' ||
          activeState.status === 'loading' ||
          activeState.status === 'converting')
      ) {
        onShowOsd('Ya hay una conversión en curso');
        return;
      }

      void import('../ffmpegRunner')
        .then(({ startConversionBatch }) => {
          conversionCtrlRef.current = startConversionBatch(
            sources,
            format,
            options,
            (nextState) => {
              setConversionState(nextState);
              if (nextState.status === 'done') {
                onShowOsd(nextState.message || 'Conversión completada');
              } else if (nextState.status === 'error') {
                onShowOsd('Error en la conversión');
              }
            },
            ffmpegVariant,
          );
        })
        .catch((err) => {
          onShowOsd('No se pudo cargar el motor de conversión');
          onReportError('No se pudo cargar el motor de conversión', err);
        });
    },
    [onReportError, onShowOsd],
  );

  const cancelBatch = useCallback(() => {
    conversionCtrlRef.current?.cancel();
  }, []);

  const dismissStatus = useCallback(() => {
    setConversionState(null);
  }, []);

  return {
    conversionDialog,
    conversionState,
    dialogOpenRef,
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
