import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ConfirmDialogProps } from './feedback/ConfirmDialog';
import type { UpdatePanelProps } from './feedback/UpdatePanel';
import type { ContextMenuProps } from './context-menu/ContextMenu';
import type { SettingsDialogProps } from './settings/SettingsDialog';
import { pure } from './pure';

type PlayerControlBarModule = typeof import('./player/PlayerControlBar');
type HistoryDrawerModule = typeof import('./HistoryDrawer');
type ConversionPanelModule = typeof import('./conversion/ConversionPanel');
type ConversionDialogModule = typeof import('./conversion/ConversionDialog');
type VideoEnginePromptModule = typeof import('./player/VideoEnginePrompt');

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

  const Component: ComponentType<P> = pure((props: P) => {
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
  });

  return {
    Component,
    preload: () => {
      if (!cached && !pending) {
        void ensureLoaded().catch(() => {});
      }
    },
  };
}

type PropsOf<T> = T extends ComponentType<infer P> ? P : never;

type PlayerControlBarProps = PropsOf<PlayerControlBarModule['PlayerControlBar']>;
type HistoryDrawerProps = PropsOf<HistoryDrawerModule['HistoryDrawer']>;
type ConversionPanelProps = PropsOf<ConversionPanelModule['ConversionPanel']>;
type ConversionDialogProps = PropsOf<ConversionDialogModule['ConversionDialog']>;
type VideoEnginePromptProps = PropsOf<VideoEnginePromptModule['VideoEnginePrompt']>;

const lazyControlBar = createLazyWrapper<PlayerControlBarProps>(() =>
  import('./player/PlayerControlBar').then((m) => m.PlayerControlBar),
);
const lazyHistoryDrawer = createLazyWrapper<HistoryDrawerProps>(() =>
  import('./HistoryDrawer').then((m) => m.HistoryDrawer),
);
const lazyContextMenu = createLazyWrapper<ContextMenuProps>(() =>
  import('./context-menu/ContextMenu').then((m) => m.ContextMenu),
);
const lazyConversionPanel = createLazyWrapper<ConversionPanelProps>(() =>
  import('./conversion/ConversionPanel').then((m) => m.ConversionPanel),
);
const lazyConversionDialog = createLazyWrapper<ConversionDialogProps>(() =>
  import('./conversion/ConversionDialog').then((m) => m.ConversionDialog),
);
const lazyConfirmDialog = createLazyWrapper<ConfirmDialogProps>(() =>
  import('./feedback/ConfirmDialog').then((m) => m.ConfirmDialog),
);
const lazyVideoEnginePrompt = createLazyWrapper<VideoEnginePromptProps>(() =>
  import('./player/VideoEnginePrompt').then((m) => m.VideoEnginePrompt),
);
const lazyUpdatePanel = createLazyWrapper<UpdatePanelProps>(() =>
  import('./feedback/UpdatePanel').then((m) => m.UpdatePanel),
);
const lazySettingsDialog = createLazyWrapper<SettingsDialogProps>(() =>
  import('./settings/SettingsDialog').then((m) => m.SettingsDialog),
);

export const LazyPlayerControlBar = lazyControlBar.Component;
export const LazyHistoryDrawer = lazyHistoryDrawer.Component;
export const LazyContextMenu = lazyContextMenu.Component;
export const LazyConversionPanel = lazyConversionPanel.Component;
export const LazyConversionDialog = lazyConversionDialog.Component;
export const LazyConfirmDialog = lazyConfirmDialog.Component;
export const LazyVideoEnginePrompt = lazyVideoEnginePrompt.Component;
export const LazyUpdatePanel = lazyUpdatePanel.Component;
export const LazySettingsDialog = lazySettingsDialog.Component;

export function preloadPlayerOverlays(): void {
  lazyControlBar.preload();
  lazyHistoryDrawer.preload();
}

export function preloadContextMenu(): void {
  lazyContextMenu.preload();
}
