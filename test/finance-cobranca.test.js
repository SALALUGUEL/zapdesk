// SAL FINANCE — cobrança (migração 088): encargos configuráveis (sem padrão, limite de 2% do CDC para CPF),
// acordos com parcelamento (proposta → aprovação humana → parcelas; cancelar reabre; quebra gera saldo),
// régua de cobrança (etapas por dia/canal, uma vez só, histórico, pausa, substitui os lembretes antigos),
// aging, permissões (Lion nunca; quem não pode recebe 403), restrito às unidades e isolamento entre empresas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-cobranca-'));
let db, c, fin, perms, avisos, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const editor = U(2, 'agent', 1, '["financeiro.ver","financeiro.editar"]');
const leitor = U(3, 'agent', 1, '["financeiro.ver"]');
const negociador = U(4, 'agent', 1, '["financeiro.ver","financeiro.editar","financeiro.negociar"]');
const outra = U(5, 'admin', 2);
const CPF = '52998224725';
const CPF2 = '11144477735';
const CNPJ = '11222333000181';
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n, from = today()) => new Date(Date.parse(`${from}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const entry = (cid, actor, extra = {}) => fin.createEntry(cid, actor, { audience: 'cliente', doc: CPF, description: 'Locação', amount: '1000', due_date: day(-10), ...extra });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  c = await import('../src/cobranca.js');
  fin = await import('../src/financeiro.js');
  perms = await import('../src/core/permissions.js');
  avisos = await import('../src/avisos.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, co);
  const t = Math.floor(Date.now() / 1000);
  db.prepare('INSERT INTO customers (company_id, name, phone, email, doc, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)').run('Maria Souza', '5565999990000', 'maria@example.com', CPF, t, t);
  const express = (await import('express')).default;
  const { cobrancaRouter } = await import('../src/cobranca-routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: editor.user, 3: leitor.user, 4: negociador.user, 5: outra.user, 6: { id: 6, name: 'U6', role: 'agent', company_id: 1, permissions: '["financeiro.ver","financeiro.editar","financeiro.negociar"]' } };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/cobranca', cobrancaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });

test('permissões: financeiro.negociar só para pessoas; o Lion nunca', () => {
  assert.ok(perms.PERMISSIONS['financeiro.negociar']);
  assert.ok(perms.HUMAN_ONLY.has('financeiro.negociar'));
  assert.equal(perms.can({ type: 'lion' }, 'financeiro.negociar'), false);
  assert.equal(perms.can(editor, 'financeiro.negociar'), false);
  assert.equal(perms.can(negociador, 'financeiro.negociar'), true);
  assert.equal(perms.can(admin, 'financeiro.negociar'), true);
});

test('encargos: sem configuração nada é calculado; exige a fonte; multa limitada a 2% para CPF (CDC art. 52 § 1º)', () => {
  const e = entry(1, editor);
  assert.equal(c.lateRules(1).configured, false);
  assert.equal(c.encargosOf(1, fin.getEntry(1, e.id), today()).encargos_cents, 0);
  assert.throws(() => c.saveLateRules(1, negociador, { multa_pct: '2', juros_mes_pct: '1' }), /de onde vêm/);
  assert.throws(() => c.saveLateRules(1, negociador, { multa_pct: '200', fonte: 'x' }), /percentual inválido/);
  const r = c.saveLateRules(1, negociador, { multa_pct: '10', juros_mes_pct: '1,5', carencia_dias: 2, fonte: 'Contrato de teste, cláusula 9ª' });
  assert.equal(r.multa_pct, 10); assert.equal(r.juros_mes_pct, 1.5); assert.ok(r.aviso_cdc);
  // CPF: multa 2% de 1000 = 20; juros 1,5% a.m. × 10/30 dias = 5
  const pf = c.encargosOf(1, fin.getEntry(1, e.id), today());
  assert.equal(pf.dias_atraso, 10); assert.equal(pf.multa_cents, 2000); assert.equal(pf.juros_cents, 500); assert.equal(pf.atualizado_cents, 102500);
  // CNPJ: multa do contrato (10%)
  const pj = fin.createEntry(1, editor, { audience: 'cliente', doc: CNPJ, description: 'Frota', amount: '1000', due_date: day(-10) });
  assert.equal(c.encargosOf(1, fin.getEntry(1, pj.id), today()).multa_cents, 10000);
  // dentro da carência: zero
  const rec = fin.createEntry(1, editor, { audience: 'cliente', doc: CNPJ, description: 'Frota 2', amount: '1000', due_date: day(-2) });
  assert.equal(c.encargosOf(1, fin.getEntry(1, rec.id), today()).encargos_cents, 0);
  fin.updateEntry(1, editor, pj.id, { status: 'cancelado' }); fin.updateEntry(1, editor, rec.id, { status: 'cancelado' }); fin.updateEntry(1, editor, e.id, { status: 'cancelado' });
  c.saveLateRules(1, negociador, { multa_pct: '', juros_mes_pct: '', fonte: '' });
});

test('parcelamento: parcelas iguais, centavos na última, fim de mês respeitado', () => {
  const s = c.schedule(100000, 3, '2027-01-31');
  assert.deepEqual(s.map((p) => p.amount_cents), [33333, 33333, 33334]);
  assert.deepEqual(s.map((p) => p.due_date), ['2027-01-31', '2027-02-28', '2027-03-31']);
});

test('acordo: proposta → aprovação humana cria parcelas e cancela as originais marcadas; quitação automática', async () => {
  const a1 = entry(1, editor, { description: 'Locação março', amount: '600' });
  const a2 = entry(1, editor, { description: 'Avaria', amount: '400', due_date: day(-40) });
  const outroDoc = entry(1, editor, { doc: CPF2 });
  assert.throws(() => c.simulate(1, { entry_ids: [a1.id, outroDoc.id], parcelas: 2, first_due: day(5) }), /mesmo CPF/);
  assert.throws(() => c.simulate(1, { entry_ids: [a1.id], parcelas: 0, first_due: day(5) }), /parcelas/);
  assert.throws(() => c.simulate(1, { entry_ids: [a1.id], parcelas: 2, first_due: day(-1) }), /passado/);
  // editor propõe pela API; leitor não
  assert.equal((await call(3, '/api/cobranca/acordos', { method: 'POST', body: { entry_ids: [a1.id, a2.id], parcelas: 3, first_due: day(5) } })).status, 403);
  const res = await call(2, '/api/cobranca/acordos', { method: 'POST', body: { entry_ids: [a1.id, a2.id], desconto: '100', entrada: '150', parcelas: 3, first_due: day(30), notes: 'cliente pediu' } });
  assert.equal(res.status, 200);
  const p = await res.json();
  assert.equal(p.status, 'proposta'); assert.match(p.number, /^AC-\d{4}-0001$/);
  assert.equal(p.total_cents, 90000); assert.equal(p.installments.length, 4);
  assert.equal(p.installments.reduce((s, i) => s + i.amount_cents, 0), 90000);
  // a mesma cobrança não entra em duas propostas
  assert.throws(() => c.proposeAgreement(1, editor, { entry_ids: [a1.id], parcelas: 1, first_due: day(5) }), /já está na proposta/);
  // editor não aprova (403); negociador aprova
  assert.equal((await call(2, `/api/cobranca/acordos/${p.id}/aprovar`, { method: 'POST' })).status, 403);
  const ok = await (await call(4, `/api/cobranca/acordos/${p.id}/aprovar`, { method: 'POST' })).json();
  assert.equal(ok.status, 'ativo');
  for (const id of [a1.id, a2.id]) { const e = fin.getEntry(1, id); assert.equal(e.status, 'cancelado'); assert.equal(e.agreement_id, p.id); assert.match(e.notes, /Renegociado no acordo/); }
  const parc = db.prepare("SELECT * FROM fin_entries WHERE source = 'acordo' AND agreement_id = ? ORDER BY due_date").all(p.id);
  assert.equal(parc.length, 4); assert.ok(parc.every((x) => x.status === 'aberto' && x.doc === CPF));
  assert.match(parc[0].description, /entrada/); assert.match(parc[3].description, /parcela 3\/3/);
  // cancelar com parcela paga é recusado; quitação de todas → quitado
  fin.updateEntry(1, editor, parc[0].id, { status: 'pago' });
  assert.throws(() => c.cancelAgreement(1, negociador, p.id, 'desistiu'), /QUEBRA/);
  for (const x of parc.slice(1)) fin.updateEntry(1, editor, x.id, { status: 'pago' });
  assert.equal(c.getAgreement(1, p.id).status, 'quitado');
  const termo = await (await call(3, `/api/cobranca/acordos/${p.id}`)).json();
  assert.match(termo.termo, /Soma total a pagar/);
  // fatura e parcela de outro acordo não entram
  const fat = entry(1, editor, { source: 'faturamento', source_ref: 'f-1' });
  assert.throws(() => c.simulate(1, { entry_ids: [fat.id], parcelas: 1, first_due: day(5) }), /fatura/);
  fin.updateEntry(1, editor, fat.id, { status: 'cancelado' }); fin.updateEntry(1, editor, outroDoc.id, { status: 'cancelado' });
});

test('acordo: cancelar sem pagamento reabre as originais; quebra gera cobrança do saldo', () => {
  const e1 = entry(1, editor, { description: 'Mensalidade' });
  const a = c.approveAgreement(1, negociador, c.proposeAgreement(1, editor, { entry_ids: [e1.id], parcelas: 2, first_due: day(10) }).id);
  assert.throws(() => c.cancelAgreement(1, negociador, a.id, ''), /motivo/);
  const can = c.cancelAgreement(1, negociador, a.id, 'cliente pagou à vista');
  assert.equal(can.status, 'cancelado');
  assert.equal(fin.getEntry(1, e1.id).status, 'aberto');
  assert.ok(can.installments.every((p) => p.entry_status === 'cancelado'));
  // quebra
  const b = c.approveAgreement(1, negociador, c.proposeAgreement(1, editor, { entry_ids: [e1.id], parcelas: 4, first_due: day(10) }).id);
  fin.updateEntry(1, editor, b.installments[0].fin_entry_id, { status: 'pago' });
  const q = c.breakAgreement(1, negociador, b.id, 'parou de pagar');
  assert.equal(q.status, 'quebrado');
  const saldo = fin.getEntry(1, q.saldo_entry_id);
  assert.equal(saldo.amount_cents, 100000 - b.installments[0].amount_cents);
  assert.equal(saldo.source, 'acordo_saldo'); assert.equal(saldo.status, 'aberto');
  fin.updateEntry(1, editor, saldo.id, { status: 'cancelado' });
});

test('aprovação recusada se a cobrança mudou depois da proposta', () => {
  const e = entry(1, editor);
  const p = c.proposeAgreement(1, editor, { entry_ids: [e.id], parcelas: 1, first_due: day(3) });
  fin.updateEntry(1, editor, e.id, { status: 'pago' });
  assert.throws(() => c.approveAgreement(1, negociador, p.id), /não está mais em aberto/);
  assert.equal(c.getAgreement(1, p.id).status, 'proposta');
  c.cancelAgreement(1, editor, p.id, 'pago antes');
});

test('régua: etapas sugeridas, envio uma vez por etapa, histórico, pausa e e-mail; desliga os lembretes antigos', async () => {
  assert.throws(() => c.saveDunningConfig(1, negociador, { enabled: true }), /ao menos uma etapa/);
  const cfg = c.createSuggested(1, negociador);
  assert.deepEqual(cfg.steps.map((s) => s.offset_days), [-3, 0, 3, 10]);
  c.createSuggested(1, negociador); // não duplica
  assert.equal(c.dunningConfig(1).steps.length, 4);
  assert.throws(() => c.createStep(1, negociador, { offset_days: 3, channel: 'whatsapp', message: 'x' }), /Já existe/);
  c.createStep(1, negociador, { offset_days: 3, channel: 'email', subject: 'Cobrança {descricao}', message: 'Olá {nome}, {descricao} venceu em {data}.' });
  const vence = entry(1, editor, { description: 'Diária', amount: '250', due_date: day(3), pix_code: 'PIXCODE' });
  const venceu = entry(1, editor, { description: 'Franquia', amount: '500', due_date: day(-3) });
  const pausada = entry(1, editor, { description: 'Pausada', amount: '50', due_date: day(-3) });
  c.setPaused(1, editor, pausada.id, true);
  c.saveDunningConfig(1, negociador, { enabled: true, hour_start: 6, hour_end: 22 });
  const prev = c.dueSteps(1);
  assert.ok(prev.some((p) => p.entry.id === vence.id && p.step.offset_days === -3 && /PIXCODE/.test(p.body) && /Maria/.test(p.body)));
  assert.ok(prev.some((p) => p.entry.id === venceu.id && p.step.offset_days === 3));
  assert.ok(!prev.some((p) => p.entry.id === pausada.id));
  const sent = [], mails = [];
  const deps = {
    whatsapp: { connected: () => true, check: async (ph) => `${ph}@s.whatsapp.net`, optedOut: () => false, send: async (jid, text) => sent.push({ jid, text }) },
    mail: { configured: () => true, send: async (m) => mails.push(m) },
  };
  const r1 = await c.runRegua({ deps, force: true });
  assert.ok(r1.enviados >= 3);
  assert.ok(sent.some((m) => /Diária/.test(m.text)));
  assert.ok(mails.some((m) => m.to === 'maria@example.com' && /Franquia/.test(m.subject) && !/\*/.test(m.text)));
  const r2 = await c.runRegua({ deps, force: true });
  assert.equal(r2.enviados, 0, 'cada etapa vai uma vez só');
  const h = c.history(1, { entry_id: venceu.id });
  assert.equal(h.length, 2); assert.ok(h.every((x) => x.status === 'enviado'));
  // WhatsApp desconectado: registra "pulado" com o motivo
  const nova = entry(1, editor, { description: 'Outra diária', amount: '90', due_date: day(0) });
  await c.runRegua({ deps: { ...deps, whatsapp: { connected: () => false } }, force: true });
  assert.equal(c.history(1, { entry_id: nova.id })[0].status, 'pulado');
  // lembretes antigos dos Avisos não saem com a régua ligada
  const pend = await avisos.pending({ day: today() });
  assert.ok(!pend.some((p) => p.kind.startsWith('cobranca_')));
  // configurar a régua: só quem negocia
  assert.equal((await call(2, '/api/cobranca/regua', { method: 'PUT', body: { enabled: false } })).status, 403);
  assert.equal((await call(4, '/api/cobranca/regua', { method: 'PUT', body: { enabled: false } })).status, 200);
  for (const x of [vence, venceu, pausada, nova]) fin.updateEntry(1, editor, x.id, { status: 'cancelado' });
});

test('aging: faixas por cliente, totais e CSV', async () => {
  const xs = [entry(1, editor, { amount: '100', due_date: day(5) }), entry(1, editor, { amount: '200', due_date: day(-15) }), entry(1, editor, { amount: '300', due_date: day(-75) }),
    entry(1, editor, { doc: CPF2, amount: '400', due_date: day(-200) })];
  const a = c.aging(1, {});
  const m = a.list.find((g) => g.doc === CPF);
  assert.equal(m.a_vencer, 10000); assert.equal(m.d1_30, 20000); assert.equal(m.d61_90, 30000); assert.equal(m.total, 60000);
  assert.equal(a.list.find((g) => g.doc === CPF2).d180, 40000);
  assert.equal(a.totals.total, 100000); assert.equal(a.vencido_cents, 90000);
  const csv = await (await call(3, '/api/cobranca/aging.csv')).text();
  assert.match(csv, /Mais de 180 dias/); assert.match(csv, /TOTAL/);
  for (const x of xs) fin.updateEntry(1, editor, x.id, { status: 'cancelado' });
});

test('isolamento entre empresas e acesso: outra empresa não vê nem aprova; sem financeiro.ver = 403', async () => {
  const e = entry(1, editor);
  const p = c.proposeAgreement(1, editor, { entry_ids: [e.id], parcelas: 1, first_due: day(3) });
  assert.equal((await call(5, `/api/cobranca/acordos/${p.id}`)).status, 404);
  assert.equal((await call(5, `/api/cobranca/acordos/${p.id}/aprovar`, { method: 'POST' })).status, 404);
  assert.ok(!(await (await call(5, '/api/cobranca/acordos')).json()).list.some((x) => x.id === p.id));
  assert.equal((await (await call(5, '/api/cobranca/aging')).json()).totals.total, 0);
  assert.throws(() => c.simulate(2, { entry_ids: [e.id], parcelas: 1, first_due: day(3) }), /não encontrado/);
  assert.equal(c.dunningConfig(2).steps.length, 0);
  // negociadores: só administrador
  assert.equal((await call(4, '/api/cobranca/negociadores')).status, 403);
  const l = await (await call(1, '/api/cobranca/negociadores/3', { method: 'PUT', body: { on: true } })).json();
  assert.ok(l.list.find((u) => u.id === 3).negociar);
  assert.equal((await call(1, '/api/cobranca/negociadores/5', { method: 'PUT', body: { on: true } })).status, 404);
  c.setNegotiator(1, admin, 3, false);
  c.cancelAgreement(1, editor, p.id, 'teste');
});

test('régua de outra empresa não usa o WhatsApp da empresa principal', async () => {
  c.saveDunningConfig(1, negociador, { enabled: false });
  fin.createEntry(2, outra, { audience: 'cliente', doc: CPF, description: 'Locação B', amount: '100', due_date: day(0) });
  c.createStep(2, outra, { offset_days: 0, channel: 'whatsapp', message: 'Oi {nome}' });
  c.saveDunningConfig(2, outra, { enabled: true });
  const sent = [];
  await c.runRegua({ deps: { whatsapp: { connected: () => true, check: async (x) => x, send: async (j, t) => sent.push(t) } }, force: true });
  assert.equal(sent.length, 0);
  const h = c.history(2);
  assert.equal(h[0].status, 'pulado'); assert.match(h[0].error, /empresa principal/);
  assert.equal(c.history(1).filter((x) => x.company_id === 2).length, 0);
});

test('restrito às suas unidades: só o aging (das unidades dele); acordos e régua = 403', async () => {
  const cols = db.prepare('PRAGMA table_info(units)').all().map((x) => x.name);
  const t = Math.floor(Date.now() / 1000);
  const vals = { company_id: 1, name: 'Unidade Centro', active: 1, ...(cols.includes('created_at') ? { created_at: t } : {}), ...(cols.includes('updated_at') ? { updated_at: t } : {}) };
  const unit = Number(db.prepare(`INSERT INTO units (${Object.keys(vals).join(', ')}) VALUES (${Object.keys(vals).map(() => '?').join(', ')})`).run(...Object.values(vals)).lastInsertRowid);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, ?)').run(t);
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unit);
  const dele = entry(1, admin, { amount: '70', unit_id: unit });
  const fora = entry(1, admin, { amount: '30' });
  assert.equal((await call(6, '/api/cobranca/acordos')).status, 403);
  assert.equal((await call(6, '/api/cobranca/regua')).status, 403);
  assert.equal((await call(6, '/api/cobranca/acordos', { method: 'POST', body: { entry_ids: [dele.id], parcelas: 1, first_due: day(3) } })).status, 403);
  const a = await (await call(6, '/api/cobranca/aging')).json();
  assert.equal(a.totals.total, 7000);
  fin.updateEntry(1, admin, dele.id, { status: 'cancelado' }); fin.updateEntry(1, admin, fora.id, { status: 'cancelado' });
});
