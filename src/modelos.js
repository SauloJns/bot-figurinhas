// Modelos de IA que rodam no seu PC (rosto, desenho e voz). Cada um é baixado uma vez para
// dados/modelos, conferido pelo SHA-256, e carregado no onnxruntime só quando é usado.
// (O de tirar fundo fica em recorte.js.)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const MODELOS = {
  // Ultra-Light-Fast-Generic-Face-Detector-1MB (MIT)
  rosto: {
    url: 'https://raw.githubusercontent.com/Linzaer/Ultra-Light-Fast-Generic-Face-Detector-1MB/master/models/onnx/version-RFB-320.onnx',
    sha256: '34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017',
    arquivo: 'rosto-rfb320.onnx',
  },
  // AnimeGANv3, estilo Hayao (uso não comercial)
  desenho: {
    url: 'https://github.com/TachibanaYoshino/AnimeGANv3/releases/download/v1.1.0/AnimeGANv3_Hayao_36.onnx',
    sha256: '95ba7b219073fd5b12f569bc38056ffd3019cf4caf15b1feb9f73d1286c9f69d',
    arquivo: 'AnimeGANv3_Hayao_36.onnx',
  },
  // Voz pt-BR "edresson" do Piper (dados: TTS-Portuguese-Corpus, CC BY 4.0)
  voz: {
    url: 'https://github.com/rhasspy/piper/releases/download/v0.0.2/voice-pt-br-edresson-low.tar.gz',
    sha256: 'c68be522a526e77f49e90eeb4c13c01b4acdfeb635759f0eeb0eea8f16fd1f33',
    arquivo: 'pt-br-edresson-low.onnx',
    extrair: ['pt-br-edresson-low.onnx', 'pt-br-edresson-low.onnx.json'],
  },
};

/** Tira arquivos de um .tar (formato ustar, só arquivos comuns). */
function extrairTar(tar, nomes) {
  const achados = new Map();
  for (let pos = 0; pos + 512 <= tar.length;) {
    const cab = tar.subarray(pos, pos + 512);
    if (cab.every((b) => b === 0)) break;
    const nome = cab.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const prefixo = cab.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '');
    const tamanho = parseInt(cab.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8);
    const completo = prefixo ? `${prefixo}/${nome}` : nome;
    const base = path.posix.basename(completo);
    if (nomes.includes(base)) achados.set(base, tar.subarray(pos + 512, pos + 512 + tamanho));
    pos += 512 + Math.ceil(tamanho / 512) * 512;
  }
  return achados;
}

const emAndamento = new Map();

/** Garante que o modelo está baixado. Devolve o caminho do arquivo principal. */
export function prepararModelo(nome, pasta, log = console) {
  const m = MODELOS[nome];
  if (!emAndamento.has(nome)) {
    const p = (async () => {
      const destino = path.join(pasta, m.arquivo);
      if (fs.existsSync(destino)) return destino;
      await fsp.mkdir(pasta, { recursive: true });
      log.info?.(`⬇️  Baixando o modelo de ${nome} (só na primeira vez)...`);
      const resp = await fetch(m.url);
      if (!resp.ok) throw new Error(`download do modelo de ${nome} falhou (${resp.status})`);
      const dados = Buffer.from(await resp.arrayBuffer());
      if (crypto.createHash('sha256').update(dados).digest('hex') !== m.sha256) throw new Error(`o modelo de ${nome} veio corrompido`);
      const arquivos = m.extrair
        ? extrairTar(zlib.gunzipSync(dados), m.extrair)
        : new Map([[m.arquivo, dados]]);
      // Escreve o principal por último: ele existir = tudo pronto.
      for (const [n, conteudo] of [...arquivos].sort(([a], [b]) => (a === m.arquivo) - (b === m.arquivo))) {
        await fsp.writeFile(`${path.join(pasta, n)}.parte`, conteudo);
        await fsp.rename(`${path.join(pasta, n)}.parte`, path.join(pasta, n));
      }
      if (!fs.existsSync(destino)) throw new Error(`o pacote do modelo de ${nome} veio sem ${m.arquivo}`);
      log.info?.(`✅ Modelo de ${nome} pronto.`);
      return destino;
    })().catch((err) => {
      emAndamento.delete(nome);
      throw err;
    });
    emAndamento.set(nome, p);
  }
  return emAndamento.get(nome);
}

const sessoes = new Map();

/** Sessão do onnxruntime do modelo (carregada uma vez). */
export function sessaoDe(nome, pasta, log) {
  if (!sessoes.has(nome)) {
    const p = (async () => {
      const arquivo = await prepararModelo(nome, pasta, log);
      const ort = (await import('onnxruntime-node')).default ?? (await import('onnxruntime-node'));
      const s = await ort.InferenceSession.create(arquivo, { logSeverityLevel: 3 });
      return { ort, s };
    })().catch((err) => {
      sessoes.delete(nome);
      throw err;
    });
    sessoes.set(nome, p);
  }
  return sessoes.get(nome);
}
