// Configuração do bot.
// Na primeira vez que você rodar `npm start`, este arquivo é copiado para config.js.
// Edite o config.js (ele não vai para o GitHub) e reinicie.

export default {
  prefixo: '!',

  // Se o bot roda no SEU número, pode deixar vazio: o que você digita já conta como dono.
  // Se ele roda num chip separado, coloque aqui o seu número com 55 + DDD (ex.: '5531999998888').
  // O dono pode usar !ativar e !desativar nos grupos.
  dono: [],

  // Preencha com o número do WhatsApp que o bot vai usar (55 + DDD) para conectar
  // por CÓDIGO (WhatsApp > Aparelhos conectados > Conectar com número de telefone).
  // Deixe vazio para conectar por QR code.
  numeroParaCodigo: '',

  // O bot roda no seu número: ele só age quando alguém (ou você) manda um comando.
  // true = os comandos que VOCÊ digita também funcionam.
  meusComandos: true,

  // Nome do pacote e autor que aparecem ao tocar na figurinha.
  figurinha: {
    pack: 'Bot do Saulo',
    autor: 'feito no zap',
  },

  // 'ativados' = só responde em grupos onde você mandou !ativar (recomendado)
  // 'todos'    = responde a comandos em qualquer grupo
  grupos: 'ativados',

  // Quem pode usar no privado: 'todos' | 'dono' (só você) | 'nenhum'
  privado: 'todos',

  // Foto/vídeo mandado no privado SEM comando vira figurinha sozinho.
  // Deixe false se o bot estiver no seu número pessoal.
  figAutomaticaNoPrivado: false,

  limites: {
    porPessoaPorMinuto: 4,    // pedidos por pessoa a cada 60 s
    globalPorMinuto: 15,      // pedidos no total a cada 60 s
    filaMaxima: 8,            // pedidos esperando ao mesmo tempo
    tamanhoMaximoMB: 2048,    // tamanho máximo do vídeo recebido (2 GB; vai direto pro disco)
    segundosPadrao: 10,       // quanto do vídeo usar quando a pessoa não diz o tempo
    segundosMaximo: 60,       // o máximo que dá pra pedir (!fig 60s, !fig max)
    // Até 10 s a figurinha animada fica em até 500 KB (o limite oficial do WhatsApp).
    // Mais longa que isso, pode ir até este tamanho. Se alguém não conseguir ver as
    // figurinhas longas, baixe para 500.
    kbFigurinhaLonga: 1000,
    esperaSegundos: 120,      // tempo para mandar a 2ª parte do !figaudio (foto ou áudio)
    tempoMaximoPedidoSegundos: 300, // se um pedido travar, desiste depois disso pra não parar a fila
  },

  // Atraso "humano" antes de responder (ms), sorteado entre os dois valores.
  atrasoResposta: [800, 2200],
};
