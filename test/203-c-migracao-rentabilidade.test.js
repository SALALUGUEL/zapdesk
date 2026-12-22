// Frente 203 — P-182e (a importação da migração passa pela conferência de "dias de débito" e "débito automático" do
// cliente: só com crm.desbloquear, com motivo "migração lote N" e auditoria) e P-183l (a rentabilidade do painel de
// indicadores e da Diretoria recebe a unidade de quem pede: o "adiantamento de clientes" deixa de vir zerado para o
// restrito e nunca mostra o de outra unidade). Dados FICTÍCIOS, sem rede: servidor de verdade, pedidos por HTTP.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-203-migr-'));

let db, fro, bi, rent, server, base;
const U = (id, name, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'Ana Administradora', 'admin');
const importador = U(2, 'Ivo Importador', 'agent', 1, JSON.stringify(['migracao.ver', 'migracao.importar'])); // importa, mas NÃO desbloqueia cliente
const dirRestrito = U(3, 'Rita Diretoria Unidade A', 'agent', 1, JSON.stringify(['diretoria.ver', 'painel.ver', 'financeiro.ver', 'frota.ver', 'relatorios.ver']));
const dirGeral = U(4, 'Gil Diretoria', 'agent', 1, JSON.stringify(['diretoria.ver', 'painel.ver', 'financeiro.ver', 'frota.ver', 'relatorios.ver']));
const semValores = U(5, 'Sara Sem Valores', 'agent', 1, JSON.stringify(['diretoria.ver', 'frota.ver']));
const users = Object.fromEntries([admin, importador, dirRestrito, dirGeral, semValores].map((a) => [a.user.id, a.user]));
const lion = { type: 'lion' };
const now = () => Math.floor(Date.now() / 1000);
const hoje = () => new Date((now() - 4 * 3600) * 1000).toISOString().slice(0, 10);
const x = {};
let seq = 203000;

function cpf(n) {
  const d = String(n).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
}
/** Reserva paga online (lançamento 'reserva_online' recebido), ainda sem carro retirado = adiantamento de cliente. */
function reservaPaga(code, cents, unit) {
  const t = now();
  const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_doc, input_json, quote_json, quote_hash, total_cents,
    created_by_type, created_at, updated_at, start_at, end_at, unit_id) VALUES (1, ?, 'confirmada', 'site', 'Cliente Ficticio', '52998224725', '{}', '{}', 'h', ?, 'customer', ?, ?, ?, ?, ?)`)
    .run(code, cents, t, t, t - 86400, t + 2 * 86400, unit).lastInsertRowid);
  const pid = ++seq;
  db.prepare("INSERT INTO payments (id, company_id, request_id, version, provider, provider_ref, amount_cents, status, created_at, paid_at) VALUES (?, 1, ?, 1, 'demo', ?, ?, 'pago', ?, ?)").run(pid, rid, `ref-${pid}`, cents, t, t);
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(rid);
  fro.aoEventoDoGateway({ providerName: 'demo', payment: { id: pid, company_id: 1, amount_cents: cents }, request: r, result: 'confirmado', ev: { amountCents: cents, pagoEm: hoje() } });
  return rid;
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  fro = await import('../src/fin-reserva-online.js');
  bi = await import('../src/bi.js');
  rent = await import('../src/frota/rentabilidade.js');
  const t = now();
  for (const a of Object.values(users)) db.prepare("INSERT OR REPLACE INTO users (id, name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'x', ?, ?, ?)").run(a.id, a.name, `u203c-${a.id}`, a.role, a.company_id, a.permissions);
  const un = (nome, cod) => Number(db.prepare("INSERT INTO units (company_id, name, code, cidade, uf, active, created_at, updated_at) VALUES (1, ?, ?, 'Cidade', 'MT', 1, ?, ?)").run(nome, cod, t, t).lastInsertRowid);
  x.unA = un('Norte 203', 'N203'); x.unB = un('Sul 203', 'S203');
  db.prepare('INSERT OR IGNORE INTO user_units (user_id, unit_id) VALUES (3, ?)').run(x.unA);
  db.prepare('INSERT OR REPLACE INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (3, 1, 1, 0)').run();
  const car = (plate, unit) => Number(db.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Marca', 'Ficticio', 'disponivel', ?, ?, ?)").run(plate, unit, t - 40 * 86400, t).lastInsertRowid);
  x.carA = car('RNT1A11', x.unA); x.carB = car('RNT2B22', x.unB);

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/migracao', (await import('../src/migracao.js')).migracaoRouter({ auth }));
  app.use('/api/diretoria', (await import('../src/diretoria.js')).diretoriaRouter({ auth }));
  app.use('/api/frota', (await import('../src/frota/routes.js')).frotaRouter({ auth }));
  await new Promise((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const call = async (actor, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'x-user': String(actor.user.id), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* texto */ }
  return { status: res.status, body: json, text };
};
const ok = (r, rotulo) => { assert.ok(r.status >= 200 && r.status < 300, `${rotulo}: ${r.status} ${r.text.slice(0, 400)}`); return r.body; };
/** Carrega a planilha (CSV com o cabeçalho = chave do campo), liga as colunas, simula e importa — tudo por HTTP. */
async function lote(actor, rows) {
  const fd = new FormData();
  fd.append('entity', 'clientes');
  fd.append('file', new Blob([rows.map((r) => r.join(';')).join('\r\n')], { type: 'text/csv' }), 'clientes.csv');
  const res = await fetch(`${base}/api/migracao/lotes`, { method: 'POST', headers: { 'x-user': String(actor.user.id) }, body: fd });
  const b = await res.json();
  assert.equal(res.status, 200, `carregar: ${JSON.stringify(b).slice(0, 300)}`);
  ok(await call(actor, 'PUT', `/api/migracao/lotes/${b.id}/mapeamento`, { mapping: rows[0] }), 'mapeamento');
  const sim = ok(await call(actor, 'POST', `/api/migracao/lotes/${b.id}/simular`), 'simular');
  const imp = ok(await call(actor, 'POST', `/api/migracao/lotes/${b.id}/importar`, { confirmacao: 'IMPORTAR' }), 'importar');
  const linhas = ok(await call(actor, 'GET', `/api/migracao/lotes/${b.id}/linhas`), 'linhas').list;
  return { id: b.id, sim, imp, linhas };
}
const cliente = (doc) => db.prepare('SELECT * FROM customers WHERE company_id = 1 AND doc = ?').get(doc);
const regra = (id) => db.prepare("SELECT * FROM audit_log WHERE action = 'crm.regra_debito_alterada' AND entity_id = ? ORDER BY id").all(String(id)).map((a) => ({ ...a, detail: JSON.parse(a.detail) }));

test('203 (P-182e) importação SEM crm.desbloquear: a linha entra, os dois campos ficam no padrão e o lote registra o que deixou de aplicar', async () => {
  const d1 = cpf(203001); const d2 = cpf(203002);
  const r = await lote(importador, [
    ['nome', 'cpf_cnpj', 'dias_tolerancia', 'debito_automatico', 'nacionalidade'],
    ['Cliente Ficticio Um', d1, '15', 'sim', 'Brasileira'],
    ['Cliente Ficticio Dois', d2, '', '', ''],
  ]);
  assert.equal(r.imp.summary.importaria, 2, 'as duas linhas entram');
  const c1 = cliente(d1); const c2 = cliente(d2);
  assert.ok(c1 && c2);
  assert.equal(c1.debt_days, null, 'dias de débito: padrão da empresa'); assert.equal(c1.auto_debt, null, 'débito automático: padrão da empresa');
  assert.equal(c1.nationality, 'Brasileira', 'os demais campos são gravados normalmente');
  assert.deepEqual(regra(c1.id), [], 'nada mudou, nada a auditar');
  // o lote registra o que deixou de aplicar: na simulação, na importação e na linha
  for (const s of [r.sim.summary, r.imp.summary]) {
    assert.deepEqual(s.campos_nao_aplicados.map((k) => k.linhas), [1, 1]);
    assert.match(s.campos_nao_aplicados.map((k) => k.campo).join(' | '), /Dias de tolerância.*débito.* automático/i);
    assert.match(s.campos_nao_aplicados_nota, /só quem pode desbloquear cliente/);
  }
  const l1 = r.linhas.find((l) => l.line === 2);
  assert.match(l1.reason, /Dias de tolerância.*não aplicado — só quem pode desbloquear cliente/);
  assert.match(l1.reason, /automático.*não aplicado/);
  assert.equal(r.linhas.find((l) => l.line === 3).reason, null, 'linha sem esses campos: nenhum aviso');
  const aud = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE action = 'migracao.importacao' AND entity_id = ?").pluck().get(String(r.id)));
  assert.equal(aud.campos_nao_aplicados.length, 2, 'a auditoria da importação guarda o que não foi aplicado');
  // os dados de origem continuam guardados (nada se perde)
  assert.match(db.prepare("SELECT data_json FROM migr_raw WHERE target_table = 'customers' AND target_id = ?").pluck().get(c1.id), /"dias_tolerancia":"15"/);
});

test('203 (P-182e) importação COM crm.desbloquear (administrador): grava com o motivo "migração lote N" e auditoria por cliente', async () => {
  const d3 = cpf(203003); const d4 = cpf(203004); const d5 = cpf(203005);
  const r = await lote(admin, [
    ['nome', 'cpf_cnpj', 'dias_tolerancia', 'debito_automatico'],
    ['Cliente Ficticio Tres', d3, '15', 'não'],
    ['Cliente Ficticio Quatro', d4, '', 'sim'],
    ['Cliente Ficticio Cinco', d5, '999', ''],
  ]);
  assert.equal(r.imp.summary.importaria, 3);
  assert.equal(r.imp.summary.campos_nao_aplicados, undefined, 'com a permissão nada deixa de ser aplicado');
  const c3 = cliente(d3); const c4 = cliente(d4); const c5 = cliente(d5);
  assert.equal(c3.debt_days, 15); assert.equal(c3.auto_debt, 0);
  assert.equal(c4.debt_days, null); assert.equal(c4.auto_debt, 1);
  const a3 = regra(c3.id);
  assert.equal(a3.length, 1, 'um registro por cliente');
  assert.equal(a3[0].actor_id, '1');
  assert.deepEqual(a3[0].detail, { de: { debt_days: null, auto_debt: null }, para: { debt_days: 15, auto_debt: 0 }, motivo: `migração lote ${r.id}`, lote: r.id, linha: 2 });
  assert.deepEqual(regra(c4.id)[0].detail.para, { auto_debt: 1 });
  // fora da faixa do cadastro (0 a 365): não grava, avisa na linha, e o dado de origem fica guardado
  assert.equal(c5.debt_days, null); assert.deepEqual(regra(c5.id), []);
  assert.match(r.linhas.find((l) => l.line === 4).reason, /Dias de tolerância.*não reconhecido/);
  // a simulação não grava nem audita (o que valeu foi a importação)
  assert.equal(db.prepare("SELECT COUNT(*) FROM audit_log WHERE action = 'crm.regra_debito_alterada'").pluck().get(), 2);
  // o Lion não importa nada
  const m = await import('../src/migracao.js');
  assert.throws(() => m.simulate(1, lion, r.id), /Lion/);
});

test('203 (P-183l) rentabilidade com a unidade de quem pede: Diretoria e indicadores mostram o adiantamento da própria unidade, nunca o de outra', async () => {
  reservaPaga('RS-203-A', 45000, x.unA);
  reservaPaga('RS-203-B', 70000, x.unB);
  const range = { from: hoje().slice(0, 8) + '01', to: hoje() };
  // base: a conta da Frota (que já recebia a unidade) — total 115.000; unidade A = 45.000
  assert.equal(rent.profitability(1, { from: range.from, to: range.to }).totals.adiantamento_clientes_cents, 115000);
  // DIRETORIA por HTTP
  const frota = async (actor, q = '') => ok(await call(actor, 'GET', `/api/diretoria/painel?periodo=custom&from=${range.from}&to=${range.to}${q}`), 'painel').blocos.frota;
  const geral = await frota(dirGeral);
  assert.equal(geral.adiantamento_clientes_cents, 115000, 'quem vê tudo: o total (como antes)');
  assert.match(geral.nota, /Adiantamento de clientes: R\$ 1\.150,00 em 2 pagamento\(s\)/);
  const restrito = await frota(dirRestrito);
  assert.equal(restrito.adiantamento_clientes_cents, 45000, 'restrito à unidade A: só o adiantamento da unidade A (antes vinha zerado)');
  assert.equal(restrito.adiantamento_clientes_n, 1);
  assert.equal(restrito.atual.veiculos, 1, 'e só os carros da unidade A');
  const filtrado = await frota(dirGeral, `&unit_id=${x.unB}`);
  assert.equal(filtrado.adiantamento_clientes_cents, 70000, 'unidade escolhida no filtro: só a dela');
  assert.equal((await call(dirRestrito, 'GET', `/api/diretoria/painel?unit_id=${x.unB}`)).status, 403, 'restrito não escolhe unidade que não é dele');
  const sem = await frota(semValores);
  assert.equal(sem.valores, false); assert.equal(sem.adiantamento_clientes_cents, undefined, 'sem a permissão de valores, o adiantamento não aparece');
  // a tela da Frota › Rentabilidade (que já estava certa) dá o mesmo número para o restrito
  const tela = ok(await call(dirRestrito, 'GET', `/api/frota/rentabilidade?de=${range.from}&ate=${range.to}`), 'rentabilidade da Frota');
  assert.equal(tela.totals.adiantamento_clientes_cents, restrito.adiantamento_clientes_cents);
  // PAINEL DE INDICADORES (BI): a lista de carros com rentabilidade recebe a unidade de quem pede
  const soA = new Set([x.carA]);
  assert.equal(bi.fleetList(1, range, null).adiantamento_clientes_cents, 115000, 'sem restrição: total');
  assert.equal(bi.fleetList(1, range, soA, [x.unA]).adiantamento_clientes_cents, 45000, 'com as unidades de quem pede: só as dele');
  assert.equal(bi.fleetList(1, range, soA).adiantamento_clientes_cents, 0, 'carros filtrados sem as unidades: nada (nunca o total)');
  assert.equal(bi.fleetList(1, range, soA, null).adiantamento_clientes_cents, 0, 'unidades "sem filtro" junto com carros filtrados não abre o total');
  assert.equal(bi.fleetList(1, range, soA, []).adiantamento_clientes_cents, 0, 'nenhuma unidade: nada');
  // todas as chamadas do painel de indicadores passam as unidades
  const src = fs.readFileSync('src/bi.js', 'utf8');
  const chamadas = (src.match(/fleetList\(cid, [^)]*\)/g) || []).filter((s) => !s.includes('= null'));
  assert.ok(chamadas.length >= 5);
  for (const ch of chamadas.filter((s) => !/scope_id|\{ from, to \}, only\)/.test(s))) assert.match(ch, /, (units|frotaUnits)\)$/, `chamada sem a unidade de quem pede: ${ch}`);
  assert.match(fs.readFileSync('src/diretoria.js', 'utf8'), /profitability\(cid, \{ from: r\.from, to: r\.to, \.\.\.\(F\.only \? \{ only: F\.only, units:/);
});
