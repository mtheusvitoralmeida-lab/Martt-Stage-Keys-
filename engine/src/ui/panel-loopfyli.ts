import type { AppState } from "../state/store";
import {
  createDefaultLoopPattern,
  createDefaultLoopTrack,
  type LoopDivision,
  type LoopEvent,
  type LiveLoopsState,
} from "../loops/loopfyli";
import { DRUM_SOUND_LABELS, DRUM_SOUNDS } from "../station/logic";
import { clear, h } from "./dom";
import type { Panel } from "./panels-main";
import { PART_IDS } from "../types";

export interface LoopfyliPanelDeps {
  getState(): LiveLoopsState;
  update(mutator: (state: LiveLoopsState) => void): void;
  transport(action: "start" | "pause" | "stop"): void;
  setBpm(bpm: number): void;
  tapTempo(): void;
  toggleMetronome(): void;
  queueScene(id: string): void;
  undo(): void;
  redo(): void;
  setTab(tab: "KEYS" | "PADS" | "WAVE3"): void;
}

const divisions: LoopDivision[] = ["1/4", "1/8", "1/16", "1/32"];
const quantizeGrid: Record<LoopDivision, number> = { "1/4": 4, "1/8": 2, "1/16": 1, "1/32": 0.5 };
const clone = <T,>(value: T): T => structuredClone(value);
const btn = (label: string, cls: string, fn: () => void): HTMLButtonElement => {
  const b = h("button", `loop-btn ${cls}`, label) as HTMLButtonElement;
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
};

export function buildLoopfyliPanel(deps: LoopfyliPanelDeps): Panel {
  const el = h("section", "panel panel-loopfyli");
  const header = h("header", "loopfyli-header");
  const title = h("div", "loopfyli-title");
  title.append(h("div", "loopfyli-eyebrow", "MARTT STAGE KEYS · PERFORMANCE"), h("strong", "loopfyli-name", "LOOPFYLI"));
  const transport = h("div", "loopfyli-transport");
  const play = btn("▶", "loop-play", () => deps.transport("start"));
  const pause = btn("Ⅱ", "loop-pause", () => deps.transport("pause"));
  const stop = btn("■", "loop-stop", () => deps.transport("stop"));
  const metro = btn("METRÔNOMO", "loop-metro", () => deps.toggleMetronome());
  const record = btn("● GRAVAR", "loop-record", () => deps.update((s) => { s.recording = !s.recording; }));
  const tap = btn("TAP", "loop-tap", () => deps.tapTempo());
  const bpm = h("input", "loop-bpm") as HTMLInputElement;
  bpm.type = "number"; bpm.min = "30"; bpm.max = "240"; bpm.step = "1";
  bpm.addEventListener("change", () => deps.setBpm(Number(bpm.value)));
  transport.append(play, pause, stop, record, btn("↶ DESFAZER", "loop-edit", () => deps.undo()), btn("↷ REFAZER", "loop-edit", () => deps.redo()), h("label", "loop-bpm-label", "BPM"), bpm, tap, metro);
  header.append(title, transport, btn("TECLAS", "loop-back", () => deps.setTab("KEYS")));
  el.appendChild(header);

  const sceneBar = h("div", "loop-scenes");
  const sceneAdd = btn("+ CENA", "loop-add", () => deps.update((s) => {
    const pattern = s.patterns[0];
    const n = s.scenes.length + 1;
    s.scenes.push({ id: `loop-scene-${Date.now()}`, name: `SCENE ${n}`, patternIds: pattern ? [pattern.id] : [], quantize: s.quantize });
  }));
  el.appendChild(sceneBar);

  const patternHead = h("div", "loop-pattern-head");
  const patternSelect = h("select", "loop-pattern-select") as HTMLSelectElement;
  const addPattern = btn("+ PATTERN", "loop-add", () => deps.update((s) => {
    const scene = s.scenes.find((x) => x.id === s.activeSceneId) ?? s.scenes[0];
    const source = s.patterns.find((x) => x.id === scene?.patternIds[0]) ?? s.patterns[0];
    const next = createDefaultLoopPattern(`loop-pattern-${Date.now()}`, `PATTERN ${s.patterns.length + 1}`);
    if (source) next.tracks = clone(source.tracks);
    s.patterns.push(next);
    scene?.patternIds.push(next.id);
  }));
  const duplicatePattern = btn("DUPLICAR", "loop-edit", () => deps.update((s) => {
    const scene = s.scenes.find((x) => x.id === s.activeSceneId) ?? s.scenes[0];
    const source = s.patterns.find((x) => x.id === patternSelect.value);
    if (!source || !scene) return;
    const next = clone(source); next.id = `loop-pattern-${Date.now()}`; next.name = `${source.name} COPY`;
    s.patterns.push(next); scene.patternIds.push(next.id);
  }));
  const deletePattern = btn("EXCLUIR", "loop-danger", () => deps.update((s) => {
    const id = patternSelect.value;
    if (!id || s.patterns.length <= 1) return;
    s.patterns = s.patterns.filter((pattern) => pattern.id !== id);
    for (const scene of s.scenes) scene.patternIds = scene.patternIds.filter((patternId) => patternId !== id);
    for (const scene of s.scenes) if (!scene.patternIds.length) scene.patternIds = [s.patterns[0].id];
  }));
  patternSelect.addEventListener("change", () => { selectedPatternId = patternSelect.value; refreshFromCurrent(); });
  patternHead.append(h("span", "loop-section-label", "PATTERN"), patternSelect, addPattern, duplicatePattern, deletePattern);
  const division = h("select", "loop-division") as HTMLSelectElement;
  for (const value of divisions) { const o = document.createElement("option"); o.value = value; o.textContent = value; division.appendChild(o); }
  division.addEventListener("change", () => deps.update((s) => {
    s.quantize = division.value as LoopDivision;
    // A grade é global: mantém o campo legado de cada track coerente com o
    // contrato efetivamente usado pelo editor, clock, playhead e gravação.
    const gridSize = quantizeGrid[s.quantize];
    for (const pattern of s.patterns) for (const track of pattern.tracks) {
      track.division = s.quantize;
      const limit = track.length * (s.quantize === "1/32" ? 2 : 1) - gridSize;
      for (const event of track.events) event.step = Math.max(0, Math.min(limit, Math.round(event.step / gridSize) * gridSize));
    }
  }));
  patternHead.append(h("span", "loop-section-label", "QUANTIZAÇÃO"), division);
  const signature = h("select", "loop-division") as HTMLSelectElement;
  for (const value of ["4/4", "3/4", "6/8"] as const) { const o = document.createElement("option"); o.value = value; o.textContent = value; signature.appendChild(o); }
  signature.addEventListener("change", () => deps.update((s) => { s.timeSignature = signature.value as typeof s.timeSignature; }));
  const swing = h("input", "loop-swing") as HTMLInputElement;
  swing.type = "range"; swing.min = "0"; swing.max = "1"; swing.step = ".01";
  swing.addEventListener("input", () => deps.update((s) => { s.swing = Number(swing.value); }));
  patternHead.append(h("span", "loop-section-label", "COMPASSO"), signature, h("span", "loop-section-label", "SWING"), swing);
  el.appendChild(patternHead);

  const grid = h("div", "loop-grid");
  const pianoRoll = h("div", "loop-piano-roll");
  const inspector = h("div", "loop-event-inspector");
  const mixer = h("div", "loop-mixer");
  el.append(grid, pianoRoll, inspector, mixer);
  el.appendChild(h("div", "loopfyli-hint", "Células criam eventos reais. Use DUPLICAR/EXCLUIR para organizar patterns e tracks; alterações são persistidas no preset ativo."));

  let selectedPatternId = "";
  let selectedTrackId = "";
  let selectedStep = -1;
  let selectedEventIndex = -1;
  let lastState: AppState | null = null;
  let refreshFromCurrent = () => undefined;

  function currentPattern(state: LiveLoopsState) {
    const scene = state.scenes.find((x) => x.id === state.activeSceneId) ?? state.scenes[0];
    if (!scene) return undefined;
    const id = scene.patternIds.includes(selectedPatternId) ? selectedPatternId : scene.patternIds[0];
    selectedPatternId = id ?? "";
    return state.patterns.find((x) => x.id === id) ?? state.patterns[0];
  }

  function refresh(state: AppState): void {
    lastState = state;
    const s = state.liveLoops;
    bpm.value = String(s.bpm); division.value = s.quantize; signature.value = s.timeSignature; swing.value = String(s.swing);
    const scene = s.scenes.find((x) => x.id === s.activeSceneId) ?? s.scenes[0];
    clear(sceneBar);
    sceneBar.append(h("span", "loop-section-label", "CENAS"), sceneAdd);
    for (const item of s.scenes) {
      const sceneButton = btn(item.name, `loop-scene ${item.id === s.activeSceneId ? "active" : ""}`, () => deps.queueScene(item.id));
      sceneButton.classList.toggle("queued", item.id === s.queuedSceneId);
      sceneBar.appendChild(sceneButton);
    }
    if (scene) {
      sceneBar.append(
        btn("RENOMEAR", "loop-edit", () => { const name = prompt("Nome da cena", scene.name); if (name?.trim()) deps.update((next) => { const target = next.scenes.find((x) => x.id === scene.id); if (target) target.name = name.trim().slice(0, 32); }); }),
        btn("DUPLICAR", "loop-edit", () => deps.update((next) => { const copy = clone(scene); copy.id = `loop-scene-${Date.now()}`; copy.name = `${scene.name} COPY`; next.scenes.push(copy); })),
        btn("EXCLUIR", "loop-danger", () => deps.update((next) => { if (next.scenes.length > 1) { next.scenes = next.scenes.filter((x) => x.id !== scene.id); next.activeSceneId = next.scenes[0].id; } })),
      );
    }
    clear(patternSelect);
    for (const id of scene?.patternIds ?? []) {
      const pattern = s.patterns.find((x) => x.id === id); if (!pattern) continue;
      const o = document.createElement("option"); o.value = pattern.id; o.textContent = pattern.name; o.selected = pattern.id === selectedPatternId; patternSelect.appendChild(o);
    }
    const pattern = currentPattern(s);
    if (!pattern) return;
    const columns = s.quantize === "1/32" ? 32 : 16;
    clear(grid);
    const head = h("div", "loop-grid-row loop-grid-head"); head.appendChild(h("span", "loop-track-label", `${pattern.name} · TRACKS`));
    for (let i = 0; i < columns; i++) head.appendChild(h("span", "loop-step-number", String(i + 1))); grid.appendChild(head);
    const findTrack = (next: LiveLoopsState, trackId: string) => next.patterns.find((x) => x.id === pattern.id)?.tracks.find((x) => x.id === trackId);
    for (const track of pattern.tracks) {
      const row = h("div", "loop-grid-row");
      const label = h("div", "loop-track-label loop-track-label-actions"); label.append(h("span", "loop-track-label-text", track.name));
      label.append(btn("+", "loop-mini", () => deps.update((next) => { const target = findTrack(next, track.id); if (!target) return; const copy = clone(target); copy.id = `loop-track-${Date.now()}`; copy.name = `${target.name} COPY`; next.patterns.find((x) => x.id === pattern.id)?.tracks.push(copy); })), btn("×", "loop-mini loop-danger", () => deps.update((next) => { const p = next.patterns.find((x) => x.id === pattern.id); if (p && p.tracks.length > 1) p.tracks = p.tracks.filter((x) => x.id !== track.id); })));
      row.appendChild(label);
      const mode = document.createElement("select"); mode.className = "loop-track-mode"; mode.innerHTML = '<option value="drum">DRUM</option><option value="note">MELODIA</option>'; mode.value = track.mode; mode.title = "Tipo de evento";
      mode.addEventListener("change", () => deps.update((next) => { const t = findTrack(next, track.id); if (t) t.mode = mode.value as "note" | "drum"; })); row.appendChild(mode);
      for (let step = 0; step < columns; step++) {
        const eventStep = s.quantize === "1/32" ? step * 0.5 : step;
        const collisionIndexes = track.events.map((e, index) => Math.abs(e.step - eventStep) < 0.001 ? index : -1).filter((index) => index >= 0);
        const event = collisionIndexes.length ? track.events[collisionIndexes[0]] : undefined;
        const isPlayhead = state.ui.loopStep >= 0 && state.ui.loopStep % track.length === eventStep;
        const cell = btn("", `loop-cell ${event?.enabled ? "on" : ""} ${event?.kind === "note" ? "melodic" : ""} ${isPlayhead ? "playhead" : ""}`, () => {
          selectedPatternId = pattern.id; selectedTrackId = track.id; selectedStep = eventStep;
          if (collisionIndexes.length) {
            const current = collisionIndexes.indexOf(selectedEventIndex);
            selectedEventIndex = collisionIndexes[current < 0 ? 0 : (current + 1) % collisionIndexes.length];
          } else selectedEventIndex = -1;
          if (event) refreshFromCurrent();
          else deps.update((next) => { const t = findTrack(next, track.id); if (!t) return; t.events.push(t.mode === "note" ? { step: eventStep, kind: "note", note: 60, durationSteps: s.quantize === "1/32" ? 0.5 : 1, gate: 0.9, enabled: true, velocity: 0.9, part: state.ui.activePart } : { step: eventStep, kind: "drum", drum: "kick", enabled: true, velocity: 0.9 }); });
        }); cell.style.setProperty("--track-color", track.color); row.appendChild(cell);
      }
      grid.appendChild(row);
    }
    clear(pianoRoll);
    const rollTitle = h("div", "loop-section-label", "PIANO ROLL · C3–B4 · CLIQUE PARA CRIAR OU EDITAR NOTAS");
    pianoRoll.appendChild(rollTitle);
    const noteNames = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const melodicTrack = pattern.tracks.find((track) => track.id === selectedTrackId && track.mode === "note") ?? pattern.tracks.find((track) => track.mode === "note");
    if (melodicTrack) {
      for (let midi = 71; midi >= 48; midi--) {
        const row = h("div", "loop-roll-row");
        const octave = Math.floor(midi / 12) - 1;
        row.appendChild(h("span", "loop-roll-note", `${noteNames[midi % 12]}${octave}`));
        for (let column = 0; column < columns; column++) {
          const eventStep = s.quantize === "1/32" ? column * 0.5 : column;
          const eventIndex = melodicTrack.events.findIndex((candidate) => candidate.kind === "note" && Math.abs(candidate.step - eventStep) < 0.001 && candidate.note === midi);
          const event = eventIndex >= 0 ? melodicTrack.events[eventIndex] : undefined;
          const cell = btn(event?.enabled ? "●" : "", `loop-roll-cell ${event?.enabled ? "on" : ""}`, () => {
            selectedPatternId = pattern.id; selectedTrackId = melodicTrack.id; selectedStep = eventStep; selectedEventIndex = eventIndex;
            deps.update((next) => {
              const target = next.patterns.find((candidate) => candidate.id === pattern.id)?.tracks.find((candidate) => candidate.id === melodicTrack.id);
              if (!target) return;
              const samePitch = target.events.find((candidate) => candidate.kind === "note" && Math.abs(candidate.step - eventStep) < 0.001 && candidate.note === midi);
              const existing = target.events.find((candidate) => candidate.kind === "note" && Math.abs(candidate.step - eventStep) < 0.001);
              if (samePitch) samePitch.enabled = !samePitch.enabled;
              else if (existing) { existing.note = midi; existing.enabled = true; }
              else target.events.push({ step: eventStep, kind: "note", note: midi, durationSteps: s.quantize === "1/32" ? 0.5 : 1, gate: 0.9, enabled: true, velocity: 0.9, part: state.ui.activePart });
            });
          });
          row.appendChild(cell);
        }
        pianoRoll.appendChild(row);
      }
    }
    clear(inspector);
    const selectedTrack = pattern.tracks.find((x) => x.id === selectedTrackId);
    const selectedEvent = selectedTrack && selectedEventIndex >= 0
      ? selectedTrack.events[selectedEventIndex]
      : selectedTrack?.events.find((x) => Math.abs(x.step - selectedStep) < 0.001);
    if (selectedTrack && selectedEvent) {
      const step = h("input", "loop-event-input") as HTMLInputElement; step.type = "number"; step.min = "0"; step.max = String(selectedTrack.length * (s.quantize === "1/32" ? 2 : 1) - quantizeGrid[s.quantize]); step.step = String(quantizeGrid[s.quantize]); step.value = String(selectedEvent.step);
      const note = h("input", "loop-event-input") as HTMLInputElement; note.type = "number"; note.min = "0"; note.max = "127"; note.value = String(selectedEvent.note ?? 60); note.disabled = selectedEvent.kind !== "note";
      const velocity = h("input", "loop-event-input") as HTMLInputElement; velocity.type = "range"; velocity.min = "0"; velocity.max = "1"; velocity.step = ".01"; velocity.value = String(selectedEvent.velocity);
      const duration = h("input", "loop-event-input") as HTMLInputElement; duration.type = "number"; duration.min = ".5"; duration.max = "128"; duration.step = ".5"; duration.value = String(selectedEvent.durationSteps ?? 1);
      const gate = h("input", "loop-event-input") as HTMLInputElement; gate.type = "range"; gate.min = "0.05"; gate.max = "1"; gate.step = ".01"; gate.value = String(selectedEvent.gate ?? 0.9);
      const drum = h("select", "loop-event-input") as HTMLSelectElement;
      for (const sound of DRUM_SOUNDS) { const option = document.createElement("option"); option.value = sound; option.textContent = DRUM_SOUND_LABELS[sound]; option.selected = sound === selectedEvent.drum; drum.appendChild(option); }
      drum.disabled = selectedEvent.kind !== "drum";
      const part = h("select", "loop-event-input") as HTMLSelectElement;
      for (const partId of PART_IDS) { const option = document.createElement("option"); option.value = partId; option.textContent = partId; option.selected = partId === selectedEvent.part; part.appendChild(option); }
      part.disabled = selectedEvent.kind !== "note";
      const patch = (field: "step" | "note" | "velocity" | "durationSteps" | "gate" | "drum" | "part") => deps.update((next) => {
        const t = next.patterns.find((x) => x.id === pattern.id)?.tracks.find((x) => x.id === selectedTrack.id);
        const e = t?.events[selectedEventIndex] ?? t?.events.find((x) => Math.abs(x.step - selectedStep) < 0.001);
        if (!e || !t) return;
        if (field === "step") { const gridSize = quantizeGrid[next.quantize]; const max = t.length * (next.quantize === "1/32" ? 2 : 1) - gridSize; e.step = Math.max(0, Math.min(max, Math.round(Number(step.value) / gridSize) * gridSize)); selectedStep = e.step; }
        if (field === "note") e.note = Math.max(0, Math.min(127, Number(note.value)));
        if (field === "velocity") e.velocity = Number(velocity.value);
        if (field === "durationSteps") e.durationSteps = Math.max(0.5, Number(duration.value));
        if (field === "gate") e.gate = Number(gate.value);
        if (field === "drum") e.drum = drum.value as typeof e.drum;
        if (field === "part") e.part = part.value as typeof e.part;
      });
      step.addEventListener("change", () => patch("step")); note.addEventListener("change", () => patch("note")); velocity.addEventListener("input", () => patch("velocity")); duration.addEventListener("change", () => patch("durationSteps")); gate.addEventListener("input", () => patch("gate")); drum.addEventListener("change", () => patch("drum")); part.addEventListener("change", () => patch("part"));
      const duplicateEvent = btn("DUPLICAR EVENTO", "loop-edit", () => deps.update((next) => {
        const track = next.patterns.find((x) => x.id === pattern.id)?.tracks.find((x) => x.id === selectedTrack.id);
        if (!track) return;
        const gridSize = quantizeGrid[next.quantize];
        const max = track.length * (next.quantize === "1/32" ? 2 : 1) - gridSize;
        const source = track.events[selectedEventIndex] ?? track.events.find((event) => Math.abs(event.step - selectedStep) < 0.001);
        if (!source) return;
        const duplicate = clone(source);
        duplicate.step = Math.min(max, Math.max(0, source.step + gridSize));
        track.events.push(duplicate);
        selectedStep = duplicate.step;
        selectedEventIndex = track.events.length - 1;
      }));
      inspector.append(h("span", "loop-section-label", `EVENTO · ${selectedTrack.name} · STEP ${selectedStep + 1}`), h("label", "loop-event-label", "PASSO"), step, h("label", "loop-event-label", "NOTA"), note, h("label", "loop-event-label", "PARTE"), part, h("label", "loop-event-label", "SOM DRUM"), drum, h("label", "loop-event-label", "VELOCIDADE"), velocity, h("label", "loop-event-label", "GATE"), gate, h("label", "loop-event-label", "DURAÇÃO"), duration, btn(selectedEvent.enabled ? "DESATIVAR" : "ATIVAR", "loop-edit", () => deps.update((next) => { const t = next.patterns.find((x) => x.id === pattern.id)?.tracks.find((x) => x.id === selectedTrack.id); const e = t?.events.find((x) => Math.abs(x.step - selectedStep) < 0.001); if (e) e.enabled = !e.enabled; })), duplicateEvent, btn("REMOVER EVENTO", "loop-danger", () => deps.update((next) => { const t = next.patterns.find((x) => x.id === pattern.id)?.tracks.find((x) => x.id === selectedTrack.id); if (t) t.events = t.events.filter((x) => Math.abs(x.step - selectedStep) >= 0.001); })));
    }
    clear(mixer); mixer.appendChild(h("div", "loop-section-label", "MIXER DE LOOPS"));
    for (const track of pattern.tracks) {
      const row = h("div", "loop-mixer-row"); row.appendChild(h("span", "loop-track-name", track.name));
      const armed = s.recordingPatternId === pattern.id && s.recordingTrackId === track.id;
      row.append(btn(armed ? "ARMADA" : "ARM", `loop-arm ${armed ? "on" : ""}`, () => deps.update((next) => { next.recordingPatternId = pattern.id; next.recordingTrackId = track.id; })), btn("RENOMEAR", "loop-mini", () => { const name = prompt("Nome da track", track.name); if (name?.trim()) deps.update((next) => { const t = findTrack(next, track.id); if (t) t.name = name.trim().slice(0, 24); }); }), btn(track.muted ? "MUTED" : "M", `loop-mute ${track.muted ? "on" : ""}`, () => deps.update((next) => { const t = findTrack(next, track.id); if (t) t.muted = !t.muted; })), btn(track.solo ? "SOLO" : "S", `loop-solo ${track.solo ? "on" : ""}`, () => deps.update((next) => { const t = findTrack(next, track.id); if (t) t.solo = !t.solo; })));
      const range = (cls: string, min: string, max: string, value: number, title: string, apply: (v: number, next: LiveLoopsState) => void) => { const input = h("input", cls) as HTMLInputElement; input.type = "range"; input.min = min; input.max = max; input.step = ".01"; input.value = String(value); input.title = title; input.addEventListener("input", () => deps.update((next) => apply(Number(input.value), next))); return input; };
      row.append(range("loop-volume", "0", "1", track.volume, "VOLUME", (v, next) => { const t = findTrack(next, track.id); if (t) t.volume = v; }), range("loop-pan", "-1", "1", track.pan, "PAN", (v, next) => { const t = findTrack(next, track.id); if (t) t.pan = v; }), ...(["reverb", "delay", "chorus", "comp"] as const).map((name) => range("loop-fx-mini", "0", "1", track.fx[name], name.toUpperCase(), (v, next) => { const t = findTrack(next, track.id); if (t) t.fx[name] = v; })));
      const autoTarget = document.createElement("select"); autoTarget.className = "loop-track-mode";
      for (const target of ["volume", "pan", "reverb", "delay", "chorus", "comp"] as const) { const option = document.createElement("option"); option.value = target; option.textContent = `AUTO ${target.toUpperCase()}`; autoTarget.appendChild(option); }
      const autoValue = range("loop-fx-mini", "0", "1", track.volume, "VALOR DA AUTOMAÇÃO", () => undefined);
      const autoPoint = btn("GRAVAR PONTO", "loop-mini", () => deps.update((next) => {
        const t = findTrack(next, track.id); if (!t) return;
        const target = autoTarget.value as "volume" | "pan" | "reverb" | "delay" | "chorus" | "comp";
        const point = { step: selectedTrackId === track.id && selectedStep >= 0 ? selectedStep : 0, value: Number(autoValue.value) };
        t.automation ??= {};
        const points = t.automation[target] ?? [];
        t.automation[target] = [...points.filter((candidate) => Math.abs(candidate.step - point.step) > 0.001), point].sort((a, b) => a.step - b.step);
      }));
      row.append(autoTarget, autoValue, autoPoint);
      mixer.appendChild(row);
    }
  }

  refreshFromCurrent = () => { if (lastState) refresh(lastState); };
  return { el, refresh, tick: () => { /* playhead chega pelo Store */ } };
}
