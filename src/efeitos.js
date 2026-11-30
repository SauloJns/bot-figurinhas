// Efeitos do !fig: pb, fritar, espelhar, negativo, tremer, zoom (foto e vídeo)
// e reverso, acelerado, lento (vídeo, figurinha animada e som do !figaudio).
import sharp from 'sharp';

/** Palavras aceitas no comando -> nome do efeito. */
export const PALAVRAS_EFEITO = {
  pb: 'pb', 'p&b': 'pb', pretoebranco: 'pb', cinza: 'pb',
  fritar: 'fritar', frito: 'fritar', frita: 'fritar', fritada: 'fritar', deepfry: 'fritar',
  espelhar: 'espelhar', espelho: 'espelhar', espelhado: 'espelhar', espelhada: 'espelhar',
  negativo: 'negativo', inverter: 'negativo', invertido: 'negativo', invertida: 'negativo',
  tremer: 'tremer', treme: 'tremer', tremendo: 'tremer', terremoto: 'tremer', shake: 'tremer',
  zoom: 'zoom',
  reverso: 'reverso', reverse: 'reverso', voltando: 'reverso', rebobinar: 'reverso',
  acelerado: 'acelerado', acelerada: 'acelerado', acelerar: 'acelerado', rapido: 'acelerado', 'rápido': 'acelerado',
  rapida: 'acelerado', 'rápida': 'acelerado', '2x': 'acelerado',
  lento: 'lento', lenta: 'lento', devagar: 'lento', camlenta: 'lento', slow: 'lento', slowmo: 'lento',
  glitch: 'glitch', bug: 'glitch', bugado: 'glitch', bugada: 'glitch',
  neon: 'neon', brilho: 'neon', brilhando: 'neon',
  pixel: 'pixel', pixelado: 'pixel', pixelada: 'pixel', '8bit': 'pixel',
  // não são bem efeitos, mas entram igual: mudam a foto antes de tudo
  desenho: 'desenho', anime: 'desenho', cartoon: 'desenho', desenhado: 'desenho', desenhada: 'desenho',
  rosto: 'rosto', cara: 'rosto',
};

/** Efeitos que só funcionam em foto (ou figurinha parada). */
export const SO_EM_FOTO = new Set(['neon', 'desenho', 'rosto']);

/** Efeitos que só existem com tempo (não fazem sentido numa foto parada). */
const DE_TEMPO = new Set(['reverso', 'acelerado', 'lento']);
/** Efeitos que deixam a foto animada. */
const ANIMAM_FOTO = new Set(['tremer', 'zoom', 'glitch', 'neon']);

export const temEfeitoDeTempo = (efeitos) => [...efeitos].some((e) => DE_TEMPO.has(e));
export const animaFoto = (efeitos) => [...efeitos].some((e) => ANIMAM_FOTO.has(e));

/** Quanto a duração muda: acelerado deixa na metade, lento no dobro. */
export function fatorTempo(efeitos) {
  if (efeitos.has('acelerado') && !efeitos.has('lento')) return 0.5;
  if (efeitos.has('lento') && !efeitos.has('acelerado')) return 2;
  return 1;
}

// ---------------------------------------------------------------- foto

/** Aplica pb / fritar / espelhar / negativo num PNG com alfa, mantendo a transparência. */
export async function efeitosNaImagem(png, efeitos) {
  if (!['pb', 'fritar', 'espelhar', 'negativo'].some((e) => efeitos.has(e))) return pixelar(png, efeitos);
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const alfa = await sharp(data, { raw: info }).extractChannel(3).toColourspace('b-w').raw().toBuffer();
  let rgb = await sharp(data, { raw: info }).removeAlpha().raw().toBuffer();
  const cru = { raw: { width: w, height: h, channels: 3 } };

  if (efeitos.has('fritar')) {
    // Saturação e contraste no talo, nitidez exagerada e JPEG bem ruim (os quadradinhos).
    const forte = await sharp(rgb, cru)
      .modulate({ saturation: 3.2, brightness: 1.08 })
      .linear(1.8, -(128 * 0.8))
      .sharpen({ sigma: 2.2, m1: 3, m2: 12 })
      .jpeg({ quality: 6, chromaSubsampling: '4:2:0' })
      .toBuffer();
    rgb = await sharp(forte).modulate({ saturation: 1.4 }).sharpen({ sigma: 1 }).removeAlpha().raw().toBuffer();
  }
  if (efeitos.has('negativo')) rgb = await sharp(rgb, cru).negate({ alpha: false }).raw().toBuffer();
  if (efeitos.has('pb')) {
    // (o greyscale do sharp devolve 1 canal só; aqui fica cinza nos 3 canais)
    for (let i = 0; i < rgb.length; i += 3) {
      const y = Math.round(0.299 * rgb[i] + 0.587 * rgb[i + 1] + 0.114 * rgb[i + 2]);
      rgb[i] = rgb[i + 1] = rgb[i + 2] = y;
    }
  }

  let saida = sharp(rgb, cru).joinChannel(alfa, { raw: { width: w, height: h, channels: 1 } });
  if (efeitos.has('espelhar')) saida = sharp(await saida.png().toBuffer()).flop();
  return pixelar(await saida.png().toBuffer(), efeitos);
}

/** Pixel art: reduz pra poucos "quadradinhos" e amplia sem suavizar. */
async function pixelar(png, efeitos) {
  if (!efeitos.has('pixel')) return png;
  const { width, height } = await sharp(png).metadata();
  const pequeno = await sharp(png).resize(Math.max(8, Math.round(width / 9)), Math.max(8, Math.round(height / 9)), { fit: 'fill' }).png().toBuffer();
  return sharp(pequeno).resize(width, height, { fit: 'fill', kernel: 'nearest' }).png().toBuffer();
}

/** Cor do arco-íris (0 a 1) em RGB. */
function arcoIris(t) {
  const h = (t % 1) * 6;
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x];
  return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
}

/**
 * Neon: contorno colorido com brilho em volta do que não é transparente, mudando de cor.
 * Devolve uma função (t de 0 a 1) -> quadro PNG.
 */
async function prepararNeon(png) {
  // Diminui um pouco o objeto pra caber o brilho dentro do quadrado.
  const menor = await sharp(png).resize(420, 420, { fit: 'inside' }).png().toBuffer();
  const m = await sharp(menor).metadata();
  const base = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: menor, left: (512 - m.width) >> 1, top: (512 - m.height) >> 1 }])
    .png()
    .toBuffer();
  const alfa = await sharp(base).extractChannel(3).toColourspace('b-w').png().toBuffer();
  const borrar = async (s, ganho, corte) => sharp(await sharp(alfa).blur(s).png().toBuffer()).linear(ganho, -corte).toColourspace('b-w').png().toBuffer();
  const linha = await borrar(5, 6, 30); // contorno firme
  const brilho = await sharp(await borrar(9, 4, 10)).blur(12).png().toBuffer(); // halo
  const camada = async (mascara, cor) => sharp({ create: { width: 512, height: 512, channels: 3, background: cor } }).joinChannel(mascara).png().toBuffer();
  return async (t) => {
    const cor = arcoIris(t);
    return sharp(await camada(brilho, cor))
      .composite([{ input: await camada(linha, cor) }, { input: base }])
      .png()
      .toBuffer();
  };
}

/** Glitch: separa os canais de cor e desloca umas faixas, de um jeito diferente em cada quadro. */
async function glitchQuadro(png, i) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const out = Buffer.from(data);
  const forte = i % 4 !== 3; // de vez em quando um quadro quase limpo, pra piscar
  const dx = forte ? Math.round(9 * Math.sin(i * 2.3 + 0.5)) : 2;
  const px = (x, y) => (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      out[o] = data[px(x - dx, y)]; // vermelho pra um lado
      out[o + 2] = data[px(x + dx, y) + 2]; // azul pro outro
      out[o + 3] = Math.max(data[o + 3], data[px(x - dx, y) + 3], data[px(x + dx, y) + 3]);
    }
  }
  if (forte) {
    for (let k = 0; k < 3; k++) {
      const y0 = Math.floor(((Math.sin(i * 12.9898 + k * 78.233) + 1) / 2) * (h - 40));
      const alt = 8 + Math.floor(((Math.sin(i * 4.1 + k * 9.7) + 1) / 2) * 30);
      const desl = Math.round(40 * Math.sin(i * 5.3 + k * 2.1));
      for (let y = y0; y < Math.min(h, y0 + alt); y++) {
        const linhaOrig = Buffer.from(out.subarray(y * w * 4, (y + 1) * w * 4));
        for (let x = 0; x < w; x++) {
          const xs = Math.min(w - 1, Math.max(0, x - desl));
          linhaOrig.copy(out, (y * w + x) * 4, xs * 4, xs * 4 + 4);
        }
      }
    }
  }
  return sharp(out, { raw: info }).png().toBuffer();
}

/**
 * Foto -> quadros de animação (tremer, zoom, glitch, neon; dá pra juntar).
 * Devolve { quadros: [PNG 512], atraso (ms) }.
 */
export async function quadrosAnimados(png, efeitos) {
  const n = efeitos.has('zoom') ? 24 : 12;
  const neon = efeitos.has('neon') ? await prepararNeon(png) : null;
  const amp = 13;
  const quadros = [];
  for (let i = 0; i < n; i++) {
    let q = neon ? await neon(i / n) : png;
    if (efeitos.has('zoom')) {
      // aproxima rápido até 1,9x e segura
      const t = Math.min(1, i / 12);
      const lado = Math.round(512 * (1 + 0.9 * (1 - (1 - t) ** 3)));
      const off = Math.floor((lado - 512) / 2);
      q = await sharp(await sharp(q).resize(lado, lado).png().toBuffer()).extract({ left: off, top: off, width: 512, height: 512 }).png().toBuffer();
    }
    if (efeitos.has('tremer')) {
      // pseudo-aleatório fixo: a mesma figurinha sai sempre igual
      const dx = Math.round(amp * Math.sin(i * 2.7 + 1));
      const dy = Math.round(amp * Math.cos(i * 3.9 + 2));
      const maior = await sharp(q).resize(512 + 2 * amp + 2, 512 + 2 * amp + 2).png().toBuffer();
      q = await sharp(maior).extract({ left: amp + 1 + dx, top: amp + 1 + dy, width: 512, height: 512 }).png().toBuffer();
    }
    if (efeitos.has('glitch')) q = await glitchQuadro(q, i);
    quadros.push(q);
  }
  return { quadros, atraso: efeitos.has('tremer') ? 50 : efeitos.has('glitch') ? 80 : 70 };
}

// ---------------------------------------------------------------- vídeo (ffmpeg)

/**
 * Filtros do ffmpeg para os efeitos, aplicados no quadro 512x512 RGBA já pronto.
 * Todos mantêm a transparência (testado: o noise só mexe na cor).
 */
export function filtrosVideo(efeitos, segundosSaida) {
  const f = [];
  if (efeitos.has('fritar')) f.push('eq=contrast=1.8:saturation=3:brightness=0.04', 'unsharp=7:7:2.5', 'noise=c0s=22:c1s=10:c2s=10:allf=t');
  if (efeitos.has('negativo')) f.push('lutrgb=r=negval:g=negval:b=negval');
  if (efeitos.has('pb')) f.push('hue=s=0');
  if (efeitos.has('espelhar')) f.push('hflip');
  if (efeitos.has('zoom')) {
    // Aproxima devagar até 1,6x ao longo do vídeo, sempre no meio.
    const d = Math.max(0.5, segundosSaida).toFixed(3);
    f.push(`scale=w='trunc(512*(1+0.6*min(t/${d},1))/2)*2':h='trunc(512*(1+0.6*min(t/${d},1))/2)*2':eval=frame`, 'crop=512:512');
  }
  if (efeitos.has('tremer')) f.push("scale=540:540,crop=512:512:x='14+13*sin(n*2.7)':y='14+13*cos(n*3.9)'");
  if (efeitos.has('pixel')) f.push('scale=56:56:flags=area', 'scale=512:512:flags=neighbor');
  if (efeitos.has('glitch')) {
    // cores separadas + tranco de lado de vez em quando + chuvisco
    f.push('rgbashift=rh=-8:bh=8:rv=2:bv=-2:edge=smear', 'noise=c0s=18:allf=t',
      "scale=560:512,crop=512:512:x='24+22*sin(n*7.3)*gt(sin(n*1.7),0.5)':y=0");
  }
  if (efeitos.has('reverso')) f.push('reverse');
  return f;
}

/** Mexe no tempo antes do fps (acelerado/lento). */
export function filtroTempoVideo(efeitos) {
  const fator = fatorTempo(efeitos);
  return fator === 1 ? '' : `setpts=${fator}*PTS`;
}

/** Filtros do som para acompanhar o vídeo (acelerado, lento, reverso). */
export function filtrosAudio(efeitos) {
  const f = [];
  const fator = fatorTempo(efeitos);
  if (fator !== 1) f.push(`atempo=${(1 / fator).toFixed(3)}`);
  if (efeitos.has('reverso')) f.push('areverse');
  return f;
}
