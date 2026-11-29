import fs from 'node:fs/promises';
import path from 'node:path';
import {
  downloadContentFromMessage, getContentType, isJidGroup, isJidBroadcast, isJidNewsletter, isJidStatusBroadcast,
  normalizeMessageContent,
} from '@whiskeysockets/baileys';
import { Fila } from './fila.js';
import {
  withTemp, imagemParaFigurinha, videoParaFigurinha, extrairSom, figurinhaParaMidia, animadaComLegenda, ttp, attp,
  LIMITE_ANIMADA,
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

export function menu(p = '!') {
  return [
    '🤖 *Bot de figurinhas*',
    '',
    `*${p}fig*: manda ou responde foto, vídeo, GIF ou figurinha`,
    `   ↳ ${p}fig redondo · ${p}fig cortar · ${p}fig esticar`,
    `   ↳ ${p}fig texto de cima | texto de baixo`,
    `   ↳ ${p}fig 0:05-0:10 (trecho do vídeo)`,
    `*${p}figaudio*: figurinha com som 🔊`,
    '   ↳ vídeo: usa o som do próprio vídeo',
    '   ↳ foto/figurinha + áudio: manda um respondendo o outro,',
    `      ou manda ${p}figaudio e depois o que faltar`,
    `*${p}ttp texto*: figurinha de texto`,
    `*${p}attp texto*: texto colorido piscando`,
    `*${p}toimg*: responde uma figurinha pra virar foto/vídeo`,
    `*${p}renomear pack | autor*: responde uma figurinha`,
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

/** "1:24", "84", "84s", "1:24.5" -> segundos (ou NaN). */
export function lerTempo(s) {
  const m = String(s).trim().toLowerCase().match(/^(?:(\d{1,2}):)?(\d{1,2}(?:\.\d+)?)s?$/);
  if (!m) return NaN;
  return (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
}

/** "0:05-0:10" -> {inicio:5, duracao:5}; "0:05" ou "5s" -> {inicio:5}; senão null. */
export function lerTrecho(token) {
  if (token.includes('-')) {
    const [a, b] = token.split('-');
    const ini = lerTempo(a);
    const fim = lerTempo(b);
    if (Number.isFinite(ini) && Number.isFinite(fim) && fim > ini) return { inicio: ini, duracao: fim - ini };
    return null;
  }
  if (/[:s]/i.test(token)) {
    const ini = lerTempo(token);
    return Number.isFinite(ini) ? { inicio: ini } : null;
  }
  return null;
}

/** Separa modo, trecho e legenda dos argumentos do !fig/!figaudio. */
export function lerOpcoes(args) {
  let modo = 'inteiro';
  let trecho = null;
  const resto = [];
  for (const palavra of args) {
    const p = palavra.toLowerCase();
    if (PALAVRAS_MODO[p] && !resto.length) modo = PALAVRAS_MODO[p];
    else if (!trecho && !resto.length && lerTrecho(p)) trecho = lerTrecho(p);
    else resto.push(palavra);
  }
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

const ERROS = {
  SEM_VIDEO: 'Não consegui ler esse vídeo 😕',
  GRANDE_DEMAIS: 'Ficou pesado demais pra figurinha. Tenta um trecho menor, tipo `!fig 0:00-0:04`.',
  ARQUIVO_GRANDE: 'Arquivo grande demais pra mim 😅',
};

const sortear = ([a, b]) => a + Math.random() * (b - a);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- o bot

/**
 * @param {object} o
 * @param {object} o.config        conteúdo do config.js
 * @param {string} o.pastaDados    onde guardar grupos ativados
 * @param {Map}    o.cacheGrupos   cache de metadados de grupo (usado pela Baileys)
 * @param {Function} [o.baixar]    (midia, limiteBytes) => Buffer — trocado nos testes
 * @param {Function} [o.enviarSom] envio da figurinha com som — trocado nos testes
 */
export async function criarBot({ config, pastaDados, cacheGrupos = new Map(), baixar = baixarMidia, enviarSom = enviarFigurinhaComSom, log = console, agora = () => Date.now() }) {
  const p = config.prefixo ?? '!';
  const L = config.limites ?? {};
  const limiteBytes = (L.tamanhoMaximoMB ?? 16) * 1024 * 1024;
  const fila = new Fila(L, agora);
  const pendentes = new Map(); // "chat|pessoa" -> { visual?, audio?, opcoes, expira }
  const mensagens = new Map(); // id -> mensagem enviada (para reenvio quando alguém não consegue decifrar)
  const donos = new Set((config.dono ?? []).flatMap((n) => [...variantes(n)]));

  const arquivoGrupos = path.join(pastaDados, 'grupos.json');
  let gruposAtivos = new Set();
  try {
    gruposAtivos = new Set(JSON.parse(await fs.readFile(arquivoGrupos, 'utf8')));
  } catch {}
  const salvarGrupos = async () => {
    await fs.mkdir(pastaDados, { recursive: true });
    await fs.writeFile(arquivoGrupos, JSON.stringify([...gruposAtivos], null, 2));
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

  async function enviarFigurinha(ctx, webp) {
    const comInfo = await setStickerInfo(webp, { pack: config.figurinha?.pack ?? 'Bot', autor: config.figurinha?.autor ?? '' });
    return enviar(ctx, { sticker: comInfo, isAnimated: isAnimatedWebp(comInfo) });
  }

  /** Baixa a mídia uma vez só (fica guardada no próprio objeto). */
  const pegar = async (midia) => {
    if (midia.tamanho > limiteBytes) throw new Error('ARQUIVO_GRANDE');
    midia.buf ??= await baixar(midia, limiteBytes);
    return midia.buf;
  };

  // ------------------------------------------------------------ !fig

  async function fig(ctx, midia, { modo, trecho, texto }) {
    const buf = await pegar(midia);
    if (midia.tipo === 'imagem') return enviarFigurinha(ctx, await imagemParaFigurinha(buf, { modo, texto }));
    if (midia.tipo === 'figurinha') {
      if (!isAnimatedWebp(buf)) return enviarFigurinha(ctx, await imagemParaFigurinha(buf, { modo, texto }));
      return enviarFigurinha(ctx, texto ? await animadaComLegenda(buf, texto) : buf);
    }
    if (midia.tipo === 'video' || midia.tipo === 'gif') {
      const { webp } = await withTemp(async (dir) => {
        const arq = path.join(dir, 'entrada');
        await fs.writeFile(arq, buf);
        return videoParaFigurinha(arq, dir, {
          modo, texto, inicio: trecho?.inicio ?? 0, duracao: trecho?.duracao, maxSeg: L.segundosFig ?? 10,
        });
      });
      return enviarFigurinha(ctx, webp);
    }
    return responder(ctx, `Manda foto, vídeo ou GIF com *${p}fig*, ou responde um com *${p}fig* 😉`);
  }

  // ------------------------------------------------------------ !figaudio

  /** Monta e envia a figurinha com som a partir de um visual e (opcionalmente) um áudio separado. */
  async function figComSom(ctx, visual, audio, { modo, trecho, texto }) {
    const maxSom = L.segundosSom ?? 10;
    const visBuf = await pegar(visual);
    const audBuf = audio ? await pegar(audio) : null;

    const r = await withTemp(async (dir) => {
      const arqVis = path.join(dir, 'visual');
      await fs.writeFile(arqVis, visBuf);
      let som;
      if (audBuf) {
        const arqAud = path.join(dir, 'audio');
        await fs.writeFile(arqAud, audBuf);
        som = await extrairSom(arqAud, dir, { inicio: trecho?.inicio ?? 0, duracao: Math.min(trecho?.duracao ?? maxSom, maxSom) });
      }

      let webp;
      let animada = false;
      let inicioVideo = 0;
      let duracaoVideo;
      if (visual.tipo === 'imagem') {
        webp = await imagemParaFigurinha(visBuf, { modo, texto });
      } else if (visual.tipo === 'figurinha') {
        animada = isAnimatedWebp(visBuf);
        if (!animada) webp = await imagemParaFigurinha(visBuf, { modo, texto });
        else webp = texto || visBuf.length > LIMITE_ANIMADA ? await animadaComLegenda(visBuf, texto) : visBuf;
      } else {
        animada = true;
        const v = await videoParaFigurinha(arqVis, dir, {
          modo, texto,
          // com áudio separado, o trecho vale para o áudio e o vídeo começa do zero
          inicio: som ? 0 : trecho?.inicio ?? 0,
          duracao: som ? som.duracao : Math.min(trecho?.duracao ?? maxSom, maxSom),
          maxSeg: maxSom,
        });
        webp = v.webp;
        inicioVideo = v.inicio;
        duracaoVideo = v.duracao;
        if (!som) som = await extrairSom(arqVis, dir, { inicio: inicioVideo, duracao: duracaoVideo });
      }
      return { webp, animada, som };
    });

    if (r.som.mudo) {
      await enviarFigurinha(ctx, r.webp);
      return responder(ctx, 'O som tava mudo, então mandei sem som 🔇');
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
    pendentes.set(ctx.chave, { ...dados, expira: agora() + (L.esperaSegundos ?? 120) * 1000 });
  }

  async function figaudio(ctx, opcoes) {
    const candidatos = [acharMidia(ctx.content), acharMidia(ctx.citada)].filter(Boolean);
    const audio = candidatos.find((m) => m.tipo === 'audio');
    const visual = candidatos.find((m) => m.tipo !== 'audio');
    const espera = L.esperaSegundos ?? 120;

    if (visual && audio) return figComSom(ctx, visual, audio, opcoes);

    if (visual && (visual.tipo === 'video' || visual.tipo === 'gif')) {
      const temSom = await withTemp(async (dir) => {
        const arq = path.join(dir, 'v');
        await fs.writeFile(arq, await pegar(visual));
        return (await probe(arq)).hasAudio;
      });
      if (temSom) return figComSom(ctx, visual, null, opcoes);
      guardarPendente(ctx, { visual, opcoes });
      return responder(ctx, `Esse vídeo não tem som. Manda um áudio em até ${espera / 60} min que eu coloco nele 🎤`);
    }
    if (visual) {
      guardarPendente(ctx, { visual, opcoes });
      return responder(ctx, `Agora manda o áudio (pode gravar) em até ${espera / 60} min 🎤`);
    }
    if (audio) {
      guardarPendente(ctx, { audio, opcoes });
      return responder(ctx, `Agora manda a foto, vídeo ou figurinha em até ${espera / 60} min 🖼️`);
    }
    return responder(ctx, `Manda um vídeo com *${p}figaudio*, ou uma foto/figurinha e um áudio 🔊`);
  }

  // ------------------------------------------------------------ outros comandos

  async function toimg(ctx) {
    const midia = [acharMidia(ctx.content), acharMidia(ctx.citada)].find((m) => m?.tipo === 'figurinha');
    if (!midia) return responder(ctx, `Responde uma figurinha com *${p}toimg*`);
    const r = await withTemp(async (dir) => figurinhaParaMidia(await pegar(midia), dir));
    if (r.tipo === 'imagem') return enviar(ctx, { image: r.buffer });
    return enviar(ctx, { video: r.buffer, gifPlayback: true });
  }

  async function renomear(ctx, args) {
    const midia = acharMidia(ctx.citada);
    if (midia?.tipo !== 'figurinha') return responder(ctx, `Responde uma figurinha com *${p}renomear pack | autor*`);
    const [pack, autor] = args.join(' ').split('|').map((s) => s.trim());
    const webp = await setStickerInfo(await pegar(midia), {
      pack: (pack || config.figurinha?.pack || 'Bot').slice(0, 60),
      autor: (autor ?? config.figurinha?.autor ?? '').slice(0, 60),
    });
    return enviar(ctx, { sticker: webp, isAnimated: isAnimatedWebp(webp) });
  }

  async function texto(ctx, args, animado) {
    const t = (args.join(' ') || textoDe(ctx.citada)).trim().slice(0, 80);
    if (!t) return responder(ctx, `Use assim: *${p}${animado ? 'attp' : 'ttp'} seu texto*`);
    return enviarFigurinha(ctx, animado ? await attp(t) : await ttp(t));
  }

  // ------------------------------------------------------------ entrada

  async function executar(ctx, nome, args) {
    switch (nome) {
      case 'fig': {
        const midia = acharMidia(ctx.content) ?? acharMidia(ctx.citada);
        if (!midia || midia.tipo === 'audio') return responder(ctx, `Manda foto, vídeo ou GIF com *${p}fig*, ou responde um com *${p}fig* 😉`);
        return fig(ctx, midia, lerOpcoes(args));
      }
      case 'figaudio':
        return figaudio(ctx, lerOpcoes(args));
      case 'ttp':
        return texto(ctx, args, false);
      case 'attp':
        return texto(ctx, args, true);
      case 'toimg':
        return toimg(ctx);
      case 'renomear':
        return renomear(ctx, args);
      case 'menu':
        return responder(ctx, menu(p));
      default:
        return undefined;
    }
  }

  function enfileirar(ctx, trabalho) {
    const v = fila.verificar(ctx.pessoa);
    if (v !== 'ok') {
      if (fila.deveAvisar(ctx.pessoa)) {
        const aviso = v === 'ocupado' ? 'Calma, ainda tô fazendo a anterior ⏳' : 'Muita coisa ao mesmo tempo, tenta daqui a pouco ⏳';
        responder(ctx, aviso).catch(() => {});
      }
      return Promise.resolve();
    }
    return fila.adicionar(ctx.pessoa, trabalho).catch(async (err) => {
      const conhecido = ERROS[err?.message];
      if (!conhecido) log.error?.('[erro]', err);
      await responder(ctx, conhecido ?? 'Deu erro aqui 😕 tenta de novo ou com outro arquivo').catch(() => {});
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
      return responder(ctx, nome === 'ativar' ? `✅ Bot ativado aqui. Manda *${p}menu* pra ver os comandos.` : '💤 Bot desativado neste grupo.');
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
      if (pendentes.delete(ctx.chave)) return responder(ctx, 'Cancelado 👍');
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

/** Baixa a mídia da mensagem com limite de tamanho. */
export async function baixarMidia(midia, limiteBytes) {
  const stream = await downloadContentFromMessage(midia.no, midia.dlTipo);
  const partes = [];
  let total = 0;
  for await (const parte of stream) {
    total += parte.length;
    if (total > limiteBytes) throw new Error('ARQUIVO_GRANDE');
    partes.push(parte);
  }
  return Buffer.concat(partes);
}
