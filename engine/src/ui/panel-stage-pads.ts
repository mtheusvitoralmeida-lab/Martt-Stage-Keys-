/**
 * STATION PADS — interface de performance (MusicalPadsPanel + ChromaticPadGrid +
 * DrumPadGrid + TimbreSelector + painéis secundários).
 *
 * Ordem da tela: cabeçalho → seletor Musical/Drum → painel rápido → grade → barra
 * inferior (Timbres/Sons · Efeitos · Salvar Set). Menus avançados abrem em painéis
 * separados (sheets) para manter a grade livre para tocar.
 */
import type { StagePadsEngine } from "../audio/stage-pads";
import {
  TIMBRE_GROUP_LABELS,
  type DrumPadDraft,
  type PendingSample,
  type StationController,
  type TimbreEntry,
  type TimbreGroup,
} from "../station/controller";
import {
  DRUM_KITS,
  DRUM_KIT_LABELS,
  DRUM_SOUNDS,
  DRUM_SOUND_LABELS,
  MAX_DRUM_PADS,
  MAX_LAYERS,
  MUSICAL_PALETTES,
  NOTE_NAMES,
  OCTAVE_MAX,
  OCTAVE_MIN,
  PAD_COLOR_SWATCHES,
  STATION_GREEN,
  midiLabel,
  musicalPadMidi,
} from "../station/logic";
import type { AppState } from "../state/store";
import type { DrumKitId, DrumPadSlot, DrumSoundId, MusicalMidiMode, MusicalPlayMode, StagePadsState } from "../types";
import { clear, h } from "./dom";
import type { Panel } from "./panels-main";

export interface StagePadsPanelDeps {
  station: StationController;
  pads: StagePadsEngine;
  exitToKeys(): void;
  openDesign?: () => void;
}

/* ------------------------------------------------------------ helpers */

function btn(label: string, cls: string, onClick: (ev: MouseEvent) => void): HTMLButtonElement {
  const b = h("button", `st-btn ${cls}`.trim(), label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

interface SliderHandle {
  el: HTMLElement;
  set(v: number): void;
}

interface SliderOptions {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (v: number) => string;
  onInput: (v: number) => void;
  learn?: () => void;
  cls?: string;
}

function slider(o: SliderOptions): SliderHandle {
  const el = h("div", `st-slider ${o.cls ?? ""}`.trim());
  const top = h("div", "st-slider-top");
  top.appendChild(h("span", "st-slider-label", o.label));
  const out = h("output", "st-slider-value", o.format(o.value));
  top.appendChild(out);
  if (o.learn) {
    const learn = btn("CC", "st-learn", () => o.learn?.());
    learn.title = "Mapear um knob/fader do controlador MIDI (MIDI Learn)";
    top.appendChild(learn);
  }
  el.appendChild(top);
  const input = h("input", "st-range");
  input.type = "range";
  input.min = String(o.min);
  input.max = String(o.max);
  input.step = String(o.step);
  input.value = String(o.value);
  let dragging = false;
  input.addEventListener("pointerdown", () => (dragging = true));
  for (const ev of ["pointerup", "pointercancel", "change", "blur"]) input.addEventListener(ev, () => (dragging = false));
  input.addEventListener("input", () => {
    const v = Number(input.value);
    out.textContent = o.format(v);
    o.onInput(v);
  });
  el.appendChild(input);
  return {
    el,
    set(v: number) {
      if (dragging) return;
      if (input.value !== String(v)) input.value = String(v);
      out.textContent = o.format(v);
    },
  };
}

interface ChipsHandle<T extends string> {
  el: HTMLElement;
  set(v: T): void;
}

function chips<T extends string>(options: Array<{ value: T; label: string }>, current: T, onPick: (v: T) => void, cls = ""): ChipsHandle<T> {
  const el = h("div", `st-chips ${cls}`.trim());
  const map = new Map<T, HTMLButtonElement>();
  for (const o of options) {
    const b = btn(o.label, "st-chip", () => onPick(o.value));
    map.set(o.value, b);
    el.appendChild(b);
  }
  const set = (v: T) => {
    for (const [k, b] of map) b.classList.toggle("on", k === v);
  };
  set(current);
  return { el, set };
}

function swatches(colors: string[], current: string, onPick: (c: string) => void): HTMLElement {
  const el = h("div", "st-swatches");
  for (const c of colors) {
    const b = btn("", "st-swatch", () => {
      el.querySelectorAll(".st-swatch").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
      onPick(c);
    });
    b.style.background = c;
    b.setAttribute("aria-label", `Cor ${c}`);
    b.classList.toggle("on", c.toLowerCase() === current.toLowerCase());
    el.appendChild(b);
  }
  return el;
}

function section(title: string, copy?: string): HTMLElement {
  const el = h("div", "st-section");
  el.appendChild(h("div", "st-section-title", title));
  if (copy) el.appendChild(h("div", "st-section-copy", copy));
  return el;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const secs = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(1)} s`);
const hz = (v: number) => `${Math.round(300 * Math.pow(60, v))} Hz`;

export function createStationLogo(): HTMLImageElement {
  const logo = document.createElement("img");
  logo.className = "st-logo";
  logo.alt = "Station Pads";
  logo.setAttribute("aria-label", "Logo oficial Station Pads");
  logo.dataset.asset = "station-pads-logo.png";
  logo.loading = "eager";
  logo.decoding = "sync";
  const embedded = (window as Window & { MARTT_STATION_LOGO_DATA?: string }).MARTT_STATION_LOGO_DATA;
  if (embedded) logo.src = embedded;
  return logo;
}

/* ------------------------------------------------------------ painel */

export function buildStagePadsPanel(deps: StagePadsPanelDeps): Panel {
  const { station, pads } = deps;
  const el = h("section", "panel panel-station");
  let editMode = false;
  let lastState: StagePadsState = station.state;

  /* ---------------- cabeçalho */
  const header = h("header", "st-header");
  const brand = h("div", "st-brand");
  brand.appendChild(createStationLogo());
  const brandText = h("div", "st-brand-text");
  brandText.appendChild(h("div", "st-brand-sub", "MARTT STAGE KEYS"));
  brand.appendChild(brandText);
  header.appendChild(brand);
  const headActions = h("div", "st-head-actions");
  const soundsBtn = btn("♫", "st-icon st-sounds", () => (lastState.tab === "DRUMS" ? openDrumLibrary() : openTimbrePicker(0)));
  soundsBtn.title = "Abrir biblioteca de sons";
  soundsBtn.setAttribute("aria-label", soundsBtn.title);
  const mixerBtn = btn("≋", "st-icon st-mixer", () => openLayers());
  mixerBtn.title = "Abrir mixer de camadas";
  mixerBtn.setAttribute("aria-label", mixerBtn.title);
  const editBtn = btn("✎", "st-icon", () => {
    editMode = !editMode;
    el.classList.toggle("editing", editMode);
    editBtn.classList.toggle("on", editMode);
    station.cancelLearn();
    hint.textContent = editMode ? "MODO EDIÇÃO: toque em um bloco para personalizar · ✎ para sair" : "";
    hint.classList.toggle("on", editMode);
  });
  editBtn.title = "Editar blocos (cor, volume, som e MIDI)";
  editBtn.setAttribute("aria-label", editBtn.title);
  const keysBtn = btn("🎹", "st-icon", () => deps.exitToKeys());
  keysBtn.title = "Voltar ao Martt Stage Keys";
  keysBtn.setAttribute("aria-label", keysBtn.title);
  const gearBtn = btn("⚙", "st-icon st-gear", () => openSettings());
  gearBtn.title = "Configurações do Station Pads";
  gearBtn.setAttribute("aria-label", gearBtn.title);
  const designBtn = btn("DESIGN", "st-design-btn", () => deps.openDesign?.());
  designBtn.title = "Personalizar somente a aparência do Station Pads";
  headActions.append(soundsBtn, mixerBtn, editBtn, keysBtn, gearBtn, designBtn);
  header.appendChild(headActions);
  el.appendChild(header);

  /* ---------------- seletor de área */
  const tabs = h("nav", "st-tabs");
  const tabMusical = btn("Musical Pads", "st-tab", () => station.setTab("MUSICAL"));
  const tabDrums = btn("Drum Pads", "st-tab", () => station.setTab("DRUMS"));
  tabs.append(tabMusical, tabDrums);
  el.appendChild(tabs);

  // Bancos independentes: cada botão troca um estado persistente completo,
  // sem reutilizar os oito IDs do banco anterior.
  const bankNav = h("div", "st-bank-nav");
  const musicalBankNav = h("div", "st-bank-row");
  const drumBankNav = h("div", "st-bank-row");
  const musicalBankButtons: HTMLButtonElement[] = [];
  const drumBankButtons: HTMLButtonElement[] = [];
  for (let i = 0; i < 6; i++) {
    const mb = btn(`M${i + 1}`, "st-bank-btn", () => station.selectMusicalBank(i));
    mb.title = `Musical Pad ${i + 1}`;
    musicalBankButtons.push(mb);
    musicalBankNav.appendChild(mb);
    const db = btn(`D${i + 1}`, "st-bank-btn", () => station.selectDrumBank(i));
    db.title = `Banco de Drum Pads ${i + 1} · 8 sons independentes`;
    drumBankButtons.push(db);
    drumBankNav.appendChild(db);
  }
  musicalBankNav.prepend(h("span", "st-bank-label", "MUSICAL PADS"));
  drumBankNav.prepend(h("span", "st-bank-label", "DRUM BANKS"));
  bankNav.append(musicalBankNav, drumBankNav);
  el.appendChild(bankNav);

  /* ---------------- painel rápido: MUSICAL */
  const quickMusical = h("div", "st-quick st-quick-musical");
  const qmRow1 = h("div", "st-quick-row");
  const timbreChip = h("button", "st-timbre-chip");
  timbreChip.type = "button";
  timbreChip.title = "Camadas de timbre do conjunto";
  timbreChip.addEventListener("click", () => openLayers());
  const timbreName = h("span", "st-timbre-name", "");
  const timbreStatus = h("span", "st-timbre-status", "");
  timbreChip.append(h("span", "st-timbre-kicker", "PAD ATIVO"), timbreName, timbreStatus);
  const pickBtn = btn("Selecionar Timbre", "st-primary st-pick", () => openTimbrePicker(0));
  const stopMusical = btn("■", "st-stop", () => station.stopAllMusical());
  stopMusical.title = "Desligar todos os blocos";
  stopMusical.setAttribute("aria-label", stopMusical.title);
  qmRow1.append(timbreChip, pickBtn, stopMusical);
  const qmRow2 = h("div", "st-quick-row st-quick-controls");
  const octaveBox = h("div", "st-octave");
  const octDown = btn("−", "st-step", () => station.stepOctave(-1));
  const octLabel = h("div", "st-octave-label", "");
  const octUp = btn("+", "st-step", () => station.stepOctave(1));
  octDown.setAttribute("aria-label", "Baixar oitava");
  octUp.setAttribute("aria-label", "Subir oitava");
  octaveBox.append(octDown, octLabel, octUp);
  const qmVolume = slider({ label: "Volume", min: 0, max: 1, step: 0.01, value: station.state.musical.volume, format: pct, onInput: (v) => station.setMusicalVolume(v), cls: "compact" });
  const qmReverb = slider({ label: "Reverb", min: 0, max: 1, step: 0.01, value: station.state.musical.fx.reverbLevel, format: pct, onInput: (v) => station.setMusicalFx({ reverbLevel: v }), cls: "compact" });
  qmRow2.append(octaveBox, qmVolume.el, qmReverb.el);
  quickMusical.append(qmRow1, qmRow2);
  el.appendChild(quickMusical);

  /* ---------------- painel rápido: DRUMS */
  const quickDrums = h("div", "st-quick st-quick-drums");
  const qdRow1 = h("div", "st-quick-row");
  const kitChips = chips<DrumKitId>(
    DRUM_KITS.map((k) => ({ value: k, label: DRUM_KIT_LABELS[k] })),
    station.state.drums.kit,
    (k) => station.setKit(k),
    "st-kits",
  );
  const qdVolume = slider({ label: "Volume", min: 0, max: 1, step: 0.01, value: station.state.drums.volume, format: pct, onInput: (v) => station.setDrumVolume(v), cls: "compact" });
  qdRow1.append(kitChips.el, qdVolume.el);
  const qdRow2 = h("div", "st-quick-row st-transport");
  const beatLed = h("span", "st-beat");
  const bpmDown = btn("−", "st-step", () => station.setBpm(station.state.clock.bpm - 1));
  const bpmLabel = h("div", "st-bpm", "");
  const bpmUp = btn("+", "st-step", () => station.setBpm(station.state.clock.bpm + 1));
  bpmDown.setAttribute("aria-label", "Diminuir BPM");
  bpmUp.setAttribute("aria-label", "Aumentar BPM");
  const tapBtn = btn("TAP", "st-tap", () => station.tapTempo());
  const loopBtn = btn("▶ Loop", "st-loop", () => station.toggleLoop());
  const patternSel = h("select", "st-select");
  for (const k of DRUM_KITS) {
    const o = document.createElement("option");
    o.value = k;
    o.textContent = `Ritmo ${DRUM_KIT_LABELS[k]}`;
    patternSel.appendChild(o);
  }
  patternSel.addEventListener("change", () => station.setLoopPattern(patternSel.value as DrumKitId));
  const metroBtn = btn("Metrônomo", "st-metro", () => station.toggleMetronome());
  const stopDrums = btn("■", "st-stop", () => {
    station.transport("stop");
    if (station.state.clock.loop) station.toggleLoop();
    if (station.state.clock.metronome) station.toggleMetronome();
    station.stopAllDrums();
  });
  stopDrums.title = "Parar loop, metrônomo e sons";
  stopDrums.setAttribute("aria-label", stopDrums.title);
  qdRow2.append(beatLed, bpmDown, bpmLabel, bpmUp, tapBtn, loopBtn, patternSel, metroBtn, stopDrums);
  quickDrums.append(qdRow1, qdRow2);
  el.appendChild(quickDrums);

  const hint = h("div", "st-hint", "");
  el.appendChild(hint);

  /* ---------------- área central */
  const stage = h("div", "st-stage");
  const musicalGrid = h("div", "st-grid-musical");
  const drumGrid = h("div", "st-grid-drums");
  stage.append(musicalGrid, drumGrid);
  el.appendChild(stage);

  /* ---------------- barra inferior */
  const actions = h("footer", "st-actions");
  const actTimbres = btn("Timbres", "st-action", () => (lastState.tab === "DRUMS" ? openDrumLibrary() : openLayers()));
  const actFx = btn("Efeitos", "st-action", () => openEffects());
  const actSave = btn("Salvar Set", "st-action st-action-save", () => openSets());
  actions.append(actTimbres, actFx, actSave);
  el.appendChild(actions);

  /* ============================================================ grade musical */

  const musicalBlocks: HTMLButtonElement[] = [];
  let musicalSig = "";

  for (let i = 0; i < 12; i++) {
    const b = h("button", "mpad");
    b.type = "button";
    b.dataset.note = NOTE_NAMES[i];
    b.classList.toggle("sharp", NOTE_NAMES[i].includes("#"));
    b.append(h("span", "mpad-note", NOTE_NAMES[i]), h("span", "mpad-sub", ""), h("span", "mpad-midi", ""), h("span", "mpad-level", ""));
    bindMusicalBlock(b, i);
    musicalBlocks.push(b);
    musicalGrid.appendChild(b);
  }

  function bindMusicalBlock(b: HTMLButtonElement, i: number): void {
    const pointers = new Set<number>();
    const longPressed = new Set<number>();
    const editTimers = new Map<number, number>();
    b.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      if (editMode) {
        openBlockEditor(i);
        return;
      }
      try {
        b.setPointerCapture(ev.pointerId);
      } catch {
        /* sem captura */
      }
      pointers.add(ev.pointerId);
      if (station.state.musical.playMode === "HOLD") station.padPress(i);
      editTimers.set(ev.pointerId, window.setTimeout(() => {
        editTimers.delete(ev.pointerId);
        if (pointers.has(ev.pointerId)) {
          longPressed.add(ev.pointerId);
          station.cancelPad(i);
          openBlockEditor(i);
        }
      }, 700));
    });
    const end = (ev: PointerEvent) => {
      if (!pointers.delete(ev.pointerId)) return;
      const wasLongPress = longPressed.delete(ev.pointerId);
      const timer = editTimers.get(ev.pointerId);
      if (timer !== undefined) window.clearTimeout(timer);
      editTimers.delete(ev.pointerId);
      if (!wasLongPress) {
        if (station.state.musical.playMode === "HOLD") station.padRelease(i);
        else station.padPress(i);
      }
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    b.addEventListener("lostpointercapture", end);
    b.addEventListener("contextmenu", (ev) => ev.preventDefault());
    b.addEventListener("keydown", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && !ev.repeat) {
        ev.preventDefault();
        if (editMode) openBlockEditor(i);
        else {
          station.padPress(i);
          if (station.state.musical.playMode === "HOLD") return;
        }
      }
    });
    b.addEventListener("keyup", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && !editMode) station.padRelease(i);
    });
  }

  function syncMusicalActive(): void {
    for (let i = 0; i < 12; i++) musicalBlocks[i].classList.toggle("active", pads.isPadOn(i));
  }
  pads.onPadsChange(syncMusicalActive);

  function renderMusical(s: StagePadsState): void {
    const m = s.musical;
    const sig = JSON.stringify([m.colors, m.activeColor, m.octave, m.midiMode, m.midiBase, m.midiNotes, m.noteVolume, m.layers.map((l) => l.octaveShift)]);
    if (sig === musicalSig) return;
    musicalSig = sig;
    musicalGrid.style.setProperty("--mpad-active", m.activeColor);
    const shift = m.layers[0]?.octaveShift ?? 0;
    for (let i = 0; i < 12; i++) {
      const b = musicalBlocks[i];
      const midi = musicalPadMidi(i, m.octave, shift);
      b.style.setProperty("--mpad-color", m.colors[i]);
      (b.querySelector(".mpad-sub") as HTMLElement).textContent = midiLabel(midi);
      let midiText = "";
      const custom = m.midiNotes[i];
      if (m.midiMode === "CUSTOM" && custom !== null) midiText = `MIDI ${midiLabel(custom)}`;
      else if (m.midiMode === "OCTAVE") midiText = `MIDI ${midiLabel(m.midiBase + i)}`;
      (b.querySelector(".mpad-midi") as HTMLElement).textContent = midiText;
      const level = b.querySelector(".mpad-level") as HTMLElement;
      level.style.width = `${Math.round(m.noteVolume[i] * 100)}%`;
      level.classList.toggle("dim", m.noteVolume[i] < 0.995);
      b.setAttribute("aria-label", `Bloco ${NOTE_NAMES[i]} · nota ${midiLabel(midi)} (MIDI ${midi})`);
    }
  }

  /* ============================================================ grade drums */

  let drumSig = "";
  const drumEls = new Map<string, HTMLButtonElement>();

  pads.onDrumHit((id) => {
    const b = drumEls.get(id);
    if (!b) return;
    b.classList.remove("hit");
    void b.offsetWidth;
    b.classList.add("hit");
  });

  function renderDrums(s: StagePadsState): void {
    const d = s.drums;
    const missing = [...station.runtime.missingSamples].sort().join(",");
    const sig = JSON.stringify([d.size, missing, d.pads.map((p) => [p.id, p.name, p.color, p.source, p.midiNote])]);
    if (sig === drumSig) return;
    drumSig = sig;
    drumGrid.dataset.size = d.size;
    clear(drumGrid);
    drumEls.clear();
    for (const slot of d.pads) {
      const b = h("button", "dpad");
      b.type = "button";
      b.style.setProperty("--dpad-color", slot.color);
      b.appendChild(h("span", "dpad-name", slot.name));
      let detail = "";
      if (slot.source.kind === "factory") detail = `${DRUM_SOUND_LABELS[slot.source.sound]} · kit`;
      else if (slot.source.kind === "sample") detail = `♪ ${slot.source.fileName}`;
      else detail = "sem som";
      b.appendChild(h("span", "dpad-detail", detail));
      if (slot.midiNote !== null) b.appendChild(h("span", "dpad-midi", `MIDI ${midiLabel(slot.midiNote)}`));
      if (station.runtime.missingSamples.has(slot.id)) {
        b.classList.add("missing");
        b.appendChild(h("span", "dpad-warn", "⚠ arquivo ausente"));
      }
      bindDrum(b, slot.id);
      drumEls.set(slot.id, b);
      drumGrid.appendChild(b);
    }
    const add = btn("+ Adicionar Drum Pad", "dpad dpad-add", () => openDrumEditor(null));
    add.disabled = d.pads.length >= MAX_DRUM_PADS;
    drumGrid.appendChild(add);
  }

  function bindDrum(b: HTMLButtonElement, id: string): void {
    let timer: number | null = null;
    let pressed = false;
    let longPressed = false;
    b.addEventListener("pointerdown", (ev) => {
      if (ev.button > 0) return;
      ev.preventDefault();
      if (editMode) {
        openDrumEditor(id);
        return;
      }
      try {
        b.setPointerCapture(ev.pointerId);
      } catch {
        /* sem captura */
      }
      pressed = true;
      longPressed = false;
      timer = window.setTimeout(() => {
        timer = null;
        if (pressed) {
          longPressed = true;
          openDrumEditor(id);
        }
      }, 700);
    });
    const end = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      if (pressed && !longPressed) station.hitDrum(id, 1);
      pressed = false;
      longPressed = false;
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    b.addEventListener("lostpointercapture", end);
    b.addEventListener("contextmenu", (ev) => ev.preventDefault());
    b.addEventListener("keydown", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && !ev.repeat) {
        ev.preventDefault();
        if (editMode) openDrumEditor(id);
        else station.hitDrum(id, 1);
      }
    });
  }

  /* ============================================================ sheets */

  const sheetLayer = h("div", "st-sheet-layer");
  const sheet = h("div", "st-sheet");
  const sheetHead = h("div", "st-sheet-head");
  const sheetTitle = h("div", "st-sheet-title", "");
  const sheetClose = btn("×", "st-sheet-close", () => closeSheet());
  sheetClose.setAttribute("aria-label", "Fechar");
  sheetHead.append(sheetTitle, sheetClose);
  const sheetBody = h("div", "st-sheet-body");
  const sheetFoot = h("div", "st-sheet-foot");
  sheet.append(sheetHead, sheetBody, sheetFoot);
  sheetLayer.appendChild(sheet);
  sheetLayer.addEventListener("pointerdown", (ev) => {
    if (ev.target === sheetLayer) closeSheet();
  });
  el.appendChild(sheetLayer);

  let sheetSync: (() => void) | null = null;
  let sheetOnClose: (() => void) | null = null;

  function openSheet(title: string, build: (body: HTMLElement, foot: HTMLElement) => { sync?: () => void; onClose?: () => void } | void): void {
    closeSheet();
    sheetTitle.textContent = title;
    clear(sheetBody);
    clear(sheetFoot);
    const r = build(sheetBody, sheetFoot) ?? {};
    sheetSync = r.sync ?? null;
    sheetOnClose = r.onClose ?? null;
    sheetFoot.style.display = sheetFoot.childElementCount ? "" : "none";
    sheetLayer.classList.add("open");
    sheetBody.scrollTop = 0;
  }

  function closeSheet(): void {
    if (!sheetLayer.classList.contains("open")) return;
    sheetLayer.classList.remove("open");
    const fn = sheetOnClose;
    sheetOnClose = null;
    sheetSync = null;
    fn?.();
  }

  /* ---------------- biblioteca de timbres (TimbreSelector) */

  function openTimbrePicker(target: number | "new", back?: () => void): void {
    const layers = station.state.musical.layers;
    const current = typeof target === "number" ? layers[target]?.timbreId ?? null : null;
    let selected: string | null = current;
    let group: TimbreGroup | "ALL" = "ALL";
    let query = "";
    let applying = false;
    const title = target === "new" ? "+ Adicionar Pad" : target === 0 ? "Selecionar Timbre" : `Trocar timbre · camada ${target + 1}`;
    openSheet(title, (body, foot) => {
      body.appendChild(
        h(
          "div",
          "st-section-copy",
          target === "new"
            ? "Escolha o som da nova camada. Os 12 blocos tocarão as camadas juntas (até 3)."
            : "Toque em um timbre para pré-escutar. Confirme para usar nos 12 blocos — o som anterior continua até o novo ficar pronto.",
        ),
      );
      const search = h("input", "st-search");
      search.type = "search";
      search.placeholder = "Buscar timbre pelo nome…";
      search.addEventListener("input", () => {
        query = search.value.trim().toLowerCase();
        renderList();
      });
      body.appendChild(search);
      const catalog = station.catalog();
      const groups = (Object.keys(TIMBRE_GROUP_LABELS) as TimbreGroup[]).filter((g) => catalog.some((t) => t.group === g));
      const groupChips = chips<TimbreGroup | "ALL">(
        [{ value: "ALL", label: "Todos" }, ...groups.map((g) => ({ value: g, label: TIMBRE_GROUP_LABELS[g] }))],
        group,
        (g) => {
          group = g;
          groupChips.set(g);
          renderList();
        },
        "st-groups",
      );
      body.appendChild(groupChips.el);
      const list = h("div", "st-timbre-list");
      body.appendChild(list);
      const status = h("div", "st-sheet-status", "");
      body.appendChild(status);

      const row = (t: TimbreEntry): HTMLElement => {
        const r = h("button", "st-timbre-row");
        r.type = "button";
        r.classList.toggle("on", t.id === selected);
        r.classList.toggle("current", t.id === current);
        const txt = h("div", "st-timbre-row-text");
        txt.append(h("div", "st-timbre-row-name", t.name), h("div", "st-timbre-row-detail", t.id === current ? `${t.detail} · em uso` : t.detail));
        r.appendChild(txt);
        r.appendChild(h("span", "st-timbre-play", "▶"));
        r.addEventListener("click", () => {
          selected = t.id;
          list.querySelectorAll(".st-timbre-row").forEach((x) => x.classList.remove("on"));
          r.classList.add("on");
          confirmBtn.disabled = applying || selected === current;
          status.textContent = `Pré-escuta: ${t.name}`;
          void station.previewTimbre(t.id);
        });
        return r;
      };

      const renderList = () => {
        clear(list);
        const items = catalog.filter((t) => (group === "ALL" || t.group === group) && (!query || t.name.toLowerCase().includes(query)));
        let lastGroup: TimbreGroup | null = null;
        for (const t of items.slice(0, 240)) {
          if (t.group !== lastGroup) {
            lastGroup = t.group;
            list.appendChild(h("div", "st-list-group", TIMBRE_GROUP_LABELS[t.group]));
          }
          list.appendChild(row(t));
        }
        if (!items.length) list.appendChild(h("div", "st-empty", "Nenhum timbre encontrado."));
        if (items.length > 240) list.appendChild(h("div", "st-empty", `Mostrando 240 de ${items.length}. Refine a busca.`));
      };

      const cancelBtn = btn("Cancelar", "st-ghost", () => {
        closeSheet();
        back?.();
      });
      const confirmBtn = btn("Confirmar", "st-primary", async () => {
        if (!selected || applying) return;
        applying = true;
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Carregando…";
        status.textContent = `Preparando ${station.timbreName(selected)}…`;
        station.stopPreview();
        const ok = await station.applyTimbre(target, selected);
        applying = false;
        if (ok) {
          closeSheet();
          back?.();
        } else {
          confirmBtn.disabled = false;
          confirmBtn.textContent = "Confirmar";
          status.textContent = "Não foi possível carregar este timbre. O timbre anterior foi mantido.";
        }
      });
      confirmBtn.disabled = !selected || selected === current;
      foot.append(cancelBtn, confirmBtn);
      renderList();
      return { onClose: () => station.stopPreview() };
    });
  }

  /* ---------------- camadas (Timbres) */

  function openLayers(): void {
    openSheet("Timbres do conjunto", (body) => {
      body.appendChild(h("div", "st-section-copy", `Os 12 blocos tocam todas as camadas ligadas ao mesmo tempo (até ${MAX_LAYERS}). Exemplo: Warm Pad + Shimmer Pad uma oitava acima.`));
      const list = h("div", "st-layers");
      body.appendChild(list);
      let sig = "";
      const render = () => {
        const s = station.state.musical;
        const rt = station.runtime;
        const nextSig = JSON.stringify([s.layers.map((l) => [l.id, l.timbreId, l.name, l.on, l.octaveShift]), rt.layerLoading, rt.layerMissing, rt.layerError]);
        if (nextSig === sig) return;
        sig = nextSig;
        clear(list);
        s.layers.forEach((layer, i) => {
          const card = h("div", "st-layer");
          card.classList.toggle("off", !layer.on);
          const head = h("div", "st-layer-head");
          head.appendChild(h("div", "st-layer-name", `${i + 1}. ${layer.name}`));
          let stat = layer.on ? "ligada" : "desligada";
          if (rt.layerLoading[i]) stat = "carregando…";
          if (rt.layerMissing[i]) stat = `⚠ "${rt.layerMissing[i]}" ausente · tocando Warm Pad provisório`;
          if (rt.layerError[i]) stat = `⚠ ${rt.layerError[i]}`;
          head.appendChild(h("div", "st-layer-status", stat));
          card.appendChild(head);
          const ctrl = h("div", "st-layer-ctrl");
          ctrl.appendChild(btn("Trocar", "st-small", () => openTimbrePicker(i, openLayers)));
          ctrl.appendChild(btn(layer.on ? "ON" : "OFF", `st-small st-toggle ${layer.on ? "on" : ""}`, () => station.setLayer(i, { on: !station.state.musical.layers[i].on })));
          const shiftBox = h("div", "st-octave st-octave-small");
          shiftBox.append(
            btn("−", "st-step", () => station.setLayer(i, { octaveShift: Math.max(-1, station.state.musical.layers[i].octaveShift - 1) })),
            h("div", "st-octave-label", `${layer.octaveShift >= 0 ? "+" : ""}${layer.octaveShift} oit.`),
            btn("+", "st-step", () => station.setLayer(i, { octaveShift: Math.min(2, station.state.musical.layers[i].octaveShift + 1) })),
          );
          ctrl.appendChild(shiftBox);
          if (i > 0) ctrl.appendChild(btn("Remover", "st-small st-danger", () => station.removeLayer(i)));
          card.appendChild(ctrl);
          card.appendChild(slider({ label: "Volume da camada", min: 0, max: 1, step: 0.01, value: layer.volume, format: pct, onInput: (v) => station.setLayer(i, { volume: v }), cls: "compact" }).el);
          list.appendChild(card);
        });
        const add = btn("+ Adicionar Pad", "st-primary st-wide", () => openTimbrePicker("new", openLayers));
        add.disabled = s.layers.length >= MAX_LAYERS;
        list.appendChild(add);
      };
      render();
      return { sync: render };
    });
  }

  /* ---------------- efeitos */

  function openEffects(): void {
    if (lastState.tab === "DRUMS") {
      openSheet("Efeitos · Drum Pads", (body, foot) => {
        const d = station.state.drums;
        body.appendChild(h("div", "st-section-copy", "Processamento real aplicado a todos os Drum Pads e ao loop rítmico. O Delay acompanha o BPM."));
        body.append(
          slider({ label: "Volume geral", min: 0, max: 1, step: 0.01, value: d.volume, format: pct, onInput: (v) => station.setDrumVolume(v), learn: () => station.beginCcLearn("station.drums.volume") }).el,
          slider({ label: "Reverb", min: 0, max: 1, step: 0.01, value: d.fx.reverb, format: pct, onInput: (v) => station.setDrumFx({ reverb: v }) }).el,
          slider({ label: `Delay (1/8 · ${station.state.clock.bpm} BPM)`, min: 0, max: 1, step: 0.01, value: d.fx.delay, format: pct, onInput: (v) => station.setDrumFx({ delay: v }) }).el,
          slider({ label: "Filtro (brilho)", min: 0, max: 1, step: 0.01, value: d.fx.filter, format: hz, onInput: (v) => station.setDrumFx({ filter: v }) }).el,
          slider({ label: "Compressor", min: 0, max: 1, step: 0.01, value: d.fx.comp, format: pct, onInput: (v) => station.setDrumFx({ comp: v }) }).el,
        );
        foot.append(
          btn("Restaurar efeitos", "st-ghost", () => {
            station.resetDrumFx();
            openEffects();
          }),
          btn("Pronto", "st-primary", () => closeSheet()),
        );
      });
      return;
    }
    openSheet("Efeitos · Musical Pads", (body, foot) => {
      const m = station.state.musical;
      body.appendChild(h("div", "st-section-copy", "Reverb com cauda real, Delay sincronizado ao BPM, Chorus, Filtro, Compressor e envelope dos blocos."));
      const rev = section("Reverb");
      rev.append(
        slider({ label: "Intensidade (tamanho e cauda)", min: 0, max: 1, step: 0.01, value: m.fx.reverb, format: pct, onInput: (v) => station.setMusicalFx({ reverb: v }) }).el,
        slider({ label: "Nível do efeito", min: 0, max: 1, step: 0.01, value: m.fx.reverbLevel, format: pct, onInput: (v) => station.setMusicalFx({ reverbLevel: v }), learn: () => station.beginCcLearn("station.musical.reverb") }).el,
      );
      body.appendChild(rev);
      const env = section("Envelope dos blocos");
      env.append(
        slider({ label: "Ataque (entrada)", min: 0.005, max: 6, step: 0.005, value: m.attack, format: secs, onInput: (v) => station.setEnvelope({ attack: v }) }).el,
        slider({ label: "Release (cauda ao soltar)", min: 0.05, max: 10, step: 0.05, value: m.release, format: secs, onInput: (v) => station.setEnvelope({ release: v }) }).el,
      );
      body.appendChild(env);
      const more = section("Mais efeitos");
      more.append(
        slider({ label: "Volume geral", min: 0, max: 1, step: 0.01, value: m.volume, format: pct, onInput: (v) => station.setMusicalVolume(v), learn: () => station.beginCcLearn("station.musical.volume") }).el,
        slider({ label: `Delay (1/8 · ${station.state.clock.bpm} BPM)`, min: 0, max: 1, step: 0.01, value: m.fx.delay, format: pct, onInput: (v) => station.setMusicalFx({ delay: v }) }).el,
        slider({ label: "Chorus", min: 0, max: 1, step: 0.01, value: m.fx.chorus, format: pct, onInput: (v) => station.setMusicalFx({ chorus: v }) }).el,
        slider({ label: "Filtro (brilho)", min: 0, max: 1, step: 0.01, value: m.fx.filter, format: hz, onInput: (v) => station.setMusicalFx({ filter: v }), learn: () => station.beginCcLearn("station.musical.filter") }).el,
        slider({ label: "Compressor", min: 0, max: 1, step: 0.01, value: m.fx.comp, format: pct, onInput: (v) => station.setMusicalFx({ comp: v }) }).el,
      );
      body.appendChild(more);
      foot.append(
        btn("Restaurar efeitos", "st-ghost", () => {
          station.resetMusicalFx();
          openEffects();
        }),
        btn("Pronto", "st-primary", () => closeSheet()),
      );
    });
  }

  /* ---------------- sets */

  function openSets(): void {
    openSheet("Salvar Set", (body) => {
      body.appendChild(h("div", "st-section-copy", "Um set guarda os Musical Pads (timbres, oitava, cores, volumes, reverb, ataque/release, MIDI), os Drum Pads (blocos, MP3, cores, volumes, efeitos) e o BPM."));
      const saveRow = h("div", "st-save-row");
      const nameInput = h("input", "st-input");
      nameInput.placeholder = "Nome do set (ex.: Culto domingo)";
      nameInput.maxLength = 40;
      const saveNew = btn("Salvar novo", "st-primary", () => {
        station.saveNewSet(nameInput.value);
        nameInput.value = "";
        render();
      });
      saveRow.append(nameInput, saveNew);
      body.appendChild(saveRow);
      const activeId = station.state.activeSetId;
      const active = activeId ? station.sets.get(activeId) : undefined;
      if (active) {
        body.appendChild(
          btn(`Atualizar "${active.name}" com o estado atual`, "st-ghost st-wide", () => {
            station.updateActiveSet();
            render();
          }),
        );
      }
      const list = h("div", "st-sets");
      body.appendChild(list);
      let confirmDelete: string | null = null;
      const render = (): void => {
        clear(list);
        const sets = station.sets.list();
        if (!sets.length) list.appendChild(h("div", "st-empty", "Nenhum set salvo ainda."));
        for (const set of sets) {
          const card = h("div", "st-set");
          card.classList.toggle("on", set.id === station.state.activeSetId);
          const info = h("div", "st-set-info");
          const nm = h("div", "st-set-name", set.name);
          const when = new Date(set.updatedAt);
          info.append(nm, h("div", "st-set-meta", `${set.musical.layers.map((l) => l.name).join(" + ")} · ${set.drums.pads.length} drum pads · ${set.clock.bpm} BPM · ${when.toLocaleDateString()} ${when.toLocaleTimeString().slice(0, 5)}`));
          card.appendChild(info);
          const acts = h("div", "st-set-actions");
          acts.append(
            btn("Carregar", "st-small st-primary", async () => {
              await station.loadSet(set.id);
              closeSheet();
            }),
            btn("Renomear", "st-small", () => {
              const input = h("input", "st-input");
              input.value = set.name;
              input.maxLength = 40;
              nm.replaceWith(input);
              input.focus();
              input.select();
              let done = false;
              const finish = (save: boolean) => {
                if (done) return;
                done = true;
                if (save) station.renameSet(set.id, input.value);
                render();
              };
              input.addEventListener("keydown", (ev) => {
                if (ev.key === "Enter") finish(true);
                if (ev.key === "Escape") finish(false);
              });
              input.addEventListener("blur", () => finish(true));
            }),
            btn("Duplicar", "st-small", () => {
              station.duplicateSet(set.id);
              render();
            }),
            btn(confirmDelete === set.id ? "Confirmar exclusão" : "Excluir", "st-small st-danger", () => {
              if (confirmDelete !== set.id) {
                confirmDelete = set.id;
                render();
                return;
              }
              confirmDelete = null;
              station.deleteSet(set.id);
              render();
            }),
          );
          card.appendChild(acts);
          list.appendChild(card);
        }
      };
      render();
    });
  }

  /* ---------------- configurações (⚙) */

  function openSettings(): void {
    openSheet("Configurações · Station Pads", (body) => {
      const m = station.state.musical;
      const play = section("Modo de toque dos Musical Pads", "Liga/Desliga: um toque liga e outro desliga (vários juntos). Segurar: soa enquanto o dedo estiver no bloco. Solo: um bloco por vez, com transição suave.");
      const playChips = chips<MusicalPlayMode>(
        [
          { value: "LATCH", label: "Liga/Desliga" },
          { value: "HOLD", label: "Segurar" },
          { value: "SOLO", label: "Solo" },
        ],
        m.playMode,
        (v) => {
          station.setPlayMode(v);
          playChips.set(v);
        },
      );
      play.appendChild(playChips.el);
      body.appendChild(play);

      const colors = section("Cores dos blocos", "Paletas prontas, ou toque em ✎ no topo e depois em um bloco para mudar só a cor dele.");
      const palChips = chips<string>(
        Object.entries(MUSICAL_PALETTES).map(([k, p]) => ({ value: k, label: p.label })),
        "",
        (k) => {
          station.applyPalette(k);
          palChips.set(k);
        },
      );
      colors.appendChild(palChips.el);
      colors.appendChild(h("div", "st-mini-label", "Cor da nota ativa"));
      colors.appendChild(swatches(["#39FF14", "#00C853", "#FFFFFF", "#00E5FF", "#FFD600", "#FF6D00", "#FF1744", "#D500F9"], m.activeColor, (c) => station.setActiveColor(c)));
      body.appendChild(colors);

      const midi = section("Mapeamento MIDI dos 12 blocos", "Oitava: 12 teclas seguidas do controlador tocam os blocos. Personalizado: cada bloco aprende uma tecla. As teclas usadas pelos blocos não tocam o teclado principal. Convenção: C4 = MIDI 60 (dó central).");
      midi.appendChild(
        chips<MusicalMidiMode>(
          [
            { value: "OFF", label: "Desligado" },
            { value: "OCTAVE", label: "Oitava" },
            { value: "CUSTOM", label: "Personalizado" },
          ],
          m.midiMode,
          (v) => {
            station.setMidiMode(v);
            openSettings();
          },
        ).el,
      );
      if (m.midiMode === "OCTAVE") {
        const base = h("div", "st-octave st-octave-wide");
        base.append(
          btn("− 1 oit.", "st-step", () => {
            station.setMidiBase(station.state.musical.midiBase - 12);
            openSettings();
          }),
          h("div", "st-octave-label", `${midiLabel(m.midiBase)} … ${midiLabel(m.midiBase + 11)} (MIDI ${m.midiBase}–${m.midiBase + 11})`),
          btn("+ 1 oit.", "st-step", () => {
            station.setMidiBase(station.state.musical.midiBase + 12);
            openSettings();
          }),
        );
        midi.appendChild(base);
      }
      if (m.midiMode === "CUSTOM") {
        const grid = h("div", "st-midi-map");
        NOTE_NAMES.forEach((n, i) => {
          const rowEl = h("div", "st-midi-row");
          const assigned = m.midiNotes[i];
          rowEl.append(h("span", "st-midi-note", n), h("span", "st-midi-val", assigned === null ? "—" : `${midiLabel(assigned)} (${assigned})`));
          const learning = station.runtime.learn?.kind === "musical" && station.runtime.learn.index === i;
          rowEl.append(
            btn(learning ? "Aguardando…" : "Aprender", `st-small ${learning ? "on" : ""}`, () => {
              station.learnMusicalNote(i);
              openSettings();
            }),
            btn("Limpar", "st-small", () => {
              station.clearMusicalNote(i);
              openSettings();
            }),
          );
          grid.appendChild(rowEl);
        });
        midi.appendChild(grid);
      }
      body.appendChild(midi);

      const drums = section("Drum Pads", "Tamanho da grade e compatibilidade com baterias eletrônicas (General MIDI, canal 10: 36 bumbo, 38 caixa, 42 chimbal…).");
      const sizeChips = chips<"L" | "M" | "S">(
        [
          { value: "L", label: "Blocos grandes" },
          { value: "M", label: "Médios" },
          { value: "S", label: "Compactos" },
        ],
        station.state.drums.size,
        (v) => {
          station.setDrumSize(v);
          sizeChips.set(v);
        },
      );
      drums.appendChild(sizeChips.el);
      const gmOn = station.state.drums.gmChannel10;
      drums.appendChild(
        btn(gmOn ? "GM canal 10: ligado" : "GM canal 10: desligado", `st-small st-toggle ${gmOn ? "on" : ""}`, () => {
          station.setGmChannel10(!station.state.drums.gmChannel10);
          openSettings();
        }),
      );
      let confirmKit = false;
      const restoreKit = btn("Restaurar Drum Pads de fábrica", "st-small st-danger", () => {
        if (!confirmKit) {
          confirmKit = true;
          restoreKit.textContent = "Toque de novo para confirmar";
          return;
        }
        station.restoreFactoryDrums();
        openSettings();
      });
      drums.appendChild(restoreKit);
      body.appendChild(drums);

      const reset = section("Restaurar", "Volta o Station Pads ao padrão de fábrica (os sets salvos são mantidos).");
      let confirmReset = false;
      const resetBtn = btn("Restaurar Station Pads", "st-small st-danger", async () => {
        if (!confirmReset) {
          confirmReset = true;
          resetBtn.textContent = "Toque de novo para confirmar";
          return;
        }
        await station.resetAll();
        closeSheet();
      });
      reset.appendChild(resetBtn);
      body.appendChild(reset);
      if (station.runtime.storageWarning) body.appendChild(h("div", "st-warn", station.runtime.storageWarning));
    });
  }

  /* ---------------- editor de bloco musical */

  function openBlockEditor(i: number): void {
    openSheet(`Bloco ${NOTE_NAMES[i]}`, (body, foot) => {
      const m = station.state.musical;
      const midi = musicalPadMidi(i, m.octave, m.layers[0]?.octaveShift ?? 0);
      body.appendChild(h("div", "st-section-copy", `Nota real: ${midiLabel(midi)} (MIDI ${midi}) na oitava ${m.octave}. Timbre: ${m.layers.filter((l) => l.on).map((l) => l.name).join(" + ") || "nenhum"}.`));
      const color = section("Cor do bloco");
      color.appendChild(swatches([...PAD_COLOR_SWATCHES, MUSICAL_PALETTES.verde.colors[0]], m.colors[i], (c) => station.setPadColor(i, c)));
      body.appendChild(color);
      const vol = section("Volume desta nota");
      vol.appendChild(slider({ label: NOTE_NAMES[i], min: 0, max: 1, step: 0.01, value: m.noteVolume[i], format: pct, onInput: (v) => station.setNoteVolume(i, v) }).el);
      body.appendChild(vol);
      const midiSec = section("Tecla MIDI do bloco");
      const assigned = m.midiNotes[i];
      midiSec.appendChild(h("div", "st-mini-label", assigned === null ? (m.midiMode === "OCTAVE" ? `Modo oitava: ${midiLabel(m.midiBase + i)} (MIDI ${m.midiBase + i})` : "Nenhuma tecla atribuída") : `Atribuída: ${midiLabel(assigned)} (MIDI ${assigned})`));
      const learnRow = h("div", "st-row");
      learnRow.append(
        btn("Aprender tecla", "st-small", () => {
          station.learnMusicalNote(i);
          closeSheet();
        }),
        btn("Limpar", "st-small", () => {
          station.clearMusicalNote(i);
          station.cancelPad(i);
          openBlockEditor(i);
        }),
      );
      midiSec.appendChild(learnRow);
      body.appendChild(midiSec);
      foot.append(btn("Pronto", "st-primary", () => closeSheet()));
    });
  }

  /* ---------------- biblioteca de sons (drums) */

  function openDrumLibrary(): void {
    openSheet("Biblioteca de sons · Drum Pads", (body) => {
      body.appendChild(h("div", "st-section-copy", "Toque para ouvir. “+ Grade” cria um bloco com o som no kit atual. Para usar seus próprios sons: + Adicionar Drum Pad › Importar áudio."));
      const kitRow = chips<DrumKitId>(DRUM_KITS.map((k) => ({ value: k, label: DRUM_KIT_LABELS[k] })), station.state.drums.kit, (k) => {
        station.setKit(k);
        kitRow.set(k);
      });
      body.appendChild(kitRow.el);
      const list = h("div", "st-sound-list");
      DRUM_SOUNDS.forEach((sound, idx) => {
        const rowEl = h("div", "st-sound-row");
        const play = btn(`▶ ${DRUM_SOUND_LABELS[sound]}`, "st-sound-play", () => pads.previewBuffer(pads.factoryBuffer(sound), 0.8, 0, 1));
        const add = btn("+ Grade", "st-small", () => {
          void station.saveDrumPad({
            id: null,
            name: DRUM_SOUND_LABELS[sound].toUpperCase(),
            color: PAD_COLOR_SWATCHES[idx % PAD_COLOR_SWATCHES.length],
            volume: 0.75,
            pitch: 0,
            tone: 0.9,
            reverb: 0.08,
            effect: "none",
            effectAmount: 0,
            role: null,
            source: { kind: "factory", sound },
            pending: null,
          });
        });
        add.disabled = station.state.drums.pads.length >= MAX_DRUM_PADS;
        rowEl.append(play, add);
        list.appendChild(rowEl);
      });
      body.appendChild(list);
      body.appendChild(btn("+ Adicionar Drum Pad", "st-primary st-wide", () => openDrumEditor(null)));
      return { onClose: () => pads.stopDrumPreview() };
    });
  }

  /* ---------------- editor de Drum Pad (+ Adicionar / editar / substituir / excluir) */

  function openDrumEditor(id: string | null): void {
    const slot: DrumPadSlot | undefined = id ? station.state.drums.pads.find((p) => p.id === id) : undefined;
    if (!slot && station.state.drums.pads.length >= MAX_DRUM_PADS) return;
    const draft: DrumPadDraft = slot
      ? { id: slot.id, name: slot.name, color: slot.color, volume: slot.volume, pitch: slot.pitch, tone: slot.tone, reverb: slot.reverb, effect: slot.effect, effectAmount: slot.effectAmount, role: slot.role, source: slot.source, pending: null }
      : { id: null, name: "", color: PAD_COLOR_SWATCHES[station.state.drums.pads.length % PAD_COLOR_SWATCHES.length], volume: 0.75, pitch: 0, tone: 0.9, reverb: 0.08, effect: "none", effectAmount: 0, role: null, source: { kind: "empty" }, pending: null };
    openSheet(slot ? `Editar · ${slot.name}` : "+ Adicionar Drum Pad", (body, foot) => {
      const src = section("Som do bloco");
      const fileStatus = h("div", "st-file-status", "");
      const nameInput = h("input", "st-input");
      const roleSel = h("select", "st-select st-wide");
      const describe = () => {
        fileStatus.classList.remove("error");
        if (draft.pending) fileStatus.textContent = `✓ ${draft.pending.fileName} · ${draft.pending.duration.toFixed(2)} s · ${draft.pending.format.toUpperCase()} — pronto para associar`;
        else if (draft.source.kind === "sample")
          fileStatus.textContent = station.runtime.missingSamples.has(draft.id ?? "")
            ? `⚠ ${draft.source.fileName} não está mais no aparelho. Importe o arquivo de novo.`
            : `Áudio: ${draft.source.fileName} · ${draft.source.duration.toFixed(2)} s`;
        else if (draft.source.kind === "factory") fileStatus.textContent = `Som de fábrica: ${DRUM_SOUND_LABELS[draft.source.sound]} (kit ${DRUM_KIT_LABELS[station.state.drums.kit]})`;
        else fileStatus.textContent = "Nenhum som escolhido ainda.";
      };
      const importBtn = btn(slot?.source.kind === "sample" ? "Substituir arquivo" : "Importar áudio", "st-primary st-wide", async () => {
        importBtn.disabled = true;
        importBtn.textContent = "Lendo arquivo…";
        const res = await station.importAudio();
        importBtn.disabled = false;
        importBtn.textContent = "Importar outro áudio";
        if (!res) return;
        if ("error" in res) {
          fileStatus.textContent = `✕ ${res.error} Nada foi associado ao bloco.`;
          fileStatus.classList.add("error");
          return;
        }
        const pending: PendingSample = res;
        draft.pending = pending;
        if (!nameInput.value.trim()) {
          nameInput.value = pending.fileName.replace(/\.[a-z0-9]+$/i, "").toUpperCase().slice(0, 18);
          draft.name = nameInput.value;
        }
        soundChips.set("" as DrumSoundId);
        describe();
        station.previewDraft(draft);
      });
      src.appendChild(importBtn);
      src.appendChild(fileStatus);
      src.appendChild(h("div", "st-mini-label", "ou escolha um som da biblioteca de fábrica"));
      const soundChips = chips<DrumSoundId>(
        DRUM_SOUNDS.map((s) => ({ value: s, label: DRUM_SOUND_LABELS[s] })),
        draft.source.kind === "factory" ? draft.source.sound : ("" as DrumSoundId),
        (s) => {
          draft.pending = null;
          draft.source = { kind: "factory", sound: s };
          const current = nameInput.value.trim().toUpperCase();
          if (!current || DRUM_SOUNDS.some((x) => DRUM_SOUND_LABELS[x].toUpperCase() === current)) {
            nameInput.value = DRUM_SOUND_LABELS[s].toUpperCase();
            draft.name = nameInput.value;
          }
          soundChips.set(s);
          describe();
          station.previewDraft(draft);
        },
        "st-sound-chips",
      );
      src.appendChild(soundChips.el);
      src.appendChild(btn("▶ Pré-escutar", "st-ghost st-wide", () => station.previewDraft(draft)));
      body.appendChild(src);

      const look = section("Nome e cor");
      nameInput.maxLength = 18;
      nameInput.placeholder = "Nome do bloco (ex.: KICK, VOZ, FX)";
      nameInput.value = draft.name;
      nameInput.addEventListener("input", () => (draft.name = nameInput.value));
      look.appendChild(nameInput);
      look.appendChild(swatches(PAD_COLOR_SWATCHES, draft.color, (c) => (draft.color = c)));
      body.appendChild(look);

      const mix = section("Volume e tom");
      // O editor precisa responder como uma mesa de performance: mudanças
      // sonoras no rascunho devem ser audíveis antes da confirmação.
      const previewEdited = (): void => {
        station.previewDraft(draft);
      };
      mix.append(
        slider({ label: "Volume", min: 0, max: 1, step: 0.01, value: draft.volume, format: pct, onInput: (v) => { draft.volume = v; previewEdited(); } }).el,
        slider({ label: "Afinação", min: -12, max: 12, step: 1, value: draft.pitch, format: (v) => `${v > 0 ? "+" : ""}${v} st`, onInput: (v) => { draft.pitch = v; previewEdited(); } }).el,
        slider({ label: "Brilho", min: 0, max: 1, step: 0.01, value: draft.tone, format: pct, onInput: (v) => { draft.tone = v; previewEdited(); } }).el,
        slider({ label: "Reverb individual", min: 0, max: 1, step: 0.01, value: draft.reverb, format: pct, onInput: (v) => { draft.reverb = v; previewEdited(); } }).el,
      );
      const effectSel = h("select", "st-select st-wide") as HTMLSelectElement;
      for (const [value, label] of [["none", "Sem efeito"], ["reverb", "Reverb"], ["delay", "Delay"], ["filter", "Filtro"], ["chorus", "Chorus"], ["phaser", "Phaser"], ["compressor", "Compressor"]] as const) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        effectSel.appendChild(option);
      }
      effectSel.value = draft.effect;
      effectSel.addEventListener("change", () => {
        draft.effect = effectSel.value as DrumPadDraft["effect"];
        station.previewDraft(draft);
      });
      mix.appendChild(h("div", "st-mini-label", "Efeito exclusivo deste pad"));
      mix.appendChild(effectSel);
      mix.appendChild(slider({ label: "Intensidade do efeito", min: 0, max: 1, step: 0.01, value: draft.effectAmount, format: pct, onInput: (v) => { draft.effectAmount = v; previewEdited(); } }).el);
      mix.appendChild(h("div", "st-mini-label", "Usar no loop rítmico como"));
      const none = document.createElement("option");
      none.value = "";
      none.textContent = "Não usar no loop";
      roleSel.appendChild(none);
      for (const s of ["kick", "snare", "clap", "hat", "openhat", "cymbal", "shaker", "perc"] as DrumSoundId[]) {
        const o = document.createElement("option");
        o.value = s;
        o.textContent = DRUM_SOUND_LABELS[s];
        roleSel.appendChild(o);
      }
      roleSel.value = draft.role ?? "";
      roleSel.addEventListener("change", () => (draft.role = (roleSel.value || null) as DrumSoundId | null));
      mix.appendChild(roleSel);
      body.appendChild(mix);

      if (slot) {
        const midiSec = section("Tecla/pad MIDI");
        midiSec.appendChild(h("div", "st-mini-label", slot.midiNote === null ? "Nenhuma nota aprendida (GM canal 10 continua valendo)" : `Nota: ${midiLabel(slot.midiNote)} (MIDI ${slot.midiNote})`));
        const r = h("div", "st-row");
        r.append(
          btn("Aprender nota", "st-small", () => {
            station.learnDrumNote(slot.id);
            closeSheet();
          }),
          btn("Limpar", "st-small", () => {
            station.clearDrumNote(slot.id);
            openDrumEditor(slot.id);
          }),
        );
        midiSec.appendChild(r);
        body.appendChild(midiSec);
      }

      describe();
      if (slot) {
        let confirmDel = false;
        const del = btn("Excluir", "st-danger", () => {
          if (!confirmDel) {
            confirmDel = true;
            del.textContent = "Confirmar exclusão";
            return;
          }
          station.deleteDrumPad(slot.id);
          closeSheet();
        });
        foot.appendChild(del);
      }
      foot.appendChild(btn("Cancelar", "st-ghost", () => closeSheet()));
      const ok = btn("Confirmar", "st-primary", async () => {
        draft.name = nameInput.value;
        ok.disabled = true;
        const saved = await station.saveDrumPad(draft);
        ok.disabled = false;
        if (saved) closeSheet();
      });
      foot.appendChild(ok);
      return { onClose: () => pads.stopDrumPreview() };
    });
  }

  /* ============================================================ refresh */

  function refresh(state: AppState): void {
    const s = state.pads;
    lastState = s;
    const isDrums = s.tab === "DRUMS";
    el.dataset.area = isDrums ? "drums" : "musical";
    tabMusical.classList.toggle("on", !isDrums);
    tabDrums.classList.toggle("on", isDrums);
    tabMusical.setAttribute("aria-pressed", String(!isDrums));
    tabDrums.setAttribute("aria-pressed", String(isDrums));
    musicalBankButtons.forEach((b, i) => b.classList.toggle("on", i === s.activeMusicalBank));
    drumBankButtons.forEach((b, i) => b.classList.toggle("on", i === s.activeDrumBank));
    musicalBankNav.classList.toggle("muted", isDrums);
    drumBankNav.classList.toggle("muted", !isDrums);
    actTimbres.textContent = isDrums ? "Sons" : "Timbres";

    const m = s.musical;
    const rt = station.runtime;
    const on = m.layers.filter((l) => l.on);
    timbreName.textContent = on.length ? on.map((l) => l.name).join(" + ") : "Nenhuma camada ligada";
    let status = `${m.layers.length} camada${m.layers.length > 1 ? "s" : ""} · ${m.playMode === "LATCH" ? "liga/desliga" : m.playMode === "HOLD" ? "segurar" : "solo"}`;
    if (rt.layerLoading.some(Boolean)) status = "carregando…";
    const missing = rt.layerMissing.filter(Boolean);
    if (missing.length) status = `⚠ ausente: ${missing.join(", ")}`;
    const errors = rt.layerError.filter(Boolean);
    if (errors.length) status = `⚠ ${errors[0]}`;
    timbreStatus.textContent = status;
    timbreChip.classList.toggle("warn", missing.length > 0 || errors.length > 0);
    octLabel.textContent = `Oitava ${m.octave}`;
    octDown.disabled = m.octave <= OCTAVE_MIN;
    octUp.disabled = m.octave >= OCTAVE_MAX;
    qmVolume.set(m.volume);
    qmReverb.set(m.fx.reverbLevel);

    kitChips.set(s.drums.kit);
    qdVolume.set(s.drums.volume);
    bpmLabel.textContent = `${s.clock.bpm} BPM`;
    loopBtn.classList.toggle("on", s.clock.loop);
    loopBtn.textContent = s.clock.loop ? "❚❚ Loop" : "▶ Loop";
    metroBtn.classList.toggle("on", s.clock.metronome);
    if (patternSel.value !== s.clock.loopPattern) patternSel.value = s.clock.loopPattern;

    if (rt.learn) hint.textContent = rt.learn.kind === "musical" ? `MIDI LEARN: toque no controlador a tecla do bloco ${NOTE_NAMES[rt.learn.index]} · toque aqui para cancelar` : "MIDI LEARN: toque o pad/tecla do controlador · toque aqui para cancelar";
    else hint.textContent = editMode ? "MODO EDIÇÃO: toque em um bloco para personalizar · ✎ para sair" : "";
    hint.classList.toggle("on", !!hint.textContent);

    renderMusical(s);
    renderDrums(s);
    syncMusicalActive();
    sheetSync?.();
  }

  hint.addEventListener("click", () => {
    if (station.runtime.learn) station.cancelLearn();
  });

  function tick(): void {
    const running = pads.isRunning();
    const step = station.runtime.step;
    beatLed.classList.toggle("on", running && step >= 0 && step % 4 === 0);
    beatLed.classList.toggle("accent", running && step % 16 === 0);
  }

  el.style.setProperty("--st-green", STATION_GREEN);
  return { el, refresh, tick };
}
