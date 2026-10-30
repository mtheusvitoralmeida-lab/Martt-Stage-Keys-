/**
 * Ponte entre o motor (dentro do WebView/iframe) e o shell nativo (React Native)
 * ou o navegador. Tudo o que depende de recurso nativo passa por aqui:
 * escolher arquivo .sf2, salvar exportação, pedir microfone, haptics e
 * persistência espelhada.
 */

export type Platform = "native" | "web" | "iframe";

import { base64ToBytes } from "./ui/dom";

export interface PickedFile {
  name: string;
  bytes: ArrayBuffer;
}

/** tamanho do bloco base64 usado na ponte nativa (múltiplo de 4) */
const NATIVE_CHUNK = 480000;

interface PendingRequest {
  resolve: (value: unknown) => void;
  timer: number;
}

interface HostMessage {
  source?: string;
  id?: number;
  type?: string;
  ok?: boolean;
  data?: unknown;
  error?: string;
}

export class HostBridge {
  readonly platform: Platform;
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private ready = false;

  constructor() {
    const rn = (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
    if (rn) this.platform = "native";
    else if (window.parent && window.parent !== window) this.platform = "iframe";
    else this.platform = "web";
    this.installReceiver();
  }

  private installReceiver(): void {
    (window as unknown as { __marttHost?: (json: string) => void }).__marttHost = (
      json: string,
    ) => {
      try {
        const msg = JSON.parse(json) as HostMessage;
        if (!msg || typeof msg.id !== "number") return;
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.data ?? null);
        else p.resolve(null);
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("message", (ev: MessageEvent) => {
      const data = ev.data as HostMessage | undefined;
      if (!data || typeof data !== "object" || data.source !== "martt-host") return;
      const handler = (window as unknown as { __marttHost?: (json: string) => void }).__marttHost;
      handler?.(JSON.stringify(data));
    });
  }

  get isNative(): boolean {
    return this.platform === "native";
  }

  markReady(): void {
    this.ready = true;
  }

  /** Envia uma mensagem ao host e aguarda resposta (timeout configurável). */
  private request<T>(type: string, payload: Record<string, unknown> = {}, timeout = 60000): Promise<T | null> {
    const id = this.nextId++;
    const message = { id, type, ...payload, source: "martt-engine", platform: this.platform };
    return new Promise<T | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, timeout) as unknown as number;
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, timer });
      try {
        const rn = (window as unknown as { ReactNativeWebView?: { postMessage: (s: string) => void } })
          .ReactNativeWebView;
        if (rn) rn.postMessage(JSON.stringify(message));
        else if (window.parent && window.parent !== window)
          window.parent.postMessage(message, "*");
        else {
          this.pending.delete(id);
          clearTimeout(timer);
          resolve(null);
        }
      } catch {
        this.pending.delete(id);
        clearTimeout(timer);
        resolve(null);
      }
    });
  }

  /** Abre o seletor de arquivos (nativo) ou o input de arquivo (web). */
  async pickFile(accept: string): Promise<PickedFile | null> {
    if (this.isNative) {
      return this.pickFileNative(accept);
    }
    return this.pickFileWeb(accept);
  }

  /** Carrega o banco oficial empacotado sem transformar dezenas de MB em HTML. */
  async loadBundledSf2(): Promise<ArrayBuffer | null> {
    if (!this.isNative) return null;
    const meta = await this.request<{ name: string; size: number; token: string }>(
      "loadBundledSf2",
      {},
      180000,
    );
    if (!meta?.token) return null;
    const total = Math.max(0, meta.size | 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (let index = 0; offset < total && index < 4096; index++) {
      const res = await this.request<{ base64: string; done: boolean }>(
        "readBundledChunk",
        { token: meta.token, index },
        60000,
      );
      if (!res?.base64) return null;
      const chunk = base64ToBytes(res.base64);
      const room = total - offset;
      out.set(room >= chunk.length ? chunk : chunk.subarray(0, room), offset);
      offset += Math.min(room, chunk.length);
      if (res.done) break;
    }
    return out.buffer.slice(0, offset) as ArrayBuffer;
  }

  /**
   * No nativo o arquivo é lido em blocos: a ponte do WebView não comporta um
   * base64 de dezenas de MB em uma única mensagem.
   */
  private async pickFileNative(accept: string): Promise<PickedFile | null> {
    const meta = await this.request<{ name: string; size: number; token: string }>(
      "pickFile",
      { accept },
      180000,
    );
    if (!meta || !meta.token) return null;
    const total = Math.max(0, meta.size | 0);
    const out = new Uint8Array(total);
    let offset = 0;
    let index = 0;
    while (offset < total && index < 4096) {
      const res = await this.request<{ base64: string; done: boolean }>(
        "readChunk",
        { token: meta.token, index },
        60000,
      );
      if (!res || !res.base64) break;
      const chunk = base64ToBytes(res.base64);
      const room = total - offset;
      out.set(room >= chunk.length ? chunk : chunk.subarray(0, room), offset);
      offset += Math.min(chunk.length, room);
      index++;
      if (res.done) break;
    }
    return { name: meta.name, bytes: out.buffer.slice(0, offset) as ArrayBuffer };
  }

  private pickFileWeb(accept: string): Promise<PickedFile | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = accept;
      input.style.position = "fixed";
      input.style.left = "-10000px";
      let done = false;
      const finish = (value: PickedFile | null): void => {
        if (done) return;
        done = true;
        window.removeEventListener("focus", onFocus);
        setTimeout(() => input.remove(), 0);
        resolve(value);
      };
      // navegadores sem evento `cancel` avisam o cancelamento devolvendo o foco
      // à janela; sem esse caminho a promise de seleção ficaria pendente
      const onFocus = (): void => {
        setTimeout(() => {
          if (!input.files || input.files.length === 0) finish(null);
        }, 1200);
      };
      input.addEventListener("cancel", () => finish(null));
      window.addEventListener("focus", onFocus);
      document.body.appendChild(input);
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return finish(null);
        const reader = new FileReader();
        reader.onload = () =>
          finish({ name: file.name, bytes: reader.result as ArrayBuffer });
        reader.onerror = () => finish(null);
        reader.readAsArrayBuffer(file);
      };
      input.click();
    });
  }

  /** Salva um texto (exportação de preset) e devolve o destino real. */
  async saveText(fileName: string, text: string): Promise<string | null> {
    if (this.isNative) {
      const res = await this.request<{ path: string }>("saveText", { fileName, text }, 30000);
      return res?.path ?? null;
    }
    try {
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return fileName;
    } catch {
      return null;
    }
  }

  /** Pede permissão de microfone ao sistema operacional (Android/iOS). */
  async requestMicPermission(): Promise<boolean> {
    if (!this.isNative) return true;
    const res = await this.request<{ granted: boolean }>("micPermission", {}, 60000);
    return Boolean(res?.granted);
  }

  haptic(kind: "light" | "medium" | "heavy" | "success"): void {
    if (!this.isNative) {
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        try {
          navigator.vibrate?.(kind === "heavy" ? 24 : 12);
        } catch {
          /* ignore */
        }
      }
      return;
    }
    void this.request("haptic", { kind }, 2000);
  }

  /** Persistência espelhada (sobrevive à limpeza de dados do WebView). */
  async mirrorSave(key: string, value: string): Promise<void> {
    if (!this.isNative) return;
    await this.request("persist", { key, value }, 8000);
  }

  async mirrorLoad(key: string): Promise<string | null> {
    if (!this.isNative) return null;
    const res = await this.request<{ value: string | null }>("restore", { key }, 8000);
    return res?.value ?? null;
  }

  /** Informa o shell sobre o estado do motor (usado para o header nativo). */
  notify(type: string, payload: Record<string, unknown> = {}): void {
    const rn = (window as unknown as { ReactNativeWebView?: { postMessage: (s: string) => void } })
      .ReactNativeWebView;
    if (rn) rn.postMessage(JSON.stringify({ type, ...payload, source: "martt-engine" }));
  }

  get isReady(): boolean {
    return this.ready;
  }
}
