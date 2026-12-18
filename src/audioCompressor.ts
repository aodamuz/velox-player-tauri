// Transparent Loudness Leveler (Zero-Saturation Volume Stabilizer):
// Stage 1: Perceptual RMS loudness leveler (-15 dBFS target) with input peak-headroom protection (-1.0 dBFS ceiling).
//          Smoothly lifts quiet audio and attenuates overly loud tracks to the same comfortable level without pumping or overdrive.
// Stage 2: 5ms look-ahead unity safety peak limiter (-0.5 dBFS ceiling = 0.944) so sudden unexpected transients never clip.

const WORKLET_CODE = `
class VeloxAgcProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.mix = 0.0;
    this.agcGain = 1.0;
    this.rmsEnv = 0.0;
    this.inPeakEnv = 0.0;
    this.hpL = 0.0;
    this.hpR = 0.0;
    this.limGain = 1.0;

    this.lookahead = 240;
    this.delayL = new Float32Array(this.lookahead);
    this.delayR = new Float32Array(this.lookahead);
    this.dqIdx = new Int32Array(this.lookahead + 1);
    this.dqVal = new Float32Array(this.lookahead + 1);
    this.dqCap = this.lookahead + 1;
    this.dqHead = 0;
    this.dqTail = 0;
    this.samplePos = 0;
    this.writeIdx = 0;
    this.lastSr = 0;

    this.hpAlpha = 0;
    this.rmsAlpha = 0;
    this.peakAttack = 0;
    this.peakRelease = 0;
    this.agcUp = 0;
    this.agcDown = 0;
    this.agcSilence = 0;
    this.limAttack = 0;
    this.limRelease = 0;
    this.mixAlpha = 0;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === 'setEnabled') {
        const next = Boolean(msg.value);
        if (next && !this.enabled) {
          this.resetFilters();
        }
        this.enabled = next;
      } else if (msg.type === 'reset') {
        this.resetFilters();
        this.mix = this.enabled ? 1.0 : 0.0;
      }
    };
  }

  resetFilters() {
    this.agcGain = 1.0;
    this.rmsEnv = 0.0;
    this.inPeakEnv = 0.0;
    this.hpL = 0.0;
    this.hpR = 0.0;
    this.limGain = 1.0;
    this.delayL.fill(0);
    this.delayR.fill(0);
    this.dqHead = 0;
    this.dqTail = 0;
    this.samplePos = 0;
    this.writeIdx = 0;
  }

  ensureLookahead(sr) {
    if (this.lastSr === sr) return;
    this.lastSr = sr;
    // 80 Hz sidechain high-pass for perceptual loudness detection (audio path remains untouched)
    this.hpAlpha = 1.0 - Math.exp((-2.0 * Math.PI * 80.0) / sr);
    this.rmsAlpha = 1.0 - Math.exp(-1.0 / (0.300 * sr));
    this.peakAttack = 1.0 - Math.exp(-1.0 / (0.002 * sr));
    this.peakRelease = 1.0 - Math.exp(-1.0 / (1.200 * sr));
    this.agcUp = 1.0 - Math.exp(-1.0 / (0.850 * sr));
    this.agcDown = 1.0 - Math.exp(-1.0 / (0.140 * sr));
    this.agcSilence = 1.0 - Math.exp(-1.0 / (4.500 * sr));
    this.limAttack = 1.0 - Math.exp(-1.0 / (0.001 * sr));
    this.limRelease = 1.0 - Math.exp(-1.0 / (0.080 * sr));
    this.mixAlpha = 1.0 - Math.exp(-1.0 / (0.035 * sr));

    const targetLen = Math.max(64, Math.min(960, Math.round(0.005 * sr)));
    if (targetLen !== this.lookahead) {
      this.lookahead = targetLen;
      this.delayL = new Float32Array(targetLen);
      this.delayR = new Float32Array(targetLen);
      this.dqCap = targetLen + 1;
      this.dqIdx = new Int32Array(this.dqCap);
      this.dqVal = new Float32Array(this.dqCap);
      this.dqHead = 0;
      this.dqTail = 0;
      this.samplePos = 0;
      this.writeIdx = 0;
    }
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) {
      return true;
    }

    const inLen = input.length;
    const outLen = output.length;
    const channels = inLen < outLen ? inLen : outLen;
    const frames = input[0].length;

    if (!this.enabled && this.mix < 1e-4) {
      this.mix = 0.0;
      for (let c = 0; c < outLen; c++) {
        const src = input[c < inLen ? c : 0];
        if (src) output[c].set(src);
      }
      return true;
    }

    const sr = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 48000;
    this.ensureLookahead(sr);

    // Stage 1: Transparent Program Loudness Leveler (-15 dBFS RMS target, -1.0 dBFS peak headroom guard)
    const hpAlpha = this.hpAlpha;
    const rmsAlpha = this.rmsAlpha;
    const peakAttack = this.peakAttack;
    const peakRelease = this.peakRelease;
    const agcUp = this.agcUp;
    const agcDown = this.agcDown;
    const agcSilence = this.agcSilence;
    const mixAlpha = this.mixAlpha;
    const targetMix = this.enabled ? 1.0 : 0.0;

    const targetRms = 0.1778;     // -15.0 dBFS RMS target (natural loudness with ~14 dB transient headroom)
    const headroomPeak = 0.8913;  // -1.0 dBFS peak ceiling so AGC never pushes transients into saturation
    const noiseGate = 0.001;      // -60.0 dBFS gate prevents pumping background noise during silence
    const minGain = 0.15;         // -16.5 dB attenuation for overly hot masters
    const maxGain = 16.0;         // +24.1 dB lift for quiet recordings

    // Stage 2: 5ms Look-Ahead Safety Peak Guard (-0.5 dBFS ceiling = 0.944)
    const ceiling = 0.944;
    const limAttack = this.limAttack;
    const limRelease = this.limRelease;
    const la = this.lookahead;
    const dqCap = this.dqCap;
    const delayL = this.delayL;
    const delayR = this.delayR;
    const dqIdx = this.dqIdx;
    const dqVal = this.dqVal;

    // Hoist state into locals for tight JIT register allocation
    let hpL = this.hpL;
    let hpR = this.hpR;
    let rmsEnv = this.rmsEnv;
    let inPeakEnv = this.inPeakEnv;
    let agcGain = this.agcGain;
    let limGain = this.limGain;
    let mix = this.mix;
    let writeIdx = this.writeIdx;
    let dqHead = this.dqHead;
    let dqTail = this.dqTail;
    let samplePos = this.samplePos;

    // Prevent int32 overflow during marathon playback (~10 hours at 48 kHz)
    if (samplePos > 0x70000000) {
      const shift = samplePos - la - 1;
      for (let i = dqHead; i !== dqTail; ) {
        dqIdx[i] -= shift;
        if (++i === dqCap) i = 0;
      }
      samplePos -= shift;
    }

    const in0 = input[0];
    const in1 = inLen > 1 ? input[1] : in0;
    const out0 = outLen >= 1 ? output[0] : null;
    const out1 = outLen >= 2 ? output[1] : null;
    const isStereo = channels > 1;

    for (let f = 0; f < frames; f++) {
      const rawL = in0[f];
      const rawR = in1[f];
      const sL = rawL - rawL === 0 ? rawL : 0.0;
      const sR = rawR - rawR === 0 ? rawR : 0.0;

      // Sidechain-only 80 Hz HPF so sub-bass rumble doesn't skew perceived loudness
      hpL += hpAlpha * (sL - hpL);
      hpR += hpAlpha * (sR - hpR);
      const detL = sL - hpL;
      const detR = sR - hpR;

      const meanSq = isStereo ? 0.5 * (detL * detL + detR * detR) : detL * detL;
      rmsEnv += rmsAlpha * (meanSq - rmsEnv);
      if (!(rmsEnv >= 0.0) || rmsEnv === Infinity) rmsEnv = 0.0;
      const rms = Math.sqrt(rmsEnv);

      const aL = sL < 0.0 ? -sL : sL;
      const aR = sR < 0.0 ? -sR : sR;
      const absIn = aL > aR ? aL : aR;
      const pkRate = absIn > inPeakEnv ? peakAttack : peakRelease;
      inPeakEnv += pkRate * (absIn - inPeakEnv);
      if (!(inPeakEnv >= 0.0) || inPeakEnv === Infinity) inPeakEnv = 0.0;

      let desiredGain = agcGain;
      let agcRate = agcUp;
      if (rms > noiseGate) {
        const rmsGain = targetRms / rms;
        const peakSafeGain = inPeakEnv > 1e-4 ? headroomPeak / inPeakEnv : maxGain;
        desiredGain = rmsGain < peakSafeGain ? rmsGain : peakSafeGain;
        if (desiredGain > maxGain) desiredGain = maxGain;
        else if (desiredGain < minGain) desiredGain = minGain;
        agcRate = desiredGain < agcGain ? agcDown : agcUp;
      } else {
        // Very gently drift back toward unity during extended silence
        desiredGain = 1.0;
        agcRate = agcSilence;
      }

      agcGain += agcRate * (desiredGain - agcGain);
      if (agcGain - agcGain !== 0) agcGain = 1.0;

      // Apply smooth loudness leveling gain (no distortion, no aggressive compression)
      const cL = sL * agcGain;
      const cR = sR * agcGain;

      // Stage 2: 5ms Look-Ahead Safety Limiter (O(1) monotone deque)
      const acL = cL < 0.0 ? -cL : cL;
      const acR = cR < 0.0 ? -cR : cR;
      const peakAfterLeveler = acL > acR ? acL : acR;
      const req = peakAfterLeveler > ceiling ? ceiling / peakAfterLeveler : 1.0;

      const outL = delayL[writeIdx];
      const outR = delayR[writeIdx];
      delayL[writeIdx] = cL;
      delayR[writeIdx] = cR;
      if (++writeIdx === la) writeIdx = 0;

      // Evict expired entries from front of monotone deque
      const minValidPos = samplePos - la;
      while (dqHead !== dqTail && dqIdx[dqHead] <= minValidPos) {
        if (++dqHead === dqCap) dqHead = 0;
      }
      // Maintain ascending req order from front to back
      while (dqHead !== dqTail) {
        const back = dqTail === 0 ? dqCap - 1 : dqTail - 1;
        if (dqVal[back] >= req) {
          dqTail = back;
        } else {
          break;
        }
      }
      dqIdx[dqTail] = samplePos;
      dqVal[dqTail] = req;
      if (++dqTail === dqCap) dqTail = 0;
      samplePos++;

      const minReq = dqVal[dqHead];
      const limAlpha = minReq < limGain ? limAttack : limRelease;
      limGain += limAlpha * (minReq - limGain);
      if (limGain - limGain !== 0) limGain = 1.0;

      let yL = outL * limGain;
      let yR = outR * limGain;

      if (yL > 0.995) yL = 0.995;
      else if (yL < -0.995) yL = -0.995;
      if (yR > 0.995) yR = 0.995;
      else if (yR < -0.995) yR = -0.995;

      mix += mixAlpha * (targetMix - mix);
      if (mix < 0.9999) {
        const invMix = 1.0 - mix;
        yL = sL * invMix + yL * mix;
        yR = sR * invMix + yR * mix;
      }

      if (out0) out0[f] = yL;
      if (out1) out1[f] = yR;
      for (let c = 2; c < outLen; c++) {
        output[c][f] = (c & 1) === 0 ? yL : yR;
      }
    }

    this.hpL = hpL;
    this.hpR = hpR;
    this.rmsEnv = rmsEnv;
    this.inPeakEnv = inPeakEnv;
    this.agcGain = agcGain;
    this.limGain = limGain;
    this.mix = mix;
    this.writeIdx = writeIdx;
    this.dqHead = dqHead;
    this.dqTail = dqTail;
    this.samplePos = samplePos;

    return true;
  }
}

registerProcessor('velox-agc-processor', VeloxAgcProcessor);
`;

export interface AudioAnalysisSnapshot {
  bands: Float32Array;
  waveform: Float32Array;
  bass: number;
  lowMid: number;
  mid: number;
  highMid: number;
  treble: number;
  rms: number;
  peak: number;
  centroid: number;
  transient: number;
  hasLiveSignal: boolean;
  sampleRate: number;
}

export function createAudioAnalysisSnapshot(bandCount = 64, waveformCount = 128): AudioAnalysisSnapshot {
  return {
    bands: new Float32Array(bandCount),
    waveform: new Float32Array(waveformCount),
    bass: 0,
    lowMid: 0,
    mid: 0,
    highMid: 0,
    treble: 0,
    rms: 0,
    peak: 0,
    centroid: 0,
    transient: 0,
    hasLiveSignal: false,
    sampleRate: 48000,
  };
}

export class VeloxAudioGraph {
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private fallbackComp: DynamicsCompressorNode | null = null;
  private fallbackGain: GainNode | null = null;
  private fallbackLimiter: DynamicsCompressorNode | null = null;
  private enabled: boolean;
  private attachedElement: HTMLMediaElement | null = null;
  private initPromise: Promise<void> | null = null;
  private workletLoaded = false;
  private workletLoadPromise: Promise<boolean> | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private timeData: Uint8Array<ArrayBuffer> | null = null;
  private prevLowEnergy = 0;
  private bandsOut: number[] = [];
  private cachedBandSr = 0;
  private cachedBandBinCount = 0;
  private cachedBandCount = 0;
  private bandB0: Uint16Array | null = null;
  private bandB1: Uint16Array | null = null;
  private bandTilt: Float32Array | null = null;
  private bassStartBin = 0;
  private bassEndBin = 0;
  private lowMidEndBin = 0;
  private midEndBin = 0;
  private highMidEndBin = 0;
  private trebleEndBin = 0;
  private idleSuspendTimer: number | null = null;
  private onError?: (error: unknown) => void;

  constructor(initialEnabled: boolean, onError?: (error: unknown) => void) {
    this.enabled = initialEnabled;
    this.onError = onError;
  }

  public setErrorHandler(onError?: (error: unknown) => void): void {
    this.onError = onError;
  }

  private clearIdleSuspendTimer(): void {
    if (this.idleSuspendTimer !== null) {
      window.clearTimeout(this.idleSuspendTimer);
      this.idleSuspendTimer = null;
    }
  }

  private createContext(): AudioContext | null {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    return new AudioCtx({ latencyHint: 'interactive' });
  }

  private prewarmWorklet(ctx: AudioContext): Promise<boolean> {
    if (this.workletLoaded) return Promise.resolve(true);
    if (!ctx.audioWorklet) return Promise.resolve(false);
    if (this.workletLoadPromise) return this.workletLoadPromise;

    const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    this.workletLoadPromise = ctx.audioWorklet
      .addModule(url)
      .then(() => {
        this.workletLoaded = true;
        return true;
      })
      .catch(() => {
        this.workletLoadPromise = null;
        return false;
      })
      .finally(() => {
        URL.revokeObjectURL(url);
      });

    return this.workletLoadPromise;
  }

  // Must be callable synchronously inside user gesture handlers (pointerdown/keydown/drop/click)
  // so browsers & WebViews unlock AudioContext and pre-compile the worklet before media playback.
  public unlock(): void {
    this.clearIdleSuspendTimer();
    if (!this.ctx) {
      this.ctx = this.createContext();
    }
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      void this.prewarmWorklet(this.ctx);
    }
  }

  public getState(): AudioContextState | 'uninitialized' {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  public async attach(element: HTMLMediaElement): Promise<void> {
    this.clearIdleSuspendTimer();
    if (this.attachedElement === element && this.ctx) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume().catch(() => {});
      }
      return;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.initInternal(element);
    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private createWorkletNode(ctx: AudioContext): AudioWorkletNode {
    const node = new AudioWorkletNode(ctx, 'velox-agc-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    node.onprocessorerror = () => {
      this.workletNode = null;
      this.setupFallbackNodes();
    };
    node.port.postMessage({ type: 'setEnabled', value: this.enabled });
    return node;
  }

  private async initInternal(element: HTMLMediaElement): Promise<void> {
    const ctx = this.ctx ?? this.createContext();
    if (!ctx) return;
    this.ctx = ctx;
    this.attachedElement = element;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    let source: MediaElementAudioSourceNode;
    try {
      source = ctx.createMediaElementSource(element);
    } catch (err) {
      this.attachedElement = null;
      this.onError?.(err);
      return;
    }
    this.source = source;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.06;
    analyser.minDecibels = -76;
    analyser.maxDecibels = -12;
    this.analyser = analyser;

    // If AudioWorklet is already pre-warmed, wire the full graph synchronously before frame 0
    if (this.workletLoaded) {
      try {
        const node = this.createWorkletNode(ctx);
        this.workletNode = node;
        source.connect(node);
        node.connect(analyser);
        analyser.connect(ctx.destination);
        return;
      } catch {
        this.workletNode = null;
      }
    }

    // Connect live direct audio path synchronously BEFORE awaiting AudioWorklet load
    // so playback never drops into silence while the module loads (or if it fails).
    source.connect(analyser);
    analyser.connect(ctx.destination);

    if (ctx.audioWorklet) {
      const ok = await this.prewarmWorklet(ctx);
      if (ok) {
        try {
          const node = this.createWorkletNode(ctx);
          this.workletNode = node;
          try {
            source.disconnect(analyser);
          } catch {
            // ignore
          }
          source.connect(node);
          node.connect(analyser);
          return;
        } catch {
          // Fall through to DynamicsCompressorNode fallback
        }
      }
    }

    this.setupFallbackNodes();
  }

  private setupFallbackNodes(): void {
    if (!this.ctx || !this.source || !this.analyser) return;

    if (!this.fallbackComp) {
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 24;
      comp.ratio.value = 2.0;
      comp.attack.value = 0.015;
      comp.release.value = 0.25;
      this.fallbackComp = comp;
    }

    if (!this.fallbackGain) {
      const makeup = this.ctx.createGain();
      makeup.gain.value = this.enabled ? 1.35 : 1.0;
      this.fallbackGain = makeup;
    }

    if (!this.fallbackLimiter) {
      const lim = this.ctx.createDynamicsCompressor();
      lim.threshold.value = -1.0;
      lim.knee.value = 0.5;
      lim.ratio.value = 20;
      lim.attack.value = 0.001;
      lim.release.value = 0.06;
      this.fallbackLimiter = lim;
    }

    this.applyFallbackBypass();
  }

  private applyFallbackBypass(): void {
    if (
      !this.ctx ||
      !this.source ||
      !this.analyser ||
      !this.fallbackComp ||
      !this.fallbackGain ||
      !this.fallbackLimiter
    ) {
      return;
    }
    try {
      this.source.disconnect();
      this.fallbackComp.disconnect();
      this.fallbackGain.disconnect();
      this.fallbackLimiter.disconnect();
    } catch {
      // ignore
    }
    if (this.enabled) {
      this.fallbackGain.gain.value = 1.35;
      this.source.connect(this.fallbackComp);
      this.fallbackComp.connect(this.fallbackGain);
      this.fallbackGain.connect(this.fallbackLimiter);
      this.fallbackLimiter.connect(this.analyser);
    } else {
      this.source.connect(this.analyser);
    }
  }

  public resume(): void {
    this.clearIdleSuspendTimer();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  public suspend(): void {
    this.clearIdleSuspendTimer();
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  public scheduleIdleSuspend(delayMs = 1500): void {
    this.clearIdleSuspendTimer();
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.idleSuspendTimer = window.setTimeout(() => {
      this.idleSuspendTimer = null;
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    }, delayMs);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'setEnabled', value: enabled });
    } else {
      this.applyFallbackBypass();
    }
  }

  public reset(): void {
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'reset' });
    }
  }

  public getFrequencyBands(count: number): number[] {
    if (this.bandsOut.length !== count) {
      this.bandsOut = new Array<number>(count).fill(0);
    }
    if (!this.analyser) {
      this.bandsOut.fill(0);
      return this.bandsOut;
    }
    const binCount = this.analyser.frequencyBinCount;
    let freqData = this.freqData;
    if (!freqData || freqData.length !== binCount) {
      freqData = new Uint8Array(binCount);
      this.freqData = freqData;
    }
    this.analyser.getByteFrequencyData(freqData);
    const step = Math.max(1, Math.floor(binCount / count));
    const inv255 = 1 / 255;
    for (let i = 0; i < count; i++) {
      const idx = i * step;
      this.bandsOut[i] = freqData[idx < binCount ? idx : binCount - 1] * inv255;
    }
    return this.bandsOut;
  }

  public getAnalysisSnapshot(out: AudioAnalysisSnapshot): void {
    const analyser = this.analyser;
    const ctx = this.ctx;
    if (!analyser || !ctx) {
      out.bands.fill(0);
      out.waveform.fill(0);
      out.bass = 0;
      out.lowMid = 0;
      out.mid = 0;
      out.highMid = 0;
      out.treble = 0;
      out.rms = 0;
      out.peak = 0;
      out.centroid = 0;
      out.transient = 0;
      out.hasLiveSignal = false;
      this.prevLowEnergy = 0;
      return;
    }

    const binCount = analyser.frequencyBinCount;
    const fftSize = analyser.fftSize;
    const sr = ctx.sampleRate || 48000;
    out.sampleRate = sr;

    let freqData = this.freqData;
    if (!freqData || freqData.length !== binCount) {
      freqData = new Uint8Array(binCount);
      this.freqData = freqData;
    }
    let timeData = this.timeData;
    if (!timeData || timeData.length !== fftSize) {
      timeData = new Uint8Array(fftSize);
      this.timeData = timeData;
    }

    analyser.getByteFrequencyData(freqData);
    analyser.getByteTimeDomainData(timeData);

    // 1. Time-domain waveform + RMS + Peak
    const inv128 = 1 / 128;
    const inv255 = 1 / 255;
    const waveform = out.waveform;
    const waveLen = waveform.length;
    const waveStep = fftSize / waveLen;
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < fftSize; i++) {
      const v = (timeData[i] - 128) * inv128;
      sumSq += v * v;
      const av = v < 0 ? -v : v;
      if (av > peak) peak = av;
    }
    for (let i = 0; i < waveLen; i++) {
      const idx = (i * waveStep) | 0;
      waveform[i] = (timeData[idx < fftSize ? idx : fftSize - 1] - 128) * inv128;
    }
    const rms = Math.min(1, Math.sqrt(sumSq / fftSize) * 2.4);
    out.rms = rms;
    out.peak = Math.min(1, peak * 1.25);

    // 2. Logarithmic perceptual frequency bands + cached 5-band bin boundaries
    const bandCount = out.bands.length;
    let bandB0 = this.bandB0;
    let bandB1 = this.bandB1;
    let bandTilt = this.bandTilt;

    if (
      this.cachedBandSr !== sr ||
      this.cachedBandBinCount !== binCount ||
      this.cachedBandCount !== bandCount ||
      !bandB0 ||
      !bandB1 ||
      !bandTilt
    ) {
      const nyquist = sr * 0.5;
      const minFreq = 28;
      const maxFreq = Math.min(18000, nyquist * 0.88);
      const hzPerBin = nyquist / binCount;
      const logRatio = maxFreq / minFreq;

      this.cachedBandSr = sr;
      this.cachedBandBinCount = binCount;
      this.cachedBandCount = bandCount;
      bandB0 = new Uint16Array(bandCount);
      bandB1 = new Uint16Array(bandCount);
      bandTilt = new Float32Array(bandCount);
      this.bandB0 = bandB0;
      this.bandB1 = bandB1;
      this.bandTilt = bandTilt;

      for (let i = 0; i < bandCount; i++) {
        const f0 = minFreq * Math.pow(logRatio, i / bandCount);
        const f1 = minFreq * Math.pow(logRatio, (i + 1) / bandCount);
        const b0 = Math.max(0, Math.min(binCount - 1, Math.floor(f0 / hzPerBin)));
        const b1 = Math.max(b0, Math.min(binCount - 1, Math.ceil(f1 / hzPerBin)));
        bandB0[i] = b0;
        bandB1[i] = b1;
        bandTilt[i] = (1 + (i / bandCount) * 0.45) * inv255;
      }

      const toBin = (hz: number) => Math.max(0, Math.min(binCount, Math.ceil(hz / hzPerBin)));
      this.bassStartBin = toBin(20);
      this.bassEndBin = toBin(160);
      this.lowMidEndBin = toBin(500);
      this.midEndBin = toBin(2000);
      this.highMidEndBin = toBin(6000);
      this.trebleEndBin = Math.min(binCount, Math.floor(maxFreq / hzPerBin) + 1);
    }

    const bands = out.bands;
    let freqSignalSum = 0;
    for (let i = 0; i < bandCount; i++) {
      const b0 = bandB0[i];
      const b1 = bandB1[i];
      let acc = 0;
      let localMax = 0;
      for (let b = b0; b <= b1; b++) {
        const raw = freqData[b];
        acc += raw;
        if (raw > localMax) localMax = raw;
      }
      if (localMax === 0) {
        bands[i] = 0;
        continue;
      }
      const count = b1 - b0 + 1;
      const rawVal = ((acc / count) * 0.35 + localMax * 0.65) * bandTilt[i];
      const val = rawVal > 1 ? 1 : Math.pow(rawVal, 1.08);
      bands[i] = val > 1 ? 1 : val;
      freqSignalSum += bands[i];
    }

    // 3. Spectral centroid & 5-band energy profile (zero per-bin frequency branches)
    let weightedBinSum = 0;
    let totalBinMag = 0;
    let bassSum = 0;
    let lowMidSum = 0;
    let midSum = 0;
    let highMidSum = 0;
    let trebleSum = 0;

    const bassStart = this.bassStartBin;
    const bassEnd = this.bassEndBin;
    const lowMidEnd = this.lowMidEndBin;
    const midEnd = this.midEndBin;
    const highMidEnd = this.highMidEndBin;
    const trebleEnd = this.trebleEndBin;

    for (let b = 0; b < binCount; b++) {
      const raw = freqData[b];
      if (raw === 0) continue;
      weightedBinSum += b * raw;
      totalBinMag += raw;
      if (b >= bassStart && b < bassEnd) bassSum += raw;
      else if (b >= bassEnd && b < lowMidEnd) lowMidSum += raw;
      else if (b >= lowMidEnd && b < midEnd) midSum += raw;
      else if (b >= midEnd && b < highMidEnd) highMidSum += raw;
      else if (b >= highMidEnd && b < trebleEnd) trebleSum += raw;
    }

    const bassCnt = bassEnd - bassStart;
    const lowMidCnt = lowMidEnd - bassEnd;
    const midCnt = midEnd - lowMidEnd;
    const highMidCnt = highMidEnd - midEnd;
    const trebleCnt = trebleEnd - highMidEnd;

    out.bass = bassCnt > 0 ? Math.min(1, (bassSum * inv255 / bassCnt) * 1.25) : 0;
    out.lowMid = lowMidCnt > 0 ? Math.min(1, (lowMidSum * inv255 / lowMidCnt) * 1.25) : 0;
    out.mid = midCnt > 0 ? Math.min(1, (midSum * inv255 / midCnt) * 1.3) : 0;
    out.highMid = highMidCnt > 0 ? Math.min(1, (highMidSum * inv255 / highMidCnt) * 1.4) : 0;
    out.treble = trebleCnt > 0 ? Math.min(1, (trebleSum * inv255 / trebleCnt) * 1.55) : 0;
    out.centroid =
      totalBinMag * inv255 > 0.01
        ? Math.min(1, weightedBinSum / totalBinMag / (binCount * 0.42))
        : 0;

    // 4. Positive low-end + mid spectral flux transient detector for crisp beat shockwaves
    const lowEnergy = out.bass * 0.68 + out.lowMid * 0.22 + out.mid * 0.1;
    const flux = lowEnergy > this.prevLowEnergy ? lowEnergy - this.prevLowEnergy : 0;
    this.prevLowEnergy = this.prevLowEnergy * 0.72 + lowEnergy * 0.28;
    out.transient = Math.min(1, flux * 6.8);

    out.hasLiveSignal = freqSignalSum / Math.max(1, bandCount) > 0.006 || rms > 0.006;
  }

  public isAttached(): boolean {
    return this.attachedElement !== null && this.analyser !== null;
  }
}
