# ia-angular

Angular project with internationalization via **ngx-translate**, managed by AI through an **MCP** (Model Context Protocol) server.

You don't need to go through each component by hand, create keys and copy texts into every language file. Instead, you ask your AI assistant (Claude Code, VS Code/Copilot, Cursor) in plain language. It uses the project's MCP server to find hardcoded texts, create the keys in every language and update the templates.

## Table of contents

- [How it works](#how-it-works)
- [Repository structure](#repository-structure)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Setting up the AI assistant](#setting-up-the-ai-assistant)
- [Available MCP tools](#available-mcp-tools)
- [Workflow](#workflow)
- [Key naming convention](#key-naming-convention)
- [CI check](#ci-check)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)

## How it works

```
You (request in plain language)
        │
        ▼
AI assistant (Claude Code / Copilot / Cursor)
  • chooses the key names
  • writes the translations
        │  MCP (stdio)
        ▼
ngx-translate-mcp server (tools/ngx-translate-mcp)
  • parses templates with Angular's official parser
  • writes keys to every <language>.json
  • replaces text with {{ 'KEY' | translate }}
  • validates the template and fixes component imports
        │
        ▼
Project files (src/app/**, i18n/*.json)
```

The AI makes the decisions (names and translations). The server does the mechanical work in a predictable, validated way.

## Repository structure

```
ia-angular/
├── src/
│   └── app/                      # application code
├── public/i18n/                  # or src/assets/i18n/: pt-BR.json, en.json, ...
├── tools/
│   └── ngx-translate-mcp/        # translation MCP server
│       ├── src/
│       │   ├── server.mjs        # MCP server (used by the assistant)
│       │   ├── cli.mjs           # CI check
│       │   └── ...
│       ├── package.json          # its own dependencies (separate from the app)
│       └── README.md
├── .mcp.json                     # registers the server in Claude Code / Cursor
├── .vscode/mcp.json              # registers the server in VS Code / Copilot (optional)
├── .ngx-translate-mcp.json       # server configuration (optional)
├── CLAUDE.md                     # rules and conventions read by Claude Code
├── angular.json
└── package.json
```

## Prerequisites

- Node.js 20.19 or later
- Angular CLI
- ngx-translate set up in the app (provider + HTTP loader pointing to the i18n folder)
- An AI assistant with MCP support. This guide uses **Claude Code**; VS Code/Copilot (Agent mode) and Cursor also work.

## Installation

```bash
# 1. App dependencies
npm install

# 2. MCP server dependencies (separate from the app)
cd tools/ngx-translate-mcp
npm install
cd ../..

# 3. Check that the server finds the translations
node tools/ngx-translate-mcp/src/cli.mjs verificar --raiz . --ignorar-textos-fixos
```

Step 3 should print the base language and the number of keys in each language.

If the translations folder isn't detected (`public/i18n` or `src/assets/i18n`), create `.ngx-translate-mcp.json` at the project root:

```json
{
  "pastaTraducoes": "src/assets/i18n",
  "pastaCodigo": "src",
  "idiomaBase": "pt-BR"
}
```

> The server's commands and settings use Portuguese names (`verificar`, `--raiz`, `pastaTraducoes`...). Keep them exactly as shown.

## Setting up the AI assistant

### Claude Code

The `.mcp.json` file is already at the project root:

```json
{
  "mcpServers": {
    "ngx-translate": {
      "command": "node",
      "args": ["tools/ngx-translate-mcp/src/server.mjs", "--raiz", "."]
    }
  }
}
```

1. Install Claude Code. On Windows/PowerShell: `irm https://claude.ai/install.ps1 | iex`
2. Run `claude` at the project root.
3. Approve the `ngx-translate` server when prompted.
4. Type `/mcp`. You should see `ngx-translate ✔` with 8 tools.

> On Windows, if the server shows ✗, replace the paths in `.mcp.json` with absolute paths using `/` (e.g. `C:/Estudos/ia-angular/tools/ngx-translate-mcp/src/server.mjs`).

### VS Code (Copilot, Agent mode)

`.vscode/mcp.json`:

```json
{
  "servers": {
    "ngx-translate": {
      "type": "stdio",
      "command": "node",
      "args": [
        "${workspaceFolder}/tools/ngx-translate-mcp/src/server.mjs",
        "--raiz", "${workspaceFolder}"
      ]
    }
  }
}
```

### Cursor

`.cursor/mcp.json` with the same content as `.mcp.json`.

## Available MCP tools

| Tool | Type | What it does |
|---|---|---|
| `listar_idiomas` | read-only | Languages, base language, key counts and existing groups |
| `buscar_chaves` | read-only | Searches keys by name or text, ignoring accents |
| `encontrar_textos_fixos` | read-only | Lists texts and attributes (`placeholder`, `title`, `alt`, `aria-label`...) that aren't translated yet |
| `relatorio_traducoes` | read-only | Missing, extra and unused keys, and keys used in code with no translation |
| `salvar_traducoes` | write | Creates or updates keys in every language at once; never overwrites unless asked |
| `aplicar_no_template` | write | Replaces hardcoded text with the `translate` pipe and validates the template |
| `renomear_chave` | write | Renames a key or group in the JSON files and in the code |
| `remover_chaves` | destructive | Removes keys from every language, refusing keys still in use |

There is also the **`migrar_componente`** prompt, which walks through a migration step by step. In Claude Code: `/mcp__ngx-translate__migrar_componente`.

## Workflow

You don't call the tools directly: you ask in the assistant's chat. Requests can be in English or Portuguese.

### Migrating a component or feature

```
Migrate src/app/clientes to ngx-translate using the CLIENTES prefix.
Translate into every project language and reuse COMMON keys.
```

Before:

```html
<h1>Lista de clientes</h1>
<input placeholder="Buscar por nome">
<p>Olá, {{ usuario.nome }}!</p>
```

After:

```html
<h1>{{ 'CLIENTES.LISTA.TITULO' | translate }}</h1>
<input [placeholder]="'CLIENTES.LISTA.BUSCAR_PLACEHOLDER' | translate">
<p>{{ 'CLIENTES.LISTA.SAUDACAO' | translate: { nome: usuario.nome } }}</p>
```

### Reviewing before committing

```bash
git diff        # key names and translations
ng build        # template or import errors
ng serve        # check the screen in each language
```

### Common requests

| Request | Result |
|---|---|
| "Which components still have hardcoded text?" | List by file, largest first |
| "What's missing in English? Translate it." | Fills in the missing keys |
| "Rename the USER group to USUARIO." | Updates the JSON files and the code |
| "Which keys are unused? Just show me." | Report only, nothing is changed |
| "Also translate the hardcoded messages in the .ts files of src/app/pedidos." | Uses `translate.instant()` in the components |

**Good practice:** migrate one feature at a time, with one commit (or PR) per feature.

## Key naming convention

| Type | Pattern | Example |
|---|---|---|
| Common actions and words | `COMMON.*` | `COMMON.SALVAR` |
| Screen texts | `FEATURE.COMPONENT.ELEMENT` | `CLIENTES.LISTA.TITULO` |
| Placeholders | `_PLACEHOLDER` suffix | `CLIENTES.FORM.NOME_PLACEHOLDER` |
| Validation messages | `VALIDACAO.*` | `VALIDACAO.CAMPO_OBRIGATORIO` |
| Statuses and enums | `GROUP.VALUE` | `STATUS.ATIVO` |

The convention is also recorded in `CLAUDE.md`, so the assistant follows it on every request.

## CI check

```json
"scripts": {
  "i18n:verificar": "node tools/ngx-translate-mcp/src/cli.mjs verificar --raiz ."
}
```

In the pipeline:

```bash
npm ci --prefix tools/ngx-translate-mcp
npm run i18n:verificar -- --ignorar-textos-fixos
```

The command fails if a translation is missing in any language or if the code uses a key that doesn't exist. Once the migration is done, drop `--ignorar-textos-fixos` so that new hardcoded texts are blocked too.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `Cannot find module ... cli.mjs` | Folder extracted to the wrong place | Make sure the path is `tools/ngx-translate-mcp/src/cli.mjs` |
| `Cannot find package '@modelcontextprotocol/sdk'` | Server dependencies not installed | `cd tools/ngx-translate-mcp && npm install` |
| `ngx-translate ✗` in `/mcp` | Server fails to start | Run `node tools/ngx-translate-mcp/src/server.mjs --raiz .`; with no error, the terminal just waits |
| `'claude' is not recognized` | Claude Code not on PATH | Add `%USERPROFILE%\.local\bin` to PATH and reopen the terminal |
| `Não encontrei a pasta de traduções` | i18n folder in a non-standard place | Set `pastaTraducoes` in `.ngx-translate-mcp.json` |
| Warning about an NgModule component | Component isn't standalone | Import `TranslateModule` in the matching module |

## Limitations

- Texts in TypeScript files (toasts, snackbars, validations) aren't detected automatically; you have to ask for them explicitly.
- Dynamically built keys are only recognized in the `'PREFIX.' + value` and `` `PREFIX.${value}` `` forms.
- One JSON file per language. Translations split by namespace or folder aren't supported.
- Pluralization (ICU) depends on the compiler configured in ngx-translate.