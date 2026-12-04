// Gráficos em SVG gerado no servidor.
//
// Sem biblioteca e sem JavaScript no cliente: o painel já é HTML renderizado no
// servidor, SVG inline funciona com JS desativado, e não há dependência nova.
//
// Princípios que atravessam o arquivo:
//  1. Nenhum gráfico é desenhado sem dado. Eixo vazio com zeros sugere fracasso,
//     e ausência de medição não é fracasso.
//  2. Séries com unidades ou escalas diferentes não dividem eixo. Cliques (poucos)
//     sumiam sob impressões (muitas). Por isso o modo "pequenos" dá a cada série
//     o seu próprio painel e o seu próprio eixo.
//  3. O SVG mantém a proporção do desenho. Esticar com preserveAspectRatio="none"
//     deformava texto e pontos. Em tela estreita, o gráfico rola na horizontal.
//  4. Cada dia tem tooltip nativo (<title>), para o número exato sem adivinhar
//     a altura da linha.

const esc = (s = '') => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Cores das séries, todas legíveis sobre fundo escuro. A primeira é o acento da
// interface; as demais diferenciam séries sem depender só de cor (há legenda).
const CORES = ['#7CC4F0', '#F2B35C', '#6FD3A0', '#B39DDB', '#8A9AAE'];

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

const W = 720;                              // largura de referência do viewBox
const MARG = { L: 44, R: 14, T: 16, B: 26 };
const ALTURA_PEQUENO = 118;

/** Datas contínuas entre início e fim, para o eixo não pular dias sem dado. */
export function eixoDeDatas(inicio, fim) {
  const dias = [];
  const d = new Date(inicio);
  const ate = new Date(fim);
  while (d <= ate) {
    dias.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dias;
}

/** dd/mm a partir de AAAA-MM-DD. */
const dm = (iso) => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}`;

/**
 * Passo "redondo" do eixo Y: quatro divisões acima de zero, em múltiplos de
 * 1, 2 ou 5 vezes uma potência de dez. Assim o eixo marca 0, 5, 10, 15, 20 em
 * vez de 0, 13, 25, que é o que o gráfico antigo mostrava.
 */
export function passoDoEixo(maximo) {
  const bruto = Math.max(num(maximo) / 4, 1);
  const exp = 10 ** Math.floor(Math.log10(bruto));
  const f = bruto / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return Math.ceil(nice * exp);
}

/** Índices do eixo X que recebem rótulo: no máximo seis, sempre com o primeiro e o último. */
function indicesDoEixoX(n) {
  const alvo = Math.min(n, 6);
  const idx = new Set();
  for (let k = 0; k < alvo; k++) idx.add(Math.round((k * (n - 1)) / Math.max(alvo - 1, 1)));
  return [...idx].sort((a, b) => a - b);
}

/**
 * Um painel SVG: grade, eixo Y com marcas redondas, eixo X com datas, uma ou
 * mais linhas, área opcional e tooltip por dia.
 */
function svgPainel({ eixoX, series, altura, maximo, area = false, picos = true, rotulo = '' }) {
  const n = eixoX.length;
  const larg = W - MARG.L - MARG.R;
  const alt = altura - MARG.T - MARG.B;
  const passo = passoDoEixo(maximo);
  const topo = passo * 4;
  const px = (i) => MARG.L + (n === 1 ? larg / 2 : (i / (n - 1)) * larg);
  const py = (v) => MARG.T + alt - (num(v) / topo) * alt;
  const base = py(0);
  const largCol = larg / Math.max(n - 1, 1);

  const grade = [0, 1, 2, 3, 4].map((k) => {
    const y = py(k * passo).toFixed(1);
    return `<line x1="${MARG.L}" x2="${W - MARG.R}" y1="${y}" y2="${y}" stroke="${k === 0 ? '#2A3645' : '#1A2430'}" stroke-width="1"/>
    <text x="${MARG.L - 8}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" class="eixo">${k * passo}</text>`;
  }).join('');

  const desenhos = series.map((s) => {
    const pts = eixoX.map((x, i) => {
      const v = num(s.mapa.get(x) ?? 0);
      return { x: px(i), y: py(v), v, dia: x };
    });
    const linha = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaD = area
      ? `${linha} L${px(n - 1).toFixed(1)},${base.toFixed(1)} L${px(0).toFixed(1)},${base.toFixed(1)} Z`
      : '';
    const pico = pts.reduce((a, p) => (p.v > a.v ? p : a), pts[0]);
    const ultimo = pts[n - 1];

    const marcaPico = picos && pico.v > 0
      ? `<text class="rot" x="${pico.x.toFixed(1)}" y="${(pico.y - 8).toFixed(1)}">${pico.v}</text>`
      : '';

    const hits = pts.map((p) => `<rect class="hit" x="${(p.x - largCol / 2).toFixed(1)}" y="${MARG.T}"
      width="${largCol.toFixed(1)}" height="${alt}"><title>${dm(p.dia)} · ${esc(s.nome)}: ${p.v}</title></rect>`).join('');

    return `${areaD ? `<path class="area" d="${areaD}" style="fill:${s.cor}"/>` : ''}
    <path d="${linha}" fill="none" stroke="${s.cor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${ultimo.x.toFixed(1)}" cy="${ultimo.y.toFixed(1)}" r="3" fill="${s.cor}"/>
    ${marcaPico}${hits}`;
  }).join('');

  const rotulosX = indicesDoEixoX(n).map((i) => {
    const anc = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
    return `<text class="eixo" x="${px(i).toFixed(1)}" y="${altura - 7}" text-anchor="${anc}">${dm(eixoX[i])}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${altura}" role="img" aria-label="${esc(rotulo)}">
    ${grade}${desenhos}${rotulosX}
  </svg>`;
}

/**
 * Linha temporal.
 *
 * Modo padrão: todas as séries num único eixo. Só use quando têm a mesma unidade.
 * Modo `pequenos: true`: um painel por série, cada um com o próprio eixo, e
 * pico e total no cabeçalho. Use para impressões e cliques, ou para crawlers.
 *
 * @param {Array<{nome:string, pontos:Array<{x:string, y:number}>}>} series
 */
export function graficoLinha(series, { altura = 200, titulo = '', unidade = '', pequenos = false } = {}) {
  const comDado = series.filter((s) => s.pontos.some((p) => num(p.y) > 0));
  if (!comDado.length) return '';

  const eixoX = [...new Set(comDado.flatMap((s) => s.pontos.map((p) => p.x)))].sort();
  if (eixoX.length < 2) return '';   // um ponto não é uma linha

  const itens = comDado.map((s, i) => {
    const mapa = new Map(s.pontos.map((p) => [p.x, num(p.y)]));
    const valores = eixoX.map((x) => mapa.get(x) ?? 0);
    const maximo = Math.max(...valores, 0);
    const diaPico = eixoX[valores.indexOf(maximo)];
    const total = valores.reduce((acc, v) => acc + v, 0);
    return { nome: s.nome, cor: CORES[i % CORES.length], mapa, maximo, diaPico, total };
  });

  const cab = titulo
    ? `<figcaption>${esc(titulo)}${unidade ? ` <span>(${esc(unidade)})</span>` : ''}</figcaption>`
    : '';

  if (pequenos) {
    const blocos = itens.map((it) => `<div class="mini">
      <div class="mini-head"><span><i class="sw" style="background:${it.cor}"></i>${esc(it.nome)}</span><b>${it.total}</b></div>
      <div class="mini-sub">pico de ${it.maximo} em ${dm(it.diaPico)}</div>
      <div class="scroll">${svgPainel({
        eixoX, altura: ALTURA_PEQUENO, maximo: it.maximo, area: true, picos: true,
        series: [{ nome: it.nome, cor: it.cor, mapa: it.mapa }], rotulo: `${titulo} — ${it.nome}`,
      })}</div>
    </div>`).join('');
    return `<figure class="chart">${cab}${blocos}</figure>`;
  }

  const maximo = Math.max(...itens.map((it) => it.maximo), 1);
  const svg = svgPainel({
    eixoX, altura, maximo, area: itens.length === 1, picos: itens.length === 1,
    series: itens, rotulo: titulo,
  });
  const legenda = itens.map((it) => `<span class="leg"><i style="background:${it.cor}"></i>${esc(it.nome)} <b>${it.total}</b></span>`).join('');

  return `<figure class="chart">
  ${cab}
  <div class="scroll">${svg}</div>
  <div class="legenda">${legenda}</div>
</figure>`;
}

/**
 * Barras horizontais. Usado para custo por artigo e distribuição de posições.
 * @param {Array<{rotulo:string, valor:number}>} itens
 */
export function graficoBarras(itens, { titulo = '', formata = (v) => v } = {}) {
  const validos = itens.filter((i) => num(i.valor) > 0);
  if (!validos.length) return '';

  const max = Math.max(...validos.map((i) => num(i.valor)));
  const linhas = validos.map((i) => {
    const pct = (num(i.valor) / max) * 100;
    return `<div class="barra-linha">
      <span class="barra-rotulo">${esc(i.rotulo)}</span>
      <span class="barra-trilho"><span class="barra" style="width:${pct.toFixed(1)}%"></span></span>
      <span class="barra-valor">${esc(formata(i.valor))}</span>
    </div>`;
  }).join('');

  return `<figure class="chart">
  ${titulo ? `<figcaption>${esc(titulo)}</figcaption>` : ''}
  <div class="barras">${linhas}</div>
</figure>`;
}

/**
 * Distribuição de ranking (PRD §29): quantos artigos em cada faixa.
 * Só considera artigo com posição medida — artigo sem dado não é "posição ruim",
 * é ausência de medição, e somá-lo à última faixa mentiria.
 */
export function distribuicaoDeRanking(artigos) {
  // `Number(null)` é 0 e `Number.isFinite(0)` é true. Por isso artigo SEM posição
  // medida caía em "Top 3". Posição válida no Google começa em 1.
  const comPosicao = artigos.filter((a) => {
    if (a.position === null || a.position === undefined || a.position === '') return false;
    const p = Number(a.position);
    return Number.isFinite(p) && p >= 1;
  });
  if (!comPosicao.length) return { total: 0, faixas: [] };
  const faixa = (p) => (p <= 3 ? 'Top 3' : p <= 10 ? 'Top 10' : p <= 20 ? 'Top 20' : 'Além do Top 20');
  const contagem = new Map([['Top 3', 0], ['Top 10', 0], ['Top 20', 0], ['Além do Top 20', 0]]);
  for (const a of comPosicao) contagem.set(faixa(Number(a.position)), contagem.get(faixa(Number(a.position))) + 1);
  return {
    total: comPosicao.length,
    faixas: [...contagem].map(([rotulo, valor]) => ({ rotulo, valor })),
  };
}
