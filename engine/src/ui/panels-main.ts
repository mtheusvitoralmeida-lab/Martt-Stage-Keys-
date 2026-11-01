/**
 * Painéis KEYS, MIXER e FX da workstation.
 * Todo controle está ligado ao motor de áudio — não há botão decorativo.
 */

import {
  FADER_IDS,
  FADER_LABEL,
  PART_IDS,
  dbToGain,
  formatDb,
  midiToName,
  type FaderId,
  type PartId,
} from "../types";
import {
  createInitialState,
  DEFAULT_CHORUS,
  DEFAULT_COMP,
  DEFAULT_CREATIVE,
  DEFAULT_DELAY,
  DEFAULT_EQ,
  DEFAULT_REVERB,
  type AppState,
  type TabId,
} from "../state/store";
import { clamp, h } from "./dom";
import { createFader, type FaderHandle } from "./fader";
import { createGainReductionMeter, createMeter, type MeterHandle } from "./meters";
import { createKnob, unitKnob, type KnobHandle } from "./knob";

export interface PanelActions {
  setFader(id: FaderId, db: number): void;
  setPartPan(part: PartId, pan: number): void;
  setPartToneEq(part: PartId, patch: Record<string, number | boolean>): void;
  toggleMute(part: PartId): void;
  toggleSolo(part: PartId): void;
  setActivePart(part: PartId): void;
  shiftKeyboardOctave(delta: number): void;
  shiftPartOctave(delta: number): void;
  shiftPartTranspose(delta: number): void;
  toggleSustain(): void;
  panic(): void;
  setGlide(patch: { on?: boolean; time?: number }): void;
  setEq(patch: Record<string, number | boolean>): void;
  setComp(patch: Record<string, number | boolean>): void;
  setReverb(patch: Record<string, number | boolean>): void;
  setDelay(patch: Record<string, number | boolean>): void;
  setChorus(patch: Record<string, number | boolean>): void;
  setCreative(patch: Record<string, number | boolean>): void;
  beginLearn(target: string): void;
  removeMappingsForTarget(target: string): void;
  startNoteDetection(): void;
  stopNoteDetection(): void;
  setTab(tab: TabId): void;
  savePreset(): void;
  overwritePreset(): void;
  savePresetAs(): void;
  editActiveTimbre(): void;
  editPartTimbre(part: PartId): void;
  resetPartTimbre(part: PartId): void;
  assignInstrument(part: PartId, itemId: string): void;
  sustainOn(): boolean;
  haptic(kind: "light" | "medium" | "heavy"): void;
}

export interface Panel {
  el: HTMLElement;
  refresh(state: AppState): void;
  tick?(): void;
}

export interface PanelDeps {
  actions: PanelActions;
  getPartPeak(part: PartId): number;
  getMasterPeak(): [number, number];
  getGainReduction(): number;
  getInstrumentName(part: PartId): string;
  getSoundOptions(): { id: string; name: string; category: string; source: string }[];
  /** valores reais de performance usados pelos leitores da aba KEYS */
  getPerformance(): { keyboardBase: number; octave: number; transpose: number };
}

function section(title: string, extra?: HTMLElement): HTMLElement {
  const el = h("div", "section");
  const head = h("div", "section-head");
  head.appendChild(h("span", "section-title", title));
  if (extra) head.appendChild(extra);
  el.appendChild(head);
  return el;
}

/** Mostra o valor com sinal explícito (0 → "0", 2 → "+2", -1 → "-1"). */
function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function toggleButton(
  label: string,
  onClick: () => void,
  cls = "",
): HTMLButtonElement {
  const btn = h("button", `btn ${cls}`.trim(), label);
  btn.type = "button";
  btn.addEventListener("click", onClick);
  return btn;
}

function stepper(
  label: string,
  value: () => string,
  onDown: () => void,
  onUp: () => void,
): { el: HTMLElement; refresh: () => void } {
  const el = h("div", "stepper");
  el.appendChild(h("div", "stepper-label", label));
  const controls = h("div", "stepper-controls");
  const down = toggleButton("−", onDown, "step");
  const readout = h("div", "stepper-value", "0");
  const up = toggleButton("+", onUp, "step");
  controls.appendChild(down);
  controls.appendChild(readout);
  controls.appendChild(up);
  el.appendChild(controls);
  return {
    el,
    refresh: () => {
      readout.textContent = value();
    },
  };
}

/** ---------------------------------------------------------------- KEYS */

export function buildKeysPanel(deps: PanelDeps): Panel {
  const el = h("div", "panel panel-keys");

  const display = h("div", "digital-display");
  const displayTop = h("div", "display-row");
  const presetName = h("span", "display-preset", "STAGE PIANO");
  const chordName = h("div", "chord-name", "");
  const chordNotes = h("div", "chord-notes", "");
  const chordDegrees = h("div", "chord-degrees", "");
  const chordAlternatives = h("div", "chord-alternatives", "");
  displayTop.appendChild(presetName);
  displayTop.appendChild(h("span", "display-note", "CHORD ID"));
  const chordFocus = h("div", "chord-focus");
  chordFocus.appendChild(chordName);
  chordFocus.appendChild(chordNotes);
  chordFocus.appendChild(chordDegrees);
  chordFocus.appendChild(chordAlternatives);
  const displayBottom = h("div", "display-row small");
  const partInfo = h("span", "display-part", "PIANO");
  const statusText = h("span", "display-status", "PRONTO");
  displayBottom.appendChild(partInfo);
  displayBottom.appendChild(statusText);
  display.appendChild(displayTop);
  display.appendChild(chordFocus);
  display.appendChild(displayBottom);
  // Barra de palco: salvar e editar sem sair da tela de performance.
  const setActions = h("div", "set-actions");
  setActions.appendChild(h("span", "set-label", "SET / BANCO"));
  setActions.appendChild(toggleButton("SAVE", () => deps.actions.savePreset(), "primary"));
  setActions.appendChild(toggleButton("OVERWRITE", () => deps.actions.overwritePreset(), "accent-outline"));
  setActions.appendChild(toggleButton("SAVE AS", () => deps.actions.savePresetAs()));
  setActions.appendChild(toggleButton("EDIT TIMBRE", () => deps.actions.editActiveTimbre(), "edit-timbre"));
  display.appendChild(setActions);

  const meterRow = h("div", "keys-meters");
  const masterMeter = createMeter(() => deps.getMasterPeak(), {
    stereo: true,
    segments: 16,
    orientation: "horizontal",
  });
  meterRow.appendChild(masterMeter.el);

  // seleção da parte ativa
  const partSection = section("PARTE ATIVA");
  const partGrid = h("div", "part-grid");
  const partButtons = new Map<PartId, HTMLButtonElement>();
  for (const id of PART_IDS) {
    const btn = h("button", "part-chip");
    btn.type = "button";
    btn.dataset.part = id;
    const name = h("span", "chip-name", FADER_LABEL[id]);
    const inst = h("span", "chip-inst", "—");
    btn.appendChild(name);
    btn.appendChild(inst);
    btn.addEventListener("click", () => deps.actions.setActivePart(id));
    let holdTimer: number | null = null;
    const cancelHold = (): void => {
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      holdTimer = null;
    };
    btn.addEventListener("pointerdown", () => {
      holdTimer = window.setTimeout(() => {
        holdTimer = null;
        deps.actions.setActivePart(id);
        deps.actions.editActiveTimbre();
        deps.actions.haptic("medium");
      }, 560);
    });
    btn.addEventListener("pointerup", cancelHold);
    btn.addEventListener("pointercancel", cancelHold);
    btn.addEventListener("pointerleave", cancelHold);
    partGrid.appendChild(btn);
    partButtons.set(id, btn);
  }
  partSection.appendChild(partGrid);

  // performance
  const perf = section("PERFORMANCE");
  const perfGrid = h("div", "control-grid");
  const kbOct = stepper(
    "TECLADO",
    () => midiToName(deps.getPerformance().keyboardBase),
    () => deps.actions.shiftKeyboardOctave(-1),
    () => deps.actions.shiftKeyboardOctave(1),
  );
  const partOct = stepper(
    "OITAVA PARTE",
    () => signed(deps.getPerformance().octave),
    () => deps.actions.shiftPartOctave(-1),
    () => deps.actions.shiftPartOctave(1),
  );
  const partTrans = stepper(
    "TRANSP",
    () => signed(deps.getPerformance().transpose),
    () => deps.actions.shiftPartTranspose(-1),
    () => deps.actions.shiftPartTranspose(1),
  );
  perfGrid.appendChild(kbOct.el);
  perfGrid.appendChild(partOct.el);
  perfGrid.appendChild(partTrans.el);

  const sustainBtn = toggleButton("SUSTAIN", () => deps.actions.toggleSustain(), "wide");
  const panicBtn = toggleButton("PANIC", () => deps.actions.panic(), "wide danger");
  const glideToggle = toggleButton("GLIDE", () => deps.actions.setGlide({ on: !glideOn }), "wide");
  const glideKnob = createKnob({
    id: "fx.glide.time",
    label: "GLIDE TIME",
    value: 0.12,
    min: 0.01,
    max: 1.2,
    curve: "log",
    resetValue: 0.12,
    format: unitKnob("s"),
    onInput: (v) => deps.actions.setGlide({ time: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  });
  perfGrid.appendChild(sustainBtn);
  perfGrid.appendChild(panicBtn);
  perfGrid.appendChild(glideToggle);
  perfGrid.appendChild(glideKnob.el);
  perf.appendChild(perfGrid);

  let glideOn = false;

  // detecção de nota por áudio
  const detect = section("AUDIO NOTE DETECTION (ÁUDIO — NÃO É MIDI)");
  const detectRow = h("div", "detect-row");
  const detectDisplay = h("div", "detect-display");
  const detectNote = h("div", "detect-note", "--");
  const detectInfo = h("div", "detect-info", "aguardando");
  detectDisplay.appendChild(detectNote);
  detectDisplay.appendChild(detectInfo);
  const detectBtn = toggleButton("ATIVAR MICROFONE", () => {
    const running = detectBtn.classList.contains("on");
    if (running) deps.actions.stopNoteDetection();
    else deps.actions.startNoteDetection();
  });
  const levelBar = h("div", "detect-level");
  const levelFill = h("div", "detect-level-fill");
  levelBar.appendChild(levelFill);
  detectRow.appendChild(detectDisplay);
  detectRow.appendChild(detectBtn);
  detectRow.appendChild(levelBar);
  detect.appendChild(detectRow);
  detect.appendChild(
    h(
      "div",
      "hint",
      "A nota é estimada pelo som captado no microfone/entrada de áudio. Não há mensagens MIDI nesta entrada.",
    ),
  );

  el.appendChild(display);
  el.appendChild(meterRow);
  el.appendChild(partSection);
  el.appendChild(perf);
  el.appendChild(detect);

  return {
    el,
    tick: () => {
      masterMeter.tick();
      const state = lastState;
      const level = state?.ui.noteDetect.level ?? 0;
      levelFill.style.width = `${clamp(level * 400, 0, 100)}%`;
    },
    refresh: (state) => {
      lastState = state;
      const active = state.preset.parts.find((p) => p.id === state.ui.activePart);
      presetName.textContent = state.preset.name.toUpperCase();
      chordName.textContent = state.ui.chord.name;
      chordNotes.textContent = state.ui.chord.notes;
      chordDegrees.textContent = state.ui.chord.degrees;
      chordAlternatives.textContent = state.ui.chord.alternatives.length
        ? `Alternativas: ${state.ui.chord.alternatives.join(" · ")}`
        : "";
      partInfo.textContent = `${state.ui.activePart} · ${deps.getInstrumentName(state.ui.activePart)}`;
      statusText.textContent = state.ui.busy ?? state.ui.status;
      kbOct.refresh();
      partOct.refresh();
      partTrans.refresh();
      for (const [id, btn] of partButtons) {
        const p = state.preset.parts.find((x) => x.id === id);
        btn.classList.toggle("active", id === state.ui.activePart);
        btn.classList.toggle("on", Boolean(p && !p.mute && (p?.zone !== "FULL" || p?.instrumentId)));
        const inst = btn.querySelector(".chip-inst") as HTMLElement;
        const instrumentName = deps.getInstrumentName(id);
        inst.textContent = instrumentName;
        inst.title = instrumentName;
        btn.setAttribute("aria-label", `${FADER_LABEL[id]}: ${instrumentName}`);
      }
      sustainBtn.classList.toggle("on", deps.actions.sustainOn());
      glideOn = state.preset.glide.on;
      glideToggle.classList.toggle("on", glideOn);
      glideKnob.setValue(state.preset.glide.time);
      const nd = state.ui.noteDetect;
      detectBtn.classList.toggle("on", nd.running);
      detectBtn.textContent = nd.running ? "DESATIVAR" : "ATIVAR MICROFONE";
      detectNote.textContent = nd.noteName ? `${nd.noteName}${nd.octave ?? ""}` : "--";
      detectInfo.textContent = nd.error
        ? nd.error
        : nd.noteName
          ? `${nd.cents >= 0 ? "+" : ""}${nd.cents} cents · ${nd.running ? "detectando" : ""}`
          : nd.running
            ? "ouvindo…"
            : "microfone desligado";
    },
  };
}

let lastState: AppState = createInitialState();

/** ---------------------------------------------------------------- MIXER */

export function buildMixerPanel(deps: PanelDeps): Panel {
  const el = h("div", "panel panel-mixer");
  const hint = h(
    "div",
    "hint",
    "Arraste para controlar o volume. Toque duplo = 0 dB. Toque longo em um fader de timbre = escolher som; MASTER/FX = MIDI LEARN.",
  );
  const strip = h("div", "fader-strip");
  const faders = new Map<FaderId, FaderHandle>();
  const panControls = new Map<PartId, HTMLInputElement>();
  const muteButtons = new Map<PartId, HTMLButtonElement>();
  const soloButtons = new Map<PartId, HTMLButtonElement>();
  const toneEqKnobs = new Map<string, KnobHandle>();
  const picker = h("div", "fader-sound-picker");
  const pickerHead = h("div", "fader-picker-head");
  const pickerTitle = h("div", "fader-picker-title", "ESCOLHER TIMBRE DO FADER");
  const pickerSubtitle = h("div", "fader-picker-subtitle", "Toque em um timbre para carregar nesta parte");
  const pickerList = h("div", "fader-picker-list");
  const pickerClose = toggleButton("×", () => picker.classList.remove("visible"), "picker-close");
  pickerClose.title = "Fechar escolha de timbre";
  pickerClose.setAttribute("aria-label", "Fechar escolha de timbre");
  pickerHead.appendChild(pickerTitle);
  pickerHead.appendChild(pickerClose);
  picker.appendChild(pickerHead);
  picker.appendChild(pickerSubtitle);
  picker.appendChild(pickerList);
  let pickerPart: PartId | null = null;
  const mappingMenu = h("div", "control-context-menu");
  const mappingTitle = h("div", "control-context-title", "CONTROLE");
  const mappingTarget = h("div", "control-context-target", "—");
  const mappingActions = h("div", "control-context-actions");
  const mappingClose = toggleButton("×", () => mappingMenu.classList.remove("visible"), "picker-close");
  let mappingTargetId = "";
  mappingMenu.appendChild(mappingClose);
  mappingMenu.appendChild(mappingTitle);
  mappingMenu.appendChild(mappingTarget);
  mappingMenu.appendChild(mappingActions);
  function openMappingMenu(target: string, label: string, extras: { label: string; run: () => void }[] = []): void {
    mappingTargetId = target;
    mappingTarget.textContent = label;
    mappingActions.textContent = "";
    for (const extra of extras) {
      mappingActions.appendChild(toggleButton(extra.label, () => {
        extra.run();
        mappingMenu.classList.remove("visible");
      }, "context-secondary"));
    }
    mappingActions.appendChild(toggleButton("MAPEAR", () => {
      deps.actions.beginLearn(mappingTargetId);
      mappingMenu.classList.remove("visible");
    }, "primary"));
    mappingActions.appendChild(toggleButton("DELETAR", () => {
      deps.actions.removeMappingsForTarget(mappingTargetId);
      mappingMenu.classList.remove("visible");
    }, "danger"));
    mappingActions.appendChild(toggleButton("CANCELAR", () => mappingMenu.classList.remove("visible"), "context-secondary"));
    mappingMenu.classList.add("visible");
  }
  function openPicker(part: PartId): void {
    pickerPart = part;
    pickerTitle.textContent = `TIMBRE DO FADER · ${part}`;
    pickerList.textContent = "";
    for (const item of deps.getSoundOptions()) {
      const btn = h("button", "fader-picker-item");
      btn.type = "button";
      btn.appendChild(h("strong", "fader-picker-name", item.name));
      btn.appendChild(h("span", "fader-picker-meta", `${item.category} · ${item.source === "sf2" ? "SF2" : "FACTORY"}`));
      btn.addEventListener("click", () => {
        if (pickerPart) deps.actions.assignInstrument(pickerPart, item.id);
        picker.classList.remove("visible");
      });
      pickerList.appendChild(btn);
    }
    picker.classList.add("visible");
  }

  for (const id of FADER_IDS) {
    const isPart = (PART_IDS as readonly string[]).includes(id);
    const footer = h("div", "fader-footer");
    if (isPart) {
      const part = id as PartId;
      const pan = h("input", "pan-slider") as HTMLInputElement;
      pan.type = "range";
      pan.min = "-100";
      pan.max = "100";
      pan.value = "0";
      pan.addEventListener("input", () => {
        deps.actions.setPartPan(part, Number(pan.value) / 100);
      });
      panControls.set(part, pan);
      const mute = toggleButton("M", () => deps.actions.toggleMute(part), "mini");
      const solo = toggleButton("S", () => deps.actions.toggleSolo(part), "mini solo");
      muteButtons.set(part, mute);
      soloButtons.set(part, solo);
      const row = h("div", "mini-row");
      row.appendChild(mute);
      row.appendChild(solo);
      footer.appendChild(pan);
      footer.appendChild(row);
    } else {
      footer.appendChild(h("div", "mini-note", id === "MASTER" ? "SAÍDA" : "RETORNO FX"));
    }

    const target = id === "MASTER" ? "master.volume" : id === "FX" ? "fx.return" : `part.${id}.volume`;
    const fader = createFader({
      id,
      label: FADER_LABEL[id],
      db: id === "MASTER" ? 0 : -6,
      footer,
      getMeter: isPart ? () => deps.getPartPeak(id as PartId) : undefined,
      onInput: (db) => deps.actions.setFader(id, db),
      onLongPress: () => openMappingMenu(
        target,
        `${FADER_LABEL[id]} · controle independente`,
        isPart ? [
          { label: "ABRIR WAVE-3", run: () => deps.actions.editPartTimbre(id as PartId) },
          { label: "ESCOLHER TIMBRE", run: () => openPicker(id as PartId) },
          {
            label: "EXCLUIR CONFIG.",
            run: () => {
              if (confirm(`Restaurar a configuração individual de ${FADER_LABEL[id]}?`)) {
                deps.actions.resetPartTimbre(id as PartId);
              }
            },
          },
        ] : [],
      ),
      onHaptic: (kind) => deps.actions.haptic(kind),
    });
    faders.set(id, fader);
    strip.appendChild(fader.el);
  }

  const toneEqSec = section("TONE EQ · PARTE ATIVA");
  const toneEqReset = toggleButton("RESET EQ", () => {
    const part = lastState.preset.parts.find((p) => p.id === lastState.ui.activePart);
    if (part) deps.actions.setPartToneEq(part.id, { on: true, low: 0, lowMid: 0, mid: 0, high: 0 });
  }, "fx-reset");
  toneEqReset.title = "Zerar o EQ somente do timbre ativo";
  toneEqSec.querySelector(".section-head")?.appendChild(toneEqReset);
  const toneEqLine = h("div", "tone-eq-frequency-line");
  ["60", "250", "1k", "4k", "12k"].forEach((label) => toneEqLine.appendChild(h("span", "tone-eq-frequency-label", label)));
  toneEqSec.appendChild(toneEqLine);
  const toneEqGrid = h("div", "knob-grid tone-eq-grid");
  const toneBands = [
    { key: "low", label: "GRAVE", freq: "110 Hz", value: (p: AppState["preset"]["parts"][number]) => p.toneEq?.low ?? 0 },
    { key: "lowMid", label: "MÉDIO-GRAVE", freq: "360 Hz", value: (p: AppState["preset"]["parts"][number]) => p.toneEq?.lowMid ?? 0 },
    { key: "mid", label: "MÉDIO", freq: "1.4 kHz", value: (p: AppState["preset"]["parts"][number]) => p.toneEq?.mid ?? 0 },
    { key: "high", label: "AGUDO", freq: "5.2 kHz", value: (p: AppState["preset"]["parts"][number]) => p.toneEq?.high ?? 0 },
  ] as const;
  for (const band of toneBands) {
    const knob = createKnob({
      id: `part.active.toneEq.${band.key}`,
      label: band.label,
      value: 0,
      min: -15,
      max: 15,
      bipolar: true,
      resetValue: 0,
      format: unitKnob("dB"),
      onInput: (value) => deps.actions.setPartToneEq(lastState.ui.activePart, { [band.key]: value }),
      onLongPress: () => openMappingMenu(`part.${lastState.ui.activePart}.toneEq.${band.key}`, `${band.label} · ${lastState.ui.activePart}`),
    });
    toneEqKnobs.set(band.key, knob);
    const wrap = h("div", "tone-eq-band");
    wrap.appendChild(knob.el);
    wrap.appendChild(h("span", "tone-eq-band-freq", band.freq));
    toneEqGrid.appendChild(wrap);
  }
  toneEqSec.appendChild(toneEqGrid);
  toneEqSec.appendChild(h("div", "hint", "EQ independente do timbre ativo. Segure uma banda para MAPEAR no controlador MIDI; RESET EQ zera somente esta parte."));

  el.appendChild(hint);
  el.appendChild(strip);
  el.appendChild(toneEqSec);
  el.appendChild(picker);
  el.appendChild(mappingMenu);

  return {
    el,
    tick: () => {
      for (const f of faders.values()) f.tick();
    },
    refresh: (state) => {
      lastState = state;
      for (const [id, fader] of faders) {
        const db =
          id === "MASTER"
            ? state.master.volumeDb
            : id === "FX"
              ? state.master.fxDb
              : (state.preset.parts.find((p) => p.id === id)?.volumeDb ?? -6);
        fader.setDb(db);
        if ((PART_IDS as readonly string[]).includes(id)) {
          fader.setLabel(deps.getInstrumentName(id as PartId));
        }
      }
      for (const part of PART_IDS) {
        const p = state.preset.parts.find((x) => x.id === part);
        if (!p) continue;
        panControls.get(part)!.value = String(Math.round(p.pan * 100));
        muteButtons.get(part)!.classList.toggle("on", p.mute);
        soloButtons.get(part)!.classList.toggle("on", p.solo);
      }
      const activePart = state.preset.parts.find((p) => p.id === state.ui.activePart);
      if (activePart) {
        for (const band of toneBands) toneEqKnobs.get(band.key)?.setValue(band.value(activePart));
      }
    },
  };
}

/** ------------------------------------------------------------------- FX */

export function buildFxPanel(deps: PanelDeps): Panel {
  const el = h("div", "panel panel-fx");
  const knobs: { knob: KnobHandle; get: (s: AppState) => number }[] = [];
  const toggles: { btn: HTMLButtonElement; get: (s: AppState) => boolean }[] = [];
  const mappingMenu = h("div", "control-context-menu");
  const mappingClose = toggleButton("×", () => mappingMenu.classList.remove("visible"), "picker-close");
  const mappingTitle = h("div", "control-context-title", "CONTROLE DE EFEITO");
  const mappingTarget = h("div", "control-context-target", "—");
  const mappingActions = h("div", "control-context-actions");
  let mappingTargetId = "";
  mappingMenu.appendChild(mappingClose);
  mappingMenu.appendChild(mappingTitle);
  mappingMenu.appendChild(mappingTarget);
  mappingMenu.appendChild(mappingActions);
  function openMappingMenu(target: string, label: string): void {
    mappingTargetId = target;
    mappingTarget.textContent = label;
    mappingActions.textContent = "";
    mappingActions.appendChild(toggleButton("MAPEAR", () => {
      deps.actions.beginLearn(mappingTargetId);
      mappingMenu.classList.remove("visible");
    }, "primary"));
    mappingActions.appendChild(toggleButton("DELETAR", () => {
      deps.actions.removeMappingsForTarget(mappingTargetId);
      mappingMenu.classList.remove("visible");
    }, "danger"));
    mappingActions.appendChild(toggleButton("CANCELAR", () => mappingMenu.classList.remove("visible"), "context-secondary"));
    mappingMenu.classList.add("visible");
  }

  const scenes = section("FX SCENES · TOQUE RÁPIDO");
  const sceneGrid = h("div", "fx-scene-grid");
  const scene = (label: string, hint: string, apply: () => void): void => {
    const btn = toggleButton(label, () => {
      apply();
      deps.actions.haptic("light");
    }, "fx-scene");
    btn.title = hint;
    sceneGrid.appendChild(btn);
  };
  scene("DRY", "Desliga os efeitos de espaço e modulação", () => {
    deps.actions.setReverb({ on: false });
    deps.actions.setDelay({ on: false });
    deps.actions.setChorus({ on: false });
    deps.actions.setCreative({ on: false, phaserMix: 0 });
  });
  scene("WARM", "Compressão suave, reverb curto e chorus discreto", () => {
    deps.actions.setEq({ on: true, low: 2, mid: -1, high: 1 });
    deps.actions.setComp({ on: true, threshold: -18, ratio: 2.5, makeup: 2 });
    deps.actions.setReverb({ on: true, size: .34, decay: .38, mix: .16 });
    deps.actions.setDelay({ on: false });
    deps.actions.setChorus({ on: true, depth: .25, mix: .12 });
  });
  scene("AMBIENT", "Reverb e delay largos para pads e strings", () => {
    deps.actions.setReverb({ on: true, size: .82, decay: .78, mix: .38 });
    deps.actions.setDelay({ on: true, time: .48, feedback: .42, mix: .24 });
    deps.actions.setChorus({ on: true, depth: .5, mix: .2 });
  });
  scene("WIDE", "Chorus estéreo e brilho para leads", () => {
    deps.actions.setEq({ on: true, high: 3, highFc: 5200 });
    deps.actions.setChorus({ on: true, rate: .42, depth: .58, spread: 1, mix: .22 });
    deps.actions.setReverb({ on: true, size: .45, decay: .5, mix: .18 });
  });
  scenes.appendChild(sceneGrid);

  function addKnob(
    container: HTMLElement,
    opts: Parameters<typeof createKnob>[0],
    get: (s: AppState) => number,
  ): void {
    const knob = createKnob({
      ...opts,
      onLongPress: () => openMappingMenu(opts.id, opts.label),
    });
    knobs.push({ knob, get });
    container.appendChild(knob.el);
  }
  function addEffectReset(sectionEl: HTMLElement, reset: () => void): void {
    const resetBtn = toggleButton("RESET", () => {
      reset();
      deps.actions.haptic("light");
    }, "fx-reset");
    resetBtn.title = "Restaurar este efeito aos valores padrão";
    sectionEl.querySelector(".section-head")?.appendChild(resetBtn);
  }

  // CREATIVE FX: drive, filtro e phaser para construir timbres próprios
  const creativeSec = section("COLOR / CREATIVE FX");
  const creativeOn = toggleButton("ON", () => deps.actions.setCreative({ on: !creativeGet(lastState!) }), "mini");
  creativeSec.querySelector(".section-head")!.appendChild(creativeOn);
  addEffectReset(creativeSec, () => deps.actions.setCreative({ ...DEFAULT_CREATIVE }));
  toggles.push({ btn: creativeOn, get: (s) => s.preset.creative.on });
  const creativeGrid = h("div", "knob-grid");
  addKnob(creativeGrid, {
    id: "fx.creative.drive",
    label: "DRIVE",
    value: 0,
    min: 0,
    max: 1,
    resetValue: 0,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setCreative({ drive: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.creative.drive);
  addKnob(creativeGrid, {
    id: "fx.creative.cutoff",
    label: "CUTOFF",
    value: 12000,
    min: 120,
    max: 18000,
    curve: "log",
    resetValue: 12000,
    format: unitKnob("Hz"),
    onInput: (v) => deps.actions.setCreative({ cutoff: v }),
  }, (s) => s.preset.creative.cutoff);
  addKnob(creativeGrid, {
    id: "fx.creative.resonance",
    label: "RESONANCE",
    value: 0.15,
    min: 0,
    max: 1,
    resetValue: 0.15,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setCreative({ resonance: v }),
  }, (s) => s.preset.creative.resonance);
  addKnob(creativeGrid, {
    id: "fx.creative.phaserRate",
    label: "PHASER RATE",
    value: 0.35,
    min: 0.05,
    max: 8,
    curve: "log",
    resetValue: 0.35,
    format: (v) => `${v.toFixed(2)} Hz`,
    onInput: (v) => deps.actions.setCreative({ phaserRate: v }),
  }, (s) => s.preset.creative.phaserRate);
  addKnob(creativeGrid, {
    id: "fx.creative.phaserDepth",
    label: "PHASER DEPTH",
    value: 0.45,
    min: 0,
    max: 1,
    resetValue: 0.45,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setCreative({ phaserDepth: v }),
  }, (s) => s.preset.creative.phaserDepth);
  addKnob(creativeGrid, {
    id: "fx.creative.phaserMix",
    label: "PHASER MIX",
    value: 0,
    min: 0,
    max: 1,
    resetValue: 0,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setCreative({ phaserMix: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.creative.phaserMix);
  creativeSec.appendChild(creativeGrid);
  creativeSec.appendChild(h("div", "hint", "DRIVE cria saturação para leads e synths; CUTOFF/RESONANCE moldam o brilho; PHASER dá movimento estéreo. Use RESET para voltar ao padrão."));

  // BAND EQ
  const eqSec = section("FILTER / BAND EQ");
  const eqOn = toggleButton("ON", () => deps.actions.setEq({ on: !eqGet(lastState!) }), "mini");
  eqSec.querySelector(".section-head")!.appendChild(eqOn);
  addEffectReset(eqSec, () => deps.actions.setEq({ ...DEFAULT_EQ }));
  toggles.push({ btn: eqOn, get: (s) => s.preset.eq.on });
  const eqGrid = h("div", "knob-grid");
  addKnob(eqGrid, {
    id: "fx.eq.low",
    label: "LOW",
    value: 0,
    min: -15,
    max: 15,
    bipolar: true,
    resetValue: 0,
    format: unitKnob("dB"),
    onInput: (v) => deps.actions.setEq({ low: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.eq.low);
  addKnob(eqGrid, {
    id: "fx.eq.mid",
    label: "MID",
    value: 0,
    min: -15,
    max: 15,
    bipolar: true,
    resetValue: 0,
    format: unitKnob("dB"),
    onInput: (v) => deps.actions.setEq({ mid: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.eq.mid);
  addKnob(eqGrid, {
    id: "fx.eq.high",
    label: "HIGH",
    value: 0,
    min: -15,
    max: 15,
    bipolar: true,
    resetValue: 0,
    format: unitKnob("dB"),
    onInput: (v) => deps.actions.setEq({ high: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.eq.high);
  addKnob(eqGrid, {
    id: "fx.eq.midfc",
    label: "MID FREQ",
    value: 1000,
    min: 200,
    max: 6000,
    curve: "log",
    resetValue: 1000,
    format: unitKnob("Hz"),
    onInput: (v) => deps.actions.setEq({ midFc: v }),
  }, (s) => s.preset.eq.midFc);
  addKnob(eqGrid, {
    id: "fx.eq.lowfc",
    label: "LOW FREQ",
    value: 160,
    min: 60,
    max: 400,
    curve: "log",
    resetValue: 160,
    format: unitKnob("Hz"),
    onInput: (v) => deps.actions.setEq({ lowFc: v }),
  }, (s) => s.preset.eq.lowFc);
  addKnob(eqGrid, {
    id: "fx.eq.highfc",
    label: "HIGH FREQ",
    value: 4200,
    min: 1500,
    max: 12000,
    curve: "log",
    resetValue: 4200,
    format: unitKnob("Hz"),
    onInput: (v) => deps.actions.setEq({ highFc: v }),
  }, (s) => s.preset.eq.highFc);
  eqSec.appendChild(eqGrid);

  // COMPRESSOR
  const compSec = section("AMP ENVELOPE / COMPRESSOR");
  const compOn = toggleButton("ON", () => deps.actions.setComp({ on: !compGet(lastState!) }), "mini");
  compSec.querySelector(".section-head")!.appendChild(compOn);
  addEffectReset(compSec, () => deps.actions.setComp({ ...DEFAULT_COMP }));
  toggles.push({ btn: compOn, get: (s) => s.preset.comp.on });
  const compGrid = h("div", "knob-grid");
  addKnob(compGrid, {
    id: "fx.comp.threshold",
    label: "THRESH",
    value: -16,
    min: -48,
    max: 0,
    resetValue: -16,
    format: unitKnob("dB"),
    onInput: (v) => deps.actions.setComp({ threshold: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.comp.threshold);
  addKnob(compGrid, {
    id: "fx.comp.ratio",
    label: "RATIO",
    value: 3.5,
    min: 1,
    max: 20,
    resetValue: 3.5,
    format: (v) => `${v.toFixed(1)}:1`,
    onInput: (v) => deps.actions.setComp({ ratio: v }),
  }, (s) => s.preset.comp.ratio);
  addKnob(compGrid, {
    id: "fx.comp.attack",
    label: "ATTACK",
    value: 0.008,
    min: 0.001,
    max: 0.2,
    curve: "log",
    resetValue: 0.008,
    format: unitKnob("ms"),
    onInput: (v) => deps.actions.setComp({ attack: v }),
  }, (s) => s.preset.comp.attack);
  addKnob(compGrid, {
    id: "fx.comp.release",
    label: "RELEASE",
    value: 0.22,
    min: 0.03,
    max: 1.2,
    curve: "log",
    resetValue: 0.22,
    format: unitKnob("ms"),
    onInput: (v) => deps.actions.setComp({ release: v }),
  }, (s) => s.preset.comp.release);
  addKnob(compGrid, {
    id: "fx.comp.makeup",
    label: "MAKEUP",
    value: 0,
    min: 0,
    max: 18,
    resetValue: 0,
    format: unitKnob("dB"),
    onInput: (v) => deps.actions.setComp({ makeup: v }),
  }, (s) => s.preset.comp.makeup);
  const grMeter = createGainReductionMeter(() => deps.getGainReduction());
  compGrid.appendChild(grMeter.el);
  compSec.appendChild(compGrid);

  // REVERB
  const revSec = section("SPACE / REVERB");
  const revOn = toggleButton("ON", () => deps.actions.setReverb({ on: !revGet(lastState!) }), "mini");
  revSec.querySelector(".section-head")!.appendChild(revOn);
  addEffectReset(revSec, () => deps.actions.setReverb({ ...DEFAULT_REVERB }));
  toggles.push({ btn: revOn, get: (s) => s.preset.reverb.on });
  const revGrid = h("div", "knob-grid");
  addKnob(revGrid, {
    id: "fx.reverb.size",
    label: "SIZE",
    value: 0.42,
    min: 0.05,
    max: 1,
    resetValue: 0.42,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setReverb({ size: v }),
  }, (s) => s.preset.reverb.size);
  addKnob(revGrid, {
    id: "fx.reverb.decay",
    label: "DECAY",
    value: 0.5,
    min: 0.05,
    max: 1,
    resetValue: 0.5,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setReverb({ decay: v }),
  }, (s) => s.preset.reverb.decay);
  addKnob(revGrid, {
    id: "fx.reverb.damp",
    label: "DAMP",
    value: 0.35,
    min: 0,
    max: 1,
    resetValue: 0.35,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setReverb({ damp: v }),
  }, (s) => s.preset.reverb.damp);
  addKnob(revGrid, {
    id: "fx.reverb.mix",
    label: "MIX",
    value: 0.22,
    min: 0,
    max: 1,
    resetValue: 0.22,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setReverb({ mix: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.reverb.mix);
  revSec.appendChild(revGrid);

  // DELAY
  const delaySec = section("TIME / DELAY");
  const delayOn = toggleButton("ON", () => deps.actions.setDelay({ on: !delayGet(lastState!) }), "mini");
  delaySec.querySelector(".section-head")!.appendChild(delayOn);
  addEffectReset(delaySec, () => deps.actions.setDelay({ ...DEFAULT_DELAY }));
  toggles.push({ btn: delayOn, get: (s) => s.preset.delay.on });
  const ping = toggleButton("PING-PONG", () => deps.actions.setDelay({ pingpong: !pingGet(lastState!) }), "mini");
  delaySec.querySelector(".section-head")!.appendChild(ping);
  toggles.push({ btn: ping, get: (s) => s.preset.delay.pingpong });
  const delayGrid = h("div", "knob-grid");
  addKnob(delayGrid, {
    id: "fx.delay.time",
    label: "TIME",
    value: 0.34,
    min: 0.02,
    max: 1.2,
    curve: "log",
    resetValue: 0.34,
    format: unitKnob("ms"),
    onInput: (v) => deps.actions.setDelay({ time: v }),
  }, (s) => s.preset.delay.time);
  addKnob(delayGrid, {
    id: "fx.delay.feedback",
    label: "FEEDBACK",
    value: 0.28,
    min: 0,
    max: 0.92,
    resetValue: 0.28,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setDelay({ feedback: v }),
  }, (s) => s.preset.delay.feedback);
  addKnob(delayGrid, {
    id: "fx.delay.mix",
    label: "MIX",
    value: 0.16,
    min: 0,
    max: 1,
    resetValue: 0.16,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setDelay({ mix: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.delay.mix);
  delaySec.appendChild(delayGrid);

  // CHORUS
  const chorusSec = section("MOD / CHORUS");
  const chorusOn = toggleButton("ON", () => deps.actions.setChorus({ on: !chorusGet(lastState!) }), "mini");
  chorusSec.querySelector(".section-head")!.appendChild(chorusOn);
  addEffectReset(chorusSec, () => deps.actions.setChorus({ ...DEFAULT_CHORUS }));
  toggles.push({ btn: chorusOn, get: (s) => s.preset.chorus.on });
  const chorusGrid = h("div", "knob-grid");
  addKnob(chorusGrid, {
    id: "fx.chorus.rate",
    label: "RATE",
    value: 0.55,
    min: 0.05,
    max: 6,
    curve: "log",
    resetValue: 0.55,
    format: (v) => `${v.toFixed(2)} Hz`,
    onInput: (v) => deps.actions.setChorus({ rate: v }),
  }, (s) => s.preset.chorus.rate);
  addKnob(chorusGrid, {
    id: "fx.chorus.depth",
    label: "DEPTH",
    value: 0.4,
    min: 0,
    max: 1,
    resetValue: 0.4,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setChorus({ depth: v }),
  }, (s) => s.preset.chorus.depth);
  addKnob(chorusGrid, {
    id: "fx.chorus.mix",
    label: "MIX",
    value: 0.18,
    min: 0,
    max: 1,
    resetValue: 0.18,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setChorus({ mix: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.chorus.mix);
  addKnob(chorusGrid, {
    id: "fx.chorus.spread",
    label: "SPREAD",
    value: 0.7,
    min: 0,
    max: 1,
    resetValue: 0.7,
    format: unitKnob("%"),
    onInput: (v) => deps.actions.setChorus({ spread: v }),
  }, (s) => s.preset.chorus.spread);
  chorusSec.appendChild(chorusGrid);

  // GLIDE
  const glideSec = section("PITCH / GLIDE");
  const glideOn = toggleButton("ON", () => deps.actions.setGlide({ on: !glideGet(lastState!) }), "mini");
  glideSec.querySelector(".section-head")!.appendChild(glideOn);
  toggles.push({ btn: glideOn, get: (s) => s.preset.glide.on });
  const glideGrid = h("div", "knob-grid");
  addKnob(glideGrid, {
    id: "fx.glide.time",
    label: "TIME",
    value: 0.12,
    min: 0.01,
    max: 1.2,
    curve: "log",
    resetValue: 0.12,
    format: unitKnob("s"),
    onInput: (v) => deps.actions.setGlide({ time: v }),
    onLearn: (id) => deps.actions.beginLearn(id),
  }, (s) => s.preset.glide.time);
  glideSec.appendChild(glideGrid);
  glideSec.appendChild(
    h("div", "hint", "Glide afeta as partes com legato: ao tocar uma nova nota, a afinação desliza no tempo ajustado."),
  );

  el.appendChild(scenes);
  el.appendChild(creativeSec);
  el.appendChild(eqSec);
  el.appendChild(compSec);
  el.appendChild(revSec);
  el.appendChild(delaySec);
  el.appendChild(chorusSec);
  el.appendChild(glideSec);
  el.appendChild(mappingMenu);

  return {
    el,
    tick: () => grMeter.tick(),
    refresh: (state) => {
      lastState = state;
      for (const k of knobs) k.knob.setValue(k.get(state));
      for (const t of toggles) t.btn.classList.toggle("on", t.get(state));
      const learn = state.ui.learnTarget;
      for (const k of knobs) {
        const id = (k.knob.el.dataset.id ?? "") as string;
        k.knob.setLearn(Boolean(learn) && (learn === id || learn === `part.${id}.volume`));
      }
    },
  };
}

function eqGet(s: AppState): boolean {
  return s.preset.eq.on;
}
function compGet(s: AppState): boolean {
  return s.preset.comp.on;
}
function revGet(s: AppState): boolean {
  return s.preset.reverb.on;
}
function delayGet(s: AppState): boolean {
  return s.preset.delay.on;
}
function chorusGet(s: AppState): boolean {
  return s.preset.chorus.on;
}
function creativeGet(s: AppState): boolean {
  return s.preset.creative.on;
}
function pingGet(s: AppState): boolean {
  return s.preset.delay.pingpong;
}
function glideGet(s: AppState): boolean {
  return s.preset.glide.on;
}

export { dbToGain, formatDb };
