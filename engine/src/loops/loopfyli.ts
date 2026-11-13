/**
 * LOOPFYLI — núcleo determinístico de Live Loops.
 *
 * Este módulo não cria timers por loop. Um único relógio musical agenda todos
 * os eventos e pode ser dirigido pelo AudioContext/Station Pads no runtime.
 */
import type { DrumSoundId, MidiMapping, PartId } from "../types";

export type LoopStepKind = "note" | "drum";
export type LoopDivision = "1/4" | "1/8" | "1/16" | "1/32";
export type LoopTimeSignature = "4/4" | "3/4" | "6/8";
export type LoopAutomationTarget = "volume" | "pan" | "reverb" | "delay" | "chorus" | "comp";

export interface LoopAutomationPoint {
  step: number;
  value: number;
}

export interface LoopEvent {
  step: number;
  kind: LoopStepKind;
  enabled: boolean;
  velocity: number;
  note?: number;
  durationSteps?: number;
  gate?: number;
  channel?: number;
  drum?: DrumSoundId;
  part?: PartId;
}

export interface LoopTrackFx {
  reverb: number;
  delay: number;
  chorus: number;
  comp: number;
}

export interface LoopMidiEvent {
  type: "noteon" | "noteoff";
  note: number;
  velocity: number;
  channel: number;
  beat: number;
  durationBeats?: number;
  /** Identidade da origem para não misturar tracks com IDs legados repetidos. */
  patternId?: string;
  trackId?: string;
}

export interface LoopTrack {
  id: string;
  name: string;
  color: string;
  enabled: boolean;
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  length: number;
  /** Compatibilidade de arquivos legados; a resolução efetiva é LiveLoopsState.quantize. */
  division: LoopDivision;
  mode: LoopStepKind;
  fx: LoopTrackFx;
  automation?: Partial<Record<LoopAutomationTarget, LoopAutomationPoint[]>>;
  events: LoopEvent[];
}

export interface LoopPattern {
  id: string;
  name: string;
  bars: number;
  tracks: LoopTrack[];
}

export interface LoopScene {
  id: string;
  name: string;
  patternIds: string[];
  quantize: LoopDivision;
}

export interface LiveLoopsState {
  version: 1;
  bpm: number;
  metronome: boolean;
  quantize: LoopDivision;
  swing: number;
  timeSignature: LoopTimeSignature;
  playing: boolean;
  recording: boolean;
  activeSceneId: string;
  queuedSceneId: string | null;
  patterns: LoopPattern[];
  scenes: LoopScene[];
  midiMappings: MidiMapping[];
  recordedEvents: LoopMidiEvent[];
  recordingPatternId: string | null;
  recordingTrackId: string | null;
}

export interface LoopClockEvent {
  type: "step" | "scene";
  patternId?: string;
  trackId?: string;
  event?: LoopEvent;
  trackVolume?: number;
  step: number;
  at: number;
}

export const LOOP_COLORS = ["#39FF14", "#00C853", "#00B8D4", "#7C4DFF", "#FFAB00", "#FF4081"] as const;

export function createDefaultLoopTrack(index = 0): LoopTrack {
  return {
    id: `loop-track-${index + 1}`,
    name: `LOOP ${index + 1}`,
    color: LOOP_COLORS[index % LOOP_COLORS.length],
    enabled: true,
    volume: 0.8,
    pan: 0,
    muted: false,
    solo: false,
    length: 16,
    division: "1/16",
    mode: index === 0 ? "note" : "drum",
    fx: { reverb: 0, delay: 0, chorus: 0, comp: 0 },
    automation: {},
    events: [],
  };
}

export function createDefaultLoopPattern(id = "loop-pattern-1", name = "PATTERN 1"): LoopPattern {
  return { id, name, bars: 1, tracks: [0, 1, 2, 3].map(createDefaultLoopTrack) };
}

export function createDefaultLiveLoops(): LiveLoopsState {
  const pattern = createDefaultLoopPattern();
  return {
    version: 1,
    bpm: 78,
    metronome: false,
    quantize: "1/16",
    swing: 0,
    timeSignature: "4/4",
    playing: false,
    recording: false,
    activeSceneId: "loop-scene-1",
    queuedSceneId: null,
    patterns: [pattern],
    scenes: [{ id: "loop-scene-1", name: "SCENE 1", patternIds: [pattern.id], quantize: "1/16" }],
    midiMappings: [],
    recordedEvents: [],
    recordingPatternId: null,
    recordingTrackId: null,
  };
}

const DIVISION_BEATS: Record<LoopDivision, number> = { "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125 };

/** Quantiza em beats musicais, sem depender do relógio de JavaScript. */
export function quantizeBeat(beat: number, division: LoopDivision): number {
  const unit = DIVISION_BEATS[division];
  return Math.max(0, Math.round(beat / unit) * unit);
}

export function quantizeStep(step: number, division: LoopDivision): number {
  const grid: Record<LoopDivision, number> = { "1/4": 4, "1/8": 2, "1/16": 1, "1/32": 0.5 };
  const unit = grid[division];
  return Math.max(0, Math.round(step / unit) * unit);
}

export function exportLiveLoops(state: LiveLoopsState): string {
  return JSON.stringify({ format: "martt-live-loops", version: 1, state: sanitizeLiveLoops(state) });
}

export function importLiveLoops(serialized: string): LiveLoopsState {
  const parsed: unknown = JSON.parse(serialized);
  if (!parsed || typeof parsed !== "object") throw new Error("Arquivo Loopfyli inválido");
  const record = parsed as { format?: unknown; state?: Partial<LiveLoopsState> };
  if (record.format !== "martt-live-loops" || !record.state) throw new Error("Formato de Live Loops não reconhecido");
  return sanitizeLiveLoops(record.state);
}

export function sanitizeLiveLoops(input: Partial<LiveLoopsState> | null | undefined): LiveLoopsState {
  const base = createDefaultLiveLoops();
  const safeUnit = (value: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const safeDivision = (value: unknown, fallback: LoopDivision): LoopDivision =>
    value === "1/4" || value === "1/8" || value === "1/16" || value === "1/32" ? value : fallback;
  // O Loopfyli possui uma única grade musical compartilhada. `track.division`
  // continua no formato persistido apenas para compatibilidade, mas nunca pode
  // divergir da resolução que editor, relógio, playhead e gravação utilizam.
  const globalQuantize = safeDivision(input?.quantize, base.quantize);
  const safeTimeSignature = (value: unknown): LoopTimeSignature => value === "3/4" || value === "6/8" ? value : "4/4";
  const patterns = Array.isArray(input?.patterns) && input.patterns.length
    ? input!.patterns.map((raw, pIndex) => ({
        ...createDefaultLoopPattern(String(raw.id || `loop-pattern-${pIndex + 1}`), String(raw.name || `PATTERN ${pIndex + 1}`)),
        ...raw,
        bars: Math.max(1, Math.min(16, Math.round(Number(raw.bars) || 1))),
        tracks: Array.isArray(raw.tracks) && raw.tracks.length
          ? raw.tracks.slice(0, 16).map((track, tIndex) => ({
              ...createDefaultLoopTrack(tIndex),
              ...track,
              id: String(track.id || `loop-track-${tIndex + 1}`),
              volume: safeUnit(track.volume, 0.8, 0, 1),
              pan: safeUnit(track.pan, 0, -1, 1),
              length: Math.max(1, Math.min(128, Math.round(Number(track.length) || 16))),
              division: globalQuantize,
              mode: (track.mode === "note" ? "note" : "drum") as LoopStepKind,
              fx: {
                reverb: safeUnit(track.fx?.reverb, 0, 0, 1),
                delay: safeUnit(track.fx?.delay, 0, 0, 1),
                chorus: safeUnit(track.fx?.chorus, 0, 0, 1),
                comp: safeUnit(track.fx?.comp, 0, 0, 1),
              },
              automation: Object.fromEntries((['volume', 'pan', 'reverb', 'delay', 'chorus', 'comp'] as LoopAutomationTarget[]).map((target) => [
                target,
                Array.isArray(track.automation?.[target])
                  ? track.automation[target]!.filter((point) => Number.isFinite(point.step) && Number.isFinite(point.value)).map((point) => ({ step: Math.max(0, Number(point.step)), value: Math.max(0, Math.min(1, Number(point.value))) })).sort((a, b) => a.step - b.step)
                  : [],
              ])),
              events: Array.isArray(track.events) ? track.events.filter((event) => Number.isFinite(event.step)).map((event) => ({
                ...event,
                step: Math.max(0, Math.round(Number(event.step) * 2) / 2),
                velocity: safeUnit(event.velocity, 0.8, 0, 1),
                durationSteps: Math.max(0.5, Math.round(safeUnit(event.durationSteps, 1, 0.5, 128) * 2) / 2),
                gate: safeUnit(event.gate, 1, 0.05, 1),
              })) : [],
            }))
          : base.patterns[0].tracks,
      }))
    : base.patterns;
  const scenes = Array.isArray(input?.scenes) && input!.scenes.length
    ? input!.scenes.map((scene, i) => ({
        id: String(scene.id || `loop-scene-${i + 1}`),
        name: String(scene.name || `SCENE ${i + 1}`).slice(0, 32),
        patternIds: Array.isArray(scene.patternIds) ? scene.patternIds.filter((id) => patterns.some((p) => p.id === id)) : [patterns[0].id],
        quantize: safeDivision(scene.quantize, "1/16"),
      }))
    : base.scenes;
  const activeSceneId = scenes.some((scene) => scene.id === input?.activeSceneId) ? String(input!.activeSceneId) : scenes[0].id;
  return {
    ...base,
    ...input,
    bpm: Math.max(30, Math.min(240, Math.round(Number(input?.bpm) || base.bpm))),
    metronome: Boolean(input?.metronome),
    quantize: globalQuantize,
    swing: safeUnit(input?.swing, base.swing, 0, 1),
    timeSignature: safeTimeSignature(input?.timeSignature),
    playing: Boolean(input?.playing),
    recording: Boolean(input?.recording),
    activeSceneId,
    queuedSceneId: input?.queuedSceneId && scenes.some((scene) => scene.id === input.queuedSceneId) ? input.queuedSceneId : null,
    patterns,
    scenes,
    midiMappings: Array.isArray(input?.midiMappings) ? input!.midiMappings : [],
    recordedEvents: Array.isArray(input?.recordedEvents) ? input!.recordedEvents.filter((e) => Number.isFinite(e.note) && Number.isFinite(e.beat)).map((e) => ({
      ...e,
      note: Math.max(0, Math.min(127, Math.round(e.note))),
      velocity: safeUnit(e.velocity, 0.8, 0, 1),
      channel: Math.max(0, Math.min(15, Math.round(Number(e.channel) || 0))),
      beat: Math.max(0, Number(e.beat)),
      durationBeats: safeUnit(e.durationBeats, 0.25, 0.03125, 128),
      ...(typeof e.patternId === "string" ? { patternId: e.patternId } : {}),
      ...(typeof e.trackId === "string" ? { trackId: e.trackId } : {}),
    })) : [],
    recordingPatternId: typeof input?.recordingPatternId === "string" && patterns.some((pattern) => pattern.id === input.recordingPatternId)
      ? input.recordingPatternId
      : null,
    recordingTrackId: typeof input?.recordingTrackId === "string"
      && patterns.some((pattern) => pattern.tracks.some((track) => track.id === input.recordingTrackId))
      ? input.recordingTrackId
      : null,
  };
}

export function stepsPerBar(signature: LoopTimeSignature): number {
  return signature === "3/4" || signature === "6/8" ? 12 : 16;
}

/** Interpola o valor de automação no passo musical atual. */
export function automationValue(track: LoopTrack, target: LoopAutomationTarget, step: number, fallback: number): number {
  const points = track.automation?.[target] ?? [];
  if (!points.length) return fallback;
  if (step <= points[0].step) return points[0].value;
  const last = points[points.length - 1];
  if (step >= last.step) return last.value;
  const nextIndex = points.findIndex((point) => point.step >= step);
  const next = points[nextIndex];
  const previous = points[nextIndex - 1];
  if (!next || !previous || next.step === previous.step) return previous?.value ?? fallback;
  const ratio = (step - previous.step) / (next.step - previous.step);
  return previous.value + (next.value - previous.value) * ratio;
}

/** Relógio compartilhado: o host chama tick() usando currentTime do AudioContext. */
export class SharedLoopClock {
  private lastStep = -1;
  private sceneQueued = false;
  private lastAudioTime: number | null = null;
  private wasPlaying = false;
  private phase = 0;
  private started = false;
  private lastFactor = 1;
  constructor(private readonly emit: (event: LoopClockEvent) => void) {}

  reset(): void { this.lastStep = -1; this.sceneQueued = false; this.lastAudioTime = null; this.wasPlaying = false; this.phase = 0; this.started = false; this.lastFactor = 1; }

  tick(state: LiveLoopsState, audioTime: number): void {
    if (!state.playing) { this.lastAudioTime = audioTime; this.wasPlaying = false; return; }
    const factor = state.quantize === "1/32" ? 2 : 1;
    const stepDuration = 60 / state.bpm / 4;
    if (factor !== this.lastFactor && this.wasPlaying) {
      // A troca de grade não deve despejar passos acumulados nem repetir o
      // passo atual. A fase musical continua, mas o cursor é reancorado na
      // nova resolução.
      this.lastStep = Math.floor(this.phase * factor);
      this.lastFactor = factor;
      this.lastAudioTime = audioTime;
      return;
    }
    this.lastFactor = factor;
    if (!this.wasPlaying) {
      this.lastStep = this.started ? Math.floor(this.phase * factor) : -1;
      this.started = true;
      this.wasPlaying = true;
      this.lastAudioTime = audioTime;
    } else if (this.lastAudioTime !== null) {
      const elapsed = audioTime - this.lastAudioTime;
      if (elapsed > 0.75) {
        this.lastStep = Math.floor(this.phase * factor);
        this.lastAudioTime = audioTime;
        this.sceneQueued = false;
      } else if (elapsed >= 0) {
        this.phase += elapsed / stepDuration;
        this.lastAudioTime = audioTime;
      }
    }
    const absoluteStep = Math.floor(this.phase * factor);
    if (absoluteStep <= this.lastStep) return;
    this.lastAudioTime = audioTime;
    const scene = state.scenes.find((candidate) => candidate.id === state.activeSceneId);
    const activePatternIds = new Set(scene?.patternIds ?? []);
    const activeTracks = state.patterns.filter((pattern) => activePatternIds.has(pattern.id)).flatMap((pattern) => pattern.tracks);
    const hasSolo = activeTracks.some((track) => track.solo);
    for (let step = this.lastStep + 1; step <= absoluteStep; step++) {
      const musicalStep = step / factor;
      const swingDelay = step % 2 === 1 ? stepDuration * state.swing * 0.5 : 0;
      this.emit({ type: "step", step: musicalStep, at: audioTime + swingDelay });
      for (const patternId of scene?.patternIds ?? []) {
        const pattern = state.patterns.find((candidate) => candidate.id === patternId);
        for (const track of pattern?.tracks ?? []) {
          // `musicalStep` já está na unidade da track (passos de 1/16),
          // inclusive quando a grade é 1/32. Multiplicar por `factor` aqui
          // dobraria indevidamente a duração e quebraria o retrigger do loop.
          const loopLength = track.length;
          const eventStep = musicalStep % loopLength;
          const events = track.events
            .map((event, index) => ({ event, index }))
            .filter(({ event }) => event.enabled && Math.abs(event.step - eventStep) < 0.001)
            .sort((a, b) => a.index - b.index);
          if (events.length && track.enabled && !track.muted && (!hasSolo || track.solo)) {
            for (const { event } of events) {
              this.emit({ type: "step", patternId: pattern?.id, trackId: track.id, event, trackVolume: track.volume, step: musicalStep, at: audioTime + swingDelay });
            }
          }
        }
      }
    }
    this.lastStep = absoluteStep;
    if (!state.queuedSceneId) this.sceneQueued = false;
    if (state.queuedSceneId && !this.sceneQueued && absoluteStep % (stepsPerBar(state.timeSignature) * factor) === 0) {
      this.sceneQueued = true;
      this.emit({ type: "scene", step: absoluteStep / factor, at: audioTime });
    }
  }
}
