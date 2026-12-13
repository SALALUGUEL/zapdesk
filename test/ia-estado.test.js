// Estado da IA (Lion) por conversa: derivação dos estados, pausa e retomada manuais.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-iaest-'));
let db, chats, est, agent;
const mk = (id, status = 'fila', extra = {}) => {
  db.prepare("INSERT INTO chats (id, name, status, last_at, bot_state, assigned_to) VALUES (?, 'T', ?, 1, ?, ?)").run(id, status, extra.bot_state ?? null, extra.assigned_to ?? null);
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  chats = await import('../src/chats.js');
  await import('../src/bot.js');
  await import('../src/lion/index.js');
  est = await import('../src/lion/estado.js');
  agent = await import('../src/lion/agent.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (7, 'Ana', 'ana7', 'x', 'agent')").run();
});

test('estados derivados dos fatos da conversa', () => {
  mk('a@s.whatsapp.net', 'fechada');
  assert.equal(est.aiState(chats.getChat('a@s.whatsapp.net')), 'encerrado');
  mk('b@s.whatsapp.net', 'atendimento', { assigned_to: 7 });
  assert.equal(est.aiState(chats.getChat('b@s.whatsapp.net')), 'atendimento_humano');
  mk('c@s.whatsapp.net', 'fila');
  assert.equal(est.aiState(chats.getChat('c@s.whatsapp.net')), 'aguardando_humano');
  mk('d@s.whatsapp.net', 'fila', { bot_state: 'awaiting' });
  assert.equal(est.aiState(chats.getChat('d@s.whatsapp.net')), 'robo');
});

test('pausar tira o Lion, manda para a fila e só volta com retomada manual', () => {
  mk('e@s.whatsapp.net', 'fila', { bot_state: 'lion' });
  db.prepare("INSERT INTO lion_sessions (chat_id, company_id, step, state, turns, started_at, updated_at) VALUES ('e@s.whatsapp.net', 1, 'veiculo', '{}', 0, ?, ?)").run(Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000));
  assert.equal(est.aiState(chats.getChat('e@s.whatsapp.net')), 'ia_ativa');
  const c = est.pauseAI('e@s.whatsapp.net', 'Ana');
  assert.equal(c.ai_paused, 1);
  assert.equal(c.bot_state, null);
  assert.equal(c.status, 'fila');
  assert.equal(agent.hasSession('e@s.whatsapp.net'), false);
  assert.equal(est.aiState(c), 'ia_pausada');
  assert.equal(est.aiInfo(c).pausada_por, 'Ana');
  est.pauseAI('e@s.whatsapp.net', 'Ana'); // repetir não duplica o aviso
  assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE chat_id = 'e@s.whatsapp.net' AND body LIKE 'IA pausada%'").get().n, 1);
  const r = est.resumeAI('e@s.whatsapp.net', 'Ana');
  assert.equal(r.ai_paused, 0);
  assert.notEqual(est.aiState(r), 'ia_pausada');
});

test('pausar com atendente já responsável não derruba o atendimento', () => {
  mk('f@s.whatsapp.net', 'atendimento', { assigned_to: 7 });
  const c = est.pauseAI('f@s.whatsapp.net', 'Ana');
  assert.equal(c.status, 'atendimento');
  assert.equal(c.assigned_to, 7);
});
