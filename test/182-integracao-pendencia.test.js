// 182: integração já ATIVA não exibe mais a pendência do dono (a tela mostrava "Pendência P-05: falta a chave de API
// do Asaas" mesmo depois de a chave ser cadastrada e conferida). Dados fictícios, sem rede.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-182-'));
let db, ig;
const admin = { type: 'user', user: { id: 1, name: 'U1', role: 'admin', company_id: 1, permissions: '[]' } };
const gw = () => ig.listIntegrations(1, admin).find((i) => i.key === 'gateway_pagamento');

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ig = await import('../src/integracoes.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (1, 'U1', 'u1', 'x', 'admin', 1)").run();
});

test('182: sem a chave, o gateway mostra a pendência P-05', () => {
  const g = gw();
  assert.notEqual(g.situation, 'ativa');
  assert.equal(g.pending, 'P-05');
  assert.match(g.pending_label, /chave de API do Asaas/);
});

test('182: com a chave e o token cadastrados (ativa), a pendência some da lista e do detalhe', () => {
  ig.saveCredential(1, admin, 'gateway_pagamento', 'api_key', { value: '$aact_TESTE_chave_nao_real_1234567890XYZW' });
  ig.saveCredential(1, admin, 'gateway_pagamento', 'webhook_secret', { value: 'token-de-teste-nao-real-1234567890' });
  const g = gw();
  assert.equal(g.situation, 'ativa');
  assert.equal(g.pending, null);
  assert.equal(g.pending_label, null);
  const d = ig.integrationDetail(1, admin, 'gateway_pagamento');
  assert.equal(d.pending, null);
});

test('182: nenhuma integração ativa mostra pendência; as não ativas continuam mostrando', () => {
  const todas = ig.listIntegrations(1, admin);
  for (const i of todas) if (i.situation === 'ativa') assert.equal(i.pending, null, i.key);
  assert.ok(todas.some((i) => i.situation !== 'ativa' && i.pending), 'pendências das integrações não ativas preservadas');
});
