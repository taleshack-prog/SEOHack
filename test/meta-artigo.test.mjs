// 27/12/2026: título e descrições de artigo publicado passaram a ser
// editáveis na revisão, com correções preparadas pelo agente.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CORRECOES, sugestaoDe, metaDoCorpo, LIMITES_META } from '../lib/meta-artigo.mjs';
import { validateArticle } from '../lib/validate.mjs';

const SLUG = 'o-que-e-arthack-entenda-o-conceito';

test('sugestão aparece enquanto não aplicada e some depois', () => {
  const antigo = { title: 'O Que É ArtHack? Entenda o Conceito', description: 'x', summary: 'y' };
  assert.ok(sugestaoDe('hacktechfarm.com.br', SLUG, antigo));
  assert.ok(sugestaoDe('www.hacktechfarm.com.br', SLUG, antigo));
  assert.equal(sugestaoDe('hacktechfarm.com.br', SLUG, { ...CORRECOES['hacktechfarm.com.br'][SLUG] }), null);
  assert.equal(sugestaoDe('posthink.com.br', SLUG, antigo), null);
});

test('a correção do ArtHack não chama mais ArtHack de conceito da HTF', () => {
  const c = CORRECOES['hacktechfarm.com.br'][SLUG];
  for (const k of Object.keys(LIMITES_META)) {
    const [min, max] = LIMITES_META[k];
    assert.ok(c[k].length >= min && c[k].length <= max, `${k} fora da faixa: ${c[k].length}`);
    assert.doesNotMatch(c[k], /conceito da|abordagem da|metodologia/i);
  }
  assert.match(c.description, /marca de artista/);
});

test('metaDoCorpo: ausente mantém, vazio recusa, espaços normalizados', () => {
  const atual = { title: 'Título antigo bom', description: 'd'.repeat(60), summary: 's'.repeat(60) };
  const r = metaDoCorpo({}, atual);
  assert.ok(r.ok); assert.equal(r.mudou, false); assert.equal(r.meta.title, atual.title);
  assert.equal(metaDoCorpo({ title: '  ' }, atual).ok, false);
  const n = metaDoCorpo({ title: '  Novo   título  certo ' }, atual);
  assert.equal(n.meta.title, 'Novo título certo'); assert.equal(n.mudou, true);
});

test('frontmatter com a correção continua válido', () => {
  const c = CORRECOES['hacktechfarm.com.br'][SLUG];
  const fm = { ...c, author: 'Tales Hack', publishedAt: '2026-10-02T09:01:16Z',
               updatedAt: '2026-12-27T14:00:00Z', tags: ['arthack'], draft: false };
  const r = validateArticle({ slug: SLUG, frontmatter: fm, markdown: 'texto' }, {});
  assert.deepEqual(r.errors.filter((e) => e.rule.startsWith('frontmatter')), []);
});
