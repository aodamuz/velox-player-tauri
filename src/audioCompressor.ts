// Transparent broadband 0 dBFS Smart AGC + Soft-Knee Compressor + Brickwall Peak Limiter.
// Mirrors native/agc_mft.cpp: applies a single identical scalar gain across all channels
// simultaneously so frequency spectrum (bass/mids/highs) and stereo imaging stay unaltered.

const WORKLET_CODE = `
class VeloxAgcProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = true;
    this.agcGain = 1.0;
    this.rmsEnv = 0.0;
    this.peakEnv = 0.0;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === 'setEnabled') {
        this.enabled = Boolean(msg.value);
      } else if (msg.type === 'reset') {
        this.agcGain = 1.0;
        this.rmsEnv = 0.0;
        this.peakEnv = 0.0;
      }
    };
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
    const rmsAlpha = 1.0 - Math.exp(-1.0 / (0.020 * sr));
    const peakRelease = Math.exp(-1.0 / (0.080 * sr));
    const agcUp = 1.0 - Math.exp(-1.0 / (0.220 * sr));
    const agcDown = 1.0 - Math.exp(-1.0 / (0.015 * sr));

    const targetRms = 0.2818;   // -11 dBFS RMS target -> peaks naturally sit at ~0 dBFS
    const noiseGate = 0.00056;  // -65 dBFS gate
    const maxGain = 15.8489;    // +24 dB max automatic gain
    const ceiling = 0.9885;     // -0.1 dBFS brickwall peak ceiling

    for (let f = 0; f < frames; f++) {
      let frameSq = 0.0;
      let framePeak = 0.0;

      for (let c = 0; c < channels; c++) {
        const raw = input[c][f];
        const s = Number.isFinite(raw) ? raw : 0.0;
        frameSq += s * s;
        const a = Math.abs(s);
        if (a > framePeak) framePeak = a;
      }

      const meanSq = frameSq / channels;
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
      }

      if (this.peakEnv > 1e-6) {
        const maxSafeGain = ceiling / this.peakEnv;
        if (desiredGain > maxSafeGain) {
          desiredGain = maxSafeGain;
        }
      }

      if (desiredGain < 0.1) desiredGain = 0.1;
      if (desiredGain > maxGain) desiredGain = maxGain;

      const rate = desiredGain < this.agcGain ? agcDown : agcUp;
      this.agcGain += rate * (desiredGain - this.agcGain);
      if (!Number.isFinite(this.agcGain)) this.agcGain = 1.0;

      let finalGain = this.agcGain;
      if (framePeak * finalGain > ceiling && framePeak > 1e-7) {
        finalGain = ceiling / framePeak;
      }

      for (let c = 0; c < output.length; c++) {
        const src = input[c < input.length ? c : 0];
        const s = src && Number.isFinite(src[f]) ? src[f] : 0.0;
        let val = s * finalGain;
        if (val > 0.999) val = 0.999;
        else if (val < -0.999) val = -0.999;
        output[c][f] = val;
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
      comp.threshold.value = -24;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.005;
      comp.release.value = 0.15;
      this.fallbackComp = comp;
    }

    if (!this.fallbackGain) {
      const makeup = this.ctx.createGain();
      makeup.gain.value = this.enabled ? 2.0 : 1.0;
      this.fallbackGain = makeup;
    }

    this.applyFallbackBypass();
  }

  private applyFallbackBypass(): void {
    if (!this.ctx || !this.source || !this.analyser || !this.fallbackComp || !this.fallbackGain) {
      return;
    }
    try {
      this.source.disconnect();
      this.fallbackComp.disconnect();
      this.fallbackGain.disconnect();
    } catch {
      // ignore
    }
    if (this.enabled) {
      this.fallbackGain.gain.value = 2.0;
      this.source.connect(this.fallbackComp);
      this.fallbackComp.connect(this.fallbackGain);
      this.fallbackGain.connect(this.analyser);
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
