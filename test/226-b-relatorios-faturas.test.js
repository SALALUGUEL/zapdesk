// Frente 226 — o que a reconferência do comparativo LOCAVIA × SAL construiu ou confirmou, além do reajuste em lote:
//   1. Relatórios de seminovos e posição da frota no hub de relatórios (src/relatorios-226.js): só leitura, com a
//      permissão do hub e a da Frota, respeitando a unidade de quem pede e a empresa; comissão não é calculada.
//   2. Faturas do contrato (src/locavia-226.js): lista só leitura; precisa de "ver contratos" E "ver faturas";
//      contrato de outra unidade ou de outra empresa = 404; o Lion não alcança.
//   3. Linha 17/Tarifa do comparativo: o desconto concedido no rascunho da fatura guarda a ORIGEM informada
//      (src/faturamento-completo.js, addDraftDiscount) — evidência usada para marcar a linha como Coberto.
// Tudo com dados fictícios. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-226b-'));

let db, orc, l226, r226, fc, server, base;
const U = (id, role, permissions, company_id = 1) => ({ type: 'user', user: { id, name: `Pessoa ${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin', []);
const gestor = U(2, 'agent', ['relatorios.ver', 'frota.ver', 'contratos.ver', 'faturamento.ver']);
const doSul = U(3, 'agent', ['relatorios.ver', 'frota.ver', 'contratos.ver', 'faturamento.ver']); // restrito à Unidade Sul
const semFrota = U(4, 'agent', ['relatorios.ver', '-frota.ver']); // todo atendente tem "Frota: ver"; este perfil tira
const soContrato = U(5, 'agent', ['contratos.ver']);
const soFatura = U(6, 'agent', ['faturamento.ver', '-contratos.ver']);
const outra = U(7, 'admin', [], 2);
const emissor = U(8, 'agent', ['faturamento.ver', 'faturamento.emitir']);
const lion = { type: 'lion' };
const CPF = '52998224725';
const hoje = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const agora = () => Math.floor(Date.now() / 1000);
let N, S, kNorte, kSul, kOutra;
const ins = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const rel = (actor, key, f = {}) => orc.runReport(1, actor, key, { from: '2000-01-01', to: '2099-12-31', ...f });

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  orc = await import('../src/orcamento.js');
  l226 = await import('../src/locavia-226.js');
  r226 = await import('../src/relatorios-226.js');
  fc = await import('../src/faturamento-completo.js');
  const emp = await import('../src/empresas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, gestor, doSul, semFrota, soContrato, soFatura, outra, emissor]) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `u226_${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  N = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade Norte', 1, 0, 0)");
  S = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade Sul', 1, 0, 0)");
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(doSul.user.id, S);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, 0)').run(doSul.user.id);

  // ---- frota fictícia: placa, situação, unidade
  const carro = (plate, status, unit, cid = 1) => ins('INSERT INTO fleet_vehicles (company_id, plate, brand, model, year, km, color, status, unit_id, created_at, updated_at) VALUES (?, ?, ?, ?, 2024, 30000, ?, ?, ?, 0, 0)', cid, plate, 'Marca', 'Modelo', 'Prata', status, unit);
  const n1 = carro('TST1A01', 'disponivel', N); carro('TST1A02', 'locado', N); const n3 = carro('TST1A03', 'a_venda', N);
  const s1 = carro('TST2B01', 'disponivel', S); const s2 = carro('TST2B02', 'vendido', S); const s3 = carro('TST2B03', 'a_venda', S);
  carro('TST3C01', 'manutencao', null);
  const x1 = carro('TST9Z01', 'vendido', null, 2);
  // ---- carros liberados para venda (desmobilização pronta) e um ainda não liberado
  const desm = (vid, plate, asking, ready, cid = 1) => ins("INSERT INTO fleet_disposals (company_id, vehicle_id, plate, status, reason, asking_cents, ready_at, created_by, created_at, updated_at) VALUES (?, ?, ?, 'anunciada', 'venda', ?, ?, 1, 0, 0)", cid, vid, plate, asking, ready);
  const dn3 = desm(n3, 'TST1A03', 6000000, agora() - 10 * 86400); desm(s3, 'TST2B03', 5500000, agora() - 3 * 86400); desm(n1, 'TST1A01', 4000000, null);
  db.prepare("INSERT INTO p170_disposal_discounts (disposal_id, description, value_cents, at) VALUES (?, 'Pneus', 150000, 0)").run(dn3);
  // ---- vendas: duas aprovadas (vendedores e mídias diferentes), uma aberta, uma de outra empresa
  const venda = (num, status, seller, media, itens, cid = 1) => {
    const id = ins(`INSERT INTO p170_vehicle_sales (company_id, number, status, customer_doc, customer_name, sale_date, seller_user_id, seller_name, media_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
      cid, num, status, CPF, `Comprador ${num}`, hoje(), seller?.id ?? null, seller?.nome ?? null, media);
    for (const [vid, v] of itens) db.prepare('INSERT INTO p170_vehicle_sale_items (sale_id, vehicle_id, value_cents) VALUES (?, ?, ?)').run(id, vid, v);
    return id;
  };
  venda(1, 'aprovada', { id: gestor.user.id }, 'portal', [[s2, 5200000]]);
  venda(2, 'aprovada', { nome: 'Vendedor de Fora' }, 'indicacao', [[n1, 4100000]]);
  venda(3, 'aprovada', { id: gestor.user.id }, null, [[n3, 5800000]]);
  venda(4, 'aberta', null, 'loja', [[s1, 3000000]]);
  venda(1, 'aprovada', null, 'leilao', [[x1, 9900000]], 2);

  // ---- contratos e faturas fictícios
  const ent = emp.defaultEntity(1).id;
  const ent2 = emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' }).id;
  const resv = (code, unit, cid = 1) => ins(`INSERT INTO reservation_requests (company_id, code, status, customer_name, customer_doc, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, pickup_unit_id)
    VALUES (?, ?, 'aprovado', 'Cliente Teste', ?, '{}', '{}', 'h', 100000, 'user', 0, 0, ?)`, cid, code, CPF, unit);
  const contrato = (number, rid, cid = 1) => ins(`INSERT INTO contracts (company_id, number, reservation_id, reservation_version, reservation_hash, template_version, status, data_json, html, sha256, total_cents, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'h', 1, 'aceito', '{}', '<p></p>', 'x', 100000, 1, 0, 0)`, cid, number, rid);
  const rN = resv('R226N', N); const rS = resv('R226S', S); const rO = resv('R226O', null, 2);
  kNorte = contrato('9001/1', rN); kSul = contrato('9002/1', rS); kOutra = contrato('9001/1', rO, 2);
  const fatura = (num, { k = null, kn = null, rid = null, status = 'emitida', total, unit = null, meio = null, e = ent, cid = 1, paid = null }) => {
    const id = ins(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, contract_id, contract_number, reservation_id, issue_date, due_date, status, subtotal_cents, total_cents, paid_at, data_json, html, sha256, created_at, updated_at, unit_id)
      VALUES (?, ?, ?, 'Cliente Teste', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '<p></p>', 'x', 0, 0, ?)`, cid, e, num, CPF, k, kn, rid, hoje(), hoje(), status, total, total, paid, unit);
    if (meio) db.prepare("INSERT INTO invoice_ext (invoice_id, company_id, doc_type, meio, created_at) VALUES (?, ?, 'fatura', ?, 0)").run(id, cid, meio);
    return id;
  };
  fatura(7001, { k: kNorte, kn: '9001/1', total: 30000, unit: N, meio: 'antecipada', status: 'paga', paid: hoje() }); // pelo contrato
  fatura(7002, { rid: rN, total: 70000, unit: N });                       // só pelo pedido de reserva
  fatura(7003, { kn: '9001/1', total: 5000, unit: N, status: 'cancelada' }); // só pelo número; cancelada
  fatura(7004, { k: kSul, kn: '9002/1', total: 45000, unit: S });           // de outro contrato
  fatura(7001, { k: kOutra, kn: '9001/1', total: 99900, e: ent2, cid: 2 }); // outra empresa, mesmo número de contrato

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, gestor, doSul, semFrota, soContrato, soFatura, outra].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/locavia-226', l226.locavia226Router({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const pedir = async (user, url) => { const r = await fetch(base + url, { headers: { 'x-user': String(user) } }); return { status: r.status, body: await r.json() }; };

// ------------------------------------------------------------------------------------------- 1. relatórios
test('226: os cinco relatórios entram no hub, no módulo Frota, para quem tem "Relatórios: ver" e "Frota: ver"', () => {
  assert.deepEqual(r226.CHAVES_RELATORIOS_226, ['seminovos_a_venda', 'seminovos_vendas', 'seminovos_por_vendedor', 'seminovos_por_midia', 'posicao_frota']);
  const lista = orc.listReports(1, gestor).filter((r) => r226.CHAVES_RELATORIOS_226.includes(r.key));
  assert.equal(lista.length, 5); assert.ok(lista.every((r) => r.module === 'Frota' && r.available));
  assert.equal(orc.listReports(1, semFrota).filter((r) => r226.CHAVES_RELATORIOS_226.includes(r.key)).length, 0, 'sem "Frota: ver" nem aparecem');
  for (const k of r226.CHAVES_RELATORIOS_226) {
    assert.throws(() => rel(semFrota, k), (e) => e.status === 403);
    assert.throws(() => rel(lion, k), (e) => e.status === 403);
  }
});

test('226: carros disponíveis para venda — só os liberados; preço líquido = pedido − descontos técnicos', () => {
  const r = rel(gestor, 'seminovos_a_venda');
  assert.deepEqual(r.rows.map((x) => [x[0], x[6], x[7], x[8], x[9]]), [['TST1A03', 10, 6000000, 150000, 5850000], ['TST2B03', 3, 5500000, 0, 5500000]]);
  assert.deepEqual(rel(doSul, 'seminovos_a_venda').rows.map((x) => x[0]), ['TST2B03'], 'restrito à Unidade Sul só vê o carro dela');
  assert.deepEqual(orc.runReport(2, outra, 'seminovos_a_venda', {}).rows, [], 'outra empresa: nada desta');
});

test('226: vendas do período, por vendedor e por tipo de mídia — só as aprovadas somam; comissão não é calculada', () => {
  const v = rel(gestor, 'seminovos_vendas');
  assert.deepEqual(v.rows.map((x) => [x[0], x[2], x[4], x[6], x[7], x[8]]), [
    ['CV000001', 'Aprovada', 'TST2B02', 'Pessoa 2', 'Portal de anúncios', 5200000],
    ['CV000002', 'Aprovada', 'TST1A01', 'Vendedor de Fora', 'Indicação', 4100000],
    ['CV000003', 'Aprovada', 'TST1A03', 'Pessoa 2', 'Sem tipo de mídia informado', 5800000],
    ['CV000004', 'Aberta (aguardando aprovação)', 'TST2B01', 'Sem vendedor informado', 'Loja / balcão', 3000000],
  ]);
  const pv = rel(gestor, 'seminovos_por_vendedor');
  assert.deepEqual(pv.rows, [['Pessoa 2', 2, 2, 11000000], ['Vendedor de Fora', 1, 1, 4100000]]);
  assert.match(pv.note, /comissão não é calculada/i);
  assert.ok(!pv.columns.some((c) => /comiss/i.test(c.label)), 'não há coluna de comissão');
  const pm = rel(gestor, 'seminovos_por_midia');
  assert.deepEqual(pm.rows, [['Sem tipo de mídia informado', 1, 1, 5800000], ['Portal de anúncios', 1, 1, 5200000], ['Indicação', 1, 1, 4100000]]);
  // fora do período: nada; restrito à Sul: só a venda do carro da Sul; outra empresa: só a dela
  assert.deepEqual(orc.runReport(1, gestor, 'seminovos_por_vendedor', { from: '2001-01-01', to: '2001-12-31' }).rows, []);
  assert.deepEqual(rel(doSul, 'seminovos_por_vendedor').rows, [['Pessoa 2', 1, 1, 5200000]]);
  assert.deepEqual(rel(doSul, 'seminovos_vendas').rows.map((x) => x[0]), ['CV000001', 'CV000004']);
  assert.deepEqual(orc.runReport(2, outra, 'seminovos_por_midia', { from: '2000-01-01', to: '2099-12-31' }).rows, [['Leilão', 1, 1, 9900000]]);
});

test('226: posição da frota — carros por situação e unidade, com o escopo de quem pede', () => {
  const r = rel(gestor, 'posicao_frota');
  assert.deepEqual(r.rows, [
    ['Sem unidade', 'Em manutenção', 1, 'TST3C01'],
    ['Unidade Norte', 'Disponível', 1, 'TST1A01'], ['Unidade Norte', 'Locado', 1, 'TST1A02'], ['Unidade Norte', 'À venda', 1, 'TST1A03'],
    ['Unidade Sul', 'Disponível', 1, 'TST2B01'], ['Unidade Sul', 'Vendido', 1, 'TST2B02'], ['Unidade Sul', 'À venda', 1, 'TST2B03'],
  ]);
  assert.equal(r.rows.reduce((a, x) => a + x[2], 0), 7);
  assert.deepEqual(rel(doSul, 'posicao_frota').rows.map((x) => x[0]), ['Unidade Sul', 'Unidade Sul', 'Unidade Sul']);
  assert.deepEqual(rel(gestor, 'posicao_frota', { unit_id: N }).rows.map((x) => x[3]), ['TST1A01', 'TST1A02', 'TST1A03']);
  assert.deepEqual(orc.runReport(2, outra, 'posicao_frota', {}).rows, [['Sem unidade', 'Vendido', 1, 'TST9Z01']]);
});

// ------------------------------------------------------------------------------------------- 2. faturas do contrato
test('226: faturas do contrato — acha pelo contrato, pelo número e pelo pedido; total sem as canceladas', () => {
  const r = l226.faturasDoContrato(1, gestor, kNorte);
  assert.deepEqual(r.list.map((i) => [i.number, i.status, i.meio_label, i.doc_label, i.total_cents]).sort((a, b) => a[0] - b[0]), [
    [7001, 'paga', 'Antecipada', 'Fatura', 30000], [7002, 'emitida', 'Normal', 'Fatura', 70000], [7003, 'cancelada', 'Normal', 'Fatura', 5000]]);
  assert.equal(r.total_cents, 100000); assert.equal(r.aberto_cents, 70000);
  assert.deepEqual(l226.faturasDoContrato(1, gestor, kSul).list.map((i) => i.number), [7004], 'fatura de outro contrato não entra');
  assert.deepEqual(l226.faturasDoContrato(2, outra, kOutra).list.map((i) => [i.number, i.total_cents]), [[7001, 99900]], 'outra empresa com o mesmo número de contrato: só as dela');
});

test('226: faturas do contrato — permissão, unidade, empresa e Lion', async () => {
  assert.equal((await pedir(2, `/api/locavia-226/contratos/${kNorte}/faturas`)).status, 200);
  assert.equal((await pedir(9, `/api/locavia-226/contratos/${kNorte}/faturas`)).status, 401);
  for (const u of [4, 5, 6]) assert.equal((await pedir(u, `/api/locavia-226/contratos/${kNorte}/faturas`)).status, 403, `pessoa ${u}: precisa das duas permissões`);
  assert.equal((await pedir(3, `/api/locavia-226/contratos/${kNorte}/faturas`)).status, 404, 'restrito à Sul não alcança contrato da Norte');
  assert.deepEqual((await pedir(3, `/api/locavia-226/contratos/${kSul}/faturas`)).body.list.map((i) => i.number), [7004]);
  assert.equal((await pedir(7, `/api/locavia-226/contratos/${kNorte}/faturas`)).status, 404, 'outra empresa: não encontrado');
  for (const ruim of ['abc', '0', '-1', '999999', "1'--"]) assert.equal((await pedir(1, `/api/locavia-226/contratos/${encodeURIComponent(ruim)}/faturas`)).status, 404);
  assert.throws(() => l226.faturasDoContrato(1, lion, kNorte), (e) => e.status === 403);
});

// ------------------------------------------------------------------------------------------- 3. origem do desconto
test('226: o desconto concedido no rascunho da fatura guarda a origem informada (e "concedido" quando não informada), também na auditoria', () => {
  const d = fc.createDraft(1, emissor, { customer_doc: CPF, customer_name: 'Cliente Origem', items: [{ category: 'locacao', description: 'Diárias', qty: 2, unit: '100,00' }, { category: 'taxas', description: 'Taxa de limpeza', unit: '50,00' }] });
  fc.addDraftDiscount(1, emissor, d.id, { category: 'locacao', percent: '5', reason: 'Cliente fiel', origin: 'fidelidade' });
  fc.addDraftDiscount(1, emissor, d.id, { category: 'taxas', amount: '2,00', reason: 'Cortesia da unidade' });
  const itens = db.prepare("SELECT category, total_cents, discount_origin, reason FROM invoice_draft_items WHERE draft_id = ? AND kind = 'desconto' ORDER BY id").all(d.id);
  assert.deepEqual(itens.map((i) => [i.category, i.total_cents, i.discount_origin, i.reason]), [['locacao', 1000, 'fidelidade', 'Cliente fiel'], ['taxas', 200, 'concedido', 'Cortesia da unidade']]);
  const a = db.prepare("SELECT * FROM audit_log WHERE action = 'faturamento.desconto_concedido' ORDER BY id").all();
  assert.equal(a.length, 2); assert.match(JSON.stringify(a[0]), /fidelidade/);
});
