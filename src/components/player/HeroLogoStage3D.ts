import gsap from 'gsap';
import * as THREE from 'three';
import { isAppActive, subscribeAppActivity } from '../../appActivity';
import {
  computeHeroAssemblyScale,
  computeHeroCameraDistance,
  computeHeroColorMix,
  computeHeroPhaseName,
  computeOrbitalTickScale,
  computeTickRevealFactor,
  HERO_SEQUENCE,
  HERO_TICK_COUNT,
  type HeroSequencePhase,
  VELOX_HERO_PALETTE,
} from './heroLogoMath';

export interface HeroLogoStageOptions {
  container: HTMLElement;
  logoElement?: HTMLElement | null;
  reducedMotion: boolean;
  onContextLost?: (lost: boolean) => void;
  onStatusChange?: (status: { active: boolean; phase: HeroSequencePhase }) => void;
}

const _dummy = new THREE.Object3D();
const _colorOrange = new THREE.Color(VELOX_HERO_PALETTE.orangeVivid);
const _colorAmber = new THREE.Color(VELOX_HERO_PALETTE.amberGlow);
const _colorCyan = new THREE.Color(VELOX_HERO_PALETTE.cyanVivid);
const _colorIce = new THREE.Color(VELOX_HERO_PALETTE.iceEdge);
const _colorWork = new THREE.Color();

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

/**
 * Choreographed, mouse-independent 3D hero stage for the Velox Player logo.
 *
 * Single master GSAP timeline sequence:
 *   1. Quiet delay (1.15s) on obsidian canvas
 *   2. 3 harmonic acoustic wave ribbons sweeping in energetically then stabilizing
 *   3. Luminous orbital arc sweep + 64 staggered radial ticks appearing strictly
 *      after waves stabilize
 *   4. Centered Velox logo + subtle dual-tone ambient aura appearing last
 *
 * Completely pauses rendering & timeline when desktop window or browser tab
 * moves to the background, and cleanly restarts from t=0 upon returning.
 */
export class HeroLogoStage3D {
  private container: HTMLElement;
  private logoElement: HTMLElement | null;
  private reducedMotion: boolean;
  private isSoftwareGl: boolean;
  private onContextLost?: (lost: boolean) => void;
  private onStatusChange?: (status: { active: boolean; phase: HeroSequencePhase }) => void;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private timer: THREE.Timer;

  private rootGroup: THREE.Group;
  private auraMesh: THREE.Mesh;
  private auraMaterial: THREE.ShaderMaterial;
  private ribbonMaterials: THREE.ShaderMaterial[] = [];
  private ribbonMeshes: THREE.Mesh[] = [];
  private arcMesh: THREE.Mesh;
  private arcMaterial: THREE.ShaderMaterial;
  private tickMesh: THREE.InstancedMesh;
  private tickBaseAngles: Float32Array;
  private tickBaseRadius = 2.68;

  private disposables: Array<{ dispose: () => void }> = [];

  private seqState = {
    waveReveal: 0,
    waveSettle: 0,
    arc: 0,
    aura: 0,
    logo: 0,
  };
  private introTl: gsap.core.Timeline = gsap.timeline({ paused: true });
  private gsapCtx: gsap.Context;

  private targetCameraZ = 8.2;
  private targetAssemblyScale = 1.0;

  private ambientElapsed = 0;
  private active = true;
  private lastEmittedPhase: HeroSequencePhase | null = null;
  private lastEmittedActive: boolean | null = null;
  private frameId = 0;
  private softwareTimerId = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver;
  private unsubscribeActivity: () => void;

  private handleContextLostBound: (e: Event) => void;
  private handleContextRestoredBound: () => void;

  constructor(options: HeroLogoStageOptions) {
    this.container = options.container;
    this.logoElement = options.logoElement ?? null;
    this.reducedMotion = options.reducedMotion;
    this.onContextLost = options.onContextLost;
    this.onStatusChange = options.onStatusChange;
    this.active = isAppActive();

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;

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
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(VELOX_HERO_PALETTE.obsidianHex);
    this.scene.fog = new THREE.FogExp2(VELOX_HERO_PALETTE.obsidianHex, 0.035);

    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 60);
    this.targetCameraZ = computeHeroCameraDistance(aspect);
    this.targetAssemblyScale = computeHeroAssemblyScale(aspect);
    this.camera.position.set(0, 0, this.targetCameraZ);
    this.camera.lookAt(0, 0, 0);

    this.rootGroup = new THREE.Group();
    this.rootGroup.scale.setScalar(this.targetAssemblyScale);
    this.scene.add(this.rootGroup);

    // 1. Dual Volumetric Aura Halo (blooms gently during the final logo phase)
    const auraGeo = new THREE.PlaneGeometry(16, 12, 1, 1);
    this.auraMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAura: { value: this.reducedMotion ? 1 : 0 },
        uColorWarm: { value: new THREE.Color(VELOX_HERO_PALETTE.orangeVivid) },
        uColorAmber: { value: new THREE.Color(VELOX_HERO_PALETTE.amberGlow) },
        uColorCool: { value: new THREE.Color(VELOX_HERO_PALETTE.cyanVivid) },
        uColorAzure: { value: new THREE.Color(VELOX_HERO_PALETTE.azureDeep) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uAura;
        uniform vec3 uColorWarm;
        uniform vec3 uColorAmber;
        uniform vec3 uColorCool;
        uniform vec3 uColorAzure;
        varying vec2 vUv;

        void main() {
          vec2 p = (vUv - 0.5) * vec2(2.6, 2.0);
          float driftX = sin(uTime * 0.36) * 0.06;
          float driftY = cos(uTime * 0.32) * 0.04;

          vec2 warmCenter = vec2(-0.54 + driftX, 0.05 + driftY);
          vec2 coolCenter = vec2(0.54 - driftX, -0.04 - driftY);

          float dWarm = length(p - warmCenter);
          float dCool = length(p - coolCenter);
          float dCenter = length(p);

          float warmLobe = exp(-dWarm * dWarm * 2.1) * (0.88 + 0.12 * sin(uTime * 0.8));
          float coolLobe = exp(-dCool * dCool * 2.0) * (0.88 + 0.12 * cos(uTime * 0.72 + 0.8));
          float coreHalo = exp(-dCenter * dCenter * 3.6);

          vec3 warmCol = mix(uColorWarm, uColorAmber, smoothstep(0.65, 0.0, dWarm) * 0.55);
          vec3 coolCol = mix(uColorAzure, uColorCool, smoothstep(0.75, 0.0, dCool) * 0.72);
          vec3 centerMix = mix(uColorWarm, uColorCool, smoothstep(-0.6, 0.6, p.x));

          vec3 col = warmCol * warmLobe * 0.36 + coolCol * coolLobe * 0.38 + centerMix * coreHalo * 0.14;
          float alpha = clamp((warmLobe * 0.3 + coolLobe * 0.32 + coreHalo * 0.14) * uAura, 0.0, 0.62);

          gl_FragColor = vec4(col * uAura, alpha);
        }
      `,
    });
    this.auraMesh = new THREE.Mesh(auraGeo, this.auraMaterial);
    this.auraMesh.position.z = -3.2;
    this.rootGroup.add(this.auraMesh);
    this.disposables.push(auraGeo, this.auraMaterial);

    // 2. Traveling Harmonic Acoustic Wave Ribbons (animated draw-in + stabilize)
    const ribbonConfigs = [
      { width: 14.2, height: 0.6, z: -1.45, y: 0.07, speed: 1.05, freq: 1.38, phase: 0.0, opacity: 0.66, amp: 0.52 },
      { width: 12.8, height: 0.44, z: -0.95, y: -0.12, speed: -0.84, freq: 1.88, phase: 1.7, opacity: 0.56, amp: 0.4 },
      { width: 11.4, height: 0.26, z: -0.55, y: 0.02, speed: 1.36, freq: 2.38, phase: 3.1, opacity: 0.7, amp: 0.3 },
    ];

    for (const cfg of ribbonConfigs) {
      const geo = new THREE.PlaneGeometry(cfg.width, cfg.height, 128, 1);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uWaveReveal: { value: this.reducedMotion ? 1 : 0 },
          uWaveEnergy: { value: this.reducedMotion ? 0 : 1 },
          uSpeed: { value: cfg.speed },
          uFreq: { value: cfg.freq },
          uPhase: { value: cfg.phase },
          uAmp: { value: cfg.amp },
          uOpacity: { value: cfg.opacity },
          uWarm: { value: new THREE.Color(VELOX_HERO_PALETTE.orangeVivid) },
          uAmber: { value: new THREE.Color(VELOX_HERO_PALETTE.amberGlow) },
          uCool: { value: new THREE.Color(VELOX_HERO_PALETTE.cyanVivid) },
          uIce: { value: new THREE.Color(VELOX_HERO_PALETTE.iceEdge) },
        },
        vertexShader: /* glsl */ `
          uniform float uTime;
          uniform float uWaveEnergy;
          uniform float uSpeed;
          uniform float uFreq;
          uniform float uPhase;
          uniform float uAmp;
          varying vec2 vUv;
          varying float vCrest;

          void main() {
            vUv = uv;
            vec3 pos = position;
            float nx = (uv.x - 0.5) * 2.0;
            float envelope = exp(-nx * nx * 1.15);

            // Surge strongly during reveal, then visibly damp down to a serene stabilized wave
            float ampScale = 0.62 + uWaveEnergy * 1.55;
            float freqBoost = 1.0 + uWaveEnergy * 0.42;
            float speedBoost = 1.0 + uWaveEnergy * 0.85;

            float wave = sin(pos.x * uFreq * freqBoost + uTime * uSpeed * speedBoost + uPhase) * 0.68
                       + cos(pos.x * uFreq * 2.05 * freqBoost - uTime * uSpeed * 1.3 * speedBoost + uPhase) * 0.32;
            pos.y += wave * uAmp * ampScale * envelope;
            pos.z += sin(pos.x * 0.55 - uTime * uSpeed * 0.55 + uPhase) * (0.3 + uWaveEnergy * 0.25) * envelope;
            vCrest = wave * 0.5 + 0.5;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uWaveReveal;
          uniform float uWaveEnergy;
          uniform float uOpacity;
          uniform vec3 uWarm;
          uniform vec3 uAmber;
          uniform vec3 uCool;
          uniform vec3 uIce;
          varying vec2 vUv;
          varying float vCrest;

          void main() {
            // Smooth center-outward horizontal wave reveal
            float distFromCenter = abs(vUv.x - 0.5) * 2.0;
            float revealFront = uWaveReveal * 1.18;
            float revealMask = 1.0 - smoothstep(revealFront - 0.22, revealFront, distFromCenter);
            float leadingSpark = exp(-pow((distFromCenter - (revealFront - 0.12)) * 9.0, 2.0))
                               * smoothstep(0.02, 0.2, uWaveReveal)
                               * smoothstep(1.0, 0.82, uWaveReveal);

            float edgeX = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
            float centerDist = abs(vUv.y - 0.5) * 2.0;
            float coreWidth = mix(3.4, 2.6, uWaveEnergy);
            float coreLine = pow(max(0.0, 1.0 - centerDist), coreWidth);
            float glowBand = pow(max(0.0, 1.0 - centerDist), 1.35) * (0.36 + uWaveEnergy * 0.18);

            float mixT = smoothstep(0.16, 0.84, vUv.x);
            vec3 leftCol = mix(uWarm, uAmber, vCrest * 0.62);
            vec3 rightCol = mix(uCool, uIce, vCrest * 0.55);
            vec3 col = mix(leftCol, rightCol, mixT);
            col += vec3(1.0, 0.96, 0.9) * leadingSpark * 0.55;

            float alpha = (coreLine + glowBand + leadingSpark * 0.45) * edgeX * revealMask * uOpacity;
            float calmFade = mix(0.86, 1.15, uWaveEnergy);
            gl_FragColor = vec4(col * (0.94 + coreLine * 0.52) * calmFade, alpha * step(0.001, uWaveReveal));
          }
        `,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, cfg.y, cfg.z);
      mesh.rotation.z = cfg.phase * 0.032 - 0.048;
      this.ribbonMaterials.push(mat);
      this.ribbonMeshes.push(mesh);
      this.rootGroup.add(mesh);
      this.disposables.push(geo, mat);
    }

    // 3. Dedicated Luminous Orbital Arc Ring (draws smoothly once wave stabilizes)
    const arcGeo = new THREE.PlaneGeometry(6.6, 6.6, 1, 1);
    this.arcMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uArc: { value: this.reducedMotion ? 1 : 0 },
        uWarm: { value: new THREE.Color(VELOX_HERO_PALETTE.orangeVivid) },
        uAmber: { value: new THREE.Color(VELOX_HERO_PALETTE.amberGlow) },
        uCool: { value: new THREE.Color(VELOX_HERO_PALETTE.cyanVivid) },
        uIce: { value: new THREE.Color(VELOX_HERO_PALETTE.iceEdge) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uArc;
        uniform vec3 uWarm;
        uniform vec3 uAmber;
        uniform vec3 uCool;
        uniform vec3 uIce;
        varying vec2 vUv;

        const float PI = 3.14159265359;
        const float TWO_PI = 6.28318530718;

        void main() {
          vec2 p = (vUv - 0.5) * 6.6;
          float r = length(p);

          // Main luminous arc ring sits just inside the radial ticks (2.68)
          float mainRadius = 2.48;
          float innerRadius = 2.28;
          float ringDist = abs(r - mainRadius);
          float innerDist = abs(r - innerRadius);

          float coreLine = exp(-ringDist * ringDist * 1150.0);
          float haloBand = exp(-ringDist * ringDist * 38.0) * 0.32;
          float innerHair = exp(-innerDist * innerDist * 2200.0) * 0.45;

          // Map angle so sweep starts cleanly on the left horizon (orange side) and goes clockwise
          float ang = atan(p.y, p.x); // [-PI, PI]
          float normAngle = fract((PI - ang) / TWO_PI); // 0 at left (-X), sweeps clockwise

          float sweepEdge = uArc * 1.03;
          float arcMask = 1.0 - smoothstep(sweepEdge - 0.045, sweepEdge, normAngle);
          // When arc completes, join smoothly into a continuous closed ring
          arcMask = max(arcMask, smoothstep(0.94, 1.0, uArc));

          // Radiant comet head spark along the tip while drawing
          float headDist = abs(normAngle - clamp(uArc, 0.0, 1.0));
          headDist = min(headDist, 1.0 - headDist);
          float cometFade = smoothstep(0.01, 0.1, uArc) * (1.0 - smoothstep(0.9, 1.0, uArc));
          float cometHead = exp(-headDist * headDist * 650.0) * exp(-ringDist * ringDist * 95.0) * cometFade;

          float mixT = smoothstep(-2.4, 2.4, p.x);
          float shimmer = 0.92 + 0.08 * sin(ang * 4.0 - uTime * 1.4);
          vec3 col = mix(mix(uWarm, uAmber, 0.38), mix(uCool, uIce, 0.42), mixT);
          col += mix(uAmber, uIce, mixT) * cometHead * 1.35;

          float shape = (coreLine * 0.95 + haloBand + innerHair) * arcMask + cometHead * 1.15;
          float alpha = clamp(shape * shimmer * step(0.001, uArc), 0.0, 0.92);
          gl_FragColor = vec4(col * shape * shimmer, alpha);
        }
      `,
    });
    this.arcMesh = new THREE.Mesh(arcGeo, this.arcMaterial);
    this.arcMesh.rotation.set(0.32, 0.0, -0.08);
    this.arcMesh.position.z = -0.36;
    this.rootGroup.add(this.arcMesh);
    this.disposables.push(arcGeo, this.arcMaterial);

    // 4. 64 Instanced Translucent Radial Audio-Pulse Meter Ticks (pop in behind arc sweep)
    const tickGeo = new THREE.BoxGeometry(0.032, 0.155, 0.032);
    const tickMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.tickMesh = new THREE.InstancedMesh(tickGeo, tickMat, HERO_TICK_COUNT);
    this.tickMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tickMesh.frustumCulled = false;
    this.tickBaseAngles = new Float32Array(HERO_TICK_COUNT);

    for (let i = 0; i < HERO_TICK_COUNT; i++) {
      // Order clockwise starting at left horizon (PI) so ticks chase the sweeping arc head
      const theta = Math.PI - (i / HERO_TICK_COUNT) * Math.PI * 2;
      this.tickBaseAngles[i] = theta;
      const mix = computeHeroColorMix(Math.cos(theta));
      _colorWork.copy(_colorOrange).lerp(_colorCyan, mix);
      if (Math.abs(Math.sin(theta)) > 0.72) {
        _colorWork.lerp(mix < 0.5 ? _colorAmber : _colorIce, 0.35);
      }
      this.tickMesh.setColorAt(i, _colorWork);
    }
    if (this.tickMesh.instanceColor) this.tickMesh.instanceColor.needsUpdate = true;
    this.tickMesh.rotation.set(0.32, 0.0, -0.08);
    this.tickMesh.position.z = -0.35;
    this.rootGroup.add(this.tickMesh);
    this.disposables.push(tickGeo, tickMat);

    // THREE.Timer (no deprecated THREE.Clock)
    this.timer = new THREE.Timer();
    this.timer.connect(document);

    // Single master GSAP timeline guaranteeing exact sequence and zero drift
    this.gsapCtx = gsap.context(() => {
      // Phase 1: Quiet anticipation delay [0.00 -> 1.15s]
      // Phase 2a: Waves sweep in energetically [1.15 -> 1.87s]
      this.introTl.to(
        this.seqState,
        {
          waveReveal: 1,
          duration: HERO_SEQUENCE.wavesRevealDuration,
          ease: 'power2.inOut',
        },
        HERO_SEQUENCE.wavesStart,
      );

      // Phase 2b: Waves damp and stabilize smoothly [1.75 -> 2.45s]
      this.introTl.to(
        this.seqState,
        {
          waveSettle: 1,
          duration: HERO_SEQUENCE.wavesSettleDuration,
          ease: 'power2.inOut',
        },
        HERO_SEQUENCE.wavesSettleStart,
      );

      // Phase 3: Luminous arc + staggered radial ticks [2.55 -> 3.60s] (strictly after wave settles)
      this.introTl.to(
        this.seqState,
        {
          arc: 1,
          duration: HERO_SEQUENCE.arcDuration,
          ease: 'power3.inOut',
        },
        HERO_SEQUENCE.arcStart,
      );

      // Phase 4: Logo + subtle volumetric aura [3.70 -> 4.65s] (strictly after arc completes)
      this.introTl.to(
        this.seqState,
        {
          aura: 1,
          duration: HERO_SEQUENCE.logoDuration,
          ease: 'power2.out',
        },
        HERO_SEQUENCE.logoStart,
      );
      this.introTl.to(
        this.seqState,
        {
          logo: 1,
          duration: HERO_SEQUENCE.logoDuration,
          ease: 'power3.out',
        },
        HERO_SEQUENCE.logoStart,
      );
    });

    this.handleContextLostBound = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
      this.introTl.pause();
      this.onContextLost?.(true);
    };
    this.handleContextRestoredBound = () => {
      this.onContextLost?.(false);
      if (this.active && !this.disposed && !this.reducedMotion) {
        this.restartSequence();
      }
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestoredBound);

    this.unsubscribeActivity = subscribeAppActivity((isActive) => {
      if (this.disposed) return;
      this.handleActivityChange(isActive);
    });

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    if (this.reducedMotion) {
      this.applySettledState();
      this.updateScene();
      this.renderer.render(this.scene, this.camera);
      this.emitStatus(this.active, 'idle');
      return;
    }

    // Start cleanly from t=0 when active, or remain paused at t=0 if launched in background
    this.resetSeqState();
    this.updateScene();
    this.renderer.render(this.scene, this.camera);

    if (this.active) {
      this.introTl.restart(false);
      this.emitStatus(true, 'delay');
      this.startLoop();
    } else {
      this.introTl.pause(0);
      this.emitStatus(false, 'delay');
    }
  }

  private emitStatus(active: boolean, phase: HeroSequencePhase): void {
    if (active === this.lastEmittedActive && phase === this.lastEmittedPhase) return;
    this.lastEmittedActive = active;
    this.lastEmittedPhase = phase;
    this.onStatusChange?.({ active, phase });
  }

  private resetSeqState(): void {
    this.seqState.waveReveal = 0;
    this.seqState.waveSettle = 0;
    this.seqState.arc = 0;
    this.seqState.aura = 0;
    this.seqState.logo = 0;
    this.ambientElapsed = 0;
    this.applyLogoStyles(0);
  }

  private applySettledState(): void {
    this.seqState.waveReveal = 1;
    this.seqState.waveSettle = 1;
    this.seqState.arc = 1;
    this.seqState.aura = 1;
    this.seqState.logo = 1;
    this.applyLogoStyles(1);
  }

  private applyLogoStyles(logoProgress: number): void {
    const el = this.logoElement;
    if (!el) return;
    if (logoProgress <= 0.001) {
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      el.style.transform = 'translate3d(0, 20px, 0) scale(0.9)';
      return;
    }
    if (logoProgress >= 0.999) {
      el.style.visibility = 'visible';
      el.style.opacity = '1';
      el.style.transform = 'translate3d(0, 0, 0) scale(1)';
      return;
    }
    const y = (1 - logoProgress) * 20;
    const scale = 0.9 + logoProgress * 0.1;
    el.style.visibility = 'visible';
    el.style.opacity = String(logoProgress);
    el.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
  }

  private handleActivityChange(isActive: boolean): void {
    this.active = isActive;
    if (!isActive) {
      // Immediately halt rendering & animation when moved to background
      this.stopLoop();
      this.introTl.pause();
      this.emitStatus(false, computeHeroPhaseName(this.introTl.time()));
      return;
    }

    if (this.reducedMotion) {
      this.applySettledState();
      this.updateScene();
      this.renderer.render(this.scene, this.camera);
      this.emitStatus(true, 'idle');
      return;
    }

    // Returning to active foreground: always restart sequence cleanly from the beginning
    this.restartSequence();
  }

  public restartSequence(): void {
    if (this.disposed || this.reducedMotion) return;
    this.stopLoop();
    this.resetSeqState();
    this.timer.reset();
    this.introTl.pause(0);
    this.introTl.invalidate();
    // Render clean blank frame immediately before restarting so old logo never flashes
    this.updateScene();
    this.renderer.render(this.scene, this.camera);
    this.emitStatus(true, 'delay');
    this.introTl.restart(false);
    this.startLoop();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);

    this.targetCameraZ = computeHeroCameraDistance(aspect);
    this.targetAssemblyScale = computeHeroAssemblyScale(aspect);

    this.camera.aspect = aspect;
    this.camera.position.set(0, 0, this.targetCameraZ);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);

    if (this.reducedMotion || !this.active) {
      this.updateScene();
      this.renderer.render(this.scene, this.camera);
    }
  }

  private updateScene(): void {
    const s = this.seqState;
    const elapsed = this.ambientElapsed;

    this.rootGroup.scale.setScalar(this.targetAssemblyScale);

    // Dual volumetric aura (appears smoothly with logo)
    this.auraMaterial.uniforms.uTime.value = elapsed;
    this.auraMaterial.uniforms.uAura.value = s.aura;

    // Harmonic acoustic waves (draw in energetically, then damp to stable flow)
    const waveEnergy = 1 - s.waveSettle;
    for (let i = 0; i < this.ribbonMaterials.length; i++) {
      this.ribbonMaterials[i].uniforms.uTime.value = elapsed;
      this.ribbonMaterials[i].uniforms.uWaveReveal.value = s.waveReveal;
      this.ribbonMaterials[i].uniforms.uWaveEnergy.value = waveEnergy;
    }

    // Luminous orbital arc sweep (strictly after wave stabilization)
    this.arcMaterial.uniforms.uTime.value = elapsed;
    this.arcMaterial.uniforms.uArc.value = s.arc;

    // Radial ticks follow the arc sweep sequentially
    this.tickMesh.visible = s.arc > 0.001;
    if (this.tickMesh.visible) {
      if (!this.reducedMotion) {
        this.tickMesh.rotation.z = -0.08 + elapsed * 0.04;
      }
      for (let i = 0; i < HERO_TICK_COUNT; i++) {
        const reveal = computeTickRevealFactor(i, HERO_TICK_COUNT, s.arc);
        if (reveal <= 0.001) {
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          this.tickMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const angle = this.tickBaseAngles[i];
        const pulseScale = computeOrbitalTickScale(i, HERO_TICK_COUNT, elapsed, this.reducedMotion);
        const barScale = pulseScale * reveal;
        const r = this.tickBaseRadius + barScale * 0.07 - (1 - Math.min(1, reveal)) * 0.25;
        _dummy.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0);
        _dummy.rotation.set(0, 0, angle - Math.PI * 0.5);
        _dummy.scale.set(Math.min(1, reveal), barScale, 1);
        _dummy.updateMatrix();
        this.tickMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.tickMesh.instanceMatrix.needsUpdate = true;
    }

    // Logo entrance — remains completely fixed in place after arriving
    this.applyLogoStyles(s.logo);
  }

  private startLoop(): void {
    if (this.disposed || !this.active || this.frameId !== 0 || this.softwareTimerId !== 0) return;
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
      if (this.disposed || !this.active) {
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
    if (this.disposed || !this.active) {
      this.frameId = 0;
      return;
    }

    this.timer.update();
    const delta = Math.min(0.05, this.timer.getDelta() || 0.016);
    this.ambientElapsed += delta;

    this.emitStatus(true, computeHeroPhaseName(this.introTl.time()));
    this.updateScene();
    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.unsubscribeActivity();
    this.introTl.kill();
    this.gsapCtx.revert();
    this.timer.disconnect();
    this.timer.dispose();
    this.resizeObserver.disconnect();

    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);

    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables.length = 0;
    this.ribbonMeshes.length = 0;
    this.ribbonMaterials.length = 0;

    this.scene.clear();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
