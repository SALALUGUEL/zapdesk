// ---------------------------------------------------------------------------
// SAL TENDER — o que faltava no módulo de licitações (migração 095, criada em store.js):
//  1. Prazos da licitação (impugnação, esclarecimento, recurso, contrarrazões) com SUGESTÃO pela Lei 14.133/2021
//     e agenda única (tela + arquivo .ics) de sessões, prazos, vigências, reajustes, garantias, notas e certidões.
//  2. Checklist de habilitação por licitação, LIGADO às certidões do módulo e aos documentos societários das
//     empresas do grupo (Empresas › documentos) — nada é copiado: o item aponta para o documento e o sistema
//     confere se ele estará válido no dia da sessão.
//  3. Composição de preço da proposta: custos por veículo/mês informados pela equipe (nenhum valor padrão),
//     tributos e margem "por dentro"; o resultado pode virar o "nosso valor" da licitação.
//  4. Contratos ganhos: empenhos com saldo, medições mensais (glosa, atesto do fiscal) que viram nota fiscal,
//     saldo contratual e atestados de capacidade técnica ligados ao contrato.
// Tudo isolado por company_id e só para pessoas (licitacoes.ver / licitacoes.editar estão em HUMAN_ONLY).
// Documentação: docs/LICITACOES.md
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { audit } from '../core/tenancy.js';
import { isoDate } from '../core/validate.js';
import { getBid, getContract, today, CERT_KINDS } from './store.js';
import { optionOn, holidayAwareWeekend } from '../core/horas-uteis.js'; // 108: sugestão com feriados (opção, desligada por padrão)
import { pessoaCom229 } from '../core/autor-229.js'; // 229 (P-228a)

// ------------------------------------------------------------------ utilitários
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 2000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const by = (actor) => actor?.user?.id || null;
const who = (actor) => ({ type: 'user', id: by(actor) });
const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
const br = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const brl = (c) => ((c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dayMs = (iso) => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`);
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso, n) => toIso(dayMs(iso) + n * 86400000);
const daysBetween = (a, b) => Math.round((dayMs(b) - dayMs(a)) / 86400000);
const daysInMonth = (period) => { const [y, m] = period.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const prevPeriod = (day) => { const [y, m] = day.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const cents = (v, label = 'Valor', { allowNull = true } = {}) => {
  if (v === '' || v == null) { if (allowNull) return null; throw fail('VALOR_INVALIDO', `Informe: ${label}`); }
  const s = String(v).replace(/[R$\s]/g, '');
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  if (!Number.isFinite(n) || n < 0) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
};
/** Percentual "12,5" → 1250 (centésimos de ponto). */
const pctBp = (v, label = 'Percentual') => {
  if (v === '' || v == null) throw fail('VALOR_INVALIDO', `Informe: ${label}`);
  const n = Number(String(v).replace('%', '').replace(',', '.').trim());
  if (!Number.isFinite(n) || n < 0 || n >= 100) throw fail('VALOR_INVALIDO', `${label} deve ficar entre 0 e 99,99%`);
  return Math.round(n * 100);
};
const int = (v, label, max = 100000) => { if (v === '' || v == null) return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw fail('NUMERO_INVALIDO', `${label} inválido`); return n; };
const date = (v, label) => { if (v === '' || v == null) return null; const d = isoDate(v); if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida`); return d; };
const period = (v) => {
  const m = /^(\d{4})-(\d{2})$|^(\d{2})\/(\d{4})$/.exec(String(v || '').trim());
  const p = m ? (m[1] ? `${m[1]}-${m[2]}` : `${m[4]}-${m[3]}`) : null;
  if (!p || Number(p.slice(5)) < 1 || Number(p.slice(5)) > 12) throw fail('COMPETENCIA_INVALIDA', 'Competência no formato MM/AAAA');
  return p;
};

// ------------------------------------------------------------------ empresas do grupo (CNPJ que participa)
export function entityName(companyId, entityId) {
  if (!entityId || !hasTable('legal_entities')) return null;
  const e = db.prepare('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ? AND company_id = ?').get(entityId, companyId);
  return e ? `${e.fantasia || e.razao} (${e.cnpj.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')})` : null;
}
export function assertEntity(companyId, entityId) {
  if (!hasTable('legal_entities') || !db.prepare('SELECT 1 FROM legal_entities WHERE id = ? AND company_id = ?').get(entityId, companyId)) throw fail('EMPRESA_INVALIDA', 'Empresa (CNPJ) não encontrada', 404);
}
const entities = (companyId) => (hasTable('legal_entities')
  ? db.prepare('SELECT id, razao, fantasia, cnpj, is_default FROM legal_entities WHERE company_id = ? AND active = 1 ORDER BY is_default DESC, razao').all(companyId).map((e) => ({ id: e.id, is_default: !!e.is_default, name: entityName(companyId, e.id) }))
  : []);

// ------------------------------------------------------------------ 1. prazos (Lei 14.133/2021) e agenda
// Fonte oficial: https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2021/lei/l14133.htm (consultada em 19/12/2026)
//  - art. 164: impugnação e pedido de esclarecimento "até 3 (três) dias úteis antes da data de abertura do certame".
//  - art. 165, I: recurso "no prazo de 3 (três) dias úteis, contado da data de intimação ou de lavratura da ata";
//    §1º, I: a intenção de recorrer é manifestada imediatamente (na sessão); §4º: contrarrazões no mesmo prazo,
//    contado da intimação/divulgação da interposição do recurso.
//  - art. 183: exclui o dia do começo e inclui o do vencimento; dias úteis = dias com expediente no órgão.
// O sistema NÃO conhece os feriados nem o expediente de cada órgão: conta só sábados e domingos como não úteis,
// por isso o resultado é uma SUGESTÃO (o edital e o calendário do órgão prevalecem) e só é gravado se a pessoa aplicar.
export const LEGAL_SOURCE = 'Lei 14.133/2021, arts. 164, 165 e 183 (planalto.gov.br)';
const weekend = (iso) => { const w = new Date(`${iso}T12:00:00Z`).getUTCDay(); return w === 0 || w === 6; };
export function shiftBusinessDays(iso, n) {
  let d = iso.slice(0, 10); let left = Math.abs(n); const step = n < 0 ? -1 : 1;
  while (left > 0) { d = addDays(d, step); if (!weekend(d)) left -= 1; }
  return d;
}
/** Igual a shiftBusinessDays, com uma função própria de "dia não útil" (108: fim de semana + feriados do calendário de horas úteis). */
function shiftWith(iso, n, off) {
  let d = iso.slice(0, 10); let left = Math.abs(n); const step = n < 0 ? -1 : 1;
  for (let i = 0; left > 0 && i < 5000; i++) { d = addDays(d, step); if (!off(d)) left -= 1; }
  return d;
}
export function suggestDeadlines(companyId, bidId, { interposicao = null } = {}) {
  const b = getBid(companyId, bidId);
  const out = { source: LEGAL_SOURCE, aviso: 'Sugestão contando só sábados e domingos como não úteis. Confira feriados, o expediente do órgão e o edital, que prevalece.', current: {}, suggested: {} };
  for (const k of ['impugnation_due', 'clarification_due', 'appeal_due', 'counter_appeal_due']) out.current[k] = b[k] || null;
  if (b.session_at) {
    const lim = shiftBusinessDays(b.session_at.slice(0, 10), -3);
    out.suggested.impugnation_due = lim; out.suggested.clarification_due = lim;
  }
  if (b.result_at) out.suggested.appeal_due = shiftBusinessDays(b.result_at, 3);
  const ip = date(interposicao, 'Data da interposição do recurso');
  if (ip) out.suggested.counter_appeal_due = shiftBusinessDays(ip, 3);
  if (!b.session_at && !b.result_at && !ip) out.aviso = 'Informe a data da sessão (ou do resultado/ata) para o sistema sugerir os prazos.';
  // 108 (opção "horas_uteis_licitacoes_sugestao", desligada por padrão): segunda sugestão que também pula os feriados do
  // calendário de horas úteis da empresa (nacionais fixos e os cadastrados). Os campos de sempre não mudam.
  if (optionOn(companyId, 'horas_uteis_licitacoes_sugestao') && (b.session_at || b.result_at || ip)) {
    const off = holidayAwareWeekend(companyId);
    const s2 = {};
    if (b.session_at) { const lim = shiftWith(b.session_at.slice(0, 10), -3, off); s2.impugnation_due = lim; s2.clarification_due = lim; }
    if (b.result_at) s2.appeal_due = shiftWith(b.result_at, 3, off);
    if (ip) s2.counter_appeal_due = shiftWith(ip, 3, off);
    out.suggested_feriados = s2;
    out.aviso_feriados = 'Segunda sugestão: além de sábados e domingos, pula os feriados do calendário de horas úteis da empresa. Os feriados do órgão podem ser outros: o edital e o calendário do órgão prevalecem.';
  }
  return out;
}

const BID_DATES = [['impugnation_due', 'Prazo de impugnação'], ['clarification_due', 'Prazo de esclarecimento'], ['proposal_due', 'Prazo da proposta'], ['session_at', 'Sessão de abertura'],
  ['result_at', 'Resultado / ata'], ['appeal_due', 'Prazo do recurso'], ['counter_appeal_due', 'Prazo das contrarrazões']];
const OPEN = ['prospeccao', 'analise', 'proposta', 'disputa', 'habilitacao', 'recurso'];

/** Agenda: tudo que tem data entre from e to (padrão: de hoje a +60 dias). */
export function calendar(companyId, { from = null, to = null, dias = 60 } = {}) {
  const f = date(from, 'De') || today();
  const t = date(to, 'Até') || addDays(f, Math.min(Math.max(Number(dias) || 60, 1), 366));
  const items = [];
  const push = (d, e) => { if (d && d.slice(0, 10) >= f && d.slice(0, 10) <= t) items.push({ date: d.slice(0, 10), time: d.length > 10 ? d.slice(11, 16) : null, ...e }); };
  const bids = db.prepare(`SELECT * FROM gov_bids WHERE company_id = ? AND status IN (${OPEN.map(() => '?').join(',')})`).all(companyId, ...OPEN);
  for (const b of bids) {
    const title = `${b.organ}${b.number ? ` · ${b.modality || ''} ${b.number}` : ''}`;
    for (const [k, label] of BID_DATES) push(b[k], { area: 'licitacao', id: b.id, kind: k, label, title });
  }
  const cons = db.prepare("SELECT * FROM gov_contracts WHERE company_id = ? AND status = 'vigente'").all(companyId);
  for (const c of cons) {
    const title = `${c.organ}${c.number ? ` · contrato ${c.number}` : ''}`;
    push(c.end_date, { area: 'contrato', id: c.id, kind: 'vigencia', label: 'Fim da vigência', title });
    push(c.guarantee_due, { area: 'contrato', id: c.id, kind: 'garantia', label: 'Vencimento da garantia', title });
    if (c.base_date) { let d = c.base_date; while (d < f) { const x = new Date(`${d}T12:00:00Z`); x.setUTCFullYear(x.getUTCFullYear() + 1); d = x.toISOString().slice(0, 10); } push(d, { area: 'contrato', id: c.id, kind: 'reajuste', label: 'Aniversário da data-base (reajuste)', title }); }
    for (const i of db.prepare('SELECT * FROM gov_invoices WHERE contract_id = ? AND paid_at IS NULL AND issued_at IS NOT NULL').all(c.id)) {
      push(addDays(i.issued_at, c.payment_days ?? 30), { area: 'contrato', id: c.id, kind: 'pagamento', label: `Vencimento da nota ${i.number || ''} (${i.period.split('-').reverse().join('/')})`.replace('  ', ' '), title });
    }
  }
  for (const c of db.prepare('SELECT id, kind, name, valid_until FROM gov_certificates WHERE company_id = ? AND valid_until IS NOT NULL').all(companyId)) {
    push(c.valid_until, { area: 'certidao', id: c.id, kind: 'certidao', label: 'Certidão vence', title: c.name || CERT_KINDS[c.kind] || c.kind });
  }
  items.sort((a, b) => (a.date + (a.time || '00:00')).localeCompare(b.date + (b.time || '00:00')));
  return { from: f, to: t, list: items };
}

const icsEsc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Arquivo .ics da agenda (para importar no Google Agenda/Outlook). Sessão com hora vira evento de 1h em Cuiabá (UTC−4). */
export function calendarIcs(companyId, opts = {}) {
  const { list } = calendar(companyId, { dias: 180, ...opts });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SAL//Licitacoes//PT-BR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:SAL Licitações'];
  for (const e of list) {
    const d = e.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:sal-${companyId}-${e.area}-${e.id}-${e.kind}-${d}@licitacoes`, `DTSTAMP:${stamp}`);
    if (e.time) {
      const start = new Date(Date.parse(`${e.date}T${e.time}:00-04:00`));
      const f = (x) => x.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
      lines.push(`DTSTART:${f(start)}`, `DTEND:${f(new Date(start.getTime() + 3600000))}`);
    } else lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(e.date, 1).replace(/-/g, '')}`);
    lines.push(`SUMMARY:${icsEsc(`${e.label} — ${e.title}`)}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

// ------------------------------------------------------------------ 2. checklist de habilitação
export const REQ_SECTIONS = { juridica: 'Habilitação jurídica', fiscal: 'Regularidade fiscal, social e trabalhista', economica: 'Qualificação econômico-financeira', tecnica: 'Qualificação técnica', proposta: 'Proposta e declarações', outra: 'Outros' };
export const REQ_STATUS = { pendente: 'Pendente', ok: 'Conferido', nao_aplica: 'Não se aplica' };
/**
 * Lista-base, montada a partir dos arts. 62 a 69 da Lei 14.133/2021 (fonte: planalto.gov.br, link acima).
 * É só um ponto de partida: o EDITAL define o que é exigido — a equipe ajusta, marca "não se aplica" ou acrescenta.
 * cert = tipo de certidão deste módulo; doc = tipo de documento das Empresas do grupo (para ligar automaticamente).
 */
export const DEFAULT_CHECKLIST = [
  { section: 'juridica', description: 'Ato constitutivo (contrato social e alterações)', edital_ref: 'Lei 14.133, art. 66', doc: ['contrato_social', 'alteracao_contratual'] },
  { section: 'fiscal', description: 'Inscrição no CNPJ', edital_ref: 'Lei 14.133, art. 68, I' },
  { section: 'fiscal', description: 'Inscrição estadual e/ou municipal', edital_ref: 'Lei 14.133, art. 68, II', doc: ['inscricao_estadual', 'inscricao_municipal'] },
  { section: 'fiscal', description: 'Regularidade com a Fazenda federal', edital_ref: 'Lei 14.133, art. 68, III', cert: 'federal' },
  { section: 'fiscal', description: 'Regularidade com a Fazenda estadual', edital_ref: 'Lei 14.133, art. 68, III', cert: 'estadual' },
  { section: 'fiscal', description: 'Regularidade com a Fazenda municipal', edital_ref: 'Lei 14.133, art. 68, III', cert: 'municipal' },
  { section: 'fiscal', description: 'Regularidade com o FGTS', edital_ref: 'Lei 14.133, art. 68, IV', cert: 'fgts' },
  { section: 'fiscal', description: 'Regularidade perante a Justiça do Trabalho (CNDT)', edital_ref: 'Lei 14.133, art. 68, V', cert: 'trabalhista' },
  { section: 'fiscal', description: 'Declaração de cumprimento do art. 7º, XXXIII, da Constituição (trabalho de menores)', edital_ref: 'Lei 14.133, art. 68, VI' },
  { section: 'economica', description: 'Balanço patrimonial e demonstrações contábeis dos 2 últimos exercícios', edital_ref: 'Lei 14.133, art. 69, I', cert: 'balanco' },
  { section: 'economica', description: 'Certidão negativa de falência', edital_ref: 'Lei 14.133, art. 69, II', cert: 'falencia' },
  { section: 'tecnica', description: 'Atestado(s) de capacidade técnica', edital_ref: 'Lei 14.133, art. 67, II', cert: 'atestado' },
];

/** Documentos que podem ser ligados ao checklist: certidões do módulo + documentos societários das empresas do grupo. */
function sources(companyId, entityId = null) {
  const certs = db.prepare(`SELECT id, kind, name, number, valid_until, entity_id, contract_id, file IS NOT NULL AS has_file FROM gov_certificates
    WHERE company_id = ? AND (? IS NULL OR entity_id IS NULL OR entity_id = ?) ORDER BY kind, COALESCE(valid_until, '9999') DESC`).all(companyId, entityId, entityId)
    .map((c) => ({ type: 'certidao', id: c.id, kind: c.kind, label: `${c.name || CERT_KINDS[c.kind] || c.kind}${c.number ? ` nº ${c.number}` : ''}`, valid_until: c.valid_until, has_file: !!c.has_file, entity_id: c.entity_id }));
  let docs = [];
  if (hasTable('entity_documents')) {
    docs = db.prepare(`SELECT d.id, d.type, d.number, d.expires_at, d.entity_id, d.file IS NOT NULL AS has_file, e.razao FROM entity_documents d JOIN legal_entities e ON e.id = d.entity_id
      WHERE e.company_id = ? AND d.archived_at IS NULL AND (? IS NULL OR d.entity_id = ?) ORDER BY d.type, COALESCE(d.expires_at, '9999') DESC`).all(companyId, entityId, entityId)
      .map((d) => ({ type: 'documento_empresa', id: d.id, kind: d.type, label: `${d.type.replace(/_/g, ' ')}${d.number ? ` nº ${d.number}` : ''} — ${d.razao}`, valid_until: d.expires_at, has_file: !!d.has_file, entity_id: d.entity_id }));
  }
  return [...certs, ...docs];
}
function sourceOf(companyId, type, id) {
  if (!type || !id) return null;
  if (type === 'certidao') {
    const c = db.prepare('SELECT id, kind, name, number, valid_until, file IS NOT NULL AS has_file FROM gov_certificates WHERE id = ? AND company_id = ?').get(id, companyId);
    return c ? { type, id: c.id, label: `${c.name || CERT_KINDS[c.kind] || c.kind}${c.number ? ` nº ${c.number}` : ''}`, valid_until: c.valid_until, has_file: !!c.has_file, url: c.has_file ? `/api/licitacoes/certidoes/${c.id}/arquivo?view=1` : null } : null;
  }
  if (type === 'documento_empresa' && hasTable('entity_documents')) {
    const d = db.prepare('SELECT d.id, d.type, d.number, d.expires_at, d.archived_at, d.file IS NOT NULL AS has_file, e.razao FROM entity_documents d JOIN legal_entities e ON e.id = d.entity_id WHERE d.id = ? AND e.company_id = ?').get(id, companyId);
    // o arquivo continua em Empresas (permissão empresas.gerenciar): aqui só a referência e a validade
    return d ? { type, id: d.id, label: `${d.type.replace(/_/g, ' ')}${d.number ? ` nº ${d.number}` : ''} — ${d.razao}`, valid_until: d.expires_at, has_file: !!d.has_file, archived: !!d.archived_at, url: null } : null;
  }
  return null;
}
function assertSource(companyId, type, id) {
  if (!type && !id) return;
  if (!['certidao', 'documento_empresa'].includes(type) || !sourceOf(companyId, type, Number(id))) throw fail('DOCUMENTO_INVALIDO', 'Documento não encontrado nesta empresa', 404);
}
/** Situação calculada do item: ok, pendente, sem_documento, vencido (hoje) ou vence_antes (da sessão). */
function reqSituation(item, src, sessionDay, day = today()) {
  if (item.status === 'nao_aplica') return { code: 'nao_aplica', text: 'Não se aplica' };
  if (item.source_type && !src) return { code: 'sem_documento', text: 'O documento ligado não existe mais: escolha outro' };
  if (src?.archived) return { code: 'sem_documento', text: 'Documento arquivado em Empresas: ligue o atual' };
  if (src?.valid_until && src.valid_until < day) return { code: 'vencido', text: `Vencido em ${br(src.valid_until)}` };
  if (src?.valid_until && sessionDay && sessionDay >= day && src.valid_until < sessionDay) return { code: 'vence_antes', text: `Vence em ${br(src.valid_until)}, antes da sessão (${br(sessionDay)}): renove` };
  if (item.status === 'ok') return { code: 'ok', text: 'Conferido' };
  return { code: 'pendente', text: src ? 'Documento ligado: falta conferir' : 'Falta o documento' };
}
function requirements(companyId, bid) {
  const sessionDay = bid.session_at ? bid.session_at.slice(0, 10) : null;
  return db.prepare('SELECT * FROM gov_bid_requirements WHERE bid_id = ? ORDER BY sort, id').all(bid.id).map((r) => {
    const src = sourceOf(companyId, r.source_type, r.source_id);
    return { ...r, section_label: REQ_SECTIONS[r.section] || r.section, status_label: REQ_STATUS[r.status] || r.status, source: src, situation: reqSituation(r, src, sessionDay) };
  });
}
export function checklist(companyId, bidId) {
  const bid = getBid(companyId, bidId);
  const items = requirements(companyId, bid);
  const count = (c) => items.filter((i) => i.situation.code === c).length;
  return {
    bid_id: bid.id, session_at: bid.session_at, entity_id: bid.entity_id, entity_name: bid.entity_name, items,
    summary: { total: items.length, ok: count('ok'), pendente: count('pendente'), vencido: count('vencido'), vence_antes: count('vence_antes'), sem_documento: count('sem_documento'), nao_aplica: count('nao_aplica'),
      pronto: items.length > 0 && items.every((i) => ['ok', 'nao_aplica'].includes(i.situation.code)) },
    sources: sources(companyId, bid.entity_id || null),
  };
}
const REQ_RULES = {
  section: (v) => { if (!REQ_SECTIONS[v]) throw fail('SECAO_INVALIDA', 'Seção inválida'); return v; },
  description: (v) => txt(v, 300), edital_ref: (v) => txt(v, 120), notes: (v) => longTxt(v, 1000),
  status: (v) => { if (!REQ_STATUS[v]) throw fail('STATUS_INVALIDO', 'Situação inválida'); return v; },
  source_type: (v) => (v ? String(v) : null), source_id: (v) => (v === '' || v == null ? null : Number(v) || null),
};
const clean = (b, rules) => Object.fromEntries(Object.entries(rules).filter(([k]) => b[k] !== undefined).map(([k, fn]) => [k, fn(b[k])]));
function reqOf(companyId, itemId) {
  const r = db.prepare('SELECT r.* FROM gov_bid_requirements r JOIN gov_bids b ON b.id = r.bid_id WHERE r.id = ? AND b.company_id = ?').get(Number(itemId), companyId);
  if (!r) throw fail('NAO_ENCONTRADO', 'Item do checklist não encontrado', 404);
  return r;
}
export function addRequirement(companyId, actor, bidId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const bid = getBid(companyId, bidId);
  const data = clean(b, REQ_RULES);
  if (!data.description) throw fail('DESCRICAO_OBRIGATORIA', 'Descreva o documento exigido');
  if (!data.source_id) { data.source_type = null; data.source_id = null; }
  assertSource(companyId, data.source_type, data.source_id);
  const sort = (db.prepare('SELECT MAX(sort) FROM gov_bid_requirements WHERE bid_id = ?').pluck().get(bid.id) || 0) + 1;
  const t = now();
  const r = db.prepare(`INSERT INTO gov_bid_requirements (bid_id, section, description, edital_ref, source_type, source_id, status, notes, sort, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(bid.id, data.section || 'outra', data.description, data.edital_ref || null, data.source_type || null, data.source_id || null, data.status || 'pendente', data.notes || null, sort, by(actor), t, t);
  audit(companyId, who(actor), 'licitacao.habilitacao_item', 'gov_bid', bid.id, { item: Number(r.lastInsertRowid), acao: 'criado' });
  return checklist(companyId, bid.id);
}
export function updateRequirement(companyId, actor, itemId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const cur = reqOf(companyId, itemId);
  const data = clean(b, REQ_RULES);
  if ('description' in data && !data.description) throw fail('DESCRICAO_OBRIGATORIA', 'Descreva o documento exigido');
  if ('source_id' in data && !data.source_id) data.source_type = null;
  if ('source_type' in data || 'source_id' in data) assertSource(companyId, data.source_type ?? cur.source_type, data.source_id ?? cur.source_id);
  const keys = Object.keys(data);
  if (keys.length) db.prepare(`UPDATE gov_bid_requirements SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(data), now(), cur.id);
  if (data.status && data.status !== cur.status) audit(companyId, who(actor), 'licitacao.habilitacao_item', 'gov_bid', cur.bid_id, { item: cur.id, de: cur.status, para: data.status });
  return checklist(companyId, cur.bid_id);
}
export function removeRequirement(companyId, actor, itemId) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const cur = reqOf(companyId, itemId);
  db.prepare('DELETE FROM gov_bid_requirements WHERE id = ?').run(cur.id);
  audit(companyId, who(actor), 'licitacao.habilitacao_item', 'gov_bid', cur.bid_id, { item: cur.id, acao: 'removido', descricao: cur.description });
  return checklist(companyId, cur.bid_id);
}
/** Acrescenta a lista-base (sem repetir itens com a mesma descrição) e liga ao documento mais novo de cada tipo. */
export function addDefaultChecklist(companyId, actor, bidId) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const bid = getBid(companyId, bidId);
  const have = new Set(db.prepare('SELECT description FROM gov_bid_requirements WHERE bid_id = ?').pluck().all(bid.id));
  const src = sources(companyId, bid.entity_id || null);
  const best = (pred) => src.filter(pred).sort((a, b) => String(b.valid_until || '9999').localeCompare(String(a.valid_until || '9999')))[0] || null;
  let sort = db.prepare('SELECT MAX(sort) FROM gov_bid_requirements WHERE bid_id = ?').pluck().get(bid.id) || 0;
  let added = 0; const t = now();
  const ins = db.prepare(`INSERT INTO gov_bid_requirements (bid_id, section, description, edital_ref, source_type, source_id, status, sort, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pendente', ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const it of DEFAULT_CHECKLIST) {
      if (have.has(it.description)) continue;
      const s = it.cert ? best((x) => x.type === 'certidao' && x.kind === it.cert) : it.doc ? best((x) => x.type === 'documento_empresa' && it.doc.includes(x.kind)) : null;
      ins.run(bid.id, it.section, it.description, it.edital_ref, s?.type || null, s?.id || null, sort += 1, by(actor), t, t);
      added += 1;
    }
  })();
  audit(companyId, who(actor), 'licitacao.habilitacao_padrao', 'gov_bid', bid.id, { itens: added });
  return { ...checklist(companyId, bid.id), added };
}
/** Pendência do checklist: sessão em até 7 dias com item pendente, ou documento que vence antes da sessão. */
export function checklistAlerts(companyId, bid, day = today()) {
  if (!OPEN.includes(bid.status) || !bid.session_at) return [];
  const sessionDay = bid.session_at.slice(0, 10);
  if (sessionDay < day) return [];
  const items = requirements(companyId, bid);
  if (!items.length) return [];
  const bad = items.filter((i) => ['vencido', 'vence_antes', 'sem_documento'].includes(i.situation.code));
  const pend = items.filter((i) => i.situation.code === 'pendente');
  const left = daysBetween(day, sessionDay);
  const out = [];
  if (bad.length) out.push({ kind: 'habilitacao_docs', level: left <= 7 ? 'vencido' : 'proximo', text: `Habilitação: ${bad.length} documento(s) vencido(s) ou vencendo antes da sessão (${br(sessionDay)})` });
  if (pend.length && left <= 7) out.push({ kind: 'habilitacao', level: left <= 2 ? 'vencido' : 'proximo', text: `Habilitação: ${pend.length} item(ns) ainda não conferido(s); sessão em ${left === 0 ? 'hoje' : `${left} dia(s)`}` });
  return out;
}

// ------------------------------------------------------------------ 3. composição de preço da proposta
export const COST_KINDS = {
  veiculo_mes: 'Custo mensal por veículo (ex.: depreciação, seguro, manutenção, rastreador)',
  veiculo_unico: 'Custo único por veículo, rateado na duração (ex.: emplacamento, adesivagem, preparação)',
  contrato_mes: 'Custo mensal do contrato inteiro, rateado pelos veículos (ex.: preposto, garantia, reserva técnica)',
  tributo_pct: 'Tributo sobre o faturamento (%)',
  margem_pct: 'Margem / lucro (%)',
};
const PCT_KINDS = ['tributo_pct', 'margem_pct'];
function bidOf(companyId, bidId) { const b = db.prepare('SELECT * FROM gov_bids WHERE id = ? AND company_id = ?').get(Number(bidId), companyId); if (!b) throw fail('NAO_ENCONTRADA', 'Licitação não encontrada', 404); return b; }
/**
 * Cálculo (só aritmética sobre valores informados pela equipe — o sistema não sugere custo nenhum):
 *   custo por veículo/mês = Σ veiculo_mes + Σ veiculo_unico ÷ meses + Σ contrato_mes ÷ veículos
 *   preço por veículo/mês = custo ÷ (1 − (tributos% + margem%))   ("por dentro": os % incidem sobre o preço)
 *   mensal = preço × veículos;  global = mensal × meses
 */
export function composition(companyId, bidId) {
  const bid = bidOf(companyId, bidId);
  const items = db.prepare('SELECT * FROM gov_bid_costs WHERE bid_id = ? ORDER BY sort, id').all(bid.id).map((c) => ({ ...c, kind_label: COST_KINDS[c.kind] || c.kind }));
  const V = bid.vehicles || 0; const M = bid.months || 0;
  const missing = [];
  if (!V) missing.push('quantidade de veículos'); if (!M) missing.push('duração em meses');
  const sum = (k) => items.filter((i) => i.kind === k).reduce((s, i) => s + (i.value_cents || 0), 0);
  const sumBp = (k) => items.filter((i) => i.kind === k).reduce((s, i) => s + (i.pct_bp || 0), 0);
  const tribBp = sumBp('tributo_pct'); const margBp = sumBp('margem_pct');
  const out = { bid_id: bid.id, vehicles: bid.vehicles, months: bid.months, estimated_cents: bid.estimated_cents, our_cents: bid.our_cents, items, missing, tributos_bp: tribBp, margem_bp: margBp, result: null, error: null };
  if (!items.length) return out;
  if (tribBp + margBp >= 10000) { out.error = 'Tributos + margem chegam a 100% ou mais: revise os percentuais.'; return out; }
  if (missing.length) return out;
  const custo = sum('veiculo_mes') + sum('veiculo_unico') / M + sum('contrato_mes') / V;
  const preco = Math.round(custo / (1 - (tribBp + margBp) / 10000));
  const mensal = preco * V; const global = mensal * M;
  out.result = {
    custo_veiculo_mes_cents: Math.round(custo), preco_veiculo_mes_cents: preco, mensal_cents: mensal, global_cents: global,
    tributos_veiculo_mes_cents: Math.round(preco * tribBp / 10000), margem_veiculo_mes_cents: Math.round(preco * margBp / 10000),
    vs_estimado_pct: bid.estimated_cents ? Math.round((global / bid.estimated_cents - 1) * 10000) / 100 : null,
  };
  return out;
}
const COST_RULES = {
  kind: (v) => { if (!COST_KINDS[v]) throw fail('TIPO_INVALIDO', 'Escolha o tipo do custo'); return v; },
  description: (v) => txt(v, 200),
};
function costFields(kind, b) {
  if (PCT_KINDS.includes(kind)) return { pct_bp: pctBp(b.pct ?? b.value, 'Percentual'), value_cents: null };
  return { value_cents: cents(b.value, 'Valor', { allowNull: false }), pct_bp: null };
}
function costOf(companyId, itemId) {
  const c = db.prepare('SELECT c.* FROM gov_bid_costs c JOIN gov_bids b ON b.id = c.bid_id WHERE c.id = ? AND b.company_id = ?').get(Number(itemId), companyId);
  if (!c) throw fail('NAO_ENCONTRADO', 'Item da composição não encontrado', 404);
  return c;
}
export function addCost(companyId, actor, bidId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const bid = bidOf(companyId, bidId);
  const data = clean(b, COST_RULES);
  if (!data.kind) throw fail('TIPO_INVALIDO', 'Escolha o tipo do custo');
  if (!data.description) throw fail('DESCRICAO_OBRIGATORIA', 'Descreva o custo');
  const v = costFields(data.kind, b);
  const sort = (db.prepare('SELECT MAX(sort) FROM gov_bid_costs WHERE bid_id = ?').pluck().get(bid.id) || 0) + 1;
  const t = now();
  db.prepare('INSERT INTO gov_bid_costs (bid_id, kind, description, value_cents, pct_bp, sort, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(bid.id, data.kind, data.description, v.value_cents, v.pct_bp, sort, by(actor), t, t);
  audit(companyId, who(actor), 'licitacao.composicao_custo', 'gov_bid', bid.id, { acao: 'incluido', tipo: data.kind, descricao: data.description, valor_cents: v.value_cents ?? null, pct_bp: v.pct_bp ?? null }); // 137
  return composition(companyId, bid.id);
}
export function updateCost(companyId, actor, itemId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const cur = costOf(companyId, itemId);
  const data = clean(b, COST_RULES);
  if ('description' in data && !data.description) throw fail('DESCRICAO_OBRIGATORIA', 'Descreva o custo');
  const kind = data.kind || cur.kind;
  const v = (b.value !== undefined || b.pct !== undefined || data.kind) ? costFields(kind, { value: b.value ?? (cur.value_cents != null ? cur.value_cents / 100 : undefined), pct: b.pct ?? (cur.pct_bp != null ? cur.pct_bp / 100 : undefined) }) : {};
  const all = { ...data, ...v };
  const keys = Object.keys(all);
  if (keys.length) {
    db.prepare(`UPDATE gov_bid_costs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(all), now(), cur.id);
    audit(companyId, who(actor), 'licitacao.composicao_custo', 'gov_bid', cur.bid_id, { acao: 'alterado', item: cur.id, antes: Object.fromEntries(keys.map((k) => [k, cur[k] ?? null])), depois: all }); // 137
  }
  return composition(companyId, cur.bid_id);
}
export function removeCost(companyId, actor, itemId) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const cur = costOf(companyId, itemId);
  db.prepare('DELETE FROM gov_bid_costs WHERE id = ?').run(cur.id);
  audit(companyId, who(actor), 'licitacao.composicao_custo', 'gov_bid', cur.bid_id, { acao: 'removido', item: cur.id, tipo: cur.kind, descricao: cur.description, valor_cents: cur.value_cents, pct_bp: cur.pct_bp }); // 137
  return composition(companyId, cur.bid_id);
}
/** Grava o preço global da composição como "nosso valor" da licitação (decisão de pessoa, auditada). */
export function applyComposition(companyId, actor, bidId) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const comp = composition(companyId, bidId);
  if (comp.error) throw fail('COMPOSICAO_INVALIDA', comp.error);
  if (!comp.result) throw fail('COMPOSICAO_INCOMPLETA', comp.missing.length ? `Falta informar na licitação: ${comp.missing.join(' e ')}` : 'Lance os custos primeiro');
  db.prepare('UPDATE gov_bids SET our_cents = ?, updated_at = ? WHERE id = ?').run(comp.result.global_cents, now(), comp.bid_id);
  audit(companyId, who(actor), 'licitacao.preco_aplicado', 'gov_bid', comp.bid_id, { de: comp.our_cents, para: comp.result.global_cents, preco_veiculo_mes: comp.result.preco_veiculo_mes_cents });
  return composition(companyId, comp.bid_id);
}

// ------------------------------------------------------------------ 4. contratos: empenhos, medições, saldo, atestados
export const COMMITMENT_KINDS = { ordinario: 'Ordinário', estimativo: 'Estimativo', global: 'Global' };
export const MEASUREMENT_STATUS = { rascunho: 'Rascunho', enviada: 'Enviada ao fiscal', atestada: 'Atestada pelo fiscal', faturada: 'Faturada (nota lançada)', cancelada: 'Cancelada' };

function commitmentsOf(contractId) {
  return db.prepare('SELECT * FROM gov_commitments WHERE contract_id = ? ORDER BY COALESCE(issued_at, \'\') DESC, id DESC').all(contractId).map((e) => {
    const used = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) FROM gov_invoices WHERE commitment_id = ?').pluck().get(e.id);
    return { ...e, kind_label: COMMITMENT_KINDS[e.kind] || e.kind, used_cents: used, balance_cents: e.amount_cents - e.cancelled_cents - used };
  });
}
function measurementsOf(contractId) {
  return db.prepare('SELECT * FROM gov_measurements WHERE contract_id = ? ORDER BY period DESC, id DESC').all(contractId)
    .map((m) => ({ ...m, net_cents: m.gross_cents - m.glosa_cents, status_label: MEASUREMENT_STATUS[m.status] || m.status }));
}
function attestationsOf(c) {
  return db.prepare("SELECT id, name, number, issued_at, file IS NOT NULL AS has_file FROM gov_certificates WHERE company_id = ? AND contract_id = ? AND kind = 'atestado' ORDER BY COALESCE(issued_at, '') DESC").all(c.company_id, c.id)
    .map((a) => ({ ...a, has_file: !!a.has_file }));
}
function balanceOf(c, commitments) {
  const billed = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) FROM gov_invoices WHERE contract_id = ?').pluck().get(c.id);
  const remaining = c.total_cents != null ? c.total_cents - billed : null;
  return {
    total_cents: c.total_cents, billed_cents: billed, remaining_cents: remaining,
    months_left: remaining != null && c.monthly_cents ? Math.floor((remaining / c.monthly_cents) * 10) / 10 : null,
    commitments_balance_cents: commitments.length ? commitments.reduce((s, e) => s + e.balance_cents, 0) : null,
  };
}
/** Blocos extras do detalhe do contrato. */
export function contractExtras(c) {
  const commitments = commitmentsOf(c.id);
  return { commitments, measurements: measurementsOf(c.id), attestations: attestationsOf(c), balance: balanceOf(c, commitments) };
}
/** Alertas extras de contrato vigente: saldo de empenho, saldo contratual, medição do mês passado, atestado. */
export function contractExtraAlerts(c, invoices, day = today()) {
  if (c.status !== 'vigente') return [];
  const out = [];
  const commitments = commitmentsOf(c.id);
  const bal = balanceOf(c, commitments);
  if (commitments.length && c.monthly_cents && bal.commitments_balance_cents < c.monthly_cents) {
    out.push({ kind: 'empenho', level: bal.commitments_balance_cents <= 0 ? 'vencido' : 'proximo', text: `Saldo de empenho ${brl(bal.commitments_balance_cents)}: menos de um mês de faturamento — peça reforço de empenho ao órgão` });
  }
  if (bal.remaining_cents != null && c.monthly_cents && bal.remaining_cents < 2 * c.monthly_cents) {
    out.push({ kind: 'saldo', level: bal.remaining_cents <= 0 ? 'vencido' : 'proximo', text: `Saldo do contrato ${brl(bal.remaining_cents)} (${bal.months_left ?? 0} mês(es) de faturamento): veja aditivo de valor ou prorrogação` });
  }
  // medição: só para contratos que já usam medição (evita alerta em quem fatura direto)
  const usesMeasurement = db.prepare("SELECT 1 FROM gov_measurements WHERE contract_id = ? AND status <> 'cancelada' LIMIT 1").get(c.id);
  if (usesMeasurement) {
    const p = prevPeriod(day);
    const started = !c.start_date || c.start_date <= `${p}-${String(daysInMonth(p)).padStart(2, '0')}`;
    const notEnded = !c.end_date || c.end_date >= `${p}-01`;
    const has = db.prepare("SELECT 1 FROM gov_measurements WHERE contract_id = ? AND period = ? AND status <> 'cancelada'").get(c.id, p) || invoices.some((i) => i.period === p);
    if (started && notEnded && !has) out.push({ kind: 'medicao', level: 'proximo', text: `Medição de ${p.split('-').reverse().join('/')} ainda não lançada` });
  }
  if (c.start_date && daysBetween(c.start_date, day) >= 365 && !attestationsOf(c).length) {
    out.push({ kind: 'atestado', level: 'proximo', text: 'Contrato com mais de 1 ano e sem atestado de capacidade técnica: peça ao órgão (cadastre em Certidões, tipo atestado, ligado ao contrato)' });
  }
  return out;
}

const COMMITMENT_RULES = {
  number: (v) => txt(v, 60), kind: (v) => { if (!COMMITMENT_KINDS[v]) throw fail('TIPO_INVALIDO', 'Tipo de empenho inválido'); return v; },
  issued_at: (v) => date(v, 'Data do empenho'), fiscal_year: (v) => int(v, 'Exercício', 2100),
  amount: (v) => cents(v, 'Valor do empenho', { allowNull: false }), cancelled: (v) => cents(v, 'Valor anulado') ?? 0, notes: (v) => longTxt(v, 1000),
};
const commitmentCols = (o) => { if ('amount' in o) { o.amount_cents = o.amount; delete o.amount; } if ('cancelled' in o) { o.cancelled_cents = o.cancelled; delete o.cancelled; } return o; };
export function assertCommitment(contractId, commitmentId) {
  if (!db.prepare('SELECT 1 FROM gov_commitments WHERE id = ? AND contract_id = ?').get(commitmentId, contractId)) throw fail('EMPENHO_INVALIDO', 'Empenho não pertence a este contrato', 404);
}
export function addCommitment(companyId, actor, contractId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const c = getContract(companyId, contractId);
  const data = commitmentCols(clean(b, COMMITMENT_RULES));
  if (!data.number) throw fail('NUMERO_OBRIGATORIO', 'Informe o número da nota de empenho');
  if (data.amount_cents == null) throw fail('VALOR_INVALIDO', 'Informe o valor do empenho');
  if ((data.cancelled_cents || 0) > data.amount_cents) throw fail('VALOR_INVALIDO', 'A anulação passa do valor do empenho');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO gov_commitments (contract_id, number, kind, issued_at, fiscal_year, amount_cents, cancelled_cents, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(c.id, data.number, data.kind || 'estimativo', data.issued_at || null, data.fiscal_year ?? (data.issued_at ? Number(data.issued_at.slice(0, 4)) : null), data.amount_cents, data.cancelled_cents || 0, data.notes || null, by(actor), t, t).lastInsertRowid);
  audit(companyId, who(actor), 'contrato_publico.empenho', 'gov_contract', c.id, { empenho: id, numero: data.number, valor: data.amount_cents });
  return getContract(companyId, c.id);
}
export function updateCommitment(companyId, actor, commitmentId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const cur = db.prepare('SELECT e.* FROM gov_commitments e JOIN gov_contracts c ON c.id = e.contract_id WHERE e.id = ? AND c.company_id = ?').get(Number(commitmentId), companyId);
  if (!cur) throw fail('NAO_ENCONTRADO', 'Empenho não encontrado', 404);
  const data = commitmentCols(clean(b, COMMITMENT_RULES));
  if ('number' in data && !data.number) throw fail('NUMERO_OBRIGATORIO', 'Informe o número da nota de empenho');
  if ((data.cancelled_cents ?? cur.cancelled_cents) > (data.amount_cents ?? cur.amount_cents)) throw fail('VALOR_INVALIDO', 'A anulação passa do valor do empenho');
  const keys = Object.keys(data);
  if (keys.length) db.prepare(`UPDATE gov_commitments SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(data), now(), cur.id);
  audit(companyId, who(actor), 'contrato_publico.empenho', 'gov_contract', cur.contract_id, { empenho: cur.id, alterado: keys });
  return getContract(companyId, cur.contract_id);
}

/** Sugestão do valor bruto da medição: mensal × veículos-dia disponíveis ÷ (veículos do contrato × dias da competência). */
export function suggestGross(c, vehicleDays, daysPeriod) {
  if (!c.monthly_cents || !c.vehicles || !daysPeriod || vehicleDays == null) return null;
  return Math.round(c.monthly_cents * vehicleDays / (c.vehicles * daysPeriod));
}
function measurementOf(companyId, id) {
  const m = db.prepare('SELECT m.* FROM gov_measurements m JOIN gov_contracts c ON c.id = m.contract_id WHERE m.id = ? AND c.company_id = ?').get(Number(id), companyId);
  if (!m) throw fail('NAO_ENCONTRADA', 'Medição não encontrada', 404);
  return m;
}
export function addMeasurement(companyId, actor, contractId, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const c = getContract(companyId, contractId);
  if (c.status !== 'vigente') throw fail('CONTRATO_INATIVO', 'Só contrato vigente recebe medição');
  const p = period(b.period);
  const dip = int(b.days_in_period, 'Dias da competência', 31) || daysInMonth(p);
  const vehicles = int(b.vehicles, 'Veículos') ?? c.vehicles ?? null;
  const vdays = int(b.vehicle_days, 'Veículos-dia', 100000) ?? (vehicles != null ? vehicles * dip : null);
  const gross = cents(b.gross, 'Valor bruto') ?? suggestGross(c, vdays, dip);
  if (gross == null) throw fail('VALOR_INVALIDO', 'Informe o valor bruto da medição (sem valor mensal e veículos no contrato o sistema não sugere)');
  const glosa = cents(b.glosa, 'Glosa') ?? 0;
  if (glosa > gross) throw fail('VALOR_INVALIDO', 'A glosa passa do valor bruto');
  if (glosa > 0 && !txt(b.glosa_reason)) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo da glosa');
  if (db.prepare("SELECT 1 FROM gov_measurements WHERE contract_id = ? AND period = ? AND status <> 'cancelada'").get(c.id, p)) throw fail('MEDICAO_REPETIDA', 'Já existe medição desta competência (cancele a anterior para refazer)', 409);
  const t = now();
  const id = Number(db.prepare(`INSERT INTO gov_measurements (contract_id, period, vehicles, vehicle_days, days_in_period, gross_cents, glosa_cents, glosa_reason, status, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?, ?, ?)`).run(c.id, p, vehicles, vdays, dip, gross, glosa, txt(b.glosa_reason, 500), longTxt(b.notes, 1000), by(actor), t, t).lastInsertRowid);
  audit(companyId, who(actor), 'contrato_publico.medicao', 'gov_contract', c.id, { medicao: id, competencia: p, bruto: gross, glosa });
  return getContract(companyId, c.id);
}
const NEXT = { rascunho: ['enviada', 'cancelada'], enviada: ['atestada', 'rascunho', 'cancelada'], atestada: ['cancelada'], faturada: [], cancelada: [] };
export function updateMeasurement(companyId, actor, id, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const m = measurementOf(companyId, id);
  const data = {};
  if (m.status === 'rascunho' || m.status === 'enviada') {
    if (b.vehicles !== undefined) data.vehicles = int(b.vehicles, 'Veículos');
    if (b.vehicle_days !== undefined) data.vehicle_days = int(b.vehicle_days, 'Veículos-dia', 100000);
    if (b.gross !== undefined) data.gross_cents = cents(b.gross, 'Valor bruto', { allowNull: false });
    if (b.glosa !== undefined) data.glosa_cents = cents(b.glosa, 'Glosa') ?? 0;
    if (b.glosa_reason !== undefined) data.glosa_reason = txt(b.glosa_reason, 500);
  } else if (['vehicles', 'vehicle_days', 'gross', 'glosa'].some((k) => b[k] !== undefined)) throw fail('MEDICAO_TRAVADA', 'Medição atestada ou faturada não muda de valor');
  if (b.notes !== undefined) data.notes = longTxt(b.notes, 1000);
  const gross = data.gross_cents ?? m.gross_cents; const glosa = data.glosa_cents ?? m.glosa_cents;
  if (glosa > gross) throw fail('VALOR_INVALIDO', 'A glosa passa do valor bruto');
  if (glosa > 0 && !(data.glosa_reason ?? m.glosa_reason)) throw fail('MOTIVO_OBRIGATORIO', 'Informe o motivo da glosa');
  if (b.status && b.status !== m.status) {
    if (!MEASUREMENT_STATUS[b.status] || !NEXT[m.status].includes(b.status)) throw fail('STATUS_INVALIDO', `Não dá para passar de "${MEASUREMENT_STATUS[m.status]}" para "${MEASUREMENT_STATUS[b.status] || b.status}"`);
    data.status = b.status;
    if (b.status === 'enviada') data.sent_at = date(b.sent_at, 'Data do envio') || today();
    if (b.status === 'atestada') {
      data.attested_by = txt(b.attested_by, 160);
      if (!data.attested_by) throw fail('FISCAL_OBRIGATORIO', 'Informe quem atestou (fiscal do contrato)');
      data.attested_at = date(b.attested_at, 'Data do atesto') || today();
    }
  }
  const keys = Object.keys(data);
  if (keys.length) db.prepare(`UPDATE gov_measurements SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(data), now(), m.id);
  audit(companyId, who(actor), 'contrato_publico.medicao', 'gov_contract', m.contract_id, { medicao: m.id, ...(data.status ? { de: m.status, para: data.status } : { alterado: keys }) });
  return getContract(companyId, m.contract_id);
}
/** Lança a nota fiscal da medição atestada (valor líquido = bruto − glosa). */
export function invoiceFromMeasurement(companyId, actor, id, b = {}) {
  pessoaCom229(actor, 'licitacoes.editar', 'altera licitações e contratos públicos'); // 229 (P-228a): antes só a rota conferia
  const m = measurementOf(companyId, id);
  if (m.status !== 'atestada') throw fail('MEDICAO_NAO_ATESTADA', 'Só a medição atestada pelo fiscal vira nota');
  const commitmentId = b.commitment_id ? Number(b.commitment_id) : null;
  if (commitmentId) assertCommitment(m.contract_id, commitmentId);
  const issued = date(b.issued_at, 'Emissão') || today();
  const t = now();
  db.transaction(() => {
    const inv = Number(db.prepare(`INSERT INTO gov_invoices (contract_id, period, number, amount_cents, issued_at, commitment_id, measurement_id, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(m.contract_id, m.period, txt(b.number, 40), m.gross_cents - m.glosa_cents, issued, commitmentId, m.id, by(actor), t, t).lastInsertRowid);
    db.prepare("UPDATE gov_measurements SET status = 'faturada', invoice_id = ?, updated_at = ? WHERE id = ?").run(inv, t, m.id);
  })();
  audit(companyId, who(actor), 'contrato_publico.medicao_faturada', 'gov_contract', m.contract_id, { medicao: m.id, valor: m.gross_cents - m.glosa_cents });
  return getContract(companyId, m.contract_id);
}

// ------------------------------------------------------------------ meta
export const META = (companyId) => ({
  req_sections: REQ_SECTIONS, req_status: REQ_STATUS, cost_kinds: COST_KINDS, commitment_kinds: COMMITMENT_KINDS, measurement_status: MEASUREMENT_STATUS,
  entities: companyId ? entities(companyId) : [], legal_source: LEGAL_SOURCE,
});
