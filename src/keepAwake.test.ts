import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWakeLockController,
  getKeepAwakeStatus,
  isWakeLockSupported,
  resolveKeepAwakeMode,
  shouldHoldNativeKeepAwake,
  shouldHoldWebWakeLock,
  type WakeLockApiLike,
  type WakeLockSentinelLike,
} from './keepAwake';
import { defaultState, loadPersistedState, savePersistedState } from './storage';

interface MockSentinel extends WakeLockSentinelLike {
  releaseCalls: number;
  emitExternalRelease(): void;
}

function createMockSentinel(): MockSentinel {
  const listeners = new Set<() => void>();
  let released = false;
  const sentinel: MockSentinel = {
    get released() {
      return released;
    },
    releaseCalls: 0,
    async release() {
      sentinel.releaseCalls += 1;
      released = true;
    },
    addEventListener(type, listener) {
      if (type === 'release') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'release') listeners.delete(listener);
    },
    emitExternalRelease() {
      released = true;
      for (const listener of Array.from(listeners)) {
        listener();
      }
    },
  };
  return sentinel;
}

test('resolveKeepAwakeMode and native/web predicates follow playback and visibility state', () => {
  assert.equal(resolveKeepAwakeMode(true, true, true), 'system-and-display');
  assert.equal(resolveKeepAwakeMode(true, true, false), 'off');
  assert.equal(resolveKeepAwakeMode(true, false, true), 'off');
  assert.equal(resolveKeepAwakeMode(false, true, true), 'off');

  assert.equal(shouldHoldNativeKeepAwake(true, true, true), true);
  assert.equal(shouldHoldNativeKeepAwake(true, true, false), false);
  assert.equal(shouldHoldNativeKeepAwake(false, true, true), false);

  assert.equal(
    shouldHoldWebWakeLock({ enabled: true, hasSource: true, isPlaying: true, isDocumentVisible: true }),
    true,
  );
  assert.equal(
    shouldHoldWebWakeLock({ enabled: true, hasSource: true, isPlaying: true, isDocumentVisible: false }),
    false,
  );
  assert.equal(
    shouldHoldWebWakeLock({ enabled: false, hasSource: true, isPlaying: true, isDocumentVisible: true }),
    false,
  );

  assert.equal(getKeepAwakeStatus(false, true, true), 'off');
  assert.equal(getKeepAwakeStatus(true, false, false), 'armed');
  assert.equal(getKeepAwakeStatus(true, true, false), 'armed');
  assert.equal(getKeepAwakeStatus(true, true, true), 'active');
});

test('isWakeLockSupported safely detects Screen Wake Lock availability', () => {
  assert.equal(isWakeLockSupported(undefined), false);
  assert.equal(isWakeLockSupported({}), false);
  assert.equal(isWakeLockSupported({ wakeLock: {} }), false);
  assert.equal(
    isWakeLockSupported({ wakeLock: { request: async () => createMockSentinel() } }),
    true,
  );
});

test('createWakeLockController acquires on play, avoids duplicates, and releases on pause', async () => {
  const sentinels: MockSentinel[] = [];
  const activeChanges: boolean[] = [];
  let requestCount = 0;

  const api: WakeLockApiLike = {
    async request(type) {
      assert.equal(type, 'screen');
      requestCount += 1;
      const s = createMockSentinel();
      sentinels.push(s);
      return s;
    },
  };

  const controller = createWakeLockController(api, (active) => activeChanges.push(active));

  await controller.setDesired(true);
  assert.equal(requestCount, 1);
  assert.equal(controller.isActive(), true);

  // Calling setDesired(true) again while active must not request a second sentinel.
  await controller.setDesired(true);
  assert.equal(requestCount, 1);

  await controller.setDesired(false);
  assert.equal(controller.isActive(), false);
  assert.equal(sentinels[0].releaseCalls, 1);
  assert.deepEqual(activeChanges, [true, false]);
});

test('createWakeLockController releases late-resolving sentinel if paused mid-request', async () => {
  let resolveRequest!: (s: WakeLockSentinelLike) => void;
  const lateSentinel = createMockSentinel();
  const api: WakeLockApiLike = {
    request() {
      return new Promise<WakeLockSentinelLike>((resolve) => {
        resolveRequest = resolve;
      });
    },
  };

  const controller = createWakeLockController(api);
  const pendingAcquire = controller.setDesired(true);
  await controller.setDesired(false);

  resolveRequest(lateSentinel);
  await pendingAcquire;

  assert.equal(lateSentinel.releaseCalls, 1);
  assert.equal(controller.isActive(), false);
});

test('createWakeLockController handles external release and re-acquires cleanly', async () => {
  const sentinels: MockSentinel[] = [];
  const api: WakeLockApiLike = {
    async request() {
      const s = createMockSentinel();
      sentinels.push(s);
      return s;
    },
  };

  const controller = createWakeLockController(api);
  await controller.setDesired(true);
  assert.equal(controller.isActive(), true);

  sentinels[0].emitExternalRelease();
  assert.equal(controller.isActive(), false);

  await controller.setDesired(true);
  assert.equal(sentinels.length, 2);
  assert.equal(controller.isActive(), true);

  await controller.dispose();
  assert.equal(sentinels[1].releaseCalls, 1);
  assert.equal(controller.isActive(), false);
});

test('createWakeLockController gracefully tolerates rejected wake lock requests', async () => {
  const api: WakeLockApiLike = {
    async request() {
      throw new Error('NotAllowedError');
    },
  };

  const controller = createWakeLockController(api);
  await controller.setDesired(true);
  assert.equal(controller.isActive(), false);
});

test('storage defaults keepAwake to true and persists user toggle', () => {
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };

  try {
    assert.equal(defaultState().keepAwake, true);

    store.set(
      'velox_player_state_v1',
      JSON.stringify({ volume: 0.8, muted: false, compressorEnabled: false, history: [] }),
    );
    assert.equal(loadPersistedState(false).keepAwake, true);

    savePersistedState(
      { volume: 0.8, muted: false, compressorEnabled: false, keepAwake: false, history: [] },
      false,
    );
    assert.equal(loadPersistedState(false).keepAwake, false);

    savePersistedState(
      { volume: 0.8, muted: false, compressorEnabled: false, keepAwake: true, history: [] },
      false,
    );
    assert.equal(loadPersistedState(false).keepAwake, true);
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage: Storage }).localStorage = prevStorage;
    }
  }
});
