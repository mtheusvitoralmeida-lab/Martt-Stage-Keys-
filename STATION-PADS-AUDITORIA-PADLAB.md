# Auditoria funcional PadLab → Station Pads

## Escopo e evidências

A análise foi feita a partir das capturas `1000114651.jpg` e `1000114652.jpg` e dos vídeos fornecidos (`1000114393.mp4`, `1000114653.mp4`, `1000112980.mp4` e `1000112979.mp4`). A referência permite confirmar comportamento visual e, em alguns trechos, comportamento sonoro. Ela não permite confirmar o código interno, a persistência após reinício ou a implementação de MIDI/importação do PadLab.

## Comportamentos observáveis

- Tela principal dedicada com barra superior de atalhos, Musical Pads cromáticos e Drum Pads.
- Musical Pads em grade de 12 notas, de C a B. O toque curto ativa o pad; em trechos observados, o modo é latch/toggle para sons contínuos.
- Drum Pads respondem ao toque com flash visual temporário e som correspondente.
- Botão de parada global interrompe o som contínuo.
- Bottom sheets para BPM/Tap Tempo, Set List, notação, Pad Mix, Sons de Pads, Drum Kits, Sample Drum e Salvar Set.
- Pad Mix apresenta camadas BASE/CH2/CH3/CH4 com volumes separados; o vídeo mostra mudança audível enquanto os faders são ajustados.
- Lista Sons de Pads permite rolagem e marca o item selecionado.
- Lista Drum Kits permite rolagem, seleção e atualização dos sons da grade.
- Pressão longa é inferida para abrir o editor de Musical Pad, pois toque curto reproduz o pad e o menu de cor/MIDI aparece sem troca de tela principal.
- Editor de Musical Pad mostra cor do bloco, mapeamento MIDI e limpeza do mapeamento.
- Editor de Drum Pad mostra seleção de amostra/categoria, parâmetros de efeito e cor; a análise não prova quais algoritmos estão atrás de cada controle.
- Arpejador e sequenciador aparecem nos vídeos, mas o material não especifica seus contratos completos nem está sendo apresentado como recurso confirmado do Station Pads atual.

## Comparação com o código atual

| Área | Situação encontrada | Ação realizada |
|---|---|---|
| Entrada independente | `main.ts` usa `ui.tab = "PADS"`; o ciclo de renderização deixa somente o painel PADS visível e o retorno chama `ui.tab = "KEYS"`. | Mantido e validado como ambiente independente dentro do mesmo app, sem segundo APK e sem sobreposição do teclado. |
| Logo/identidade | `buildStagePadsPanel()` renderiza a marca SVG Station Pads; o atalho principal possui `aria-label`, título e estado ativo. | Mantido; não foi substituído por texto decorativo. |
| Bancos | `StagePadsState` possui seis bancos musicais e seis bancos de bateria; IDs dos 48 slots são únicos. | Mantido; migração e isolamento cobertos por testes. |
| Musical Pads | 12 blocos cromáticos acionam `StationController.padPress/padRelease`, camadas reais do `StagePadsEngine`, modo LATCH/HOLD/SOLO e MIDI. | Adicionada pressão longa de 700 ms para abrir o editor sem remover o toque curto. |
| Drum Pads | O toque chama `triggerPad()` com buffer factory ou sample decodificado; o hold abre o editor. | Mantido e verificado; importação valida assinatura, decodificação, duração e silêncio. |
| Biblioteca/pré-escuta | Timbres Station, fábrica Martt e SF2 são listados; pré-escuta só confirma sucesso após carregar o instrumento. | Mantido. |
| Editor Musical | Cor, volume por nota, MIDI Learn e limpar mapeamento eram reais. | Mantido; pressão longa tornou o fluxo semelhante ao observado. |
| Editor Drum | Nome, cor, volume, pitch, brilho, sample/fábrica, MIDI, role de loop, confirmar/cancelar/excluir já eram reais. | Adicionado `reverb` individual persistente, com slider no editor e envio para um `EffectsChain` próprio do disparo. |
| Efeitos globais | Musical e Drums já tinham barramentos independentes com reverb, delay sincronizado, filtro e compressor. | Mantido; o reverb individual não substitui o barramento global. |
| Sets | `StationSetManager` salva, carrega, duplica, renomeia e exclui sets usando armazenamento persistente. | Mantido. O vídeo de referência inicia/cancela o salvamento, portanto a persistência do PadLab não foi presumida. |
| Clock | BPM, Tap Tempo, metrônomo, loop e parada usam o clock do `AudioContext`. | Mantido. |

## Arquitetura aplicada

1. `main.ts` controla a troca de ambiente e não recria o motor ao abrir/fechar Station Pads.
2. `StationController` concentra estado, migração, persistência, seleção de bancos, biblioteca, MIDI Learn, importação e sets.
3. `stage-pads.ts` usa partes auxiliares do motor principal para Musical Pads e buffers decodificados para Drum Pads.
4. Cada disparo de Drum Pad usa seu volume, pitch, brilho e agora seu reverb individual; o processamento é criado somente quando o envio de reverb é maior que zero.
5. `panel-stage-pads.ts` é apenas a camada de interação: toque curto, pressão longa, sheets, confirmação e cancelamento chamam APIs reais do controlador.
6. `logic.ts` sanitiza estados antigos; campos de reverb ausentes recebem valor seguro, preservando bancos existentes.

## Testes executados

- `pnpm check`: TypeScript aprovado.
- `pnpm engine:build`: bundle web recompilado.
- `pnpm test`: 62 testes aprovados; 1 teste de logout foi pulado por configuração externa.
- Testes de Station Pads: seis bancos musicais, seis bancos de bateria, 48 IDs exclusivos e migração v2→v3 aprovados.
- `git diff --check`: sem whitespace inválido.
- Preview HTTP: endpoint respondeu `200 text/html`.

## Limitações que não foram presumidas

- O vídeo não prova que o PadLab salva e restaura dados após reiniciar; isso foi implementado e testado no Station pelos contratos próprios do projeto, não atribuído ao PadLab.
- O vídeo não demonstra a implementação interna de MIDI Learn, importação de samples ou velocidade/velocity; apenas mostra menus e interações. O Station usa seus próprios fluxos reais e reporta erros de arquivo.
- Os vídeos exibem arpejador e sequenciador, mas não fornecem especificação suficiente para afirmar que o Station Pads atual deve reproduzi-los. Eles não foram simulados como se já existissem.
- O vídeo não informa o algoritmo ou parâmetros exatos do tipo de reverb. O Station implementa reverb real por convolução, mas não afirma reproduzir os nomes de presets do PadLab.
- Baixa latência absoluta não é prometida; o caminho atual evita decodificação no toque, pré-aquece kits e usa agendamento no AudioContext, mas o resultado final depende do navegador/dispositivo.
