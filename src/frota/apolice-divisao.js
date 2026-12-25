// ---------------------------------------------------------------------------
// 150: DIVISÃO AUTOMÁTICA DO PRÊMIO DA APÓLICE entre os carros (P-64, decisão do dono em 20/12/2026: "o prêmio da apólice
// de seguro coletiva deve ser dividido automaticamente entre os carros").
//
// Faz parte da FUNÇÃO ÚNICA do custo de seguro/IPVA por carro (src/frota/custos-documentos.js › docCostsByVehicle), usada
// pela 📈 Rentabilidade, pelo TCO da ficha, pelo TCO do BI e pela Precificação. Só calcula (sem rota e sem migração: elas
// ficam em src/frota/apolice-coletiva.js).
//
// Regras:
//  - VALOR DO DIA: o mesmo rateio da 149 — o prêmio é dividido pela vigência mês a mês (cada mês inteiro da vigência recebe
//    a mesma parte; o dia vale a parte do mês ÷ dias daquele mês). Apólice anual de R$ 12.000 = R$ 1.000 por mês.
//  - Em cada dia, o valor do dia é dividido IGUALMENTE entre os carros cobertos naquele dia:
//      · lista da apólice (fleet_insurance_policy_vehicles): o carro está coberto do dia em que entrou na lista (added_at;
//        os carros cadastrados junto com a apólice contam desde o início da vigência) até a véspera do dia em que saiu
//        (removed_at). O carro que entra/sai no meio da vigência só leva os dias dele.
//      · apólice com UM carro só na lista (qualquer abrangência, ex.: "por veículo"): o prêmio todo é desse carro, pela
//        vigência inteira.
//      · apólice "de frota" SEM nenhum carro na lista: os carros ATIVOS da frota da empresa naquele dia (desde a compra
//        ou o cadastro; até a véspera da venda/baixa; carro vendido/inativo sem data de venda sai na data da última
//        alteração). SINALIZADO: o sistema deduziu quem estava coberto — confira e cadastre a lista na apólice.
//      · dia sem nenhum carro coberto (lista vazia naquele dia): o valor do dia fica "sem carro" (não entra em nenhum
//        carro) e a apólice fica SINALIZADA.
//  - APÓLICE CANCELADA: conta até a data do cancelamento (inclusive). O valor por dia continua o da vigência original.
//  - ARREDONDAMENTO: as partes de cada apólice no período são calculadas exatas e arredondadas pelo maior resto: o total
//    fecha (soma das partes = valor da apólice no período, em centavos) e a diferença de centavos vai para o(s) carro(s)
//    com a maior fração — empate: o de menor id (determinístico).
//  - Apólice sem prêmio informado não divide nada.
//  - Isolamento: só apólices e carros da empresa (company_id).
// Documentação: docs/FROTA.md › "Apólice coletiva dividida entre os carros".
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { hasColumn } from '../core/migrate.js';
import { monthUnits } from './custos-documentos.js';

const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1; // inclusivo
export const isoOf = (unix) => new Date((Number(unix) - 4 * 3600) * 1000).toISOString().slice(0, 10); // dia em Cuiabá
const maxD = (a, b) => (a > b ? a : b);
const monthEnd = (iso) => { const [y, m] = iso.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const minD = (a, b) => (a < b ? a : b);

export const MODES = {
  unico: 'Um carro só: o prêmio todo é dele',
  lista: 'Dividido igualmente entre os carros da lista, dia a dia',
  frota_ativa: 'Apólice de frota sem lista: dividido entre os carros ativos da frota em cada dia (deduzido — confira)',
  sem_carro: 'Sem carro na apólice: nada a dividir',
};
/** Tolerância para considerar o carro "cadastrado junto com a apólice" (conta desde o início da vigência). */
const CREATED_WITH_POLICY_S = 600;

/** Fim efetivo: apólice cancelada conta até o dia do cancelamento (inclusive), sem passar do fim da vigência. */
export function effectiveEnd(p) {
  if (p.status === 'cancelada' && p.canceled_at) { const c = isoOf(p.canceled_at); return c < p.start_date ? addDays(p.start_date, -1) : minD(c, p.end_date); }
  return p.end_date;
}

/** Apólices da empresa com prêmio (> 0). */
export function premiumPolicies(cid) {
  if (!has('fleet_insurance_policies')) return [];
  return db.prepare('SELECT * FROM fleet_insurance_policies WHERE company_id = ? AND COALESCE(premium_cents, 0) > 0 ORDER BY id').all(cid);
}

/** Linhas da lista da apólice (carros da mesma empresa), inclusive as retiradas. */
function listRows(p) {
  return db.prepare(`SELECT pv.vehicle_id, pv.added_at, pv.removed_at FROM fleet_insurance_policy_vehicles pv
    JOIN fleet_vehicles v ON v.id = pv.vehicle_id AND v.company_id = ? WHERE pv.policy_id = ? ORDER BY pv.id`).all(p.company_id, p.id);
}

/** Carros ativos da frota (para apólice de frota sem lista): intervalos [entrada, véspera da saída]. */
function fleetIntervals(cid, cache) {
  if (cache && cache.has(cid)) return cache.get(cid);
  const cols = ['purchase_date', 'sale_date'].map((c) => (hasColumn('fleet_vehicles', c) ? c : `NULL AS ${c}`)).join(', ');
  const out = db.prepare(`SELECT id, status, created_at, updated_at, ${cols} FROM fleet_vehicles WHERE company_id = ?`).all(cid).map((v) => {
    const from = v.purchase_date || isoOf(v.created_at);
    const exit = v.sale_date || (['vendido', 'inativo'].includes(v.status) ? isoOf(v.updated_at) : null);
    return { vehicle_id: v.id, from, to: exit ? addDays(exit, -1) : '9999-12-31' };
  }).filter((x) => x.from <= x.to);
  if (cache) cache.set(cid, out);
  return out;
}

/**
 * Cobertura da apólice: { mode, from, to (fim efetivo), intervals: [{ vehicle_id, from, to }], flag }.
 * cache: Map opcional (carros ativos da frota por empresa) para reaproveitar entre apólices.
 */
// 224 (P-222a): os cruzamentos lançamento × apólice e documento × apólice procuravam os períodos do carro percorrendo
// TODOS os períodos de cada apólice a cada par. Índice por carro, montado uma vez por cobertura (mesma ordem de antes).
const porCarro = new WeakMap();
const SEM_PERIODO = Object.freeze([]);
/** Períodos da cobertura `cov` para o carro (na ordem de `cov.intervals`). */
export function intervalsOfVehicle(cov, vehicleId) {
  let m = porCarro.get(cov);
  if (!m) {
    m = new Map();
    for (const x of cov.intervals) { const a = m.get(x.vehicle_id); if (a) a.push(x); else m.set(x.vehicle_id, [x]); }
    porCarro.set(cov, m);
  }
  return m.get(vehicleId) || SEM_PERIODO;
}

export function policyCoverage(p, cache = null) {
  const from = p.start_date;
  const to = effectiveEnd(p);
  const rows = has('fleet_insurance_policy_vehicles') ? listRows(p) : [];
  const ids = [...new Set(rows.map((r) => r.vehicle_id))];
  if (ids.length === 1) return { mode: 'unico', from, to, intervals: [{ vehicle_id: ids[0], from, to }], flag: null };
  if (ids.length > 1) {
    const intervals = rows.map((r) => {
      const a = r.added_at <= (p.created_at || 0) + CREATED_WITH_POLICY_S ? from : maxD(from, isoOf(r.added_at));
      const b = r.removed_at ? addDays(isoOf(r.removed_at), -1) : to;
      return { vehicle_id: r.vehicle_id, from: a, to: minD(b, to) };
    }).filter((x) => x.from <= x.to);
    return { mode: 'lista', from, to, intervals, flag: null };
  }
  if (p.scope === 'frota') {
    return { mode: 'frota_ativa', from, to, intervals: fleetIntervals(p.company_id, cache).map((x) => ({ ...x, from: maxD(x.from, from), to: minD(x.to, to) })).filter((x) => x.from <= x.to),
      flag: 'Apólice de frota sem carros na lista: dividida entre os carros ativos da frota em cada dia (o sistema deduziu) — cadastre a lista na apólice' };
  }
  return { mode: 'sem_carro', from, to, intervals: [], flag: 'Apólice sem carro: o prêmio não entra em nenhum carro' };
}

/** Trechos [a, b] com o mesmo conjunto de carros cobertos, dentro de [from, to]. */
function segments(cov, from, to) {
  const a0 = maxD(from, cov.from), b0 = minD(to, cov.to);
  if (a0 > b0) return [];
  const cuts = new Set([a0, addDays(b0, 1)]);
  for (const x of cov.intervals) {
    if (x.from > a0 && x.from <= b0) cuts.add(x.from);
    const nx = addDays(x.to, 1);
    if (nx > a0 && nx <= b0) cuts.add(nx);
  }
  const pts = [...cuts].sort();
  const out = [];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i], b = addDays(pts[i + 1], -1);
    const ids = [...new Set(cov.intervals.filter((x) => x.from <= a && x.to >= a).map((x) => x.vehicle_id))].sort((m, n) => m - n);
    out.push({ from: a, to: b, ids });
  }
  return out;
}

/** Maior resto: arredonda as partes exatas fechando o total (empate → menor id). */
export function roundShares(exact) {
  const entries = [...exact.entries()].sort((a, b) => a[0] - b[0]);
  const total = Math.round(entries.reduce((s, [, x]) => s + x, 0) + 1e-9);
  const base = entries.map(([id, x]) => { const f = Math.floor(x + 1e-9); return { id, cents: f, frac: x - f }; });
  let left = total - base.reduce((s, x) => s + x.cents, 0);
  const order = [...base].sort((a, b) => b.frac - a.frac || a.id - b.id);
  for (let i = 0; left > 0 && i < order.length; i += 1, left -= 1) order[i].cents += 1;
  return new Map(base.map((x) => [x.id, x.cents]));
}

/**
 * Divisão da apólice no período [from, to]: { mode, flag, total_cents, unassigned_cents, shares: Map vehicle_id →
 * { cents, days, units } }. units = meses-equivalentes cobertos (para o valor mensal).
 */
export function policySplit(p, from, to, cache = null) {
  const cov = policyCoverage(p, cache);
  const prem = Number(p.premium_cents) || 0;
  const totalUnits = monthUnits(p.start_date, p.end_date);
  const exact = new Map(); const info = new Map();
  let unassigned = 0;
  if (prem > 0 && totalUnits > 0 && from && to && from <= to) {
    for (const s of segments(cov, from, to)) {
      const u = monthUnits(s.from, s.to);
      const value = prem * u / totalUnits;
      if (!s.ids.length) { unassigned += value; continue; }
      for (const id of s.ids) {
        exact.set(id, (exact.get(id) || 0) + value / s.ids.length);
        const o = info.get(id) || { days: 0, units: 0 };
        o.days += daysBetween(s.from, s.to); o.units += u;
        info.set(id, o);
      }
    }
  }
  const rounded = roundShares(exact);
  const shares = new Map([...rounded.entries()].map(([id, cents]) => [id, { cents, ...info.get(id) }]));
  const un = Math.round(unassigned);
  const flag = cov.flag || (un > 0 ? 'Há dias da vigência sem nenhum carro na lista: essa parte do prêmio não entra em nenhum carro' : null);
  return { mode: cov.mode, flag, total_cents: [...rounded.values()].reduce((s, x) => s + x, 0), unassigned_cents: un, shares };
}

/**
 * Parte das apólices de cada carro no período (Map vehicle_id → { cents, sinalizados, items: [{ policy_id, policy_number,
 * cents }] }). only = Set de ids visíveis (escopo de unidade) ou null — a divisão é sempre entre TODOS os carros cobertos
 * (o escopo só esconde as linhas).
 */
export function policySharesByVehicle(cid, from, to, only = null) {
  const out = new Map();
  if (!from || !to || from > to) return out;
  const cache = new Map();
  for (const p of premiumPolicies(cid)) {
    if (p.start_date > to || effectiveEnd(p) < from) continue;
    const s = policySplit(p, from, to, cache);
    for (const [vid, x] of s.shares) {
      if (only && !only.has(vid)) continue;
      if (!x.cents) continue;
      const o = out.get(vid) || { cents: 0, sinalizados: 0, items: [] };
      o.cents += x.cents;
      if (s.flag) o.sinalizados += 1;
      o.items.push({ policy_id: p.id, policy_number: p.policy_number, cents: x.cents });
      out.set(vid, o);
    }
  }
  return out;
}

// ---------------------------------------------------------------- documento de seguro × apólice (sem contar em dobro)
const norm = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const insurerWord = (name) => (String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().match(/[A-Z0-9]{4,}/g) || []).filter((w) => !['SEGURO', 'SEGUROS', 'SEGURADORA', 'COMPANHIA', 'CIA', 'BRASIL', 'GERAIS'].includes(w))[0] || null;
export const DUP_REASONS = {
  numero: 'mesmo número de apólice',
  seguradora: 'período sobreposto e o documento cita a seguradora',
  periodo: 'período sobreposto com a apólice que cobre o carro',
};
export const DUP_TEXT = (n) => `Este documento parece ser a parte deste carro na apólice coletiva ${n} — ligue para não contar em dobro`;

/** O carro está (ou esteve) coberto pela apólice? */
export function policyCoversVehicle(p, vehicleId, cache = null) {
  return policyCoverage(p, cache).intervals.some((x) => x.vehicle_id === Number(vehicleId));
}

/**
 * Prováveis duplicados: documento de seguro do carro (com valor, não cancelado, ainda NÃO ligado a apólice) que parece a
 * mesma cobertura de uma apólice com prêmio que cobre o carro. Regra (o sistema não supõe: conta os dois e mostra o aviso
 * até a pessoa ligar): mesmo número de apólice; ou vigências sobrepostas (com ou sem a seguradora citada no documento).
 * docs: lista de documentos (de costDocs) — filtra os de seguro.
 */
export function probableDuplicates(cid, docs, docPeriod) {
  const seg = docs.filter((d) => d.kind === 'seguro' && !d.insurance_policy_id && d.status !== 'cancelado' && d.amount_cents > 0);
  if (!seg.length) return [];
  const cache = new Map();
  const pols = premiumPolicies(cid).map((p) => ({ p, cov: policyCoverage(p, cache) }));
  const out = [];
  for (const d of seg) {
    const per = docPeriod(d);
    for (const { p, cov } of pols) {
      const mine = intervalsOfVehicle(cov, d.vehicle_id);
      if (!mine.length) continue;
      const nd = norm(d.number), np = norm(p.policy_number);
      const sameNumber = nd.length >= 4 && np.length >= 4 && (nd === np || (Math.min(nd.length, np.length) >= 5 && (nd.includes(np) || np.includes(nd))));
      const overlap = per.from && mine.some((x) => per.from <= x.to && per.to >= x.from);
      if (!sameNumber && !overlap) continue;
      const w = insurerWord(p.insurer_name);
      const cites = w && norm(`${d.number || ''} ${d.notes || ''}`).includes(w);
      const reason = sameNumber ? 'numero' : cites ? 'seguradora' : 'periodo';
      out.push({ doc_id: d.id, vehicle_id: d.vehicle_id, policy_id: p.id, policy_number: p.policy_number, insurer_name: p.insurer_name, scope: p.scope, reason, reason_label: DUP_REASONS[reason], text: DUP_TEXT(p.policy_number) });
    }
  }
  return out;
}

/**
 * Apólices (com prêmio) que cobrem o carro e a parte dele em cada uma, na vigência inteira (até o cancelamento):
 * [{ policy_id, policy_number, insurer_name, scope, status, mode, mode_label, collective, from, to, days, cents,
 * monthly_cents, in_force, flag, current_month_cents }]. in_force = cobre o carro hoje; monthly_cents = média por mês coberto;
 * current_month_cents = parte do carro no mês de hoje (mês inteiro).
 */
export function vehiclePolicyParts(cid, vehicleId, today) {
  const vid = Number(vehicleId);
  const cache = new Map();
  const out = [];
  for (const p of premiumPolicies(cid)) {
    const cov = policyCoverage(p, cache);
    const mine = cov.intervals.filter((x) => x.vehicle_id === vid);
    if (!mine.length) continue;
    const s = policySplit(p, p.start_date, effectiveEnd(p), cache);
    const x = s.shares.get(vid) || { cents: 0, days: 0, units: 0 };
    const inForce = !!today && mine.some((m) => m.from <= today && m.to >= today);
    out.push({
      policy_id: p.id, policy_number: p.policy_number, insurer_name: p.insurer_name, scope: p.scope, status: p.status, mode: s.mode, mode_label: MODES[s.mode],
      collective: s.mode !== 'unico', from: p.start_date, to: effectiveEnd(p), premium_cents: p.premium_cents, days: x.days, cents: x.cents,
      monthly_cents: x.units > 0 ? Math.round(x.cents / x.units) : null, in_force: inForce, flag: s.flag,
      // parte do carro no mês de hoje (mês inteiro), para o "por mês agora" da ficha
      current_month_cents: inForce ? (policySplit(p, `${today.slice(0, 8)}01`, monthEnd(today), cache).shares.get(vid)?.cents ?? 0) : 0,
    });
  }
  return out;
}
