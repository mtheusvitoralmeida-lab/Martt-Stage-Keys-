/**
 * LOOPFYLI — núcleo determinístico de Live Loops.
 *
 * Este módulo não cria timers por loop. Um único relógio musical agenda todos
 * os eventos e pode ser dirigido pelo AudioContext/Station Pads no runtime.
 */
import type { DrumSoundId, MidiMapping, PartId } from "../types";

export type LoopStepKind = "note" | "drum";
export type LoopDivision = "1/4" | "1/8" | "1/16" | "1/32";

export interface LoopEvent {
  step: number;
  kind: LoopStepKind;
  enabled: boolean;
  velocity: number;
  note?: number;
  durationSteps?: number;
  drum?: DrumSoundId;
  part?: PartId;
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
  division: LoopDivision;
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
  playing: boolean;
  recording: boolean;
  activeSceneId: string;
  queuedSceneId: string | null;
  patterns: LoopPattern[];
  scenes: LoopScene[];
  midiMappings: MidiMapping[];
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
    playing: false,
    recording: false,
    activeSceneId: "loop-scene-1",
    queuedSceneId: null,
    patterns: [pattern],
    scenes: [{ id: "loop-scene-1", name: "SCENE 1", patternIds: [pattern.id], quantize: "1/16" }],
    midiMappings: [],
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
              volume: Math.max(0, Math.min(1, Number(track.volume) || 0)),
              pan: Math.max(-1, Math.min(1, Number(track.pan) || 0)),
              length: Math.max(1, Math.min(128, Math.round(Number(track.length) || 16))),
              events: Array.isArray(track.events) ? track.events.filter((event) => Number.isFinite(event.step)).map((event) => ({
                ...event,
                step: Math.max(0, Math.round(event.step)),
                velocity: Math.max(0, Math.min(1, Number(event.velocity) || 0)),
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
        quantize: scene.quantize || "1/16",
      }))
    : base.scenes;
  const activeSceneId = scenes.some((scene) => scene.id === input?.activeSceneId) ? String(input!.activeSceneId) : scenes[0].id;
  return {
    ...base,
    ...input,
    bpm: Math.max(30, Math.min(240, Math.round(Number(input?.bpm) || base.bpm))),
    metronome: Boolean(input?.metronome),
    quantize: input?.quantize || base.quantize,
    playing: Boolean(input?.playing),
    recording: Boolean(input?.recording),
    activeSceneId,
    queuedSceneId: input?.queuedSceneId && scenes.some((scene) => scene.id === input.queuedSceneId) ? input.queuedSceneId : null,
    patterns,
    scenes,
    midiMappings: Array.isArray(input?.midiMappings) ? input!.midiMappings : [],
  };
}

/** Relógio compartilhado: o host chama tick() usando currentTime do AudioContext. */
export class SharedLoopClock {
  private lastStep = -1;
  private sceneQueued = false;
  private lastAudioTime: number | null = null;
  private wasPlaying = false;
  constructor(private readonly emit: (event: LoopClockEvent) => void) {}

  reset(): void { this.lastStep = -1; this.sceneQueued = false; this.lastAudioTime = null; this.wasPlaying = false; }

  tick(state: LiveLoopsState, audioTime: number): void {
    if (!state.playing) { this.lastAudioTime = audioTime; this.wasPlaying = false; return; }
    const stepsPerBeat = 4;
    const stepDuration = 60 / state.bpm / stepsPerBeat;
    const absoluteStep = Math.floor(audioTime / stepDuration);
    // A pausa deixa o AudioContext avançar. Ao retornar, reancora no passo
    // atual para não despejar todos os passos perdidos em uma única chamada.
    if (!this.wasPlaying || (this.lastAudioTime !== null && audioTime - this.lastAudioTime > 0.75)) {
      this.lastStep = absoluteStep - 1;
      this.sceneQueued = false;
    }
    this.wasPlaying = true;
    if (absoluteStep <= this.lastStep) return;
    this.lastAudioTime = audioTime;
    const scene = state.scenes.find((candidate) => candidate.id === state.activeSceneId);
    const activePatternIds = new Set(scene?.patternIds ?? []);
    const activeTracks = state.patterns.filter((pattern) => activePatternIds.has(pattern.id)).flatMap((pattern) => pattern.tracks);
    const hasSolo = activeTracks.some((track) => track.solo);
    for (let step = this.lastStep + 1; step <= absoluteStep; step++) {
      this.emit({ type: "step", step, at: step * stepDuration });
      for (const patternId of scene?.patternIds ?? []) {
        const pattern = state.patterns.find((candidate) => candidate.id === patternId);
        for (const track of pattern?.tracks ?? []) {
          const event = track.events.find((candidate) => candidate.enabled && candidate.step === step % track.length);
          if (event && track.enabled && !track.muted && (!hasSolo || track.solo)) {
            this.emit({ type: "step", patternId: pattern?.id, trackId: track.id, event, trackVolume: track.volume, step, at: step * stepDuration });
          }
        }
      }
    }
    this.lastStep = absoluteStep;
    if (!state.queuedSceneId) this.sceneQueued = false;
    if (state.queuedSceneId && !this.sceneQueued && absoluteStep % 16 === 0) {
      this.sceneQueued = true;
      this.emit({ type: "scene", step: absoluteStep, at: absoluteStep * stepDuration });
    }
  }
}
