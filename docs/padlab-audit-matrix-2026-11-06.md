

## 16. Correção P0 — contrato de quantização global do Loopfyli

A divergência entre `LiveLoopsState.quantize` e `LoopTrack.division` foi resolvida por contrato explícito: o Loopfyli utiliza uma única grade musical compartilhada. O campo `LoopTrack.division` permanece somente para compatibilidade com arquivos legados e é normalizado para a quantização global durante a sanitização/importação e quando a grade é alterada na UI. Editor, scheduler, playhead, gravação e replay continuam utilizando a mesma resolução global, evitando que um estado legado aparente oferecer quantização independente por track.

Arquivos alterados: `engine/src/loops/loopfyli.ts`, `engine/src/ui/panel-loopfyli.ts` e `tests/engine/loopfyli.test.ts`.

Validação desta etapa ainda pendente: `pnpm check`, `pnpm test`, `pnpm engine:build` e `git diff --check`. A decisão resolve a inconsistência estrutural estática, mas não constitui validação de áudio, latência, MIDI físico ou Android/WebView.
