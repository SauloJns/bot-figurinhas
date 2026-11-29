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
  limiteAnimada,
} from './media.js';
import { probe } from './ffmpeg.js';
import { setStickerInfo, isAnimatedWebp } from './exif.js';
import { enviarFigurinhaComSom, MARCA_SOM } from './sound-sticker.js';

// ---------------------------------------------------------------- comandos e apelidos

const COMANDOS = {
  fig: ['fig', 'f', 's', 'sticker', 'figurinha'],
  figaudio: ['figaudio', 'figsom', 'fs', 'som', 'figa'],
  ttp: ['ttp'],
  attp: ['attp'],
  toimg: ['toimg', 'img', 'foto'],
  renomear: ['renomear', 'rename', 'take', 'roubar'],
  menu: ['menu', 'ajuda', 'help', 'comandos'],
  cancelar: ['cancelar'],
  ativar: ['ativar'],
  desativar: ['desativar'],
};
const APELIDOS = new Map(Object.entries(COMANDOS).flatMap(([nome, lista]) => lista.map((a) => [a, nome])));

const PALAVRAS_MODO = {
  inteiro: 'inteiro', inteira: 'inteiro', normal: 'inteiro',
  cortar: 'cortar', cortado: 'cortar', cortada: 'cortar', quadrado: 'cortar', quadrada: 'cortar',
  redondo: 'redondo', redonda: 'redondo', circulo: 'redondo', 'círculo': 'redondo', bola: 'redondo',
  esticar: 'esticar', esticado: 'esticar', esticada: 'esticar',
};
const PALAVRAS_MAXIMO = new Set(['max', 'máx', 'maximo', 'máximo', 'tudo', 'todo', 'completo']);

/** Mensagem do !menu (formatação do WhatsApp: *negrito*, _itálico_, `código`). */
export function menu(p = '!', { padrao = 10, maximo = 60 } = {}) {
  const c = (s) => `\`${p}${s}\``;
  return [
    '🤖 *BOT DE FIGURINHAS*',
    '_Manda a mídia com o comando na legenda, ou responde uma mídia com o comando._',
    '',
    `🖼️ *FIGURINHA*  ·  ${c('fig')}`,
    'Foto, vídeo, GIF ou figurinha',
    '',
    '🎨 *Formato*',
    `• ${c('fig')} → normal, a imagem inteira`,
    `• ${c('fig redondo')} → em círculo`,
    `• ${c('fig cortar')} → quadrada, cortando as bordas`,
    `• ${c('fig esticar')} → esticada pra preencher tudo`,
    '',
    '💬 *Legenda de meme*',
    `${c('fig texto de cima | texto de baixo')}`,
    '',
    `⏱️ *Quanto do vídeo* (você escolhe, até ${maximo} s)`,
    `• ${c('fig 20s')} → os primeiros 20 segundos`,
    `• ${c('fig 1:30 15s')} → 15 s a partir de 1:30`,
    `• ${c('fig 0:10-0:40')} → de 0:10 até 0:40`,
    `• ${c('fig max')} → o máximo (${maximo} s)`,
    `_Sem tempo, ele pega os primeiros ${padrao} s._`,
    '',
    `🔊 *FIGURINHA COM SOM*  ·  ${c('figaudio')}`,
    '• Vídeo → figurinha animada com o som dele',
    `• Aceita os mesmos tempos: ${c('figaudio 30s')}`,
    `• Com a sua voz: manda ${c('figaudio')} numa foto e depois grava o áudio 🎤`,
    '',
    '✍️ *TEXTO*',
    `• ${c('ttp oi gente')} → figurinha de texto`,
    `• ${c('attp sextou')} → texto piscando colorido 🌈`,
    '',
    '🧰 *EXTRAS*',
    `• ${c('toimg')} → figurinha vira foto ou vídeo`,
    `• ${c('renomear Pack | Autor')} → muda o nome da figurinha`,
    '',
    `💡 Dá pra misturar: ${c('fig redondo 15s kkkk')}`,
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
 *   redondo | cortar | esticar        formato
 *   20s, 20seg, 20 (só em vídeo)      quantos segundos
 *   1:30                              a partir de quando
 *   0:10-0:40                         trecho
 *   max                               o máximo permitido
 * O resto vira legenda.
 */
export function lerOpcoes(args, { video = false } = {}) {
  let modo = 'inteiro';
  let inicio;
  let duracao;
  const resto = [];
  for (const palavra of args) {
    const w = palavra.toLowerCase();
    if (resto.length) {
      resto.push(palavra);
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
  return { modo, trecho, texto: resto.join(' ').slice(0, 80) };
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
 */
export async function criarBot({ config, pastaDados, cacheGrupos = new Map(), baixar = baixarMidia, enviarSom = enviarFigurinhaComSom, log = console, agora = () => Date.now() }) {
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
  const c = (s) => `\`${p}${s}\``;

  const ERROS = {
    SEM_VIDEO: '😕 Não consegui ler esse vídeo. Tenta mandar de novo ou outro arquivo.',
    GRANDE_DEMAIS: `😅 Ficou pesado demais pra virar figurinha. Tenta um trecho menor, tipo ${c('fig 15s')}.`,
    ARQUIVO_GRANDE: `📦 Arquivo grande demais (máximo ${maxMB >= 1024 ? `${(maxMB / 1024).toFixed(maxMB % 1024 ? 1 : 0)} GB` : `${maxMB} MB`}).`,
  };

  const arquivoGrupos = path.join(pastaDados, 'grupos.json');
  let gruposAtivos = new Set();
  try {
    gruposAtivos = new Set(JSON.parse(await fsp.readFile(arquivoGrupos, 'utf8')));
  } catch {}
  const salvarGrupos = async () => {
    await fsp.mkdir(pastaDados, { recursive: true });
    await fsp.writeFile(arquivoGrupos, JSON.stringify([...gruposAtivos], null, 2));
  };

  const bot = { sock: null, fila, mensagens, pendentes, gruposAtivos };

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

  /** Reage com ⏳ na mensagem enquanto processa algo demorado; tira no final. */
  async function reagir(ctx, emoji) {
    try {
      await bot.sock.sendMessage(ctx.jid, { react: { text: emoji, key: ctx.msg.key } });
    } catch {}
  }
  async function comAmpulheta(ctx, fn) {
    await reagir(ctx, '⏳');
    try {
      return await fn();
    } finally {
      await reagir(ctx, '');
    }
  }

  async function enviarFigurinha(ctx, webp) {
    const comInfo = await setStickerInfo(webp, { pack: config.figurinha?.pack ?? 'Bot', autor: config.figurinha?.autor ?? '' });
    return enviar(ctx, { sticker: comInfo, isAnimated: isAnimatedWebp(comInfo) });
  }

  /** Baixa a mídia direto para a pasta temporária do pedido (uma vez só) e devolve o caminho. */
  async function arquivoDe(ctx, midia) {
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

  async function fig(ctx, midia, { modo, trecho, texto }) {
    if (midia.tipo === 'imagem') return enviarFigurinha(ctx, await imagemParaFigurinha(await bufferDe(ctx, midia), { modo, texto }));
    if (midia.tipo === 'figurinha') {
      const buf = await bufferDe(ctx, midia);
      if (!isAnimatedWebp(buf)) return enviarFigurinha(ctx, await imagemParaFigurinha(buf, { modo, texto }));
      return enviarFigurinha(ctx, texto ? await animadaComLegenda(buf, texto) : buf);
    }
    return comAmpulheta(ctx, async () => {
      const { webp } = await videoParaFigurinha(await arquivoDe(ctx, midia), ctx.dir, {
        modo, texto,
        inicio: trecho?.inicio ?? 0,
        duracao: duracaoPedida(trecho, SEG_PADRAO),
        maxSeg: SEG_MAXIMO, padraoSeg: SEG_PADRAO, kbLonga: KB_LONGA,
      });
      return enviarFigurinha(ctx, webp);
    });
  }

  // ------------------------------------------------------------ !figaudio

  /** Monta e envia a figurinha com som a partir de um visual e (opcionalmente) um áudio separado. */
  async function figComSom(ctx, visual, audio, { modo, trecho, texto }) {
    const r = await comAmpulheta(ctx, async () => {
      const arqVis = await arquivoDe(ctx, visual);
      let som;
      if (audio) {
        // Com áudio separado, o tempo pedido vale para o áudio (e por padrão ele vai inteiro, até o máximo).
        som = await extrairSom(await arquivoDe(ctx, audio), ctx.dir, {
          inicio: trecho?.inicio ?? 0,
          duracao: duracaoPedida(trecho, SEG_MAXIMO),
        });
      }

      let webp;
      let animada = false;
      if (visual.tipo === 'imagem') {
        webp = await imagemParaFigurinha(await fsp.readFile(arqVis), { modo, texto });
      } else if (visual.tipo === 'figurinha') {
        const buf = await fsp.readFile(arqVis);
        animada = isAnimatedWebp(buf);
        if (!animada) webp = await imagemParaFigurinha(buf, { modo, texto });
        else webp = texto || buf.length > limiteAnimada(som?.duracao ?? 0, KB_LONGA) ? await animadaComLegenda(buf, texto) : buf;
      } else {
        animada = true;
        const v = await videoParaFigurinha(arqVis, ctx.dir, {
          modo, texto,
          inicio: som ? 0 : trecho?.inicio ?? 0,
          duracao: som ? som.duracao : duracaoPedida(trecho, SEG_PADRAO),
          maxSeg: SEG_MAXIMO, padraoSeg: SEG_PADRAO, kbLonga: KB_LONGA,
        });
        webp = v.webp;
        if (!som) som = await extrairSom(arqVis, ctx.dir, { inicio: v.inicio, duracao: v.duracao });
      }
      return { webp, animada, som };
    });

    if (r.som.mudo) {
      await enviarFigurinha(ctx, r.webp);
      return responder(ctx, '🔇 O som tava mudo, então mandei a figurinha sem som.');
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
    const opcoes = lerOpcoes(args, { video: candidatos.some(temTempo) });

    if (visual && audio) return figComSom(ctx, visual, audio, opcoes);

    if (visual && (visual.tipo === 'video' || visual.tipo === 'gif')) {
      const temSom = (await probe(await arquivoDe(ctx, visual))).hasAudio;
      if (temSom) return figComSom(ctx, visual, null, opcoes);
      guardarPendente(ctx, { visual, opcoes });
      return responder(ctx, `🔇 Esse vídeo não tem som.\n🎤 Manda um áudio (pode gravar) nos próximos ${tempoEspera()} que eu coloco nele.`);
    }
    if (visual) {
      guardarPendente(ctx, { visual, opcoes });
      return responder(ctx, `🎤 Agora manda o áudio (pode gravar) nos próximos ${tempoEspera()}.\n_Pra desistir: ${c('cancelar')}_`);
    }
    if (audio) {
      guardarPendente(ctx, { audio, opcoes });
      return responder(ctx, `🖼️ Agora manda a foto, vídeo ou figurinha nos próximos ${tempoEspera()}.\n_Pra desistir: ${c('cancelar')}_`);
    }
    return responder(ctx, [
      `🔊 *Figurinha com som*`,
      `• Manda um vídeo com ${c('figaudio')} na legenda`,
      `• Ou manda ${c('figaudio')} numa foto e depois grava o áudio`,
      `_Tempo: ${c('figaudio 30s')} · ${c('figaudio 0:10-0:40')}_`,
    ].join('\n'));
  }

  // ------------------------------------------------------------ outros comandos

  async function toimg(ctx) {
    const midia = [acharMidia(ctx.content), acharMidia(ctx.citada)].find((m) => m?.tipo === 'figurinha');
    if (!midia) return responder(ctx, `🔄 Responde uma figurinha com ${c('toimg')} que eu transformo em foto.`);
    const r = await figurinhaParaMidia(await bufferDe(ctx, midia), ctx.dir);
    if (r.tipo === 'imagem') return enviar(ctx, { image: r.buffer });
    return enviar(ctx, { video: r.buffer, gifPlayback: true });
  }

  async function renomear(ctx, args) {
    const midia = acharMidia(ctx.citada);
    if (midia?.tipo !== 'figurinha') return responder(ctx, `✏️ Responde uma figurinha com ${c('renomear Pack | Autor')}`);
    const [pack, autor] = args.join(' ').split('|').map((s) => s.trim());
    const webp = await setStickerInfo(await bufferDe(ctx, midia), {
      pack: (pack || config.figurinha?.pack || 'Bot').slice(0, 60),
      autor: (autor ?? config.figurinha?.autor ?? '').slice(0, 60),
    });
    return enviar(ctx, { sticker: webp, isAnimated: isAnimatedWebp(webp) });
  }

  async function texto(ctx, args, animado) {
    const t = (args.join(' ') || textoDe(ctx.citada)).trim().slice(0, 80);
    if (!t) return responder(ctx, `✍️ Escreve o texto depois do comando, tipo ${c(animado ? 'attp sextou' : 'ttp bom dia')}`);
    return enviarFigurinha(ctx, animado ? await attp(t) : await ttp(t));
  }

  // ------------------------------------------------------------ entrada

  async function executar(ctx, nome, args) {
    switch (nome) {
      case 'fig': {
        const midia = acharMidia(ctx.content) ?? acharMidia(ctx.citada);
        if (!midia || midia.tipo === 'audio') {
          return responder(ctx, `📎 Manda uma foto, vídeo ou GIF com ${c('fig')} na legenda, ou responde uma mídia com ${c('fig')}.\n_Todos os comandos: ${c('menu')}_`);
        }
        return fig(ctx, midia, lerOpcoes(args, { video: temTempo(midia) }));
      }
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
      case 'menu':
        return responder(ctx, menu(p, { padrao: SEG_PADRAO, maximo: SEG_MAXIMO }));
      default:
        return undefined;
    }
  }

  function enfileirar(ctx, trabalho) {
    const v = fila.verificar(ctx.pessoa);
    if (v !== 'ok') {
      if (fila.deveAvisar(ctx.pessoa)) {
        const aviso = v === 'ocupado' ? '⏳ Calma, ainda tô fazendo a anterior!' : '⏳ Muita coisa ao mesmo tempo, tenta daqui a pouco.';
        responder(ctx, aviso).catch(() => {});
      }
      return Promise.resolve();
    }
    const naPasta = () =>
      withTemp(async (dir) => {
        ctx.dir = dir;
        ctx.baixados = new Map();
        return trabalho();
      });
    return fila.adicionar(ctx.pessoa, naPasta).catch(async (err) => {
      const conhecido = ERROS[err?.message];
      if (!conhecido) log.error?.('[erro]', err);
      await responder(ctx, conhecido ?? '😕 Deu erro aqui. Tenta de novo ou com outro arquivo.').catch(() => {});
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
      return responder(ctx, nome === 'ativar' ? `✅ *Bot ativado neste grupo!*\nManda ${c('menu')} pra ver o que dá pra fazer.` : '💤 Bot desativado neste grupo.');
    }
    if (!grupoLiberado || !pvLiberado) return;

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
        return enfileirar(ctx, () => figComSom(ctx, visual, audio, pendente.opcoes));
      }
      return;
    }

    if (nome === 'cancelar') {
      if (pendentes.delete(ctx.chave)) return responder(ctx, '👍 Cancelado.');
      return;
    }

    // Figurinha automática no privado (desligada por padrão).
    if (!ehComando && !grupo && !key.fromMe && config.figAutomaticaNoPrivado) {
      const midia = acharMidia(content);
      if (midia && ['imagem', 'video', 'gif'].includes(midia.tipo)) {
        return enfileirar(ctx, () => fig(ctx, midia, { modo: 'inteiro', trecho: null, texto: '' }));
      }
      return;
    }

    // Comando desconhecido ou mensagem comum: não faz nada (o seu WhatsApp segue normal).
    if (!nome) return;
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
