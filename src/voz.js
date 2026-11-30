// !falar: voz sintética em português (Piper, voz "edresson"), rodando no seu PC.
// O texto vira fonemas com o eSpeak NG (compilado pra WebAssembly) e o modelo do Piper gera o som.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { sessaoDe, prepararModelo, MODELOS } from './modelos.js';

let config = null;

async function fonemas(trecho) {
  const { default: ESpeakNg } = await import('espeak-ng');
  const e = await ESpeakNg({ arguments: ['--phonout', 'f', '-q', '-b', '1', '--ipa', '-v', 'pt-br', trecho] });
  return e.FS.readFile('f', { encoding: 'utf8' }).trim().replace(/\s*\n+\s*/g, ' ');
}

/** Texto -> áudio PCM 16 bits mono. Devolve { pcm, taxa }. */
export async function falar(texto, { pasta, log } = {}) {
  const { ort, s } = await sessaoDe('voz', pasta, log);
  const arqModelo = await prepararModelo('voz', pasta, log);
  config ??= JSON.parse(await fsp.readFile(`${arqModelo}.json`, 'utf8'));
  const mapa = config.phoneme_id_map;
  const ids = [...mapa['^'], ...mapa._];
  // Fala cada pedaço separado e devolve a pontuação, pra voz fazer as pausas e a entonação.
  for (const m of String(texto).matchAll(/([^.,!?;:\n]+)([.,!?;:\n]*)/g)) {
    const pedaco = m[1].replace(/[^\p{L}\p{N}\s'-]/gu, ' ').trim();
    if (!pedaco) continue;
    const pont = (m[2] ?? '').replace(/\n/g, '.').slice(0, 1);
    for (const c of `${await fonemas(pedaco)}${pont} `.normalize('NFD')) {
      if (mapa[c]) ids.push(...mapa[c], ...mapa._);
    }
  }
  ids.push(...mapa.$);
  if (ids.length < 6) throw new Error('SEM_TEXTO');
  const { noise_scale: ns, length_scale: ls, noise_w: nw } = config.inference;
  const out = await s.run({
    input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor('float32', Float32Array.from([ns, ls, nw]), [3]),
  });
  const a = out[s.outputNames[0]].data;
  const pcm = Buffer.alloc(a.length * 2);
  for (let i = 0; i < a.length; i++) pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a[i] * 32767))), i * 2);
  return { pcm, taxa: config.audio.sample_rate };
}

export const ARQUIVO_VOZ = (pasta) => path.join(pasta, MODELOS.voz.arquivo);
