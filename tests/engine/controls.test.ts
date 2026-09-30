import { describe, expect, it } from "vitest";

import {
  FADER_IDS,
  PART_IDS,
  dbToGain,
  describeTarget,
  faderDbToPos,
  faderPosToDb,
  gainToDb,
  isBlackKey,
  midiToFreq,
  midiToName,
  partPlaysNote,
  type PartState,
} from "../../engine/src/types";

function part(overrides: Partial<PartState> = {}): PartState {
  return {
    id: "PIANO",
    instrumentId: "factory.grand-piano",
    volumeDb: -6,
    pan: 0,
    mute: false,
    solo: false,
    octave: 0,
    transpose: 0,
    zone: "FULL",
    ...overrides,
  };
}

describe("Faders — escala em dB", () => {
  it("cobre a faixa -60 dB a +6 dB", () => {
    expect(faderPosToDb(0)).toBe(-60);
    expect(faderPosToDb(1)).toBeCloseTo(6, 5);
    expect(faderPosToDb(0.5)).toBeGreaterThan(-30);
    expect(faderPosToDb(0.5)).toBeLessThan(0);
  });

  it("é monotônico e reversível", () => {
    let previous = -100;
    for (let p = 0; p <= 1.0001; p += 0.02) {
      const db = faderPosToDb(p);
      expect(db).toBeGreaterThanOrEqual(previous - 1e-6);
      previous = db;
    }
    for (const db of [-60, -40, -24, -12, -6, 0, 3, 6]) {
      expect(faderPosToDb(faderDbToPos(db))).toBeCloseTo(db, 1);
    }
  });

  it("converte dB em ganho linear", () => {
    expect(dbToGain(0)).toBeCloseTo(1, 6);
    expect(dbToGain(-6)).toBeCloseTo(0.5012, 3);
    expect(dbToGain(-60)).toBe(0);
    expect(gainToDb(1)).toBeCloseTo(0, 6);
    expect(gainToDb(0)).toBe(-60);
  });

  it("expõe a ordem de faders pedida (MASTER + 8 partes + FX)", () => {
    expect(FADER_IDS).toEqual([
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
    ]);
    expect(PART_IDS).toHaveLength(8);
  });
});

describe("Zonas — layers e split", () => {
  it("toca tudo em FULL e LAYER", () => {
    expect(partPlaysNote(part({ zone: "FULL" }), 30, 60)).toBe(true);
    expect(partPlaysNote(part({ zone: "LAYER" }), 90, 60)).toBe(true);
  });

  it("respeita o split point em LEFT e RIGHT", () => {
    const bass = part({ id: "BASS", zone: "LEFT" });
    const piano = part({ id: "PIANO", zone: "RIGHT" });
    expect(partPlaysNote(bass, 59, 60)).toBe(true);
    expect(partPlaysNote(bass, 60, 60)).toBe(false);
    expect(partPlaysNote(piano, 60, 60)).toBe(true);
    expect(partPlaysNote(piano, 59, 60)).toBe(false);
  });
});

describe("Nomes e alvos de MIDI learn", () => {
  it("nomeia notas e teclas pretas", () => {
    expect(midiToName(48)).toBe("C3");
    expect(midiToName(60)).toBe("C4");
    expect(midiToName(108)).toBe("C8");
    expect(isBlackKey(61)).toBe(true);
    expect(isBlackKey(60)).toBe(false);
    expect(midiToFreq(69)).toBeCloseTo(440, 6);
    expect(midiToFreq(57)).toBeCloseTo(220, 4);
  });

  it("descreve os alvos mapeáveis", () => {
    expect(describeTarget("master.volume")).toBe("MASTER");
    expect(describeTarget("fx.return")).toBe("FX RETURN");
    expect(describeTarget("part.PIANO.volume")).toBe("FADER PIANO");
    expect(describeTarget("part.BASS.pan")).toBe("PAN BASS");
    expect(describeTarget("fx.reverb.mix")).toBe("REVERB MIX");
    expect(describeTarget("fx.glide.time")).toBe("GLIDE TIME");
  });
});
