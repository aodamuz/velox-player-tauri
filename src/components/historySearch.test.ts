import test from 'node:test';
import assert from 'node:assert/strict';
import type { HistoryEntry } from '../storage';
import { filterHistoryEntries, getHighlightSegments } from './historySearch';

const sampleHistory: HistoryEntry[] = [
  {
    id: '1',
    title: 'Canción de Verano.mp3',
    subtitle: 'Música · 2026',
    lastPlayedSecs: 100,
    isAudio: true,
  },
  {
    id: '2',
    title: 'Documental Naturaleza 4K.mkv',
    subtitle: 'Video · Archivo local',
    lastPlayedSecs: 200,
    isAudio: false,
  },
  {
    id: '3',
    title: 'Live Session - Acoustic.flac',
    subtitle: 'Audio · Studio B',
    lastPlayedSecs: 300,
    isAudio: true,
  },
];

test('returns the original array reference for empty or whitespace queries', () => {
  assert.equal(filterHistoryEntries(sampleHistory, ''), sampleHistory);
  assert.equal(filterHistoryEntries(sampleHistory, '   '), sampleHistory);
});

test('matches case-insensitively and ignores diacritics across title and subtitle', () => {
  const accentMatch = filterHistoryEntries(sampleHistory, 'cancion');
  assert.deepEqual(
    accentMatch.map((item) => item.id),
    ['1'],
  );

  const subtitleMatch = filterHistoryEntries(sampleHistory, 'musica');
  assert.deepEqual(
    subtitleMatch.map((item) => item.id),
    ['1'],
  );
});

test('requires all whitespace-separated query terms to match', () => {
  const multi = filterHistoryEntries(sampleHistory, 'live studio');
  assert.deepEqual(
    multi.map((item) => item.id),
    ['3'],
  );

  const none = filterHistoryEntries(sampleHistory, 'live 4k');
  assert.deepEqual(none, []);
});

test('builds accurate highlight segments preserving original accents and casing', () => {
  assert.deepEqual(getHighlightSegments('Canción de Verano', 'cancion verano'), [
    { text: 'Canción', matched: true },
    { text: ' de ', matched: false },
    { text: 'Verano', matched: true },
  ]);

  assert.deepEqual(getHighlightSegments('Canción', ''), [
    { text: 'Canción', matched: false },
  ]);
});
