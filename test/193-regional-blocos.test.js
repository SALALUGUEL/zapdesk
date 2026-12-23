// Frente 193 (P-183a) — FILTRO POR REGIONAL nos blocos que tinham ficado de fora da 183, com o servidor de verdade:
// painéis consolidados da Diretoria, painel principal e BI (indicadores e relatórios do hub que têm unidade).
// Mesma regra: escopo de unidade da pessoa ∩ unidades da regional. Nunca amplia (restrito à unidade Sul não enxerga a
// Norte pela regional); registro sem unidade fica de fora com o filtro ligado; bloco/relatório sem unidade NÃO é
// filtrado e a resposta diz que o número é da empresa toda. Padrão (sem o parâmetro): tudo como antes. Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { subirServidor } from './apoio-servidor.js';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';

let child, base;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-193-reg-'));
const cookieOf = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
async function call(method, url, body, cookie) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = {}; try { json = JSON.parse(text); } catch { json = {}; }
  return { status: res.status, body: json, text, cookie: cookieOf(res) };
}
const get = (u, c) => call('GET', u, null, c);
const login = async (username, password) => { const r = await call('POST', '/api/login', { username, password }); assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.body)}`); return r.cookie; };
const S = {};
let adm, restrito, outra;

before(async () => {
  const srv = await subirServidor({ env: { ...process.env, DATA_DIR: dataDir, DOCS_ENCRYPTION_KEY: '', ZAPDESK_2FA_EMERGENCIA_OFF: '1' } });
  ({ child, base } = srv);
  // ---- dados fictícios: unidades Norte (A) e Sul (B), regionais Norte = A e Sul = B, e registros A / B / sem unidade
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
  d.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada Ficticia', 'lic193r', 0)").run();
  S.unOutra = un(2, 'Loja da Licenciada', 'L193'); S.Routra = reg(2, 'Regional da Licenciada', [S.unOutra]);
  const car = (p, u) => Number(d.prepare("INSERT INTO fleet_vehicles (company_id, plate, brand, model, status, unit_id, created_at, updated_at) VALUES (1, ?, 'Marca', ?, 'disponivel', ?, ?, ?)").run(p, `Modelo ${p}`, u, t - 40 * 86400, t).lastInsertRowid);
  car('RAA1A11', S.A); car('RBB2B22', S.B); car('RNN0N00', null);
  // financeiro: cobranças VENCIDAS (ontem) de cliente por unidade
  const ontem = new Date((t - 4 * 3600 - 86400) * 1000).toISOString().slice(0, 10);
  const fin = (aud, desc, u, c) => d.prepare(`INSERT INTO fin_entries (company_id, audience, doc, name, description, amount_cents, due_date, status, visible, created_at, updated_at, unit_id)
    VALUES (1, ?, '52998224725', 'Fulano Ficticio', ?, ?, ?, 'aberto', 0, ?, ?, ?)`).run(aud, desc, c, ontem, t, t, u);
  fin('cliente', 'Receber Norte', S.A, 10000); fin('cliente', 'Receber Sul', S.B, 20000); fin('cliente', 'Receber sem unidade', null, 40000);
  fin('fornecedor', 'Pagar Norte', S.A, 1100); fin('fornecedor', 'Pagar Sul', S.B, 2200); fin('fornecedor', 'Pagar sem unidade', null, 4400);
  // faturamento
  const inv = (n, u, c) => d.prepare(`INSERT INTO invoices (company_id, entity_id, number, customer_name, customer_doc, issue_date, due_date, status, subtotal_cents, total_cents, data_json, html, sha256, created_at, updated_at, unit_id)
    VALUES (1, ?, ?, ?, '52998224725', ?, ?, 'emitida', ?, ?, '{}', '<p></p>', 'x', ?, ?, ?)`).run(ent, n, `Cliente ${n}`, hoje, hoje, c, c, t, t, u);
  inv(9001, S.A, 10000); inv(9002, S.B, 20000); inv(9003, null, 40000);
  // contas e caixa: uma conta por unidade e uma sem unidade, com uma entrada hoje em cada
  const conta = (n, u, saldo, entrada) => {
    const id = Number(d.prepare("INSERT INTO fin_accounts (company_id, entity_id, name, type, opening_balance_cents, opening_date, active, created_at, updated_at, unit_id) VALUES (1, ?, ?, 'conta_corrente', ?, ?, 1, ?, ?, ?)").run(ent, n, saldo, hoje, t, t, u).lastInsertRowid);
    d.prepare("INSERT INTO fin_movements (company_id, account_id, date, amount_cents, description, kind, created_at) VALUES (1, ?, ?, ?, ?, 'manual', ?)").run(id, hoje, entrada, `Entrada ${n}`, t);
    return id;
  };
  conta('Conta Norte', S.A, 100000, 1000); conta('Conta Sul', S.B, 200000, 2000); conta('Conta Geral', null, 400000, 4000);
  // comercial: pedidos de reserva de hoje (com retirada hoje) por unidade
  const rs = (code, u) => d.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, unit_id)
    VALUES (1, ?, 'aprovada', 'atendente', ?, '{}', '{}', 'h', 50000, 'user', ?, ?, ?, ?, ?)`).run(code, `Cliente ${code}`, t, t, t + 60, t + 3 * 86400, u);
  rs('R-NORTE', S.A); rs('R-SUL', S.B); rs('R-SEM', null);
  // pessoas: restrita à unidade Sul (com as permissões de ver, do BI e do painel) e administrador de outra empresa
  const pw = bcrypt.hashSync('senha-ficticia-193', 4);
  const perms = JSON.stringify(['frota.ver', 'financeiro.ver', 'faturamento.ver', 'reservas.ver', 'painel.ver', 'contratos.ver', 'relatorios.ver', 'diretoria.ver']);
  S.uRestrito = Number(d.prepare("INSERT INTO users (name, username, password_hash, role, company_id, permissions) VALUES ('Rita Restrita', 'rita193', ?, 'agent', 1, ?)").run(pw, perms).lastInsertRowid);
  d.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (?, ?)').run(S.uRestrito, S.B);
  d.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (?, 1, 1, ?)').run(S.uRestrito, t);
  d.prepare("INSERT INTO users (name, username, password_hash, role, company_id) VALUES ('Olga Outra', 'olga193', ?, 'admin', 2)").run(pw);
  d.close();
  adm = await login('admin', 'admin123');
  restrito = await login('rita193', 'senha-ficticia-193');
  outra = await login('olga193', 'senha-ficticia-193');
});
let dataDirLocal = null;
after(() => { if (child && child.exitCode == null) child.kill('SIGTERM'); fs.rmSync(dataDir, { recursive: true, force: true }); if (dataDirLocal) fs.rmSync(dataDirLocal, { recursive: true, force: true }); });

const dir = async (q, c = adm) => (await get(`/api/diretoria/painel?periodo=mes${q}`, c)).body;
const ind = async (q, c = adm) => { const r = await get(`/api/bi/indicadores?${q}`, c); assert.equal(r.status, 200, r.text); return Object.fromEntries(r.body.items.map((x) => [x.key, x.atual])); };
const kpi = (d, id) => d.kpis.find((k) => k.id === id)?.valor;

test('Diretoria: blocos consolidados com unidade seguem a regional; sem o parâmetro, tudo como antes', async () => {
  const todas = await dir('');
  assert.equal(todas.filtros.regional_id, null); assert.equal(todas.filtros.regional_aviso, undefined);
  assert.equal(todas.blocos.faturamento.atual.faturas, 3); assert.equal(todas.blocos.faturamento.atual.faturado_cents, 70000);
  assert.equal(todas.blocos.caixa_realizado.atual.recebido_cents, 7000);
  assert.equal(todas.blocos.caixa.saldo_atual_cents, 707000);
  assert.equal(todas.blocos.inadimplencia.vencido_cents, 70000);
  assert.equal(todas.blocos.comercial.atual.pedidos, 3);
  assert.equal(todas.blocos.frota.atual.veiculos, 3);
  assert.equal(todas.blocos.faturamento.regional, undefined, 'sem regional, nenhuma marca nova');

  const n = await dir(`&regional=${S.R1}`);
  assert.equal(n.filtros.regional_name, 'Regional Norte');
  assert.equal(n.blocos.faturamento.atual.faturas, 1); assert.equal(n.blocos.faturamento.atual.faturado_cents, 10000);
  assert.deepEqual(n.blocos.faturamento.por_cnpj.map((x) => x.faturado_cents), [10000]);
  assert.equal(n.blocos.caixa_realizado.atual.recebido_cents, 1000, 'só a conta da unidade Norte');
  assert.equal(n.blocos.caixa.saldo_atual_cents, 101000);
  assert.equal(n.blocos.inadimplencia.vencido_cents, 10000);
  assert.equal(n.blocos.inadimplencia.pagar_vencido_cents, 1100);
  assert.equal(n.blocos.comercial.atual.pedidos, 1, 'pedido sem unidade fica de fora');
  assert.equal(n.blocos.frota.atual.veiculos, 1);
  const s = await dir(`&regional=${S.R2}`);
  assert.equal(s.blocos.faturamento.atual.faturado_cents, 20000); assert.equal(s.blocos.caixa.saldo_atual_cents, 202000);
  assert.equal(s.blocos.inadimplencia.vencido_cents, 20000); assert.equal(s.blocos.comercial.atual.pedidos, 1);
  // a soma das regionais nunca passa do total (o que não tem unidade não entra em nenhuma)
  assert.ok(n.blocos.faturamento.atual.faturado_cents + s.blocos.faturamento.atual.faturado_cents <= todas.blocos.faturamento.atual.faturado_cents);
});

test('Diretoria: cada bloco diz se foi filtrado pela regional ou se é da empresa toda', async () => {
  const n = await dir(`&regional=${S.R1}`);
  for (const k of ['faturamento', 'caixa_realizado', 'caixa', 'inadimplencia', 'frota', 'comercial']) assert.equal(n.blocos[k].regional?.aplicada, true, k);
  // orçamento e pendências não têm unidade: nunca dizem "aplicada"
  if (n.blocos.orcamento.permitido) assert.equal(n.blocos.orcamento.regional.aplicada, false);
  assert.equal(n.pendencias.regional.aplicada, false);
  assert.match(n.pendencias.regional.como, /empresa toda/);
  assert.match(n.filtros.regional_aviso, /Orçado × realizado, pendências e autoaprovações não têm unidade: são da empresa toda/);
  assert.match(n.filtros.unit_name, /regional: Regional Norte/);
  // exportação leva a regional no critério "Unidade"
  const csv = await get(`/api/diretoria/exportar.csv?periodo=mes&regional=${S.R1}`, adm);
  assert.equal(csv.status, 200); assert.match(csv.text, /regional: Regional Norte/);
  // regional inválida, de outra empresa ou inativa
  assert.equal((await get('/api/diretoria/painel?periodo=mes&regional=999', adm)).status, 404);
  assert.equal((await get(`/api/diretoria/painel?periodo=mes&regional=${S.Routra}`, adm)).status, 404);
  assert.equal((await get(`/api/diretoria/painel?periodo=mes&regional=${S.Rinativa}`, adm)).status, 404);
});

test('Diretoria: restrito continua sem os consolidados, com ou sem regional (a regional nunca libera bloco)', async () => {
  for (const q of ['', `&regional=${S.R1}`, `&regional=${S.R2}`]) {
    const d = await dir(q, restrito);
    for (const k of ['faturamento', 'caixa_realizado', 'resultado', 'caixa', 'inadimplencia', 'comercial', 'orcamento']) assert.equal(d.blocos[k].permitido, false, `${k} ${q}`);
    assert.equal(d.pendencias.permitido, false);
  }
  assert.equal((await dir('', restrito)).blocos.frota.atual.veiculos, 1, 'só a frota da unidade Sul');
  const norte = (await dir(`&regional=${S.R1}`, restrito)).blocos.frota;
  assert.ok(norte.sem_dados || norte.atual.veiculos === 0, 'regional Norte: nenhum carro para quem é da Sul');
  assert.equal((await dir(`&regional=${S.R2}`, restrito)).blocos.frota.atual.veiculos, 1);
});

test('Painel principal: blocos com unidade seguem a regional e a resposta diz o que é da empresa toda', async () => {
  const todas = (await get('/api/painel/resumo', adm)).body;
  assert.equal(todas.regional, undefined);
  assert.equal(todas.blocos.frota.total, 3); assert.equal(kpi(todas, 'receber_vencido'), 70000); assert.equal(todas.blocos.faturamento.emitido_mes, 3);
  assert.equal(todas.blocos.reservas.retiradas_hoje + 0, todas.blocos.reservas.retiradas_hoje);
  const n = (await get(`/api/painel/resumo?regional=${S.R1}`, adm)).body;
  assert.equal(n.regional.nome, 'Regional Norte'); assert.equal(n.regional.unidades, 1);
  assert.equal(n.blocos.frota.total, 1); assert.equal(kpi(n, 'receber_vencido'), 10000); assert.equal(n.blocos.faturamento.emitido_mes, 1);
  assert.ok(n.blocos.reservas.retiradas_hoje <= 1 && n.blocos.reservas.retiradas_hoje <= todas.blocos.reservas.retiradas_hoje);
  assert.ok(n.regional.empresa_toda.includes('minhas tarefas') && n.regional.empresa_toda.includes('aprovações'));
  assert.match(n.regional.aviso, /não têm unidade: são da empresa toda/);
  // os blocos sem unidade continuam iguais
  assert.deepEqual(n.blocos.aprovacoes, todas.blocos.aprovacoes); assert.deepEqual(n.blocos.tarefas, todas.blocos.tarefas);
  for (const q of ['?regional=', '?regional=todas']) assert.equal((await get(`/api/painel/resumo${q}`, adm)).body.blocos.frota.total, 3, q);
  assert.equal((await get('/api/painel/resumo?regional=abc', adm)).status, 400);
  assert.equal((await get(`/api/painel/resumo?regional=${S.Routra}`, adm)).status, 404, 'regional de outra empresa');
  assert.equal((await get(`/api/painel/resumo?regional=${S.Rinativa}`, adm)).status, 404);
  // a outra empresa não vê nada desta
  assert.equal((await get(`/api/painel/resumo?regional=${S.R1}`, outra)).status, 404);
});

test('Painel principal — escopo: restrito à unidade Sul não enxerga a Norte pela regional', async () => {
  const sempre = (await get('/api/painel/resumo', restrito)).body;
  assert.equal(sempre.blocos.frota.total, 1); assert.equal(kpi(sempre, 'receber_vencido'), 20000); assert.equal(sempre.blocos.faturamento.emitido_mes, 1);
  const norte = (await get(`/api/painel/resumo?regional=${S.R1}`, restrito)).body;
  assert.equal(norte.regional.unidades, 0);
  assert.equal(norte.blocos.frota.total, 0); assert.equal(kpi(norte, 'receber_vencido'), 0); assert.equal(norte.blocos.faturamento.emitido_mes, 0);
  assert.equal(norte.blocos.reservas.retiradas_hoje, 0);
  const sul = (await get(`/api/painel/resumo?regional=${S.R2}`, restrito)).body;
  assert.equal(sul.blocos.frota.total, 1); assert.equal(kpi(sul, 'receber_vencido'), 20000); assert.equal(sul.blocos.faturamento.emitido_mes, 1);
  assert.ok(sul.blocos.reservas.retiradas_hoje <= sempre.blocos.reservas.retiradas_hoje, 'com a regional, o pedido sem unidade (que o restrito via) fica de fora');
});

test('BI › Indicadores: frota, comercial e faturamento pela regional; escopo do restrito respeitado', async () => {
  const p = 'from=2026-01-01'.replace('2026-01-01', new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 8) + '01');
  const todas = await ind(p);
  assert.equal(todas.faturado, 70000); assert.equal(todas.pedidos, 3);
  const n = await ind(`${p}&regional=${S.R1}`);
  assert.equal(n.faturado, 10000); assert.equal(n.pedidos, 1); assert.ok(n.frota_media <= todas.frota_media);
  const s = await ind(`${p}&regional=${S.R2}`);
  assert.equal(s.faturado, 20000); assert.equal(s.pedidos, 1);
  const r = await get(`/api/bi/indicadores?${p}&regional=${S.R1}`, adm);
  assert.deepEqual(r.body.regional, { id: S.R1, nome: 'Regional Norte', aplicada: true });
  assert.equal((await get(`/api/bi/indicadores?${p}`, adm)).body.regional, undefined);
  // restrito à Sul: sempre 20000; regional Norte = nada; regional Sul = o mesmo de sempre (nunca mais)
  const sempre = await ind(p, restrito);
  assert.equal(sempre.faturado, 20000);
  const rn = await ind(`${p}&regional=${S.R1}`, restrito);
  assert.equal(rn.faturado, 0); assert.equal(rn.pedidos, 0); assert.equal(rn.frota_media, 0);
  const rsul = await ind(`${p}&regional=${S.R2}`, restrito);
  assert.equal(rsul.faturado, sempre.faturado); assert.ok(rsul.pedidos <= sempre.pedidos);
  // regional de outra empresa / inativa / inválida
  assert.equal((await get(`/api/bi/indicadores?${p}&regional=${S.Routra}`, adm)).status, 404);
  assert.equal((await get(`/api/bi/indicadores?${p}&regional=${S.Rinativa}`, adm)).status, 404);
  assert.equal((await get(`/api/bi/indicadores?${p}&regional=x`, adm)).status, 400);
  // exportação com a regional no cabeçalho
  const csv = await get(`/api/bi/indicadores.csv?${p}&regional=${S.R1}&cabecalho=1`, adm);
  assert.equal(csv.status, 200); assert.match(csv.text, /Regional;?"?Regional Norte|Regional.*Regional Norte/);
});

test('BI › Relatórios: os que têm unidade seguem a regional; os que não têm avisam "empresa toda" e não mudam', async () => {
  const mes = `from=${new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 8)}01`;
  const rel = async (key, q, c = adm) => { const r = await get(`/api/orcamento/relatorios/${key}?${mes}${q}`, c); assert.equal(r.status, 200, `${key}: ${r.text}`); return r.body; };
  // com unidade: faturamento por unidade
  const fu = await rel('kpi_faturamento_unidade', '');
  const fuN = await rel('kpi_faturamento_unidade', `&regional=${S.R1}`);
  assert.equal(fu.regional, undefined);
  assert.deepEqual(fuN.regional, { id: S.R1, nome: 'Regional Norte', aplicada: true });
  const nomes = (r) => r.rows.map((x) => x[0]).filter((x) => x !== 'Total').sort();
  assert.deepEqual(nomes(fu), ['Sem unidade', 'Unidade Norte', 'Unidade Sul']);
  assert.deepEqual(nomes(fuN), ['Unidade Norte']);
  assert.ok(fuN.criterios.some(([k, v]) => k === 'Regional' && v === 'Regional Norte'));
  // com unidade: aging de contas a pagar e ocupação por unidade
  const ap = await rel('aging_pagar', `&regional=${S.R2}`);
  assert.deepEqual(ap.rows.filter((x) => x[0] !== 'Total').map((x) => x[2]), ['Unidade Sul']);
  assert.deepEqual(nomes(await rel('kpi_ocupacao_unidade', `&regional=${S.R2}`)), ['Unidade Sul']);
  // 195 (P-193a): faturamento por CNPJ passou a ler a unidade da fatura — com a regional, só as faturas das unidades dela
  const fc = await rel('faturamento_cnpj', '');
  const fcN = await rel('faturamento_cnpj', `&regional=${S.R1}`);
  assert.equal(fcN.regional.aplicada, true);
  assert.deepEqual([fc.rows[0][2], fc.rows[0][3]], [3, 70000]);
  assert.deepEqual([fcN.rows[0][2], fcN.rows[0][3]], [1, 10000], 'só a fatura da Unidade Norte');
  // sem unidade: orçado × realizado não é filtrado e diz isso
  const orc = await rel('orcado_realizado', '');
  const orcN = await rel('orcado_realizado', `&regional=${S.R1}`);
  assert.deepEqual(orcN.rows, orc.rows, 'números iguais: a regional não foi aplicada');
  assert.equal(orcN.regional.aplicada, false);
  assert.match(orcN.note, /^Este relatório não tem unidade: a regional não foi aplicada e os números são da empresa toda\./);
  assert.ok(orcN.criterios.some(([k, v]) => k === 'Regional' && /não aplicada \(relatório sem unidade: empresa toda\)/.test(v)));
  // exportação leva o critério
  const csv = await get(`/api/orcamento/relatorios/kpi_faturamento_unidade/exportar.csv?${mes}&regional=${S.R1}&cabecalho=1`, adm);
  assert.equal(csv.status, 200); assert.match(csv.text, /Regional Norte/); assert.ok(!csv.text.includes('Unidade Sul'));
  // escopo: restrito à Sul nunca vê a Norte, com ou sem regional
  assert.deepEqual(nomes(await rel('kpi_faturamento_unidade', '', restrito)), ['Unidade Sul']);
  assert.deepEqual(nomes(await rel('kpi_faturamento_unidade', `&regional=${S.R1}`, restrito)), []);
  assert.deepEqual(nomes(await rel('kpi_faturamento_unidade', `&regional=${S.R2}`, restrito)), ['Unidade Sul']);
  // unidade escolhida fora da regional: 404 (não mistura)
  assert.equal((await get(`/api/orcamento/relatorios/kpi_faturamento_unidade?${mes}&regional=${S.R1}&unit_id=${S.B}`, adm)).status, 404);
  // regional inválida / de outra empresa
  assert.equal((await get(`/api/orcamento/relatorios/kpi_faturamento_unidade?${mes}&regional=${S.Routra}`, adm)).status, 404);
  assert.equal((await get(`/api/orcamento/relatorios/faturamento_cnpj?${mes}&regional=0`, adm)).status, 400);
});

test('lista dos relatórios com unidade confere com o que existe no hub', async () => {
  // 211 (P-206f): este import abre o banco DENTRO do processo do teste. Sem DATA_DIR ele criava a pasta data/ na raiz
  // do repositório; agora usa uma pasta temporária própria (o servidor do teste continua com a dele), apagada no fim.
  dataDirLocal = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-193-local-'));
  process.env.DATA_DIR = dataDirLocal;
  const { RELATORIOS_COM_UNIDADE } = await import('../src/regional-193.js');
  const lista = (await get('/api/orcamento/relatorios', adm)).body.list.map((r) => r.key);
  for (const k of RELATORIOS_COM_UNIDADE) assert.ok(lista.includes(k), `relatório ${k} existe no hub`);
});
