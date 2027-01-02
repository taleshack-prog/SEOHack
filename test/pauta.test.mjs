// A fila se abastece sozinha.
//
// 06/11/2026: o cron de pesquisa rodava toda segunda sem criar tópico nenhum.
// O portão para sair do modo seed são 200 impressões por DIA no /blog, e o
// site faz 1,8 — nunca ia abrir. O motor parecia parado; estava sem entrada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  montarPrompt, normalizarPauta, jaExiste, gerarPauta, ALVO_DA_FILA, MAX_POR_EXECUCAO,
} from '../lib/pauta.mjs';

const PRODUTOS = [
  { name: 'GenBreed', about: 'Simulador de genética para criadores.', clusters: ['genetica'] },
  { name: 'Posthink', about: 'Publica posts no LinkedIn.', clusters: ['automacao'] },
];
const CLUSTERS = [{ cluster: 'genetica', artigos: 10, exemplos: ['Quadro de Punnett', 'Tigre branco'] }];

// --- a regra que decide se o pipeline anda ---

test('o prompt proíbe tema sobre o próprio produto', () => {
  const p = montarPrompt({ produtos: PRODUTOS, clusters: CLUSTERS, existentes: [], quantos: 5 });
  assert.match(p, /nunca\s*\n?sobre o produto/);
  assert.match(p, /guia do <produto>/);
  assert.match(p, /recursos, telas, planos, preços, limites ou integrações/);
  // O motivo tem de estar no prompt, não só na cabeça de quem escreveu.
  assert.match(p, /só o dono tem, e o artigo trava/);
});

test('o prompt entrega os clusters e o que já existe, para não repetir', () => {
  const p = montarPrompt({ produtos: PRODUTOS, clusters: CLUSTERS,
    existentes: ['quadro de punnett passo a passo'], quantos: 5 });
  assert.match(p, /"genetica": 10 artigo/);
  assert.match(p, /quadro de punnett passo a passo/);
  assert.match(p, /NÃO repita nem reformule/);
});

test('blog vazio e sem produto não quebra o prompt', () => {
  const p = montarPrompt({ produtos: [], clusters: [], existentes: [], quantos: 3 });
  assert.match(p, /nenhum produto cadastrado/);
  assert.match(p, /nenhum artigo publicado ainda/);
});

// --- o que entra na fila ---

test('tema repetido é recusado, inclusive reformulado', () => {
  const existentes = ['coeficiente de endogamia de wright'];
  assert.equal(jaExiste('coeficiente de endogamia de Wright', existentes), true);
  assert.equal(jaExiste('como calcular o coeficiente de endogamia de wright', existentes), true);
  assert.equal(jaExiste('depressão endogâmica em bovinos', existentes), false);
});

test('tema curto ou gigante não entra', () => {
  const { aceitos, recusados } = normalizarPauta([
    { topico: 'genética' },
    { topico: 'x'.repeat(220) },
    { topico: 'como ler um pedigree de três gerações' },
  ]);
  assert.equal(aceitos.length, 1);
  assert.equal(recusados.length, 2);
  assert.match(recusados[0].motivo, /tamanho/);
});

test('valor fora da faixa cai no padrão em vez de distorcer o score', () => {
  const { aceitos } = normalizarPauta([
    { topico: 'como ler um pedigree', dificuldade: 999, afinidade: 50, tipo: 'inventado' },
  ]);
  assert.equal(aceitos[0].dificuldade, 50);
  assert.equal(aceitos[0].afinidade, 1);
  assert.equal(aceitos[0].tipo, 'informational');
});

test('a fila sai ordenada por score, e afinidade comercial pesa', () => {
  const { aceitos } = normalizarPauta([
    { topico: 'curiosidade solta sobre gatos', dificuldade: 20, afinidade: 0.5 },
    { topico: 'como calcular consanguinidade de um plantel', dificuldade: 20, afinidade: 2 },
  ]);
  assert.equal(aceitos[0].topico, 'como calcular consanguinidade de um plantel');
  assert.ok(aceitos[0].score > aceitos[1].score * 2);
});

test('o teto por execução é respeitado', () => {
  const muitos = Array.from({ length: 20 }, (_, i) => ({ topico: `tema numero ${i} do blog` }));
  const { aceitos } = normalizarPauta(muitos, { limite: MAX_POR_EXECUCAO });
  assert.equal(aceitos.length, MAX_POR_EXECUCAO);
  assert.ok(ALVO_DA_FILA >= MAX_POR_EXECUCAO);
});

test('cluster vira minúsculas-com-hífen, como o resto do sistema', () => {
  const { aceitos } = normalizarPauta([{ topico: 'como ler pedigree', cluster: 'Genética Animal' }]);
  assert.equal(aceitos[0].cluster, 'genética-animal');
});

// --- a chamada ao modelo ---

test('resposta ilegível não derruba o cron', async () => {
  const r = await gerarPauta({ produtos: PRODUTOS, clusters: [], existentes: [] },
    { completeImpl: async () => ({ text: 'desculpe, não consegui', provider: 'x', model: 'y' }) });
  assert.deepEqual(r.aceitos, []);
  assert.match(r.erro, /ilegível/);
  assert.ok(r.uso, 'o gasto aconteceu e precisa ser contabilizado mesmo assim');
});

test('a pauta volta normalizada a partir do JSON do modelo', async () => {
  const r = await gerarPauta({ produtos: PRODUTOS, clusters: CLUSTERS, existentes: ['tigre branco'] },
    { completeImpl: async () => ({
      text: '{"temas":[{"topico":"como montar um pedigree de tres geracoes","cluster":"genetica",'
        + '"tipo":"informational","dificuldade":30,"afinidade":2,"produto":"GenBreed","porque":"quem monta pedigree simula"},'
        + '{"topico":"tigre branco"}]}',
      provider: 'anthropic', model: 'claude-sonnet-5', inputTokens: 10, outputTokens: 20 }) });
  assert.equal(r.aceitos.length, 1, 'o repetido tinha de ser recusado');
  assert.equal(r.aceitos[0].cluster, 'genetica');
  assert.ok(r.aceitos[0].score > 0);
});

// --- o cron ---

test('o cron de pesquisa não dorme mais em modo seed', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(
    fileURLToPath(new URL('../api/cron/research.mjs', import.meta.url)), 'utf8');
  assert.match(src, /pautaMode\(client, impressions\)/);
  assert.doesNotMatch(src, /Rode scripts\/seed-topics\.mjs/,
    'o cron continua mandando o operador abastecer a fila à mão');
  // Sem PAUTA_APROVACAO o tema entra approved (o motor de conteúdo só consome
  // approved); com ela, entra pending e espera o Tales (test/agente.test.mjs).
  assert.match(src, /const status = aprovar \? 'approved' : 'pending'/,
    "tópico gerado precisa entrar approved quando não há aprovação ligada");
  assert.match(src, /assertBudget/, 'geração sem freio de orçamento');
  assert.match(src, /recordUsage/, 'a chamada semanal precisa aparecer no custo');
});

test('fila cheia não gera nada', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(
    fileURLToPath(new URL('../api/cron/research.mjs', import.meta.url)), 'utf8');
  assert.match(src, /count >= ALVO_DA_FILA/);
  assert.ok(src.indexOf('count >= ALVO_DA_FILA') < src.indexOf('await assertBudget('),
    'gastaria antes de ver que a fila já está cheia');
});

test('array solto no topo não some em silêncio', () => {
  // O parseJson compartilhado recorta de "{" até "}". Com um array no topo ele
  // devolvia o primeiro item como se fosse a resposta inteira, e normalizarPauta
  // via um objeto onde esperava lista: zero aceitos, zero recusados, cron verde
  // e fila vazia. O prompt pede objeto, mas a função aceita as duas formas.
  const direto = normalizarPauta([{ topico: 'como ler um pedigree de tres geracoes' }]);
  const embrulhado = normalizarPauta({ temas: [{ topico: 'como ler um pedigree de tres geracoes' }] });
  assert.equal(direto.aceitos.length, 1);
  assert.deepEqual(embrulhado.aceitos, direto.aceitos);
  assert.deepEqual(normalizarPauta({ outra_chave: 'nada' }).aceitos, []);
});

test('o prompt pede o formato que o parser compartilhado consegue ler', () => {
  const p = montarPrompt({ produtos: [], clusters: [], existentes: [], quantos: 3 });
  assert.match(p, /"temas": \[/, 'pedir array no topo faz a resposta sumir no parseJson');
});

// --- a pauta passou a ser medida na SERP ---------------------------------
//
// 06/11/2026: 29 artigos, 21 na primeira página, 4 cliques no mês. O termo
// era escolhido por relevância, com dificuldade estimada pelo próprio modelo
// e volume gravado como zero.
import { pontuarComSinais, CANDIDATOS } from '../lib/pauta.mjs';

const SERP_BOA = [
  { title: 'Como calcular consanguinidade: guia', url: 'https://criadorrural.com.br/a' },
  { title: 'Calcular consanguinidade do plantel', url: 'https://vetblog.com.br/b' },
  { title: 'Consanguinidade: como calcular', url: 'https://zootecnia.com.br/c' },
  { title: 'Cálculo de consanguinidade passo a passo', url: 'https://fazenda.com.br/d' },
  { title: 'Consanguinidade em rebanhos: como calcular', url: 'https://agro.com.br/e' },
];
const SERP_RUIM = [
  { title: 'Genética quantitativa', url: 'https://pt.wikipedia.org/wiki/a' },
  { title: 'Animal breeding review', url: 'https://www.nature.com/b' },
];

const modelo = (temas) => async () => ({
  text: JSON.stringify({ temas }), provider: 'anthropic', model: 'm',
  inputTokens: 1, outputTokens: 1,
});

test('termo sem demanda na SERP não entra na fila', async () => {
  const r = await gerarPauta(
    { produtos: PRODUTOS, clusters: CLUSTERS, existentes: [], quantos: 5 },
    {
      completeImpl: modelo([
        { topico: 'como calcular consanguinidade do plantel', afinidade: 2, dificuldade: 10, produto: 'GenBreed' },
        { topico: 'como funciona o gene mc1r', afinidade: 2, dificuldade: 10, produto: 'GenBreed' },
      ]),
      buscarImpl: async (q) => ({ results: q.includes('mc1r') ? SERP_RUIM : SERP_BOA }),
    });

  assert.equal(r.sondado, true);
  assert.deepEqual(r.aceitos.map((t) => t.topico), ['como calcular consanguinidade do plantel']);
  assert.ok(r.recusados.some((x) => x.topico === 'como funciona o gene mc1r' && x.motivo));
});

test('a dificuldade medida manda no score, não o palpite do modelo', () => {
  const chute = { topico: 'x', afinidade: 1, score: 99, sinais: { dificuldade: 90, evidencia: 1 } };
  const r = pontuarComSinais(chute);
  assert.notEqual(r.score, 99, 'manteve o palpite do modelo');
  assert.ok(r.score < 99);
});

test('entre dois termos igualmente difíceis, ganha o que tem mais gente escrevendo', () => {
  const a = pontuarComSinais({ topico: 'a', afinidade: 1, sinais: { dificuldade: 40, evidencia: 1.0 } });
  const b = pontuarComSinais({ topico: 'b', afinidade: 1, sinais: { dificuldade: 40, evidencia: 0.4 } });
  assert.ok(a.score > b.score);
});

test('sem sonda, o termo passa com o palpite — e isso fica declarado', async () => {
  const r = await gerarPauta({ produtos: PRODUTOS, clusters: [], existentes: [], quantos: 3 },
    { completeImpl: modelo([{ topico: 'como calcular consanguinidade do plantel', produto: 'genbreed' }]) });
  assert.equal(r.sondado, false);
  assert.equal(r.aceitos.length, 1);
});

test('o volume continua zero — a Perplexity não mede volume de busca', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(
    fileURLToPath(new URL('../api/cron/research.mjs', import.meta.url)), 'utf8');
  assert.match(src, /0, \$\{t\.score\}/, 'search_volume deixou de ser zero');
  const lib = await readFile(fileURLToPath(new URL('../lib/pauta.mjs', import.meta.url)), 'utf8');
  assert.match(lib, /`search_volume` continua ZERO/);
});

test('o prompt pede termo comum, não termo que só especialista digita', () => {
  const p = montarPrompt({ produtos: PRODUTOS, clusters: CLUSTERS, existentes: [], quantos: 5 });
  assert.match(p, /quatro cliques por mês/);
  assert.match(p, /melhor chegar em quinto numa busca que mil/);
  assert.match(p, /nome de gene ou de protocolo/);
});

test('pede mais candidatos do que precisa, porque a sonda reprova', () => {
  assert.ok(CANDIDATOS > MAX_POR_EXECUCAO * 2);
  const p = montarPrompt({ produtos: [], clusters: [], existentes: [], quantos: CANDIDATOS });
  assert.match(p, new RegExp(`Proponha ${CANDIDATOS} temas`));
});

test('o cron sonda quando há chave da Perplexity', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(
    fileURLToPath(new URL('../api/cron/research.mjs', import.meta.url)), 'utf8');
  assert.match(src, /buscarImpl: temChave\(\) \? buscar : null/);
  assert.match(src, /semDemanda/, 'o motivo da recusa precisa chegar ao resumo');
});

test('o cron registra quantos candidatos avaliou, não quantos passaram', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(
    fileURLToPath(new URL('../api/cron/research.mjs', import.meta.url)), 'utf8');
  assert.match(src, /processed: r\.aceitos\.length \+ r\.recusados\.length/,
    'fila cheia e "reprovei todos" voltariam a ser a mesma linha no banco');
});

test('a fila vazia não manda mais o operador colar tópicos como se fosse o normal', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(
    fileURLToPath(new URL('../api/ui/home.mjs', import.meta.url)), 'utf8');
  // 10/11: a fila amanheceu vazia e a tela dizia que os crons "não geram nada
  // enquanto ela estiver assim" — texto de antes de a pauta existir. Fila
  // vazia na terça agora é sintoma, não estado normal.
  assert.doesNotMatch(src, /crons de segunda, quarta e sexta também não/);
  assert.match(src, /npm run execucoes/);
});

test('existe caminho para saber por que um cron não produziu', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(
    fileURLToPath(new URL('../scripts/execucoes.mjs', import.meta.url)), 'utf8');
  assert.match(src, /FROM pipeline_runs/);
  assert.match(src, /error_message/);
  // Os três diagnósticos são opostos e precisam sair com nomes diferentes.
  assert.match(src, /NÃO rodou/);
  assert.match(src, /a fila já estava cheia/);
  assert.match(src, /Avaliou e reprovou todos/);
});

// --- o CHECK e o código têm de andar juntos -------------------------------
//
// 09/11/2026, 3h: o cron de pesquisa chamou o modelo, gerou a pauta e morreu
// ao gravar o custo — `llm_usage_stage_check` não previa 'research'. A chamada
// foi paga, nada entrou na fila, e o blog passou a semana sem produzir.
//
// É o segundo desta família: em outubro foi `topics_source_check` com
// source='painel'. Da primeira vez o teste conferiu só a coluna que quebrou.
// Agora varre o código inteiro.
test('todo stage gravado pelo código cabe no CHECK de llm_usage', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const raiz = (f) => fileURLToPath(new URL(`../${f}`, import.meta.url));

  // O CHECK vale como a migração mais recente o deixou.
  const migs = (await readdir(raiz('db/migrations'))).sort();
  let permitidos = null;
  for (const m of migs) {
    const sql = await readFile(raiz(`db/migrations/${m}`), 'utf8');
    const achado = [...sql.matchAll(/llm_usage_stage_check[\s\S]{0,200}?CHECK \(stage IN \(([^)]*)\)/g)].pop()
      || [...sql.matchAll(/stage\s+VARCHAR\(\d+\)[^,]*?CHECK \(stage IN \(([^)]*)\)/g)].pop();
    if (achado) permitidos = achado[1].match(/'[^']+'/g).map((v) => v.slice(1, -1));
  }
  assert.ok(permitidos?.length, 'não achei o CHECK de llm_usage nas migrações');

  // Todo literal `stage: '...'` do código, em lib/ e api/.
  const usados = new Set();
  const varrer = async (dir) => {
    for (const e of await readdir(raiz(dir), { withFileTypes: true })) {
      if (e.isDirectory()) await varrer(`${dir}/${e.name}`);
      else if (e.name.endsWith('.mjs')) {
        const src = await readFile(raiz(`${dir}/${e.name}`), 'utf8');
        for (const m of src.matchAll(/stage: '([a-z_]+)'/g)) usados.add(m[1]);
      }
    }
  };
  await varrer('lib');
  await varrer('api');

  // runStage usa os seus próprios nomes em pipeline_runs, que é outra tabela.
  const DE_PIPELINE = new Set(['content', 'optimization', 'resumo', 'tracking', 'citation', 'research']);
  for (const s of usados) {
    if (DE_PIPELINE.has(s) && !permitidos.includes(s)) continue;
    assert.ok(permitidos.includes(s),
      `o código grava stage '${s}' em llm_usage e o CHECK só aceita ${permitidos.join(', ')}`);
  }
  assert.ok(usados.has('research'), 'a varredura deixou de encontrar os stages do código');
  assert.ok(permitidos.includes('research'), "o CHECK precisa aceitar 'research'");
});

// --- o erro precisa dizer o que veio --------------------------------------
//
// 10/11/2026: a pauta falhou com "resposta do modelo ilegível: Resposta do LLM
// não contém JSON" e não dava para saber se o modelo recusou, divagou ou foi
// cortado pelo limite de tokens. Sem isso o conserto vira adivinhação.
test('erro de pauta carrega o stop_reason e o começo da resposta', async () => {
  const r = await gerarPauta({ produtos: [], clusters: [], existentes: [] },
    { completeImpl: async () => ({
      text: 'Claro! Aqui estão os temas que sugiro para o blog, considerando os produtos',
      stopReason: 'max_tokens', provider: 'p', model: 'm' }) });
  assert.match(r.erro, /stop_reason=max_tokens/);
  assert.match(r.erro, /começo: "Claro! Aqui estão os temas/);
});

test('resposta vazia é nomeada como vazia, não como ilegível sem mais', async () => {
  const r = await gerarPauta({ produtos: [], clusters: [], existentes: [] },
    { completeImpl: async () => ({ text: '', stopReason: 'end_turn', provider: 'p', model: 'm' }) });
  assert.match(r.erro, /texto vazio/);
});

test('o limite de tokens comporta catorze temas', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(fileURLToPath(new URL('../lib/pauta.mjs', import.meta.url)), 'utf8');
  const m = src.match(/MAX_TOKENS_PAUTA = (\d+)/);
  assert.ok(Number(m[1]) >= 4000, `maxTokens ${m[1]} corta a resposta de ${CANDIDATOS} temas`);
  assert.match(src, /parseJson\(r\.text, r\.stopReason\)/,
    'sem o stopReason o parseJson chama resposta cortada de "não contém JSON"');
});

// --- 04/12/2026: pauta para quem compra ---------------------------------------
//
// 48 artigos, 3 cliques em 30 dias, todos em genética de livro-texto. A pauta
// passa a exigir produto de destino, limita temas por cluster e pede busca de
// quem procura ferramenta.

test('com catálogo, tema sem produto de destino é recusado', () => {
  const { aceitos, recusados } = normalizarPauta([
    { topico: 'primeira lei de mendel resumo', cluster: 'genetica' },
    { topico: 'simulador de cruzamento de gatos', cluster: 'genetica', produto: 'GenBreed', tipo: 'commercial' },
    { topico: 'como calcular arr de um saas', cluster: 'saas', produto: 'Inexistente' },
  ], { produtos: PRODUTOS });
  assert.deepEqual(aceitos.map((t) => t.topico), ['simulador de cruzamento de gatos']);
  assert.equal(aceitos[0].produto, 'GenBreed');
  assert.equal(recusados.filter((r) => r.motivo === 'sem produto de destino').length, 2);
});

test('nenhum cluster leva mais que o teto na mesma pauta', async () => {
  const { MAX_POR_CLUSTER } = await import('../lib/pauta.mjs');
  const muitos = Array.from({ length: MAX_POR_CLUSTER + 3 }, (_, i) => ({
    topico: `tema de genetica numero ${i} sobre cruzamentos`, cluster: 'genetica', produto: 'GenBreed',
  }));
  const { aceitos, recusados } = normalizarPauta(muitos, { produtos: PRODUTOS, limite: 14 });
  assert.equal(aceitos.length, MAX_POR_CLUSTER);
  assert.equal(recusados.length, 3);
});

test('busca de quem compra fica acima da informativa de mesma dificuldade', () => {
  const { aceitos } = normalizarPauta([
    { topico: 'o que e heranca poligenica', cluster: 'genetica', produto: 'GenBreed', tipo: 'informational', dificuldade: 30, afinidade: 1 },
    { topico: 'ferramenta para agendar posts no linkedin', cluster: 'automacao', produto: 'Posthink', tipo: 'commercial', dificuldade: 30, afinidade: 1 },
  ], { produtos: PRODUTOS });
  assert.equal(aceitos[0].topico, 'ferramenta para agendar posts no linkedin');
});

test('o prompt pede busca de quem compra, produto de destino e teto por cluster', () => {
  const p = montarPrompt({ produtos: PRODUTOS, clusters: CLUSTERS, existentes: [], quantos: 5 });
  assert.match(p, /Pelo menos metade dos temas deve ser "commercial" ou "transactional"/);
  assert.match(p, /"produto": "nome exato de um produto da casa"/);
  assert.match(p, /no máximo 3 temas num mesmo cluster/);
  // A proteção contra inventar recurso do produto continua.
  assert.match(p, /Continua PROIBIDO afirmar recursos, planos ou preços/);
});

test('o motor escreve uma vez por semana', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const cfg = JSON.parse(await readFile(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));
  const content = cfg.crons.find((c) => c.path === '/api/cron/content');
  assert.equal(content.schedule, '0 9 * * 1');
});

test('a pauta pede folga de tokens (corte em 01/01/2027 com 6000)', async () => {
  const { gerarPauta, MAX_TOKENS_PAUTA } = await import('../lib/pauta.mjs');
  let pedido = null;
  const completeImpl = async (o) => { pedido = o.maxTokens; return { text: '{"temas":[]}', stopReason: 'end_turn' }; };
  await gerarPauta({ produtos: [], clusters: [], existentes: [] }, { completeImpl });
  assert.equal(pedido, MAX_TOKENS_PAUTA);
  assert.ok(MAX_TOKENS_PAUTA >= 16000);
});
