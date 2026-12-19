// ---------------------------------------------------------------------------
// SAL FINANCE — rotinas do dia a dia (migração 114_fin_rotinas). Documentação: docs/FINANCEIRO.md
//
// 1) RECEBIMENTO (OU PAGAMENTO) PARCIAL COM SALDO EM ABERTO. Antes, dar baixa com valor menor marcava a cobrança
//    inteira como paga e a diferença sumia. Agora a baixa parcial:
//      - deixa a cobrança original PAGA com o valor recebido (o valor original fica anotado nas observações);
//      - cria uma cobrança NOVA com o saldo (source 'saldo', source_ref '<id da original>:<n>'), mesmo cliente/
//        fornecedor, unidade, placa e referência, vencimento informado (ou o mesmo da original), aparece na Minha
//        conta igual à original e entra na régua e no aging;
//      - opcional: a conta bancária/caixa (mesma baixa de Contas e caixa, com movimentação).
//    Tudo numa transação; audit 'financeiro.baixa_parcial'. Não vale para cobrança de FATURA (o Faturamento registra
//    recebimento parcial na própria fatura) nem para PARCELA DE ACORDO (receba inteira ou registre a quebra).
// 2) LANÇAMENTOS RECORRENTES (contas fixas a pagar e mensalidades a receber: aluguel do pátio, internet, locação
//    mensal de frota para empresa…). A equipe cadastra o modelo (valor, dia do vencimento, mês de início e de fim);
//    o sistema cria a cobrança "em aberto" de cada mês sem duplicar (índice único source 'recorrente' +
//    source_ref '<modelo>:<AAAA-MM>'), automaticamente N dias antes do vencimento (só nos modelos com "gerar
//    sozinho") ou pelo botão "Gerar o mês". Nada é pago sozinho. Desativar o modelo para as próximas; nada é apagado.
//    O valor é o que a equipe informou (nenhum reajuste automático: índice e data-base dependem do contrato).
// Quem: financeiro.ver (ver) e financeiro.editar (fazer), só pessoas (HUMAN_ONLY); funcionário restrito às suas
// unidades só vê/age nas dele (fora = 404). O Lion não faz nada daqui.
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { can, requirePerm, PermissionError } from './core/permissions.js';
import { scopeOf, unitInScope, recordUnitFor } from './core/escopo.js';
import * as fin from './financeiro.js';
import { payEntry } from './caixa.js';

migration('114_fin_rotinas', (d) => {
  d.exec(`CREATE TABLE IF NOT EXISTS fin_recurring (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    audience TEXT NOT NULL,                    -- cliente (a receber) | fornecedor (a pagar)
    doc TEXT NOT NULL, name TEXT,
    description TEXT NOT NULL, ref TEXT, plate TEXT, unit_id INTEGER,
    amount_cents INTEGER NOT NULL,
    due_day INTEGER NOT NULL,                  -- 1..31 (mês menor: último dia do mês)
    start_month TEXT NOT NULL,                 -- AAAA-MM
    end_month TEXT,                            -- AAAA-MM (inclusive) ou NULL = sem fim
    auto INTEGER NOT NULL DEFAULT 0,           -- 1 = gerar sozinho lead_days antes do vencimento
    lead_days INTEGER NOT NULL DEFAULT 10,
    visible INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_by INTEGER, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fin_recurring_company ON fin_recurring(company_id, active);`);
});

const now = () => Math.floor(Date.now() / 1000);
const fail = (code, msg, status = 400) => Object.assign(new Error(msg), { code, status });
const notFound = (msg = 'Não encontrado') => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const who = (u) => ({ type: 'user', id: u?.id ?? null });
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function human(actor, perm) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Só pessoas da equipe fazem isto no Financeiro. O Lion não faz.');
  requirePerm(actor, perm);
  return actor.user;
}
const editor = (actor) => human(actor, 'financeiro.editar');
const viewer = (actor) => human(actor, 'financeiro.ver');

/** AAAA-MM-DD a partir de DD/MM/AAAA ou AAAA-MM-DD (ou null). */
function dateOf(v, label) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let iso = s;
  const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (br) iso = `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
  if (!DATE_RE.test(iso) || Number.isNaN(Date.parse(`${iso}T12:00:00Z`)) || new Date(`${iso}T12:00:00Z`).toISOString().slice(0, 10) !== iso) throw fail('DATA_INVALIDA', `${label}: data inválida`);
  return iso;
}

// ========================================================================== 1) BAIXA PARCIAL
/**
 * Recebe (ou paga) só parte de uma cobrança em aberto: a original fica paga com o valor recebido e o saldo vira uma
 * cobrança nova. b = { paid, paid_at?, method?, account_id?, category_id?, saldo_due? }.
 */
export function partialPay(cid, actor, entryId, b = {}) {
  const u = editor(actor);
  const sc = scopeOf(actor, cid);
  let e;
  try { e = fin.getEntry(cid, entryId); } catch { throw notFound('Lançamento não encontrado'); }
  if (!fin.entryInScope(cid, sc, e)) throw notFound('Lançamento não encontrado');
  if (e.status !== 'aberto') throw fail('SITUACAO', 'Só lançamento em aberto recebe baixa parcial', 409);
  // 122: também a cobrança que já existia e ganhou fatura (ou que já tem recibo parcial da fatura)
  let temFatura = e.received_cents > 0;
  try { temFatura ||= !!db.prepare("SELECT 1 FROM invoices WHERE company_id = ? AND fin_entry_id = ? AND status <> 'cancelada'").get(cid, e.id); } catch { /* sem o módulo de faturamento */ }
  if (e.source === 'faturamento' || temFatura) throw fail('E_DE_FATURA', 'Cobrança de fatura: registre o recebimento parcial na própria fatura (🧾 Faturamento)', 409);
  if (e.source === 'acordo') throw fail('E_DE_ACORDO', 'Parcela de acordo: receba a parcela inteira ou registre a quebra do acordo (🤝 Acordos)', 409);
  const paid = fin.cents(b.paid, 'Valor recebido');
  if (!(paid > 0)) throw fail('VALOR_INVALIDO', 'Informe o valor recebido');
  if (paid >= e.amount_cents) throw fail('NAO_E_PARCIAL', `O valor (${brl(paid)}) não é menor que o da cobrança (${brl(e.amount_cents)}): use a baixa normal`);
  const paidAt = dateOf(b.paid_at, 'Data do pagamento') || fin.today();
  const saldoDue = dateOf(b.saldo_due, 'Vencimento do saldo') || e.due_date || null;
  const saldo = e.amount_cents - paid;
  const quem = e.audience === 'cliente' ? 'Recebido' : 'Pago';
  let out;
  db.transaction(() => {
    const n = db.prepare("SELECT COUNT(*) FROM fin_entries WHERE company_id = ? AND source = 'saldo' AND source_ref LIKE ?").pluck().get(cid, `${e.id}:%`) + 1;
    const novo = fin.createEntry(cid, actor, {
      audience: e.audience, doc: e.doc, name: e.name || undefined, description: `Saldo de: ${e.description}`.slice(0, 200), ref: e.ref || undefined,
      plate: e.plate || undefined, amount: (saldo / 100).toFixed(2), due_date: saldoDue || undefined, visible: e.visible ? 1 : 0,
      notes: `Saldo da cobrança #${e.id} (${quem.toLowerCase()} ${brl(paid)} de ${brl(e.amount_cents)} em ${paidAt}).`,
      source: 'saldo', source_ref: `${e.id}:${n}`, ...(e.unit_id != null ? { unit_id: e.unit_id } : {}),
    });
    // a original passa a valer o que foi recebido (direto no banco: é a própria baixa, não uma edição de valor)
    db.prepare("UPDATE fin_entries SET amount_cents = ?, notes = TRIM(COALESCE(notes, '') || ?), updated_at = ? WHERE id = ? AND company_id = ? AND status = 'aberto'")
      .run(paid, `\n${quem} parcial: ${brl(paid)} de ${brl(e.amount_cents)} em ${paidAt}; saldo de ${brl(saldo)} na cobrança #${novo.id}.`, now(), e.id, cid);
    const pay = { paid_at: paidAt, paid: (paid / 100).toFixed(2), ...(b.method ? { method: b.method } : {}) };
    if (b.account_id) payEntry(cid, actor, e.id, { ...pay, account_id: b.account_id, category_id: b.category_id });
    else fin.updateEntry(cid, actor, e.id, { status: 'pago', ...pay });
    audit(cid, who(u), 'financeiro.baixa_parcial', 'fin_entry', e.id, { original_cents: e.amount_cents, pago_cents: paid, saldo_cents: saldo, saldo_id: novo.id, conta: b.account_id || null });
    out = { entry: fin.getEntry(cid, e.id), saldo: fin.getEntry(cid, novo.id) };
  })();
  return out;
}

// ========================================================================== 2) RECORRENTES
const recRow = (cid, id) => db.prepare('SELECT * FROM fin_recurring WHERE id = ? AND company_id = ?').get(Number(id), cid);
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Vencimento do modelo no mês AAAA-MM. */
export function dueOf(rec, month) {
  const [y, m] = month.split('-').map(Number);
  const d = Math.min(Number(rec.due_day), lastDay(y, m));
  return `${month}-${String(d).padStart(2, '0')}`;
}
const addMonths = (month, k) => { const [y, m] = month.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + k, 1)); return t.toISOString().slice(0, 7); };
const inRange = (rec, month) => month >= rec.start_month && (!rec.end_month || month <= rec.end_month);
const generatedRef = (rec, month) => `${rec.id}:${month}`;
const generatedEntry = (cid, rec, month) => db.prepare("SELECT id, status, amount_cents, due_date FROM fin_entries WHERE company_id = ? AND source = 'recorrente' AND source_ref = ?").get(cid, generatedRef(rec, month));

function recView(cid, r) {
  const t = fin.today();
  const month = t.slice(0, 7);
  let next = null;
  for (let k = 0; k <= 24 && !next; k++) {
    const mm = addMonths(month, k);
    if (r.end_month && mm > r.end_month) break;
    if (inRange(r, mm) && !generatedEntry(cid, r, mm)) next = { month: mm, due_date: dueOf(r, mm) };
  }
  const gen = db.prepare("SELECT id, source_ref, status, amount_cents, due_date FROM fin_entries WHERE company_id = ? AND source = 'recorrente' AND source_ref LIKE ? ORDER BY due_date DESC LIMIT 6").all(cid, `${r.id}:%`);
  return { ...r, audience_label: fin.AUDIENCES[r.audience] || r.audience, next: r.active ? next : null, recent: gen };
}

function cleanRec(cid, actor, b, cur = null) {
  const out = {};
  if (!cur || b.audience !== undefined) out.audience = b.audience === 'fornecedor' ? 'fornecedor' : 'cliente';
  if (!cur || b.doc !== undefined) {
    const doc = fin.docOf(b.doc);
    if (!doc) throw fail('DOC_INVALIDO', 'Informe um CPF ou CNPJ válido');
    out.doc = doc;
  }
  if (!cur || b.description !== undefined) { out.description = txt(b.description, 200); if (!out.description) throw fail('SEM_DESCRICAO', 'Descreva (ex.: "Aluguel do pátio", "Locação mensal — 3 carros")'); }
  if (!cur || b.amount !== undefined) { out.amount_cents = fin.cents(b.amount, 'Valor'); if (!(out.amount_cents > 0)) throw fail('VALOR_INVALIDO', 'Informe o valor'); }
  if (!cur || b.due_day !== undefined) { const d = Number(b.due_day); if (!(Number.isInteger(d) && d >= 1 && d <= 31)) throw fail('DIA_INVALIDO', 'Dia do vencimento: de 1 a 31'); out.due_day = d; }
  if (!cur || b.start_month !== undefined) { const m = String(b.start_month || '').trim(); if (!MONTH_RE.test(m)) throw fail('MES_INVALIDO', 'Mês de início: AAAA-MM'); out.start_month = m; }
  if (b.end_month !== undefined) { const m = String(b.end_month || '').trim(); if (m && !MONTH_RE.test(m)) throw fail('MES_INVALIDO', 'Mês de fim: AAAA-MM'); out.end_month = m || null; }
  if (b.name !== undefined) out.name = txt(b.name, 160);
  if (b.ref !== undefined) out.ref = txt(b.ref, 80);
  if (b.plate !== undefined) out.plate = txt(String(b.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), 10);
  if (b.notes !== undefined) out.notes = txt(b.notes, 1000);
  for (const k of ['auto', 'visible', 'active']) if (b[k] !== undefined) out[k] = b[k] === true || b[k] === 1 || b[k] === '1' || b[k] === 'on' || b[k] === 'true' ? 1 : 0;
  if (b.lead_days !== undefined) { const n = Number(b.lead_days); if (!(Number.isInteger(n) && n >= 0 && n <= 60)) throw fail('ANTECEDENCIA_INVALIDA', 'Antecedência: de 0 a 60 dias'); out.lead_days = n; }
  if (b.unit_id !== undefined || (!cur && scopeOf(actor, cid))) {
    const unit = recordUnitFor(cid, actor, b.unit_id === undefined ? '' : b.unit_id, { creating: !cur, label: 'o lançamento recorrente' });
    if (unit !== undefined) out.unit_id = unit;
  }
  const start = out.start_month ?? cur?.start_month;
  const end = out.end_month !== undefined ? out.end_month : cur?.end_month;
  if (end && start && end < start) throw fail('MES_INVALIDO', 'O mês de fim é antes do início');
  const aud = out.audience ?? cur?.audience; const doc = out.doc ?? cur?.doc;
  if (aud === 'fornecedor' && doc && doc.length !== 14 && !fin.whoIs(cid, 'fornecedor', doc)) throw fail('DOC_INVALIDO', 'Fornecedor: informe o CNPJ');
  return out;
}
function recFor(cid, actor, id) {
  const r = recRow(cid, id);
  if (!r || !unitInScope(scopeOf(actor, cid), r.unit_id)) throw notFound('Lançamento recorrente não encontrado');
  return r;
}

export function listRecurring(cid, actor, { all = '' } = {}) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  const rows = db.prepare(`SELECT * FROM fin_recurring WHERE company_id = ? ${all ? '' : 'AND active = 1'} ORDER BY active DESC, audience, description`).all(cid);
  return { list: rows.filter((r) => unitInScope(sc, r.unit_id)).map((r) => recView(cid, r)), can_edit: can(actor, 'financeiro.editar') };
}
export function createRecurring(cid, actor, b = {}) {
  const u = editor(actor);
  const v = cleanRec(cid, actor, b);
  const t = now();
  const row = { company_id: cid, auto: 0, lead_days: 10, visible: 1, active: 1, ...v, created_by: u.id, created_at: t, updated_by: u.id, updated_at: t };
  const cols = Object.keys(row);
  const id = Number(db.prepare(`INSERT INTO fin_recurring (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
  audit(cid, who(u), 'financeiro.recorrente_criado', 'fin_recurring', id, { audience: row.audience, valor_cents: row.amount_cents, dia: row.due_day, inicio: row.start_month, fim: row.end_month ?? null, auto: row.auto });
  return recView(cid, recRow(cid, id));
}
export function updateRecurring(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = recFor(cid, actor, id);
  const v = cleanRec(cid, actor, b, cur);
  const keys = Object.keys(v).filter((k) => v[k] !== cur[k]);
  if (keys.length) db.prepare(`UPDATE fin_recurring SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`).run(...keys.map((k) => v[k]), u.id, now(), cur.id);
  audit(cid, who(u), 'financeiro.recorrente_alterado', 'fin_recurring', cur.id, { antes: Object.fromEntries(keys.map((k) => [k, cur[k]])), depois: Object.fromEntries(keys.map((k) => [k, v[k]])) });
  return recView(cid, recRow(cid, cur.id));
}

/** Cria a cobrança do mês (se ainda não existe). Devolve o lançamento criado ou null. actor = pessoa ou { type: 'system' }. */
function generateOne(cid, actor, rec, month) {
  if (!inRange(rec, month) || generatedEntry(cid, rec, month)) return null;
  const due = dueOf(rec, month);
  const [y, m] = month.split('-');
  try {
    return fin.createEntry(cid, actor, {
      audience: rec.audience, doc: rec.doc, name: rec.name || undefined, description: `${rec.description} — ${m}/${y}`.slice(0, 200), ref: rec.ref || undefined,
      plate: rec.plate || undefined, amount: (rec.amount_cents / 100).toFixed(2), due_date: due, visible: rec.visible ? 1 : 0,
      notes: `Gerado do lançamento recorrente #${rec.id}.`, source: 'recorrente', source_ref: generatedRef(rec, month), ...(rec.unit_id != null ? { unit_id: rec.unit_id } : {}),
    });
  } catch (err) {
    if (/UNIQUE/i.test(String(err.message))) return null; // gerado no meio do caminho por outra chamada
    throw err;
  }
}

/** Botão "Gerar o mês": gera o mês informado (padrão: o mês corrente) de um modelo ou de todos os ativos no escopo. */
export function generateRecurring(cid, actor, { month = '', id = '' } = {}) {
  const u = editor(actor);
  const mm = String(month || fin.today().slice(0, 7));
  if (!MONTH_RE.test(mm)) throw fail('MES_INVALIDO', 'Mês: AAAA-MM');
  const sc = scopeOf(actor, cid);
  const recs = id ? [recFor(cid, actor, id)] : db.prepare('SELECT * FROM fin_recurring WHERE company_id = ? AND active = 1').all(cid).filter((r) => unitInScope(sc, r.unit_id));
  const created = [];
  db.transaction(() => { for (const r of recs) { if (!r.active) continue; const e = generateOne(cid, actor, r, mm); if (e) created.push(e); } })();
  audit(cid, who(u), 'financeiro.recorrente_gerado', 'fin_recurring', id || null, { mes: mm, criados: created.length });
  return { month: mm, created: created.length, list: created };
}

/**
 * Geração automática (modelos com "gerar sozinho"): cria a cobrança do mês quando faltam lead_days ou menos para o
 * vencimento (e a do mês seguinte, se já estiver dentro da antecedência). Idempotente. day = AAAA-MM-DD (testes).
 */
export function runRecurring(day = fin.today()) {
  let n = 0;
  const recs = db.prepare('SELECT * FROM fin_recurring WHERE active = 1 AND auto = 1').all();
  const sys = { type: 'system' };
  for (const r of recs) {
    for (const mm of [day.slice(0, 7), addMonths(day.slice(0, 7), 1)]) {
      if (!inRange(r, mm)) continue;
      const due = dueOf(r, mm);
      const diff = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`)) / 86400000);
      if (diff > r.lead_days) continue;
      try {
        const e = db.transaction(() => generateOne(r.company_id, sys, r, mm))();
        if (e) { n++; audit(r.company_id, { type: 'system', id: null }, 'financeiro.recorrente_gerado_auto', 'fin_recurring', r.id, { mes: mm, lancamento: e.id }); }
      } catch (err) { console.error(`Financeiro (recorrente #${r.id}):`, err.message); }
    }
  }
  return n;
}
let timer = null;
/** Liga a geração automática (de hora em hora). Chamado pelo servidor; não roda nos testes que não chamam. */
export function startRecurring() {
  if (timer) return;
  timer = setInterval(() => { try { runRecurring(); } catch (err) { console.error('Financeiro (recorrentes):', err.message); } }, 60 * 60 * 1000);
  timer.unref?.();
  setTimeout(() => { try { runRecurring(); } catch (err) { console.error('Financeiro (recorrentes):', err.message); } }, 60 * 1000).unref?.();
}
