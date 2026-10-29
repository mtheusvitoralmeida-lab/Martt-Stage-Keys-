# Matriz PadLab × Station Pads

## Escopo

Esta matriz usa somente o documento de requisitos e a captura fornecidos. Ela distingue o que já existe no código, o que precisa de ajuste e o que não deve ser presumido.

| Funcionalidade observada | Situação atual | Correção/implementação necessária | Evidência/teste |
|---|---|---|---|
| Logo Station Pads e abertura independente | Implementado | Preservar | Integração em `main.ts` e `createStationLogo()` |
| Bancos Musical M1–M6 | Implementado | Preservar estado independente e seleção persistente | `station.test.ts`, migração v3 |
| Bancos Drum D1–D6 | Implementado | Preservar 48 IDs exclusivos e troca de banco | `station.test.ts` |
| Grade de 12 notas musicais | Implementado | Confirmar em aparelho com toque/MIDI | `panel-stage-pads.ts`, `musicalPadMidi()` |
| Oito Drum Pads | Implementado | Confirmar troca de banco e áudio em dispositivo | `MAX_DRUM_PADS`, `hitDrum()` |
| Pad em latch/hold/solo | Implementado | Teste manual de comportamento no Android | `StagePadsEngine` e `StationController` |
| Pressão longa para edição | Implementado em 700 ms | Confirmar em touch real e evitar disparo involuntário | eventos `pointerdown`/`pointerup` |
| Cor e MIDI Learn por Musical Pad | Implementado | Preservar | editor e controlador |
| BPM, Tap Tempo, metrônomo e loop | Implementado | Validar relógio em áudio real | clock baseado no `AudioContext` |
| Reverb/Delay/Chorus/Filtro/Compressor | Implementado por buses independentes | Melhorar reverb individual de Drum Pad para send compartilhado na próxima etapa | `EffectsChain`, `setDrumFx()` |
| Pad Mix com quatro camadas | Parcial | Estado atual limita a 3; ampliar para 4 e migrar estados antigos | tipos, sanitização, testes |
| Tipo de reverb por Drum Pad | Parcial | Implementar somente tipos realmente renderizados, como Hall/Room/Plate | editor, estado e convolução |
| Biblioteca/Gerenciar Samples | Parcial | Listar metadados, pré-escuta, atribuição, substituição e remoção com proteção de referências | IndexedDB e testes de importação |
| Live Pads em tela cheia | Não confirmado/pendente | Implementar depois de preservar o mesmo controlador e motor | teste de navegação |
| Arpejador SF2 | Não implementado | Não adicionar sem contrato de quantização e comportamento | pendente por falta de evidência suficiente |
| Sequenciador SF2 | Não implementado | Não adicionar sem contrato de passos e sincronização | pendente por falta de evidência suficiente |
| Texto/status Pad + Drum Kit | Implementado | Ajustar apresentação para ficar mais próxima da captura | render e CSS mobile |
| Layout mobile verde/preto | Regressão visual | Corrigir override azul do bloco mobile para a identidade verde Station Pads | CSS e inspeção da prévia |

## Limitações que permanecem não medidas

Latência real, estalos, estabilidade em sessão longa, CPU/memória, MIDI externo e desempenho específico de Android/iOS não foram medidos neste ambiente. O `AudioContext` já é criado com `latencyHint: "interactive"`, mas isso não substitui medição no aparelho.

## Próxima etapa segura

Após esta correção visual, a próxima alteração funcional recomendada é substituir o `EffectsChain` criado por disparo de Drum Pad por um envio de reverb compartilhado, mantendo o parâmetro `reverb` por pad e as caudas sem criar uma cadeia completa a cada toque. Essa etapa deve ser feita antes de ampliar o Pad Mix para quatro camadas.
