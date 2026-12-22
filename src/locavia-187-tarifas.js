// ---------------------------------------------------------------------------
// Frente 187 (bloco E, item 15) — VÁRIAS TARIFAS DE BALCÃO NOMEADAS (manual 12 do LOCAVIA):
// cada tarifa tem nome, canal de venda (o mesmo canal do vendedor, item 4), "km livre incluído", vigência e ativa/inativa,
// e a sua própria diária por categoria ou por modelo.
//
// É ADITIVO:
//  - a tabela de preços de sempre (Precificação) continua sendo a TARIFA PADRÃO; nenhum preço existente muda;
//  - a tarifa nomeada só entra quando uma PESSOA a escolhe na cotação (o Lion e o site nunca escolhem);
//  - a Tarifa Acordo do cliente (frente 169) continua com precedência: com acordo, a tarifa escolhida é ignorada;
//  - a tarifa por calendário (frente 183) e a temporada continuam somando por cima da diária da tarifa escolhida;
//  - desconto progressivo, proteção e taxas seguem o motor de sempre (src/lion/pricing.js);
//  - a tarifa semanal/mensal do modelo NÃO se aplica com tarifa nomeada (o preço é o da tarifa escolhida);
//  - "km livre incluído": a quilometragem sai a R$ 0 e sem franquia (está dentro da diária da tarifa);
//  - tarifa sem preço para o veículo cotado: vale a tabela padrão e a cotação não leva o nome da tarifa.
// Quem cadastra: precos.gerenciar (pessoa). Quem escolhe: quem cria reserva, dentro do seu canal de venda
// (tarifa "todos os canais" vale para todos; administrador e quem gerencia preços escolhem qualquer uma).
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, can } from './core/permissions.js';
import { notFound } from './core/escopo.js';
import { counterTariffHooks } from './lion/catalog.js';
import { tariffInputHooks } from './lion/reservations.js';
import { EXTRA, now, fail, txt, longTxt, truthy, person, uid, who, isAdmin, dateOrNull, cents, today } from './locavia-187.js';

migration('187_e_tarifas_balcao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS lv187_tariffs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL,
    name TEXT NOT NULL, channel_id INTEGER,          -- canal de venda (lv186_lookups 'canal_venda'); vazio = todos os canais
    km_livre INTEGER NOT NULL DEFAULT 0,             -- 1 = quilometragem livre incluída na diária
    valid_from TEXT, valid_to TEXT, active INTEGER NOT NULL DEFAULT 1, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_lv187_tariffs_name ON lv187_tariffs(company_id, lower(name));
  CREATE TABLE IF NOT EXISTS lv187_tariff_prices (
    tariff_id INTEGER NOT NULL, company_id INTEGER NOT NULL, category_id INTEGER NOT NULL, model_id INTEGER NOT NULL DEFAULT 0, -- 0 = a categoria toda
    daily_cents INTEGER,                              -- vazio = sem preço nesta tarifa (vale a tabela padrão)
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    PRIMARY KEY (tariff_id, category_id, model_id)
  );`);
});

const manager = (a) => { person(a); requirePerm(a, 'precos.gerenciar', 'Sem permissão: cadastrar tarifas (precisa gerenciar preços)'); };
const row = (cid, id) => { const t = db.prepare('SELECT * FROM lv187_tariffs WHERE id = ? AND company_id = ?').get(Number(id), cid); if (!t) throw notFound(); return t; };
const channelName = (id) => (id ? db.prepare('SELECT name FROM lv186_lookups WHERE id = ?').pluck().get(id) ?? null : null);
const view = (t) => ({ id: t.id, name: t.name, channel_id: t.channel_id, channel_name: channelName(t.channel_id) || 'Todos os canais', km_livre: !!t.km_livre, valid_from: t.valid_from, valid_to: t.valid_to, active: !!t.active, notes: t.notes,
  prices: db.prepare('SELECT COUNT(*) FROM lv187_tariff_prices WHERE tariff_id = ? AND daily_cents IS NOT NULL').pluck().get(t.id) });
const inForce = (t, day) => !!t.active && (!t.valid_from || t.valid_from <= day) && (!t.valid_to || t.valid_to >= day);
const sellerChannel = (cid, userId) => db.prepare('SELECT channel_id FROM lv187_sellers WHERE user_id = ? AND company_id = ?').pluck().get(userId, cid) ?? null;
/** Pode ESTE usuário escolher ESTA tarifa? (canal do vendedor = canal da tarifa, ou tarifa de todos os canais) */
const mayUse = (cid, actor, t) => !t.channel_id || isAdmin(actor) || can(actor, 'precos.gerenciar') || sellerChannel(cid, actor.user.id) === t.channel_id;

/** Cadastro completo (quem gerencia preços): todas as tarifas, ativas e inativas, e a lista de canais. */
export function tariffs(cid, actor) {
  manager(actor);
  return { list: db.prepare('SELECT * FROM lv187_tariffs WHERE company_id = ? ORDER BY active DESC, name').all(cid).map(view),
    channels: db.prepare("SELECT id, name, active FROM lv186_lookups WHERE company_id = ? AND kind = 'canal_venda' ORDER BY name").all(cid),
    note: 'A tabela de preços da Precificação continua sendo a tarifa padrão. A Tarifa Acordo do cliente tem precedência sobre qualquer tarifa daqui.' };
}
/** Tarifas que ESTA pessoa pode escolher hoje numa cotação (ativas, na vigência e do canal dela). */
export function availableTariffs(cid, actor) {
  person(actor); requirePerm(actor, 'reservas.criar');
  const day = today();
  return db.prepare('SELECT * FROM lv187_tariffs WHERE company_id = ? AND active = 1 ORDER BY name').all(cid).filter((t) => inForce(t, day) && mayUse(cid, actor, t))
    .map((t) => ({ id: t.id, name: t.name, km_livre: !!t.km_livre, channel_name: channelName(t.channel_id) || 'Todos os canais' }));
}
export function saveTariff(cid, actor, id, b = {}) {
  manager(actor);
  const cur = id ? row(cid, id) : null;
  const name = b.name === undefined && cur ? cur.name : txt(b.name, 80);
  if (!name) throw fail('SEM_NOME', 'Dê um nome à tarifa (ex.: Balcão, Corporativa, Site)');
  let channel = cur?.channel_id ?? null;
  if (b.channel_id !== undefined) {
    channel = null;
    if (b.channel_id) {
      const c = db.prepare("SELECT id, active FROM lv186_lookups WHERE id = ? AND company_id = ? AND kind = 'canal_venda'").get(Number(b.channel_id), cid);
      if (!c || (!c.active && c.id !== cur?.channel_id)) throw fail('OPCAO_INVALIDA', 'Canal de venda inválido ou desativado (cadastre na aba Tabelas)');
      channel = c.id;
    }
  }
  const from = b.valid_from === undefined && cur ? cur.valid_from : dateOrNull(b.valid_from, 'Vigência (início)');
  const to = b.valid_to === undefined && cur ? cur.valid_to : dateOrNull(b.valid_to, 'Vigência (fim)');
  if (from && to && to < from) throw fail('PERIODO_INVALIDO', 'O fim da vigência é anterior ao início');
  const km = b.km_livre === undefined && cur ? cur.km_livre : (truthy(b.km_livre) ? 1 : 0);
  const active = b.active === undefined ? (cur?.active ?? 1) : (truthy(b.active) ? 1 : 0);
  const notes = b.notes === undefined && cur ? cur.notes : longTxt(b.notes, 500);
  if (db.prepare('SELECT 1 FROM lv187_tariffs WHERE company_id = ? AND lower(name) = lower(?) AND id <> ?').get(cid, name, cur?.id ?? 0)) throw fail('JA_EXISTE', 'Já existe uma tarifa com este nome', 409);
  const t = now();
  let tid = cur?.id;
  if (cur) db.prepare('UPDATE lv187_tariffs SET name = ?, channel_id = ?, km_livre = ?, valid_from = ?, valid_to = ?, active = ?, notes = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(name, channel, km, from, to, active, notes, uid(actor), t, cur.id);
  else {
    if (db.prepare('SELECT COUNT(*) FROM lv187_tariffs WHERE company_id = ?').pluck().get(cid) >= 100) throw fail('MUITAS', 'Limite de 100 tarifas: desative ou reaproveite uma existente');
    tid = Number(db.prepare('INSERT INTO lv187_tariffs (company_id, name, channel_id, km_livre, valid_from, valid_to, active, notes, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(cid, name, channel, km, from, to, active, notes, uid(actor), t, uid(actor), t).lastInsertRowid);
  }
  audit(cid, who(actor), cur ? 'precos.tarifa_alterada' : 'precos.tarifa_criada', 'lv187_tariff', tid, { nome: name, canal: channelName(channel), km_livre: !!km, ativa: !!active, vigencia: [from, to] });
  return tariffDetail(cid, actor, tid);
}
/** Tarifa com a grade de preços: cada categoria e cada modelo, com a diária padrão ao lado para comparar. */
export function tariffDetail(cid, actor, id) {
  manager(actor);
  const t = row(cid, id);
  const price = new Map(db.prepare('SELECT category_id, model_id, daily_cents FROM lv187_tariff_prices WHERE tariff_id = ?').all(t.id).map((p) => [`${p.category_id}:${p.model_id}`, p.daily_cents]));
  const cats = db.prepare('SELECT id, name, daily_cents, active FROM vehicle_categories WHERE company_id = ? ORDER BY name').all(cid);
  const models = db.prepare('SELECT id, category_id, brand, model, year, daily_cents, active FROM vehicle_models WHERE company_id = ? ORDER BY brand, model').all(cid);
  return { ...view(t), categories: cats.map((c) => ({ id: c.id, name: c.name, active: !!c.active, standard_cents: c.daily_cents, daily_cents: price.get(`${c.id}:0`) ?? null,
    models: models.filter((m) => m.category_id === c.id).map((m) => ({ id: m.id, name: [m.brand, m.model, m.year].filter(Boolean).join(' '), active: !!m.active, standard_cents: m.daily_cents || c.daily_cents, daily_cents: price.get(`${c.id}:${m.id}`) ?? null })) })) };
}
/** b.prices = [{ category_id, model_id (0 ou vazio = categoria toda), daily: 'valor' | '' }]. Vazio tira o preço (volta à tabela padrão). */
export function setTariffPrices(cid, actor, id, b = {}) {
  manager(actor);
  const t = row(cid, id);
  const list = Array.isArray(b.prices) ? b.prices.slice(0, 2000) : [];
  if (!list.length) throw fail('SEM_PRECOS', 'Informe ao menos um preço');
  const up = db.prepare('INSERT INTO lv187_tariff_prices (tariff_id, company_id, category_id, model_id, daily_cents, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tariff_id, category_id, model_id) DO UPDATE SET daily_cents = excluded.daily_cents, updated_by = excluded.updated_by, updated_at = excluded.updated_at');
  const changes = [];
  db.transaction(() => {
    for (const p of list) {
      const cat = db.prepare('SELECT id, name FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(p.category_id), cid);
      if (!cat) throw fail('CATEGORIA_INVALIDA', 'Categoria que não existe');
      const mid = Number(p.model_id) || 0;
      if (mid && !db.prepare('SELECT 1 FROM vehicle_models WHERE id = ? AND company_id = ? AND category_id = ?').get(mid, cid, cat.id)) throw fail('MODELO_INVALIDO', `Modelo que não é da categoria ${cat.name}`);
      const c = cents(p.daily, 'Diária');
      if (c === 0) throw fail('VALOR_INVALIDO', 'A diária da tarifa precisa ser maior que zero (deixe vazio para valer a tabela padrão)');
      const before = db.prepare('SELECT daily_cents FROM lv187_tariff_prices WHERE tariff_id = ? AND category_id = ? AND model_id = ?').pluck().get(t.id, cat.id, mid) ?? null;
      if (before === c) continue;
      up.run(t.id, cid, cat.id, mid, c, uid(actor), now());
      changes.push({ categoria: cat.name, modelo: mid || null, de: before, para: c });
    }
    if (changes.length) audit(cid, who(actor), 'precos.tarifa_precos', 'lv187_tariff', t.id, { tarifa: t.name, alteracoes: changes.slice(0, 100) });
  })();
  return tariffDetail(cid, actor, t.id);
}

// ---- ganchos do motor (registrados uma vez) --------------------------------------------------------------------
// 1) quem pode escolher: só PESSOA; Lion, site e rotinas nunca levam tarifa nova. A tarifa já gravada no pedido é mantida.
tariffInputHooks.push((b, actor, kept) => {
  const id = Number(b?.tariff_id);
  if (!(id > 0)) return null;
  if (kept && id === Number(kept)) return id;               // já estava no pedido (escolhida antes por uma pessoa)
  if (actor?.type !== 'user' || !actor.user) return null;    // Lion / site / rotina: ignora
  const cid = companyOf(actor.user);
  const t = db.prepare('SELECT * FROM lv187_tariffs WHERE id = ? AND company_id = ?').get(id, cid);
  if (!t) throw fail('TARIFA_INVALIDA', 'Tarifa não encontrada', 404);
  if (!inForce(t, today())) throw fail('TARIFA_INATIVA', `A tarifa "${t.name}" está desativada ou fora da vigência`, 409);
  if (!mayUse(cid, actor, t)) throw fail('TARIFA_DE_OUTRO_CANAL', `A tarifa "${t.name}" é do canal ${channelName(t.channel_id)}: peça ao administrador o seu canal de venda`, 403);
  return id;
});
// 2) preço da tarifa escolhida para o veículo cotado: o do modelo, senão o da categoria; sem preço = tabela padrão.
counterTariffHooks.push((companyId, { input, model }) => {
  const t = db.prepare('SELECT * FROM lv187_tariffs WHERE id = ? AND company_id = ?').get(Number(input.tariff_id), companyId);
  if (!t) return null;
  const rows = db.prepare('SELECT model_id, daily_cents FROM lv187_tariff_prices WHERE tariff_id = ? AND category_id = ? AND model_id IN (0, ?) AND daily_cents IS NOT NULL').all(t.id, model.category_id, model.id);
  const daily = rows.find((r) => r.model_id === model.id)?.daily_cents ?? rows.find((r) => r.model_id === 0)?.daily_cents ?? null;
  if (!(daily > 0)) return null;
  return { dailyCents: daily, kmLivre: !!t.km_livre, tariff: { id: t.id, name: t.name, channel: channelName(t.channel_id), km_livre: !!t.km_livre, daily_cents: daily, standard_daily_cents: model.daily_cents || null } };
});

EXTRA.routes.push(({ r, auth, wrap, A, body }) => {
  r.get('/tarifas', auth, wrap((req) => tariffs(...A(req))));
  r.get('/tarifas/disponiveis', auth, wrap((req) => availableTariffs(...A(req))));
  r.post('/tarifas', auth, wrap((req) => saveTariff(...A(req), null, body(req))));
  r.get('/tarifas/:id', auth, wrap((req) => tariffDetail(...A(req), req.params.id)));
  r.put('/tarifas/:id', auth, wrap((req) => saveTariff(...A(req), req.params.id, body(req))));
  r.put('/tarifas/:id/precos', auth, wrap((req) => setTariffPrices(...A(req), req.params.id, body(req))));
});
