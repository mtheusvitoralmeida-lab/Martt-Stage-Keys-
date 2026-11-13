/**
 * Camada MIDI (Web MIDI API): detecção de dispositivos, decodificação de
 * mensagens, monitor ao vivo e MIDI LEARN. O decodificador é uma função pura,
 * portanto verificável fora do navegador.
 */

export type MidiMessageType =
  | "noteon"
  | "noteoff"
  | "poly-aft"
  | "cc"
  | "program"
  | "chan-aft"
  | "pitchbend"
  | "clock"
  | "sysex"
  | "unknown";

export interface MidiEvent {
  type: MidiMessageType;
  channel: number;
  /** nota, número do CC, programa, etc. */
  data1: number;
  /** velocity, valor do CC, pressão, etc. */
  data2: number;
  /** pitch bend normalizado -1..1 */
  bend: number;
  raw: number[];
  timestamp: number;
}

export interface MidiMonitorEntry extends MidiEvent {
  id: number;
  device: string;
  text: string;
}

const CC_NAMES: Record<number, string> = {
  0: "BANK MSB",
  1: "MOD",
  2: "BREATH",
  4: "FOOT",
  5: "PORTAMENTO TIME",
  6: "DATA ENTRY",
  7: "VOLUME",
  10: "PAN",
  11: "EXPRESSION",
  32: "BANK LSB",
  64: "SUSTAIN",
  65: "PORTAMENTO",
  66: "SOSTENUTO",
  67: "SOFT",
  71: "RESONANCE",
  74: "CUTOFF",
  91: "REVERB SEND",
  93: "CHORUS SEND",
  120: "ALL SOUND OFF",
  121: "RESET ALL",
  123: "ALL NOTES OFF",
};

export function ccName(cc: number): string {
  return CC_NAMES[cc] ?? `CC${cc}`;
}

/** Decodifica bytes MIDI crus (função pura). */
export function decodeMidiMessage(data: Uint8Array | number[], time = 0): MidiEvent | null {
  const bytes = Array.from(data);
  if (bytes.length === 0) return null;
  const status = bytes[0];
  if (status >= 0xf8) {
    return {
      type: "clock",
      channel: -1,
      data1: status,
      data2: 0,
      bend: 0,
      raw: bytes,
      timestamp: time,
    };
  }
  if (status === 0xf0) {
    return {
      type: "sysex",
      channel: -1,
      data1: 0,
      data2: bytes.length,
      bend: 0,
      raw: bytes,
      timestamp: time,
    };
  }
  const type = status & 0xf0;
  const channel = status & 0x0f;
  const d1 = bytes[1] ?? 0;
  const d2 = bytes[2] ?? 0;
  switch (type) {
    case 0x80:
      return {
        type: "noteoff",
        channel,
        data1: d1,
        data2: d2,
        bend: 0,
        raw: bytes,
        timestamp: time,
      };
    case 0x90:
      return {
        type: d2 === 0 ? "noteoff" : "noteon",
        channel,
        data1: d1,
        data2: d2,
        bend: 0,
        raw: bytes,
        timestamp: time,
      };
    case 0xa0:
      return {
        type: "poly-aft",
        channel,
        data1: d1,
        data2: d2,
        bend: 0,
        raw: bytes,
        timestamp: time,
      };
    case 0xb0:
      return {
        type: "cc",
        channel,
        data1: d1,
        data2: d2,
        bend: 0,
        raw: bytes,
        timestamp: time,
      };
    case 0xc0:
      return {
        type: "program",
        channel,
        data1: d1,
        data2: 0,
        bend: 0,
        raw: bytes,
        timestamp: time,
      };
    case 0xd0:
      return {
        type: "chan-aft",
        channel,
        data1: d1,
        data2: 0,
        bend: 0,
        raw: bytes,
        timestamp: time,
      };
    case 0xe0: {
      const value = (d1 & 0x7f) | ((d2 & 0x7f) << 7);
      return {
        type: "pitchbend",
        channel,
        data1: d1,
        data2: d2,
        bend: (value - 8192) / 8192,
        raw: bytes,
        timestamp: time,
      };
    }
    default:
      return {
        type: "unknown",
        channel,
        data1: d1,
        data2: d2,
        bend: 0,
        raw: bytes,
        timestamp: time,
      };
  }
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function noteName(midi: number): string {
  const n = ((midi % 12) + 12) % 12;
  return `${NOTE_NAMES[n]}${Math.floor(midi / 12) - 1}`;
}

export function formatMidiEvent(ev: MidiEvent): string {
  const ch = ev.channel >= 0 ? `ch${ev.channel + 1}` : "sys";
  switch (ev.type) {
    case "noteon":
      return `${ch} NOTE ON  ${noteName(ev.data1)}  vel ${ev.data2}`;
    case "noteoff":
      return `${ch} NOTE OFF ${noteName(ev.data1)}  vel ${ev.data2}`;
    case "cc":
      return `${ch} CC ${ccName(ev.data1)}  val ${ev.data2}`;
    case "program":
      return `${ch} PROGRAM  ${ev.data1 + 1}`;
    case "pitchbend":
      return `${ch} PITCH BEND ${ev.bend >= 0 ? "+" : ""}${(ev.bend * 100).toFixed(1)}%`;
    case "chan-aft":
      return `${ch} AFTERTOUCH ${ev.data1}`;
    case "poly-aft":
      return `${ch} POLY AFTERTOUCH ${noteName(ev.data1)} ${ev.data2}`;
    case "clock":
      return `CLOCK 0x${ev.data1.toString(16).toUpperCase()}`;
    case "sysex":
      return `SYSEX ${ev.data2} bytes`;
    default:
      return `${ch} ${ev.raw.map((b) => b.toString(16).padStart(2, "0")).join(" ")}`;
  }
}

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  connected: boolean;
}

export interface MidiHandler {
  onEvent?: (ev: MidiEvent, deviceName: string) => void;
  onDevices?: (devices: MidiDeviceInfo[]) => void;
  onState?: (state: { available: boolean; error: string | null; sysex: boolean }) => void;
}

/** Controlador de entrada MIDI (Web MIDI API). */
export class MidiInput {
  private access: MIDIAccess | null = null;
  private initPromise: Promise<boolean> | null = null;
  private devices: MidiDeviceInfo[] = [];
  private boundInputs = new Map<string, MIDIInput>();
  available = false;
  error: string | null = null;
  sysexEnabled = false;

  constructor(private readonly handler: MidiHandler) {}

  async init(requestSysex = false): Promise<boolean> {
    if (this.access) return true;
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.initialize(requestSysex);
    const result = await this.initPromise;
    this.initPromise = null;
    return result;
  }

  private async initialize(requestSysex: boolean): Promise<boolean> {
    const nav = navigator as Navigator & { requestMIDIAccess?: (o?: MIDIOptions) => Promise<MIDIAccess> };
    if (!nav.requestMIDIAccess) {
      this.available = false;
      this.error = "Web MIDI indisponível nesta plataforma";
      this.handler.onState?.({ available: false, error: this.error, sysex: false });
      return false;
    }
    try {
      this.access = await nav.requestMIDIAccess({ sysex: requestSysex });
      this.available = true;
      this.sysexEnabled = requestSysex;
      this.error = null;
      this.access.onstatechange = () => this.refresh();
      this.refresh();
      this.handler.onState?.({ available: true, error: null, sysex: requestSysex });
      return true;
    } catch (err) {
      this.available = false;
      this.error =
        err instanceof Error && err.name === "SecurityError"
          ? "Permissão de MIDI negada pelo navegador"
          : "Não foi possível acessar o MIDI";
      this.handler.onState?.({ available: false, error: this.error, sysex: false });
      return false;
    }
  }

  private refresh(): void {
    if (!this.access) return;
    const list: MidiDeviceInfo[] = [];
    const currentIds = new Set<string>();
    this.access.inputs.forEach((input) => {
      currentIds.add(input.id);
      list.push({
        id: input.id,
        name: input.name ?? "Dispositivo MIDI",
        manufacturer: input.manufacturer ?? "",
        connected: input.state === "connected",
      });
      input.onmidimessage = (ev: MIDIMessageEvent) => {
        if (!ev.data) return;
        const decoded = decodeMidiMessage(ev.data, performance.now());
        if (decoded) this.handler.onEvent?.(decoded, input.name ?? "MIDI");
      };
      this.boundInputs.set(input.id, input);
    });
    for (const [id, input] of this.boundInputs) {
      if (!currentIds.has(id)) {
        input.onmidimessage = null;
        this.boundInputs.delete(id);
      }
    }
    this.devices = list;
    this.handler.onDevices?.(list);
  }

  get deviceList(): MidiDeviceInfo[] {
    return this.devices;
  }

  dispose(): void {
    for (const input of this.boundInputs.values()) input.onmidimessage = null;
    this.boundInputs.clear();
    if (this.access) this.access.onstatechange = null;
    this.access = null;
    this.initPromise = null;
    this.devices = [];
    this.available = false;
    this.handler.onDevices?.([]);
  }
}
