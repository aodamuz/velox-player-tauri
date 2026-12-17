import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createIdlePlaybackSnapshot,
  getNextPlaylistIndexOnEnd,
  resolveHistoryEntryPath,
  shouldUseTransparentWebview,
} from './playerState';
import { isSupportedMediaPath, naturalCompare } from './playlist';
import { formatDuration, mapKeyDown } from './shortcuts';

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
