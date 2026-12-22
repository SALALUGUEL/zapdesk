// Frente 187 (bloco A, src/locavia-187.js): anexos da multa, replicar taxa do veículo, requisição em PDF, canal de
// venda do vendedor, observação no contrato emitido e forma de pagamento no encerramento. Em todos: permissão,
// outra empresa, unidade e Lion fora; nada gera conta nem cobrança.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-187a-'));

let db, L, FC, CP, CRM, unA, unB, carA, carB, carA2, carOutra, fineA, fineB, taxType, cust, ctrA, ctrB, closA, closB, resA, resB;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["frota.editar","contratos.emitir","locacoes.fechar","compras.solicitar"]');
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const code = (fn) => { try { fn(); return 'OK'; } catch (e) { return e.code || e.name; } };
const stat = (fn) => { try { fn(); return 200; } catch (e) { return e.status || (e.name === 'PermissionError' ? 403 : e.code === 'NAO_ENCONTRADO' ? 404 : 400); } };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')]);
const count = (sql, ...a) => db.prepare(sql).pluck().get(...a);

const car = (plate, { unit = null, company = 1 } = {}) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, unit_id, created_at, updated_at) VALUES (?, ?, 'Fiat', 'Mobi', 1000, 'disponivel', ?, ?, ?)").run(company, plate, unit, now(), now()).lastInsertRowid);
const fineOf = (plate, vid, customer = null) => Number(db.prepare("INSERT INTO fleet_fines (company_id, plate, vehicle_id, ait, organ, infraction_date, code, status, charge, customer_id, created_at, updated_at) VALUES (1, ?, ?, 'A1', 'SEMOB', '2027-01-05', '745-50', 'aberta', 'definir', ?, ?, ?)").run(plate, vid, customer, now(), now()).lastInsertRowid);
function resv(c, unit, company = 1) {
  const t = now();
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, customer_phone, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, unit_id)
    VALUES (?, ?, 'aprovada', ?, '52998224725', '65999990000', '{}', '{}', 'h', 51000, 'user', ?, ?, ?, ?, ?)`).run(company, c, `Cliente ${c}`, t, t, t, t + 86400, unit).lastInsertRowid);
}
const contract = (number, rid, customer = null, company = 1) => Number(db.prepare(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, customer_id, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
  VALUES (?, ?, ?, 1, 'h', ?, 1, 'emitido', '{}', '<p>Texto congelado</p>', 'abc', 51000, 1, ?, ?)`).run(company, number, rid, customer, now(), now()).lastInsertRowid);
const closingOf = (rid, net, company = 1) => Number(db.prepare(`INSERT INTO rent_closings (company_id, reservation_id, returned_at, days_contracted, days_charged, lines_json, charges_cents, credits_cents, net_cents, sha256, closed_by, closed_at)
  VALUES (?, ?, ?, 2, 2, '[]', ?, 0, ?, 'x', 1, ?)`).run(company, rid, now(), net, net, now()).lastInsertRowid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  L = await import('../src/locavia-187.js');
  FC = await import('../src/frota/cadastro-locavia.js');
  CP = await import('../src/compras.js');
  CRM = await import('../src/crm/customers.js');
  const t = now();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [2, 1, 'agent'], [5, 2, 'admin'], [6, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u187_${id}`, role, co);
  const un = (nome, cod) => Number(db.prepare('INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?)').run(nome, cod, t, t).lastInsertRowid);
  unA = un('Matriz 187', 'A187'); unB = un('Filial 187', 'B187');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (6, ?)').run(unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();
  cust = Number(db.prepare("INSERT INTO customers (company_id, type, name, doc, stage, consent_marketing, created_at, updated_at, owner_id) VALUES (1, 'pf', 'Maria 187', '11144477735', 'cliente', 0, ?, ?, 2)").run(t, t).lastInsertRowid);
  carA = car('LXA1A11', { unit: unA }); carA2 = car('LXA2A22', { unit: unA }); carB = car('LXB2B22', { unit: unB }); carOutra = car('LXX9X99', { company: 2 });
  fineA = fineOf('LXA1A11', carA, cust); fineB = fineOf('LXB2B22', carB);
  taxType = FC.saveTaxType(1, admin, null, { name: 'IPVA 187', kind: 'ipva' }).id;
  resA = resv('R187A', unA); resB = resv('R187B', unB);
  ctrA = contract('CT-187-A', resA, cust); ctrB = contract('CT-187-B', resB);
  closA = closingOf(resA, 30000); closB = closingOf(resB, 10000);
});

test('187.1 anexos da multa: tipo do arquivo, permissão, unidade, outra empresa, Lion e retirada com motivo', () => {
  const file = { buffer: PDF, originalname: 'auto.pdf' };
  assert.equal(stat(() => L.addFineFile(1, atendente, fineA, file, { doc_kind: 'auto' })), 403, 'quem só vê a frota não anexa');
  assert.equal(stat(() => L.addFineFile(1, lion, fineA, file, { doc_kind: 'auto' })), 403);
  assert.equal(code(() => L.addFineFile(1, admin, fineA, { buffer: Buffer.from('MZ\x90\x00 programa'), originalname: 'x.exe' }, { doc_kind: 'auto' })), 'TIPO_ARQUIVO');
  assert.equal(code(() => L.addFineFile(1, admin, fineA, file, { doc_kind: 'nao_existe' })), 'VALOR_INVALIDO');
  const r = L.addFineFile(1, admin, fineA, file, { doc_kind: 'auto' });
  assert.equal(r.files.length, 1); assert.equal(r.files[0].doc_kind_label, 'Auto de infração');
  assert.equal(L.fineFiles(1, atendente, fineA).files.length, 1, 'quem vê a frota vê o anexo');
  assert.ok(L.readFineFile(1, atendente, fineA, r.files[0].id).buffer.equals(PDF));
  const guardado = fs.readdirSync(path.join(process.env.DATA_DIR, 'patrimonio-170'));
  assert.equal(guardado.length, 1); assert.ok(!fs.readFileSync(path.join(process.env.DATA_DIR, 'patrimonio-170', guardado[0])).includes('%PDF'), 'arquivo guardado cifrado');
  assert.equal(stat(() => L.fineFiles(2, outra, fineA)), 404);
  assert.equal(stat(() => L.readFineFile(2, outra, fineA, r.files[0].id)), 404);
  assert.equal(stat(() => L.addFineFile(1, restrito, fineB, file, { doc_kind: 'auto' })), 404, 'multa de carro de outra unidade');
  assert.equal(stat(() => L.readFineFile(1, admin, fineB, r.files[0].id)), 404, 'anexo não sai por outra multa');
  assert.equal(code(() => L.removeFineFile(1, admin, fineA, r.files[0].id, {})), 'SEM_MOTIVO');
  assert.equal(L.removeFineFile(1, admin, fineA, r.files[0].id, { reason: 'arquivo errado' }).files.length, 0);
  assert.equal(count("SELECT COUNT(*) FROM p170_files WHERE kind = 'multa'"), 1, 'o registro fica');
});

test('187.1 LGPD: anonimizar o cliente apaga do disco os anexos das multas dele', () => {
  L.addFineFile(1, admin, fineA, { buffer: PDF, originalname: 'notificacao.pdf' }, { doc_kind: 'notificacao' });
  const antes = fs.readdirSync(path.join(process.env.DATA_DIR, 'patrimonio-170')).length;
  for (const hook of CRM.anonymizeHooks) hook(1, cust);
  assert.equal(fs.readdirSync(path.join(process.env.DATA_DIR, 'patrimonio-170')).length, antes - 2, 'os dois arquivos da multa do cliente saíram do disco');
  assert.equal(L.fineFiles(1, admin, fineA).files.length, 0);
});

test('187.2 replicar taxa: outro exercício e outras placas, sem conta a pagar e sem taxa em dobro', () => {
  const src = FC.createTax(1, admin, { vehicle_id: carA, issue_date: '2027-01-10', exercise_year: 2027, values: [{ type_id: taxType, amount: '1.200,00', due_date: '2027-02-28', supplier_name: 'SEFAZ MT' }] });
  assert.equal(stat(() => L.replicateTax(1, atendente, src.id, { exercise_year: 2028 })), 403);
  assert.equal(stat(() => L.replicateTax(1, lion, src.id, { exercise_year: 2028 })), 403);
  assert.equal(stat(() => L.replicateTax(2, outra, src.id, { exercise_year: 2028 })), 404);
  assert.equal(code(() => L.replicateTax(1, admin, src.id, { exercise_year: 2027 })), 'MESMA_TAXA');
  const r = L.replicateTax(1, admin, src.id, { exercise_year: 2028 });
  assert.equal(r.created.length, 1); assert.equal(r.created[0].plate, 'LXA1A11'); assert.equal(r.created[0].total_cents, 120000);
  const novo = FC.taxDetail(1, admin, r.created[0].id);
  assert.equal(novo.values[0].due_date, '2028-02-28', 'vencimento anda com o exercício');
  assert.equal(novo.values[0].status, 'pendente'); assert.equal(novo.values[0].fin_entry_id, null, 'cópia não gera conta a pagar');
  assert.equal(code(() => L.replicateTax(1, admin, src.id, { exercise_year: 2028 })), 'JA_EXISTE', 'sem taxa em dobro no mesmo exercício');
  const lote = L.replicateTax(1, admin, src.id, { exercise_year: 2027, vehicle_ids: [carA2, carB] });
  assert.deepEqual(lote.created.map((c) => c.plate), ['LXA2A22', 'LXB2B22']);
  assert.equal(stat(() => L.replicateTax(1, restrito, src.id, { exercise_year: 2029, vehicle_ids: [carB] })), 404, 'restrito não replica para carro de outra unidade');
  assert.equal(count('SELECT COUNT(*) FROM fleet_taxes WHERE exercise_year = 2029'), 0, 'falhou: nada foi criado');
  assert.equal(stat(() => L.replicateTax(1, admin, src.id, { exercise_year: 2029, vehicle_ids: [carOutra] })), 404);
  assert.equal(count("SELECT COUNT(*) FROM fin_entries WHERE company_id = 1"), 0, 'nenhuma conta a pagar nasceu da replicação');
});

test('187.3 requisição de compra em PDF antes de virar pedido', () => {
  const p = CP.createPurchase(1, admin, { title: 'Pneus para a frota', unit_id: unB, items: [{ description: 'Pneu 175/65 R14', qty: 4, unit: '350,00' }] });
  const out = L.requisitionPdf(1, admin, p.id);
  assert.equal(out.filename, 'rq-00001.pdf'); assert.ok(out.content.subarray(0, 5).toString() === '%PDF-');
  assert.equal(p.status, 'aberta', 'a requisição continua aberta: imprimir não muda nada');
  assert.equal(stat(() => L.requisitionPdf(2, outra, p.id)), 404);
  assert.equal(stat(() => L.requisitionPdf(1, atendente, p.id)), 403, 'sem permissão de compras');
  assert.equal(stat(() => L.requisitionPdf(1, restrito, p.id)), 404, 'requisição de outra unidade');
  assert.equal(stat(() => L.requisitionPdf(1, lion, p.id)), 403);
});

test('187.4 vendedores: canal de venda cadastrado pela empresa e carteira', async () => {
  const L186 = await import('../src/locavia-186.js');
  const canal = L186.saveLookup(1, admin, 'canal_venda', null, { name: 'Loja Cuiabá' });
  assert.equal(stat(() => L.setSellerChannel(1, atendente, 2, { channel_id: canal.id })), 403);
  assert.equal(stat(() => L.setSellerChannel(1, lion, 2, { channel_id: canal.id })), 403);
  assert.equal(stat(() => L.setSellerChannel(1, admin, 5, { channel_id: canal.id })), 404, 'usuário de outra empresa');
  assert.equal(code(() => L.setSellerChannel(1, admin, 2, { channel_id: 99999 })), 'OPCAO_INVALIDA');
  assert.equal(L.setSellerChannel(1, admin, 2, { channel_id: canal.id }).channel_name, 'Loja Cuiabá');
  db.prepare("INSERT INTO p170_vehicle_sales (company_id, number, status, customer_doc, customer_name, sale_date, seller_user_id, created_by, created_at, updated_at) VALUES (1, 1, 'aprovada', '52998224725', 'Comprador', '2027-02-01', 2, 1, 0, 0)").run();
  db.prepare('INSERT INTO p170_vehicle_sale_items (sale_id, vehicle_id, value_cents) VALUES (1, ?, 4500000)').run(carB);
  db.prepare('UPDATE customers SET owner_id = 2 WHERE id = ?').run(cust); // os ganchos de LGPD do teste anterior mexem no cadastro
  db.prepare("UPDATE contracts SET status = 'emitido' WHERE id = ?").run(ctrA);
  const r = L.sellers(1, admin, { user_id: 2 });
  const v = r.list.find((x) => x.id === 2);
  assert.equal(v.channel_name, 'Loja Cuiabá'); assert.equal(v.clientes, 1); assert.equal(v.contratos, 1); assert.equal(v.seminovos, 1); assert.equal(v.seminovos_cents, 4500000);
  assert.equal(r.detail.sales[0].plates, 'LXB2B22');
  assert.equal(L.sellers(1, U(7, 'agent', 1, '["crm.ver","-frota.ver"]')).list.find((x) => x.id === 2).seminovos, null, 'sem ver a frota, os seminovos não aparecem');
  assert.equal(L.sellers(1, restrito).list.find((x) => x.id === 2).seminovos, 0, 'venda de carro de outra unidade não entra');
  assert.equal(L.sellers(2, outra).list.some((x) => x.id === 2), false);
  assert.equal(stat(() => L.sellers(1, lion)), 403);
});

test('187.5 observação no contrato emitido: não altera texto nem valor; autor, retirada e LGPD', () => {
  const antes = db.prepare('SELECT html, sha256, total_cents, status FROM contracts WHERE id = ?').get(ctrA);
  assert.equal(stat(() => L.addContractNote(1, atendente, ctrA, { body: 'Cliente pediu cadeirinha' })), 403, 'quem só vê contratos não anota');
  assert.equal(stat(() => L.addContractNote(1, lion, ctrA, { body: 'x y z' })), 403);
  assert.equal(code(() => L.addContractNote(1, admin, ctrA, { body: ' ' })), 'SEM_TEXTO');
  const r = L.addContractNote(1, restrito, 'ct-187-a', { body: 'Cliente pediu cadeirinha' });
  assert.equal(r.notes.length, 1); assert.equal(r.notes[0].author, 'U6');
  assert.deepEqual(db.prepare('SELECT html, sha256, total_cents, status FROM contracts WHERE id = ?').get(ctrA), antes, 'contrato congelado intacto');
  assert.equal(L.contractNotes(1, atendente, ctrA).notes.length, 1);
  assert.equal(stat(() => L.contractNotes(2, outra, ctrA)), 404);
  assert.equal(stat(() => L.addContractNote(1, restrito, ctrB, { body: 'outra unidade' })), 404);
  const outro = U(8, 'agent', 1, '["contratos.emitir"]');
  assert.equal(stat(() => L.removeContractNote(1, outro, ctrA, r.notes[0].id, { reason: 'engano' })), 403, 'só o autor ou o administrador retira');
  assert.equal(code(() => L.removeContractNote(1, restrito, ctrA, r.notes[0].id, {})), 'SEM_MOTIVO');
  assert.ok(L.removeContractNote(1, restrito, ctrA, r.notes[0].id, { reason: 'engano' }).notes[0].removed_at);
  L.addContractNote(1, admin, ctrA, { body: 'Telefone novo 65 99999-0000' });
  for (const hook of CRM.anonymizeHooks) hook(1, cust);
  assert.equal(count('SELECT COUNT(*) FROM lv187_contract_notes WHERE contract_id = ? AND body IS NOT NULL', ctrA), 0, 'texto apagado na anonimização');
});

test('187.6 forma de pagamento no encerramento: só registro, sem cobrança nem baixa', () => {
  const fin = count('SELECT COUNT(*) FROM fin_entries');
  assert.equal(stat(() => L.setClosingPayment(1, atendente, closA, { payments: [{ method: 'pix', amount: '300,00' }] })), 403);
  assert.equal(stat(() => L.setClosingPayment(1, lion, closA, { payments: [{ method: 'pix', amount: '300,00' }] })), 403);
  assert.equal(code(() => L.setClosingPayment(1, admin, closA, { payments: [{ method: 'bitcoin', amount: '300,00' }] })), 'VALOR_INVALIDO');
  assert.equal(code(() => L.setClosingPayment(1, admin, closA, { payments: [{ method: 'pix', amount: '300,01' }] })), 'SOMA_MAIOR');
  const r = L.setClosingPayment(1, restrito, closA, { payments: [{ method: 'pix', amount: '200,00' }, { method: 'cartao', amount: '100,00', note: '2x' }] });
  assert.equal(r.informed_cents, 30000); assert.equal(r.payments.length, 2);
  assert.equal(L.setClosingPayment(1, admin, closA, { payments: [{ method: 'dinheiro', amount: 300 }] }).payments.length, 1, 'a lista nova substitui a anterior');
  assert.equal(count('SELECT COUNT(*) FROM lv187_closing_payments WHERE closing_id = ?', closA), 3, 'o histórico fica');
  assert.equal(count('SELECT COUNT(*) FROM fin_entries'), fin, 'nenhuma conta criada nem baixada');
  assert.equal(stat(() => L.setClosingPayment(1, restrito, closB, { payments: [] })), 404, 'fechamento de outra unidade');
  assert.equal(stat(() => L.closingPayment(2, outra, closA)), 404);
  assert.equal(L.closingsWithPayment(1, restrito).length, 1);
  assert.match(L.closingsWithPayment(1, admin).find((c) => c.id === closA).payments, /Dinheiro R\$ 300,00/);
  db.prepare("UPDATE rent_closings SET status = 'cancelado' WHERE id = ?").run(closB);
  assert.equal(code(() => L.setClosingPayment(1, admin, closB, { payments: [] })), 'SITUACAO_INVALIDA');
});
