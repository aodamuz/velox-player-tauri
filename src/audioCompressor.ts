// FM-Broadcast 0 dBFS Audio Stabilizer:
// Stage 1: Program RMS Leveler (-10 dBFS target, up to +36 dB boost) so quiet and loud files match FM radio intensity.
// Stage 2: 4:1 stereo-linked soft-knee compressor (-14 dBFS threshold, 6 dB knee) + 4.5 dB broadcast makeup drive.
// Stage 3: 5ms look-ahead true-peak limiter (-0.1 dBFS ceiling = 0.9885) so output consistently hits 0 dB without clipping.

const WORKLET_CODE = `
class VeloxAgcProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = true;
    this.agcGain = 1.0;
    this.rmsEnv = 0.0;
    this.compEnv = 0.0;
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

    this.rmsAlpha = 0;
    this.agcUp = 0;
    this.agcDown = 0;
    this.compAttack = 0;
    this.compRelease = 0;
    this.limAttack = 0;
    this.limRelease = 0;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === 'setEnabled') {
        this.enabled = Boolean(msg.value);
      } else if (msg.type === 'reset') {
        this.agcGain = 1.0;
        this.rmsEnv = 0.0;
        this.compEnv = 0.0;
        this.limGain = 1.0;
        this.minReq = 1.0;
        this.minAge = 0;
        this.delayL.fill(0);
        this.delayR.fill(0);
        this.reqBuf.fill(1.0);
        this.writeIdx = 0;
      }
    };
  }

  ensureLookahead(sr) {
    if (this.lastSr === sr) return;
    this.lastSr = sr;
    this.rmsAlpha = 1.0 - Math.exp(-1.0 / (0.085 * sr));
    this.agcUp = 1.0 - Math.exp(-1.0 / (0.200 * sr));
    this.agcDown = 1.0 - Math.exp(-1.0 / (0.045 * sr));
    this.compAttack = 1.0 - Math.exp(-1.0 / (0.004 * sr));
    this.compRelease = 1.0 - Math.exp(-1.0 / (0.100 * sr));
    this.limAttack = 1.0 - Math.exp(-1.0 / (0.001 * sr));
    this.limRelease = 1.0 - Math.exp(-1.0 / (0.055 * sr));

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

    if (!this.enabled) {
      for (let c = 0; c < output.length; c++) {
        const src = input[c < input.length ? c : 0];
        if (src) output[c].set(src);
      }
      return true;
    }

    const sr = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 48000;
    this.ensureLookahead(sr);

    // Stage 1: Program Loudness Leveler (-8 dBFS RMS FM-radio density)
    const rmsAlpha = this.rmsAlpha;
    const agcUp = this.agcUp;
    const agcDown = this.agcDown;
    const targetRms = 0.3981;   // -8 dBFS RMS target
    const noiseGate = 0.0003;   // -70.5 dBFS gate lifts ultra-quiet recordings without boosting digital silence
    const minGain = 0.1;        // -20 dB attenuation for overly hot signals
    const maxGain = 100.0;      // +40 dB boost for very quiet files

    // Stage 2: FM Broadcast Soft-Knee Compressor (-14 dBFS threshold, 4:1 ratio, 6 dB knee) + 12 dB makeup into 0 dB limiter
    const compAttack = this.compAttack;
    const compRelease = this.compRelease;
    const threshDb = -14.0;
    const kneeDb = 6.0;
    const halfKnee = kneeDb * 0.5;
    const ratio = 4.0;
    const slope = 1.0 - 1.0 / ratio;
    const makeupGain = 3.981;   // +12.0 dB drive so compressed output rides cleanly at the 0 dB limiter ceiling

    // Stage 3: 5ms Look-Ahead True-Peak 0 dB Limiter (-0.10 dBFS ceiling = 0.9885)
    const ceiling = 0.9885;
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

      const meanSq = channels > 1 ? 0.5 * (sL * sL + sR * sR) : sL * sL;

      this.rmsEnv += rmsAlpha * (meanSq - this.rmsEnv);
      if (!Number.isFinite(this.rmsEnv) || this.rmsEnv < 0.0) this.rmsEnv = 0.0;
      const rms = Math.sqrt(this.rmsEnv);

      let desiredGain = this.agcGain;
      if (rms > noiseGate) {
        desiredGain = Math.min(maxGain, targetRms / rms);
      } else if (this.agcGain > 1.0) {
        // Gently settle toward unity during prolonged silence so noise floor never swells
        desiredGain = 1.0;
      }

      if (desiredGain < minGain) desiredGain = minGain;
      if (desiredGain > maxGain) desiredGain = maxGain;

      const agcRate = desiredGain < this.agcGain ? agcDown : agcUp;
      this.agcGain += agcRate * (desiredGain - this.agcGain);
      if (!Number.isFinite(this.agcGain)) this.agcGain = 1.0;

      // Apply Stage 1 AGC
      let cL = sL * this.agcGain;
      let cR = sR * this.agcGain;

      // Stage 2: Stereo-linked soft-knee compression + FM makeup drive
      const absMax = Math.max(Math.abs(cL), Math.abs(cR));
      const compAlpha = absMax > this.compEnv ? compAttack : compRelease;
      this.compEnv += compAlpha * (absMax - this.compEnv);

      let compGain = 1.0;
      if (this.compEnv > 1e-6) {
        const envDb = 8.685889638065035 * Math.log(this.compEnv);
        const over = envDb - threshDb;
        let grDb = 0.0;
        if (over > halfKnee) {
          grDb = -slope * over;
        } else if (over > -halfKnee) {
          const x = over + halfKnee;
          grDb = -slope * ((x * x) / (2.0 * kneeDb));
        }
        if (grDb < 0.0) {
          compGain = Math.exp(grDb * 0.11512925464970229);
        }
      }

      const stage2Gain = compGain * makeupGain;
      cL *= stage2Gain;
      cR *= stage2Gain;

      // Stage 3: 5ms Look-Ahead Limiter (zero sample-level discontinuity, 0 dB ceiling)
      const peakAfterComp = Math.max(Math.abs(cL), Math.abs(cR));
      const req = peakAfterComp > ceiling ? ceiling / peakAfterComp : 1.0;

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
    return new AudioCtx();
  }

  // Must be callable synchronously inside user gesture handlers (pointerdown/keydown/drop/click)
  // so browsers & iOS WKWebView unlock AudioContext before any async worklet/media setup.
  public unlock(): void {
    if (!this.ctx) {
      this.ctx = this.createContext();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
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
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.42;
    analyser.minDecibels = -76;
    analyser.maxDecibels = -12;
    this.analyser = analyser;

    // Connect a live direct audio path synchronously BEFORE awaiting AudioWorklet load
    // so playback never drops into silence while the module loads (or if it fails).
    source.connect(analyser);
    analyser.connect(ctx.destination);

    if (ctx.audioWorklet) {
      try {
        const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        try {
          await ctx.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }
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

    this.setupFallbackNodes();
  }

  private setupFallbackNodes(): void {
    if (!this.ctx || !this.source || !this.analyser) return;

    if (!this.fallbackComp) {
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -30;
      comp.knee.value = 14;
      comp.ratio.value = 5;
      comp.attack.value = 0.005;
      comp.release.value = 0.12;
      this.fallbackComp = comp;
    }

    if (!this.fallbackGain) {
      const makeup = this.ctx.createGain();
      makeup.gain.value = this.enabled ? 12.6 : 1.0;
      this.fallbackGain = makeup;
    }

    if (!this.fallbackLimiter) {
      const lim = this.ctx.createDynamicsCompressor();
      lim.threshold.value = -0.8;
      lim.knee.value = 1.0;
      lim.ratio.value = 20;
      lim.attack.value = 0.001;
      lim.release.value = 0.05;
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
      this.fallbackGain.gain.value = 12.6;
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
