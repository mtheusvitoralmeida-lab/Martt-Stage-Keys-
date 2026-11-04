/**
 * MARTT KEYS — tipos compartilhados do motor.
 * Este módulo é puro (sem DOM, sem Web Audio) para poder ser testado em Node.
 */

import type { Wave3State } from "./audio/wave3";
import type { LiveLoopsState } from "./loops/loopfyli";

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
  /** impressão digital local para evitar importar o mesmo binário novamente */
  fingerprint?: string;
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
  /** parâmetros Wave-3 isolados por parte e salvos no próprio preset */
  wave3ByPart?: Partial<Record<PartId, Wave3State>>;
  /** patterns/scenes do Live Loops salvos com a performance */
  liveLoops?: LiveLoopsState;
}

export interface MasterState {
  volumeDb: number;
  fxDb: number;
}

/* ------------------------------------------------------------ STATION PADS */

/** Sons de bateria/percussão sintetizados de fábrica (por kit). */
export type DrumSoundId =
  | "kick" | "snare" | "clap" | "hat" | "openhat" | "cymbal" | "ride" | "tom"
  | "tomlow" | "shaker" | "perc" | "rim" | "conga" | "tamb" | "snap" | "cowbell";
export type DrumKitId = "GOSPEL" | "WORSHIP" | "POP" | "ELECTRONIC";
export type StationTab = "MUSICAL" | "DRUMS";
/** LATCH: toque liga/desliga · HOLD: soa enquanto pressiona · SOLO: uma tonalidade por vez. */
export type MusicalPlayMode = "LATCH" | "HOLD" | "SOLO";
/** OFF: sem MIDI · OCTAVE: 12 notas a partir da nota base · CUSTOM: nota aprendida por bloco. */
export type MusicalMidiMode = "OFF" | "OCTAVE" | "CUSTOM";

export interface MusicalLayer {
  id: string;
  timbreId: string;
  name: string;
  volume: number;
  /** deslocamento de oitava desta camada (-1, 0, +1, +2) */
  octaveShift: number;
  on: boolean;
}

export interface MusicalFxState {
  /** intensidade/cauda do reverb (tamanho + decaimento) */
  reverb: number;
  /** nível do efeito (mix wet) */
  reverbLevel: number;
  delay: number;
  chorus: number;
  /** filtro passa-baixa 0 (fechado) .. 1 (aberto) */
  filter: number;
  comp: number;
}

export interface MusicalPadsState {
  layers: MusicalLayer[];
  /** oitava dos blocos: C{octave}, convenção C4 = MIDI 60 */
  octave: number;
  volume: number;
  noteVolume: number[];
  colors: string[];
  activeColor: string;
  playMode: MusicalPlayMode;
  attack: number;
  release: number;
  fx: MusicalFxState;
  midiMode: MusicalMidiMode;
  /** nota MIDI que dispara o bloco C no modo OCTAVE */
  midiBase: number;
  midiNotes: Array<number | null>;
}

export type DrumSource =
  | { kind: "factory"; sound: DrumSoundId }
  | { kind: "sample"; sampleId: string; fileName: string; duration: number }
  | { kind: "empty" };

export interface DrumPadSlot {
  id: string;
  name: string;
  color: string;
  volume: number;
  /** afinação em semitons */
  pitch: number;
  /** brilho (filtro) 0..1 */
  tone: number;
  /** envio individual para o reverb do próprio disparo, 0..1 */
  reverb: number;
  /** processamento individual real aplicado somente a este bloco */
  effect: "none" | "reverb" | "delay" | "filter" | "chorus" | "phaser" | "compressor";
  effectAmount: number;
  source: DrumSource;
  /** função usada pelos loops rítmicos (null = não participa) */
  role: DrumSoundId | null;
  midiNote: number | null;
}

export interface DrumFxState {
  reverb: number;
  delay: number;
  filter: number;
  comp: number;
}

export interface DrumPadsState {
  kit: DrumKitId;
  volume: number;
  pads: DrumPadSlot[];
  /** tamanho dos blocos: L grande · M médio · S compacto */
  size: "L" | "M" | "S";
  /** aceita mapa General MIDI no canal 10 */
  gmChannel10: boolean;
  fx: DrumFxState;
}

/** Banco musical independente: cada banco mantém timbres, volumes e 12 notas. */
export interface MusicalPadBank {
  id: string;
  name: string;
  state: MusicalPadsState;
}

/** Banco persistente de oito Drum Pads; os IDs permanecem exclusivos por banco. */
export interface DrumPadBank extends DrumPadsState {
  id: string;
  name: string;
}

export interface StationClockState {
  bpm: number;
  metronome: boolean;
  loop: boolean;
  loopPattern: DrumKitId;
}

/** Estado persistente do Station Pads (Musical Pads + Drum Pads + clock). */
export interface StagePadsState {
  version: 3;
  tab: StationTab;
  musical: MusicalPadsState;
  drums: DrumPadsState;
  musicalBanks: MusicalPadBank[];
  drumBanks: DrumPadBank[];
  activeMusicalBank: number;
  activeDrumBank: number;
  clock: StationClockState;
  activeSetId: string | null;
}

/** Conjunto salvo pelo usuário (Salvar Set). */
export interface StationSet {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  musical: MusicalPadsState;
  drums: DrumPadsState;
  clock: StationClockState;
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
