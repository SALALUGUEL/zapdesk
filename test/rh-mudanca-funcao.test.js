// RH — troca de cargo com data e alerta automático do ASO de mudança de risco ocupacional (migração
// 112_rh_mudanca_funcao; NR-7 itens 7.5.6 d e 7.5.10). A troca fica registrada ao mudar o cargo na ficha (data
// informada ou hoje); o RH decide se muda o risco (a definir / sim / não); o alerta aparece na lista de ASO até haver
// ASO de "Mudança de função" depois da troca anterior. Permissão rh.gerenciar (HUMAN_ONLY), escopo de unidade,
// isolamento entre empresas e Lion bloqueado. Sem rede. Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-rh-troca-'));
let db, rh, dp, g, mf, perms, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["rh.ver"]');
const gestorRh = U(3, 'agent', 1, '["rh.ver","rh.gerenciar"]');
const outra = U(6, 'admin', 2);
const lion = { type: 'lion' };
const cpf = (nine) => {
  const d = String(nine).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
};

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  rh = await import('../src/rh.js');
  dp = await import('../src/rh-pessoal.js');
  g = await import('../src/rh-gestao.js');
  mf = await import('../src/rh-mudanca-funcao.js');
  perms = await import('../src/core/permissions.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [6, 2]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `mf${id}`, cid);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: gestorRh.user, 6: outra.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/rh', rh.rhRouter({ auth }));
  app.use('/api/rh', g.rhGestaoRouter({ auth }));
  app.use('/api/rh', mf.rhMudancaFuncaoRouter({ auth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = (user, url, opts = {}) => fetch(base + url, { ...opts, headers: { 'x-user': String(user), 'content-type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
const alertas = (actor = gestorRh) => g.asoAlerts(1, actor).list.filter((x) => x.role_change_id);

let P1; let P2; let A;
test('troca de cargo na ficha registra a data (informada ou hoje) e o cargo de antes; sem troca, nada', () => {
  const day = rh.today();
  P1 = dp.createPosition(1, gestorRh, { title: 'Atendente de locação', aso_months: 12 });
  P2 = dp.createPosition(1, gestorRh, { title: 'Manobrista', aso_months: 12 });
  A = rh.createEmployee(1, gestorRh, { name: 'Ana Troca', cpf: cpf(610000001), admission_date: rh.addYears(day, -2), position_id: P1.id });
  rh.addDocument(1, gestorRh, A.id, { type: 'aso', aso_kind: 'admissional', issued_at: rh.addYears(day, -2), expires_at: rh.addDays(day, 200) });
  assert.equal(alertas().length, 0);
  rh.updateEmployee(1, gestorRh, A.id, { phone: '65999990000' }); // sem troca de cargo
  assert.equal(mf.listChanges(1, gestorRh, A.id).list.length, 0);
  // data inválida recusa ANTES de gravar
  assert.throws(() => rh.updateEmployee(1, gestorRh, A.id, { position_id: P2.id, role_title: '', role_change_date: '31/13/2026' }), { code: 'DATA_INVALIDA' });
  assert.equal(db.prepare('SELECT position_id FROM hr_employees WHERE id = ?').pluck().get(A.id), P1.id);
  assert.throws(() => rh.updateEmployee(1, gestorRh, A.id, { position_id: P2.id, risk_change: 'talvez' }), { code: 'RISCO_INVALIDO' });
  const quando = rh.addDays(day, 15); // troca programada
  rh.updateEmployee(1, gestorRh, A.id, { position_id: P2.id, role_title: '', role_change_date: quando });
  const l = mf.listChanges(1, gestorRh, A.id).list;
  assert.equal(l.length, 1);
  assert.equal(l[0].change_date, quando);
  assert.equal(l[0].from_title, 'Atendente de locação');
  assert.equal(l[0].to_title, 'Manobrista');
  assert.equal(l[0].risk_change, 'a_definir');
  assert.ok(db.prepare("SELECT 1 FROM hr_events WHERE employee_id = ? AND body LIKE '%Troca de cargo%'").get(A.id));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'rh.troca_cargo'").get());
});

test('alerta automático: a definir → médio; sim sem ASO → alto com prazo na data da troca; ASO de mudança resolve; não muda → some', async () => {
  let al = alertas();
  assert.equal(al.length, 1);
  assert.equal(al[0].code, 'MUDANCA_FUNCAO_DEFINIR');
  assert.equal(al[0].severity, 'medio');
  const id = al[0].role_change_id;
  assert.ok(g.gestaoSummary(1, gestorRh).aso_alertas >= 1, 'entra no contador do resumo do RH');
  // decisão humana pela rota (rota nova PUT /api/rh/trocas-cargo/:id/risco)
  let r = await call(2, `/api/rh/trocas-cargo/${id}/risco`, { method: 'PUT', body: { risk_change: 'sim' } });
  assert.equal(r.status, 403, 'só leitura não decide');
  r = await call(6, `/api/rh/trocas-cargo/${id}/risco`, { method: 'PUT', body: { risk_change: 'sim' } });
  assert.equal(r.status, 404, 'outra empresa');
  assert.throws(() => mf.decideRisk(1, lion, id, { risk_change: 'sim' }), { status: 403 });
  assert.throws(() => mf.decideRisk(1, gestorRh, id, { risk_change: 'a_definir' }), { code: 'RISCO_INVALIDO' });
  r = await call(3, `/api/rh/trocas-cargo/${id}/risco`, { method: 'PUT', body: { risk_change: 'sim', note: 'conforme PCMSO' } });
  assert.equal(r.status, 200);
  al = alertas();
  assert.equal(al[0].code, 'ASO_MUDANCA_FUNCAO');
  assert.equal(al[0].severity, 'alto');
  assert.match(al[0].message, /antes de/);
  assert.match(al[0].message, /7\.5\.10/);
  // ASO de outro tipo não resolve; o de mudança de função, emitido antes da data da troca (como a norma pede), resolve
  const day = rh.today();
  rh.addDocument(1, gestorRh, A.id, { type: 'aso', aso_kind: 'periodico', issued_at: day, expires_at: rh.addDays(day, 365) });
  assert.equal(alertas()[0].code, 'ASO_MUDANCA_FUNCAO');
  rh.addDocument(1, gestorRh, A.id, { type: 'aso', aso_kind: 'mudanca_funcao', issued_at: day, expires_at: rh.addDays(day, 365) });
  assert.equal(alertas().length, 0);
  // nova troca (de volta), sem ASO de mudança depois da troca anterior: alerta de novo
  rh.updateEmployee(1, gestorRh, A.id, { position_id: P1.id, role_title: '', role_change_date: rh.addDays(day, 30), risk_change: 'sim' });
  al = alertas();
  assert.equal(al.length, 1);
  assert.equal(al[0].code, 'ASO_MUDANCA_FUNCAO');
  // o RH decide que não muda o risco → some
  mf.decideRisk(1, gestorRh, al[0].role_change_id, { risk_change: 'nao' });
  assert.equal(alertas().length, 0);
});

test('troca já passada sem ASO: mensagem de atraso; correção de data e cancelamento auditados', () => {
  const day = rh.today();
  const B = rh.createEmployee(1, gestorRh, { name: 'Bruno Passado', cpf: cpf(610000002), admission_date: rh.addYears(day, -1), position_id: P1.id });
  rh.updateEmployee(1, gestorRh, B.id, { position_id: P2.id, role_title: '', role_change_date: rh.addDays(day, -10), risk_change: 'sim' });
  const al = alertas().find((x) => x.employee_id === B.id);
  assert.match(al.message, /sem ASO/);
  assert.equal(al.due, rh.addDays(day, -10));
  assert.throws(() => mf.setChangeDate(1, gestorRh, al.role_change_id, { change_date: 'x' }), { code: 'DATA_INVALIDA' });
  mf.setChangeDate(1, gestorRh, al.role_change_id, { change_date: rh.addDays(day, -12) });
  assert.equal(alertas().find((x) => x.employee_id === B.id).due, rh.addDays(day, -12));
  assert.throws(() => mf.cancelChange(1, gestorRh, al.role_change_id, {}), { code: 'SEM_MOTIVO' });
  mf.cancelChange(1, gestorRh, al.role_change_id, { reason: 'lançada por engano' });
  assert.ok(!alertas().some((x) => x.employee_id === B.id));
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'rh.troca_cargo_cancelada'").get());
});

test('permissões: leitura (rh.ver) e Lion não veem as trocas; outra empresa 404; rh.gerenciar é HUMAN_ONLY', async () => {
  assert.throws(() => mf.listChanges(1, leitor, A.id), { code: 'SEM_PERMISSAO' });
  assert.throws(() => mf.listChanges(1, lion, A.id), { code: 'SEM_PERMISSAO' });
  assert.equal((await call(2, `/api/rh/colaboradores/${A.id}/trocas-cargo`)).status, 403);
  assert.equal((await call(6, `/api/rh/colaboradores/${A.id}/trocas-cargo`)).status, 404);
  assert.equal((await call(3, `/api/rh/colaboradores/${A.id}/trocas-cargo`)).status, 200);
  assert.ok(perms.HUMAN_ONLY.has('rh.gerenciar'));
  assert.equal(g.asoAlerts(2, outra).list.filter((x) => x.employee_id === A.id).length, 0);
});
