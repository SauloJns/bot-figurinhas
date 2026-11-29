/**
 * Fila única (uma conversão por vez) com limite por pessoa e limite geral.
 * Segurar o ritmo das respostas é a principal proteção contra bloqueio:
 * o bot nunca dispara um monte de mensagens de uma vez.
 */
export class Fila {
  constructor({ porPessoaPorMinuto = 4, globalPorMinuto = 15, filaMaxima = 8 } = {}, agora = () => Date.now()) {
    this.lim = { porPessoaPorMinuto, globalPorMinuto, filaMaxima };
    this.agora = agora;
    this.historico = new Map(); // pessoa -> [timestamps]
    this.global = [];
    this.pendentes = new Map(); // pessoa -> quantidade na fila
    this.tarefas = [];
    this.rodando = false;
    this.avisados = new Map(); // pessoa -> até quando não avisar de novo
  }

  #limpar(lista) {
    const corte = this.agora() - 60_000;
    while (lista.length && lista[0] < corte) lista.shift();
    return lista;
  }

  /** Diz se a pessoa pode pedir agora: 'ok' | 'pessoa' | 'global' | 'cheia' | 'ocupado'. */
  verificar(pessoa) {
    if (this.pendentes.get(pessoa)) return 'ocupado';
    if (this.tarefas.length >= this.lim.filaMaxima) return 'cheia';
    const minha = this.#limpar(this.historico.get(pessoa) ?? []);
    if (minha.length >= this.lim.porPessoaPorMinuto) return 'pessoa';
    if (this.#limpar(this.global).length >= this.lim.globalPorMinuto) return 'global';
    return 'ok';
  }

  /** true só na primeira vez dentro de 60 s (para não responder a quem fica spamando). */
  deveAvisar(pessoa) {
    const ate = this.avisados.get(pessoa) ?? 0;
    if (this.agora() < ate) return false;
    this.avisados.set(pessoa, this.agora() + 60_000);
    return true;
  }

  /** Coloca a tarefa na fila. Chame `verificar` antes. */
  adicionar(pessoa, fn) {
    const t = this.agora();
    const minha = this.historico.get(pessoa) ?? [];
    minha.push(t);
    this.historico.set(pessoa, minha);
    this.global.push(t);
    this.pendentes.set(pessoa, (this.pendentes.get(pessoa) ?? 0) + 1);
    return new Promise((resolve, reject) => {
      this.tarefas.push({ pessoa, fn, resolve, reject });
      this.#proxima();
    });
  }

  get tamanho() {
    return this.tarefas.length + (this.rodando ? 1 : 0);
  }

  async #proxima() {
    if (this.rodando) return;
    const tarefa = this.tarefas.shift();
    if (!tarefa) return;
    this.rodando = true;
    try {
      tarefa.resolve(await tarefa.fn());
    } catch (err) {
      tarefa.reject(err);
    } finally {
      const n = (this.pendentes.get(tarefa.pessoa) ?? 1) - 1;
      if (n > 0) this.pendentes.set(tarefa.pessoa, n);
      else this.pendentes.delete(tarefa.pessoa);
      this.rodando = false;
      this.#proxima();
    }
  }
}
