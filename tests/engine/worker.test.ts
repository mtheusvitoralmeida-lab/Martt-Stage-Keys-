import { afterEach, describe, expect, it } from "vitest";
import type { Sf2Document } from "../../engine/src/sf2/parser";
import { Sf2WorkerClient } from "../../engine/src/sf2/worker-client";

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  mode: "success" | "error" | "pending" = "success";
  lastTransfer: Transferable[] = [];
  cancelMessages = 0;

  postMessage(message: { type: string; id: number }, transfer: Transferable[] = []): void {
    this.lastTransfer = transfer;
    if (message.type === "cancel") {
      this.cancelMessages += 1;
      return;
    }
    if (this.mode === "pending") return;
    queueMicrotask(() => {
      if (this.terminated || !this.onmessage) return;
      if (this.mode === "error") {
        this.onmessage({ data: { type: "error", id: message.id, message: "SF2 inválido" } } as MessageEvent);
        return;
      }
      const pcm = new Int16Array([0, 1, -1]);
      const doc: Sf2Document = {
        name: "Worker Bank",
        sampleRate: 44100,
        pcm,
        presets: [],
        instruments: [],
        samples: [],
      };
      this.onmessage({ data: { type: "result", id: message.id, sf2Id: "worker-bank", doc } } as MessageEvent);
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

const originalWorker = (globalThis as { Worker?: unknown }).Worker;
const originalBlob = (globalThis as { Blob?: unknown }).Blob;
const originalUrl = (globalThis as { URL?: unknown }).URL;
let fakeWorker: FakeWorker;

function installFake(mode: FakeWorker["mode"]): void {
  fakeWorker = new FakeWorker();
  fakeWorker.mode = mode;
  (globalThis as { MARTT_SF2_WORKER_SOURCE?: string }).MARTT_SF2_WORKER_SOURCE = "worker-source-".repeat(12);
  (globalThis as { Worker: unknown }).Worker = class {
    constructor() {
      return fakeWorker;
    }
  };
  (globalThis as { Blob: unknown }).Blob = class {
    constructor() {
      /* fake */
    }
  };
  (globalThis as { URL: unknown }).URL = {
    createObjectURL: () => "blob:worker",
    revokeObjectURL: () => undefined,
  };
}

afterEach(() => {
  (globalThis as { Worker?: unknown }).Worker = originalWorker;
  (globalThis as { Blob?: unknown }).Blob = originalBlob;
  (globalThis as { URL?: unknown }).URL = originalUrl;
  delete (globalThis as { MARTT_SF2_WORKER_SOURCE?: string }).MARTT_SF2_WORKER_SOURCE;
});

describe("SF2 Web Worker", () => {
  it("recebe documento sem bloquear o contrato do cliente e transfere bytes", async () => {
    installFake("success");
    const client = new Sf2WorkerClient();
    const bytes = new ArrayBuffer(16);
    const handle = client.parse("bank", bytes);
    expect(handle).not.toBeNull();
    const doc = await handle!.promise;
    expect(doc.name).toBe("Worker Bank");
    expect(fakeWorker.lastTransfer).toHaveLength(1);
    client.dispose();
  });

  it("propaga erro de parsing para a biblioteca", async () => {
    installFake("error");
    const client = new Sf2WorkerClient();
    await expect(client.parse("bank", new ArrayBuffer(8))!.promise).rejects.toThrow("SF2 inválido");
    client.dispose();
  });

  it("cancela uma operação pendente", async () => {
    installFake("pending");
    const client = new Sf2WorkerClient();
    const handle = client.parse("bank", new ArrayBuffer(8));
    handle!.cancel();
    await expect(handle!.promise).rejects.toThrow("cancelada");
    client.dispose();
  });

  it("ignora cancelamento chamado depois de uma resposta concluída", async () => {
    installFake("success");
    const client = new Sf2WorkerClient();
    const handle = client.parse("bank", new ArrayBuffer(8))!;
    await expect(handle.promise).resolves.toBeDefined();
    handle.cancel();
    expect(fakeWorker.cancelMessages).toBe(0);
    client.dispose();
  });

  it("retorna null quando Worker não está disponível", () => {
    (globalThis as { Worker?: unknown }).Worker = undefined;
    delete (globalThis as { MARTT_SF2_WORKER_SOURCE?: string }).MARTT_SF2_WORKER_SOURCE;
    const client = new Sf2WorkerClient();
    expect(client.available).toBe(false);
    expect(client.parse("bank", new ArrayBuffer(8))).toBeNull();
  });
});
