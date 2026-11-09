/**
 * Escritor de SoundFont 2 (puro).
 * Usado para gerar o banco de demonstração embutido no app (material próprio,
 * sem samples de terceiros) e para produzir fixtures nos testes do parser.
 */

export interface Sf2BuildSample {
  name: string;
  /** canais; estéreo é reduzido a mono (SF2 simples) */
  channels: Float32Array[];
  sampleRate: number;
  rootKey: number;
  loop?: boolean;
  loopStart?: number;
  loopEnd?: number;
}

export interface Sf2BuildZone {
  sample: number;
  keyLow?: number;
  keyHigh?: number;
  velLow?: number;
  velHigh?: number;
  rootKey?: number;
  gainDb?: number;
  pan?: number;
  loop?: boolean;
  attack?: number;
  release?: number;
}

export interface Sf2BuildInstrument {
  name: string;
  zones: Sf2BuildZone[];
}

export interface Sf2BuildPreset {
  name: string;
  bank: number;
  program: number;
  instrument: number;
  keyLow?: number;
  keyHigh?: number;
}

export interface Sf2BuildSpec {
  name: string;
  samples: Sf2BuildSample[];
  instruments: Sf2BuildInstrument[];
  presets: Sf2BuildPreset[];
}

const GEN_OPER = {
  ATTACK_VOL_ENV: 34,
  RELEASE_VOL_ENV: 38,
  INSTRUMENT: 41,
  KEY_RANGE: 43,
  VEL_RANGE: 44,
  INITIAL_ATTENUATION: 48,
  PAN: 17,
  SAMPLE_ID: 53,
  SAMPLE_MODES: 54,
  OVERRIDING_ROOT_KEY: 58,
} as const;

function writeAscii(view: DataView, offset: number, value: string, len: number): void {
  for (let i = 0; i < len; i++) {
    view.setUint8(offset + i, i < value.length ? value.charCodeAt(i) & 0x7f : 0);
  }
}

class ByteWriter {
  private buf: number[] = [];

  get length(): number {
    return this.buf.length;
  }

  u8(v: number): void {
    this.buf.push(v & 0xff);
  }
  i16(v: number): void {
    const x = v < 0 ? v + 0x10000 : v;
    this.buf.push(x & 0xff, (x >> 8) & 0xff);
  }
  u16(v: number): void {
    this.buf.push(v & 0xff, (v >> 8) & 0xff);
  }
  u32(v: number): void {
    this.buf.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  }
  ascii(s: string): void {
    for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i));
  }
  bytes(b: number[] | Uint8Array): void {
    for (const v of b) this.u8(v);
  }
  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

/** timecents a partir de segundos (inverso de 2^(tc/1200)). */
function secondsToTimecents(s: number): number {
  const v = Math.round(1200 * Math.log2(Math.max(0.0005, Math.min(20, s))));
  return Math.max(-32768, Math.min(32767, v));
}

function dbToCentibels(db: number): number {
  return Math.round(Math.max(0, -db) * 10);
}

interface GenEntry {
  oper: number;
  lo: number;
  hi: number;
}

function scalarGen(oper: number, value: number): GenEntry {
  const v = Math.max(-32768, Math.min(65535, Math.round(value)));
  return { oper, lo: v & 0xff, hi: (v >> 8) & 0xff };
}

function chunk(id: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length + (body.length % 2));
  const dv = new DataView(out.buffer);
  writeAscii(dv, 0, id, 4);
  dv.setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

function list(type: string, body: Uint8Array): Uint8Array {
  const inner = new Uint8Array(4 + body.length);
  const dv = new DataView(inner.buffer);
  writeAscii(dv, 0, type, 4);
  inner.set(body, 4);
  return chunk("LIST", inner);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function buildSf2(spec: Sf2BuildSpec): Uint8Array {
  const sampleRate = spec.samples[0]?.sampleRate ?? 22050;

  // ---------- sdta / smpl (PCM 16 bits LE, mono)
  const pcmWriter = new ByteWriter();
  const sampleOffsets: { start: number; end: number; startLoop: number; endLoop: number }[] = [];
  let cursor = 0;
  for (const s of spec.samples) {
    const ch = s.channels;
    const len = ch[0].length;
    const start = cursor;
    for (let i = 0; i < len; i++) {
      let v = 0;
      for (const c of ch) v += c[i];
      v /= ch.length;
      const x = Math.max(-1, Math.min(1, v));
      pcmWriter.i16(Math.round(x * 32767));
    }
    cursor += len;
    const startLoop = s.loop ? start + (s.loopStart ?? 0) : start;
    const endLoop = s.loop ? start + (s.loopEnd ?? len) : start + len;
    sampleOffsets.push({ start, end: cursor, startLoop, endLoop });
  }
  const sdta = list("sdta", chunk("smpl", pcmWriter.toUint8Array()));

  // ---------- pdta
  const phdrW = new ByteWriter();
  const pbagW = new ByteWriter();
  const pgenW = new ByteWriter();
  const instW = new ByteWriter();
  const ibagW = new ByteWriter();
  const igenW = new ByteWriter();

  // instrumentos
  const instBagStart: number[] = [];
  let igenCount = 0;
  for (const inst of spec.instruments) {
    // índice da primeira entrada desta instrumentação no chunk ibag
    instBagStart.push(ibagW.length / 4);
    for (const z of inst.zones) {
      ibagW.u16(igenCount);
      ibagW.u16(0); // sem moduladores
      const gens: GenEntry[] = [];
      const keyLow = z.keyLow ?? 0;
      const keyHigh = z.keyHigh ?? 127;
      const velLow = z.velLow ?? 0;
      const velHigh = z.velHigh ?? 127;
      if (keyLow !== 0 || keyHigh !== 127) gens.push({ oper: GEN_OPER.KEY_RANGE, lo: keyLow, hi: keyHigh });
      if (velLow !== 0 || velHigh !== 127) gens.push({ oper: GEN_OPER.VEL_RANGE, lo: velLow, hi: velHigh });
      if (z.gainDb !== undefined && z.gainDb < 0)
        gens.push(scalarGen(GEN_OPER.INITIAL_ATTENUATION, dbToCentibels(z.gainDb)));
      if (z.pan !== undefined && z.pan !== 0)
        gens.push(scalarGen(GEN_OPER.PAN, Math.round(z.pan * 500)));
      if (z.attack !== undefined)
        gens.push(scalarGen(GEN_OPER.ATTACK_VOL_ENV, secondsToTimecents(z.attack)));
      if (z.release !== undefined)
        gens.push(scalarGen(GEN_OPER.RELEASE_VOL_ENV, secondsToTimecents(z.release)));
      if (z.loop) gens.push(scalarGen(GEN_OPER.SAMPLE_MODES, 1));
      if (z.rootKey !== undefined)
        gens.push(scalarGen(GEN_OPER.OVERRIDING_ROOT_KEY, z.rootKey));
      gens.sort((a, b) => a.oper - b.oper);
      for (const g of gens) {
        igenW.u16(g.oper);
        igenW.u8(g.lo & 0xff);
        igenW.u8(g.hi & 0xff);
        igenCount++;
      }
      igenW.u16(GEN_OPER.SAMPLE_ID);
      igenW.u8(z.sample & 0xff);
      igenW.u8((z.sample >> 8) & 0xff);
      igenCount++;
    }
  }
  // terminador ibag
  ibagW.u16(igenCount);
  ibagW.u16(0);

  for (let i = 0; i < spec.instruments.length; i++) {
    writeAscii(new DataView(new ArrayBuffer(1)), 0, "", 0); // no-op, mantém tipagem explícita
    const inst = spec.instruments[i];
    const rec = new Uint8Array(22);
    const dv = new DataView(rec.buffer);
    writeAscii(dv, 0, inst.name, 20);
    dv.setUint16(20, instBagStart[i], true);
    instW.bytes(rec);
  }
  {
    const rec = new Uint8Array(22);
    const dv = new DataView(rec.buffer);
    writeAscii(dv, 0, "EOI", 20);
    dv.setUint16(20, spec.instruments.length ? ibagW.length / 4 - 1 : 0, true);
    instW.bytes(rec);
  }

  // presets
  let pbagCount = 0;
  for (const p of spec.presets) {
    const rec = new Uint8Array(38);
    const dv = new DataView(rec.buffer);
    writeAscii(dv, 0, p.name, 20);
    dv.setUint16(20, p.program, true);
    dv.setUint16(22, p.bank, true);
    dv.setUint16(24, pbagCount, true);
    dv.setUint32(26, 0, true);
    dv.setUint32(30, 0, true);
    dv.setUint32(34, 0, true);
    phdrW.bytes(rec);

    pbagW.u16(pgenW.length / 4);
    pbagW.u16(0);
    const gens: GenEntry[] = [];
    if (p.keyLow !== undefined || p.keyHigh !== undefined)
      gens.push({ oper: GEN_OPER.KEY_RANGE, lo: p.keyLow ?? 0, hi: p.keyHigh ?? 127 });
    gens.sort((a, b) => a.oper - b.oper);
    for (const g of gens) {
      pgenW.u16(g.oper);
      pgenW.u8(g.lo & 0xff);
      pgenW.u8(g.hi & 0xff);
    }
    pgenW.u16(GEN_OPER.INSTRUMENT);
    pgenW.u8(p.instrument & 0xff);
    pgenW.u8((p.instrument >> 8) & 0xff);
    pbagCount++;
  }
  // terminador phdr/pbag
  {
    const rec = new Uint8Array(38);
    const dv = new DataView(rec.buffer);
    writeAscii(dv, 0, "EOP", 20);
    dv.setUint16(24, pbagCount, true);
    phdrW.bytes(rec);
  }
  pbagW.u16(pgenW.length / 4);
  pbagW.u16(0);

  // terminador pgen
  pgenW.u16(0);
  pgenW.u8(0);
  pgenW.u8(0);
  igenW.u16(0);
  igenW.u8(0);
  igenW.u8(0);

  // shdr
  const shdrW = new ByteWriter();
  for (let i = 0; i < spec.samples.length; i++) {
    const s = spec.samples[i];
    const o = sampleOffsets[i];
    const rec = new Uint8Array(46);
    const dv = new DataView(rec.buffer);
    writeAscii(dv, 0, s.name, 20);
    dv.setUint32(20, o.start, true);
    dv.setUint32(24, o.end, true);
    dv.setUint32(28, o.startLoop, true);
    dv.setUint32(32, o.endLoop, true);
    dv.setUint32(36, s.sampleRate, true);
    dv.setUint8(40, s.rootKey);
    dv.setUint8(41, 0);
    dv.setUint16(42, 0, true);
    dv.setUint16(44, 1, true); // monoSample
    shdrW.bytes(rec);
  }
  {
    const rec = new Uint8Array(46);
    const dv = new DataView(rec.buffer);
    writeAscii(dv, 0, "EOS", 20);
    dv.setUint32(20, cursor, true);
    dv.setUint32(24, cursor, true);
    dv.setUint32(28, cursor, true);
    dv.setUint32(32, cursor, true);
    dv.setUint32(36, sampleRate, true);
    dv.setUint8(40, 0);
    dv.setUint8(41, 0);
    dv.setUint16(42, 0, true);
    dv.setUint16(44, 0, true);
    shdrW.bytes(rec);
  }

  const pmodW = new ByteWriter();
  for (let i = 0; i <= pbagCount; i++) {
    pmodW.u16(0);
    pmodW.u16(0);
    pmodW.i16(0);
    pmodW.u16(0);
    pmodW.u16(0);
  }
  const imodW = new ByteWriter();
  const ibagCount = ibagW.length / 4;
  for (let i = 0; i < ibagCount; i++) {
    imodW.u16(0);
    imodW.u16(0);
    imodW.i16(0);
    imodW.u16(0);
    imodW.u16(0);
  }

  const pdta = list(
    "pdta",
    concat([
      chunk("phdr", phdrW.toUint8Array()),
      chunk("pbag", pbagW.toUint8Array()),
      chunk("pmod", pmodW.toUint8Array()),
      chunk("pgen", pgenW.toUint8Array()),
      chunk("inst", instW.toUint8Array()),
      chunk("ibag", ibagW.toUint8Array()),
      chunk("imod", imodW.toUint8Array()),
      chunk("igen", igenW.toUint8Array()),
      chunk("shdr", shdrW.toUint8Array()),
    ]),
  );

  // ---------- INFO
  const infoBody: Uint8Array[] = [];
  const ifil = new Uint8Array(4);
  new DataView(ifil.buffer).setUint16(0, 2, true);
  new DataView(ifil.buffer).setUint16(2, 1, true);
  infoBody.push(chunk("ifil", ifil));
  infoBody.push(chunk("isng", new TextEncoder().encode("EMU8000\0")));
  infoBody.push(chunk("INAM", new TextEncoder().encode(`${spec.name}\0`)));
  const info = list("INFO", concat(infoBody));

  const sfbk = concat([new TextEncoder().encode("sfbk"), info, sdta, pdta]);
  const riff = new Uint8Array(8 + sfbk.length);
  const dv = new DataView(riff.buffer);
  writeAscii(dv, 0, "RIFF", 4);
  dv.setUint32(4, sfbk.length, true);
  riff.set(sfbk, 8);
  return riff;
}
