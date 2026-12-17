import * as THREE from 'three';
import {
  PaletteId,
  SENSITIVITY_OPTIONS,
  SensitivityId,
  VISUALIZER_MODES,
  VISUALIZER_PALETTE_META,
  VisualizerMode,
} from './visualizerOptions';

export {
  SENSITIVITY_OPTIONS,
  VISUALIZER_MODES,
  type PaletteId,
  type SensitivityId,
  type VisualizerMode,
};

export interface PaletteConfig {
  id: PaletteId;
  label: string;
  primary: THREE.Color;
  secondary: THREE.Color;
  accent: THREE.Color;
  swatchHex: string;
}

export const VISUALIZER_PALETTES: Record<PaletteId, PaletteConfig> = {
  cobalt: {
    id: 'cobalt',
    label: VISUALIZER_PALETTE_META.cobalt.label,
    primary: new THREE.Color(VISUALIZER_PALETTE_META.cobalt.primaryHex),
    secondary: new THREE.Color(VISUALIZER_PALETTE_META.cobalt.secondaryHex),
    accent: new THREE.Color(VISUALIZER_PALETTE_META.cobalt.accentHex),
    swatchHex: VISUALIZER_PALETTE_META.cobalt.swatchHex,
  },
  amber: {
    id: 'amber',
    label: VISUALIZER_PALETTE_META.amber.label,
    primary: new THREE.Color(VISUALIZER_PALETTE_META.amber.primaryHex),
    secondary: new THREE.Color(VISUALIZER_PALETTE_META.amber.secondaryHex),
    accent: new THREE.Color(VISUALIZER_PALETTE_META.amber.accentHex),
    swatchHex: VISUALIZER_PALETTE_META.amber.swatchHex,
  },
  spectral: {
    id: 'spectral',
    label: VISUALIZER_PALETTE_META.spectral.label,
    primary: new THREE.Color(VISUALIZER_PALETTE_META.spectral.primaryHex),
    secondary: new THREE.Color(VISUALIZER_PALETTE_META.spectral.secondaryHex),
    accent: new THREE.Color(VISUALIZER_PALETTE_META.spectral.accentHex),
    swatchHex: VISUALIZER_PALETTE_META.spectral.swatchHex,
  },
  emerald: {
    id: 'emerald',
    label: VISUALIZER_PALETTE_META.emerald.label,
    primary: new THREE.Color(VISUALIZER_PALETTE_META.emerald.primaryHex),
    secondary: new THREE.Color(VISUALIZER_PALETTE_META.emerald.secondaryHex),
    accent: new THREE.Color(VISUALIZER_PALETTE_META.emerald.accentHex),
    swatchHex: VISUALIZER_PALETTE_META.emerald.swatchHex,
  },
  crimson: {
    id: 'crimson',
    label: VISUALIZER_PALETTE_META.crimson.label,
    primary: new THREE.Color(VISUALIZER_PALETTE_META.crimson.primaryHex),
    secondary: new THREE.Color(VISUALIZER_PALETTE_META.crimson.secondaryHex),
    accent: new THREE.Color(VISUALIZER_PALETTE_META.crimson.accentHex),
    swatchHex: VISUALIZER_PALETTE_META.crimson.swatchHex,
  },
  platinum: {
    id: 'platinum',
    label: VISUALIZER_PALETTE_META.platinum.label,
    primary: new THREE.Color(VISUALIZER_PALETTE_META.platinum.primaryHex),
    secondary: new THREE.Color(VISUALIZER_PALETTE_META.platinum.secondaryHex),
    accent: new THREE.Color(VISUALIZER_PALETTE_META.platinum.accentHex),
    swatchHex: VISUALIZER_PALETTE_META.platinum.swatchHex,
  },
};

export interface CoreShaderUniforms {
  uTime: { value: number };
  uBass: { value: number };
  uMid: { value: number };
  uTreble: { value: number };
  uTransient: { value: number };
  uActivity: { value: number };
  uColorA: { value: THREE.Color };
  uColorB: { value: THREE.Color };
}

/**
 * Physically based MeshPhysicalMaterial extended with real-time 3D harmonic
 * vertex displacement and audio-reactive emissive crest glow.
 * Settles smoothly to zero displacement when uActivity == 0 (silence/pause).
 */
export function createHarmonicCoreMaterial(
  palette: PaletteConfig,
  cacheKey = 'velox-harmonic-core-v2',
): { material: THREE.MeshPhysicalMaterial; uniforms: CoreShaderUniforms } {
  const uniforms: CoreShaderUniforms = {
    uTime: { value: 0 },
    uBass: { value: 0 },
    uMid: { value: 0 },
    uTreble: { value: 0 },
    uTransient: { value: 0 },
    uActivity: { value: 0 },
    uColorA: { value: palette.primary.clone() },
    uColorB: { value: palette.secondary.clone() },
  };

  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#0f172a'),
    metalness: 0.88,
    roughness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    iridescence: 0.78,
    iridescenceIOR: 1.4,
    emissive: palette.primary.clone(),
    emissiveIntensity: 0.16,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uBass = uniforms.uBass;
    shader.uniforms.uMid = uniforms.uMid;
    shader.uniforms.uTreble = uniforms.uTreble;
    shader.uniforms.uTransient = uniforms.uTransient;
    shader.uniforms.uActivity = uniforms.uActivity;
    shader.uniforms.uColorA = uniforms.uColorA;
    shader.uniforms.uColorB = uniforms.uColorB;

    shader.vertexShader =
      `
      uniform float uTime;
      uniform float uBass;
      uniform float uMid;
      uniform float uTreble;
      uniform float uTransient;
      uniform float uActivity;
      varying float vDisp;
      ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      float lowHarmonic = sin(position.x * 3.4 + uTime * 3.2) * cos(position.y * 3.4 - uTime * 2.6) * (uBass * 0.56);
      float midHarmonic = sin(position.z * 6.2 + uTime * 5.1) * cos(position.x * 5.4 + uTime * 4.0) * (uMid * 0.28);
      float highRipple = sin((position.x + position.y + position.z) * 12.0 - uTime * 9.0) * (uTreble * 0.14);
      float pulseScale = 1.0 + (uBass * 0.24 + uTransient * 0.22) * uActivity;
      float displacement = (lowHarmonic + midHarmonic + highRipple) * uActivity;
      vDisp = displacement;
      transformed = transformed * pulseScale + normal * displacement;
      `,
    );

    shader.fragmentShader =
      `
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uBass;
      uniform float uTreble;
      uniform float uTransient;
      uniform float uActivity;
      varying float vDisp;
      ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `
      #include <emissivemap_fragment>
      float crest = smoothstep(-0.06, 0.32, vDisp);
      vec3 audioGlow = mix(uColorB, uColorA, crest);
      float audioBoost = clamp(uBass * 0.42 + uTreble * 0.28 + uTransient * 0.45, 0.0, 0.95);
      float glowPower = 0.08 + crest * (0.38 + audioBoost) * uActivity;
      totalEmissiveRadiance += audioGlow * glowPower;
      `,
    );
  };

  material.customProgramCacheKey = () => cacheKey;

  return { material, uniforms };
}

/**
 * Custom GLSL shader for the acoustic floor grid that stays calm when silent
 * and ripples strongly with bass & transients when audio plays.
 */
export function createAcousticFloorMaterial(palette: PaletteConfig): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uBass: { value: 0 },
      uRms: { value: 0 },
      uTransient: { value: 0 },
      uActivity: { value: 0 },
      uColorA: { value: palette.primary.clone() },
      uColorB: { value: palette.secondary.clone() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      uniform float uRms;
      uniform float uTransient;
      uniform float uActivity;
      varying vec2 vWorldXZ;
      varying float vWave;

      void main() {
        vec3 pos = position;
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        float dist = length(worldPos.xz);
        float radialWave = sin(dist * 1.85 - uTime * 4.4) * exp(-dist * 0.085);
        float secondaryWave = cos(worldPos.x * 0.85 + uTime * 2.1) * sin(worldPos.z * 0.85 - uTime * 1.8);
        float amp = ((uBass * 0.65 + uTransient * 0.52) * radialWave + secondaryWave * (uRms * 0.22)) * uActivity;
        pos.z += amp;
        vWorldXZ = worldPos.xz;
        vWave = amp;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      uniform float uRms;
      uniform float uActivity;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vWorldXZ;
      varying float vWave;

      void main() {
        float dist = length(vWorldXZ);
        float fade = smoothstep(18.0, 2.2, dist);

        float ringPattern = abs(fract(dist * 0.65 - uTime * 0.28) - 0.5);
        float ringLine = 1.0 - smoothstep(0.0, 0.036, ringPattern);

        vec2 grid = abs(fract(vWorldXZ * 0.75 - 0.5) - 0.5) / fwidth(vWorldXZ * 0.75);
        float gridLine = 1.0 - min(min(grid.x, grid.y), 1.0);

        float crest = clamp(vWave * 2.4 + 0.5, 0.0, 1.0);
        vec3 lineColor = mix(uColorB, uColorA, crest);
        float intensity = (gridLine * 0.14 + ringLine * (0.12 + min(0.5, uBass * 0.5) * uActivity)) * fade;
        float alpha = clamp(intensity * (0.24 + min(0.75, uRms * 0.75) * uActivity), 0.0, 0.72);

        gl_FragColor = vec4(lineColor * (0.55 + min(0.55, uBass * 0.5) * uActivity), alpha);
      }
    `,
    extensions: {
      derivatives: true,
    } as unknown as THREE.ShaderMaterialParameters['extensions'],
  });
}

/**
 * Custom GLSL point sprite particle shader. Freezes cleanly when uActivity == 0.
 */
export function createHarmonicParticlesMaterial(palette: PaletteConfig): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uTreble: { value: 0 },
      uRms: { value: 0 },
      uActivity: { value: 0 },
      uColorA: { value: palette.primary.clone() },
      uColorB: { value: palette.accent.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aScale;
      attribute float aPhase;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uTreble;
      uniform float uRms;
      uniform float uActivity;
      varying float vMix;
      varying float vAlpha;

      void main() {
        vec3 pos = position;
        float angle = uTime * (0.18 + aScale * 0.16) + aPhase;
        float radius = length(pos.xz) * (1.0 + uRms * 0.16 * uActivity);
        pos.x = cos(angle) * radius;
        pos.z = sin(angle) * radius;
        pos.y += sin(uTime * 1.3 + aPhase * 3.0) * (0.3 + uTreble * 1.15) * uActivity;

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float sizeBoost = 1.0 + min(1.35, (uTreble * 0.75 + uRms * 0.45) * uActivity);
        gl_PointSize = aScale * 18.0 * sizeBoost * uPixelRatio * (1.0 / max(1.0, -mvPosition.z));
        vMix = fract(aPhase * 0.3183 + uTreble * 0.55);
        vAlpha = clamp(0.14 + min(0.46, (uRms * 0.42 + uTreble * 0.32) * uActivity), 0.12, 0.6);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying float vMix;
      varying float vAlpha;

      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float soft = pow(1.0 - d * 2.0, 2.2);
        vec3 col = mix(uColorA, uColorB, vMix);
        gl_FragColor = vec4(col * 0.78, soft * vAlpha);
      }
    `,
  });
}
