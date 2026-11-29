/**
 * Figurinha com som (recurso novo do WhatsApp, ainda não documentado).
 *
 * Estrutura descoberta por engenharia reversa e publicada em
 * github.com/coelhobugado/whatsapp-figurinhas-com-som (licença MIT):
 *
 *   Message
 *    └─ 134 FutureProofMessage
 *         └─ 1 Message
 *              └─ 26 StickerMessage (WebP)
 *                   └─ 26 AudioMessage (Ogg/Opus + streamingSidecar)
 *
 * Os campos 134 (em Message) e 26 (em StickerMessage) não existem no protobuf da
 * Baileys 7.0.0-rc14, então os bytes são montados aqui e um encoder adaptado os
 * anexa. Se o WhatsApp mudar o formato, a figurinha pode chegar sem som.
 */
import { createCipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { generateWAMessageFromContent, getMediaKeys, prepareWAMessageMedia, proto } from '@whiskeysockets/baileys';

const CAMPO_STICKER = 26; // Message.stickerMessage
const CAMPO_AUDIO_NA_FIGURINHA = 26; // StickerMessage.<áudio>
const CAMPO_ENVELOPE = 134; // Message.<FutureProofMessage da figurinha com som>
const CAMPO_FUTURE_PROOF = 1; // FutureProofMessage.message
const BLOCO_SIDECAR = 64 * 1024;

/**
 * Marca as mensagens que devem sair no formato com som. É um Symbol enumerável para
 * sobreviver aos `{ ...message }` que a Baileys faz (grupos, reenvio); o protobufjs
 * ignora chaves Symbol, então nada vaza para outras mensagens.
 */
export const MARCA_SOM = Symbol.for('bot-figurinhas.som');

function varint(n) {
  const bytes = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    bytes.push(b);
  } while (n);
  return Buffer.from(bytes);
}

/** Campo protobuf "length-delimited" (wire type 2). */
function campo(numero, payload) {
  return Buffer.concat([varint(numero * 8 + 2), varint(payload.length), payload]);
}

/** Bytes do FutureProofMessage que vai no campo 134. */
export function montarEnvelope(sticker, audio) {
  const stickerBytes = Buffer.concat([
    Buffer.from(proto.Message.StickerMessage.encode(sticker).finish()),
    campo(CAMPO_AUDIO_NA_FIGURINHA, Buffer.from(proto.Message.AudioMessage.encode(audio).finish())),
  ]);
  return campo(CAMPO_FUTURE_PROOF, campo(CAMPO_STICKER, stickerBytes));
}

let encoderInstalado = false;
/**
 * Troca `proto.Message.encode` por uma versão que, só nas mensagens marcadas, tira o
 * campo 26 e escreve o envelope 134. Todo o resto passa direto pelo original.
 * A Baileys usa essa mesma função para a cópia que vai aos seus outros aparelhos.
 */
export function instalarEncoder() {
  if (encoderInstalado) return;
  const original = proto.Message.encode;
  proto.Message.encode = function encode(message, writer) {
    const envelope = message?.[MARCA_SOM];
    if (!envelope) return original.call(proto.Message, message, writer);
    // stickerMessage fica no objeto só para a Baileys marcar mediatype="sticker" no envio.
    const { stickerMessage: _soParaBaileys, ...resto } = message;
    const out = original.call(proto.Message, resto, writer);
    out.uint32(CAMPO_ENVELOPE * 8 + 2).bytes(envelope);
    return out;
  };
  encoderInstalado = true;
}

/**
 * streamingSidecar do áudio: HMAC-SHA256 (10 bytes) de cada bloco de 64 KiB do arquivo
 * cifrado, encadeado com os 16 bytes anteriores (o IV no primeiro bloco). Refaz a
 * cifragem com a mesma mediaKey e confere o hash com o que foi enviado ao servidor.
 */
export async function criarSidecar(audio, mediaKey, fileEncSha256) {
  const { iv, cipherKey, macKey } = await getMediaKeys(Buffer.from(mediaKey), 'audio');
  const cipher = createCipheriv('aes-256-cbc', cipherKey, iv);
  const cifrado = Buffer.concat([cipher.update(audio), cipher.final()]);
  const mac = createHmac('sha256', macKey).update(iv).update(cifrado).digest().subarray(0, 10);
  const hash = createHash('sha256').update(cifrado).update(mac).digest();
  const esperado = Buffer.from(fileEncSha256);
  if (hash.length !== esperado.length || !timingSafeEqual(hash, esperado)) {
    throw new Error('O áudio cifrado não confere com o que foi enviado.');
  }
  const partes = [];
  for (let i = 0; i < cifrado.length; i += BLOCO_SIDECAR) {
    const anterior = i === 0 ? iv : cifrado.subarray(i - 16, i);
    partes.push(
      createHmac('sha256', macKey).update(anterior).update(cifrado.subarray(i, i + BLOCO_SIDECAR)).digest().subarray(0, 10),
    );
  }
  return Buffer.concat(partes);
}

/**
 * Sobe a figurinha e o som, monta a mensagem e envia.
 * Devolve a mensagem (com a marca) para guardar no cache de reenvio.
 */
export async function enviarFigurinhaComSom(sock, jid, { webp, ogg, segundos, animada, quoted, ephemeralExpiration }) {
  if (!sock.user?.id) throw new Error('Ainda não conectado.');
  const opcoesUpload = { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 60_000 };

  const [visual, som] = await Promise.all([
    prepareWAMessageMedia({ sticker: webp, isAnimated: animada, width: 512, height: 512 }, opcoesUpload),
    prepareWAMessageMedia({ audio: ogg, mimetype: 'audio/ogg; codecs=opus', seconds: 1 }, opcoesUpload),
  ]);
  const audioMessage = som.audioMessage;
  if (!visual.stickerMessage || !audioMessage?.mediaKey || !audioMessage.fileEncSha256) {
    throw new Error('Falha ao preparar as mídias.');
  }
  audioMessage.streamingSidecar = await criarSidecar(ogg, audioMessage.mediaKey, audioMessage.fileEncSha256);
  audioMessage.seconds = Math.max(1, Math.ceil(segundos));

  const msg = generateWAMessageFromContent(jid, visual, { userJid: sock.user.id, quoted, ephemeralExpiration });
  const content = msg.message;
  content.stickerMessage.isAnimated = Boolean(animada);
  content[MARCA_SOM] = montarEnvelope(content.stickerMessage, audioMessage);

  instalarEncoder();
  await sock.relayMessage(jid, content, { messageId: msg.key.id });
  return msg;
}
