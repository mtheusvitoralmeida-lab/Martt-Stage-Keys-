import { describe, expect, it } from "vitest";
import { DEFAULT_WAVE3_STATE, mergeWave3State, wave3OscillatorFrequency, type Wave3OscillatorState } from "../../engine/src/audio/wave3";

const osc: Wave3OscillatorState = {
  on: true,
  waveform: "sawtooth",
  octave: 0,
  morph: 0,
  level: 1,
  fine: 0,
  pan: 0,
};

describe("Wave-3 — afinação efetiva", () => {
  it("mantém a oitava e o semitom com relações previsíveis", () => {
    const root = wave3OscillatorFrequency(60, osc);
    expect(root).toBeCloseTo(440, 6);
    expect(wave3OscillatorFrequency(72, osc) / root).toBeCloseTo(2, 6);
    expect(wave3OscillatorFrequency(60, { ...osc, octave: 1 }) / root).toBeCloseTo(2, 6);
  });

  it("aplica Fine em cents e Bend em semitons", () => {
    const root = wave3OscillatorFrequency(60, osc);
    expect(wave3OscillatorFrequency(60, { ...osc, fine: 100 }) / root).toBeCloseTo(2 ** (1 / 12), 6);
    expect(wave3OscillatorFrequency(60, osc, 12) / root).toBeCloseTo(2, 6);
    expect(wave3OscillatorFrequency(60, osc, -12) / root).toBeCloseTo(0.5, 6);
  });

  it("não herda campos omitidos ao aplicar um preset parcial", () => {
    const next = mergeWave3State({
      presetName: "Bright Saw",
      osc: [{ waveform: "square" }],
      filter: { cutoff: 1200 },
    });
    expect(next.presetName).toBe("Bright Saw");
    expect(next.osc[0].waveform).toBe("square");
    expect(next.osc[1]).toEqual(DEFAULT_WAVE3_STATE.osc[1]);
    expect(next.filter.cutoff).toBe(1200);
    expect(next.filter.resonance).toBe(DEFAULT_WAVE3_STATE.filter.resonance);
    expect(next.mod).toEqual(DEFAULT_WAVE3_STATE.mod);
  });
});
