import { describe, expect, it } from "vitest";

import {
  buildPresetInstrument,
  centibelsToGain,
  genValue,
  parseSf2,
  presetInfoList,
  timecentsToSeconds,
} from "../../engine/src/sf2/parser";
import { classifySoundCategory } from "../../engine/src/state/library";
import { buildSf2 } from "../../engine/src/sf2/writer";
import { Library } from "../../engine/src/state/library";

const SR = 22050;

function sine(freq: number, length: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = Math.sin((2 * Math.PI * freq * i) / SR) * 0.5;
  return out;
}

function makeSf2(): Uint8Array {
  return buildSf2({
    name: "TEST BANK",
    samples: [
      { name: "Low", channels: [sine(220, 4410)], sampleRate: SR, rootKey: 57 },
      {
        name: "High",
        channels: [sine(880, 4410)],
        sampleRate: SR,
        rootKey: 81,
        loop: true,
        loopStart: 441,
        loopEnd: 3969,
      },
    ],
    instruments: [
      {
        name: "Split Instrument",
        zones: [
          { sample: 0, keyLow: 0, keyHigh: 59, rootKey: 57, gainDb: -2 },
          { sample: 1, keyLow: 60, keyHigh: 127, rootKey: 81, loop: true, attack: 0.02 },
        ],
      },
    ],
    presets: [
      { name: "Test Piano", bank: 0, program: 0, instrument: 0 },
      { name: "Test Bass", bank: 0, program: 38, instrument: 0 },
    ],
  });
}

describe("SF2 — escritor e parser", () => {
  it("preserva o operando completo de 16 bits dos geradores", () => {
    expect(genValue([{ oper: 17, lo: 0x34, hi: 0x12 }], 17)).toBe(0x1234);
    expect(genValue([{ oper: 17, lo: 0x34, hi: -1 }], 17)).toBe(-204);
  });

  it("gera um arquivo que o parser lê de volta", () => {
    const doc = parseSf2(makeSf2());
    expect(doc.name).toBe("TEST BANK");
    expect(doc.sampleRate).toBe(SR);
    expect(doc.presets).toHaveLength(2);
    expect(doc.instruments).toHaveLength(1);
    expect(doc.samples).toHaveLength(2);
    expect(doc.samples[1].originalKey).toBe(81);
    // no arquivo SF2 os pontos de loop são absolutos dentro do chunk smpl
    // (a amostra 1 começa em 4410, logo 4410 + 441 e 4410 + 3969)
    expect(doc.samples[1].startLoop).toBe(4410 + 441);
    expect(doc.samples[1].endLoop).toBe(4410 + 3969);
  });

  it("expõe bancos, presets e Program Change", () => {
    const infos = presetInfoList(parseSf2(makeSf2()));
    expect(infos).toHaveLength(2);
    expect(infos[0].name).toBe("Test Piano");
    expect(infos[0].bank).toBe(0);
    expect(infos[0].program).toBe(0);
    expect(infos[1].program).toBe(38);
    expect(infos[0].instruments).toContain("Split Instrument");
  });

  it("constrói o instrumento tocável com zonas, loop e envelope", () => {
    const doc = parseSf2(makeSf2());
    const inst = buildPresetInstrument(doc, 0, { sf2Id: "test", cache: new Map() });
    expect(inst.source).toBe("sf2");
    expect(inst.zones.length).toBe(2);

    const low = inst.zones.find((z) => z.keyHigh === 59);
    const high = inst.zones.find((z) => z.keyLow === 60);
    expect(low).toBeDefined();
    expect(high).toBeDefined();
    expect(low?.rootKey).toBe(57);
    expect(low?.buffer.length).toBe(4410);
    expect(low?.buffer.sampleRate).toBe(SR);
    expect(high?.rootKey).toBe(81);
    expect(high?.loop).toBe(true);
    expect(high?.loopStart).toBe(441);
    expect(high?.loopEnd).toBe(3969);
    expect(high?.attack).toBeGreaterThan(0);

    // o áudio real precisa ter conteúdo
    const data = low?.buffer.channels[0] ?? new Float32Array(0);
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    expect(peak).toBeGreaterThan(0.1);
  });

  it("rejeita arquivos que não são SoundFont", () => {
    expect(() => parseSf2(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow();
    const notRiff = new TextEncoder().encode("RIFFxxxxWAVEfmt ");
    expect(() => parseSf2(notRiff)).toThrow();
  });

  it("converte unidades do padrão SF2", () => {
    expect(timecentsToSeconds(0)).toBeCloseTo(1, 3);
    expect(timecentsToSeconds(-1200)).toBeCloseTo(0.5, 3);
    expect(timecentsToSeconds(1200)).toBeCloseTo(2, 3);
    expect(centibelsToGain(0)).toBeCloseTo(1, 5);
    expect(centibelsToGain(100)).toBeLessThan(centibelsToGain(50));
    expect(centibelsToGain(100)).toBeCloseTo(0.316, 2);
  });

  it("classifica nomes compostos sem confundir famílias de timbres", () => {
    expect(classifySoundCategory("Synth Strings 1")).toBe("STRINGS");
    expect(classifySoundCategory("Sweep Pad")).toBe("PAD");
    expect(classifySoundCategory("Synth Square")).toBe("LEAD");
    expect(classifySoundCategory("Synth Pad Choir")).toBe("PAD");
    expect(classifySoundCategory("FM Electric Piano")).toBe("PIANO");
    expect(classifySoundCategory("Rhodes Bell EP")).toBe("RHODES");
  });

  it("deduplica o mesmo banco e mantém áudio quando IndexedDB não está disponível", async () => {
    const library = new Library();
    const bytes = makeSf2().buffer.slice(0) as ArrayBuffer;
    const first = await library.importSf2(bytes, "teste.sf2");
    const duplicate = await library.importSf2(bytes, "teste-copia.sf2");
    expect(first.presets).toHaveLength(2);
    expect(duplicate.bank.id).toBe(first.bank.id);
    expect(library.banks).toHaveLength(1);

    const item = first.items[0];
    expect(await library.ensure(item.id)).not.toBeNull();
    const released = library.releaseUnused([]);
    expect(released.instruments).toBe(1);
    // persisted=false exige manter o documento para a sessão atual.
    expect(await library.ensure(item.id)).not.toBeNull();
  });

  it("mantém cache limitado durante 60 trocas consecutivas de preset", async () => {
    const library = new Library();
    const result = await library.importSf2(makeSf2().buffer.slice(0) as ArrayBuffer, "stress.sf2");
    const first = result.items[0];
    const second = result.items[1];

    for (let i = 0; i < 60; i++) {
      const item = i % 2 === 0 ? first : second;
      expect(await library.ensure(item.id)).not.toBeNull();
      const stats = library.runtimeStats();
      expect(stats.loadedInstruments).toBe(1);
      expect(stats.pendingLoads).toBe(0);
      library.releaseUnused([item.id]);
      expect(library.runtimeStats().loadedInstruments).toBe(1);
      library.releaseUnused([]);
      expect(library.runtimeStats().loadedInstruments).toBe(0);
    }

    const finalStats = library.runtimeStats();
    expect(finalStats.loadedInstruments).toBe(0);
    expect(finalStats.pendingLoads).toBe(0);
    expect(finalStats.parsedBanks).toBeLessThanOrEqual(1);
  });

  it("deduplica o parse quando dois presets do mesmo banco são solicitados juntos", async () => {
    const library = new Library();
    const result = await library.importSf2(makeSf2().buffer.slice(0) as ArrayBuffer, "concorrente.sf2");
    const [first, second] = result.items;
    const [a, b] = await Promise.all([library.ensure(first.id), library.ensure(second.id)]);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(library.runtimeStats().parsedBanks).toBe(1);
    expect(library.runtimeStats().pendingDocumentLoads).toBe(0);
    expect(library.runtimeStats().pendingLoads).toBe(0);
  });

  it("permite pré-carregar um preset escolhido sem trocar a parte ativa", async () => {
    const library = new Library();
    const result = await library.importSf2(makeSf2().buffer.slice(0) as ArrayBuffer, "preload.sf2");
    expect(await library.preload(result.items[1].id)).toBe(true);
    expect(library.getSync(result.items[1].id)?.name).toBe("Test Bass");
    expect(library.runtimeStats().pendingLoads).toBe(0);
  });
});
