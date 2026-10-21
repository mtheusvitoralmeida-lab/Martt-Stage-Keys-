/**
 * MARTT KEYS — tipos compartilhados do motor.
 * Este módulo é puro (sem DOM, sem Web Audio) para poder ser testado em Node.
 */

export const PART_IDS = [
  "PIANO",
  "RHODES",
  "STRINGS",
  "PAD",
  "SYNTH",
  "LEAD",
  "BELL",
  "BASS",
] as const;

export type PartId = (typeof PART_IDS)[number];

/** Ordem exata dos faders pedida pelo usuário. */
export const FADER_IDS = [
  "MASTER",
  "PIANO",
  "RHODES",
  "STRINGS",
  "PAD",
  "SYNTH",
  "LEAD",
  "BELL",
  "BASS",
  "FX",
] as const;

export type FaderId = (typeof FADER_IDS)[number];

export const FADER_LABEL: Record<FaderId, string> = {
  MASTER: "MASTER",
  PIANO: "PIANO",
  RHODES: "RHODES",
  STRINGS: "STRINGS",
  PAD: "PAD",
  SYNTH: "SYNTH",
  LEAD: "LEAD",
  BELL: "BELL",
  BASS: "BASS",
  FX: "FX",
};

export type ZoneMode = "FULL" | "LAYER" | "LEFT" | "RIGHT";

export type SoundCategory =
  | "PIANO"
  | "RHODES"
  | "STRINGS"
  | "PAD"
  | "SYNTH"
  | "LEAD"
  | "BELL"
  | "BASS"
  | "OTHER";

export const SOUND_CATEGORIES: SoundCategory[] = [
  "PIANO",
  "RHODES",
  "STRINGS",
  "PAD",
  "SYNTH",
  "LEAD",
  "BELL",
  "BASS",
  "OTHER",
];

/** Buffer PCM puro (intercalado não; canais separados). */
export interface PcmBuffer {
  sampleRate: number;
  length: number;
  channels: Float32Array[];
}

/** Zona de amostra: um intervalo de teclas/velocity que dispara um buffer. */
export interface SampleZone {
  keyLow: number;
  keyHigh: number;
  velLow: number;
  velHigh: number;
  rootKey: number;
  /** desafinação em cents */
  tuneCents: number;
  /** atenuação em dB (valor negativo reduz) */
  gainDb: number;
  /** -1 (esquerda) .. 1 (direita) */
  pan: number;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  /** envelope de volume em segundos / nível 0..1 */
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
  /** filtro passa-baixa por zona (Hz) */
  filterFc: number;
  filterQ: number;
  buffer: PcmBuffer;
  sampleName?: string;
}

export interface InstrumentDef {
  id: string;
  name: string;
  category: SoundCategory;
  source: "factory" | "sf2";
  /** id do SoundFont quando source === "sf2" */
  sf2Id?: string;
  bank?: number;
  program?: number;
  zones: SampleZone[];
  reverbSend?: number;
  chorusSend?: number;
}

export interface Sf2BankInfo {
  id: string;
  name: string;
  fileName: string;
  byteLength: number;
  sampleRate: number;
  presets: Sf2PresetInfo[];
  instruments: string[];
  importedAt: number;
  demo?: boolean;
  /** false quando o binário do banco não pôde ser gravado localmente */
  persisted?: boolean;
}

export interface Sf2PresetInfo {
  name: string;
  bank: number;
  program: number;
  /** Program Change (0..127) quando disponível no banco */
  programChange: number | null;
  instruments: string[];
  zoneCount: number;
}

export interface PartState {
  id: PartId;
  instrumentId: string | null;
  /** volume real da parte em dB (-60 = mudo) */
  volumeDb: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  octave: number;
  transpose: number;
  zone: ZoneMode;
  toneEq?: ToneEqState;
}

export interface EqState {
  on: boolean;
  low: number;
  lowFc: number;
  mid: number;
  midFc: number;
  midQ: number;
  high: number;
  highFc: number;
}

/** EQ musical independente de cada parte: grave, médio-grave, médio e agudo. */
export interface ToneEqState {
  on: boolean;
  low: number;
  lowMid: number;
  mid: number;
  high: number;
  lowFc: number;
  lowMidFc: number;
  midFc: number;
  highFc: number;
}

export interface CompState {
  on: boolean;
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
  makeup: number;
}

export interface ReverbState {
  on: boolean;
  size: number;
  decay: number;
  damp: number;
  mix: number;
}

export interface DelayState {
  on: boolean;
  time: number;
  feedback: number;
  mix: number;
  pingpong: boolean;
}

export interface ChorusState {
  on: boolean;
  rate: number;
  depth: number;
  mix: number;
  spread: number;
}

export interface CreativeFxState {
  on: boolean;
  drive: number;
  cutoff: number;
  resonance: number;
  phaserRate: number;
  phaserDepth: number;
  phaserMix: number;
}

export interface GlideState {
  on: boolean;
  time: number;
}

export interface MidiMapping {
  id: string;
  /** caminho do controle, ex.: "part.PIANO.volume" | "fx.reverb.mix" | "master.volume" */
  target: string;
  cc: number;
  /** 0..15 ou "any" */
  channel: number | "any";
  min: number;
  max: number;
}

export interface MidiState {
  channel: number | "any";
  programChange: boolean;
  mappings: MidiMapping[];
}

export interface PresetData {
  id: string;
  name: string;
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  factory?: boolean;
  parts: PartState[];
  splitPoint: number;
  eq: EqState;
  comp: CompState;
  reverb: ReverbState;
  delay: DelayState;
  chorus: ChorusState;
  creative: CreativeFxState;
  glide: GlideState;
  midi: MidiState;
  /** níveis do MASTER e do retorno de FX salvos junto do preset */
  master?: MasterState;
}

export interface MasterState {
  volumeDb: number;
  fxDb: number;
}

export type ContinuousPadId = "ambient" | "worship" | "warm" | "strings" | "choir" | "shimmer" | "cinematic";
export type DrumPadId = "kick" | "snare" | "clap" | "hat" | "cymbal" | "tom" | "shaker" | "perc";
export type PadMode = "CONTINUOUS" | "DRUMS";
export type StationPadBank = "AMBIENT" | "WORSHIP" | "CINEMATIC" | "WARM" | "SYNTH";

export interface StagePadsState {
  mode: PadMode;
  bank: StationPadBank;
  /** Módulos visíveis no modo de performance, para limpar a tela durante o show. */
  modules: {
    continuous: boolean;
    drums: boolean;
    clock: boolean;
    fx: boolean;
  };
  /** Presets de acesso imediato atribuídos aos slots do palco. */
  quickSlots: Array<string | null>;
  continuousOn: Record<ContinuousPadId, boolean>;
  continuousVolume: Record<ContinuousPadId, number>;
  continuousTranspose: Record<ContinuousPadId, number>;
  drumVolume: Record<DrumPadId, number>;
  drumPitch: Record<DrumPadId, number>;
  drumTone: Record<DrumPadId, number>;
  drumSampleName: Record<DrumPadId, string>;
  kit: "GOSPEL" | "WORSHIP" | "POP" | "ELECTRONIC";
  bpm: number;
  metronome: boolean;
  loop: boolean;
  loopPattern: "GOSPEL" | "WORSHIP" | "POP" | "ELECTRONIC";
  padReverb: number;
  padDelay: number;
  padChorus: number;
  padFilter: number;
  padComp: number;
}

export interface LibraryEntry {
  instrument: InstrumentDef;
  favorite: boolean;
  imported: boolean;
  sf2Id?: string;
  addedAt: number;
  tags: string[];
}

/** ---------------------------------------------------------------- utilidades */

export function dbToGain(db: number): number {
  if (db <= -60) return 0;
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  if (gain <= 1e-6) return -60;
  return 20 * Math.log10(gain);
}

/** Curva de fader de console: posição 0..1 -> dB (-60 .. +6). */
export function faderPosToDb(pos: number): number {
  const p = Math.min(1, Math.max(0, pos));
  if (p <= 0.0005) return -60;
  // curva em três trechos, semelhante a um taper de console real
  const db = -60 + 66 * Math.pow(p, 0.62) - 6 * Math.pow(1 - p, 2.2);
  return Math.max(-60, Math.min(6, db));
}

export function faderDbToPos(db: number): number {
  if (db <= -60) return 0;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (faderPosToDb(mid) < db) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function formatDb(db: number): string {
  if (db <= -60) return "-inf";
  const v = db > 0 ? `+${db.toFixed(1)}` : db.toFixed(1);
  return `${v}`;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function midiToName(midi: number): string {
  const m = Math.round(midi);
  const name = NOTE_NAMES[((m % 12) + 12) % 12];
  const octave = Math.floor(m / 12) - 1;
  return `${name}${octave}`;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function isBlackKey(midi: number): boolean {
  const n = ((midi % 12) + 12) % 12;
  return n === 1 || n === 3 || n === 6 || n === 8 || n === 10;
}

/** Resolve se uma parte toca determinada nota, considerando layers/split. */
export function partPlaysNote(part: PartState, midi: number, splitPoint: number): boolean {
  switch (part.zone) {
    case "FULL":
    case "LAYER":
      return true;
    case "LEFT":
      return midi < splitPoint;
    case "RIGHT":
      return midi >= splitPoint;
    default:
      return false;
  }
}

/** Nome legível de um alvo de MIDI learn. */
export function describeTarget(target: string): string {
  if (target === "master.volume") return "MASTER";
  if (target === "fx.return") return "FX RETURN";
  if (target.startsWith("part.")) {
    const [, id, prop] = target.split(".");
    if (prop === "volume") return `FADER ${id}`;
    if (prop === "pan") return `PAN ${id}`;
    return `${prop.toUpperCase()} ${id}`;
  }
  const map: Record<string, string> = {
    "fx.eq.low": "EQ LOW",
    "fx.eq.mid": "EQ MID",
    "fx.eq.high": "EQ HIGH",
    "fx.reverb.mix": "REVERB MIX",
    "fx.delay.mix": "DELAY MIX",
    "fx.chorus.mix": "CHORUS MIX",
    "fx.comp.threshold": "COMP THRESH",
    "fx.glide.time": "GLIDE TIME",
  };
  return map[target] ?? target.toUpperCase();
}
