import { useEffect, useRef } from 'preact/hooks';
import {
  createWakeLockController,
  isWakeLockSupported,
  shouldHoldNativeKeepAwake,
  shouldHoldWebWakeLock,
  type WakeLockApiLike,
  type WakeLockController,
} from '../keepAwake';
import { setNativeKeepAwake } from '../mediaEngine';

interface UseKeepAwakeOptions {
  enabled: boolean;
  hasSource: boolean;
  isPlaying: boolean;
  isDesktop: boolean;
}

/**
 * Keeps the system awake and prevents the display from turning off during
 * active playback:
 * - On desktop (Tauri/Windows), invokes `set_keep_awake` backed by a dedicated
 *   OS thread calling `SetThreadExecutionState`.
 * - On web/WebView, uses the Screen Wake Lock API and re-acquires cleanly on
 *   `visibilitychange` when returning to the visible tab.
 */
export function useKeepAwake({
  enabled,
  hasSource,
  isPlaying,
  isDesktop,
}: UseKeepAwakeOptions): void {
  const controllerRef = useRef<WakeLockController | null>(null);
  const lastNativeStateRef = useRef<boolean | null>(null);
  const desiredWebRef = useRef<boolean>(false);

  // Initialize web Screen Wake Lock controller once and clean up on unmount.
  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const nav = navigator as Navigator & { wakeLock?: WakeLockApiLike };
    const controller = isWakeLockSupported(nav)
      ? createWakeLockController(nav.wakeLock)
      : null;
    controllerRef.current = controller;

    const handleVisibilityChange = () => {
      if (!controllerRef.current) return;
      if (document.visibilityState === 'visible' && desiredWebRef.current) {
        void controllerRef.current.setDesired(true);
      } else if (document.visibilityState !== 'visible') {
        void controllerRef.current.setDesired(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      controllerRef.current = null;
      if (controller) {
        void controller.dispose();
      }
      if (isDesktop && lastNativeStateRef.current) {
        lastNativeStateRef.current = false;
        void setNativeKeepAwake(false);
      }
    };
  }, [isDesktop]);

  // Synchronize web and native wake lock state whenever playback or setting changes.
  useEffect(() => {
    const holdNative = shouldHoldNativeKeepAwake(enabled, hasSource, isPlaying);
    const isVisible =
      typeof document === 'undefined' || document.visibilityState === 'visible';
    const holdWeb = shouldHoldWebWakeLock({
      enabled,
      hasSource,
      isPlaying,
      isDocumentVisible: isVisible,
    });
    desiredWebRef.current = enabled && hasSource && isPlaying;

    if (controllerRef.current) {
      void controllerRef.current.setDesired(holdWeb);
    }

    if (isDesktop && lastNativeStateRef.current !== holdNative) {
      lastNativeStateRef.current = holdNative;
      void setNativeKeepAwake(holdNative);
    }
  }, [enabled, hasSource, isPlaying, isDesktop]);
}
