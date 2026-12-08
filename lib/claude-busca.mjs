// Claude com busca na web — o segundo motor do monitor de citação.
//
// A Perplexity mede uma IA. Quem compra software no Brasil pergunta também ao
// Claude e ao ChatGPT, e cada um escolhe fontes diferentes. O ChatGPT não tem
// API oficial que devolva as fontes da resposta do produto, e simular o site
// violaria os termos (ver api/cron/citation.mjs). O Claude tem: a ferramenta
// de busca do servidor devolve os resultados lidos e, no texto, as citações
// com URL. É dado estruturado, pela API oficial, como a Perplexity.
//
// Custo, conferido em 08/12/2026 na documentação da Anthropic: US$ 10 por mil
// buscas, mais os tokens. Com o Haiku 5.5 (US$ 0,10 / 0,50 por milhão) e no
// máximo duas buscas por pergunta, cada medição sai por volta de US$ 0,02.
//
// `fetch` nativo, como lib/llm.mjs: o projeto não carrega SDK de provedor.
const URL_API = 'https://api.anthropic.com/v1/messages';

export const MODELO_BUSCA = 'claude-haiku-5-5';
export const USD_POR_BUSCA = 0.01;
const MAX_BUSCAS = 2;

/** Ligado só com provedor Anthropic e chave presente. Nunca expõe o valor. */
export const temClaude = () =>
  (process.env.LLM_PROVIDER || 'anthropic') === 'anthropic' && Boolean(process.env.LLM_API_KEY);

/**
 * Lê a resposta da Messages API com a ferramenta web_search.
 *
 * `fontes` = URLs citadas no texto, na ordem em que aparecem (é o que o
 * usuário vê como fonte). `lidas` = tudo o que a busca trouxe, citado ou não.
 * Erro da ferramenta vem com HTTP 200 e `content` objeto em vez de lista.
 */
export function lerRespostaClaude(dados = {}) {
  const blocos = Array.isArray(dados.content) ? dados.content : [];
  const texto = [];
  const fontes = [];
  const lidas = [];
  let erroBusca = null;

  for (const b of blocos) {
    if (b?.type === 'text') {
      texto.push(b.text || '');
      for (const c of Array.isArray(b.citations) ? b.citations : []) {
        if (c?.url && !fontes.includes(c.url)) fontes.push(c.url);
      }
    } else if (b?.type === 'web_search_tool_result') {
      if (Array.isArray(b.content)) {
        for (const r of b.content) if (r?.url && !lidas.includes(r.url)) lidas.push(r.url);
      } else if (b.content?.error_code) {
        erroBusca = b.content.error_code;
      }
    }
  }

  const uso = dados.usage || {};
  return {
    answer: texto.join('').trim(),
    fontes,
    lidas,
    erroBusca,
    stopReason: dados.stop_reason || null,
    inputTokens: Number(uso.input_tokens) || 0,
    outputTokens: Number(uso.output_tokens) || 0,
    buscas: Number(uso.server_tool_use?.web_search_requests) || 0,
  };
}

/**
 * Pergunta ao Claude como um usuário no Brasil perguntaria.
 * Sem prompt de sistema: o que se mede é a resposta padrão, não uma induzida.
 */
export async function responderComClaude(pergunta, { fetchImpl = fetch, limiteMs = 60000 } = {}) {
  const key = process.env.LLM_API_KEY;
  if (!key) throw new Error('LLM_API_KEY ausente');

  const res = await fetchImpl(URL_API, {
    method: 'POST',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: MODELO_BUSCA,
      max_tokens: 2000,
      output_config: { effort: 'low' },
      tools: [{
        type: 'web_search_20250305',
        name: 'web_search',
        max_uses: MAX_BUSCAS,
        user_location: { type: 'approximate', country: 'BR', timezone: 'America/Sao_Paulo' },
      }],
      messages: [{ role: 'user', content: String(pergunta) }],
    }),
    ...(AbortSignal.timeout ? { signal: AbortSignal.timeout(limiteMs) } : {}),
  });

  if (!res.ok) {
    const detalhe = await res.text().catch(() => '');
    const err = new Error(`Claude ${res.status}: ${detalhe.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }

  const r = lerRespostaClaude(await res.json());
  if (r.stopReason === 'refusal') throw new Error('Claude recusou a pergunta');
  if (r.erroBusca && !r.fontes.length) throw new Error(`busca do Claude falhou: ${r.erroBusca}`);
  return { ...r, model: MODELO_BUSCA, extraUsd: r.buscas * USD_POR_BUSCA };
}
