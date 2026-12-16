// Precificação inteligente (Missão M18): matemática do ponto de equilíbrio, piso (nunca abaixo), teto, faixas de
// ocupação, sazonalidade (inclusive virada de ano), antecedência, faixas de duração, custo por categoria a partir da
// Frota/rentabilidade, sugestões que NUNCA mudam o preço sozinhas, aceite humano que atualiza a Tabela de preços pela
// função de sempre e grava o histórico, rejeição/ignorar guardados, cotação já feita mantém o preço, Lion bloqueado,
// isolamento entre empresas, Painel, relatório do hub e rotas.
// Rodar: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-precificacao-'));

let db, px, perms, catalog, frota, resv, dash, orc, server, base, lionBase;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const leitor = U(2, 'agent', 1, '["precos.ver"]');
const aprovador = U(3, 'agent', 1, '["precos.ver","precos.aprovar"]');
const atendente = U(4);
const outra = U(5, 'admin', 2);
const relatorios = U(6, 'agent', 1, '["relatorios.ver","precos.ver"]');
const lion = { type: 'lion' };
let catId, cat2Id, vA, vB;

const isoAdd = (n) => { const t = new Date(Date.now() - 4 * 3600000 + n * 86400000); return t.toISOString().slice(0, 10); };
const nowS = () => Math.floor(Date.now() / 1000);

before(async () => {
  ({ db } = await import('../src/db.js'));
  await import('../src/lion/index.js');
  px = await import('../src/precificacao.js');
  perms = await import('../src/core/permissions.js');
  catalog = await import('../src/lion/catalog.js');
  frota = await import('../src/frota/store.js');
  resv = await import('../src/lion/reservations.js');
  dash = await import('../src/lion/dashboard.js');
  orc = await import('../src/orcamento.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  catalog.seedCompany(2);
  for (const [id, cid] of [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2], [6, 1]]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', 'agent', ?)").run(id, `U${id}`, `u${id}`, cid);
  catId = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'popular'").get().id;
  cat2Id = db.prepare("SELECT id FROM vehicle_categories WHERE company_id = 1 AND code = 'sedan_medio'").get().id;
  catalog.saveCategory(1, catId, { daily_cents: 15000 });
  // Frota: 2 carros "Popular" há 2 anos, custo fixo R$ 1.500/mês; A rodou os últimos 90 dias inteiros; manutenção de R$ 360 em A
  vA = frota.createVehicle(1, admin, { plate: 'ABC1D23', brand: 'Fiat', model: 'Mobi', category: 'Popular', fixed_monthly: '1.500,00', purchase_date: isoAdd(-730) }).id;
  vB = frota.createVehicle(1, admin, { plate: 'ABC1D24', brand: 'Renault', model: 'Kwid', category: 'popular', fixed_monthly: '1.500,00', purchase_date: isoAdd(-730) }).id;
  db.prepare("INSERT INTO fleet_uses (company_id, vehicle_id, kind, customer_name, start_date, created_at, updated_at) VALUES (1, ?, 'locacao', 'Cliente', ?, ?, ?)").run(vA, isoAdd(-89), nowS(), nowS());
  db.prepare("INSERT INTO fleet_services (company_id, vehicle_id, kind, status, date, cost_cents, created_at, updated_at) VALUES (1, ?, 'corretiva', 'feita', ?, 36000, ?, ?)").run(vA, isoAdd(-10), nowS(), nowS());
  // outra empresa: um carro com a mesma categoria (não pode misturar)
  frota.createVehicle(2, outra, { plate: 'XYZ1A11', category: 'Popular', fixed_monthly: '9.999,00', purchase_date: isoAdd(-730) });

  const express = (await import('express')).default;
  const { lionRouter } = await import('../src/lion/routes.js');
  const app = express();
  app.use(express.json());
  const users = { 1: admin.user, 2: leitor.user, 3: aprovador.user, 4: atendente.user, 5: outra.user, 6: relatorios.user };
  const auth = (req, res, next) => { const u = users[req.get('x-user')]; if (!u) return res.status(401).json({ error: 'login' }); req.user = u; return next(); };
  app.use('/api/precificacao', px.precificacaoRouter({ auth }));
  app.use('/api/lion', lionRouter({ auth, sendText: async () => {}, recordOutgoing: () => {} }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api/precificacao`;
  lionBase = `http://127.0.0.1:${server.address().port}/api/lion`;
});
after(() => { server?.close(); });
const call = (user, url, opts = {}, b = base) => fetch(b + url, { ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, headers: { 'x-user': String(user), ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
const RULES = { target_margin_pct: 20, min_margin_pct: 10, expected_occupancy_pct: 50, weekly_discount_pct: 10, monthly_discount_pct: 20, occ_bands: [{ min: 85, pct: 10 }, { min: 50, max: 85, pct: 5 }, { max: 50, pct: -10 }] };
const daily = () => db.prepare('SELECT daily_cents FROM vehicle_categories WHERE id = ?').get(catId).daily_cents;

test('permissões: precos.ver e precos.aprovar só de pessoas (HUMAN_ONLY); Lion e atendente bloqueados', () => {
  for (const p of ['precos.ver', 'precos.aprovar']) {
    assert.ok(perms.PERMISSIONS[p], p);
    assert.ok(perms.HUMAN_ONLY.has(p), `${p} é HUMAN_ONLY`);
    assert.equal(perms.can(lion, p), false);
    assert.equal(perms.can(atendente, p), false);
    assert.equal(perms.can(admin, p), true);
  }
  assert.throws(() => px.overview(1, lion), { code: 'SEM_PERMISSAO' });
  assert.throws(() => px.overview(1, atendente), { code: 'SEM_PERMISSAO' });
  assert.throws(() => px.saveRules(1, leitor, catId, RULES), { code: 'SEM_PERMISSAO' });
  assert.throws(() => px.saveRules(1, lion, catId, RULES), { code: 'SEM_PERMISSAO' });
  assert.throws(() => px.createSeason(1, leitor, { name: 'X', start_date: '2026-01-01', end_date: '2026-01-02', pct: 5 }), { code: 'SEM_PERMISSAO' });
});

test('matemática: equilíbrio, piso nunca violado, teto, faixas de ocupação, duração, antecedência, sazonalidade', () => {
  assert.equal(px.breakEvenDaily(153000, 0.5), 10200); // 153.000 ÷ 15 dias
  assert.equal(px.breakEvenDaily(100000, 0), null);
  assert.equal(px.breakEvenDaily(0, 0.5), null);
  assert.equal(px.roundUp(11220), 11300);
  // faixas: min inclusivo, max exclusivo
  const bands = RULES.occ_bands;
  assert.equal(px.bandAdjust(bands, 90).pct, 10);
  assert.equal(px.bandAdjust(bands, 85).pct, 10);
  assert.equal(px.bandAdjust(bands, 84.9).pct, 5);
  assert.equal(px.bandAdjust(bands, 50).pct, 5);
  assert.equal(px.bandAdjust(bands, 49.9).pct, -10);
  assert.equal(px.bandAdjust(bands, null).pct, 0);
  // preço completo
  const p = px.computePrice({ breakEven: 10200, rules: RULES, occupancyPct: 50 });
  assert.equal(p.floor_cents, 11300);        // 10.200 × 1,10 → 11.220 → R$ 113
  assert.equal(p.base_cents, 12240);         // × 1,20
  assert.equal(p.daily_cents, 12900);        // × 1,05 = 12.852 → R$ 129
  assert.equal(p.weekly_cents, 81300);       // 129 × 7 × 0,9 = 812,70 → 813
  assert.equal(p.monthly_cents, 339000);     // 129 × 30 × 0,8 = 3.096 < piso × 30 = 3.390 → piso
  // piso vence ajuste negativo forte e o teto
  const low = px.computePrice({ breakEven: 10000, rules: { target_margin_pct: 5, min_margin_pct: 15, occ_bands: [{ max: 50, pct: -50 }] }, occupancyPct: 10 });
  assert.equal(low.daily_cents, 11500); assert.equal(low.limited, 'piso');
  const cap = px.computePrice({ breakEven: 10000, rules: { target_margin_pct: 50, min_margin_pct: 0, ceiling_cents: 13000 } });
  assert.equal(cap.daily_cents, 13000); assert.equal(cap.limited, 'teto');
  const capLow = px.computePrice({ breakEven: 10000, rules: { target_margin_pct: 50, min_margin_pct: 20, ceiling_cents: 11000 } });
  assert.equal(capLow.daily_cents, 12000); assert.equal(capLow.ceiling_below_floor, true);
  assert.equal(px.computePrice({ breakEven: null, rules: RULES }).ok, false);
  assert.equal(px.computePrice({ breakEven: 10000, rules: {} }).ok, false, 'sem margem alvo não sugere');
  // duração
  assert.deepEqual(px.priceForDays(p, 3), { tier: 'diária', total_cents: 38700, per_day_cents: 12900 });
  assert.equal(px.priceForDays(p, 7).tier, 'semanal');
  assert.equal(px.priceForDays(p, 30).total_cents, 339000);
  // antecedência
  const lead = [{ min_days: 30, pct: -5 }, { max_days: 2, pct: 8 }];
  assert.equal(px.leadAdjust(lead, 45).pct, -5);
  assert.equal(px.leadAdjust(lead, 1).pct, 8);
  assert.equal(px.leadAdjust(lead, 10).pct, 0);
  assert.equal(px.computePrice({ breakEven: 10200, rules: RULES, occupancyPct: 50, leadPct: 8 }).adjust_pct, 13);
  // sazonalidade: virada de ano (recorrente) e data fixa; categoria específica
  const ss = [{ id: 1, name: 'Fim de ano', start_date: '2026-12-20', end_date: '2027-01-10', recurring: 1, pct: 20, active: 1, category_id: null },
    { id: 2, name: 'Evento', start_date: '2026-06-10', end_date: '2026-06-12', recurring: 0, pct: 15, active: 1, category_id: catId }];
  assert.equal(px.seasonAdjust(ss, '2030-01-05', catId).pct, 20);
  assert.equal(px.seasonAdjust(ss, '2026-12-25', 999).pct, 20);
  assert.equal(px.seasonAdjust(ss, '2026-06-11', catId).pct, 15);
  assert.equal(px.seasonAdjust(ss, '2026-06-11', 999).pct, 0, 'temporada de outra categoria não vale');
  assert.equal(px.seasonAdjust(ss, '2027-06-11', catId).pct, 0, 'data fixa não repete');
  assert.equal(px.seasonAdjust(ss, '2026-07-01', catId).pct, 0);
});

test('regras: validação e gravação; não mudam o preço publicado', () => {
  assert.throws(() => px.saveRules(1, aprovador, catId, { target_margin_pct: 10, min_margin_pct: 20 }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => px.saveRules(1, aprovador, catId, { target_margin_pct: 10, occ_bands: [{ min: 80, max: 50, pct: 3 }] }), { code: 'VALOR_INVALIDO' });
  assert.throws(() => px.saveRules(1, aprovador, catId, { target_margin_pct: 10, occ_bands: [{ pct: 3 }] }), { code: 'VALOR_INVALIDO' });
  const r = px.saveRules(1, aprovador, catId, RULES);
  assert.equal(r.target_margin_pct, 20);
  assert.equal(r.occ_bands.length, 3);
  assert.equal(daily(), 15000, 'salvar regras não muda a diária');
  assert.equal(px.saveRules(1, aprovador, catId, { notes: 'ok' }).target_margin_pct, 20, 'campos não enviados ficam');
});

test('análise: custo por categoria vindo da Frota/rentabilidade, ocupação 30/90, equilíbrio e sugestão explicada', () => {
  const a = px.categoryDetail(1, leitor, catId);
  assert.equal(a.cost.source, 'frota');
  assert.equal(a.cost.vehicles, 2, 'só os carros desta empresa e desta categoria (Popular/popular)');
  assert.equal(a.cost.parts.find((p) => p.key === 'fixed_cents').cents, 150000);
  assert.equal(a.cost.parts.find((p) => p.key === 'maintenance_cents').cents, 3000); // 360 ÷ 360 dias-carro × 30
  assert.equal(a.cost.monthly_per_vehicle_cents, 153000);
  assert.equal(Math.round(a.occupancy.d30 * 100), 50);
  assert.equal(Math.round(a.occupancy.d90 * 100), 50);
  assert.equal(a.occupancy.expected, 0.5);
  assert.equal(a.price.break_even_cents, 10200);
  assert.equal(a.price.daily_cents, 12900);
  assert.equal(a.current.daily_cents, 15000);
  assert.equal(a.diff_cents, -2100);
  assert.equal(a.impact.rented_days_month, 30);           // 50% × 2 carros × 30 dias
  assert.equal(a.impact.month_cents, -63000);             // estimativa
  assert.equal(a.occupancy.monthly.length, 13);
  // depreciação informada entra no custo
  px.saveRules(1, aprovador, catId, { depreciation_monthly_cents: 30000 });
  const b = px.categoryDetail(1, leitor, catId);
  assert.equal(b.cost.monthly_per_vehicle_cents, 183000);
  assert.equal(b.price.break_even_cents, 12200);
  px.saveRules(1, aprovador, catId, { depreciation_monthly_cents: null });
  // sazonalidade cadastrada para hoje
  const s = px.createSeason(1, aprovador, { name: 'Alta', kind: 'temporada', start_date: isoAdd(-1), end_date: isoAdd(1), recurring: false, pct: 10, category_id: catId });
  const c = px.categoryDetail(1, leitor, catId);
  assert.equal(c.season.pct, 10);
  assert.equal(c.price.daily_cents, px.roundUp(12240 * 1.15));
  px.updateSeason(1, aprovador, s.id, { active: false }); // desativa, nunca apaga
  assert.equal(px.categoryDetail(1, leitor, catId).season.pct, 0);
  assert.equal(px.listSeasons(1, leitor, { all: true }).length, 1);
  // categoria sem regras e sem custo: não sugere, explica
  const e = px.categoryDetail(1, leitor, cat2Id);
  assert.equal(e.price.ok, false);
  // simulador não grava nada
  const sim = px.simulate(1, leitor, { category_id: catId, days: 7, lead_days: 0 });
  assert.equal(sim.period.tier, 'semanal');
  assert.equal(daily(), 15000);
});

test('sugestão: gerada como pendente e NUNCA aplicada sozinha; aceite humano atualiza a Tabela e o histórico; cotação já feita mantém o preço', () => {
  // pedido de reserva feito ANTES do aceite
  const modelId = catalog.saveModel(1, null, { category_id: catId, brand: 'Fiat', model: 'Mobi', units: 1 });
  catalog.saveKmPrices(1, catId, 0, { 100: 2000 });
  const start = nowS() + 10 * 86400;
  const req = resv.createRequest(1, admin, { model_id: modelId, km_package: '100', start_at: start, end_at: start + 3 * 86400, customer_name: 'Cliente Antigo' });
  const quoteBefore = db.prepare('SELECT total_cents, quote_json FROM reservation_requests WHERE id = ?').get(req.id);

  const g = px.generateSuggestions(1, leitor, {});
  assert.equal(g.created.length, 1);
  assert.equal(daily(), 15000, 'gerar sugestão não muda o preço');
  const again = px.generateSuggestions(1, leitor, {});
  assert.equal(again.created.length, 0); assert.equal(again.kept.length, 1, 'mesma sugestão não duplica');
  const sid = g.created[0];
  const s = px.getSuggestion(1, leitor, sid);
  assert.equal(s.status, 'pendente');
  assert.equal(s.suggested_daily_cents, 12900);
  assert.equal(s.breakdown.cost.monthly_per_vehicle_cents, 153000);

  assert.throws(() => px.acceptSuggestion(1, lion, sid, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => px.acceptSuggestion(1, leitor, sid, {}), { code: 'SEM_PERMISSAO' });
  assert.throws(() => px.acceptSuggestion(1, aprovador, sid, { expected_cents: 99 }), { code: 'VALOR_DIVERGENTE' });
  assert.equal(daily(), 15000);
  const r = px.acceptSuggestion(1, aprovador, sid, { reason: 'Custo caiu', apply_models: true });
  assert.equal(r.old_cents, 15000); assert.equal(r.new_cents, 12900); assert.equal(r.models, 1);
  assert.equal(daily(), 12900, 'diária gravada na Tabela de preços (saveCategory)');
  const m = db.prepare('SELECT weekly_cents, monthly_cents, daily_cents FROM vehicle_models WHERE id = ?').get(modelId);
  assert.equal(m.weekly_cents, 81300); assert.equal(m.monthly_cents, 339000); assert.equal(m.daily_cents, null, 'diária do veículo não é inventada');
  const h = px.history(1, leitor, { category_id: catId });
  const hd = h.find((x) => x.field === 'daily_cents');
  assert.equal(hd.old_cents, 15000); assert.equal(hd.new_cents, 12900); assert.equal(hd.origin, 'sugestao'); assert.equal(hd.user_id, 3); assert.equal(hd.reason, 'Custo caiu');
  assert.equal(h.filter((x) => x.model_id === modelId).length, 2);
  assert.equal(px.getSuggestion(1, leitor, sid).status, 'aceita');
  assert.throws(() => px.acceptSuggestion(1, aprovador, sid, {}), { code: 'SUGESTAO_NAO_PENDENTE' });
  const quoteAfter = db.prepare('SELECT total_cents, quote_json FROM reservation_requests WHERE id = ?').get(req.id);
  assert.deepEqual(quoteAfter, quoteBefore, 'pedido já feito mantém o preço');
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'precificacao.sugestao_aceita'").get());
});

test('sugestão: preço mudou depois → recusa aceitar; rejeitar exige motivo; ignorar guarda', () => {
  px.saveRules(1, aprovador, catId, { target_margin_pct: 40 });
  const g = px.generateSuggestions(1, aprovador, { category_id: catId });
  assert.equal(g.created.length, 1);
  catalog.saveCategory(1, catId, { daily_cents: 14000 }); // alguém mexeu na Tabela de preços
  assert.throws(() => px.acceptSuggestion(1, aprovador, g.created[0], {}), { code: 'PRECO_MUDOU' });
  const g2 = px.generateSuggestions(1, aprovador, { category_id: catId });
  assert.equal(px.getSuggestion(1, leitor, g.created[0]).status, 'substituida');
  assert.throws(() => px.rejectSuggestion(1, aprovador, g2.created[0], {}), { code: 'MOTIVO_OBRIGATORIO' });
  assert.throws(() => px.rejectSuggestion(1, leitor, g2.created[0], { reason: 'x' }), { code: 'SEM_PERMISSAO' });
  px.rejectSuggestion(1, aprovador, g2.created[0], { reason: 'Concorrência local' });
  assert.equal(px.getSuggestion(1, leitor, g2.created[0]).status, 'rejeitada');
  assert.equal(daily(), 14000, 'rejeitar não muda preço');
  const g3 = px.generateSuggestions(1, aprovador, { category_id: catId });
  px.rejectSuggestion(1, aprovador, g3.created[0], { ignore: true });
  assert.equal(px.getSuggestion(1, leitor, g3.created[0]).status, 'ignorada');
  assert.equal(px.listSuggestions(1, leitor, {}).length >= 4, true, 'nada é apagado');
});

test('isolamento entre empresas', () => {
  const sid = px.listSuggestions(1, leitor, {})[0].id;
  assert.throws(() => px.categoryDetail(2, outra, catId), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => px.acceptSuggestion(2, outra, sid, {}), { code: 'NAO_ENCONTRADO' });
  assert.throws(() => px.saveRules(2, outra, catId, RULES), { code: 'NAO_ENCONTRADO' });
  assert.equal(px.listSuggestions(2, outra, {}).length, 0);
  assert.equal(px.history(2, outra, {}).length, 0);
  const o = px.overview(2, outra);
  assert.ok(o.list.every((a) => a.cost.vehicles <= 1));
  const pop2 = o.list.find((a) => a.category.code === 'popular');
  assert.equal(pop2.cost.parts.find((p) => p.key === 'fixed_cents').cents, 999900, 'custo da outra empresa não se mistura');
});

test('Painel, relatório do hub e histórico da edição manual', () => {
  catalog.saveCategory(1, catId, { daily_cents: 9000 }); // abaixo do piso (11.300)
  const o = dash.dashboard(1, { period: '30d' }).operacao.precificacao;
  assert.ok(o);
  assert.equal(o.abaixo_piso, 1);
  assert.ok(o.categorias_abaixo_piso.includes('Popular'));
  assert.equal(typeof o.sugestoes_pendentes, 'number');
  const rep = orc.runReport(1, relatorios, 'precificacao', {});
  assert.ok(rep.rows.find((r) => r[0] === 'Popular'));
  assert.ok(orc.listReports(1, relatorios).some((r) => r.key === 'precificacao'));
  assert.throws(() => orc.runReport(1, U(7, 'agent', 1, '["relatorios.ver"]'), 'precificacao', {}), { code: 'SEM_PERMISSAO' });
  px.recordManualChange(1, 1, catId, 9000, 9500);
  assert.equal(px.history(1, admin, { category_id: catId })[0].origin, 'manual');
});

test('rotas: permissões, aceite pela API e histórico da Tabela de preços', async () => {
  assert.equal((await call(2, '/visao')).status, 200);
  assert.equal((await call(4, '/visao')).status, 403);
  assert.equal((await call(2, `/regras/${catId}`, { method: 'PUT', body: RULES })).status, 403);
  assert.equal((await call(3, `/regras/${catId}`, { method: 'PUT', body: RULES })).status, 200);
  const det = await (await call(2, `/categorias/${catId}`)).json();
  assert.equal(det.category.id, catId);
  assert.equal((await call(5, `/categorias/${catId}`)).status, 404);
  const g = await (await call(2, '/sugestoes/gerar', { method: 'POST', body: { category_id: catId } })).json();
  const sid = g.created[0] || g.kept[0];
  assert.ok(sid);
  assert.equal((await call(2, `/sugestoes/${sid}/aceitar`, { method: 'POST', body: {} })).status, 403);
  assert.equal((await call(4, `/sugestoes/${sid}/aceitar`, { method: 'POST', body: {} })).status, 403);
  const ok = await call(1, `/sugestoes/${sid}/aceitar`, { method: 'POST', body: { reason: 'API' } });
  assert.equal(ok.status, 200);
  assert.equal(daily(), 12900);
  assert.equal((await call(1, `/sugestoes/${sid}/aceitar`, { method: 'POST', body: {} })).status, 409);
  const sim = await (await call(2, '/simular', { method: 'POST', body: { category_id: catId, days: 30 } })).json();
  assert.equal(sim.period.tier, 'mensal');
  // edição manual pela Tabela de preços (rota de sempre) entra no histórico
  assert.equal((await call(1, `/categories/${catId}`, { method: 'PUT', body: { daily_cents: 13500 } }, lionBase)).status, 200);
  const hist = await (await call(2, `/historico?category_id=${catId}`)).json();
  assert.equal(hist.list[0].origin, 'manual');
  assert.equal(hist.list[0].old_cents, 12900); assert.equal(hist.list[0].new_cents, 13500);
  assert.equal((await call(2, '/temporadas', { method: 'POST', body: { name: 'X', start_date: '2026-07-01', end_date: '2026-07-31', pct: 5 } })).status, 403);
  assert.equal((await call(3, '/temporadas', { method: 'POST', body: { name: 'Julho', start_date: '2026-07-01', end_date: '2026-07-31', pct: 5 } })).status, 200);
});
