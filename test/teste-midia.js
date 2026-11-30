// Teste das conversões (não precisa de WhatsApp). Rode: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ffmpeg, checkFfmpeg, probe } from '../src/ffmpeg.js';
import {
  withTemp, imagemParaFigurinha, videoParaFigurinha, extrairSom, figurinhaParaMidia,
  ttp, attp, animadaComLegenda, LIMITE_ANIMADA, LIMITE_ESTATICA, MODOS,
} from '../src/media.js';
import { setStickerInfo, getStickerInfo, isAnimatedWebp } from '../src/exif.js';
import { gravarComLimite } from '../src/bot.js';
import { Readable } from 'node:stream';
import webpmux from 'node-webpmux';
import { fileURLToPath } from 'node:url';

const SALVAR = process.env.SALVAR_TESTES; // pasta para guardar as figurinhas geradas (opcional)
let falhas = 0;

async function caso(nome, fn) {
  const t = Date.now();
  try {
    const extra = await fn();
    console.log(`✅ ${nome} (${((Date.now() - t) / 1000).toFixed(1)} s)${extra ? ` — ${extra}` : ''}`);
  } catch (err) {
    falhas++;
    console.log(`❌ ${nome}: ${err.stack || err}`);
  }
}

async function confereWebp(buf, { animada, limite }) {
  const meta = await sharp(buf, { animated: true }).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.pageHeight || meta.height, 512);
  assert.equal(isAnimatedWebp(buf), animada, `animada deveria ser ${animada}`);
  assert.ok(buf.length <= (limite ?? (animada ? LIMITE_ANIMADA : LIMITE_ESTATICA)), `tamanho ${buf.length} acima do limite`);
  return `${(buf.length / 1024).toFixed(0)} KB${animada ? `, ${meta.pages} quadros` : ''}`;
}

async function salvar(nome, buf) {
  if (SALVAR) {
    await fs.mkdir(SALVAR, { recursive: true });
    await fs.writeFile(path.join(SALVAR, nome), buf);
  }
}

await withTemp(async (dir) => {
  const faltando = await checkFfmpeg();
  assert.deepEqual(faltando, [], `ffmpeg sem: ${faltando.join(', ')}`);

  // Mídias de teste geradas na hora (padrões difíceis de comprimir, para testar os limites).
  const foto = path.join(dir, 'foto.jpg');
  const videoSom = path.join(dir, 'video_som.mp4');
  const videoMudo = path.join(dir, 'video_mudo.mp4');
  const videoSilencio = path.join(dir, 'video_silencio.mp4');
  const gif = path.join(dir, 'a.gif');
  const voz = path.join(dir, 'voz.ogg');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=1600x1000', '-frames:v', '1', foto]);
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=12', '-f', 'lavfi', '-i', 'sine=f=440:d=12',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', videoSom]);
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=720x1280:r=30:d=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoMudo]);
  await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-f', 'lavfi', '-i', 'testsrc2=s=640x480:r=30',
    '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', videoSilencio]);
  await ffmpeg(['-f', 'lavfi', '-i', 'mandelbrot=s=480x360:r=15', '-t', '3', gif]);
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=f=300:d=6,volume=0.5', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', voz]);
  const fotoBuf = await fs.readFile(foto);

  for (const modo of MODOS) {
    await caso(`foto -> figurinha (${modo})`, async () => {
      const webp = await imagemParaFigurinha(fotoBuf, { modo });
      await salvar(`foto_${modo}.webp`, webp);
      return confereWebp(webp, { animada: false });
    });
  }

  // Formatos difíceis: larga, alta, com barras pretas, PNG recortado.
  const larga = await sharp(foto).resize(1600, 400, { fit: 'fill' }).jpeg().toBuffer();
  const alta = await sharp(foto).resize(400, 1400, { fit: 'fill' }).jpeg().toBuffer();
  const comBarras = await sharp(await sharp(foto).resize(800, 450).toBuffer())
    .extend({ top: 300, bottom: 300, background: '#000000' }).jpeg().toBuffer(); // tipo print de vídeo
  const recortada = await sharp({ create: { width: 600, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><ellipse cx="300" cy="150" rx="280" ry="130" fill="#e33"/></svg>') }])
    .png().toBuffer();

  await caso('foto larga (4:1): comprida demais pra cortar, vai inteira com sobra transparente', async () => {
    const webp = await imagemParaFigurinha(larga);
    await salvar('auto_larga.webp', webp);
    assert.ok((await sharp(webp).stats()).channels[3].min < 10, 'deveria ter sobra transparente');
    return confereWebp(webp, { animada: false });
  });
  const media = await sharp(foto).resize(450, 800, { fit: 'fill' }).jpeg().toBuffer(); // 9:16, foto de celular
  await caso('foto 9:16: quadrado cheio (cortada)', async () => {
    const webp = await imagemParaFigurinha(media);
    await salvar('auto_9x16.webp', webp);
    const a = (await sharp(webp).stats()).channels[3];
    assert.ok(!a || a.min >= 250, 'não deveria ter transparência');
    return confereWebp(webp, { animada: false });
  });
  await caso('foto 9:16 cortada: tira mais de baixo do que de cima', async () => {
    // faixa vermelha no topo (onde costuma estar o rosto/legenda) tem que sobrar
    const img = await sharp({ create: { width: 450, height: 800, channels: 3, background: '#2050c0' } })
      .composite([{ input: { create: { width: 450, height: 120, channels: 3, background: '#e01010' } }, top: 100, left: 0 }])
      .jpeg().toBuffer();
    const webp = await imagemParaFigurinha(img);
    const { data } = await sharp(webp).extract({ left: 256, top: 30, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[0] > 150 && data[2] < 100, `pixel ${[...data]}`);
  });
  await caso('foto alta (3,5:1): vai inteira', async () => {
    const webp = await imagemParaFigurinha(alta);
    await salvar('auto_alta.webp', webp);
    assert.ok((await sharp(webp).stats()).channels[3].min < 10);
    return confereWebp(webp, { animada: false });
  });
  await caso('barras pretas são cortadas antes (a imagem fica maior)', async () => {
    const webp = await imagemParaFigurinha(comBarras, { modo: 'inteiro' });
    await salvar('inteiro_barras.webp', webp);
    // sem as barras, a imagem 16:9 ocupa 512x288: a faixa visível tem ~288 px de altura
    const { data, info } = await sharp(webp).extractChannel(3).raw().toBuffer({ resolveWithObject: true });
    let linhas = 0;
    for (let y = 0; y < info.height; y++) if (data[y * info.width + 256] > 0) linhas++;
    assert.ok(linhas > 270 && linhas < 300, `altura visível ${linhas}`);
    await salvar('auto_barras.webp', await imagemParaFigurinha(comBarras));
  });
  await caso('PNG recortado mantém o fundo transparente', async () => {
    const webp = await imagemParaFigurinha(recortada);
    await salvar('auto_recortada.webp', webp);
    assert.ok((await sharp(webp).stats()).channels[3].min < 10, 'deveria continuar transparente');
  });

  await caso('foto -> figurinha com legenda em cima | embaixo', async () => {
    const webp = await imagemParaFigurinha(fotoBuf, { modo: 'cortar', texto: 'quando o bot | funciona de primeira' });
    await salvar('foto_legenda.webp', webp);
    return confereWebp(webp, { animada: false });
  });

  for (const modo of MODOS) {
    await caso(`vídeo -> figurinha animada (${modo})`, async () => {
      const r = await withTemp((d) => videoParaFigurinha(videoSom, d, { modo }));
      await salvar(`video_${modo}.webp`, r.webp);
      assert.ok(r.duracao <= 10.01);
      return `${await confereWebp(r.webp, { animada: true })}, ${r.duracao.toFixed(1)} s`;
    });
  }

  await caso('vídeo com trecho 0:03-0:06 e legenda', async () => {
    const r = await withTemp((d) => videoParaFigurinha(videoSom, d, { inicio: 3, duracao: 3, texto: 'teste' }));
    assert.equal(r.inicio, 3);
    assert.ok(Math.abs(r.duracao - 3) < 0.01);
    await salvar('video_trecho.webp', r.webp);
    return confereWebp(r.webp, { animada: true });
  });

  const videoBarras = path.join(dir, 'barras.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=4', '-vf', 'pad=640:640:0:140:black',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoBarras]);
  await caso('vídeo com barras pretas: tira as barras e preenche o quadrado', async () => {
    const r = await withTemp((d) => videoParaFigurinha(videoBarras, d, {}));
    await salvar('video_barras.webp', r.webp);
    const quadro = await sharp(r.webp, { page: 10 }).raw().toBuffer({ resolveWithObject: true });
    // no meio da borda de cima não pode ser preto puro (seria a barra) nem transparente
    const i = (5 * 512 + 256) * 4;
    const [R, G, B, A] = quadro.data.subarray(i, i + 4);
    assert.ok(A > 250 && R + G + B > 60, `pixel ${[R, G, B, A]}`);
    return confereWebp(r.webp, { animada: true });
  });

  await caso('vídeo em pé (9:16): quadrado cheio, sem sobra transparente', async () => {
    const r = await withTemp((d) => videoParaFigurinha(videoMudo, d, { duracao: 2 }));
    await salvar('video_9x16.webp', r.webp);
    const quadro = await sharp(r.webp, { page: 3 }).raw().toBuffer({ resolveWithObject: true });
    for (const [x, y] of [[5, 256], [506, 256], [256, 5], [256, 506]]) {
      assert.ok(quadro.data[(y * 512 + x) * 4 + 3] > 250, `transparente em ${x},${y}`);
    }
    return confereWebp(r.webp, { animada: true });
  });

  await caso('GIF -> figurinha animada', async () => {
    const r = await withTemp((d) => videoParaFigurinha(gif, d, {}));
    return confereWebp(r.webp, { animada: true });
  });

  await caso('som do vídeo (Ogg/Opus, 10 s, não mudo)', async () => {
    const s = await withTemp((d) => extrairSom(videoSom, d, { inicio: 0, duracao: 10 }));
    assert.equal(s.ogg.subarray(0, 4).toString(), 'OggS');
    assert.ok(s.ogg.includes(Buffer.from('OpusHead')));
    assert.equal(s.mudo, false);
    assert.ok(Math.abs(s.duracao - 10) < 0.1, `duração ${s.duracao}`);
    return `${(s.ogg.length / 1024).toFixed(0)} KB`;
  });

  await caso('áudio de voz recortado em 2 s', async () => {
    const s = await withTemp((d) => extrairSom(voz, d, { inicio: 1, duracao: 2 }));
    assert.equal(s.mudo, false);
    assert.ok(Math.abs(s.duracao - 2) < 0.1, `duração ${s.duracao}`);
  });

  await caso('vídeo silencioso é detectado como mudo', async () => {
    const s = await withTemp((d) => extrairSom(videoSilencio, d, { duracao: 4 }));
    assert.equal(s.mudo, true);
  });

  await caso('vídeo sem faixa de áudio dá erro ao extrair som', async () => {
    await assert.rejects(withTemp((d) => extrairSom(videoMudo, d, { duracao: 4 })));
  });

  await caso('EXIF (pack e autor) gravado e lido', async () => {
    const webp = await imagemParaFigurinha(fotoBuf);
    const comInfo = await setStickerInfo(webp, { pack: 'Bot do Saulo', autor: 'teste' });
    const info = await getStickerInfo(comInfo);
    assert.equal(info['sticker-pack-name'], 'Bot do Saulo');
    assert.equal(info['sticker-pack-publisher'], 'teste');
    return confereWebp(comInfo, { animada: false });
  });

  await caso('EXIF em figurinha animada mantém a animação', async () => {
    const r = await withTemp((d) => videoParaFigurinha(videoMudo, d, {}));
    const comInfo = await setStickerInfo(r.webp, { pack: 'P', autor: 'A' });
    assert.equal((await getStickerInfo(comInfo))['sticker-pack-name'], 'P');
    return confereWebp(comInfo, { animada: true });
  });

  await caso('!ttp', async () => {
    const webp = await ttp('bom dia grupo');
    await salvar('ttp.webp', webp);
    return confereWebp(webp, { animada: false });
  });

  await caso('!attp', async () => {
    const webp = await attp('SEXTOU');
    await salvar('attp.webp', webp);
    return confereWebp(webp, { animada: true });
  });

  await caso('figurinha animada + legenda', async () => {
    const r = await withTemp((d) => videoParaFigurinha(videoMudo, d, { maxSeg: 3 }));
    const webp = await animadaComLegenda(r.webp, 'legenda nova');
    await salvar('animada_legenda.webp', webp);
    return confereWebp(webp, { animada: true });
  });

  // Vídeo longo (70 s, padrão difícil de comprimir) para testar figurinhas de 30 e 60 s.
  const videoLongo = path.join(dir, 'longo.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=70', '-f', 'lavfi', '-i', 'sine=f=440:d=70',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', videoLongo]);
  for (const segundos of [30, 60]) {
    await caso(`vídeo longo -> figurinha de ${segundos} s (até 1000 KB)`, async () => {
      const r = await withTemp((d) => videoParaFigurinha(videoLongo, d, { duracao: segundos, maxSeg: 60 }));
      assert.ok(Math.abs(r.duracao - segundos) < 0.01, `duração ${r.duracao}`);
      await salvar(`longo_${segundos}.webp`, r.webp);
      return `${await confereWebp(r.webp, { animada: true, limite: 1000 * 1024 })}`;
    });
  }
  await caso('pedido acima do máximo fica no máximo (60 s)', async () => {
    const r = await withTemp((d) => videoParaFigurinha(videoLongo, d, { duracao: 90, maxSeg: 60, limite: 4 * 1024 * 1024 }));
    assert.ok(Math.abs(r.duracao - 60) < 0.01, `duração ${r.duracao}`);
  });
  await caso('som de 60 s de um vídeo longo', async () => {
    const s = await withTemp((d) => extrairSom(videoLongo, d, { inicio: 5, duracao: 60 }));
    assert.ok(Math.abs(s.duracao - 60) < 0.2, `duração ${s.duracao}`);
    return `${(s.ogg.length / 1024).toFixed(0)} KB`;
  });
  await caso('pedido maior que o vídeo usa só o que existe', async () => {
    const s = await withTemp((d) => extrairSom(videoSom, d, { inicio: 0, duracao: 60 }));
    assert.ok(Math.abs(s.duracao - 12) < 0.2, `duração ${s.duracao}`);
  });

  await caso('download vai direto pro disco e respeita o limite', async () => {
    const partes = () => Readable.from(Array.from({ length: 50 }, () => Buffer.alloc(64 * 1024, 7)));
    const ok = path.join(dir, 'baixado.bin');
    await gravarComLimite(partes(), 10 * 1024 * 1024, ok);
    assert.equal((await fs.stat(ok)).size, 50 * 64 * 1024);
    const grande = path.join(dir, 'grande.bin');
    await assert.rejects(gravarComLimite(partes(), 1024 * 1024, grande), /ARQUIVO_GRANDE/);
    await assert.rejects(fs.stat(grande)); // apagou o pedaço
  });

  await caso('!toimg parada -> JPEG', async () => {
    const r = await withTemp(async (d) => figurinhaParaMidia(await imagemParaFigurinha(fotoBuf), d));
    assert.equal(r.tipo, 'imagem');
    assert.equal((await sharp(r.buffer).metadata()).format, 'jpeg');
  });

  await caso('!toimg animada -> MP4', async () => {
    const r = await withTemp(async (d) => {
      const fig = await videoParaFigurinha(videoMudo, d, { maxSeg: 3 });
      return figurinhaParaMidia(fig.webp, d);
    });
    assert.equal(r.tipo, 'video');
    assert.equal(r.buffer.subarray(4, 8).toString(), 'ftyp');
    return `${(r.buffer.length / 1024).toFixed(0)} KB`;
  });

  // Figurinha animada feita na mão: quadros de cores diferentes com tempos diferentes.
  const animadaCom = async (cores, delay) => {
    const quadros = await Promise.all(cores.map((c) => sharp({ create: { width: 512, height: 512, channels: 4, background: c } }).png().toBuffer()));
    return sharp(quadros, { join: { animated: true } }).webp({ loop: 0, delay }).toBuffer();
  };

  await caso('!toimg animada de 1 quadro só -> JPEG (não vídeo)', async () => {
    const img = new webpmux.Image();
    await img.load(await animadaCom(['#ff0000', '#00ff00'], [100, 100]));
    img.frames.splice(1, 1); // sobra 1 quadro, ainda marcada como animada
    const webp = await img.save(null);
    assert.ok(isAnimatedWebp(webp), 'o arquivo de teste devia estar marcado como animado');
    const r = await withTemp((d) => figurinhaParaMidia(webp, d));
    assert.equal(r.tipo, 'imagem');
  });

  await caso('!toimg com tempos diferentes por quadro: duração e cores certas', async () => {
    const webp = await animadaCom(['#ff0000', '#00ff00', '#0000ff'], [100, 500, 200]);
    await withTemp(async (d) => {
      const r = await figurinhaParaMidia(webp, d);
      assert.equal(r.tipo, 'video');
      const arq = path.join(d, 'saida.mp4');
      await fs.writeFile(arq, r.buffer);
      const dur = (await probe(arq)).duration;
      assert.ok(Math.abs(dur - 0.8) < 0.1, `duração ${dur}`);
      // em 0,35 s tem que estar no verde (2º quadro, de 0,1 a 0,6 s)
      await ffmpeg(['-ss', '0.35', '-i', arq, '-frames:v', '1', path.join(d, 'q.png')]);
      const { data } = await sharp(path.join(d, 'q.png')).extract({ left: 256, top: 256, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
      assert.ok(data[1] > 180 && data[0] < 80 && data[2] < 80, `pixel ${[...data]}`);
    });
  });
});


// ---------------------------------------------------------------- funções novas
const { tirarFundo } = await import('../src/recorte.js');
const { citacaoPng } = await import('../src/citacao.js');
const { urlMistura, separarEmojis } = await import('../src/emojimix.js');
const { acharLink, linkPermitido, criarBaixadorDeLinks } = await import('../src/links.js');
const { limparNome } = await import('../src/salvas.js');

await (async () => { // funções novas
  // O modelo de tirar fundo (~180 MB) só existe depois que o bot baixou. Sem ele, pula.
  const pastaModelos = process.env.PASTA_MODELOS ?? fileURLToPath(new URL('../dados/modelos', import.meta.url));
  const temModelo = await fs.access(path.join(pastaModelos, 'isnet-general-use.onnx')).then(() => true, () => false);
  if (temModelo) {
    await caso('sem fundo: recorta uma forma num fundo liso e põe contorno branco', async () => {
      const foto = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#3a7bd5' } })
        .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><circle cx="320" cy="240" r="150" fill="#ff5a1f"/><circle cx="270" cy="200" r="25" fill="#fff"/><circle cx="370" cy="200" r="25" fill="#fff"/></svg>') }])
        .jpeg().toBuffer();
      const png = await tirarFundo(foto, { pastaModelos });
      const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
      const px = (x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
      assert.ok(px(1, 1)[3] < 10, 'canto devia ser transparente');
      const meio = px(info.width >> 1, Math.round(info.height * 0.75));
      assert.ok(meio[0] > 200 && meio[2] < 90 && meio[3] > 240, `meio devia ser o laranja: ${meio}`);
    });
  } else {
    console.log('⏭️  sem fundo: modelo ainda não baixado, pulei (ele baixa quando o bot liga)');
  }

  await caso('!quote: figurinha 512 transparente, com emoji e texto que parece HTML', async () => {
    const png = await citacaoPng({ nome: 'Xalam <b>', texto: 'mano 😂 <i>sério</i> & tal', foto: null });
    const m = await sharp(png).metadata();
    assert.equal(m.width, 512);
    assert.equal(m.height, 512);
    assert.ok((await sharp(png).stats()).channels[3].min < 10);
  });

  await caso('emojimix: separa emojis (com tom de pele e bandeira) e acha a combinação', async () => {
    assert.deepEqual(separarEmojis('😂+🔥'), ['😂', '🔥']);
    assert.deepEqual(separarEmojis('👍🏽 ❤️'), ['👍🏽', '❤️']);
    assert.match(urlMistura('😂', '🔥'), /\/u1f602\/u1f602_u1f525\.png$/);
    assert.match(urlMistura('❤', '👍🏽'), /u1f44d_u2764-ufe0f\.png$/); // sem o fe0f e com tom de pele: acha igual
    assert.equal(urlMistura('😂', 'a'), null);
  });

  await caso('links: acha o link e recusa endereço interno', async () => {
    assert.equal(acharLink('olha https://vm.tiktok.com/ZM123/, kkk'), 'https://vm.tiktok.com/ZM123/');
    assert.equal(acharLink('sem link'), null);
    for (const ok of ['https://youtu.be/x', 'https://www.instagram.com/reel/abc/', 'http://x.com/a/status/1']) assert.ok(linkPermitido(ok), ok);
    for (const ruim of ['http://localhost:3000', 'http://127.0.0.1/', 'http://192.168.1.1', 'http://10.0.0.2', 'http://[::1]/', 'file:///C:/x', 'http://intranet/', 'http://172.20.0.1']) {
      assert.ok(!linkPermitido(ruim), ruim);
    }
  });

  await caso('links: se o site não deixa baixar só um pedaço, baixa inteiro; privado vira LINK_PRIVADO', async () => {
    await withTemp(async (d) => {
      // yt-dlp de mentira: falha com --download-sections; sem ele, "baixa" e imprime o caminho.
      const falso = path.join(d, 'falso-ytdlp.mjs');
      await fs.writeFile(falso, `
        import fs from 'node:fs';
        const a = process.argv.slice(2);
        const link = a.at(-1);
        if (link.includes('privado')) { console.error('ERROR: This video is private. Use --cookies'); process.exit(1); }
        if (a.includes('--download-sections')) { console.error('ERROR: sections not supported'); process.exit(1); }
        const saida = a[a.indexOf('-o') + 1].replace('%(ext)s', 'mp4');
        fs.writeFileSync(saida, 'video');
        console.log(saida);
      `);
      const yt = criarBaixadorDeLinks({ bin: [process.execPath, falso], log: { info() {}, error() {} } });
      const r = await yt.baixar('https://exemplo.com/v/1', d, { inicio: 5, duracao: 10 });
      assert.equal(r.recortado, false);
      assert.equal(await fs.readFile(r.arquivo, 'utf8'), 'video');
      await assert.rejects(yt.baixar('https://exemplo.com/privado', d), /LINK_PRIVADO/);
      await assert.rejects(yt.baixar('http://localhost/x', d), /LINK_INVALIDO/);
    });
  });

  await caso('salvas: nome sem acento, minúsculo e com hífen', async () => {
    assert.equal(limparNome('  Bom Dia, Família!! '), 'bom-dia-familia');
    assert.equal(limparNome('🔥🔥'), '');
    assert.equal(limparNome('a'.repeat(50)).length, 30);
  });
})();

console.log(falhas ? `\n${falhas} teste(s) falharam.` : '\nTudo certo.');
process.exitCode = falhas ? 1 : 0;
