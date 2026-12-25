// Frente 228 (P-227a, parte 1): imagens do Manual refeitas. Confere o que a passada deixou de pé:
// o roteiro volta para a sub-aba Categorias depois da foto do reajuste em lote, e os três textos ajustados
// dizem o que a imagem nova mostra. Pula quando o pacote não traz scripts/ ou docs/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const existe = (p) => fs.existsSync(path.join(RAIZ, p));
const ler = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8');

function imagens(arquivo) {
  const achadas = {};
  (function anda(o) {
    if (Array.isArray(o)) return o.forEach(anda);
    if (o && typeof o === 'object') {
      if (typeof o.arquivo === 'string' && o.arquivo.endsWith('.webp')) achadas[o.arquivo] = o;
      Object.values(o).forEach(anda);
    }
  })(JSON.parse(ler(arquivo)));
  return achadas;
}

test('228: o roteiro desfaz a sub-aba Sugestões depois da foto do reajuste em lote', { skip: !existe('scripts/manual-capturas-roteiro.mjs') }, () => {
  const t = ler('scripts/manual-capturas-roteiro.mjs');
  const i = t.indexOf("'comercial-reajuste-lote'");
  assert.ok(i > 0, 'item comercial-reajuste-lote no roteiro');
  const trecho = t.slice(i, i + 1500);
  assert.match(trecho, /depois:\s*async[\s\S]{0,200}data-px="cats"/, 'passo "depois" que volta para Categorias');
});

test('228: textos ajustados descrevem a imagem nova', () => {
  const sis = imagens('public/manual/ajustes.json')['ajustes-sistema.webp'];
  assert.match(sis.alt, /Teste de restauração do backup/);
  const ras = imagens('public/manual/patrimonio-frota.json')['patfrota-rascunhos.webp'];
  assert.match(ras.alt, /vendas de veículo/);
  assert.match(ras.legenda, /venda de veículo/);
  const ven = imagens('public/manual/cadastros-locavia.json')['locavia-vendedores.webp'];
  assert.match(ven.alt, /Seminovos vendidos/);
});

test('228: registro das imagens tem a seção da frente e a contagem fecha', { skip: !existe('docs/MANUAL-IMAGENS-217.md') }, () => {
  const t = ler('docs/MANUAL-IMAGENS-217.md');
  assert.match(t, /## Frente 228/);
  const linhas = t.split('## Imagem por imagem')[1].split('\n').filter((l) => /^\| [a-z0-9-]+\.webp \|/.test(l));
  const naPasta = fs.readdirSync(path.join(RAIZ, 'public/manual/img')).filter((f) => f.endsWith('.webp'));
  assert.equal(linhas.length, naPasta.length, 'uma linha por imagem da pasta');
  const refeitas = linhas.filter((l) => l.includes('Frente 228: refeita')).length;
  const m = t.match(/## Frente 228 — passada geral: (\d+) imagens refeitas/);
  assert.equal(refeitas, Number(m[1]), 'o número do título bate com as linhas marcadas');
});
