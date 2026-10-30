# Integração do GeneralUser GS

## Fonte e validação

O banco foi obtido em 30/10/2026 a partir da página oficial de S. Christian Collins:

- https://www.schristiancollins.com/generaluser
- Download oficial informado na página: GeneralUser GS 2.0.3 com documentação rev. 6.

O arquivo incluído no projeto é `engine/assets/soundfonts/GeneralUser-GS.sf2`.

SHA-256 do SF2 integrado:

```text
9575028c7a1f589f5770fccc8cff2734566af40cd26ed836944e9a5152688cfe
```

O ZIP oficial foi testado com `unzip -t` e o SF2 foi validado pelo parser interno do Martt Stage Keys.

## Conteúdo confirmado pelo parser

- Nome interno: `GeneralUser GS 2.0.3 BETA`.
- 287 presets encontrados no arquivo.
- 324 instrumentos encontrados.
- 16.046.831 amostras PCM indexadas.
- 274 presets com Program Change identificável.
- O preset inicial inclui `Grand Piano`, seguido por pianos elétricos, bells, strings, synths e outros instrumentos reais do banco.

A página oficial descreve o banco como compatível com General MIDI/GS e informa 261 instrumentos e 13 kits; a contagem interna de presets inclui variações/bancos adicionais presentes na versão atual baixada.

## Licença e atribuição

O texto original foi preservado em `engine/assets/soundfonts/GeneralUser-GS-LICENSE.txt`, extraído do pacote oficial. A licença do trabalho permite uso privado e comercial e uso em projetos de software, incluindo modificação do banco ou de seu empacotamento. A licença também registra uma ressalva do autor sobre a procedência histórica de algumas amostras; por isso o texto original não foi alterado nem removido.

A atribuição usada no bundle é: `GeneralUser GS 2.0.3 — S. Christian Collins`.

## Integração técnica

O build mantém o SF2 como asset binário externo para não transformar o bundle do engine em um arquivo gigante. Na Web, o servidor expõe `/soundfonts/GeneralUser-GS.sf2`; no Android, o Expo Asset é lido pelo host nativo e transferido ao WebView em blocos. No boot, a biblioteca importa o banco uma única vez para o IndexedDB, analisa os presets reais e os exibe na biblioteca SF2. O banco de demonstração anterior continua disponível como fallback quando o asset oficial não estiver presente.

O fluxo existente de carregamento assíncrono, cache de documentos, seleção de instrumento, Note On/Off, velocity, sustain, pitch bend, modulação, MIDI Program Change e efeitos não foi substituído.

## Limitações verificáveis

A validação executada nesta etapa confirma parsing, metadados, presets e Program Changes. A confirmação de latência, qualidade perceptiva e consumo de memória depende de executar o APK em aparelhos Android reais; a engine WebView não permite declarar uma medição de áudio nativo apenas com o teste local.
