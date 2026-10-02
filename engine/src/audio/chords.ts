/** Identificação rápida de acordes a partir das notas MIDI atualmente pressionadas. */

export interface ChordResult {
  name: string;
  notes: string;
  degrees: string;
  alternatives: string[];
  root: number | null;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const DEGREE_NAMES = ["1", "b2", "2", "b3", "3", "4", "b5", "5", "b6", "6", "b7", "7"];

type ChordShape = { suffix: string; intervals: number[]; priority: number };

// Mais específicos primeiro quando vários nomes descrevem exatamente o mesmo conjunto.
const SHAPES: ChordShape[] = [
  { suffix: "maj13", intervals: [0, 2, 4, 5, 7, 9, 11], priority: 90 },
  { suffix: "13", intervals: [0, 2, 4, 7, 9, 10], priority: 88 },
  { suffix: "m11", intervals: [0, 2, 3, 5, 7, 10], priority: 87 },
  { suffix: "11", intervals: [0, 2, 4, 5, 7, 10], priority: 86 },
  { suffix: "maj9", intervals: [0, 2, 4, 7, 11], priority: 85 },
  { suffix: "9", intervals: [0, 2, 4, 7, 10], priority: 84 },
  { suffix: "m9", intervals: [0, 2, 3, 7, 10], priority: 83 },
  { suffix: "6/9", intervals: [0, 2, 4, 7, 9], priority: 82 },
  { suffix: "add9", intervals: [0, 2, 4, 7], priority: 81 },
  { suffix: "maj7", intervals: [0, 4, 7, 11], priority: 80 },
  { suffix: "m7", intervals: [0, 3, 7, 10], priority: 79 },
  { suffix: "7", intervals: [0, 4, 7, 10], priority: 78 },
  { suffix: "dim7", intervals: [0, 3, 6, 9], priority: 77 },
  { suffix: "m7b5", intervals: [0, 3, 6, 10], priority: 76 },
  { suffix: "dim", intervals: [0, 3, 6], priority: 70 },
  { suffix: "aug", intervals: [0, 4, 8], priority: 70 },
  { suffix: "sus2", intervals: [0, 2, 7], priority: 68 },
  { suffix: "sus4", intervals: [0, 5, 7], priority: 68 },
  { suffix: "6", intervals: [0, 4, 7, 9], priority: 67 },
  { suffix: "m", intervals: [0, 3, 7], priority: 60 },
  { suffix: "", intervals: [0, 4, 7], priority: 60 },
];

function pc(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}
function setKey(values: number[]): string {
  return [...new Set(values)].sort((a, b) => a - b).join(",");
}
function noteNames(notes: number[]): string {
  return [...new Set(notes.map(pc))].map((n) => NOTE_NAMES[n]).join(" – ");
}
function degrees(root: number, notes: number[]): string {
  return [...new Set(notes.map((n) => DEGREE_NAMES[(pc(n) - root + 12) % 12]))].join(" – ");
}

export function identifyChord(activeMidi: number[]): ChordResult {
  const notes = [...new Set(activeMidi.map((n) => Math.round(n)))].sort((a, b) => a - b);
  const secondaryNotes = noteNames(notes);
  if (notes.length < 3) {
    return { name: "Acorde não identificado", notes: secondaryNotes || "—", degrees: "—", alternatives: [], root: null };
  }

  const pcs = [...new Set(notes.map(pc))];
  const exact: { root: number; shape: ChordShape; score: number }[] = [];
  for (let root = 0; root < 12; root++) {
    for (const shape of SHAPES) {
      if (setKey(shape.intervals.map((i) => (root + i) % 12)) === setKey(pcs)) {
        exact.push({ root, shape, score: shape.priority + (pc(notes[0]) === root ? 2 : 0) });
      }
    }
  }

  // Para voicings com tensão omitida, aceita a melhor forma que contenha todas as notas tocadas.
  const matches = exact.length ? exact : findSubsetMatches(pcs);
  if (!matches.length) {
    return { name: "Acorde não identificado", notes: secondaryNotes, degrees: "—", alternatives: [], root: null };
  }
  matches.sort((a, b) => b.score - a.score);
  const best = matches[0];
  const bass = pc(notes[0]);
  const slash = bass !== best.root ? `/${NOTE_NAMES[bass]}` : "";
  const name = `${NOTE_NAMES[best.root]}${best.shape.suffix}${slash}`;
  const alternatives = matches
    .slice(1)
    .filter((m) => m.score >= best.score - 5)
    .slice(0, 2)
    .map((m) => `${NOTE_NAMES[m.root]}${m.shape.suffix}${bass !== m.root ? `/${NOTE_NAMES[bass]}` : ""}`)
    .filter((value, index, all) => value !== name && all.indexOf(value) === index);
  return { name, notes: secondaryNotes, degrees: degrees(best.root, notes), alternatives, root: best.root };
}

function findSubsetMatches(pcs: number[]): { root: number; shape: ChordShape; score: number }[] {
  const found: { root: number; shape: ChordShape; score: number }[] = [];
  const input = new Set(pcs);
  for (let root = 0; root < 12; root++) {
    for (const shape of SHAPES) {
      const chord = new Set(shape.intervals.map((i) => (root + i) % 12));
      if ([...input].every((n) => chord.has(n)) && input.size >= 3) {
        found.push({ root, shape, score: shape.priority - (chord.size - input.size) * 8 });
      }
    }
  }
  return found;
}
