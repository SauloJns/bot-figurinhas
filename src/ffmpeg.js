import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import ffmpegStatic from 'ffmpeg-static';

// Ordem: variável FFMPEG_PATH > binário do pacote ffmpeg-static > ffmpeg do sistema.
export const FFMPEG = process.env.FFMPEG_PATH || ffmpegStatic || 'ffmpeg';

/**
 * Roda o ffmpeg e devolve o stderr (onde ele escreve as informações).
 * `entrada`: lista de Buffers mandados pelo stdin (para usar com `-i pipe:0`).
 */
export function ffmpeg(args, { timeoutMs = 120_000, entrada } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, ['-hide_banner', ...(entrada ? [] : ['-nostdin']), '-y', ...args], { windowsHide: true });
    if (entrada) {
      proc.stdin.on('error', () => {}); // se o ffmpeg sair antes, o erro aparece pelo código de saída
      Readable.from(entrada, { objectMode: false }).pipe(proc.stdin);
    }
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d;
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('O ffmpeg demorou demais.'));
    }, timeoutMs);
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Não consegui rodar o ffmpeg (${FFMPEG}): ${err.message}`));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stderr);
      else reject(new Error(`ffmpeg saiu com código ${code}:\n${stderr.split('\n').slice(-8).join('\n')}`));
    });
  });
}

/** Lê duração, se tem vídeo e se tem áudio, a partir da saída do `ffmpeg -i`. */
export async function probe(file) {
  let out = '';
  try {
    out = await ffmpeg(['-i', file, '-f', 'null', '-t', '0', '-']);
  } catch (err) {
    out = String(err.message);
  }
  const d = out.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const duration = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0;
  const videoLine = out.match(/Stream #[^\n]*Video:[^\n]*/);
  const size = videoLine?.[0].match(/(\d{2,5})x(\d{2,5})/);
  return {
    duration,
    hasVideo: Boolean(videoLine) && !/Video: (png|mjpeg)[^\n]*\(attached pic\)/.test(out),
    hasAudio: /Stream #[^\n]*Audio:/.test(out),
    width: size ? Number(size[1]) : 0,
    height: size ? Number(size[2]) : 0,
  };
}

/** Confere se o ffmpeg tem o que o bot precisa. Devolve a lista do que falta. */
export async function checkFfmpeg() {
  const out = await new Promise((resolve) => {
    const proc = spawn(FFMPEG, ['-hide_banner', '-encoders'], { windowsHide: true });
    let s = '';
    proc.stdout.on('data', (d) => (s += d));
    proc.on('error', () => resolve(null));
    proc.on('close', () => resolve(s));
  });
  if (out === null) return ['ffmpeg (não encontrado)'];
  const missing = [];
  if (!/libwebp_anim/.test(out)) missing.push('libwebp_anim (figurinha animada)');
  if (!/libopus/.test(out)) missing.push('libopus (som da figurinha)');
  return missing;
}
