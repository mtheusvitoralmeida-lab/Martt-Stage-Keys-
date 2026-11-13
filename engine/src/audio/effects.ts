/**
 * Cadeia de efeitos real (Web Audio): BAND EQ de 3 bandas, COMPRESSOR com
 * medição de redução de ganho, REVERB por convolução com impulso gerado,
 * DELAY (com ping-pong) e CHORUS modulado.
 */

import type { ChorusState, CompState, CreativeFxState, DelayState, EqState, ReverbState } from "../types";

export interface GainReductionMeter {
  input: AnalyserNode;
  output: AnalyserNode;
}

function makeImpulse(ctx: BaseAudioContext, size: number, decay: number, damp: number): AudioBuffer {
  const seconds = Math.max(0.25, Math.min(6, 0.35 + size * 3.2));
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    let lp = 0;
    const dampCoef = Math.max(0.02, Math.min(0.98, 0.92 - damp * 0.85));
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const noise = Math.random() * 2 - 1;
      lp = noise * (1 - dampCoef) + lp * dampCoef;
      data[i] = lp * Math.pow(1 - t, Math.max(0.4, 3.2 * decay));
    }
    // pequeno pre-delay estéreo para dar largura
    if (c === 1) {
      const shift = Math.floor(ctx.sampleRate * 0.011);
      for (let i = len - 1; i >= shift; i--) data[i] = data[i - shift];
      for (let i = 0; i < shift; i++) data[i] = 0;
    }
  }
  return buf;
}

/** Equalizador de 3 bandas com frequências ajustáveis. */
export class BandEq {
  readonly input: GainNode;
  readonly output: GainNode;
  private low: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;
  private state: EqState = {
    on: true,
    low: 0,
    lowFc: 180,
    mid: 0,
    midFc: 1000,
    midQ: 1,
    high: 0,
    highFc: 4200,
  };

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.low = ctx.createBiquadFilter();
    this.low.type = "lowshelf";
    this.mid = ctx.createBiquadFilter();
    this.mid.type = "peaking";
    this.high = ctx.createBiquadFilter();
    this.high.type = "highshelf";
    this.input.connect(this.low);
    this.low.connect(this.mid);
    this.mid.connect(this.high);
    this.high.connect(this.output);
    this.apply(this.state);
  }

  set(state: Partial<EqState>): void {
    this.state = { ...this.state, ...state };
    this.apply(this.state);
  }

  private apply(s: EqState): void {
    const bypass = !s.on;
    this.low.gain.value = bypass ? 0 : s.low;
    this.low.frequency.value = s.lowFc;
    this.mid.gain.value = bypass ? 0 : s.mid;
    this.mid.frequency.value = s.midFc;
    this.mid.Q.value = s.midQ;
    this.high.gain.value = bypass ? 0 : s.high;
    this.high.frequency.value = s.highFc;
  }

  /** Resposta real do EQ em uma frequência (para exibição/verificação). */
  getState(): EqState {
    return { ...this.state };
  }
}

/** Compressor com medidor real de redução de ganho. */
export class Compressor {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly meter: GainReductionMeter;
  private comp: DynamicsCompressorNode;
  private makeup: GainNode;
  private state: CompState = {
    on: true,
    threshold: -18,
    ratio: 4,
    attack: 0.01,
    release: 0.25,
    makeup: 0,
  };

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.makeup = ctx.createGain();
    this.meter = { input: ctx.createAnalyser(), output: ctx.createAnalyser() };
    this.meter.input.fftSize = 2048;
    this.meter.output.fftSize = 2048;
    this.input.connect(this.meter.input);
    this.input.connect(this.comp);
    this.comp.connect(this.makeup);
    this.makeup.connect(this.output);
    this.makeup.connect(this.meter.output);
    this.apply(this.state);
  }

  set(state: Partial<CompState>): void {
    this.state = { ...this.state, ...state };
    this.apply(this.state);
  }

  private apply(s: CompState): void {
    if (s.on) {
      this.comp.threshold.value = s.threshold;
      this.comp.ratio.value = s.ratio;
      this.comp.attack.value = s.attack;
      this.comp.release.value = s.release;
      this.comp.knee.value = 6;
    } else {
      this.comp.threshold.value = 0;
      this.comp.ratio.value = 1;
      this.comp.attack.value = 0.003;
      this.comp.release.value = 0.1;
      this.comp.knee.value = 0;
    }
    this.makeup.gain.value = s.on ? Math.pow(10, s.makeup / 20) : 1;
  }

  getState(): CompState {
    return { ...this.state };
  }
}

/** Reverb por convolução com impulso gerado em tempo real. */
export class Reverb {
  readonly input: GainNode;
  readonly output: GainNode;
  private conv: ConvolverNode;
  private dry: GainNode;
  private wet: GainNode;
  private state: ReverbState = { on: true, size: 0.5, decay: 0.55, damp: 0.35, mix: 0.3 };
  private pending: number | null = null;

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.conv = ctx.createConvolver();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.input.connect(this.dry);
    this.dry.connect(this.output);
    this.input.connect(this.conv);
    this.conv.connect(this.wet);
    this.wet.connect(this.output);
    this.conv.buffer = makeImpulse(ctx, this.state.size, this.state.decay, this.state.damp);
    this.applyMix();
  }

  set(state: Partial<ReverbState>): void {
    const needIr =
      (state.size !== undefined && state.size !== this.state.size) ||
      (state.decay !== undefined && state.decay !== this.state.decay) ||
      (state.damp !== undefined && state.damp !== this.state.damp);
    this.state = { ...this.state, ...state };
    this.applyMix();
    if (needIr) this.scheduleIr();
  }

  private scheduleIr(): void {
    if (this.pending !== null) return;
    this.pending = setTimeout(() => {
      this.pending = null;
      const ctx = this.conv.context as BaseAudioContext;
      try {
        this.conv.buffer = makeImpulse(ctx, this.state.size, this.state.decay, this.state.damp);
      } catch {
        /* contexto fechado */
      }
    }, 60) as unknown as number;
  }

  private applyMix(): void {
    const mix = this.state.on ? this.state.mix : 0;
    this.wet.gain.value = mix;
    this.dry.gain.value = 1 - mix * 0.5;
  }

  getState(): ReverbState {
    return { ...this.state };
  }

  dispose(): void {
    if (this.pending !== null) {
      clearTimeout(this.pending);
      this.pending = null;
    }
    try {
      this.input.disconnect();
      this.output.disconnect();
      this.conv.disconnect();
      this.dry.disconnect();
      this.wet.disconnect();
    } catch { /* já desconectado */ }
  }
}

/** Delay com realimentação e opção ping-pong. */
export class Delay {
  readonly input: GainNode;
  readonly output: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  private dL: DelayNode;
  private dR: DelayNode;
  private fbL: GainNode;
  private fbR: GainNode;
  private splitter: ChannelSplitterNode;
  private merger: ChannelMergerNode;
  private state: DelayState = {
    on: true,
    time: 0.32,
    feedback: 0.32,
    mix: 0.2,
    pingpong: false,
  };

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.dL = ctx.createDelay(2);
    this.dR = ctx.createDelay(2);
    this.fbL = ctx.createGain();
    this.fbR = ctx.createGain();
    this.splitter = ctx.createChannelSplitter(2);
    this.merger = ctx.createChannelMerger(2);

    this.input.connect(this.dry);
    this.dry.connect(this.output);
    this.input.connect(this.dL);
    this.input.connect(this.dR);
    this.dL.connect(this.merger, 0, 0);
    this.dR.connect(this.merger, 0, 1);
    this.merger.connect(this.wet);
    this.wet.connect(this.output);

    // As linhas são religadas em `apply`: feedback normal permanece no
    // próprio canal; ping-pong cruza L→R e R→L de forma real.
    this.dL.connect(this.fbL);
    this.dR.connect(this.fbR);
    this.apply(this.state);
  }

  set(state: Partial<DelayState>): void {
    this.state = { ...this.state, ...state };
    this.apply(this.state);
  }

  private apply(s: DelayState): void {
    const t = Math.max(0.01, Math.min(1.5, s.time));
    this.dL.delayTime.value = t;
    this.dR.delayTime.value = s.pingpong ? t : t * 0.5;
    const fb = Math.max(0, Math.min(0.92, s.feedback));
    this.fbL.gain.value = fb;
    this.fbR.gain.value = fb;
    try {
      this.fbL.disconnect();
      this.fbR.disconnect();
    } catch { /* já desconectado */ }
    if (s.pingpong) {
      this.fbL.connect(this.dR);
      this.fbR.connect(this.dL);
    } else {
      this.fbL.connect(this.dL);
      this.fbR.connect(this.dR);
    }
    const mix = s.on ? s.mix : 0;
    this.wet.gain.value = mix;
    this.dry.gain.value = 1 - mix * 0.6;
  }

  getState(): DelayState {
    return { ...this.state };
  }

  dispose(): void {
    try {
      this.input.disconnect();
      this.output.disconnect();
      this.dry.disconnect();
      this.wet.disconnect();
      this.dL.disconnect();
      this.dR.disconnect();
      this.fbL.disconnect();
      this.fbR.disconnect();
      this.splitter.disconnect();
      this.merger.disconnect();
    } catch { /* já desconectado */ }
  }
}

/** Chorus modulado (2 linhas com LFO defasado) com largura estéreo. */
export class Chorus {
  readonly input: GainNode;
  readonly output: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  private d1: DelayNode;
  private d2: DelayNode;
  private lfo1: OscillatorNode;
  private lfo2: OscillatorNode;
  private depth1: GainNode;
  private depth2: GainNode;
  private pan1: StereoPannerNode;
  private pan2: StereoPannerNode;
  private state: ChorusState = { on: true, rate: 0.6, depth: 0.45, mix: 0.25, spread: 0.7 };

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.d1 = ctx.createDelay(0.1);
    this.d2 = ctx.createDelay(0.1);
    this.lfo1 = ctx.createOscillator();
    this.lfo2 = ctx.createOscillator();
    this.depth1 = ctx.createGain();
    this.depth2 = ctx.createGain();
    this.pan1 = ctx.createStereoPanner();
    this.pan2 = ctx.createStereoPanner();

    this.input.connect(this.dry);
    this.dry.connect(this.output);
    this.input.connect(this.d1);
    this.input.connect(this.d2);
    this.lfo1.connect(this.depth1);
    this.depth1.connect(this.d1.delayTime);
    this.lfo2.connect(this.depth2);
    this.depth2.connect(this.d2.delayTime);
    this.d1.connect(this.pan1);
    this.d2.connect(this.pan2);
    this.pan1.connect(this.wet);
    this.pan2.connect(this.wet);
    this.wet.connect(this.output);

    this.d1.delayTime.value = 0.018;
    this.d2.delayTime.value = 0.026;
    this.lfo1.type = "sine";
    this.lfo2.type = "sine";
    this.lfo2.detune.value = 90;
    this.lfo1.start();
    this.lfo2.start();
    this.apply(this.state);
  }

  set(state: Partial<ChorusState>): void {
    this.state = { ...this.state, ...state };
    this.apply(this.state);
  }

  private apply(s: ChorusState): void {
    const rate = Math.max(0.05, Math.min(8, s.rate));
    this.lfo1.frequency.value = rate;
    this.lfo2.frequency.value = rate * 1.31;
    const depth = Math.max(0.0005, Math.min(0.008, s.depth * 0.008));
    this.depth1.gain.value = depth;
    this.depth2.gain.value = depth * 0.85;
    const mix = s.on ? s.mix : 0;
    this.wet.gain.value = mix;
    this.dry.gain.value = 1 - mix * 0.5;
    const spread = Math.max(0, Math.min(1, s.spread));
    this.pan1.pan.value = -spread;
    this.pan2.pan.value = spread;
  }

  getState(): ChorusState {
    return { ...this.state };
  }

  dispose(): void {
    try { this.lfo1.stop(); this.lfo2.stop(); } catch { /* já parados */ }
    try {
      this.input.disconnect();
      this.output.disconnect();
      this.dry.disconnect();
      this.wet.disconnect();
      this.d1.disconnect();
      this.d2.disconnect();
      this.depth1.disconnect();
      this.depth2.disconnect();
      this.pan1.disconnect();
      this.pan2.disconnect();
      this.lfo1.disconnect();
      this.lfo2.disconnect();
    } catch { /* já desconectado */ }
  }
}

/** Módulo criativo: saturação, filtro tonal e phaser estéreo. */
export class CreativeFx {
  readonly input: GainNode;
  readonly output: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  private shaper: WaveShaperNode;
  private filter: BiquadFilterNode;
  private stages: BiquadFilterNode[];
  private lfo: OscillatorNode;
  private lfoDepth: GainNode;
  private state: CreativeFxState = {
    on: false,
    drive: 0,
    cutoff: 12000,
    resonance: 0.15,
    phaserRate: 0.35,
    phaserDepth: 0.45,
    phaserMix: 0,
  };

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.stages = Array.from({ length: 4 }, () => {
      const node = ctx.createBiquadFilter();
      node.type = "allpass";
      node.Q.value = 0.7;
      return node;
    });
    this.lfo = ctx.createOscillator();
    this.lfoDepth = ctx.createGain();
    this.input.connect(this.dry);
    this.dry.connect(this.output);
    this.input.connect(this.shaper);
    this.shaper.connect(this.filter);
    let previous: AudioNode = this.filter;
    for (const stage of this.stages) {
      previous.connect(stage);
      previous = stage;
    }
    previous.connect(this.wet);
    this.wet.connect(this.output);
    this.lfo.type = "sine";
    this.lfo.connect(this.lfoDepth);
    this.lfoDepth.connect(this.stages[0].frequency);
    this.lfo.start();
    this.apply(this.state);
  }

  set(state: Partial<CreativeFxState>): void {
    this.state = { ...this.state, ...state };
    this.apply(this.state);
  }

  private apply(s: CreativeFxState): void {
    const drive = Math.max(0, Math.min(1, s.drive));
    const amount = 1 + drive * 28;
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i * 2) / (curve.length - 1) - 1;
      curve[i] = Math.tanh(amount * x) / Math.tanh(amount);
    }
    this.shaper.curve = curve;
    this.shaper.oversample = "2x";
    this.filter.frequency.value = Math.max(120, Math.min(18000, s.cutoff));
    this.filter.Q.value = Math.max(0.1, Math.min(18, s.resonance * 18));
    this.lfo.frequency.value = Math.max(0.05, Math.min(8, s.phaserRate));
    this.lfoDepth.gain.value = s.phaserDepth * 900;
    this.stages.forEach((stage, i) => {
      stage.frequency.value = 350 + i * 520;
      stage.Q.value = 0.55 + s.resonance * 2;
    });
    const mix = s.on ? Math.max(0, Math.min(1, Math.max(s.phaserMix, s.drive * 0.75))) : 0;
    this.wet.gain.value = mix;
    this.dry.gain.value = 1 - mix * 0.45;
  }

  getState(): CreativeFxState {
    return { ...this.state };
  }

  dispose(): void {
    try { this.lfo.stop(); } catch { /* já parado */ }
    try {
      this.input.disconnect();
      this.output.disconnect();
      this.dry.disconnect();
      this.wet.disconnect();
      this.shaper.disconnect();
      this.filter.disconnect();
      this.stages.forEach((stage) => stage.disconnect());
      this.lfo.disconnect();
      this.lfoDepth.disconnect();
    } catch { /* já desconectado */ }
  }
}

/** Cadeia completa do barramento de efeitos. */
export class EffectsChain {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly eq: BandEq;
  readonly comp: Compressor;
  readonly chorus: Chorus;
  readonly creative: CreativeFx;
  readonly delay: Delay;
  readonly reverb: Reverb;

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.eq = new BandEq(ctx);
    this.comp = new Compressor(ctx);
    this.chorus = new Chorus(ctx);
    this.creative = new CreativeFx(ctx);
    this.delay = new Delay(ctx);
    this.reverb = new Reverb(ctx);

    this.input.connect(this.eq.input);
    this.eq.output.connect(this.comp.input);
    this.comp.output.connect(this.chorus.input);
    this.chorus.output.connect(this.creative.input);
    this.creative.output.connect(this.delay.input);
    this.delay.output.connect(this.reverb.input);
    this.reverb.output.connect(this.output);
  }

  setEq(s: Partial<EqState>): void {
    this.eq.set(s);
  }
  setComp(s: Partial<CompState>): void {
    this.comp.set(s);
  }
  setReverb(s: Partial<ReverbState>): void {
    this.reverb.set(s);
  }
  setDelay(s: Partial<DelayState>): void {
    this.delay.set(s);
  }
  setChorus(s: Partial<ChorusState>): void {
    this.chorus.set(s);
  }
  setCreative(s: Partial<CreativeFxState>): void {
    this.creative.set(s);
  }

  dispose(): void {
    try {
      this.input.disconnect();
      this.output.disconnect();
      this.eq.input.disconnect();
      this.eq.output.disconnect();
      this.comp.input.disconnect();
      this.comp.output.disconnect();
      this.delay.input.disconnect();
      this.delay.output.disconnect();
    } catch { /* já desconectado */ }
    this.chorus.dispose();
    this.creative.dispose();
    this.delay.dispose();
    this.reverb.dispose();
  }
}
