/**
 * Motor de áudio do MARTT STAGE KEYS.
 *
 * Barramento: 8 partes multitimbral (PIANO..BASS) -> mix -> EQ -> compressor
 * -> (dry + send para FX: chorus -> delay -> reverb) -> FX RETURN -> limiter
 * (AudioWorklet) -> MASTER -> saída.
 *
 * Cada voz é uma amostra reproduzida com playbackRate (pitch real), envelope
 * por zona, filtro por zona, pan por zona e loop com pontos vindos do SF2 ou
 * dos timbres de fábrica.
 */

import {
  PART_IDS,
  dbToGain,
  type InstrumentDef,
  type PcmBuffer,
  type PartId,
  type SampleZone,
  type ToneEqState,
} from "../types";
import { EffectsChain } from "./effects";
import { loadMeterWorklet, METER_PROCESSOR_NAME, type MeterFrame } from "./worklet";

const MAX_VOICES_PER_PART = 16;

/**
 * Congela a automação no valor atual. `cancelScheduledValues` sozinho faz o
 * ganho voltar ao último evento (ex.: 0 durante um ataque longo), gerando
 * clique; `cancelAndHoldAtTime` mantém a curva contínua.
 */
function holdAt(param: AudioParam, time: number): void {
  const p = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (typeof p.cancelAndHoldAtTime === "function") {
    p.cancelAndHoldAtTime(time);
    return;
  }
  const current = param.value;
  param.cancelScheduledValues(time);
  param.setValueAtTime(current, time);
}

interface VoiceHandle {
  midi: number;
  source: AudioBufferSourceNode;
  modLfo: OscillatorNode;
  modDepth: GainNode;
  env: GainNode;
  filter: BiquadFilterNode;
  /** ganho final da voz (velocity × nível individual) */
  level: GainNode;
  baseGain: number;
  zone: SampleZone;
  startedAt: number;
  releaseAt: number | null;
  sustained: boolean;
}

export interface PartRuntime {
  id: PartId | "AUX";
  input: GainNode;
  pan: StereoPannerNode;
  analyser: AnalyserNode;
  volumeDb: number;
  panValue: number;
  mute: boolean;
  solo: boolean;
  octave: number;
  transpose: number;
  sustain: boolean;
  instrument: InstrumentDef | null;
  voices: VoiceHandle[];
  lastPitch: number | null;
  toneEq: {
    low: BiquadFilterNode;
    lowMid: BiquadFilterNode;
    mid: BiquadFilterNode;
    high: BiquadFilterNode;
  };
  /** Partes auxiliares (Station Pads): envelope e polifonia próprios. */
  attackOverride?: number | null;
  releaseOverride?: number | null;
  noGlide?: boolean;
  maxVoices?: number;
}

export interface EngineOptions {
  glideTime?: number;
}

export class MarttEngine {
  readonly ctx: AudioContext;
  readonly parts = new Map<PartId, PartRuntime>();
  readonly effects: EffectsChain;

  private mixBus: GainNode;
  private dryGain: GainNode;
  private fxSend: GainNode;
  private fxReturn: GainNode;
  private sumBus: GainNode;
  private masterGain: GainNode;
  /** Entrada para módulos auxiliares, como o Station Pads. */
  readonly auxInput: GainNode;
  private masterAnalyser: AnalyserNode;
  private meterNode: AudioWorkletNode | null = null;
  private autoResumeArmed = false;
  private lifecycleResumeArmed = false;
  private pendingPolyPressure = new Map<number, number>();
  private fallbackLimiter: DynamicsCompressorNode | null = null;
  private bufferCache = new WeakMap<PcmBuffer, AudioBuffer>();
  private meterFrame: MeterFrame = { peak: [0, 0], rms: [0, 0], gr: 1 };
  private started = false;
  /** compartilha o boot em andamento para não criar medidores/limitadores duplicados */
  private startPromise: Promise<{ worklet: boolean; sampleRate: number; latency: number }> | null = null;
  private modulationValue = 0;

  masterVolumeDb = 0;
  fxReturnDb = 0;
  glideTime = 0;
  glideEnabled = false;

  constructor(options: EngineOptions = {}) {
    const Ctor: typeof AudioContext =
      (window as unknown as { AudioContext: typeof AudioContext }).AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctor({ latencyHint: "interactive" });
    this.glideTime = options.glideTime ?? 0.12;

    const ctx = this.ctx;
    this.mixBus = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.fxSend = ctx.createGain();
    this.fxReturn = ctx.createGain();
    this.sumBus = ctx.createGain();
    this.masterGain = ctx.createGain();
    this.auxInput = ctx.createGain();
    this.masterAnalyser = ctx.createAnalyser();
    this.masterAnalyser.fftSize = 2048;

    this.effects = new EffectsChain(ctx);

    // partes
    for (const id of PART_IDS) {
      this.parts.set(id, this.buildPart(id, this.mixBus, true));
    }

    // roteamento principal
    this.mixBus.connect(this.effects.input);
    this.effects.output.connect(this.dryGain);
    this.dryGain.connect(this.sumBus);
    this.effects.output.connect(this.fxSend);
    this.fxSend.connect(this.fxReturn);
    this.fxReturn.connect(this.sumBus);
    this.auxInput.connect(this.sumBus);
    this.sumBus.connect(this.masterGain);
    this.masterGain.connect(this.masterAnalyser);
    this.masterAnalyser.connect(ctx.destination);

    this.setMasterVolume(0);
    this.setFxReturn(0);
    this.setFxSend(1);
  }

  private buildPart(id: PartId | "AUX", destination: AudioNode, withAnalyser: boolean): PartRuntime {
    const ctx = this.ctx;
    const input = ctx.createGain();
    const pan = ctx.createStereoPanner();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const low = ctx.createBiquadFilter();
    const lowMid = ctx.createBiquadFilter();
    const mid = ctx.createBiquadFilter();
    const high = ctx.createBiquadFilter();
    low.type = "lowshelf";
    lowMid.type = "peaking";
    mid.type = "peaking";
    high.type = "highshelf";
    input.connect(low);
    low.connect(lowMid);
    lowMid.connect(mid);
    mid.connect(high);
    high.connect(pan);
    if (withAnalyser) pan.connect(analyser);
    pan.connect(destination);
    return {
      id,
      input,
      pan,
      analyser,
      volumeDb: -6,
      panValue: 0,
      mute: false,
      solo: false,
      octave: 0,
      transpose: 0,
      sustain: false,
      instrument: null,
      voices: [],
      lastPitch: null,
      toneEq: { low, lowMid, mid, high },
    };
  }

  // ------------------------------------------------------- partes auxiliares

  /**
   * Cria uma parte fora do mixer do teclado (não recebe pitch bend, sustain,
   * solo ou mute das 8 partes). Usada pelo Station Pads para tocar timbres de
   * fábrica e SF2 com o mesmo mecanismo de vozes, roteada para o próprio FX.
   */
  createAuxPart(destination: AudioNode, maxVoices = 64): PartRuntime {
    const part = this.buildPart("AUX", destination, false);
    part.noGlide = true;
    part.maxVoices = maxVoices;
    part.attackOverride = 0.5;
    part.releaseOverride = 2;
    part.input.gain.value = 1;
    return part;
  }

  /** Define o instrumento da parte auxiliar convertendo os buffers antes do toque. */
  setAuxInstrument(p: PartRuntime, instrument: InstrumentDef | null): void {
    p.instrument = instrument;
    if (instrument) for (const zone of instrument.zones) this.audioBuffer(zone.buffer);
  }

  setAuxGain(p: PartRuntime, gain: number): void {
    const now = this.ctx.currentTime;
    p.input.gain.cancelScheduledValues(now);
    p.input.gain.setTargetAtTime(Math.max(0, Math.min(2, gain)), now, 0.02);
  }

  setAuxEnvelope(p: PartRuntime, attack: number, release: number): void {
    p.attackOverride = Math.max(0.002, Math.min(8, attack));
    p.releaseOverride = Math.max(0.03, Math.min(12, release));
  }

  /** Toca uma altura absoluta (sem transpose/oitava das partes do teclado). */
  auxNoteOn(p: PartRuntime, pitch: number, velocity = 127, level = 1, time?: number): boolean {
    return this.playPitch(p, pitch, velocity, level, time ?? this.ctx.currentTime);
  }

  auxNoteOff(p: PartRuntime, pitch: number): void {
    for (const v of [...p.voices]) {
      if (v.midi !== pitch || v.releaseAt !== null) continue;
      this.releaseVoice(p, v);
    }
  }

  /** Ajusta em tempo real o nível das vozes ativas de uma altura. */
  auxSetNoteLevel(p: PartRuntime, pitch: number, level: number): void {
    const now = this.ctx.currentTime;
    for (const v of p.voices) {
      if (v.midi !== pitch || v.releaseAt !== null) continue;
      v.level.gain.setTargetAtTime(v.baseGain * Math.max(0, level), now, 0.03);
    }
  }

  auxAllOff(p: PartRuntime, fade = 0.08): void {
    for (const v of [...p.voices]) this.killVoice(v, fade);
    p.voices.length = 0;
  }

  /** Quantidade de vozes ainda soando (inclui caudas de release). */
  auxVoiceCount(p: PartRuntime): number {
    return p.voices.length;
  }

  /** Inicializa o AudioWorklet (com fallback real) e retoma o contexto. */
  async start(): Promise<{ worklet: boolean; sampleRate: number; latency: number }> {
    if (this.startPromise) return this.startPromise;
    const promise = this.startInternal();
    this.startPromise = promise;
    try {
      return await promise;
    } finally {
      if (this.startPromise === promise) this.startPromise = null;
    }
  }

  private async startInternal(): Promise<{ worklet: boolean; sampleRate: number; latency: number }> {
    const ctx = this.ctx;
    this.armLifecycleResume();
    // Em chamadas posteriores o grafo já foi criado; o retorno deve refletir
    // o limiter/medidor realmente conectado, não o valor default da tentativa.
    let worklet = this.meterNode !== null;
    if (!this.started) {
      worklet = await loadMeterWorklet(ctx);
      if (worklet) {
        try {
          this.meterNode = new AudioWorkletNode(ctx, METER_PROCESSOR_NAME, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });
          this.meterNode.port.onmessage = (ev: MessageEvent<MeterFrame>) => {
            this.meterFrame = ev.data;
          };
          this.masterAnalyser.disconnect();
          this.masterAnalyser.connect(this.meterNode);
          this.meterNode.connect(ctx.destination);
        } catch {
          this.meterNode = null;
          worklet = false;
        }
      }
      if (!worklet) {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -1.5;
        comp.knee.value = 0;
        comp.ratio.value = 20;
        comp.attack.value = 0.002;
        comp.release.value = 0.18;
        this.fallbackLimiter = comp;
        this.masterAnalyser.disconnect();
        this.masterAnalyser.connect(comp);
        comp.connect(ctx.destination);
      }
      this.started = true;
    }
    // `resume()` pode ficar pendente quando a ativação do usuário não é
    // reconhecida (iframes/WebView): nunca deixamos o boot travar por isso.
    const state = ctx.state as AudioContextState;
    if (state !== "running") {
      await Promise.race([
        ctx.resume().catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
      if ((ctx.state as AudioContextState) !== "running") this.armAutoResume();
    }
    return {
      worklet,
      sampleRate: ctx.sampleRate,
      latency: this.latencyMs(),
    };
  }

  /** Retoma o contexto quando Android/WebView o suspende ao trocar de app ou aba. */
  private armLifecycleResume(): void {
    if (this.lifecycleResumeArmed || typeof document === "undefined") return;
    this.lifecycleResumeArmed = true;
    const resume = (): void => {
      if (!this.started || this.ctx.state === "closed") return;
      // Retoma automaticamente apenas quando a WebView voltou a ficar visível;
      // não inicia áudio enquanto a página está em background.
      if (document.visibilityState === "hidden") return;
      void this.resumeIfNeeded();
    };
    document.addEventListener("visibilitychange", resume, { passive: true });
    window.addEventListener("pageshow", resume, { passive: true });
    window.addEventListener("focus", resume, { passive: true });
  }

  /** Tenta retomar o contexto no próximo toque real do usuário. */
  private armAutoResume(): void {
    if (this.autoResumeArmed) return;
    this.autoResumeArmed = true;
    const handler = (): void => {
      void this.resumeIfNeeded().then((running) => {
        if (running) {
          document.removeEventListener("pointerdown", handler, true);
          document.removeEventListener("keydown", handler, true);
          this.autoResumeArmed = false;
        }
      });
    };
    document.addEventListener("pointerdown", handler, true);
    document.addEventListener("keydown", handler, true);
  }

  /** Retoma o contexto existente, sem criar outro nem iniciar vozes novas. */
  async resumeIfNeeded(): Promise<boolean> {
    if (this.ctx.state === "closed") return false;
    if (this.ctx.state !== "running") {
      try {
        await this.ctx.resume();
      } catch {
        return false;
      }
    }
    return this.ctx.state === "running";
  }

  latencyMs(): number {
    const ctx = this.ctx as AudioContext & { outputLatency?: number };
    const base = ctx.baseLatency ?? 0;
    const out = ctx.outputLatency ?? 0;
    return Math.round((base + out) * 1000 * 10) / 10;
  }

  /** true quando o AudioWorklet de medição/limitação está ativo. */
  get hasWorklet(): boolean {
    return this.meterNode !== null;
  }

  // ------------------------------------------------------------------ buffers

  private audioBuffer(pcm: PcmBuffer): AudioBuffer {
    const cached = this.bufferCache.get(pcm);
    if (cached) return cached;
    const buf = this.ctx.createBuffer(
      Math.max(1, pcm.channels.length),
      pcm.length,
      pcm.sampleRate,
    );
    for (let c = 0; c < pcm.channels.length; c++) {
      buf.getChannelData(c).set(pcm.channels[c]);
    }
    this.bufferCache.set(pcm, buf);
    return buf;
  }

  // -------------------------------------------------------------------- partes

  setPartInstrument(part: PartId, instrument: InstrumentDef | null): void {
    const p = this.parts.get(part);
    if (!p) return;
    if (p.instrument !== instrument) {
      // A troca de timbre encerra imediatamente a identidade sonora anterior;
      // callbacks tardios não podem permanecer associados à nova parte.
      this.stopPart(part, 0.012);
      p.lastPitch = null;
    }
    p.instrument = instrument;
    // Converte os PCM fora do caminho crítico do Note On. Assim a primeira
    // tecla de um SF2 recém-selecionado não precisa criar AudioBuffer em tempo
    // real, evitando um estalo ou atraso perceptível no palco.
    if (instrument) {
      for (const zone of instrument.zones) this.audioBuffer(zone.buffer);
    }
  }

  setPartVolume(part: PartId, db: number): void {
    const p = this.parts.get(part);
    if (!p) return;
    p.volumeDb = db;
    this.applyPartGain(p);
  }

  setPartPan(part: PartId, pan: number): void {
    const p = this.parts.get(part);
    if (!p) return;
    p.panValue = Math.max(-1, Math.min(1, pan));
    p.pan.pan.setTargetAtTime(p.panValue, this.ctx.currentTime, 0.006);
  }

  setPartToneEq(part: PartId, state: Partial<ToneEqState>): void {
    const p = this.parts.get(part);
    if (!p) return;
    const s = {
      on: true, low: 0, lowMid: 0, mid: 0, high: 0,
      lowFc: 110, lowMidFc: 360, midFc: 1400, highFc: 5200,
      ...state,
    };
    const now = this.ctx.currentTime;
    p.toneEq.low.gain.setTargetAtTime(s.on ? Math.max(-24, Math.min(24, s.low)) : 0, now, 0.012);
    p.toneEq.low.frequency.setTargetAtTime(Math.max(30, Math.min(18000, s.lowFc)), now, 0.012);
    p.toneEq.lowMid.gain.setTargetAtTime(s.on ? Math.max(-24, Math.min(24, s.lowMid)) : 0, now, 0.012);
    p.toneEq.lowMid.frequency.setTargetAtTime(Math.max(60, Math.min(18000, s.lowMidFc)), now, 0.012);
    p.toneEq.lowMid.Q.value = 0.8;
    p.toneEq.mid.gain.setTargetAtTime(s.on ? Math.max(-24, Math.min(24, s.mid)) : 0, now, 0.012);
    p.toneEq.mid.frequency.setTargetAtTime(Math.max(100, Math.min(18000, s.midFc)), now, 0.012);
    p.toneEq.mid.Q.value = 0.9;
    p.toneEq.high.gain.setTargetAtTime(s.on ? Math.max(-24, Math.min(24, s.high)) : 0, now, 0.012);
    p.toneEq.high.frequency.setTargetAtTime(Math.max(1000, Math.min(20000, s.highFc)), now, 0.012);
  }

  setPartMute(part: PartId, mute: boolean): void {
    const p = this.parts.get(part);
    if (!p) return;
    p.mute = mute;
    this.applyPartGain(p);
  }

  setPartSolo(part: PartId, solo: boolean): void {
    const p = this.parts.get(part);
    if (!p) return;
    p.solo = solo;
    for (const other of this.parts.values()) this.applyPartGain(other);
  }

  setPartOctave(part: PartId, octave: number): void {
    const p = this.parts.get(part);
    if (p) p.octave = octave;
  }

  setPartTranspose(part: PartId, semitones: number): void {
    const p = this.parts.get(part);
    if (p) p.transpose = semitones;
  }

  private applyPartGain(p: PartRuntime): void {
    const anySolo = [...this.parts.values()].some((x) => x.solo);
    const audible = !p.mute && (!anySolo || p.solo);
    const target = audible ? dbToGain(p.volumeDb) : 0;
    const now = this.ctx.currentTime;
    p.input.gain.cancelScheduledValues(now);
    // Rampa curta para evitar sensação de atraso ao trocar volume, sem estalos.
    p.input.gain.setTargetAtTime(target, now, 0.003);
  }

  setMasterVolume(db: number): void {
    this.masterVolumeDb = db;
    this.masterGain.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.003);
  }

  setFxReturn(db: number): void {
    this.fxReturnDb = db;
    this.fxReturn.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.003);
  }

  setFxSend(amount: number): void {
    this.fxSend.gain.setTargetAtTime(Math.max(0, Math.min(2, amount)), this.ctx.currentTime, 0.02);
  }

  setGlide(enabled: boolean, time: number): void {
    this.glideEnabled = enabled;
    this.glideTime = Math.max(0, Math.min(2, time));
  }

  setSustain(part: PartId, on: boolean): void {
    const p = this.parts.get(part);
    if (!p) return;
    p.sustain = on;
    if (!on) {
      for (const v of [...p.voices]) {
        if (v.sustained) {
          v.sustained = false;
          this.releaseVoice(p, v);
        }
      }
    }
  }

  setSustainAll(on: boolean): void {
    for (const id of PART_IDS) this.setSustain(id, on);
  }

  // --------------------------------------------------------------------- notas

  /** Nota efetiva de uma parte (transpose + octave). */
  effectiveMidi(part: PartId, midi: number): number {
    const p = this.parts.get(part);
    if (!p) return midi;
    return midi + p.transpose + p.octave * 12;
  }

  noteOn(part: PartId, midi: number, velocity = 100): void {
    const p = this.parts.get(part);
    if (!p || !p.instrument) return;
    const pitch = this.effectiveMidi(part, midi);
    this.playPitch(p, pitch, velocity, 1, this.ctx.currentTime);
  }

  private playPitch(p: PartRuntime, pitch: number, velocity: number, level: number, t: number): boolean {
    if (!p.instrument) return false;
    const vel = Math.max(1, Math.min(127, velocity)) / 127;
    const matching = p.instrument.zones.filter(
      (z) =>
        pitch >= z.keyLow &&
        pitch <= z.keyHigh &&
        velocity >= z.velLow &&
        velocity <= z.velHigh,
    );
    const zones =
      matching.length > 0
        ? matching
        : p.instrument.zones.filter((z) => pitch >= z.keyLow && pitch <= z.keyHigh);
    if (zones.length === 0) return false;

    // Controladores e alguns eventos de ponteiro podem repetir Note On sem
    // Note Off. Retrigger da mesma altura substitui apenas essa nota antiga;
    // as demais notas continuam polifônicas e seus releases são preservados.
    for (const voice of [...p.voices]) {
      if (voice.midi === pitch && voice.releaseAt === null) this.releaseVoice(p, voice);
    }

    for (const zone of zones) this.spawnVoice(p, zone, pitch, vel, t, level);

    // limite de polifonia por parte
    const limit = p.maxVoices ?? MAX_VOICES_PER_PART;
    while (p.voices.length > limit) {
      // partes auxiliares roubam primeiro uma cauda já liberada, nunca um pad preso
      const releasedIdx = p.maxVoices ? p.voices.findIndex((v) => v.releaseAt !== null) : -1;
      const victim = releasedIdx >= 0 ? p.voices.splice(releasedIdx, 1)[0] : p.voices.shift();
      if (victim) this.killVoice(victim, 0.05);
    }
    p.lastPitch = pitch;
    return true;
  }

  private spawnVoice(
    p: PartRuntime,
    zone: SampleZone,
    pitch: number,
    vel: number,
    time: number,
    level = 1,
  ): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.audioBuffer(zone.buffer);
    const safeLoopStart = Math.max(0, Math.min(zone.buffer.length - 2, zone.loopStart));
    const safeLoopEnd = Math.max(safeLoopStart + 2, Math.min(zone.buffer.length, zone.loopEnd));
    if (zone.loop && safeLoopEnd > safeLoopStart && zone.buffer.length >= 8) {
      src.loop = true;
      src.loopStart = safeLoopStart / zone.buffer.sampleRate;
      src.loopEnd = safeLoopEnd / zone.buffer.sampleRate;
    }

    const env = ctx.createGain();
    const rumbleGuard = ctx.createBiquadFilter();
    rumbleGuard.type = "highpass";
    rumbleGuard.frequency.value = 24;
    rumbleGuard.Q.value = 0.7;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = Math.max(200, Math.min(20000, zone.filterFc));
    filter.Q.value = Math.max(0.1, Math.min(18, zone.filterQ));

    const panner = ctx.createStereoPanner();
    panner.pan.value = zone.pan;

    const gain = ctx.createGain();
    // CC1 / Modulation: vibrato real por voz, com profundidade musical para solos.
    const modLfo = ctx.createOscillator();
    const modDepth = ctx.createGain();
    modLfo.type = "sine";
    modLfo.frequency.value = 5.4;
    modDepth.gain.value = this.modulationValue * 85;
    modLfo.connect(modDepth);
    modDepth.connect(src.detune);
    const velGain = Math.pow(vel, 1.35);
    const baseGain = dbToGain(zone.gainDb) * velGain;
    gain.gain.value = baseGain * Math.max(0, level);

    // Limpeza espectral interna: remove DC/subgrave e respeita o filtro
    // original do SF2 para evitar graves embolados e agudos ásperos.
    src.connect(rumbleGuard);
    rumbleGuard.connect(filter);
    filter.connect(env);
    env.connect(panner);
    panner.connect(gain);
    gain.connect(p.input);

    const rootKey = Number.isFinite(zone.rootKey) ? Math.max(0, Math.min(127, zone.rootKey)) : 60;
    const tuneCents = Number.isFinite(zone.tuneCents) ? zone.tuneCents : 0;
    const rate = Math.max(0.03125, Math.min(32, Math.pow(2, (pitch - rootKey + tuneCents / 100) / 12)));
    const glide = !p.noGlide && this.glideEnabled && p.lastPitch !== null && p.lastPitch !== pitch;
    if (glide && this.glideTime > 0.001) {
      const fromRate = Math.max(0.03125, Math.min(32, Math.pow(2, (p.lastPitch! - rootKey + tuneCents / 100) / 12)));
      src.playbackRate.setValueAtTime(fromRate, time);
      src.playbackRate.linearRampToValueAtTime(rate, time + this.glideTime);
    } else {
      src.playbackRate.setValueAtTime(rate, time);
    }

    // SF2s podem trazer ataques longos; limitamos apenas a entrada para a
    // primeira amostra soar imediatamente, preservando hold/decay/release.
    // Partes auxiliares (pads) usam o ataque configurado pelo músico.
    const aux = p.attackOverride !== undefined && p.attackOverride !== null;
    const a = aux ? p.attackOverride! : Math.min(0.008, Math.max(0.001, zone.attack));
    const h = aux ? 0 : Math.max(0, zone.hold);
    const d = Math.max(0.001, zone.decay);
    const s = aux ? Math.max(0.35, Math.min(1, zone.sustain)) : Math.max(0, Math.min(1, zone.sustain));
    env.gain.cancelScheduledValues(time);
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(1, time + a);
    if (h > 0) env.gain.setValueAtTime(1, time + a + h);
    if (s < 0.999 || d > 0.005) {
      env.gain.linearRampToValueAtTime(Math.max(0.0001, s), time + a + h + d);
    }

    src.start(time);
    modLfo.start(time);
    const voice: VoiceHandle = {
      midi: pitch,
      source: src,
      modLfo,
      modDepth,
      env,
      filter,
      level: gain,
      baseGain,
      zone,
      startedAt: time,
      releaseAt: null,
      sustained: false,
    };
    src.onended = () => this.cleanupVoice(p, voice);
    p.voices.push(voice);
  }

  noteOff(part: PartId, midi: number): void {
    const p = this.parts.get(part);
    if (!p) return;
    const pitch = this.effectiveMidi(part, midi);
    for (const v of [...p.voices]) {
      if (v.midi !== pitch || v.releaseAt !== null) continue;
      if (p.sustain) {
        v.sustained = true;
        continue;
      }
      this.releaseVoice(p, v);
    }
  }

  /** Interrompe somente uma parte, preservando instrumentos e outras partes. */
  stopPart(part: PartId, fade = 0.04): void {
    const p = this.parts.get(part);
    if (!p) return;
    for (const voice of [...p.voices]) this.killVoice(voice, fade);
    p.voices.length = 0;
    p.lastPitch = null;
    p.sustain = false;
  }

  private releaseVoice(p: PartRuntime, v: VoiceHandle): void {
    if (v.releaseAt !== null) return;
    const rel = Math.max(0.02, p.releaseOverride ?? v.zone.release);
    const now = this.ctx.currentTime;
    try {
      holdAt(v.env.gain, now);
      v.env.gain.setTargetAtTime(0, now, rel / 3);
      v.source.stop(now + rel * 3);
      v.modLfo.stop(now + rel * 3);
    } catch {
      /* já parado */
    }
    v.releaseAt = now;
    setTimeout(
      () => this.cleanupVoice(p, v),
      Math.ceil(rel * 3 * 1000) + 60,
    );
  }

  private cleanupVoice(p: PartRuntime, v: VoiceHandle): void {
    const idx = p.voices.indexOf(v);
    if (idx >= 0) p.voices.splice(idx, 1);
    v.source.onended = null;
    try {
      v.source.disconnect();
      v.modLfo.disconnect();
      v.modDepth.disconnect();
      v.env.disconnect();
      v.filter.disconnect();
      v.level.disconnect();
    } catch {
      /* o browser pode já ter desconectado algum nó */
    }
  }

  private killVoice(v: VoiceHandle, fade = 0.05): void {
    if (v.releaseAt !== null) return;
    const now = this.ctx.currentTime;
    // Marca a voz antes de agendar o stop. Assim, voice stealing, panic e
    // diagnósticos não a consideram ativa enquanto o callback onended aguarda.
    v.releaseAt = now;
    try {
      holdAt(v.env.gain, now);
      v.env.gain.setTargetAtTime(0, now, fade / 3);
      v.source.stop(now + fade * 2);
      v.modLfo.stop(now + fade * 2);
    } catch {
      /* ignore */
    }
  }

  /** Número de vozes ainda não liberadas; não inclui caudas de release. */
  activeVoiceCount(part?: PartId): number {
    if (part) return (this.parts.get(part)?.voices ?? []).filter((voice) => voice.releaseAt === null).length;
    let total = 0;
    for (const runtime of this.parts.values()) total += runtime.voices.filter((voice) => voice.releaseAt === null).length;
    return total;
  }

  /** Snapshot por parte para diagnóstico sem expor AudioNodes ao consumidor. */
  activeVoiceCounts(): Record<PartId, number> {
    return Object.fromEntries(PART_IDS.map((id) => [id, this.activeVoiceCount(id)])) as Record<PartId, number>;
  }

  allNotesOff(): void {
    for (const p of this.parts.values()) {
      for (const v of [...p.voices]) this.killVoice(v, 0.03);
      p.voices.length = 0;
      p.lastPitch = null;
    }
  }

  panic(): void {
    this.allNotesOff();
    for (const p of this.parts.values()) p.sustain = false;
  }

  /** Pitch bend em semitons para as vozes ativas (tempo real). */
  applyPitchBend(semitones: number): void {
    const now = this.ctx.currentTime;
    for (const p of this.parts.values()) {
      for (const v of p.voices) {
        if (v.releaseAt !== null) continue;
        const base = Math.pow(2, (v.midi - v.zone.rootKey + v.zone.tuneCents / 100) / 12);
        const target = base * Math.pow(2, semitones / 12);
        try {
          v.source.playbackRate.cancelScheduledValues(now);
          v.source.playbackRate.setTargetAtTime(target, now, 0.01);
        } catch {
          /* ignore */
        }
      }
    }
  }

  /** Modulation wheel: vibrato real e persistente para vozes novas e ativas. */
  applyModulation(amount: number): void {
    this.modulationValue = Math.max(0, Math.min(1, amount));
    const cents = this.modulationValue * 85;
    const now = this.ctx.currentTime;
    for (const part of this.parts.values()) {
      for (const v of part.voices) {
        if (v.releaseAt !== null) continue;
        try {
          v.modDepth.gain.setTargetAtTime(cents, now, 0.025);
        } catch {
          /* ignore */
        }
      }
    }
  }

  /** Aftertouch: abre o filtro das vozes ativas (pressão). */
  applyAftertouch(pressure: number): void {
    const p = Math.max(0, Math.min(1, pressure));
    const now = this.ctx.currentTime;
    for (const part of this.parts.values()) {
      for (const v of part.voices) {
        if (v.releaseAt !== null) continue;
        const target = Math.max(200, Math.min(20000, v.zone.filterFc * (1 + p * 1.5)));
        try {
          v.filter.frequency.setTargetAtTime(target, now, 0.03);
        } catch {
          /* ignore */
        }
      }
    }
  }

  /** Aftertouch polifônico: aplica pressão apenas nas vozes daquela nota. */
  applyPolyAftertouch(note: number, pressure: number): void {
    const p = Math.max(0, Math.min(1, pressure));
    const now = this.ctx.currentTime;
    let applied = false;
    for (const part of this.parts.values()) {
      for (const v of part.voices) {
        if (v.releaseAt !== null || v.midi !== note) continue;
        const target = Math.max(200, Math.min(20000, v.zone.filterFc * (1 + p * 1.8)));
        try {
          v.filter.frequency.setTargetAtTime(target, now, 0.03);
          applied = true;
        } catch {
          /* ignore */
        }
      }
    }
    // sem voz ativa para a nota: guarda a pressão para as próximas notas
    if (!applied) this.pendingPolyPressure.set(note, p);
    else this.pendingPolyPressure.set(note, p);
  }

  /** Pressão polifônica guardada para uma nota (usada ao criar a voz). */
  polyPressureFor(note: number): number | null {
    return this.pendingPolyPressure.get(note) ?? null;
  }

  // ------------------------------------------------------------------ medição

  /** Pico/RMS do master (do AudioWorklet quando disponível). */
  masterMeter(): MeterFrame {
    if (this.meterNode) return this.meterFrame;
    const buf = new Float32Array(this.masterAnalyser.fftSize);
    this.masterAnalyser.getFloatTimeDomainData(buf);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const a = Math.abs(buf[i]);
      if (a > peak) peak = a;
      sum += buf[i] * buf[i];
    }
    const rms = Math.sqrt(sum / buf.length);
    return { peak: [peak, peak], rms: [rms, rms], gr: 1 };
  }

  /** Pico de uma parte (medidor do mixer). */
  partPeak(part: PartId): number {
    const p = this.parts.get(part);
    if (!p) return 0;
    const buf = new Float32Array(p.analyser.fftSize);
    p.analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const a = Math.abs(buf[i]);
      if (a > peak) peak = a;
    }
    return peak;
  }

  /** RMS do sinal antes/depois do compressor, em dB (redução de ganho real). */
  gainReductionDb(): number {
    const read = (a: AnalyserNode): number => {
      const buf = new Float32Array(a.fftSize);
      a.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      return rms > 1e-7 ? 20 * Math.log10(rms) : -120;
    };
    const inDb = read(this.effects.comp.meter.input);
    const outDb = read(this.effects.comp.meter.output);
    if (inDb <= -119 && outDb <= -119) return 0;
    return Math.max(0, inDb - outDb);
  }

  /** Renderiza offline um acorde para verificação de áudio real. */
  static async renderOffline(
    build: (ctx: OfflineAudioContext) => void,
    seconds: number,
    sampleRate = 44100,
    channels = 2,
  ): Promise<AudioBuffer> {
    const ctx = new OfflineAudioContext(channels, Math.ceil(seconds * sampleRate), sampleRate);
    build(ctx);
    return ctx.startRendering();
  }

  dispose(): void {
    this.panic();
    void this.ctx.close();
  }
}
