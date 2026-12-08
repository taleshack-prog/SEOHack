-- =============================================================================
-- Migração 006 — monitor de citação com perguntas de compra
--
-- Motivo: em 08/12/2026 uma auditoria externa de "visibilidade em IA" mostrou o
-- que o Citation Engine não media. Ele perguntava à Perplexity o TÓPICO de cada
-- artigo ("como calcular endogamia") e só procurava o domínio do próprio blog.
-- Duas perguntas ficavam sem resposta:
--
--   1. Quando alguém pergunta como quem vai comprar ("melhor ferramenta para
--      auditar perfil do LinkedIn"), a IA cita algum produto da casa?
--   2. Quem ela cita no lugar?
--
-- E a auditoria contava Second Soul, GenBreed e NeuroArt como "concorrentes" da
-- Hack Tech Farm. São produtos dela. Por isso a citação passa a guardar, além do
-- domínio do blog, se QUALQUER domínio da casa apareceu e quais terceiros
-- apareceram — esse segundo grupo é a lista real de concorrentes.
--
-- Linhas antigas ficam com intent = 'artigo' e as colunas novas nulas: não há
-- como reconstruir o que não foi medido, e o painel trata nulo como "não medido".
-- =============================================================================

ALTER TABLE ai_citations
  ADD COLUMN IF NOT EXISTS intent      VARCHAR(10) NOT NULL DEFAULT 'artigo',
  ADD COLUMN IF NOT EXISTS product     VARCHAR(120),
  ADD COLUMN IF NOT EXISTS own_cited   BOOLEAN,
  ADD COLUMN IF NOT EXISTS own_hosts   JSONB,
  ADD COLUMN IF NOT EXISTS mentioned   JSONB,
  ADD COLUMN IF NOT EXISTS third_party JSONB;

ALTER TABLE ai_citations DROP CONSTRAINT IF EXISTS ai_citations_intent_check;
ALTER TABLE ai_citations ADD CONSTRAINT ai_citations_intent_check
  CHECK (intent IN ('artigo', 'compra'));

CREATE INDEX IF NOT EXISTS idx_citations_intent_date
  ON ai_citations (client_id, intent, checked_at DESC);
