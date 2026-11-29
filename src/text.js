import sharp from 'sharp';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
// Anton (fonte livre, estilo Impact) vem num pacote npm, então funciona igual no Windows e no Linux.
export const FONT_FILE = path.join(
  path.dirname(require.resolve('@expo-google-fonts/anton/package.json')),
  '400Regular',
  'Anton_400Regular.ttf',
);

const escapeMarkup = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Desenha texto com contorno preto (estilo meme). O tamanho da fonte se ajusta
 * sozinho para caber na caixa width x height. Devolve PNG com fundo transparente.
 */
export async function renderText(text, { width, height, color = '#ffffff', outline = 6 }) {
  const markup = `<span foreground="${color}">${escapeMarkup(text)}</span>`;
  const fill = await sharp({
    text: {
      text: markup,
      font: 'Anton',
      fontfile: FONT_FILE,
      rgba: true,
      width,
      height,
      align: 'centre',
      wrap: 'word',
    },
  })
    .png()
    .toBuffer();

  const { width: w, height: h } = await sharp(fill).metadata();
  const pad = outline + 2;
  const W = w + pad * 2;
  const H = h + pad * 2;

  const padded = await sharp(fill)
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  // Contorno: canal alfa do texto "engordado" (desfoque + reforço), pintado de preto.
  // (duas etapas porque o sharp aplica `linear` antes de `blur` dentro do mesmo pipeline)
  const blurred = await sharp(padded).extractChannel('alpha').blur(Math.max(0.3, outline * 0.5)).png().toBuffer();
  const strokeAlpha = await sharp(blurred).linear(12, 0).png().toBuffer();
  const stroke = await sharp({ create: { width: W, height: H, channels: 3, background: '#000000' } })
    .joinChannel(strokeAlpha)
    .png()
    .toBuffer();

  return sharp(stroke).composite([{ input: padded }]).png().toBuffer();
}

/**
 * Camada 512x512 transparente com legenda em cima e/ou embaixo.
 * `texto` aceita "em cima | embaixo"; sem "|", vai só embaixo.
 */
export async function memeLayer(texto) {
  const [a, b] = texto.split('|').map((s) => s.trim());
  const top = b !== undefined ? a : '';
  const bottom = b !== undefined ? b : a;
  const layers = [];
  if (top) {
    const img = await renderText(top.toUpperCase(), { width: 480, height: 120, outline: 5 });
    const { width, height } = await sharp(img).metadata();
    layers.push({ input: img, top: 6, left: Math.max(0, Math.round((512 - width) / 2)), h: height });
  }
  if (bottom) {
    const img = await renderText(bottom.toUpperCase(), { width: 480, height: 120, outline: 5 });
    const { width, height } = await sharp(img).metadata();
    layers.push({ input: img, top: Math.max(0, 512 - height - 6), left: Math.max(0, Math.round((512 - width) / 2)) });
  }
  return sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(layers.map(({ input, top, left }) => ({ input, top, left })))
    .png()
    .toBuffer();
}
