// ---------------------------------------------------------------------------
// Frente 174 — Faturamento: "Alterar empresa" e "Substituir fatura" (LOCAVIA, manual 10, ações da fatura).
//
//  ALTERAR EMPRESA (trocar o CNPJ emissor):
//   - RASCUNHO (ainda não emitido): troca a empresa do grupo do rascunho, com motivo, auditoria e registro próprio
//     (invoice_entity_changes). Medição já aprovada pelo cliente trava a troca (como as demais alterações do rascunho).
//   - FATURA EMITIDA e não paga: a numeração é por CNPJ e o documento emitido é congelado (hash). Por isso a troca da
//     empresa de uma fatura emitida é uma SUBSTITUIÇÃO: a original é cancelada com o motivo (o número continua dela) e
//     uma nova é emitida no outro CNPJ, com o número da sequência dele. Fatura paga ou com recibo não troca.
//  SUBSTITUIR FATURA: cancela a original com motivo e emite a nova VINCULADA (invoice_replacements), sem apagar nada.
//   - fatura avulsa: a nova sai com os mesmos itens, cliente, placa, contrato, unidade e condições (parcelas, tipo de
//     documento etc.), trocando só o que a pessoa informou (empresa, emissão, vencimento, observações);
//   - fatura que veio de um rascunho (A faturar, lote, Fleet): o rascunho é copiado (mesmos itens, abatimentos e
//     origens travadas) e a cópia é emitida — as origens não ficam soltas nem são faturadas duas vezes;
//   - a cobrança criada pela fatura é cancelada e a nova cria a sua; cobrança que já existia (fechamento) passa à nova.
//  Tudo numa transação: falhou a emissão da nova, a original NÃO é cancelada.
//  Só PESSOA com faturamento.emitir + faturamento.substituir (HUMAN_ONLY). O Lion e as rotinas nunca.
// Documentação: docs/FATURAMENTO.md › "Alterar empresa e substituir fatura (174)".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { isoDate } from './core/validate.js';
import { scopeOf, unitInScope, unitOfPlate } from './core/escopo.js';
import { entityById } from './empresas.js';
import { cancelInvoice, issueInvoice, invoiceDetail } from './faturamento.js';
import { emitDraft, draftDetail } from './faturamento-completo.js';

migration('174_b_fatura_substituicao', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS invoice_replacements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    original_invoice_id INTEGER NOT NULL,
    new_invoice_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'substituicao',      -- substituicao | troca_empresa
    reason TEXT NOT NULL,
    from_entity_id INTEGER, to_entity_id INTEGER,
    original_draft_id INTEGER, new_draft_id INTEGER,
    changes_json TEXT,
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_repl_orig ON invoice_replacements(company_id, original_invoice_id);
  CREATE INDEX IF NOT EXISTS idx_invoice_repl_new ON invoice_replacements(company_id, new_invoice_id);
  CREATE TABLE IF NOT EXISTS invoice_entity_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    draft_id INTEGER, invoice_id INTEGER,
    from_entity_id INTEGER, to_entity_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    user_id INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_invoice_entity_chg ON invoice_entity_changes(company_id, draft_id, invoice_id);`);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

function substituidor(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente uma pessoa substitui fatura ou troca a empresa emissora. O Lion e as rotinas não.');
  requirePerm(actor, 'faturamento.emitir', 'Sem permissão: emitir e cancelar faturas');
  requirePerm(actor, 'faturamento.substituir', 'Sem permissão: substituir fatura e alterar a empresa emissora');
  return actor.user;
}
function motivo(v) {
  const m = txt(v, 500);
  if (m.length < 5) throw fail('MOTIVO', 'Escreva o motivo (pelo menos 5 letras)');
  return m;
}
function activeEntity(cid, id) {
  let e;
  try { e = entityById(cid, id); } catch { throw fail('EMPRESA', 'Empresa do grupo não encontrada', 404); }
  if (!e.active) throw fail('EMPRESA_INATIVA', 'Esta empresa do grupo está inativa');
  return e;
}
const note = (cid, invoiceId, text, uid) => db.prepare("INSERT INTO invoice_events (company_id, invoice_id, kind, channel, destination, ok, detail, user_id, created_at) VALUES (?, ?, 'substituicao', NULL, NULL, 1, ?, ?, ?)")
  .run(cid, invoiceId, String(text).slice(0, 600), uid, now());

// ------------------------------------------------------------------ rascunho
/** Troca a empresa emissora (CNPJ) de um RASCUNHO ainda não emitido, com motivo. */
export function changeDraftEntity(cid, actor, draftId, b = {}) {
  const u = substituidor(actor);
  const d = db.prepare('SELECT * FROM invoice_drafts WHERE id = ? AND company_id = ?').get(Number(draftId), cid);
  if (!d) throw fail('NAO_ENCONTRADO', 'Rascunho não encontrado', 404);
  const sc = scopeOf(actor, cid);
  if (sc && d.plate && !unitInScope(sc, unitOfPlate(cid, d.plate))) throw fail('NAO_ENCONTRADO', 'Rascunho não encontrado', 404);
  if (d.status !== 'rascunho') throw fail('SITUACAO', 'Só um rascunho em aberto troca de empresa. Fatura já emitida: use "Substituir fatura" (ou "Alterar empresa" na fatura)');
  if (d.measurement_status === 'aprovada') throw fail('MEDICAO_APROVADA', 'A medição já foi aprovada pelo cliente com esta empresa: reprove/gere outra medição para trocar');
  const e = activeEntity(cid, b.entity_id);
  if (e.id === d.entity_id) throw fail('MESMA_EMPRESA', 'O rascunho já é desta empresa');
  const why = motivo(b.motivo ?? b.reason);
  db.transaction(() => {
    const t = now();
    db.prepare(`UPDATE invoice_drafts SET entity_id = ?, measurement_status = CASE WHEN measurement_status = 'gerada' THEN NULL ELSE measurement_status END, updated_at = ? WHERE id = ?`).run(e.id, t, d.id);
    db.prepare('INSERT INTO invoice_entity_changes (company_id, draft_id, invoice_id, from_entity_id, to_entity_id, reason, user_id, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)').run(cid, d.id, d.entity_id, e.id, why, u.id, t);
    audit(cid, { type: 'user', id: u.id }, 'faturamento.rascunho_empresa_alterada', 'invoice_draft', d.id, { de: d.entity_id, para: e.id, motivo: why });
  })();
  return { ...draftDetail(cid, d.id), trocas_empresa: entityChanges(cid, { draftId: d.id }) };
}

export function entityChanges(cid, { draftId = null, invoiceId = null } = {}) {
  return db.prepare(`SELECT c.*, u.name AS user_name, ef.razao AS from_razao, ef.cnpj AS from_cnpj, et.razao AS to_razao, et.cnpj AS to_cnpj
    FROM invoice_entity_changes c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN legal_entities ef ON ef.id = c.from_entity_id LEFT JOIN legal_entities et ON et.id = c.to_entity_id
    WHERE c.company_id = ? AND (c.draft_id = ? OR c.invoice_id = ?) ORDER BY c.id`).all(cid, draftId ?? -1, invoiceId ?? -1);
}

// ------------------------------------------------------------------ substituição
/** Copia o rascunho de origem como um rascunho novo (itens, abatimentos, linhas "substitui" e origens). */
function cloneDraft(cid, uid, src, over) {
  const cols = db.prepare('PRAGMA table_info(invoice_drafts)').all().map((c) => c.name)
    .filter((c) => !['id', 'status', 'invoice_id', 'source_ref', 'created_by_type', 'created_by', 'created_at', 'updated_at', 'closed_at', 'closed_by', 'close_reason'].includes(c));
  const row = { ...src, ...over };
  const t = now();
  const nid = Number(db.prepare(`INSERT INTO invoice_drafts (${cols.join(', ')}, status, created_by_type, created_by, created_at, updated_at) VALUES (${cols.map(() => '?').join(', ')}, 'rascunho', 'user', ?, ?, ?)`)
    .run(...cols.map((c) => row[c] ?? null), uid, t, t).lastInsertRowid);
  const icols = db.prepare('PRAGMA table_info(invoice_draft_items)').all().map((c) => c.name).filter((c) => !['id', 'draft_id', 'created_by', 'created_at'].includes(c));
  for (const it of db.prepare('SELECT * FROM invoice_draft_items WHERE draft_id = ? ORDER BY position, id').all(src.id)) {
    db.prepare(`INSERT INTO invoice_draft_items (${icols.join(', ')}, draft_id, created_by, created_at) VALUES (${icols.map(() => '?').join(', ')}, ?, ?, ?)`).run(...icols.map((c) => it[c] ?? null), nid, uid, t);
  }
  // origens: as que a fatura original travava (liberadas pelo cancelamento) voltam a ser travadas pela cópia
  for (const l of db.prepare("SELECT DISTINCT origin_type, origin_id FROM billing_origin_locks WHERE company_id = ? AND draft_id = ? AND status = 'liberada'").all(cid, src.id)) {
    const held = db.prepare("SELECT draft_id FROM billing_origin_locks WHERE company_id = ? AND origin_type = ? AND origin_id = ? AND status = 'ativa'").get(cid, l.origin_type, l.origin_id);
    if (held) throw fail('JA_FATURADO', `A origem ${l.origin_type} #${l.origin_id} já está em outro rascunho (#${held.draft_id}): resolva antes de substituir`, 409);
    db.prepare("INSERT INTO billing_origin_locks (company_id, origin_type, origin_id, draft_id, status, created_at) VALUES (?, ?, ?, ?, 'ativa', ?)").run(cid, l.origin_type, l.origin_id, nid, t);
  }
  return nid;
}

/**
 * 175 (P-174a): quem gerou a fatura por outra frente (ex.: Contrato Master Fleet, src/fleet-master/substituicao-175.js)
 * passa o vínculo para a nova. Chamados DENTRO da transação da substituição (falhou o gancho, nada é cancelado), só
 * depois da checagem de pessoa/permissão: h(cid, actor, { original, nova, replacementId, reason, kind }).
 */
export const invoiceReplaceHooks = [];

/**
 * Substitui a fatura: cancela a original (motivo) e emite a nova vinculada. b: { motivo, entity_id?, issue_date?,
 * due_date?, notes? }. kind 'troca_empresa' exige entity_id diferente do atual.
 */
export function replaceInvoice(cid, actor, id, b = {}, kind = 'substituicao') {
  const u = substituidor(actor);
  const x = db.prepare('SELECT * FROM invoices WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!x) throw fail('NAO_ENCONTRADO', 'Fatura não encontrada', 404);
  invoiceDetail(cid, actor, x.id); // escopo de unidade: fora dele, 404 (mesma regra das demais ações)
  const why = motivo(b.motivo ?? b.reason);
  if (x.status === 'cancelada') throw fail('JA_CANCELADA', 'Fatura cancelada não se substitui');
  if (x.status === 'paga') throw fail('PAGA', 'Fatura paga não se substitui: estorne a baixa antes, se for o caso', 409);
  if (db.prepare("SELECT 1 FROM receipts WHERE invoice_id = ? AND status = 'emitido'").get(x.id)) throw fail('TEM_RECIBO', 'A fatura tem recibo emitido: cancele os recibos antes de substituir', 409);
  if (has('invoice_replacements') && db.prepare('SELECT 1 FROM invoice_replacements WHERE company_id = ? AND original_invoice_id = ?').get(cid, x.id)) throw fail('JA_SUBSTITUIDA', 'Esta fatura já foi substituída');
  const entity = b.entity_id ? activeEntity(cid, b.entity_id) : null;
  if (kind === 'troca_empresa' && (!entity || entity.id === x.entity_id)) throw fail('EMPRESA', 'Escolha outra empresa do grupo (CNPJ) para a fatura');
  const toEntity = entity?.id || x.entity_id;
  const issue = b.issue_date ? isoDate(b.issue_date) : null;
  if (b.issue_date && !issue) throw fail('DATA', 'Data de emissão inválida (AAAA-MM-DD)');
  const due = b.due_date ? isoDate(b.due_date) : null;
  if (b.due_date && !due) throw fail('VENCIMENTO', 'Vencimento inválido (AAAA-MM-DD)');
  const ext = has('invoice_ext') ? db.prepare('SELECT * FROM invoice_ext WHERE invoice_id = ?').get(x.id) : null;
  const srcDraft = ext?.draft_id ? db.prepare('SELECT * FROM invoice_drafts WHERE id = ? AND company_id = ?').get(ext.draft_id, cid) : null;
  const label = kind === 'troca_empresa' ? 'Troca da empresa emissora' : 'Substituição';
  const changes = { ...(entity && entity.id !== x.entity_id ? { entity_id: [x.entity_id, entity.id] } : {}), ...(issue ? { issue_date: [x.issue_date, issue] } : {}), ...(due ? { due_date: [x.due_date, due] } : {}), ...(b.notes !== undefined ? { notes: true } : {}) };

  const out = db.transaction(() => {
    cancelInvoice(cid, actor, x.id, `${label}: ${why}`.slice(0, 500), { substituicao: true }); // 182: substituição não reabre o ciclo do master (a nova herda o vínculo)
    let inv; let newDraftId = null;
    const internal = [`Substitui a fatura nº ${x.number} (id ${x.id}). Motivo: ${why}`];
    if (srcDraft) {
      const over = { entity_id: toEntity, internal_notes: [srcDraft.internal_notes, ...internal].filter(Boolean).join('\n').slice(0, 1800) };
      if (issue) over.issue_date = issue;
      if (due) over.due_date = due;
      if (b.notes !== undefined) over.notes = String(b.notes || '').trim().slice(0, 2000) || null;
      newDraftId = cloneDraft(cid, u.id, srcDraft, over);
      inv = emitDraft(cid, actor, newDraftId, {});
    } else {
      const items = db.prepare('SELECT description, qty_milli, unit_cents FROM invoice_items WHERE invoice_id = ? ORDER BY position').all(x.id)
        .map((it) => ({ description: it.description, qty: it.qty_milli / 1000, unit: (it.unit_cents / 100).toFixed(2) }));
      const fin = x.fin_entry_id ? db.prepare('SELECT id, source, status FROM fin_entries WHERE id = ? AND company_id = ?').get(x.fin_entry_id, cid) : null;
      const keepFin = fin && fin.source !== 'faturamento' && fin.status === 'aberto'; // cobrança que já existia passa para a nova
      const payload = {
        entity_id: toEntity, customer_doc: x.customer_doc, customer_name: x.customer_name, customer_email: x.customer_email || undefined, customer_phone: x.customer_phone || undefined,
        items, discount: (x.discount_cents / 100).toFixed(2), issue_date: issue || x.issue_date, due_date: due || (ext?.base_due_date) || x.due_date,
        competence: x.competence || undefined, plate: x.plate || undefined, contract_number: x.contract_number || undefined,
        reservation_id: x.contract_number ? undefined : (x.reservation_id || undefined),
        notes: b.notes !== undefined ? (String(b.notes || '').trim() || undefined) : (x.notes || undefined),
        internal_notes: [x.internal_notes, ...internal].filter(Boolean).join('\n').slice(0, 1800),
        unit_id: x.unit_id ?? undefined, create_fin: x.fin_entry_id || (ext && ext.installments_count > 1) ? true : false,
        ...(keepFin ? { fin_entry_id: fin.id } : {}),
      };
      if (ext) Object.assign(payload, {
        doc_type: ext.doc_type, meio: ext.meio === 'rac_final' ? 'normal' : ext.meio, tipo_fatura: ext.invoice_type || undefined, forma_pagamento: ext.payment_method || undefined,
        parcelas: ext.installments_count || 1, intervalo_dias: ext.interval_days || undefined, regra_fim_semana: ext.weekend_rule || undefined,
        rescission_fine: ext.rescission_fine ? 1 : 0, contract_master_number: ext.contract_master_number || undefined,
      });
      // 181 (P-180c): a nova leva também o que a original tinha de formas de pagamento, endereço do cliente, grupo do
      // contrato e referência — cópia do que existe, sem regra nova (os itens e o total são os mesmos, então a soma das formas fecha)
      if (ext) {
        const forms = has('invoice_payment_forms') ? db.prepare('SELECT method, card_brand, card_last4, preauth_code, installments, interval_days, amount_cents FROM invoice_payment_forms WHERE invoice_id = ? AND company_id = ? ORDER BY id').all(x.id, cid) : [];
        if (forms.length) payload.formas_pagamento = forms;
        let addr = null;
        try { addr = ext.customer_address_json ? JSON.parse(ext.customer_address_json) : null; } catch { addr = null; }
        if (addr) payload.customer_address = addr;
        if (ext.contract_group) payload.contract_group = ext.contract_group;
        if (ext.reference) payload.reference = ext.reference;
      }
      inv = issueInvoice(cid, actor, payload);
    }
    // 181 (P-180c): dados fiscais gravados na original (inclusive os alterados depois da emissão) passam para a nova;
    // a situação da NFS-e não é copiada (a nova ainda não tem nota)
    if (has('invoice_fiscal')) {
      const fis = db.prepare('SELECT * FROM invoice_fiscal WHERE invoice_id = ? AND company_id = ?').get(x.id, cid);
      if (fis) {
        const fcols = Object.keys(fis).filter((c) => !['invoice_id', 'company_id', 'nfse_status', 'updated_by', 'updated_at'].includes(c));
        db.prepare(`INSERT INTO invoice_fiscal (invoice_id, company_id, ${fcols.join(', ')}, updated_by, updated_at) VALUES (?, ?, ${fcols.map(() => '?').join(', ')}, ?, ?)
          ON CONFLICT(invoice_id) DO UPDATE SET ${fcols.map((c) => `${c} = excluded.${c}`).join(', ')}, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
          .run(inv.id, cid, ...fcols.map((c) => fis[c]), u.id, now());
      }
    }
    const t = now();
    const replId = Number(db.prepare(`INSERT INTO invoice_replacements (company_id, original_invoice_id, new_invoice_id, kind, reason, from_entity_id, to_entity_id, original_draft_id, new_draft_id, changes_json, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, x.id, inv.id, kind, why, x.entity_id, toEntity, srcDraft?.id ?? null, newDraftId, JSON.stringify(changes), u.id, t).lastInsertRowid);
    for (const h of invoiceReplaceHooks) h(cid, actor, { original: x, nova: inv, replacementId: replId, reason: why, kind }); // 175: ex.: a nova herda o vínculo com o contrato master
    if (toEntity !== x.entity_id) db.prepare('INSERT INTO invoice_entity_changes (company_id, draft_id, invoice_id, from_entity_id, to_entity_id, reason, user_id, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)').run(cid, x.id, x.entity_id, toEntity, why, u.id, t);
    note(cid, x.id, `${label}: substituída pela fatura nº ${inv.number}${toEntity !== x.entity_id ? ` de outra empresa do grupo` : ''}. Motivo: ${why}`, u.id);
    note(cid, inv.id, `Emitida em substituição à fatura nº ${x.number}. Motivo: ${why}`, u.id);
    audit(cid, { type: 'user', id: u.id }, kind === 'troca_empresa' ? 'faturamento.fatura_empresa_alterada' : 'faturamento.fatura_substituida', 'invoice', x.id,
      { numero: x.number, nova: inv.id, nova_numero: inv.number, de: x.entity_id, para: toEntity, motivo: why, rascunho: newDraftId });
    return inv;
  })();
  return { original: invoiceDetail(cid, actor, x.id), nova: invoiceDetail(cid, actor, out.id), substituicoes: replacementsOf(cid, actor, x.id) };
}

/** Vínculos de substituição da fatura (como original e como nova). */
export function replacementsOf(cid, actor, invoiceId) {
  if (actor?.type !== 'user') throw new PermissionError('Somente funcionários acessam o faturamento.');
  requirePerm(actor, 'faturamento.ver');
  invoiceDetail(cid, actor, invoiceId); // escopo
  const q = `SELECT r.*, u.name AS user_name, io.number AS original_number, inw.number AS new_number, eo.razao AS from_razao, eo.cnpj AS from_cnpj, en.razao AS to_razao, en.cnpj AS to_cnpj
    FROM invoice_replacements r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN invoices io ON io.id = r.original_invoice_id LEFT JOIN invoices inw ON inw.id = r.new_invoice_id
    LEFT JOIN legal_entities eo ON eo.id = r.from_entity_id LEFT JOIN legal_entities en ON en.id = r.to_entity_id WHERE r.company_id = ? AND `;
  return {
    substituida_por: db.prepare(`${q} r.original_invoice_id = ?`).get(cid, Number(invoiceId)) || null,
    substitui: db.prepare(`${q} r.new_invoice_id = ?`).get(cid, Number(invoiceId)) || null,
    pode_substituir: can(actor, 'faturamento.emitir') && can(actor, 'faturamento.substituir'),
  };
}

// ------------------------------------------------------------------ rotas (montadas em /api/faturamento)
export function faturamento174Router({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || (err.name === 'PermissionError' ? 403 : 400);
      if (status >= 500) console.error('Faturamento 174:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  r.post('/rascunhos/:id/alterar-empresa', auth, wrap((req) => changeDraftEntity(cid(req), actor(req), req.params.id, req.body || {})));
  r.get('/rascunhos/:id/trocas-empresa', auth, wrap((req) => { requirePerm(actor(req), 'faturamento.ver'); draftDetail(cid(req), req.params.id, actor(req)); return { list: entityChanges(cid(req), { draftId: Number(req.params.id) }) }; }));
  r.post('/faturas/:id/substituir', auth, wrap((req) => replaceInvoice(cid(req), actor(req), req.params.id, req.body || {}, 'substituicao')));
  r.post('/faturas/:id/alterar-empresa', auth, wrap((req) => replaceInvoice(cid(req), actor(req), req.params.id, req.body || {}, 'troca_empresa')));
  r.get('/faturas/:id/substituicoes', auth, wrap((req) => replacementsOf(cid(req), actor(req), req.params.id)));
  return r;
}
