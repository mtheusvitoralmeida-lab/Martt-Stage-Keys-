# TODO — Resolução técnica do Martt Stage Keys

- [ ] **Fundamentos de áudio e lifecycle:** corrigir o Delay ping-pong para realimentação estéreo cruzada; permitir retry real após falha do boot; garantir que `StagePadsEngine.setLoop(false)` encerre scheduler/timers conforme o contrato; e manter o retorno de `start()` coerente com o estado persistente do Worklet. Validar com regressões determinísticas e preservar caudas/efeitos.
- [ ] **Persistência Wave-3 por parte:** salvar explicitamente em `martt.wave3.<PART>.v1`, restaurar por parte com fallback legado somente para PIANO, atualizar cabeçalho com parte/preset/canal e provar round-trip sem contaminar outras partes.
- [~] **SF2/Worker/IndexedDB:** cancelamento do Worker idempotente após sucesso/erro e reabertura do IndexedDB após falhas transitórias estão implementados e testados; ainda faltam validar referências/ranges SF2 adicionais e fixtures abrangentes de geradores globais, preservando cache, bytes e restauração parcial.
- [ ] **Station Pads:** preservar IDs de Drum Pads em migrações repetidas; corrigir loop e scheduler; controlar descarte/reuso das cadeias de FX; cobrir Musical/Drum, bancos, kits, preview, modos e sets com testes de contrato.
- [ ] **Loopfyli e MIDI:** selecionar eventos individuais quando várias notas ocupam o mesmo step; sanitizar eventos importados; distinguir F8/FA/FB/FC; normalizar relógios de gravação; tornar init/rebind/dispose MIDI idempotente.
- [ ] **UI e paridade:** sincronizar estados visuais críticos, adicionar semântica acessível aos controles funcionais, reduzir cascatas CSS duplicadas somente após regressão e validar retrato/landscape/desktop no Preview.
- [ ] **QA e limites:** executar `pnpm check`, `pnpm test`, `pnpm engine:build`, `git diff --check`, selftest e revisão independente. Marcar hardware Android/MIDI e áudio perceptivo como pendentes quando não houver evidência física.

- [x] **Imports e contratos:** auditoria estática dos imports relativos, resolução `.js`/`.ts`, exports e dependências declaradas concluída sem defeito executável confirmado; resultado registrado em `docs/import-contract-audit-2026-11-11.md`.

## Entregue nesta fase

O Delay agora usa realimentação cruzada L→R/R→L quando `pingpong` está ativo; o boot mantém a tela de energia após falha e permite nova tentativa; desligar o loop do Station Pads encerra o scheduler; e o Save do Wave-3 grava a parte ativa com cabeçalho dinâmico. A fase ainda não está concluída porque faltam testes offline estéreo, teste de lifecycle do Stage Pads, round-trip DOM de Wave-3 e a correção de `start()`/Worklet indicada no diagnóstico.

Na fase seguinte, o Worker SF2 passou a registrar estado `settled`, ignorar cancelamento depois de sucesso/erro e limpar o conjunto de tarefas pendentes; o IndexedDB agora invalida a Promise após timeout/falha e fecha uma abertura tardia que chega depois do timeout. Foi adicionada regressão de cancelamento tardio do Worker.

O lifecycle do áudio também foi corrigido: chamadas posteriores de `start()` agora retornam o estado efetivo do AudioWorklet já conectado, em vez de reportarem `worklet: false` por reinicialização lógica. A suíte passou com 103 testes executáveis e 1 ignorado.

Na fase Station Pads de 2026-11-12, a migração tornou-se idempotente: IDs de Drum Pads não acumulam prefixos em reloads e snapshots v3 sem arrays de bancos preservam o estado musical e de bateria ativo. A suíte atual passou com 105 testes executáveis e 1 ignorado; o próximo foco permanece a alocação/reutilização de cadeias de efeitos e testes físicos de áudio.
