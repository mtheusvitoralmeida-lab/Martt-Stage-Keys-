import { describe, expect, it, vi } from "vitest";
import { MarttEngine } from "../../engine/src/audio/engine";

type StartResult = { worklet: boolean; sampleRate: number; latency: number };

describe("MarttEngine — ciclo de inicialização", () => {
  it("compartilha o mesmo boot quando start é chamado simultaneamente", async () => {
    let resolveBoot!: (value: StartResult) => void;
    const boot = new Promise<StartResult>((resolve) => {
      resolveBoot = resolve;
    });
    const engine = Object.create(MarttEngine.prototype) as any;
    engine.startInternal = vi.fn(() => boot);

    const first = engine.start();
    const second = engine.start();
    expect(engine.startInternal).toHaveBeenCalledTimes(1);

    const result = { worklet: false, sampleRate: 48000, latency: 12.5 };
    resolveBoot(result);
    await expect(first).resolves.toEqual(result);
    await expect(second).resolves.toEqual(result);

    const third = engine.start();
    expect(engine.startInternal).toHaveBeenCalledTimes(2);
    resolveBoot(result);
    await expect(third).resolves.toEqual(result);
  });
});
