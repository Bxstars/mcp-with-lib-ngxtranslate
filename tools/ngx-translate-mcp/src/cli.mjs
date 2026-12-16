#!/usr/bin/env node
// Uso em CI:  node tools/ngx-translate-mcp/src/cli.mjs verificar [--raiz .] [--ignorar-textos-fixos]
import path from 'node:path';
import { carregarConfig } from './config.mjs';
import { relatorio, encontrarTextosFixos } from './nucleo.mjs';

const args = process.argv.slice(2);
const comando = args[0] ?? 'verificar';
const iRaiz = args.indexOf('--raiz');
const raiz = path.resolve(iRaiz >= 0 ? args[iRaiz + 1] : process.cwd());
const cfg = carregarConfig(raiz);

if (comando !== 'verificar') {
  console.error(`Comando desconhecido: ${comando}. Use "verificar".`);
  process.exit(2);
}

const r = relatorio(cfg, { limite: 20 });
const textos = encontrarTextosFixos(cfg, { limite: 20 });
let falhou = false;

console.log(`Idioma base: ${r.idiomaBase} (${r.chavesNoBase} chaves)`);
for (const [idioma, info] of Object.entries(r.porIdioma)) {
  console.log(`- ${idioma}: ${info.faltando.total} faltando, ${info.sobrando.total} sobrando, ${info.igualAoBase.total} iguais ao base`);
  if (info.faltando.total) {
    falhou = true;
    info.faltando.itens.forEach((k) => console.log(`    faltando: ${k}`));
  }
}
if (r.usadasNoCodigoSemTraducao.total) {
  falhou = true;
  console.log(`Chaves usadas no código sem tradução: ${r.usadasNoCodigoSemTraducao.total}`);
  r.usadasNoCodigoSemTraducao.itens.forEach((u) => console.log(`    ${u.chave}  (${u.arquivos.join(', ')})`));
}
console.log(`Possivelmente sem uso: ${r.possivelmenteSemUso.total}`);
console.log(`Textos fixos nos templates: ${textos.totalTextos} em ${textos.totalArquivos} arquivo(s)`);
if (textos.totalTextos && !args.includes('--ignorar-textos-fixos')) {
  falhou = true;
  textos.resumoPorArquivo.slice(0, 20).forEach((a) => console.log(`    ${a.arquivo}: ${a.textos}`));
}
process.exit(falhou ? 1 : 0);
