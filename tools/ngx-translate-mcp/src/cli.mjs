#!/usr/bin/env node
// CI usage:  node tools/ngx-translate-mcp/src/cli.mjs check [--root .] [--ignore-hardcoded]
import { loadConfig, rootFromArgs } from './config.mjs';
import { report, findHardcodedTexts } from './core.mjs';

const args = process.argv.slice(2);
const command = args[0] && !args[0].startsWith('--') ? args[0] : 'check';
// "verificar" and "--ignorar-textos-fixos" are the older Portuguese names, still accepted.
if (command !== 'check' && command !== 'verificar') {
  console.error(`Unknown command: ${command}. Use "check".`);
  process.exit(2);
}
const ignoreHardcoded = args.includes('--ignore-hardcoded') || args.includes('--ignorar-textos-fixos');

let cfg;
try {
  cfg = loadConfig(rootFromArgs(args));
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(2);
}

const r = report(cfg, { limit: 20 });
const hardcoded = findHardcodedTexts(cfg, { limit: 20 });
let failed = false;

console.log(`Base language: ${r.baseLanguage} (${r.baseKeys} keys)`);
for (const [language, info] of Object.entries(r.byLanguage)) {
  console.log(`- ${language}: ${info.missing.total} missing, ${info.extra.total} extra, ${info.sameAsBase.total} same as base`);
  if (info.missing.total) {
    failed = true;
    info.missing.items.forEach((k) => console.log(`    missing: ${k}`));
  }
}
if (r.usedInCodeWithoutTranslation.total) {
  failed = true;
  console.log(`Keys used in code without translation: ${r.usedInCodeWithoutTranslation.total}`);
  r.usedInCodeWithoutTranslation.items.forEach((u) => console.log(`    ${u.key}  (${u.files.join(', ')})`));
}
console.log(`Possibly unused: ${r.possiblyUnused.total}`);
console.log(`Hardcoded texts in templates: ${hardcoded.totalTexts} in ${hardcoded.totalFiles} file(s)`);
if (hardcoded.totalTexts && !ignoreHardcoded) {
  failed = true;
  hardcoded.summaryByFile.slice(0, 20).forEach((f) => console.log(`    ${f.file}: ${f.texts}`));
}
process.exit(failed ? 1 : 0);
