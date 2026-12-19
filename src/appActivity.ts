import { isTauri } from '@tauri-apps/api/core';

export interface ActivitySignals {
  documentVisible: boolean;
  windowActive: boolean;
  isDesktop: boolean;
}

/**
 * Computes whether the app should run resource-intensive animations.
 * - On desktop (Tauri), BOTH document visibility and native window focus/visibility
 *   must be active so Alt+Tab, minimize, and hide-to-tray pause immediately.
 * - On web, document visibility controls activity so embedded preview iframes
 *   without keyboard focus still animate normally while background tabs pause.
 */
export function computeAppActivity(signals: ActivitySignals): boolean {
  if (!signals.documentVisible) return false;
  if (signals.isDesktop && !signals.windowActive) return false;
  return true;
}

/**
 * Pure state machine helper that filters redundant signals and notifies callers
 * only when the effective active state genuinely transitions.
 */
export function createActivityTracker(initialActive: boolean) {
  let active = initialActive;
  const listeners = new Set<(nextActive: boolean) => void>();

  return {
    isActive(): boolean {
      return active;
    },
    setActive(nextActive: boolean): boolean {
      if (nextActive === active) return false;
      active = nextActive;
      for (const listener of listeners) {
        listener(active);
      }
      return true;
    },
    subscribe(listener: (nextActive: boolean) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    listenerCount(): number {
      return listeners.size;
    },
  };
}

let initialized = false;
let desktopWindowActive = true;
let documentVisible = typeof document !== 'undefined' ? document.visibilityState !== 'hidden' : true;
const isDesktopRuntime = (() => {
  try {
    return typeof window !== 'undefined' && isTauri();
  } catch {
    return false;
  }
})();

const tracker = createActivityTracker(
  computeAppActivity({
    documentVisible,
    windowActive: desktopWindowActive,
    isDesktop: isDesktopRuntime,
  }),
);

let teardownListeners: (() => void) | null = null;

function syncTracker(): void {
  tracker.setActive(
    computeAppActivity({
      documentVisible,
      windowActive: desktopWindowActive,
      isDesktop: isDesktopRuntime,
    }),
  );
}

function ensureInitialized(): void {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') return;
  initialized = true;

  documentVisible = document.visibilityState !== 'hidden';
  if (isDesktopRuntime) {
    desktopWindowActive = !document.hidden;
  }

  const handleVisibilityChange = () => {
    documentVisible = document.visibilityState !== 'hidden';
    syncTracker();
  };

  const handlePageHide = () => {
    documentVisible = false;
    syncTracker();
  };

  const handlePageShow = () => {
    documentVisible = document.visibilityState !== 'hidden';
    syncTracker();
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);

  let unlistenTauri: (() => void) | null = null;
  let disposed = false;

  if (isDesktopRuntime) {
    void (async () => {
      try {
        const [{ listen }, { getCurrentWindow }] = await Promise.all([
          import('@tauri-apps/api/event'),
          import('@tauri-apps/api/window'),
        ]);
        if (disposed) return;

        // Read initial native window focus/visibility state once so autostart-in-tray stays paused
        try {
          const win = getCurrentWindow();
          const [visible, minimized, focused] = await Promise.all([
            win.isVisible(),
            win.isMinimized(),
            win.isFocused(),
          ]);
          if (!disposed) {
            desktopWindowActive = visible && !minimized && focused;
            syncTracker();
          }
        } catch {
          // If capability restricts query getters, rely on push events below.
        }

        const unlisten = await listen<boolean>('velox://window-active', (event) => {
          if (disposed) return;
          desktopWindowActive = Boolean(event.payload);
          syncTracker();
        });
        if (disposed) {
          unlisten();
          return;
        }
        unlistenTauri = unlisten;
      } catch {
        // Fallback to Page Visibility API if native event bridge is unavailable.
      }
    })();
  }

  teardownListeners = () => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('pageshow', handlePageShow);
    unlistenTauri?.();
    unlistenTauri = null;
  };

  syncTracker();
}

export function isAppActive(): boolean {
  ensureInitialized();
  return tracker.isActive();
}

export function subscribeAppActivity(listener: (active: boolean) => void): () => void {
  ensureInitialized();
  return tracker.subscribe(listener);
}

/**
 * Releases native/DOM listeners (used only during teardown/tests).
 */
export function disposeAppActivityListeners(): void {
  teardownListeners?.();
  teardownListeners = null;
  initialized = false;
}
