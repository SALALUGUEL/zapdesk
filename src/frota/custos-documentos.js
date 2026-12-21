// ---------------------------------------------------------------------------
// 149: seguro e IPVA/licenciamento como CUSTO DO CARRO, a partir dos documentos do veículo (P-57, decisão do dono
// em 20/12/2026: "seguro e IPVA são custos do carro e devem estar vinculados ao veículo").
//
// FUNÇÃO ÚNICA do cálculo (usada pela 📈 Rentabilidade, pelo TCO da ficha do carro, pelo TCO por carro do BI e pela
// Precificação — todos chamam profitability(), que chama docCostsByVehicle()):
//  - entram os documentos do carro (fleet_vehicle_docs) do tipo seguro, IPVA e CRLV (licenciamento), não cancelados,
//    com valor > 0. Substituídos contam (são as apólices/exercícios anteriores, também pagos).
//  - RATEIO pela vigência do documento, mês a mês: cada mês inteiro da vigência recebe a mesma parte; mês parcial,
//    a fração dos dias daquele mês. Apólice anual de R$ 3.600 = R$ 300 por mês; IPVA do exercício 2026 = valor ÷ 12
//    em cada mês de 2026. Um período qualquer recebe a soma das partes dos dias dele.
//  - vigência: início/fim informados (valid_from/valid_to) → exercício (IPVA/CRLV: 01/01 a 31/12 do ano) →
//    (documentos antigos de seguro) emissão até vencimento, SINALIZADO → sem vigência: o valor inteiro cai no mês da
//    data do documento (emissão, ou vencimento, ou o dia do lançamento), SINALIZADO.
//  - sem contar em dobro: o "custo fixo mensal" do carro passa a ser parcela, rastreador e outros (sem seguro e IPVA);
//    conta a pagar ligada ao documento (fin_entries.vehicle_doc_id) ou gerada por ele (source 'frota_doc') é o
//    PAGAMENTO do documento e não soma de novo na Rentabilidade (o custo é o do documento).
//  - 150 (P-64): a APÓLICE de 🛡️ Sinistros e seguros é DIVIDIDA AUTOMATICAMENTE entre os carros cobertos e a parte de
//    cada carro entra no seguro dele (src/frota/apolice-divisao.js). Documento de seguro LIGADO à apólice
//    (fleet_vehicle_docs.insurance_policy_id) não entra (a divisão substitui); documento sobreposto ainda não ligado conta
//    junto e mostra o aviso para a pessoa ligar (o sistema não supõe). A conta a pagar do prêmio (fin_entry_id) nunca é
//    custo do carro.
// Este arquivo só calcula (sem migração e sem rota): a migração e as rotas ficam em src/frota/custo-carro.js (149) e
// src/frota/apolice-coletiva.js (150).
// Documentação: docs/FROTA.md › "Seguro e IPVA no custo do carro" e docs/RENTABILIDADE.md.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { hasColumn } from '../core/migrate.js';
import { policySharesByVehicle } from './apolice-divisao.js'; // 150: parte de cada carro nas apólices

/** Tipos de documento que viram custo do carro e o grupo em que entram. */
export const DOC_COST_KINDS = { seguro: 'seguro', ipva: 'impostos', crlv: 'impostos' };
export const DOC_COST_GROUPS = { seguro: 'Seguro', impostos: 'IPVA e licenciamento' };
export const BASIS_LABELS = {
  vigencia: 'Vigência informada',
  exercicio: 'Exercício (01/01 a 31/12)',
  emissao_vencimento: 'Sem vigência informada: usada a emissão até o vencimento',
  sem_vigencia: 'Sem vigência: valor inteiro no mês da data do documento',
};

const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const parts = (iso) => iso.split('-').map(Number);
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m de 1 a 12
const pad = (n) => String(n).padStart(2, '0');
const lastOfMonth = (iso) => { const [y, m] = parts(iso); return `${y}-${pad(m)}-${pad(dim(y, m))}`; };
const isoOf = (unix) => new Date((Number(unix) - 4 * 3600) * 1000).toISOString().slice(0, 10);
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

/** "Meses-equivalentes" entre a e b (inclusivo): cada dia vale 1 ÷ dias do mês dele. Mês inteiro = 1. */
export function monthUnits(a, b) {
  if (!a || !b || a > b) return 0;
  let [y, m, d] = parts(a);
  const [by, bm, bd] = parts(b);
  let total = 0;
  for (let guard = 0; guard < 1200; guard += 1) {
    const n = dim(y, m);
    const last = y === by && m === bm;
    total += ((last ? bd : n) - d + 1) / n;
    if (last) break;
    m += 1; if (m > 12) { m = 1; y += 1; }
    d = 1;
  }
  return total;
}

/** Vigência usada no rateio do documento: { from, to, basis, flag }. */
export function docPeriod(d) {
  const y = Number(d.exercise_year);
  const ex = Number.isInteger(y) && y >= 1990 && y <= 2200;
  if (d.valid_from && d.valid_to && d.valid_to >= d.valid_from) {
    return { from: d.valid_from, to: d.valid_to, basis: ex && d.valid_from === `${y}-01-01` && d.valid_to === `${y}-12-31` ? 'exercicio' : 'vigencia', flag: null };
  }
  if (ex) return { from: `${y}-01-01`, to: `${y}-12-31`, basis: 'exercicio', flag: null };
  if (d.kind === 'seguro' && d.issued_date && d.due_date && d.due_date > d.issued_date) {
    return { from: d.issued_date, to: d.due_date, basis: 'emissao_vencimento', flag: 'Vigência deduzida da emissão e do vencimento: informe o início e o fim da vigência' };
  }
  const point = d.issued_date || d.due_date || (d.created_at ? isoOf(d.created_at) : null);
  if (!point) return { from: null, to: null, basis: 'sem_vigencia', flag: 'Sem vigência nem data: não entra no custo' };
  return { from: `${point.slice(0, 7)}-01`, to: lastOfMonth(point), basis: 'sem_vigencia', flag: `Sem vigência: o valor inteiro entra no mês de ${brDate(point).slice(3)}` };
}

/** Parte do valor do documento que cai no período [from, to] (centavos, arredondado). */
export function docShare(d, from, to) {
  const amount = Number(d.amount_cents) || 0;
  if (!(amount > 0)) return 0;
  const p = docPeriod(d);
  if (!p.from) return 0;
  const total = monthUnits(p.from, p.to);
  if (!total) return 0;
  const a = p.from > from ? p.from : from;
  const b = p.to < to ? p.to : to;
  if (a > b) return 0;
  return Math.round(amount * monthUnits(a, b) / total);
}

/** Valor por mês do documento (mês inteiro dentro da vigência). */
export function docMonthly(d) {
  const p = docPeriod(d);
  const u = p.from ? monthUnits(p.from, p.to) : 0;
  return u && d.amount_cents > 0 ? Math.round(d.amount_cents / Math.max(1, u)) : null;
}

const extraCols = () => ['valid_from', 'valid_to', 'exercise_year', 'insurance_policy_id'].map((c) => (hasColumn('fleet_vehicle_docs', c) ? c : `NULL AS ${c}`)).join(', ');

/** Documentos de custo (seguro/IPVA/CRLV, não cancelados, com valor) da empresa, opcionalmente de um carro. */
export function costDocs(companyId, vehicleId = null) {
  if (!has('fleet_vehicle_docs')) return [];
  const kinds = Object.keys(DOC_COST_KINDS);
  return db.prepare(`SELECT id, vehicle_id, kind, number, issued_date, due_date, amount_cents, notes, status, created_at, ${extraCols()}
    FROM fleet_vehicle_docs WHERE company_id = ? AND status != 'cancelado' AND amount_cents > 0 AND kind IN (${kinds.map(() => '?').join(',')})
    ${vehicleId ? 'AND vehicle_id = ?' : ''} ORDER BY id`).all(companyId, ...kinds, ...(vehicleId ? [Number(vehicleId)] : []));
}

const empty = () => ({ seguro_cents: 0, impostos_cents: 0, total_cents: 0, sinalizados: 0, apolice_cents: 0 });

/**
 * Custo de seguro e IPVA/licenciamento por carro no período (Map vehicle_id → { seguro_cents, impostos_cents,
 * total_cents, sinalizados, apolice_cents }). only = Set de ids visíveis (escopo de unidade) ou null.
 * 150: seguro_cents inclui a parte do carro nas apólices (apolice_cents); documento ligado à apólice não soma.
 */
export function docCostsByVehicle(companyId, from, to, only = null) {
  const out = new Map();
  if (!from || !to || from > to) return out;
  for (const d of costDocs(companyId)) {
    if (only && !only.has(d.vehicle_id)) continue;
    if (d.insurance_policy_id) continue; // 150: a parte da apólice (divisão automática) substitui o documento ligado
    const share = docShare(d, from, to);
    if (!share) continue;
    const o = out.get(d.vehicle_id) || empty();
    o[`${DOC_COST_KINDS[d.kind]}_cents`] += share;
    o.total_cents += share;
    if (docPeriod(d).flag) o.sinalizados += 1;
    out.set(d.vehicle_id, o);
  }
  for (const [vid, x] of policySharesByVehicle(companyId, from, to, only)) {
    const o = out.get(vid) || empty();
    o.seguro_cents += x.cents; o.apolice_cents += x.cents; o.total_cents += x.cents; o.sinalizados += x.sinalizados;
    out.set(vid, o);
  }
  return out;
}

/**
 * Condição SQL que tira da Rentabilidade o pagamento de documento (ligado ou gerado por ele) e (150) a conta a pagar do
 * prêmio da apólice (fin_entry_id da apólice, ou gerada por ela: source 'seguro' / source_ref 'apolice:N'), mesmo que
 * alguém tenha posto a placa nela: o custo é a divisão automática da apólice. 156: e a parcela do prêmio lançada à mão no
 * Financeiro e ligada à apólice por uma pessoa (fin_entries.insurance_policy_id).
 */
export function finDocPaymentClause() {
  const linked = has('fin_entries') && hasColumn('fin_entries', 'vehicle_doc_id');
  const pol = has('fleet_insurance_policies') ? " AND id NOT IN (SELECT fin_entry_id FROM fleet_insurance_policies WHERE fin_entry_id IS NOT NULL) AND COALESCE(source_ref, '') NOT LIKE 'apolice:%'" : '';
  // 156: parcela do prêmio lançada à mão e LIGADA à apólice (fin_entries.insurance_policy_id, confirmação humana) também sai
  const polPay = has('fin_entries') && hasColumn('fin_entries', 'insurance_policy_id') ? ' AND insurance_policy_id IS NULL' : '';
  return ` AND source != 'frota_doc'${linked ? ' AND vehicle_doc_id IS NULL' : ''}${pol}${polPay}`;
}
