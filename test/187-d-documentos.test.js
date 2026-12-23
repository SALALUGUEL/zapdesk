// Frente 187 (bloco D, src/locavia-187-docs.js): modelos editáveis de carta e e-mail de multa (só gera texto/PDF,
// nunca envia), relatório comparativo por cliente e relatório de medições. Permissão, outra empresa, unidade e Lion.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-187d-'));

let db, D, fc, unA, unB, carA, carB, fineA, fineB;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const frota = U(2, 'agent', 1, '["frota.ver"]');
const editor = U(3, 'agent', 1, '["frota.ver","frota.editar"]');
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.ver","faturamento.ver"]');
const emissor = U(7, 'agent', 1, '["faturamento.ver","faturamento.emitir","financeiro.ver"]');
const lion = { type: 'lion' };
const CPF = '52998224725'; const CNPJ = '11222333000181';
const now = () => Math.floor(Date.now() / 1000);
const code = (fn) => { try { fn(); return 'OK'; } catch (e) { return e.code || e.name; } };
const stat = (fn) => { try { fn(); return 200; } catch (e) { return e.status || (e.name === 'PermissionError' ? 403 : e.code === 'NAO_ENCONTRADO' ? 404 : 400); } };
const count = (sql, ...a) => db.prepare(sql).pluck().get(...a);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  D = await import('../src/locavia-187-docs.js'); fc = await import('../src/faturamento-completo.js');
  const emp = await import('../src/empresas.js');
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [3, 1, 'agent'], [4, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent'], [7, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u187d_${id}`, role, co);
  emp.defaultEntity(1);
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  unA = un('Matriz 187d', 'A87D'); unB = un('Filial 187d', 'B87D');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  const car = (plate, unit) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 1000, 'disponivel', ?, ?, ?)").run(plate, unit, t, t).lastInsertRowid);
  carA = car('DOC1A11', unA); carB = car('DOC2B22', unB);
  const fine = (plate, vid) => Number(db.prepare(`INSERT INTO fleet_fines (company_id, plate, vehicle_id, ait, organ, infraction_date, infraction_time, place, description, amount_cents, indication_due, status, charge, customer_name, doc, created_at, updated_at)
    VALUES (1, ?, ?, 'AIT-9', 'SEMOB', '2027-01-05', '14:30', 'Av. Exemplo, 100', 'Estacionar em local proibido', 19523, '2027-02-04', 'recebida', 'a_definir', 'Cliente Exemplo', ?, ?, ?)`).run(plate, vid, CPF, t, t).lastInsertRowid);
  fineA = fine('DOC1A11', carA); fineB = fine('DOC2B22', carB);
});

test('187.12 modelos de carta e e-mail de multa: padrão de partida, edição, campos e geração sem envio', () => {
  let m = D.fineTemplates(1, frota);
  assert.equal(m.list.length, 0); assert.equal(m.defaults.length, 2, 'sem modelo próprio, aparecem os dois de partida');
  assert.equal(m.can_edit, false);
  assert.equal(stat(() => D.fineTemplates(1, lion)), 403);
  // gerar pelo modelo padrão
  const t0 = D.fineLetter(1, frota, fineA, 'padrao-0');
  assert.match(t0.body, /Cliente Exemplo/); assert.match(t0.body, /DOC1A11/); assert.match(t0.body, /R\$ 195,23/); assert.match(t0.body, /04\/02\/2027/);
  assert.doesNotMatch(t0.body, /\{\{/, 'nenhum campo sobra sem preencher');
  assert.match(t0.note, /Enviar por e-mail/);
  const pdf = D.fineLetter(1, frota, fineA, 'padrao-0', { pdf: true });
  assert.equal(pdf.content.subarray(0, 5).toString(), '%PDF-'); assert.match(pdf.filename, /^multa-doc1a11-/);
  // escopo
  assert.equal(stat(() => D.fineLetter(2, outra, fineA, 'padrao-0')), 404, 'multa de outra empresa');
  assert.equal(stat(() => D.fineLetter(1, restrito, fineB, 'padrao-0')), 404, 'multa de carro de outra unidade');
  assert.equal(stat(() => D.fineLetter(1, restrito, fineA, 'padrao-0')), 200);
  assert.equal(stat(() => D.fineLetter(1, lion, fineA, 'padrao-0')), 403);
  // editar
  const novo = { kind: 'carta', name: 'Carta da casa', subject: 'Multa {{placa}}', body: 'Sr(a). {{cliente}}, multa do carro {{placa}} em {{data_infracao}}. Condutor: {{condutor}}.' };
  assert.equal(stat(() => D.saveFineTemplate(1, frota, null, novo)), 403, 'só quem edita a frota (ou o administrador) altera modelos');
  assert.equal(stat(() => D.saveFineTemplate(1, lion, null, novo)), 403);
  assert.equal(code(() => D.saveFineTemplate(1, editor, null, { ...novo, body: 'Olá {{cliente}}, veja {{senha_do_cliente}} agora mesmo.' })), 'CAMPO_DESCONHECIDO');
  assert.equal(code(() => D.saveFineTemplate(1, editor, null, { ...novo, body: 'curto' })), 'SEM_TEXTO');
  assert.equal(code(() => D.saveFineTemplate(1, editor, null, { ...novo, kind: 'sms' })), 'TIPO_INVALIDO');
  m = D.saveFineTemplate(1, editor, null, novo);
  assert.equal(m.list.length, 1); assert.equal(m.defaults.length, 0, 'com modelo próprio, os de partida saem');
  const id = m.list[0].id;
  assert.equal(stat(() => D.fineLetter(1, frota, fineA, 'padrao-0')), 404);
  const t1 = D.fineLetter(1, frota, fineA, id);
  assert.equal(t1.subject, 'Multa DOC1A11'); assert.match(t1.body, /Condutor: —\./, 'campo sem dado vira traço');
  assert.deepEqual(t1.missing, ['Nome do condutor informado']);
  assert.equal(stat(() => D.saveFineTemplate(2, outra, id, { name: 'x' })), 404, 'modelo de outra empresa');
  assert.equal(stat(() => D.fineLetter(2, outra, fineA, id)), 404);
  D.saveFineTemplate(1, admin, id, { active: false });
  assert.equal(code(() => D.fineLetter(1, frota, fineA, id)), 'MODELO_INATIVO');
  assert.ok(count("SELECT COUNT(*) FROM audit_log WHERE action = 'frota.multa_carta_gerada'") >= 3, 'cada geração fica na auditoria');
});

test('187.13 comparativo por cliente e relatório de medições', () => {
  const draft = (doc, name, valor, plate) => fc.createDraft(1, emissor, { customer_doc: doc, customer_name: name, plate, items: [{ category: 'locacao', description: 'Diárias', qty: 1, unit: valor }] });
  const emit = (doc, name, valor, dia, plate = 'DOC1A11') => {
    const d = draft(doc, name, valor, plate); const inv = fc.emitDraft(1, emissor, d.id);
    db.prepare('UPDATE invoices SET issue_date = ? WHERE id = ?').run(dia, inv.invoice?.id ?? inv.invoice_id ?? inv.id);
    return inv;
  };
  emit(CPF, 'Cliente A', '100,00', '2027-01-10'); emit(CPF, 'Cliente A', '50,00', '2027-01-20'); emit(CPF, 'Cliente A', '300,00', '2027-02-10');
  emit(CNPJ, 'Empresa B', '1000,00', '2027-02-15', 'DOC2B22');
  const f = { from: '2027-01-01', to: '2027-01-31', from2: '2027-02-01', to2: '2027-02-28' };
  const r = D.customerComparative(1, emissor, f);
  const a = r.rows.find((x) => x.doc === CPF); const b = r.rows.find((x) => x.doc === CNPJ);
  assert.deepEqual([a.n1, a.total1_cents, a.n2, a.total2_cents, a.diff_cents, a.diff_pct], [2, 15000, 1, 30000, 15000, 100]);
  assert.deepEqual([b.n1, b.total1_cents, b.n2, b.total2_cents, b.diff_pct], [0, 0, 1, 100000, null]);
  assert.equal(r.totals.total2_cents, 130000);
  assert.equal(D.customerComparative(1, restrito, f).rows.some((x) => x.doc === CNPJ), false, 'fatura de carro de outra unidade não entra para o restrito');
  assert.equal(D.customerComparative(2, outra, f).rows.length, 0, 'outra empresa não vê nada');
  assert.equal(stat(() => D.customerComparative(1, frota, f)), 403);
  assert.equal(stat(() => D.customerComparative(1, lion, f)), 403);
  assert.equal(code(() => D.customerComparative(1, emissor, { ...f, to: '2026-01-01' })), 'PERIODO_INVALIDO');
  assert.equal(code(() => D.customerComparative(1, emissor, { from: '2027-01-01', to: '2027-01-31' })), 'DATA_INVALIDA');
  const csv = D.customerComparativeFile(1, emissor, f);
  assert.match(csv.content, /Cliente A/); assert.match(csv.content, /150,00/);
  assert.equal(D.customerComparativeFile(1, emissor, { ...f, format: 'pdf' }).content.subarray(0, 5).toString(), '%PDF-');
  // medições
  const d1 = draft(CPF, 'Cliente A', '700,00', 'DOC1A11'); const d2 = draft(CNPJ, 'Empresa B', '900,00', 'DOC2B22'); const d3 = draft(CPF, 'Cliente A', '80,00', 'DOC1A11');
  fc.generateMeasurement(1, emissor, d1.id); fc.decideMeasurement(1, emissor, d1.id, true);
  fc.generateMeasurement(1, emissor, d2.id); fc.decideMeasurement(1, emissor, d2.id, false, 'Cliente pediu revisão');
  fc.generateMeasurement(1, emissor, d3.id);
  // 211 (P-189d): o dia é o de Cuiabá (UTC-4), como o sistema grava — em 31/12 depois das 20h o dia em UTC já é do ano seguinte e a medição ficava fora do período
  const hoje = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10); const p = { from: '2000-01-01', to: '2002-01-01' };
  const per = { from: hoje.slice(0, 4) + '-01-01', to: (Number(hoje.slice(0, 4)) + 1) + '-01-01' };
  assert.equal(D.measurements(1, emissor, p).rows.length, 0, 'fora do período');
  const m = D.measurements(1, emissor, per);
  assert.equal(m.rows.length, 3);
  assert.deepEqual([m.totals.aprovada, m.totals.reprovada, m.totals.gerada], [{ n: 1, total_cents: 70000 }, { n: 1, total_cents: 90000 }, { n: 1, total_cents: 8000 }]);
  assert.equal(m.rows.find((x) => x.status === 'reprovada').reason, 'Cliente pediu revisão');
  assert.equal(D.measurements(1, emissor, { ...per, status: 'aprovada' }).rows.length, 1);
  assert.equal(D.measurements(1, emissor, { ...per, doc: CNPJ }).rows.length, 1);
  assert.equal(D.measurements(1, restrito, per).rows.length, 2, 'medição de carro de outra unidade fica fora');
  assert.equal(D.measurements(2, outra, per).rows.length, 0);
  assert.equal(stat(() => D.measurements(1, frota, per)), 403);
  assert.equal(stat(() => D.measurements(1, lion, per)), 403);
  assert.match(D.measurementsFile(1, emissor, per).content, /Aprovada pelo cliente/);
  assert.equal(D.measurementsFile(1, emissor, { ...per, format: 'pdf' }).content.subarray(0, 5).toString(), '%PDF-');
});
