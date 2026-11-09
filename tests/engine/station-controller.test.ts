import { describe, expect, it } from "vitest";
import { StationController } from "../../engine/src/station/controller";
import { Store } from "../../engine/src/state/store";
import type { InstrumentDef } from "../../engine/src/types";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("StationController — troca rápida de bancos", () => {
  it("ignora a sincronização antiga quando A → B → C acontece durante carregamento", async () => {
    (globalThis as typeof globalThis & { window?: unknown }).window = {
      setTimeout,
    } as unknown as Window & typeof globalThis;

    const store = new Store();
    store.update((state) => {
      state.pads.musicalBanks[1].state.layers[0].timbreId = "station.soft-pad";
      state.pads.musicalBanks[2].state.layers[0].timbreId = "station.shimmer-pad";
      state.pads.musicalBanks[1].state.layers = [state.pads.musicalBanks[1].state.layers[0]];
      state.pads.musicalBanks[2].state.layers = [state.pads.musicalBanks[2].state.layers[0]];
    });

    const applied: string[] = [];
    const pending = new Map<string, ReturnType<typeof deferred<InstrumentDef>>>();
    const pads = {
      setRoleResolver: () => undefined,
      onTick: () => () => undefined,
      allPadsOff: () => undefined,
      setOctave: () => undefined,
      setMusicalVolume: () => undefined,
      setNoteVolumes: () => undefined,
      setEnvelope: () => undefined,
      setMusicalFx: () => undefined,
      setLayerMix: () => undefined,
      clearLayer: () => undefined,
      layerInstrumentId: () => null,
      setLayerInstrument: (_index: number, instrument: InstrumentDef | null) => {
        if (instrument) applied.push(instrument.id);
      },
    };

    const controller = new StationController({
      store,
      core: { start: async () => undefined } as never,
      pads: pads as never,
      library: {} as never,
      bridge: {} as never,
      toast: () => undefined,
      beginCcLearn: () => undefined,
    });

    (controller as unknown as { loadTimbre: (id: string) => Promise<InstrumentDef> }).loadTimbre = (id) => {
      const job = deferred<InstrumentDef>();
      pending.set(id, job);
      return job.promise;
    };

    controller.selectMusicalBank(1);
    await Promise.resolve();
    expect(pending.has("station.soft-pad")).toBe(true);

    controller.selectMusicalBank(2);
    await Promise.resolve();
    expect(pending.has("station.shimmer-pad")).toBe(true);

    pending.get("station.soft-pad")!.resolve({ id: "station.soft-pad", name: "Soft Pad", category: "PAD", source: "factory", zones: [] });
    await Promise.resolve();
    expect(applied).not.toContain("station.soft-pad");

    pending.get("station.shimmer-pad")!.resolve({ id: "station.shimmer-pad", name: "Shimmer Pad", category: "PAD", source: "factory", zones: [] });
    await Promise.resolve();
    expect(applied).toContain("station.shimmer-pad");
    expect(store.get().pads.activeMusicalBank).toBe(2);
  });
});
