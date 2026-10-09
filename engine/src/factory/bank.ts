/**
 * Timbres de fábrica do MARTT KEYS.
 *
 * Todos os sons são SINTETIZADOS pelo próprio app (nada de sample de terceiros),
 * o que os torna legalmente distribuíveis. Cada timbre é renderizado em buffers
 * PCM nas notas-raiz e reproduzido pelo mesmo motor de vozes usado pelo SF2.
 */

import {
  addFm,
  addNoise,
  addPartials,
  addSaw,
  addSquare,
  applyAdsr,
  biquad,
  makeLoopable,
  mixInto,
  normalize,
  scale,
  softEnd,
  softStart,
  type Partial,
} from "../dsp/core";
import type { InstrumentDef, PartId, PcmBuffer, SampleZone, SoundCategory } from "../types";

/** taxa de amostragem usada na renderização dos timbres de fábrica */
export const FACTORY_SR = 32000;

export interface FactorySpec {
  id: string;
  name: string;
  category: SoundCategory;
  part: PartId;
  render: (sr: number, freq: number, velocity: number) => Float32Array;
  roots: number[];
  /** se verdadeiro, o buffer contém um trecho sustentado que deve ser repetido */
  loop?: { start: number; length: number; crossfade: number };
  /** envelope aplicado pela voz (segundos / nível) */
  env: { attack: number; hold: number; decay: number; sustain: number; release: number };
  duration: number;
  gainDb?: number;
  pan?: number;
}

/** ------------------------------------------------------------- utilidades */

function pcm(mono: Float32Array, sr: number): PcmBuffer {
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < mono.length; i++) {
    if (!Number.isFinite(mono[i])) mono[i] = 0;
    sum += mono[i];
    peak = Math.max(peak, Math.abs(mono[i]));
  }
  const dc = mono.length ? sum / mono.length : 0;
  const gain = peak > 0.00001 ? Math.min(1, 0.9 / peak) : 1;
  for (let i = 0; i < mono.length; i++) {
    mono[i] = Math.max(-0.96, Math.min(0.96, (mono[i] - dc) * gain));
  }
  return { sampleRate: sr, length: mono.length, channels: [mono] };
}

function pianoPartialSet(bright: number, inharm: number): Partial[] {
  const base: [number, number, number][] = [
    [1, 1.0, 2.6],
    [2, 0.62, 2.1],
    [3, 0.42, 1.6],
    [4, 0.28, 1.2],
    [5, 0.2, 0.95],
    [6, 0.14, 0.8],
    [7, 0.1, 0.65],
    [8, 0.075, 0.55],
    [9, 0.05, 0.45],
    [10, 0.04, 0.4],
    [12, 0.028, 0.32],
    [14, 0.02, 0.26],
    [16, 0.014, 0.2],
  ];
  return base.map(([h, amp, dec], i) => ({
    ratio: h * Math.sqrt(1 + inharm * h * h),
    amp: amp * (i === 0 ? 1 : Math.pow(bright, Math.min(3, i))),
    decay: dec * (1 - i * 0.02),
  }));
}

/** ----------------------------------------------------------- instrumentos */

function renderGrandPiano(sr: number, freq: number, velocity: number): Float32Array {
  const dur = freq < 200 ? 3.8 : freq < 600 ? 3.0 : 2.2;
  const n = Math.round(sr * dur);
  const out = new Float32Array(n);
  const bright = 0.55 + 0.45 * velocity;
  addPartials(out, sr, freq, pianoPartialSet(bright, 0.0004));
  // ataque de martelo + ressonância
  addNoise(out, sr, 0.05 + 0.09 * velocity, 0.035, 7331, 0.0006);
  addPartials(out, sr, freq * 1.002, [
    { ratio: 1, amp: 0.18, decay: 0.9 },
    { ratio: 2, amp: 0.07, decay: 0.5 },
  ]);
  biquad(out, sr, "lowpass", freq < 300 ? 5200 : 7800, 0.7);
  biquad(out, sr, "highpass", 45, 0.7);
  softStart(out, sr, 1.5);
  softEnd(out, sr, 60);
  normalize(out, 0.92);
  return out;
}

function renderSoftPiano(sr: number, freq: number, velocity: number): Float32Array {
  const dur = freq < 200 ? 3.6 : 2.6;
  const n = Math.round(sr * dur);
  const out = new Float32Array(n);
  addPartials(out, sr, freq, pianoPartialSet(0.28 + 0.25 * velocity, 0.0003));
  addNoise(out, sr, 0.02 + 0.03 * velocity, 0.02, 991, 0.002);
  biquad(out, sr, "lowpass", freq < 300 ? 2600 : 3600, 0.6);
  biquad(out, sr, "highpass", 40, 0.7);
  softStart(out, sr, 8);
  softEnd(out, sr, 80);
  normalize(out, 0.85);
  return out;
}

/** Piano principal para hinos: corpo grave cheio, ataque definido e agudo suave. */
function renderHymnPiano(sr: number, freq: number, velocity: number): Float32Array {
  const out = renderGrandPiano(sr, freq, velocity * 0.92);
  biquad(out, sr, "peaking", 165, 0.82, 2.2);
  biquad(out, sr, "peaking", 2800, 0.9, velocity > 0.72 ? 1.1 : -0.5);
  biquad(out, sr, "lowpass", freq < 300 ? 6400 : 7600, 0.75);
  normalize(out, 0.9);
  return out;
}

function renderRhodes(sr: number, freq: number, velocity: number, warm: boolean): Float32Array {
  const dur = freq < 300 ? 3.4 : 2.6;
  const n = Math.round(sr * dur);
  const out = new Float32Array(n);
  // corpo FM (tine)
  addFm(out, sr, freq, {
    ratio: warm ? 2 : 3,
    index: (warm ? 2.2 : 4.4) * (0.6 + 0.4 * velocity),
    indexDecay: warm ? 0.5 : 0.28,
    amp: 0.9,
    ampDecay: warm ? 2.8 : 2.2,
  });
  // fundamental do corpo
  addPartials(out, sr, freq, [
    { ratio: 1, amp: 0.55, decay: warm ? 3.0 : 2.4 },
    { ratio: 2, amp: 0.12, decay: 1.4 },
  ]);
  // ataque metálico do tine
  addFm(out, sr, freq * 6.02, {
    ratio: 1,
    index: 1.2,
    indexDecay: 0.05,
    amp: warm ? 0.08 : 0.2,
    ampDecay: warm ? 0.12 : 0.2,
  });
  addNoise(out, sr, warm ? 0.012 : 0.025, 0.02, 4242, 0.0005);
  biquad(out, sr, "lowpass", warm ? 3200 : 5600, 0.7);
  if (warm) biquad(out, sr, "peaking", 700, 1.1, 3);
  softStart(out, sr, 3);
  softEnd(out, sr, 60);
  normalize(out, 0.9);
  return out;
}

function renderStringEnsemble(sr: number, freq: number, velocity: number): Float32Array {
  const attack = 0.18;
  const body = 1.6;
  const xf = 0.25;
  const n = Math.round(sr * (attack + body + xf));
  const out = new Float32Array(n);
  const detunes = [0, 0.13, -0.17, 0.29, -0.33, 0.45];
  for (let i = 0; i < detunes.length; i++) {
    const f = freq * Math.pow(2, detunes[i] / 12);
    const tmp = new Float32Array(n);
    addSaw(tmp, sr, f, 0.32 / Math.sqrt(detunes.length), 42);
    // vibrato suave
    for (let j = 0; j < n; j++) {
      const t = j / sr;
      tmp[j] *= 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t + i);
    }
    mixInto(out, tmp, 1);
  }
  biquad(out, sr, "lowpass", 4200, 0.8);
  biquad(out, sr, "highpass", 120, 0.7);
  applyAdsr(out, sr, attack, 0.05, 1, 0.05);
  normalize(out, 0.8);
  const loopStart = Math.round(sr * attack);
  const loopLen = Math.round(sr * body);
  makeLoopable(out, loopStart, loopLen, Math.round(sr * xf));
  return out;
}

function renderWarmPad(sr: number, freq: number, velocity: number): Float32Array {
  const attack = 0.45;
  const body = 2.0;
  const xf = 0.3;
  const n = Math.round(sr * (attack + body + xf));
  const out = new Float32Array(n);
  const detunes = [-0.22, -0.11, 0, 0.12, 0.24, 0.36];
  for (let i = 0; i < detunes.length; i++) {
    const f = freq * Math.pow(2, detunes[i] / 12);
    const tmp = new Float32Array(n);
    addSaw(tmp, sr, f, 0.3 / Math.sqrt(detunes.length), 30);
    mixInto(out, tmp, 1);
  }
  const sub = new Float32Array(n);
  addPartials(sub, sr, freq / 2, [{ ratio: 1, amp: 0.22, decay: 30 }]);
  mixInto(out, sub, 1);
  biquad(out, sr, "lowpass", 2400, 0.7);
  biquad(out, sr, "highpass", 70, 0.7);
  applyAdsr(out, sr, attack, 0.1, 1, 0.15);
  normalize(out, 0.75);
  const loopStart = Math.round(sr * attack);
  const loopLen = Math.round(sr * body);
  makeLoopable(out, loopStart, loopLen, Math.round(sr * xf));
  return out;
}

function renderAnalogSynth(sr: number, freq: number, velocity: number): Float32Array {
  const attack = 0.02;
  const body = 1.2;
  const xf = 0.15;
  const n = Math.round(sr * (attack + body + xf));
  const out = new Float32Array(n);
  const saw = new Float32Array(n);
  addSaw(saw, sr, freq, 0.5, 48);
  addSquare(out, sr, freq * 0.999, 0.35, 40);
  mixInto(out, saw, 1);
  addPartials(out, sr, freq / 2, [{ ratio: 1, amp: 0.25, decay: 30 }]);
  biquad(out, sr, "lowpass", 900 + 5200 * velocity, 1.4);
  applyAdsr(out, sr, attack, 0.05, 1, 0.05);
  normalize(out, 0.8);
  const loopStart = Math.round(sr * attack);
  const loopLen = Math.round(sr * body);
  makeLoopable(out, loopStart, loopLen, Math.round(sr * xf));
  return out;
}

function renderSoftLead(sr: number, freq: number, velocity: number): Float32Array {
  const attack = 0.06;
  const body = 1.2;
  const xf = 0.15;
  const n = Math.round(sr * (attack + body + xf));
  const out = new Float32Array(n);
  addPartials(out, sr, freq, [
    { ratio: 1, amp: 0.8, decay: 30 },
    { ratio: 2, amp: 0.22, decay: 30 },
    { ratio: 3, amp: 0.08, decay: 30 },
  ]);
  const saw = new Float32Array(n);
  addSaw(saw, sr, freq * 1.004, 0.22, 26);
  mixInto(out, saw, 1);
  biquad(out, sr, "lowpass", 1400 + 3600 * velocity, 0.9);
  applyAdsr(out, sr, attack, 0.08, 1, 0.08);
  normalize(out, 0.78);
  const loopStart = Math.round(sr * attack);
  const loopLen = Math.round(sr * body);
  makeLoopable(out, loopStart, loopLen, Math.round(sr * xf));
  return out;
}

function renderGlideLead(sr: number, freq: number, velocity: number): Float32Array {
  const attack = 0.03;
  const body = 1.2;
  const xf = 0.15;
  const n = Math.round(sr * (attack + body + xf));
  const out = new Float32Array(n);
  addSaw(out, sr, freq, 0.55, 56);
  addSaw(out, sr, freq * 1.008, 0.35, 56);
  addPartials(out, sr, freq / 2, [{ ratio: 1, amp: 0.2, decay: 30 }]);
  biquad(out, sr, "lowpass", 1200 + 6000 * velocity, 1.6);
  applyAdsr(out, sr, attack, 0.05, 1, 0.05);
  normalize(out, 0.82);
  const loopStart = Math.round(sr * attack);
  const loopLen = Math.round(sr * body);
  makeLoopable(out, loopStart, loopLen, Math.round(sr * xf));
  return out;
}

function renderDigitalBell(sr: number, freq: number, velocity: number): Float32Array {
  const dur = freq < 500 ? 4.2 : 3.0;
  const n = Math.round(sr * dur);
  const out = new Float32Array(n);
  // FM inarmônico (campainha digital)
  addFm(out, sr, freq, {
    ratio: 3.53,
    index: 5.5 * (0.55 + 0.45 * velocity),
    indexDecay: 0.9,
    amp: 0.8,
    ampDecay: 2.6,
  });
  addFm(out, sr, freq, {
    ratio: 7.06,
    index: 1.4,
    indexDecay: 0.35,
    amp: 0.28,
    ampDecay: 1.1,
  });
  addPartials(out, sr, freq, [
    { ratio: 1, amp: 0.5, decay: 3.4 },
    { ratio: 2.76, amp: 0.16, decay: 1.6 },
  ]);
  addNoise(out, sr, 0.02 * velocity, 0.01, 5150, 0.0004);
  biquad(out, sr, "highpass", 90, 0.7);
  softStart(out, sr, 2);
  softEnd(out, sr, 90);
  normalize(out, 0.88);
  return out;
}

function renderSynthBass(sr: number, freq: number, velocity: number): Float32Array {
  const attack = 0.012;
  const body = 1.0;
  const xf = 0.12;
  const n = Math.round(sr * (attack + body + xf));
  const out = new Float32Array(n);
  addSquare(out, sr, freq, 0.5, 34);
  const saw = new Float32Array(n);
  addSaw(saw, sr, freq * 1.003, 0.3, 30);
  mixInto(out, saw, 1);
  addPartials(out, sr, freq / 2, [{ ratio: 1, amp: 0.45, decay: 30 }]);
  biquad(out, sr, "lowpass", 420 + 2600 * velocity, 1.2);
  applyAdsr(out, sr, attack, 0.12, 1, 0.06);
  normalize(out, 0.86);
  const loopStart = Math.round(sr * attack);
  const loopLen = Math.round(sr * body);
  makeLoopable(out, loopStart, loopLen, Math.round(sr * xf));
  return out;
}

/** ------------------------------------------------------------- catálogo */

export const FACTORY_SPECS: FactorySpec[] = [
  {
    id: "factory.hymn-piano",
    name: "Hymn Piano",
    category: "PIANO",
    part: "PIANO",
    render: renderHymnPiano,
    roots: [36, 48, 60, 72, 84],
    duration: 4.2,
    env: { attack: 0.003, hold: 0, decay: 0, sustain: 1, release: 0.42 },
    gainDb: -2,
  },
  {
    id: "factory.grand-piano",
    name: "Grand Piano",
    category: "PIANO",
    part: "PIANO",
    render: renderGrandPiano,
    roots: [36, 48, 60, 72, 84],
    duration: 3.8,
    env: { attack: 0.003, hold: 0, decay: 0, sustain: 1, release: 0.35 },
    gainDb: -1.5,
  },
  {
    id: "factory.soft-piano",
    name: "Soft Piano",
    category: "PIANO",
    part: "PIANO",
    render: renderSoftPiano,
    roots: [36, 48, 60, 72, 84],
    duration: 3.6,
    env: { attack: 0.006, hold: 0, decay: 0, sustain: 1, release: 0.5 },
    gainDb: -1,
  },
  {
    id: "factory.classic-rhodes",
    name: "Classic Rhodes",
    category: "RHODES",
    part: "RHODES",
    render: (sr, f, v) => renderRhodes(sr, f, v, false),
    roots: [36, 48, 60, 72, 84],
    duration: 3.4,
    env: { attack: 0.003, hold: 0, decay: 0, sustain: 1, release: 0.4 },
    gainDb: -1.5,
  },
  {
    id: "factory.warm-rhodes",
    name: "Warm Rhodes",
    category: "RHODES",
    part: "RHODES",
    render: (sr, f, v) => renderRhodes(sr, f, v, true),
    roots: [36, 48, 60, 72, 84],
    duration: 3.4,
    env: { attack: 0.006, hold: 0, decay: 0, sustain: 1, release: 0.6 },
    gainDb: -1,
  },
  {
    id: "factory.string-ensemble",
    name: "String Ensemble",
    category: "STRINGS",
    part: "STRINGS",
    render: renderStringEnsemble,
    roots: [36, 48, 60, 72, 84],
    loop: { start: 0.18, length: 1.6, crossfade: 0.25 },
    duration: 2.03,
    env: { attack: 0.12, hold: 0, decay: 0, sustain: 1, release: 0.45 },
    gainDb: -3,
  },
  {
    id: "factory.warm-pad",
    name: "Warm Pad",
    category: "PAD",
    part: "PAD",
    render: renderWarmPad,
    roots: [36, 48, 60, 72],
    loop: { start: 0.45, length: 2.0, crossfade: 0.3 },
    duration: 2.75,
    env: { attack: 0.35, hold: 0, decay: 0, sustain: 1, release: 0.9 },
    gainDb: -3.5,
  },
  {
    id: "factory.analog-synth",
    name: "Analog Synth",
    category: "SYNTH",
    part: "SYNTH",
    render: renderAnalogSynth,
    roots: [36, 48, 60, 72, 84],
    loop: { start: 0.02, length: 1.2, crossfade: 0.15 },
    duration: 1.37,
    env: { attack: 0.01, hold: 0, decay: 0, sustain: 1, release: 0.25 },
    gainDb: -3,
  },
  {
    id: "factory.soft-lead",
    name: "Soft Lead",
    category: "LEAD",
    part: "LEAD",
    render: renderSoftLead,
    roots: [48, 60, 72, 84],
    loop: { start: 0.06, length: 1.2, crossfade: 0.15 },
    duration: 1.41,
    env: { attack: 0.03, hold: 0, decay: 0, sustain: 1, release: 0.3 },
    gainDb: -3,
  },
  {
    id: "factory.glide-lead",
    name: "Glide Lead",
    category: "LEAD",
    part: "LEAD",
    render: renderGlideLead,
    roots: [48, 60, 72, 84],
    loop: { start: 0.03, length: 1.2, crossfade: 0.15 },
    duration: 1.38,
    env: { attack: 0.02, hold: 0, decay: 0, sustain: 1, release: 0.28 },
    gainDb: -3.5,
  },
  {
    id: "factory.digital-bell",
    name: "Digital Bell",
    category: "BELL",
    part: "BELL",
    render: renderDigitalBell,
    roots: [60, 72, 84, 96],
    duration: 4.2,
    env: { attack: 0.002, hold: 0, decay: 0, sustain: 1, release: 0.9 },
    gainDb: -2.5,
  },
  {
    id: "factory.synth-bass",
    name: "Synth Bass",
    category: "BASS",
    part: "BASS",
    render: renderSynthBass,
    roots: [24, 36, 48, 60],
    loop: { start: 0.012, length: 1.0, crossfade: 0.12 },
    duration: 1.13,
    env: { attack: 0.006, hold: 0, decay: 0, sustain: 1, release: 0.18 },
    gainDb: -1.5,
  },
];

/** velocity de referência para cada camada renderizada */
const LAYERS = [
  { max: 80, velocity: 0.35 },
  { max: 127, velocity: 0.95 },
];

/**
 * Renderiza um timbre de fábrica completo (camadas de velocity + notas-raiz).
 * `onProgress` permite atualizar a UI durante a renderização.
 */
export function renderFactoryInstrument(
  spec: FactorySpec,
  sr = FACTORY_SR,
  onProgress?: (done: number, total: number) => void,
): InstrumentDef {
  const zones: SampleZone[] = [];
  const total = spec.roots.length * LAYERS.length;
  let done = 0;
  let velLow = 0;
  for (const layer of LAYERS) {
    const velHigh = layer.max;
    let prevKey = -1;
    for (let i = 0; i < spec.roots.length; i++) {
      const root = spec.roots[i];
      const freq = 440 * Math.pow(2, (root - 69) / 12);
      const mono = spec.render(sr, freq, layer.velocity);
      const keyLow = prevKey < 0 ? 0 : Math.round((prevKey + root) / 2) + 1;
      const keyHigh = i + 1 < spec.roots.length ? Math.round((root + spec.roots[i + 1]) / 2) : 127;
      prevKey = root;
      const loopStart = spec.loop ? Math.round(spec.loop.start * sr) : 0;
      const loopEnd = spec.loop ? loopStart + Math.round(spec.loop.length * sr) : 0;
      zones.push({
        keyLow,
        keyHigh,
        velLow,
        velHigh,
        rootKey: root,
        tuneCents: 0,
        gainDb: (spec.gainDb ?? 0) + (layer.velocity < 0.5 ? -2.5 : 0),
        pan: spec.pan ?? 0,
        loop: Boolean(spec.loop),
        loopStart,
        loopEnd,
        attack: spec.env.attack,
        hold: spec.env.hold,
        decay: spec.env.decay,
        sustain: spec.env.sustain,
        release: spec.env.release,
        filterFc: 20000,
        filterQ: 1,
        buffer: pcm(mono, sr),
        sampleName: `${spec.name} ${root}`,
      });
      done++;
      onProgress?.(done, total);
    }
    velLow = velHigh + 1;
  }

  return {
    id: spec.id,
    name: spec.name,
    category: spec.category,
    source: "factory",
    zones,
  };
}

export function factorySpecById(id: string): FactorySpec | undefined {
  return FACTORY_SPECS.find((s) => s.id === id);
}

export function factoryInstrumentForPart(part: PartId): FactorySpec | undefined {
  return FACTORY_SPECS.find((s) => s.part === part);
}

/** Estima o custo de memória (bytes) de um timbre renderizado. */
export function instrumentBytes(inst: InstrumentDef): number {
  return inst.zones.reduce((acc, z) => acc + z.buffer.length * 4, 0);
}

export { scale };
