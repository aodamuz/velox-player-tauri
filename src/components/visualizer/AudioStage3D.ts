import gsap from 'gsap';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { isAppActive, subscribeAppActivity } from '../../appActivity';
import {
  AudioAnalysisSnapshot,
  createAudioAnalysisSnapshot,
  VeloxAudioGraph,
} from '../../audioCompressor';
import {
  CoreShaderUniforms,
  createAcousticFloorMaterial,
  createHarmonicCoreMaterial,
  createHarmonicParticlesMaterial,
  PaletteId,
  SENSITIVITY_OPTIONS,
  SensitivityId,
  VISUALIZER_PALETTES,
  VisualizerMode,
} from './audioShaders';

export interface AudioStageOptions {
  container: HTMLElement;
  audioGraph: VeloxAudioGraph | null;
  initialPlaying: boolean;
  initialMode: VisualizerMode;
  initialPalette: PaletteId;
  initialSensitivity: SensitivityId;
  reducedMotion: boolean;
  onPrimaryClick: () => void;
  onSampleRateChange?: (sampleRate: number) => void;
  onContextLost?: (lost: boolean) => void;
}

const BAND_COUNT = 64;
const WAVE_COUNT = 128;
const PARTICLE_COUNT = 520;
const CRYSTAL_COUNT = 48;
const PILLAR_COUNT = 12;
const WAVE_RING_COUNT = 5;
const SHOCKWAVE_POOL_SIZE = 6;

const _dummy = new THREE.Object3D();
const _colorA = new THREE.Color();
const _colorB = new THREE.Color();
const _colorOut = new THREE.Color();
const _capColor = new THREE.Color();

// Precomputed trigonometric lookup tables for static circular wave vertices
const WAVE_COS = new Float32Array(WAVE_COUNT);
const WAVE_SIN = new Float32Array(WAVE_COUNT);
const WAVE_SIN_3 = new Float32Array(WAVE_COUNT);
const WAVE_NORM_X = new Float32Array(WAVE_COUNT);
for (let i = 0; i < WAVE_COUNT; i++) {
  const theta = (i / WAVE_COUNT) * Math.PI * 2;
  WAVE_COS[i] = Math.cos(theta);
  WAVE_SIN[i] = Math.sin(theta);
  WAVE_SIN_3[i] = Math.sin(theta * 3);
  WAVE_NORM_X[i] = (i / (WAVE_COUNT - 1) - 0.5) * 11.6;
}
const WAVE_COS_3_BUF = new Float32Array(WAVE_COUNT);
for (let i = 0; i < WAVE_COUNT; i++) {
  WAVE_COS_3_BUF[i] = Math.cos((i / WAVE_COUNT) * Math.PI * 6);
}

function isSoftwareWebGLContext(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class AudioStage3D {
  private container: HTMLElement;
  private audioGraph: VeloxAudioGraph | null;
  private onPrimaryClick: () => void;
  private onSampleRateChange?: (sampleRate: number) => void;
  private onContextLost?: (lost: boolean) => void;

  private isSoftwareGl: boolean;
  private reducedMotion: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private envRT: THREE.WebGLRenderTarget | null = null;

  private rootGroup: THREE.Group;

  // Orbital / Shared Core Assembly
  private orbitalGroup: THREE.Group;
  private coreMesh: THREE.Mesh;
  private coreUniforms: CoreShaderUniforms;
  private cageMesh: THREE.Mesh;
  private gimbalRings: THREE.Mesh[] = [];

  // Vortex Mode Assembly (TorusKnot + Helix)
  private vortexGroup: THREE.Group;
  private vortexMesh: THREE.Mesh;
  private vortexUniforms: CoreShaderUniforms;

  // Crystal Mode Assembly (48 Fibonacci Octahedral Shards + Prism)
  private crystalGroup: THREE.Group;
  private crystalShards: THREE.InstancedMesh;
  private crystalPrism: THREE.Mesh;
  private crystalBaseDirs: Float32Array;
  private crystalRadii: Float32Array;

  // Spectrum Cathedral Pillars
  private cathedralPillars: THREE.InstancedMesh;

  // 64-Band Morphing Spectrum Crown + Peak Caps
  private spectrumBars: THREE.InstancedMesh;
  private peakCaps: THREE.InstancedMesh;
  private barHeights = new Float32Array(BAND_COUNT);
  private peakHoldHeights = new Float32Array(BAND_COUNT);
  private peakHoldVel = new Float32Array(BAND_COUNT);

  // Dual 3D Oscilloscope Ribbons + Concentric Wave History Rings
  private waveLinePrimary: THREE.LineLoop;
  private wavePositionsPrimary: Float32Array;
  private waveLineSecondary: THREE.LineLoop;
  private wavePositionsSecondary: Float32Array;
  private waveRingsGroup: THREE.Group;
  private waveRingLines: THREE.LineLoop[] = [];
  private waveRingBuffers: Float32Array[] = [];
  private waveHistory: Float32Array[] = [];

  // Floor & Particles & Shockwaves
  private floorMesh: THREE.Mesh;
  private floorMaterial: THREE.ShaderMaterial;
  private particles: THREE.Points;
  private particleMaterial: THREE.ShaderMaterial;
  private rimLight: THREE.DirectionalLight;
  private corePointLight: THREE.PointLight;
  private activePaletteColors: {
    primary: THREE.Color;
    secondary: THREE.Color;
    accent: THREE.Color;
  };
  private shockwaves: Array<{
    mesh: THREE.Mesh;
    material: THREE.MeshBasicMaterial;
    active: boolean;
  }> = [];
  private lastShockwaveMs = 0;
  private activeShockwaveCount = 0;

  private snapshot: AudioAnalysisSnapshot = createAudioAnalysisSnapshot(BAND_COUNT, WAVE_COUNT);
  private smoothedBands = new Float32Array(BAND_COUNT);
  private visualTime = 0;
  private lastSampleRate = 0;

  private animState = {
    activity: 0,
    spectrumBlend: 0,
    vortexBlend: 0,
    crystalBlend: 0,
    waveBlend: 0,
    orbitalBlend: 1,
    entranceScale: 1,
    bassSmooth: 0,
    midSmooth: 0,
    trebleSmooth: 0,
    rmsSmooth: 0,
    transientSmooth: 0,
    fovSmooth: 46,
  };

  private isPlaying = false;
  private currentMode: VisualizerMode = 'orbital';
  private currentPalette: PaletteId = 'cobalt';
  private sensitivityGain = 1.7;
  private activeCameraTween: gsap.core.Tween | null = null;
  private gsapCtx: gsap.Context;

  private clock = new THREE.Clock();
  private frameId = 0;
  private softwareTimerId = 0;
  private disposed = false;
  private paletteAnimating = false;
  private resizeObserver: ResizeObserver;

  private pointerDownPos = { x: 0, y: 0, time: 0 };
  private handlePointerDownBound: (e: PointerEvent) => void;
  private handlePointerUpBound: (e: PointerEvent) => void;
  private handleContextLostBound: (e: Event) => void;
  private handleContextRestoredBound: () => void;
  private unsubscribeActivity: () => void;

  constructor(options: AudioStageOptions) {
    this.container = options.container;
    this.audioGraph = options.audioGraph;
    this.isPlaying = options.initialPlaying;
    this.currentMode = options.initialMode;
    this.currentPalette = options.initialPalette;
    this.sensitivityGain =
      SENSITIVITY_OPTIONS.find((s) => s.id === options.initialSensitivity)?.gain ?? 1.7;
    this.reducedMotion = options.reducedMotion;
    this.onPrimaryClick = options.onPrimaryClick;
    this.onSampleRateChange = options.onSampleRateChange;
    this.onContextLost = options.onContextLost;

    this.syncModeBlendsImmediate(this.currentMode);

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    const probeCanvas = document.createElement('canvas');
    const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    this.isSoftwareGl = probeGl ? isSoftwareWebGLContext(probeGl) : false;
    probeGl?.getExtension('WEBGL_lose_context')?.loseContext();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const bgHex = 0x08090d;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.FogExp2(bgHex, 0.034);

    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    pmremGenerator.compileCubemapShader();
    const roomEnv = new RoomEnvironment();
    this.envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.1, 120);
    this.applyInitialCameraForMode(this.currentMode);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.14;
    this.controls.enableZoom = false; // Keep wheel controlling volume in App.tsx
    this.controls.enablePan = false;
    this.controls.minPolarAngle = 0.2;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.target.set(0, 0.1, 0);
    this.controls.update();

    this.controls.addEventListener('start', () => {
      if (this.activeCameraTween) {
        this.activeCameraTween.kill();
        this.activeCameraTween = null;
      }
      this.wakeLoop();
    });
    this.controls.addEventListener('change', () => {
      this.wakeLoop();
    });

    // Studio 3-Point Lighting + Dynamic Center Light
    const palette = VISUALIZER_PALETTES[this.currentPalette];
    this.activePaletteColors = {
      primary: palette.primary.clone(),
      secondary: palette.secondary.clone(),
      accent: palette.accent.clone(),
    };

    const hemiLight = new THREE.HemisphereLight(0xcbd5e1, 0x090b12, 0.42);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1e0, 0.92);
    keyLight.position.set(5.5, 8.0, 6.0);
    this.scene.add(keyLight);

    this.rimLight = new THREE.DirectionalLight(palette.secondary.getHex(), 0.78);
    this.rimLight.position.set(-6.0, 4.5, -5.5);
    this.scene.add(this.rimLight);

    this.corePointLight = new THREE.PointLight(palette.primary.getHex(), 1.1, 14, 1.5);
    this.corePointLight.position.set(0, 0.2, 0);
    this.scene.add(this.corePointLight);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // --- 1. ORBITAL / SHARED HARMONIC CORE ASSEMBLY ---
    this.orbitalGroup = new THREE.Group();
    this.rootGroup.add(this.orbitalGroup);

    const coreGeo = new THREE.IcosahedronGeometry(0.92, 4);
    const { material: coreMat, uniforms: coreUniforms } = createHarmonicCoreMaterial(
      palette,
      'velox-core-orb-v2',
    );
    this.coreUniforms = coreUniforms;
    this.coreMesh = new THREE.Mesh(coreGeo, coreMat);
    this.orbitalGroup.add(this.coreMesh);

    const cageGeo = new THREE.IcosahedronGeometry(1.18, 2);
    const cageMat = new THREE.MeshBasicMaterial({
      color: palette.primary.clone(),
      wireframe: true,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.cageMesh = new THREE.Mesh(cageGeo, cageMat);
    this.orbitalGroup.add(this.cageMesh);

    const ringConfigs = [
      { radius: 1.48, tube: 0.022, roughness: 0.14, metalness: 0.94, color: 0xe2e8f0, tilt: [0.45, 0.2, 0] },
      { radius: 1.74, tube: 0.018, roughness: 0.28, metalness: 0.88, color: 0x94a3b8, tilt: [-0.6, 0.5, 0.3] },
      { radius: 2.02, tube: 0.014, roughness: 0.42, metalness: 0.78, color: 0x64748b, tilt: [0.25, -0.7, -0.4] },
    ];
    for (const cfg of ringConfigs) {
      const geo = new THREE.TorusGeometry(cfg.radius, cfg.tube, 18, 96);
      const mat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        roughness: cfg.roughness,
        metalness: cfg.metalness,
      });
      const ring = new THREE.Mesh(geo, mat);
      ring.rotation.set(cfg.tilt[0], cfg.tilt[1], cfg.tilt[2]);
      this.gimbalRings.push(ring);
      this.orbitalGroup.add(ring);
    }

    // --- 2. VORTEX MODE ASSEMBLY (TorusKnot Harmonic Reactor) ---
    this.vortexGroup = new THREE.Group();
    this.vortexGroup.visible = this.currentMode === 'vortex';
    this.rootGroup.add(this.vortexGroup);

    const vortexGeo = new THREE.TorusKnotGeometry(0.88, 0.25, 120, 20, 2, 3);
    const { material: vortexMat, uniforms: vortexUniforms } = createHarmonicCoreMaterial(
      palette,
      'velox-vortex-knot-v2',
    );
    this.vortexUniforms = vortexUniforms;
    this.vortexMesh = new THREE.Mesh(vortexGeo, vortexMat);
    this.vortexGroup.add(this.vortexMesh);

    // --- 3. CRYSTAL MODE ASSEMBLY (48 Fibonacci Octahedral Shards + Wire Prism) ---
    this.crystalGroup = new THREE.Group();
    this.crystalGroup.visible = this.currentMode === 'crystal';
    this.rootGroup.add(this.crystalGroup);

    const shardGeo = new THREE.OctahedronGeometry(0.22, 0);
    const shardMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.78,
      roughness: 0.22,
      clearcoat: 1.0,
      iridescence: 0.85,
      emissive: palette.primary.clone(),
      emissiveIntensity: 0.16,
    });
    this.crystalShards = new THREE.InstancedMesh(shardGeo, shardMat, CRYSTAL_COUNT);
    this.crystalShards.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.crystalShards.frustumCulled = false;

    this.crystalBaseDirs = new Float32Array(CRYSTAL_COUNT * 3);
    this.crystalRadii = new Float32Array(CRYSTAL_COUNT);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < CRYSTAL_COUNT; i++) {
      const y = 1 - (i / (CRYSTAL_COUNT - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      this.crystalBaseDirs[i * 3] = Math.cos(theta) * r;
      this.crystalBaseDirs[i * 3 + 1] = y;
      this.crystalBaseDirs[i * 3 + 2] = Math.sin(theta) * r;
      this.crystalRadii[i] = 1.05 + (i % 3) * 0.28;
      this.crystalShards.setColorAt(i, i % 2 === 0 ? palette.primary : palette.accent);
    }
    if (this.crystalShards.instanceColor) this.crystalShards.instanceColor.needsUpdate = true;
    this.crystalGroup.add(this.crystalShards);

    const prismGeo = new THREE.OctahedronGeometry(0.75, 1);
    const prismMat = new THREE.MeshBasicMaterial({
      color: palette.accent.clone(),
      wireframe: true,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.crystalPrism = new THREE.Mesh(prismGeo, prismMat);
    this.crystalGroup.add(this.crystalPrism);

    // --- 4. SPECTRUM CATHEDRAL PILLARS ---
    const pillarGeo = new THREE.BoxGeometry(0.32, 1.0, 0.32);
    pillarGeo.translate(0, 0.5, 0);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.34,
      metalness: 0.6,
      emissive: palette.secondary.clone(),
      emissiveIntensity: 0.14,
    });
    this.cathedralPillars = new THREE.InstancedMesh(pillarGeo, pillarMat, PILLAR_COUNT);
    this.cathedralPillars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cathedralPillars.frustumCulled = false;
    this.cathedralPillars.visible = this.currentMode === 'spectrum';
    for (let i = 0; i < PILLAR_COUNT; i++) {
      this.cathedralPillars.setColorAt(i, palette.secondary);
    }
    if (this.cathedralPillars.instanceColor) this.cathedralPillars.instanceColor.needsUpdate = true;
    this.rootGroup.add(this.cathedralPillars);

    // --- 5. 64-BAND MORPHING SPECTRUM BARS + PEAK CAPS ---
    const barGeo = new THREE.BoxGeometry(0.115, 1.0, 0.16);
    barGeo.translate(0, 0.5, 0);
    const barMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.55,
      emissive: palette.primary.clone(),
      emissiveIntensity: 0.16,
    });
    this.spectrumBars = new THREE.InstancedMesh(barGeo, barMat, BAND_COUNT);
    this.spectrumBars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.spectrumBars.frustumCulled = false;
    this.rootGroup.add(this.spectrumBars);

    const capGeo = new THREE.BoxGeometry(0.125, 0.05, 0.175);
    const capMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
    });
    this.peakCaps = new THREE.InstancedMesh(capGeo, capMat, BAND_COUNT);
    this.peakCaps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.peakCaps.frustumCulled = false;
    this.rootGroup.add(this.peakCaps);

    _capColor.copy(palette.primary).lerp(palette.accent, 0.35);
    for (let i = 0; i < BAND_COUNT; i++) {
      this.spectrumBars.setColorAt(i, palette.primary);
      this.peakCaps.setColorAt(i, _capColor);
    }
    if (this.spectrumBars.instanceColor) this.spectrumBars.instanceColor.needsUpdate = true;
    if (this.peakCaps.instanceColor) this.peakCaps.instanceColor.needsUpdate = true;

    // --- 6. DUAL 3D OSCILLOSCOPE RIBBONS ---
    this.wavePositionsPrimary = new Float32Array(WAVE_COUNT * 3);
    const waveGeo1 = new THREE.BufferGeometry();
    waveGeo1.setAttribute('position', new THREE.BufferAttribute(this.wavePositionsPrimary, 3));
    const waveMat1 = new THREE.LineBasicMaterial({
      color: palette.accent.clone(),
      transparent: true,
      opacity: 0.92,
    });
    this.waveLinePrimary = new THREE.LineLoop(waveGeo1, waveMat1);
    this.waveLinePrimary.frustumCulled = false;
    this.rootGroup.add(this.waveLinePrimary);

    this.wavePositionsSecondary = new Float32Array(WAVE_COUNT * 3);
    const waveGeo2 = new THREE.BufferGeometry();
    waveGeo2.setAttribute('position', new THREE.BufferAttribute(this.wavePositionsSecondary, 3));
    const waveMat2 = new THREE.LineBasicMaterial({
      color: palette.secondary.clone(),
      transparent: true,
      opacity: 0.58,
    });
    this.waveLineSecondary = new THREE.LineLoop(waveGeo2, waveMat2);
    this.waveLineSecondary.frustumCulled = false;
    this.rootGroup.add(this.waveLineSecondary);

    // --- 7. CONCENTRIC WAVE RIPPLE HISTORY RINGS (Wave Horizon Mode) ---
    this.waveRingsGroup = new THREE.Group();
    this.waveRingsGroup.visible = this.currentMode === 'wave';
    this.rootGroup.add(this.waveRingsGroup);
    for (let r = 0; r < WAVE_RING_COUNT; r++) {
      const buf = new Float32Array(WAVE_COUNT * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(buf, 3));
      const mat = new THREE.LineBasicMaterial({
        color: r % 2 === 0 ? palette.primary.clone() : palette.accent.clone(),
        transparent: true,
        opacity: Math.max(0.25, 0.92 - r * 0.14),
      });
      const line = new THREE.LineLoop(geo, mat);
      line.frustumCulled = false;
      this.waveRingsGroup.add(line);
      this.waveRingLines.push(line);
      this.waveRingBuffers.push(buf);
      this.waveHistory.push(new Float32Array(WAVE_COUNT));
    }

    // --- 8. POOLED BEAT SHOCKWAVES ---
    const shockGeo = new THREE.RingGeometry(1.15, 1.26, 64);
    shockGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const shockMat = new THREE.MeshBasicMaterial({
        color: palette.primary.clone(),
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const shockMesh = new THREE.Mesh(shockGeo, shockMat);
      shockMesh.position.y = -1.65;
      shockMesh.visible = false;
      this.scene.add(shockMesh);
      this.shockwaves.push({ mesh: shockMesh, material: shockMat, active: false });
    }

    // --- 9. ACOUSTIC FLOOR & VOLUMETRIC PARTICLES ---
    const floorGeo = new THREE.PlaneGeometry(36, 36, 48, 48);
    this.floorMaterial = createAcousticFloorMaterial(palette);
    this.floorMesh = new THREE.Mesh(floorGeo, this.floorMaterial);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.y = -2.15;
    this.scene.add(this.floorMesh);

    const partGeo = new THREE.BufferGeometry();
    const partPos = new Float32Array(PARTICLE_COUNT * 3);
    const partScale = new Float32Array(PARTICLE_COUNT);
    const partPhase = new Float32Array(PARTICLE_COUNT);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const radius = 2.0 + Math.random() * 9.8;
      const theta = Math.random() * Math.PI * 2;
      partPos[i * 3] = Math.cos(theta) * radius;
      partPos[i * 3 + 1] = (Math.random() - 0.38) * 5.4;
      partPos[i * 3 + 2] = Math.sin(theta) * radius;
      partScale[i] = 0.45 + Math.random() * 1.15;
      partPhase[i] = Math.random() * Math.PI * 2;
    }
    partGeo.setAttribute('position', new THREE.BufferAttribute(partPos, 3));
    partGeo.setAttribute('aScale', new THREE.BufferAttribute(partScale, 1));
    partGeo.setAttribute('aPhase', new THREE.BufferAttribute(partPhase, 1));
    this.particleMaterial = createHarmonicParticlesMaterial(palette);
    this.particleMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.particles = new THREE.Points(partGeo, this.particleMaterial);
    this.scene.add(this.particles);

    if (!this.isSoftwareGl && typeof this.renderer.compileAsync === 'function') {
      void this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
    }

    this.gsapCtx = gsap.context(() => {});

    this.handlePointerDownBound = (e: PointerEvent) => {
      if (e.button !== 0) return;
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
      this.pointerDownPos.time = performance.now();
    };
    this.handlePointerUpBound = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      const dt = performance.now() - this.pointerDownPos.time;
      if (dx * dx + dy * dy < 36 && dt < 320) {
        this.onPrimaryClick();
      }
    };
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDownBound);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUpBound);

    this.handleContextLostBound = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
      this.onContextLost?.(true);
    };
    this.handleContextRestoredBound = () => {
      this.onContextLost?.(false);
      this.startLoop();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestoredBound);

    this.unsubscribeActivity = subscribeAppActivity((isActive) => {
      if (!isActive) {
        this.stopLoop();
      } else if (!this.disposed) {
        this.clock.getDelta();
        this.startLoop();
      }
    });

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.triggerTrackEntrance();
    if (isAppActive()) {
      this.startLoop();
    }
  }

  private syncModeBlendsImmediate(mode: VisualizerMode): void {
    this.animState.orbitalBlend = mode === 'orbital' ? 1 : 0;
    this.animState.spectrumBlend = mode === 'spectrum' ? 1 : 0;
    this.animState.vortexBlend = mode === 'vortex' ? 1 : 0;
    this.animState.crystalBlend = mode === 'crystal' ? 1 : 0;
    this.animState.waveBlend = mode === 'wave' ? 1 : 0;
  }

  private applyInitialCameraForMode(mode: VisualizerMode): void {
    switch (mode) {
      case 'orbital':
        this.camera.position.set(0, 2.35, 7.6);
        break;
      case 'spectrum':
        this.camera.position.set(0, 1.45, 9.1);
        break;
      case 'vortex':
        this.camera.position.set(0, 1.85, 7.3);
        break;
      case 'crystal':
        this.camera.position.set(1.2, 2.1, 7.4);
        break;
      case 'wave':
        this.camera.position.set(0, 6.2, 5.4);
        break;
    }
    this.camera.lookAt(0, 0.1, 0);
  }

  public setAudioGraph(graph: VeloxAudioGraph | null): void {
    this.audioGraph = graph;
  }

  public setPlaying(playing: boolean): void {
    this.isPlaying = playing;
    if (playing) {
      this.wakeLoop();
    }
  }

  public setSensitivity(sensitivityId: SensitivityId): void {
    const found = SENSITIVITY_OPTIONS.find((s) => s.id === sensitivityId);
    if (found) {
      this.sensitivityGain = found.gain;
      this.wakeLoop();
    }
  }

  public setMode(mode: VisualizerMode): void {
    if (this.currentMode === mode) return;
    this.currentMode = mode;
    this.wakeLoop();

    const targetPos =
      mode === 'orbital'
        ? { x: 0, y: 2.35, z: 7.6 }
        : mode === 'spectrum'
          ? { x: 0, y: 1.45, z: 9.1 }
          : mode === 'vortex'
            ? { x: 0, y: 1.85, z: 7.3 }
            : mode === 'crystal'
              ? { x: 1.2, y: 2.1, z: 7.4 }
              : { x: 0, y: 6.2, z: 5.4 };

    const targetLook = mode === 'spectrum' ? { x: 0, y: 0.45, z: 0 } : { x: 0, y: 0.1, z: 0 };

    if (this.activeCameraTween) {
      this.activeCameraTween.kill();
    }

    this.orbitalGroup.visible = true;
    this.vortexGroup.visible = true;
    this.crystalGroup.visible = true;
    this.cathedralPillars.visible = true;
    this.waveRingsGroup.visible = true;

    this.gsapCtx.add(() => {
      const dur = this.reducedMotion ? 0.02 : 0.24;
      this.activeCameraTween = gsap.to(this.camera.position, {
        x: targetPos.x,
        y: targetPos.y,
        z: targetPos.z,
        duration: dur,
        ease: 'power3.out',
        onComplete: () => {
          this.activeCameraTween = null;
        },
      });
      gsap.to(this.controls.target, {
        x: targetLook.x,
        y: targetLook.y,
        z: targetLook.z,
        duration: dur,
        ease: 'power3.out',
      });
      gsap.to(this.animState, {
        orbitalBlend: mode === 'orbital' ? 1 : 0,
        spectrumBlend: mode === 'spectrum' ? 1 : 0,
        vortexBlend: mode === 'vortex' ? 1 : 0,
        crystalBlend: mode === 'crystal' ? 1 : 0,
        waveBlend: mode === 'wave' ? 1 : 0,
        duration: dur,
        ease: 'power3.out',
        onComplete: () => {
          this.orbitalGroup.visible = this.animState.orbitalBlend > 0.01;
          this.vortexGroup.visible = this.animState.vortexBlend > 0.01;
          this.crystalGroup.visible = this.animState.crystalBlend > 0.01;
          this.cathedralPillars.visible = this.animState.spectrumBlend > 0.01;
          this.waveRingsGroup.visible = this.animState.waveBlend > 0.01;
        },
      });
    });
  }

  public setPalette(paletteId: PaletteId): void {
    if (this.currentPalette === paletteId) return;
    this.currentPalette = paletteId;
    const pal = VISUALIZER_PALETTES[paletteId];
    const dur = this.reducedMotion ? 0.02 : 0.2;
    this.paletteAnimating = true;
    this.wakeLoop();

    this.gsapCtx.add(() => {
      const tweenColor = (target: THREE.Color, src: THREE.Color, onComplete?: () => void) => {
        gsap.to(target, {
          r: src.r,
          g: src.g,
          b: src.b,
          duration: dur,
          ease: 'power2.out',
          overwrite: true,
          onComplete,
        });
      };

      tweenColor(this.activePaletteColors.primary, pal.primary, () => {
        this.paletteAnimating = false;
      });
      tweenColor(this.activePaletteColors.secondary, pal.secondary);
      tweenColor(this.activePaletteColors.accent, pal.accent);
      tweenColor(this.coreUniforms.uColorA.value, pal.primary);
      tweenColor(this.coreUniforms.uColorB.value, pal.secondary);
      tweenColor(this.vortexUniforms.uColorA.value, pal.primary);
      tweenColor(this.vortexUniforms.uColorB.value, pal.secondary);
      tweenColor((this.coreMesh.material as THREE.MeshPhysicalMaterial).emissive, pal.primary);
      tweenColor((this.vortexMesh.material as THREE.MeshPhysicalMaterial).emissive, pal.primary);
      tweenColor((this.cageMesh.material as THREE.MeshBasicMaterial).color, pal.primary);
      tweenColor((this.crystalShards.material as THREE.MeshPhysicalMaterial).emissive, pal.primary);
      tweenColor((this.crystalPrism.material as THREE.MeshBasicMaterial).color, pal.accent);
      tweenColor((this.cathedralPillars.material as THREE.MeshStandardMaterial).emissive, pal.secondary);
      tweenColor((this.spectrumBars.material as THREE.MeshStandardMaterial).emissive, pal.primary);
      tweenColor((this.waveLinePrimary.material as THREE.LineBasicMaterial).color, pal.accent);
      tweenColor((this.waveLineSecondary.material as THREE.LineBasicMaterial).color, pal.secondary);
      for (let i = 0; i < this.waveRingLines.length; i++) {
        tweenColor(
          (this.waveRingLines[i].material as THREE.LineBasicMaterial).color,
          i % 2 === 0 ? pal.primary : pal.accent,
        );
      }
      tweenColor(this.floorMaterial.uniforms.uColorA.value, pal.primary);
      tweenColor(this.floorMaterial.uniforms.uColorB.value, pal.secondary);
      tweenColor(this.particleMaterial.uniforms.uColorA.value, pal.primary);
      tweenColor(this.particleMaterial.uniforms.uColorB.value, pal.accent);
      tweenColor(this.rimLight.color, pal.secondary);
      tweenColor(this.corePointLight.color, pal.primary);
      for (const sw of this.shockwaves) {
        tweenColor(sw.material.color, pal.primary);
      }
    });
  }

  public triggerTrackEntrance(): void {
    this.animState.entranceScale = 1;
    this.wakeLoop();
  }

  private spawnShockwave(strength: number): void {
    const slot = this.shockwaves.find((s) => !s.active);
    if (!slot) return;
    if (slot.active) return;
    slot.active = true;
    this.activeShockwaveCount++;
    slot.mesh.visible = true;
    slot.mesh.scale.setScalar(1);
    slot.material.opacity = Math.min(0.55, 0.24 + strength * 0.28);

    this.gsapCtx.add(() => {
      gsap.to(slot.mesh.scale, {
        x: 5.5 + strength * 2.8,
        y: 1,
        z: 5.5 + strength * 2.8,
        duration: 0.5,
        ease: 'power2.out',
      });
      gsap.to(slot.material, {
        opacity: 0,
        duration: 0.5,
        ease: 'power2.out',
        onComplete: () => {
          if (slot.active) {
            slot.active = false;
            this.activeShockwaveCount = Math.max(0, this.activeShockwaveCount - 1);
          }
          slot.mesh.visible = false;
        },
      });
    });
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.particleMaterial.uniforms.uPixelRatio.value = pixelRatio;

    this.wakeLoop();
  }

  private wakeLoop(): void {
    if (!this.disposed && isAppActive() && this.frameId === 0 && this.softwareTimerId === 0) {
      this.clock.getDelta();
      this.startLoop();
    }
  }

  private startLoop(): void {
    if (this.disposed || !isAppActive() || this.frameId !== 0 || this.softwareTimerId !== 0) return;
    this.tick();
  }

  private stopLoop(): void {
    if (this.frameId !== 0) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
    }
    if (this.softwareTimerId !== 0) {
      window.clearTimeout(this.softwareTimerId);
      this.softwareTimerId = 0;
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.softwareTimerId = window.setTimeout(() => {
        this.softwareTimerId = 0;
        cb();
      }, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed || !isAppActive()) {
        if (sync) gl.deleteSync(sync);
        this.softwareTimerId = 0;
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.softwareTimerId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.softwareTimerId = window.setTimeout(() => {
          this.softwareTimerId = 0;
          cb();
        }, 80);
      }
    };
    this.softwareTimerId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.disposed || !isAppActive()) {
      this.frameId = 0;
      return;
    }

    const delta = Math.min(0.05, this.clock.getDelta() || 0.016);
    const graphAttached = Boolean(this.audioGraph?.isAttached());

    // 1. Sample real-time audio analysis
    if (this.audioGraph && this.isPlaying) {
      this.audioGraph.getAnalysisSnapshot(this.snapshot);
    } else {
      this.snapshot.bands.fill(0);
      this.snapshot.waveform.fill(0);
      this.snapshot.bass = 0;
      this.snapshot.lowMid = 0;
      this.snapshot.mid = 0;
      this.snapshot.highMid = 0;
      this.snapshot.treble = 0;
      this.snapshot.rms = 0;
      this.snapshot.peak = 0;
      this.snapshot.centroid = 0;
      this.snapshot.transient = 0;
      this.snapshot.hasLiveSignal = false;
    }

    if (this.snapshot.sampleRate && this.snapshot.sampleRate !== this.lastSampleRate) {
      this.lastSampleRate = this.snapshot.sampleRate;
      this.onSampleRateChange?.(this.snapshot.sampleRate);
    }

    // Native desktop libmpv fallback ONLY when playing without Web Audio attachment
    const usingFallback = this.isPlaying && !graphAttached && !this.reducedMotion;
    if (usingFallback) {
      const t = this.clock.elapsedTime;
      let sum = 0;
      for (let i = 0; i < BAND_COUNT; i++) {
        const u = i / BAND_COUNT;
        const v =
          (0.45 + 0.4 * Math.sin(t * 3.8 + i * 0.3)) *
          Math.exp(-u * 0.95) *
          (0.65 + 0.35 * Math.cos(t * 2.1 - i * 0.16));
        this.snapshot.bands[i] = Math.max(0, Math.min(1, v));
        sum += v;
      }
      for (let i = 0; i < WAVE_COUNT; i++) {
        const a = (i / WAVE_COUNT) * Math.PI * 2;
        this.snapshot.waveform[i] =
          0.35 * Math.sin(a * 4 + t * 5.8) + 0.2 * Math.cos(a * 9 - t * 3.6);
      }
      this.snapshot.bass = 0.52 + 0.25 * Math.sin(t * 3.8);
      this.snapshot.lowMid = 0.42;
      this.snapshot.mid = 0.38;
      this.snapshot.highMid = 0.3;
      this.snapshot.treble = 0.24 + 0.16 * Math.cos(t * 5.4);
      this.snapshot.rms = Math.min(1, sum / BAND_COUNT);
      this.snapshot.peak = 0.65;
      this.snapshot.transient = Math.max(0, Math.sin(t * 6.8) - 0.88) * 7.5;
      this.snapshot.hasLiveSignal = true;
    }

    // 2. Determine whether audio is actively sounding (completely still when paused/silent)
    const soundActive = this.isPlaying && this.snapshot.hasLiveSignal;
    const s = this.animState;
    const actTarget = soundActive ? 1 : 0;
    const actRate = soundActive ? 75 : 14;
    s.activity += (actTarget - s.activity) * (1 - Math.exp(-actRate * delta));
    if (!soundActive && s.activity < 0.002) {
      s.activity = 0;
    }

    // Apply sensitivity gain cleanly
    const gain = this.sensitivityGain;
    const bassIn = Math.min(1.8, this.snapshot.bass * gain);
    const midIn = Math.min(1.8, this.snapshot.mid * gain);
    const trebleIn = Math.min(1.8, this.snapshot.treble * gain);
    const rmsIn = Math.min(1.8, this.snapshot.rms * gain);
    const transIn = Math.min(1.8, this.snapshot.transient * gain);

    const dampAttack = 1 - Math.exp(-95 * delta);
    const dampRelease = 1 - Math.exp(-18 * delta);
    s.bassSmooth += (bassIn - s.bassSmooth) * (bassIn > s.bassSmooth ? dampAttack : dampRelease);
    s.midSmooth += (midIn - s.midSmooth) * (midIn > s.midSmooth ? dampAttack : dampRelease);
    s.trebleSmooth += (trebleIn - s.trebleSmooth) * (trebleIn > s.trebleSmooth ? dampAttack : dampRelease);
    s.rmsSmooth += (rmsIn - s.rmsSmooth) * (rmsIn > s.rmsSmooth ? dampAttack : dampRelease);
    s.transientSmooth +=
      (transIn - s.transientSmooth) * (transIn > s.transientSmooth ? dampAttack : dampRelease);

    // Visual time ONLY advances when audio is actively playing (true stillness in silence/pause!)
    const motionMult = this.reducedMotion ? 0.08 : 1;
    this.visualTime += delta * s.activity * (0.65 + s.rmsSmooth * 0.95) * motionMult;
    const vt = this.visualTime;

    // Beat shockwave trigger
    const nowMs = performance.now();
    if (
      !this.reducedMotion &&
      soundActive &&
      transIn > 0.22 &&
      nowMs - this.lastShockwaveMs > 170
    ) {
      this.lastShockwaveMs = nowMs;
      this.spawnShockwave(Math.min(1.4, transIn));
    }

    // 3. Dynamic FOV punch on strong bass/transients (never fights user drag)
    const targetFov = 46 + (s.bassSmooth * 2.4 + s.transientSmooth * 3.0) * s.activity;
    s.fovSmooth += (targetFov - s.fovSmooth) * (1 - Math.exp(-32 * delta));
    if (Math.abs(this.camera.fov - s.fovSmooth) > 0.02) {
      this.camera.fov = s.fovSmooth;
      this.camera.updateProjectionMatrix();
    }

    this.rootGroup.scale.setScalar(s.entranceScale);
    this.corePointLight.intensity =
      0.75 + Math.min(2.2, (s.bassSmooth * 1.15 + s.transientSmooth * 0.95) * s.activity);

    // 4. Update Orbital Core Assembly (still when s.activity == 0)
    const rotGate = s.activity * motionMult;
    if (this.orbitalGroup.visible) {
      this.orbitalGroup.scale.setScalar(Math.max(0.001, s.orbitalBlend));
      this.coreUniforms.uTime.value = vt;
      this.coreUniforms.uBass.value = s.bassSmooth;
      this.coreUniforms.uMid.value = s.midSmooth;
      this.coreUniforms.uTreble.value = s.trebleSmooth;
      this.coreUniforms.uTransient.value = s.transientSmooth;
      this.coreUniforms.uActivity.value = s.activity;

      if (rotGate > 0.001) {
        this.coreMesh.rotation.y += delta * (0.35 + s.midSmooth * 1.1) * rotGate;
        this.coreMesh.rotation.x += delta * (0.16 + s.bassSmooth * 0.5) * rotGate;
        this.cageMesh.rotation.y -= delta * (0.5 + s.trebleSmooth * 1.4) * rotGate;
        this.cageMesh.rotation.z += delta * 0.25 * rotGate;

        this.gimbalRings[0].rotation.x += delta * (0.4 + s.bassSmooth * 1.2) * rotGate;
        this.gimbalRings[0].rotation.y += delta * 0.28 * rotGate;
        this.gimbalRings[1].rotation.y -= delta * (0.55 + s.midSmooth * 1.35) * rotGate;
        this.gimbalRings[1].rotation.z += delta * 0.32 * rotGate;
        this.gimbalRings[2].rotation.z -= delta * (0.7 + s.trebleSmooth * 1.6) * rotGate;
        this.gimbalRings[2].rotation.x += delta * 0.24 * rotGate;
      }

      const cageScale = 1 + (s.bassSmooth * 0.24 + s.transientSmooth * 0.2) * s.activity;
      this.cageMesh.scale.setScalar(cageScale);
      (this.cageMesh.material as THREE.MeshBasicMaterial).opacity =
        0.12 + Math.min(0.28, (0.1 + s.trebleSmooth * 0.22) * s.activity);
    }

    // 5. Update Vortex TorusKnot Assembly
    if (this.vortexGroup.visible) {
      this.vortexGroup.scale.setScalar(Math.max(0.001, s.vortexBlend));
      this.vortexUniforms.uTime.value = vt;
      this.vortexUniforms.uBass.value = s.bassSmooth;
      this.vortexUniforms.uMid.value = s.midSmooth;
      this.vortexUniforms.uTreble.value = s.trebleSmooth;
      this.vortexUniforms.uTransient.value = s.transientSmooth;
      this.vortexUniforms.uActivity.value = s.activity;

      if (rotGate > 0.001) {
        this.vortexMesh.rotation.y += delta * (0.65 + s.midSmooth * 1.45) * rotGate;
        this.vortexMesh.rotation.x += delta * (0.35 + s.bassSmooth * 0.85) * rotGate;
      }
      const knotScale = 1 + (s.bassSmooth * 0.22 + s.transientSmooth * 0.18) * s.activity;
      this.vortexMesh.scale.setScalar(knotScale);
    }

    // 6. Update Crystal Shards Assembly (48 kinetic Fibonacci octahedrons)
    const pal = this.activePaletteColors;
    if (this.crystalGroup.visible) {
      this.crystalGroup.scale.setScalar(Math.max(0.001, s.crystalBlend));
      if (rotGate > 0.001) {
        this.crystalPrism.rotation.y += delta * (0.8 + s.trebleSmooth * 1.8) * rotGate;
        this.crystalPrism.rotation.x -= delta * (0.45 + s.bassSmooth * 0.9) * rotGate;
      }
      this.crystalPrism.scale.setScalar(1 + (s.bassSmooth * 0.38 + s.transientSmooth * 0.28) * s.activity);

      for (let i = 0; i < CRYSTAL_COUNT; i++) {
        const bandIdx = Math.floor((i / CRYSTAL_COUNT) * BAND_COUNT);
        const bandVal = Math.min(1.4, this.smoothedBands[bandIdx] * gain);
        const baseR = this.crystalRadii[i];
        const burstR = baseR + (bandVal * 1.25 + s.transientSmooth * 0.65) * s.activity;

        const dx = this.crystalBaseDirs[i * 3];
        const dy = this.crystalBaseDirs[i * 3 + 1];
        const dz = this.crystalBaseDirs[i * 3 + 2];

        const spin = vt * (0.55 + (i % 4) * 0.14);
        const cosS = Math.cos(spin);
        const sinS = Math.sin(spin);
        const rx = dx * cosS - dz * sinS;
        const rz = dx * sinS + dz * cosS;

        _dummy.position.set(rx * burstR, dy * burstR, rz * burstR);
        _dummy.rotation.set(
          vt * 1.2 + i * 0.5,
          vt * 1.5 + bandVal * 1.4 * s.activity,
          i * 0.3,
        );
        const shardScale = 0.72 + (bandVal * 1.1 + s.bassSmooth * 0.45) * s.activity;
        _dummy.scale.setScalar(shardScale);
        _dummy.updateMatrix();
        this.crystalShards.setMatrixAt(i, _dummy.matrix);

        if (soundActive || this.paletteAnimating) {
          _colorOut.copy(pal.secondary).lerp(pal.primary, i / (CRYSTAL_COUNT - 1));
          if (bandVal > 0.55) {
            _colorOut.lerp(pal.accent, Math.min(0.4, (bandVal - 0.55) * 0.65));
          }
          this.crystalShards.setColorAt(i, _colorOut);
        }
      }
      this.crystalShards.instanceMatrix.needsUpdate = true;
      if ((soundActive || this.paletteAnimating) && this.crystalShards.instanceColor) {
        this.crystalShards.instanceColor.needsUpdate = true;
      }
    }

    // 7. Update Spectrum Cathedral Pillars
    if (this.cathedralPillars.visible) {
      for (let i = 0; i < PILLAR_COUNT; i++) {
        const side = i < PILLAR_COUNT / 2 ? -1 : 1;
        const idxInSide = i % (PILLAR_COUNT / 2);
        const bandVal = Math.min(1.5, this.smoothedBands[idxInSide * 6] * gain);
        const x = side * (3.6 + idxInSide * 0.95);
        const z = -3.4 + idxInSide * 0.85;
        const h = (0.35 + bandVal * 3.8 * s.activity) * s.spectrumBlend;
        _dummy.position.set(x, -2.05, z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, Math.max(0.01, h), 1);
        _dummy.updateMatrix();
        this.cathedralPillars.setMatrixAt(i, _dummy.matrix);

        if (soundActive || this.paletteAnimating) {
          _colorOut.copy(pal.secondary).lerp(pal.primary, Math.min(1, bandVal));
          this.cathedralPillars.setColorAt(i, _colorOut);
        }
      }
      this.cathedralPillars.instanceMatrix.needsUpdate = true;
      if ((soundActive || this.paletteAnimating) && this.cathedralPillars.instanceColor) {
        this.cathedralPillars.instanceColor.needsUpdate = true;
      }
    }

    // 8. Update 64-Band Morphing Spectrum Bars (Radial Crown <-> Cathedral Wall <-> Vortex Helix)
    _colorA.copy(pal.secondary);
    _colorB.copy(pal.primary);
    _capColor.copy(pal.primary).lerp(pal.accent, 0.35);
    const crownSpin = vt * 0.18;
    const bandExpUp = 1 - Math.exp(-110 * delta);
    const bandExpDown = 1 - Math.exp(-20 * delta);
    const updateColors = soundActive || this.paletteAnimating;
    const wOrb = s.orbitalBlend + s.crystalBlend + s.waveBlend;
    const wSpec = s.spectrumBlend;
    const wVort = s.vortexBlend;
    const radR = (this.currentMode === 'crystal' ? 3.05 : 2.68) + s.bassSmooth * 0.28 * s.activity;
    const invBands = 1 / BAND_COUNT;
    const invBandSpan = 1 / (BAND_COUNT - 1);

    for (let i = 0; i < BAND_COUNT; i++) {
      const target = Math.min(1.45, this.snapshot.bands[i] * gain) * s.activity;
      const prev = this.smoothedBands[i];
      const next = prev + (target - prev) * (target > prev ? bandExpUp : bandExpDown);
      this.smoothedBands[i] = next;

      const barH = 0.08 + next * 2.85;
      this.barHeights[i] = barH;

      if (barH >= this.peakHoldHeights[i]) {
        this.peakHoldHeights[i] = barH;
        this.peakHoldVel[i] = 0;
      } else {
        this.peakHoldVel[i] += 4.6 * delta;
        this.peakHoldHeights[i] = Math.max(barH, this.peakHoldHeights[i] - this.peakHoldVel[i] * delta);
      }

      // Base radial crown (Orbital / Crystal / Wave)
      const angle = i * invBands * Math.PI * 2 + crownSpin;
      const rx = Math.cos(angle) * radR;
      const rz = Math.sin(angle) * radR;
      const ry = -1.35;

      // Spectrum Cathedral wall
      const normX = i * invBandSpan - 0.5;
      const sx = normX * 10.8;
      const sz = -2.2 + normX * normX * 5.8;
      const sy = -1.65;

      // Vortex Double-Helix spiral
      const helixPair = (i & 1) === 0 ? 0 : Math.PI;
      const helixAngle = normX * Math.PI * 4.5 + vt * 0.65 + helixPair;
      const helixR = 2.15 + Math.abs(normX) * 1.15 + next * 0.35;
      const vx = Math.cos(helixAngle) * helixR;
      const vz = Math.sin(helixAngle) * helixR;
      const vy = normX * 3.1 - 0.3;

      const px = rx * wOrb + sx * wSpec + vx * wVort;
      const py = ry * wOrb + sy * wSpec + vy * wVort;
      const pz = rz * wOrb + sz * wSpec + vz * wVort;
      const rotY = (-angle + Math.PI / 2) * wOrb + (-normX * 0.45) * wSpec + (-helixAngle + Math.PI / 2) * wVort;

      _dummy.position.set(px, py, pz);
      _dummy.rotation.set(0, rotY, 0);
      _dummy.scale.set(1, barH, 1);
      _dummy.updateMatrix();
      this.spectrumBars.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(px, py + this.peakHoldHeights[i] + 0.08, pz);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      this.peakCaps.setMatrixAt(i, _dummy.matrix);

      if (updateColors) {
        _colorOut.copy(_colorA).lerp(_colorB, i * invBandSpan);
        if (next > 0.62) {
          _colorOut.lerp(pal.accent, Math.min(0.38, (next - 0.62) * 0.55));
        }
        this.spectrumBars.setColorAt(i, _colorOut);
      }
      if (this.paletteAnimating) {
        this.peakCaps.setColorAt(i, _capColor);
      }
    }
    this.spectrumBars.instanceMatrix.needsUpdate = true;
    this.peakCaps.instanceMatrix.needsUpdate = true;
    if (updateColors && this.spectrumBars.instanceColor) {
      this.spectrumBars.instanceColor.needsUpdate = true;
    }
    if (this.paletteAnimating && this.peakCaps.instanceColor) {
      this.peakCaps.instanceColor.needsUpdate = true;
    }

    // 9. Update Dual 3D Oscilloscope Ribbons (using precomputed trig tables)
    const wavePos1 = this.wavePositionsPrimary;
    const wavePos2 = this.wavePositionsSecondary;
    const baseR = 3.74 + s.bassSmooth * 0.45 * s.activity;
    const dispMult = 0.95 + s.rmsSmooth * 0.95;
    const specDispMult = 1.55 + s.rmsSmooth * 0.9;
    const sinVt2 = Math.sin(vt * 2.0) * 0.16 * s.activity;
    const cosVt2 = Math.cos(vt * 2.0) * 0.16 * s.activity;
    const sb = s.spectrumBlend;
    const invSb = 1 - sb;

    for (let i = 0; i < WAVE_COUNT; i++) {
      const wSample = this.snapshot.waveform[i] * gain * s.activity;
      const radialDisp = wSample * dispMult;
      const cosT = WAVE_COS[i];
      const sinT = WAVE_SIN[i];
      const r1 = baseR + radialDisp;
      const ox = cosT * r1;
      const oz = sinT * r1;
      // sin(theta*3 + vt*2) === sin(theta*3)*cos(vt*2) + cos(theta*3)*sin(vt*2)
      const oy = 0.08 + WAVE_SIN_3[i] * cosVt2 + WAVE_COS_3_BUF[i] * sinVt2 + wSample * 0.85;

      const sx = WAVE_NORM_X[i];
      const sy = 1.25 + wSample * specDispMult;
      const sz = -0.65;

      const idx3 = i * 3;
      wavePos1[idx3] = ox * invSb + sx * sb;
      wavePos1[idx3 + 1] = oy * invSb + sy * sb;
      wavePos1[idx3 + 2] = oz * invSb + sz * sb;

      const r2 = baseR - radialDisp * 0.72 + 0.34;
      const ox2 = cosT * r2;
      const oz2 = sinT * r2;
      const oy2 = -0.45 - wSample * 0.72;
      wavePos2[idx3] = ox2 * invSb + sx * sb;
      wavePos2[idx3 + 1] = oy2 * invSb + (sy * 0.65 - 0.35) * sb;
      wavePos2[idx3 + 2] = oz2 * invSb + (sz - 0.55) * sb;
    }
    this.waveLinePrimary.geometry.attributes.position.needsUpdate = true;
    this.waveLineSecondary.geometry.attributes.position.needsUpdate = true;

    // 10. Update Concentric Wave Ripple History Rings (O(1) reference rotation, precomputed trig)
    if (this.waveRingsGroup.visible) {
      this.waveRingsGroup.scale.setScalar(Math.max(0.001, s.waveBlend));
      if (soundActive) {
        const recycled = this.waveHistory.pop()!;
        const wf = this.snapshot.waveform;
        for (let i = 0; i < WAVE_COUNT; i++) {
          recycled[i] = wf[i] * gain;
        }
        this.waveHistory.unshift(recycled);
      }
      for (let r = 0; r < WAVE_RING_COUNT; r++) {
        const ringR = 1.65 + r * 0.92 + s.bassSmooth * 0.22 * s.activity;
        const buf = this.waveRingBuffers[r];
        const hist = this.waveHistory[r];
        const ringScale = s.activity * (1.25 - r * 0.14);
        for (let i = 0; i < WAVE_COUNT; i++) {
          const amp = hist[i] * ringScale;
          const rad = ringR + amp * 0.55;
          const idx3 = i * 3;
          buf[idx3] = WAVE_COS[i] * rad;
          buf[idx3 + 1] = -0.35 + amp * 1.15;
          buf[idx3 + 2] = WAVE_SIN[i] * rad;
        }
        this.waveRingLines[r].geometry.attributes.position.needsUpdate = true;
      }
    }

    // 11. Update Floor & Particle Uniforms
    this.floorMaterial.uniforms.uTime.value = vt;
    this.floorMaterial.uniforms.uBass.value = s.bassSmooth;
    this.floorMaterial.uniforms.uRms.value = s.rmsSmooth;
    this.floorMaterial.uniforms.uTransient.value = s.transientSmooth;
    this.floorMaterial.uniforms.uActivity.value = s.activity;

    this.particleMaterial.uniforms.uTime.value = vt;
    this.particleMaterial.uniforms.uTreble.value = s.trebleSmooth;
    this.particleMaterial.uniforms.uRms.value = s.rmsSmooth;
    this.particleMaterial.uniforms.uActivity.value = s.activity;

    // 12. OrbitControls + Direct Render (zero post-processing latency)
    const controlsMoved = this.controls.update();
    this.renderer.render(this.scene, this.camera);

    const keepRunning =
      this.isPlaying ||
      s.activity > 0 ||
      controlsMoved ||
      this.paletteAnimating ||
      Math.abs(s.entranceScale - 1) > 0.001 ||
      Math.abs(this.camera.fov - 46) > 0.02 ||
      this.activeShockwaveCount > 0 ||
      gsap.isTweening(this.animState) ||
      gsap.isTweening(this.camera.position);

    if (!keepRunning) {
      this.frameId = 0;
      return;
    }

    if (this.isSoftwareGl) {
      this.frameId = 0;
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.gsapCtx.revert();
    this.resizeObserver.disconnect();

    this.unsubscribeActivity();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDownBound);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUpBound);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);

    this.controls.dispose();
    this.envRT?.dispose();

    const disposeMat = (m: THREE.Material) => {
      const rec = m as unknown as Record<string, unknown>;
      for (const key of Object.keys(rec)) {
        const val = rec[key];
        if (val && typeof val === 'object' && 'isTexture' in val) {
          (val as THREE.Texture).dispose();
        }
      }
      m.dispose();
    };

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose();
      }
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) disposeMat(m);
        } else {
          disposeMat(obj.material);
        }
      }
    });

    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
