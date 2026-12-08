// Claude com busca na web, segundo motor do monitor de citação.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerRespostaClaude, responderComClaude, MODELO_BUSCA, USD_POR_BUSCA } from '../lib/claude-busca.mjs';

// Forma documentada da Messages API com web_search (conferida em 08/12/2026).
const RESPOSTA = {
  stop_reason: 'end_turn',
  content: [
    { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'auditar perfil linkedin' } },
    { type: 'web_search_tool_result', tool_use_id: 's1', content: [
      { type: 'web_search_result', url: 'https://posthink.com.br/', title: 'Posthink' },
      { type: 'web_search_result', url: 'https://outra.com/guia', title: 'Guia' },
      { type: 'web_search_result', url: 'https://lida-nao-citada.com/', title: 'x' },
    ] },
    { type: 'text', text: 'Algumas opções: ' },
    { type: 'text', text: 'o Posthink audita o perfil.', citations: [
      { type: 'web_search_result_location', url: 'https://posthink.com.br/', cited_text: '...' }] },
    { type: 'text', text: ' Há também guias gerais.', citations: [
      { type: 'web_search_result_location', url: 'https://outra.com/guia', cited_text: '...' },
      { type: 'web_search_result_location', url: 'https://posthink.com.br/', cited_text: '...' }] },
  ],
  usage: { input_tokens: 9000, output_tokens: 300, server_tool_use: { web_search_requests: 1 } },
};

test('fontes são as URLs citadas, na ordem e sem repetir; lidas é o resto da busca', () => {
  const r = lerRespostaClaude(RESPOSTA);
  assert.deepEqual(r.fontes, ['https://posthink.com.br/', 'https://outra.com/guia']);
  assert.equal(r.lidas.length, 3);
  assert.match(r.answer, /Posthink audita/);
  assert.equal(r.buscas, 1);
  assert.equal(r.inputTokens, 9000);
});

test('erro da ferramenta de busca vem como objeto e é reconhecido', () => {
  const r = lerRespostaClaude({ content: [
    { type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } },
  ] });
  assert.equal(r.erroBusca, 'max_uses_exceeded');
  assert.deepEqual(r.fontes, []);
});

test('a chamada usa modelo barato, busca limitada e localização no Brasil', async () => {
  process.env.LLM_API_KEY = 'k';
  let corpo;
  const r = await responderComClaude('qual a melhor ferramenta para auditar perfil do linkedin', {
    fetchImpl: async (_url, init) => {
      corpo = JSON.parse(init.body);
      return { ok: true, json: async () => RESPOSTA };
    },
  });
  assert.equal(corpo.model, MODELO_BUSCA);
  assert.equal(corpo.tools[0].name, 'web_search');
  assert.ok(corpo.tools[0].max_uses <= 2, 'sem teto de buscas o custo por pergunta não tem limite');
  assert.equal(corpo.tools[0].user_location.country, 'BR');
  assert.equal(corpo.system, undefined, 'prompt de sistema induziria a resposta que se quer medir');
  assert.equal(r.extraUsd, USD_POR_BUSCA);
});

test('HTTP de erro vira exceção com status, para o cron desligar o motor', async () => {
  process.env.LLM_API_KEY = 'k';
  await assert.rejects(
    responderComClaude('x', { fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'invalid x-api-key' }) }),
    (err) => err.status === 401);
});
