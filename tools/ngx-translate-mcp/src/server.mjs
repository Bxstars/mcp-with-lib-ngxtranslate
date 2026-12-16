#!/usr/bin/env node
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { carregarConfig } from './config.mjs';
import * as nucleo from './nucleo.mjs';

const argRaiz = process.argv.indexOf('--raiz');
const raiz = path.resolve(argRaiz > 0 ? process.argv[argRaiz + 1] : process.env.NGX_TRANSLATE_MCP_RAIZ || process.cwd());

const server = new McpServer(
  { name: 'ngx-translate', version: '1.0.0' },
  {
    instructions:
      'Gerencia as traduções ngx-translate deste projeto Angular. Nunca edite os arquivos <idioma>.json à mão: ' +
      'use salvar_traducoes, renomear_chave e remover_chaves. Para migrar um componente, siga o prompt migrar_componente.',
  }
);

// Cada chamada relê a configuração, para pegar mudanças feitas fora do servidor.
const executar = (fn) => async (args) => {
  try {
    const resultado = fn(carregarConfig(raiz), args);
    return { content: [{ type: 'text', text: JSON.stringify(resultado, null, 2) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: `Erro: ${e.message}` }] };
  }
};

const valoresPorIdioma = z
  .record(z.string(), z.string())
  .describe('Texto por idioma, ex.: { "pt-BR": "Salvar", "en": "Save", "es": "Guardar" }');

server.registerTool(
  'listar_idiomas',
  {
    title: 'Listar idiomas',
    description: 'Mostra a pasta de traduções, o idioma base, os idiomas, quantas chaves cada um tem e os grupos de nível superior (para seguir a convenção de nomes existente).',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  executar((cfg) => nucleo.listarIdiomas(cfg))
);

server.registerTool(
  'buscar_chaves',
  {
    title: 'Buscar chaves',
    description: 'Procura chaves pelo nome ou pelo texto em qualquer idioma (sem diferenciar acentos e maiúsculas). Use antes de criar uma chave nova, para reaproveitar textos que já existem.',
    inputSchema: {
      termo: z.string().describe('Parte da chave ou do texto, ex.: "salvar" ou "BUTTONS."'),
      limite: z.number().int().positive().optional(),
    },
    annotations: { readOnlyHint: true },
  },
  executar((cfg, a) => nucleo.buscarChaves(cfg, a))
);

server.registerTool(
  'encontrar_textos_fixos',
  {
    title: 'Encontrar textos fixos',
    description:
      'Analisa templates Angular (.html e template inline em .component.ts) com o parser oficial do Angular e lista textos e atributos ' +
      '(placeholder, title, alt, aria-label...) que ainda não passam pelo translate. Itens do tipo "interpolacao" misturam texto e {{ expressões }}: ' +
      'crie a chave com parâmetros, ex.: "Olá, {{nome}}!", e passe params na aplicação. O campo "reutilizar" indica chaves que já têm o mesmo texto.',
    inputSchema: {
      caminho: z.string().optional().describe('Arquivo ou pasta, relativo à raiz do projeto. Padrão: a pasta de código inteira.'),
      limite: z.number().int().positive().optional().describe('Máximo de textos detalhados na resposta (padrão 200).'),
    },
    annotations: { readOnlyHint: true },
  },
  executar((cfg, a) => nucleo.encontrarTextosFixos(cfg, a))
);

server.registerTool(
  'salvar_traducoes',
  {
    title: 'Salvar traduções',
    description:
      'Cria ou atualiza várias chaves de uma vez em todos os arquivos de idioma, respeitando a estrutura (aninhada ou plana) e a indentação de cada arquivo. ' +
      'Por padrão não sobrescreve um texto diferente já existente: devolve "conflito". Informe um texto para cada idioma do projeto.',
    inputSchema: {
      traducoes: z
        .array(z.object({ chave: z.string().describe('Ex.: "CLIENTES.LISTA.TITULO"'), valores: valoresPorIdioma }))
        .min(1),
      sobrescrever: z.boolean().optional().describe('Substituir textos já existentes (padrão false).'),
    },
    annotations: { destructiveHint: false, idempotentHint: true },
  },
  executar((cfg, a) => nucleo.salvarTraducoes(cfg, a))
);

server.registerTool(
  'aplicar_no_template',
  {
    title: 'Aplicar chaves no template',
    description:
      'Troca textos fixos de um arquivo pelo pipe translate: texto vira {{ \'CHAVE\' | translate }} e atributo vira [attr]="\'CHAVE\' | translate". ' +
      'As chaves precisam existir antes (salvar_traducoes). Valida o template antes de gravar e adiciona TranslatePipe aos imports do componente standalone.',
    inputSchema: {
      arquivo: z.string().describe('Arquivo .html ou .component.ts, relativo à raiz do projeto.'),
      substituicoes: z
        .array(
          z.object({
            texto: z.string().describe('Texto exatamente como encontrar_textos_fixos devolveu.'),
            chave: z.string(),
            atributo: z.string().optional().describe('Só para textos de atributo, ex.: "placeholder".'),
            params: z.record(z.string(), z.string()).optional().describe('Para interpolações: { "nome": "usuario.nome" } gera translate: { nome: usuario.nome }'),
          })
        )
        .min(1),
    },
    annotations: { destructiveHint: false },
  },
  executar((cfg, a) => nucleo.aplicarNoTemplate(cfg, a))
);

server.registerTool(
  'relatorio_traducoes',
  {
    title: 'Relatório de traduções',
    description: 'Compara os idiomas com o base: chaves faltando, sobrando, iguais ao base (talvez não traduzidas), usadas no código sem tradução e possivelmente sem uso.',
    inputSchema: { limite: z.number().int().positive().optional().describe('Máximo de itens por lista (padrão 50).') },
    annotations: { readOnlyHint: true },
  },
  executar((cfg, a) => nucleo.relatorio(cfg, a))
);

server.registerTool(
  'renomear_chave',
  {
    title: 'Renomear chave',
    description: 'Renomeia uma chave ou um grupo inteiro (ex.: "USER" → "USUARIO") em todos os idiomas e atualiza os literais correspondentes nos .ts e .html.',
    inputSchema: {
      de: z.string(),
      para: z.string(),
      atualizarCodigo: z.boolean().optional().describe('Atualizar também o código (padrão true).'),
    },
  },
  executar((cfg, a) => nucleo.renomearChave(cfg, a))
);

server.registerTool(
  'remover_chaves',
  {
    title: 'Remover chaves',
    description: 'Remove chaves (ou grupos) de todos os idiomas. Recusa se a chave ainda aparece no código, a menos que forcar seja true.',
    inputSchema: { chaves: z.array(z.string()).min(1), forcar: z.boolean().optional() },
    annotations: { destructiveHint: true },
  },
  executar((cfg, a) => nucleo.removerChaves(cfg, a))
);

server.registerPrompt(
  'migrar_componente',
  {
    title: 'Migrar componente para ngx-translate',
    description: 'Passo a passo para tirar os textos fixos de um componente ou pasta e criar as chaves em todos os idiomas.',
    argsSchema: {
      caminho: z.string().describe('Arquivo ou pasta, ex.: src/app/clientes'),
      prefixo: z.string().optional().describe('Prefixo das chaves, ex.: CLIENTES. Se vazio, derive da pasta.'),
    },
  },
  ({ caminho, prefixo }) => ({
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: `Migre os textos fixos de "${caminho}" para o ngx-translate usando as ferramentas do servidor ngx-translate.

1. Chame listar_idiomas para saber os idiomas e a convenção de nomes já usada.
2. Chame encontrar_textos_fixos com caminho "${caminho}".
3. Para cada arquivo:
   a. Se o item tiver "reutilizar", use essa chave em vez de criar outra.
   b. Textos comuns a várias telas (Salvar, Cancelar, Excluir, Sim, Não...) vão em COMMON.* — confira com buscar_chaves.
   c. Os demais seguem ${prefixo ? `o prefixo ${prefixo}` : 'um prefixo derivado da feature/pasta'} + componente + elemento, em MAIÚSCULAS com ponto. Ex.: CLIENTES.FORM.NOME_PLACEHOLDER.
   d. Interpolações viram parâmetros: "Olá, {{ usuario.nome }}!" → texto "Olá, {{nome}}!" e params { "nome": "usuario.nome" }.
   e. Escreva a tradução para todos os idiomas do projeto, mantendo os {{parametros}} intactos.
4. Chame salvar_traducoes com todas as chaves do arquivo de uma vez.
5. Chame aplicar_no_template no arquivo com as substituições.
6. No fim, chame relatorio_traducoes e mostre um resumo: chaves criadas, reaproveitadas e qualquer aviso.

Não edite os arquivos .json à mão. Se aparecer "conflito", escolha outra chave ou pergunte antes de sobrescrever.`,
        },
      },
    ],
  })
);

await server.connect(new StdioServerTransport());
