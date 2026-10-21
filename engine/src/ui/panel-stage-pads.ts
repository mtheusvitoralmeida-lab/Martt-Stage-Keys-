import type { StagePadsState, ContinuousPadId, DrumPadId, StationPadBank } from "../types";
import type { AppState, TabId } from "../state/store";
import { CONTINUOUS_PAD_LABELS, DRUM_PAD_LABELS, type StagePadsEngine } from "../audio/stage-pads";
import { clear, h } from "./dom";
import type { Panel } from "./panels-main";

export interface StagePadsPanelDeps {
  actions: {
    setTab(tab: TabId): void;
    setMode(mode: StagePadsState["mode"]): void;
    setBank(bank: StationPadBank): void;
    toggleModule(module: keyof StagePadsState["modules"]): void;
    beginLearn(target: string): void;
    removeMappingsForTarget(target: string): void;
    loadPreset(id: string): void;
    toggleContinuous(id: ContinuousPadId): void;
    setContinuousVolume(id: ContinuousPadId, value: number): void;
    setContinuousTranspose(id: ContinuousPadId, value: number): void;
    transposeContinuous(id: ContinuousPadId, delta: number): void;
    triggerDrum(id: DrumPadId): void;
    setDrumVolume(id: DrumPadId, value: number): void;
    setDrumPitch(id: DrumPadId, value: number): void;
    setDrumTone(id: DrumPadId, value: number): void;
    importDrumSample(id: DrumPadId): void;
    setKit(kit: StagePadsState["kit"]): void;
    setBpm(value: number): void;
    tapTempo(): void;
    toggleMetronome(): void;
    toggleLoop(): void;
    setLoopPattern(value: StagePadsState["loopPattern"]): void;
    transport(action: "start" | "pause" | "stop"): void;
    setEffects(patch: Partial<Pick<StagePadsState, "padReverb" | "padDelay" | "padChorus" | "padFilter" | "padComp">>): void;
  };
  engine: StagePadsEngine;
  presets(): Array<{ id: string; name: string }>;
}

function button(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
  const b = h("button", `btn stage-btn ${cls}`.trim(), label) as HTMLButtonElement;
  b.type = "button"; b.addEventListener("click", onClick); return b;
}
function range(value: number, onInput: (v: number) => void, min = 0, max = 1, step = .01): HTMLInputElement {
  const input = h("input", "stage-range") as HTMLInputElement;
  input.type = "range"; input.min = String(min); input.max = String(max); input.step = String(step); input.value = String(value);
  input.addEventListener("input", () => onInput(Number(input.value))); return input;
}
function labelValue(title: string, value: string): HTMLElement {
  const row = h("div", "stage-control-label"); row.appendChild(h("span", "stage-label", title)); row.appendChild(h("output", "stage-value", value)); return row;
}

function holdToLearn(element: HTMLElement, target: string, deps: StagePadsPanelDeps): void {
  let timer: number | undefined;
  const clearTimer = (): void => { if (timer !== undefined) window.clearTimeout(timer); timer = undefined; };
  element.addEventListener("pointerdown", () => { clearTimer(); timer = window.setTimeout(() => deps.actions.beginLearn(target), 560); });
  ["pointerup", "pointercancel", "pointerleave"].forEach((event) => element.addEventListener(event, clearTimer));
  element.title = `Toque para usar · segure para mapear MIDI: ${target}`;
}

export function buildStagePadsPanel(deps: StagePadsPanelDeps): Panel {
  const el = h("section", "panel panel-stage-pads");
  let state: AppState;
  const body = h("div", "stage-pads-body"); el.appendChild(body);
  const refresh = (next: AppState): void => { state = next; render(); };
  function render(): void {
    if (!state) return;
    clear(body); const s = state.pads;
    const head = h("div", "stage-pads-head");
    const title = h("div", "stage-pads-title");
    const logo = h("img", "station-pads-logo") as HTMLImageElement;
    logo.src = "/manus-storage/async-images/id0guIQFQmbdxEUKHZpUNf/image-1.webp";
    logo.alt = "Station Pads";
    logo.title = "Station Pads — estação de pads";
    title.appendChild(logo);
    const copy = h("div", "station-pads-copy"); copy.appendChild(h("strong", "stage-kicker", "MARTT STAGE KEYS · EXTENSÃO")); copy.appendChild(h("h2", "stage-heading", "STATION PADS")); copy.appendChild(h("p", "stage-subtitle", "Estação de pads · Continuous Pads · Drum Pads · Clock sincronizado")); title.appendChild(copy); head.appendChild(title);
    const back = button("← VOLTAR", () => deps.actions.setTab("KEYS"), "stage-back"); head.appendChild(back); body.appendChild(head);
    const modules = h("div", "stage-module-switcher"); modules.appendChild(h("span", "stage-module-caption", "STAGE LAB"));
    const moduleLabels: Array<[keyof StagePadsState["modules"], string]> = [["continuous", "PADS"], ["drums", "DRUMS"], ["clock", "CLOCK"], ["fx", "FX"]];
    for (const [key, label] of moduleLabels) modules.appendChild(button(`${label} ${s.modules[key] ? "ON" : "OFF"}`, () => deps.actions.toggleModule(key), s.modules[key] ? "on" : ""));
    body.appendChild(modules);
    const quick = h("div", "stage-quick-sets"); quick.appendChild(h("span", "stage-module-caption", "SETS RÁPIDOS"));
    const presetItems = deps.presets().slice(0, 4);
    for (let i = 0; i < 4; i++) { const item = presetItems[i]; const slot = button(`${i + 1} · ${item?.name ?? "LIVRE"}`, item ? () => deps.actions.loadPreset(item.id) : () => deps.actions.setTab("PRESET"), item ? "stage-slot-filled" : "stage-slot-empty"); slot.title = item ? `Carregar set ${item.name}` : "Abrir PRESETS para salvar um set"; quick.appendChild(slot); }
    body.appendChild(quick);
    const bankBar = h("div", "stage-bank-bar"); bankBar.appendChild(h("span", "stage-module-caption", "BANCO DE PADS"));
    const banks: Array<[StationPadBank, string, ContinuousPadId[]]> = [
      ["AMBIENT", "AMBIENT", ["ambient", "warm"]],
      ["WORSHIP", "WORSHIP", ["worship", "strings", "choir"]],
      ["CINEMATIC", "CINEMATIC", ["cinematic", "shimmer"]],
      ["WARM", "WARM", ["warm", "strings"]],
      ["SYNTH", "SYNTH", ["shimmer", "ambient"]],
    ];
    for (const [bank, label, ids] of banks) { const b = button(label, () => deps.actions.setBank(bank), s.bank === bank ? "on" : ""); b.title = `${ids.length} pads de fábrica disponíveis`; bankBar.appendChild(b); }
    body.appendChild(bankBar);
    const transport = h("div", "stage-transport");
    const bpmWrap = h("div", "stage-bpm"); bpmWrap.appendChild(h("span", "stage-label", "BPM")); const bpm = h("input", "stage-bpm-input") as HTMLInputElement; bpm.type = "number"; bpm.min = "40"; bpm.max = "240"; bpm.value = String(s.bpm); bpm.addEventListener("change", () => deps.actions.setBpm(Number(bpm.value))); bpmWrap.appendChild(bpm); bpmWrap.appendChild(button("TAP", () => deps.actions.tapTempo(), "stage-tap")); transport.appendChild(bpmWrap);
    transport.appendChild(button("▶", () => deps.actions.transport("start"), s.metronome || s.loop ? "on" : "")); transport.appendChild(button("Ⅱ", () => deps.actions.transport("pause"))); transport.appendChild(button("■", () => deps.actions.transport("stop")));
    const metro = button(`METRÔNOMO ${s.metronome ? "ON" : "OFF"}`, () => deps.actions.toggleMetronome(), s.metronome ? "on" : ""); transport.appendChild(metro);
    const loop = button(`LOOP ${s.loop ? "ON" : "OFF"}`, () => deps.actions.toggleLoop(), s.loop ? "on" : ""); transport.appendChild(loop);
    const pattern = h("select", "stage-select") as HTMLSelectElement; for (const v of ["GOSPEL", "WORSHIP", "POP", "ELECTRONIC"] as const) { const o = h("option", "", v); o.value = v; pattern.appendChild(o); } pattern.value = s.loopPattern; pattern.addEventListener("change", () => deps.actions.setLoopPattern(pattern.value as StagePadsState["loopPattern"])); transport.appendChild(pattern); body.appendChild(transport);
    const modes = h("div", "stage-modes"); modes.appendChild(button("CONTINUOUS PADS", () => deps.actions.setMode("CONTINUOUS"), s.mode === "CONTINUOUS" ? "on" : "")); modes.appendChild(button("DRUM PADS", () => deps.actions.setMode("DRUMS"), s.mode === "DRUMS" ? "on" : "")); body.appendChild(modes);
    const main = h("div", "stage-pads-columns");
    const continuous = h("div", `stage-column ${s.modules.continuous ? "" : "is-hidden"}`); continuous.appendChild(h("div", "stage-section-title", "CONTINUOUS / AMBIENT")); const cgrid = h("div", "stage-pad-grid");
    const activeBankIds = banks.find(([bank]) => bank === s.bank)?.[2] ?? banks[0][2];
    for (const id of activeBankIds) {
      const card = h("div", `stage-pad-card ${s.continuousOn[id] ? "active" : ""}`); const b = button(CONTINUOUS_PAD_LABELS[id], () => deps.actions.toggleContinuous(id), "stage-pad-trigger"); holdToLearn(b, `pads.${id}`, deps); card.appendChild(b);
      const lv = labelValue("volume", `${Math.round(s.continuousVolume[id] * 100)}%`); const r = range(s.continuousVolume[id], v => deps.actions.setContinuousVolume(id, v)); lv.appendChild(r); card.appendChild(lv);
      const tr = h("div", "stage-transpose"); const tv = labelValue("tom", `${s.continuousTranspose[id] >= 0 ? "+" : ""}${s.continuousTranspose[id]} st`); tv.appendChild(range(s.continuousTranspose[id], v => deps.actions.setContinuousTranspose(id, v), -24, 24, 1)); tr.appendChild(tv); tr.appendChild(button("−", () => deps.actions.transposeContinuous(id, -1), "stage-mini")); tr.appendChild(button("+", () => deps.actions.transposeContinuous(id, 1), "stage-mini")); card.appendChild(tr); cgrid.appendChild(card);
    }
    continuous.appendChild(cgrid); main.appendChild(continuous);
    const drums = h("div", `stage-column ${s.modules.drums ? "" : "is-hidden"}`); drums.appendChild(h("div", "stage-section-title", `DRUM PADS · KIT ${s.kit}`)); const dtop = h("div", "stage-drum-tools"); const kit = h("select", "stage-select") as HTMLSelectElement; for (const v of ["GOSPEL", "WORSHIP", "POP", "ELECTRONIC"] as const) { const o = h("option", "", v); o.value = v; kit.appendChild(o); } kit.value = s.kit; kit.addEventListener("change", () => deps.actions.setKit(kit.value as StagePadsState["kit"])); dtop.appendChild(kit); drums.appendChild(dtop); const dgrid = h("div", "stage-pad-grid stage-drum-grid");
    for (const id of Object.keys(DRUM_PAD_LABELS) as DrumPadId[]) {
      const card = h("div", "stage-pad-card drum-card");
      const trigger = button(DRUM_PAD_LABELS[id], () => deps.actions.triggerDrum(id), "stage-pad-trigger drum-trigger"); holdToLearn(trigger, `drums.${id}`, deps); card.appendChild(trigger);
      const source = h("div", "drum-source-name", s.drumSampleName[id] || "Fábrica"); source.title = "Fonte do áudio deste pad"; card.appendChild(source);
      const lv = labelValue("volume", `${Math.round(s.drumVolume[id] * 100)}%`); lv.appendChild(range(s.drumVolume[id], v => deps.actions.setDrumVolume(id, v))); card.appendChild(lv);
      const pitch = labelValue("tom", `${s.drumPitch[id] >= 0 ? "+" : ""}${s.drumPitch[id]} st`); pitch.appendChild(range(s.drumPitch[id], v => deps.actions.setDrumPitch(id, v), -24, 24, 1)); card.appendChild(pitch);
      const tone = labelValue("filtro", `${Math.round(s.drumTone[id] * 100)}%`); tone.appendChild(range(s.drumTone[id], v => deps.actions.setDrumTone(id, v))); card.appendChild(tone);
      card.appendChild(button("IMPORTAR ÁUDIO", () => deps.actions.importDrumSample(id), "stage-import-audio"));
      dgrid.appendChild(card);
    }
    drums.appendChild(dgrid); main.appendChild(drums); body.appendChild(main);
    const fx = h("div", `stage-fx-strip ${s.modules.fx ? "" : "is-hidden"}`); fx.appendChild(h("div", "stage-section-title", "FX INDEPENDENTES · STATION PADS")); const fxGrid = h("div", "stage-fx-grid"); const fxDefs: [keyof StagePadsState, string][] = [["padReverb", "REVERB"], ["padDelay", "DELAY BPM"], ["padChorus", "CHORUS"], ["padFilter", "FILTER"], ["padComp", "COMP"]]; for (const [key, name] of fxDefs) { const c = h("div", "stage-fx-control"); holdToLearn(c, `pads.fx.${key}`, deps); const lv = labelValue(name, `${Math.round(Number(s[key]) * 100)}%`); lv.appendChild(range(Number(s[key]), v => deps.actions.setEffects({ [key]: v } as Partial<Pick<StagePadsState, "padReverb" | "padDelay" | "padChorus" | "padFilter" | "padComp">>))); c.appendChild(lv); fxGrid.appendChild(c); } fx.appendChild(fxGrid); body.appendChild(fx);
  }
  return { el, refresh };
}
