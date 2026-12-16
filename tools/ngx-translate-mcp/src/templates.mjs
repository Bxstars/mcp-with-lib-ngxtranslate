import fs from 'node:fs';
import path from 'node:path';
import { parseTemplate, TmplAstRecursiveVisitor, tmplAstVisitAll } from '@angular/compiler';

const HAS_LETTER = /\p{L}/u;
const collapse = (s) => s.replace(/\s+/g, ' ').trim();
const stripEntities = (s) => s.replace(/&[#\w]+;/g, ' ');

/**
 * Returns the templates in a file: the whole .html, or each `template: \`...\``
 * of a .ts file, with the offset of each one inside the file.
 */
export function templateBlocks(filePath, content) {
  if (filePath.endsWith('.html')) return [{ source: content, offset: 0 }];
  const blocks = [];
  const re = /\btemplate\s*:\s*`((?:\\[\s\S]|[^`\\])*)`/g;
  for (const m of content.matchAll(re)) {
    blocks.push({ source: m[1], offset: m.index + m[0].indexOf('`') + 1 });
  }
  return blocks;
}

class Collector extends TmplAstRecursiveVisitor {
  constructor(cfg, source, offset) {
    super();
    this.source = source;
    this.offset = offset;
    this.attributes = new Set(cfg.attributes.map((a) => a.toLowerCase()));
    this.ignored = new Set(cfg.ignoreElements.map((a) => a.toLowerCase()));
    this.elements = [];
    this.items = [];
  }

  visitElement(el) {
    if (this.ignored.has(el.name.toLowerCase())) return;
    if (el.attributes.some((a) => a.name === 'ngNonBindable')) return;
    this.collectAttributes(el.attributes, el.name);
    // <span translate>KEY</span> or [translate]="..." already use the directive.
    const usesDirective =
      el.attributes.some((a) => a.name === 'translate') || el.inputs.some((i) => i.name === 'translate');
    if (usesDirective) return;
    this.elements.push(el.name);
    super.visitElement(el);
    this.elements.pop();
  }

  visitTemplate(t) {
    // For <div *ngIf> the Template repeats the element's attributes; only look at <ng-template>.
    if (t.tagName === 'ng-template') this.collectAttributes(t.attributes, 'ng-template');
    super.visitTemplate(t);
  }

  collectAttributes(attrs, element) {
    for (const a of attrs) {
      if (!this.attributes.has(a.name.toLowerCase())) continue;
      if (!a.value || !HAS_LETTER.test(stripEntities(a.value))) continue;
      this.items.push({
        type: 'attribute', attribute: a.name, text: collapse(a.value),
        start: a.sourceSpan.start.offset + this.offset, end: a.sourceSpan.end.offset + this.offset, element,
      });
    }
  }

  visitText(t) {
    this.addText(t, 'text');
  }

  visitBoundText(t) {
    this.addText(t, 'interpolation');
  }

  addText(node, type) {
    const raw = this.source.slice(node.sourceSpan.start.offset, node.sourceSpan.end.offset);
    const staticPart = type === 'interpolation' ? raw.replace(/\{\{[\s\S]*?\}\}/g, ' ') : raw;
    if (!HAS_LETTER.test(stripEntities(staticPart))) return;
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    const start = node.sourceSpan.start.offset + lead + this.offset;
    const item = { type, text: collapse(trimmed), start, end: start + trimmed.length, element: this.elements.at(-1) ?? null };
    if (type === 'interpolation') {
      item.expressions = [...trimmed.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1].trim());
    }
    this.items.push(item);
  }
}

export function analyzeFile(cfg, filePath, content = fs.readFileSync(filePath, 'utf8')) {
  const items = [];
  const errors = [];
  for (const { source, offset } of templateBlocks(filePath, content)) {
    const r = parseTemplate(source, filePath, { preserveWhitespaces: true });
    if (r.errors?.length) errors.push(...r.errors.map((e) => e.msg));
    const collector = new Collector(cfg, source, offset);
    tmplAstVisitAll(collector, r.nodes);
    items.push(...collector.items);
  }
  for (const item of items) {
    const before = content.slice(0, item.start);
    item.line = before.split('\n').length;
    item.column = item.start - before.lastIndexOf('\n');
  }
  return { items: items.sort((a, b) => a.start - b.start), errors };
}

/** Builds the snippet that replaces a hardcoded text. */
export function replacementFor(item, key, params) {
  const p = params && Object.keys(params).length
    ? `: { ${Object.entries(params).map(([k, v]) => `${k}: ${v}`).join(', ')} }`
    : '';
  if (item.type === 'attribute') return `[${item.attribute}]="'${key}' | translate${p}"`;
  return `{{ '${key}' | translate${p} }}`;
}

/**
 * Applies replacements to a file. Each replacement matches by text (whitespace ignored)
 * and, optionally, by attribute. Repeated texts in the file are all replaced.
 */
export function applyReplacements(cfg, filePath, replacements) {
  const content = fs.readFileSync(filePath, 'utf8');
  const { items } = analyzeFile(cfg, filePath, content);
  const edits = [];
  const results = [];
  for (const r of replacements) {
    const target = collapse(r.text);
    const matches = items.filter(
      (i) => i.text === target && (r.attribute ? i.attribute === r.attribute : true) && !edits.some((e) => e.item === i)
    );
    if (!matches.length) {
      results.push({ key: r.key, text: r.text, ok: false, reason: 'text not found as hardcoded text in this file' });
      continue;
    }
    for (const item of matches) edits.push({ item, snippet: replacementFor(item, r.key, r.params) });
    results.push({ key: r.key, text: r.text, ok: true, occurrences: matches.length, lines: matches.map((m) => m.line) });
  }

  let updated = content;
  for (const { item, snippet } of edits.sort((a, b) => b.item.start - a.item.start)) {
    updated = updated.slice(0, item.start) + snippet + updated.slice(item.end);
  }

  // Make sure the template is still valid before writing.
  const errorsAfter = [];
  for (const { source } of templateBlocks(filePath, updated)) {
    const r = parseTemplate(source, filePath, { preserveWhitespaces: true });
    if (r.errors?.length) errorsAfter.push(...r.errors.map((e) => e.msg));
  }
  const errorsBefore = analyzeFile(cfg, filePath, content).errors.length;
  if (errorsAfter.length > errorsBefore) {
    return { written: false, results, errors: errorsAfter };
  }
  if (edits.length) fs.writeFileSync(filePath, updated);

  const imports = edits.length && cfg.fixImports ? ensureTranslatePipe(cfg, filePath) : null;
  return { written: edits.length > 0, results, imports };
}

/** Makes sure the component that owns the template imports TranslatePipe. */
export function ensureTranslatePipe(cfg, templatePath) {
  const ts = templatePath.endsWith('.ts') ? templatePath : templatePath.replace(/\.html$/, '.ts');
  const rel = path.relative(cfg.root, ts);
  if (!fs.existsSync(ts)) return { file: rel, action: 'warning', message: 'Component .ts file not found; check that it imports TranslatePipe.' };
  let code = fs.readFileSync(ts, 'utf8');
  if (/\bTranslatePipe\b|\bTranslateModule\b/.test(code)) return { file: rel, action: 'none' };

  const standalone = /standalone\s*:\s*true/.test(code) || (cfg.angularMajor >= 19 && !/standalone\s*:\s*false/.test(code));
  if (!standalone) {
    return { file: rel, action: 'warning', message: 'Component is declared in an NgModule: check that the module imports TranslateModule (or TranslatePipe).' };
  }
  const idx = code.indexOf('@Component(');
  if (idx < 0 || code.indexOf('@Component(', idx + 1) >= 0) {
    return { file: rel, action: 'warning', message: 'Could not find a single @Component; add TranslatePipe to its imports by hand.' };
  }
  const importsRe = /imports\s*:\s*\[/g;
  importsRe.lastIndex = idx;
  const m = importsRe.exec(code);
  if (m) {
    const pos = m.index + m[0].length;
    const empty = /^\s*\]/.test(code.slice(pos));
    code = code.slice(0, pos) + (empty ? 'TranslatePipe' : 'TranslatePipe, ') + code.slice(pos);
  } else {
    const open = code.indexOf('{', idx) + 1;
    code = code.slice(0, open) + '\n  imports: [TranslatePipe],' + code.slice(open);
  }
  const existing = code.match(/import\s*\{([^}]*)\}\s*from\s*['"]@ngx-translate\/core['"]/);
  if (existing) {
    code = code.replace(existing[0], existing[0].replace(/\{\s*/, '{ TranslatePipe, '));
  } else {
    const all = [...code.matchAll(/^import[\s\S]*?;/gm)];
    const line = "import { TranslatePipe } from '@ngx-translate/core';";
    if (all.length) {
      const pos = all.at(-1).index + all.at(-1)[0].length;
      code = code.slice(0, pos) + '\n' + line + code.slice(pos);
    } else {
      code = line + '\n' + code;
    }
  }
  fs.writeFileSync(ts, code);
  return { file: rel, action: 'TranslatePipe added to imports' };
}
