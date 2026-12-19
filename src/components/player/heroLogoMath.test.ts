import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampParallaxOffset,
  computeHeroAssemblyScale,
  computeHeroCameraDistance,
  computeHeroColorMix,
  computeOrbitalTickScale,
} from './heroLogoMath.ts';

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

test('clampParallaxOffset sanitizes non-finite values and clamps range', () => {
  assert.equal(clampParallaxOffset(2.5), 1);
  assert.equal(clampParallaxOffset(-3), -1);
  assert.equal(clampParallaxOffset(0.35), 0.35);
  assert.equal(clampParallaxOffset(Number.NaN), 0);
});
