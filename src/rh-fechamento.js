// ---------------------------------------------------------------------------
// SAL PEOPLE — fechamento mensal do RH com trava (migração 104, tabela hr_month_closings criada em src/rh.js).
// Depois que o mês é fechado (na hora de exportar para a contabilidade ou pelo botão "Fechar o mês"), o ponto
// (importação e ajustes), os afastamentos/férias, o banco de horas e as solicitações do colaborador daquele mês não
// mudam mais: as funções de src/rh.js e src/rh-pessoal.js chamam assertMonthOpen() e respondem 409 MES_FECHADO.
// Para corrigir, quem gerencia o RH (rh.gerenciar, pessoa) REABRE o mês com justificativa — fica registrado quem,
// quando e por quê (auditoria). Fechar de novo cria um fechamento novo (o histórico não se apaga).
// O fechamento pode ser da empresa toda ou de uma empresa empregadora (CNPJ) — vale para os colaboradores dela.
// Lion/IA: não fecha nem reabre (permissões rh.* são HUMAN_ONLY e as funções exigem pessoa).
// Restrito às suas unidades: não fecha nem reabre (o fechamento vale para a empresa toda); pode consultar.
// Documentação: docs/RH.md (seção "Fechamento mensal").
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { audit } from './core/tenancy.js';
import { outOfScope } from './core/escopo.js';
import { comTeto, levarTeto, tetoDe } from './core/lista-teto.js'; // 222 (P-221a)
import { _rh, today } from './rh.js';

const { manager, viewer, sc, fail, txt, longTxt, who, now } = _rh;

export const CLOSING_STATUS = { fechado: 'Fechado', reaberto: 'Reaberto' };
export const MIN_REOPEN_REASON = 10;
const brMonth = (m) => m.split('-').reverse().join('/');
function monthIn(v) {
  const m = String(v || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw fail('MES_INVALIDO', 'Informe o mês (AAAA-MM)');
  return m;
}
function entityIn(cid, v) {
  if (v === '' || v == null) return null;
  const id = db.prepare('SELECT id FROM legal_entities WHERE id = ? AND company_id = ?').pluck().get(Number(v), cid);
  if (!id) throw fail('REFERENCIA_INVALIDA', 'Empresa empregadora não encontrada', 404);
  return id;
}
const notRestricted = (actor, cid) => { if (sc(actor, cid)) throw outOfScope('Funcionário restrito às suas unidades não fecha nem reabre o mês (vale para a empresa toda)'); };
const SELECT = `SELECT c.*, le.razao AS entity_razao, le.fantasia AS entity_fantasia, uc.name AS closed_by_name, ur.name AS reopened_by_name
  FROM hr_month_closings c LEFT JOIN legal_entities le ON le.id = c.entity_id AND le.company_id = c.company_id
  LEFT JOIN users uc ON uc.id = c.closed_by LEFT JOIN users ur ON ur.id = c.reopened_by`;
const shape = (c) => ({ ...c, status_label: CLOSING_STATUS[c.status] || c.status, entity_label: c.entity_id ? (c.entity_fantasia || c.entity_razao || `Empresa ${c.entity_id}`) : 'Todas as empresas' });

/** Fechamento em vigor que alcança o mês/empresa (o da empresa toda vale para todas). */
function activeClosing(cid, mes, entity) {
  return db.prepare(`${SELECT} WHERE c.company_id = ? AND c.ref_month = ? AND c.status = 'fechado' AND (c.entity_id IS NULL OR c.entity_id IS ?)
    ORDER BY c.entity_id IS NOT NULL, c.id DESC LIMIT 1`).get(cid, mes, entity);
}

/**
 * Fecha o mês (rh.gerenciar, pessoa, sem restrição de unidade). opts.ifOpen: se já estiver fechado, não faz nada
 * (usado por "exportar e fechar").
 */
export function closeMonth(cid, actor, b = {}, opts = {}) {
  const u = manager(actor);
  notRestricted(actor, cid);
  const mes = monthIn(b.mes);
  if (mes > today().slice(0, 7)) throw fail('MES_INVALIDO', 'Não dá para fechar um mês que ainda não começou');
  const entity = entityIn(cid, b.entity_id);
  const cur = activeClosing(cid, mes, entity);
  if (cur) { if (opts.ifOpen) return shape(cur); throw fail('JA_FECHADO', `${brMonth(mes)} já está fechado (${shape(cur).entity_label})`, 409); }
  const exportId = b.export_id ? Number(b.export_id) : db.prepare('SELECT id FROM hr_exports WHERE company_id = ? AND ref_month = ? AND (entity_id IS ? OR entity_id IS NULL) ORDER BY id DESC LIMIT 1').pluck().get(cid, mes, entity) || null;
  const id = Number(db.prepare('INSERT INTO hr_month_closings (company_id, ref_month, entity_id, status, export_id, note, closed_by, closed_at) VALUES (?, ?, ?, \'fechado\', ?, ?, ?, ?)')
    .run(cid, mes, entity, exportId, longTxt(b.note, 500), u.id, now()).lastInsertRowid);
  audit(cid, who(u), 'rh.mes_fechado', 'hr_month_closing', id, { mes, empresa: entity, exportacao: exportId });
  return shape(db.prepare(`${SELECT} WHERE c.id = ?`).get(id));
}

/** Reabre (rh.gerenciar, pessoa): justificativa obrigatória; fica auditado. */
export function reopenMonth(cid, actor, closingId, b = {}) {
  const u = manager(actor);
  notRestricted(actor, cid);
  const c = db.prepare('SELECT * FROM hr_month_closings WHERE id = ? AND company_id = ?').get(Number(closingId), cid);
  if (!c) throw fail('NAO_ENCONTRADO', 'Fechamento não encontrado', 404);
  if (c.status !== 'fechado') throw fail('SITUACAO_INVALIDA', 'Este fechamento já foi reaberto', 409);
  const reason = txt(b.reason, 500);
  if (!reason || reason.length < MIN_REOPEN_REASON) throw fail('SEM_MOTIVO', `Justifique a reabertura (pelo menos ${MIN_REOPEN_REASON} caracteres): o que precisa ser corrigido e por quê`);
  db.prepare("UPDATE hr_month_closings SET status = 'reaberto', reopened_by = ?, reopened_at = ?, reopen_reason = ? WHERE id = ?").run(u.id, now(), reason, c.id);
  audit(cid, who(u), 'rh.mes_reaberto', 'hr_month_closing', c.id, { mes: c.ref_month, empresa: c.entity_id, motivo: reason });
  return shape(db.prepare(`${SELECT} WHERE c.id = ?`).get(c.id));
}

export function listClosings(cid, actor, { mes = '' } = {}) {
  viewer(actor);
  const m = /^\d{4}-\d{2}$/.test(String(mes)) ? mes : null;
  const rows = comTeto(`${SELECT} WHERE c.company_id = ?${m ? ' AND c.ref_month = ?' : ''} ORDER BY c.ref_month DESC, c.id DESC`, m ? [cid, m] : [cid], 200); // 222 (P-221a)
  const list = levarTeto(rows, rows.map(shape));
  return { list, ...tetoDe(list), status: CLOSING_STATUS, min_reason: MIN_REOPEN_REASON };
}

/** Situação de um mês (para a tela da contabilidade). */
export function monthStatus(cid, actor, { mes = '', entity_id = '' } = {}) {
  viewer(actor);
  const m = monthIn(mes || today().slice(0, 7));
  const entity = entity_id ? entityIn(cid, entity_id) : null;
  const c = activeClosing(cid, m, entity);
  return { mes: m, entity_id: entity, closed: !!c, closing: c ? shape(c) : null };
}
