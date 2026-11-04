/**
 * Estado da aplicação (store observável, sem framework).
 */

import {
  PART_IDS,
  type CompState,
  type ChorusState,
  type CreativeFxState,
  type DelayState,
  type EqState,
  type GlideState,
  type MasterState,
  type MidiState,
  type PartState,
  type PartId,
  type PresetData,
  type ReverbState,
  type StagePadsState,
  type ToneEqState,
} from "../types";
import { defaultStationState, migrateStationState } from "../station/logic";
import { DEFAULT_WAVE3_STATE, type Wave3State } from "../audio/wave3";
import { createDefaultLiveLoops, sanitizeLiveLoops, type LiveLoopsState } from "../loops/loopfyli";

export type TabId = "KEYS" | "MIXER" | "FX" | "SOUND" | "PRESET" | "MIDI" | "ZONES" | "PADS" | "WAVE3" | "LOOPFYLI";

export interface NoteDetectUi {
  running: boolean;
  error: string | null;
  noteName: string;
  octave: number | null;
  cents: number;
  level: number;
}

export interface ChordUi {
  name: string;
  notes: string;
  degrees: string;
  alternatives: string[];
}

export interface UiState {
  tab: TabId;
  /** nota mais grave visível no teclado virtual */
  keyboardBase: number;
  activePart: PartId;
  learnTarget: string | null;
  status: string;
  busy: string | null;
  noteDetect: NoteDetectUi;
  sf2Search: string;
  sf2Tab: "FACTORY" | "MYSF2" | "IMPORTED" | "FAVORITES";
  presetSearch: string;
  meterTick: number;
  /** passo atual do relógio Loopfyli, somente visual e não persistido */
  loopStep: number;
  /** última nota tocada (display digital) */
  lastNote: string;
  /** acorde formado pelas notas pressionadas */
  chord: ChordUi;
  /** aviso curto exibido no display */
  toast: string;
}

export interface AppState {
  preset: PresetData;
  master: MasterState;
  pads: StagePadsState;
  wave3: Wave3State;
  /** Estado Wave-3 isolado por parte; wave3 mantém compatibilidade com estados antigos. */
  wave3ByPart: Partial<Record<PartId, Wave3State>>;
  /** Patterns e scenes do Live Loops, compartilhados com o relógio musical. */
  liveLoops: LiveLoopsState;
  ui: UiState;
}

export const DEFAULT_EQ: EqState = {
  on: true,
  low: 0,
  lowFc: 160,
  mid: 0,
  midFc: 1000,
  midQ: 1,
  high: 0,
  highFc: 4200,
};

export const DEFAULT_COMP: CompState = {
  on: true,
  threshold: -16,
  ratio: 3.5,
  attack: 0.008,
  release: 0.22,
  makeup: 0,
};

export const DEFAULT_REVERB: ReverbState = {
  on: true,
  size: 0.42,
  decay: 0.5,
  damp: 0.35,
  mix: 0.22,
};

export const DEFAULT_DELAY: DelayState = {
  on: false,
  time: 0.34,
  feedback: 0.28,
  mix: 0,
  pingpong: false,
};

export const DEFAULT_CHORUS: ChorusState = {
  on: true,
  rate: 0.55,
  depth: 0.4,
  mix: 0.18,
  spread: 0.7,
};

export const DEFAULT_CREATIVE: CreativeFxState = {
  on: false,
  drive: 0,
  cutoff: 12000,
  resonance: 0.15,
  phaserRate: 0.35,
  phaserDepth: 0.45,
  phaserMix: 0,
};

export const DEFAULT_GLIDE: GlideState = { on: false, time: 0.12 };

export const DEFAULT_TONE_EQ: ToneEqState = {
  on: true,
  low: 0,
  lowMid: 0,
  mid: 0,
  high: 0,
  lowFc: 110,
  lowMidFc: 360,
  midFc: 1400,
  highFc: 5200,
};

export const DEFAULT_MIDI: MidiState = {
  channel: "any",
  programChange: true,
  mappings: [],
};

export const DEFAULT_STAGE_PADS: StagePadsState = defaultStationState();
export function defaultParts(): PartState[] {
  return PART_IDS.map((id, i) => ({
    id,
    instrumentId: null,
    volumeDb: i === 0 ? -4 : -8,
    pan: 0,
    mute: false,
    solo: false,
    octave: 0,
    transpose: 0,
    zone: "FULL",
    toneEq: { ...DEFAULT_TONE_EQ },
  }));
}

export function createPreset(name = "Init", id = `p${Date.now().toString(36)}`): PresetData {
  const now = Date.now();
  return {
    id,
    name,
    favorite: false,
    createdAt: now,
    updatedAt: now,
    parts: defaultParts(),
    splitPoint: 60,
    eq: { ...DEFAULT_EQ },
    comp: { ...DEFAULT_COMP },
    reverb: { ...DEFAULT_REVERB },
    delay: { ...DEFAULT_DELAY },
    chorus: { ...DEFAULT_CHORUS },
    creative: { ...DEFAULT_CREATIVE },
    glide: { ...DEFAULT_GLIDE },
    midi: { ...DEFAULT_MIDI, mappings: [] },
    liveLoops: createDefaultLiveLoops(),
  };
}

function deepClone<T>(value: T): T {
  const sc = (globalThis as { structuredClone?: <U>(v: U) => U }).structuredClone;
  if (sc) return sc(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

export type Listener = (state: AppState) => void;

export function createInitialState(): AppState {
  return {
    preset: createPreset(),
    master: { volumeDb: 0, fxDb: -3 },
    pads: defaultStationState(),
    wave3: structuredClone(DEFAULT_WAVE3_STATE),
    wave3ByPart: { PIANO: structuredClone(DEFAULT_WAVE3_STATE) },
    liveLoops: createDefaultLiveLoops(),
    ui: {
      tab: "KEYS",
      keyboardBase: 48,
      activePart: "PIANO",
      learnTarget: null,
      status: "PRONTO",
      busy: null,
      noteDetect: { running: false, error: null, noteName: "", octave: null, cents: 0, level: 0 },
      sf2Search: "",
      sf2Tab: "FACTORY",
      presetSearch: "",
      meterTick: 0,
      loopStep: -1,
      lastNote: "--",
      chord: { name: "", notes: "", degrees: "", alternatives: [] },
      toast: "",
    },
  };
}

export class Store {
  private state: AppState;
  private listeners = new Set<Listener>();
  private scheduled = false;

  constructor(initial?: Partial<AppState>) {
    const base = createInitialState();
    this.state = {
      preset: initial?.preset ?? base.preset,
      master: initial?.master ?? base.master,
      pads: initial?.pads ? migrateStationState(initial.pads) : base.pads,
      wave3: initial?.wave3 ? structuredClone(initial.wave3) : structuredClone(base.wave3),
      wave3ByPart: initial?.wave3ByPart ? structuredClone(initial.wave3ByPart) : structuredClone(base.wave3ByPart),
      liveLoops: sanitizeLiveLoops(initial?.liveLoops ?? base.liveLoops),
      ui: { ...base.ui, ...(initial?.ui ?? {}) },
    };
  }

  get(): AppState {
    return this.state;
  }

  /** Atualiza o estado com uma cópia rasa e notifica os inscritos. */
  update(mutator: (draft: AppState) => void): void {
    const draft = deepClone(this.state);
    mutator(draft);
    this.state = draft;
    this.scheduleNotify();
  }

  /** Atualização leve (sem clone profundo) para dados de UI de alta frequência. */
  patchUi(patch: Partial<UiState>): void {
    this.state = { ...this.state, ui: { ...this.state.ui, ...patch } };
    this.scheduleNotify();
  }

  replacePreset(preset: PresetData): void {
    this.state = { ...this.state, preset };
    this.scheduleNotify();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private scheduleNotify(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    const run = (): void => {
      this.scheduled = false;
      for (const l of this.listeners) l(this.state);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  notifyNow(): void {
    for (const l of this.listeners) l(this.state);
  }
}
