import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeHeroAssemblyScale,
  computeHeroCameraDistance,
  computeHeroColorMix,
  computeHeroPhaseName,
  computeOrbitalTickScale,
  computeTickRevealFactor,
  HERO_SEQUENCE,
} from './heroLogoMath.ts';

test('HERO_SEQUENCE enforces >=1s delay and strict sequential ordering', () => {
  assert.ok(HERO_SEQUENCE.delay >= 1.0, 'initial delay must be at least 1 second');
  assert.ok(HERO_SEQUENCE.wavesStart >= HERO_SEQUENCE.delay);
  const waveStableAt = HERO_SEQUENCE.wavesSettleStart + HERO_SEQUENCE.wavesSettleDuration;
  assert.ok(
    HERO_SEQUENCE.arcStart >= waveStableAt,
    `arc (${HERO_SEQUENCE.arcStart}s) must start after waves stabilize (${waveStableAt}s)`,
  );
  const arcDoneAt = HERO_SEQUENCE.arcStart + HERO_SEQUENCE.arcDuration;
  assert.ok(
    HERO_SEQUENCE.logoStart >= arcDoneAt,
    `logo (${HERO_SEQUENCE.logoStart}s) must start after arc finishes (${arcDoneAt}s)`,
  );
  assert.equal(
    HERO_SEQUENCE.totalDuration,
    HERO_SEQUENCE.logoStart + HERO_SEQUENCE.logoDuration,
  );
});

test('computeHeroPhaseName reports every sequential stage accurately', () => {
  assert.equal(computeHeroPhaseName(0), 'delay');
  assert.equal(computeHeroPhaseName(1.0), 'delay');
  assert.equal(computeHeroPhaseName(HERO_SEQUENCE.wavesStart + 0.2), 'waves');
  assert.equal(computeHeroPhaseName(HERO_SEQUENCE.arcStart + 0.2), 'arc');
  assert.equal(computeHeroPhaseName(HERO_SEQUENCE.logoStart + 0.2), 'logo');
  assert.equal(computeHeroPhaseName(HERO_SEQUENCE.totalDuration + 1), 'idle');
});

test('computeTickRevealFactor sequences ticks smoothly around the arc', () => {
  assert.equal(computeTickRevealFactor(0, 64, 0), 0);
  assert.equal(computeTickRevealFactor(63, 64, 0), 0);
  assert.ok(computeTickRevealFactor(0, 64, 0.25) > computeTickRevealFactor(60, 64, 0.25));
  assert.equal(computeTickRevealFactor(0, 64, 1), 1);
  assert.equal(computeTickRevealFactor(63, 64, 1), 1);
});

test('computeHeroCameraDistance pulls back cleanly on portrait viewports', () => {
  const desktop = computeHeroCameraDistance(16 / 9);
  const square = computeHeroCameraDistance(1.0);
  const mobile = computeHeroCameraDistance(390 / 844);

  assert.equal(desktop, 8.2);
  assert.ok(square > desktop, 'square aspect should pull back relative to desktop');
  assert.ok(mobile > square, 'portrait mobile aspect should pull back further to prevent clipping');
  assert.equal(computeHeroCameraDistance(Number.NaN), 8.2);
});

test('computeHeroAssemblyScale keeps rings bounded and responsive', () => {
  assert.equal(computeHeroAssemblyScale(16 / 9), 1.0);
  const mobileScale = computeHeroAssemblyScale(390 / 844);
  assert.ok(mobileScale >= 0.76 && mobileScale <= 0.9, `unexpected mobile scale: ${mobileScale}`);
});

test('computeOrbitalTickScale stays positive and responds deterministically to motion flag', () => {
  const staticA = computeOrbitalTickScale(4, 64, 0, true);
  const staticB = computeOrbitalTickScale(4, 64, 12.5, true);
  assert.equal(staticA, staticB, 'reduced motion tick scale must stay static over time');
  assert.ok(staticA > 0.3 && staticA < 2.0);

  const animatedA = computeOrbitalTickScale(4, 64, 0, false);
  const animatedB = computeOrbitalTickScale(4, 64, 1.2, false);
  assert.notEqual(animatedA, animatedB, 'animated tick scale should vary with elapsed time');
  assert.ok(animatedA >= 0.38 && animatedA <= 1.83);
});

test('computeHeroColorMix smoothly maps left-to-right logo gradient', () => {
  assert.equal(computeHeroColorMix(-1), 0);
  assert.equal(computeHeroColorMix(0), 0.5);
  assert.equal(computeHeroColorMix(1), 1);
  assert.equal(computeHeroColorMix(-5), 0);
  assert.equal(computeHeroColorMix(5), 1);
});
