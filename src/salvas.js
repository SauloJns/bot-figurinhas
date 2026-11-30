// Figurinhas salvas: !salvar nome (respondendo uma figurinha) e depois !f nome manda ela.
// Cada pessoa tem a sua coleção, em dados/salvas/<pessoa>/<nome>.webp.
import fsp from 'node:fs/promises';
import path from 'node:path';

export const MAX_POR_PESSOA = 200;

/** "Bom Dia!!" -> "bom-dia" (sem acento, minúsculo, até 30 letras). */
export function limparNome(nome) {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '');
}

export function criarSalvas(pasta) {
  const pastaDe = (dono) => path.join(pasta, String(dono).replace(/[^\w.-]/g, '_'));

  async function listar(dono) {
    try {
      return (await fsp.readdir(pastaDe(dono)))
        .filter((f) => f.endsWith('.webp'))
        .map((f) => f.slice(0, -5))
        .sort();
    } catch {
      return [];
    }
  }

  return {
    listar,

    /** Salva (ou troca) a figurinha. Devolve o nome usado, ou lança CHEIO / NOME_RUIM. */
    async salvar(dono, nome, webp) {
      const n = limparNome(nome);
      if (!n) throw new Error('NOME_RUIM');
      const atuais = await listar(dono);
      if (!atuais.includes(n) && atuais.length >= MAX_POR_PESSOA) throw new Error('CHEIO');
      await fsp.mkdir(pastaDe(dono), { recursive: true });
      await fsp.writeFile(path.join(pastaDe(dono), `${n}.webp`), webp);
      return n;
    },

    async pegar(dono, nome) {
      const n = limparNome(nome);
      if (!n) return null;
      try {
        return await fsp.readFile(path.join(pastaDe(dono), `${n}.webp`));
      } catch {
        return null;
      }
    },

    async apagar(dono, nome) {
      const n = limparNome(nome);
      if (!n) return false;
      try {
        await fsp.unlink(path.join(pastaDe(dono), `${n}.webp`));
        return true;
      } catch {
        return false;
      }
    },
  };
}
