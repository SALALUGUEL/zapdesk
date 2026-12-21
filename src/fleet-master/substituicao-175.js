// ---------------------------------------------------------------------------
// Frente 175 (P-174a) — Substituição de fatura vinda do Contrato Master Fleet/CaaS.
//
// Antes: ao substituir (🧾 Faturamento › "Substituir fatura" / "Alterar empresa", src/faturamento-174.js) uma fatura
// emitida pelo master (aprovada no master ou enviada ao Faturamento pela 171), o rascunho do master (fm_billings)
// continuava apontando para a fatura ORIGINAL, já cancelada: o ciclo, os contratinhos e a medição ficavam ligados a uma
// fatura que não vale mais.
//
// Agora: na MESMA transação da substituição (gancho invoiceReplaceHooks de src/faturamento-174.js), a fatura nova herda
// o vínculo com o master:
//   - fm_billings.invoice_id passa a ser a fatura vigente (é por ele que o ciclo, os contratinhos — fm_billing_contracts
//     e fm_contracts.billing_id — e a medição — fm_measurement_contracts dos mesmos contratinhos — chegam à fatura);
//   - o histórico fica em fm_billing_invoices (uma linha por fatura que o rascunho do master já teve: a original como
//     "substituída", com quem, quando, motivo e por qual foi trocada; a nova como "vigente"). Nada é apagado;
//   - fm_history do master ("Fatura nº X substituída pela nº Y") e audit_log (fleet.fatura_substituida).
// O ciclo NÃO é refeito nem renovado de novo: os contratinhos continuam "faturados" e o próximo ciclo (já aberto quando
// a original foi emitida) continua o mesmo — a fatura nova cobra exatamente o que a original cobrava.
// Só PESSOA substitui (faturamento.emitir + faturamento.substituir, HUMAN_ONLY): o gancho só roda dentro de
// replaceInvoice, que já recusa o Lion e as rotinas.
// Migração 175_a: cria fm_billing_invoices e corrige os vínculos de substituições já feitas antes desta frente
// (segue a cadeia em invoice_replacements até a fatura vigente), sem apagar nada.
// Documentação: docs/FLEET-MASTER.md › "Fatura substituída no Faturamento (175)".
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { can, PermissionError } from '../core/permissions.js';
import { scopeOf, unitInScope } from '../core/escopo.js';
import { invoiceReplaceHooks } from '../faturamento-174.js';
import './store.js'; // 167/171: fm_billings antes da 175

const now = () => Math.floor(Date.now() / 1000);
const has = (d, t) => !!d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

migration('175_a_fleet_fatura_substituida', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fm_billing_invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    billing_id INTEGER NOT NULL,                 -- fm_billings.id (rascunho/lote do master)
    invoice_id INTEGER NOT NULL,                 -- invoices.id
    status TEXT NOT NULL DEFAULT 'vigente',      -- vigente | substituida
    origin TEXT NOT NULL DEFAULT 'emissao',      -- emissao | substituicao | troca_empresa
    replaces_invoice_id INTEGER,                 -- fatura que esta substituiu
    replaced_by_invoice_id INTEGER,              -- fatura que substituiu esta
    replacement_id INTEGER,                      -- invoice_replacements.id (174_b)
    reason TEXT, user_id INTEGER,
    created_at INTEGER NOT NULL, superseded_at INTEGER,
    UNIQUE (billing_id, invoice_id)
  );
  CREATE INDEX IF NOT EXISTS idx_fm_billing_invoices ON fm_billing_invoices(company_id, invoice_id);`);
  // corrige o que já foi substituído antes desta frente: segue a cadeia original → nova → ... até a vigente
  const repl = has(d, 'invoice_replacements');
  const t = now();
  for (const x of d.prepare('SELECT id, company_id, master_id, invoice_id, approved_by, approved_at FROM fm_billings WHERE invoice_id IS NOT NULL').all()) {
    let cur = x.invoice_id;
    d.prepare("INSERT OR IGNORE INTO fm_billing_invoices (company_id, billing_id, invoice_id, status, origin, user_id, created_at) VALUES (?, ?, ?, 'vigente', 'emissao', ?, ?)")
      .run(x.company_id, x.id, cur, x.approved_by || null, x.approved_at || t);
    const seen = new Set([cur]);
    while (repl) {
      const r = d.prepare('SELECT * FROM invoice_replacements WHERE company_id = ? AND original_invoice_id = ?').get(x.company_id, cur);
      if (!r || seen.has(r.new_invoice_id)) break;
      seen.add(r.new_invoice_id);
      d.prepare("UPDATE fm_billing_invoices SET status = 'substituida', replaced_by_invoice_id = ?, replacement_id = ?, superseded_at = ? WHERE billing_id = ? AND invoice_id = ?")
        .run(r.new_invoice_id, r.id, r.created_at, x.id, cur);
      d.prepare(`INSERT OR IGNORE INTO fm_billing_invoices (company_id, billing_id, invoice_id, status, origin, replaces_invoice_id, replacement_id, reason, user_id, created_at)
        VALUES (?, ?, ?, 'vigente', ?, ?, ?, ?, ?, ?)`).run(x.company_id, x.id, r.new_invoice_id, r.kind === 'troca_empresa' ? 'troca_empresa' : 'substituicao', cur, r.id, r.reason, r.user_id, r.created_at);
      cur = r.new_invoice_id;
    }
    if (cur !== x.invoice_id) {
      d.prepare('UPDATE fm_billings SET invoice_id = ? WHERE id = ?').run(cur, x.id);
      d.prepare('INSERT INTO fm_history (company_id, master_id, contract_id, action, detail, user_id, at) VALUES (?, ?, NULL, ?, ?, NULL, ?)')
        .run(x.company_id, x.master_id, 'fatura_substituida', `Vínculo corrigido (migração 175): a fatura id ${x.invoice_id} tinha sido substituída; o rascunho passa a apontar para a vigente (id ${cur})`, t);
    }
  }
});

const invNumber = (id) => db.prepare('SELECT number FROM invoices WHERE id = ?').pluck().get(id);

/** Garante a linha de histórico da fatura emitida pelo master (rascunhos emitidos antes da 175 ou sem substituição). */
function ensureLink(x) {
  db.prepare("INSERT OR IGNORE INTO fm_billing_invoices (company_id, billing_id, invoice_id, status, origin, user_id, created_at) VALUES (?, ?, ?, 'vigente', 'emissao', ?, ?)")
    .run(x.company_id, x.id, x.invoice_id, x.approved_by || null, x.approved_at || now());
}

/**
 * Gancho de src/faturamento-174.js (replaceInvoice), dentro da transação: se a fatura original era a vigente de um
 * rascunho do master, a nova herda o vínculo. Sem vínculo com o master: não faz nada.
 */
export function inheritMasterLink(cid, actor, { original, nova, replacementId = null, reason = '', kind = 'substituicao' }) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente uma pessoa substitui fatura do contrato master.');
  const x = db.prepare('SELECT * FROM fm_billings WHERE company_id = ? AND invoice_id = ?').get(cid, original.id);
  if (!x) return null;
  const uid = actor.user.id;
  const t = now();
  ensureLink(x);
  db.prepare("UPDATE fm_billing_invoices SET status = 'substituida', replaced_by_invoice_id = ?, replacement_id = ?, superseded_at = ? WHERE billing_id = ? AND invoice_id = ?")
    .run(nova.id, replacementId, t, x.id, original.id);
  db.prepare(`INSERT INTO fm_billing_invoices (company_id, billing_id, invoice_id, status, origin, replaces_invoice_id, replacement_id, reason, user_id, created_at)
    VALUES (?, ?, ?, 'vigente', ?, ?, ?, ?, ?, ?)`).run(cid, x.id, nova.id, kind === 'troca_empresa' ? 'troca_empresa' : 'substituicao', original.id, replacementId, String(reason || '').slice(0, 500), uid, t);
  db.prepare('UPDATE fm_billings SET invoice_id = ? WHERE id = ?').run(nova.id, x.id);
  const label = kind === 'troca_empresa' ? 'trocada de empresa' : 'substituída';
  db.prepare('INSERT INTO fm_history (company_id, master_id, contract_id, action, detail, user_id, at) VALUES (?, ?, NULL, ?, ?, ?, ?)')
    .run(cid, x.master_id, 'fatura_substituida', `Rascunho nº ${x.number}: fatura nº ${original.number} ${label} pela nº ${nova.number} no Faturamento. Motivo: ${String(reason).slice(0, 400)}`, uid, t);
  audit(cid, { type: 'user', id: uid }, 'fleet.fatura_substituida', 'fm_billing', x.id,
    { master: x.master_id, original: original.id, original_numero: original.number, nova: nova.id, nova_numero: nova.number, tipo: kind, motivo: reason });
  return { billing_id: x.id, master_id: x.master_id };
}
invoiceReplaceHooks.push(inheritMasterLink);

/** Histórico das faturas de um rascunho do master (a vigente primeiro). */
export function billingInvoices(cid, billingId) {
  const x = db.prepare('SELECT * FROM fm_billings WHERE id = ? AND company_id = ?').get(Number(billingId), cid);
  if (!x) return [];
  if (x.invoice_id) ensureLink(x);
  return db.prepare(`SELECT l.*, i.number, i.status AS invoice_status, i.total_cents, i.due_date, i.entity_id, i.cancel_reason, e.razao AS entity_razao, e.cnpj AS entity_cnpj, u.name AS user_name
    FROM fm_billing_invoices l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN legal_entities e ON e.id = i.entity_id LEFT JOIN users u ON u.id = l.user_id
    WHERE l.company_id = ? AND l.billing_id = ? ORDER BY CASE l.status WHEN 'vigente' THEN 0 ELSE 1 END, l.id DESC`).all(cid, x.id)
    .map((r) => ({ ...r, replaced_by_number: r.replaced_by_invoice_id ? invNumber(r.replaced_by_invoice_id) : null, replaces_number: r.replaces_invoice_id ? invNumber(r.replaces_invoice_id) : null }));
}

/**
 * Do lado do 🧾 Faturamento: a fatura pertence a um contrato master? Devolve o master, o rascunho, os contratinhos, as
 * medições aprovadas desses contratinhos e o histórico (vigente e substituídas). Quem vê: faturamento.ver ou fleet.ver.
 */
export function masterLinkOfInvoice(cid, actor, invoiceId) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários.');
  if (!can(actor, 'faturamento.ver') && !can(actor, 'fleet.ver')) throw new PermissionError('Sem permissão: ver o faturamento ou o contrato master');
  const id = Number(invoiceId);
  const inv = db.prepare('SELECT id, unit_id FROM invoices WHERE id = ? AND company_id = ?').get(id, cid);
  if (!inv) throw Object.assign(new Error('Fatura não encontrada'), { status: 404, code: 'NAO_ENCONTRADO' });
  const link = db.prepare('SELECT billing_id FROM fm_billing_invoices WHERE company_id = ? AND invoice_id = ? ORDER BY id DESC LIMIT 1').get(cid, id)
    || db.prepare('SELECT id AS billing_id FROM fm_billings WHERE company_id = ? AND invoice_id = ?').get(cid, id);
  if (!link) return { vinculada: false };
  const x = db.prepare('SELECT * FROM fm_billings WHERE id = ? AND company_id = ?').get(link.billing_id, cid);
  const m = x && db.prepare('SELECT id, number, description, customer_name, unit_id FROM fm_masters WHERE id = ? AND company_id = ?').get(x.master_id, cid);
  if (!m || !unitInScope(scopeOf(actor, cid), m.unit_id)) return { vinculada: false };
  const contracts = db.prepare('SELECT c.id, c.seq, c.plate, c.status, c.start_at, c.end_at, bc.cents FROM fm_billing_contracts bc JOIN fm_contracts c ON c.id = bc.contract_id WHERE bc.billing_id = ? ORDER BY c.seq').all(x.id);
  const measurements = contracts.length ? db.prepare(`SELECT DISTINCT me.id, me.number, me.status, me.period_from, me.period_to, me.total_cents FROM fm_measurement_contracts mc JOIN fm_measurements me ON me.id = mc.measurement_id
    WHERE me.company_id = ? AND mc.contract_id IN (${contracts.map(() => '?').join(',')}) ORDER BY me.id`).all(cid, ...contracts.map((c) => c.id)) : [];
  const faturas = billingInvoices(cid, x.id);
  return {
    vinculada: true, vigente: x.invoice_id === id, vigente_invoice_id: x.invoice_id, vigente_number: x.invoice_id ? invNumber(x.invoice_id) : null,
    master: { id: m.id, number: m.number, description: m.description, customer_name: m.customer_name },
    billing: { id: x.id, number: x.number, kind: x.kind, status: x.status, total_cents: x.total_cents, issue_date: x.issue_date },
    contracts, measurements, faturas,
  };
}
