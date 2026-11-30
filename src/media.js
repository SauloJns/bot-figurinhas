import sharp from 'sharp';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';
import { memeLayer, renderText } from './text.js';
import { isAnimatedWebp } from './exif.js';
import {
  efeitosNaImagem, quadrosAnimados, animaFoto, filtrosVideo, filtroTempoVideo, filtrosAudio, fatorTempo,
} from './efeitos.js';

const SEM_EFEITOS = new Set();

// Limites do WhatsApp para figurinha.
export const LIMITE_ESTATICA = 100 * 1024;
export const LIMITE_ANIMADA = 500 * 1024;

export const MODOS = ['auto', 'inteiro', 'cortar', 'redondo', 'esticar'];
const TRANSPARENTE = { r: 0, g: 0, b: 0, alpha: 0 };

// Acima desta proporção (print comprido, panorama) cortar perde coisa demais: no modo auto vai inteira.
const PROPORCAO_MAX_CORTE = 2;
const comprida = (w, h) => w > 0 && h > 0 && Math.max(w, h) / Math.min(w, h) > PROPORCAO_MAX_CORTE;

/** Cria uma pasta temporária, roda `fn(pasta)` e apaga a pasta no final. */
export async function withTemp(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'botfig-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const circuloSvg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><circle cx="256" cy="256" r="256" fill="#fff"/></svg>',
);
const mascaraSvg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#000"/><circle cx="256" cy="256" r="256" fill="#fff"/></svg>',
);

async function telaVazia() {
  return sharp({ create: { width: 512, height: 512, channels: 4, background: TRANSPARENTE } });
}

// ---------------------------------------------------------------- figurinha parada

/** Comprime um PNG 512x512 em WebP abaixo de 100 KB. */
async function webpParada(png) {
  for (const quality of [88, 75, 60, 45, 30]) {
    const out = await sharp(png).webp({ quality, alphaQuality: 85, effort: 5 }).toBuffer();
    if (out.length <= LIMITE_ESTATICA) return out;
  }
  // Último recurso: diminui o conteúdo dentro da tela de 512.
  const menor = await sharp(png).resize(384, 384).toBuffer();
  return sharp(await (await telaVazia()).composite([{ input: menor, top: 64, left: 64 }]).png().toBuffer())
    .webp({ quality: 30, alphaQuality: 60 })
    .toBuffer();
}

/** Corta bordas lisas (barras pretas, margens brancas) sem mexer no resto. */
async function tirarBordas(buf) {
  try {
    const { data, info } = await sharp(buf).trim({ threshold: 18 }).png().toBuffer({ resolveWithObject: true });
    const orig = await sharp(buf).metadata();
    // Só aceita se sobrou um pedaço razoável (evita "cortar" imagem que é quase toda de uma cor).
    if (info.width * info.height >= 0.35 * orig.width * orig.height && info.width >= 32 && info.height >= 32) return data;
  } catch {}
  return buf;
}

/** true se a imagem tem partes transparentes de verdade (PNG recortado, figurinha...). */
async function temTransparencia(buf) {
  const meta = await sharp(buf).metadata();
  if (!meta.hasAlpha) return false;
  const { channels } = await sharp(buf).stats();
  return channels[3].min < 250;
}

/** Imagem inteira no meio, com a sobra do quadrado transparente. */
function inteira(buf) {
  return sharp(buf).resize(512, 512, { fit: 'contain', background: TRANSPARENTE }).ensureAlpha().png().toBuffer();
}

/**
 * Corta para quadrado. Em pé, corta mais de baixo do que de cima (rosto e legenda costumam
 * ficar em cima); deitada, centraliza no que mais chama atenção.
 */
async function cortarQuadrado(buf) {
  const { width: w, height: h } = await sharp(buf).metadata();
  if (h > w) {
    return sharp(buf)
      .extract({ left: 0, top: Math.round((h - w) / 4), width: w, height: w })
      .resize(512, 512, { kernel: 'lanczos3' })
      .ensureAlpha()
      .png()
      .toBuffer();
  }
  return sharp(buf).resize(512, 512, { fit: 'cover', position: sharp.strategy.attention }).ensureAlpha().png().toBuffer();
}

/**
 * Modo padrão: figurinha quadrada e cheia, cortando o mínimo. Fica inteira (sobra transparente)
 * se a imagem já tem fundo transparente ou se é comprida demais para cortar.
 */
async function quadradoCheio(buf) {
  const { width, height } = await sharp(buf).metadata();
  if (comprida(width, height) || (await temTransparencia(buf))) return inteira(buf);
  return cortarQuadrado(buf);
}

/** Quadros PNG 512 -> figurinha animada (WebP) abaixo do limite. */
async function webpAnimada(quadros, atraso) {
  for (const quality of [80, 65, 50, 35, 20]) {
    const out = await sharp(quadros, { join: { animated: true } })
      .webp({ quality, loop: 0, delay: quadros.map(() => atraso), effort: 4 })
      .toBuffer();
    if (out.length <= LIMITE_ANIMADA) return out;
  }
  throw new Error('GRANDE_DEMAIS');
}

/**
 * Foto (ou figurinha parada) -> figurinha 512x512.
 * Com tremer/zoom sai animada; os outros efeitos (pb, fritar...) deixam parada.
 */
export async function imagemParaFigurinha(buf, { modo = 'auto', texto = '', efeitos = SEM_EFEITOS } = {}) {
  let img = await sharp(buf, { animated: false }).rotate().png().toBuffer();
  if (modo === 'auto' || modo === 'inteiro') img = await tirarBordas(img);

  let png;
  if (modo === 'auto') png = await quadradoCheio(img);
  else if (modo === 'cortar' || modo === 'redondo') png = await cortarQuadrado(img);
  else if (modo === 'esticar') png = await sharp(img).resize(512, 512, { fit: 'fill' }).ensureAlpha().png().toBuffer();
  else png = await inteira(img);

  png = await efeitosNaImagem(png, efeitos);
  if (modo === 'redondo') png = await sharp(png).composite([{ input: circuloSvg, blend: 'dest-in' }]).png().toBuffer();
  const legenda = texto ? await memeLayer(texto) : null;
  const comLegenda = (q) => (legenda ? sharp(q).composite([{ input: legenda }]).png().toBuffer() : q);

  if (animaFoto(efeitos)) {
    // A legenda fica parada por cima; só a imagem mexe.
    const { quadros, atraso } = await quadrosAnimados(png, efeitos);
    return webpAnimada(await Promise.all(quadros.map(comLegenda)), atraso);
  }
  return webpParada(await comLegenda(png));
}

// ---------------------------------------------------------------- figurinha animada

/**
 * Filtro do vídeo até virar [v0] em 512x512 RGBA. `corte` tira barras pretas antes.
 * Cortar/auto: quadrado cheio; em pé, corta mais de baixo do que de cima (igual à foto).
 */
function filtroVisual(modo, fps, corte, tempo = '') {
  const ini = `[0:v]${corte ? `crop=${corte},` : ''}${tempo ? `${tempo},` : ''}fps=${fps}`;
  switch (modo) {
    case 'esticar':
      return `${ini},scale=512:512:flags=lanczos,format=rgba[v0]`;
    case 'inteiro':
      return `${ini},scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0[v0]`;
    default: // auto, cortar, redondo
      return `${ini},scale=512:512:force_original_aspect_ratio=increase:flags=lanczos,crop=512:512:(iw-ow)/2:(ih-oh)/4,format=rgba[v0]`;
  }
}

/** Acha barras pretas fixas no vídeo (letterbox). Devolve "w:h:x:y" ou null. */
async function detectarBarras(entrada, inicio, info) {
  if (!info.width || !info.height) return null;
  try {
    const log = await ffmpeg(['-ss', inicio.toFixed(3), '-t', '4', '-i', entrada, '-vf', 'fps=4,cropdetect=24:2:0', '-an', '-f', 'null', '-']);
    const todos = [...log.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
    if (!todos.length) return null;
    const [, w, h, x, y] = todos.at(-1).map(Number);
    const area = (w * h) / (info.width * info.height);
    // Só corta se tirar algo visível e sobrar a maior parte do vídeo.
    if (area > 0.96 || area < 0.45 || w < 64 || h < 64) return null;
    return `${w}:${h}:${x}:${y}`;
  } catch {
    return null;
  }
}

// Do melhor para o mais leve. Cada degrau deixa o arquivo ~25–35% menor.
const TENTATIVAS = [
  { fps: 15, q: 70, lado: 512 },
  { fps: 15, q: 50, lado: 512 },
  { fps: 12, q: 45, lado: 512 },
  { fps: 12, q: 35, lado: 480 },
  { fps: 10, q: 30, lado: 448 },
  { fps: 10, q: 22, lado: 416 },
  { fps: 8, q: 20, lado: 384 },
  { fps: 8, q: 12, lado: 352 },
  { fps: 6, q: 10, lado: 320 },
  { fps: 6, q: 8, lado: 288 },
  { fps: 5, q: 6, lado: 256 },
];

/** Degrau inicial conforme a duração (vídeo longo já começa mais leve, pra não perder tempo). */
function degrauInicial(segundos) {
  if (segundos <= 10.5) return 0;
  if (segundos <= 20) return 2;
  if (segundos <= 30) return 3;
  if (segundos <= 45) return 5;
  return 6;
}

/** Limite de tamanho da figurinha animada: 500 KB até 10 s; acima disso, `kbLonga`. */
export function limiteAnimada(segundos, kbLonga = 1000) {
  return segundos <= 10.5 ? LIMITE_ANIMADA : Math.max(LIMITE_ANIMADA, kbLonga * 1024);
}

/**
 * Vídeo/GIF -> figurinha animada 512x512.
 * Vai baixando qualidade/fps/tamanho até caber; se nem assim couber, encurta.
 * Devolve { webp, inicio, duracao } com o trecho realmente usado.
 */
export async function videoParaFigurinha(entrada, dir, {
  modo = 'auto', texto = '', inicio = 0, duracao, maxSeg = 60, padraoSeg = 10, kbLonga = 1000, limite, efeitos = SEM_EFEITOS,
} = {}) {
  const info = await probe(entrada);
  if (!info.hasVideo) throw new Error('SEM_VIDEO');
  // acelerado/lento: `dur` é o pedaço do vídeo original; a figurinha dura dur * fator.
  const fator = fatorTempo(efeitos);
  const maxEntrada = maxSeg / fator;
  const total = info.duration || padraoSeg;
  let ini = Math.min(Math.max(0, inicio), Math.max(0, total - 0.3));
  let dur = Math.min(duracao ?? padraoSeg, maxEntrada, total - ini);
  if (!(dur > 0.1)) {
    ini = 0;
    dur = Math.min(duracao ?? padraoSeg, maxEntrada, total);
  }
  limite ??= limiteAnimada(dur * fator, kbLonga);
  const corte = modo === 'auto' || modo === 'inteiro' ? await detectarBarras(entrada, ini, info) : null;
  if (modo === 'auto') {
    const [w, h] = corte ? corte.split(':').map(Number) : [info.width, info.height];
    modo = comprida(w, h) ? 'inteiro' : 'cortar';
  }

  const mascara = path.join(dir, 'mascara.png');
  const legenda = path.join(dir, 'legenda.png');
  if (modo === 'redondo') await sharp(mascaraSvg).greyscale().png().toFile(mascara);
  if (texto) await fs.writeFile(legenda, await memeLayer(texto));

  const saida = path.join(dir, 'fig.webp');
  const gerar = async ({ fps, q, lado }, segundos) => {
    const saidaSeg = segundos * fator;
    const args = ['-ss', ini.toFixed(3), '-t', segundos.toFixed(3), '-i', entrada];
    let n = 1;
    const extra = {};
    if (modo === 'redondo') {
      args.push('-loop', '1', '-framerate', String(fps), '-t', saidaSeg.toFixed(3), '-i', mascara);
      extra.mascara = n++;
    }
    if (texto) {
      args.push('-loop', '1', '-framerate', String(fps), '-t', saidaSeg.toFixed(3), '-i', legenda);
      extra.legenda = n++;
    }
    const partes = [filtroVisual(modo, fps, corte, filtroTempoVideo(efeitos))];
    let atual = 'v0';
    const fx = filtrosVideo(efeitos, saidaSeg);
    if (fx.length) {
      partes.push(`[v0]${fx.join(',')},format=rgba[vfx]`);
      atual = 'vfx';
    }
    if (extra.mascara !== undefined) {
      partes.push(`[${extra.mascara}:v]format=gray[m]`, `[${atual}][m]alphamerge[v1]`);
      atual = 'v1';
    }
    if (extra.legenda !== undefined) {
      partes.push(`[${extra.legenda}:v]format=rgba[t]`, `[${atual}][t]overlay=0:0:format=auto,format=rgba[v2]`);
      atual = 'v2';
    }
    if (lado < 512) {
      // Pra caber no limite: no modo inteiro encolhe com borda; nos outros, baixa a resolução
      // e volta pra 512 (fica um pouco menos nítido, mas o quadrado continua cheio).
      partes.push(modo === 'inteiro'
        ? `[${atual}]scale=${lado}:${lado},pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0[v3]`
        : `[${atual}]scale=${lado}:${lado},scale=512:512:flags=bicubic[v3]`);
      atual = 'v3';
    }
    args.push(
      '-filter_complex', partes.join(';'),
      '-map', `[${atual}]`, '-an',
      '-c:v', 'libwebp_anim', '-lossless', '0', '-quality', String(q),
      '-compression_level', '4', '-loop', '0',
      '-f', 'webp', saida,
    );
    await ffmpeg(args, { timeoutMs: 600_000 });
    return fs.readFile(saida);
  };

  let ultima;
  for (let i = degrauInicial(dur * fator); i < TENTATIVAS.length; i++) {
    const webp = await gerar(TENTATIVAS[i], dur);
    if (webp.length <= limite) return { webp, inicio: ini, duracao: dur };
    ultima = { webp, tentativa: TENTATIVAS[i] };
    // Muito acima do limite: pula degraus em vez de testar um por um.
    const pulo = webp.length > limite * 3 ? 2 : webp.length > limite * 1.6 ? 1 : 0;
    i += Math.max(0, Math.min(pulo, TENTATIVAS.length - 2 - i)); // nunca pula o último degrau
  }
  // Nem a menor qualidade coube: encurta proporcionalmente.
  for (let k = 0; k < 3; k++) {
    dur = Math.max(1, dur * (limite / ultima.webp.length) * 0.9);
    const webp = await gerar(TENTATIVAS.at(-1), dur);
    if (webp.length <= limite) return { webp, inicio: ini, duracao: dur };
    ultima = { webp };
  }
  throw new Error('GRANDE_DEMAIS');
}

// ---------------------------------------------------------------- som

/**
 * Tira o som (até `duracao` s a partir de `inicio`) em Ogg/Opus mono 48 kHz,
 * com fade curto nas pontas para não estalar quando a figurinha repete.
 */
export async function extrairSom(entrada, dir, { inicio = 0, duracao = 10, efeitos = SEM_EFEITOS } = {}) {
  const saida = path.join(dir, 'som.ogg');
  // Se o arquivo for mais curto que o pedido, o fade de saída tem que cair no fim real.
  const total = (await probe(entrada)).duration;
  if (total > 0) {
    if (inicio >= total) inicio = 0;
    duracao = Math.max(0.1, Math.min(duracao, total - inicio));
  }
  // acelerado/lento/reverso: o som acompanha o vídeo. `duracao` é do original; o som sai com dur * fator.
  const durSaida = duracao * fatorTempo(efeitos);
  const fade = Math.max(0, durSaida - 0.12).toFixed(3);
  const log = await ffmpeg([
    '-ss', inicio.toFixed(3), '-t', duracao.toFixed(3), '-i', entrada,
    '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '48000',
    '-af', [...filtrosAudio(efeitos), 'volumedetect', 'afade=t=in:st=0:d=0.02', `afade=t=out:st=${fade}:d=0.12`].join(','),
    '-c:a', 'libopus', '-b:a', durSaida > 20 ? '48k' : '64k', '-f', 'ogg', saida,
  ], { timeoutMs: 300_000 });
  const max = log.match(/max_volume:\s*(-?[\d.]+|-inf) dB/);
  const mudo = !max || max[1] === '-inf' || Number(max[1]) < -55;
  const ogg = await fs.readFile(saida);
  const real = (await probe(saida)).duration || durSaida;
  return { ogg, mudo, duracao: Math.min(real, durSaida) };
}

// ---------------------------------------------------------------- figurinha animada recebida

/** Figurinha animada -> mesma figurinha com legenda (quadro a quadro). */
export async function animadaComLegenda(webp, texto) {
  const camada = await memeLayer(texto);
  const meta = await sharp(webp, { animated: true }).metadata();
  // O sharp trata a animação como uma tira vertical de quadros: o resize vale para cada
  // quadro e o `tile` repete a legenda em todos eles.
  for (const quality of [70, 50, 35, 20]) {
    const out = await sharp(webp, { animated: true })
      .resize(512, 512, { fit: 'contain', background: TRANSPARENTE })
      .composite([{ input: camada, tile: true, gravity: 'northwest' }])
      .webp({ quality, loop: 0, delay: meta.delay, effort: 4 })
      .toBuffer();
    if (out.length <= LIMITE_ANIMADA) return out;
  }
  throw new Error('GRANDE_DEMAIS');
}

// ---------------------------------------------------------------- figurinha -> foto/vídeo

/**
 * Quadros de uma figurinha animada, prontos pro ffmpeg (rawvideo). Com `fundo`, achata nessa cor;
 * sem, mantém a transparência (RGBA).
 */
async function quadrosDaAnimada(webp, { fundo } = {}) {
  const meta = await sharp(webp, { animated: true }).metadata();
  const n = meta.pages ?? 1;
  let img = sharp(webp, { animated: true });
  img = fundo ? img.flatten({ background: fundo }) : img.ensureAlpha();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = meta.pageHeight ?? info.height / n;
  const tam = w * h * info.channels;
  const quadro = (i) => data.subarray(i * tam, (i + 1) * tam);
  const atrasos = Array.from({ length: n }, (_, i) => (meta.delay?.[i] > 0 ? meta.delay[i] : 100));

  const entrada = ['-f', 'rawvideo', '-pix_fmt', info.channels === 4 ? 'rgba' : 'rgb24', '-s', `${w}x${h}`];
  if (atrasos.every((d) => d === atrasos[0])) {
    return { args: [...entrada, '-framerate', `1000/${atrasos[0]}`, '-i', 'pipe:0'], quadros: [data] };
  }
  // Cada quadro com um tempo diferente: passa para uma taxa fixa repetindo quadros.
  const fps = Math.min(30, Math.max(1, Math.round(1000 / Math.min(...atrasos))));
  const total = atrasos.reduce((x, y) => x + y, 0);
  const quadros = [];
  let i = 0;
  let fim = atrasos[0];
  for (let k = 0, saida = Math.max(1, Math.round((total * fps) / 1000)); k < saida; k++) {
    while ((k * 1000) / fps >= fim && i < n - 1) fim += atrasos[++i];
    quadros.push(quadro(i));
  }
  return { args: [...entrada, '-framerate', String(fps), '-i', 'pipe:0'], quadros };
}

/** true se é animada de verdade (alguns apps marcam como animada uma figurinha de 1 quadro só). */
export async function animadaDeVerdade(webp) {
  if (!isAnimatedWebp(webp)) return false;
  return ((await sharp(webp, { animated: true }).metadata()).pages ?? 1) > 1;
}

/** Figurinha -> foto (JPEG) ou vídeo MP4 (se for animada). */
export async function figurinhaParaMidia(webp, dir) {
  if (!(await animadaDeVerdade(webp))) {
    const foto = await sharp(webp).flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer();
    return { tipo: 'imagem', buffer: foto };
  }
  // Decodifica os quadros e manda direto pro ffmpeg. (Antes passava por um GIF, que levava
  // ~25 s numa figurinha de 10 s e ainda cortava as cores para 256.)
  const { args, quadros } = await quadrosDaAnimada(webp, { fundo: '#ffffff' });
  const mp4 = path.join(dir, 'a.mp4');
  await ffmpeg([
    ...args,
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
  ], { entrada: quadros });
  return { tipo: 'video', buffer: await fs.readFile(mp4) };
}

/**
 * Figurinha animada -> vídeo com transparência (QuickTime RLE), pra passar pelos efeitos
 * do vídeo (tremer, reverso, acelerado...). Devolve o caminho do arquivo.
 */
export async function animadaParaVideo(webp, dir) {
  const { args, quadros } = await quadrosDaAnimada(webp);
  const mov = path.join(dir, `animada${Date.now()}.mov`);
  await ffmpeg([...args, '-c:v', 'qtrle', '-pix_fmt', 'argb', mov], { entrada: quadros });
  return mov;
}

// ---------------------------------------------------------------- áudio -> figurinha

/** Cartão de "áudio do zap" em degradê, com botão de play. As ondas entram por cima, no ffmpeg. */
const CARTAO_AUDIO = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#ff8ac2"/><stop offset="1" stop-color="#8a6dff"/></linearGradient></defs>' +
    '<rect x="20" y="156" width="472" height="200" rx="100" fill="url(#g)"/>' +
    '<circle cx="118" cy="256" r="62" fill="#ffffff"/>' +
    '<path d="M 100 222 L 100 290 L 156 256 Z" fill="#9b76ff"/>' +
  '</svg>',
);

/**
 * Som (arquivo) -> vídeo com transparência do cartão com as ondinhas mexendo no ritmo do som.
 * Devolve o caminho do .mov (pra passar pelo videoParaFigurinha).
 */
export async function ondasDoAudio(arqSom, dir, segundos) {
  const cartao = path.join(dir, 'cartao-audio.png');
  await sharp(CARTAO_AUDIO).png().toFile(cartao);
  const mov = path.join(dir, `ondas${Date.now()}.mov`);
  const s = Math.max(0.3, segundos).toFixed(3);
  await ffmpeg([
    '-loop', '1', '-framerate', '15', '-t', s, '-i', cartao, '-i', arqSom,
    '-filter_complex',
    '[1:a]aformat=channel_layouts=mono,showwaves=s=290x120:mode=cline:rate=15:colors=white:scale=sqrt:draw=full,format=rgba[ondas];' +
      '[0:v]format=rgba[c];[c][ondas]overlay=192:196:shortest=1,format=rgba[v]',
    '-map', '[v]', '-t', s, '-c:v', 'qtrle', '-pix_fmt', 'argb', mov,
  ], { timeoutMs: 300_000 });
  return mov;
}

/** Áudio cru (PCM 16 bits mono, da voz) -> OGG no volume certo, pro figaudio. */
export async function somDePcm(pcm, taxa, dir) {
  const wav = path.join(dir, `voz${Date.now()}.raw`);
  await fs.writeFile(wav, pcm);
  const saida = path.join(dir, `voz${Date.now()}.ogg`);
  await ffmpeg([
    '-f', 's16le', '-ar', String(taxa), '-ac', '1', '-i', wav,
    '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:st=0:d=0.02', '-ar', '48000', '-ac', '1',
    '-c:a', 'libopus', '-b:a', '48k', '-f', 'ogg', saida,
  ]);
  const ogg = await fs.readFile(saida);
  return { ogg, mudo: false, duracao: (await probe(saida)).duration || pcm.length / 2 / taxa };
}

// ---------------------------------------------------------------- !colagem e !gif

/** Como dividir o quadrado conforme a quantidade de fotos: [colunas, linhas] (3 é especial). */
const GRADES = { 2: [2, 1], 4: [2, 2], 5: [3, 2], 6: [3, 2], 7: [3, 3], 8: [3, 3], 9: [3, 3] };

/** Várias fotos -> uma figurinha em grade (2 a 9 fotos), com cantinhos arredondados. */
export async function colagemPng(fotos) {
  const lista = fotos.slice(0, 9);
  const L = 512;
  const gap = 8;
  let celulas;
  if (lista.length === 3) {
    // uma grande na esquerda e duas empilhadas na direita
    const meia = (L - gap) / 2;
    celulas = [[0, 0, meia, L], [meia + gap, 0, meia, meia], [meia + gap, meia + gap, meia, meia]];
  } else {
    const [cols, lins] = GRADES[lista.length] ?? [1, 1];
    const cw = (L - gap * (cols - 1)) / cols;
    const ch = (L - gap * (lins - 1)) / lins;
    celulas = lista.map((_, i) => [(i % cols) * (cw + gap), Math.floor(i / cols) * (ch + gap), cw, ch]);
  }
  const camadas = await Promise.all(lista.map(async (foto, i) => {
    const [x, y, w, h] = celulas[i].map(Math.round);
    const canto = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="22" fill="#fff"/></svg>`);
    const input = await sharp(foto, { animated: false }).rotate().resize(w, h, { fit: 'cover', position: sharp.strategy.attention })
      .ensureAlpha().composite([{ input: canto, blend: 'dest-in' }]).png().toBuffer();
    return { input, left: x, top: y };
  }));
  return sharp({ create: { width: L, height: L, channels: 4, background: TRANSPARENTE } }).composite(camadas).png().toBuffer();
}

/** Vídeo -> GIF do WhatsApp (MP4 sem som, que fica em loop). */
export async function videoParaGif(entrada, dir, { inicio = 0, duracao = 30 } = {}) {
  const mp4 = path.join(dir, `gif${Date.now()}.mp4`);
  await ffmpeg([
    '-ss', inicio.toFixed(3), '-t', duracao.toFixed(3), '-i', entrada, '-an',
    '-vf', "fps='min(30,source_fps)',scale='min(480,iw)':-2:flags=lanczos",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
  ], { timeoutMs: 300_000 });
  return fs.readFile(mp4);
}

// ---------------------------------------------------------------- texto

function hslHex(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return `#${[f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

async function textoCentralizado(texto, cor) {
  const img = await renderText(texto, { width: 470, height: 470, color: cor, outline: 8 });
  const { width, height } = await sharp(img).metadata();
  return (await telaVazia())
    .composite([{ input: img, top: Math.round((512 - height) / 2), left: Math.round((512 - width) / 2) }])
    .png()
    .toBuffer();
}

/** !ttp: figurinha só de texto. */
export async function ttp(texto) {
  return webpParada(await textoCentralizado(texto, '#ffffff'));
}

/** !attp: texto piscando nas cores do arco-íris. */
export async function attp(texto) {
  const cores = Array.from({ length: 12 }, (_, i) => hslHex(i * 30, 100, 55));
  const quadros = await Promise.all(cores.map((c) => textoCentralizado(texto, c)));
  for (const quality of [80, 60, 40, 25]) {
    const out = await sharp(quadros, { join: { animated: true } })
      .webp({ quality, loop: 0, delay: quadros.map(() => 90), effort: 4 })
      .toBuffer();
    if (out.length <= LIMITE_ANIMADA) return out;
  }
  throw new Error('GRANDE_DEMAIS');
}
