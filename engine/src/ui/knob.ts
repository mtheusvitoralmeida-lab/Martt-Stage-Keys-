/**
 * KNOB com aparência de equipamento de áudio: corpo com profundidade,
 * indicador luminoso, arco de valor, escala e resposta ao toque (arraste
 * vertical/horizontal, modo fino, toque duplo = reset, toque longo = LEARN).
 */

import { clamp, h, svg } from "./dom";

export interface KnobOptions {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  /** valor de reset no toque duplo */
  resetValue?: number;
  step?: number;
  /** desenha o arco a partir do centro (bipolar) */
  bipolar?: boolean;
  format?: (value: number) => string;
  onInput: (value: number) => void;
  onLearn?: (id: string) => void;
  /** ação contextual do toque longo; quando existe, substitui o Learn direto */
  onLongPress?: () => void;
  onHaptic?: (kind: "light" | "medium" | "heavy") => void;
  size?: number;
  /** curvas: "lin" (padrão) ou "log" para frequências/tempos */
  curve?: "lin" | "log";
}

export interface KnobHandle {
  el: HTMLElement;
  setValue(value: number): void;
  getValue(): number;
  setLearn(active: boolean): void;
  setDisabled(disabled: boolean): void;
}

const START_ANGLE = -135;
const END_ANGLE = 135;

function polar(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const [x1, y1] = polar(cx, cy, r, from);
  const [x2, y2] = polar(cx, cy, r, to);
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  const sweep = to > from ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

export function createKnob(options: KnobOptions): KnobHandle {
  const size = options.size ?? 62;
  const r = size / 2;
  const arcR = r - 5;

  const el = h("div", "knob");
  el.dataset.id = options.id;

  const root = svg("svg", {
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    class: "knob-svg",
  }) as unknown as SVGSVGElement;

  const track = svg("path", {
    d: arcPath(r, r, arcR, START_ANGLE, END_ANGLE),
    class: "knob-arc-track",
  });
  const valueArc = svg("path", { d: "", class: "knob-arc-value" });
  const body = svg("circle", { cx: r, cy: r, r: arcR - 5, class: "knob-body" });
  const shine = svg("circle", { cx: r, cy: r - (arcR - 5) * 0.35, r: (arcR - 5) * 0.55, class: "knob-shine" });
  const indicator = svg("line", {
    x1: r,
    y1: r - (arcR - 8),
    x2: r,
    y2: r - (arcR - 20),
    class: "knob-indicator",
  });
  const indicatorDot = svg("circle", { cx: r, cy: r - (arcR - 22), r: 2.2, class: "knob-dot" });

  const indicatorGroup = svg("g", { class: "knob-indicator-group" });
  indicatorGroup.appendChild(indicator);
  indicatorGroup.appendChild(indicatorDot);

  root.appendChild(track);
  root.appendChild(valueArc);
  root.appendChild(body);
  root.appendChild(shine);
  root.appendChild(indicatorGroup);

  const readout = h("div", "knob-readout");
  const label = h("div", "knob-label", options.label);

  el.appendChild(root);
  el.appendChild(readout);
  el.appendChild(label);

  const range = options.max - options.min;

  function toNorm(value: number): number {
    if (options.curve === "log" && options.min > 0) {
      return (
        (Math.log(clamp(value, options.min, options.max)) - Math.log(options.min)) /
        (Math.log(options.max) - Math.log(options.min))
      );
    }
    return (clamp(value, options.min, options.max) - options.min) / range;
  }

  function fromNorm(norm: number): number {
    const n = clamp(norm, 0, 1);
    if (options.curve === "log" && options.min > 0) {
      return options.min * Math.pow(options.max / options.min, n);
    }
    return options.min + n * range;
  }

  function format(value: number): string {
    if (options.format) return options.format(value);
    const abs = Math.abs(value);
    if (abs >= 100) return value.toFixed(0);
    if (abs >= 10) return value.toFixed(1);
    return value.toFixed(2);
  }

  function render(): void {
    const norm = toNorm(current);
    const angle = START_ANGLE + norm * (END_ANGLE - START_ANGLE);
    (indicatorGroup as SVGGElement).setAttribute(
      "transform",
      `rotate(${angle} ${r} ${r})`,
    );
    const from = options.bipolar ? (START_ANGLE + END_ANGLE) / 2 : START_ANGLE;
    (valueArc as SVGPathElement).setAttribute(
      "d",
      Math.abs(angle - from) < 0.5 ? "" : arcPath(r, r, arcR, Math.min(from, angle), Math.max(from, angle)),
    );
    readout.textContent = format(current);
    el.classList.toggle("knob-on", Boolean(options.bipolar && current !== 0));
  }

  let current = options.value;
  let dragging = false;
  let pointerId = -1;
  let startY = 0;
  let startX = 0;
  let startNorm = 0;
  let longPressTimer: number | null = null;
  let lastTapAt = 0;

  function apply(next: number, haptic = false): void {
    let v = clamp(next, options.min, options.max);
    if (options.step) v = Math.round(v / options.step) * options.step;
    if (Math.abs(v - current) < 1e-6) return;
    current = v;
    render();
    options.onInput(current);
    if (haptic) options.onHaptic?.("light");
  }

  el.addEventListener("pointerdown", (ev: PointerEvent) => {
    ev.preventDefault();
    const now = Date.now();
    if (now - lastTapAt < 280) {
      apply(options.resetValue ?? (options.bipolar ? 0 : options.min), true);
      lastTapAt = 0;
      return;
    }
    lastTapAt = now;
    dragging = true;
    pointerId = ev.pointerId;
    startY = ev.clientY;
    startX = ev.clientX;
    startNorm = toNorm(current);
    try {
      el.setPointerCapture(ev.pointerId);
    } catch {
      /* ponteiro sintético/sem captura disponível */
    }
    el.classList.add("dragging");
    if (options.onLearn || options.onLongPress) {
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        dragging = false;
        el.classList.remove("dragging");
        if (options.onLongPress) options.onLongPress();
        else options.onLearn?.(options.id);
      }, 650) as unknown as number;
    }
  });

  el.addEventListener("pointermove", (ev: PointerEvent) => {
    if (!dragging || ev.pointerId !== pointerId) return;
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    const fine = ev.shiftKey;
    const speed = (fine ? 0.25 : 1) / 170;
    const delta = (startY - ev.clientY) + (ev.clientX - startX) * 0.35;
    apply(fromNorm(startNorm + delta * speed));
  });

  const endDrag = (ev: PointerEvent): void => {
    if (ev.pointerId !== pointerId) return;
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    dragging = false;
    pointerId = -1;
    el.classList.remove("dragging");
    try {
      el.releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  };
  el.addEventListener("pointerup", endDrag);
  el.addEventListener("pointercancel", endDrag);

  el.addEventListener(
    "wheel",
    (ev: WheelEvent) => {
      ev.preventDefault();
      apply(fromNorm(toNorm(current) - Math.sign(ev.deltaY) * 0.02));
    },
    { passive: false },
  );

  render();

  return {
    el,
    setValue(value: number): void {
      current = clamp(value, options.min, options.max);
      render();
    },
    getValue(): number {
      return current;
    },
    setLearn(active: boolean): void {
      el.classList.toggle("learn", active);
    },
    setDisabled(disabled: boolean): void {
      el.classList.toggle("disabled", disabled);
    },
  };
}

/** Fábrica de knob com unidade (ex.: Hz, ms, dB). */
export function unitKnob(
  unit: string,
): (value: number) => string {
  return (value: number) => {
    const abs = Math.abs(value);
    if (unit === "Hz" && abs >= 1000) return `${(value / 1000).toFixed(2)} kHz`;
    if (unit === "ms") return `${Math.round(value * 1000)} ms`;
    if (unit === "s") return `${value.toFixed(2)} s`;
    if (unit === "dB") return `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`;
    if (unit === "%") return `${Math.round(value * 100)} %`;
    if (unit === "Hz") return `${Math.round(value)} Hz`;
    return `${value.toFixed(2)} ${unit}`.trim();
  };
}
