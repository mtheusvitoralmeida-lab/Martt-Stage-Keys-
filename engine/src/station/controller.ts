/**
 * STATION CONTROLLER — orquestra o Station Pads dentro do Martt Stage Keys.
 *
 *  InstrumentLoader  → loadTimbre(): timbres Station (sintetizados), fábrica Martt e SF2
 *  TimbreLibrary     → catalog(): somente timbres realmente reproduzíveis
 *  MidiNoteMapper    → handleNote(): notas aprendidas, oitava MIDI e GM canal 10
 *  PresetManager     → StationSetManager (sets salvos)
 *  Drum samples      → validação + IndexedDB (drum:<id>) + pré-decodificação
 *
 * O estado persistente vive em store.pads; o estado de execução (carregando,
 * ausente, aprendendo) fica em `runtime` e é exibido pelo painel.
 */
import type { HostBridge } from "../bridge";
import type { MarttEngine } from "../audio/engine";
import { SampleError, type StagePadsEngine } from "../audio/stage-pads";
import { STATION_TIMBRES, STATION_CATEGORY_LABELS, renderStationTimbre, stationTimbreById } from "../factory/station-timbres";
import type { Library } from "../state/library";
import { idbDelete, idbGet, idbPut } from "../state/idb";
import type { Store } from "../state/store";
import type {
  DrumKitId,
  DrumPadSlot,
  DrumSoundId,
  DrumSource,
  InstrumentDef,
  MusicalFxState,
  MusicalLayer,
  MusicalMidiMode,
  MusicalPadsState,
  MusicalPlayMode,
  StagePadsState,
  StationTab,
  DrumFxState,
} from "../types";
import {
  DRUM_SOUND_LABELS,
  MAX_DRUM_PADS,
  MAX_LAYERS,
  MUSICAL_PALETTES,
  OCTAVE_MAX,
  OCTAVE_MIN,
  defaultDrums,
  defaultMusical,
  defaultStationState,
  drumPadForMidi,
  midiLabel,
  migrateStationState,
  musicalPadForMidi,
  noteName,
  roleSlot,
  uid,
} from "./logic";
import { StationSetManager } from "./sets";

export type TimbreGroup = "ATMOSFERICOS" | "SYNTHS" | "SUSTENTADOS" | "MARTT" | "SF2";

export const TIMBRE_GROUP_LABELS: Record<TimbreGroup, string> = {
  ...STATION_CATEGORY_LABELS,
  MARTT: "Sons de fábrica Martt",
  SF2: "Meus SF2",
};

export interface TimbreEntry {
  id: string;
  name: string;
  group: TimbreGroup;
  detail: string;
}

export interface PendingSample {
  sampleId: string;
  bytes: ArrayBuffer;
  buffer: AudioBuffer;
  fileName: string;
  duration: number;
  format: string;
}

export interface DrumPadDraft {
  id: string | null;
  name: string;
  color: string;
  volume: number;
  pitch: number;
  tone: number;
  reverb: number;
  effect: DrumPadSlot["effect"];
  effectAmount: number;
  role: DrumSoundId | null;
  source: DrumSource;
  pending: PendingSample | null;
}

export type NoteLearn = { kind: "musical"; index: number } | { kind: "drum"; id: string } | null;

export interface StationRuntime {
  layerLoading: boolean[];
  layerError: Array<string | null>;
  /** timbre ausente → nome do que falta (tocando com Warm Pad provisório) */
  layerMissing: Array<string | null>;
  previewLoading: string | null;
  missingSamples: Set<string>;
  learn: NoteLearn;
  running: boolean;
  step: number;
  storageWarning: string | null;
}

export interface StationControllerOptions {
  store: Store;
  core: MarttEngine;
  pads: StagePadsEngine;
  library: Library;
  bridge: HostBridge;
  toast: (message: string) => void;
  beginCcLearn: (target: string) => void;
}

const STATE_KEY = "martt.station.v2";
const LEGACY_KEY = "martt.stage-pads.v1";
const FALLBACK_TIMBRE = "station.warm-pad";

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export class StationController {
  readonly sets: StationSetManager;
  readonly runtime: StationRuntime = {
    layerLoading: Array.from({ length: MAX_LAYERS }, () => false),
    layerError: Array.from({ length: MAX_LAYERS }, () => null),
    layerMissing: Array.from({ length: MAX_LAYERS }, () => null),
    previewLoading: null,
    missingSamples: new Set(),
    learn: null,
    running: false,
    step: -1,
    storageWarning: null,
  };
  private readonly o: StationControllerOptions;
  private readonly stationCache = new Map<string, Promise<InstrumentDef>>();
  private persistTimer: number | null = null;
  private layerGeneration = Array.from({ length: MAX_LAYERS }, () => 0);
  /** invalida uma sincronização inteira quando outra troca de banco começa */
  private musicalSyncGeneration = 0;
  /** evita que uma carga assíncrona de Drum Bank antigo altere o banco atual */
  private drumSampleLoadGeneration = 0;
  /** blocos presos por toque (HOLD) → evita soltar bloco segurado por outro dedo/MIDI */
  private holdCount = new Map<number, number>();

  constructor(o: StationControllerOptions) {
    this.o = o;
    this.sets = new StationSetManager(safeStorage());
    o.pads.setRoleResolver((role) => roleSlot(this.state.drums.pads, role));
    o.pads.onTick((step) => {
      this.runtime.step = step;
    });
  }

  get state(): StagePadsState {
    return this.o.store.get().pads;
  }

  /* ============================================================ estado */

  /** Lê o estado salvo (v2 ou v1 legado) e o coloca no store. */
  loadPersisted(): void {
    const storage = safeStorage();
    let raw: unknown = null;
    try {
      raw = JSON.parse(storage?.getItem(STATE_KEY) ?? "null");
      if (!raw) raw = JSON.parse(storage?.getItem(LEGACY_KEY) ?? "null");
    } catch {
      raw = null;
    }
    const next = migrateStationState(raw);
    this.o.store.update((d) => {
      d.pads = next;
    });
  }

  private mutate(fn: (s: StagePadsState) => void, persist = true): void {
    this.o.store.update((d) => {
      fn(d.pads);
      // Mantém uma cópia independente do banco ativo. Assim trocar de banco
      // nunca altera por acidente os outros cinco bancos persistentes.
      const p = d.pads;
      const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
      p.musicalBanks[p.activeMusicalBank].state = clone(p.musical);
      const { id, name, ...drums } = p.drumBanks[p.activeDrumBank];
      p.drumBanks[p.activeDrumBank] = { id, name, ...clone(drums) };
    });
    if (persist) this.schedulePersist();
  }

  selectMusicalBank(index: number): void {
    const next = Math.max(0, Math.min(this.state.musicalBanks.length - 1, Math.floor(index)));
    if (next === this.state.activeMusicalBank) return;
    this.o.pads.allPadsOff();
    this.o.store.update((d) => {
      const p = d.pads;
      p.musicalBanks[p.activeMusicalBank].state = JSON.parse(JSON.stringify(p.musical));
      p.activeMusicalBank = next;
      p.musical = JSON.parse(JSON.stringify(p.musicalBanks[next].state));
    });
    this.applyMusicalRuntime(this.state.musical);
    void this.syncLayers();
    this.o.toast(`MUSICAL PAD ${next + 1}: ${this.state.musicalBanks[next].name}`);
    this.schedulePersist();
  }

  selectDrumBank(index: number): void {
    const next = Math.max(0, Math.min(this.state.drumBanks.length - 1, Math.floor(index)));
    if (next === this.state.activeDrumBank) return;
    this.o.pads.stopAllDrums();
    this.o.store.update((d) => {
      const p = d.pads;
      const old = p.drumBanks[p.activeDrumBank];
      p.drumBanks[p.activeDrumBank] = { ...old, ...JSON.parse(JSON.stringify(p.drums)) };
      p.activeDrumBank = next;
      const target = p.drumBanks[next];
      p.drums = JSON.parse(JSON.stringify(target));
    });
    const d = this.state.drums;
    this.o.pads.setKit(d.kit);
    this.o.pads.setDrumVolume(d.volume);
    this.o.pads.setDrumFx(d.fx);
    void this.loadDrumSamples();
    this.o.toast(`DRUM BANK ${next + 1}: ${this.state.drumBanks[next].name}`);
    this.schedulePersist();
  }

  schedulePersist(): void {
    if (this.persistTimer !== null) return;
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 250);
  }

  persistNow(): void {
    try {
      safeStorage()?.setItem(STATE_KEY, JSON.stringify({ ...this.state, clock: { ...this.state.clock, loop: false } }));
    } catch {
      this.runtime.storageWarning = "Armazenamento cheio: as últimas alterações valem só nesta sessão.";
    }
  }

  private notify(): void {
    this.o.store.notifyNow();
  }

  private audio(): void {
    void this.o.core.start();
  }

  /** Aplica todo o estado ao motor (boot, reset e carregamento de set). */
  async applyAll(): Promise<void> {
    const s = this.state;
    const p = this.o.pads;
    this.applyMusicalRuntime(s.musical);
    p.setKit(s.drums.kit);
    p.setDrumVolume(s.drums.volume);
    p.setDrumFx(s.drums.fx);
    p.setBpm(s.clock.bpm);
    p.setMetronome(s.clock.metronome);
    p.setLoop(s.clock.loop, s.clock.loopPattern);
    await Promise.all([this.syncLayers(), this.loadDrumSamples()]);
  }

  /** Mantém a UI do banco Musical e a cadeia de áudio apontando para o mesmo estado. */
  private applyMusicalRuntime(musical: MusicalPadsState): void {
    const p = this.o.pads;
    p.setOctave(musical.octave);
    p.setMusicalVolume(musical.volume);
    p.setNoteVolumes(musical.noteVolume);
    p.setEnvelope(musical.attack, musical.release);
    p.setMusicalFx(musical.fx);
  }

  setTab(tab: StationTab): void {
    this.mutate((s) => {
      s.tab = tab;
    });
  }

  /* ============================================================ timbres */

  catalog(): TimbreEntry[] {
    const out: TimbreEntry[] = STATION_TIMBRES.map((t) => ({ id: t.id, name: t.name, group: t.category, detail: t.description }));
    for (const item of this.o.library.list()) {
      if (item.source === "factory") out.push({ id: item.id, name: item.name, group: "MARTT", detail: `Fábrica Martt · ${item.category}` });
      else out.push({ id: item.id, name: item.name, group: "SF2", detail: `SF2 · banco ${item.bank ?? 0} · programa ${item.program ?? 0}` });
    }
    return out;
  }

  timbreName(id: string): string {
    return stationTimbreById(id)?.name ?? this.o.library.get(id)?.name ?? id;
  }

  timbreExists(id: string): boolean {
    return !!stationTimbreById(id) || !!this.o.library.get(id);
  }

  /** InstrumentLoader: devolve o instrumento pronto (ou lança erro legível). */
  async loadTimbre(id: string): Promise<InstrumentDef> {
    const spec = stationTimbreById(id);
    if (spec) {
      let job = this.stationCache.get(id);
      if (!job) {
        job = renderStationTimbre(spec);
        this.stationCache.set(id, job);
        job.catch(() => this.stationCache.delete(id));
      }
      return job;
    }
    if (!this.o.library.get(id)) throw new Error("timbre não encontrado na biblioteca");
    const inst = await this.o.library.ensure(id);
    if (!inst || inst.zones.length === 0) throw new Error("o banco SF2 deste timbre não está disponível");
    return inst;
  }

  private async syncLayers(): Promise<void> {
    const syncGeneration = ++this.musicalSyncGeneration;
    const layers = this.state.musical.layers;
    const p = this.o.pads;
    for (let i = 0; i < MAX_LAYERS; i++) {
      if (syncGeneration !== this.musicalSyncGeneration) return;
      const layer = layers[i];
      if (!layer) {
        p.clearLayer(i);
        this.runtime.layerMissing[i] = null;
        this.runtime.layerError[i] = null;
        continue;
      }
      p.setLayerMix(i, layer.volume, layer.on, layer.octaveShift);
      if (p.layerInstrumentId(i) === layer.timbreId && !this.runtime.layerMissing[i]) continue;
      await this.loadLayer(i, layer.timbreId);
      if (syncGeneration !== this.musicalSyncGeneration) return;
    }
  }

  private async loadLayer(i: number, timbreId: string): Promise<boolean> {
    const gen = ++this.layerGeneration[i];
    this.runtime.layerLoading[i] = true;
    this.runtime.layerError[i] = null;
    this.notify();
    try {
      let inst: InstrumentDef;
      let missing: string | null = null;
      if (this.timbreExists(timbreId)) {
        inst = await this.loadTimbre(timbreId);
      } else {
        // arquivo removido: avisa qual falta e mantém o som com um timbre provisório
        missing = this.state.musical.layers[i]?.name ?? timbreId;
        inst = await this.loadTimbre(FALLBACK_TIMBRE);
      }
      if (gen !== this.layerGeneration[i]) return false;
      this.o.pads.setLayerInstrument(i, inst);
      this.runtime.layerMissing[i] = missing;
      return true;
    } catch (err) {
      if (gen === this.layerGeneration[i]) this.runtime.layerError[i] = err instanceof Error ? err.message : "falha ao carregar";
      return false;
    } finally {
      if (gen === this.layerGeneration[i]) this.runtime.layerLoading[i] = false;
      this.notify();
    }
  }

  async previewTimbre(id: string): Promise<void> {
    this.audio();
    this.runtime.previewLoading = id;
    this.notify();
    try {
      const inst = await this.loadTimbre(id);
      if (this.runtime.previewLoading !== id) return;
      this.o.pads.previewTimbre(inst);
    } catch (err) {
      this.o.toast(`PRÉ-ESCUTA INDISPONÍVEL: ${err instanceof Error ? err.message : "erro"}`);
    } finally {
      if (this.runtime.previewLoading === id) this.runtime.previewLoading = null;
      this.notify();
    }
  }

  stopPreview(): void {
    this.runtime.previewLoading = null;
    this.o.pads.stopPreview();
    this.o.pads.stopDrumPreview();
  }

  /**
   * Confirma um timbre: carrega, aguarda ficar pronto e só então troca.
   * `target` = índice da camada ou "new" para adicionar camada (+ Adicionar Pad).
   */
  async applyTimbre(target: number | "new", id: string): Promise<boolean> {
    const layers = this.state.musical.layers;
    if (target === "new" && layers.length >= MAX_LAYERS) {
      this.o.toast(`MÁXIMO DE ${MAX_LAYERS} CAMADAS DE PAD`);
      return false;
    }
    const index = target === "new" ? layers.length : target;
    const gen = ++this.layerGeneration[index];
    this.runtime.layerLoading[index] = true;
    this.notify();
    let inst: InstrumentDef;
    try {
      inst = await this.loadTimbre(id);
    } catch (err) {
      if (gen === this.layerGeneration[index]) this.runtime.layerLoading[index] = false;
      this.o.toast(`TIMBRE NÃO CARREGOU (${err instanceof Error ? err.message : "erro"}) · ANTERIOR MANTIDO`);
      this.notify();
      return false;
    }
    if (gen !== this.layerGeneration[index]) return false;
    const name = this.timbreName(id);
    this.mutate((s) => {
      if (target === "new") {
        s.musical.layers.push({ id: uid("layer-"), timbreId: id, name, volume: 0.7, octaveShift: 0, on: true });
      } else if (s.musical.layers[index]) {
        s.musical.layers[index].timbreId = id;
        s.musical.layers[index].name = name;
      }
    });
    const layer = this.state.musical.layers[index];
    if (layer) this.o.pads.setLayerMix(index, layer.volume, layer.on, layer.octaveShift);
    this.o.pads.setLayerInstrument(index, inst);
    this.runtime.layerLoading[index] = false;
    this.runtime.layerMissing[index] = null;
    this.runtime.layerError[index] = null;
    this.o.toast(target === "new" ? `CAMADA ADICIONADA: ${name}` : `TIMBRE PRONTO: ${name}`);
    this.notify();
    return true;
  }

  setLayer(i: number, patch: Partial<Pick<MusicalLayer, "volume" | "octaveShift" | "on">>): void {
    if (!this.state.musical.layers[i]) return;
    this.mutate((s) => Object.assign(s.musical.layers[i], patch));
    const l = this.state.musical.layers[i];
    this.o.pads.setLayerMix(i, l.volume, l.on, l.octaveShift);
  }

  removeLayer(i: number): void {
    if (this.state.musical.layers.length <= 1) {
      this.o.toast("A CAMADA PRINCIPAL NÃO PODE SER REMOVIDA");
      return;
    }
    this.mutate((s) => {
      s.musical.layers.splice(i, 1);
    });
    // camadas são posicionais no motor: limpa e ressincroniza (instrumentos em cache)
    for (let j = i; j < MAX_LAYERS; j++) this.o.pads.clearLayer(j);
    for (let j = i; j < MAX_LAYERS; j++) {
      this.runtime.layerMissing[j] = null;
      this.runtime.layerError[j] = null;
    }
    void this.syncLayers();
  }

  /* ============================================================ musical */

  padPress(index: number): void {
    this.audio();
    const m = this.state.musical;
    const p = this.o.pads;
    if (m.playMode === "HOLD") {
      this.holdCount.set(index, (this.holdCount.get(index) ?? 0) + 1);
      p.padOn(index);
    } else if (m.playMode === "SOLO") {
      if (p.isPadOn(index)) p.padOff(index);
      else {
        for (const other of p.activePadList()) if (other !== index) p.padOff(other);
        p.padOn(index);
      }
    } else if (p.isPadOn(index)) p.padOff(index);
    else p.padOn(index);
    if (this.runtime.layerLoading.some(Boolean)) this.o.toast("TIMBRE CARREGANDO · O BLOCO SOA ASSIM QUE ESTIVER PRONTO");
  }

  padRelease(index: number): void {
    if (this.state.musical.playMode !== "HOLD") return;
    const n = (this.holdCount.get(index) ?? 0) - 1;
    if (n > 0) {
      this.holdCount.set(index, n);
      return;
    }
    this.holdCount.delete(index);
    this.o.pads.padOff(index);
  }

  /** Interrompe somente o bloco que será editado por pressão longa. */
  cancelPad(index: number): void {
    this.holdCount.delete(index);
    this.o.pads.padOff(index);
  }

  stopAllMusical(): void {
    this.holdCount.clear();
    this.o.pads.allPadsOff();
  }

  setOctave(octave: number): void {
    const next = Math.max(OCTAVE_MIN, Math.min(OCTAVE_MAX, Math.round(octave)));
    this.mutate((s) => {
      s.musical.octave = next;
    });
    this.o.pads.setOctave(next);
  }

  stepOctave(delta: number): void {
    this.setOctave(this.state.musical.octave + delta);
  }

  setMusicalVolume(v: number): void {
    this.mutate((s) => {
      s.musical.volume = v;
    });
    this.o.pads.setMusicalVolume(v);
  }

  setNoteVolume(i: number, v: number): void {
    this.mutate((s) => {
      s.musical.noteVolume[i] = v;
    });
    this.o.pads.setNoteVolume(i, v);
  }

  setPadColor(i: number, color: string): void {
    this.mutate((s) => {
      s.musical.colors[i] = color;
    });
  }

  setActiveColor(color: string): void {
    this.mutate((s) => {
      s.musical.activeColor = color;
    });
  }

  applyPalette(key: string): void {
    const pal = MUSICAL_PALETTES[key];
    if (!pal) return;
    this.mutate((s) => {
      s.musical.colors = [...pal.colors];
      s.musical.activeColor = pal.active;
    });
  }

  setPlayMode(mode: MusicalPlayMode): void {
    this.stopAllMusical();
    this.mutate((s) => {
      s.musical.playMode = mode;
    });
  }

  setEnvelope(patch: Partial<Pick<MusicalPadsState, "attack" | "release">>): void {
    this.mutate((s) => Object.assign(s.musical, patch));
    this.o.pads.setEnvelope(this.state.musical.attack, this.state.musical.release);
  }

  setMusicalFx(patch: Partial<MusicalFxState>): void {
    this.mutate((s) => Object.assign(s.musical.fx, patch));
    this.o.pads.setMusicalFx(this.state.musical.fx);
  }

  resetMusicalFx(): void {
    const d = defaultMusical();
    this.mutate((s) => {
      s.musical.fx = d.fx;
      s.musical.attack = d.attack;
      s.musical.release = d.release;
    });
    this.o.pads.setMusicalFx(d.fx);
    this.o.pads.setEnvelope(d.attack, d.release);
  }

  setMidiMode(mode: MusicalMidiMode): void {
    this.mutate((s) => {
      s.musical.midiMode = mode;
    });
  }

  setMidiBase(note: number): void {
    this.mutate((s) => {
      s.musical.midiBase = Math.max(0, Math.min(116, Math.round(note)));
    });
  }

  learnMusicalNote(index: number): void {
    this.runtime.learn = { kind: "musical", index };
    this.o.toast(`TOQUE UMA TECLA NO CONTROLADOR PARA O BLOCO ${noteName(index)}`);
    this.notify();
  }

  clearMusicalNote(index: number): void {
    this.mutate((s) => {
      s.musical.midiNotes[index] = null;
    });
  }

  cancelLearn(): void {
    this.runtime.learn = null;
    this.notify();
  }

  /* ============================================================ drums */

  hitDrum(id: string, velocity = 1): void {
    this.audio();
    const slot = this.state.drums.pads.find((p) => p.id === id);
    if (!slot) return;
    if (!this.o.pads.triggerPad(slot, velocity)) {
      this.o.toast(slot.source.kind === "sample" ? `ÁUDIO DE "${slot.name}" AUSENTE · SUBSTITUA O ARQUIVO` : `"${slot.name}" SEM SOM · SEGURE PARA CONFIGURAR`);
    }
  }

  setDrumVolume(v: number): void {
    this.mutate((s) => {
      s.drums.volume = v;
    });
    this.o.pads.setDrumVolume(v);
  }

  setKit(kit: DrumKitId): void {
    this.mutate((s) => {
      s.drums.kit = kit;
    });
    this.o.pads.setKit(kit);
    window.setTimeout(() => this.o.pads.prewarmKit(kit), 0);
  }

  setDrumSize(size: "L" | "M" | "S"): void {
    this.mutate((s) => {
      s.drums.size = size;
    });
  }

  setGmChannel10(on: boolean): void {
    this.mutate((s) => {
      s.drums.gmChannel10 = on;
    });
  }

  setDrumFx(patch: Partial<DrumFxState>): void {
    this.mutate((s) => Object.assign(s.drums.fx, patch));
    this.o.pads.setDrumFx(this.state.drums.fx);
  }

  resetDrumFx(): void {
    const d = defaultDrums().fx;
    this.mutate((s) => {
      s.drums.fx = d;
    });
    this.o.pads.setDrumFx(d);
  }

  stopAllDrums(): void {
    this.o.pads.stopAllDrums();
  }

  /** Abre o seletor de arquivos e valida o áudio (não associa nada ainda). */
  async importAudio(): Promise<PendingSample | { error: string } | null> {
    const file = await this.o.bridge.pickFile(".mp3,audio/mpeg,audio/mp3,.wav,.m4a,.ogg,audio/*");
    if (!file) return null;
    if (file.bytes.byteLength > 20 * 1024 * 1024) return { error: "Arquivo maior que 20 MB. Use um MP3 mais curto." };
    try {
      const decoded = await this.o.pads.decodeSample(file.bytes);
      return {
        sampleId: uid("smp-"),
        bytes: file.bytes,
        buffer: decoded.buffer,
        fileName: file.name.slice(0, 60),
        duration: decoded.duration,
        format: decoded.format,
      };
    } catch (err) {
      return { error: err instanceof SampleError ? err.message : "Não foi possível ler este áudio." };
    }
  }

  previewDraft(draft: DrumPadDraft): void {
    this.audio();
    const source = draft.pending
      ? { kind: "sample" as const, sampleId: draft.pending.sampleId, fileName: draft.pending.fileName, duration: draft.pending.duration }
      : draft.source;
    if (source.kind === "empty") {
      this.o.toast("ESCOLHA UM SOM OU IMPORTE UM MP3 PARA PRÉ-ESCUTAR");
      return;
    }
    const slot: DrumPadSlot = {
      id: draft.id ?? "preview",
      name: draft.name,
      color: draft.color,
      volume: draft.volume,
      pitch: draft.pitch,
      tone: draft.tone,
      reverb: draft.reverb,
      effect: draft.effect,
      effectAmount: draft.effectAmount,
      source,
      role: draft.role,
      midiNote: null,
    };
    if (!this.o.pads.previewPad(slot, draft.pending?.buffer)) this.o.toast("O áudio deste bloco não está disponível para pré-escuta");
  }

  /** Confirma criação/edição de bloco. Só associa áudio que carregou com sucesso. */
  async saveDrumPad(draft: DrumPadDraft): Promise<boolean> {
    this.o.pads.stopDrumPreview();
    const isNew = !draft.id;
    if (isNew && this.state.drums.pads.length >= MAX_DRUM_PADS) {
      this.o.toast(`LIMITE DE ${MAX_DRUM_PADS} DRUM PADS`);
      return false;
    }
    let source = draft.source;
    if (draft.pending) {
      const ok = await idbPut(`drum:${draft.pending.sampleId}`, draft.pending.bytes);
      if (!ok) this.runtime.storageWarning = "O áudio foi carregado, mas não pôde ser gravado no aparelho: vale só nesta sessão.";
      this.o.pads.registerSample(draft.pending.sampleId, draft.pending.buffer);
      source = { kind: "sample", sampleId: draft.pending.sampleId, fileName: draft.pending.fileName, duration: Math.round(draft.pending.duration * 100) / 100 };
    }
    if (source.kind === "empty") {
      this.o.toast("ESCOLHA UM SOM DA BIBLIOTECA OU IMPORTE UM MP3");
      return false;
    }
    const id = draft.id ?? uid("dp-");
    const previous = this.state.drums.pads.find((p) => p.id === id);
      const slot: DrumPadSlot = {
      id,
      name: (draft.name.trim() || (source.kind === "factory" ? DRUM_SOUND_LABELS[source.sound] : "SAMPLE")).toUpperCase().slice(0, 18),
      color: draft.color,
      volume: draft.volume,
      pitch: draft.pitch,
      tone: draft.tone,
        reverb: draft.reverb,
        effect: draft.effect,
        effectAmount: draft.effectAmount,
      source,
      role: draft.role,
      midiNote: previous?.midiNote ?? null,
    };
    this.mutate((s) => {
      const idx = s.drums.pads.findIndex((p) => p.id === id);
      if (idx >= 0) s.drums.pads[idx] = slot;
      else s.drums.pads.push(slot);
    });
    this.runtime.missingSamples.delete(id);
    if (previous?.source.kind === "sample" && (source.kind !== "sample" || source.sampleId !== previous.source.sampleId)) {
      void this.gcSample(previous.source.sampleId);
    }
    this.o.toast(isNew ? `DRUM PAD CRIADO: ${slot.name}` : `DRUM PAD ATUALIZADO: ${slot.name}`);
    return true;
  }

  deleteDrumPad(id: string): void {
    const slot = this.state.drums.pads.find((p) => p.id === id);
    if (!slot) return;
    this.mutate((s) => {
      s.drums.pads = s.drums.pads.filter((p) => p.id !== id);
    });
    if (slot.source.kind === "sample") void this.gcSample(slot.source.sampleId);
    this.runtime.missingSamples.delete(id);
    this.o.toast(`DRUM PAD EXCLUÍDO: ${slot.name}`);
  }

  restoreFactoryDrums(): void {
    const old = this.state.drums.pads;
    const d = defaultDrums();
    this.mutate((s) => {
      s.drums.pads = d.pads;
    });
    for (const p of old) if (p.source.kind === "sample") void this.gcSample(p.source.sampleId);
    this.runtime.missingSamples.clear();
  }

  learnDrumNote(id: string): void {
    this.runtime.learn = { kind: "drum", id };
    this.o.toast("TOQUE UM PAD/TECLA NO CONTROLADOR MIDI");
    this.notify();
  }

  clearDrumNote(id: string): void {
    this.mutate((s) => {
      const p = s.drums.pads.find((x) => x.id === id);
      if (p) p.midiNote = null;
    });
  }

  /** Apaga do IndexedDB um sample que nenhum bloco nem set usa mais. */
  private async gcSample(sampleId: string): Promise<void> {
    const inUse = this.state.drums.pads.some((p) => p.source.kind === "sample" && p.source.sampleId === sampleId);
    if (inUse || this.sets.referencedSamples().has(sampleId)) return;
    this.o.pads.dropSample(sampleId);
    await idbDelete(`drum:${sampleId}`);
  }

  /** Recarrega do IndexedDB e pré-decodifica os MP3 dos blocos. */
  async loadDrumSamples(): Promise<void> {
    const loadGeneration = ++this.drumSampleLoadGeneration;
    for (const pad of this.state.drums.pads) {
      if (loadGeneration !== this.drumSampleLoadGeneration) return;
      if (pad.source.kind !== "sample") continue;
      if (this.o.pads.hasSample(pad.source.sampleId)) {
        this.runtime.missingSamples.delete(pad.id);
        continue;
      }
      try {
        const bytes = await idbGet(`drum:${pad.source.sampleId}`);
        if (loadGeneration !== this.drumSampleLoadGeneration) return;
        if (!bytes) throw new Error("ausente");
        const decoded = await this.o.pads.decodeSample(bytes);
        if (loadGeneration !== this.drumSampleLoadGeneration) return;
        this.o.pads.registerSample(pad.source.sampleId, decoded.buffer);
        this.runtime.missingSamples.delete(pad.id);
      } catch {
        if (loadGeneration !== this.drumSampleLoadGeneration) return;
        this.runtime.missingSamples.add(pad.id);
      }
    }
    if (loadGeneration === this.drumSampleLoadGeneration) this.notify();
  }

  /* ============================================================ clock */

  setBpm(bpm: number): void {
    this.o.pads.setBpm(bpm);
    const v = this.o.pads.getBpm();
    this.mutate((s) => {
      s.clock.bpm = v;
    });
  }

  tapTempo(): void {
    const bpm = this.o.pads.tapTempo();
    this.mutate((s) => {
      s.clock.bpm = bpm;
    });
  }

  toggleMetronome(): void {
    const next = !this.state.clock.metronome;
    this.o.pads.setMetronome(next);
    this.mutate((s) => {
      s.clock.metronome = next;
    });
    if (next && !this.o.pads.isRunning()) this.transport("start");
  }

  toggleLoop(): void {
    this.audio();
    const next = !this.state.clock.loop;
    this.o.pads.setLoop(next, this.state.clock.loopPattern);
    this.mutate((s) => {
      s.clock.loop = next;
    });
    this.runtime.running = this.o.pads.isRunning();
  }

  setLoopPattern(kit: DrumKitId): void {
    this.o.pads.setLoop(this.state.clock.loop, kit);
    this.mutate((s) => {
      s.clock.loopPattern = kit;
    });
  }

  transport(action: "start" | "pause" | "stop"): void {
    this.audio();
    if (action === "start") this.o.pads.start();
    else if (action === "pause") this.o.pads.pause();
    else {
      this.o.pads.stop();
      this.runtime.step = -1;
    }
    this.runtime.running = this.o.pads.isRunning();
    this.notify();
  }

  /* ============================================================ sets */

  saveNewSet(name: string): void {
    const set = this.sets.saveNew(name, this.state);
    this.mutate((s) => {
      s.activeSetId = set.id;
    });
    this.o.toast(`SET SALVO: ${set.name}`);
  }

  updateActiveSet(): void {
    const id = this.state.activeSetId;
    const set = id ? this.sets.update(id, this.state) : null;
    this.o.toast(set ? `SET ATUALIZADO: ${set.name}` : "NENHUM SET ATIVO · SALVE COMO NOVO");
    this.notify();
  }

  async loadSet(id: string): Promise<void> {
    const set = this.sets.get(id);
    if (!set) return;
    this.o.pads.panic();
    this.holdCount.clear();
    const next = migrateStationState({ version: 2, tab: this.state.tab, musical: set.musical, drums: set.drums, clock: set.clock, activeSetId: set.id });
    this.mutate((s) => Object.assign(s, next));
    this.runtime.running = false;
    await this.applyAll();
    const missing = this.state.musical.layers.filter((l) => !this.timbreExists(l.timbreId)).map((l) => l.name);
    this.o.toast(missing.length ? `SET CARREGADO · TIMBRE AUSENTE: ${missing.join(", ")}` : `SET CARREGADO: ${set.name}`);
  }

  renameSet(id: string, name: string): boolean {
    const ok = this.sets.rename(id, name);
    this.notify();
    return ok;
  }

  duplicateSet(id: string): void {
    const copy = this.sets.duplicate(id);
    if (copy) this.o.toast(`SET DUPLICADO: ${copy.name}`);
    this.notify();
  }

  deleteSet(id: string): void {
    const set = this.sets.get(id);
    this.sets.remove(id);
    if (this.state.activeSetId === id) this.mutate((s) => {
      s.activeSetId = null;
    });
    if (set) for (const p of set.drums.pads) if (p.source.kind === "sample") void this.gcSample(p.source.sampleId);
    this.notify();
  }

  /* ============================================================ MIDI */

  /** Retorna true quando a nota foi consumida pelo Station Pads. */
  handleNote(type: "noteon" | "noteoff", note: number, velocity: number, channel: number): boolean {
    const learn = this.runtime.learn;
    if (learn && type === "noteon") {
      this.runtime.learn = null;
      if (learn.kind === "musical") {
        this.mutate((s) => {
          s.musical.midiNotes = s.musical.midiNotes.map((n) => (n === note ? null : n));
          s.musical.midiNotes[learn.index] = note;
          if (s.musical.midiMode !== "CUSTOM") s.musical.midiMode = "CUSTOM";
        });
        this.o.toast(`BLOCO ${noteName(learn.index)} ← ${midiLabel(note)} (MIDI ${note})`);
      } else {
        this.mutate((s) => {
          for (const p of s.drums.pads) if (p.midiNote === note) p.midiNote = null;
          const p = s.drums.pads.find((x) => x.id === learn.id);
          if (p) p.midiNote = note;
        });
        this.o.toast(`DRUM PAD ← ${midiLabel(note)} (MIDI ${note})`);
      }
      return true;
    }
    const drum = drumPadForMidi(note, channel, this.state.drums);
    if (drum) {
      if (type === "noteon") {
        this.audio();
        this.o.pads.triggerPad(drum, Math.max(0.1, velocity / 127));
      }
      return true;
    }
    const pad = musicalPadForMidi(note, this.state.musical);
    if (pad !== null) {
      if (type === "noteon") this.padPress(pad);
      else this.padRelease(pad);
      return true;
    }
    return false;
  }

  /** CC mapeado (MIDI Learn) → controles do Station. */
  applyCc(target: string, v: number): boolean {
    switch (target) {
      case "station.musical.volume":
        this.setMusicalVolume(v);
        return true;
      case "station.musical.reverb":
        this.setMusicalFx({ reverbLevel: v });
        return true;
      case "station.musical.filter":
        this.setMusicalFx({ filter: v });
        return true;
      case "station.drums.volume":
        this.setDrumVolume(v);
        return true;
      default:
        return false;
    }
  }

  beginCcLearn(target: string): void {
    this.o.beginCcLearn(target);
  }

  /* ============================================================ reset */

  async resetAll(): Promise<void> {
    this.o.pads.panic();
    this.holdCount.clear();
    const old = this.state.drums.pads;
    const d = defaultStationState();
    this.mutate((s) => Object.assign(s, d));
    for (const p of old) if (p.source.kind === "sample") void this.gcSample(p.source.sampleId);
    this.runtime.missingSamples.clear();
    this.runtime.running = false;
    await this.applyAll();
  }
}
