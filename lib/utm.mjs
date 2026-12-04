// UTM nos links do artigo para os apps do ecossistema.
//
// 04/12/2026: 48 artigos no ar e nenhum link para app levava UTM. O leitor que
// saía do artigo de endogamia para o GenBreed chegava lá como "referrer
// hacktechfarm.com.br", sem dizer de qual artigo, e o cadastro que viesse
// depois não tinha como ser atribuído ao blog. O padrão de UTMs do ecossistema
// (marketing/padrao-utm.md) já pedia utm_source=hub para os links do hub, mas o
// motor nunca o aplicou.
//
// A regra roda na renderização, depois da sanitização: vale para todo artigo
// novo e, com `npm run rerender`, para os que já estão no ar, sem tocar no
// markdown guardado no banco.

/** Domínio do ecossistema → utm_campaign, conforme o padrão de UTMs. */
export const CAMPANHAS = {
  'posthink.com.br': 'posthink',
  'genbreed.com.br': 'genbreed',
  'neuroartdapp.com.br': 'neuroart',
  'asphalthoops.com.br': 'asphalthoops',
  // Artigos antigos apontam para o endereço da Vercel, não para o domínio.
  'asphalt-hoops-pwa.vercel.app': 'asphalthoops',
  'secondsoul.com.br': 'secondsoul',
  'taleshack.com.br': 'taleshack-esculturas',
  'hacktechfarm.com.br': 'htf',
  'tea-app-khaki.vercel.app': 'pontevisual',
};

const semWww = (h) => String(h || '').toLowerCase().replace(/^www\./, '');

/** utm_campaign do link, ou null se não for app do ecossistema. */
export function campanhaDe(url) {
  try {
    return CAMPANHAS[semWww(new URL(url).host)] || null;
  } catch {
    return null;
  }
}

/**
 * utm_source quando o destino não define um: o hub é `hub`, como no padrão;
 * o blog de um app leva o nome do app (o do Posthink sai como `posthink`).
 */
export function origemPadrao(baseUrl) {
  try {
    const host = semWww(new URL(baseUrl).host);
    if (host === 'hacktechfarm.com.br') return 'hub';
    return CAMPANHAS[host] || 'blog';
  } catch {
    return 'hub';
  }
}

/**
 * Acrescenta UTM a um link absoluto para outro site do ecossistema.
 * Link para o próprio site, para fora do ecossistema ou que já tem UTM volta
 * como veio: UTM em link interno apaga a origem real da visita (regra 3 do
 * padrão) e UTM posto à mão por alguém vale mais que o automático.
 */
export function comUtm(href, { siteHost, slug, source = 'hub', medium = 'organic' } = {}) {
  let url;
  try { url = new URL(href); } catch { return href; }
  if (!/^https?:$/.test(url.protocol)) return href;
  if (siteHost && semWww(url.host) === semWww(siteHost)) return href;
  const campanha = CAMPANHAS[semWww(url.host)];
  if (!campanha) return href;
  if ([...url.searchParams.keys()].some((k) => k.toLowerCase().startsWith('utm_'))) return href;

  url.searchParams.set('utm_source', source);
  url.searchParams.set('utm_medium', medium);
  url.searchParams.set('utm_campaign', campanha);
  if (slug) url.searchParams.set('utm_content', `blog-${slug}`);
  return url.toString();
}

/** Aplica comUtm a todo href de <a> no HTML já sanitizado. */
export function aplicarUtm(html, opcoes = {}) {
  return String(html).replace(/(<a\b[^>]*\bhref=")([^"]+)(")/gi, (m, antes, href, depois) => {
    // O sanitize-html entrega o href com & escapado como &amp;.
    const cru = href.replace(/&amp;/g, '&');
    const novo = comUtm(cru, opcoes);
    return novo === cru ? m : `${antes}${novo.replace(/&/g, '&amp;')}${depois}`;
  });
}
