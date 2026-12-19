// Migração de dados (118): importador genérico de planilhas (XLSX/CSV) com lotes, mapeamento salvo, simulação
// obrigatória (nada gravado), importação com id do lote e confirmação, desfazer só se nada mudou, numeração
// (último contrato e última fatura/recibo por CNPJ) e conferência lado a lado. Permissões (403), isolamento entre
// empresas (404), funcionário restrito (403) e o Lion bloqueado. Todos os dados são FICTÍCIOS. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-migracao-'));

let db, m, xlsx, perms, ct, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["migracao.ver"]');
const importador = U(3, 'agent', 1, '["migracao.ver","migracao.importar"]'); // sem ser administrador
const semNada = U(4);
const outra = U(5, 'admin', 2);
const restrito = U(6, 'agent', 1, '["migracao.ver","migracao.importar"]');
const lion = { type: 'lion' };
const deny = (fn) => assert.throws(fn, (e) => e.status === 403 || e.code === 'SEM_PERMISSAO');

// CPF/CNPJ fictícios gerados com dígito verificador válido
function cpf(n) {
  const d = String(n).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
}
const CNPJ_FICT = '11444777000161';
const csv = (rows) => Buffer.from(rows.map((r) => r.join(';')).join('\r\n'), 'utf8');
let entB;

function load(cidActor, entity, rows, mapping, name = 'teste.csv') {
  const b = m.createBatch(companyOfActor(cidActor), cidActor, { entity, buf: name.endsWith('.xlsx') ? xlsx.writeXlsx(rows) : csv(rows), fileName: name });
  if (mapping) m.setMapping(companyOfActor(cidActor), cidActor, b.id, { mapping });
  return b;
}
const companyOfActor = (a) => a.user.company_id;
const lines = (b, actor = admin) => m.batchLines(companyOfActor(actor), actor, b.id).list.map((x) => [x.line, x.result, x.reason]);
const run = (b, actor = admin) => { m.simulate(companyOfActor(actor), actor, b.id); return m.importBatch(companyOfActor(actor), actor, b.id, { confirmacao: 'IMPORTAR' }); };

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  m = await import('../src/migracao.js');
  xlsx = await import('../src/core/xlsx.js');
  perms = await import('../src/core/permissions.js');
  ct = await import('../src/contracts/store.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, leitor, importador, semNada, outra, restrito]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  const t0 = Math.floor(Date.now() / 1000);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(restrito.user.id, t0);
  entB = Number(db.prepare("INSERT INTO legal_entities (company_id, razao, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Empresa Ficticia Teste B', ?, 0, 1, ?, ?)").run(CNPJ_FICT, t0, t0).lastInsertRowid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, leitor, importador, semNada, outra, restrito].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/migracao', m.migracaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/migracao`;
});
after(() => server?.close());

test('leitura: CSV (;) e XLSX, cabeçalho, sugestão de mapeamento e datas', () => {
  const s = m.readSheet(csv([['Nome do cliente', 'CPF', 'Telefone'], ['Fulano Ficticio', cpf(1), '65 99999-0000'], ['', '', '']]), 'a.csv');
  assert.deepEqual(s.headers, ['Nome do cliente', 'CPF', 'Telefone']);
  assert.equal(s.rows.length, 1);
  assert.equal(s.rows[0].line, 2);
  const x = m.readSheet(xlsx.writeXlsx([['Placa', 'Modelo'], ['TST1A23', 'Carro Teste']]), 'a.xlsx');
  assert.equal(x.rows[0].cells[0], 'TST1A23');
  assert.throws(() => m.readSheet(Buffer.from([0xd0, 0xcf, 1, 2, 3]), 'velho.xls'), { code: 'FORMATO' });
  assert.equal(m.parseDate('05/03/2024'), '2024-03-05');
  assert.equal(m.parseDate('2024-03-05 10:00'), '2024-03-05');
  assert.equal(m.parseDate('45356'), '2024-03-05');
  assert.equal(m.parseDate('31/02/2024'), undefined);
  const b = load(admin, 'clientes', [['Nome do cliente', 'CPF', 'Fone', 'Coluna Estranha'], ['Fulano', cpf(1), '', 'x']]);
  assert.deepEqual(b.mapping, ['nome', 'cpf_cnpj', 'telefone', '']);
});

test('clientes: simulação não grava; relatório por linha; coluna sem par vira observação; importação com lote e confirmação', () => {
  const pre = cpf(500);
  db.prepare("INSERT INTO customers (company_id, type, name, doc, created_at, updated_at) VALUES (1, 'pf', 'Cliente Ja Existente Ficticio', ?, 0, 0)").run(pre);
  const rows = [['Nome', 'CPF/CNPJ', 'E-mail', 'Nascimento', 'Cor favorita'],
    ['Maria Ficticia Teste', cpf(101), 'maria@exemplo.test', '10/01/1990', 'azul'],
    ['Empresa Ficticia Ltda', CNPJ_FICT, '', '', ''],
    ['CPF Errado', '123.456.789-00', '', '', ''],
    ['Data Errada', cpf(102), '', '32/13/1990', ''],
    ['Maria de Novo', cpf(101), '', '', ''],
    ['Ja Existe', pre, '', '', ''],
    ['', cpf(103), '', '', '']];
  const b = load(admin, 'clientes', rows, ['nome', 'cpf_cnpj', 'email', 'nascimento', ''], 'clientes.xlsx');
  assert.throws(() => m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' }), { code: 'SIMULE_ANTES' });
  const before = db.prepare('SELECT COUNT(*) AS n FROM customers').get().n;
  const s = m.simulate(1, admin, b.id).summary;
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers').get().n, before, 'simulação não grava nada');
  assert.deepEqual([s.importaria, s.recusada, s.duplicada], [2, 4, 1]);
  const L = lines(b);
  assert.match(L[2][2], /CPF\/CNPJ inválido/);
  assert.match(L[3][2], /data inválida/);
  assert.match(L[4][2], /repetida no arquivo .*linha 2/);
  assert.equal(L[5][1], 'duplicada');
  assert.match(L[6][2], /obrigatório/);
  assert.throws(() => m.importBatch(1, admin, b.id, {}), { code: 'CONFIRMACAO' });
  const r = m.importBatch(1, admin, b.id, { confirmacao: 'importar' });
  assert.equal(r.status, 'importado');
  const c = db.prepare('SELECT * FROM customers WHERE doc = ?').get(cpf(101));
  assert.equal(c.migr_batch_id, b.id);
  assert.equal(c.birth_date, '1990-01-10');
  assert.equal(c.source, 'migracao');
  assert.match(c.notes, /Cor favorita: azul/);
  assert.equal(db.prepare('SELECT type FROM customers WHERE doc = ?').get(CNPJ_FICT).type, 'pj');
  assert.throws(() => m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' }), { code: 'JA_IMPORTADO' });
  const acts = db.prepare("SELECT action FROM audit_log WHERE entity = 'migr_batch' AND entity_id = ?").all(String(b.id)).map((x) => x.action);
  for (const a of ['migracao.lote_carregado', 'migracao.mapeamento', 'migracao.simulacao', 'migracao.importacao']) assert.ok(acts.includes(a), a);
  assert.match(m.batchReportCsv(1, admin, b.id), /Linha;Resultado;Motivo;Nome/);
});

test('mapeamento salvo é reaproveitado em outro lote com os mesmos títulos', () => {
  const head = ['Cod Cli', 'Fld A', 'Fld B'];
  const b1 = load(admin, 'clientes', [head, ['1', 'Fulano', cpf(201)]]);
  assert.deepEqual(b1.mapping, ['', '', '']);
  m.setMapping(1, admin, b1.id, { mapping: ['', 'nome', 'cpf_cnpj'], save_as: 'sistema antigo' });
  assert.throws(() => m.setMapping(1, admin, b1.id, { mapping: ['nome', 'nome', ''] }), { code: 'CAMPO_REPETIDO' });
  const b2 = load(admin, 'clientes', [head, ['2', 'Ciclano', cpf(202)]]);
  assert.deepEqual(b2.mapping, ['', 'nome', 'cpf_cnpj']);
  assert.equal(m.listMappings(1, admin, 'clientes').length, 1);
});

test('veículos, contratos, faturas e recibos: referências, placa duplicada e CNPJ do emitente', () => {
  const v = load(admin, 'veiculos', [['Placa', 'Modelo', 'Ano', 'Valor compra', 'Situação'],
    ['TST1A11', 'Carro Teste 1', '2023/2024', '50.000,00', 'Disponível'], ['TST1A12', 'Carro Teste 2', '2024', '60000', 'locado'], ['XX12', 'Placa ruim', '', '', ''], ['tst-1a11', 'Repetido', '', '', '']]);
  m.simulate(1, admin, v.id);
  assert.deepEqual(lines(v).map((x) => x[1]), ['importaria', 'importaria', 'recusada', 'recusada']);
  m.importBatch(1, admin, v.id, { confirmacao: 'IMPORTAR' });
  assert.equal(db.prepare("SELECT year FROM fleet_vehicles WHERE plate = 'TST1A11'").get().year, 2024);
  assert.equal(db.prepare("SELECT status FROM fleet_vehicles WHERE plate = 'TST1A12'").get().status, 'locado');
  const v2 = load(admin, 'veiculos', [['Placa', 'Modelo'], ['TST1A11', 'Outra vez']]);
  m.simulate(1, admin, v2.id);
  assert.equal(lines(v2)[0][1], 'duplicada');

  const k = load(admin, 'contratos', [['Contrato', 'Status', 'CPF', 'Placa', 'Retirada', 'Devolução', 'Total', 'CNPJ empresa'],
    ['3217/1', 'Encerrado', cpf(101), 'TST1A11', '01/02/2024', '05/02/2024', '1.000,00', ''],
    ['3218/2', 'Aberto', cpf(101), 'TST1A12', '01/03/2024', '', '2.000,00', CNPJ_FICT],
    ['3219/1', 'Aberto', cpf(999), '', '01/03/2024', '', '', ''],
    ['3220/1', 'Aberto', cpf(101), 'ZZZ9Z99', '01/03/2024', '', '', ''],
    ['3221/1', 'Talvez', cpf(101), '', '01/03/2024', '', '', ''],
    ['3222/1', 'Aberto', cpf(101), '', '01/03/2024', '', '', '22.222.222/0001-22']]);
  m.simulate(1, admin, k.id);
  const L = lines(k);
  assert.deepEqual(L.map((x) => x[1]), ['importaria', 'importaria', 'recusada', 'recusada', 'recusada', 'recusada']);
  assert.match(L[2][2], /não existe na SAL/);
  assert.match(L[3][2], /carro ZZZ9Z99 não existe/);
  assert.match(L[4][2], /situação do contrato não reconhecida/);
  assert.match(L[5][2], /CPF\/CNPJ inválido|não está cadastrado/);
  m.importBatch(1, admin, k.id, { confirmacao: 'IMPORTAR' });
  const doc = db.prepare("SELECT * FROM migr_legacy_docs WHERE number = '3218/2'").get();
  assert.equal(doc.base_number, 3218);
  assert.equal(doc.entity_id, entB);
  assert.equal(doc.amount_cents, 200000);

  const f = load(admin, 'faturas', [['Nº', 'CNPJ empresa', 'CPF/CNPJ', 'Emissão', 'Vencimento', 'Valor', 'Situação', 'Pagamento'],
    ['000120', CNPJ_FICT, cpf(101), '01/03/2024', '10/03/2024', '500,00', 'Paga', '09/03/2024'],
    ['000121', CNPJ_FICT, cpf(101), '01/03/2024', '10/03/2024', '300,00', 'Paga', ''],
    ['000122', CNPJ_FICT, cpf(101), '01/03/2024', '10/03/2024', '700,00', 'Em aberto', '']]);
  const rf = run(f);
  assert.deepEqual([rf.summary.importaria, rf.summary.recusada], [2, 1]);
  assert.match(lines(f)[1][2], /paga sem data de pagamento/);
  const rc = load(admin, 'recibos', [['Recibo', 'CNPJ empresa', 'Pagador', 'Data', 'Valor'], ['55', CNPJ_FICT, 'Pagador Ficticio', '09/03/2024', '500,00'], ['56', CNPJ_FICT, '', '09/03/2024', '1,00']]);
  m.simulate(1, admin, rc.id);
  assert.deepEqual(lines(rc).map((x) => x[1]), ['importaria', 'recusada']);
  m.importBatch(1, admin, rc.id, { confirmacao: 'IMPORTAR' });
  assert.equal(m.listLegacy(1, admin, { kind: 'fatura' }).length, 2);
  assert.equal(m.listLegacy(1, admin, { q: '3218' }).length, 1);
});

test('contas a receber/pagar, multas e manutenções', () => {
  const rec = load(admin, 'contas_receber', [['CPF', 'Descrição', 'Valor', 'Vencimento', 'Situação', 'Data do pagamento'],
    [cpf(101), 'Locação fevereiro', '1.200,00', '10/02/2024', 'Aberto', ''],
    [cpf(101), 'Locação janeiro', '1.000,00', '10/01/2024', 'Pago', '09/01/2024'],
    [cpf(888), 'Sem cliente', '10,00', '10/01/2024', '', ''],
    [cpf(101), 'Locação fevereiro', '1.200,00', '10/02/2024', 'Aberto', '']]);
  m.simulate(1, admin, rec.id);
  assert.deepEqual(lines(rec).map((x) => x[1]), ['importaria', 'importaria', 'recusada', 'recusada']);
  m.importBatch(1, admin, rec.id, { confirmacao: 'IMPORTAR' });
  const e = db.prepare("SELECT * FROM fin_entries WHERE description = 'Locação janeiro'").get();
  assert.deepEqual([e.status, e.paid_at, e.paid_cents, e.visible, e.audience, e.source], ['pago', '2024-01-09', 100000, 0, 'cliente', 'migracao']);
  const pag = load(admin, 'contas_pagar', [['CNPJ fornecedor', 'Fornecedor', 'Descrição', 'Valor', 'Vencimento'], [CNPJ_FICT, 'Fornecedor Ficticio', 'Aluguel do pátio', '3.000,00', '05/02/2024']]);
  assert.equal(run(pag).summary.importaria, 1);
  const mu = load(admin, 'multas', [['Placa', 'Data', 'AIT', 'Valor', 'Situação'], ['TST1A11', '03/02/2024', 'A0001', '195,23', 'Em recurso'], ['TST1A11', '03/02/2024', 'A0001', '195,23', ''], ['QQQ1Q11', '03/02/2024', 'A0002', '', '']]);
  m.simulate(1, admin, mu.id);
  assert.deepEqual(lines(mu).map((x) => x[1]), ['importaria', 'recusada', 'recusada']);
  m.importBatch(1, admin, mu.id, { confirmacao: 'IMPORTAR' });
  assert.equal(db.prepare("SELECT status FROM fleet_fines WHERE ait = 'A0001'").get().status, 'recurso');
  const ma = load(admin, 'manutencoes', [['Placa', 'Data', 'Tipo', 'Custo', 'Oficina', 'Garantia'], ['TST1A12', '20/01/2024', 'Troca de óleo', '350,00', 'Oficina Ficticia', '3 meses']]);
  assert.equal(run(ma).summary.importaria, 1);
  const s = db.prepare('SELECT * FROM fleet_services WHERE migr_batch_id = ?').get(ma.id);
  assert.equal(s.kind, 'preventiva');
  assert.match(s.description, /Garantia: 3 meses/);
});

test('base mudou depois da simulação: nada é gravado e pede nova simulação', () => {
  const b = load(admin, 'clientes', [['Nome', 'CPF'], ['Novo Ficticio', cpf(301)], ['Outro Ficticio', cpf(302)]], ['nome', 'cpf_cnpj']);
  m.simulate(1, admin, b.id);
  db.prepare("INSERT INTO customers (company_id, type, name, doc, created_at, updated_at) VALUES (1, 'pf', 'Entrou no meio', ?, 0, 0)").run(cpf(301));
  assert.throws(() => m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' }), { code: 'BASE_MUDOU' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers WHERE doc = ?').get(cpf(302)).n, 0);
  m.setMapping(1, admin, b.id, { mapping: ['nome', 'cpf_cnpj'] });
  assert.throws(() => m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' }), { code: 'SIMULE_ANTES' });
});

test('desfazer: bloqueia se alterado depois ou referenciado; senão apaga só o que o lote criou', () => {
  const b = load(admin, 'clientes', [['Nome', 'CPF', 'Telefone'], ['Desfazer Um', cpf(401), '65 98888-0001'], ['Desfazer Dois', cpf(402), '']], ['nome', 'cpf_cnpj', 'telefone']);
  run(b);
  const id1 = db.prepare('SELECT id FROM customers WHERE doc = ?').get(cpf(401)).id;
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customer_identities WHERE customer_id = ?').get(id1).n, 1);
  db.prepare('UPDATE customers SET updated_at = updated_at + 5 WHERE id = ?').run(id1);
  assert.equal(m.undoPreview(1, admin, b.id).can_undo, false);
  assert.throws(() => m.undoBatch(1, admin, b.id, { motivo: 'teste ficticio' }), { code: 'NAO_DESFAZ' });
  db.prepare('UPDATE customers SET updated_at = updated_at - 5 WHERE id = ?').run(id1);
  // um contrato do histórico (outro lote) aponta para o cliente
  const k = load(admin, 'contratos', [['Contrato', 'Status', 'CPF', 'Início'], ['9001/1', 'Encerrado', cpf(402), '01/01/2024']], ['numero', 'situacao', 'cpf_cnpj_cliente', 'data_inicio']);
  run(k);
  const p = m.undoPreview(1, admin, b.id);
  assert.equal(p.can_undo, false);
  assert.ok(p.blockers.some((x) => /migr_legacy_docs/.test(x)));
  assert.throws(() => m.undoBatch(1, admin, k.id, {}), { code: 'MOTIVO' });
  assert.equal(m.undoBatch(1, admin, k.id, { motivo: 'contrato de teste' }).removed, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM migr_legacy_docs WHERE number = '9001/1'").get().n, 0);
  const r = m.undoBatch(1, admin, b.id, { motivo: 'lote de teste' });
  assert.equal(r.removed, 2);
  assert.equal(r.status, 'desfeito');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers WHERE doc IN (?, ?)').get(cpf(401), cpf(402)).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customer_identities WHERE customer_id = ?').get(id1).n, 0);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'migracao.desfeito' AND entity_id = ?").get(String(b.id)));
  assert.throws(() => m.undoBatch(1, admin, b.id, { motivo: 'de novo' }), { code: 'NAO_IMPORTADO' });
  // veículo usado por outro registro (multa importada em outro lote) não desfaz
  const vb = db.prepare("SELECT migr_batch_id FROM fleet_vehicles WHERE plate = 'TST1A11'").get().migr_batch_id;
  assert.equal(m.undoPreview(1, admin, vb).can_undo, false);
});

test('numeração: último contrato (3218 → 3219/1) e última fatura/recibo por CNPJ, sem voltar número usado', () => {
  assert.throws(() => m.setContractNumbering(1, admin, { ultimo: 3000 }), { code: 'NUMERO_JA_USADO' }, 'histórico já tem o 3218');
  assert.throws(() => m.setContractNumbering(1, admin, { ultimo: 'abc' }), { code: 'NUMERO_INVALIDO' });
  deny(() => m.setContractNumbering(1, importador, { ultimo: 3218 })); // tem a permissão mas não é administrador
  deny(() => m.setContractNumbering(1, leitor, { ultimo: 3218 }));
  const v = m.setContractNumbering(1, admin, { ultimo: '3.218' });
  assert.equal(v.contrato.mode, 'base');
  assert.equal(v.contrato.next_base, 3219);
  assert.equal(ct.numberingConfig(1).next_base, 3219);
  assert.equal(v.contrato.ultimo_legado, 3218);
  assert.throws(() => m.setEntityNumbering(1, admin, entB, { ultima_fatura: 100 }), { code: 'NUMERO_JA_USADO' }, 'histórico tem a fatura 120');
  const n = m.setEntityNumbering(1, admin, entB, { ultima_fatura: 122, ultimo_recibo: 55 });
  const e = n.cnpjs.find((x) => x.entity_id === entB);
  assert.deepEqual([e.next_invoice, e.next_receipt, e.ultima_fatura_legado, e.ultimo_recibo_legado], [123, 56, 122, 55]);
  const acts = db.prepare("SELECT action FROM audit_log WHERE action LIKE 'migracao.numeracao%'").all().map((x) => x.action);
  assert.ok(acts.includes('migracao.numeracao_contrato') && acts.includes('migracao.numeracao_cnpj'));
});

test('conferência lado a lado por entidade e por CNPJ', () => {
  const c = m.reconciliation(1, admin);
  const fat = c.por_entidade.find((x) => x.chave === 'faturas');
  assert.deepEqual([fat.arquivo_linhas, fat.arquivo_validas, fat.recusadas, fat.arquivo_soma_cents, fat.sal_registros, fat.sal_soma_cents, fat.confere], [3, 2, 1, 120000, 2, 120000, true]);
  const porCnpj = c.por_cnpj.find((x) => x.chave === `faturas:${entB}`);
  assert.equal(porCnpj.sal_soma_cents, 120000);
  assert.ok(porCnpj.confere);
  // registro apagado depois aparece como diferença
  db.prepare("DELETE FROM migr_legacy_docs WHERE kind = 'fatura' AND number = '000122'").run();
  const c2 = m.reconciliation(1, admin).por_entidade.find((x) => x.chave === 'faturas');
  assert.equal(c2.confere, false);
  assert.equal(c2.diferenca_cents, -70000);
});

test('permissões, Lion, funcionário restrito e isolamento entre empresas', async () => {
  assert.ok(perms.HUMAN_ONLY.has('migracao.importar') && perms.HUMAN_ONLY.has('migracao.ver'));
  assert.equal(perms.can(lion, 'migracao.importar'), false);
  deny(() => m.meta(1, lion));
  deny(() => m.createBatch(1, lion, { entity: 'clientes', buf: csv([['Nome', 'CPF'], ['x', cpf(1)]]) }));
  deny(() => m.meta(1, semNada));
  deny(() => m.listBatches(1, restrito));
  const anyBatch = m.listBatches(1, admin)[0];
  assert.ok(m.listBatches(1, leitor).length);
  deny(() => m.createBatch(1, leitor, { entity: 'clientes', buf: csv([['Nome', 'CPF'], ['x', cpf(1)]]) }));
  deny(() => m.simulate(1, leitor, anyBatch.id));
  deny(() => m.undoBatch(1, leitor, anyBatch.id, { motivo: 'nao pode' }));
  // importador sem ser administrador importa lotes
  const b = load(importador, 'clientes', [['Nome', 'CPF'], ['Do Importador', cpf(601)]], ['nome', 'cpf_cnpj']);
  assert.equal(run(b, importador).status, 'importado');
  // outra empresa não vê nem usa os lotes da empresa 1, e o cliente da empresa 1 não existe para ela
  assert.throws(() => m.getBatch(2, outra, anyBatch.id), { status: 404 });
  assert.throws(() => m.simulate(2, outra, anyBatch.id), { status: 404 });
  assert.equal(m.listBatches(2, outra).length, 0);
  const k = load(outra, 'contratos', [['Contrato', 'Status', 'CPF', 'Início'], ['1/1', 'Aberto', cpf(101), '01/01/2024']], ['numero', 'situacao', 'cpf_cnpj_cliente', 'data_inicio']);
  m.simulate(2, outra, k.id);
  assert.match(lines(k, outra)[0][2], /não existe na SAL/);
  const c = load(outra, 'clientes', [['Nome', 'CPF'], ['Mesmo CPF outra empresa', cpf(101)]], ['nome', 'cpf_cnpj']);
  assert.equal(run(c, outra).summary.importaria, 1, 'o mesmo CPF em outra empresa não é duplicado');
  assert.equal(m.reconciliation(2, outra).por_entidade.find((x) => x.chave === 'contratos').sal_registros, 0);
  // HTTP
  const H = (u, p, opt = {}) => fetch(base + p, { ...opt, headers: { 'x-user': String(u), 'content-type': 'application/json', ...(opt.headers || {}) } });
  assert.equal((await H(4, '/lotes')).status, 403);
  assert.equal((await H(2, `/lotes/${anyBatch.id}/simular`, { method: 'POST' })).status, 403);
  assert.equal((await H(5, `/lotes/${anyBatch.id}`)).status, 404);
  assert.equal((await H(6, '/meta')).status, 403);
  const ok = await H(2, '/conferencia');
  assert.equal(ok.status, 200);
  const fd = new FormData();
  fd.append('entity', 'veiculos');
  fd.append('file', new Blob([csv([['Placa', 'Modelo'], ['TST9Z99', 'Carro HTTP']])]), 'v.csv');
  const up = await fetch(`${base}/lotes`, { method: 'POST', headers: { 'x-user': '1' }, body: fd });
  assert.equal(up.status, 200);
  const j = await up.json();
  assert.deepEqual(j.mapping, ['placa', 'modelo']);
  const rep = await H(1, `/lotes/${j.id}/relatorio.csv`);
  assert.match(rep.headers.get('content-type'), /text\/csv/);
});
