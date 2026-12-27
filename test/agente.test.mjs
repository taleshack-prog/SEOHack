// Acesso do agente de gestão (09/12/2026): o Tales aprova, o agente executa.
// O que estes testes guardam é o limite do token: ler tudo, escrever só
// aprovar/recusar tema que está esperando, e nada muda sem PAUTA_APROVACAO.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const TOKEN = 'x'.repeat(40);
const QUERIES = [];

mock.module('../lib/db.mjs', {
  namedExports: {
    sql: (strings, ...vals) => {
      const q = strings.join('?').replace(/\s+/g, ' ');
      QUERIES.push({ q, vals });
      if (/UPDATE topics/.test(q)) return Promise.resolve([{ id: '11111111-1111-1111-1111-111111111111', topic: 'tema' }]);
      if (/status = 'needs_human' ORDER BY created_at/.test(q)) {
        return Promise.resolve([{ slug: 'a', title: 'A', markdown: 'texto <!-- OPERATOR_NOTE: conte um caso -->' }]);
      }
      if (/ai_citations/.test(q)) return Promise.reject(new Error('column "intent" does not exist'));
      if (/v_budget_status/.test(q)) return Promise.resolve([{ spent_usd: '1.5', monthly_budget_usd: '20' }]);
      if (/SUM\(impressions\)/.test(q)) return Promise.resolve([{ impressoes: 10, cliques: 1 }]);
      return Promise.resolve([]);
    },
    getClient: async () => ({ id: 'c1', name: 'HTF', domain: 'hacktechfarm.com.br',
      adapter_config: { baseUrl: 'https://hacktechfarm.com.br', products: [{ name: 'Posthink', path: '/p', about: 'curto' }] } }),
    listClients: async () => [{ name: 'HTF', domain: 'hacktechfarm.com.br' }],
  },
});

const { conferirToken, pautaExigeAprovacao, idsDoCorpo } = await import('../lib/agente.mjs');
const estado = (await import('../api/agente/estado.mjs')).default;
const acao = (await import('../api/agente/acao.mjs')).default;

function fakeRes() {
  const r = { statusCode: 0, headers: {}, body: '' };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.end = (b = '') => { r.body = b; };
  r.json = () => JSON.parse(r.body);
  return r;
}
const req = (extra = {}) => ({ method: 'GET', headers: { authorization: `Bearer ${TOKEN}`, host: 'seo.test' }, query: {}, ...extra });

test('token: ausente ou curto = 503, errado = 401, certo = ok', () => {
  assert.equal(conferirToken(req(), {}).status, 503);
  assert.equal(conferirToken(req(), { AGENTE_TOKEN: 'curto' }).status, 503);
  assert.equal(conferirToken({ headers: { authorization: 'Bearer errado' } }, { AGENTE_TOKEN: TOKEN }).status, 401);
  assert.equal(conferirToken({ headers: {} }, { AGENTE_TOKEN: TOKEN }).status, 401);
  assert.ok(conferirToken(req(), { AGENTE_TOKEN: TOKEN }).ok);
});

test('aprovação só liga com PAUTA_APROVACAO=agente', () => {
  assert.equal(pautaExigeAprovacao({}), false);
  assert.equal(pautaExigeAprovacao({ PAUTA_APROVACAO: 'agente' }), true);
  assert.equal(pautaExigeAprovacao({ PAUTA_APROVACAO: ' Agente ' }), true);
  assert.equal(pautaExigeAprovacao({ PAUTA_APROVACAO: '1' }), false);
});

test('ids: só uuid, sem repetição', () => {
  const u = '11111111-1111-1111-1111-111111111111';
  assert.deepEqual(idsDoCorpo([u, u, 'drop table', '']), [u]);
  assert.deepEqual(idsDoCorpo(u), [u]);
  assert.deepEqual(idsDoCorpo(undefined), []);
});

test('estado: sem token não lê o banco', async () => {
  process.env.AGENTE_TOKEN = TOKEN;
  QUERIES.length = 0;
  const res = fakeRes();
  await estado(req({ headers: { authorization: 'Bearer outro' } }), res);
  assert.equal(res.statusCode, 401);
  assert.equal(QUERIES.length, 0);
});

test('estado: bloco que falha não derruba o relatório', async () => {
  process.env.AGENTE_TOKEN = TOKEN;
  const res = fakeRes();
  await estado(req(), res);
  assert.equal(res.statusCode, 200);
  const j = res.json();
  assert.equal(j.ok, true);
  assert.match(j.citacoesCompra14d.erro, /intent/);
  assert.equal(j.custo.gastoMes, 1.5);
  assert.equal(j.artigosSegurados[0].revisar, 'https://seo.test/review/a');
  assert.equal(j.produtos[0].temDescricao, false);
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('acao: só aprovar/recusar e só tema pending', async () => {
  process.env.AGENTE_TOKEN = TOKEN;
  const u = '11111111-1111-1111-1111-111111111111';
  const v = '22222222-2222-2222-2222-222222222222';

  let res = fakeRes();
  await acao(req({ method: 'POST', body: { acao: 'publicar', ids: [u] } }), res);
  assert.equal(res.statusCode, 400);

  res = fakeRes();
  await acao(req({ method: 'GET' }), res);
  assert.equal(res.statusCode, 405);

  QUERIES.length = 0;
  res = fakeRes();
  await acao(req({ method: 'POST', body: { acao: 'aprovar', ids: [u, v] } }), res);
  assert.equal(res.statusCode, 200);
  const upd = QUERIES.find((x) => /UPDATE topics/.test(x.q));
  assert.match(upd.q, /status = 'pending'/, 'aprovaria tema que não estava esperando');
  assert.match(upd.q, /client_id = \?/);
  assert.deepEqual(res.json().ignorados, [v]);
});

test('pesquisa: status do tema vem da chave, não fixo em approved', async () => {
  const src = await readFile(fileURLToPath(new URL('../api/cron/research.mjs', import.meta.url)), 'utf8');
  assert.match(src, /pautaExigeAprovacao\(\)/);
  assert.doesNotMatch(src, /\$\{t\.score\}, 'approved', NOW\(\)/);
});

test('calendário: pesquisa na sexta, antes do resumo; conteúdo na segunda', async () => {
  const j = JSON.parse(await readFile(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));
  const s = (p) => j.crons.find((c) => c.path === p).schedule;
  assert.equal(s('/api/cron/research'), '0 21 * * 5');
  assert.equal(s('/api/cron/content'), '0 9 * * 1');
  assert.ok(j.functions['api/agente/estado.mjs']);
});

// --- sugerir (14/12/2026) ---
const { temasDoCorpo } = await import('../lib/agente.mjs');

test('temas: limpa, deduplica, tipo válido, máximo 10', () => {
  const r = temasDoCorpo([
    { topico: '  prompts   para advogados ', cluster: 'Claude Já', tipo: 'commercial' },
    { topico: 'Prompts para advogados', cluster: 'x' },
    { topico: 'curto' },
    { topico: 'como instalar skills no Claude', tipo: 'drop table', pilar: 'sim' },
  ]);
  assert.deepEqual(r, [
    { topico: 'prompts para advogados', cluster: 'claude-ja', tipo: 'commercial', pilar: false },
    { topico: 'como instalar skills no Claude', cluster: null, tipo: 'informational', pilar: false },
  ]);
  assert.equal(temasDoCorpo(Array.from({ length: 15 }, (_, i) => ({ topico: `tema número ${i}` }))).length, 10);
  assert.deepEqual(temasDoCorpo('x'), []);
});

test('sugerir: insere só pending e não sobrescreve tema existente', async () => {
  process.env.AGENTE_TOKEN = TOKEN;
  QUERIES.length = 0;
  const res = fakeRes();
  await acao(req({ method: 'POST', body: { acao: 'sugerir', temas: [{ topico: 'prompts para professores', cluster: 'claude', tipo: 'commercial' }] } }), res);
  assert.equal(res.statusCode, 200);
  const ins = QUERIES.find((x) => /INSERT INTO topics/.test(x.q));
  assert.match(ins.q, /'pending'/);
  assert.match(ins.q, /ON CONFLICT \(client_id, topic_norm\) DO NOTHING/);
  assert.doesNotMatch(ins.q, /'approved'/);
});

test('nota de aprovação do agente não aparece como falha na fila', async () => {
  const { ehNotaDeAprovacao } = await import('../lib/agente.mjs');
  assert.ok(ehNotaDeAprovacao('aprovado pelo Tales via agente: pauta de 25/12'));
  assert.ok(ehNotaDeAprovacao('sugerido pelo agente, espera aprovação'));
  assert.equal(ehNotaDeAprovacao('produção interrompida — devolvido à fila'), false);
  assert.equal(ehNotaDeAprovacao('timeout da Anthropic'), false);
  assert.equal(ehNotaDeAprovacao(''), false);
});
