import { describe, expect, it } from "vitest";
import { wave3OscillatorFrequency, type Wave3OscillatorState } from "../../engine/src/audio/wave3";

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
});
