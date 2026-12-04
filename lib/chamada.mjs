// Chamada do produto no fim do artigo.
//
// 04/12/2026: os artigos de genética são os únicos do blog com tráfego
// (poligenia, Wright, melanismo, tigre branco, depressão endogâmica), e o
// GenBreed aparecia neles só como um link solto no meio do texto. Quem chegava
// pelo Google lia, fechava e ia embora sem saber que podia simular aquele
// cruzamento. Esta caixa fecha todo artigo de um cluster com o produto dono
// dele: nome, o que faz em uma frase e um botão.
//
// O texto sai do cadastro do produto (tela Produtos), sem chamar o modelo, e
// por isso vale para os artigos já publicados com `npm run rerender`. As
// classes (newsletter, btn btn-primary) são as que o CSS do hub já estiliza.
// Liga por destino (ctaProduto em targets.json): o blog do Posthink já tem a
// sua chamada no shell e não pode ganhar uma segunda.

const esc = (s = '') => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/** O produto dono do cluster do artigo (o cluster é a primeira tag). */
export function produtoDoArtigo(frontmatter = {}, produtos = []) {
  const cluster = String((frontmatter.tags || [])[0] || '').toLowerCase();
  if (!cluster) return null;
  return (produtos || []).find((p) => (p.clusters || []).includes(cluster)) || null;
}

/** Primeira frase da descrição, com maiúscula e no máximo `max` caracteres. */
export function frase(about = '', max = 200) {
  const limpo = String(about).replace(/\s+/g, ' ').trim();
  if (!limpo) return '';
  const fim = limpo.search(/[.!?](\s|$)/);
  let f = fim === -1 ? limpo : limpo.slice(0, fim + 1);
  if (f.length > max) f = `${f.slice(0, max).replace(/\s+\S*$/, '')}…`;
  if (!/[.!?…]$/.test(f)) f += '.';
  return f.charAt(0).toUpperCase() + f.slice(1);
}

/** HTML da chamada, ou '' quando o artigo não pertence a produto nenhum. */
export function chamadaDoProduto(frontmatter, produtos) {
  const p = produtoDoArtigo(frontmatter, produtos);
  if (!p || !p.name || !p.path) return '';
  const externo = /^https?:\/\//i.test(p.path);
  const alvo = externo ? ' target="_blank" rel="noopener"' : '';
  return `
<aside class="newsletter" aria-label="Conheça o ${esc(p.name)}">
<h2>Experimente o ${esc(p.name)}</h2>
<p>${esc(frase(p.about))}</p>
<p><a class="btn btn-primary" href="${esc(p.path)}"${alvo}>Conhecer o ${esc(p.name)}</a></p>
</aside>`;
}
