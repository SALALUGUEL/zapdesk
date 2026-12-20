// 130 — Painel principal (tela inicial): GET /api/painel/resumo.
// Cada bloco só vem para quem tem a permissão do módulo (atendente não vê financeiro/faturamento), empresa ativa isolada,
// escopo de unidade do restrito, aprovações da fila única da governança e o Lion (IA) fora.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-130-painel-'));
let db, P, frota, fin, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]', name = `U${id}`) => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'admin', 1, '[]', 'Maria Gestora');
const atendente = U(7, 'agent', 1, '[]', 'Ana Atendente');
const financeiro = U(6, 'agent', 1, '["financeiro.ver","faturamento.ver"]');
const aprovador = U(9, 'agent', 1, '["fornecedores.aprovar"]');
const restrito = U(10, 'agent', 1, '["financeiro.ver"]');
const outra = U(8, 'admin', 2);
const lion = { type: 'lion' };
const today = () => new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const ts = () => Math.floor(Date.now() / 1000);
let UN_A, UN_B;

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  P = await import('../src/painel-exec.js');
  frota = await import('../src/frota/store.js');
  fin = await import('../src/financeiro.js');
  const tarefas = await import('../src/tarefas.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada Dois', 'dois', 0)").run();
  db.prepare("UPDATE companies SET name = 'SAL Matriz' WHERE id = 1").run();
  for (const [id, cid] of [[1, 1], [6, 1], [7, 1], [8, 2], [9, 1], [10, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  // unidades A e B na empresa 1; o restrito (10) só na A
  UN_A = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Cuiabá Centro', 'CBA', 1, ?, ?)").run(ts(), ts()).lastInsertRowid);
  UN_B = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 'VG', 1, ?, ?)").run(ts(), ts()).lastInsertRowid);
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (10, ?)').run(UN_A);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (10, 1, 1, ?)').run(ts());
  // frota: 3 carros na empresa 1 (2 na A, 1 na B, um em manutenção) e 5 na empresa 2
  frota.createVehicle(1, admin, { plate: 'AAA1A11', brand: 'Fiat', model: 'Mobi', unit_id: UN_A });
  const v2 = frota.createVehicle(1, admin, { plate: 'AAA1A12', brand: 'Fiat', model: 'Argo', unit_id: UN_A });
  frota.createVehicle(1, admin, { plate: 'BBB2B22', brand: 'VW', model: 'Polo', unit_id: UN_B });
  db.prepare("UPDATE fleet_vehicles SET status = 'manutencao' WHERE id = ?").run(v2.id);
  for (let i = 0; i < 5; i++) frota.createVehicle(2, outra, { plate: `CCC3C3${i}`, brand: 'Fiat', model: 'Mobi' });
  // financeiro: a receber vencido na empresa 1 (unidade B) e na empresa 2
  fin.createEntry(1, admin, { audience: 'cliente', doc: '52998224725', name: 'Cliente Um', description: 'Locação de novembro', amount: '1250,00', due_date: day(-5), unit_id: UN_B });
  fin.createEntry(2, outra, { audience: 'cliente', doc: '52998224725', name: 'Cliente Dois', description: 'Locação', amount: '99,00', due_date: day(-3) });
  // tarefas: uma atrasada para a atendente; uma da empresa 2 para ninguém da 1
  tarefas.createTask(1, admin, { title: 'Conferir vistoria do Mobi', assignee_id: 7, due_date: day(-2) });
  tarefas.createTask(1, admin, { title: 'Ligar para o cliente', assignee_id: 7, due_date: day(4) });
  // fornecedor em análise (decisão de quem tem "fornecedores.aprovar")
  db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (1, '11222333000181', 'Auto Peças Pantanal', 'em_analise', ?, ?)").run(ts(), ts());
  db.prepare("INSERT INTO suppliers (company_id, cnpj, name, status, created_at, updated_at) VALUES (2, '11222333000181', 'Fornecedor da Dois', 'em_analise', ?, ?)").run(ts(), ts());

  const express = (await import('express')).default;
  const app = express();
  const users = Object.fromEntries([admin, atendente, financeiro, aprovador, restrito, outra].map((a) => [a.user.id, a.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/painel', P.painelRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const get = async (user) => { const r = await fetch(`${base}/api/painel/resumo`, { headers: user ? { 'x-user': String(user.user.id) } : {} }); return { status: r.status, j: await r.json() }; };
const ids = (list) => list.map((x) => x.id);

test('atendente: sem financeiro/faturamento; vê frota, reservas, conversas e as próprias tarefas', async () => {
  const { status, j } = await get(atendente);
  assert.equal(status, 200);
  assert.equal(j.saudacao.nome, 'Ana');
  assert.equal(j.saudacao.empresa.nome, 'SAL Matriz');
  for (const k of ['financeiro', 'faturamento']) assert.equal(k in j.blocos, false, `não deveria vir ${k}`);
  assert.ok(!ids(j.kpis).includes('receber_vencido') && !ids(j.kpis).includes('faturas_mes'));
  assert.ok(!ids(j.atalhos).includes('novo_lancamento') && !ids(j.atalhos).includes('nova_fatura'));
  assert.ok(!JSON.stringify(j).includes('125000'), 'nenhum valor financeiro vaza');
  assert.equal(j.blocos.frota.total, 3);
  assert.ok(j.blocos.atendimento, 'empresa do atendimento: indicadores de conversas');
  assert.ok(ids(j.kpis).includes('fila'));
  assert.deepEqual(j.blocos.tarefas, { abertas: 2, atrasadas: 1 });
  assert.ok(ids(j.pendencias).includes('tarefas_atrasadas'));
  assert.ok(!ids(j.kpis).includes('aprovacoes'), 'quem não decide nada não vê o indicador de aprovações');
  assert.ok(ids(j.atalhos).includes('nova_reserva') && ids(j.atalhos).includes('nova_conversa'));
});

test('financeiro: números iguais aos do resumo do módulo (sem regra duplicada)', async () => {
  const { j } = await get(financeiro);
  const s = fin.summary(1);
  assert.equal(j.blocos.financeiro.receber_vencido_cents, s.receber_vencido_cents);
  assert.equal(j.blocos.financeiro.receber_vencido_cents, 125000);
  assert.ok(j.blocos.faturamento);
  assert.equal('frota' in j.blocos, true); // frota.ver é padrão de todo atendente
  assert.ok(!ids(j.atalhos).includes('novo_lancamento'), 'só ver não dá o atalho de lançar');
});

test('administrador: todos os blocos e atalhos; manutenção e documentos', async () => {
  const { j } = await get(admin);
  for (const k of ['atendimento', 'reservas', 'frota', 'financeiro', 'faturamento', 'tarefas', 'aprovacoes', 'documentos']) assert.ok(k in j.blocos, k);
  assert.equal(j.blocos.frota.manutencao, 1);
  assert.equal(j.blocos.frota.disponivel, 2);
  assert.ok('aguardando_decisao' in j.blocos.reservas);
  for (const a of ['novo_lancamento', 'nova_fatura', 'novo_cliente', 'novo_veiculo', 'nova_tarefa']) assert.ok(ids(j.atalhos).includes(a), a);
  assert.equal(j.saudacao.restrito, false);
});

test('aprovações: a fila única da governança chega às pendências de quem decide (e só da própria empresa)', async () => {
  const { j } = await get(aprovador);
  assert.equal(j.blocos.aprovacoes.total, 1);
  const p = j.pendencias.find((x) => x.aprovacao);
  assert.equal(p.titulo, 'Auto Peças Pantanal');
  assert.equal(p.btn, '#btnPortal');
  assert.ok(ids(j.kpis).includes('aprovacoes'));
  const at = await get(atendente);
  assert.equal(at.j.pendencias.some((x) => x.aprovacao), false);
});

test('isolamento: a empresa 2 só vê os próprios números e não tem atendimento', async () => {
  const { j } = await get(outra);
  assert.equal(j.saudacao.empresa.id, 2);
  assert.equal(j.blocos.frota.total, 5);
  assert.equal(j.blocos.financeiro.receber_vencido_cents, 9900);
  assert.equal(j.blocos.tarefas.abertas, 0);
  assert.equal('atendimento' in j.blocos, false);
  assert.ok(!ids(j.atalhos).includes('nova_conversa'));
  assert.deepEqual(j.pendencias.filter((x) => x.aprovacao).map((x) => x.titulo), ['Fornecedor da Dois']);
  // e a empresa 1 não enxerga a 2
  const a = await get(admin);
  assert.equal(a.j.blocos.frota.total, 3);
  assert.ok(!a.j.pendencias.some((x) => x.titulo === 'Fornecedor da Dois'));
});

test('escopo de unidade: o restrito vê só a frota e o financeiro das suas unidades', async () => {
  const { j } = await get(restrito);
  assert.equal(j.saudacao.restrito, true);
  assert.deepEqual(j.saudacao.unidades.map((u) => u.code), ['CBA']);
  assert.equal(j.blocos.frota.total, 2);
  assert.equal(j.blocos.financeiro.receber_vencido_cents, 0, 'o vencido é da unidade B');
});

test('Lion (IA) e automações não usam o painel; sem login é 401', async () => {
  assert.throws(() => P.resumoPainel(1, lion), (e) => e.status === 403 && /Lion/.test(e.message));
  assert.throws(() => P.resumoPainel(1, { type: 'system' }), (e) => e.status === 403);
  const r = await get(null);
  assert.equal(r.status, 401);
});

test('licenciado com módulos fora do plano bloqueados: o bloco do módulo some (mesmo portão das rotas)', async () => {
  const L = await import('../src/licenciamento.js');
  const R = await import('../src/licenciamento-regras.js');
  const gestor = U(1, 'admin');
  const p = L.createPlan(1, gestor, { name: 'Plano só frota 130', modules: ['frota'] });
  const l = L.createLicensee(1, gestor, { razao_social: 'Licenciado Painel Ltda', cnpj: '11444777000161', plan_id: p.id, status: 'ativo' });
  const tid = l.tenant_company_id;
  const lic = { type: 'user', user: { id: 9100, name: 'Lia', role: 'admin', company_id: tid, home_company_id: tid, permissions: '[]' } };
  db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (9100, 'Lia', 'lia130', 'x', 'admin', ?)").run(tid);
  const antes = P.resumoPainel(tid, lic);
  assert.ok(antes.blocos.financeiro && antes.blocos.frota, 'opção desligada: tudo igual');
  R.setOptions(1, gestor, { bloquear_modulos: true });
  try {
    const r = P.resumoPainel(tid, lic);
    assert.ok(r.blocos.frota, 'frota está no plano');
    for (const k of ['financeiro', 'faturamento', 'reservas', 'tarefas']) assert.equal(k in r.blocos, false, `${k} fora do plano`);
    assert.ok(!ids(r.atalhos).includes('novo_lancamento') && !ids(r.atalhos).includes('nova_tarefa'));
    assert.ok(ids(r.atalhos).includes('novo_veiculo'));
  } finally { R.setOptions(1, gestor, { bloquear_modulos: false }); }
});
