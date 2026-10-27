/**
 * Kits de bateria de fábrica do Station Pads (Gospel, Worship, Pop, Electronic).
 *
 * Síntese própria (sem samples de terceiros): varreduras senoidais para bumbo e
 * tons, ruído filtrado para caixa/clap/shaker, osciladores quadrados em razões
 * metálicas para pratos e chimbal. Função pura → testável fora do navegador.
 */
import { biquad } from "../dsp/core";
import type { DrumKitId, DrumSoundId } from "../types";

interface KitFlavor {
  kickFrom: number;
  kickTo: number;
  kickDecay: number;
  kickClick: number;
  snareTone: number;
  snareDecay: number;
  snareBright: number;
  hatDecay: number;
  roomy: number;
  drive: number;
}

const FLAVORS: Record<DrumKitId, KitFlavor> = {
  GOSPEL: { kickFrom: 150, kickTo: 52, kickDecay: 0.36, kickClick: 0.5, snareTone: 195, snareDecay: 0.16, snareBright: 1.15, hatDecay: 0.05, roomy: 0.1, drive: 1.4 },
  WORSHIP: { kickFrom: 120, kickTo: 47, kickDecay: 0.48, kickClick: 0.25, snareTone: 175, snareDecay: 0.26, snareBright: 0.85, hatDecay: 0.075, roomy: 0.22, drive: 1.1 },
  POP: { kickFrom: 165, kickTo: 50, kickDecay: 0.3, kickClick: 0.65, snareTone: 205, snareDecay: 0.18, snareBright: 1.25, hatDecay: 0.045, roomy: 0.08, drive: 1.6 },
  ELECTRONIC: { kickFrom: 118, kickTo: 42, kickDecay: 1.05, kickClick: 0.35, snareTone: 230, snareDecay: 0.13, snareBright: 1.35, hatDecay: 0.04, roomy: 0.05, drive: 2.1 },
};

export const DRUM_LENGTH: Record<DrumSoundId, number> = {
  kick: 1.2, snare: 0.6, clap: 0.6, hat: 0.25, openhat: 0.8, cymbal: 2.4, ride: 1.8, tom: 0.8,
  tomlow: 1.0, shaker: 0.3, perc: 0.3, rim: 0.2, conga: 0.6, tamb: 0.5, snap: 0.3, cowbell: 0.6,
};

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

function noiseBuf(n: number, seed: number): Float32Array {
  const r = lcg(seed);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = r();
  return b;
}

function env(i: number, sr: number, decay: number, attack = 0.0008): number {
  const t = i / sr;
  const a = t < attack ? t / attack : 1;
  return a * Math.exp(-t / Math.max(0.004, decay / 3));
}

/** Seis osciladores quadrados em razões não harmônicas (estilo 808) → metal. */
function metallic(n: number, sr: number, base: number): Float32Array {
  const ratios = [2, 3, 4.16, 5.43, 6.79, 8.21];
  const out = new Float32Array(n);
  for (const r of ratios) {
    const f = base * r;
    const dt = f / sr;
    let ph = (r * 0.137) % 1;
    for (let i = 0; i < n; i++) {
      out[i] += ph < 0.5 ? 1 : -1;
      ph += dt;
      if (ph >= 1) ph -= 1;
    }
  }
  for (let i = 0; i < n; i++) out[i] /= ratios.length;
  return out;
}

function sweepSine(out: Float32Array, sr: number, from: number, to: number, sweep: number, decay: number, amp: number): void {
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const f = to + (from - to) * Math.exp(-t / sweep);
    ph += (2 * Math.PI * f) / sr;
    out[i] += Math.sin(ph) * env(i, sr, decay) * amp;
  }
}

export function renderDrumSound(sound: DrumSoundId, kit: DrumKitId, sr: number): Float32Array {
  const fl = FLAVORS[kit];
  const n = Math.max(1, Math.round(DRUM_LENGTH[sound] * sr));
  const out = new Float32Array(n);
  const seed = 1000 + sound.length * 97 + kit.length * 13;
  switch (sound) {
    case "kick": {
      sweepSine(out, sr, fl.kickFrom, fl.kickTo, 0.045, fl.kickDecay, 1);
      const click = noiseBuf(n, seed);
      biquad(click, sr, "highpass", 1800, 0.7);
      for (let i = 0; i < n; i++) out[i] += click[i] * env(i, sr, 0.008) * fl.kickClick;
      break;
    }
    case "snare": {
      sweepSine(out, sr, fl.snareTone * 1.25, fl.snareTone, 0.02, 0.12, 0.55);
      sweepSine(out, sr, fl.snareTone * 1.8, fl.snareTone * 1.7, 0.02, 0.06, 0.25);
      const nz = noiseBuf(n, seed);
      biquad(nz, sr, "highpass", 1500, 0.7);
      biquad(nz, sr, "lowpass", 7500 * fl.snareBright, 0.7);
      for (let i = 0; i < n; i++) out[i] += nz[i] * env(i, sr, fl.snareDecay) * 0.9;
      break;
    }
    case "clap": {
      const nz = noiseBuf(n, seed);
      biquad(nz, sr, "bandpass", 1250, 0.9);
      biquad(nz, sr, "highpass", 650, 0.7);
      const bursts = [0, 0.011, 0.022, 0.034];
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let e = 0;
        for (const b of bursts) if (t >= b) e = Math.max(e, Math.exp(-(t - b) / 0.004));
        const tail = t >= 0.034 ? Math.exp(-(t - 0.034) / (0.09 + fl.roomy * 0.2)) * 0.7 : 0;
        out[i] = nz[i] * Math.max(e, tail) * 1.4;
      }
      break;
    }
    case "hat":
    case "openhat": {
      const m = metallic(n, sr, 40);
      const nz = noiseBuf(n, seed);
      const d = sound === "hat" ? fl.hatDecay : 0.42 + fl.roomy;
      for (let i = 0; i < n; i++) out[i] = (m[i] * 0.6 + nz[i] * 0.4) * env(i, sr, d);
      biquad(out, sr, "bandpass", 10000, 0.8);
      biquad(out, sr, "highpass", 7000, 0.7);
      break;
    }
    case "cymbal":
    case "ride": {
      const m = metallic(n, sr, sound === "ride" ? 62 : 48);
      const nz = noiseBuf(n, seed);
      const d = sound === "ride" ? 1.4 : 2 + fl.roomy;
      for (let i = 0; i < n; i++) out[i] = (m[i] * (sound === "ride" ? 0.7 : 0.45) + nz[i] * (sound === "ride" ? 0.25 : 0.6)) * env(i, sr, d, 0.002);
      biquad(out, sr, "highpass", sound === "ride" ? 3800 : 4500, 0.7);
      if (sound === "ride") {
        const bell = new Float32Array(n);
        sweepSine(bell, sr, 2450, 2450, 1, 0.9, 0.18);
        for (let i = 0; i < n; i++) out[i] += bell[i];
      }
      break;
    }
    case "tom":
    case "tomlow": {
      const f = sound === "tom" ? 165 : 108;
      sweepSine(out, sr, f * 1.45, f, 0.05, sound === "tom" ? 0.4 : 0.55, 1);
      const nz = noiseBuf(n, seed);
      biquad(nz, sr, "lowpass", 3000, 0.7);
      for (let i = 0; i < n; i++) out[i] += nz[i] * env(i, sr, 0.03) * 0.25;
      break;
    }
    case "shaker": {
      const nz = noiseBuf(n, seed);
      biquad(nz, sr, "bandpass", 6200, 1.2);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const e = t < 0.018 ? t / 0.018 : Math.exp(-(t - 0.018) / 0.032);
        out[i] = nz[i] * e * 1.6;
      }
      break;
    }
    case "perc": {
      sweepSine(out, sr, 880, 850, 1, 0.07, 0.8);
      sweepSine(out, sr, 1950, 1900, 1, 0.04, 0.35);
      break;
    }
    case "rim": {
      sweepSine(out, sr, 1720, 1700, 1, 0.03, 0.6);
      sweepSine(out, sr, 460, 450, 1, 0.025, 0.5);
      const nz = noiseBuf(n, seed);
      biquad(nz, sr, "bandpass", 3200, 1.2);
      for (let i = 0; i < n; i++) out[i] += nz[i] * env(i, sr, 0.012) * 0.6;
      break;
    }
    case "conga": {
      sweepSine(out, sr, 260, 215, 0.02, 0.28, 1);
      sweepSine(out, sr, 520, 430, 0.02, 0.08, 0.2);
      break;
    }
    case "tamb": {
      const m = metallic(n, sr, 95);
      const nz = noiseBuf(n, seed);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const jingle = 0.6 + 0.4 * Math.sin(2 * Math.PI * 23 * t);
        out[i] = (m[i] * 0.5 + nz[i] * 0.5) * env(i, sr, 0.28, 0.002) * jingle;
      }
      biquad(out, sr, "highpass", 6500, 0.7);
      break;
    }
    case "snap": {
      const nz = noiseBuf(n, seed);
      biquad(nz, sr, "bandpass", 2300, 1.4);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const e = Math.max(Math.exp(-t / 0.006), t > 0.008 ? Math.exp(-(t - 0.008) / 0.025) * 0.6 : 0);
        out[i] = nz[i] * e * 1.6;
      }
      break;
    }
    case "cowbell": {
      const a = new Float32Array(n);
      for (const f of [540, 800]) {
        const dt = f / sr;
        let ph = 0;
        for (let i = 0; i < n; i++) {
          a[i] += (ph < 0.5 ? 1 : -1) * 0.5;
          ph += dt;
          if (ph >= 1) ph -= 1;
        }
      }
      biquad(a, sr, "bandpass", 800, 1.6);
      for (let i = 0; i < n; i++) out[i] = a[i] * env(i, sr, 0.32, 0.001) * 1.4;
      break;
    }
  }
  // saturação suave (corpo) + normalização + fade final sem clique
  let peak = 0;
  for (let i = 0; i < n; i++) {
    out[i] = Math.tanh(out[i] * fl.drive) / Math.tanh(fl.drive);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const g = peak > 1e-6 ? 0.9 / peak : 1;
  const fade = Math.min(n, Math.round(sr * 0.01));
  for (let i = 0; i < n; i++) {
    out[i] *= g;
    if (i >= n - fade) out[i] *= (n - i) / fade;
  }
  return out;
}
