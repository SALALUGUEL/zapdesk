// LGPD (Missão 014): relatório do titular e prazo de guarda automático. Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-lgpd-'));

let db, crm, lgpd, cat, res;
const admin = { type: 'user', user: { id: 1, name: 'Admin', role: 'admin', company_id: 1 } };
const agent = { type: 'user', user: { id: 2, name: 'Atendente', role: 'agent', company_id: 1, permissions: '[]' } };
const MONTH = 30 * 86400;
const NOW = Math.floor(Date.now() / 1000);
let modelId;

function oldCustomer(name, phone, monthsAgo) {
  const c = crm.createCustomer(1, agent, { name, phone });
  const t = NOW - monthsAgo * MONTH;
  db.prepare('UPDATE customers SET created_at = ?, updated_at = ? WHERE id = ?').run(t, t, c.id);
  db.prepare('UPDATE customer_notes SET at = ? WHERE customer_id = ?').run(t, c.id);
  return c;
}
const waOf = (id) => db.prepare("SELECT value FROM customer_identities WHERE customer_id = ? AND channel = 'whatsapp'").get(id).value;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  crm = await import('../src/crm/customers.js');
  lgpd = await import('../src/crm/lgpd.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  for (const [id, name] of [[1, 'Admin'], [2, 'Atendente']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role) VALUES (?, ?, ?, 'x', 'agent')").run(id, name, `u${id}`);
  const popular = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: popular, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000 });
  cat.saveKmPrices(1, popular, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
});

test('relatório do titular: só administrador, traz os dados, escapa HTML e fica registrado', () => {
  const c = crm.createCustomer(1, agent, { name: 'Joana <script>x</script>', doc: '52998224725', phone: '65 99999-2222', email: 'joana@example.com', city: 'Cuiabá', state: 'MT' });
  const wa = waOf(c.id);
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at) VALUES (?, ?, 'Joana', 'fechada', ?)").run(`${wa}@s.whatsapp.net`, wa, NOW);
  db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts) VALUES ('m1', ?, 0, 'text', 'oi', ?), ('m2', ?, 1, 'text', 'olá', ?)").run(`${wa}@s.whatsapp.net`, NOW - 60, `${wa}@s.whatsapp.net`, NOW);
  const r = res.createRequest(1, agent, { customer_name: 'Joana', model_id: modelId, start_at: NOW + 86400 * 5, end_at: NOW + 86400 * 8, km_package: '300' });
  db.prepare('UPDATE reservation_requests SET customer_id = ? WHERE id = ?').run(c.id, r.id);

  assert.throws(() => lgpd.subjectReport(1, agent, c.id), { code: 'SEM_PERMISSAO' });
  const rep = lgpd.subjectReport(1, admin, c.id);
  assert.equal(rep.titular.documento, '52998224725');
  assert.equal(rep.titular.email, 'joana@example.com');
  assert.equal(rep.reservas.length, 1);
  assert.equal(rep.conversas[0].messages, 2);
  assert.equal(rep.controlador.razao, 'SAL ALUGUEL DE CARROS LTDA');
  assert.ok(rep.operadores.some((o) => /WhatsApp/.test(o.nome)));
  const html = lgpd.subjectReportHtml(rep);
  assert.ok(!html.includes('<script>x</script>'));
  assert.match(html, /Joana &lt;script&gt;/);
  assert.match(html, /529\.982\.247-25/);
  const log = db.prepare("SELECT actor_type, actor_id FROM audit_log WHERE action = 'lgpd.relatorio_titular' AND entity_id = ?").get(String(c.id));
  assert.deepEqual({ ...log }, { actor_type: 'user', actor_id: '1' });
  // outra empresa não acessa
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  assert.throws(() => lgpd.subjectReport(2, { type: 'user', user: { id: 9, role: 'admin', company_id: 2 } }, c.id));
});

test('prazo de guarda: desligado por padrão, valida limites e só o administrador muda', () => {
  assert.equal(lgpd.retentionSettings(1).months, 0);
  assert.equal(lgpd.runRetention(), 0);
  assert.throws(() => lgpd.saveRetentionSettings(1, agent, { months: 24 }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => lgpd.saveRetentionSettings(1, admin, { months: 3 }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => lgpd.saveRetentionSettings(1, admin, { docs_days: 5 }), { code: 'VALOR_INVALIDO' });
});

test('prazo de guarda: só anonimiza quem está parado e sem nada em andamento', () => {
  const parado = oldCustomer('Parado Há Tempo', '65 98888-0001', 30);
  const conversou = oldCustomer('Conversou Mês Passado', '65 98888-0002', 30);
  const wa = waOf(conversou.id);
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at) VALUES (?, ?, 'X', 'fechada', ?)").run(`${wa}@s.whatsapp.net`, wa, NOW - MONTH);
  const comReserva = oldCustomer('Reserva Aberta', '65 98888-0003', 30);
  const r = res.createRequest(1, agent, { customer_name: 'R', model_id: modelId, start_at: NOW + 86400, end_at: NOW + 3 * 86400, km_package: '300' });
  db.prepare('UPDATE reservation_requests SET customer_id = ?, created_at = ?, updated_at = ? WHERE id = ?').run(comReserva.id, NOW - 30 * MONTH, NOW - 30 * MONTH, r.id);
  const comNota = oldCustomer('Nota Recente', '65 98888-0004', 30);
  crm.addNote(1, agent, comNota.id, 'ligou ontem');
  const novo = oldCustomer('Cliente Novo', '65 98888-0005', 2);

  const prev = lgpd.retentionPreview(1, admin, 24);
  assert.deepEqual(prev.sample.map((c) => c.id), [parado.id]);
  assert.equal(db.prepare('SELECT anonymized_at FROM customers WHERE id = ?').get(parado.id).anonymized_at, null, 'simular não altera nada');

  lgpd.saveRetentionSettings(1, admin, { months: 24 });
  assert.equal(lgpd.runRetention(), 1);
  const after = (id) => db.prepare('SELECT name, phone, anonymized_at FROM customers WHERE id = ?').get(id);
  assert.ok(after(parado.id).anonymized_at);
  assert.equal(after(parado.id).phone, null);
  for (const c of [conversou, comReserva, comNota, novo]) assert.equal(after(c.id).anonymized_at, null, c.name);
  const log = db.prepare("SELECT actor_type, detail FROM audit_log WHERE action = 'lgpd.cliente_anonimizado' AND entity_id = ?").get(String(parado.id));
  assert.equal(log.actor_type, 'system');
  assert.match(log.detail, /24 meses/);
  assert.equal(lgpd.runRetention(), 0, 'rodar de novo não repete');
  assert.equal(lgpd.retentionSettings(1).last_count, 0);
  assert.ok(lgpd.lgpdLog(1, admin).some((l) => l.action === 'lgpd.prazo_guarda'));
  lgpd.saveRetentionSettings(1, admin, { months: 0 });
});
