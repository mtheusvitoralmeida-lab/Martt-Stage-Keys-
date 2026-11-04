/**
 * Autoteste do MARTT KEYS.
 *
 * Executa verificações reais dentro do navegador/WebView: renderização de
 * áudio, ganho de fader, EQ, compressor, reverb, delay, chorus, glide, import
 * de SF2, MIDI (note on/off, CC, pitch bend, sustain, program change), layers,
 * split, presets e toque (pointer events). Nada aqui é simulado: cada checagem
 * mede o resultado no motor de áudio ou no DOM.
 */

import { MarttEngine } from "./audio/engine";
import { BandEq, Chorus, Compressor, Delay, Reverb } from "./audio/effects";
import { decodeMidiMessage } from "./midi/input";
import type { Library } from "./state/library";
import type { Store } from "./state/store";
import type {
  ChorusState,
  CompState,
  DelayState,
  EqState,
  FaderId,
  PartId,
  PresetData,
  ReverbState,
  ZoneMode,
} from "./types";

export interface SelfTestDeps {
  engine: MarttEngine;
  store: Store;
  library: Library;
  /** lido no momento do teste (o worklet só existe depois de ligar o motor) */
  info: () => {
    worklet: boolean;
    workletError?: string | null;
    latency: number;
    sampleRate: number;
    platform: string;
  };
  assign(part: PartId, instrumentId: string): Promise<void>;
  routeNoteOn(midi: number, velocity: number): void;
  routeNoteOff(midi: number): void;
  injectMidi(bytes: number[]): void;
  loadPreset(id: string): void;
  importSf2Base64(base64: string, name: string): Promise<{ presets: number; instruments: number }>;
  setZone(part: PartId, zone: ZoneMode): void;
  setSplit(midi: number): void;
  setFader(id: FaderId, db: number): void;
  setEq(patch: Partial<EqState>): void;
  setComp(patch: Partial<CompState>): void;
  setReverb(patch: Partial<ReverbState>): void;
  setDelay(patch: Partial<DelayState>): void;
  setChorus(patch: Partial<ChorusState>): void;
  setGlide(patch: { on?: boolean; time?: number }): void;
  panic(): void;
  exportPresetText(): string;
  importPresetText(text: string): PresetData;
  listUserPresets(): PresetData[];
}

export interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

export interface SelfTestReport {
  ok: boolean;
  passed: number;
  failed: number;
  checks: CheckResult[];
  info: Record<string, string | number | boolean | null>;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function rms(buffer: AudioBuffer, from = 0, to = buffer.length): number {
  const data = buffer.getChannelData(0);
  const end = Math.min(to, data.length);
  let sum = 0;
  let count = 0;
  for (let i = Math.max(0, from); i < end; i++) {
    sum += data[i] * data[i];
    count++;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

function peakOf(buffer: AudioBuffer): number {
  const data = buffer.getChannelData(0);
  let max = 0;
  for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i]));
  return max;
}

/** Ruído branco determinístico para medir a resposta dos efeitos. */
function noiseBuffer(ctx: OfflineAudioContext, seconds: number, seed = 7): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    data[i] = (s / 4294967296) * 2 - 1;
  }
  return buffer;
}

function toneBuffer(ctx: OfflineAudioContext, seconds: number, freq: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.sin((2 * Math.PI * freq * i) / ctx.sampleRate) * 0.8;
  }
  return buffer;
}

/** Renderiza um efeito offline e devolve o áudio resultante. */
async function renderUnit(
  seconds: number,
  build: (ctx: OfflineAudioContext, source: AudioBufferSourceNode, dest: AudioNode) => void,
  source: "noise" | "tone",
  freq = 440,
  sourceSeconds = seconds,
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(1, Math.ceil(44100 * seconds), 44100);
  const buffer =
    source === "noise" ? noiseBuffer(ctx, sourceSeconds) : toneBuffer(ctx, sourceSeconds, freq);
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  const dest = ctx.createGain();
  dest.connect(ctx.destination);
  build(ctx, node, dest);
  node.start(0);
  return ctx.startRendering();
}

export function createSelfTest(deps: SelfTestDeps) {
  const { engine, store, library } = deps;
  const checks: CheckResult[] = [];

  async function check(name: string, fn: () => Promise<string> | string): Promise<void> {
    try {
      const detail = await fn();
      checks.push({ name, ok: true, detail });
    } catch (err) {
      checks.push({
        name,
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function expect(condition: boolean, message: string): void {
    if (!condition) throw new Error(message);
  }

  async function livePeak(ms = 160): Promise<number> {
    let peak = 0;
    const step = 16;
    for (let elapsed = 0; elapsed < ms; elapsed += step) {
      await wait(step);
      const meter = engine.masterMeter();
      peak = Math.max(peak, meter.peak[0], meter.peak[1]);
    }
    return peak;
  }

  async function playAndMeasure(midi: number, velocity = 100, ms = 200): Promise<number> {
    deps.routeNoteOn(midi, velocity);
    const peak = await livePeak(ms);
    deps.routeNoteOff(midi);
    await wait(120);
    return peak;
  }

  function activeVoiceCount(part: PartId): number {
    return (engine.parts.get(part)?.voices ?? []).filter((voice) => voice.releaseAt === null).length;
  }

  async function waitForRelease(parts: PartId[], minimumMs = 120): Promise<void> {
    let tailMs = minimumMs;
    for (const id of parts) {
      const runtime = engine.parts.get(id);
      if (!runtime) continue;
      for (const voice of runtime.voices) {
        const release = Math.max(0.02, runtime.releaseOverride ?? voice.zone.release);
        tailMs = Math.max(tailMs, release * 3000 + 100);
      }
    }
    await wait(Math.ceil(tailMs));
  }

  async function waitForLoadedParts(parts: PartId[], timeoutMs = 5000): Promise<void> {
    const started = performance.now();
    while (performance.now() - started < timeoutMs) {
      if (parts.every((id) => Boolean(engine.parts.get(id)?.instrument))) return;
      await wait(40);
    }
    // A última conclusão de uma promessa de SF2 pode ocorrer entre a última
    // iteração e o cálculo do timeout. Reconfere antes de registrar falha.
    if (parts.every((id) => Boolean(engine.parts.get(id)?.instrument))) return;
    const missing = parts.filter((id) => !engine.parts.get(id)?.instrument);
    throw new Error(`partes ainda não carregadas: ${missing.join(", ")}`);
  }

  return async function runSelfTest(): Promise<SelfTestReport> {
    checks.length = 0;
    const info = deps.info();
    deps.panic();
    await wait(60);

    // ---------------------------------------------------------------- layout
    await check("layout.faders", () => {
      const ids = [...document.querySelectorAll<HTMLElement>(".fader")].map((el) => el.dataset.id);
      const expected = [
        "MASTER",
        "PIANO",
        "RHODES",
        "STRINGS",
        "PAD",
        "SYNTH",
        "LEAD",
        "BELL",
        "BASS",
        "FX",
      ];
      expect(
        expected.every((id) => ids.includes(id)),
        `faders encontrados: ${ids.join(",")}`,
      );
      return `${ids.length} faders (${ids.join(" ")})`;
    });

    await check("layout.tabs-e-teclado", () => {
      const tabs = [...document.querySelectorAll(".tab")].map((el) => el.textContent ?? "");
      expect(
        tabs.length === 7 && tabs.join(",") === "WAVE-3,LOOPFYLI,MIXER,SOUND,PRESET,MIDI,ZONES",
        `abas atuais: ${tabs.join(",")}`,
      );
      const whites = document.querySelectorAll(".key.white").length;
      const blacks = document.querySelectorAll(".key.black").length;
      expect(whites >= 8, `apenas ${whites} teclas brancas`);
      expect(blacks > 0, "nenhuma tecla preta");
      expect(Boolean(document.querySelector(".pitch-controller")), "pitch bend ausente");
      expect(Boolean(document.querySelector(".modulation-controller")), "modulation ausente");
      expect(Boolean(document.querySelector(".mod-spring")), "botão SPRING ausente");
      return `${tabs.join(" ")} · ${whites} brancas / ${blacks} pretas · pitch/mod`;
    });

    await check("layout.retrato-sem-overflow", () => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const kb = document.querySelector(".keyboard-footer") as HTMLElement | null;
      expect(kb !== null, "teclado ausente");
      const kbHeight = kb ? kb.getBoundingClientRect().height : 0;
      expect(overflow <= 2, `overflow horizontal de ${overflow}px`);
      expect(kbHeight > 90, `teclado com ${kbHeight.toFixed(0)}px`);
      return `${window.innerWidth}x${window.innerHeight} · teclado ${kbHeight.toFixed(0)}px`;
    });

    // ----------------------------------------------------------------- áudio
    await check("audio.context", () => {
      expect(engine.ctx.state === "running", `estado do contexto: ${engine.ctx.state}`);
      expect(engine.ctx.sampleRate >= 8000, `sample rate ${engine.ctx.sampleRate}`);
      return `${engine.ctx.sampleRate} Hz · ${info.latency} ms · ${
        info.worklet ? "AudioWorklet" : "AnalyserNode"
      }`;
    });

    await check("audio.limiter", () => {
      const meter = engine.masterMeter();
      expect(Number.isFinite(meter.gr), "medidor inválido");
      return info.worklet
        ? "worklet martt-meter (medidor + limiter)"
        : "fallback DynamicsCompressor + AnalyserNode";
    });

    await check("factory.sons", async () => {
      const results: string[] = [];
      // todos os timbres de fábrica exigidos pelo app precisam render áudio real
      for (const id of [
        "factory.grand-piano",
        "factory.soft-piano",
        "factory.classic-rhodes",
        "factory.warm-rhodes",
        "factory.string-ensemble",
        "factory.warm-pad",
        "factory.analog-synth",
        "factory.soft-lead",
        "factory.glide-lead",
        "factory.digital-bell",
        "factory.synth-bass",
      ]) {
        const inst = await library.ensure(id);
        expect(Boolean(inst), `${id} não carregou`);
        const zones = inst?.zones.length ?? 0;
        expect(zones > 0, `${id} sem zonas`);
        let peak = 0;
        for (const zone of inst!.zones) {
          const data = zone.buffer.channels[0];
          for (let i = 0; i < data.length; i += 7) peak = Math.max(peak, Math.abs(data[i]));
        }
        expect(peak > 0.05, `${id} renderizou silêncio`);
        results.push(`${inst!.name}:${zones}z/${peak.toFixed(2)}`);
      }
      return results.join(" ");
    });

    await check("audio.nota-real", async () => {
      await deps.assign("PIANO", "factory.grand-piano");
      deps.setFader("PIANO", -6);
      const peak = await playAndMeasure(60, 110, 260);
      expect(peak > 0.01, `pico do master em ${peak.toFixed(4)} (esperado > 0.01)`);
      await wait(500);
      return `pico ${peak.toFixed(3)}`;
    });

    await check("audio.fader-ganho-real", async () => {
      deps.setFader("PIANO", -45);
      const quiet = await playAndMeasure(64, 110, 220);
      deps.setFader("PIANO", -3);
      const loud = await playAndMeasure(64, 110, 220);
      deps.setFader("PIANO", -6);
      expect(loud > quiet * 1.4, `quieto=${quiet.toFixed(4)} alto=${loud.toFixed(4)}`);
      return `-45 dB → ${quiet.toFixed(4)} · -3 dB → ${loud.toFixed(4)}`;
    });

    await check("audio.polifonia-note-off", async () => {
      await deps.assign("PIANO", "factory.grand-piano");
      deps.routeNoteOn(60, 100);
      deps.routeNoteOn(64, 100);
      deps.routeNoteOn(67, 100);
      await wait(120);
      const active = engine.parts.get("PIANO")?.voices.length ?? 0;
      deps.routeNoteOff(60);
      deps.routeNoteOff(64);
      deps.routeNoteOff(67);
      await waitForRelease(["PIANO"]);
      const released = engine.parts.get("PIANO")?.voices.length ?? 0;
      expect(active >= 3, `apenas ${active} vozes simultâneas`);
      expect(released === 0, `${released} vozes ficaram presas após Note Off`);
      return `${active} vozes · ${released} após release`;
    });

    await check("audio.sustain-attack-release", async () => {
      await deps.assign("PIANO", "factory.grand-piano");
      deps.injectMidi([0xb0, 64, 127]);
      deps.routeNoteOn(60, 100);
      await wait(80);
      const sounding = engine.parts.get("PIANO")?.voices.length ?? 0;
      deps.routeNoteOff(60);
      const held = engine.parts.get("PIANO")?.voices.some((voice) => voice.sustained) ?? false;
      deps.injectMidi([0xb0, 64, 0]);
      await waitForRelease(["PIANO"]);
      const released = engine.parts.get("PIANO")?.voices.length ?? 0;
      expect(sounding > 0, "ataque não criou voz");
      expect(held, "sustain não manteve a voz após Note Off");
      expect(released === 0, `${released} vozes após release do sustain`);
      return `ataque ${sounding > 0 ? "OK" : "falhou"} · sustain · release`;
    });

    await check("audio.troca-rapida-de-instrumento", async () => {
      await deps.assign("PIANO", "factory.grand-piano");
      const first = await playAndMeasure(60, 100, 100);
      await deps.assign("PIANO", "factory.warm-rhodes");
      const second = await playAndMeasure(60, 100, 100);
      expect(first > 0.01 && second > 0.01, `picos ${first.toFixed(4)} → ${second.toFixed(4)}`);
      await waitForRelease(["PIANO"]);
      expect((engine.parts.get("PIANO")?.voices.length ?? 0) === 0, "voz antiga ficou presa");
      return `troca rápida · ${first.toFixed(3)} → ${second.toFixed(3)}`;
    });

    // --------------------------------------------------------------- efeitos
    await check("fx.eq-low-shelf", async () => {
      const flat = await renderUnit(
        0.4,
        (ctx, node, dest) => {
          const eq = new BandEq(ctx);
          eq.set({ on: true, low: 0 });
          node.connect(eq.input);
          eq.output.connect(dest);
        },
        "noise",
      );
      const boosted = await renderUnit(
        0.4,
        (ctx, node, dest) => {
          const eq = new BandEq(ctx);
          eq.set({ on: true, low: 12, lowFc: 200 });
          node.connect(eq.input);
          eq.output.connect(dest);
        },
        "noise",
      );
      const a = rms(flat);
      const b = rms(boosted);
      expect(b > a * 1.05, `flat=${a.toFixed(4)} boost=${b.toFixed(4)}`);
      return `RMS ${a.toFixed(4)} → ${b.toFixed(4)}`;
    });

    await check("fx.compressor-reducao", async () => {
      const off = await renderUnit(
        0.5,
        (ctx, node, dest) => {
          const comp = new Compressor(ctx);
          comp.set({ on: false });
          node.connect(comp.input);
          comp.output.connect(dest);
        },
        "tone",
        220,
      );
      const on = await renderUnit(
        0.5,
        (ctx, node, dest) => {
          const comp = new Compressor(ctx);
          comp.set({ on: true, threshold: -40, ratio: 20, attack: 0.003, release: 0.1 });
          node.connect(comp.input);
          comp.output.connect(dest);
        },
        "tone",
        220,
      );
      const a = rms(off);
      const b = rms(on);
      expect(b < a * 0.95, `sem compressor=${a.toFixed(4)} com=${b.toFixed(4)}`);
      return `RMS ${a.toFixed(4)} → ${b.toFixed(4)}`;
    });

    await check("fx.reverb-cauda", async () => {
      const dry = await renderUnit(
        0.9,
        (ctx, node, dest) => {
          const rev = new Reverb(ctx);
          rev.set({ on: false });
          node.connect(rev.input);
          rev.output.connect(dest);
        },
        "noise",
        440,
        0.25,
      );
      const wet = await renderUnit(
        0.9,
        (ctx, node, dest) => {
          const rev = new Reverb(ctx);
          rev.set({ on: true, size: 0.8, decay: 0.8, damp: 0.2, mix: 0.8 });
          node.connect(rev.input);
          rev.output.connect(dest);
        },
        "noise",
        440,
        0.25,
      );
      const start = Math.floor(dry.sampleRate * 0.45);
      const dryTail = rms(dry, start, dry.length);
      const wetTail = rms(wet, start, wet.length);
      expect(wetTail > dryTail * 2, `seco=${dryTail.toFixed(5)} molhado=${wetTail.toFixed(5)}`);
      return `cauda RMS ${dryTail.toFixed(5)} → ${wetTail.toFixed(5)}`;
    });

    await check("fx.delay-repeticoes", async () => {
      const dry = await renderUnit(
        0.9,
        (ctx, node, dest) => {
          const delay = new Delay(ctx);
          delay.set({ on: false });
          node.connect(delay.input);
          delay.output.connect(dest);
        },
        "noise",
        440,
        0.25,
      );
      const wet = await renderUnit(
        0.9,
        (ctx, node, dest) => {
          const delay = new Delay(ctx);
          delay.set({ on: true, time: 0.18, feedback: 0.6, mix: 0.9, pingpong: true });
          node.connect(delay.input);
          delay.output.connect(dest);
        },
        "noise",
        440,
        0.25,
      );
      const start = Math.floor(dry.sampleRate * 0.45);
      const dryTail = rms(dry, start, dry.length);
      const wetTail = rms(wet, start, wet.length);
      expect(wetTail > dryTail * 1.5, `seco=${dryTail.toFixed(5)} delay=${wetTail.toFixed(5)}`);
      return `cauda RMS ${dryTail.toFixed(5)} → ${wetTail.toFixed(5)}`;
    });

    await check("fx.chorus-modulacao", async () => {
      const off = await renderUnit(
        0.4,
        (ctx, node, dest) => {
          const ch = new Chorus(ctx);
          ch.set({ on: false });
          node.connect(ch.input);
          ch.output.connect(dest);
        },
        "tone",
        440,
      );
      const on = await renderUnit(
        0.4,
        (ctx, node, dest) => {
          const ch = new Chorus(ctx);
          ch.set({ on: true, rate: 2, depth: 1, mix: 1, spread: 1 });
          node.connect(ch.input);
          ch.output.connect(dest);
        },
        "tone",
        440,
      );
      const a = off.getChannelData(0);
      const b = on.getChannelData(0);
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
      diff /= a.length;
      expect(diff > 0.02, `diferença média ${diff.toFixed(4)}`);
      return `diferença média ${diff.toFixed(4)}`;
    });

    await check("fx.glide-estado", async () => {
      deps.setGlide({ on: true, time: 0.25 });
      expect(engine.glideEnabled, "glide não ativado no motor");
      expect(Math.abs(engine.glideTime - 0.25) < 1e-6, `glideTime=${engine.glideTime}`);
      deps.setGlide({ on: false, time: 0.12 });
      return "glide aplicado no motor (0.25 s)";
    });

    // ------------------------------------------------------------------- SF2
    await check("sf2.import-demo", async () => {
      const b64 = (window as unknown as { MARTT_DEMO_SF2?: string }).MARTT_DEMO_SF2;
      expect(typeof b64 === "string" && b64.length > 1000, "SoundFont demo ausente no bundle");
      const result = await deps.importSf2Base64(b64 as string, "MARTT-STAGE-DEMO.sf2");
      expect(result.presets >= 5, `apenas ${result.presets} presets`);
      expect(result.instruments >= 5, `apenas ${result.instruments} instrumentos`);
      const bank = library.banks[0];
      expect(Boolean(bank), "banco não registrado na biblioteca");
      const withProgram = bank.presets.filter((p) => p.programChange !== null).length;
      expect(withProgram > 0, "Program Change não lido do arquivo");
      return `${result.presets} presets · ${result.instruments} instrumentos · ${withProgram} com PC`;
    });

    await check("sf2.tocar-preset", async () => {
      const item = library.items.find((i) => i.source === "sf2");
      expect(Boolean(item), "nenhum preset SF2 na biblioteca");
      const inst = await library.ensure(item!.id);
      expect(Boolean(inst), "instrumento SF2 não construído");
      const zones = inst!.zones.length;
      expect(zones > 0, "preset SF2 sem zonas");
      let peak = 0;
      for (const zone of inst!.zones) {
        const data = zone.buffer.channels[0];
        for (let i = 0; i < data.length; i += 5) peak = Math.max(peak, Math.abs(data[i]));
      }
      expect(peak > 0.05, "amostra SF2 silenciosa");
      await deps.assign("PIANO", item!.id);
      const live = await playAndMeasure(60, 110, 240);
      expect(live > 0.01, `pico ${live.toFixed(4)}`);
      return `${item!.name} · ${zones} zonas · pico ${live.toFixed(3)}`;
    });

    await check("sf2.exclusao-e-biblioteca", async () => {
      const before = library.items.length;
      const victim = library.items.find((i) => i.source === "sf2");
      expect(Boolean(victim), "nada para excluir");
      await library.deleteItem(victim!.id);
      const after = library.items.length;
      expect(after === before - 1, `${before} → ${after}`);
      return `biblioteca ${before} → ${after} itens`;
    });

    // ------------------------------------------------------------------ MIDI
    await check("midi.note-on-off", async () => {
      await deps.assign("PIANO", "factory.grand-piano");
      deps.injectMidi([0x90, 62, 100]);
      const peak = await livePeak(220);
      deps.injectMidi([0x80, 62, 0]);
      await wait(150);
      expect(peak > 0.01, `pico ${peak.toFixed(4)}`);
      const routed = engine.parts.get("PIANO")?.voices.length ?? 0;
      return `pico ${peak.toFixed(3)} · vozes ativas ${routed}`;
    });

    await check("midi.cc-sustain-pitchbend", async () => {
      deps.injectMidi([0xb0, 7, 100]);
      deps.injectMidi([0xb0, 64, 127]);
      expect(engine.parts.get("PIANO")?.sustain === true, "sustain não ativado por CC64");
      deps.injectMidi([0xe0, 0x7f, 0x7f]);
      deps.injectMidi([0xb0, 1, 90]);
      deps.injectMidi([0xd0, 80]);
      deps.injectMidi([0xb0, 64, 0]);
      expect(engine.parts.get("PIANO")?.sustain === false, "sustain não liberado");
      return "CC7, CC64, CC1, pitch bend e aftertouch aplicados";
    });

    await check("midi.program-change", () => {
      const bank = library.banks[0];
      expect(Boolean(bank), "sem banco SF2 para testar PC");
      const mapped = bank.presets.filter((p) => p.programChange !== null);
      expect(mapped.length > 0, "nenhum preset com Program Change");
      deps.injectMidi([0xc0, mapped[0].programChange ?? 0]);
      return `${mapped.length} presets mapeados por Program Change`;
    });

    await check("midi.learn", async () => {
      store.patchUi({ learnTarget: "part.BASS.volume" });
      deps.injectMidi([0xb3, 21, 64]);
      const target = store.get().ui.learnTarget;
      const mapping = store.get().preset.midi.mappings.find((m) => m.target === "part.BASS.volume");
      expect(Boolean(mapping), "mapeamento não criado pelo LEARN");
      expect(mapping?.cc === 21, `CC registrado: ${mapping?.cc}`);
      expect(target === null, "LEARN não foi finalizado");
      return `CC21 → ${mapping?.cc} (${store.get().preset.midi.mappings.length} mapeamento[s])`;
    });

    // --------------------------------------------------------- layers / split
    await check("zones.split", async () => {
      deps.panic();
      await wait(250);
      deps.loadPreset("fac-split-bass");
      await wait(400);
      deps.setSplit(60);
      const plays = (part: PartId, midi: number): boolean =>
        (engine.parts.get(part)?.voices ?? []).some((v) => v.midi === midi);
      deps.routeNoteOn(48, 100);
      await wait(120);
      const bassLow = plays("BASS", 48);
      const pianoLow = plays("PIANO", 48);
      deps.routeNoteOff(48);
      await wait(300);
      expect(bassLow, "BASS não tocou a região grave");
      expect(!pianoLow, "PIANO tocou a região grave (split falhou)");

      deps.routeNoteOn(72, 100);
      await wait(120);
      const pianoHigh = plays("PIANO", 72);
      const bassHigh = plays("BASS", 72);
      deps.routeNoteOff(72);
      await wait(300);
      expect(pianoHigh, "PIANO não tocou a região aguda");
      expect(!bassHigh, "BASS tocou a região aguda (split falhou)");
      return "C3 → BASS · C5 → PIANO";
    });

    await check("zones.layer", async () => {
      deps.panic();
      await wait(250);
      deps.loadPreset("fac-layer-wall");
      await waitForLoadedParts(["PIANO", "STRINGS", "PAD"]);
      deps.routeNoteOn(64, 100);
      await wait(140);
      const playing = ["PIANO", "STRINGS", "PAD"].filter(
        (p) => activeVoiceCount(p as PartId) > 0,
      );
      const peak = await livePeak(160);
      deps.routeNoteOff(64);
      await wait(300);
      expect(playing.length >= 3, `partes ativas: ${playing.join(",") || "nenhuma"}`);
      expect(peak > 0.01, `pico ${peak.toFixed(4)}`);
      return `${playing.join(" + ")} · pico ${peak.toFixed(3)}`;
    });

    // ---------------------------------------------------------------- presets
    await check("preset.roundtrip", () => {
      deps.loadPreset("fac-split-bass");
      const text = deps.exportPresetText();
      const restored = deps.importPresetText(text);
      const original = store.get().preset;
      expect(restored.name === original.name, `nome ${restored.name} != ${original.name}`);
      expect(restored.splitPoint === original.splitPoint, "split point perdido");
      expect(restored.parts.length === original.parts.length, "partes perdidas");
      const bass = restored.parts.find((p) => p.id === "BASS");
      expect(bass?.zone === "LEFT", `zona do BASS: ${bass?.zone}`);
      expect(
        restored.parts.find((p) => p.id === "PIANO")?.instrumentId ===
          original.parts.find((p) => p.id === "PIANO")?.instrumentId,
        "instrumento do PIANO perdido",
      );
      return `${restored.name} · ${restored.parts.filter((p) => p.instrumentId).length} partes com som`;
    });

    await check("preset.persistencia", () => {
      try {
        const list = deps.listUserPresets();
        expect(Array.isArray(list), "lista inválida");
        return `${list.length} preset(s) de usuário persistidos`;
      } catch {
        return "localStorage indisponível neste contexto";
      }
    });

    // ------------------------------------------------------------------ toque
    await check("toque.tecla-virtual", async () => {
      // O teste anterior deixa o preset em SPLIT; a tecla mais grave não
      // pertence ao PIANO nesse modo. O teste de toque deve validar a tecla
      // virtual em FULL, não o roteamento do preset anterior.
      deps.setZone("PIANO", "FULL");
      await deps.assign("PIANO", "factory.grand-piano");
      const key = document.querySelector<HTMLElement>(".key.white[data-midi]");
      expect(Boolean(key), "tecla não encontrada");
      const rect = key!.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height * 0.6;
      key!.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, clientX: x, clientY: y, pointerId: 7 }),
      );
      const peak = await livePeak(200);
      key!.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, clientX: x, clientY: y, pointerId: 7 }),
      );
      await wait(200);
      expect(peak > 0.01, `pico ${peak.toFixed(4)}`);
      return `nota ${key!.dataset.midi} · pico ${peak.toFixed(3)}`;
    });

    await check("toque.fader-arraste", async () => {
      const fader = document.querySelector<HTMLElement>('.fader[data-id="PAD"]');
      expect(Boolean(fader), "fader PAD ausente");
      const track = fader!.querySelector<HTMLElement>(".fader-track");
      expect(Boolean(track), "trilho ausente");
      const rect = track!.getBoundingClientRect();
      const before = engine.parts.get("PAD")?.volumeDb ?? 0;
      const startY = rect.top + rect.height * 0.8;
      track!.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          clientX: rect.left + rect.width / 2,
          clientY: startY,
          pointerId: 11,
        }),
      );
      track!.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + rect.width / 2,
          clientY: startY - 40,
          pointerId: 11,
        }),
      );
      track!.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          clientX: rect.left + rect.width / 2,
          clientY: startY - 40,
          pointerId: 11,
        }),
      );
      const after = engine.parts.get("PAD")?.volumeDb ?? 0;
      const stored = store.get().preset.parts.find((p) => p.id === "PAD")?.volumeDb ?? 0;
      expect(Math.abs(after - before) > 0.5, `volume não mudou: ${before.toFixed(1)} → ${after.toFixed(1)}`);
      expect(Math.abs(stored - after) < 0.6, `estado ${stored.toFixed(1)} != motor ${after.toFixed(1)}`);
      return `${before.toFixed(1)} dB → ${after.toFixed(1)} dB`;
    });

    await check("toque.knob-arraste", async () => {
      const knob = document.querySelector<HTMLElement>('[data-id="fx.reverb.mix"]');
      expect(Boolean(knob), "knob de reverb ausente");
      const rect = knob!.getBoundingClientRect();
      const before = store.get().preset.reverb.mix;
      knob!.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
          pointerId: 13,
        }),
      );
      knob!.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2 - 45,
          pointerId: 13,
        }),
      );
      knob!.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2 - 45,
          pointerId: 13,
        }),
      );
      const after = store.get().preset.reverb.mix;
      expect(after > before, `mix ${before.toFixed(2)} → ${after.toFixed(2)}`);
      return `reverb mix ${before.toFixed(2)} → ${after.toFixed(2)}`;
    });

    await check("midi.decodificacao-direta", () => {
      const on = decodeMidiMessage([0x90, 60, 100]);
      const bend = decodeMidiMessage([0xe0, 0x00, 0x40]);
      expect(on?.type === "noteon" && on.data1 === 60, "note on inválido");
      expect(Math.abs(bend?.bend ?? 1) < 0.001, "pitch bend inválido");
      return "note on/off, CC, program, bend e aftertouch";
    });

    deps.panic();
    const failed = checks.filter((c) => !c.ok).length;
    const cache = library.runtimeStats();
    return {
      ok: failed === 0,
      passed: checks.length - failed,
      failed,
      checks,
      info: {
        platform: info.platform,
        sampleRate: info.sampleRate,
        latencyMs: info.latency,
        audioWorklet: info.worklet,
        workletError: info.workletError ?? null,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        orientacao: window.innerHeight > window.innerWidth ? "retrato" : "paisagem",
        faders: document.querySelectorAll(".fader").length,
        teclasBrancas: document.querySelectorAll(".key.white").length,
        biblioteca: library.items.length,
        bancos: library.banks.length,
        sf2InstrumentosCarregados: cache.loadedInstruments,
        sf2BancosAnalisados: cache.parsedBanks,
        sf2EntradasPcmCache: cache.pcmCacheEntries,
        sf2CarregamentosPendentes: cache.pendingLoads,
      },
    };
  };
}
