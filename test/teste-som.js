// Confere os bytes da figurinha com som (sem WhatsApp). Rode: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { encryptedStream, proto } from '@whiskeysockets/baileys';
import protobuf from 'protobufjs/minimal.js';
import { montarEnvelope, instalarEncoder, criarSidecar, MARCA_SOM } from '../src/sound-sticker.js';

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

/** Lê os campos de 1º nível de uma mensagem protobuf: [{campo, tipo, valor}] */
function campos(bytes) {
  const r = protobuf.Reader.create(bytes);
  const out = [];
  while (r.pos < r.len) {
    const tag = r.uint32();
    const campo = tag >>> 3;
    const tipo = tag & 7;
    if (tipo === 2) out.push({ campo, tipo, valor: r.bytes() });
    else {
      const ini = r.pos;
      r.skipType(tipo);
      out.push({ campo, tipo, valor: bytes.subarray(ini, r.pos) });
    }
  }
  return out;
}
const pega = (lista, n) => lista.filter((c) => c.campo === n);

const sticker = {
  url: 'https://mmg.whatsapp.net/x', mimetype: 'image/webp', fileSha256: randomBytes(32), fileEncSha256: randomBytes(32),
  mediaKey: randomBytes(32), directPath: '/v/x', fileLength: 12345, isAnimated: true, width: 512, height: 512,
};
const audio = {
  url: 'https://mmg.whatsapp.net/y', mimetype: 'audio/ogg; codecs=opus', fileSha256: randomBytes(32),
  fileEncSha256: randomBytes(32), mediaKey: randomBytes(32), directPath: '/v/y', fileLength: 4321, seconds: 7,
  streamingSidecar: randomBytes(10),
};

await caso('envelope: 1 > 26 (figurinha) > 26 (áudio)', async () => {
  const env = montarEnvelope(sticker, audio);
  const n1 = campos(env);
  assert.equal(n1.length, 1);
  assert.equal(n1[0].campo, 1);
  const n2 = campos(n1[0].valor);
  assert.equal(n2.length, 1);
  assert.equal(n2[0].campo, 26);
  const st = proto.Message.StickerMessage.decode(n2[0].valor);
  assert.equal(st.isAnimated, true);
  assert.equal(st.width, 512);
  const aud = pega(campos(n2[0].valor), 26);
  assert.equal(aud.length, 1, 'StickerMessage deveria ter exatamente um campo 26 (áudio)');
  const a = proto.Message.AudioMessage.decode(aud[0].valor);
  assert.equal(a.seconds, 7);
  assert.equal(a.mimetype, 'audio/ogg; codecs=opus');
  assert.deepEqual(Buffer.from(a.streamingSidecar), audio.streamingSidecar);
});

await caso('encoder: mensagem marcada sai com campo 134 e sem 26', async () => {
  instalarEncoder();
  const content = { stickerMessage: sticker, messageContextInfo: { messageSecret: randomBytes(32) } };
  content[MARCA_SOM] = montarEnvelope(sticker, audio);
  const bytes = proto.Message.encode(content).finish();
  const top = campos(bytes);
  assert.equal(pega(top, 26).length, 0, 'não pode ter stickerMessage solto');
  assert.equal(pega(top, 134).length, 1);
  assert.equal(pega(top, 35).length, 1, 'messageContextInfo continua');
  assert.deepEqual(Buffer.from(pega(top, 134)[0].valor), content[MARCA_SOM]);
});

await caso('encoder: cópia para os seus aparelhos (deviceSentMessage) também sai com 134', async () => {
  const content = { stickerMessage: sticker };
  content[MARCA_SOM] = montarEnvelope(sticker, audio);
  const copia = { ...content }; // a Baileys espalha o objeto em alguns caminhos
  const bytes = proto.Message.encode({ deviceSentMessage: { destinationJid: 'x@s.whatsapp.net', message: copia } }).finish();
  const dsm = pega(campos(bytes), 31)[0];
  const interno = pega(campos(dsm.valor), 2)[0];
  const top = campos(interno.valor);
  assert.equal(pega(top, 134).length, 1);
  assert.equal(pega(top, 26).length, 0);
});

await caso('encoder: mensagens normais não mudam', async () => {
  const normal = { stickerMessage: sticker };
  const bytes = proto.Message.encode(normal).finish();
  assert.equal(pega(campos(bytes), 26).length, 1);
  assert.equal(pega(campos(bytes), 134).length, 0);
  assert.equal(proto.Message.decode(bytes).stickerMessage.width, 512);
});

await caso('streamingSidecar confere com a criptografia da Baileys', async () => {
  const som = randomBytes(150 * 1024); // 3 blocos de 64 KiB
  const enc = await encryptedStream(som, 'audio');
  const sidecar = await criarSidecar(som, enc.mediaKey, enc.fileEncSha256);
  assert.equal(sidecar.length, 30);
  await fs.rm(enc.encFilePath, { force: true });
  await assert.rejects(criarSidecar(som, enc.mediaKey, randomBytes(32)), /não confere/);
});

console.log(falhas ? `\n${falhas} teste(s) falharam.` : '\nTudo certo.');
process.exitCode = falhas ? 1 : 0;
