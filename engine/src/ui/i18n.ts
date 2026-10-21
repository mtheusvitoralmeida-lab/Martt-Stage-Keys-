/** Traduções locais do MARTT STAGE KEYS — sem depender de rede ou API externa. */
export type Language = "pt-BR" | "en" | "es" | "fr" | "de";

export const LANGUAGE_LABELS: Record<Language, string> = {
  "pt-BR": "PT",
  en: "EN",
  es: "ES",
  fr: "FR",
  de: "DE",
};

const translations: Record<Language, Record<string, string>> = {
  "pt-BR": {},
  en: {
    MIXER: "MIXER",
    SOUND: "SOUND",
    PRESET: "PRESET",
    MIDI: "MIDI",
    ZONES: "ZONES",
    RESET: "RESET",
    AUDIO: "AUDIO",
    "MIDI OFF": "MIDI OFF",
    "OCT −": "OCT −",
    "OCT +": "OCT +",
    SUSTAIN: "SUSTAIN",
    OITAVAS: "OCTAVES",
    "deslize para ver mais oitavas": "swipe to view more octaves",
    PITCH: "PITCH BEND",
    MODULATION: "MODULATION",
    SPRING: "SPRING",
    "PARTE ATIVA": "ACTIVE PART",
    PERFORMANCE: "PERFORMANCE",
    TECLADO: "KEYBOARD",
    "OITAVA PARTE": "PART OCTAVE",
    TRANSP: "TRANSPOSE",
    PANIC: "PANIC",
    GLIDE: "GLIDE",
    "ATIVAR MICROFONE": "ENABLE MICROPHONE",
    "FACTORY SOUNDS": "FACTORY SOUNDS",
    "MY SF2": "MY SF2",
    IMPORTED: "IMPORTED",
    FAVORITES: "FAVORITES",
    "+ ADD SF2": "+ ADD SF2",
    "ABRIR PRESETS": "OPEN PRESETS",
    "FX SCENES · TOQUE RÁPIDO": "FX SCENES · QUICK TOUCH",
    DRY: "DRY",
    WARM: "WARM",
    AMBIENT: "AMBIENT",
    WIDE: "WIDE",
    "FILTER / BAND EQ": "FILTER / BAND EQ",
    "AMP ENVELOPE / COMPRESSOR": "AMP ENVELOPE / COMPRESSOR",
    "SPACE / REVERB": "SPACE / REVERB",
    "TIME / DELAY": "TIME / DELAY",
    "MOD / CHORUS": "MOD / CHORUS",
    "PITCH / GLIDE": "PITCH / GLIDE",
    "TONE CONSOLE · SEGURE UMA PARTE": "TONE CONSOLE · HOLD A PART",
    "TIMBRES FACTORY / SF2 ATIVOS": "FACTORY / ACTIVE SF2 SOUNDS",
    "SETS DE PALCO": "STAGE SETS",
    "EDIT TIMBRE": "EDIT TONE",
    SAVE: "SAVE",
    OVERWRITE: "OVERWRITE",
    "SAVE AS": "SAVE AS",
    "AUDIO NOTE DETECTION (ÁUDIO — NÃO É MIDI)": "AUDIO NOTE DETECTION (AUDIO — NOT MIDI)",
  },
  es: {
    MIXER: "MEZCLADOR",
    SOUND: "SONIDO",
    PRESET: "PRESET",
    MIDI: "MIDI",
    ZONES: "ZONAS",
    RESET: "REINICIAR",
    AUDIO: "AUDIO",
    "MIDI OFF": "MIDI APAGADO",
    SUSTAIN: "SUSTAIN",
    OITAVAS: "OCTAVAS",
    "deslize para ver mais oitavas": "desliza para ver más octavas",
    PITCH: "PITCH BEND",
    MODULATION: "MODULACIÓN",
    SPRING: "RETORNO",
    "PARTE ATIVA": "PARTE ACTIVA",
    PERFORMANCE: "INTERPRETACIÓN",
    TECLADO: "TECLADO",
    TRANSP: "TRANSPOSICIÓN",
    PANIC: "PÁNICO",
    "ATIVAR MICROFONE": "ACTIVAR MICRÓFONO",
    "FACTORY SOUNDS": "SONIDOS DE FÁBRICA",
    IMPORTED: "IMPORTADOS",
    FAVORITES: "FAVORITOS",
    "+ ADD SF2": "+ AÑADIR SF2",
    "ABRIR PRESETS": "ABRIR PRESETS",
    "FX SCENES · TOQUE RÁPIDO": "ESCENAS FX · ACCESO RÁPIDO",
    DRY: "SECO",
    WARM: "CÁLIDO",
    AMBIENT: "AMBIENTE",
    WIDE: "AMPLIO",
    "EDIT TIMBRE": "EDITAR SONIDO",
    SAVE: "GUARDAR",
    OVERWRITE: "SOBRESCRIBIR",
    "SAVE AS": "GUARDAR COMO",
  },
  fr: {
    MIXER: "MIXEUR",
    SOUND: "SON",
    PRESET: "PRÉRÉGLAGE",
    MIDI: "MIDI",
    ZONES: "ZONES",
    RESET: "RÉINITIALISER",
    AUDIO: "AUDIO",
    "MIDI OFF": "MIDI INACTIF",
    SUSTAIN: "SUSTAIN",
    OITAVAS: "OCTAVES",
    "deslize para ver mais oitavas": "glissez pour voir plus d'octaves",
    PITCH: "PITCH BEND",
    MODULATION: "MODULATION",
    SPRING: "RETOUR",
    "PARTE ATIVA": "PARTIE ACTIVE",
    PERFORMANCE: "PERFORMANCE",
    TECLADO: "CLAVIER",
    TRANSP: "TRANSPOSITION",
    PANIC: "PANIC",
    "ATIVAR MICROFONE": "ACTIVER LE MICROPHONE",
    "FACTORY SOUNDS": "SONS D'USINE",
    IMPORTED: "IMPORTÉS",
    FAVORITES: "FAVORIS",
    "+ ADD SF2": "+ AJOUTER SF2",
    "ABRIR PRESETS": "OUVRIR LES PRÉRÉGLAGES",
    "FX SCENES · TOQUE RÁPIDO": "SCÈNES FX · ACCÈS RAPIDE",
    DRY: "SEC",
    WARM: "CHAUD",
    AMBIENT: "AMBIANCE",
    WIDE: "LARGE",
    "EDIT TIMBRE": "MODIFIER LE SON",
    SAVE: "ENREGISTRER",
    OVERWRITE: "ÉCRASER",
    "SAVE AS": "ENREGISTRER SOUS",
  },
  de: {
    MIXER: "MIXER",
    SOUND: "SOUND",
    PRESET: "PRESET",
    MIDI: "MIDI",
    ZONES: "ZONEN",
    RESET: "ZURÜCKSETZEN",
    AUDIO: "AUDIO",
    "MIDI OFF": "MIDI AUS",
    SUSTAIN: "SUSTAIN",
    OITAVAS: "OKTAVEN",
    "deslize para ver mais oitavas": "wischen für weitere Oktaven",
    PITCH: "PITCH BEND",
    MODULATION: "MODULATION",
    SPRING: "RÜCKLAUF",
    "PARTE ATIVA": "AKTIVER PART",
    PERFORMANCE: "PERFORMANCE",
    TECLADO: "TASTATUR",
    TRANSP: "TRANSPOSE",
    PANIC: "PANIC",
    "ATIVAR MICROFONE": "MIKROFON AKTIVIEREN",
    "FACTORY SOUNDS": "WERKSSOUNDS",
    IMPORTED: "IMPORTIERT",
    FAVORITES: "FAVORITEN",
    "+ ADD SF2": "+ SF2 HINZUFÜGEN",
    "ABRIR PRESETS": "PRESETS ÖFFNEN",
    "FX SCENES · TOQUE RÁPIDO": "FX-SZENEN · SCHNELLZUGRIFF",
    DRY: "TROCKEN",
    WARM: "WARM",
    AMBIENT: "AMBIENT",
    WIDE: "BREIT",
    "EDIT TIMBRE": "KLANG BEARBEITEN",
    SAVE: "SPEICHERN",
    OVERWRITE: "ÜBERSCHREIBEN",
    "SAVE AS": "SPEICHERN ALS",
  },
};

const sourceText = new WeakMap<Text, string>();
const sourcePlaceholder = new WeakMap<HTMLInputElement, string>();

export function getLanguage(): Language {
  const value = localStorage.getItem("martt.language") as Language | null;
  return value && value in LANGUAGE_LABELS ? value : "pt-BR";
}

export function setLanguage(language: Language): void {
  localStorage.setItem("martt.language", language);
}

export function translateDom(root: HTMLElement, language: Language): void {
  const dict = translations[language];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) nodes.push(node as Text);
  for (const text of nodes) {
    const value = sourceText.get(text) ?? text.nodeValue?.trim() ?? "";
    sourceText.set(text, value);
    if (!value || !dict[value]) continue;
    const leading = text.nodeValue?.match(/^\s*/)?.[0] ?? "";
    const trailing = text.nodeValue?.match(/\s*$/)?.[0] ?? "";
    text.nodeValue = `${leading}${dict[value]}${trailing}`;
  }
  const inputs = root.querySelectorAll<HTMLInputElement>("[placeholder]");
  for (const input of inputs) {
    const source = sourcePlaceholder.get(input) ?? input.placeholder;
    sourcePlaceholder.set(input, source);
    const placeholders: Partial<Record<Language, string>> = {
      "pt-BR": "Pesquisar som, categoria…",
      en: "Search sound, category…",
      es: "Buscar sonido, categoría…",
      fr: "Rechercher son, catégorie…",
      de: "Sound, Kategorie suchen…",
    };
    if (source === "Pesquisar som, categoria…") input.placeholder = placeholders[language] ?? source;
  }
}
