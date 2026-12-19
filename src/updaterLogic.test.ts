import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_CHECK_INTERVAL_MS,
  DISMISS_SNOOZE_MS,
  computeDownloadProgress,
  formatRelativeCheckTime,
  formatUpdaterError,
  formatVersionLabel,
  parseUpdaterPersistedState,
  serializeUpdaterPersistedState,
  shouldAutoCheck,
  shouldSuppressAutoPrompt,
} from './updaterLogic';

test('parseUpdaterPersistedState handles empty and corrupt payloads safely', () => {
  assert.deepEqual(parseUpdaterPersistedState(null), {
    lastCheckedAt: null,
    dismissedVersion: null,
    dismissedAt: null,
  });
  assert.deepEqual(parseUpdaterPersistedState('{invalid'), {
    lastCheckedAt: null,
    dismissedVersion: null,
    dismissedAt: null,
  });
});

test('persisted state round-trips cleanly', () => {
  const original = {
    lastCheckedAt: 1_700_000_000_000,
    dismissedVersion: '1.4.0',
    dismissedAt: 1_700_000_050_000,
  };
  const parsed = parseUpdaterPersistedState(serializeUpdaterPersistedState(original));
  assert.deepEqual(parsed, original);
});

test('shouldAutoCheck respects offline state and cooldown interval', () => {
  const now = 1_700_000_000_000;
  assert.equal(shouldAutoCheck({ lastCheckedAt: null, dismissedVersion: null, dismissedAt: null }, now, false), false);
  assert.equal(shouldAutoCheck({ lastCheckedAt: null, dismissedVersion: null, dismissedAt: null }, now, true), true);
  assert.equal(
    shouldAutoCheck({ lastCheckedAt: now - 10_000, dismissedVersion: null, dismissedAt: null }, now, true),
    false,
  );
  assert.equal(
    shouldAutoCheck(
      { lastCheckedAt: now - AUTO_CHECK_INTERVAL_MS, dismissedVersion: null, dismissedAt: null },
      now,
      true,
    ),
    true,
  );
});

test('shouldSuppressAutoPrompt snoozes only the dismissed version during window', () => {
  const now = 1_700_000_000_000;
  const state = {
    lastCheckedAt: now - 5_000,
    dismissedVersion: '1.4.0',
    dismissedAt: now - 60_000,
  };
  assert.equal(shouldSuppressAutoPrompt(state, '1.4.0', now), true);
  assert.equal(shouldSuppressAutoPrompt(state, '1.4.1', now), false);
  assert.equal(shouldSuppressAutoPrompt(state, '1.4.0', now + DISMISS_SNOOZE_MS), false);
});

test('computeDownloadProgress clamps invalid values to 0..1', () => {
  assert.equal(computeDownloadProgress(0, 100), 0);
  assert.equal(computeDownloadProgress(50, 0), 0);
  assert.equal(computeDownloadProgress(50, 200), 0.25);
  assert.equal(computeDownloadProgress(250, 200), 1);
});

test('formatRelativeCheckTime formats concise Spanish intervals', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatRelativeCheckTime(null, now), null);
  assert.equal(formatRelativeCheckTime(now - 20_000, now), 'hace un momento');
  assert.equal(formatRelativeCheckTime(now - 15 * 60_000, now), 'hace 15 min');
  assert.equal(formatRelativeCheckTime(now - 3 * 3_600_000, now), 'hace 3 h');
  assert.equal(formatRelativeCheckTime(now - 2 * 86_400_000, now), 'hace 2 d');
});

test('formatVersionLabel always outputs single v prefix', () => {
  assert.equal(formatVersionLabel('1.3.0'), 'v1.3.0');
  assert.equal(formatVersionLabel('v1.3.0'), 'v1.3.0');
});

test('formatUpdaterError translates common updater failures into Spanish guidance', () => {
  assert.match(formatUpdaterError(new Error('HTTP 404 Not Found')), /latest\.json/);
  assert.match(formatUpdaterError(new Error('Invalid minisign signature')), /firma digital/);
  assert.match(formatUpdaterError(new Error('request timed out')), /tiempo de espera/);
  assert.match(formatUpdaterError(new Error('Failed to fetch')), /conexión/);
});
