// ---------------------------------------------------------------------------
// RH — troca de cargo com data e alerta automático do ASO de mudança de risco ocupacional
// (migração 112_rh_mudanca_funcao; complementa src/rh.js e os alertas de ASO de src/rh-gestao.js, migração 104).
//
//  - REGISTRO DA TROCA: sempre que o cargo do colaborador muda (campo "Cargo" ou "Cargo da tabela" na ficha), a
//    troca fica registrada com a DATA (informada pelo RH; vazia = hoje), o cargo de antes e o novo. A data pode ser
//    futura (troca programada) e corrigida depois (PUT /api/rh/trocas-cargo/:id/data).
//  - DECISÃO HUMANA DO RISCO: a NR-7 pede o exame de mudança de RISCOS ocupacionais, não de qualquer troca de cargo.
//    Quem diz se a troca muda o risco é o RH com o PCMSO da empresa: "a definir" (padrão), "sim" ou "não". O sistema
//    não presume.
//  - ALERTA AUTOMÁTICO: entra na lista de alertas de ASO (aba 🩺 ASO e contador do resumo do RH):
//      a definir → "definir com o PCMSO se muda o risco"; sim e sem ASO de "Mudança de função" → alerta alto, com a
//      data da troca como prazo. O ASO conta se for do tipo "Mudança de função", não arquivado, emitido depois da troca
//      anterior (ou da admissão) — inclusive antes da data da troca, que é o que a norma pede.
//    Fonte: NR-7 (PCMSO), texto consolidado no gov.br (Ministério do Trabalho e Emprego),
//    https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/nr-07-atualizada-2022-1.pdf
//      item 7.5.6 d) — o PCMSO deve incluir exame "de mudança de riscos ocupacionais";
//      item 7.5.10 — "O exame de mudança de risco ocupacional deve, obrigatoriamente, ser realizado antes da data da
//      mudança, adequando-se o controle médico aos novos riscos."
//  PERMISSÃO: rh.gerenciar (HUMAN_ONLY), com o escopo de unidade do RH. O Lion não vê nada disto.
// Documentação: docs/RH.md (seção "ASO de mudança de função").
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { _rh, today, employeeUpdateHooks } from './rh.js';
import './rh-pessoal.js'; // hr_positions

const { manager, empRow, sc, fail, txt, dateOr, log, who, brDate, now } = _rh;

migration('112_rh_mudanca_funcao', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS hr_role_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL,
    change_date TEXT NOT NULL,                  -- data da troca (pode ser futura)
    from_position_id INTEGER, from_title TEXT,
    to_position_id INTEGER, to_title TEXT,
    risk_change TEXT NOT NULL DEFAULT 'a_definir', -- a_definir | sim | nao (decisão do RH com o PCMSO)
    risk_note TEXT, risk_decided_by INTEGER, risk_decided_at INTEGER,
    note TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL,
    canceled_by INTEGER, canceled_at INTEGER, cancel_reason TEXT
  )`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_hr_role_changes ON hr_role_changes(company_id, employee_id, change_date)');
});

export const RISK = { a_definir: 'A definir (consultar o PCMSO)', sim: 'Sim — muda o risco ocupacional (precisa de ASO)', nao: 'Não muda o risco ocupacional' };
export const NR7_NOTE = 'NR-7, itens 7.5.6 d) e 7.5.10: o exame de mudança de risco ocupacional deve ser feito ANTES da data da mudança. Quem diz se a troca de cargo muda o risco é o RH com o PCMSO; o sistema não presume.';
const posTitle = (cid, id) => (id ? db.prepare('SELECT title FROM hr_positions WHERE id = ? AND company_id = ?').pluck().get(id, cid) || null : null);
const riskIn = (v) => { const k = v == null || v === '' ? 'a_definir' : String(v); if (!RISK[k]) throw fail('RISCO_INVALIDO', 'Muda o risco ocupacional? Use a_definir, sim ou nao'); return k; };

function insertChange(cid, userId, e, { date, fromPos, fromTitle, toPos, toTitle, risk, note }) {
  const t = now();
  const id = Number(db.prepare(`INSERT INTO hr_role_changes (company_id, employee_id, change_date, from_position_id, from_title, to_position_id, to_title, risk_change, risk_decided_by, risk_decided_at, note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, e.id, date, fromPos ?? null, fromTitle || null, toPos ?? null, toTitle || null, risk,
    risk === 'a_definir' ? null : userId, risk === 'a_definir' ? null : t, note || null, userId, t).lastInsertRowid);
  log(e.id, userId, `🔁 Troca de cargo em ${brDate(date)}: ${fromTitle || '—'} → ${toTitle || '—'} · risco ocupacional: ${RISK[risk]}`);
  audit(cid, { type: 'user', id: userId }, 'rh.troca_cargo', 'hr_role_change', id, { employee_id: e.id, data: date, risco: risk });
  return id;
}

// Gancho no cadastro (src/rh.js updateEmployee): cargo mudou → registra a troca com a data informada (ou hoje).
employeeUpdateHooks.push({
  validate({ body }) {
    if (body.role_change_date !== undefined && body.role_change_date !== '') dateOr(body.role_change_date, 'Data da troca de cargo');
    if (body.risk_change !== undefined) riskIn(body.risk_change);
  },
  after({ cid, user, before, changed, values, body }) {
    if (!changed.includes('position_id') && !changed.includes('role_title')) return;
    const fromTitle = before.role_title || posTitle(cid, before.position_id);
    const toPos = changed.includes('position_id') ? values.position_id : before.position_id;
    const toTitle = (changed.includes('role_title') ? values.role_title : before.role_title) || posTitle(cid, toPos);
    if ((fromTitle || '') === (toTitle || '') && (before.position_id ?? null) === (toPos ?? null)) return;
    insertChange(cid, user.id, before, {
      date: dateOr(body.role_change_date, 'Data da troca de cargo') || today(), fromPos: before.position_id, fromTitle, toPos, toTitle,
      risk: riskIn(body.risk_change), note: txt(body.role_change_note, 500),
    });
  },
});

const shape = (r) => ({ ...r, risk_label: RISK[r.risk_change], canceled: !!r.canceled_at });
export function listChanges(cid, actor, employeeId) {
  manager(actor);
  const e = empRow(cid, employeeId, sc(actor, cid));
  return { list: db.prepare(`SELECT c.*, u.name AS created_by_name, d.name AS risk_decided_by_name FROM hr_role_changes c LEFT JOIN users u ON u.id = c.created_by LEFT JOIN users d ON d.id = c.risk_decided_by
    WHERE c.company_id = ? AND c.employee_id = ? ORDER BY c.change_date DESC, c.id DESC`).all(cid, e.id).map(shape), risks: RISK, note: NR7_NOTE };
}
function changeRow(cid, actor, id) {
  const c = db.prepare('SELECT * FROM hr_role_changes WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Troca de cargo não encontrada', 404);
  empRow(cid, c.employee_id, sc(actor, cid)); // escopo de unidade
  return c;
}
/** Decisão humana: a troca muda o risco ocupacional? */
export function decideRisk(cid, actor, id, b = {}) {
  const u = manager(actor);
  const c = changeRow(cid, actor, id);
  if (c.canceled_at) throw fail('CANCELADA', 'Troca de cargo cancelada', 409);
  const risk = riskIn(b.risk_change);
  if (risk === 'a_definir') throw fail('RISCO_INVALIDO', 'Escolha sim ou não');
  const note = txt(b.note, 500);
  db.prepare('UPDATE hr_role_changes SET risk_change = ?, risk_note = ?, risk_decided_by = ?, risk_decided_at = ? WHERE id = ?').run(risk, note, u.id, now(), c.id);
  log(c.employee_id, u.id, `🩺 Troca de cargo de ${brDate(c.change_date)}: risco ocupacional — ${RISK[risk]}${note ? ` (${note})` : ''}`);
  audit(cid, who(u), 'rh.troca_cargo_risco', 'hr_role_change', c.id, { risco: risk });
  return shape(db.prepare('SELECT * FROM hr_role_changes WHERE id = ?').get(c.id));
}
export function cancelChange(cid, actor, id, b = {}) {
  const u = manager(actor);
  const c = changeRow(cid, actor, id);
  if (c.canceled_at) return shape(c);
  const reason = txt(b.reason, 300); if (!reason) throw fail('SEM_MOTIVO', 'Diga o motivo (ex.: lançada por engano)');
  db.prepare('UPDATE hr_role_changes SET canceled_by = ?, canceled_at = ?, cancel_reason = ? WHERE id = ?').run(u.id, now(), reason, c.id);
  log(c.employee_id, u.id, `🚫 Registro da troca de cargo de ${brDate(c.change_date)} cancelado: ${reason}`);
  audit(cid, who(u), 'rh.troca_cargo_cancelada', 'hr_role_change', c.id, { reason });
  return shape(db.prepare('SELECT * FROM hr_role_changes WHERE id = ?').get(c.id));
}
/** Corrige a data da troca (ex.: lançada com a data de hoje, mas foi em outro dia). */
export function setChangeDate(cid, actor, id, b = {}) {
  const u = manager(actor);
  const c = changeRow(cid, actor, id);
  if (c.canceled_at) throw fail('CANCELADA', 'Troca de cargo cancelada', 409);
  const date = dateOr(b.change_date, 'Data da troca de cargo');
  if (!date) throw fail('SEM_DATA', 'Informe a data da troca');
  db.prepare('UPDATE hr_role_changes SET change_date = ? WHERE id = ?').run(date, c.id);
  log(c.employee_id, u.id, `🔁 Data da troca de cargo corrigida: ${brDate(c.change_date)} → ${brDate(date)}`);
  audit(cid, who(u), 'rh.troca_cargo_data', 'hr_role_change', c.id, { de: c.change_date, para: date });
  return shape(db.prepare('SELECT * FROM hr_role_changes WHERE id = ?').get(c.id));
}

/**
 * Alertas de ASO de mudança de função para os colaboradores informados ([{ id, name, admission_date, ... }]).
 * Sem conferir permissão (uso interno de asoAlertsFor, que já recebe a lista no escopo certo).
 */
export function roleChangeAsoAlerts(cid, emps) {
  const day = today();
  const out = [];
  const changesOf = db.prepare('SELECT * FROM hr_role_changes WHERE company_id = ? AND employee_id = ? AND canceled_at IS NULL ORDER BY change_date, id');
  const asoAfter = db.prepare("SELECT 1 FROM hr_documents WHERE employee_id = ? AND type = 'aso' AND aso_kind = 'mudanca_funcao' AND archived_at IS NULL AND issued_at IS NOT NULL AND issued_at > ? LIMIT 1");
  for (const e of emps) {
    const list = changesOf.all(cid, e.id);
    list.forEach((c, i) => {
      if (c.risk_change === 'nao') return;
      const base = { employee_id: e.id, name: e.name, role_title: c.to_title || e.role_title, aso_months: e.aso_months || null, role_change_id: c.id, due: c.change_date };
      const de = `${c.from_title || '—'} → ${c.to_title || '—'}`;
      if (c.risk_change === 'a_definir') {
        out.push({ ...base, code: 'MUDANCA_FUNCAO_DEFINIR', severity: 'medio', message: `Troca de cargo em ${brDate(c.change_date)} (${de}): definir com o PCMSO se muda o risco ocupacional (NR-7 7.5.6 d)` });
        return;
      }
      const boundary = i > 0 ? list[i - 1].change_date : (e.admission_date || '0000-00-00');
      if (asoAfter.get(e.id, boundary)) return;
      out.push({ ...base, code: 'ASO_MUDANCA_FUNCAO', severity: 'alto',
        message: c.change_date > day ? `ASO de mudança de risco ocupacional antes de ${brDate(c.change_date)} (${de}) — NR-7 7.5.10`
          : `Troca de cargo em ${brDate(c.change_date)} (${de}) sem ASO de mudança de risco ocupacional — a NR-7 (7.5.10) pede antes da mudança` });
    });
  }
  return out;
}

// ---------------------------------------------------------------- rotas (/api/rh)
export function rhMudancaFuncaoRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('RH (troca de cargo):', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.get('/colaboradores/:id/trocas-cargo', auth, wrap((req) => listChanges(cid(req), actor(req), req.params.id)));
  r.put('/trocas-cargo/:id/risco', auth, wrap((req) => decideRisk(cid(req), actor(req), req.params.id, req.body || {})));
  r.put('/trocas-cargo/:id/data', auth, wrap((req) => setChangeDate(cid(req), actor(req), req.params.id, req.body || {})));
  r.post('/trocas-cargo/:id/cancelar', auth, wrap((req) => cancelChange(cid(req), actor(req), req.params.id, req.body || {})));
  return r;
}
