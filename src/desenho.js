// !fig desenho: transforma a foto em desenho (AnimeGANv3, estilo Hayao). Mantém a transparência.
import sharp from 'sharp';
import { sessaoDe } from './modelos.js';

const LADO_MAX = 640; // a figurinha tem 512; mais que isso só deixa lento

export async function estiloDesenho(buf, { pasta, log } = {}) {
  const { ort, s } = await sessaoDe('desenho', pasta, log);
  const base = sharp(buf, { animated: false }).rotate().ensureAlpha();
  const { data, info } = await base.resize(LADO_MAX, LADO_MAX, { fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  // O modelo quer lados múltiplos de 8.
  const W = Math.max(8, Math.round(info.width / 8) * 8);
  const H = Math.max(8, Math.round(info.height / 8) * 8);
  const alfa = await sharp(data, { raw: info }).extractChannel(3).resize(W, H, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer();
  const rgb = await sharp(data, { raw: info }).resize(W, H, { fit: 'fill' }).flatten({ background: '#ffffff' }).raw().toBuffer();
  const f = new Float32Array(W * H * 3);
  for (let i = 0; i < f.length; i++) f[i] = rgb[i] / 127.5 - 1;
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', f, [1, H, W, 3]) });
  const o = out[s.outputNames[0]].data;
  const px = Buffer.alloc(W * H * 3);
  for (let i = 0; i < px.length; i++) px[i] = Math.max(0, Math.min(255, Math.round((o[i] + 1) * 127.5)));
  return sharp(px, { raw: { width: W, height: H, channels: 3 } })
    .joinChannel(alfa, { raw: { width: W, height: H, channels: 1 } })
    .png()
    .toBuffer();
}
