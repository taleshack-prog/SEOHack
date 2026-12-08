// Monitor de citação em IA: perguntas de compra e mapa de marca.
//
// 08/12/2026 — uma auditoria externa de "visibilidade em IA" sobre a Hack Tech
// Farm acertou num ponto e errou em dois:
//
//   - Acertou: "citação como fonte = 0". As IAs sabem que a HTF existe, mas não
//     usam páginas dela para responder quem está escolhendo uma ferramenta.
//   - Errou: contou Second Soul, GenBreed, NeuroArt e ArtHack como
//     concorrentes. São da casa. O "share of voice de 30%" era, na prática, de
//     quase todo o espaço que existia.
//   - Errou: classificou a empresa como "software de arte" e perguntou "melhor
//     software de arte do Brasil". Ninguém compra Posthink com essa busca.
//
// Este módulo é a parte pura do conserto: quais perguntas fazer (as de quem
// compra, uma lista por produto), o que conta como da casa e como resumir o
// resultado. Nenhuma função aqui faz rede.
import { createRequire } from 'node:module';

// require() com caminho literal, e não readFile: o rastreador de arquivos da
// Vercel segue o require e leva o JSON para dentro da função. Com readFile
// seria preciso declarar includeFiles em cada função que usa o monitor.
const ALVOS = createRequire(import.meta.url)('../seeds/targets.json');

// Teto semanal por motor. Com Perplexity e Claude ligados, 8 perguntas custam
// por volta de US$ 0,20 por semana — o motor inteiro gasta US$ 2 a 3 por mês e
// o monitor não pode virar o item mais caro da conta.
export const MAX_PERGUNTAS = 8;

const semWww = (h = '') => String(h).toLowerCase().replace(/^www\./, '');
const semAcento = (s = '') => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Host de uma URL, sem www. Vazio quando não é URL. */
export function hostDe(url = '') {
  try { return semWww(new URL(String(url)).hostname); } catch { return ''; }
}

/** O host pertence a um dos domínios (ele mesmo ou subdomínio)? */
export function hostDaCasa(host = '', dominios = []) {
  const h = semWww(host);
  if (!h) return false;
  return dominios.some((d) => h === d || h.endsWith(`.${d}`));
}

/**
 * Bloco "monitor" de seeds/targets.json para um domínio.
 *
 * Lido em tempo de execução, e não gravado no banco pelo `npm run configure`,
 * para o monitor funcionar no primeiro deploy sem ninguém rodar script. O banco
 * continua mandando: `adapter_config.monitor`, se existir, vence o arquivo.
 */
export function monitorDoArquivo(dominio, alvos = ALVOS) {
  return alvos?.[dominio]?.monitor || null;
}

/**
 * Tudo o que é "da casa" para um cliente.
 *
 * Domínios: o do cliente, o host do baseUrl, o host de todo produto com URL
 * própria e os listados no monitor. Nomes: os dos produtos e os do monitor —
 * servem para saber se a resposta MENCIONA a marca mesmo sem linkar.
 */
export function mapaDeMarca(client = {}, monitor = null) {
  const cfg = client.adapter_config || {};
  const mon = monitor || cfg.monitor || {};
  const produtos = Array.isArray(cfg.products) ? cfg.products : [];
  const doMonitor = Array.isArray(mon.produtos) ? mon.produtos : [];

  const dominios = new Set();
  const add = (d) => { const h = semWww(String(d || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '')); if (h.includes('.')) dominios.add(h); };
  add(client.domain);
  add(hostDe(cfg.baseUrl));
  for (const p of produtos) if (/^https:\/\//i.test(p.path || '')) add(hostDe(p.path));
  for (const p of doMonitor) if (p.url) add(hostDe(p.url));
  for (const d of mon.dominios || []) add(d);

  const nomes = new Set();
  for (const n of [...produtos.map((p) => p.name), ...doMonitor.map((p) => p.nome), ...(mon.nomes || [])]) {
    const limpo = String(n || '').trim();
    // Nome curto casa com palavra comum ("Hoop", "Art"); fica de fora.
    if (limpo.length >= 4) nomes.add(limpo);
  }

  return { dominios: [...dominios], nomes: [...nomes] };
}

/**
 * Perguntas de compra, por produto, já cortadas no teto.
 *
 * Fontes: o campo `perguntas` de cada produto (tela Produtos) e o bloco
 * `monitor.produtos` de seeds/targets.json. A ordem é intercalada — primeira
 * pergunta de cada produto, depois a segunda — e, quando há mais perguntas que
 * o teto, a janela anda a cada semana (`semana`), para nenhuma ficar sem medir.
 *
 * @returns {Array<{produto:string, pergunta:string}>}
 */
export function perguntasDeCompra(client = {}, monitor = null, { teto = MAX_PERGUNTAS, semana = 0 } = {}) {
  const cfg = client.adapter_config || {};
  const mon = monitor || cfg.monitor || {};
  const porProduto = new Map();
  const juntar = (nome, lista) => {
    const n = String(nome || '').trim();
    if (!n) return;
    if (!porProduto.has(n)) porProduto.set(n, []);
    const atual = porProduto.get(n);
    for (const q of [].concat(lista || [])) {
      const p = String(q || '').trim();
      if (p.length >= 8 && !atual.some((x) => semAcento(x) === semAcento(p))) atual.push(p);
    }
  };
  for (const p of Array.isArray(cfg.products) ? cfg.products : []) juntar(p.name, p.perguntas);
  for (const p of Array.isArray(mon.produtos) ? mon.produtos : []) juntar(p.nome, p.perguntas);

  const filas = [...porProduto].filter(([, qs]) => qs.length);
  const todas = [];
  for (let i = 0; filas.some(([, qs]) => i < qs.length); i++) {
    for (const [produto, qs] of filas) if (i < qs.length) todas.push({ produto, pergunta: qs[i] });
  }
  if (todas.length <= teto) return todas;
  const inicio = ((Number(semana) || 0) * teto) % todas.length;
  return Array.from({ length: teto }, (_, k) => todas[(inicio + k) % todas.length]);
}

/** Número da semana desde 1970, para a janela de perguntas andar sozinha. */
export const semanaAtual = (agora = Date.now()) => Math.floor(agora / (7 * 86400000));

/**
 * Separa as fontes de uma resposta em "da casa" e "de terceiros".
 * A posição (1 = primeira fonte) é preservada nos dois grupos.
 */
export function classificarFontes(fontes = [], dominios = []) {
  const proprias = [];
  const terceiros = [];
  const vistos = new Set();
  fontes.forEach((url, i) => {
    const host = hostDe(url);
    if (!host) return;
    if (hostDaCasa(host, dominios)) {
      proprias.push({ host, url, rank: i + 1 });
    } else if (!vistos.has(host)) {
      vistos.add(host);
      terceiros.push({ host, rank: i + 1 });
    }
  });
  return { proprias, terceiros };
}

/** Nomes da casa que aparecem no texto, sem diferença de acento ou caixa. */
export function mencoes(texto = '', nomes = []) {
  const t = ` ${semAcento(texto).replace(/[^a-z0-9]+/g, ' ')} `;
  return nomes.filter((n) => {
    const alvo = semAcento(n).replace(/[^a-z0-9]+/g, ' ').trim();
    return alvo && t.includes(` ${alvo} `);
  });
}

/**
 * Resumo do último lote de perguntas de compra.
 *
 * Share de voz = fontes da casa / todas as fontes. Só conta resposta medida de
 * verdade: linha antiga sem `own_cited` (nulo) não entra no denominador.
 *
 * @param {Array} linhas  ai_citations com intent = 'compra'
 */
export function resumirMonitor(linhas = []) {
  const medidas = linhas.filter((l) => l.own_cited !== null && l.own_cited !== undefined);
  const porProduto = new Map();
  const concorrentes = new Map();
  let fontesCasa = 0;
  let fontesTotal = 0;

  for (const l of medidas) {
    const prod = l.product || 'sem produto';
    if (!porProduto.has(prod)) porProduto.set(prod, { produto: prod, perguntas: 0, citadas: 0, mencionadas: 0 });
    const p = porProduto.get(prod);
    p.perguntas++;
    if (l.own_cited) p.citadas++;
    if (Array.isArray(l.mentioned) && l.mentioned.length) p.mencionadas++;

    const proprias = Array.isArray(l.own_hosts) ? l.own_hosts.length : 0;
    const terceiros = Array.isArray(l.third_party) ? l.third_party : [];
    fontesCasa += proprias;
    fontesTotal += proprias + terceiros.length;
    for (const t of terceiros) {
      const host = t?.host || t;
      if (!host) continue;
      const c = concorrentes.get(host) || { host, vezes: 0, produtos: new Set() };
      c.vezes++;
      c.produtos.add(prod);
      concorrentes.set(host, c);
    }
  }

  return {
    perguntas: medidas.length,
    citadas: medidas.filter((l) => l.own_cited).length,
    mencionadas: medidas.filter((l) => Array.isArray(l.mentioned) && l.mentioned.length).length,
    shareDeVoz: fontesTotal ? fontesCasa / fontesTotal : null,
    produtos: [...porProduto.values()].sort((a, b) => a.produto.localeCompare(b.produto)),
    concorrentes: [...concorrentes.values()]
      .map((c) => ({ host: c.host, vezes: c.vezes, produtos: [...c.produtos] }))
      .sort((a, b) => b.vezes - a.vezes || a.host.localeCompare(b.host)),
  };
}

/**
 * Perguntas de compra em que nenhuma fonte da casa apareceu — viram pauta.
 * Uma linha por pergunta (o motor que mais recentemente mediu vence) e, junto,
 * quem foi citado no lugar.
 *
 * @returns {Array<{pergunta:string, produto:string|null, citados:string[]}>}
 */
export function lacunasDeCitacao(linhas = [], { limite = 8 } = {}) {
  const porPergunta = new Map();
  for (const l of linhas) {
    if (l.own_cited === null || l.own_cited === undefined) continue;
    const chave = semAcento(l.query);
    const atual = porPergunta.get(chave) || { pergunta: l.query, produto: l.product || null, citada: false, citados: new Set() };
    if (l.own_cited) atual.citada = true;
    for (const t of Array.isArray(l.third_party) ? l.third_party : []) {
      if (t?.host || typeof t === 'string') atual.citados.add(t.host || t);
    }
    porPergunta.set(chave, atual);
  }
  return [...porPergunta.values()]
    .filter((p) => !p.citada)
    .slice(0, limite)
    .map((p) => ({ pergunta: p.pergunta, produto: p.produto, citados: [...p.citados].slice(0, 4) }));
}
