export type KeepAwakeMode = 'system-and-display' | 'off';

export type KeepAwakeStatus = 'off' | 'armed' | 'active';

export interface KeepAwakeInput {
  enabled: boolean;
  hasSource: boolean;
  isPlaying: boolean;
  isDocumentVisible?: boolean;
}

export interface WakeLockSentinelLike {
  readonly released?: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
  removeEventListener?(type: 'release', listener: () => void): void;
}

export interface WakeLockApiLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

/**
 * Pure policy: keep the OS awake and screen on whenever the user has the feature
 * enabled (default true) and media is actively playing.
 */
export function resolveKeepAwakeMode(
  enabled: boolean,
  hasSource: boolean,
  isPlaying: boolean,
): KeepAwakeMode {
  return enabled && hasSource && isPlaying ? 'system-and-display' : 'off';
}

export function shouldHoldNativeKeepAwake(
  enabled: boolean,
  hasSource: boolean,
  isPlaying: boolean,
): boolean {
  return resolveKeepAwakeMode(enabled, hasSource, isPlaying) === 'system-and-display';
}

/**
 * Browsers only grant Screen Wake Lock while the document is visible and
 * automatically release it when hidden.
 */
export function shouldHoldWebWakeLock({
  enabled,
  hasSource,
  isPlaying,
  isDocumentVisible = true,
}: KeepAwakeInput): boolean {
  return enabled && hasSource && isPlaying && isDocumentVisible;
}

export function getKeepAwakeStatus(
  enabled: boolean,
  hasSource: boolean,
  isPlaying: boolean,
): KeepAwakeStatus {
  if (!enabled) return 'off';
  return hasSource && isPlaying ? 'active' : 'armed';
}

export function isWakeLockSupported(
  nav: { wakeLock?: Partial<WakeLockApiLike> } | null | undefined,
): boolean {
  return Boolean(nav && nav.wakeLock && typeof nav.wakeLock.request === 'function');
}

export interface WakeLockController {
  setDesired(active: boolean): Promise<void>;
  isActive(): boolean;
  dispose(): Promise<void>;
}

/**
 * Race-safe controller for the Screen Wake Lock API.
 * - Uses a monotonic generation counter so pausing/unmounting while
 *   `wakeLock.request('screen')` is still pending immediately releases the
 *   late-resolving sentinel instead of leaking it.
 * - Cleans up release event listeners on manual release and disposal.
 */
export function createWakeLockController(
  wakeLock: WakeLockApiLike | null | undefined,
  onActiveChange?: (active: boolean) => void,
): WakeLockController {
  let sentinel: WakeLockSentinelLike | null = null;
  let releaseListener: (() => void) | null = null;
  let desired = false;
  let disposed = false;
  let generation = 0;
  let requestInFlight = false;

  const notify = (active: boolean) => {
    onActiveChange?.(active);
  };

  const detachSentinel = (target: WakeLockSentinelLike) => {
    if (releaseListener && typeof target.removeEventListener === 'function') {
      target.removeEventListener('release', releaseListener);
    }
    releaseListener = null;
    if (sentinel === target) {
      sentinel = null;
    }
  };

  const safeRelease = async (target: WakeLockSentinelLike) => {
    detachSentinel(target);
    try {
      await target.release();
    } catch {
      // Ignore release errors when the browser already released the sentinel.
    }
  };

  const setDesired = async (active: boolean): Promise<void> => {
    if (disposed) return;
    desired = active;
    generation += 1;
    const myGen = generation;

    if (!active) {
      if (sentinel) {
        const current = sentinel;
        await safeRelease(current);
        notify(false);
      }
      return;
    }

    if (!wakeLock || typeof wakeLock.request !== 'function') {
      return;
    }

    if (sentinel && !sentinel.released) {
      return;
    }

    if (requestInFlight) {
      return;
    }

    requestInFlight = true;
    try {
      const acquired = await wakeLock.request('screen');
      if (disposed || !desired || myGen !== generation) {
        await safeRelease(acquired);
        return;
      }

      const handleExternalRelease = () => {
        if (sentinel === acquired) {
          detachSentinel(acquired);
          notify(false);
        }
      };

      sentinel = acquired;
      releaseListener = handleExternalRelease;
      acquired.addEventListener('release', handleExternalRelease);
      notify(true);
    } catch {
      // Expected in restricted iframes, battery saver mode, or hidden tabs.
      if (!sentinel) {
        notify(false);
      }
    } finally {
      requestInFlight = false;
    }
  };

  const dispose = async (): Promise<void> => {
    if (disposed) return;
    disposed = true;
    desired = false;
    generation += 1;
    if (sentinel) {
      const current = sentinel;
      await safeRelease(current);
      notify(false);
    }
  };

  return {
    setDesired,
    isActive: () => Boolean(sentinel && !sentinel.released),
    dispose,
  };
}
