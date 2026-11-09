/**
 * Parser de SoundFont 2 (.sf2) em TypeScript puro.
 * Lê o container RIFF ('sfbk'), os bancos/presets (pdta/phdr), instrumentos
 * (inst), zonas (pbag/pgen, ibag/igen), amostras (shdr) e o PCM (sdta/smpl),
 * incluindo os geradores usados para tocar de verdade (envelopes, loop,
 * root key, afinação, pan, atenuação e filtro).
 */

import type { InstrumentDef, PcmBuffer, SampleZone, SoundCategory } from "../types";
import { biquad } from "../dsp/core";

export interface Sf2Gen {
  oper: number;
  lo: number;
  hi: number;
}

export interface Sf2PresetRaw {
  name: string;
  bank: number;
  program: number;
  library: number;
  genre: number;
  morphology: number;
  zones: { gens: Sf2Gen[]; instrumentIndex: number }[];
}

export interface Sf2InstrumentRaw {
  name: string;
  zones: { gens: Sf2Gen[]; sampleIndex: number }[];
}

export interface Sf2SampleHeader {
  name: string;
  start: number;
  end: number;
  startLoop: number;
  endLoop: number;
  sampleRate: number;
  originalKey: number;
  correction: number;
  link: number;
  type: number;
}

export interface Sf2Document {
  name: string;
  sampleRate: number;
  pcm: Int16Array;
  presets: Sf2PresetRaw[];
  instruments: Sf2InstrumentRaw[];
  samples: Sf2SampleHeader[];
}

const GEN = {
  START_ADDRS_OFFSET: 0,
  END_ADDRS_OFFSET: 1,
  START_LOOP_ADDRS_OFFSET: 2,
  END_LOOP_ADDRS_OFFSET: 3,
  START_ADDRS_COARSE: 4,
  INITIAL_FILTER_FC: 8,
  INITIAL_FILTER_Q: 9,
  END_ADDRS_COARSE: 12,
  PAN: 17,
  ATTACK_VOL_ENV: 34,
  HOLD_VOL_ENV: 35,
  DECAY_VOL_ENV: 36,
  SUSTAIN_VOL_ENV: 37,
  RELEASE_VOL_ENV: 38,
  INSTRUMENT: 41,
  KEY_RANGE: 43,
  VEL_RANGE: 44,
  START_LOOP_ADDRS_COARSE: 45,
  INITIAL_ATTENUATION: 48,
  END_LOOP_ADDRS_COARSE: 50,
  COARSE_TUNE: 51,
  FINE_TUNE: 52,
  SAMPLE_ID: 53,
  SAMPLE_MODES: 54,
  OVERRIDING_ROOT_KEY: 58,
} as const;

function readAscii(u8: Uint8Array, off: number, len: number): string {
  let s = "";
  for (let i = 0; i < len; i++) {
    const c = u8[off + i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.replace(/\0/g, "").trim();
}

class ChunkReader {
  constructor(
    public readonly u8: Uint8Array,
    public readonly dv: DataView,
    public readonly offset: number,
    public readonly length: number,
  ) {}

  u8at(rel: number): number {
    return this.u8[this.offset + rel];
  }
  i16(rel: number): number {
    return this.dv.getInt16(this.offset + rel, true);
  }
  u16(rel: number): number {
    return this.dv.getUint16(this.offset + rel, true);
  }
  u32(rel: number): number {
    return this.dv.getUint32(this.offset + rel, true);
  }
  tag(rel: number): string {
    return readAscii(this.u8, this.offset + rel, 4);
  }
  sub(rel: number, len: number): ChunkReader {
    return new ChunkReader(this.u8, this.dv, this.offset + rel, len);
  }
}

function iterateChunks(
  reader: ChunkReader,
  cb: (id: string, chunk: ChunkReader) => void,
): void {
  let pos = 0;
  while (pos + 8 <= reader.length) {
    const id = reader.tag(pos);
    const size = reader.u32(pos + 4);
    if (pos + 8 + size > reader.length) break;
    cb(id, reader.sub(pos + 8, size));
    pos += 8 + size + (size % 2);
  }
}

export function parseSf2(input: ArrayBuffer | Uint8Array): Sf2Document {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const root = new ChunkReader(u8, dv, 0, u8.byteLength);

  if (root.tag(0) !== "RIFF") throw new Error("Arquivo não é RIFF (.sf2 inválido)");
  if (root.tag(8) !== "sfbk") throw new Error("RIFF não é SoundFont 2 (sfbk)");

  const riff = root.sub(12, Math.min(root.u32(4), u8.byteLength - 12));

  const chunks = new Map<string, ChunkReader>();
  let infoName = "";
  let smpl: Int16Array | null = null;

  iterateChunks(riff, (id, chunk) => {
    if (id !== "LIST") return;
    const listType = chunk.tag(0);
    const body = chunk.sub(4, Math.max(0, chunk.length - 4));
    if (listType === "INFO") {
      iterateChunks(body, (iid, c) => {
        if (iid === "INAM") infoName = readAscii(c.u8, c.offset, c.length);
      });
    } else if (listType === "sdta") {
      iterateChunks(body, (sid, c) => {
        if (sid !== "smpl") return;
        const count = Math.floor(c.length / 2);
        const out = new Int16Array(count);
        for (let i = 0; i < count; i++) out[i] = c.dv.getInt16(c.offset + i * 2, true);
        smpl = out;
      });
    } else if (listType === "pdta") {
      iterateChunks(body, (pid, c) => {
        chunks.set(pid, c);
      });
    }
  });

  const phdr = chunks.get("phdr");
  const pbag = chunks.get("pbag");
  const pgen = chunks.get("pgen");
  const inst = chunks.get("inst");
  const ibag = chunks.get("ibag");
  const igen = chunks.get("igen");
  const shdr = chunks.get("shdr");

  if (!phdr || !pbag || !pgen || !inst || !ibag || !igen || !shdr) {
    throw new Error("SoundFont incompleto: falta um bloco obrigatório do pdta");
  }
  if (!smpl) throw new Error("SoundFont sem dados de áudio (sdta/smpl)");

  // ---------------------------------------------------------------- amostras
  const samples: Sf2SampleHeader[] = [];
  const shdrCount = Math.floor(shdr.length / 46);
  for (let i = 0; i < shdrCount; i++) {
    const off = i * 46;
    const corr = shdr.u8at(off + 41);
    samples.push({
      name: readAscii(shdr.u8, shdr.offset + off, 20),
      start: shdr.u32(off + 20),
      end: shdr.u32(off + 24),
      startLoop: shdr.u32(off + 28),
      endLoop: shdr.u32(off + 32),
      sampleRate: shdr.u32(off + 36),
      originalKey: shdr.u8at(off + 40),
      correction: corr > 127 ? corr - 256 : corr,
      link: shdr.u16(off + 42),
      type: shdr.u16(off + 44),
    });
  }
  if (samples.length === 0) throw new Error("SoundFont sem amostras");
  samples.pop(); // terminador EOS

  const readGens = (chunk: ChunkReader, from: number, to: number): Sf2Gen[] => {
    const gens: Sf2Gen[] = [];
    for (let i = from; i < to; i++) {
      const off = i * 4;
      if (off + 4 > chunk.length) break;
      const oper = chunk.u16(off);
      const a = chunk.u8at(off + 2);
      const b = chunk.u8at(off + 3);
      gens.push({ oper, lo: a, hi: b > 127 ? b - 256 : b });
    }
    return gens;
  };

  // ------------------------------------------------------------ instrumentos
  const instruments: Sf2InstrumentRaw[] = [];
  const instCount = Math.floor(inst.length / 22);
  for (let i = 0; i < instCount; i++) {
    const off = i * 22;
    const bagNdx = inst.u16(off + 20);
    const nextBag =
      i + 1 < instCount ? inst.u16((i + 1) * 22 + 20) : Math.floor(ibag.length / 4);
    const zones: Sf2InstrumentRaw["zones"] = [];
    for (let b = bagNdx; b < nextBag && (b + 1) * 4 <= ibag.length; b++) {
      const genNdx = ibag.u16(b * 4);
      const nextGenNdx = ibag.u16((b + 1) * 4);
      const gens = readGens(igen, genNdx, nextGenNdx);
      let sampleIndex = -1;
      for (const g of gens) if (g.oper === GEN.SAMPLE_ID) sampleIndex = g.lo | (g.hi << 8);
      zones.push({ gens, sampleIndex });
    }
    instruments.push({ name: readAscii(inst.u8, inst.offset + off, 20), zones });
  }
  instruments.pop(); // terminador EOI

  // ------------------------------------------------------------------ presets
  const presets: Sf2PresetRaw[] = [];
  const phdrCount = Math.floor(phdr.length / 38);
  for (let i = 0; i < phdrCount; i++) {
    const off = i * 38;
    const bagNdx = phdr.u16(off + 24);
    const nextBag =
      i + 1 < phdrCount ? phdr.u16((i + 1) * 38 + 24) : Math.floor(pbag.length / 4);
    const zones: Sf2PresetRaw["zones"] = [];
    for (let b = bagNdx; b < nextBag && (b + 1) * 4 <= pbag.length; b++) {
      const genNdx = pbag.u16(b * 4);
      const nextGenNdx = pbag.u16((b + 1) * 4);
      const gens = readGens(pgen, genNdx, nextGenNdx);
      let instrumentIndex = -1;
      for (const g of gens) if (g.oper === GEN.INSTRUMENT) instrumentIndex = g.lo | (g.hi << 8);
      zones.push({ gens, instrumentIndex });
    }
    presets.push({
      name: readAscii(phdr.u8, phdr.offset + off, 20),
      program: phdr.u16(off + 20),
      bank: phdr.u16(off + 22),
      library: phdr.u32(off + 26),
      genre: phdr.u32(off + 30),
      morphology: phdr.u32(off + 34),
      zones,
    });
  }
  presets.pop(); // terminador EOP

  return {
    name: infoName || "SoundFont",
    sampleRate: samples[0]?.sampleRate ?? 44100,
    pcm: smpl,
    presets,
    instruments,
    samples,
  };
}

/** ----------------------------------------------------- geradores -> valores */

export function genValue(gens: Sf2Gen[], oper: number): number | null {
  for (const g of gens) if (g.oper === oper) return (g.hi << 8) | g.lo;
  return null;
}

export function genRange(gens: Sf2Gen[], oper: number): [number, number] | null {
  for (const g of gens) if (g.oper === oper) return [g.lo, g.hi];
  return null;
}

/** Combina a zona global com a zona local conforme a regra aditiva do SF2. */
function mergeGens(globalGens: Sf2Gen[], localGens: Sf2Gen[]): Sf2Gen[] {
  const merged = globalGens.map((g) => ({ ...g }));
  for (const local of localGens) {
    const previous = merged.find((g) => g.oper === local.oper);
    if (!previous) {
      merged.push({ ...local });
      continue;
    }
    if (local.oper === GEN.KEY_RANGE || local.oper === GEN.VEL_RANGE) {
      previous.lo = Math.max(previous.lo, local.lo);
      previous.hi = Math.min(previous.hi, local.hi);
    } else {
      previous.lo += local.lo;
      previous.hi += local.hi;
    }
  }
  return merged;
}

/** timecents -> segundos */
export function timecentsToSeconds(tc: number): number {
  return Math.max(0.0005, Math.min(20, Math.pow(2, tc / 1200)));
}

/** centibels de atenuação -> ganho linear */
export function centibelsToGain(cb: number): number {
  return Math.pow(10, -cb / 200);
}

/** cents absolutos -> Hz */
export function absCentsToHz(cents: number): number {
  return 8.176 * Math.pow(2, cents / 1200);
}

const CATEGORY_HINTS: [RegExp, SoundCategory][] = [
  [/piano|pianoforte|grand|steinway/i, "PIANO"],
  [/rhodes|e\.?p\b|electric piano|tine|wurli|fm piano/i, "RHODES"],
  [/string|violin|viola|cello|ensemble|orchestr/i, "STRINGS"],
  [/pad|choir|warm|atmos|sweep/i, "PAD"],
  [/synth|analog|saw|poly/i, "SYNTH"],
  [/lead|solo|glide|mono/i, "LEAD"],
  [/bell|chime|glocken|celesta|tubular/i, "BELL"],
  [/bass|sub|bassoon/i, "BASS"],
];

export function guessCategory(name: string): SoundCategory {
  for (const [re, cat] of CATEGORY_HINTS) if (re.test(name)) return cat;
  return "OTHER";
}

export function sampleToPcmBuffer(
  doc: Sf2Document,
  sampleIndex: number,
  startOffset: number,
  endOffset: number,
): PcmBuffer | null {
  const sh = doc.samples[sampleIndex];
  if (!sh) return null;
  const start = Math.max(0, Math.min(doc.pcm.length, sh.start + startOffset));
  if (start >= doc.pcm.length) return null;
  const end = Math.min(doc.pcm.length, Math.max(start + 1, sh.end + endOffset));
  const len = end - start;
  if (len < 2) return null;
  const mono = new Float32Array(len);
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const raw = doc.pcm[start + i];
    const value = Number.isFinite(raw) ? raw / 32768 : 0;
    mono[i] = value;
    sum += value;
    peak = Math.max(peak, Math.abs(value));
  }
  // Remove DC, ruído subsônico e ultrassom antes de entregar a amostra ao
  // motor. O detector/filtro é interno: não aparece como controle na UI.
  const dc = sum / len;
  const sr = sh.sampleRate || doc.sampleRate || 44100;
  for (let i = 0; i < len; i++) {
    mono[i] = mono[i] - dc;
  }
  if (sr > 2000 && len > 16) {
    biquad(mono, sr, "highpass", 24, 0.7);
    biquad(mono, sr, "lowpass", Math.min(18500, sr * 0.45), 0.72);
  }
  let cleanPeak = 0;
  for (let i = 0; i < len; i++) cleanPeak = Math.max(cleanPeak, Math.abs(mono[i]));
  const gain = cleanPeak > 1e-5 ? Math.min(1.35, 0.84 / cleanPeak) : 1;
  for (let i = 0; i < len; i++) mono[i] = Math.max(-0.96, Math.min(0.96, mono[i] * gain));
  return { sampleRate: sr, length: len, channels: [mono] };
}

export function validateSf2Document(doc: Sf2Document): void {
  if (doc.presets.length === 0) throw new Error("SF2 sem presets tocáveis");
  if (doc.instruments.length === 0) throw new Error("SF2 sem instrumentos");
  if (doc.pcm.length < 256) throw new Error("SF2 sem amostras de áudio suficientes");
  let peak = 0;
  for (let i = 0; i < doc.pcm.length; i++) peak = Math.max(peak, Math.abs(doc.pcm[i]));
  if (peak < 64) throw new Error("SF2 sem áudio real ou com amostras silenciosas");
}

export interface BuildPresetOptions {
  sf2Id: string;
  cache?: Map<string, PcmBuffer>;
}

/** Monta um InstrumentDef executável a partir de um preset do SoundFont. */
export function buildPresetInstrument(
  doc: Sf2Document,
  presetIndex: number,
  opts: BuildPresetOptions,
): InstrumentDef {
  const preset = doc.presets[presetIndex];
  if (!preset) throw new Error("Preset inexistente");
  const cache = opts.cache ?? new Map<string, PcmBuffer>();
  const zones: SampleZone[] = [];
  const presetGlobal = preset.zones.find((z) => z.instrumentIndex < 0)?.gens ?? [];

  for (const pz of preset.zones) {
    const inst = doc.instruments[pz.instrumentIndex];
    if (!inst) continue;
    const pGens = mergeGens(presetGlobal, pz.gens);
    const instrumentGlobal = inst.zones.find((z) => z.sampleIndex < 0)?.gens ?? [];
    const pKey = genRange(pGens, GEN.KEY_RANGE);
    const pVel = genRange(pGens, GEN.VEL_RANGE);
    for (const iz of inst.zones) {
      const sh = doc.samples[iz.sampleIndex];
      if (!sh) continue;
      const iGens = mergeGens(instrumentGlobal, iz.gens);
      const iKey = genRange(iGens, GEN.KEY_RANGE);
      const iVel = genRange(iGens, GEN.VEL_RANGE);
      const keyLow = Math.max(pKey?.[0] ?? 0, iKey?.[0] ?? 0);
      const keyHigh = Math.min(pKey?.[1] ?? 127, iKey?.[1] ?? 127);
      const velLow = Math.max(pVel?.[0] ?? 0, iVel?.[0] ?? 0);
      const velHigh = Math.min(pVel?.[1] ?? 127, iVel?.[1] ?? 127);
      if (keyLow > keyHigh || velLow > velHigh) continue;

      const startOff =
        (genValue(iGens, GEN.START_ADDRS_OFFSET) ?? 0) +
        (genValue(iGens, GEN.START_ADDRS_COARSE) ?? 0) * 32768 +
        (genValue(pGens, GEN.START_ADDRS_OFFSET) ?? 0);
      const endOff =
        (genValue(iGens, GEN.END_ADDRS_OFFSET) ?? 0) +
        (genValue(iGens, GEN.END_ADDRS_COARSE) ?? 0) * 32768 +
        (genValue(pGens, GEN.END_ADDRS_OFFSET) ?? 0);

      const cacheKey = `${iz.sampleIndex}:${startOff}:${endOff}`;
      let buffer = cache.get(cacheKey);
      if (!buffer) {
        const built = sampleToPcmBuffer(doc, iz.sampleIndex, startOff, endOff);
        if (!built) continue;
        buffer = built;
        cache.set(cacheKey, buffer);
      }

      const modes = genValue(iGens, GEN.SAMPLE_MODES) ?? 0;
      const loop = modes === 1 || modes === 3;
      const base = sh.start + startOff;
      const loopStartRaw =
        sh.startLoop +
        (genValue(iGens, GEN.START_LOOP_ADDRS_OFFSET) ?? 0) +
        (genValue(iGens, GEN.START_LOOP_ADDRS_COARSE) ?? 0) * 32768 -
        base;
      const loopEndRaw =
        sh.endLoop +
        (genValue(iGens, GEN.END_LOOP_ADDRS_OFFSET) ?? 0) +
        (genValue(iGens, GEN.END_LOOP_ADDRS_COARSE) ?? 0) * 32768 -
        base;

      const rootOverride = genValue(iGens, GEN.OVERRIDING_ROOT_KEY);
      const rootKey = rootOverride !== null && rootOverride >= 0 ? rootOverride : sh.originalKey;

      const attCb =
        (genValue(iGens, GEN.INITIAL_ATTENUATION) ?? 0) +
        (genValue(pGens, GEN.INITIAL_ATTENUATION) ?? 0);
      const panRaw = (genValue(iGens, GEN.PAN) ?? 0) + (genValue(pGens, GEN.PAN) ?? 0);

      const attack = timecentsToSeconds(
        (genValue(iGens, GEN.ATTACK_VOL_ENV) ?? -12000) +
          (genValue(pGens, GEN.ATTACK_VOL_ENV) ?? 0),
      );
      const hold = timecentsToSeconds(
        (genValue(iGens, GEN.HOLD_VOL_ENV) ?? -12000) +
          (genValue(pGens, GEN.HOLD_VOL_ENV) ?? 0),
      );
      const decay = timecentsToSeconds(
        (genValue(iGens, GEN.DECAY_VOL_ENV) ?? -12000) +
          (genValue(pGens, GEN.DECAY_VOL_ENV) ?? 0),
      );
      const sustainCb =
        (genValue(iGens, GEN.SUSTAIN_VOL_ENV) ?? 0) +
        (genValue(pGens, GEN.SUSTAIN_VOL_ENV) ?? 0);
      const release = timecentsToSeconds(
        (genValue(iGens, GEN.RELEASE_VOL_ENV) ?? -12000) +
          (genValue(pGens, GEN.RELEASE_VOL_ENV) ?? 0),
      );

      const tune =
        (genValue(iGens, GEN.FINE_TUNE) ?? 0) +
        (genValue(pGens, GEN.FINE_TUNE) ?? 0) +
        ((genValue(iGens, GEN.COARSE_TUNE) ?? 0) +
          (genValue(pGens, GEN.COARSE_TUNE) ?? 0)) *
          100 +
        sh.correction;

      const fcCents = (genValue(iGens, GEN.INITIAL_FILTER_FC) ?? 13500) +
        (genValue(pGens, GEN.INITIAL_FILTER_FC) ?? 0);
      const filterFc = Math.max(180, Math.min(18000, fcCents === null ? 18000 : absCentsToHz(fcCents)));
      const filterQ = Math.min(8, centibelsToGain(((genValue(iGens, GEN.INITIAL_FILTER_Q) ?? 0) +
        (genValue(pGens, GEN.INITIAL_FILTER_Q) ?? 0)) / 10));

      zones.push({
        keyLow,
        keyHigh,
        velLow,
        velHigh,
        rootKey,
        tuneCents: tune,
        gainDb: 20 * Math.log10(Math.max(1e-5, centibelsToGain(attCb))),
        pan: Math.max(-1, Math.min(1, panRaw / 500)),
        loop,
        loopStart: Math.max(0, Math.min(buffer.length - 1, loopStartRaw)),
        loopEnd: Math.max(1, Math.min(buffer.length, loopEndRaw)),
        attack: Math.min(8, attack),
        hold: Math.min(8, hold),
        decay: Math.min(20, decay),
        sustain: Math.max(0, Math.min(1, centibelsToGain(sustainCb))),
        release: Math.min(8, release),
        filterFc,
        filterQ,
        buffer,
        sampleName: sh.name,
      });
    }
  }

  return {
    id: `${opts.sf2Id}#${presetIndex}`,
    name: preset.name || `Preset ${preset.program}`,
    category: guessCategory(preset.name),
    source: "sf2",
    sf2Id: opts.sf2Id,
    bank: preset.bank,
    program: preset.program,
    zones,
  };
}

export function presetInfoList(doc: Sf2Document): {
  name: string;
  bank: number;
  program: number;
  programChange: number | null;
  instruments: string[];
  zoneCount: number;
}[] {
  return doc.presets.map((p) => ({
    name: p.name,
    bank: p.bank,
    program: p.program,
    programChange: p.bank <= 127 ? p.program : null,
    instruments: p.zones
      .filter((z) => z.instrumentIndex >= 0)
      .map((z) => doc.instruments[z.instrumentIndex]?.name ?? "?")
      .filter((name, index, names) => name !== "?" && names.indexOf(name) === index),
    zoneCount: p.zones.reduce(
      (acc, z) => acc + (z.instrumentIndex >= 0 ? (doc.instruments[z.instrumentIndex]?.zones.filter((iz) => iz.sampleIndex >= 0).length ?? 0) : 0),
      0,
    ),
  }));
}
