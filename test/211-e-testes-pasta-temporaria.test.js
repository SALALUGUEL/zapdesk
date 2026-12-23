// Frente 211 (P-206f) — nenhum teste abre o banco DENTRO do próprio processo sem apontar DATA_DIR para uma pasta
// temporária. Sem DATA_DIR, src/db.js cria a pasta data/ na raiz do repositório (era o que test/193-regional-blocos
// fazia ao importar src/regional-193.js só para ler uma lista). Aqui a trava: todo arquivo de teste que importa um
// módulo de src/ que chega a src/db.js precisa definir process.env.DATA_DIR (ou usar o apoio que define).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const DB = path.join(RAIZ, 'src', 'db.js');
const memo = new Map();
/** O módulo (arquivo de src/) importa src/db.js, direto ou por outro módulo? Só imports estáticos (os que rodam ao carregar). */
function chegaAoBanco(arq, pilha = new Set()) {
  if (arq === DB) return true;
  if (memo.has(arq)) return memo.get(arq);
  if (pilha.has(arq) || !fs.existsSync(arq)) return false;
  pilha.add(arq);
  const fonte = fs.readFileSync(arq, 'utf8');
  let achou = false;
  for (const m of fonte.matchAll(/^\s*(?:import|export)\s[^'"\n]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|^\s*import\s+['"](\.{1,2}\/[^'"]+)['"]/gm)) {
    if (chegaAoBanco(path.resolve(path.dirname(arq), m[1] || m[2]), pilha)) { achou = true; break; }
  }
  pilha.delete(arq);
  memo.set(arq, achou);
  return achou;
}

test('P-206f: teste que abre o banco no próprio processo usa pasta temporária (DATA_DIR), nunca a pasta data/ da raiz', () => {
  const culpados = [];
  for (const nome of fs.readdirSync(path.join(RAIZ, 'test')).filter((n) => n.endsWith('.test.js'))) {
    const fonte = fs.readFileSync(path.join(RAIZ, 'test', nome), 'utf8');
    const defineDataDir = /process\.env\.DATA_DIR\s*=/.test(fonte) || /from '\.\/e2e-servidor\.js'/.test(fonte); // o apoio e2e define antes de importar
    if (defineDataDir) continue;
    const importados = [...fonte.matchAll(/(?:from\s+|import\()\s*['"](\.\.\/src\/[^'"]+)['"]/g)].map((m) => m[1]);
    for (const rel of importados) {
      if (chegaAoBanco(path.resolve(RAIZ, 'test', rel))) culpados.push(`${nome} importa ${rel} (abre o banco) sem definir process.env.DATA_DIR`);
    }
  }
  assert.deepEqual(culpados, []);
});

test('P-206f: a trava enxerga o caso que existia (src/regional-193.js chega ao banco) e deixa passar módulo puro', () => {
  assert.equal(chegaAoBanco(path.join(RAIZ, 'src', 'regional-193.js')), true);
  assert.equal(chegaAoBanco(path.join(RAIZ, 'src', 'core', 'xlsx.js')), false);
  assert.equal(chegaAoBanco(path.join(RAIZ, 'src', 'core', 'permissions.js')), false);
  const t193 = fs.readFileSync(path.join(RAIZ, 'test', '193-regional-blocos.test.js'), 'utf8');
  assert.ok(t193.indexOf('process.env.DATA_DIR = dataDirLocal') < t193.indexOf("await import('../src/regional-193.js')"), 'o 193 define a pasta temporária ANTES de importar');
});
