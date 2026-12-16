import fs from 'node:fs';
import path from 'node:path';
import { listarArquivos } from './config.mjs';

const C = `([A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*)`;
const PADROES = [
  new RegExp(`['"]${C}['"]\\s*\\|\\s*translate\\b`, 'g'), // 'A.B' | translate
  new RegExp(`\\btranslate\\s*=\\s*["']${C}["']`, 'g'), // translate="A.B"
  new RegExp(`\\[translate\\]\\s*=\\s*"'${C}'"`, 'g'), // [translate]="'A.B'"
  new RegExp(`\\b\\w*[tT]ranslate\\w*\\s*\\.\\s*(?:get|instant|stream)\\(\\s*\\[?\\s*['"]${C}['"]`, 'g'),
  new RegExp(`\\b(?:_|marker)\\(\\s*['"]${C}['"]`, 'g'), // _('A.B') / marker('A.B')
];
// 'STATUS.' + valor  ou  `STATUS.${valor}` : prefixo usado de forma dinâmica
const DINAMICO = [/['"]([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.)['"]\s*\+/g, /`([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.)\$\{/g];

/** Varre .ts e .html e devolve as chaves usadas e os prefixos dinâmicos. */
export function varrerUso(cfg) {
  const usadas = new Map();
  const prefixos = new Set();
  for (const arq of listarArquivos(cfg, cfg.pastaCodigoAbs, ['.ts', '.html'])) {
    const conteudo = fs.readFileSync(arq, 'utf8');
    const rel = path.relative(cfg.raiz, arq);
    for (const re of PADROES) {
      for (const m of conteudo.matchAll(re)) {
        if (!usadas.has(m[1])) usadas.set(m[1], new Set());
        usadas.get(m[1]).add(rel);
      }
    }
    for (const re of DINAMICO) for (const m of conteudo.matchAll(re)) prefixos.add(m[1]);
  }
  return { usadas, prefixos };
}

/**
 * Troca, nos arquivos de código, literais 'de' / 'de.X' por 'para' / 'para.X'.
 * Só troca literais que eram chaves existentes (evita mexer em strings comuns).
 */
export function renomearNoCodigo(cfg, de, para, chavesExistentes) {
  const alterados = [];
  const esc = de.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(['"\`])${esc}((?:\\.[A-Za-z0-9_-]+)*\\.?)\\1`, 'g');
  for (const arq of listarArquivos(cfg, cfg.pastaCodigoAbs, ['.ts', '.html'])) {
    const conteudo = fs.readFileSync(arq, 'utf8');
    let n = 0;
    const novo = conteudo.replace(re, (m, aspas, resto) => {
      const chave = de + resto;
      const ehPrefixoDinamico = resto.endsWith('.');
      if (!chavesExistentes.has(chave) && !ehPrefixoDinamico) return m;
      n++;
      return `${aspas}${para}${resto}${aspas}`;
    });
    if (n) {
      fs.writeFileSync(arq, novo);
      alterados.push({ arquivo: path.relative(cfg.raiz, arq), trocas: n });
    }
  }
  return alterados;
}
