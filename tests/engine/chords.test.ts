import { describe, expect, it } from "vitest";
import { identifyChord } from "../../engine/src/audio/chords";

describe("Identificador de acordes", () => {
  it("reconhece Cmaj7 com notas e graus", () => {
    expect(identifyChord([60, 64, 67, 71])).toMatchObject({
      name: "Cmaj7",
      notes: "C – E – G – B",
      degrees: "1 – 3 – 5 – 7",
    });
  });

  it("reconhece Dm7 com graus menores", () => {
    expect(identifyChord([62, 65, 69, 72])).toMatchObject({
      name: "Dm7",
      notes: "D – F – A – C",
      degrees: "1 – b3 – 5 – b7",
    });
  });

  it("mantém a raiz e mostra a inversão C/E", () => {
    expect(identifyChord([64, 67, 72]).name).toBe("C/E");
  });

  it("não inventa acorde com informação insuficiente", () => {
    expect(identifyChord([60, 67]).name).toBe("");
    expect(identifyChord([60, 67]).degrees).toBe("");
  });
});
