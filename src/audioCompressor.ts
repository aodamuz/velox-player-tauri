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
    this.minReq = 1.0;
    this.minAge = 0;

    this.lookahead = 240;
    this.delayL = new Float32Array(this.lookahead);
    this.delayR = new Float32Array(this.lookahead);
    this.reqBuf = new Float32Array(this.lookahead);
    this.reqBuf.fill(1.0);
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
    this.minReq = 1.0;
    this.minAge = 0;
    this.delayL.fill(0);
    this.delayR.fill(0);
    this.reqBuf.fill(1.0);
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
      this.reqBuf = new Float32Array(targetLen);
      this.reqBuf.fill(1.0);
      this.writeIdx = 0;
      this.minReq = 1.0;
      this.minAge = 0;
    }
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) {
      return true;
    }

    const channels = Math.min(input.length, output.length);
    const frames = input[0].length;

    if (!this.enabled && this.mix < 1e-4) {
      this.mix = 0.0;
      for (let c = 0; c < output.length; c++) {
        const src = input[c < input.length ? c : 0];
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

    const in0 = input[0];
    const in1 = input.length > 1 ? input[1] : input[0];

    for (let f = 0; f < frames; f++) {
      const rawL = in0[f];
      const rawR = in1[f];
      const sL = Number.isFinite(rawL) ? rawL : 0.0;
      const sR = Number.isFinite(rawR) ? rawR : 0.0;

      // Sidechain-only 80 Hz HPF so sub-bass rumble doesn't skew perceived loudness
      this.hpL += hpAlpha * (sL - this.hpL);
      this.hpR += hpAlpha * (sR - this.hpR);
      const detL = sL - this.hpL;
      const detR = sR - this.hpR;

      const meanSq = channels > 1 ? 0.5 * (detL * detL + detR * detR) : detL * detL;
      this.rmsEnv += rmsAlpha * (meanSq - this.rmsEnv);
      if (!Number.isFinite(this.rmsEnv) || this.rmsEnv < 0.0) this.rmsEnv = 0.0;
      const rms = Math.sqrt(this.rmsEnv);

      const absIn = Math.max(Math.abs(sL), Math.abs(sR));
      const pkRate = absIn > this.inPeakEnv ? peakAttack : peakRelease;
      this.inPeakEnv += pkRate * (absIn - this.inPeakEnv);
      if (!Number.isFinite(this.inPeakEnv) || this.inPeakEnv < 0.0) this.inPeakEnv = 0.0;

      let desiredGain = this.agcGain;
      let agcRate = agcUp;
      if (rms > noiseGate) {
        const rmsGain = targetRms / rms;
        const peakSafeGain = this.inPeakEnv > 1e-4 ? headroomPeak / this.inPeakEnv : maxGain;
        desiredGain = Math.min(maxGain, rmsGain, peakSafeGain);
        if (desiredGain < minGain) desiredGain = minGain;
        agcRate = desiredGain < this.agcGain ? agcDown : agcUp;
      } else {
        // Very gently drift back toward unity during extended silence
        desiredGain = 1.0;
        agcRate = agcSilence;
      }

      this.agcGain += agcRate * (desiredGain - this.agcGain);
      if (!Number.isFinite(this.agcGain)) this.agcGain = 1.0;

      // Apply smooth loudness leveling gain (no distortion, no aggressive compression)
      const cL = sL * this.agcGain;
      const cR = sR * this.agcGain;

      // Stage 2: 5ms Look-Ahead Safety Limiter (only touches unexpected sharp transients above -0.5 dBFS)
      const peakAfterLeveler = Math.max(Math.abs(cL), Math.abs(cR));
      const req = peakAfterLeveler > ceiling ? ceiling / peakAfterLeveler : 1.0;

      const idx = this.writeIdx;
      const outL = this.delayL[idx];
      const outR = this.delayR[idx];

      this.delayL[idx] = cL;
      this.delayR[idx] = cR;
      this.reqBuf[idx] = req;
      this.writeIdx = (idx + 1) % la;

      if (req <= this.minReq) {
        this.minReq = req;
        this.minAge = 0;
      } else {
        this.minAge++;
        if (this.minAge >= la) {
          let m = 1.0;
          let mAge = 0;
          for (let k = 0; k < la; k++) {
            const v = this.reqBuf[k];
            if (v < m) {
              m = v;
              mAge = (idx - k + la) % la;
            }
          }
          this.minReq = m;
          this.minAge = mAge;
        }
      }

      const limAlpha = this.minReq < this.limGain ? limAttack : limRelease;
      this.limGain += limAlpha * (this.minReq - this.limGain);
      if (!Number.isFinite(this.limGain)) this.limGain = 1.0;

      let yL = outL * this.limGain;
      let yR = outR * this.limGain;

      if (yL > 0.995) yL = 0.995;
      else if (yL < -0.995) yL = -0.995;
      if (yR > 0.995) yR = 0.995;
      else if (yR < -0.995) yR = -0.995;

      this.mix += mixAlpha * (targetMix - this.mix);
      if (this.mix < 0.9999) {
        const invMix = 1.0 - this.mix;
        yL = sL * invMix + yL * this.mix;
        yR = sR * invMix + yR * this.mix;
      }

      if (output.length >= 1) output[0][f] = yL;
      if (output.length >= 2) output[1][f] = yR;
      for (let c = 2; c < output.length; c++) {
        output[c][f] = (c & 1) === 0 ? yL : yR;
      }
    }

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

  constructor(initialEnabled: boolean) {
    this.enabled = initialEnabled;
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

    const source = ctx.createMediaElementSource(element);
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
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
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
    if (!this.freqData || this.freqData.length !== binCount) {
      this.freqData = new Uint8Array(binCount);
    }
    this.analyser.getByteFrequencyData(this.freqData);
    const step = Math.max(1, Math.floor(binCount / count));
    for (let i = 0; i < count; i++) {
      const idx = Math.min(binCount - 1, i * step);
      this.bandsOut[i] = this.freqData[idx] / 255;
    }
    return this.bandsOut;
  }

  public getAnalysisSnapshot(out: AudioAnalysisSnapshot): void {
    if (!this.analyser || !this.ctx) {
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

    const binCount = this.analyser.frequencyBinCount;
    const fftSize = this.analyser.fftSize;
    const sr = this.ctx.sampleRate || 48000;
    out.sampleRate = sr;

    if (!this.freqData || this.freqData.length !== binCount) {
      this.freqData = new Uint8Array(binCount);
    }
    if (!this.timeData || this.timeData.length !== fftSize) {
      this.timeData = new Uint8Array(fftSize);
    }

    this.analyser.getByteFrequencyData(this.freqData);
    this.analyser.getByteTimeDomainData(this.timeData);

    // 1. Time-domain waveform + RMS + Peak
    const waveLen = out.waveform.length;
    const waveStep = fftSize / waveLen;
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < fftSize; i++) {
      const v = (this.timeData[i] - 128) / 128;
      sumSq += v * v;
      const av = v < 0 ? -v : v;
      if (av > peak) peak = av;
    }
    for (let i = 0; i < waveLen; i++) {
      const idx = Math.min(fftSize - 1, Math.floor(i * waveStep));
      out.waveform[i] = (this.timeData[idx] - 128) / 128;
    }
    const rms = Math.min(1, Math.sqrt(sumSq / fftSize) * 2.4);
    out.rms = rms;
    out.peak = Math.min(1, peak * 1.25);

    // 2. Logarithmic perceptual frequency bands (28 Hz -> min(18000, Nyquist * 0.88))
    const nyquist = sr * 0.5;
    const minFreq = 28;
    const maxFreq = Math.min(18000, nyquist * 0.88);
    const hzPerBin = nyquist / binCount;
    const bandCount = out.bands.length;

    if (
      this.cachedBandSr !== sr ||
      this.cachedBandBinCount !== binCount ||
      this.cachedBandCount !== bandCount ||
      !this.bandB0 ||
      !this.bandB1 ||
      !this.bandTilt
    ) {
      this.cachedBandSr = sr;
      this.cachedBandBinCount = binCount;
      this.cachedBandCount = bandCount;
      this.bandB0 = new Uint16Array(bandCount);
      this.bandB1 = new Uint16Array(bandCount);
      this.bandTilt = new Float32Array(bandCount);
      const logRatio = maxFreq / minFreq;
      for (let i = 0; i < bandCount; i++) {
        const f0 = minFreq * Math.pow(logRatio, i / bandCount);
        const f1 = minFreq * Math.pow(logRatio, (i + 1) / bandCount);
        const b0 = Math.max(0, Math.min(binCount - 1, Math.floor(f0 / hzPerBin)));
        const b1 = Math.max(b0, Math.min(binCount - 1, Math.ceil(f1 / hzPerBin)));
        this.bandB0[i] = b0;
        this.bandB1[i] = b1;
        this.bandTilt[i] = 1 + (i / bandCount) * 0.45;
      }
    }

    let freqSignalSum = 0;
    let weightedBinSum = 0;
    let totalBinMag = 0;

    for (let i = 0; i < bandCount; i++) {
      const b0 = this.bandB0[i];
      const b1 = this.bandB1[i];
      const tilt = this.bandTilt[i];

      let acc = 0;
      let count = 0;
      let localMax = 0;
      for (let b = b0; b <= b1; b++) {
        const mag = this.freqData[b] / 255;
        acc += mag;
        if (mag > localMax) localMax = mag;
        count++;
      }
      // Emphasize local peaks + mild upward tilt on highs for vibrant full-spectrum response
      const rawVal = count > 0 ? (acc / count) * 0.35 + localMax * 0.65 : 0;
      const val = Math.min(1, Math.pow(rawVal * tilt, 1.08));
      out.bands[i] = val;
      freqSignalSum += val;
    }

    // 3. Spectral centroid & 5-band energy profile
    let bassSum = 0;
    let bassCnt = 0;
    let lowMidSum = 0;
    let lowMidCnt = 0;
    let midSum = 0;
    let midCnt = 0;
    let highMidSum = 0;
    let highMidCnt = 0;
    let trebleSum = 0;
    let trebleCnt = 0;

    for (let b = 0; b < binCount; b++) {
      const mag = this.freqData[b] / 255;
      const freq = b * hzPerBin;
      weightedBinSum += b * mag;
      totalBinMag += mag;

      if (freq >= 20 && freq < 160) {
        bassSum += mag;
        bassCnt++;
      } else if (freq >= 160 && freq < 500) {
        lowMidSum += mag;
        lowMidCnt++;
      } else if (freq >= 500 && freq < 2000) {
        midSum += mag;
        midCnt++;
      } else if (freq >= 2000 && freq < 6000) {
        highMidSum += mag;
        highMidCnt++;
      } else if (freq >= 6000 && freq <= maxFreq) {
        trebleSum += mag;
        trebleCnt++;
      }
    }

    out.bass = bassCnt > 0 ? Math.min(1, (bassSum / bassCnt) * 1.25) : 0;
    out.lowMid = lowMidCnt > 0 ? Math.min(1, (lowMidSum / lowMidCnt) * 1.25) : 0;
    out.mid = midCnt > 0 ? Math.min(1, (midSum / midCnt) * 1.3) : 0;
    out.highMid = highMidCnt > 0 ? Math.min(1, (highMidSum / highMidCnt) * 1.4) : 0;
    out.treble = trebleCnt > 0 ? Math.min(1, (trebleSum / trebleCnt) * 1.55) : 0;
    out.centroid = totalBinMag > 0.01 ? Math.min(1, (weightedBinSum / totalBinMag) / (binCount * 0.42)) : 0;

    // 4. Positive low-end + mid spectral flux transient detector for crisp beat shockwaves
    const lowEnergy = out.bass * 0.68 + out.lowMid * 0.22 + out.mid * 0.1;
    const flux = Math.max(0, lowEnergy - this.prevLowEnergy);
    this.prevLowEnergy = this.prevLowEnergy * 0.72 + lowEnergy * 0.28;
    out.transient = Math.min(1, flux * 6.8);

    out.hasLiveSignal = freqSignalSum / Math.max(1, bandCount) > 0.006 || rms > 0.006;
  }

  public isAttached(): boolean {
    return this.attachedElement !== null && this.analyser !== null;
  }
}
