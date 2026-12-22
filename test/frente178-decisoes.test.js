// Frente 178 — decisões delegadas de 22/12/2026 aplicadas como PADRÕES CONFIGURÁVEIS (docs/DECISOES-2026-12-21.md,
// seções 7 e 8). Confere: franquia de km proporcional no mês quebrado (cálculo e arredondamento; ciclo fechado não
// muda); hora extra e tolerância de 3 dias como padrão; faixas do desconto comercial por perfil (quem aprova cada
// faixa; o Lion nunca); e-mail de compras (SAL recebe o endereço; sem e-mail próprio usa o de envio do sistema);
// padrão só onde não há escolha, só em base em uso, nunca para licenciado; permissões (403) e isolamento.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f178-'));
delete process.env.SMTP_HOST; delete process.env.SMTP_URL; delete process.env.SAL_PADROES_178; delete process.env.SAL_PADROES_172;

let db, dbmod, d178, d172, tenancy, S, C, desc, inad, mailer, compras, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2, 'agent', 1, '["fleet.ver","fleet.editar"]');
const gerente = U(3, 'agent', 1, '["fleet.ver","fleet.editar"]');
const diretor = U(4, 'agent', 1, '["fleet.ver","fleet.editar"]');
const aprovadorFleet = U(5, 'agent', 1, '["fleet.ver","fleet.aprovar"]');
const adminLic = U(6, 'admin', 2);
const adminOutra = U(7, 'admin', 3);
const comprador = U(8, 'agent', 1, '["compras.solicitar","compras.gerenciar","estoque.ver"]');
const gestorCompras = U(9, 'agent', 1, '["compras.aprovar","estoque.ver"]');
const compradorOutra = U(10, 'agent', 3, '["compras.solicitar","compras.gerenciar","compras.aprovar","estoque.ver"]');
const lion = { type: 'lion' };
const todos = [admin, atendente, gerente, diretor, aprovadorFleet, adminLic, adminOutra, comprador, gestorCompras, compradorOutra];

before(async () => {
  dbmod = await import('../src/db.js');
  ({ db } = dbmod);
  await import('../src/lion/index.js');
  d178 = await import('../src/decisoes-178.js');
  d172 = await import('../src/decisoes-172.js');
  tenancy = await import('../src/core/tenancy.js');
  S = await import('../src/fleet-master/store.js');
  C = await import('../src/fleet-master/calc.js');
  desc = await import('../src/desconto-alcada.js');
  inad = await import('../src/core/inadimplencia.js');
  mailer = await import('../src/core/mailer.js');
  compras = await import('../src/compras.js');
  const { runMigrations } = await import('../src/core/migrate.js');
  runMigrations();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada', 'licenciada', 0)").run();
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (3, 'Outra do grupo', 'outra-grupo', 0)").run();
  tenancy.setCompanySetting(2, 'licenciamento.licenciado_id', '1');
  for (const a of todos) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.user.id, a.user.name, `f178u${a.user.id}`, a.user.role, a.user.company_id, a.user.permissions);
  db.prepare("UPDATE users SET perm_profile = 'Gerente comercial' WHERE id = 3").run();
  db.prepare("UPDATE users SET perm_profile = 'Diretoria' WHERE id = 4").run();

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries(todos.map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/decisoes-178', d178.decisoes178Router({ auth }));
  app.use('/api/decisoes-172', d172.decisoesRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server?.close(); mailer?._setMailer(null); });
const call = async (user, url, opts = {}) => {
  const r = await fetch(base + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
  return { status: r.status, body: await r.json() };
};
const S_ = (cid, k) => tenancy.companySetting(cid, k, null);

// ------------------------------------------------------------------ cálculo puro (P-167b)
test('franquia proporcional: mesma proporção do pró-rata, arredonda para o km mais próximo, nunca passa da franquia', () => {
  const f = (o) => C.franchiseForPeriod({ mode: 'proporcional', full: false, prorata_base: '30', start_at: '2026-06-11T00:00', ...o });
  assert.deepEqual(f({ franchise_km: 3000, days: 20 }), { km: 2000, proporcional: true, days: 20, base_days: 30 });
  assert.equal(f({ franchise_km: 1000, days: 20, prorata_base: 'mes', start_at: '2026-07-12T00:00' }).km, 645, '1000 × 20 ÷ 31 = 645,16 → 645');
  assert.equal(f({ franchise_km: 1000, days: 17, prorata_base: 'mes', start_at: '2026-07-15T00:00' }).km, 548, '548,39 → 548');
  assert.equal(f({ franchise_km: 1000, days: 11 }).km, 367, '366,67 → 367 (arredonda para cima a partir de meio km)');
  assert.equal(f({ franchise_km: 25, days: 1 }).km, 1, '0,83 → 1');
  assert.equal(f({ franchise_km: 15, days: 1 }).km, 1, '0,5 → 1 (meio km sobe)');
  assert.equal(f({ franchise_km: 3000, days: 31 }).km, 3000, '31 dias com base 30: não passa da franquia do período');
  assert.equal(f({ franchise_km: 3000, days: 31 }).proporcional, false);
  assert.equal(f({ franchise_km: 0, days: 10 }).km, 0, 'sem franquia = km livre, como antes');
  // período inteiro ou opção "inteira": franquia toda
  assert.equal(f({ franchise_km: 3000, days: 20, full: true }).km, 3000);
  assert.equal(f({ franchise_km: 3000, days: 20, mode: 'inteira' }).km, 3000);
  assert.equal(f({ franchise_km: 3000, days: 20, mode: undefined }).km, 3000);
});

const M = { id: 9001, number: 'T-178', renewal_type: 'mensal', prorata_base: '30', charge_km_excess: 1, accumulate_km: 0, km_on_close: 0 };
const CT = { id: 9002, seq: 1, plate: 'TST1A78', start_at: '2026-06-11T00:00', end_at: '2026-06-30T23:59', period_cents: 300000, franchise_km: 3000, km_cents: 100, start_km: 10000, km_carry_in: 0 };

test('contratinho: mês quebrado cobra o km excedente pela franquia proporcional; opção "inteira" volta ao que era', () => {
  // sem a opção gravada (banco novo): franquia inteira, como antes da frente 178
  assert.equal(S.getConfig(1).km_franchise_partial, 'inteira');
  assert.equal(S.kmFranchisePartialSet(1), false);
  let r = S.computeContract(1, CT, M, { km: 12500 });
  assert.equal(r.period.rule, 'pro_rata_mes'); assert.equal(r.period.days, 20); assert.equal(r.period.cents, 200000);
  assert.equal(r.km.franchise, 3000); assert.equal(r.km.excess_km, 0); assert.equal(r.km.franchise_rule, 'inteira');

  S.setConfig(1, admin, { km_franchise_partial: 'proporcional' });
  r = S.computeContract(1, CT, M, { km: 12500 });
  assert.equal(r.km.franchise, 2000, '3000 × 20 ÷ 30'); assert.equal(r.km.franchise_contract, 3000);
  assert.equal(r.km.excess_km, 500); assert.equal(r.km.cents, 50000); assert.equal(r.km.franchise_rule, 'proporcional');
  assert.ok(r.lines.some((l) => /franquia 2000 — proporcional a 20 de 30 dias, de 3000 km/.test(l.description)), JSON.stringify(r.lines));
  assert.equal(r.total_cents, 250000);
  // mês inteiro: franquia inteira mesmo com "proporcional"
  r = S.computeContract(1, { ...CT, start_at: '2026-07-01T00:00', end_at: '2026-07-31T23:59' }, M, { km: 12500 });
  assert.equal(r.period.full, true); assert.equal(r.km.franchise, 3000); assert.equal(r.km.excess_km, 0);
  // mês cheio (renovação "mes_cheio") também
  r = S.computeContract(1, { ...CT, start_at: '2026-06-11T10:00', end_at: '2026-07-11T10:00' }, { ...M, renewal_type: 'mes_cheio' }, { km: 12500 });
  assert.equal(r.km.franchise, 3000);
  // devolução antecipada (pró-rata dos dias usados): proporcional aos dias cobrados
  r = S.computeContract(1, { ...CT, start_at: '2026-06-11T10:00', end_at: '2026-07-11T10:00', close_json: JSON.stringify({ returned_at: '2026-06-21T10:00', return_km: 11500 }) }, { ...M, renewal_type: 'mes_cheio' });
  assert.equal(r.period.rule, 'pro_rata_devolucao'); assert.equal(r.period.days, 10);
  assert.equal(r.km.franchise, 1000); assert.equal(r.km.excess_km, 500);
  // acumular franquia: a sobra que passa adiante também é a proporcional
  r = S.computeContract(1, CT, { ...M, accumulate_km: 1 }, { km: 11500 });
  assert.equal(r.km.carry_out, 500, '2000 − 1500');

  // a configuração guarda a escolha e valida; quem não aprova não muda; o Lion não muda
  assert.throws(() => S.setConfig(1, admin, { km_franchise_partial: 'metade' }), { code: 'CAMPO_INVALIDO' });
  assert.throws(() => S.setConfig(1, atendente, { km_franchise_partial: 'inteira' }));
  assert.throws(() => S.setConfig(1, lion, { km_franchise_partial: 'inteira' }));
  S.setConfig(1, admin, { late_hours_rule: 'hora_extra' });
  assert.equal(S.getConfig(1).km_franchise_partial, 'proporcional', 'salvar outra opção não apaga a escolha');
  S.setConfig(1, admin, { km_franchise_partial: 'inteira' });
  r = S.computeContract(1, CT, M, { km: 12500 });
  assert.equal(r.km.franchise, 3000); assert.equal(r.km.excess_km, 0);
  assert.equal(S.getConfig(3).km_franchise_partial, 'inteira', 'outra empresa não é afetada');
});

test('km no encerramento: ciclos já calculados valem pela franquia com que foram calculados (os antigos, pela inteira)', () => {
  const t = Math.floor(Date.now() / 1000);
  const mid = Number(db.prepare("INSERT INTO fm_masters (company_id, number, description, customer_name, customer_doc, created_at, updated_at) VALUES (1, 178001, 'Teste 178', 'Cliente Teste', '11444777000161', ?, ?)").run(t, t).lastInsertRowid);
  const ins = (seq, start, end, startKm, eff) => Number(db.prepare(`INSERT INTO fm_contracts (company_id, master_id, seq, plate, start_at, end_at, status, period_cents, km_cents, franchise_km, start_km, franchise_km_eff, created_at, updated_at)
    VALUES (1, ?, ?, 'TST2A78', ?, ?, ?, 300000, 100, 3000, ?, ?, ?, ?)`).run(mid, seq, start, end, seq < 3 ? 'faturado' : 'aberto', startKm, eff, t, t).lastInsertRowid);
  ins(1, '2026-04-11T00:00', '2026-04-30T23:59', 10000, null); // quebrado, calculado ANTES da 178: vale 3000
  ins(2, '2026-05-01T00:00', '2026-05-31T23:59', 12000, 3000);
  const c3 = ins(3, '2026-06-01T00:00', '2026-06-30T23:59', 15000, null);
  const m = { ...M, id: mid, number: 'T-178-K', km_on_close: 1 };
  S.setConfig(1, admin, { km_franchise_partial: 'proporcional' });
  const row = db.prepare('SELECT * FROM fm_contracts WHERE id = ?').get(c3);
  // devolução em 10/06 (10 dias): franquia do ciclo atual = 1000; total = 3000 (antigo, inteira) + 3000 + 1000
  const r = S.computeContract(1, { ...row, close_json: JSON.stringify({ returned_at: '2026-06-10T23:59', return_km: 18000 }) }, m);
  const linha = r.lines.find((l) => /Km excedente no encerramento/.test(l.description));
  assert.ok(linha, JSON.stringify(r.lines));
  assert.match(linha.description, /1000 km × .*rodou 8000, franquia total 7000/);
  assert.equal(linha.cents, 100000);
  // nada foi regravado nos ciclos faturados
  assert.deepEqual(db.prepare('SELECT franchise_km_eff FROM fm_contracts WHERE master_id = ? ORDER BY seq').pluck().all(mid), [null, 3000, null]);
  S.setConfig(1, admin, { km_franchise_partial: 'inteira' });
  db.prepare("DELETE FROM company_settings WHERE company_id = 1 AND key = 'fleet_master_config'").run(); // volta ao "nunca configurado"
});

// ------------------------------------------------------------------ padrões (aplicar / conferência)
test('banco novo: nada é gravado sozinho; só o administrador confere e aplica (403); padrões já confirmados', async () => {
  assert.equal(S.kmFranchisePartialSet(1), false);
  assert.equal(S_(1, 'compras_email_setor'), null);
  assert.equal(S_(1, desc.SUPERIOR_KEY), null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM rac_discount_limits').pluck().get(), 0);
  // P-167a e P-171c: o padrão do código já é o decidido
  assert.equal(S.CFG_DEFAULT.late_hours_rule, 'hora_extra'); assert.equal(S.getConfig(1).late_hours_rule, 'hora_extra');
  assert.equal(inad.TOLERANCIA_PADRAO, 3); assert.equal(inad.toleranciaDias(1), 3); assert.equal(inad.toleranciaDias(3), 3);

  assert.equal((await call(2, '/decisoes-178')).status, 403);
  assert.equal((await call(5, '/decisoes-178/aplicar', { method: 'POST', body: {} })).status, 403);
  assert.equal((await call(99, '/decisoes-178')).status, 401);
  let r = await call(1, '/decisoes-178');
  assert.equal(r.status, 200);
  assert.equal(r.body.valores['P-167a'].conforme, true); assert.equal(r.body.valores['P-171c'].conforme, true);
  assert.equal(r.body.valores['P-167b'].conforme, false); assert.equal(r.body.valores['P-171b'].conforme, false);

  r = await call(1, '/decisoes-178/aplicar', { method: 'POST', body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const por = Object.fromEntries(r.body.resultado.map((x) => [x.p, x.resultado]));
  assert.deepEqual(por, { 'P-167a': 'confirmado', 'P-171c': 'confirmado', 'P-167b': 'gravado', 'P-171b': 'gravado', 'P-172a': 'gravado' });
  assert.equal(S.getConfig(1).km_franchise_partial, 'proporcional');
  assert.equal(S_(1, 'compras_email_setor'), 'compras@aluguenasal.com.br');
  assert.equal(S_(1, desc.SUPERIOR_KEY), 'admin');
  assert.deepEqual(db.prepare('SELECT profile_name, max_pct FROM rac_discount_limits WHERE company_id = 1 ORDER BY profile_name').all(),
    [{ profile_name: 'Diretoria', max_pct: 20 }, { profile_name: 'Gerente comercial', max_pct: 15 }, { profile_name: 'Gerente financeiro', max_pct: 15 }]);
  for (const p of ['P-167a', 'P-167b', 'P-171c', 'P-171b', 'P-172a']) assert.equal(r.body.valores[p].conforme, true, p);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'decisoes178.aplicadas' AND company_id = 1").get());
  // os padrões confirmados não foram gravados (continuam sendo o padrão do código, mutáveis na tela de cada módulo)
  assert.equal(S_(1, inad.TOLERANCIA_KEY), null);
  // segunda vez: nada novo
  r = await call(1, '/decisoes-178/aplicar', { method: 'POST', body: {} });
  assert.ok(r.body.resultado.every((x) => x.resultado !== 'gravado'));
});

test('nunca sobrescreve escolha já feita; licenciado fica de fora; outra empresa do grupo não recebe o e-mail da SAL', async () => {
  // empresa 3 (do grupo, não licenciada): já escolheu franquia inteira e já tem um limite por perfil
  S.setConfig(3, adminOutra, { km_franchise_partial: 'inteira' });
  db.prepare("INSERT INTO rac_discount_limits (company_id, profile_name, max_pct, updated_by, updated_at) VALUES (3, 'Balcão', 12, 7, 0)").run();
  let r = await call(7, '/decisoes-178/aplicar', { method: 'POST', body: {} });
  let por = Object.fromEntries(r.body.resultado.map((x) => [x.p, x.resultado]));
  assert.equal(por['P-167b'], 'ja_configurado'); assert.equal(por['P-171b'], 'ja_configurado'); assert.equal(por['P-172a'], 'nao_se_aplica');
  assert.equal(S.getConfig(3).km_franchise_partial, 'inteira');
  assert.equal(db.prepare('SELECT COUNT(*) FROM rac_discount_limits WHERE company_id = 3').pluck().get(), 1);
  assert.equal(S_(3, desc.SUPERIOR_KEY), null);
  assert.equal(S_(3, 'compras_email_setor'), null);
  // licenciada (empresa 2): nada
  r = await call(6, '/decisoes-178/aplicar', { method: 'POST', body: {} });
  assert.deepEqual(r.body.resultado.map((x) => x.resultado), ['nao_se_aplica']);
  assert.equal(S.kmFranchisePartialSet(2), false); assert.equal(S_(2, 'compras_email_setor'), null); assert.equal(S_(2, desc.SUPERIOR_KEY), null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM rac_discount_limits WHERE company_id = 2').pluck().get(), 0);
  assert.equal(r.body.licenciado, true);
  // regra de alçada do tipo já cadastrada = já configurado (função direta, empresa nova do grupo)
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (4, 'Quarta', 'quarta', 0)").run();
  db.prepare("INSERT INTO alc_levels (id, company_id, name, created_at, updated_at) VALUES (9401, 4, 'Diretoria', 0, 0)").run();
  db.prepare("INSERT INTO alc_rules (company_id, tipo, min_cents, level1_id, created_at, updated_at) VALUES (4, 'desconto_comercial', 0, 9401, 0, 0)").run();
  tenancy.setCompanySetting(4, 'compras_email_setor', 'x@quarta.test');
  por = Object.fromEntries(d178.aplicarPadroes178(4).map((x) => [x.p, x.resultado]));
  assert.equal(por['P-171b'], 'ja_configurado'); assert.equal(por['P-167b'], 'gravado');
  assert.equal(db.prepare('SELECT COUNT(*) FROM rac_discount_limits WHERE company_id = 4').pluck().get(), 0);
  // e-mail de compras já preenchido na SAL: não é trocado
  tenancy.setCompanySetting(1, 'compras_email_setor', 'suprimentos@sal.test');
  por = Object.fromEntries(d178.aplicarPadroes178(1).map((x) => [x.p, x]));
  assert.equal(por['P-172a'].resultado, 'ja_configurado');
  assert.equal(S_(1, 'compras_email_setor'), 'suprimentos@sal.test');
  tenancy.setCompanySetting(1, 'compras_email_setor', 'compras@aluguenasal.com.br');
});

// ------------------------------------------------------------------ alçadas do desconto (P-171b)
test('desconto comercial: 10% quem atende, 15% gerente, 20% diretoria, acima só o administrador; o Lion nunca', () => {
  const tenta = (actor, pct, cid = 1) => {
    try {
      return desc.assertDesconto(cid, actor, { pct, valorCents: 10000, origem: 'teste178', rotulo: 'Desconto', superior: (a) => a?.user?.permissions?.includes('fleet.aprovar'), onRefuse: () => { throw Object.assign(new Error('recusado'), { code: 'RECUSADO' }); } }).via;
    } catch (e) { return e.code || e.message; }
  };
  assert.equal(desc.limiteDescontoPct(1, atendente), 10);
  assert.equal(desc.limiteDescontoPct(1, gerente), 15);
  assert.equal(desc.limiteDescontoPct(1, diretor), 20);
  assert.equal(desc.limiteDescontoPct(1, admin), null);
  // até 10%: quem atende
  for (const a of [atendente, gerente, diretor, aprovadorFleet, admin]) assert.equal(tenta(a, 10), 'limite');
  // acima de 10% até 15%: gerente (e quem está acima)
  assert.equal(tenta(atendente, 10.01), 'RECUSADO'); assert.equal(tenta(atendente, 15), 'RECUSADO');
  assert.equal(tenta(gerente, 12), 'limite'); assert.equal(tenta(gerente, 15), 'limite');
  assert.equal(tenta(diretor, 15), 'limite');
  // acima de 15% até 20%: diretoria
  assert.equal(tenta(gerente, 15.01), 'RECUSADO'); assert.equal(tenta(gerente, 20), 'RECUSADO');
  assert.equal(tenta(diretor, 18), 'limite'); assert.equal(tenta(diretor, 20), 'limite');
  // acima de 20%: só o administrador (fica auditado)
  assert.equal(tenta(diretor, 20.01), 'RECUSADO'); assert.equal(tenta(gerente, 30), 'RECUSADO'); assert.equal(tenta(atendente, 30), 'RECUSADO');
  assert.equal(tenta(admin, 35), 'administrador');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'descontos.acima_alcada' AND company_id = 1").get());
  // a "alçada superior do módulo" (fleet.aprovar) deixa de passar por cima das faixas
  assert.equal(tenta(aprovadorFleet, 12), 'RECUSADO'); assert.equal(tenta(aprovadorFleet, 50), 'RECUSADO');
  // o Lion nunca concede desconto, em nenhuma faixa
  for (const pct of [1, 10, 15, 20, 50]) assert.equal(tenta(lion, pct), 'SEM_PERMISSAO', `Lion ${pct}%`);
  // empresa que não recebeu as faixas (3): continua como antes — fleet.aprovar é a alçada superior do módulo
  const aprov3 = U(11, 'agent', 3, '["fleet.ver","fleet.aprovar"]');
  assert.equal(tenta(aprov3, 50, 3), 'superior');
});

// ------------------------------------------------------------------ e-mail de compras (P-172a)
test('pedido de compra: sem e-mail do setor usa o e-mail de envio do sistema; sem nenhum dos dois, erro claro', async () => {
  const t = Math.floor(Date.now() / 1000);
  const pedido = (cid, compr, aprov, adm) => {
    const SUP = Number(db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, email, created_at, updated_at) VALUES (?, ?, 'Auto Peças', 'aprovado', 'vendas@autopecas.test', ?, ?)").run(cid, cid === 1 ? '11222333000181' : '11444777000161', t, t).lastInsertRowid);
    const LOC = compras.createLocation(cid, adm, { name: 'Almox 178' });
    const IT = compras.createItem(cid, adm, { code: 'OLEO178', description: 'Óleo', unit: 'L', category: 'oleo', min: 0, location_id: LOC.id });
    let p = compras.createPurchase(cid, compr, { title: 'Óleo', location_id: LOC.id, items: [{ item_id: IT.id, qty: 10 }] });
    p = compras.addQuote(cid, compr, p.id, { supplier_id: SUP, prices: { [p.items[0].id]: '30' } });
    p = compras.chooseQuote(cid, compr, p.id, p.quotes[0].id, { reason: 'Única cotação recebida no prazo' });
    p = compras.submit(cid, compr, p.id);
    p = compras.approve(cid, aprov, p.id, { rev: p.rev, total_cents: p.total_cents });
    return compras.issueOrder(cid, compr, p.id, {});
  };
  // empresa 3: sem e-mail do setor
  const p3 = pedido(3, compradorOutra, adminOutra, adminOutra);
  assert.equal(S_(3, 'compras_email_setor'), null);
  // sem SMTP: recusa clara, nada enviado
  mailer._setMailer(null);
  await assert.rejects(d172.enviarPedidoFornecedor(3, compradorOutra, p3.id), (e) => e.code === 'SEM_EMAIL_SETOR' && e.status === 409 && /Nada foi enviado/.test(e.message));
  // com o envio do sistema configurado (endereço "from"), o pedido sai com resposta/cópia para ele
  const sent = [];
  mailer._setMailer((m) => { sent.push(m); return { sent: true }; });
  dbmod.setSetting('smtp_from', '');
  await assert.rejects(d172.enviarPedidoFornecedor(3, compradorOutra, p3.id), { code: 'SEM_EMAIL_SETOR' }, 'sem endereço de envio não inventa um');
  assert.equal(sent.length, 0);
  dbmod.setSetting('smtp_from', 'contato@locadora.test');
  await assert.rejects(d172.enviarPedidoFornecedor(3, lion, p3.id), { code: 'SEM_PERMISSAO' });
  let r = await d172.enviarPedidoFornecedor(3, compradorOutra, p3.id);
  assert.equal(r.copia, 'contato@locadora.test'); assert.equal(r.copia_origem, 'email_de_envio_do_sistema');
  assert.equal(sent.length, 1); assert.equal(sent[0].replyTo, 'contato@locadora.test'); assert.equal(sent[0].cc, 'contato@locadora.test'); assert.equal(sent[0].to, 'vendas@autopecas.test');
  assert.equal((await call(1, '/decisoes-178')).body.valores['P-172a'].compras_email_setor, 'compras@aluguenasal.com.br');
  assert.equal((await call(7, '/decisoes-178')).body.valores['P-172a'].resposta_do_pedido, 'contato@locadora.test');
  // SAL: o e-mail próprio do setor tem prioridade
  const p1 = pedido(1, comprador, gestorCompras, admin);
  r = await d172.enviarPedidoFornecedor(1, comprador, p1.id);
  assert.equal(r.copia, 'compras@aluguenasal.com.br'); assert.equal(r.copia_origem, 'compras_email_setor');
  assert.equal(sent[1].replyTo, 'compras@aluguenasal.com.br');
  // isolamento e permissão
  await assert.rejects(d172.enviarPedidoFornecedor(1, compradorOutra, p3.id));
  await assert.rejects(d172.enviarPedidoFornecedor(1, atendente, p1.id), { code: 'SEM_PERMISSAO' });
});

// ------------------------------------------------------------------ base em uso (migração de verdade)
test('base em uso: a migração 178 grava os padrões; ajuste já preenchido não é sobrescrito; licenciada não recebe', () => {
  const cwd = path.resolve(import.meta.dirname, '..');
  const run = (dir, code) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd, env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' }).trim().split('\n').pop());
  const boot = "const { db } = await import('./src/db.js'); await import('./src/lion/index.js'); const { runMigrations } = await import('./src/core/migrate.js'); runMigrations();";
  const ler = `const g = (c, k) => db.prepare("SELECT value FROM company_settings WHERE company_id = ? AND key = ?").pluck().get(c, k) ?? null;
    console.log(JSON.stringify({ email1: g(1, 'compras_email_setor'), email2: g(2, 'compras_email_setor'), email3: g(3, 'compras_email_setor'), fm1: g(1, 'fleet_master_config'), fm2: g(2, 'fleet_master_config'), fm3: g(3, 'fleet_master_config'),
      sup1: g(1, 'desconto_alcada_superior'), sup2: g(2, 'desconto_alcada_superior'), lim: db.prepare('SELECT company_id, profile_name, max_pct FROM rac_discount_limits ORDER BY company_id, profile_name').all() }));`;
  // 1ª subida: banco novo → nada gravado. Depois "envelhece" o banco e desfaz só o registro da 178 (como numa base
  // em produção que ainda não recebeu a frente 178), com escolhas já feitas por pessoas.
  const prepara = (extra) => `${boot}
    db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada', 'lic', 0)").run();
    db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (3, 'Outra do grupo', 'outra', 0)").run();
    const set = db.prepare("INSERT INTO company_settings (company_id, key, value) VALUES (?, ?, ?) ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value");
    set.run(2, 'licenciamento.licenciado_id', '1');
    ${extra}
    db.prepare("UPDATE schema_migrations SET applied_at = applied_at - 1000").run();
    const n = db.prepare("DELETE FROM schema_migrations WHERE id = '178_decisoes_padrao'").run().changes;
    ${ler.replace('console.log(JSON.stringify({', 'console.log(JSON.stringify({ n,')}`;

  // base A: ajustes vazios
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f178a-'));
  let r = run(dirA, prepara(''));
  assert.equal(r.n, 1); assert.equal(r.email1, null, 'banco novo: nada gravado'); assert.equal(r.sup1, null); assert.deepEqual(r.lim, []);
  r = run(dirA, `${boot} ${ler}`);
  assert.equal(r.email1, 'compras@aluguenasal.com.br', 'base em uso com ajuste vazio recebe o endereço');
  assert.equal(r.email2, null, 'licenciada não recebe'); assert.equal(r.email3, null, 'outra empresa do grupo não recebe o e-mail da SAL');
  assert.equal(JSON.parse(r.fm1).km_franchise_partial, 'proporcional'); assert.equal(JSON.parse(r.fm3).km_franchise_partial, 'proporcional');
  assert.equal(r.fm2, null, 'licenciada não recebe a franquia proporcional');
  assert.equal(r.sup1, 'admin'); assert.equal(r.sup2, null);
  assert.deepEqual(r.lim.filter((l) => l.company_id === 1), [{ company_id: 1, profile_name: 'Diretoria', max_pct: 20 }, { company_id: 1, profile_name: 'Gerente comercial', max_pct: 15 }, { company_id: 1, profile_name: 'Gerente financeiro', max_pct: 15 }]);
  assert.equal(r.lim.filter((l) => l.company_id === 2).length, 0);

  // base B: tudo já escolhido por alguém → nada muda
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-f178b-'));
  r = run(dirB, prepara(`set.run(1, 'compras_email_setor', 'suprimentos@sal.test');
    set.run(1, 'fleet_master_config', JSON.stringify({ admin_fee_kind: 'pct', admin_fee_value: 1500, late_hours_rule: 'diaria', km_franchise_partial: 'inteira' }));
    db.prepare("INSERT INTO rac_discount_limits (company_id, profile_name, max_pct, updated_by, updated_at) VALUES (1, 'Balcão', 12, 1, 0)").run();`));
  assert.equal(r.n, 1);
  r = run(dirB, `${boot} ${ler}`);
  assert.equal(r.email1, 'suprimentos@sal.test', 'ajuste já preenchido não é sobrescrito');
  const fm = JSON.parse(r.fm1);
  assert.equal(fm.km_franchise_partial, 'inteira'); assert.equal(fm.late_hours_rule, 'diaria'); assert.equal(fm.admin_fee_value, 1500);
  assert.equal(r.sup1, null);
  assert.deepEqual(r.lim.filter((l) => l.company_id === 1), [{ company_id: 1, profile_name: 'Balcão', max_pct: 12 }]);
  assert.equal(r.email2, null);
});
