// CITATION ENGINE (GEO)
//
// Corrige o item C7 da auditoria. O PRD §30 especificava "proxies rotativos e
// cabeçalhos de agente de usuário variados para simular consultas orgânicas" em
// ChatGPT e Perplexity. Isso é evasão deliberada de detecção de bot e viola os
// Termos de Uso dos três serviços — o custo (ban da conta, exposição jurídica)
// não compensa o dado.
//
// Aqui: APIs oficiais que devolvem as fontes citadas de forma estruturada — a
// Agent API da Perplexity e a busca na web do Claude. O campo `method` separa o
// que veio de API do que foi verificado à mão, para as duas séries não se
// misturarem no dashboard.
//
// 20/10/2026 — as dez medições falharam em bloco com 403 (a Sonar Chat
// Completions foi desligada em 27/09). O `catch` daqui registrava a falha no
// console e seguia em frente, então o lote terminou com "0 citações" e o painel
// mostrou zero — indistinguível de uma medição legítima que não achou nada. Só
// o log da Vercel contava a verdade. Duas correções:
//
//   1. A falha sobe no resultado do estágio, e portanto em pipeline_runs.
//      `succeeded: 0` com `processed: 10` passa a significar o que significa.
//   2. Erro de migração interrompe o lote. Se o endpoint mudou de lugar, as
//      outras nove vão falhar igual — insistir só gasta tempo de função.
//
// 08/12/2026 — perguntas de compra primeiro. Perguntar só o tópico de cada
// artigo media se o blog é fonte de uma resposta informativa; não dizia se a
// IA cita algum produto da casa quando alguém está escolhendo uma ferramenta.
// Agora cada lote começa pelas perguntas de compra de cada produto
// (lib/monitor-ia.mjs), registra se QUALQUER domínio da casa apareceu e quem
// apareceu no lugar. O que sobra do teto vai para os artigos, como antes.
import { cronHandler } from '../../lib/cron-auth.mjs';
import { sql, getClient } from '../../lib/db.mjs';
import { runStage } from '../../lib/pipeline.mjs';
import { responder, posicaoDoDominio, temChave } from '../../lib/perplexity.mjs';
import { responderComClaude, temClaude } from '../../lib/claude-busca.mjs';
import { assertBudget, recordUsage } from '../../lib/budget.mjs';
import {
  monitorDoArquivo, mapaDeMarca, perguntasDeCompra, classificarFontes, mencoes, semanaAtual,
} from '../../lib/monitor-ia.mjs';

// Chamadas à Perplexity por semana, somando compra e artigos.
const MAX_QUERIES = 10;

const pausa = () => new Promise((r) => setTimeout(r, 1500)); // educado com as APIs

/** Uma linha de ai_citations para pergunta de compra. */
async function gravarCompra(client, { engine, pergunta, produto, answer, fontes, bruto }, marca) {
  const { proprias, terceiros } = classificarFontes(fontes, marca.dominios);
  const citada = proprias.length > 0;
  await sql`
    INSERT INTO ai_citations (client_id, article_id, engine, method, query,
                              cited, source_rank, citation_snippet, raw_sources,
                              intent, product, own_cited, own_hosts, mentioned, third_party)
    VALUES (${client.id}, ${null}, ${engine}, 'api', ${pergunta},
            ${citada}, ${citada ? proprias[0].rank : null},
            ${String(answer || '').slice(0, 600) || null},
            ${JSON.stringify(bruto)},
            'compra', ${produto}, ${citada},
            ${JSON.stringify([...new Set(proprias.map((p) => p.host))])},
            ${JSON.stringify(mencoes(answer, marca.nomes))},
            ${JSON.stringify(terceiros.slice(0, 10))})`;
  return citada;
}

export default cronHandler(async () => {
  const client = await getClient();
  if (!temChave() && !temClaude()) {
    return { skipped: true, reason: 'PERPLEXITY_API_KEY e LLM_API_KEY ausentes' };
  }

  return runStage(client.id, 'citation', async () => {
    const monitor = client.adapter_config?.monitor || monitorDoArquivo(client.domain);
    const marca = mapaDeMarca(client, monitor);
    const compra = perguntasDeCompra(client, monitor, { semana: semanaAtual() });

    let perplexity = temChave();
    let claude = temClaude();
    const notas = [];
    if (claude) {
      // O Claude sai do mesmo orçamento mensal do LLM. Sem saldo, mede só com
      // a Perplexity — a medição não pode furar o teto que trava a escrita.
      try { await assertBudget(client.id); } catch (err) {
        claude = false;
        notas.push(`Claude fora deste lote: ${err.message}`);
      }
    }

    let checked = 0;
    let cited = 0;
    let usadasPerplexity = 0;
    const falhas = [];
    let interrompido = null;

    // 1. Perguntas de compra — Perplexity e Claude em paralelo por pergunta.
    for (const { produto, pergunta } of compra) {
      const motores = [];
      if (perplexity) {
        usadasPerplexity++;
        motores.push(responder(pergunta).then((r) => ({
          engine: 'perplexity', answer: r.answer, fontes: r.fontes, bruto: r.fontes })));
      }
      if (claude) {
        motores.push(responderComClaude(pergunta).then(async (r) => {
          await recordUsage(client.id, { stage: 'citation_check', provider: 'anthropic',
            model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens,
            extraUsd: r.extraUsd });
          return { engine: 'claude', answer: r.answer, fontes: r.fontes,
                   bruto: { citadas: r.fontes, lidas: r.lidas } };
        })
          .catch((err) => { err.motor = 'claude'; throw err; }));
      }

      for (const r of await Promise.allSettled(motores)) {
        if (r.status === 'fulfilled') {
          checked++;
          if (await gravarCompra(client, { ...r.value, pergunta, produto }, marca)) cited++;
          continue;
        }
        const err = r.reason;
        console.error(`[citation] ${err.motor || 'perplexity'} "${pergunta}": ${err.message}`);
        falhas.push(err.message);
        if (err.migracao) {
          perplexity = false;
          interrompido = 'a API da Perplexity mudou de endereço — o cliente precisa ser '
            + `atualizado antes de medir de novo (${err.message.slice(0, 160)})`;
        }
        if (err.motor === 'claude' && (err.status === 401 || err.status === 400)) claude = false;
      }
      if (!perplexity && !claude) break;
      await pausa();
    }

    // 2. Artigos — só Perplexity, com o que sobrou do teto.
    const sobra = perplexity ? Math.max(0, MAX_QUERIES - usadasPerplexity) : 0;
    const targets = sobra ? await sql`
      SELECT a.id, a.slug, a.title, t.topic
        FROM articles a
        LEFT JOIN topics t ON t.id = a.topic_id
       WHERE a.client_id = ${client.id} AND a.status = 'published'
       ORDER BY a.first_published_at DESC
       LIMIT ${sobra}` : [];

    for (const t of targets) {
      // Consulta o tópico do artigo como um usuário real perguntaria.
      const question = t.topic || t.title;
      try {
        const { answer, fontes } = await responder(question);
        // Comparação por host, não por substring: `includes(domain)` dava
        // positivo para "naoposthink.com.br" e para qualquer URL que tivesse o
        // domínio no caminho ou na query — inflando a única métrica de GEO.
        const rank = posicaoDoDominio(fontes, client.domain);
        const wasCited = rank > 0;
        const { proprias, terceiros } = classificarFontes(fontes, marca.dominios);

        await sql`
          INSERT INTO ai_citations (client_id, article_id, engine, method, query,
                                    cited, source_rank, citation_snippet, raw_sources,
                                    intent, own_cited, own_hosts, third_party)
          VALUES (${client.id}, ${t.id}, 'perplexity', 'api', ${question},
                  ${wasCited}, ${wasCited ? rank : null},
                  ${wasCited ? answer.slice(0, 500) : null},
                  ${JSON.stringify(fontes)},
                  'artigo', ${proprias.length > 0},
                  ${JSON.stringify([...new Set(proprias.map((p) => p.host))])},
                  ${JSON.stringify(terceiros.slice(0, 10))})`;

        checked++;
        if (wasCited) cited++;
      } catch (err) {
        console.error(`[citation] "${question}": ${err.message}`);
        falhas.push(err.message);

        if (err.migracao) {
          interrompido = 'a API da Perplexity mudou de endereço — o cliente precisa ser '
            + `atualizado antes de medir de novo (${err.message.slice(0, 160)})`;
          break;
        }
      }
      await pausa();
    }

    // O estágio só é "sem erro" quando todas as perguntas foram medidas. Zero
    // citações em dez medições é resultado; zero medições em dez tentativas é
    // defeito, e os dois não podem chegar à tela do mesmo jeito.
    const tentadas = checked + falhas.length;
    const error = interrompido
      || (falhas.length
        ? `${falhas.length} de ${tentadas} falharam: ${falhas[0].slice(0, 180)}`
        : null);

    return {
      processed: tentadas, succeeded: checked, cited,
      compra: compra.length,
      ...(notas.length ? { note: notas.join(' · ') } : {}),
      ...(error ? { error } : {}),
    };
  });
});
