// ---------------------------------------------------------------------------
// SAL RENT — locações em andamento: regras de devolução por categoria, bloqueios
// de calendário, mapa de disponibilidade (com alerta de overbooking), prorrogação
// da locação e lista de espera. Documentação: docs/LOCACOES.md.
//
//  - Nada aqui inventa preço: combustível por 1/8 de tanque, lavagem e tolerância
//    de atraso só existem se a empresa cadastrar (Locações › Regras). Sem valor,
//    o fechamento pede que a pessoa informe.
//  - Bloqueio tira vagas da categoria no período (manutenção programada, evento,
//    carro separado para contrato público…). A aprovação de reservas passa a
//    respeitar os bloqueios (src/lion/reservations.js availability()).
//  - Prorrogação: pedido feito por funcionário, decidido por quem aprova reservas
//    (nunca o Lion). O valor dos dias a mais usa os preços CONGELADOS da proposta
//    aprovada. Sem vaga, só sai com "overbooking consciente" + justificativa.
//    Aprovada, muda a devolução prevista (pedido e saída do carro); o aditivo de
//    prazo e a cobrança em aberto são opcionais (com as permissões de cada um).
//  - Lista de espera: cliente aguardando vaga de uma categoria; mostra quando abriu
//    vaga. Ninguém é avisado sozinho e a conversão vira pedido com aprovação normal.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { comTeto, levarTeto } from '../core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { reservationScopeSql } from '../core/escopo.js'; // 221: escopo de unidade na consulta (antes do corte)
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, can, PermissionError } from '../core/permissions.js';
import { calculateQuote, countDays, KM_PACKAGES } from '../lion/pricing.js';
import { pricingSettings, seasonDaysFor } from '../lion/catalog.js';
import { calendarioDaCotacao } from '../tarifa-calendario-183.js'; // 183: acréscimo de calendário nas diárias novas da prorrogação
import { companySetting } from '../core/tenancy.js';
import * as resv from '../lion/reservations.js';
import { createEntry } from '../financeiro.js';
import { issueAmendment } from '../contracts/aditivos.js';
import '../frota/checkout.js'; // 070 (fleet_uses.reservation_id) antes da 086
import { conferirPedidoNovo } from '../crm/carteira-197.js'; // 197: restrição por carteira (pedido novo)

migration('086_rent_locacoes', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS rent_rules (
    company_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL DEFAULT 0,     -- 0 = padrão da empresa
    fuel_eighth_cents INTEGER,                  -- reabastecimento: valor por 1/8 de tanque que faltar
    wash_cents INTEGER, wash_special_cents INTEGER,
    late_tolerance_min INTEGER,                 -- tolerância de atraso na devolução (minutos)
    updated_by INTEGER, updated_at INTEGER,
    PRIMARY KEY (company_id, category_id)
  );
  CREATE TABLE IF NOT EXISTS rent_blocks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    unit_id INTEGER,
    start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
    qty INTEGER NOT NULL DEFAULT 1 CHECK (qty >= 1),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ativo',       -- ativo | removido
    created_by INTEGER, created_at INTEGER NOT NULL,
    removed_by INTEGER, removed_at INTEGER, removed_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_rent_blocks ON rent_blocks(company_id, category_id, status, start_at, end_at);
  CREATE TABLE IF NOT EXISTS rent_extensions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    reservation_id INTEGER NOT NULL,
    contract_id INTEGER,
    old_end_at INTEGER NOT NULL, new_end_at INTEGER NOT NULL,
    old_days INTEGER NOT NULL, new_days INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL,
    calc_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',    -- pendente | aprovada | rejeitada | cancelada
    reason TEXT,
    overbooking INTEGER NOT NULL DEFAULT 0, overbooking_reason TEXT,
    requested_by INTEGER, requested_at INTEGER NOT NULL,
    decided_by INTEGER, decided_at INTEGER, decision_note TEXT,
    amendment_id INTEGER, fin_entry_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_rent_ext ON rent_extensions(company_id, reservation_id, status);
  CREATE TABLE IF NOT EXISTS rent_waitlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
    customer_name TEXT NOT NULL, customer_phone TEXT, customer_doc TEXT, customer_id INTEGER,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'aguardando',  -- aguardando | avisado | convertido | desistiu
    reservation_id INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rent_wait ON rent_waitlist(company_id, status, category_id, start_at);`);
});

export const now = () => Math.floor(Date.now() / 1000);
export const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 500) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const CUIABA = -4 * 3600; // Cuiabá: UTC−4 (sem horário de verão desde 2019)
export const isoDay = (ts) => new Date((Number(ts) + CUIABA) * 1000).toISOString().slice(0, 10);
export const todayIso = () => isoDay(now());

/** Data/hora vinda da tela: unix (segundos) ou "AAAA-MM-DDTHH:MM" no horário de Cuiabá. */
export function parseTs(v, label = 'Data') {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number' || /^\d{9,11}$/.test(String(v))) return Number(v);
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(String(v).trim());
  if (!m) throw fail('DATA_INVALIDA', `${label} inválida`);
  const ms = Date.parse(`${m[1]}T${m[2] || '00'}:${m[3] || '00'}:00-04:00`);
  if (!Number.isFinite(ms)) throw fail('DATA_INVALIDA', `${label} inválida`);
  return Math.floor(ms / 1000);
}
function centsIn(v, label) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100_000_000) throw fail('VALOR_INVALIDO', `Valor inválido em ${label}`);
  return n;
}
function userOnly(actor, msg) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError(msg || 'Somente um funcionário pode fazer isso (o Lion não).');
}
const category = (companyId, id) => db.prepare('SELECT id, code, name, extra_km_cents, active FROM vehicle_categories WHERE id = ? AND company_id = ?').get(Number(id), companyId);
const actorRef = (actor) => ({ type: 'user', id: actor.user.id });

// ======================================================================= regras
export const RULE_FIELDS = {
  fuel_eighth_cents: 'Reabastecimento: valor por 1/8 de tanque que faltar',
  wash_cents: 'Lavagem simples (carro devolvido sujo)',
  wash_special_cents: 'Lavagem especial / higienização',
  late_tolerance_min: 'Tolerância de atraso na devolução (minutos)',
};
export function listRules(companyId) {
  const rows = db.prepare('SELECT * FROM rent_rules WHERE company_id = ?').all(companyId);
  const cats = db.prepare('SELECT id, name FROM vehicle_categories WHERE company_id = ? ORDER BY position, name').all(companyId);
  return { fields: RULE_FIELDS, default: rows.find((r) => r.category_id === 0) || { category_id: 0 },
    categories: cats.map((c) => ({ ...c, rule: rows.find((r) => r.category_id === c.id) || null })) };
}
/** Regra efetiva da categoria: a da categoria; sem ela, a padrão da empresa; sem nada, null. */
export function ruleFor(companyId, categoryId) {
  const rows = db.prepare('SELECT * FROM rent_rules WHERE company_id = ? AND category_id IN (0, ?)').all(companyId, Number(categoryId) || 0);
  const c = rows.find((r) => r.category_id === Number(categoryId)) || {};
  const d = rows.find((r) => r.category_id === 0) || {};
  const out = {};
  for (const k of Object.keys(RULE_FIELDS)) out[k] = c[k] ?? d[k] ?? null;
  return out;
}
export function saveRule(companyId, actor, categoryId, b = {}) {
  userOnly(actor);
  requirePerm(actor, 'precos.gerenciar', 'Só quem edita a tabela de preços altera as regras de devolução.');
  const cid = Number(categoryId) || 0;
  if (cid && !category(companyId, cid)) throw fail('NAO_ENCONTRADO', 'Categoria não encontrada', 404);
  const cur = db.prepare('SELECT * FROM rent_rules WHERE company_id = ? AND category_id = ?').get(companyId, cid) || {};
  const v = {};
  for (const k of ['fuel_eighth_cents', 'wash_cents', 'wash_special_cents']) { const x = centsIn(b[k], RULE_FIELDS[k]); v[k] = x === undefined ? (cur[k] ?? null) : x; }
  if (b.late_tolerance_min !== undefined) {
    if (b.late_tolerance_min === null || b.late_tolerance_min === '') v.late_tolerance_min = null;
    else { const n = Number(b.late_tolerance_min); if (!Number.isInteger(n) || n < 0 || n > 1440) throw fail('VALOR_INVALIDO', 'Tolerância: de 0 a 1440 minutos'); v.late_tolerance_min = n; }
  } else v.late_tolerance_min = cur.late_tolerance_min ?? null;
  db.prepare(`INSERT INTO rent_rules (company_id, category_id, fuel_eighth_cents, wash_cents, wash_special_cents, late_tolerance_min, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(company_id, category_id) DO UPDATE SET fuel_eighth_cents = excluded.fuel_eighth_cents, wash_cents = excluded.wash_cents,
    wash_special_cents = excluded.wash_special_cents, late_tolerance_min = excluded.late_tolerance_min, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(companyId, cid, v.fuel_eighth_cents, v.wash_cents, v.wash_special_cents, v.late_tolerance_min, actor.user.id, now());
  audit(companyId, actorRef(actor), 'locacao.regras', 'vehicle_category', cid, v);
  return listRules(companyId);
}

// ======================================================================= bloqueios
export function listBlocks(companyId, { all = false } = {}) {
  return comTeto(`SELECT b.*, c.name AS category_name, u.name AS created_by_name FROM rent_blocks b
      LEFT JOIN vehicle_categories c ON c.id = b.category_id LEFT JOIN users u ON u.id = b.created_by
      WHERE b.company_id = ? AND (? = 1 OR (b.status = 'ativo' AND b.end_at >= ?)) ORDER BY b.start_at`, [companyId, all ? 1 : 0, now() - 86400], 500);
}
export function createBlock(companyId, actor, b = {}) {
  userOnly(actor);
  requirePerm(actor, 'locacoes.gerenciar', 'Você não tem permissão para bloquear vagas do calendário.');
  const cat = category(companyId, b.category_id);
  if (!cat) throw fail('CATEGORIA_INVALIDA', 'Escolha a categoria');
  const start = parseTs(b.start_at, 'Início'); const end = parseTs(b.end_at, 'Fim');
  if (!start || !end || end <= start) throw fail('PERIODO_INVALIDO', 'O fim do bloqueio precisa ser depois do início');
  if (end - start > 366 * 86400) throw fail('PERIODO_INVALIDO', 'Bloqueio de no máximo 1 ano');
  const qty = Number(b.qty ?? 1);
  if (!Number.isInteger(qty) || qty < 1 || qty > 999) throw fail('QTD_INVALIDA', 'Quantidade de carros bloqueados inválida');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 5) throw fail('MOTIVO_OBRIGATORIO', 'Escreva o motivo do bloqueio');
  let unit = null;
  if (b.unit_id) {
    unit = Number(b.unit_id);
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='units'").get() || !db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ?').get(unit, companyId)) throw fail('UNIDADE_INVALIDA', 'Unidade não encontrada');
  }
  const id = Number(db.prepare('INSERT INTO rent_blocks (company_id, category_id, unit_id, start_at, end_at, qty, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(companyId, cat.id, unit, start, end, qty, reason, actor.user.id, now()).lastInsertRowid);
  audit(companyId, actorRef(actor), 'locacao.bloqueio', 'rent_block', id, { categoria: cat.name, qty, start, end });
  // aviso: o bloqueio pode deixar reservas já aprovadas sem vaga (overbooking) — mostra, não cancela nada
  const av = resv.availability(companyId, { categoryId: cat.id, startAt: start, endAt: end });
  return { ...db.prepare('SELECT * FROM rent_blocks WHERE id = ?').get(id), overbooking: av.capacity - av.blocked - av.occupied < 0, availability: av };
}
export function removeBlock(companyId, actor, id, reason) {
  userOnly(actor);
  requirePerm(actor, 'locacoes.gerenciar', 'Você não tem permissão para desbloquear vagas do calendário.');
  const bl = db.prepare('SELECT * FROM rent_blocks WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!bl) throw fail('NAO_ENCONTRADO', 'Bloqueio não encontrado', 404);
  if (bl.status !== 'ativo') throw fail('JA_REMOVIDO', 'Este bloqueio já foi removido');
  const r = txt(reason, 300);
  if (!r || r.length < 3) throw fail('MOTIVO_OBRIGATORIO', 'Escreva o motivo da remoção');
  db.prepare("UPDATE rent_blocks SET status = 'removido', removed_by = ?, removed_at = ?, removed_reason = ? WHERE id = ?").run(actor.user.id, now(), r, bl.id);
  audit(companyId, actorRef(actor), 'locacao.desbloqueio', 'rent_block', bl.id, { motivo: r });
  return { ok: true };
}

// ======================================================================= mapa de disponibilidade
const OCCUPYING = `(status = 'confirmada' OR (status IN ('aprovada','aguardando_pagamento') AND (approval_expires_at IS NULL OR approval_expires_at >= @t)))`;
const PENDING = "status IN ('solicitada','em_analise','docs_pendentes','correcao')";
/**
 * Mapa por categoria × dia (horário de Cuiabá): frota (soma das unidades ativas), bloqueados,
 * reservados (aprovados/confirmados, como na aprovação), pedidos em análise, lista de espera e livres.
 * Livre negativo = overbooking (aparece em alerts).
 */
export function availabilityMap(companyId, { from, days = 14, capacities = null, unitId = null } = {}) {
  resv.sweepExpired();
  const n = Math.min(62, Math.max(1, Number(days) || 14));
  const start = parseTs(from || todayIso(), 'Data inicial');
  const end = start + n * 86400;
  const t = now();
  const cats = db.prepare('SELECT id, name, code FROM vehicle_categories WHERE company_id = ? AND active = 1 ORDER BY position, name').all(companyId);
  const p = { cid: companyId, a: start, b: end, t, u: unitId };
  // 102: com unidade escolhida (mapa pela Frota), só pedidos e bloqueios daquela unidade; lista de espera não tem unidade
  const uRes = unitId ? ' AND COALESCE(unit_id, pickup_unit_id) = @u' : '';
  const uBlk = unitId ? ' AND unit_id = @u' : '';
  const res = db.prepare(`SELECT id, code, category_id, start_at, end_at, status, customer_name FROM reservation_requests WHERE company_id = @cid AND start_at < @b AND end_at > @a AND (${OCCUPYING} OR ${PENDING})${uRes}`).all(p);
  const blocks = db.prepare(`SELECT category_id, start_at, end_at, qty FROM rent_blocks WHERE company_id = @cid AND status = 'ativo' AND start_at < @b AND end_at > @a${uBlk}`).all(p);
  const waits = unitId ? [] : db.prepare("SELECT category_id, start_at, end_at FROM rent_waitlist WHERE company_id = @cid AND status IN ('aguardando','avisado') AND start_at < @b AND end_at > @a").all(p);
  const occ = (s) => s === 'confirmada' || ['aprovada', 'aguardando_pagamento'].includes(s);
  const dayList = Array.from({ length: n }, (_, i) => ({ date: isoDay(start + i * 86400 + 3600), a: start + i * 86400, b: start + (i + 1) * 86400 }));
  const alerts = [];
  const rows = cats.map((c) => {
    const tableCap = resv.categoryCapacity(companyId, c.id);
    const capacity = capacities ? (capacities.get(c.id)?.total ?? 0) : tableCap;
    const cells = dayList.map((d) => {
      const over = (x) => x.category_id === c.id && x.start_at < d.b && x.end_at > d.a;
      const rs = res.filter(over);
      const valid = rs.filter((x) => occ(x.status));
      const reserved = valid.length;
      const pending = rs.length - reserved;
      const blocked = blocks.filter(over).reduce((s, x) => s + x.qty, 0);
      const waiting = waits.filter(over).length;
      const free = capacity - blocked - reserved;
      if (free < 0) alerts.push({ category_id: c.id, category: c.name, date: d.date, capacity, blocked, reserved, over_by: -free, reservations: valid.map((x) => x.code) });
      return { date: d.date, capacity, blocked, reserved, pending, waiting, free };
    });
    const row = { category_id: c.id, category: c.name, capacity, cells };
    if (capacities) Object.assign(row, { capacity_table: tableCap, in_maintenance: capacities.get(c.id)?.manutencao ?? 0 });
    return row;
  });
  return { from: dayList[0].date, days: n, dates: dayList.map((d) => d.date), rows, alerts,
    note: capacities
      ? `A frota de cada categoria é o número de carros da Frota${unitId ? ' desta unidade' : ''} (fora inativos, vendidos e sinistrados), ligados à categoria pelo código, nome ou apelidos da Precificação. A aprovação de pedidos continua contando as unidades da Tabela de preços.${unitId ? ' Pedidos contam pela unidade informada ou, sem ela, pela unidade de retirada; bloqueios, pela unidade do bloqueio.' : ''}`
      : 'A frota de cada categoria é a soma das unidades dos veículos ativos da Tabela de preços (a mesma conta da aprovação). Reservados = pedidos aprovados dentro da validade e confirmados.' };
}

// ======================================================================= prorrogação
export const EXT_OK = ['aprovada', 'aguardando_pagamento', 'confirmada'];
export const EXT_STATUS = { pendente: 'Aguardando decisão', aprovada: 'Aprovada', rejeitada: 'Rejeitada', cancelada: 'Cancelada' };
export const parse = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
export const activeContract = (companyId, rid) => db.prepare("SELECT id, number, status FROM contracts WHERE company_id = ? AND reservation_id = ? AND status != 'cancelado' ORDER BY id DESC LIMIT 1").get(companyId, rid) || null;
const hasClosing = (rid) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rent_closings'").get()
  && !!db.prepare("SELECT 1 FROM rent_closings WHERE reservation_id = ? AND status = 'fechado'").get(rid);

/**
 * Total da proposta para `days` diárias com os preços CONGELADOS da proposta aprovada (quote_json):
 * locação + km do pacote com o desconto progressivo do motor de preços, adicionais por dia × dias,
 * proteção proporcional por dia. Adicionais únicos (não por dia) ficam de fora: não mudam com os dias.
 * 115: com a opção rent_temporada_cotacao LIGADA, aplica também a temporada (ver frozenSeason). Desligada,
 * o cálculo e o resultado são exatamente os de sempre (nem chave nova).
 * ctx = { startAt, categoryId } — retirada do pedido e categoria, para as diárias além das da proposta.
 */
export function frozenTotal(companyId, q, days, ctx = {}) {
  const pkg = String(q.km?.package ?? '');
  const priceKey = pkg === 'livre' ? '1000' : pkg;
  const season = companySetting(companyId, 'rent_temporada_cotacao', '0') === '1' ? frozenSeason(companyId, q, days, ctx) : undefined;
  const calendar = q.agreement ? undefined : frozenCalendar(companyId, q, days, ctx); // 183 (nunca com Tarifa Acordo)
  const base = { dailyCents: q.rental?.dailyCents, kmPackage: pkg, kmPrices: { [priceKey]: q.km?.perDayCents }, maxDiscountPct: pricingSettings(companyId).max_discount_pct,
    fees: (q.fees || []).filter((f) => f.perDay).map((f) => ({ code: f.code, name: f.name, cents: f.unitCents, perDay: true, qty: f.qty })),
    periodRates: q.rental?.periodRates || undefined, // 102: tarifa semanal/mensal congelada na proposta (só existe se a opção estava ligada)
    ...(season ? { season } : {}),
    ...(calendar ? { calendar } : {}) }; // 183: só com acréscimo de calendário (congelado na proposta ou das diárias novas)
  // km livre exige 3 diárias no motor; para a conta proporcional usamos o preço de referência (1.000 km/dia)
  const calc = calculateQuote({ ...base, kmPackage: pkg === 'livre' && days < 3 ? '1000' : pkg, days });
  const prot = q.protection?.cents && q.days ? Math.round((q.protection.cents * days) / q.days) : 0;
  const out = { totalCents: calc.totalCents + prot, subtotalCents: calc.subtotalCents, feesCents: calc.feesCents, protectionCents: prot, discountPct: calc.discount.pct };
  if (calc.rental.season) out.season = { cents: calc.rental.season.cents, dayPcts: calc.rental.season.dayPcts, hits: calc.rental.season.hits };
  if (calc.rental.calendar) out.calendar = { cents: calc.rental.calendar.cents, dayPctBp: calc.rental.calendar.dayPctBp }; // 183
  return out;
}

/**
 * 183: acréscimo de calendário de cada diária para o cálculo congelado (mesma ideia de frozenSeason). As diárias JÁ
 * cobertas pela proposta usam o % CONGELADO nela (q.rental.calendar.dayPctBp; proposta sem acréscimo = 0, mesmo que a
 * regra tenha sido ligada ou mudada depois — reserva aprovada e proposta emitida não mudam). As diárias A MAIS
 * (prorrogação) são venda nova: usam a regra de calendário da empresa de agora (desligada = sem acréscimo).
 * Nenhuma diária com acréscimo → undefined (nada muda).
 */
function frozenCalendar(companyId, q, days, { startAt = null } = {}) {
  const frozen = Array.isArray(q.rental?.calendar?.dayPctBp) ? q.rental.calendar.dayPctBp : [];
  const dias = Array.isArray(q.rental?.calendar?.dias) ? q.rental.calendar.dias : [];
  const qDays = Number.isInteger(q.days) && q.days > 0 ? q.days : 0;
  const extra = days > qDays && startAt ? calendarioDaCotacao(companyId, startAt + qDays * 86400, days - qDays) : undefined;
  const dayPctBp = Array.from({ length: days }, (_, i) => (i < qDays ? Number(frozen[i]) || 0 : Number(extra?.dayPctBp?.[i - qDays]) || 0));
  if (!dayPctBp.some((x) => x)) return undefined;
  return { dayPctBp, dias: Array.from({ length: days }, (_, i) => (i < qDays ? dias[i] || null : extra?.dias?.[i - qDays] || null)) };
}

/**
 * 115: % de temporada de cada diária para o cálculo congelado. As diárias JÁ cobertas pela proposta (q.days) usam o %
 * congelado nela (q.rental.season.dayPcts; sem temporada na proposta = 0). As diárias A MAIS (prorrogação) usam as
 * temporadas cadastradas agora, pela data (retirada + i dias, horário de Cuiabá) e categoria do pedido.
 * Nenhuma diária com % → undefined (nada muda).
 */
function frozenSeason(companyId, q, days, { startAt = null, categoryId = null } = {}) {
  const frozen = Array.isArray(q.rental?.season?.dayPcts) ? q.rental.season.dayPcts : [];
  const qDays = Number.isInteger(q.days) && q.days > 0 ? q.days : 0;
  const extra = days > qDays && startAt ? seasonDaysFor(companyId, categoryId ?? q.vehicle?.category_id, startAt + qDays * 86400, days - qDays) : undefined;
  const dayPcts = Array.from({ length: days }, (_, i) => (i < qDays ? Number(frozen[i]) || 0 : Number(extra?.dayPcts?.[i - qDays]) || 0));
  if (!dayPcts.some((x) => x)) return undefined;
  const hits = [...(qDays && days > 0 ? (q.rental?.season?.hits || []).map((h) => ({ ...h, frozen: true })) : []), ...(extra?.hits || [])];
  return { dayPcts, hits };
}

/**
 * 102: proposta congelada EFETIVA do pedido. Sem troca de categoria aprovada, é a proposta aprovada (quote_json).
 * Com troca aprovada, os preços do veículo novo congelados na última troca (diária, km, proteção, adicionais por dia);
 * adicionais únicos continuam os da proposta. Usada na prorrogação, no fechamento e numa nova troca.
 */
export function effectiveQuote(r) {
  const q = parse(r.quote_json);
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rent_category_changes'").get()) return q;
  const c = db.prepare("SELECT calc_json FROM rent_category_changes WHERE reservation_id = ? AND status = 'aprovada' ORDER BY decided_at DESC, id DESC LIMIT 1").get(r.id);
  const nq = c ? parse(c.calc_json).detail?.new_quote : null;
  if (!nq) return q;
  return { ...q, rental: nq.rental, km: nq.km, protection: nq.protection, days: nq.days, fees: [...(nq.fees || []), ...(q.fees || []).filter((f) => !f.perDay)] };
}

/** Valor dos dias a mais da prorrogação: total(novos dias) − total(dias atuais), com os preços congelados. */
export function extensionCalc(companyId, r, newEnd) {
  const q = effectiveQuote(r); // 102: com troca de categoria aprovada, os preços congelados da troca
  const oldDays = countDays(r.start_at * 1000, r.end_at * 1000);
  const newDays = countDays(r.start_at * 1000, newEnd * 1000);
  const pkg = String(q.km?.package ?? '');
  const ctx = { startAt: r.start_at, categoryId: r.category_id };
  const a = frozenTotal(companyId, q, oldDays, ctx);
  const b = frozenTotal(companyId, q, newDays, ctx);
  return {
    old_days: oldDays, new_days: newDays, added_days: newDays - oldDays, amount_cents: b.totalCents - a.totalCents,
    detail: { daily_cents: q.rental?.dailyCents, km_per_day_cents: q.km?.perDayCents, km_label: q.km?.label, discount_old_pct: a.discountPct, discount_new_pct: b.discountPct,
      rental_km_delta_cents: b.subtotalCents - a.subtotalCents, fees_delta_cents: b.feesCents - a.feesCents, protection_delta_cents: b.protectionCents - a.protectionCents,
      franchise_km_new: KM_PACKAGES[pkg]?.perDay != null ? KM_PACKAGES[pkg].perDay * newDays : null,
      // 115: só com a opção de temporada ligada E alguma diária numa temporada (desligada = detalhe idêntico ao de sempre)
      ...(a.season || b.season ? { season_old_cents: a.season?.cents || 0, season_new_cents: b.season?.cents || 0, season_new_day_pcts: b.season?.dayPcts || [], season_hits: b.season?.hits || [] } : {}) },
  };
}

function extRow(companyId, id) {
  const e = db.prepare('SELECT * FROM rent_extensions WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!e) throw fail('NAO_ENCONTRADO', 'Prorrogação não encontrada', 404);
  return e;
}
const extView = (e) => e && ({ ...e, calc: parse(e.calc_json), calc_json: undefined, status_label: EXT_STATUS[e.status],
  requested_by_name: e.requested_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(e.requested_by) : null,
  decided_by_name: e.decided_by ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(e.decided_by) : null });

export function listExtensions(companyId, { reservationId = null, status = '', scope = null } = {}) {
  const rows = comTeto(`SELECT e.*, r.code AS reservation_code, r.customer_name FROM rent_extensions e JOIN reservation_requests r ON r.id = e.reservation_id
      WHERE e.company_id = ? AND (? IS NULL OR e.reservation_id = ?) AND (? = '' OR e.status = ?)${reservationScopeSql(scope, 'r')} ORDER BY e.id DESC`, [companyId, reservationId, reservationId, status, status], 300);
  return levarTeto(rows, rows.map(extView));
}

/** Simula (sem gravar) ou pede a prorrogação. Funcionário com reservas.criar. */
export function requestExtension(companyId, actor, reservationId, b = {}, { simulate = false } = {}) {
  userOnly(actor, 'A prorrogação é pedida por um funcionário (o Lion encaminha para a equipe).');
  requirePerm(actor, 'reservas.criar');
  const r = resv.getRequest(companyId, reservationId);
  if (!EXT_OK.includes(r.status)) throw fail('RESERVA_NAO_ATIVA', 'Só dá para prorrogar pedido aprovado ou confirmado');
  if (hasClosing(r.id)) throw fail('LOCACAO_FECHADA', 'Esta locação já foi fechada');
  if (db.prepare("SELECT 1 FROM rent_extensions WHERE reservation_id = ? AND status = 'pendente'").get(r.id)) throw fail('PRORROGACAO_PENDENTE', 'Já existe uma prorrogação aguardando decisão para este pedido', 409);
  const newEnd = parseTs(b.new_end_at, 'Nova devolução');
  if (!newEnd || newEnd <= r.end_at) throw fail('DATA_INVALIDA', 'A nova devolução precisa ser depois da devolução atual');
  if (newEnd - r.start_at > 365 * 86400) throw fail('DATA_INVALIDA', 'Locação de no máximo 365 dias');
  const calc = extensionCalc(companyId, r, newEnd);
  const av = resv.availability(companyId, { categoryId: r.category_id, startAt: r.end_at, endAt: newEnd, excludeId: r.id });
  const out = { reservation: { id: r.id, code: r.code, end_at: r.end_at }, new_end_at: newEnd, ...calc, availability: av };
  if (simulate) return out;
  const reason = txt(b.reason, 500);
  const k = activeContract(companyId, r.id);
  const id = Number(db.prepare(`INSERT INTO rent_extensions (company_id, reservation_id, contract_id, old_end_at, new_end_at, old_days, new_days, amount_cents, calc_json, reason, requested_by, requested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, r.id, k?.id || null, r.end_at, newEnd, calc.old_days, calc.new_days, calc.amount_cents, JSON.stringify(calc), reason, actor.user.id, now()).lastInsertRowid);
  resvEvent(r, actor, 'prorrogacao_pedida', `Nova devolução ${fmt(newEnd)} (+${calc.added_days} dia(s), ${brl(calc.amount_cents)})${reason ? ` — ${reason}` : ''}`);
  return { ...extView(extRow(companyId, id)), availability: av };
}

const brl = (c) => `R$ ${(Number(c || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const fmt = (ts) => { const d = new Date((ts + CUIABA) * 1000); const p = (x) => String(x).padStart(2, '0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; };
export { brl, fmt };
/** Registro no histórico do pedido (reservation_events) + auditoria. */
export function resvEvent(r, actor, action, justification) {
  db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
    VALUES (?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, ?)`).run(r.id, r.company_id, String(actor.user.id), actor.user.name || null, action, r.status, r.status, r.version, String(justification || '').slice(0, 1000), now());
  audit(r.company_id, actorRef(actor), `locacao.${action}`, 'reservation', r.id, { code: r.code });
}

/**
 * Decisão HUMANA da prorrogação (reservas.aprovar). Aprovar: confere a vaga (sem vaga, só com
 * overbooking=true e justificativa), muda a devolução prevista do pedido e da saída do carro em aberto
 * e, se pedido, emite o aditivo de prazo (contratos.emitir) e lança a cobrança em aberto (financeiro.editar).
 */
export function decideExtension(companyId, actor, id, b = {}) {
  userOnly(actor, 'Somente um funcionário decide a prorrogação.');
  requirePerm(actor, 'reservas.aprovar', 'Você não tem permissão para aprovar prorrogações.');
  const e = extRow(companyId, id);
  if (e.status !== 'pendente') throw fail('STATUS_INVALIDO', `Esta prorrogação está "${EXT_STATUS[e.status]}"`);
  const decision = b.decision === 'aprovar' ? 'aprovar' : b.decision === 'rejeitar' ? 'rejeitar' : null;
  if (!decision) throw fail('DECISAO_INVALIDA', 'Escolha aprovar ou rejeitar');
  const note = txt(b.justification, 500);
  if (!note || note.length < 3) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Escreva a justificativa da decisão');
  const r = resv.getRequest(companyId, e.reservation_id);
  if (decision === 'rejeitar') {
    db.prepare("UPDATE rent_extensions SET status = 'rejeitada', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(actor.user.id, now(), note, e.id);
    resvEvent(r, actor, 'prorrogacao_rejeitada', note);
    return extView(extRow(companyId, e.id));
  }
  if (!EXT_OK.includes(r.status)) throw fail('RESERVA_NAO_ATIVA', 'O pedido não está mais aprovado/confirmado');
  if (r.end_at !== e.old_end_at) throw fail('PEDIDO_MUDOU', 'A devolução do pedido mudou depois deste pedido de prorrogação. Cancele e peça de novo.', 409);
  if (hasClosing(r.id)) throw fail('LOCACAO_FECHADA', 'Esta locação já foi fechada');
  const av = resv.availability(companyId, { categoryId: r.category_id, startAt: e.old_end_at, endAt: e.new_end_at, excludeId: r.id });
  const overbook = !av.ok;
  const obReason = txt(b.overbooking_reason, 500);
  if (overbook && !(b.overbooking === true || b.overbooking === 'true' || b.overbooking === 1)) {
    throw Object.assign(fail('SEM_DISPONIBILIDADE', `Não há carro livre da categoria no período a mais (${av.occupied} reservado(s), ${av.blocked} bloqueado(s) de ${av.capacity}). Para aprovar assim mesmo, marque "overbooking consciente" com a justificativa.`, 409), { availability: av });
  }
  if (overbook && (!obReason || obReason.length < 10)) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Overbooking: explique como a vaga será resolvida (mínimo 10 letras)');
  const wantAmend = b.issue_amendment === true || b.issue_amendment === 'true';
  const wantCharge = b.generate_charge === true || b.generate_charge === 'true';
  const k = activeContract(companyId, r.id);
  if (wantAmend) {
    requirePerm(actor, 'contratos.emitir', 'Você não tem permissão para emitir o aditivo de prazo.');
    if (!k || !['aceito', 'assinado'].includes(k.status)) throw fail('CONTRATO_NAO_VIGENTE', 'O aditivo de prazo só pode ser emitido para contrato aceito ou assinado');
  }
  if (wantCharge) requirePerm(actor, 'financeiro.editar', 'Você não tem permissão para lançar a cobrança no Financeiro.');
  const t = now();
  return db.transaction(() => {
    db.prepare('UPDATE reservation_requests SET end_at = ?, updated_at = ? WHERE id = ? AND company_id = ?').run(e.new_end_at, t, r.id, companyId);
    db.prepare("UPDATE fleet_uses SET end_date = ?, updated_at = ? WHERE company_id = ? AND reservation_id = ? AND returned_at IS NULL AND kind IN ('locacao','substituto')").run(isoDay(e.new_end_at), t, companyId, r.id);
    let amendmentId = null; let finId = null;
    if (wantAmend) {
      const a = issueAmendment(companyId, actor, k.id, {
        type: 'alteracao_prazo', effective_date: isoDay(t),
        description: `Fica prorrogada a locação: a devolução do veículo, prevista para ${fmt(e.old_end_at)}, passa para ${fmt(e.new_end_at)} (de ${e.old_days} para ${e.new_days} diárias), mantidos os preços e as demais condições do contrato.`,
        value_delta_cents: e.amount_cents || null,
      });
      amendmentId = a.id;
    }
    if (wantCharge && e.amount_cents > 0) {
      const doc = customerDoc(companyId, r);
      if (!doc) throw fail('DOC_OBRIGATORIO', 'O pedido não tem CPF/CNPJ do cliente para lançar a cobrança');
      const fe = createEntry(companyId, actor, { audience: 'cliente', doc, name: r.customer_name, description: `Prorrogação da locação ${r.code} (+${e.new_days - e.old_days} diária(s))`,
        ref: k?.number || r.code, amount: e.amount_cents / 100, due_date: isoDay(t), plate: plateOf(companyId, r.id), source: 'rent_prorrogacao', source_ref: `prorr:${e.id}` });
      finId = fe.id;
    }
    db.prepare(`UPDATE rent_extensions SET status = 'aprovada', decided_by = ?, decided_at = ?, decision_note = ?, overbooking = ?, overbooking_reason = ?, amendment_id = ?, fin_entry_id = ?, contract_id = COALESCE(contract_id, ?) WHERE id = ?`)
      .run(actor.user.id, t, note, overbook ? 1 : 0, overbook ? obReason : null, amendmentId, finId, k?.id || null, e.id);
    resvEvent(resv.getRequest(companyId, r.id), actor, 'prorrogacao_aprovada', `Devolução ${fmt(e.old_end_at)} → ${fmt(e.new_end_at)} (${brl(e.amount_cents)})${overbook ? ` — OVERBOOKING: ${obReason}` : ''} — ${note}`);
    return extView(extRow(companyId, e.id));
  })();
}

export function cancelExtension(companyId, actor, id, reason) {
  userOnly(actor);
  requirePerm(actor, 'reservas.criar');
  const e = extRow(companyId, id);
  if (e.status !== 'pendente') throw fail('STATUS_INVALIDO', 'Só prorrogação pendente pode ser cancelada');
  if (e.requested_by !== actor.user.id && !can(actor, 'reservas.aprovar')) throw new PermissionError('Só quem pediu ou quem aprova reservas pode cancelar.');
  const why = txt(reason, 300);
  if (!why || why.length < 3) throw fail('JUSTIFICATIVA_OBRIGATORIA', 'Escreva o motivo do cancelamento');
  db.prepare("UPDATE rent_extensions SET status = 'cancelada', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(actor.user.id, now(), why, e.id);
  resvEvent(resv.getRequest(companyId, e.reservation_id), actor, 'prorrogacao_cancelada', why);
  return extView(extRow(companyId, e.id));
}

/** CPF/CNPJ do cliente do pedido (cadastro do CRM primeiro). */
export function customerDoc(companyId, r) {
  const c = r.customer_id ? db.prepare('SELECT doc FROM customers WHERE id = ? AND company_id = ? AND anonymized_at IS NULL').get(r.customer_id, companyId) : null;
  return String(c?.doc || r.customer_doc || '').replace(/\D/g, '') || null;
}
/** Placa do último carro de locação ligado ao pedido (para a rentabilidade). */
export function plateOf(companyId, reservationId) {
  return db.prepare(`SELECT v.plate FROM fleet_uses u JOIN fleet_vehicles v ON v.id = u.vehicle_id WHERE u.company_id = ? AND u.reservation_id = ? AND u.kind IN ('locacao','substituto')
    ORDER BY u.id DESC LIMIT 1`).pluck().get(companyId, reservationId) || null;
}

// ======================================================================= lista de espera
export const WAIT_STATUS = { aguardando: 'Aguardando vaga', avisado: 'Cliente avisado', convertido: 'Virou pedido de reserva', desistiu: 'Desistiu / encerrado' };
export function listWaitlist(companyId, { status = 'abertos' } = {}) {
  resv.sweepExpired();
  const rows = comTeto(`SELECT w.*, c.name AS category_name, r.code AS reservation_code FROM rent_waitlist w LEFT JOIN vehicle_categories c ON c.id = w.category_id
      LEFT JOIN reservation_requests r ON r.id = w.reservation_id
      WHERE w.company_id = ? AND (? = '' OR (? = 'abertos' AND w.status IN ('aguardando','avisado')) OR w.status = ?) ORDER BY w.start_at`, [companyId, status, status, status], 500);
  return levarTeto(rows, rows.map((w) => {
    const open = ['aguardando', 'avisado'].includes(w.status);
    const av = open ? resv.availability(companyId, { categoryId: w.category_id, startAt: w.start_at, endAt: w.end_at }) : null;
    return { ...w, status_label: WAIT_STATUS[w.status], has_room: !!av?.ok, availability: av, past: w.end_at < now() };
  }));
}
export function addWaitlist(companyId, actor, b = {}) {
  userOnly(actor);
  requirePerm(actor, 'reservas.criar');
  const cat = category(companyId, b.category_id);
  if (!cat) throw fail('CATEGORIA_INVALIDA', 'Escolha a categoria');
  const start = parseTs(b.start_at, 'Retirada'); const end = parseTs(b.end_at, 'Devolução');
  if (!start || !end || end <= start) throw fail('PERIODO_INVALIDO', 'A devolução precisa ser depois da retirada');
  const name = txt(b.customer_name, 120);
  if (!name) throw fail('CLIENTE_OBRIGATORIO', 'Informe o nome do cliente');
  const phone = String(b.customer_phone || '').replace(/\D/g, '').slice(0, 15) || null;
  const doc = String(b.customer_doc || '').replace(/\D/g, '').slice(0, 14) || null;
  conferirPedidoNovo(companyId, actor, { customer_doc: doc, customer_phone: phone }, 'incluí-lo na lista de espera'); // 197
  const cust = doc ? db.prepare('SELECT id FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').pluck().get(companyId, doc) : null;
  const t = now();
  const id = Number(db.prepare(`INSERT INTO rent_waitlist (company_id, category_id, start_at, end_at, customer_name, customer_phone, customer_doc, customer_id, notes, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(companyId, cat.id, start, end, name, phone, doc, cust || null, txt(b.notes, 1000), actor.user.id, t, actor.user.id, t).lastInsertRowid);
  audit(companyId, actorRef(actor), 'locacao.espera_incluida', 'rent_waitlist', id, { categoria: cat.name });
  return listWaitlist(companyId, { status: '' }).find((w) => w.id === id);
}
function waitRow(companyId, id) {
  const w = db.prepare('SELECT * FROM rent_waitlist WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!w) throw fail('NAO_ENCONTRADO', 'Registro da lista de espera não encontrado', 404);
  return w;
}
export function setWaitStatus(companyId, actor, id, status, notes) {
  userOnly(actor);
  requirePerm(actor, 'reservas.criar');
  const w = waitRow(companyId, id);
  if (!['aguardando', 'avisado', 'desistiu'].includes(status)) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  if (w.status === 'convertido') throw fail('JA_CONVERTIDO', 'Este registro já virou pedido de reserva');
  const n = txt(notes, 500);
  db.prepare('UPDATE rent_waitlist SET status = ?, notes = CASE WHEN ? IS NULL THEN notes ELSE trim(COALESCE(notes, \'\') || char(10) || ?) END, updated_by = ?, updated_at = ? WHERE id = ?')
    .run(status, n, n, actor.user.id, now(), w.id);
  audit(companyId, actorRef(actor), 'locacao.espera_situacao', 'rent_waitlist', w.id, { status });
  return listWaitlist(companyId, { status: '' }).find((x) => x.id === w.id);
}
/** Converte em pedido de reserva (aguardando análise humana, como qualquer pedido). */
export function convertWaitlist(companyId, actor, id, b = {}) {
  userOnly(actor);
  requirePerm(actor, 'reservas.criar');
  const w = waitRow(companyId, id);
  if (!['aguardando', 'avisado'].includes(w.status)) throw fail('SITUACAO_INVALIDA', 'Este registro não está mais aguardando');
  conferirPedidoNovo(companyId, actor, { customer_id: w.customer_id, customer_doc: w.customer_doc, customer_phone: w.customer_phone }, 'abrir reserva nova para ele'); // 197
  const model = db.prepare('SELECT id, category_id FROM vehicle_models WHERE id = ? AND company_id = ?').get(Number(b.model_id), companyId);
  if (!model || model.category_id !== w.category_id) throw fail('VEICULO_INVALIDO', 'Escolha um veículo da mesma categoria');
  return db.transaction(() => {
    const r = resv.createRequest(companyId, actor, {
      customer_name: w.customer_name, customer_phone: w.customer_phone, customer_doc: w.customer_doc, model_id: model.id,
      start_at: w.start_at, end_at: w.end_at, km_package: b.km_package, protection: b.protection || null, fees: b.fees || [],
      notes: `Veio da lista de espera (#${w.id}).${w.notes ? ` ${w.notes}` : ''}`.slice(0, 2000),
    });
    if (w.customer_id) db.prepare('UPDATE reservation_requests SET customer_id = COALESCE(customer_id, ?) WHERE id = ?').run(w.customer_id, r.id);
    db.prepare("UPDATE rent_waitlist SET status = 'convertido', reservation_id = ?, updated_by = ?, updated_at = ? WHERE id = ?").run(r.id, actor.user.id, now(), w.id);
    audit(companyId, actorRef(actor), 'locacao.espera_convertida', 'rent_waitlist', w.id, { reserva: r.code });
    return { reservation: { id: r.id, code: r.code, status: r.status } };
  })();
}
