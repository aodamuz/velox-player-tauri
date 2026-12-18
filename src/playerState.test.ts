import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createIdlePlaybackSnapshot,
  getNextPlaylistIndexOnEnd,
  resolveHistoryEntryPath,
  shouldAllowMpvFallbackOnError,
  shouldAttachHtmlAudioGraph,
  shouldShutdownMpv,
  shouldShowHistoryButton,
  shouldUseMpvForMedia,
  shouldUseTransparentWebview,
} from './playerState';
import { isSupportedMediaPath, naturalCompare } from './playlist';
import { formatDuration, mapKeyDown } from './shortcuts';
import { defaultState, loadPersistedState, savePersistedState } from './storage';

test('createIdlePlaybackSnapshot resets playback to clean non-paused idle state', () => {
  const snap = createIdlePlaybackSnapshot();
  assert.equal(snap.playlistLength, 0);
  assert.equal(snap.currentIndex, 0);
  assert.equal(snap.isPlaying, false);
  assert.equal(snap.currentTime, 0);
  assert.equal(snap.duration, 0);
  assert.equal(snap.drawerOpen, false);
  assert.equal(snap.fullscreen, false);
  assert.equal(snap.osdText, null);
  assert.equal(snap.osdVisible, false);
});

test('shouldUseTransparentWebview is only true when mpv mode has an active video', () => {
  assert.equal(shouldUseTransparentWebview(true, true), true);
  assert.equal(shouldUseTransparentWebview(true, false), false);
  assert.equal(shouldUseTransparentWebview(false, true), false);
  assert.equal(shouldUseTransparentWebview(false, false), false);
});

test('shouldUseMpvForMedia keeps ALL audio on HTML/JS and routes desktop video to libmpv', () => {
  assert.equal(shouldUseMpvForMedia(false, { isAudio: false, path: '/v/movie.mkv' }), false);
  assert.equal(shouldUseMpvForMedia(true, { isAudio: false, path: '/v/movie.mkv' }), true);
  assert.equal(shouldUseMpvForMedia(true, { isAudio: false, path: '/v/clip.mp4' }), true);
  assert.equal(shouldUseMpvForMedia(true, { isAudio: true, path: '/m/song.mp3' }), false);
  assert.equal(shouldUseMpvForMedia(true, { isAudio: true, path: '/m/track.FLAC' }), false);
  assert.equal(shouldUseMpvForMedia(true, { isAudio: true, path: '/m/voice.opus' }), false);
  assert.equal(shouldUseMpvForMedia(true, { isAudio: true, path: '/m/legacy.wma' }), false);
  assert.equal(shouldUseMpvForMedia(true, { isAudio: true, path: '/m/apple.alac' }), false);
  assert.equal(shouldUseMpvForMedia(true, { isAudio: true }), false);
  assert.equal(shouldUseMpvForMedia(true, null), false);
});

test('shouldAllowMpvFallbackOnError never enables libmpv fallback for audio', () => {
  const empty = new Set<string>();
  const seen = new Set<string>(['path::/v/clip.mp4']);
  assert.equal(shouldAllowMpvFallbackOnError(true, { id: 'path::/m/a.wma', isAudio: true, path: '/m/a.wma' }, empty), false);
  assert.equal(shouldAllowMpvFallbackOnError(true, { id: 'path::/m/a.alac', isAudio: true, path: '/m/a.alac' }, empty), false);
  assert.equal(shouldAllowMpvFallbackOnError(true, { id: 'path::/v/clip.mp4', isAudio: false, path: '/v/clip.mp4' }, empty), true);
  assert.equal(shouldAllowMpvFallbackOnError(true, { id: 'path::/v/clip.mp4', isAudio: false, path: '/v/clip.mp4' }, seen), false);
  assert.equal(shouldAllowMpvFallbackOnError(false, { id: 'path::/v/clip.mp4', isAudio: false, path: '/v/clip.mp4' }, empty), false);
  assert.equal(shouldAllowMpvFallbackOnError(true, { id: 'blob::v', isAudio: false }, empty), false);
});

test('shouldShutdownMpv only triggers when an active libmpv session is left for HTML/idle', () => {
  assert.equal(shouldShutdownMpv(false, false), false);
  assert.equal(shouldShutdownMpv(false, true), false);
  assert.equal(shouldShutdownMpv(true, true), false);
  assert.equal(shouldShutdownMpv(true, false), true);
});

test('shouldAttachHtmlAudioGraph attaches for audio or HTML video with leveler enabled', () => {
  assert.equal(shouldAttachHtmlAudioGraph(null, false), false);
  assert.equal(shouldAttachHtmlAudioGraph(null, true), false);
  assert.equal(shouldAttachHtmlAudioGraph({ isAudio: true }, false), true);
  assert.equal(shouldAttachHtmlAudioGraph({ isAudio: true }, true), true);
  assert.equal(shouldAttachHtmlAudioGraph({ isAudio: false }, false), false);
  assert.equal(shouldAttachHtmlAudioGraph({ isAudio: false }, true), true);
});

test('resolveHistoryEntryPath extracts native path entries and ignores web blob entries', () => {
  assert.equal(resolveHistoryEntryPath('path::C:\\Videos\\clip.mp4'), 'C:\\Videos\\clip.mp4');
  assert.equal(resolveHistoryEntryPath('path::'), null);
  assert.equal(resolveHistoryEntryPath('clip.mp4::1024::1700000'), null);
});

test('getNextPlaylistIndexOnEnd advances sequentially unless looping or single item', () => {
  assert.equal(getNextPlaylistIndexOnEnd(0, 3, false), 1);
  assert.equal(getNextPlaylistIndexOnEnd(2, 3, false), 0);
  assert.equal(getNextPlaylistIndexOnEnd(0, 3, true), null);
  assert.equal(getNextPlaylistIndexOnEnd(0, 1, false), null);
  assert.equal(getNextPlaylistIndexOnEnd(0, 0, false), null);
});

test('playlist naturalCompare orders numbered episodes naturally', () => {
  const files = ['Ep 10.mkv', 'Ep 2.mkv', 'Ep 1.mkv'];
  files.sort(naturalCompare);
  assert.deepEqual(files, ['Ep 1.mkv', 'Ep 2.mkv', 'Ep 10.mkv']);
  assert.equal(isSupportedMediaPath('C:\\Movies\\sample.mkv'), true);
  assert.equal(isSupportedMediaPath('C:\\Movies\\readme.txt'), false);
});

test('shortcuts formatting and mapping work as expected', () => {
  assert.equal(formatDuration(3665), '1:01:05');
  assert.equal(formatDuration(65), '01:05');
  const action = mapKeyDown({
    key: ' ',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    target: null,
  } as unknown as KeyboardEvent);
  assert.deepEqual(action, { type: 'TogglePlayPause' });
});

test('web mode clears history across reloads while preserving audio preferences', () => {
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  try {
    const sampleEntry = {
      id: 'song.mp3::123::456',
      title: 'song.mp3',
      subtitle: 'Archivo local',
      lastPlayedSecs: 100,
      isAudio: true,
    };

    // Simulate legacy or desktop saved state with history
    savePersistedState(
      { volume: 0.6, muted: true, compressorEnabled: false, history: [sampleEntry] },
      true,
    );
    assert.equal(loadPersistedState(true).history.length, 1);

    // Web load clears history immediately and preserves prefs
    const webLoaded = loadPersistedState(false);
    assert.deepEqual(webLoaded.history, []);
    assert.equal(webLoaded.volume, 0.6);
    assert.equal(webLoaded.muted, true);
    assert.equal(webLoaded.compressorEnabled, false);

    // Web save never persists history
    savePersistedState(
      { volume: 0.7, muted: false, compressorEnabled: true, history: [sampleEntry] },
      false,
    );
    assert.deepEqual(loadPersistedState(true).history, []);

    // Default state leaves leveler/compressor inactive
    assert.equal(defaultState().compressorEnabled, false);

    // Legacy state without audioDefaultVersion resets compressorEnabled to false while keeping other prefs
    store.set(
      'velox_player_state_v1',
      JSON.stringify({ volume: 0.5, muted: true, compressorEnabled: true, history: [sampleEntry] }),
    );
    const migrated = loadPersistedState(true);
    assert.equal(migrated.compressorEnabled, false);
    assert.equal(migrated.volume, 0.5);
    assert.equal(migrated.muted, true);
    assert.equal(migrated.history.length, 1);
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage: Storage }).localStorage = prevStorage;
    }
  }
});

test('shouldShowHistoryButton enables button on touch, non-hover, or narrow mobile screens', () => {
  assert.equal(
    shouldShowHistoryButton({
      hasFineHoverPointer: true,
      isNarrowViewport: false,
      lastPointerType: null,
    }),
    false,
  );
  assert.equal(
    shouldShowHistoryButton({
      hasFineHoverPointer: true,
      isNarrowViewport: false,
      lastPointerType: 'mouse',
    }),
    false,
  );
  assert.equal(
    shouldShowHistoryButton({
      hasFineHoverPointer: false,
      isNarrowViewport: false,
      lastPointerType: null,
    }),
    true,
  );
  assert.equal(
    shouldShowHistoryButton({
      hasFineHoverPointer: true,
      isNarrowViewport: true,
      lastPointerType: 'mouse',
    }),
    true,
  );
  assert.equal(
    shouldShowHistoryButton({
      hasFineHoverPointer: true,
      isNarrowViewport: false,
      lastPointerType: 'touch',
    }),
    true,
  );
  assert.equal(
    shouldShowHistoryButton({
      hasFineHoverPointer: true,
      isNarrowViewport: false,
      lastPointerType: 'pen',
    }),
    true,
  );
});

