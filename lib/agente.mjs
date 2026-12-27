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

const TIPOS = ['informational', 'commercial', 'transactional', 'navigational'];

/**
 * Normaliza os temas sugeridos: texto de 8 a 200 caracteres, cluster em slug,
 * tipo da lista do schema (padrão informational). No máximo 10 por chamada.
 */
export function temasDoCorpo(v) {
  const lista = Array.isArray(v) ? v : [];
  const vistos = new Set();
  const out = [];
  for (const item of lista) {
    const topico = String(item?.topico || '').trim().replace(/\s+/g, ' ');
    if (topico.length < 8 || topico.length > 200) continue;
    const chave = topico.toLowerCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const cluster = String(item?.cluster || '').trim().toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || null;
    const tipo = TIPOS.includes(item?.tipo) ? item.tipo : 'informational';
    out.push({ topico, cluster, tipo, pilar: item?.pilar === true });
    if (out.length === 10) break;
  }
  return out;
}

/** Responde JSON sem depender do helper res.json da Vercel (testável). */
export function json(res, status, corpo) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(corpo));
}


// status_reason guarda o motivo de uma falha, mas também a nota de quem
// aprovou ou sugeriu o tema (api/agente/acao.mjs). Mostrar tudo como "falhou"
// fazia tema aprovado e pronto para a segunda parecer quebrado.
export const ehNotaDeAprovacao = (motivo = '') => /^(aprovado|sugerido)\b/i.test(String(motivo).trim());
