import fs from 'node:fs';
import path from 'node:path';
import { listarArquivos, resolverDentroDaRaiz } from './config.mjs';
import { Traducoes, REGEX_CHAVE, normalizar } from './traducoes.mjs';
import { analisarArquivo, aplicarSubstituicoes } from './templates.mjs';
import { varrerUso, renomearNoCodigo } from './uso.mjs';

const rel = (cfg, p) => path.relative(cfg.raiz, p).split(path.sep).join('/');

export function listarIdiomas(cfg) {
  const t = new Traducoes(cfg);
  return {
    raiz: cfg.raiz,
    pastaTraducoes: cfg.pastaTraducoes,
    pastaCodigo: cfg.pastaCodigo,
    idiomaBase: t.base,
    idiomas: t.idiomas().map((i) => ({
      idioma: i,
      chaves: t.plano(i).size,
      estrutura: t.arquivos.get(i).plana ? 'plana' : 'aninhada',
    })),
    gruposDeNivelSuperior: [...new Set([...t.plano(t.base).keys()].map((k) => k.split('.')[0]))].slice(0, 80),
  };
}

export function buscarChaves(cfg, { termo, limite = 30 }) {
  const t = new Traducoes(cfg);
  const alvo = normalizar(termo);
  const planos = Object.fromEntries(t.idiomas().map((i) => [i, t.plano(i)]));
  const todas = new Set(Object.values(planos).flatMap((p) => [...p.keys()]));
  const achadas = [];
  for (const chave of todas) {
    const valores = Object.fromEntries(t.idiomas().map((i) => [i, planos[i].get(chave) ?? null]));
    const casa = normalizar(chave).includes(alvo) || Object.values(valores).some((v) => v != null && normalizar(v).includes(alvo));
    if (casa) achadas.push({ chave, valores });
  }
  return { total: achadas.length, resultados: achadas.slice(0, limite) };
}

export function encontrarTextosFixos(cfg, { caminho, limite = 200 }) {
  const t = new Traducoes(cfg);
  const indice = new Map();
  for (const [k, v] of t.plano(t.base)) {
    if (typeof v !== 'string') continue;
    const n = normalizar(v);
    if (!indice.has(n)) indice.set(n, []);
    indice.get(n).push(k);
  }
  const inicio = caminho ? resolverDentroDaRaiz(cfg, caminho) : cfg.pastaCodigoAbs;
  const arquivos = listarArquivos(cfg, inicio, ['.html', '.component.ts']);
  const saida = [];
  let total = 0;
  for (const arq of arquivos) {
    const { itens, erros } = analisarArquivo(cfg, arq);
    if (!itens.length && !erros.length) continue;
    total += itens.length;
    saida.push({
      arquivo: rel(cfg, arq),
      ...(erros.length ? { errosDeTemplate: erros } : {}),
      itens: itens.map(({ inicio: _i, fim: _f, ...i }) => {
        const reutilizar = indice.get(normalizar(i.texto));
        return reutilizar ? { ...i, reutilizar } : i;
      }),
    });
  }
  // Limita o tamanho da resposta para não estourar o contexto da IA.
  let restante = limite;
  const cortada = [];
  for (const a of saida) {
    if (restante <= 0) break;
    cortada.push({ ...a, itens: a.itens.slice(0, restante) });
    restante -= a.itens.length;
  }
  return {
    idiomaBase: t.base,
    totalArquivos: saida.length,
    totalTextos: total,
    resumoPorArquivo: saida.map((a) => ({ arquivo: a.arquivo, textos: a.itens.length })),
    arquivos: cortada,
    truncado: total > limite,
  };
}

export function salvarTraducoes(cfg, { traducoes, sobrescrever = false }) {
  const t = new Traducoes(cfg);
  const idiomas = t.idiomas();
  const planoBase = t.plano(t.base);
  const resultado = [];
  for (const { chave, valores } of traducoes) {
    if (!REGEX_CHAVE.test(chave)) {
      resultado.push({ chave, status: 'erro', motivo: 'chave inválida: use letras, números, _ ou - separados por ponto' });
      continue;
    }
    const desconhecidos = Object.keys(valores).filter((i) => !idiomas.includes(i));
    const faltando = idiomas.filter((i) => valores[i] == null || valores[i] === '');
    const alteracoes = [];
    const conflitos = [];
    const anteriores = [];
    try {
      for (const [idioma, valor] of Object.entries(valores)) {
        if (!idiomas.includes(idioma)) continue;
        const atual = t.obter(idioma, chave);
        if (atual === valor) continue;
        if (atual !== undefined && !sobrescrever) {
          conflitos.push({ idioma, atual, proposto: valor });
          continue;
        }
        anteriores.push([idioma, atual]);
        t.definir(idioma, chave, valor);
        alteracoes.push(idioma);
      }
    } catch (e) {
      // Desfaz o que já foi alterado nesta chave, para não deixar idiomas pela metade.
      for (const [idioma, atual] of anteriores) {
        if (atual === undefined) t.remover(idioma, chave);
        else t.definir(idioma, chave, atual);
      }
      resultado.push({ chave, status: 'erro', motivo: e.message });
      continue;
    }
    const duplicadas = valores[t.base]
      ? [...planoBase].filter(([k, v]) => k !== chave && typeof v === 'string' && normalizar(v) === normalizar(valores[t.base])).map(([k]) => k)
      : [];
    resultado.push({
      chave,
      status: conflitos.length ? 'conflito' : alteracoes.length ? 'salva' : 'sem mudança',
      ...(alteracoes.length ? { idiomasAlterados: alteracoes } : {}),
      ...(conflitos.length ? { conflitos, dica: 'já existe com outro texto; use sobrescrever: true ou outra chave' } : {}),
      ...(faltando.length ? { idiomasSemTexto: faltando } : {}),
      ...(desconhecidos.length ? { idiomasIgnorados: desconhecidos } : {}),
      ...(duplicadas.length ? { mesmoTextoEm: duplicadas } : {}),
    });
  }
  return { arquivosGravados: t.salvar(), resultado };
}

export function aplicarNoTemplate(cfg, { arquivo, substituicoes }) {
  const t = new Traducoes(cfg);
  const semChave = substituicoes.filter((s) => t.obter(t.base, s.chave) === undefined).map((s) => s.chave);
  if (semChave.length) {
    return { gravado: false, erro: `Chaves inexistentes no idioma base (${t.base}): ${semChave.join(', ')}. Rode salvar_traducoes antes.` };
  }
  const abs = resolverDentroDaRaiz(cfg, arquivo);
  if (!fs.existsSync(abs)) return { gravado: false, erro: `Arquivo não encontrado: ${arquivo}` };
  return aplicarSubstituicoes(cfg, abs, substituicoes);
}

export function relatorio(cfg, { limite = 50 } = {}) {
  const t = new Traducoes(cfg);
  const base = t.plano(t.base);
  const { usadas, prefixos } = varrerUso(cfg);
  const corta = (arr) => ({ total: arr.length, itens: arr.slice(0, limite) });

  const porIdioma = {};
  for (const idioma of t.idiomas()) {
    if (idioma === t.base) continue;
    const p = t.plano(idioma);
    porIdioma[idioma] = {
      faltando: corta([...base.keys()].filter((k) => p.get(k) == null || p.get(k) === '')),
      sobrando: corta([...p.keys()].filter((k) => !base.has(k))),
      igualAoBase: corta([...base].filter(([k, v]) => typeof v === 'string' && /\p{L}{3,}/u.test(v) && p.get(k) === v).map(([k]) => k)),
    };
  }
  const usadasSemTraducao = [...usadas.keys()]
    .filter((k) => !base.has(k) && ![...base.keys()].some((b) => b.startsWith(k + '.')))
    .map((k) => ({ chave: k, arquivos: [...usadas.get(k)].slice(0, 5) }));
  const usadaDinamicamente = (k) => [...prefixos].some((p) => k.startsWith(p));
  const possivelmenteSemUso = [...base.keys()].filter((k) => !usadas.has(k) && !usadaDinamicamente(k));

  return {
    idiomaBase: t.base,
    chavesNoBase: base.size,
    vaziasNoBase: corta([...base].filter(([, v]) => v === '' || v == null).map(([k]) => k)),
    porIdioma,
    usadasNoCodigoSemTraducao: corta(usadasSemTraducao),
    possivelmenteSemUso: {
      ...corta(possivelmenteSemUso),
      observacao: 'Chaves montadas em tempo de execução que não seguem o padrão PREFIXO. + valor não são detectadas; confira antes de remover.',
    },
    prefixosDinamicos: [...prefixos],
  };
}

export function renomearChave(cfg, { de, para, atualizarCodigo = true }) {
  if (!REGEX_CHAVE.test(para)) return { ok: false, erro: 'chave de destino inválida' };
  const t = new Traducoes(cfg);
  const existentes = new Set([...t.plano(t.base).keys()]);
  const movidas = [];
  for (const idioma of t.idiomas()) {
    const plano = t.plano(idioma);
    const afetadas = [...plano.keys()].filter((k) => k === de || k.startsWith(de + '.'));
    for (const k of afetadas) {
      const destino = para + k.slice(de.length);
      if (t.obter(idioma, destino) !== undefined) return { ok: false, erro: `Já existe ${destino} em ${idioma}; nada foi alterado.` };
    }
    t.remover(idioma, de);
    for (const k of afetadas) t.definir(idioma, para + k.slice(de.length), plano.get(k));
    if (afetadas.length) movidas.push({ idioma, chaves: afetadas.length });
  }
  if (!movidas.length) return { ok: false, erro: `Chave não encontrada: ${de}` };
  const arquivosGravados = t.salvar();
  const codigo = atualizarCodigo ? renomearNoCodigo(cfg, de, para, existentes) : [];
  return { ok: true, movidas, arquivosGravados, arquivosDeCodigoAlterados: codigo };
}

export function removerChaves(cfg, { chaves, forcar = false }) {
  const t = new Traducoes(cfg);
  const { usadas, prefixos } = varrerUso(cfg);
  const casaPrefixo = (c) => [...prefixos].filter((p) => (c + '.').startsWith(p) || p.startsWith(c + '.'));
  const emUso = chaves.filter((c) => [...usadas.keys()].some((u) => u === c || u.startsWith(c + '.')));
  const dinamicas = chaves.filter((c) => !emUso.includes(c) && casaPrefixo(c).length);
  if ((emUso.length || dinamicas.length) && !forcar) {
    return {
      ok: false,
      erro: 'Algumas chaves ainda são usadas no código; use forcar: true para remover mesmo assim.',
      emUso: emUso.map((c) => ({ chave: c, arquivos: [...(usadas.get(c) ?? [])] })),
      usoDinamico: dinamicas.map((c) => ({ chave: c, prefixos: casaPrefixo(c) })),
    };
  }
  const removidas = [];
  for (const chave of chaves) {
    const idiomas = t.idiomas().filter((i) => t.remover(i, chave) !== undefined);
    removidas.push({ chave, idiomas });
  }
  return { ok: true, removidas, arquivosGravados: t.salvar() };
}
