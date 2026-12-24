// ---------------------------------------------------------------------------
// SAL CORE — calendário de horas úteis: migração, configuração e rotas (/api/horas-uteis). Migração 108_horas_uteis.
// As funções de cálculo ficam em src/core/horas-uteis.js (sem migração, para poder ser importado por qualquer módulo).
//  - Expediente por empresa (dias e faixas de horário) — sem padrão: sem configuração, nada muda em lugar nenhum.
//  - Feriados da empresa na tabela do Jurídico (legal_holidays, 063), coluna nova `expediente`
//    (0 = só Jurídico, padrão de todas as linhas existentes; 1 = Jurídico e expediente; 2 = só expediente).
//    Linha "só expediente" (2) não entra na contagem dos prazos processuais do Jurídico.
//  - Opções dos módulos (todas desligadas por padrão), ver OPTIONS em src/core/horas-uteis.js.
//  - Ver: qualquer pessoa da empresa. Alterar: empresas.gerenciar (HUMAN_ONLY). O Lion não altera nada.
// Documentação: docs/HORAS-UTEIS.md
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration, hasColumn } from './core/migrate.js';
import { audit, companyOf, setCompanySetting } from './core/tenancy.js';
import { isoDate } from './core/validate.js';
import { can, PermissionError } from './core/permissions.js';
import {
  SETTING_KEY, OPTIONS, WEEKDAYS, normalizeConfig, getConfig, optionOn, calendarFor, nationalFixedHolidays, cuiabaHolidays, localDate, dayStartTs,
} from './core/horas-uteis.js';
import './juridico.js'; // legal_holidays (063)

migration('108_horas_uteis', (d) => {
  const t = d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'legal_holidays'").get();
  if (t && !hasColumn('legal_holidays', 'expediente')) d.exec('ALTER TABLE legal_holidays ADD COLUMN expediente INTEGER NOT NULL DEFAULT 0');
  if (t) d.exec('CREATE INDEX IF NOT EXISTS idx_legal_holidays_exp ON legal_holidays(company_id, expediente, date)');
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const who = (u) => ({ type: 'user', id: u.id });
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'sim';
function human(actor) {
  if (!actor || actor.type !== 'user' || !actor.user) throw new PermissionError('Somente pessoas configuram o calendário de horas úteis (o Lion não tem acesso).');
  return actor.user;
}
function manager(actor) {
  const u = human(actor);
  if (!can(actor, 'empresas.gerenciar')) throw new PermissionError('Sem permissão: alterar o calendário de horas úteis exige "Empresas do grupo: gerenciar".');
  return u;
}
const EXP_LABEL = { 1: 'Expediente e prazos do Jurídico', 2: 'Só expediente' };
const holidayRow = (h) => ({ id: h.id, date: h.date, end_date: h.end_date, description: h.description, source: h.source, expediente: h.expediente, vale_para: EXP_LABEL[h.expediente] || 'Só Jurídico', archived_at: h.archived_at });

export function listCompanyHolidays(cid, { arquivados = '' } = {}) {
  return ((brutas) => levarTeto(brutas, brutas.map(holidayRow)))(comTeto(`SELECT * FROM legal_holidays WHERE company_id = ? AND expediente IN (1, 2) ${truthy(arquivados) ? '' : 'AND archived_at IS NULL'} ORDER BY date, id`, [cid], 1000));
}

export function overview(cid, actor) {
  const u = human(actor);
  const cfg = getConfig(cid);
  const y = Number(localDate(now()).slice(0, 4));
  return {
    configured: !!cfg, expediente: cfg, weekdays: WEEKDAYS, pode_alterar: can(actor, 'empresas.gerenciar'), user: u.name,
    opcoes: Object.fromEntries(Object.entries(OPTIONS).map(([k, label]) => [k, { label, ligada: optionOn(cid, k) }])),
    feriados: listCompanyHolidays(cid),
    nacionais: [...nationalFixedHolidays(y)].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date)),
    cuiaba: [...cuiabaHolidays(y)].map(([date, name]) => ({ date, name })), // 172 (P-44): municipais de Cuiabá, com a lei
    nota: 'Sem expediente salvo, nada muda: os módulos continuam contando tempo corrido. Cada opção também precisa ser ligada.',
  };
}

export function saveConfig(cid, actor, b = {}) {
  const u = manager(actor);
  const antes = getConfig(cid);
  const cfg = normalizeConfig(b.feriados_cuiaba === undefined ? { ...b, feriados_cuiaba: !!antes?.feriados_cuiaba } : b); // 172: tela antiga não apaga a marca de Cuiabá
  setCompanySetting(cid, SETTING_KEY, JSON.stringify(cfg));
  audit(cid, who(u), 'horas_uteis.expediente', 'company_settings', cid, { antes, depois: cfg });
  return { configured: true, expediente: cfg };
}

export function saveOptions(cid, actor, b = {}) {
  const u = manager(actor);
  const changed = {};
  for (const k of Object.keys(OPTIONS)) {
    if (b[k] === undefined) continue;
    const on = truthy(b[k]);
    if (on && !getConfig(cid)) throw fail('EXPEDIENTE_NAO_CONFIGURADO', 'Salve o expediente da empresa antes de ligar uma opção de horas úteis');
    if (on !== optionOn(cid, k)) { setCompanySetting(cid, k, on ? '1' : '0'); changed[k] = on; }
  }
  if (Object.keys(changed).length) audit(cid, who(u), 'horas_uteis.opcoes', 'company_settings', cid, changed);
  return { opcoes: Object.fromEntries(Object.keys(OPTIONS).map((k) => [k, optionOn(cid, k)])) };
}

export function createCompanyHoliday(cid, actor, b = {}) {
  const u = manager(actor);
  const date = isoDate(b.date);
  if (!date) throw fail('DATA_INVALIDA', 'Informe a data do feriado');
  const end = b.end_date ? isoDate(b.end_date) : null;
  if (b.end_date && !end) throw fail('DATA_INVALIDA', 'Data final inválida');
  if (end && end < date) throw fail('DATA_INVALIDA', 'A data final é antes da inicial');
  if (end && (Date.parse(end) - Date.parse(date)) / 86400000 > 60) throw fail('DATA_INVALIDA', 'No máximo 60 dias seguidos');
  const description = txt(b.description, 200);
  if (!description || description.length < 3) throw fail('SEM_DESCRICAO', 'Descreva o feriado (ex.: "Aniversário de Cuiabá")');
  const exp = truthy(b.juridico) ? 1 : 2;
  const id = Number(db.prepare(`INSERT INTO legal_holidays (company_id, date, end_date, kind, description, comarca, source, created_by, created_at, expediente)
    VALUES (?, ?, ?, 'feriado', ?, NULL, ?, ?, ?, ?)`).run(cid, date, end, description, txt(b.source, 200), u.id, now(), exp).lastInsertRowid);
  audit(cid, who(u), 'horas_uteis.feriado', 'legal_holiday', id, { data: date, ate: end, vale_para: EXP_LABEL[exp] });
  return holidayRow(db.prepare('SELECT * FROM legal_holidays WHERE id = ?').get(id));
}

export function archiveCompanyHoliday(cid, actor, id, b = {}) {
  const u = manager(actor);
  const h = db.prepare('SELECT * FROM legal_holidays WHERE id = ? AND company_id = ? AND expediente IN (1, 2)').get(Number(id), cid);
  if (!h) throw fail('NAO_ENCONTRADO', 'Feriado não encontrado', 404);
  if (h.archived_at) return holidayRow(h);
  const reason = txt(b.reason, 300) || 'Arquivado no calendário de horas úteis';
  db.prepare('UPDATE legal_holidays SET archived_at = ?, archived_by = ?, archive_reason = ? WHERE id = ?').run(now(), u.id, reason, h.id);
  audit(cid, who(u), 'horas_uteis.feriado_arquivado', 'legal_holiday', h.id, { motivo: reason });
  return holidayRow(db.prepare('SELECT * FROM legal_holidays WHERE id = ?').get(h.id));
}

/** Simulação: soma N minutos úteis a partir de uma data/hora local (AAAA-MM-DDTHH:MM) ou mede entre duas. */
export function simulate(cid, actor, q = {}) {
  human(actor);
  const cal = calendarFor(cid);
  const parse = (s) => {
    const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(String(s || '').trim());
    if (!m) return null;
    return dayStartTs(m[1]) + (Number(m[2] || 0) * 60 + Number(m[3] || 0)) * 60;
  };
  const fmt = (ts) => { const d = new Date((ts - 240 * 60) * 1000).toISOString(); return `${d.slice(0, 10)}T${d.slice(11, 16)}`; };
  const a = parse(q.inicio);
  if (a == null) throw fail('DATA_INVALIDA', 'Informe o início (AAAA-MM-DDTHH:MM)');
  if (q.fim) {
    const b = parse(q.fim);
    if (b == null) throw fail('DATA_INVALIDA', 'Fim inválido (AAAA-MM-DDTHH:MM)');
    return { configured: cal.configured, inicio: fmt(a), fim: fmt(b), minutos_uteis: Math.round(cal.minutesBetween(a, b)), minutos_corridos: Math.max(0, Math.round((b - a) / 60)) };
  }
  const min = Number(q.minutos);
  if (!Number.isFinite(min) || min < 0 || min > 525600) throw fail('MINUTOS_INVALIDOS', 'Minutos entre 0 e 525600');
  return { configured: cal.configured, inicio: fmt(a), minutos: min, termina_em: fmt(cal.addMinutes(a, min)) };
}

export function horasUteisRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (err) {
      const status = err instanceof PermissionError ? 403 : err.status || 400;
      if (status >= 500 || !err.code) { if (!(err instanceof PermissionError)) console.error('Horas úteis:', err); }
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const q = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));
  r.get('/', auth, wrap((req) => overview(cid(req), actor(req))));
  r.put('/expediente', auth, wrap((req) => saveConfig(cid(req), actor(req), req.body || {})));
  r.put('/opcoes', auth, wrap((req) => saveOptions(cid(req), actor(req), req.body || {})));
  r.get('/feriados', auth, wrap((req) => { human(actor(req)); return comLista(listCompanyHolidays(cid(req), q(req))); }));
  r.post('/feriados', auth, wrap((req) => createCompanyHoliday(cid(req), actor(req), req.body || {})));
  r.post('/feriados/:id/arquivar', auth, wrap((req) => archiveCompanyHoliday(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/simular', auth, wrap((req) => simulate(cid(req), actor(req), q(req))));
  return r;
}
