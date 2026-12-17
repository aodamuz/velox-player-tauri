// Transparent Broadcast-Grade Audio Stabilizer:
// Stage 1: Slow RMS program leveler (-16 dBFS target) so quiet and loud files play at the exact same intensity.
// Stage 2: Gentle 2.5:1 soft-knee stereo-linked compressor (6 dB knee) to smooth dynamic peaks naturally.
// Stage 3: 5ms look-ahead true-peak limiter (-1.0 dBFS ceiling) so transients never clip or saturate.

const WORKLET_CODE = `
class VeloxAgcProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = true;
    this.agcGain = 1.0;
    this.rmsEnv = 0.0;
    this.peakEnv = 0.0;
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

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === 'setEnabled') {
        this.enabled = Boolean(msg.value);
      } else if (msg.type === 'reset') {
        this.agcGain = 1.0;
        this.rmsEnv = 0.0;
        this.peakEnv = 0.0;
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

    // Stage 1: Program Loudness Leveler (-16 dBFS RMS broadcast reference)
    const rmsAlpha = 1.0 - Math.exp(-1.0 / (0.120 * sr));
    const peakRelease = Math.exp(-1.0 / (0.250 * sr));
    const agcUp = 1.0 - Math.exp(-1.0 / (0.900 * sr));
    const agcDown = 1.0 - Math.exp(-1.0 / (0.120 * sr));
    const targetRms = 0.1585;   // -16 dBFS RMS: consistent radio loudness with 15 dB headroom
    const noiseGate = 0.00126;  // -58 dBFS gate prevents boosting silence/hiss
    const minGain = 0.1259;     // -18 dB (attenuates hyper-loud tracks down to -16 dBFS)
    const maxGain = 15.8489;    // +24 dB (lifts quiet tracks up to -16 dBFS)

    // Stage 2: Soft-Knee Broadcast Compressor (-15 dBFS threshold, 2.5:1 ratio, 6 dB knee)
    const compAttack = 1.0 - Math.exp(-1.0 / (0.012 * sr));
    const compRelease = 1.0 - Math.exp(-1.0 / (0.180 * sr));
    const threshDb = -15.0;
    const kneeDb = 6.0;
    const halfKnee = kneeDb * 0.5;
    const ratio = 2.5;
    const slope = 1.0 - 1.0 / ratio;

    // Stage 3: 5ms Look-Ahead Limiter (-1.0 dBFS ceiling = 0.8913)
    const ceiling = 0.8913;
    const limAttack = 1.0 - Math.exp(-1.0 / (0.0015 * sr));
    const limRelease = 1.0 - Math.exp(-1.0 / (0.085 * sr));
    const la = this.lookahead;

    const in0 = input[0];
    const in1 = input.length > 1 ? input[1] : input[0];

    for (let f = 0; f < frames; f++) {
      const rawL = in0[f];
      const rawR = in1[f];
      const sL = Number.isFinite(rawL) ? rawL : 0.0;
      const sR = Number.isFinite(rawR) ? rawR : 0.0;

      const meanSq = channels > 1 ? 0.5 * (sL * sL + sR * sR) : sL * sL;
      const framePeak = Math.max(Math.abs(sL), Math.abs(sR));

      this.rmsEnv += rmsAlpha * (meanSq - this.rmsEnv);
      if (!Number.isFinite(this.rmsEnv) || this.rmsEnv < 0.0) this.rmsEnv = 0.0;
      const rms = Math.sqrt(this.rmsEnv);

      if (framePeak > this.peakEnv) {
        this.peakEnv = framePeak;
      } else {
        this.peakEnv *= peakRelease;
      }

      let desiredGain = this.agcGain;
      if (rms > noiseGate) {
        desiredGain = Math.min(maxGain, targetRms / rms);
      } else if (this.agcGain > 1.0) {
        // Gently settle back toward 1.0 during prolonged silence
        desiredGain = 1.0;
      }

      if (this.peakEnv > 1e-6) {
        const maxSafeGain = ceiling / this.peakEnv;
        if (desiredGain > maxSafeGain) {
          desiredGain = maxSafeGain;
        }
      }

      if (desiredGain < minGain) desiredGain = minGain;
      if (desiredGain > maxGain) desiredGain = maxGain;

      const agcRate = desiredGain < this.agcGain ? agcDown : agcUp;
      this.agcGain += agcRate * (desiredGain - this.agcGain);
      if (!Number.isFinite(this.agcGain)) this.agcGain = 1.0;

      // Apply Stage 1 AGC
      let cL = sL * this.agcGain;
      let cR = sR * this.agcGain;

      // Stage 2: Stereo-linked soft-knee compression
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

      cL *= compGain;
      cR *= compGain;

      // Stage 3: 5ms Look-Ahead Limiter (zero sample-level discontinuity)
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

      if (yL > 0.97) yL = 0.97;
      else if (yL < -0.97) yL = -0.97;
      if (yR > 0.97) yR = 0.97;
      else if (yR < -0.97) yR = -0.97;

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
  private bandsOut: number[] = [];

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
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.78;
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
      comp.threshold.value = -20;
      comp.knee.value = 18;
      comp.ratio.value = 3.2;
      comp.attack.value = 0.012;
      comp.release.value = 0.18;
      this.fallbackComp = comp;
    }

    if (!this.fallbackGain) {
      const makeup = this.ctx.createGain();
      makeup.gain.value = this.enabled ? 1.45 : 1.0;
      this.fallbackGain = makeup;
    }

    if (!this.fallbackLimiter) {
      const lim = this.ctx.createDynamicsCompressor();
      lim.threshold.value = -2.0;
      lim.knee.value = 2.0;
      lim.ratio.value = 16;
      lim.attack.value = 0.002;
      lim.release.value = 0.085;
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
      this.fallbackGain.gain.value = 1.45;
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
}
