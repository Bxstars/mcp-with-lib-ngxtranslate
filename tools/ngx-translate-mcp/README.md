# ngx-translate-mcp

Servidor MCP que deixa um assistente de IA (Claude Code, VS Code/Copilot, Cursor, JetBrains...) **migrar e manter as traduções ngx-translate** do seu projeto Angular sem editar JSON à mão.

A IA decide o nome das chaves e escreve as traduções; o servidor faz o trabalho mecânico com segurança:

- encontra textos fixos nos templates usando o **parser oficial do Angular** (não é regex);
- grava a mesma chave em **todos os idiomas de uma vez**, mantendo estrutura e indentação;
- troca o texto pelo pipe no template e **valida o template antes de gravar**;
- adiciona `TranslatePipe` aos `imports` do componente standalone;
- aponta chaves faltando, sobrando, sem uso ou usadas sem tradução.

## Instalação

Copie esta pasta para o seu repositório, por exemplo em `tools/ngx-translate-mcp`, e instale as dependências dela:

```bash
cd tools/ngx-translate-mcp
npm install
```

Ela tem dependências próprias e não mexe no `package.json` do app. Requer Node 20.19+.

Se a pasta de traduções não for `public/i18n` nem `src/assets/i18n`, copie `.ngx-translate-mcp.exemplo.json` para a **raiz do projeto Angular** com o nome `.ngx-translate-mcp.json` e ajuste.

## Ligando no seu editor

O servidor usa como projeto a pasta em que é iniciado (ou `--raiz <pasta>`).

**Claude Code** (`.mcp.json` na raiz do projeto):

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

**VS Code / Copilot** (`.vscode/mcp.json`):

```json
{
  "servers": {
    "ngx-translate": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/tools/ngx-translate-mcp/src/server.mjs", "--raiz", "${workspaceFolder}"]
    }
  }
}
```

**Cursor** (`.cursor/mcp.json`): o mesmo formato do Claude Code.

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `listar_idiomas` | Idiomas, idioma base, quantidade de chaves e grupos existentes |
| `buscar_chaves` | Procura por chave ou texto, ignorando acentos (para reaproveitar) |
| `encontrar_textos_fixos` | Lista textos e atributos sem tradução num arquivo, pasta ou no projeto todo |
| `salvar_traducoes` | Cria/atualiza várias chaves em todos os idiomas; não sobrescreve sem pedir |
| `aplicar_no_template` | Troca o texto por `{{ 'CHAVE' \| translate }}` / `[attr]="'CHAVE' \| translate"` |
| `relatorio_traducoes` | Faltando, sobrando, iguais ao base, sem uso, usadas sem tradução |
| `renomear_chave` | Renomeia chave ou grupo nos JSONs e no código |
| `remover_chaves` | Remove de todos os idiomas, recusando se ainda estiver em uso |

E um prompt, **`migrar_componente`**, com o passo a passo e a convenção de nomes. No Claude Code ele aparece como `/mcp__ngx-translate__migrar_componente`.

## Como usar no dia a dia

Peça em linguagem natural:

- "Migre `src/app/clientes` para o ngx-translate, com prefixo CLIENTES, em pt-BR, en e es."
- "Quais componentes ainda têm texto fixo? Faça os 5 com mais textos."
- "Renomeie o grupo USER para USUARIO."
- "O que está faltando em inglês? Traduza."
- "Remova as chaves sem uso, mas me mostre a lista antes."

Uma boa prática é migrar **uma feature por vez** e revisar o diff no git antes de commitar.

## Verificação na CI

```bash
node tools/ngx-translate-mcp/src/cli.mjs verificar --raiz .
```

Termina com código 1 se faltar tradução em algum idioma, se houver chave usada no código sem tradução ou se houver texto fixo nos templates. Use `--ignorar-textos-fixos` enquanto a migração não termina.

## Limites conhecidos

- Chaves montadas em tempo de execução só são reconhecidas no formato `'PREFIXO.' + valor` ou `` `PREFIXO.${valor}` ``; outras podem aparecer como "possivelmente sem uso".
- Textos em código TypeScript (toasts, `MatSnackBar`, validações) não são detectados automaticamente: peça à IA para tratá-los com `translate.instant()` e use `salvar_traducoes` para as chaves.
- Pluralização/ICU depende do compilador configurado no ngx-translate (ex.: `ngx-translate-messageformat-compiler`).
- Um arquivo por idioma (`pt-BR.json`, `en.json`...). Pastas por namespace não são suportadas.
