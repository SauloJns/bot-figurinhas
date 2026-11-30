# 🤖 Bot de figurinhas para WhatsApp

Bot que roda no seu próprio número. Seu WhatsApp continua normal e o bot só age quando alguém manda um comando.

| Comando | O que faz |
| --- | --- |
| `!fig` | Foto ou figurinha → figurinha (mande com a legenda ou responda a mídia) |
| `!figvideo` | Vídeo ou GIF → figurinha animada sem som (o `!fig` em vídeo faz a mesma coisa) |
| `!fig redondo` · `cortar` · `esticar` | Em círculo, quadrada cortando as bordas, ou esticada |
| `!fig inteira` | Imagem inteira, sem cortar, com a sobra transparente |
| `!fig texto de cima \| texto de baixo` | Legenda estilo meme (foto, vídeo e figurinha animada) |
| `!figvideo 20s` | Os primeiros 20 segundos do vídeo (até 60 s) |
| `!figvideo 1:30 15s` | 15 s a partir de 1:30 |
| `!figvideo 0:10-0:40` | De 0:10 até 0:40 |
| `!figvideo max` | O máximo (60 s) |
| `!figaudio` (ou `!som`, `!fs`) | **Figurinha com som** 🔊: vídeo → figurinha animada com o som dele (aceita os mesmos tempos) |
| `!figaudio` + foto/figurinha + áudio | Figurinha com o seu áudio: mande a foto com `!figaudio` respondendo um áudio, ou mande `!figaudio` e depois o áudio |
| `!ttp texto` | Figurinha de texto |
| `!attp texto` | Texto piscando nas cores do arco-íris |
| `!toimg` | Responda uma figurinha → vira foto (ou vídeo, se for animada) |
| `!renomear Pack \| Autor` | Responda uma figurinha → mesma figurinha com seu nome de pacote |
| `!menu` | Lista os comandos |
| `!ativar` / `!desativar` | (só o dono) libera ou bloqueia o bot no grupo |

Por padrão a figurinha sai **quadrada e cheia**: o bot corta o mínimo para virar quadrado, sem esticar. Em foto/vídeo em pé ele corta mais de baixo do que de cima, porque rosto e legenda costumam ficar em cima. Antes disso tira barras pretas e margens lisas (print, vídeo repostado). Imagem comprida demais para cortar (mais de 2:1, tipo print de conversa) e imagem que já tem fundo transparente (PNG recortado, figurinha) vão inteiras, com a sobra transparente. Para não cortar nada, use `!fig inteira`.

Sem tempo, o vídeo vira figurinha com os primeiros 10 s. Dá pra misturar tudo: `!fig redondo 15s kkkk`.
Vídeos de até 2 GB (baixados direto pro disco). Enquanto processa vídeo, o bot reage com ⏳ na mensagem.

## Como rodar

Precisa só do **Node.js 20 ou mais novo** ([nodejs.org](https://nodejs.org)). O ffmpeg já vem junto.

**Windows:** dê dois cliques em `iniciar.bat`.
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
