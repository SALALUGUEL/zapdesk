// Painel da diretoria (Governança): números consolidados calculados com dados semeados (faturamento, caixa realizado,
// DRE, caixa e projeção 30/60/90, inadimplência e aging, frota com ocupação/diária média por unidade, comercial,
// orçado × realizado), comparação com o período anterior e o mesmo período do ano anterior, filtros por CNPJ e unidade,
// permissão diretoria.ver (só pessoas; admin por padrão) e permissão do módulo de origem em cada bloco, funcionário
// restrito às suas unidades, isolamento por empresa, "sem dados" quando o módulo está vazio, exportação CSV/XLSX e rotas.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-diretoria-'));

let db, dir, perms, caixa, ct, cp, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const atendente = U(2);
const diretorFat = U(3, 'agent', 1, '["diretoria.ver","faturamento.ver"]');
const outra = U(4, 'admin', 2);
const vazia = U(5, 'admin', 3);
const restrito = U(6, 'agent', 1, '["diretoria.ver","faturamento.ver","financeiro.ver","painel.ver"]');
const lion = { type: 'lion' };
const JUN = { periodo: 'mes', mes: '2025-06' }; // mês fechado: não depende da data de hoje
const t0 = Date.now();
const iso = (days) => new Date(t0 - 4 * 3600 * 1000 + days * 86400000).toISOString().slice(0, 10);
const ts = (isoDay) => Date.parse(`${isoDay}T12:00:00-04:00`) / 1000;
let E1, E2, E3, U1, U2, U9;

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  dir = await import('../src/diretoria.js');
  perms = await import('../src/core/permissions.js');
  caixa = await import('../src/caixa.js');
  ct = await import('../src/contabilidade.js');
  cp = await import('../src/compliance.js');
  for (const [id, name] of [[2, 'Outra'], [3, 'Vazia']]) db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (?, ?, ?, 0)").run(id, name, name.toLowerCase());
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 2], [5, 3], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const ent = (cid, razao, cnpj, def) => {
    const cur = def ? db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND is_default = 1').pluck().get(cid) : null; // a migração já cria a empresa padrão
    if (cur) { db.prepare('UPDATE legal_entities SET razao = ?, fantasia = ?, cnpj = ? WHERE id = ?').run(razao, razao, cnpj, cur); return cur; }
    return Number(db.prepare('INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, 0)').run(cid, razao, razao, cnpj, def).lastInsertRowid);
  };
  E1 = ent(1, 'SAL Locadora', '11222333000181', 1); E2 = ent(1, 'Pantanal Locadora', '22333444000105', 0); E3 = ent(2, 'Outra Locadora', '33444555000110', 1);
  const unit = (cid, name, eid) => Number(db.prepare('INSERT INTO units (company_id, entity_id, name, active, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)').run(cid, eid, name).lastInsertRowid);
  U1 = unit(1, 'Cuiabá', E1); U2 = unit(1, 'Várzea Grande', E2); U9 = unit(2, 'Filial da outra', E3);

  // FATURAMENTO: junho/2025 (170.000 válidos, 1 cancelada), maio/2025 e junho/2024; outra empresa à parte
  let n = 0;
  const inv = (cid, eid, date, cents, status = 'emitida') => db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at)
    VALUES (?, ?, ?, 'Cliente', '52998224725', ?, ?, ?, ?, ?, '{}', '', 'x', 0, 0)`).run(cid, eid, ++n, date, date, status, cents, cents);
  inv(1, E1, '2025-06-10', 100000); inv(1, E1, '2025-06-15', 50000, 'paga'); inv(1, E1, '2025-06-20', 30000, 'cancelada'); inv(1, E2, '2025-06-05', 20000);
  inv(1, E1, '2025-05-12', 80000); inv(1, E1, '2024-06-12', 40000); inv(2, E3, '2025-06-10', 999900);

  // CAIXA: contas por CNPJ e movimentações de junho/2025
  const cats = caixa.listCategories(1, admin);
  const cat = (name) => cats.find((c) => c.name === name).id;
  const a1 = caixa.createAccount(1, admin, { name: 'Banco SAL', type: 'conta_corrente', opening_balance: '1000,00', opening_date: '2024-01-01', entity_id: E1 }).id;
  const a2 = caixa.createAccount(1, admin, { name: 'Banco Pantanal', type: 'conta_corrente', opening_balance: '0', opening_date: '2024-01-01', entity_id: E2 }).id;
  const mov = (account_id, date, amount, direction, category_id) => caixa.createMovement(1, admin, { account_id, date, amount, direction, description: `Mov ${date}`, category_id });
  mov(a1, '2025-06-03', '3000,00', 'entrada', cat('Diárias e mensalidades'));
  mov(a1, '2025-06-08', '1200,00', 'saida', cat('Aluguel'));
  mov(a2, '2025-06-09', '500,00', 'entrada', cat('Diárias e mensalidades'));
  mov(a1, '2025-05-09', '1000,00', 'entrada', cat('Diárias e mensalidades'));
  // cobranças em aberto (pelo vencimento, relativo a hoje): a receber +10 d, vencidas há 45 e 100 dias; a pagar +40 d
  const entry = (aud, due, cents) => db.prepare("INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, created_at, updated_at) VALUES (1, ?, '52998224725', 'Fulano', 'Teste', ?, ?, 'aberto', 0, 0)").run(aud, cents, due);
  entry('cliente', iso(10), 20000); entry('cliente', iso(-45), 15000); entry('cliente', iso(-100), 5000); entry('fornecedor', iso(40), 8000);

  // CONTABILIDADE (DRE de junho/2025, CNPJ padrão = E1)
  ct.seedSuggested(1, admin);
  const acc = (code) => db.prepare('SELECT id FROM acc_accounts WHERE company_id = 1 AND code = ?').pluck().get(code);
  const L = (code, debit, credit) => ({ account_id: acc(code), debit: debit || '', credit: credit || '' });
  for (const [date, lines] of [['2025-06-10', [L('1.1.1.02', '5.000,00'), L('3.1.01', '', '5.000,00')]], ['2025-06-12', [L('5.1.04', '1.000,00'), L('1.1.1.02', '', '1.000,00')]], ['2025-06-13', [L('4.1.01', '500,00'), L('1.1.1.02', '', '500,00')]]]) {
    ct.postEntry(1, admin, ct.createEntry(1, admin, { date, history: 'Teste diretoria', lines }).id);
  }

  // FROTA: dois carros em unidades diferentes; locações em junho/2025 (10 e 5 dias)
  const veh = (plate, unitId) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, purchase_date, unit_id, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 'disponivel', '2024-01-01', ?, 0, 0)").run(plate, unitId).lastInsertRowid);
  const v1 = veh('AAA1A11', U1); const v2 = veh('BBB2B22', U2);
  const use = (vid, a, b, cents) => db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, start_date, end_date, returned_at, amount_cents, created_at, updated_at) VALUES (1, ?, 'locacao', ?, ?, ?, ?, 0, 0)").run(vid, a, b, b, cents);
  use(v1, '2025-06-01', '2025-06-10', 90000); use(v2, '2025-06-05', '2025-06-09', 50000);

  // COMERCIAL: uma reserva paga em junho/2025
  const rq = db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, version, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at)
    VALUES (1, 'R-1', 'confirmada', 'atendente', 'Cliente', 1, '{}', '{}', 'h', 120000, 'user', ?, ?)`).run(ts('2025-06-02'), ts('2025-06-02')).lastInsertRowid;
  db.prepare("INSERT INTO payments (company_id, request_id, version, provider, provider_ref, amount_cents, status, created_at, paid_at) VALUES (1, ?, 1, 'teste', 'p1', 120000, 'pago', ?, ?)").run(rq, ts('2025-06-02'), ts('2025-06-02'));

  // COMPLIANCE: um risco crítico
  cp.createRisk(1, admin, { title: 'Roubo de veículos', category: 'frota', probability: 5, impact: 5 });

  // FUNCIONÁRIO RESTRITO à unidade U1
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (6, ?)').run(U1);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (6, 1, 1, 0)').run();

  const express = (await import('express')).default;
  const app = express();
  const users = { 1: admin.user, 2: atendente.user, 3: diretorFat.user, 4: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/diretoria', dir.diretoriaRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/diretoria`;
});
after(() => { server?.close(); });

test('permissão diretoria.ver: só pessoas (HUMAN_ONLY), admin por padrão; atendente e Lion não veem', () => {
  assert.ok(perms.PERMISSIONS['diretoria.ver']);
  assert.ok(perms.HUMAN_ONLY.has('diretoria.ver'));
  assert.equal(perms.can(admin, 'diretoria.ver'), true);
  assert.equal(perms.can(atendente, 'diretoria.ver'), false);
  assert.equal(perms.can(lion, 'diretoria.ver'), false);
  assert.throws(() => dir.painel(1, atendente, JUN), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dir.painel(1, lion, JUN), { code: 'SEM_PERMISSAO' });
  assert.throws(() => dir.meta(1, lion), { code: 'SEM_PERMISSAO' });
});

test('períodos: mês com anterior e mesmo mês do ano anterior; mês corrente até o mesmo dia; datas validadas', () => {
  const p = dir.periodos(JUN, '2026-12-17');
  assert.deepEqual([p.atual.from, p.atual.to, p.anterior.from, p.anterior.to, p.ano_anterior.from, p.ano_anterior.to], ['2025-06-01', '2025-06-30', '2025-05-01', '2025-05-31', '2024-06-01', '2024-06-30']);
  const c = dir.periodos({ periodo: 'mes', mes: '2026-03' }, '2026-03-31');
  assert.equal(c.atual.to, '2026-03-31'); assert.equal(c.anterior.to, '2026-02-28', 'mesmo dia limitado ao fim do mês'); assert.equal(c.ano_anterior.to, '2025-03-31');
  const y = dir.periodos({ periodo: 'ano', ano: '2026' }, '2026-02-28');
  assert.equal(y.anterior, null); assert.deepEqual([y.ano_anterior.from, y.ano_anterior.to], ['2025-01-01', '2025-02-28']);
  const k = dir.periodos({ periodo: 'custom', from: '2025-06-11', to: '2025-06-20' }, '2026-12-17');
  assert.deepEqual([k.anterior.from, k.anterior.to], ['2025-06-01', '2025-06-10']);
  assert.throws(() => dir.periodos({ periodo: 'custom', from: '2024-01-01', to: '2025-06-01' }, '2026-12-17'), { code: 'PERIODO_LONGO' });
  assert.throws(() => dir.periodos({ periodo: 'mes', mes: '2027-01' }, '2026-12-17'), { code: 'PERIODO_FUTURO' });
  assert.throws(() => dir.periodos({ periodo: 'custom', from: '2025-06-10', to: '2025-06-01' }, '2026-12-17'), { code: 'PERIODO_INVALIDO' });
});

test('números do grupo em junho/2025 com comparações (faturamento, caixa realizado, DRE, frota, comercial)', () => {
  const d = dir.painel(1, admin, JUN);
  assert.deepEqual(d.autoaprovacoes, { permitido: true, pendentes: 0, list: [] }, 'lista "Autoaprovações" (078) presente e vazia');
  const F = d.blocos.faturamento;
  assert.equal(F.permitido, true); assert.equal(F.sem_dados, false);
  assert.equal(F.atual.faturado_cents, 170000, 'cancelada não entra');
  assert.equal(F.atual.faturas, 3); assert.equal(F.atual.ticket_medio_cents, 56667);
  assert.equal(F.anterior.faturado_cents, 80000); assert.equal(F.ano_anterior.faturado_cents, 40000);
  assert.equal(F.por_cnpj.length, 2);
  const C = d.blocos.caixa_realizado;
  assert.equal(C.atual.recebido_cents, 350000); assert.equal(C.atual.despesas_cents, 120000); assert.equal(C.atual.resultado_caixa_cents, 230000);
  assert.equal(C.anterior.recebido_cents, 100000); assert.equal(C.ano_anterior.recebido_cents, 0);
  const R = d.blocos.resultado;
  assert.equal(R.atual.receitas_cents, 500000); assert.equal(R.atual.custos_cents, 50000); assert.equal(R.atual.despesas_cents, 100000); assert.equal(R.atual.resultado_cents, 350000);
  assert.equal(R.atual.margem, 70); assert.equal(R.anterior.resultado_cents, 0);
  const V = d.blocos.frota;
  assert.equal(V.atual.veiculos, 2); assert.equal(V.atual.dias_locados, 15); assert.equal(V.atual.ocupacao, 25);
  assert.equal(V.atual.receita_cents, 140000); assert.equal(V.atual.diaria_media_cents, 9333);
  assert.deepEqual(V.por_unidade.map((u) => [u.unidade, u.ocupacao]), [['Cuiabá', 33.3], ['Várzea Grande', 16.7]]);
  const K = d.blocos.comercial;
  assert.equal(K.atual.ticket_medio_cents, 120000); assert.equal(K.atual.reservas_pagas, 1); assert.equal(K.anterior.receita_reservas_cents, 0);
  assert.equal(d.blocos.orcamento.sem_dados, true, 'sem orçamento aprovado para 2025');
  assert.match(d.blocos.orcamento.nota, /APROVADO para 2025/);
});

test('caixa hoje e projeção 30/60/90; inadimplência e aging pela mesma base do Contas e caixa', () => {
  const d = dir.painel(1, admin, JUN);
  const X = d.blocos.caixa;
  assert.equal(X.saldo_atual_cents, 100000 + 300000 - 120000 + 100000 + 50000);
  const base0 = X.saldo_atual_cents;
  assert.deepEqual(X.projecao.map((p) => [p.dias, p.saldo_final_cents]), [[30, base0 + 20000], [60, base0 + 20000 - 8000], [90, base0 + 20000 - 8000]]);
  const I = d.blocos.inadimplencia;
  assert.equal(I.vencido_cents, 20000); assert.equal(I.vencidos, 2); assert.equal(I.pct_inadimplencia, 50);
  const ag = Object.fromEntries(I.aging.map((a) => [a.label, a.valor_cents]));
  assert.equal(ag['31 a 60 dias'], 15000); assert.equal(ag['mais de 90 dias'], 5000); assert.equal(ag['1 a 30 dias'], 0);
});

test('filtro por CNPJ e por unidade; unidade/CNPJ de outra empresa é recusado', () => {
  const d = dir.painel(1, admin, { ...JUN, entity_id: String(E2) });
  assert.equal(d.blocos.faturamento.atual.faturado_cents, 20000);
  assert.equal(d.blocos.caixa_realizado.atual.recebido_cents, 50000);
  assert.equal(d.blocos.resultado.sem_dados, true, 'sem lançamentos contábeis neste CNPJ');
  assert.match(d.filtros.entity_name, /Pantanal/);
  const u = dir.painel(1, admin, { ...JUN, unit_id: String(U1) });
  assert.equal(u.blocos.frota.atual.veiculos, 1); assert.equal(u.blocos.frota.atual.receita_cents, 90000); assert.equal(u.blocos.frota.atual.ocupacao, 33.3);
  assert.equal(u.blocos.faturamento.atual.faturado_cents, 170000, 'a unidade filtra só a frota');
  assert.throws(() => dir.painel(1, admin, { ...JUN, entity_id: String(E3) }), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => dir.painel(1, admin, { ...JUN, unit_id: String(U9) }), { code: 'NAO_ENCONTRADO' });
});

test('cada bloco exige a permissão do módulo de origem; pendências só dos módulos que a pessoa vê', () => {
  const d = dir.painel(1, diretorFat, JUN);
  assert.equal(d.blocos.faturamento.permitido, true); assert.equal(d.blocos.faturamento.atual.faturado_cents, 170000);
  for (const k of ['caixa_realizado', 'caixa', 'inadimplencia', 'resultado', 'comercial', 'orcamento']) {
    assert.equal(d.blocos[k].permitido, false, k); assert.equal(d.blocos[k].atual, undefined, `${k} sem números`);
    assert.match(d.blocos[k].motivo, /precisa de/);
  }
  assert.equal(d.blocos.frota.permitido, true, 'todo funcionário vê a frota');
  assert.equal(d.blocos.frota.valores, false); assert.equal('receita_cents' in d.blocos.frota.atual, false, 'valores da frota exigem financeiro/painel');
  assert.ok(!d.pendencias.itens.some((x) => x.grupo === 'Compliance'));
  assert.ok(d.pendencias.sem_permissao.includes('Compliance'));
  const a = dir.painel(1, admin, JUN);
  assert.ok(a.pendencias.itens.some((x) => x.key === 'riscos_criticos' && x.n === 1 && x.nivel === 'alto'));
});

test('funcionário restrito às suas unidades: só a frota das suas unidades, nada consolidado', () => {
  const d = dir.painel(1, restrito, JUN);
  assert.equal(d.filtros.restrito, true);
  assert.equal(d.blocos.faturamento.permitido, false); assert.match(d.blocos.faturamento.motivo, /restrito/);
  assert.equal(d.blocos.caixa.permitido, false);
  assert.equal(d.blocos.frota.atual.veiculos, 1); assert.equal(d.blocos.frota.atual.receita_cents, 90000);
  assert.equal(d.pendencias.itens.length, 0);
  assert.throws(() => dir.painel(1, restrito, { ...JUN, unit_id: String(U2) }), { code: 'FORA_DA_UNIDADE' });
  assert.deepEqual(dir.meta(1, restrito).units.map((x) => x.id), [U1]);
  assert.deepEqual(dir.meta(1, restrito).entities, []);
});

test('isolamento por empresa e "sem dados" quando o módulo está vazio (nunca número inventado)', () => {
  const o = dir.painel(2, outra, JUN);
  assert.equal(o.blocos.faturamento.atual.faturado_cents, 999900);
  assert.equal(o.blocos.frota.sem_dados, true);
  assert.equal(o.blocos.caixa.sem_dados, true);
  assert.equal(o.pendencias.itens.length, 0);
  const v = dir.painel(3, vazia, JUN);
  for (const k of ['faturamento', 'caixa_realizado', 'resultado', 'caixa', 'inadimplencia', 'frota', 'comercial', 'orcamento']) {
    assert.equal(v.blocos[k].permitido, true, k); assert.equal(v.blocos[k].sem_dados, true, k); assert.equal(v.blocos[k].atual, undefined, k);
  }
  assert.deepEqual(dir.meta(2, outra).entities.map((e) => e.id), [E3]);
});

test('orçado × realizado: versão aprovada do ano, acumulado até o mês (regime de caixa)', () => {
  const cats = caixa.listCategories(1, admin);
  const locacao = cats.find((c) => c.name === 'Locação').id;
  const b = Number(db.prepare("INSERT INTO budgets (company_id, year, entity_id, version, name, status, origin, created_at, updated_at) VALUES (1, 2025, NULL, 1, 'Orçamento 2025', 'aprovado', 'vazio', 0, 0)").run().lastInsertRowid);
  db.prepare('INSERT INTO budget_lines (company_id, budget_id, category_id, month, amount_cents, updated_at) VALUES (1, ?, ?, 6, 300000, 0)').run(b, locacao);
  const o = dir.painel(1, admin, JUN).blocos.orcamento;
  assert.equal(o.sem_dados, false); assert.equal(o.versao, 1); assert.equal(o.mes, 6);
  assert.equal(o.acumulado.receitas.orcado_cents, 300000);
  assert.equal(o.acumulado.receitas.realizado_cents, 450000, 'entradas de maio e junho na categoria-filha de Locação');
  assert.equal(o.mes_ref.receitas.realizado_cents, 350000);
  assert.equal(o.acumulado.despesas.realizado_cents, 120000);
});

test('exportação CSV/XLSX só com o que a pessoa vê, registrada no audit_log', () => {
  const x = dir.exportFile(1, admin, 'xlsx', JUN);
  assert.equal(x.body.subarray(0, 2).toString(), 'PK'); assert.match(x.name, /^painel_diretoria_2025-06-01_2025-06-30\.xlsx$/);
  const c = dir.exportFile(1, admin, 'csv', JUN).body;
  assert.match(c, /Faturamento;Receita faturada;1700;800;400;R\$/);
  assert.match(c, /Resultado \(DRE\);Resultado do período;3500;0;0;R\$/);
  const f = dir.exportFile(1, diretorFat, 'csv', JUN).body;
  assert.match(f, /Caixa realizado;sem permissão/);
  assert.doesNotMatch(f, /Receita recebida/);
  assert.throws(() => dir.exportFile(1, admin, 'pdf', JUN), { code: 'FORMATO_INVALIDO' });
  assert.throws(() => dir.exportFile(1, atendente, 'csv', JUN), { code: 'SEM_PERMISSAO' });
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE company_id = 1 AND action = 'diretoria.exportado'").get());
});

test('rotas: meta, painel e exportação; atendente recebe 403; empresa vem do login', async () => {
  const get = (u, url) => fetch(base + url, { headers: { 'x-user': String(u) } });
  assert.equal((await get(2, '/painel?periodo=mes&mes=2025-06')).status, 403);
  assert.equal((await get(2, '/meta')).status, 403);
  const m = await (await get(1, '/meta')).json();
  assert.equal(m.blocos.faturamento, true); assert.equal(m.entities.length, 2);
  const p = await (await get(1, '/painel?periodo=mes&mes=2025-06')).json();
  assert.equal(p.blocos.faturamento.atual.faturado_cents, 170000);
  const o = await (await get(4, '/painel?periodo=mes&mes=2025-06')).json();
  assert.equal(o.blocos.faturamento.atual.faturado_cents, 999900);
  const bad = await get(1, '/painel?periodo=custom&from=2025-06-10&to=2025-06-01');
  assert.equal(bad.status, 400); assert.equal((await bad.json()).code, 'PERIODO_INVALIDO');
  const csv = await get(1, '/exportar.csv?periodo=mes&mes=2025-06');
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /painel_diretoria_2025-06-01_2025-06-30\.csv/);
  const xl = await get(3, '/exportar.xlsx?periodo=mes&mes=2025-06');
  assert.equal(xl.status, 200);
});
