// Frente 214 — P-209i: a inadimplência do painel de indicadores passa a somar os títulos a receber MIGRADOS (contas a
// receber em aberto do sistema anterior), com a conta explicada na tela. A conta da Diretoria continua a dela (qual das
// duas vale é decisão do dono, P-207j): aqui as duas são calculadas sobre os mesmos dados e a diferença fica documentada.
// Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-214d-'));
let db, bi, orc, dir;
const U = (id, role = 'agent', company_id = 1, permissions = []) => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin');
const M = { from: '2025-03-01', to: '2025-03-31' };
let un1, un2, ent;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  bi = await import('../src/bi.js');
  orc = await import('../src/orcamento.js');
  dir = await import('../src/diretoria.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra-214d', 0)").run();
  db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (1, 'U1', 'u214d1', 'x', 'admin', 1, '[]')").run();
  const ins = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  un1 = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Cuiabá', 1, 0, 0)");
  un2 = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 1, 0, 0)");
  ent = ins("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Exemplo LTDA', 'Exemplo', '11222333000181', 0, 1, 0, 0)");
  ins("INSERT INTO fleet_vehicles (company_id, plate, category, unit_id, status, created_at, updated_at) VALUES (1, 'AAA1A11', 'Econômico', ?, 'disponivel', 0, 0)", un1);
  ins("INSERT INTO fleet_vehicles (company_id, plate, category, unit_id, status, created_at, updated_at) VALUES (1, 'BBB2B22', 'SUV', ?, 'disponivel', 0, 0)", un2);
  // faturas emitidas na plataforma, vencidas em março/2025: 700,00 paga + 300,00 em aberto → 30% (a conta de antes)
  const cols = db.prepare('PRAGMA table_info(invoices)').all();
  const fatura = (number, status, cents, due) => {
    const v = { company_id: 1, entity_id: ent, number, status, customer_doc: '52998224725', customer_name: 'Cliente Fictício', total_cents: cents, issue_date: '2025-02-20', due_date: due, paid_at: status === 'paga' ? due : null, created_at: 0, updated_at: 0 };
    for (const c of cols) if (c.notnull && c.dflt_value == null && !c.pk && !(c.name in v)) v[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : '';
    const ks = Object.keys(v).filter((k) => cols.some((c) => c.name === k));
    return ins(`INSERT INTO invoices (${ks.join(', ')}) VALUES (${ks.map(() => '?').join(', ')})`, ...ks.map((k) => v[k]));
  };
  fatura(1, 'paga', 70000, '2025-03-10'); fatura(2, 'emitida', 30000, '2025-03-20'); fatura(3, 'cancelada', 99900, '2025-03-15');
  // títulos de clientes no Financeiro
  const titulo = (cid, source, status, cents, due, { received = null, plate = null, audience = 'cliente' } = {}) => ins(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, received_cents, due_date, status, source, plate, visible, created_at, updated_at)
    VALUES (?, ?, '52998224725', 'Cliente Fictício', 'Título', ?, ?, ?, ?, ?, ?, 0, 0, 0)`, cid, audience, cents, received, due, status, source, plate);
  titulo(1, 'migracao', 'aberto', 500000, '2025-03-05', { plate: 'AAA1A11' });               // migrado em aberto: R$ 5.000,00
  titulo(1, 'migracao_fatura', 'aberto', 200000, '2025-03-12', { received: 50000, plate: 'BBB2B22' }); // parcela migrada com R$ 500 recebidos: saldo R$ 1.500
  titulo(1, 'migracao', 'pago', 100000, '2025-03-08');                                       // migrado já pago
  titulo(1, 'migracao', 'cancelado', 777700, '2025-03-09');                                  // cancelado: fora
  titulo(1, 'migracao', 'aberto', 40000, '2025-04-15');                                      // vence fora do período
  titulo(1, 'faturamento', 'aberto', 30000, '2025-03-20');                                   // cobrança da fatura 2: NÃO soma de novo
  titulo(1, 'manual', 'aberto', 12300, '2025-03-11');                                        // lançamento manual: não é migrado
  titulo(1, 'migracao', 'aberto', 55500, '2025-03-11', { audience: 'fornecedor' });          // conta a pagar migrada: não é inadimplência de cliente
  titulo(2, 'migracao', 'aberto', 900000, '2025-03-05');                                     // outra empresa
});
after(() => { try { db.close(); } catch { /* já fechado */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('P-209i: a inadimplência soma as faturas emitidas aqui e os títulos migrados — sem contar a cobrança da fatura em dobro', () => {
  const o = bi.overdueStats(1, M);
  // faturas: vencido 1.000,00, aberto 300,00 | migrados: vencido 5.000 + 2.000 + 1.000 = 8.000,00, aberto 5.000 + 1.500 = 6.500,00
  assert.deepEqual(o.so_faturas, { vencidas_cents: 100000, aberto_cents: 30000, pago_cents: 70000, inadimplencia: 0.3, faturas: 2, faturas_abertas: 1 });
  assert.deepEqual(o.migrados, { titulos: 3, titulos_abertos: 2, vencidas_cents: 800000, aberto_cents: 650000, pago_cents: 150000, considerados: true });
  assert.equal(o.vencidas_cents, 900000);
  assert.equal(o.aberto_cents, 680000);
  assert.equal(o.pago_cents, 220000);
  assert.ok(Math.abs(o.inadimplencia - 680000 / 900000) < 0.001, 'em aberto ÷ valor vencido');
  assert.equal(o.faturas, 2, 'a contagem de faturas continua só de faturas');
  // outra empresa não entra, e a empresa 2 só vê o dela
  assert.equal(bi.overdueStats(2, M).migrados.vencidas_cents, 900000);
});

test('P-209i: sem título migrado o número é exatamente o de antes (só faturas)', () => {
  const fev = bi.overdueStats(1, { from: '2025-02-01', to: '2025-02-28' });
  assert.equal(fev.migrados.titulos, 0);
  assert.equal(fev.inadimplencia, fev.so_faturas.inadimplencia);
  db.prepare("UPDATE fin_entries SET source = 'x_' || source WHERE company_id = 1 AND source LIKE 'migracao%'").run();
  const o = bi.overdueStats(1, M);
  assert.equal(o.inadimplencia, 0.3); assert.equal(o.vencidas_cents, 100000); assert.equal(o.aberto_cents, 30000);
  db.prepare("UPDATE fin_entries SET source = substr(source, 3) WHERE company_id = 1 AND source LIKE 'x_migracao%'").run();
});

test('P-209i: filtro de unidade vale para os migrados (pela placa); filtro de CNPJ deixa os migrados de fora e a tela diz isso', () => {
  const soCuiaba = bi.overdueStats(1, M, null, [un1]);
  assert.equal(soCuiaba.migrados.vencidas_cents, 500000, 'só o título do carro de Cuiabá');
  const soVG = bi.overdueStats(1, M, null, [un2]);
  assert.equal(soVG.migrados.aberto_cents, 150000);
  const porCnpj = bi.overdueStats(1, M, ent);
  assert.equal(porCnpj.migrados.considerados, false);
  assert.equal(porCnpj.vencidas_cents, 100000);
  assert.equal(porCnpj.inadimplencia, 0.3);
  assert.match(bi.overdueExplain(porCnpj), /Com o filtro de empresa \(CNPJ\), os títulos migrados ficam de fora/);
});

test('P-209i: a conta aparece explicada no painel de indicadores e no relatório por mês', () => {
  const r = bi.indicators(1, admin, M);
  const item = r.items.find((x) => x.key === 'inadimplencia');
  assert.ok(Math.abs(item.atual - 680000 / 900000) < 0.001);
  assert.equal(item.better, 'down');
  assert.match(item.label, /faturas e títulos migrados/);
  assert.match(item.nota, /^Conta: em aberto ÷ valor que venceu no período, até ontem/);
  assert.match(item.nota, /venceu no período R\$ 9\.000,00 \(faturas emitidas aqui R\$ 1\.000,00 \+ títulos migrados R\$ 8\.000,00\)/);
  assert.match(item.nota, /continua em aberto R\$ 6\.800,00 \(faturas R\$ 300,00 \+ migrados R\$ 6\.500,00\)/);
  assert.match(item.nota, /A Diretoria mostra outro número/);
  const rel = orc.runReport(1, admin, 'kpi_inadimplencia', M);
  assert.deepEqual(rel.rows[0], ['2025-03', 2, 900000, 220000, 680000, 1, rel.rows[0][6], 3, 800000, 650000]);
  assert.deepEqual(rel.columns.slice(-3).map((c) => c[0] ?? c.label ?? c), ['Títulos migrados vencidos', 'Migrados: valor vencido', 'Migrados: em aberto']);
  assert.match(rel.note, /títulos a receber migrados/);
  assert.match(fs.readFileSync(path.resolve('public/bi.js'), 'utf8'), /x\.nota \?/, 'a tela mostra a nota do indicador');
});

test('P-209i × P-207j: Diretoria e indicadores continuam com contas DIFERENTES sobre os mesmos dados (não unificado; diferença documentada)', () => {
  const painel = dir.painel ? dir.painel(1, admin, { periodo: 'custom', from: M.from, to: M.to }) : dir.board(1, admin, { periodo: 'custom', from: M.from, to: M.to });
  const i = (painel.blocos || painel).inadimplencia;
  assert.equal(i.permitido, true);
  // Diretoria: situação de HOJE, todas as cobranças de cliente em aberto no Financeiro (migradas, manuais e de fatura):
  // vencido = 5.000 + 1.500 (saldo) + 400 + 300 + 123 = 7.323,00; nada a vencer → 100%
  assert.equal(i.vencido_cents, 500000 + 150000 + 40000 + 30000 + 12300);
  assert.equal(i.pct_inadimplencia, 100);
  assert.match(i.fonte, /vencido ÷ \(vencido \+ a vencer em 180 dias\)/);
  // Indicadores: 75,6% no mesmo banco — a base é "o que venceu no período" (inclui o que já foi pago)
  const bi75 = bi.overdueStats(1, M).inadimplencia;
  assert.ok(bi75 > 0.75 && bi75 < 0.76);
  assert.notEqual(Math.round(bi75 * 1000) / 10, i.pct_inadimplencia);
});
