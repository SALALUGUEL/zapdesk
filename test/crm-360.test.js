// CRM — Ficha 360º: junta cliente, origem, conversas, reservas, contratos, faturas/recibos/saldo, multas, solicitações,
// tarefas e avaliações numa linha do tempo única; cada bloco só aparece com a permissão do módulo; isolamento entre
// empresas; nada é alterado. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-crm360-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, c360, crm, mkt, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2); // padrão: crm, reservas, contratos, solicitações e frota; sem faturamento, financeiro e marketing
const financeiro = U(3, 'agent', 1, '["faturamento.ver"]');
const mktUser = U(4, 'agent', 1, '["marketing.ver"]');
const outra = U(5, 'admin', 2);
const T = Math.floor(Date.now() / 1000);
const DAY = 86400;
const ymd = (t) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
let cust, other, resvId, contractId, invoiceId, ent;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  crm = await import('../src/crm/customers.js');
  c360 = await import('../src/crm/c360.js');
  mkt = await import('../src/marketing.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const u of [admin, atendente, financeiro, mktUser, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.user.id, u.user.name, `u${u.user.id}`, u.user.role, u.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(u.user.role, u.user.company_id, u.user.permissions, u.user.id);
  }
  cust = crm.createCustomer(1, admin, { name: 'Maria Trezentos', doc: '52998224725', phone: '65999990001', city: 'Cuiabá', state: 'MT' });
  other = crm.createCustomer(2, outra, { name: 'Cliente da Outra', doc: '11144477735' });
  // conversa do WhatsApp com avaliação do atendimento
  const jid = '5565999990001@s.whatsapp.net';
  db.prepare("INSERT INTO chats (id, phone, name, status, last_at) VALUES (?, '5565999990001', 'Maria', 'fechada', ?)").run(jid, T - 2 * DAY);
  db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts) VALUES ('M1', ?, 0, 'text', 'Oi', ?)").run(jid, T - 10 * DAY);
  db.prepare("INSERT INTO messages (id, chat_id, from_me, type, body, ts) VALUES ('M2', ?, 1, 'text', 'Olá', ?)").run(jid, T - 2 * DAY);
  db.prepare('INSERT INTO tickets (chat_id, opened_at, closed_at, rating, rated_at) VALUES (?, ?, ?, 5, ?)').run(jid, T - 3 * DAY, T - 2 * DAY, T - 2 * DAY);
  // reserva confirmada + contrato
  resvId = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at)
    VALUES (1, 'R-360', 'confirmada', 'atendente', 'Maria', ?, ?, '{}', 'h', 90000, 'user', ?, ?)`).run(cust.id, JSON.stringify({ start_at: T - 5 * DAY, end_at: T + 5 * DAY }), T - 9 * DAY, T - 9 * DAY).lastInsertRowid);
  contractId = Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at, accepted_at)
    VALUES (1, '3600', ?, 1, 'h', ?, 1, 'aceito', '{}', '<p>x</p>', 's', 90000, 1, ?, ?, ?)`).run(resvId, cust.id, T - 6 * DAY, T - 6 * DAY, T - 6 * DAY + 600).lastInsertRowid);
  // fatura de 500,00 com recibo parcial de 200,00, vencida; cobrança avulsa de 100,00 em aberto; cobrança ligada à fatura (não conta duas vezes)
  ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 AND is_default = 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ltda', '11222333000181', 1, 1, 0, 0)").run().lastInsertRowid);
  const linkedFin = Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, customer_id, description, amount_cents, due_date, status, created_at, updated_at)
    VALUES (1, 'cliente', '52998224725', 'Maria', ?, 'Fatura 1', 50000, ?, 'aberto', ?, ?)`).run(cust.id, ymd(T - 3 * DAY), T - 8 * DAY, T - 8 * DAY).lastInsertRowid);
  invoiceId = Number(db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_id, customer_name, customer_doc, contract_id, issue_date, due_date, status, subtotal_cents, total_cents, fin_entry_id, data_json, html, sha256, created_at, updated_at)
    VALUES (1, ?, 1, ?, 'Maria', '52998224725', ?, ?, ?, 'emitida', 50000, 50000, ?, '{}', '<p>f</p>', 's', ?, ?)`).run(ent, cust.id, contractId, ymd(T - 8 * DAY), ymd(T - 3 * DAY), linkedFin, T - 8 * DAY, T - 8 * DAY).lastInsertRowid);
  db.prepare(`INSERT INTO receipts (company_id, entity_id, number, invoice_id, payer_name, payer_doc, amount_cents, paid_at, description, status, html, sha256, created_at)
    VALUES (1, ?, 1, ?, 'Maria', '52998224725', 20000, ?, 'parcial', 'emitido', '<p>r</p>', 's', ?)`).run(ent, invoiceId, ymd(T - 4 * DAY), T - 4 * DAY);
  db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, customer_id, description, amount_cents, due_date, status, created_at, updated_at)
    VALUES (1, 'cliente', '52998224725', 'Maria', ?, 'Avaria', 10000, ?, 'aberto', ?, ?)`).run(cust.id, ymd(T + 10 * DAY), T - DAY, T - DAY);
  // multa ligada pelo CPF
  db.prepare("INSERT INTO fleet_fines (company_id, plate, infraction_date, description, amount_cents, doc, status, created_at, updated_at) VALUES (1, 'ABC1D23', ?, 'Velocidade', 13000, '52998224725', 'recebida', ?, ?)").run(ymd(T - 4 * DAY), T - DAY, T - DAY);
  // solicitação do site
  db.prepare("INSERT INTO portal_requests (company_id, protocol, audience, type, status, name, doc, customer_id, access_key_hash, created_at, updated_at) VALUES (1, 'SOL-000360', 'cliente', 'outro', 'nova', 'Maria', '52998224725', ?, 'k', ?, ?)").run(cust.id, T - 7 * DAY, T - 7 * DAY);
  // tarefas: uma visível a todos (sem setor) e uma de um setor do qual o atendente não faz parte
  db.prepare("INSERT INTO tasks (company_id, title, status, link_type, link_ref, created_by, created_at, updated_at) VALUES (1, 'Ligar para a Maria', 'aberta', 'cliente', '529.982.247-25', 1, ?, ?)").run(T - DAY, T - DAY);
  db.prepare("INSERT INTO tasks (company_id, title, status, department_id, link_type, link_ref, created_by, created_at, updated_at) VALUES (1, 'Conferir contrato', 'aberta', 999, 'contrato', '3600', 1, ?, ?)").run(T - DAY, T - DAY);
  // origem (Marketing)
  mkt.setOrigin(1, admin, { subject_type: 'cliente', subject_id: cust.id, channel: 'instagram' });

  const express = (await import('express')).default;
  const { crmRouter } = await import('../src/crm/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: financeiro.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/crm', crmRouter({ auth, sendText: async () => { throw new Error('não deveria enviar'); }, recordOutgoing: () => {} }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('360º: administrador vê todos os blocos, com saldo correto e sem contar a cobrança da fatura duas vezes', () => {
  const r = c360.customer360(1, admin, cust.id);
  assert.equal(r.customer.name, 'Maria Trezentos');
  assert.deepEqual(r.hidden, []);
  assert.equal(r.origem.channel, 'instagram');
  assert.equal(r.conversas.length, 1);
  assert.equal(r.conversas[0].messages, 2);
  assert.equal(r.avaliacoes.media, 5);
  assert.equal(r.reservas[0].code, 'R-360');
  assert.equal(r.contratos[0].number, '3600');
  const f = r.financeiro;
  assert.equal(f.faturas.length, 1);
  assert.equal(f.faturas[0].saldo_cents, 30000);
  assert.equal(f.faturas[0].vencida, true);
  assert.equal(f.recibos.length, 1);
  assert.equal(f.cobrancas.length, 1, 'cobrança ligada à fatura não aparece de novo');
  assert.equal(f.saldo_aberto_cents, 40000);
  assert.equal(f.vencido_cents, 30000);
  assert.equal(r.multas.length, 1);
  assert.equal(r.solicitacoes[0].protocol, 'SOL-000360');
  assert.equal(r.tarefas.length, 2);
});

test('360º: linha do tempo única, do mais novo ao mais antigo, com eventos de todos os módulos', () => {
  const r = c360.customer360(1, admin, cust.id);
  const ats = r.timeline.map((x) => x.at);
  assert.deepEqual(ats, [...ats].sort((a, b) => b - a));
  const kinds = new Set(r.timeline.map((x) => x.kind));
  for (const k of ['cliente', 'origem', 'conversa', 'avaliacao', 'reserva', 'contrato', 'fatura', 'recibo', 'cobranca', 'multa', 'solicitacao', 'tarefa']) assert.ok(kinds.has(k), `falta ${k}`);
  assert.ok(r.timeline.some((x) => x.ref?.chat === '5565999990001@s.whatsapp.net'), 'conversa com link para abrir');
});

test('360º: cada bloco só aparece com a permissão do módulo; tarefas seguem a visibilidade normal', () => {
  const a = c360.customer360(1, atendente, cust.id);
  assert.equal(a.financeiro, undefined);
  assert.equal(a.origem, undefined);
  assert.deepEqual(a.hidden.map((h) => h.key).sort(), ['financeiro', 'origem']);
  assert.ok(a.reservas && a.contratos && a.multas && a.solicitacoes);
  assert.equal(a.tarefas.length, 1, 'tarefa de setor alheio não aparece');
  assert.ok(!a.timeline.some((x) => ['fatura', 'recibo', 'cobranca', 'origem'].includes(x.kind)), 'linha do tempo só com blocos visíveis');
  const f = c360.customer360(1, financeiro, cust.id);
  assert.ok(f.financeiro.faturas, 'faturamento.ver vê faturas');
  assert.equal(f.financeiro.cobrancas, null, 'sem financeiro.ver não vê as cobranças avulsas');
  assert.equal(f.financeiro.saldo_aberto_cents, 30000);
  const m = c360.customer360(1, mktUser, cust.id);
  assert.equal(m.origem.channel_label, 'Instagram');
  assert.throws(() => c360.customer360(1, { type: 'lion' }, cust.id), (e) => e.status === 403);
  assert.throws(() => c360.customer360(1, U(9, 'agent', 1, '[]'), 999999), /não encontrado/i);
});

test('360º: isolamento entre empresas (outra empresa não abre nem mistura dados)', () => {
  assert.throws(() => c360.customer360(2, outra, cust.id), /não encontrado/i);
  const r = c360.customer360(2, outra, other.id);
  assert.equal(r.reservas.length, 0);
  assert.equal(r.contratos.length, 0);
  assert.equal(r.financeiro.faturas.length, 0);
  assert.equal(r.multas.length, 0);
  assert.equal(r.conversas.length, 0, 'conversas do WhatsApp são da empresa 1');
});

test('360º: rota HTTP com login, empresa do usuário e só leitura', async () => {
  // 138: abrir a ficha grava só o registro de acesso a dados pessoais (lgpd.dados_acessados, LGPD art. 37); nada mais
  const before = db.prepare("SELECT COUNT(*) FROM audit_log WHERE action <> 'lgpd.dados_acessados'").pluck().get();
  const ok = await fetch(`${base}/api/crm/customers/${cust.id}/360`, { headers: { 'x-user': '2' } });
  assert.equal(ok.status, 200);
  const j = await ok.json();
  assert.equal(j.customer.id, cust.id);
  assert.equal(j.financeiro, undefined);
  const no = await fetch(`${base}/api/crm/customers/${cust.id}/360`, { headers: { 'x-user': '5' } });
  assert.equal(no.status, 404); // 120: cadastro de outra empresa = 404
  assert.match((await no.json()).error, /não encontrado/i);
  assert.equal((await fetch(`${base}/api/crm/customers/${cust.id}/360`)).status, 401);
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action <> 'lgpd.dados_acessados'").pluck().get(), before, 'abrir a ficha não grava nada além do registro de acesso');
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'lgpd.dados_acessados' AND entity_id = ?").pluck().get(String(cust.id)), 1, 'acesso registrado uma vez');
});
