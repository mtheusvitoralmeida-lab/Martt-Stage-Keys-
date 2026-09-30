# MARTT STAGE KEYS — notas de implementação (uso interno)

Projeto: `/home/ubuntu/marttkeys` (Mobile Dev / Expo + React Native, porta 8081 Metro/Web + 3000 API).

## Arquitetura

- **Shell nativo (React Native/Expo)**: orientação retrato, permissões, seletor de arquivo nativo,
  persistência espelhada, haptics. Arquivos: `app/(tabs)/index.tsx`, `components/engine-host.tsx`,
  `components/engine-host.web.tsx`, `lib/native/*`.
- **Motor + UI do instrumento**: HTML único auto-contido em WebView (nativo) / iframe (web).
  Fontes em `engine/src/**`; bundle gerado por `engine/tools/build.mjs` para
  `assets/engine/martt-stage.html` e `lib/engine/engine-html.ts` (string exportada).
- **Ponte**: `engine/src/bridge.ts` (postMessage). Nativo → `window.__marttHost(json)`;
  engine → shell via `window.ReactNativeWebView.postMessage`.

## Módulos do motor (todos já escritos)

- `engine/src/types.ts` — tipos, PART_IDS, FADER_IDS, dB↔posição de fader, partPlaysNote.
- `engine/src/dsp/core.ts` — DSP puro (parciais, FM, saw/square, ruído, biquad, loop crossfade).
- `engine/src/sf2/parser.ts` — parser SF2 real (RIFF/sfbk, phdr/pbag/pgen, inst/ibag/igen, shdr, smpl,
  geradores, Program Change, loop, rootKey, tuning, atenuação, envelopes, filtro).
- `engine/src/sf2/writer.ts` — gerador SF2 (usado no SF2 demo e nas fixtures de teste).
- `engine/src/factory/bank.ts` — 11 timbres de fábrica sintetizados (Grand/Soft Piano, Classic/Warm
  Rhodes, String Ensemble, Warm Pad, Analog Synth, Soft/Glide Lead, Digital Bell, Synth Bass),
  renderização preguiçosa em 32 kHz com 2 camadas de velocity e notas-raiz múltiplas.
- `engine/src/audio/engine.ts` — MarttEngine: 8 partes + MASTER + FX return, vozes polifônicas,
  glide, sustain, pitch bend, aftertouch, medidores, `masterMeter()`, `partPeak()`, `gainReductionDb()`.
- `engine/src/audio/effects.ts` — BandEq, Compressor (+ GR real), Reverb (IR gerado), Delay (ping-pong), Chorus.
- `engine/src/audio/worklet.ts` — AudioWorklet `martt-meter` (medidor + limiter) com fallback real.
- `engine/src/audio/note-detect.ts` — autocorrelação (McLeod/MPM), freqToNote, NoteDetector (getUserMedia).
- `engine/src/midi/input.ts` — decodeMidiMessage (pura), formatMidiEvent, MidiInput (Web MIDI).
- `engine/src/state/store.ts` — Store observável, createPreset, createInitialState.
- `engine/src/state/presets.ts` — FACTORY_PRESETS (7), persistência, SAVE/AS/DUPLICATE/DELETE/FAV/IMPORT/EXPORT.
- `engine/src/state/library.ts` — Factory/My SF2/Imported/Favorites, busca, categorias, exclusão.
- `engine/src/state/idb.ts` — IndexedDB para binários .sf2.
- `engine/src/ui/{dom,fader,knob,keyboard,meters}.ts` + `panels-main.ts` (KEYS/MIXER/FX) +
  `panels-lib.ts` (SOUND/PRESET/MIDI/ZONES).
- `engine/src/main.ts` — liga tudo (ações, MIDI, presets, biblioteca, teclado, overlay de energia).
- `engine/src/styles.css` — tema escuro preto/grafite + verde-claro, retrato-first, responsivo.

## Comandos

- `pnpm engine:demo` → gera `engine/assets/demo-sf2.b64.txt` + `assets/soundfonts/MARTT-STAGE-DEMO.sf2`.
- `pnpm engine:build` → gera `assets/engine/martt-stage.html` + `lib/engine/engine-html.ts`.
- `pnpm check` / `pnpm lint` / `pnpm test` (vitest).

## Pendências conhecidas

- Criar shell RN (engine-host.tsx/.web.tsx + lib/native), tela `app/(tabs)/index.tsx`.
- Ícone/branding + `logoUrl` em `app.config.ts`.
- `public/manus-routes.json`.
- Testes vitest (parser SF2 round-trip, MIDI, fader dB, presets, zonas, pitch).
- Teste de áudio em navegador headless (OfflineAudioContext) e screenshots retrato.
- Checkpoint + publish + validator.
- Referências visuais (imagens de faders/knobs) não foram anexadas pelo usuário.
