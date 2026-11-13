import { describe, expect, it } from "vitest";
import { SharedLoopClock, createDefaultLiveLoops } from "../../engine/src/loops/loopfyli";

describe("Loopfyli — eventos colidentes", () => {
  it("emite todos os eventos do mesmo step na ordem persistida", () => {
    const state = createDefaultLiveLoops();
    state.playing = true;
    const track = state.patterns[0].tracks[0];
    track.mode = "note";
    track.events = [
      { step: 0, kind: "note", note: 60, enabled: true, velocity: 0.8, durationSteps: 1 },
      { step: 0, kind: "note", note: 64, enabled: true, velocity: 0.7, durationSteps: 1 },
    ];
    const emitted: number[] = [];
    const clock = new SharedLoopClock((event) => { if (event.event?.note !== undefined) emitted.push(event.event.note); });
    clock.tick(state, 0);
    clock.tick(state, 0.1);
    expect(emitted).toEqual([60, 64]);
  });
});
