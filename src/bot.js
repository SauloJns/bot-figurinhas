import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import {
  downloadContentFromMessage, getContentType, isJidGroup, isJidBroadcast, isJidNewsletter, isJidStatusBroadcast,
  normalizeMessageContent,
} from '@whiskeysockets/baileys';
import { Fila } from './fila.js';
import {
  withTemp, imagemParaFigurinha, videoParaFigurinha, extrairSom, figurinhaParaMidia, animadaComLegenda, ttp, attp,
  limiteAnimada, animadaDeVerdade, animadaParaVideo, ondasDoAudio, somDePcm, colagemPng, videoParaGif,
} from './media.js';
import { probe } from './ffmpeg.js';
import { setStickerInfo, isAnimatedWebp } from './exif.js';
import { enviarFigurinhaComSom, MARCA_SOM } from './sound-sticker.js';
import { PALAVRAS_EFEITO, fatorTempo, SO_EM_FOTO } from './efeitos.js';
import { recortarRosto } from './rosto.js';
import { estiloDesenho } from './desenho.js';
import { falar } from './voz.js';
import { tirarFundo } from './recorte.js';
import { citacaoPng } from './citacao.js';
import { separarEmojis, baixarMistura } from './emojimix.js';
import { acharLink, linkPermitido } from './links.js';
import { criarSalvas, MAX_POR_PESSOA } from './salvas.js';

// ---------------------------------------------------------------- comandos e apelidos

const COMANDOS = {
  fig: ['fig', 'f', 's', 'sticker', 'figurinha'],
  figvideo: ['figvideo', 'figvid', 'figv', 'fv'],
  figaudio: ['figaudio', 'figsom', 'fs', 'som', 'figa'],
  ttp: ['ttp'],
  attp: ['attp'],
  toimg: ['toimg', 'img', 'foto'],
  renomear: ['renomear', 'rename', 'take', 'roubar'],
  semfundo: ['semfundo', 'sf', 'rbg', 'removebg'],
  quote: ['quote', 'q', 'qc', 'citar', 'print'],
  emojimix: ['emojimix', 'mix', 'em', 'misturar'],
  salvar: ['salvar', 'save', 'guardar'],
  salvas: ['salvas', 'minhas', 'colecao', 'coleção'],
  apagar: ['apagar', 'deletar', 'excluir'],
  falar: ['falar', 'fala', 'tts', 'diga'],
  colagem: ['colagem', 'grade', 'mosaico'],
  gif: ['gif'],
  menu: ['menu', 'ajuda', 'help', 'comandos'],
  cancelar: ['cancelar'],
  ativar: ['ativar'],
  desativar: ['desativar'],
};
const APELIDOS = new Map(Object.entries(COMANDOS).flatMap(([nome, lista]) => lista.map((a) => [a, nome])));

const PALAVRAS_MODO = {
  inteiro: 'inteiro', inteira: 'inteiro', normal: 'inteiro', transparente: 'inteiro',
  cortar: 'cortar', cortado: 'cortar', cortada: 'cortar', quadrado: 'cortar', quadrada: 'cortar',
  redondo: 'redondo', redonda: 'redondo', circulo: 'redondo', 'círculo': 'redondo', bola: 'redondo',
  esticar: 'esticar', esticado: 'esticar', esticada: 'esticar',
};
const PALAVRAS_MAXIMO = new Set(['max', 'máx', 'maximo', 'máximo', 'tudo', 'todo', 'completo']);

/** Mensagem do !menu (formatação do WhatsApp: *negrito* e _itálico_). Um emoji por seção, no máximo. */
export function menu(p = '!', { maximo = 60 } = {}) {
  return [
    '🧸 *Bot de figurinhas*',
    '_manda uma foto, um vídeo ou um link que eu faço a figurinha pra você_',
    '',
    `*${p}fig* - figurinha de foto`,
    `*${p}figvideo* - figurinha de vídeo (sem som)`,
    `*${p}figaudio* - figurinha de vídeo com som 🔊`,
    '',
    '*como pedir*',
    'manda a foto ou o vídeo e escreve o comando na legenda',
    'ou responde uma foto/vídeo da conversa com o comando',
    `mandou várias fotos? escreve ${p}fig depois e eu faço todas (até 10)`,
    '',
    '*de link* 🔗',
    `${p}fig + link do TikTok, Insta, YouTube ou X`,
    `_ex: ${p}fig https://vm.tiktok.com/..._`,
    `sai com o som do vídeo (pra sair sem, usa ${p}figvideo)`,
    '',
    '*escolhendo o pedaço do vídeo*',
    `${p}figvideo 20s - pega 20 segundos`,
    `${p}figvideo 1:30-1:45 - pega só esse pedaço`,
    `${p}figvideo max - o máximo (${maximo}s)`,
    `vale igualzinho no ${p}figaudio`,
    '',
    '*formatos* ✂️',
    `${p}fig sem fundo - tira o fundo e deixa só a pessoa`,
    `${p}fig inteira - não corta nada da foto`,
    `${p}fig redondo - figurinha redondinha`,
    `${p}fig rosto - recorta só o rosto, redondinho`,
    `${p}fig desenho - vira desenho, estilo anime`,
    `${p}fig bom dia - escreve "bom dia" na figurinha`,
    '',
    '*efeitos* 🎨',
    'é só escrever o efeito depois do comando:',
    `${p}fig pb - preto e branco`,
    `${p}fig fritar - cores estouradas`,
    `${p}fig espelhar - vira pro outro lado`,
    `${p}fig negativo - inverte as cores`,
    `${p}fig tremer - fica tremendo`,
    `${p}fig zoom - vai dando zoom no meio`,
    `${p}fig glitch - tela bugada piscando`,
    `${p}fig neon - contorno colorido brilhando em volta da pessoa`,
    `${p}fig pixel - estilo videogame antigo`,
    '',
    '*efeitos de vídeo*',
    `${p}figvideo reverso - vídeo de trás pra frente`,
    `${p}figvideo acelerado - 2x mais rápido`,
    `${p}figvideo lento - câmera lenta`,
    '',
    '*e com som também!*',
    `${p}figaudio reverso - vídeo e som de trás pra frente`,
    `${p}figaudio acelerado - vídeo e som rapidinhos`,
    `${p}figaudio lento - vídeo e som em câmera lenta`,
    '',
    `dá pra juntar vários: ${p}fig pb tremer`,
    `e o texto sempre por último: ${p}fig pb tremer bom dia`,
    '',
    '*áudio e voz* 🎤',
    `${p}fig - responde um áudio e ele vira figurinha com som`,
    `${p}falar bom dia - figurinha com uma voz lendo o texto`,
    '',
    '*mais coisinhas* 💬',
    `${p}quote - responde uma mensagem e ela vira print`,
    `${p}emojimix 😂+🔥 - junta dois emojis num só`,
    `${p}ttp oi - figurinha só de texto`,
    `${p}attp oi - texto piscando colorido`,
    `${p}toimg - responde uma figurinha e ela vira foto`,
    `${p}gif - responde um vídeo e ele volta como gif`,
    `${p}colagem - manda de 2 a 9 fotos e depois escreve isso`,
    '',
    '*suas favoritas* ⭐',
    `${p}salvar nome - responde uma figurinha pra guardar`,
    `${p}f nome - eu mando ela de novo`,
    `${p}salvas - mostra as que você guardou`,
    `${p}apagar nome - apaga uma`,
    '',
    `_se esquecer, é só mandar ${p}menu de novo_ 💛`,
  ].join('\n');
}

// ---------------------------------------------------------------- leitura das mensagens

/** Texto/legenda da mensagem. */
export function textoDe(c) {
  return (
    c?.conversation ||
    c?.extendedTextMessage?.text ||
    c?.imageMessage?.caption ||
    c?.videoMessage?.caption ||
    c?.documentMessage?.caption ||
    ''
  );
}

function contextoDe(c) {
  const tipo = getContentType(c);
  return tipo ? c[tipo]?.contextInfo : undefined;
}

/** Acha a mídia de uma mensagem: { tipo, no, dlTipo, tamanho, animada, mimetype }. */
export function acharMidia(c) {
  if (!c) return null;
  const n = (v) => Number(v ?? 0);
  if (c.imageMessage) return { tipo: 'imagem', no: c.imageMessage, dlTipo: 'image', tamanho: n(c.imageMessage.fileLength) };
  if (c.videoMessage) {
    const gif = Boolean(c.videoMessage.gifPlayback);
    return { tipo: gif ? 'gif' : 'video', no: c.videoMessage, dlTipo: 'video', tamanho: n(c.videoMessage.fileLength) };
  }
  if (c.ptvMessage) return { tipo: 'video', no: c.ptvMessage, dlTipo: 'video', tamanho: n(c.ptvMessage.fileLength) };
  if (c.stickerMessage) {
    return { tipo: 'figurinha', no: c.stickerMessage, dlTipo: 'sticker', tamanho: n(c.stickerMessage.fileLength), animada: Boolean(c.stickerMessage.isAnimated) };
  }
  if (c.audioMessage) return { tipo: 'audio', no: c.audioMessage, dlTipo: 'audio', tamanho: n(c.audioMessage.fileLength) };
  const doc = c.documentMessage;
  if (doc?.mimetype) {
    const m = doc.mimetype;
    const tipo = m === 'image/gif' ? 'gif' : m.startsWith('image/') ? 'imagem' : m.startsWith('video/') ? 'video' : m.startsWith('audio/') ? 'audio' : null;
    if (tipo) return { tipo, no: doc, dlTipo: 'document', tamanho: n(doc.fileLength), mimetype: m };
  }
  return null;
}

const temTempo = (m) => m && ['video', 'gif', 'audio'].includes(m.tipo);

/** "1:24", "84", "84.5", "1:24,5" -> segundos (ou NaN). */
export function lerTempo(s) {
  const m = String(s).trim().replace(',', '.').match(/^(?:(\d{1,3}):)?(\d{1,4}(?:\.\d+)?)$/);
  if (!m) return NaN;
  return (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
}

/**
 * Lê as opções do !fig / !figaudio. Elas vêm antes da legenda, em qualquer ordem:
 *   redondo | cortar | esticar | inteira       formato
 *   sem fundo (semfundo) | sem borda           tira o fundo da foto (com/sem contorno branco)
 *   pb | fritar | espelhar | negativo | tremer | zoom | reverso | acelerado | lento   efeitos
 *   20s, 20seg, 20 (só em vídeo)               quantos segundos
 *   1:30                                       a partir de quando
 *   0:10-0:40                                  trecho
 *   max                                        o máximo permitido
 * O resto vira legenda.
 */
export function lerOpcoes(args, { video = false } = {}) {
  let modo = 'auto';
  let inicio;
  let duracao;
  let semFundo = false;
  let contorno = true;
  const efeitos = new Set();
  const resto = [];
  for (let i = 0; i < args.length; i++) {
    const palavra = args[i];
    const w = palavra.toLowerCase();
    const prox = (args[i + 1] ?? '').toLowerCase();
    if (resto.length) {
      resto.push(palavra);
      continue;
    }
    if (['semfundo', 'sem-fundo', 'recortar', 'recortado', 'recortada', 'recorte'].includes(w) || (w === 'sem' && prox === 'fundo')) {
      semFundo = true;
      if (w === 'sem') i++;
      continue;
    }
    if (['semborda', 'sem-borda', 'semcontorno'].includes(w) || (w === 'sem' && ['borda', 'contorno'].includes(prox))) {
      semFundo = true;
      contorno = false;
      if (w === 'sem') i++;
      continue;
    }
    if (PALAVRAS_EFEITO[w]) {
      efeitos.add(PALAVRAS_EFEITO[w]);
      continue;
    }
    if (PALAVRAS_MODO[w]) {
      modo = PALAVRAS_MODO[w];
      continue;
    }
    if (PALAVRAS_MAXIMO.has(w)) {
      duracao = Infinity;
      continue;
    }
    const seg = w.match(/^(\d{1,4}(?:[.,]\d+)?)(?:s|seg|segs|segundo|segundos)$/);
    if (seg && Number(seg[1].replace(',', '.')) > 0) {
      duracao = Number(seg[1].replace(',', '.'));
      continue;
    }
    if (w.includes('-')) {
      const [a, b] = w.split('-');
      const ia = lerTempo(a);
      const ib = lerTempo(b);
      if (Number.isFinite(ia) && Number.isFinite(ib) && ib > ia) {
        inicio = ia;
        duracao = ib - ia;
        continue;
      }
    }
    if (/^\d{1,3}:\d{2}(?:[.,]\d+)?$/.test(w)) {
      inicio = lerTempo(w);
      continue;
    }
    if (video && duracao === undefined && /^\d{1,4}$/.test(w) && Number(w) > 0) {
      duracao = Number(w);
      continue;
    }
    resto.push(palavra);
  }
  const trecho = inicio !== undefined || duracao !== undefined ? { inicio: inicio ?? 0, duracao } : null;
  return { modo, trecho, texto: resto.join(' ').slice(0, 80), efeitos, semFundo, contorno };
}

/** Variações de um número BR com e sem o 9 depois do DDD. */
function variantes(numero) {
  const n = String(numero).replace(/\D/g, '');
  const set = new Set([n]);
  if (n.startsWith('55') && n.length === 13 && n[4] === '9') set.add(n.slice(0, 4) + n.slice(5));
  if (n.startsWith('55') && n.length === 12) set.add(`${n.slice(0, 4)}9${n.slice(4)}`);
  return set;
}

/** Números de telefone (não LID) ligados a quem mandou a mensagem. */
function numerosDe(key) {
  const jids = [key.participant, key.participantAlt];
  if (!isJidGroup(key.remoteJid)) jids.push(key.remoteJid, key.remoteJidAlt);
  return jids.filter((j) => j?.endsWith('@s.whatsapp.net')).map((j) => j.split('@')[0].split(':')[0]);
}

const sortear = ([a, b]) => a + Math.random() * (b - a);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- o bot

/**
 * @param {object} o
 * @param {object} o.config        conteúdo do config.js
 * @param {string} o.pastaDados    onde guardar grupos ativados
 * @param {Map}    o.cacheGrupos   cache de metadados de grupo (usado pela Baileys)
 * @param {Function} [o.baixar]    (midia, limiteBytes, destino) => grava o arquivo — trocado nos testes
 * @param {Function} [o.enviarSom] envio da figurinha com som — trocado nos testes
 * @param {Function} [o.recortar]  tira o fundo da foto (recorte.js) — trocado nos testes
 * @param {object}   [o.links]     baixador de links (links.js); sem ele, figurinha de link fica desligada
 * @param {Function} [o.buscar]    fetch (foto de perfil, emojimix, imagem de link) — trocado nos testes
 */
export async function criarBot({
  config, pastaDados, cacheGrupos = new Map(), baixar = baixarMidia, enviarSom = enviarFigurinhaComSom, log = console,
  agora = () => Date.now(), recortar = tirarFundo, links = null, buscar = fetch, esperaAlbumMs = 2500,
}) {
  const p = config.prefixo ?? '!';
  const L = config.limites ?? {};
  const maxMB = L.tamanhoMaximoMB ?? 2048;
  const limiteBytes = maxMB * 1024 * 1024;
  const SEG_PADRAO = L.segundosPadrao ?? 10;
  const SEG_MAXIMO = L.segundosMaximo ?? 60;
  const KB_LONGA = L.kbFigurinhaLonga ?? 1000;
  const ESPERA = L.esperaSegundos ?? 120;
  const fila = new Fila(L, agora);
  const pendentes = new Map(); // "chat|pessoa" -> { visual?, audio?, opcoes, expira }
  const mensagens = new Map(); // id -> mensagem enviada (para reenvio quando alguém não consegue decifrar)
  const donos = new Set((config.dono ?? []).flatMap((n) => [...variantes(n)]));

  const ERROS = {
    SEM_VIDEO: 'não consegui abrir esse vídeo 😕 tenta mandar de novo',
    GRANDE_DEMAIS: `ficou pesado demais pra figurinha 😅 tenta um pedaço menor, tipo ${p}fig 15s`,
    ARQUIVO_GRANDE: `arquivo grande demais (máx ${maxMB >= 1024 ? `${(maxMB / 1024).toFixed(maxMB % 1024 ? 1 : 0)} GB` : `${maxMB} MB`})`,
    DEMOROU: 'demorou demais e eu desisti 😕 tenta de novo (se for vídeo, tenta um pedaço menor)',
    SEM_OBJETO: 'não consegui separar o fundo dessa 😕 tenta uma foto com a pessoa ou o objeto mais destacado',
    RECORTE_FALHOU: 'o recortador ainda não tá pronto (ele se baixa sozinho na primeira vez) 😕 tenta de novo daqui a pouco',
    SO_FOTO: 'sem fundo, neon, desenho e rosto só funcionam em foto ou figurinha parada 📸',
    SEM_ROSTO: 'não achei nenhum rosto nessa foto 😕',
    MODELO_FALHOU: 'essa função ainda tá se preparando (ela se baixa sozinha na primeira vez) 😕 tenta de novo daqui a pouco',
    SEM_TEXTO: 'não achei nada pra falar nesse texto 😕',
    SEM_MISTURA: 'esses dois não têm mistura no Emoji Kitchen 😕 tenta outros',
    LINK_INVALIDO: 'esse link não dá 😕',
    LINK_PRIVADO: 'esse vídeo é privado ou pede login, não consigo baixar 🔒',
    LINK_FALHOU: 'não consegui baixar esse link 😕 confere se é um vídeo público',
    LINK_DEMOROU: 'o link demorou demais pra baixar 😕 tenta de novo ou pede um pedaço menor',
    NOME_RUIM: 'esse nome não dá, usa letras ou números',
    CHEIO: `você já tem ${MAX_POR_PESSOA} salvas, apaga alguma com ${p}apagar nome`,
  };
  const pastaModelos = path.join(pastaDados, 'modelos');
  const salvas = criarSalvas(path.join(pastaDados, 'salvas'));

  // Nomes que as pessoas usam no WhatsApp (pro !quote). Fica só no seu PC, em dados/nomes.json.
  const arquivoNomes = path.join(pastaDados, 'nomes.json');
  const nomes = new Map();
  try {
    for (const [k, v] of Object.entries(JSON.parse(await fsp.readFile(arquivoNomes, 'utf8')))) nomes.set(k, v);
  } catch {}
  let timerNomes = null;
  function lembrarNome(ids, nome) {
    nome = String(nome ?? '').trim().slice(0, 60);
    if (!nome) return;
    let mudou = false;
    for (const id of ids) {
      if (!id || nomes.get(id) === nome) continue;
      nomes.delete(id);
      nomes.set(id, nome);
      mudou = true;
    }
    if (!mudou) return;
    while (nomes.size > 5000) nomes.delete(nomes.keys().next().value);
    clearTimeout(timerNomes);
    timerNomes = setTimeout(async () => {
      try {
        await fsp.mkdir(pastaDados, { recursive: true });
        await fsp.writeFile(arquivoNomes, JSON.stringify(Object.fromEntries(nomes)));
      } catch {}
    }, 5000);
    timerNomes.unref?.();
  }

  // Fotos/vídeos que cada pessoa mandou há pouco (pro "manda as fotos e depois !fig" e pros álbuns).
  const TEMPO_RECENTE = 3 * 60_000;
  const MAX_LOTE = 10;
  const recentes = new Map(); // "chat|pessoa" -> [{ midia, t, album, indice }]
  const albuns = new Map(); // id do álbum -> { esperado, t }

  const arquivoGrupos = path.join(pastaDados, 'grupos.json');
  let gruposAtivos = new Set();
  try {
    gruposAtivos = new Set(JSON.parse(await fsp.readFile(arquivoGrupos, 'utf8')));
  } catch {}
  const salvarGrupos = async () => {
    await fsp.mkdir(pastaDados, { recursive: true });
    await fsp.writeFile(arquivoGrupos, JSON.stringify([...gruposAtivos], null, 2));
  };

  const bot = { sock: null, fila, mensagens, pendentes, gruposAtivos, nomes };

  const guardar = (msg) => {
    if (!msg?.key?.id) return;
    mensagens.set(msg.key.id, msg.message);
    if (mensagens.size > 300) mensagens.delete(mensagens.keys().next().value);
  };

  async function enviar(ctx, conteudo) {
    const { sock } = bot;
    if (isJidGroup(ctx.jid) && !cacheGrupos.has(ctx.jid)) {
      try {
        cacheGrupos.set(ctx.jid, await sock.groupMetadata(ctx.jid));
      } catch {}
    }
    try {
      await sock.sendPresenceUpdate('composing', ctx.jid);
    } catch {}
    await dormir(sortear(config.atrasoResposta ?? [800, 2200]));
    const enviada = await sock.sendMessage(ctx.jid, conteudo, { quoted: ctx.msg, ephemeralExpiration: ctx.expiracao });
    guardar(enviada);
    try {
      await sock.sendPresenceUpdate('paused', ctx.jid);
    } catch {}
    return enviada;
  }

  const responder = (ctx, texto) => enviar(ctx, { text: texto });

  /** Reação na mensagem do pedido ('' tira). Usada para o ⏳ de todo comando, em enfileirar. */
  async function reagir(ctx, emoji) {
    try {
      await bot.sock.sendMessage(ctx.jid, { react: { text: emoji, key: ctx.msg.key } });
    } catch {}
  }

  async function enviarFigurinha(ctx, webp) {
    const comInfo = await setStickerInfo(webp, { pack: config.figurinha?.pack ?? 'Bot', autor: config.figurinha?.autor ?? '' });
    return enviar(ctx, { sticker: comInfo, isAnimated: isAnimatedWebp(comInfo) });
  }

  /** Baixa a mídia direto para a pasta temporária do pedido (uma vez só) e devolve o caminho. */
  async function arquivoDe(ctx, midia) {
    if (midia.arquivo) return midia.arquivo; // já está no disco (veio de um link)
    if (midia.tamanho > limiteBytes) throw new Error('ARQUIVO_GRANDE');
    let arq = ctx.baixados.get(midia);
    if (arq) return arq;
    arq = path.join(ctx.dir, `midia${ctx.baixados.size}`);
    await baixar(midia, limiteBytes, arq);
    ctx.baixados.set(midia, arq);
    return arq;
  }
  const bufferDe = async (ctx, midia) => fsp.readFile(await arquivoDe(ctx, midia));

  /** Duração pedida, limitada ao máximo. */
  const duracaoPedida = (trecho, padrao) => Math.min(trecho?.duracao ?? padrao, SEG_MAXIMO);

  // ------------------------------------------------------------ !fig

  /** Tira o fundo; qualquer erro que não seja "não achei o objeto" vira RECORTE_FALHOU (e vai pro log). */
  async function recortarFundo(buf, contorno) {
    try {
      return await recortar(buf, { pastaModelos, contorno, log });
    } catch (err) {
      if (err.message === 'SEM_OBJETO') throw err;
      log.error?.('[sem fundo]', err?.message ?? err);
      throw new Error('RECORTE_FALHOU');
    }
  }

  /** Roda um modelo de IA; "não achei rosto" passa, o resto vira MODELO_FALHOU (e vai pro log). */
  async function comModelo(nome, fn) {
    try {
      return await fn();
    } catch (err) {
      if (['SEM_ROSTO', 'SEM_TEXTO'].includes(err.message)) throw err;
      log.error?.(`[${nome}]`, err?.message ?? err);
      throw new Error('MODELO_FALHOU');
    }
  }

  /** Efeitos que só funcionam em foto: se pediu num vídeo, avisa. */
  const pediuSoFoto = ({ semFundo, efeitos }) => semFundo || [...(efeitos ?? [])].some((e) => SO_EM_FOTO.has(e));

  /** Foto ou figurinha parada -> figurinha. Ordem: rosto, desenho, sem fundo/neon, efeitos e legenda. */
  async function figDeImagem(buf, opcoes) {
    let { modo, semFundo, contorno = true } = opcoes;
    const { texto } = opcoes;
    const efeitos = opcoes.efeitos ?? new Set();
    if (efeitos.has('rosto')) {
      buf = await comModelo('rosto', () => recortarRosto(buf, { pasta: pastaModelos, log }));
      if (modo === 'auto' && !semFundo && !efeitos.has('neon')) modo = 'redondo';
    }
    if (efeitos.has('desenho')) buf = await comModelo('desenho', () => estiloDesenho(buf, { pasta: pastaModelos, log }));
    if (efeitos.has('neon')) {
      semFundo = true; // o neon contorna a pessoa: precisa tirar o fundo
      contorno = false;
    }
    if (!semFundo) return imagemParaFigurinha(buf, { modo, texto, efeitos });
    const png = await recortarFundo(buf, contorno);
    return imagemParaFigurinha(png, { modo: modo === 'auto' ? 'inteiro' : modo, texto, efeitos });
  }

  /** Figurinha animada recebida -> nova figurinha. Com efeito, passa pelo caminho do vídeo. */
  async function figDeAnimada(ctx, buf, { modo, texto, efeitos }) {
    if (!efeitos?.size) return texto ? animadaComLegenda(buf, texto) : buf;
    const { webp } = await videoParaFigurinha(await animadaParaVideo(buf, ctx.dir), ctx.dir, {
      modo: modo === 'redondo' ? 'redondo' : 'esticar', texto, efeitos,
      duracao: SEG_MAXIMO, maxSeg: SEG_MAXIMO, padraoSeg: SEG_PADRAO, kbLonga: KB_LONGA,
    });
    return webp;
  }

  async function fig(ctx, midia, opcoes) {
    const { modo, trecho, texto, efeitos } = opcoes;
    if (midia.tipo === 'imagem') return enviarFigurinha(ctx, await figDeImagem(await bufferDe(ctx, midia), opcoes));
    if (midia.tipo === 'figurinha') {
      const buf = await bufferDe(ctx, midia);
      if (!(await animadaDeVerdade(buf))) return enviarFigurinha(ctx, await figDeImagem(buf, opcoes));
      if (pediuSoFoto(opcoes)) throw new Error('SO_FOTO');
      return enviarFigurinha(ctx, await figDeAnimada(ctx, buf, opcoes));
    }
    if (midia.tipo === 'audio') return figComSom(ctx, midia, null, opcoes);
    if (pediuSoFoto(opcoes)) throw new Error('SO_FOTO');
    const { webp } = await videoParaFigurinha(await arquivoDe(ctx, midia), ctx.dir, {
      modo, texto, efeitos,
      inicio: trecho?.inicio ?? 0,
      duracao: duracaoPedida(trecho, SEG_PADRAO),
      maxSeg: SEG_MAXIMO, padraoSeg: SEG_PADRAO, kbLonga: KB_LONGA,
    });
    return enviarFigurinha(ctx, webp);
  }

  /** Várias fotos/vídeos de uma vez (álbum ou "mandei as fotos e depois !fig"): uma figurinha de cada. */
  async function figEmLote(ctx, midias, opcoes) {
    const lista = midias.slice(0, MAX_LOTE);
    let falhas = 0;
    let ultimoErro;
    for (const m of lista) {
      try {
        await fig(ctx, m, { ...opcoes, trecho: temTempo(m) ? opcoes.trecho : null });
      } catch (err) {
        falhas++;
        ultimoErro = err;
        log.error?.('   ✗ uma do lote falhou:', err?.message ?? err);
      }
    }
    if (falhas === lista.length) throw ultimoErro;
    if (falhas) await responder(ctx, `${falhas} de ${lista.length} não deu certo 😕`);
    if (midias.length > MAX_LOTE) await responder(ctx, `fiz as ${MAX_LOTE} primeiras (é o máximo de uma vez)`);
  }

  // ------------------------------------------------------------ álbum / fotos recentes

  /** Se a mensagem faz parte de um álbum: { id do álbum, posição }. */
  function infoAlbum(msg, content) {
    const assoc = msg.message?.messageContextInfo?.messageAssociation
      ?? content?.messageContextInfo?.messageAssociation
      ?? msg.message?.associatedChildMessage?.message?.messageContextInfo?.messageAssociation;
    const tipo = assoc?.associationType;
    if (!assoc?.parentMessageKey?.id || !(tipo === 1 || tipo === 'MEDIA_ALBUM')) return null;
    return { id: assoc.parentMessageKey.id, indice: Number(assoc.messageIndex ?? 0) };
  }

  function lembrarMidia(ctx, midia) {
    const album = infoAlbum(ctx.msg, ctx.content);
    const t = agora();
    const lista = (recentes.get(ctx.chave) ?? []).filter((r) => t - r.t < TEMPO_RECENTE);
    lista.push({ midia, t, album: album?.id ?? null, indice: album?.indice ?? lista.length });
    recentes.set(ctx.chave, lista.slice(-MAX_LOTE * 2));
    if (recentes.size > 500) {
      for (const [k, v] of recentes) if (!v.some((r) => t - r.t < TEMPO_RECENTE)) recentes.delete(k);
    }
  }

  /** Pega (e tira da lista) as fotos/vídeos que a pessoa mandou nos últimos minutos. */
  function pegarRecentes(ctx) {
    const lista = (recentes.get(ctx.chave) ?? []).filter((r) => agora() - r.t < TEMPO_RECENTE);
    recentes.delete(ctx.chave);
    return lista.map((r) => r.midia);
  }

  /**
   * Foto com !fig na legenda que faz parte de um álbum: espera as outras do álbum chegarem
   * (vêm logo em seguida) e devolve todas, na ordem. Fora de álbum, devolve [].
   */
  async function irmaosDoAlbum(ctx) {
    const album = infoAlbum(ctx.msg, ctx.content);
    if (!album) return [];
    const esperado = albuns.get(album.id)?.esperado ?? 0;
    const doAlbum = () => (recentes.get(ctx.chave) ?? []).filter((r) => r.album === album.id);
    const limite = Date.now() + (esperado ? esperaAlbumMs * 2 : esperaAlbumMs);
    while (Date.now() < limite && !(esperado && doAlbum().length + 1 >= esperado)) await dormir(150);
    const outros = doAlbum();
    recentes.set(ctx.chave, (recentes.get(ctx.chave) ?? []).filter((r) => r.album !== album.id));
    return [...outros, { midia: acharMidia(ctx.content), indice: album.indice }]
      .sort((x, y) => x.indice - y.indice)
      .map((r) => r.midia);
  }

  /**
   * Baixa o vídeo de um link. Devolve { midia, trecho } prontos pro fig/figaudio (se o yt-dlp baixou
   * só o pedaço pedido, o trecho passa a começar do 0).
   */
  async function midiaDoLink(ctx, link, { trecho, efeitos }, padrao) {
    if (!linkPermitido(link)) throw new Error('LINK_INVALIDO');
    // Link direto de imagem: baixa sem o yt-dlp.
    if (/\.(jpe?g|png|webp|gif)(\?.*)?$/i.test(new URL(link).pathname + new URL(link).search)) {
      const r = await buscar(link, { signal: AbortSignal.timeout(30_000) });
      const tipo = r.headers?.get?.('content-type') ?? '';
      if (r.ok && /^image\//.test(tipo)) {
        const dados = Buffer.from(await r.arrayBuffer());
        if (dados.length > 20 * 1024 * 1024) throw new Error('ARQUIVO_GRANDE');
        const arquivo = path.join(ctx.dir, 'link-imagem');
        await fsp.writeFile(arquivo, dados);
        return { midia: { tipo: tipo === 'image/gif' ? 'gif' : 'imagem', arquivo, tamanho: dados.length }, trecho };
      }
    }
    if (!links) throw new Error('LINK_FALHOU');
    const fator = fatorTempo(efeitos ?? new Set());
    const inicio = trecho?.inicio ?? 0;
    const duracao = Math.min(trecho?.duracao ?? padrao, SEG_MAXIMO / fator);
    const r = await links.baixar(link, ctx.dir, { inicio, duracao, maxMB: Math.min(maxMB, 300) });
    return {
      midia: { tipo: 'video', arquivo: r.arquivo, tamanho: 0 },
      trecho: r.recortado ? { inicio: 0, duracao: trecho?.duracao } : trecho,
    };
  }

  // ------------------------------------------------------------ !figaudio

  /** Monta figurinha + som a partir de um visual e (opcionalmente) um áudio separado. */
  async function montarComSom(ctx, visual, audio, opcoes) {
    const { modo, trecho, texto, efeitos } = opcoes;
    const fator = fatorTempo(efeitos ?? new Set());
    const arqVis = await arquivoDe(ctx, visual);

    // Só um áudio: vira o cartãozinho de áudio com as ondas mexendo no ritmo do som.
    if (visual.tipo === 'audio') {
      const som = await extrairSom(arqVis, ctx.dir, {
        inicio: trecho?.inicio ?? 0,
        duracao: Math.min(trecho?.duracao ?? SEG_MAXIMO, SEG_MAXIMO / fator),
        efeitos,
      });
      const arqSom = path.join(ctx.dir, 'som-ondas.ogg');
      await fsp.writeFile(arqSom, som.ogg);
      // as ondas já saem do som com o efeito; no vídeo só entram os efeitos de imagem
      const deImagem = new Set([...(efeitos ?? [])].filter((e) => !['reverso', 'acelerado', 'lento', ...SO_EM_FOTO].includes(e)));
      const { webp } = await videoParaFigurinha(await ondasDoAudio(arqSom, ctx.dir, som.duracao), ctx.dir, {
        modo: 'esticar', texto, efeitos: deImagem, duracao: som.duracao,
        maxSeg: SEG_MAXIMO, padraoSeg: SEG_PADRAO, kbLonga: KB_LONGA,
      });
      return { webp, animada: true, som };
    }

    let som;
    if (audio) {
      // Com áudio separado, o tempo pedido vale para o áudio (e por padrão ele vai inteiro, até o máximo).
      // acelerado/lento/reverso também mexem nele.
      som = await extrairSom(await arquivoDe(ctx, audio), ctx.dir, {
        inicio: trecho?.inicio ?? 0,
        duracao: Math.min(trecho?.duracao ?? SEG_MAXIMO, SEG_MAXIMO / fator),
        efeitos,
      });
    }

    let webp;
    let animada = false;
    if (visual.tipo === 'imagem') {
      webp = await figDeImagem(await fsp.readFile(arqVis), opcoes);
      animada = await animadaDeVerdade(webp); // tremer/zoom deixam a foto animada
    } else if (visual.tipo === 'figurinha') {
      const buf = await fsp.readFile(arqVis);
      if (!(await animadaDeVerdade(buf))) {
        webp = await figDeImagem(buf, opcoes);
        animada = await animadaDeVerdade(webp);
      } else {
        if (pediuSoFoto(opcoes)) throw new Error('SO_FOTO');
        animada = true;
        if (efeitos?.size) webp = await figDeAnimada(ctx, buf, opcoes);
        else webp = texto || buf.length > limiteAnimada(som?.duracao ?? 0, KB_LONGA) ? await animadaComLegenda(buf, texto) : buf;
      }
    } else {
      if (pediuSoFoto(opcoes)) throw new Error('SO_FOTO');
      animada = true;
      const v = await videoParaFigurinha(arqVis, ctx.dir, {
        modo, texto, efeitos,
        inicio: som ? 0 : trecho?.inicio ?? 0,
        // com áudio separado, pega do vídeo o tanto que, depois do efeito, dura o mesmo que o som
        duracao: som ? som.duracao / fator : duracaoPedida(trecho, SEG_PADRAO),
        maxSeg: SEG_MAXIMO, padraoSeg: SEG_PADRAO, kbLonga: KB_LONGA,
      });
      webp = v.webp;
      if (!som) som = await extrairSom(arqVis, ctx.dir, { inicio: v.inicio, duracao: v.duracao, efeitos });
    }
    return { webp, animada, som };
  }

  /** Monta e envia a figurinha com som. */
  async function figComSom(ctx, visual, audio, opcoes) {
    return enviarComSom(ctx, await montarComSom(ctx, visual, audio, opcoes));
  }

  /** Envia { webp, animada, som } como figurinha com som (ou separado, se o formato falhar). */
  async function enviarComSom(ctx, r) {
    if (r.som.mudo) {
      await enviarFigurinha(ctx, r.webp);
      return responder(ctx, 'o som tava mudo, mandei sem som 🔇');
    }
    const webp = await setStickerInfo(r.webp, { pack: config.figurinha?.pack ?? 'Bot', autor: config.figurinha?.autor ?? '' });
    try {
      await dormir(sortear(config.atrasoResposta ?? [800, 2200]));
      const enviada = await enviarSom(bot.sock, ctx.jid, {
        webp, ogg: r.som.ogg, segundos: r.som.duracao, animada: r.animada, quoted: ctx.msg, ephemeralExpiration: ctx.expiracao,
      });
      guardar(enviada);
    } catch (err) {
      log.error?.('[figaudio] falhou no formato com som:', err?.message ?? err);
      // Plano B: figurinha + áudio em mensagens separadas.
      await enviar(ctx, { sticker: webp, isAnimated: r.animada });
      await enviar(ctx, { audio: r.som.ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true });
    }
  }

  function guardarPendente(ctx, dados) {
    pendentes.set(ctx.chave, { ...dados, expira: agora() + ESPERA * 1000 });
  }

  const tempoEspera = () => (ESPERA >= 60 ? `${Math.round(ESPERA / 60)} min` : `${ESPERA} s`);

  async function figaudio(ctx, args) {
    const candidatos = [acharMidia(ctx.content), acharMidia(ctx.citada)].filter(Boolean);
    const audio = candidatos.find((m) => m.tipo === 'audio');
    const visual = candidatos.find((m) => m.tipo !== 'audio');

    // Link (TikTok, YouTube...): baixa e usa o som do próprio vídeo.
    const link = !visual && !audio ? acharLink(args.join(' ')) ?? acharLink(textoDe(ctx.citada)) : null;
    if (link) {
      const opcoes = lerOpcoes(args.filter((a) => !a.includes(link)), { video: true });
      const { midia, trecho } = await midiaDoLink(ctx, link, opcoes, SEG_PADRAO);
      if (midia.tipo === 'imagem') {
        await fig(ctx, midia, { ...opcoes, trecho: null });
        return responder(ctx, `o link era uma foto, então saiu sem som. pra pôr som, responde a figurinha com ${p}figaudio e manda o áudio 🎤`);
      }
      if ((await probe(midia.arquivo)).hasAudio) return figComSom(ctx, midia, null, { ...opcoes, trecho });
      await fig(ctx, midia, { ...opcoes, trecho });
      return responder(ctx, 'o vídeo do link não tem som, mandei sem 🔇');
    }

    const opcoes = lerOpcoes(args, { video: candidatos.some(temTempo) });

    if (visual && audio) return figComSom(ctx, visual, audio, opcoes);

    if (visual && (visual.tipo === 'video' || visual.tipo === 'gif')) {
      const temSom = (await probe(await arquivoDe(ctx, visual))).hasAudio;
      if (temSom) return figComSom(ctx, visual, null, opcoes);
      guardarPendente(ctx, { visual, opcoes });
      return responder(ctx, `esse vídeo não tem som 🔇 manda um áudio que eu coloco nele (tem ${tempoEspera()})`);
    }
    if (visual) {
      guardarPendente(ctx, { visual, opcoes });
      return responder(ctx, `agora manda o áudio 🎤 (tem ${tempoEspera()}, ou ${p}cancelar)`);
    }
    if (audio) {
      guardarPendente(ctx, { audio, opcoes });
      return responder(ctx, `agora manda a foto, vídeo ou figurinha 🖼️ (tem ${tempoEspera()}, ou ${p}cancelar)`);
    }
    return responder(ctx, `tem que mandar um vídeo junto 🎬 escreve ${p}figaudio na legenda dele\nou responde um vídeo da conversa com ${p}figaudio`);
  }

  // ------------------------------------------------------------ outros comandos

  async function toimg(ctx) {
    const midia = [acharMidia(ctx.content), acharMidia(ctx.citada)].find((m) => m?.tipo === 'figurinha');
    if (!midia) return responder(ctx, `responde uma figurinha com ${p}toimg`);
    const r = await figurinhaParaMidia(await bufferDe(ctx, midia), ctx.dir);
    if (r.tipo === 'imagem') return enviar(ctx, { image: r.buffer });
    return enviar(ctx, { video: r.buffer, gifPlayback: true });
  }

  async function renomear(ctx, args) {
    const midia = acharMidia(ctx.citada);
    if (midia?.tipo !== 'figurinha') return responder(ctx, `responde uma figurinha com ${p}renomear nome | autor`);
    const [pack, autor] = args.join(' ').split('|').map((s) => s.trim());
    const webp = await setStickerInfo(await bufferDe(ctx, midia), {
      pack: (pack || config.figurinha?.pack || 'Bot').slice(0, 60),
      autor: (autor ?? config.figurinha?.autor ?? '').slice(0, 60),
    });
    return enviar(ctx, { sticker: webp, isAnimated: isAnimatedWebp(webp) });
  }

  /** Quem é a pessoa pra coleção de figurinhas salvas (número, quando dá; você é "eu"). */
  const donoDe = (ctx) => (ctx.msg.key.fromMe ? 'eu' : numerosDe(ctx.msg.key)[0] ?? ctx.pessoa);

  async function salvar(ctx, args) {
    const midia = acharMidia(ctx.citada);
    if (midia?.tipo !== 'figurinha') return responder(ctx, `responde uma figurinha com ${p}salvar nome`);
    if (!args.length) return responder(ctx, `dá um nome pra ela, tipo ${p}salvar bom dia`);
    const nome = await salvas.salvar(donoDe(ctx), args.join(' '), await bufferDe(ctx, midia));
    return responder(ctx, `salva ✅ manda ${p}f ${nome} pra usar`);
  }

  async function listarSalvas(ctx) {
    const lista = await salvas.listar(donoDe(ctx));
    if (!lista.length) return responder(ctx, `você ainda não salvou nenhuma. responde uma figurinha com ${p}salvar nome`);
    return responder(ctx, `*suas figurinhas* (${lista.length}):\n${lista.join(', ')}\n\nmanda ${p}f nome pra usar`);
  }

  async function apagarSalva(ctx, args) {
    if (!args.length) return responder(ctx, `qual? tipo ${p}apagar bom dia`);
    const ok = await salvas.apagar(donoDe(ctx), args.join(' '));
    return responder(ctx, ok ? 'apagada 🗑️' : `não achei essa. manda ${p}salvas pra ver as suas`);
  }

  // ------------------------------------------------------------ !quote

  const semAparelho = (jid) => String(jid ?? '').replace(/:\d+@/, '@');
  const ehVoce = (jid) => {
    const u = bot.sock?.user;
    return Boolean(jid) && [u?.id, u?.lid].filter(Boolean).some((x) => semAparelho(x) === semAparelho(jid));
  };
  /** +55 31 98888-7777, pra quando não sei o nome. */
  function numeroBonito(jid) {
    const n = String(jid ?? '').split('@')[0];
    if (!jid?.endsWith('@s.whatsapp.net') || !/^\d+$/.test(n)) return 'Alguém';
    const m = n.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
    return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : `+${n}`;
  }

  async function fotoDePerfil(jid) {
    try {
      const url = await Promise.race([bot.sock.profilePictureUrl(jid, 'image'), dormir(8000).then(() => null)]);
      if (!url) return null;
      const r = await buscar(url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) return null;
      const foto = Buffer.from(await r.arrayBuffer());
      return foto.length < 5_000_000 ? foto : null;
    } catch {
      return null; // sem foto ou foto escondida pela privacidade: vai a inicial
    }
  }

  async function quote(ctx, args) {
    const contexto = contextoDe(ctx.content);
    let texto = textoDe(ctx.citada).trim();
    let autor;
    let alt;
    if (texto) {
      autor = contexto?.participant || (ctx.grupo ? null : ctx.jid);
    } else if (args.length) {
      // !quote texto: o print sai no seu nome (de quem mandou)
      texto = args.join(' ');
      autor = ctx.msg.key.fromMe ? bot.sock?.user?.id : ctx.msg.key.participant || ctx.jid;
      alt = ctx.msg.key.participantAlt;
    } else {
      return responder(ctx, `responde uma mensagem de texto com ${p}quote`);
    }
    const voce = ehVoce(autor) || (ctx.msg.key.fromMe && !ctx.citada);
    const nome = voce
      ? bot.sock?.user?.name || nomes.get('eu') || 'Eu'
      : nomes.get(autor) ?? nomes.get(alt) ?? (ctx.citada ? numeroBonito(autor) : ctx.msg.pushName || numeroBonito(autor));
    const foto = await fotoDePerfil(voce ? semAparelho(bot.sock?.user?.id) : autor);
    const png = await citacaoPng({ nome, texto, foto, id: autor ?? nome });
    return enviarFigurinha(ctx, await imagemParaFigurinha(png, { modo: 'inteiro' }));
  }

  async function emojimix(ctx, args) {
    const emojis = separarEmojis(args.join(' ') || textoDe(ctx.citada));
    if (!emojis.length) return responder(ctx, `manda dois emojis, tipo ${p}emojimix 😂+🔥`);
    const [a, b = a] = emojis;
    const png = await baixarMistura(a, b, { buscar });
    return enviarFigurinha(ctx, await imagemParaFigurinha(png, { modo: 'inteiro' }));
  }

  // ------------------------------------------------------------ !falar, !colagem, !gif

  async function falarCmd(ctx, args) {
    const frase = (args.join(' ') || textoDe(ctx.citada)).trim().slice(0, 300);
    if (!frase) return responder(ctx, `escreve o que é pra falar, tipo ${p}falar bom dia grupo`);
    const voz = await comModelo('voz', () => falar(frase, { pasta: pastaModelos, log }));
    const som = await somDePcm(voz.pcm, voz.taxa, ctx.dir);
    return enviarComSom(ctx, { webp: await ttp(frase.slice(0, 120)), animada: false, som });
  }

  async function colagem(ctx, args) {
    const propria = acharMidia(ctx.content);
    let midias = [];
    if (propria) {
      const album = await irmaosDoAlbum(ctx);
      midias = album.length ? album : [propria];
    }
    if (midias.length < 2) midias = [...pegarRecentes(ctx), ...midias];
    const fotos = midias.filter((m) => m.tipo === 'imagem' || m.tipo === 'figurinha');
    if (fotos.length < 2) return responder(ctx, `manda de 2 a 9 fotos e depois escreve ${p}colagem`);
    const png = await colagemPng(await Promise.all(fotos.slice(0, 9).map((m) => bufferDe(ctx, m))));
    await enviarFigurinha(ctx, await imagemParaFigurinha(png, { modo: 'inteiro', texto: args.join(' ').slice(0, 80) }));
    if (fotos.length > 9) await responder(ctx, 'usei as 9 primeiras (é o máximo numa colagem)');
  }

  async function gif(ctx, args) {
    let midia = acharMidia(ctx.content) ?? acharMidia(ctx.citada);
    let opcoes = lerOpcoes(args, { video: true });
    if (!midia) {
      const link = acharLink(args.join(' ')) ?? acharLink(textoDe(ctx.citada));
      if (!link) return responder(ctx, `responde um vídeo com ${p}gif (ou manda ${p}gif e o link)`);
      opcoes = lerOpcoes(args.filter((a) => !a.includes(link)), { video: true });
      const r = await midiaDoLink(ctx, link, opcoes, 30);
      midia = r.midia;
      opcoes = { ...opcoes, trecho: r.trecho };
    }
    if (midia.tipo === 'figurinha') {
      const buf = await bufferDe(ctx, midia);
      if (!(await animadaDeVerdade(buf))) return responder(ctx, `essa figurinha é parada. pra virar foto, usa ${p}toimg`);
      return enviar(ctx, { video: (await figurinhaParaMidia(buf, ctx.dir)).buffer, gifPlayback: true });
    }
    if (!['video', 'gif'].includes(midia.tipo)) return responder(ctx, `o ${p}gif é pra vídeo 🎬`);
    const mp4 = await videoParaGif(await arquivoDe(ctx, midia), ctx.dir, {
      inicio: opcoes.trecho?.inicio ?? 0,
      duracao: Math.min(opcoes.trecho?.duracao ?? 30, SEG_MAXIMO),
    });
    return enviar(ctx, { video: mp4, gifPlayback: true });
  }

  async function texto(ctx, args, animado) {
    const t = (args.join(' ') || textoDe(ctx.citada)).trim().slice(0, 80);
    if (!t) return responder(ctx, `escreve o texto depois, tipo ${p}${animado ? 'attp sextou' : 'ttp bom dia'}`);
    return enviarFigurinha(ctx, animado ? await attp(t) : await ttp(t));
  }

  // ------------------------------------------------------------ entrada

  async function executar(ctx, nome, args) {
    switch (nome) {
      case 'fig':
      case 'figvideo': {
        // !fig e !figvideo fazem a mesma coisa; o nome separado é só pra ficar claro no menu.
        const propria = acharMidia(ctx.content);
        const midia = propria ?? acharMidia(ctx.citada);
        // Respondendo um áudio: figurinha com o som e as ondinhas.
        if (midia?.tipo === 'audio') return figComSom(ctx, midia, null, lerOpcoes(args, { video: true }));
        if (midia && midia.tipo !== 'audio') {
          const opcoes = lerOpcoes(args, { video: temTempo(midia) });
          // Foto de um álbum com !fig na legenda: faz o álbum todo.
          const album = propria ? await irmaosDoAlbum(ctx) : [];
          if (album.length > 1) return figEmLote(ctx, album, opcoes);
          return fig(ctx, midia, opcoes);
        }
        // Sem mídia: link, figurinha salva ou as fotos que a pessoa acabou de mandar.
        const link = acharLink(args.join(' ')) ?? acharLink(textoDe(ctx.citada));
        if (link) {
          const opcoes = lerOpcoes(args.filter((a) => !a.includes(link)), { video: true });
          const r = await midiaDoLink(ctx, link, opcoes, SEG_PADRAO);
          // !fig + link sai com o som do vídeo (se tiver); !figvideo + link sai sem som.
          if (nome === 'fig' && r.midia.tipo === 'video' && (await probe(r.midia.arquivo)).hasAudio) {
            return figComSom(ctx, r.midia, null, { ...opcoes, trecho: r.trecho });
          }
          return fig(ctx, r.midia, { ...opcoes, trecho: r.trecho });
        }
        if (args.length) {
          const salva = await salvas.pegar(donoDe(ctx), args.join(' '));
          if (salva) return enviar(ctx, { sticker: salva, isAnimated: isAnimatedWebp(salva) });
        }
        const ultimas = pegarRecentes(ctx);
        if (ultimas.length) return figEmLote(ctx, ultimas, lerOpcoes(args, { video: ultimas.some(temTempo) }));
        return responder(ctx, nome === 'figvideo'
          ? `tem que mandar um vídeo junto 🎬 escreve ${p}figvideo na legenda dele\nou responde um vídeo da conversa com ${p}figvideo`
          : `tem que mandar uma foto junto 📸 escreve ${p}fig na legenda dela\nou responde uma foto da conversa com ${p}fig`);
      }
      case 'semfundo':
        return executar(ctx, 'fig', ['semfundo', ...args]);
      case 'figaudio':
        return figaudio(ctx, args);
      case 'ttp':
        return texto(ctx, args, false);
      case 'attp':
        return texto(ctx, args, true);
      case 'toimg':
        return toimg(ctx);
      case 'renomear':
        return renomear(ctx, args);
      case 'quote':
        return quote(ctx, args);
      case 'emojimix':
        return emojimix(ctx, args);
      case 'salvar':
        return salvar(ctx, args);
      case 'salvas':
        return listarSalvas(ctx);
      case 'apagar':
        return apagarSalva(ctx, args);
      case 'falar':
        return falarCmd(ctx, args);
      case 'colagem':
        return colagem(ctx, args);
      case 'gif':
        return gif(ctx, args);
      case 'menu':
        return responder(ctx, menu(p, { maximo: SEG_MAXIMO }));
      default:
        return undefined;
    }
  }

  function enfileirar(ctx, trabalho) {
    const v = fila.verificar(ctx.pessoa);
    if (v !== 'ok') {
      if (fila.deveAvisar(ctx.pessoa)) {
        const aviso = v === 'ocupado' ? 'calma, ainda tô fazendo a outra ⏳' : 'muita gente usando agora, tenta daqui a pouco ⏳';
        responder(ctx, aviso).catch(() => {});
      }
      return Promise.resolve();
    }
    const inicio = agora();
    // ⏳ assim que o pedido é aceito (mesmo esperando na fila); sai quando termina, deu certo ou não.
    const ampulheta = reagir(ctx, '⏳');
    const naPasta = () =>
      withTemp(async (dir) => {
        ctx.dir = dir;
        ctx.baixados = new Map();
        // Nenhum pedido pode travar a fila: passou do tempo, desiste e segue pro próximo.
        let timer;
        const limite = new Promise((_, rej) => {
          timer = setTimeout(() => rej(new Error('DEMOROU')), (L.tempoMaximoPedidoSegundos ?? 300) * 1000);
        });
        try {
          return await Promise.race([trabalho(), limite]);
        } finally {
          clearTimeout(timer);
        }
      });
    return fila
      .adicionar(ctx.pessoa, naPasta)
      .then(() => log.info?.(`   ✓ pronto pra ${ctx.quem} (${((agora() - inicio) / 1000).toFixed(1)} s)`))
      .catch(async (err) => {
        const conhecido = ERROS[err?.message];
        log.error?.(`   ✗ falhou pra ${ctx.quem}:`, conhecido ? err.message : err);
        await responder(ctx, conhecido ?? 'deu erro aqui 😕 tenta de novo').catch((e) => log.error?.('   ✗ nem consegui responder:', e?.message ?? e));
      })
      .finally(async () => {
        await ampulheta;
        await reagir(ctx, '');
      });
  }

  /** Recebe cada mensagem nova (evento messages.upsert do tipo "notify"). */
  bot.aoReceber = async function aoReceber(msg) {
    if (!msg?.message || !msg.key?.remoteJid) return;
    const { key } = msg;
    const jid = key.remoteJid;
    if (isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid)) return;
    if (key.fromMe && (!config.meusComandos || mensagens.has(key.id))) return;

    // Ignora o que chegou atrasado (ex.: mensagens acumuladas enquanto o bot estava desligado).
    const t = msg.messageTimestamp;
    const ts = (typeof t === 'object' && t?.toNumber ? t.toNumber() : Number(t ?? 0)) * 1000;
    if (ts && agora() - ts > 120_000) return;

    const content = normalizeMessageContent(msg.message);
    if (!content) return;
    const contexto = contextoDe(content);
    const grupo = isJidGroup(jid);
    const pessoa = key.fromMe ? 'eu' : key.participant || jid;
    const dono = key.fromMe || numerosDe(key).some((n) => donos.has(n));
    const ctx = {
      msg, jid, content, pessoa, dono, grupo,
      citada: normalizeMessageContent(contexto?.quotedMessage),
      expiracao: contexto?.expiration || undefined,
      chave: `${jid}|${pessoa}`,
      quem: `${key.fromMe ? 'você' : msg.pushName || pessoa.split('@')[0]}${grupo ? ' (grupo)' : ''}`,
    };

    const texto = textoDe(content).trim();
    const ehComando = texto.startsWith(p);
    const [primeira = '', ...args] = ehComando ? texto.slice(p.length).trim().split(/\s+/) : [];
    const nome = APELIDOS.get(primeira.toLowerCase());

    // Quem pode usar aqui? (o dono pode em qualquer lugar)
    const grupoLiberado = !grupo || dono || config.grupos === 'todos' || gruposAtivos.has(jid);
    const pvLiberado = grupo || config.privado === 'todos' || (config.privado === 'dono' && dono);

    if (nome === 'ativar' || nome === 'desativar') {
      if (!grupo || !dono) return;
      if (nome === 'ativar') gruposAtivos.add(jid);
      else gruposAtivos.delete(jid);
      await salvarGrupos();
      return responder(ctx, nome === 'ativar' ? `bot ativado aqui ✅ manda ${p}menu pra ver os comandos` : 'bot desativado aqui 💤');
    }
    if (!grupoLiberado || !pvLiberado) {
      if (nome) log.info?.(`· ignorei ${p}${primeira} de ${ctx.quem}: ${grupoLiberado ? 'privado bloqueado no config' : `grupo não ativado (manda ${p}ativar nele)`}`);
      return;
    }

    // Guarda o nome de quem fala (pro !quote) e os álbuns que chegam.
    if (!key.fromMe && msg.pushName) {
      lembrarNome([key.participant, key.participantAlt, grupo ? null : jid, grupo ? null : key.remoteJidAlt], msg.pushName);
    }
    if (content.albumMessage) {
      const a = content.albumMessage;
      albuns.set(key.id, { esperado: Number(a.expectedImageCount ?? 0) + Number(a.expectedVideoCount ?? 0), t: agora() });
      if (albuns.size > 200) albuns.delete(albuns.keys().next().value);
      return;
    }

    // Segunda parte do !figaudio (a foto ou o áudio que faltava).
    const pendente = pendentes.get(ctx.chave);
    if (pendente && pendente.expira < agora()) pendentes.delete(ctx.chave);
    if (pendentes.has(ctx.chave) && !ehComando) {
      const midia = acharMidia(content);
      const faltaAudio = !pendente.audio && midia?.tipo === 'audio';
      const faltaVisual = !pendente.visual && midia && midia.tipo !== 'audio';
      if (faltaAudio || faltaVisual) {
        pendentes.delete(ctx.chave);
        const visual = pendente.visual ?? midia;
        const audio = pendente.audio ?? midia;
        log.info?.(`📩 ${midia.tipo} pro ${p}figaudio de ${ctx.quem}`);
        return enfileirar(ctx, () => figComSom(ctx, visual, audio, pendente.opcoes));
      }
      return;
    }

    if (nome === 'cancelar') {
      if (pendentes.delete(ctx.chave)) return responder(ctx, 'cancelado 👍');
      return;
    }

    // Figurinha automática no privado (desligada por padrão).
    if (!ehComando && !grupo && !key.fromMe && config.figAutomaticaNoPrivado) {
      const midia = acharMidia(content);
      if (midia && ['imagem', 'video', 'gif'].includes(midia.tipo)) {
        return enfileirar(ctx, () => fig(ctx, midia, { modo: 'auto', trecho: null, texto: '' }));
      }
      return;
    }

    // Comando desconhecido ou mensagem comum: não faz nada (o seu WhatsApp segue normal).
    // Só lembra das fotos/vídeos por uns minutos, pro caso de a pessoa mandar !fig logo depois.
    if (!nome) {
      const midia = acharMidia(content);
      if (midia && ['imagem', 'video', 'gif'].includes(midia.tipo)) lembrarMidia(ctx, midia);
      return;
    }
    log.info?.(`📩 ${p}${primeira}${args.length ? ` ${args.join(' ')}` : ''} de ${ctx.quem}`);
    return enfileirar(ctx, () => executar(ctx, nome, args));
  };

  bot.MARCA_SOM = MARCA_SOM;
  return bot;
}

/** Grava um stream no disco, parando com ARQUIVO_GRANDE se passar do limite. */
export async function gravarComLimite(stream, limiteBytes, destino) {
  let total = 0;
  const contador = new Transform({
    transform(parte, _enc, cb) {
      total += parte.length;
      if (total > limiteBytes) cb(new Error('ARQUIVO_GRANDE'));
      else cb(null, parte);
    },
  });
  try {
    await pipeline(stream, contador, fs.createWriteStream(destino));
  } catch (err) {
    await fsp.rm(destino, { force: true }).catch(() => {});
    throw err;
  }
  return destino;
}

/** Baixa a mídia da mensagem direto para o disco (aguenta arquivos grandes), com limite de tamanho. */
export async function baixarMidia(midia, limiteBytes, destino) {
  return gravarComLimite(await downloadContentFromMessage(midia.no, midia.dlTipo), limiteBytes, destino);
}
