/**
 * Medidores reais (LED segmentado) alimentados pelo motor de áudio.
 * Verde até -12 dB, amarelo até -3 dB, vermelho acima (clip).
 */

import { clamp, h } from "./dom";

export interface MeterOptions {
  orientation?: "vertical" | "horizontal";
  segments?: number;
  stereo?: boolean;
  width?: number;
  height?: number;
}

export interface MeterHandle {
  el: HTMLElement;
  tick(): void;
}

const GREEN = "#4ade80";
const LIME = "#7CFF9B";
const YELLOW = "#FFC24D";
const RED = "#FF5A4D";

function segmentColor(ratio: number): string {
  if (ratio > 0.92) return RED;
  if (ratio > 0.78) return YELLOW;
  if (ratio > 0.4) return LIME;
  return GREEN;
}

/** Medidor de uma ou duas colunas (L/R) com hold de pico. */
export function createMeter(getLevels: () => [number, number], options: MeterOptions = {}): MeterHandle {
  const vertical = (options.orientation ?? "vertical") === "vertical";
  const segments = options.segments ?? 14;
  const el = h("div", `meter ${vertical ? "meter-v" : "meter-h"}${options.stereo ? " stereo" : ""}`);
  const channels = options.stereo ? 2 : 1;
  const bars: HTMLDivElement[][] = [];
  const holds: HTMLDivElement[] = [];
  let holdValues = [0, 0];

  for (let c = 0; c < channels; c++) {
    const col = h("div", "meter-col");
    const segs: HTMLDivElement[] = [];
    for (let i = 0; i < segments; i++) {
      const seg = h("div", "meter-seg");
      col.appendChild(seg);
      segs.push(seg);
    }
    el.appendChild(col);
    bars.push(segs);
    const hold = h("div", "meter-hold");
    col.appendChild(hold);
    holds.push(hold);
  }

  function tick(): void {
    const levels = getLevels();
    for (let c = 0; c < channels; c++) {
      const level = levels[c] ?? levels[0];
      const db = level > 1e-6 ? 20 * Math.log10(level) : -70;
      const ratio = clamp((db + 60) / 66, 0, 1);
      const lit = Math.round(ratio * segments);
      const segs = bars[c];
      for (let i = 0; i < segments; i++) {
        const on = i < lit;
        const seg = segs[i];
        if (seg.classList.contains("on") !== on) seg.classList.toggle("on", on);
        if (on) seg.style.background = segmentColor((i + 1) / segments);
      }
      const holdRatio = clamp((holdValues[c] - 1) * 0.02 + ratio, ratio, 1);
      holdValues[c] = Math.max(ratio * 100, holdValues[c] - 0.9);
      const holdPos = clamp(holdValues[c] / 100, 0, 1);
      const holdEl = holds[c];
      holdEl.style.opacity = holdPos > 0.02 ? "1" : "0";
      holdEl.style.background = segmentColor(holdRatio);
      if (vertical) holdEl.style.bottom = `${holdPos * 100}%`;
      else holdEl.style.left = `${holdPos * 100}%`;
    }
  }

  return { el, tick };
}

/** Medidor de redução de ganho do compressor (0..24 dB). */
export function createGainReductionMeter(getReduction: () => number): MeterHandle {
  const el = h("div", "gr-meter");
  const label = h("div", "gr-label", "GR");
  const bar = h("div", "gr-bar");
  const fill = h("div", "gr-fill");
  bar.appendChild(fill);
  const value = h("div", "gr-value", "0.0");
  el.appendChild(label);
  el.appendChild(bar);
  el.appendChild(value);

  function tick(): void {
    const gr = clamp(getReduction(), 0, 24);
    fill.style.width = `${(gr / 24) * 100}%`;
    value.textContent = `-${gr.toFixed(1)}`;
  }

  return { el, tick };
}
