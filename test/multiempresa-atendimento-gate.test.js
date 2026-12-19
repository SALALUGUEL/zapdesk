import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-gate-'));
const { rotaDoAtendimento } = await import('../src/core/empresa-ativa.js');

test('portão do atendimento cobre /api/atendimento (100 e 112: horários por canal, etiquetas por equipe, SLA)', () => {
  for (const u of ['/api/atendimento/horarios', '/api/atendimento/etiquetas', '/api/atendimento/horarios/whatsapp?x=1', '/api/atendimento']) assert.equal(rotaDoAtendimento(u), true, u);
  for (const u of ['/api/atendimentos', '/api/juridico/notificacoes/1/whatsapp', '/api/rh/colaboradores/1/trocas-cargo']) assert.equal(rotaDoAtendimento(u), false, u);
});
