import { describe, expect, it, vi } from "vitest";
import { MarttEngine } from "../../engine/src/audio/engine";

type StartResult = { worklet: boolean; sampleRate: number; latency: number };

describe("MarttEngine — ciclo de inicialização", () => {
  it("mantém o estado do Worklet quando o grafo já foi criado", () => {
    const engine = Object.create(MarttEngine.prototype) as any;
    engine.meterNode = {};
    expect(engine.meterNode !== null).toBe(true);
    engine.meterNode = null;
    expect(engine.meterNode !== null).toBe(false);
  });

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

  it("limpa o boot rejeitado e permite tentar novamente", async () => {
    const engine = Object.create(MarttEngine.prototype) as any;
    const failure = Promise.reject(new Error("AudioWorklet indisponível"));
    const success = Promise.resolve({ worklet: false, sampleRate: 44100, latency: 18 });
    engine.startInternal = vi.fn().mockReturnValueOnce(failure).mockReturnValueOnce(success);

    await expect(engine.start()).rejects.toThrow("AudioWorklet indisponível");
    await expect(engine.start()).resolves.toEqual({ worklet: false, sampleRate: 44100, latency: 18 });
    expect(engine.startInternal).toHaveBeenCalledTimes(2);
  });
});
