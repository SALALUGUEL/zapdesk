// ---------------------------------------------------------------------------
// Contrato Master Fleet / CaaS (frente 167) — cálculos PUROS (sem banco), testáveis isoladamente.
// Datas/horas como texto local "AAAA-MM-DDTHH:MM" (horário de Cuiabá, como o resto do sistema); as contas usam
// esse texto como se fosse UTC, só para somar dias/meses sem depender do fuso do servidor.
//
// Tipos de renovação (manual LOCAVIA 19, "Dados Renovação Contrato"):
//  - mes_cheio : o período vai do início até o mesmo dia/hora do mês seguinte (01/06 → 01/07) e é cobrado INTEIRO.
//  - mensal    : o período termina no último dia do mês (23:59); mês quebrado é cobrado PRÓ-RATA pelos dias usados
//                (11/06 → 30/06 = 20 dias). Os seguintes vão do dia 1º ao último dia do mês.
//  - especifico: período de N dias (7, 15, 20…), cobrado inteiro.
// "Alongar o 1º período" (manual 19, Gerar Contratos): no mensal, o 1º contrato vai até o fim do mês SEGUINTE, para
// não cobrar só os dias restantes do mês corrente.
// Pró-rata (Tipo Pró-Rata): diária = valor do período ÷ 30 ("30 dias", padrão do manual) ou ÷ dias do mês ("mes",
// dias reais). Usada no mensal quebrado e no encerramento antes do fim do período (devolução antecipada).
// Tudo em centavos inteiros (Math.round no fim de cada linha).
// ---------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
const DT_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/;

/** Normaliza "AAAA-MM-DD[THH:MM]" (ou "DD/MM/AAAA HH:MM") → "AAAA-MM-DDTHH:MM"; inválido → null. */
export function normDt(v, defTime = '00:00') {
  let s = String(v ?? '').trim();
  const br = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?$/.exec(s);
  if (br) s = `${br[3]}-${br[2]}-${br[1]}${br[4] ? `T${br[4]}:${br[5]}` : ''}`;
  const m = DT_RE.exec(s);
  if (!m) return null;
  const hh = m[4] ?? defTime.slice(0, 2); const mi = m[5] ?? defTime.slice(3, 5);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +hh, +mi));
  if (Number.isNaN(d.getTime()) || d.getUTCDate() !== +m[3] || +hh > 23 || +mi > 59) return null;
  return fmt(d);
}
const toDate = (s) => { const m = DT_RE.exec(s); return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))); };
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
export const daysInMonth = (y, m0) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

export function addMonths(s, n) {
  const d = toDate(s);
  const y = d.getUTCFullYear(); const m = d.getUTCMonth() + n;
  const ty = y + Math.floor(m / 12); const tm = ((m % 12) + 12) % 12;
  const day = Math.min(d.getUTCDate(), daysInMonth(ty, tm));
  return fmt(new Date(Date.UTC(ty, tm, day, d.getUTCHours(), d.getUTCMinutes())));
}
export const addDays = (s, n) => fmt(new Date(toDate(s).getTime() + n * 86400000));
export const addMinutes = (s, n) => fmt(new Date(toDate(s).getTime() + n * 60000));
export function endOfMonth(s, plusMonths = 0) {
  const d = toDate(s);
  const y = d.getUTCFullYear(); const m = d.getUTCMonth() + plusMonths;
  const ty = y + Math.floor(m / 12); const tm = ((m % 12) + 12) % 12;
  return `${ty}-${pad(tm + 1)}-${pad(daysInMonth(ty, tm))}T23:59`;
}
/** Dias cobráveis entre dois instantes: dias começados (mínimo 1). 02/04 09:25 → 30/04 23:59 = 29. */
export function daysBetween(a, b) {
  const ms = toDate(b).getTime() - toDate(a).getTime();
  if (ms <= 0) return 0;
  return Math.max(1, Math.ceil(ms / 86400000 - 1e-9));
}
export const hoursBetween = (a, b) => { const ms = toDate(b).getTime() - toDate(a).getTime(); return ms <= 0 ? 0 : Math.ceil(ms / 3600000 - 1e-9); };
export const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // "AAAA-MM-DDTHH:MM" compara como texto

export const RENEWAL = { mes_cheio: 'Mês cheio', mensal: 'Mensal (pró-rata do mês quebrado)', especifico: 'Específico (N dias)' };
export const PRORATA = { 30: '30 dias (valor do período ÷ 30)', mes: 'Dias do mês (valor do período ÷ dias reais do mês)' };

/** Fim do período que começa em `start`. */
export function periodEnd(start, type, days = null, { alongar = false } = {}) {
  if (type === 'especifico') {
    const n = Number(days);
    if (!(Number.isInteger(n) && n > 0)) throw Object.assign(new Error('Informe o período (dias) da renovação específica'), { code: 'PERIODO_DIAS', status: 400 });
    return addDays(start, n);
  }
  if (type === 'mensal') {
    const firstOfMonth = start.slice(8) === '01T00:00';
    return endOfMonth(start, alongar && !firstOfMonth ? 1 : 0);
  }
  return addMonths(start, 1); // mes_cheio
}
/** Início do período seguinte ao que termina em `end`. */
export const nextStart = (end, type) => (type === 'mensal' ? addMinutes(end, 1) : end);

/** É um mês inteiro no mensal (do dia 1º 00:00 ao último dia 23:59)? */
const isFullMonth = (start, end) => start.slice(8) === '01T00:00' && end === endOfMonth(start);

/** Diária do pró-rata. base '30' → ÷30; 'mes' → ÷ dias do mês do início. */
export function dailyCents(periodCents, base, start) {
  const d = toDate(start);
  const div = String(base) === 'mes' ? daysInMonth(d.getUTCFullYear(), d.getUTCMonth()) : 30;
  return periodCents / div;
}

/**
 * Valor do período do contratinho.
 * c: { start_at, end_at, period_cents }, opts: { renewal_type, prorata_base, until } — `until` = devolução antes do fim.
 * Devolve { cents, days, full, daily_cents, rule }.
 */
export function periodCharge(c, { renewal_type = 'mes_cheio', prorata_base = '30', until = null } = {}) {
  const period = Number(c.period_cents) || 0;
  const daily = dailyCents(period, prorata_base, c.start_at);
  const fullDays = daysBetween(c.start_at, c.end_at);
  if (until && cmp(until, c.end_at) < 0) {
    const used = daysBetween(c.start_at, until);
    const cents = Math.min(period, Math.round(daily * used));
    return { cents, days: used, full: false, daily_cents: Math.round(daily), rule: 'pro_rata_devolucao' };
  }
  if (renewal_type === 'mensal' && !isFullMonth(c.start_at, c.end_at)) {
    const cents = Math.min(period, Math.round(daily * fullDays));
    return { cents, days: fullDays, full: false, daily_cents: Math.round(daily), rule: 'pro_rata_mes' };
  }
  return { cents: period, days: fullDays, full: true, daily_cents: fullDays ? Math.round(period / fullDays) : 0, rule: 'periodo_inteiro' };
}

export const KM_FRANQUIA_QUEBRADO = { inteira: 'Franquia inteira (como era até 22/12/2026)', proporcional: 'Proporcional aos dias cobrados' };

/**
 * Franquia de km do ciclo quando o período é cobrado PRÓ-RATA (frente 178, decisão delegada de 22/12/2026, P-167b).
 * mode 'proporcional': franquia × dias cobrados ÷ base do pró-rata (30, ou os dias do mês do início quando a base é
 * 'mes') — a MESMA proporção usada no valor do período. mode 'inteira' (ou período cobrado inteiro): a franquia toda.
 * ARREDONDAMENTO: para o km inteiro mais próximo (Math.round; meio km sobe), nunca acima da franquia do período.
 * Ex.: 3.000 km, 20 dias, base 30 → 2.000 km; 1.000 km, 20 dias de um mês de 31, base 'mes' → 645 km (645,16).
 * p: { franchise_km, mode, full, days, prorata_base, start_at }. Devolve { km, proporcional, days, base_days }.
 */
export function franchiseForPeriod(p) {
  const franchise = Math.max(0, Number(p.franchise_km) || 0);
  const days = Math.max(0, Number(p.days) || 0);
  if (p.mode !== 'proporcional' || p.full || !(franchise > 0)) return { km: franchise, proporcional: false, days, base_days: null };
  const d = toDate(p.start_at);
  const base = String(p.prorata_base) === 'mes' ? daysInMonth(d.getUTCFullYear(), d.getUTCMonth()) : 30;
  const km = Math.min(franchise, Math.round((franchise * days) / base));
  return { km, proporcional: km < franchise, days, base_days: base };
}

/**
 * Quilometragem do contratinho.
 * k: { start_km, end_km, franchise_km, km_cents, carry_in, accumulate, charge_excess, defer }.
 *  - accumulate (Acumular Franquia Km): sobra de franquia passa para o próximo período da mesma placa.
 *  - defer (Cobrar Km no Encerramento): no período não cobra; acumula o total para cobrar no encerramento.
 */
export function kmCharge(k) {
  const driven = k.end_km != null && k.start_km != null ? Math.max(0, Number(k.end_km) - Number(k.start_km)) : 0;
  const franchise = Math.max(0, Number(k.franchise_km) || 0);
  const carryIn = k.accumulate ? Math.max(0, Number(k.carry_in) || 0) : 0;
  const allowance = franchise + carryIn;
  const excessKm = franchise > 0 || carryIn > 0 ? Math.max(0, driven - allowance) : 0; // sem franquia = km livre
  const carryOut = k.accumulate ? Math.max(0, allowance - driven) : 0;
  const charge = k.charge_excess && !k.defer ? Math.round(excessKm * (Number(k.km_cents) || 0)) : 0;
  return { driven, franchise, carry_in: carryIn, excess_km: excessKm, carry_out: carryOut, cents: charge, deferred: !!(k.charge_excess && k.defer) };
}

/**
 * Serviço adicional do item, num ciclo.
 * s: { description, unit_cents, qty, pct_e2, per_daily, included, flexible, times_total, times_charged }
 * Devolve { cents, charge: bool, note }.
 */
export function serviceCharge(s, { period_cents = 0, days = 0 } = {}) {
  if (s.included) return { cents: 0, charge: false, note: 'incluído na tarifa' };
  if (s.flexible && Number(s.times_total) > 0 && Number(s.times_charged || 0) >= Number(s.times_total)) return { cents: 0, charge: false, note: 'parcelas já cobradas' };
  const qty = Math.max(0, Number(s.qty) || 0) || 1;
  let cents;
  if (Number(s.pct_e2) > 0) cents = Math.round((period_cents * Number(s.pct_e2)) / 10000);
  else cents = Math.round((Number(s.unit_cents) || 0) * qty * (s.per_daily ? Math.max(1, days) : 1));
  const note = s.flexible && Number(s.times_total) > 0 ? `parcela ${Number(s.times_charged || 0) + 1} de ${s.times_total}` : '';
  return { cents, charge: cents > 0, note };
}

/** Taxa administrativa: kind 'valor' (centavos fixos) | 'pct' (e2 sobre a base) | outro = nenhuma. */
export function adminFee(kind, value, baseCents) {
  if (!(Number(baseCents) > 0)) return 0;
  if (kind === 'valor') return Math.max(0, Math.round(Number(value) || 0));
  if (kind === 'pct') return Math.max(0, Math.round((Number(baseCents) * (Number(value) || 0)) / 10000));
  return 0;
}

/** Ajusta a data ao fim de semana: 'antecipar' (sexta), 'postergar' (segunda) ou 'manter'. data "AAAA-MM-DD". */
export function weekendAdjust(date, rule) {
  const d = new Date(`${date}T12:00:00Z`);
  const wd = d.getUTCDay();
  if (rule === 'antecipar' && (wd === 6 || wd === 0)) d.setUTCDate(d.getUTCDate() - (wd === 6 ? 1 : 2));
  else if (rule === 'postergar' && (wd === 6 || wd === 0)) d.setUTCDate(d.getUTCDate() + (wd === 6 ? 2 : 1));
  return d.toISOString().slice(0, 10);
}

/**
 * Vencimento da fatura: 1º vencimento (quando é a primeira) > dia fixo > nº de dias após a emissão > a própria emissão.
 * Depois aplica a regra de fim de semana da forma de pagamento principal.
 */
export function dueDate(issue, { first = false, first_due_date = null, fixed_due_day = null, due_days = null, weekend = 'manter' } = {}) {
  let due = issue;
  if (first && first_due_date && first_due_date >= issue) due = first_due_date;
  else if (Number(fixed_due_day) >= 1 && Number(fixed_due_day) <= 31) {
    const [y, m, d] = issue.split('-').map(Number);
    const day = Number(fixed_due_day);
    let ty = y; let tm = m - 1;
    if (d > day) { tm += 1; if (tm > 11) { tm = 0; ty += 1; } }
    due = `${ty}-${pad(tm + 1)}-${pad(Math.min(day, daysInMonth(ty, tm)))}`;
  } else if (Number(due_days) > 0) due = addDays(`${issue}T00:00`, Number(due_days)).slice(0, 10);
  return weekendAdjust(due, weekend);
}
