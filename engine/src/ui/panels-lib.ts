/**
 * Painéis SOUND (biblioteca + ADD SF2), PRESET, MIDI (monitor + learn) e ZONES
 * (layers/split). Todos os botões executam ações reais.
 */

import {
  PART_IDS,
  describeTarget,
  midiToName,
  type PartId,
  type PresetData,
  type ZoneMode,
} from "../types";
import { FACTORY_PRESETS, allPresets } from "../state/presets";
import type { AppState, TabId } from "../state/store";
import type { Library, LibraryItem } from "../state/library";
import { formatMidiEvent, type MidiDeviceInfo, type MidiMonitorEntry } from "../midi/input";
import { formatBytes, h } from "./dom";

export interface LibActions {
  assignInstrument(itemId: string): void;
  toggleFavoriteItem(itemId: string): void;
  deleteItem(itemId: string): void;
  importSf2(): void;
  setSf2Search(query: string): void;
  setSf2Tab(tab: "FACTORY" | "MYSF2" | "IMPORTED" | "FAVORITES"): void;
  setActivePart(part: PartId): void;
  loadPreset(id: string): void;
  savePreset(): void;
  overwritePreset(): void;
  savePresetAs(): void;
  duplicatePreset(id: string): void;
  deletePreset(id: string): void;
  toggleFavoritePreset(id: string): void;
  importPreset(): void;
  exportPreset(): void;
  setZone(part: PartId, zone: ZoneMode): void;
  setSplit(midi: number): void;
  quickLayer(): void;
  quickSplit(): void;
  setMidiChannel(channel: number | "any"): void;
  toggleProgramChange(): void;
  removeMapping(id: string): void;
  cancelLearn(): void;
  clearMidiLog(): void;
  setTab(tab: TabId): void;
}

export interface LibPanelDeps {
  actions: LibActions;
  library: Library;
  getMidiLog(): MidiMonitorEntry[];
  getMidiDevices(): MidiDeviceInfo[];
  getMidiStatus(): { available: boolean; error: string | null; sysex: boolean };
  getInstrumentName(part: PartId): string;
}

export interface Panel {
  el: HTMLElement;
  refresh(state: AppState): void;
}

/** Horário real da mensagem MIDI (mm:ss.mmm). */
function formatClock(timestamp: number): string {
  const total = Math.max(0, timestamp);
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const millis = Math.floor(total % 1000);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(
    millis,
  ).padStart(3, "0")}`;
}

function section(title: string): HTMLElement {
  const el = h("div", "section");
  const head = h("div", "section-head");
  head.appendChild(h("span", "section-title", title));
  el.appendChild(head);
  return el;
}

function button(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
  const b = h("button", `btn ${cls}`.trim(), label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

/** ---------------------------------------------------------------- SOUND */

export function buildSoundPanel(deps: LibPanelDeps): Panel {
  const el = h("div", "panel panel-sound");

  const tabBar = h("div", "sub-tabs");
  const tabs: { id: "FACTORY" | "MYSF2" | "IMPORTED" | "FAVORITES"; label: string }[] = [
    { id: "FACTORY", label: "FACTORY SOUNDS" },
    { id: "MYSF2", label: "MY SF2" },
    { id: "IMPORTED", label: "IMPORTED" },
    { id: "FAVORITES", label: "FAVORITES" },
  ];
  const tabButtons = new Map<string, HTMLButtonElement>();
  for (const t of tabs) {
    const b = button(t.label, () => deps.actions.setSf2Tab(t.id), "sub-tab");
    tabBar.appendChild(b);
    tabButtons.set(t.id, b);
  }

  const tools = h("div", "tools-row");
  const search = h("input", "search-input") as HTMLInputElement;
  search.type = "search";
  search.placeholder = "Pesquisar som, categoria…";
  search.addEventListener("input", () => deps.actions.setSf2Search(search.value));
  const addBtn = button("+ ADD SF2", () => deps.actions.importSf2(), "primary");
  tools.appendChild(search);
  tools.appendChild(addBtn);

  const list = h("div", "list");
  const bankInfo = h("div", "bank-info");
  bankInfo.style.display = "none";

  const hint = h(
    "div",
    "hint",
    "ADD SF2 lê arquivos .SF2 reais: bancos, presets, instrumentos, Program Change e pontos de loop.",
  );

  // Console contextual aberta pelo toque longo em uma parte na tela KEYS.
  const toneConsole = section("TONE CONSOLE · SEGURE UMA PARTE");
  const toneMeta = h("div", "tone-console-meta", "PIANO · escolha um timbre para a parte ativa");
  const toneActive = h("div", "tone-active-part");
  const toneActiveLabel = h("span", "tone-active-label", "PARTE ATIVA");
  const toneActiveValue = h("strong", "tone-active-value", "PIANO");
  const toneActiveInstrument = h("span", "tone-active-instrument", "—");
  toneActive.appendChild(toneActiveLabel);
  toneActive.appendChild(toneActiveValue);
  toneActive.appendChild(toneActiveInstrument);
  const toneTools = h("div", "tone-console-tools");
  toneTools.appendChild(button("+ ADD SF2", () => deps.actions.importSf2(), "primary"));
  toneTools.appendChild(button("ABRIR PRESETS", () => deps.actions.setTab("PRESET"), "accent-outline"));
  const toneGrid = h("div", "tone-grid");
  const quickPartBar = h("div", "tone-quick-parts");
  quickPartBar.appendChild(h("span", "tone-quick-label", "DESTINO RÁPIDO"));
  const quickPartButtons = new Map<PartId, HTMLButtonElement>();
  for (const part of PART_IDS) {
    const quickPart = button(part, () => deps.actions.setActivePart(part), "tone-quick-part");
    quickPart.title = `Selecionar ${part} como parte ativa; depois toque em um timbre`;
    quickPartBar.appendChild(quickPart);
    quickPartButtons.set(part, quickPart);
  }
  const tonePartPicker = h("div", "tone-part-picker");
  tonePartPicker.appendChild(h("div", "tone-part-picker-title", "ESCOLHA A PARTE ATIVA"));
  const pendingTone = { id: "" };
  let suppressToneClick = false;
  let toneHoldTimer: number | null = null;
  for (const part of PART_IDS) {
    const partButton = button(part, () => {
      if (!pendingTone.id) return;
      deps.actions.setActivePart(part);
      deps.actions.assignInstrument(pendingTone.id);
      pendingTone.id = "";
      tonePartPicker.classList.remove("visible");
    }, "tone-part-option");
    tonePartPicker.appendChild(partButton);
  }
  const factoryItems = deps.library.search("", "FACTORY").slice(0, 12);
  for (const item of factoryItems) {
    const tone = button(item.name, () => {
      if (suppressToneClick) {
        suppressToneClick = false;
        return;
      }
      deps.actions.assignInstrument(item.id);
    }, "tone-card");
    tone.title = `Aplicar ${item.name} à parte ativa`;
    tone.addEventListener("pointerdown", () => {
      toneHoldTimer = window.setTimeout(() => {
        pendingTone.id = item.id;
        suppressToneClick = true;
        tonePartPicker.classList.add("visible");
      }, 520);
    });
    const cancelToneHold = (): void => {
      if (toneHoldTimer !== null) window.clearTimeout(toneHoldTimer);
      toneHoldTimer = null;
    };
    tone.addEventListener("pointerup", cancelToneHold);
    tone.addEventListener("pointercancel", cancelToneHold);
    tone.addEventListener("pointerleave", cancelToneHold);
    toneGrid.appendChild(tone);
  }
  const presetGrid = h("div", "preset-palette");
  let presetSig = "";
  function renderPresetPalette(): void {
    const presets = allPresets();
    const nextSig = presets.map((preset) => `${preset.id}:${preset.name}:${preset.favorite ? 1 : 0}`).join("|");
    if (nextSig === presetSig) return;
    presetSig = nextSig;
    presetGrid.textContent = "";
    for (const preset of presets) {
      const presetButton = button(`${preset.factory ? "FACTORY" : "USER"} · ${preset.name}`, () => deps.actions.loadPreset(preset.id), "preset-palette-item");
      presetButton.title = `Carregar o preset ${preset.name} sem sair da caixa de timbres`;
      presetGrid.appendChild(presetButton);
    }
  }
  toneConsole.appendChild(toneMeta);
  toneConsole.appendChild(toneActive);
  toneConsole.appendChild(toneTools);
  toneConsole.appendChild(quickPartBar);
  toneConsole.appendChild(h("div", "tone-console-label", "TIMBRES FACTORY / SF2 ATIVOS"));
  toneConsole.appendChild(toneGrid);
  toneConsole.appendChild(tonePartPicker);
  toneConsole.appendChild(h("div", "tone-console-label", "SETS DE PALCO"));
  toneConsole.appendChild(presetGrid);

  el.appendChild(tabBar);
  el.appendChild(tools);
  el.appendChild(hint);
  el.appendChild(toneConsole);
  el.appendChild(bankInfo);
  el.appendChild(list);

  let lastSig = "";
  let selected: LibraryItem | null = null;

  function renderBankInfo(item: LibraryItem | null): void {
    if (!item || !item.sf2Id) {
      bankInfo.style.display = "none";
      return;
    }
    const bank = deps.library.bank(item.sf2Id);
    if (!bank) {
      bankInfo.style.display = "none";
      return;
    }
    bankInfo.style.display = "";
    bankInfo.textContent = "";
    const rows: [string, string][] = [
      ["ARQUIVO", bank.fileName],
      ["BANCO", `${bank.name}${bank.demo ? " (DEMO)" : ""}`],
      ["TAMANHO", formatBytes(bank.byteLength)],
      ["SAMPLE RATE", `${bank.sampleRate} Hz`],
      ["PRESETS", String(bank.presets.length)],
      ["INSTRUMENTOS", String(bank.instruments.length)],
      [
        "PROGRAM CHANGE",
        bank.presets.some((p) => p.programChange !== null)
          ? `${bank.presets.filter((p) => p.programChange !== null).length} presets mapeados`
          : "não informado pelo arquivo",
      ],
    ];
    for (const [k, v] of rows) {
      const row = h("div", "kv");
      row.appendChild(h("span", "kv-key", k));
      row.appendChild(h("span", "kv-value", v));
      bankInfo.appendChild(row);
    }
  }

  function renderList(state: AppState): void {
    list.textContent = "";
    const items = deps.library.search(state.ui.sf2Search, state.ui.sf2Tab);
    if (items.length === 0) {
      list.appendChild(h("div", "empty", "Nenhum som nesta seção."));
      return;
    }
    const activePart = state.ui.activePart;
    const currentId = state.preset.parts.find((p) => p.id === activePart)?.instrumentId ?? null;
    for (const item of items) {
      const row = h("div", "list-item");
      if (item.id === currentId) row.classList.add("selected");
      const main = h("button", "item-main");
      main.type = "button";
      main.appendChild(h("span", "item-name", item.name));
      const meta = h("span", "item-meta");
      meta.textContent =
        item.source === "factory"
          ? `FACTORY · ${item.category}`
          : `${item.sf2Id ? "SF2" : "SF2"} · ${item.category}${item.programChange !== null && item.programChange !== undefined ? ` · PC ${item.programChange + 1}` : ""}${item.bank !== undefined ? ` · BANK ${item.bank}` : ""}`;
      main.appendChild(meta);
      main.addEventListener("click", () => {
        selected = item;
        deps.actions.assignInstrument(item.id);
        renderBankInfo(item);
      });
      const fav = button(item.favorite ? "★" : "☆", () => {
        deps.actions.toggleFavoriteItem(item.id);
      }, "star");
      fav.classList.toggle("on", item.favorite);
      row.appendChild(main);
      row.appendChild(fav);
      if (item.source === "sf2") {
        const del = button("🗑", () => deps.actions.deleteItem(item.id), "danger mini");
        del.setAttribute("aria-label", `Excluir ${item.name}`);
        row.appendChild(del);
      }
      list.appendChild(row);
    }
  }

  return {
    el,
    refresh: (state) => {
      for (const [id, b] of tabButtons) b.classList.toggle("on", state.ui.sf2Tab === id);
      toneMeta.textContent = `${state.ui.activePart} · toque = aplica aqui · segure um timbre = escolher parte`;
      toneActiveValue.textContent = state.ui.activePart;
      toneActiveInstrument.textContent = deps.getInstrumentName(state.ui.activePart);
      for (const [part, btn] of quickPartButtons) btn.classList.toggle("active", part === state.ui.activePart);
      renderPresetPalette();
      if (search.value !== state.ui.sf2Search) search.value = state.ui.sf2Search;
      const items = deps.library.search(state.ui.sf2Search, state.ui.sf2Tab);
      const sig = `${state.ui.sf2Tab}|${state.ui.sf2Search}|${items
        .map((i) => `${i.id}${i.favorite ? "*" : ""}`)
        .join(",")}|${state.ui.activePart}|${state.preset.parts.find((p) => p.id === state.ui.activePart)?.instrumentId ?? ""}|${deps.library.banks.length}`;
      if (sig !== lastSig) {
        lastSig = sig;
        renderList(state);
        if (selected) renderBankInfo(selected);
      }
    },
  };
}

/** --------------------------------------------------------------- PRESET */

export function buildPresetPanel(deps: LibPanelDeps): Panel {
  const el = h("div", "panel panel-preset");

  const actionsRow = h("div", "actions-row");
  actionsRow.appendChild(button("SAVE", () => deps.actions.savePreset(), "primary"));
  actionsRow.appendChild(button("OVERWRITE", () => deps.actions.overwritePreset(), "accent-outline"));
  actionsRow.appendChild(button("SAVE AS", () => deps.actions.savePresetAs()));
  actionsRow.appendChild(button("DUPLICATE", () => deps.actions.duplicatePreset(currentId)));
  actionsRow.appendChild(button("DELETE", () => deps.actions.deletePreset(currentId), "danger"));
  actionsRow.appendChild(button("FAVORITE", () => deps.actions.toggleFavoritePreset(currentId)));
  actionsRow.appendChild(button("IMPORT", () => deps.actions.importPreset()));
  actionsRow.appendChild(button("EXPORT", () => deps.actions.exportPreset()));

  const search = h("input", "search-input") as HTMLInputElement;
  search.type = "search";
  search.placeholder = "Pesquisar preset…";
  search.addEventListener("input", () => {
    deps.actions.setTab("PRESET");
    searchQuery = search.value;
    lastSig = "";
  });

  const list = h("div", "list");
  const quick = h("div", "quick-presets");
  quick.appendChild(h("div", "section-title", "QUICK SETS"));
  const quickButtons: HTMLButtonElement[] = [];
  for (const preset of FACTORY_PRESETS.slice(0, 4)) {
    const quickBtn = button(preset.name, () => deps.actions.loadPreset(preset.id), "quick-preset");
    quickBtn.title = `Carregar ${preset.name} sem interromper o áudio`;
    quick.appendChild(quickBtn);
    quickButtons.push(quickBtn);
  }
  const hint = h(
    "div",
    "hint",
    "Um preset guarda SoundFont/instrumento, volume, pan, transpose, octave, EQ, compressor, efeitos, glide, layers, split e MIDI mappings.",
  );

  el.appendChild(hint);
  el.appendChild(actionsRow);
  el.appendChild(quick);
  el.appendChild(search);
  el.appendChild(list);

  let currentId = "";
  let searchQuery = "";
  let lastSig = "";

  function row(preset: PresetData, isCurrent: boolean): HTMLElement {
    const item = h("div", "list-item");
    if (isCurrent) item.classList.add("selected");
    const main = h("button", "item-main");
    main.type = "button";
    main.appendChild(h("span", "item-name", preset.name));
    const meta = h("span", "item-meta");
    const activeParts = preset.parts.filter((p) => p.instrumentId);
    const zones = activeParts.filter((p) => p.zone !== "FULL").map((p) => `${p.id}:${p.zone}`);
    meta.textContent = `${preset.factory ? "FACTORY" : "USER"} · ${activeParts.length} parte(s)${zones.length ? ` · ${zones.join(" ")}` : ""}${preset.glide.on ? " · GLIDE" : ""}`;
    main.appendChild(meta);
    main.addEventListener("click", () => {
      deps.actions.loadPreset(preset.id);
      currentId = preset.id;
      lastSig = "";
    });
    const fav = button(preset.favorite ? "★" : "☆", () => deps.actions.toggleFavoritePreset(preset.id), "star");
    fav.classList.toggle("on", preset.favorite);
    item.appendChild(main);
    item.appendChild(fav);
    return item;
  }

  return {
    el,
    refresh: (state) => {
      currentId = state.preset.id;
      quickButtons.forEach((btn, index) => {
        btn.classList.toggle("on", FACTORY_PRESETS[index]?.id === state.preset.id);
      });
      const all = allPresets();
      const q = searchQuery.trim().toLowerCase();
      const filtered = q ? all.filter((p) => p.name.toLowerCase().includes(q)) : all;
      const sig = `${filtered.map((p) => `${p.id}${p.favorite ? "*" : ""}`).join(",")}|${state.preset.id}`;
      if (sig !== lastSig) {
        lastSig = sig;
        list.textContent = "";
        const factorySec = section(`FACTORY (${FACTORY_PRESETS.length})`);
        for (const p of filtered.filter((x) => x.factory)) factorySec.appendChild(row(p, p.id === state.preset.id));
        const userSec = section(`USER (${filtered.filter((x) => !x.factory).length})`);
        for (const p of filtered.filter((x) => !x.factory)) userSec.appendChild(row(p, p.id === state.preset.id));
        list.appendChild(factorySec);
        list.appendChild(userSec);
      }
    },
  };
}

/** ------------------------------------------------------------------ MIDI */

export function buildMidiPanel(deps: LibPanelDeps): Panel {
  const el = h("div", "panel panel-midi");

  const status = h("div", "midi-status");
  const devices = h("div", "device-list");

  const cfgRow = h("div", "tools-row");
  const channelSelect = h("select", "select") as HTMLSelectElement;
  channelSelect.appendChild(new Option("CANAL: TODOS", "any"));
  for (let i = 1; i <= 16; i++) channelSelect.appendChild(new Option(`CANAL ${i}`, String(i - 1)));
  channelSelect.addEventListener("change", () => {
    const v = channelSelect.value;
    deps.actions.setMidiChannel(v === "any" ? "any" : Number(v));
  });
  const pcBtn = button("PROGRAM CHANGE", () => deps.actions.toggleProgramChange());
  const clearBtn = button("LIMPAR LOG", () => deps.actions.clearMidiLog());
  cfgRow.appendChild(channelSelect);
  cfgRow.appendChild(pcBtn);
  cfgRow.appendChild(clearBtn);

  const learnSec = section("MIDI LEARN");
  const learnState = h("div", "learn-state", "Nenhum controle armado");
  const learnCancel = button("CANCELAR", () => deps.actions.cancelLearn(), "mini danger");
  learnSec.querySelector(".section-head")!.appendChild(learnCancel);
  learnSec.appendChild(learnState);
  learnSec.appendChild(
    h("div", "hint", "Toque e segure um fader ou knob para armar o LEARN e depois mova um controle no teclado MIDI."),
  );
  const mappingList = h("div", "mapping-list");
  learnSec.appendChild(mappingList);

  const monitorSec = section("MIDI MONITOR");
  const monitor = h("div", "monitor");
  monitorSec.appendChild(monitor);

  el.appendChild(status);
  el.appendChild(devices);
  el.appendChild(cfgRow);
  el.appendChild(learnSec);
  el.appendChild(monitorSec);

  let lastSig = "";
  let lastLogLength = -1;

  return {
    el,
    refresh: (state) => {
      const info = deps.getMidiStatus();
      const devs = deps.getMidiDevices();
      status.classList.toggle("ok", info.available);
      status.classList.toggle("bad", !info.available);
      status.textContent = info.available
        ? `MIDI DISPONÍVEL · ${devs.filter((d) => d.connected).length} dispositivo(s) conectado(s)${info.sysex ? " · SYSEX" : ""}`
        : `MIDI INDISPONÍVEL — ${info.error ?? "sem acesso"}`;

      const sig = `${devs.map((d) => `${d.id}${d.connected}`).join(",")}|${state.preset.midi.channel}|${state.preset.midi.programChange}|${state.preset.midi.mappings.map((m) => `${m.id}${m.cc}`).join(",")}|${state.ui.learnTarget ?? ""}`;
      if (sig !== lastSig) {
        lastSig = sig;
        devices.textContent = "";
        if (devs.length === 0) {
          devices.appendChild(h("div", "empty", "Nenhum teclado MIDI detectado."));
        } else {
          for (const d of devs) {
            const row = h("div", "device-row");
            row.appendChild(h("span", "dot"));
            row.appendChild(h("span", "device-name", `${d.name}${d.manufacturer ? ` · ${d.manufacturer}` : ""}`));
            row.appendChild(h("span", "device-state", d.connected ? "CONECTADO" : "OFFLINE"));
            devices.appendChild(row);
          }
        }
        channelSelect.value =
          state.preset.midi.channel === "any" ? "any" : String(state.preset.midi.channel);
        pcBtn.classList.toggle("on", state.preset.midi.programChange);
        learnState.textContent = state.ui.learnTarget
          ? `AGUARDANDO CC PARA: ${describeTarget(state.ui.learnTarget)}`
          : "Nenhum controle armado";
        learnState.classList.toggle("armed", Boolean(state.ui.learnTarget));
        learnCancel.style.display = state.ui.learnTarget ? "" : "none";
        mappingList.textContent = "";
        if (state.preset.midi.mappings.length === 0) {
          mappingList.appendChild(h("div", "empty", "Sem mapeamentos salvos neste preset."));
        }
        for (const m of state.preset.midi.mappings) {
          const row = h("div", "mapping-row");
          row.appendChild(
            h(
              "span",
              "mapping-text",
              `${describeTarget(m.target)} ← CC${m.cc}${m.channel === "any" ? "" : ` ch${(m.channel as number) + 1}`}`,
            ),
          );
          row.appendChild(button("remover", () => deps.actions.removeMapping(m.id), "mini danger"));
          mappingList.appendChild(row);
        }
      }

      const log = deps.getMidiLog();
      if (log.length !== lastLogLength) {
        lastLogLength = log.length;
        monitor.textContent = "";
        if (log.length === 0) {
          monitor.appendChild(h("div", "empty", "Aguardando mensagens MIDI…"));
        }
        for (const entry of log.slice(-60).reverse()) {
          const line = h("div", "monitor-line");
          line.appendChild(h("span", "monitor-time", formatClock(entry.timestamp)));
          const body = h("span", "monitor-body", formatMidiEvent(entry));
          if (entry.type === "noteon") body.classList.add("on");
          if (entry.type === "noteoff") body.classList.add("off");
          line.appendChild(body);
          line.appendChild(h("span", "monitor-device", entry.device));
          monitor.appendChild(line);
        }
      }
    },
  };
}

/** ----------------------------------------------------------------- ZONES */

export function buildZonesPanel(deps: LibPanelDeps): Panel {
  const el = h("div", "panel panel-zones");
  const zones: ZoneMode[] = ["FULL", "LAYER", "LEFT", "RIGHT"];

  const splitSec = section("SPLIT POINT");
  const splitRow = h("div", "split-row");
  const splitValue = h("div", "split-value", "C4");
  const down = button("−", () => deps.actions.setSplit(currentSplit - 1), "step");
  const up = button("+", () => deps.actions.setSplit(currentSplit + 1), "step");
  splitRow.appendChild(down);
  splitRow.appendChild(splitValue);
  splitRow.appendChild(up);
  splitSec.appendChild(splitRow);
  splitSec.appendChild(
    h("div", "hint", "Também é possível arrastar a régua no topo do teclado para mover o split."),
  );

  const quick = h("div", "actions-row");
  quick.appendChild(button("PIANO + STRINGS + PAD (LAYER)", () => deps.actions.quickLayer(), "primary"));
  quick.appendChild(button("BASS ESQ. + PIANO DIR.", () => deps.actions.quickSplit(), "primary"));
  splitSec.appendChild(quick);

  const partSec = section("ZONAS DAS PARTES");
  const rows = new Map<PartId, { el: HTMLElement; buttons: Map<ZoneMode, HTMLButtonElement>; inst: HTMLElement }>();
  for (const part of PART_IDS) {
    const row = h("div", "zone-row");
    row.appendChild(h("span", "zone-name", part));
    const inst = h("span", "zone-inst", "—");
    row.appendChild(inst);
    const group = h("div", "zone-buttons");
    const buttons = new Map<ZoneMode, HTMLButtonElement>();
    for (const z of zones) {
      const b = button(z, () => deps.actions.setZone(part, z), "mini zone");
      group.appendChild(b);
      buttons.set(z, b);
    }
    row.appendChild(group);
    partSec.appendChild(row);
    rows.set(part, { el: row, buttons, inst });
  }

  let currentSplit = 60;

  el.appendChild(splitSec);
  el.appendChild(partSec);

  return {
    el,
    refresh: (state) => {
      currentSplit = state.preset.splitPoint;
      splitValue.textContent = midiToName(currentSplit);
      for (const part of PART_IDS) {
        const p = state.preset.parts.find((x) => x.id === part);
        const entry = rows.get(part);
        if (!p || !entry) continue;
        for (const [zone, b] of entry.buttons) b.classList.toggle("on", p.zone === zone);
        entry.inst.textContent = p.instrumentId ? deps.getInstrumentName(part) : "sem som";
        entry.el.classList.toggle("inactive", !p.instrumentId);
      }
    },
  };
}
