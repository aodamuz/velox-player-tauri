import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearResumePosition,
  createIdlePlaybackSnapshot,
  cycleRepeatMode,
  dedupeById,
  formatErrorDetail,
  formatMediaPlaybackError,
  getNextPlaylistIndexOnEnd,
  isAbortError,
  isFatalMpvInitError,
  isVideoEngineIndeterminate,
  isVideoEngineInstallBusy,
  MAX_RESUME_ENTRIES,
  mergePlaylistItems,
  pickRandomOtherIndex,
  removePlaylistItemAt,
  removeResumePositionsForIds,
  resolveHistoryEntryPath,
  resolveNextAction,
  resolveNextIndexOnTrackEnd,
  resolvePlaybackBackend,
  resolvePrevAction,
  resolveResumePosition,
  resolveShuffledTrackStep,
  shouldAllowMpvFallbackOnError,
  shouldAttachHtmlAudioGraph,
  shouldBlockHtmlVideoOnDesktop,
  shouldMergeOsOpenBurst,
  shouldNativeLoopTrack,
  shouldRevealMpvSurface,
  shouldSaveResumePosition,
  shouldShowHistoryButton,
  shouldShowVideoEnginePrompt,
  shouldShutdownMpv,
  shouldUseMpvForMedia,
  shouldUseTransparentWebview,
  updateResumePositions,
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

test('shouldUseTransparentWebview is only true when mpv mode has an active video and ready surface', () => {
  assert.equal(shouldUseTransparentWebview(true, true), true);
  assert.equal(shouldUseTransparentWebview(true, true, true), true);
  assert.equal(shouldUseTransparentWebview(true, true, false), false);
  assert.equal(shouldUseTransparentWebview(true, false, true), false);
  assert.equal(shouldUseTransparentWebview(false, true, true), false);
  assert.equal(shouldUseTransparentWebview(false, false, false), false);

  assert.equal(shouldRevealMpvSurface(true, true, true), true);
  assert.equal(shouldRevealMpvSurface(true, true, false), false);
  assert.equal(shouldRevealMpvSurface(true, false, true), false);
  assert.equal(shouldRevealMpvSurface(false, true, true), false);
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
  assert.equal(shouldAllowMpvFallbackOnError(true, { id: 'path::/v/clip.mp4', isAudio: false, path: '/v/clip.mp4' }, empty, seen), false);
  assert.equal(shouldUseMpvForMedia(true, { id: 'path::/v/clip.mp4', isAudio: false, path: '/v/clip.mp4' }, seen), false);
});

test('isFatalMpvInitError detects initialization and unsupported handle errors', () => {
  assert.equal(isFatalMpvInitError('Failed to initialize libmpv: OptionNotFound'), true);
  assert.equal(isFatalMpvInitError(new Error('Unsupported native window handle for libmpv embedding')), true);
  assert.equal(isFatalMpvInitError('loading failed'), false);
  assert.equal(isFatalMpvInitError(null), false);
});

test('formatMediaPlaybackError returns clear localized messages by MediaError code', () => {
  assert.equal(formatMediaPlaybackError(4, true), 'Audio format not supported by the web engine');
  assert.equal(formatMediaPlaybackError(4, false), 'Unsupported video format or codec');
  assert.equal(formatMediaPlaybackError(3, false), 'Error decoding video');
  assert.equal(formatMediaPlaybackError(2, false), 'Network error while loading video');
  assert.equal(formatMediaPlaybackError(undefined, false), 'Playback error');
});

test('formatErrorDetail extracts readable details without [object Object]', () => {
  assert.equal(formatErrorDetail(new Error('OpenGL init failed')), 'OpenGL init failed');
  assert.equal(formatErrorDetail('  MPV_ERROR_LOADING_FAILED  '), 'MPV_ERROR_LOADING_FAILED');
  assert.equal(formatErrorDetail({ message: 'Permission denied' }), 'Permission denied');
  assert.equal(formatErrorDetail({ code: 4 }), '{"code":4}');
  assert.equal(formatErrorDetail(null), 'Unknown error');
  assert.equal(formatErrorDetail({}), 'Unknown error');
});

test('isAbortError detects DOMException/Error AbortError only', () => {
  const abortErr = new Error('The play() request was interrupted');
  abortErr.name = 'AbortError';
  assert.equal(isAbortError(abortErr), true);
  assert.equal(isAbortError({ name: 'AbortError' }), true);
  assert.equal(isAbortError(new Error('NotSupportedError')), false);
  assert.equal(isAbortError('AbortError'), false);
  assert.equal(isAbortError(null), false);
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
  assert.equal(isSupportedMediaPath('C:\\Movies\\stream.ts'), true);
  assert.equal(isSupportedMediaPath('C:\\Movies\\legacy.flv'), true);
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
      subtitle: 'Local file',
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

test('resolvePlaybackBackend strictly separates audio, desktop native 4K60 video, and web video', () => {
  // Idle
  assert.equal(resolvePlaybackBackend(true, true, null), 'idle');
  assert.equal(resolvePlaybackBackend(false, false, null), 'idle');

  // Audio always uses HTML5 / Web Audio on desktop and web
  assert.equal(resolvePlaybackBackend(true, true, { isAudio: true, path: 'C:\\song.mp3' }), 'audio-html');
  assert.equal(resolvePlaybackBackend(true, false, { isAudio: true, path: 'C:\\song.flac' }), 'audio-html');
  assert.equal(resolvePlaybackBackend(false, false, { isAudio: true }), 'audio-html');

  // Desktop video NEVER falls back to HTML
  assert.equal(resolvePlaybackBackend(true, true, { isAudio: false, path: 'C:\\4k60.mkv' }), 'video-mpv');
  assert.equal(resolvePlaybackBackend(true, false, { isAudio: false, path: 'C:\\4k60.mkv' }), 'video-needs-mpv');
  assert.equal(resolvePlaybackBackend(true, true, { isAudio: false }), 'video-needs-mpv');
  assert.equal(shouldBlockHtmlVideoOnDesktop(true, false, { isAudio: false, path: 'C:\\4k60.mp4' }), true);
  assert.equal(shouldBlockHtmlVideoOnDesktop(true, true, { isAudio: false, path: 'C:\\4k60.mp4' }), false);
  assert.equal(shouldBlockHtmlVideoOnDesktop(true, false, { isAudio: true, path: 'C:\\song.mp3' }), false);

  // Web browser video stays on HTML5
  assert.equal(resolvePlaybackBackend(false, false, { isAudio: false }), 'video-html-web');
  assert.equal(shouldBlockHtmlVideoOnDesktop(false, false, { isAudio: false }), false);
});

test('video engine install prompt stays visible through extraction, verifying, and initializing', () => {
  assert.equal(isVideoEngineInstallBusy('idle'), false);
  assert.equal(isVideoEngineInstallBusy('checking'), true);
  assert.equal(isVideoEngineInstallBusy('downloading'), true);
  assert.equal(isVideoEngineInstallBusy('extracting'), true);
  assert.equal(isVideoEngineInstallBusy('verifying'), true);
  assert.equal(isVideoEngineInstallBusy('initializing'), true);
  assert.equal(isVideoEngineInstallBusy('done'), false);
  assert.equal(isVideoEngineInstallBusy('cancelled'), false);
  assert.equal(isVideoEngineInstallBusy('error'), false);

  assert.equal(isVideoEngineIndeterminate('downloading'), false);
  assert.equal(isVideoEngineIndeterminate('checking'), true);
  assert.equal(isVideoEngineIndeterminate('extracting'), true);
  assert.equal(isVideoEngineIndeterminate('verifying'), true);
  assert.equal(isVideoEngineIndeterminate('initializing'), true);

  assert.equal(shouldShowVideoEnginePrompt(true, false, false), true);
  assert.equal(shouldShowVideoEnginePrompt(true, false, true), true);
  assert.equal(shouldShowVideoEnginePrompt(false, true, true), true);
  assert.equal(shouldShowVideoEnginePrompt(false, true, false), false);
  assert.equal(shouldShowVideoEnginePrompt(false, false, true), false);
});

test('resolvePrevAction restarts single file and wraps cleanly for multi-file playlists', () => {
  assert.deepEqual(resolvePrevAction(0, 0, false), { kind: 'none' });
  assert.deepEqual(resolvePrevAction(0, 0, true), { kind: 'none' });
  assert.deepEqual(resolvePrevAction(0, 1, false), { kind: 'none' });
  assert.deepEqual(resolvePrevAction(0, 1, true), { kind: 'restart' });
  assert.deepEqual(resolvePrevAction(0, 3, true), { kind: 'track', index: 2 });
  assert.deepEqual(resolvePrevAction(1, 3, true), { kind: 'track', index: 0 });
  assert.deepEqual(resolvePrevAction(2, 3, true), { kind: 'track', index: 1 });
  assert.deepEqual(resolvePrevAction(99, 3, true), { kind: 'track', index: 2 });
});

test('resolveNextAction reports single file and wraps cleanly for multi-file playlists', () => {
  assert.deepEqual(resolveNextAction(0, 0, false), { kind: 'none' });
  assert.deepEqual(resolveNextAction(0, 1, false), { kind: 'none' });
  assert.deepEqual(resolveNextAction(0, 1, true), { kind: 'single' });
  assert.deepEqual(resolveNextAction(0, 3, true), { kind: 'track', index: 1 });
  assert.deepEqual(resolveNextAction(1, 3, true), { kind: 'track', index: 2 });
  assert.deepEqual(resolveNextAction(2, 3, true), { kind: 'track', index: 0 });
  assert.deepEqual(resolveNextAction(-1, 3, true), { kind: 'track', index: 1 });
});

test('shouldMergeOsOpenBurst merges rapid multi-instance opens and separates later opens', () => {
  assert.equal(shouldMergeOsOpenBurst(0, 500), false);
  assert.equal(shouldMergeOsOpenBurst(1000, 1200, 1500), true);
  assert.equal(shouldMergeOsOpenBurst(1000, 2500, 1500), true);
  assert.equal(shouldMergeOsOpenBurst(1000, 2501, 1500), false);
  assert.equal(shouldMergeOsOpenBurst(2000, 1500, 1500), false);
});

test('dedupeById and mergePlaylistItems preserve unique natural order and active track index', () => {
  const deduped = dedupeById([
    { id: 'a', title: 'Track 1.mp3' },
    { id: 'b', title: 'Track 2.mp3' },
    { id: 'a', title: 'Track 1.mp3' },
  ]);
  assert.deepEqual(
    deduped.map((d) => d.id),
    ['a', 'b'],
  );

  const merged = mergePlaylistItems(
    [{ id: 'p2', title: 'Track 2.mp3' }],
    [
      { id: 'p10', title: 'Track 10.mp3' },
      { id: 'p1', title: 'Track 1.mp3' },
      { id: 'p2', title: 'Track 2.mp3' },
    ],
    'p2',
    naturalCompare,
  );
  assert.deepEqual(
    merged.items.map((it) => it.title),
    ['Track 1.mp3', 'Track 2.mp3', 'Track 10.mp3'],
  );
  assert.equal(merged.currentIndex, 1);
  assert.equal(merged.addedCount, 2);
});

test('cycleRepeatMode and shouldNativeLoopTrack handle off, all, and one modes', () => {
  assert.equal(cycleRepeatMode('off'), 'all');
  assert.equal(cycleRepeatMode('all'), 'one');
  assert.equal(cycleRepeatMode('one'), 'off');

  assert.equal(shouldNativeLoopTrack('off', 1), false);
  assert.equal(shouldNativeLoopTrack('off', 3), false);
  assert.equal(shouldNativeLoopTrack('all', 1), true);
  assert.equal(shouldNativeLoopTrack('all', 3), false);
  assert.equal(shouldNativeLoopTrack('one', 1), true);
  assert.equal(shouldNativeLoopTrack('one', 3), true);
});

test('pickRandomOtherIndex never picks the active index when multiple items exist', () => {
  assert.equal(pickRandomOtherIndex(0, 1, () => 0.5), 0);
  assert.equal(pickRandomOtherIndex(0, 3, () => 0.0), 1);
  assert.equal(pickRandomOtherIndex(0, 3, () => 0.99), 2);
  assert.equal(pickRandomOtherIndex(1, 3, () => 0.0), 0);
  assert.equal(pickRandomOtherIndex(1, 3, () => 0.6), 2);
  assert.equal(pickRandomOtherIndex(2, 3, () => 0.99), 1);
  assert.equal(pickRandomOtherIndex(99, 3, () => 0.0), 1);
});

test('resolveNextIndexOnTrackEnd respects repeat mode and shuffle', () => {
  assert.equal(resolveNextIndexOnTrackEnd(0, 0, 'all', false), null);
  assert.equal(resolveNextIndexOnTrackEnd(0, 1, 'all', false), null);
  assert.equal(resolveNextIndexOnTrackEnd(0, 3, 'one', false), null);
  assert.equal(resolveNextIndexOnTrackEnd(0, 3, 'one', true), null);

  assert.equal(resolveNextIndexOnTrackEnd(0, 3, 'off', false), 1);
  assert.equal(resolveNextIndexOnTrackEnd(2, 3, 'off', false), null);
  assert.equal(resolveNextIndexOnTrackEnd(2, 3, 'all', false), 0);

  assert.equal(resolveNextIndexOnTrackEnd(2, 3, 'off', true, () => 0.0), 0);
  assert.equal(resolveNextIndexOnTrackEnd(0, 3, 'all', true, () => 0.99), 2);
});

test('resolveShuffledTrackStep handles sequential and shuffled stepping', () => {
  assert.equal(resolveShuffledTrackStep(0, 1, false, 'next'), null);
  assert.equal(resolveShuffledTrackStep(0, 1, true, 'prev'), null);
  assert.equal(resolveShuffledTrackStep(2, 3, false, 'next'), 0);
  assert.equal(resolveShuffledTrackStep(0, 3, false, 'prev'), 2);
  assert.equal(resolveShuffledTrackStep(1, 3, true, 'next', () => 0.0), 0);
  assert.equal(resolveShuffledTrackStep(1, 3, true, 'prev', () => 0.99), 2);
});

test('removePlaylistItemAt adjusts active index and flags removed active track', () => {
  const list = ['a', 'b', 'c'];

  assert.deepEqual(removePlaylistItemAt(list, 1, -1), {
    items: ['a', 'b', 'c'],
    currentIndex: 1,
    removedActive: false,
  });
  assert.deepEqual(removePlaylistItemAt(list, 1, 5), {
    items: ['a', 'b', 'c'],
    currentIndex: 1,
    removedActive: false,
  });
  assert.deepEqual(removePlaylistItemAt(list, 2, 0), {
    items: ['b', 'c'],
    currentIndex: 1,
    removedActive: false,
  });
  assert.deepEqual(removePlaylistItemAt(list, 0, 2), {
    items: ['a', 'b'],
    currentIndex: 0,
    removedActive: false,
  });
  assert.deepEqual(removePlaylistItemAt(list, 1, 1), {
    items: ['a', 'c'],
    currentIndex: 1,
    removedActive: true,
  });
  assert.deepEqual(removePlaylistItemAt(list, 2, 2), {
    items: ['a', 'b'],
    currentIndex: 1,
    removedActive: true,
  });
  assert.deepEqual(removePlaylistItemAt(['only'], 0, 0), {
    items: [],
    currentIndex: 0,
    removedActive: true,
  });
});

test('resume position helpers enforce thresholds, clearing, and entry bounds', () => {
  assert.equal(shouldSaveResumePosition(4, 120), false);
  assert.equal(shouldSaveResumePosition(10, 20), false);
  assert.equal(shouldSaveResumePosition(115, 120), false);
  assert.equal(shouldSaveResumePosition(960, 1000), false);
  assert.equal(shouldSaveResumePosition(Number.NaN, 120), false);
  assert.equal(shouldSaveResumePosition(45.8, 120), true);

  assert.equal(resolveResumePosition(undefined, 120), null);
  assert.equal(resolveResumePosition(3, 120), null);
  assert.equal(resolveResumePosition(45.9, 120), 45);
  assert.equal(resolveResumePosition(115, 120), null);

  let map: Record<string, number> = {};
  map = updateResumePositions(map, 'a', 45.7, 120);
  assert.deepEqual(map, { a: 45 });
  // Same rounded second keeps reference unchanged
  assert.equal(updateResumePositions(map, 'a', 45.2, 120), map);
  // Playing past threshold removes saved entry
  assert.deepEqual(updateResumePositions(map, 'a', 115, 120), {});
  assert.deepEqual(clearResumePosition({ a: 45, b: 30 }, 'a'), { b: 30 });

  let bounded: Record<string, number> = {};
  for (let i = 0; i < MAX_RESUME_ENTRIES + 5; i++) {
    bounded = updateResumePositions(bounded, `t${i}`, 60, 300);
  }
  assert.equal(Object.keys(bounded).length, MAX_RESUME_ENTRIES);
  assert.equal('t0' in bounded, false);
  assert.equal(`t${MAX_RESUME_ENTRIES + 4}` in bounded, true);
});

test('resumePositions persist on desktop and are cleared/skipped on web', () => {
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
    savePersistedState(
      {
        volume: 0.8,
        muted: false,
        compressorEnabled: false,
        history: [],
        resumePositions: { 'path::/v/movie.mkv': 142.8, bad: -5, zero: 0 },
      },
      true,
    );
    const desktopLoaded = loadPersistedState(true);
    assert.deepEqual(desktopLoaded.resumePositions, { 'path::/v/movie.mkv': 142.8 });

    const webLoaded = loadPersistedState(false);
    assert.deepEqual(webLoaded.resumePositions, {});

    savePersistedState(
      {
        volume: 0.8,
        muted: false,
        compressorEnabled: false,
        history: [],
        resumePositions: { 'path::/v/movie.mkv': 200 },
      },
      false,
    );
    assert.deepEqual(loadPersistedState(true).resumePositions, {});
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage: Storage }).localStorage = prevStorage;
    }
  }
});

test('removeResumePositionsForIds removes only matching entries and keeps reference when unchanged', () => {
  const initial = { 'path::/a.mp4': 12, 'path::/b.mp4': 44, 'path::/c.mp4': 90 };
  assert.equal(removeResumePositionsForIds(initial, []), initial);
  assert.equal(removeResumePositionsForIds(initial, ['path::/missing.mp4']), initial);

  const next = removeResumePositionsForIds(initial, ['path::/a.mp4', 'path::/c.mp4', 'path::/missing.mp4']);
  assert.deepEqual(next, { 'path::/b.mp4': 44 });
  assert.deepEqual(initial, { 'path::/a.mp4': 12, 'path::/b.mp4': 44, 'path::/c.mp4': 90 });
});

test('desktop loadPersistedState prunes legacy non-path and corrupt entries and rewrites localStorage', () => {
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
    const validDesktopEntry = {
      id: 'path::C:\\Videos\\valid.mp4',
      title: 'valid.mp4',
      subtitle: 'Videos',
      lastPlayedSecs: 1700000000,
      isAudio: false,
    };
    const legacyWebEntry = {
      id: 'mojado.mp4::1024::1700000000',
      title: 'mojado.mp4',
      subtitle: 'Local file',
      lastPlayedSecs: 1700000000,
      isAudio: false,
    };
    const missingBoolEntry = {
      id: 'path::C:\\Videos\\bad.mp4',
      title: 'bad.mp4',
      subtitle: 'Videos',
      lastPlayedSecs: 1700000000,
    };
    const badTimestampEntry = {
      id: 'path::C:\\Videos\\bad2.mp4',
      title: 'bad2.mp4',
      subtitle: 'Videos',
      lastPlayedSecs: -10,
      isAudio: false,
    };
    const emptyPathEntry = {
      id: 'path::   ',
      title: 'empty.mp4',
      subtitle: 'Videos',
      lastPlayedSecs: 100,
      isAudio: false,
    };

    store.set(
      'velox_player_state_v1',
      JSON.stringify({
        volume: 0.75,
        muted: false,
        compressorEnabled: false,
        keepAwake: true,
        locale: 'es',
        audioDefaultVersion: 2,
        history: [
          legacyWebEntry,
          validDesktopEntry,
          missingBoolEntry,
          badTimestampEntry,
          emptyPathEntry,
        ],
        resumePositions: {
          'path::C:\\Videos\\valid.mp4': 35,
          'mojado.mp4::1024::1700000000': 19,
        },
      }),
    );

    const loaded = loadPersistedState(true, true);
    assert.deepEqual(loaded.history, [validDesktopEntry]);
    assert.deepEqual(loaded.resumePositions, { 'path::C:\\Videos\\valid.mp4': 35 });

    // Confirm localStorage itself was rewritten cleanly so stale items do not return
    const persisted = JSON.parse(store.get('velox_player_state_v1') ?? '{}') as {
      history: unknown[];
      resumePositions: Record<string, number>;
    };
    assert.deepEqual(persisted.history, [validDesktopEntry]);
    assert.deepEqual(persisted.resumePositions, { 'path::C:\\Videos\\valid.mp4': 35 });
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage: Storage }).localStorage = prevStorage;
    }
  }
});
