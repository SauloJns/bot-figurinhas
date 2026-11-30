// !fig rosto: acha o rosto na foto e recorta um quadrado em volta dele (com folga pro cabelo e o queixo).
import sharp from 'sharp';
import { sessaoDe } from './modelos.js';

/** Maior rosto da imagem: { x, y, w, h } em pixels, ou null. */
export async function acharRosto(buf, { pasta, log } = {}) {
  const { ort, s } = await sessaoDe('rosto', pasta, log);
  const img = sharp(buf, { animated: false }).rotate();
  const { data, info } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const pequeno = await sharp(data, { raw: info }).resize(320, 240, { fit: 'fill' }).raw().toBuffer();
  const f = new Float32Array(3 * 240 * 320);
  for (let i = 0; i < 240 * 320; i++) for (let c = 0; c < 3; c++) f[c * 240 * 320 + i] = (pequeno[i * 3 + c] - 127) / 128;
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, 240, 320]) });
  const notas = out.scores.data;
  const caixas = out.boxes.data;
  let melhor = null;
  for (let i = 0; i < notas.length / 2; i++) {
    if (notas[i * 2 + 1] < 0.7) continue;
    const [x1, y1, x2, y2] = [0, 1, 2, 3].map((k) => caixas[i * 4 + k]);
    const area = (x2 - x1) * (y2 - y1);
    // o maior rosto (com nota boa) é o principal
    if (!melhor || area > melhor.area) melhor = { area, x1, y1, x2, y2 };
  }
  if (!melhor) return null;
  const x = Math.max(0, melhor.x1 * W);
  const y = Math.max(0, melhor.y1 * H);
  return { x, y, w: Math.min(W, melhor.x2 * W) - x, h: Math.min(H, melhor.y2 * H) - y, W, H };
}

/** Recorta um quadrado centrado no rosto. Lança SEM_ROSTO se não achar. */
export async function recortarRosto(buf, opcoes) {
  const r = await acharRosto(buf, opcoes);
  if (!r) throw new Error('SEM_ROSTO');
  const lado = Math.round(Math.min(Math.max(r.w, r.h) * 1.7, r.W, r.H));
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h * 0.45; // um tiquinho pra cima: entra o cabelo
  const left = Math.round(Math.min(Math.max(0, cx - lado / 2), r.W - lado));
  const top = Math.round(Math.min(Math.max(0, cy - lado / 2), r.H - lado));
  return sharp(buf, { animated: false }).rotate().extract({ left, top, width: lado, height: lado }).png().toBuffer();
}
