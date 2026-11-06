import type { MarttEngine } from "./audio/engine";
import type { Library } from "./state/library";
import type { MidiInput } from "./midi/input";

export interface AndroidDiagnosticReport {
  capturedAt: string;
  execution: "web" | "webview" | "native-webview";
  device: {
    model: string | null;
    androidVersion: string | null;
    webViewVersion: string | null;
    userAgent: string;
    hardwareConcurrency: number | null;
    deviceMemoryGb: number | null;
  };
  audio: {
    contextState: AudioContextState;
    sampleRate: number;
    baseLatencyMs: number | null;
    outputLatencyMs: number | null;
    combinedLatencyMs: number | null;
    worklet: boolean;
    activeVoices: number;
    activeVoicesByPart: ReturnType<MarttEngine["activeVoiceCounts"]>;
  };
  soundFont: {
    item: string | null;
    loadedFromCache: boolean | null;
    ensureMs: number | null;
    cacheBefore: ReturnType<Library["runtimeStats"]>;
    cacheAfter: ReturnType<Library["runtimeStats"]>;
  };
  midi: {
    webMidiAvailable: boolean;
    error: string | null;
    devices: number;
    connectedDevices: number;
  };
  physicalValidation: {
    executed: false;
    androidDeviceConnected: false;
    pending: string[];
  };
}

function userAgent(): string {
  return typeof navigator === "undefined" ? "" : navigator.userAgent;
}

function executionMode(nativeWebView: boolean): AndroidDiagnosticReport["execution"] {
  if (nativeWebView) return "native-webview";
  if (typeof window !== "undefined" && window.parent !== window) return "webview";
  return "web";
}

function androidVersion(ua: string): string | null {
  return ua.match(/Android\s+([\d.]+)/i)?.[1] ?? null;
}

function model(ua: string): string | null {
  const match = ua.match(/Android\s[^;]+;\s*(?:[a-z]{2}-[A-Z]{2};\s*)?([^;)]+?)(?:\s+Build[;/][^;)]+)?[;)]/i);
  return match?.[1]?.trim() || null;
}

function webViewVersion(ua: string): string | null {
  return ua.match(/(?:Version|Chrome)\/([\d.]+)/i)?.[1] ?? null;
}

export async function collectAndroidDiagnostics(input: {
  engine: MarttEngine;
  library: Library;
  midi: MidiInput;
  nativeWebView: boolean;
}): Promise<AndroidDiagnosticReport> {
  const ua = userAgent();
  const nav = typeof navigator === "undefined" ? null : (navigator as Navigator & { deviceMemory?: number });
  const ctx = input.engine.ctx as AudioContext & { outputLatency?: number };
  const baseLatencyMs = Number.isFinite(ctx.baseLatency) ? ctx.baseLatency * 1000 : null;
  const outputLatencyMs = Number.isFinite(ctx.outputLatency) ? ctx.outputLatency * 1000 : null;
  const combined = baseLatencyMs !== null || outputLatencyMs !== null
    ? (baseLatencyMs ?? 0) + (outputLatencyMs ?? 0)
    : null;
  const firstSf2 = input.library.items.find((item) => item.source === "sf2") ?? null;
  const before = input.library.runtimeStats();
  let ensureMs: number | null = null;
  let loadedFromCache: boolean | null = null;
  if (firstSf2) {
    loadedFromCache = input.library.getSync(firstSf2.id) !== null;
    const started = performance.now();
    await input.library.ensure(firstSf2.id);
    ensureMs = Math.round((performance.now() - started) * 100) / 100;
  }
  const after = input.library.runtimeStats();
  return {
    capturedAt: new Date().toISOString(),
    execution: executionMode(input.nativeWebView),
    device: {
      model: /Android/i.test(ua) ? model(ua) : null,
      androidVersion: androidVersion(ua),
      webViewVersion: /Android/i.test(ua) ? webViewVersion(ua) : null,
      userAgent: ua,
      hardwareConcurrency: nav?.hardwareConcurrency ?? null,
      deviceMemoryGb: nav?.deviceMemory ?? null,
    },
    audio: {
      contextState: ctx.state,
      sampleRate: ctx.sampleRate,
      baseLatencyMs: baseLatencyMs === null ? null : Math.round(baseLatencyMs * 100) / 100,
      outputLatencyMs: outputLatencyMs === null ? null : Math.round(outputLatencyMs * 100) / 100,
      combinedLatencyMs: combined === null ? null : Math.round(combined * 100) / 100,
      worklet: input.engine.hasWorklet,
      activeVoices: input.engine.activeVoiceCount(),
      activeVoicesByPart: input.engine.activeVoiceCounts(),
    },
    soundFont: {
      item: firstSf2?.name ?? null,
      loadedFromCache,
      ensureMs,
      cacheBefore: before,
      cacheAfter: after,
    },
    midi: {
      webMidiAvailable: input.midi.available,
      error: input.midi.error,
      devices: input.midi.deviceList.length,
      connectedDevices: input.midi.deviceList.filter((device) => device.connected).length,
    },
    physicalValidation: {
      executed: false,
      androidDeviceConnected: false,
      pending: [
        "RAM física durante reprodução prolongada",
        "CPU em acordes, pads e trocas rápidas",
        "MIDI externo Note On/Off, velocity, sustain e Program Change",
        "latência física entre controlador e saída de áudio",
        "estabilidade em aparelhos Android com pouca memória",
      ],
    },
  };
}
