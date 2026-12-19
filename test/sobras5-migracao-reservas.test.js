// Sobras rodada 5 (frente 121) — Migração de dados M25: entidade "reservas futuras". Cada linha vira PEDIDO DE RESERVA
// "Aguardando análise" (nunca aprovado/confirmado), com a cotação da tabela atual; valor/código antigos nas observações.
// Simulação não grava; importar exige também reservas.criar; duplicada/recusada explicadas; desfazer apaga pedido,
// versões e histórico; trava se o pedido mudou; isolamento; o Lion não importa. Dados FICTÍCIOS.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-sobras5-migr-'));
let db, m, cat, crm, res;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const soImporta = U(3, 'agent', 1, '["migracao.ver","migracao.importar"]');
const outra = U(5, 'admin', 2);
const lion = { type: 'lion' };
const csv = (rows) => Buffer.from(rows.map((r) => r.join(';')).join('\r\n'), 'utf8');
const HEAD = ['CPF', 'Retirada', 'Devolucao', 'Modelo', 'Categoria', 'Km', 'Valor', 'Codigo', 'Obs'];
const MAP = ['cpf_cnpj_cliente', 'retirada', 'devolucao', 'modelo', 'categoria', 'km_pacote', 'valor_combinado', 'codigo_antigo', 'observacoes'];
let cust, mA;
const Y = new Date().getUTCFullYear() + 2;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  m = await import('../src/migracao.js');
  cat = await import('../src/lion/catalog.js');
  crm = await import('../src/crm/customers.js');
  res = await import('../src/lion/reservations.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const a of [admin, soImporta, outra]) {
    db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(a.user.id, a.user.name, `u${a.user.id}`, a.user.role, a.user.company_id);
    db.prepare('UPDATE users SET role = ?, company_id = ?, permissions = ? WHERE id = ?').run(a.user.role, a.user.company_id, a.user.permissions, a.user.id);
  }
  db.prepare('UPDATE vehicle_models SET active = 0 WHERE company_id = 1').run();
  const catA = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents, active) VALUES (1, 'T121M', 'Grupo Teste', 10000, 1)").run().lastInsertRowid);
  const catB = Number(db.prepare("INSERT INTO vehicle_categories (company_id, code, name, daily_cents, active) VALUES (1, 'T121N', 'Grupo Duplo', 10000, 1)").run().lastInsertRowid);
  mA = cat.saveModel(1, null, { category_id: catA, brand: 'Marca', model: 'Ficticio', daily_cents: 10000, units: 3 });
  cat.saveModel(1, null, { category_id: catB, brand: 'Marca', model: 'Duplo Um', daily_cents: 10000, units: 3 });
  cat.saveModel(1, null, { category_id: catB, brand: 'Marca', model: 'Duplo Dois', daily_cents: 10000, units: 3 });
  for (const c of [catA, catB]) cat.saveKmPrices(1, c, 0, { 1: 0, 100: 2000, 300: 4000, 1000: 6000 });
  cust = crm.createCustomer(1, admin, { name: 'Cliente Migrado', doc: '52998224725', phone: '65988887777' });
});

const load = (actor, rows) => {
  const b = m.createBatch(actor.user.company_id, actor, { entity: 'reservas_futuras', buf: csv([HEAD, ...rows]), fileName: 'reservas.csv' });
  m.setMapping(actor.user.company_id, actor, b.id, { mapping: MAP });
  return b;
};
const reqs = () => db.prepare('SELECT * FROM reservation_requests WHERE company_id = 1 ORDER BY id').all();

test('reservas futuras: aparece nas entidades; simulação não grava; linhas recusadas explicadas', () => {
  assert.ok(m.meta(1, admin).entities.reservas_futuras);
  const b = load(admin, [
    ['529.982.247-25', `10/01/${Y} 10:00`, `13/01/${Y} 10:00`, 'Marca Ficticio', '', '100', '450,00', 'LV-77', 'cliente antigo'],
    ['529.982.247-25', `10/02/${Y}`, `12/02/${Y} 09:00`, 'Ficticio', '', '100', '', '', ''], // sem hora da retirada
    ['529.982.247-25', '10/01/2020 10:00', '12/01/2020 10:00', 'Ficticio', '', '100', '', '', ''], // passado
    ['529.982.247-25', `10/03/${Y} 10:00`, `12/03/${Y} 10:00`, '', 'Grupo Duplo', '100', '', '', ''], // categoria com 2 modelos
    ['529.982.247-25', `10/04/${Y} 10:00`, `12/04/${Y} 10:00`, '', 'Grupo Teste', '250', '', '', ''], // km inválido
    ['111.444.777-35', `10/05/${Y} 10:00`, `12/05/${Y} 10:00`, 'Ficticio', '', '100', '', '', ''], // cliente não importado
    ['529.982.247-25', `10/01/${Y} 10:00`, `13/01/${Y} 10:00`, 'Marca Ficticio', '', '100', '', '', ''], // repetida no arquivo
  ]);
  const n0 = reqs().length;
  const s = m.simulate(1, admin, b.id).summary;
  assert.equal(reqs().length, n0, 'simulação não grava');
  assert.equal(s.importaria, 1);
  assert.equal(s.recusada, 6);
  const why = m.batchLines(1, admin, b.id).list.map((x) => x.reason || '');
  assert.match(why[1], /hora não informada/);
  assert.match(why[2], /já passou/);
  assert.match(why[3], /2 modelos ativos/);
  assert.match(why[4], /pacote de km/);
  assert.match(why[5], /não existe na SAL/);
  assert.match(why[6], /repetida no arquivo/);
});

test('importar: Lion e outra empresa barrados; vira pedido "Aguardando análise" com cotação atual; duplicado na reimportação; desfazer apaga tudo', () => {
  const rows = [['529.982.247-25', `10/01/${Y} 10:00`, `13/01/${Y} 10:00`, 'Marca Ficticio', '', '100', '450,00', 'LV-77', 'cliente antigo']];
  const b0 = load(soImporta, rows); // agente com migracao.importar (reservas.criar vem no padrão do agente)
  assert.throws(() => m.simulate(1, lion, b0.id), (e) => e.status === 403 || e.name === 'PermissionError');
  assert.throws(() => m.simulate(2, outra, b0.id), { code: 'NAO_ENCONTRADO' });
  const b = load(admin, rows);
  m.simulate(1, admin, b.id);
  const out = m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' });
  assert.equal(out.summary.importaria, 1);
  const r = reqs().find((x) => x.migr_batch_id === b.id);
  assert.equal(r.status, 'solicitada', 'aguardando análise — nunca aprovado/confirmado');
  assert.equal(r.approved_by, null);
  assert.equal(r.model_id, mA);
  assert.equal(r.customer_id, cust.id);
  assert.equal(r.start_at, Math.floor(Date.parse(`${Y}-01-10T10:00:00-04:00`) / 1000));
  assert.equal(r.total_cents, JSON.parse(r.quote_json).totalCents, 'cotação da tabela atual');
  assert.match(r.notes, /IMPORTADO DO SISTEMA ANTIGO/);
  assert.match(r.notes, /LV-77/);
  assert.match(r.notes, /R\$\s?450,00/);
  assert.ok(db.prepare("SELECT 1 FROM reservation_events WHERE request_id = ? AND action = 'importado_migracao'").get(r.id));
  // mesmo arquivo de novo: duplicada
  const b2 = load(admin, rows);
  assert.equal(m.simulate(1, admin, b2.id).summary.duplicada, 1);
  // conferência: lado SAL conta o pedido importado (os lotes só simulados entram no lado arquivo)
  const conf = m.reconciliation(1, admin).por_entidade.find((x) => x.chave === 'reservas_futuras');
  assert.equal(conf.sal_registros, 1);
  assert.equal(conf.sal_soma_cents, 0, 'valor antigo só nas observações');
  // desfazer: apaga pedido, versões e histórico
  assert.equal(m.undoPreview(1, admin, b.id).can_undo, true);
  m.undoBatch(1, admin, b.id, { motivo: 'teste de desfazer' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_requests WHERE id = ?').get(r.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_versions WHERE request_id = ?').get(r.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_events WHERE request_id = ?').get(r.id).n, 0);
});

test('desfazer trava se a equipe já mexeu no pedido importado', () => {
  const rows = [['529.982.247-25', `10/06/${Y} 10:00`, `13/06/${Y} 10:00`, 'Marca Ficticio', '', '300', '', '', '']];
  const b = load(admin, rows);
  m.simulate(1, admin, b.id);
  m.importBatch(1, admin, b.id, { confirmacao: 'IMPORTAR' });
  const r = reqs().find((x) => x.migr_batch_id === b.id);
  res.decide(1, U(1, 'admin'), r.id, 'rejeitar', 'cliente desistiu');
  db.prepare('UPDATE reservation_requests SET updated_at = updated_at + 1 WHERE id = ?').run(r.id); // a decisão pode cair no mesmo segundo do teste
  const p = m.undoPreview(1, admin, b.id);
  assert.equal(p.can_undo, false);
  assert.throws(() => m.undoBatch(1, admin, b.id, { motivo: 'tentar desfazer' }), { code: 'NAO_DESFAZ' });
});
