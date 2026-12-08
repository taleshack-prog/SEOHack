// Ficha técnica das páginas de produto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  avaliarPaginaDeProduto, faqVisivel, sugerirJsonLd, paginasDeProduto, auditarPaginasDeProduto,
} from '../lib/schema-produto.mjs';

const TEXTO = 'palavra '.repeat(200);
const PRODUTO = { nome: 'Posthink', url: 'https://posthink.com.br', sobre: 'Auditoria de LinkedIn.' };

test('página de SPA vazia sem JavaScript é falha: robô de IA não executa JS', () => {
  const html = '<html><head><title>Posthink</title></head><body><div id="root"></div><script src="/a.js"></script></body></html>';
  const r = avaliarPaginaDeProduto(html, PRODUTO);
  assert.ok(r.achados.some((a) => a.estado === 'falha' && /JavaScript/.test(a.texto)));
  assert.equal(r.temProduto, false);
  assert.equal(r.sugestao['@graph'][0]['@type'], 'SoftwareApplication');
});

test('página completa não pede nada', () => {
  const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'SoftwareApplication', name: 'P' }, { '@type': 'FAQPage' }] };
  const html = `<head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><p>${TEXTO}</p></body>`;
  const r = avaliarPaginaDeProduto(html, PRODUTO);
  assert.equal(r.temProduto, true);
  assert.equal(r.temFaq, true);
  assert.ok(r.achados.every((a) => a.estado === 'ok'));
});

test('FAQ visível sem FAQPage vira sugestão com as perguntas que estão na tela', () => {
  const html = `<body><p>${TEXTO}</p>
    <details><summary>O Posthink publica sozinho?</summary><p>Não. Você revisa e aprova cada post antes de sair.</p></details>
    <h3>Funciona para agências?</h3><p>Sim, uma conta gerencia vários perfis de clientes ao mesmo tempo.</p></body>`;
  const r = avaliarPaginaDeProduto(html, PRODUTO);
  assert.equal(r.faq.length, 2);
  const faq = r.sugestao['@graph'].find((n) => n['@type'] === 'FAQPage');
  assert.ok(faq, 'não sugeriu FAQPage');
  assert.equal(faq.mainEntity[0].name, 'O Posthink publica sozinho?');
});

test('sem FAQ visível, não inventa FAQPage', () => {
  const r = avaliarPaginaDeProduto(`<body><p>${TEXTO}</p></body>`, PRODUTO);
  assert.equal(r.sugestao['@graph'].length, 1);
  assert.ok(r.achados.some((a) => /perguntas frequentes visível/.test(a.texto)));
});

test('preço só entra se estiver cadastrado', () => {
  assert.equal(sugerirJsonLd(PRODUTO)['@graph'][0].offers, undefined);
  const com = sugerirJsonLd({ ...PRODUTO, oferta: { preco: 0 } }, { orgId: 'https://hacktechfarm.com.br/#org' });
  assert.equal(com['@graph'][0].offers.price, '0');
  assert.equal(com['@graph'][0].publisher['@id'], 'https://hacktechfarm.com.br/#org');
});

test('faqVisivel ignora título sem interrogação e resposta curta', () => {
  assert.deepEqual(faqVisivel('<h3>Recursos</h3><p>uma lista longa de recursos do produto</p><h3>Grátis?</h3><p>Sim.</p>'), []);
});

test('páginas: produto do banco e do monitor se juntam por URL, sem apagar campo', () => {
  const ps = paginasDeProduto({
    domain: 'hacktechfarm.com.br',
    adapter_config: { baseUrl: 'https://hacktechfarm.com.br',
      products: [{ name: 'Posthink', path: 'https://posthink.com.br/', about: 'do banco' },
                 { name: 'NeuroArt DApp', path: '/neuroart' }] },
  }, { produtos: [{ nome: 'Posthink', url: 'https://posthink.com.br', categoria: 'BusinessApplication', perguntas: ['q um dois'] },
                  { nome: 'ArtHack' }] });
  assert.equal(ps.length, 2, 'repetiu a página ou incluiu produto sem URL');
  const post = ps.find((p) => p.nome === 'Posthink');
  assert.equal(post.categoria, 'BusinessApplication');
  assert.equal(post.sobre, 'do banco');
  assert.ok(ps.some((p) => p.url === 'https://hacktechfarm.com.br/neuroart'));
});

test('falha de rede vira achado, não exceção', async () => {
  const [r] = await auditarPaginasDeProduto([PRODUTO], {
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.match(r.erro, /ECONNREFUSED/);
  assert.ok(r.sugestao);
});
