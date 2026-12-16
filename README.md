# ngx-translate-mcp

MCP server that lets an AI assistant (Claude Code, VS Code/Copilot, Cursor, JetBrains...) **migrate and maintain your Angular project's ngx-translate translations** without editing JSON by hand.

The AI chooses the key names and writes the translations. The server does the mechanical work safely:

- finds hardcoded texts in templates using **Angular's official parser** (not regex);
- writes the same key to **every language at once**, keeping each file's structure and indentation;
- replaces the text with the pipe in the template and **validates the template before writing**;
- adds `TranslatePipe` to the `imports` of standalone components;
- points out missing, extra, unused keys and keys used without translation.

## Installation

Copy this folder into your repository, e.g. `tools/ngx-translate-mcp`, and install its dependencies:

```bash
cd tools/ngx-translate-mcp
npm install
```

It has its own dependencies and does not touch the app's `package.json`. Requires Node 20.19+.

If the translations folder is neither `public/i18n` nor `src/assets/i18n`, copy `.ngx-translate-mcp.example.json` to the **Angular project root** as `.ngx-translate-mcp.json` and adjust it.

## Settings (`.ngx-translate-mcp.json`)

| Setting | Default | Meaning |
|---|---|---|
| `translationsDir` | detected | Folder with the `<language>.json` files |
| `sourceDir` | `src` | Folder scanned for templates and code |
| `baseLanguage` | `pt-BR`, `pt` or `en` | Reference language |
| `structure` | `auto` | `nested`, `flat` or `auto` (follows the existing file) |
| `sortKeys` | `false` | Sort keys alphabetically when saving |
| `attributes` | placeholder, title, alt, aria-label... | HTML attributes to translate |
| `ignoreElements` | mat-icon, script, style, code, pre, svg | Elements whose content is never translated |
| `ignoreDirs` | node_modules, dist, .angular, .git, coverage | Folders skipped when scanning |
| `fixImports` | `true` | Add `TranslatePipe` to standalone component imports |

The Portuguese names from version 1 (`pastaTraducoes`, `idiomaBase`...) are still accepted.

## Hooking it into your editor

The server uses the folder it starts in as the project, or the one given with `--root <folder>`.

**Claude Code** (`.mcp.json` at the project root):

```json
{
  "mcpServers": {
    "ngx-translate": {
      "command": "node",
      "args": ["tools/ngx-translate-mcp/src/server.mjs", "--root", "."]
    }
  }
}
```

**VS Code / Copilot** (`.vscode/mcp.json`):

```json
{
  "servers": {
    "ngx-translate": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/tools/ngx-translate-mcp/src/server.mjs", "--root", "${workspaceFolder}"]
    }
  }
}
```

**Cursor** (`.cursor/mcp.json`): same format as Claude Code.

## Tools

| Tool | What it does |
|---|---|
| `list_languages` | Languages, base language, key counts and existing groups |
| `search_keys` | Searches by key or text, ignoring accents (to reuse) |
| `find_hardcoded_texts` | Lists untranslated texts and attributes in a file, folder or the whole project |
| `save_translations` | Creates/updates several keys in every language; never overwrites unless asked |
| `apply_to_template` | Replaces text with `{{ 'KEY' \| translate }}` / `[attr]="'KEY' \| translate"` |
| `translation_report` | Missing, extra, same as base, unused, used without translation |
| `rename_key` | Renames a key or group in the JSON files and in the code |
| `remove_keys` | Removes from every language, refusing keys still in use |

And one prompt, **`migrate_component`**, with the step-by-step process and the naming convention. In Claude Code it shows up as `/mcp__ngx-translate__migrate_component`.

## Day-to-day use

Ask in plain language:

- "Migrate `src/app/customers` to ngx-translate, with the CUSTOMERS prefix, in pt-BR, en and es."
- "Which components still have hardcoded text? Do the 5 with the most texts."
- "Rename the USER group to ACCOUNT."
- "What's missing in English? Translate it."
- "Remove the unused keys, but show me the list first."

Good practice: migrate **one feature at a time** and review the git diff before committing.

## CI check

```bash
node tools/ngx-translate-mcp/src/cli.mjs check --root .
```

Exits with code 1 if a translation is missing in any language, if a key is used in the code without translation, or if there are hardcoded texts in the templates. Use `--ignore-hardcoded` while the migration is in progress.

## Known limitations

- Keys built at runtime are only recognized in the `'PREFIX.' + value` or `` `PREFIX.${value}` `` forms; others may show up as "possibly unused".
- Texts in TypeScript code (toasts, `MatSnackBar`, validations) are not detected automatically: ask the AI to handle them with `translate.instant()` and use `save_translations` for the keys.
- Pluralization/ICU depends on the compiler configured in ngx-translate (e.g. `ngx-translate-messageformat-compiler`).
- One file per language (`pt-BR.json`, `en.json`...). Namespaced folders are not supported.
