// Token Budgeting (PRD §38). O v4 exigia "orçamento mensal definido no Neon"
// mas não havia tabela onde guardar orçamento nem consumo (defeito D9).
import { sql } from './db.mjs';

// USD por 1M de tokens. Ajustar quando trocar de modelo — é a única coisa aqui
// que envelhece. Se o modelo não estiver na tabela, o custo é registrado como 0
// e um aviso vai para o log: melhor subestimar visivelmente do que travar o
// pipeline por falta de uma linha de preço.
// Conferidos no console da Anthropic em 20/08/2026. A versão anterior destes
// números era chute e superestimava o Sonnet 5 em 50%.
const PRICES = {
  'claude-sonnet-5':  { in: 2.00, out: 10.00 },
  'claude-haiku-4-5': { in: 1.00, out: 5.00 },
  // Monitor de citação (lib/claude-busca.mjs). Tabela de preços da Anthropic
  // conferida em 08/12/2026, faixa até 100 mil tokens de entrada.
  'claude-haiku-5-5': { in: 0.10, out: 0.50 },
  'gpt-5':            { in: 1.25, out: 10.00 },
  'gpt-5-mini':       { in: 0.25, out: 2.00 },
};

export function estimateCost(model, inputTokens, outputTokens) {
  const p = PRICES[model];
  if (!p) {
    console.warn(`[budget] preço desconhecido para "${model}" — registrando 0`);
    return 0;
  }
  return (inputTokens / 1e6) * p.in + (outputTokens / 1e6) * p.out;
}

/** Lança se o orçamento do mês corrente já estourou. Chamar ANTES de gerar. */
export async function assertBudget(clientId) {
  const [b] = await sql`SELECT * FROM v_budget_status WHERE client_id = ${clientId}`;
  if (!b) throw new Error('Orçamento não encontrado para o cliente');
  if (Number(b.remaining_usd) <= 0) {
    const e = new Error(
      `Orçamento mensal esgotado: US$ ${b.spent_usd} de ${b.monthly_budget_usd}`);
    e.statusCode = 402;
    throw e;
  }
  return b;
}

/**
 * @returns {Promise<{id:number, cost:number}>}
 *
 * Devolve o id porque a chamada acontece ANTES de o artigo existir no banco —
 * o esboço e o rascunho são gerados para depois virar linha em `articles`. Sem
 * o id para amarrar depois, `article_id` ficava nulo para sempre e o custo por
 * artigo aparecia como US$ 0,00 no painel enquanto o total subia.
 */
export async function recordUsage(clientId, {
  articleId = null, stage, provider, model, inputTokens, outputTokens, extraUsd = 0,
}) {
  // extraUsd: o que não é token — a busca na web do Claude cobra por busca.
  const cost = estimateCost(model, inputTokens, outputTokens) + (Number(extraUsd) || 0);
  const [row] = await sql`
    INSERT INTO llm_usage (client_id, article_id, stage, provider, model,
                           input_tokens, output_tokens, cost_usd)
    VALUES (${clientId}, ${articleId}, ${stage}, ${provider}, ${model},
            ${inputTokens}, ${outputTokens}, ${cost})
    RETURNING id`;
  return { id: row.id, cost };
}

/** Amarra chamadas já registradas ao artigo que elas produziram. */
export async function linkUsage(clientId, articleId, ids) {
  if (!ids?.length) return 0;
  const r = await sql`
    UPDATE llm_usage SET article_id = ${articleId}
     WHERE client_id = ${clientId} AND id = ANY(${ids}) AND article_id IS NULL
    RETURNING id`;
  return r.length;
}
