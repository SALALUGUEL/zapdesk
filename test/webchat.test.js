// Chat do site (Missão 004): conversa entra na fila, atendente responde pelo mesmo caminho do
// WhatsApp, visitante só acessa a própria conversa, limites e LGPD. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-wc-'));

let db, wc, wa, chats, broadcast;
before(async () => {
  ({ db } = await import('../src/db.js'));
  wc = await import('../src/webchat.js');
  wa = await import('../src/whatsapp.js');
  chats = await import('../src/chats.js');
  broadcast = await import('../src/broadcast.js');
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (7, 'Ana Souza', 'ana7', 'x', 'agent')").run();
});

test('desligado por padrão; ajustes validam os sites autorizados', () => {
  assert.equal(wc.webchatSettings().enabled, false);
  assert.throws(() => wc.startSession({ name: 'Zé', consent: true, ip: '1.1.1.1' }), { code: 'DESLIGADO' });
  assert.throws(() => wc.saveWebchatSettings({ origins: 'aluguenasal.com.br' }), /inválido/);
  const s = wc.saveWebchatSettings({ enabled: true, origins: 'https://www.aluguenasal.com.br/\nhttps://aluguenasal.com.br', color: '#123abc' });
  assert.deepEqual(s.origins, ['https://www.aluguenasal.com.br', 'https://aluguenasal.com.br']);
  assert.equal(s.enabled, true);
});

test('visitante conversa, atendente responde e o visitante vê a resposta', async () => {
  assert.throws(() => wc.startSession({ name: 'Z', consent: true, ip: '2.2.2.2' }), /nome/);
  assert.throws(() => wc.startSession({ name: 'Zé Visitante', consent: false, ip: '2.2.2.2' }), /privacidade/);
  assert.throws(() => wc.startSession({ name: 'Zé Visitante', consent: true, phone: '123', ip: '2.2.2.2' }), /WhatsApp/);
  const { token } = wc.startSession({ name: 'Zé <b>Visitante</b>', phone: '(65) 99999-1234', email: 'ze@example.com', consent: true, page: 'https://www.aluguenasal.com.br/frota', ip: '2.2.2.2', ua: 'Teste' });
  assert.ok(token.length >= 30);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM webchat_sessions WHERE token_hash = ?').get(token).n, 0, 'o código não é guardado em texto');

  wc.visitorSend(token, 'Olá, quero alugar um carro');
  const chat = db.prepare("SELECT * FROM chats WHERE id LIKE '%@web'").get();
  assert.ok(chat, 'conversa criada');
  assert.equal(chat.status, 'fila');
  assert.equal(chat.phone, null);
  assert.equal(chat.unread, 1);
  const note = db.prepare("SELECT body FROM messages WHERE chat_id = ? AND type = 'system'").get(chat.id).body;
  assert.match(note, /chat do site/);
  assert.match(note, /65999991234/);

  // atendente responde pelo mesmo caminho do WhatsApp (sem WhatsApp conectado)
  const sent = await wa.sendText(chat.id, '*Ana:*\nOi! Para quando?');
  assert.match(sent.key.id, /^web-/);
  chats.recordMessage({ chatId: chat.id, incoming: false, message: { id: sent.key.id, from_me: 1, user_id: 7, type: 'text', body: '*Ana:*\nOi! Para quando?', ts: Math.floor(Date.now() / 1000) } });
  const r = wc.visitorMessages(token, 0);
  assert.equal(r.messages.length, 2, 'notas internas não aparecem para o visitante');
  assert.equal(r.messages[0].mine, true);
  assert.equal(r.messages[1].mine, false);
  assert.equal(r.messages[1].from, 'Ana');
  assert.equal(db.prepare('SELECT status FROM messages WHERE id = ?').get(sent.key.id).status, 4, 'visitante viu: lida');
  // cursor: só o que é novo
  assert.equal(wc.visitorMessages(token, r.messages[1].cursor).messages.length, 0);
  // não vai para disparos em massa
  assert.equal(broadcast.audienceCount({ type: 'all' }), 0);
});

test('outro visitante não lê a conversa nem os arquivos; limites de uso', () => {
  const a = wc.startSession({ name: 'Visitante A', consent: true, ip: '3.3.3.3' });
  const b = wc.startSession({ name: 'Visitante B', consent: true, ip: '3.3.3.3' });
  wc.visitorSend(a.token, 'mensagem da A');
  const chatA = db.prepare("SELECT chat_id FROM webchat_sessions WHERE name = 'Visitante A'").get().chat_id;
  db.prepare("INSERT INTO messages (id, chat_id, from_me, type, media_file, media_name, ts) VALUES ('arqA', ?, 1, 'document', 'x.pdf', 'contrato.pdf', 1)").run(chatA);
  assert.equal(wc.visitorMessages(b.token, 0).messages.length, 0);
  assert.throws(() => wc.visitorMedia(b.token, 'arqA'), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => wc.visitorMessages('codigo-inventado-123456789', 0), { code: 'SESSAO' });
  assert.throws(() => wc.visitorSend(a.token, 'x'.repeat(2001)), /longa/);
  for (let i = 1; i < 20; i++) wc.visitorSend(a.token, `msg ${i}`);
  assert.throws(() => wc.visitorSend(a.token, 'mais uma'), { code: 'LIMITE' });
  // muitas conversas do mesmo IP
  for (let i = 0; i < 3; i++) wc.startSession({ name: `V${i}x`, consent: true, ip: '3.3.3.3' });
  assert.throws(() => wc.startSession({ name: 'Mais um', consent: true, ip: '3.3.3.3' }), { code: 'LIMITE' });
});

test('ficha do cliente: usa os dados do visitante e não duplica o cadastro', async () => {
  await import('../src/lion/index.js');
  const crm = await import('../src/crm/customers.js');
  const chat = db.prepare("SELECT c.* FROM chats c JOIN webchat_sessions s ON s.chat_id = c.id WHERE s.phone IS NOT NULL").get();
  const agent = { type: 'user', user: { id: 7, name: 'Ana', role: 'agent', company_id: 1, permissions: '[]' } };
  const a = crm.customerForChat(1, agent, chat);
  const b = crm.customerForChat(1, agent, chat);
  assert.equal(a.id, b.id);
  assert.equal(a.phone, '5565999991234');
  assert.equal(a.source, 'site');
  assert.ok(crm.customerDetail(1, a.id).chats.some((c) => c.id === chat.id), 'conversa do site aparece na ficha');
});

test('LGPD: IP e navegador são apagados depois de 180 dias', () => {
  const old = Math.floor(Date.now() / 1000) - 200 * 86400;
  db.prepare("UPDATE webchat_sessions SET last_seen = ? WHERE name = 'Visitante A'").run(old);
  assert.equal(wc.cleanupSessions(), 1);
  const s = db.prepare("SELECT ip, ua, name FROM webchat_sessions WHERE name = 'Visitante A'").get();
  assert.equal(s.ip, null);
  assert.equal(s.name, 'Visitante A');
});
