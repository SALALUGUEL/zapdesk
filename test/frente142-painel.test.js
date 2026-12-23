// 142 — Painel principal r2: personalização por pessoa (migração 142), comparação com o período anterior, agenda do dia,
// filtro por unidade, tempo real por socket, SAL DOCS em "Documentos a vencer" e rótulos da tela de integridade.
// Permissões (quem não pode recebe 403/404), isolamento entre empresas e pessoas, e o Lion fora.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ate } from './apoio-espera.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-142-painel-'));
let db, P, frota, fin, server, base;
const U = (id, role = 'agent', company_id = 1, permissions = '[]', name = `U${id}`) => ({ type: 'user', user: { id, name, role, company_id, permissions } });
const admin = U(1, 'admin', 1, '[]', 'Maria Gestora');
const atendente = U(7, 'agent', 1, '[]', 'Ana Atendente');
const financeiro = U(6, 'agent', 1, '["financeiro.ver","faturamento.ver","ged.ver","seguranca.ver"]', 'Fábio Financeiro');
const restrito = U(10, 'agent', 1, '["financeiro.ver"]', 'Rita Restrita');
const outra = U(8, 'admin', 2, '[]', 'Otto Outra');
const lion = { type: 'lion' };
const H = 3600;
const now = () => Math.floor(Date.now() / 1000);
const today = () => new Date(Date.now() - 4 * H * 1000).toISOString().slice(0, 10);
const day = (n) => new Date(Date.parse(`${today()}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const inicioHoje = () => Math.floor((now() - 4 * H) / 86400) * 86400 + 4 * H;
let UN_A, UN_B, UN_X, R_A, R_B, R_SEM, V_A;

function reserva(cid, { code, status = 'confirmada', cliente, start, end, unit = null, pickupUnit = null }) {
  return Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, input_json, quote_json, quote_hash, total_cents, created_by_type, created_at, updated_at, start_at, end_at, unit_id, pickup_unit_id)
    VALUES (?, ?, ?, 'atendente', ?, '{}', '{}', 'h', 10000, 'user', ?, ?, ?, ?, ?, ?)`).run(cid, code, status, cliente, now(), now(), start, end, unit, pickupUnit).lastInsertRowid);
}

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  P = await import('../src/painel-exec.js');
  frota = await import('../src/frota/store.js');
  fin = await import('../src/financeiro.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Licenciada Dois', 'dois', 0)").run();
  for (const [id, cid] of [[1, 1], [6, 1], [7, 1], [8, 2], [10, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  const ts = now();
  UN_A = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Cuiabá Centro', 'CBA', 1, ?, ?)").run(ts, ts).lastInsertRowid);
  UN_B = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (1, 'Várzea Grande', 'VG', 1, ?, ?)").run(ts, ts).lastInsertRowid);
  UN_X = Number(db.prepare("INSERT INTO units (company_id, name, code, active, created_at, updated_at) VALUES (2, 'Unidade da Dois', 'D2', 1, ?, ?)").run(ts, ts).lastInsertRowid);
  db.prepare('INSERT INTO user_units (user_id, unit_id) VALUES (10, ?)').run(UN_A);
  db.prepare('INSERT INTO user_unit_scope (user_id, company_id, restricted, updated_at) VALUES (10, 1, 1, ?)').run(ts);
  V_A = frota.createVehicle(1, admin, { plate: 'AAA1A11', brand: 'Fiat', model: 'Mobi', unit_id: UN_A });
  frota.createVehicle(1, admin, { plate: 'AAA1A12', brand: 'Fiat', model: 'Argo', unit_id: UN_A });
  frota.createVehicle(1, admin, { plate: 'BBB2B22', brand: 'VW', model: 'Polo', unit_id: UN_B });
  frota.createVehicle(2, outra, { plate: 'CCC3C33', brand: 'Fiat', model: 'Mobi' });
  // reservas de hoje: retirada na A (com carro já ligado), devolução na B, uma sem unidade; e na empresa 2
  const a = inicioHoje();
  R_A = reserva(1, { code: 'R-A', cliente: 'Cliente Alfa', start: a + 10 * H, end: a + 5 * 86400, pickupUnit: UN_A });
  R_B = reserva(1, { code: 'R-B', cliente: 'Cliente Beta', start: a - 3 * 86400, end: a + 15 * H, unit: UN_B });
  R_SEM = reserva(1, { code: 'R-SEM', cliente: 'Cliente Sem Unidade', start: a + 9 * H, end: a + 2 * 86400 });
  reserva(1, { code: 'R-CANC', status: 'cancelada', cliente: 'Cancelado', start: a + 11 * H, end: a + 86400 });
  reserva(1, { code: 'R-SEMANA', cliente: 'Semana passada', start: a - 7 * 86400 + 8 * H, end: a - 5 * 86400, pickupUnit: UN_A });
  reserva(2, { code: 'R-DOIS', cliente: 'Cliente da Dois', start: a + 10 * H, end: a + 86400 });
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, created_at, updated_at, reservation_id) VALUES (1, ?, 'reserva', 'Cliente Alfa', ?, ?, ?, ?)").run(V_A.id, today(), ts, ts, R_A);
  // financeiro: recebido hoje (unidade B) e no mês passado (antes do mesmo dia)
  const e1 = fin.createEntry(1, admin, { audience: 'cliente', doc: '52998224725', name: 'Cliente Um', description: 'Locação', amount: '300,00', due_date: today(), unit_id: UN_B });
  db.prepare("UPDATE fin_entries SET status = 'pago', paid_at = ?, paid_cents = 30000 WHERE id = ?").run(today(), e1.id);
  const e2 = fin.createEntry(1, admin, { audience: 'cliente', doc: '52998224725', name: 'Cliente Um', description: 'Locação anterior', amount: '200,00', due_date: today() });
  const [y, m] = today().split('-').map(Number);
  const mesPassadoDia1 = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  db.prepare("UPDATE fin_entries SET status = 'pago', paid_at = ?, paid_cents = 20000 WHERE id = ?").run(mesPassadoDia1, e2.id);
  // SAL DOCS: documento interno vencendo em 10 dias na empresa 1 e um na empresa 2
  db.prepare("INSERT INTO ged_documents (company_id, number, title, category, expires_at, alert_days, confidentiality, status, created_by, created_at, updated_at) VALUES (1, 1, 'Alvará da loja', 'licenca', ?, 30, 'interno', 'ativo', 1, ?, ?)").run(day(10), ts, ts);
  db.prepare("INSERT INTO ged_documents (company_id, number, title, category, expires_at, alert_days, confidentiality, status, created_by, created_at, updated_at) VALUES (2, 1, 'Alvará da Dois', 'licenca', ?, 30, 'interno', 'ativo', 8, ?, ?)").run(day(5), ts, ts);

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  const users = Object.fromEntries([admin, atendente, financeiro, restrito, outra].map((x) => [x.user.id, x.user]));
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use(P.painelTempoReal());
  app.use('/api/painel', P.painelRouter({ auth }));
  app.post('/api/frota/teste', auth, (req, res) => res.status(req.body?.falhar ? 400 : 200).json({ ok: !req.body?.falhar }));
  app.get('/api/frota/teste', auth, (req, res) => res.json({ ok: true }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
const call = async (user, method, url, body) => {
  const r = await fetch(`${base}${url}`, { method, headers: { ...(user ? { 'x-user': String(user.user.id) } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})) };
};
const ids = (list) => list.map((x) => x.id);

test('migração 142: tabela painel_prefs criada (só acrescenta)', () => {
  const cols = db.prepare('PRAGMA table_info(painel_prefs)').all().map((c) => c.name);
  assert.deepEqual(cols, ['user_id', 'company_id', 'prefs_json', 'updated_at']);
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = '142_painel_preferencias'").get());
});

test('personalizar: esconder e ordenar indicadores e atalhos; restaurar padrão volta ao original', async () => {
  const antes = (await call(financeiro, 'GET', '/api/painel/resumo')).j;
  assert.equal(antes.personalizacao.personalizado, false);
  const padrao = ids(antes.kpis);
  assert.ok(padrao.includes('recebido_mes') && padrao.includes('frota_disponivel'));
  const put = await call(financeiro, 'PUT', '/api/painel/preferencias', { kpis: { ordem: ['recebido_mes', 'receber_vencido'], ocultos: ['frota_locado', 'frota_manutencao'] }, atalhos: { ordem: [], ocultos: ['nova_tarefa'] } });
  assert.equal(put.status, 200, JSON.stringify(put.j));
  const depois = (await call(financeiro, 'GET', '/api/painel/resumo')).j;
  assert.deepEqual(ids(depois.kpis).slice(0, 2), ['recebido_mes', 'receber_vencido']);
  assert.ok(!ids(depois.kpis).includes('frota_locado') && !ids(depois.kpis).includes('frota_manutencao'));
  assert.ok(!ids(depois.atalhos).includes('nova_tarefa'));
  // o catálogo traz os escondidos (para mostrar de novo), marcados como não visíveis
  const cat = depois.personalizacao.kpis.find((x) => x.id === 'frota_locado');
  assert.equal(cat.visivel, false);
  assert.equal(depois.personalizacao.personalizado, true);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'painel.preferencias_salvas' AND actor_id = 6").get());
  // outra pessoa da mesma empresa não é afetada
  const adm = (await call(admin, 'GET', '/api/painel/resumo')).j;
  assert.ok(ids(adm.kpis).includes('frota_locado'));
  assert.equal(adm.personalizacao.personalizado, false);
  // restaurar padrão
  const del = await call(financeiro, 'DELETE', '/api/painel/preferencias');
  assert.equal(del.status, 200);
  const rest = (await call(financeiro, 'GET', '/api/painel/resumo')).j;
  assert.deepEqual(ids(rest.kpis), padrao);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'painel.preferencias_restauradas' AND actor_id = 6").get());
});

test('personalizar: ids desconhecidos e formatos errados são recusados; o que a permissão não libera não entra nem no catálogo', async () => {
  assert.equal((await call(atendente, 'PUT', '/api/painel/preferencias', { kpis: { ocultos: ['nao_existe'] } })).status, 400);
  assert.equal((await call(atendente, 'PUT', '/api/painel/preferencias', { kpis: ['fila'] })).status, 400);
  assert.equal((await call(atendente, 'PUT', '/api/painel/preferencias', { atalhos: { ordem: 'x' } })).status, 400);
  // a atendente pode até "ordenar" recebido_mes (id válido), mas ele nunca aparece para ela
  assert.equal((await call(atendente, 'PUT', '/api/painel/preferencias', { kpis: { ordem: ['recebido_mes', 'fila'], ocultos: [] } })).status, 200);
  const j = (await call(atendente, 'GET', '/api/painel/resumo')).j;
  assert.ok(!ids(j.kpis).includes('recebido_mes'));
  assert.ok(!ids(j.personalizacao.kpis).includes('recebido_mes') && !ids(j.personalizacao.kpis).includes('receber_vencido'));
  assert.ok(!JSON.stringify(j).includes('30000'), 'nenhum valor financeiro vaza');
  assert.equal(ids(j.kpis)[0], 'fila');
  await call(atendente, 'DELETE', '/api/painel/preferencias');
});

test('preferências isoladas por empresa: a mesma pessoa em outra empresa ativa começa no padrão', () => {
  P.salvarPreferencias(1, admin, { kpis: { ordem: [], ocultos: ['documentos'] } });
  const noUm = P.resumoPainel(1, admin);
  assert.ok(!ids(noUm.kpis).includes('documentos'));
  const naDois = P.resumoPainel(2, { type: 'user', user: { ...admin.user, company_id: 2 } });
  assert.equal(naDois.personalizacao.personalizado, false);
  P.restaurarPreferencias(1, admin);
});

test('comparação com o período anterior: mesma regra do número de hoje (sem inventar histórico)', async () => {
  const j = (await call(admin, 'GET', '/api/painel/resumo')).j;
  const rec = j.kpis.find((k) => k.id === 'recebido_mes');
  assert.equal(rec.tendencia.serie.length, 6);
  assert.equal(rec.tendencia.serie.at(-1), fin.summary(1).recebido_mes_cents, 'o mês atual é o mesmo número do resumo do Financeiro');
  assert.equal(rec.tendencia.serie.at(-1), 30000);
  assert.equal(rec.tendencia.anterior, 20000, 'mês passado até o mesmo dia');
  assert.equal(rec.tendencia.serie.at(-2), 20000);
  assert.equal(rec.tendencia.formato, 'brl');
  const ret = j.kpis.find((k) => k.id === 'retiradas_hoje');
  assert.equal(ret.tendencia.serie.length, 7);
  assert.equal(ret.tendencia.serie.at(-1), ret.valor);
  assert.equal(ret.tendencia.anterior, 1, 'mesmo dia da semana passada');
  // indicadores sem histórico gravado (frota) não recebem comparação
  assert.equal(j.kpis.find((k) => k.id === 'frota_disponivel').tendencia, undefined);
  const fat = j.kpis.find((k) => k.id === 'faturas_mes');
  assert.equal(fat.tendencia.serie.at(-1), j.blocos.faturamento.emitido_mes);
});

test('agenda do dia: retiradas e devoluções com cliente, placa, hora e unidade; cancelado fica fora', async () => {
  const j = (await call(admin, 'GET', '/api/painel/resumo')).j;
  const ag = j.blocos.reservas.agenda;
  assert.deepEqual(ag.retiradas.map((x) => x.codigo).sort(), ['R-A', 'R-SEM']);
  assert.deepEqual(ag.devolucoes.map((x) => x.codigo), ['R-B']);
  const a = ag.retiradas.find((x) => x.codigo === 'R-A');
  assert.equal(a.cliente, 'Cliente Alfa');
  assert.equal(a.placa, 'AAA1A11', 'placa do carro já ligado ao pedido na Frota');
  assert.equal(a.hora, '10:00');
  assert.equal(a.unidade.codigo, 'CBA');
  assert.equal(a.situacao, 'a_retirar');
  assert.equal(ag.retiradas.find((x) => x.codigo === 'R-SEM').placa, null, 'sem carro ligado: placa nula (não inventa)');
  assert.equal(ag.devolucoes[0].unidade.codigo, 'VG');
  assert.equal(ag.devolucoes[0].hora, '15:00');
  assert.equal(j.blocos.reservas.retiradas_hoje, 2);
  // a empresa 2 não vê a agenda da 1
  const o = (await call(outra, 'GET', '/api/painel/resumo')).j;
  assert.deepEqual(o.blocos.reservas.agenda.retiradas.map((x) => x.codigo), ['R-DOIS']);
  // sem reservas.ver, nada de agenda
  const semPerm = P.resumoPainel(1, U(77, 'agent', 1, '[]'));
  assert.ok(semPerm.blocos.reservas, 'reservas.ver é padrão do atendente');
});

test('escopo de unidade: o restrito vê só os pedidos das suas unidades (e os sem unidade, como na lista de pedidos)', async () => {
  const j = (await call(restrito, 'GET', '/api/painel/resumo')).j;
  const ag = j.blocos.reservas.agenda;
  assert.deepEqual(ag.retiradas.map((x) => x.codigo).sort(), ['R-A', 'R-SEM']);
  assert.deepEqual(ag.devolucoes.map((x) => x.codigo), [], 'devolução da unidade B não aparece');
  assert.equal(j.blocos.reservas.devolucoes_hoje, 0);
  assert.equal(j.unidades.opcoes.length, 0, 'uma unidade só: sem filtro');
});

test('filtro por unidade: números e agenda da unidade escolhida; unidade de outra empresa ou fora do escopo = 404', async () => {
  const todas = (await call(admin, 'GET', '/api/painel/resumo')).j;
  assert.deepEqual(todas.unidades.opcoes.map((u) => u.code).sort(), ['CBA', 'VG']);
  assert.equal(todas.unidades.atual, null);
  const a = (await call(admin, 'GET', `/api/painel/resumo?unidade=${UN_A}`)).j;
  assert.equal(a.unidades.atual.code, 'CBA');
  assert.equal(a.blocos.frota.total, 2);
  assert.deepEqual(a.blocos.reservas.agenda.retiradas.map((x) => x.codigo), ['R-A'], 'com filtro, só a unidade (sem os pedidos sem unidade)');
  const b = (await call(admin, 'GET', `/api/painel/resumo?unidade=${UN_B}`)).j;
  assert.equal(b.blocos.financeiro.recebido_mes_cents, 30000);
  assert.equal(b.kpis.find((k) => k.id === 'recebido_mes').tendencia.anterior, 0, 'o recebido do mês passado não tem unidade');
  assert.equal((await call(admin, 'GET', `/api/painel/resumo?unidade=${UN_X}`)).status, 404, 'unidade da empresa 2');
  assert.equal((await call(restrito, 'GET', `/api/painel/resumo?unidade=${UN_B}`)).status, 404, 'fora das unidades do restrito');
  assert.equal((await call(admin, 'PUT', '/api/painel/preferencias', { unidade: UN_X })).status, 404);
  // a unidade escolhida fica salva para a pessoa
  assert.equal((await call(admin, 'PUT', '/api/painel/preferencias', { unidade: UN_B })).status, 200);
  const salvo = (await call(admin, 'GET', '/api/painel/resumo')).j;
  assert.equal(salvo.unidades.atual.code, 'VG');
  assert.equal(salvo.blocos.frota.total, 1);
  const tudo = (await call(admin, 'GET', '/api/painel/resumo?unidade=todas')).j;
  assert.equal(tudo.blocos.frota.total, 3);
  await call(admin, 'PUT', '/api/painel/preferencias', { unidade: null });
  assert.equal((await call(admin, 'GET', '/api/painel/resumo')).j.unidades.atual, null);
});

test('documentos a vencer: SAL DOCS (ged.ver) entra como fonte; quem não vê o GED não recebe a contagem', async () => {
  const f = (await call(financeiro, 'GET', '/api/painel/resumo')).j;
  assert.deepEqual(f.blocos.documentos.ged, { vencendo: 1, vencidos: 0 });
  assert.ok(ids(f.pendencias).includes('docs_ged'));
  assert.equal(f.pendencias.find((p) => p.id === 'docs_ged').btn, '#btnGed');
  const at = (await call(atendente, 'GET', '/api/painel/resumo')).j;
  assert.equal(at.blocos.documentos?.ged, undefined);
  assert.ok(!ids(at.pendencias).includes('docs_ged'));
  const o = (await call(outra, 'GET', '/api/painel/resumo')).j;
  assert.deepEqual(o.blocos.documentos.ged, { vencendo: 1, vencidos: 0 }, 'só o documento da própria empresa');
});

test('rótulos da conferência de integridade: só com seguranca.ver e só da empresa ativa', async () => {
  const itens = [{ key: 'veiculo_locado_sem_saida', ids: [V_A.id, 999999] }, { key: 'contrato_ativo_reserva_encerrada', ids: [] }, { key: 'nao_existe', ids: [1] }];
  const ok = await call(financeiro, 'POST', '/api/painel/integridade-rotulos', { itens });
  assert.equal(ok.status, 200, JSON.stringify(ok.j));
  assert.equal(ok.j.itens.veiculo_locado_sem_saida.rotulos[String(V_A.id)], 'Placa AAA1A11 · Mobi');
  assert.equal(ok.j.itens.veiculo_locado_sem_saida.btn, '#btnFrota');
  assert.equal(ok.j.itens.nao_existe, undefined);
  assert.ok(ok.j.itens.contrato_ativo_reserva_encerrada.aba);
  assert.equal((await call(atendente, 'POST', '/api/painel/integridade-rotulos', { itens })).status, 403);
  // a empresa 2 não lê o carro da 1 pelo id
  const o = await call(outra, 'POST', '/api/painel/integridade-rotulos', { itens });
  assert.equal(o.status, 200);
  assert.deepEqual(o.j.itens.veiculo_locado_sem_saida.rotulos, {});
  assert.equal((await call(financeiro, 'POST', '/api/painel/integridade-rotulos', { itens: 'x' })).status, 400);
  // rótulos com "#" no texto (saída, lançamento) também funcionam
  const uso = db.prepare("SELECT id FROM fleet_uses WHERE reservation_id = ?").pluck().get(R_A);
  const lanc = db.prepare("SELECT id FROM fin_entries WHERE company_id = 1 ORDER BY id LIMIT 1").pluck().get();
  const r2 = await call(financeiro, 'POST', '/api/painel/integridade-rotulos', { itens: [{ key: 'saida_aberta_carro_disponivel', ids: [uso] }, { key: 'pago_sem_data', ids: [lanc] }] });
  assert.match(r2.j.itens.saida_aberta_carro_disponivel.rotulos[String(uso)], /^Saída #\d+ · placa AAA1A11 · Cliente Alfa$/);
  assert.match(r2.j.itens.pago_sem_data.rotulos[String(lanc)], /^Lançamento #\d+ · Cliente Um/);
});

test('Lion (IA) e automações: 403 no painel, nas preferências e nos rótulos; sem login 401', async () => {
  assert.throws(() => P.preferenciasPainel(1, lion), (e) => e.status === 403);
  assert.throws(() => P.salvarPreferencias(1, lion, { kpis: { ocultos: ['fila'] } }), (e) => e.status === 403);
  assert.throws(() => P.restaurarPreferencias(1, { type: 'system' }), (e) => e.status === 403);
  assert.throws(() => P.rotulosIntegridade(1, lion, []), (e) => e.status === 403);
  for (const [m, u] of [['GET', '/api/painel/preferencias'], ['PUT', '/api/painel/preferencias'], ['DELETE', '/api/painel/preferencias'], ['POST', '/api/painel/integridade-rotulos']]) {
    assert.equal((await call(null, m, u, m === 'GET' || m === 'DELETE' ? undefined : {})).status, 401, `${m} ${u}`);
  }
  const g = await call(financeiro, 'GET', '/api/painel/preferencias');
  assert.equal(g.status, 200);
  assert.ok(Array.isArray(g.j.kpis) && Array.isArray(g.j.atalhos));
});

test('tempo real: rota de módulo com sucesso avisa só as telas da mesma empresa (sem dados); falha e leitura não avisam', async () => {
  const recebidos = [];
  const sock = (cid, nome) => ({ data: { user: { id: nome, company_id: cid } }, emit: (ev, d) => recebidos.push({ nome, ev, d }) });
  const io = { sockets: { sockets: new Map([[1, sock(1, 'um')], [2, sock(2, 'dois')], [3, { data: {}, emit: () => recebidos.push({ nome: 'anonimo' }) }]]) } };
  P.ligarSocketPainel(io);
  const ouvidos = [];
  const ouvir = (e) => ouvidos.push(e.company_id);
  P.painelEventos.on('mudou', ouvir);
  try {
    await call(admin, 'GET', '/api/frota/teste');
    await call(admin, 'POST', '/api/frota/teste', { falhar: true });
    await new Promise((r) => setTimeout(r, 3300)); // espera NEGATIVA (nada pode sair nos 3 s do agrupamento): lentidão não a faz falhar
    assert.deepEqual(ouvidos, [], 'GET e resposta 400 não avisam');
    await call(admin, 'POST', '/api/frota/teste', {});
    await call(admin, 'POST', '/api/frota/teste', {}); // juntados num aviso só
    await ate(() => ouvidos.length >= 1 && recebidos.length >= 1, 'o aviso do painel sair (3 s depois da rota)'); // 211 (P-189b): era espera fixa de 3,3 s
    await new Promise((r) => setTimeout(r, 300)); // espera negativa: um segundo aviso (se os dois POST não fossem juntados) sairia junto
    assert.deepEqual(ouvidos, [1]);
    assert.deepEqual(recebidos.map((x) => x.nome), ['um'], 'só a tela da empresa 1');
    assert.equal(recebidos[0].ev, 'painel');
    assert.deepEqual(Object.keys(recebidos[0].d), ['em'], 'o aviso não leva dados');
  } finally { P.painelEventos.off('mudou', ouvir); P.painelEventos.removeAllListeners('mudou'); }
});
