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
};

/** Efeitos que só existem com tempo (não fazem sentido numa foto parada). */
const DE_TEMPO = new Set(['reverso', 'acelerado', 'lento']);
/** Efeitos que deixam a foto animada. */
const ANIMAM_FOTO = new Set(['tremer', 'zoom']);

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
  if (!['pb', 'fritar', 'espelhar', 'negativo'].some((e) => efeitos.has(e))) return png;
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
  return saida.png().toBuffer();
}

/**
 * Foto -> quadros de animação para tremer / zoom. Devolve { quadros: [PNG 512], atraso (ms) }.
 * O tremer chacoalha a imagem; o zoom aproxima rápido no meio e segura.
 */
export async function quadrosAnimados(png, efeitos) {
  const quadros = [];
  if (efeitos.has('zoom')) {
    const passos = 12;
    const fatores = [];
    for (let i = 0; i <= passos; i++) {
      const t = i / passos;
      fatores.push(1 + 0.9 * (1 - (1 - t) ** 3)); // começa rápido e desacelera
    }
    for (let i = 0; i < 10; i++) fatores.push(fatores.at(-1)); // segura no final
    for (const f of fatores) {
      const lado = Math.round(512 * f);
      const grande = await sharp(png).resize(lado, lado).png().toBuffer();
      const off = Math.floor((lado - 512) / 2);
      quadros.push(await sharp(grande).extract({ left: off, top: off, width: 512, height: 512 }).png().toBuffer());
    }
  } else {
    quadros.push(png);
  }

  if (efeitos.has('tremer')) {
    const base = quadros.length > 1 ? quadros : Array.from({ length: 10 }, () => quadros[0]);
    const tremidos = [];
    const amp = 13;
    for (let i = 0; i < base.length; i++) {
      // Pseudo-aleatório fixo (a mesma figurinha sai sempre igual).
      const dx = Math.round(amp * Math.sin(i * 2.7 + 1));
      const dy = Math.round(amp * Math.cos(i * 3.9 + 2));
      const maior = await sharp(base[i]).resize(512 + 2 * amp + 2, 512 + 2 * amp + 2).png().toBuffer();
      tremidos.push(await sharp(maior).extract({ left: amp + 1 + dx, top: amp + 1 + dy, width: 512, height: 512 }).png().toBuffer());
    }
    return { quadros: tremidos, atraso: 50 };
  }
  return { quadros, atraso: 60 };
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
