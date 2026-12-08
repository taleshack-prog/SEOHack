// Citações em IA — as IAs citam a casa quando alguém vai comprar?
//
// 08/12/2026. Resposta à auditoria externa de "visibilidade em IA": o dado
// que importava ("citação como fonte = 0") estava certo, mas vinha misturado
// com concorrentes que eram produtos da própria casa e com perguntas que
// ninguém faz antes de comprar. Esta tela mostra o mesmo dado sem essas duas
// distorções:
//
//   - as perguntas são as de compra de cada produto (Produtos, ou o bloco
//     "monitor" de seeds/targets.json), feitas toda terça à Perplexity e ao
//     Claude pelo cron de citação;
//   - todo domínio da casa conta como da casa; só terceiros entram na lista de
//     concorrentes.
//
// E a parte que dá para consertar hoje: a ficha técnica (JSON-LD) das páginas
// de produto, checada ao vivo quando o operador pede (?paginas=1) — buscar seis
// sites a cada abertura da tela deixaria tudo lento à toa.
//
// GET /citacoes            → resultado da última medição
// GET /citacoes?paginas=1  → idem, com a checagem das páginas de produto
import { requireAuth } from '../../lib/auth.mjs';
import { comErro } from '../../lib/erro.mjs';
import { sql } from '../../lib/db.mjs';
import { clienteAtual } from '../../lib/tenant.mjs';
import { page, send, esc } from '../../lib/ui.mjs';
import {
  monitorDoArquivo, mapaDeMarca, perguntasDeCompra, resumirMonitor, lacunasDeCitacao, MAX_PERGUNTAS,
} from '../../lib/monitor-ia.mjs';
import { paginasDeProduto, auditarPaginasDeProduto } from '../../lib/schema-produto.mjs';

const CSS = `
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:0 0 8px}
.kpi{border:1px solid var(--rule);background:var(--surface);padding:14px 16px}
.kpi b{display:block;font-family:var(--serif);font-size:30px;font-weight:400;line-height:1.1}
.kpi span{font-size:13px;color:var(--muted)}
.sim{color:var(--ok);font-family:var(--mono);font-size:12px}
.nao{color:var(--danger);font-family:var(--mono);font-size:12px}
.quem{font-family:var(--mono);font-size:12px;color:var(--muted)}
.achado{font-size:14px;margin:4px 0}
.achado.ok::before{content:"ok · ";color:var(--ok);font-family:var(--mono);font-size:11px}
.achado.alerta::before{content:"atenção · ";color:var(--warn);font-family:var(--mono);font-size:11px}
.achado.falha::before{content:"falha · ";color:var(--danger);font-family:var(--mono);font-size:11px}
.pagina{border:1px solid var(--rule);background:var(--surface);padding:16px 18px;margin-bottom:12px}
.pagina h3{font-family:var(--serif);font-weight:400;font-size:20px;margin:0 0 6px}
.pagina pre{white-space:pre-wrap;word-break:break-word;font-family:var(--mono);font-size:12px;
  background:var(--paper);border:1px solid var(--rule);padding:12px;max-height:320px;overflow:auto}
.pagina details summary{cursor:pointer;font-family:var(--mono);font-size:12px;color:var(--proof);margin-top:8px}
`;

const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);

/** Última medição de cada par pergunta × motor. */
function ultimas(linhas = []) {
  const vistos = new Set();
  return linhas.filter((l) => {
    const k = `${l.engine}|${String(l.query).toLowerCase()}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

function blocoPaginas(resultados) {
  if (!resultados.length) {
    return '<p class="note">Nenhuma página de produto com endereço https cadastrada.</p>';
  }
  return resultados.map((r) => `<div class="pagina">
  <h3>${esc(r.produto.nome || r.host)}</h3>
  <p class="quem"><a href="${esc(r.produto.url)}" rel="noopener" target="_blank">${esc(r.produto.url)}</a></p>
  ${r.erro
    ? `<p class="achado falha">não consegui ler a página: ${esc(r.erro)}</p>`
    : r.achados.map((a) => `<p class="achado ${a.estado}">${esc(a.texto)}</p>`).join('')}
  ${r.produto.perguntas?.length && !r.temFaq
    ? `<p class="note">Perguntas de compra para responder na página: ${r.produto.perguntas.map((q) => `“${esc(q)}”`).join(', ')}.</p>`
    : ''}
  ${r.temProduto && r.temFaq ? '' : `<details><summary>JSON-LD sugerido para colar no &lt;head&gt;</summary>
  <pre>${esc(`<script type="application/ld+json">\n${JSON.stringify(r.sugestao, null, 2)}\n</script>`)}</pre>
  <p class="note">Confira nome, descrição e categoria antes de publicar. Preço só entra se estiver
  cadastrado no bloco "monitor" de seeds/targets.json (campo oferta).</p></details>`}
</div>`).join('');
}

export default comErro(requireAuth(async (req, res) => {
  const client = await clienteAtual(req);
  const monitor = client.adapter_config?.monitor || monitorDoArquivo(client.domain);
  const marca = mapaDeMarca(client, monitor);
  const planejadas = perguntasDeCompra(client, monitor, { teto: 99 });

  let linhas = [];
  let semMigracao = false;
  try {
    linhas = await sql`
      SELECT engine, query, product, own_cited, own_hosts, mentioned, third_party,
             citation_snippet, checked_at
        FROM ai_citations
       WHERE client_id = ${client.id} AND intent = 'compra'
         AND checked_at > NOW() - INTERVAL '21 days'
       ORDER BY checked_at DESC`;
  } catch (err) {
    if (/intent|own_cited|column/i.test(err.message)) semMigracao = true;
    else throw err;
  }

  const recentes = ultimas(linhas);
  const r = resumirMonitor(recentes);
  const lacunas = lacunasDeCitacao(recentes, { limite: 20 });

  const checar = String(req.query?.paginas || '') === '1';
  const paginas = paginasDeProduto(client, monitor);
  const resultados = checar
    ? await auditarPaginasDeProduto(paginas, { orgId: monitor?.orgId || null })
    : [];

  const vazio = !recentes.length;

  const body = `<style>${CSS}</style>
<p class="sub" style="margin-bottom:6px"><a href="/">← Início</a></p>
<h1 class="lede">As IAs citam a casa quando alguém <em>vai comprar</em>?</h1>
<p class="sub">Toda terça, ${MAX_PERGUNTAS} perguntas de compra (rodízio entre ${planejadas.length} cadastradas)
vão à Perplexity e ao Claude. Conta como da casa qualquer um destes domínios:
${marca.dominios.map((d) => `<span class="quem">${esc(d)}</span>`).join(', ') || 'nenhum'}.
Só terceiros entram como concorrentes.</p>

${semMigracao ? `<div class="empty"><strong>Falta aplicar a migração 006.</strong>
Rode <code>npm run migrate</code> no SEOHack. Até lá o cron não consegue gravar as perguntas de compra.</div>` : ''}

${!semMigracao && vazio ? `<div class="empty"><strong>Ainda não há medição de compra.</strong>
O cron de citação roda às terças, 18h (Brasília). ${planejadas.length
  ? `${planejadas.length} perguntas estão prontas para a próxima rodada.`
  : 'Cadastre perguntas de compra na tela <a href="/produtos">Produtos</a>.'}</div>` : ''}

${vazio ? '' : `<div class="kpis">
  <div class="kpi"><b>${r.citadas}/${r.perguntas}</b><span>respostas que citam um site da casa</span></div>
  <div class="kpi"><b>${r.mencionadas}</b><span>mencionam a marca, com ou sem link</span></div>
  <div class="kpi"><b>${pct(r.shareDeVoz)}</b><span>das fontes citadas são da casa</span></div>
  <div class="kpi"><b>${r.concorrentes.length}</b><span>sites de terceiros citados no lugar</span></div>
</div>

<h2 class="sec">Por produto</h2>
<table><thead><tr><th>Produto</th><th>Respostas</th><th>Com fonte da casa</th><th>Com menção</th></tr></thead><tbody>
${r.produtos.map((p) => `<tr><td>${esc(p.produto)}</td><td class="num">${p.perguntas}</td>
  <td class="num">${p.citadas}</td><td class="num">${p.mencionadas}</td></tr>`).join('')}
</tbody></table>

<h2 class="sec">Pergunta por pergunta</h2>
<table><thead><tr><th>Pergunta</th><th>Motor</th><th>Casa</th><th>Quem foi citado</th></tr></thead><tbody>
${recentes.map((l) => `<tr>
  <td>${esc(l.query)}<br><span class="quem">${esc(l.product || '')}</span></td>
  <td class="num">${esc(l.engine)}</td>
  <td>${l.own_cited
    ? `<span class="sim">${esc((l.own_hosts || []).join(', '))}</span>`
    : `<span class="nao">não</span>${Array.isArray(l.mentioned) && l.mentioned.length
      ? `<br><span class="quem">menciona ${esc(l.mentioned.join(', '))}</span>` : ''}`}</td>
  <td class="quem">${esc((l.third_party || []).slice(0, 4).map((t) => t.host || t).join(', ') || '—')}</td>
</tr>`).join('')}
</tbody></table>

<h2 class="sec">Concorrentes de verdade</h2>
${r.concorrentes.length ? `<table><thead><tr><th>Site</th><th>Vezes citado</th><th>Nas perguntas de</th></tr></thead><tbody>
${r.concorrentes.slice(0, 15).map((c) => `<tr><td>${esc(c.host)}</td><td class="num">${c.vezes}</td>
  <td class="quem">${esc(c.produtos.join(', '))}</td></tr>`).join('')}
</tbody></table>` : '<p class="note">Nenhum site de terceiros citado.</p>'}

<h2 class="sec">Lacunas que vão para a pauta</h2>
<p class="note">Perguntas em que nenhuma IA citou a casa. A pauta automática da segunda-feira
recebe esta lista e prioriza temas que as respondam.</p>
${lacunas.length ? `<ul>${lacunas.map((l) => `<li>${esc(l.pergunta)}${l.produto ? ` <span class="quem">(${esc(l.produto)})</span>` : ''}</li>`).join('')}</ul>`
  : '<p class="note">Nenhuma: toda pergunta medida teve fonte da casa.</p>'}`}

<h2 class="sec">Páginas de produto: o que os robôs leem</h2>
<p class="note">Quem pergunta "qual ferramenta usar" cai na página do produto, não no artigo.
A checagem busca cada página sem JavaScript, como os robôs de IA, e entrega o JSON-LD
(SoftwareApplication e, quando a página já tem perguntas visíveis, FAQPage) para colar.</p>
${checar ? blocoPaginas(resultados)
  : `<form method="GET" action="/citacoes"><input type="hidden" name="paginas" value="1">
  <button type="submit">Checar ${paginas.length} ${paginas.length === 1 ? 'página' : 'páginas'} agora</button></form>`}
`;

  send(res, page({ title: 'Citações em IA', body, cliente: client.name }));
}));
