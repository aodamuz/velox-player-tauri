/**
 * Pure geometry, framing, and palette math for the Velox Player 3D logo hero stage.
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
export const HERO_PARTICLE_COUNT = 320;
export const HERO_RIBBON_COUNT = 3;

/**
 * Computes a responsive perspective camera Z distance so the orbital energy rings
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
  // Portrait viewports: pull back proportionally to keep full ring diameter inside width
  const portraitBoost = Math.min(1.0, 1.0 / safeAspect - 1.0);
  return 9.6 + portraitBoost * 4.4;
}

/**
 * Computes a responsive logo assembly scale inside the 3D scene so the rings stay
 * proportionally generous on narrow portrait phones while crisp and expansive on desktop.
 */
export function computeHeroAssemblyScale(aspect: number): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  if (safeAspect >= 1.35) return 1.0;
  if (safeAspect >= 0.85) return 0.9 + ((safeAspect - 0.85) / 0.5) * 0.1;
  return Math.max(0.76, 0.76 + (safeAspect / 0.85) * 0.14);
}

/**
 * Computes the harmonic pulse amplitude for a radial meter tick on the orbital halo.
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
  const waveA = Math.sin(theta * 3.0 - elapsed * 1.65) * 0.5 + 0.5;
  const waveB = Math.sin(theta * 7.0 + elapsed * 2.25) * 0.5 + 0.5;
  const waveC = Math.cos(theta * 2.0 + elapsed * 0.9) * 0.5 + 0.5;
  const energy = waveA * 0.5 + waveB * 0.3 + waveC * 0.2;
  return 0.38 + energy * 1.45;
}

/**
 * Maps a unit ring coordinate x ∈ [-1, 1] to a smooth warm-orange (left) to
 * electric-cyan (right) blend factor in [0, 1], matching the logo's visual split.
 */
export function computeHeroColorMix(normalizedX: number): number {
  const clamped = Math.max(-1, Math.min(1, normalizedX));
  // Smoothstep curve for a clean luminous core transition behind the logo
  const t = (clamped + 1) * 0.5;
  return t * t * (3 - 2 * t);
}

/**
 * Converts pointer coordinates normalized to [-1, 1] into subtle clamped parallax offsets.
 */
export function clampParallaxOffset(value: number, maxMagnitude = 1): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-maxMagnitude, Math.min(maxMagnitude, value));
}
