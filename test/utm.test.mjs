// Link do artigo para app do ecossistema leva UTM; o resto fica como veio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { comUtm, aplicarUtm, origemPadrao } from '../lib/utm.mjs';
import { renderPage } from '../lib/render.mjs';

const hub = { siteHost: 'hacktechfarm.com.br', slug: 'coeficiente-de-endogamia', source: 'hub' };

test('link para app do ecossistema recebe as quatro UTMs do padrão', () => {
  const u = new URL(comUtm('https://genbreed.com.br', hub));
  assert.equal(u.searchParams.get('utm_source'), 'hub');
  assert.equal(u.searchParams.get('utm_medium'), 'organic');
  assert.equal(u.searchParams.get('utm_campaign'), 'genbreed');
  assert.equal(u.searchParams.get('utm_content'), 'blog-coeficiente-de-endogamia');
});

test('www e caminho não atrapalham a campanha', () => {
  const u = new URL(comUtm('https://www.asphalthoops.com.br/torneios?x=1', hub));
  assert.equal(u.searchParams.get('utm_campaign'), 'asphalthoops');
  assert.equal(u.searchParams.get('x'), '1');
  assert.equal(u.pathname, '/torneios');
});

test('link interno, de fora do ecossistema ou já com UTM fica como veio', () => {
  assert.equal(comUtm('https://hacktechfarm.com.br/genbreed', hub), 'https://hacktechfarm.com.br/genbreed');
  assert.equal(comUtm('/blog/outro', hub), '/blog/outro');
  assert.equal(comUtm('https://vercel.com/docs', hub), 'https://vercel.com/docs');
  const manual = 'https://posthink.com.br/?utm_source=linkedin&utm_medium=post&utm_campaign=posthink';
  assert.equal(comUtm(manual, hub), manual);
  assert.equal(comUtm('mailto:hacktechfarm@proton.me', hub), 'mailto:hacktechfarm@proton.me');
});

test('origem padrão: hub no hub, nome do app no blog do app', () => {
  assert.equal(origemPadrao('https://hacktechfarm.com.br'), 'hub');
  assert.equal(origemPadrao('https://posthink.com.br'), 'posthink');
  assert.equal(origemPadrao('https://exemplo.com'), 'blog');
});

test('aplicarUtm troca só o href e mantém o &amp; escapado', () => {
  const html = '<p><a href="https://genbreed.com.br" rel="noopener" target="_blank">GenBreed</a> e <a href="https://vercel.com">Vercel</a></p>';
  const out = aplicarUtm(html, hub);
  assert.match(out, /href="https:\/\/genbreed\.com\.br\/\?utm_source=hub&amp;utm_medium=organic&amp;utm_campaign=genbreed&amp;utm_content=blog-coeficiente-de-endogamia"/);
  assert.match(out, /href="https:\/\/vercel\.com"/);
  assert.match(out, /rel="noopener" target="_blank"/);
});

test('a página renderizada sai com UTM no link do produto', () => {
  const html = renderPage({
    slug: 'wright',
    frontmatter: { title: 'T', description: 'D', author: 'Tales Hack', publishedAt: '2026-09-22T13:13:36Z', tags: [] },
    markdown: 'Simule no [GenBreed](https://genbreed.com.br) ou leia [outro](/blog/outro).',
    site: { name: 'Hack Tech Farm', baseUrl: 'https://hacktechfarm.com.br', blogBasePath: '/blog' },
  });
  assert.match(html, /genbreed\.com\.br\/\?utm_source=hub&amp;utm_medium=organic&amp;utm_campaign=genbreed&amp;utm_content=blog-wright/);
  assert.match(html, /href="\/blog\/outro"/);
});

test('o shell do hub carrega o Vercel Web Analytics por arquivo, sem inline', async () => {
  const shell = JSON.parse(await readFile(fileURLToPath(new URL('../seeds/site-shell.json', import.meta.url)), 'utf8'));
  assert.match(shell.bodyEnd, /<script src="\/_vercel\/insights\/script\.js" defer><\/script>/);
  assert.doesNotMatch(shell.bodyEnd, /<script>/, 'script inline quebra a CSP script-src self do hub');
});

test('link antigo do Asphalt Hoops no endereço da Vercel também ganha UTM', () => {
  const u = new URL(comUtm('https://asphalt-hoops-pwa.vercel.app', hub));
  assert.equal(u.searchParams.get('utm_campaign'), 'asphalthoops');
  assert.equal(u.searchParams.get('utm_source'), 'hub');
});
