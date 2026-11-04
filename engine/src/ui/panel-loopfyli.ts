import type { AppState } from "../state/store";
import type { LoopDivision, LiveLoopsState } from "../loops/loopfyli";
import { clear, h } from "./dom";
import type { Panel } from "./panels-main";

export interface LoopfyliPanelDeps {
  getState(): LiveLoopsState;
  update(mutator: (state: LiveLoopsState) => void): void;
  transport(action: "start" | "pause" | "stop"): void;
  setBpm(bpm: number): void;
  tapTempo(): void;
  toggleMetronome(): void;
  queueScene(id: string): void;
  setTab(tab: "KEYS" | "PADS" | "WAVE3"): void;
}

const divisions: LoopDivision[] = ["1/4", "1/8", "1/16", "1/32"];
const quantizeGrid: Record<LoopDivision, number> = { "1/4": 4, "1/8": 2, "1/16": 1, "1/32": 0.5 };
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
  transport.append(play, pause, stop, record, h("label", "loop-bpm-label", "BPM"), bpm, tap, metro);
  const keys = btn("TECLAS", "loop-back", () => deps.setTab("KEYS"));
  header.append(title, transport, keys);
  el.appendChild(header);

  const sceneBar = h("div", "loop-scenes");
  const sceneButtons = new Map<string, HTMLButtonElement>();
  const sceneAdd = btn("+ CENA", "loop-add", () => deps.update((s) => {
    const n = s.scenes.length + 1;
    s.scenes.push({ id: `loop-scene-${Date.now()}`, name: `SCENE ${n}`, patternIds: [s.patterns[0]?.id ?? ""], quantize: s.quantize });
  }));
  sceneBar.append(h("span", "loop-section-label", "CENAS"), sceneAdd);
  el.appendChild(sceneBar);

  const patternHead = h("div", "loop-pattern-head");
  const patternSelect = h("select", "loop-pattern-select") as HTMLSelectElement;
  patternSelect.addEventListener("change", () => deps.update((s) => { s.activeSceneId = patternSelect.value; }));
  patternHead.append(h("span", "loop-section-label", "PATTERN / CENA"), patternSelect);
  const division = h("select", "loop-division") as HTMLSelectElement;
  for (const value of divisions) { const o = document.createElement("option"); o.value = value; o.textContent = value; division.appendChild(o); }
  division.addEventListener("change", () => deps.update((s) => {
    s.quantize = division.value as LoopDivision;
    const gridSize = quantizeGrid[s.quantize];
    for (const pattern of s.patterns) for (const track of pattern.tracks) {
      const limit = track.length * (s.quantize === "1/32" ? 2 : 1) - gridSize;
      for (const event of track.events) event.step = Math.max(0, Math.min(limit, Math.round(event.step / gridSize) * gridSize));
    }
  }));
  patternHead.append(h("span", "loop-section-label", "QUANTIZAÇÃO"), division);
  el.appendChild(patternHead);

  const grid = h("div", "loop-grid");
  el.appendChild(grid);
  const mixer = h("div", "loop-mixer");
  el.appendChild(mixer);
  const hint = h("div", "loopfyli-hint", "Toque nos steps para ativar. A troca de cena entra na fila no próximo compasso.");
  el.appendChild(hint);

  function refresh(state: AppState): void {
    const s = state.liveLoops;
    bpm.value = String(s.bpm);
    division.value = s.quantize;
    clear(sceneBar);
    sceneBar.append(h("span", "loop-section-label", "CENAS"), sceneAdd);
    for (const scene of s.scenes) {
      const b = btn(scene.name, `loop-scene ${scene.id === s.activeSceneId ? "active" : ""}`, () => deps.queueScene(scene.id));
      b.classList.toggle("queued", scene.id === s.queuedSceneId);
      sceneBar.appendChild(b); sceneButtons.set(scene.id, b);
    }
    clear(patternSelect);
    for (const scene of s.scenes) { const o = document.createElement("option"); o.value = scene.id; o.textContent = scene.name; o.selected = scene.id === s.activeSceneId; patternSelect.appendChild(o); }
    clear(grid);
    const scene = s.scenes.find((x) => x.id === s.activeSceneId) ?? s.scenes[0];
    const pattern = s.patterns.find((x) => x.id === scene?.patternIds[0]) ?? s.patterns[0];
    if (!pattern) return;
    const head = h("div", "loop-grid-row loop-grid-head"); head.appendChild(h("span", "loop-track-label", "TRACK"));
    const columns = s.quantize === "1/32" ? 32 : 16;
    for (let i = 0; i < columns; i++) head.appendChild(h("span", "loop-step-number", String(i + 1)));
    grid.appendChild(head);
    const findTrack = (next: LiveLoopsState, patternId: string, trackId: string): typeof pattern.tracks[number] | undefined =>
      next.patterns.find((candidate) => candidate.id === patternId)?.tracks.find((candidate) => candidate.id === trackId);
    for (const track of pattern.tracks) {
      const row = h("div", "loop-grid-row");
      row.appendChild(h("span", "loop-track-label", track.name));
      const mode = document.createElement("select");
      mode.className = "loop-track-mode";
      mode.innerHTML = '<option value="drum">DRUM</option><option value="note">MELODIA</option>';
      mode.value = track.mode;
      mode.title = "Tipo de evento desta track";
      mode.addEventListener("change", () => deps.update((next) => { const t = findTrack(next, pattern.id, track.id); if (t) t.mode = mode.value as "note" | "drum"; }));
      row.appendChild(mode);
      for (let step = 0; step < columns; step++) {
        const eventStep = s.quantize === "1/32" ? step * 0.5 : step;
        const event = track.events.find((e) => Math.abs(e.step - eventStep) < 0.001);
        const isPlayhead = state.ui.loopStep >= 0 && state.ui.loopStep % (track.length * (s.quantize === "1/32" ? 2 : 1)) === eventStep;
        const cell = btn("", `loop-cell ${event?.enabled ? "on" : ""} ${event?.kind === "note" ? "melodic" : ""} ${isPlayhead ? "playhead" : ""}`, () => deps.update((next) => {
          const p = next.patterns.find((x) => x.id === pattern.id); const t = p?.tracks.find((x) => x.id === track.id); if (!t) return;
          const existing = t.events.find((e) => Math.abs(e.step - eventStep) < 0.001);
          if (existing) existing.enabled = !existing.enabled;
          else t.events.push(t.mode === "note"
            ? { step: eventStep, kind: "note", note: 60, durationSteps: s.quantize === "1/32" ? 0.5 : 1, gate: 0.9, enabled: true, velocity: 0.9, part: state.ui.activePart }
            : { step: eventStep, kind: "drum", drum: "kick", enabled: true, velocity: 0.9 });
        }));
        cell.style.setProperty("--track-color", track.color); row.appendChild(cell);
      }
      grid.appendChild(row);
    }
    clear(mixer);
    mixer.appendChild(h("div", "loop-section-label", "MIXER DE LOOPS"));
    for (const track of pattern.tracks) {
      const row = h("div", "loop-mixer-row");
      row.appendChild(h("span", "loop-track-name", track.name));
      const arm = btn(s.recordingPatternId === pattern.id && s.recordingTrackId === track.id ? "ARMADA" : "ARM", `loop-arm ${s.recordingPatternId === pattern.id && s.recordingTrackId === track.id ? "on" : ""}`, () => deps.update((next) => { next.recordingPatternId = pattern.id; next.recordingTrackId = track.id; }));
      const mute = btn(track.muted ? "MUTED" : "M", `loop-mute ${track.muted ? "on" : ""}`, () => deps.update((next) => { const t = findTrack(next, pattern.id, track.id); if (t) t.muted = !t.muted; }));
      const solo = btn(track.solo ? "SOLO" : "S", `loop-solo ${track.solo ? "on" : ""}`, () => deps.update((next) => { const t = findTrack(next, pattern.id, track.id); if (t) t.solo = !t.solo; }));
      const volume = h("input", "loop-volume") as HTMLInputElement; volume.type = "range"; volume.min = "0"; volume.max = "1"; volume.step = ".01"; volume.value = String(track.volume); volume.addEventListener("input", () => deps.update((next) => { const t = findTrack(next, pattern.id, track.id); if (t) t.volume = Number(volume.value); }));
      const pan = h("input", "loop-pan") as HTMLInputElement; pan.type = "range"; pan.min = "-1"; pan.max = "1"; pan.step = ".01"; pan.value = String(track.pan); pan.title = "PAN L / C / R"; pan.addEventListener("input", () => deps.update((next) => { const t = findTrack(next, pattern.id, track.id); if (t) t.pan = Number(pan.value); }));
      const reverb = h("input", "loop-fx-mini") as HTMLInputElement; reverb.type = "range"; reverb.min = "0"; reverb.max = "1"; reverb.step = ".01"; reverb.value = String(track.fx.reverb); reverb.title = "REVERB"; reverb.addEventListener("input", () => deps.update((next) => { const t = findTrack(next, pattern.id, track.id); if (t) t.fx.reverb = Number(reverb.value); }));
      const makeFx = (name: "delay" | "chorus" | "comp"): HTMLInputElement => {
        const input = h("input", "loop-fx-mini") as HTMLInputElement;
        input.type = "range"; input.min = "0"; input.max = "1"; input.step = ".01"; input.value = String(track.fx[name]); input.title = name.toUpperCase();
        input.addEventListener("input", () => deps.update((next) => { const t = findTrack(next, pattern.id, track.id); if (t) t.fx[name] = Number(input.value); }));
        return input;
      };
      row.append(arm, mute, solo, volume, pan, reverb, makeFx("delay"), makeFx("chorus"), makeFx("comp")); mixer.appendChild(row);
    }
  }

  return { el, refresh, tick: () => { /* o playhead é atualizado pelo relógio compartilhado */ } };
}
