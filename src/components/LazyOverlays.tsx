import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ConfirmDialogProps } from './ConfirmDialog';
import type { ContextMenuProps } from './ContextMenu';

type PlayerControlBarModule = typeof import('./PlayerControlBar');
type HistoryDrawerModule = typeof import('./HistoryDrawer');
type ConversionPanelModule = typeof import('./ConversionPanel');
type ConversionDialogModule = typeof import('./ConversionDialog');
type VideoEnginePromptModule = typeof import('./VideoEnginePrompt');

function createLazyWrapper<P extends object>(
  loader: () => Promise<ComponentType<P>>,
): {
  Component: ComponentType<P>;
  preload: () => void;
} {
  let cached: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;

  const ensureLoaded = (): Promise<ComponentType<P>> => {
    if (cached) return Promise.resolve(cached);
    if (!pending) {
      pending = loader()
        .then((comp) => {
          cached = comp;
          return comp;
        })
        .catch((err) => {
          pending = null;
          throw err;
        });
    }
    return pending;
  };

  const Component: ComponentType<P> = (props: P) => {
    const [Loaded, setLoaded] = useState<ComponentType<P> | null>(() => cached);

    useEffect(() => {
      if (Loaded) return;
      let cancelled = false;
      void ensureLoaded()
        .then((comp) => {
          if (!cancelled) setLoaded(() => comp);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [Loaded]);

    return Loaded ? <Loaded {...props} /> : null;
  };

  return {
    Component,
    preload: () => {
      if (!cached && !pending) {
        void ensureLoaded().catch(() => {});
      }
    },
  };
}

type PlayerControlBarProps = Parameters<PlayerControlBarModule['PlayerControlBar']>[0];
type HistoryDrawerProps = Parameters<HistoryDrawerModule['HistoryDrawer']>[0];
type ConversionPanelProps = Parameters<ConversionPanelModule['ConversionPanel']>[0];
type ConversionDialogProps = Parameters<ConversionDialogModule['ConversionDialog']>[0];
type VideoEnginePromptProps = Parameters<VideoEnginePromptModule['VideoEnginePrompt']>[0];

const lazyControlBar = createLazyWrapper<PlayerControlBarProps>(() =>
  import('./PlayerControlBar').then((m) => m.PlayerControlBar),
);
const lazyHistoryDrawer = createLazyWrapper<HistoryDrawerProps>(() =>
  import('./HistoryDrawer').then((m) => m.HistoryDrawer),
);
const lazyContextMenu = createLazyWrapper<ContextMenuProps>(() =>
  import('./ContextMenu').then((m) => m.ContextMenu),
);
const lazyConversionPanel = createLazyWrapper<ConversionPanelProps>(() =>
  import('./ConversionPanel').then((m) => m.ConversionPanel),
);
const lazyConversionDialog = createLazyWrapper<ConversionDialogProps>(() =>
  import('./ConversionDialog').then((m) => m.ConversionDialog),
);
const lazyConfirmDialog = createLazyWrapper<ConfirmDialogProps>(() =>
  import('./ConfirmDialog').then((m) => m.ConfirmDialog),
);
const lazyVideoEnginePrompt = createLazyWrapper<VideoEnginePromptProps>(() =>
  import('./VideoEnginePrompt').then((m) => m.VideoEnginePrompt),
);

export const LazyPlayerControlBar = lazyControlBar.Component;
export const LazyHistoryDrawer = lazyHistoryDrawer.Component;
export const LazyContextMenu = lazyContextMenu.Component;
export const LazyConversionPanel = lazyConversionPanel.Component;
export const LazyConversionDialog = lazyConversionDialog.Component;
export const LazyConfirmDialog = lazyConfirmDialog.Component;
export const LazyVideoEnginePrompt = lazyVideoEnginePrompt.Component;

export function preloadPlayerOverlays(): void {
  lazyControlBar.preload();
  lazyHistoryDrawer.preload();
}

export function preloadContextMenu(): void {
  lazyContextMenu.preload();
}
