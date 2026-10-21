# MARTT STAGE KEYS no computador

## O que foi implementado

O projeto continua sendo **Expo + React Native**, com uma versão web via **Expo Metro** e um engine de áudio Web Audio dentro de iframe/WebView. Para computadores, foi adicionada uma camada PWA mínima:

- nome instalável: **Martt Stage Keys**;
- manifesto em `/manifest.webmanifest`;
- ícones de 192×192 e 512×512;
- modo de abertura `standalone`;
- orientação preferencial horizontal;
- atalho/instalação oferecido pelo navegador.

Não foi adicionado service worker. Portanto, esta entrega **não promete funcionamento offline** e não transforma o app web em um aplicativo nativo.

## Instalar no Windows ou Linux

1. Abra o endereço publicado do Martt Stage Keys no Chrome ou Edge.
2. Procure o ícone de instalação na barra de endereço ou abra o menu do navegador.
3. Escolha **Instalar Martt Stage Keys** / **Install Martt Stage Keys**.
4. Confirme. O app abrirá em uma janela própria e poderá ser fixado no menu Iniciar ou na barra de tarefas.

Se a opção de instalação não aparecer, use o menu **Mais ferramentas → Criar atalho** e marque **Abrir como janela**, quando essa opção estiver disponível.

## Instalar no macOS

1. Abra o endereço no Chrome ou Edge.
2. Use o botão de instalação na barra de endereço, se aparecer.
3. Alternativamente, use **Mais ferramentas → Criar atalho** e marque **Abrir como janela**.
4. O atalho poderá ser movido para o Dock ou para a mesa.

O Safari pode salvar a página como atalho, mas o comportamento de instalação PWA e de áudio/MIDI pode variar. Chrome e Edge são a primeira opção para teste.

## Compatibilidade e limites

- O acesso web depende de HTTPS e de o servidor estar publicado.
- O áudio precisa ser liberado pelo primeiro toque/clique em **LIGAR ENGINE**.
- MIDI Web e a latência dependem do navegador, sistema operacional, permissões e dispositivo MIDI. Não são garantidos apenas pela instalação PWA.
- O Station Pads, arquivos de áudio importados, SF2 e recursos de baixa latência precisam ser testados no computador real.
- A versão Android original continua usando o caminho Expo/React Native e não depende do manifesto PWA.
- Esta versão não inclui cache offline nem instalação nativa para Windows/macOS.
