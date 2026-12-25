// ---------------------------------------------------------------------------
// Frente 226 — reconferência do comparativo LOCAVIA × SAL (docs/COMPARATIVO-LOCAVIA-SAL.md): o que ainda não estava
// "Coberto" e não dependia do dono nem de terceiros.
//   1. Reajuste da tarifa base em lote, como proposta que uma pessoa aprova  → src/tarifa-lote-226.js
//   2. Relatórios de seminovos e posição da frota no hub de relatórios do BI → src/relatorios-226.js
//   3. Faturas do contrato (manuais 11 e 17: aba "Faturas" do contrato)      → aqui
//
// 3. FATURAS DO CONTRATO: GET /api/locavia-226/contratos/:id/faturas lista as faturas ligadas a um contrato de locação
//    (pelo contrato, pelo número do contrato ou pelo pedido de reserva dele), com tipo de documento, meio (ex.:
//    "Antecipada"), situação e total. Só leitura. Precisa de "ver contratos" E "ver faturas"; quem é restrito às suas
//    unidades só alcança contrato e faturas delas (contrato de outra unidade = 404; fatura de outra unidade não entra).
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { companyOf } from './core/tenancy.js';
import { PermissionError, can } from './core/permissions.js';
import { scopeOf, contractVisible, unitClause } from './core/escopo.js';
import { INVOICE_STATUS, INVOICE_UNIT_SQL } from './faturamento.js';
import { tarifaLote226Router } from './tarifa-lote-226.js';
import './relatorios-226.js';

const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const naoAchado = () => Object.assign(new Error('Contrato não encontrado'), { code: 'NAO_ENCONTRADO', status: 404 });
export const MEIOS_226 = { normal: 'Normal', antecipada: 'Antecipada', rac_final: 'Encerramento da locação' };
export const DOCS_226 = { fatura: 'Fatura', recibo: 'Recibo', nota_debito: 'Nota de débito', medicao: 'Medição' };

/** Faturas ligadas ao contrato (inclui as canceladas, marcadas). Total = soma das não canceladas. */
export function faturasDoContrato(cid, actor, contractId) {
  if (actor?.type !== 'user' || !actor.user) throw new PermissionError('Só pessoas da equipe');
  if (!can(actor, 'contratos.ver')) throw new PermissionError('Sem permissão: ver contratos');
  if (!can(actor, 'faturamento.ver')) throw new PermissionError('Sem permissão: ver faturas, recibos e notas fiscais registradas');
  const id = Number(contractId);
  if (!Number.isInteger(id) || id <= 0) throw naoAchado();
  const k = db.prepare('SELECT id, number, reservation_id FROM contracts WHERE id = ? AND company_id = ?').get(id, cid);
  const scope = scopeOf(actor, cid);
  if (!k || !contractVisible(cid, scope, k.id)) throw naoAchado();
  if (!has('invoices')) return { contract: { id: k.id, number: k.number }, list: [], total_cents: 0, aberto_cents: 0 };
  const uc = unitClause(scope, INVOICE_UNIT_SQL('i'));
  const ext = has('invoice_ext');
  // parte das faturas DESTE contrato (cada braço usa o próprio índice, como em src/faturamento-completo.js) e só então lê a fatura
  const list = db.prepare(`SELECT i.id, i.number, i.issue_date, i.due_date, i.status, i.total_cents, i.paid_at, i.customer_name,
      ${ext ? "COALESCE(x.meio, 'normal')" : "'normal'"} AS meio, ${ext ? "COALESCE(x.doc_type, 'fatura')" : "'fatura'"} AS doc_type
    FROM (SELECT id FROM invoices WHERE contract_id = ? UNION SELECT id FROM invoices WHERE contract_number = ? ${k.reservation_id ? 'UNION SELECT id FROM invoices WHERE reservation_id = ?' : ''}) s
    CROSS JOIN invoices i ON i.id = s.id ${ext ? 'LEFT JOIN invoice_ext x ON x.invoice_id = i.id' : ''}
    WHERE i.company_id = ?${uc.sql} ORDER BY i.issue_date DESC, i.id DESC`).all(k.id, String(k.number), ...(k.reservation_id ? [k.reservation_id] : []), cid, ...uc.args)
    .map((i) => ({ ...i, status_label: INVOICE_STATUS[i.status] || i.status, meio_label: MEIOS_226[i.meio] || i.meio, doc_label: DOCS_226[i.doc_type] || i.doc_type }));
  const vivas = list.filter((i) => i.status !== 'cancelada');
  return { contract: { id: k.id, number: k.number }, list, total_cents: vivas.reduce((a, i) => a + i.total_cents, 0), aberto_cents: vivas.filter((i) => i.status === 'emitida').reduce((a, i) => a + i.total_cents, 0) };
}

export function locavia226Router({ auth }) {
  const r = express.Router();
  r.get('/contratos/:id/faturas', auth, (req, res) => {
    try { res.json(faturasDoContrato(companyOf(req.user), { type: 'user', user: req.user }, req.params.id)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('LOCAVIA 226:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  });
  return r;
}
export { tarifaLote226Router };
