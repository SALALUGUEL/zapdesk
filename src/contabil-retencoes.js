// ---------------------------------------------------------------------------
// SAL ACCOUNTING rodada 2 (migração 110_contabil_retencoes) — RASCUNHO do lançamento contábil das RETENÇÕES na fonte
// das notas de serviços tomados (Fiscal › Retenções, src/fiscal-retencoes.js) na Contabilidade (src/contabilidade.js).
//  - Só gera RASCUNHO, por ação de uma pessoa (contabil.lancar + fiscal.ver); quem lança é a pessoa, na Contabilidade.
//    Uma nota gera no máximo um rascunho válido (acc_wh_postings): rascunho descartado ou lançamento estornado libera
//    gerar de novo. Mês fechado do CNPJ tomador = pendência.
//  - SEM CONTAR EM DOBRO. A despesa do serviço e a conta do fornecedor já entram pela geração do Financeiro (fin_entries
//    a pagar: D despesa / C Fornecedores pelo VALOR DO LANÇAMENTO). O rascunho das retenções só completa o que falta,
//    conforme o valor com que o pagamento ao prestador foi lançado no Financeiro (nota ligada ao pagamento):
//      • lançado pelo BRUTO  → "reclassifica": D Fornecedores / C <tributo> retido a recolher (o fornecedor fica só
//        com o líquido; a despesa já está inteira, nada muda no resultado);
//      • lançado pelo LÍQUIDO → "complementa": D despesa de serviços tomados / C <tributo> retido a recolher (completa a
//        despesa até o bruto, porque a parte retida não passou pelo Financeiro).
//    Nota sem pagamento ligado (ou com valor que não bate com o bruto nem com o líquido): a PESSOA escolhe o modo na
//    hora — o sistema não adivinha. Quando a guia da retenção for paga pelo Caixa/Financeiro, a categoria dessa saída
//    deve apontar, no de-para, para a conta do tributo retido a recolher (passivo), e não para despesa: senão a
//    despesa conta duas vezes (aviso na tela e em docs/CONTABILIDADE.md).
//  - Contas: uma conta de PASSIVO por tributo retido e uma conta de despesa/custo de serviços tomados, escolhidas pela
//    empresa (Contabilidade › 🧾 Retenções); a de Fornecedores é a do de-para ("fornecedores"). Nada pré-preenchido.
// Permissões só humanas (HUMAN_ONLY): contabil.ver/lancar e fiscal.ver. O Lion não vê nem gera.
// Documentação: docs/CONTABILIDADE.md › "🧾 Retenções dos serviços tomados".
// ---------------------------------------------------------------------------
import express from 'express';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError, fmtDoc } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { createEntry, isClosed, code as entryCode, brl } from './contabilidade.js';
import { WH_TRIBUTOS } from './fiscal-retencoes.js';

migration('110_contabil_retencoes', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS acc_wh_accounts (
    company_id INTEGER NOT NULL,
    key TEXT NOT NULL,                          -- ret:<tributo> (passivo a recolher) | despesa_servicos
    account_id INTEGER,
    updated_by INTEGER, updated_at INTEGER NOT NULL,
    PRIMARY KEY (company_id, key)
  );
  CREATE TABLE IF NOT EXISTS acc_wh_postings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    note_id INTEGER NOT NULL,                   -- fiscal_service_notes
    acc_entry_id INTEGER NOT NULL,              -- rascunho criado na Contabilidade
    mode TEXT NOT NULL,                         -- reclassifica | complementa
    amount_cents INTEGER NOT NULL,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_acc_wh_postings ON acc_wh_postings(company_id, note_id);`);
});

export const MODES = {
  reclassifica: 'Pagamento lançado pelo BRUTO no Financeiro: D Fornecedores / C retido a recolher',
  complementa: 'Pagamento lançado pelo LÍQUIDO no Financeiro: D despesa de serviços tomados / C retido a recolher',
};
export const ACCOUNT_KEYS = {
  despesa_servicos: 'Despesa/custo de serviços tomados (só no modo "complementa")',
  ...Object.fromEntries(Object.entries(WH_TRIBUTOS).map(([k, v]) => [`ret:${k}`, `${v} retido a recolher (passivo)`])),
};
export const AVISO = 'Rascunho para conferir com o contador. Para não contar em dobro: a guia da retenção paga pelo Caixa/Financeiro deve ter, no de-para, a categoria apontando para a conta do tributo retido a recolher (passivo), não para despesa.';

const now = () => Math.floor(Date.now() / 1000);
const fail = (c, msg, status = 400) => Object.assign(new ValidationError(c, msg), { status });
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const who = (u) => ({ type: 'user', id: u.id });
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam a Contabilidade. O Lion não vê nem lança.');
  return actor.user;
}
function viewer(actor) {
  const u = human(actor);
  if (!['contabil.ver', 'contabil.lancar', 'contabil.fechar'].some((p) => can(actor, p))) throw new PermissionError('Sem permissão: ver a Contabilidade');
  requirePerm(actor, 'fiscal.ver', 'Sem permissão: ver as notas de serviços tomados (precisa de "Fiscal: ver")');
  return u;
}
function launcher(actor) {
  const u = viewer(actor);
  requirePerm(actor, 'contabil.lancar', 'Sem permissão: gerar rascunhos na Contabilidade (precisa de "Contabilidade: lançar")');
  return u;
}

// ========================================================================== CONTAS
function accountsMap(cid) {
  const m = {};
  for (const r of db.prepare(`SELECT w.key, a.id, a.code, a.name, a.type, a.analytic, a.active FROM acc_wh_accounts w JOIN acc_accounts a ON a.id = w.account_id
    WHERE w.company_id = ? AND w.account_id IS NOT NULL`).all(cid)) if (r.analytic && r.active) m[r.key] = r;
  const f = db.prepare(`SELECT a.id, a.code, a.name, a.type, a.analytic, a.active FROM acc_mappings m JOIN acc_accounts a ON a.id = m.account_id WHERE m.company_id = ? AND m.key = 'fornecedores'`).get(cid);
  if (f && f.analytic && f.active) m.fornecedores = f;
  return m;
}
export function listWhAccounts(cid, actor) {
  viewer(actor);
  const m = accountsMap(cid);
  const lab = (a) => (a ? `${a.code} ${a.name}` : null);
  return {
    list: Object.entries(ACCOUNT_KEYS).map(([key, label]) => ({ key, label, account_id: m[key]?.id || null, account_label: lab(m[key]) })),
    fornecedores: m.fornecedores ? { account_id: m.fornecedores.id, account_label: lab(m.fornecedores) } : null,
    modes: MODES, aviso: AVISO, can_post: can(actor, 'contabil.lancar'),
  };
}
export function setWhAccount(cid, actor, b = {}) {
  const u = launcher(actor);
  const key = String(b.key || '');
  if (!Object.hasOwn(ACCOUNT_KEYS, key)) throw fail('REGRA_INVALIDA', 'Conta de retenção inválida');
  let accountId = null;
  if (b.account_id !== '' && b.account_id != null) {
    const a = db.prepare('SELECT * FROM acc_accounts WHERE id = ? AND company_id = ?').get(Number(b.account_id), cid);
    if (!a) throw fail('CONTA_NAO_ENCONTRADA', 'Conta contábil não encontrada', 404);
    if (!a.analytic) throw fail('CONTA_SINTETICA', 'Escolha uma conta analítica');
    if (!a.active) throw fail('CONTA_INATIVA', 'A conta está inativa');
    if (key.startsWith('ret:') && a.type !== 'passivo') throw fail('TIPO_CONTA', 'O tributo retido a recolher é uma obrigação: escolha uma conta do PASSIVO');
    if (key === 'despesa_servicos' && !['despesa', 'custo'].includes(a.type)) throw fail('TIPO_CONTA', 'Escolha uma conta de despesa ou custo');
    accountId = a.id;
  }
  db.prepare(`INSERT INTO acc_wh_accounts (company_id, key, account_id, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(company_id, key) DO UPDATE SET account_id = excluded.account_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).run(cid, key, accountId, u.id, now());
  audit(cid, who(u), 'contabil.retencao_conta', 'acc_wh_accounts', null, { regra: key, conta: accountId });
  return listWhAccounts(cid, actor);
}

// ========================================================================== PROPOSTAS
const validPosting = (cid, noteId) => db.prepare(`SELECT p.*, e.number, e.status AS entry_status FROM acc_wh_postings p JOIN acc_entries e ON e.id = p.acc_entry_id
  WHERE p.company_id = ? AND p.note_id = ? AND e.status IN ('rascunho','lancado') AND e.reversed_at IS NULL ORDER BY p.id DESC LIMIT 1`).get(cid, noteId);

/** Modo automático pelo pagamento ligado no Financeiro: bruto → reclassifica; líquido → complementa; senão null. */
export function autoMode(note, fin) {
  if (!fin || fin.status === 'cancelado') return null;
  if (fin.amount_cents === note.gross_cents && note.gross_cents !== note.net_cents) return 'reclassifica';
  if (fin.amount_cents === note.net_cents) return 'complementa';
  return null;
}
/** Partidas do rascunho (puro): um crédito por tributo retido e um débito pela soma, conforme o modo. */
export function whLines(withholdings, mode, accounts) {
  const credits = withholdings.map((w) => ({ account_id: accounts[`ret:${w.tributo}`]?.id, credit_cents: w.amount_cents, debit_cents: 0, memo: `${WH_TRIBUTOS[w.tributo] || w.tributo} retido` }));
  const total = credits.reduce((s, l) => s + l.credit_cents, 0);
  const debitAcc = mode === 'reclassifica' ? accounts.fornecedores : accounts.despesa_servicos;
  return { total, lines: [{ account_id: debitAcc?.id, debit_cents: total, credit_cents: 0, memo: mode === 'reclassifica' ? 'Parte retida sai do saldo do fornecedor' : 'Parte retida da despesa (não passou pelo Financeiro)' }, ...credits] };
}

function proposals(cid, { period = '', entity_id = '', modes = {} } = {}) {
  if (!MONTH_RE.test(String(period))) throw fail('PERIODO_INVALIDO', 'Escolha o mês (AAAA-MM)');
  const acc = accountsMap(cid);
  const notes = db.prepare(`SELECT n.*, e.razao, e.fantasia, e.cnpj FROM fiscal_service_notes n JOIN legal_entities e ON e.id = n.entity_id
    WHERE n.company_id = ? AND substr(n.issue_date, 1, 7) = ? AND n.withheld_cents > 0 ${entity_id ? 'AND n.entity_id = ?' : ''} ORDER BY n.issue_date, n.id`)
    .all(cid, period, ...(entity_id ? [Number(entity_id)] : []));
  const out = []; const pend = []; const done = []; const div = [];
  for (const n of notes) {
    const base = { note_id: n.id, number: n.number, supplier_name: n.supplier_name, supplier_doc: fmtDoc(n.supplier_doc), entity_id: n.entity_id, entity_name: `${n.fantasia || n.razao} · ${fmtDoc(n.cnpj)}`,
      date: n.issue_date, gross_cents: n.gross_cents, withheld_cents: n.withheld_cents, net_cents: n.net_cents };
    const posted = validPosting(cid, n.id);
    if (n.status === 'cancelada') {
      if (posted) div.push({ ...base, entry_id: posted.acc_entry_id, entry_code: entryCode(posted.number), entry_status: posted.entry_status, reason: 'A nota foi cancelada no Fiscal', action: posted.entry_status === 'rascunho' ? 'Descarte o rascunho' : 'Estorne o lançamento' });
      continue;
    }
    if (posted) { done.push({ ...base, entry_id: posted.acc_entry_id, entry_code: entryCode(posted.number), entry_status: posted.entry_status, mode: posted.mode }); continue; }
    const fin = n.fin_entry_id ? db.prepare('SELECT id, amount_cents, status FROM fin_entries WHERE id = ? AND company_id = ?').get(n.fin_entry_id, cid) : null;
    const auto = autoMode(n, fin);
    const chosen = modes?.[n.id] || modes?.[String(n.id)];
    if (chosen && !MODES[chosen]) throw fail('MODO_INVALIDO', 'Modo inválido');
    const mode = chosen || auto;
    const info = { ...base, fin_entry_id: fin?.id || null, fin_amount_cents: fin?.amount_cents ?? null, auto_mode: auto, mode };
    if (!mode) { pend.push({ ...info, reason: fin ? 'O pagamento ligado no Financeiro não bate com o bruto nem com o líquido: escolha o modo' : 'Nota sem pagamento ligado no Financeiro: escolha o modo (como o pagamento ao prestador foi lançado)' }); continue; }
    const wh = db.prepare("SELECT tributo, amount_cents FROM fiscal_service_note_wh WHERE note_id = ? AND status = 'retido' AND amount_cents > 0 ORDER BY id").all(n.id);
    const { total, lines } = whLines(wh, mode, acc);
    const missing = [...(mode === 'reclassifica' && !acc.fornecedores ? ['Fornecedores a pagar (de-para "fornecedores")'] : []), ...(mode === 'complementa' && !acc.despesa_servicos ? [ACCOUNT_KEYS.despesa_servicos] : []),
      ...[...new Set(wh.map((w) => w.tributo))].filter((t) => !acc[`ret:${t}`]).map((t) => ACCOUNT_KEYS[`ret:${t}`])];
    if (missing.length) { pend.push({ ...info, reason: `Sem conta: ${missing.join('; ')}` }); continue; }
    if (isClosed(cid, n.entity_id, n.issue_date)) { pend.push({ ...info, reason: 'Mês fechado para este CNPJ' }); continue; }
    if (total !== n.withheld_cents) { pend.push({ ...info, reason: 'O total das retenções não bate com o retido da nota: confira no Fiscal' }); continue; }
    out.push({ ...info, total_cents: total, lines: lines.map((l) => { const a = Object.values(acc).find((x) => x.id === l.account_id); return { ...l, account_code: a?.code, account_name: a?.name }; }) });
  }
  return { out, pend, done, div };
}

/** Prévia (sem gravar): o que vira rascunho, o que já foi gerado, pendências e divergências do mês. */
export function whPreview(cid, actor, b = {}) {
  viewer(actor);
  const r = proposals(cid, b);
  return { period: b.period, proposals: r.out, pending: r.pend, generated: r.done, divergences: r.div, modes: MODES, aviso: AVISO };
}

/** Gera os RASCUNHOS (contabil.lancar). note_ids opcional (só essas); modes = {note_id: modo} para as sem modo automático. */
export function whGenerate(cid, actor, b = {}) {
  const u = launcher(actor);
  const only = Array.isArray(b.note_ids) && b.note_ids.length ? new Set(b.note_ids.map(Number)) : null;
  const ids = [];
  db.transaction(() => {
    const r = proposals(cid, b);
    for (const p of r.out) {
      if (only && !only.has(p.note_id)) continue;
      if (validPosting(cid, p.note_id)) continue;
      const e = createEntry(cid, actor, {
        entity_id: p.entity_id, date: p.date, doc_ref: `NFS ${p.number}`.slice(0, 80),
        history: `Retenções na fonte — nota ${p.number} de ${p.supplier_name} (bruto ${brl(p.gross_cents)}, retido ${brl(p.total_cents)})`.slice(0, 300),
        lines: p.lines.map((l) => ({ account_id: l.account_id, debit_cents: l.debit_cents, credit_cents: l.credit_cents, memo: l.memo })),
      });
      db.prepare('INSERT INTO acc_wh_postings (company_id, note_id, acc_entry_id, mode, amount_cents, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(cid, p.note_id, e.id, p.mode, p.total_cents, u.id, now());
      ids.push(e.id);
    }
  })();
  audit(cid, who(u), 'contabil.retencoes_rascunhos', 'acc_entry', ids[0] || null, { periodo: b.period, criados: ids.length });
  return { created: ids.length, ids, ...whPreview(cid, actor, b) };
}

// ========================================================================== API (/api/contabil/retencoes)
export function contabilRetencoesRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Contabilidade/retenções:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const b = (req) => req.body || {};
  r.get('/contas', auth, wrap((req) => listWhAccounts(cid(req), actor(req))));
  r.put('/contas', auth, wrap((req) => setWhAccount(cid(req), actor(req), b(req))));
  r.get('/previa', auth, wrap((req) => whPreview(cid(req), actor(req), { period: String(req.query.period || ''), entity_id: String(req.query.entity_id || '') })));
  r.post('/gerar', auth, wrap((req) => whGenerate(cid(req), actor(req), b(req))));
  return r;
}
