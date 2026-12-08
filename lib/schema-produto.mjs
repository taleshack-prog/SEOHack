// Ficha técnica das páginas de produto: o que os robôs de IA leem de cada uma.
//
// 08/12/2026 — a auditoria externa deu 88 de prontidão técnica à Hack Tech Farm
// e apontou o que faltava: dado estruturado de "resposta" nas páginas de
// produto. O blog já sai com BlogPosting e FAQPage (lib/render.mjs), mas quem
// pergunta "qual ferramenta usar para X" cai na página do produto, não no
// artigo — e é lá que o robô precisa achar nome, categoria, para que serve e
// perguntas respondidas.
//
// As páginas de produto não são geradas pelo SEOHack (cada app tem o seu
// repositório), então aqui não se publica nada: a tela busca a página como um
// robô busca, diz o que falta e entrega o JSON-LD pronto para colar. Nada é
// inventado: preço só entra se estiver cadastrado, e FAQPage só é sugerido a
// partir de perguntas e respostas que JÁ estão visíveis na página — o Google
// trata FAQ invisível como dado enganoso.
import { lerPagina } from './audit.mjs';
import { hostDe } from './monitor-ia.mjs';

const TIMEOUT_MS = 8000;
// Abaixo disso, sem JavaScript a página é praticamente vazia. Os robôs de IA
// (GPTBot, ClaudeBot, PerplexityBot) não executam JavaScript.
export const MIN_PALAVRAS = 80;

const TIPOS_PRODUTO = ['SoftwareApplication', 'WebApplication', 'MobileApplication', 'Product', 'Service'];

const limpar = (s = '') => String(s).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ').trim();

/**
 * Perguntas e respostas visíveis no HTML, em dois formatos comuns:
 * <details><summary>pergunta</summary>resposta</details> e um título (h2–h4)
 * terminado em "?" seguido de um parágrafo.
 */
export function faqVisivel(html = '') {
  const out = [];
  const ja = new Set();
  const add = (q, a) => {
    const question = limpar(q);
    const answer = limpar(a);
    if (!question.endsWith('?') || ja.has(question)) return;
    if (answer.length < 20 || answer.length > 800) return;
    ja.add(question);
    out.push({ question, answer });
  };
  for (const m of html.matchAll(/<details[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi)) {
    add(m[1], m[2]);
  }
  for (const m of html.matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>\s*(?:<div[^>]*>\s*)?<p[^>]*>([\s\S]*?)<\/p>/gi)) {
    add(m[1], m[2]);
  }
  return out;
}

/**
 * JSON-LD sugerido para a página de um produto.
 *
 * @param {object} produto  { nome, url, sobre, categoria?, oferta?: {preco, moeda} }
 * @param {object} opts     { orgId, faq }
 */
export function sugerirJsonLd(produto = {}, { orgId = null, faq = [] } = {}) {
  const url = produto.url;
  const graph = [{
    '@type': 'SoftwareApplication',
    '@id': `${String(url).replace(/\/+$/, '')}/#software`,
    name: produto.nome,
    url,
    ...(produto.sobre ? { description: String(produto.sobre).slice(0, 300) } : {}),
    applicationCategory: produto.categoria || 'BusinessApplication',
    operatingSystem: 'Web',
    inLanguage: 'pt-BR',
    ...(orgId ? { publisher: { '@id': orgId } } : {}),
    ...(produto.oferta?.preco !== undefined
      ? { offers: { '@type': 'Offer', price: String(produto.oferta.preco),
                    priceCurrency: produto.oferta.moeda || 'BRL' } }
      : {}),
  }];
  if (faq.length >= 2) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: faq.map((q) => ({
        '@type': 'Question', name: q.question,
        acceptedAnswer: { '@type': 'Answer', text: q.answer },
      })),
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

/**
 * Avalia o HTML de uma página de produto. Função pura: o teste chama direto.
 *
 * @returns {{tipos:string[], temProduto:boolean, temFaq:boolean, faq:Array,
 *            palavras:number, achados:Array<{estado:string, texto:string}>, sugestao:object}}
 */
export function avaliarPaginaDeProduto(html = '', produto = {}, { orgId = null } = {}) {
  const p = lerPagina(html);
  const tipos = p.tiposJsonLd;
  const temProduto = tipos.some((t) => TIPOS_PRODUTO.includes(t));
  const temFaq = tipos.includes('FAQPage');
  const faq = faqVisivel(html);
  const achados = [];

  if (p.palavras < MIN_PALAVRAS) {
    achados.push({ estado: 'falha', texto: `só ${p.palavras} palavras sem JavaScript. Os robôs de IA não `
      + 'executam JavaScript: para eles a página está quase vazia. Pré-renderize o texto principal no HTML.' });
  }
  if (tipos.includes('(json inválido)')) {
    achados.push({ estado: 'falha', texto: 'há um bloco JSON-LD que não é JSON válido e é ignorado.' });
  }
  achados.push(temProduto
    ? { estado: 'ok', texto: `ficha do produto presente (${tipos.filter((t) => TIPOS_PRODUTO.includes(t)).join(', ')}).` }
    : { estado: 'falha', texto: 'sem SoftwareApplication nem Product: o robô não sabe que isto é um produto, '
        + 'de que categoria, nem de quem.' });

  if (temFaq) {
    achados.push({ estado: 'ok', texto: 'FAQPage presente.' });
  } else if (faq.length >= 2) {
    achados.push({ estado: 'alerta', texto: `${faq.length} perguntas visíveis na página sem FAQPage. `
      + 'O JSON-LD abaixo já inclui as que estão na tela.' });
  } else {
    achados.push({ estado: 'alerta', texto: 'nenhuma seção de perguntas frequentes visível. Escreva 3 a 5 '
      + 'respostas para as perguntas de compra abaixo, na própria página, e só então marque como FAQPage.' });
  }

  return {
    tipos, temProduto, temFaq, faq, palavras: p.palavras, achados,
    sugestao: sugerirJsonLd(produto, { orgId, faq: temFaq ? [] : faq }),
  };
}

/**
 * Páginas a checar: produtos cadastrados com URL própria, o caminho deles no
 * site do cliente e as páginas do bloco "monitor" — sem repetir URL.
 */
export function paginasDeProduto(client = {}, monitor = null) {
  const cfg = client.adapter_config || {};
  const base = String(cfg.baseUrl || (client.domain ? `https://${client.domain}` : '')).replace(/\/+$/, '');
  const mon = monitor || cfg.monitor || {};
  const porUrl = new Map();
  const add = (p) => {
    if (!p.url || !/^https:\/\//i.test(p.url)) return;
    const chave = p.url.replace(/\/+$/, '').toLowerCase();
    const atual = porUrl.get(chave) || {};
    // O que já foi lido vence, mas campo vazio não apaga o que o outro trouxe.
    const junto = { ...p };
    for (const [k, v] of Object.entries(atual)) if (v !== undefined && v !== null && v !== '') junto[k] = v;
    junto.perguntas = [...new Set([...(atual.perguntas || []), ...(p.perguntas || [])])];
    porUrl.set(chave, junto);
  };
  for (const p of Array.isArray(mon.produtos) ? mon.produtos : []) {
    add({ nome: p.nome, url: p.url, sobre: p.sobre, categoria: p.categoria, oferta: p.oferta,
          perguntas: p.perguntas || [] });
  }
  for (const p of Array.isArray(cfg.products) ? cfg.products : []) {
    const url = /^https:\/\//i.test(p.path || '') ? p.path : (base && p.path ? `${base}${p.path}` : null);
    add({ nome: p.name, url, sobre: p.about, perguntas: p.perguntas || [] });
  }
  return [...porUrl.values()];
}

/** Busca cada página como um robô e avalia. Falha de rede vira achado, não exceção. */
export async function auditarPaginasDeProduto(paginas = [], { fetchImpl = fetch, orgId = null } = {}) {
  return Promise.all(paginas.map(async (produto) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetchImpl(produto.url, {
        signal: ctrl.signal, redirect: 'follow',
        headers: { 'user-agent': 'SEOHack-Produto/1.0 (+https://hacktechfarm.com.br)' },
      });
      const html = await r.text();
      if (!r.ok) {
        return { produto, host: hostDe(produto.url), erro: `respondeu ${r.status}`,
                 sugestao: sugerirJsonLd(produto, { orgId }) };
      }
      return { produto, host: hostDe(produto.url), ...avaliarPaginaDeProduto(html, produto, { orgId }) };
    } catch (err) {
      return { produto, host: hostDe(produto.url),
               erro: err.name === 'AbortError' ? 'tempo esgotado' : err.message,
               sugestao: sugerirJsonLd(produto, { orgId }) };
    } finally {
      clearTimeout(t);
    }
  }));
}
