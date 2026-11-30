// !quote: transforma uma mensagem em figurinha no estilo do balão do WhatsApp (tema escuro),
// com a foto e o nome de quem mandou. Emojis saem coloridos (fonte Noto Color Emoji).
import { createRequire } from 'node:module';
import path from 'node:path';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const fonte = (pacote, pasta, arquivo) => path.join(path.dirname(require.resolve(`${pacote}/package.json`)), pasta, arquivo);
const ROBOTO = fonte('@expo-google-fonts/roboto', '400Regular', 'Roboto_400Regular.ttf');
const ROBOTO_MEDIA = fonte('@expo-google-fonts/roboto', '500Medium', 'Roboto_500Medium.ttf');
const EMOJI = fonte('@expo-google-fonts/noto-color-emoji', '400Regular', 'NotoColorEmoji_400Regular.ttf');

// Cores dos nomes nos grupos do WhatsApp (tema escuro).
const CORES_NOME = ['#53bdeb', '#fc9775', '#a5b337', '#06cf9c', '#d88deb', '#ffbc38', '#ff72a1', '#7f66ff', '#25d366', '#ff7eb6', '#02a698', '#dfa24f'];
const BALAO = '#202c33';
const TEXTO = '#e9edef';

const TRANSPARENTE = { r: 0, g: 0, b: 0, alpha: 0 };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let fontesProntas = null;
/** O Pango só acha a fonte de emoji (pra usar no lugar dos emojis) depois de ela ser registrada uma vez. */
function registrarFontes() {
  fontesProntas ??= Promise.all(
    [[EMOJI, 'Noto Color Emoji'], [ROBOTO_MEDIA, 'Roboto Medium'], [ROBOTO, 'Roboto']].map(([fontfile, font]) =>
      sharp({ text: { text: '.', font, fontfile } }).png().toBuffer()),
  );
  return fontesProntas;
}

async function textoPng(markup, { tamanho, largura, fonte: f = 'Roboto', arquivo = ROBOTO }) {
  return sharp({
    text: { text: markup, font: `${f}, Noto Color Emoji ${tamanho}px`, fontfile: arquivo, rgba: true, width: largura, wrap: 'word-char', spacing: Math.round(tamanho * 0.25) },
  }).png().toBuffer();
}

/** Cor fixa por pessoa (a mesma pessoa sai sempre com a mesma cor). */
function corDe(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return CORES_NOME[h % CORES_NOME.length];
}

/** Bolinha com a foto de perfil; sem foto, a inicial do nome num círculo colorido. */
async function avatar(foto, nome, cor, lado) {
  const circulo = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}"><circle cx="${lado / 2}" cy="${lado / 2}" r="${lado / 2}" fill="#fff"/></svg>`);
  if (foto) {
    try {
      return await sharp(foto).resize(lado, lado, { fit: 'cover' }).ensureAlpha().composite([{ input: circulo, blend: 'dest-in' }]).png().toBuffer();
    } catch {}
  }
  const inicial = esc([...(nome.trim() || '?')][0].toUpperCase());
  const letra = await textoPng(`<span foreground="#ffffff">${inicial}</span>`, { tamanho: Math.round(lado * 0.45), largura: lado, fonte: 'Roboto Medium', arquivo: ROBOTO_MEDIA });
  const m = await sharp(letra).metadata();
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}"><circle cx="${lado / 2}" cy="${lado / 2}" r="${lado / 2}" fill="${cor}"/></svg>`))
    .composite([{ input: letra, left: Math.round((lado - m.width) / 2), top: Math.round((lado - m.height) / 2) }])
    .png()
    .toBuffer();
}

/**
 * Monta a figurinha do print. `foto` é a foto de perfil (Buffer) ou null.
 * Devolve PNG 512x512 com fundo transparente.
 */
export async function citacaoPng({ nome, texto, foto = null, id = nome }) {
  await registrarFontes();
  texto = texto.trim().slice(0, 700);
  nome = (nome || 'Alguém').trim().slice(0, 40);
  const cor = corDe(id);

  // Desenha grande e reduz no final (fica nítido). Testa algumas larguras de linha e tamanhos de
  // letra e fica com o que deixa o texto maior na figurinha (texto médio vira um balão mais
  // quadrado em vez de uma tira fina).
  const padX = 36;
  const padY = 26;
  let melhor = null;
  for (const tam of [64, 54, 46, 38, 32, 26, 22]) {
    const AV = Math.round(tam * 2.1);
    for (const largura of [380, 520, 680, 860]) {
      const corpo = await textoPng(`<span foreground="${TEXTO}">${esc(texto)}</span>`, { tamanho: tam, largura });
      const mt = await sharp(corpo).metadata();
      const W = AV + 30 + mt.width + padX * 2;
      const H = Math.max(mt.height + tam * 1.4 + padY * 2, AV);
      const efetivo = tam * Math.min(512 / W, 512 / H);
      if (!melhor || efetivo > melhor.efetivo + 0.01) melhor = { tam, largura, AV, efetivo, corpo, mt };
      if (mt.width < largura * 0.9) break; // já cabe numa linha folgada: mais largo não muda nada
    }
  }
  const { tam, largura, AV, corpo, mt } = melhor;
  const cab = await textoPng(`<span foreground="${cor}">${esc(nome)}</span>`, { tamanho: Math.round(tam * 0.8), largura: Math.max(largura, mt.width), fonte: 'Roboto Medium', arquivo: ROBOTO_MEDIA });
  const mc = await sharp(cab).metadata();

  const gap = Math.round(tam * 0.25);
  const bw = Math.max(mc.width, mt.width) + padX * 2;
  const bh = mc.height + gap + mt.height + padY * 2;
  const raio = 34;
  const rabo = 22; // a pontinha do balão, em cima à esquerda
  const xb = AV + 30;
  const W = xb + bw;
  const H = Math.max(bh, AV);

  const balao = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
      `<path d="M ${xb - rabo} 0 L ${xb + raio} 0 L ${xb + raio} ${raio * 1.4} Z" fill="${BALAO}"/>` +
      `<rect x="${xb}" y="0" width="${bw}" height="${bh}" rx="${raio}" ry="${raio}" fill="${BALAO}"/>` +
      `<rect x="${xb}" y="0" width="${raio}" height="${raio}" fill="${BALAO}"/>` +
    '</svg>',
  );
  const tudo = await sharp({ create: { width: W, height: H, channels: 4, background: TRANSPARENTE } })
    .composite([
      { input: balao, left: 0, top: 0 },
      { input: await avatar(foto, nome, cor, AV), left: 0, top: 0 },
      { input: cab, left: xb + padX, top: padY },
      { input: corpo, left: xb + padX, top: padY + mc.height + gap },
    ])
    .png()
    .toBuffer();
  return sharp(tudo).resize(512, 512, { fit: 'contain', background: TRANSPARENTE }).png().toBuffer();
}
