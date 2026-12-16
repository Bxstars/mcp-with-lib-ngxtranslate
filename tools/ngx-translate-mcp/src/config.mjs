import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = {
  // Folder with the <language>.json files. Detected automatically when empty.
  translationsDir: '',
  // Folder with the components (.html templates and .ts files).
  sourceDir: 'src',
  // Reference language. When empty, uses pt-BR, pt or en (the first one found).
  baseLanguage: '',
  // "auto" follows the existing file; "nested" = { "A": { "B": "..." } }; "flat" = { "A.B": "..." }
  structure: 'auto',
  // Sort keys alphabetically when saving (produces a bigger diff the first time).
  sortKeys: false,
  // HTML attributes whose text must be translated.
  attributes: [
    'placeholder', 'title', 'alt', 'aria-label', 'aria-description', 'label',
    'matTooltip', 'tooltip', 'pTooltip', 'header', 'subheader', 'emptyMessage',
  ],
  // Elements whose content is never translatable text (e.g. icon ligatures).
  ignoreElements: ['mat-icon', 'script', 'style', 'code', 'pre', 'svg'],
  // Folders skipped when scanning the code.
  ignoreDirs: ['node_modules', 'dist', '.angular', '.git', 'coverage'],
  // Add TranslatePipe to the imports of standalone components when applying keys.
  fixImports: true,
};

// Older Portuguese setting names, still accepted.
const LEGACY_NAMES = {
  pastaTraducoes: 'translationsDir',
  pastaCodigo: 'sourceDir',
  idiomaBase: 'baseLanguage',
  estrutura: 'structure',
  ordenarChaves: 'sortKeys',
  atributos: 'attributes',
  ignorarElementos: 'ignoreElements',
  ignorarPastas: 'ignoreDirs',
  ajustarImports: 'fixImports',
};
const LEGACY_STRUCTURE = { aninhada: 'nested', plana: 'flat' };

const CANDIDATE_DIRS = ['public/i18n', 'src/assets/i18n', 'src/i18n', 'assets/i18n', 'public/assets/i18n'];

export function loadConfig(root) {
  let fromUser = {};
  const file = ['.ngx-translate-mcp.json']
    .map((n) => path.join(root, n))
    .find((p) => fs.existsSync(p));
  if (file) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [k, v] of Object.entries(raw)) fromUser[LEGACY_NAMES[k] ?? k] = v;
  }
  const cfg = { ...DEFAULTS, ...fromUser, root };
  cfg.structure = LEGACY_STRUCTURE[cfg.structure] ?? cfg.structure;

  if (!cfg.translationsDir) {
    const found = CANDIDATE_DIRS.find((p) => fs.existsSync(path.join(root, p)));
    if (!found) {
      throw new Error(
        `Translations folder not found (looked in: ${CANDIDATE_DIRS.join(', ')}). ` +
          'Set "translationsDir" in .ngx-translate-mcp.json.'
      );
    }
    cfg.translationsDir = found;
  }
  cfg.translationsDirAbs = path.resolve(root, cfg.translationsDir);
  cfg.sourceDirAbs = path.resolve(root, cfg.sourceDir);
  cfg.angularMajor = detectAngularMajor(root);
  return cfg;
}

function detectAngularMajor(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const v = pkg.dependencies?.['@angular/core'] ?? pkg.devDependencies?.['@angular/core'];
    const m = v && String(v).match(/(\d+)/);
    return m ? Number(m[1]) : 20;
  } catch {
    return 20;
  }
}

/** Keeps a path given by the AI inside the project. */
export function resolveInsideRoot(cfg, relative) {
  const abs = path.resolve(cfg.root, relative);
  const rel = path.relative(cfg.root, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path outside the project: ${relative}`);
  }
  return abs;
}

export function listFiles(cfg, start, extensions) {
  const out = [];
  const ignored = new Set(cfg.ignoreDirs);
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (!ignored.has(ent.name)) walk(path.join(dir, ent.name));
      } else if (extensions.some((e) => ent.name.endsWith(e))) {
        out.push(path.join(dir, ent.name));
      }
    }
  };
  if (fs.statSync(start).isFile()) return [start];
  walk(start);
  return out.sort();
}

/** Reads --root (or the older --raiz) from the command line. */
export function rootFromArgs(argv) {
  const i = argv.findIndex((a) => a === '--root' || a === '--raiz');
  const value = i >= 0 ? argv[i + 1] : undefined;
  if (i >= 0 && (!value || value.startsWith('--'))) {
    throw new Error(`${argv[i]} needs a folder, e.g. "${argv[i]} ."`);
  }
  return path.resolve(value ?? process.env.NGX_TRANSLATE_MCP_ROOT ?? process.cwd());
}
