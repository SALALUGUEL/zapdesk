// ---------------------------------------------------------------------------
// Jurídico — gestão (frente SAL LEGAL, migração 096). Complementa src/juridico.js com:
//  CONTRATOS COM TERCEIROS: fornecedores, prestadores, locação de imóveis, software etc. — vigência, valor,
//    renovação automática, AVISO PRÉVIO (último dia para avisar que não renova), data-base de reajuste,
//    responsável, anexos cifrados, histórico de renovações/aditivos/reajustes e alertas (vencendo em 60 dias,
//    aviso prévio em 30 dias, reajuste em 30 dias, vencido ainda vigente). Tarefa opcional para o responsável.
//  NOTIFICAÇÕES EXTRAJUDICIAIS DE COBRANÇA: a partir das contas de clientes VENCIDAS e em aberto no 💰 Financeiro,
//    gera o texto com um MODELO do Jurídico (campos {{notificado.*}} e {{debito.*}}), congelado (HTML + SHA-256) e
//    pronto para imprimir/salvar em PDF. Fluxo: rascunho → APROVADA (por pessoa, com confirmação expressa) →
//    enviada (e-mail pelo servidor configurado, ou registro manual: Correios com AR, cartório, em mãos, WhatsApp
//    ou e-mail enviados à mão). Nada sai sem aprovação humana; antes de aprovar e de enviar o sistema confere se
//    as contas continuam em aberto.
//  CARTEIRA E PROVISÃO (CPC 25): o risco é classificado por PESSOA (histórico em legal_risk_history, src/juridico.js);
//    aqui se calcula a provisão SUGERIDA (prováveis), o passivo contingente a divulgar (possíveis) e o que não entra
//    (remotos), com avisos de classificação ausente ou antiga. Relatório para a diretoria (página para imprimir).
//  ALERTAS DIÁRIOS AO RESPONSÁVEL por e-mail e/ou WhatsApp (prazos, audiências e contratos), desligados por
//    padrão; cada pessoa recebe no máximo um por dia e por canal, só se tiver permissão do Jurídico.
//  PERMISSÕES: juridico.ver / juridico.gerenciar (HUMAN_ONLY). Notificações de cobrança leem o Financeiro: exigem
//    também financeiro.ver (ou financeiro.editar). O Lion não vê nada disto.
// Documentação: docs/JURIDICO.md
// ---------------------------------------------------------------------------
import express from 'express';
import { ehMarcaSal, marcaHtml, MARCA_CSS, marcaOuLogo } from './core/marca.js'; // 163: logo oficial SAL na notificação (docs/MARCA-SAL.md)
import { botaoImprimir } from './core/csp.js'; // 147: botão Imprimir sem handler inline (CSP rígida)
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { comTeto, levarTeto, comLista } from './core/lista-teto.js'; // 219 (P-215a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { isoDate, digits, fmtDoc, isCpf, isCnpj, isEmail, ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can, nomeDaPermissao } from './core/permissions.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import { renderMarkup } from './contracts/store.js';
import { sendMail } from './core/mailer.js';
import { getSender } from './avisos.js';
import { createTask } from './tarefas.js';
import { code as caseCode, today, addDays, parseCents, RISKS, KINDS, TEMPLATE_FIELDS, checkTemplate, fieldValues, formatCnj, HEARING_KINDS, OUTCOMES, COST_KINDS } from './juridico.js';
import './financeiro.js';                     // fin_entries
import './crm/customers.js';                  // customers
import { contemSemAcento } from './core/sem-acento.js'; // 220 (P-219d): procura sem acento (função crm_norm)

migration('096_juridico_gestao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS legal_third_contracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- sequência por empresa (CT-00001)
    entity_id INTEGER,                          -- empresa do grupo (legal_entities)
    kind TEXT NOT NULL,                         -- fornecimento | servico | locacao_imovel | software | comodato | parceria | outro
    counterparty TEXT NOT NULL, doc TEXT,       -- a outra parte (nome e CPF/CNPJ conferido)
    object TEXT NOT NULL,
    start_date TEXT, end_date TEXT,             -- sem fim = prazo indeterminado
    value_cents INTEGER, value_period TEXT,     -- mensal | anual | total | outro
    auto_renew INTEGER NOT NULL DEFAULT 0,
    notice_days INTEGER,                        -- aviso prévio para não renovar/rescindir (dias antes do fim)
    readjust_index TEXT, readjust_date TEXT,    -- índice e próxima data-base do reajuste (como está no contrato)
    responsible_id INTEGER,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'vigente',     -- vigente | encerrado | rescindido
    status_reason TEXT, closed_at INTEGER, closed_by INTEGER,
    task_id INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_ltc_company ON legal_third_contracts(company_id, status, end_date);
  CREATE TABLE IF NOT EXISTS legal_contract_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    contract_id INTEGER NOT NULL REFERENCES legal_third_contracts(id),
    kind TEXT NOT NULL,                         -- renovacao | aditivo | reajuste | sistema
    date TEXT NOT NULL,
    old_end TEXT, new_end TEXT, old_value_cents INTEGER, new_value_cents INTEGER,
    note TEXT,
    user_id INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lce_contract ON legal_contract_events(contract_id, id);
  CREATE TABLE IF NOT EXISTS legal_contract_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    contract_id INTEGER NOT NULL REFERENCES legal_third_contracts(id),
    title TEXT,
    file TEXT NOT NULL, file_name TEXT, mime TEXT, size INTEGER,
    archived_at INTEGER, archived_by INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lcf_contract ON legal_contract_files(contract_id);
  CREATE TABLE IF NOT EXISTS legal_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number INTEGER NOT NULL,                    -- NOT-00001
    doc TEXT NOT NULL, customer_id INTEGER, name TEXT, address TEXT, email TEXT,
    entries_json TEXT NOT NULL,                 -- contas do Financeiro no momento da geração (id, descrição, vencimento, valor)
    total_cents INTEGER NOT NULL, oldest_due TEXT, pay_by TEXT,
    entity_id INTEGER, case_id INTEGER,
    template_id INTEGER, template_name TEXT,
    html TEXT NOT NULL, sha256 TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'rascunho',    -- rascunho | aprovada | enviada | cancelada
    approved_by INTEGER, approved_at INTEGER,
    sent_channel TEXT, sent_at INTEGER, sent_by INTEGER, sent_to TEXT, tracking TEXT, send_error TEXT,
    cancel_reason TEXT, canceled_by INTEGER, canceled_at INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_ln_company ON legal_notices(company_id, status, doc);
  CREATE TABLE IF NOT EXISTS legal_alert_subs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    email TEXT,
    by_email INTEGER NOT NULL DEFAULT 0, by_whatsapp INTEGER NOT NULL DEFAULT 0,
    days INTEGER NOT NULL DEFAULT 7,
    active INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS legal_alert_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    day TEXT NOT NULL, channel TEXT NOT NULL,   -- email | whatsapp
    status TEXT NOT NULL,                       -- enviando | enviado | vazio | falhou
    items INTEGER, error TEXT, created_at INTEGER NOT NULL,
    UNIQUE (company_id, user_id, day, channel)
  );`);
});

// ========================================================================== utilitários
const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const longTxt = (v, max = 5000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
const brDate = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');
const brl = (c) => (c == null ? '' : (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const dateOr = (v, label, fallback = null) => { if (v === '' || v == null) return fallback; const x = isoDate(v); if (!x) throw fail('DATA_INVALIDA', `${label}: data inválida`); return x; };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
export const contractCode = (n) => `CT-${String(n).padStart(5, '0')}`;
export const noticeCode = (n) => `NOT-${String(n).padStart(5, '0')}`;
const DIR = path.join(DATA_DIR, 'juridico');   // mesma pasta cifrada do Jurídico (já entra no backup dos arquivos)
const MAX_FILE = 15 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam o Jurídico. O Lion não vê processos, contratos nem notificações.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!can(actor, 'juridico.ver') && !can(actor, 'juridico.gerenciar')) throw new PermissionError(`Sem permissão: ver o Jurídico (permissão "${nomeDaPermissao('juridico.ver')}")`); // 225
  return u;
}
function manager(actor) {
  const u = human(actor);
  requirePerm(actor, 'juridico.gerenciar', 'Sem permissão: precisa de "Jurídico: gerenciar"');
  return u;
}
function finReader(actor) {
  if (!can(actor, 'financeiro.ver') && !can(actor, 'financeiro.editar')) throw new PermissionError(`As notificações de cobrança usam as contas do Financeiro: precisa também da permissão "${nomeDaPermissao('financeiro.ver')}"`); // 225 (P-224b): nome como em Perfis e acessos
}
const who = (u) => ({ type: 'user', id: u.id });
const userIn = (cid, id, label = 'Responsável') => {
  if (id === '' || id == null) return null;
  const r = db.prepare('SELECT id FROM users WHERE id = ? AND company_id = ? AND active = 1').get(Number(id), cid);
  if (!r) throw fail('USUARIO_INVALIDO', `${label} não encontrado`);
  return r.id;
};
const entityIn = (cid, id) => {
  if (id === '' || id == null) return null;
  const r = db.prepare('SELECT id FROM legal_entities WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw fail('REFERENCIA_INVALIDA', 'Empresa do grupo não encontrada');
  return r.id;
};
const defaultEntity = (cid) => db.prepare('SELECT id FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid)?.id ?? null;

// ========================================================================== CONTRATOS COM TERCEIROS
export const CONTRACT_KINDS = {
  fornecimento: 'Fornecimento (peças, combustível, produtos)', servico: 'Prestação de serviços (oficina, limpeza, guincho, contabilidade…)',
  locacao_imovel: 'Locação de imóvel (loja, pátio, escritório)', software: 'Software / sistema / telefonia', comodato: 'Comodato / cessão',
  parceria: 'Parceria / representação comercial', outro: 'Outro',
};
export const VALUE_PERIODS = { mensal: 'por mês', anual: 'por ano', total: 'total do contrato', outro: 'outro' };
export const CONTRACT_STATUS = { vigente: 'Vigente', encerrado: 'Encerrado', rescindido: 'Rescindido' };
export const CONTRACT_EVENT_KINDS = { renovacao: 'Renovação', aditivo: 'Aditivo', reajuste: 'Reajuste', sistema: 'Registro' };
// Janelas de alerta (escolha de uso interno, não regra legal): fim em 60 dias, aviso prévio e reajuste em 30 dias.
export const CONTRACT_ALERT_DAYS = 60;
export const NOTICE_ALERT_DAYS = 30;

/** Situação de alerta de um contrato vigente (pura: recebe a linha e o dia). */
export function contractAlerts(k, day = today()) {
  const out = [];
  if (k.status !== 'vigente') return out;
  if (k.end_date) {
    const left = daysBetween(day, k.end_date);
    if (left < 0) out.push({ level: 'vencido', text: `Terminou em ${brDate(k.end_date)} e continua como vigente${k.auto_renew ? ' (renovação automática? registre a renovação)' : ' — registre a renovação ou o encerramento'}` });
    else if (left <= CONTRACT_ALERT_DAYS) out.push({ level: 'vencendo', text: left === 0 ? 'Termina hoje' : `Termina em ${left} dia(s) (${brDate(k.end_date)})` });
    if (k.notice_days > 0) {
      const lastDay = addDays(k.end_date, -k.notice_days);
      const nl = daysBetween(day, lastDay);
      if (nl >= 0 && nl <= NOTICE_ALERT_DAYS) out.push({ level: 'aviso', date: lastDay, text: `Último dia do aviso prévio (${k.notice_days} dias) para não ${k.auto_renew ? 'renovar' : 'prorrogar'}: ${brDate(lastDay)}${nl === 0 ? ' — é hoje' : ` (faltam ${nl})`}` });
    }
  }
  if (k.readjust_date) {
    const rl = daysBetween(day, k.readjust_date);
    if (rl <= NOTICE_ALERT_DAYS) out.push({ level: rl < 0 ? 'vencido' : 'reajuste', text: rl < 0 ? `Reajuste previsto em ${brDate(k.readjust_date)} sem registro — registre o reajuste e a próxima data-base` : `Reajuste${k.readjust_index ? ` (${k.readjust_index})` : ''} na data-base ${brDate(k.readjust_date)}` });
  }
  return out;
}
const noticeLastDay = (k) => (k.end_date && k.notice_days > 0 ? addDays(k.end_date, -k.notice_days) : null);

function contractRow(cid, id) {
  const k = db.prepare('SELECT * FROM legal_third_contracts WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!k) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  return k;
}
function contractShape(k, day = today()) {
  return {
    ...k, code: contractCode(k.number), kind_label: CONTRACT_KINDS[k.kind] || k.kind, status_label: CONTRACT_STATUS[k.status] || k.status,
    value_period_label: k.value_period ? VALUE_PERIODS[k.value_period] : null, doc_fmt: k.doc ? fmtDoc(k.doc) : null,
    notice_last_day: noticeLastDay(k), alerts: contractAlerts(k, day),
  };
}
function contractLog(cid, contractId, userId, kind, body, extra = {}) {
  db.prepare('INSERT INTO legal_contract_events (company_id, contract_id, kind, date, old_end, new_end, old_value_cents, new_value_cents, note, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, contractId, kind, extra.date || today(), extra.old_end ?? null, extra.new_end ?? null, extra.old_value_cents ?? null, extra.new_value_cents ?? null, String(body).slice(0, 1000), userId || null, now());
}

function cleanContract(cid, b, cur = {}) {
  const v = {}; const isNew = !cur.id;
  if (isNew || b.kind !== undefined) { if (!CONTRACT_KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha o tipo do contrato'); v.kind = b.kind; }
  if (isNew || b.counterparty !== undefined) { const s = txt(b.counterparty, 160); if (!s || s.length < 2) throw fail('SEM_PARTE', 'Informe a outra parte (fornecedor, locador, prestador)'); v.counterparty = s; }
  if (b.doc !== undefined) {
    const d = digits(b.doc);
    if (d && !(d.length === 11 ? isCpf(d) : d.length === 14 ? isCnpj(d) : false)) throw fail('DOC_INVALIDO', 'CPF/CNPJ da outra parte inválido');
    v.doc = d || null;
  }
  if (isNew || b.object !== undefined) { const s = txt(b.object, 300); if (!s || s.length < 3) throw fail('SEM_OBJETO', 'Descreva o objeto do contrato'); v.object = s; }
  if (b.entity_id !== undefined) v.entity_id = entityIn(cid, b.entity_id);
  if (b.start_date !== undefined) v.start_date = dateOr(b.start_date, 'Início');
  if (b.end_date !== undefined) v.end_date = dateOr(b.end_date, 'Fim');
  if (b.value !== undefined) v.value_cents = parseCents(b.value, 'Valor');
  if (b.value_period !== undefined) { const p = b.value_period || null; if (p && !VALUE_PERIODS[p]) throw fail('PERIODO_INVALIDO', 'Período do valor inválido'); v.value_period = p; }
  if (b.auto_renew !== undefined) v.auto_renew = truthy(b.auto_renew) ? 1 : 0;
  if (b.notice_days !== undefined) {
    if (b.notice_days === '' || b.notice_days == null) v.notice_days = null;
    else { const n = Number(b.notice_days); if (!Number.isInteger(n) || n < 0 || n > 730) throw fail('AVISO_INVALIDO', 'Aviso prévio: de 0 a 730 dias'); v.notice_days = n; }
  }
  if (b.readjust_index !== undefined) v.readjust_index = txt(b.readjust_index, 60);
  if (b.readjust_date !== undefined) v.readjust_date = dateOr(b.readjust_date, 'Data-base do reajuste');
  if (b.responsible_id !== undefined) v.responsible_id = userIn(cid, b.responsible_id);
  if (b.notes !== undefined) v.notes = longTxt(b.notes, 3000);
  const m = { ...cur, ...v };
  if (m.start_date && m.end_date && m.end_date < m.start_date) throw fail('DATAS_INVALIDAS', 'O fim não pode ser antes do início');
  if (m.notice_days && !m.end_date) throw fail('AVISO_SEM_FIM', 'Aviso prévio só faz sentido com data de fim (prazo determinado)');
  return v;
}

export function listContracts(cid, actor, { q = '', status = 'vigente', kind = '', alerta = '' } = {}) {
  viewer(actor);
  const where = ['k.company_id = ?']; const args = [cid];
  if (CONTRACT_STATUS[status]) { where.push('k.status = ?'); args.push(status); }
  if (CONTRACT_KINDS[kind]) { where.push('k.kind = ?'); args.push(kind); }
  const s = txt(q, 80);
  if (s) {
    const like = `%${s}%`; const d = digits(s);
    const parts = ['k.counterparty LIKE ?', 'k.object LIKE ?']; args.push(like, like);
    if (d.length >= 4) { parts.push('k.doc LIKE ?'); args.push(`%${d}%`); }
    const m = s.match(/^ct-?0*(\d+)$/i); if (m) { parts.push('k.number = ?'); args.push(Number(m[1])); }
    const sa = contemSemAcento(['k.counterparty', 'k.object'], s); parts.push(sa.sql); args.push(...sa.args); // 220 (P-219d): sem acento
    where.push(`(${parts.join(' OR ')})`);
  }
  const day = today();
  const brutas = comTeto(`SELECT k.*, u.name AS responsible_name, le.razao AS entity_razao, le.fantasia AS entity_fantasia FROM legal_third_contracts k
    LEFT JOIN users u ON u.id = k.responsible_id AND u.company_id = k.company_id
    LEFT JOIN legal_entities le ON le.id = k.entity_id AND le.company_id = k.company_id
    WHERE ${where.join(' AND ')} ORDER BY CASE k.status WHEN 'vigente' THEN 0 ELSE 1 END, COALESCE(k.end_date, '9999'), k.number DESC`, args, 2000); // 219 (P-215a)
  let rows = brutas.map((k) => ({ ...contractShape(k, day), entity_name: k.entity_fantasia || k.entity_razao || null }));
  if (truthy(alerta)) rows = rows.filter((k) => k.alerts.length);
  return levarTeto(brutas, rows);
}

export function createContract(cid, actor, b = {}) {
  const u = manager(actor);
  const v = cleanContract(cid, b);
  if (v.entity_id == null && b.entity_id === undefined) v.entity_id = defaultEntity(cid);
  const t = now();
  const id = db.transaction(() => {
    const n = (db.prepare('SELECT MAX(number) FROM legal_third_contracts WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    const cols = { company_id: cid, number: n, ...v, status: 'vigente', created_by: u.id, created_at: t, updated_at: t };
    const keys = Object.keys(cols);
    return Number(db.prepare(`INSERT INTO legal_third_contracts (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(cols)).lastInsertRowid);
  })();
  contractLog(cid, id, u.id, 'sistema', `Contrato cadastrado · ${CONTRACT_KINDS[v.kind]}`);
  audit(cid, who(u), 'juridico.contrato_terceiro_criado', 'legal_third_contract', id, { tipo: v.kind });
  if (truthy(b.criar_tarefa)) contractTask(cid, actor, u, id);
  return contractDetail(cid, actor, id);
}

/** Tarefa para o responsável no último dia do aviso prévio (ou no fim do contrato), só com o código e o objeto. */
function contractTask(cid, actor, u, id) {
  const k = contractRow(cid, id);
  const due = noticeLastDay(k) || k.end_date;
  if (!due) throw fail('SEM_DATA', 'Para criar a tarefa, informe a data de fim do contrato');
  const task = createTask(cid, actor, {
    title: `📑 Contrato ${contractCode(k.number)}: ${noticeLastDay(k) ? 'decidir renovação (último dia do aviso prévio)' : 'termina — renovar ou encerrar'}`.slice(0, 200),
    due_date: due, assignee_id: k.responsible_id || u.id, priority: 'alta',
    description: `Contrato com terceiro ${contractCode(k.number)} (⚖️ Jurídico › Contratos): ${k.object}`.slice(0, 1000), link_type: 'outro', link_ref: `Jurídico ${contractCode(k.number)}`,
  });
  db.prepare('UPDATE legal_third_contracts SET task_id = ? WHERE id = ?').run(task.id, k.id);
  contractLog(cid, k.id, u.id, 'sistema', `📋 Tarefa criada para ${brDate(due)}`);
  return task.id;
}

export function updateContract(cid, actor, id, b = {}) {
  const u = manager(actor);
  const cur = contractRow(cid, id);
  const v = cleanContract(cid, b, cur);
  const changed = Object.keys(v).filter((k) => cur[k] !== v[k] && !(cur[k] == null && v[k] == null));
  if (changed.length) {
    db.prepare(`UPDATE legal_third_contracts SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...changed.map((k) => v[k]), now(), cur.id);
    contractLog(cid, cur.id, u.id, 'sistema', `Cadastro alterado (${changed.length} campo(s))`);
    audit(cid, who(u), 'juridico.contrato_terceiro_alterado', 'legal_third_contract', cur.id, { campos: changed });
  }
  if (truthy(b.criar_tarefa)) contractTask(cid, actor, u, cur.id);
  return contractDetail(cid, actor, cur.id);
}

/** Renovação, aditivo ou reajuste: muda fim e/ou valor e guarda o antes/depois no histórico. Nada é apagado. */
export function amendContract(cid, actor, id, b = {}) {
  const u = manager(actor);
  const k = contractRow(cid, id);
  if (k.status !== 'vigente') throw fail('CONTRATO_FECHADO', 'Só contrato vigente recebe renovação, aditivo ou reajuste (reative antes)', 409);
  const kind = b.kind;
  if (!['renovacao', 'aditivo', 'reajuste'].includes(kind)) throw fail('TIPO_INVALIDO', 'Escolha: renovação, aditivo ou reajuste');
  const date = dateOr(b.date, 'Data', today());
  const newEnd = dateOr(b.new_end_date, 'Novo fim');
  const newValue = parseCents(b.new_value, 'Novo valor');
  const nextReadjust = dateOr(b.next_readjust_date, 'Próxima data-base do reajuste');
  const note = longTxt(b.note, 1000);
  if (kind === 'renovacao' && !newEnd) throw fail('SEM_FIM', 'Renovação: informe o novo fim');
  if (kind === 'reajuste' && newValue == null) throw fail('SEM_VALOR', 'Reajuste: informe o novo valor');
  if (kind === 'aditivo' && !newEnd && newValue == null && !note) throw fail('SEM_MUDANCA', 'Aditivo: informe o que mudou (novo fim, novo valor ou a descrição)');
  if (newEnd && k.start_date && newEnd < k.start_date) throw fail('DATAS_INVALIDAS', 'O novo fim não pode ser antes do início');
  const set = {};
  if (newEnd) set.end_date = newEnd;
  if (newValue != null) set.value_cents = newValue;
  if (nextReadjust) set.readjust_date = nextReadjust;
  db.transaction(() => {
    if (Object.keys(set).length) db.prepare(`UPDATE legal_third_contracts SET ${Object.keys(set).map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), k.id);
    contractLog(cid, k.id, u.id, kind, `${CONTRACT_EVENT_KINDS[kind]}${newEnd ? ` · fim ${brDate(k.end_date) || '—'} → ${brDate(newEnd)}` : ''}${newValue != null ? ` · valor ${brl(k.value_cents) || '—'} → ${brl(newValue)}` : ''}${nextReadjust ? ` · próximo reajuste ${brDate(nextReadjust)}` : ''}${note ? ` · ${note}` : ''}`,
      { date, old_end: newEnd ? k.end_date : null, new_end: newEnd, old_value_cents: newValue != null ? k.value_cents : null, new_value_cents: newValue });
  })();
  audit(cid, who(u), 'juridico.contrato_terceiro_' + kind, 'legal_third_contract', k.id, { novo_fim: newEnd, novo_valor_cents: newValue });
  return contractDetail(cid, actor, k.id);
}

export function setContractStatus(cid, actor, id, b = {}) {
  const u = manager(actor);
  const k = contractRow(cid, id);
  const st = b.status;
  if (!CONTRACT_STATUS[st]) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  if (st === k.status) return contractDetail(cid, actor, k.id);
  const reason = txt(b.reason, 500); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo');
  const t = now();
  db.prepare(`UPDATE legal_third_contracts SET status = ?, status_reason = ?, closed_at = ?, closed_by = ?, updated_at = ? WHERE id = ?`).run(st, reason, st === 'vigente' ? null : t, st === 'vigente' ? null : u.id, t, k.id);
  contractLog(cid, k.id, u.id, 'sistema', `${st === 'vigente' ? '▶️ Reativado' : st === 'encerrado' ? '⏹️ Encerrado' : '✂️ Rescindido'}: ${reason}`);
  audit(cid, who(u), 'juridico.contrato_terceiro_situacao', 'legal_third_contract', k.id, { de: k.status, para: st });
  return contractDetail(cid, actor, k.id);
}

export function contractDetail(cid, actor, id) {
  viewer(actor);
  const k = db.prepare(`SELECT k.*, u.name AS responsible_name, le.razao AS entity_razao, le.fantasia AS entity_fantasia FROM legal_third_contracts k
    LEFT JOIN users u ON u.id = k.responsible_id AND u.company_id = k.company_id
    LEFT JOIN legal_entities le ON le.id = k.entity_id AND le.company_id = k.company_id WHERE k.id = ? AND k.company_id = ?`).get(Number(id), cid);
  if (!k) throw fail('NAO_ENCONTRADO', 'Contrato não encontrado', 404);
  const events = db.prepare('SELECT e.*, u.name AS user_name FROM legal_contract_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.contract_id = ? ORDER BY e.id DESC').all(k.id)
    .map((e) => ({ ...e, kind_label: CONTRACT_EVENT_KINDS[e.kind] || e.kind }));
  const files = db.prepare('SELECT id, title, file_name, mime, size, archived_at, created_at FROM legal_contract_files WHERE contract_id = ? ORDER BY archived_at IS NOT NULL, id DESC').all(k.id);
  return { ...contractShape(k), entity_name: k.entity_fantasia || k.entity_razao || null, events, files, can_manage: can(actor, 'juridico.gerenciar') };
}

export function addContractFile(cid, actor, id, b = {}, file = null) {
  const u = manager(actor);
  const k = contractRow(cid, id);
  if (!file?.buffer?.length) throw fail('SEM_ARQUIVO', 'Escolha o arquivo');
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O arquivo passa de 15 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Envie PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `ct-${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `juridico:${name}`));
  const fid = Number(db.prepare('INSERT INTO legal_contract_files (company_id, contract_id, title, file, file_name, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(cid, k.id, txt(b.title, 160), name, txt(file.originalname, 120) || 'documento', mime, file.buffer.length, u.id, now()).lastInsertRowid);
  contractLog(cid, k.id, u.id, 'sistema', `📎 Documento incluído${txt(b.title, 160) ? `: ${txt(b.title, 160)}` : ''}`);
  audit(cid, who(u), 'juridico.contrato_terceiro_documento', 'legal_third_contract', k.id, { file_id: fid });
  return { id: fid };
}
export function readContractFile(cid, actor, fileId) {
  const u = viewer(actor);
  const f = db.prepare('SELECT * FROM legal_contract_files WHERE id = ? AND company_id = ?').get(Number(fileId), cid);
  if (!f) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  const full = path.join(DIR, path.basename(f.file));
  if (!fs.existsSync(full)) throw fail('NAO_ENCONTRADO', 'Arquivo não encontrado', 404);
  const buffer = decrypt(fs.readFileSync(full), `juridico:${f.file}`);
  audit(cid, who(u), 'juridico.contrato_terceiro_documento_baixado', 'legal_third_contract', f.contract_id, { file_id: f.id });
  return { buffer, name: f.file_name, mime: f.mime };
}
export function archiveContractFile(cid, actor, fileId) {
  const u = manager(actor);
  const f = db.prepare('SELECT * FROM legal_contract_files WHERE id = ? AND company_id = ?').get(Number(fileId), cid);
  if (!f) throw fail('NAO_ENCONTRADO', 'Documento não encontrado', 404);
  if (!f.archived_at) {
    db.prepare('UPDATE legal_contract_files SET archived_at = ?, archived_by = ? WHERE id = ?').run(now(), u.id, f.id);
    contractLog(cid, f.contract_id, u.id, 'sistema', `🗄️ Documento arquivado${f.title ? `: ${f.title}` : ''}`);
  }
  return { ok: true };
}
/** Contratos vigentes com alerta (para o resumo, o painel e os alertas diários). */
export function contractAlertList(cid, day = today()) {
  return db.prepare("SELECT * FROM legal_third_contracts WHERE company_id = ? AND status = 'vigente'").all(cid)
    .map((k) => contractShape(k, day)).filter((k) => k.alerts.length);
}

// ========================================================================== NOTIFICAÇÕES DE COBRANÇA
export const NOTICE_STATUS = { rascunho: 'Rascunho (aguardando aprovação)', aprovada: 'Aprovada (pronta para enviar)', enviada: 'Enviada', cancelada: 'Cancelada' };
export const SEND_CHANNELS = {
  email: 'E-mail pelo sistema (servidor configurado)', correios_ar: 'Correios com AR (registrado à mão)', cartorio: 'Cartório de Títulos e Documentos (registrado à mão)',
  em_maos: 'Entregue em mãos (registrado à mão)', whatsapp_manual: 'WhatsApp enviado à mão (registrado)', email_manual: 'E-mail enviado à mão (registrado)',
};
/** Canais enviados por outros módulos (não entram no registro manual). 112: src/juridico-notificacao-wa.js */
export const SENT_BY_SYSTEM = { whatsapp: 'WhatsApp pelo sistema (PDF gerado no servidor)' };
export const MIN_OVERDUE_DAYS = 15;   // padrão da lista de candidatos (a pessoa muda na tela)

function custAddr(c) {
  if (!c) return '';
  return [c.street && `${c.street}${c.number ? `, ${c.number}` : ''}`, c.complement, c.district, c.city && `${c.city}${c.state ? `/${c.state}` : ''}`, c.cep && `CEP ${c.cep}`].filter(Boolean).join(' — ');
}
const overdueEntries = (cid, doc, limitDay) => db.prepare(`SELECT id, description, ref, amount_cents, due_date, customer_id, name FROM fin_entries
  WHERE company_id = ? AND audience = 'cliente' AND status = 'aberto' AND doc = ? AND due_date IS NOT NULL AND due_date < ? ORDER BY due_date, id`).all(cid, doc, limitDay);

/** Clientes com ao menos uma conta vencida há N dias ou mais, agrupados por CPF/CNPJ (lidos do Financeiro); o total soma todas as contas vencidas em aberto. */
export function noticeCandidates(cid, actor, { dias = '' } = {}) {
  viewer(actor); finReader(actor);
  const n = dias === '' || dias == null ? MIN_OVERDUE_DAYS : Math.max(1, Math.min(3650, Number(dias) || MIN_OVERDUE_DAYS));
  const limit = addDays(today(), -n + 1);   // vencida há n dias ou mais: due_date <= hoje − n
  const rows = comTeto(`SELECT doc, MAX(name) AS name, MAX(customer_id) AS customer_id, COUNT(*) AS qty, SUM(amount_cents) AS total_cents, MIN(due_date) AS oldest_due
    FROM fin_entries WHERE company_id = ? AND audience = 'cliente' AND status = 'aberto' AND due_date IS NOT NULL AND due_date < ? GROUP BY doc HAVING MIN(due_date) < ? ORDER BY MIN(due_date)`, [cid, today(), limit], 1000); // 222 (P-221a)
  // 225 (P-219e): consultas preparadas uma vez; a última notificação do CPF/CNPJ entra pelo índice idx225_ln_doc (antes o banco
  // percorria as notificações da mais nova para a mais velha até achar uma daquele documento — todas, quando não havia nenhuma).
  const qCli = db.prepare('SELECT id, name, email FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL');
  const qUlt = db.prepare("SELECT id, number, status, created_at, sent_at FROM legal_notices WHERE company_id = ? AND doc = ? AND status <> 'cancelada' ORDER BY id DESC LIMIT 1");
  return levarTeto(rows, rows.map((r) => {
    const cu = qCli.get(cid, r.doc);
    const last = qUlt.get(cid, r.doc);
    return { ...r, name: cu?.name || r.name || '', doc_fmt: fmtDoc(r.doc), email: cu?.email || null, days_overdue: daysBetween(r.oldest_due, today()), min_days: n,
      last_notice: last ? { ...last, code: noticeCode(last.number), status_label: NOTICE_STATUS[last.status] } : null };
  }));
}

function noticeRow(cid, id) {
  const x = db.prepare('SELECT * FROM legal_notices WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw fail('NAO_ENCONTRADO', 'Notificação não encontrada', 404);
  return x;
}
/** Situação ATUAL das contas da notificação no Financeiro (pagas depois, canceladas…). */
function liveEntries(cid, x) {
  const snap = JSON.parse(x.entries_json || '[]');
  return snap.map((e) => {
    const f = db.prepare('SELECT status, paid_at FROM fin_entries WHERE id = ? AND company_id = ?').get(e.id, cid);
    return { ...e, status_now: f?.status || 'removida', paid_at: f?.paid_at || null };
  });
}
function noticeShape(cid, x, withHtml = false) {
  const entries = liveEntries(cid, x);
  const o = {
    ...x, code: noticeCode(x.number), status_label: NOTICE_STATUS[x.status] || x.status, doc_fmt: fmtDoc(x.doc), sent_channel_label: x.sent_channel ? SEND_CHANNELS[x.sent_channel] || SENT_BY_SYSTEM[x.sent_channel] || x.sent_channel : null,
    entries, open_now_cents: entries.filter((e) => e.status_now === 'aberto').reduce((s, e) => s + e.amount_cents, 0), all_still_open: entries.every((e) => e.status_now === 'aberto'),
  };
  delete o.entries_json; if (!withHtml) delete o.html;
  return o;
}

/** Valores dos campos do modelo para uma notificação de cobrança. */
function noticeValues(cid, { doc, entries, customer, payBy, entityId, caseId }) {
  const v = Object.fromEntries(Object.keys(TEMPLATE_FIELDS).map((k) => [k, '']));
  if (caseId) Object.assign(v, fieldValues(cid, caseId));
  const ent = (entityId && db.prepare('SELECT * FROM legal_entities WHERE id = ? AND company_id = ?').get(entityId, cid)) || db.prepare('SELECT * FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid) || {};
  const day = today(); const [y, m, d] = day.split('-').map(Number);
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const total = entries.reduce((s, e) => s + e.amount_cents, 0);
  const name = customer?.name || entries[0]?.name || '';
  Object.assign(v, {
    'empresa.razao': ent.razao || '', 'empresa.fantasia': ent.fantasia || '', 'empresa.cnpj': ent.cnpj ? fmtDoc(ent.cnpj) : '',
    'empresa.endereco': [ent.endereco, ent.cep && `CEP ${ent.cep}`].filter(Boolean).join(' — '), 'empresa.cidade': [ent.cidade, ent.uf].filter(Boolean).join('/'),
    'data.hoje': brDate(day), 'data.extenso': `${d} de ${MONTHS[m - 1]} de ${y}`,
    'notificado.nome': name, 'notificado.documento': fmtDoc(doc), 'notificado.endereco': custAddr(customer),
    'cliente.nome': name, 'cliente.documento': fmtDoc(doc), 'cliente.tipo_documento': doc.length === 14 ? 'CNPJ' : 'CPF', 'cliente.endereco': custAddr(customer),
    'cliente.email': customer?.email || '',
    'debito.total': brl(total), 'debito.vencimento_mais_antigo': brDate(entries[0]?.due_date), 'debito.prazo_pagamento': brDate(payBy),
    'debito.lista': entries.map((e) => `${esc(e.description)}${e.ref ? ` (${esc(e.ref)})` : ''} — vencimento ${esc(brDate(e.due_date))} — ${esc(brl(e.amount_cents))}`).join('<br>'),
  });
  return v;
}
const HTML_FIELDS = new Set(['debito.lista']);   // a lista já sai escapada linha a linha (para manter as quebras)

/**
 * Gera o RASCUNHO da notificação: contas vencidas e em aberto do CPF/CNPJ (todas ou as escolhidas), modelo do
 * Jurídico, prazo para pagar. O texto fica congelado (HTML + SHA-256). Nada é enviado.
 */
export function createNotice(cid, actor, b = {}) {
  const u = manager(actor); finReader(actor);
  const doc = digits(b.doc);
  if (!doc || !(doc.length === 11 ? isCpf(doc) : doc.length === 14 ? isCnpj(doc) : false)) throw fail('DOC_INVALIDO', 'Escolha o cliente (CPF/CNPJ)');
  const t = db.prepare('SELECT * FROM legal_templates WHERE id = ? AND company_id = ?').get(Number(b.template_id), cid);
  if (!t) throw fail('SEM_MODELO', 'Escolha o modelo da notificação (cadastre na aba 📝 Modelos)');
  if (t.archived_at) throw fail('ARQUIVADO', 'Modelo arquivado', 409);
  const errors = checkTemplate(t.body); if (errors.length) throw fail('MODELO_INVALIDO', errors.join('. '));
  let entries = overdueEntries(cid, doc, today());
  if (Array.isArray(b.entry_ids) && b.entry_ids.length) { const want = new Set(b.entry_ids.map(Number)); entries = entries.filter((e) => want.has(e.id)); }
  if (!entries.length) throw fail('SEM_DEBITO', 'Este cliente não tem contas vencidas em aberto no Financeiro');
  const payBy = dateOr(b.pay_by, 'Prazo para pagar');
  if (!payBy) throw fail('SEM_PRAZO', 'Informe o prazo que a notificação dá para pagar');
  if (payBy <= today()) throw fail('PRAZO_INVALIDO', 'O prazo para pagar deve ser uma data futura');
  const entityId = b.entity_id ? entityIn(cid, b.entity_id) : defaultEntity(cid);
  let caseId = null;
  if (b.case_id) { const c = db.prepare('SELECT id FROM legal_cases WHERE id = ? AND company_id = ?').get(Number(b.case_id), cid); if (!c) throw fail('REFERENCIA_INVALIDA', 'Processo não encontrado'); caseId = c.id; }
  const customer = db.prepare('SELECT * FROM customers WHERE company_id = ? AND doc = ? AND anonymized_at IS NULL').get(cid, doc) || null;
  const html = renderMarkup(t.body, noticeValues(cid, { doc, entries, customer, payBy, entityId, caseId }), HTML_FIELDS);
  const snap = entries.map((e) => ({ id: e.id, description: e.description, ref: e.ref || null, due_date: e.due_date, amount_cents: e.amount_cents }));
  const total = snap.reduce((s, e) => s + e.amount_cents, 0);
  const ts = now();
  const id = db.transaction(() => {
    const n = (db.prepare('SELECT MAX(number) FROM legal_notices WHERE company_id = ?').pluck().get(cid) || 0) + 1;
    return Number(db.prepare(`INSERT INTO legal_notices (company_id, number, doc, customer_id, name, address, email, entries_json, total_cents, oldest_due, pay_by, entity_id, case_id, template_id, template_name, html, sha256, status, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?, ?)`).run(cid, n, doc, customer?.id ?? null, customer?.name || entries[0].name || null, custAddr(customer) || null,
      customer?.email || null, JSON.stringify(snap), total, snap[0].due_date, payBy, entityId, caseId, t.id, t.name, html, sha(html), u.id, ts, ts).lastInsertRowid);
  })();
  audit(cid, who(u), 'juridico.notificacao_gerada', 'legal_notice', id, { contas: snap.length, total_cents: total });
  return noticeShape(cid, noticeRow(cid, id), true);
}

export function listNotices(cid, actor, { status = '' } = {}) {
  viewer(actor);
  const rows = comTeto(`SELECT * FROM legal_notices WHERE company_id = ? ${NOTICE_STATUS[status] ? 'AND status = ?' : ''} ORDER BY id DESC`, [cid, ...(NOTICE_STATUS[status] ? [status] : [])], 1000); // 219 (P-215a)
  return levarTeto(rows, rows.map((x) => noticeShape(cid, x)));
}
export function noticeDetail(cid, actor, id) { viewer(actor); return noticeShape(cid, noticeRow(cid, id), true); }

export function assertStillOpen(cid, x) {
  const changed = liveEntries(cid, x).filter((e) => e.status_now !== 'aberto');
  if (changed.length) throw fail('DEBITO_MUDOU', `${changed.length} conta(s) desta notificação já não estão em aberto no Financeiro (pagas ou canceladas). Cancele esta notificação e gere outra.`, 409);
}

/** Aprovação HUMANA (juridico.gerenciar + confirmação expressa). Confere de novo se as contas continuam em aberto. */
export function approveNotice(cid, actor, id, b = {}) {
  const u = manager(actor);
  const x = noticeRow(cid, id);
  if (x.status !== 'rascunho') throw fail('SITUACAO_INVALIDA', 'Só rascunho pode ser aprovado', 409);
  if (!truthy(b.confirmo)) throw fail('CONFIRMAR', 'Confirme que leu o texto e aprova o envio (a decisão é sua; o sistema só registra)');
  if (sha(x.html) !== x.sha256) throw fail('TEXTO_ALTERADO', 'O texto não confere com o código SHA-256: gere outra notificação', 409);
  assertStillOpen(cid, x);
  db.prepare("UPDATE legal_notices SET status = 'aprovada', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(u.id, now(), now(), x.id);
  audit(cid, who(u), 'juridico.notificacao_aprovada', 'legal_notice', x.id, { autoaprovada: x.created_by === u.id });
  return noticeShape(cid, noticeRow(cid, x.id), true);
}

/** Texto simples do documento (para o corpo do e-mail). */
export function htmlToText(html) {
  return String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|h1|h2)>/gi, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Envio: só de notificação APROVADA. Canal "email" manda pelo servidor de e-mail configurado (falhou → continua
 * aprovada, com o erro). Os outros canais só registram o envio feito à mão (com código de rastreio quando houver).
 */
export async function sendNotice(cid, actor, id, b = {}) {
  const u = manager(actor);
  const x = noticeRow(cid, id);
  if (x.status !== 'aprovada') throw fail('NAO_APROVADA', x.status === 'rascunho' ? 'A notificação precisa ser aprovada por uma pessoa antes do envio' : 'Esta notificação não está pronta para envio', 409);
  const channel = b.channel;
  if (!SEND_CHANNELS[channel]) throw fail('CANAL_INVALIDO', 'Escolha como a notificação foi/será enviada');
  assertStillOpen(cid, x);
  let to = null; const tracking = txt(b.tracking, 60);
  if (channel === 'correios_ar' && !tracking) throw fail('SEM_RASTREIO', 'Correios com AR: informe o código de rastreio');
  if (channel === 'email') {
    to = txt(b.email, 160) || x.email;
    if (!isEmail(to)) throw fail('EMAIL_INVALIDO', 'Informe o e-mail do cliente');
    const ent = (x.entity_id && db.prepare('SELECT razao, fantasia FROM legal_entities WHERE id = ?').get(x.entity_id)) || {};
    try {
      await sendMail({ companyId: cid, emissor: [ent.razao, ent.fantasia], to, subject: `Notificação extrajudicial ${noticeCode(x.number)}${ent.fantasia || ent.razao ? ` — ${ent.fantasia || ent.razao}` : ''}`, text: `${htmlToText(x.html)}\n\n— ${noticeCode(x.number)} · código de conferência SHA-256: ${x.sha256}` });
    } catch (err) {
      db.prepare('UPDATE legal_notices SET send_error = ?, updated_at = ? WHERE id = ?').run(String(err.message).slice(0, 300), now(), x.id);
      audit(cid, who(u), 'juridico.notificacao_envio_falhou', 'legal_notice', x.id, { canal: channel });
      throw fail('ENVIO_FALHOU', `Não foi possível enviar: ${err.message}`, 502);
    }
  } else to = txt(b.to, 160);
  const sentAt = channel === 'email' ? now() : (b.date ? Math.floor(Date.parse(`${dateOr(b.date, 'Data do envio')}T12:00:00-04:00`) / 1000) : now());
  db.prepare("UPDATE legal_notices SET status = 'enviada', sent_channel = ?, sent_at = ?, sent_by = ?, sent_to = ?, tracking = ?, send_error = NULL, updated_at = ? WHERE id = ?").run(channel, sentAt, u.id, to, tracking, now(), x.id);
  if (x.case_id) db.prepare("INSERT INTO legal_events (company_id, case_id, kind, date, body, user_id, created_at) VALUES (?, ?, 'sistema', ?, ?, ?, ?)").run(cid, x.case_id, today(), `📨 Notificação ${noticeCode(x.number)} enviada (${SEND_CHANNELS[channel]})`, u.id, now());
  audit(cid, who(u), 'juridico.notificacao_enviada', 'legal_notice', x.id, { canal: channel });
  return noticeShape(cid, noticeRow(cid, x.id));
}

export function cancelNotice(cid, actor, id, b = {}) {
  const u = manager(actor);
  const x = noticeRow(cid, id);
  if (x.status === 'cancelada') return noticeShape(cid, x);
  if (x.status === 'enviada') throw fail('JA_ENVIADA', 'Notificação já enviada não se cancela: fica no histórico', 409);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo');
  db.prepare("UPDATE legal_notices SET status = 'cancelada', cancel_reason = ?, canceled_by = ?, canceled_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, now(), now(), x.id);
  audit(cid, who(u), 'juridico.notificacao_cancelada', 'legal_notice', x.id, null);
  return noticeShape(cid, noticeRow(cid, x.id));
}

const PAGE_CSS = `body{font-family:Georgia,'Times New Roman',serif;color:#111;background:#f3f3f3;margin:0}
.jd-bar{position:sticky;top:0;background:#1f2937;color:#fff;padding:10px 16px;display:flex;gap:14px;align-items:center;font-family:system-ui,sans-serif;flex-wrap:wrap}
.jd-bar button{font-size:15px;padding:6px 14px;cursor:pointer}.jd-warn{color:#fecaca;font-weight:bold}
.jd-page{max-width:800px;margin:20px auto;background:#fff;padding:48px 56px;box-shadow:0 1px 4px rgba(0,0,0,.15);line-height:1.55;font-size:15px}
.jd-page h1{font-size:20px;text-align:center}.jd-page h2{font-size:16px;margin-top:22px}
.jd-page table{border-collapse:collapse;width:100%;font:13px system-ui,sans-serif;margin:8px 0 16px}.jd-page th,.jd-page td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}
.jd-page td.n,.jd-page th.n{text-align:right;white-space:nowrap}.jd-muted{color:#666;font:12px system-ui,sans-serif}
.jd-draft{position:fixed;top:40%;left:0;right:0;text-align:center;font:bold 80px system-ui;color:rgba(200,0,0,.12);transform:rotate(-20deg);pointer-events:none}
.jd-foot{margin-top:40px;font:11px system-ui,sans-serif;color:#666;word-break:break-all}
@media print{body{background:#fff}.jd-bar{display:none}.jd-page{box-shadow:none;margin:0;padding:0;max-width:none}}
${MARCA_CSS}`;
/** Página para imprimir / salvar em PDF. Rascunho sai com a marca "RASCUNHO — NÃO APROVADA". */
export function noticePage(cid, actor, id) {
  const u = viewer(actor);
  const x = noticeRow(cid, id);
  audit(cid, who(u), 'juridico.notificacao_visualizada', 'legal_notice', x.id, null);
  const intact = sha(x.html) === x.sha256;
  const draft = x.status === 'rascunho';
  // 163: notificação da SAL ao cliente leva o logo oficial (fora do texto com SHA-256); outra marca (Pantanal) fica sem
  const ent = (x.entity_id && db.prepare('SELECT razao, fantasia FROM legal_entities WHERE id = ? AND company_id = ?').get(x.entity_id, cid)) || {};
  const marca = marcaOuLogo(cid, [ent.razao, ent.fantasia], { faixa: true }); // 176: logo próprio de empresa que não é a marca SAL
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(noticeCode(x.number))} · ${esc(x.template_name || 'Notificação')}</title><style>${PAGE_CSS}</style></head><body>
<div class="jd-bar">${botaoImprimir()}<span>${esc(noticeCode(x.number))} · ${esc(NOTICE_STATUS[x.status])}</span>${draft ? '<span class="jd-warn">RASCUNHO — não aprovada: não envie</span>' : ''}${x.status === 'cancelada' ? '<span class="jd-warn">CANCELADA</span>' : ''}</div>
${draft ? '<div class="jd-draft">RASCUNHO</div>' : ''}<main class="jd-page">${marca}${x.html}
<p class="jd-foot">${esc(noticeCode(x.number))} · gerada em ${new Date(x.created_at * 1000).toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' })} · SHA-256: ${esc(x.sha256)}${intact ? '' : ' · ATENÇÃO: o texto não confere com o código'}</p>
</main></body></html>`;
}

// ========================================================================== CARTEIRA E PROVISÃO (CPC 25)
// Fonte: Pronunciamento Técnico CPC 25 (Provisões, Passivos Contingentes e Ativos Contingentes), cpc.org.br,
// https://www.cpc.org.br/CPC/Documentos-Emitidos/Pronunciamentos/Pronunciamento?Id=56 :
//  item 14 — a provisão é reconhecida quando há obrigação presente, saída de recursos PROVÁVEL e estimativa confiável;
//  itens 27/28 e 86 — passivo contingente não é reconhecido; é DIVULGADO, a menos que seja REMOTA a possibilidade de saída;
//  item 31 — ativo contingente não é reconhecido (processos em que a empresa é autora);
//  item 59 — as provisões devem ser reavaliadas em cada data de balanço.
// O sistema NÃO classifica: usa a classificação feita pela pessoa (provável/possível/remoto) e a estimativa dela
// (ou, sem estimativa, o valor da causa, com aviso). Quem contabiliza é o contador, em 📒 Contabilidade.
export const RISK_REVIEW_DAYS = 180;   // aviso interno de "classificação antiga" (sugestão de revisão, não regra do CPC)
export const CPC25_SOURCE = 'CPC 25 (cpc.org.br) itens 14, 27/28, 31, 59 e 86';

export function portfolio(cid, actor, { entity_id = '' } = {}) {
  viewer(actor);
  const args = [cid]; let extra = '';
  if (entity_id) { extra = ' AND c.entity_id = ?'; args.push(Number(entity_id)); }
  const rows = db.prepare(`SELECT c.*, le.razao AS entity_razao, le.fantasia AS entity_fantasia, u.name AS risk_by_name FROM legal_cases c
    LEFT JOIN legal_entities le ON le.id = c.entity_id AND le.company_id = c.company_id
    LEFT JOIN users u ON u.id = c.risk_by
    WHERE c.company_id = ? AND c.status IN ('ativo','suspenso')${extra} ORDER BY c.number`).all(...args);
  const nowTs = now();
  const cases = rows.map((c) => {
    const basis = c.risk_cents ?? c.claim_cents ?? null;
    const passive = c.side !== 'autor';
    const warn = [];
    if (!c.risk) warn.push('sem classificação de risco');
    else {
      if (c.risk_cents == null) warn.push(c.claim_cents != null ? 'sem estimativa de perda (usando o valor da causa)' : 'sem estimativa nem valor da causa');
      if (!c.risk_at || nowTs - c.risk_at > RISK_REVIEW_DAYS * 86400) warn.push(`classificação com mais de ${RISK_REVIEW_DAYS} dias ou sem data`);
    }
    const treatment = !passive ? 'ativo_contingente' : c.risk === 'provavel' ? 'provisionar' : c.risk === 'possivel' ? 'divulgar' : c.risk === 'remoto' ? 'nada' : 'classificar';
    return {
      id: c.id, code: caseCode(c.number), display_number: c.cnj_number ? formatCnj(c.cnj_number) : c.other_number || null, subject: c.subject, kind_label: KINDS[c.kind] || c.kind,
      side: c.side, risk: c.risk, risk_label: c.risk ? RISKS[c.risk] : null, risk_cents: c.risk_cents, claim_cents: c.claim_cents, basis_cents: basis,
      risk_at: c.risk_at, risk_by_name: c.risk_by_name || null, entity_name: c.entity_fantasia || c.entity_razao || null, status: c.status, treatment, warnings: warn,
    };
  });
  const sum = (f) => cases.filter(f).reduce((s, c) => s + (c.basis_cents || 0), 0);
  const count = (f) => cases.filter(f).length;
  return {
    cases,
    totals: {
      provisao_sugerida_cents: sum((c) => c.treatment === 'provisionar'), provisao_qtd: count((c) => c.treatment === 'provisionar'),
      passivo_contingente_cents: sum((c) => c.treatment === 'divulgar'), passivo_contingente_qtd: count((c) => c.treatment === 'divulgar'),
      remoto_cents: sum((c) => c.treatment === 'nada'), remoto_qtd: count((c) => c.treatment === 'nada'),
      ativo_contingente_cents: sum((c) => c.treatment === 'ativo_contingente'), ativo_contingente_qtd: count((c) => c.treatment === 'ativo_contingente'),
      sem_classificacao_qtd: count((c) => c.treatment === 'classificar'), com_aviso_qtd: count((c) => c.warnings.length),
    },
    rules: {
      provisionar: 'Provável (réu/outro): provisão sugerida — reconhecer no passivo (CPC 25 item 14)',
      divulgar: 'Possível (réu/outro): passivo contingente — não reconhecer; divulgar em nota explicativa (itens 27/28 e 86)',
      nada: 'Remoto: nem provisão nem divulgação (itens 28 e 86)',
      ativo_contingente: 'Empresa autora: ativo contingente — não reconhecer (item 31)',
      classificar: 'Sem classificação: o advogado responsável precisa classificar',
    },
    source: CPC25_SOURCE, review_days: RISK_REVIEW_DAYS, today: today(),
  };
}

/** Relatório para a diretoria (página para imprimir): carteira, provisão sugerida, prazos, custos, contratos e notificações. */
export function boardReport(cid, actor, { de = '', ate = '' } = {}) {
  const u = viewer(actor);
  const to = dateOr(ate, 'Até', today()); const from = dateOr(de, 'De', addDays(to, -30));
  if (from > to) throw fail('PERIODO_INVALIDO', 'Período inválido');
  const p = portfolio(cid, actor);
  const fromTs = Math.floor(Date.parse(`${from}T00:00:00-04:00`) / 1000); const toTs = Math.floor(Date.parse(`${to}T23:59:59-04:00`) / 1000);
  const byKind = db.prepare("SELECT kind, COUNT(*) AS n, COALESCE(SUM(claim_cents),0) AS claim FROM legal_cases WHERE company_id = ? AND status IN ('ativo','suspenso') GROUP BY kind ORDER BY n DESC").all(cid);
  const opened = db.prepare('SELECT COUNT(*) FROM legal_cases WHERE company_id = ? AND created_at BETWEEN ? AND ?').pluck().get(cid, fromTs, toTs);
  const closed = db.prepare("SELECT number, subject, outcome FROM legal_cases WHERE company_id = ? AND status = 'encerrado' AND closed_at BETWEEN ? AND ? ORDER BY closed_at").all(cid, fromTs, toTs);
  const costs = db.prepare("SELECT direction, kind, SUM(amount_cents) AS total, COUNT(*) AS n FROM legal_costs WHERE company_id = ? AND status = 'registrado' AND date BETWEEN ? AND ? GROUP BY direction, kind ORDER BY direction, total DESC").all(cid, from, to);
  const day = today();
  const overdue = db.prepare("SELECT d.title, d.due_date, c.number FROM legal_deadlines d JOIN legal_cases c ON c.id = d.case_id WHERE d.company_id = ? AND d.status = 'aberto' AND d.due_date < ? ORDER BY d.due_date").all(cid, day);
  const next = db.prepare("SELECT d.title, d.due_date, c.number FROM legal_deadlines d JOIN legal_cases c ON c.id = d.case_id WHERE d.company_id = ? AND d.status = 'aberto' AND d.due_date BETWEEN ? AND ? ORDER BY d.due_date").all(cid, day, addDays(day, 30));
  const hearings = db.prepare("SELECT h.kind, h.date, h.time, c.number FROM legal_hearings h JOIN legal_cases c ON c.id = h.case_id WHERE h.company_id = ? AND h.status = 'agendada' AND h.date BETWEEN ? AND ? ORDER BY h.date, h.time").all(cid, day, addDays(day, 30));
  const contracts = contractAlertList(cid, day);
  const notices = db.prepare('SELECT status, COUNT(*) AS n, SUM(total_cents) AS total FROM legal_notices WHERE company_id = ? AND created_at BETWEEN ? AND ? GROUP BY status').all(cid, fromTs, toTs);
  audit(cid, who(u), 'juridico.relatorio_diretoria', 'legal_case', null, { de: from, ate: to });
  const t = p.totals;
  const tr = (cells) => `<tr>${cells.map((c, i) => `<td${i && /^R\$|^-?R\$|^\d+$/.test(String(c).replace(/\s/g, '')) ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`;
  const table = (head, rows, empty = 'Nada no período.') => (rows.length ? `<table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.join('')}</table>` : `<p class="jd-muted">${empty}</p>`);
  const ent = db.prepare('SELECT razao, fantasia FROM legal_entities WHERE company_id = ? AND is_default = 1').get(cid) || {};
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Relatório jurídico para a diretoria · ${brDate(from)} a ${brDate(to)}</title><style>${PAGE_CSS}</style></head><body>
<div class="jd-bar">${botaoImprimir()}<span>Relatório jurídico · ${brDate(from)} a ${brDate(to)}</span><span>Confidencial — uso interno da diretoria</span></div>
<main class="jd-page">
<h1>Relatório jurídico para a diretoria</h1>
<p class="jd-muted">${esc(ent.fantasia || ent.razao || '')} · período ${brDate(from)} a ${brDate(to)} · posição em ${brDate(day)}. Classificações de risco feitas pelas pessoas responsáveis; o sistema não decide nada.</p>
<h2>1. Carteira de processos (ativos e suspensos)</h2>
${table(['Tipo', 'Processos', 'Valor da causa'], byKind.map((k) => tr([esc(KINDS[k.kind] || k.kind), k.n, esc(brl(k.claim))])), 'Nenhum processo ativo.')}
<p>Novos no período: <b>${opened}</b> · Encerrados no período: <b>${closed.length}</b></p>
${closed.length ? table(['Processo', 'Objeto', 'Resultado'], closed.map((c) => tr([caseCode(c.number), esc(c.subject), esc(OUTCOMES[c.outcome] || c.outcome || '—')]))) : ''}
<h2>2. Provisão sugerida e contingências (${esc(CPC25_SOURCE)})</h2>
<table><tr><th>Tratamento</th><th class="n">Processos</th><th class="n">Valor</th></tr>
${tr(['Provável — provisão sugerida (reconhecer)', t.provisao_qtd, esc(brl(t.provisao_sugerida_cents))])}
${tr(['Possível — passivo contingente (divulgar em nota)', t.passivo_contingente_qtd, esc(brl(t.passivo_contingente_cents))])}
${tr(['Remoto — sem provisão nem divulgação', t.remoto_qtd, esc(brl(t.remoto_cents))])}
${tr(['Empresa autora — ativo contingente (não reconhecer)', t.ativo_contingente_qtd, esc(brl(t.ativo_contingente_cents))])}
${tr(['Sem classificação de risco', t.sem_classificacao_qtd, '—'])}</table>
${t.com_aviso_qtd ? `<p class="jd-muted">⚠️ ${t.com_aviso_qtd} processo(s) com aviso (sem classificação, sem estimativa ou classificação com mais de ${RISK_REVIEW_DAYS} dias). A provisão deve ser reavaliada em cada data de balanço (CPC 25 item 59). A contabilização é feita pelo contador.</p>` : ''}
<h2>3. Prazos e audiências</h2>
<p>Prazos vencidos em aberto: <b>${overdue.length}</b> · Prazos nos próximos 30 dias: <b>${next.length}</b> · Audiências nos próximos 30 dias: <b>${hearings.length}</b></p>
${overdue.length ? table(['Processo', 'Prazo vencido', 'Vencimento'], overdue.map((d) => tr([caseCode(d.number), esc(d.title), brDate(d.due_date)]))) : ''}
${hearings.length ? table(['Processo', 'Audiência', 'Data'], hearings.map((h) => tr([caseCode(h.number), esc(HEARING_KINDS[h.kind] || h.kind), `${brDate(h.date)}${h.time ? ` ${h.time}` : ''}`]))) : ''}
<h2>4. Custos, honorários, acordos e condenações registrados no período</h2>
${table(['Direção', 'Tipo', 'Lançamentos', 'Total'], costs.map((c) => tr([c.direction === 'pagar' ? 'A pagar' : 'A receber', esc(COST_KINDS[c.kind] || c.kind), c.n, esc(brl(c.total))])))}
<h2>5. Contratos com terceiros que pedem atenção</h2>
${table(['Contrato', 'Outra parte', 'Objeto', 'Alerta'], contracts.map((k) => tr([k.code, esc(k.counterparty), esc(k.object), k.alerts.map((a) => esc(a.text)).join('<br>')])), 'Nenhum contrato vencendo, em aviso prévio ou com reajuste próximo.')}
<h2>6. Notificações extrajudiciais de cobrança geradas no período</h2>
${table(['Situação', 'Quantidade', 'Total notificado'], notices.map((n) => tr([esc(NOTICE_STATUS[n.status] || n.status), n.n, esc(brl(n.total))])))}
<p class="jd-foot">Gerado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Cuiaba' })} por ${esc(u.name || '')}. Documento interno; sem nomes de partes.</p>
</main></body></html>`;
}

// ========================================================================== ALERTAS DIÁRIOS AO RESPONSÁVEL
export const ALERT_HOURS = { start: 7, end: 19 };   // horário de Cuiabá em que os resumos podem sair

const userActor = (row) => ({ type: 'user', user: row });
/** O destinatário precisa ter permissão do Jurídico (senão não recebe nada). */
function userCanSee(row) { const a = userActor(row); return can(a, 'juridico.ver') || can(a, 'juridico.gerenciar'); }

export function listAlertSubs(cid, actor) {
  manager(actor);
  return db.prepare(`SELECT u.id AS user_id, u.name, u.phone, u.role, u.permissions, s.email, COALESCE(s.by_email,0) AS by_email, COALESCE(s.by_whatsapp,0) AS by_whatsapp, COALESCE(s.days, 7) AS days, COALESCE(s.active, 0) AS active
    FROM users u LEFT JOIN legal_alert_subs s ON s.user_id = u.id AND s.company_id = u.company_id WHERE u.company_id = ? AND u.active = 1 ORDER BY u.name`).all(cid)
    .filter((r) => userCanSee(r)).map(({ permissions, role, ...r }) => ({ ...r, has_phone: !!digits(r.phone), phone: undefined }));
}
export function saveAlertSub(cid, actor, b = {}) {
  const u = manager(actor);
  const row = db.prepare('SELECT id, role, permissions, company_id FROM users WHERE id = ? AND company_id = ? AND active = 1').get(Number(b.user_id), cid);
  if (!row) throw fail('USUARIO_INVALIDO', 'Usuário não encontrado');
  if (!userCanSee(row)) throw fail('SEM_PERMISSAO_DESTINO', 'Esta pessoa não tem permissão do Jurídico: não pode receber os alertas');
  const email = txt(b.email, 160);
  const byEmail = truthy(b.by_email) ? 1 : 0; const byWa = truthy(b.by_whatsapp) ? 1 : 0;
  if (byEmail && !isEmail(email)) throw fail('EMAIL_INVALIDO', 'Informe um e-mail válido para receber por e-mail');
  const days = Math.max(1, Math.min(30, Number(b.days) || 7));
  db.prepare(`INSERT INTO legal_alert_subs (company_id, user_id, email, by_email, by_whatsapp, days, active, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, user_id) DO UPDATE SET email = excluded.email, by_email = excluded.by_email, by_whatsapp = excluded.by_whatsapp, days = excluded.days, active = excluded.active, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(cid, row.id, email, byEmail, byWa, days, byEmail || byWa ? 1 : 0, u.id, now());
  audit(cid, who(u), 'juridico.alertas_configurados', 'user', row.id, { email: !!byEmail, whatsapp: !!byWa, dias: days });
  return listAlertSubs(cid, actor).find((r) => r.user_id === row.id);
}

/** Itens do resumo de uma pessoa: prazos dela, audiências dos processos em que é a advogada, contratos dela. Sem nomes de partes. */
export function digestItems(cid, userId, days = 7, day = today()) {
  const lim = addDays(day, days);
  const deadlines = db.prepare(`SELECT d.title, d.due_date, c.number FROM legal_deadlines d JOIN legal_cases c ON c.id = d.case_id AND c.company_id = d.company_id
    WHERE d.company_id = ? AND d.responsible_id = ? AND d.status = 'aberto' AND d.due_date <= ? ORDER BY d.due_date`).all(cid, userId, lim);
  const hearings = db.prepare(`SELECT h.kind, h.date, h.time, c.number FROM legal_hearings h JOIN legal_cases c ON c.id = h.case_id AND c.company_id = h.company_id
    WHERE h.company_id = ? AND c.lawyer_user_id = ? AND h.status = 'agendada' AND h.date BETWEEN ? AND ? ORDER BY h.date, h.time`).all(cid, userId, day, lim);
  const contracts = contractAlertList(cid, day).filter((k) => k.responsible_id === userId);
  const lines = [
    ...deadlines.map((d) => `⏳ ${d.due_date < day ? '*VENCIDO* ' : ''}${caseCode(d.number)} · ${d.title} · ${brDate(d.due_date)}`),
    ...hearings.map((h) => `🏛️ ${caseCode(h.number)} · audiência ${HEARING_KINDS[h.kind] || h.kind} · ${brDate(h.date)}${h.time ? ` ${h.time}` : ''}`),
    ...contracts.map((k) => `📑 ${k.code} · ${k.alerts.map((a) => a.text).join('; ')}`),
  ];
  return { deadlines: deadlines.length, hearings: hearings.length, contracts: contracts.length, lines };
}

const hourCuiaba = (ms) => new Date(ms - 4 * 3600 * 1000).getUTCHours();
/**
 * Manda o resumo do dia a quem ativou (no máximo um por dia e por canal). Sem itens, não manda.
 * deps.sendMail / deps.wa (check, send, connected) são injetáveis para teste.
 */
export async function runDigests({ force = false, t = Date.now(), deps = {} } = {}) {
  const h = hourCuiaba(t);
  if (!force && (h < ALERT_HOURS.start || h >= ALERT_HOURS.end)) return { skipped: 'fora do horário' };
  const mail = deps.sendMail || sendMail; const wa = deps.wa || getSender();
  const day = today(t); const out = [];
  const subs = db.prepare(`SELECT s.*, u.name, u.phone, u.role, u.permissions, u.company_id AS ucid FROM legal_alert_subs s JOIN users u ON u.id = s.user_id AND u.company_id = s.company_id
    WHERE s.active = 1 AND u.active = 1`).all();
  for (const s of subs) {
    if (!userCanSee({ id: s.user_id, role: s.role, permissions: s.permissions, company_id: s.ucid })) continue;
    const items = digestItems(s.company_id, s.user_id, s.days, day);
    const text = `⚖️ Jurídico — resumo de ${brDate(day)} para ${s.name}\n${items.lines.join('\n')}\n\nAbra o botão ⚖️ Jurídico para ver os detalhes.`;
    for (const channel of ['email', 'whatsapp']) {
      if (channel === 'email' && !s.by_email) continue;
      if (channel === 'whatsapp' && !s.by_whatsapp) continue;
      const ins = db.prepare("INSERT OR IGNORE INTO legal_alert_log (company_id, user_id, day, channel, status, items, created_at) VALUES (?, ?, ?, ?, 'enviando', ?, ?)").run(s.company_id, s.user_id, day, channel, items.lines.length, now());
      if (!ins.changes) continue;
      const mark = (status, error = null) => db.prepare('UPDATE legal_alert_log SET status = ?, error = ? WHERE company_id = ? AND user_id = ? AND day = ? AND channel = ?').run(status, error, s.company_id, s.user_id, day, channel);
      if (!items.lines.length) { mark('vazio'); continue; }
      try {
        if (channel === 'email') await mail({ to: s.email, subject: `⚖️ Jurídico: ${items.lines.length} item(ns) para ${brDate(day)}`, text: text.replace(/\*/g, '') });
        else {
          if (!wa || !wa.connected?.()) throw new Error('WhatsApp não conectado');
          if (!digits(s.phone)) throw new Error('usuário sem telefone cadastrado');
          const jid = await wa.check(s.phone); if (!jid) throw new Error('o telefone do usuário não tem WhatsApp');
          await wa.send(jid, text);
        }
        mark('enviado'); out.push({ user_id: s.user_id, channel, status: 'enviado' });
      } catch (err) { mark('falhou', String(err.message).slice(0, 200)); out.push({ user_id: s.user_id, channel, status: 'falhou', error: err.message }); }
    }
  }
  return { day, sent: out };
}
export function alertLog(cid, actor) {
  manager(actor);
  return db.prepare('SELECT l.day, l.channel, l.status, l.items, l.error, u.name FROM legal_alert_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.company_id = ? ORDER BY l.id DESC LIMIT 100').all(cid);
}
let timer = null;
export function startJuridicoAlertas() {
  if (timer) return;
  timer = setInterval(() => runDigests().catch((err) => console.error('Jurídico (alertas):', err.message)), 30 * 60 * 1000);
  timer.unref?.();
}

// ========================================================================== RESUMO, META E ROTAS
export function gestaoSummary(cid) {
  const p = db.prepare("SELECT COALESCE(SUM(COALESCE(risk_cents, claim_cents, 0)),0) FROM legal_cases WHERE company_id = ? AND status IN ('ativo','suspenso') AND side <> 'autor' AND risk = ?");
  return {
    contratos_vigentes: db.prepare("SELECT COUNT(*) FROM legal_third_contracts WHERE company_id = ? AND status = 'vigente'").pluck().get(cid),
    contratos_alerta: contractAlertList(cid).length,
    notificacoes_rascunho: db.prepare("SELECT COUNT(*) FROM legal_notices WHERE company_id = ? AND status = 'rascunho'").pluck().get(cid),
    notificacoes_aprovadas: db.prepare("SELECT COUNT(*) FROM legal_notices WHERE company_id = ? AND status = 'aprovada'").pluck().get(cid),
    provisao_sugerida_cents: p.pluck().get(cid, 'provavel'), passivo_contingente_cents: p.pluck().get(cid, 'possivel'),
    processos_sem_risco: db.prepare("SELECT COUNT(*) FROM legal_cases WHERE company_id = ? AND status IN ('ativo','suspenso') AND risk IS NULL").pluck().get(cid),
  };
}
export function gestaoMeta(cid, actor) {
  viewer(actor);
  return {
    contract_kinds: CONTRACT_KINDS, value_periods: VALUE_PERIODS, contract_status: CONTRACT_STATUS, contract_alert_days: CONTRACT_ALERT_DAYS, notice_alert_days: NOTICE_ALERT_DAYS,
    notice_status: NOTICE_STATUS, send_channels: SEND_CHANNELS, min_overdue_days: MIN_OVERDUE_DAYS, risk_review_days: RISK_REVIEW_DAYS, cpc25: CPC25_SOURCE,
    can_manage: can(actor, 'juridico.gerenciar'), can_fin: can(actor, 'financeiro.ver') || can(actor, 'financeiro.editar'), perm_nomes: { financeiro_ver: nomeDaPermissao('financeiro.ver') }, summary: gestaoSummary(cid),
    templates: db.prepare('SELECT id, name, category FROM legal_templates WHERE company_id = ? AND archived_at IS NULL ORDER BY name').all(cid),
  };
}

export function juridicoGestaoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 && status !== 502) console.error('Jurídico (gestão):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const html = (fn) => (req, res) => {
    try { res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }); res.type('html').send(fn(req)); } catch (err) { res.status(err.status || 404).type('text').send(err.message); }
  };
  const send = (fn) => (req, res) => {
    try {
      const f = fn(req);
      res.set({ 'Content-Type': f.mime, 'Content-Disposition': `${req.query.view === '1' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name || 'arquivo')}"`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  };
  r.get('/gestao/meta', auth, wrap((req) => gestaoMeta(cid(req), actor(req))));
  // contratos com terceiros
  r.get('/contratos-terceiros', auth, wrap((req) => comLista(listContracts(cid(req), actor(req), qs(req))))); // 219: { list, total, limite, cortada }
  r.post('/contratos-terceiros', auth, wrap((req) => createContract(cid(req), actor(req), b(req))));
  r.get('/contratos-terceiros/:id', auth, wrap((req) => contractDetail(cid(req), actor(req), req.params.id)));
  r.put('/contratos-terceiros/:id', auth, wrap((req) => updateContract(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos-terceiros/:id/alteracao', auth, wrap((req) => amendContract(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos-terceiros/:id/situacao', auth, wrap((req) => setContractStatus(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contratos-terceiros/:id/documentos', auth, upload.single('file'), wrap((req) => addContractFile(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.get('/contratos-terceiros-documentos/:id/arquivo', auth, send((req) => readContractFile(cid(req), actor(req), req.params.id)));
  r.post('/contratos-terceiros-documentos/:id/arquivar', auth, wrap((req) => archiveContractFile(cid(req), actor(req), req.params.id)));
  // notificações de cobrança
  r.get('/notificacoes/candidatos', auth, wrap((req) => comLista(noticeCandidates(cid(req), actor(req), qs(req))))); // 222 (P-221a): leva total/limite/cortada
  r.get('/notificacoes', auth, wrap((req) => comLista(listNotices(cid(req), actor(req), qs(req))))); // 219
  r.post('/notificacoes', auth, wrap((req) => createNotice(cid(req), actor(req), b(req))));
  r.get('/notificacoes/:id', auth, wrap((req) => noticeDetail(cid(req), actor(req), req.params.id)));
  r.get('/notificacoes/:id/pagina', auth, html((req) => noticePage(cid(req), actor(req), req.params.id)));
  r.post('/notificacoes/:id/aprovar', auth, wrap((req) => approveNotice(cid(req), actor(req), req.params.id, b(req))));
  r.post('/notificacoes/:id/enviar', auth, wrap((req) => sendNotice(cid(req), actor(req), req.params.id, b(req))));
  r.post('/notificacoes/:id/cancelar', auth, wrap((req) => cancelNotice(cid(req), actor(req), req.params.id, b(req))));
  // carteira, provisão e relatório
  r.get('/carteira', auth, wrap((req) => portfolio(cid(req), actor(req), qs(req))));
  r.get('/relatorio-diretoria', auth, html((req) => boardReport(cid(req), actor(req), qs(req))));
  // alertas diários
  r.get('/alertas', auth, wrap((req) => ({ list: listAlertSubs(cid(req), actor(req)), log: alertLog(cid(req), actor(req)) })));
  r.post('/alertas', auth, wrap((req) => saveAlertSub(cid(req), actor(req), b(req))));
  return r;
}
