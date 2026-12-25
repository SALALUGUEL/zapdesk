// ---------------------------------------------------------------------------
// Precificação inteligente (Missão M18).
//  O SISTEMA SÓ SUGERE. Nenhum preço publicado muda sozinho: a sugestão fica "pendente" até uma PESSOA com
//  precos.aprovar aceitar; aí a diária da categoria é gravada pela MESMA função da Tabela de preços
//  (saveCategory, src/lion/catalog.js) e o histórico guarda antes → depois, quem, quando e o motivo. Cotações e
//  pedidos já feitos guardam o próprio preço (quote_json) e não mudam. O Lion (IA) não vê nem aprova.
//
//  CUSTO por categoria: carros da 🚗 Frota ligados à categoria comercial pelo campo "categoria" do carro
//    (código, nome ou apelidos configurados, sem diferença de maiúsculas/acentos). Custo mensal por carro =
//    custos da rentabilidade (manutenção, peças do estoque, combustível pago pela empresa, pedágios, multas não
//    cobradas, pagamentos a fornecedores com a placa, o custo fixo mensal — parcela, rastreador e outros — e, 149, o
//    seguro e o IPVA/licenciamento dos documentos do carro rateados pela vigência) ÷ dias
//    na frota × 30, mais a depreciação mensal por carro informada pela empresa. Sem carro na Frota, usa o
//    "custo mensal" dos veículos da Tabela de preços (média pelas unidades).
//  PONTO DE EQUILÍBRIO (diária) = custo mensal por carro ÷ dias locados esperados no mês (30 × ocupação
//    esperada; se a empresa não informar, a ocupação real dos últimos 90 dias).
//  PISO = equilíbrio × (1 + margem mínima). A sugestão NUNCA fica abaixo do piso (nem a semanal/mensal por dia).
//  SUGERIDA = equilíbrio × (1 + margem alvo) × (1 + ajustes), ajustes = faixa de ocupação + sazonalidade
//    (temporadas/feriados/datas cadastradas) [+ antecedência, só no simulador]; limitada ao teto (o piso vence o
//    teto). Semanal/mensal = diária × 7/30 com o desconto da faixa de duração. Arredonda para cima em R$ 1.
//  OCUPAÇÃO: dias locados ÷ dias na frota (30 e 90 dias, mês a mês nos últimos 12 meses; o mesmo mês do ano
//    passado quando houver dados) e ocupação FUTURA dos próximos 30 dias pelos pedidos confirmados/aprovados.
//  IMPACTO: dias locados por mês na ocupação atual × (sugerida − atual). É uma ESTIMATIVA (supõe a mesma
//    ocupação com o preço novo). Não há preço de concorrente: comparação com o mercado depende de fonte externa.
// Documentação: docs/PRECIFICACAO.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { saveCategory, saveModel } from './lion/catalog.js';
import { categoryCapacity } from './lion/reservations.js';
import { profitability } from './frota/rentabilidade.js';
import { REPORTS } from './orcamento.js';
import './frota/combustivel.js';
import { checkAlcada, registrarReprovacao } from './alcadas.js'; // 067: alçadas de aprovação (sem regra = como antes)

migration('056_precificacao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS price_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,               -- vehicle_categories (Tabela de preços)
    target_margin_pct REAL,                     -- margem alvo sobre o ponto de equilíbrio
    min_margin_pct REAL NOT NULL DEFAULT 0,     -- piso = equilíbrio × (1 + margem mínima)
    ceiling_cents INTEGER,                      -- teto da diária (opcional)
    expected_occupancy_pct REAL,                -- ocupação esperada para o equilíbrio (vazio = real dos últimos 90 dias)
    depreciation_monthly_cents INTEGER,         -- depreciação mensal POR CARRO informada pela empresa
    cost_window_days INTEGER NOT NULL DEFAULT 180, -- janela do custo (90, 180 ou 365 dias)
    occupancy_basis TEXT NOT NULL DEFAULT '30d',   -- ocupação das faixas: 30d | 90d | futura
    occ_bands_json TEXT NOT NULL DEFAULT '[]',     -- [{ min, max, pct }] (ocupação em %)
    lead_rules_json TEXT NOT NULL DEFAULT '[]',    -- [{ min_days, max_days, pct }] (antecedência em dias)
    weekly_discount_pct REAL NOT NULL DEFAULT 0,   -- desconto da tarifa semanal (7 dias)
    monthly_discount_pct REAL NOT NULL DEFAULT 0,  -- desconto da tarifa mensal (30 dias)
    fleet_aliases TEXT,                         -- outros nomes da categoria no cadastro da Frota (separados por vírgula)
    notes TEXT,
    created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, category_id)
  );
  CREATE TABLE IF NOT EXISTS price_seasons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    category_id INTEGER,                        -- vazio = todas as categorias
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'temporada',     -- temporada | feriado | evento
    start_date TEXT NOT NULL, end_date TEXT NOT NULL,
    recurring INTEGER NOT NULL DEFAULT 1,       -- 1 = repete todo ano (compara dia/mês)
    pct REAL NOT NULL,                          -- ajuste em % (negativo = baixa temporada)
    active INTEGER NOT NULL DEFAULT 1,          -- desativada (nunca apagada)
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_price_seasons ON price_seasons(company_id, active);
  CREATE TABLE IF NOT EXISTS price_suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',    -- pendente | aceita | rejeitada | ignorada | substituida
    reference_date TEXT NOT NULL,
    current_daily_cents INTEGER,                -- diária publicada quando a sugestão foi calculada
    suggested_daily_cents INTEGER NOT NULL,
    suggested_weekly_cents INTEGER, suggested_monthly_cents INTEGER,
    break_even_cents INTEGER, floor_cents INTEGER, ceiling_cents INTEGER,
    impact_month_cents INTEGER,                 -- estimativa de impacto na receita do mês
    breakdown_json TEXT NOT NULL,               -- explicação (custo, margem, ocupação, sazonalidade)
    created_by INTEGER, created_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER, decision_reason TEXT, applied_cents INTEGER, applied_models INTEGER,
    superseded_by INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_price_sugg ON price_suggestions(company_id, status, category_id);
  CREATE TABLE IF NOT EXISTS price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    model_id INTEGER,                           -- preenchido quando a mudança é no veículo (semanal/mensal de referência)
    field TEXT NOT NULL,                        -- daily_cents | weekly_cents | monthly_cents
    old_cents INTEGER, new_cents INTEGER,
    origin TEXT NOT NULL,                       -- sugestao | manual
    suggestion_id INTEGER,
    reason TEXT,
    user_id INTEGER, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_price_hist ON price_history(company_id, category_id, at);`);
});

export const SUG_STATUS = { pendente: 'Pendente', aceita: 'Aceita', rejeitada: 'Rejeitada', ignorada: 'Ignorada', substituida: 'Substituída' };
export const SEASON_KINDS = { temporada: 'Temporada', feriado: 'Feriado', evento: 'Evento / data especial' };
export const BASIS = { '30d': 'Últimos 30 dias', '90d': 'Últimos 90 dias', futura: 'Próximos 30 dias (pedidos confirmados)' };
const WINDOWS = [90, 180, 365];

const now = () => Math.floor(Date.now() / 1000);
export const today = (t = now()) => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const parseJson = (s, dflt) => { try { const v = JSON.parse(s); return v ?? dflt; } catch { return dflt; } };

// ========================================================================== MATEMÁTICA (pura, testada)
/** Arredonda para cima no passo (padrão R$ 1,00 = 100 centavos). */
export const roundUp = (c, step = 100) => (c == null ? null : Math.ceil(Math.round(c) / step) * step);

/** Diária de equilíbrio: custo mensal por carro ÷ (30 × ocupação esperada). null se faltar dado. */
export function breakEvenDaily(monthlyCostCents, occupancy) {
  const rented = 30 * Number(occupancy);
  if (!(monthlyCostCents > 0) || !(rented > 0)) return null;
  return Math.ceil(monthlyCostCents / rented);
}

/** Faixa de ocupação (em %): a primeira que bate (min inclusivo, max exclusivo). */
export function bandAdjust(bands, occPct) {
  if (occPct == null || !Array.isArray(bands)) return { pct: 0, band: null };
  for (const b of bands) {
    if ((b.min == null || occPct >= b.min) && (b.max == null || occPct < b.max)) return { pct: Number(b.pct) || 0, band: b };
  }
  return { pct: 0, band: null };
}

/** A data cai na temporada? Com "repete todo ano" compara só dia/mês (aceita virada de ano: 20/12 → 10/01). */
export function seasonHits(season, iso) {
  if (!season.active && season.active !== undefined) return false;
  if (!season.recurring) return iso >= season.start_date && iso <= season.end_date;
  const md = iso.slice(5), a = season.start_date.slice(5), b = season.end_date.slice(5);
  return a <= b ? md >= a && md <= b : md >= a || md <= b;
}
/** Soma dos ajustes de sazonalidade que valem na data para a categoria. */
export function seasonAdjust(seasons, iso, categoryId) {
  const hits = (seasons || []).filter((s) => (s.category_id == null || Number(s.category_id) === Number(categoryId)) && seasonHits(s, iso));
  return { pct: hits.reduce((sum, s) => sum + (Number(s.pct) || 0), 0), hits };
}

/** Antecedência (dias entre o pedido e a retirada): a primeira regra que bate. */
export function leadAdjust(rules, leadDays) {
  if (leadDays == null || !Array.isArray(rules)) return { pct: 0, rule: null };
  for (const r of rules) {
    if ((r.min_days == null || leadDays >= r.min_days) && (r.max_days == null || leadDays <= r.max_days)) return { pct: Number(r.pct) || 0, rule: r };
  }
  return { pct: 0, rule: null };
}

/**
 * Preço sugerido. Nunca abaixo do piso (equilíbrio × (1 + margem mínima)); limitado ao teto, mas o piso vence.
 * Semanal e mensal: diária × 7 / × 30 com o desconto da duração, sem que o valor por dia fique abaixo do piso.
 */
export function computePrice({ breakEven, rules, occupancyPct = null, seasonPct = 0, leadPct = 0 }) {
  const r = rules || {};
  if (!(breakEven > 0)) return { ok: false, reason: 'Sem custo ou sem ocupação esperada: não dá para calcular o ponto de equilíbrio.' };
  if (r.target_margin_pct == null || r.target_margin_pct === '') return { ok: false, reason: 'Informe a margem alvo da categoria (Regras).' };
  const target = Number(r.target_margin_pct), min = Number(r.min_margin_pct || 0);
  const floor = roundUp(breakEven * (1 + min / 100));
  const base = breakEven * (1 + target / 100);
  const occ = bandAdjust(r.occ_bands, occupancyPct);
  const adjPct = occ.pct + (Number(seasonPct) || 0) + (Number(leadPct) || 0);
  const raw = base * (1 + adjPct / 100);
  let daily = roundUp(raw), limited = null;
  const ceiling = r.ceiling_cents > 0 ? Number(r.ceiling_cents) : null;
  if (ceiling && daily > ceiling) { daily = ceiling; limited = 'teto'; }
  if (daily < floor) { daily = floor; limited = 'piso'; }
  const per = (days, pct) => Math.max(roundUp(daily * days * (1 - (Number(pct) || 0) / 100)), floor * days);
  return {
    ok: true, break_even_cents: breakEven, floor_cents: floor, ceiling_cents: ceiling, base_cents: Math.round(base),
    occupancy_pct: occ.pct, occupancy_band: occ.band, season_pct: Number(seasonPct) || 0, lead_pct: Number(leadPct) || 0, adjust_pct: adjPct,
    raw_cents: Math.round(raw), daily_cents: daily, weekly_cents: per(7, r.weekly_discount_pct), monthly_cents: per(30, r.monthly_discount_pct),
    limited, ceiling_below_floor: !!(ceiling && ceiling < floor),
  };
}

/** Preço de um período de N diárias pela regra de duração (≥ 30: mensal; ≥ 7: semanal; senão diária). */
export function priceForDays(p, days) {
  const n = Math.max(1, Math.round(Number(days) || 1));
  if (n >= 30) return { tier: 'mensal', total_cents: Math.round(p.monthly_cents / 30 * n), per_day_cents: Math.round(p.monthly_cents / 30) };
  if (n >= 7) return { tier: 'semanal', total_cents: Math.round(p.weekly_cents / 7 * n), per_day_cents: Math.round(p.weekly_cents / 7) };
  return { tier: 'diária', total_cents: p.daily_cents * n, per_day_cents: p.daily_cents };
}

// ========================================================================== PERMISSÕES
function human(actor) {
  if (actor?.type !== 'user' || !actor.user) throw new PermissionError('Só pessoas da equipe (o Lion e automações não mexem em preços)');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!can(actor, 'precos.ver') && !can(actor, 'precos.aprovar')) throw new PermissionError('Sem permissão: ver a Precificação (precisa de "Precificação: ver")');
  return u;
}
function approver(actor) {
  const u = human(actor);
  requirePerm(actor, 'precos.aprovar', 'Sem permissão: só quem tem "Aprova preços" altera regras e aceita sugestões');
  return u;
}

// ========================================================================== REGRAS E TEMPORADAS
const DEFAULT_RULES = {
  target_margin_pct: null, min_margin_pct: 0, ceiling_cents: null, expected_occupancy_pct: null, depreciation_monthly_cents: null,
  cost_window_days: 180, occupancy_basis: '30d', occ_bands: [], lead_rules: [], weekly_discount_pct: 0, monthly_discount_pct: 0, fleet_aliases: '', notes: null,
  configured: false,
};
function rulesOf(row) {
  if (!row) return { ...DEFAULT_RULES };
  return {
    target_margin_pct: row.target_margin_pct, min_margin_pct: row.min_margin_pct ?? 0, ceiling_cents: row.ceiling_cents, expected_occupancy_pct: row.expected_occupancy_pct,
    depreciation_monthly_cents: row.depreciation_monthly_cents, cost_window_days: row.cost_window_days || 180, occupancy_basis: row.occupancy_basis || '30d',
    occ_bands: parseJson(row.occ_bands_json, []), lead_rules: parseJson(row.lead_rules_json, []),
    weekly_discount_pct: row.weekly_discount_pct ?? 0, monthly_discount_pct: row.monthly_discount_pct ?? 0, fleet_aliases: row.fleet_aliases || '', notes: row.notes,
    configured: true, updated_at: row.updated_at, updated_by: row.updated_by,
  };
}
const categoryRow = (cid, id) => {
  const c = db.prepare('SELECT * FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Categoria não encontrada');
  return c;
};
export function getRules(cid, categoryId) {
  return rulesOf(db.prepare('SELECT * FROM price_rules WHERE company_id = ? AND category_id = ?').get(cid, Number(categoryId)));
}

const pctVal = (v, label, lo = -90, hi = 500) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < lo || n > hi) throw fail('VALOR_INVALIDO', `${label}: informe um percentual entre ${lo} e ${hi}`);
  return Math.round(n * 100) / 100;
};
const centsVal = (v, label) => {
  if (v === '' || v == null) return null;
  const n = typeof v === 'number' ? Math.round(v) : Math.round(Number(String(v).replace(/[R$\s.]/g, '').replace(',', '.')) * 100);
  if (!Number.isFinite(n) || n < 0 || n > 1e10) throw fail('VALOR_INVALIDO', `${label}: valor inválido`);
  return n;
};
function cleanBands(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 10) throw fail('VALOR_INVALIDO', 'Faixas de ocupação: no máximo 10');
  return list.map((b, i) => {
    const min = pctVal(b.min, `Faixa ${i + 1} (de)`, 0, 100), max = pctVal(b.max, `Faixa ${i + 1} (até)`, 0, 101), pct = pctVal(b.pct, `Faixa ${i + 1} (ajuste)`);
    if (min == null && max == null) throw fail('VALOR_INVALIDO', `Faixa ${i + 1}: informe "de" ou "até"`);
    if (min != null && max != null && min >= max) throw fail('VALOR_INVALIDO', `Faixa ${i + 1}: "de" precisa ser menor que "até"`);
    if (pct == null) throw fail('VALOR_INVALIDO', `Faixa ${i + 1}: informe o ajuste em %`);
    return { min, max, pct };
  });
}
function cleanLead(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 10) throw fail('VALOR_INVALIDO', 'Regras de antecedência: no máximo 10');
  return list.map((r, i) => {
    const num = (v, l) => { if (v === '' || v == null) return null; const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 0 || n > 730) throw fail('VALOR_INVALIDO', `Antecedência ${i + 1} (${l}): dias inválidos`); return n; };
    const min_days = num(r.min_days, 'de'), max_days = num(r.max_days, 'até'), pct = pctVal(r.pct, `Antecedência ${i + 1} (ajuste)`);
    if (min_days == null && max_days == null) throw fail('VALOR_INVALIDO', `Antecedência ${i + 1}: informe "de" ou "até" (dias)`);
    if (min_days != null && max_days != null && min_days > max_days) throw fail('VALOR_INVALIDO', `Antecedência ${i + 1}: "de" maior que "até"`);
    if (pct == null) throw fail('VALOR_INVALIDO', `Antecedência ${i + 1}: informe o ajuste em %`);
    return { min_days, max_days, pct };
  });
}

/** Grava as regras da categoria (precos.aprovar). Regras mudam SUGESTÕES, nunca o preço publicado. */
export function saveRules(cid, actor, categoryId, b = {}) {
  const u = approver(actor);
  const cat = categoryRow(cid, categoryId);
  const cur = getRules(cid, cat.id);
  const pick = (k) => (b[k] !== undefined ? b[k] : cur[k]);
  const f = {
    target_margin_pct: pctVal(pick('target_margin_pct'), 'Margem alvo', 0, 500),
    min_margin_pct: pctVal(pick('min_margin_pct'), 'Margem mínima', 0, 500) ?? 0,
    ceiling_cents: centsVal(pick('ceiling_cents'), 'Teto'),
    expected_occupancy_pct: pctVal(pick('expected_occupancy_pct'), 'Ocupação esperada', 1, 100),
    depreciation_monthly_cents: centsVal(pick('depreciation_monthly_cents'), 'Depreciação mensal'),
    cost_window_days: WINDOWS.includes(Number(pick('cost_window_days'))) ? Number(pick('cost_window_days')) : 180,
    occupancy_basis: BASIS[pick('occupancy_basis')] ? pick('occupancy_basis') : '30d',
    occ_bands_json: JSON.stringify(cleanBands(pick('occ_bands'))),
    lead_rules_json: JSON.stringify(cleanLead(pick('lead_rules'))),
    weekly_discount_pct: pctVal(pick('weekly_discount_pct'), 'Desconto semanal', 0, 90) ?? 0,
    monthly_discount_pct: pctVal(pick('monthly_discount_pct'), 'Desconto mensal', 0, 90) ?? 0,
    fleet_aliases: txt(pick('fleet_aliases'), 300),
    notes: txt(pick('notes'), 1000),
  };
  if (f.target_margin_pct != null && f.min_margin_pct > f.target_margin_pct) throw fail('VALOR_INVALIDO', 'A margem mínima não pode ser maior que a margem alvo');
  const t = now();
  db.prepare(`INSERT INTO price_rules (company_id, category_id, ${Object.keys(f).join(', ')}, created_at, updated_by, updated_at)
    VALUES (@company_id, @category_id, ${Object.keys(f).map((k) => `@${k}`).join(', ')}, @t, @u, @t)
    ON CONFLICT(company_id, category_id) DO UPDATE SET ${Object.keys(f).map((k) => `${k} = excluded.${k}`).join(', ')}, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run({ ...f, company_id: cid, category_id: cat.id, t, u: u.id });
  audit(cid, { type: 'user', id: u.id }, 'precificacao.regras', 'category', cat.id, { antes: cur.configured ? { margem: cur.target_margin_pct, minima: cur.min_margin_pct, teto: cur.ceiling_cents } : null, depois: { margem: f.target_margin_pct, minima: f.min_margin_pct, teto: f.ceiling_cents } });
  return getRules(cid, cat.id);
}

export function listSeasons(cid, actor, { all = false } = {}) {
  viewer(actor);
  return db.prepare(`SELECT s.*, c.name AS category_name FROM price_seasons s LEFT JOIN vehicle_categories c ON c.id = s.category_id
    WHERE s.company_id = ? ${all ? '' : 'AND s.active = 1'} ORDER BY s.active DESC, substr(s.start_date, 6), s.name`).all(cid)
    .map((s) => ({ ...s, kind_label: SEASON_KINDS[s.kind] || s.kind }));
}
function seasonData(cid, b, cur = {}) {
  const v = { ...cur, ...Object.fromEntries(Object.entries(b).filter(([, x]) => x !== undefined)) };
  const name = txt(v.name, 80);
  if (!name) throw fail('VALOR_OBRIGATORIO', 'Informe o nome da temporada/feriado');
  const start = isoDate(v.start_date), end = isoDate(v.end_date || v.start_date);
  if (!start || !end) throw fail('DATA_INVALIDA', 'Informe as datas de início e fim');
  const recurring = v.recurring === false || v.recurring === 0 || v.recurring === '0' ? 0 : 1;
  if (!recurring && end < start) throw fail('DATA_INVALIDA', 'O fim precisa ser depois do início');
  const pct = pctVal(v.pct, 'Ajuste');
  if (pct == null) throw fail('VALOR_OBRIGATORIO', 'Informe o ajuste em % (negativo para baixa temporada)');
  let category_id = null;
  if (v.category_id !== '' && v.category_id != null) category_id = categoryRow(cid, v.category_id).id;
  return { name, kind: SEASON_KINDS[v.kind] ? v.kind : 'temporada', start_date: start, end_date: end, recurring, pct, category_id, active: v.active === false || v.active === 0 || v.active === '0' ? 0 : 1 };
}
export function createSeason(cid, actor, b = {}) {
  const u = approver(actor);
  const f = seasonData(cid, b);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO price_seasons (company_id, category_id, name, kind, start_date, end_date, recurring, pct, active, created_by, created_at, updated_at)
    VALUES (@company_id, @category_id, @name, @kind, @start_date, @end_date, @recurring, @pct, @active, @u, @t, @t)`).run({ ...f, company_id: cid, u: u.id, t }).lastInsertRowid);
  audit(cid, { type: 'user', id: u.id }, 'precificacao.temporada_criada', 'price_season', id, { nome: f.name, pct: f.pct });
  return { id };
}
export function updateSeason(cid, actor, id, b = {}) {
  const u = approver(actor);
  const cur = db.prepare('SELECT * FROM price_seasons WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!cur) throw notFound('Temporada não encontrada');
  const f = seasonData(cid, b, cur);
  db.prepare('UPDATE price_seasons SET category_id = @category_id, name = @name, kind = @kind, start_date = @start_date, end_date = @end_date, recurring = @recurring, pct = @pct, active = @active, updated_at = @t WHERE id = @id')
    .run({ ...f, t: now(), id: cur.id });
  audit(cid, { type: 'user', id: u.id }, f.active ? 'precificacao.temporada_editada' : 'precificacao.temporada_desativada', 'price_season', cur.id, { nome: f.name, pct: f.pct });
  return { ok: true };
}
const activeSeasons = (cid) => db.prepare('SELECT * FROM price_seasons WHERE company_id = ? AND active = 1').all(cid);

// ========================================================================== ANÁLISE (custo, ocupação, sugestão)
/** O carro da Frota pertence à categoria? Pelo código, nome ou apelidos (sem maiúsculas/acentos). */
export function fleetMatches(cat, rules, fleetCategory) {
  const v = norm(fleetCategory);
  if (!v) return false;
  const keys = [cat.code, cat.name, ...String(rules?.fleet_aliases || '').split(',')].map(norm).filter(Boolean);
  return keys.includes(v);
}

function windowStats(list) {
  const act = list.reduce((s, v) => s + (v.active_days || 0), 0);
  const rented = list.reduce((s, v) => s + (v.rented_days || 0), 0);
  return { active_days: act, rented_days: rented, occupancy: act ? rented / act : null, vehicles: list.length };
}

/** Cache por empresa e por cálculo (a rentabilidade é lida uma vez por janela). */
function makeCtx(cid, refDate) {
  const t = today();
  const cache = new Map();
  const prof = (key, opts) => { if (!cache.has(key)) cache.set(key, profitability(cid, opts).list); return cache.get(key); };
  const months = [];
  for (let i = 12; i >= 0; i -= 1) {
    const d = new Date(`${t.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - i);
    const from = d.toISOString().slice(0, 10);
    const e = new Date(d); e.setUTCMonth(e.getUTCMonth() + 1); e.setUTCDate(0);
    const to = e.toISOString().slice(0, 10) > t ? t : e.toISOString().slice(0, 10);
    months.push({ month: from.slice(0, 7), from, to });
  }
  return {
    cid, t, refDate: refDate || t, seasons: activeSeasons(cid), months,
    window: (days) => prof(`w${days}`, { from: addDays(t, -(days - 1)), to: t }),
    month: (m) => prof(`m${m.month}`, { from: m.from, to: m.to }),
  };
}

/** Ocupação futura (próximos 30 dias): diárias dos pedidos confirmados/aprovados ÷ (carros × 30). */
function forwardOccupancy(cid, categoryId, capacity) {
  if (!has('reservation_requests') || !(capacity > 0)) return { occupancy: null, booked_days: 0, capacity };
  const start = now(), end = start + 30 * 86400;
  const rows = db.prepare(`SELECT start_at, end_at FROM reservation_requests WHERE company_id = ? AND category_id = ? AND start_at < ? AND end_at > ?
    AND (status = 'confirmada' OR (status IN ('aprovada','aguardando_pagamento') AND (approval_expires_at IS NULL OR approval_expires_at >= ?)))`).all(cid, categoryId, end, start, start);
  const secs = rows.reduce((s, r) => s + Math.max(0, Math.min(r.end_at, end) - Math.max(r.start_at, start)), 0);
  const booked = secs / 86400;
  return { occupancy: Math.min(1, booked / (capacity * 30)), booked_days: Math.round(booked * 10) / 10, capacity, reservations: rows.length };
}

const COST_PARTS = [
  ['maintenance_cents', 'Manutenção e peças'], ['fuel_cents', 'Combustível pago pela empresa'], ['tolls_cents', 'Pedágios'],
  ['fixed_cents', 'Custo fixo (parcela, rastreador e outros)'], ['fines_cents', 'Multas não cobradas'], ['supplier_cents', 'Pagamentos a fornecedores com a placa'],
  // 149: seguro e IPVA/licenciamento pelos documentos do carro (mesma função da Rentabilidade, do TCO e do BI); 150: + parte das apólices
  ['insurance_cents', 'Seguro (documentos do carro e parte das apólices, rateado pela vigência)'], ['vehicle_taxes_cents', 'IPVA e licenciamento (documentos do carro, rateados no exercício)'],
  // P-63 (decisão do dono, 20/12/2026): pneus entram no custo da precificação (mesmo valor da Rentabilidade, sem somar de novo na manutenção)
  ['tires_cents', 'Pneus'],
];

/** Análise completa de uma categoria: custo, ocupação, sugestão e comparação com o preço atual. */
export function analyzeCategory(cid, cat, ctx, { leadDays = null } = {}) {
  const rules = getRules(cid, cat.id);
  const inCat = (list) => list.filter((v) => fleetMatches(cat, rules, v.category));
  const costList = inCat(ctx.window(rules.cost_window_days)).filter((v) => v.active_days > 0);
  const w30 = windowStats(inCat(ctx.window(30)).filter((v) => v.active_days > 0));
  const w90 = windowStats(inCat(ctx.window(90)).filter((v) => v.active_days > 0));
  const models = db.prepare('SELECT id, brand, model, daily_cents, weekly_cents, monthly_cents, monthly_cost_cents, units, active FROM vehicle_models WHERE company_id = ? AND category_id = ? AND active = 1').all(cid, cat.id);
  const fleetCount = Math.max(costList.length, w30.vehicles);
  const catalogCap = categoryCapacity(cid, cat.id);
  const fwd = forwardOccupancy(cid, cat.id, catalogCap || fleetCount);

  // custo mensal por carro
  const cost = { source: null, vehicles: costList.length, window_days: rules.cost_window_days, parts: [], monthly_per_vehicle_cents: null, depreciation_cents: rules.depreciation_monthly_cents || 0, missing_fixed: 0 };
  const actDays = costList.reduce((s, v) => s + v.active_days, 0);
  if (costList.length && actDays) {
    cost.source = 'frota';
    cost.parts = COST_PARTS.map(([k, label]) => ({ key: k, label, cents: Math.round(costList.reduce((s, v) => s + (v[k] || 0), 0) / actDays * 30) }));
    cost.missing_fixed = costList.filter((v) => v.missing?.fixed).length;
  } else {
    const withCost = models.filter((m) => m.monthly_cost_cents > 0 && m.units > 0);
    const units = withCost.reduce((s, m) => s + m.units, 0);
    if (units) {
      cost.source = 'catalogo';
      cost.parts = [{ key: 'catalog_cents', label: 'Custo mensal informado nos veículos da Tabela de preços', cents: Math.round(withCost.reduce((s, m) => s + m.monthly_cost_cents * m.units, 0) / units) }];
    }
  }
  if (cost.source || cost.depreciation_cents) {
    if (cost.depreciation_cents) cost.parts.push({ key: 'depreciation_cents', label: 'Depreciação mensal (informada nas regras)', cents: cost.depreciation_cents });
    cost.source = cost.source || 'regras';
    cost.monthly_per_vehicle_cents = cost.parts.reduce((s, p) => s + p.cents, 0);
  }

  // ocupação
  const occ = {
    d30: w30.occupancy, d90: w90.occupancy, future: fwd.occupancy, future_detail: fwd,
    monthly: ctx.months.map((m) => { const s = windowStats(inCat(ctx.month(m)).filter((v) => v.active_days > 0)); return { month: m.month, occupancy: s.occupancy, vehicles: s.vehicles }; }),
  };
  const refMonthLastYear = `${Number(ctx.refDate.slice(0, 4)) - 1}${ctx.refDate.slice(4, 7)}`;
  occ.same_month_last_year = occ.monthly.find((m) => m.month === refMonthLastYear && m.occupancy != null) || null;
  const basisVal = { '30d': occ.d30, '90d': occ.d90, futura: occ.future }[rules.occupancy_basis];
  const expected = rules.expected_occupancy_pct != null ? rules.expected_occupancy_pct / 100 : (occ.d90 > 0 ? occ.d90 : null);
  const expectedSource = rules.expected_occupancy_pct != null ? 'regra' : (occ.d90 > 0 ? 'real_90d' : null);

  const breakEven = breakEvenDaily(cost.monthly_per_vehicle_cents, expected);
  const season = seasonAdjust(ctx.seasons, ctx.refDate, cat.id);
  const lead = leadAdjust(rules.lead_rules, leadDays);
  const occPct = basisVal == null ? null : Math.round(basisVal * 1000) / 10;
  const price = computePrice({ breakEven, rules, occupancyPct: occPct, seasonPct: season.pct, leadPct: lead.pct });

  const current = cat.daily_cents || null;
  const ownDaily = models.filter((m) => m.daily_cents > 0 && m.daily_cents !== current).length;
  const fleetN = fleetCount || catalogCap || 0;
  const rentedPerMonth = basisVal != null && fleetN ? Math.round(basisVal * fleetN * 30 * 10) / 10 : null;
  const impact = price.ok && current && rentedPerMonth != null ? Math.round((price.daily_cents - current) * rentedPerMonth) : null;
  const flags = [];
  if (price.ok && current && current < price.floor_cents) flags.push({ level: 'vencido', key: 'abaixo_piso', text: 'Diária atual abaixo do piso' });
  if (price.ok && current && price.ceiling_cents && current > price.ceiling_cents) flags.push({ level: 'proximo', key: 'acima_teto', text: 'Diária atual acima do teto' });
  if (price.ok && price.ceiling_below_floor) flags.push({ level: 'proximo', key: 'teto_abaixo_piso', text: 'O teto está abaixo do piso (vale o piso)' });
  if (!current) flags.push({ level: 'proximo', key: 'sem_preco', text: 'Categoria sem diária na Tabela de preços' });
  if (cost.source === 'frota' && cost.missing_fixed) flags.push({ level: 'proximo', key: 'sem_custo_fixo', text: `${cost.missing_fixed} carro(s) sem custo fixo mensal na Frota` });
  const pending = db.prepare("SELECT id, suggested_daily_cents, current_daily_cents, created_at FROM price_suggestions WHERE company_id = ? AND category_id = ? AND status = 'pendente' ORDER BY id DESC LIMIT 1").get(cid, cat.id) || null;
  const leadTable = price.ok ? (rules.lead_rules || []).map((r) => {
    const p = computePrice({ breakEven, rules, occupancyPct: occPct, seasonPct: season.pct, leadPct: r.pct });
    return { ...r, daily_cents: p.daily_cents };
  }) : [];

  return {
    category: { id: cat.id, code: cat.code, name: cat.name, active: !!cat.active },
    rules, cost, occupancy: { ...occ, basis: rules.occupancy_basis, basis_label: BASIS[rules.occupancy_basis], basis_value: basisVal, expected, expected_source: expectedSource },
    season: { pct: season.pct, hits: season.hits.map((s) => ({ id: s.id, name: s.name, pct: s.pct })), date: ctx.refDate },
    lead: leadDays != null ? { days: leadDays, pct: lead.pct } : null,
    price, lead_table: leadTable,
    current: { daily_cents: current, models_with_own_daily: ownDaily, models: models.length },
    diff_cents: price.ok && current ? price.daily_cents - current : null,
    impact: { rented_days_month: rentedPerMonth, vehicles: fleetN, month_cents: impact, note: 'Estimativa: dias locados por mês na ocupação atual × diferença da diária. Supõe que a ocupação não muda com o preço novo.' },
    flags, pending,
  };
}

/** Visão de todas as categorias ativas (leitura). */
export function overview(cid, actor, { date } = {}) {
  const u = viewer(actor);
  const ref = date ? isoDate(date) : null;
  if (date && !ref) throw fail('DATA_INVALIDA', 'Data de referência inválida');
  const ctx = makeCtx(cid, ref);
  const cats = db.prepare('SELECT * FROM vehicle_categories WHERE company_id = ? AND active = 1 ORDER BY position, name').all(cid);
  const list = cats.map((c) => analyzeCategory(cid, c, ctx));
  return {
    date: ctx.refDate, today: ctx.t, list,
    seasons: listSeasons(cid, actor, { all: true }),
    can_approve: can(actor, 'precos.aprovar'), can_edit_table: can(actor, 'precos.gerenciar'), user_id: u.id,
    basis: BASIS, season_kinds: SEASON_KINDS, windows: WINDOWS,
    totals: {
      categorias: list.length, abaixo_piso: list.filter((x) => x.flags.some((f) => f.key === 'abaixo_piso')).length,
      pendentes: db.prepare("SELECT COUNT(*) FROM price_suggestions WHERE company_id = ? AND status = 'pendente'").pluck().get(cid),
      sem_regras: list.filter((x) => !x.rules.configured).length,
    },
    market: 'Comparação com preços de concorrentes: não disponível (precisa de uma fonte externa de dados; nada é inventado).',
  };
}

export function categoryDetail(cid, actor, id, { date, lead_days } = {}) {
  viewer(actor);
  const cat = categoryRow(cid, id);
  const ref = date ? isoDate(date) : null;
  if (date && !ref) throw fail('DATA_INVALIDA', 'Data de referência inválida');
  const ld = lead_days === '' || lead_days == null ? null : Math.max(0, Math.min(730, Math.round(Number(lead_days)) || 0));
  const a = analyzeCategory(cid, cat, makeCtx(cid, ref), { leadDays: ld });
  return { ...a, history: history(cid, actor, { category_id: cat.id }), suggestions: listSuggestions(cid, actor, { category_id: cat.id }) };
}

/** Simulador: preço de N diárias numa data, com antecedência (só mostra; não grava nada). */
export function simulate(cid, actor, b = {}) {
  viewer(actor);
  const cat = categoryRow(cid, b.category_id);
  const date = isoDate(b.date) || today();
  const lead = b.lead_days === '' || b.lead_days == null ? Math.max(0, Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today()}T12:00:00Z`)) / 86400000)) : Math.max(0, Math.round(Number(b.lead_days)) || 0);
  const a = analyzeCategory(cid, cat, makeCtx(cid, date), { leadDays: lead });
  if (!a.price.ok) return { ok: false, reason: a.price.reason, date, lead_days: lead };
  const days = Math.max(1, Math.min(365, Math.round(Number(b.days)) || 1));
  return { ok: true, date, lead_days: lead, days, price: a.price, period: priceForDays(a.price, days), season: a.season, note: 'Simulação: não altera preço nem cotação. A cotação oficial continua sendo a da Tabela de preços (diária × dias com o desconto progressivo).' };
}

// ========================================================================== SUGESTÕES (pendente → aceita/rejeitada/ignorada)
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || `#${id}` : null);
function sugOut(s) {
  return { ...s, breakdown: parseJson(s.breakdown_json, {}), breakdown_json: undefined, status_label: SUG_STATUS[s.status] || s.status, created_by_name: userName(s.created_by), decided_by_name: userName(s.decided_by) };
}

/** Gera (grava) sugestões pendentes. Não muda preço nenhum. Mesma sugestão já pendente não duplica; diferente substitui. */
export function generateSuggestions(cid, actor, { category_id, date } = {}) {
  const u = viewer(actor);
  const ref = date ? isoDate(date) : null;
  if (date && !ref) throw fail('DATA_INVALIDA', 'Data de referência inválida');
  const ctx = makeCtx(cid, ref);
  const cats = category_id ? [categoryRow(cid, category_id)] : db.prepare('SELECT * FROM vehicle_categories WHERE company_id = ? AND active = 1 ORDER BY position, name').all(cid);
  const out = { created: [], kept: [], skipped: [] };
  const t = now();
  db.transaction(() => {
    for (const c of cats) {
      const a = analyzeCategory(cid, c, ctx);
      if (!a.price.ok) { out.skipped.push({ category: c.name, reason: a.price.reason }); continue; }
      if (a.current.daily_cents === a.price.daily_cents) { out.skipped.push({ category: c.name, reason: 'Diária atual já é a sugerida' }); continue; }
      const prev = db.prepare("SELECT * FROM price_suggestions WHERE company_id = ? AND category_id = ? AND status = 'pendente' ORDER BY id DESC LIMIT 1").get(cid, c.id);
      if (prev && prev.suggested_daily_cents === a.price.daily_cents && prev.current_daily_cents === a.current.daily_cents && prev.suggested_weekly_cents === a.price.weekly_cents && prev.suggested_monthly_cents === a.price.monthly_cents) { out.kept.push(prev.id); continue; }
      const breakdown = {
        cost: a.cost, occupancy: { d30: a.occupancy.d30, d90: a.occupancy.d90, future: a.occupancy.future, basis: a.occupancy.basis, basis_value: a.occupancy.basis_value, expected: a.occupancy.expected, expected_source: a.occupancy.expected_source, same_month_last_year: a.occupancy.same_month_last_year },
        rules: { target_margin_pct: a.rules.target_margin_pct, min_margin_pct: a.rules.min_margin_pct, ceiling_cents: a.rules.ceiling_cents, weekly_discount_pct: a.rules.weekly_discount_pct, monthly_discount_pct: a.rules.monthly_discount_pct },
        price: a.price, season: a.season, impact: a.impact, models_with_own_daily: a.current.models_with_own_daily,
      };
      const id = Number(db.prepare(`INSERT INTO price_suggestions (company_id, category_id, status, reference_date, current_daily_cents, suggested_daily_cents, suggested_weekly_cents, suggested_monthly_cents,
        break_even_cents, floor_cents, ceiling_cents, impact_month_cents, breakdown_json, created_by, created_at) VALUES (?, ?, 'pendente', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(cid, c.id, ctx.refDate, a.current.daily_cents, a.price.daily_cents, a.price.weekly_cents, a.price.monthly_cents, a.price.break_even_cents, a.price.floor_cents, a.price.ceiling_cents, a.impact.month_cents, JSON.stringify(breakdown), u.id, t).lastInsertRowid);
      if (prev) db.prepare("UPDATE price_suggestions SET status = 'substituida', superseded_by = ?, decided_at = ? WHERE id = ?").run(id, t, prev.id);
      out.created.push(id);
    }
  })();
  audit(cid, { type: 'user', id: u.id }, 'precificacao.sugestoes_geradas', 'company', cid, { criadas: out.created.length, mantidas: out.kept.length, data: ctx.refDate });
  return out;
}

export function listSuggestions(cid, actor, { status = '', category_id = '' } = {}) {
  viewer(actor);
  const where = ['s.company_id = ?'], args = [cid];
  if (status) { where.push('s.status = ?'); args.push(String(status)); }
  if (category_id) { where.push('s.category_id = ?'); args.push(Number(category_id)); }
  return ((brutas) => levarTeto(brutas, brutas.map(sugOut)))(comTeto(`SELECT s.*, c.name AS category_name FROM price_suggestions s JOIN vehicle_categories c ON c.id = s.category_id WHERE ${where.join(' AND ')} ORDER BY s.id DESC`, args, 200));
}
export function getSuggestion(cid, actor, id) {
  viewer(actor);
  const s = db.prepare('SELECT s.*, c.name AS category_name FROM price_suggestions s JOIN vehicle_categories c ON c.id = s.category_id WHERE s.id = ? AND s.company_id = ?').get(Number(id), cid);
  if (!s) throw notFound('Sugestão não encontrada');
  return sugOut(s);
}

/**
 * Aceitar (só PESSOA com precos.aprovar): grava a diária na Tabela de preços pela função de sempre (saveCategory),
 * registra o histórico e a auditoria. Se o preço mudou depois da sugestão, recusa (gere de novo).
 * apply_models: também grava as tarifas semanal/mensal de REFERÊNCIA nos veículos ativos da categoria.
 */
export function acceptSuggestion(cid, actor, id, b = {}) {
  const u = approver(actor);
  const s = db.prepare('SELECT * FROM price_suggestions WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!s) throw notFound('Sugestão não encontrada');
  if (s.status !== 'pendente') throw fail('SUGESTAO_NAO_PENDENTE', `Esta sugestão já está "${SUG_STATUS[s.status] || s.status}"`, 409);
  const cat = categoryRow(cid, s.category_id);
  if ((cat.daily_cents || null) !== (s.current_daily_cents || null)) throw fail('PRECO_MUDOU', 'A diária da categoria mudou depois desta sugestão. Gere as sugestões de novo antes de aceitar.', 409);
  if (b.expected_cents != null && Number(b.expected_cents) !== s.suggested_daily_cents) throw fail('VALOR_DIVERGENTE', 'O valor conferido não é o da sugestão. Recarregue a tela.', 409);
  const reason = txt(b.reason, 500);
  // Governança (067): alçada de aprovação sobre a variação da diária. Sem regra cadastrada, passa direto (como antes).
  const alc = checkAlcada(cid, 'preco', Math.abs((s.suggested_daily_cents || 0) - (cat.daily_cents || 0)), actor, { requesterId: s.created_by, refId: s.id, comentario: reason });
  if (!alc.concluida) return { ok: true, pendente: true, category_id: cat.id, old_cents: cat.daily_cents ?? null, new_cents: s.suggested_daily_cents, alcada: alc };
  const applyModels = !!b.apply_models && !s.batch_id; // 226: proposta de reajuste em lote só tem a diária — nunca grava (nem apaga) a tarifa semanal/mensal dos veículos
  const t = now();
  let models = 0;
  db.transaction(() => {
    saveCategory(cid, cat.id, { daily_cents: s.suggested_daily_cents });
    db.prepare("INSERT INTO price_history (company_id, category_id, field, old_cents, new_cents, origin, suggestion_id, reason, user_id, at) VALUES (?, ?, 'daily_cents', ?, ?, 'sugestao', ?, ?, ?, ?)")
      .run(cid, cat.id, cat.daily_cents ?? null, s.suggested_daily_cents, s.id, reason, u.id, t);
    if (applyModels) {
      for (const m of db.prepare('SELECT * FROM vehicle_models WHERE company_id = ? AND category_id = ? AND active = 1').all(cid, cat.id)) {
        saveModel(cid, m.id, { weekly_cents: s.suggested_weekly_cents, monthly_cents: s.suggested_monthly_cents });
        for (const [f, nv] of [['weekly_cents', s.suggested_weekly_cents], ['monthly_cents', s.suggested_monthly_cents]]) {
          if (m[f] !== nv) db.prepare("INSERT INTO price_history (company_id, category_id, model_id, field, old_cents, new_cents, origin, suggestion_id, reason, user_id, at) VALUES (?, ?, ?, ?, ?, ?, 'sugestao', ?, ?, ?, ?)")
            .run(cid, cat.id, m.id, f, m[f] ?? null, nv, s.id, reason, u.id, t);
        }
        models += 1;
      }
    }
    db.prepare("UPDATE price_suggestions SET status = 'aceita', decided_by = ?, decided_at = ?, decision_reason = ?, applied_cents = ?, applied_models = ? WHERE id = ?")
      .run(u.id, t, reason, s.suggested_daily_cents, models, s.id);
  })();
  audit(cid, { type: 'user', id: u.id }, 'precificacao.sugestao_aceita', 'category', cat.id, { sugestao: s.id, de: cat.daily_cents ?? null, para: s.suggested_daily_cents, veiculos: models, motivo: reason });
  return { ok: true, category_id: cat.id, old_cents: cat.daily_cents ?? null, new_cents: s.suggested_daily_cents, models, ...(alc.regra ? { alcada: alc } : {}) };
}

/** Rejeitar (com motivo) ou ignorar: a sugestão fica guardada, nenhum preço muda. */
export function rejectSuggestion(cid, actor, id, b = {}) {
  const u = approver(actor);
  const s = db.prepare('SELECT * FROM price_suggestions WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!s) throw notFound('Sugestão não encontrada');
  if (s.status !== 'pendente') throw fail('SUGESTAO_NAO_PENDENTE', `Esta sugestão já está "${SUG_STATUS[s.status] || s.status}"`, 409);
  const ignore = !!b.ignore;
  const reason = txt(b.reason, 500);
  if (!ignore && !reason) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo da rejeição');
  db.prepare('UPDATE price_suggestions SET status = ?, decided_by = ?, decided_at = ?, decision_reason = ? WHERE id = ?').run(ignore ? 'ignorada' : 'rejeitada', u.id, now(), reason, s.id);
  registrarReprovacao(cid, 'preco', s.id, actor, { valorCents: Math.abs((s.suggested_daily_cents || 0) - (s.current_daily_cents || 0)), comentario: reason || (ignore ? 'Ignorada' : '') });
  audit(cid, { type: 'user', id: u.id }, ignore ? 'precificacao.sugestao_ignorada' : 'precificacao.sugestao_rejeitada', 'category', s.category_id, { sugestao: s.id, motivo: reason });
  return { ok: true };
}

// ========================================================================== HISTÓRICO
/** Mudança manual da diária na Tabela de preços (Comercial › Tabela de preços) também entra no histórico. */
export function recordManualChange(cid, userId, categoryId, oldCents, newCents) {
  if (!has('price_history') || (oldCents ?? null) === (newCents ?? null)) return;
  db.prepare("INSERT INTO price_history (company_id, category_id, field, old_cents, new_cents, origin, user_id, at) VALUES (?, ?, 'daily_cents', ?, ?, 'manual', ?, ?)")
    .run(cid, Number(categoryId), oldCents ?? null, newCents ?? null, userId || null, now());
}
export function history(cid, actor, { category_id = '' } = {}) {
  viewer(actor);
  const args = [cid];
  let w = '';
  if (category_id) { w = ' AND h.category_id = ?'; args.push(Number(category_id)); }
  return db.prepare(`SELECT h.*, c.name AS category_name, u.name AS user_name, m.brand || ' ' || m.model AS model_name FROM price_history h
    JOIN vehicle_categories c ON c.id = h.category_id LEFT JOIN users u ON u.id = h.user_id LEFT JOIN vehicle_models m ON m.id = h.model_id
    WHERE h.company_id = ?${w} ORDER BY h.at DESC, h.id DESC LIMIT 300`).all(...args);
}

// ========================================================================== PAINEL E RELATÓRIO
export const hasData = (cid) => has('price_rules') && !!db.prepare('SELECT 1 FROM price_rules WHERE company_id = ? LIMIT 1').get(cid);
/** Para o Painel (uso interno, sem checar permissão): sugestões pendentes e categorias com diária abaixo do piso. */
export function companySummary(cid) {
  const ctx = makeCtx(cid);
  const cats = db.prepare('SELECT * FROM vehicle_categories WHERE company_id = ? AND active = 1 AND id IN (SELECT category_id FROM price_rules WHERE company_id = ?)').all(cid, cid);
  const below = cats.map((c) => analyzeCategory(cid, c, ctx)).filter((a) => a.flags.some((f) => f.key === 'abaixo_piso')).map((a) => a.category.name);
  return { sugestoes_pendentes: db.prepare("SELECT COUNT(*) FROM price_suggestions WHERE company_id = ? AND status = 'pendente'").pluck().get(cid), abaixo_piso: below.length, categorias_abaixo_piso: below.slice(0, 5), categorias_com_regra: cats.length };
}

if (!REPORTS.some((r) => r.key === 'precificacao')) {
  REPORTS.push({
    key: 'precificacao', module: 'Comercial', title: 'Precificação por categoria (custo, equilíbrio, piso, sugerida × atual)', perms: ['precos.ver', 'precos.aprovar'], needs: 'price_rules', semUnidade: true, // 195 (P-193a): custo e ocupação da frota inteira por categoria — dado da empresa toda
    columns: [['Categoria', 'text'], ['Custo mensal por carro', 'money'], ['Equilíbrio (diária)', 'money'], ['Piso', 'money'], ['Sugerida', 'money'], ['Atual', 'money'], ['Diferença', 'money'], ['Ocupação 30 dias', 'pct'], ['Ocupação 90 dias', 'pct'], ['Impacto estimado/mês', 'money'], ['Situação', 'text']],
    run(cid) {
      const ctx = makeCtx(cid);
      const rows = db.prepare('SELECT * FROM vehicle_categories WHERE company_id = ? AND active = 1 ORDER BY position, name').all(cid).map((c) => {
        const a = analyzeCategory(cid, c, ctx);
        return [c.name, a.cost.monthly_per_vehicle_cents ?? 0, a.price.break_even_cents ?? 0, a.price.floor_cents ?? 0, a.price.daily_cents ?? 0, a.current.daily_cents ?? 0, a.diff_cents ?? 0, a.occupancy.d30, a.occupancy.d90, a.impact.month_cents ?? 0,
          a.price.ok ? (a.flags.map((f) => f.text).join('; ') || 'ok') : a.price.reason];
      });
      return { rows, chart: rows.filter((r) => r[4]).map((r) => ({ label: r[0], value: Math.round(r[6]) / 100 })), note: 'Retrato de hoje (o período não se aplica). Sugestão calculada pelas regras de 🦁 Comercial › 💡 Precificação; nenhum preço muda sem aceite de uma pessoa. Impacto é estimativa.' };
    },
  });
}

// ========================================================================== ROTAS
export function precificacaoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Precificação:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const q = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/visao', auth, wrap((req) => overview(cid(req), actor(req), q(req))));
  r.get('/categorias/:id', auth, wrap((req) => categoryDetail(cid(req), actor(req), req.params.id, q(req))));
  r.put('/regras/:categoryId', auth, wrap((req) => saveRules(cid(req), actor(req), req.params.categoryId, b(req))));
  r.get('/temporadas', auth, wrap((req) => ({ list: listSeasons(cid(req), actor(req), { all: q(req).all === '1' }) })));
  r.post('/temporadas', auth, wrap((req) => createSeason(cid(req), actor(req), b(req))));
  r.put('/temporadas/:id', auth, wrap((req) => updateSeason(cid(req), actor(req), req.params.id, b(req))));
  r.post('/simular', auth, wrap((req) => simulate(cid(req), actor(req), b(req))));
  r.get('/sugestoes', auth, wrap((req) => comLista(listSuggestions(cid(req), actor(req), q(req)))));
  r.post('/sugestoes/gerar', auth, wrap((req) => generateSuggestions(cid(req), actor(req), b(req))));
  r.get('/sugestoes/:id', auth, wrap((req) => getSuggestion(cid(req), actor(req), req.params.id)));
  r.post('/sugestoes/:id/aceitar', auth, wrap((req) => acceptSuggestion(cid(req), actor(req), req.params.id, b(req))));
  r.post('/sugestoes/:id/rejeitar', auth, wrap((req) => rejectSuggestion(cid(req), actor(req), req.params.id, b(req))));
  r.get('/historico', auth, wrap((req) => ({ list: history(cid(req), actor(req), q(req)) })));
  return r;
}
