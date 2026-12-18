import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bumpSemver,
  classifyChangeDepth,
  compareSemver,
  parseSemver,
} from './version-depth.mjs';

test('parseSemver, compareSemver, and bumpSemver handle major/minor/patch cleanly', () => {
  assert.deepEqual(parseSemver('v1.2.3'), { major: 1, minor: 2, patch: 3 });
  assert.equal(compareSemver('1.2.0', '1.1.9') > 0, true);
  assert.equal(bumpSemver('1.1.0', 'patch'), '1.1.1');
  assert.equal(bumpSemver('1.1.5', 'minor'), '1.2.0');
  assert.equal(bumpSemver('1.4.9', 'major'), '2.0.0');
});

test('classifyChangeDepth returns none for release-only, docs, and workflow-only commits', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['chore(release): v1.1.1 [skip ci]'],
      files: [{ path: 'package.json', status: 'M', additions: 1, deletions: 1 }],
    }),
    'none',
  );

  assert.equal(
    classifyChangeDepth({
      commitMessages: ['update build workflow and gitignore'],
      files: [
        { path: '.github/workflows/build.yml', status: 'M', additions: 12, deletions: 4 },
        { path: '.gitignore', status: 'M', additions: 2, deletions: 0 },
      ],
    }),
    'none',
  );
});

test('classifyChangeDepth detects patch for bugfixes, tweaks, small new helpers, and multi-file fixes', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['fix: prevent audio mute on click'],
      files: [{ path: 'src/audioCompressor.ts', status: 'M', additions: 18, deletions: 6 }],
    }),
    'patch',
  );

  assert.equal(
    classifyChangeDepth({
      commitMessages: ['corregir sincronización de audio'],
      files: [
        { path: 'src/audioCompressor.ts', status: 'M', additions: 90, deletions: 25 },
        { path: 'src-tauri/src/mpv_player.rs', status: 'M', additions: 12, deletions: 6 },
      ],
    }),
    'patch',
  );

  assert.equal(
    classifyChangeDepth({
      commitMessages: ['add helper'],
      files: [{ path: 'src/newHelper.ts', status: 'A', additions: 25, deletions: 0 }],
    }),
    'patch',
  );
});

test('classifyChangeDepth detects minor for features and substantial ambiguous multi-file work', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['feat: add parametric equalizer preset'],
      files: [{ path: 'src/eq.ts', status: 'A', additions: 60, deletions: 0 }],
    }),
    'minor',
  );

  assert.equal(
    classifyChangeDepth({
      commitMessages: ['Agregar soporte para listas de reproducción'],
      files: [{ path: 'src/playlist.ts', status: 'M', additions: 30, deletions: 5 }],
    }),
    'minor',
  );

  const manyGenericFiles = Array.from({ length: 6 }, (_, i) => ({
    path: `src/mod${i}.ts`,
    status: 'M',
    additions: 60,
    deletions: 20,
  }));
  assert.equal(
    classifyChangeDepth({ commitMessages: ['sync changes'], files: manyGenericFiles }),
    'minor',
  );
});

test('classifyChangeDepth picks highest level across multiple commits in a range', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['fix: click mute', 'feat: add bass boost'],
      files: [{ path: 'src/audio.ts', status: 'M', additions: 40, deletions: 10 }],
    }),
    'minor',
  );
});

test('classifyChangeDepth only triggers major on explicit breaking changes, never file/line counts', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['feat!: redesign audio architecture'],
      files: [{ path: 'src/audioCompressor.ts', status: 'M', additions: 40, deletions: 20 }],
    }),
    'major',
  );

  assert.equal(
    classifyChangeDepth({
      commitMessages: ['refactor: reorganize modules\n\nBREAKING CHANGE: config schema updated'],
      files: [{ path: 'src/config.ts', status: 'M', additions: 10, deletions: 5 }],
    }),
    'major',
  );

  const manyFiles = Array.from({ length: 12 }, (_, i) => ({
    path: `src/mod${i}.ts`,
    status: 'M',
    additions: 50,
    deletions: 20,
  }));
  assert.equal(
    classifyChangeDepth({ commitMessages: ['big refactor'], files: manyFiles }),
    'patch',
  );
  assert.equal(
    classifyChangeDepth({ commitMessages: ['update workspace'], files: manyFiles }),
    'minor',
  );
});
