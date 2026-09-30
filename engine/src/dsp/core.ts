/**
 * Primitivas de DSP em JavaScript puro.
 * Nada aqui depende de Web Audio, o que permite renderizar e testar os timbres
 * de fábrica em Node (sem navegador) e depois converter para AudioBuffer.
 */

export interface RenderSpec {
  sampleRate: number;
  /** frequência fundamental em Hz */
  freq: number;
  /** duração total em segundos (ataque + corpo + cauda) */
  duration: number;
}

export function createChannel(n: number): Float32Array {
  return new Float32Array(n);
}

/** Soma de parciais harmônicas/inarmônicas com decaimento exponencial. */
export interface Partial {
  /** múltiplo da fundamental (pode ser inarmônico) */
  ratio: number;
  amp: number;
  /** constante de decaimento em segundos (tempo para -60 dB) */
  decay: number;
  /** atraso de ataque em segundos */
  attack?: number;
  phase?: number;
}

export function addPartials(
  out: Float32Array,
  sr: number,
  freq: number,
  partials: Partial[],
): void {
  const n = out.length;
  for (const p of partials) {
    const f = freq * p.ratio;
    if (f >= sr * 0.49 || f <= 0) continue;
    const w = (2 * Math.PI * f) / sr;
    const ph = p.phase ?? 0;
    const atk = Math.max(1, Math.round((p.attack ?? 0) * sr));
    const dec = Math.max(0.02, p.decay);
    for (let i = 0; i < n; i++) {
      const attackEnv = i < atk ? i / atk : 1;
      const decayEnv = i < atk ? 1 : Math.exp((-3.0 * (i - atk)) / (sr * dec));
      const env = attackEnv * decayEnv;
      // o corte só pode acontecer depois do ataque: no início env é 0
      if (i >= atk && decayEnv < 1e-5) break;
      out[i] += p.amp * env * Math.sin(w * i + ph);
    }
  }
}

/** Onda dente-de-serra limitada em banda (soma harmônica até Nyquist). */
export function addSaw(
  out: Float32Array,
  sr: number,
  freq: number,
  amp: number,
  maxHarmonics = 64,
): void {
  const n = out.length;
  const nh = Math.min(maxHarmonics, Math.floor(sr * 0.45 / freq));
  for (let h = 1; h <= nh; h++) {
    const f = freq * h;
    if (f >= sr * 0.49) break;
    const w = (2 * Math.PI * f) / sr;
    const a = (amp * 2) / (Math.PI * h) * (h % 2 === 0 ? 1 : 1);
    for (let i = 0; i < n; i++) out[i] += a * Math.sin(w * i);
  }
}

/** Onda quadrada limitada em banda. */
export function addSquare(
  out: Float32Array,
  sr: number,
  freq: number,
  amp: number,
  maxHarmonics = 64,
): void {
  const n = out.length;
  const nh = Math.min(maxHarmonics, Math.floor(sr * 0.45 / freq));
  for (let h = 1; h <= nh; h += 2) {
    const f = freq * h;
    if (f >= sr * 0.49) break;
    const w = (2 * Math.PI * f) / sr;
    const a = (amp * 4) / (Math.PI * h);
    for (let i = 0; i < n; i++) out[i] += a * Math.sin(w * i);
  }
}

/** Síntese FM simples (portadora + moduladora com índice decrescente). */
export function addFm(
  out: Float32Array,
  sr: number,
  freq: number,
  opts: {
    ratio: number;
    index: number;
    indexDecay: number;
    amp: number;
    ampDecay: number;
    phase?: number;
  },
): void {
  const n = out.length;
  const fc = freq;
  const fm = freq * opts.ratio;
  const wc = (2 * Math.PI * fc) / sr;
  const wm = (2 * Math.PI * fm) / sr;
  const ph = opts.phase ?? 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const idx = opts.index * Math.exp(-3 * t / Math.max(0.01, opts.indexDecay));
    const env = opts.amp * Math.exp(-3 * t / Math.max(0.02, opts.ampDecay));
    if (env < 1e-5) break;
    out[i] += env * Math.sin(wc * i + idx * Math.sin(wm * i + ph));
  }
}

/** Ruído branco com envelope. */
export function addNoise(
  out: Float32Array,
  sr: number,
  amp: number,
  decay: number,
  seed = 12345,
  attack = 0,
): void {
  let s = seed >>> 0;
  const n = out.length;
  const atk = Math.max(1, Math.round(attack * sr));
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const r = (s / 4294967296) * 2 - 1;
    const t = i / sr;
    const decayEnv = Math.exp((-3 * t) / Math.max(0.005, decay));
    const env = (i < atk ? i / atk : 1) * decayEnv;
    if (i >= atk && decayEnv < 1e-5) break;
    out[i] += r * amp * env;
  }
}

/** Biquad (RBJ) aplicado no lugar. */
export function biquad(
  buf: Float32Array,
  sr: number,
  type: "lowpass" | "highpass" | "bandpass" | "peaking",
  freq: number,
  q = 0.707,
  gainDb = 0,
): void {
  const w0 = (2 * Math.PI * Math.min(freq, sr * 0.49)) / sr;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * q);
  const A = Math.pow(10, gainDb / 40);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;
  switch (type) {
    case "lowpass":
      b0 = (1 - cw) / 2;
      b1 = 1 - cw;
      b2 = (1 - cw) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      break;
    case "highpass":
      b0 = (1 + cw) / 2;
      b1 = -(1 + cw);
      b2 = (1 + cw) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      break;
    case "bandpass":
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      break;
    case "peaking":
      b0 = 1 + alpha * A;
      b1 = -2 * cw;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cw;
      a2 = 1 - alpha / A;
      break;
  }
  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    buf[i] = y0;
  }
}

/** Filtro de um polo (suavização / damping). */
export function onePole(buf: Float32Array, sr: number, cutoff: number): void {
  const a = Math.exp((-2 * Math.PI * cutoff) / sr);
  let y = 0;
  for (let i = 0; i < buf.length; i++) {
    y = buf[i] * (1 - a) + y * a;
    buf[i] = y;
  }
}

/** Envelope ADSR aplicado sobre o buffer (nível 0..1). */
export function applyAdsr(
  buf: Float32Array,
  sr: number,
  a: number,
  d: number,
  s: number,
  r: number,
): void {
  const n = buf.length;
  const an = Math.max(1, Math.round(a * sr));
  const dn = Math.max(1, Math.round(d * sr));
  const rn = Math.max(1, Math.round(r * sr));
  const rStart = Math.max(0, n - rn);
  for (let i = 0; i < n; i++) {
    let env: number;
    if (i < an) env = i / an;
    else if (i < an + dn) env = 1 + (s - 1) * ((i - an) / dn);
    else if (i < rStart) env = s;
    else env = s * (1 - (i - rStart) / rn);
    buf[i] *= env;
  }
}

/** Normaliza para o pico indicado. */
export function normalize(buf: Float32Array, peak = 0.95): void {
  let m = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i]);
    if (v > m) m = v;
  }
  if (m < 1e-9) return;
  const g = peak / m;
  for (let i = 0; i < buf.length; i++) buf[i] *= g;
}

export function scale(buf: Float32Array, g: number): void {
  for (let i = 0; i < buf.length; i++) buf[i] *= g;
}

export function mixInto(dst: Float32Array, src: Float32Array, g: number): void {
  const n = Math.min(dst.length, src.length);
  for (let i = 0; i < n; i++) dst[i] += src[i] * g;
}

/** Amolece o ataque (rampa curta no início) para evitar cliques. */
export function softStart(buf: Float32Array, sr: number, ms = 3): void {
  const n = Math.max(1, Math.round((ms / 1000) * sr));
  for (let i = 0; i < n && i < buf.length; i++) buf[i] *= i / n;
}

export function softEnd(buf: Float32Array, sr: number, ms = 12): void {
  const n = Math.max(1, Math.round((ms / 1000) * sr));
  const start = Math.max(0, buf.length - n);
  for (let i = start; i < buf.length; i++) buf[i] *= (buf.length - i) / n;
}

/**
 * Torna o trecho [loopStart, loopStart+len) perfeitamente contínuo,
 * misturando a cauda no início do loop (crossfade) — evita clique ao repetir.
 */
export function makeLoopable(
  buf: Float32Array,
  loopStart: number,
  len: number,
  crossfade: number,
): void {
  const xf = Math.min(crossfade, Math.floor(len / 3));
  for (let i = 0; i < xf; i++) {
    const a = loopStart + i;
    const b = loopStart + len + i;
    if (b >= buf.length) break;
    const t = i / xf;
    buf[a] = buf[a] * t + buf[b] * (1 - t);
  }
}

/** Pequeno espalhamento estéreo (Haas + diferença de ganho). */
export function stereoize(
  mono: Float32Array,
  sr: number,
  width: number,
): [Float32Array, Float32Array] {
  const delay = Math.round(width * 0.012 * sr);
  const l = new Float32Array(mono.length);
  const r = new Float32Array(mono.length);
  const gl = 1 / (1 + width * 0.35);
  const gr = 1 + width * 0.35 > 0 ? 1 / (1 + width * 0.35) : 1;
  for (let i = 0; i < mono.length; i++) {
    l[i] = mono[i] * gl;
    const j = i - delay;
    r[i] = (j >= 0 ? mono[j] : 0) * gr;
  }
  return [l, r];
}

export function renderSeconds(sr: number, seconds: number): number {
  return Math.max(1, Math.round(sr * seconds));
}
