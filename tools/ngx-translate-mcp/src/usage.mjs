import fs from 'node:fs';
import path from 'node:path';
import { listFiles } from './config.mjs';

const K = `([A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*)`;
const PATTERNS = [
  new RegExp(`['"]${K}['"]\\s*\\|\\s*translate\\b`, 'g'), // 'A.B' | translate
  new RegExp(`\\btranslate\\s*=\\s*["']${K}["']`, 'g'), // translate="A.B"
  new RegExp(`\\[translate\\]\\s*=\\s*"'${K}'"`, 'g'), // [translate]="'A.B'"
  new RegExp(`\\b\\w*[tT]ranslate\\w*\\s*\\.\\s*(?:get|instant|stream)\\(\\s*\\[?\\s*['"]${K}['"]`, 'g'),
  new RegExp(`\\b(?:_|marker)\\(\\s*['"]${K}['"]`, 'g'), // _('A.B') / marker('A.B')
];
// 'STATUS.' + value  or  `STATUS.${value}`: prefix used dynamically
const DYNAMIC = [/['"]([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.)['"]\s*\+/g, /`([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.)\$\{/g];

/** Scans .ts and .html files and returns the keys used and the dynamic prefixes. */
export function scanUsage(cfg) {
  const used = new Map();
  const prefixes = new Set();
  for (const file of listFiles(cfg, cfg.sourceDirAbs, ['.ts', '.html'])) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(cfg.root, file);
    for (const re of PATTERNS) {
      for (const m of content.matchAll(re)) {
        if (!used.has(m[1])) used.set(m[1], new Set());
        used.get(m[1]).add(rel);
      }
    }
    for (const re of DYNAMIC) for (const m of content.matchAll(re)) prefixes.add(m[1]);
  }
  return { used, prefixes };
}

/**
 * Replaces, in the code files, literals 'from' / 'from.X' with 'to' / 'to.X'.
 * Only literals that were existing keys are touched (plain strings are left alone).
 */
export function renameInCode(cfg, from, to, existingKeys) {
  const changed = [];
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(['"\`])${esc}((?:\\.[A-Za-z0-9_-]+)*\\.?)\\1`, 'g');
  for (const file of listFiles(cfg, cfg.sourceDirAbs, ['.ts', '.html'])) {
    const content = fs.readFileSync(file, 'utf8');
    let n = 0;
    const updated = content.replace(re, (m, quote, rest) => {
      const isDynamicPrefix = rest.endsWith('.');
      if (!existingKeys.has(from + rest) && !isDynamicPrefix) return m;
      n++;
      return `${quote}${to}${rest}${quote}`;
    });
    if (n) {
      fs.writeFileSync(file, updated);
      changed.push({ file: path.relative(cfg.root, file), replacements: n });
    }
  }
  return changed;
}
