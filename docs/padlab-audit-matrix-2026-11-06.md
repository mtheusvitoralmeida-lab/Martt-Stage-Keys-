

## Fase P1 — lifecycle, FX e seleção MIDI (2026-11-13)

- **Troca segura de instrumento:** `MarttEngine.setPartInstrument()` agora usa `stopPart()` com fade curto e limpa vozes/estado de pitch da parte antes de instalar o novo `InstrumentDef`. Isso reduz sobreposição de releases e evita que uma voz antiga permaneça associada à parte recém-trocada. Validado por TypeScript, suíte automatizada e build; não é medição de latência física.
- **Cadeias de efeitos de Drum Pads:** retriggers/prévias com efeito substituem a cadeia anterior somente após `dispose()` da cadeia existente. `Delay.dispose()` agora desconecta seus nós de entrada, saída, linhas de atraso, feedback, splitter e merger; `EffectsChain.dispose()` o invoca. Validado estruturalmente e pelo build; retenção em Android ainda requer profiling físico.
- **Program Change com banco:** o coordenador guarda Bank Select MSB/LSB por canal e tenta resolver o Program Change pelo banco de 14 bits, com fallback explícito ao banco 0. Isso preserva compatibilidade com bancos GM e melhora SF2 multi-banco. Validado por tipagem e suíte; não testado com controlador OTG físico.
- **Persistência de favorito:** a alteração de favorito do preset ativo agora chama `schedulePersist()`, mantendo localStorage, mirror nativo e biblioteca sincronizados.

**Validação desta fase:** `pnpm check` aprovado; `pnpm test` aprovado com 105 testes executáveis e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. Pendem testes perceptivos com áudio real, Android/WebView e controlador MIDI externo.
