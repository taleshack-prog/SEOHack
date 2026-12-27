// Refaz as páginas já publicadas com o modelo atual, pelo painel.
//
// É o `npm run rerender` sem terminal: o markdown e o frontmatter saem do
// banco como estão e só o HTML em volta é refeito (shell, JSON-LD). Sem
// modelo, sem custo, sem mudar texto, e `updatedAt` não muda — o "atualizado
// em" das páginas continua certo.
//
// 27/12/2026: nasceu com a identidade no JSON-LD (lib/identidade.mjs). A
// mudança só chega aos artigos que forem regerados, e o script exige o .env
// na máquina de quem roda. Aqui basta a senha do painel, que já dá o direito
// de republicar. O token do agente continua sem essa porta (lib/agente.mjs).
import { requireAuth } from '../../lib/auth.mjs';
import { comErro } from '../../lib/erro.mjs';
import { sql } from '../../lib/db.mjs';
import { clienteAtual } from '../../lib/tenant.mjs';
import { publish as publishViaAdapter } from '../../lib/adapters/index.mjs';

export default comErro(requireAuth(async (req, res) => {
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(); }
  const client = await clienteAtual(req);

  const publicados = await sql`
    SELECT slug, title, description, cluster, is_pillar, markdown, frontmatter,
           first_published_at, content_updated_at
      FROM articles
     WHERE client_id = ${client.id} AND status = 'published'
     ORDER BY first_published_at DESC`;

  // Artigo sem corpo no banco fica de fora: regravar com página vazia seria
  // pior do que deixar o modelo antigo.
  const refazer = publicados
    .filter((a) => a.markdown)
    .map((a) => ({ slug: a.slug, markdown: a.markdown, frontmatter: a.frontmatter }));

  let msg = '0';
  if (refazer.length) {
    const r = await publishViaAdapter(client, refazer, publicados);
    msg = String(r.committed?.length || 0);
  }
  res.statusCode = 302;
  res.setHeader('Location', `/?refeitas=${encodeURIComponent(msg)}`);
  res.end();
}));
