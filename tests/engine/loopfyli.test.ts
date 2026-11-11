import { describe, expect, it } from "vitest";
import {
  SharedLoopClock,
  createDefaultLiveLoops,
  exportLiveLoops,
  importLiveLoops,
  quantizeBeat,
  quantizeStep,
  sanitizeLiveLoops,
  stepsPerBar,
  automationValue,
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
    expect(quantizeStep(3.74, "1/32")).toBe(3.5);
  });

  it("preserva eventos melódicos, pan e FX independentes no round-trip", () => {
    const source = createDefaultLiveLoops();
    const track = source.patterns[0].tracks[0];
    track.division = "1/32";
    track.pan = -1;
    track.fx = { reverb: 0.7, delay: 0.2, chorus: 0.1, comp: 0.4 };
    track.events.push({ step: 0.5, kind: "note", note: 64, enabled: true, velocity: 0.63, durationSteps: 0.5, gate: 0.8, channel: 2 });
    source.recordingPatternId = source.patterns[0].id;
    source.recordingTrackId = track.id;
    source.recordedEvents.push({ type: "noteon", note: 64, velocity: 0.63, channel: 2, beat: 0.5, durationBeats: 0.125, patternId: source.patterns[0].id, trackId: track.id });
    const restored = importLiveLoops(exportLiveLoops(source));
    expect(restored.patterns[0].tracks[0].events[0].step).toBe(0.5);
    expect(restored.patterns[0].tracks[0].events[0].kind).toBe("note");
    expect(restored.patterns[0].tracks[0].division).toBe("1/16");
    expect(restored.patterns[0].tracks[0].pan).toBe(-1);
    expect(restored.patterns[0].tracks[0].fx.delay).toBeCloseTo(0.2);
    expect(restored.recordingPatternId).toBe(source.patterns[0].id);
    expect(restored.recordingTrackId).toBe(track.id);
    expect(restored.recordedEvents[0].patternId).toBe(source.patterns[0].id);
    expect(restored.recordedEvents[0].trackId).toBe(track.id);
  });

  it("persiste compasso, swing e pontos de automação", () => {
    const source = createDefaultLiveLoops();
    source.timeSignature = "3/4";
    source.swing = 0.6;
    source.patterns[0].tracks[0].automation = { volume: [{ step: 0, value: 0.2 }, { step: 8, value: 0.8 }] };
    const restored = importLiveLoops(exportLiveLoops(source));
    expect(restored.timeSignature).toBe("3/4");
    expect(restored.swing).toBeCloseTo(0.6);
    expect(stepsPerBar(restored.timeSignature)).toBe(12);
    expect(automationValue(restored.patterns[0].tracks[0], "volume", 4, 0)).toBeCloseTo(0.5);
  });

  it("desloca o segundo subpasso com swing sem alterar o passo musical", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    state.swing = 1;
    state.patterns[0].tracks[0].events.push({ step: 1, kind: "drum", enabled: true, velocity: 1, drum: "kick" });
    const emitted: Array<{ step: number; at: number }> = [];
    const clock = new SharedLoopClock((event) => { if (event.trackId) emitted.push({ step: event.step, at: event.at }); });
    clock.tick(state, 0);
    clock.tick(state, 0.2);
    expect(emitted.some((event) => event.step === 1)).toBe(true);
    const swung = emitted.find((event) => event.step === 1)!;
    expect(swung.at).toBeGreaterThan(0.2);
  });

  it("emite a subdivisão intermediária quando a resolução é 1/32", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    state.quantize = "1/32";
    state.patterns[0].tracks[0].division = "1/32";
    state.patterns[0].tracks[0].events.push({ step: 0.5, kind: "note", note: 60, enabled: true, velocity: 1 });
    const steps: number[] = [];
    const clock = new SharedLoopClock((event) => { if (event.trackId) steps.push(event.step); });
    clock.tick(state, 0);
    clock.tick(state, 60 / state.bpm / 8 + 0.001);
    expect(steps).toContain(0.5);
  });

  it("reinicia uma track 1/32 no comprimento musical da track, não no dobro", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    state.bpm = 60;
    state.quantize = "1/32";
    state.patterns[0].tracks[0].events.push({ step: 0, kind: "note", note: 60, enabled: true, velocity: 1 });
    const emitted: number[] = [];
    const clock = new SharedLoopClock((event) => { if (event.trackId) emitted.push(event.step); });
    clock.tick(state, 0);
    for (let i = 1; i <= 32; i++) clock.tick(state, i * 0.125);
    expect(emitted.filter((step) => step === 0 || step === 16)).toEqual([0, 16]);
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

  it("mantém a fase musical ao mudar BPM durante a reprodução", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    state.patterns[0].tracks[0].events.push({ step: 1, kind: "drum", enabled: true, velocity: 1, drum: "kick" });
    const steps: number[] = [];
    const clock = new SharedLoopClock((event) => { if (event.trackId) steps.push(event.step); });
    clock.tick(state, 0);
    state.bpm = 120;
    clock.tick(state, 0.13);
    state.bpm = 60;
    clock.tick(state, 0.20);
    expect(steps.filter((step) => step === 1)).toHaveLength(1);
    expect(steps.some((step) => step < 0)).toBe(false);
  });

  it("retoma depois de uma pausa sem despejar passos acumulados", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    state.patterns[0].tracks[0].events.push({ step: 1, kind: "drum", enabled: true, velocity: 1, drum: "kick" });
    const steps: number[] = [];
    const clock = new SharedLoopClock((event) => { if (event.trackId) steps.push(event.step); });
    clock.tick(state, 0);
    state.playing = false;
    clock.tick(state, 4);
    state.playing = true;
    clock.tick(state, 4.01);
    expect(steps.filter((step) => step === 1)).toHaveLength(0);
    clock.tick(state, 4.21);
    expect(steps.filter((step) => step === 1)).toHaveLength(1);
  });

  it("reancora a fase ao mudar para 1/32 sem repetir o passo atual", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    const steps: number[] = [];
    const clock = new SharedLoopClock((event) => { if (event.trackId) steps.push(event.step); });
    clock.tick(state, 0);
    clock.tick(state, 0.2);
    const before = steps.length;
    state.quantize = "1/32";
    clock.tick(state, 0.201);
    expect(steps.length).toBe(before);
    clock.tick(state, 0.25);
    expect(steps.length).toBeGreaterThanOrEqual(before);
  });

  it("descarta FX, durações e quantização inválidos sem gerar NaN", () => {
    const state = sanitizeLiveLoops({
      quantize: "invalido" as never,
      patterns: [{
        id: "p1", name: "P", bars: 1,
        tracks: [{
          id: "t1", name: "T", color: "#fff", enabled: true, volume: Number.NaN, pan: Number.NaN,
          muted: false, solo: false, length: 16, division: "1/16", mode: "note",
          fx: { reverb: Number.NaN, delay: 8, chorus: -3, comp: Number.POSITIVE_INFINITY },
          events: [{ step: 0, kind: "note", enabled: true, velocity: Number.NaN, note: 60, durationSteps: Number.NaN, gate: Number.NaN }],
        }],
      }],
    });
    const track = state.patterns[0].tracks[0];
    expect(track.volume).toBe(0.8);
    expect(track.pan).toBe(0);
    expect(track.fx).toEqual({ reverb: 0, delay: 1, chorus: 0, comp: 0 });
    expect(Number.isFinite(track.events[0].durationSteps)).toBe(true);
    expect(Number.isFinite(track.events[0].gate)).toBe(true);
    expect(state.quantize).toBe("1/16");
  });

  it("normaliza a divisão legada de todas as tracks para a grade global", () => {
    const state = sanitizeLiveLoops({
      quantize: "1/32",
      patterns: [{
        id: "p1", name: "P", bars: 1,
        tracks: [
          { ...createDefaultLiveLoops().patterns[0].tracks[0], division: "1/16" },
          { ...createDefaultLiveLoops().patterns[0].tracks[1], division: "1/4" },
        ],
      }],
    });
    expect(state.quantize).toBe("1/32");
    expect(state.patterns[0].tracks.map((track) => track.division)).toEqual(["1/32", "1/32"]);
  });

  it("mantém o clock finito sob estresse de transporte e várias tracks", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    for (const track of state.patterns[0].tracks) {
      track.events = Array.from({ length: 16 }, (_, step) => ({
        step, kind: track.mode, enabled: true, velocity: 0.6, note: 48 + step, durationSteps: 1, gate: 1,
      }));
    }
    const events: Array<{ step: number; trackId?: string }> = [];
    const clock = new SharedLoopClock((event) => {
      if (event.type === "step") events.push({ step: event.step, trackId: event.trackId });
    });
    let audioTime = 0;
    for (let i = 0; i < 2400; i++) {
      if (i % 37 === 0) state.bpm = 60 + (i % 100);
      if (i % 211 === 0 && i > 0) state.quantize = state.quantize === "1/16" ? "1/32" : "1/16";
      if (i % 173 === 0 && i > 0) { state.playing = false; clock.tick(state, audioTime); state.playing = true; }
      audioTime += 0.01;
      clock.tick(state, audioTime);
    }
    expect(events.length).toBeGreaterThan(100);
    expect(events.every((event) => Number.isFinite(event.step) && event.step >= 0)).toBe(true);
    expect(events.some((event) => event.trackId === state.patterns[0].tracks[0].id)).toBe(true);
  });
});
