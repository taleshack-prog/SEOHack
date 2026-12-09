// Monitor de citação em IA: o que conta como da casa e o que perguntar.
//
// 08/12/2026: uma auditoria externa contou Second Soul, GenBreed e NeuroArt
// como concorrentes da Hack Tech Farm e perguntou "melhor software de arte do
// Brasil". Estes testes travam os dois consertos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapaDeMarca, perguntasDeCompra, classificarFontes, mencoes, resumirMonitor,
  lacunasDeCitacao, monitorDoArquivo, hostDaCasa, MAX_PERGUNTAS,
} from '../lib/monitor-ia.mjs';
import { blocoDeLacunas, montarPrompt } from '../lib/pauta.mjs';

const CLIENTE = {
  domain: 'hacktechfarm.com.br',
  adapter_config: {
    baseUrl: 'https://hacktechfarm.com.br',
    products: [
      { name: 'GenBreed', path: 'https://genbreed.com.br', perguntas: ['simulador de genética de gatos online'] },
      { name: 'NeuroArt DApp', path: '/neuroart' },
    ],
  },
};
const MONITOR = {
  dominios: ['posthink.com.br', 'www.secondsoul.com.br'],
  nomes: ['Hack Tech Farm', 'HTF'],
  produtos: [
    { nome: 'Posthink', url: 'https://posthink.com.br', perguntas: ['melhor ferramenta para auditar perfil do linkedin', 'ia para posts no linkedin'] },
    { nome: 'GenBreed', perguntas: ['Simulador de genética de gatos online', 'simulador de cruzamento para aula'] },
  ],
};

test('todo produto da casa entra no mapa de marca, inclusive o de domínio próprio', () => {
  const m = mapaDeMarca(CLIENTE, MONITOR);
  for (const d of ['hacktechfarm.com.br', 'genbreed.com.br', 'posthink.com.br', 'secondsoul.com.br']) {
    assert.ok(m.dominios.includes(d), `${d} ficou de fora`);
  }
  assert.ok(m.nomes.includes('NeuroArt DApp'));
  assert.ok(!m.nomes.includes('HTF'), 'nome curto demais casa com qualquer sigla');
});

test('produto da casa nunca aparece como concorrente', () => {
  const { dominios } = mapaDeMarca(CLIENTE, MONITOR);
  const { proprias, terceiros } = classificarFontes([
    'https://www.genbreed.com.br/simulador',
    'https://concorrente.com/x',
    'https://blog.posthink.com.br/a',
    'https://concorrente.com/y',
    'https://naoposthink.com.br/',
  ], dominios);
  assert.deepEqual(proprias.map((p) => p.host), ['genbreed.com.br', 'blog.posthink.com.br']);
  assert.deepEqual(proprias.map((p) => p.rank), [1, 3]);
  assert.deepEqual(terceiros.map((t) => t.host), ['concorrente.com', 'naoposthink.com.br'],
    'repetiu o mesmo terceiro ou casou domínio por substring');
});

test('hostDaCasa compara por host, não por pedaço de texto', () => {
  assert.equal(hostDaCasa('posthink.com.br', ['posthink.com.br']), true);
  assert.equal(hostDaCasa('app.posthink.com.br', ['posthink.com.br']), true);
  assert.equal(hostDaCasa('naoposthink.com.br', ['posthink.com.br']), false);
});

test('perguntas de compra: junta as duas fontes, sem repetir e intercalando produtos', () => {
  const qs = perguntasDeCompra(CLIENTE, MONITOR);
  assert.deepEqual(qs.map((q) => q.produto), ['GenBreed', 'Posthink', 'GenBreed', 'Posthink']);
  assert.equal(qs.filter((q) => /genética de gatos/i.test(q.pergunta)).length, 1, 'repetiu a mesma pergunta');
});

test('com mais perguntas que o teto, a janela anda a cada semana e cobre todas', () => {
  const muitas = { produtos: [{ nome: 'A', perguntas: ['pergunta um aqui', 'pergunta dois aqui', 'pergunta três aqui'] },
                              { nome: 'B', perguntas: ['pergunta quatro aqui', 'pergunta cinco aqui'] }] };
  const s0 = perguntasDeCompra({}, muitas, { teto: 2, semana: 0 }).map((q) => q.pergunta);
  const s1 = perguntasDeCompra({}, muitas, { teto: 2, semana: 1 }).map((q) => q.pergunta);
  const s2 = perguntasDeCompra({}, muitas, { teto: 2, semana: 2 }).map((q) => q.pergunta);
  assert.equal(s0.length, 2);
  assert.equal(new Set([...s0, ...s1, ...s2]).size, 5, 'alguma pergunta nunca seria medida');
});

test('o teto padrão mantém o monitor barato', () => {
  const mon = monitorDoArquivo('hacktechfarm.com.br');
  assert.ok(mon, 'seeds/monitor.mjs sem monitor para o hub');
  assert.ok(perguntasDeCompra({}, mon).length <= MAX_PERGUNTAS);
  assert.ok(MAX_PERGUNTAS <= 10);
});

test('o monitor do hub cobre os produtos da casa e não chama nenhum de concorrente', () => {
  const mon = monitorDoArquivo('hacktechfarm.com.br');
  const { dominios } = mapaDeMarca({ domain: 'hacktechfarm.com.br', adapter_config: {} }, mon);
  for (const d of ['posthink.com.br', 'genbreed.com.br', 'secondsoul.com.br', 'neuroartdapp.com.br',
                   'asphalthoops.com.br', 'taleshack.com.br']) {
    assert.ok(dominios.includes(d), `${d} não está no mapa da casa`);
  }
  // Pergunta de compra, não "melhor software de arte do Brasil".
  for (const p of mon.produtos) {
    for (const q of p.perguntas || []) assert.doesNotMatch(q, /software de arte/i);
  }
});

test('menção da marca ignora acento e caixa, e não casa pedaço de palavra', () => {
  assert.deepEqual(mencoes('Experimente o GENBREED ou o posthink.', ['GenBreed', 'Posthink', 'Second Soul']),
    ['GenBreed', 'Posthink']);
  assert.deepEqual(mencoes('O GenBreeder é outro produto.', ['GenBreed']), []);
});

const LINHAS = [
  { engine: 'perplexity', query: 'auditar perfil linkedin', product: 'Posthink', own_cited: false,
    own_hosts: [], mentioned: [], third_party: [{ host: 'a.com' }, { host: 'b.com' }] },
  { engine: 'claude', query: 'auditar perfil linkedin', product: 'Posthink', own_cited: true,
    own_hosts: ['posthink.com.br'], mentioned: ['Posthink'], third_party: [{ host: 'a.com' }] },
  { engine: 'perplexity', query: 'simulador de genética', product: 'GenBreed', own_cited: false,
    own_hosts: [], mentioned: ['GenBreed'], third_party: [{ host: 'c.com' }] },
  // linha antiga, anterior à migração 006: não foi medida desse jeito
  { engine: 'perplexity', query: 'tópico velho', product: null, own_cited: null },
];

test('o resumo conta share de voz só sobre o que foi medido', () => {
  const r = resumirMonitor(LINHAS);
  assert.equal(r.perguntas, 3);
  assert.equal(r.citadas, 1);
  assert.equal(r.mencionadas, 2);
  assert.equal(r.shareDeVoz, 1 / 5);
  assert.equal(r.concorrentes[0].host, 'a.com');
  assert.equal(r.concorrentes[0].vezes, 2);
});

test('lacuna é pergunta que nenhum motor respondeu com fonte da casa', () => {
  const l = lacunasDeCitacao(LINHAS);
  assert.deepEqual(l.map((x) => x.pergunta), ['simulador de genética'],
    'pergunta citada por um dos motores não é lacuna');
  assert.deepEqual(l[0].citados, ['c.com']);
});

test('as lacunas entram no prompt da pauta, e sem lacuna o bloco some', () => {
  assert.equal(blocoDeLacunas([]), '');
  const p = montarPrompt({ produtos: [], clusters: [], existentes: [], quantos: 4,
    lacunas: [{ pergunta: 'simulador de genética', produto: 'GenBreed', citados: ['c.com'] }] });
  assert.match(p, /Perguntas de compra em que as IAs não citam a casa/);
  assert.match(p, /"simulador de genética" \(produto: GenBreed\) — as IAs citaram c\.com/);
  // A regra de não escrever sobre o produto continua no prompt.
  assert.match(p, /nunca\s*\n?sobre o produto/);
});

// 09/12/2026: o monitor lia seeds/targets.json com createRequire. Local e nos
// testes funcionava; na Vercel o arquivo não foi empacotado e o cron e a tela
// /citacoes morreram com "Cannot find module". Código que roda em função só
// lê dado de seeds/ por import estático de .mjs.
test('nada em lib/ ou api/ carrega JSON de seeds/ em tempo de execução', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  for (const dir of ['../lib/', '../api/', '../api/ui/', '../api/cron/']) {
    const base = fileURLToPath(new URL(dir, import.meta.url));
    for (const f of (await readdir(base)).filter((x) => x.endsWith('.mjs'))) {
      const src = await readFile(base + f, 'utf8');
      assert.doesNotMatch(src, /createRequire|require\(\s*['"][^'"]*\.json|readFileSync\([^)]*seeds/,
        `${dir}${f} lê arquivo de dado que a Vercel pode não empacotar`);
    }
  }
});
