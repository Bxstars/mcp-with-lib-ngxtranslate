#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadConfig, rootFromArgs } from './config.mjs';
import * as core from './core.mjs';

const root = rootFromArgs(process.argv);

const server = new McpServer(
  { name: 'ngx-translate', version: '2.0.0' },
  {
    instructions:
      "Manages this Angular project's ngx-translate translations. Never edit the <language>.json files by hand: " +
      'use save_translations, rename_key and remove_keys. To migrate a component, follow the migrate_component prompt.',
  }
);

// Each call reloads the configuration, to pick up changes made outside the server.
const run = (fn) => async (args) => {
  try {
    const result = fn(loadConfig(root), args);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: `Error: ${e.message}` }] };
  }
};

const valuesByLanguage = z
  .record(z.string(), z.string())
  .describe('Text per language, e.g. { "pt-BR": "Salvar", "en": "Save", "es": "Guardar" }');

server.registerTool(
  'list_languages',
  {
    title: 'List languages',
    description: 'Shows the translations folder, the base language, the languages, how many keys each one has and the top-level groups (to follow the existing naming convention).',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  run((cfg) => core.listLanguages(cfg))
);

server.registerTool(
  'search_keys',
  {
    title: 'Search keys',
    description: 'Searches keys by name or by text in any language (ignoring accents and case). Use it before creating a new key, to reuse texts that already exist.',
    inputSchema: {
      term: z.string().describe('Part of the key or text, e.g. "save" or "BUTTONS."'),
      limit: z.number().int().positive().optional(),
    },
    annotations: { readOnlyHint: true },
  },
  run((cfg, a) => core.searchKeys(cfg, a))
);

server.registerTool(
  'find_hardcoded_texts',
  {
    title: 'Find hardcoded texts',
    description:
      "Parses Angular templates (.html and inline templates in .component.ts) with Angular's official parser and lists texts and attributes " +
      '(placeholder, title, alt, aria-label...) that are not yet translated. Items of type "interpolation" mix text and {{ expressions }}: ' +
      'create the key with parameters, e.g. "Hello, {{name}}!", and pass params when applying. The "reuse" field lists keys that already have the same text.',
    inputSchema: {
      path: z.string().optional().describe('File or folder, relative to the project root. Default: the whole source folder.'),
      limit: z.number().int().positive().optional().describe('Maximum number of texts detailed in the answer (default 200).'),
    },
    annotations: { readOnlyHint: true },
  },
  run((cfg, a) => core.findHardcodedTexts(cfg, a))
);

server.registerTool(
  'save_translations',
  {
    title: 'Save translations',
    description:
      'Creates or updates several keys at once in every language file, keeping each file\'s structure (nested or flat) and indentation. ' +
      'By default it does not overwrite a different existing text: it returns "conflict". Give a text for every project language.',
    inputSchema: {
      translations: z
        .array(z.object({ key: z.string().describe('E.g. "CUSTOMERS.LIST.TITLE"'), values: valuesByLanguage }))
        .min(1),
      overwrite: z.boolean().optional().describe('Replace existing texts (default false).'),
    },
    annotations: { destructiveHint: false, idempotentHint: true },
  },
  run((cfg, a) => core.saveTranslations(cfg, a))
);

server.registerTool(
  'apply_to_template',
  {
    title: 'Apply keys to template',
    description:
      'Replaces hardcoded texts in a file with the translate pipe: text becomes {{ \'KEY\' | translate }} and an attribute becomes [attr]="\'KEY\' | translate". ' +
      'The keys must exist first (save_translations). Validates the template before writing and adds TranslatePipe to the standalone component imports.',
    inputSchema: {
      file: z.string().describe('.html or .component.ts file, relative to the project root.'),
      replacements: z
        .array(
          z.object({
            text: z.string().describe('The text exactly as find_hardcoded_texts returned it.'),
            key: z.string(),
            attribute: z.string().optional().describe('Only for attribute texts, e.g. "placeholder".'),
            params: z.record(z.string(), z.string()).optional().describe('For interpolations: { "name": "user.name" } produces translate: { name: user.name }'),
          })
        )
        .min(1),
    },
    annotations: { destructiveHint: false },
  },
  run((cfg, a) => core.applyToTemplate(cfg, a))
);

server.registerTool(
  'translation_report',
  {
    title: 'Translation report',
    description: 'Compares the languages with the base one: missing keys, extra keys, keys equal to the base (maybe untranslated), keys used in code without translation and possibly unused keys.',
    inputSchema: { limit: z.number().int().positive().optional().describe('Maximum items per list (default 50).') },
    annotations: { readOnlyHint: true },
  },
  run((cfg, a) => core.report(cfg, a))
);

server.registerTool(
  'rename_key',
  {
    title: 'Rename key',
    description: 'Renames a key or a whole group (e.g. "USER" → "ACCOUNT") in every language and updates the matching literals in .ts and .html files.',
    inputSchema: {
      from: z.string(),
      to: z.string(),
      updateCode: z.boolean().optional().describe('Also update the code (default true).'),
    },
  },
  run((cfg, a) => core.renameKey(cfg, a))
);

server.registerTool(
  'remove_keys',
  {
    title: 'Remove keys',
    description: 'Removes keys (or groups) from every language. Refuses if a key still appears in the code, unless force is true.',
    inputSchema: { keys: z.array(z.string()).min(1), force: z.boolean().optional() },
    annotations: { destructiveHint: true },
  },
  run((cfg, a) => core.removeKeys(cfg, a))
);

server.registerPrompt(
  'migrate_component',
  {
    title: 'Migrate a component to ngx-translate',
    description: 'Step by step to move the hardcoded texts of a component or folder into keys in every language.',
    argsSchema: {
      path: z.string().describe('File or folder, e.g. src/app/customers'),
      prefix: z.string().optional().describe('Key prefix, e.g. CUSTOMERS. When empty, derive it from the folder.'),
    },
  },
  ({ path, prefix }) => ({
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: `Migrate the hardcoded texts in "${path}" to ngx-translate using the tools of the ngx-translate server.

1. Call list_languages to learn the languages and the naming convention already in use.
2. Call find_hardcoded_texts with path "${path}".
3. For each file:
   a. If an item has "reuse", use that key instead of creating a new one.
   b. Texts shared across screens (Save, Cancel, Delete, Yes, No...) go under COMMON.* — check with search_keys.
   c. The rest follow ${prefix ? `the prefix ${prefix}` : 'a prefix derived from the feature/folder'} + component + element, in UPPER CASE with dots. E.g. CUSTOMERS.FORM.NAME_PLACEHOLDER.
   d. Interpolations become parameters: "Hello, {{ user.name }}!" → text "Hello, {{name}}!" and params { "name": "user.name" }.
   e. Write the translation for every project language, keeping the {{parameters}} intact.
4. Call save_translations with all the keys of the file at once.
5. Call apply_to_template on the file with the replacements.
6. At the end, call translation_report and show a summary: keys created, keys reused and any warnings.

Do not edit the .json files by hand. If you get a "conflict", pick another key or ask before overwriting.`,
        },
      },
    ],
  })
);

await server.connect(new StdioServerTransport());
