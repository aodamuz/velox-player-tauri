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

test('classifyChangeDepth returns none for release-only bot commits', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['chore(release): v1.1.1 [skip ci]'],
      files: [{ path: 'package.json', status: 'M', additions: 1, deletions: 1 }],
    }),
    'none',
  );
});

test('classifyChangeDepth detects patch for small single-file bugfixes', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['fix: prevent audio mute on click'],
      files: [{ path: 'src/audioCompressor.ts', status: 'M', additions: 18, deletions: 6 }],
    }),
    'patch',
  );
});

test('classifyChangeDepth detects minor for multi-file, new-module, or deep edits', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['tune broadcast compressor and add auto versioning'],
      files: [
        { path: 'src/audioCompressor.ts', status: 'M', additions: 90, deletions: 25 },
        { path: 'src-tauri/src/mpv_player.rs', status: 'M', additions: 12, deletions: 6 },
      ],
    }),
    'minor',
  );

  assert.equal(
    classifyChangeDepth({
      commitMessages: ['add helper'],
      files: [{ path: 'src/newFeature.ts', status: 'A', additions: 25, deletions: 0 }],
    }),
    'minor',
  );
});

test('classifyChangeDepth detects major for breaking changes or massive refactors', () => {
  assert.equal(
    classifyChangeDepth({
      commitMessages: ['feat!: redesign audio architecture'],
      files: [{ path: 'src/audioCompressor.ts', status: 'M', additions: 40, deletions: 20 }],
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
    'major',
  );
});
