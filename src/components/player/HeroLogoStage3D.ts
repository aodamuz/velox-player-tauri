import gsap from 'gsap';
import * as THREE from 'three';
import {
  clampParallaxOffset,
  computeHeroAssemblyScale,
  computeHeroCameraDistance,
  computeHeroColorMix,
  computeOrbitalTickScale,
  HERO_PARTICLE_COUNT,
  HERO_TICK_COUNT,
  VELOX_HERO_PALETTE,
} from './heroLogoMath';

export interface HeroLogoStageOptions {
  container: HTMLElement;
  reducedMotion: boolean;
  onContextLost?: (lost: boolean) => void;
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
 * Lightweight, luminous 3D hero backdrop built specifically for the Velox Player logo.
 * No solid opaque rings — strictly atmospheric light, energy waves, and particles:
 *  - Dual-lobe volumetric aura shader (warm orange left ↔ electric cyan right)
 *  - 3 traveling harmonic acoustic wave ribbons (custom GLSL, additive glow)
 *  - 64 instanced translucent radial audio-pulse meter ticks (single draw call)
 *  - 320 orbiting dual-tone luminous sparks (custom GLSL point sprites)
 *
 * Uses THREE.Timer (no deprecated Clock), strict isSoftwareGl pacing,
 * zero GC in render loop, and complete GPU resource disposal on unmount.
 */
export class HeroLogoStage3D {
  private container: HTMLElement;
  private reducedMotion: boolean;
  private isSoftwareGl: boolean;
  private onContextLost?: (lost: boolean) => void;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private timer: THREE.Timer;

  private rootGroup: THREE.Group;
  private auraMesh: THREE.Mesh;
  private auraMaterial: THREE.ShaderMaterial;
  private ribbonMaterials: THREE.ShaderMaterial[] = [];
  private ribbonMeshes: THREE.Mesh[] = [];
  private tickMesh: THREE.InstancedMesh;
  private tickBaseAngles: Float32Array;
  private tickBaseRadius = 2.68;
  private particles: THREE.Points;
  private particleMaterial: THREE.ShaderMaterial;

  private disposables: Array<{ dispose: () => void }> = [];

  private introState = { progress: 0 };
  private gsapCtx: gsap.Context;

  private targetCameraZ = 8.2;
  private targetAssemblyScale = 1.0;
  private pointerTarget = { x: 0, y: 0 };
  private pointerSmooth = { x: 0, y: 0 };

  private frameId = 0;
  private softwareTimerId = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver;

  private handleContextLostBound: (e: Event) => void;
  private handleContextRestoredBound: () => void;
  private handleVisibilityBound: () => void;

  constructor(options: HeroLogoStageOptions) {
    this.container = options.container;
    this.reducedMotion = options.reducedMotion;
    this.onContextLost = options.onContextLost;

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
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(VELOX_HERO_PALETTE.obsidianHex);
    this.scene.fog = new THREE.FogExp2(VELOX_HERO_PALETTE.obsidianHex, 0.04);

    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.1, 60);
    this.targetCameraZ = computeHeroCameraDistance(aspect);
    this.targetAssemblyScale = computeHeroAssemblyScale(aspect);
    this.camera.position.set(0, 0, this.targetCameraZ);
    this.camera.lookAt(0, 0, 0);

    this.rootGroup = new THREE.Group();
    this.rootGroup.scale.setScalar(this.targetAssemblyScale);
    this.scene.add(this.rootGroup);

    // 1. Dual Volumetric Aura Halo (custom GLSL, smooth warm-left / cool-right radiance)
    const auraGeo = new THREE.PlaneGeometry(16, 12, 1, 1);
    this.auraMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uIntro: { value: this.reducedMotion ? 1 : 0 },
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
        uniform float uIntro;
        uniform vec3 uColorWarm;
        uniform vec3 uColorAmber;
        uniform vec3 uColorCool;
        uniform vec3 uColorAzure;
        varying vec2 vUv;

        void main() {
          vec2 p = (vUv - 0.5) * vec2(2.6, 2.0);
          float driftX = sin(uTime * 0.42) * 0.08;
          float driftY = cos(uTime * 0.36) * 0.05;

          vec2 warmCenter = vec2(-0.56 + driftX, 0.06 + driftY);
          vec2 coolCenter = vec2(0.56 - driftX, -0.05 - driftY);

          float dWarm = length(p - warmCenter);
          float dCool = length(p - coolCenter);
          float dCenter = length(p);

          float warmLobe = exp(-dWarm * dWarm * 2.05) * (0.85 + 0.15 * sin(uTime * 0.9));
          float coolLobe = exp(-dCool * dCool * 1.95) * (0.85 + 0.15 * cos(uTime * 0.8 + 0.8));
          float coreHalo = exp(-dCenter * dCenter * 3.5);

          vec3 warmCol = mix(uColorWarm, uColorAmber, smoothstep(0.65, 0.0, dWarm) * 0.58);
          vec3 coolCol = mix(uColorAzure, uColorCool, smoothstep(0.75, 0.0, dCool) * 0.74);
          vec3 centerMix = mix(uColorWarm, uColorCool, smoothstep(-0.6, 0.6, p.x));

          vec3 col = warmCol * warmLobe * 0.38 + coolCol * coolLobe * 0.40 + centerMix * coreHalo * 0.16;
          float alpha = clamp((warmLobe * 0.32 + coolLobe * 0.34 + coreHalo * 0.16) * uIntro, 0.0, 0.68);

          gl_FragColor = vec4(col * uIntro, alpha);
        }
      `,
    });
    this.auraMesh = new THREE.Mesh(auraGeo, this.auraMaterial);
    this.auraMesh.position.z = -3.2;
    this.rootGroup.add(this.auraMesh);
    this.disposables.push(auraGeo, this.auraMaterial);

    // 2. Traveling Harmonic Acoustic Wave Ribbons (left orange → right cyan)
    const ribbonConfigs = [
      { width: 14.0, height: 0.62, z: -1.45, y: 0.08, speed: 1.05, freq: 1.35, phase: 0.0, opacity: 0.64, amp: 0.52 },
      { width: 12.6, height: 0.46, z: -0.95, y: -0.14, speed: -0.82, freq: 1.85, phase: 1.7, opacity: 0.54, amp: 0.39 },
      { width: 11.2, height: 0.28, z: -0.55, y: 0.02, speed: 1.42, freq: 2.35, phase: 3.1, opacity: 0.68, amp: 0.30 },
    ];

    for (const cfg of ribbonConfigs) {
      const geo = new THREE.PlaneGeometry(cfg.width, cfg.height, 96, 1);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uIntro: { value: this.reducedMotion ? 1 : 0 },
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
            float envelope = exp(-nx * nx * 1.1);
            float wave = sin(pos.x * uFreq + uTime * uSpeed + uPhase) * 0.68
                       + cos(pos.x * uFreq * 2.1 - uTime * uSpeed * 1.35 + uPhase) * 0.32;
            pos.y += wave * uAmp * envelope;
            pos.z += sin(pos.x * 0.55 - uTime * uSpeed * 0.65 + uPhase) * 0.42 * envelope;
            vCrest = wave * 0.5 + 0.5;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uIntro;
          uniform float uOpacity;
          uniform vec3 uWarm;
          uniform vec3 uAmber;
          uniform vec3 uCool;
          uniform vec3 uIce;
          varying vec2 vUv;
          varying float vCrest;

          void main() {
            float edgeX = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
            float centerDist = abs(vUv.y - 0.5) * 2.0;
            float coreLine = pow(max(0.0, 1.0 - centerDist), 3.1);
            float glowBand = pow(max(0.0, 1.0 - centerDist), 1.35) * 0.45;

            float mixT = smoothstep(0.18, 0.82, vUv.x);
            vec3 leftCol = mix(uWarm, uAmber, vCrest * 0.65);
            vec3 rightCol = mix(uCool, uIce, vCrest * 0.52);
            vec3 col = mix(leftCol, rightCol, mixT);

            float alpha = (coreLine + glowBand) * edgeX * uOpacity * uIntro;
            gl_FragColor = vec4(col * (0.98 + coreLine * 0.58), alpha);
          }
        `,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, cfg.y, cfg.z);
      mesh.rotation.z = cfg.phase * 0.04 - 0.06;
      this.ribbonMaterials.push(mat);
      this.ribbonMeshes.push(mesh);
      this.rootGroup.add(mesh);
      this.disposables.push(geo, mat);
    }

    // 3. 64 Instanced Translucent Radial Audio-Pulse Meter Ticks (single draw call)
    const tickGeo = new THREE.BoxGeometry(0.036, 0.16, 0.036);
    const tickMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.tickMesh = new THREE.InstancedMesh(tickGeo, tickMat, HERO_TICK_COUNT);
    this.tickMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tickMesh.frustumCulled = false;
    this.tickBaseAngles = new Float32Array(HERO_TICK_COUNT);

    for (let i = 0; i < HERO_TICK_COUNT; i++) {
      const theta = (i / HERO_TICK_COUNT) * Math.PI * 2;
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

    // 4. 320 Orbiting Dual-Tone Luminous Sparks (custom GLSL point sprite shader)
    const partGeo = new THREE.BufferGeometry();
    const partPos = new Float32Array(HERO_PARTICLE_COUNT * 3);
    const partScale = new Float32Array(HERO_PARTICLE_COUNT);
    const partPhase = new Float32Array(HERO_PARTICLE_COUNT);
    const partTone = new Float32Array(HERO_PARTICLE_COUNT);

    for (let i = 0; i < HERO_PARTICLE_COUNT; i++) {
      // Deterministic golden-ratio spiral scatter for balanced beauty on every load
      const u = (i + 0.5) / HERO_PARTICLE_COUNT;
      const angle = i * 2.399963229728653 + u * 0.4;
      const radius = 1.65 + Math.pow((i * 0.6180339887) % 1, 0.72) * 4.5;
      const x = Math.cos(angle) * radius;
      const y = (((i * 0.7548776662) % 1) - 0.5) * 4.8;
      const z = Math.sin(angle) * radius * 0.65 - 0.9;
      partPos[i * 3] = x;
      partPos[i * 3 + 1] = y;
      partPos[i * 3 + 2] = z;
      partScale[i] = 0.65 + ((i * 0.38196601) % 1) * 1.45;
      partPhase[i] = u * Math.PI * 2;
      partTone[i] = computeHeroColorMix(x / Math.max(1.0, radius));
    }

    partGeo.setAttribute('position', new THREE.BufferAttribute(partPos, 3));
    partGeo.setAttribute('aScale', new THREE.BufferAttribute(partScale, 1));
    partGeo.setAttribute('aPhase', new THREE.BufferAttribute(partPhase, 1));
    partGeo.setAttribute('aTone', new THREE.BufferAttribute(partTone, 1));

    this.particleMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uIntro: { value: this.reducedMotion ? 1 : 0 },
        uPixelRatio: { value: pixelRatio },
        uWarm: { value: new THREE.Color(VELOX_HERO_PALETTE.orangeVivid) },
        uAmber: { value: new THREE.Color(VELOX_HERO_PALETTE.amberGlow) },
        uCool: { value: new THREE.Color(VELOX_HERO_PALETTE.cyanVivid) },
        uIce: { value: new THREE.Color(VELOX_HERO_PALETTE.iceEdge) },
      },
      vertexShader: /* glsl */ `
        attribute float aScale;
        attribute float aPhase;
        attribute float aTone;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vTone;
        varying float vAlpha;

        void main() {
          vec3 pos = position;
          float orbit = uTime * (0.06 + aScale * 0.042);
          float c = cos(orbit);
          float s = sin(orbit);
          vec2 rotatedXZ = vec2(pos.x * c - pos.z * s, pos.x * s + pos.z * c);
          pos.x = rotatedXZ.x;
          pos.z = rotatedXZ.y;
          pos.y += sin(uTime * 0.72 + aPhase * 3.0) * 0.28;

          vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          float depthFade = smoothstep(-14.0, -3.0, mvPosition.z);
          gl_PointSize = aScale * 34.0 * uPixelRatio * (1.0 / max(1.5, -mvPosition.z));
          vTone = aTone;
          vAlpha = (0.38 + 0.48 * (sin(uTime * 1.45 + aPhase * 5.0) * 0.5 + 0.5)) * depthFade;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uIntro;
        uniform vec3 uWarm;
        uniform vec3 uAmber;
        uniform vec3 uCool;
        uniform vec3 uIce;
        varying float vTone;
        varying float vAlpha;

        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          float core = pow(max(0.0, 1.0 - d * 2.0), 2.1);
          vec3 warmC = mix(uWarm, uAmber, core * 0.62);
          vec3 coolC = mix(uCool, uIce, core * 0.62);
          vec3 col = mix(warmC, coolC, vTone);
          gl_FragColor = vec4(col, core * vAlpha * uIntro);
        }
      `,
    });

    this.particles = new THREE.Points(partGeo, this.particleMaterial);
    this.rootGroup.add(this.particles);
    this.disposables.push(partGeo, this.particleMaterial);

    // THREE.Timer (replaces deprecated THREE.Clock in Three.js r183+)
    this.timer = new THREE.Timer();
    this.timer.connect(document);

    this.gsapCtx = gsap.context(() => {
      if (this.reducedMotion) {
        this.introState.progress = 1;
      } else {
        gsap.to(this.introState, {
          progress: 1,
          duration: 1.15,
          ease: 'power3.out',
        });
      }
    });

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

    this.handleVisibilityBound = () => {
      if (document.hidden) {
        this.stopLoop();
      } else if (!this.disposed) {
        this.timer.reset();
        this.startLoop();
      }
    };
    document.addEventListener('visibilitychange', this.handleVisibilityBound);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    // Prime initial tick matrices immediately so frame 0 is already balanced
    this.updateScene(0, 0.016);
    this.renderer.render(this.scene, this.camera);

    if (!this.reducedMotion) {
      this.startLoop();
    }
  }

  public setPointer(normX: number, normY: number): void {
    this.pointerTarget.x = clampParallaxOffset(normX, 1);
    this.pointerTarget.y = clampParallaxOffset(normY, 1);
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    const pixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);

    this.targetCameraZ = computeHeroCameraDistance(aspect);
    this.targetAssemblyScale = computeHeroAssemblyScale(aspect);

    this.camera.aspect = aspect;
    this.camera.position.z = this.targetCameraZ;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.particleMaterial.uniforms.uPixelRatio.value = pixelRatio;

    if (this.reducedMotion) {
      this.updateScene(0, 0.016);
      this.renderer.render(this.scene, this.camera);
    }
  }

  private updateScene(elapsed: number, delta: number): void {
    const intro = this.introState.progress;
    const introScale = 0.72 + intro * 0.28;
    this.rootGroup.scale.setScalar(this.targetAssemblyScale * introScale);

    // Damped interactive parallax (zero React renders)
    if (!this.reducedMotion) {
      this.pointerSmooth.x = THREE.MathUtils.damp(this.pointerSmooth.x, this.pointerTarget.x, 4.2, delta);
      this.pointerSmooth.y = THREE.MathUtils.damp(this.pointerSmooth.y, this.pointerTarget.y, 4.2, delta);
      this.camera.position.x = this.pointerSmooth.x * 0.55;
      this.camera.position.y = this.pointerSmooth.y * 0.35;
      this.camera.lookAt(0, 0, 0);
    }

    // Update shaders
    this.auraMaterial.uniforms.uTime.value = elapsed;
    this.auraMaterial.uniforms.uIntro.value = intro;

    for (let i = 0; i < this.ribbonMaterials.length; i++) {
      this.ribbonMaterials[i].uniforms.uTime.value = elapsed;
      this.ribbonMaterials[i].uniforms.uIntro.value = intro;
    }

    this.particleMaterial.uniforms.uTime.value = elapsed;
    this.particleMaterial.uniforms.uIntro.value = intro;

    if (!this.reducedMotion) {
      this.tickMesh.rotation.z = -0.08 + elapsed * 0.06;
    }

    // Update 64 instanced radial harmonic ticks
    for (let i = 0; i < HERO_TICK_COUNT; i++) {
      const angle = this.tickBaseAngles[i];
      const barScale = computeOrbitalTickScale(i, HERO_TICK_COUNT, elapsed, this.reducedMotion);
      const r = this.tickBaseRadius + barScale * 0.08;
      _dummy.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0);
      _dummy.rotation.set(0, 0, angle - Math.PI * 0.5);
      _dummy.scale.set(1, barScale, 1);
      _dummy.updateMatrix();
      this.tickMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.tickMesh.instanceMatrix.needsUpdate = true;
  }

  private startLoop(): void {
    if (this.disposed || this.frameId !== 0 || this.softwareTimerId !== 0) return;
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
      if (this.disposed || document.hidden) {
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
    if (this.disposed || document.hidden) {
      this.frameId = 0;
      return;
    }

    this.timer.update();
    const delta = Math.min(0.05, this.timer.getDelta() || 0.016);
    const elapsed = this.timer.getElapsed();

    this.updateScene(elapsed, delta);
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
    this.gsapCtx.revert();
    this.timer.disconnect();
    this.timer.dispose();
    this.resizeObserver.disconnect();

    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityBound);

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
