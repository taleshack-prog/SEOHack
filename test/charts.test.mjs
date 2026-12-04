import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graficoLinha, graficoBarras, distribuicaoDeRanking, eixoDeDatas } from '../lib/charts.mjs';

const serie = [{ nome: 'ClaudeBot', pontos: [
  { x: '2026-08-22', y: 30 }, { x: '2026-08-23', y: 47 }, { x: '2026-08-24', y: 12 }] }];

test('linha com dado gera SVG', () => {
  const svg = graficoLinha(serie, { titulo: 'Visitas' });
  assert.match(svg, /<svg viewBox/);
  assert.match(svg, /<path d="M/);
  assert.match(svg, /ClaudeBot/);
});

test('série toda zerada não vira gráfico', () => {
  // Eixo com zeros sugere fracasso; ausência de medição não é fracasso.
  assert.equal(graficoLinha([{ nome: 'X', pontos: [{ x: 'a', y: 0 }, { x: 'b', y: 0 }] }]), '');
  assert.equal(graficoLinha([]), '');
});

test('um ponto só não vira linha', () => {
  assert.equal(graficoLinha([{ nome: 'X', pontos: [{ x: '2026-08-22', y: 5 }] }]), '');
});

test('valores não numéricos não geram NaN no SVG', () => {
  const svg = graficoLinha([{ nome: 'X', pontos: [
    { x: 'a', y: 10 }, { x: 'b', y: null }, { x: 'c', y: undefined }, { x: 'd', y: 'lixo' }] }]);
  assert.ok(!svg.includes('NaN'), 'gerou NaN nas coordenadas');
});

test('barras com valor zerado são omitidas', () => {
  assert.equal(graficoBarras([{ rotulo: 'a', valor: 0 }]), '');
  const svg = graficoBarras([{ rotulo: 'a', valor: 5 }, { rotulo: 'b', valor: 0 }]);
  assert.match(svg, /rotulo">a/);
  assert.ok(!svg.includes('rotulo">b'), 'incluiu barra de valor zero');
});

test('rótulo malicioso é escapado', () => {
  const svg = graficoBarras([{ rotulo: '<script>alert(1)</script>', valor: 5 }]);
  assert.ok(!svg.includes('<script>'));
  assert.match(svg, /&lt;script&gt;/);
});

test('distribuição ignora artigo sem posição medida', () => {
  // Artigo sem dado não é "posição ruim" — somá-lo à última faixa mentiria.
  const r = distribuicaoDeRanking([
    { position: 2 }, { position: 8 }, { position: 45 }, { position: null }, {}]);
  assert.equal(r.total, 3);
  assert.equal(r.faixas.find((f) => f.rotulo === 'Top 3').valor, 1);
  assert.equal(r.faixas.find((f) => f.rotulo === 'Top 10').valor, 1);
  assert.equal(r.faixas.find((f) => f.rotulo === 'Além do Top 20').valor, 1);
});

test('sem nenhuma posição medida, não há distribuição', () => {
  assert.equal(distribuicaoDeRanking([{ position: null }, {}]).total, 0);
  assert.deepEqual(distribuicaoDeRanking([]).faixas, []);
});

test('eixo de datas não pula dia sem dado', () => {
  const d = eixoDeDatas('2026-08-22', '2026-08-25');
  assert.deepEqual(d, ['2026-08-22', '2026-08-23', '2026-08-24', '2026-08-25']);
});

test('regressão: posição nula não é contada como Top 3', () => {
  // Number(null) é 0 e Number.isFinite(0) é true — artigo sem medição virava
  // primeiro colocado na distribuição.
  const r = distribuicaoDeRanking([{ position: null }, { position: 0 }, { position: '' }]);
  assert.equal(r.total, 0, 'contou artigo sem posição medida');
});

test('legenda mostra o total da série para conciliar com a tabela', () => {
  // O gráfico é diário e a tabela é acumulada. Sem os dois números visíveis,
  // o leitor conclui que um deles está errado.
  const svg = graficoLinha([{ nome: 'ClaudeBot', pontos: [
    { x: '2026-08-23', y: 36 }, { x: '2026-08-24', y: 44 }] }]);
  assert.match(svg, /ClaudeBot\s*<b>80<\/b>/);
});

// --- Legibilidade: séries com escalas diferentes não dividem eixo ---
import { passoDoEixo } from '../lib/charts.mjs';

test('eixo Y usa marcas redondas, não o meio do máximo', () => {
  // O gráfico antigo marcava 0, 13, 25. Marcas redondas leem de relance.
  assert.equal(passoDoEixo(3), 1);
  assert.equal(passoDoEixo(12), 5);
  assert.equal(passoDoEixo(25), 10);
  assert.equal(passoDoEixo(0), 1);
});

test('modo pequenos dá um painel e um eixo por série', () => {
  const svg = graficoLinha([
    { nome: 'Impressões', pontos: [{ x: '2026-11-01', y: 25 }, { x: '2026-11-02', y: 10 }] },
    { nome: 'Cliques', pontos: [{ x: '2026-11-01', y: 1 }, { x: '2026-11-02', y: 0 }] },
  ], { titulo: 'Busca', pequenos: true });
  assert.equal((svg.match(/<svg viewBox/g) || []).length, 2, 'deveria haver um SVG por série');
  assert.match(svg, /class="mini-head"/);
});

test('o SVG não é esticado: sem preserveAspectRatio="none"', () => {
  // Esticar deformava texto e pontos.
  const svg = graficoLinha(serie, { titulo: 'Visitas' });
  assert.ok(!svg.includes('preserveAspectRatio'));
});

test('cada dia tem tooltip nativo com data e valor', () => {
  const svg = graficoLinha(serie, { titulo: 'Visitas' });
  assert.match(svg, /<title>23\/08 · ClaudeBot: 47<\/title>/);
});

test('o eixo X não lota: no máximo seis datas', () => {
  const pontos = Array.from({ length: 30 }, (_, i) => ({
    x: `2026-11-${String(i + 1).padStart(2, '0')}`, y: i }));
  const svg = graficoLinha([{ nome: 'X', pontos }]);
  const datas = svg.match(/class="eixo" x="[^"]+" y="[^"]+" text-anchor="(start|middle|end)">\d\d\/\d\d/g) || [];
  assert.ok(datas.length <= 6, `rotulou ${datas.length} datas`);
  assert.ok(datas.length >= 2);
});

// --- O CSS que os painéis pequenos precisam ---
//
// 04/12/2026: o modo "pequenos" foi para produção sem as regras de estilo.
// O <rect class="hit"> do tooltip ficou com o preenchimento padrão do SVG,
// que é preto, e cobriu cada painel inteiro. Os testes passavam porque só
// olhavam o SVG, nunca o CSS que o acompanha.
test('cada classe que o gráfico usa tem regra no CSS do painel', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const css = await readFile(fileURLToPath(new URL('../lib/ui.mjs', import.meta.url)), 'utf8');
  const html = graficoLinha([{ nome: 'Impressões', pontos: [
    { x: '2026-11-01', y: 10 }, { x: '2026-11-02', y: 20 }] }], { titulo: 'T', pequenos: true });
  const classes = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));
  for (const c of classes) {
    assert.match(css, new RegExp(`\\.${c}[\\s{:,.+]`), `classe .${c} sem regra no CSS`);
  }
  assert.match(css, /\.hit\{fill:transparent/, 'a área de tooltip precisa ser transparente');
});
