# 🤖 Bot de figurinhas para WhatsApp

Bot que roda no seu próprio número. Seu WhatsApp continua normal e o bot só age quando alguém manda um comando.

| Comando | O que faz |
| --- | --- |
| `!fig` | Foto ou figurinha → figurinha (mande com a legenda ou responda a mídia) |
| `!figvideo` | Vídeo ou GIF → figurinha animada sem som (o `!fig` em vídeo faz a mesma coisa) |
| `!fig sem fundo` (ou `!sf`) | **Tira o fundo** da foto e põe contorno branco. `!fig sem borda`: sem o contorno |
| `!fig redondo` · `cortar` · `esticar` | Em círculo, quadrada cortando as bordas, ou esticada |
| `!fig inteira` | Imagem inteira, sem cortar, com a sobra transparente |
| `!fig texto de cima \| texto de baixo` | Legenda estilo meme (foto, vídeo e figurinha animada) |
| `!fig pb` · `fritar` · `espelhar` · `negativo` | Efeitos (foto, vídeo e figurinha animada). Dá pra juntar: `!fig fritar tremer` |
| `!fig tremer` · `zoom` · `glitch` | Efeitos que mexem: foto vira figurinha animada |
| `!fig neon` | Tira o fundo e põe um contorno colorido brilhando, mudando de cor (só foto) |
| `!fig pixel` | Estilo pixel art (foto e vídeo) |
| `!fig rosto` | Acha o rosto e faz uma figurinha redonda só dele (só foto) |
| `!fig desenho` | Transforma a foto em desenho, estilo anime (só foto) |
| `!fig` respondendo um áudio | Figurinha com o som do áudio e as ondinhas mexendo no ritmo |
| `!falar texto` | Figurinha do texto com uma voz lendo (também respondendo uma mensagem) |
| `!colagem` | Mande de 2 a 9 fotos e depois `!colagem`: vira uma figurinha em grade |
| `!gif` | Responda um vídeo (ou mande `!gif` + link) → volta como GIF do WhatsApp, sem som |
| `!figvideo reverso` · `acelerado` · `lento` | De trás pra frente, 2x mais rápido, câmera lenta (no `!figaudio` o som acompanha) |
| `!fig` + link | **Figurinha de link** do TikTok, Instagram, YouTube, X... (`!fig 0:30-0:40 link` pega só esse pedaço) |
| `!figvideo 20s` | Os primeiros 20 segundos do vídeo (até 60 s) |
| `!figvideo 1:30 15s` | 15 s a partir de 1:30 |
| `!figvideo 0:10-0:40` | De 0:10 até 0:40 |
| `!figvideo max` | O máximo (60 s) |
| `!figaudio` (ou `!som`, `!fs`) | **Figurinha com som** 🔊: vídeo (ou link) → figurinha animada com o som dele (aceita os mesmos tempos e efeitos) |
| `!figaudio` + foto/figurinha + áudio | Figurinha com o seu áudio: mande a foto com `!figaudio` respondendo um áudio, ou mande `!figaudio` e depois o áudio |
| Várias fotos de uma vez | Mande um álbum com `!fig` na legenda de uma foto, ou mande as fotos e depois `!fig`: vira todas (até 10) |
| `!quote` (ou `!q`) | Responda uma mensagem de texto → figurinha estilo print do WhatsApp, com nome e foto de quem mandou. `!quote texto` faz no seu nome |
| `!emojimix 😂+🔥` (ou `!mix`) | Junta dois emojis (Emoji Kitchen do Google) |
| `!salvar nome` | Responda uma figurinha → guarda na sua coleção |
| `!f nome` | Manda uma figurinha que você salvou |
| `!salvas` · `!apagar nome` | Lista as suas / apaga uma |
| `!ttp texto` | Figurinha de texto |
| `!attp texto` | Texto piscando nas cores do arco-íris |
| `!toimg` | Responda uma figurinha → vira foto (ou vídeo, se for animada) |
| `!renomear Pack \| Autor` | Responda uma figurinha → mesma figurinha com seu nome de pacote |
| `!menu` | Lista os comandos |
| `!ativar` / `!desativar` | (só o dono) libera ou bloqueia o bot no grupo |

Por padrão a figurinha sai **quadrada e cheia**: o bot corta o mínimo para virar quadrado, sem esticar. Em foto/vídeo em pé ele corta mais de baixo do que de cima, porque rosto e legenda costumam ficar em cima. Antes disso tira barras pretas e margens lisas (print, vídeo repostado). Imagem comprida demais para cortar (mais de 2:1, tipo print de conversa) e imagem que já tem fundo transparente (PNG recortado, figurinha) vão inteiras, com a sobra transparente. Para não cortar nada, use `!fig inteira`.

Sem tempo, o vídeo vira figurinha com os primeiros 10 s. Dá pra misturar tudo: `!fig redondo fritar 15s kkkk` (as opções vêm antes; a partir da primeira palavra que não é opção, é legenda).
Vídeos de até 2 GB (baixados direto pro disco). Enquanto processa qualquer pedido, o bot reage com ⏳ na mensagem.

### Downloads da primeira vez

Quando liga pela primeira vez, o bot baixa sozinho (em segundo plano, ele já funciona enquanto isso):

- **o modelo de tirar fundo** (~180 MB, para `dados/modelos`): IS-Net/DIS (Apache 2.0), na versão ONNX do projeto [rembg](https://github.com/danielgatis/rembg). Roda no seu PC: a foto não vai pra lugar nenhum. O arquivo é conferido pelo SHA-256.
- **os modelos de rosto, desenho e voz** (~70 MB juntos, para `dados/modelos`), também conferidos pelo SHA-256:
  detector de rosto [Ultra-Light-Fast-Generic-Face-Detector-1MB](https://github.com/Linzaer/Ultra-Light-Fast-Generic-Face-Detector-1MB) (MIT),
  [AnimeGANv3](https://github.com/TachibanaYoshino/AnimeGANv3) estilo Hayao (o autor libera só pra uso não comercial) e
  a voz pt-BR "edresson" do [Piper](https://github.com/rhasspy/piper) (treinada no TTS-Portuguese-Corpus, CC BY 4.0).
  O texto vira fonemas com o [eSpeak NG](https://github.com/espeak-ng/espeak-ng) (pacote `espeak-ng`, licença GPL-3.0).
- **o [yt-dlp](https://github.com/yt-dlp/yt-dlp)** oficial (para `dados/bin`), usado na figurinha de link. Ele é conferido pelo SHA-256 publicado no próprio release e se atualiza sozinho uma vez por dia, porque os sites mudam muito. Para o YouTube ele usa o Node que roda o bot (o yt-dlp recomenda Node 22 ou mais novo pra isso). Vídeo privado ou que pede login (comum no Instagram) não dá pra baixar.

### Onde ficam as coisas

- `dados/salvas/`: as figurinhas salvas, uma pasta por pessoa (cada um só vê as suas).
- `dados/nomes.json`: os nomes que as pessoas usam no WhatsApp, pro `!quote` mostrar o nome certo. Só guarda de quem falou em conversa onde o bot está liberado, e fica só no seu PC.
- Fotos e vídeos sem comando ficam **só na memória** por 3 minutos (pra quem manda as fotos e depois `!fig`); nada é baixado sem comando.

A tabela do `!emojimix` (`src/emojimix.json.gz`) foi gerada a partir do `metadata.json` do projeto [xsalazar/emoji-kitchen-backend](https://github.com/xsalazar/emoji-kitchen-backend); as imagens vêm do servidor do Google na hora.

## Como rodar

Precisa só do **Node.js 20 ou mais novo** ([nodejs.org](https://nodejs.org)). O ffmpeg já vem junto.

**Windows:** dê dois cliques em `iniciar.bat` (ele instala o que falta sozinho, inclusive quando chega função nova).
**Linux/Mac:** `npm install` e depois `npm start`.

1. Aparece um QR code: no celular, **WhatsApp > Aparelhos conectados > Conectar aparelho**.
   Prefere código em vez de QR? Coloque o número em `numeroParaCodigo` no `config.js` (ele é criado na primeira vez).
2. Nos grupos onde quiser o bot, mande `!ativar` do seu celular.

Rodando no seu número, não precisa preencher `dono`: o que você digita já conta como dono.
Só preencha se o bot estiver num chip separado.

O login fica salvo na pasta `sessao/`. Ela vale como o seu WhatsApp logado: **nunca compartilhe** (ela já fica fora do Git).
Para desconectar, remova o aparelho no celular e apague a pasta `sessao/`.

## No seu número pessoal: o que muda e o que não muda

- O bot entra como um **aparelho conectado**, igual ao WhatsApp Web.
- Ele **não** marca mensagens como lidas, **não** recusa ligações e **não** baixa seu histórico completo.
- Ele também **não** fica como "online" (`markOnlineOnConnect: false`). Essa é a opção que a Baileys indica pro celular continuar recebendo notificação.
- Mensagem comum, foto sem comando e comando que ele não conhece: o bot ignora.
- Quando ele responde, aparece "digitando…" por um ou dois segundos na conversa, como se fosse você.
- Os comandos que **você** digita também funcionam (`meusComandos: true`).

## Para evitar bloqueio

Nenhum bot não oficial é 100% seguro: a Baileys é um cliente não oficial, e isso vai contra os termos do WhatsApp. O risco existe; o que dá pra fazer é ficar longe do comportamento de spam. O bot já faz isto:

- só responde a comandos e nunca manda mensagem por conta própria;
- processa um pedido por vez, com limite por pessoa (4/min) e geral (15/min); quem insiste recebe **um** aviso e depois é ignorado;
- ignora mensagens acumuladas enquanto estava desligado (não sai respondendo tudo de uma vez quando liga);
- em grupo, só responde onde você mandou `!ativar`;
- espera um tempinho aleatório antes de responder;
- guarda os dados dos grupos em cache (não fica consultando o servidor a cada envio);
- reconecta com espera crescente se a conexão cair, e para de vez se você desconectar pelo celular.

O que fica com você:

- se puder, use um **chip separado**; se o número for banido, você não perde o seu;
- não coloque o bot em grupo grande de desconhecidos, nem deixe `grupos: 'todos'`;
- rode uma cópia só do bot por número;
- mantenha a Baileys atualizada quando sair versão nova (o número dela está fixo no `package.json`).

## Sobre a figurinha com som

É um recurso **novo** no WhatsApp: foi encontrado no beta 2.26.41 do Android em out/2026 e ainda está sendo liberado aos poucos. O formato não é documentado: a estrutura usada aqui veio de engenharia reversa publicada em
[coelhobugado/whatsapp-figurinhas-com-som](https://github.com/coelhobugado/whatsapp-figurinhas-com-som) (MIT). Então:

- quem recebe precisa de um WhatsApp que já tenha o recurso; senão, vê a figurinha sem som;
- uma atualização do WhatsApp pode mudar o formato; se o envio falhar, o bot manda a figurinha e o áudio separados.

Limites: até 60 s (som em Ogg/Opus mono 48 kHz). Figurinha parada até 100 KB; animada até 500 KB quando tem até 10 s (o limite oficial do WhatsApp) e até 1000 KB quando é mais longa (`kbFigurinhaLonga` no `config.js`). Outros bots mandam figurinhas maiores que 500 KB, mas isso não é oficial: se alguém não conseguir ver as longas, baixe pra 500. O bot vai diminuindo qualidade, fps e tamanho sozinho até caber.

## Testes

```
npm test
```

Testa as conversões, o formato da figurinha com som e conversas simuladas, tudo sem precisar do WhatsApp. Também serve pra conferir se o ffmpeg da sua máquina tem o que precisa.

## Quando algo não funciona

A janela do bot mostra cada comando que chega (`📩 !fig de Fulano`), se deu certo (`✓ pronto`) ou o erro (`✗ falhou`).
Se aparecer `⚠️ chegou uma mensagem ... que eu não consegui ler`, é a criptografia do aparelho recém-conectado: o WhatsApp costuma reenviar sozinho; se não vier, peça pra pessoa mandar de novo.
Comando em grupo não ativado aparece como `· ignorei`. Os avisos internos da Baileys ficam em `dados/baileys.log`.

## Configuração

Tudo no `config.js`: prefixo, dono, nome do pacote/autor, regras de grupo e privado, limites e figurinha automática no privado (desligada por padrão).
Para ver os logs internos da Baileys: `LOG_BAILEYS=info npm start`.
