import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDownloadUrl,
  createLatestJsonManifest,
  normalizeVersion,
} from './generate-latest-json.mjs';

test('normalizeVersion strips leading v and validates SemVer', () => {
  assert.equal(normalizeVersion('v1.3.1'), '1.3.1');
  assert.equal(normalizeVersion('1.4.0'), '1.4.0');
  assert.equal(normalizeVersion('v2.0.0-beta.1'), '2.0.0-beta.1');
  assert.throws(() => normalizeVersion('not-a-version'));
});

test('buildDownloadUrl matches GitHub release asset names with spaces normalized to dots', () => {
  const url = buildDownloadUrl({
    repo: 'aodamuz/velox',
    tag: 'v1.4.0',
    filename: 'Velox Player_1.4.0_x64-setup.exe',
  });
  assert.equal(
    url,
    'https://github.com/aodamuz/velox/releases/download/v1.4.0/Velox.Player_1.4.0_x64-setup.exe',
  );
});

test('createLatestJsonManifest builds valid Tauri v2 windows-x86_64 manifest', () => {
  const sig = 'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSZXhhbXBsZQ==';
  const manifest = createLatestJsonManifest({
    repo: 'aodamuz/velox',
    tag: 'v1.4.0',
    exeFilename: 'Velox Player_1.4.0_x64-setup.exe',
    signature: `${sig}\n`,
    notes: 'Actualizaciones automáticas firmadas',
    pubDate: '2026-12-18T15:30:00.123Z',
  });

  assert.equal(manifest.version, '1.4.0');
  assert.equal(manifest.pub_date, '2026-12-18T15:30:00Z');
  assert.equal(manifest.notes, 'Actualizaciones automáticas firmadas');
  assert.deepEqual(manifest.platforms['windows-x86_64'], {
    signature: sig,
    url: 'https://github.com/aodamuz/velox/releases/download/v1.4.0/Velox.Player_1.4.0_x64-setup.exe',
  });
});

test('createLatestJsonManifest rejects empty signatures', () => {
  assert.throws(() =>
    createLatestJsonManifest({
      repo: 'aodamuz/velox',
      tag: 'v1.4.0',
      exeFilename: 'Velox.exe',
      signature: '   ',
    }),
  );
});
