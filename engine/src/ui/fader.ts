/**
 * FADER vertical profissional: trilho escavado, cursor com linha central,
 * escala em dB, leitura digital, arraste suave ao toque (com modo fino) e
 * vínculo de MIDI LEARN. Controla o ganho real da parte no motor.
 */

import { faderDbToPos, faderPosToDb, formatDb, type FaderId } from "../types";
import { clamp, h } from "./dom";

const SCALE_TICKS = [6, 0, -6, -12, -20, -30, -45, -60];

export interface FaderOptions {
  id: FaderId;
  label: string;
  db: number;
  onInput: (db: number) => void;
  onLearn?: (id: FaderId) => void;
  /** ação contextual do toque longo; substitui MIDI Learn quando informada */
  onLongPress?: () => void;
  onHaptic?: (kind: "light" | "medium" | "heavy") => void;
  /** nível real da parte (0..1) para o medidor lateral */
  getMeter?: () => number;
  /** controles extras (mute/solo/pan) exibidos abaixo do fader */
  footer?: HTMLElement;
  compact?: boolean;
}

export interface FaderHandle {
  el: HTMLElement;
  setDb(db: number): void;
  setLabel(label: string): void;
  getDb(): number;
  setLearn(active: boolean): void;
  tick(): void;
}

export function createFader(options: FaderOptions): FaderHandle {
  const el = h("div", `fader${options.compact ? " compact" : ""}`);
  el.dataset.id = options.id;

  // escala em dB
  const scale = h("div", "fader-scale");
  for (const db of SCALE_TICKS) {
    const tick = h("div", "fader-tick");
    tick.style.top = `${(1 - faderDbToPos(db)) * 100}%`;
    const label = h("span", "fader-tick-label", db === -60 ? "-∞" : db > 0 ? `+${db}` : `${db}`);
    tick.appendChild(label);
    scale.appendChild(tick);
  }

  const body = h("div", "fader-body");
  const meterWrap = h("div", "fader-meter");
  const meterFill = h("div", "fader-meter-fill");
  meterWrap.appendChild(meterFill);

  const track = h("div", "fader-track");
  const groove = h("div", "fader-groove");
  const fill = h("div", "fader-fill");
  const cap = h("div", "fader-cap");
  const capLine = h("div", "fader-cap-line");
  cap.appendChild(capLine);
  track.appendChild(groove);
  track.appendChild(fill);
  track.appendChild(cap);
  // a escala fica dentro do corpo para compartilhar exatamente a altura do
  // trilho — assim cada marca em dB alinha com a posição real do cursor
  body.appendChild(scale);
  body.appendChild(meterWrap);
  body.appendChild(track);

  const readout = h("div", "fader-readout", `${formatDb(options.db)} dB`);
  const name = h("div", "fader-name", options.label);

  el.appendChild(body);
  el.appendChild(readout);
  el.appendChild(name);
  if (options.footer) el.appendChild(options.footer);

  let db = options.db;
  let dragging = false;
  let pointerId = -1;
  let startY = 0;
  let startDb = 0;
  let moved = false;
  let onCap = false;
  let longPressTimer: number | null = null;
  let longPressTriggered = false;
  let lastTapAt = 0;
  let fine = false;

  function render(): void {
    const pos = faderDbToPos(db);
    cap.style.bottom = `calc(${pos * 100}% - 11px)`;
    fill.style.height = `${pos * 100}%`;
    readout.textContent = `${formatDb(db)} dB`;
    readout.classList.toggle("muted", db <= -60);
  }

  function apply(next: number, haptic = false): void {
    const clamped = clamp(next, -60, 6);
    if (Math.abs(clamped - db) < 0.05) return;
    db = clamped;
    render();
    options.onInput(db);
    if (haptic) options.onHaptic?.("light");
  }

  function trackHeight(): number {
    return track.clientHeight || 1;
  }

  function fromClientY(clientY: number): number {
    const rect = track.getBoundingClientRect();
    const ratio = 1 - clamp((clientY - rect.top) / rect.height, 0, 1);
    return faderPosToDb(ratio);
  }

  // O gesto começa no corpo inteiro do fader (escala, trilho ou medidor),
  // não somente no trilho. Isso é importante em telas Android pequenas.
  body.addEventListener("pointerdown", (ev: PointerEvent) => {
    ev.preventDefault();
    const capRect = cap.getBoundingClientRect();
    onCap = ev.clientY >= capRect.top - 14 && ev.clientY <= capRect.bottom + 14;
    const now = Date.now();
    if (now - lastTapAt < 300) {
      apply(0, true);
      lastTapAt = 0;
      return;
    }
    lastTapAt = now;

    longPressTriggered = false;
    dragging = true;
    moved = false;
    pointerId = ev.pointerId;
    startY = ev.clientY;
    startDb = db;
    fine = ev.shiftKey;
    try {
      body.setPointerCapture(ev.pointerId);
    } catch {
      /* ponteiro sintético/sem captura disponível */
    }
    el.classList.add("dragging");

    if (options.onLearn || options.onLongPress) {
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        longPressTriggered = true;
        dragging = false;
        el.classList.remove("dragging");
        options.onHaptic?.("medium");
        if (options.onLongPress) options.onLongPress();
        else options.onLearn?.(options.id);
      }, 650) as unknown as number;
    }
  });

  body.addEventListener("pointermove", (ev: PointerEvent) => {
    if (!dragging || ev.pointerId !== pointerId) return;
    // Pequenos deslocamentos são normais no toque longo; só um movimento
    // claramente intencional cancela o menu contextual.
    if (Math.abs(ev.clientY - startY) > 12) moved = true;
    if (moved && longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    if (!moved) return;
    const factor = (fine || ev.shiftKey ? 0.22 : 0.72) * (66 / trackHeight()) * 4.2;
    const delta = (startY - ev.clientY) * factor;
    apply(onCap ? startDb + delta : fromClientY(ev.clientY));
  });

  const endDrag = (ev: PointerEvent): void => {
    if (ev.pointerId !== pointerId) return;
    const shortTap = !moved && longPressTimer !== null;
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    dragging = false;
    pointerId = -1;
    el.classList.remove("dragging");
    try {
      body.releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
    if (shortTap && !onCap && !longPressTriggered) apply(fromClientY(ev.clientY));
    longPressTriggered = false;
  };
  body.addEventListener("pointerup", endDrag);
  body.addEventListener("pointercancel", endDrag);

  // roda do mouse / trackpad em desktop
  track.addEventListener(
    "wheel",
    (ev: WheelEvent) => {
      ev.preventDefault();
      apply(db - Math.sign(ev.deltaY) * 0.8);
    },
    { passive: false },
  );

  render();

  return {
    el,
    setDb(next: number): void {
      db = clamp(next, -60, 6);
      render();
    },
    setLabel(label: string): void {
      name.textContent = label;
      name.title = label;
    },
    getDb(): number {
      return db;
    },
    setLearn(active: boolean): void {
      el.classList.toggle("learn", active);
    },
    tick(): void {
      if (!options.getMeter) return;
      const level = options.getMeter();
      const dbLevel = level > 1e-5 ? 20 * Math.log10(level) : -70;
      const pos = clamp((dbLevel + 60) / 66, 0, 1);
      meterFill.style.height = `${pos * 100}%`;
      meterFill.classList.toggle("hot", dbLevel > -3);
    },
  };
}
