import { describe, expect, it } from "vitest";
import {
  SharedLoopClock,
  createDefaultLiveLoops,
  exportLiveLoops,
  importLiveLoops,
  quantizeBeat,
  quantizeStep,
  sanitizeLiveLoops,
} from "../../engine/src/loops/loopfyli";

describe("Loopfyli — Live Loops compartilhado", () => {
  it("cria uma scene e quatro tracks editáveis", () => {
    const state = createDefaultLiveLoops();
    expect(state.scenes).toHaveLength(1);
    expect(state.patterns[0].tracks).toHaveLength(4);
    expect(state.playing).toBe(false);
  });

  it("quantiza batidas e steps sem usar relógios independentes", () => {
    expect(quantizeBeat(0.37, "1/4")).toBe(0);
    expect(quantizeBeat(0.37, "1/8")).toBe(0.5);
    expect(quantizeStep(3.6, "1/4")).toBe(4);
    expect(quantizeStep(3.6, "1/16")).toBe(4);
  });

  it("faz round-trip seguro de pattern, scene e mixer", () => {
    const source = createDefaultLiveLoops();
    source.patterns[0].tracks[0].events.push({ step: 0, kind: "note", enabled: true, velocity: 0.8, note: 60 });
    source.patterns[0].tracks[0].volume = 0.42;
    source.scenes.push({ id: "scene-2", name: "REFRÃO", patternIds: [source.patterns[0].id], quantize: "1/8" });
    const restored = importLiveLoops(exportLiveLoops(source));
    expect(restored.patterns[0].tracks[0].events[0].note).toBe(60);
    expect(restored.patterns[0].tracks[0].volume).toBeCloseTo(0.42);
    expect(restored.scenes[1].name).toBe("REFRÃO");
  });

  it("não compartilha referências quando sanitiza estado recebido", () => {
    const source = createDefaultLiveLoops();
    const copy = sanitizeLiveLoops(source);
    copy.patterns[0].tracks[0].name = "ALTERADO";
    expect(source.patterns[0].tracks[0].name).toBe("LOOP 1");
  });

  it("emite steps e eventos de track em um único relógio", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    state.patterns[0].tracks[0].events.push({ step: 0, kind: "drum", enabled: true, velocity: 1, drum: "kick" });
    const events: Array<{ type: string; trackId?: string }> = [];
    const clock = new SharedLoopClock((event) => events.push({ type: event.type, trackId: event.trackId }));
    clock.tick(state, 0);
    clock.tick(state, 0.01);
    expect(events.filter((event) => event.type === "step")).toHaveLength(2);
    expect(events.some((event) => event.trackId === "loop-track-1")).toBe(true);
  });

  it("limita BPM e remove cenas que apontam para patterns inexistentes", () => {
    const state = sanitizeLiveLoops({
      bpm: 999,
      patterns: [{ id: "p1", name: "P", bars: 1, tracks: [] }],
      scenes: [{ id: "s1", name: "S", patternIds: ["missing"], quantize: "1/16" }],
    });
    expect(state.bpm).toBe(240);
    expect(state.scenes[0].patternIds).toEqual([]);
  });

  it("aplica solo e expõe o volume independente da track no clock", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    state.patterns[0].tracks[0].events.push({ step: 0, kind: "drum", enabled: true, velocity: 1, drum: "kick" });
    state.patterns[0].tracks[1].events.push({ step: 0, kind: "drum", enabled: true, velocity: 1, drum: "snare" });
    state.patterns[0].tracks[1].solo = true;
    state.patterns[0].tracks[1].volume = 0.35;
    const events: Array<{ trackId?: string; trackVolume?: number }> = [];
    const clock = new SharedLoopClock((event) => { if (event.trackId) events.push(event); });
    clock.tick(state, 0);
    expect(events).toHaveLength(1);
    expect(events[0].trackId).toBe("loop-track-2");
    expect(events[0].trackVolume).toBeCloseTo(0.35);
  });

  it("retoma a partir do passo atual sem despejar eventos perdidos", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    state.patterns[0].tracks[0].events.push({ step: 0, kind: "drum", enabled: true, velocity: 1, drum: "kick" });
    const events: number[] = [];
    const clock = new SharedLoopClock((event) => { if (event.trackId) events.push(event.step); });
    clock.tick(state, 0);
    state.playing = false;
    clock.tick(state, 4);
    state.playing = true;
    clock.tick(state, 4.01);
    expect(events.length).toBe(1);
  });
});
