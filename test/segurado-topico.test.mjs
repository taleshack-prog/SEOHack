// 27/12/2026: artigo segurado para revisão deixava o tópico em 'writing'.
// O painel o mostrava como "travado em produção" e oferecia "Devolver à fila",
// que geraria o mesmo artigo de novo por cima do que espera revisão.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const src = await readFile(fileURLToPath(new URL('../lib/content-engine.mjs', import.meta.url)), 'utf8');

test('tópico do artigo segurado vai para needs_human antes do retorno antecipado', () => {
  const i = src.indexOf('for (const item of aguardando)');
  const j = src.indexOf('if (prontos.length === 0)');
  assert.ok(i > 0 && j > i, 'o tópico do segurado precisa ser atualizado antes de sair sem publicar');
  const bloco = src.slice(i, j);
  assert.match(bloco, /status_reason = NULL, status = 'needs_human'/);
  assert.match(bloco, /status = 'writing'/, 'só mexe no tópico que este lote travou');
});
