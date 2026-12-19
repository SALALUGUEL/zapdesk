// 116 (SAL Security, rodada 3): auditoria das rotas das migrações 100 a 113. Portão do atendimento (111): o LION FLOW
// (/api/flow) lê setores e o menu do robô da empresa principal (tabelas sem company_id) e só roda no WhatsApp/site
// dela — com outra empresa ativa, a rota é recusada como as demais do atendimento.
// Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-aud116-'));
let ea;
before(async () => {
  await import('../src/lion/index.js');
  ea = await import('../src/core/empresa-ativa.js');
});

test('116: /api/flow entra no portão do atendimento (outra empresa ativa → recusada; principal segue)', () => {
  for (const u of ['/api/flow/meta', '/api/flow/whatsapp', '/api/flow/whatsapp/template/atual', '/api/flow/webchat/publish?x=1']) {
    assert.equal(ea.rotaDoAtendimento(u), true, u);
    assert.equal(ea.foraDoAtendimento({ id: 9, company_id: 2 }, u), true, `${u} com a empresa 2 ativa`);
    assert.equal(ea.foraDoAtendimento({ id: 9, company_id: 1 }, u), false, `${u} com a principal ativa`);
  }
  assert.equal(ea.rotaDoAtendimento('/api/flowx'), false, 'só o prefixo exato');
});
