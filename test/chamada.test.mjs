// Todo artigo de cluster com produto termina numa chamada para o produto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chamadaDoProduto, produtoDoArtigo, frase } from '../lib/chamada.mjs';
import { renderPage } from '../lib/render.mjs';

const GENBREED = {
  name: 'GenBreed', path: 'https://genbreed.com.br', clusters: ['genetica'],
  about: 'simulador de laboratório de genética: o usuário cruza espécies reais. Plano gratuito disponível.',
};
const NEURO = { name: 'NeuroArt DApp', path: '/neuroart', clusters: ['web3'], about: 'DApp de arte na Base.' };
const fm = (tags) => ({ title: 'T', description: 'D', author: 'Tales Hack', publishedAt: '2026-09-22T13:13:36Z', tags });
const site = { name: 'Hack Tech Farm', baseUrl: 'https://hacktechfarm.com.br', blogBasePath: '/blog' };

test('o produto vem do cluster, que é a primeira tag', () => {
  assert.equal(produtoDoArtigo(fm(['genetica', 'pedigree']), [NEURO, GENBREED]).name, 'GenBreed');
  assert.equal(produtoDoArtigo(fm(['pedigree', 'genetica']), [GENBREED]), null);
  assert.equal(produtoDoArtigo(fm([]), [GENBREED]), null);
});

test('a frase é a primeira da descrição, com maiúscula e ponto', () => {
  assert.equal(frase(GENBREED.about), 'Simulador de laboratório de genética: o usuário cruza espécies reais.');
  assert.equal(frase('sem ponto final'), 'Sem ponto final.');
  assert.ok(frase('a'.repeat(50) + ' ' + 'b'.repeat(300)).length <= 202);
});

test('artigo sem produto não ganha caixa', () => {
  assert.equal(chamadaDoProduto(fm(['saas']), [GENBREED]), '');
});

test('caixa usa as classes do hub e escapa o texto', () => {
  const html = chamadaDoProduto(fm(['web3']), [{ ...NEURO, name: 'Neuro <b>' }]);
  assert.match(html, /<aside class="newsletter"/);
  assert.match(html, /class="btn btn-primary" href="\/neuroart"/);
  assert.match(html, /Neuro &lt;b&gt;/);
  assert.doesNotMatch(html, /target="_blank"/, 'caminho interno abre na mesma aba');
});

test('no artigo, a caixa fica dentro do <article> e o botão leva UTM', () => {
  const html = renderPage({ slug: 'wright', frontmatter: fm(['genetica']), markdown: 'Texto.',
    site: { ...site, ctaProduto: true, products: [GENBREED] } });
  const artigo = html.slice(html.indexOf('<article>'), html.indexOf('</article>'));
  assert.match(artigo, /Experimente o GenBreed/);
  assert.match(artigo, /href="https:\/\/genbreed\.com\.br\/\?utm_source=hub&amp;utm_medium=organic&amp;utm_campaign=genbreed&amp;utm_content=blog-wright"/);
});

test('sem ctaProduto no destino, nada muda (o blog do Posthink já tem a sua)', () => {
  const html = renderPage({ slug: 'x', frontmatter: fm(['genetica']), markdown: 'Texto.',
    site: { ...site, products: [GENBREED] } });
  assert.doesNotMatch(html, /Experimente o GenBreed/);
});
