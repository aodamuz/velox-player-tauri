import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFfmpegArgs,
  buildFfmpegCodecArgs,
  buildOutputFilename,
  clampContextMenuPosition,
  getAvailableFormatsForItems,
  getContextMenuLabels,
  groupConversionFormats,
  resolveContextTarget,
} from './converter';

const videoItem = { id: 'path::C:/vid.mkv', title: 'vid.mkv', isAudio: false };
const audioItem = { id: 'path::C:/song.wav', title: 'song.wav', isAudio: true };
const audioItem2 = { id: 'path::C:/voice.ogg', title: 'voice.ogg', isAudio: true };

test('getAvailableFormatsForItems restricts audio-only items to audio formats', () => {
  const audioOnly = getAvailableFormatsForItems([audioItem, audioItem2]);
  assert.ok(audioOnly.length > 0);
  assert.equal(audioOnly.every((f) => f.kind === 'audio'), true);
  assert.equal(audioOnly.some((f) => f.id === 'mp3'), true);
  assert.equal(audioOnly.some((f) => f.id === 'mp4'), false);

  const withVideo = getAvailableFormatsForItems([audioItem, videoItem]);
  assert.equal(withVideo.some((f) => f.id === 'mp4'), true);
  assert.equal(withVideo.some((f) => f.id === 'mkv'), true);
  assert.equal(withVideo.some((f) => f.id === 'mp3'), true);

  assert.deepEqual(getAvailableFormatsForItems([]), []);
});

test('groupConversionFormats separates non-empty audio and video groups', () => {
  const audioGroups = groupConversionFormats(getAvailableFormatsForItems([audioItem]));
  assert.equal(audioGroups.length, 1);
  assert.equal(audioGroups[0].kind, 'audio');
  assert.equal(audioGroups[0].title, 'Audio');

  const mixedGroups = groupConversionFormats(getAvailableFormatsForItems([videoItem]));
  assert.equal(mixedGroups.length, 2);
  assert.deepEqual(
    mixedGroups.map((g) => g.title),
    ['Audio', 'Video'],
  );

  assert.deepEqual(groupConversionFormats([]), []);
});

test('getContextMenuLabels formats header and convert trigger labels per target mode', () => {
  assert.deepEqual(getContextMenuLabels({ mode: 'current', items: [videoItem] }), {
    headerLabel: 'vid.mkv',
    convertLabel: 'Convertir actual a',
  });
  assert.deepEqual(getContextMenuLabels({ mode: 'history-item', items: [audioItem] }), {
    headerLabel: 'song.wav',
    convertLabel: 'Convertir a',
  });
  assert.deepEqual(
    getContextMenuLabels({ mode: 'selected-history', items: [audioItem, audioItem2] }),
    {
      headerLabel: '2 seleccionados',
      convertLabel: 'Convertir seleccionados (2)',
    },
  );
  assert.deepEqual(getContextMenuLabels({ mode: 'all-history', items: [videoItem] }), {
    headerLabel: 'Historial completo (1)',
    convertLabel: 'Convertir historial (1)',
  });
  assert.deepEqual(getContextMenuLabels({ mode: 'all-history', items: [] }), {
    headerLabel: 'Historial vacío',
    convertLabel: 'Convertir historial',
  });
});

test('resolveContextTarget targets clicked history item over everything else', () => {
  const res = resolveContextTarget({
    zone: 'history-item',
    clickedHistoryId: audioItem.id,
    currentItem: videoItem,
    history: [videoItem, audioItem, audioItem2],
    selectedHistoryIds: [audioItem2.id],
  });
  assert.equal(res.mode, 'history-item');
  assert.deepEqual(res.items, [audioItem]);
});

test('resolveContextTarget targets current playing file when right-clicking player', () => {
  const res = resolveContextTarget({
    zone: 'player',
    currentItem: videoItem,
    history: [videoItem, audioItem],
    selectedHistoryIds: [audioItem.id],
  });
  assert.equal(res.mode, 'current');
  assert.deepEqual(res.items, [videoItem]);
});

test('resolveContextTarget falls back to selected history items or all history when outside files', () => {
  const withSelection = resolveContextTarget({
    zone: 'history-empty',
    currentItem: videoItem,
    history: [videoItem, audioItem, audioItem2],
    selectedHistoryIds: [audioItem.id, audioItem2.id],
  });
  assert.equal(withSelection.mode, 'selected-history');
  assert.deepEqual(withSelection.items, [audioItem, audioItem2]);

  const withoutSelection = resolveContextTarget({
    zone: 'stage-empty',
    currentItem: null,
    history: [videoItem, audioItem],
    selectedHistoryIds: [],
  });
  assert.equal(withoutSelection.mode, 'all-history');
  assert.deepEqual(withoutSelection.items, [videoItem, audioItem]);

  const idlePlayerClick = resolveContextTarget({
    zone: 'player',
    currentItem: null,
    history: [videoItem],
    selectedHistoryIds: [],
  });
  assert.equal(idlePlayerClick.mode, 'all-history');
  assert.deepEqual(idlePlayerClick.items, [videoItem]);
});

test('buildOutputFilename preserves stem and avoids self-overwrite', () => {
  assert.equal(buildOutputFilename('C:\\Media\\clip.mkv', 'mp4'), 'clip.mp4');
  assert.equal(buildOutputFilename('/home/user/track.mp3', 'wav'), 'track.wav');
  assert.equal(buildOutputFilename('movie.mp4', 'mp4'), 'movie_convertido.mp4');
});

test('buildFfmpegArgs strips video when extracting audio from video', () => {
  const extractArgs = buildFfmpegArgs('input.mkv', 'output.mp3', 'mp3', false);
  assert.equal(extractArgs.includes('-vn'), true);
  assert.equal(extractArgs.includes('libmp3lame'), true);

  const audioToAudioArgs = buildFfmpegArgs('input.wav', 'output.mp3', 'mp3', true);
  assert.equal(audioToAudioArgs.includes('-vn'), false);

  const mp4Args = buildFfmpegArgs('input.mkv', 'output.mp4', 'mp4', false);
  assert.equal(mp4Args.includes('libx264'), true);
  assert.equal(mp4Args.includes('ultrafast'), true);
  assert.equal(mp4Args.includes('+faststart'), true);
});

test('buildFfmpegCodecArgs uses veryfast preset for native desktop and realtime opus for webm', () => {
  const nativeMp4 = buildFfmpegCodecArgs('mp4', false, true);
  assert.equal(nativeMp4.includes('veryfast'), true);
  assert.equal(nativeMp4.includes('ultrafast'), false);

  const nativeMkv = buildFfmpegArgs('in.mp4', 'out.mkv', 'mkv', false, true);
  assert.equal(nativeMkv.includes('veryfast'), true);

  const webmArgs = buildFfmpegCodecArgs('webm', false);
  assert.equal(webmArgs.includes('-deadline'), true);
  assert.equal(webmArgs.includes('realtime'), true);
  assert.equal(webmArgs.includes('-cpu-used'), true);
  assert.equal(webmArgs.includes('4'), true);
  assert.equal(webmArgs.includes('libopus'), true);
});

test('clampContextMenuPosition keeps menu inside viewport and flips submenu near right edge', () => {
  const normal = clampContextMenuPosition(100, 120, 220, 160, 1280, 720);
  assert.deepEqual(normal, { x: 100, y: 120, openSubmenuLeft: false });

  const nearBottomRight = clampContextMenuPosition(1250, 700, 220, 160, 1280, 720);
  assert.equal(nearBottomRight.x, 1280 - 220 - 8);
  assert.equal(nearBottomRight.y, 720 - 160 - 8);
  assert.equal(nearBottomRight.openSubmenuLeft, true);
});
