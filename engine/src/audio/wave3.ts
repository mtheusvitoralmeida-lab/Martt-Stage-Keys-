import { EffectsChain } from "./effects";

export type Waveform = "sawtooth" | "square" | "sine" | "triangle";
export type Wave3VoiceMode = "MONO" | "POLY";
export interface Wave3OscillatorState {
  on: boolean;
  waveform: Waveform;
  octave: number;
  morph: number;
  level: number;
  fine: number;
  pan: number;
}
export interface Wave3State {
  enabled: boolean;
  presetName: string;
  voiceMode: Wave3VoiceMode;
  pitchBendUp: number;
  pitchBendDown: number;
  osc: [Wave3OscillatorState, Wave3OscillatorState, Wave3OscillatorState];
  filter: { cutoff: number; resonance: number; env: number; drive: number };
  amp: { attack: number; decay: number; sustain: number; release: number };
  filterEnv: { attack: number; decay: number; sustain: number; release: number };
  mod: { rate: number; lfo: number; cc1Pitch: number; glide: number; master: number };
  fx: { chorus: number; delay: number; reverb: number; comp: number };
}

export type Wave3StatePatch = Partial<Omit<Wave3State, "osc" | "filter" | "amp" | "filterEnv" | "mod" | "fx">> & {
  osc?: Array<Partial<Wave3OscillatorState>>;
  filter?: Partial<Wave3State["filter"]>;
  amp?: Partial<Wave3State["amp"]>;
  filterEnv?: Partial<Wave3State["filterEnv"]>;
  mod?: Partial<Wave3State["mod"]>;
  fx?: Partial<Wave3State["fx"]>;
};

/** Frequência efetiva usada pelo sintetizador, com fine em cents. */
export function wave3OscillatorFrequency(midi: number, osc: Wave3OscillatorState, bendSemitones = 0): number {
  const semitones = (midi - 60) + osc.octave * 12 + osc.fine / 100 + bendSemitones;
  return 440 * Math.pow(2, semitones / 12);
}

export const DEFAULT_WAVE3_STATE: Wave3State = {
  enabled: false,
  presetName: "Init Synth",
  voiceMode: "POLY",
  pitchBendUp: 2,
  pitchBendDown: 2,
  osc: [
    { on: true, waveform: "sawtooth", octave: 0, morph: 0, level: 0.72, fine: 0, pan: 0 },
    { on: true, waveform: "square", octave: -1, morph: 0, level: 0.32, fine: -7, pan: 0.12 },
    { on: false, waveform: "sine", octave: 1, morph: 0, level: 0.24, fine: 5, pan: 0 },
  ],
  filter: { cutoff: 4200, resonance: 0.18, env: 0.32, drive: 0.08 },
  amp: { attack: 0.01, decay: 0.32, sustain: 0.76, release: 0.72 },
  filterEnv: { attack: 0.02, decay: 0.64, sustain: 0.34, release: 0.84 },
  mod: { rate: 0.38, lfo: 0, cc1Pitch: 1, glide: 0, master: 0.78 },
  fx: { chorus: 0.18, delay: 0, reverb: 0.24, comp: 0.2 },
};

/** Aplica um preset parcial sobre defaults completos sem herdar estado antigo. */
export function mergeWave3State(patch: Wave3StatePatch): Wave3State {
  const base = structuredClone(DEFAULT_WAVE3_STATE);
  return {
    ...base,
    ...patch,
    osc: patch.osc
      ? base.osc.map((osc, index) => ({ ...osc, ...(patch.osc?.[index] ?? {}) })) as Wave3State["osc"]
      : base.osc,
    filter: { ...base.filter, ...(patch.filter ?? {}) },
    amp: { ...base.amp, ...(patch.amp ?? {}) },
    filterEnv: { ...base.filterEnv, ...(patch.filterEnv ?? {}) },
    mod: { ...base.mod, ...(patch.mod ?? {}) },
    fx: { ...base.fx, ...(patch.fx ?? {}) },
  };
}

interface WaveVoice {
  midi: number;
  oscIndex: number;
  oscillators: OscillatorNode[];
  gains: GainNode[];
  pan: StereoPannerNode;
  amp: GainNode;
  filter: BiquadFilterNode;
  drive: WaveShaperNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  started: number;
  released: boolean;
}

function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }
function hold(param: AudioParam, time: number): void {
  const p = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(time);
  else { const v = param.value; param.cancelScheduledValues(time); param.setValueAtTime(v, time); }
}
function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(1024 * Float32Array.BYTES_PER_ELEMENT));
  const k = 1 + clamp(amount, 0, 1) * 80;
  for (let i = 0; i < curve.length; i++) {
    const x = (i * 2) / (curve.length - 1) - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

export class Wave3Engine {
  private readonly ctx: AudioContext;
  private readonly output: GainNode;
  private readonly filterBus: BiquadFilterNode;
  private readonly effects: EffectsChain;
  private readonly voices = new Map<number, WaveVoice[]>();
  private state: Wave3State;
  private bend = 0;
  private mod = 0;
  private previousMidi: number | null = null;
  private cachedDriveAmount: number | null = null;
  private cachedDriveCurve: Float32Array<ArrayBuffer> | null = null;

  constructor(ctx: AudioContext, destination: AudioNode, initial: Wave3State = DEFAULT_WAVE3_STATE) {
    this.ctx = ctx;
    this.state = structuredClone(initial);
    this.output = ctx.createGain();
    this.filterBus = ctx.createBiquadFilter();
    this.effects = new EffectsChain(ctx);
    this.output.connect(this.filterBus);
    this.filterBus.connect(this.effects.input);
    this.effects.output.connect(destination);
    this.applyState(this.state);
  }

  getState(): Wave3State { return structuredClone(this.state); }
  setEnabled(enabled: boolean): void { this.state.enabled = enabled; if (!enabled) this.allNotesOff(); }
  applyState(next: Wave3State): void {
    const wasEnabled = this.state.enabled;
    this.state = structuredClone(next);
    if (wasEnabled && !this.state.enabled) this.allNotesOff();
    this.output.gain.setTargetAtTime(clamp(this.state.mod.master, 0, 1.2), this.ctx.currentTime, 0.025);
    this.filterBus.frequency.setTargetAtTime(clamp(this.state.filter.cutoff, 80, 19000), this.ctx.currentTime, 0.025);
    this.filterBus.Q.setTargetAtTime(clamp(this.state.filter.resonance * 18, 0.1, 18), this.ctx.currentTime, 0.025);
    this.effects.setChorus({ on: this.state.fx.chorus > 0.001, mix: this.state.fx.chorus * 0.65, rate: 0.45, depth: 0.42, spread: 0.8 });
    this.effects.setDelay({ on: this.state.fx.delay > 0.001, mix: this.state.fx.delay * 0.55, time: 0.28, feedback: 0.22 + this.state.fx.delay * 0.3, pingpong: true });
    this.effects.setReverb({ on: this.state.fx.reverb > 0.001, mix: this.state.fx.reverb * 0.72, size: 0.35 + this.state.fx.reverb * 0.5, decay: 0.35 + this.state.fx.reverb * 0.55, damp: 0.32 });
    this.effects.setComp({ on: this.state.fx.comp > 0.001, threshold: -12 - this.state.fx.comp * 18, ratio: 1.5 + this.state.fx.comp * 5, attack: 0.008, release: 0.2, makeup: this.state.fx.comp * 3 });
    for (const voice of this.voices.values()) this.updateVoice(voice);
  }
  setParam(mutator: (state: Wave3State) => void): void { const next = this.getState(); mutator(next); this.applyState(next); }
  private driveFor(amount: number): Float32Array<ArrayBuffer> {
    const normalized = clamp(amount, 0, 1);
    if (this.cachedDriveCurve && this.cachedDriveAmount === normalized) return this.cachedDriveCurve;
    this.cachedDriveAmount = normalized;
    this.cachedDriveCurve = driveCurve(normalized);
    return this.cachedDriveCurve;
  }
  /** Mantém a mesma afinação efetiva em Note On, Fine, Bend e atualização ao vivo. */
  private voiceFrequency(midi: number, osc: Wave3OscillatorState, bend = this.bend): number {
    const bendSemitones = bend >= 0 ? bend * this.state.pitchBendUp : bend * this.state.pitchBendDown;
    return wave3OscillatorFrequency(midi, osc, bendSemitones);
  }
  noteOn(midi: number, velocity = 100): void {
    if (!this.state.enabled) return;
    if (this.state.voiceMode === "MONO") this.allNotesOff();
    const now = this.ctx.currentTime;
    const existing = this.voices.get(midi);
    if (existing) for (const v of existing) this.release(v, 0.02);
    const velocityGain = Math.pow(clamp(velocity, 1, 127) / 127, 1.25);
    const created: WaveVoice[] = [];
    const amp = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const drive = this.ctx.createWaveShaper();
    drive.oversample = "2x";
    drive.curve = driveCurve(this.state.filter.drive);
    filter.type = "lowpass";
    const cutoff = clamp(this.state.filter.cutoff, 80, 19000);
    const envDepth = cutoff * Math.abs(clamp(this.state.filter.env, -1, 1));
    const envStart = clamp(this.state.filter.env < 0 ? cutoff + envDepth : cutoff, 40, 19000);
    const envPeak = clamp(this.state.filter.env < 0 ? cutoff : cutoff + envDepth, 40, 19000);
    filter.frequency.value = envStart;
    filter.Q.value = Math.max(0.1, this.state.filter.resonance * 18);
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.2 + this.state.mod.rate * 9;
    lfoGain.gain.value = this.state.mod.lfo * 900 * (0.35 + this.mod);
    lfo.connect(lfoGain); lfoGain.connect(filter.frequency); filter.connect(drive); drive.connect(amp); amp.connect(this.output);
    const a = clamp(this.state.amp.attack, 0.001, 8);
    const d = clamp(this.state.amp.decay, 0.001, 8);
    const s = clamp(this.state.amp.sustain, 0.0001, 1);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(velocityGain, now + a);
    amp.gain.linearRampToValueAtTime(Math.max(0.0001, velocityGain * s), now + a + d);
    const fa = clamp(this.state.filterEnv.attack, 0.001, 8);
    const fd = clamp(this.state.filterEnv.decay, 0.001, 8);
    const fs = clamp(this.state.filterEnv.sustain, 0, 1);
    filter.frequency.setValueAtTime(envStart, now);
    filter.frequency.linearRampToValueAtTime(envPeak, now + fa);
    filter.frequency.linearRampToValueAtTime(clamp(cutoff + (envPeak - cutoff) * fs, 40, 19000), now + fa + fd);
    lfo.start(now);
    for (const [oscIndex, oscState] of this.state.osc.entries()) {
      if (!oscState.on || oscState.level <= 0.001) continue;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const pan = this.ctx.createStereoPanner();
      osc.type = oscState.waveform;
      const bentFreq = this.voiceFrequency(midi, oscState);
      const glide = this.state.mod.glide > 0.001 && this.previousMidi !== null;
      const glideStart = glide ? this.voiceFrequency(this.previousMidi!, oscState, 0) : bentFreq;
      osc.frequency.setValueAtTime(glideStart, now);
      osc.frequency.linearRampToValueAtTime(bentFreq, now + (glide ? this.state.mod.glide * 0.5 : 0.001));
      osc.detune.value = oscState.morph * 35;
      gain.gain.value = clamp(oscState.level, 0, 1);
      pan.pan.value = clamp(oscState.pan, -1, 1);
      osc.connect(gain); gain.connect(pan); pan.connect(filter); osc.start(now);
      created.push({ midi, oscIndex, oscillators: [osc], gains: [gain], pan, amp, filter, drive, lfo, lfoGain, started: now, released: false });
    }
    if (created.length) this.voices.set(midi, created);
    this.previousMidi = midi;
  }
  noteOff(midi: number): void { const list = this.voices.get(midi); if (!list) return; for (const v of list) this.release(v, this.state.amp.release); this.voices.delete(midi); }
  allNotesOff(): void { for (const list of this.voices.values()) for (const v of list) this.release(v, 0.08); this.voices.clear(); }
  setPitchBend(value: number): void {
    this.bend = clamp(value, -1, 1);
    for (const list of this.voices.values()) for (const voice of list) {
      voice.oscillators.forEach((osc, i) => {
        const oscState = this.state.osc[i];
        if (oscState) osc.frequency.setTargetAtTime(this.voiceFrequency(voice.midi, oscState), this.ctx.currentTime, 0.008);
      });
    }
  }
  setModulation(value: number): void {
    this.mod = clamp(value, 0, 1);
    for (const list of this.voices.values()) for (const v of list) {
      v.lfoGain.gain.setTargetAtTime(this.state.mod.lfo * 900 * (0.35 + this.mod), this.ctx.currentTime, 0.02);
      v.oscillators.forEach((osc) => osc.detune.setTargetAtTime(this.state.mod.cc1Pitch * 100 * this.mod, this.ctx.currentTime, 0.02));
    }
  }
  private updateVoice(list: WaveVoice[]): void {
    for (const v of list) {
      const oscState = this.state.osc[v.oscIndex];
      if (oscState) {
        v.oscillators[0].type = oscState.waveform;
        v.gains[0].gain.setTargetAtTime(oscState.on ? clamp(oscState.level, 0, 1) : 0, this.ctx.currentTime, 0.025);
        v.pan.pan.setTargetAtTime(clamp(oscState.pan, -1, 1), this.ctx.currentTime, 0.025);
        v.oscillators[0].detune.setTargetAtTime(oscState.morph * 35, this.ctx.currentTime, 0.025);
        v.oscillators[0].frequency.setTargetAtTime(this.voiceFrequency(v.midi, oscState), this.ctx.currentTime, 0.025);
      }
      v.filter.frequency.setTargetAtTime(clamp(this.state.filter.cutoff, 80, 19000), this.ctx.currentTime, 0.03);
      v.filter.Q.setTargetAtTime(clamp(this.state.filter.resonance * 18, 0.1, 18), this.ctx.currentTime, 0.03);
      v.drive.curve = this.driveFor(this.state.filter.drive);
      v.lfo.frequency.setTargetAtTime(0.2 + this.state.mod.rate * 9, this.ctx.currentTime, 0.03);
      v.lfoGain.gain.setTargetAtTime(this.state.mod.lfo * 900 * (0.35 + this.mod), this.ctx.currentTime, 0.03);
    }
  }
  private release(v: WaveVoice, seconds: number): void { if (v.released) return; v.released = true; const now = this.ctx.currentTime; const rel = Math.max(0.02, seconds); hold(v.amp.gain, now); v.amp.gain.setTargetAtTime(0.0001, now, rel / 3); hold(v.filter.frequency, now); v.filter.frequency.setTargetAtTime(clamp(this.state.filter.cutoff, 40, 19000), now, rel / 3); for (const osc of v.oscillators) { try { osc.stop(now + rel * 3 + 0.03); } catch { /* já finalizado */ } } try { v.lfo.stop(now + rel * 3 + 0.03); } catch { /* já finalizado */ } }
  dispose(): void {
    this.allNotesOff();
    try {
      this.output.disconnect();
      this.filterBus.disconnect();
      this.effects.dispose();
    } catch { /* já desconectado */ }
  }
}
