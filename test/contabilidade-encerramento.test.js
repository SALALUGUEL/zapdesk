// Contabilidade — fechamento do mês: provisões configuráveis (folha informada, recebíveis vencidos, valor fixo;
// reversão no mês seguinte), depreciação dos veículos da frota, encerramento do resultado (zera receitas, custos e
// despesas contra a conta de apuração; DRE continua mostrando o resultado), bloqueio opcional e reabertura só pelo
// administrador com motivo. Tudo RASCUNHO, idempotente, isolado por empresa; o Lion não gera nada.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afastarDaViradaDoDia } from './apoio-relogio.js';

// 189: este arquivo calcula o mês/dia de "hoje" no começo e confere contra o que os módulos calculam depois; se o dia (e o
// mês) virasse no meio, os dois lados ficavam em meses diferentes. Na última meia hora do dia o relógio é atrasado 30 min.
afastarDaViradaDoDia();

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-contabil-enc-'));

let db, ct, emp, fin, frota, server, base, salId, filialId;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["contabil.ver"]');
const contador = U(3, 'agent', 1, '["contabil.ver","contabil.lancar"]');
const fechador = U(4, 'agent', 1, '["contabil.ver","contabil.lancar","contabil.fechar"]');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const acc = (code, cid = 1) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = ? AND code = ?').pluck().get(cid, code);
const L = (code, debit, credit) => ({ account_id: acc(code), debit: debit || '', credit: credit || '' });
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const addMonths = (p, n) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const monthEnd = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const CUR = today().slice(0, 7);
const P1 = addMonths(CUR, -2); // mês retrasado
const P2 = addMonths(CUR, -1); // mês passado
const linesOf = (entryId) => db.prepare('SELECT a.code, l.debit_cents AS d, l.credit_cents AS c FROM acc_lines l JOIN acc_accounts a ON a.id = l.account_id WHERE l.entry_id = ? AND l.removed_at IS NULL ORDER BY l.position').all(entryId);
const entry = (id) => db.prepare('SELECT * FROM acc_entries WHERE id = ?').get(id);
const countEntries = (cid = 1) => db.prepare('SELECT COUNT(*) FROM acc_entries WHERE company_id = ?').pluck().get(cid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  ct = await import('../src/contabilidade.js');
  emp = await import('../src/empresas.js');
  fin = await import('../src/financeiro.js');
  frota = await import('../src/frota/store.js');
  await import('../src/frota/rentabilidade.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  salId = emp.defaultEntity(1).id;
  filialId = emp.createEntity(1, admin, { razao: 'SAL Filial Teste Ltda', fantasia: 'SAL Filial', cnpj: '11222333000181' }).id;
  emp.createEntity(2, outra, { razao: 'Outra Locadora Ltda', cnpj: '11444777000161' });
  ct.seedSuggested(1, contador);
  ct.seedSuggested(2, outra);
  ct.createAccount(1, contador, { code: '2.1.2.03', name: 'Provisão de férias e 13º', type: 'passivo' });
  ct.createAccount(1, contador, { code: '2.1.5.03', name: 'Outras provisões', type: 'passivo' });
  ct.createAccount(1, contador, { code: '1.1.2.91', name: '(−) Provisão para devedores duvidosos', type: 'ativo', nature: 'credora' });
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: contador.user, 4: fechador.user, 6: outra.user };
  app.use('/api/contabil', (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); }, ct.contabilRouter({ auth: (req, res, next) => next() }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/contabil`;
});
after(() => { server?.close(); });

test('o Lion e quem só vê não geram nada; migração 068 só adiciona', () => {
  for (const t of ['acc_settings', 'acc_provision_models', 'acc_provision_runs', 'acc_vehicle_depr', 'acc_closings']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t), t);
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '068_contabilidade_provisoes_encerramento'").get());
  const before = countEntries();
  for (const fn of [
    () => ct.generateProvisions(1, lion, { period: P1 }), () => ct.generateVehicleDepreciation(1, lion, { period: P1 }),
    () => ct.generateClosing(1, lion, { entity_id: salId, from: P1, to: P1 }), () => ct.closingOverview(1, lion),
    () => ct.createProvisionModel(1, lion, { name: 'Férias', kind: 'folha' }), () => ct.saveClosingSettings(1, lion, { veic_life_months: '12' }),
    () => ct.generateProvisions(1, leitor, { period: P1 }), () => ct.generateClosing(1, leitor, { entity_id: salId, from: P1 }),
    () => ct.createProvisionModel(1, leitor, { name: 'Férias', kind: 'folha' }), () => ct.lockClosing(1, contador, 1),
  ]) assert.throws(fn, { code: 'SEM_PERMISSAO' });
  assert.equal(countEntries(), before, 'nenhum lançamento criado');
  assert.ok(ct.closingOverview(1, leitor, { entity_id: salId }).months.length, 'quem só vê enxerga o quadro');
});

test('provisão sobre a folha informada: modelo nasce vazio; prévia → confirmação → rascunho idempotente', () => {
  const m = ct.createProvisionModel(1, contador, { name: 'Provisão de férias e 13º', kind: 'folha' });
  assert.equal(m.rate_ppm, null, 'nenhum percentual pré-preenchido');
  assert.equal(m.entity_id, salId);
  assert.deepEqual(m.missing, ['conta de débito', 'conta de crédito', 'percentual']);
  let r = ct.generateProvisions(1, contador, { period: P1 });
  assert.equal(r.created, 0);
  assert.equal(r.items[0].status, 'pendente');
  assert.match(r.items[0].reason, /percentual/);
  assert.throws(() => ct.updateProvisionModel(1, contador, m.id, { debit_account_id: acc('5.1.02'), credit_account_id: acc('5.1.02') }), { code: 'CONTAS_IGUAIS' });
  assert.throws(() => ct.updateProvisionModel(1, contador, m.id, { rate_pct: '120' }), { code: 'PERCENTUAL_INVALIDO' });
  ct.updateProvisionModel(1, contador, m.id, { debit_account_id: acc('5.1.02'), credit_account_id: acc('2.1.2.03'), rate_pct: '11,1111', legal_ref: 'CLT (férias + 1/3) e Lei 4.090/62 (13º)' });
  r = ct.generateProvisions(1, contador, { period: P1 });
  assert.match(r.items[0].reason, /folha do mês/, 'sem a folha informada fica pendente');
  const before = countEntries();
  r = ct.generateProvisions(1, contador, { period: P1, bases: { [m.id]: 'R$ 10.000,00' }, dry: '1' });
  assert.equal(r.items[0].status, 'novo');
  assert.equal(r.items[0].amount_cents, 111111, '10.000,00 × 11,1111% = 1.111,11');
  assert.equal(countEntries(), before, 'prévia não grava');
  r = ct.generateProvisions(1, contador, { period: P1, bases: { [m.id]: 'R$ 10.000,00' } });
  assert.equal(r.created, 1);
  const e = entry(r.ids[0]);
  assert.equal(e.status, 'rascunho', 'nada é lançado sozinho');
  assert.equal(e.origin, 'provisao');
  assert.equal(e.date, monthEnd(P1));
  assert.deepEqual(linesOf(e.id), [{ code: '5.1.02', d: 111111, c: 0 }, { code: '2.1.2.03', d: 0, c: 111111 }]);
  r = ct.generateProvisions(1, contador, { period: P1, bases: { [m.id]: '20.000,00' } });
  assert.equal(r.created, 0, 'idempotente por modelo/mês');
  assert.equal(r.items[0].status, 'ja_gerado');
  // descartar libera; restaurar o antigo depois de gerar de novo é recusado (não duplica)
  ct.discardDraft(1, contador, e.id, { reason: 'folha errada' });
  r = ct.generateProvisions(1, contador, { period: P1, bases: { [m.id]: '9.000,00' } });
  assert.equal(r.created, 1);
  assert.equal(entry(r.ids[0]).total_cents, 100000);
  assert.throws(() => ct.restoreDraft(1, contador, e.id), { code: 'JA_GERADO_DE_NOVO' });
  assert.equal(db.prepare('SELECT COUNT(*) FROM acc_provision_runs WHERE company_id = 1 AND model_id = ?').pluck().get(m.id), 1);
  assert.throws(() => ct.generateProvisions(1, contador, { period: addMonths(CUR, 1) }), { code: 'PERIODO_FUTURO' });
  ct.updateProvisionModel(1, contador, m.id, { active: '0' });
});

test('provisão de valor fixo com reversão no mês seguinte e devedores duvidosos sobre recebíveis vencidos', () => {
  const fx = ct.createProvisionModel(1, contador, { name: 'Provisão de contingências', kind: 'valor_fixo', debit_account_id: acc('5.1.07'), credit_account_id: acc('2.1.5.03'), amount: '500,00', reverse_next: '1' });
  let r = ct.generateProvisions(1, contador, { period: P1 });
  const p1 = r.items.find((i) => i.model_id === fx.id && i.type === 'provisao');
  assert.equal(p1.status, 'criado');
  r = ct.generateProvisions(1, contador, { period: P2, dry: '1' });
  const rev = r.items.find((i) => i.model_id === fx.id && i.type === 'reversao');
  assert.equal(rev.status, 'novo');
  assert.equal(rev.date, `${P2}-01`);
  r = ct.generateProvisions(1, contador, { period: P2 });
  const revId = r.items.find((i) => i.model_id === fx.id && i.type === 'reversao').entry_id;
  assert.deepEqual(linesOf(revId), [{ code: '5.1.07', d: 0, c: 50000 }, { code: '2.1.5.03', d: 50000, c: 0 }], 'reversão inverte as partidas');
  assert.equal(r.items.find((i) => i.model_id === fx.id && i.type === 'provisao').status, 'criado', 'e provisiona o mês de novo');
  assert.equal(ct.generateProvisions(1, contador, { period: P2 }).created, 0, 'segunda vez não duplica nada');
  ct.updateProvisionModel(1, contador, fx.id, { active: '0' });

  // PDD: recebíveis em aberto vencidos há mais de 30 dias no fim do mês, × percentual informado
  const end = monthEnd(P2);
  const dayBefore = (n) => new Date(Date.parse(`${end}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  fin.createEntry(1, admin, { doc: '52998224725', description: 'Locação antiga', amount: '1.000,00', due_date: dayBefore(90) });
  fin.createEntry(1, admin, { doc: '52998224725', description: 'Locação recente', amount: '700,00', due_date: dayBefore(5) });
  const paid = fin.createEntry(1, admin, { doc: '52998224725', description: 'Locação paga', amount: '300,00', due_date: dayBefore(120) });
  fin.updateEntry(1, admin, paid.id, { status: 'pago', paid_at: dayBefore(100) });
  fin.createEntry(1, admin, { audience: 'fornecedor', doc: '11222333000181', description: 'Fornecedor vencido', amount: '999,00', due_date: dayBefore(200) });
  const pdd = ct.createProvisionModel(1, contador, { name: 'PDD', kind: 'recebiveis_vencidos', debit_account_id: acc('5.1.09'), credit_account_id: acc('1.1.2.91') });
  assert.deepEqual(pdd.missing, ['percentual', 'dias de atraso']);
  ct.updateProvisionModel(1, contador, pdd.id, { rate_pct: '50', overdue_days: '30', reverse_next: '1' });
  r = ct.generateProvisions(1, contador, { period: P2, dry: '1' });
  const it = r.items.find((i) => i.model_id === pdd.id);
  assert.equal(it.base_cents, 100000, 'só o a receber em aberto vencido há mais de 30 dias');
  assert.equal(it.amount_cents, 50000);
  ct.updateProvisionModel(1, contador, pdd.id, { active: '0' });
});

test('encerramento do resultado: zera receitas e despesas contra a apuração; idempotente; recalcula; DRE intacta; bloqueio e reabertura', () => {
  const E = filialId;
  ct.createEntry(1, contador, { entity_id: E, date: `${P1}-05`, history: 'Locações do mês', lines: [L('1.1.1.02', '10.000,00'), L('3.1.01', '', '10.000,00')], lancar: 1 });
  ct.createEntry(1, contador, { entity_id: E, date: `${P1}-10`, history: 'Aluguel da loja', lines: [L('5.1.04', '3.000,00'), L('1.1.1.02', '', '3.000,00')], lancar: 1 });
  // sem conta de apuração: pendente
  let r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1 });
  assert.equal(r.status, 'pendente');
  assert.equal(r.created, false);
  assert.throws(() => ct.saveClosingSettings(1, contador, { apuracao_account_id: acc('3.1.01') }), { code: 'CONTA_RESULTADO' });
  ct.saveClosingSettings(1, contador, { apuracao_account_id: acc('2.3.2.01') });
  const before = countEntries();
  r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, dry: '1' });
  assert.equal(r.status, 'novo');
  assert.equal(r.dre.resultado_cents, 700000);
  assert.equal(r.result_cents, 700000);
  assert.equal(countEntries(), before, 'prévia não grava');
  r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, bloquear: '1' });
  assert.equal(r.created, true);
  const e = entry(r.entry_id);
  assert.equal(e.status, 'rascunho');
  assert.equal(e.origin, 'encerramento');
  assert.equal(e.date, monthEnd(P1));
  assert.deepEqual(linesOf(e.id), [{ code: '3.1.01', d: 1000000, c: 0 }, { code: '5.1.04', d: 0, c: 300000 }, { code: '2.3.2.01', d: 0, c: 700000 }]);
  r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, bloquear: '1' });
  assert.equal(r.status, 'rascunho_existente');
  assert.equal(countEntries(), before + 1, 'idempotente: não duplica');
  // lançamento novo no período: lançar o rascunho velho é recusado; gerar de novo recalcula o MESMO rascunho
  ct.createEntry(1, contador, { entity_id: E, date: `${P1}-20`, history: 'Tarifas', lines: [L('5.3.02', '1.000,00'), L('1.1.1.02', '', '1.000,00')], lancar: 1 });
  assert.throws(() => ct.postEntry(1, fechador, e.id), { code: 'RESULTADO_MUDOU' });
  r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1, bloquear: '1' });
  assert.equal(r.updated, true);
  assert.equal(r.entry_id, e.id);
  assert.equal(r.result_cents, 600000);
  assert.deepEqual(linesOf(e.id).at(-1), { code: '2.3.2.01', d: 0, c: 600000 });
  // lançar (quem tem "fechar") → bloqueia o mês
  ct.postEntry(1, fechador, e.id);
  assert.equal(ct.isClosed(1, E, `${P1}-15`), true, 'bloqueio opcional aplicado ao lançar');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'contabil.encerramento_bloqueio'").get());
  // DRE continua mostrando o resultado apurado; balancete mostra as contas de resultado zeradas
  const d = ct.dre(1, leitor, { entity_id: E, from: `${P1}-01`, to: monthEnd(P1) });
  assert.equal(d.resultado_cents, 600000);
  const bal = ct.balancete(1, leitor, { entity_id: E, from: `${P1}-01`, to: monthEnd(P1) });
  for (const c of ['3.1.01', '5.1.04', '5.3.02']) assert.equal(bal.rows.find((x) => x.code === c).saldo_atual_cents, 0, `${c} zerada`);
  assert.equal(bal.rows.find((x) => x.code === '2.3.2.01').saldo_atual_cents, -600000, 'lucro na apuração (credor)');
  assert.equal(bal.totals.ok, true);
  // gerar de novo: já encerrado, nada criado
  r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1 });
  assert.equal(r.status, 'encerrado');
  assert.equal(r.created, false);
  const mo = ct.closingOverview(1, leitor, { entity_id: E }).months.find((x) => x.period === P1);
  assert.equal(mo.encerramento, 'encerrado');
  assert.equal(mo.bloqueado, true);
  // período bloqueado não aceita lançamento; reabrir: só administrador, com motivo
  assert.throws(() => ct.createEntry(1, contador, { entity_id: E, date: `${P1}-25`, history: 'Atrasado', lines: [L('5.1.04', '1'), L('1.1.1.02', '', '1')] }), { code: 'PERIODO_FECHADO' });
  assert.throws(() => ct.reopenPeriod(1, fechador, { entity_id: E, period: P1, reason: 'ajuste pedido pelo contador' }), { code: 'SEM_PERMISSAO' });
  assert.throws(() => ct.reopenPeriod(1, admin, { entity_id: E, period: P1, reason: 'curto' }), { code: 'MOTIVO' });
  const ro = ct.reopenPeriod(1, admin, { entity_id: E, period: P1, reason: 'Contador pediu para incluir uma provisão' });
  assert.equal(ro.periods.find((x) => x.period === P1).status, 'reaberto');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'contabil.mes_reaberto'").get());
  // lançamento depois do encerramento → encerramento complementar (só a diferença)
  ct.createEntry(1, contador, { entity_id: E, date: `${P1}-26`, history: 'Despesa esquecida', lines: [L('5.1.09', '200,00'), L('1.1.1.02', '', '200,00')], lancar: 1 });
  assert.equal(ct.closingOverview(1, leitor, { entity_id: E }).months.find((x) => x.period === P1).encerramento, 'movimento_posterior');
  r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1 });
  assert.equal(r.created, true);
  assert.deepEqual(linesOf(r.entry_id), [{ code: '5.1.09', d: 0, c: 20000 }, { code: '2.3.2.01', d: 20000, c: 0 }]);
  assert.equal(r.result_cents, -20000);
  ct.postEntry(1, contador, r.entry_id);
  assert.equal(ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P1 }).status, 'encerrado');
});

test('encerramento: rascunhos no período impedem; bloqueio só com "fechar"; exercício de vários meses', () => {
  const E = filialId;
  // rascunho pendente no período
  const d = ct.createEntry(1, contador, { entity_id: E, date: `${P2}-03`, history: 'Locação P2', lines: [L('1.1.1.02', '4.000,00'), L('3.1.01', '', '4.000,00')] });
  let r = ct.generateClosing(1, contador, { entity_id: E, from: P2, to: P2 });
  assert.equal(r.status, 'pendente');
  assert.ok(r.warnings.some((w) => /rascunho/.test(w)));
  ct.postEntry(1, contador, d.id);
  // contador (sem "fechar") lança com bloquear=1: o mês NÃO é bloqueado; depois quem tem "fechar" bloqueia
  r = ct.generateClosing(1, contador, { entity_id: E, from: P2, to: P2, bloquear: '1' });
  ct.postEntry(1, contador, r.entry_id);
  assert.equal(ct.isClosed(1, E, `${P2}-10`), false);
  assert.throws(() => ct.lockClosing(1, contador, r.closing_id), { code: 'SEM_PERMISSAO' });
  const lk = ct.lockClosing(1, fechador, r.closing_id);
  assert.deepEqual(lk.locked, [P2]);
  assert.equal(ct.isClosed(1, E, `${P2}-10`), true);
  // exercício P1..P2: os dois meses já estão zerados → nada a gerar
  r = ct.generateClosing(1, contador, { entity_id: E, from: P1, to: P2, dry: '1' });
  assert.equal(r.status, 'sem_resultado');
  assert.equal(r.dre.resultado_cents, 600000 - 20000 + 400000, 'DRE do exercício ignora os encerramentos');
  ct.reopenPeriod(1, admin, { entity_id: E, period: P2, reason: 'Reabertura para os testes seguintes' });
});

test('depreciação dos veículos da frota: ajustes vazios por padrão; rascunho por CNPJ e mês; idempotente; vendido pendente', () => {
  const car = frota.createVehicle(1, admin, { plate: 'DEP1A23', brand: 'Fiat', model: 'Argo', purchase: '60.000,00', purchase_date: `${P1}-15` });
  frota.createVehicle(1, admin, { plate: 'DEP2B34', brand: 'VW', model: 'Polo' }); // sem dados de compra
  let r = ct.generateVehicleDepreciation(1, contador, { period: P2 });
  assert.equal(r.ready, true);
  assert.deepEqual(r.missing, ['conta de despesa de depreciação', 'conta de depreciação acumulada', 'vida útil (meses)', 'valor residual (%; pode ser 0)', 'início da depreciação']);
  assert.equal(r.created, 0, 'sem ajustes nada é gerado');
  assert.throws(() => ct.saveClosingSettings(1, contador, { veic_expense_account_id: acc('4.1.06'), veic_accum_account_id: acc('3.1.01') }), { code: 'CONTA_RESULTADO' });
  assert.throws(() => ct.saveClosingSettings(1, contador, { veic_expense_account_id: acc('1.2.2.91'), veic_accum_account_id: acc('1.2.2.91') }), { code: 'CONTAS_IGUAIS' });
  ct.saveClosingSettings(1, contador, { veic_expense_account_id: acc('4.1.06'), veic_accum_account_id: acc('1.2.2.91'), veic_life_months: '60', veic_residual_pct: '20', veic_start: 'mes_seguinte' });
  r = ct.generateVehicleDepreciation(1, contador, { period: P1 });
  assert.equal(r.groups.length, 0, 'começa no mês seguinte ao da compra');
  assert.ok(r.pending.some((p) => p.plate === 'DEP2B34'), 'carro sem valor/data de compra fica pendente');
  r = ct.generateVehicleDepreciation(1, contador, { period: P2, dry: '1' });
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].entity_id, salId, 'sem unidade: CNPJ padrão');
  assert.equal(r.groups[0].total_cents, 80000, '(60.000 − 20%) ÷ 60 = 800,00');
  r = ct.generateVehicleDepreciation(1, contador, { period: P2 });
  assert.equal(r.created, 1);
  const e = entry(r.ids[0]);
  assert.equal(e.status, 'rascunho');
  assert.equal(e.origin, 'depreciacao');
  assert.deepEqual(linesOf(e.id), [{ code: '4.1.06', d: 80000, c: 0 }, { code: '1.2.2.91', d: 0, c: 80000 }]);
  r = ct.generateVehicleDepreciation(1, contador, { period: P2 });
  assert.equal(r.created, 0);
  assert.equal(r.already, 1, 'idempotente por carro e mês');
  db.prepare("UPDATE fleet_vehicles SET status = 'vendido' WHERE id = ?").run(car.id);
  r = ct.generateVehicleDepreciation(1, contador, { period: CUR, dry: '1' });
  assert.ok(r.pending.some((p) => p.plate === 'DEP1A23' && /vendido/.test(p.reason)));
  // quota: última parcela ajusta o arredondamento; fora da vida útil é zero
  const q = (p) => ct.vehicleQuota({ purchase_cents: 1000, purchase_date: '2025-01-10', life: 7, residual_ppm: 0, start: 'mes_compra' }, p);
  assert.equal(q('2025-01'), 142);
  assert.equal(q('2025-07'), 148);
  assert.equal(q('2025-08'), 0);
  assert.equal(q('2024-12'), 0);
});

test('isolamento entre empresas e rotas HTTP', async () => {
  const m = ct.listProvisionModels(1, leitor)[0];
  assert.throws(() => ct.updateProvisionModel(2, outra, m.id, { name: 'invadir' }), { code: 'MODELO_NAO_ENCONTRADO' });
  assert.deepEqual(ct.listProvisionModels(2, outra), []);
  const r = ct.generateProvisions(2, outra, { period: P2 });
  assert.equal(r.items.length, 0, 'modelos de outra empresa não entram');
  assert.equal(ct.generateVehicleDepreciation(2, outra, { period: P2 }).groups.length, 0, 'carros de outra empresa não entram');
  assert.throws(() => ct.generateClosing(2, outra, { entity_id: filialId, from: P1 }), { code: 'EMPRESA_INVALIDA' });
  assert.equal(ct.closingOverview(2, outra).settings.apuracao_account_id, null, 'ajustes são por empresa');
  // HTTP
  const call = (user, url, body) => fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let res = await call(2, `/fechamento?entity_id=${filialId}`);
  assert.equal(res.status, 200);
  const ov = await res.json();
  assert.ok(ov.months.find((x) => x.period === P1));
  res = await call(2, '/fechamento/provisoes/gerar', { period: P2 });
  assert.equal(res.status, 403);
  res = await call(3, '/fechamento/encerramento/gerar', { entity_id: filialId, from: P1, to: P1, dry: '1' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'encerrado');
});
