// RENDERIZAÇÃO — dentro do App, não no site do cliente.
//
// Esta é a peça que torna o produto vendável. No PRD v4 a conversão
// Markdown -> HTML acontecia no build.mjs do cliente, o que obrigava a instalar
// código no repositório dele. Agora o App entrega HTML pronto: o site do cliente
// só precisa servir arquivo estático, coisa que ele já faz.
//
// Consequências diretas:
//   - some a duplicação de validate.mjs em três repositórios;
//   - some o verify-articles.mjs que abortava o build;
//   - o JSON-LD deixa de depender de o cliente ter implementado a derivação.
import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { aplicarUtm, origemPadrao } from './utm.mjs';
import { chamadaDoProduto } from './chamada.mjs';

// Whitelist do PRD §19. É a defesa real contra XSS — a checagem por blacklist
// no validate.mjs é só triagem barata (defeito B3/D12 da auditoria).
const ALLOWED_TAGS = [
  'p', 'br', 'hr', 'h2', 'h3', 'h4', 'strong', 'em', 'del',
  'ul', 'ol', 'li', 'blockquote', 'a', 'code', 'pre',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'figure', 'figcaption',
];

const SANITIZE = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ['href', 'title', 'rel', 'target'],
    img: ['src', 'alt', 'width', 'height', 'loading', 'decoding'],
    code: ['class'],
    th: ['scope'],
    td: ['colspan', 'rowspan'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  // Sem data: e sem javascript: — nem em href nem em src.
  allowProtocolRelative: false,
  transformTags: {
    a: (tagName, attribs) => {
      const href = attribs.href || '';
      const external = /^https?:\/\//i.test(href);
      return {
        tagName: 'a',
        attribs: external
          // PRD §35 pedia "noopener noreferrer". O noreferrer apaga a origem da
          // visita: quem clicasse do blog para um produto de domínio próprio
          // (genbreed.com.br) apareceria no analytics de lá como acesso direto,
          // e o App perderia a prova de que o conteúdo gera tráfego. noopener
          // sozinho já fecha o risco de segurança do target=_blank; a política
          // padrão dos navegadores envia só o domínio, nunca o caminho.
          ? { ...attribs, rel: 'noopener', target: '_blank' }
          : attribs,
      };
    },
    img: (tagName, attribs) => ({
      tagName: 'img',
      attribs: { ...attribs, loading: 'lazy', decoding: 'async' },        // CLS
    }),
    th: (tagName, attribs) => ({
      tagName: 'th',
      attribs: { scope: attribs.scope || 'col' },                         // PRD §33
    }),
  },
};

/** Alteração conta a partir de 24h — abaixo disso é republicação, não revisão. */
export function alteracaoReal({ publishedAt, updatedAt } = {}, minimoHoras = 24) {
  if (!publishedAt || !updatedAt) return false;
  const dt = new Date(updatedAt) - new Date(publishedAt);
  return dt >= minimoHoras * 3600 * 1000;
}

const esc = (s = '') => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/** Deriva Article + FAQPage a partir do HTML já renderizado. */
export function buildJsonLd({ frontmatter, html, url, siteName, authorUrl, logoUrl,
                             orgId, orgName, authorId }) {
  const graph = [{
    '@type': 'BlogPosting',
    headline: frontmatter.title,
    description: frontmatter.description,
    datePublished: frontmatter.publishedAt,
    // Só declara alteração quando ela é real. Uma republicação minutos depois
    // da original gerava dateModified 20 minutos após datePublished — o que
    // não significa nada para o leitor nem para o Google, e ainda desperdiça o
    // sinal de content refresh que o PRD §37 quer usar de verdade.
    dateModified: alteracaoReal(frontmatter) ? frontmatter.updatedAt : frontmatter.publishedAt,
    inLanguage: 'pt-BR',
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    // Com @id, autor e publisher deixam de ser entidades soltas a cada artigo
    // e passam a ser as mesmas que os sites declaram (lib/identidade.mjs).
    author: {
      '@type': 'Person',
      ...(authorId && { '@id': authorId }),
      name: frontmatter.author,
      ...(authorUrl && { url: authorUrl }),
    },
    publisher: {
      '@type': 'Organization',
      ...(orgId && { '@id': orgId }),
      name: orgName || siteName,
      ...(logoUrl && { logo: { '@type': 'ImageObject', url: logoUrl } }),
    },
    keywords: (frontmatter.tags || []).join(', '),
  }];

  // FAQPage: o rich result do Google acabou em 7 de maio de 2026. Mantido
  // porque continua sendo tipo válido do Schema.org e é lido por Bingbot,
  // PerplexityBot e demais crawlers de RAG — que é o objetivo GEO.
  const faq = extractFaq(html);
  if (faq.length >= 2) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: faq.map((q) => ({
        '@type': 'Question',
        name: q.question,
        acceptedAnswer: { '@type': 'Answer', text: q.answer },
      })),
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

/** H3 dentro da seção de FAQ vira pergunta; o parágrafo seguinte, resposta. */
export function extractFaq(html) {
  const faqStart = html.search(/<h2[^>]*>\s*(FAQ|Perguntas Frequentes)/i);
  if (faqStart === -1) return [];
  const section = html.slice(faqStart);
  const out = [];
  // A pergunta não pode atravessar um </h3>. Antes, uma pergunta sem
  // parágrafo logo abaixo (resposta removida na revisão) fazia o `.*?`
  // avançar até o </h3> seguinte, e o JSON-LD publicava duas perguntas
  // coladas com a resposta da segunda (caso real: guia de skills, 31/12/2026).
  const re = /<h3[^>]*>((?:(?!<\/h3>)[\s\S])*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(section))) {
    const question = m[1].replace(/<[^>]+>/g, '').trim();
    const answer = m[2].replace(/<[^>]+>/g, '').trim();
    // Faixa do PRD §6.2 — respostas fora dela degradam a citação.
    if (answer.length >= 40 && answer.length <= 800) out.push({ question, answer });
  }
  return out;
}

/**
 * Markdown -> página HTML completa, pronta para ser servida como arquivo estático.
 * @param {object} shell Template do cliente: { head, headerHtml, footerHtml, bodyEnd }
 *   bodyEnd carrega os <script defer> do site. Fica no fim do body porque a CSP
 *   do cliente é script-src 'self' — script inline não executa, só arquivo.
 */
export function renderPage({ slug, frontmatter, markdown, site, shell = {} }) {
  const dirty = marked.parse(markdown, { gfm: true, breaks: false });
  const url = `${site.baseUrl}${site.blogBasePath}/${slug}`;
  // UTM depois da sanitização, para o link que chega ao app dizer de qual
  // artigo veio (lib/utm.mjs).
  // A chamada do produto entra antes da UTM, para o botão também levar UTM.
  const chamada = site.ctaProduto ? chamadaDoProduto(frontmatter, site.products) : '';
  const body = aplicarUtm(sanitizeHtml(dirty, SANITIZE) + chamada, {
    siteHost: new URL(site.baseUrl).host, slug, source: site.utmSource || origemPadrao(site.baseUrl),
  });

  const jsonLd = buildJsonLd({
    frontmatter, html: body, url,
    siteName: site.name, authorUrl: site.authorUrl, logoUrl: site.logoUrl,
    orgId: site.orgId, orgName: site.orgName, authorId: site.authorId,
  });

  const words = markdown.split(/\s+/).filter(Boolean).length;
  const readingTime = Math.ceil(words / 220);

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(frontmatter.title)}</title>
<meta name="description" content="${esc(frontmatter.description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(frontmatter.title)}">
<meta property="og:description" content="${esc(frontmatter.summary || frontmatter.description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:locale" content="pt_BR">
<meta name="twitter:card" content="summary_large_image">
${site.cssHref ? `<link rel="stylesheet" href="${esc(site.cssHref)}">` : ''}
${shell.head || ''}
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body>
${shell.headerHtml || ''}
<main>
<article>
<h1>${esc(frontmatter.title)}</h1>
<p class="meta">
<time datetime="${esc(frontmatter.publishedAt)}">${frontmatter.publishedAt.slice(0, 10)}</time>
· ${readingTime} min de leitura
${alteracaoReal(frontmatter)
    ? `· atualizado em <time datetime="${esc(frontmatter.updatedAt)}">${frontmatter.updatedAt.slice(0, 10)}</time>` : ''}
</p>
${body}
</article>
</main>
${shell.footerHtml || ''}
${shell.bodyEnd || ''}
</body>
</html>`;
}

/**
 * Índice do blog. Sem ele, /blog/ responde 404 num site estático — e o link
 * "Blog" do menu levaria a lugar nenhum. Gerado pelo App a cada publicação,
 * pelo mesmo motivo dos artigos: o cliente não deve precisar de build.
 */
export function renderIndex({ articles, site, shell = {} }) {
  // A descrição vem do destino (targets.json -> blogDescription). Era fixa
  // ("Artigos técnicos sobre SaaS, Web3 e desenvolvimento.") e aparecia igual
  // no blog do Posthink, que não fala de nada disso.
  // Marcação deliberadamente conservadora: <article> em vez de <ul><li>, e
  // classes que o CSS do cliente não precisa conhecer. A primeira versão usava
  // lista e classes próprias — o site não tinha estilo para elas e o resultado
  // foi um marcador de lista solto e um título que não parecia clicável.
  // Aqui o link é o próprio <h2><a>, que herda a cor de link do site, mais uma
  // linha "Ler artigo" explícita para não depender de estilo nenhum.
  // O título também vem do destino (blogTitle), para a aba e o compartilhamento
  // dizerem do que o blog trata; sem ele, fica o "Blog · Nome" de antes. A
  // descrição aparece ainda como parágrafo sob o <h1>: só na meta tag, o
  // visitante não lê o tema do blog em lugar nenhum da página.
  const titulo = site.blogTitle || `Blog · ${site.name}`;
  const descricao = site.blogDescription || `Artigos do blog ${site.name}.`;
  const url = site.baseUrl + site.blogBasePath;
  const itens = articles.map((a) => {
    const url = `${site.blogBasePath}/${a.slug}`;
    const data = new Date(a.first_published_at || a.content_updated_at);
    return `<article>
  <h2><a href="${esc(url)}">${esc(a.title)}</a></h2>
  <p>${esc(a.description || '')}</p>
  <p><small><time datetime="${data.toISOString()}">${data.toLocaleDateString('pt-BR')}</time>${a.cluster ? ` · ${esc(a.cluster)}` : ''}</small></p>
  <p><a href="${esc(url)}">Ler artigo &rarr;</a></p>
  <hr>
</article>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descricao)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descricao)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:locale" content="pt_BR">
<meta name="twitter:card" content="summary">
${site.cssHref ? `<link rel="stylesheet" href="${esc(site.cssHref)}">` : ''}
${shell.head || ''}
</head>
<body>
${shell.headerHtml || ''}
<main>
<h1>Blog</h1>
${site.blogDescription ? `<p>${esc(site.blogDescription)}</p>\n` : ''}${articles.length ? itens : '<p>Em breve.</p>'}
</main>
${shell.footerHtml || ''}
${shell.bodyEnd || ''}
</body>
</html>`;
}

/** Sitemap só do blog — evita ter que reescrever o sitemap do cliente. */
export function renderSitemap(articles, site) {
  const urls = articles.map((a) => `  <url>
    <loc>${site.baseUrl}${site.blogBasePath}/${a.slug}</loc>
    <lastmod>${new Date(a.content_updated_at || a.first_published_at).toISOString().slice(0, 10)}</lastmod>
  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`;
}
