import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { useSignal } from '@preact/signals';
import { useCallback, useEffect, useRef } from 'preact/hooks';
import { __ } from '../localization';
import {
  AUTO_CHECK_DELAY_MS,
  CHECK_TIMEOUT_MS,
  DOWNLOAD_TIMEOUT_MS,
  UPDATER_STORAGE_KEY,
  computeDownloadProgress,
  defaultUpdaterPersistedState,
  formatUpdaterError,
  parseUpdaterPersistedState,
  serializeUpdaterPersistedState,
  shouldAutoCheck,
  shouldSuppressAutoPrompt,
  type UpdaterPersistedState,
  type UpdaterSnapshot,
} from '../updaterLogic';

interface UpdaterConfigStatus {
  configured: boolean;
  currentVersion: string;
}

const FALLBACK_VERSION =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim() ? __APP_VERSION__.trim() : '1.3.0';

function readPersistedState(): UpdaterPersistedState {
  try {
    return parseUpdaterPersistedState(localStorage.getItem(UPDATER_STORAGE_KEY));
  } catch {
    return defaultUpdaterPersistedState();
  }
}

function writePersistedState(state: UpdaterPersistedState): void {
  try {
    localStorage.setItem(UPDATER_STORAGE_KEY, serializeUpdaterPersistedState(state));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function createInitialSnapshot(lastCheckedAt: number | null): UpdaterSnapshot {
  return {
    status: 'idle',
    panelOpen: false,
    currentVersion: FALLBACK_VERSION,
    availableVersion: null,
    releaseDate: null,
    releaseNotes: null,
    downloadedBytes: 0,
    totalBytes: 0,
    progress: 0,
    message: null,
    lastCheckedAt,
  };
}

export function useUpdater(onShowOsd?: (text: string) => void, onBeforeRelaunch?: () => void) {
  const isDesktop = isTauri();
  const persistedRef = useRef<UpdaterPersistedState>(readPersistedState());
  const snapshotSignal = useSignal<UpdaterSnapshot>(
    createInitialSnapshot(persistedRef.current.lastCheckedAt),
  );
  const setSnapshot = useCallback(
    (next: UpdaterSnapshot | ((prev: UpdaterSnapshot) => UpdaterSnapshot)) => {
      snapshotSignal.value =
        typeof next === 'function' ? next(snapshotSignal.peek()) : next;
    },
    [snapshotSignal],
  );

  const pendingUpdateRef = useRef<Update | null>(null);
  const inFlightCheckRef = useRef<Promise<void> | null>(null);
  const busyInstallingRef = useRef<boolean>(false);
  const configStatusRef = useRef<UpdaterConfigStatus | null>(null);
  const onShowOsdRef = useRef(onShowOsd);
  onShowOsdRef.current = onShowOsd;
  const onBeforeRelaunchRef = useRef(onBeforeRelaunch);
  onBeforeRelaunchRef.current = onBeforeRelaunch;

  const disposePendingUpdate = useCallback(async () => {
    const existing = pendingUpdateRef.current;
    pendingUpdateRef.current = null;
    if (!existing) return;
    try {
      await existing.close();
    } catch {
      // Ignore cleanup errors if the resource was already consumed
    }
  }, []);

  const persistUpdate = useCallback((patch: Partial<UpdaterPersistedState>) => {
    persistedRef.current = {
      ...persistedRef.current,
      ...patch,
    };
    writePersistedState(persistedRef.current);
  }, []);

  const loadConfigStatus = useCallback(async (): Promise<UpdaterConfigStatus> => {
    if (configStatusRef.current) return configStatusRef.current;
    try {
      const status = await invoke<UpdaterConfigStatus>('get_updater_config_status');
      configStatusRef.current = status;
      return status;
    } catch {
      return { configured: false, currentVersion: FALLBACK_VERSION };
    }
  }, []);

  const checkForUpdates = useCallback(
    async (options: { manual?: boolean } = {}) => {
      const manual = Boolean(options.manual);
      if (busyInstallingRef.current) {
        if (manual) {
          setSnapshot((prev) => ({ ...prev, panelOpen: true }));
        }
        return;
      }

      // Single-flight deduplication so auto + manual triggers never double-fetch
      if (inFlightCheckRef.current) {
        if (manual) {
          setSnapshot((prev) => ({ ...prev, panelOpen: true }));
        }
        return inFlightCheckRef.current;
      }

      const task = (async () => {
        if (!isDesktop) {
          if (manual) {
            setSnapshot((prev) => ({
              ...prev,
              status: 'unsupported',
              panelOpen: true,
              message: __(
                'Signed automatic updates are checked and installed from the Windows desktop app (Velox Player).',
              ),
            }));
          }
          return;
        }

        const now = Date.now();
        if (!manual && !shouldAutoCheck(persistedRef.current, now, navigator.onLine)) {
          return;
        }

        const cfg = await loadConfigStatus();
        if (!cfg.configured) {
          if (manual) {
            setSnapshot((prev) => ({
              ...prev,
              status: 'unconfigured',
              panelOpen: true,
              currentVersion: cfg.currentVersion,
              message: __(
                'The signing public key (pubkey) in tauri.conf.json and the TAURI_SIGNING_PRIVATE_KEY secret in GitHub must be configured to enable signed updates.',
              ),
            }));
          }
          return;
        }

        setSnapshot((prev) => ({
          ...prev,
          status: 'checking',
          panelOpen: manual ? true : prev.panelOpen,
          currentVersion: cfg.currentVersion,
          message: __('Checking latest version…'),
        }));

        try {
          const update = await check({ timeout: CHECK_TIMEOUT_MS });
          const checkedAt = Date.now();
          persistUpdate({ lastCheckedAt: checkedAt });

          if (!update) {
            await disposePendingUpdate();
            setSnapshot((prev) => ({
              ...prev,
              status: 'up-to-date',
              panelOpen: manual ? true : false,
              currentVersion: cfg.currentVersion,
              availableVersion: null,
              releaseDate: null,
              releaseNotes: null,
              downloadedBytes: 0,
              totalBytes: 0,
              progress: 0,
              message: __('You have the latest version installed.'),
              lastCheckedAt: checkedAt,
            }));
            if (manual) {
              onShowOsdRef.current?.(
                __('Velox Player is up to date (v:version)', { version: cfg.currentVersion }),
              );
            }
            return;
          }

          await disposePendingUpdate();
          pendingUpdateRef.current = update;

          const suppressed = !manual && shouldSuppressAutoPrompt(persistedRef.current, update.version, checkedAt);
          setSnapshot({
            status: 'available',
            panelOpen: !suppressed,
            currentVersion: update.currentVersion || cfg.currentVersion,
            availableVersion: update.version,
            releaseDate: update.date ?? null,
            releaseNotes: update.body?.trim() || null,
            downloadedBytes: 0,
            totalBytes: 0,
            progress: 0,
            message: null,
            lastCheckedAt: checkedAt,
          });
        } catch (err) {
          if (!manual) {
            return;
          }
          const message = formatUpdaterError(err);
          setSnapshot((prev) => ({
            ...prev,
            status: 'error',
            panelOpen: true,
            currentVersion: cfg.currentVersion,
            message,
          }));
        }
      })();

      inFlightCheckRef.current = task;
      try {
        await task;
      } finally {
        inFlightCheckRef.current = null;
      }
    },
    [disposePendingUpdate, isDesktop, loadConfigStatus, persistUpdate, setSnapshot],
  );

  const installUpdate = useCallback(async () => {
    const update = pendingUpdateRef.current;
    if (!update || busyInstallingRef.current) return;

    busyInstallingRef.current = true;
    let downloaded = 0;
    let contentLength = 0;

    setSnapshot((prev) => ({
      ...prev,
      status: 'downloading',
      panelOpen: true,
      downloadedBytes: 0,
      totalBytes: 0,
      progress: 0,
      message: __('Downloading signed update…'),
    }));

    try {
      await update.downloadAndInstall(
        (event) => {
          switch (event.event) {
            case 'Started': {
              contentLength = event.data.contentLength ?? 0;
              setSnapshot((prev) => ({
                ...prev,
                status: 'downloading',
                totalBytes: contentLength,
                downloadedBytes: 0,
                progress: 0,
                message: __('Downloading signed update…'),
              }));
              break;
            }
            case 'Progress': {
              downloaded += event.data.chunkLength;
              setSnapshot((prev) => ({
                ...prev,
                status: 'downloading',
                downloadedBytes: downloaded,
                totalBytes: contentLength,
                progress: computeDownloadProgress(downloaded, contentLength),
                message: __('Downloading signed update…'),
              }));
              break;
            }
            case 'Finished': {
              setSnapshot((prev) => ({
                ...prev,
                status: 'installing',
                progress: 1,
                message: __('Installing and restarting Velox Player…'),
              }));
              break;
            }
          }
        },
        { timeout: DOWNLOAD_TIMEOUT_MS },
      );

      pendingUpdateRef.current = null;
      onBeforeRelaunchRef.current?.();
      await relaunch();
    } catch (err) {
      await disposePendingUpdate();
      setSnapshot((prev) => ({
        ...prev,
        status: 'error',
        panelOpen: true,
        message: formatUpdaterError(err),
      }));
    } finally {
      busyInstallingRef.current = false;
    }
  }, [disposePendingUpdate, setSnapshot]);

  const dismissPanel = useCallback(() => {
    const pending = pendingUpdateRef.current;
    if (pending?.version) {
      persistUpdate({
        dismissedVersion: pending.version,
        dismissedAt: Date.now(),
      });
    }
    setSnapshot((prev) => ({ ...prev, panelOpen: false }));
  }, [persistUpdate, setSnapshot]);

  // Automatic check after startup idle grace + cooldown-gated window focus check + tray event listener
  useEffect(() => {
    if (!isDesktop) return;

    let disposed = false;
    let timerId: number | null = null;
    let unlistenTray: (() => void) | null = null;

    const scheduleAutoCheck = () => {
      timerId = window.setTimeout(() => {
        if (!disposed) {
          void checkForUpdates({ manual: false });
        }
      }, AUTO_CHECK_DELAY_MS);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !disposed) {
        void checkForUpdates({ manual: false });
      }
    };

    scheduleAutoCheck();
    document.addEventListener('visibilitychange', onVisibilityChange);

    void listen('velox://check-updates', () => {
      if (!disposed) {
        void checkForUpdates({ manual: true });
      }
    }).then((unlisten) => {
      if (disposed) {
        unlisten();
      } else {
        unlistenTray = unlisten;
      }
    });

    return () => {
      disposed = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unlistenTray?.();
      void disposePendingUpdate();
    };
  }, [checkForUpdates, disposePendingUpdate, isDesktop]);

  return {
    updaterSignal: snapshotSignal,
    checkForUpdates: useCallback(() => void checkForUpdates({ manual: true }), [checkForUpdates]),
    installUpdate: useCallback(() => void installUpdate(), [installUpdate]),
    dismissPanel,
  };
}
