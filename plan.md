# Plano de execução — Martt Stage Keys

## Objetivo
Resolver defeitos confirmados e implementar pendências corrigíveis do Martt Stage Keys sem substituir a arquitetura Expo/React Native + WebView + engine TypeScript, preservando Station Pads, Martt Timbres, Wave-3, Loopfyli, MIDI e SF2.

## Ordem técnica
1. **Fundamentos compartilhados:** lifecycle do áudio, Delay ping-pong, boot recuperável, transporte Station Pads e persistência por parte do Wave-3.
2. **SF2 e persistência:** cancelamento do Worker, IndexedDB reabrível, validação de documentos, geradores globais de preset e restauração parcial.
3. **Station Pads:** loop/clock, IDs idempotentes, alocação de EffectsChain e cobertura do contrato de pads.
4. **Loopfyli/MIDI:** identidade de eventos no Piano Roll, sanitização, bytes realtime e lifecycle MIDI.
5. **UI/paridade:** cabeçalhos dinâmicos, estados acessíveis, CSS organizado e validação Preview.
6. **QA:** check, testes, engine build, diff, selftest e validação externa Android/MIDI quando disponível.

## Estado da fase de contratos — 2026-11-11

A auditoria estática encontrou 199 imports relativos e nenhum caminho executável quebrado. Os alertas `.js`→`.ts` do servidor são compatíveis com a resolução ESM/TypeScript; o alerta de transcrição era apenas um exemplo em comentário. `pnpm check` e `pnpm lint` passaram. Não houve justificativa técnica para alterar dependências. A ausência de `PLANO_DE_EXECUCAO_FASEADA.md` foi registrada como lacuna documental; os planos existentes continuam sendo `plan.md`, `TODO.md` e os documentos de Station Pads.

## Estrutura preservada
- `engine/src/audio`: motor SF2, efeitos, Wave-3 e Station Pads.
- `engine/src/sf2` e `engine/src/state`: parsing, Worker, IndexedDB, biblioteca e presets.
- `engine/src/loops` e `engine/src/midi`: clock, eventos, gravação e Web MIDI.
- `engine/src/ui`: painéis, controles e CSS embutido no bundle.
- `tests/engine`: regressões determinísticas e contratos de integração.

## Direção visual
Rack musical profissional em grafite/preto com neon verde, densidade de controle inspirada nas referências PadLab/StageLab, feedback de estado evidente e layout responsivo sem alterar a identidade Martt Stage Keys.

## Limitações materiais
Não declarar latência, áudio audível, CPU/RAM, WebView, Android, OTG ou MIDI físico aprovados sem dispositivo e medição correspondentes. Cada fase terá diff revisado, testes aplicáveis e checkpoint canônico.
