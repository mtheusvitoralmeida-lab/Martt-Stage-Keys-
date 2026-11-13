import { describe, expect, it, vi } from "vitest";
import { MidiInput } from "../../engine/src/midi/input";

type FakeInput = {
  id: string;
  name: string;
  manufacturer: string;
  state: "connected" | "disconnected";
  onmidimessage: ((event: MIDIMessageEvent) => void) | null;
};

describe("MIDI — ciclo de vida", () => {
  it("remove listener de dispositivo desconectado e libera tudo no dispose", async () => {
    const first: FakeInput = { id: "one", name: "ONE", manufacturer: "test", state: "connected", onmidimessage: null };
    const second: FakeInput = { id: "two", name: "TWO", manufacturer: "test", state: "connected", onmidimessage: null };
    const inputs = new Map<string, FakeInput>([[first.id, first]]);
    const access = {
      inputs,
      onstatechange: null as (() => void) | null,
    } as unknown as MIDIAccess;
    const originalNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { requestMIDIAccess: vi.fn(async () => access) },
    });
    try {
      const midi = new MidiInput({});
      expect(await midi.init()).toBe(true);
      expect(first.onmidimessage).toBeTypeOf("function");
      inputs.delete(first.id);
      inputs.set(second.id, second);
      (access.onstatechange as unknown as (() => void) | null)?.();
      expect(first.onmidimessage).toBeNull();
      expect(second.onmidimessage).toBeTypeOf("function");
      midi.dispose();
      expect(second.onmidimessage).toBeNull();
      expect(midi.deviceList).toEqual([]);
    } finally {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: originalNavigator });
    }
  });
});
