// Tela inicial do painel ("/").
//
// A Fila fazia dois papéis: porta de entrada e mesa de trabalho. Quem abria o
// painel via a lista de revisão inteira sem saber em que etapa cada coisa
// estava. Esta tela desenha o caminho como um fluxo dirigido: cada tela é um
// container, as setas dizem para onde o trabalho anda, e cada container mostra
// o próprio estado (ok, pede atenção, parado) com o número que o justifica.
// A Fila continua igual, agora em /fila.
//
// Os redirecionamentos antigos (?ok=, ?aviso=, ?iniciado=, ...) ainda apontam
// para "/". Em vez de mexer em cada um, esta tela repassa o aviso para a Fila,
// que é quem sabe mostrá-lo.
//
// Todo número aqui vem de uma consulta ao banco do cliente da sessão. Sem dado,
// o container diz que não há dado; ele não mostra zero como se fosse medição.
import { requireAuth } from '../../lib/auth.mjs';
import { comErro } from '../../lib/erro.mjs';
import { sql } from '../../lib/db.mjs';
import { clienteAtual } from '../../lib/tenant.mjs';
import { page, send, esc } from '../../lib/ui.mjs';

/** Parâmetros que a Fila transforma em aviso. Qualquer um deles manda para lá. */
export const AVISOS_DA_FILA = ['ok', 'aviso', 'iniciado', 'republicado', 'clusters',
                               'fila', 'destravados', 'arquivado'];

/** Query string original, sem tocar em nada: a Fila lê os mesmos campos. */
function queryString(req) {
  const url = String(req?.url || '');
  const i = url.indexOf('?');
  if (i >= 0) return url.slice(i + 1);
  const q = req?.query || {};
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    for (const item of [].concat(v)) p.append(k, String(item));
  }
  return p.toString();
}

const CSS = `
.canvas{position:relative;border:1px solid var(--rule);border-radius:14px;padding:26px 24px 30px;
  background-color:var(--paper);
  background-image:radial-gradient(circle at 1px 1px,var(--line) 1px,transparent 0);
  background-size:22px 22px}
.raia+.raia{margin-top:30px}
.raia-t{font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;
  color:var(--muted);margin:0 0 12px;display:flex;gap:10px;align-items:center}
.raia-t::after{content:"";flex:1;border-top:1px dashed var(--rule)}
.trilho{display:flex;align-items:stretch;gap:0}
.trilho.solto{gap:44px}
.seta{flex:0 0 44px;display:flex;align-items:center;justify-content:center;color:var(--muted)}
.seta svg{width:40px;height:14px;overflow:visible}
.seta path{stroke:currentColor;stroke-width:1.5;fill:none}
.no{flex:1 1 0;min-width:0;display:flex;flex-direction:column;text-decoration:none;color:var(--ink);
  background:var(--surface);border:1px solid var(--rule);border-radius:10px;padding:14px 16px 12px;
  box-shadow:0 1px 0 rgba(0,0,0,.25);transition:border-color .12s,transform .12s}
.no:hover{border-color:var(--accent);transform:translateY(-1px)}
.no .topo{display:flex;justify-content:space-between;align-items:center;gap:8px}
.no .nome{font-family:var(--sans);font-weight:600;font-size:15px;letter-spacing:-.01em}
.no .tag{font-family:var(--mono);font-size:10px;color:var(--muted)}
.no .n{font-family:var(--serif);font-size:30px;line-height:1.1;margin:10px 0 2px}
.no .n.vazio{font-size:18px;color:var(--muted);margin:16px 0 6px}
.no .estado{display:flex;align-items:center;gap:7px;font-family:var(--mono);font-size:11px;color:var(--muted)}
.no .d{font-size:13px;color:var(--muted);margin:10px 0 0;flex:1;line-height:1.45}
.no .abrir{font-family:var(--mono);font-size:11px;color:var(--accent);margin-top:12px}
.pt{width:8px;height:8px;border-radius:50%;flex:none;background:var(--muted)}
.pt.ok{background:var(--success)}
.pt.atencao{background:var(--warn)}
.pt.rodando{background:var(--accent);animation:pulse 1.6s ease-in-out infinite}
.no.atencao{border-color:color-mix(in srgb,var(--warn) 45%,var(--rule))}
.volta{display:flex;align-items:center;gap:10px;margin-top:14px;font-family:var(--mono);font-size:11px;color:var(--muted)}
.volta svg{width:28px;height:18px;flex:none}
.volta path{stroke:currentColor;stroke-width:1.5;fill:none}
.legenda-estado{display:flex;gap:18px;flex-wrap:wrap;margin-top:14px;font-family:var(--mono);font-size:11px;color:var(--muted)}
.legenda-estado span{display:inline-flex;align-items:center;gap:6px}
@media (max-width:760px){
  .trilho{flex-direction:column}
  .trilho.solto{gap:12px}
  .seta{flex-basis:30px}
  .seta svg{transform:rotate(90deg);width:26px}
  .canvas{padding:18px 14px 22px}
}
`;

const n = (v) => Number(v) || 0;
const plural = (q, um, varios) => `${q} ${q === 1 ? um : varios}`;

const SETA = '<div class="seta" aria-hidden="true"><svg viewBox="0 0 40 14"><path d="M1 7H37M31 1.5L37.5 7L31 12.5"/></svg></div>';

/**
 * Um container do fluxo.
 * @param {{href:string, nome:string, tag?:string, numero?:string|null, estado:{classe:string, texto:string}, d:string}} no
 */
export function container(no) {
  const vazio = no.numero === null || no.numero === undefined || no.numero === '';
  return `<a class="no${no.estado.classe === 'atencao' ? ' atencao' : ''}" href="${esc(no.href)}">
    <span class="topo"><span class="nome">${esc(no.nome)}</span>${no.tag ? `<span class="tag">${esc(no.tag)}</span>` : ''}</span>
    ${vazio ? '<span class="n vazio">sem dado ainda</span>' : `<span class="n">${esc(no.numero)}</span>`}
    <span class="estado"><i class="pt ${esc(no.estado.classe)}"></i>${esc(no.estado.texto)}</span>
    <p class="d">${esc(no.d)}</p>
    <span class="abrir">abrir →</span>
  </a>`;
}

/** Uma raia: título e containers ligados por setas, na ordem do fluxo. */
const raia = (titulo, nos, extra = '', { setas = true } = {}) => `<section class="raia">
  <h2 class="raia-t">${esc(titulo)}</h2>
  <div class="trilho${setas ? '' : ' solto'}">${nos.map(container).join(setas ? SETA : '')}</div>
  ${extra}
</section>`;

export default comErro(requireAuth(async (req, res) => {
  const qs = queryString(req);
  const params = new URLSearchParams(qs);
  if (AVISOS_DA_FILA.some((k) => params.has(k))) {
    res.statusCode = 302;
    res.setHeader('Location', `/fila?${qs}`);
    return res.end();
  }

  const client = await clienteAtual(req);

  const [t = {}] = await sql`
    SELECT COUNT(*) FILTER (WHERE status IN ('pending','approved'))::int AS fila,
           COUNT(*) FILTER (WHERE status = 'writing')::int AS escrevendo
      FROM topics
     WHERE client_id = ${client.id}`;

  const [a = {}] = await sql`
    SELECT COUNT(*) FILTER (WHERE status = 'needs_human')::int AS revisao,
           COUNT(*) FILTER (WHERE status = 'ready')::int AS prontos,
           COUNT(*) FILTER (WHERE status = 'published')::int AS no_ar
      FROM articles
     WHERE client_id = ${client.id}`;

  const [run] = await sql`
    SELECT status, started_at
      FROM pipeline_runs
     WHERE client_id = ${client.id} AND stage = 'content'
     ORDER BY started_at DESC LIMIT 1`;

  // Mesma janela da tela Desempenho: 30 dias somados da seo_metrics.
  const [busca = {}] = await sql`
    SELECT COUNT(*)::int AS linhas,
           COALESCE(SUM(impressions), 0)::int AS impressoes,
           COALESCE(SUM(clicks), 0)::int AS cliques
      FROM seo_metrics
     WHERE client_id = ${client.id} AND metric_date > CURRENT_DATE - 30`;

  const [consultas = {}] = await sql`
    SELECT COUNT(*)::int AS total
      FROM gsc_query_metrics
     WHERE client_id = ${client.id}
       AND period_start = (SELECT MAX(period_start) FROM gsc_query_metrics
                            WHERE client_id = ${client.id})`;

  // A tela Contatos não filtra por cliente (o formulário é do hub), então aqui também não.
  const [leads = {}] = await sql`
    SELECT COUNT(*) FILTER (WHERE status = 'novo')::int AS novos FROM leads`;

  // Perguntas de compra medidas nas últimas 3 semanas. Sem a migração 006 a
  // coluna não existe, e o container diz isso em vez de derrubar a tela.
  let ia = null;
  try {
    [ia = {}] = await sql`
      SELECT COUNT(*)::int AS medidas,
             COUNT(*) FILTER (WHERE own_cited)::int AS citadas
        FROM ai_citations
       WHERE client_id = ${client.id} AND intent = 'compra'
         AND checked_at > NOW() - INTERVAL '21 days'`;
  } catch { ia = null; }

  const produtos = Array.isArray(client?.adapter_config?.products) ? client.adapter_config.products : [];

  const rodando = run?.status === 'running';
  const falhou = run?.status === 'failed';

  const ok = (texto) => ({ classe: 'ok', texto });
  const atencao = (texto) => ({ classe: 'atencao', texto });
  const parado = (texto) => ({ classe: 'parado', texto });

  const produzir = [
    { href: '/topicos', nome: 'Tópicos', tag: '01',
      numero: String(n(t.fila)),
      estado: n(t.fila) ? ok(plural(n(t.fila), 'tópico na fila', 'tópicos na fila')) : atencao('fila vazia'),
      d: 'O que responder a seguir. A pauta automática roda às sextas e é escrita na segunda.' },
    { href: '/fila#producao', nome: 'Produção', tag: '02',
      numero: rodando ? 'rodando' : String(n(t.escrevendo)),
      estado: rodando ? { classe: 'rodando', texto: 'produzindo agora' }
        : n(t.escrevendo) ? atencao(plural(n(t.escrevendo), 'tópico travado', 'tópicos travados'))
        : falhou ? atencao('última execução falhou')
        : parado('nada em curso'),
      d: 'Dispara a escrita dos próximos artigos da fila.' },
    { href: '/fila#revisao', nome: 'Revisão', tag: '03',
      numero: String(n(a.revisao)),
      estado: n(a.revisao) ? atencao('esperando você') : ok('nada parado'),
      d: 'Artigos que precisam da sua mão antes de sair.' },
    { href: '/fila#no-ar', nome: 'No ar', tag: '04',
      numero: String(n(a.no_ar)),
      estado: n(a.prontos) ? atencao(`${plural(n(a.prontos), 'escrito', 'escritos')} fora do ar`)
        : n(a.no_ar) ? ok('publicados') : parado('nada publicado'),
      d: 'O que está publicado. Abrir um artigo permite corrigir e republicar.' },
  ];

  const temBusca = n(busca.linhas) > 0;
  const medir = [
    { href: '/desempenho', nome: 'Desempenho', tag: '05',
      numero: temBusca ? `${n(busca.impressoes)}` : null,
      estado: temBusca ? ok(`impressões · ${plural(n(busca.cliques), 'clique', 'cliques')} em 30 dias`)
        : parado('Search Console sem dados'),
      d: 'Impressões, cliques, ranking e visitas de robôs de IA.' },
    { href: '/consultas', nome: 'Consultas', tag: '06',
      numero: n(consultas.total) ? String(n(consultas.total)) : null,
      estado: n(consultas.total) ? ok('buscas que já acham o site') : parado('coleta semanal ainda vazia'),
      d: 'O que as pessoas digitaram. Uma consulta vira tópico com um clique.' },
    { href: '/citacoes', nome: 'Citações em IA', tag: '07',
      numero: ia && n(ia.medidas) ? `${n(ia.citadas)}/${n(ia.medidas)}` : null,
      estado: !ia ? atencao('falta rodar npm run migrate')
        : n(ia.medidas) ? (n(ia.citadas) ? ok('respostas de compra citam a casa') : atencao('nenhuma resposta cita a casa'))
        : parado('primeira medição na terça'),
      d: 'Perguntas de compra feitas à Perplexity e ao Claude, e quem elas citam.' },
    { href: '/contatos', nome: 'Contatos', tag: '08',
      numero: String(n(leads.novos)),
      estado: n(leads.novos) ? atencao(plural(n(leads.novos), 'mensagem nova', 'mensagens novas')) : ok('nada sem resposta'),
      d: 'Mensagens recebidas pelos formulários.' },
  ];

  const base = [
    { href: '/produtos', nome: 'Produtos',
      numero: String(produtos.length),
      estado: produtos.length ? ok(plural(produtos.length, 'produto', 'produtos'))
        : atencao('sem produto, todo artigo é recusado'),
      d: 'O que os artigos existem para divulgar.' },
    { href: '/clientes', nome: 'Clientes',
      numero: client.domain || client.name,
      estado: ok('site em uso no painel'),
      d: 'Trocar o site que o painel olha.' },
    { href: '/diagnostico', nome: 'Diagnóstico',
      numero: 'pública',
      estado: parado('página aberta a visitantes'),
      d: 'Auditoria de SEO de qualquer site.' },
  ];

  const VOLTA = `<p class="volta"><svg viewBox="0 0 28 18" aria-hidden="true"><path d="M26 2V9H4M9 4L3.5 9L9 14"/></svg>
    Consultas com demanda voltam para Tópicos: o fluxo fecha o ciclo.</p>`;

  const body = `<style>${CSS}</style>
<h1 class="lede">Do tópico à <em>venda</em>.</h1>
<p class="sub">O caminho de cada artigo de ${esc(client.name)}, etapa por etapa.
Clique num container para abrir a tela dele.</p>

<div class="canvas">
${raia('Produzir', produzir)}
${raia('Medir e vender', medir, VOLTA)}
${raia('Base: o que alimenta o fluxo', base, '', { setas: false })}
<div class="legenda-estado">
  <span><i class="pt ok"></i>ok</span>
  <span><i class="pt atencao"></i>pede atenção</span>
  <span><i class="pt rodando"></i>em andamento</span>
  <span><i class="pt"></i>parado ou sem dado</span>
</div>
</div>`;

  send(res, page({ title: 'Início', body, cliente: client.name, largo: true }));
}));
