/**
 * MARTT STAGE KEYS — entrada do motor/UI.
 * Liga motor de áudio, biblioteca (Factory + SF2), presets, MIDI, teclado
 * virtual, detecção de nota por áudio e a ponte com o shell nativo.
 */

import { HostBridge } from "./bridge";
import { MarttEngine } from "./audio/engine";
import { EffectsChain } from "./audio/effects";
import { collectAndroidDiagnostics } from "./diagnostics";
import { DEFAULT_WAVE3_STATE, Wave3Engine, type Wave3State } from "./audio/wave3";
import { StagePadsEngine } from "./audio/stage-pads";
import { StationController } from "./station/controller";
import { identifyChord } from "./audio/chords";
import { NoteDetector } from "./audio/note-detect";
import {
  MidiInput,
  decodeMidiMessage,
  formatMidiEvent,
  type MidiEvent,
  type MidiMonitorEntry,
} from "./midi/input";
import { Library } from "./state/library";
import { createSelfTest, type SelfTestReport } from "./selftest";
import { meterWorkletError } from "./audio/worklet";
import {
  FACTORY_PRESETS,
  deleteUserPreset,
  exportPreset,
  findPreset,
  importPreset,
  listUserPresets,
  normalizePreset,
  presetsMirror,
  restorePresetsMirror,
  saveUserPreset,
} from "./state/presets";
import { Store, type AppState, type TabId } from "./state/store";
import {
  describeTarget,
  midiToName,
  partPlaysNote,
  PART_IDS,
  type FaderId,
  type MidiMapping,
  type PartId,
  type PresetData,
  type ZoneMode,
} from "./types";
import { base64ToArrayBuffer, clamp, h } from "./ui/dom";
import { createKeyboard, type KeyboardHandle } from "./ui/keyboard";
import { getLanguage, LANGUAGE_LABELS, setLanguage, translateDom, type Language } from "./ui/i18n";
import { BUILTIN_SF2_BASE64, BUILTIN_SF2_FILE } from "./builtin-sf2";
import {
  buildFxPanel,
  buildKeysPanel,
  buildMixerPanel,
  type Panel,
  type PanelDeps,
} from "./ui/panels-main";
import {
  buildMidiPanel,
  buildPresetPanel,
  buildSoundPanel,
  buildZonesPanel,
  type LibPanelDeps,
} from "./ui/panels-lib";
import { buildStagePadsPanel, createStationLogo, type StagePadsPanelDeps } from "./ui/panel-stage-pads";
import { buildWave3Panel, type Wave3PanelDeps } from "./ui/panel-wave3";
import { buildLoopfyliPanel } from "./ui/panel-loopfyli";
import { SharedLoopClock, automationValue, quantizeBeat, sanitizeLiveLoops, type LiveLoopsState, type LoopEvent, type LoopTrack } from "./loops/loopfyli";
const GENERALUSER_SF2_FILE = "GeneralUser-GS.sf2";

const bridge = new HostBridge();
const engine = new MarttEngine();
const stagePads = new StagePadsEngine(engine, engine.auxInput);
const library = new Library();
const store = new Store();
const wave3ByPart = new Map<PartId, Wave3Engine>();
for (const part of PART_IDS) {
  wave3ByPart.set(part, new Wave3Engine(engine.ctx, engine.auxInput, store.get().wave3ByPart[part] ?? store.get().wave3));
}
const wave3For = (part: PartId = store.get().ui.activePart): Wave3Engine => wave3ByPart.get(part) ?? wave3ByPart.get("PIANO")!;
const wave3 = wave3For();
interface LoopTrackAudio {
  input: GainNode;
  pan: StereoPannerNode;
  fx: EffectsChain;
  synth: Wave3Engine;
}
const loopTrackAudio = new Map<string, LoopTrackAudio>();
const loopNoteTimers = new Set<number>();

function stopLoopAudio(): void {
  for (const timer of loopNoteTimers) window.clearTimeout(timer);
  loopNoteTimers.clear();
  for (const runtime of loopTrackAudio.values()) {
    runtime.synth.dispose();
    runtime.fx.dispose();
    try {
      runtime.input.disconnect();
      runtime.pan.disconnect();
    } catch { /* já desconectado */ }
  }
  loopTrackAudio.clear();
}
function loopAudioFor(track: LoopTrack, trackKey = track.id): LoopTrackAudio {
  const existing = loopTrackAudio.get(trackKey);
  if (existing) return existing;
  const input = engine.ctx.createGain();
  const pan = engine.ctx.createStereoPanner();
  const fx = new EffectsChain(engine.ctx);
  input.connect(pan);
  pan.connect(fx.input);
  fx.output.connect(engine.auxInput);
  const synth = new Wave3Engine(engine.ctx, input, DEFAULT_WAVE3_STATE);
  const runtime = { input, pan, fx, synth };
  loopTrackAudio.set(trackKey, runtime);
  applyLoopTrackAudio(track, runtime);
  return runtime;
}
function applyLoopTrackAudio(track: LoopTrack, runtime = loopAudioFor(track), step = 0): void {
  const now = engine.ctx.currentTime;
  const volume = automationValue(track, "volume", step, track.volume);
  const pan = automationValue(track, "pan", step, (track.pan + 1) / 2) * 2 - 1;
  const reverb = automationValue(track, "reverb", step, track.fx.reverb);
  const delay = automationValue(track, "delay", step, track.fx.delay);
  const chorus = automationValue(track, "chorus", step, track.fx.chorus);
  const comp = automationValue(track, "comp", step, track.fx.comp);
  runtime.input.gain.setTargetAtTime(track.enabled && !track.muted ? Math.max(0, Math.min(1, volume)) : 0, now, 0.012);
  runtime.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), now, 0.012);
  runtime.fx.setReverb({ on: reverb > 0.001, mix: reverb * 0.55, size: 0.42, decay: 0.5, damp: 0.4 });
  runtime.fx.setDelay({ on: delay > 0.001, mix: delay * 0.45, time: 60 / store.get().liveLoops.bpm / 2, feedback: 0.2 + delay * 0.35, pingpong: true });
  runtime.fx.setChorus({ on: chorus > 0.001, mix: chorus * 0.55, rate: 0.45, depth: 0.35, spread: 0.8 });
  runtime.fx.setComp({ on: comp > 0.001, threshold: -10 - comp * 16, ratio: 2 + comp * 5, attack: 0.006, release: 0.18, makeup: comp * 2 });
}
/** Station Pads: Musical Pads (12 blocos cromáticos) + Drum Pads + clock. */
const station = new StationController({
  store,
  core: engine,
  pads: stagePads,
  library,
  bridge,
  toast: (message) => toast(message),
  beginCcLearn: (target) => beginStationCcLearn(target),
});
station.loadPersisted();
const loopClock = new SharedLoopClock((clockEvent) => {
  if (clockEvent.type === "scene") {
    const queued = store.get().liveLoops.queuedSceneId;
    if (queued) store.update((draft) => { draft.liveLoops.activeSceneId = queued; draft.liveLoops.queuedSceneId = null; });
    return;
  }
  store.patchUi({ loopStep: clockEvent.step });
  const event = clockEvent.event;
  if (!event || !event.enabled) return;
  const liveState = store.get().liveLoops;
  const activePattern = liveState.patterns.find((p) => p.id === clockEvent.patternId);
  const track = activePattern?.tracks.find((t) => t.id === clockEvent.trackId);
  if (!track) return;
  const runtime = loopAudioFor(track, `${clockEvent.patternId ?? "pattern"}:${track.id}`);
  applyLoopTrackAudio(track, runtime, clockEvent.step);
  if (event.kind === "drum" && event.drum) {
    const slot = station.state.drums.pads.find((candidate) => candidate.role === event.drum);
    if (slot) stagePads.triggerPad(slot, event.velocity, engine.ctx.currentTime, runtime.input);
    return;
  }
  if (event.kind === "note" && event.note !== undefined) {
    const source = wave3For(event.part ?? store.get().ui.activePart);
    const sourceState = source.getState();
    runtime.synth.applyState({ ...sourceState, enabled: true });
    runtime.synth.noteOn(event.note, Math.round(event.velocity * 127));
    const gate = Math.max(0.05, Math.min(1, event.gate ?? 1));
    const divisionFactor = liveState.quantize === "1/32" ? 2 : 1;
    const timer = window.setTimeout(() => {
      loopNoteTimers.delete(timer);
      runtime.synth.noteOff(event.note!);
    }, Math.max(20, Math.round((event.durationSteps ?? 1) * gate * 60_000 / store.get().liveLoops.bpm / 4 / divisionFactor)));
    loopNoteTimers.add(timer);
  }
});
stagePads.onTick(() => loopClock.tick(store.get().liveLoops, engine.ctx.currentTime));
const midiLog: MidiMonitorEntry[] = [];
const midiBankMsb = new Map<number, number>();
const midiBankLsb = new Map<number, number>();
const activeNotes = new Set<number>();
let midiLogId = 1;
let midiDevices: { id: string; name: string; manufacturer: string; connected: boolean }[] = [];
let midiStatus: { available: boolean; error: string | null; sysex: boolean } = {
  available: false,
  error: "não inicializado",
  sysex: false,
};
let loopRecordOrigin = 0;
let loopRecordLastBeat = 0;
let loopRecordLastPerf = 0;
const loopRecordedActive = new Map<string, Array<{ index: number; eventIndex: number; started: number; patternId: string; trackId: string }>>();
const loopUndo: LiveLoopsState[] = [];
const loopRedo: LiveLoopsState[] = [];

function updateLiveLoops(mutator: (state: LiveLoopsState) => void): void {
  loopUndo.push(structuredClone(store.get().liveLoops));
  if (loopUndo.length > 80) loopUndo.shift();
  loopRedo.length = 0;
  store.update((draft) => mutator(draft.liveLoops));
}

function restoreLoopHistory(source: LiveLoopsState, target: LiveLoopsState[]): void {
  target.push(structuredClone(store.get().liveLoops));
  store.update((draft) => { draft.liveLoops = structuredClone(source); });
  stopLoopAudio();
  loopClock.reset();
  schedulePersist();
}

function undoLiveLoops(): void {
  const previous = loopUndo.pop();
  if (previous) restoreLoopHistory(previous, loopRedo);
}

function redoLiveLoops(): void {
  const next = loopRedo.pop();
  if (next) restoreLoopHistory(next, loopUndo);
}

/** Interrompe a performance antes de trocar o estado que a dirige. */
function panicPerformanceAudio(): void {
  // Cada módulo possui sua própria política de release/timer. Centralizar a
  // transição evita que uma cauda antiga sobreviva ao novo preset ou que um
  // Note Off atrasado atinja a parte recém-carregada.
  closeLoopRecordedNotes();
  engine.panic();
  stagePads.panic();
  for (const synth of wave3ByPart.values()) synth.allNotesOff();
  stopLoopAudio();
  loopClock.reset();
  activeRouting.clear();
  activeNotes.clear();
  sustainOn = false;
  store.patchUi({ chord: identifyChord([]), loopStep: -1 });
  keyboard.clearHighlights();
}

function recordingTrack(state: AppState, patternId: string | null, trackId: string | null): { patternId: string; track: LoopTrack } | null {
  const patterns = patternId ? state.liveLoops.patterns.filter((pattern) => pattern.id === patternId) : state.liveLoops.patterns;
  for (const pattern of patterns) {
    const track = pattern.tracks.find((candidate) => candidate.id === trackId);
    if (track) return { patternId: pattern.id, track };
  }
  return null;
}

function recordedStep(beat: number, division: LoopTrack["division"]): number {
  const quantizedBeat = quantizeBeat(beat, division);
  return quantizedBeat * (division === "1/32" ? 8 : 4);
}

function recordLoopMidi(ev: MidiEvent): void {
  const state = store.get();
  if (!state.liveLoops.recording || (ev.type !== "noteon" && ev.type !== "noteoff")) return;
  const eventPerf = performance.now();
  if (!loopRecordOrigin) loopRecordOrigin = ev.timestamp || eventPerf;
  const beat = Math.max(0, ((ev.timestamp || eventPerf) - loopRecordOrigin) / 60000 * state.liveLoops.bpm);
  loopRecordLastBeat = Math.max(loopRecordLastBeat, beat);
  loopRecordLastPerf = eventPerf;
  const patternId = state.liveLoops.recordingPatternId ?? state.liveLoops.patterns[0]?.id;
  const trackId = state.liveLoops.recordingTrackId ?? state.liveLoops.patterns[0]?.tracks[0]?.id;
  if (!patternId || !trackId) return;
  const target = recordingTrack(state, patternId, trackId);
  if (!target || target.track.mode !== "note") return;
  const key = `${ev.channel}:${ev.data1}`;
  if (ev.type === "noteon") {
    store.update((draft) => {
      draft.liveLoops.recordedEvents.push({ type: "noteon", note: ev.data1, velocity: ev.data2 / 127, channel: ev.channel, beat, patternId: target.patternId, trackId });
      draft.liveLoops.recordingPatternId = target.patternId;
      draft.liveLoops.recordingTrackId = trackId;
      const pattern = draft.liveLoops.patterns.find((candidate) => candidate.id === target.patternId);
      const track = pattern?.tracks.find((candidate) => candidate.id === trackId);
      if (track) {
        const event: LoopEvent = {
          step: recordedStep(beat, draft.liveLoops.quantize),
          kind: "note",
          enabled: true,
          velocity: Math.max(0, Math.min(1, ev.data2 / 127)),
          note: ev.data1,
          durationSteps: 1,
          gate: 1,
          channel: ev.channel,
          part: draft.ui.activePart,
        };
        track.events.push(event);
        const active = loopRecordedActive.get(key) ?? [];
        active.push({ index: draft.liveLoops.recordedEvents.length - 1, eventIndex: track.events.length - 1, started: beat, patternId: target.patternId, trackId });
        loopRecordedActive.set(key, active);
      }
    });
    schedulePersist();
    return;
  }
  const activeList = loopRecordedActive.get(key);
  const active = activeList?.pop();
  if (!active) return;
  store.update((draft) => {
    const item = draft.liveLoops.recordedEvents[active.index];
    if (item) item.durationBeats = Math.max(0.03125, beat - active.started);
    const pattern = draft.liveLoops.patterns.find((candidate) => candidate.id === active.patternId);
    const track = pattern?.tracks.find((candidate) => candidate.id === active.trackId);
    const event = track?.events[active.eventIndex];
    if (event && track) {
      const duration = Math.max(0.03125, beat - active.started);
      event.durationSteps = Math.max(0.5, duration * (draft.liveLoops.quantize === "1/32" ? 8 : 4));
      event.gate = 1;
    }
  });
  if (activeList?.length) loopRecordedActive.set(key, activeList);
  else loopRecordedActive.delete(key);
  schedulePersist();
}

/** Fecha notas gravadas que ficaram abertas ao parar, panicar ou desconectar. */
function closeLoopRecordedNotes(): void {
  const state = store.get();
  if (loopRecordedActive.size === 0) return;
  const elapsedSinceEvent = loopRecordLastPerf > 0
    ? Math.max(0, (performance.now() - loopRecordLastPerf) / 60000 * state.liveLoops.bpm)
    : 0;
  const beat = Math.max(loopRecordLastBeat, loopRecordLastBeat + elapsedSinceEvent);
  store.update((draft) => {
    for (const activeList of loopRecordedActive.values()) {
      for (const active of activeList) {
        const duration = Math.max(0.03125, beat - active.started);
        const item = draft.liveLoops.recordedEvents[active.index];
        if (item) item.durationBeats = duration;
        const pattern = draft.liveLoops.patterns.find((candidate) => candidate.id === active.patternId);
        const track = pattern?.tracks.find((candidate) => candidate.id === active.trackId);
        const event = track?.events[active.eventIndex];
        if (event) event.durationSteps = Math.max(0.5, duration * (draft.liveLoops.quantize === "1/32" ? 8 : 4));
      }
    }
  });
  loopRecordedActive.clear();
  schedulePersist();
}

let sustainOn = false;
let modValue = 0;
let pitchBendValue = 0;
let modulationSpring = false;
let pitchBendControl: HTMLInputElement | null = null;
let modulationControl: HTMLInputElement | null = null;
let pitchBendReadout: HTMLElement | null = null;
let modulationReadout: HTMLElement | null = null;
let modulationSpringButton: HTMLButtonElement | null = null;
let expression = 1;
let lastPresetSignature = "";
type SceneTheme = "green" | "black" | "blue" | "red" | "white" | "purple" | "amber" | "cyan";
const SCENE_THEMES: SceneTheme[] = ["green", "black", "blue", "red", "white", "purple", "amber", "cyan"];
let sceneTheme: SceneTheme = "green";
let sceneThemeButton: HTMLButtonElement | null = null;
let stationShortcutButton: HTMLButtonElement | null = null;
const DEFAULT_KEY_COLORS = { white: "#e8efe9", black: "#10161a", active: "#4baf70" } as const;
let keyColors = { ...DEFAULT_KEY_COLORS };
try {
  const storedColors = JSON.parse(localStorage.getItem("martt.key-colors") ?? "null") as Partial<typeof DEFAULT_KEY_COLORS> | null;
  if (storedColors) keyColors = { ...keyColors, ...storedColors };
} catch { /* storage opcional */ }
let lastSavedPresetId: string | null = null;
let saveShortcutButton: HTMLButtonElement | null = null;
let restoreShortcutButton: HTMLButtonElement | null = null;
try {
  const stored = localStorage.getItem("martt.scene-theme") as SceneTheme | null;
  if (stored && SCENE_THEMES.includes(stored)) sceneTheme = stored;
} catch {
  /* storage opcional */
}

/** notas ativas por parte (para note-off correto em layers/split) */
const activeRouting = new Map<number, PartId[]>();
let presetLoadGeneration = 0;
const FACTORY_FALLBACKS: Record<PartId, string> = {
  PIANO: "factory.hymn-piano",
  RHODES: "factory.warm-rhodes",
  STRINGS: "factory.string-ensemble",
  PAD: "factory.warm-pad",
  SYNTH: "factory.analog-synth",
  LEAD: "factory.glide-lead",
  BELL: "factory.digital-bell",
  BASS: "factory.synth-bass",
};

const noteDetector = new NoteDetector((state) => {
  store.patchUi({
    noteDetect: {
      running: state.running,
      error: state.error,
      noteName: state.note?.name ?? "",
      octave: state.note?.octave ?? null,
      cents: state.note?.cents ?? 0,
      level: state.level,
    },
  });
});

const midi = new MidiInput({
  onEvent: (ev, device) => handleMidiEvent(ev, device),
  onDevices: (devs) => {
    midiDevices = devs;
    if (devs.length) store.patchUi({ status: `MIDI DETECTADO · ${devs.map((d) => d.name).join(" · ")}` });
    store.notifyNow();
  },
  onState: (s) => {
    midiStatus = s;
    if (!s.available && s.error) store.patchUi({ status: s.error });
    store.notifyNow();
  },
});

// Identificação antecipada: o painel MIDI já abre com o hardware encontrado,
// sem esperar o usuário entrar na aba ou tocar uma primeira nota.
void midi.init(false);
window.addEventListener("pagehide", () => midi.dispose());
window.addEventListener("pageshow", () => { void midi.init(false); });
/** ------------------------------------------------------------- utilidades */

function toast(message: string): void {
  store.patchUi({ status: message });
}

function busy(message: string | null): void {
  store.patchUi({ busy: message });
}

function currentPreset(): PresetData {
  const state = store.get();
  // MASTER e retorno de FX fazem parte do preset (volume real do instrumento)
  return {
    ...state.preset,
    master: { volumeDb: state.master.volumeDb, fxDb: state.master.fxDb },
    wave3ByPart: structuredClone(state.wave3ByPart),
    liveLoops: structuredClone(state.liveLoops),
  };
}

function syncWave3FromPreset(preset: PresetData): void {
  const map = preset.wave3ByPart ?? store.get().wave3ByPart;
  const active = store.get().ui.activePart;
  const saved = map[active] ?? store.get().wave3ByPart[active] ?? DEFAULT_WAVE3_STATE;
  store.update((draft) => {
    draft.wave3ByPart = structuredClone(map);
    draft.wave3 = structuredClone(saved);
  });
  for (const part of PART_IDS) wave3For(part).applyState(map[part] ?? (part === active ? saved : DEFAULT_WAVE3_STATE));
}
function syncLiveLoopsFromPreset(preset: PresetData): void {
  store.update((draft) => { draft.liveLoops = sanitizeLiveLoops(preset.liveLoops); });
}

function activatePresetLiveLoops(preset: PresetData): void {
  // A troca de preset não pode deixar timers, vozes ou FX da sessão anterior
  // vivos enquanto o novo estado já aparece na interface.
  stopLoopAudio();
  loopClock.reset();
  syncLiveLoopsFromPreset(preset);
}

function persistCurrent(): void {
  try {
    const p = currentPreset();
    localStorage.setItem("martt.current.v1", JSON.stringify(p));
  } catch {
    /* quota */
  }
}

let persistTimer: number | null = null;
function schedulePersist(): void {
  if (persistTimer !== null) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistCurrent();
    void bridge.mirrorSave("martt.current.v1", JSON.stringify(currentPreset()));
    // espelho no shell nativo: presets e biblioteca sobrevivem à limpeza do WebView
    void bridge.mirrorSave("martt.presets.v1", presetsMirror());
    void bridge.mirrorSave("martt.library.v1", library.mirror());
  }, 700) as unknown as number;
}

/** Aplica todo o estado de um preset ao motor de áudio. */
async function applyPresetToEngine(preset: PresetData, loadInstruments = true): Promise<void> {
  const generation = ++presetLoadGeneration;
  const state = store.get();
  let masterVolume = state.master.volumeDb;
  let masterFx = state.master.fxDb;
  if (preset.master) {
    masterVolume = preset.master.volumeDb ?? masterVolume;
    masterFx = preset.master.fxDb ?? masterFx;
    store.update((draft) => {
      draft.master.volumeDb = masterVolume;
      draft.master.fxDb = masterFx;
    });
  }
  engine.setMasterVolume(masterVolume);
  engine.setFxReturn(masterFx);
  engine.setGlide(preset.glide.on, preset.glide.time);
  engine.effects.setEq(preset.eq);
  engine.effects.setComp(preset.comp);
  engine.effects.setReverb(preset.reverb);
  engine.effects.setDelay(
    preset.factory ? { ...preset.delay, on: false, mix: 0 } : preset.delay,
  );
  engine.effects.setChorus(preset.chorus);
  engine.effects.setCreative(preset.creative);
  for (const part of preset.parts) {
    engine.setPartVolume(part.id, part.volumeDb);
    engine.setPartPan(part.id, part.pan);
    engine.setPartMute(part.id, part.mute);
    engine.setPartSolo(part.id, part.solo);
    engine.setPartOctave(part.id, part.octave);
    engine.setPartTranspose(part.id, part.transpose);
    engine.setPartToneEq(part.id, part.toneEq ?? {});
  }
  if (!loadInstruments) return;
  for (const part of preset.parts) {
    if (!part.instrumentId) {
      engine.setPartInstrument(part.id, null);
      continue;
    }
    busy(`CARREGANDO ${part.id}…`);
    const requestedId = part.instrumentId;
    let inst = await library.ensure(requestedId, (msg) => busy(msg));
    // Um preset salvo pode apontar para um SF2 que foi removido do dispositivo.
    // Nesse caso, mantém a parte tocável com um factory equivalente em vez de
    // deixar o cartão com nome ativo e o motor silencioso.
    if (!inst) {
      const fallbackId = FACTORY_FALLBACKS[part.id];
      if (fallbackId !== requestedId) {
        inst = await library.ensure(fallbackId, (msg) => busy(msg));
        if (inst && store.get().preset.id === preset.id) {
          store.update((draft) => {
            const current = draft.preset.parts.find((item) => item.id === part.id);
            if (current) current.instrumentId = fallbackId;
          });
        }
      }
    }
    // Não permita que uma troca posterior de preset seja sobrescrita por uma
    // renderização antiga que terminou depois.
    if (generation !== presetLoadGeneration) return;
    engine.setPartInstrument(part.id, inst);
  }
  library.releaseUnused(
    preset.parts.map((part) => part.instrumentId).filter((id): id is string => Boolean(id)),
  );
  if (generation === presetLoadGeneration) busy(null);
}

/** Roteia uma nota para as partes que devem tocá-la (layers/split). */
function routeNoteOn(midi: number, velocity: number): void {
  activeNotes.add(midi);
  keyboard.highlight(midi, true);
  const state = store.get();
  const parts: PartId[] = [];
  for (const part of state.preset.parts) {
    if (!part.instrumentId) continue;
    if (!partPlaysNote(part, midi, state.preset.splitPoint)) continue;
    engine.noteOn(part.id, midi, velocity);
    wave3For(part.id).noteOn(midi, velocity);
    parts.push(part.id);
  }
  if (parts.length > 0) activeRouting.set(midi, parts);
  const chord = identifyChord([...activeNotes]);
  store.patchUi({ lastNote: midiToName(midi), chord });
}

function routeNoteOff(midi: number): void {
  keyboard.highlight(midi, false);
  const parts = activeRouting.get(midi);
  if (parts) {
    for (const part of parts) {
      engine.noteOff(part, midi);
      wave3For(part).noteOff(midi);
    }
    activeRouting.delete(midi);
  }
  activeNotes.delete(midi);
  store.patchUi({ chord: identifyChord([...activeNotes]) });
}

function setSustain(on: boolean): void {
  sustainOn = on;
  engine.setSustainAll(on);
  store.notifyNow();
}

/** --------------------------------------------------------------- MIDI */

function pushLog(ev: MidiEvent, device: string): void {
  midiLog.push({ ...ev, id: midiLogId++, device, text: formatMidiEvent(ev) });
  if (midiLog.length > 300) midiLog.splice(0, midiLog.length - 300);
}

function handleMidiEvent(ev: MidiEvent, device: string): void {
  // No protocolo MIDI, Note On com velocity 0 é semanticamente Note Off.
  // Normalizar antes do Station Pads, da gravação e do mixer evita notas
  // presas quando um controlador usa essa forma compacta de Note Off.
  if (ev.type === "noteon" && ev.data2 === 0) ev = { ...ev, type: "noteoff" };
  recordLoopMidi(ev);
  // Station Pads: notas aprendidas, oitava MIDI dos 12 blocos e GM canal 10.
  // Vem antes do filtro de canal para a bateria eletrônica (canal 10) funcionar.
  if ((ev.type === "noteon" || ev.type === "noteoff") && station.handleNote(ev.type, ev.data1, ev.data2, ev.channel)) {
    pushLog(ev, device);
    return;
  }
  const state = store.get();
  const filter = state.preset.midi.channel;
  if (filter !== "any" && ev.channel >= 0 && ev.channel !== filter) {
    pushLog(ev, device);
    return;
  }

  // MIDI LEARN tem prioridade sobre o mapeamento padrão
  const learn = state.ui.learnTarget;
  if (learn && ev.type === "cc" && ev.data1 !== 64 && ev.data1 !== 0 && ev.data1 !== 32) {
    store.update((draft) => {
      draft.preset.midi.mappings = [
        ...draft.preset.midi.mappings.filter((m) => m.target !== learn),
        {
          id: `map${Date.now().toString(36)}`,
          target: learn,
          cc: ev.data1,
          channel: filter,
          min: 0,
          max: 1,
        } as MidiMapping,
      ];
      draft.ui.learnTarget = null;
      draft.ui.status = `LEARN: ${describeTarget(learn)} ← CC${ev.data1}`;
    });
    persistCurrent();
    applyMappingValue(learn, ev.data2);
    bridge.haptic("success");
    return;
  }

  // mapeamentos do preset
  for (const m of state.preset.midi.mappings) {
    if (ev.type === "cc" && ev.data1 === m.cc && (m.channel === "any" || m.channel === ev.channel)) {
      applyMappingValue(m.target, ev.data2);
    }
  }

  switch (ev.type) {
    case "noteon":
      routeNoteOn(ev.data1, ev.data2);
      pushLog(ev, device);
      break;
    case "noteoff":
      routeNoteOff(ev.data1);
      pushLog(ev, device);
      break;
    case "pitchbend":
      pitchBendValue = clamp(ev.bend, -1, 1);
      engine.applyPitchBend(pitchBendValue * 2);
      for (const synth of wave3ByPart.values()) synth.setPitchBend(pitchBendValue);
      if (pitchBendControl) pitchBendControl.value = String(pitchBendValue);
      if (pitchBendReadout) pitchBendReadout.textContent = `${pitchBendValue >= 0 ? "+" : ""}${Math.round(pitchBendValue * 100)}%`;
      break;
    case "chan-aft":
      engine.applyAftertouch(ev.data1 / 127);
      break;
    case "poly-aft":
      // pressão polifônica: atua apenas nas vozes daquela nota
      engine.applyPolyAftertouch(ev.data1, ev.data2 / 127);
      break;
    case "cc":
      handleCc(ev.data1, ev.data2, ev.channel);
      break;
    case "program":
      if (state.preset.midi.programChange) {
        const part = state.preset.parts.find((p) => p.id === state.ui.activePart);
        const item = part?.instrumentId
          ? library.get(part.instrumentId)
          : undefined;
        if (item?.sf2Id) {
          const bank = ((midiBankMsb.get(ev.channel) ?? 0) << 7) | (midiBankLsb.get(ev.channel) ?? 0);
          const target = library.findByProgram(item.sf2Id, ev.data1, bank)
            ?? library.findByProgram(item.sf2Id, ev.data1, 0);
          if (target) void assignInstrument(target.id);
        }
      }
      break;
    default:
      break;
  }
  if (ev.type !== "noteon" && ev.type !== "noteoff") pushLog(ev, device);
}

function handleCc(cc: number, value: number, channel = 0): void {
  const v = value / 127;
  switch (cc) {
    case 0:
      midiBankMsb.set(channel, value);
      break;
    case 32:
      midiBankLsb.set(channel, value);
      break;
    case 7: // volume -> MASTER
      store.update((d) => {
        d.master.volumeDb = -60 + v * 66;
      });
      engine.setMasterVolume(store.get().master.volumeDb * expression);
      break;
    case 11: // expression
      expression = v;
      engine.setMasterVolume(store.get().master.volumeDb * expression);
      break;
    case 1: // modulação -> brilho
      modValue = v;
      engine.applyModulation(v);
      for (const synth of wave3ByPart.values()) synth.setModulation(v);
      if (modulationControl) modulationControl.value = String(modValue);
      if (modulationReadout) modulationReadout.textContent = `${Math.round(modValue * 100)}%`;
      break;
    case 10: // pan da parte ativa
      store.update((d) => {
        const p = d.preset.parts.find((x) => x.id === d.ui.activePart);
        if (p) p.pan = (v - 0.5) * 2;
      });
      engine.setPartPan(store.get().ui.activePart, (v - 0.5) * 2);
      break;
    case 64:
      setSustain(value >= 64);
      break;
    case 123:
      panicPerformanceAudio();
      break;
    default:
      break;
  }
  void modValue;
}

/** MIDI Learn de CC para controles do Station Pads (volume, reverb, filtro). */
function beginStationCcLearn(target: string): void {
  store.patchUi({ learnTarget: target, status: "MIDI LEARN: mova um knob/fader do controlador" });
}

function applyMappingValue(target: string, value: number): void {
  const v = value / 127;
  if (target === "master.volume") {
    store.update((d) => {
      d.master.volumeDb = -60 + v * 66;
    });
    engine.setMasterVolume(store.get().master.volumeDb);
    return;
  }
  if (target === "fx.return") {
    store.update((d) => {
      d.master.fxDb = -60 + v * 66;
    });
    engine.setFxReturn(store.get().master.fxDb);
    return;
  }
  if (target.startsWith("part.")) {
    const [, id, prop, toneBand] = target.split(".");
    const part = id as PartId;
    if (prop === "volume") {
      const db = -60 + v * 66;
      store.update((d) => {
        const p = d.preset.parts.find((x) => x.id === part);
        if (p) p.volumeDb = db;
      });
      engine.setPartVolume(part, db);
    } else if (prop === "pan") {
      const pan = (v - 0.5) * 2;
      store.update((d) => {
        const p = d.preset.parts.find((x) => x.id === part);
        if (p) p.pan = pan;
      });
      engine.setPartPan(part, pan);
    } else if (prop === "toneEq" && toneBand) {
      const gain = -15 + v * 30;
      const current = store.get().preset.parts.find((x) => x.id === part)?.toneEq;
      const patch = { ...(current ?? {}), [toneBand]: gain };
      store.update((d) => {
        const p = d.preset.parts.find((x) => x.id === part);
        if (p) p.toneEq = { on: true, low: 0, lowMid: 0, mid: 0, high: 0, lowFc: 110, lowMidFc: 360, midFc: 1400, highFc: 5200, ...p.toneEq, [toneBand]: gain } as typeof p.toneEq;
      });
      engine.setPartToneEq(part, patch);
    }
    return;
  }
  if (target.startsWith("station.")) {
    station.applyCc(target, v);
    return;
  }
  switch (target) {
    case "fx.eq.low":
      store.update((d) => {
        d.preset.eq.low = (v - 0.5) * 30;
      });
      engine.effects.setEq({ low: (v - 0.5) * 30 });
      break;
    case "fx.eq.mid":
      store.update((d) => {
        d.preset.eq.mid = (v - 0.5) * 30;
      });
      engine.effects.setEq({ mid: (v - 0.5) * 30 });
      break;
    case "fx.eq.high":
      store.update((d) => {
        d.preset.eq.high = (v - 0.5) * 30;
      });
      engine.effects.setEq({ high: (v - 0.5) * 30 });
      break;
    case "fx.eq.lowfc":
      store.update((d) => { d.preset.eq.lowFc = 60 + v * 340; });
      engine.effects.setEq({ lowFc: 60 + v * 340 });
      break;
    case "fx.eq.midfc":
      store.update((d) => { d.preset.eq.midFc = 200 + v * 5800; });
      engine.effects.setEq({ midFc: 200 + v * 5800 });
      break;
    case "fx.eq.highfc":
      store.update((d) => { d.preset.eq.highFc = 1500 + v * 10500; });
      engine.effects.setEq({ highFc: 1500 + v * 10500 });
      break;
    case "fx.comp.threshold":
      store.update((d) => {
        d.preset.comp.threshold = -48 + v * 48;
      });
      engine.effects.setComp({ threshold: -48 + v * 48 });
      break;
    case "fx.comp.ratio":
      store.update((d) => { d.preset.comp.ratio = 1 + v * 19; });
      engine.effects.setComp({ ratio: 1 + v * 19 });
      break;
    case "fx.comp.attack":
      store.update((d) => { d.preset.comp.attack = 0.001 + v * 0.199; });
      engine.effects.setComp({ attack: 0.001 + v * 0.199 });
      break;
    case "fx.comp.release":
      store.update((d) => { d.preset.comp.release = 0.03 + v * 1.17; });
      engine.effects.setComp({ release: 0.03 + v * 1.17 });
      break;
    case "fx.comp.makeup":
      store.update((d) => { d.preset.comp.makeup = v * 18; });
      engine.effects.setComp({ makeup: v * 18 });
      break;
    case "fx.reverb.size":
    case "fx.reverb.decay":
    case "fx.reverb.damp": {
      const key = target.split(".").pop() as "size" | "decay" | "damp";
      const mapped = key === "size" ? 0.05 + v * 0.95 : v;
      store.update((d) => { d.preset.reverb[key] = mapped; });
      engine.effects.setReverb({ [key]: mapped });
      break;
    }
    case "fx.reverb.mix":
      store.update((d) => {
        d.preset.reverb.mix = v;
      });
      engine.effects.setReverb({ mix: v });
      break;
    case "fx.delay.time":
      store.update((d) => { d.preset.delay.time = 0.02 + v * 1.18; });
      engine.effects.setDelay({ time: 0.02 + v * 1.18 });
      break;
    case "fx.delay.feedback":
      store.update((d) => { d.preset.delay.feedback = v * 0.92; });
      engine.effects.setDelay({ feedback: v * 0.92 });
      break;
    case "fx.delay.mix":
      store.update((d) => {
        d.preset.delay.mix = v;
      });
      engine.effects.setDelay({ mix: v });
      break;
    case "fx.chorus.rate":
      store.update((d) => { d.preset.chorus.rate = 0.05 + v * 5.95; });
      engine.effects.setChorus({ rate: 0.05 + v * 5.95 });
      break;
    case "fx.chorus.depth":
      store.update((d) => { d.preset.chorus.depth = v; });
      engine.effects.setChorus({ depth: v });
      break;
    case "fx.chorus.mix":
      store.update((d) => {
        d.preset.chorus.mix = v;
      });
      engine.effects.setChorus({ mix: v });
      break;
    case "fx.chorus.spread":
      store.update((d) => { d.preset.chorus.spread = v; });
      engine.effects.setChorus({ spread: v });
      break;
    case "fx.creative.drive":
    case "fx.creative.cutoff":
    case "fx.creative.resonance":
    case "fx.creative.phaserRate":
    case "fx.creative.phaserDepth":
    case "fx.creative.phaserMix": {
      type CreativeKey = "drive" | "cutoff" | "resonance" | "phaserRate" | "phaserDepth" | "phaserMix";
      const key = target.split(".").pop() as CreativeKey;
      const ranges: Record<CreativeKey, [number, number]> = {
        drive: [0, 1], cutoff: [120, 18000], resonance: [0, 1],
        phaserRate: [0.05, 8], phaserDepth: [0, 1], phaserMix: [0, 1],
      };
      const [min, max] = ranges[key];
      const mapped = min + v * (max - min);
      store.update((d) => { d.preset.creative[key] = mapped; });
      engine.effects.setCreative({ [key]: mapped });
      break;
    }
    case "fx.glide.time":
      store.update((d) => {
        d.preset.glide.time = 0.01 + v * 1.19;
      });
      engine.setGlide(store.get().preset.glide.on, 0.01 + v * 1.19);
      break;
    default:
      break;
  }
  schedulePersist();
}

/** --------------------------------------------------------- ações da UI */

async function assignInstrumentToPart(part: PartId, itemId: string): Promise<void> {
  const generation = ++presetLoadGeneration;
  const item = library.get(itemId);
  if (!item) return;
  // O SF2 libera suas vozes ao trocar o instrumento; o Wave-3 é um motor
  // separado e precisa ser limpo explicitamente para a mesma parte.
  engine.stopPart(part, 0.035);
  wave3For(part).allNotesOff();
  busy(`CARREGANDO ${item.name}…`);
  const inst = await library.ensure(itemId, (msg) => busy(msg));
  if (generation !== presetLoadGeneration) return;
  if (!inst) {
    busy(null);
    toast("FALHA AO CARREGAR SOM");
    return;
  }
  engine.setPartInstrument(part, inst);
  store.update((d) => {
    const p = d.preset.parts.find((x) => x.id === part);
    if (p) p.instrumentId = itemId;
    d.preset.updatedAt = Date.now();
  });
  library.releaseUnused(
    store
      .get()
      .preset.parts.map((current) => current.instrumentId)
      .filter((id): id is string => Boolean(id)),
  );
  busy(null);
  toast(`${part}: ${inst.name.toUpperCase()}`);
  schedulePersist();
}

async function assignInstrument(itemId: string): Promise<void> {
  await assignInstrumentToPart(store.get().ui.activePart, itemId);
}

function loadPreset(id: string): void {
  const preset = findPreset(id);
  if (!preset) return;
  if (!preset.factory) lastSavedPresetId = preset.id;
  panicPerformanceAudio();
  const loaded = JSON.parse(JSON.stringify(preset)) as PresetData;
  const firstTone = loaded.parts.find((part) => part.instrumentId);
  store.replacePreset(loaded);
  activatePresetLiveLoops(loaded);
  if (firstTone) store.patchUi({ activePart: firstTone.id });
  syncWave3FromPreset(loaded);
  store.patchUi({ status: `PRESET ${preset.name.toUpperCase()}` });
  void applyPresetToEngine(store.get().preset, true).then(() => schedulePersist());
}
function resetToDefaults(): void {
  // O primeiro Factory Set é a referência sonora limpa do instrumento.
  panicPerformanceAudio();
  // O Station Pads é silenciado, mas seus blocos/MP3/sets do usuário são
  // preservados (ele tem o próprio "Restaurar Station Pads" com confirmação).
  stagePads.panic();
  for (const synth of wave3ByPart.values()) synth.allNotesOff();
  if (store.get().pads.clock.loop) station.toggleLoop();
  if (store.get().pads.clock.metronome) station.toggleMetronome();
  sceneTheme = "green";
  applySceneTheme();
  if (sceneThemeButton) {
    sceneThemeButton.textContent = `CENÁRIO · ${SCENE_THEME_LABELS[sceneTheme]}`;
    sceneThemeButton.title = "Mudar cenário: preto, azul, vermelho, branco ou verde";
  }
  activeRouting.clear();
  activeNotes.clear();
  store.patchUi({ chord: identifyChord([]) });
  sustainOn = false;
  expression = 1;
  modValue = 0;
  engine.applyModulation(0);
  pitchBendValue = 0;
  modulationSpring = false;
  modulationSpringButton?.classList.remove("on");
  if (pitchBendControl) pitchBendControl.value = "0";
  if (modulationControl) modulationControl.value = "0";
  if (pitchBendReadout) pitchBendReadout.textContent = "0%";
  if (modulationReadout) modulationReadout.textContent = "0%";
  noteDetector.stop();
  const factory = JSON.parse(JSON.stringify(FACTORY_PRESETS[0])) as PresetData;
  store.update((draft) => {
    draft.preset = factory;
    draft.wave3 = JSON.parse(JSON.stringify(DEFAULT_WAVE3_STATE)) as Wave3State;
    draft.wave3ByPart = { PIANO: JSON.parse(JSON.stringify(DEFAULT_WAVE3_STATE)) as Wave3State };
    draft.master.volumeDb = 0;
    draft.master.fxDb = -3;
    draft.ui.keyboardBase = 48;
    draft.ui.activePart = "PIANO";
    draft.ui.learnTarget = null;
    draft.ui.status = "RESTAURADO AO PADRÃO";
    draft.ui.busy = null;
    draft.ui.noteDetect = {
      running: false,
      error: null,
      noteName: "",
      octave: null,
      cents: 0,
      level: 0,
    };
  });
  for (const part of PART_IDS) wave3For(part).applyState(store.get().wave3ByPart[part] ?? store.get().wave3);
  keyboard.setSplitPoint(factory.splitPoint);
  keyboard.setRange(48, whiteKeys());
  void applyPresetToEngine(factory, true).then(() => {
    updateKbdRange();
    schedulePersist();
    toast("CONFIGURAÇÕES PADRÃO RESTAURADAS");
  });
  bridge.haptic("medium");
}
function savePreset(): void {
  const current = currentPreset();
  const p = JSON.parse(JSON.stringify(current)) as PresetData;
  if (p.factory) {
    // SALVAR em um factory cria uma cópia editável com ID próprio. Assim,
    // alterações futuras de FX não sobrescrevem o timbre original salvo.
    p.id = `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
    p.name = `${p.name} · SALVO`;
    p.factory = false;
    p.createdAt = Date.now();
  }
  p.updatedAt = Date.now();
  const ok = saveUserPreset(p);
  if (ok) {
    lastSavedPresetId = p.id;
    store.replacePreset(p);
    activatePresetLiveLoops(p);
    if (saveShortcutButton) saveShortcutButton.textContent = "SALVO ✓";
    if (restoreShortcutButton) restoreShortcutButton.disabled = false;
    void applyPresetToEngine(p, true);
    schedulePersist();
  }
  toast(ok ? `PRESET SALVO: ${p.name.toUpperCase()}` : "FALHA AO SALVAR");
}
function restoreSavedPreset(): void {
  if (!lastSavedPresetId) {
    toast("NENHUM PRESET SALVO AINDA");
    return;
  }
  loadPreset(lastSavedPresetId);
  if (saveShortcutButton) saveShortcutButton.textContent = "SALVAR";
  toast("PRESET SALVO RESTAURADO");
}
function overwritePreset(): void {
  const p = currentPreset();
  if (p.factory) {
    // Overwrite em um factory cria uma cópia editável, sem destruir o som original.
    savePresetAs();
    return;
  }
  const ok = saveUserPreset({ ...p, factory: false, updatedAt: Date.now() });
  toast(ok ? `OVERWRITE: ${p.name.toUpperCase()}` : "FALHA AO ATUALIZAR");
  schedulePersist();
}

function savePresetAs(): void {
  const name = prompt("Nome do novo preset:", `${currentPreset().name} 2`);
  if (!name) return;
  const copy = JSON.parse(JSON.stringify(currentPreset())) as PresetData;
  copy.id = `p${Date.now().toString(36)}`;
  copy.name = name.slice(0, 40).toUpperCase();
  copy.factory = false;
  copy.createdAt = Date.now();
  copy.updatedAt = Date.now();
  store.replacePreset(copy);
  activatePresetLiveLoops(copy);
  saveUserPreset(copy);
  toast(`SALVO COMO ${copy.name}`);
}

function duplicatePreset(id: string): void {
  const all = [...FACTORY_PRESETS, ...listUserPresets()];
  const src = all.find((p) => p.id === id);
  if (!src) return;
  const copy = JSON.parse(JSON.stringify(src)) as PresetData;
  copy.id = `p${Date.now().toString(36)}`;
  copy.name = `${src.name} COPY`;
  copy.factory = false;
  copy.createdAt = Date.now();
  copy.updatedAt = Date.now();
  saveUserPreset(copy);
  store.replacePreset(copy);
  activatePresetLiveLoops(copy);
  // o preset duplicado passa a ser o ativo: motor e UI precisam ficar iguais
  void applyPresetToEngine(copy, true).then(() => schedulePersist());
  toast(`DUPLICADO: ${copy.name}`);
}

function deletePreset(id: string): void {
  const preset = findPreset(id);
  if (!preset) return;
  if (preset.factory) {
    toast("PRESETS DE FÁBRICA NÃO PODEM SER EXCLUÍDOS");
    return;
  }
  if (!confirm(`Excluir o preset "${preset.name}"?`)) return;
  deleteUserPreset(id);
  const next = [...FACTORY_PRESETS, ...listUserPresets()][0];
  if (next) loadPreset(next.id);
  toast("PRESET EXCLUÍDO");
}

function toggleFavoritePreset(id: string): void {
  const all = [...FACTORY_PRESETS, ...listUserPresets()];
  const found = all.find((p) => p.id === id);
  if (!found) return;
  const next = !found.favorite;
  if (found.factory) {
    toast("PRESET DE FÁBRICA — FAVORITE DISPONÍVEL APÓS SALVAR");
    return;
  }
  const copy = { ...found, favorite: next };
  saveUserPreset(copy);
  if (currentPreset().id === id) store.update((d) => void (d.preset.favorite = next));
  store.notifyNow();
}

async function importPresetFile(): Promise<void> {
  const file = await bridge.pickFile(".json,application/json");
  if (!file) return;
  try {
    const text = new TextDecoder().decode(file.bytes);
    const preset = importPreset(text);
    panicPerformanceAudio();
    saveUserPreset(preset);
    store.replacePreset(preset);
    activatePresetLiveLoops(preset);
    await applyPresetToEngine(preset, true);
    toast(`IMPORTADO: ${preset.name}`);
  } catch (err) {
    toast(`FALHA NO IMPORT: ${err instanceof Error ? err.message : "arquivo inválido"}`);
  }
}

async function exportPresetFile(): Promise<void> {
  const text = exportPreset(currentPreset());
  const name = `${currentPreset().name.replace(/[^\w\-]+/g, "_")}.marttpreset.json`;
  const dest = await bridge.saveText(name, text);
  toast(dest ? `EXPORTADO: ${dest}` : "EXPORTAÇÃO INDISPONÍVEL");
}

async function importSf2(): Promise<void> {
  const file = await bridge.pickFile(".sf2,audio/x-soundfont,application/octet-stream");
  if (!file) return;
  busy("ANALISANDO SF2…");
  try {
    const result = await library.importSf2(file.bytes, file.name, "file");
    busy(null);
    store.patchUi({
      sf2Tab: "IMPORTED",
      status: `SF2: ${result.bank.name} · ${result.presets.length} PRESETS`,
    });
    store.notifyNow();
    toast(
      `${result.presets.length} PRESETS · ${result.bank.instruments.length} INSTRUMENTOS · ${(result.bank.byteLength / 1048576).toFixed(1)} MB`,
    );
    if (!result.persisted) {
      // honestidade: sem armazenamento local o banco vale só nesta sessão
      toast("AVISO: BINÁRIO NÃO GRAVADO — BANCO VÁLIDO APENAS NESTA SESSÃO");
    }
    void bridge.mirrorSave("martt.library.v1", library.mirror());
  } catch (err) {
    busy(null);
    toast(`SF2 INVÁLIDO: ${err instanceof Error ? err.message : "erro"}`);
  }
}

function setZone(part: PartId, zone: ZoneMode): void {
  store.update((d) => {
    const p = d.preset.parts.find((x) => x.id === part);
    if (p) p.zone = zone;
  });
  schedulePersist();
}

function quickLayer(): void {
  const order: PartId[] = ["PIANO", "STRINGS", "PAD"];
  const defaults: Record<string, string> = {
    PIANO: "factory.grand-piano",
    STRINGS: "factory.string-ensemble",
    PAD: "factory.warm-pad",
  };
  void (async () => {
    for (const part of order) {
      const state = store.get();
      const p = state.preset.parts.find((x) => x.id === part);
      const id = p?.instrumentId ?? defaults[part];
      store.update((d) => {
        const target = d.preset.parts.find((x) => x.id === part);
        if (target) {
          target.instrumentId = id;
          target.zone = "LAYER";
        }
      });
      const inst = await library.ensure(id, (m) => busy(m));
      engine.setPartInstrument(part, inst);
      engine.setPartVolume(part, part === "PIANO" ? -6 : part === "STRINGS" ? -11 : -15);
    }
    library.releaseUnused(
      store
        .get()
        .preset.parts.map((part) => part.instrumentId)
        .filter((id): id is string => Boolean(id)),
    );
    store.update((d) => {
      d.preset.parts.forEach((p) => {
        if (order.includes(p.id)) p.volumeDb = p.id === "PIANO" ? -6 : p.id === "STRINGS" ? -11 : -15;
      });
    });
    busy(null);
    toast("LAYER: PIANO + STRINGS + PAD");
    schedulePersist();
  })();
}

function quickSplit(): void {
  void (async () => {
    store.update((d) => {
      d.preset.splitPoint = 60;
      const bass = d.preset.parts.find((x) => x.id === "BASS");
      const piano = d.preset.parts.find((x) => x.id === "PIANO");
      if (bass) {
        bass.instrumentId = bass.instrumentId ?? "factory.synth-bass";
        bass.zone = "LEFT";
        bass.volumeDb = -4;
      }
      if (piano) {
        piano.instrumentId = piano.instrumentId ?? "factory.grand-piano";
        piano.zone = "RIGHT";
        piano.volumeDb = -4;
      }
    });
    const state = store.get();
    for (const id of ["BASS", "PIANO"] as PartId[]) {
      const p = state.preset.parts.find((x) => x.id === id);
      if (!p?.instrumentId) continue;
      const inst = await library.ensure(p.instrumentId, (m) => busy(m));
      engine.setPartInstrument(id, inst);
      engine.setPartVolume(id, p.volumeDb);
    }
    library.releaseUnused(
      store
        .get()
        .preset.parts.map((part) => part.instrumentId)
        .filter((id): id is string => Boolean(id)),
    );
    keyboard.setSplitPoint(60);
    busy(null);
    toast("SPLIT: BASS ESQ. / PIANO DIR. (C4)");
    schedulePersist();
  })();
}

/** ------------------------------------------------------ deps dos painéis */

const panelDeps: PanelDeps = {
  actions: {
    setFader(id: FaderId, db: number) {
      if (id === "MASTER") {
        store.update((d) => void (d.master.volumeDb = db));
        engine.setMasterVolume(db);
      } else if (id === "FX") {
        store.update((d) => void (d.master.fxDb = db));
        engine.setFxReturn(db);
      } else {
        store.update((d) => {
          const p = d.preset.parts.find((x) => x.id === id);
          if (p) p.volumeDb = db;
        });
        engine.setPartVolume(id as PartId, db);
      }
      schedulePersist();
    },
    setPartPan(part, pan) {
      store.update((d) => {
        const p = d.preset.parts.find((x) => x.id === part);
        if (p) p.pan = pan;
      });
      engine.setPartPan(part, pan);
      schedulePersist();
    },
    setPartToneEq(part, patch) {
      store.update((d) => {
        const p = d.preset.parts.find((x) => x.id === part);
        if (p) p.toneEq = { ...p.toneEq, ...patch } as typeof p.toneEq;
      });
      const updated = store.get().preset.parts.find((x) => x.id === part);
      if (updated) engine.setPartToneEq(part, updated.toneEq ?? {});
      schedulePersist();
    },
    toggleMute(part) {
      const p = store.get().preset.parts.find((x) => x.id === part);
      if (!p) return;
      engine.setPartMute(part, !p.mute);
      store.update((d) => {
        const t = d.preset.parts.find((x) => x.id === part);
        if (t) t.mute = !t.mute;
      });
      schedulePersist();
    },
    toggleSolo(part) {
      const p = store.get().preset.parts.find((x) => x.id === part);
      if (!p) return;
      engine.setPartSolo(part, !p.solo);
      store.update((d) => {
        const t = d.preset.parts.find((x) => x.id === part);
        if (t) t.solo = !t.solo;
      });
      schedulePersist();
    },
    setActivePart(part) {
      store.patchUi({ activePart: part });
      const next = store.get().preset.wave3ByPart?.[part] ?? store.get().wave3ByPart[part];
      if (next) {
        store.update((draft) => {
          draft.wave3 = structuredClone(next);
          draft.wave3ByPart[part] = structuredClone(next);
        });
        wave3For(part).applyState(next);
      }
    },
    shiftKeyboardOctave(delta) {
      const state = store.get();
      const base = clamp(state.ui.keyboardBase + delta * 12, 12, 96);
      store.patchUi({ keyboardBase: base });
      keyboard.setRange(base, whiteKeys());
    },
    shiftPartOctave(delta) {
      const part = store.get().ui.activePart;
      const p = store.get().preset.parts.find((x) => x.id === part);
      if (!p) return;
      const next = clamp(p.octave + delta, -3, 3);
      engine.setPartOctave(part, next);
      store.update((d) => {
        const t = d.preset.parts.find((x) => x.id === part);
        if (t) t.octave = next;
      });
      schedulePersist();
    },
    shiftPartTranspose(delta) {
      const part = store.get().ui.activePart;
      const p = store.get().preset.parts.find((x) => x.id === part);
      if (!p) return;
      const next = clamp(p.transpose + delta, -12, 12);
      engine.setPartTranspose(part, next);
      store.update((d) => {
        const t = d.preset.parts.find((x) => x.id === part);
        if (t) t.transpose = next;
      });
      schedulePersist();
    },
    toggleSustain() {
      setSustain(!sustainOn);
    },
    panic() {
      panicPerformanceAudio();
      toast("PANIC");
    },
    setGlide(patch) {
      store.update((d) => {
        if (patch.on !== undefined) d.preset.glide.on = patch.on;
        if (patch.time !== undefined) d.preset.glide.time = patch.time;
      });
      const g = store.get().preset.glide;
      engine.setGlide(g.on, g.time);
      schedulePersist();
    },
    setEq(patch) {
      store.update((d) => Object.assign(d.preset.eq, patch));
      engine.effects.setEq(store.get().preset.eq);
      schedulePersist();
    },
    setComp(patch) {
      store.update((d) => Object.assign(d.preset.comp, patch));
      engine.effects.setComp(store.get().preset.comp);
      schedulePersist();
    },
    setReverb(patch) {
      store.update((d) => Object.assign(d.preset.reverb, patch));
      engine.effects.setReverb(store.get().preset.reverb);
      schedulePersist();
    },
    setDelay(patch) {
      store.update((d) => Object.assign(d.preset.delay, patch));
      engine.effects.setDelay(store.get().preset.delay);
      schedulePersist();
    },
    setChorus(patch) {
      store.update((d) => Object.assign(d.preset.chorus, patch));
      engine.effects.setChorus(store.get().preset.chorus);
      schedulePersist();
    },
    setCreative(patch) {
      store.update((d) => Object.assign(d.preset.creative, patch));
      engine.effects.setCreative(store.get().preset.creative);
      schedulePersist();
    },
    beginLearn(target) {
      store.patchUi({ learnTarget: target, status: `LEARN: ${describeTarget(target)}` });
      bridge.haptic("medium");
    },
    removeMappingsForTarget(target) {
      store.update((d) => {
        d.preset.midi.mappings = d.preset.midi.mappings.filter((m) => m.target !== target);
        if (d.ui.learnTarget === target) d.ui.learnTarget = null;
        d.ui.status = `MAPEAMENTO REMOVIDO: ${describeTarget(target)}`;
      });
      schedulePersist();
      bridge.haptic("light");
    },
    async startNoteDetection() {
      const granted = await bridge.requestMicPermission();
      if (!granted) {
        store.patchUi({
          noteDetect: {
            running: false,
            error: "Permissão de microfone negada",
            noteName: "",
            octave: null,
            cents: 0,
            level: 0,
          },
        });
        return;
      }
      await noteDetector.start();
    },
    stopNoteDetection() {
      noteDetector.stop();
    },
    setTab(tab) {
      store.patchUi({ tab });
    },
    savePreset,
    overwritePreset,
    savePresetAs,
    editActiveTimbre() {
      // mantém a parte selecionada e abre diretamente o browser de timbres
      store.patchUi({ tab: "SOUND", status: `EDITANDO ${store.get().ui.activePart}` });
    },
    editPartTimbre(part) {
      const saved = store.get().wave3ByPart[part] ?? store.get().wave3;
      store.update((d) => {
        d.ui.activePart = part;
        d.wave3 = structuredClone(saved);
        d.wave3ByPart[part] = structuredClone(saved);
        d.preset.wave3ByPart = { ...(d.preset.wave3ByPart ?? {}), [part]: structuredClone(saved) };
      });
      wave3For(part).applyState(saved);
      store.patchUi({ tab: "WAVE3", status: `WAVE-3 · ${part}` });
      void bridge.mirrorSave(`martt.wave3.${part}.v1`, JSON.stringify(saved));
    },
    resetPartTimbre(part) {
      const reset = structuredClone(DEFAULT_WAVE3_STATE);
      store.update((d) => {
        d.wave3ByPart[part] = structuredClone(reset);
        if (d.ui.activePart === part) d.wave3 = structuredClone(reset);
        d.preset.wave3ByPart = { ...(d.preset.wave3ByPart ?? {}), [part]: structuredClone(reset) };
      });
      wave3For(part).applyState(reset);
      void bridge.mirrorSave(`martt.wave3.${part}.v1`, JSON.stringify(reset));
      schedulePersist();
      toast(`CONFIGURAÇÃO ${part} RESTAURADA`);
    },
    assignInstrument(part, itemId) {
      store.patchUi({ activePart: part });
      void assignInstrumentToPart(part, itemId);
    },
    sustainOn() {
      return sustainOn;
    },
    haptic(kind) {
      bridge.haptic(kind);
    },
  },
  getPartPeak: (part) => engine.partPeak(part),
  getMasterPeak: () => {
    const m = engine.masterMeter();
    return [m.peak[0], m.peak[1]];
  },
  getGainReduction: () => engine.gainReductionDb(),
  getInstrumentName: (part) => {
    const p = store.get().preset.parts.find((x) => x.id === part);
    if (!p?.instrumentId) return "sem som";
    return library.get(p.instrumentId)?.name ?? "—";
  },
  getSoundOptions: () =>
    library.list().map((item) => ({
      id: item.id,
      name: item.name,
      category: item.category,
      source: item.source,
    })),
  getPerformance: () => {
    const state = store.get();
    const active = state.preset.parts.find((x) => x.id === state.ui.activePart);
    return {
      keyboardBase: state.ui.keyboardBase,
      octave: active?.octave ?? 0,
      transpose: active?.transpose ?? 0,
    };
  },
};

const stagePadsPanelDeps: StagePadsPanelDeps = {
  station,
  pads: stagePads,
  exitToKeys: () => store.patchUi({ tab: "KEYS" }),
  openDesign: () => window.dispatchEvent(new CustomEvent("martt:module-design", { detail: "STATION" })),
};
const loopfyliPanel = buildLoopfyliPanel({
  getState: () => store.get().liveLoops,
  update: (mutate) => {
    const wasRecording = store.get().liveLoops.recording;
    updateLiveLoops(mutate);
    const nowRecording = store.get().liveLoops.recording;
    if (!wasRecording && nowRecording) {
      loopRecordOrigin = performance.now();
      loopRecordLastBeat = 0;
      loopRecordLastPerf = performance.now();
      loopRecordedActive.clear();
      store.update((draft) => {
        draft.liveLoops.recordedEvents = [];
        const pattern = draft.liveLoops.patterns.find((candidate) => candidate.id === draft.liveLoops.recordingPatternId)
          ?? draft.liveLoops.patterns[0];
        draft.liveLoops.recordingPatternId = pattern?.id ?? null;
        draft.liveLoops.recordingTrackId = pattern?.tracks.find((track) => track.mode === "note")?.id ?? pattern?.tracks[0]?.id ?? null;
      });
    }
    if (wasRecording && !nowRecording) closeLoopRecordedNotes();
    schedulePersist();
  },
  transport: (action) => {
    if (action === "stop") closeLoopRecordedNotes();
    store.update((draft) => { draft.liveLoops.playing = action === "start"; if (action === "stop") draft.liveLoops.queuedSceneId = null; });
    if (action === "stop") {
      stopLoopAudio();
      loopClock.reset();
    }
    station.transport(action);
    schedulePersist();
  },
  setBpm: (bpm) => { station.setBpm(bpm); store.update((draft) => { draft.liveLoops.bpm = station.state.clock.bpm; }); schedulePersist(); },
  tapTempo: () => { station.tapTempo(); store.update((draft) => { draft.liveLoops.bpm = station.state.clock.bpm; }); schedulePersist(); },
  toggleMetronome: () => { station.toggleMetronome(); store.update((draft) => { draft.liveLoops.metronome = station.state.clock.metronome; }); schedulePersist(); },
  queueScene: (id) => updateLiveLoops((state) => {
    // Com o transporte parado, a seleção deve ser imediata para que o editor
    // mostre a cena escolhida. Durante playback, a troca continua quantizada
    // pelo SharedLoopClock no próximo compasso.
    if (state.playing) state.queuedSceneId = id;
    else {
      state.activeSceneId = id;
      state.queuedSceneId = null;
    }
  }),
  undo: undoLiveLoops,
  redo: redoLiveLoops,
  setTab: (tab) => store.patchUi({ tab }),
});
const wave3PanelDeps: Wave3PanelDeps = {
  wave: { applyState: (next: Wave3State) => wave3For().applyState(next) } as Wave3Engine,
  getState: () => store.get().wave3,
  getActivePart: () => store.get().ui.activePart,
  update: (mutate) => {
    store.update((draft) => {
      mutate(draft.wave3);
      draft.wave3ByPart[draft.ui.activePart] = structuredClone(draft.wave3);
      draft.preset.wave3ByPart = {
        ...(draft.preset.wave3ByPart ?? {}),
        [draft.ui.activePart]: structuredClone(draft.wave3),
      };
    });
    wave3For().applyState(store.get().wave3);
    void bridge.mirrorSave(`martt.wave3.${store.get().ui.activePart}.v1`, JSON.stringify(store.get().wave3));
  },
  setTab: (tab) => store.patchUi({ tab }),
  toast,
  openDesign: () => window.dispatchEvent(new CustomEvent("martt:module-design", { detail: "WAVE3" })),
};
const libDeps: LibPanelDeps = {
  actions: {
    assignInstrument: (id) => void assignInstrument(id),
    setActivePart: (part) => store.patchUi({ activePart: part }),
    toggleFavoriteItem(id) {
      library.toggleFavorite(id);
      store.notifyNow();
    },
    async deleteItem(id) {
      const item = library.get(id);
      if (!item) return;
      if (!confirm(`Excluir "${item.name}" da biblioteca?`)) return;
      await library.deleteItem(id);
      for (const part of store.get().preset.parts) {
        if (part.instrumentId === id) {
          engine.setPartInstrument(part.id, null);
          store.update((d) => {
            const t = d.preset.parts.find((x) => x.id === part.id);
            if (t) t.instrumentId = null;
          });
        }
      }
      store.notifyNow();
      toast("SOM EXCLUÍDO");
    },
    importSf2: () => void importSf2(),
    setSf2Search: (q) => store.patchUi({ sf2Search: q }),
    setSf2Tab: (tab) => store.patchUi({ sf2Tab: tab }),
    loadPreset,
    savePreset,
    overwritePreset,
    savePresetAs,
    duplicatePreset,
    deletePreset,
    toggleFavoritePreset,
    importPreset: () => void importPresetFile(),
    exportPreset: () => void exportPresetFile(),
    setZone,
    setSplit(midi) {
      const value = clamp(midi, 21, 108);
      store.update((d) => void (d.preset.splitPoint = value));
      keyboard.setSplitPoint(value);
      schedulePersist();
    },
    quickLayer,
    quickSplit,
    setMidiChannel(channel) {
      store.update((d) => void (d.preset.midi.channel = channel));
      schedulePersist();
    },
    toggleProgramChange() {
      store.update((d) => void (d.preset.midi.programChange = !d.preset.midi.programChange));
      schedulePersist();
    },
    removeMapping(id) {
      store.update((d) => {
        d.preset.midi.mappings = d.preset.midi.mappings.filter((m) => m.id !== id);
      });
      schedulePersist();
    },
    cancelLearn() {
      store.patchUi({ learnTarget: null, status: "LEARN CANCELADO" });
    },
    clearMidiLog() {
      midiLog.length = 0;
      store.notifyNow();
    },
    setTab: (tab) => store.patchUi({ tab }),
  },
  library,
  getMidiLog: () => midiLog,
  getMidiDevices: () => midiDevices,
  getMidiStatus: () => midiStatus,
  getInstrumentName: panelDeps.getInstrumentName,
};

/** ------------------------------------------------------------ shell da UI */

const TAB_LABELS: { id: TabId; label: string }[] = [
  { id: "WAVE3", label: "WAVE-3" },
  { id: "LOOPFYLI", label: "LOOPFYLI" },
  { id: "MIXER", label: "MIXER" },
  { id: "SOUND", label: "SOUND" },
  { id: "PRESET", label: "PRESET" },
  { id: "MIDI", label: "MIDI" },
  { id: "ZONES", label: "ZONES" },
];

const root = document.getElementById("martt-root") ?? document.body;

const SCENE_THEME_LABELS: Record<SceneTheme, string> = {
  green: "VERDE",
  black: "PRETO",
  blue: "AZUL",
  red: "VERMELHO",
  white: "BRANCO",
  purple: "VIOLETA",
  amber: "ÂMBAR",
  cyan: "CIANO",
};
type LayoutPreset = "LIVE" | "FX" | "STUDIO";
const LAYOUT_PRESETS: Record<LayoutPreset, TabId[]> = {
  LIVE: ["KEYS", "WAVE3", "LOOPFYLI", "PADS", "MIXER", "FX", "SOUND", "PRESET", "MIDI", "ZONES"],
  FX: ["WAVE3", "LOOPFYLI", "PADS", "FX", "SOUND", "PRESET", "MIXER", "KEYS", "MIDI", "ZONES"],
  STUDIO: ["WAVE3", "LOOPFYLI", "PADS", "SOUND", "FX", "KEYS", "MIXER", "PRESET", "MIDI", "ZONES"],
};
let layoutPreset: LayoutPreset = "LIVE";
try {
  const storedLayout = localStorage.getItem("martt.layout-preset") as LayoutPreset | null;
  if (storedLayout && storedLayout in LAYOUT_PRESETS) layoutPreset = storedLayout;
} catch { /* storage opcional */ }
function applySceneTheme(): void {
  root.dataset.theme = sceneTheme;
  root.style.setProperty("--key-white", keyColors.white);
  root.style.setProperty("--key-black", keyColors.black);
  root.style.setProperty("--key-active", keyColors.active);
  try {
    localStorage.setItem("martt.scene-theme", sceneTheme);
  } catch {
    /* storage opcional */
  }
}
type ModuleDesign = "WAVE3" | "STATION";
const MODULE_DESIGN_DEFAULTS: Record<ModuleDesign, string> = { WAVE3: "#0b2a50", STATION: "#0e3b22" };
function moduleDesignKey(scope: ModuleDesign): string { return scope === "WAVE3" ? "martt.wave3.design" : "martt.station.design"; }
function readModuleDesign(scope: ModuleDesign): string {
  try { return localStorage.getItem(moduleDesignKey(scope)) ?? MODULE_DESIGN_DEFAULTS[scope]; } catch { return MODULE_DESIGN_DEFAULTS[scope]; }
}
function applyModuleDesign(scope: ModuleDesign, color: string): void {
  const safe = /^#[0-9a-f]{6}$/i.test(color) ? color : MODULE_DESIGN_DEFAULTS[scope];
  root.style.setProperty(scope === "WAVE3" ? "--wave3-module" : "--station-module", safe);
  try { localStorage.setItem(moduleDesignKey(scope), safe); } catch { /* storage opcional */ }
}
function applyKeyColors(): void {
  root.style.setProperty("--key-white", keyColors.white);
  root.style.setProperty("--key-black", keyColors.black);
  root.style.setProperty("--key-active", keyColors.active);
  try { localStorage.setItem("martt.key-colors", JSON.stringify(keyColors)); } catch { /* storage opcional */ }
}
function cycleSceneTheme(): void {
  const index = SCENE_THEMES.indexOf(sceneTheme);
  sceneTheme = SCENE_THEMES[(index + 1) % SCENE_THEMES.length];
  applySceneTheme();
  if (sceneThemeButton) {
    sceneThemeButton.textContent = `CENÁRIO · ${SCENE_THEME_LABELS[sceneTheme]}`;
    sceneThemeButton.title = `Mudar cenário: ${SCENE_THEME_LABELS[sceneTheme]}`;
  }
  document.querySelectorAll<HTMLElement>(".theme-swatch").forEach((el) => el.classList.toggle("active", el.dataset.theme === sceneTheme));
}

function applyLayoutPreset(preset: LayoutPreset): void {
  layoutPreset = preset;
  for (const [index, id] of LAYOUT_PRESETS[preset].entries()) {
    const panel = workspace?.querySelector<HTMLElement>(`[data-panel="${id}"]`);
    if (panel) panel.style.order = String(index);
    const tab = tabButtons?.get(id);
    if (tab) tab.style.order = String(index);
  }
  try { localStorage.setItem("martt.layout-preset", preset); } catch { /* storage opcional */ }
}

function syncViewportLayout(): void {
  const viewport = window.visualViewport;
  const width = Math.round(viewport?.width ?? window.innerWidth);
  const height = Math.round(viewport?.height ?? window.innerHeight);
  const shortSide = Math.min(width, height);
  const device = shortSide <= 600 ? "phone" : shortSide <= 1024 ? "tablet" : "desktop";
  root.dataset.device = device;
  root.dataset.orientation = width >= height ? "landscape" : "portrait";
  root.style.setProperty("--viewport-width", `${width}px`);
  root.style.setProperty("--viewport-height", `${height}px`);
  root.style.setProperty("--viewport-density", String(window.devicePixelRatio || 1));
}
syncViewportLayout();
window.addEventListener("resize", syncViewportLayout, { passive: true });
window.visualViewport?.addEventListener("resize", syncViewportLayout, { passive: true });

const app = h("div", "app");
const topbar = h("header", "topbar");
const brand = h("div", "brand");
brand.appendChild(h("span", "brand-main", "MARTT STAGE KEYS"));
brand.appendChild(h("span", "brand-sub", "MUSIC WORKSTATION"));
const statusRow = h("div", "status-row");
const languageSelect = h("select", "language-select") as HTMLSelectElement;
languageSelect.title = "Selecionar idioma / Select language";
for (const [value, label] of Object.entries(LANGUAGE_LABELS) as [Language, string][]) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  languageSelect.appendChild(option);
}
languageSelect.value = getLanguage();
languageSelect.addEventListener("change", () => {
  const language = languageSelect.value as Language;
  setLanguage(language);
  translateDom(app, language);
  store.notifyNow();
});
const chipAudio = h("span", "chip", "AUDIO");
const chipMidi = h("span", "chip", "MIDI");
const chipLat = h("span", "chip", "— ms");
sceneThemeButton = h("button", "scene-theme-button", `CENÁRIO · ${SCENE_THEME_LABELS[sceneTheme]}`) as HTMLButtonElement;
sceneThemeButton.type = "button";
sceneThemeButton.title = "Mudar cor e cenário do app";
sceneThemeButton.addEventListener("click", cycleSceneTheme);
const designButton = h("button", "scene-theme-button design-button", "DESIGN") as HTMLButtonElement;
designButton.type = "button";
designButton.title = "Abrir gerenciamento de fundo e organização dos módulos";
stationShortcutButton = h("button", "station-quick", "STATION") as HTMLButtonElement;
stationShortcutButton.type = "button";
stationShortcutButton.title = "Abrir Station Pads · atalho P";
stationShortcutButton.setAttribute("aria-label", "Abrir Station Pads");
stationShortcutButton.appendChild(createStationLogo());
stationShortcutButton.appendChild(h("span", "station-quick-label", "STATION"));
stationShortcutButton.addEventListener("click", () => store.patchUi({ tab: "PADS" }));
const wave3ShortcutButton = h("button", "wave3-quick", "WAVE-3") as HTMLButtonElement;
wave3ShortcutButton.type = "button";
wave3ShortcutButton.title = "Abrir o sintetizador Wave-3";
wave3ShortcutButton.addEventListener("click", () => store.patchUi({ tab: "WAVE3" }));
const resetButton = h("button", "reset-btn", "RESET") as HTMLButtonElement;
resetButton.type = "button";
resetButton.title = "Restaurar o preset, mixer, efeitos, MIDI e oitava padrão";
resetButton.addEventListener("click", resetToDefaults);
statusRow.appendChild(resetButton);
statusRow.appendChild(languageSelect);
statusRow.appendChild(sceneThemeButton);
statusRow.appendChild(designButton);
statusRow.appendChild(stationShortcutButton);
statusRow.appendChild(wave3ShortcutButton);
statusRow.appendChild(chipAudio);
statusRow.appendChild(chipMidi);
statusRow.appendChild(chipLat);
topbar.appendChild(brand);
topbar.appendChild(statusRow);
applySceneTheme();
applyModuleDesign("WAVE3", readModuleDesign("WAVE3"));
applyModuleDesign("STATION", readModuleDesign("STATION"));

const tabbar = h("nav", "tabbar");
const tabButtons = new Map<TabId, HTMLButtonElement>();
for (const t of TAB_LABELS) {
  const b = h("button", "tab", t.label);
  b.type = "button";
  b.addEventListener("click", () => store.patchUi({ tab: t.id }));
  tabbar.appendChild(b);
  tabButtons.set(t.id, b);
}

const workspace = h("main", "workspace");

const panels: Record<TabId, Panel> = {
  KEYS: buildKeysPanel(panelDeps),
  PADS: buildStagePadsPanel(stagePadsPanelDeps),
  WAVE3: buildWave3Panel(wave3PanelDeps),
  LOOPFYLI: loopfyliPanel,
  MIXER: buildMixerPanel(panelDeps),
  FX: buildFxPanel(panelDeps),
  SOUND: buildSoundPanel(libDeps),
  PRESET: buildPresetPanel(libDeps),
  MIDI: buildMidiPanel(libDeps),
  ZONES: buildZonesPanel(libDeps),
};

for (const [id, panel] of Object.entries(panels)) {
  panel.el.dataset.panel = id;
  if (id !== "PADS") workspace.appendChild(panel.el);
}
const stationScreen = h("section", "station-screen");
const stationScreenHeader = h("header", "station-screen-header");
const stationScreenBrand = h("div", "station-screen-brand");
stationScreenBrand.appendChild(createStationLogo());
stationScreenBrand.appendChild(h("div", "station-screen-title", "STATION PADS"));
stationScreenBrand.appendChild(h("div", "station-screen-subtitle", "AMBIENT · DRUMS · PERFORMANCE"));
const stationBackButton = h("button", "station-screen-back", "← MARTT STAGE KEYS") as HTMLButtonElement;
stationBackButton.type = "button";
stationBackButton.title = "Voltar ao ambiente principal do teclado";
stationBackButton.addEventListener("click", () => store.patchUi({ tab: "KEYS" }));
stationScreenHeader.append(stationScreenBrand, stationBackButton);
stationScreen.append(stationScreenHeader, panels.PADS.el);
applyLayoutPreset(layoutPreset);

const designOverlay = h("div", "design-overlay");
const designModal = h("section", "design-modal");
let designScope: ModuleDesign | null = null;
const designHead = h("div", "design-head");
designHead.appendChild(h("div", "design-title", "DESIGN DO APP"));
const designClose = h("button", "design-close", "×") as HTMLButtonElement;
designClose.type = "button";
designClose.setAttribute("aria-label", "Fechar design do app");
designHead.appendChild(designClose);
designModal.appendChild(designHead);
designModal.appendChild(h("div", "design-copy", "Personalize o cenário e escolha a organização mais rápida para seu fluxo de palco."));
designModal.appendChild(h("div", "design-label", "COR GERAL / FUNDO"));
const themeGrid = h("div", "theme-grid");
for (const theme of SCENE_THEMES) {
  const swatch = h("button", `theme-swatch theme-${theme}`, SCENE_THEME_LABELS[theme]) as HTMLButtonElement;
  swatch.type = "button";
  swatch.dataset.theme = theme;
  swatch.addEventListener("click", () => {
    sceneTheme = theme;
    applySceneTheme();
    sceneThemeButton!.textContent = `CENÁRIO · ${SCENE_THEME_LABELS[theme]}`;
    themeGrid.querySelectorAll(".theme-swatch").forEach((el) => el.classList.toggle("active", (el as HTMLElement).dataset.theme === theme));
  });
  themeGrid.appendChild(swatch);
}
themeGrid.querySelectorAll<HTMLElement>(".theme-swatch").forEach((el) => el.classList.toggle("active", el.dataset.theme === sceneTheme));
designModal.appendChild(themeGrid);
designModal.appendChild(h("div", "design-label", "CORES DO TECLADO"));
const keyColorGrid = h("div", "key-color-grid");
const keyColorFields: { key: keyof typeof DEFAULT_KEY_COLORS; label: string; hint: string }[] = [
  { key: "white", label: "Teclas brancas", hint: "base" },
  { key: "black", label: "Teclas pretas", hint: "base" },
  { key: "active", label: "Nota tocando", hint: "MIDI / toque" },
];
for (const field of keyColorFields) {
  const row = h("label", "key-color-field");
  row.appendChild(h("span", "key-color-copy", field.label));
  const input = h("input", "key-color-input") as HTMLInputElement;
  input.type = "color";
  input.value = keyColors[field.key];
  input.title = `${field.label} · ${field.hint}`;
  input.addEventListener("input", () => {
    keyColors = { ...keyColors, [field.key]: input.value };
    applyKeyColors();
  });
  row.appendChild(input);
  keyColorGrid.appendChild(row);
}
const keyColorReset = h("button", "btn context-secondary", "RESTAURAR CORES DO TECLADO") as HTMLButtonElement;
keyColorReset.type = "button";
keyColorReset.addEventListener("click", () => {
  keyColors = { ...DEFAULT_KEY_COLORS };
  keyColorGrid.querySelectorAll<HTMLInputElement>("input[type=color]").forEach((input, index) => {
    input.value = keyColors[keyColorFields[index].key];
  });
  applyKeyColors();
});
designModal.appendChild(keyColorGrid);
designModal.appendChild(keyColorReset);
designModal.appendChild(h("div", "design-label", "ORGANIZAÇÃO DOS MÓDULOS"));
const layoutGrid = h("div", "layout-grid");
const layoutNames: Record<LayoutPreset, string> = { LIVE: "PALCO · LIVE", FX: "FOCO · FX / TIMBRES", STUDIO: "STUDIO · CRIAÇÃO" };
for (const preset of Object.keys(LAYOUT_PRESETS) as LayoutPreset[]) {
  const option = h("button", "layout-option", layoutNames[preset]) as HTMLButtonElement;
  option.type = "button";
  option.title = `Organizar painéis no modo ${layoutNames[preset]}`;
  option.addEventListener("click", () => {
    applyLayoutPreset(preset);
    layoutGrid.querySelectorAll(".layout-option").forEach((el) => el.classList.toggle("active", el.textContent === layoutNames[preset]));
  });
  layoutGrid.appendChild(option);
}
layoutGrid.querySelectorAll<HTMLElement>(".layout-option").forEach((el) => el.classList.toggle("active", el.textContent === layoutNames[layoutPreset]));
designModal.appendChild(layoutGrid);
const moduleDesignLabel = h("div", "design-label", "DESIGN INDEPENDENTE DO MÓDULO");
const moduleDesignCopy = h("div", "design-copy", "Selecione Wave-3 ou Station Pads para mudar apenas o cenário desse ambiente.");
const moduleDesignRow = h("div", "module-design-row");
const moduleDesignHex = h("input", "module-design-hex") as HTMLInputElement;
moduleDesignHex.type = "text";
moduleDesignHex.inputMode = "text";
moduleDesignHex.placeholder = "#0b2a50";
moduleDesignHex.maxLength = 7;
const moduleDesignColor = h("input", "module-design-color") as HTMLInputElement;
moduleDesignColor.type = "color";
moduleDesignRow.append(moduleDesignHex, moduleDesignColor);
const moduleDesignPalette = h("div", "module-design-palette");
for (const color of ["#0b2a50", "#0e3b22", "#241046", "#3b1515", "#06383c", "#3b2608"]) {
  const swatch = h("button", "module-design-swatch", "") as HTMLButtonElement;
  swatch.type = "button"; swatch.style.background = color; swatch.title = color;
  swatch.addEventListener("click", () => { if (!designScope) return; moduleDesignHex.value = color; moduleDesignColor.value = color; applyModuleDesign(designScope, color); });
  moduleDesignPalette.appendChild(swatch);
}
const moduleDesignReset = h("button", "btn context-secondary", "RESTAURAR DESIGN DO MÓDULO") as HTMLButtonElement;
moduleDesignReset.type = "button";
moduleDesignReset.addEventListener("click", () => { if (!designScope) return; const color = MODULE_DESIGN_DEFAULTS[designScope]; moduleDesignHex.value = color; moduleDesignColor.value = color; applyModuleDesign(designScope, color); });
moduleDesignHex.addEventListener("change", () => { if (!designScope) return; const color = moduleDesignHex.value.trim().toUpperCase(); if (/^#[0-9A-F]{6}$/.test(color)) { moduleDesignColor.value = color; applyModuleDesign(designScope, color); } });
moduleDesignColor.addEventListener("input", () => { if (!designScope) return; moduleDesignHex.value = moduleDesignColor.value.toUpperCase(); applyModuleDesign(designScope, moduleDesignColor.value); });
designModal.append(moduleDesignLabel, moduleDesignCopy, moduleDesignRow, moduleDesignPalette, moduleDesignReset);
designModal.appendChild(h("div", "design-hint", "As escolhas ficam salvas neste dispositivo. O áudio, MIDI, presets e timbres não são alterados."));
designOverlay.appendChild(designModal);
root.appendChild(designOverlay);
const setDesignOpen = (open: boolean): void => { designOverlay.classList.toggle("open", open); };
designButton.addEventListener("click", () => setDesignOpen(true));
window.addEventListener("martt:module-design", (event) => {
  const scope = (event as CustomEvent<ModuleDesign>).detail;
  if (scope !== "WAVE3" && scope !== "STATION") return;
  designScope = scope;
  const color = readModuleDesign(scope);
  applyModuleDesign(scope, color);
  moduleDesignCopy.textContent = scope === "WAVE3" ? "Wave-3 · cor do sintetizador, sem alterar Station Pads." : "Station Pads · cor da estação, sem alterar Wave-3.";
  moduleDesignHex.value = color;
  moduleDesignColor.value = color;
  setDesignOpen(true);
});
designClose.addEventListener("click", () => setDesignOpen(false));
designOverlay.addEventListener("click", (event) => { if (event.target === designOverlay) setDesignOpen(false); });
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    setDesignOpen(false);
    if (store.get().ui.tab === "PADS") store.patchUi({ tab: "KEYS" });
    return;
  }
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
  if (event.key.toLowerCase() === "p") { event.preventDefault(); store.patchUi({ tab: "PADS" }); }
  if (event.key.toLowerCase() === "k") { event.preventDefault(); store.patchUi({ tab: "KEYS" }); }
});

const keyboardFooter = h("footer", "keyboard-footer");
const kbdToolbar = h("div", "kbd-toolbar");
const octDown = h("button", "btn step", "OCT −");
const octUp = h("button", "btn step", "OCT +");
const kbdRange = h("div", "kbd-range", "C3 – C5");
const sustainLed = h("button", "btn led", "SUSTAIN");
const splitLed = h("div", "kbd-split", "SPLIT C4");
saveShortcutButton = h("button", "btn save-shortcut primary", "SALVAR") as HTMLButtonElement;
saveShortcutButton.type = "button";
saveShortcutButton.title = "Salvar o timbre, efeitos e configurações atuais";
saveShortcutButton.addEventListener("click", savePreset);
restoreShortcutButton = h("button", "btn restore-shortcut", "↺ TIMBRE SALVO") as HTMLButtonElement;
restoreShortcutButton.type = "button";
restoreShortcutButton.title = "Voltar ao último timbre salvo";
restoreShortcutButton.disabled = true;
restoreShortcutButton.addEventListener("click", restoreSavedPreset);
octDown.type = "button";
octUp.type = "button";
sustainLed.type = "button";
octDown.addEventListener("click", () => panelDeps.actions.shiftKeyboardOctave(-1));
octUp.addEventListener("click", () => panelDeps.actions.shiftKeyboardOctave(1));
sustainLed.addEventListener("click", () => setSustain(!sustainOn));
kbdToolbar.appendChild(octDown);
kbdToolbar.appendChild(kbdRange);
kbdToolbar.appendChild(octUp);
kbdToolbar.appendChild(sustainLed);
kbdToolbar.appendChild(splitLed);
kbdToolbar.appendChild(saveShortcutButton);
kbdToolbar.appendChild(restoreShortcutButton);
keyboardFooter.appendChild(kbdToolbar);

// Navegação rápida por regiões de oitava: a faixa pode ser rolada horizontalmente.
const octaveRail = h("div", "octave-rail");
octaveRail.appendChild(h("span", "octave-label", "OITAVAS"));
const octaveButtons = new Map<number, HTMLButtonElement>();
for (let octave = 1; octave <= 8; octave++) {
  const b = h("button", "octave-button", `C${octave}`);
  b.type = "button";
  b.title = `Ir para a oitava ${octave}`;
  b.addEventListener("click", () => setKeyboardOctaveNumber(octave));
  octaveRail.appendChild(b);
  octaveButtons.set(octave, b);
}
octaveRail.appendChild(h("span", "octave-hint", "deslize para ver mais oitavas"));
keyboardFooter.appendChild(octaveRail);

const keyboardStage = h("div", "keyboard-stage");
const controllerDock = h("div", "controller-dock");
const pitchController = h("div", "performance-controller pitch-controller");
pitchBendReadout = h("div", "controller-readout", "0%");
pitchController.appendChild(pitchBendReadout);
pitchBendControl = h("input", "controller-slider") as HTMLInputElement;
pitchBendControl.type = "range";
pitchBendControl.min = "-1";
pitchBendControl.max = "1";
pitchBendControl.step = "0.001";
pitchBendControl.value = "0";
pitchBendControl.title = "Pitch Bend — retorna ao centro ao soltar";
pitchBendControl.addEventListener("input", () => {
  pitchBendValue = Number(pitchBendControl!.value);
  engine.applyPitchBend(pitchBendValue * 2);
  pitchBendReadout!.textContent = `${pitchBendValue >= 0 ? "+" : ""}${Math.round(pitchBendValue * 100)}%`;
});
const resetPitch = (): void => {
  pitchBendValue = 0;
  pitchBendControl!.value = "0";
  engine.applyPitchBend(0);
  pitchBendReadout!.textContent = "0%";
};
pitchBendControl.addEventListener("pointerup", resetPitch);
pitchBendControl.addEventListener("change", resetPitch);
pitchController.appendChild(pitchBendControl);
pitchController.appendChild(h("div", "controller-label", "Pitch Bend"));
const modulationController = h("div", "performance-controller modulation-controller");
const springButton = h("button", "mod-spring", "SPRING") as HTMLButtonElement;
modulationSpringButton = springButton;
springButton.type = "button";
springButton.title = "Ativar retorno automático do Modulation para 0%";
springButton.addEventListener("click", () => {
  modulationSpring = !modulationSpring;
  springButton.classList.toggle("on", modulationSpring);
  if (modulationSpring) {
    modValue = 0;
    modulationControl!.value = "0";
    engine.applyModulation(modValue);
    modulationReadout!.textContent = "0%";
  }
});
modulationReadout = h("div", "controller-readout", "0%");
modulationController.appendChild(modulationReadout);
modulationControl = h("input", "controller-slider") as HTMLInputElement;
modulationControl.type = "range";
modulationControl.min = "0";
modulationControl.max = "1";
modulationControl.step = "0.001";
modulationControl.value = "0";
modulationControl.title = "Modulation — use SPRING para voltar a 0% ao soltar";
modulationControl.addEventListener("input", () => {
  modValue = Number(modulationControl!.value);
  engine.applyModulation(modValue);
  modulationReadout!.textContent = `${Math.round(modValue * 100)}%`;
});
const releaseModulation = (): void => {
  if (!modulationSpring) return;
  modValue = 0;
  modulationControl!.value = "0";
  engine.applyModulation(modValue);
  modulationReadout!.textContent = "0%";
};
modulationControl.addEventListener("pointerup", releaseModulation);
modulationControl.addEventListener("change", releaseModulation);
modulationController.appendChild(modulationControl);
modulationController.appendChild(h("div", "controller-label", "Modulation"));
modulationController.appendChild(springButton);
controllerDock.appendChild(pitchController);
controllerDock.appendChild(modulationController);
keyboardStage.appendChild(controllerDock);

let keyboard: KeyboardHandle;

function setKeyboardOctaveNumber(octave: number): void {
  const value = clamp(Math.round(octave), 1, 8);
  store.patchUi({ keyboardBase: value * 12 });
  keyboard.setRange(value * 12, whiteKeys());
  updateKbdRange();
}

function whiteKeys(): number {
  const width = window.innerWidth;
  if (width < 480) return clamp(Math.round(width / 36), 8, 12);
  if (width < 900) return clamp(Math.round(width / 34), 10, 20);
  return clamp(Math.round(width / 32), 14, 30);
}

keyboard = createKeyboard({
  lowNote: store.get().ui.keyboardBase,
  whiteKeys: whiteKeys(),
  onNoteOn: (midi, velocity) => routeNoteOn(midi, velocity),
  onNoteOff: (midi) => routeNoteOff(midi),
  onHaptic: (kind) => bridge.haptic(kind),
  onSplitChange: (midi) => {
    store.update((d) => void (d.preset.splitPoint = midi));
    schedulePersist();
  },
});
keyboardStage.appendChild(keyboard.el);
keyboardFooter.appendChild(keyboardStage);

app.appendChild(topbar);
app.appendChild(tabbar);
app.appendChild(workspace);
app.appendChild(stationScreen);
app.appendChild(keyboardFooter);

const screenModeDock = h("div", "screen-mode-dock");
const keyboardToggleButton = h("button", "screen-mode-button keyboard-toggle-button", "⌄") as HTMLButtonElement;
keyboardToggleButton.type = "button";
keyboardToggleButton.title = "Ocultar teclado e ampliar presets/efeitos";
keyboardToggleButton.setAttribute("aria-label", keyboardToggleButton.title);
const keyboardPageButton = h("button", "screen-mode-button keyboard-page-button", "🎹") as HTMLButtonElement;
keyboardPageButton.type = "button";
keyboardPageButton.title = "Abrir tela do teclado, Pitch Bend e Modulation";
keyboardPageButton.setAttribute("aria-label", keyboardPageButton.title);
const presetsPageButton = h("button", "screen-mode-button presets-page-button", "↩") as HTMLButtonElement;
presetsPageButton.type = "button";
presetsPageButton.title = "Voltar para presets e efeitos";
presetsPageButton.setAttribute("aria-label", presetsPageButton.title);
screenModeDock.appendChild(keyboardToggleButton);
screenModeDock.appendChild(keyboardPageButton);
screenModeDock.appendChild(presetsPageButton);
app.appendChild(screenModeDock);
function setKeyboardVisible(visible: boolean): void {
  app.classList.toggle("keyboard-hidden", !visible);
  keyboardToggleButton.classList.toggle("on", !visible);
  keyboardToggleButton.textContent = visible ? "⌄" : "⌃";
  keyboardToggleButton.title = visible
    ? "Ocultar teclado e ampliar presets/efeitos"
    : "Mostrar teclado novamente";
  keyboardToggleButton.setAttribute("aria-label", keyboardToggleButton.title);
  if (!visible) {
    app.classList.remove("keyboard-page");
    keyboardPageButton.classList.remove("on");
  }
}
keyboardToggleButton.addEventListener("click", () => setKeyboardVisible(app.classList.contains("keyboard-hidden")));
keyboardPageButton.addEventListener("click", () => {
  setKeyboardVisible(true);
  const focused = app.classList.toggle("keyboard-page");
  keyboardPageButton.classList.toggle("on", focused);
  keyboardPageButton.textContent = focused ? "🎹" : "🎹";
});
presetsPageButton.addEventListener("click", () => {
  setKeyboardVisible(true);
  app.classList.remove("keyboard-page");
  keyboardPageButton.classList.remove("on");
});

translateDom(app, getLanguage());
root.appendChild(app);

const rotateOverlay = h("div", "rotate-overlay");
rotateOverlay.appendChild(h("div", "rotate-glyph", "↻"));
rotateOverlay.appendChild(h("div", "rotate-title", "GIRE O APARELHO DE LADO"));
rotateOverlay.appendChild(h("div", "rotate-copy", "O MARTT STAGE KEYS foi projetado para controle horizontal, mixer e teclado MIDI completo."));
root.appendChild(rotateOverlay);

// overlay de energia (o navegador exige um gesto para iniciar o áudio)
const power = h("div", "power-overlay");
const powerInner = h("div", "power-inner");
powerInner.appendChild(h("div", "power-brand", "MARTT STAGE KEYS"));
powerInner.appendChild(
  h("div", "power-sub", "PROFESSIONAL SOUND · MIDI & KEYBOARD WORKSTATION"),
);
const powerBtn = h("button", "btn power", "LIGAR ENGINE");
powerBtn.type = "button";
powerInner.appendChild(powerBtn);
powerInner.appendChild(
  h("div", "power-hint", "O áudio é iniciado após o primeiro toque (política dos navegadores)."),
);
const powerContact = h("div", "power-contact");
powerContact.appendChild(
  h("div", "power-contact-title", "Segue minha página e tire suas dúvidas sobre o app"),
);
const powerContactLinks = h("div", "power-contact-links");
function contactIcon(kind: "instagram" | "whatsapp"): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("contact-icon");
  if (kind === "instagram") {
    svg.innerHTML = `<rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5"/><circle cx="12" cy="12" r="4.1"/><circle cx="17.7" cy="6.5" r="1" class="icon-fill"/>`;
  } else {
    svg.innerHTML = `<path d="M20.5 3.5A11.9 11.9 0 0 0 12 0C5.4 0 .1 5.3.1 11.9c0 2.1.5 4.1 1.6 5.9L0 24l6.4-1.7a12 12 0 0 0 5.6 1.4h.1c6.6 0 11.9-5.3 11.9-11.9 0-3.2-1.2-6.1-3.5-8.3ZM12.1 21.7c-1.8 0-3.5-.5-5-1.4l-.4-.2-3.8 1 1-3.7-.2-.4a9.8 9.8 0 0 1-1.5-5.2c0-5.4 4.4-9.8 9.9-9.8 2.6 0 5.1 1 7 2.9a9.8 9.8 0 0 1 2.9 7c0 5.4-4.4 9.8-9.9 9.8Z"/><path d="M17.5 14.5c-.3-.2-1.8-.9-2.1-1s-.5-.2-.7.2-.8 1-.9 1.2-.3.3-.6.1c-.3-.2-1.2-.4-2.3-1.4-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.2-.7l.5-.6c.2-.2.2-.3.3-.5.1-.2 0-.4 0-.6s-.7-1.7-.9-2.3c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.1 1.1-1.1 2.7s1.1 3.1 1.3 3.3c.2.2 2.2 3.4 5.3 4.8.7.3 1.2.5 1.6.6.7.2 1.3.2 1.8.1.6-.1 1.8-.7 2-1.4.2-.7.2-1.3.1-1.4-.1-.1-.3-.2-.6-.4Z" class="icon-fill"/>`;
  }
  return svg;
}
function contactLink(className: string, label: string, icon: "instagram" | "whatsapp"): HTMLAnchorElement {
  const link = h("a", `power-contact-link ${className}`) as HTMLAnchorElement;
  link.appendChild(contactIcon(icon));
  link.appendChild(h("span", "contact-link-label", label));
  return link;
}
const powerInstagram = contactLink("instagram-link", "Instagram @matheusvitor_keys", "instagram");
powerInstagram.href = "https://www.instagram.com/matheusvitor_keys/";
powerInstagram.target = "_blank";
powerInstagram.rel = "noreferrer noopener";
powerInstagram.title = "Abrir Instagram de Matheus Vitor Keys";
const powerWhatsapp = contactLink("whatsapp-link", "WhatsApp (45) 9 9940-9441", "whatsapp");
powerWhatsapp.href = "https://wa.me/5545999409441";
powerWhatsapp.target = "_blank";
powerWhatsapp.rel = "noreferrer noopener";
powerWhatsapp.title = "Falar pelo WhatsApp";
powerContactLinks.appendChild(powerInstagram);
powerContactLinks.appendChild(powerWhatsapp);
powerContact.appendChild(powerContactLinks);
powerInner.appendChild(powerContact);
power.appendChild(powerInner);
root.appendChild(power);

let booted = false;
let bootInFlight: Promise<void> | null = null;
async function powerOn(): Promise<void> {
  if (booted || bootInFlight) return;
  powerBtn.textContent = "INICIANDO…";
  bootInFlight = (async () => {
    try {
      await bootEngine();
      booted = true;
      toast("PRONTO");
      power.remove();
    } catch (err) {
      powerBtn.disabled = false;
      powerBtn.textContent = "TENTAR NOVAMENTE";
      toast("FALHA AO INICIAR O ENGINE");
      console.error("[martt] falha no boot:", err);
    } finally {
      bootInFlight = null;
    }
  })();
  await bootInFlight;
}

async function bootEngine(): Promise<void> {
  const info = await engine.start();
  try {
    const wave3Parts: PartId[] = ["PIANO", "RHODES", "STRINGS", "PAD", "SYNTH", "LEAD", "BELL", "BASS"];
    const restored: Partial<Record<PartId, Wave3State>> = {};
    for (const part of wave3Parts) {
      const rawPart = localStorage.getItem(`martt.wave3.${part}.v1`);
      if (rawPart) restored[part] = JSON.parse(rawPart) as Wave3State;
    }
    const raw = localStorage.getItem("martt.wave3.v1");
    if (raw) {
      const saved = JSON.parse(raw) as Wave3State;
      restored.PIANO ??= saved;
    }
    if (Object.keys(restored).length) store.update((draft) => {
      for (const [part, saved] of Object.entries(restored) as [PartId, Wave3State][]) draft.wave3ByPart[part] = structuredClone(saved);
      const active = draft.ui.activePart;
      draft.wave3 = structuredClone(draft.wave3ByPart[active] ?? draft.wave3);
    });
    for (const part of PART_IDS) wave3For(part).applyState(store.get().wave3ByPart[part] ?? store.get().wave3);
  } catch {
    /* preset Wave-3 opcional; mantém Init Synth se o armazenamento estiver inválido */
  }
  chipAudio.classList.add("ok");
  chipAudio.textContent = info.worklet ? "AUDIO · WORKLET" : "AUDIO · ANALYSER";
  chipLat.textContent = `${info.latency} ms · ${info.sampleRate} Hz`;
  bridge.notify("engine-ready", { worklet: info.worklet, latency: info.latency });

  busy("CARREGANDO BIBLIOTECA…");
  await library.load();
  // o WebView pode ter perdido o armazenamento: recupera do espelho nativo
  if (bridge.isNative) {
    if (listUserPresets().length === 0) {
      const mirrored = await bridge.mirrorLoad("martt.presets.v1");
      if (mirrored) restorePresetsMirror(mirrored);
    }
    if (library.banks.length === 0) {
      const mirrored = await bridge.mirrorLoad("martt.library.v1");
      if (mirrored) library.restoreMirror(mirrored);
    }
  }
  // Banco SF2 oficial como asset externo: na Web vem do servidor público e,
  // no Android, a ponte lê o arquivo empacotado em blocos. O demo anterior
  // permanece como fallback para previews/builds sem o asset.
  const starterFile = GENERALUSER_SF2_FILE;
  if (!library.banks.some((bank) => bank.fileName === starterFile)) {
    busy("CARREGANDO GENERALUSER GS…");
    try {
      const bundled = await bridge.loadBundledSf2();
      let bytes: ArrayBuffer;
      if (bundled) {
        bytes = bundled;
      } else {
        const response = await fetch(`/soundfonts/${GENERALUSER_SF2_FILE}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = await response.arrayBuffer();
      }
      const starter = await library.importSf2(bytes, starterFile, "demo");
      void bridge.mirrorSave("martt.library.v1", library.mirror());
      toast(`GENERALUSER GS: ${starter.items.length} presets carregados`);
    } catch (err) {
      try {
        const starter = await library.importSf2(base64ToArrayBuffer(BUILTIN_SF2_BASE64), BUILTIN_SF2_FILE, "demo");
        void bridge.mirrorSave("martt.library.v1", library.mirror());
        toast(`GENERALUSER INDISPONÍVEL · fallback MARTT: ${starter.items.length} presets`);
      } catch {
        console.warn("[martt] banco SF2 inicial indisponível", err);
      }
    }
  }
  busy(null);

  // preset inicial: STAGE PIANO (ou o último usado)
  let initial: PresetData | null = null;
  try {
    const raw = localStorage.getItem("martt.current.v1");
    if (raw) initial = JSON.parse(raw) as PresetData;
  } catch {
    initial = null;
  }
  if (!initial && bridge.isNative) {
    const mirrored = await bridge.mirrorLoad("martt.current.v1");
    if (mirrored) {
      try {
        initial = JSON.parse(mirrored) as PresetData;
      } catch {
        initial = null;
      }
    }
  }
  if (!initial) initial = FACTORY_PRESETS[0];
  const wasFactory = Boolean(initial.factory);
  initial = normalizePreset(initial);
  if (wasFactory) initial.factory = true;
  store.replacePreset(initial);
  const initialTone = initial.parts.find((part) => part.instrumentId);
  if (initialTone) store.patchUi({ activePart: initialTone.id });
  syncWave3FromPreset(initial);
  await applyPresetToEngine(initial, true);

  // Não renderiza todos os timbres em paralelo no boot: isso monopoliza a
  // thread principal e causa travamentos/estalos. O preset ativo já foi
  // carregado acima; os demais são renderizados sob demanda com cache.

  keyboard.setSplitPoint(store.get().preset.splitPoint);
  keyboard.setRange(store.get().ui.keyboardBase, whiteKeys());

  // A biblioteca já está pronta: sincroniza camadas musicais e samples dos
  // Drum Pads sem bloquear o carregamento do preset principal.
  await station.applyAll();
  void midi.init(false);
  store.notifyNow();
}

powerBtn.addEventListener("click", () => void powerOn());
power.addEventListener("click", (ev) => {
  if (ev.target === power) void powerOn();
});

window.addEventListener("resize", () => {
  keyboard.setRange(store.get().ui.keyboardBase, whiteKeys());
  updateKbdRange();
});

function updateKbdRange(): void {
  const state = store.get();
  const notes = keyboard.activeNotes();
  const low = state.ui.keyboardBase;
  const count = whiteKeys();
  let midi = low;
  let whites = 0;
  while (whites < count && midi < 128) {
    if (![1, 3, 6, 8, 10].includes(midi % 12)) whites++;
    midi++;
  }
  kbdRange.textContent = `${midiToName(low)} – ${midiToName(midi - 1)}${notes.length ? ` · ${notes.map(midiToName).join(" ")}` : ""}`;
  splitLed.textContent = `SPLIT ${midiToName(state.preset.splitPoint)}`;
  sustainLed.classList.toggle("on", sustainOn);
  const activeOctave = Math.round(low / 12);
  for (const [octave, button] of octaveButtons) button.classList.toggle("on", octave === activeOctave);
}

/** ------------------------------------------------------------- refresh */

store.subscribe((state) => {
  for (const [id, b] of tabButtons) b.classList.toggle("on", state.ui.tab === id);
  stationShortcutButton?.classList.toggle("on", state.ui.tab === "PADS");
  wave3ShortcutButton.classList.toggle("on", state.ui.tab === "WAVE3");
  app.classList.toggle("station-mode", state.ui.tab === "PADS");
  stationScreen.classList.toggle("open", state.ui.tab === "PADS");
  const liveLayout = state.ui.tab === "KEYS" || state.ui.tab === "MIXER" || state.ui.tab === "FX";
  workspace.classList.toggle("live-layout", liveLayout);
  for (const [id, panel] of Object.entries(panels)) {
    const visible = liveLayout
      ? id === "KEYS" || id === "MIXER" || id === "FX"
      : state.ui.tab === (id as TabId);
    panel.el.classList.toggle("visible", visible);
    if (visible) panel.refresh(state);
  }
  updateKbdRange();
  const sig = `${state.preset.id}|${state.preset.name}|${state.preset.parts.map((p) => `${p.instrumentId}${p.zone}${p.octave}${p.transpose}`).join(",")}`;
  if (sig !== lastPresetSignature) {
    lastPresetSignature = sig;
  }
  chipMidi.classList.toggle("ok", midiStatus.available);
  chipMidi.classList.toggle("bad", !midiStatus.available);
  chipMidi.textContent = midiStatus.available ? "MIDI" : "MIDI OFF";
  if (!midiStatus.available && midiStatus.error) chipMidi.title = midiStatus.error;
});

// MIDI learn visual
store.subscribe((state) => {
  const target = state.ui.learnTarget;
  document.body.classList.toggle("learning", Boolean(target));
});

/** ---------------------------------------------------------------- loop */

let lastTick = 0;
function frame(): void {
  const now = performance.now();
  if (now - lastTick > 32) {
    lastTick = now;
    const state = store.get();
    const panel = panels[state.ui.tab];
    panel.tick?.();
    if (state.ui.tab === "KEYS") {
      updateKbdRange();
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ponte: comandos vindos do shell nativo
interface HostCommand {
  type?: string;
  name?: string;
  base64?: string;
  [key: string]: unknown;
}
(window as unknown as { __marttCommand?: (json: string) => void }).__marttCommand = (json: string) => {
  try {
    const cmd = JSON.parse(json) as HostCommand;
    if (cmd.type === "demoSf2" && cmd.base64) {
      void (async () => {
        busy("CARREGANDO SF2 DEMO…");
        try {
          const result = await library.importSf2(
            base64ToArrayBuffer(cmd.base64 as string),
            cmd.name ?? "MARTT-DEMO.sf2",
            "demo",
          );
          store.patchUi({ sf2Tab: "MYSF2" });
          toast(`SF2 DEMO: ${result.presets.length} PRESETS`);
        } catch (err) {
          toast(`ERRO: ${err instanceof Error ? err.message : "sf2"}`);
        }
        busy(null);
        store.notifyNow();
      })();
    }
  } catch {
    /* ignore */
  }
};

bridge.markReady();
store.notifyNow();

/**
 * Superfície de diagnóstico/autoteste: usada pelos testes automatizados
 * (chromium headless) e pelo shell nativo para checar o motor.
 */
const runSelfTest = createSelfTest({
  engine,
  store,
  library,
  info: () => ({
    worklet: engine.hasWorklet,
    workletError: meterWorkletError(),
    latency: engine.latencyMs(),
    sampleRate: engine.ctx.sampleRate,
    platform: bridge.platform,
  }),
  assign: (part, instrumentId) => assignInstrumentToPart(part, instrumentId),
  routeNoteOn: (midi, velocity) => routeNoteOn(midi, velocity),
  routeNoteOff: (midi) => routeNoteOff(midi),
  injectMidi: (bytes) => {
    const decoded = decodeMidiMessage(bytes, performance.now());
    if (decoded) handleMidiEvent(decoded, "selftest");
  },
  loadPreset: (id) => loadPreset(id),
  importSf2Base64: async (base64, name) => {
    const bytes = base64ToArrayBuffer(base64);
    const result = await library.importSf2(bytes, name, "demo");
    store.notifyNow();
    return { presets: result.presets.length, instruments: result.bank.instruments.length };
  },
  setZone,
  setSplit: (midi) => {
    store.update((d) => void (d.preset.splitPoint = midi));
    keyboard.setSplitPoint(midi);
  },
  setFader: (id, db) => panelDeps.actions.setFader(id, db),
  setEq: (patch) => panelDeps.actions.setEq(patch),
  setComp: (patch) => panelDeps.actions.setComp(patch),
  setReverb: (patch) => panelDeps.actions.setReverb(patch),
  setDelay: (patch) => panelDeps.actions.setDelay(patch),
  setChorus: (patch) => panelDeps.actions.setChorus(patch),
  setGlide: (patch) => panelDeps.actions.setGlide(patch),
  panic: () => engine.panic(),
  exportPresetText: () => exportPreset(currentPreset()),
  importPresetText: (text) => importPreset(text),
  listUserPresets: () => listUserPresets(),
});

(window as unknown as { __MARTT__?: Record<string, unknown> }).__MARTT__ = {
  version: "1.0.0",
  engine,
  wave3,
  store,
  library,
  bridge,
  selfTest: (): Promise<SelfTestReport> => runSelfTest(),
  injectMidi: (bytes: number[]) => {
    const decoded = decodeMidiMessage(bytes, performance.now());
    if (decoded) handleMidiEvent(decoded, "selftest");
  },
  androidDiagnostics: () =>
    collectAndroidDiagnostics({
      engine,
      library,
      midi,
      nativeWebView: bridge.isNative,
    }),
};
