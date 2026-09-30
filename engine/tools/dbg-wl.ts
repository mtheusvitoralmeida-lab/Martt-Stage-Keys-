import { METER_WORKLET_SOURCE } from "../src/audio/worklet";
console.log("len", METER_WORKLET_SOURCE.length);
try {
  new Function(METER_WORKLET_SOURCE);
  console.log("sintaxe OK");
} catch (e) {
  console.log("ERRO DE SINTAXE:", (e as Error).message);
}
console.log(METER_WORKLET_SOURCE.slice(0, 400));
