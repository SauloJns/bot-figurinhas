import webpmux from 'node-webpmux';
import { randomUUID } from 'node:crypto';

/**
 * Grava nome do pacote e autor dentro do WebP (bloco EXIF que o WhatsApp lê).
 * Funciona com figurinha parada e animada; não recomprime a imagem.
 */
export async function setStickerInfo(webp, { pack, autor, emojis = ['😎'] }) {
  const json = Buffer.from(
    JSON.stringify({
      'sticker-pack-id': `bot-fig-${randomUUID()}`,
      'sticker-pack-name': pack,
      'sticker-pack-publisher': autor,
      emojis,
    }),
    'utf8',
  );
  // Cabeçalho TIFF little-endian com 1 tag (0x5741) apontando para o JSON.
  const header = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x16, 0x00, 0x00, 0x00,
  ]);
  const exif = Buffer.concat([header, json]);
  exif.writeUInt32LE(json.length, 14);

  const img = new webpmux.Image();
  await img.load(webp);
  img.exif = exif;
  return img.save(null);
}

/** Lê nome do pacote/autor de uma figurinha (ou null). */
export async function getStickerInfo(webp) {
  try {
    const img = new webpmux.Image();
    await img.load(webp);
    if (!img.exif) return null;
    const start = img.exif.indexOf('{');
    return start >= 0 ? JSON.parse(img.exif.subarray(start).toString('utf8')) : null;
  } catch {
    return null;
  }
}

/** true se o WebP tiver animação (bit de animação no cabeçalho VP8X). */
export function isAnimatedWebp(webp) {
  return (
    webp.length > 21 &&
    webp.subarray(0, 4).toString() === 'RIFF' &&
    webp.subarray(12, 16).toString() === 'VP8X' &&
    (webp[20] & 0x02) !== 0
  );
}
