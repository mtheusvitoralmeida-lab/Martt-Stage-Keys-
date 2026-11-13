/**
 * MOTOR DE ÁUDIO DO STATION PADS
 *
 * - Musical Pads: 12 blocos cromáticos tocados por "partes auxiliares" do
 *   MarttEngine (mesmo mecanismo de vozes/zonas dos timbres de fábrica e SF2),
 *   com até 3 camadas de timbre, ataque/release próprios e volume por nota.
 * - Drum Pads: buffers pré-decodificados (fábrica sintetizada + MP3 do usuário),
 *   disparo direto em AudioBufferSourceNode (sem decodificar no toque).
 * - Dois EffectsChain independentes (Musical e Drums) e clique do metrônomo seco.
 * - Clock com agendamento antecipado (lookahead) no relógio do AudioContext:
 *   loops e metrônomo não derivam com atrasos do timer JavaScript.
 */
import { EffectsChain } from "./effects";
import type { MarttEngine, PartRuntime } from "./engine";
import { renderDrumSound } from "./station-drums";
import { DRUM_SOUNDS, MAX_SAMPLE_SECONDS, detectAudioFormat, musicalPadMidi, type AudioFormat } from "../station/logic";
import type { DrumFxState, DrumKitId, DrumPadSlot, DrumSoundId, InstrumentDef, MusicalFxState } from "../types";

interface LayerRuntime {
  part: PartRuntime;
  instrumentId: string | null;
  volume: number;
  shift: number;
  on: boolean;
}

interface DrumVoice {
  src: AudioBufferSourceNode;
  filter?: BiquadFilterNode;
  gain: GainNode;
  padFx?: EffectsChain;
}

export interface DecodedSample {
  buffer: AudioBuffer;
  format: AudioFormat;
  duration: number;
  peak: number;
}

export class SampleError extends Error {}

type Pattern = Partial<Record<DrumSoundId, Array<[number, number]>>>;

/** Padrões de 16 passos: [passo, velocity]. */
const PATTERNS: Record<DrumKitId, Pattern> = {
  GOSPEL: {
    kick: [[0, 1], [6, 0.8], [8, 0.95], [10, 0.7]],
    snare: [[4, 1], [12, 1]],
    clap: [[4, 0.6], [12, 0.6]],
    hat: [[0, 0.8], [2, 0.5], [4, 0.8], [6, 0.5], [8, 0.8], [10, 0.5], [12, 0.8], [14, 0.5]],
    shaker: [[3, 0.5], [7, 0.5], [11, 0.5], [15, 0.5]],
  },
  WORSHIP: {
    kick: [[0, 1], [8, 0.9]],
    snare: [[4, 0.9], [12, 0.9]],
    hat: [[0, 0.6], [4, 0.6], [8, 0.6], [12, 0.6]],
    cymbal: [[0, 0.5]],
  },
  POP: {
    kick: [[0, 1], [8, 0.95], [10, 0.75]],
    snare: [[4, 1], [12, 1]],
    clap: [[4, 0.7], [12, 0.7]],
    hat: [[2, 0.7], [6, 0.7], [10, 0.7], [14, 0.7]],
  },
  ELECTRONIC: {
    kick: [[0, 1], [4, 1], [8, 1], [12, 1]],
    clap: [[4, 0.9], [12, 0.9]],
    openhat: [[2, 0.7], [6, 0.7], [10, 0.7], [14, 0.7]],
    perc: [[3, 0.5], [7, 0.4], [11, 0.5], [15, 0.4]],
  },
};

const LOOKAHEAD_S = 0.12;
const SCHEDULER_MS = 25;
/** Limite conservador para impedir que disparos rápidos acumulem vozes na WebView. */
const MAX_DRUM_VOICES = 24;

export class StagePadsEngine {
  readonly ctx: AudioContext;
  readonly musicalFx: EffectsChain;
  readonly drumFx: EffectsChain;
  private readonly core: MarttEngine;
  private readonly output: GainNode;
  private readonly musicalBus: GainNode;
  private readonly drumBus: GainNode;
  private readonly clickBus: GainNode;
  private readonly layers: LayerRuntime[] = [];
  private readonly previewPart: PartRuntime;
  private previewTimer: number | null = null;
  private octave = 3;
  private noteVolume: number[] = Array(12).fill(1);
  /** bloco → alturas tocando em cada camada */
  private readonly activePads = new Map<number, Array<number | null>>();
  private readonly padListeners = new Set<() => void>();

  private readonly kitBuffers = new Map<DrumKitId, Map<DrumSoundId, AudioBuffer>>();
  private kit: DrumKitId = "GOSPEL";
  private readonly samples = new Map<string, AudioBuffer>();
  private readonly drumVoices = new Set<DrumVoice>();
  private openHat: DrumVoice | null = null;
  private previewVoice: DrumVoice | null = null;
  private readonly hitListeners = new Set<(padId: string) => void>();

  private bpm = 78;
  private running = false;
  private metronome = false;
  private loop = false;
  private pattern: DrumKitId = "GOSPEL";
  private step = 0;
  private nextStepTime = 0;
  private timer: number | null = null;
  /** Callbacks de UI agendados pelo lookahead; nunca devem sobreviver ao stop. */
  private readonly pendingTickTimers = new Set<number>();
  private tapTimes: number[] = [];
  private readonly tickListeners = new Set<(step: number) => void>();
  private resolveRole: (role: DrumSoundId) => DrumPadSlot | null = () => null;
  private musicalFxState: MusicalFxState = { reverb: 0.55, reverbLevel: 0.38, delay: 0, chorus: 0.18, filter: 0.9, comp: 0.2 };
  private drumFxState: DrumFxState = { reverb: 0.18, delay: 0, filter: 0.95, comp: 0.3 };

  constructor(core: MarttEngine, destination: AudioNode) {
    this.core = core;
    this.ctx = core.ctx;
    const ctx = this.ctx;
    this.output = ctx.createGain();
    this.output.connect(destination);
    this.musicalFx = new EffectsChain(ctx);
    this.drumFx = new EffectsChain(ctx);
    this.musicalFx.output.connect(this.output);
    this.drumFx.output.connect(this.output);
    this.musicalBus = ctx.createGain();
    this.musicalBus.gain.value = 0.72;
    this.musicalBus.connect(this.musicalFx.input);
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 0.8;
    this.drumBus.connect(this.drumFx.input);
    this.clickBus = ctx.createGain();
    this.clickBus.gain.value = 0.9;
    this.clickBus.connect(this.output);
    for (let i = 0; i < 4; i++) {
      this.layers.push({ part: core.createAuxPart(this.musicalBus, 48), instrumentId: null, volume: 0.85, shift: 0, on: i === 0 });
      this.core.setAuxGain(this.layers[i].part, i === 0 ? 0.85 : 0);
    }
    this.previewPart = core.createAuxPart(this.musicalBus, 12);
    core.setAuxEnvelope(this.previewPart, 0.2, 1.1);
    this.setMusicalFx(this.musicalFxState);
    this.setDrumFx(this.drumFxState);
  }

  /* ============================================================ MUSICAL */

  onPadsChange(listener: () => void): () => void {
    this.padListeners.add(listener);
    return () => this.padListeners.delete(listener);
  }

  private emitPads(): void {
    for (const l of this.padListeners) l();
  }

  layerInstrumentId(i: number): string | null {
    return this.layers[i]?.instrumentId ?? null;
  }

  /** Troca o timbre de uma camada com crossfade nos blocos que estão soando. */
  setLayerInstrument(i: number, instrument: InstrumentDef | null): void {
    const layer = this.layers[i];
    if (!layer) return;
    const playing = [...this.activePads.entries()];
    for (const [, pitches] of playing) {
      const p = pitches[i];
      if (p !== null && p !== undefined) this.core.auxNoteOff(layer.part, p);
    }
    this.core.setAuxInstrument(layer.part, instrument);
    layer.instrumentId = instrument?.id ?? null;
    for (const [pad, pitches] of playing) pitches[i] = this.startLayerNote(i, pad);
  }

  /** Volume, liga/desliga e deslocamento de oitava de uma camada. */
  setLayerMix(i: number, volume: number, on: boolean, shift: number): void {
    const layer = this.layers[i];
    if (!layer) return;
    const wasOn = layer.on;
    const shiftChanged = layer.shift !== shift;
    layer.volume = Math.max(0, Math.min(1, volume));
    layer.on = on;
    layer.shift = Math.max(-1, Math.min(2, Math.round(shift)));
    this.core.setAuxGain(layer.part, on ? layer.volume : 0);
    if (wasOn !== on || shiftChanged) {
      for (const [pad, pitches] of this.activePads) {
        const p = pitches[i];
        if (p !== null && p !== undefined) this.core.auxNoteOff(layer.part, p);
        pitches[i] = on ? this.startLayerNote(i, pad) : null;
      }
    }
  }

  /** Desliga camadas excedentes (quando o usuário remove uma camada). */
  clearLayer(i: number): void {
    const layer = this.layers[i];
    if (!layer) return;
    this.core.auxAllOff(layer.part, 0.4);
    this.core.setAuxInstrument(layer.part, null);
    layer.instrumentId = null;
    layer.on = false;
    this.core.setAuxGain(layer.part, 0);
    for (const pitches of this.activePads.values()) pitches[i] = null;
  }

  private startLayerNote(i: number, pad: number): number | null {
    const layer = this.layers[i];
    if (!layer.on || !layer.part.instrument) return null;
    const pitch = musicalPadMidi(pad, this.octave, layer.shift);
    return this.core.auxNoteOn(layer.part, pitch, 127, this.noteVolume[pad] ?? 1) ? pitch : null;
  }

  setOctave(octave: number): void {
    if (octave === this.octave) return;
    this.octave = octave;
    // as notas reais mudam: cada bloco ativo faz crossfade para a nova oitava
    for (const [pad, pitches] of this.activePads) {
      pitches.forEach((p, i) => {
        if (p !== null) this.core.auxNoteOff(this.layers[i].part, p);
        pitches[i] = this.startLayerNote(i, pad);
      });
    }
  }

  getOctave(): number {
    return this.octave;
  }

  setMusicalVolume(v: number): void {
    this.musicalBus.gain.setTargetAtTime(Math.max(0, Math.min(1.2, v)), this.ctx.currentTime, 0.03);
  }

  setNoteVolume(pad: number, v: number): void {
    this.noteVolume[pad] = Math.max(0, Math.min(1, v));
    const pitches = this.activePads.get(pad);
    if (!pitches) return;
    pitches.forEach((p, i) => {
      if (p !== null) this.core.auxSetNoteLevel(this.layers[i].part, p, this.noteVolume[pad]);
    });
  }

  setNoteVolumes(values: number[]): void {
    values.forEach((v, i) => this.setNoteVolume(i, v));
  }

  setEnvelope(attack: number, release: number): void {
    for (const l of this.layers) this.core.setAuxEnvelope(l.part, attack, release);
  }

  padOn(pad: number): boolean {
    if (pad < 0 || pad > 11 || this.activePads.has(pad)) return false;
    const pitches = this.layers.map((_, i) => this.startLayerNote(i, pad));
    if (!pitches.some((p) => p !== null)) return false;
    this.activePads.set(pad, pitches);
    this.emitPads();
    return true;
  }

  padOff(pad: number): void {
    const pitches = this.activePads.get(pad);
    if (!pitches) return;
    pitches.forEach((p, i) => {
      if (p !== null) this.core.auxNoteOff(this.layers[i].part, p);
    });
    this.activePads.delete(pad);
    this.emitPads();
  }

  isPadOn(pad: number): boolean {
    return this.activePads.has(pad);
  }

  activePadList(): number[] {
    return [...this.activePads.keys()];
  }

  allPadsOff(): void {
    for (const pad of [...this.activePads.keys()]) this.padOff(pad);
  }

  /** Pré-escuta de um timbre: tônica, quinta e oitava na oitava atual. */
  previewTimbre(instrument: InstrumentDef): void {
    this.stopPreview(0.15);
    this.core.setAuxInstrument(this.previewPart, instrument);
    this.core.setAuxGain(this.previewPart, 0.9);
    const root = musicalPadMidi(0, this.octave);
    const notes = [root, root + 7, root + 12];
    for (const n of notes) this.core.auxNoteOn(this.previewPart, n, 127, 0.8);
    this.previewTimer = window.setTimeout(() => {
      for (const n of notes) this.core.auxNoteOff(this.previewPart, n);
      this.previewTimer = null;
    }, 2200);
  }

  stopPreview(fade = 0.3): void {
    if (this.previewTimer !== null) window.clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.core.auxAllOff(this.previewPart, fade);
  }

  /* ============================================================ DRUMS */

  onDrumHit(listener: (padId: string) => void): () => void {
    this.hitListeners.add(listener);
    return () => this.hitListeners.delete(listener);
  }

  setKit(kit: DrumKitId): void {
    this.kit = kit;
  }

  getKit(): DrumKitId {
    return this.kit;
  }

  /** Pré-renderiza todo o kit (chamado fora do toque, em momento ocioso). */
  prewarmKit(kit: DrumKitId = this.kit): void {
    for (const s of DRUM_SOUNDS) this.factoryBuffer(s, kit);
  }

  /** Buffer de fábrica (renderizado uma única vez e mantido em cache). */
  factoryBuffer(sound: DrumSoundId, kit = this.kit): AudioBuffer {
    let map = this.kitBuffers.get(kit);
    if (!map) {
      map = new Map();
      this.kitBuffers.set(kit, map);
    }
    let buf = map.get(sound);
    if (!buf) {
      const sr = this.ctx.sampleRate;
      const data = renderDrumSound(sound, kit, sr);
      buf = this.ctx.createBuffer(1, data.length, sr);
      buf.getChannelData(0).set(data);
      map.set(sound, buf);
    }
    return buf;
  }

  registerSample(id: string, buffer: AudioBuffer): void {
    this.samples.set(id, buffer);
  }

  hasSample(id: string): boolean {
    return this.samples.has(id);
  }

  dropSample(id: string): void {
    this.samples.delete(id);
  }

  /** Valida (assinatura + decodificação + conteúdo) um arquivo de áudio importado. */
  async decodeSample(bytes: ArrayBuffer): Promise<DecodedSample> {
    const head = new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength));
    const format = detectAudioFormat(head);
    if (!format) throw new SampleError("Arquivo não reconhecido como áudio (MP3, WAV, M4A, OGG ou FLAC).");
    let buffer: AudioBuffer;
    try {
      buffer = await this.ctx.decodeAudioData(bytes.slice(0));
    } catch {
      throw new SampleError(`Este dispositivo não conseguiu decodificar o arquivo ${format.toUpperCase()}. Tente exportá-lo novamente em MP3 (44,1 kHz).`);
    }
    if (buffer.duration < 0.02 || buffer.length === 0) throw new SampleError("O áudio está vazio.");
    if (buffer.duration > MAX_SAMPLE_SECONDS) throw new SampleError(`O áudio tem ${Math.round(buffer.duration)} s. Use um trecho de até ${MAX_SAMPLE_SECONDS} s para Drum Pads.`);
    let peak = 0;
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const d = buffer.getChannelData(c);
      for (let i = 0; i < d.length; i += 4) peak = Math.max(peak, Math.abs(d[i]));
    }
    if (peak < 0.001) throw new SampleError("O áudio está em silêncio.");
    return { buffer, format, duration: buffer.duration, peak };
  }

  private bufferFor(slot: DrumPadSlot): AudioBuffer | null {
    if (slot.source.kind === "factory") return this.factoryBuffer(slot.source.sound);
    if (slot.source.kind === "sample") return this.samples.get(slot.source.sampleId) ?? null;
    return null;
  }

  private playBuffer(buffer: AudioBuffer, volume: number, pitch: number, tone: number, time: number, reverb = 0, destination: AudioNode = this.drumBus): DrumVoice {
    const ctx = this.ctx;
    while (this.drumVoices.size >= MAX_DRUM_VOICES) {
      const oldest = this.drumVoices.values().next().value as DrumVoice | undefined;
      if (!oldest) break;
      this.fadeVoice(oldest, Math.max(time, ctx.currentTime), 0.012);
      this.drumVoices.delete(oldest);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = Math.pow(2, Math.max(-24, Math.min(24, pitch)) / 12);
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1.5, volume));
    let filter: BiquadFilterNode | undefined;
    if (tone < 0.98) {
      filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 300 + 19000 * tone * tone;
      filter.Q.value = 0.6;
      src.connect(filter);
      filter.connect(gain);
    } else {
      src.connect(gain);
    }
    let padFx: EffectsChain | undefined;
    if (reverb > 0.001) {
      padFx = new EffectsChain(ctx);
      padFx.setReverb({ on: true, mix: Math.min(0.85, reverb * 0.85), size: 0.38, decay: 0.46, damp: 0.42 });
      padFx.setDelay({ on: false, mix: 0, time: 0.12, feedback: 0, pingpong: false });
      padFx.setChorus({ on: false, mix: 0, rate: 0.5, depth: 0.2, spread: 0.5 });
      padFx.setCreative({ on: false, cutoff: 18000, resonance: 0, drive: 0, phaserRate: 0.25, phaserDepth: 0, phaserMix: 0 });
      padFx.setComp({ on: false, threshold: 0, ratio: 1, attack: 0.003, release: 0.1, makeup: 0 });
      gain.connect(padFx.input);
      padFx.output.connect(destination);
    } else {
      gain.connect(destination);
    }
    const voice: DrumVoice = { src, filter, gain, padFx };
    this.drumVoices.add(voice);
    src.onended = () => {
      this.drumVoices.delete(voice);
      try {
        src.disconnect();
        filter?.disconnect();
        gain.disconnect();
        voice.padFx?.dispose();
      } catch {
        /* já desconectado */
      }
    };
    src.start(Math.max(time, ctx.currentTime));
    return voice;
  }

  private fadeVoice(v: DrumVoice, time: number, fade = 0.03): void {
    try {
      v.gain.gain.cancelScheduledValues(time);
      v.gain.gain.setValueAtTime(v.gain.gain.value, time);
      v.gain.gain.linearRampToValueAtTime(0, time + fade);
      v.src.stop(time + fade + 0.01);
    } catch {
      /* já parou */
    }
  }

  /** Dispara um Drum Pad. Retorna false se o bloco não tiver som carregado. */
  triggerPad(slot: DrumPadSlot, velocity = 1, time = this.ctx.currentTime, destination?: AudioNode, preview = false, bufferOverride?: AudioBuffer): boolean {
    const buffer = bufferOverride ?? this.bufferFor(slot);
    if (!buffer) return false;
    if (preview) this.stopDrumPreview();
    const when = Math.max(time, this.ctx.currentTime);
    const role = slot.role ?? (slot.source.kind === "factory" ? slot.source.sound : null);
    if (role === "hat" && this.openHat) {
      this.fadeVoice(this.openHat, when, 0.025);
      this.openHat = null;
    }
    const amount = Math.max(0, Math.min(1, slot.effectAmount));
    const baseReverb = slot.effect === "none" || slot.effect === "reverb" ? slot.reverb : 0;
    const output = destination ?? this.drumBus;
    const voice = this.playBuffer(buffer, slot.volume * Math.max(0.05, Math.min(1, velocity)), slot.pitch, slot.tone, when, slot.effect === "reverb" ? Math.max(baseReverb, amount) : baseReverb, output);
    if (preview) this.previewVoice = voice;
    if (slot.effect !== "none" && slot.effect !== "reverb" && amount > 0.001) {
      // Retriggers e prévias podem substituir a cadeia do pad. Descartar a
      // anterior evita reter delays/convoluções fora do caminho audível.
      voice.padFx?.dispose();
      const fx = new EffectsChain(this.ctx);
      fx.setReverb({ on: false, mix: 0, size: 0.4, decay: 0.5, damp: 0.4 });
      fx.setDelay({ on: slot.effect === "delay", mix: amount * 0.55, time: 60 / this.bpm / 2, feedback: 0.2 + amount * 0.35, pingpong: true });
      fx.setChorus({ on: slot.effect === "chorus", mix: amount * 0.65, rate: 0.45, depth: 0.35 + amount * 0.4, spread: 0.8 });
      fx.setCreative({ on: slot.effect === "filter" || slot.effect === "phaser", cutoff: slot.effect === "filter" ? 300 + amount * 18000 : 18000, resonance: 0.14, drive: 0, phaserRate: 0.25, phaserDepth: slot.effect === "phaser" ? amount * 0.85 : 0, phaserMix: slot.effect === "phaser" ? amount * 0.75 : 0 });
      fx.setComp({ on: slot.effect === "compressor", threshold: -8 - amount * 20, ratio: 2 + amount * 6, attack: 0.004, release: 0.12, makeup: amount * 3 });
      voice.gain.disconnect();
      voice.gain.connect(fx.input);
      fx.output.connect(output);
      voice.padFx = fx;
    }
    if (role === "openhat") this.openHat = voice;
    const delayMs = (when - this.ctx.currentTime) * 1000;
    const emit = () => {
      for (const l of this.hitListeners) l(slot.id);
    };
    if (delayMs > 4) window.setTimeout(emit, delayMs);
    else emit();
    return true;
  }

  /** Pré-escuta um bloco completo, incluindo FX exclusivos, sem alterar o estado persistido. */
  previewPad(slot: DrumPadSlot, bufferOverride?: AudioBuffer): boolean {
    return this.triggerPad(slot, 1, this.ctx.currentTime, undefined, true, bufferOverride);
  }

  /** Pré-escuta de um áudio antes de associá-lo a um bloco. */
  previewBuffer(buffer: AudioBuffer, volume: number, pitch: number, tone: number): void {
    this.stopDrumPreview();
    this.previewVoice = this.playBuffer(buffer, volume, pitch, tone, this.ctx.currentTime);
  }

  stopDrumPreview(): void {
    if (this.previewVoice) this.fadeVoice(this.previewVoice, this.ctx.currentTime, 0.05);
    this.previewVoice = null;
  }

  stopAllDrums(): void {
    const now = this.ctx.currentTime;
    for (const v of this.drumVoices) this.fadeVoice(v, now, 0.06);
    this.openHat = null;
  }

  setDrumVolume(v: number): void {
    this.drumBus.gain.setTargetAtTime(Math.max(0, Math.min(1.2, v)), this.ctx.currentTime, 0.03);
  }

  /* ============================================================ EFEITOS */

  setMusicalFx(fx: MusicalFxState): void {
    this.musicalFxState = { ...fx };
    const c = this.musicalFx;
    c.setReverb({ on: fx.reverbLevel > 0.001, mix: fx.reverbLevel * 0.85, size: 0.25 + fx.reverb * 0.72, decay: 0.3 + fx.reverb * 0.66, damp: 0.3 });
    c.setDelay({ on: fx.delay > 0.001, mix: fx.delay * 0.55, time: 60 / this.bpm / 2, feedback: 0.22 + fx.delay * 0.33, pingpong: true });
    c.setChorus({ on: fx.chorus > 0.001, mix: fx.chorus * 0.6, rate: 0.45, depth: 0.45, spread: 0.85 });
    c.setCreative({ on: fx.filter < 0.995, cutoff: 300 * Math.pow(60, fx.filter), resonance: 0.12, drive: 0, phaserRate: 0.25, phaserDepth: 0, phaserMix: 0 });
    c.setComp({ on: fx.comp > 0.001, threshold: -10 - fx.comp * 18, ratio: 1.5 + fx.comp * 5, attack: 0.012, release: 0.25, makeup: fx.comp * 3 });
  }

  setDrumFx(fx: DrumFxState): void {
    this.drumFxState = { ...fx };
    const c = this.drumFx;
    c.setReverb({ on: fx.reverb > 0.001, mix: fx.reverb * 0.6, size: 0.35, decay: 0.4, damp: 0.4 });
    c.setDelay({ on: fx.delay > 0.001, mix: fx.delay * 0.5, time: 60 / this.bpm / 2, feedback: 0.2 + fx.delay * 0.3, pingpong: true });
    c.setChorus({ on: false, mix: 0, rate: 0.5, depth: 0.3, spread: 0.6 });
    c.setCreative({ on: fx.filter < 0.995, cutoff: 300 * Math.pow(60, fx.filter), resonance: 0.1, drive: 0, phaserRate: 0.25, phaserDepth: 0, phaserMix: 0 });
    c.setComp({ on: fx.comp > 0.001, threshold: -8 - fx.comp * 20, ratio: 2 + fx.comp * 6, attack: 0.004, release: 0.12, makeup: fx.comp * 4 });
  }

  /* ============================================================ CLOCK */

  setRoleResolver(fn: (role: DrumSoundId) => DrumPadSlot | null): void {
    this.resolveRole = fn;
  }

  setBpm(bpm: number): void {
    this.bpm = Math.max(40, Math.min(240, Math.round(bpm)));
    // delay sincronizado ao BPM (colcheia)
    this.setMusicalFx(this.musicalFxState);
    this.setDrumFx(this.drumFxState);
  }

  getBpm(): number {
    return this.bpm;
  }

  tapTempo(): number {
    const now = performance.now();
    this.tapTimes = [...this.tapTimes.filter((t) => now - t < 2500), now].slice(-6);
    if (this.tapTimes.length >= 2) {
      const span = this.tapTimes[this.tapTimes.length - 1] - this.tapTimes[0];
      this.setBpm(60000 / (span / (this.tapTimes.length - 1)));
    }
    return this.bpm;
  }

  setMetronome(on: boolean): void {
    this.metronome = on;
  }

  setLoop(on: boolean, pattern: DrumKitId = this.pattern): void {
    this.loop = on;
    this.pattern = pattern;
    if (!on && this.running) this.stop();
    if (on && !this.running) this.start();
  }

  isRunning(): boolean {
    return this.running;
  }

  onTick(listener: (step: number) => void): () => void {
    this.tickListeners.add(listener);
    return () => this.tickListeners.delete(listener);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.nextStepTime = this.ctx.currentTime + 0.05;
    this.timer = window.setInterval(() => this.scheduler(), SCHEDULER_MS);
    this.scheduler();
  }

  pause(): void {
    this.running = false;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    for (const pending of this.pendingTickTimers) window.clearTimeout(pending);
    this.pendingTickTimers.clear();
  }

  stop(): void {
    this.pause();
    this.step = 0;
  }

  private scheduler(): void {
    if (!this.running) return;
    const horizon = this.ctx.currentTime + LOOKAHEAD_S;
    // se a aba ficou suspensa, não tenta "recuperar" dezenas de passos atrasados
    if (this.nextStepTime < this.ctx.currentTime - 0.25) this.nextStepTime = this.ctx.currentTime + 0.02;
    while (this.nextStepTime < horizon) {
      this.scheduleStep(this.step, this.nextStepTime);
      this.nextStepTime += 60 / this.bpm / 4;
      this.step = (this.step + 1) % 16;
    }
  }

  private scheduleStep(step: number, time: number): void {
    if (this.metronome && step % 4 === 0) this.click(time, step === 0);
    if (this.loop) {
      const p = PATTERNS[this.pattern];
      for (const role of Object.keys(p) as DrumSoundId[]) {
        const hit = p[role]?.find(([s]) => s === step);
        if (!hit) continue;
        const slot = this.resolveRole(role);
        if (slot) this.triggerPad(slot, hit[1], time);
        else this.playBuffer(this.factoryBuffer(role), 0.7 * hit[1], 0, 1, time);
      }
    }
    const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
    const pending = window.setTimeout(() => {
      this.pendingTickTimers.delete(pending);
      for (const l of this.tickListeners) l(step);
    }, delayMs);
    this.pendingTickTimers.add(pending);
  }

  private click(time: number, accent: boolean): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.frequency.value = accent ? 1480 : 980;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.32 : 0.2, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(gain);
    gain.connect(this.clickBus);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  panic(): void {
    this.stop();
    this.allPadsOff();
    this.stopPreview(0.1);
    this.stopAllDrums();
    this.stopDrumPreview();
  }

  dispose(): void {
    this.panic();
  }
}
