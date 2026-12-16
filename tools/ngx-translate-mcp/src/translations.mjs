import fs from 'node:fs';
import path from 'node:path';

export const KEY_PATTERN = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Reads and writes the <language>.json files in the translations folder. */
export class Translations {
  constructor(cfg) {
    this.cfg = cfg;
    this.files = new Map();
    this.load();
  }

  load() {
    this.files.clear();
    const dir = this.cfg.translationsDirAbs;
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const filePath = path.join(dir, name);
      const raw = fs.readFileSync(filePath, 'utf8');
      const data = raw.trim() ? JSON.parse(raw) : {};
      const indent = raw.match(/\n([ \t]+)"/)?.[1] ?? '  ';
      const flat =
        this.cfg.structure === 'flat' ||
        (this.cfg.structure === 'auto' &&
          Object.keys(data).some((k) => k.includes('.')) &&
          !Object.values(data).some(isObject));
      this.files.set(name.replace(/\.json$/, ''), {
        filePath, data, indent, flat, trailingNewline: raw.endsWith('\n'), changed: false,
      });
    }
    if (this.files.size === 0) {
      throw new Error(`No .json files in ${this.cfg.translationsDir}`);
    }
    const wanted = this.cfg.baseLanguage;
    if (wanted && !this.files.has(wanted)) {
      throw new Error(`baseLanguage "${wanted}" does not exist in ${this.cfg.translationsDir}`);
    }
    this.base = wanted || ['pt-BR', 'pt', 'en'].find((l) => this.files.has(l)) || [...this.files.keys()][0];
  }

  languages() {
    return [...this.files.keys()];
  }

  /** Map key -> value, with dot-notation keys. */
  flatten(language) {
    const file = this.files.get(language);
    const out = new Map();
    const walk = (obj, prefix) => {
      for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (isObject(v)) walk(v, key);
        else out.set(key, v);
      }
    };
    walk(file.data, '');
    return out;
  }

  get(language, key) {
    const file = this.files.get(language);
    if (file.flat) return file.data[key];
    let current = file.data;
    for (const part of key.split('.')) {
      if (!isObject(current) || !(part in current)) return undefined;
      current = current[part];
    }
    return current;
  }

  set(language, key, value) {
    const file = this.files.get(language);
    if (!file) throw new Error(`Unknown language: ${language}`);
    if (file.flat) {
      file.data[key] = value;
    } else {
      const parts = key.split('.');
      let current = file.data;
      parts.slice(0, -1).forEach((part, i) => {
        if (!(part in current)) current[part] = {};
        else if (!isObject(current[part])) {
          throw new Error(
            `Conflict in ${language}: "${parts.slice(0, i + 1).join('.')}" is already a text and cannot contain "${key}".`
          );
        }
        current = current[part];
      });
      const last = parts.at(-1);
      if (isObject(current[last])) {
        throw new Error(`Conflict in ${language}: "${key}" is already a group of keys, not a text.`);
      }
      current[last] = value;
    }
    file.changed = true;
  }

  /** Removes a key (or a whole group) and returns what was removed. */
  remove(language, key) {
    const file = this.files.get(language);
    if (file.flat) {
      const removed = {};
      for (const k of Object.keys(file.data)) {
        if (k === key || k.startsWith(key + '.')) {
          removed[k] = file.data[k];
          delete file.data[k];
        }
      }
      if (Object.keys(removed).length) file.changed = true;
      return Object.keys(removed).length ? removed : undefined;
    }
    const parts = key.split('.');
    const chain = [file.data];
    for (const part of parts.slice(0, -1)) {
      const next = chain.at(-1)[part];
      if (!isObject(next)) return undefined;
      chain.push(next);
    }
    const parent = chain.at(-1);
    const last = parts.at(-1);
    if (!(last in parent)) return undefined;
    const removed = parent[last];
    delete parent[last];
    // Drop groups left empty.
    for (let i = chain.length - 1; i > 0; i--) {
      if (Object.keys(chain[i]).length === 0) delete chain[i - 1][parts[i - 1]];
      else break;
    }
    file.changed = true;
    return removed;
  }

  save() {
    const saved = [];
    for (const [language, file] of this.files) {
      if (!file.changed) continue;
      const data = this.cfg.sortKeys ? sortDeep(file.data) : file.data;
      fs.writeFileSync(file.filePath, JSON.stringify(data, null, file.indent) + (file.trailingNewline ? '\n' : ''));
      file.changed = false;
      saved.push(language);
    }
    return saved;
  }
}

function sortDeep(obj) {
  if (!isObject(obj)) return obj;
  return Object.fromEntries(
    Object.keys(obj).sort((a, b) => a.localeCompare(b)).map((k) => [k, sortDeep(obj[k])])
  );
}

export const normalize = (s) =>
  String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
