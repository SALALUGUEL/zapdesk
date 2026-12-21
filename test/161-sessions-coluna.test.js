// Frente 161 — banco de produção sem sessions.active_company_id (migração 111 constava como aplicada): login aceito,
// painel sem abrir ("no such column"). A migração de reparo recria a coluna e o login volta a funcionar.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zd161-'));
const { db } = await import('../src/db.js');
const { hasColumn } = await import('../src/core/migrate.js');
const { garantirColunaEmpresaAtiva, aplicarEmpresaAtiva } = await import('../src/core/empresa-ativa.js');

test('reparo recria sessions.active_company_id e aplicarEmpresaAtiva volta a funcionar', () => {
  if (hasColumn('sessions', 'active_company_id')) db.exec('ALTER TABLE sessions DROP COLUMN active_company_id');
  assert.equal(hasColumn('sessions', 'active_company_id'), false);
  // mesmo sem a coluna, o login não cai: a leitura recria a coluna e segue
  assert.doesNotThrow(() => aplicarEmpresaAtiva({ id: 1, company_id: 1 }, 'tok'));
  assert.equal(hasColumn('sessions', 'active_company_id'), true, 'a leitura recriou a coluna');
  db.exec('ALTER TABLE sessions DROP COLUMN active_company_id');
  garantirColunaEmpresaAtiva(db);
  assert.equal(hasColumn('sessions', 'active_company_id'), true);
  assert.doesNotThrow(() => aplicarEmpresaAtiva({ id: 1, company_id: 1 }, 'tok'));
  garantirColunaEmpresaAtiva(db); // idempotente
});
