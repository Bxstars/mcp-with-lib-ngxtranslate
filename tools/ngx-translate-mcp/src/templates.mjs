import fs from 'node:fs';
import path from 'node:path';
import { parseTemplate, TmplAstRecursiveVisitor, tmplAstVisitAll } from '@angular/compiler';

const TEM_LETRA = /\p{L}/u;
const colapsar = (s) => s.replace(/\s+/g, ' ').trim();
const semEntidades = (s) => s.replace(/&[#\w]+;/g, ' ');

/**
 * Devolve os templates de um arquivo: o .html inteiro, ou cada `template: \`...\``
 * de um .ts, com o deslocamento de cada um dentro do arquivo.
 */
export function blocosDeTemplate(caminho, conteudo) {
  if (caminho.endsWith('.html')) return [{ fonte: conteudo, deslocamento: 0 }];
  const blocos = [];
  const re = /\btemplate\s*:\s*`((?:\\[\s\S]|[^`\\])*)`/g;
  for (const m of conteudo.matchAll(re)) {
    blocos.push({ fonte: m[1], deslocamento: m.index + m[0].indexOf('`') + 1 });
  }
  return blocos;
}

class Coletor extends TmplAstRecursiveVisitor {
  constructor(cfg, fonte, deslocamento) {
    super();
    this.fonte = fonte;
    this.deslocamento = deslocamento;
    this.atributos = new Set(cfg.atributos.map((a) => a.toLowerCase()));
    this.ignorar = new Set(cfg.ignorarElementos.map((a) => a.toLowerCase()));
    this.elementos = [];
    this.itens = [];
  }

  visitElement(el) {
    if (this.ignorar.has(el.name.toLowerCase())) return;
    if (el.attributes.some((a) => a.name === 'ngNonBindable')) return;
    this.coletarAtributos(el.attributes, el.name);
    // <span translate>CHAVE</span> ou [translate]="..." já usam a diretiva.
    const usaDiretiva =
      el.attributes.some((a) => a.name === 'translate') || el.inputs.some((i) => i.name === 'translate');
    if (usaDiretiva) return;
    this.elementos.push(el.name);
    super.visitElement(el);
    this.elementos.pop();
  }

  visitTemplate(t) {
    // Em <div *ngIf> o Template repete os atributos do elemento; só olhamos <ng-template>.
    if (t.tagName === 'ng-template') this.coletarAtributos(t.attributes, 'ng-template');
    super.visitTemplate(t);
  }

  coletarAtributos(attrs, elemento) {
    for (const a of attrs) {
      if (!this.atributos.has(a.name.toLowerCase())) continue;
      if (!a.value || !TEM_LETRA.test(semEntidades(a.value))) continue;
      const inicio = a.sourceSpan.start.offset;
      const fim = a.sourceSpan.end.offset;
      this.itens.push({
        tipo: 'atributo', atributo: a.name, texto: colapsar(a.value),
        inicio: inicio + this.deslocamento, fim: fim + this.deslocamento, elemento,
      });
    }
  }

  visitText(t) {
    this.registrarTexto(t, 'texto');
  }

  visitBoundText(t) {
    this.registrarTexto(t, 'interpolacao');
  }

  registrarTexto(no, tipo) {
    const bruto = this.fonte.slice(no.sourceSpan.start.offset, no.sourceSpan.end.offset);
    const estatico = tipo === 'interpolacao' ? bruto.replace(/\{\{[\s\S]*?\}\}/g, ' ') : bruto;
    if (!TEM_LETRA.test(semEntidades(estatico))) return;
    const recuo = bruto.length - bruto.trimStart().length;
    const aparado = bruto.trim();
    const inicio = no.sourceSpan.start.offset + recuo + this.deslocamento;
    const item = {
      tipo, texto: colapsar(aparado), inicio, fim: inicio + aparado.length,
      elemento: this.elementos.at(-1) ?? null,
    };
    if (tipo === 'interpolacao') {
      item.expressoes = [...aparado.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1].trim());
    }
    this.itens.push(item);
  }
}

export function analisarArquivo(cfg, caminho, conteudo = fs.readFileSync(caminho, 'utf8')) {
  const itens = [];
  const erros = [];
  for (const { fonte, deslocamento } of blocosDeTemplate(caminho, conteudo)) {
    const r = parseTemplate(fonte, caminho, { preserveWhitespaces: true });
    if (r.errors?.length) erros.push(...r.errors.map((e) => e.msg));
    const coletor = new Coletor(cfg, fonte, deslocamento);
    tmplAstVisitAll(coletor, r.nodes);
    itens.push(...coletor.itens);
  }
  for (const item of itens) {
    const antes = conteudo.slice(0, item.inicio);
    item.linha = antes.split('\n').length;
    item.coluna = item.inicio - antes.lastIndexOf('\n');
  }
  return { itens: itens.sort((a, b) => a.inicio - b.inicio), erros };
}

/** Monta o trecho que substitui um texto fixo. */
export function trechoNovo(item, chave, params) {
  const p = params && Object.keys(params).length
    ? `: { ${Object.entries(params).map(([k, v]) => `${k}: ${v}`).join(', ')} }`
    : '';
  if (item.tipo === 'atributo') return `[${item.atributo}]="'${chave}' | translate${p}"`;
  return `{{ '${chave}' | translate${p} }}`;
}

/**
 * Aplica substituições num arquivo. Cada substituição casa pelo texto (espaços ignorados)
 * e, opcionalmente, pelo atributo. Textos repetidos no arquivo são todos trocados.
 */
export function aplicarSubstituicoes(cfg, caminho, substituicoes) {
  const conteudo = fs.readFileSync(caminho, 'utf8');
  const { itens } = analisarArquivo(cfg, caminho, conteudo);
  const edicoes = [];
  const resultado = [];
  for (const s of substituicoes) {
    const alvo = colapsar(s.texto);
    const achados = itens.filter(
      (i) => i.texto === alvo && (s.atributo ? i.atributo === s.atributo : true) && !edicoes.some((e) => e.item === i)
    );
    if (!achados.length) {
      resultado.push({ chave: s.chave, texto: s.texto, ok: false, motivo: 'texto não encontrado como texto fixo neste arquivo' });
      continue;
    }
    for (const item of achados) edicoes.push({ item, novo: trechoNovo(item, s.chave, s.params) });
    resultado.push({ chave: s.chave, texto: s.texto, ok: true, ocorrencias: achados.length, linhas: achados.map((a) => a.linha) });
  }

  let novo = conteudo;
  for (const { item, novo: trecho } of edicoes.sort((a, b) => b.item.inicio - a.item.inicio)) {
    novo = novo.slice(0, item.inicio) + trecho + novo.slice(item.fim);
  }

  // Confere se o template continua válido antes de gravar.
  const errosDepois = [];
  for (const { fonte } of blocosDeTemplate(caminho, novo)) {
    const r = parseTemplate(fonte, caminho, { preserveWhitespaces: true });
    if (r.errors?.length) errosDepois.push(...r.errors.map((e) => e.msg));
  }
  const errosAntes = analisarArquivo(cfg, caminho, conteudo).erros.length;
  if (errosDepois.length > errosAntes) {
    return { gravado: false, resultado, erros: errosDepois };
  }
  if (edicoes.length) fs.writeFileSync(caminho, novo);

  const imports = edicoes.length && cfg.ajustarImports ? garantirTranslatePipe(cfg, caminho) : null;
  return { gravado: edicoes.length > 0, resultado, imports };
}

/** Garante que o componente dono do template importa TranslatePipe. */
export function garantirTranslatePipe(cfg, caminhoTemplate) {
  const ts = caminhoTemplate.endsWith('.ts') ? caminhoTemplate : caminhoTemplate.replace(/\.html$/, '.ts');
  const rel = path.relative(cfg.raiz, ts);
  if (!fs.existsSync(ts)) return { arquivo: rel, acao: 'aviso', mensagem: 'Componente .ts não encontrado; confira se ele importa TranslatePipe.' };
  let codigo = fs.readFileSync(ts, 'utf8');
  if (/\bTranslatePipe\b|\bTranslateModule\b/.test(codigo)) return { arquivo: rel, acao: 'nenhuma' };

  const standalone = /standalone\s*:\s*true/.test(codigo) || (cfg.versaoAngular >= 19 && !/standalone\s*:\s*false/.test(codigo));
  if (!standalone) {
    return { arquivo: rel, acao: 'aviso', mensagem: 'Componente declarado em NgModule: confira se o módulo importa TranslateModule (ou TranslatePipe).' };
  }
  const idx = codigo.indexOf('@Component(');
  if (idx < 0 || codigo.indexOf('@Component(', idx + 1) >= 0) {
    return { arquivo: rel, acao: 'aviso', mensagem: 'Não consegui localizar um único @Component; adicione TranslatePipe aos imports manualmente.' };
  }
  const trechoImports = /imports\s*:\s*\[/g;
  trechoImports.lastIndex = idx;
  const m = trechoImports.exec(codigo);
  if (m) {
    const pos = m.index + m[0].length;
    const vazio = /^\s*\]/.test(codigo.slice(pos));
    codigo = codigo.slice(0, pos) + (vazio ? 'TranslatePipe' : 'TranslatePipe, ') + codigo.slice(pos);
  } else {
    const abre = codigo.indexOf('{', idx) + 1;
    codigo = codigo.slice(0, abre) + '\n  imports: [TranslatePipe],' + codigo.slice(abre);
  }
  const importExistente = codigo.match(/import\s*\{([^}]*)\}\s*from\s*['"]@ngx-translate\/core['"]/);
  if (importExistente) {
    codigo = codigo.replace(importExistente[0], importExistente[0].replace(/\{\s*/, '{ TranslatePipe, '));
  } else {
    const ultimos = [...codigo.matchAll(/^import[\s\S]*?;/gm)];
    const linha = "import { TranslatePipe } from '@ngx-translate/core';";
    if (ultimos.length) {
      const pos = ultimos.at(-1).index + ultimos.at(-1)[0].length;
      codigo = codigo.slice(0, pos) + '\n' + linha + codigo.slice(pos);
    } else {
      codigo = linha + '\n' + codigo;
    }
  }
  fs.writeFileSync(ts, codigo);
  return { arquivo: rel, acao: 'TranslatePipe adicionado aos imports' };
}
