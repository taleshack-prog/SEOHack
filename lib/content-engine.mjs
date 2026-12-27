// CONTENT ENGINE — lógica de geração
//
// Extraído de api/cron/content.mjs para que o cron e o painel disparem o MESMO
// código. Antes só existia como handler de cron; gerar artigo pelo painel
// exigiria duplicar a lógica, e duas cópias divergem.
//
// Fluxo: orçamento -> outline -> validação do outline -> artigo -> validação
// completa -> F8. Chain-of-thought preservado do PRD §38: validar o esboço
// antes de gastar tokens no texto inteiro corta a maior parte do retrabalho.
//
// Corrige o bloqueador A2. No v4 a IA era instruída a inserir
// [NOTA PARA O OPERADOR] (PRD §8.2) e o build abortava com exit 1 ao encontrá-lo
// (PRD §6.1) — o caminho feliz derrubava o pipeline. Agora o artigo com marcador
// entra no Git como draft:true, o build ignora, e o operador destrava no
// dashboard. "Intervenção humana zero" era falso; o número honesto é ~85%.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { sql } from './db.mjs';
import { complete, parseJson } from './llm.mjs';
import { assertBudget, recordUsage, linkUsage } from './budget.mjs';
import { validateArticle, productForCluster } from './validate.mjs';
import { garantirLinks } from './cluster-links.mjs';
import { corrigirMarcas, resumoDasTrocas } from './marca.mjs';
import { faltaMaterial } from './produto-tema.mjs';
import { parseNotes } from './notes.mjs';
import { pillarsToRefresh } from './cluster-links.mjs';
import { publish as publishViaAdapter } from './adapters/index.mjs';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const MAX_PER_RUN = Number(process.env.MAX_ARTICLES_PER_RUN || 2);

// C4: o v4 gerava 5 por dia mirando 60 artigos em 90 dias. Esse é exatamente o
// padrão que o core update de março de 2026 nomeou como scaled content abuse.
// 2 por execução, 3x por semana, todos com gate humano.

const slugify = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

async function loadPrompt(name) {
  try {
    return await readFile(root(`prompts/${name}`), 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    // Falha de empacotamento, não de código: o arquivo existe no repositório
    // mas não foi para dentro da função. Dizer isso explicitamente evita
    // procurar bug onde não tem.
    throw new Error(
      `O prompt "${name}" não está no pacote da função. ` +
      'Confira "includeFiles": "prompts/**" no vercel.json e refaça o deploy.');
  }
}

async function generateOutline(topic, system, clientId) {
  const r = await complete({
    system,
    prompt: `Tópico: "${topic.topic}"
Cluster: ${topic.cluster || 'não definido'}
Tipo: ${topic.is_pillar ? 'PILLAR PAGE (abrangente)' : 'artigo satélite'}

Gere APENAS um objeto JSON, sem cercas de markdown e sem preâmbulo:
{
  "title": "título com no máximo 60 caracteres",
  "description": "meta description de 140 a 158 caracteres",
  "summary": "resumo de uma frase para card e Open Graph",
  "entities": ["entidade 1", "entidade 2", "entidade 3"],
  "sections": [{"h2": "...", "points": ["..."]}],
  "faq": ["pergunta 1", "pergunta 2", "pergunta 3"],
  "needsHumanExperience": true,
  "humanExperienceReason": "por que este tópico exige relato real"
}`,
    // 2000 era pouco: o esboço de uma pillar page batia exatamente no teto e o
    // JSON vinha truncado, quebrando o parser com erro que não dizia a causa.
    maxTokens: 6000,
  });
  const uso = await recordUsage(clientId, { stage: 'outline', provider: r.provider, model: r.model,
    inputTokens: r.inputTokens, outputTokens: r.outputTokens });
  const outline = parseJson(r.text, r.stopReason);
  outline._usageId = uso.id;
  return outline;
}

/** Corta no limite de caracteres sem partir palavra ao meio. */
function trim(texto, max) {
  const t = String(texto).trim().replace(/\s+/g, ' ');
  if (t.length <= max) return t;
  const corte = t.slice(0, max);
  const espaco = corte.lastIndexOf(' ');
  return (espaco > max * 0.6 ? corte.slice(0, espaco) : corte).replace(/[,;:\s]+$/, '');
}

/**
 * Ajusta o que dá para ajustar antes de reprovar.
 *
 * A versão anterior descartava o esboço inteiro se a descrição saísse fora da
 * faixa 140-158 — jogando fora uma geração já paga por causa de dois
 * caracteres. Pior, a regra estava errada: descrição curta não prejudica nada,
 * o Google só trunca acima de ~160. Agora o que é cosmético é corrigido, e só
 * o que é estrutural reprova.
 */
function normalizeOutline(o) {
  const avisos = [];
  if (o.title && o.title.length > 60) {
    avisos.push(`título tinha ${o.title.length} chars, cortado para 60`);
    o.title = trim(o.title, 60);
  }
  if (o.description && o.description.length > 158) {
    avisos.push(`descrição tinha ${o.description.length} chars, cortada para 158`);
    o.description = trim(o.description, 158);
  }
  if (o.description && o.description.length < 100) {
    avisos.push(`descrição curta (${o.description.length} chars) — perde espaço na SERP`);
  }
  return avisos;
}

/** Só reprova o que não dá para consertar sem reescrever o texto. */
function validateOutline(o) {
  const errs = [];
  if (!o.title?.trim()) errs.push('sem título');
  if (!o.description?.trim()) errs.push('sem description');
  // Acima disso não é "um pouco longo", é o modelo tendo devolvido outra coisa.
  if (o.title && o.title.length > 120) errs.push(`título absurdamente longo (${o.title.length})`);
  if (o.description && o.description.length > 400) errs.push(`description longa demais (${o.description.length})`);
  // PRD §25: pelo menos três entidades técnicas centrais.
  if (!Array.isArray(o.entities) || o.entities.length < 3) errs.push('menos de 3 entidades');
  if (!Array.isArray(o.sections) || o.sections.length < 3) errs.push('menos de 3 seções');
  return errs;
}

async function generateArticle(topic, outline, system, clientId) {
  const isPillar = topic.is_pillar;
  const r = await complete({
    system,
    model: isPillar ? (process.env.LLM_MODEL_PILLAR || process.env.LLM_MODEL) : process.env.LLM_MODEL,
    prompt: `Escreva o artigo completo em português do Brasil seguindo este esboço aprovado:

${JSON.stringify(outline, null, 2)}

Devolva APENAS o corpo em Markdown, começando no primeiro "## ". Não inclua
frontmatter, não inclua o H1 (o título vem do frontmatter), não use HTML bruto.`,
    maxTokens: isPillar ? 16000 : 8000,
  });
  const uso = await recordUsage(clientId, { stage: 'draft', provider: r.provider, model: r.model,
    inputTokens: r.inputTokens, outputTokens: r.outputTokens });
  return { markdown: r.text.trim(), model: r.model, provider: r.provider, usageId: uso.id };
}

/**
 * Gera artigos e publica (ou segura para revisão humana).
 *
 * @param {object}   client    linha de clients
 * @param {string[]} topicIds  tópicos específicos; vazio = pega da fila por score
 * @param {number}   limite    máximo por execução
 */
/**
 * Monta o bloco de contexto que vai junto do system prompt.
 *
 * Sem isto, o prompt trazia caminhos que eu inventei — inclusive "/servicos",
 * que não existe no site — enquanto o validador cobrava os caminhos reais do
 * adapter_config. Duas fontes de verdade que já divergiram e reprovaram um
 * artigo inteiro depois de escrito.
 *
 * O mesmo vale para links internos: exigir 2 links para outros artigos num blog
 * vazio faz o modelo inventar URLs que dão 404.
 */
function buildContext(cfg, publicados, clusterAtual = null) {
  // Caminho sem descrição não diz ao modelo QUANDO linkar. Com "/genbreed"
  // numa lista de caminhos, um artigo de genética não teria como saber que ali
  // está o simulador. Produtos cadastrados vêm com nome, descrição e cluster.
  const cadastrados = cfg.products || [];
  const doClusterProd = productForCluster(cadastrados, clusterAtual);
  const soCaminhos = (cfg.productPaths || [])
    .filter((c) => !cadastrados.some((p) => p.path === c));
  const produtos = [
    ...cadastrados.map((p) => `- ${p.path} — ${p.name}: ${p.about}`
      + (p === doClusterProd ? '  ← PRODUTO DESTE CLUSTER' : '')),
    ...soCaminhos.map((c) => `- ${c}`),
  ].join('\n');
  // O que o modelo sabe sobre produto da casa é a linha acima, e só.
  //
  // 04/11/2026: sem esta regra, o guia do Posthink saiu com papéis de usuário,
  // planos, histórico de versões e integração via API — tudo plausível, nada
  // real. E o modelo fez pior do que inventar: abriu marcador pedindo a lista
  // real de recursos e, no parágrafo acima, descreveu recursos genéricos. Quem
  // lê vê texto pronto e a pergunta se perde.
  const regraFatos = cadastrados.length
    ? '\n## Fatos sobre os produtos da casa\n'
      + 'A descrição de cada produto acima é TUDO o que você sabe sobre ele. Está proibido '
      + 'afirmar recurso, tela, botão, papel de usuário, limite, plano, preço, integração ou '
      + 'passo de cadastro que não esteja escrito ali — mesmo que qualquer produto parecido '
      + 'tenha. Você não usou o produto e não viu a interface.\n'
      + 'Quando a seção precisar de um desses fatos, escreva SOMENTE o marcador '
      + '`[NOTA PARA O OPERADOR]: <o que falta>` e mais nada sobre o assunto. Não escreva um '
      + 'parágrafo genérico antes nem depois dele: descrição plausível ao lado de uma pergunta '
      + 'faz o operador achar que o texto está pronto, e o texto errado vai ao ar.\n'
      + 'Se o artigo inteiro depender desses fatos, diga isso num único marcador no topo em '
      + 'vez de escrever o artigo.\n'
    : '';

  const regraProduto = doClusterProd
    ? `\nEste artigo é do cluster "${clusterAtual}", criado para levar leitores a `
      + `${doClusterProd.name}. Linke para ${doClusterProd.path} pelo menos uma vez, `
      + 'no ponto em que o leitor ganharia algo experimentando o produto — por exemplo, '
      + 'depois de explicar um conceito que ele permite praticar. Uma menção natural; '
      + 'não transforme o artigo em anúncio. O artigo precisa ser útil para quem nunca '
      + 'vai clicar no link.\n'
    : '';
  // A persona do prompt é "engenheiro de software escrevendo para devs". Para
  // um cluster de genética isso sairia errado no tom e nas fontes. O produto
  // pode trazer a própria voz, que vale só para os clusters dele.
  const voz = doClusterProd?.voice
    ? `\n## Voz e público deste artigo (substitui a persona do início do prompt)\n${doClusterProd.voice}\n`
      + 'As proibições absolutas e a estrutura obrigatória continuam valendo. Na regra de '
      + 'entidades, use as entidades do tema deste artigo, não as de SaaS ou Web3.\n'
    : '';
  const blog = cfg.blogBasePath || '/blog';

  // Agrupado por cluster, e o cluster do artigo em produção vem primeiro.
  //
  // A versão anterior entregava uma lista plana. O modelo então linkava para
  // qualquer artigo publicado, e o resultado no blog real foi o pilar de web3 e
  // um artigo de automação apontando para o pilar de saas. Com cinco artigos é
  // ruído; com trinta, dilui exatamente o sinal que a estratégia de clusters
  // do PRD §34 depende — profundidade concentrada num tema.
  const porCluster = new Map();
  for (const a of publicados) {
    const c = a.cluster || 'sem cluster';
    if (!porCluster.has(c)) porCluster.set(c, []);
    porCluster.get(c).push(a);
  }

  const ordem = [...porCluster.keys()].sort((x, y) =>
    (x === clusterAtual ? -1 : 0) - (y === clusterAtual ? -1 : 0));

  const listaArtigos = ordem.length
    ? ordem.map((c) => {
        const marca = c === clusterAtual ? ' ← ESTE É O CLUSTER DO SEU ARTIGO' : '';
        const itens = porCluster.get(c)
          .map((a) => `  - ${blog}/${a.slug} — "${a.title}"${a.is_pillar ? ' (PÁGINA PILAR)' : ''}`)
          .join('\n');
        return `Cluster "${c}"${marca}\n${itens}`;
      }).join('\n\n')
    : '(nenhum artigo publicado ainda)';

  const doCluster = publicados.filter((a) => a.cluster === clusterAtual);

  const regraInterna = publicados.length === 0
    ? 'Este é um dos primeiros artigos do blog. NÃO invente links para outros ' +
      'artigos — eles não existem e dariam 404. Use apenas links de produto e fontes externas.'
    : doCluster.length >= 2
      ? `Linke para pelo menos 2 artigos do SEU cluster ("${clusterAtual}"), incluindo a página pilar. ` +
        'Só linke para artigo de outro cluster se a conexão for realmente forte — ' +
        'link cruzando cluster dilui a autoridade temática.'
      : doCluster.length === 1
        ? `Há um artigo publicado no seu cluster ("${clusterAtual}"). Linke para ele. ` +
          'Se precisar de um segundo link, escolha o mais próximo tematicamente.'
        : 'Ainda não há artigos publicados no seu cluster. Use no máximo um link ' +
          'para outro cluster, e só se a conexão for direta.';

  return `

---
# CONTEXTO DESTE SITE

## Páginas de produto e serviço (use os caminhos exatamente assim)
${produtos}

Todo artigo precisa de pelo menos um link para uma destas páginas, com âncora
descritiva. Não invente outros caminhos: qualquer coisa fora desta lista é
link quebrado.
${regraFatos}${regraProduto}${voz}
## Artigos já publicados, por cluster
${listaArtigos}

${regraInterna}
---`;
}

export async function generateBatch(client, { topicIds = [], limite = MAX_PER_RUN } = {}) {

    await assertBudget(client.id);

    // topicIds preenchido = o operador escolheu no painel. Vazio = ordem da fila.
    const topics = topicIds.length
      ? await sql`
          SELECT * FROM topics
           WHERE client_id = ${client.id} AND id = ANY(${topicIds})
             AND status IN ('approved','pending')`
      : await sql`
      SELECT * FROM topics
       WHERE client_id = ${client.id} AND status = 'approved'
       -- is_pillar primeiro: a âncora do cluster tem que existir antes dos
       -- satélites que linkam para ela (PRD §34).
       ORDER BY is_pillar DESC, opportunity_score DESC NULLS LAST, discovered_at ASC
       LIMIT ${limite}`;

    if (topics.length === 0) {
      return { processed: 0, succeeded: 0, note: 'nenhum tópico aprovado na fila' };
    }

    const publicados = await sql`
      SELECT id, slug, title, description, cluster, is_pillar, markdown,
             first_published_at, frontmatter
        FROM articles
       WHERE client_id = ${client.id} AND status = 'published'
       ORDER BY first_published_at ASC`;

    const promptBase = await loadPrompt('system-prompt-v5.md');
    const batch = [];
    const outcomes = [];

    for (const topic of topics) {
      try {
        // Antes de gastar: tópico sobre um produto da casa só pode ser escrito
        // se o cadastro desse produto disser algo. Com uma linha de descrição o
        // modelo completa o guia inventando recursos e planos.
        const falta = faltaMaterial(topic.topic, (client.adapter_config || {}).products);
        if (falta) {
          await sql`UPDATE topics SET status='needs_human', status_reason=${falta.motivo},
                                      assigned_at=NOW()
                     WHERE id=${topic.id}`;
          outcomes.push({ topic: topic.topic, skipped: true, reason: falta.motivo });
          console.warn(`[content] ${topic.topic}: ${falta.motivo}`);
          continue;
        }

        await sql`UPDATE topics SET status='writing', assigned_at=NOW() WHERE id=${topic.id}`;

        // Contexto montado por tópico: o cluster do artigo muda a orientação
        // de links internos.
        const system = promptBase
          + buildContext(client.adapter_config || {}, publicados, topic.cluster);

        const outline = await generateOutline(topic, system, client.id);
        const outlineErrs = validateOutline(outline);
        if (outlineErrs.length) throw new Error(`outline reprovado: ${outlineErrs.join('; ')}`);
        for (const aviso of normalizeOutline(outline)) {
          console.warn(`[content] ${topic.topic}: ${aviso}`);
        }

        const bruto = await generateArticle(topic, outline, system, client.id);
        const { model, provider, usageId } = bruto;

        // O nome do produto é do dono, não do modelo. O artigo do Posthink saiu
        // com "PostHink" em todo o texto — correto por toda regra de validação
        // e errado na única coisa que o cliente lê primeiro.
        const marca = corrigirMarcas(bruto.markdown, (client.adapter_config || {}).products);
        let markdown = marca.markdown;
        if (marca.trocas.length) {
          console.warn(`[content] ${topic.topic}: grafia da marca corrigida — ${resumoDasTrocas(marca.trocas)}`);
        }

        const slug = slugify(outline.title);
        const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

        // O gate: se o artigo tem marcador de nota, entra como draft.
        //
        // Usa parseNotes, o MESMO parser que a tela de revisão usa para abrir as
        // lacunas. Com `includes()` as duas podiam discordar — e discordaram: um
        // artigo entrou na fila de revisão anunciando "0 trechos a escrever".
        const needsHuman = parseNotes(markdown).length > 0;

        const frontmatter = {
          title: outline.title,
          description: outline.description,
          summary: outline.summary,
          author: 'Tales Hack',
          publishedAt: now,
          updatedAt: now,
          tags: (topic.cluster ? [topic.cluster] : []).concat(outline.entities.slice(0, 3).map(slugify)),
          draft: needsHuman,
        };

        // O motor completa os links que o modelo deixou de fora. O validador cobra;
        // sem isto um artigo bom era descartado depois de pago.
        markdown = garantirLinks(markdown, {
          slug,
          publicados,
          cluster: topic.cluster,
          produto: productForCluster(client.adapter_config?.products || [], topic.cluster),
          minInternos: topic.cluster
            ? Math.min(2, publicados.filter((a) => a.cluster === topic.cluster).length)
            : Math.min(2, publicados.length),
          site: client.adapter_config || {},
        });

        const check = validateArticle({ slug, frontmatter, markdown },
          { ...client.adapter_config, existingSlugs: publicados.map((a) => a.slug),
            cluster: topic.cluster,
            clusterSlugs: topic.cluster
              ? publicados.filter((a) => a.cluster === topic.cluster).map((a) => a.slug)
              : undefined });
        if (!check.valid) {
          // Só o nome da regra não permite julgar se o problema é do texto ou
          // da regra. "unsourced_statistic" não diz qual número foi acusado —
          // e sem isso não dá para saber se o validador está agressivo demais.
          throw new Error('validação local: '
            + check.errors.map((e) => `${e.rule} (${e.detail})`).join(' | '));
        }
        for (const w of check.warnings) console.warn(`[content] aviso ${slug}: ${w.rule}`);

        // Número sem fonte não descarta o artigo — segura para revisão. O
        // texto já foi pago; quem decide se "100%" é estatística é o operador,
        // não uma regex. A tela de revisão mostra os trechos destacados.
        const conferir = check.review.length > 0;
        const segurar = needsHuman || conferir;
        frontmatter.draft = segurar;
        if (conferir) {
          console.warn(`[content] ${slug} segurado para revisão: `
            + check.review.map((r) => r.detail).join(' | '));
        }

        const [article] = await sql`
          INSERT INTO articles (client_id, topic_id, slug, title, description, cluster,
                                is_pillar, word_count, reading_time_minutes, status,
                                operator_note_required, llm_provider, llm_model,
                                markdown, frontmatter)
          VALUES (${client.id}, ${topic.id}, ${slug}, ${outline.title}, ${outline.description},
                  ${topic.cluster}, ${topic.is_pillar}, ${check.stats.words},
                  ${Math.ceil(check.stats.words / 220)},
                  ${segurar ? 'needs_human' : 'ready'}, ${needsHuman}, ${provider}, ${model},
                  ${markdown}, ${JSON.stringify(frontmatter)})
          ON CONFLICT (client_id, slug) DO UPDATE
            SET markdown = EXCLUDED.markdown, frontmatter = EXCLUDED.frontmatter,
                updated_at = NOW()
          RETURNING id`;

        await linkUsage(client.id, article.id, [outline._usageId, usageId].filter(Boolean));

        batch.push({ slug, markdown, frontmatter, _articleId: article.id, _topicId: topic.id });
        outcomes.push({ slug, needsHuman: segurar, conferir, words: check.stats.words });
      } catch (err) {
        console.error(`[content] tópico "${topic.topic}" falhou: ${err.message}`);
        await sql`UPDATE topics SET status='pending', status_reason=${err.message} WHERE id=${topic.id}`;
        outcomes.push({ topic: topic.topic, error: err.message });
      }
    }

    // Artigo com nota pendente NÃO vai para o destino agora: fica no banco
    // aguardando a fila de revisão. Publicá-lo como rascunho no repositório só
    // criaria lixo que o operador teria de limpar depois.
    const aguardando = batch.filter((b) => b.frontmatter.draft);
    const prontos = batch.filter((b) => !b.frontmatter.draft);

    // 27/12/2026: o tópico do artigo segurado ficava em 'writing'. Só os
    // publicados tinham o tópico atualizado, mais abaixo; o segurado ia para a
    // revisão e o tópico aparecia em "Tópicos presos" com "Devolver à fila",
    // que faria o motor escrever (e pagar) o mesmo artigo de novo por cima do
    // que espera revisão. O tópico acompanha o artigo: needs_human.
    // status_reason fica nulo de propósito: com motivo, o resumo e o painel
    // contam o tópico como "barrado antes de escrever" (portão de produto), e
    // o mesmo caso apareceria duas vezes.
    for (const item of aguardando) {
      await sql`UPDATE topics SET status_reason = NULL, status = 'needs_human'
                 WHERE id = ${item._topicId} AND status = 'writing'`;
    }
    if (prontos.length === 0) {
      return { processed: topics.length, succeeded: 0,
               needsHuman: aguardando.map((b) => b.slug),
               error: resumoFalhas(outcomes), outcomes };
    }

    // Renderiza e publica pelo adapter configurado do cliente. Para 'github',
    // um commit atômico com todos os arquivos (A4). Nenhum código roda do lado
    // do cliente — ver lib/adapters/index.mjs.
    const payload = prontos.map(({ slug, markdown, frontmatter }) => ({ slug, markdown, frontmatter }));
    const allPublished = await sql`
      SELECT slug, first_published_at, content_updated_at FROM articles
       WHERE client_id = ${client.id} AND status = 'published'`;
    const result = await publishViaAdapter(client, payload, allPublished);

    for (const item of prontos) {
      const rejected = result.rejected.find((r) => r.slug === item.slug);
      if (rejected) {
        // A3: a F8 valida ANTES do commit, então não há lixo no histórico.
        await sql`UPDATE articles SET status='quarantined' WHERE id=${item._articleId}`;
        await sql`UPDATE topics SET status='pending', status_reason=${rejected.rule} WHERE id=${item._topicId}`;
      } else if (result.committed.includes(item.slug)) {
        const isDraft = item.frontmatter.draft;
        // status = 'published' é o que estava faltando, e o buraco era grande:
        // o artigo ia para o site, mas continuava 'ready' no banco. Tudo que
        // consulta `status = 'published'` — a lista do painel, a tela de
        // desempenho, o índice do blog, o sitemap e a lista de slugs que o
        // validador usa para links internos — passava ao largo dele. Cinco
        // artigos ficaram no ar sem estar em lugar nenhum: sem link interno,
        // fora do sitemap, invisíveis para o operador. Só quem tivesse a URL
        // exata chegava lá.
        await sql`
          UPDATE articles
             SET status = ${isDraft ? 'needs_human' : 'published'},
                 github_commit_sha = ${result.commitSha},
                 first_published_at = COALESCE(first_published_at, ${isDraft ? null : new Date()}),
                 content_updated_at = NOW(),
                 updated_at = NOW()
           WHERE id = ${item._articleId}`;
        await sql`
          UPDATE topics SET status = ${isDraft ? 'needs_human' : 'published'},
                            published_at = ${isDraft ? null : new Date()}
           WHERE id = ${item._topicId}`;
      }
    }

    // --- links de volta no pilar (PRD §34) ---
    //
    // Roda DEPOIS da publicação e num segundo commit, de propósito: o pilar só
    // pode linkar para o satélite depois que o satélite existe. Não chama o
    // LLM — é montagem de lista a partir do que está no banco, custo zero.
    let pilaresAtualizados = [];
    try {
      const agora = await sql`
        SELECT id, slug, title, description, cluster, is_pillar, markdown, frontmatter,
               first_published_at, content_updated_at
          FROM articles
         WHERE client_id = ${client.id} AND status = 'published'`;

      const site = client.adapter_config || {};
      const pendentes = pillarsToRefresh(agora, result.committed, site);

      if (pendentes.length) {
        const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
        const lote = pendentes.map(({ article, markdown }) => ({
          slug: article.slug,
          markdown,
          frontmatter: { ...article.frontmatter, updatedAt: ts },
        }));
        const r2 = await publishViaAdapter(client, lote, agora);

        for (const item of lote) {
          if (!r2.committed.includes(item.slug)) continue;
          await sql`
            UPDATE articles
               SET markdown = ${item.markdown},
                   frontmatter = ${JSON.stringify(item.frontmatter)},
                   content_updated_at = NOW(), updated_at = NOW()
             WHERE client_id = ${client.id} AND slug = ${item.slug}`;
        }
        pilaresAtualizados = r2.committed;
      }
    } catch (err) {
      // Falhar aqui não invalida a publicação do satélite, que já aconteceu.
      console.error('[content] links de cluster não atualizados:', err.message);
    }

    return {
      processed: topics.length,
      succeeded: result.committed.length,
      commitSha: result.commitSha,
      pillarsUpdated: pilaresAtualizados,
      needsHuman: outcomes.filter((o) => o.needsHuman).map((o) => o.slug),
      error: resumoFalhas(outcomes),
      outcomes,
    };
}

/**
 * Resumo legível das falhas, gravado em pipeline_runs.error_message.
 *
 * Antes, um artigo podia falhar depois de custar dinheiro e o operador via só
 * o contador de gastos subir — a razão ficava presa no log da função. Falha
 * silenciosa que custou tokens é o pior comportamento possível para esta tela.
 */
function resumoFalhas(outcomes) {
  const erros = outcomes.filter((o) => o.error);
  if (!erros.length) return null;
  return erros.map((o) => `"${o.topic || o.slug}": ${o.error}`).join(' | ');
}

export { MAX_PER_RUN, buildContext };
