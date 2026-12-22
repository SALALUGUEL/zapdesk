// Frente 195 (P-193a, SEGURANÇA) — ESCOPO DE UNIDADE NOS RELATÓRIOS DO HUB, com o servidor de verdade.
// Antes, os relatórios básicos do hub 📈 Relatórios liam a empresa toda mesmo para o funcionário "restrito às suas
// unidades". Aqui, relatório por relatório (tela, CSV, Excel, PDF, relatório salvo e favorito), três pessoas com as
// MESMAS permissões pedem a mesma coisa: o administrador e a gerente não restrita veem tudo (exatamente como antes);
// a restrita à Unidade Sul vê só o que é da Sul (registro sem unidade não aparece) e NÃO recebe o relatório que só
// existe para a empresa toda (mensagem clara em português). P-193b: favorito e relatório salvo guardam a regional.
// Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { subirServidor } from './apoio-servidor.js';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { readXlsx } from '../src/core/xlsx.js';

let child, base;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-195-esc-'));
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
async function call(method, url, body, cookie, raw = false) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (raw) { const buf = Buffer.from(await res.arrayBuffer()); return { status: res.status, buf, text: buf.toString('utf8'), type: res.headers.get('content-type') || '' }; }
  const text = await res.text();
  let json = {}; try { json = JSON.parse(text); } catch { json = {}; }
  return { status: res.status, body: json, text, cookie: cookieOf(res) };
}
const get = (u, c) => call('GET', u, null, c);
const post = (u, b, c) => call('POST', u, b, c);
const login = async (username, password) => { const r = await post('/api/login', { username, password }); assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.body)}`); return r.cookie; };
const S = {};
let adm, gerente, restrita, semUnidade;
const hojeIso = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const MES = () => `from=${hojeIso().slice(0, 8)}01&to=${hojeIso()}`;
// o que NUNCA pode chegar a quem é restrito à Unidade Sul: nomes/placas da Unidade Norte e dos registros sem unidade
const VAZOU = /NORTEX|SEMUNX|NRT1A11|SEM0N00|Unidade Norte/;

before(async () => {
  const srv = await subirServidor({ env: { ...process.env, DATA_DIR: dataDir, DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' } });
  ({ child, base } = srv);
  const d = new Database(path.join(dataDir, 'zapdesk.db'));
  const t = Math.floor(Date.now() / 1000); const hoje = hojeIso();
  const run = (sql, ...p) => Number(d.prepare(sql).run(...p).lastInsertRowid);
  const ent = d.prepare('SELECT id FROM legal_entities WHERE company_id = 1 ORDER BY is_default DESC LIMIT 1').pluck().get()
    || run("INSERT INTO legal_entities (company_id, razao, fantasia, cnpj, is_default, active, created_at, updated_at) VALUES (1, 'Locadora Ficticia Ltda', 'Ficticia', '11222333000181', 1, 1, ?, ?)", t, t);
  const un = (n, c) => run("INSERT INTO units (company_id, entity_id, name, code, cidade, uf, active, created_at, updated_at) VALUES (1, ?, ?, ?, 'Cidade', 'MT', 1, ?, ?)", ent, n, c, t, t);
  S.A = un('Unidade Norte', 'UN'); S.B = un('Unidade Sul', 'US');
  const reg = (n, units) => { const id = run('INSERT INTO regionais (company_id, nome, ativo, created_at, updated_at) VALUES (1, ?, 1, ?, ?)', n, t, t); for (const u of units) d.prepare('INSERT INTO regional_unidades (company_id, regional_id, unit_id) VALUES (1, ?, ?)').run(id, u); return id; };
  S.RN = reg('Regional Norte', [S.A]); S.RS = reg('Regional Sul', [S.B]);
  // três de cada: Unidade Norte (×1), Unidade Sul (×2) e sem unidade (×4) — a soma diz quem entrou
  const TRES = [['NORTEX', S.A, 1, 'NRT1A11'], ['SULX', S.B, 2, 'SUL2B22'], ['SEMUNX', null, 4, 'SEM0N00']];
  for (const [nome, u, k, placa] of TRES) {
    const car = run("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Marca', ?, 'disponivel', ?, ?, ?)", placa, `Modelo ${nome}`, u, t - 40 * 86400, t);
    // faturamento
    d.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at, unit_id)
      VALUES (1, ?, ?, ?, '52998224725', ?, ?, 'emitida', ?, ?, '{}', '<p></p>', 'x', ?, ?, ?)`).run(ent, 9000 + k, `Cliente ${nome}`, hoje, hoje, k * 10000, k * 10000, t, t, u);
    // contas a receber e a pagar
    for (const [aud, c] of [['cliente', 10000], ['fornecedor', 1100]]) d.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, created_at, updated_at, unit_id)
      VALUES (1, ?, '52998224725', ?, ?, ?, ?, 'aberto', 0, ?, ?, ?)`).run(aud, `Pessoa ${nome}`, `Conta ${nome}`, k * c, hoje, t, t, u);
    // contas e caixa: a movimentação segue a unidade da conta
    const conta = run("INSERT INTO fin_accounts (company_id, entity_id, name, type, opening_balance_cents, opening_date, active, created_at, updated_at, unit_id) VALUES (1, ?, ?, 'conta_corrente', 0, ?, 1, ?, ?, ?)", ent, `Conta ${nome}`, hoje, t, t, u);
    d.prepare("INSERT INTO fin_movements (company_id, account_id, date, amount_cents, description, kind, created_at) VALUES (1, ?, ?, ?, ?, 'manual', ?)").run(conta, hoje, k * 1000, `Entrada ${nome}`, t);
    // manutenção, sinistro, multa (só pela PLACA, sem vehicle_id), combustível e pedágio: unidade do carro
    d.prepare("INSERT INTO fleet_work_orders (company_id, number, vehicle_id, plate, kind, problem, opened_date, created_by, created_at, updated_at) VALUES (1, ?, ?, ?, 'corretiva', ?, ?, 1, ?, ?)").run(k, car, placa, `Problema ${nome}`, hoje, t, t);
    d.prepare("INSERT INTO fleet_claims (company_id, number, vehicle_id, plate, kind, occurred_date, description, created_by, created_at, updated_at) VALUES (1, ?, ?, ?, 'colisao', ?, ?, 1, ?, ?)").run(k, car, placa, hoje, `Sinistro ${nome}`, t, t);
    d.prepare('INSERT INTO fleet_fines (company_id, plate, infraction_date, amount_cents, description, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)').run(placa, hoje, k * 100, `Multa ${nome}`, t, t);
    d.prepare('INSERT INTO fleet_fuelings (company_id, vehicle_id, plate, date, liters_milli, amount_cents, created_at, updated_at) VALUES (1, ?, ?, ?, 10000, ?, ?, ?)').run(car, placa, hoje, k * 500, t, t);
    d.prepare('INSERT INTO fleet_tolls (company_id, vehicle_id, plate, date, amount_cents, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)').run(car, placa, hoje, k * 50, t, t);
    // compras e RH: unidade do próprio registro
    d.prepare('INSERT INTO purchases (company_id, number, title, created_by, created_at, updated_at, unit_id) VALUES (1, ?, ?, 1, ?, ?, ?)').run(k, `Compra ${nome}`, t, t, u);
    d.prepare('INSERT INTO hr_employees (company_id, name, admission_date, created_at, updated_at, unit_id) VALUES (1, ?, ?, ?, ?, ?)').run(`Colaborador ${nome}`, hoje, t, t, u);
  }
  // contabilidade: uma receita lançada por unidade (a DRE filtra pela unidade do lançamento)
  const rec = d.prepare("SELECT id FROM acc_accounts WHERE company_id = 1 AND type = 'receita' AND analytic = 1 ORDER BY id LIMIT 1").pluck().get()
    || run("INSERT INTO acc_accounts (company_id, code, name, type, nature, analytic, active, created_at, updated_at) VALUES (1, '9.9.01', 'Receita ficticia', 'receita', 'credora', 1, 1, ?, ?)", t, t);
  const cx = d.prepare("SELECT id FROM acc_accounts WHERE company_id = 1 AND type = 'ativo' AND analytic = 1 ORDER BY id LIMIT 1").pluck().get()
    || run("INSERT INTO acc_accounts (company_id, code, name, type, nature, analytic, active, created_at, updated_at) VALUES (1, '9.1.01', 'Caixa ficticio', 'ativo', 'devedora', 1, 1, ?, ?)", t, t);
  for (const [nome, u, k] of TRES) {
    const e = run("INSERT INTO acc_entries (company_id, entity_id, number, date, history, status, origin, unit_id, created_at, updated_at) VALUES (1, ?, ?, ?, ?, 'lancado', 'manual', ?, ?, ?)", ent, 9000 + k, hoje, `Receita ${nome}`, u, t, t);
    d.prepare('INSERT INTO acc_lines (company_id, entry_id, position, account_id, debit_cents, credit_cents) VALUES (1, ?, 1, ?, ?, 0)').run(e, cx, k * 1000);
    d.prepare('INSERT INTO acc_lines (company_id, entry_id, position, account_id, debit_cents, credit_cents) VALUES (1, ?, 2, ?, 0, ?)').run(e, rec, k * 1000);
  }
  // jurídico (sem unidade)
  const caso = run("INSERT INTO legal_cases (company_id, number, kind, subject, created_at, updated_at) VALUES (1, 1, 'civel', 'Processo ficticio', ?, ?)", t, t);
  d.prepare("INSERT INTO legal_deadlines (company_id, case_id, title, due_date, created_at, updated_at) VALUES (1, ?, 'Prazo ficticio', ?, ?, ?)").run(caso, hoje, t, t);
  // pessoas com as MESMAS permissões: gerente (não restrita), restrita à Unidade Sul e restrita sem nenhuma unidade
  const pw = bcrypt.hashSync('senha-ficticia-195', 4);
  const perms = JSON.stringify(['relatorios.ver', 'relatorios.agendar', 'faturamento.ver', 'financeiro.ver', 'painel.ver', 'frota.ver', 'manutencao.ver', 'compras.gerenciar', 'sinistros.ver',
    'rh.ver', 'juridico.ver', 'contabil.ver', 'orcamento.ver', 'precos.ver', 'contratos.ver']);
  const user = (name, username) => run("INSERT INTO users (name, username, password_hash, role, company_id, permissions) VALUES (?, ?, ?, 'agent', 1, ?)", name, username, pw, perms);
  S.uGer = user('Gina Gerente', 'gina195');
  S.uRes = user('Rita Restrita', 'rita195');
  d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(S.uRes, S.B);
  d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(S.uRes, t);
  S.uSem = user('Sara Sem Unidade', 'sara195');
  d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(S.uSem, t);
  d.close();
  adm = await login('admin', 'admin123');
  gerente = await login('gina195', 'senha-ficticia-195');
  restrita = await login('rita195', 'senha-ficticia-195');
  semUnidade = await login('sara195', 'senha-ficticia-195');
});
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); fs.rmSync(dataDir, { recursive: true, force: true }); });

const rel = async (key, c, q = '') => { const r = await get(`/api/orcamento/relatorios/${key}?${MES()}${q}`, c); assert.equal(r.status, 200, `${key}: ${r.text}`); return r.body; };
const soma = (r, i) => r.rows.filter((x) => x[0] !== 'Total').reduce((s, x) => s + (Number(x[i]) || 0), 0);
const col = (r, i) => r.rows.filter((x) => x[0] !== 'Total').map((x) => x[i]).sort();

// Cada relatório básico: o que medir, o valor de quem vê tudo e o valor de quem só vê a Unidade Sul.
const BASICOS = [
  ['faturamento', (r) => soma(r, 8), 70000, 20000],
  ['faturamento_cnpj', (r) => soma(r, 3), 70000, 20000],
  ['contas_receber', (r) => soma(r, 5), 70000, 20000],
  ['contas_pagar', (r) => soma(r, 5), 7700, 2200],
  ['fluxo_caixa', (r) => soma(r, 1), 7000, 2000],
  ['movimentacoes', (r) => soma(r, 5), 7000, 2000],
  ['centros_custo', (r) => soma(r, 3), 7000, 2000],
  ['rentabilidade', (r) => col(r, 0).join(), 'NRT1A11,SEM0N00,SUL2B22', 'SUL2B22'],
  ['ocupacao', (r) => col(r, 0).join(), 'NRT1A11,SEM0N00,SUL2B22', 'SUL2B22'],
  ['os_manutencao', (r) => col(r, 1).join(), 'NRT1A11,SEM0N00,SUL2B22', 'SUL2B22'],
  ['compras', (r) => col(r, 3).join(), 'Compra NORTEX,Compra SEMUNX,Compra SULX', 'Compra SULX'],
  ['sinistros', (r) => col(r, 1).join(), 'NRT1A11,SEM0N00,SUL2B22', 'SUL2B22'],
  ['multas', (r) => soma(r, 5), 700, 200],
  ['combustivel', (r) => soma(r, 6), 3850, 1100],
  ['rh_headcount', (r) => soma(r, 3), 3, 1],
  ['dre', (r) => r.rows.find((x) => x[1] === '= Resultado do período')[2], 7000, 2000],
];
const SO_EMPRESA = ['prazos_juridicos', 'orcado_realizado', 'precificacao'];

test('relatórios básicos: quem não é restrito vê a empresa toda (como antes); a restrita vê só a sua unidade', async () => {
  for (const [key, medir, tudo, soSul] of BASICOS) {
    assert.deepEqual(medir(await rel(key, adm)), tudo, `${key}: administrador vê tudo`);
    assert.deepEqual(medir(await rel(key, gerente)), tudo, `${key}: gerente não restrita vê tudo`);
    const r = await rel(key, restrita);
    assert.deepEqual(medir(r), soSul, `${key}: restrita só vê a Unidade Sul`);
    assert.ok(!VAZOU.test(JSON.stringify(r)), `${key}: nada da Unidade Norte nem sem unidade na resposta da restrita`);
    const z = await rel(key, semUnidade);
    assert.ok(!/NORTEX|SULX|SEMUNX|NRT1A11|SUL2B22|SEM0N00/.test(JSON.stringify(z.rows)), `${key}: restrita sem nenhuma unidade não vê registro nenhum`);
  }
});

test('todos os relatórios da lista do hub: nenhum devolve à restrita dado de outra unidade ou sem unidade', async () => {
  const lista = (await get('/api/orcamento/relatorios', restrita)).body.list;
  assert.ok(lista.length >= 30, `a restrita enxerga a lista (${lista.length})`);
  let abertos = 0;
  for (const def of lista) {
    const r = await get(`/api/orcamento/relatorios/${def.key}?${MES()}`, restrita);
    if (SO_EMPRESA.includes(def.key)) { assert.equal(r.status, 403, def.key); continue; }
    assert.equal(r.status, 200, `${def.key}: ${r.text}`); abertos += 1;
    assert.ok(!VAZOU.test(r.text), `${def.key}: vazou outra unidade para a restrita`);
  }
  assert.ok(abertos >= 28);
  // os relatórios que só existem para a empresa vêm marcados na lista, com o motivo
  for (const k of SO_EMPRESA) {
    const def = lista.find((x) => x.key === k);
    assert.equal(def.empresa_toda, true, k);
    assert.match(def.bloqueado, /é da empresa toda; seu acesso é restrito à\(s\) unidade\(s\): Unidade Sul\./, k);
  }
  const listaAdm = (await get('/api/orcamento/relatorios', adm)).body.list;
  assert.equal(listaAdm.find((x) => x.key === 'orcado_realizado').bloqueado, undefined, 'para quem não é restrito, nada bloqueado');
  assert.deepEqual(listaAdm.map((x) => x.key).sort(), lista.map((x) => x.key).sort(), 'a lista é a mesma (mesmas permissões)');
});

test('relatório só da empresa toda: a restrita recebe a mensagem clara (403); quem não é restrito continua abrindo', async () => {
  for (const k of SO_EMPRESA) {
    for (const c of [adm, gerente]) assert.equal((await get(`/api/orcamento/relatorios/${k}?${MES()}`, c)).status, 200, `${k}: não restrito abre`);
    const r = await get(`/api/orcamento/relatorios/${k}?${MES()}`, restrita);
    assert.equal(r.status, 403, k); assert.equal(r.body.code, 'FORA_DA_UNIDADE');
    assert.match(r.body.error, /^O relatório ".+" é da empresa toda; seu acesso é restrito à\(s\) unidade\(s\): Unidade Sul\.$/);
    for (const fmt of ['csv', 'xlsx', 'pdf']) assert.equal((await get(`/api/orcamento/relatorios/${k}/exportar.${fmt}?${MES()}`, restrita)).status, 403, `${k}.${fmt}`);
    const z = await get(`/api/orcamento/relatorios/${k}?${MES()}`, semUnidade);
    assert.equal(z.status, 403); assert.match(z.body.error, /nenhuma unidade/);
  }
});

test('exportações (CSV, Excel e PDF) saem com o mesmo escopo da tela', async () => {
  for (const key of ['faturamento', 'contas_receber', 'os_manutencao', 'compras', 'sinistros', 'movimentacoes']) {
    const csvT = await call('GET', `/api/orcamento/relatorios/${key}/exportar.csv?${MES()}&cabecalho=1`, null, gerente, true);
    assert.equal(csvT.status, 200); assert.match(csvT.text, /NORTEX|NRT1A11/, `${key}.csv: gerente vê a Norte`);
    assert.match(csvT.text, /Unidade;"?Todas/, `${key}.csv: cabeçalho diz Todas`);
    const csv = await call('GET', `/api/orcamento/relatorios/${key}/exportar.csv?${MES()}&cabecalho=1`, null, restrita, true);
    assert.equal(csv.status, 200); assert.match(csv.text, /SULX|SUL2B22/, `${key}.csv: restrita vê a Sul`);
    assert.ok(!VAZOU.test(csv.text), `${key}.csv: vazou`);
    assert.match(csv.text, /Unidade;"?Minhas unidades/, `${key}.csv: cabeçalho diz Minhas unidades`);
    const xl = await call('GET', `/api/orcamento/relatorios/${key}/exportar.xlsx?${MES()}`, null, restrita, true);
    assert.equal(xl.status, 200);
    const txt = JSON.stringify(readXlsx(xl.buf));
    assert.match(txt, /SULX|SUL2B22/, `${key}.xlsx: restrita vê a Sul`); assert.ok(!VAZOU.test(txt), `${key}.xlsx: vazou`);
    const xlT = JSON.stringify(readXlsx((await call('GET', `/api/orcamento/relatorios/${key}/exportar.xlsx?${MES()}`, null, adm, true)).buf));
    assert.match(xlT, /NORTEX|NRT1A11/, `${key}.xlsx: administrador vê a Norte`);
    const pdf = await call('GET', `/api/orcamento/relatorios/${key}/exportar.pdf?${MES()}`, null, restrita, true);
    assert.equal(pdf.status, 200); assert.match(pdf.type, /pdf/); assert.equal(pdf.buf.subarray(0, 4).toString(), '%PDF');
    const pdfT = await call('GET', `/api/orcamento/relatorios/${key}/exportar.pdf?${MES()}`, null, adm, true);
    assert.ok(pdfT.buf.length > pdf.buf.length, `${key}.pdf: o da restrita tem menos linhas que o do administrador`);
    assert.ok(!VAZOU.test(pdf.buf.toString('latin1')), `${key}.pdf: vazou`);
  }
});

test('filtro "Unidade" vale nos relatórios básicos; unidade fora do escopo da restrita responde 404', async () => {
  assert.equal(soma(await rel('faturamento', adm, `&unit_id=${S.A}`), 8), 10000);
  assert.equal(soma(await rel('faturamento', gerente, `&unit_id=${S.B}`), 8), 20000);
  assert.equal(soma(await rel('faturamento', restrita, `&unit_id=${S.B}`), 8), 20000);
  const fora = await get(`/api/orcamento/relatorios/faturamento?${MES()}&unit_id=${S.A}`, restrita);
  assert.equal(fora.status, 404); assert.match(fora.body.error, /fora das suas unidades/);
  assert.equal((await get(`/api/orcamento/relatorios/faturamento/exportar.csv?${MES()}&unit_id=${S.A}`, restrita)).status, 404);
  // regional: só estreita — a restrita à Sul não enxerga a Norte pela regional
  assert.equal(soma(await rel('faturamento', adm, `&regional=${S.RN}`), 8), 10000);
  assert.equal(soma(await rel('faturamento', restrita, `&regional=${S.RN}`), 8), 0);
  assert.equal(soma(await rel('faturamento', restrita, `&regional=${S.RS}`), 8), 20000);
  assert.equal(col(await rel('os_manutencao', adm, `&regional=${S.RS}`), 1).join(), 'SUL2B22');
});

test('orçado × realizado do módulo Orçamento: a restrita não recebe o comparativo (tela, exportação e detalhe)', async () => {
  const v = await post('/api/orcamento/versoes', { year: Number(hojeIso().slice(0, 4)), name: 'Orçamento fictício 195', origin: 'vazio' }, adm);
  assert.equal(v.status, 200, v.text);
  const id = v.body.id;
  assert.equal((await get(`/api/orcamento/versoes/${id}/comparativo`, adm)).status, 200);
  assert.equal((await get(`/api/orcamento/versoes/${id}/comparativo`, gerente)).status, 200);
  const r = await get(`/api/orcamento/versoes/${id}/comparativo`, restrita);
  assert.equal(r.status, 403); assert.match(r.body.error, /^O comparativo orçado × realizado é da empresa toda; seu acesso é restrito à\(s\) unidade\(s\): Unidade Sul\.$/);
  assert.equal((await get(`/api/orcamento/versoes/${id}/comparativo.csv`, restrita)).status, 403);
  assert.equal((await get(`/api/orcamento/versoes/${id}/comparativo.xlsx`, restrita)).status, 403);
  assert.equal((await get(`/api/orcamento/versoes/${id}/detalhe?month=1`, restrita)).status, 403);
});

test('relatório salvo: roda com o escopo de quem abre (o compartilhado do administrador não amplia o da restrita)', async () => {
  const s = await post('/api/bi/salvos', { name: 'Faturamento do mês (compartilhado)', report_key: 'faturamento', period: 'mes_atual', shared: 1 }, adm);
  assert.equal(s.status, 200, s.text);
  assert.equal(soma((await get(`/api/bi/salvos/${s.body.id}`, adm)).body, 8), 70000);
  assert.equal(soma((await get(`/api/bi/salvos/${s.body.id}`, gerente)).body, 8), 70000);
  const r = await get(`/api/bi/salvos/${s.body.id}`, restrita);
  assert.equal(r.status, 200); assert.equal(soma(r.body, 8), 20000); assert.ok(!VAZOU.test(r.text));
  for (const fmt of ['csv', 'xlsx']) {
    const f = await call('GET', `/api/bi/salvos/${s.body.id}/exportar.${fmt}`, null, restrita, true);
    assert.equal(f.status, 200);
    const txt = fmt === 'csv' ? f.text : JSON.stringify(readXlsx(f.buf));
    assert.match(txt, /SULX/); assert.ok(!VAZOU.test(txt), `salvo.${fmt}: vazou`);
  }
  // prévia do construtor e relatório salvo de relatório só da empresa: a restrita não recebe
  const pv = await post('/api/bi/salvos/previa', { name: 'x', report_key: 'contas_pagar', period: 'mes_atual' }, restrita);
  assert.equal(pv.status, 200); assert.equal(soma(pv.body, 5), 2200);
  const so = await post('/api/bi/salvos', { name: 'Orçado (compartilhado)', report_key: 'orcado_realizado', period: 'ano_atual', shared: 1 }, adm);
  assert.equal(so.status, 200, so.text);
  const no = await get(`/api/bi/salvos/${so.body.id}`, restrita);
  assert.equal(no.status, 403); assert.match(no.body.error, /é da empresa toda; seu acesso é restrito/);
  assert.equal((await get(`/api/bi/salvos/${so.body.id}/exportar.csv`, restrita)).status, 403);
  assert.equal((await post('/api/bi/salvos/previa', { name: 'x', report_key: 'orcado_realizado', period: 'ano_atual' }, restrita)).status, 403);
});

test('P-193b: relatório salvo e favorito guardam a regional (e continuam no escopo de quem roda)', async () => {
  // salvo com regional
  const s = await post('/api/bi/salvos', { name: 'Faturamento da Regional Norte', report_key: 'faturamento', period: 'mes_atual', shared: 1, regional: S.RN }, adm);
  assert.equal(s.status, 200, s.text);
  assert.equal(s.body.config.regional, S.RN); assert.equal(s.body.regional_name, 'Regional Norte');
  const a = (await get(`/api/bi/salvos/${s.body.id}`, adm)).body;
  assert.equal(soma(a, 8), 10000); assert.deepEqual(a.regional, { id: S.RN, nome: 'Regional Norte', aplicada: true });
  assert.equal(soma((await get(`/api/bi/salvos/${s.body.id}`, restrita)).body, 8), 0, 'a restrita à Sul não vê a Norte pela regional guardada');
  // editar sem falar da regional mantém; mandar vazio tira
  const e1 = await call('PUT', `/api/bi/salvos/${s.body.id}`, { name: 'Faturamento da Regional Norte (2)' }, adm);
  assert.equal(e1.body.config.regional, S.RN);
  const e2 = await call('PUT', `/api/bi/salvos/${s.body.id}`, { regional: S.RS }, adm);
  assert.equal(e2.body.config.regional, S.RS); assert.equal(soma((await get(`/api/bi/salvos/${s.body.id}`, restrita)).body, 8), 20000);
  const e3 = await call('PUT', `/api/bi/salvos/${s.body.id}`, { regional: '' }, adm);
  assert.equal(e3.body.config.regional, undefined); assert.equal(soma((await get(`/api/bi/salvos/${s.body.id}`, adm)).body, 8), 70000);
  // regional inválida ou inexistente não é guardada
  assert.equal((await post('/api/bi/salvos', { name: 'x', report_key: 'faturamento', period: 'mes_atual', regional: 'abc' }, adm)).status, 400);
  assert.equal((await post('/api/bi/salvos', { name: 'x', report_key: 'faturamento', period: 'mes_atual', regional: 99999 }, adm)).status, 404);
  // favorito com a regional da tela
  const f = await post('/api/relatorios/favoritos', { report_key: 'contas_receber', from: `${hojeIso().slice(0, 8)}01`, to: hojeIso(), regional: S.RS }, restrita);
  assert.equal(f.status, 200, f.text); assert.equal(f.body.regional_id, S.RS); assert.equal(f.body.regional_name, 'Regional Sul');
  const again = await post('/api/relatorios/favoritos', { report_key: 'contas_receber', from: `${hojeIso().slice(0, 8)}01`, to: hojeIso(), regional: S.RS }, restrita);
  assert.equal(again.body.already, true, 'mesmo relatório, mesmos filtros e mesma regional: já é favorito');
  const outro = await post('/api/relatorios/favoritos', { report_key: 'contas_receber', from: `${hojeIso().slice(0, 8)}01`, to: hojeIso() }, restrita);
  assert.notEqual(outro.body.id, f.body.id, 'sem regional é outro favorito'); assert.equal(outro.body.regional_id, null);
  const lista = (await get('/api/relatorios/favoritos', restrita)).body.list;
  assert.equal(lista.find((x) => x.id === f.body.id).regional_name, 'Regional Sul');
  assert.equal(soma((await get(`/api/bi/salvos/${f.body.id}`, restrita)).body, 5), 20000);
  assert.equal((await post('/api/relatorios/favoritos', { report_key: 'contas_receber', regional: 99999 }, restrita)).status, 404);
});

test('indicadores do BI (tela e exportação) e Diretoria: a restrita continua só com as suas unidades', async () => {
  const ind = async (c) => Object.fromEntries((await get(`/api/bi/indicadores?${MES()}`, c)).body.items.map((x) => [x.key, x.atual]));
  const t = await ind(adm); const r = await ind(restrita);
  assert.equal(t.faturado, 70000); assert.equal(r.faturado, 20000);
  const csv = await call('GET', `/api/bi/indicadores.csv?${MES()}&cabecalho=1`, null, restrita, true);
  assert.equal(csv.status, 200); assert.match(csv.text, /Minhas unidades/);
});

// 195 (P-192e): Patrimônio da frota › OS — a OS é achada pelo número da OS ou pela placa (antes: número interno do registro)
test('195 OS: busca pelo número da OS ou pela placa, respeitando a unidade de quem procura', async () => {
  const busca = (q, c) => get(`/api/frota-patrimonio/os-busca?q=${encodeURIComponent(q)}`, c);
  for (const q of ['OS-00002', 'os 2', '2', 'OS-2', 'nº 00002']) {
    const r = await busca(q, adm);
    assert.equal(r.status, 200, r.text); assert.equal(r.body.por, 'numero');
    assert.deepEqual(r.body.list.map((w) => [w.code, w.plate]), [['OS-00002', 'SUL2B22']], q);
  }
  for (const q of ['SUL2B22', 'sul-2b22', 'sul2']) {
    const r = await busca(q, adm);
    assert.equal(r.body.por, 'placa'); assert.deepEqual(r.body.list.map((w) => w.code), ['OS-00002'], q);
    // o painel abre pelo id que a busca devolveu — a pessoa nunca digita o id
    const os = await get(`/api/frota-patrimonio/os/${r.body.list[0].id}`, adm);
    assert.equal(os.status, 200); assert.equal(os.body.code, 'OS-00002');
  }
  assert.deepEqual((await busca('ZZZ9Z99', adm)).body.list, []);
  assert.deepEqual((await busca('OS-00777', adm)).body.list, []);
  assert.equal((await busca('', adm)).status, 400);
  assert.match((await busca('a', adm)).body.error || '', /número da OS|placa/);
  // restrita à Unidade Sul: acha a OS do carro da Sul; a da Norte e a do carro sem unidade não aparecem (nem pelo número, nem pela placa)
  assert.deepEqual((await busca('SUL2B22', restrita)).body.list.map((w) => w.code), ['OS-00002']);
  for (const q of ['OS-00001', 'NRT1A11', 'OS-00004', 'SEM0N00']) {
    const r = await busca(q, restrita);
    assert.equal(r.status, 200); assert.deepEqual(r.body.list, [], q); assert.doesNotMatch(r.text, VAZOU);
  }
  assert.deepEqual((await busca('OS-00001', adm)).body.list.map((w) => w.plate), ['NRT1A11']);
  // sem sessão não busca
  assert.equal((await busca('OS-00002', null)).status, 401);
});
