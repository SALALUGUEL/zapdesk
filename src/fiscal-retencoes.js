// ---------------------------------------------------------------------------
// Fiscal › Retenções na fonte em notas de SERVIÇOS TOMADOS (frente SAL TAX, migração 097).
//  Quando a SAL contrata um serviço (oficina, contabilidade, segurança, limpeza, frete...), a lei pode obrigá-la a
//  RETER parte do valor da nota (IRRF, PIS/COFINS/CSLL, INSS, ISS) e recolher em guia própria. Este módulo:
//   1) REGRAS DE RETENÇÃO cadastradas pela EMPRESA (com o contador): tributo, alíquota, base mínima, dispensa de
//      valor pequeno, competência pela emissão ou pelo pagamento, vencimento (dia, meses depois, dia útil), códigos
//      de serviço a que se aplica, referência legal informada e responsável pelo recolhimento. NENHUMA alíquota,
//      base ou prazo vem pré-preenchido: sem a alíquota, a regra fica "incompleta" e não calcula.
//   2) NOTA DE SERVIÇO TOMADO registrada por uma pessoa (CNPJ tomador do grupo, prestador, número, emissão, código do
//      serviço, valor bruto, deduções da base): o sistema SUGERE as regras que se aplicam; a pessoa escolhe, pode
//      ajustar um valor com justificativa, e o sistema grava o retido, o líquido a pagar ao prestador, a competência
//      e o vencimento de cada retenção. Cancelar só com motivo (nada é apagado).
//   3) RETIDO A RECOLHER por CNPJ, tributo e competência, com vencimento, guias registradas (Fiscal › Guias pagas,
//      tributos *_ret) e situação (a recolher, vencida, recolhida, parcial). Entra no calendário do Fiscal e no aviso
//      ao responsável (fiscal.js, calendarExtras/summaryExtras). CSV mensal para o escritório de contabilidade (também
//      vai no lote mensal da Contabilidade, src/contabil-lotes.js).
//  É CONFERÊNCIA GERENCIAL: o sistema não gera DARF/guia, não transmite EFD-Reinf/DCTFWeb e não decide se há retenção
//  — quem decide é a pessoa, com as regras do contador. Permissões: fiscal.ver (ver) e fiscal.gerenciar (regras,
//  notas, cancelar) — só pessoas (HUMAN_ONLY); o Lion não vê nem registra nada.
// Documentação: docs/FISCAL.md › "Retenções na fonte (serviços tomados)".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, fmtDoc, digits, isCnpj, isCpf, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { parseCents } from './caixa.js';
import { dueDate, today, TRIBUTOS, BUSINESS_RULES, calendarExtras, summaryExtras, responsibleRef, DEFAULT_ALERT_DAYS } from './fiscal.js';
import './financeiro.js'; // fin_entries (vínculo opcional com o pagamento ao prestador)

migration('097_fiscal_retencoes', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fiscal_wh_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    tributo TEXT NOT NULL,                       -- irrf | csrf | pis | cofins | csll | inss | iss | outro
    name TEXT NOT NULL,
    rate_ppm INTEGER,                            -- alíquota informada pela empresa (partes por milhão: 1,5% = 15000); NULL = incompleta
    min_base_cents INTEGER,                      -- só retém se a base for maior ou igual (opcional)
    min_tax_cents INTEGER,                       -- dispensa quando o valor retido ficar abaixo (opcional)
    competence_basis TEXT,                       -- emissao | pagamento (NULL = incompleta)
    due_day INTEGER, last_business_day INTEGER NOT NULL DEFAULT 0, month_offset INTEGER NOT NULL DEFAULT 1,
    business_rule TEXT NOT NULL DEFAULT 'nenhuma',
    service_codes TEXT,                          -- códigos de serviço (separados por vírgula); vazio = sugerir para qualquer serviço
    legal_ref TEXT,                              -- referência informada pela empresa/contador
    note TEXT,
    responsible_user_id INTEGER, alert_days INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    checked_by INTEGER, checked_at INTEGER,      -- conferida com o contador
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_wh_rules ON fiscal_wh_rules(company_id, active);
  CREATE TABLE IF NOT EXISTS fiscal_service_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER NOT NULL,                  -- CNPJ tomador (legal_entities)
    supplier_doc TEXT NOT NULL, supplier_name TEXT NOT NULL,
    number TEXT NOT NULL, series TEXT,
    issue_date TEXT NOT NULL, paid_date TEXT,
    service_code TEXT, description TEXT, city TEXT,
    gross_cents INTEGER NOT NULL,
    base_deduction_cents INTEGER NOT NULL DEFAULT 0, -- deduções da base (ex.: materiais), informadas
    withheld_cents INTEGER NOT NULL DEFAULT 0,
    net_cents INTEGER NOT NULL,                  -- líquido a pagar ao prestador
    fin_entry_id INTEGER,                        -- pagamento no Financeiro (opcional)
    status TEXT NOT NULL DEFAULT 'registrada',   -- registrada | cancelada
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_snotes ON fiscal_service_notes(company_id, entity_id, issue_date);
  CREATE TABLE IF NOT EXISTS fiscal_service_note_wh (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    note_id INTEGER NOT NULL REFERENCES fiscal_service_notes(id),
    rule_id INTEGER REFERENCES fiscal_wh_rules(id),
    tributo TEXT NOT NULL,
    base_cents INTEGER NOT NULL, rate_ppm INTEGER, amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL,                        -- retido | dispensado | abaixo_base
    manual INTEGER NOT NULL DEFAULT 0, manual_reason TEXT,
    competence TEXT, due_date TEXT,              -- NULL enquanto a nota (competência pelo pagamento) não foi paga
    responsible_user_id INTEGER, alert_days INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_fiscal_snote_wh ON fiscal_service_note_wh(company_id, tributo, competence);
  CREATE INDEX IF NOT EXISTS idx_fiscal_snote_wh_note ON fiscal_service_note_wh(note_id);`);
});

// ========================================================================== CONSTANTES E UTILITÁRIOS
export const WH_TRIBUTOS = {
  irrf: 'IRRF', csrf: 'PIS/COFINS/CSLL (retenção conjunta)', pis: 'PIS', cofins: 'COFINS', csll: 'CSLL', inss: 'INSS', iss: 'ISS', outro: 'Outro',
};
/** Tributo da guia (Fiscal › Guias pagas) de cada retenção. */
export const PAYMENT_TRIBUTO = Object.fromEntries(Object.keys(WH_TRIBUTOS).map((k) => [k, `${k}_ret`]));
export const COMPETENCE_BASES = { emissao: 'Pela data de emissão da nota', pagamento: 'Pela data do pagamento ao prestador' };
export const WH_STATUS = { retido: 'Retido', dispensado: 'Dispensado (valor abaixo do mínimo)', abaixo_base: 'Não retido (base abaixo do mínimo)' };
export const NOTE_STATUS = { registrada: 'Registrada', cancelada: 'Cancelada' };
export const PAYABLE_STATUS = { aguardando: 'Aguardando o pagamento da nota', a_recolher: 'A recolher', vencida: 'Vencida', parcial: 'Recolhida em parte', recolhida: 'Recolhida' };
const AVISO = 'Conferência gerencial: alíquotas, bases, dispensas e prazos são os cadastrados pela empresa com o contador. O sistema não gera guia nem transmite EFD-Reinf/DCTFWeb.';

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const dec = (c) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const pctLabel = (ppm) => (ppm == null ? null : (ppm / 10000).toLocaleString('pt-BR', { maximumFractionDigits: 4 }));
/** "1,5" → 15000 (partes por milhão). Vazio → null. */
export function parseRate(v, label = 'Alíquota') {
  if (v === '' || v == null) return null;
  const s = String(v).trim().replace('%', '').replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(s)) throw fail('PERCENTUAL_INVALIDO', `${label}: use um número de 0 a 100 (até 4 casas decimais)`);
  const n = Number(s);
  if (n <= 0 || n > 100) throw fail('PERCENTUAL_INVALIDO', `${label}: use um número maior que 0 e até 100`);
  return Math.round(n * 10000);
}
const money = (v, label) => (v === '' || v == null ? null : parseCents(v, { label }));
const codesOf = (s) => String(s || '').split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o Fiscal. O Lion não vê nem registra retenções.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!['fiscal.ver', 'fiscal.gerenciar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver o Fiscal');
  return u;
}
function manager(actor) {
  const u = human(actor);
  requirePerm(actor, 'fiscal.gerenciar', 'Sem permissão: cadastrar regras e notas de serviços tomados (precisa de "Fiscal: gerenciar")');
  return u;
}
const who = (u) => ({ type: 'user', id: u.id });
function entityRow(cid, id) {
  if (id === '' || id == null) {
    const d = db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid);
    if (!d) throw fail('SEM_EMPRESA', 'Cadastre a empresa do grupo (CNPJ) em Ajustes › 🏢 Empresas e unidades');
    return d;
  }
  const e = db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw fail('EMPRESA_INVALIDA', 'Empresa do grupo não encontrada');
  return e;
}
const entityName = (e) => (e ? `${e.fantasia || e.razao} · ${fmtDoc(e.cnpj)}` : '');

// ========================================================================== REGRAS
function ruleRow(cid, id) {
  const r = db.prepare('SELECT * FROM fiscal_wh_rules WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('REGRA_NAO_ENCONTRADA', 'Regra de retenção não encontrada', 404);
  return r;
}
/** O que falta para a regra calcular (alíquota e competência) e para ter vencimento. */
export function ruleMissing(r) {
  const m = [];
  if (r.rate_ppm == null) m.push('alíquota');
  if (!r.competence_basis) m.push('competência (emissão ou pagamento)');
  return m;
}
function shapeRule(r) {
  const uname = r.responsible_user_id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(r.responsible_user_id) : null;
  return {
    ...r, tributo_label: WH_TRIBUTOS[r.tributo] || r.tributo, rate_pct: pctLabel(r.rate_ppm), competence_basis_label: COMPETENCE_BASES[r.competence_basis] || null,
    business_rule_label: BUSINESS_RULES[r.business_rule], missing: ruleMissing(r), has_due: !!(r.due_day || r.last_business_day),
    responsible_name: uname, checked: !!r.checked_at, alert_days_eff: r.alert_days ?? DEFAULT_ALERT_DAYS,
  };
}
export function listRules(cid, actor, { all = '' } = {}) {
  viewer(actor);
  return db.prepare(`SELECT * FROM fiscal_wh_rules WHERE company_id = ? ${truthy(all) ? '' : 'AND active = 1'} ORDER BY active DESC, tributo, name`).all(cid).map(shapeRule);
}
/** Cria ou altera uma regra (b.id). Nada vem pré-preenchido; alterar desmarca o "conferida". */
export function saveRule(cid, actor, b = {}) {
  const u = manager(actor);
  const cur = b.id ? ruleRow(cid, b.id) : null;
  const pick = (k, f) => (b[k] === undefined ? cur?.[k] ?? null : f(b[k]));
  const v = {
    tributo: pick('tributo', (x) => x), name: pick('name', (x) => txt(x, 120)),
    rate_ppm: b.rate_pct === undefined ? cur?.rate_ppm ?? null : parseRate(b.rate_pct),
    min_base_cents: b.min_base === undefined ? cur?.min_base_cents ?? null : money(b.min_base, 'Base mínima'),
    min_tax_cents: b.min_tax === undefined ? cur?.min_tax_cents ?? null : money(b.min_tax, 'Dispensa abaixo de'),
    competence_basis: pick('competence_basis', (x) => x || null),
    due_day: pick('due_day', (x) => (x === '' || x == null ? null : Number(x))),
    last_business_day: pick('last_business_day', (x) => (truthy(x) ? 1 : 0)) ?? 0,
    month_offset: pick('month_offset', (x) => (x === '' || x == null ? 1 : Number(x))) ?? 1,
    business_rule: pick('business_rule', (x) => x || 'nenhuma') || 'nenhuma',
    service_codes: pick('service_codes', (x) => codesOf(x).join(', ') || null),
    legal_ref: pick('legal_ref', (x) => txt(x, 300)), note: pick('note', (x) => txt(x, 500)),
    responsible_user_id: pick('responsible_user_id', (x) => responsibleRef(cid, x)),
    alert_days: pick('alert_days', (x) => (x === '' || x == null ? null : Number(x))),
    active: pick('active', (x) => (truthy(x) ? 1 : 0)) ?? 1,
  };
  if (!WH_TRIBUTOS[v.tributo]) throw fail('TRIBUTO_INVALIDO', 'Escolha o tributo retido');
  if (!v.name) throw fail('SEM_NOME', 'Dê um nome à regra (ex.: "IRRF — serviços profissionais")');
  if (v.competence_basis && !COMPETENCE_BASES[v.competence_basis]) throw fail('COMPETENCIA_INVALIDA', 'Competência: pela emissão ou pelo pagamento');
  if (v.due_day != null && (!Number.isInteger(v.due_day) || v.due_day < 1 || v.due_day > 31)) throw fail('DIA_INVALIDO', 'Dia do vencimento: 1 a 31');
  if (!Number.isInteger(v.month_offset) || v.month_offset < 0 || v.month_offset > 12) throw fail('MESES_INVALIDO', 'Meses depois da competência: 0 a 12');
  if (!BUSINESS_RULES[v.business_rule]) throw fail('REGRA_INVALIDA', 'Regra de dia não útil inválida');
  if (v.alert_days != null && (!Number.isInteger(v.alert_days) || v.alert_days < 0 || v.alert_days > 60)) throw fail('ALERTA_INVALIDO', 'Avisar quantos dias antes: 0 a 60');
  const t = now();
  let id = cur?.id;
  const cols = Object.keys(v);
  if (cur) {
    const changed = cols.filter((k) => cur[k] !== v[k]);
    const uncheck = changed.some((k) => !['responsible_user_id', 'alert_days', 'note', 'active'].includes(k));
    db.prepare(`UPDATE fiscal_wh_rules SET ${cols.map((k) => `${k} = ?`).join(', ')}, ${uncheck ? 'checked_by = NULL, checked_at = NULL, ' : ''}updated_by = ?, updated_at = ? WHERE id = ?`).run(...cols.map((k) => v[k]), u.id, t, cur.id);
    audit(cid, who(u), 'fiscal.retencao_regra_alterada', 'fiscal_wh_rule', cur.id, { antes: Object.fromEntries(changed.map((k) => [k, cur[k]])) });
  } else {
    id = Number(db.prepare(`INSERT INTO fiscal_wh_rules (company_id, ${cols.join(', ')}, created_by, created_at, updated_by, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?, ?, ?)`)
      .run(cid, ...cols.map((k) => v[k]), u.id, t, u.id, t).lastInsertRowid);
    audit(cid, who(u), 'fiscal.retencao_regra_criada', 'fiscal_wh_rule', id, { tributo: v.tributo, nome: v.name });
  }
  return shapeRule(ruleRow(cid, id));
}
/** Marca a regra como conferida com o contador (pessoa com fiscal.gerenciar). */
export function checkRule(cid, actor, id) {
  const u = manager(actor);
  const r = ruleRow(cid, id);
  if (ruleMissing(r).length) throw fail('REGRA_INCOMPLETA', `Complete a regra antes de conferir: falta ${ruleMissing(r).join(', ')}`);
  db.prepare('UPDATE fiscal_wh_rules SET checked_by = ?, checked_at = ? WHERE id = ?').run(u.id, now(), r.id);
  audit(cid, who(u), 'fiscal.retencao_regra_conferida', 'fiscal_wh_rule', r.id, null);
  return shapeRule(ruleRow(cid, r.id));
}

// ========================================================================== CÁLCULO
/** Competência e vencimento da retenção conforme a regra (emissão ou pagamento). */
export function competenceAndDue(rule, issueDate, paidDate) {
  const ref = rule.competence_basis === 'pagamento' ? paidDate : rule.competence_basis === 'emissao' ? issueDate : null;
  if (!ref) return { competence: null, due_date: null };
  const competence = ref.slice(0, 7);
  const due = rule.due_day || rule.last_business_day ? dueDate({ periodicity: 'mensal', month_offset: rule.month_offset ?? 1, due_day: rule.due_day, last_business_day: rule.last_business_day, business_rule: rule.business_rule }, competence) : null;
  return { competence, due_date: due };
}
/**
 * Calcula uma retenção: base = bruto − deduções; abaixo da base mínima não retém; valor = base × alíquota
 * (arredondado ao centavo); abaixo do mínimo de recolhimento fica dispensado. Tudo com os números da regra.
 */
export function computeWithholding(rule, { gross_cents, base_deduction_cents = 0 }) {
  const base = Math.max(0, gross_cents - (base_deduction_cents || 0));
  if (rule.rate_ppm == null) return { base_cents: base, rate_ppm: null, amount_cents: 0, status: null };
  if (rule.min_base_cents != null && base < rule.min_base_cents) return { base_cents: base, rate_ppm: rule.rate_ppm, amount_cents: 0, status: 'abaixo_base' };
  const amount = Math.round((base * rule.rate_ppm) / 1000000);
  if (rule.min_tax_cents != null && amount < rule.min_tax_cents) return { base_cents: base, rate_ppm: rule.rate_ppm, amount_cents: 0, status: 'dispensado', would_be_cents: amount };
  return { base_cents: base, rate_ppm: rule.rate_ppm, amount_cents: amount, status: 'retido' };
}
function cleanNote(cid, b, cur = null) {
  const e = entityRow(cid, b.entity_id ?? cur?.entity_id);
  const doc = digits(b.supplier_doc ?? cur?.supplier_doc);
  if (!(isCnpj(doc) || isCpf(doc))) throw fail('DOC_INVALIDO', 'CPF/CNPJ do prestador inválido');
  const name = txt(b.supplier_name ?? cur?.supplier_name, 160);
  if (!name) throw fail('SEM_PRESTADOR', 'Informe o nome do prestador');
  const number = txt(b.number ?? cur?.number, 40);
  if (!number) throw fail('SEM_NUMERO', 'Informe o número da nota');
  const issue = isoDate(b.issue_date ?? cur?.issue_date);
  if (!issue) throw fail('DATA_INVALIDA', 'Informe a data de emissão');
  if (issue > today()) throw fail('DATA_FUTURA', 'A emissão não pode ser no futuro');
  const paid = b.paid_date === undefined ? cur?.paid_date ?? null : (b.paid_date ? isoDate(b.paid_date) : null);
  if (b.paid_date && !paid) throw fail('DATA_INVALIDA', 'Data do pagamento inválida');
  if (paid && paid > today()) throw fail('DATA_FUTURA', 'O pagamento não pode ser no futuro');
  if (paid && paid < issue) throw fail('DATA_INVALIDA', 'O pagamento não pode ser antes da emissão');
  const gross = b.gross === undefined && b.gross_cents === undefined ? cur?.gross_cents : (Number.isInteger(b.gross_cents) ? b.gross_cents : money(b.gross, 'Valor bruto'));
  if (!gross || gross <= 0) throw fail('SEM_VALOR', 'Informe o valor bruto da nota');
  const ded = b.base_deduction === undefined ? cur?.base_deduction_cents ?? 0 : money(b.base_deduction, 'Deduções da base') || 0;
  if (ded > gross) throw fail('DEDUCAO_INVALIDA', 'As deduções da base não podem passar do valor bruto');
  let fin = b.fin_entry_id === undefined ? cur?.fin_entry_id ?? null : (b.fin_entry_id ? Number(b.fin_entry_id) : null);
  if (fin) {
    const f = db.prepare('SELECT * FROM fin_entries WHERE id = ? AND company_id = ?').get(fin, cid);
    if (!f) throw fail('PAGAMENTO_INVALIDO', 'Pagamento do Financeiro não encontrado');
    if (f.audience !== 'fornecedor') throw fail('PAGAMENTO_INVALIDO', 'Escolha um pagamento a fornecedor (contas a pagar)');
    fin = f.id;
  }
  return {
    entity_id: e.id, supplier_doc: doc, supplier_name: name, number, series: txt(b.series ?? cur?.series, 10), issue_date: issue, paid_date: paid,
    service_code: (txt(b.service_code ?? cur?.service_code, 20) || '').toLowerCase() || null, description: txt(b.description ?? cur?.description, 300),
    city: txt(b.city ?? cur?.city, 80), gross_cents: gross, base_deduction_cents: ded, fin_entry_id: fin,
  };
}
/** Regras sugeridas para a nota: ativas, completas, cujo código de serviço bate (regra sem códigos: sugerida sempre). */
function suggestedRules(cid, serviceCode) {
  return db.prepare('SELECT * FROM fiscal_wh_rules WHERE company_id = ? AND active = 1 ORDER BY tributo, name').all(cid)
    .filter((r) => { const codes = codesOf(r.service_codes); return !codes.length || (serviceCode && codes.includes(String(serviceCode).toLowerCase())); });
}
/** Monta as retenções escolhidas (rule_ids) com ajustes manuais justificados (overrides: {rule_id: {amount, reason}}). */
function buildWithholdings(cid, n, ruleIds, overrides = {}) {
  const ids = [...new Set((Array.isArray(ruleIds) ? ruleIds : []).map(Number).filter(Boolean))];
  const items = [];
  for (const id of ids) {
    const r = ruleRow(cid, id);
    if (!r.active) throw fail('REGRA_INATIVA', `A regra "${r.name}" está inativa`);
    const miss = ruleMissing(r);
    if (miss.length) throw fail('REGRA_INCOMPLETA', `A regra "${r.name}" está incompleta (falta ${miss.join(', ')}): complete em Retenções › Regras`);
    if (items.some((x) => x.tributo === r.tributo)) throw fail('TRIBUTO_REPETIDO', `Duas regras do mesmo tributo (${WH_TRIBUTOS[r.tributo]}) na mesma nota`);
    const c = computeWithholding(r, n);
    const o = overrides?.[id] || overrides?.[String(id)];
    let manual = 0; let manualReason = null; let amount = c.amount_cents; let status = c.status;
    if (o && o.amount !== undefined && o.amount !== '') {
      const val = parseCents(o.amount, { label: `Valor de ${r.name}` });
      if (val == null || val < 0) throw fail('VALOR_INVALIDO', `Valor de ${r.name} inválido`);
      if (val !== c.amount_cents) {
        manualReason = txt(o.reason, 300);
        if (!manualReason || manualReason.length < 5) throw fail('SEM_JUSTIFICATIVA', `Explique por que o valor de ${r.name} é diferente do calculado (${brl(c.amount_cents)})`);
        manual = 1; amount = val; status = val > 0 ? 'retido' : c.status === 'retido' ? 'dispensado' : c.status;
      }
    }
    const cd = competenceAndDue(r, n.issue_date, n.paid_date);
    items.push({ rule_id: r.id, rule_name: r.name, tributo: r.tributo, tributo_label: WH_TRIBUTOS[r.tributo], base_cents: c.base_cents, rate_ppm: r.rate_ppm, rate_pct: pctLabel(r.rate_ppm),
      calc_cents: c.amount_cents, amount_cents: amount, status, status_label: WH_STATUS[status], manual, manual_reason: manualReason, ...cd,
      responsible_user_id: r.responsible_user_id || null, alert_days: r.alert_days ?? null, legal_ref: r.legal_ref, checked: !!r.checked_at });
  }
  const withheld = items.filter((x) => x.status === 'retido').reduce((s, x) => s + x.amount_cents, 0);
  if (withheld > n.gross_cents) throw fail('RETENCAO_MAIOR', 'O total retido passa do valor bruto da nota');
  return { items, withheld, net: n.gross_cents - withheld };
}
/** PRÉVIA da nota: regras sugeridas e o cálculo das escolhidas (sem gravar). */
export function previewNote(cid, actor, b = {}) {
  viewer(actor);
  const n = cleanNote(cid, b);
  const sugg = suggestedRules(cid, n.service_code).map(shapeRule);
  const chosen = b.rule_ids === undefined ? sugg.filter((r) => !r.missing.length).map((r) => r.id) : b.rule_ids;
  const w = buildWithholdings(cid, n, chosen, b.overrides);
  return { note: n, suggested: sugg, chosen: w.items.map((x) => x.rule_id), withholdings: w.items, withheld_cents: w.withheld, net_cents: w.net, aviso: AVISO };
}

// ========================================================================== NOTAS
function noteRow(cid, id) {
  const n = db.prepare('SELECT * FROM fiscal_service_notes WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!n) throw fail('NOTA_NAO_ENCONTRADA', 'Nota de serviço não encontrada', 404);
  return n;
}
function shapeNote(cid, n) {
  const e = db.prepare('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(n.entity_id);
  const wh = db.prepare('SELECT * FROM fiscal_service_note_wh WHERE note_id = ? ORDER BY id').all(n.id)
    .map((w) => ({ ...w, tributo_label: WH_TRIBUTOS[w.tributo] || w.tributo, rate_pct: pctLabel(w.rate_ppm), status_label: WH_STATUS[w.status] || w.status }));
  return { ...n, entity_name: entityName(e), supplier_doc_fmt: fmtDoc(n.supplier_doc), status_label: NOTE_STATUS[n.status], withholdings: wh };
}
/** Registra a nota com as retenções escolhidas. Recusa nota repetida (mesmo tomador, prestador, número e série). */
export function registerNote(cid, actor, b = {}) {
  const u = manager(actor);
  const n = cleanNote(cid, b);
  if (n.fin_entry_id && !n.paid_date) {
    const f = db.prepare('SELECT paid_at FROM fin_entries WHERE id = ?').get(n.fin_entry_id);
    if (f?.paid_at && /^\d{4}-\d{2}-\d{2}$/.test(String(f.paid_at)) && f.paid_at >= n.issue_date) n.paid_date = f.paid_at;
  }
  const dup = db.prepare(`SELECT id FROM fiscal_service_notes WHERE company_id = ? AND entity_id = ? AND supplier_doc = ? AND number = ? AND COALESCE(series, '') = ? AND status = 'registrada'`)
    .get(cid, n.entity_id, n.supplier_doc, n.number, n.series || '');
  if (dup) throw fail('NOTA_REPETIDA', 'Esta nota já foi registrada (mesmo tomador, prestador, número e série)', 409);
  if (!Array.isArray(b.rule_ids)) throw fail('ESCOLHA_REGRAS', 'Escolha as retenções que se aplicam (ou nenhuma)');
  const w = buildWithholdings(cid, n, b.rule_ids, b.overrides);
  const t = now();
  let id;
  db.transaction(() => {
    id = Number(db.prepare(`INSERT INTO fiscal_service_notes (company_id, entity_id, supplier_doc, supplier_name, number, series, issue_date, paid_date, service_code, description, city, gross_cents, base_deduction_cents, withheld_cents, net_cents, fin_entry_id, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, n.entity_id, n.supplier_doc, n.supplier_name, n.number, n.series, n.issue_date, n.paid_date, n.service_code, n.description, n.city,
      n.gross_cents, n.base_deduction_cents, w.withheld, w.net, n.fin_entry_id, u.id, t, t).lastInsertRowid);
    const ins = db.prepare(`INSERT INTO fiscal_service_note_wh (company_id, note_id, rule_id, tributo, base_cents, rate_ppm, amount_cents, status, manual, manual_reason, competence, due_date, responsible_user_id, alert_days)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const x of w.items) ins.run(cid, id, x.rule_id, x.tributo, x.base_cents, x.rate_ppm, x.amount_cents, x.status, x.manual, x.manual_reason, x.competence, x.due_date, x.responsible_user_id, x.alert_days);
    audit(cid, who(u), 'fiscal.nota_tomada_registrada', 'fiscal_service_note', id, { entity_id: n.entity_id, prestador: n.supplier_doc, numero: n.number, bruto_cents: n.gross_cents, retido_cents: w.withheld, ajustes_manuais: w.items.filter((x) => x.manual).length });
  })();
  return shapeNote(cid, noteRow(cid, id));
}
/** Informa (ou corrige) a data do pagamento da nota: recalcula competência e vencimento das retenções "pelo pagamento". */
export function setPaidDate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const n = noteRow(cid, id);
  if (n.status !== 'registrada') throw fail('NOTA_CANCELADA', 'A nota está cancelada');
  const paid = b.paid_date ? isoDate(b.paid_date) : null;
  if (b.paid_date && !paid) throw fail('DATA_INVALIDA', 'Data do pagamento inválida');
  if (paid && paid > today()) throw fail('DATA_FUTURA', 'O pagamento não pode ser no futuro');
  if (paid && paid < n.issue_date) throw fail('DATA_INVALIDA', 'O pagamento não pode ser antes da emissão');
  db.transaction(() => {
    db.prepare('UPDATE fiscal_service_notes SET paid_date = ?, updated_at = ? WHERE id = ?').run(paid, now(), n.id);
    for (const w of db.prepare('SELECT w.*, r.competence_basis, r.due_day, r.last_business_day, r.month_offset, r.business_rule FROM fiscal_service_note_wh w LEFT JOIN fiscal_wh_rules r ON r.id = w.rule_id WHERE w.note_id = ?').all(n.id)) {
      if (w.competence_basis !== 'pagamento') continue;
      const cd = competenceAndDue(w, n.issue_date, paid);
      db.prepare('UPDATE fiscal_service_note_wh SET competence = ?, due_date = ? WHERE id = ?').run(cd.competence, cd.due_date, w.id);
    }
    audit(cid, who(u), 'fiscal.nota_tomada_paga', 'fiscal_service_note', n.id, { antes: n.paid_date, data: paid });
  })();
  return shapeNote(cid, noteRow(cid, n.id));
}
/** Cancela a nota (registrada errado / nota cancelada pelo prestador). Fica guardada, com motivo. */
export function cancelNote(cid, actor, id, b = {}) {
  const u = manager(actor);
  const n = noteRow(cid, id);
  if (n.status === 'cancelada') throw fail('JA_CANCELADA', 'A nota já está cancelada');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 5) throw fail('SEM_MOTIVO', 'Explique o motivo do cancelamento');
  db.prepare("UPDATE fiscal_service_notes SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, now(), now(), n.id);
  audit(cid, who(u), 'fiscal.nota_tomada_cancelada', 'fiscal_service_note', n.id, { motivo: reason });
  return shapeNote(cid, noteRow(cid, n.id));
}
export function listNotes(cid, actor, { entity_id = '', period = '', q = '', status = '' } = {}) {
  viewer(actor);
  const where = ['n.company_id = ?']; const args = [cid];
  if (entity_id) { where.push('n.entity_id = ?'); args.push(Number(entity_id)); }
  if (MONTH_RE.test(period)) { where.push('substr(n.issue_date, 1, 7) = ?'); args.push(period); }
  if (NOTE_STATUS[status]) { where.push('n.status = ?'); args.push(status); }
  const s = txt(q, 80);
  if (s) { where.push('(n.supplier_name LIKE ? OR n.number LIKE ? OR n.supplier_doc LIKE ?)'); args.push(`%${s}%`, `%${s}%`, `%${digits(s) || s}%`); }
  return ((brutas) => levarTeto(brutas, brutas.map((n) => shapeNote(cid, n))))(comTeto(`SELECT n.* FROM fiscal_service_notes n WHERE ${where.join(' AND ')} ORDER BY n.issue_date DESC, n.id DESC`, args, 500));
}
export function noteDetail(cid, actor, id) { viewer(actor); return shapeNote(cid, noteRow(cid, id)); }

// ========================================================================== RETIDO A RECOLHER
/** Soma do retido por CNPJ, tributo e competência (notas registradas), com as guias registradas e a situação. Sem permissão: uso interno. */
export function payableData(cid, { entity_id = '', from = '', to = '', ref = today() } = {}) {
  const where = ["w.company_id = ?", "n.status = 'registrada'", "w.status = 'retido'"]; const args = [cid];
  if (entity_id) { where.push('n.entity_id = ?'); args.push(Number(entity_id)); }
  if (MONTH_RE.test(from)) { where.push('(w.competence IS NULL OR w.competence >= ?)'); args.push(from); }
  if (MONTH_RE.test(to)) { where.push('(w.competence IS NULL OR w.competence <= ?)'); args.push(to); }
  const rows = db.prepare(`SELECT n.entity_id, w.tributo, w.competence, MIN(w.due_date) AS due_date, SUM(w.amount_cents) AS retido_cents, COUNT(DISTINCT n.id) AS notas,
      MAX(w.responsible_user_id) AS responsible_user_id, MIN(w.alert_days) AS alert_days, MIN(w.rule_id) AS rule_id
    FROM fiscal_service_note_wh w JOIN fiscal_service_notes n ON n.id = w.note_id WHERE ${where.join(' AND ')}
    GROUP BY n.entity_id, w.tributo, w.competence ORDER BY w.competence DESC, w.tributo`).all(...args);
  const paidQ = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS v, COUNT(*) AS n FROM fiscal_payments WHERE company_id = ? AND entity_id = ? AND tributo = ? AND competence = ? AND voided_at IS NULL');
  const ents = new Map();
  return rows.map((r) => {
    if (!ents.has(r.entity_id)) ents.set(r.entity_id, entityName(db.prepare('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(r.entity_id)));
    const p = r.competence ? paidQ.get(cid, r.entity_id, PAYMENT_TRIBUTO[r.tributo], r.competence) : { v: 0, n: 0 };
    const status = !r.competence ? 'aguardando' : p.v >= r.retido_cents ? 'recolhida' : p.v > 0 ? 'parcial' : r.due_date && r.due_date < ref ? 'vencida' : 'a_recolher';
    return { ...r, entity_name: ents.get(r.entity_id), tributo_label: WH_TRIBUTOS[r.tributo], guia_tributo: PAYMENT_TRIBUTO[r.tributo], pago_cents: p.v, guias: p.n,
      falta_cents: Math.max(0, r.retido_cents - p.v), status, status_label: PAYABLE_STATUS[status] };
  });
}
export function payable(cid, actor, b = {}) { viewer(actor); return { list: payableData(cid, b), aviso: AVISO, hoje: today() }; }

// ========================================================================== CSV (escritório de contabilidade)
export const CSV_COLUMNS = ['cnpj_tomador', 'prestador_doc', 'prestador', 'nota', 'serie', 'emissao', 'pagamento', 'codigo_servico', 'municipio', 'valor_bruto', 'deducoes_base', 'tributo', 'base', 'aliquota_pct', 'valor_retido', 'situacao_retencao', 'ajuste_manual', 'competencia', 'vencimento', 'liquido_nota', 'situacao_nota'];
/** Linhas (com cabeçalho) das retenções das notas emitidas no mês — uma linha por retenção (nota sem retenção: uma linha vazia de tributo). */
export function retentionRows(cid, { entity_id = '', period = '' } = {}) {
  const where = ['n.company_id = ?']; const args = [cid];
  if (entity_id) { where.push('n.entity_id = ?'); args.push(Number(entity_id)); }
  if (MONTH_RE.test(period)) { where.push('substr(n.issue_date, 1, 7) = ?'); args.push(period); }
  const out = [CSV_COLUMNS];
  for (const n of db.prepare(`SELECT n.*, le.cnpj FROM fiscal_service_notes n JOIN legal_entities le ON le.id = n.entity_id WHERE ${where.join(' AND ')} ORDER BY n.issue_date, n.id`).all(...args)) {
    const head = [fmtDoc(n.cnpj), fmtDoc(n.supplier_doc), n.supplier_name, n.number, n.series || '', brDate(n.issue_date), brDate(n.paid_date), n.service_code || '', n.city || '', dec(n.gross_cents), dec(n.base_deduction_cents)];
    const ws = db.prepare('SELECT * FROM fiscal_service_note_wh WHERE note_id = ? ORDER BY id').all(n.id);
    if (!ws.length) out.push([...head, '', '', '', '', '', '', '', '', dec(n.net_cents), NOTE_STATUS[n.status]]);
    for (const w of ws) out.push([...head, WH_TRIBUTOS[w.tributo] || w.tributo, dec(w.base_cents), pctLabel(w.rate_ppm) || '', dec(w.amount_cents), WH_STATUS[w.status] || w.status, w.manual ? `sim: ${w.manual_reason || ''}` : 'não', w.competence || '', brDate(w.due_date), dec(n.net_cents), NOTE_STATUS[n.status]]);
  }
  return out;
}
const csvCell = (v) => { const s = String(v ?? ''); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const rowsToCsv = (rows) => `\ufeff${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
export function notesCsv(cid, actor, b = {}) {
  const u = viewer(actor);
  const rows = retentionRows(cid, b);
  audit(cid, who(u), 'fiscal.retencoes_exportadas', 'fiscal_service_note', null, { entity_id: b.entity_id || null, periodo: b.period || null, linhas: rows.length - 1 });
  return rowsToCsv(rows);
}

// ========================================================================== GANCHOS (calendário, Painel)
// Retenção a recolher entra no calendário do Fiscal (e no aviso ao responsável) com a referência ret:<regra>.
calendarExtras.push((cid, { from, limit, start }) => {
  if (!db.prepare('SELECT 1 FROM fiscal_service_note_wh WHERE company_id = ? LIMIT 1').get(cid)) return [];
  const days = (d) => Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
  return payableData(cid, { ref: from }).filter((r) => r.due_date && r.due_date >= start && r.due_date <= limit && !['recolhida', 'aguardando'].includes(r.status))
    .map((r) => {
      const dd = days(r.due_date);
      const late = dd < 0;
      return { ref: `ret:${r.rule_id || r.tributo}`, kind: 'retencao', entity_id: r.entity_id, entity_name: r.entity_name, obligation_id: null, name: `${r.tributo_label} retido de serviços tomados (${r.notas} nota(s), ${brl(r.falta_cents)})`,
        tributo: r.guia_tributo, competence: r.competence, due: r.due_date, days: dd, paid_cents: r.pago_cents,
        status: late ? 'atrasada' : dd <= 7 ? 'vencendo' : 'futura', status_label: late ? `Atrasada há ${-dd} dia(s)` : dd <= 7 ? `Vence em ${dd} dia(s)` : `Em ${dd} dias`,
        responsible_user_id: r.responsible_user_id || null, responsible_name: r.responsible_user_id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(r.responsible_user_id) : null, alert_days: r.alert_days ?? DEFAULT_ALERT_DAYS };
    });
});
summaryExtras.push((cid) => {
  if (!db.prepare('SELECT 1 FROM fiscal_service_note_wh WHERE company_id = ? LIMIT 1').get(cid)) return {};
  const p = payableData(cid);
  return { retencoes_vencidas: p.filter((r) => r.status === 'vencida').length, retencoes_a_recolher_cents: p.filter((r) => ['a_recolher', 'vencida', 'parcial'].includes(r.status)).reduce((s, r) => s + r.falta_cents, 0) };
});

// ========================================================================== META E ROTAS
export function meta(cid, actor) {
  viewer(actor);
  return { tributos: WH_TRIBUTOS, payment_tributo: PAYMENT_TRIBUTO, competence_bases: COMPETENCE_BASES, status: WH_STATUS, note_status: NOTE_STATUS, payable_status: PAYABLE_STATUS,
    business_rules: BUSINESS_RULES, guia_tributos: Object.fromEntries(Object.values(PAYMENT_TRIBUTO).map((k) => [k, TRIBUTOS[k]])), aviso: AVISO, today: today(), can_manage: can(actor, 'fiscal.gerenciar') };
}
export function retencoesRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Fiscal (retenções):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/regras', auth, wrap((req) => ({ list: listRules(cid(req), actor(req), qs(req)) })));
  r.post('/regras', auth, wrap((req) => saveRule(cid(req), actor(req), b(req))));
  r.post('/regras/:id/conferir', auth, wrap((req) => checkRule(cid(req), actor(req), req.params.id)));
  r.post('/notas/previa', auth, wrap((req) => previewNote(cid(req), actor(req), b(req))));
  r.get('/notas', auth, wrap((req) => comLista(listNotes(cid(req), actor(req), qs(req)))));
  r.post('/notas', auth, wrap((req) => registerNote(cid(req), actor(req), b(req))));
  r.get('/notas/exportar.csv', auth, (req, res) => {
    try {
      const body = notesCsv(cid(req), actor(req), qs(req));
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename="retencoes_${qs(req).period || 'todas'}.csv"` });
      res.send(body);
    } catch (err) { res.status(err.status || 400).type('text').send(err.message); }
  });
  r.get('/notas/:id', auth, wrap((req) => noteDetail(cid(req), actor(req), req.params.id)));
  r.post('/notas/:id/pagamento', auth, wrap((req) => setPaidDate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/notas/:id/cancelar', auth, wrap((req) => cancelNote(cid(req), actor(req), req.params.id, b(req))));
  r.get('/a-recolher', auth, wrap((req) => payable(cid(req), actor(req), qs(req))));
  return r;
}
