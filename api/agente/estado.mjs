// GET /api/agente/estado[?dominio=posthink.com.br]
//
// Tudo o que o agente de gestão precisa para montar a pauta da semana e dizer
// ao Tales o que depende dele, numa chamada só e só leitura. Autenticado pelo
// AGENTE_TOKEN (lib/agente.mjs), não pela sessão do painel.
//
// Cada bloco é consultado à parte e falha sozinho: uma migração que faltou
// (coluna nova de ai_citations, por exemplo) não pode apagar o relatório
// inteiro — o bloco volta com `erro` e o resto segue.
import { sql, getClient, listClients } from '../../lib/db.mjs';
import { parseNotes } from '../../lib/notes.mjs';
import { findUnsourcedStats } from '../../lib/validate.mjs';
import { conferirToken, pautaExigeAprovacao, json } from '../../lib/agente.mjs';

async function bloco(fn) {
  try { return await fn(); } catch (err) { return { erro: err.message }; }
}

const painel = (req) => {
  const host = req.headers?.['x-forwarded-host'] || req.headers?.host || '';
  return host ? `https://${host}` : '';
};

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { ok: false, erro: 'use GET' });
  const auth = conferirToken(req);
  if (!auth.ok) return json(res, auth.status, { ok: false, erro: auth.erro });

  try {
    const dominio = String(req.query?.dominio || '').trim() || undefined;
    const client = await getClient(dominio);
    const cfg = client.adapter_config || {};
    const blog = `${cfg.baseUrl || `https://${client.domain}`}${cfg.blogBasePath || '/blog'}`;
    const base = painel(req);

    const [clientes, temasEsperando, filaAprovada, segurados, temasPresos, publicados,
           desempenho, citacoes, execucoes, custo] = await Promise.all([
      bloco(async () => (await listClients()).map((c) => ({ nome: c.name, dominio: c.domain }))),

      bloco(() => sql`
        SELECT id, topic, cluster, keyword_type, source, opportunity_score, discovered_at
          FROM topics WHERE client_id = ${client.id} AND status = 'pending'
         ORDER BY opportunity_score DESC NULLS LAST, discovered_at ASC LIMIT 40`),

      bloco(() => sql`
        SELECT id, topic, cluster, keyword_type, is_pillar, opportunity_score, approved_at
          FROM topics WHERE client_id = ${client.id} AND status = 'approved'
         ORDER BY is_pillar DESC, opportunity_score DESC NULLS LAST LIMIT 40`),

      bloco(async () => (await sql`
        SELECT slug, title, cluster, markdown, created_at FROM articles
         WHERE client_id = ${client.id} AND status = 'needs_human'
         ORDER BY created_at`).map((a) => ({
          slug: a.slug,
          title: a.title,
          cluster: a.cluster,
          criado: a.created_at,
          lacunas: parseNotes(a.markdown || '').map((l) => l.instruction).filter(Boolean),
          numerosSemFonte: findUnsourcedStats(a.markdown || '').length,
          revisar: base ? `${base}/review/${a.slug}` : `/review/${a.slug}`,
        }))),

      bloco(() => sql`
        SELECT id, topic, status_reason FROM topics
         WHERE client_id = ${client.id} AND status = 'needs_human' AND status_reason IS NOT NULL
         ORDER BY assigned_at DESC NULLS LAST LIMIT 20`),

      bloco(async () => (await sql`
        SELECT slug, title, cluster, first_published_at FROM articles
         WHERE client_id = ${client.id} AND status = 'published'
           AND first_published_at > NOW() - INTERVAL '30 days'
         ORDER BY first_published_at DESC`).map((a) => ({ ...a, url: `${blog}/${a.slug}` }))),

      // Search Console chega com ~3 dias de atraso; a janela é de 30 dias de dado.
      bloco(async () => {
        const [total] = await sql`
          SELECT COALESCE(SUM(impressions),0)::int AS impressoes, COALESCE(SUM(clicks),0)::int AS cliques
            FROM seo_metrics WHERE client_id = ${client.id}
             AND metric_date > CURRENT_DATE - 33`;
        const porArtigo = await sql`
          SELECT a.slug, a.title, a.cluster,
                 SUM(m.impressions)::int AS impressoes, SUM(m.clicks)::int AS cliques,
                 ROUND(AVG(m.position)::numeric, 1) AS posicao
            FROM seo_metrics m JOIN articles a ON a.id = m.article_id
           WHERE m.client_id = ${client.id} AND m.metric_date > CURRENT_DATE - 33
           GROUP BY a.slug, a.title, a.cluster
           ORDER BY impressoes DESC LIMIT 15`;
        return { janelaDias: 30, ...total, porArtigo };
      }),

      bloco(() => sql`
        SELECT engine, query, product, own_cited, third_party, checked_at
          FROM ai_citations
         WHERE client_id = ${client.id} AND intent = 'compra'
           AND checked_at > NOW() - INTERVAL '14 days'
         ORDER BY checked_at DESC LIMIT 40`),

      bloco(() => sql`
        SELECT DISTINCT ON (stage) stage, status, started_at, items_processed,
               items_succeeded, error_message
          FROM pipeline_runs WHERE client_id = ${client.id}
         ORDER BY stage, started_at DESC`),

      bloco(async () => {
        const [c] = await sql`SELECT spent_usd, monthly_budget_usd FROM v_budget_status
                               WHERE client_id = ${client.id}`;
        return c ? { gastoMes: Number(c.spent_usd), teto: Number(c.monthly_budget_usd) } : null;
      }),
    ]);

    return json(res, 200, {
      ok: true,
      geradoEm: new Date().toISOString(),
      cliente: { nome: client.name, dominio: client.domain, blog },
      pautaExigeAprovacao: pautaExigeAprovacao(),
      clientes,
      produtos: (cfg.products || []).map((p) => ({
        nome: p.name, caminho: p.path, clusters: p.clusters || [],
        temDescricao: String(p.about || '').trim().length >= 20,
      })),
      temasEsperando,
      filaAprovada,
      artigosSegurados: segurados,
      temasPresos,
      publicados30d: publicados,
      desempenho,
      citacoesCompra14d: citacoes,
      ultimasExecucoes: execucoes,
      custo,
    });
  } catch (err) {
    console.error('[agente/estado]', err.stack || err.message);
    return json(res, 500, { ok: false, erro: err.message });
  }
}
