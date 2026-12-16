import fs from 'node:fs';
import path from 'node:path';

export const REGEX_CHAVE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

const eObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Lê e grava os arquivos <idioma>.json da pasta de traduções. */
export class Traducoes {
  constructor(cfg) {
    this.cfg = cfg;
    this.arquivos = new Map();
    this.carregar();
  }

  carregar() {
    this.arquivos.clear();
    const dir = this.cfg.pastaTraducoesAbs;
    for (const nome of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const caminho = path.join(dir, nome);
      const bruto = fs.readFileSync(caminho, 'utf8');
      const dados = bruto.trim() ? JSON.parse(bruto) : {};
      const indent = bruto.match(/\n([ \t]+)"/)?.[1] ?? '  ';
      const valores = Object.values(dados);
      const plana =
        this.cfg.estrutura === 'plana' ||
        (this.cfg.estrutura === 'auto' &&
          Object.keys(dados).some((k) => k.includes('.')) &&
          !valores.some(eObjeto));
      this.arquivos.set(nome.replace(/\.json$/, ''), {
        caminho, dados, indent, plana, finalComNovaLinha: bruto.endsWith('\n'), alterado: false,
      });
    }
    if (this.arquivos.size === 0) {
      throw new Error(`Nenhum arquivo .json em ${this.cfg.pastaTraducoes}`);
    }
    const pedido = this.cfg.idiomaBase;
    if (pedido && !this.arquivos.has(pedido)) {
      throw new Error(`idiomaBase "${pedido}" não existe em ${this.cfg.pastaTraducoes}`);
    }
    this.base = pedido || ['pt-BR', 'pt', 'en'].find((l) => this.arquivos.has(l)) || [...this.arquivos.keys()][0];
  }

  idiomas() {
    return [...this.arquivos.keys()];
  }

  /** Map chave -> valor, com chaves em notação de ponto. */
  plano(idioma) {
    const arq = this.arquivos.get(idioma);
    const saida = new Map();
    const andar = (obj, prefixo) => {
      for (const [k, v] of Object.entries(obj)) {
        const chave = prefixo ? `${prefixo}.${k}` : k;
        if (eObjeto(v)) andar(v, chave);
        else saida.set(chave, v);
      }
    };
    andar(arq.dados, '');
    return saida;
  }

  obter(idioma, chave) {
    const arq = this.arquivos.get(idioma);
    if (arq.plana) return arq.dados[chave];
    let atual = arq.dados;
    for (const parte of chave.split('.')) {
      if (!eObjeto(atual) || !(parte in atual)) return undefined;
      atual = atual[parte];
    }
    return atual;
  }

  definir(idioma, chave, valor) {
    const arq = this.arquivos.get(idioma);
    if (!arq) throw new Error(`Idioma desconhecido: ${idioma}`);
    if (arq.plana) {
      arq.dados[chave] = valor;
    } else {
      const partes = chave.split('.');
      let atual = arq.dados;
      partes.slice(0, -1).forEach((parte, i) => {
        if (!(parte in atual)) atual[parte] = {};
        else if (!eObjeto(atual[parte])) {
          throw new Error(
            `Conflito em ${idioma}: "${partes.slice(0, i + 1).join('.')}" já é um texto e não pode conter "${chave}".`
          );
        }
        atual = atual[parte];
      });
      const ultima = partes.at(-1);
      if (eObjeto(atual[ultima])) {
        throw new Error(`Conflito em ${idioma}: "${chave}" já é um grupo de chaves, não um texto.`);
      }
      atual[ultima] = valor;
    }
    arq.alterado = true;
  }

  /** Remove uma chave (ou um grupo inteiro) e devolve o que foi removido. */
  remover(idioma, chave) {
    const arq = this.arquivos.get(idioma);
    if (arq.plana) {
      const removidos = {};
      for (const k of Object.keys(arq.dados)) {
        if (k === chave || k.startsWith(chave + '.')) {
          removidos[k] = arq.dados[k];
          delete arq.dados[k];
        }
      }
      if (Object.keys(removidos).length) arq.alterado = true;
      return Object.keys(removidos).length ? removidos : undefined;
    }
    const partes = chave.split('.');
    const caminho = [arq.dados];
    for (const parte of partes.slice(0, -1)) {
      const prox = caminho.at(-1)[parte];
      if (!eObjeto(prox)) return undefined;
      caminho.push(prox);
    }
    const pai = caminho.at(-1);
    const ultima = partes.at(-1);
    if (!(ultima in pai)) return undefined;
    const removido = pai[ultima];
    delete pai[ultima];
    // Limpa grupos que ficaram vazios.
    for (let i = caminho.length - 1; i > 0; i--) {
      if (Object.keys(caminho[i]).length === 0) delete caminho[i - 1][partes[i - 1]];
      else break;
    }
    arq.alterado = true;
    return removido;
  }

  salvar() {
    const salvos = [];
    for (const [idioma, arq] of this.arquivos) {
      if (!arq.alterado) continue;
      const dados = this.cfg.ordenarChaves ? ordenar(arq.dados) : arq.dados;
      fs.writeFileSync(arq.caminho, JSON.stringify(dados, null, arq.indent) + (arq.finalComNovaLinha ? '\n' : ''));
      arq.alterado = false;
      salvos.push(idioma);
    }
    return salvos;
  }
}

function ordenar(obj) {
  if (!eObjeto(obj)) return obj;
  return Object.fromEntries(
    Object.keys(obj).sort((a, b) => a.localeCompare(b)).map((k) => [k, ordenar(obj[k])])
  );
}

export const normalizar = (s) =>
  String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
