// O cron de citação não pode transformar falha em zero.
//
// 20/10/2026: dez chamadas, dez 403 (Sonar desligada em 27/09). O catch
// registrava no console e seguia; o lote terminou com succeeded 0 e o painel
// mostrou "0 citações em IA" — o mesmo que ele mostra quando a medição deu zero
// de verdade. Levou abrir o log da Vercel para descobrir a diferença.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const src = await readFile(fileURLToPath(new URL('../api/cron/citation.mjs', import.meta.url)), 'utf8');

test('a falha sobe no resultado do estágio, não só no console', () => {
  assert.match(src, /falhas\.push/, 'engole o erro');
  assert.match(src, /\.\.\.\(error \? \{ error \} : \{\}\)/,
    'o estágio não devolve o motivo, então pipeline_runs fica sem error_message');
});

test('erro de migração interrompe o lote', () => {
  assert.match(src, /err\.migracao/);
  assert.match(src, /break;/, 'insistiria nas outras nove com o mesmo 403');
});

test('continua usando o cliente compartilhado, não fetch solto', () => {
  assert.match(src, /from '\.\.\/\.\.\/lib\/perplexity\.mjs'/);
  assert.doesNotMatch(src, /api\.perplexity\.ai/, 'voltou a montar a chamada à mão');
  assert.doesNotMatch(src, /chat\/completions/, 'voltou ao endpoint desligado');
});

test('a comparação de domínio continua por host', () => {
  assert.match(src, /posicaoDoDominio\(fontes, client\.domain\)/);
  assert.doesNotMatch(src, /includes\(client\.domain\)/);
});

// --- perguntas de compra (08/12/2026) ---
//
// O cron passa a medir primeiro as perguntas de quem vai comprar, nos dois
// motores, e a registrar se QUALQUER site da casa foi citado. Este bloco roda
// o handler de verdade com banco e APIs simulados.
import { mock } from 'node:test';

const INSERTS = [];
let USOS = 0;

mock.module('../lib/db.mjs', {
  namedExports: {
    sql: (strings, ...vals) => {
      const q = strings.join('?').replace(/\s+/g, ' ');
      if (/INSERT INTO ai_citations/.test(q)) INSERTS.push({ q, vals });
      if (/FROM articles/.test(q)) return Promise.resolve([{ id: 'a1', slug: 's', title: 'artigo', topic: 'tópico do artigo' }]);
      return Promise.resolve([]);
    },
    getClient: async () => ({
      id: 'c1', domain: 'hacktechfarm.com.br',
      adapter_config: {
        baseUrl: 'https://hacktechfarm.com.br',
        products: [],
        monitor: {
          dominios: ['genbreed.com.br'],
          produtos: [{ nome: 'GenBreed', perguntas: ['simulador de genética de gatos online'] }],
        },
      },
    }),
  },
});
mock.module('../lib/cron-auth.mjs', { namedExports: { cronHandler: (fn) => fn } });
mock.module('../lib/pipeline.mjs', { namedExports: { runStage: async (_c, _s, fn) => fn() } });
mock.module('../lib/budget.mjs', {
  namedExports: { assertBudget: async () => ({}), recordUsage: async () => { USOS++; return { id: 1, cost: 0 }; } },
});
mock.module('../lib/perplexity.mjs', {
  namedExports: {
    temChave: () => true,
    posicaoDoDominio: (fontes, d) => fontes.findIndex((f) => f.includes(d)) + 1,
    responder: async (q) => ({
      answer: 'O GenBreed simula cruzamentos.',
      fontes: /gatos/.test(q)
        ? ['https://concorrente.com/a', 'https://www.genbreed.com.br/']
        : ['https://hacktechfarm.com.br/blog/x'],
    }),
  },
});
mock.module('../lib/claude-busca.mjs', {
  namedExports: {
    temClaude: () => true,
    responderComClaude: async () => { const e = new Error('Claude 529: overloaded'); e.status = 529; throw e; },
  },
});
mock.module('../lib/monitor-ia.mjs', {
  namedExports: await import('../lib/monitor-ia.mjs').then((m) => ({ ...m, semanaAtual: () => 0 })),
});

const { default: cron } = await import('../api/cron/citation.mjs');

test('pergunta de compra: produto de domínio próprio conta como da casa', async () => {
  INSERTS.length = 0;
  const r = await cron();
  const compra = INSERTS.find((i) => i.vals.includes('simulador de genética de gatos online'));
  assert.ok(compra, 'não gravou a pergunta de compra');
  assert.ok(compra.q.includes("'compra'"));
  // own_cited = true porque genbreed.com.br é da casa, ainda que não seja o domínio do cliente.
  const json = compra.vals.filter((v) => typeof v === 'string' && v.startsWith('['));
  assert.ok(json.some((v) => v.includes('genbreed.com.br')), 'não registrou o host da casa');
  assert.ok(json.some((v) => v.includes('concorrente.com')), 'não registrou o terceiro');
  assert.ok(!json.some((v) => v.includes('"genbreed.com.br"') && v.includes('concorrente')),
    'misturou casa e terceiros na mesma lista');
  // Falha do Claude não derruba a Perplexity, e sobe no resultado.
  assert.match(r.error, /Claude 529/);
  assert.equal(r.compra, 1);
  assert.ok(r.succeeded >= 2, 'a Perplexity deveria ter medido a compra e o artigo');
  assert.equal(USOS, 0, 'registrou custo de chamada que falhou');
});
