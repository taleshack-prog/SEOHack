// POST /api/agente/acao   { acao: 'aprovar'|'recusar', ids: [uuid...], motivo?, dominio? }
//
// As únicas escritas do agente de gestão. Só mexem em tema que está esperando
// ('pending'): o agente não reabre tema recusado, não mexe em artigo e não
// publica. Quem publica é o cron de conteúdo, com os temas que o Tales aprovou.
//
// O agente só chama esta porta depois de o Tales aprovar na conversa; a regra
// mora lá, e aqui fica o limite do que o token consegue fazer mesmo que seja
// usado de outro jeito.
import { sql, getClient } from '../../lib/db.mjs';
import { readBody } from '../../lib/auth.mjs';
import { conferirToken, idsDoCorpo, json } from '../../lib/agente.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { ok: false, erro: 'use POST' });
  const auth = conferirToken(req);
  if (!auth.ok) return json(res, auth.status, { ok: false, erro: auth.erro });

  try {
    const corpo = await readBody(req);
    const acao = String(corpo.acao || '');
    const ids = idsDoCorpo(corpo.ids);
    if (!['aprovar', 'recusar'].includes(acao)) {
      return json(res, 400, { ok: false, erro: 'acao deve ser aprovar ou recusar' });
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
