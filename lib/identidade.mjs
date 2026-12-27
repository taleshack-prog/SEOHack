// Quem assina os artigos no JSON-LD, por domínio do cliente.
//
// 27/12/2026: os artigos declaravam um publisher sem @id, com o nome do
// cliente no painel ("Posthink" no blog do Posthink), e o autor como uma
// Person solta apontando para /sobre. Para o Google e para as IAs isso são
// entidades novas a cada artigo, desligadas da Organization que o hub já
// declara. Os sites da casa usam um @id só para a empresa e outro para o
// fundador (hub PR #11, Posthink PR #5); o blog passa a usar os mesmos, e o
// Organization e o Person de cada artigo viram referência a essas entidades.
//
// Módulo .mjs, e não campo do seeds/targets.json, pela mesma razão do
// seeds/monitor.mjs: código de função não lê JSON de seeds/ em runtime, e
// assim a correção vale sem rodar o configure. adapter_config.orgId,
// .orgName e .authorId, se existirem no banco, vencem este arquivo.
const ORG = {
  orgId: 'https://hacktechfarm.com.br/#org',
  orgName: 'Hack Tech Farm',
  logoUrl: 'https://hacktechfarm.com.br/img/logo.png',
  authorId: 'https://hacktechfarm.com.br/#tales-hack',
  // A página da Person. Vence o authorUrl do banco (que apontava para /sobre
  // ou para a home do produto): a url de uma Person é a página dela.
  authorUrl: 'https://hacktechfarm.com.br/tales-hack',
};

export const IDENTIDADES = {
  'hacktechfarm.com.br': ORG,
  'posthink.com.br': ORG,
  'genbreed.com.br': ORG,
};

/**
 * Identidade do domínio, com o que estiver no adapter_config por cima.
 * Domínio fora da lista volta vazio: o render cai no comportamento antigo
 * (publisher com o nome do cliente, sem @id).
 */
export function identidadeDo(dominio, cfg = {}) {
  const host = String(dominio || '').toLowerCase().replace(/^www\./, '');
  const base = IDENTIDADES[host] || {};
  const out = { ...base };
  for (const k of ['orgId', 'orgName', 'authorId']) {
    if (cfg[k]) out[k] = cfg[k];
  }
  return out;
}
