// Frente 169 — paridade com o LOCAVIA: cadastro completo do veículo, movimentação com data e hora, restrição e
// autorização de saída, taxas do veículo (conta a pagar só por pessoa), cadastro completo de pessoas e condutores,
// situação do cliente (bloqueio por padrão, desbloqueio só do administrador — decisão do dono em 21/12/2026), em débito
// automático, análise de crédito, Tarifas Acordo com prioridade na cotação, pessoas e papéis no contrato, contrato de
// balcão, taxa administrativa (padrão 20%) e desconto por alçada (base 10%). Também: permissões (403), isolamento
// entre empresas (404) e o Lion de fora das operações humanas. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f169-'));

let db, f, cad, crm, pes, rac, cat, res, ct, fech, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const gerente = U(2, 'agent', 1, '["frota.editar","reservas.aprovar","contratos.emitir","credito.analisar","precos.acordos","frota.taxas.pagar","financeiro.ver","compras.gerenciar"]');
const atendente = U(3); // permissões padrão: crm.ver/crm.editar/reservas.criar/frota.ver
const comercial = U(4, 'agent', 1, '["precos.acordos","reservas.aprovar","contratos.emitir"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const T0 = Math.floor(Date.UTC(2027, 2, 10, 13) / 1000);
const DAY = 86400;
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let modelId, model2Id, catId, cust, cust2, vehId, entity2;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  f = await import('../src/frota/store.js');
  cad = await import('../src/frota/cadastro-locavia.js');
  crm = await import('../src/crm/customers.js');
  pes = await import('../src/crm/pessoas-locavia.js');
  rac = await import('../src/rent/rac-locavia.js');
  cat = await import('../src/lion/catalog.js');
  res = await import('../src/lion/reservations.js');
  ct = await import('../src/contracts/store.js');
  fech = await import('../src/rent/fechamento.js');
  const emp = await import('../src/empresas.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `f169u${id}`, c);
  db.prepare("UPDATE users SET perm_profile = 'Comercial' WHERE id = 4").run();
  catId = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  modelId = cat.saveModel(1, null, { category_id: catId, brand: 'Fiat', model: 'Mobi', year: 2025, market_value_cents: 7000000, daily_cents: 15000, units: 50 });
  model2Id = cat.saveModel(1, null, { category_id: catId, brand: 'Renault', model: 'Kwid', year: 2025, market_value_cents: 6500000, daily_cents: 14000, units: 50 });
  cat.saveKmPrices(1, catId, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 7000 });
  cust = crm.createCustomer(1, atendente, { name: 'Cliente Locavia', doc: '52998224725', phone: '65999990001', street: 'Rua A', number: '1', city: 'Cuiabá', state: 'MT', cnh_number: '01234567890', cnh_expires: '2031-01-01' });
  cust2 = crm.createCustomer(2, outra, { name: 'Cliente Outra', doc: '11144477735' });
  entity2 = emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '06990590000123', endereco: 'Rua Y, 2' }).id;

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: gerente.user, 3: atendente.user, 4: comercial.user, 5: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/crm', pes.pessoasRouter({ auth }));
  app.use('/api/rent', rac.racRouter({ auth }));
  app.use('/api/frota', cad.cadastroFrotaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server?.close());
const call = (user, url, method = 'GET', body) => fetch(base + url, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'x-user': String(user), ...(body ? { 'content-type': 'application/json' } : {}) } });
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ?').all(action);
const newRequest = (extra = {}) => res.createRequest(1, atendente, { customer_id: cust.id, customer_name: cust.name, customer_doc: cust.doc, model_id: modelId, start_at: T0, end_at: T0 + 2 * DAY, km_package: '300', ...extra });

// ===================================================================== frota
test('veículo: campos do LOCAVIA entram pelo cadastro de sempre e voltam na ficha; validação e empresa de posse da mesma empresa', () => {
  const v = f.createVehicle(1, admin, { plate: 'LOC1A69', brand: 'Fiat', model: 'Mobi', category: 'Popular', mva: 'MVA-77', classification: 'Leve', model_year: 2025, fuel_type: 'flex',
    crv_number: '123456789', manufacture_date: '2024-11-20', doors: 4, passengers: 5, plate_city: 'Cuiabá', plate_state: 'mt', yard: 'Pátio 1', fuel_level: 8,
    owner_situation: 'alienado', lien_holder: 'Banco X', purchase_invoice: 'NF 999', asset_number: 'IMOB-1', serial_items: 'Ar, direção', accessories: 'Engate',
    sale_forecast_date: '2027-12-01', sale_forecast: '55.000,00', sale_ad_url: 'https://exemplo.com/anuncio', depreciation_monthly: '800,00' });
  vehId = v.id;
  const d = f.vehicleDetail(1, v.id);
  assert.equal(d.mva, 'MVA-77');
  assert.equal(d.plate_state, 'MT');
  assert.equal(d.fuel_type, 'flex');
  assert.equal(d.owner_situation, 'alienado');
  assert.equal(d.sale_forecast_cents, 5500000);
  assert.equal(d.depreciation_monthly_cents, 80000);
  assert.equal(d.model_year, 2025);
  f.updateVehicle(1, admin, v.id, { brand: 'Fiat', model: 'Mobi Like' });
  assert.equal(f.vehicleDetail(1, v.id).mva, 'MVA-77', 'atualizar sem os campos novos não apaga nada');
  assert.throws(() => f.updateVehicle(1, admin, v.id, { fuel_type: 'plutonio' }), /combustível/);
  assert.throws(() => f.updateVehicle(1, admin, v.id, { owner_entity_id: entity2 }), /Empresa de posse/, 'CNPJ de outra empresa não serve');
  assert.throws(() => f.updateVehicle(1, admin, v.id, { sale_ad_url: 'javascript:alert(1)' }), /https/);
});

test('movimentação com DATA E HORA: saída e devolução gravam hora e combustível e viram linhas de entrada/saída', () => {
  assert.throws(() => f.startUse(1, admin, vehId, { kind: 'locacao', customer_name: 'Fulano', start_time: '25:10' }), /Hora/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM fleet_uses WHERE vehicle_id = ?').pluck().get(vehId), 0, 'hora inválida não deixa saída pela metade');
  f.startUse(1, admin, vehId, { kind: 'locacao', customer_name: 'Fulano', start_time: '08:30', fuel_out: 6, km_out: 1000 });
  const u = db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? ORDER BY id DESC').get(vehId);
  assert.equal(u.start_time, '08:30');
  assert.equal(u.fuel_out, 6);
  assert.equal(u.exit_reason, 'locacao');
  assert.throws(() => f.endUse(1, admin, u.id, { km_in: 1200, return_time: '7h' }), /Hora/);
  assert.equal(db.prepare('SELECT returned_at FROM fleet_uses WHERE id = ?').pluck().get(u.id), null, 'devolução com hora inválida não fecha o uso');
  f.endUse(1, admin, u.id, { km_in: 1200, return_time: '18:05', fuel_in: 3 });
  const mv = cad.listMovements(1, admin, { vehicle_id: vehId });
  const saida = mv.find((m) => m.kind === 'saida'); const entrada = mv.find((m) => m.kind === 'entrada');
  assert.equal(saida.at_time, '08:30');
  assert.equal(saida.status_before, 'disponivel');
  assert.equal(saida.status_after, 'locado');
  assert.equal(entrada.at_time, '18:05');
  assert.equal(entrada.fuel_level, 3);
  assert.equal(entrada.status_after, 'disponivel');
  assert.equal(f.vehicleDetail(1, vehId).fuel_level, 3, 'nível atual do carro acompanha a devolução');
});

test('restrição bloqueia a saída para locação; autorização de saída libera e fica "usada"; Lion não autoriza', () => {
  f.updateVehicle(1, admin, vehId, { restriction: 'oficina', restriction_reason: 'Funilaria' });
  assert.throws(() => f.startUse(1, admin, vehId, { kind: 'locacao', customer_name: 'Beltrano' }), (e) => e.code === 'VEICULO_RESTRITO');
  assert.throws(() => cad.createExitAuth(1, lion, { vehicle_id: vehId, reason: 'manutencao', destination: 'Oficina' }), /Lion nunca/);
  const a = cad.createExitAuth(1, gerente, { vehicle_id: vehId, reason: 'manutencao', destination: 'Oficina do Zé', driver_name: 'Motorista' });
  f.startUse(1, admin, vehId, { kind: 'uso_interno', exit_auth_id: a.id, start_time: '09:00' });
  assert.equal(db.prepare('SELECT status FROM fleet_exit_auths WHERE id = ?').pluck().get(a.id), 'usada');
  const u = db.prepare('SELECT * FROM fleet_uses WHERE vehicle_id = ? ORDER BY id DESC').get(vehId);
  assert.equal(u.exit_reason, 'manutencao');
  assert.equal(u.destination, 'Oficina do Zé');
  f.endUse(1, admin, u.id, { return_time: '17:00' });
  f.updateVehicle(1, admin, vehId, { restriction: '' });
});

test('taxas do veículo: conta a pagar só por pessoa com permissão; estorno cancela a conta em aberto', () => {
  const tipo = cad.saveTaxType(1, admin, null, { name: 'IPVA', kind: 'ipva', doc_pattern: 'IPVA {exercicio} {placa}' });
  const tax = cad.createTax(1, gerente, { vehicle_id: vehId, issue_date: '2027-01-05', exercise_year: 2027,
    values: [{ type_id: tipo.id, supplier_name: 'SEFAZ-MT', supplier_doc: '03507415000144', amount: '1.234,56', due_date: addDays(today(), 10) }] });
  const val = tax.values[0];
  assert.equal(val.amount_cents, 123456);
  assert.throws(() => cad.generatePayables(1, lion, { ids: [val.id] }), /Lion nunca/);
  assert.throws(() => cad.generatePayables(1, atendente, { ids: [val.id] }), (e) => e.status === 403);
  const g = cad.generatePayables(1, gerente, { ids: [val.id] });
  const fe = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(g.generated[0].fin_entry_id);
  assert.equal(fe.audience, 'fornecedor');
  assert.equal(fe.amount_cents, 123456);
  assert.equal(fe.source, 'frota_taxa');
  assert.equal(fe.ref, 'IPVA 2027 LOC1A69');
  assert.throws(() => cad.generatePayables(1, gerente, { ids: [val.id] }), /já tem conta a pagar/);
  cad.reversePayable(1, gerente, val.id, 'lançado errado');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(fe.id), 'cancelado');
  assert.equal(db.prepare('SELECT status FROM fleet_tax_values WHERE id = ?').pluck().get(val.id), 'estornado');
  assert.ok(audits('frota.taxa_conta_pagar').length >= 1);
});

// ===================================================================== pessoas
test('cliente: campos do LOCAVIA entram pelo cadastro de sempre; atualizar sem os campos não apaga; tabelas da mesma empresa', () => {
  const grupo = pes.saveAux(1, atendente, null, { kind: 'grupo_economico', name: 'Grupo Alfa' });
  const area = pes.saveAux(1, atendente, null, { kind: 'area_atuacao', name: 'Transporte' });
  const g2 = pes.saveAux(2, outra, null, { kind: 'grupo_economico', name: 'Grupo da outra' });
  const c = crm.updateCustomer(1, atendente, cust.id, { rg: '1234567', rg_issuer: 'SSP/MT', rg_issue_date: '2010-05-01', gender: 'feminino', marital_status: 'casado',
    state_registration: 'ISENTO', nationality: 'Brasileira', business_area_id: area.id, economic_group_id: grupo.id, default_risk: 'baixa', passport: 'BR123', foreigner: false });
  assert.equal(c.rg, '1234567');
  assert.equal(c.gender, 'feminino');
  // 182 (decisão delegada de 22/12/2026, P-181c): débito automático e dias de atraso só com crm.desbloquear (administrador), com motivo
  const cAdm = crm.updateCustomer(1, admin, cust.id, { auto_debt: true, debt_days: 5, debt_reason: 'regra combinada com o cliente' });
  assert.equal(cAdm.auto_debt, 1);
  assert.equal(cAdm.debt_days, 5);
  const c2 = crm.updateCustomer(1, atendente, cust.id, { notes: 'só a observação' });
  assert.equal(c2.rg, '1234567', 'campo ausente no pedido continua como estava');
  assert.equal(c2.economic_group_id, grupo.id);
  assert.throws(() => crm.updateCustomer(1, atendente, cust.id, { gender: 'x' }), /Sexo/);
  assert.throws(() => crm.updateCustomer(1, atendente, cust.id, { economic_group_id: g2.id }), /Grupo econômico/, 'item de tabela de outra empresa não serve');
  assert.throws(() => pes.saveAux(1, atendente, null, { kind: 'motivo_bloqueio', name: 'Inadimplência' }), (e) => e.status === 403, 'motivo de bloqueio exige análise de crédito');
  pes.saveAddress(1, atendente, null, { customer_id: cust.id, kind: 'cobranca', street: 'Av. B', number: '2', city: 'Cuiabá', state: 'MT' });
  pes.saveContact(1, atendente, null, { customer_id: cust.id, name: 'Financeiro', email: 'fin@exemplo.com', phone: '65999990002' });
  const d = pes.personDetail(1, cust.id);
  assert.equal(d.addresses.length, 1);
  assert.equal(d.contacts.length, 1);
  assert.equal(d.economic_group, 'Grupo Alfa');
  assert.throws(() => pes.saveAddress(1, atendente, null, { customer_id: cust2.id, street: 'X' }), (e) => e.code === 'NAO_ENCONTRADO');
});

test('condutores: CNH completa no condutor do cliente; condutor que não é cliente; gerar condutor, cliente e fornecedor', () => {
  const did = crm.saveDriver(1, cust.id, null, { name: 'Condutor Um', cpf: '39053344705', cnh_number: '987654321', cnh_category: 'B', cnh_expires: '2030-05-05',
    mother_name: 'Maria', father_name: 'José', doc_city: 'Cuiabá', doc_state: 'MT', cnh_register_number: '25874163', cnh_security_number: '254444444412356', cnh_issuer_state: 'MT',
    cnh_first_license: '2001-06-15', cnh_issue_date: '2024-01-25', cnh_notes: 'EAR' });
  const d = db.prepare('SELECT * FROM customer_drivers WHERE id = ?').get(did);
  assert.equal(d.cnh_register_number, '25874163');
  assert.equal(d.cnh_first_license, '2001-06-15');
  assert.equal(d.mother_name, 'Maria');
  assert.throws(() => crm.saveDriver(1, cust.id, null, { name: 'Ruim', cnh_issue_date: 'ontem' }), /emissão da CNH/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM customer_drivers WHERE name = 'Ruim'").pluck().get(), 0, 'erro desfaz o condutor inteiro');
  const g = pes.generateDriverFromCustomer(1, atendente, cust.id);
  assert.ok(g.driver_id);
  assert.ok(g.cnh_faltando.includes('nº do registro'), 'lista os dados da CNH que faltam');
  assert.throws(() => pes.generateDriverFromCustomer(1, atendente, cust.id), /já está/);
  const av = pes.saveCondutor(1, atendente, null, { name: 'Avulso Sem Cliente', cpf: '15350946056', cnh_number: '111', email: 'av@exemplo.com' });
  assert.equal(av.customer_id, null);
  assert.ok(pes.listCondutores(1).some((x) => x.origem === 'avulso' && x.name === 'Avulso Sem Cliente'));
  const gc = pes.generateCustomerFromDriver(1, atendente, 'avulso', av.id);
  assert.equal(crm.getCustomer(1, gc.customer_id).doc, '15350946056');
  assert.equal(pes.condutorDetail(1, av.id).customer_id, gc.customer_id);
  assert.throws(() => pes.condutorDetail(2, av.id), (e) => e.code === 'NAO_ENCONTRADO');
  const sup = pes.generateSupplierFromCustomer(1, gerente, cust.id);
  assert.equal(db.prepare('SELECT status FROM suppliers WHERE id = ?').pluck().get(sup.supplier_id), 'em_analise');
  assert.throws(() => pes.generateSupplierFromCustomer(1, lion, cust.id), /Lion nunca/);
});

test('situação (decisão do dono 21/12/2026): bloqueado não tem reserva aprovada nem contrato; só o administrador desbloqueia', () => {
  assert.equal(pes.blockMode(1), 'bloqueio', 'bloqueio é o padrão');
  assert.throws(() => pes.setSituation(1, lion, cust.id, { situation: 'aprovado' }), /Lion nunca/);
  assert.throws(() => pes.setSituation(1, atendente, cust.id, { situation: 'aprovado' }), (e) => e.status === 403);
  const motivo = pes.saveAux(1, gerente, null, { kind: 'motivo_bloqueio', name: 'Inadimplência' });
  assert.throws(() => pes.setSituation(1, gerente, cust.id, { situation: 'bloqueado' }), /motivo/);
  assert.throws(() => pes.setSituation(1, gerente, cust.id, { situation: 'bloqueado', block_reason_id: motivo.id }), /motivo \(mín/);
  pes.setSituation(1, gerente, cust.id, { situation: 'bloqueado', block_reason_id: motivo.id, reason: 'deve 3 meses' });
  const r = newRequest();
  assert.throws(() => res.decide(1, gerente, r.id, 'aprovar', 'conferido'), (e) => e.code === 'CLIENTE_BLOQUEADO');
  assert.equal(res.getRequest(1, r.id).status, 'solicitada', 'nada muda no pedido');
  assert.throws(() => pes.setSituation(1, gerente, cust.id, { situation: 'aprovado', reason: 'pagou tudo' }), (e) => e.status === 403, 'quem analisa crédito não desbloqueia');
  assert.throws(() => pes.setSituation(1, admin, cust.id, { situation: 'aprovado' }), /motivo/);
  pes.setSituation(1, admin, cust.id, { situation: 'aprovado', reason: 'pagou tudo' });
  assert.equal(audits('crm.cliente_desbloqueado').length, 1);
  res.decide(1, gerente, r.id, 'aprovar', 'conferido');
  // bloqueado DEPOIS de aprovada: o contrato não sai
  pes.setSituation(1, gerente, cust.id, { situation: 'bloqueado', block_reason_id: motivo.id, reason: 'cheque devolvido' });
  assert.ok(ct.precheck(1, r.id).blockers.some((b) => /BLOQUEADO: Inadimplência/.test(b)));
  assert.throws(() => ct.issueContract(1, gerente, r.id, { override_reason: 'tentando emitir' }), /BLOQUEADO/);
  // a empresa pode trocar para "só avisar" (só o administrador)
  assert.throws(() => pes.setBlockMode(1, gerente, 'aviso'), /administrador/);
  pes.setBlockMode(1, admin, 'aviso');
  const p = ct.precheck(1, r.id);
  assert.ok(!p.blockers.some((b) => /BLOQUEADO/.test(b)));
  assert.ok(p.avisos_cliente.some((a) => /BLOQUEADO/.test(a.message)));
  pes.setBlockMode(1, admin, 'bloqueio');
  pes.setSituation(1, admin, cust.id, { situation: 'aprovado', reason: 'acerto feito' });
});

test('em débito automático: ligado para todos por padrão; vencida além da tolerância bloqueia; pagar NÃO desbloqueia sozinho', () => {
  const t = Math.floor(Date.now() / 1000);
  const fin = Number(db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, customer_id, description, amount_cents, due_date, status, source, created_at, updated_at)
    VALUES (1, 'cliente', ?, 'Cliente Locavia', ?, 'Locação', 50000, ?, 'aberto', 'manual', ?, ?)`).run(cust.doc, cust.id, addDays(today(), -3), t, t).lastInsertRowid);
  pes.sweepDebts(1);
  assert.equal(crm.getCustomer(1, cust.id).situation, 'aprovado', 'atraso de 3 dias, tolerância do cliente 5: ainda não');
  db.prepare('UPDATE fin_entries SET due_date = ? WHERE id = ?').run(addDays(today(), -10), fin);
  const r = newRequest({ start_at: T0 + 40 * DAY, end_at: T0 + 41 * DAY });
  assert.throws(() => res.decide(1, gerente, r.id, 'aprovar', 'conferido'), (e) => e.code === 'CLIENTE_BLOQUEADO', 'a aprovação confere o atraso na hora');
  let c = crm.getCustomer(1, cust.id);
  assert.equal(c.situation, 'em_debito');
  assert.equal(c.debt_auto_set, 1);
  assert.ok(audits('crm.em_debito_automatico').length >= 1);
  db.prepare("UPDATE fin_entries SET status = 'pago' WHERE id = ?").run(fin);
  pes.sweepDebts(1);
  c = crm.getCustomer(1, cust.id);
  assert.equal(c.situation, 'em_debito', 'só o administrador desbloqueia');
  assert.equal(pes.personDetail(1, cust.id).cobrancas_vencidas, 0, 'a ficha mostra que não há mais atraso');
  pes.setSituation(1, admin, cust.id, { situation: 'aprovado', reason: 'regularizado' });
  // cliente sem a opção marcada segue o padrão da empresa (ligado, 3 dias)
  const novo = crm.createCustomer(1, atendente, { name: 'Sem Opção', doc: '86288366757' });
  db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, customer_id, description, amount_cents, due_date, status, source, created_at, updated_at)
    VALUES (1, 'cliente', ?, 'Sem Opção', NULL, 'Multa', 10000, ?, 'aberto', 'manual', ?, ?)`).run(novo.doc, addDays(today(), -4), t, t);
  pes.sweepDebts(1);
  assert.equal(crm.getCustomer(1, novo.id).situation, 'em_debito', 'achado pelo CPF da cobrança');
  crm.updateCustomer(1, atendente, novo.id, { notes: "x" }); // atualizar não mexe na situação
  assert.equal(crm.getCustomer(1, novo.id).situation, 'em_debito');
  assert.throws(() => pes.setBlockConfig(1, gerente, { debito_dias: 10 }), /administrador/);
  assert.equal(pes.setBlockConfig(1, admin, { debito_dias: 10 }).debito_dias, 10);
});

test('análise de crédito: registro manual com resultado, limite e validade; Lion e quem não tem permissão ficam de fora', () => {
  assert.throws(() => pes.addCreditAnalysis(1, lion, cust.id, { result: 'aprovado' }), /Lion nunca/);
  assert.throws(() => pes.addCreditAnalysis(1, atendente, cust.id, { result: 'aprovado' }), (e) => e.status === 403);
  const r = pes.addCreditAnalysis(1, gerente, cust.id, { result: 'aprovado', limit: '20.000,00', valid_until: addDays(today(), 365), source: 'Consulta manual' }); // 189: validade relativa (era '2027-12-31' fixo: a partir de 01/01/2028 a análise era recusada e o teste falhava)
  assert.equal(r.analyses[0].limit_cents, 2000000);
  assert.equal(crm.getCustomer(1, cust.id).credit_limit_cents, 2000000);
  assert.throws(() => pes.addCreditAnalysis(1, gerente, cust2.id, { result: 'aprovado' }), (e) => e.code === 'NAO_ENCONTRADO');
});

// ===================================================================== RAC
test('Tarifas Acordo: prioridade sobre a diária de balcão, por cliente, modelo/categoria e vigência; sem cliente = como sempre', () => {
  const input = (extra = {}) => ({ model_id: modelId, start_at: T0, end_at: T0 + 3 * DAY, km_package: '300', ...extra });
  const balcao = cat.quoteFromCatalog(1, input());
  assert.equal(balcao.rental.dailyCents, 15000);
  assert.equal(balcao.agreement, undefined);
  assert.throws(() => rac.saveAgreement(1, lion, null, { customer_id: cust.id, identifier: 'X', mode: 'percentual', discount_pct: 10, start_date: '2027-01-01' }), /Lion nunca/);
  assert.throws(() => rac.saveAgreement(1, atendente, null, { customer_id: cust.id, identifier: 'X', mode: 'percentual', discount_pct: 10, start_date: '2027-01-01' }), (e) => e.status === 403);
  const geral = rac.saveAgreement(1, gerente, null, { customer_id: cust.id, identifier: 'ACORDO-GERAL', mode: 'percentual', discount_pct: '10', start_date: '2027-01-01', end_date: '2027-12-31' });
  let q = cat.quoteFromCatalog(1, input({ customer_id: cust.id }));
  assert.equal(q.rental.dailyCents, 13500, '10% sobre R$ 150');
  assert.equal(q.agreement.identifier, 'ACORDO-GERAL');
  assert.equal(q.discount.pct, 0, 'desconto progressivo não soma por padrão');
  // 182 (P-181a): diária fixa de R$ 99,90 sobre a tabela de R$ 150 é desconto de 33,4% — acima da alçada do gerente (10%), grava o administrador
  rac.saveAgreement(1, admin, null, { customer_id: cust.id, model_id: modelId, identifier: 'ACORDO-MOBI', mode: 'diaria', daily: '99,90', start_date: '2027-01-01' });
  q = cat.quoteFromCatalog(1, input({ customer_id: cust.id }));
  assert.equal(q.rental.dailyCents, 9990, 'o acordo do modelo vale sobre o geral');
  assert.equal(cat.quoteFromCatalog(1, input({ customer_id: cust.id, model_id: model2Id })).rental.dailyCents, 12600, 'outro modelo: acordo geral (10% de R$ 140)');
  assert.equal(cat.quoteFromCatalog(1, input({ customer_id: cust.id, start_at: Math.floor(Date.UTC(2026, 5, 1, 13) / 1000), end_at: Math.floor(Date.UTC(2026, 5, 3, 13) / 1000) })).agreement, undefined, 'fora da vigência');
  assert.equal(cat.quoteFromCatalog(1, input({ customer_id: cust2.id })).agreement, undefined, 'cliente de outra empresa não puxa acordo');
  const r = newRequest({ end_at: T0 + 3 * DAY });
  assert.equal(r.customer_id, cust.id);
  assert.equal(JSON.parse(r.quote_json).agreement.identifier, 'ACORDO-MOBI', 'o acordo fica congelado na proposta');
  rac.deactivateAgreement(1, gerente, geral.id, 'fim do contrato com o cliente');
  assert.equal(cat.quoteFromCatalog(1, input({ customer_id: cust.id, model_id: model2Id })).agreement, undefined);
});

test('desconto por alçada (decisão do dono 21/12/2026): base 10% para todos; grupo com alçada própria; acima, a alçada superior confirma', () => {
  assert.equal(rac.discountLimit(1, gerente), 10, 'sem cadastro: alçada base de 10%');
  assert.equal(rac.discountLimit(1, admin), null, 'administrador sem limite');
  assert.throws(() => rac.saveAgreement(1, gerente, null, { customer_id: cust.id, identifier: 'ONZE', mode: 'percentual', discount_pct: 11, start_date: '2027-01-01' }), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE');
  assert.throws(() => rac.saveDiscountLimit(1, gerente, { profile_name: 'Comercial', max_pct: 5 }), /administrador/);
  rac.saveDiscountLimit(1, admin, { profile_name: 'Comercial', max_pct: 5 });
  assert.equal(rac.discountLimit(1, comercial), 5);
  assert.throws(() => rac.saveAgreement(1, comercial, null, { customer_id: cust.id, identifier: 'ACIMA', mode: 'percentual', discount_pct: 8, start_date: '2027-01-01' }), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE');
  rac.saveAgreement(1, comercial, null, { customer_id: cust.id, identifier: 'DENTRO', mode: 'percentual', discount_pct: 5, start_date: '2027-01-01' });
  const hooks = fech.confirmClosingHooks;
  const corte = (pctOff) => ({ lines: [{ key: 'km', kind: 'cobranca', suggested_cents: 10000, amount_cents: 10000 - pctOff * 100 }, { key: 'x', kind: 'cobranca', suggested_cents: 0, amount_cents: 0 }] });
  assert.throws(() => hooks.forEach((h) => h(1, gerente, corte(12))), (e) => e.code === 'DESCONTO_ACIMA_DO_LIMITE');
  hooks.forEach((h) => h(1, gerente, corte(10))); // 10%: dentro da alçada base
  hooks.forEach((h) => h(1, admin, corte(50))); // administrador confirma acima
  rac.saveDiscountLimit(1, admin, { profile_name: 'Comercial', max_pct: '' });
  assert.equal(rac.discountLimit(1, comercial), 10, 'tirar o cadastro volta à base de 10%');
});

test('taxa administrativa (decisão do dono 21/12/2026): padrão 20%; a empresa e o cliente podem ter outro %', () => {
  const lines = [{ key: 'km', kind: 'cobranca', amount_cents: 10000 }, { key: 'c', kind: 'credito', amount_cents: 5000 }];
  const run = (r = {}, amounts = {}) => fech.closingLineHooks.flatMap((h) => h(1, r, lines, amounts) || []);
  let l = run();
  assert.equal(l.length, 1);
  assert.equal(l[0].key, 'taxa_administrativa');
  assert.equal(l[0].suggested_cents, 2000, '20% sobre as cobranças (créditos fora)');
  l = run({}, { taxa_administrativa: 0 });
  assert.equal(l[0].amount_cents, 0);
  assert.equal(l[0].changed, true, 'mudar o sugerido pede justificativa como as outras linhas');
  assert.throws(() => rac.setAdminFee(1, atendente, 10), (e) => e.status === 403);
  rac.setAdminFee(1, admin, '15');
  assert.equal(run()[0].suggested_cents, 1500);
  assert.throws(() => rac.setCustomerAdminFee(1, atendente, cust.id, 5), (e) => e.status === 403);
  rac.setCustomerAdminFee(1, gerente, cust.id, '0');
  assert.deepEqual(run({ customer_id: cust.id }), [], 'cliente com 0% não paga taxa');
  rac.setCustomerAdminFee(1, gerente, cust.id, '');
  assert.equal(run({ customer_id: cust.id })[0].suggested_cents, 1500, 'vazio = a da empresa');
  rac.setAdminFee(1, admin, '');
  assert.equal(rac.companyAdminFee(1), 20, 'vazio volta ao padrão de 20%');
});

test('pessoas e papéis: avalista, fiador e responsável financeiro no pedido e congelados no contrato', () => {
  const r = newRequest({ start_at: T0 + 10 * DAY, end_at: T0 + 12 * DAY });
  assert.throws(() => rac.saveParty(1, lion, r.id, null, { role: 'avalista', name: 'X' }), /Lion nunca/);
  rac.saveParty(1, atendente, r.id, null, { role: 'avalista', name: 'Avalista Silva', doc: '39053344705' });
  rac.saveParty(1, atendente, r.id, null, { role: 'fiador', customer_id: cust.id });
  rac.saveParty(1, atendente, r.id, null, { role: 'responsavel_financeiro', name: 'Empresa Pagadora', doc: '11222333000181' });
  assert.throws(() => rac.saveParty(1, atendente, r.id, null, { role: 'responsavel_financeiro', name: 'Outro' }), /Já há/);
  assert.throws(() => rac.saveParty(1, atendente, r.id, null, { role: 'avalista', name: 'Doc ruim', doc: '123' }), /inválido/);
  assert.throws(() => rac.listParties(2, r.id), (e) => e.code === 'NAO_ENCONTRADO');
  res.decide(1, gerente, r.id, 'aprovar', 'conferido');
  const k = ct.issueContract(1, gerente, r.id, { override_reason: 'documentos conferidos no balcão' });
  const row = db.prepare('SELECT * FROM contracts WHERE id = ?').get(k.id);
  const partes = JSON.parse(row.data_json).partes;
  assert.equal(partes.length, 3);
  assert.ok(partes.some((p) => p.role === 'fiador' && p.name === cust.name));
  assert.match(row.html, /Avalista: Avalista Silva \(CPF 390\.533\.447-05\)/);
  assert.match(row.html, /Responsável financeiro: Empresa Pagadora \(CNPJ 11\.222\.333\/0001-81\)/);
  assert.throws(() => rac.saveParty(1, atendente, r.id, null, { role: 'avalista', name: 'Depois' }), (e) => e.code === 'CONTRATO_EMITIDO');
});

test('contrato de balcão sem reserva prévia: pedido + aprovação + contrato de uma vez; tudo ou nada', () => {
  const count = () => db.prepare('SELECT COUNT(*) FROM reservation_requests').pluck().get();
  const antes = count();
  const body = { customer_id: cust.id, model_id: modelId, start_at: T0 + 20 * DAY, end_at: T0 + 22 * DAY, km_package: '300' };
  assert.throws(() => rac.counterContract(1, atendente, body), (e) => e.status === 403);
  assert.throws(() => rac.counterContract(1, lion, body), /Lion nunca/);
  assert.throws(() => rac.counterContract(1, gerente, body), /justificativa|Pendências/, 'pendência sem justificativa');
  assert.equal(count(), antes, 'nada fica pela metade');
  const out = rac.counterContract(1, gerente, { ...body, override_reason: 'documentos conferidos no balcão', parties: [{ role: 'condutor_2', name: 'Segundo Condutor', doc: '39053344705' }] });
  const r = res.getRequest(1, out.reservation_id);
  assert.equal(r.status, 'aprovada');
  assert.equal(r.customer_id, cust.id);
  assert.ok(out.contract.number);
  assert.match(db.prepare('SELECT html FROM contracts WHERE id = ?').pluck().get(out.contract.id), /2º Condutor: Segundo Condutor/);
  assert.equal(audits('rac.contrato_balcao').length, 1);
});

// ===================================================================== API: permissões e isolamento
test('API: rota nova /api/crm/pessoas/meta; 403 sem permissão; 404 em cadastro de outra empresa', async () => {
  let r = await call(3, '/crm/pessoas/meta');
  assert.equal(r.status, 200);
  const meta = await r.json();
  assert.ok(meta.situations.bloqueado);
  assert.equal(meta.modo, 'bloqueio');
  assert.equal((await call(5, `/crm/pessoas/clientes/${cust.id}`)).status, 404, 'outra empresa não vê o cliente');
  assert.equal((await call(3, `/crm/pessoas/clientes/${cust.id}`)).status, 200);
  assert.equal((await call(3, `/crm/pessoas/clientes/${cust.id}/situacao`, 'PUT', { situation: 'aprovado' })).status, 403);
  assert.equal((await call(3, `/crm/pessoas/clientes/${cust.id}/credito`, 'POST', { result: 'aprovado' })).status, 403);
  assert.equal((await call(3, '/crm/pessoas/config', 'PUT', { modo: 'aviso' })).status, 403);
  assert.equal((await call(3, '/rent/rac/balcao', 'POST', { customer_id: cust.id })).status, 403);
  assert.equal((await call(3, '/rent/rac/acordos', 'POST', { customer_id: cust.id })).status, 403);
  assert.deepEqual((await (await call(5, `/rent/rac/acordos?customer_id=${cust.id}`)).json()).list, [], 'acordos de outra empresa não aparecem');
  assert.equal((await call(5, `/rent/rac/clientes/${cust.id}/taxa-administrativa`)).status, 404);
  const tax = db.prepare('SELECT id FROM fleet_taxes WHERE company_id = 1').get();
  assert.equal((await call(5, `/frota/taxas/${tax.id}`)).status, 404);
  assert.equal((await call(3, '/frota/taxas/valores/gerar-pagamento', 'POST', { ids: [1] })).status, 403);
  assert.equal((await call(5, `/frota/veiculos/${vehId}/entrada-inicial`, 'POST', {})).status, 404);
  r = await call(3, '/frota/cadastro/meta');
  assert.equal(r.status, 200);
  assert.ok((await r.json()).owner_situations);
});
