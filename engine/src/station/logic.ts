/**
 * Lógica pura do Station Pads (sem Web Audio / DOM) — testável em Node.
 *
 *  - Estado padrão e migração de versões antigas (v1 → v2).
 *  - Mapeamento das 12 notas cromáticas (MidiNoteMapper).
 *  - Mapeamento MIDI dos Drum Pads (nota aprendida + General MIDI canal 10).
 *  - Detecção do formato de arquivos de áudio importados.
 */
import type {
  DrumKitId,
  DrumPadSlot,
  DrumPadsState,
  DrumSoundId,
  MusicalLayer,
  MusicalPadBank,
  MusicalPadsState,
  DrumPadBank,
  StagePadsState,
  StationClockState,
} from "../types";

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
export const OCTAVE_MIN = 1;
export const OCTAVE_MAX = 6;
export const MAX_LAYERS = 4;
export const MAX_DRUM_PADS = 8;
export const MUSICAL_BANK_COUNT = 6;
export const DRUM_BANK_COUNT = 6;
export const MAX_SAMPLE_SECONDS = 45;

export const STATION_GREEN = "#00C853";
export const STATION_NEON = "#39FF14";

export const DRUM_KITS: DrumKitId[] = ["GOSPEL", "WORSHIP", "POP", "ELECTRONIC"];
export const MUSICAL_BANK_LABELS = ["Ambient 1", "Ambient 2", "Worship 1", "Worship 2", "Cinematic", "Livre"];
export const DRUM_BANK_LABELS = ["Kit 01", "Kit 02", "Kit 03", "Kit 04", "Kit 05", "Kit 06"];
export const DRUM_KIT_LABELS: Record<DrumKitId, string> = {
  GOSPEL: "Gospel",
  WORSHIP: "Worship",
  POP: "Pop",
  ELECTRONIC: "Electronic",
};

export const DRUM_SOUNDS: DrumSoundId[] = [
  "kick", "snare", "clap", "hat", "openhat", "cymbal", "ride", "tom",
  "tomlow", "shaker", "perc", "rim", "conga", "tamb", "snap", "cowbell",
];

export const DRUM_SOUND_LABELS: Record<DrumSoundId, string> = {
  kick: "Kick",
  snare: "Snare",
  clap: "Clap",
  hat: "Hi-Hat",
  openhat: "Open Hat",
  cymbal: "Crash",
  ride: "Ride",
  tom: "Tom",
  tomlow: "Floor Tom",
  shaker: "Shaker",
  perc: "Wood Block",
  rim: "Rim Shot",
  conga: "Conga",
  tamb: "Pandeirola",
  snap: "Snap",
  cowbell: "Cowbell",
};

/** Mapa General MIDI (canal 10) → som de fábrica. */
export const GM_DRUM_MAP: Record<number, DrumSoundId> = {
  35: "kick", 36: "kick", 37: "rim", 38: "snare", 40: "snare", 39: "clap",
  42: "hat", 44: "hat", 46: "openhat", 49: "cymbal", 57: "cymbal", 51: "ride", 59: "ride",
  41: "tomlow", 43: "tomlow", 45: "tom", 47: "tom", 48: "tom", 50: "tom",
  82: "shaker", 70: "shaker", 76: "perc", 77: "perc", 62: "conga", 63: "conga", 64: "conga",
  54: "tamb", 56: "cowbell",
};

export const PAD_COLOR_SWATCHES = [
  "#00C853", "#39FF14", "#00B8D4", "#2979FF", "#7C4DFF", "#D500F9",
  "#FF1744", "#FF6D00", "#FFD600", "#AEEA00", "#1DE9B6", "#ECEFF1",
];

export const MUSICAL_PALETTES: Record<string, { label: string; colors: string[]; active: string }> = {
  verde: { label: "Verde Martt", colors: Array(12).fill("#0E3B22"), active: STATION_NEON },
  natural: {
    label: "Naturais e acidentes",
    colors: NOTE_NAMES.map((n) => (n.includes("#") ? "#0A2416" : "#14532D")),
    active: STATION_NEON,
  },
  arcoiris: {
    label: "Arco-íris",
    colors: ["#B71C1C", "#BF360C", "#E65100", "#F57F17", "#827717", "#1B5E20", "#004D40", "#006064", "#01579B", "#1A237E", "#4A148C", "#880E4F"],
    active: "#FFFFFF",
  },
  oceano: { label: "Oceano", colors: Array(12).fill("#06324A"), active: "#00E5FF" },
  sunset: { label: "Pôr do sol", colors: Array(12).fill("#4A1A0A"), active: "#FFAB40" },
};

const DEFAULT_DRUM_COLORS: Partial<Record<DrumSoundId, string>> = {
  kick: "#FF1744", snare: "#FF6D00", clap: "#FFD600", hat: "#00C853",
  openhat: "#1DE9B6", cymbal: "#00B8D4", tom: "#2979FF", shaker: "#7C4DFF", perc: "#D500F9",
};

export function noteName(index: number): string {
  return NOTE_NAMES[((index % 12) + 12) % 12];
}

/** Nota MIDI real de um bloco (convenção C4 = 60, portanto C{n} = 12·(n+1)). */
export function musicalPadMidi(index: number, octave: number, octaveShift = 0): number {
  const midi = 12 * (octave + 1) + index + 12 * octaveShift;
  return Math.max(0, Math.min(127, midi));
}

export function midiLabel(midi: number): string {
  return `${noteName(midi)}${Math.floor(midi / 12) - 1}`;
}

/** Índice do bloco disparado por uma nota MIDI (ou null). */
export function musicalPadForMidi(note: number, m: Pick<MusicalPadsState, "midiMode" | "midiBase" | "midiNotes">): number | null {
  if (m.midiMode === "OFF") return null;
  if (m.midiMode === "CUSTOM") {
    const idx = m.midiNotes.findIndex((n) => n === note);
    return idx >= 0 ? idx : null;
  }
  const rel = note - m.midiBase;
  return rel >= 0 && rel < 12 ? rel : null;
}

/** Drum Pad disparado por uma nota (aprendida tem prioridade; depois GM no canal 10). */
export function drumPadForMidi(note: number, channel: number, drums: Pick<DrumPadsState, "pads" | "gmChannel10">): DrumPadSlot | null {
  const learned = drums.pads.find((p) => p.midiNote === note);
  if (learned) return learned;
  if (drums.gmChannel10 && channel === 9) {
    const sound = GM_DRUM_MAP[note];
    if (!sound) return null;
    return (
      drums.pads.find((p) => p.role === sound) ??
      drums.pads.find((p) => p.source.kind === "factory" && p.source.sound === sound) ??
      null
    );
  }
  return null;
}

export type AudioFormat = "mp3" | "wav" | "ogg" | "m4a" | "flac" | "aac";

/** Identifica o formato pelo cabeçalho (não confia só na extensão). */
export function detectAudioFormat(bytes: Uint8Array): AudioFormat | null {
  if (bytes.length < 12) return null;
  const s = (o: number, n: number) => String.fromCharCode(...bytes.subarray(o, o + n));
  if (s(0, 3) === "ID3") return "mp3";
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    // sync MPEG; layer 00 = ADTS/AAC
    return (bytes[1] & 0x06) === 0 ? "aac" : "mp3";
  }
  if (s(0, 4) === "RIFF" && s(8, 4) === "WAVE") return "wav";
  if (s(0, 4) === "OggS") return "ogg";
  if (s(0, 4) === "fLaC") return "flac";
  if (s(4, 4) === "ftyp") return "m4a";
  return null;
}

export function uid(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function factoryDrumPad(sound: DrumSoundId, id = `dp-${sound}`): DrumPadSlot {
  return {
    id,
    name: DRUM_SOUND_LABELS[sound].toUpperCase(),
    color: DEFAULT_DRUM_COLORS[sound] ?? STATION_GREEN,
    volume: sound === "kick" ? 0.85 : sound === "hat" || sound === "shaker" ? 0.6 : 0.72,
    pitch: 0,
    tone: 0.85,
    reverb: sound === "cymbal" || sound === "ride" ? 0.18 : 0.08,
    effect: "none",
    effectAmount: 0,
    source: { kind: "factory", sound },
    role: sound,
    midiNote: null,
  };
}

export const DEFAULT_DRUM_LAYOUT: DrumSoundId[] = ["kick", "snare", "clap", "hat", "openhat", "cymbal", "tom", "shaker"];

export function defaultMusicalLayer(): MusicalLayer {
  return { id: "layer-main", timbreId: "station.warm-pad", name: "Warm Pad", volume: 0.85, octaveShift: 0, on: true };
}

export function defaultMusical(): MusicalPadsState {
  return {
    layers: [defaultMusicalLayer()],
    octave: 3,
    volume: 0.72,
    noteVolume: Array(12).fill(1),
    colors: [...MUSICAL_PALETTES.verde.colors],
    activeColor: STATION_NEON,
    playMode: "LATCH",
    attack: 0.9,
    release: 2.4,
    fx: { reverb: 0.55, reverbLevel: 0.38, delay: 0, chorus: 0.18, filter: 0.9, comp: 0.2 },
    midiMode: "OCTAVE",
    midiBase: 24,
    midiNotes: Array(12).fill(null),
  };
}

export function defaultDrums(): DrumPadsState {
  return {
    kit: "GOSPEL",
    volume: 0.8,
    pads: DEFAULT_DRUM_LAYOUT.map((s) => factoryDrumPad(s)),
    size: "M",
    gmChannel10: true,
    fx: { reverb: 0.18, delay: 0, filter: 0.95, comp: 0.3 },
  };
}

export function defaultClock(): StationClockState {
  return { bpm: 78, metronome: false, loop: false, loopPattern: "GOSPEL" };
}

export function defaultMusicalBanks(): MusicalPadBank[] {
  return MUSICAL_BANK_LABELS.map((name, i) => ({ id: `musical-${i + 1}`, name, state: defaultMusical() }));
}

export function defaultDrumBanks(): DrumPadBank[] {
  return DRUM_BANK_LABELS.map((name, i) => {
    const d = defaultDrums();
    d.kit = DRUM_KITS[i % DRUM_KITS.length];
    d.pads = d.pads.map((p) => ({ ...p, id: `drum-${i + 1}-${p.source.kind === "factory" ? p.source.sound : p.id}` }));
    return { id: `drums-${i + 1}`, name, ...d };
  });
}

export function defaultStationState(): StagePadsState {
  const musicalBanks = defaultMusicalBanks();
  const drumBanks = defaultDrumBanks();
  return { version: 3, tab: "MUSICAL", musical: musicalBanks[0].state, drums: drumBanks[0], musicalBanks, drumBanks, activeMusicalBank: 0, activeDrumBank: 0, clock: defaultClock(), activeSetId: null };
}

/* ------------------------------------------------------------ sanitização */

const clamp = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.max(lo, Math.min(hi, n));
};
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
const isKit = (v: unknown): v is DrumKitId => typeof v === "string" && (DRUM_KITS as string[]).includes(v);
const isSound = (v: unknown): v is DrumSoundId => typeof v === "string" && (DRUM_SOUNDS as string[]).includes(v);

function sanitizeLayer(raw: Partial<MusicalLayer> | undefined, i: number): MusicalLayer | null {
  if (!raw || typeof raw.timbreId !== "string" || !raw.timbreId) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `layer-${i}`,
    timbreId: raw.timbreId,
    name: typeof raw.name === "string" && raw.name ? raw.name : raw.timbreId,
    volume: clamp(raw.volume, 0, 1, 0.85),
    octaveShift: Math.round(clamp(raw.octaveShift, -1, 2, 0)),
    on: raw.on !== false,
  };
}

export function sanitizeMusical(raw: Partial<MusicalPadsState> | undefined): MusicalPadsState {
  const d = defaultMusical();
  if (!raw || typeof raw !== "object") return d;
  const layers = (Array.isArray(raw.layers) ? raw.layers : [])
    .map((l, i) => sanitizeLayer(l, i))
    .filter((l): l is MusicalLayer => !!l)
    .slice(0, MAX_LAYERS);
  const twelve = <T>(arr: unknown, fb: T[], ok: (v: unknown) => v is T): T[] =>
    Array.from({ length: 12 }, (_, i) => (Array.isArray(arr) && ok(arr[i]) ? (arr[i] as T) : fb[i]));
  const isVol = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
  const isNote = (v: unknown): v is number | null => v === null || (typeof v === "number" && v >= 0 && v <= 127);
  const fx = raw.fx ?? d.fx;
  const modes = ["LATCH", "HOLD", "SOLO"];
  const midiModes = ["OFF", "OCTAVE", "CUSTOM"];
  return {
    layers: layers.length ? layers : d.layers,
    octave: Math.round(clamp(raw.octave, OCTAVE_MIN, OCTAVE_MAX, d.octave)),
    volume: clamp(raw.volume, 0, 1, d.volume),
    noteVolume: twelve(raw.noteVolume, d.noteVolume, isVol),
    colors: twelve(raw.colors, d.colors, isHex),
    activeColor: isHex(raw.activeColor) ? raw.activeColor : d.activeColor,
    playMode: modes.includes(raw.playMode as string) ? (raw.playMode as MusicalPadsState["playMode"]) : d.playMode,
    attack: clamp(raw.attack, 0.005, 6, d.attack),
    release: clamp(raw.release, 0.05, 10, d.release),
    fx: {
      reverb: clamp(fx.reverb, 0, 1, d.fx.reverb),
      reverbLevel: clamp(fx.reverbLevel, 0, 1, d.fx.reverbLevel),
      delay: clamp(fx.delay, 0, 1, d.fx.delay),
      chorus: clamp(fx.chorus, 0, 1, d.fx.chorus),
      filter: clamp(fx.filter, 0, 1, d.fx.filter),
      comp: clamp(fx.comp, 0, 1, d.fx.comp),
    },
    midiMode: midiModes.includes(raw.midiMode as string) ? (raw.midiMode as MusicalPadsState["midiMode"]) : d.midiMode,
    midiBase: Math.round(clamp(raw.midiBase, 0, 116, d.midiBase)),
    midiNotes: twelve(raw.midiNotes, d.midiNotes, isNote),
  };
}

function sanitizeDrumPad(raw: Partial<DrumPadSlot> | undefined, i: number): DrumPadSlot | null {
  if (!raw || typeof raw !== "object") return null;
  let source: DrumPadSlot["source"] = { kind: "empty" };
  const src = raw.source as DrumPadSlot["source"] | undefined;
  if (src?.kind === "factory" && isSound(src.sound)) source = { kind: "factory", sound: src.sound };
  else if (src?.kind === "sample" && typeof src.sampleId === "string") {
    source = { kind: "sample", sampleId: src.sampleId, fileName: String(src.fileName ?? "áudio"), duration: clamp(src.duration, 0, 600, 0) };
  }
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `dp-${i}`,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 18) : `PAD ${i + 1}`,
    color: isHex(raw.color) ? raw.color : STATION_GREEN,
    volume: clamp(raw.volume, 0, 1, 0.72),
    pitch: Math.round(clamp(raw.pitch, -24, 24, 0)),
    tone: clamp(raw.tone, 0, 1, 0.85),
    reverb: clamp(raw.reverb, 0, 1, 0.08),
    effect: raw.effect === "reverb" || raw.effect === "delay" || raw.effect === "filter" || raw.effect === "chorus" || raw.effect === "phaser" || raw.effect === "compressor" ? raw.effect : "none",
    effectAmount: clamp(raw.effectAmount, 0, 1, 0),
    source,
    role: isSound(raw.role) ? raw.role : null,
    midiNote: typeof raw.midiNote === "number" && raw.midiNote >= 0 && raw.midiNote <= 127 ? raw.midiNote : null,
  };
}

export function sanitizeDrums(raw: Partial<DrumPadsState> | undefined): DrumPadsState {
  const d = defaultDrums();
  if (!raw || typeof raw !== "object") return d;
  const pads = Array.isArray(raw.pads)
    ? raw.pads.map((p, i) => sanitizeDrumPad(p, i)).filter((p): p is DrumPadSlot => !!p).slice(0, MAX_DRUM_PADS)
    : d.pads;
  const seen = new Set<string>();
  for (const p of pads) {
    if (seen.has(p.id)) p.id = uid("dp-");
    seen.add(p.id);
  }
  const fx = raw.fx ?? d.fx;
  return {
    kit: isKit(raw.kit) ? raw.kit : d.kit,
    volume: clamp(raw.volume, 0, 1, d.volume),
    pads,
    size: raw.size === "L" || raw.size === "S" ? raw.size : "M",
    gmChannel10: raw.gmChannel10 !== false,
    fx: {
      reverb: clamp(fx.reverb, 0, 1, d.fx.reverb),
      delay: clamp(fx.delay, 0, 1, d.fx.delay),
      filter: clamp(fx.filter, 0, 1, d.fx.filter),
      comp: clamp(fx.comp, 0, 1, d.fx.comp),
    },
  };
}

export function sanitizeClock(raw: Partial<StationClockState> | undefined): StationClockState {
  const d = defaultClock();
  if (!raw || typeof raw !== "object") return d;
  return {
    bpm: Math.round(clamp(raw.bpm, 40, 240, d.bpm)),
    metronome: raw.metronome === true,
    loop: false, // nunca reabre o app tocando um loop sozinho
    loopPattern: isKit(raw.loopPattern) ? raw.loopPattern : d.loopPattern,
  };
}

function sanitizeBanks(raw: Record<string, unknown>, base: StagePadsState): StagePadsState {
  const musicalRaw = Array.isArray(raw.musicalBanks) ? raw.musicalBanks : [];
  const drumRaw = Array.isArray(raw.drumBanks) ? raw.drumBanks : [];
  const musicalBanks = base.musicalBanks.map((fallback, i) => {
    const item = musicalRaw[i] as Partial<MusicalPadBank> | undefined;
    return {
      id: fallback.id,
      name: typeof item?.name === "string" ? item.name : fallback.name,
      state: sanitizeMusical((item?.state ?? fallback.state) as Partial<MusicalPadsState>),
    };
  });
  const drumBanks = base.drumBanks.map((fallback, i) => {
    const item = drumRaw[i] as Partial<DrumPadBank> | undefined;
    const d = sanitizeDrums(item ?? fallback);
    return {
      ...d,
      id: fallback.id,
      name: typeof item?.name === "string" ? item.name : fallback.name,
      // A migration may run repeatedly after every WebView restart. Do not
      // prefix an already canonical ID again: sample references and MIDI
      // learning depend on the identifier remaining stable across reloads.
      pads: d.pads.map((p, j) => ({
        ...p,
        id: p.id.startsWith(`drum-${i + 1}-`) ? p.id : `drum-${i + 1}-${j}-${p.id}`,
      })),
    };
  });
  const mi = Math.max(0, Math.min(musicalBanks.length - 1, typeof raw.activeMusicalBank === "number" ? Math.floor(raw.activeMusicalBank) : 0));
  const di = Math.max(0, Math.min(drumBanks.length - 1, typeof raw.activeDrumBank === "number" ? Math.floor(raw.activeDrumBank) : 0));
  return { ...base, musicalBanks, drumBanks, activeMusicalBank: mi, activeDrumBank: di, musical: musicalBanks[mi].state, drums: drumBanks[di] };
}

/** Converte o estado salvo (qualquer versão) para o formato atual. */
export function migrateStationState(raw: unknown): StagePadsState {
  const base = defaultStationState();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  if (r.version === 3) {
    const current = {
      ...base,
      tab: (r.tab === "DRUMS" ? "DRUMS" : "MUSICAL") as StagePadsState["tab"],
      musical: sanitizeMusical(r.musical as Partial<MusicalPadsState>),
      drums: sanitizeDrums(r.drums as Partial<DrumPadsState>),
      clock: sanitizeClock(r.clock as Partial<StationClockState>),
      activeSetId: typeof r.activeSetId === "string" ? r.activeSetId : null,
    };
    // Some early v3 snapshots wrote the active state but not the new bank
    // arrays yet. Preserve that state instead of silently replacing it with
    // factory defaults when sanitizeBanks has no entries to read.
    if (!Array.isArray(r.musicalBanks)) current.musicalBanks[0].state = current.musical;
    if (!Array.isArray(r.drumBanks)) current.drumBanks[0] = { ...current.drums, id: "drums-1", name: DRUM_BANK_LABELS[0] };
    return sanitizeBanks(r, current);
  }
  if (r.version === 2) {
    const current = {
      ...base,
      tab: (r.tab === "DRUMS" ? "DRUMS" : "MUSICAL") as StagePadsState["tab"],
      musical: sanitizeMusical(r.musical as Partial<MusicalPadsState>),
      drums: sanitizeDrums(r.drums as Partial<DrumPadsState>),
      clock: sanitizeClock(r.clock as Partial<StationClockState>),
      activeSetId: typeof r.activeSetId === "string" ? r.activeSetId : null,
    };
    current.musicalBanks[0].state = current.musical;
    current.drumBanks[0] = { ...current.drums, id: "drums-1", name: DRUM_BANK_LABELS[0] };
    return current;
  }
  // v1 (Continuous Pads/8 drums fixos): aproveita kit, BPM, volumes e efeitos
  if (isKit(r.kit)) base.drums.kit = r.kit;
  if (typeof r.bpm === "number") base.clock.bpm = Math.round(clamp(r.bpm, 40, 240, 78));
  if (isKit(r.loopPattern)) base.clock.loopPattern = r.loopPattern;
  base.clock.metronome = r.metronome === true;
  if (r.mode === "DRUMS") base.tab = "DRUMS";
  const vol = r.drumVolume as Record<string, number> | undefined;
  const pitch = r.drumPitch as Record<string, number> | undefined;
  const tone = r.drumTone as Record<string, number> | undefined;
  for (const pad of base.drums.pads) {
    const key = pad.source.kind === "factory" ? pad.source.sound : "";
    if (vol && typeof vol[key] === "number") pad.volume = clamp(vol[key], 0, 1, pad.volume);
    if (pitch && typeof pitch[key] === "number") pad.pitch = Math.round(clamp(pitch[key], -24, 24, 0));
    if (tone && typeof tone[key] === "number") pad.tone = clamp(tone[key], 0, 1, pad.tone);
  }
  if (typeof r.padReverb === "number") base.musical.fx.reverbLevel = clamp(r.padReverb, 0, 1, base.musical.fx.reverbLevel);
  if (typeof r.padChorus === "number") base.musical.fx.chorus = clamp(r.padChorus, 0, 1, base.musical.fx.chorus);
  if (typeof r.padFilter === "number") base.musical.fx.filter = clamp(r.padFilter, 0, 1, base.musical.fx.filter);
  return base;
}

/** Ordem de varredura dos pads tocados pelo loop rítmico. */
export function roleSlot(pads: DrumPadSlot[], role: DrumSoundId): DrumPadSlot | null {
  return pads.find((p) => p.role === role) ?? null;
}
