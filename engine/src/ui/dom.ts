/** Utilitários mínimos de DOM para a UI do motor. */

export type El = HTMLElement;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function svg(tag: string, attrs: Record<string, string | number> = {}): SVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

export function on<K extends keyof HTMLElementEventMap>(
  el: EventTarget,
  type: K | string,
  handler: (ev: HTMLElementEventMap[K] & { currentTarget: EventTarget }) => void,
  options?: AddEventListenerOptions,
): void {
  el.addEventListener(type as string, handler as EventListener, options);
}

export function clear(el: El): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Converte base64 em ArrayBuffer (usado no import de SF2). */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bytes = base64ToBytes(base64);
  return bytes.buffer.slice(0, bytes.length) as ArrayBuffer;
}

/** Converte base64 em bytes (blocos de tamanho múltiplo de 4 decodificam sós). */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^,]*,/, "").replace(/\s/g, "");
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function timestamp(): string {
  const d = new Date();
  const p = (v: number, l = 2): string => String(v).padStart(l, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}
