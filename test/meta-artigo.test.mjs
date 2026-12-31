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

// 31/12/2026: correção do corpo por seção (guia de skills).
import { aplicarCorpo } from '../lib/meta-artigo.mjs';
import { SLUG_SKILLS, CORRECAO_SKILLS } from '../lib/correcoes/skills-claude.mjs';

const MD = [
  '## Primeira',
  'Texto um.',
  '',
  '## Segunda',
  'Texto velho.',
  '',
  '```',
  '# não é título',
  '```',
  '',
  'Mais texto velho.',
  '',
  '## Terceira',
  'Fica igual.',
  '',
  '## Perguntas Frequentes',
  '',
  '### Pergunta A?',
  '',
  '### Pergunta B?',
  'Resposta B.',
].join('\n');

test('aplicarCorpo troca só a seção, ignora # dentro de código e é idempotente', () => {
  const ops = [
    { inicio: 'Resposta curta aqui.' },
    { secao: 'Segunda', titulo: 'Segunda nova', texto: 'Texto novo.' },
    { secao: 'Pergunta A?', texto: 'Resposta A.' },
    { secao: 'Não existe', texto: 'x' },
  ];
  const r = aplicarCorpo(MD, ops);
  assert.deepEqual(r.faltando, ['Não existe']);
  assert.match(r.markdown, /^Resposta curta aqui\.\n\n## Primeira/);
  assert.match(r.markdown, /## Segunda nova\n\nTexto novo\.\n\n## Terceira\nFica igual\./);
  assert.doesNotMatch(r.markdown, /Texto velho|não é título/);
  assert.match(r.markdown, /### Pergunta A\?\n\nResposta A\.\n\n### Pergunta B\?\nResposta B\./);
  assert.equal(aplicarCorpo(r.markdown, ops).markdown, r.markdown);
});

test('sugestão de corpo aparece até ser aplicada', () => {
  const fm = { title: 'Como Instalar Skills no Claude: Guia Passo a Passo' };
  const md = '## Passo a Passo: Instalando uma Skill no Claude.ai\nVago.\n\n## Fim\nok';
  const s = sugestaoDe('hacktechfarm.com.br', SLUG_SKILLS, fm, md);
  assert.ok(s.markdown.includes('Upload plugin'));
  const fmNovo = { title: s.title, description: s.description, summary: s.summary };
  assert.equal(sugestaoDe('hacktechfarm.com.br', SLUG_SKILLS, fmNovo, s.markdown), null);
});

test('correção do guia de skills: faixas, FAQ citável e caminhos certos', () => {
  const c = CORRECAO_SKILLS;
  for (const k of Object.keys(LIMITES_META)) {
    const [min, max] = LIMITES_META[k];
    assert.ok(c[k].length >= min && c[k].length <= max, `${k} fora da faixa: ${c[k].length}`);
  }
  const tudo = c.corpo.map((o) => o.texto || o.inicio).join('\n');
  assert.match(tudo, /~\/\.claude\/skills\//);
  assert.match(tudo, /Plugins > Add > Upload plugin/);
  assert.match(tudo, /\/reload-skills/);
  assert.doesNotMatch(tudo, /Configurações > Capacidades > Skills/);
  // Respostas do FAQ precisam caber na faixa do JSON-LD (lib/render.mjs).
  for (const o of c.corpo.filter((x) => x.secao?.endsWith('?'))) {
    assert.ok(o.texto.length >= 40 && o.texto.length <= 800, o.secao);
    assert.ok(!o.texto.includes('\n'), `${o.secao}: resposta de FAQ em um parágrafo só`);
  }
});
