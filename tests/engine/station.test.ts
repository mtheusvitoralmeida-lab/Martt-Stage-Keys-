import { describe, expect, it } from "vitest";
import { defaultStationState, migrateStationState, MAX_LAYERS, sanitizeMusical } from "../../engine/src/station/logic";

describe("Station Pads v3", () => {
  it("cria seis bancos musicais e seis bancos de bateria com oito posições", () => {
    const state = defaultStationState();
    expect(state.musicalBanks).toHaveLength(6);
    expect(state.drumBanks).toHaveLength(6);
    expect(state.drumBanks.every((bank) => bank.pads.length === 8)).toBe(true);
    const ids = state.drumBanks.flatMap((bank) => bank.pads.map((pad) => pad.id));
    expect(new Set(ids).size).toBe(48);
  });

  it("inicia no modo LATCH para manter pads independentes ativos", () => {
    expect(defaultStationState().musical.playMode).toBe("LATCH");
  });

  it("mantém quatro canais disponíveis para o Pad Mix", () => {
    const musical = sanitizeMusical({
      layers: Array.from({ length: 4 }, (_, i) => ({
          id: `layer-${i}`,
          timbreId: "station.warm-pad",
          name: `Pad ${i + 1}`,
          volume: 0.7,
          octaveShift: 0,
          on: true,
      })),
    });
    expect(MAX_LAYERS).toBe(4);
    expect(musical.layers).toHaveLength(4);
  });

  it("migra um estado v2 para o primeiro banco sem perder o timbre ativo", () => {
    const state = migrateStationState({
      version: 2,
      tab: "DRUMS",
      musical: { octave: 4, layers: [{ id: "x", timbreId: "station.warm-pad", name: "Warm Pad", volume: .4, octaveShift: 0, on: true }] },
      drums: { kit: "POP", pads: [{ id: "old-kick", name: "Kick", color: "#ff0000", volume: .5, pitch: 2, tone: .8, source: { kind: "factory", sound: "kick" }, role: "kick", midiNote: null }] },
    });
    expect(state.version).toBe(3);
    expect(state.tab).toBe("DRUMS");
    expect(state.activeMusicalBank).toBe(0);
    expect(state.activeDrumBank).toBe(0);
    expect(state.musicalBanks[0].state.layers[0].timbreId).toBe("station.warm-pad");
    expect(state.drums.kit).toBe("POP");
  });

  it("mantém IDs exclusivos quando os bancos são editados separadamente", () => {
    const state = defaultStationState();
    const first = state.drumBanks[0].pads[0];
    state.drumBanks[1].pads[0].name = "Meu Kick";
    expect(state.drumBanks[0].pads[0].name).not.toBe(state.drumBanks[1].pads[0].name);
    expect(first.id).not.toBe(state.drumBanks[1].pads[0].id);
  });

  it("mantém reverb individual nos pads de fábrica e aplica fallback na migração", () => {
    const state = defaultStationState();
    expect(state.drumBanks[0].pads[0].reverb).toBeGreaterThanOrEqual(0);
    const migrated = migrateStationState({
      version: 3,
      drumBanks: [{ pads: [{ id: "legacy", source: { kind: "factory", sound: "kick" } }] }],
    });
    expect(migrated.drumBanks[0].pads[0].reverb).toBeGreaterThanOrEqual(0);
    expect(migrated.drumBanks[0].pads[0].reverb).toBeLessThanOrEqual(1);
  });

  it("mantém IDs dos Drum Pads estáveis quando o estado é migrado mais de uma vez", () => {
    const once = migrateStationState({ version: 3 });
    const twice = migrateStationState(once);
    const firstIds = once.drumBanks.flatMap((bank) => bank.pads.map((pad) => pad.id));
    const secondIds = twice.drumBanks.flatMap((bank) => bank.pads.map((pad) => pad.id));
    expect(secondIds).toEqual(firstIds);
    expect(secondIds.every((id) => !id.includes("drum-1-0-drum-1-0"))).toBe(true);
  });

  it("preserva o estado ativo de um snapshot v3 que ainda não contém os arrays de bancos", () => {
    const migrated = migrateStationState({
      version: 3,
      musical: { octave: 5, volume: 0.31 },
      drums: { kit: "ELECTRONIC", volume: 0.42 },
    });
    expect(migrated.musical.octave).toBe(5);
    expect(migrated.musical.volume).toBeCloseTo(0.31);
    expect(migrated.drums.kit).toBe("ELECTRONIC");
    expect(migrated.drums.volume).toBeCloseTo(0.42);
  });
});
