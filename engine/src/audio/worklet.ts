/**
 * AudioWorklet do MARTT: medidor real de pico/RMS + limiter de segurança no
 * barramento master. O código do processador é embutido (Blob URL) para o app
 * funcionar como um único arquivo. Se o AudioWorklet não estiver disponível,
 * o motor cai para medição por AnalyserNode e limitação por DynamicsCompressor.
 */

export const METER_PROCESSOR_NAME = "martt-meter";

export const METER_WORKLET_SOURCE = `
class MarttMeterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.peak = [0, 0];
    this.rms = [0, 0];
    this.acc = [0, 0];
    this.count = 0;
    this.gr = 1;
    this.limit = 0.97;
    this.frames = 0;
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.limit === 'number') this.limit = e.data.limit;
      if (e.data && e.data.type === 'reset') { this.peak = [0,0]; this.gr = 1; }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const frames = output[0].length;

    if (!input || input.length === 0) {
      for (let c = 0; c < output.length; c++) output[c].fill(0);
      this.frames += frames;
      if (this.frames >= 4096) {
        this.frames = 0;
        this.port.postMessage({ peak: [0, 0], rms: [0, 0], gr: 1, silent: true });
      }
      return true;
    }

    const l = input[0];
    const r = input.length > 1 ? input[1] : input[0];
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : output[0];

    for (let i = 0; i < frames; i++) {
      const a = l[i];
      const b = r[i];
      const m = Math.max(Math.abs(a), Math.abs(b));
      const target = m > this.limit ? this.limit / m : 1;
      // ataque instantâneo, liberação suave (~120 ms)
      this.gr = target < this.gr ? target : this.gr + (1 - this.gr) * 0.0004;
      const al = a * this.gr;
      const bl = b * this.gr;
      outL[i] = al;
      if (outR !== outL) outR[i] = bl;
      const pa = Math.abs(al);
      const pb = Math.abs(bl);
      if (pa > this.peak[0]) this.peak[0] = pa;
      if (pb > this.peak[1]) this.peak[1] = pb;
      this.acc[0] += al * al;
      this.acc[1] += bl * bl;
    }

    this.count += frames;
    this.frames += frames;
    if (this.frames >= 4096) {
      const n = Math.max(1, this.count);
      this.port.postMessage({
        peak: [this.peak[0], this.peak[1]],
        rms: [Math.sqrt(this.acc[0] / n), Math.sqrt(this.acc[1] / n)],
        gr: this.gr,
      });
      this.peak = [0, 0];
      this.acc = [0, 0];
      this.count = 0;
      this.frames = 0;
    }
    return true;
  }
}
registerProcessor('${METER_PROCESSOR_NAME}', MarttMeterProcessor);
`;

export interface MeterFrame {
  peak: [number, number];
  rms: [number, number];
  gr: number;
}

let moduleUrl: string | null = null;
let lastError: string | null = null;

/** Última falha ao registrar o worklet (diagnóstico). */
export function meterWorkletError(): string | null {
  return lastError;
}

/** Registra o worklet no contexto. Retorna false quando indisponível. */
export async function loadMeterWorklet(ctx: AudioContext): Promise<boolean> {
  if (!ctx.audioWorklet) {
    lastError = "audioWorklet indisponível";
    return false;
  }
  try {
    if (!moduleUrl) {
      const blob = new Blob([METER_WORKLET_SOURCE], { type: "application/javascript" });
      moduleUrl = URL.createObjectURL(blob);
    }
    await ctx.audioWorklet.addModule(moduleUrl);
    lastError = null;
    return true;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    return false;
  }
}
