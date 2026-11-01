/**
 * BIBLIOTECA DE SONS: Factory Sounds, My SF2, Imported e Favorites.
 * Os timbres de fábrica são renderizados sob demanda (síntese própria);
 * os bancos SF2 importados são analisados e guardados em IndexedDB.
 */

import {
  FACTORY_SPECS,
  renderFactoryInstrument,
  type FactorySpec,
} from "../factory/bank";
import {
  buildPresetInstrument,
  parseSf2,
  presetInfoList,
  validateSf2Document,
  type Sf2Document,
} from "../sf2/parser";
import { idbDelete, idbGet, idbKeys, idbPut } from "./idb";
import { Sf2WorkerClient } from "../sf2/worker-client";
import type {
  InstrumentDef,
  PcmBuffer,
  Sf2BankInfo,
  Sf2PresetInfo,
  SoundCategory,
} from "../types";

const LIB_KEY = "martt.library.v1";
const STARTER_SF2_FILE = "MARTT-STAGE-BANK.sf2";

function bytesFingerprint(bytes: ArrayBuffer): string {
  const data = new Uint8Array(bytes);
  let hash = 2166136261;
  const step = Math.max(1, Math.floor(data.length / 4096));
  for (let i = 0; i < data.length; i += step) {
    hash ^= data[i];
    hash = Math.imul(hash, 16777619);
  }
  return `${bytes.byteLength.toString(16)}-${(hash >>> 0).toString(16)}`;
}

export interface LibraryItem {
  id: string;
  name: string;
  category: SoundCategory;
  source: "factory" | "sf2";
  sf2Id?: string;
  presetIndex?: number;
  bank?: number;
  program?: number;
  programChange?: number | null;
  instruments?: string[];
  favorite: boolean;
  imported: boolean;
  addedAt: number;
  sf2Fingerprint?: string;
}

export interface LibraryPersist {
  version: number;
  items: LibraryItem[];
  banks: Sf2BankInfo[];
}

export interface Sf2ImportResult {
  bank: Sf2BankInfo;
  items: LibraryItem[];
  presets: Sf2PresetInfo[];
  /** false quando o binário não pôde ser gravado no armazenamento local */
  persisted: boolean;
}

export interface LibraryRuntimeStats {
  loadedInstruments: number;
  parsedBanks: number;
  pcmCacheEntries: number;
  pendingLoads: number;
  pendingDocumentLoads: number;
}

export type ProgressFn = (message: string) => void;

function starterPresetName(name: string, index: number): string {
  const normalized = name.toLowerCase();
  if (normalized.includes("piano") && normalized.includes("soft")) return "Soft Piano";
  if (normalized.includes("piano")) return "Grand Piano";
  if (normalized.includes("bell")) return "Digital Bell";
  if (normalized.includes("pad")) return "Warm Pad";
  return ["Grand Piano", "Soft Piano", "Digital Bell", "Warm Pad"][index] ?? `Starter Sound ${index + 1}`;
}

export class Library {
  items: LibraryItem[] = [];
  banks: Sf2BankInfo[] = [];
  private instruments = new Map<string, InstrumentDef>();
  private docs = new Map<string, Sf2Document>();
  /** Cada banco tem seu próprio cache: sampleIndex=0 em bancos diferentes não é a mesma amostra. */
  private pcmCaches = new Map<string, Map<string, PcmBuffer>>();
  private loading = new Map<string, Promise<InstrumentDef | null>>();
  private readonly sf2Worker = new Sf2WorkerClient();
  private readonly sessionBytes = new Map<string, ArrayBuffer>();
  private readonly documentLoading = new Map<string, Promise<Sf2Document | null>>();

  constructor() {
    this.items = FACTORY_SPECS.map((spec) => ({
      id: spec.id,
      name: spec.name,
      category: spec.category,
      source: "factory" as const,
      favorite: false,
      imported: false,
      addedAt: 0,
    }));
  }

  /** Carrega metadados persistidos (localStorage) e bancos SF2 (IndexedDB). */
  async load(): Promise<void> {
    try {
      const raw = localStorage.getItem(LIB_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LibraryPersist;
        if (parsed && Array.isArray(parsed.items)) {
          const factory = this.items;
          const custom = parsed.items.filter((i) => i.source === "sf2");
          this.items = [...factory, ...custom];
        }
        if (parsed && Array.isArray(parsed.banks)) this.banks = parsed.banks;
      }
    } catch {
      /* mantém o padrão */
    }
    // remove bancos cujo binário não existe mais
    const keys = new Set(await idbKeys());
    const alive = this.banks.filter((b) => keys.has(`sf2:${b.id}`));
    if (alive.length !== this.banks.length) {
      const aliveIds = new Set(alive.map((b) => b.id));
      this.banks = alive;
      this.items = this.items.filter((i) => i.source === "factory" || (i.sf2Id && aliveIds.has(i.sf2Id)));
      this.persist();
    }
  }

  persist(): void {
    try {
      const data: LibraryPersist = {
        version: 1,
        items: this.items.filter((i) => i.source === "sf2" || i.favorite),
        banks: this.banks,
      };
      localStorage.setItem(LIB_KEY, JSON.stringify(data));
    } catch {
      /* quota */
    }
  }

  // ------------------------------------------------------------------ consulta

  list(): LibraryItem[] {
    return this.items;
  }

  get(id: string): LibraryItem | undefined {
    return this.items.find((i) => i.id === id);
  }

  search(query: string, tab: "FACTORY" | "MYSF2" | "IMPORTED" | "FAVORITES"): LibraryItem[] {
    const q = query.trim().toLowerCase();
    return this.items.filter((i) => {
      if (tab === "FACTORY" && i.source !== "factory") return false;
      if (tab === "MYSF2" && !(i.source === "sf2" && !i.imported)) return false;
      if (tab === "IMPORTED" && !(i.source === "sf2" && i.imported)) return false;
      if (tab === "FAVORITES" && !i.favorite) return false;
      if (!q) return true;
      return (
        i.name.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        (i.instruments ?? []).some((n) => n.toLowerCase().includes(q))
      );
    });
  }

  categories(tab: "FACTORY" | "MYSF2" | "IMPORTED" | "FAVORITES"): SoundCategory[] {
    const set = new Set<SoundCategory>();
    for (const i of this.search("", tab)) set.add(i.category);
    return [...set];
  }

  // --------------------------------------------------------------- instrumento

  getSync(id: string): InstrumentDef | null {
    return this.instruments.get(id) ?? null;
  }

  /** Métricas somente para diagnóstico; não expõem os dados de áudio ao UI. */
  runtimeStats(): LibraryRuntimeStats {
    let pcmCacheEntries = 0;
    for (const cache of this.pcmCaches.values()) pcmCacheEntries += cache.size;
    return {
      loadedInstruments: this.instruments.size,
      parsedBanks: this.docs.size,
      pcmCacheEntries,
      pendingLoads: this.loading.size,
      pendingDocumentLoads: this.documentLoading.size,
    };
  }

  /** Obtém (renderizando/analisando se necessário) o instrumento executável. */
  async ensure(id: string, onProgress?: ProgressFn): Promise<InstrumentDef | null> {
    const cached = this.instruments.get(id);
    if (cached) return cached;
    const pending = this.loading.get(id);
    if (pending) return pending;

    const item = this.get(id);
    if (!item) return null;

    const job = (async (): Promise<InstrumentDef | null> => {
      if (item.source === "factory") {
        const spec = FACTORY_SPECS.find((s) => s.id === id) as FactorySpec | undefined;
        if (!spec) return null;
        onProgress?.(`RENDERIZANDO ${spec.name}…`);
        await new Promise((r) => setTimeout(r, 0));
        const inst = renderFactoryInstrument(spec);
        this.instruments.set(id, inst);
        return inst;
      }
      const doc = await this.getDoc(item.sf2Id!);
      if (!doc) return null;
      onProgress?.(`CARREGANDO ${item.name}…`);
      const pcmCache = this.pcmCaches.get(item.sf2Id!) ?? new Map<string, PcmBuffer>();
      this.pcmCaches.set(item.sf2Id!, pcmCache);
      const inst = buildPresetInstrument(doc, item.presetIndex ?? 0, {
        sf2Id: item.sf2Id!,
        cache: pcmCache,
      });
      this.instruments.set(id, inst);
      return inst;
    })();

    this.loading.set(id, job);
    try {
      return await job;
    } finally {
      this.loading.delete(id);
    }
  }

  /** Aquece um preset escolhido pelo setlist sem alterar a parte ativa. */
  async preload(id: string, onProgress?: ProgressFn): Promise<boolean> {
    return (await this.ensure(id, onProgress)) !== null;
  }

  private async getDoc(sf2Id: string): Promise<Sf2Document | null> {
    const cached = this.docs.get(sf2Id);
    if (cached) return cached;
    const pending = this.documentLoading.get(sf2Id);
    if (pending) return pending;

    const job = (async (): Promise<Sf2Document | null> => {
      const sessionBytes = this.sessionBytes.get(sf2Id);
      const buf = sessionBytes ?? (await idbGet(`sf2:${sf2Id}`));
      if (!buf) return null;
      // O ArrayBuffer recém-lido do IndexedDB pode ser transferido diretamente.
      // Bancos não persistidos precisam de uma cópia porque continuam no mapa
      // da sessão para permitir novas seleções sem reabrir o arquivo.
      const workerBytes = sessionBytes ? buf.slice(0) : buf;
      const handle = this.sf2Worker.parse(sf2Id, workerBytes);
      let doc: Sf2Document;
      if (handle) {
        try {
          doc = await handle.promise;
        } catch (error) {
          if (error instanceof Error && error.message.includes("cancelada")) throw error;
          // Falha de inicialização/runtime do Worker: tenta o caminho legado.
          // Arquivos inválidos continuam falhando no parser principal com a
          // mensagem de formato correspondente.
          doc = parseSf2(buf);
        }
      } else {
        // Fallback para WebViews sem Worker ou Blob URL.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        doc = parseSf2(buf);
      }
      this.docs.set(sf2Id, doc);
      return doc;
    })();
    this.documentLoading.set(sf2Id, job);
    try {
      return await job;
    } finally {
      this.documentLoading.delete(sf2Id);
    }
  }

  // -------------------------------------------------------------------- import

  /** Importa um .sf2 real: analisa bancos, presets, instrumentos e Program Change. */
  async importSf2(
    bytes: ArrayBuffer,
    fileName: string,
    source: "file" | "demo" = "file",
  ): Promise<Sf2ImportResult> {
    const fingerprint = bytesFingerprint(bytes);
    const duplicate = this.banks.find((bank) => bank.fingerprint === fingerprint);
    if (duplicate) {
      const items = this.items.filter((item) => item.sf2Id === duplicate.id);
      const presets = items.map((item) => duplicate.presets[item.presetIndex ?? 0]).filter(Boolean);
      return { bank: duplicate, items, presets, persisted: duplicate.persisted !== false };
    }
    const workerBytes = bytes.slice(0);
    const workerHandle = this.sf2Worker.parse(`import-${Date.now()}`, workerBytes);
    let doc: Sf2Document;
    if (workerHandle) {
      try {
        doc = await workerHandle.promise;
      } catch (error) {
        if (error instanceof Error && error.message.includes("cancelada")) throw error;
        doc = parseSf2(bytes);
      }
    } else {
      doc = parseSf2(bytes);
    }
    if (!workerHandle) validateSf2Document(doc);
    const id = `sf2-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
    // o binário é gravado no IndexedDB; se isso falhar o banco ainda toca nesta
    // sessão, mas não sobrevive a um recarregamento — o chamador é avisado.
    const persisted = await idbPut(`sf2:${id}`, bytes);
    // Com IndexedDB disponível, o documento será reanalisado somente quando um
    // preset desse banco for selecionado. Sem persistência, preservamos o doc
    // nesta sessão para que o som continue tocável sem recarregar o arquivo.
    if (!persisted) this.docs.set(id, doc);
    if (!persisted) this.sessionBytes.set(id, bytes.slice(0));

    const infos = presetInfoList(doc);
    const bank: Sf2BankInfo = {
      id,
      name: doc.name || fileName.replace(/\.sf2$/i, ""),
      fileName,
      byteLength: bytes.byteLength,
      sampleRate: doc.sampleRate,
      presets: infos,
      instruments: [...new Set(doc.instruments.map((i) => i.name))],
      importedAt: Date.now(),
      demo: source === "demo",
      persisted,
      fingerprint,
    };

    const items: LibraryItem[] = infos.map((p, index) => ({
      id: `${id}#${index}`,
      name:
        source === "demo" && fileName === STARTER_SF2_FILE
          ? starterPresetName(p.name, index)
          : p.name || `Preset ${index + 1}`,
      category: guessFromName(p.name),
      source: "sf2" as const,
      sf2Id: id,
      presetIndex: index,
      bank: p.bank,
      program: p.program,
      programChange: p.programChange,
      instruments: p.instruments,
      favorite: false,
      imported: source === "file",
      addedAt: Date.now(),
      sf2Fingerprint: fingerprint,
    }));

    this.banks = [bank, ...this.banks.filter((b) => b.id !== id)];
    this.items = [...this.items, ...items];
    this.persist();
    return { bank, items, presets: infos, persisted };
  }

  /**
   * Descarta instrumentos e documentos que não pertencem às partes ativas.
   * O binário persistido continua no IndexedDB; assim a próxima seleção não
   * perde a biblioteca, apenas refaz a análise sob demanda.
   */
  releaseUnused(keepInstrumentIds: Iterable<string>): { instruments: number; banks: number } {
    const keep = new Set(keepInstrumentIds);
    const releasedSf2 = new Set<string>();
    let instruments = 0;
    for (const [id] of this.instruments) {
      if (keep.has(id)) continue;
      const item = this.get(id);
      this.instruments.delete(id);
      instruments++;
      if (item?.sf2Id) releasedSf2.add(item.sf2Id);
    }

    const inUseSf2 = new Set<string>();
    for (const id of keep) {
      const item = this.get(id);
      if (item?.sf2Id) inUseSf2.add(item.sf2Id);
    }
    for (const [id] of this.loading) {
      const libraryItem = this.get(id);
      if (libraryItem?.sf2Id) inUseSf2.add(libraryItem.sf2Id);
    }

    let banks = 0;
    const loadedSf2 = new Set([...releasedSf2, ...this.docs.keys(), ...this.pcmCaches.keys()]);
    for (const sf2Id of loadedSf2) {
      if (inUseSf2.has(sf2Id)) continue;
      // Sem IndexedDB não há como reconstruir o documento nesta sessão.
      // Mantemos esse caso em memória e o chamador já recebe persisted=false.
      if (this.bank(sf2Id)?.persisted === false) continue;
      this.docs.delete(sf2Id);
      this.pcmCaches.delete(sf2Id);
      this.sessionBytes.delete(sf2Id);
      banks++;
    }
    return { instruments, banks };
  }

  /** Espelho serializado da biblioteca para o shell nativo. */
  mirror(): string {
    return JSON.stringify({
      version: 1,
      items: this.items.filter((i) => i.source === "sf2" || i.favorite),
      banks: this.banks,
    } satisfies LibraryPersist);
  }

  /** Mescla metadados vindos do espelho nativo quando o armazenamento está vazio. */
  restoreMirror(json: string): number {
    let parsed: LibraryPersist;
    try {
      parsed = JSON.parse(json) as LibraryPersist;
    } catch {
      return 0;
    }
    if (!parsed || !Array.isArray(parsed.items)) return 0;
    const knownBanks = new Set(this.banks.map((b) => b.id));
    const restored = parsed.banks.filter((b) => !knownBanks.has(b.id));
    if (restored.length === 0) return 0;
    const restoredIds = new Set(restored.map((b) => b.id));
    this.banks = [...this.banks, ...restored];
    const knownItems = new Set(this.items.map((i) => i.id));
    const items = parsed.items.filter(
      (i) => i.sf2Id && restoredIds.has(i.sf2Id) && !knownItems.has(i.id),
    );
    this.items = [...this.items, ...items];
    this.persist();
    return restored.length;
  }

  // ------------------------------------------------------------------ exclusão

  async deleteItem(id: string): Promise<void> {
    const item = this.get(id);
    this.items = this.items.filter((i) => i.id !== id);
    this.instruments.delete(id);
    if (item?.sf2Id && !this.items.some((i) => i.sf2Id === item.sf2Id)) {
      await idbDelete(`sf2:${item.sf2Id}`);
      this.banks = this.banks.filter((b) => b.id !== item.sf2Id);
      this.docs.delete(item.sf2Id);
      this.pcmCaches.delete(item.sf2Id);
      this.sessionBytes.delete(item.sf2Id);
    }
    this.persist();
  }

  async deleteBank(sf2Id: string): Promise<void> {
    const ids = this.items.filter((i) => i.sf2Id === sf2Id).map((i) => i.id);
    for (const id of ids) await this.deleteItem(id);
    await idbDelete(`sf2:${sf2Id}`);
    this.banks = this.banks.filter((b) => b.id !== sf2Id);
    this.docs.delete(sf2Id);
    this.pcmCaches.delete(sf2Id);
    this.sessionBytes.delete(sf2Id);
    this.persist();
  }

  toggleFavorite(id: string): boolean {
    const item = this.get(id);
    if (!item) return false;
    item.favorite = !item.favorite;
    this.persist();
    return item.favorite;
  }

  bank(sf2Id: string): Sf2BankInfo | undefined {
    return this.banks.find((b) => b.id === sf2Id);
  }

  /** Instrumento correspondente a um Program Change (quando o banco tem). */
  findByProgram(sf2Id: string, program: number, bank = 0): LibraryItem | undefined {
    return this.items.find(
      (i) => i.sf2Id === sf2Id && i.program === program && (i.bank ?? 0) === bank,
    );
  }
}

/**
 * A ordem é intencional: "Synth Strings" deve ser STRINGS, "Synth Square"
 * deve ser LEAD e "Sweep Pad" deve ser PAD. A categoria é derivada do nome
 * real do preset/instrumento, sem renomear o item exibido ao músico.
 */
const CATEGORY_HINTS: [RegExp, SoundCategory][] = [
  [/piano|grand|upright|steinway/i, "PIANO"],
  [/rhodes|electric piano|tine|wurl|wurli|wurlitzer|(?:^|\s)e\.?p\b/i, "RHODES"],
  [/bell|chime|glocken|celesta|music\s*box|tubular/i, "BELL"],
  [/string|violin|viola|cello|ensemble|orchestr/i, "STRINGS"],
  [/lead|solo|glide|square|calliope|mono/i, "LEAD"],
  [/pad|choir|warm|atmos|new\s*age|sweep/i, "PAD"],
  [/synth|analog|saw|poly|fifths/i, "SYNTH"],
  [/bass|sub/i, "BASS"],
];

export function classifySoundCategory(name: string): SoundCategory {
  for (const [re, cat] of CATEGORY_HINTS) if (re.test(name)) return cat;
  return "OTHER";
}

function guessFromName(name: string): SoundCategory {
  return classifySoundCategory(name);
}
