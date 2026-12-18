import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackClock } from './playbackClock';

test('PlaybackClock deduplicates identical updates and sanitizes invalid numbers', () => {
  const clock = new PlaybackClock();
  let calls = 0;
  const unsub = clock.subscribe(() => {
    calls += 1;
  });

  clock.set(0, 0);
  assert.equal(calls, 0);

  clock.setCurrentTime(-5);
  assert.equal(calls, 0);
  assert.equal(clock.getCurrentTime(), 0);

  clock.set(1.25, 100);
  assert.equal(calls, 1);

  clock.set(1.25, 100);
  assert.equal(calls, 1);

  clock.setCurrentTime(Number.NaN);
  assert.equal(calls, 2);
  assert.equal(clock.getCurrentTime(), 0);

  clock.reset();
  assert.equal(calls, 3);
  assert.deepEqual(clock.getSnapshot(), { currentTime: 0, duration: 0 });

  unsub();
  clock.set(10, 20);
  assert.equal(calls, 3);
});
