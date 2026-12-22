// ---------------------------------------------------------------------------
// Calendário de HORAS ÚTEIS compartilhado (rodada 2 do SAL CORE, migração 108_horas_uteis em src/horas-uteis.js).
//
//  - EXPEDIENTE por empresa (company_settings "horas_uteis_expediente", JSON): para cada dia da semana
//    (0 = domingo … 6 = sábado) uma lista de faixas ["08:00","12:00"]; dia sem faixa = sem expediente.
//    NÃO HÁ EXPEDIENTE PADRÃO: enquanto a empresa não salvar o seu, o calendário é "não configurado" e
//    todas as funções devolvem o tempo CORRIDO (exatamente como antes).
//  - FERIADOS: (a) os nacionais de data fixa, se a empresa marcar "considerar feriados nacionais";
//    (b) os feriados/dias sem expediente que a empresa cadastra — na MESMA tabela de feriados do Jurídico
//    (legal_holidays, migração 063_juridico_prazos_feriados), marcados pela coluna `expediente`
//    (0 = só prazos do Jurídico, como sempre; 1 = Jurídico e expediente; 2 = só expediente).
//    O sistema não inventa feriados estaduais/municipais: quem cadastra é a empresa.
//  - Fuso: Cuiabá/MT, UTC−4 fixo (sem horário de verão desde 2019), o mesmo usado no resto da plataforma.
//
// Quem usa (sempre como OPÇÃO, desligada por padrão — desligada, nada muda):
//    SLA do atendimento (src/atendimento-avancado.js), SLA das aprovações (src/governanca.js),
//    sugestão de vencimento das obrigações fiscais (src/fiscal.js) e dos prazos das licitações (src/licitacoes/tender.js).
//
// Este arquivo NÃO registra migração (é importado por módulos carregados antes do Jurídico); a migração,
// a configuração e as rotas ficam em src/horas-uteis.js. Documentação: docs/HORAS-UTEIS.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { companySetting } from './tenancy.js';

export const SETTING_KEY = 'horas_uteis_expediente';
/** Opções dos módulos (company_settings, '1' = ligada). Todas desligadas por padrão. */
export const OPTIONS = {
  horas_uteis_atendimento_sla: 'Atendimento: contar o SLA (1ª resposta e resolução) só em horas úteis',
  horas_uteis_governanca_sla: 'Governança: contar o SLA das aprovações só em horas úteis',
  horas_uteis_fiscal_sugestao: 'Fiscal: sugerir o dia útil quando o vencimento cair em feriado (só sugestão)',
  horas_uteis_licitacoes_sugestao: 'Licitações: sugerir prazos considerando também os feriados cadastrados (só sugestão)',
};
export const WEEKDAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
export const UTC_OFFSET_MIN = -240; // Cuiabá (UTC−4)

/**
 * Feriados nacionais de DATA FIXA (dias de folga nacional para o expediente comum):
 *  Lei 662/1949, art. 1º, na redação da Lei 10.607/2002 — 01/01, 21/04, 01/05, 07/09, 02/11, 15/11 e 25/12
 *  (https://www.planalto.gov.br/ccivil_03/leis/l0662.htm, consultada em 19/12/2026);
 *  Lei 6.802/1980 — 12/10; Lei 14.759/2023 — 20/11 (a partir de 2024).
 * Carnaval, Sexta-feira Santa e Corpus Christi NÃO entram: não são feriados nacionais por lei federal para o
 * expediente comum (dependem de lei municipal/estadual ou são ponto facultativo). A empresa cadastra os locais.
 */
export function nationalFixedHolidays(year) {
  const out = new Map([['01-01', 'Confraternização Universal'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'], ['09-07', 'Independência do Brasil'],
    ['10-12', 'Nossa Senhora Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'], ['12-25', 'Natal']].map(([md, n]) => [`${year}-${md}`, n]));
  if (year >= 2024) out.set(`${year}-11-20`, 'Dia Nacional de Zumbi e da Consciência Negra');
  return out;
}

/**
 * 172 (decisão delegada de 21/12/2026, P-44): Páscoa pelo algoritmo de Meeus/Jones/Butcher (calendário gregoriano) —
 * cálculo astronômico/eclesiástico, não regra legal. Devolve AAAA-MM-DD.
 */
export function easterDate(year) {
  const a = year % 19; const b = Math.floor(year / 100); const c = year % 100; const d = Math.floor(b / 4); const e = b % 4;
  const f = Math.floor((b + 8) / 25); const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7; const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
/**
 * 172 (P-44): feriados de CUIABÁ/MT, só os com fonte oficial verificável (consultadas em 21/12/2026):
 *  - Lei Municipal de Cuiabá nº 1.077, de 02/04/1968, art. 1º — "São feriados municipais [...] 08 de abril e 08 de
 *    dezembro, dia de Corpus Christi e Sexta Feira da Paixão." (Câmara Municipal de Cuiabá:
 *    https://legislativo.camaracuiaba.mt.gov.br/Arquivo/Documents/legislacao/html/L10771968.html);
 *  - Lei Municipal nº 5.576, de 24/08/2012 — declara feriado municipal o dia 8 de dezembro (revoga a Lei 4.672/2004,
 *    que o tinha feito ponto facultativo) (https://legislativo.camaracuiaba.mt.gov.br/legislacao/norma.aspx?id=9738);
 *  - Lei Federal nº 9.093/1995, art. 2º — feriados religiosos municipais, "neste incluída a Sexta-Feira da Paixão"
 *    (https://www.planalto.gov.br/ccivil_03/leis/l9093.htm).
 * Datas móveis: Sexta-feira da Paixão = Páscoa − 2 dias; Corpus Christi = Páscoa + 60 dias.
 * Carnaval e Quarta-feira de Cinzas NÃO entram: são ponto facultativo nos decretos da Prefeitura (não feriado).
 * Mato Grosso — feriado ESTADUAL (200, P-196e; fontes oficiais consultadas em 22/12/2026):
 *  - Lei Estadual nº 7.879, de 27/12/2002 (D.O. 27/12/2002), art. 1º — "Fica instituído o dia 20 de novembro, data do
 *    aniversário da morte de Zumbi dos Palmares e Dia Nacional da Consciência Negra, como feriado estadual."
 *    (Assembleia Legislativa de MT: https://www.al.mt.gov.br/norma-juridica/urn:lex:br;mato.grosso:estadual:lei.ordinaria:2002-12-27;7879);
 *  - Decreto Estadual nº 1.787, de 17/12/2025 (feriados de 2026) e Decreto nº 2.376, de 15/12/2026 (feriados de 2027),
 *    Diário Oficial de MT (iomat.mt.gov.br): só listam feriados nacionais e pontos facultativos; o 20/11 aparece como
 *    "feriado nacional" e o 8 de abril (aniversário de Cuiabá) é municipal.
 *  Conclusão: o único feriado estadual é o 20/11, que desde 2024 já é nacional (Lei 14.759/2023) e por isso já entra em
 *  nationalFixedHolidays — NENHUMA data estadual a mais foi cadastrada (cadastrar de novo só duplicaria o dia). Ponto
 *  facultativo do Estado (Carnaval, Servidor Público, vésperas) não é feriado e não entra. Nada disto mexe no acréscimo
 *  de tarifa (src/tarifa-calendario.js), que segue só com os feriados nacionais de data fixa definidos pelo dono.
 */
export function cuiabaHolidays(year) {
  const p = easterDate(year);
  return new Map([
    [`${year}-04-08`, 'Fundação de Cuiabá (Lei Municipal 1.077/1968)'],
    [addDaysIso(p, -2), 'Sexta-feira da Paixão (Lei Municipal 1.077/1968; Lei 9.093/1995)'],
    [addDaysIso(p, 60), 'Corpus Christi (Lei Municipal 1.077/1968)'],
    [`${year}-12-08`, 'Nossa Senhora da Conceição (Leis Municipais 1.077/1968 e 5.576/2012)'],
  ].sort((x, y) => x[0].localeCompare(y[0])));
}

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMin = (hm) => { const m = HM.exec(String(hm || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
export const addDaysIso = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekdayOf = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
/** Data local (AAAA-MM-DD) de um instante em segundos. */
export const localDate = (ts, off = UTC_OFFSET_MIN) => new Date((ts + off * 60) * 1000).toISOString().slice(0, 10);
/** Início do dia local (segundos). */
export const dayStartTs = (iso, off = UTC_OFFSET_MIN) => Date.parse(`${iso}T00:00:00Z`) / 1000 - off * 60;

/**
 * Valida e normaliza o expediente. Aceita { dias: { "1": [["08:00","12:00"], ["13:00","18:00"]], ... }, feriados_nacionais }.
 * Faixas em ordem, sem sobreposição, fim depois do início; pelo menos um dia com expediente.
 */
export function normalizeConfig(raw = {}) {
  const dias = {};
  let any = false;
  for (let w = 0; w < 7; w++) {
    const list = Array.isArray(raw?.dias?.[w] ?? raw?.dias?.[String(w)]) ? (raw.dias[w] ?? raw.dias[String(w)]) : [];
    if (list.length > 4) throw fail('EXPEDIENTE_INVALIDO', `${WEEKDAYS[w]}: no máximo 4 faixas de horário`);
    const out = [];
    let last = -1;
    for (const f of list) {
      const [a, b] = Array.isArray(f) ? f : [f?.inicio, f?.fim];
      const s = toMin(a); const e = b === '24:00' ? 1440 : toMin(b);
      if (s == null || e == null) throw fail('EXPEDIENTE_INVALIDO', `${WEEKDAYS[w]}: horário inválido (use HH:MM)`);
      if (e <= s) throw fail('EXPEDIENTE_INVALIDO', `${WEEKDAYS[w]}: o fim da faixa precisa ser depois do início`);
      if (s < last) throw fail('EXPEDIENTE_INVALIDO', `${WEEKDAYS[w]}: faixas em ordem e sem sobreposição`);
      last = e;
      out.push([a, b]);
    }
    if (out.length) any = true;
    dias[w] = out;
  }
  if (!any) throw fail('EXPEDIENTE_INVALIDO', 'Informe o expediente de pelo menos um dia da semana');
  const sim = (v) => v === true || v === 1 || v === '1' || v === 'true';
  return { dias, feriados_nacionais: raw?.feriados_nacionais !== false && raw?.feriados_nacionais !== '0' && raw?.feriados_nacionais !== 0,
    feriados_cuiaba: sim(raw?.feriados_cuiaba) }; // 172 (P-44): feriados municipais de Cuiabá com fonte (desligado se não marcado)
}

/** Expediente salvo da empresa (normalizado) ou null quando não configurado. */
export function getConfig(cid) {
  const s = companySetting(Number(cid), SETTING_KEY, null);
  if (!s) return null;
  try { return normalizeConfig(JSON.parse(s)); } catch { return null; }
}
export const optionOn = (cid, key) => companySetting(Number(cid), key, '0') === '1';

let holidayCol = null;
const hasHolidayCol = () => {
  if (holidayCol) return true;
  const t = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'legal_holidays'").get();
  holidayCol = !!(t && db.prepare('PRAGMA table_info(legal_holidays)').all().some((c) => c.name === 'expediente'));
  return holidayCol;
};
/** Feriados/dias sem expediente cadastrados pela empresa (legal_holidays com expediente 1 ou 2) entre duas datas: Map data → descrição. */
export function companyHolidays(cid, from, to) {
  const out = new Map();
  if (!hasHolidayCol()) return out;
  for (const h of db.prepare('SELECT date, end_date, description FROM legal_holidays WHERE company_id = ? AND archived_at IS NULL AND expediente IN (1, 2) AND date <= ? AND COALESCE(end_date, date) >= ?').all(Number(cid), to, from)) {
    for (let d = h.date, i = 0; d <= (h.end_date || h.date) && i < 400; d = addDaysIso(d, 1), i++) if (!out.has(d)) out.set(d, h.description);
  }
  return out;
}

/**
 * Calendário puro (testável): cfg normalizado + função holiday(iso) → descrição|null.
 * Devolve { configured, isHoliday, isWorkday, addMinutes, minutesBetween, addBusinessDays, nextBusinessDay, prevBusinessDay }.
 * Sem cfg (não configurado) tudo é tempo corrido / dia corrido.
 */
export function makeCalendar(cfg, holidayFn = () => null, off = UTC_OFFSET_MIN) {
  const years = new Map();
  const national = (iso) => { const y = Number(iso.slice(0, 4)); if (!years.has(y)) years.set(y, nationalFixedHolidays(y)); return years.get(y).get(iso) || null; };
  const cuiabaY = new Map(); // 172 (P-44)
  const cuiaba = (iso) => { const y = Number(iso.slice(0, 4)); if (!cuiabaY.has(y)) cuiabaY.set(y, cuiabaHolidays(y)); return cuiabaY.get(y).get(iso) || null; };
  const isHoliday = (iso) => (cfg?.feriados_nacionais ? national(iso) : null) || (cfg?.feriados_cuiaba ? cuiaba(iso) : null) || holidayFn(iso) || null;
  const ranges = (iso) => {
    if (!cfg || isHoliday(iso)) return [];
    return (cfg.dias[weekdayOf(iso)] || []).map(([a, b]) => [toMin(a), b === '24:00' ? 1440 : toMin(b)]);
  };
  const isWorkday = (iso) => (cfg ? ranges(iso).length > 0 : true);
  const MAX_DAYS = 3700;
  /** Soma `minutes` minutos úteis a partir do instante `ts` (segundos). */
  function addMinutes(ts, minutes) {
    if (!cfg) return ts + Math.round(minutes * 60);
    let left = minutes * 60; let cur = ts; let iso = localDate(ts, off);
    if (left <= 0) return ts;
    for (let i = 0; i < MAX_DAYS; i++, iso = addDaysIso(iso, 1)) {
      const base = dayStartTs(iso, off);
      for (const [s, e] of ranges(iso)) {
        const a = Math.max(base + s * 60, cur); const b = base + e * 60;
        if (b <= a) continue;
        if (b - a >= left) return Math.round(a + left);
        left -= b - a; cur = b;
      }
    }
    throw fail('CALENDARIO_SEM_EXPEDIENTE', 'Não há expediente suficiente no calendário para somar esse prazo');
  }
  /** Minutos úteis entre dois instantes (segundos); b < a → 0. */
  function minutesBetween(a, b) {
    if (!cfg) return Math.max(0, (b - a) / 60);
    if (b <= a) return 0;
    let tot = 0; let iso = localDate(a, off); const lastIso = localDate(b, off);
    for (let i = 0; i < MAX_DAYS && iso <= lastIso; i++, iso = addDaysIso(iso, 1)) {
      const base = dayStartTs(iso, off);
      for (const [s, e] of ranges(iso)) {
        const x = Math.max(base + s * 60, a); const y = Math.min(base + e * 60, b);
        if (y > x) tot += y - x;
      }
    }
    return tot / 60;
  }
  const nextBusinessDay = (iso) => { let d = iso; for (let i = 0; i < 400 && !isWorkday(d); i++) d = addDaysIso(d, 1); return d; };
  const prevBusinessDay = (iso) => { let d = iso; for (let i = 0; i < 400 && !isWorkday(d); i++) d = addDaysIso(d, -1); return d; };
  /** Soma n dias úteis (n negativo volta), excluindo o dia de partida. */
  function addBusinessDays(iso, n) {
    let d = iso.slice(0, 10); let left = Math.abs(n); const step = n < 0 ? -1 : 1;
    for (let i = 0; left > 0 && i < 5000; i++) { d = addDaysIso(d, step); if (isWorkday(d)) left -= 1; }
    return d;
  }
  /** 172 (P-38): o instante (segundos) está dentro do expediente? Sem expediente configurado: sempre true. */
  function isOpenAt(ts) {
    if (!cfg) return true;
    const iso = localDate(ts, off); const m = (ts - dayStartTs(iso, off)) / 60;
    return ranges(iso).some(([s, e]) => m >= s && m < e);
  }
  return { configured: !!cfg, isHoliday, isWorkday, isOpenAt, addMinutes, minutesBetween, addBusinessDays, nextBusinessDay, prevBusinessDay };
}

/** Calendário da empresa (expediente salvo + feriados nacionais fixos + feriados cadastrados). */
export function calendarFor(cid) {
  const cfg = getConfig(cid);
  const cache = new Map();
  const holidayFn = (iso) => {
    const y = iso.slice(0, 4);
    if (!cache.has(y)) cache.set(y, companyHolidays(cid, `${y}-01-01`, `${y}-12-31`));
    return cache.get(y).get(iso) || null;
  };
  return makeCalendar(cfg, holidayFn);
}

/**
 * Para os módulos: calendário quando a OPÇÃO `optionKey` estiver ligada E o expediente configurado; senão null
 * (o módulo segue com o cálculo de sempre).
 */
export function calendarIfOn(cid, optionKey) {
  if (!optionOn(cid, optionKey)) return null;
  const cal = calendarFor(cid);
  return cal.configured ? cal : null;
}

/** Dias "não úteis" para prazos de terceiros (órgão público): fim de semana ou feriado do calendário da empresa. */
export function holidayAwareWeekend(cid) {
  const cal = calendarFor(cid);
  return (iso) => { const w = weekdayOf(iso); return w === 0 || w === 6 || !!cal.isHoliday(iso); };
}
