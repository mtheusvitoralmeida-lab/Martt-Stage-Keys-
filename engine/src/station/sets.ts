/**
 * MusicalPadPresetManager — conjuntos salvos do Station Pads.
 *
 * Cada set guarda Musical Pads (timbres, oitava, cores, volumes, reverb,
 * ataque/release, mapeamentos MIDI), Drum Pads (blocos, MP3 associados por
 * referência ao IndexedDB, cores, volumes, efeitos) e o clock (BPM/padrão).
 * A persistência usa localStorage (pequeno: os MP3 ficam no IndexedDB).
 */
import type { StagePadsState, StationSet } from "../types";
import { sanitizeClock, sanitizeDrums, sanitizeMusical, uid } from "./logic";

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = "martt.station.sets.v1";

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export class StationSetManager {
  private sets: StationSet[] = [];

  constructor(private readonly storage: KeyValueStorage | null) {
    this.load();
  }

  private load(): void {
    try {
      const raw = this.storage?.getItem(KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      this.sets = Array.isArray(parsed)
        ? parsed
            .filter((s): s is StationSet => !!s && typeof s === "object" && typeof (s as StationSet).id === "string")
            .map((s) => this.sanitize(s))
        : [];
    } catch {
      this.sets = [];
    }
  }

  private sanitize(s: StationSet): StationSet {
    return {
      id: s.id,
      name: typeof s.name === "string" && s.name.trim() ? s.name.trim().slice(0, 40) : "Set sem nome",
      createdAt: typeof s.createdAt === "number" ? s.createdAt : Date.now(),
      updatedAt: typeof s.updatedAt === "number" ? s.updatedAt : Date.now(),
      musical: sanitizeMusical(s.musical),
      drums: sanitizeDrums(s.drums),
      clock: sanitizeClock(s.clock),
    };
  }

  private persist(): boolean {
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.sets));
      return true;
    } catch {
      return false;
    }
  }

  list(): StationSet[] {
    return [...this.sets].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(id: string): StationSet | undefined {
    return this.sets.find((s) => s.id === id);
  }

  /** Salva o estado atual como novo set. */
  saveNew(name: string, state: StagePadsState): StationSet {
    const now = Date.now();
    const set: StationSet = {
      id: uid("set-"),
      name: name.trim().slice(0, 40) || `Set ${this.sets.length + 1}`,
      createdAt: now,
      updatedAt: now,
      musical: clone(state.musical),
      drums: clone(state.drums),
      clock: { ...clone(state.clock), loop: false },
    };
    this.sets.push(set);
    this.persist();
    return set;
  }

  /** Sobrescreve um set existente com o estado atual. */
  update(id: string, state: StagePadsState): StationSet | null {
    const set = this.get(id);
    if (!set) return null;
    set.musical = clone(state.musical);
    set.drums = clone(state.drums);
    set.clock = { ...clone(state.clock), loop: false };
    set.updatedAt = Date.now();
    this.persist();
    return set;
  }

  rename(id: string, name: string): boolean {
    const set = this.get(id);
    const clean = name.trim().slice(0, 40);
    if (!set || !clean) return false;
    set.name = clean;
    set.updatedAt = Date.now();
    return this.persist();
  }

  duplicate(id: string): StationSet | null {
    const src = this.get(id);
    if (!src) return null;
    const now = Date.now();
    const copy: StationSet = { ...clone(src), id: uid("set-"), name: `${src.name} (cópia)`.slice(0, 40), createdAt: now, updatedAt: now };
    this.sets.push(copy);
    this.persist();
    return copy;
  }

  remove(id: string): boolean {
    const before = this.sets.length;
    this.sets = this.sets.filter((s) => s.id !== id);
    if (this.sets.length === before) return false;
    return this.persist();
  }

  /** IDs de samples referenciados por algum set (não podem ser apagados do IndexedDB). */
  referencedSamples(): Set<string> {
    const ids = new Set<string>();
    for (const s of this.sets) for (const p of s.drums.pads) if (p.source.kind === "sample") ids.add(p.source.sampleId);
    return ids;
  }
}
