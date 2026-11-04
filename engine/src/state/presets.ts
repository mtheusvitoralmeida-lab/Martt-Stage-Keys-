/**
 * PRESETS: criação, persistência local, duplicação, favoritos, import/export.
 * Um preset guarda SoundFont/instrumento por parte, volume, pan, transpose,
 * octave, EQ, compressor, efeitos, glide, layers, split e MIDI mappings.
 */

import {
  DEFAULT_CHORUS,
  DEFAULT_CREATIVE,
  DEFAULT_COMP,
  DEFAULT_DELAY,
  DEFAULT_EQ,
  DEFAULT_GLIDE,
  DEFAULT_MIDI,
  DEFAULT_REVERB,
  DEFAULT_TONE_EQ,
  createPreset,
  defaultParts,
} from "./store";
import {
  PART_IDS,
  type ChorusState,
  type CreativeFxState,
  type CompState,
  type DelayState,
  type EqState,
  type GlideState,
  type MidiState,
  type PartId,
  type PartState,
  type PresetData,
  type ReverbState,
} from "../types";
import { sanitizeLiveLoops } from "../loops/loopfyli";

/**
 * Formato aceito na importação: tudo é opcional porque o arquivo vem de fora.
 */
export interface PresetInput
  extends Omit<
    Partial<PresetData>,
    "parts" | "eq" | "comp" | "reverb" | "delay" | "chorus" | "creative" | "glide" | "midi"
  > {
  parts?: (Partial<PartState> & { id: PartId })[];
  eq?: Partial<EqState>;
  comp?: Partial<CompState>;
  reverb?: Partial<ReverbState>;
  delay?: Partial<DelayState>;
  chorus?: Partial<ChorusState>;
  creative?: Partial<CreativeFxState>;
  glide?: Partial<GlideState>;
  midi?: Partial<MidiState>;
}

const STORAGE_KEY = "martt.presets.v1";

function preset(
  name: string,
  id: string,
  mutate: (p: PresetData) => void,
): PresetData {
  const p = createPreset(name, id);
  p.factory = true;
  // Os timbres de fábrica entram sem eco para resposta imediata.
  // O Delay continua disponível e pode ser ativado manualmente na aba FX.
  mutate(p);
  p.delay.on = false;
  p.delay.mix = 0;
  return p;
}

function part(p: PresetData, id: PartState["id"]): PartState {
  return p.parts.find((x) => x.id === id) ?? p.parts[0];
}

/** Presets de fábrica (demonstram layers, split e efeitos reais). */
export const FACTORY_PRESETS: PresetData[] = [
  preset("STAGE PIANO", "fac-stage-piano", (p) => {
    part(p, "PIANO").instrumentId = "factory.hymn-piano";
    part(p, "PIANO").volumeDb = -3;
    p.reverb.mix = 0.24;
    p.reverb.size = 0.5;
    p.comp.threshold = -14;
  }),
  preset("NIGHT RHODES", "fac-night-rhodes", (p) => {
    part(p, "RHODES").instrumentId = "factory.warm-rhodes";
    part(p, "RHODES").volumeDb = -4;
    p.chorus.on = true;
    p.chorus.mix = 0.32;
    p.chorus.depth = 0.5;
    p.reverb.mix = 0.3;
    p.delay.mix = 0.18;
    p.delay.time = 0.42;
    p.eq.low = 2;
    p.eq.high = -1;
  }),
  preset("LAYER WALL", "fac-layer-wall", (p) => {
    part(p, "PIANO").instrumentId = "factory.grand-piano";
    part(p, "PIANO").volumeDb = -6;
    part(p, "STRINGS").instrumentId = "factory.string-ensemble";
    part(p, "STRINGS").volumeDb = -10;
    part(p, "STRINGS").zone = "LAYER";
    part(p, "PAD").instrumentId = "factory.warm-pad";
    part(p, "PAD").volumeDb = -14;
    part(p, "PAD").zone = "LAYER";
    p.reverb.mix = 0.38;
    p.reverb.size = 0.66;
    p.reverb.decay = 0.6;
  }),
  preset("SPLIT BASS / PIANO", "fac-split-bass", (p) => {
    part(p, "BASS").instrumentId = "factory.synth-bass";
    part(p, "BASS").volumeDb = -4;
    part(p, "BASS").zone = "LEFT";
    part(p, "PIANO").instrumentId = "factory.grand-piano";
    part(p, "PIANO").volumeDb = -4;
    part(p, "PIANO").zone = "RIGHT";
    p.splitPoint = 60;
    p.eq.low = 3;
    p.comp.threshold = -18;
    p.comp.ratio = 4;
  }),
  preset("SYNTH LEAD", "fac-synth-lead", (p) => {
    part(p, "LEAD").instrumentId = "factory.glide-lead";
    part(p, "LEAD").volumeDb = -5;
    p.glide.on = true;
    p.glide.time = 0.16;
    p.delay.mix = 0.3;
    p.delay.time = 0.28;
    p.delay.feedback = 0.42;
    p.eq.mid = 2;
  }),
  preset("DIGITAL BELLS", "fac-digital-bells", (p) => {
    part(p, "BELL").instrumentId = "factory.digital-bell";
    part(p, "BELL").volumeDb = -5;
    p.reverb.mix = 0.45;
    p.reverb.size = 0.75;
    p.reverb.decay = 0.72;
    p.delay.mix = 0.22;
  }),
  preset("ANALOG STACK", "fac-analog-stack", (p) => {
    part(p, "SYNTH").instrumentId = "factory.analog-synth";
    part(p, "SYNTH").volumeDb = -6;
    part(p, "BASS").instrumentId = "factory.synth-bass";
    part(p, "BASS").volumeDb = -8;
    part(p, "BASS").zone = "LEFT";
    part(p, "SYNTH").zone = "RIGHT";
    p.splitPoint = 55;
    p.comp.ratio = 5;
    p.comp.threshold = -20;
  }),
];

/** -------------------------------------------------------------- persistência */

interface StoredPresets {
  version: number;
  user: PresetData[];
}

function readStore(): StoredPresets {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { version: 1, user: [] };
    const parsed = JSON.parse(raw) as StoredPresets;
    if (!parsed || !Array.isArray(parsed.user)) return { version: 1, user: [] };
    return { version: 1, user: parsed.user.map((p) => normalizePreset(p)) };
  } catch {
    return { version: 1, user: [] };
  }
}

function writeStore(data: StoredPresets): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** Garante que um preset carregado tenha todos os campos obrigatórios. */
export function normalizePreset(input: PresetInput): PresetData {
  const base = createPreset(input.name ?? "Preset", input.id ?? `p${Date.now().toString(36)}`);
  const parts: PartState[] = defaultParts().map((def) => {
    const found = (input.parts ?? []).find((p) => p.id === def.id);
    return found
      ? { ...def, ...found, id: def.id, toneEq: { ...DEFAULT_TONE_EQ, ...(found.toneEq ?? {}) } }
      : def;
  });
  return {
    ...base,
    ...input,
    parts,
    splitPoint: clampInt(input.splitPoint ?? base.splitPoint, 21, 108),
    eq: { ...DEFAULT_EQ, ...(input.eq ?? {}) },
    comp: { ...DEFAULT_COMP, ...(input.comp ?? {}) },
    reverb: { ...DEFAULT_REVERB, ...(input.reverb ?? {}) },
    delay: { ...DEFAULT_DELAY, ...(input.delay ?? {}) },
    chorus: { ...DEFAULT_CHORUS, ...(input.chorus ?? {}) },
    creative: { ...DEFAULT_CREATIVE, ...(input.creative ?? {}) },
    glide: { ...DEFAULT_GLIDE, ...(input.glide ?? {}) },
    midi: {
      ...DEFAULT_MIDI,
      ...(input.midi ?? {}),
      mappings: (input.midi?.mappings ?? []).filter(
        (m) =>
          Boolean(m) &&
          typeof m.target === "string" &&
          m.target.length > 0 &&
          typeof m.cc === "number" &&
          Number.isFinite(m.cc) &&
          m.cc >= 0 &&
          m.cc <= 127,
      ),
    },
    liveLoops: sanitizeLiveLoops(input.liveLoops),
    favorite: Boolean(input.favorite),
    master: {
      volumeDb: Number.isFinite(input.master?.volumeDb) ? Number(input.master?.volumeDb) : -8,
      fxDb: Number.isFinite(input.master?.fxDb) ? Number(input.master?.fxDb) : -3,
    },
    createdAt: input.createdAt ?? Date.now(),
    updatedAt: input.updatedAt ?? Date.now(),
    factory: false,
  };
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

export function listUserPresets(): PresetData[] {
  return readStore().user;
}

/**
 * Espelho serializado dos presets do usuário, usado pelo shell nativo
 * (AsyncStorage) quando o armazenamento do WebView é limpo.
 */
export function presetsMirror(): string {
  return JSON.stringify({ version: 1, user: listUserPresets() });
}

/** Restaura presets vindos do espelho nativo quando o armazenamento está vazio. */
export function restorePresetsMirror(json: string): number {
  let parsed: StoredPresets;
  try {
    parsed = JSON.parse(json) as StoredPresets;
  } catch {
    return 0;
  }
  if (!parsed || !Array.isArray(parsed.user)) return 0;
  const existing = new Set(listUserPresets().map((p) => p.id));
  let restored = 0;
  for (const raw of parsed.user) {
    const preset = normalizePreset(raw);
    if (existing.has(preset.id)) continue;
    saveUserPreset(preset);
    restored++;
  }
  return restored;
}

export function saveUserPreset(p: PresetData): boolean {
  const data = readStore();
  const copy = { ...normalizePreset(p), updatedAt: Date.now() };
  const idx = data.user.findIndex((x) => x.id === copy.id);
  if (idx >= 0) data.user[idx] = copy;
  else data.user.unshift(copy);
  return writeStore(data);
}

export function deleteUserPreset(id: string): boolean {
  const data = readStore();
  data.user = data.user.filter((p) => p.id !== id);
  return writeStore(data);
}

export function duplicateUserPreset(id: string, name?: string): PresetData | null {
  const all = [...FACTORY_PRESETS, ...listUserPresets()];
  const src = all.find((p) => p.id === id);
  if (!src) return null;
  const copy = normalizePreset({
    ...src,
    id: `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    name: name ?? `${src.name} COPY`,
    favorite: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  saveUserPreset(copy);
  return copy;
}

export function toggleFavorite(id: string): PresetData | null {
  const user = listUserPresets();
  const found = user.find((p) => p.id === id);
  if (found) {
    found.favorite = !found.favorite;
    saveUserPreset(found);
    return found;
  }
  return null;
}

export function allPresets(): PresetData[] {
  return [...FACTORY_PRESETS, ...listUserPresets()];
}

export function findPreset(id: string): PresetData | null {
  return allPresets().find((p) => p.id === id) ?? null;
}

/** EXPORT: JSON portátil de um preset. */
export function exportPreset(p: PresetData): string {
  const clean: PresetData = { ...p, factory: false };
  return JSON.stringify({ format: "martt-stage-keys/preset", version: 1, preset: clean }, null, 2);
}

/** IMPORT: aceita o formato acima ou um preset cru. */
export function importPreset(text: string): PresetData {
  const parsed = JSON.parse(text) as { preset?: PresetInput } | PresetInput;
  const raw = (parsed as { preset?: PresetInput }).preset ?? (parsed as PresetInput);
  if (!raw || typeof raw !== "object") throw new Error("Arquivo de preset inválido");
  const normalized = normalizePreset(raw);
  normalized.id = `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
  normalized.name = raw.name ? String(raw.name).slice(0, 40) : "IMPORTADO";
  return normalized;
}

export { PART_IDS };
