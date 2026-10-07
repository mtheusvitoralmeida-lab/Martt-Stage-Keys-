/**
 * Teclado virtual multitouch: acordes reais, velocity pela posição vertical do
 * toque, glissando, marcação de split point e destaque de notas ativas
 * (inclusive vindas do MIDI).
 */

import { isBlackKey, midiToName } from "../types";
import { clamp, h } from "./dom";

export interface KeyboardOptions {
  lowNote: number;
  whiteKeys: number;
  onNoteOn: (midi: number, velocity: number) => void;
  onNoteOff: (midi: number) => void;
  onHaptic?: (kind: "light" | "medium" | "heavy") => void;
  /** chamado quando o usuário arrasta sobre a régua de split */
  onSplitChange?: (midi: number) => void;
  getSplitPoint?: () => number;
}

export interface KeyboardHandle {
  el: HTMLElement;
  setRange(lowNote: number, whiteKeys: number): void;
  setSplitPoint(midi: number): void;
  highlight(midi: number, on: boolean): void;
  clearHighlights(): void;
  activeNotes(): number[];
}

interface KeyRect {
  midi: number;
  x: number;
  w: number;
  black: boolean;
}

export function createKeyboard(options: KeyboardOptions): KeyboardHandle {
  const el = h("div", "keyboard");
  const keysLayer = h("div", "keys-layer");
  const ruler = h("div", "split-ruler");
  const splitMarker = h("div", "split-marker");
  const splitLabel = h("div", "split-label", "SPLIT");
  splitMarker.appendChild(splitLabel);
  ruler.appendChild(splitMarker);
  el.appendChild(keysLayer);
  el.appendChild(ruler);

  let lowNote = options.lowNote;
  let whiteCount = options.whiteKeys;
  let rects: KeyRect[] = [];
  let splitPoint = 60;
  const pointerNotes = new Map<number, number>();
  const pointerActive = new Set<number>();
  const midiActive = new Set<number>();
  let splitDragging = false;

  function rebuild(): void {
    keysLayer.textContent = "";
    rects = [];
    const width = el.clientWidth || 360;
    const whiteWidth = width / whiteCount;

    // teclas brancas
    let midi = lowNote;
    let whiteIndex = 0;
    const whites: number[] = [];
    while (whites.length < whiteCount && midi < 128) {
      if (!isBlackKey(midi)) {
        whites.push(midi);
      }
      midi++;
    }
    for (const w of whites) {
      const key = h("div", "key white");
      key.style.left = `${whiteIndex * whiteWidth}px`;
      key.style.width = `${whiteWidth}px`;
      key.dataset.midi = String(w);
      keysLayer.appendChild(key);
      rects.push({ midi: w, x: whiteIndex * whiteWidth, w: whiteWidth, black: false });
      whiteIndex++;
    }

    // teclas pretas
    const last = whites[whites.length - 1] ?? lowNote;
    for (const w of whites) {
      if (w === last) continue;
      const next = w + 1;
      if (next < 128 && isBlackKey(next)) {
        const center = (rects.find((r) => r.midi === w)?.x ?? 0) + whiteWidth;
        const bw = whiteWidth * 0.62;
        const key = h("div", "key black");
        key.style.left = `${center - bw / 2}px`;
        key.style.width = `${bw}px`;
        key.dataset.midi = String(next);
        keysLayer.appendChild(key);
        rects.push({ midi: next, x: center - bw / 2, w: bw, black: true });
      }
    }
    renderSplit();
    renderActive();
  }

  function renderSplit(): void {
    const rect = rects.find((r) => r.midi === splitPoint && !r.black);
    const fallback = rects.filter((r) => !r.black).find((r) => r.midi >= splitPoint);
    const target = rect ?? fallback;
    if (!target) {
      splitMarker.style.display = "none";
      return;
    }
    splitMarker.style.display = "";
    splitMarker.style.left = `${target.x}px`;
    splitLabel.textContent = `SPLIT ${midiToName(splitPoint)}`;
    for (const r of rects) {
      const keyEl = keysLayer.querySelector<HTMLElement>(`[data-midi="${r.midi}"]`);
      if (keyEl) keyEl.classList.toggle("in-left-zone", r.midi < splitPoint);
    }
  }

  function renderActive(): void {
    for (const r of rects) {
      const keyEl = keysLayer.querySelector<HTMLElement>(`[data-midi="${r.midi}"]`);
      if (keyEl) keyEl.classList.toggle("down", pointerActive.has(r.midi) || midiActive.has(r.midi));
    }
  }

  function keyAt(clientX: number, clientY: number): { midi: number; velocity: number } | null {
    const box = el.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;
    // pretas têm prioridade
    const blacks = rects.filter((r) => r.black);
    for (const r of blacks) {
      if (x >= r.x && x <= r.x + r.w && y <= box.height * 0.62) {
        return { midi: r.midi, velocity: velocityFor(y, box.height) };
      }
    }
    const whites = rects.filter((r) => !r.black);
    for (const r of whites) {
      if (x >= r.x && x <= r.x + r.w) {
        return { midi: r.midi, velocity: velocityFor(y, box.height) };
      }
    }
    return null;
  }

  function velocityFor(y: number, height: number): number {
    const ratio = clamp(y / Math.max(1, height), 0, 1);
    return Math.round(38 + ratio * 89);
  }

  function press(pointerId: number, midi: number, velocity: number): void {
    const prev = pointerNotes.get(pointerId);
    if (prev === midi) return;
    if (prev !== undefined) release(pointerId);
    pointerNotes.set(pointerId, midi);
    pointerActive.add(midi);
    renderActive();
    options.onNoteOn(midi, velocity);
    options.onHaptic?.("light");
  }

  function release(pointerId: number): void {
    const midi = pointerNotes.get(pointerId);
    if (midi === undefined) return;
    pointerNotes.delete(pointerId);
    pointerActive.delete(midi);
    renderActive();
    options.onNoteOff(midi);
  }

  el.addEventListener("pointerdown", (ev: PointerEvent) => {
    const box = el.getBoundingClientRect();
    const y = ev.clientY - box.top;
    if (y < 10) {
      splitDragging = true;
      try {
        el.setPointerCapture(ev.pointerId);
      } catch {
        /* ponteiro sintético/sem captura disponível */
      }
      const hit = keyAt(ev.clientX, ev.clientY);
      if (hit) {
        splitPoint = hit.midi;
        renderSplit();
        options.onSplitChange?.(hit.midi);
      }
      return;
    }
    const hit = keyAt(ev.clientX, ev.clientY);
    if (!hit) return;
    ev.preventDefault();
    try {
      el.setPointerCapture(ev.pointerId);
    } catch {
      /* ponteiro sintético/sem captura disponível */
    }
    press(ev.pointerId, hit.midi, hit.velocity);
  });

  el.addEventListener("pointermove", (ev: PointerEvent) => {
    if (splitDragging) {
      const hit = keyAt(ev.clientX, ev.clientY);
      if (hit && hit.midi !== splitPoint) {
        splitPoint = hit.midi;
        renderSplit();
        options.onSplitChange?.(hit.midi);
      }
      return;
    }
    if (!pointerNotes.has(ev.pointerId)) return;
    const hit = keyAt(ev.clientX, ev.clientY);
    if (!hit) {
      release(ev.pointerId);
      return;
    }
    press(ev.pointerId, hit.midi, hit.velocity);
  });

  const endPointer = (ev: PointerEvent): void => {
    splitDragging = false;
    release(ev.pointerId);
    try {
      el.releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  };
  el.addEventListener("pointerup", endPointer);
  el.addEventListener("pointercancel", endPointer);
  el.addEventListener("pointerleave", (ev: PointerEvent) => {
    if (pointerNotes.has(ev.pointerId)) release(ev.pointerId);
  });

  const resizeObserver =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          rebuild();
        })
      : null;
  resizeObserver?.observe(el);

  // primeira renderização após o layout
  requestAnimationFrame(() => rebuild());

  return {
    el,
    setRange(low: number, whiteKeys: number): void {
      lowNote = clamp(low, 0, 108);
      whiteCount = Math.max(4, whiteKeys);
      rebuild();
    },
    setSplitPoint(midi: number): void {
      splitPoint = clamp(midi, 21, 108);
      renderSplit();
    },
    highlight(midi: number, on: boolean): void {
      if (on) midiActive.add(midi);
      else midiActive.delete(midi);
      renderActive();
    },
    clearHighlights(): void {
      pointerActive.clear();
      midiActive.clear();
      renderActive();
    },
    activeNotes(): number[] {
      return [...new Set([...pointerActive, ...midiActive])];
    },
  };
}
