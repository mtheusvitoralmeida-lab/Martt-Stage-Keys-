import { describe, expect, it } from "vitest";

import {
  FACTORY_PRESETS,
  exportPreset,
  importPreset,
  normalizePreset,
} from "../../engine/src/state/presets";
import { createPreset, defaultParts, DEFAULT_EQ } from "../../engine/src/state/store";
import { PART_IDS } from "../../engine/src/types";

describe("Presets — estrutura e valores padrão", () => {
  it("cria um preset com as 8 partes e todos os blocos de efeitos", () => {
    const preset = createPreset("TESTE", "p1");
    expect(preset.name).toBe("TESTE");
    expect(preset.parts.map((p) => p.id)).toEqual([...PART_IDS]);
    expect(preset.splitPoint).toBe(60);
    expect(preset.eq).toEqual(DEFAULT_EQ);
    expect(preset.comp.on).toBe(true);
    expect(preset.reverb.on).toBe(true);
    expect(preset.delay.on).toBe(false);
    expect(preset.chorus.on).toBe(true);
    expect(preset.glide.on).toBe(false);
    expect(preset.midi.mappings).toEqual([]);
  });

  it("preenche campos ausentes ao normalizar (compatibilidade)", () => {
    const partial = {
      name: "PARCIAL",
      splitPoint: 999,
      parts: [{ id: "PIANO" as const, volumeDb: -3 }],
      eq: { low: 4 },
    };
    const normalized = normalizePreset(partial);
    expect(normalized.splitPoint).toBe(108);
    expect(normalized.parts).toHaveLength(8);
    const piano = normalized.parts.find((p) => p.id === "PIANO");
    expect(piano?.volumeDb).toBe(-3);
    expect(piano?.zone).toBe("FULL");
    expect(normalized.eq.low).toBe(4);
    expect(normalized.eq.mid).toBe(DEFAULT_EQ.mid);
    expect(normalized.comp.ratio).toBeGreaterThan(1);
    expect(normalized.reverb.mix).toBeGreaterThan(0);
    expect(normalized.factory).toBe(false);
  });

  it("descarta mapeamentos MIDI inválidos", () => {
    const normalized = normalizePreset({
      name: "M",
      midi: {
        channel: 3,
        programChange: false,
        mappings: [
          { id: "a", target: "master.volume", cc: 7, channel: "any", min: 0, max: 1 },
          { id: "b", target: "", cc: 1, channel: "any", min: 0, max: 1 },
          { id: "c", target: "fx.return", cc: Number.NaN, channel: "any", min: 0, max: 1 },
        ],
      },
    });
    expect(normalized.midi.channel).toBe(3);
    expect(normalized.midi.programChange).toBe(false);
    expect(normalized.midi.mappings).toHaveLength(1);
    expect(normalized.midi.mappings[0].target).toBe("master.volume");
  });
});

describe("Presets — exportar e importar", () => {
  it("faz round-trip preservando o estado do instrumento", () => {
    const preset = createPreset("MEU SHOW", "p9");
    preset.parts[0].instrumentId = "factory.grand-piano";
    preset.parts[0].volumeDb = -4.5;
    preset.parts[7].instrumentId = "factory.synth-bass";
    preset.parts[7].zone = "LEFT";
    preset.splitPoint = 55;
    preset.glide = { on: true, time: 0.2 };
    preset.eq = { ...preset.eq, low: 3, mid: -2 };
    preset.midi.mappings = [
      { id: "m1", target: "part.PIANO.volume", cc: 7, channel: "any", min: 0, max: 1 },
    ];
    preset.liveLoops!.patterns[0].tracks[0].events.push({
      step: 0,
      kind: "note",
      enabled: true,
      velocity: 0.9,
      note: 60,
    });

    const text = exportPreset(preset);
    const restored = importPreset(text);

    expect(restored.name).toBe("MEU SHOW");
    expect(restored.parts[0].instrumentId).toBe("factory.grand-piano");
    expect(restored.parts[0].volumeDb).toBeCloseTo(-4.5, 3);
    expect(restored.parts[7].zone).toBe("LEFT");
    expect(restored.splitPoint).toBe(55);
    expect(restored.glide).toEqual({ on: true, time: 0.2 });
    expect(restored.eq.low).toBe(3);
    expect(restored.midi.mappings).toHaveLength(1);
    expect(restored.liveLoops?.patterns[0].tracks[0].events[0].note).toBe(60);
    // o import sempre gera um novo id para não sobrescrever o original
    expect(restored.id).not.toBe(preset.id);
  });

  it("recusa arquivos inválidos", () => {
    expect(() => importPreset("não é json")).toThrow();
    expect(() => importPreset("null")).toThrow();
    expect(() => importPreset("42")).toThrow();
  });
});

describe("Presets de fábrica", () => {
  it("cobre piano, rhodes, layer e split com sons atribuídos", () => {
    expect(FACTORY_PRESETS.length).toBeGreaterThanOrEqual(6);
    const layer = FACTORY_PRESETS.find((p) => p.id === "fac-layer-wall");
    expect(layer).toBeDefined();
    expect(layer?.parts.filter((p) => p.zone === "LAYER").length).toBeGreaterThanOrEqual(2);

    const split = FACTORY_PRESETS.find((p) => p.id === "fac-split-bass");
    expect(split?.parts.find((p) => p.id === "BASS")?.zone).toBe("LEFT");
    expect(split?.parts.find((p) => p.id === "PIANO")?.zone).toBe("RIGHT");

    for (const preset of FACTORY_PRESETS) {
      expect(preset.parts.some((p) => p.instrumentId)).toBe(true);
      expect(preset.delay.on).toBe(false);
      expect(preset.delay.mix).toBe(0);
      expect(preset.parts.map((p) => p.id)).toEqual(defaultParts().map((p) => p.id));
    }
  });
});
