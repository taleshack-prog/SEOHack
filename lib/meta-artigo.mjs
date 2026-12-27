// Título e descrições de artigo JÁ PUBLICADO: o que aparece no Google e no
// cartão de compartilhamento.
//
// 27/12/2026: o artigo "O que é ArtHack" foi reescrito pela tela de revisão
// (ArtHack é a marca de artista de Tales Hack, não um conceito da HTF), mas o
// título, a meta description e a og:description continuaram dizendo o
// contrário. A tela só editava o corpo: o frontmatter de artigo publicado não
// tinha porta nenhuma. Agora a revisão de artigo no ar mostra os três campos.
// A URL não muda: o slug não é editável.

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

/** Sugestão preparada para este artigo, ou null se não há ou já foi aplicada. */
export function sugestaoDe(dominio, slug, frontmatter = {}) {
  const host = String(dominio || '').toLowerCase().replace(/^www\./, '');
  const s = CORRECOES[host]?.[slug];
  if (!s) return null;
  const pendente = Object.keys(s).some((k) => (frontmatter[k] || '') !== s[k]);
  return pendente ? s : null;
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
