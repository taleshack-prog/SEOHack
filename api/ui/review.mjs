// Tela de revisão: o artigo aparece como manuscrito, com as lacunas abertas
// exatamente onde a IA parou. O operador escreve dentro do texto, não num
// formulário separado — ele precisa ver o contexto para saber o que contar.
//
// Atende DOIS estados:
//
//   needs_human → artigo novo esperando a experiência do operador
//   published   → artigo já no ar, aberto para correção
//
// O segundo caso nasceu de um erro real: um artigo publicado trazia
// `caches.default`, API do Cloudflare, num texto sobre Vercel. O validador
// novo pega isso na geração, mas não conserta o que já está no ar — e sem
// caminho no painel, corrigir virava operação de terminal. Encontrar erro em
// artigo publicado vai acontecer de novo.
//
// GET  /review/<slug>   → manuscrito, com lacunas quando houver
// POST /api/ui/review   → costura as notas, valida, publica pelo adapter
import { requireAuth, readBody } from '../../lib/auth.mjs';
import { comErro } from '../../lib/erro.mjs';
import { sql } from '../../lib/db.mjs';
import { clienteAtual } from '../../lib/tenant.mjs';
import { splitForReview, applyNotes, parseNotes } from '../../lib/notes.mjs';
import { validateArticle, findUnsourcedStats, productForCluster } from '../../lib/validate.mjs';
import { garantirLinks } from '../../lib/cluster-links.mjs';
import { publish as publishViaAdapter } from '../../lib/adapters/index.mjs';
import { page, send, esc } from '../../lib/ui.mjs';
import { sugestaoDe, metaDoCorpo } from '../../lib/meta-artigo.mjs';

async function load(clientId, slug) {
  const [a] = await sql`
    SELECT * FROM articles WHERE client_id = ${clientId} AND slug = ${slug}`;
  return a;
}

// Destaca o número dentro do trecho. Escapa ANTES de marcar: o trecho vem do
// LLM e não pode virar HTML.
function marcar(trecho, numero) {
  const t = esc(trecho.length > 400 ? `${trecho.slice(0, 400)}…` : trecho);
  const n = esc(numero);
  const i = t.indexOf(n);
  return i < 0 ? t : `${t.slice(0, i)}<mark>${n}</mark>${t.slice(i + n.length)}`;
}

function render(article, { erro = null, aviso = null, cliente = null, texto = false, dominio = '' } = {}) {
  const jaPublicado = article.status === 'published';
  // Artigo no ar: título e descrições também são editáveis (lib/meta-artigo.mjs).
  const fm = article.frontmatter || {};
  const sugestao = jaPublicado ? sugestaoDe(dominio, article.slug, fm, article.markdown || '') : null;
  const val = (k) => sugestao?.[k] ?? fm[k] ?? (k === 'title' ? article.title : k === 'description' ? article.description : '') ?? '';
  // Correção de corpo: o editor abre com o texto já corrigido. Nada é gravado
  // até o operador clicar em Republicar (ou Salvar).
  const markdownEditor = sugestao?.markdown ?? article.markdown ?? '';
  const oQue = sugestao?.markdown
    ? 'o texto, o título e as descrições deste artigo (já preenchidos abaixo)'
    : 'o título e as descrições deste artigo (já preenchidos abaixo)';
  const faltando = sugestao?.faltando?.length
    ? `<br>Não encontrei no texto atual ${sugestao.faltando.length === 1 ? 'a seção' : 'as seções'}
       ${sugestao.faltando.map((t) => `<strong>${esc(t)}</strong>`).join(', ')}: essa parte da correção ficou de fora.` : '';
  const camposMeta = jaPublicado ? `
  ${sugestao ? `<p class="note" style="border-left:3px solid var(--warn);padding-left:10px">
    Há uma correção pronta para ${oQue}.
    Confira e clique em <strong>Republicar</strong>.${faltando}</p>` : ''}
  <label class="note" for="m-title">Título (aparece no Google e no topo da página)</label>
  <input id="m-title" name="title" value="${esc(val('title'))}" style="width:100%">
  <label class="note" for="m-desc">Descrição (o texto embaixo do título no Google)</label>
  <textarea id="m-desc" name="description" rows="2" style="width:100%">${esc(val('description'))}</textarea>
  <label class="note" for="m-sum">Resumo (cartão ao compartilhar o link)</label>
  <textarea id="m-sum" name="summary" rows="2" style="width:100%">${esc(val('summary'))}</textarea>` : '';
  const parts = splitForReview(article.markdown || '');
  const corpo = parts.map((p) => p.type === 'text'
    ? esc(p.content)
    : `<span class="gap">
        <span class="ask">Falta aqui — ${esc(p.instruction)}</span>
        <textarea name="nota" rows="3" placeholder="Escreva do seu jeito, em primeira pessoa."></textarea>
        <span class="hint">Deixe vazio para remover este trecho do artigo.</span>
      </span>`).join('');

  const total = parseNotes(article.markdown || '').length;
  // Sem lacunas, o manuscrito vira editor: o operador precisa poder trocar um
  // número ou colar a fonte. Com lacunas, o modo costura continua.
  //
  // 04/11/2026: faltava a terceira porta. O artigo do Posthink saiu com o nome
  // grafado "PostHink" em todo o texto, e como ele tem lacunas a tela só
  // oferecia os campos das lacunas — não havia como trocar uma letra no corpo
  // sem publicar antes o texto errado. `?texto=1` abre o manuscrito inteiro
  // sem fechar a costura: os marcadores continuam no texto e as lacunas voltam
  // a aparecer quando se sai daqui.
  const editor = jaPublicado || total === 0 || texto;
  const numeros = findUnsourcedStats(article.markdown || '');
  const painelNumeros = numeros.length ? `
<div class="card" style="border-left:3px solid var(--warn)">
  <h3>${numeros.length === 1 ? 'Um número' : `${numeros.length} números`} sem fonte</h3>
  <p class="note">A máquina não sabe se estes números são dado apurado ou limite/exemplo.
  Para cada um: se for exemplo ou limite, pode publicar assim. Se for dado de mercado,
  cole o link da fonte no parágrafo — <code>[nome da fonte](https://...)</code> — ou troque o número.</p>
  ${numeros.map((n) => `<p class="asks">${marcar(n.trecho, n.numero)}</p>`).join('')}
</div>` : '';

  const subtitulo = jaPublicado
    ? `Este artigo já está no ar. Edite o texto direto no manuscrito e republique —
       o HTML no site é regravado no mesmo caminho, sem mudar a URL.
       <a href="${esc(article.external_url || '#')}" target="_blank" rel="noopener">Ver publicado</a>`
    : total
      ? (texto
        ? `Manuscrito inteiro, com os marcadores no lugar das lacunas. Corrija o que
       precisar e salve — não apague os marcadores, eles viram
       ${total === 1 ? 'a lacuna' : 'as lacunas'} de volta.
       <a href="/review/${esc(article.slug)}">Voltar para as lacunas</a>`
        : `${total === 1 ? 'Um trecho aguarda' : `${total} trechos aguardam`} sua experiência.
       Publique quando estiver pronto — o artigo vai para o site com as suas palavras no lugar das lacunas.
       Precisa corrigir uma palavra no meio do texto?
       <a href="/review/${esc(article.slug)}?texto=1">Editar o manuscrito inteiro</a>`)
      : `O artigo foi segurado para você conferir os números destacados abaixo.
       Edite o texto se precisar e publique — ou publique como está, se os números estão certos.`;

  return page({
    title: article.title,
    cliente,
    flash: erro ? { text: erro, bad: true } : (aviso ? { text: aviso } : null),
    body: `
<p class="sub" style="margin-bottom:6px"><a href="/fila">← Fila</a>${
  jaPublicado ? ' · <span class="pill">publicado</span>' : ''}</p>
<h1 class="lede" style="font-size:28px;max-width:34ch">${esc(article.title)}</h1>
<p class="sub">${subtitulo}</p>
${painelNumeros}

<form method="POST" action="/api/ui/review">
  <input type="hidden" name="slug" value="${esc(article.slug)}">
  ${camposMeta}
  ${editor
    ? `<textarea name="markdown" class="ms editor" rows="30">${esc(markdownEditor)}</textarea>`
    : `<div class="ms">${corpo}</div>`}
  <div class="actions">
    <button type="submit" name="acao" value="publicar">${jaPublicado ? 'Republicar' : 'Publicar artigo'}</button>
    <button type="submit" name="acao" value="salvar" class="ghost">Salvar sem publicar</button>
    ${jaPublicado ? '' : `
    <button type="submit" name="acao" value="arquivar" class="ghost"
            title="Tira este artigo da fila de revisão sem publicar. O texto continua no banco.">Não publicar</button>`}
    <span class="note">${jaPublicado
      ? 'Republicar regrava o HTML no site. A data de publicação original é preservada.'
      : 'Publicar envia para o site e torna a página visível para buscadores.'}</span>
  </div>
</form>`,
  });
}

export default comErro(requireAuth(async (req, res) => {
  const client = await clienteAtual(req);

  if (req.method === 'GET') {
    const slug = req.query?.slug;
    const article = slug && await load(client.id, slug);
    if (!article) return send(res, page({ title: 'Não encontrado',
      body: '<h1 class="lede">Este artigo não existe.</h1><p class="sub"><a href="/fila">Voltar para a fila</a></p>' }), 404);
    return send(res, render(article, { cliente: client.name, dominio: client.domain,
                                       texto: req.query?.texto === '1' }));
  }

  if (req.method !== 'POST') { res.statusCode = 405; return res.end(); }

  const body = await readBody(req);
  const article = await load(client.id, body.slug);
  const jaEstavaPublicado = article?.status === 'published';
  if (!article) return send(res, page({ title: 'Não encontrado',
    body: '<h1 class="lede">Este artigo não existe.</h1>' }), 404);

  const notas = [].concat(body.nota ?? []);
  // Artigo publicado é editado como texto corrido; artigo novo é costurado a
  // partir das lacunas. O editor tem precedência quando existe.
  let markdown = typeof body.markdown === 'string' && body.markdown.trim()
    ? body.markdown.replace(/\r\n/g, '\n').trim()
    : applyNotes(article.markdown || '', notas);

  // Artigo que não vai ao ar precisa de uma saída.
  //
  // Faltava: a tela só oferecia publicar e salvar, então um artigo escrito por
  // engano — no caso real, um segundo guia que canibalizaria o primeiro —
  // ficava para sempre em "esperando sua revisão", pedindo uma nota que
  // ninguém ia escrever, e escondendo os artigos que realmente esperavam.
  //
  // 'archived' e não apagar: o texto foi pago e pode ser reaproveitado, e o
  // histórico de custo por artigo continua fechando.
  if (body.acao === 'arquivar') {
    if (jaEstavaPublicado) {
      res.statusCode = 302;
      res.setHeader('Location', `/review/${encodeURIComponent(article.slug)}`);
      return res.end();
    }
    await sql`UPDATE articles SET status = 'archived', updated_at = NOW() WHERE id = ${article.id}`;
    // O tópico volta junto: sem isto ele fica em 'needs_human' e some da fila
    // sem nunca ter virado artigo publicado nem tópico descartado.
    if (article.topic_id) {
      await sql`UPDATE topics SET status = 'rejected',
                                  status_reason = 'artigo arquivado na revisão'
                 WHERE id = ${article.topic_id} AND client_id = ${client.id}`;
    }
    res.statusCode = 302;
    res.setHeader('Location', `/?arquivado=${encodeURIComponent(article.title)}`);
    return res.end();
  }

  if (body.acao === 'salvar') {
    await sql`
      UPDATE articles SET markdown = ${markdown}, operator_notes = ${JSON.stringify(notas)},
                          updated_at = NOW()
       WHERE id = ${article.id}`;
    const fresh = await load(client.id, body.slug);
    return send(res, render(fresh));
  }

  // Publicar: o artigo deixa de ser rascunho, então a validação passa a exigir
  // que nenhum marcador tenha sobrado (regra operator_note_unresolved).
  const agora = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  // publishedAt é imutável: republicar um artigo não o torna novo. Só o
  // updatedAt muda, e o render só o transforma em dateModified se a diferença
  // passar de 24h — republicação minutos depois não é revisão.
  const frontmatter = {
    ...article.frontmatter,
    draft: false,
    publishedAt: article.frontmatter?.publishedAt
      || article.first_published_at?.toISOString?.().replace(/\.\d+Z$/, 'Z')
      || agora,
    updatedAt: agora,
  };

  // Artigo no ar: título e descrições vêm do formulário (sem mudar a URL).
  if (jaEstavaPublicado) {
    const m = metaDoCorpo(body, frontmatter);
    if (!m.ok) {
      const digitado = { ...frontmatter, title: body.title, description: body.description, summary: body.summary };
      return send(res, render({ ...article, markdown, frontmatter: digitado },
        { erro: m.erro, cliente: client.name }), 422);
    }
    Object.assign(frontmatter, m.meta);
  }

  // A lista de artigos já publicados PRECISA vir junto: sem ela o validador
  // volta a exigir 2 links internos, o que é impossível num blog vazio. O
  // content-engine já fazia isso; aqui ficou de fora, e o artigo passou na
  // geração para reprovar só na hora de publicar.
  const publicados = await sql`
    SELECT slug, title, cluster, first_published_at, content_updated_at FROM articles
     WHERE client_id = ${client.id} AND status = 'published'`;

  const contexto = { ...client.adapter_config, existingSlugs: publicados.map((a) => a.slug),
                     cluster: article.cluster,
                     // Mesma conta da geração: só artigos do cluster, sem o próprio.
                     clusterSlugs: article.cluster
                       ? publicados.filter((a) => a.cluster === article.cluster && a.slug !== article.slug)
                           .map((a) => a.slug)
                       : undefined };
  // Mesma garantia do motor: completa os links que faltam antes de validar.
  const outrosPublicados = publicados.filter((a) => a.slug !== article.slug);
  const baseLinks = Array.isArray(contexto.clusterSlugs) ? contexto.clusterSlugs.length : outrosPublicados.length;
  markdown = garantirLinks(markdown, {
    slug: article.slug,
    publicados: outrosPublicados,
    cluster: article.cluster,
    produto: productForCluster(client.adapter_config?.products || [], article.cluster),
    minInternos: Math.min(2, baseLinks),
    site: client.adapter_config || {},
  });
  const check = validateArticle({ slug: article.slug, frontmatter, markdown }, contexto);

  // Correção de artigo publicado não precisa consertar tudo — só não pode piorar.
  //
  // As regras evoluem com o blog. "Mínimo 2 links internos" depende de quantos
  // artigos existem: quando este texto foi escrito havia dois no ar e a
  // exigência era menor. Republicar aplicava as regras de hoje a um texto de
  // ontem, e uma edição que só removia código quebrado — melhoria inequívoca —
  // era bloqueada por uma pendência que ela nem tocou.
  //
  // Então comparamos com o estado ANTERIOR e barramos apenas o que a edição
  // introduziu. O que já estava lá vira aviso.
  let bloqueantes = check.errors;
  let herdados = [];
  if (jaEstavaPublicado) {
    const antes = validateArticle(
      { slug: article.slug, frontmatter: article.frontmatter || frontmatter, markdown: article.markdown || '' },
      contexto);
    const antigos = new Set(antes.errors.map((e) => e.rule));
    bloqueantes = check.errors.filter((e) => !antigos.has(e.rule));
    herdados = check.errors.filter((e) => antigos.has(e.rule));
  }

  if (bloqueantes.length) {
    const motivo = bloqueantes.map((e) => e.detail).join('; ');
    return send(res, render({ ...article, markdown },
      { erro: `Sua edição introduziu um problema: ${motivo}` }), 422);
  }

  try {
    const r = await publishViaAdapter(client, [{ slug: article.slug, markdown, frontmatter }], publicados);
    await sql`
      UPDATE articles
         SET markdown = ${markdown}, frontmatter = ${JSON.stringify(frontmatter)},
             title = ${frontmatter.title || article.title},
             description = ${frontmatter.description || article.description},
             operator_notes = ${JSON.stringify(notas)},
             status = 'published', word_count = ${check.stats.words},
             operator_note_filled_at = NOW(), reviewed_at = NOW(), reviewed_by = 'dashboard',
             github_commit_sha = ${r.commitSha}, external_url = ${r.url || null},
             first_published_at = COALESCE(first_published_at, NOW()),
             content_updated_at = NOW(), updated_at = NOW()
       WHERE id = ${article.id}`;
    await sql`UPDATE topics SET status='published', published_at=NOW() WHERE id=${article.topic_id}`;
  } catch (err) {
    return send(res, render({ ...article, markdown },
      { erro: `O site recusou a publicação: ${err.message}` }), 502);
  }

  res.statusCode = 302;
  const rotulo = jaEstavaPublicado ? 'republicado' : 'ok';
  const pendente = herdados.length
    ? `&pendente=${encodeURIComponent(herdados.map((e) => e.rule).join(', '))}` : '';
  res.setHeader('Location', `/?${rotulo}=${encodeURIComponent(article.title)}${pendente}`);
  res.end();
}));
