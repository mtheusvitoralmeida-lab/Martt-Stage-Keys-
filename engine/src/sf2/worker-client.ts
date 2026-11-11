import type { Sf2Document } from "./parser";

interface WorkerRequest {
  type: "parse";
  id: number;
  sf2Id: string;
  bytes: ArrayBuffer;
}

interface WorkerResult {
  type: "result";
  id: number;
  sf2Id: string;
  doc: Sf2Document;
}

interface WorkerError {
  type: "error";
  id: number;
  message: string;
}

export interface ParseHandle {
  promise: Promise<Sf2Document>;
  cancel: () => void;
}

/** Parser SF2 fora da thread da UI. Nunca toca em AudioContext ou AudioBuffer. */
export class Sf2WorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (doc: Sf2Document) => void; reject: (error: Error) => void; settled: boolean }>();

  constructor() {
    try {
      const root = globalThis as unknown as {
        Worker?: new (scriptURL: string) => Worker;
        Blob?: typeof Blob;
        URL?: typeof URL;
      };
      const source = (globalThis as { MARTT_SF2_WORKER_SOURCE?: string }).MARTT_SF2_WORKER_SOURCE;
      if (!root.Worker || !root.Blob || !root.URL || typeof source !== "string" || source.length < 100) return;
      const url = root.URL.createObjectURL(new root.Blob([source], { type: "text/javascript" }));
      const worker = new root.Worker(url);
      root.URL.revokeObjectURL(url);
      worker.onmessage = (event: MessageEvent<WorkerResult | WorkerError>) => {
        const message = event.data;
        const task = this.pending.get(message.id);
        if (!task) return;
        this.pending.delete(message.id);
        if (task.settled) return;
        task.settled = true;
        if (message.type === "error") task.reject(new Error(message.message));
        else task.resolve(message.doc);
      };
      worker.onerror = () => {
        for (const task of this.pending.values()) {
          if (!task.settled) {
            task.settled = true;
            task.reject(new Error("Worker SF2 indisponível"));
          }
        }
        this.pending.clear();
        worker.terminate();
        this.worker = null;
      };
      this.worker = worker;
    } catch {
      this.worker = null;
    }
  }

  get available(): boolean {
    return this.worker !== null;
  }

  parse(sf2Id: string, bytes: ArrayBuffer): ParseHandle | null {
    const worker = this.worker;
    if (!worker) return null;
    const id = this.nextId++;
    let settled = false;
    const promise = new Promise<Sf2Document>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, settled: false });
      try {
        const request: WorkerRequest = { type: "parse", id, sf2Id, bytes };
        worker.postMessage(request, [bytes]);
      } catch (error) {
        const task = this.pending.get(id);
        this.pending.delete(id);
        if (task) task.settled = true;
        reject(error instanceof Error ? error : new Error("falha ao enviar SF2 ao Worker"));
      }
    });
    return {
      promise,
      cancel: () => {
        if (settled) return;
        const task = this.pending.get(id);
        if (!task) {
          settled = true;
          return;
        }
        settled = true;
        task.settled = true;
        this.pending.delete(id);
        this.worker?.postMessage({ type: "cancel", id });
        task.reject(new Error("operação SF2 cancelada"));
      },
    };
  }

  dispose(): void {
    for (const task of this.pending.values()) {
      if (!task.settled) {
        task.settled = true;
        task.reject(new Error("Worker SF2 encerrado"));
      }
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}
