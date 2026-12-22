// Frente 195 (P-193a/P-193b) — ENVIO AGENDADO do BI: o relatório roda com o ESCOPO DE UNIDADE DE QUEM AGENDOU, cruzado
// com o de cada destinatário (ninguém recebe unidade que o agendador não vê, nem unidade que ele próprio não vê), e com
// a REGIONAL guardada no relatório salvo. Relatório que só existe para a empresa toda não é enviado a quem é restrito
// nem por agendamento de quem é restrito. Canais injetados (sem rede). Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-195-ag-'));

let db, bi, xlsx;
const P = ['relatorios.ver', 'relatorios.agendar', 'faturamento.ver', 'orcamento.ver'];
const U = (id, role = 'agent', permissions = P) => ({ type: 'user', user: { id, name: `Pessoa ${id}`, role, company_id: 1, permissions: JSON.stringify(permissions) } });
const admin = U(1, 'admin'); const gerente = U(2); const resSul = U(3); const resNorte = U(4);
let A, B, RN;
const hoje = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const enviados = [];

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  bi = await import('../src/bi.js');
  xlsx = await import('../src/core/xlsx.js');
  for (const a of [admin, gerente, resSul, resNorte]) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, 1, ?)").run(a.user.id, a.user.name, `u195_${a.user.id}`, a.user.role, a.user.permissions);
  const ins = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
  A = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade Norte', 1, 0, 0)");
  B = ins("INSERT INTO units (company_id, name, active, created_at, updated_at) VALUES (1, 'Unidade Sul', 1, 0, 0)");
  RN = ins("INSERT INTO regionais (company_id, nome, ativo, created_at, updated_at) VALUES (1, 'Regional Norte', 1, 0, 0)");
  db.prepare('INSERT INTO regional_unidades (company_id, regional_id, unit_id) VALUES (1, ?, ?)').run(RN, A);
  for (const [uid, unit] of [[resSul.user.id, B], [resNorte.user.id, A]]) {
    db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(uid, unit);
    db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, 0)').run(uid);
  }
  const ent = ins("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Ficticia Ltda', 'Ficticia', '11222333000181', 0, 1, 0, 0)");
  for (const [nome, u, k] of [['NORTEX', A, 1], ['SULX', B, 2], ['SEMUNX', null, 4]]) {
    db.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at, unit_id)
      VALUES (1, ?, ?, ?, '52998224725', ?, ?, 'emitida', ?, ?, '{}', '<p></p>', 'x', 0, 0, ?)`).run(ent, 9000 + k, `Cliente ${nome}`, hoje(), hoje(), k * 10000, k * 10000, u);
  }
  bi._setChannels({
    mailReady: () => true, whatsapp: () => null,
    mail: async (m) => { enviados.push(m); },
    contact: (cid, uid) => ({ email: `pessoa${uid}@ficticio.test`, phone: null }),
  }, { delayMs: 0 });
});
after(() => { bi?._setChannels(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

/** Clientes das faturas que cada destinatário recebeu no anexo .xlsx (por e-mail). */
function recebidos() {
  const out = {};
  for (const m of enviados) {
    const linhas = xlsx.readXlsx(m.attachments[0].content);
    out[m.to] = { clientes: linhas.slice(1).map((l) => l[2]).sort().join(), texto: m.text };
  }
  enviados.length = 0;
  return out;
}
const agendar = (quem, savedId, recipients) => bi.createSchedule(1, quem, { saved_report_id: savedId, frequency: 'diario', hour: 8, channels: { email: true, xlsx: true }, recipients });
const statusDe = (scheduleId) => Object.fromEntries(db.prepare('SELECT user_id, status, error FROM bi_schedule_runs WHERE schedule_id = ? ORDER BY id').all(scheduleId).map((r) => [r.user_id, r]));

test('agendado por quem vê tudo: cada destinatário recebe só o que o próprio escopo deixa', async () => {
  const s = bi.createSaved(1, admin, { name: 'Faturas do mês', report_key: 'faturamento', period: 'mes_atual', shared: 1 });
  const ag = agendar(admin, s.id, [gerente.user.id, resSul.user.id, resNorte.user.id]);
  const r = await bi.runScheduleNow(1, admin, ag.id);
  assert.equal(r.enviados, 3);
  const got = recebidos();
  assert.equal(got['pessoa2@ficticio.test'].clientes, 'Cliente NORTEX,Cliente SEMUNX,Cliente SULX', 'gerente não restrita: empresa toda');
  assert.equal(got['pessoa3@ficticio.test'].clientes, 'Cliente SULX', 'restrita à Sul: só a Sul');
  assert.equal(got['pessoa4@ficticio.test'].clientes, 'Cliente NORTEX', 'restrito à Norte: só a Norte');
  assert.ok(!/NORTEX|SEMUNX/.test(got['pessoa3@ficticio.test'].texto));
});

test('agendado por quem é restrito: o envio roda com o escopo de quem agendou (nem o administrador recebe além dele)', async () => {
  const s = bi.createSaved(1, resSul, { name: 'Faturas da minha unidade', report_key: 'faturamento', period: 'mes_atual', shared: 1 });
  const ag = agendar(resSul, s.id, [admin.user.id, gerente.user.id, resSul.user.id, resNorte.user.id]);
  const r = await bi.runScheduleNow(1, resSul, ag.id);
  assert.equal(r.enviados, 4);
  const got = recebidos();
  assert.equal(got['pessoa1@ficticio.test'].clientes, 'Cliente SULX', 'administrador recebe só o que o agendador vê');
  assert.equal(got['pessoa2@ficticio.test'].clientes, 'Cliente SULX');
  assert.equal(got['pessoa3@ficticio.test'].clientes, 'Cliente SULX');
  assert.equal(got['pessoa4@ficticio.test'].clientes, '', 'restrito à Norte: Sul ∩ Norte = nada (não ganha a Sul)');
  // o escopo é o de HOJE de quem agendou: se deixar de ser restrito, o envio volta a seguir só o escopo de cada destinatário
  db.prepare('UPDATE user_unit_scope SET restricted = 0 WHERE user_id = ?').run(resSul.user.id);
  await bi.runScheduleNow(1, admin, ag.id);
  assert.equal(recebidos()['pessoa1@ficticio.test'].clientes, 'Cliente NORTEX,Cliente SEMUNX,Cliente SULX');
  db.prepare('UPDATE user_unit_scope SET restricted = 1 WHERE user_id = ?').run(resSul.user.id);
});

test('P-193b: o envio agendado leva a regional guardada no relatório salvo', async () => {
  const s = bi.createSaved(1, admin, { name: 'Faturas da Regional Norte', report_key: 'faturamento', period: 'mes_atual', shared: 1, regional: RN });
  const ag = agendar(admin, s.id, [gerente.user.id, resSul.user.id]);
  await bi.runScheduleNow(1, admin, ag.id);
  const got = recebidos();
  assert.equal(got['pessoa2@ficticio.test'].clientes, 'Cliente NORTEX', 'só as unidades da regional');
  assert.match(got['pessoa2@ficticio.test'].texto, /Regional: Regional Norte/);
  assert.equal(got['pessoa3@ficticio.test'].clientes, '', 'restrita à Sul não ganha a Norte pela regional');
  // regional desativada depois: ninguém recebe "todas" por engano
  db.prepare('UPDATE regionais SET ativo = 0 WHERE id = ?').run(RN);
  const r = await bi.runScheduleNow(1, admin, ag.id);
  assert.equal(r.enviados, 0); assert.equal(r.sem_permissao, 2); assert.equal(enviados.length, 0);
  assert.match(db.prepare('SELECT error FROM bi_schedule_runs WHERE schedule_id = ? ORDER BY id DESC').pluck().get(ag.id), /Regional não encontrada/);
  db.prepare('UPDATE regionais SET ativo = 1 WHERE id = ?').run(RN);
});

test('relatório só da empresa toda: não vai para destinatário restrito, nem por agendamento de quem é restrito', async () => {
  const s = bi.createSaved(1, admin, { name: 'Orçado × realizado', report_key: 'orcado_realizado', period: 'ano_atual', shared: 1 });
  const ag = agendar(admin, s.id, [gerente.user.id, resSul.user.id]);
  const r = await bi.runScheduleNow(1, admin, ag.id);
  assert.equal(r.enviados, 1); assert.equal(r.sem_permissao, 1);
  const st = statusDe(ag.id);
  assert.equal(st[gerente.user.id].status, 'enviado');
  assert.equal(st[resSul.user.id].status, 'sem_permissao');
  assert.match(st[resSul.user.id].error, /é da empresa toda; seu acesso é restrito à\(s\) unidade\(s\): Unidade Sul/);
  enviados.length = 0;
  // agendado pela restrita: nem a gerente (que abriria o relatório na tela) recebe por este agendamento
  const ag2 = agendar(resSul, s.id, [gerente.user.id]);
  const r2 = await bi.runScheduleNow(1, admin, ag2.id);
  assert.equal(r2.enviados, 0); assert.equal(r2.sem_permissao, 1); assert.equal(enviados.length, 0);
});
