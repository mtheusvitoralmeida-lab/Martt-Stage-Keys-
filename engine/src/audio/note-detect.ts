/**
 * AUDIO NOTE DETECTION — detecção de nota por microfone/entrada de áudio.
 * Isto é ÁUDIO, não MIDI: a nota é estimada por autocorrelação normalizada
 * (algoritmo de McLeod/MPM simplificado) sobre o sinal captado pelo microfone.
 */

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export interface PitchResult {
  /** frequência estimada em Hz (0 quando não há sinal confiável) */
  freq: number;
  /** confiança 0..1 */
  confidence: number;
  /** nível RMS do sinal */
  level: number;
}

export interface NoteResult {
  midi: number;
  name: string;
  octave: number;
  /** desvio em cents em relação à nota temperada */
  cents: number;
  freq: number;
  confidence: number;
}

/** Estima a frequência fundamental por autocorrelação normalizada. */
export function detectPitch(
  data: Float32Array,
  sampleRate: number,
  minFreq = 55,
  maxFreq = 1500,
): PitchResult {
  const n = data.length;
  let rms = 0;
  for (let i = 0; i < n; i++) rms += data[i] * data[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.004) return { freq: 0, confidence: 0, level: rms };

  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(n - 1, Math.floor(sampleRate / minFreq));
  if (maxLag <= minLag) return { freq: 0, confidence: 0, level: rms };

  // remove componente DC
  let mean = 0;
  for (let i = 0; i < n; i++) mean += data[i];
  mean /= n;

  const nsdf = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let ac = 0;
    let m = 0;
    const limit = n - lag;
    for (let i = 0; i < limit; i++) {
      const a = data[i] - mean;
      const b = data[i + lag] - mean;
      ac += a * b;
      m += a * a + b * b;
    }
    nsdf[lag] = m > 1e-9 ? (2 * ac) / m : 0;
  }

  // MPM: o primeiro pico forte é o período fundamental — escolher o pico mais
  // alto da curva produz erro de oitava (2T também correlaciona bem).
  let maxVal = 0;
  for (let i = minLag; i <= maxLag; i++) if (nsdf[i] > maxVal) maxVal = nsdf[i];
  if (maxVal < 0.1) return { freq: 0, confidence: 0, level: rms };
  const threshold = maxVal * 0.9;

  let bestLag = -1;
  let bestVal = 0;
  for (let i = minLag + 1; i < maxLag; i++) {
    if (nsdf[i] >= threshold && nsdf[i] >= nsdf[i - 1] && nsdf[i] >= nsdf[i + 1]) {
      bestLag = i;
      bestVal = nsdf[i];
      break;
    }
  }

  if (bestLag < 0) return { freq: 0, confidence: 0, level: rms };

  // interpolação parabólica para precisão sub-amostra
  const y0 = nsdf[bestLag - 1] ?? nsdf[bestLag];
  const y1 = nsdf[bestLag];
  const y2 = nsdf[bestLag + 1] ?? nsdf[bestLag];
  const denom = 2 * (2 * y1 - y0 - y2);
  const shift = denom !== 0 ? (y2 - y0) / denom : 0;
  const lagEst = bestLag + Math.max(-1, Math.min(1, shift));
  const freq = sampleRate / lagEst;
  if (!isFinite(freq) || freq < minFreq * 0.9 || freq > maxFreq * 1.1) {
    return { freq: 0, confidence: 0, level: rms };
  }
  return { freq, confidence: Math.max(0, Math.min(1, bestVal)), level: rms };
}

/** Converte frequência em nota + oitava + desvio em cents. */
export function freqToNote(freq: number, a4 = 440): NoteResult | null {
  if (freq <= 0) return null;
  const midiFloat = 69 + 12 * Math.log2(freq / a4);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return { midi, name, octave, cents, freq, confidence: 1 };
}

export interface NoteDetectorState {
  running: boolean;
  error: string | null;
  note: NoteResult | null;
  level: number;
}

export type NoteDetectorCallback = (state: NoteDetectorState) => void;

/**
 * Detector em tempo real: captura do microfone, analisa janelas e publica a
 * nota detectada. Nada é simulado: se o microfone não estiver disponível, o
 * estado reporta o erro real.
 */
export class NoteDetector {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private raf: number | null = null;
  private buf: Float32Array<ArrayBuffer> | null = null;
  private lastEmit = 0;
  private holdUntil = 0;
  private lastNote: NoteResult | null = null;
  private running = false;

  constructor(private readonly onUpdate: NoteDetectorCallback) {}

  get isRunning(): boolean {
    return this.running;
  }

  async start(deviceId?: string): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.onUpdate({
        running: false,
        error: "Microfone indisponível nesta plataforma",
        note: null,
        level: 0,
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
      this.stream = stream;
      const Ctor: typeof AudioContext =
        (window as unknown as { AudioContext: typeof AudioContext }).AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor({ latencyHint: "interactive" });
      this.ctx = ctx;
      await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0;
      src.connect(analyser);
      this.analyser = analyser;
      this.buf = new Float32Array(analyser.fftSize);
      this.running = true;
      this.loop();
    } catch (err) {
      const message =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Permissão de microfone negada"
          : "Não foi possível abrir a entrada de áudio";
      this.running = false;
      this.onUpdate({ running: false, error: message, note: null, level: 0 });
    }
  }

  private loop = (): void => {
    if (!this.running || !this.analyser || !this.buf || !this.ctx) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    const res = detectPitch(this.buf, this.ctx.sampleRate);
    const now = performance.now();
    if (res.freq > 0 && res.confidence > 0.55) {
      const note = freqToNote(res.freq);
      if (note) {
        note.confidence = res.confidence;
        this.lastNote = note;
        this.holdUntil = now + 900;
      }
    }
    if (now - this.lastEmit > 60) {
      this.lastEmit = now;
      const note = now < this.holdUntil ? this.lastNote : null;
      this.onUpdate({
        running: true,
        error: null,
        note,
        level: res.level,
      });
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  stop(): void {
    this.running = false;
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close();
    this.ctx = null;
    this.analyser = null;
    this.onUpdate({ running: false, error: null, note: null, level: 0 });
  }
}

/** Lista entradas de áudio disponíveis (para escolher a interface). */
export async function listAudioInputs(): Promise<{ id: string; label: string }[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === "audioinput")
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Entrada ${i + 1}` }));
  } catch {
    return [];
  }
}
