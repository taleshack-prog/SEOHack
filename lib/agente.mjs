// Acesso do agente de gestão (Claude, no projeto de marketing da HTF).
//
// 09/12/2026, pedido do Tales: "tu faz o gerenciamento e eu simplesmente
// aprovo". O agente lê o estado do motor, monta a pauta da semana e leva a
// decisão até ele; o Tales aprova lá, e o agente só então marca o tema como
// aprovado aqui. O agente NÃO publica, não edita artigo e não mexe em
// configuração: as únicas escritas são aprovar e recusar tema que está
// esperando. Publicar continua sendo o cron de conteúdo, segunda às 9h UTC.
//
// Por que um token próprio e não a senha do painel: a senha dá tudo, inclusive
// republicar artigo. O token dá só estas duas portas, e trocá-lo não derruba
// a sessão de quem usa o painel.
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * A pauta automática espera aprovação? Liga com PAUTA_APROVACAO=agente.
 * Desligado (padrão), a pesquisa continua inserindo tema já aprovado, como
 * antes — mergear este código sozinho não muda nada no que vai ao ar.
 */
export function pautaExigeAprovacao(env = process.env) {
  return ['agente', 'manual'].includes(String(env.PAUTA_APROVACAO || '').trim().toLowerCase());
}

/**
 * Confere o `Authorization: Bearer <AGENTE_TOKEN>`. Comparação em tempo
 * constante sobre o HMAC das duas strings, para não vazar o tamanho.
 * @returns {{ok:true}|{ok:false,status:number,erro:string}}
 */
export function conferirToken(req, env = process.env) {
  const real = env.AGENTE_TOKEN;
  if (!real || String(real).length < 24) {
    return { ok: false, status: 503, erro: 'AGENTE_TOKEN não configurado (mínimo 24 caracteres)' };
  }
  const dado = String(req?.headers?.authorization || '').replace(/^Bearer\s+/i, '');
  const h = (s) => createHmac('sha256', 'agente').update(String(s)).digest();
  if (!dado || !timingSafeEqual(h(dado), h(real))) {
    return { ok: false, status: 401, erro: 'Não autorizado' };
  }
  return { ok: true };
}

/** Normaliza a lista de ids vinda do corpo: aceita array ou string única. */
export function idsDoCorpo(v) {
  const lista = Array.isArray(v) ? v : (v ? [v] : []);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return [...new Set(lista.map(String).map((s) => s.trim()).filter((s) => uuid.test(s)))].slice(0, 50);
}

/** Responde JSON sem depender do helper res.json da Vercel (testável). */
export function json(res, status, corpo) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(corpo));
}
