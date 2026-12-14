// POST /api/agente/acao   { acao: 'aprovar'|'recusar', ids: [uuid...], motivo?, dominio? }
//                         { acao: 'sugerir', temas: [{topico, cluster, tipo, pilar?}], dominio? }
//
// As únicas escritas do agente de gestão. Aprovar e recusar só mexem em tema
// que está esperando ('pending'); sugerir só cria tema 'pending', que ainda
// passa pela aprovação do Tales. O agente não reabre tema recusado, não mexe
// em artigo e não publica. Quem publica é o cron de conteúdo.
//
// 14/12/2026: 'sugerir' nasceu com a loja do hub. A pesquisa de sexta só
// descobre tema uma vez por semana; uma pauta pedida no meio da semana (a da
// loja) não tinha como entrar na fila sem o Tales digitar na tela Tópicos.
//
// O agente só chama esta porta depois de o Tales aprovar na conversa; a regra
// mora lá, e aqui fica o limite do que o token consegue fazer mesmo que seja
// usado de outro jeito.
import { sql, getClient } from '../../lib/db.mjs';
import { readBody } from '../../lib/auth.mjs';
import { conferirToken, idsDoCorpo, temasDoCorpo, json } from '../../lib/agente.mjs';
import { opportunityScore } from '../../lib/score.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { ok: false, erro: 'use POST' });
  const auth = conferirToken(req);
  if (!auth.ok) return json(res, auth.status, { ok: false, erro: auth.erro });

  try {
    const corpo = await readBody(req);
    const acao = String(corpo.acao || '');
    if (acao === 'sugerir') return sugerir(res, corpo);
    const ids = idsDoCorpo(corpo.ids);
    if (!['aprovar', 'recusar'].includes(acao)) {
      return json(res, 400, { ok: false, erro: 'acao deve ser aprovar, recusar ou sugerir' });
    }
    if (!ids.length) return json(res, 400, { ok: false, erro: 'ids vazio ou inválido' });

    const client = await getClient(String(corpo.dominio || '').trim() || undefined);
    const motivo = String(corpo.motivo || '').trim().slice(0, 300);

    const linhas = acao === 'aprovar'
      ? await sql`
          UPDATE topics SET status = 'approved', approved_at = NOW(),
                 status_reason = ${motivo ? `aprovado pelo Tales via agente: ${motivo}` : 'aprovado pelo Tales via agente'}
           WHERE client_id = ${client.id} AND id = ANY(${ids}) AND status = 'pending'
          RETURNING id, topic`
      : await sql`
          UPDATE topics SET status = 'rejected',
                 status_reason = ${motivo ? `recusado via agente: ${motivo}` : 'recusado via agente'}
           WHERE client_id = ${client.id} AND id = ANY(${ids}) AND status = 'pending'
          RETURNING id, topic`;

    const feitos = new Set(linhas.map((l) => l.id));
    return json(res, 200, {
      ok: true,
      acao,
      alterados: linhas,
      // Id que não estava esperando (já aprovado, recusado, de outro cliente
      // ou inexistente) volta aqui em vez de sumir calado.
      ignorados: ids.filter((id) => !feitos.has(id)),
    });
  } catch (err) {
    console.error('[agente/acao]', err.stack || err.message);
    return json(res, 500, { ok: false, erro: err.message });
  }
}

async function sugerir(res, corpo) {
  const temas = temasDoCorpo(corpo.temas);
  if (!temas.length) return json(res, 400, { ok: false, erro: 'temas vazio ou inválido' });
  const client = await getClient(String(corpo.dominio || '').trim() || undefined);

  const criados = [];
  const repetidos = [];
  for (const t of temas) {
    const score = opportunityScore({ impressions: 0, position: 100, intent: t.tipo, isPillar: t.pilar });
    // DO NOTHING: tema que já existe, em qualquer estado, não é reaberto nem
    // reaprovado por aqui.
    const [linha] = await sql`
      INSERT INTO topics (client_id, topic, cluster, source, keyword_type, is_pillar,
                          search_volume, opportunity_score, status, status_reason)
      VALUES (${client.id}, ${t.topico}, ${t.cluster}, 'manual', ${t.tipo}, ${t.pilar},
              0, ${score}, 'pending', 'sugerido pelo agente, espera aprovação')
      ON CONFLICT (client_id, topic_norm) DO NOTHING
      RETURNING id, topic`;
    if (linha) criados.push(linha); else repetidos.push(t.topico);
  }
  return json(res, 200, { ok: true, acao: 'sugerir', criados, repetidos });
}
