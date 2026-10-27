/**
 * TIMBRES DO STATION PADS (Musical Pads).
 *
 * Cada timbre é sintetizado pelo próprio app (sem samples de terceiros) e
 * entregue no mesmo formato `InstrumentDef` usado pelo motor do Martt Stage
 * Keys: zonas com buffers PCM estéreo, nota-raiz e laço contínuo. Assim os 12
 * blocos cromáticos tocam com o mesmo mecanismo de vozes dos SF2.
 *
 * Os osciladores usam PolyBLEP (baixo aliasing, custo O(1) por amostra), o que
 * mantém a renderização leve. O carregamento é assíncrono e cede a vez ao
 * navegador entre as notas-raiz, sem travar a interface.
 */

import { biquad, makeLoopable } from "../dsp/core";
import type { InstrumentDef, PcmBuffer, SampleZone, SoundCategory } from "../types";

export const STATION_TIMBRE_SR = 32000;

export type StationTimbreCategory = "ATMOSFERICOS" | "SYNTHS" | "SUSTENTADOS";

export const STATION_CATEGORY_LABELS: Record<StationTimbreCategory, string> = {
  ATMOSFERICOS: "Pads atmosféricos",
  SYNTHS: "Synthesizers",
  SUSTENTADOS: "Instrumentos sustentados",
};

type Wave = "saw" | "square" | "pulse" | "tri" | "sine";

interface OscLayer {
  wave: Wave;
  /** múltiplo da fundamental (1 = nota, 0.5 = sub, 2 = oitava acima) */
  ratio: number;
  /** desafinações em cents (uma voz por valor) */
  detune: number[];
  amp: number;
  /** largura de pulso (pulse) */
  pw?: number;
  /** vibrato em cents */
  vib?: number;
  vibRate?: number;
}

interface TimbreRecipe {
  layers: OscLayer[];
  /** passa-baixa: base + mul × frequência (Hz) */
  lpBase: number;
  lpMul: number;
  lpQ: number;
  hp: number;
  /** picos de formante (coro) */
  formants?: Array<[number, number, number]>;
  /** ar/respiração: ruído filtrado */
  air?: number;
  airBand?: number;
  /** FM sustentada */
  fm?: { ratio: number; index: number; amp: number };
  /** tremolo lento (amplitude) */
  trem?: { rate: number; depth: number };
  /** abertura reversa antes do laço (segundos) */
  swell?: number;
  /** difusão de reverb renderizada no próprio timbre (0..1) */
  wash?: number;
  gainDb: number;
}

export interface StationTimbreSpec {
  id: string;
  name: string;
  category: StationTimbreCategory;
  soundCategory: SoundCategory;
  description: string;
  recipe: TimbreRecipe;
}

const ROOTS = [24, 36, 48, 60, 72, 84];

export const STATION_TIMBRES: StationTimbreSpec[] = [
  {
    id: "station.ambient-pad",
    name: "Ambient Pad",
    category: "ATMOSFERICOS",
    soundCategory: "PAD",
    description: "Camadas suaves com ar e movimento lento",
    recipe: {
      layers: [
        { wave: "tri", ratio: 1, detune: [-7, 0, 7], amp: 0.55, vib: 4, vibRate: 0.31 },
        { wave: "sine", ratio: 2, detune: [-4, 5], amp: 0.22 },
        { wave: "saw", ratio: 1, detune: [-11, 12], amp: 0.12 },
      ],
      lpBase: 1500, lpMul: 1.6, lpQ: 0.6, hp: 60,
      air: 0.035, airBand: 3200,
      trem: { rate: 0.17, depth: 0.12 },
      gainDb: -8,
    },
  },
  {
    id: "station.soft-pad",
    name: "Soft Pad",
    category: "ATMOSFERICOS",
    soundCategory: "PAD",
    description: "Pad macio e discreto para fundo de ministração",
    recipe: {
      layers: [
        { wave: "tri", ratio: 1, detune: [-5, 0, 6], amp: 0.6, vib: 3, vibRate: 0.27 },
        { wave: "sine", ratio: 0.5, detune: [0], amp: 0.18 },
      ],
      lpBase: 900, lpMul: 1.1, lpQ: 0.5, hp: 45,
      gainDb: -7,
    },
  },
  {
    id: "station.warm-pad",
    name: "Warm Pad",
    category: "ATMOSFERICOS",
    soundCategory: "PAD",
    description: "Dente-de-serra aquecido com sub-oscilador",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-14, -6, 0, 7, 15], amp: 0.34, vib: 3, vibRate: 0.22 },
        { wave: "sine", ratio: 0.5, detune: [0], amp: 0.22 },
      ],
      lpBase: 1100, lpMul: 1.4, lpQ: 0.7, hp: 55,
      gainDb: -9,
    },
  },
  {
    id: "station.dark-pad",
    name: "Dark Pad",
    category: "ATMOSFERICOS",
    soundCategory: "PAD",
    description: "Pad escuro e profundo para tensões e momentos densos",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-10, 0, 9], amp: 0.32 },
        { wave: "square", ratio: 0.5, detune: [-3, 4], amp: 0.2 },
      ],
      lpBase: 420, lpMul: 0.9, lpQ: 0.9, hp: 40,
      trem: { rate: 0.11, depth: 0.08 },
      gainDb: -8,
    },
  },
  {
    id: "station.shimmer-pad",
    name: "Shimmer Pad",
    category: "ATMOSFERICOS",
    soundCategory: "PAD",
    description: "Brilho em oitavas superiores com cintilação",
    recipe: {
      layers: [
        { wave: "tri", ratio: 1, detune: [-6, 6], amp: 0.42 },
        { wave: "sine", ratio: 2, detune: [-3, 4], amp: 0.3, vib: 6, vibRate: 0.43 },
        { wave: "sine", ratio: 4, detune: [-2, 3], amp: 0.16, vib: 8, vibRate: 0.61 },
      ],
      lpBase: 5200, lpMul: 1.2, lpQ: 0.5, hp: 90,
      trem: { rate: 3.2, depth: 0.1 },
      wash: 0.35,
      gainDb: -9,
    },
  },
  {
    id: "station.analog-pad",
    name: "Analog Pad",
    category: "ATMOSFERICOS",
    soundCategory: "PAD",
    description: "Pulsos analógicos largos com chorus natural",
    recipe: {
      layers: [
        { wave: "pulse", ratio: 1, detune: [-12, 0, 11], amp: 0.3, pw: 0.38, vib: 5, vibRate: 0.35 },
        { wave: "saw", ratio: 1, detune: [-4, 5], amp: 0.18 },
      ],
      lpBase: 1300, lpMul: 1.8, lpQ: 1.0, hp: 60,
      gainDb: -9,
    },
  },
  {
    id: "station.reverse-pad",
    name: "Reverse Pad",
    category: "ATMOSFERICOS",
    soundCategory: "PAD",
    description: "Entrada reversa que cresce e se abre",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-9, 0, 10], amp: 0.3 },
        { wave: "tri", ratio: 2, detune: [-5, 5], amp: 0.2 },
      ],
      lpBase: 1700, lpMul: 1.6, lpQ: 0.7, hp: 70,
      swell: 1.6,
      gainDb: -9,
    },
  },
  {
    id: "station.reverb-pad",
    name: "Reverb Pad",
    category: "ATMOSFERICOS",
    soundCategory: "PAD",
    description: "Pad difuso com reverberação renderizada no timbre",
    recipe: {
      layers: [
        { wave: "tri", ratio: 1, detune: [-6, 0, 6], amp: 0.5, vib: 3, vibRate: 0.2 },
        { wave: "sine", ratio: 2, detune: [0], amp: 0.18 },
      ],
      lpBase: 2400, lpMul: 1.2, lpQ: 0.5, hp: 70,
      wash: 0.6,
      gainDb: -8,
    },
  },
  {
    id: "station.synth-pad",
    name: "Synth Pad",
    category: "SYNTHS",
    soundCategory: "SYNTH",
    description: "Pad sintetizado largo com oitava superior",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-16, -7, 0, 8, 17], amp: 0.3 },
        { wave: "saw", ratio: 2, detune: [-6, 6], amp: 0.12 },
      ],
      lpBase: 2200, lpMul: 2.2, lpQ: 1.1, hp: 70,
      gainDb: -10,
    },
  },
  {
    id: "station.analog-synth",
    name: "Analog Synth",
    category: "SYNTHS",
    soundCategory: "SYNTH",
    description: "Saw + square com filtro analógico",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-5, 5], amp: 0.42 },
        { wave: "square", ratio: 1, detune: [-2], amp: 0.26 },
        { wave: "sine", ratio: 0.5, detune: [0], amp: 0.2 },
      ],
      lpBase: 1800, lpMul: 2.6, lpQ: 1.4, hp: 50,
      gainDb: -9,
    },
  },
  {
    id: "station.poly-synth",
    name: "Poly Synth",
    category: "SYNTHS",
    soundCategory: "SYNTH",
    description: "Polifônico brilhante para acordes cheios",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-18, -9, 0, 9, 18], amp: 0.3 },
        { wave: "pulse", ratio: 1, detune: [-4, 4], amp: 0.14, pw: 0.3 },
      ],
      lpBase: 3600, lpMul: 2.4, lpQ: 1.0, hp: 80,
      gainDb: -10,
    },
  },
  {
    id: "station.soft-synth",
    name: "Soft Synth",
    category: "SYNTHS",
    soundCategory: "SYNTH",
    description: "Sintetizador aveludado com triângulo e seno",
    recipe: {
      layers: [
        { wave: "tri", ratio: 1, detune: [-4, 4], amp: 0.6 },
        { wave: "sine", ratio: 2, detune: [0], amp: 0.16 },
        { wave: "saw", ratio: 1, detune: [0], amp: 0.08 },
      ],
      lpBase: 1600, lpMul: 1.4, lpQ: 0.6, hp: 50,
      gainDb: -7,
    },
  },
  {
    id: "station.digital-synth",
    name: "Digital Synth",
    category: "SYNTHS",
    soundCategory: "SYNTH",
    description: "FM digital sustentada, timbre de vidro",
    recipe: {
      layers: [{ wave: "sine", ratio: 1, detune: [-3, 3], amp: 0.35 }],
      fm: { ratio: 2, index: 1.6, amp: 0.45 },
      lpBase: 6000, lpMul: 1.5, lpQ: 0.5, hp: 80,
      gainDb: -8,
    },
  },
  {
    id: "station.strings-pad",
    name: "Strings Pad",
    category: "SUSTENTADOS",
    soundCategory: "STRINGS",
    description: "Naipe de cordas sustentado com vibrato",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-13, -6, 0, 6, 13], amp: 0.3, vib: 9, vibRate: 5.1 },
      ],
      lpBase: 2800, lpMul: 1.8, lpQ: 0.7, hp: 130,
      gainDb: -9,
    },
  },
  {
    id: "station.choir-pad",
    name: "Choir Pad",
    category: "SUSTENTADOS",
    soundCategory: "PAD",
    description: "Vozes 'Ah' com formantes reais",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-9, -3, 4, 10], amp: 0.3, vib: 7, vibRate: 4.6 },
        { wave: "pulse", ratio: 1, detune: [0], amp: 0.12, pw: 0.45 },
      ],
      lpBase: 3200, lpMul: 1, lpQ: 0.5, hp: 120,
      formants: [[730, 4, 9], [1150, 5, 6], [2650, 6, 4]],
      air: 0.025, airBand: 2600,
      gainDb: -8,
    },
  },
  {
    id: "station.warm-strings",
    name: "Warm Strings",
    category: "SUSTENTADOS",
    soundCategory: "STRINGS",
    description: "Cordas escuras e aveludadas",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-10, -4, 3, 10], amp: 0.3, vib: 7, vibRate: 4.8 },
        { wave: "sine", ratio: 0.5, detune: [0], amp: 0.12 },
      ],
      lpBase: 1400, lpMul: 1.2, lpQ: 0.6, hp: 90,
      gainDb: -8,
    },
  },
  {
    id: "station.synth-strings",
    name: "Synth Strings",
    category: "SUSTENTADOS",
    soundCategory: "STRINGS",
    description: "Cordas de sintetizador clássico com ensemble",
    recipe: {
      layers: [
        { wave: "saw", ratio: 1, detune: [-20, -10, 0, 10, 20], amp: 0.28, vib: 5, vibRate: 0.9 },
        { wave: "pulse", ratio: 2, detune: [-6, 6], amp: 0.1, pw: 0.25 },
      ],
      lpBase: 2600, lpMul: 2, lpQ: 1.2, hp: 110,
      gainDb: -10,
    },
  },
];

export function stationTimbreById(id: string): StationTimbreSpec | undefined {
  return STATION_TIMBRES.find((t) => t.id === id);
}

/* ---------------------------------------------------------------- síntese */

function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

function renderOscillators(out: Float32Array, sr: number, freq: number, recipe: TimbreRecipe, channel: number, seed: number): void {
  const rnd = lcg(seed);
  const n = out.length;
  for (const layer of recipe.layers) {
    const voices = layer.detune.length;
    const voiceAmp = layer.amp / Math.sqrt(Math.max(1, voices));
    for (let v = 0; v < voices; v++) {
      // canais com espalhamento espelhado: largura estéreo sem perder a afinação
      const spread = channel === 0 ? layer.detune[v] : -layer.detune[voices - 1 - v];
      const f0 = freq * layer.ratio * Math.pow(2, spread / 1200);
      if (f0 >= sr * 0.45) continue;
      let phase = (rnd() + 1) / 2;
      const vibDepth = (layer.vib ?? 0) / 1200;
      const vibRate = layer.vibRate ?? 0.3;
      const vibPhase = (rnd() + 1) * Math.PI;
      const pw = layer.pw ?? 0.5;
      let triState = 0;
      for (let i = 0; i < n; i++) {
        const f = vibDepth > 0 ? f0 * (1 + vibDepth * Math.sin((2 * Math.PI * vibRate * i) / sr + vibPhase) * 0.693) : f0;
        const dt = f / sr;
        let s: number;
        switch (layer.wave) {
          case "saw":
            s = 2 * phase - 1 - polyBlep(phase, dt);
            break;
          case "square":
          case "pulse": {
            const width = layer.wave === "square" ? 0.5 : pw;
            s = (phase < width ? 1 : -1) + polyBlep(phase, dt) - polyBlep((phase + 1 - width) % 1, dt);
            break;
          }
          case "tri": {
            // triângulo integrado a partir do quadrado limitado em banda
            const sq = (phase < 0.5 ? 1 : -1) + polyBlep(phase, dt) - polyBlep((phase + 0.5) % 1, dt);
            triState = dt * sq * 4 + (1 - dt * 0.5) * triState;
            s = triState;
            break;
          }
          default:
            s = Math.sin(2 * Math.PI * phase);
        }
        out[i] += s * voiceAmp;
        phase += dt;
        if (phase >= 1) phase -= 1;
      }
    }
  }
  if (recipe.fm) {
    const { ratio, index, amp } = recipe.fm;
    const wc = (2 * Math.PI * freq) / sr;
    const wm = (2 * Math.PI * freq * ratio * (channel === 0 ? 1.0007 : 0.9993)) / sr;
    for (let i = 0; i < n; i++) {
      const idx = index * (0.85 + 0.15 * Math.sin((2 * Math.PI * 0.21 * i) / sr));
      out[i] += amp * Math.sin(wc * i + idx * Math.sin(wm * i));
    }
  }
}

/** Difusão do tipo Schroeder (4 combs + 2 all-pass), usada no Reverb Pad e Shimmer. */
function applyWash(buf: Float32Array, sr: number, mix: number, channel: number): void {
  const scale = sr / 44100;
  const combDelays = [1557, 1617, 1491, 1422].map((d) => Math.round((d + channel * 23) * scale));
  const apDelays = [225, 556].map((d) => Math.round((d + channel * 7) * scale));
  const wet = new Float32Array(buf.length);
  for (const d of combDelays) {
    const line = new Float32Array(d);
    let idx = 0;
    let filt = 0;
    for (let i = 0; i < buf.length; i++) {
      const y = line[idx];
      filt = y * 0.72 + filt * 0.28;
      line[idx] = buf[i] + filt * 0.84;
      wet[i] += y * 0.25;
      idx = idx + 1 === d ? 0 : idx + 1;
    }
  }
  for (const d of apDelays) {
    const line = new Float32Array(d);
    let idx = 0;
    for (let i = 0; i < wet.length; i++) {
      const bufOut = line[idx];
      const x = wet[i];
      line[idx] = x + bufOut * 0.5;
      wet[i] = bufOut - x * 0.5;
      idx = idx + 1 === d ? 0 : idx + 1;
    }
  }
  for (let i = 0; i < buf.length; i++) buf[i] = buf[i] * (1 - mix * 0.6) + wet[i] * mix * 1.4;
}

function renderChannel(sr: number, freq: number, recipe: TimbreRecipe, channel: number, layout: { total: number; loopStart: number; loopLen: number; xf: number }): Float32Array {
  const out = new Float32Array(layout.total);
  renderOscillators(out, sr, freq, recipe, channel, 9001 + channel * 77 + Math.round(freq));
  if (recipe.air) {
    const noise = new Float32Array(layout.total);
    const rnd = lcg(4242 + channel * 13);
    for (let i = 0; i < noise.length; i++) noise[i] = rnd() * recipe.air;
    biquad(noise, sr, "bandpass", recipe.airBand ?? 3000, 0.8);
    for (let i = 0; i < out.length; i++) out[i] += noise[i];
  }
  const lp = Math.max(220, Math.min(sr * 0.45, recipe.lpBase + recipe.lpMul * freq));
  for (const [f, q, g] of recipe.formants ?? []) biquad(out, sr, "peaking", f, q, g);
  biquad(out, sr, "lowpass", lp, recipe.lpQ);
  biquad(out, sr, "highpass", Math.max(25, Math.min(recipe.hp, freq * 0.6)), 0.7);
  if (recipe.trem) {
    const { rate, depth } = recipe.trem;
    for (let i = 0; i < out.length; i++) out[i] *= 1 - depth * (0.5 + 0.5 * Math.sin((2 * Math.PI * rate * i) / sr + channel * 1.3));
  }
  if (recipe.wash) applyWash(out, sr, recipe.wash, channel);
  if (recipe.swell) {
    // entrada "reversa": cresce em curva exponencial e abre o brilho
    const swellN = Math.round(recipe.swell * sr);
    const dark = out.slice(0, swellN);
    biquad(dark, sr, "lowpass", Math.max(200, lp * 0.18), 0.6);
    for (let i = 0; i < swellN && i < out.length; i++) {
      const c = i / swellN;
      out[i] = (dark[i] * (1 - c) + out[i] * c) * Math.pow(c, 2.4);
    }
  }
  // remoção de DC e fade-in curtíssimo (o ataque musical vem do envelope da voz)
  let mean = 0;
  for (let i = 0; i < out.length; i++) mean += out[i];
  mean /= out.length || 1;
  const fade = Math.round(sr * 0.004);
  for (let i = 0; i < out.length; i++) {
    out[i] -= mean;
    if (i < fade) out[i] *= i / fade;
  }
  makeLoopable(out, layout.loopStart, layout.loopLen, layout.xf);
  return out;
}

function toPcm(channels: Float32Array[], sr: number): PcmBuffer {
  let peak = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]));
  const g = peak > 1e-6 ? 0.86 / peak : 1;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] = Math.max(-0.97, Math.min(0.97, ch[i] * g));
  return { sampleRate: sr, length: channels[0].length, channels };
}

/**
 * Renderiza um timbre do Station Pads. Assíncrono: devolve o controle à UI
 * entre as notas-raiz para que a tela continue respondendo ao toque.
 */
export async function renderStationTimbre(spec: StationTimbreSpec, sr = STATION_TIMBRE_SR, onProgress?: (done: number, total: number) => void): Promise<InstrumentDef> {
  const zones: SampleZone[] = [];
  const r = spec.recipe;
  const intro = Math.max(0.25, r.swell ?? 0, r.wash ? 1.1 : 0);
  const loopLen = 2.6;
  const xfSec = 0.45;
  const layout = {
    loopStart: Math.round(intro * sr),
    loopLen: Math.round(loopLen * sr),
    xf: Math.round(xfSec * sr),
    total: Math.round((intro + loopLen + xfSec + 0.05) * sr),
  };
  let prev = -1;
  for (let i = 0; i < ROOTS.length; i++) {
    const root = ROOTS[i];
    const freq = 440 * Math.pow(2, (root - 69) / 12);
    const left = renderChannel(sr, freq, r, 0, layout);
    const right = renderChannel(sr, freq, r, 1, layout);
    const keyLow = prev < 0 ? 0 : Math.round((prev + root) / 2) + 1;
    const keyHigh = i + 1 < ROOTS.length ? Math.round((root + ROOTS[i + 1]) / 2) : 127;
    prev = root;
    zones.push({
      keyLow,
      keyHigh,
      velLow: 0,
      velHigh: 127,
      rootKey: root,
      tuneCents: 0,
      gainDb: r.gainDb,
      pan: 0,
      loop: true,
      loopStart: layout.loopStart,
      loopEnd: layout.loopStart + layout.loopLen,
      attack: 0.6,
      hold: 0,
      decay: 0,
      sustain: 1,
      release: 2.5,
      filterFc: 20000,
      filterQ: 0.7,
      buffer: toPcm([left, right], sr),
      sampleName: `${spec.name} ${root}`,
    });
    onProgress?.(i + 1, ROOTS.length);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return { id: spec.id, name: spec.name, category: spec.soundCategory, source: "factory", zones };
}
