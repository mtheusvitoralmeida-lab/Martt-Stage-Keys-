import { DEFAULT_WAVE3_STATE, mergeWave3State, type Wave3Engine, type Wave3State, type Waveform } from "../audio/wave3";
import type { AppState } from "../state/store";
import type { PartId } from "../types";
import { clear, h } from "./dom";
import { createKnob, type KnobHandle } from "./knob";

export interface Wave3PanelDeps {
  wave: Wave3Engine;
  getState: () => Wave3State;
  getActivePart: () => PartId;
  update: (mutate: (state: Wave3State) => void) => void;
  setTab: (tab: "KEYS") => void;
  toast: (message: string) => void;
  openDesign?: () => void;
}

export interface Panel { el: HTMLElement; refresh(state: AppState): void; tick?(): void; }

const waveLabels: Record<Waveform, string> = { sawtooth: "Saw", square: "Square", sine: "Sine", triangle: "Triangle" };
function knob(parent: HTMLElement, id: string, label: string, value: number, min: number, max: number, step: number, format: (v: number) => string, onInput: (v: number) => void, curve?: "log"): KnobHandle {
  const k = createKnob({ id, label, value, min, max, step, format, curve, onInput });
  parent.appendChild(k.el);
  return k;
}
function section(title: string, subtitle?: string): HTMLElement {
  const e = h("section", "wave3-section");
  e.appendChild(h("div", "wave3-section-title", title));
  if (subtitle) e.appendChild(h("div", "wave3-section-subtitle", subtitle));
  return e;
}
function pct(v: number): string { return `${Math.round(v * 100)}%`; }
function sec(v: number): string { return `${v.toFixed(2)}s`; }

const WAVE3_PRESETS: Record<string, Partial<Wave3State>> = {
  "Bright Saw": {
    presetName: "Bright Saw",
    osc: [
      { ...DEFAULT_WAVE3_STATE.osc[0], waveform: "sawtooth", level: 0.88, fine: 0 },
      { ...DEFAULT_WAVE3_STATE.osc[1], waveform: "sawtooth", octave: 0, level: 0.42, fine: 7 },
      { ...DEFAULT_WAVE3_STATE.osc[2], on: false },
    ],
    filter: { ...DEFAULT_WAVE3_STATE.filter, cutoff: 7800, resonance: 0.24, drive: 0.14 },
    amp: { ...DEFAULT_WAVE3_STATE.amp, attack: 0.006, decay: 0.18, sustain: 0.7, release: 0.32 },
    fx: { ...DEFAULT_WAVE3_STATE.fx, chorus: 0.1, reverb: 0.12 },
  },
  "Soft Square": {
    presetName: "Soft Square",
    osc: [
      { ...DEFAULT_WAVE3_STATE.osc[0], waveform: "square", level: 0.62 },
      { ...DEFAULT_WAVE3_STATE.osc[1], waveform: "sine", octave: 0, level: 0.28, fine: -5 },
      { ...DEFAULT_WAVE3_STATE.osc[2], on: false },
    ],
    filter: { ...DEFAULT_WAVE3_STATE.filter, cutoff: 2600, resonance: 0.12, drive: 0.03 },
    amp: { ...DEFAULT_WAVE3_STATE.amp, attack: 0.025, decay: 0.42, sustain: 0.58, release: 0.55 },
    fx: { ...DEFAULT_WAVE3_STATE.fx, chorus: 0.28, reverb: 0.3 },
  },
  "Warm Triangle": {
    presetName: "Warm Triangle",
    osc: [
      { ...DEFAULT_WAVE3_STATE.osc[0], waveform: "triangle", level: 0.68 },
      { ...DEFAULT_WAVE3_STATE.osc[1], waveform: "sine", octave: -1, level: 0.24, fine: 0 },
      { ...DEFAULT_WAVE3_STATE.osc[2], on: false },
    ],
    filter: { ...DEFAULT_WAVE3_STATE.filter, cutoff: 1900, resonance: 0.08, drive: 0 },
    amp: { ...DEFAULT_WAVE3_STATE.amp, attack: 0.08, decay: 0.7, sustain: 0.68, release: 0.9 },
    fx: { ...DEFAULT_WAVE3_STATE.fx, chorus: 0.22, reverb: 0.38 },
  },
};

export function buildWave3Panel(deps: Wave3PanelDeps): Panel {
  const el = h("section", "panel panel-wave3");
  const header = h("header", "wave3-header");
  const close = h("button", "wave3-close", "×") as HTMLButtonElement;
  close.type = "button"; close.title = "Voltar ao teclado"; close.addEventListener("click", () => deps.setTab("KEYS"));
  const title = h("div", "wave3-title");
  title.append(h("div", "wave3-eyebrow", "STAGELAB · MARTT STAGE KEYS"), h("strong", "wave3-name", "WAVE-3"), h("span", "wave3-channel", "● CH 1 · Init Synth"));
  const actions = h("div", "wave3-actions");
  const enabled = h("button", "wave3-enable", "WAVE-3 OFF") as HTMLButtonElement;
  enabled.type = "button";
  enabled.addEventListener("click", () => { deps.update((s) => { s.enabled = !s.enabled; }); });
  const preset = h("select", "wave3-preset") as HTMLSelectElement;
  for (const name of ["Init Synth", "Bright Saw", "Soft Square", "Warm Triangle"]) { const o = document.createElement("option"); o.value = name; o.textContent = name; preset.appendChild(o); }
  preset.addEventListener("change", () => {
    const name = preset.value;
    if (name === "Init Synth") deps.update((s) => Object.assign(s, mergeWave3State(DEFAULT_WAVE3_STATE)));
    else {
      const next = WAVE3_PRESETS[name];
      deps.update((s) => Object.assign(s, next ? mergeWave3State(next) : mergeWave3State({ presetName: name })));
    }
  });
  const voiceMode = h("select", "wave3-voice-mode") as HTMLSelectElement;
  for (const mode of ["POLY", "MONO"] as const) { const o = document.createElement("option"); o.value = mode; o.textContent = mode === "POLY" ? "POLY · várias vozes" : "MONO · uma voz"; voiceMode.appendChild(o); }
  voiceMode.addEventListener("change", () => deps.update((s) => { s.voiceMode = voiceMode.value as Wave3State["voiceMode"]; }));
  const save = h("button", "wave3-save", "Salvar preset") as HTMLButtonElement;
  save.type = "button"; save.addEventListener("click", () => {
    const part = deps.getActivePart();
    const serialized = JSON.stringify(deps.getState());
    localStorage.setItem(`martt.wave3.${part}.v1`, serialized);
    if (part === "PIANO") localStorage.setItem("martt.wave3.v1", serialized);
    deps.toast(`WAVE-3 ${part} SALVO NO DISPOSITIVO`);
  });
  const restore = h("button", "wave3-restore", "Restaurar") as HTMLButtonElement;
  restore.type = "button"; restore.addEventListener("click", () => { deps.wave.applyState(DEFAULT_WAVE3_STATE); deps.update((s) => Object.assign(s, DEFAULT_WAVE3_STATE)); deps.toast("WAVE-3 RESTAURADO"); });
  const design = h("button", "wave3-design", "DESIGN") as HTMLButtonElement;
  design.type = "button"; design.title = "Personalizar somente a aparência do Wave-3"; design.addEventListener("click", () => deps.openDesign?.());
  actions.append(enabled, preset, voiceMode, save, restore, design); header.append(close, title, actions); el.appendChild(header);

  const scope = h("div", "wave3-scope");
  const scopeSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); scopeSvg.setAttribute("viewBox", "0 0 800 90"); scopeSvg.classList.add("wave3-scope-svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.classList.add("wave3-scope-path"); scopeSvg.appendChild(path); scope.append(h("span", "wave3-scope-label", "LIVE WAVETABLE"), scopeSvg); el.appendChild(scope);
  let scopeFrame = 0;
  const drawScope = (time: number): void => {
    const s = deps.getState();
    const osc = s.osc.find((o) => o.on) ?? s.osc[0];
    const points: string[] = [];
    const phase = time * 0.002 * (1 + s.mod.rate * 4);
    for (let x = 0; x <= 800; x += 8) {
      const t = x / 800;
      const cycles = 2.5 + s.osc.filter((o) => o.on).length * 0.75;
      const p = (t * cycles + phase) % 1;
      let y = Math.sin(p * Math.PI * 2);
      if (osc.waveform === "square") y = p < 0.5 ? 1 : -1;
      else if (osc.waveform === "sawtooth") y = 1 - 2 * p;
      else if (osc.waveform === "triangle") y = 1 - 4 * Math.abs(Math.round(p - 0.25) - (p - 0.25));
      const amp = 12 + osc.level * 22 + s.mod.lfo * 8;
      points.push(`${x.toFixed(1)},${(45 - y * amp).toFixed(1)}`);
    }
    path.setAttribute("d", `M ${points.join(" L ")}`);
    scopeFrame = requestAnimationFrame(drawScope);
  };
  scopeFrame = requestAnimationFrame(drawScope);
  const body = h("div", "wave3-body");
  const oscWrap = h("div", "wave3-osc-grid");
  const oscHandles: KnobHandle[][] = [];
  for (let i = 0; i < 3; i++) {
    const secEl = section(`OSC ${i + 1}`);
    const state = deps.getState().osc[i];
    const on = h("button", "wave3-power", "◉") as HTMLButtonElement; on.type = "button";
    on.addEventListener("click", () => deps.update((s) => { s.osc[i].on = !s.osc[i].on; }));
    const select = h("select", "wave3-waveform") as HTMLSelectElement;
    (Object.keys(waveLabels) as Waveform[]).forEach((w) => { const o = document.createElement("option"); o.value = w; o.textContent = waveLabels[w]; select.appendChild(o); });
    select.value = state.waveform; select.addEventListener("change", () => deps.update((s) => { s.osc[i].waveform = select.value as Waveform; }));
    const top = h("div", "wave3-osc-top"); top.append(on, select); secEl.appendChild(top);
    const row = h("div", "wave3-knob-row");
    oscHandles[i] = [
      knob(row, `w3-o${i}-oct`, "Octave", state.octave, -2, 2, 1, (v) => String(Math.round(v)), (v) => deps.update((s) => { s.osc[i].octave = Math.round(v); })),
      knob(row, `w3-o${i}-morph`, "Morph", state.morph, -1, 1, 0.01, (v) => v.toFixed(2), (v) => deps.update((s) => { s.osc[i].morph = v; })),
      knob(row, `w3-o${i}-level`, "Level", state.level, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.osc[i].level = v; })),
      knob(row, `w3-o${i}-fine`, "Fine", state.fine, -50, 50, 1, (v) => `${Math.round(v)}c`, (v) => deps.update((s) => { s.osc[i].fine = v; })),
      knob(row, `w3-o${i}-pan`, "Pan", state.pan, -1, 1, 0.01, (v) => v.toFixed(2), (v) => deps.update((s) => { s.osc[i].pan = v; })),
    ]; secEl.appendChild(row); oscWrap.appendChild(secEl);
  }
  body.appendChild(oscWrap);
  const lower = h("div", "wave3-lower-grid");
  const bend = section("PITCH BEND", "Faixa independente para cima e para baixo");
  const bendRow = h("div", "wave3-knob-row");
  const bendHandles = [
    knob(bendRow, "w3-bend-up", "UP", deps.getState().pitchBendUp, 0, 24, 1, (v) => `${Math.round(v)} st`, (v) => deps.update((s) => { s.pitchBendUp = Math.round(v); })),
    knob(bendRow, "w3-bend-down", "DOWN", deps.getState().pitchBendDown, 0, 24, 1, (v) => `${Math.round(v)} st`, (v) => deps.update((s) => { s.pitchBendDown = Math.round(v); })),
  ];
  bend.appendChild(bendRow); lower.appendChild(bend);
  const filter = section("FILTER", "Cutoff · Resonance · Envelope · Drive");
  const f = deps.getState().filter; const frow = h("div", "wave3-knob-row");
  const fhandles = [knob(frow, "w3-cutoff", "Cutoff", f.cutoff, 80, 19000, 1, (v) => `${Math.round(v)}Hz`, (v) => deps.update((s) => { s.filter.cutoff = v; }), "log"), knob(frow, "w3-reso", "Reso", f.resonance, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.filter.resonance = v; })), knob(frow, "w3-fenv", "Env", f.env, -1, 1, 0.01, (v) => v.toFixed(2), (v) => deps.update((s) => { s.filter.env = v; })), knob(frow, "w3-drive", "Drive", f.drive, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.filter.drive = v; }))]; filter.appendChild(frow); lower.appendChild(filter);
  const amp = section("AMP ENVELOPE", "Attack · Decay · Sustain · Release"); const a = deps.getState().amp; const arow = h("div", "wave3-knob-row"); const ahandles = [knob(arow, "w3-aa", "A", a.attack, 0.001, 8, 0.001, sec, (v) => deps.update((s) => { s.amp.attack = v; }), "log"), knob(arow, "w3-ad", "D", a.decay, 0.001, 8, 0.001, sec, (v) => deps.update((s) => { s.amp.decay = v; }), "log"), knob(arow, "w3-as", "S", a.sustain, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.amp.sustain = v; })), knob(arow, "w3-ar", "R", a.release, 0.02, 12, 0.01, sec, (v) => deps.update((s) => { s.amp.release = v; }), "log")]; amp.appendChild(arow); lower.appendChild(amp);
  const fe = section("FILTER ENVELOPE", "Attack · Decay · Sustain · Release"); const e = deps.getState().filterEnv; const erow = h("div", "wave3-knob-row"); const ehandles = [knob(erow, "w3-fa", "A", e.attack, 0.001, 8, 0.001, sec, (v) => deps.update((s) => { s.filterEnv.attack = v; }), "log"), knob(erow, "w3-fd", "D", e.decay, 0.001, 8, 0.001, sec, (v) => deps.update((s) => { s.filterEnv.decay = v; }), "log"), knob(erow, "w3-fs", "S", e.sustain, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.filterEnv.sustain = v; })), knob(erow, "w3-fr", "R", e.release, 0.02, 12, 0.01, sec, (v) => deps.update((s) => { s.filterEnv.release = v; }), "log")]; fe.appendChild(erow); lower.appendChild(fe);
  const mod = section("MOD / OUTPUT CC1", "Rate · LFO · CC1 Pitch · Glide · Master"); const m = deps.getState().mod; const mrow = h("div", "wave3-knob-row"); const mhandles = [knob(mrow, "w3-rate", "Rate", m.rate, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.mod.rate = v; })), knob(mrow, "w3-lfo", "LFO", m.lfo, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.mod.lfo = v; })), knob(mrow, "w3-cc1", "CC1 Pitch", m.cc1Pitch, 0, 2, 0.01, (v) => `${v.toFixed(2)}`, (v) => deps.update((s) => { s.mod.cc1Pitch = v; })), knob(mrow, "w3-glide", "Glide", m.glide, 0, 1, 0.01, sec, (v) => deps.update((s) => { s.mod.glide = v; })), knob(mrow, "w3-master", "Master", m.master, 0, 1.2, 0.01, pct, (v) => deps.update((s) => { s.mod.master = v; }))]; mod.appendChild(mrow); lower.appendChild(mod);
  const fx = section("EFFECTS", "Chorus · Delay · Reverb · Compressor"); const x = deps.getState().fx; const xrow = h("div", "wave3-knob-row"); const xhandles = [knob(xrow, "w3-chorus", "Chorus", x.chorus, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.fx.chorus = v; })), knob(xrow, "w3-delay", "Delay", x.delay, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.fx.delay = v; })), knob(xrow, "w3-reverb", "Reverb", x.reverb, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.fx.reverb = v; })), knob(xrow, "w3-comp", "Comp", x.comp, 0, 1, 0.01, pct, (v) => deps.update((s) => { s.fx.comp = v; }))]; fx.appendChild(xrow); lower.appendChild(fx);
  body.appendChild(lower); el.appendChild(body);
  const handles = [...oscHandles.flat(), ...fhandles, ...ahandles, ...ehandles, ...mhandles, ...xhandles];
  let signature = "";
  function refresh(state: AppState): void {
    const s = state.wave3; const sig = JSON.stringify(s); if (sig === signature) return; signature = sig;
    enabled.textContent = s.enabled ? "WAVE-3 ON" : "WAVE-3 OFF"; enabled.classList.toggle("on", s.enabled); preset.value = s.presetName; voiceMode.value = s.voiceMode;
    const part = state.ui.activePart;
    const channel = title.querySelector(".wave3-channel");
    if (channel) channel.textContent = `● ${part} · ${s.presetName}`;
    s.osc.forEach((o, i) => { oscHandles[i][0].setValue(o.octave); oscHandles[i][1].setValue(o.morph); oscHandles[i][2].setValue(o.level); oscHandles[i][3].setValue(o.fine); oscHandles[i][4].setValue(o.pan); });
    bendHandles[0].setValue(s.pitchBendUp); bendHandles[1].setValue(s.pitchBendDown);
    const vals = [s.filter.cutoff, s.filter.resonance, s.filter.env, s.filter.drive, s.amp.attack, s.amp.decay, s.amp.sustain, s.amp.release, s.filterEnv.attack, s.filterEnv.decay, s.filterEnv.sustain, s.filterEnv.release, s.mod.rate, s.mod.lfo, s.mod.cc1Pitch, s.mod.glide, s.mod.master, s.fx.chorus, s.fx.delay, s.fx.reverb, s.fx.comp]; vals.forEach((v, i) => handles[15 + i]?.setValue(v));
  }
  void scopeFrame;
  return { el, refresh };
}
