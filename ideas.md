# ideas.md — MARTT STAGE KEYS (brief de design)

Direção **definida pelo usuário** (tema escuro, preto/grafite, detalhes verde-claro, displays
digitais, medidores, teclado virtual, faders e knobs, inspirado em equipamentos musicais
profissionais, prioridade smartphone em modo retrato). Não há brainstorm de alternativas:
a direção acima é a referência.

## 1. Essência

Um **rack de palco dentro do celular**. A tela deve parecer um equipamento — não um app de
consumo. Preto profundo, painéis usinados, LEDs de estado, displays de sete segmentos
modernos e um único acento luminoso verde-claro. A hierarquia é sempre:
**informação de performance > controles > decoração** (decoração não existe).

- Movimento de design: instrumento de palco / rack pro-audio, estética "console de mixagem".
- Princípios: (1) todo controle acende, move e responde; (2) nada de botão decorativo;
  (3) leitura instantânea à distância de braço; (4) alvo de toque generoso (≥44 px) mesmo
  com muitos controles; (5) o estado do áudio é sempre visível.
- Paradigma de layout: **header fixo + área de trabalho em abas + teclado fixo na base**.
- Elementos-assinatura: fader vertical com trilho escavado, knob com indicador luminoso,
  display digital monoespaçado, medidor L/R segmentado, LED verde de "engine on".
- Filosofia de interação: arraste direto e contínuo (nunca stepper), modo fino por arraste
  relativo, toque duplo = reset, toque longo = MIDI LEARN, feedback tátil opcional.
- Animação: curta (90–160 ms), apenas funcional — LED acende, medidor pulsa, knob gira,
  tecla afunda. Sem animações decorativas.
- Tom de voz: técnico, direto, em português, rótulos curtos em caixa alta.

## 2. Cor (valores concretos)

| Token | Valor | Uso |
|---|---|---|
| `--bg` | `#07090A` | fundo do app |
| `--panel` | `#0E1113` | painel |
| `--panel-2` | `#14181B` | painel elevado / trilho |
| `--line` | `#232A2E` | bordas, separadores |
| `--accent` | `#7CFF9B` | verde-claro: LED, valor, arco de knob, fader ativo |
| `--accent-dim` | `#3FA05E` | acento apagado |
| `--display` | `#B8FFD0` | texto de display digital |
| `--text` | `#E6EDE9` | texto primário |
| `--muted` | `#8A9791` | rótulos secundários |
| `--clip` | `#FF5A4D` | clip / mudo |
| `--warn` | `#FFC24D` | avisos, solo |

## 3. Tipografia

- Rótulos e títulos: sans condensada, caixa alta, `letter-spacing: .08em`, peso 600–700
  (`Oswald`-like → fallback `system-ui`, `Roboto Condensed`).
- Displays e valores: monoespaçada tabular (`ui-monospace, "SF Mono", "Roboto Mono",
  "DejaVu Sans Mono", monospace`), dígitos alinhados, verde-claro.
- Nomes de preset/instrumento: sans normal, peso 600.

## 4. Telas (abas da área de trabalho)

1. **KEYS** — palco: display digital grande (preset, instrumento, nota), medidores L/R,
   rodas de PITCH e MOD, oitava (−/＋), transpor, GLIDE on/off + tempo, SUSTAIN, atalho de
   preset anterior/próximo, indicador de zonas ativas.
2. **MIXER** — 10 faders verticais (MASTER, PIANO, RHODES, STRINGS, PAD, SYNTH, LEAD, BELL,
   BASS, FX) com trilho, cursor, escala em dB, valor em dB, nome do timbre da parte,
   botões MUTE/SOLO e pan por parte; medidores por parte.
3. **FX** — knobs: BAND EQ (LOW/MID/HIGH + freq. do médio), COMPRESSOR (THRESH, RATIO,
   ATTACK, RELEASE, MAKEUP) com medidor de redução de ganho, REVERB (SIZE, DECAY, DAMP,
   MIX), DELAY (TIME, FEEDBACK, MIX, PING-PONG), CHORUS (RATE, DEPTH, MIX, SPREAD),
   GLIDE (TIME).
4. **SOUND** — biblioteca: abas **FACTORY SOUNDS / MY SF2 / IMPORTED / FAVORITES**, busca,
   categorias, estrela de favorito, exclusão, e botão **ADD SF2**; ao importar, mostra
   nome do arquivo, tamanho, sample rate, bancos, presets, instrumentos e Program Change.
5. **PRESET** — lista de presets com favorito, e ações **SAVE, SAVE AS, DUPLICATE, DELETE,
   FAVORITE, IMPORT, EXPORT**.
6. **MIDI** — estado do dispositivo (nome/porta), **MIDI MONITOR** (log ao vivo),
   **MIDI LEARN** (arma controle, vincula CC), tabela de mapeamentos, filtro por canal.
7. **ZONES** — por parte: FULL / LAYER / LEFT / RIGHT, split point (nota, arrastável e
   também selecionável no teclado), visual das zonas, exemplo rápido
   "BASS à esquerda + PIANO à direita" e "PIANO + STRINGS + PAD em layer".

## 5. Fluxos principais (toque a toque)

**Tocar um som**: KEYS → tecla (afunda e acende) → som sai; arrastar para cima na tecla
aumenta velocity; `−/+` muda a oitava; roda PITCH arrasta e volta ao centro.

**Mixar**: MIXER → arrastar fader PIANO para baixo → valor em dB cai e o nível real cai;
tocar MUTE → LED vermelho e parte silencia; tocar SOLO → só aquela parte toca.

**Montar layer**: ZONES → PIANO = LAYER, STRINGS = LAYER, PAD = LAYER → tocar uma tecla →
três timbres juntos, cada um com seu fader em MIXER.

**Montar split**: ZONES → SPLIT POINT = C4 (arrastar no teclado) → BASS = LEFT,
PIANO = RIGHT → teclas abaixo de C4 tocam BASS, acima tocam PIANO.

**Importar SF2**: SOUND → ADD SF2 → seletor de arquivo do sistema → análise (bancos,
presets, instrumentos, Program Change) → entra em MY SF2/IMPORTED → tocar "usar" →
a parte ativa passa a tocar o preset escolhido.

**Aprender MIDI**: MIDI → LEARN → tocar o controle desejado (ex.: fader STRINGS) →
"aguardando CC…" → mexer um knob do teclado MIDI → vínculo criado e listado.

**Salvar preset**: PRESET → SAVE AS → nome → salva SoundFont, instrumento, volume, pan,
transpose, octave, EQ, compressor, efeitos, glide, layers, split e MIDI mappings.

**Detectar nota por áudio**: MIDI indisponível → KEYS → "AUDIO NOTE DETECTION" →
permitir microfone → display mostra nota + oitava + cents com o rótulo **AUDIO — NÃO É MIDI**.

## 6. Marca

Símbolo: monograma "M" formado por **teclas de piano em perspectiva** sobre fundo grafite,
com uma barra de LED verde-claro (metáfora: teclado + medidor de nível). Ícone quadrado
1:1, sangrado até as bordas, sem cantos arredondados embutidos, sem texto, sem gradiente
complexo. Mesma identidade em ícone, splash, favicon e ícones adaptativos Android.
