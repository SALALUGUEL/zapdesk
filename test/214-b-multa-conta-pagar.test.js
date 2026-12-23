// Frente 214 — P-211a: multa já cobrada do cliente → caminho de tela para gerar o RASCUNHO da conta a pagar ao órgão
// (lista em Faturamento › Rascunhos e medições e botão na ficha da multa). Rascunho; pessoa confirma; o Lion não gera
// nem confirma. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-214b-'));
let db, fat, integ;
const U = (id, role, permissions = [], cid = 1) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id: cid, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const LION = { type: 'lion', id: 'lion' };
const t = Math.floor(Date.now() / 1000);
let n = 0;
function multa(cid, charge, { rascunho = null, pagaPeloCliente = false } = {}) {
  n += 1;
  const id = Number(db.prepare(`INSERT INTO fleet_fines (company_id, plate, ait, organ, infraction_date, amount_cents, charge, created_at, updated_at)
    VALUES (?, ?, ?, 'DETRAN-MT', '2026-12-05', 13016, ?, ?, ?)`).run(cid, `TST4B${String(10 + n)}`, `AIT-214-${n}`, charge, t, t).lastInsertRowid);
  if (pagaPeloCliente) db.prepare('INSERT INTO fine_billing (fine_id, company_id, paid_by_customer, updated_at) VALUES (?, ?, 1, ?)').run(id, cid, t);
  if (rascunho) db.prepare('INSERT INTO fine_payable_drafts (company_id, fine_id, organ_name, amount_cents, status, created_at) VALUES (?, ?, ?, 13016, ?, ?)').run(cid, id, 'DETRAN-MT', rascunho, t);
  return id;
}
const alerta = (cid = 1) => integ.verificarIntegridade(cid, admin).itens.find((i) => i.key === 'multa_repassada_sem_conta_pagar');
const ids = (r) => r.list.map((x) => x.id).sort((a, b) => a - b);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  fat = await import('../src/faturamento-completo.js');
  integ = await import('../src/core/integridade.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, created_at) VALUES (2, 'Outra Locadora', ?)").run(t);
  for (const [id, role] of [[1, 'admin'], [2, 'agent'], [3, 'agent'], [4, 'agent']]) db.prepare('INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, ?, ?, 1)').run(id, `U${id}`, `u214b${id}`, 'x', role);
});
after(() => { try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('P-211a: a lista traz exatamente as multas do alerta de integridade (cobradas, sem conta confirmada, não pagas pelo cliente)', () => {
  const semNada = multa(1, 'cobrada');
  const comRascunho = multa(1, 'cobrada', { rascunho: 'rascunho' });
  const descartado = multa(1, 'recebida', { rascunho: 'descartada' });
  multa(1, 'cobrada', { rascunho: 'confirmada' });
  multa(1, 'cobrada', { pagaPeloCliente: true });
  multa(1, 'cobrar'); multa(1, 'a_definir');
  const deFora = multa(2, 'cobrada');
  const r = fat.listFinesWithoutPayable(1, admin);
  assert.deepEqual(ids(r), [semNada, comRascunho, descartado]);
  assert.deepEqual([...alerta().exemplos].sort((a, b) => a - b), ids(r), 'a mesma conta do alerta');
  assert.equal(r.list.find((x) => x.id === comRascunho).rascunho_id > 0, true, 'a que já tem rascunho vem marcada');
  assert.equal(r.list.find((x) => x.id === semNada).rascunho_id, null);
  assert.ok(!ids(r).includes(deFora), 'multa de outra empresa não aparece');
  assert.deepEqual(ids(fat.listFinesWithoutPayable(1, admin, { multa: semNada })), [semNada], 'filtro de uma multa (ficha da Frota)');
  assert.deepEqual(ids(fat.listFinesWithoutPayable(1, admin, { multa: deFora })), [], 'multa de outra empresa pelo filtro: nada');
  assert.equal(r.can_draft, true);
});

test('P-211a: gerar o rascunho a partir da multa cobrada não lança nada no Financeiro; só a confirmação da pessoa lança', () => {
  const alvo = fat.listFinesWithoutPayable(1, admin).list.find((x) => !x.rascunho_id).id;
  const contasAntes = db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get();
  const d = fat.createFinePayable(1, admin, alvo, {});
  assert.equal(d.status, 'rascunho');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), contasAntes, 'rascunho não é conta a pagar');
  assert.ok(alerta().exemplos.includes(alvo), 'com rascunho parado o alerta continua');
  assert.equal(fat.listFinesWithoutPayable(1, admin, { multa: alvo }).list[0].rascunho_id, d.id);
  assert.throws(() => fat.createFinePayable(1, admin, alvo, {}), (e) => e.status === 409, 'segundo rascunho da mesma multa é recusado');
  // confirmação: pessoa com financeiro.editar e CNPJ do órgão
  assert.throws(() => fat.confirmFinePayable(1, admin, d.id, {}), /CNPJ do órgão/);
  const ok = fat.confirmFinePayable(1, admin, d.id, { organ_doc: '11222333000181' });
  assert.equal(ok.status, 'confirmada');
  assert.equal(db.prepare('SELECT COUNT(*) FROM fin_entries').pluck().get(), contasAntes + 1);
  assert.ok(!alerta().exemplos.includes(alvo), 'confirmada: sai do alerta');
  assert.deepEqual(ids(fat.listFinesWithoutPayable(1, admin, { multa: alvo })), [], 'e sai da lista');
});

test('P-211a: permissões — ver exige faturamento.ver; gerar exige faturamento.emitir; confirmar exige financeiro.editar; o Lion não faz nada disso', () => {
  const semNada = multa(1, 'cobrada');
  const semAcesso = U(2, 'agent', []);
  const soVe = U(3, 'agent', ['faturamento.ver']);
  const prepara = U(4, 'agent', ['faturamento.ver', 'faturamento.emitir']);
  const negado = (fn) => assert.throws(fn, (e) => e.name === 'PermissionError' || e.status === 403);
  negado(() => fat.listFinesWithoutPayable(1, semAcesso));
  const r = fat.listFinesWithoutPayable(1, soVe);
  assert.ok(ids(r).includes(semNada));
  assert.equal(r.can_draft, false); assert.equal(r.can_fin, false);
  negado(() => fat.createFinePayable(1, soVe, semNada, {}));
  negado(() => fat.listFinesWithoutPayable(1, LION));
  negado(() => fat.createFinePayable(1, LION, semNada, {}));
  const d = fat.createFinePayable(1, prepara, semNada, {});
  assert.equal(d.status, 'rascunho');
  negado(() => fat.confirmFinePayable(1, prepara, d.id, { organ_doc: '11222333000181' })); // prepara fatura, mas não lança no Financeiro
  negado(() => fat.confirmFinePayable(1, LION, d.id, { organ_doc: '11222333000181' }));
  assert.equal(db.prepare('SELECT status FROM fine_payable_drafts WHERE id = ?').pluck().get(d.id), 'rascunho');
  // empresa 2 não gera rascunho de multa da empresa 1
  assert.throws(() => fat.createFinePayable(2, U(9, 'admin', [], 2), semNada, {}), (e) => e.status === 404 || /não encontrada/.test(e.message));
});

test('P-211a: a tela tem os dois caminhos (quadro em Rascunhos e medições e botão na ficha da multa) e o alerta diz onde clicar', () => {
  const tela = fs.readFileSync(path.resolve('public/faturamento-completo.js'), 'utf8');
  assert.match(tela, /id="fcSemConta"/);
  assert.match(tela, /multas-sem-conta-pagar/);
  assert.match(tela, /data-fc-semconta/);
  const ficha = fs.readFileSync(path.resolve('public/frente-214.js'), 'utf8');
  assert.match(ficha, /window\.fmFichaAfter = async/);
  assert.match(ficha, /Gerar rascunho da conta a pagar ao órgão/);
  assert.match(ficha, /multas\/\$\{x\.id\}\/conta-pagar/);
  const a = alerta();
  assert.match(a.onde, /Multas já cobradas do cliente sem conta a pagar ao órgão/);
  assert.match(a.onde, /Gerar rascunho/);
});
