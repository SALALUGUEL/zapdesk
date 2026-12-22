// Frente 183 — FILTRO POR REGIONAL (decisão delegada de 22/12/2026, P-176b), com o servidor de verdade.
// A regional se liga ao registro pela unidade (regional_unidades): o filtro é o escopo de unidade da pessoa ∩ as unidades
// da regional. Padrão: todas. Vale em Faturamento, Financeiro (a receber e a pagar), Frota (lista, resumo e
// rentabilidade), pedidos de reserva/contratos, Painel do gestor (cartões com unidade) e Diretoria (bloco da Frota).
// Nunca amplia o que a pessoa vê; registro sem unidade fica de fora com o filtro ligado; só leitura. Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';

let child, base, logs = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-183-reg-'));
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
async function call(method, url, body, cookie) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = {}; try { json = JSON.parse(text); } catch { json = {}; }
  return { status: res.status, body: json, text, cookie: cookieOf(res) };
}
const get = (u, c) => call('GET', u, null, c);
const login = async (username, password) => { const r = await call('POST', '/api/login', { username, password }); assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.body)}`); return r.cookie; };
const S = {}; // ids semeados
let adm, restrito, outra;

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['src/server.js'], { cwd: path.resolve('.'), env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    try { const r = await fetch(`${base}/api/me`); if (r.status === 401) up = true; } catch { /* subindo */ }
    if (!up) await new Promise((r) => setTimeout(r, 200));
  }
  if (!up) throw new Error(`servidor não subiu:\n${logs}`);
  // ---- dados fictícios direto no banco: 2 unidades, 2 regionais (Norte = unidade A; Sul = unidade B) e registros A / B / sem unidade
  const d = new Database(path.join(dataDir, 'zapdesk.db'));
  const t = Math.floor(Date.now() / 1000); const hoje = new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
  const ent = d.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC LIMIT 1').pluck().get()
    || Number(d.prepare("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Ficticia Ltda', 'Ficticia', '11222333000181', 1, 1, ?, ?)").run(t, t).lastInsertRowid);
  const un = (cid, n, c) => Number(d.prepare("INSERT INTO units (company_id, entity_id, name, code, cidade, uf, active, created_at, updated_at) VALUES (?, ?, ?, ?, 'Cidade', 'MT', 1, ?, ?)").run(cid, cid === 1 ? ent : null, n, c, t, t).lastInsertRowid);
  S.A = un(1, 'Unidade Norte', 'UN'); S.B = un(1, 'Unidade Sul', 'US');
  const reg = (cid, n, units, ativo = 1) => {
    const id = Number(d.prepare('INSERT INTO regionais (company_id, nome, ativo, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(cid, n, ativo, t, t).lastInsertRowid);
    for (const u of units) d.prepare('INSERT INTO regional_unidades (company_id, regional_id, unit_id) VALUES (?, ?, ?)').run(cid, id, u);
    return id;
  };
  S.R1 = reg(1, 'Regional Norte', [S.A]); S.R2 = reg(1, 'Regional Sul', [S.B]); S.Rinativa = reg(1, 'Regional Inativa', [], 0);
  d.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada Ficticia', 'lic183r', 0)").run();
  S.unOutra = un(2, 'Loja da Licenciada', 'L183'); S.Routra = reg(2, 'Regional da Licenciada', [S.unOutra]);
  const car = (p, u) => Number(d.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Marca', ?, 'disponivel', ?, ?, ?)").run(p, `Modelo ${p}`, u, t - 40 * 86400, t).lastInsertRowid);
  S.cA = car('RAA1A11', S.A); S.cB = car('RBB2B22', S.B); S.cN = car('RNN0N00', null);
  const fin = (aud, desc, u, c) => d.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, created_at, updated_at, unit_id)
    VALUES (1, ?, '52998224725', 'Fulano Ficticio', ?, ?, ?, 'aberto', 0, ?, ?, ?)`).run(aud, desc, c, hoje, t, t, u);
  fin('cliente', 'Receber Norte', S.A, 10000); fin('cliente', 'Receber Sul', S.B, 20000); fin('cliente', 'Receber sem unidade', null, 40000);
  fin('fornecedor', 'Pagar Norte', S.A, 1100); fin('fornecedor', 'Pagar Sul', S.B, 2200); fin('fornecedor', 'Pagar sem unidade', null, 4400);
  const inv = (n, u, c) => d.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at, unit_id)
    VALUES (1, ?, ?, ?, '52998224725', ?, ?, 'emitida', ?, ?, '{}', '<p></p>', 'x', ?, ?, ?)`).run(ent, n, `Cliente ${n}`, hoje, hoje, c, c, t, t, u);
  inv(9001, S.A, 10000); inv(9002, S.B, 20000); inv(9003, null, 40000);
  const rs = (code, u) => d.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, unit_id)
    VALUES (1, ?, 'solicitada', 'atendente', ?, '{}', '{}', 'h', 50000, 'user', ?, ?, ?, ?, ?)`).run(code, `Cliente ${code}`, t, t, t + 86400, t + 3 * 86400, u);
  rs('R-NORTE', S.A); rs('R-SUL', S.B); rs('R-SEM', null);
  // pessoas: restrita à unidade Sul (com as permissões de ver) e administrador de outra empresa
  const pw = bcrypt.hashSync('senha-ficticia-183', 4);
  const perms = JSON.stringify(['frota.ver', 'financeiro.ver', 'faturamento.ver', 'reservas.ver', 'painel.ver', 'contratos.ver']);
  S.uRestrito = Number(d.prepare("INSERT INTO users (name, username, password_hash, role, company_id, permissions) VALUES ('Rita Restrita', 'rita183', ?, 'agent', 1, ?)").run(pw, perms).lastInsertRowid);
  d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(S.uRestrito, S.B);
  d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(S.uRestrito, t);
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Olga Outra', 'olga183', ?, 'admin', 2)").run(pw);
  d.close();
  adm = await login('admin', 'admin123');
  restrito = await login('rita183', 'senha-ficticia-183');
  outra = await login('olga183', 'senha-ficticia-183');
});
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); });

const placas = async (q, c) => ((await get(`/api/frota/veiculos${q}`, c)).body.list || []).map((x) => x.plate).sort();
const lanc = async (q, c) => ((await get(`/api/financeiro/lancamentos${q}`, c)).body.list || []).map((x) => x.description).sort();
const faturas = async (q, c) => ((await get(`/api/faturamento/faturas${q}`, c)).body.list || []).map((x) => x.number).sort();
const pedidos = async (q, c) => ((await get(`/api/lion/reservations${q}`, c)).body.list || []).map((x) => x.code).sort();

test('opções do filtro: só regionais ativas da empresa com unidade que a pessoa vê', async () => {
  const a = await get('/api/regional-183/opcoes', adm);
  assert.equal(a.status, 200);
  assert.deepEqual(a.body.list.map((x) => x.nome), ['Regional Norte', 'Regional Sul']);
  assert.deepEqual((await get('/api/regional-183/opcoes', restrito)).body.list.map((x) => x.nome), ['Regional Sul'], 'restrito só vê a regional das suas unidades');
  assert.deepEqual((await get('/api/regional-183/opcoes', outra)).body.list.map((x) => x.nome), ['Regional da Licenciada']);
  assert.equal((await get('/api/regional-183/opcoes')).status, 401);
});

test('padrão "todas": sem o parâmetro (ou vazio / "todas") tudo continua como antes', async () => {
  for (const q of ['', '?regional=', '?regional=todas']) {
    assert.deepEqual(await placas(q, adm), ['RAA1A11', 'RBB2B22', 'RNN0N00'], q);
    assert.deepEqual(await faturas(q, adm), [9001, 9002, 9003], q);
    assert.deepEqual(await pedidos(q, adm), ['R-NORTE', 'R-SEM', 'R-SUL'], q);
  }
  assert.equal((await lanc('', adm)).length, 6);
});

test('Frota: lista, resumo e rentabilidade só com os carros das unidades da regional; sem unidade fica de fora', async () => {
  assert.deepEqual(await placas(`?regional=${S.R1}`, adm), ['RAA1A11']);
  assert.deepEqual(await placas(`?regional=${S.R2}`, adm), ['RBB2B22']);
  assert.equal((await get(`/api/frota/resumo?regional=${S.R1}`, adm)).body.total, 1);
  assert.equal((await get('/api/frota/resumo', adm)).body.total, 3);
  const r = await get(`/api/frota/rentabilidade?periodo=30&regional=${S.R2}`, adm);
  assert.deepEqual(r.body.list.map((x) => x.plate), ['RBB2B22']);
  assert.equal((await get('/api/frota/rentabilidade?periodo=30', adm)).body.list.length, 3);
});

test('Financeiro: contas a receber e a pagar (lista e cartões) pela regional', async () => {
  assert.deepEqual(await lanc(`?regional=${S.R1}`, adm), ['Pagar Norte', 'Receber Norte']);
  assert.deepEqual(await lanc(`?audience=cliente&regional=${S.R2}`, adm), ['Receber Sul']);
  assert.deepEqual(await lanc(`?audience=fornecedor&regional=${S.R2}`, adm), ['Pagar Sul']);
  const s = (await get(`/api/financeiro/resumo?regional=${S.R1}`, adm)).body;
  assert.equal(s.a_receber_cents, 10000); assert.equal(s.a_pagar_cents, 1100);
  const todas = (await get('/api/financeiro/resumo', adm)).body;
  assert.equal(todas.a_receber_cents, 70000); assert.equal(todas.a_pagar_cents, 7700);
  assert.equal((await get(`/api/cobranca/aging?audience=cliente&regional=${S.R1}`, adm)).status, 200);
});

test('Faturamento: faturas e cartões pela regional', async () => {
  assert.deepEqual(await faturas(`?regional=${S.R1}`, adm), [9001]);
  assert.deepEqual(await faturas(`?regional=${S.R2}`, adm), [9002]);
  const s = (await get(`/api/faturamento/resumo?regional=${S.R2}`, adm)).body;
  assert.equal(s.a_receber_cents, 20000); assert.equal(s.emitido_mes, 1);
  assert.equal((await get('/api/faturamento/resumo', adm)).body.a_receber_cents, 70000);
});

test('Locações/Reservas: pedidos, lista/exportação da 174 e contratos pela regional (pedido sem unidade fica de fora)', async () => {
  assert.deepEqual(await pedidos(`?regional=${S.R1}`, adm), ['R-NORTE']);
  assert.deepEqual(await pedidos(`?regional=${S.R2}`, adm), ['R-SUL']);
  const l = await get(`/api/reservas-174/lista?regional=${S.R1}`, adm);
  assert.deepEqual(l.body.list.map((x) => x.code), ['R-NORTE']);
  assert.equal((await get('/api/reservas-174/lista', adm)).body.list.length, 3);
  const csv = await get(`/api/reservas-174/lista.csv?regional=${S.R2}`, adm);
  assert.equal(csv.status, 200); assert.ok(csv.text.includes('R-SUL')); assert.ok(!csv.text.includes('R-NORTE') && !csv.text.includes('R-SEM'));
  for (const u of ['/api/reservas-174/kanban', '/api/reservas-174/mapa', '/api/contracts']) assert.equal((await get(`${u}?regional=${S.R1}`, adm)).status, 200, u);
});

test('Painel do gestor: os cartões com unidade (frota, financeiro, faturamento) seguem a regional', async () => {
  const d = (await get(`/api/lion/dashboard?period=mes&regional=${S.R1}`, adm)).body;
  assert.deepEqual(d.escopo.unidades.map((u) => u.name), ['Unidade Norte']);
  assert.equal(d.operacao.frota.total, 1); assert.equal(d.operacao.financeiro.a_receber_cents, 10000); assert.equal(d.operacao.faturamento.a_receber_cents, 10000);
  const t = (await get('/api/lion/dashboard?period=mes', adm)).body;
  assert.equal(t.escopo, null); assert.equal(t.operacao.frota.total, 3); assert.equal(t.operacao.financeiro.a_receber_cents, 70000);
});

test('Diretoria: a regional filtra o bloco da Frota; os blocos consolidados do grupo continuam inteiros (sem unidade para filtrar)', async () => {
  const d = (await get(`/api/diretoria/painel?periodo=mes&regional=${S.R1}`, adm)).body;
  assert.equal(d.filtros.regional_id, S.R1); assert.equal(d.filtros.regional_name, 'Regional Norte'); assert.match(d.filtros.unit_name, /regional: Regional Norte/);
  assert.equal(d.blocos.frota.atual.veiculos, 1);
  assert.equal(d.blocos.faturamento.atual.faturas, 3, 'faturamento consolidado não é filtrado');
  assert.equal(d.filtros.restrito, false);
  const t = (await get('/api/diretoria/painel?periodo=mes', adm)).body;
  assert.equal(t.blocos.frota.atual.veiculos, 3); assert.equal(t.filtros.regional_id, null);
  assert.equal((await get('/api/diretoria/painel?periodo=mes&regional=999', adm)).status, 404);
  assert.equal((await get(`/api/diretoria/painel?periodo=mes&regional=${S.Routra}`, adm)).status, 404, 'regional de outra empresa');
  assert.equal((await get(`/api/diretoria/painel?periodo=mes&regional=${S.Rinativa}`, adm)).status, 404, 'regional inativa');
});

test('nunca amplia: restrito à unidade Sul não vê a regional Norte; com a regional Sul vê o mesmo de sempre', async () => {
  const sempre = { placas: await placas('', restrito), lanc: await lanc('', restrito), faturas: await faturas('', restrito) };
  assert.deepEqual(sempre.placas, ['RBB2B22']); assert.deepEqual(sempre.lanc, ['Pagar Sul', 'Receber Sul']); assert.deepEqual(sempre.faturas, [9002]);
  // regional Norte (unidade que NÃO é dele): nada
  assert.deepEqual(await placas(`?regional=${S.R1}`, restrito), []);
  assert.deepEqual(await lanc(`?regional=${S.R1}`, restrito), []);
  assert.deepEqual(await faturas(`?regional=${S.R1}`, restrito), []);
  assert.deepEqual(await pedidos(`?regional=${S.R1}`, restrito), []);
  assert.deepEqual((await get(`/api/frota/rentabilidade?periodo=30&regional=${S.R1}`, restrito)).body.list, []);
  // regional Sul: exatamente o que ele já via (nunca mais)
  assert.deepEqual(await placas(`?regional=${S.R2}`, restrito), sempre.placas);
  assert.deepEqual(await lanc(`?regional=${S.R2}`, restrito), sempre.lanc);
  assert.deepEqual(await faturas(`?regional=${S.R2}`, restrito), sempre.faturas);
  assert.deepEqual(await pedidos(`?regional=${S.R2}`, restrito), ['R-SUL'], 'com o filtro, o pedido sem unidade (que o restrito via) fica de fora');
  assert.deepEqual(await pedidos('', restrito), ['R-SEM', 'R-SUL'], 'sem o filtro, como sempre');
});

test('regional inexistente, inativa ou de outra empresa não mostra nada; valor inválido = 400; empresas isoladas', async () => {
  for (const id of [999, S.Rinativa, S.Routra]) {
    assert.deepEqual(await placas(`?regional=${id}`, adm), [], `regional ${id}`);
    assert.deepEqual(await lanc(`?regional=${id}`, adm), []);
    assert.deepEqual(await faturas(`?regional=${id}`, adm), []);
  }
  for (const v of ['abc', '-1', '1.5', '0']) assert.equal((await get(`/api/frota/veiculos?regional=${v}`, adm)).status, 400, v);
  // administrador da outra empresa com a regional da empresa 1: nada (e nunca os dados da empresa 1)
  assert.deepEqual(await placas(`?regional=${S.R1}`, outra), []);
  assert.deepEqual(await placas('', outra), []);
  assert.equal((await get(`/api/frota/veiculos?regional=${S.R1}`)).status, 401, 'sem login continua 401');
});

test('só leitura: o parâmetro é ignorado fora das consultas listadas e em gravações; nada muda no banco', async () => {
  // gravação com ?regional= de uma unidade que não é a do registro: funciona como sempre (o filtro não entra em POST/PUT)
  const r = await call('POST', `/api/financeiro/lancamentos?regional=${S.R1}`, { audience: 'cliente', doc: '52998224725', name: 'Fulano Ficticio', description: 'Receber Sul novo', amount: '50,00', due_date: '2027-01-10', unit_id: S.B }, adm);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok((await lanc(`?regional=${S.R2}`, adm)).includes('Receber Sul novo'));
  // rota fora da lista: o parâmetro não filtra (detalhe do carro da regional Sul com ?regional= Norte abre normalmente)
  assert.equal((await get(`/api/frota/veiculos/${S.cB}?regional=${S.R1}`, adm)).status, 200);
  assert.equal((await get(`/api/frota/veiculos/${S.cB}?regional=abc`, adm)).status, 200, 'fora da lista nem valida');
});
