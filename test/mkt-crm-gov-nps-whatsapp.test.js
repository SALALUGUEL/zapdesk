// Marketing (109): nota do NPS respondida na própria conversa do WhatsApp.
// Confere que a captura é um gancho ADITIVO: só grava quando não há ambiguidade (convite único e pendente para a
// conversa, o número de 0 a 10 vem logo depois do convite, sem robô/menu/pesquisa do atendimento no meio), nunca
// lança erro e nunca muda o fluxo normal da mensagem (o estado da conversa fica igual ao de uma conversa sem convite).
// Sem rede: o envio do convite é falso e o WhatsApp não está conectado. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-mcg-nps-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, mg, chats, rel;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const gestor = U(3, 'agent', 1, '["marketing.gerenciar"]');
const leitor = U(4, 'agent', 1, '["marketing.ver"]');
const t0 = Math.floor(Date.now() / 1000);
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };

let seq = 0;
function customer(name, phone) {
  return Number(db.prepare("INSERT INTO customers (company_id, type, name, phone, created_at, updated_at) VALUES (1, 'pf', ?, ?, ?, ?)").run(name, phone, t0, t0).lastInsertRowid);
}
function chat(phone, status = 'fechada', extra = {}) {
  const id = `${phone}@s.whatsapp.net`;
  db.prepare('INSERT OR IGNORE INTO chats (id, phone, name, status, last_at) VALUES (?, ?, ?, ?, ?)').run(id, phone, `Cliente ${phone}`, status, t0 - 86400);
  for (const [k, v] of Object.entries(extra)) db.prepare(`UPDATE chats SET ${k} = ? WHERE id = ?`).run(v, id);
  return id;
}
function rental(customerId, chatId, endAt) {
  seq++;
  const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_phone, chat_id, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, end_at)
    VALUES (1, ?, 'confirmada', 'atendente', 'Cliente', NULL, ?, ?, ?, '{}', 'h', 100000, 'user', ?, ?, ?)`).run(`R-N${seq}`, chatId, customerId, JSON.stringify({ end_at: endAt }), t0 - 9 * 86400, t0 - 9 * 86400, endAt).lastInsertRowid);
  return Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (1, ?, ?, 1, 'h', ?, 1, 'aceito', '{}', '<p></p>', 'x', 100000, 1, ?, ?)`).run(`CT-N${seq}`, rid, customerId, t0 - 9 * 86400, t0 - 9 * 86400).lastInsertRowid);
}
/** Convite como o npsTick grava: linha em mkt_nps_invites + mensagem enviada na conversa. */
function invite(chatId, customerId, contractId, { sentAt = t0 - 3600, msgId = null, status = 'enviado' } = {}) {
  const id = Number(db.prepare("INSERT INTO mkt_nps_invites (company_id, contract_id, customer_id, chat_id, status, message_id, sent_at, created_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?)")
    .run(contractId, customerId, chatId, status, msgId, sentAt, sentAt).lastInsertRowid);
  chats.recordMessage({ chatId, incoming: false, message: { id: msgId || `nps-${id}`, from_me: 1, user_id: null, type: 'text', body: 'Como foi a sua locação? Responda com uma nota de 0 a 10', author: '⭐ Pesquisa de satisfação', ts: sentAt } });
  return id;
}
const incoming = (chatId, body, { id = `in-${++seq}`, type = 'text', ts = t0 } = {}) =>
  chats.recordMessage({ chatId, phone: chatId.split('@')[0], incoming: true, message: { id, from_me: 0, type, body, ts } });
/** Cenário completo: cliente, conversa, contrato e convite pendente. */
function scenario(phone, opts = {}) {
  const cust = customer(`Cliente ${phone}`, phone);
  const jid = chat(phone, opts.status || 'fechada', opts.chat || {});
  const kid = rental(cust, jid, t0 - 2 * 86400);
  const inv = opts.noInvite ? null : invite(jid, cust, kid, opts.invite || {});
  return { cust, jid, kid, inv };
}
const nps = (kid) => db.prepare('SELECT * FROM crm_nps WHERE company_id = 1 AND contract_id = ?').get(kid);
const stateOf = (jid) => db.prepare('SELECT status, bot_state, flow_state, department_id, unread, assigned_to FROM chats WHERE id = ?').get(jid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  chats = await import('../src/chats.js');
  await import('../src/bot.js'); // o robô de verdade escuta as mensagens (sem WhatsApp conectado: não envia nada)
  mg = await import('../src/marketing-crescimento.js');
  rel = await import('../src/crm/relacionamento.js');
  for (const [id, role, p] of [[3, 'agent', '["marketing.gerenciar"]'], [4, 'agent', '["marketing.ver"]']]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, 1)").run(id, `U${id}`, `u${id}`, role);
    db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(p, id);
  }
});

test('109: migração aditiva, captura ligada por padrão e configurável só por quem gerencia', () => {
  const cols = db.prepare('PRAGMA table_info(mkt_nps_invites)').all().map((c) => c.name);
  for (const c of ['answered_at', 'answer_score', 'answer_message_id']) assert.ok(cols.includes(c), c);
  assert.equal(mg.getNpsSettings(1, leitor).capture_reply, 1);
  assert.throws(() => mg.saveNpsSettings(1, leitor, { capture_reply: 0 }), (e) => e.status === 403);
  assert.throws(() => mg.saveNpsSettings(1, { type: 'lion' }, { capture_reply: 0 }), (e) => e.status === 403);
  assert.equal(mg.saveNpsSettings(1, gestor, { capture_reply: 0 }).capture_reply, 0);
  assert.equal(mg.saveNpsSettings(1, gestor, { capture_reply: 1 }).capture_reply, 1);
  assert.match(mg.NPS_DEFAULT_MESSAGE, /0 a 10/);
  assert.ok(rel.NPS_CHANNELS.whatsapp);
});

test('resposta "9" logo depois do convite: grava a nota, marca o convite e deixa nota interna (sem resposta ao cliente)', async () => {
  const s = scenario('5565991110001');
  const before = db.prepare('SELECT COUNT(*) FROM messages WHERE chat_id = ? AND from_me = 1 AND type != ?').pluck().get(s.jid, 'system');
  const r = incoming(s.jid, ' 9 ');
  assert.ok(r && r.message, 'a mensagem foi gravada normalmente');
  await settle();
  const n = nps(s.kid);
  assert.equal(n.score, 9); assert.equal(n.channel, 'whatsapp'); assert.equal(n.customer_id, s.cust);
  const inv = db.prepare('SELECT * FROM mkt_nps_invites WHERE id = ?').get(s.inv);
  assert.equal(inv.answer_score, 9); assert.ok(inv.answered_at); assert.equal(inv.answer_message_id, r.message.id);
  assert.ok(db.prepare("SELECT 1 FROM messages WHERE chat_id = ? AND type = 'system' AND body LIKE '%Nota 9%NPS%'").get(s.jid));
  const after = db.prepare('SELECT COUNT(*) FROM messages WHERE chat_id = ? AND from_me = 1 AND type != ?').pluck().get(s.jid, 'system');
  assert.equal(after, before, 'nenhuma mensagem automática nova foi mandada ao cliente pela captura');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'marketing.nps_respondido_whatsapp'").get());
  // aparece na lista do NPS automático
  const row = mg.listNpsInvites(1, leitor).list.find((x) => x.id === s.inv);
  assert.equal(row.nota, 9); assert.equal(row.respondido_no_whatsapp, true);
  // uma segunda resposta não grava de novo
  incoming(s.jid, '3');
  await settle();
  assert.equal(nps(s.kid).score, 9);
  assert.equal(db.prepare('SELECT COUNT(*) FROM crm_nps WHERE contract_id = ?').pluck().get(s.kid), 1);
});

test('não interfere no fluxo normal: a conversa fica no mesmo estado de uma conversa sem convite (robô/menu, fila)', async () => {
  const a = scenario('5565991110002');
  const b = scenario('5565991110003', { noInvite: true });
  const ra = incoming(a.jid, '10'); const rb = incoming(b.jid, '10');
  assert.ok(ra && rb);
  await settle();
  assert.deepEqual(stateOf(a.jid), stateOf(b.jid));
  assert.equal(stateOf(a.jid).status, 'fila');
  assert.equal(nps(a.kid).score, 10);
  assert.equal(nps(b.kid), undefined);
  // e numa conversa aberta com a equipe (sem robô), a mensagem segue para a equipe como sempre
  const c = scenario('5565991110004', { status: 'atendimento', chat: { assigned_to: 3 } });
  const d = scenario('5565991110005', { status: 'atendimento', chat: { assigned_to: 3 }, noInvite: true });
  incoming(c.jid, '8'); incoming(d.jid, '8');
  await settle();
  assert.deepEqual(stateOf(c.jid), stateOf(d.jid));
  assert.equal(stateOf(c.jid).status, 'atendimento');
  assert.equal(nps(c.kid).score, 8);
});

test('ambiguidade = não captura', async () => {
  // texto que não é só um número
  for (const [i, body] of [['a', 'nota 9'], ['b', '9/10'], ['c', '11'], ['d', '9,5'], ['e', '-1'], ['f', '09 10'], ['g', '']].entries()) {
    const s = scenario(`55659922200${i}`);
    incoming(s.jid, body[1]);
    await settle();
    assert.equal(nps(s.kid), undefined, `"${body[1]}" não é nota`);
  }
  // mídia (áudio) com "9" na legenda não conta
  let s = scenario('5565992220100');
  incoming(s.jid, '9', { type: 'image' });
  await settle();
  assert.equal(nps(s.kid), undefined);
  // cliente escreveu outra coisa entre o convite e o número
  s = scenario('5565992220101');
  incoming(s.jid, 'oi, quero alugar de novo');
  incoming(s.jid, '2');
  await settle();
  assert.equal(nps(s.kid), undefined);
  // a equipe/robô escreveu depois do convite (ex.: menu do robô): o número pode ser opção do menu
  s = scenario('5565992220102', { status: 'atendimento' });
  chats.recordMessage({ chatId: s.jid, incoming: false, message: { id: `out-${++seq}`, from_me: 1, user_id: 3, type: 'text', body: '1 - Reservas  2 - Financeiro', ts: t0 - 60 } });
  incoming(s.jid, '2');
  await settle();
  assert.equal(nps(s.kid), undefined);
  // conversa aberta com o robô no meio de um menu/fluxo
  s = scenario('5565992220103', { status: 'fila', chat: { bot_state: 'awaiting', flow_state: '{"v":1}' } });
  incoming(s.jid, '2');
  await settle();
  assert.equal(nps(s.kid), undefined);
  // pesquisa de satisfação do atendimento (1 a 5) pendente: a resposta é dela, não do NPS
  s = scenario('5565992220104', { chat: { bot_state: 'rating' } });
  incoming(s.jid, '5');
  await settle();
  assert.equal(nps(s.kid), undefined);
  // dois convites pendentes na mesma conversa (dois contratos): não dá para saber de qual é a nota
  s = scenario('5565992220105');
  const k2 = rental(s.cust, s.jid, t0 - 86400);
  invite(s.jid, s.cust, k2, { sentAt: t0 - 1800 });
  incoming(s.jid, '7');
  await settle();
  assert.equal(nps(s.kid), undefined); assert.equal(nps(k2), undefined);
  // convite antigo (fora da janela)
  s = scenario('5565992220106', { invite: { sentAt: t0 - (mg.NPS_REPLY_WINDOW_H + 1) * 3600 } });
  incoming(s.jid, '9');
  await settle();
  assert.equal(nps(s.kid), undefined);
  // contrato já avaliado pela Minha conta
  s = scenario('5565992220107');
  db.prepare("INSERT INTO crm_nps (company_id, customer_id, contract_id, score, channel, answered_at) VALUES (1, ?, ?, 4, 'portal', ?)").run(s.cust, s.kid, t0);
  incoming(s.jid, '9');
  await settle();
  assert.equal(nps(s.kid).score, 4);
  // sem convite nenhum
  s = scenario('5565992220108', { noInvite: true });
  incoming(s.jid, '9');
  await settle();
  assert.equal(nps(s.kid), undefined);
  // convite que falhou ou ainda "enviando"
  s = scenario('5565992220109', { invite: { status: 'falhou' } });
  incoming(s.jid, '9');
  await settle();
  assert.equal(nps(s.kid), undefined);
  // grupo nunca
  const g = '120363000000000001@g.us';
  db.prepare("INSERT OR IGNORE INTO chats (id, name, status, last_at) VALUES (?, 'Grupo', 'atendimento', ?)").run(g, t0);
  assert.equal(mg.captureNpsReply({ chat: { id: g }, message: { id: 'x', type: 'text', body: '9' } }).captured, false);
  // captura desligada
  mg.saveNpsSettings(1, gestor, { capture_reply: 0 });
  s = scenario('5565992220110');
  incoming(s.jid, '9');
  await settle();
  assert.equal(nps(s.kid), undefined);
  mg.saveNpsSettings(1, gestor, { capture_reply: 1 });
});

test('nunca lança: entradas estranhas devolvem "não capturado"', () => {
  for (const ev of [undefined, null, {}, { chat: null }, { chat: { id: 5 } }, { chat: { id: '1@s.whatsapp.net' }, message: null },
    { chat: { id: '1@s.whatsapp.net' }, message: { id: {}, type: 'text', body: '9' } }, { chat: { id: '1@s.whatsapp.net' }, message: { type: 'text', body: { toString: () => { throw new Error('x'); } } } }]) {
    const r = mg.captureNpsReply(ev);
    assert.equal(r.captured, false);
  }
  // e o ouvinte no barramento também não propaga erro (a emissão termina normalmente)
  assert.doesNotThrow(() => chats.bus.listeners('incoming').filter((fn) => /captureNpsReply/.test(String(fn))).forEach((fn) => fn({ chat: null })));
});

test('o convite enviado pelo npsTick é reconhecido pela captura (id da mensagem do WhatsApp)', async () => {
  const d = new Date(); d.setUTCHours(16, 0, 0, 0); // 12h em Cuiabá
  const T = Math.floor(d.getTime() / 1000);
  mg.saveNpsSettings(1, gestor, { enabled: 1, delay_hours: 1, daily_limit: 50, hour_start: 9, hour_end: 19 });
  db.prepare('UPDATE mkt_nps_settings SET enabled_at = ? WHERE company_id = 1').run(T - 3 * 86400);
  db.prepare("UPDATE mkt_nps_invites SET status = 'pulado' WHERE status IN ('enviado','enviando','falhou')").run(); // os de cima não entram
  db.prepare("UPDATE contracts SET status = 'cancelado'").run();
  const cust = customer('Rita Tick', '5565993330001');
  const jid = chat('5565993330001');
  const kid = rental(cust, jid, T - 7200);
  mg._resetNpsPacing();
  const r = await mg.npsTick({ now: T, send: async () => 'WAMSG-123', connected: async () => true, siteUrl: async () => 'https://www.example.com/minha-conta', gapMs: [1, 1] });
  assert.equal(r.contract_id, kid);
  incoming(jid, '6', { ts: T + 30 });
  await settle();
  assert.equal(nps(kid)?.score, 6);
});
