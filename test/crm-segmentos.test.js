// CRM — Segmentos: filtros (PF/PJ, cidade/UF, origem, contrato ativo, última locação, faturas em atraso, categoria,
// aceita mensagens), contagem prévia, CSV só com permissão, isolamento entre empresas, opt-out ("SAIR") sempre
// respeitado e uso como público de um Disparo existente sem enviar nada sozinho. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ate } from './apoio-espera.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-crmseg-'));
delete process.env.DOCS_ENCRYPTION_KEY;

let db, seg, crm, mkt, bc, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2); // crm.ver + crm.editar + reservas.ver + contratos.ver por padrão; sem faturamento e relatórios
const relat = U(3, 'agent', 1, '["relatorios.ver"]');
const outra = U(5, 'admin', 2);
const T = Math.floor(Date.now() / 1000);
const DAY = 86400;
const ymd = (t) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const ids = (r) => r.sample.map((x) => x.name).sort();
let A, B, C, D, catSuv, segId;

function resv(cid, code, customer_id, { status = 'confirmada', start = T, end = T + DAY, category_id = null } = {}) {
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_id, category_id, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at)
    VALUES (?, ?, ?, 'atendente', 'X', ?, ?, ?, '{}', 'h', 1000, 'user', ?, ?)`).run(cid, code, status, customer_id, category_id, JSON.stringify({ start_at: start, end_at: end }), start, start).lastInsertRowid);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  bc = await import('../src/broadcast.js');
  crm = await import('../src/crm/customers.js');
  seg = await import('../src/crm/segmentos.js');
  mkt = await import('../src/marketing.js');
  bc.setSegmentResolver(seg.segmentChatIds); // como o server.js faz
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const u of [admin, atendente, relat, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(u.user.id, u.user.name, `u${u.user.id}`, u.user.role, u.user.company_id);
  }
  catSuv = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name) VALUES (1, 'SUVX', 'SUV X')").run().lastInsertRowid);
  // A: PF, Cuiabá/MT, autorizou marketing, contrato ativo, SUV
  A = crm.createCustomer(1, admin, { name: 'Ana Ativa', type: 'pf', phone: '65999990011', city: 'Cuiabá', state: 'MT', consent_marketing: true });
  // B: PJ, Várzea Grande/MT, autorizou, mas respondeu SAIR (registrado SEM o 9), fatura vencida
  B = crm.createCustomer(1, admin, { name: 'Beta Ltda', type: 'pj', phone: '65999990022', city: 'Várzea Grande', state: 'MT', consent_marketing: true });
  // C: PF, "cuiaba" sem acento, sem autorização, última locação há 120 dias
  C = crm.createCustomer(1, admin, { name: 'Caio Antigo', type: 'pf', phone: '65999990033', city: 'cuiaba', state: 'mt' });
  // D: outra empresa, mesma cidade
  D = crm.createCustomer(2, outra, { name: 'Dora Outra', type: 'pf', phone: '65999990044', city: 'Cuiabá', state: 'MT', consent_marketing: true });
  const r1 = resv(1, 'S-1', A.id, { start: T - 2 * DAY, end: T + 5 * DAY, category_id: catSuv });
  db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (1, 'K1', ?, 1, 'h', ?, 1, 'aceito', '{}', 'x', 's', 1000, 1, ?, ?)`).run(r1, A.id, T - 2 * DAY, T - 2 * DAY);
  resv(1, 'S-2', C.id, { start: T - 120 * DAY, end: T - 115 * DAY });
  resv(2, 'S-3', D.id, { start: T - 200 * DAY, end: T - 190 * DAY });
  const ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 AND is_default = 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ltda', '11222333000181', 1, 1, 0, 0)").run().lastInsertRowid);
  db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_id, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at)
    VALUES (1, ?, 1, ?, 'Beta', '', ?, ?, 'emitida', 5000, 5000, '{}', 'x', 's', ?, ?)`).run(ent, B.id, ymd(T - 30 * DAY), ymd(T - 10 * DAY), T, T);
  // conversas do WhatsApp (o disparo só alcança quem já tem conversa) e o SAIR do B (sem o 9 da frente)
  for (const [jid, name] of [['5565999990011@s.whatsapp.net', 'Ana'], ['5565999990022@s.whatsapp.net', 'Beta'], ['5565999990033@s.whatsapp.net', 'Caio'], ['5565999990044@s.whatsapp.net', 'Dora']]) {
    db.prepare("INSERT INTO chats (id, phone, name, status, last_at) VALUES (?, ?, ?, 'fechada', ?)").run(jid, jid.split('@')[0], name, T - DAY);
  }
  db.prepare('INSERT INTO broadcast_optout (chat_id, at) VALUES (?, ?)').run('556599990022@s.whatsapp.net', T - DAY);
  mkt.setOrigin(1, admin, { subject_type: 'cliente', subject_id: C.id, channel: 'google' });

  const express = (await import('express')).default;
  const { crmRouter } = await import('../src/crm/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: relat.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/crm', crmRouter({ auth, sendText: async () => { throw new Error('não deveria enviar'); }, recordOutgoing: () => {} }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('Segmentos: migração 069 e filtros simples (tipo, cidade sem acento, UF)', () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '069_crm_360_segmentos'").get());
  assert.deepEqual(ids(seg.preview(1, atendente, { filters: {} })), ['Ana Ativa', 'Beta Ltda', 'Caio Antigo']);
  assert.deepEqual(ids(seg.preview(1, atendente, { filters: { type: 'pj' } })), ['Beta Ltda']);
  assert.deepEqual(ids(seg.preview(1, atendente, { filters: { city: 'CUIABA' } })), ['Ana Ativa', 'Caio Antigo']);
  assert.deepEqual(ids(seg.preview(1, atendente, { filters: { state: 'mt', type: 'pf' } })), ['Ana Ativa', 'Caio Antigo']);
  assert.throws(() => seg.preview(1, atendente, { filters: { state: 'Mato' } }), /UF/);
});

test('Segmentos: contrato ativo, última locação, categoria, faturas em atraso e origem', () => {
  assert.deepEqual(ids(seg.preview(1, admin, { filters: { contrato_ativo: 'sim' } })), ['Ana Ativa']);
  assert.deepEqual(ids(seg.preview(1, admin, { filters: { contrato_ativo: 'nao' } })), ['Beta Ltda', 'Caio Antigo']);
  assert.deepEqual(ids(seg.preview(1, admin, { filters: { sem_locacao_dias: 90 } })), ['Caio Antigo'], 'quem nunca alugou não entra');
  assert.deepEqual(ids(seg.preview(1, admin, { filters: { category_id: catSuv } })), ['Ana Ativa']);
  assert.deepEqual(ids(seg.preview(1, admin, { filters: { faturas_atraso: 'sim' } })), ['Beta Ltda']);
  assert.deepEqual(ids(seg.preview(1, admin, { filters: { channel: 'google' } })), ['Caio Antigo']);
  assert.deepEqual(ids(seg.preview(1, admin, { filters: { channel: 'sem_origem' } })), ['Ana Ativa', 'Beta Ltda']);
});

test('Segmentos: "aceita mensagens" exige autorização e respeita o SAIR (com ou sem o 9)', () => {
  const r = seg.preview(1, admin, { filters: {} });
  assert.equal(r.total, 3);
  assert.equal(r.sairam, 1);
  assert.equal(r.alcancaveis, 2);
  assert.equal(r.sample.find((x) => x.name === 'Beta Ltda').pode_receber, false);
  assert.deepEqual(ids(seg.preview(1, admin, { filters: { aceita_mensagens: true } })), ['Ana Ativa']);
});

test('Segmentos: filtros de outros módulos exigem a permissão deles; o Lion não usa', () => {
  assert.throws(() => seg.preview(1, atendente, { filters: { faturas_atraso: 'sim' } }), (e) => e.status === 403 && /faturamento/.test(e.message));
  assert.throws(() => seg.preview(1, atendente, { filters: { channel: 'google' } }), (e) => e.status === 403);
  assert.ok(seg.preview(1, atendente, { filters: { contrato_ativo: 'sim' } }), 'contratos.ver é padrão do atendente');
  assert.throws(() => seg.preview(1, { type: 'lion' }, { filters: {} }), (e) => e.status === 403);
  assert.throws(() => seg.createSegment(1, U(9, 'agent', 1, '[]'), { name: 'x', filters: { faturas_atraso: 'sim' } }), (e) => e.status === 403);
});

test('Segmentos: salvar (audit), listar, arquivar sem apagar e isolamento entre empresas', () => {
  const s = seg.createSegment(1, atendente, { name: 'PF de Cuiabá', filters: { type: 'pf', city: 'Cuiabá' } });
  segId = s.id;
  assert.equal(s.last_count, 2);
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'crm.segmento_salvo' AND entity_id = ?").get(String(s.id));
  assert.ok(a);
  assert.ok(!/Ana|Caio|6599999/.test(a.detail), 'sem dados pessoais na auditoria');
  assert.equal(seg.listSegments(1, atendente).length, 1);
  assert.equal(seg.listSegments(2, outra).length, 0);
  assert.throws(() => seg.segmentCustomers(2, outra, s.id), /não encontrado/i);
  assert.deepEqual(seg.preview(2, outra, { filters: { city: 'Cuiabá' } }).sample.map((x) => x.name), ['Dora Outra']);
  assert.throws(() => seg.createSegment(2, outra, { name: 'x', filters: { category_id: catSuv } }), /Categoria não encontrada/);
  const arq = seg.updateSegment(1, atendente, s.id, { active: false });
  assert.equal(arq.active, 0);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'crm.segmento_arquivado' AND entity_id = ?").get(String(s.id)));
  assert.equal(seg.listSegments(1, atendente).length, 0);
  assert.equal(seg.listSegments(1, atendente, { all: '1' }).length, 1, 'arquivado continua guardado');
  assert.deepEqual(seg.segmentChatIds(1, s.id), [], 'arquivado não vira público de disparo');
  seg.updateSegment(1, atendente, s.id, { active: true });
});

test('Segmentos: CSV só com "Relatórios" e com a auditoria da exportação', async () => {
  assert.throws(() => seg.segmentCsv(1, atendente, segId), (e) => e.status === 403);
  const { csv, filename } = seg.segmentCsv(1, relat, segId);
  assert.match(filename, /^segmento-pf-de-cuiaba\.csv$/);
  assert.ok(csv.startsWith('\uFEFFid;tipo;nome'));
  assert.equal(csv.trim().split('\r\n').length, 3);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'crm.segmento_exportado' AND entity_id = ?").get(String(segId)));
  const no = await fetch(`${base}/api/crm/segmentos/${segId}/clientes.csv`, { headers: { 'x-user': '2' } });
  assert.equal(no.status, 403);
  const ok = await fetch(`${base}/api/crm/segmentos/${segId}/clientes.csv`, { headers: { 'x-user': '3' } });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /text\/csv/);
  const other = await fetch(`${base}/api/crm/segmentos/${segId}/clientes`, { headers: { 'x-user': '5' } });
  assert.equal(other.status, 404);
  const prev = await fetch(`${base}/api/crm/segmentos/previa`, { method: 'POST', headers: { 'x-user': '2', 'content-type': 'application/json' }, body: JSON.stringify({ filters: { type: 'pj' } }) });
  assert.equal((await prev.json()).total, 1);
});

test('Segmentos no Disparo: só administrador, conta sem quem saiu e não envia nada sozinho', async () => {
  crm.createCustomer(1, admin, { name: 'Eva Sem Conversa', phone: '65999990055', state: 'MT', consent_marketing: true });
  const all = seg.createSegment(1, admin, { name: 'Todos MT', filters: { state: 'MT' } });
  const lst = seg.segmentCustomers(1, admin, all.id);
  assert.equal(lst.total, 4);
  assert.equal(lst.list.find((x) => x.name === 'Eva Sem Conversa').pode_receber, false, 'sem conversa no WhatsApp o disparo não alcança');
  const msgsBefore = db.prepare('SELECT COUNT(*) FROM messages WHERE from_me = 1').pluck().get();
  assert.throws(() => seg.broadcastAudience(1, atendente, all.id), (e) => e.status === 403);
  assert.throws(() => seg.broadcastAudience(2, outra, all.id), /não encontrado/i);
  const aud = seg.broadcastAudience(1, admin, all.id);
  assert.deepEqual({ type: aud.type, segment_id: aud.segment_id, company_id: aud.company_id }, { type: 'segment', segment_id: all.id, company_id: 1 });
  assert.equal(bc.audienceCount(aud), 2, 'Ana e Caio; Beta respondeu SAIR');
  assert.equal(db.prepare('SELECT COUNT(*) FROM broadcasts').pluck().get(), 0, 'usar o segmento não cria disparo');
  // o disparo continua sendo criado pela equipe no fluxo atual; aqui gravamos um como o server.js faz
  const id = Number(db.prepare(`INSERT INTO broadcasts (name, bodies, audience, send_at, status, created_by, created_at) VALUES ('Promo', '["Oi"]', ?, ?, 'agendado', 1, ?)`)
    .run(JSON.stringify(aud), T + 30 * DAY, T).lastInsertRowid);
  seg.markUsedInBroadcast(1, admin, all.id, id);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'crm.segmento_usado_disparo' AND entity_id = ?").get(String(all.id)));
  assert.equal(db.prepare('SELECT COUNT(*) FROM broadcast_recipients WHERE broadcast_id = ?').pluck().get(id), 0, 'nada congelado antes da hora');
  // na hora marcada o motor monta a lista (sem quem saiu) e só envia com o WhatsApp conectado
  db.prepare('UPDATE broadcasts SET send_at = ? WHERE id = ?').run(T - 60, id);
  // 211 (P-189b): espera o motor montar a lista (era uma espera fixa de 6,5 s)
  await ate(() => db.prepare('SELECT COUNT(*) FROM broadcast_recipients WHERE broadcast_id = ?').pluck().get(id) >= 2, 'o motor de disparos montar a lista de destinatários');
  const rec = db.prepare('SELECT chat_id FROM broadcast_recipients WHERE broadcast_id = ? ORDER BY chat_id').pluck().all(id);
  assert.deepEqual(rec, ['5565999990011@s.whatsapp.net', '5565999990033@s.whatsapp.net']);
  assert.equal(db.prepare("SELECT COUNT(*) FROM broadcast_recipients WHERE broadcast_id = ? AND status != 'pendente'").pluck().get(id), 0, 'WhatsApp desconectado: nada saiu');
  assert.equal(db.prepare('SELECT COUNT(*) FROM messages WHERE from_me = 1').pluck().get(), msgsBefore);
  bc.cancel(id);
});
