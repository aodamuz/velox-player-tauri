export type VisualizerMode = 'orbital' | 'spectrum' | 'vortex' | 'crystal' | 'wave';
export type PaletteId = 'cobalt' | 'amber' | 'spectral' | 'emerald' | 'crimson' | 'platinum';
export type SensitivityId = 'normal' | 'high' | 'extreme';

export const VISUALIZER_MODES: ReadonlyArray<{ id: VisualizerMode; label: string }> = [
  { id: 'orbital', label: 'Harmonic Sphere' },
  { id: 'spectrum', label: 'Spectral Cathedral' },
  { id: 'vortex', label: 'Fractal Vortex' },
  { id: 'crystal', label: 'Kinetic Crystal' },
  { id: 'wave', label: 'Wave Horizon' },
];

export const SENSITIVITY_OPTIONS: ReadonlyArray<{ id: SensitivityId; label: string; gain: number }> = [
  { id: 'normal', label: 'Normal (1.0×)', gain: 1.0 },
  { id: 'high', label: 'High (1.7×)', gain: 1.7 },
  { id: 'extreme', label: 'Extreme (2.5×)', gain: 2.5 },
];

export interface PaletteMeta {
  id: PaletteId;
  label: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  swatchHex: string;
}

export const VISUALIZER_PALETTE_META: Record<PaletteId, PaletteMeta> = {
  cobalt: {
    id: 'cobalt',
    label: 'Cobalt',
    primaryHex: '#38bdf8',
    secondaryHex: '#4f46e5',
    accentHex: '#7dd3fc',
    swatchHex: '#38bdf8',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    primaryHex: '#f59e0b',
    secondaryHex: '#dc2626',
    accentHex: '#fcd34d',
    swatchHex: '#f59e0b',
  },
  spectral: {
    id: 'spectral',
    label: 'Spectral',
    primaryHex: '#22d3ee',
    secondaryHex: '#a855f7',
    accentHex: '#f43f5e',
    swatchHex: '#22d3ee',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    primaryHex: '#10b981',
    secondaryHex: '#0284c7',
    accentHex: '#6ee7b7',
    swatchHex: '#10b981',
  },
  crimson: {
    id: 'crimson',
    label: 'Crimson',
    primaryHex: '#f43f5e',
    secondaryHex: '#ea580c',
    accentHex: '#fda4af',
    swatchHex: '#f43f5e',
  },
  platinum: {
    id: 'platinum',
    label: 'Platinum',
    primaryHex: '#cbd5e1',
    secondaryHex: '#475569',
    accentHex: '#f1f5f9',
    swatchHex: '#cbd5e1',
  },
};
