import { readFileSync } from "node:fs";
import { buildPresetInstrument, parseSf2, presetInfoList } from "../src/sf2/parser";

const bytes = readFileSync("assets/soundfonts/MARTT-STAGE-DEMO.sf2");
const doc = parseSf2(new Uint8Array(bytes));
console.log("name", doc.name, "sr", doc.sampleRate);
console.log("presets", doc.presets.length, "instruments", doc.instruments.length, "samples", doc.samples.length);
console.log("preset names", doc.presets.map((p) => p.name).join(" | "));
console.log("instr zones", doc.instruments.map((i) => i.zones.length).join(","));
const infos = presetInfoList(doc);
console.log("infos", infos.map((i) => `${i.name}/${i.zoneCount}`).join(" | "));
for (let i = 0; i < doc.presets.length; i++) {
  try {
    const inst = buildPresetInstrument(doc, i, { sf2Id: "x", cache: new Map() });
    let peak = 0;
    for (const z of inst.zones) {
      const d = z.buffer.channels[0];
      for (let k = 0; k < d.length; k += 5) peak = Math.max(peak, Math.abs(d[k]));
    }
    console.log(i, inst.name, "zones", inst.zones.length, "peak", peak.toFixed(3));
  } catch (e) {
    console.log(i, "ERRO", (e as Error).message);
  }
}
