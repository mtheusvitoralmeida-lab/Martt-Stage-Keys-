import { describe, expect, it } from "vitest";

import {
  ccName,
  decodeMidiMessage,
  formatMidiEvent,
  noteName,
} from "../../engine/src/midi/input";

describe("MIDI — decodificação de mensagens", () => {
  it("decodifica Note On e trata velocity 0 como Note Off", () => {
    const on = decodeMidiMessage([0x90, 60, 100]);
    expect(on?.type).toBe("noteon");
    expect(on?.channel).toBe(0);
    expect(on?.data1).toBe(60);
    expect(on?.data2).toBe(100);

    const zero = decodeMidiMessage([0x90, 60, 0]);
    expect(zero?.type).toBe("noteoff");
  });

  it("decodifica Note Off, Control Change, Program Change e Aftertouch", () => {
    expect(decodeMidiMessage([0x80, 64, 40])?.type).toBe("noteoff");

    const cc = decodeMidiMessage([0xb2, 7, 127]);
    expect(cc?.type).toBe("cc");
    expect(cc?.channel).toBe(2);
    expect(cc?.data1).toBe(7);
    expect(cc?.data2).toBe(127);

    const program = decodeMidiMessage([0xc0, 12]);
    expect(program?.type).toBe("program");
    expect(program?.data1).toBe(12);

    expect(decodeMidiMessage([0xa0, 60, 90])?.type).toBe("poly-aft");
    expect(decodeMidiMessage([0xd0, 77])?.type).toBe("chan-aft");
  });

  it("converte Pitch Bend para -1..1", () => {
    const center = decodeMidiMessage([0xe0, 0x00, 0x40]);
    expect(center?.type).toBe("pitchbend");
    expect(center?.bend).toBeCloseTo(0, 4);

    const up = decodeMidiMessage([0xe0, 0x7f, 0x7f]);
    expect(up?.bend).toBeGreaterThan(0.99);

    const down = decodeMidiMessage([0xe0, 0x00, 0x00]);
    expect(down?.bend).toBeCloseTo(-1, 4);
  });

  it("identifica clock, sysex e mensagens desconhecidas", () => {
    expect(decodeMidiMessage([0xf8])?.type).toBe("clock");
    expect(decodeMidiMessage([0xf0, 0x7e, 0x7f, 0xf7])?.type).toBe("sysex");
    expect(decodeMidiMessage([])).toBeNull();
  });

  it("nomeia CCs e notas e formata o monitor", () => {
    expect(ccName(7)).toBe("VOLUME");
    expect(ccName(64)).toBe("SUSTAIN");
    expect(ccName(99)).toBe("CC99");
    expect(noteName(60)).toBe("C4");
    expect(noteName(69)).toBe("A4");
    expect(noteName(21)).toBe("A0");

    const ev = decodeMidiMessage([0x90, 60, 100]);
    expect(ev).not.toBeNull();
    expect(formatMidiEvent(ev!)).toContain("NOTE ON");
    expect(formatMidiEvent(ev!)).toContain("C4");

    const bend = decodeMidiMessage([0xe0, 0x00, 0x50]);
    expect(formatMidiEvent(bend!)).toContain("PITCH BEND");
  });
});
