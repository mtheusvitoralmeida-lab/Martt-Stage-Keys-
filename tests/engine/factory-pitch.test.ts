import { describe, expect, it } from "vitest";

import {
  FACTORY_SPECS,
  FACTORY_SR,
  factorySpecById,
  renderFactoryInstrument,
} from "../../engine/src/factory/bank";
import { detectPitch, freqToNote } from "../../engine/src/audio/note-detect";
import { midiToFreq } from "../../engine/src/types";

function peak(buffer: Float32Array): number {
  let max = 0;
  for (let i = 0; i < buffer.length; i++) max = Math.max(max, Math.abs(buffer[i]));
  return max;
}

describe("Timbres de fábrica", () => {
  it("oferece os timbres básicos pedidos", () => {
    const names = FACTORY_SPECS.map((s) => s.name);
    for (const expected of [
      "Grand Piano",
      "Soft Piano",
      "Classic Rhodes",
      "Warm Rhodes",
      "String Ensemble",
      "Analog Synth",
      "Soft Lead",
      "Glide Lead",
      "Digital Bell",
    ]) {
      expect(names).toContain(expected);
    }
    expect(factorySpecById("factory.grand-piano")?.category).toBe("PIANO");
    expect(factorySpecById("factory.synth-bass")?.category).toBe("BASS");
    expect(factorySpecById("nao-existe")).toBeUndefined();
  });

  it("renderiza áudio real (não silencioso) com zonas válidas", () => {
    const specs = [
      factorySpecById("factory.grand-piano")!,
      factorySpecById("factory.string-ensemble")!,
      factorySpecById("factory.digital-bell")!,
    ];
    for (const spec of specs) {
      const inst = renderFactoryInstrument(spec);
      expect(inst.zones.length).toBeGreaterThan(0);
      expect(inst.name).toBe(spec.name);
      expect(inst.source).toBe("factory");

      for (const zone of inst.zones) {
        expect(zone.keyLow).toBeLessThanOrEqual(zone.keyHigh);
        expect(zone.buffer.sampleRate).toBe(FACTORY_SR);
        expect(zone.buffer.length).toBeGreaterThan(1000);
        expect(peak(zone.buffer.channels[0])).toBeGreaterThan(0.05);
        expect(zone.rootKey).toBeGreaterThanOrEqual(0);
        expect(zone.rootKey).toBeLessThanOrEqual(127);
        expect(zone.velLow).toBeLessThanOrEqual(zone.velHigh);
      }

      // cobertura completa do teclado
      const low = Math.min(...inst.zones.map((z) => z.keyLow));
      const high = Math.max(...inst.zones.map((z) => z.keyHigh));
      expect(low).toBe(0);
      expect(high).toBe(127);
    }
  });

  it("gera amostras com loop para sons sustentados", () => {
    const strings = renderFactoryInstrument(factorySpecById("factory.string-ensemble")!);
    expect(strings.zones.every((z) => z.loop)).toBe(true);
    expect(strings.zones[0].loopEnd).toBeGreaterThan(strings.zones[0].loopStart);

    const piano = renderFactoryInstrument(factorySpecById("factory.grand-piano")!);
    expect(piano.zones.every((z) => !z.loop)).toBe(true);
  });
});

describe("AUDIO NOTE DETECTION — matemática de afinação", () => {
  it("identifica a frequência de ondas senoidais", () => {
    const sr = 44100;
    const n = 4096;
    for (const midi of [45, 57, 69, 81]) {
      const freq = midiToFreq(midi);
      const buf = new Float32Array(n);
      for (let i = 0; i < n; i++) buf[i] = Math.sin((2 * Math.PI * freq * i) / sr) * 0.6;
      const result = detectPitch(buf, sr);
      expect(result.freq).toBeGreaterThan(freq * 0.97);
      expect(result.freq).toBeLessThan(freq * 1.03);
      expect(result.confidence).toBeGreaterThan(0.6);

      const note = freqToNote(result.freq);
      expect(note?.midi).toBe(midi);
      expect(Math.abs(note?.cents ?? 99)).toBeLessThanOrEqual(2);
    }
  });

  it("não reporta nota em sinal silencioso", () => {
    const silence = new Float32Array(4096);
    const result = detectPitch(silence, 44100);
    expect(result.freq).toBe(0);
    expect(result.confidence).toBe(0);
    expect(result.level).toBeLessThan(0.004);
    expect(freqToNote(0)).toBeNull();
  });

  it("converte frequência em nota + oitava", () => {
    const a4 = freqToNote(440);
    expect(a4?.name).toBe("A");
    expect(a4?.octave).toBe(4);
    const c4 = freqToNote(midiToFreq(60));
    expect(c4?.name).toBe("C");
    expect(c4?.octave).toBe(4);
  });
});
