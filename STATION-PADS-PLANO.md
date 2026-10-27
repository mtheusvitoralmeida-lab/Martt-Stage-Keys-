# Station Pads v2 — plano de implementação (21/10/2026)

Fontes: /home/ubuntu/upload/pasted_content.txt (correção obrigatória Drum+Musical Pads),
pasted_content_2.txt (Musical Pads avançado), pasted_content_3.txt (especificação visual),
gravação Screenrecorder-2026-10-21-10-33-19-461.mp4 (mockup: abas Musical Pads / Drum Pads,
12 blocos C..B em 3x4, 6 drum pads KICK SNARE CLAP HI-HAT SHAKER SAMPLE coloridos 2x3,
botão "Configurar ...").

## Layout obrigatório (ordem)
1. Cabeçalho: "Station Pads" à esquerda; ícone de configurações à direita (+ voltar ao Keys).
2. Seletor: [Musical Pads] [Drum Pads], aba ativa destacada; trocar não apaga a outra.
3. Painel rápido compacto: linha 1 timbre atual + botão biblioteca; linha 2 oitava, volume, reverb.
   Drum: kit atual + volume (+ BPM/TAP/loop compacto).
4. Área central: Musical = 12 blocos C C# D D# E F F# G G# A A# B (3 col x 4 lin no celular);
   Drum = grade ajustável de blocos grandes + "+ Adicionar Drum Pad".
5. Barra inferior: Timbres · Efeitos · Salvar Set.
Design: fundo escuro, verde #00C853, neon #39FF14 pontual, cantos arredondados, alto contraste.

## Musical Pads
- 12 blocos tocáveis, polifonia, indicador ativo, cor por bloco + cor de destaque, volume por nota.
- Modos de toque: LATCH (padrão, toque liga/desliga, polifônico), HOLD (enquanto pressiona),
  SOLO (uma tonalidade por vez com crossfade).
- Oitava real (C4 = MIDI 60). Nota exibida = nota tocada (mostrar oitava no bloco).
- Seletor de timbre: categorias, busca, pré-escuta, confirmar; carrega antes de trocar; erro mantém anterior.
- Categorias: Pads atmosféricos (Ambient, Soft, Warm, Dark, Shimmer, Analog, Reverse),
  Synthesizers (Analog Synth, Poly Synth, Soft Synth, Digital Synth),
  Sustentados (Strings Pad, Choir Pad, Warm Strings, Synth Strings) — todos sintetizados de verdade
  (factory/station-timbres.ts) + sons de fábrica do Martt + SF2 da biblioteca (Library.ensure).
- Controles: volume geral, reverb intensidade + nível, delay BPM, chorus, filtro, comp, ataque, release.
- MIDI: modo OFF / OITAVA (padrão C1 = 24..35) / CUSTOM (aprender nota por bloco). Notas consumidas.
- Sets: salvar, renomear, duplicar, carregar, excluir; persistem após reabrir.

## Drum Pads
- Grade ajustável (colunas 2..4), blocos com nome, cor, indicador de reprodução.
- + Adicionar Drum Pad: importar MP3 (também WAV/M4A/OGG se decodificar), pré-escutar, nome, cor,
  volume, confirmar/cancelar. Ou escolher som da biblioteca de fábrica.
- Editar / substituir arquivo / excluir por bloco (toque longo).
- Validação: assinatura do arquivo + decodeAudioData + áudio não silencioso + duração <= 45 s.
- MP3 salvos em IndexedDB (chave drum:<id>), recarregados no boot; arquivo ausente é sinalizado.
- Kits de fábrica GOSPEL/WORSHIP/POP/ELECTRONIC sintetizados com ruído real.
- MIDI: nota aprendida por bloco; canal 10 GM (36 kick, 38 snare, 39 clap, 42 hat, 49 crash, 45 tom...).
- Metrônomo, BPM, TAP, loops sincronizados preservados.

## Arquitetura
- Reaproveitar MarttEngine: "aux part" (mesmo código de vozes/zonas) roteada para o FX do Station.
- Dois EffectsChain: musical e drums.
- Android APK está travado em landscape (app.config orientation). Layout responsivo:
  retrato 3x4, paisagem 6x2/4x3. Mudar orientação nativa exige novo build.

## Progresso (21/10 10:55)
FEITO:
- factory/station-timbres.ts: 17 timbres PolyBLEP estéreo (STATION_TIMBRES, renderStationTimbre async, roots 24..84, sr 32k, loop crossfade). Inclui Reverb Pad (wash renderizado) e Synth Pad.
- audio/engine.ts: createAuxPart/setAuxInstrument/setAuxGain/setAuxEnvelope/auxNoteOn/auxNoteOff/auxSetNoteLevel/auxAllOff; playPitch(level); VoiceHandle.level/baseGain; holdAt() (cancelAndHoldAtTime) em releaseVoice/killVoice; maxVoices aux rouba caudas liberadas.
- types.ts: DrumSoundId, DrumKitId, StationTab, MusicalPlayMode, MusicalMidiMode, MusicalLayer, MusicalFxState, MusicalPadsState, DrumSource, DrumPadSlot, DrumFxState, DrumPadsState, StationClockState, StagePadsState{version:2,tab,musical,drums,clock,activeSetId}, StationSet.
- station/logic.ts: NOTE_NAMES, musicalPadMidi (C4=60), musicalPadForMidi, drumPadForMidi (+GM_DRUM_MAP canal 10 = channel 9), detectAudioFormat, defaults, sanitize*, migrateStationState (v1→v2), MUSICAL_PALETTES, PAD_COLOR_SWATCHES, DRUM_SOUND_LABELS, DRUM_KIT_LABELS.
- station/sets.ts: StationSetManager(storage) saveNew/update/rename/duplicate/remove/list/get/referencedSamples (key martt.station.sets.v1).
- audio/station-drums.ts: renderDrumSound(sound, kit, sr) 16 sons x 4 kits.
- audio/stage-pads.ts: StagePadsEngine(core, destination): layers (3 aux parts), padOn/padOff/isPadOn/activePadList/allPadsOff, setOctave (crossfade), setNoteVolume ao vivo, previewTimbre, drums triggerPad(slot,vel,time) com choke hat/openhat e retrigger de áudio longo, decodeSample (SampleError), previewBuffer, stopAllDrums, setMusicalFx/setDrumFx, clock lookahead (start/pause/stop/setLoop/setMetronome/tapTempo/onTick/setRoleResolver), panic.
- state/store.ts: DEFAULT_STAGE_PADS = defaultStationState(); migrateStationState no construtor.
- station/controller.ts: StationController (loadPersisted key martt.station.v2 / legado martt.stage-pads.v1, applyAll, catalog/loadTimbre/applyTimbre(target|"new")/previewTimbre, setLayer/removeLayer, padPress/padRelease (LATCH/HOLD/SOLO), drums import/preview/save/delete com IndexedDB drum:<id>, sets, handleNote (learn, drums, musical), applyCc (station.musical.volume|reverb|filter, station.drums.volume), resetAll).
FALTA:
- ui/panel-stage-pads.ts reescrito (header Station Pads + ⚙, abas Musical/Drum, painel rápido, grade 3x4 / drum grid + "+ Adicionar Drum Pad", barra Timbres/Efeitos/Salvar Set, sheets: biblioteca timbres, efeitos, sets, configurações, editor de bloco musical/drum).
- main.ts: trocar inicialização antiga (linhas ~69-91, 202, 496-519, 695-746, 1206-1240), MIDI handleNote antes do filtro de canal, applyCc, reset, describeTarget, modo tela cheia station.
- styles.css: novo visual (#00C853/#39FF14), fullscreen station-mode.
- tests/engine/station.test.ts; pnpm check/engine:build/test; checkpoint + prévia (screenshot) obrigatória.
