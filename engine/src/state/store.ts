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

export type TabId = "KEYS" | "MIXER" | "FX" | "SOUND" | "PRESET" | "MIDI" | "ZONES" | "PADS";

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

export const DEFAULT_STAGE_PADS: StagePadsState = {
  mode: "CONTINUOUS",
  bank: "AMBIENT",
  modules: { continuous: true, drums: true, clock: true, fx: true },
  quickSlots: [null, null, null, null],
  continuousOn: { ambient: false, worship: false, warm: false, strings: false, choir: false, shimmer: false, cinematic: false },
  continuousVolume: { ambient: 0.62, worship: 0.58, warm: 0.6, strings: 0.52, choir: 0.45, shimmer: 0.4, cinematic: 0.5 },
  continuousTranspose: { ambient: 0, worship: 0, warm: 0, strings: 0, choir: 0, shimmer: 0, cinematic: 0 },
  drumVolume: { kick: 0.82, snare: 0.72, clap: 0.62, hat: 0.52, cymbal: 0.48, tom: 0.58, shaker: 0.45, perc: 0.5 },
  drumPitch: { kick: 0, snare: 0, clap: 0, hat: 0, cymbal: 0, tom: 0, shaker: 0, perc: 0 },
  drumTone: { kick: 0.78, snare: 0.72, clap: 0.68, hat: 0.76, cymbal: 0.82, tom: 0.66, shaker: 0.8, perc: 0.7 },
  drumSampleName: { kick: "Fábrica", snare: "Fábrica", clap: "Fábrica", hat: "Fábrica", cymbal: "Fábrica", tom: "Fábrica", shaker: "Fábrica", perc: "Fábrica" },
  kit: "GOSPEL",
  bpm: 78,
  metronome: false,
  loop: false,
  loopPattern: "GOSPEL",
  padReverb: 0.28,
  padDelay: 0,
  padChorus: 0.2,
  padFilter: 0.82,
  padComp: 0.22,
};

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
    pads: JSON.parse(JSON.stringify(DEFAULT_STAGE_PADS)) as StagePadsState,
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
      pads: {
        ...base.pads,
        ...(initial?.pads ?? {}),
        modules: { ...base.pads.modules, ...(initial?.pads?.modules ?? {}) },
        quickSlots: [...base.pads.quickSlots, ...(initial?.pads?.quickSlots ?? [])].slice(0, 4),
      },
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
