// Simula conversas (WhatsApp falso) e confere o que o bot responde. Rode: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ffmpeg, probe } from '../src/ffmpeg.js';
import { criarBot, lerOpcoes, menu } from '../src/bot.js';
import { getStickerInfo, isAnimatedWebp } from '../src/exif.js';
import { imagemParaFigurinha } from '../src/media.js';

const EU = '5531988887777'; // dono (com o 9)
const EU_SEM_9 = '553188887777';
const AMIGO = '5531911112222@s.whatsapp.net';
const GRUPO = '120363000000000000@g.us';

let falhas = 0;
async function caso(nome, fn) {
  try {
    await fn();
    console.log(`✅ ${nome}`);
  } catch (err) {
    falhas++;
    console.log(`❌ ${nome}: ${err.stack || err}`);
  }
}

// ---------------------------------------------------------------- mídias de teste
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'teste-bot-'));
const arq = (n) => path.join(dir, n);
await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=800x600', '-frames:v', '1', arq('foto.jpg')]);
await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=4', '-f', 'lavfi', '-i', 'sine=f=500:d=4',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', arq('video.mp4')]);
await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', arq('mudo.mp4')]);
await ffmpeg(['-f', 'lavfi', '-i', 'sine=f=300:d=5', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', arq('voz.ogg')]);
const ARQUIVOS = {
  foto: await fs.readFile(arq('foto.jpg')),
  video: await fs.readFile(arq('video.mp4')),
  mudo: await fs.readFile(arq('mudo.mp4')),
  voz: await fs.readFile(arq('voz.ogg')),
  audio: await fs.readFile(arq('voz.ogg')),
};
ARQUIVOS.figurinha = await imagemParaFigurinha(ARQUIVOS.foto);

// ---------------------------------------------------------------- WhatsApp falso
function criarSock() {
  const enviados = [];
  const reacoes = [];
  return {
    user: { id: `${EU}:5@s.whatsapp.net` },
    enviados,
    reacoes,
    async sendMessage(jid, conteudo, opcoes) {
      if (conteudo.react) {
        reacoes.push(conteudo.react.text);
        return { key: { id: `R${reacoes.length}` } };
      }
      const id = `BOT${enviados.length}`;
      enviados.push({ jid, conteudo, opcoes, id });
      return { key: { id, remoteJid: jid, fromMe: true }, message: { fake: true } };
    },
    async sendPresenceUpdate() {},
    fotosPedidas: [],
    async profilePictureUrl(jid) {
      this.fotosPedidas.push(jid);
      throw new Error('item-not-found'); // sem foto: o !quote usa a inicial
    },
    async groupMetadata(jid) {
      return { id: jid, participants: [] };
    },
  };
}

let seq = 0;
const midiaMsg = {
  imagem: (f) => ({ imageMessage: { fake: f, mimetype: 'image/jpeg', fileLength: ARQUIVOS[f].length } }),
  video: (f) => ({ videoMessage: { fake: f, mimetype: 'video/mp4', fileLength: ARQUIVOS[f].length } }),
  audio: (f) => ({ audioMessage: { fake: f, mimetype: 'audio/ogg; codecs=opus', ptt: true, fileLength: ARQUIVOS[f].length } }),
  figurinha: (f) => ({ stickerMessage: { fake: f, mimetype: 'image/webp', fileLength: ARQUIVOS[f].length } }),
};

/** Monta uma mensagem recebida. */
function msg({ jid = AMIGO, participant, participantAlt, fromMe = false, texto, midia, citada, idade = 0, expiracao, autorCitada, album, pushName }) {
  const contextInfo = citada || expiracao ? { quotedMessage: citada, stanzaId: 'Q1', expiration: expiracao, participant: autorCitada } : undefined;
  let message;
  if (midia) {
    const [tipo, f] = midia;
    message = midiaMsg[tipo](f);
    const no = Object.values(message)[0];
    if (texto) no.caption = texto;
    if (contextInfo) no.contextInfo = contextInfo;
  } else if (contextInfo) {
    message = { extendedTextMessage: { text: texto, contextInfo } };
  } else {
    message = { conversation: texto };
  }
  if (album) message.messageContextInfo = { messageAssociation: { associationType: 1, parentMessageKey: { id: album.id }, messageIndex: album.indice } };
  return {
    key: { remoteJid: jid, fromMe, id: `MSG${seq++}`, participant, participantAlt },
    message,
    messageTimestamp: Math.floor((Date.now() - idade * 1000) / 1000),
    pushName,
  };
}

// Modelos de IA (rosto, desenho, voz, sem fundo): só existem depois que o bot baixou. Sem eles, os testes que usam pulam.
const PASTA_MODELOS = process.env.PASTA_MODELOS ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dados', 'modelos');
const temModelo = async (nome) => fs.access(path.join(PASTA_MODELOS, nome)).then(() => true, () => false);
async function usarModelos(pastaDados) {
  await fs.mkdir(path.join(pastaDados, 'modelos'), { recursive: true });
  for (const f of await fs.readdir(PASTA_MODELOS).catch(() => [])) {
    const de = path.join(PASTA_MODELOS, f);
    const para = path.join(pastaDados, 'modelos', f);
    await fs.symlink(de, para).catch(() => fs.copyFile(de, para));
  }
}
async function casoComModelo(arquivo, nome, fn) {
  if (await temModelo(arquivo)) return caso(nome, fn);
  console.log(`⏭️  ${nome}: modelo ainda não baixado, pulei`);
}

async function novoBot(extra = {}) {
  const sock = criarSock();
  const sons = [];
  const pastaDados = await fs.mkdtemp(path.join(os.tmpdir(), 'dados-'));
  if (extra.modelos) await usarModelos(pastaDados);
  const bot = await criarBot({
    config: {
      prefixo: '!', dono: [EU], meusComandos: true, grupos: 'ativados', privado: 'todos', figAutomaticaNoPrivado: false,
      figurinha: { pack: 'Pack Teste', autor: 'Autor Teste' },
      limites: { porPessoaPorMinuto: 4, globalPorMinuto: 15, filaMaxima: 8, tamanhoMaximoMB: 2048, segundosPadrao: 10, segundosMaximo: 60, kbFigurinhaLonga: 1000, esperaSegundos: 120 },
      atrasoResposta: [0, 0],
      ...extra.config,
    },
    pastaDados,
    baixar: async (m, _limite, destino) => fs.writeFile(destino, ARQUIVOS[m.no.fake]),
    enviarSom: extra.enviarSom ?? (async (_sock, jid, dados) => {
      sons.push({ jid, ...dados });
      return { key: { id: `SOM${sons.length}` }, message: {} };
    }),
    log: { error() {}, info() {} },
    esperaAlbumMs: 400,
    ...extra.opcoes,
  });
  bot.sock = sock;
  return { bot, sock, sons, pastaDados };
}

// ---------------------------------------------------------------- casos

await caso('lerOpcoes: formatos de tempo', async () => {
  const v = { video: true };
  assert.deepEqual(lerOpcoes(['20s'], v).trecho, { inicio: 0, duracao: 20 });
  assert.deepEqual(lerOpcoes(['20seg'], v).trecho, { inicio: 0, duracao: 20 });
  assert.deepEqual(lerOpcoes(['20'], v).trecho, { inicio: 0, duracao: 20 });
  assert.deepEqual(lerOpcoes(['1:30', '15s'], v).trecho, { inicio: 90, duracao: 15 });
  assert.deepEqual(lerOpcoes(['0:10-0:40'], v).trecho, { inicio: 10, duracao: 30 });
  assert.deepEqual(lerOpcoes(['5-12'], v).trecho, { inicio: 5, duracao: 7 });
  assert.deepEqual(lerOpcoes(['1:30'], v).trecho, { inicio: 90, duracao: undefined });
  assert.equal(lerOpcoes(['max'], v).trecho.duracao, Infinity);
  const basico = ({ modo, trecho, texto }) => ({ modo, trecho, texto });
  assert.deepEqual(basico(lerOpcoes(['redondo', '15s', 'kkkk', 'bom'], v)), { modo: 'redondo', trecho: { inicio: 0, duracao: 15 }, texto: 'kkkk bom' });
  // em foto, número é legenda
  assert.deepEqual(basico(lerOpcoes(['20'], { video: false })), { modo: 'auto', trecho: null, texto: '20' });
  // depois que a legenda começa, tudo é legenda
  assert.deepEqual(basico(lerOpcoes(['bom', 'redondo', '20s'], v)), { modo: 'auto', trecho: null, texto: 'bom redondo 20s' });
  assert.equal(lerOpcoes(['0s'], v).texto, '0s');
});

await caso('lerOpcoes: sem fundo, efeitos (em qualquer ordem) e legenda depois', async () => {
  const o = lerOpcoes(['sem', 'fundo', 'fritar', 'PB', 'tremer', 'bom', 'dia', 'pb']);
  assert.equal(o.semFundo, true);
  assert.equal(o.contorno, true);
  assert.deepEqual([...o.efeitos].sort(), ['fritar', 'pb', 'tremer']);
  assert.equal(o.texto, 'bom dia pb'); // depois da legenda, "pb" é texto
  assert.equal(lerOpcoes(['semfundo']).semFundo, true);
  assert.equal(lerOpcoes(['sem', 'borda']).contorno, false);
  assert.equal(lerOpcoes(['sem', 'borda']).semFundo, true);
  assert.equal(lerOpcoes(['sem', 'graça']).texto, 'sem graça'); // "sem" sozinho é legenda
  const vid = lerOpcoes(['reverso', 'acelerado', '0:10-0:20'], { video: true });
  assert.deepEqual([...vid.efeitos].sort(), ['acelerado', 'reverso']);
  assert.deepEqual(vid.trecho, { inicio: 10, duracao: 10 });
  assert.deepEqual([...lerOpcoes(['rápido', 'câmera']).efeitos], ['acelerado']);
});

await caso('menu: !fig e !figaudio no topo, tempo explicado, sem setas', async () => {
  const m = menu('!', { maximo: 60 });
  const linhas = m.split('\n');
  // os três principais logo no começo, nessa ordem
  const i = linhas.findIndex((l) => /\*!fig\* - figurinha de foto/.test(l));
  assert.ok(i >= 0 && i <= 4, 'o !fig tem que estar no topo');
  assert.match(linhas[i + 1], /\*!figvideo\* - figurinha de vídeo \(sem som\)/);
  assert.match(linhas[i + 2], /\*!figaudio\* - figurinha de vídeo com som/);
  assert.match(m, /!figaudio reverso - vídeo e som de trás pra frente/);
  // sem enxurrada de emoji: no máximo 2 por linha
  for (const l of linhas) assert.ok((l.match(/\p{Extended_Pictographic}/gu) ?? []).length <= 2, l);
  assert.match(m, /manda a foto ou o vídeo e escreve o comando na legenda/);
  assert.match(m, /!figvideo 20s - pega 20 segundos/);
  assert.match(m, /o máximo \(60s\)/);
  assert.doesNotMatch(m, /[↳→—`]/);
});

await caso('mensagem comum, foto sem comando e comando desconhecido: nada acontece', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: 'oi, tudo bem?' }));
  await bot.aoReceber(msg({ midia: ['imagem', 'foto'] }));
  await bot.aoReceber(msg({ texto: '!comandoqualquer' }));
  await bot.aoReceber(msg({ texto: '!' }));
  assert.equal(sock.enviados.length, 0);
});

await caso('!fig com foto no privado vira figurinha com pack/autor, respondendo a mensagem', async () => {
  const { bot, sock } = await novoBot();
  const m = msg({ texto: '!fig', midia: ['imagem', 'foto'] });
  await bot.aoReceber(m);
  assert.equal(sock.enviados.length, 1);
  const { conteudo, opcoes, jid } = sock.enviados[0];
  assert.equal(jid, AMIGO);
  assert.equal(opcoes.quoted, m);
  assert.ok(Buffer.isBuffer(conteudo.sticker));
  assert.equal(conteudo.isAnimated, false);
  assert.equal((await getStickerInfo(conteudo.sticker))['sticker-pack-name'], 'Pack Teste');
});

await caso('!fig redondo respondendo um vídeo -> figurinha animada', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!f redondo', citada: midiaMsg.video('video') }));
  const { conteudo } = sock.enviados[0];
  assert.equal(conteudo.isAnimated, true);
  assert.ok(isAnimatedWebp(conteudo.sticker));
});

await caso('!figvideo 2s -> figurinha animada sem som (não usa o envio com som)', async () => {
  const { bot, sock, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figvideo 2s', midia: ['video', 'video'] }));
  assert.equal(sons.length, 0);
  assert.equal(sock.enviados.length, 1);
  assert.equal(sock.enviados[0].conteudo.isAnimated, true);
  const meta = await sharp(sock.enviados[0].conteudo.sticker, { animated: true }).metadata();
  assert.ok(meta.pages >= 20 && meta.pages <= 31, `quadros ${meta.pages}`); // ~2 s a 10–15 fps
  assert.deepEqual(sock.reacoes, ['⏳', '']);
});

await caso('!figvideo sem vídeo explica o que mandar', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figvideo' }));
  assert.match(sock.enviados[0].conteudo.text, /tem que mandar um vídeo junto/);
});

await caso('figurinha mantém mensagens temporárias', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!fig', midia: ['imagem', 'foto'], expiracao: 86400, citada: { conversation: 'x' } }));
  assert.equal(sock.enviados[0].opcoes.ephemeralExpiration, 86400);
});

await caso('mensagem antiga (bot estava desligado) é ignorada', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!fig', midia: ['imagem', 'foto'], idade: 600 }));
  assert.equal(sock.enviados.length, 0);
});

await caso('grupo não ativado: amigo é ignorado; dono usa normalmente', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ jid: GRUPO, participant: AMIGO, texto: '!fig', midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados.length, 0);
  await bot.aoReceber(msg({ jid: GRUPO, fromMe: true, texto: '!fig', midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados.length, 1);
});

await caso('!ativar: amigo não pode; dono (via LID + número sem o 9) pode; aí o grupo libera', async () => {
  const { bot, sock } = await novoBot({ config: { meusComandos: false } });
  await bot.aoReceber(msg({ jid: GRUPO, participant: AMIGO, texto: '!ativar' }));
  assert.equal(sock.enviados.length, 0);
  await bot.aoReceber(msg({ jid: GRUPO, participant: '99999999@lid', participantAlt: `${EU_SEM_9}@s.whatsapp.net`, texto: '!ativar' }));
  assert.equal(sock.enviados.length, 1);
  assert.match(sock.enviados[0].conteudo.text, /ativado/);
  await bot.aoReceber(msg({ jid: GRUPO, participant: AMIGO, texto: '!fig', midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados.length, 2);
  assert.ok(sock.enviados[1].conteudo.sticker);
  await bot.aoReceber(msg({ jid: GRUPO, participant: '99999999@lid', participantAlt: `${EU_SEM_9}@s.whatsapp.net`, texto: '!desativar' }));
  await bot.aoReceber(msg({ jid: GRUPO, participant: AMIGO, texto: '!fig', midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados.length, 3);
});

await caso('meus comandos funcionam; as mensagens que o próprio bot mandou não', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ fromMe: true, texto: '!ttp oi' }));
  assert.equal(sock.enviados.length, 1);
  const eco = msg({ fromMe: true, texto: '!ttp oi' });
  eco.key.id = sock.enviados[0].id;
  await bot.aoReceber(eco);
  assert.equal(sock.enviados.length, 1);
  const off = await novoBot({ config: { meusComandos: false } });
  await off.bot.aoReceber(msg({ fromMe: true, texto: '!ttp oi' }));
  assert.equal(off.sock.enviados.length, 0);
});

await caso('!figaudio em vídeo com som -> figurinha com som (animada, ~4 s)', async () => {
  const { bot, sock, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figaudio', midia: ['video', 'video'] }));
  assert.equal(sock.enviados.length, 0);
  assert.equal(sons.length, 1);
  assert.equal(sons[0].animada, true);
  assert.ok(Math.abs(sons[0].segundos - 4) < 0.2, `segundos ${sons[0].segundos}`);
  assert.equal(sons[0].ogg.subarray(0, 4).toString(), 'OggS');
  assert.equal((await getStickerInfo(sons[0].webp))['sticker-pack-publisher'], 'Autor Teste');
});

await caso('!figaudio com trecho 0:01-0:03 -> 2 s', async () => {
  const { bot, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!som 0:01-0:03', citada: midiaMsg.video('video') }));
  assert.ok(Math.abs(sons[0].segundos - 2) < 0.2, `segundos ${sons[0].segundos}`);
});

await caso('!figaudio em foto pede o áudio; o áudio seguinte completa (figurinha parada com som)', async () => {
  const { bot, sock, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figaudio', midia: ['imagem', 'foto'] }));
  assert.match(sock.enviados[0].conteudo.text, /manda o áudio/);
  await bot.aoReceber(msg({ texto: 'kkkk' })); // conversa no meio não atrapalha
  await bot.aoReceber(msg({ midia: ['audio', 'voz'] }));
  assert.equal(sons.length, 1);
  assert.equal(sons[0].animada, false);
  assert.ok(Math.abs(sons[0].segundos - 5) < 0.2);
});

await caso('foto com legenda !figaudio respondendo um áudio: sai de uma vez', async () => {
  const { bot, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figaudio', midia: ['imagem', 'foto'], citada: midiaMsg.audio('voz') }));
  assert.equal(sons.length, 1);
  assert.equal(sons[0].animada, false);
});

await caso('!figaudio respondendo um áudio, depois manda uma figurinha', async () => {
  const { bot, sock, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figaudio', citada: midiaMsg.audio('voz') }));
  assert.match(sock.enviados[0].conteudo.text, /foto, vídeo ou figurinha/);
  await bot.aoReceber(msg({ midia: ['figurinha', 'figurinha'] }));
  assert.equal(sons.length, 1);
});

await caso('!figaudio em vídeo sem som pede um áudio', async () => {
  const { bot, sock, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figaudio', midia: ['video', 'mudo'] }));
  assert.match(sock.enviados[0].conteudo.text, /não tem som/);
  await bot.aoReceber(msg({ midia: ['audio', 'voz'] }));
  assert.equal(sons.length, 1);
  assert.equal(sons[0].animada, true);
});

await caso('!cancelar descarta a espera', async () => {
  const { bot, sock, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figaudio', midia: ['imagem', 'foto'] }));
  await bot.aoReceber(msg({ texto: '!cancelar' }));
  await bot.aoReceber(msg({ midia: ['audio', 'voz'] }));
  assert.equal(sons.length, 0);
  assert.match(sock.enviados.at(-1).conteudo.text, /cancelado/);
});

await caso('se o formato com som falhar, manda figurinha + áudio separados', async () => {
  const { bot, sock } = await novoBot({ enviarSom: async () => { throw new Error('mudou o formato'); } });
  await bot.aoReceber(msg({ texto: '!figaudio', midia: ['video', 'video'] }));
  assert.equal(sock.enviados.length, 2);
  assert.ok(sock.enviados[0].conteudo.sticker);
  assert.equal(sock.enviados[1].conteudo.ptt, true);
});

await caso('todo comando põe ⏳ na mensagem e tira no final (foto, !toimg, !renomear, !ttp, erro)', async () => {
  const pedidos = {
    'foto': msg({ texto: '!fig', midia: ['imagem', 'foto'] }),
    '!toimg': msg({ texto: '!toimg', citada: midiaMsg.figurinha('figurinha') }),
    '!renomear': msg({ texto: '!renomear X | Y', citada: midiaMsg.figurinha('figurinha') }),
    '!ttp': msg({ texto: '!ttp oi' }),
    '!fig sem foto': msg({ texto: '!fig' }), // responde explicando, mas também marca
  };
  for (const [nome, m] of Object.entries(pedidos)) {
    const { bot, sock } = await novoBot(); // bot novo pra não cair no anti-flood
    await bot.aoReceber(m);
    assert.deepEqual(sock.reacoes, ['⏳', ''], nome);
  }
});

await caso('!toimg, !renomear, !attp e !menu', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!toimg', citada: midiaMsg.figurinha('figurinha') }));
  assert.ok(sock.enviados[0].conteudo.image);
  await bot.aoReceber(msg({ texto: '!renomear Meu Pack | Eu', citada: midiaMsg.figurinha('figurinha') }));
  const info = await getStickerInfo(sock.enviados[1].conteudo.sticker);
  assert.equal(info['sticker-pack-name'], 'Meu Pack');
  assert.equal(info['sticker-pack-publisher'], 'Eu');
  await bot.aoReceber(msg({ texto: '!attp sextou' }));
  assert.equal(sock.enviados[2].conteudo.isAnimated, true);
  await bot.aoReceber(msg({ texto: '!menu' }));
  assert.match(sock.enviados[3].conteudo.text, /figaudio/);
});

await caso('anti-flood: pedidos seguidos da mesma pessoa -> 1 aviso só, o resto ignorado', async () => {
  const { bot, sock } = await novoBot({ config: { limites: { porPessoaPorMinuto: 2, globalPorMinuto: 15, filaMaxima: 8 } } });
  const pedidos = [];
  for (let i = 0; i < 6; i++) pedidos.push(bot.aoReceber(msg({ texto: `!ttp ${i}` })));
  await Promise.all(pedidos);
  const figurinhas = sock.enviados.filter((e) => e.conteudo.sticker).length;
  const avisos = sock.enviados.filter((e) => e.conteudo.text).length;
  assert.equal(figurinhas, 1, `figurinhas ${figurinhas}`);
  assert.equal(avisos, 1, `avisos ${avisos}`);
});

await caso('pedido travado não para a fila: desiste e responde', async () => {
  const sock = criarSock();
  const linhas = [];
  const pastaDados = await fs.mkdtemp(path.join(os.tmpdir(), 'dados-'));
  const bot = await criarBot({
    config: {
      prefixo: '!', dono: [], meusComandos: true, grupos: 'ativados', privado: 'todos', atrasoResposta: [0, 0],
      limites: { tempoMaximoPedidoSegundos: 0.3 },
    },
    pastaDados,
    baixar: () => new Promise(() => {}), // download que nunca termina
    log: { error: (...a) => linhas.push(a.join(' ')), info: (...a) => linhas.push(a.join(' ')) },
  });
  bot.sock = sock;
  await bot.aoReceber({ ...msg({ texto: '!fig', midia: ['imagem', 'foto'] }), pushName: 'Yaya' });
  assert.match(sock.enviados[0].conteudo.text, /demorou demais/);
  assert.ok(linhas.some((l) => l.includes('📩 !fig de Yaya')), linhas.join(' / '));
  assert.ok(linhas.some((l) => l.includes('falhou pra Yaya')), linhas.join(' / '));
  // a fila andou: o próximo pedido é atendido
  await bot.aoReceber({ ...msg({ texto: '!ttp oi' }), pushName: 'Outra' });
  assert.ok(sock.enviados[1].conteudo.sticker);
});

await caso('comando em grupo não ativado aparece no log como ignorado', async () => {
  const sock = criarSock();
  const linhas = [];
  const bot = await criarBot({
    config: { prefixo: '!', dono: [], meusComandos: true, grupos: 'ativados', privado: 'todos', atrasoResposta: [0, 0], limites: {} },
    pastaDados: await fs.mkdtemp(path.join(os.tmpdir(), 'dados-')),
    baixar: async (m, _l, d) => fs.writeFile(d, ARQUIVOS[m.no.fake]),
    log: { error: (...a) => linhas.push(a.join(' ')), info: (...a) => linhas.push(a.join(' ')) },
  });
  bot.sock = sock;
  await bot.aoReceber({ ...msg({ jid: GRUPO, participant: AMIGO, texto: '!fig', midia: ['imagem', 'foto'] }), pushName: 'Amigo' });
  assert.equal(sock.enviados.length, 0);
  assert.ok(linhas.some((l) => l.includes('ignorei !fig de Amigo (grupo): grupo não ativado')), linhas.join(' / '));
});

await caso('privado "dono": só eu uso', async () => {
  const { bot, sock } = await novoBot({ config: { privado: 'dono', meusComandos: false } });
  await bot.aoReceber(msg({ texto: '!ttp oi' }));
  assert.equal(sock.enviados.length, 0);
  await bot.aoReceber(msg({ jid: `${EU}@s.whatsapp.net`, texto: '!ttp oi' }));
  assert.equal(sock.enviados.length, 1);
});

await caso('figurinha automática no privado só quando ligada', async () => {
  const { bot, sock } = await novoBot({ config: { figAutomaticaNoPrivado: true } });
  await bot.aoReceber(msg({ midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados.length, 1);
  await bot.aoReceber(msg({ jid: GRUPO, participant: AMIGO, midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados.length, 1);
});


// ---------------------------------------------------------------- funções novas

const PNG_RECORTE = await sharp({ create: { width: 300, height: 400, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
  .extend({ top: 20, bottom: 20, left: 20, right: 20, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();

await caso('!fig sem fundo: usa o recorte e manda figurinha com transparência', async () => {
  const chamadas = [];
  const recortar = async (buf, o) => { chamadas.push(o.contorno); return PNG_RECORTE; };
  const { bot, sock } = await novoBot({ opcoes: { recortar } });
  await bot.aoReceber(msg({ texto: '!fig sem fundo', midia: ['imagem', 'foto'] }));
  await bot.aoReceber(msg({ texto: '!sf sem borda', midia: ['imagem', 'foto'], jid: GRUPO, participant: AMIGO, fromMe: true }));
  assert.deepEqual(chamadas, [true, false]);
  const { channels } = await sharp(sock.enviados[0].conteudo.sticker).stats();
  assert.ok(channels[3].min < 10, 'deveria ter transparência em volta');
});

await caso('!fig sem fundo: avisa quando não acha o objeto, em vídeo e quando o recortador falha', async () => {
  const semObjeto = await novoBot({ opcoes: { recortar: async () => { throw new Error('SEM_OBJETO'); } } });
  await semObjeto.bot.aoReceber(msg({ texto: '!fig sem fundo', midia: ['imagem', 'foto'] }));
  assert.match(semObjeto.sock.enviados[0].conteudo.text, /não consegui separar o fundo/);

  const video = await novoBot({ opcoes: { recortar: async () => PNG_RECORTE } });
  await video.bot.aoReceber(msg({ texto: '!fig sem fundo', midia: ['video', 'video'] }));
  assert.match(video.sock.enviados[0].conteudo.text, /só funcionam em foto/);

  const quebrado = await novoBot({ opcoes: { recortar: async () => { throw new Error('ENOENT modelo'); } } });
  await quebrado.bot.aoReceber(msg({ texto: '!fig sem fundo', midia: ['imagem', 'foto'] }));
  assert.match(quebrado.sock.enviados[0].conteudo.text, /recortador ainda não tá pronto/);
});

await caso('!fig com efeitos: foto tremendo sai animada; pb sai parada', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!fig fritar tremer kkk', midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados[0].conteudo.isAnimated, true);
  const { bot: b2, sock: s2 } = await novoBot();
  await b2.aoReceber(msg({ texto: '!fig pb', midia: ['imagem', 'foto'] }));
  assert.equal(s2.enviados[0].conteudo.isAnimated, false);
});

await caso('!figvideo acelerado: a figurinha dura metade', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figvideo acelerado 4s', midia: ['video', 'video'] }));
  const meta = await sharp(sock.enviados[0].conteudo.sticker, { animated: true }).metadata();
  const ms = meta.delay.reduce((a, b) => a + b, 0);
  assert.ok(ms > 1700 && ms < 2300, `durou ${ms} ms`);
});

await caso('!fig reverso respondendo uma figurinha animada', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!f redondo', citada: midiaMsg.video('video') }));
  ARQUIVOS.animada = sock.enviados[0].conteudo.sticker;
  await bot.aoReceber(msg({ texto: '!fig reverso pb', citada: midiaMsg.figurinha('animada') }));
  assert.equal(sock.enviados[1].conteudo.isAnimated, true);
});

await caso('!figaudio lento: o som vai junto, com o dobro do tempo', async () => {
  const { bot, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figaudio lento 2s', midia: ['video', 'video'] }));
  assert.equal(sons.length, 1);
  assert.ok(Math.abs(sons[0].segundos - 4) < 0.3, `som de ${sons[0].segundos} s`);
});

await caso('!figaudio reverso: vídeo e som de trás pra frente', async () => {
  // 2 s: 1º segundo mudo, 2º com apito. Invertido, o apito tem que vir primeiro.
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=320x240:r=25:d=2', '-f', 'lavfi', '-i', "aevalsrc='if(gte(t,1),0.8*sin(2*PI*600*t),0)':s=48000:d=2",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', arq('apito.mp4')]);
  ARQUIVOS.apito = await fs.readFile(arq('apito.mp4'));
  const { bot, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!figaudio reverso', midia: ['video', 'apito'] }));
  assert.equal(sons.length, 1);
  await fs.writeFile(arq('rev.ogg'), sons[0].ogg);
  const volume = async (ss) => Number((await ffmpeg(['-ss', String(ss), '-t', '0.6', '-i', arq('rev.ogg'), '-af', 'volumedetect', '-f', 'null', '-']))
    .match(/mean_volume:\s*(-?[\d.]+)/)?.[1] ?? -99);
  const [inicio, fim] = [await volume(0.2), await volume(1.2)];
  assert.ok(inicio > -30 && fim < -60, `início ${inicio} dB, fim ${fim} dB`);
});

await caso('!quote: print da mensagem com o nome guardado de quem mandou', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ jid: GRUPO, participant: AMIGO, texto: 'oi gente', pushName: 'Carlito', fromMe: false }));
  assert.equal(bot.nomes.get(AMIGO), undefined, 'grupo não ativado: não guarda nada');
  bot.gruposAtivos.add(GRUPO);
  await bot.aoReceber(msg({ jid: GRUPO, participant: AMIGO, texto: 'oi gente', pushName: 'Carlito' }));
  assert.equal(bot.nomes.get(AMIGO), 'Carlito');
  await bot.aoReceber(msg({ jid: GRUPO, participant: AMIGO, texto: '!quote', citada: { conversation: 'eu não fui 😂' }, autorCitada: AMIGO }));
  assert.ok(sock.enviados[0].conteudo.sticker);
  assert.deepEqual(sock.fotosPedidas, [AMIGO]);
  await bot.aoReceber(msg({ jid: GRUPO, participant: '5531933334444@s.whatsapp.net', texto: '!q' }));
  assert.match(sock.enviados[1].conteudo.text, /responde uma mensagem de texto/);
});

await caso('!emojimix: monta a URL do Emoji Kitchen e avisa quando não existe', async () => {
  const urls = [];
  const png = await sharp({ create: { width: 534, height: 534, channels: 4, background: '#ffcc00' } }).png().toBuffer();
  const buscar = async (url) => { urls.push(url); return { ok: true, arrayBuffer: async () => png }; };
  const { bot, sock } = await novoBot({ opcoes: { buscar } });
  await bot.aoReceber(msg({ texto: '!emojimix 😂+🔥' }));
  assert.deepEqual(urls, ['https://www.gstatic.com/android/keyboard/emojikitchen/20201001/u1f602/u1f602_u1f525.png']);
  assert.ok(sock.enviados[0].conteudo.sticker);
  await bot.aoReceber(msg({ texto: '!mix ❤🐶' }));
  assert.match(sock.enviados[1].conteudo.text, /não têm mistura/);
});

await caso('!fig + link: baixa só o pedaço pedido e faz a figurinha; link interno é recusado', async () => {
  const pedidos = [];
  const links = {
    async baixar(link, destino, o) {
      pedidos.push({ link, ...o });
      const arquivo = path.join(destino, 'link.mp4');
      await fs.writeFile(arquivo, ARQUIVOS.video);
      return { arquivo, recortado: true };
    },
  };
  const { bot, sock, sons } = await novoBot({ opcoes: { links } });
  await bot.aoReceber(msg({ texto: '!figvideo 0:01-0:03 https://www.tiktok.com/@a/video/123 kkk' }));
  assert.equal(pedidos[0].link, 'https://www.tiktok.com/@a/video/123');
  assert.equal(pedidos[0].inicio, 1);
  assert.equal(pedidos[0].duracao, 2);
  assert.equal(sock.enviados[0].conteudo.isAnimated, true); // !figvideo: sem som
  assert.equal(sons.length, 0);
  // !fig + link: com o som do vídeo
  await bot.aoReceber(msg({ texto: '!fig https://www.tiktok.com/@a/video/123', jid: GRUPO, participant: AMIGO, fromMe: true }));
  assert.equal(sons.length, 1);
  await bot.aoReceber(msg({ texto: '!fig http://192.168.0.1/admin', jid: GRUPO, participant: AMIGO, fromMe: true }));
  assert.match(sock.enviados.at(-1).conteudo.text, /esse link não dá/);
  assert.equal(pedidos.length, 2);
});

await caso('!figaudio + link: figurinha com o som do vídeo', async () => {
  const links = {
    async baixar(_link, destino) {
      const arquivo = path.join(destino, 'link.mp4');
      await fs.writeFile(arquivo, ARQUIVOS.video);
      return { arquivo, recortado: true };
    },
  };
  const { bot, sons } = await novoBot({ opcoes: { links } });
  await bot.aoReceber(msg({ texto: '!figaudio https://youtu.be/abc 2s' }));
  assert.equal(sons.length, 1);
  assert.equal(sons[0].animada, true);
});

await caso('link direto de imagem não usa o yt-dlp', async () => {
  const buscar = async () => ({ ok: true, headers: new Headers({ 'content-type': 'image/jpeg' }), arrayBuffer: async () => ARQUIVOS.foto });
  const { bot, sock } = await novoBot({ opcoes: { buscar, links: { baixar: async () => { throw new Error('não devia chamar'); } } } });
  await bot.aoReceber(msg({ texto: '!fig https://exemplo.com/foto.jpg' }));
  assert.equal(sock.enviados[0].conteudo.isAnimated, false);
});

await caso('figurinhas salvas: !salvar, !f nome, !salvas e !apagar (cada pessoa tem as suas)', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!salvar Bom Dia!', citada: midiaMsg.figurinha('figurinha') }));
  assert.match(sock.enviados[0].conteudo.text, /salva ✅ manda !f bom-dia/);
  await bot.aoReceber(msg({ texto: '!f bom dia' }));
  assert.deepEqual(sock.enviados[1].conteudo.sticker, ARQUIVOS.figurinha);
  await bot.aoReceber(msg({ texto: '!salvas' }));
  assert.match(sock.enviados[2].conteudo.text, /bom-dia/);
  // outra pessoa não vê as suas
  await bot.aoReceber(msg({ jid: '5531955556666@s.whatsapp.net', texto: '!salvas' }));
  assert.match(sock.enviados[3].conteudo.text, /ainda não salvou/);
  await bot.aoReceber(msg({ texto: '!apagar bom dia' }));
  assert.match(sock.enviados[4].conteudo.text, /apagada/);
});

await caso('!salvar sem responder figurinha explica como usa', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!salvar oi' }));
  assert.match(sock.enviados[0].conteudo.text, /responde uma figurinha com !salvar nome/);
});

await caso('álbum com !fig na legenda de uma foto: faz todas, na ordem', async () => {
  const { bot, sock } = await novoBot();
  const album = { id: 'ALB1' };
  await bot.aoReceber({ ...msg({ texto: 'x' }), message: { albumMessage: { expectedImageCount: 3 } }, key: { remoteJid: AMIGO, id: 'ALB1', fromMe: false } });
  const tarefa = bot.aoReceber(msg({ texto: '!fig', midia: ['imagem', 'foto'], album: { ...album, indice: 0 } }));
  await bot.aoReceber(msg({ midia: ['imagem', 'foto'], album: { ...album, indice: 1 } }));
  await bot.aoReceber(msg({ midia: ['video', 'video'], album: { ...album, indice: 2 } }));
  await tarefa;
  const figs = sock.enviados.filter((e) => e.conteudo.sticker);
  assert.equal(figs.length, 3);
  assert.deepEqual(figs.map((f) => f.conteudo.isAnimated), [false, false, true]);
});

await caso('mandou fotos e depois !fig: vira todas (e só uma vez)', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ midia: ['imagem', 'foto'] }));
  await bot.aoReceber(msg({ midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados.length, 0, 'sem comando o bot não faz nada');
  await bot.aoReceber(msg({ texto: '!fig' }));
  assert.equal(sock.enviados.filter((e) => e.conteudo.sticker).length, 2);
  await bot.aoReceber(msg({ texto: '!fig' }));
  assert.match(sock.enviados.at(-1).conteudo.text, /tem que mandar uma foto junto/);
});

await caso('fotos antigas (mais de 3 min) não entram no !fig', async () => {
  let t = Date.now();
  const { bot, sock } = await novoBot({ opcoes: { agora: () => t } });
  await bot.aoReceber(msg({ midia: ['imagem', 'foto'] }));
  t += 4 * 60_000;
  await bot.aoReceber({ ...msg({ texto: '!fig' }), messageTimestamp: Math.floor(t / 1000) });
  assert.match(sock.enviados.at(-1).conteudo.text, /tem que mandar uma foto junto/);
});


// ---------------------------------------------------------------- funções novas (2)

await caso('!fig respondendo um áudio: figurinha animada com o som', async () => {
  const { bot, sons } = await novoBot();
  await bot.aoReceber(msg({ texto: '!fig 3s', citada: midiaMsg.audio('audio') }));
  assert.equal(sons.length, 1);
  assert.equal(sons[0].animada, true);
  assert.ok(Math.abs(sons[0].segundos - 3) < 0.3, `som de ${sons[0].segundos} s`);
});

await caso('!fig glitch e pixel em foto; neon em foto usa o recorte e anima', async () => {
  const { bot, sock } = await novoBot({ opcoes: { recortar: async () => PNG_RECORTE } });
  await bot.aoReceber(msg({ texto: '!fig glitch', midia: ['imagem', 'foto'] }));
  assert.equal(sock.enviados[0].conteudo.isAnimated, true);
  await bot.aoReceber(msg({ texto: '!fig pixel', midia: ['imagem', 'foto'], jid: GRUPO, participant: AMIGO, fromMe: true }));
  assert.equal(sock.enviados[1].conteudo.isAnimated, false);
  await bot.aoReceber(msg({ texto: '!fig neon', midia: ['imagem', 'foto'], jid: GRUPO, participant: AMIGO, fromMe: true }));
  assert.equal(sock.enviados[2].conteudo.isAnimated, true);
});

await caso('neon, desenho e rosto em vídeo: avisa que é só pra foto', async () => {
  for (const e of ['neon', 'desenho', 'rosto']) {
    const { bot, sock } = await novoBot();
    await bot.aoReceber(msg({ texto: `!fig ${e}`, midia: ['video', 'video'] }));
    assert.match(sock.enviados[0].conteudo.text, /só funcionam em foto/, e);
  }
});

await casoComModelo('rosto-rfb320.onnx', '!fig rosto numa foto sem rosto: avisa', async () => {
  const { bot, sock } = await novoBot({ modelos: true });
  await bot.aoReceber(msg({ texto: '!fig rosto', midia: ['imagem', 'foto'] }));
  assert.match(sock.enviados[0].conteudo.text, /não achei nenhum rosto/);
});

await casoComModelo('AnimeGANv3_Hayao_36.onnx', '!fig desenho', async () => {
  const { bot, sock } = await novoBot({ modelos: true });
  await bot.aoReceber(msg({ texto: '!fig desenho', midia: ['imagem', 'foto'] }));
  assert.ok(sock.enviados[0].conteudo.sticker);
});

await casoComModelo('pt-br-edresson-low.onnx', '!falar: figurinha do texto com voz', async () => {
  const { bot, sons } = await novoBot({ modelos: true });
  await bot.aoReceber(msg({ texto: '!falar bom dia, grupo!' }));
  assert.equal(sons.length, 1);
  assert.equal(sons[0].animada, false);
  assert.ok(sons[0].segundos > 0.5 && sons[0].segundos < 5, `${sons[0].segundos} s`);
});

await caso('!colagem: junta as fotos que a pessoa mandou numa figurinha', async () => {
  const { bot, sock } = await novoBot();
  for (let i = 0; i < 3; i++) await bot.aoReceber(msg({ midia: ['imagem', 'foto'] }));
  await bot.aoReceber(msg({ texto: '!colagem nós' }));
  assert.equal(sock.enviados.filter((e) => e.conteudo.sticker).length, 1);
  await bot.aoReceber(msg({ texto: '!colagem' }));
  assert.match(sock.enviados.at(-1).conteudo.text, /manda de 2 a 9 fotos/);
});

await caso('!gif: vídeo vira GIF sem som; figurinha parada não', async () => {
  const { bot, sock } = await novoBot();
  await bot.aoReceber(msg({ texto: '!gif 2s', citada: midiaMsg.video('video') }));
  const v = sock.enviados[0].conteudo;
  assert.equal(v.gifPlayback, true);
  await fs.writeFile(arq('gif.mp4'), v.video);
  assert.equal((await probe(arq('gif.mp4'))).hasAudio, false);
  await bot.aoReceber(msg({ texto: '!gif', citada: midiaMsg.figurinha('figurinha'), jid: GRUPO, participant: AMIGO, fromMe: true }));
  assert.match(sock.enviados[1].conteudo.text, /essa figurinha é parada/);
});

await fs.rm(dir, { recursive: true, force: true });
console.log(falhas ? `\n${falhas} teste(s) falharam.` : '\nTudo certo.');
process.exitCode = falhas ? 1 : 0;
