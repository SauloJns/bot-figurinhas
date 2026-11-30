// Figurinha de link (TikTok, Instagram, YouTube, X...). Usa o yt-dlp oficial
// (github.com/yt-dlp/yt-dlp), baixado uma vez para dados/bin e conferido pelo SHA-256
// publicado no próprio release. Ele se atualiza sozinho uma vez por dia (os sites mudam muito).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { FFMPEG } from './ffmpeg.js';

const RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const NOME_BINARIO = {
  'win32-x64': 'yt-dlp.exe',
  'win32-arm64': 'yt-dlp_arm64.exe',
  'linux-x64': 'yt-dlp_linux',
  'linux-arm64': 'yt-dlp_linux_aarch64',
  'darwin-x64': 'yt-dlp_macos',
  'darwin-arm64': 'yt-dlp_macos',
}[`${process.platform}-${process.arch}`];

/** Acha o primeiro link http(s) num texto. */
export function acharLink(texto) {
  const m = String(texto ?? '').match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0].replace(/[),.!?]+$/, '') : null;
}

/** Só deixa link público (nada de localhost, IP de rede interna, file://...). */
export function linkPermitido(link) {
  let u;
  try {
    u = new URL(link);
  } catch {
    return false;
  }
  if (!['http:', 'https:'].includes(u.protocol)) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host.includes('.') && !net.isIP(host)) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (net.isIPv4(host)) {
    const [a, b] = host.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
  }
  if (net.isIPv6(host) && (host === '::1' || host === '::' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || host.startsWith('::ffff:'))) return false;
  return true;
}

/** `bin` pode ser o caminho do programa ou [programa, ...argumentos iniciais] (usado nos testes). */
function rodar(bin, args, { timeoutMs = 180_000 } = {}) {
  const [cmd, ...antes] = Array.isArray(bin) ? bin : [bin];
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, [...antes, ...args], { windowsHide: true });
    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => {
      err += d;
      if (err.length > 50_000) err = err.slice(-20_000);
    });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error('LINK_DEMOROU'));
    }, timeoutMs);
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(Object.assign(new Error(`yt-dlp saiu com código ${code}`), { saida: err }));
    });
  });
}

/**
 * Gerencia o yt-dlp: baixa se não tiver, atualiza 1x por dia e baixa vídeos de links.
 * `bin` pode ser passado (testes ou yt-dlp já instalado no sistema).
 */
export function criarBaixadorDeLinks({ pastaBin, log = console, bin: binFixo, buscar = fetch } = {}) {
  const bin = binFixo ?? path.join(pastaBin, NOME_BINARIO ?? 'yt-dlp');
  const marcaUpdate = pastaBin ? path.join(pastaBin, 'yt-dlp.atualizado') : null;
  let pronto = null;

  async function instalar() {
    if (binFixo || fs.existsSync(bin)) return;
    if (!NOME_BINARIO) throw new Error(`sem yt-dlp pronto para ${process.platform}-${process.arch}`);
    await fsp.mkdir(pastaBin, { recursive: true });
    log.info?.('⬇️  Baixando o yt-dlp (pra figurinha de link, só na primeira vez)...');
    const [somas, binario] = await Promise.all([
      buscar(`${RELEASE}/SHA2-256SUMS`).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`SHA2-256SUMS: ${r.status}`)))),
      buscar(`${RELEASE}/${NOME_BINARIO}`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${NOME_BINARIO}: ${r.status}`)))),
    ]);
    const esperado = somas.split('\n').map((l) => l.trim().split(/\s+/)).find(([, nome]) => nome === NOME_BINARIO)?.[0];
    const dados = Buffer.from(binario);
    const real = crypto.createHash('sha256').update(dados).digest('hex');
    if (!esperado || esperado.toLowerCase() !== real) throw new Error('o yt-dlp baixado não bate com o SHA-256 do release');
    const parte = `${bin}.parte`;
    await fsp.writeFile(parte, dados, { mode: 0o755 });
    await fsp.rename(parte, bin);
    await fsp.writeFile(marcaUpdate, String(Date.now()));
    log.info?.('✅ yt-dlp pronto.');
  }

  async function atualizarSePreciso() {
    if (binFixo) return;
    let ultima = 0;
    try {
      ultima = Number(await fsp.readFile(marcaUpdate, 'utf8')) || 0;
    } catch {}
    if (Date.now() - ultima < 24 * 3600 * 1000) return;
    try {
      await rodar(bin, ['-U'], { timeoutMs: 120_000 });
      await fsp.writeFile(marcaUpdate, String(Date.now()));
    } catch (err) {
      log.error?.('não consegui atualizar o yt-dlp:', err.saida?.trim().split('\n').at(-1) ?? err.message);
    }
  }

  /** Deixa o yt-dlp pronto (chamado quando o bot liga, em segundo plano). */
  function preparar() {
    pronto ??= (async () => {
      await instalar();
      await atualizarSePreciso();
    })().catch((err) => {
      pronto = null;
      throw err;
    });
    return pronto;
  }

  /**
   * Baixa o vídeo do link para `dir`. Com `trecho`, baixa só aquele pedaço (bem mais rápido em
   * vídeo longo do YouTube). Devolve { arquivo, recortado } — recortado = o arquivo já começa no início pedido.
   */
  async function baixar(link, dir, { inicio = 0, duracao = 10, maxMB = 300 } = {}) {
    if (!linkPermitido(link)) throw new Error('LINK_INVALIDO');
    await preparar();
    const base = [
      '--no-playlist', '--no-warnings', '--no-progress', '--no-part', '--no-mtime',
      '-f', 'bv*[height<=720]+ba/b[height<=720]/bv*+ba/b',
      '--merge-output-format', 'mp4',
      '--max-filesize', `${maxMB}M`,
      '--ffmpeg-location', FFMPEG,
      // YouTube agora exige um JavaScript de verdade: usa o próprio Node que roda o bot.
      '--js-runtimes', `node:${process.execPath}`,
      '-o', path.join(dir, 'link.%(ext)s'),
      '--print', 'after_move:filepath',
    ];
    const pedaco = ['--download-sections', `*${inicio.toFixed(2)}-${(inicio + duracao + 1).toFixed(2)}`];
    if (inicio > 0) pedaco.push('--force-keyframes-at-cuts');
    let saida;
    let recortado = true;
    try {
      saida = await rodar(bin, [...base, ...pedaco, '--', link]);
    } catch (err) {
      if (err.message === 'LINK_DEMOROU') throw err;
      // Alguns sites não aceitam baixar só um pedaço: tenta o vídeo inteiro.
      recortado = false;
      try {
        saida = await rodar(bin, [...base, '--', link]);
      } catch (err2) {
        if (err2.message === 'LINK_DEMOROU') throw err2;
        const motivo = err2.saida ?? '';
        log.error?.('[link] yt-dlp:', motivo.trim().split('\n').slice(-3).join(' | ') || err2.message);
        if (/login|cookies|private|privad|sign in|age/i.test(motivo)) throw new Error('LINK_PRIVADO');
        if (/max-filesize|larger than/i.test(motivo)) throw new Error('ARQUIVO_GRANDE');
        throw new Error('LINK_FALHOU');
      }
    }
    const arquivo = saida.trim().split('\n').map((l) => l.trim()).filter(Boolean).at(-1);
    if (!arquivo || !fs.existsSync(arquivo)) throw new Error('LINK_FALHOU');
    return { arquivo, recortado };
  }

  return { preparar, baixar, bin };
}
