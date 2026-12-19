import assert from 'node:assert/strict';
import test from 'node:test';
import { computeAppActivity, createActivityTracker } from './appActivity.ts';

test('computeAppActivity pauses desktop when window loses focus or document hides', () => {
  assert.equal(computeAppActivity({ documentVisible: true, windowActive: true, isDesktop: true }), true);
  assert.equal(computeAppActivity({ documentVisible: true, windowActive: false, isDesktop: true }), false);
  assert.equal(computeAppActivity({ documentVisible: false, windowActive: true, isDesktop: true }), false);
  assert.equal(computeAppActivity({ documentVisible: false, windowActive: false, isDesktop: true }), false);
});

test('computeAppActivity keeps web iframes active while document is visible', () => {
  assert.equal(computeAppActivity({ documentVisible: true, windowActive: false, isDesktop: false }), true);
  assert.equal(computeAppActivity({ documentVisible: false, windowActive: true, isDesktop: false }), false);
});

test('createActivityTracker notifies subscribers only on real state transitions', () => {
  const tracker = createActivityTracker(true);
  const events: boolean[] = [];
  const unsubscribe = tracker.subscribe((active) => events.push(active));

  assert.equal(tracker.isActive(), true);
  assert.equal(tracker.setActive(true), false);
  assert.deepEqual(events, []);

  assert.equal(tracker.setActive(false), true);
  assert.equal(tracker.setActive(false), false);
  assert.equal(tracker.setActive(true), true);
  assert.deepEqual(events, [false, true]);

  unsubscribe();
  assert.equal(tracker.listenerCount(), 0);
  tracker.setActive(false);
  assert.deepEqual(events, [false, true]);
});
