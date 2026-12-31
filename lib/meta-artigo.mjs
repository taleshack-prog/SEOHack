// Título e descrições de artigo JÁ PUBLICADO: o que aparece no Google e no
// cartão de compartilhamento.
//
// 27/12/2026: o artigo "O que é ArtHack" foi reescrito pela tela de revisão
// (ArtHack é a marca de artista de Tales Hack, não um conceito da HTF), mas o
// título, a meta description e a og:description continuaram dizendo o
// contrário. A tela só editava o corpo: o frontmatter de artigo publicado não
// tinha porta nenhuma. Agora a revisão de artigo no ar mostra os três campos.
// A URL não muda: o slug não é editável.

import { SLUG_SKILLS, CORRECAO_SKILLS } from './correcoes/skills-claude.mjs';

// Correções preparadas pelo agente, por domínio e slug. A tela de revisão
// abre com estes valores já preenchidos e avisa; basta conferir e clicar em
// Republicar. Depois de aplicada, a sugestão é igual ao que está no ar e o
// aviso some sozinho.
export const CORRECOES = {
  'hacktechfarm.com.br': {
    'o-que-e-arthack-entenda-o-conceito': {
      title: 'O Que É ArtHack? A Marca de Artista de Tales Hack',
      description: 'ArtHack é a marca de artista plástico de Tales Hack, fundador da Hack Tech Farm: '
        + 'esculturas e desenhos com material reaproveitado. Veja a relação com o NeuroArt.',
      summary: 'ArtHack não é conceito nem produto da Hack Tech Farm: é a assinatura de Tales Hack '
        + 'como artista plástico. Conheça as obras, o material e a diferença para o NeuroArt DApp.',
    },
    // Título, descrições e seções do corpo (31/12/2026).
    [SLUG_SKILLS]: CORRECAO_SKILLS,
  },
};

// Faixas largas: servem para barrar campo vazio ou colado por engano, não
// para ditar estilo. O Google corta o título perto de 60 caracteres e a
// descrição perto de 160, mas cortar não é erro.
export const LIMITES_META = {
  title: [10, 120],
  description: [50, 300],
  summary: [50, 400],
};

const ROTULO = { title: 'Título', description: 'Descrição', summary: 'Resumo (cartão de compartilhamento)' };

const CAMPOS_META = Object.keys(LIMITES_META);

// ---------------------------------------------------------------------------
// Correção do CORPO de artigo publicado.
//
// 31/12/2026: o guia "Como instalar skills no Claude" subiu para ~200
// impressões por semana com 0 cliques — prometia passo a passo e não dizia
// onde clicar nem em que pasta salvar. O título sozinho não resolve: o texto
// precisa trazer os passos. A correção vem por SEÇÃO (título ## ou ###), e
// não como o artigo inteiro: o agente só enxerga o HTML publicado, então
// trocar o markdown inteiro arriscaria perder links ou trechos que ele não
// vê. Seção não encontrada não é aplicada e a tela avisa.
//
// Operações em `corpo`:
//   { secao: 'Título atual', titulo?: 'Título novo', texto: '...' }
//       troca o conteúdo sob o título até o próximo título de nível igual
//       ou maior (blocos de código são ignorados na busca)
//   { inicio: '...' }
//       insere o texto antes do primeiro título ##, se ainda não estiver lá
//
// As duas são idempotentes: aplicadas sobre o texto já corrigido, não mudam
// nada — é assim que o aviso some depois de republicar.
// ---------------------------------------------------------------------------

const norm = (t) => String(t).replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase();

function titulos(linhas) {
  const out = [];
  let cerca = false;
  linhas.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) { cerca = !cerca; return; }
    const m = !cerca && /^(#{1,6})\s+(.*\S)\s*$/.exec(l);
    if (m) out.push({ i, nivel: m[1].length, texto: m[2] });
  });
  return out;
}

/**
 * Aplica as operações ao markdown.
 * @returns {{markdown:string, faltando:string[]}}
 */
export function aplicarCorpo(markdown = '', ops = []) {
  let md = String(markdown).replace(/\r\n/g, '\n');
  const faltando = [];
  for (const op of ops) {
    if (op.inicio) {
      const texto = op.inicio.trim();
      if (md.includes(texto)) continue;
      const linhas = md.split('\n');
      const h2 = titulos(linhas).find((t) => t.nivel === 2);
      const at = h2 ? h2.i : 0;
      md = [...linhas.slice(0, at), texto, '', ...linhas.slice(at)].join('\n');
      continue;
    }
    const linhas = md.split('\n');
    const ts = titulos(linhas);
    const alvo = new Set([norm(op.secao), op.titulo && norm(op.titulo)].filter(Boolean));
    const k = ts.findIndex((t) => alvo.has(norm(t.texto)));
    if (k === -1) { faltando.push(op.secao); continue; }
    const { i, nivel } = ts[k];
    const fim = ts.slice(k + 1).find((t) => t.nivel <= nivel)?.i ?? linhas.length;
    const cabeca = op.titulo ? `${'#'.repeat(nivel)} ${op.titulo}` : linhas[i];
    const resto = linhas.slice(fim);
    md = [...linhas.slice(0, i), cabeca, '', op.texto.trim(), ...(resto.length ? ['', ...resto] : [])].join('\n');
  }
  return { markdown: md.replace(/\n{3,}/g, '\n\n').trim(), faltando };
}

/**
 * Sugestão preparada para este artigo, ou null se não há ou já foi aplicada.
 * Com `corpo`, devolve também `markdown` (texto corrigido) e `faltando`.
 */
export function sugestaoDe(dominio, slug, frontmatter = {}, markdown = null) {
  const host = String(dominio || '').toLowerCase().replace(/^www\./, '');
  const s = CORRECOES[host]?.[slug];
  if (!s) return null;
  const meta = Object.fromEntries(CAMPOS_META.filter((k) => s[k]).map((k) => [k, s[k]]));
  const metaPendente = Object.keys(meta).some((k) => (frontmatter[k] || '') !== meta[k]);
  let corpo = null;
  if (s.corpo && typeof markdown === 'string') {
    const r = aplicarCorpo(markdown, s.corpo);
    const atual = markdown.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (r.markdown !== atual) corpo = r;
  }
  if (!metaPendente && !corpo) return null;
  return { ...meta, ...(corpo && { markdown: corpo.markdown, faltando: corpo.faltando }) };
}

/**
 * Lê title/description/summary do formulário. Campo ausente mantém o valor
 * atual; campo presente é normalizado (espaços) e conferido contra a faixa.
 * @returns {{ok:true, meta:object, mudou:boolean} | {ok:false, erro:string}}
 */
export function metaDoCorpo(body = {}, atual = {}) {
  const meta = {};
  let mudou = false;
  for (const k of Object.keys(LIMITES_META)) {
    if (typeof body[k] !== 'string') { meta[k] = atual[k]; continue; }
    const v = body[k].replace(/\s+/g, ' ').trim();
    const [min, max] = LIMITES_META[k];
    if (v.length < min || v.length > max) {
      return { ok: false, erro: `${ROTULO[k]}: use de ${min} a ${max} caracteres (tem ${v.length}).` };
    }
    meta[k] = v;
    if (v !== (atual[k] || '')) mudou = true;
  }
  return { ok: true, meta, mudou };
}
