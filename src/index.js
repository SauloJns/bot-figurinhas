import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import makeWASocket, {
  Browsers, DisconnectReason, fetchLatestBaileysVersion, isJidBroadcast, isJidNewsletter, isJidStatusBroadcast,
  proto, useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { checkFfmpeg } from './ffmpeg.js';
import { criarBot } from './bot.js';
import { prepararRecorte } from './recorte.js';
import { criarBaixadorDeLinks } from './links.js';
import { prepararModelo } from './modelos.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hora = () => new Date().toLocaleTimeString('pt-BR');
const log = {
  info: (...a) => console.log(`[${hora()}]`, ...a),
  error: (...a) => console.error(`[${hora()}] ❌`, ...a),
};

// ---------------------------------------------------------------- configuração

const arquivoConfig = path.join(RAIZ, 'config.js');
if (!fs.existsSync(arquivoConfig)) {
  fs.copyFileSync(path.join(RAIZ, 'config.exemplo.js'), arquivoConfig);
  console.log('Criei o config.js com as configurações padrão (dá pra editar depois).');
}
const config = (await import(pathToFileURL(arquivoConfig).href)).default;
if ((config.dono ?? []).some((n) => /\D/.test(String(n).replace(/[+\s-]/g, '')))) {
  console.log('⚠️  Em "dono" no config.js, use só dígitos com 55 + DDD (ex.: 5531999998888).');
}
if (!config.dono?.length && !config.meusComandos) {
  console.log('⚠️  Sem "dono" e com meusComandos: false, ninguém consegue usar !ativar nos grupos.');
}

const faltando = await checkFfmpeg();
if (faltando.length) {
  console.log(`O ffmpeg que estou usando não tem: ${faltando.join(', ')}.`);
  console.log('Instale um ffmpeg completo e aponte com a variável FFMPEG_PATH.');
  process.exit(1);
}

// ---------------------------------------------------------------- bot

const cacheGrupos = new Map();
const pastaDados = path.join(RAIZ, 'dados');
const links = criarBaixadorDeLinks({ pastaBin: path.join(pastaDados, 'bin'), log });
const bot = await criarBot({ config, pastaDados, cacheGrupos, log, links });

// Downloads de primeira vez (e atualização diária do yt-dlp), em segundo plano: o bot já funciona
// enquanto isso; só o "sem fundo" e o link esperam terminar.
prepararRecorte(path.join(pastaDados, 'modelos'), log).catch((err) => log.error('Não consegui baixar o modelo de tirar fundo:', err.message, '(tento de novo no próximo pedido)'));
links.preparar().catch((err) => log.error('Não consegui preparar o yt-dlp:', err.message, '(tento de novo no próximo link)'));
(async () => {
  for (const nome of ['rosto', 'desenho', 'voz']) {
    await prepararModelo(nome, path.join(pastaDados, 'modelos'), log).catch((err) => log.error(`Não consegui baixar o modelo de ${nome}:`, err.message, '(tento de novo quando pedirem)'));
  }
})();
// Avisos internos da Baileys vão para dados/baileys.log (ajuda a descobrir problemas de conexão).
const loggerBaileys = pino(
  { level: process.env.LOG_BAILEYS || 'warn' },
  pino.destination({ dest: path.join(RAIZ, 'dados', 'baileys.log'), mkdir: true, sync: false }),
);

let tentativas = 0;

async function conectar() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(RAIZ, 'sessao'));
  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {}

  const sock = makeWASocket({
    version,
    auth: state,
    logger: loggerBaileys,
    browser: Browsers.ubuntu('Chrome'),
    // Não aparece "online" e não puxa histórico: seu celular continua recebendo notificação normal.
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    shouldIgnoreJid: (jid) => isJidBroadcast(jid) || isJidNewsletter(jid) || isJidStatusBroadcast(jid),
    // Cache dos grupos: evita buscar os dados do grupo a cada envio.
    cachedGroupMetadata: async (jid) => cacheGrupos.get(jid),
    // Reenvio quando alguém não consegue decifrar a mensagem.
    getMessage: async (key) => bot.mensagens.get(key.id),
  });
  bot.sock = sock;

  let pediuCodigo = false;
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      const numero = String(config.numeroParaCodigo ?? '').replace(/\D/g, '');
      if (numero && !pediuCodigo) {
        pediuCodigo = true;
        try {
          const codigo = await sock.requestPairingCode(numero);
          log.info(`Código para conectar: ${codigo.match(/.{1,4}/g).join('-')}`);
          log.info('No celular: WhatsApp > Aparelhos conectados > Conectar aparelho > Conectar com número de telefone.');
        } catch (err) {
          log.error('Não consegui gerar o código:', err.message);
        }
      } else if (!numero) {
        log.info('Escaneie o QR no WhatsApp > Aparelhos conectados > Conectar aparelho:');
        qrcode.generate(qr, { small: true });
      }
    }
    if (connection === 'open') {
      tentativas = 0;
      log.info(`✅ Conectado como ${sock.user?.id?.split(':')[0]}. Manda !menu em alguma conversa pra testar.`);
    }
    if (connection === 'close') {
      const codigo = lastDisconnect?.error?.output?.statusCode;
      if (codigo === DisconnectReason.loggedOut) {
        log.error('O aparelho foi desconectado pelo celular. Apague a pasta "sessao" e rode de novo para conectar.');
        process.exit(1);
      }
      const espera = codigo === DisconnectReason.restartRequired ? 0 : Math.min(60, 5 * 2 ** tentativas++);
      log.info(`Conexão caiu (${codigo ?? 'sem código'}). Tentando de novo em ${espera} s...`);
      setTimeout(() => conectar().catch((e) => log.error(e)), espera * 1000);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      // Mensagem que chegou ilegível (criptografia). A Baileys pede o reenvio sozinha;
      // se der certo, ela chega de novo aqui com o conteúdo.
      if (!msg.message && msg.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT && !msg.key?.fromMe) {
        const quem = msg.pushName || (msg.key?.participant || msg.key?.remoteJid || '').split('@')[0];
        log.info(`⚠️  chegou uma mensagem de ${quem} que eu não consegui ler (criptografia). Pedi pro WhatsApp reenviar.`);
        continue;
      }
      bot.aoReceber(msg).catch((err) => log.error('[mensagem]', err));
    }
  });

  // Mantém o cache dos grupos em dia (só dos grupos que o bot já usou).
  const atualizarGrupo = async (id) => {
    if (!cacheGrupos.has(id)) return;
    try {
      cacheGrupos.set(id, await sock.groupMetadata(id));
    } catch {}
  };
  sock.ev.on('groups.update', (lista) => lista.forEach((g) => atualizarGrupo(g.id)));
  sock.ev.on('group-participants.update', ({ id }) => atualizarGrupo(id));
}

process.on('unhandledRejection', (err) => log.error('[não tratado]', err));
log.info('Iniciando o bot de figurinhas...');
await conectar();
