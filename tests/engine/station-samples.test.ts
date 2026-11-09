import { describe, expect, it, vi } from "vitest";
import { Store } from "../../engine/src/state/store";
import { StationController } from "../../engine/src/station/controller";

const mocks = vi.hoisted(() => ({
  reads: new Map<string, { promise: Promise<ArrayBuffer | null>; resolve: (value: ArrayBuffer | null) => void }>(),
}));

vi.mock("../../engine/src/state/idb", () => ({
  idbGet: (key: string) => mocks.reads.get(key)?.promise ?? Promise.resolve(null),
  idbPut: vi.fn(async () => true),
  idbDelete: vi.fn(async () => undefined),
}));

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function sample(sampleId: string) {
  return { kind: "sample" as const, sampleId, fileName: `${sampleId}.wav`, duration: 1 };
}

describe("StationController — carregamento de Drum Banks", () => {
  it("não registra nem marca como carregado um sample de banco antigo", async () => {
    const readA = deferred<ArrayBuffer | null>();
    const readB = deferred<ArrayBuffer | null>();
    mocks.reads.set("drum:A", readA);
    mocks.reads.set("drum:B", readB);

    const decodeJobs: Array<{ promise: Promise<{ buffer: AudioBuffer }>; resolve: (value: { buffer: AudioBuffer }) => void }> = [];
    const registered: string[] = [];
    const store = new Store();
    store.update((state) => {
      state.pads.drumBanks[0].pads[0].source = sample("A");
      state.pads.drums = JSON.parse(JSON.stringify(state.pads.drumBanks[0]));
      state.pads.drumBanks[1].pads[0].source = sample("B");
    });

    const pads = {
      setRoleResolver: () => undefined,
      onTick: () => () => undefined,
      hasSample: () => false,
      decodeSample: () => {
        const job = deferred<{ buffer: AudioBuffer }>();
        decodeJobs.push(job);
        return job.promise;
      },
      registerSample: (id: string) => registered.push(id),
    };
    const controller = new StationController({
      store,
      core: {} as never,
      pads: pads as never,
      library: {} as never,
      bridge: {} as never,
      toast: () => undefined,
      beginCcLearn: () => undefined,
    });

    const oldLoad = controller.loadDrumSamples();
    await Promise.resolve();
    readA.resolve(new ArrayBuffer(1));
    await Promise.resolve();
    expect(decodeJobs).toHaveLength(1);

    store.update((state) => {
      state.pads.activeDrumBank = 1;
      state.pads.drums = JSON.parse(JSON.stringify(state.pads.drumBanks[1]));
    });
    const currentLoad = controller.loadDrumSamples();
    await Promise.resolve();
    readB.resolve(new ArrayBuffer(2));
    await Promise.resolve();
    expect(decodeJobs).toHaveLength(2);

    decodeJobs[0].resolve({ buffer: {} as AudioBuffer });
    await Promise.resolve();
    expect(registered).not.toContain("A");

    decodeJobs[1].resolve({ buffer: {} as AudioBuffer });
    await Promise.all([oldLoad, currentLoad]);
    expect(registered).toEqual(["B"]);
  });
});
