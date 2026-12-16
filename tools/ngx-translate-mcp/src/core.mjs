import fs from 'node:fs';
import path from 'node:path';
import { listFiles, resolveInsideRoot } from './config.mjs';
import { Translations, KEY_PATTERN, normalize } from './translations.mjs';
import { analyzeFile, applyReplacements } from './templates.mjs';
import { scanUsage, renameInCode } from './usage.mjs';

const rel = (cfg, p) => path.relative(cfg.root, p).split(path.sep).join('/');

export function listLanguages(cfg) {
  const t = new Translations(cfg);
  return {
    root: cfg.root,
    translationsDir: cfg.translationsDir,
    sourceDir: cfg.sourceDir,
    baseLanguage: t.base,
    languages: t.languages().map((l) => ({
      language: l,
      keys: t.flatten(l).size,
      structure: t.files.get(l).flat ? 'flat' : 'nested',
    })),
    topLevelGroups: [...new Set([...t.flatten(t.base).keys()].map((k) => k.split('.')[0]))].slice(0, 80),
  };
}

export function searchKeys(cfg, { term, limit = 30 }) {
  const t = new Translations(cfg);
  const target = normalize(term);
  const flats = Object.fromEntries(t.languages().map((l) => [l, t.flatten(l)]));
  const all = new Set(Object.values(flats).flatMap((f) => [...f.keys()]));
  const found = [];
  for (const key of all) {
    const values = Object.fromEntries(t.languages().map((l) => [l, flats[l].get(key) ?? null]));
    const hit = normalize(key).includes(target) || Object.values(values).some((v) => v != null && normalize(v).includes(target));
    if (hit) found.push({ key, values });
  }
  return { total: found.length, results: found.slice(0, limit) };
}

export function findHardcodedTexts(cfg, { path: target, limit = 200 }) {
  const t = new Translations(cfg);
  const index = new Map();
  for (const [k, v] of t.flatten(t.base)) {
    if (typeof v !== 'string') continue;
    const n = normalize(v);
    if (!index.has(n)) index.set(n, []);
    index.get(n).push(k);
  }
  const start = target ? resolveInsideRoot(cfg, target) : cfg.sourceDirAbs;
  const files = listFiles(cfg, start, ['.html', '.component.ts']);
  const out = [];
  let total = 0;
  for (const file of files) {
    const { items, errors } = analyzeFile(cfg, file);
    if (!items.length && !errors.length) continue;
    total += items.length;
    out.push({
      file: rel(cfg, file),
      ...(errors.length ? { templateErrors: errors } : {}),
      items: items.map(({ start: _s, end: _e, ...i }) => {
        const reuse = index.get(normalize(i.text));
        return reuse ? { ...i, reuse } : i;
      }),
    });
  }
  // Cap the answer so it doesn't flood the AI's context.
  let left = limit;
  const capped = [];
  for (const f of out) {
    if (left <= 0) break;
    capped.push({ ...f, items: f.items.slice(0, left) });
    left -= f.items.length;
  }
  return {
    baseLanguage: t.base,
    totalFiles: out.length,
    totalTexts: total,
    summaryByFile: out.map((f) => ({ file: f.file, texts: f.items.length })),
    files: capped,
    truncated: total > limit,
  };
}

export function saveTranslations(cfg, { translations, overwrite = false }) {
  const t = new Translations(cfg);
  const languages = t.languages();
  const baseFlat = t.flatten(t.base);
  const results = [];
  for (const { key, values } of translations) {
    if (!KEY_PATTERN.test(key)) {
      results.push({ key, status: 'error', reason: 'invalid key: use letters, digits, _ or - separated by dots' });
      continue;
    }
    const unknown = Object.keys(values).filter((l) => !languages.includes(l));
    const missing = languages.filter((l) => values[l] == null || values[l] === '');
    const changedLanguages = [];
    const conflicts = [];
    const previous = [];
    try {
      for (const [language, value] of Object.entries(values)) {
        if (!languages.includes(language)) continue;
        const current = t.get(language, key);
        if (current === value) continue;
        if (current !== undefined && !overwrite) {
          conflicts.push({ language, current, proposed: value });
          continue;
        }
        previous.push([language, current]);
        t.set(language, key, value);
        changedLanguages.push(language);
      }
    } catch (e) {
      // Undo what was already changed for this key, so no language is left half done.
      for (const [language, current] of previous) {
        if (current === undefined) t.remove(language, key);
        else t.set(language, key, current);
      }
      results.push({ key, status: 'error', reason: e.message });
      continue;
    }
    const sameTextIn = values[t.base]
      ? [...baseFlat].filter(([k, v]) => k !== key && typeof v === 'string' && normalize(v) === normalize(values[t.base])).map(([k]) => k)
      : [];
    results.push({
      key,
      status: conflicts.length ? 'conflict' : changedLanguages.length ? 'saved' : 'unchanged',
      ...(changedLanguages.length ? { changedLanguages } : {}),
      ...(conflicts.length ? { conflicts, hint: 'already exists with a different text; pass overwrite: true or use another key' } : {}),
      ...(missing.length ? { languagesWithoutText: missing } : {}),
      ...(unknown.length ? { ignoredLanguages: unknown } : {}),
      ...(sameTextIn.length ? { sameTextIn } : {}),
    });
  }
  return { filesWritten: t.save(), results };
}

export function applyToTemplate(cfg, { file, replacements }) {
  const t = new Translations(cfg);
  const missingKeys = replacements.filter((r) => t.get(t.base, r.key) === undefined).map((r) => r.key);
  if (missingKeys.length) {
    return { written: false, error: `Keys missing in the base language (${t.base}): ${missingKeys.join(', ')}. Run save_translations first.` };
  }
  const abs = resolveInsideRoot(cfg, file);
  if (!fs.existsSync(abs)) return { written: false, error: `File not found: ${file}` };
  return applyReplacements(cfg, abs, replacements);
}

export function report(cfg, { limit = 50 } = {}) {
  const t = new Translations(cfg);
  const base = t.flatten(t.base);
  const { used, prefixes } = scanUsage(cfg);
  const cap = (arr) => ({ total: arr.length, items: arr.slice(0, limit) });

  const byLanguage = {};
  for (const language of t.languages()) {
    if (language === t.base) continue;
    const f = t.flatten(language);
    byLanguage[language] = {
      missing: cap([...base.keys()].filter((k) => f.get(k) == null || f.get(k) === '')),
      extra: cap([...f.keys()].filter((k) => !base.has(k))),
      sameAsBase: cap([...base].filter(([k, v]) => typeof v === 'string' && /\p{L}{3,}/u.test(v) && f.get(k) === v).map(([k]) => k)),
    };
  }
  const usedWithoutTranslation = [...used.keys()]
    .filter((k) => !base.has(k) && ![...base.keys()].some((b) => b.startsWith(k + '.')))
    .map((k) => ({ key: k, files: [...used.get(k)].slice(0, 5) }));
  const usedDynamically = (k) => [...prefixes].some((p) => k.startsWith(p));
  const possiblyUnused = [...base.keys()].filter((k) => !used.has(k) && !usedDynamically(k));

  return {
    baseLanguage: t.base,
    baseKeys: base.size,
    emptyInBase: cap([...base].filter(([, v]) => v === '' || v == null).map(([k]) => k)),
    byLanguage,
    usedInCodeWithoutTranslation: cap(usedWithoutTranslation),
    possiblyUnused: {
      ...cap(possiblyUnused),
      note: 'Keys built at runtime that do not follow the PREFIX. + value pattern are not detected; check before removing.',
    },
    dynamicPrefixes: [...prefixes],
  };
}

export function renameKey(cfg, { from, to, updateCode = true }) {
  if (!KEY_PATTERN.test(to)) return { ok: false, error: 'invalid target key' };
  const t = new Translations(cfg);
  const existing = new Set([...t.flatten(t.base).keys()]);
  const moved = [];
  for (const language of t.languages()) {
    const f = t.flatten(language);
    const affected = [...f.keys()].filter((k) => k === from || k.startsWith(from + '.'));
    for (const k of affected) {
      const dest = to + k.slice(from.length);
      if (t.get(language, dest) !== undefined) return { ok: false, error: `${dest} already exists in ${language}; nothing was changed.` };
    }
    t.remove(language, from);
    for (const k of affected) t.set(language, to + k.slice(from.length), f.get(k));
    if (affected.length) moved.push({ language, keys: affected.length });
  }
  if (!moved.length) return { ok: false, error: `Key not found: ${from}` };
  const filesWritten = t.save();
  const codeFilesChanged = updateCode ? renameInCode(cfg, from, to, existing) : [];
  return { ok: true, moved, filesWritten, codeFilesChanged };
}

export function removeKeys(cfg, { keys, force = false }) {
  const t = new Translations(cfg);
  const { used, prefixes } = scanUsage(cfg);
  const matchingPrefixes = (k) => [...prefixes].filter((p) => (k + '.').startsWith(p) || p.startsWith(k + '.'));
  const inUse = keys.filter((k) => [...used.keys()].some((u) => u === k || u.startsWith(k + '.')));
  const dynamic = keys.filter((k) => !inUse.includes(k) && matchingPrefixes(k).length);
  if ((inUse.length || dynamic.length) && !force) {
    return {
      ok: false,
      error: 'Some keys are still used in the code; pass force: true to remove them anyway.',
      inUse: inUse.map((k) => ({ key: k, files: [...(used.get(k) ?? [])] })),
      dynamicUse: dynamic.map((k) => ({ key: k, prefixes: matchingPrefixes(k) })),
    };
  }
  const removed = [];
  for (const key of keys) {
    const languages = t.languages().filter((l) => t.remove(l, key) !== undefined);
    removed.push({ key, languages });
  }
  return { ok: true, removed, filesWritten: t.save() };
}
