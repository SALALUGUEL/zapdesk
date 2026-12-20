// Frente 137 — SAL CORE + QUALITY: índices medidos (migração 137_indices) usados pelas consultas das listas/painéis,
// rentabilidade agrupada por carro (mesmo resultado, multa pelo id e pela placa contada uma vez), auditoria com o ator
// das rotas ({ type: 'user', user }) gravando a pessoa, composição de custos da licitação e funil do CRM auditados,
// segregação de funções na OS (quem enviou o orçamento não aprova) e conferência de integridade (só leitura,
// seguranca.ver, isolada por empresa, Lion barrado). Rodar: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-137-'));
let db, tenancy, idx, integ, ordens, frota, rent, tender, store, crm;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const abre = U(2, 'agent', 1, '["manutencao.ver","manutencao.editar","manutencao.aprovar"]');
const envia = U(3, 'agent', 1, '["manutencao.ver","manutencao.editar","manutencao.aprovar"]');
const gestor = U(4, 'agent', 1, '["manutencao.ver","manutencao.aprovar"]');
const atendente = U(6);
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const hoje = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id').all(action);
const plano = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join(' | ');

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  tenancy = await import('../src/core/tenancy.js');
  idx = await import('../src/core/indices-137.js');
  integ = await import('../src/core/integridade.js');
  ordens = await import('../src/frota/ordens.js');
  frota = await import('../src/frota/store.js');
  rent = await import('../src/frota/rentabilidade.js');
  tender = await import('../src/licitacoes/tender.js');
  store = await import('../src/licitacoes/store.js');
  crm = await import('../src/crm/customers.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, c] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, c);
});

test('migração 137: todos os índices existem e as consultas das listas/painéis passam a usá-los (sem varrer a tabela)', () => {
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '137_indices'").get());
  for (const [name] of idx.INDICES_137) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(name), name);
  // CRM: as contagens por cliente não varrem pedidos nem oportunidades
  const cli = plano(`SELECT c.id, (SELECT COUNT(*) FROM opportunities o WHERE o.customer_id = c.id AND o.stage NOT IN ('ganho','perdido')),
    (SELECT COUNT(*) FROM reservation_requests r WHERE r.customer_id = c.id) FROM customers c WHERE c.company_id = 1 ORDER BY c.updated_at DESC LIMIT 200`);
  assert.doesNotMatch(cli, /SCAN (o|r)\b/, cli);
  assert.match(cli, /idx137_resv_customer/);
  // auditoria: histórico de um registro e lista mais recente
  assert.match(plano("SELECT id FROM audit_log WHERE company_id = 1 AND entity = 'invoice' AND entity_id = '5' ORDER BY id DESC LIMIT 1"), /idx137_audit_entity/);
  assert.doesNotMatch(plano('SELECT id FROM audit_log a WHERE a.company_id = 1 ORDER BY a.id DESC LIMIT 100'), /TEMP B-TREE/);
  // Rentabilidade: lançamentos pela competência (mesma expressão de src/frota/rentabilidade.js)
  assert.match(plano(`SELECT plate FROM fin_entries WHERE company_id = 1 AND plate IS NOT NULL AND status != 'cancelado'
    AND COALESCE(due_date, date(created_at, 'unixepoch', '-4 hours')) BETWEEN '2026-01-01' AND '2026-01-31'`), /idx137_fin_competencia/);
  assert.ok(fs.readFileSync('src/frota/rentabilidade.js', 'utf8').includes("COALESCE(due_date, date(created_at, 'unixepoch', '-4 hours')) BETWEEN ? AND ?"), 'a expressão do índice é a mesma da consulta');
  // painéis: pedidos por período; Frota: saída aberta e OS abertas de cada carro; atendimento: Fila ordenada
  assert.match(plano('SELECT COUNT(*) FROM reservation_requests WHERE company_id = 1 AND created_at >= 1 AND created_at < 2'), /idx137_resv_created/);
  assert.match(plano('SELECT * FROM fleet_uses WHERE vehicle_id = 1 AND returned_at IS NULL ORDER BY start_date DESC, id DESC LIMIT 1'), /idx137_fleet_use_open/);
  assert.match(plano("SELECT * FROM fleet_work_orders WHERE vehicle_id = 1 AND status IN ('aberta','orcamento')"), /idx137_fwo_vehicle_status/);
  assert.doesNotMatch(plano("SELECT c.id FROM chats c WHERE c.status = 'fila' ORDER BY c.last_at DESC LIMIT 300"), /TEMP B-TREE/);
  // rodar de novo não quebra (IF NOT EXISTS) e nada foi apagado
  for (const [name, table, cols] of idx.INDICES_137) db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}${cols}`);
});

test('auditoria: ator no formato das rotas ({ type, user }) grava a pessoa (antes ficava sem actor_id)', () => {
  tenancy.audit(1, U(7), 'teste137.formato_rota', 'x', 1, null);
  tenancy.audit(1, { type: 'user', id: 8 }, 'teste137.formato_id', 'x', 1, null);
  tenancy.audit(1, lion, 'teste137.lion', 'x', 1, null);
  assert.equal(audits('teste137.formato_rota')[0].actor_id, '7');
  assert.equal(audits('teste137.formato_id')[0].actor_id, '8');
  assert.equal(audits('teste137.lion')[0].actor_id, null);
  // caso real: cliente criado pelo CRM com o ator da rota
  const id = crm.createCustomer(1, admin, { name: 'Cliente Auditoria', doc: '52998224725', phone: '65999990000' });
  const a = db.prepare("SELECT actor_id FROM audit_log WHERE action = 'crm.cliente_criado' AND entity_id = ?").get(String(id.id ?? id));
  assert.equal(a.actor_id, '1');
});

test('CRM: oportunidade criada e mudança de etapa ficam na auditoria (com motivo da perda)', () => {
  const c = crm.createCustomer(1, admin, { name: 'Empresa Funil', doc: '11222333000181', type: 'pj' });
  const cid = c.id ?? c;
  const oid = crm.saveOpportunity(1, admin, null, { customer_id: cid, title: 'Frota de 10 carros', value_cents: 500000 });
  assert.equal(JSON.parse(audits('crm.oportunidade_criada').at(-1).detail).valor_cents, 500000);
  crm.saveOpportunity(1, admin, oid, { stage: 'perdido', lost_reason: 'Preço' });
  const d = JSON.parse(audits('crm.oportunidade_etapa').at(-1).detail);
  assert.deepEqual([d.de, d.para, d.motivo], ['novo', 'perdido', 'Preço']);
  assert.equal(audits('crm.oportunidade_etapa').at(-1).actor_id, '1');
});

test('licitação: incluir, alterar e remover custo da composição de preço fica na auditoria', () => {
  const b = store.createBid(1, admin, { organ: 'Prefeitura de Cuiabá', vehicles: 5, status: 'analise' });
  const comp = tender.addCost(1, admin, b.id, { kind: 'veiculo_mes', description: 'Depreciação', value: '1.000,00' });
  const item = (comp.items || comp.costs || comp.lines || []).find((x) => x.description === 'Depreciação')
    || db.prepare('SELECT * FROM gov_bid_costs WHERE bid_id = ?').get(b.id);
  tender.updateCost(1, admin, item.id, { value: '1.200,00' });
  tender.removeCost(1, admin, item.id);
  const l = audits('licitacao.composicao_custo').filter((a) => a.entity_id === String(b.id)).map((a) => JSON.parse(a.detail));
  assert.deepEqual(l.map((x) => x.acao), ['incluido', 'alterado', 'removido']);
  assert.equal(l[0].valor_cents, 100000);
  assert.equal(l[1].antes.value_cents, 100000);
  assert.equal(l[1].depois.value_cents, 120000);
  // outra empresa não mexe (404) e não gera auditoria
  assert.throws(() => tender.addCost(2, outra, b.id, { kind: 'veiculo_mes', description: 'x', value: '1,00' }), /não encontrad/i);
  assert.equal(audits('licitacao.composicao_custo').filter((a) => a.company_id === 2).length, 0);
});

test('OS: quem ENVIOU o orçamento também é solicitante — não aprova o próprio envio (como na Compra); outra pessoa aprova', () => {
  const v = frota.createVehicle(1, admin, { plate: 'SOD1A37', brand: 'Fiat', model: 'Argo', km: 10000 });
  const w = ordens.createOrder(1, abre, { vehicle_id: v.id, kind: 'corretiva', problem: 'Barulho no freio', supplier_name: 'Oficina X', supplier_doc: '11.444.777/0001-61' });
  ordens.setItems(1, envia, w.id, [{ kind: 'servico', description: 'Mão de obra', qty: '1', unit: '200,00' }]);
  ordens.submitQuote(1, envia, w.id);
  assert.throws(() => ordens.approve(1, envia, w.id, { total_cents: 20000 }), { code: 'AUTOAPROVACAO' });
  assert.throws(() => ordens.approve(1, abre, w.id, { total_cents: 20000 }), { code: 'AUTOAPROVACAO' });
  assert.throws(() => ordens.approve(1, lion, w.id, { total_cents: 20000 }), /Lion|pessoa|permiss/i);
  const ok = ordens.approve(1, gestor, w.id, { total_cents: 20000 });
  assert.equal(ok.status, 'aprovada');
});

test('rentabilidade agrupada por carro: mesmos números; multa achada pelo id e pela placa conta uma vez', () => {
  const a = frota.createVehicle(1, admin, { plate: 'REN1A37', brand: 'Fiat', model: 'Mobi', km: 1000 });
  const b = frota.createVehicle(1, admin, { plate: 'REN2B37', brand: 'Fiat', model: 'Mobi', km: 1000 });
  const d = hoje(); const t = Math.floor(Date.now() / 1000);
  // multa não cobrada no carro A: com vehicle_id E placa iguais (antes do agrupamento era 1 linha; continua 1)
  db.prepare("INSERT INTO fleet_fines (company_id, plate, vehicle_id, infraction_date, amount_cents, charge, created_at, updated_at) VALUES (1, 'REN1A37', ?, ?, 19523, 'nao_cobrar', ?, ?)").run(a.id, d, t, t);
  // multa só pela placa (vehicle_id nulo) no carro B
  db.prepare("INSERT INTO fleet_fines (company_id, plate, vehicle_id, infraction_date, amount_cents, charge, created_at, updated_at) VALUES (1, 'REN2B37', NULL, ?, 8000, 'nao_cobrar', ?, ?)").run(d, t, t);
  // receita (cliente) e custo (fornecedor) com a placa; custo da OS (source manutencao) não entra de novo
  for (const [aud, cents, src, plate] of [['cliente', 30000, 'manual', 'REN1A37'], ['fornecedor', 5000, 'manual', 'REN1A37'], ['fornecedor', 7000, 'manutencao', 'REN1A37'], ['cliente', 12000, 'manual', 'REN2B37']]) {
    db.prepare(`INSERT INTO fin_entries (company_id, audience, doc, description, amount_cents, due_date, status, source, plate, created_at, updated_at) VALUES (1, ?, '52998224725', 'x', ?, ?, 'aberto', ?, ?, ?, ?)`).run(aud, cents, d, src, plate, t, t);
  }
  const r = rent.profitability(1, { preset: 'mes' });
  const la = r.list.find((x) => x.id === a.id); const lb = r.list.find((x) => x.id === b.id);
  assert.deepEqual([la.revenue_cents, la.supplier_cents, la.fines_cents], [30000, 5000, 19523]);
  assert.deepEqual([lb.revenue_cents, lb.fines_cents], [12000, 8000]);
  assert.equal(r.totals.fines_cents, r.list.reduce((s, x) => s + x.fines_cents, 0));
});

test('integridade: só leitura, aponta inconsistências da própria empresa; atendente, Lion e outra empresa não veem', () => {
  assert.throws(() => integ.verificarIntegridade(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => integ.verificarIntegridade(1, lion), { code: 'SEM_PERMISSAO' });
  const antes = integ.verificarIntegridade(1, admin);
  assert.ok(antes.itens.length >= 10);
  assert.ok(antes.itens.every((x) => !x.erro), JSON.stringify(antes.itens.filter((x) => x.erro)));
  // carro marcado "locado" sem saída em aberto (situação mexida à mão)
  const v = frota.createVehicle(1, admin, { plate: 'INT1A37', brand: 'Fiat', model: 'Mobi', km: 1000 });
  db.prepare("UPDATE fleet_vehicles SET status = 'locado' WHERE id = ?").run(v.id);
  // lançamento pago sem data
  const t = Math.floor(Date.now() / 1000);
  const fe = Number(db.prepare("INSERT INTO fin_entries (company_id, audience, doc, description, amount_cents, status, created_at, updated_at) VALUES (1, 'cliente', '52998224725', 'x', 100, 'pago', ?, ?)").run(t, t).lastInsertRowid);
  const total = (r, k) => r.itens.find((x) => x.key === k).total;
  const depois = integ.verificarIntegridade(1, admin);
  assert.equal(depois.ok, false);
  assert.equal(total(depois, 'veiculo_locado_sem_saida'), total(antes, 'veiculo_locado_sem_saida') + 1);
  assert.ok(depois.itens.find((x) => x.key === 'veiculo_locado_sem_saida').exemplos.includes(v.id));
  assert.ok(depois.itens.find((x) => x.key === 'pago_sem_data').exemplos.includes(fe));
  // outra empresa: não enxerga os problemas da empresa 1
  const o = integ.verificarIntegridade(2, outra);
  assert.equal(total(o, 'veiculo_locado_sem_saida'), 0);
  assert.equal(total(o, 'pago_sem_data'), 0);
  // nada foi alterado pela conferência
  assert.equal(db.prepare('SELECT status FROM fleet_vehicles WHERE id = ?').pluck().get(v.id), 'locado');
  assert.equal(db.prepare('SELECT status FROM fin_entries WHERE id = ?').pluck().get(fe), 'pago');
});
