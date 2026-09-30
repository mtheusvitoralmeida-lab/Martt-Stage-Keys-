/**
 * Gera o SoundFont de demonstração do app (material 100% original, produzido
 * pela síntese do próprio projeto) para que o ADD SF2 possa ser testado de
 * imediato, sem depender de arquivos de terceiros.
 *
 * Uso: pnpm engine:demo
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addFm,
  addNoise,
  addPartials,
  addSaw,
  addSquare,
  biquad,
  makeLoopable,
  mixInto,
  normalize,
  softEnd,
  softStart,
} from "../src/dsp/core";
import { buildSf2, type Sf2BuildSample } from "../src/sf2/writer";

const SR = 16000;
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");

interface Recipe {
  name: string;
  program: number;
  /** notas-raiz das duas zonas (grave e agudo) */
  roots: [number, number];
  loop: boolean;
  render: (freq: number) => Float32Array;
}

function pianoish(freq: number, bright: number): Float32Array {
  const n = Math.round(SR * 1.1);
  const out = new Float32Array(n);
  addPartials(out, SR, freq, [
    { ratio: 1, amp: 1, decay: 1.1 },
    { ratio: 2, amp: 0.6 * bright, decay: 0.9 },
    { ratio: 3, amp: 0.4 * bright, decay: 0.7 },
    { ratio: 4, amp: 0.26 * bright, decay: 0.55 },
    { ratio: 5, amp: 0.17 * bright, decay: 0.45 },
    { ratio: 6, amp: 0.11 * bright, decay: 0.35 },
    { ratio: 8, amp: 0.07 * bright, decay: 0.28 },
  ]);
  addNoise(out, SR, 0.06, 0.03, 2027, 0.001);
  biquad(out, SR, "lowpass", 5200, 0.7);
  softStart(out, SR, 2);
  softEnd(out, SR, 40);
  normalize(out, 0.9);
  return out;
}

function epiano(freq: number): Float32Array {
  const n = Math.round(SR * 1.1);
  const out = new Float32Array(n);
  addFm(out, SR, freq, {
    ratio: 3,
    index: 4,
    indexDecay: 0.3,
    amp: 0.9,
    ampDecay: 1.1,
  });
  addPartials(out, SR, freq, [{ ratio: 1, amp: 0.5, decay: 1.1 }]);
  addNoise(out, SR, 0.02, 0.02, 991, 0.0008);
  biquad(out, SR, "lowpass", 4200, 0.7);
  softStart(out, SR, 2);
  softEnd(out, SR, 40);
  normalize(out, 0.88);
  return out;
}

function strings(freq: number): Float32Array {
  const n = Math.round(SR * 1.2);
  const out = new Float32Array(n);
  for (const d of [0, 0.12, -0.16, 0.28]) {
    const tmp = new Float32Array(n);
    addSaw(tmp, SR, freq * Math.pow(2, d / 12), 0.3, 26);
    mixInto(out, tmp, 1);
  }
  biquad(out, SR, "lowpass", 3600, 0.8);
  softStart(out, SR, 40);
  normalize(out, 0.8);
  makeLoopable(out, Math.round(SR * 0.18), Math.round(SR * 0.9), Math.round(SR * 0.15));
  return out;
}

function bass(freq: number): Float32Array {
  const n = Math.round(SR * 1.0);
  const out = new Float32Array(n);
  addSquare(out, SR, freq, 0.5, 24);
  const saw = new Float32Array(n);
  addSaw(saw, SR, freq * 1.002, 0.3, 22);
  mixInto(out, saw, 1);
  addPartials(out, SR, freq / 2, [{ ratio: 1, amp: 0.4, decay: 20 }]);
  biquad(out, SR, "lowpass", 1400, 1.1);
  softStart(out, SR, 3);
  normalize(out, 0.85);
  makeLoopable(out, Math.round(SR * 0.05), Math.round(SR * 0.8), Math.round(SR * 0.12));
  return out;
}

function bell(freq: number): Float32Array {
  const n = Math.round(SR * 1.4);
  const out = new Float32Array(n);
  addFm(out, SR, freq, {
    ratio: 3.53,
    index: 5,
    indexDecay: 0.6,
    amp: 0.8,
    ampDecay: 1.2,
  });
  addPartials(out, SR, freq, [
    { ratio: 1, amp: 0.5, decay: 1.3 },
    { ratio: 2.76, amp: 0.15, decay: 0.7 },
  ]);
  softStart(out, SR, 2);
  softEnd(out, SR, 60);
  normalize(out, 0.88);
  return out;
}

function pad(freq: number): Float32Array {
  const n = Math.round(SR * 1.3);
  const out = new Float32Array(n);
  for (const d of [-0.2, -0.1, 0, 0.14, 0.26]) {
    const tmp = new Float32Array(n);
    addSaw(tmp, SR, freq * Math.pow(2, d / 12), 0.3, 20);
    mixInto(out, tmp, 1);
  }
  biquad(out, SR, "lowpass", 2200, 0.7);
  softStart(out, SR, 90);
  normalize(out, 0.75);
  makeLoopable(out, Math.round(SR * 0.3), Math.round(SR * 0.85), Math.round(SR * 0.15));
  return out;
}

const RECIPES: Recipe[] = [
  { name: "Demo Grand Piano", program: 0, roots: [48, 72], loop: false, render: (f) => pianoish(f, 0.9) },
  { name: "Demo Soft Piano", program: 1, roots: [48, 72], loop: false, render: (f) => pianoish(f, 0.45) },
  { name: "Demo E.Piano", program: 4, roots: [48, 72], loop: false, render: epiano },
  { name: "Demo Strings", program: 48, roots: [48, 72], loop: true, render: strings },
  { name: "Demo Synth Bass", program: 38, roots: [36, 60], loop: true, render: bass },
  { name: "Demo Digital Bell", program: 14, roots: [60, 84], loop: false, render: bell },
  { name: "Demo Warm Pad", program: 89, roots: [48, 72], loop: true, render: pad },
];

const samples: Sf2BuildSample[] = [];
const instruments: { name: string; zones: { sample: number; keyLow: number; keyHigh: number; rootKey: number; loop?: boolean; attack?: number; release?: number; gainDb?: number }[] }[] = [];
const presets: { name: string; bank: number; program: number; instrument: number }[] = [];

RECIPES.forEach((recipe, index) => {
  const [lowRoot, highRoot] = recipe.roots;
  const zones: { sample: number; keyLow: number; keyHigh: number; rootKey: number; loop?: boolean; attack?: number; release?: number; gainDb?: number }[] = [];
  recipe.roots.forEach((rootKey, i) => {
    const freq = 440 * Math.pow(2, (rootKey - 69) / 12);
    const mono = recipe.render(freq);
    const sampleIndex = samples.length;
    const loopStart = recipe.loop ? Math.round(SR * (i === 0 ? 0.18 : 0.16)) : undefined;
    const loopEnd = recipe.loop ? Math.round(mono.length * 0.9) : undefined;
    samples.push({
      name: `${recipe.name.slice(5, 15)} ${rootKey}`,
      channels: [mono],
      sampleRate: SR,
      rootKey,
      loop: recipe.loop,
      loopStart,
      loopEnd,
    });
    zones.push({
      sample: sampleIndex,
      keyLow: i === 0 ? 0 : Math.round((lowRoot + highRoot) / 2) + 1,
      keyHigh: i === 0 ? Math.round((lowRoot + highRoot) / 2) : 127,
      rootKey,
      loop: recipe.loop,
      attack: recipe.loop ? 0.03 : 0.002,
      release: 0.25,
      gainDb: -1.5,
    });
  });
  instruments.push({ name: `${recipe.name} Inst`, zones });
  presets.push({
    name: recipe.name,
    bank: 0,
    program: recipe.program,
    instrument: index,
  });
});

const bytes = buildSf2({
  name: "MARTT STAGE DEMO",
  samples,
  instruments,
  presets,
});

const outBin = resolve(root, "engine", "assets", "demo-sf2.b64.txt");
mkdirSync(dirname(outBin), { recursive: true });
writeFileSync(outBin, Buffer.from(bytes).toString("base64"), "utf8");

const outFile = resolve(root, "assets", "soundfonts", "MARTT-STAGE-DEMO.sf2");
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, Buffer.from(bytes));

console.log(
  `SF2 demo: ${presets.length} presets, ${instruments.length} instrumentos, ${samples.length} amostras, ${(bytes.byteLength / 1024).toFixed(0)} KB`,
);
