// Tela inicial do painel ("/").
//
// A Fila fazia dois papéis: era a porta de entrada e a mesa de trabalho. Quem
// abria o painel via de cara a lista de revisão inteira, sem saber em que
// etapa do caminho cada coisa estava. Esta tela mostra o caminho — de onde o
// tópico sai até onde o resultado é medido — e leva para a tela de cada etapa.
// A Fila continua igual, agora em /fila.
//
// Os redirecionamentos antigos (?ok=, ?aviso=, ?iniciado=, ...) ainda apontam
// para "/". Em vez de mexer em cada um, esta tela repassa o aviso para a Fila,
// que é quem sabe mostrá-lo.
import { requireAuth } from '../../lib/auth.mjs';
import { comErro } from '../../lib/erro.mjs';
import { sql } from '../../lib/db.mjs';
import { clienteAtual } from '../../lib/tenant.mjs';
import { page, send, esc } from '../../lib/ui.mjs';

/** Parâmetros que a Fila transforma em aviso. Qualquer um deles manda para lá. */
export const AVISOS_DA_FILA = ['ok', 'aviso', 'iniciado', 'republicado', 'clusters',
                               'fila', 'destravados', 'arquivado'];

/** Query string original, sem tocar em nada — a Fila lê os mesmos campos. */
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
.fluxo{list-style:none;margin:0;padding:0;display:grid;gap:10px;
  grid-template-columns:repeat(auto-fit,minmax(200px,1fr));counter-reset:etapa}
.fluxo li{counter-increment:etapa}
.etapa{display:flex;flex-direction:column;height:100%;text-decoration:none;color:var(--ink);
  border:1px solid var(--rule);border-left:3px solid var(--proof);background:var(--surface);
  padding:16px 18px;transition:border-color .12s,transform .12s}
.etapa:hover{border-color:var(--proof);transform:translateX(2px)}
.etapa .k{font-family:var(--mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
.etapa .k::before{content:counter(etapa,decimal-leading-zero) " · "}
.etapa strong{font-family:var(--serif);font-size:21px;font-weight:400;margin:4px 0 6px;letter-spacing:-.01em}
.etapa .d{font-size:14px;color:var(--muted);margin:0;flex:1}
.etapa .n{font-family:var(--mono);font-size:12px;color:var(--accent);margin-top:10px}
.config{display:flex;gap:10px;flex-wrap:wrap}
.config a{font-family:var(--mono);font-size:12px;text-decoration:none;color:var(--ink);
  border:1px solid var(--rule);background:var(--surface);padding:10px 14px}
.config a:hover{border-color:var(--proof);color:var(--proof)}
.config a span{display:block;color:var(--muted);font-size:11px;margin-top:2px}
`;

const n = (v) => Number(v) || 0;
const plural = (q, um, varios) => `${q} ${q === 1 ? um : varios}`;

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

  const etapas = [
    { href: '/topicos', nome: 'Tópicos', d: 'O que responder a seguir. Entra aprovado na fila.',
      n: plural(n(t.fila), 'tópico na fila', 'tópicos na fila') },
    { href: '/fila', nome: 'Produção', d: 'Disparar a escrita e acompanhar o que está em curso.',
      n: n(t.escrevendo) ? plural(n(t.escrevendo), 'sendo escrito', 'sendo escritos') : 'nada em curso' },
    { href: '/fila', nome: 'Revisão', d: 'Artigos que esperam a sua mão antes de sair.',
      n: plural(n(a.revisao), 'esperando revisão', 'esperando revisão')
        + (n(a.prontos) ? ` · ${plural(n(a.prontos), 'fora do ar', 'fora do ar')}` : '') },
    { href: '/fila', nome: 'No ar', d: 'O que está publicado. Abrir um artigo permite corrigir e republicar.',
      n: plural(n(a.no_ar), 'publicado', 'publicados') },
    { href: '/desempenho', nome: 'Desempenho', d: 'Impressões, cliques e visitas de robôs de IA.', n: '' },
    { href: '/consultas', nome: 'Consultas', d: 'O que as pessoas buscam e já encontram o site.', n: '' },
  ];

  const config = [
    { href: '/produtos', nome: 'Produtos', d: 'o que o texto pode indicar' },
    { href: '/clientes', nome: 'Clientes', d: 'qual site o painel olha' },
    { href: '/contatos', nome: 'Contatos', d: 'mensagens recebidas' },
    { href: '/diagnostico', nome: 'Diagnóstico', d: 'auditoria de um site' },
  ];

  const body = `<style>${CSS}</style>
<h1 class="lede">Do tópico à <em>consulta</em>.</h1>
<p class="sub">O caminho de cada artigo de ${esc(client.name)}, etapa por etapa.</p>

<h2 class="sec">Fluxo</h2>
<ol class="fluxo">
${etapas.map((e) => `  <li><a class="etapa" href="${e.href}">
    <span class="k">etapa</span>
    <strong>${esc(e.nome)}</strong>
    <p class="d">${esc(e.d)}</p>
    ${e.n ? `<span class="n">${esc(e.n)}</span>` : ''}
  </a></li>`).join('\n')}
</ol>

<h2 class="sec">Configuração</h2>
<nav class="config">
${config.map((c) => `  <a href="${c.href}">${esc(c.nome)}<span>${esc(c.d)}</span></a>`).join('\n')}
</nav>`;

  send(res, page({ title: 'Início', body, cliente: client.name }));
}));
