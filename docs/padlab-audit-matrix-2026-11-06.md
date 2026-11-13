# Matriz de auditoria funcional — Martt Stage Keys

**Data:** 2026-11-06
**Base auditada:** `0c86ec6 — chore: checkpoint-base antes da matriz PadLab`
**Referências:** 20 vídeos PadLab/StageLab analisados integralmente; código-fonte atual em `engine/src`; testes Vitest existentes.
**Regra de evidência:** “Confirmado no vídeo” significa comportamento visual e/ou sonoro observável. Isso não prova a implementação interna do aplicativo de referência. “Código confirmado” significa caminho identificável no projeto atual. Áudio físico Android/MIDI externo não foi medido nesta sessão.

## 1. Matriz principal

| Área | Estado atual | Problema identificado | Correção necessária | Teste/evidência |
|---|---|---|---|---|
| **Base de código** | **Funcionando parcialmente** | A arquitetura é coerente: Expo/React Native + engine TypeScript em WebView, com módulos separados para áudio, SF2, MIDI, Wave-3, Station Pads e Loopfyli. O repositório está limpo no checkpoint-base, mas as análises `.md` geradas pelos vídeos estão como arquivos não rastreados. | Preservar a arquitetura; remover relatórios temporários do working tree antes do checkpoint; executar `pnpm check`, testes, build e `git diff --check` após as correções. | `package.json`, árvore `engine/src`, `git status`, histórico canônico.
| **Áudio** | **Funcionando parcialmente** | Há limpeza de vozes, limiter/worklet, cache SF2 e retomada do AudioContext implementados. O vídeo do Martt mostrou áudio distorcido/acelerado ao trocar para Glide Lead, mas a gravação não permite separar falha do app de falha da captura. Não há medição física Android nesta etapa. | Fazer uma auditoria de transições simultâneas SF2/Wave-3/Station/Loopfyli; garantir cancelamento idempotente, sem voz presa, e ganho seguro durante troca de preset e Stop. Não declarar latência física aprovada. | Autoteste Chromium, testes de Note On/Off, sustain, polifonia, troca rápida e inspeção de nós; Android/MIDI físico permanecem pendentes.
| **Design** | **Funcionando parcialmente** | A identidade neon verde e o rack horizontal existem, além de Design separado para módulos. Os vídeos mostram uma hierarquia de performance útil: cabeçalho compacto, menus por contexto, tela retrato para pads e landscape para mixer/Wave-3. Ainda há diferença de organização, densidade e feedback em relação às referências; alguns atalhos no vídeo do Martt não produziram mudança observável. | Refinar navegação e estados ativos sem copiar identidade do PadLab: menus de contexto claros, indicação de seleção, layout retrato/paisagem, controles acessíveis e feedback de carregamento/erro. | Validação de DOM/CSS, captura de Preview somente para defeitos visuais concretos; teste manual em Android ainda necessário.
| **Loopfyli** | **Funcionando parcialmente** | O núcleo possui patterns, scenes, tracks, clock compartilhado, BPM, metrônomo, quantização 1/4–1/32, playhead, mute/solo, ARM, volume, pan, FX por track, gravação MIDI e integração com Wave-3/Drum Pads. O painel possui grid step e inspector de nota/velocity/duração. | Completar o que os vídeos tornam necessário: edição mais próxima de piano roll (seleção e alteração de eventos sem depender apenas da célula), swing/compasso explícitos se suportados pelo contrato, automação somente se houver caminho de áudio real, e revisão de Stop/troca de preset. Não criar botões decorativos. | `tests/engine/loopfyli.test.ts`, teste de gravação no Chromium, regressões de BPM/pausa/cenas; automação e piano roll completo ainda não comprovados.
| **Wave-3** | **Funcionando parcialmente** | Existem 3 osciladores, Saw/Square/Sine/Triangle, ADSR, filtro, LFO, Drive, Glide, Pitch Bend, Mono/Poly, visualização live e estado independente por parte/preset. O painel aplica presets reais ao estado e a vozes ativas. | Validar e corrigir qualquer preset cujo nome não altere parâmetros reais; garantir que controles de Cutoff/Resonance/Drive/LFO/Glide e Bright Saw/Soft Square/Warm Triangle cheguem ao motor da parte correta. Revalidar long-press do fader e troca de parte. | Testes unitários de estado + teste de áudio Chromium via API de diagnóstico; teste de controlador MIDI e latência no Android pendentes.
| **Station Pads** | **Funcionando parcialmente** | Existem 6 bancos musicais, 6 bancos Drum, 48 pads, cores, pitch, volume, FX individuais, samples, kits, MIDI learn, metrônomo, tap tempo, sets, logo oficial e Pad Mix com 4 camadas reais. Foram corrigidos HOLD/LATCH, pré-aquecimento, retrigger e descarte de FX. | Conferir todos os caminhos de toque longo, troca de banco/kit, pads vazios, efeitos individuais e parada simultânea; alinhar nomes/seleção de sons e feedback de menu. Validar que cada alteração muda áudio, não só estado visual. | `tests/engine/station.test.ts`, testes estruturais de samples/FX; áudio real Android e medição de latência ainda pendentes.
| **MIDI** | **Funcionando parcialmente** | MIDI é inicializado cedo, recebe Note On/Off, velocity, sustain, pitch bend, modulação, Program Change e CC mappings; há normalização de Note On com velocity zero e gravação MIDI Loopfyli. Os vídeos confirmam visualmente o padrão de MIDI Learn de faders e sets, mas não há controlador físico conectado nesta sessão. | Revisar mapeamento de efeitos/sets por long-press, prioridade entre learn e roteamento, troca de dispositivo e limpeza de listeners; testar canal 10 dos drums e mapeamentos por parte. | `tests/engine/midi.test.ts`, injeção MIDI de diagnóstico, autoteste Chromium; hardware MIDI físico pendente.
| **Android** | **Não foi possível verificar** | Não há dispositivo ADB/emulador físico disponível no ambiente atual. WebView, orientação, RAM/CPU, latência, áudio de baixa latência e OTG não podem ser declarados aprovados. | Manter diagnóstico Android no app e preparar roteiro de teste físico: modelo, Android, WebView, AudioContext, sample rate, base/output latency, RAM/CPU, MIDI OTG e uso prolongado. | Apenas Chromium/Web Preview e inspeção de código; execução física depende de aparelho conectado.
| **Persistência** | **Funcionando parcialmente** | Presets salvam partes, FX, MIDI, Wave-3 por parte e Live Loops; Station Pads tem store/sets próprios e mirror nativo. O risco principal é troca de preset/Stop deixar estado de áudio ou loops antigos ativos. | Testar round-trip completo: salvar, alterar, restaurar, importar/exportar, trocar preset durante loop, reset e recuperação após reload; garantir que campos novos sejam normalizados sem perder dados legados. | `tests/engine/presets.test.ts`, testes Loopfyli/Station, mirror IndexedDB/AsyncStorage; persistência física após reinício Android ainda pendente.

## 2. Recursos observados nos vídeos e comparação

| Comportamento observado nas referências | Evidência | Martt Stage Keys atual | Classificação | Próxima ação |
|---|---|---|---|---|
| Menu de metrônomo, BPM, Tap Tempo e click | Vídeos 1000112964, 1000114653, 1ae…12230 | Station Pads possui BPM, metrônomo, tap e loop; Loopfyli possui BPM/metrônomo/tap. | **Funcionando parcialmente** | Verificar compasso/swing e sincronização única entre módulos.
| Live Pads com pads musicais contínuos | 1000112964, 1000112979, 1000117280 | Musical Pads com modos LATCH/HOLD/SOLO, camadas e fade/FX. | **Funcionando parcialmente** | Validar troca e parada simultânea em áudio.
| Drum Kits selecionáveis e pads com áudio | 1000112979, 1000117280, 1000114653 | Kits e slots reais com renderização de sons, samples e 48 pads por bancos. | **Funcionando parcialmente** | Testar kit/pad vazio, retrigger, pitch, FX e liberação.
| Pad Mix com canais, volume, mute e troca de timbre por canal | 1000112979, 1000117280, 1000114653 | Pad Mix possui camadas reais e mixer do Station Pads. | **Funcionando parcialmente** | Conferir todos os canais, mudança de timbre e persistência.
| Edição individual: volume, pitch, cor, Reverb e categorias de samples | 1000112964, 1000114653, 1000117280 | Drum Pad editor possui volume/pitch/tone/reverb/effects/source/color; Musical layers têm timbre/volume/oitava. | **Funcionando parcialmente** | Validar impacto sonoro por campo e comportamento de toque longo.
| StageLab landscape com faders, mute/solo, FX e master | 1000112964, 1000112979 | Mixer horizontal, faders, mute/solo, FX globais e EQ/comp por parte. | **Funcionando parcialmente** | Refinar atalhos e checar que todos os controles atualizam áudio.
| MIDI Learn de faders, FX e sets | 1000112964, 1000112979 | MIDI Learn de partes/FX/Station e gesto long-press já existem. | **Funcionando parcialmente** | Validar no hardware físico; não declarar sincronização perfeita sem aparelho.
| Sets/presets salvos e recall rápido | 1000112964, 1000112979 | Factory/user presets, SAVE/SAVE AS/duplicate/delete/favorite/import/export e Station sets. | **Funcionando parcialmente** | Testar recall durante áudio/loop e limpar vozes antigas.
| Wave-3 com 3 OSC, ADSR, filtros, LFO, Glide e presets | 1000112964, 1000112979, 1000117247 | Wave-3 real por parte, com visualização e parâmetros persistentes. | **Funcionando parcialmente** | Validar presets e controles ativos com teste de áudio.
| Importação SF2 externa e seleção de preset real | 1000112964 | Parser SF2, Worker/fallback, cache sob demanda e biblioteca existem. | **Funcionando parcialmente** | Testar troca rápida e caso de banco ausente/duplicado.
| Split, oitava, semitons e pan por timbre | 1000112964 | `zone`, split point, octave, transpose e pan existem por parte. | **Funcionando corretamente no código; áudio físico não verificado** | Manter e incluir em regressão.
| Loopfyli com patterns, scenes, tracks, grid, playhead e gravação | Vídeos de Live Loops/Wave-3 e prompts anexados | Núcleo e painel existem; gravação MIDI e integração de áudio foram implementadas. | **Funcionando parcialmente** | Completar edição de eventos, Stop/troca de preset e validação de múltiplas patterns.
| Piano Roll visual completo | Referência/prompt; não confirmado de forma inequívoca em todos os vídeos | O painel atual é step grid com inspector de nota/velocity/duração, não um piano roll temporal completo. | **Ausente/parcial** | Implementar somente se necessário, reutilizando eventos existentes e com áudio real.
| Automação por track | Prompt mestre; não confirmada com evidência clara nos vídeos | Estado persistente, pontos editáveis por track, interpolação e aplicação real em volume/pan/reverb/delay/chorus/comp estão implementados. | **Implementado no código; testado automaticamente** | Validação sonora e equivalência visual com o PadLab ainda dependem de reprodução no Preview/Android.
| Histórico Undo/Redo | Não confirmado nos vídeos | API de histórico no painel Loopfyli, com limite de 80 estados, redo limpo após nova edição e restauração segura do áudio. | **Implementado no código; testado por integração de build** | Exercício manual no Preview e validação física de áudio ainda pendentes.
| Notação sustenido/bemol/relativa | 1000114653 e 1000112964 | O projeto possui i18n/chord ID, mas a equivalência completa desses modos no Station Pads precisa ser confirmada no código/UI. | **Funcionando parcialmente** | Auditar e conectar ao estado visual, se ainda faltar.
| Interface de configurações que esconde atalhos | 1000112964 | Não foi localizado como requisito consolidado nos módulos atuais. | **Ausente ou não confirmado** | Não copiar sem necessidade; avaliar como preferências de layout.

## 3. Limitações da análise dos vídeos

- Os vídeos foram analisados integralmente por ferramenta de visão/áudio, mas a ferramenta não fornece transcrição literal nem prova de implementação interna.
- Alguns vídeos não possuem áudio ou têm música de fundo; nesses casos, efeitos e latência foram marcados como não confirmáveis.
- O vídeo `Screenrecorder-2026-10-28-23-45-10-897.mp4` mostra principalmente chat/preview/publicação e não demonstra o motor musical; não será usado como evidência de áudio.
- Não há dispositivo Android/MIDI físico conectado nesta sessão. Nenhuma afirmação de latência, RAM, CPU, OTG ou estabilidade prolongada em Android será tratada como aprovada.

## 4. Prioridade de implementação após a matriz

1. **P0 — Áudio e ciclo de vida:** transições de preset, Stop, troca Wave-3/SF2/Loopfyli/Station e ausência de vozes presas.
2. **P0 — Wave-3:** prova de impacto real dos presets Bright Saw, Soft Square e Warm Triangle e dos controles ativos por timbre; a matemática de afinação e o caminho de edição de vozes ativas já foram corrigidos.
3. **P1 — Station Pads:** validar edição individual, kits, samples, FX e parada/retrigger.
4. **P1 — Loopfyli:** consolidar edição de eventos, pattern/track/preset isolation, playhead e gravação; documentar piano roll/automação ausentes.
5. **P1 — Integração e persistência:** round-trip de presets, sets, reload e troca de módulos.
6. **P2 — Refinamento visual:** somente depois dos fluxos funcionais, melhorar hierarquia e responsividade mantendo o neon verde próprio do Martt Stage Keys.

## 5. Estado de implementação desta matriz

Após a matriz, foram aplicadas duas correções incrementais, cada uma validada antes do próximo checkpoint:

- `engine/src/main.ts`: introduzido `panicPerformanceAudio()` para limpar de forma idempotente SF2, Wave-3 por parte, Station Pads, timers/sintetizadores temporários do Loopfyli, roteamento lógico, sustain e destaques do teclado antes de carregar ou importar um preset.
- Troca manual de timbre: o Wave-3 da parte também é limpo antes do carregamento assíncrono do novo instrumento, evitando sobreposição entre motores separados.
- `engine/src/audio/wave3.ts`: OSC desligado durante uma nota agora silencia seu ganho; Fine, oitava, Bend e Glide usam uma fórmula única; alterações de frequência chegam às vozes já ativas; desabilitar o Wave-3 libera suas vozes.
- `tests/engine/wave3.test.ts`: cobertura determinística de oitava, Fine e Bend.
- Validação automatizada desta etapa: `pnpm check` aprovado; `pnpm test` aprovado com **91 testes aprovados e 1 ignorado**; `pnpm engine:build` aprovado; `git diff --check` aprovado.

Isso corrige o ciclo de vida lógico observado no código, mas não prova latência, ruído, RAM, CPU ou estabilidade prolongada em Android. Os relatórios `.md` gerados automaticamente durante a análise de vídeo são evidência de trabalho temporária e não devem ser incluídos no bundle do aplicativo.

## 6. Atualização incremental — editor Loopfyli
- Implementado em `engine/src/ui/panel-loopfyli.ts`: clicar em uma célula existente agora seleciona o evento sem desativá-lo acidentalmente; células vazias continuam criando eventos reais.
- O inspector agora edita passo/posição, nota MIDI, parte Wave-3, velocity, gate, duração e som do Drum Pad.
- Adicionada ação explícita `ATIVAR/DESATIVAR` para o evento selecionado e preservada a remoção do evento.
- A alteração de passo respeita a grade atual, inclusive quantização 1/32, e limita o evento ao comprimento da track.
- O resultado é funcional no estado/persistência do Loopfyli; automação, swing e um piano roll gráfico contínuo ainda não foram inventados porque não há evidência inequívoca de seu comportamento nos vídeos disponíveis.
- Validação desta etapa: `pnpm check`, `pnpm test` (**91 aprovados, 1 ignorado**), `pnpm engine:build` e `git diff --check` aprovados.

## 7. Atualização incremental — transporte e edição avançada do Loopfyli

Nesta etapa foram implementados comportamentos funcionais, não apenas controles visuais. O estado persistente do Loopfyli agora inclui `swing` de 0 a 1 e assinatura `4/4`, `3/4` ou `6/8`; o relógio compartilhado usa a assinatura para decidir o limite de troca de cena e emite o atraso de swing no evento musical. A quantização 1/32 continua preservada.

Tracks agora aceitam pontos de automação para `volume`, `pan`, `reverb`, `delay`, `chorus` e `comp`. O painel permite escolher o alvo, gravar um ponto no passo selecionado e o coordenador aplica interpolação aos nós de áudio da track durante a reprodução. O valor de pan é convertido corretamente entre a representação normalizada da automação e o intervalo estéreo -1..1.

O editor Loopfyli recebeu ações `DESFAZER` e `REFAZER`. O histórico é limitado a 80 estados, limpa o redo após nova edição e interrompe/recicla o áudio do Loopfyli ao restaurar um estado para evitar notas presas ou runtimes antigos. O histórico cobre as mutações realizadas pelo painel; eventos de gravação em tempo real continuam tratados pelo fluxo de gravação e não são falsamente declarados como undo físico.

Foram adicionados testes de round-trip de swing/compasso/automação e teste determinístico do atraso de swing. Validação: `pnpm check` aprovado; `pnpm test` com **93 testes aprovados e 1 ignorado**; `pnpm engine:build` aprovado; `git diff --check` aprovado. A prévia Metro ficou indisponível após um erro interno do watcher Expo/Metro (`DependencyGraph._onHasteChange`), sem erro de TypeScript ou build do engine.

## 8. Correção de paridade — ciclo musical 1/32

Foi corrigido um desvio concreto do Loopfyli: o relógio compartilhado calculava o módulo dos eventos 1/32 usando `track.length * 2`, embora `musicalStep` já estivesse na unidade musical da track. Isso fazia a track durar o dobro na reprodução e quebrava o retrigger no início esperado do ciclo. O módulo agora usa `track.length`; o playhead visual usa a mesma regra.

Foi adicionada regressão que reproduz uma nota no passo 0 e confirma o segundo disparo no passo musical 16 durante uma track de 16 passos em 1/32. Esta etapa altera o motor e o painel, não apenas a aparência. Validação concluída: `pnpm check` aprovado; `pnpm test` com **94 testes aprovados e 1 ignorado**; `pnpm engine:build` aprovado; `git diff --check` aprovado. A validação física Android e a inspeção visual no Preview continuam pendentes.

## 9. Implementação — Piano Roll funcional do Loopfyli

Foi adicionado um Piano Roll visual independente do step grid existente. A grade cobre as notas C3–B4, respeita as colunas 1/16 e 1/32 e permite clicar em uma posição temporal e altura para criar uma nota melódica real no track. Ao clicar em uma célula de nota existente, o evento é selecionado/alternado e continua editável pelo inspector; o evento criado preserva velocity, gate, duração, parte Wave-3 e persistência já existentes.

A implementação reutiliza o mesmo `LoopEvent`, relógio, quantização, mixer, automação e Undo/Redo. Não foi criado um segundo sequenciador nem áudio simulado. O step grid anterior permanece disponível para bateria e edição rápida.

Validação: `pnpm check` aprovado; `pnpm test` com **94 testes aprovados e 1 ignorado**; `pnpm engine:build` aprovado; `git diff --check` aprovado. A confirmação visual no Preview e a confirmação de resposta sonora dependem de interação no navegador; Android físico/MIDI OTG continuam pendentes.

## 10. Validação no Preview e correção de regressão visual

A validação visual do Preview encontrou uma regressão introduzida na etapa anterior: `engine/src/styles.css` havia sido sobrescrito ao adicionar os estilos do Piano Roll, deixando o rack sem layout e exibindo texto sem estilização. O stylesheet completo foi restaurado a partir do checkpoint `46ba199` e os estilos do Piano Roll foram reaplicados por append; o bundle foi regenerado. Capturas desktop e retrato confirmaram novamente o tema neon, o painel de inicialização e a responsividade do rack.

No Preview interativo, o Piano Roll foi aberto e confirmou 24 linhas C3–B4 e 16 colunas; após selecionar 1/32, confirmou 32 colunas. O fluxo criou C3 no step 0, moveu a nota para C4 no mesmo step e criou B4 no step 0.5. Foi corrigido o comportamento para que clicar em outra altura no mesmo step mova a nota existente; clicar na mesma altura continua alternando sua ativação. O evento persistido foi observado no estado real do engine (`loop-track-1`).

O Preview permitiu verificar estado, posição temporal e integração do evento, mas não permite ouvir o áudio fisicamente nesta sessão. Assim, a reprodução sonora permanece classificada como não validada por audição humana/Android; não foi declarada como aprovada.

## 11. Fase 1 do prompt mestre — ciclo de vida do Station Pads
Foi identificada e corrigida uma falha concreta no descarte de Drum Pads: quando o parâmetro de tone criava um `BiquadFilterNode`, o callback `onended` desconectava apenas a fonte e o ganho; o filtro permanecia referenciado pela cadeia até a coleta tardia, aumentando alocações durante disparos rápidos. `engine/src/audio/stage-pads.ts` agora registra o filtro na voz e desconecta fonte, filtro e ganho no encerramento, além de preservar o descarte da cadeia de efeitos individual.
Também foram cancelados os callbacks visuais pendentes do lookahead do metrônomo/loop ao executar `pause()` ou `stop()`. Isso evita que eventos de UI e listeners do clock sejam emitidos depois de uma parada ou panic, sem alterar o agendamento de áudio já enviado ao `AudioContext`.
Validação desta etapa: `pnpm check` aprovado; `pnpm test` com 94 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. A correção é estrutural e verificável no código/testes, mas não equivale a uma medição física de RAM, CPU ou latência no Redmi Note 13.

## 12. Fase 2 — idempotência de vozes e diagnóstico interno
O encerramento forçado de vozes do motor principal agora é idempotente: `killVoice()` ignora uma voz já marcada para release antes de tentar agendar outro `stop()`. A voz é marcada no instante da decisão de encerramento, não apenas quando o `AudioBufferSourceNode` dispara `onended`; isso evita que voice stealing, panic e transições a considerem ativa durante a janela de cauda.
Foi adicionada uma superfície de diagnóstico real ao `MarttEngine`: `activeVoiceCount()` e `activeVoiceCounts()` contam somente vozes ainda não liberadas, por parte, sem expor AudioNodes. O relatório `androidDiagnostics` passou a registrar essas contagens junto de estado do AudioContext, sample rate, latências disponíveis e Worklet. Nenhuma métrica de CPU ou RAM foi inventada.
Validação: `pnpm check` aprovado; `pnpm test` com 94 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. A contagem é verificável no código e no diagnóstico do Preview; latência física, CPU, RAM e estabilidade Android continuam pendentes de hardware real.

## 13. Fase 3 — troca segura de timbre por parte
Foi reproduzida uma race no fluxo `assignInstrumentToPart`: o Wave-3 da parte era parado antes do carregamento assíncrono, mas as vozes SF2 permaneciam tocando até `library.ensure()` terminar. Em bancos grandes ou no fallback do Worker, isso podia sobrepor o timbre antigo ao novo e manter uma cauda audível durante a troca. `MarttEngine.stopPart()` agora encerra somente as vozes da parte solicitada, limpa `lastPitch` e sustain de forma idempotente, preservando as demais partes e o instrumento antigo até a seleção ser concluída. A ação manual de seleção usa esse método antes de iniciar o carregamento.
Esta mudança não altera `panicPerformanceAudio()` nem as trocas de preset completas; ela cobre especificamente a seleção manual de timbre e mantém a possibilidade de fallback. A validação física de estalos, latência e comportamento em SF2 grande permanece pendente de navegador/Android com saída de áudio real.

## 14. Fase 3 — recuperação segura do AudioContext
A auditoria do ciclo de vida encontrou uma falha no auto-resume por gesto: o listener chamava `ctx.resume()` sem aguardar a Promise e verificava `ctx.state` imediatamente, podendo permanecer armado mesmo depois de uma retomada bem-sucedida. A recuperação também tentava retomar o contexto em qualquer mudança de visibilidade, inclusive enquanto a página ainda estava oculta.
`engine/src/audio/engine.ts` agora possui `resumeIfNeeded()`, que reutiliza o único AudioContext, aguarda a retomada e retorna apenas o estado real após a operação. O auto-resume remove os listeners de toque/teclado somente quando o contexto confirma `running`. Os listeners de ciclo de vida ignoram `visibilitychange` oculto e retomam apenas quando a WebView está visível, sem criar vozes, loops ou um novo contexto.
Validação: `pnpm check` aprovado; `pnpm test` com 94 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. O comportamento foi verificado estruturalmente no código e no build. Background/foreground, bloqueio de tela, orientação e recuperação sonora no Redmi Note 13 continuam pendentes de teste físico.

## 15. Fase 4 — auditoria global de integração e regressão
A integração foi revisada a partir de `df07593`, sem commits posteriores. O fluxo atual mantém um único `AudioContext`, um `SharedLoopClock` compartilhado e um único scheduler do Station Pads; não foi encontrado clock duplicado ou criação de contexto adicional. `stopLoopAudio()` cancela timers de Note Off, descarta runtimes Wave-3/FX do Loopfyli e é acompanhado de `loopClock.reset()` no Stop global, recall e panic.
A seleção manual de timbre preserva a correção de `engine.stopPart()`: a limpeza é restrita à parte selecionada, enquanto as outras partes permanecem independentes. O fallback do carregamento continua protegido por `presetLoadGeneration` e `library.ensure()` deduplica cargas concorrentes. As camadas do Station Pads usam `auxNoteOff` antes da troca para permitir crossfade, e `panic()` continua sendo a operação global de liberação.
Não foram feitas alterações especulativas em ganho, Loopfyli, MIDI ou Station Pads porque a inspeção do caminho Interface → estado → áudio não revelou controle decorativo ou regressão reproduzível nesses contratos. A recuperação do AudioContext da etapa anterior permanece a correção funcional desta fase: `resumeIfNeeded()` aguarda a Promise real, não cria contexto, não dispara notas/loops e só é chamado com a página visível ou gesto do usuário.
Validação desta auditoria: repositório em `a4b0e09` antes da alteração; `pnpm check`, `pnpm test` (94 aprovados, 1 ignorado), `pnpm engine:build` e `git diff --check` aprovados após a correção anterior; Preview HTTP 200. Não houve hardware Android/MIDI físico para declarar aprovação de latência, clipping, background, orientação, RAM ou CPU.

## 8. Fase 5 — evolução funcional do Loopfyli
Foram implementadas duas correções funcionais no painel Loopfyli:

- O inspector de evento agora possui `DUPLICAR EVENTO`. A ação clona o evento real da track, preserva nota, velocity, gate, duração, parte ou som de bateria, coloca a cópia no próximo passo da grade vigente (1/4, 1/8, 1/16 ou 1/32), limita a posição ao comprimento musical da track e mantém a alteração dentro do histórico/persistência já existentes.
- A seleção de cena agora é imediata quando o transporte está parado. Durante playback, continua sendo enfileirada para troca quantizada pelo `SharedLoopClock`, evitando alteração fora do compasso.

Essas mudanças corrigem duas lacunas de experiência sem criar controles decorativos nem um relógio adicional. A reprodução continua usando o mesmo modelo de eventos e a mesma integração Wave-3/Drum Pads.
Validação: `pnpm check` aprovado; `pnpm test` com 94 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. A funcionalidade foi validada por inspeção de código e build; teste de áudio físico Android/MIDI OTG permanece pendente.

## 9. Ajuste visual — rack de performance refinado
Foi aplicado um passe visual incremental em `engine/src/styles.css`, sem alterar a lógica de áudio ou os contratos de estado:

- Topbar e navegação foram compactadas e receberam estados ativos com maior contraste, bordas neon e leitura de status.
- O workspace passou a separar visualmente contexto, navegação e controles, com superfícies de rack e sombras mais discretas.
- A faixa de parte/timbre ativo foi reforçada como console contextual, com indicador lateral verde e nome do instrumento mais legível.
- Station Pads recebeu hierarquia visual mais clara entre cabeçalho, tabs, bancos, quick controls e pads ativos.
- Loopfyli recebeu melhor agrupamento visual para transporte, cenas, patterns, grid, Piano Roll e inspector.
- Wave-3 recebeu maior separação entre cabeçalho, ações, seções e controles focados, preservando a identidade Verde Neon.
- Foram adicionados ajustes responsivos para retrato e landscape, sem criar botões ou comportamentos decorativos.

Validação: `pnpm check` aprovado; `pnpm test` com 94 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado; prévia local HTTP 200. Esta etapa é visual e foi validada por inspeção de código, build e carregamento do bundle; Android físico, MIDI OTG e percepção visual em todos os modelos de tela permanecem pendentes.

## 16. Remodelagem funcional — pré-escuta real do editor de Drum Pads
Foi corrigida uma diferença funcional no fluxo de edição do Station Pads: os sliders de Volume, Afinação, Brilho, Reverb individual e Intensidade do efeito atualizavam apenas o rascunho e não eram audíveis até salvar. O editor agora dispara uma pré-escuta real a cada alteração, usando a mesma cadeia `triggerPad` do Drum Pad salvo. Isso faz com que volume, pitch, filtro de tone, reverb, delay, chorus, phaser e compressor tenham impacto imediato antes da confirmação.

Para evitar uma segunda implementação de áudio, `StagePadsEngine.previewPad()` reutiliza `triggerPad()` e mantém somente uma voz de pré-escuta ativa, interrompendo a anterior com fade curto. A fonte pendente importada também é convertida em um slot temporário para receber os mesmos FX. A persistência continua ocorrendo somente em `Confirmar`, e o cancelamento fecha a pré-escuta sem gravar alterações.

Validação desta etapa: `pnpm check` aprovado; `pnpm test` com 94 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. A cadeia foi verificada por código e build; não há declaração de audição humana, latência Android ou MIDI físico nesta sessão.

## 17. Fase 8 — ciclo temporário da edição de Drum Pads
Na auditoria do checkpoint `c092097`, a cadeia de áudio da pré-escuta e da reprodução final estava consistente: ambas usam `StagePadsEngine.triggerPad()` e a mesma composição de volume, afinação, tone, reverb e efeito individual. Bancos, kits, persistência e restauração sanitizam os mesmos campos do `DrumPadSlot`.

Foi encontrada uma diferença concreta no cancelamento: um arquivo recém-importado era colocado no cache de samples durante a pré-escuta, antes de o usuário confirmar o pad. Cancelar o editor não gravava o slot, mas deixava o `AudioBuffer` transitório retido na sessão. A pré-escuta agora aceita `bufferOverride` somente em memória; o registro no cache e a gravação no IndexedDB continuam ocorrendo apenas em `saveDrumPad()`. O pad cancelado não altera o estado persistente nem o cache de samples.

Validação: `pnpm check` aprovado; `pnpm test` com 94 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. O comportamento foi confirmado por inspeção do caminho UI → controller → engine e pelos testes estruturais; audição humana, Android físico e MIDI OTG continuam pendentes.

## 18. Fase 8 — troca de banco Musical com parâmetros sincronizados
Foi encontrada uma inconsistência reproduzível em `StationController.selectMusicalBank()`: a troca carregava as camadas e o novo estado visual, mas só chamava `syncLayers()`. O motor mantinha o volume global, oitava, volumes individuais, envelope e FX do banco anterior. Assim, a UI podia mostrar um banco e o áudio usar parâmetros de outro.

Foi criado o contrato interno `applyMusicalRuntime()` e ele agora é usado tanto no boot/recall (`applyAll()`) quanto na troca de banco. A troca continua desligando as notas ativas antes de carregar as novas camadas, mas agora reaplica imediatamente todos os parâmetros musicais do banco selecionado. Não foi criada uma segunda representação de estado.

Validação: `pnpm check` aprovado; `pnpm test` com 94 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. A validação de audição no navegador/Android ainda depende de reprodução real com dispositivo ou saída de áudio disponível.

## 19. Fase 9 — corrida em trocas rápidas de bancos Musical
O checkpoint `4ba382a` já reaplicava corretamente os parâmetros do banco selecionado, mas a auditoria assíncrona encontrou uma condição de corrida em `syncLayers()`. A geração existente por camada protegia `loadLayer()`, porém não invalidava a sincronização inteira. Uma sincronização antiga podia retomar depois de A → B → C e executar `setLayerMix()` ou `clearLayer()` usando o snapshot do banco anterior.

Correção aplicada: `musicalSyncGeneration` invalida a execução inteira sempre que uma nova sincronização começa. A sincronização verifica a geração antes de cada camada e depois de cada carregamento assíncrono; operações antigas deixam de alterar o engine atual. A proteção por camada foi preservada e não foram adicionados timers ou uma segunda engine.

Regressão determinística adicionada em `tests/engine/station-controller.test.ts`: cria carregamentos pendentes para B e C, seleciona B e C antes da conclusão, resolve B primeiro e confirma que B não é aplicado; depois resolve C e confirma que C é o estado final. O teste passa.

Validação: teste isolado aprovado; `pnpm check` aprovado. A suíte completa, build e `git diff --check` serão executados antes do checkpoint. A reprodução em Android físico, MIDI OTG, latência e avaliação auditiva permanecem pendentes.

## 20. Fase 10 — inicialização concorrente do engine de áudio
Na auditoria do ciclo de vida foi reproduzida uma condição de corrida em `MarttEngine.start()`: chamadas simultâneas podiam observar `started === false` enquanto `loadMeterWorklet()` ainda aguardava. Isso permitia que mais de uma chamada criasse medidor/limitador e conectasse nós ao mesmo destino. O problema não criava outro `AudioContext`, mas podia duplicar a cadeia final de medição/limitação.

Correção aplicada em `engine/src/audio/engine.ts`: `start()` agora compartilha um `startPromise` durante o boot e delega a inicialização real para `startInternal()`. Chamadas concorrentes aguardam a mesma operação; falhas limpam a promessa para permitir uma tentativa posterior. O AudioWorklet, o fallback limiter, a recuperação do contexto e a lógica de visibilidade foram preservados.

Regressão determinística adicionada em `tests/engine/engine-lifecycle.test.ts`: um boot pendente recebe duas chamadas simultâneas e confirma uma única execução; depois de concluído, uma nova chamada inicia outra operação normalmente.

Validação: teste isolado aprovado; `pnpm check` aprovado. Ainda pendem teste com AudioContext real, suspensão/retomada no Android, estabilidade prolongada e audição física.

### Confirmação da Fase 10 — auditoria pós-checkpoint
O estado real foi conferido contra o checkpoint `84b9830`: branch `main`, código local e `origin/main` estavam sincronizados antes desta extensão de teste. `startPromise` e `startInternal()` permanecem presentes, e a proteção de `musicalSyncGeneration` da etapa anterior foi preservada.

Foi acrescentada a cobertura que faltava para falha e retry: quando o boot rejeita, a promessa em andamento é liberada pelo `finally`; uma chamada posterior executa uma nova tentativa. O teste também preserva a cobertura de chamadas simultâneas compartilhando um único boot.

Resultado da confirmação: nenhuma nova alteração no motor foi necessária nesta auditoria. A Fase 10 está confirmada no ambiente automatizado, com limitações físicas explicitamente registradas. Não foram realizados testes no Redmi Note 13, Android físico, suspensão/retomada real de WebView, MIDI OTG, latência física, reprodução prolongada ou avaliação auditiva.

## 21. Fase 11 — corrida no carregamento de samples dos Drum Banks
Na auditoria do Station Pads foi reproduzido um problema no caminho assíncrono de `loadDrumSamples()`. A troca de banco interrompia os sons, mas não invalidava a decodificação pendente: o carregamento do banco anterior podia terminar depois, registrar seu buffer e atualizar `missingSamples` enquanto outro banco já estava ativo. Isso não alterava o áudio do pad atual diretamente, mas podia reter samples antigos e exibir estado de carregamento incorreto.

Correção aplicada em `engine/src/station/controller.ts`: `drumSampleLoadGeneration` invalida uma carga anterior quando uma nova carga começa. A geração é verificada antes de cada pad, após `idbGet`, após `decodeSample`, no tratamento de erro e antes da notificação final. Nenhum AudioContext, cache paralelo, scheduler ou cadeia de FX foi criado.

Regressão determinística adicionada em `tests/engine/station-samples.test.ts`: mantém o sample A suspenso durante a troca para o banco B, resolve A depois da nova carga iniciar e confirma que A não é registrado; B é decodificado e registrado normalmente.

Validação parcial da Fase 11: teste de corrida isolado e `pnpm check` aprovados. A auditoria completa de Musical Pads, 48 Drum Pads, editor, Pad Mix, sets, MIDI físico e áudio Android ainda está em andamento; não declarar a fase concluída antes da suíte completa e das lacunas restantes.


## 14. Correções da auditoria coordenada — baseline 518958b

Esta etapa tratou os defeitos de maior risco confirmados por inspeção coordenada, sem alterar a semântica global de quantização 1/32 nem inventar quantização independente por faixa.

- **Gravação MIDI:** `recordLoopMidi` agora agenda persistência coalescida após Note On e Note Off. Takes com notas ainda abertas são finalizados com duração mínima válida ao encerrar a gravação, parar o transporte ou acionar PANIC, evitando perda no reload e eventos órfãos.
- **PANIC global:** botão do painel, CC123 MIDI e reset de fábrica usam `panicPerformanceAudio()`, que limpa SF2, Wave-3 por parte, Station Pads, Loopfyli, timers, roteamento, sustain e destaques do teclado. Isso elimina o caminho anterior que parava apenas o motor principal.
- **Wave-3:** presets parciais são mesclados sobre `DEFAULT_WAVE3_STATE`, incluindo os três osciladores e todos os sub-blocos. Campos omitidos não herdam valores contaminados de um preset anterior. Foi adicionada regressão determinística.
- **SF2:** `genValue` passou a reconstruir o operando assinado completo de 16 bits. O writer de fixtures foi alinhado à codificação little-endian do padrão para manter testes representativos de bancos externos. Foi adicionada regressão para valores positivos e negativos.

Validação desta etapa: `pnpm check` aprovado; `pnpm test` aprovado com **100 testes aprovados e 1 ignorado**; `pnpm engine:build` aprovado; `git diff --check` aprovado. Nenhuma medição Android, controlador MIDI físico ou audição humana foi realizada; latência, CPU/RAM, WebView, saída estéreo, FX audíveis e qualidade perceptiva continuam pendentes de hardware.


## 15. Correção incremental — relógio de fechamento da gravação MIDI

Foi corrigido um risco de tempo no fechamento de takes do Loopfyli. O caminho anterior calculava a duração final com `performance.now() - loopRecordOrigin`, embora `loopRecordOrigin` pudesse ter sido iniciado por `MidiEvent.timestamp`. Em ambientes Web MIDI/WebView com domínios de timestamp diferentes, isso podia produzir durações exageradas ou inconsistentes.

A correção mantém `loopRecordLastBeat` e `loopRecordLastPerf`: os eventos continuam sendo posicionados pelo timestamp MIDI; ao parar, o take é fechado pelo último beat conhecido mais somente o tempo monotônico transcorrido desde o último evento. O relógio auxiliar é reinicializado no início de cada nova gravação. Nenhuma mudança foi feita no áudio, na quantização, nos instrumentos ou nos módulos Station Pads/Wave-3.

Validação: `pnpm check` aprovado; `pnpm test` aprovado com **100 testes aprovados e 1 ignorado**; `pnpm engine:build` aprovado; `git diff --check` aprovado. A duração ainda depende de validação com controlador MIDI físico para confirmar o comportamento do timestamp específico do dispositivo.

## 16. Correção P0 — contrato de quantização global do Loopfyli

A divergência entre `LiveLoopsState.quantize` e `LoopTrack.division` foi resolvida por contrato explícito: o Loopfyli utiliza uma única grade musical compartilhada. O campo `LoopTrack.division` permanece somente para compatibilidade com arquivos legados e é normalizado para a quantização global durante a sanitização/importação e quando a grade é alterada na UI. Editor, scheduler, playhead, gravação e replay continuam utilizando a mesma resolução global, evitando que um estado legado aparente oferecer quantização independente por track.

Arquivos alterados: `engine/src/loops/loopfyli.ts`, `engine/src/ui/panel-loopfyli.ts` e `tests/engine/loopfyli.test.ts`.

Validação desta etapa: `pnpm check` aprovado; `pnpm test` aprovado com 101 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. A decisão resolve a inconsistência estrutural estática, mas não constitui validação de áudio, latência, MIDI físico ou Android/WebView.


## Fase técnica 2026-11-11 — correções de alto impacto

**Implementado:** o `Delay` passou a religar suas cadeias de feedback em modo normal ou cruzado, de modo que `pingpong=true` usa L→R e R→L em vez de apenas alterar o tempo de uma linha. O `StagePadsEngine.setLoop(false)` agora chama `stop()`, cancelando intervalo e callbacks de tick pendentes. O boot do `main.ts` deixou de marcar sucesso antes de `bootEngine()` terminar: falhas mantêm o painel visível, habilitam “TENTAR NOVAMENTE” e chamadas concorrentes são coalescidas. O Save do Wave-3 passou a persistir em `martt.wave3.<PART>.v1`, mantém a chave legada apenas para PIANO e o cabeçalho mostra parte e preset efetivos.

**Evidência de validação:** `pnpm check` aprovado; `pnpm test` aprovado com 101 testes e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado; prévia local respondeu HTTP 200 após o rebuild.

**Limitações:** ainda não houve audição offline/real do ping-pong, teste instrumentado de descarte de EffectsChain, validação DOM do Save por parte, dispositivo Android, WebView, MIDI físico, medição de latência, CPU/RAM ou validação perceptiva. Esses itens permanecem pendentes e não são declarados concluídos por inspeção estática.


## Fase técnica 2026-11-11 — Worker SF2 e IndexedDB reabrível

**Implementado:** o cliente do Worker SF2 agora marca cada request como concluído antes de resolver/rejeitar, torna `cancel()` idempotente e não envia cancelamento tardio após uma resposta. O Worker remove IDs cancelados também no caminho de erro. A abertura do IndexedDB deixa de ficar permanentemente presa em `null` depois de timeout/erro: a Promise é invalidada para permitir nova tentativa, e uma conexão que chega após o timeout é fechada.

**Evidência de validação:** `pnpm check` aprovado; testes focados de Worker/SF2 aprovados (**16/16**); suíte completa aprovada (**102 testes executáveis, 1 ignorado**); `git diff --check` aprovado. A construção do bundle foi executada nesta fase.

**Limitações:** não foi simulado ainda um IndexedDB real bloqueado em WebView Android, nem medido consumo de memória, tempo de parsing, latência física ou áudio audível. A validação do Worker usa double determinístico; a compatibilidade de Blob URL/Worker em cada Android continua pendente.


## Fase de contratos e imports — 2026-11-11

A auditoria estática do checkpoint `da9b395` percorreu 199 imports relativos e não encontrou caminho executável quebrado. Os imports ESM com extensão `.js` do servidor resolvem para as fontes TypeScript correspondentes; o único alerta adicional veio de um exemplo em comentário. `pnpm check` e `pnpm lint` passaram. Não houve alteração de dependências porque não foi encontrado defeito concreto. A ausência do documento `PLANO_DE_EXECUCAO_FASEADA.md` foi registrada como lacuna documental em `docs/import-contract-audit-2026-11-11.md`.


## Fase de lifecycle do áudio — retorno do Worklet

Foi corrigida uma divergência no `MarttEngine.startInternal()`: depois que o grafo já estava inicializado, uma chamada posterior reiniciava a variável local `worklet` como `false`, mesmo com `meterNode` conectado. O retorno agora começa pelo estado real de `meterNode`, preservando o diagnóstico e o evento `engine-ready` em reinicializações. `pnpm check`, `pnpm test` (**103 aprovados, 1 ignorado**), `pnpm engine:build` e `git diff --check` passaram. A verificação foi determinística; a disponibilidade real de AudioWorklet em Android/WebView continua pendente de hardware.


## Fase Station Pads — migração idempotente e fallback v3 (2026-11-12)

- **Defeito confirmado:** `sanitizeBanks()` recriava IDs de Drum Pads com prefixos sucessivos a cada reabertura do estado, podendo quebrar referências de samples e MIDI Learn.
- **Defeito confirmado:** snapshots v3 antigos sem `musicalBanks`/`drumBanks` descartavam `musical` e `drums` ativos e retornavam aos defaults.
- **Correção aplicada:** IDs já canônicos são preservados; IDs legados recebem prefixo apenas uma vez; bancos ausentes usam o estado ativo como fallback.
- **Evidência:** duas migrações consecutivas retornam os mesmos 48 IDs; snapshot v3 sem arrays preserva oitava, volume musical, kit e volume de bateria.
- **Validação:** `pnpm exec vitest run tests/engine/station.test.ts` — 8/8; `pnpm test` — 105 aprovados, 1 ignorado; `pnpm engine:build` — aprovado; `git diff --check` — aprovado.
- **Limite:** ainda não é validação física de áudio, Android, WebView ou MIDI OTG.

## Fase P1 — lifecycle, FX e seleção MIDI (2026-11-13)

A troca segura de instrumento usa `stopPart()` com fade curto e limpa vozes e pitch da parte antes do novo `InstrumentDef`. O Delay desconecta seus nós internos no `dispose()`, e retriggers/prévias de Drum Pads descartam a cadeia FX anterior. Program Change guarda Bank Select MSB/LSB por canal e tenta o banco de 14 bits com fallback ao banco 0. A persistência de favorito é agendada após a alteração.

**Validação P1:** `pnpm check`, `pnpm test` com 105 testes executáveis e 1 ignorado, `pnpm engine:build` e `git diff --check` aprovados. Áudio perceptivo, Android e MIDI OTG permaneceram pendentes.

## Fase P2 — Loopfyli, MIDI realtime e estabilidade (2026-11-13)

A auditoria confirmou que o scheduler usava `find()` e emitia somente o primeiro evento habilitado no mesmo step. Ele agora emite todos os eventos colidentes em ordem persistida. O editor mantém `selectedEventIndex` para evitar que edição, duplicação ou remoção misturem eventos com o mesmo início.

No MIDI realtime, `MidiInput` agora rastreia entradas vinculadas, remove `onmidimessage` de dispositivos que desapareceram, fornece `dispose()` e é liberado/rearmado em `pagehide/pageshow`. Foram adicionadas regressões determinísticas para colisões Loopfyli e desconexão/dispose MIDI.

**Validação P2:** `pnpm check` aprovado; `pnpm test` aprovado com 107 testes aprovados e 1 ignorado; `pnpm engine:build` aprovado; `git diff --check` aprovado. O processo Metro/Preview caiu com erro interno do Expo Metro (`DependencyGraph._onHasteChange`), portanto a prévia não foi declarada disponível. Android físico, MIDI externo e áudio perceptivo continuam pendentes.

**GitHub:** `gh` está instalado, porém sem autenticação em nenhum host GitHub. Não foi possível confirmar repositório privado, proprietário ou colaboradores; nenhuma credencial, configuração ou colaborador foi alterado.
