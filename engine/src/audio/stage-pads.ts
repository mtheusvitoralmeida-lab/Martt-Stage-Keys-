import { EffectsChain } from "./effects";
import type { ContinuousPadId, DrumPadId } from "../types";

type Kit = "GOSPEL" | "WORSHIP" | "POP" | "ELECTRONIC";
type Pattern = Kit;

export const CONTINUOUS_PAD_LABELS: Record<ContinuousPadId, string> = {
  ambient: "Ambient", worship: "Worship", warm: "Warm Pad", strings: "Soft Strings",
  choir: "Choir", shimmer: "Shimmer", cinematic: "Cinematic",
};
export const DRUM_PAD_LABELS: Record<DrumPadId, string> = {
  kick: "Kick", snare: "Snare", clap: "Clap", hat: "Hi-Hat",
  cymbal: "Cymbal", tom: "Tom", shaker: "Shaker", perc: "Perc",
};
const CONTINUOUS_IDS: ContinuousPadId[] = ["ambient", "worship", "warm", "strings", "choir", "shimmer", "cinematic"];
const DRUM_IDS: DrumPadId[] = ["kick", "snare", "clap", "hat", "cymbal", "tom", "shaker", "perc"];

function normalize(v: number): number {
  return Math.max(-1, Math.min(1, v));
}

function makePadBuffer(ctx: AudioContext, id: ContinuousPadId): AudioBuffer {
  const rate = Math.min(44100, ctx.sampleRate);
  const seconds = 4;
  const b = ctx.createBuffer(2, Math.floor(rate * seconds), rate);
  const profiles: Record<ContinuousPadId, number[]> = {
    ambient: [1, 0.42, 0.2], worship: [1, 0.52, 0.27], warm: [1, 0.34, 0.12],
    strings: [1, 0.7, 0.32], choir: [1, 0.62, 0.38], shimmer: [1, 0.3, 0.16], cinematic: [1, 0.48, 0.3],
  };
  const freqs: Record<ContinuousPadId, number> = { ambient: 110, worship: 130.81, warm: 98, strings: 164.81, choir: 146.83, shimmer: 220, cinematic: 73.42 };
  const p = profiles[id];
  for (let c = 0; c < 2; c++) {
    const data = b.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      const slow = 0.78 + 0.22 * Math.sin(2 * Math.PI * 0.09 * t + c * 0.3);
      const detune = c ? 1.003 : 0.997;
      const f = freqs[id] * detune;
      const shimmer = id === "shimmer" ? 0.18 * Math.sin(2 * Math.PI * f * 4.01 * t) : 0;
      const body = Math.sin(2 * Math.PI * f * t) * p[0] + Math.sin(2 * Math.PI * f * 2 * t) * p[1] + Math.sin(2 * Math.PI * f * 3 * t) * p[2] + shimmer;
      const air = (Math.sin(2 * Math.PI * 0.37 * t) + Math.sin(2 * Math.PI * 0.21 * t + 1)) * 0.018;
      data[i] = normalize((body * 0.16 + air) * slow);
    }
  }
  return b;
}

function makeDrumBuffer(ctx: AudioContext, id: DrumPadId, kit: Kit): AudioBuffer {
  const rate = Math.min(44100, ctx.sampleRate);
  const seconds = id === "cymbal" ? 1.5 : id === "kick" ? 0.9 : 0.65;
  const b = ctx.createBuffer(2, Math.floor(rate * seconds), rate);
  const kitTone = { GOSPEL: 1, WORSHIP: 0.92, POP: 1.08, ELECTRONIC: 1.25 }[kit];
  for (let c = 0; c < 2; c++) {
    const data = b.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      const noise = Math.sin(i * 12.9898 + c * 77.1) * 0.72 + Math.sin(i * 78.233) * 0.28;
      let s = 0;
      if (id === "kick") s = Math.sin(2 * Math.PI * (48 + 105 * Math.exp(-t * 28)) * t) * Math.exp(-t * 8.5);
      else if (id === "snare") s = (noise * 0.72 + Math.sin(2 * Math.PI * 190 * t) * 0.28) * Math.exp(-t * 13);
      else if (id === "clap") s = noise * Math.exp(-t * 19) * (t < 0.09 ? 1 : 0.55);
      else if (id === "hat") s = noise * Math.exp(-t * 32);
      else if (id === "cymbal") s = noise * Math.exp(-t * 3.8) + Math.sin(2 * Math.PI * 430 * t) * Math.exp(-t * 4);
      else if (id === "tom") s = Math.sin(2 * Math.PI * (105 - 28 * t) * t) * Math.exp(-t * 7.5);
      else if (id === "shaker") s = noise * Math.exp(-t * 18) * 0.55;
      else s = (noise * 0.5 + Math.sin(2 * Math.PI * 320 * t) * 0.5) * Math.exp(-t * 10);
      data[i] = normalize(s * 0.72 * kitTone);
    }
  }
  return b;
}

export class StagePadsEngine {
  readonly ctx: AudioContext;
  readonly effects: EffectsChain;
  private readonly output: GainNode;
  private readonly continuous: Record<ContinuousPadId, { source: AudioBufferSourceNode | null; gain: GainNode; buffer: AudioBuffer }>;
  private readonly drumBuffers = new Map<Kit, Record<DrumPadId, AudioBuffer>>();
  private readonly customDrumBuffers = new Map<DrumPadId, AudioBuffer>();
  private drumPitch: Record<DrumPadId, number> = { kick: 0, snare: 0, clap: 0, hat: 0, cymbal: 0, tom: 0, shaker: 0, perc: 0 };
  private drumTone: Record<DrumPadId, number> = { kick: .78, snare: .72, clap: .68, hat: .76, cymbal: .82, tom: .66, shaker: .8, perc: .7 };
  private drumVolume: Record<DrumPadId, number> = { kick: .8, snare: .7, clap: .6, hat: .5, cymbal: .5, tom: .6, shaker: .5, perc: .5 };
  private kit: Kit = "GOSPEL";
  private bpm = 78;
  private running = false;
  private metronome = false;
  private loop = false;
  private pattern: Pattern = "GOSPEL";
  private step = 0;
  private timer: number | null = null;
  private tapTimes: number[] = [];
  private tickListeners = new Set<(step: number) => void>();

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.output = ctx.createGain();
    this.effects = new EffectsChain(ctx);
    this.effects.output.connect(this.output);
    this.output.connect(destination);
    this.continuous = {} as StagePadsEngine["continuous"];
    for (const id of CONTINUOUS_IDS) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.effects.input);
      this.continuous[id] = { source: null, gain, buffer: makePadBuffer(ctx, id) };
    }
    for (const kit of ["GOSPEL", "WORSHIP", "POP", "ELECTRONIC"] as Kit[]) {
      const map = {} as Record<DrumPadId, AudioBuffer>;
      for (const id of DRUM_IDS) map[id] = makeDrumBuffer(ctx, id, kit);
      this.drumBuffers.set(kit, map);
    }
    this.setEffects({ reverb: .28, delay: 0, chorus: .2, filter: .82, comp: .22 });
  }

  setContinuous(id: ContinuousPadId, on: boolean, volume: number, transpose: number): void {
    const slot = this.continuous[id];
    const now = this.ctx.currentTime;
    slot.gain.gain.cancelScheduledValues(now);
    slot.gain.gain.setTargetAtTime(on ? Math.max(0, Math.min(1, volume)) : 0, now, on ? .08 : .18);
    if (on && !slot.source) {
      const source = this.ctx.createBufferSource();
      source.buffer = slot.buffer;
      source.loop = true;
      source.loopStart = .15;
      source.loopEnd = slot.buffer.duration - .15;
      source.playbackRate.value = Math.pow(2, Math.max(-24, Math.min(24, transpose)) / 12);
      source.connect(slot.gain);
      source.start(now);
      slot.source = source;
    }
    if (!on && slot.source) {
      const source = slot.source;
      slot.source = null;
      window.setTimeout(() => { try { source.stop(); } catch { /* já encerrou */ } }, 620);
    }
  }

  setContinuousVolume(id: ContinuousPadId, volume: number): void { this.continuous[id].gain.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)), this.ctx.currentTime, .025); }
  setContinuousTranspose(id: ContinuousPadId, transpose: number): void { const source = this.continuous[id].source; if (source) source.playbackRate.setTargetAtTime(Math.pow(2, Math.max(-24, Math.min(24, transpose)) / 12), this.ctx.currentTime, .03); }
  setKit(kit: Kit): void { this.kit = kit; }
  setDrumVolume(id: DrumPadId, volume: number): void { this.drumVolume[id] = Math.max(0, Math.min(1, volume)); }
  setDrumPitch(id: DrumPadId, semitones: number): void { this.drumPitch[id] = Math.max(-24, Math.min(24, Math.round(semitones))); }
  setDrumTone(id: DrumPadId, tone: number): void { this.drumTone[id] = Math.max(0, Math.min(1, tone)); }
  async importDrumSample(id: DrumPadId, bytes: ArrayBuffer): Promise<void> {
    const decoded = await this.ctx.decodeAudioData(bytes.slice(0));
    if (decoded.duration <= 0 || decoded.length === 0) throw new Error("áudio vazio");
    this.customDrumBuffers.set(id, decoded);
  }
  clearDrumSample(id: DrumPadId): void { this.customDrumBuffers.delete(id); }
  triggerDrum(id: DrumPadId, velocity = 1): void {
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    source.buffer = this.customDrumBuffers.get(id) ?? this.drumBuffers.get(this.kit)![id];
    source.playbackRate.value = Math.pow(2, this.drumPitch[id] / 12);
    filter.type = "lowpass";
    filter.frequency.value = 420 + 17500 * this.drumTone[id];
    filter.Q.value = .55;
    gain.gain.value = Math.max(0, Math.min(1, velocity)) * this.drumVolume[id];
    source.connect(filter); filter.connect(gain); gain.connect(this.effects.input); source.start();
  }
  setEffects(v: { reverb?: number; delay?: number; chorus?: number; filter?: number; comp?: number }): void {
    this.effects.setReverb({ on: (v.reverb ?? 0) > .001, mix: Math.max(0, Math.min(.8, v.reverb ?? 0)), size: .5, decay: .55, damp: .3 });
    this.effects.setDelay({ on: (v.delay ?? 0) > .001, mix: Math.max(0, Math.min(.65, v.delay ?? 0)), time: 60 / this.bpm / 2, feedback: .28, pingpong: true });
    this.effects.setChorus({ on: (v.chorus ?? 0) > .001, mix: Math.max(0, Math.min(.65, v.chorus ?? 0)), rate: .5, depth: .4, spread: .8 });
    this.effects.setCreative({ on: true, cutoff: 500 + 15000 * Math.max(.05, Math.min(1, v.filter ?? .82)), resonance: .12, drive: 0, phaserRate: .25, phaserDepth: .2, phaserMix: 0 });
    this.effects.setComp({ on: true, threshold: -22 + (v.comp ?? 0) * 16, ratio: 2 + (v.comp ?? 0) * 5, attack: .008, release: .18, makeup: 0 });
  }
  setBpm(bpm: number): void { this.bpm = Math.max(40, Math.min(240, Math.round(bpm))); if (this.running) this.schedule(); }
  getBpm(): number { return this.bpm; }
  tapTempo(): number { const now = performance.now(); this.tapTimes = [...this.tapTimes.filter(t => now - t < 2200), now]; if (this.tapTimes.length >= 2) this.setBpm(60000 / ((now - this.tapTimes[0]) / (this.tapTimes.length - 1))); return this.bpm; }
  setMetronome(on: boolean): void { this.metronome = on; }
  setLoop(on: boolean, pattern = this.pattern): void { this.loop = on; this.pattern = pattern; if (on && !this.running) this.start(); }
  onTick(listener: (step: number) => void): () => void { this.tickListeners.add(listener); return () => this.tickListeners.delete(listener); }
  start(): void { if (this.running) return; this.running = true; this.schedule(); }
  pause(): void { this.running = false; if (this.timer !== null) window.clearTimeout(this.timer); this.timer = null; }
  stop(): void { this.pause(); this.step = 0; }
  private schedule(): void { if (!this.running) return; const sixteenth = 60000 / this.bpm / 4; this.timer = window.setTimeout(() => { this.clockStep(); this.schedule(); }, sixteenth); }
  private clockStep(): void {
    const current = this.step++ % 16;
    if (this.metronome && current % 4 === 0) this.triggerClick(current === 0 ? 1 : .58);
    if (this.loop) this.playPattern(current);
    for (const listener of this.tickListeners) listener(current);
  }
  private triggerClick(level: number): void {
    const osc = this.ctx.createOscillator(); const gain = this.ctx.createGain(); osc.frequency.value = level > .8 ? 1180 : 820; gain.gain.setValueAtTime(level * .16, this.ctx.currentTime); gain.gain.exponentialRampToValueAtTime(.0001, this.ctx.currentTime + .055); osc.connect(gain); gain.connect(this.effects.input); osc.start(); osc.stop(this.ctx.currentTime + .06);
  }
  private playPattern(step: number): void {
    const patterns: Record<Pattern, Partial<Record<DrumPadId, number[]>>> = {
      GOSPEL: { kick: [0, 6, 8, 10], snare: [4, 12], clap: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], shaker: [3, 7, 11, 15] },
      WORSHIP: { kick: [0, 8], snare: [4, 12], hat: [0, 4, 8, 12], cymbal: [0] },
      POP: { kick: [0, 8, 10], snare: [4, 12], hat: [2, 6, 10, 14], clap: [4, 12] },
      ELECTRONIC: { kick: [0, 4, 8, 12], clap: [4, 12], hat: [2, 6, 10, 14], perc: [3, 7, 11, 15] },
    };
    const p = patterns[this.pattern];
    for (const id of DRUM_IDS) if (p[id]?.includes(step)) this.triggerDrum(id, 1);
  }
  stopAllContinuous(): void { for (const id of CONTINUOUS_IDS) this.setContinuous(id, false, 0, 0); }
  dispose(): void { this.stop(); for (const id of CONTINUOUS_IDS) this.setContinuous(id, false, 0, 0); }
}
