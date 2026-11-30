// Tirar o fundo da foto (!fig sem fundo). Roda no seu PC, sem mandar a foto pra lugar nenhum.
// Modelo IS-Net (DIS, licença Apache 2.0), na versão ONNX do projeto rembg. São ~180 MB, baixados
// uma vez só para dados/modelos (o bot começa a baixar sozinho quando liga).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';

const MODELO = {
  arquivo: 'isnet-general-use.onnx',
  url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx',
  sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a',
  lado: 1024,
};

const TRANSPARENTE = { r: 0, g: 0, b: 0, alpha: 0 };

let sessao = null; // Promise da sessão do onnxruntime (carregada uma vez)
let baixando = null; // Promise do download em andamento

/** Baixa o modelo se ainda não tiver. Pode chamar várias vezes: só baixa uma. */
export function prepararRecorte(pastaModelos, log = console) {
  baixando ??= (async () => {
    const destino = path.join(pastaModelos, MODELO.arquivo);
    if (fs.existsSync(destino)) return destino;
    await fsp.mkdir(pastaModelos, { recursive: true });
    log.info?.('⬇️  Baixando o modelo de tirar fundo (~180 MB, só na primeira vez)...');
    const parte = `${destino}.parte`;
    const resp = await fetch(MODELO.url);
    if (!resp.ok || !resp.body) throw new Error(`download do modelo falhou (${resp.status})`);
    const hash = crypto.createHash('sha256');
    const conta = new Transform({
      transform(pedaco, _e, cb) {
        hash.update(pedaco);
        cb(null, pedaco);
      },
    });
    await pipeline(Readable.fromWeb(resp.body), conta, fs.createWriteStream(parte));
    if (hash.digest('hex') !== MODELO.sha256) {
      await fsp.rm(parte, { force: true });
      throw new Error('o modelo baixado veio corrompido');
    }
    await fsp.rename(parte, destino);
    log.info?.('✅ Modelo de tirar fundo pronto.');
    return destino;
  })().catch((err) => {
    baixando = null; // deixa tentar de novo no próximo pedido
    throw err;
  });
  return baixando;
}

async function carregar(pastaModelos, log) {
  sessao ??= (async () => {
    const arquivo = await prepararRecorte(pastaModelos, log);
    const ort = await import('onnxruntime-node');
    const s = await ort.InferenceSession.create(arquivo, { graphOptimizationLevel: 'all' });
    return { ort, s };
  })().catch((err) => {
    sessao = null;
    throw err;
  });
  return sessao;
}

/** Máscara do objeto principal (0–255, do tamanho da imagem). null se não achou nada pra recortar. */
async function mascara(rgb, w, h, pastaModelos, log) {
  const { ort, s } = await carregar(pastaModelos, log);
  const S = MODELO.lado;
  const pequeno = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
    .resize(S, S, { fit: 'fill', kernel: 'lanczos3' })
    .raw()
    .toBuffer();
  let max = 1;
  for (const v of pequeno) if (v > max) max = v;
  const entrada = new Float32Array(3 * S * S);
  for (let i = 0; i < S * S; i++) {
    for (let c = 0; c < 3; c++) entrada[c * S * S + i] = pequeno[i * 3 + c] / max - 0.5;
  }
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', entrada, [1, 3, S, S]) });
  const p = out[s.outputNames[0]].data;

  // Saída já vem de 0 a 1. Sem nada acima de 0,5 numa área mínima, o modelo "não achou" o objeto
  // (ex.: close de um rosto sem fundo): melhor avisar do que devolver uma imagem fantasma.
  const m = Buffer.alloc(S * S);
  let fortes = 0;
  for (let i = 0; i < S * S; i++) {
    const v = p[i];
    if (v > 0.5) fortes++;
    // Tira o "véu" fraco e deixa a borda firme, mas ainda suave.
    m[i] = Math.round(Math.min(1, Math.max(0, (v - 0.25) / 0.5)) * 255);
  }
  if (fortes < S * S * 0.02) return null;
  await soPedacosGrandes(m, S);
  return sharp(m, { raw: { width: S, height: S, channels: 1 } })
    .resize(w, h, { fit: 'fill', kernel: 'lanczos3' })
    .toColourspace('b-w')
    .raw()
    .toBuffer();
}

/**
 * Apaga pedacinhos soltos da máscara (resto de mesa, sujeira do fundo), que com o contorno
 * branco ficariam bem visíveis. Fica só o que for pelo menos 8% do maior pedaço.
 */
async function soPedacosGrandes(m, S) {
  const rotulo = new Int32Array(S * S).fill(-1);
  const areas = [];
  const pilha = new Int32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    if (m[i] < 128 || rotulo[i] !== -1) continue;
    const id = areas.length;
    let topo = 0;
    let area = 0;
    pilha[topo++] = i;
    rotulo[i] = id;
    while (topo) {
      const p = pilha[--topo];
      area++;
      const x = p % S;
      const viz = [x > 0 ? p - 1 : -1, x < S - 1 ? p + 1 : -1, p - S, p + S];
      for (const q of viz) {
        if (q >= 0 && q < S * S && m[q] >= 128 && rotulo[q] === -1) {
          rotulo[q] = id;
          pilha[topo++] = q;
        }
      }
    }
    areas.push(area);
  }
  if (areas.length <= 1) return;
  const minimo = Math.max(...areas) * 0.08;
  const manter = Buffer.alloc(S * S);
  for (let i = 0; i < S * S; i++) if (rotulo[i] >= 0 && areas[rotulo[i]] >= minimo) manter[i] = 255;
  // Alarga um pouco o que fica, pra não perder a borda suave dos pedaços mantidos.
  const borrado = await sharp(manter, { raw: { width: S, height: S, channels: 1 } }).blur(3).toColourspace('b-w').raw().toBuffer();
  for (let i = 0; i < S * S; i++) if (!borrado[i]) m[i] = 0;
}

/** Contorno branco em volta do recorte, igual figurinha recortada à mão. */
async function comContorno(png, espessura) {
  const pad = espessura + 2;
  const base = await sharp(png)
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: TRANSPARENTE })
    .png()
    .toBuffer();
  const { width: W, height: H } = await sharp(base).metadata();
  // Alfa "engordado": desfoca e reforça (duas etapas porque o sharp faz o `linear` antes do `blur`).
  const borrado = await sharp(base).extractChannel('alpha').blur(espessura * 0.55).png().toBuffer();
  const alfa = await sharp(borrado).linear(6, -40).png().toBuffer();
  const branco = await sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } })
    .joinChannel(alfa)
    .png()
    .toBuffer();
  return sharp(branco).composite([{ input: base }]).png().toBuffer();
}

/**
 * Tira o fundo de uma imagem. Devolve PNG só com o objeto (recortado rente) e contorno branco,
 * ou lança SEM_OBJETO se não deu pra separar o fundo.
 */
export async function tirarFundo(buf, { pastaModelos, contorno = true, log } = {}) {
  const img = sharp(buf, { animated: false }).rotate();
  // Limita o tamanho: a máscara sai de 1024 e a figurinha tem 512, mais que isso só gasta tempo.
  const { data: rgb, info } = await img
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const m = await mascara(rgb, w, h, pastaModelos, log);
  if (!m) throw new Error('SEM_OBJETO');

  // Junta a máscara como alfa (a partir do RGB cru: o removeAlpha do sharp roda no fim da fila
  // e jogaria fora o alfa novo).
  const recortado = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
    .joinChannel(m, { raw: { width: w, height: h, channels: 1 } })
    .png()
    .toBuffer();
  // Recorta rente ao objeto, pela própria máscara.
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (m[y * w + x] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) throw new Error('SEM_OBJETO');
  let png = await sharp(recortado).extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }).png().toBuffer();
  // Deixa o objeto grande antes do contorno, pra espessura ficar igual em qualquer foto.
  png = await sharp(png).resize(480, 480, { fit: 'inside' }).png().toBuffer();
  if (contorno) png = await comContorno(png, 10);
  return png;
}
