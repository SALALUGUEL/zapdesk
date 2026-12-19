// CRM — Relacionamento (migração 092) e SAL CLIENT "Minhas locações":
// 1) Classificação interna: conta aberta por critério, configurável só pelo administrador, nunca decide nada.
// 2) Restrição interna: proposta com motivo, decidida por OUTRA pessoa com permissão; o Lion não propõe nem decide.
// 3) Isolamento entre empresas (cliente, restrição, NPS, duplicados).
// 4) Unir cadastros: todos os registros ligados passam ao principal e a cópia do outro fica em crm_merges.
// 5) NPS (equipe e portal) e relatório; fidelidade desligada até o administrador cadastrar níveis.
// 6) Portal: só os próprios contratos, 2ª via, prorrogação vira solicitação, avaliação só depois da devolução e uma vez;
//    extrato mensal do proprietário em CSV sem repasse.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-crmrel-'));

let db, crm, rel, store, routes, frota, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);                                         // crm.ver + crm.editar por padrão
const gerente = U(3, 'agent', 1, '["crm.restricao.aprovar"]');  // decide restrições
const outra = U(5, 'admin', 2);
const LION = { type: 'lion' };
const CPF_A = '39053344705';
const CPF_B = '12345678909';
const CNPJ_O = '11222333000181';
const T = Math.floor(Date.now() / 1000);
const DAY = 86400;
const ymd = (t) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const sent = [];
const ids = {};

function resv(cid, code, { customer_id = null, doc = null, start, end, status = 'confirmada' }) {
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_id, customer_doc, input_json, quote_json, quote_hash, total_cents,
      created_by_type, created_at, updated_at, start_at, end_at)
    VALUES (?, ?, ?, 'atendente', 'X', ?, ?, ?, ?, 'h', 1000, 'user', ?, ?, ?, ?)`).run(cid, code, status, customer_id, doc, JSON.stringify({ start_at: start, end_at: end }),
    JSON.stringify({ vehicle: { category: 'Econômico', brand: 'Fiat', model: 'Mobi' }, days: 3 }), start, start, start, end).lastInsertRowid);
}
function contract(cid, number, reservation_id, customer_id, status = 'aceito') {
  return Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'h', ?, 1, ?, '{"empresa":{"razao":"SAL"}}', ?, 's', 1000, 1, ?, ?)`).run(cid, number, reservation_id, customer_id, status, `<h1>Contrato ${number}</h1><p>Texto congelado</p>`, T - 10 * DAY, T - 10 * DAY).lastInsertRowid);
}

const lastCode = () => /\*(\d{6})\*/.exec(sent[sent.length - 1].text)[1];
const api = async (p, { token, body, method, user } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (user) headers['x-user'] = String(user);
  let payload;
  if (body) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(base + p, { method: method || (payload ? 'POST' : 'GET'), headers, body: payload });
  const text = await r.text();
  let json = {}; try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, body: json, text, type: r.headers.get('content-type') };
};
async function login(doc) {
  routes._resetLimits();
  const c = await api('/portal/api/login/code', { body: { audience: 'cliente', doc, channel: 'whatsapp' } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const v = await api('/portal/api/login/verify', { body: { audience: 'cliente', doc, code: lastCode() } });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return v.body.token;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  crm = await import('../src/crm/customers.js');
  rel = await import('../src/crm/relacionamento.js');
  store = await import('../src/portal/store.js');
  routes = await import('../src/portal/routes.js');
  frota = await import('../src/frota/store.js');
  store.setNotifier({ whatsapp: async (phone, text) => { sent.push({ phone, text }); }, staff: () => {} });
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const u of [admin, atendente, gerente, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(u.user.id, u.user.name, `u${u.user.id}`, u.user.role, u.user.company_id, u.user.permissions || '[]');
  }
  ids.A = crm.createCustomer(1, admin, { name: 'Ana Cliente', type: 'pf', doc: CPF_A, phone: '65911110000' }).id;
  ids.B = crm.createCustomer(1, admin, { name: 'Bruno Cliente', type: 'pf', doc: CPF_B, phone: '65922220000' }).id;
  ids.O = crm.createCustomer(1, admin, { name: 'Olga Investimentos Ltda', type: 'pj', doc: CNPJ_O, phone: '65933330000' }).id;
  ids.X = crm.createCustomer(2, outra, { name: 'Xavier Outra', type: 'pf', phone: '65944440000' }).id;

  // A: um contrato encerrado (devolvido), um em andamento e um cancelado; B: um encerrado
  ids.rA1 = resv(1, 'R-A1', { customer_id: ids.A, doc: CPF_A, start: T - 20 * DAY, end: T - 15 * DAY });
  ids.rA2 = resv(1, 'R-A2', { customer_id: ids.A, doc: CPF_A, start: T - DAY, end: T + 5 * DAY });
  ids.rA3 = resv(1, 'R-A3', { doc: CPF_A, start: T - 40 * DAY, end: T - 35 * DAY }); // sem customer_id: posse pelo CPF da reserva
  ids.rB1 = resv(1, 'R-B1', { customer_id: ids.B, doc: CPF_B, start: T - 20 * DAY, end: T - 15 * DAY });
  ids.kA1 = contract(1, 'K-A1', ids.rA1, ids.A);
  ids.kA2 = contract(1, 'K-A2', ids.rA2, ids.A, 'assinado');
  ids.kA3 = contract(1, 'K-A3', ids.rA3, null, 'cancelado');
  ids.kB1 = contract(1, 'K-B1', ids.rB1, ids.B);

  // histórico de A para a classificação: 1 fatura paga com atraso, 1 vencida em aberto, 2 multas, 1 sinistro
  const ent = db.prepare('SELECT id FROM legal_entities WHERE company_id = 1 LIMIT 1').pluck().get()
    || Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'SAL Ltda', '19226325000115', 1, 1, 0, 0)").run().lastInsertRowid);
  const inv = (n, cust, status, due, paid) => db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_id, customer_name, customer_doc, issue_date, due_date, status, paid_at, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at)
    VALUES (1, ?, ?, ?, 'Ana', ?, ?, ?, ?, ?, 5000, 5000, '{}', 'x', 's', ?, ?)`).run(ent, n, cust, CPF_A, due, due, status, paid, T, T).lastInsertRowid;
  ids.invLate = inv(1, ids.A, 'paga', ymd(T - 60 * DAY), ymd(T - 50 * DAY));
  inv(2, ids.A, 'paga', ymd(T - 60 * DAY), ymd(T - 61 * DAY)); // paga em dia: não conta
  inv(3, ids.A, 'emitida', ymd(T - 5 * DAY), null);
  const fine = (status) => db.prepare(`INSERT INTO fleet_fines (company_id, plate, infraction_date, description, amount_cents, status, customer_id, doc, created_at, updated_at)
    VALUES (1, 'AAA1A11', ?, 'x', 10000, ?, ?, ?, ?, ?)`).run(ymd(T - 30 * DAY), status, ids.A, CPF_A, T, T).lastInsertRowid;
  ids.fine1 = fine('encerrada'); fine('aguardando_condutor'); fine('cancelada');
  ids.veh = frota.createVehicle(1, admin, { plate: 'OWN1A23', brand: 'Fiat', model: 'Argo', purchase_date: ymd(T - 400 * DAY) }).id;
  db.prepare(`INSERT INTO fleet_claims (company_id, number, vehicle_id, plate, kind, status, occurred_date, description, customer_id, created_by, created_at, updated_at)
    VALUES (1, 1, ?, 'OWN1A23', 'avaria', 'aberto', ?, 'Risco na porta', ?, 1, ?, ?)`).run(ids.veh, ymd(T - 10 * DAY), ids.A, T, T);

  const express = (await import('express')).default;
  const { crmRouter } = await import('../src/crm/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: atendente.user, 3: gerente.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/crm', crmRouter({ auth, sendText: async () => { throw new Error('não deveria enviar'); }, recordOutgoing: () => {} }));
  routes.mountPortal(app);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('migração 092 e classificação com a conta aberta (só informativa)', async () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '092_crm_relacionamento'").get());
  const s = rel.customerScore(1, atendente, ids.A);
  const by = Object.fromEntries(s.items.map((x) => [x.key, x]));
  assert.equal(by.fatura_paga_atraso.count, 1);
  assert.equal(by.vencida_aberta.count, 1);
  assert.equal(by.multa.count, 2, 'cancelada não conta');
  assert.equal(by.sinistro.count, 1);
  assert.equal(by.locacao_concluida.count, 2, 'aceito + assinado; cancelado não conta');
  // 100 − 5 − 15 − 2×3 − 10 + 2×2 = 68 → faixa C (Atenção) na sugestão inicial
  assert.equal(s.score, 68);
  assert.equal(s.band.code, 'C');
  assert.equal(s.configured, false);
  assert.match(s.note, /Não bloqueia/);
  assert.equal(rel.customerScore(1, atendente, ids.O).band.label, 'Sem histórico');
  // rota
  const r = await api(`/api/crm/customers/${ids.A}/classificacao`, { user: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.body.score, 68);
  // Lion não lê pela função de pessoas
  assert.throws(() => rel.customerScore(1, LION, ids.A), /pessoa da equipe/);
});

test('classificação e fidelidade: só o administrador configura; valores validados e auditados', async () => {
  const bad = await api('/api/crm/relacionamento/classificacao', { user: 2, method: 'PUT', body: { base: 100 } });
  assert.equal(bad.status, 403);
  const inval = await api('/api/crm/relacionamento/classificacao', { user: 1, method: 'PUT', body: { faixas: [{ min: 50, code: 'A', label: 'x' }] } });
  assert.equal(inval.status, 400, 'última faixa precisa começar em 0');
  const ok = await api('/api/crm/relacionamento/classificacao', { user: 1, method: 'PUT', body: { base: 100, pontos: { multa: 10 }, faixas: [{ min: 60, code: 'A', label: 'Ok' }, { min: 0, code: 'B', label: 'Ver' }] } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.configured, true);
  assert.equal(rel.customerScore(1, atendente, ids.A).score, 100 - 5 - 15 - 20 - 10 + 4);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'crm.classificacao_configurada' AND company_id = 1").get());
  // outra empresa continua com a sugestão inicial
  assert.equal(rel.scoreConfig(2).configured, false);

  // fidelidade: desligada sem níveis (nada inventado)
  assert.equal(rel.loyaltyOf(1, crm.getCustomer(1, ids.A)), null);
  assert.equal((await api('/api/crm/relacionamento/fidelidade', { user: 2, method: 'PUT', body: { levels: [] } })).status, 403);
  const lv = await api('/api/crm/relacionamento/fidelidade', { user: 1, method: 'PUT', body: { levels: [{ name: 'Prata', min_rentals: 2, benefit: 'Benefício definido pela SAL' }, { name: 'Ouro', min_rentals: 5 }] } });
  assert.equal(lv.status, 200, JSON.stringify(lv.body));
  const l = rel.loyaltyOf(1, crm.getCustomer(1, ids.A));
  assert.equal(l.level.name, 'Prata');
  assert.deepEqual(l.next, { name: 'Ouro', missing: 3 });
});

test('restrição: proposta com motivo, outra pessoa decide; Lion e quem propôs não decidem; só aviso', async () => {
  const curto = await api(`/api/crm/customers/${ids.B}/restricoes`, { user: 2, body: { category: 'inadimplencia', reason: 'deve' } });
  assert.equal(curto.status, 400);
  const p = await api(`/api/crm/customers/${ids.B}/restricoes`, { user: 2, body: { category: 'inadimplencia', reason: 'Fatura 12 vencida há 60 dias sem acordo' } });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(p.body.status, 'proposta');
  const dup = await api(`/api/crm/customers/${ids.B}/restricoes`, { user: 2, body: { category: 'inadimplencia', reason: 'Fatura 12 vencida há 60 dias sem acordo' } });
  assert.equal(dup.status, 400);
  assert.deepEqual(rel.restrictionAlert(1, { customerId: ids.B }), [], 'proposta ainda não é aviso');
  // atendente sem a permissão não decide
  assert.equal((await api(`/api/crm/relacionamento/restricoes/${p.body.id}/decidir`, { user: 2, body: { approve: true } })).status, 403);
  // Lion: nem propõe nem decide (permissão só de pessoas)
  assert.throws(() => rel.proposeRestriction(1, LION, ids.B, { category: 'multas', reason: 'Proposta automática do robô' }), /pessoa da equipe/);
  assert.throws(() => rel.decideRestriction(1, LION, p.body.id, { approve: true }), /pessoa da equipe/);
  // quem propôs (mesmo com a permissão) não decide a própria proposta
  const own = rel.proposeRestriction(1, gerente, ids.O, { category: 'conduta', reason: 'Ofendeu a equipe no balcão em 10/12' });
  assert.throws(() => rel.decideRestriction(1, gerente, own.id, { approve: true }), /própria proposta/);
  // recusa exige motivo
  assert.equal((await api(`/api/crm/relacionamento/restricoes/${own.id}/decidir`, { user: 1, body: { approve: false } })).status, 400);
  // gerente aprova a do atendente
  const d = await api(`/api/crm/relacionamento/restricoes/${p.body.id}/decidir`, { user: 3, body: { approve: true, note: 'Conferido com o financeiro' } });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.status, 'ativa');
  assert.equal(d.body.decided_by_name, 'U3');
  const alert = rel.restrictionAlert(1, { doc: CPF_B });
  assert.equal(alert.length, 1);
  assert.equal(alert[0].category_label, 'Inadimplência');
  // encerrar: motivo + permissão
  assert.equal((await api(`/api/crm/relacionamento/restricoes/${p.body.id}/encerrar`, { user: 2, body: { reason: 'Pagou tudo' } })).status, 403);
  assert.equal((await api(`/api/crm/relacionamento/restricoes/${p.body.id}/encerrar`, { user: 3, body: { reason: '' } })).status, 400);
  const e = await api(`/api/crm/relacionamento/restricoes/${p.body.id}/encerrar`, { user: 3, body: { reason: 'Dívida quitada em 15/12' } });
  assert.equal(e.body.status, 'encerrada');
  assert.deepEqual(rel.restrictionAlert(1, { customerId: ids.B }), []);
  for (const a of ['crm.restricao_proposta', 'crm.restricao_aprovada', 'crm.restricao_encerrada']) assert.ok(db.prepare('SELECT 1 FROM audit_log WHERE action = ?').get(a), a);
  // permissão só de pessoas
  const { HUMAN_ONLY } = await import('../src/core/permissions.js');
  assert.ok(HUMAN_ONLY.has('crm.restricao.aprovar'));
});

test('isolamento entre empresas', async () => {
  assert.equal((await api(`/api/crm/customers/${ids.A}/relacionamento`, { user: 5 })).status, 404); // 120: outra empresa = 404
  assert.equal((await api(`/api/crm/customers/${ids.A}/restricoes`, { user: 5, body: { category: 'outro', reason: 'Tentativa de outra empresa' } })).status, 404);
  const lst = await api('/api/crm/relacionamento/restricoes', { user: 5 });
  assert.equal(lst.body.list.length, 0);
  const anyR = db.prepare('SELECT id FROM crm_restrictions WHERE company_id = 1 LIMIT 1').pluck().get();
  assert.equal((await api(`/api/crm/relacionamento/restricoes/${anyR}/decidir`, { user: 5, body: { approve: true } })).status, 404);
  const dups = await api('/api/crm/relacionamento/duplicados', { user: 5 });
  assert.equal(dups.body.groups.length, 0);
  assert.equal(rel.restrictionAlert(2, { doc: CPF_B }).length, 0);
});

test('unir cadastros transfere tudo e guarda a cópia do outro em crm_merges', async () => {
  const dupe = crm.createCustomer(1, admin, { name: 'ana cliente', type: 'pf', phone: '65955550000', email: 'ana@exemplo.com' });
  const r = resv(1, 'R-DUP', { customer_id: dupe.id, start: T - 90 * DAY, end: T - 88 * DAY });
  const k = contract(1, 'K-DUP', r, dupe.id);
  db.prepare('UPDATE fleet_fines SET customer_id = ? WHERE id = ?').run(dupe.id, ids.fine1);
  db.prepare('UPDATE invoices SET customer_id = ? WHERE id = ?').run(dupe.id, ids.invLate);
  const g = await api('/api/crm/relacionamento/duplicados', { user: 2 });
  assert.ok(g.body.groups.some((x) => x.kind === 'Mesmo nome' && x.list.map((y) => y.id).includes(dupe.id)));
  const m = await api(`/api/crm/customers/${ids.A}/merge`, { user: 2, body: { from_id: dupe.id } });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal(m.body.email, 'ana@exemplo.com', 'campo vazio completado');
  assert.equal(db.prepare('SELECT customer_id FROM contracts WHERE id = ?').pluck().get(k), ids.A);
  assert.equal(db.prepare('SELECT customer_id FROM fleet_fines WHERE id = ?').pluck().get(ids.fine1), ids.A);
  assert.equal(db.prepare('SELECT customer_id FROM invoices WHERE id = ?').pluck().get(ids.invLate), ids.A);
  const log = await api('/api/crm/relacionamento/mesclagens', { user: 2 });
  const last = log.body.list[0];
  assert.equal(last.from_id, dupe.id);
  assert.equal(last.from_name, 'ana cliente');
  assert.equal(last.moved['contracts.customer_id'], 1);
  assert.equal(last.moved['reservation_requests.customer_id'], 1);
  assert.equal(last.by, 'U2');
  // CPF diferentes nunca se unem
  const m2 = await api(`/api/crm/customers/${ids.A}/merge`, { user: 2, body: { from_id: ids.B } });
  assert.equal(m2.status, 400);
  assert.equal(m2.body.code, 'DOCS_DIFERENTES');
});

test('NPS pela equipe e relatório', async () => {
  assert.equal((await api(`/api/crm/customers/${ids.B}/nps`, { user: 2, body: { score: 11 } })).status, 400);
  const n = await api(`/api/crm/customers/${ids.B}/nps`, { user: 2, body: { score: 4, comment: 'Carro sujo', contract_id: ids.kB1 } });
  assert.equal(n.status, 200, JSON.stringify(n.body));
  assert.equal(n.body.group, 'detrator');
  assert.equal((await api(`/api/crm/customers/${ids.B}/nps`, { user: 2, body: { score: 9, contract_id: ids.kB1 } })).status, 409, 'uma vez por contrato');
  assert.equal((await api(`/api/crm/customers/${ids.B}/nps`, { user: 2, body: { score: 9, contract_id: ids.kA1 } })).status, 400, 'contrato de outro cliente');
  await api(`/api/crm/customers/${ids.O}/nps`, { user: 2, body: { score: 10 } });
  const rep = await api('/api/crm/relacionamento/nps', { user: 2 });
  assert.equal(rep.body.total, 2);
  assert.equal(rep.body.nps, 0); // 1 promotor, 1 detrator
  assert.equal((await api('/api/crm/relacionamento/nps', { user: 5 })).body.total, 0);
});

test('portal: Minhas locações só do próprio cliente, 2ª via, prorrogação e avaliação', async () => {
  for (const p of ['/portal/api/me/locacoes', `/portal/api/me/locacoes/${ids.kA1}/contrato`]) assert.equal((await api(p)).status, 401, p);
  const tA = await login(CPF_A);
  const l = await api('/portal/api/me/locacoes', { token: tA });
  assert.equal(l.status, 200, JSON.stringify(l.body));
  const nums = l.body.list.map((x) => x.number).sort();
  assert.deepEqual(nums, ['K-A1', 'K-A2', 'K-A3', 'K-DUP'], 'inclui o contrato só pelo CPF da reserva e o do cadastro unido; não o de B');
  const k1 = l.body.list.find((x) => x.number === 'K-A1'); const k2 = l.body.list.find((x) => x.number === 'K-A2'); const k3 = l.body.list.find((x) => x.number === 'K-A3');
  assert.equal(k1.can_rate, true); assert.equal(k1.can_extend, false);
  assert.equal(k2.can_rate, false); assert.equal(k2.can_extend, true);
  assert.equal(k3.can_print, false);
  assert.equal(l.body.loyalty.level.name, 'Prata');
  // 2ª via
  const pg = await api(`/portal/api/me/locacoes/${ids.kA1}/contrato`, { token: tA });
  assert.equal(pg.status, 200);
  assert.match(pg.type, /text\/html/);
  assert.match(pg.text, /Contrato K-A1/);
  assert.equal((await api(`/portal/api/me/locacoes/${ids.kB1}/contrato`, { token: tA })).status, 404, 'contrato de outro cliente');
  assert.equal((await api(`/portal/api/me/locacoes/${ids.kA3}/contrato`, { token: tA })).status, 404, 'cancelado');
  // prorrogação: só locação em andamento; vira solicitação para a equipe
  assert.equal((await api(`/portal/api/me/locacoes/${ids.kA1}/prorrogacao`, { token: tA, body: { new_date: '2030-01-10T10:00' } })).status, 400);
  const pr = await api(`/portal/api/me/locacoes/${ids.kA2}/prorrogacao`, { token: tA, body: { new_date: '2030-01-10T10:00', details: 'Preciso de mais 3 dias' } });
  assert.equal(pr.status, 200, JSON.stringify(pr.body));
  const req = db.prepare('SELECT * FROM portal_requests WHERE protocol = ?').get(pr.body.protocol);
  assert.equal(req.type, 'prorrogacao');
  assert.equal(JSON.parse(req.data).contract, 'K-A2');
  assert.equal(db.prepare('SELECT status FROM contracts WHERE id = ?').pluck().get(ids.kA2), 'assinado', 'contrato não muda');
  // avaliação
  assert.equal((await api(`/portal/api/me/locacoes/${ids.kA2}/avaliar`, { token: tA, body: { score: 10 } })).status, 400, 'ainda não devolveu');
  assert.equal((await api(`/portal/api/me/locacoes/${ids.kB1}/avaliar`, { token: tA, body: { score: 10 } })).status, 404);
  const av = await api(`/portal/api/me/locacoes/${ids.kA1}/avaliar`, { token: tA, body: { score: '9', comment: 'Ótimo' } });
  assert.equal(av.status, 200, JSON.stringify(av.body));
  assert.equal((await api(`/portal/api/me/locacoes/${ids.kA1}/avaliar`, { token: tA, body: { score: 9 } })).status, 409);
  const row = db.prepare('SELECT * FROM crm_nps WHERE contract_id = ?').get(ids.kA1);
  assert.equal(row.channel, 'portal');
  assert.equal(row.customer_id, ids.A);
  assert.equal((await api('/portal/api/me/locacoes', { token: tA })).body.list.find((x) => x.number === 'K-A1').rated, 9);
});

test('portal: extrato mensal do proprietário (CSV, sem repasse) só com o perfil', async () => {
  const tO = await login(CNPJ_O);
  assert.equal((await api('/portal/api/me/proprietario/extrato.csv?mes=2026-01', { token: tO })).status, 403, 'sem perfil');
  db.prepare("INSERT INTO portal_profiles (company_id, kind, customer_id, active, created_at, updated_at) VALUES (1, 'proprietario', ?, 1, ?, ?)").run(ids.O, T, T);
  db.prepare('UPDATE fleet_vehicles SET owner_customer_id = ?, owner_since = ? WHERE id = ?').run(ids.O, ymd(T - 365 * DAY), ids.veh);
  assert.equal((await api('/portal/api/me/proprietario/extrato.csv?mes=13-2026', { token: tO })).status, 400);
  const mes = ymd(T).slice(0, 7);
  const r = await api(`/portal/api/me/proprietario/extrato.csv?mes=${mes}`, { token: tO });
  assert.equal(r.status, 200, r.text);
  assert.match(r.type, /text\/csv/);
  assert.match(r.text, /OWN1A23/);
  assert.match(r.text, /Repasse a definir/);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'portal.proprietario_extrato'").get());
  const tB = await login(CPF_B);
  assert.equal((await api(`/portal/api/me/proprietario/extrato.csv?mes=${mes}`, { token: tB })).status, 403, 'outro cliente');
});

test('LGPD: relatório do titular traz restrições e NPS; anonimização apaga o texto', async () => {
  const lgpd = await import('../src/crm/lgpd.js');
  const rep = lgpd.subjectReport(1, admin, ids.B);
  assert.equal(rep.restricoes_internas.length, 1);
  assert.match(rep.restricoes_internas[0].motivo, /Fatura 12/);
  assert.equal(rep.avaliacoes_nps[0].nota, 4);
  assert.match(lgpd.subjectReportHtml(rep), /Restrições internas/);
  crm.anonymizeCustomer(1, admin, ids.B, 'Pedido do titular (teste)');
  const r = db.prepare('SELECT reason FROM crm_restrictions WHERE customer_id = ?').pluck().get(ids.B);
  assert.match(r, /anonimização/);
  assert.equal(db.prepare('SELECT comment FROM crm_nps WHERE customer_id = ?').pluck().get(ids.B), null);
});
