/**
 * Pure geometry, choreography, particle sizing, and palette math for the
 * Velox Player 3D logo hero stage.
 * Colors harmonize directly with /src/assets/logo.webp:
 *  - Left V-waveform bars: fiery ember orange → warm amber
 *  - Right play chevron: deep electric azure → icy cyan
 */

export const VELOX_HERO_PALETTE = {
  obsidianHex: 0x08090d,
  emberDeep: '#d93d00',
  orangeVivid: '#ff6a00',
  amberGlow: '#ffb347',
  azureDeep: '#0284c7',
  cyanVivid: '#00c2ff',
  iceEdge: '#9be8ff',
} as const;

export const HERO_TICK_COUNT = 64;
export const HERO_RIBBON_COUNT = 3;

/**
 * Deterministic timeline choreography (seconds).
 * Order enforced:
 *   1. Quiet delay (>= 1.0s)
 *   2. Harmonic waves sweep in energetically, then damp & stabilize
 *   3. Luminous arc + radial ticks draw in strictly AFTER waves stabilize
 *   4. Central logo + volumetric aura emerge strictly AFTER arc completes
 */
export const HERO_SEQUENCE = {
  delay: 1.15,
  wavesStart: 1.15,
  wavesRevealDuration: 0.72,
  wavesSettleStart: 1.75,
  wavesSettleDuration: 0.7,
  arcStart: 2.55,
  arcDuration: 1.05,
  logoStart: 3.7,
  logoDuration: 0.95,
  totalDuration: 4.65,
} as const;

export type HeroSequencePhase = 'delay' | 'waves' | 'arc' | 'logo' | 'idle';

/**
 * Returns the active choreography stage label for a given timeline time (seconds).
 */
export function computeHeroPhaseName(timeSec: number): HeroSequencePhase {
  if (!Number.isFinite(timeSec) || timeSec < HERO_SEQUENCE.wavesStart) return 'delay';
  if (timeSec < HERO_SEQUENCE.arcStart) return 'waves';
  if (timeSec < HERO_SEQUENCE.logoStart) return 'arc';
  if (timeSec < HERO_SEQUENCE.totalDuration) return 'logo';
  return 'idle';
}

/**
 * Computes staggered radial tick reveal progress as the luminous arc sweeps around [0, 1].
 * Gives each tick its own crisp angular pop-in with gentle overshoot.
 */
export function computeTickRevealFactor(
  index: number,
  total: number,
  arcProgress: number,
): number {
  if (arcProgress <= 0) return 0;
  if (arcProgress >= 1) return 1;
  const safeTotal = Math.max(1, total);
  const order = index / safeTotal;
  const windowSize = 0.2;
  const start = order * (1 - windowSize);
  const raw = (arcProgress - start) / windowSize;
  const t = Math.max(0, Math.min(1, raw));
  // Smooth easeOutBack for subtle crisp pop
  const c1 = 1.4;
  const c3 = c1 + 1;
  const x = t - 1;
  return Math.max(0, 1 + c3 * x * x * x + c1 * x * x);
}

/**
 * Computes a responsive perspective camera Z distance so the orbital energy arc
 * and harmonic ribbons frame the centered logo gracefully from portrait phones (390×844)
 * to ultrawide desktop displays without horizontal clipping.
 */
export function computeHeroCameraDistance(aspect: number): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  if (safeAspect >= 1.5) return 8.2;
  if (safeAspect >= 1.0) {
    const t = (1.5 - safeAspect) / 0.5;
    return 8.2 + t * 1.4;
  }
  const portraitBoost = Math.min(1.0, 1.0 / safeAspect - 1.0);
  return 9.6 + portraitBoost * 4.4;
}

/**
 * Computes a responsive logo assembly scale inside the 3D scene so the arc stays
 * proportionally generous on narrow portrait phones while crisp and expansive on desktop.
 */
export function computeHeroAssemblyScale(aspect: number): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  if (safeAspect >= 1.35) return 1.0;
  if (safeAspect >= 0.85) return 0.9 + ((safeAspect - 0.85) / 0.5) * 0.1;
  return Math.max(0.76, 0.76 + (safeAspect / 0.85) * 0.14);
}

/**
 * Computes the harmonic pulse amplitude for a radial meter tick on the orbital arc.
 * Deterministic dual-wave modulation echoing the Velox V-waveform energy bars.
 */
export function computeOrbitalTickScale(
  index: number,
  total: number,
  elapsed: number,
  reducedMotion: boolean,
): number {
  const safeTotal = Math.max(1, total);
  const theta = (index / safeTotal) * Math.PI * 2;
  if (reducedMotion) {
    const staticWave = Math.abs(Math.sin(theta * 3.0)) * 0.55 + Math.abs(Math.cos(theta * 5.0)) * 0.25;
    return 0.45 + staticWave * 0.9;
  }
  const waveA = Math.sin(theta * 3.0 - elapsed * 1.55) * 0.5 + 0.5;
  const waveB = Math.sin(theta * 7.0 + elapsed * 2.15) * 0.5 + 0.5;
  const waveC = Math.cos(theta * 2.0 + elapsed * 0.85) * 0.5 + 0.5;
  const energy = waveA * 0.5 + waveB * 0.3 + waveC * 0.2;
  return 0.38 + energy * 1.4;
}

/**
 * Maps a unit ring coordinate x ∈ [-1, 1] to a smooth warm-orange (left) to
 * electric-cyan (right) blend factor in [0, 1], matching the logo's visual split.
 */
export function computeHeroColorMix(normalizedX: number): number {
  const clamped = Math.max(-1, Math.min(1, normalizedX));
  const t = (clamped + 1) * 0.5;
  return t * t * (3 - 2 * t);
}
