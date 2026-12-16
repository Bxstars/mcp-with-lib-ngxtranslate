import fs from 'node:fs';
import path from 'node:path';

const PADROES = {
  // Pasta com os arquivos <idioma>.json. Se vazio, é detectada automaticamente.
  pastaTraducoes: '',
  // Pasta onde ficam os componentes (templates .html e .ts).
  pastaCodigo: 'src',
  // Idioma de referência. Se vazio, usa pt-BR, pt ou en (o primeiro que existir).
  idiomaBase: '',
  // "auto" detecta pelo arquivo existente; "aninhada" = { "A": { "B": "..." } }; "plana" = { "A.B": "..." }
  estrutura: 'auto',
  // Ordenar as chaves em ordem alfabética ao salvar (gera diffs maiores na primeira vez).
  ordenarChaves: false,
  // Atributos HTML cujo texto deve ser traduzido.
  atributos: [
    'placeholder', 'title', 'alt', 'aria-label', 'aria-description', 'label',
    'matTooltip', 'tooltip', 'pTooltip', 'header', 'subheader', 'emptyMessage',
  ],
  // Elementos cujo conteúdo nunca é texto traduzível (ex.: ligaduras de ícones).
  ignorarElementos: ['mat-icon', 'script', 'style', 'code', 'pre', 'svg'],
  // Pastas ignoradas ao varrer o código.
  ignorarPastas: ['node_modules', 'dist', '.angular', '.git', 'coverage'],
  // Adiciona TranslatePipe nos imports do componente standalone ao aplicar chaves.
  ajustarImports: true,
};

const CANDIDATAS_TRADUCOES = ['public/i18n', 'src/assets/i18n', 'src/i18n', 'assets/i18n', 'public/assets/i18n'];

export function carregarConfig(raiz) {
  const arquivo = path.join(raiz, '.ngx-translate-mcp.json');
  let doUsuario = {};
  if (fs.existsSync(arquivo)) {
    doUsuario = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  }
  const cfg = { ...PADROES, ...doUsuario, raiz };

  if (!cfg.pastaTraducoes) {
    const achada = CANDIDATAS_TRADUCOES.find((p) => fs.existsSync(path.join(raiz, p)));
    if (!achada) {
      throw new Error(
        `Não encontrei a pasta de traduções (procurei: ${CANDIDATAS_TRADUCOES.join(', ')}). ` +
          'Defina "pastaTraducoes" em .ngx-translate-mcp.json.'
      );
    }
    cfg.pastaTraducoes = achada;
  }
  cfg.pastaTraducoesAbs = path.resolve(raiz, cfg.pastaTraducoes);
  cfg.pastaCodigoAbs = path.resolve(raiz, cfg.pastaCodigo);
  cfg.versaoAngular = detectarVersaoAngular(raiz);
  return cfg;
}

function detectarVersaoAngular(raiz) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8'));
    const v = pkg.dependencies?.['@angular/core'] ?? pkg.devDependencies?.['@angular/core'];
    const m = v && String(v).match(/(\d+)/);
    return m ? Number(m[1]) : 20;
  } catch {
    return 20;
  }
}

/** Garante que um caminho informado pela IA fique dentro do projeto. */
export function resolverDentroDaRaiz(cfg, relativo) {
  const abs = path.resolve(cfg.raiz, relativo);
  const rel = path.relative(cfg.raiz, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Caminho fora do projeto: ${relativo}`);
  }
  return abs;
}

export function listarArquivos(cfg, inicio, extensoes) {
  const saida = [];
  const ignorar = new Set(cfg.ignorarPastas);
  const andar = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (!ignorar.has(ent.name)) andar(path.join(dir, ent.name));
      } else if (extensoes.some((e) => ent.name.endsWith(e))) {
        saida.push(path.join(dir, ent.name));
      }
    }
  };
  const st = fs.statSync(inicio);
  if (st.isFile()) return [inicio];
  andar(inicio);
  return saida.sort();
}
