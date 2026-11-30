// !emojimix 😂+🔥: junta dois emojis com o Emoji Kitchen do Google.
// A tabela de combinações (emojimix.json.gz, ~380 KB) foi gerada a partir do metadata.json do
// projeto xsalazar/emoji-kitchen-backend; a imagem em si vem do servidor do Google na hora.
import fs from 'node:fs';
import zlib from 'node:zlib';

let tabela = null;

function carregar() {
  if (tabela) return tabela;
  const bruto = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('./emojimix.json.gz', import.meta.url))).toString('utf8'));
  const indice = new Map(bruto.emojis.map((e, i) => [e, i]));
  const pares = new Map();
  for (const linha of bruto.pares.split(';')) {
    const [a, b, d] = linha.split('.').map((x) => parseInt(x, 36));
    pares.set(a < b ? `${a}_${b}` : `${b}_${a}`, [a, b, d]);
  }
  tabela = { emojis: bruto.emojis, datas: bruto.datas, indice, pares };
  return tabela;
}

/** Separa os emojis de um texto (cada um com seus modificadores). */
export function separarEmojis(texto) {
  const seg = new Intl.Segmenter('pt', { granularity: 'grapheme' });
  return [...seg.segment(texto)].map((s) => s.segment).filter((g) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g));
}

/** Emoji -> código no formato da tabela (ex.: "1f602", "2764-fe0f"). Tira tom de pele. */
function codigo(emoji) {
  return [...emoji]
    .map((c) => c.codePointAt(0))
    .filter((cp) => cp < 0x1f3fb || cp > 0x1f3ff)
    .map((cp) => cp.toString(16))
    .join('-');
}

function acharIndice(emoji) {
  const { indice } = carregar();
  const c = codigo(emoji);
  for (const tentativa of [c, c.replace(/-fe0f/g, ''), `${c}-fe0f`]) {
    if (indice.has(tentativa)) return indice.get(tentativa);
  }
  return undefined;
}

/** URL da mistura dos dois emojis, ou null se o Emoji Kitchen não tem essa combinação. */
export function urlMistura(e1, e2) {
  const { emojis, datas, pares } = carregar();
  const a = acharIndice(e1);
  const b = acharIndice(e2);
  if (a === undefined || b === undefined) return null;
  const par = pares.get(a < b ? `${a}_${b}` : `${b}_${a}`);
  if (!par) return null;
  const [esq, dir, d] = par;
  const u = (i) => `u${emojis[i].replace(/-/g, '-u')}`;
  return `https://www.gstatic.com/android/keyboard/emojikitchen/${datas[d]}/${u(esq)}/${u(esq)}_${u(dir)}.png`;
}

/** Baixa a imagem da mistura (PNG). Lança SEM_MISTURA se não existir. */
export async function baixarMistura(e1, e2, { buscar = fetch } = {}) {
  const url = urlMistura(e1, e2);
  if (!url) throw new Error('SEM_MISTURA');
  const resp = await buscar(url, { signal: AbortSignal.timeout(20_000) });
  if (!resp.ok) throw new Error('SEM_MISTURA');
  return Buffer.from(await resp.arrayBuffer());
}
