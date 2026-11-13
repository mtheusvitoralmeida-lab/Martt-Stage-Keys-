# TODO — Resolução técnica do Martt Stage Keys

- [~] **Fundamentos de áudio e lifecycle:** Delay ping-pong, retry do boot, encerramento do loop e retorno efetivo do Worklet já foram corrigidos; nesta fase a troca de instrumento também encerra vozes da parte de forma idempotente e o descarte de Delay foi completado. Ainda faltam testes físicos de áudio e cobertura específica de alocação.
- [ ] **Persistência Wave-3 por parte:** salvar explicitamente em `martt.wave3.<PART>.v1`, restaurar por parte com fallback legado somente para PIANO, atualizar cabeçalho com parte/preset/canal e provar round-trip sem contaminar outras partes.
- [~] **SF2/Worker/IndexedDB:** cancelamento do Worker idempotente após sucesso/erro e reabertura do IndexedDB após falhas transitórias estão implementados e testados; ainda faltam validar referências/ranges SF2 adicionais e fixtures abrangentes de geradores globais, preservando cache, bytes e restauração parcial.
- [~] **Station Pads:** IDs, migração, loop/scheduler e prévia já têm cobertura; o descarte da cadeia FX anterior de Drum Pads foi reforçado nesta fase. Ainda faltam testes físicos de kits e medição de retenção no Android.
- [~] **Loopfyli e MIDI:** relógio de gravação e quantização global já foram normalizados; Program Change agora considera MSB/LSB por canal com fallback GM; o scheduler reproduz todos os eventos colidentes em ordem persistida; o inspector seleciona colisões por índice; e listeners MIDI antigos são removidos com dispose/reconexão. Ainda faltam validação física de hot-plug, envio MIDI e seleção de eventos colidentes via interação manual completa.
- [ ] **UI e paridade:** sincronizar estados visuais críticos, adicionar semântica acessível aos controles funcionais, reduzir cascatas CSS duplicadas somente após regressão e validar retrato/landscape/desktop no Preview.
- [~] **QA e limites:** `pnpm check`, `pnpm test`, `pnpm engine:build` e `git diff --check` foram executados nesta fase. Selftest, hardware Android/MIDI e áudio perceptivo continuam pendentes quando não houver evidência física.

- [x] **Imports e contratos:** auditoria estática dos imports relativos, resolução `.js`/`.ts`, exports e dependências declaradas concluída sem defeito executável confirmado; resultado registrado em `docs/import-contract-audit-2026-11-11.md`.

## Entregue nesta fase

O Delay agora usa realimentação cruzada L→R/R→L quando `pingpong` está ativo; o boot mantém a tela de energia após falha e permite nova tentativa; desligar o loop do Station Pads encerra o scheduler; e o Save do Wave-3 grava a parte ativa com cabeçalho dinâmico. A fase ainda não está concluída porque faltam testes offline estéreo, teste de lifecycle do Stage Pads, round-trip DOM de Wave-3 e a correção de `start()`/Worklet indicada no diagnóstico.

Na fase seguinte, o Worker SF2 passou a registrar estado `settled`, ignorar cancelamento depois de sucesso/erro e limpar o conjunto de tarefas pendentes; o IndexedDB agora invalida a Promise após timeout/falha e fecha uma abertura tardia que chega depois do timeout. Foi adicionada regressão de cancelamento tardio do Worker.

O lifecycle do áudio também foi corrigido: chamadas posteriores de `start()` agora retornam o estado efetivo do AudioWorklet já conectado, em vez de reportarem `worklet: false` por reinicialização lógica. A suíte passou com 103 testes executáveis e 1 ignorado.

Na fase Station Pads de 2026-11-12, a migração tornou-se idempotente: IDs de Drum Pads não acumulam prefixos em reloads e snapshots v3 sem arrays de bancos preservam o estado musical e de bateria ativo. Na fase P1 seguinte, a troca de instrumento encerra a parte antiga sem aguardar release, o Delay passou a desconectar todos os nós no dispose, retriggers de Drum Pads descartam a cadeia FX anterior e Program Change passou a resolver seleção de banco por canal. `pnpm check`, `pnpm test` (105 testes executáveis, 1 ignorado), `pnpm engine:build` e `git diff --check` passaram. Áudio perceptivo e Android físico permanecem pendentes.

Na Fase P2, o scheduler do Loopfyli deixou de usar apenas `find()` e passou a emitir todos os eventos habilitados no mesmo step, mantendo a ordem persistida. O editor passou a preservar o índice do evento selecionado para não misturar notas colidentes. O `MidiInput` agora remove callbacks de entradas que desapareceram, expõe `dispose()` idempotente e é liberado/rearmado em `pagehide/pageshow`. Foram adicionadas regressões de colisão e lifecycle MIDI. A suíte passou com 106 testes executáveis e 1 ignorado.
