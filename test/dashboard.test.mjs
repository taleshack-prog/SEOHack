import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNotes, applyNotes, splitForReview, MARKER } from '../lib/notes.mjs';
import { esc, page } from '../lib/ui.mjs';

process.env.DASHBOARD_SECRET = 'x'.repeat(64);
process.env.DASHBOARD_PASSWORD = 'senha-de-teste';
const { issue, isValid, passwordMatches } = await import('../lib/auth.mjs');

const md = `## Escolhendo a stack

Texto gerado pela máquina sobre o assunto.

${MARKER}: conte um caso real de migração que deu errado.

Mais texto gerado.

${MARKER}: qual foi o custo real no primeiro mês?

Conclusão.`;

test('encontra os dois marcadores e suas instruções', () => {
  const n = parseNotes(md);
  assert.equal(n.length, 2);
  assert.match(n[0].instruction, /caso real de migração/);
  assert.match(n[1].instruction, /custo real/);
});

test('costura o texto do operador no lugar certo', () => {
  const out = applyNotes(md, ['Migramos de Heroku e perdemos 4h.', 'US$ 38 no primeiro mês.']);
  assert.ok(!out.includes(MARKER), 'sobrou marcador');
  assert.match(out, /Migramos de Heroku/);
  assert.match(out, /US\$ 38/);
  assert.ok(out.indexOf('Migramos') < out.indexOf('Mais texto'), 'nota fora de ordem');
});

test('nota vazia remove a linha sem deixar buraco', () => {
  const out = applyNotes(md, ['', 'US$ 38.']);
  assert.ok(!out.includes(MARKER));
  assert.ok(!/\n{3,}/.test(out), 'sobrou linha em branco tripla');
});

test('splitForReview alterna texto e lacuna na ordem do artigo', () => {
  const p = splitForReview(md);
  const tipos = p.map((x) => x.type);
  assert.deepEqual(tipos, ['text', 'gap', 'text', 'gap', 'text']);
  assert.equal(p[1].index, 0);
  assert.equal(p[3].index, 1);
});

test('artigo sem marcador devolve um bloco só', () => {
  const p = splitForReview('## Só texto\n\nsem lacuna.');
  assert.equal(p.length, 1);
  assert.equal(p[0].type, 'text');
});

test('sessão válida é aceita e adulterada é rejeitada', () => {
  const t = issue();
  assert.equal(isValid(t), true);
  // Troca o último caractere por OUTRO. A versão anterior colava 'ff' fixo e
  // falhava 1 vez em 256: quando a assinatura já terminava em 'ff', a
  // "adulteração" devolvia o token original.
  const ultimo = t.slice(-1);
  assert.equal(isValid(t.slice(0, -1) + (ultimo === '0' ? '1' : '0')), false);
  assert.equal(isValid('lixo'), false);
  assert.equal(isValid(''), false);
});

test('sessão expirada é rejeitada', () => {
  const antiga = `${Math.floor(Date.now() / 1000) - 10}.abc.` + '0'.repeat(64);
  assert.equal(isValid(antiga), false);
});

test('senha correta passa, errada não', () => {
  assert.equal(passwordMatches('senha-de-teste'), true);
  assert.equal(passwordMatches('outra'), false);
  assert.equal(passwordMatches(''), false);
});

test('XSS: título malicioso é escapado na página', () => {
  const html = page({ title: 'x', body: `<h1>${esc('<script>alert(1)</script>')}</h1>` });
  assert.ok(!html.includes('<script>alert(1)'), 'script passou');
  assert.ok(html.includes('&lt;script&gt;'));
});

test('painel não é indexável', () => {
  assert.match(page({ title: 'x', body: '' }), /name="robots" content="noindex,nofollow"/);
});

// --- health check por adapter (bug: cobrava variáveis da F8 de todo mundo) ---
const { checkEnv } = await import('../lib/checks.mjs');
const semEnv = (fn) => {
  const antes = { ...process.env };
  for (const k of ['PUBLISH_URL', 'PUBLISH_TOKEN', 'F8_SIGNING_SECRET']) delete process.env[k];
  try { return fn(); } finally { Object.assign(process.env, antes); }
};

test('adapter github não exige as variáveis da F8', () => {
  const r = semEnv(() => checkEnv('github'));
  for (const k of ['PUBLISH_URL', 'PUBLISH_TOKEN', 'F8_SIGNING_SECRET']) {
    assert.ok(!r.missing.includes(k), `${k} não deveria ser exigida no adapter github`);
  }
});

test('adapter webhook continua exigindo as variáveis da F8', () => {
  const r = semEnv(() => checkEnv('webhook'));
  assert.ok(r.missing.includes('PUBLISH_URL'));
  assert.ok(r.missing.includes('F8_SIGNING_SECRET'));
});

test('Search Console é opcional, não bloqueia o modo seed', () => {
  const r = checkEnv('github');
  assert.ok(!r.missing.includes('GSC_CLIENT_EMAIL'));
  assert.ok(r.optionalMissing.includes('GSC_CLIENT_EMAIL') || process.env.GSC_CLIENT_EMAIL);
});

test('senha do painel é obrigatória em qualquer adapter', () => {
  const antes = process.env.DASHBOARD_PASSWORD;
  delete process.env.DASHBOARD_PASSWORD;
  try { assert.ok(checkEnv('github').missing.includes('DASHBOARD_PASSWORD')); }
  finally { process.env.DASHBOARD_PASSWORD = antes; }
});

// --- regressão: prompt não empacotado (ENOENT em produção) ---
const { checkPrompt } = await import('../lib/checks.mjs');

test('prompt real é encontrado e tem conteúdo', async () => {
  const r = await checkPrompt();
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.bytes > 1000, `prompt com apenas ${r.bytes} bytes`);
});

test('prompt ausente dá mensagem que aponta o includeFiles', async () => {
  const r = await checkPrompt('nao-existe.md');
  assert.equal(r.ok, false);
  assert.match(r.reason, /includeFiles/);
});

test('vercel.json empacota prompts em todos os crons', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const j = JSON.parse(await readFile(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));
  const crons = Object.keys(j.functions).filter((f) => f.startsWith('api/cron/'));
  assert.ok(crons.length >= 5, 'esperava ao menos 5 crons configurados');

  // Todos, inclusive os que hoje não leem prompt nenhum.
  //
  // 06/11/2026 tentei refinar para "só os crons que usam prompt" e a checagem
  // passou a errar: o cron de otimização chega ao loadPrompt por dois níveis
  // de import (rewrite -> content-engine) e foi classificado como se não
  // usasse. Empacotar um diretório de prompts a mais num cron custa alguns
  // KB; um guarda que deixa de ver a dependência custa ENOENT no cold start,
  // em produção, no domingo de madrugada.
  for (const c of crons) {
    assert.equal(j.functions[c].includeFiles, 'prompts/**', `${c} sem includeFiles`);
  }
});

test('todo cron declarado tem arquivo correspondente', async () => {
  const { access } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const j = JSON.parse(await (await import('node:fs/promises'))
    .readFile(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));
  for (const { path } of j.crons) {
    const arquivo = fileURLToPath(new URL(`..${path}.mjs`, import.meta.url));
    await access(arquivo);   // lança se não existir
  }
});

// --- disparo de produção pelo painel ---
test('meta refresh só aparece quando há produção rodando', () => {
  assert.match(page({ title: 'x', body: '', refresh: 20 }), /http-equiv="refresh" content="20"/);
  assert.ok(!page({ title: 'x', body: '' }).includes('http-equiv="refresh"'));
});

test('cron e painel usam o mesmo módulo de geração', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const ler = (p) => readFile(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
  const cron = await ler('api/cron/content.mjs');
  const ui = await ler('api/ui/generate.mjs');
  for (const [nome, src] of [['cron', cron], ['painel', ui]]) {
    assert.match(src, /generateBatch/, `${nome} não chama generateBatch`);
    assert.match(src, /content-engine\.mjs/, `${nome} não importa o módulo compartilhado`);
  }
  // Nenhum dos dois pode ter cópia da lógica.
  assert.ok(!cron.includes('generateOutline'), 'lógica duplicada no cron');
  assert.ok(!ui.includes('generateOutline'), 'lógica duplicada no painel');
});

test('geração pelo painel roda em segundo plano com waitUntil', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(fileURLToPath(new URL('../api/ui/generate.mjs', import.meta.url)), 'utf8');
  assert.match(src, /waitUntil/, 'sem waitUntil a função morre antes de terminar');
  assert.match(src, /status = 'running'/, 'sem trava de execução concorrente');
});

// --- regressão: regra de link interno aplicada em só um dos dois caminhos ---
// O artigo passou na geração e reprovou na publicação, porque o content-engine
// passava existingSlugs ao validador e o review.mjs não. Mesma regra, dois
// resultados. Este teste garante que os dois caminhos recebem o mesmo contexto.
test('geração e publicação passam existingSlugs ao validador', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const ler = (p) => readFile(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
  // Verifica presença no arquivo, não a distância em caracteres da chamada:
  // a versão anterior olhava os 400 chars seguintes a `validateArticle(` e
  // quebrou quando o contexto passou a ser montado uma linha acima. Teste que
  // lê fonte deve checar a intenção, não o formato.
  for (const arquivo of ['lib/content-engine.mjs', 'api/ui/review.mjs']) {
    const src = await ler(arquivo);
    assert.match(src, /existingSlugs/, `${arquivo} valida sem existingSlugs`);
    assert.match(src, /validateArticle\(/, `${arquivo} não valida`);
  }
});

test('um só parser decide se o artigo tem nota do operador', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(fileURLToPath(new URL('../lib/content-engine.mjs', import.meta.url)), 'utf8');
  assert.match(src, /parseNotes\(markdown\)\.length/, 'não usa o mesmo parser da tela de revisão');
  assert.ok(!src.includes('includes(OPERATOR_MARKER)'),
    'ainda usa includes(), que pode discordar do parseNotes');
});

// --- tela de desempenho ---
test('rota /desempenho existe e aponta para a função certa', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const j = JSON.parse(await readFile(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));
  const r = j.rewrites.find((x) => x.source === '/desempenho');
  assert.ok(r, 'rota ausente');
  assert.equal(r.destination, '/api/ui/metrics');
});

test('tela de desempenho não inventa número quando não há dado', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(fileURLToPath(new URL('../api/ui/metrics.mjs', import.meta.url)), 'utf8');
  // Cartões de agregado só aparecem sob temGsc — zero sugere fracasso,
  // e ausência de dado não é fracasso.
  assert.match(src, /\$\{temGsc \? `<div class="cards">/);
  assert.match(src, /pendencias/, 'não explica o que falta medir');
  assert.match(src, /8 a 12 semanas/, 'não avisa que é cedo para julgar');
});

test('navegação leva ao desempenho', () => {
  assert.match(page({ title: 'x', body: '' }), /href="\/desempenho"/);
});

// --- Search Console: a variável existir não prova acesso ---
const { checkGsc } = await import('../lib/checks.mjs');

test('sem credenciais, a checagem é pulada e não conta como falha', async () => {
  const antes = { ...process.env };
  for (const k of ['GSC_CLIENT_EMAIL', 'GSC_PRIVATE_KEY', 'GSC_PROPERTY']) delete process.env[k];
  try {
    const r = await checkGsc();
    assert.equal(r.skipped, true);
    assert.match(r.reason, /faltando/);
  } finally { Object.assign(process.env, antes); }
});

test('403 é traduzido para o passo que faltou', async () => {
  const src = await (await import('node:fs/promises'))
    .readFile((await import('node:url')).fileURLToPath(new URL('../lib/checks.mjs', import.meta.url)), 'utf8');
  // O erro mais comum da configuração: criar a service account no Google Cloud
  // e esquecer de adicioná-la como usuária da propriedade.
  assert.match(src, /Usuários e permissões/);
  assert.match(src, /sc-domain:/, 'não orienta sobre o formato da propriedade');
  assert.match(src, /googleSaid/, 'esconde a mensagem crua do Google');
});

test('zero linhas não é tratado como erro', async () => {
  const src = await (await import('node:fs/promises'))
    .readFile((await import('node:url')).fileURLToPath(new URL('../lib/checks.mjs', import.meta.url)), 'utf8');
  // Dado tem 2-3 dias de atraso; site novo legitimamente devolve vazio.
  assert.match(src, /ainda sem dados nesta janela/);
});

// --- edição de artigo publicado ---
const lerArq = async (p) => (await import('node:fs/promises'))
  .readFile((await import('node:url')).fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

test('a tela de revisão aceita artigo publicado', async () => {
  const src = await lerArq('api/ui/review.mjs');
  assert.match(src, /status === 'published'/, 'não distingue artigo no ar');
  assert.match(src, /Republicar/);
  assert.match(src, /name="markdown"/, 'sem editor de texto para artigo publicado');
});

test('republicar preserva a data de publicação original', async () => {
  const src = await lerArq('api/ui/review.mjs');
  // Republicar não torna o artigo novo: publishedAt é imutável.
  assert.match(src, /publishedAt: article\.frontmatter\?\.publishedAt/);
});

test('o editor tem precedência sobre a costura de lacunas', async () => {
  const src = await lerArq('api/ui/review.mjs');
  assert.match(src, /typeof body\.markdown === 'string'/);
});

test('a fila lista os publicados com caminho para editar', async () => {
  const src = await lerArq('api/ui/home.mjs');
  assert.match(src, /No ar/);
  assert.match(src, /href="\/review\/\$\{esc\(a\.slug\)\}"/, 'sem link para a tela de edição');
});

// --- número sem fonte segura, não descarta ---
test('content-engine segura para revisão o artigo com número sem fonte', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(fileURLToPath(new URL('../lib/content-engine.mjs', import.meta.url)), 'utf8');
  assert.match(src, /check\.review\.length/, 'não consulta a lista de revisão do validador');
  assert.match(src, /frontmatter\.draft = segurar/, 'artigo com número sem fonte seguiria direto para o site');
  assert.match(src, /segurar \? 'needs_human'/, 'artigo segurado não entra na fila de revisão');
});

// --- regressão: artigo publicado sem status de publicado ---
//
// O motor gravava o commit e não mudava articles.status. Como painel, índice,
// sitemap, desempenho e a lista de links internos filtram por 'published',
// cinco artigos foram para o site e sumiram de todo o resto do sistema.
test('o motor marca o artigo como publicado ao confirmar o commit', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(fileURLToPath(new URL('../lib/content-engine.mjs', import.meta.url)), 'utf8');
  const trecho = src.slice(src.indexOf('result.committed.includes'), src.indexOf('UPDATE topics SET status ='));
  assert.match(trecho, /UPDATE articles[\s\S]*SET status =/,
    'o UPDATE do artigo publicado precisa mexer no status, senão ele fica invisível');
  assert.match(trecho, /'published'/);
});

test('há caminho para consertar e regerar índice e sitemap', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const pkg = JSON.parse(await readFile(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
  assert.ok(pkg.scripts['corrigir-publicados'], 'sem comando de conserto, o operador fica sem saída');
});

test('"/" abre a tela inicial e a Fila mora em /fila', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const j = JSON.parse(await readFile(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));
  const destino = (s) => j.rewrites.find((x) => x.source === s)?.destination;
  assert.equal(destino('/'), '/api/ui/inicio');
  assert.equal(destino('/fila'), '/api/ui/home');
  for (const s of ['/login', '/logout', '/review/:slug', '/consultas', '/desempenho',
                   '/diagnostico', '/contatos', '/topicos', '/produtos', '/clientes']) {
    assert.ok(destino(s), `rewrite ${s} sumiu`);
  }
});

test('o tema escuro mantém os nomes antigos de variável como apelidos', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const src = await readFile(fileURLToPath(new URL('../lib/ui.mjs', import.meta.url)), 'utf8');
  for (const v of ['--paper', '--rule', '--ink', '--muted', '--proof', '--held', '--ok']) {
    assert.match(src, new RegExp(`${v}:var\\(--`), `${v} não é mais apelido`);
  }
});
