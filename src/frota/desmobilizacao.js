// ---------------------------------------------------------------------------
// Frota › custo total de propriedade (TCO), renovação e desmobilização/venda do carro (frente SAL FLEET, migração 087).
//  TCO do carro desde a compra = depreciação (valor de compra − valor de venda, ou − valor de mercado INFORMADO pela
//    empresa com a fonte e a data, ex.: "Tabela FIPE consultada em 10/12") + custos de operação da 📈 Rentabilidade
//    (manutenção, peças, fornecedores, multas não cobradas, custo fixo mensal, combustível e pedágios — mesma regra,
//    sem contar duas vezes). Mostra por mês e por km, a receita e o resultado da vida do carro. Sem valor de mercado,
//    a depreciação fica "não informada" (nada é estimado nem consultado fora).
//  PONTO DE RENOVAÇÃO: série mensal do custo de operação; com depreciação linear (o sistema não tem a curva de revenda),
//    o menor custo médio por mês acontece quando o custo do mês passa a média acumulada — a tela mostra o mês de menor
//    custo médio e se os últimos 3 meses já estão acima. A política da empresa (idade máxima, km máximo, alta do custo
//    recente sobre a média) é OPCIONAL e vazia por padrão: sem ela, o sistema só mostra os números.
//  DESMOBILIZAÇÃO: planejada → anunciada → proposta aceita → concluída (venda ou outra baixa) | cancelada. Texto do
//    anúncio montado dos dados do carro (editável; publicar em portais é feito fora), propostas de compradores,
//    aceite e registro da venda SÓ POR PESSOA com "Frota: vender/baixar" (frota.vender, HUMAN_ONLY; o Lion nunca),
//    com confirmação do valor. A venda grava data e valor no carro (fleet_vehicles.sale_date/sale_cents, que a
//    Contabilidade usa), deixa o carro "Vendido" (outras baixas: "Inativo"), inativa as chaves e cancela os agendamentos.
//    Nenhum lançamento financeiro, nota fiscal ou transferência no Detran é feito pelo sistema.
// Documentação: docs/FROTA.md › "TCO, renovação e venda do carro".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit, companyOf } from '../core/tenancy.js';
import { isoDate, digits } from '../core/validate.js';
import { can, requirePerm, PermissionError } from '../core/permissions.js';
import { scopeOf, assertVehicleInScope, visibleVehicleIds, scopeGuard } from '../core/escopo.js';
import * as f from './store.js';
import * as rent from './rentabilidade.js';
import { createEntry, docOf } from '../financeiro.js'; // 122: conta a pagar da compra do carro
import { marcarSituacao, desfazerSituacao, situacaoDoMotivo } from './situacao-patrimonial.js'; // 171: status À venda / Roubado / Perda total

migration('087_frota_venda', (d) => {
  for (const [col, type] of [['sale_date', 'TEXT'], ['sale_cents', 'INTEGER'], ['market_cents', 'INTEGER'], ['market_date', 'TEXT'], ['market_source', 'TEXT']]) {
    if (!hasColumn('fleet_vehicles', col)) d.exec(`ALTER TABLE fleet_vehicles ADD COLUMN ${col} ${type}`);
  }
  d.exec(`CREATE TABLE IF NOT EXISTS fleet_disposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    vehicle_id INTEGER NOT NULL REFERENCES fleet_vehicles(id),
    plate TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planejada',   -- planejada | anunciada | proposta_aceita | concluida | cancelada
    reason TEXT NOT NULL DEFAULT 'venda',       -- venda | perda_total | furto_roubo | devolucao | sucata
    motive TEXT,                                -- por que sai da frota (idade, km, custo, sinistro...)
    asking_cents INTEGER, channel TEXT, listing_text TEXT, announced_at INTEGER,
    accepted_offer_id INTEGER,
    done_date TEXT, done_cents INTEGER, buyer_name TEXT, buyer_doc TEXT, done_km INTEGER, done_note TEXT, done_by INTEGER, done_at INTEGER,
    prev_status TEXT,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fdisp_company ON fleet_disposals(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_fdisp_vehicle ON fleet_disposals(vehicle_id);
  CREATE TABLE IF NOT EXISTS fleet_disposal_offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    disposal_id INTEGER NOT NULL REFERENCES fleet_disposals(id),
    buyer_name TEXT NOT NULL, buyer_doc TEXT, buyer_phone TEXT,
    amount_cents INTEGER NOT NULL, terms TEXT, valid_until TEXT,
    status TEXT NOT NULL DEFAULT 'aberta',      -- aberta | aceita | recusada | retirada
    decided_by INTEGER, decided_at INTEGER, note TEXT,
    created_by INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fdisp_offers ON fleet_disposal_offers(disposal_id);
  CREATE TABLE IF NOT EXISTS fleet_disposal_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    disposal_id INTEGER NOT NULL REFERENCES fleet_disposals(id),
    user_id INTEGER, text TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fleet_renewal_policy (
    company_id INTEGER PRIMARY KEY,
    max_months INTEGER, max_km INTEGER, recent_over_avg_pct INTEGER,
    updated_by INTEGER, updated_at INTEGER
  );`);
});

export const DISPOSAL_STATUS = { planejada: 'Planejada', anunciada: 'Anunciada', proposta_aceita: 'Proposta aceita', concluida: 'Concluída', cancelada: 'Cancelada' };
export const DISPOSAL_REASONS = { venda: 'Venda', perda_total: 'Perda total (seguradora)', furto_roubo: 'Furto / roubo sem recuperação', devolucao: 'Devolução (leasing / locação de frota)', sucata: 'Baixa como sucata' };
export const OFFER_STATUS = { aberta: 'Aberta', aceita: 'Aceita', recusada: 'Recusada', retirada: 'Retirada pelo comprador' };
const OPEN = ['planejada', 'anunciada', 'proposta_aceita'];

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 4000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const int = (v, max = 9_999_999) => { if (v === '' || v == null) return null; const n = Math.round(Number(String(v).replace(/\s|km/gi, '').replace(/\./g, '').replace(',', '.'))); return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined; };
const cents = (v) => {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : undefined;
  const s = String(v).replace(/[R$\s]/g, '');
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
  return Number.isFinite(n) && n >= 0 && n < 1e10 ? Math.round(n * 100) : undefined;
};
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysIncl = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1;
const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
const nextMonth = (iso) => { const d = new Date(`${iso.slice(0, 7)}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); };
const who = (u) => ({ type: 'user', id: u?.id });
const MONTH_DAYS = 30.4375;

function person(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto (o Lion nunca vende, baixa nem negocia carro)');
  return actor.user;
}
const editor = (actor) => { const u = person(actor); requirePerm(actor, 'frota.editar'); return u; };
const seller = (actor) => { const u = person(actor); requirePerm(actor, 'frota.vender', 'Sem permissão: aceitar proposta, registrar a venda/baixa ou mudar a política de renovação exige "Frota: vender/baixar"'); return u; };
/** Números de custo e resultado: quem vê a rentabilidade (painel executivo ou financeiro). */
function moneyViewer(actor) {
  const u = person(actor);
  requirePerm(actor, 'frota.ver');
  if (!['painel.ver', 'financeiro.ver'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão para ver custos e resultado do carro (precisa do painel executivo ou do financeiro)');
  return u;
}
function vehicleOf(cid, actor, id) {
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!v) throw fail('NAO_ENCONTRADO', 'Veículo não encontrado', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), v.id);
  return v;
}
const startOf = (v) => v.purchase_date || f.today(v.created_at);

// =========================================================================== valor de mercado informado

export function setMarketValue(cid, actor, vehicleId, b = {}) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const value = cents(b.value);
  if (value === undefined || !value) throw fail('VALOR_INVALIDO', 'Informe o valor de mercado');
  const source = txt(b.source, 160);
  if (!source) throw fail('FONTE_OBRIGATORIA', 'De onde veio o valor? (ex.: Tabela FIPE de dezembro, avaliação da concessionária X)');
  const date = isoDate(b.date) || f.today();
  if (date > f.today()) throw fail('DATA_INVALIDA', 'A data da avaliação não pode ser no futuro');
  db.prepare('UPDATE fleet_vehicles SET market_cents = ?, market_date = ?, market_source = ?, updated_at = ? WHERE id = ?').run(value, date, source, now(), v.id);
  audit(cid, who(u), 'frota.valor_mercado', 'fleet_vehicle', v.id, { antes: v.market_cents ?? null, valor: value, fonte: source, data: date });
  return { market_cents: value, market_date: date, market_source: source };
}

// =========================================================================== TCO

const opsOf = (cid, v, from, to) => {
  if (from > to) return null;
  const p = rent.profitability(cid, { from, to, only: new Set([v.id]) });
  return p.list.find((x) => x.id === v.id) || { costs_cents: 0, revenue_cents: 0, km: 0, maintenance_cents: 0, fuel_cents: 0, fixed_cents: 0, rented_days: 0, active_days: 0 };
};

/** Custo total de propriedade do carro desde a compra (ou desde o cadastro) até hoje ou a venda. */
export function tco(cid, actor, vehicleId, { series = true } = {}) {
  moneyViewer(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const end = v.sale_date && v.sale_date < f.today() ? v.sale_date : f.today();
  let start = startOf(v);
  const minStart = addDays(end, -3650);
  if (start < minStart) start = minStart; // a rentabilidade vai até 10 anos
  const ops = opsOf(cid, v, start, end) || { costs_cents: 0, revenue_cents: 0, km: 0 };
  const days = Math.max(1, daysIncl(start, end));
  const months = days / MONTH_DAYS;
  const residual = v.sale_cents ?? v.market_cents ?? null;
  const residualSource = v.sale_cents != null ? 'venda' : v.market_cents != null ? 'mercado' : null;
  const depreciation = v.purchase_cents != null && residual != null ? v.purchase_cents - residual : null;
  const total = depreciation != null ? depreciation + ops.costs_cents : null;
  const kmDriven = ops.km || null;
  const out = {
    vehicle: { id: v.id, plate: v.plate, brand: v.brand, model: v.model, year: v.year, status: v.status, km: v.km },
    from: start, to: end, days, months: Math.round(months * 10) / 10,
    purchase_cents: v.purchase_cents ?? null, purchase_date: v.purchase_date ?? null,
    residual_cents: residual, residual_source: residualSource, market_date: v.market_date ?? null, market_source: v.market_source ?? null,
    sale_cents: v.sale_cents ?? null, sale_date: v.sale_date ?? null,
    depreciation_cents: depreciation, operating_cents: ops.costs_cents, tco_cents: total,
    breakdown: ops.costs_cents ? { manutencao: ops.maintenance_cents || 0, fornecedores: ops.supplier_cents || 0, multas: ops.fines_cents || 0, custo_fixo: ops.fixed_cents || 0, combustivel: ops.fuel_cents || 0, pedagios: ops.tolls_cents || 0, pneus: ops.tires_cents || 0, seguro: ops.insurance_cents || 0, impostos: ops.vehicle_taxes_cents || 0 } : null, // 149: seguro e IPVA pelos documentos do carro
    revenue_cents: ops.revenue_cents, result_cents: total != null ? ops.revenue_cents - total : null,
    tco_month_cents: total != null ? Math.round(total / months) : null, operating_month_cents: Math.round(ops.costs_cents / months),
    km_driven: kmDriven, tco_km_cents: total != null && kmDriven ? Math.round(total / kmDriven) : null,
    missing: [v.purchase_cents == null ? 'valor de compra (Editar dados do carro)' : null, v.purchase_date == null ? 'data de compra' : null, residual == null ? 'valor de mercado (informe com a fonte)' : null].filter(Boolean),
  };
  if (series) Object.assign(out, economicLife(cid, v, start, end, depreciation));
  return out;
}

/**
 * Série mensal do custo de operação e o mês de menor custo médio. Com depreciação linear (única hipótese possível sem a
 * curva de revenda), o mínimo do custo médio total = mínimo do custo médio de operação acumulado.
 */
function economicLife(cid, v, start, end, depreciation) {
  const months = [];
  let a = start;
  let guard = 0;
  while (a <= end && guard < 72) {
    const b = [addDays(nextMonth(a), -1), end].sort()[0];
    const o = opsOf(cid, v, a, b);
    months.push({ month: a.slice(0, 7), days: daysIncl(a, b), operating_cents: o?.costs_cents || 0, revenue_cents: o?.revenue_cents || 0 });
    a = nextMonth(monthStart(a));
    guard += 1;
  }
  const truncated = a <= end; // série limitada aos 72 primeiros meses de vida
  let cum = 0;
  const totalMonths = months.length;
  const depMonth = depreciation != null && totalMonths ? depreciation / totalMonths : null;
  let best = null;
  months.forEach((m, i) => {
    cum += m.operating_cents;
    m.cum_operating_cents = cum;
    m.avg_operating_cents = Math.round(cum / (i + 1));
    m.avg_total_cents = depMonth != null ? Math.round(depMonth + cum / (i + 1)) : null;
    // só a partir do 6º mês (o começo da vida do carro tem pouca manutenção e distorce a média)
    if (i >= 5 && (!best || m.avg_operating_cents < best.avg_operating_cents)) best = { index: i + 1, month: m.month, avg_operating_cents: m.avg_operating_cents };
  });
  const last3 = months.slice(-3);
  const recent = last3.length === 3 ? Math.round(last3.reduce((s, m) => s + m.operating_cents, 0) / 3) : null;
  const avg = months.length ? months.at(-1).avg_operating_cents : null;
  return {
    series: months,
    economic_life: {
      best_month: best, recent_month_cents: recent, lifetime_avg_month_cents: avg,
      past_best: recent != null && avg != null && months.length >= 9 && !truncated ? recent > avg : null, truncated,
      note: 'Depreciação considerada linear (o sistema não tem a curva de valor de revenda). O menor custo médio acontece quando o custo do mês passa a média acumulada.',
    },
  };
}

// =========================================================================== política e candidatos à renovação

export function getPolicy(cid) {
  const p = db.prepare('SELECT max_months, max_km, recent_over_avg_pct, updated_at FROM fleet_renewal_policy WHERE company_id = ?').get(cid);
  return p || { max_months: null, max_km: null, recent_over_avg_pct: null, updated_at: null };
}
export function savePolicy(cid, actor, b = {}) {
  const u = seller(actor);
  const v = { max_months: int(b.max_months, 240), max_km: int(b.max_km), recent_over_avg_pct: int(b.recent_over_avg_pct, 1000) };
  if (Object.values(v).some((x) => x === undefined)) throw fail('VALOR_INVALIDO', 'Valor inválido na política de renovação');
  db.prepare(`INSERT INTO fleet_renewal_policy (company_id, max_months, max_km, recent_over_avg_pct, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id) DO UPDATE SET max_months = excluded.max_months, max_km = excluded.max_km, recent_over_avg_pct = excluded.recent_over_avg_pct, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(cid, v.max_months, v.max_km, v.recent_over_avg_pct, u.id, now());
  audit(cid, who(u), 'frota.politica_renovacao', 'company', cid, v);
  return getPolicy(cid);
}

/** Carros ativos com idade, km, custo de operação (vida × últimos 90 dias), resultado dos últimos 180 dias e motivos. */
export function renewal(cid, actor) {
  moneyViewer(actor);
  const policy = getPolicy(cid);
  const day = f.today();
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const vehicles = db.prepare("SELECT * FROM fleet_vehicles WHERE company_id = ? AND status NOT IN ('vendido','inativo') ORDER BY plate").all(cid).filter((v) => !vis || vis.has(v.id));
  if (!vehicles.length) return { policy, list: [] };
  const only = new Set(vehicles.map((v) => v.id));
  const earliest = [addDays(day, -3650), vehicles.map(startOf).sort()[0]].sort().at(-1);
  const life = new Map(rent.profitability(cid, { from: earliest, to: day, only }).list.map((x) => [x.id, x]));
  const r90 = new Map(rent.profitability(cid, { preset: '90', only }).list.map((x) => [x.id, x]));
  const r180 = new Map(rent.profitability(cid, { preset: '180', only }).list.map((x) => [x.id, x]));
  const open = new Map(db.prepare(`SELECT vehicle_id, id, status FROM fleet_disposals WHERE company_id = ? AND status IN (${OPEN.map(() => '?').join(',')})`).all(cid, ...OPEN).map((d) => [d.vehicle_id, d]));
  const list = vehicles.map((v) => {
    const s = [earliest, startOf(v)].sort().at(-1);
    const ageMonths = Math.floor(daysIncl(s, day) / MONTH_DAYS);
    const L = life.get(v.id); const R = r90.get(v.id); const H = r180.get(v.id);
    const lifeMonthly = L && L.active_days >= 30 ? Math.round(L.costs_cents / (L.active_days / MONTH_DAYS)) : null;
    const recentMonthly = R && R.active_days >= 30 ? Math.round(R.costs_cents / (R.active_days / MONTH_DAYS)) : null;
    const reasons = [];
    if (policy.max_months && v.purchase_date && ageMonths >= policy.max_months) reasons.push(`Idade ${ageMonths} meses (política: ${policy.max_months})`);
    if (policy.max_km && v.km != null && v.km >= policy.max_km) reasons.push(`${v.km.toLocaleString('pt-BR')} km (política: ${policy.max_km.toLocaleString('pt-BR')})`);
    if (policy.recent_over_avg_pct != null && lifeMonthly && recentMonthly != null && recentMonthly > lifeMonthly * (1 + policy.recent_over_avg_pct / 100)) reasons.push(`Custo dos últimos 90 dias ${brl(recentMonthly)}/mês, acima da média da vida (${brl(lifeMonthly)}/mês)`);
    if (H && H.result_cents < 0 && (H.revenue_cents || H.costs_cents)) reasons.push('Deu prejuízo nos últimos 6 meses');
    return {
      id: v.id, plate: v.plate, brand: v.brand, model: v.model, year: v.year, status: v.status, km: v.km, category: v.category,
      age_months: v.purchase_date ? ageMonths : null, purchase_cents: v.purchase_cents ?? null, market_cents: v.market_cents ?? null, market_date: v.market_date ?? null,
      life_operating_month_cents: lifeMonthly, recent_operating_month_cents: recentMonthly, result_180_cents: H ? H.result_cents : null, occupancy_180: H ? H.occupancy : null,
      reasons, disposal: open.get(v.id) || null,
    };
  }).sort((a, b) => b.reasons.length - a.reasons.length || (b.age_months ?? -1) - (a.age_months ?? -1));
  return { policy, list, summary: { candidatos: list.filter((x) => x.reasons.length).length, em_venda: list.filter((x) => x.disposal).length, sem_compra: list.filter((x) => x.age_months == null).length } };
}

// =========================================================================== desmobilização / venda

const log = (id, userId, text) => db.prepare('INSERT INTO fleet_disposal_log (disposal_id, user_id, text, at) VALUES (?, ?, ?, ?)').run(id, userId ?? null, text, now());
function rowOf(cid, actor, id) {
  const d = db.prepare('SELECT * FROM fleet_disposals WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Desmobilização não encontrada', 404);
  assertVehicleInScope(cid, scopeOf(actor, cid), d.vehicle_id);
  return d;
}

/** Texto do anúncio com o que o sistema sabe do carro (editável). Nada de preço sugerido nem dado inventado. */
export function listingDraft(v) {
  const done = db.prepare("SELECT COUNT(*) FROM fleet_services WHERE vehicle_id = ? AND status = 'feita' AND kind IN ('revisao','preventiva')").pluck().get(v.id);
  const title = [v.brand, v.model, v.version].filter(Boolean).join(' ') || 'Veículo';
  return [
    `${title}${v.year ? ` ${v.year}` : ''}`,
    [v.color ? `Cor ${v.color}` : null, v.km != null ? `${v.km.toLocaleString('pt-BR')} km` : null, v.plate ? `Final de placa ${v.plate.slice(-1)}` : null].filter(Boolean).join(' · '),
    done ? `${done} manutenção(ões) preventiva(s) registrada(s) no histórico.` : null,
    'Veículo de frota de locadora. Histórico de manutenção disponível para consulta.',
  ].filter(Boolean).join('\n');
}

export function disposalDetail(cid, actor, id) {
  person(actor); requirePerm(actor, 'frota.ver');
  const d = rowOf(cid, actor, id);
  const offers = db.prepare('SELECT o.*, u.name AS decided_by_name FROM fleet_disposal_offers o LEFT JOIN users u ON u.id = o.decided_by WHERE o.disposal_id = ? ORDER BY o.amount_cents DESC, o.id').all(d.id)
    .map((o) => ({ ...o, status_label: OFFER_STATUS[o.status] || o.status, expired: o.status === 'aberta' && !!o.valid_until && o.valid_until < f.today() }));
  const history = db.prepare('SELECT l.*, u.name AS user_name FROM fleet_disposal_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.disposal_id = ? ORDER BY l.at DESC, l.id DESC').all(d.id);
  const v = db.prepare('SELECT id, plate, brand, model, version, year, color, km, status, purchase_cents, purchase_date, market_cents, market_date, market_source FROM fleet_vehicles WHERE id = ?').get(d.vehicle_id);
  return {
    ...d, status_label: DISPOSAL_STATUS[d.status] || d.status, reason_label: DISPOSAL_REASONS[d.reason] || d.reason, vehicle: v, offers, history,
    can_edit: can(actor, 'frota.editar'), can_sell: can(actor, 'frota.vender'),
  };
}

export function listDisposals(cid, actor, { status = 'abertas' } = {}) {
  person(actor); requirePerm(actor, 'frota.ver');
  const vis = visibleVehicleIds(cid, scopeOf(actor, cid));
  const where = status === 'abertas' ? `AND d.status IN (${OPEN.map((s) => `'${s}'`).join(',')})` : DISPOSAL_STATUS[status] ? 'AND d.status = @status' : '';
  const list = db.prepare(`SELECT d.*, v.brand, v.model, v.year, v.km,
      (SELECT COUNT(*) FROM fleet_disposal_offers o WHERE o.disposal_id = d.id AND o.status = 'aberta') AS offers_open,
      (SELECT MAX(amount_cents) FROM fleet_disposal_offers o WHERE o.disposal_id = d.id AND o.status IN ('aberta','aceita')) AS best_offer_cents
    FROM fleet_disposals d JOIN fleet_vehicles v ON v.id = d.vehicle_id WHERE d.company_id = @cid ${where} ORDER BY d.updated_at DESC`).all({ cid, status })
    .filter((d) => !vis || vis.has(d.vehicle_id)).map((d) => ({ ...d, status_label: DISPOSAL_STATUS[d.status], reason_label: DISPOSAL_REASONS[d.reason] }));
  return { list };
}

export function createDisposal(cid, actor, b = {}) {
  const u = editor(actor);
  const v = vehicleOf(cid, actor, b.vehicle_id);
  if (['vendido', 'inativo'].includes(v.status)) throw fail('JA_FORA', 'Este carro já saiu da frota');
  if (db.prepare(`SELECT 1 FROM fleet_disposals WHERE vehicle_id = ? AND status IN (${OPEN.map(() => '?').join(',')})`).get(v.id, ...OPEN)) throw fail('JA_EM_ANDAMENTO', 'Já existe uma desmobilização em andamento para este carro', 409);
  const reason = DISPOSAL_REASONS[b.reason] ? b.reason : 'venda';
  const asking = cents(b.asking);
  if (asking === undefined) throw fail('VALOR_INVALIDO', 'Preço pedido inválido');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fleet_disposals (company_id, vehicle_id, plate, reason, motive, asking_cents, listing_text, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, v.id, v.plate, reason, txt(b.motive, 500), asking, reason === 'venda' ? listingDraft(v) : null, u.id, t, t).lastInsertRowid);
  log(id, u.id, `Desmobilização planejada (${DISPOSAL_REASONS[reason]})${asking ? ` · preço pedido ${brl(asking)}` : ''}`);
  if (situacaoDoMotivo(reason)) marcarSituacao(cid, v.id, situacaoDoMotivo(reason), { origem: 'desmobilizacao', ref: id, actor }); // 171: perda total / roubado
  audit(cid, who(u), 'frota.desmobilizacao_criada', 'fleet_vehicle', v.id, { disposal: id, reason, asking });
  return disposalDetail(cid, actor, id);
}

/** Anúncio: preço pedido, canais (texto livre: onde foi anunciado) e texto. Publicar nos portais é feito fora. */
export function announce(cid, actor, id, b = {}) {
  const u = editor(actor);
  const d = rowOf(cid, actor, id);
  if (d.reason !== 'venda') throw fail('NAO_E_VENDA', 'Só desmobilização por venda tem anúncio');
  if (!['planejada', 'anunciada'].includes(d.status)) throw fail('SITUACAO', `Não dá para alterar o anúncio com a desmobilização "${DISPOSAL_STATUS[d.status]}"`);
  const asking = b.asking !== undefined ? cents(b.asking) : d.asking_cents;
  if (asking === undefined) throw fail('VALOR_INVALIDO', 'Preço pedido inválido');
  if (!asking) throw fail('PRECO_OBRIGATORIO', 'Informe o preço pedido');
  const text = b.listing_text !== undefined ? longTxt(b.listing_text) : d.listing_text;
  if (!text) throw fail('TEXTO_OBRIGATORIO', 'Escreva o texto do anúncio');
  const channel = txt(b.channel, 300);
  const t = now();
  db.prepare("UPDATE fleet_disposals SET status = 'anunciada', asking_cents = ?, listing_text = ?, channel = COALESCE(?, channel), announced_at = COALESCE(announced_at, ?), updated_at = ? WHERE id = ?").run(asking, text, channel, t, t, d.id);
  log(d.id, u.id, `${d.status === 'anunciada' ? 'Anúncio alterado' : 'Anunciado'}: ${brl(asking)}${channel ? ` · ${channel}` : ''}`);
  audit(cid, who(u), 'frota.desmobilizacao_anuncio', 'fleet_vehicle', d.vehicle_id, { disposal: d.id, asking, channel });
  return disposalDetail(cid, actor, d.id);
}

export function addOffer(cid, actor, id, b = {}) {
  const u = editor(actor);
  const d = rowOf(cid, actor, id);
  if (!['planejada', 'anunciada'].includes(d.status)) throw fail('SITUACAO', 'Propostas só enquanto o carro está à venda (antes de aceitar uma)');
  const name = txt(b.buyer_name, 160);
  if (!name) throw fail('NOME_OBRIGATORIO', 'Informe o comprador');
  const amount = cents(b.amount);
  if (!amount) throw fail('VALOR_INVALIDO', 'Informe o valor da proposta');
  const valid = b.valid_until ? isoDate(b.valid_until) : null;
  if (b.valid_until && !valid) throw fail('DATA_INVALIDA', 'Validade inválida');
  const doc = digits(b.buyer_doc).slice(0, 14) || null;
  if (doc && ![11, 14].includes(doc.length)) throw fail('DOC_INVALIDO', 'CPF/CNPJ do comprador inválido');
  const oid = Number(db.prepare('INSERT INTO fleet_disposal_offers (company_id, disposal_id, buyer_name, buyer_doc, buyer_phone, amount_cents, terms, valid_until, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, d.id, name, doc, txt(b.buyer_phone, 30), amount, txt(b.terms, 500), valid, u.id, now()).lastInsertRowid);
  db.prepare('UPDATE fleet_disposals SET updated_at = ? WHERE id = ?').run(now(), d.id);
  log(d.id, u.id, `Proposta de ${name}: ${brl(amount)}`);
  audit(cid, who(u), 'frota.desmobilizacao_proposta', 'fleet_vehicle', d.vehicle_id, { disposal: d.id, offer: oid, amount });
  return disposalDetail(cid, actor, d.id);
}

/** Aceitar (frota.vender, com confirmação do valor) / recusar / retirada (frota.editar). */
export function decideOffer(cid, actor, id, offerId, action, b = {}) {
  const d = rowOf(cid, actor, id);
  const o = db.prepare('SELECT * FROM fleet_disposal_offers WHERE id = ? AND disposal_id = ?').get(Number(offerId), d.id);
  if (!o) throw fail('NAO_ENCONTRADO', 'Proposta não encontrada', 404);
  if (o.status !== 'aberta') throw fail('SITUACAO', `A proposta já está "${OFFER_STATUS[o.status]}"`);
  const note = txt(b.note, 300);
  const t = now();
  let u;
  if (action === 'aceitar') {
    u = seller(actor);
    if (!['planejada', 'anunciada'].includes(d.status)) throw fail('SITUACAO', 'Já existe proposta aceita (ou a desmobilização terminou)');
    if (Number(b.confirm_cents) !== o.amount_cents) throw fail('CONFIRMAR_VALOR', `Confirme o valor da proposta (${brl(o.amount_cents)})`);
    if (o.valid_until && o.valid_until < f.today()) throw fail('PROPOSTA_VENCIDA', 'A validade da proposta já passou: registre uma nova');
    db.transaction(() => {
      db.prepare("UPDATE fleet_disposal_offers SET status = 'aceita', decided_by = ?, decided_at = ?, note = ? WHERE id = ?").run(u.id, t, note, o.id);
      db.prepare("UPDATE fleet_disposals SET status = 'proposta_aceita', accepted_offer_id = ?, updated_at = ? WHERE id = ?").run(o.id, t, d.id);
    })();
    log(d.id, u.id, `✅ Proposta de ${o.buyer_name} aceita: ${brl(o.amount_cents)}`);
  } else if (action === 'recusar' || action === 'retirada') {
    u = editor(actor);
    db.prepare('UPDATE fleet_disposal_offers SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?').run(action === 'recusar' ? 'recusada' : 'retirada', u.id, t, note, o.id);
    log(d.id, u.id, `Proposta de ${o.buyer_name} ${action === 'recusar' ? 'recusada' : 'retirada pelo comprador'}${note ? `: ${note}` : ''}`);
  } else throw fail('ACAO_INVALIDA', 'Ação inválida');
  audit(cid, who(u), `frota.desmobilizacao_proposta_${action}`, 'fleet_vehicle', d.vehicle_id, { disposal: d.id, offer: o.id, amount: o.amount_cents });
  return disposalDetail(cid, actor, d.id);
}

/** Conclui: grava a venda/baixa no carro. Só pessoa com frota.vender, confirmando o valor. */
export function complete(cid, actor, id, b = {}) {
  const u = seller(actor);
  const d = rowOf(cid, actor, id);
  if (!OPEN.includes(d.status)) throw fail('SITUACAO', `A desmobilização já está "${DISPOSAL_STATUS[d.status]}"`);
  const v = db.prepare('SELECT * FROM fleet_vehicles WHERE id = ?').get(d.vehicle_id);
  const offer = d.accepted_offer_id ? db.prepare('SELECT * FROM fleet_disposal_offers WHERE id = ?').get(d.accepted_offer_id) : null;
  if (d.reason === 'venda' && !offer && !txt(b.buyer_name, 160)) throw fail('COMPRADOR_OBRIGATORIO', 'Aceite uma proposta ou informe o comprador');
  const amount = b.amount !== undefined && b.amount !== '' ? cents(b.amount) : offer?.amount_cents ?? null;
  if (amount === undefined) throw fail('VALOR_INVALIDO', 'Valor inválido');
  if (d.reason === 'venda' && !amount) throw fail('VALOR_OBRIGATORIO', 'Informe o valor da venda');
  if ((amount ?? 0) !== Number(b.confirm_cents ?? 0)) throw fail('CONFIRMAR_VALOR', `Confirme o valor (${brl(amount)})`);
  const date = isoDate(b.date) || f.today();
  if (date > f.today()) throw fail('DATA_INVALIDA', 'A data não pode ser no futuro');
  if (v.purchase_date && date < v.purchase_date) throw fail('DATA_INVALIDA', 'A data é antes da compra');
  const km = int(b.km);
  if (km === undefined) throw fail('KM_INVALIDO', 'Quilometragem inválida');
  const openUse = db.prepare("SELECT customer_name FROM fleet_uses WHERE vehicle_id = ? AND returned_at IS NULL AND kind <> 'reserva' LIMIT 1").get(v.id);
  if (openUse) throw fail('CARRO_FORA', `O carro está com ${openUse.customer_name || 'alguém'}: registre a devolução antes`, 409);
  const hasWo = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fleet_work_orders'").get();
  if (hasWo && db.prepare("SELECT 1 FROM fleet_work_orders WHERE vehicle_id = ? AND status = 'em_execucao'").get(v.id)) throw fail('OS_EM_EXECUCAO', 'Há uma OS em execução neste carro: conclua ou cancele antes', 409);
  const buyer = offer ? { name: offer.buyer_name, doc: offer.buyer_doc } : { name: txt(b.buyer_name, 160), doc: digits(b.buyer_doc).slice(0, 14) || null };
  const t = now();
  const next = d.reason === 'venda' ? 'vendido' : 'inativo';
  db.transaction(() => {
    db.prepare("UPDATE fleet_disposals SET status = 'concluida', done_date = ?, done_cents = ?, buyer_name = ?, buyer_doc = ?, done_km = ?, done_note = ?, done_by = ?, done_at = ?, prev_status = ?, updated_at = ? WHERE id = ?")
      .run(date, amount, buyer.name, buyer.doc, km, txt(b.note, 500), u.id, t, v.status, t, d.id);
    db.prepare('UPDATE fleet_vehicles SET status = ?, sale_date = ?, sale_cents = ?, updated_at = ? WHERE id = ?').run(next, date, amount, t, v.id);
    if (km != null) f.bumpKm(v, km);
    db.prepare("UPDATE fleet_services SET status = 'cancelada', description = trim(COALESCE(description, '') || ' (cancelada: carro saiu da frota)'), updated_at = ? WHERE vehicle_id = ? AND status = 'agendada'").run(t, v.id);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fleet_keys'").get()) {
      for (const k of db.prepare("SELECT id FROM fleet_keys WHERE vehicle_id = ? AND status <> 'inativa'").all(v.id)) {
        db.prepare("UPDATE fleet_keys SET status = 'inativa', updated_at = ? WHERE id = ?").run(t, k.id);
        db.prepare("INSERT INTO fleet_key_moves (company_id, key_id, action, holder_name, note, user_id, at) VALUES (?, ?, 'inativada', ?, ?, ?, ?)").run(cid, k.id, buyer.name, `Carro saiu da frota (${DISPOSAL_REASONS[d.reason]})`, u.id, t);
      }
    }
    db.prepare("UPDATE fleet_disposal_offers SET status = 'recusada', decided_by = ?, decided_at = ?, note = 'Outra proposta concluída' WHERE disposal_id = ? AND status = 'aberta'").run(u.id, t, d.id);
  })();
  log(d.id, u.id, `🏁 ${DISPOSAL_REASONS[d.reason]} concluída em ${date.split('-').reverse().join('/')}${amount ? ` · ${brl(amount)}` : ''}${buyer.name ? ` · ${buyer.name}` : ''}`);
  audit(cid, who(u), 'frota.desmobilizacao_concluida', 'fleet_vehicle', v.id, { disposal: d.id, reason: d.reason, amount, date, status_antes: v.status });
  return disposalDetail(cid, actor, d.id);
}

export function cancelDisposal(cid, actor, id, b = {}) {
  const u = editor(actor);
  const d = rowOf(cid, actor, id);
  if (!OPEN.includes(d.status)) throw fail('SITUACAO', `A desmobilização já está "${DISPOSAL_STATUS[d.status]}"`);
  if (d.status === 'proposta_aceita') requirePerm(actor, 'frota.vender', 'Com proposta aceita, só quem tem "Frota: vender/baixar" cancela');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo do cancelamento');
  const t = now();
  db.prepare("UPDATE fleet_disposals SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, t, t, d.id);
  db.prepare("UPDATE fleet_disposal_offers SET status = 'recusada', decided_by = ?, decided_at = ?, note = 'Desmobilização cancelada' WHERE disposal_id = ? AND status IN ('aberta','aceita')").run(u.id, t, d.id);
  log(d.id, u.id, `Cancelada: ${reason}`);
  for (const sp of [situacaoDoMotivo(d.reason), 'a_venda'].filter(Boolean)) desfazerSituacao(cid, d.vehicle_id, sp, { origem: 'desmobilizacao_cancelada', ref: d.id, actor }); // 171
  audit(cid, who(u), 'frota.desmobilizacao_cancelada', 'fleet_vehicle', d.vehicle_id, { disposal: d.id, reason });
  return disposalDetail(cid, actor, d.id);
}

// =========================================================================== 122: conta a pagar da COMPRA do carro
// Origem própria (fin_entries.source = 'frota_compra'): fica fora dos custos de operação da Rentabilidade e do TCO,
// porque a depreciação (compra − venda/mercado) já é esse custo; na Contabilidade vai para o imobilizado pelo de-para
// (regra fin:fornecedor:frota_compra), nunca para a despesa padrão. Lançamentos antigos com a placa ficam como estão;
// uma pessoa com financeiro.editar pode reclassificar cada um (com motivo e auditoria).
const OPERATING_EXCLUDED = ['manutencao', 'seguro', 'compras', 'frota_venda', 'frota_compra', 'combustivel', 'pedagio', 'frota_doc']; // 149: frota_doc = pagamento de documento do carro
const finPerson = (actor, perms, msg) => { const u = person(actor); for (const p of perms) requirePerm(actor, p, msg); return u; };
const purchaseEntries = (cid, v) => db.prepare("SELECT id, doc, name, description, amount_cents, due_date, status, source, source_ref FROM fin_entries WHERE company_id = ? AND source = 'frota_compra' AND (source_ref = ? OR plate = ?) ORDER BY id")
  .all(cid, `veiculo:${v.id}`, v.plate);

/** Conta(s) a pagar da compra do carro e, para quem pode editar o Financeiro, os lançamentos antigos com a placa que contam como operação. */
export function purchasePayable(cid, actor, vehicleId) {
  moneyViewer(actor);
  const v = vehicleOf(cid, actor, vehicleId);
  const canFin = can(actor, 'financeiro.editar');
  const candidatos = canFin ? db.prepare(`SELECT id, doc, name, description, amount_cents, due_date, status, source FROM fin_entries WHERE company_id = ? AND audience = 'fornecedor' AND plate = ?
    AND status != 'cancelado' AND source NOT IN (${OPERATING_EXCLUDED.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 100`).all(cid, v.plate, ...OPERATING_EXCLUDED) : [];
  return { vehicle_id: v.id, plate: v.plate, purchase_cents: v.purchase_cents ?? null, purchase_date: v.purchase_date ?? null,
    entries: purchaseEntries(cid, v).filter((e) => e.status !== 'cancelado').map((e) => ({ ...e, reclassificado: e.source_ref === `reclass:${e.id}` })), // 124: pode desfazer
    candidatos, can_create: canFin && can(actor, 'frota.editar'), can_reclassify: canFin };
}

/** Lança a conta a pagar da compra (fornecedor = quem vendeu o carro), confirmando o valor de compra do cadastro. Nunca paga sozinha. */
export function createPurchasePayable(cid, actor, vehicleId, b = {}) {
  const u = finPerson(actor, ['frota.editar', 'financeiro.editar'], 'Sem permissão: lançar a conta a pagar da compra precisa de "Frota: editar" e "Financeiro: editar"');
  const v = vehicleOf(cid, actor, vehicleId);
  if (!(v.purchase_cents > 0)) throw fail('SEM_VALOR', 'Informe antes o valor e a data de compra no cadastro do carro');
  const ex = purchaseEntries(cid, v).find((e) => e.source_ref === `veiculo:${v.id}`);
  if (ex) throw fail('JA_LANCADA', `A conta a pagar da compra deste carro já existe no Financeiro (lançamento #${ex.id}${ex.status === 'cancelado' ? ', cancelado: reabra lá' : ''})`, 409);
  if (Number(b.confirm_cents) !== v.purchase_cents) throw fail('CONFIRMAR_VALOR', `Confirme o valor de compra (${brl(v.purchase_cents)})`);
  const doc = docOf(b.doc);
  if (!doc) throw fail('DOC_INVALIDO', 'Informe o CNPJ (ou CPF) de quem vendeu o carro');
  const due = b.due_date ? isoDate(b.due_date) : null;
  if (b.due_date && !due) throw fail('DATA_INVALIDA', 'Vencimento inválido');
  const e = createEntry(cid, actor, {
    audience: 'fornecedor', doc, name: txt(b.name, 160) || '', description: `Compra do carro ${v.plate}${v.model ? ` · ${[v.brand, v.model].filter(Boolean).join(' ')}` : ''}`.slice(0, 200),
    ref: txt(b.ref, 60) || '', amount: (v.purchase_cents / 100).toFixed(2), due_date: due || '', plate: v.plate, visible: 0, source: 'frota_compra', source_ref: `veiculo:${v.id}`,
    notes: 'Gerada pela Frota (compra do carro). Fica fora dos custos de operação da Rentabilidade/TCO: a depreciação já é esse custo. Dar baixa só depois de pagar.',
  });
  audit(cid, who(u), 'frota.conta_compra_lancada', 'fleet_vehicle', v.id, { fin_entry_id: e.id, valor_cents: v.purchase_cents, placa: v.plate });
  return { ...purchasePayable(cid, actor, v.id), fin_entry_id: e.id };
}

/** Reclassifica um lançamento antigo (a pagar, com a placa) como compra do carro: sai dos custos de operação. Com motivo. */
export function reclassifyPurchase(cid, actor, vehicleId, entryId, b = {}) {
  const u = finPerson(actor, ['financeiro.editar'], 'Sem permissão: reclassificar lançamento precisa de "Financeiro: editar"');
  const v = vehicleOf(cid, actor, vehicleId);
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ? AND company_id = ?').get(Number(entryId), cid);
  if (!e || e.plate !== v.plate || e.audience !== 'fornecedor') throw fail('NAO_ENCONTRADO', 'Lançamento a pagar com esta placa não encontrado', 404);
  if (e.status === 'cancelado') throw fail('SITUACAO', 'Lançamento cancelado não se reclassifica');
  if (OPERATING_EXCLUDED.includes(e.source)) throw fail('ORIGEM', e.source === 'frota_compra' ? 'Este lançamento já é da compra do carro' : 'Este lançamento já tem origem própria (não conta como operação): não se reclassifica');
  const why = txt(b.reason, 300);
  if (!why || why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  const note = ` [Reclassificado como compra do carro ${v.plate} em ${f.today()}: ${why} (origem anterior: ${e.source}${e.source_ref ? ` ${e.source_ref}` : ''})]`;
  db.prepare("UPDATE fin_entries SET source = 'frota_compra', source_ref = ?, notes = TRIM(COALESCE(notes, '') || ?), updated_at = ? WHERE id = ? AND company_id = ?")
    .run(`reclass:${e.id}`, note.slice(0, 600), now(), e.id, cid);
  audit(cid, who(u), 'frota.conta_compra_reclassificada', 'fin_entry', e.id, { veiculo: v.id, placa: v.plate, origem_antes: e.source, ref_antes: e.source_ref ?? null, valor_cents: e.amount_cents, motivo: why });
  return purchasePayable(cid, actor, v.id);
}

/**
 * 124: desfaz a reclassificação como compra do carro: o lançamento volta à origem anterior guardada na auditoria
 * (frota.conta_compra_reclassificada → origem_antes/ref_antes) e a contar como custo de operação. Com motivo e auditoria.
 */
export function undoReclassifyPurchase(cid, actor, vehicleId, entryId, b = {}) {
  const u = finPerson(actor, ['financeiro.editar'], 'Sem permissão: desfazer a reclassificação precisa de "Financeiro: editar"');
  const v = vehicleOf(cid, actor, vehicleId);
  const e = db.prepare('SELECT * FROM fin_entries WHERE id = ? AND company_id = ?').get(Number(entryId), cid);
  if (!e || e.plate !== v.plate || e.audience !== 'fornecedor') throw fail('NAO_ENCONTRADO', 'Lançamento a pagar com esta placa não encontrado', 404);
  if (e.source !== 'frota_compra' || e.source_ref !== `reclass:${e.id}`) throw fail('NAO_RECLASSIFICADO', 'Este lançamento não foi reclassificado como compra do carro (a conta lançada pela Frota se cancela no Financeiro)', 409);
  const last = db.prepare("SELECT detail FROM audit_log WHERE company_id = ? AND action = 'frota.conta_compra_reclassificada' AND entity = 'fin_entry' AND entity_id = ? ORDER BY id DESC LIMIT 1").get(cid, String(e.id));
  let prev = null;
  try { prev = last ? JSON.parse(last.detail || '{}') : null; } catch { prev = null; }
  if (!prev?.origem_antes || prev.origem_antes === 'frota_compra') throw fail('SEM_ORIGEM', 'A origem anterior deste lançamento não foi encontrada no registro de auditoria: corrija no Financeiro', 409);
  const why = txt(b.reason, 300);
  if (!why || why.length < 5) throw fail('MOTIVO', 'Informe o motivo (pelo menos 5 letras)');
  const note = ` [Reclassificação como compra do carro ${v.plate} desfeita em ${f.today()}: ${why} (origem restaurada: ${prev.origem_antes}${prev.ref_antes ? ` ${prev.ref_antes}` : ''})]`;
  db.prepare("UPDATE fin_entries SET source = ?, source_ref = ?, notes = TRIM(COALESCE(notes, '') || ?), updated_at = ? WHERE id = ? AND company_id = ?")
    .run(prev.origem_antes, prev.ref_antes ?? null, note.slice(0, 600), now(), e.id, cid);
  audit(cid, who(u), 'frota.conta_compra_reclassificacao_desfeita', 'fin_entry', e.id, { veiculo: v.id, placa: v.plate, origem_restaurada: prev.origem_antes, ref_restaurada: prev.ref_antes ?? null, valor_cents: e.amount_cents, motivo: why });
  return purchasePayable(cid, actor, v.id);
}

// =========================================================================== rotas (montadas dentro de /api/frota)

export function vendaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Frota/venda:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.use('/desmobilizacao/:id', scopeGuard(auth, (c, id) => db.prepare('SELECT vehicle_id FROM fleet_disposals WHERE id = ? AND company_id = ?').pluck().get(id, c) ?? undefined));
  r.get('/venda/meta', auth, wrap((req) => {
    person(actor(req)); requirePerm(actor(req), 'frota.ver');
    const a = actor(req);
    return { status: DISPOSAL_STATUS, reasons: DISPOSAL_REASONS, offer_status: OFFER_STATUS, policy: getPolicy(cid(req)), can_edit: can(a, 'frota.editar'), can_sell: can(a, 'frota.vender'), can_money: ['painel.ver', 'financeiro.ver'].some((p) => can(a, p)), today: f.today() };
  }));
  r.get('/veiculos/:id/tco', auth, wrap((req) => tco(cid(req), actor(req), req.params.id)));
  r.get('/veiculos/:id/conta-compra', auth, wrap((req) => purchasePayable(cid(req), actor(req), req.params.id))); // 122
  r.post('/veiculos/:id/conta-compra', auth, wrap((req) => createPurchasePayable(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/veiculos/:id/conta-compra/reclassificar/:entryId', auth, wrap((req) => reclassifyPurchase(cid(req), actor(req), req.params.id, req.params.entryId, req.body || {})));
  r.post('/veiculos/:id/conta-compra/desfazer-reclassificacao/:entryId', auth, wrap((req) => undoReclassifyPurchase(cid(req), actor(req), req.params.id, req.params.entryId, req.body || {}))); // 124
  r.put('/veiculos/:id/valor-mercado', auth, wrap((req) => setMarketValue(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/renovacao', auth, wrap((req) => renewal(cid(req), actor(req))));
  r.put('/renovacao/politica', auth, wrap((req) => savePolicy(cid(req), actor(req), req.body || {})));
  r.get('/desmobilizacao', auth, wrap((req) => listDisposals(cid(req), actor(req), { status: String(req.query.status || 'abertas') })));
  r.post('/desmobilizacao', auth, wrap((req) => createDisposal(cid(req), actor(req), req.body || {})));
  r.get('/desmobilizacao/:id', auth, wrap((req) => disposalDetail(cid(req), actor(req), req.params.id)));
  r.put('/desmobilizacao/:id/anuncio', auth, wrap((req) => announce(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/desmobilizacao/:id/propostas', auth, wrap((req) => addOffer(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/desmobilizacao/:id/propostas/:oid/:acao', auth, wrap((req) => decideOffer(cid(req), actor(req), req.params.id, req.params.oid, req.params.acao, req.body || {})));
  r.post('/desmobilizacao/:id/concluir', auth, wrap((req) => complete(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/desmobilizacao/:id/cancelar', auth, wrap((req) => cancelDisposal(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
