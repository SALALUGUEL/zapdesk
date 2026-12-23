import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import { db } from './db.js';
import { migration } from './core/migrate.js';
import { audit, companyOf } from './core/tenancy.js';
import { ValidationError, isoDate } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { readXlsx } from './core/xlsx.js';
import { entityById, listEntities } from './empresas.js';
import { getEntry, updateEntry, METHODS, today as finToday, entryInScope, openCents, OPEN_SQL } from './financeiro.js';
import { scopeOf, unitInScope, unitClause, recordUnitFor, selectableUnits } from './core/escopo.js'; // 072: restrito às suas unidades

// ---------------------------------------------------------------------------
// Financeiro: contas, caixa e fluxo projetado (Missão M08).
//  - CONTAS (fin_accounts): conta corrente, poupança, caixa (dinheiro), aplicação e cartão, de
//    cada CNPJ do grupo (opcional). Saldo = saldo inicial + soma das movimentações.
//  - MOVIMENTAÇÕES (fin_movements): entradas (+) e saídas (−) em uma conta, com categoria
//    gerencial e centro de custo. Nada é apagado: "estornar" cria a movimentação inversa e
//    marca a original como estornada (as duas ficam, auditadas). Transferência entre contas
//    cria duas movimentações ligadas pelo mesmo transfer_group.
//  - CATEGORIAS (fin_categories): plano gerencial de receitas e despesas, com categoria-mãe.
//  - BAIXA COM CONTA: dar baixa em uma cobrança/pagamento do Financeiro escolhendo a conta
//    cria a movimentação na mesma transação.
//  - EXTRATO E CONCILIAÇÃO: importação de extrato OFX ou CSV/XLSX (sem duplicar: FITID por
//    conta), sugestões por valor exato e data ±3 dias contra movimentações não conciliadas e
//    contra cobranças/pagamentos em aberto; a pessoa confirma ou ignora.
//  - FLUXO DE CAIXA PROJETADO: saldo atual + cobranças e pagamentos em aberto por vencimento.
// Integração com banco (API, busca automática do extrato, Pix/boleto) depende da pendência
// P-05 e NÃO é simulada aqui. Só pessoas com financeiro.ver / financeiro.editar; o Lion nunca.
// UNIDADE (072): a conta pode ter unidade (fin_accounts.unit_id). Funcionário "restrito às suas unidades"
// só vê e movimenta as contas das suas unidades (e as movimentações e o extrato delas); conta sem unidade
// não aparece para ele. Quem não é restrito vê tudo, como antes. Regra em src/core/escopo.js.
// Documentação: docs/CAIXA.md
// ---------------------------------------------------------------------------

migration('046_caixa', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fin_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    entity_id INTEGER,                         -- CNPJ do grupo dono da conta (opcional)
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'conta_corrente', -- conta_corrente | poupanca | caixa | aplicacao | cartao
    bank TEXT, agency TEXT, number TEXT,       -- texto livre (não são segredos)
    opening_balance_cents INTEGER NOT NULL DEFAULT 0,
    opening_date TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fin_accounts ON fin_accounts(company_id, active);
  CREATE TABLE IF NOT EXISTS fin_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    kind TEXT NOT NULL,                        -- receita | despesa
    name TEXT NOT NULL,
    parent_id INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fin_categories ON fin_categories(company_id, kind, active);
  CREATE TABLE IF NOT EXISTS fin_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL REFERENCES fin_accounts(id),
    date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,             -- com sinal: + entrada, − saída
    description TEXT NOT NULL,
    category_id INTEGER, cost_center TEXT,
    kind TEXT NOT NULL DEFAULT 'manual',       -- manual | transferencia | baixa | conciliacao | estorno
    fin_entry_id INTEGER,                      -- cobrança/pagamento do Financeiro baixado por esta conta
    transfer_group TEXT,                       -- as duas pernas de uma transferência
    reversal_of INTEGER,                       -- estorno: id da movimentação estornada
    reversed_at INTEGER, reversed_by INTEGER, reversal_reason TEXT,
    reconciled INTEGER NOT NULL DEFAULT 0, statement_line_id INTEGER,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fin_mov_account ON fin_movements(account_id, date);
  CREATE INDEX IF NOT EXISTS idx_fin_mov_company ON fin_movements(company_id, date);
  CREATE INDEX IF NOT EXISTS idx_fin_mov_entry ON fin_movements(fin_entry_id);
  CREATE TABLE IF NOT EXISTS fin_statement_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    file_name TEXT, format TEXT NOT NULL,
    lines INTEGER NOT NULL DEFAULT 0, new_lines INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fin_statement_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    import_id INTEGER,
    fitid TEXT NOT NULL,
    date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',   -- pendente | conciliado | ignorado
    movement_id INTEGER,
    decided_by INTEGER, decided_at INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (account_id, fitid)
  );
  CREATE INDEX IF NOT EXISTS idx_fin_stmt ON fin_statement_lines(company_id, account_id, status, date);`);
});

export const ACCOUNT_TYPES = { conta_corrente: 'Conta corrente', poupanca: 'Poupança', caixa: 'Caixa (dinheiro)', aplicacao: 'Aplicação', cartao: 'Cartão' };
export const CATEGORY_KINDS = { receita: 'Receita', despesa: 'Despesa' };
export const MOVEMENT_KINDS = { manual: 'Lançamento', transferencia: 'Transferência', baixa: 'Baixa de cobrança/pagamento', conciliacao: 'Do extrato', estorno: 'Estorno' };
// 103 (src/fin-despesas.js): adiantamentos e reembolsos da equipe
Object.assign(MOVEMENT_KINDS, { adiantamento: 'Adiantamento à equipe', reembolso: 'Reembolso à equipe', devolucao_adiantamento: 'Devolução de adiantamento' });
/** 103: chamados dentro da transação da baixa com conta (payEntry): (cid, user, entry, movementId, paidCents). Ex.: rateio da fatura do cartão. */
export const afterPayHooks = [];
export const LINE_STATUS = { pendente: 'Pendente', conciliado: 'Conciliado', ignorado: 'Ignorado' };
export const MATCH_DAYS = 3;
export const HORIZONS = [30, 60, 90, 180];
export const GRANULARITIES = { dia: 'Diário', semana: 'Semanal', mes: 'Mensal' };

/** Plano de categorias gerencial inicial (locadora de veículos). Subcategorias: [nome, [filhas]]. */
export const DEFAULT_CATEGORIES = {
  receita: [['Locação', ['Diárias e mensalidades', 'Franquia e avarias', 'Taxas e adicionais']], ['Multas repassadas'], ['Venda de veículos'], ['Rendimentos de aplicação'], ['Outras receitas']],
  despesa: [['Manutenção', ['Peças', 'Mão de obra', 'Pneus', 'Lavagem']], ['Combustível'], ['Seguro'], ['IPVA/Licenciamento'], ['Multas de trânsito'], ['Folha', ['Salários', 'Encargos', 'Benefícios']],
    ['Impostos'], ['Aluguel'], ['Marketing'], ['Tarifas bancárias'], ['Juros'], ['Compra de veículos'], ['Financiamento de veículos'], ['Outras despesas']],
};

const MAX_FILE = 5 * 1024 * 1024;
const now = () => Math.floor(Date.now() / 1000);
const today = () => finToday();
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'on' || v === 'true';
const sum = (l, f = (x) => x) => l.reduce((s, x) => s + f(x), 0);
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

// ---------- permissões ----------
function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários acessam contas e caixa. O Lion não movimenta nem concilia dinheiro.');
  return actor.user;
}
function viewer(actor) { const u = human(actor); requirePerm(actor, 'financeiro.ver', 'Sem permissão: ver o financeiro (contas, caixa e fluxo)'); return u; }
function editor(actor) { const u = human(actor); requirePerm(actor, 'financeiro.editar', 'Sem permissão: lançar, importar extrato e conciliar no financeiro'); return u; }
const who = (u) => ({ type: 'user', id: u.id });

// ---------- valores e datas ----------
/** Valor em centavos, aceitando "1.234,56", "1234.56", "-50,00", "R$ 10". signed=false recusa negativos. */
export function parseCents(v, { signed = false, label = 'Valor' } = {}) {
  if (v === '' || v == null) return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || (!signed && v < 0)) throw fail('VALOR_INVALIDO', `${label} inválido`);
    return Math.round(v * 100);
  }
  let s = String(v).trim().replace(/[R$\s]/g, '');
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/[dD]$/.test(s)) { neg = true; s = s.slice(0, -1); } else if (/[cC]$/.test(s)) s = s.slice(0, -1);
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  let n;
  if (s.includes(',')) n = Number(s.replace(/\./g, '').replace(',', '.'));
  else if ((s.match(/\./g) || []).length > 1) n = Number(s.replace(/\./g, ''));
  else n = Number(s);
  if (!s || !Number.isFinite(n)) throw fail('VALOR_INVALIDO', `${label} inválido`);
  if (neg) n = -n;
  if (!signed && n < 0) throw fail('VALOR_INVALIDO', `${label} inválido`);
  return Math.round(n * 100);
}
function excelDate(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  const n = Number(s);
  if (Number.isFinite(n) && n > 20000 && n < 80000) return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
  const m = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(s);
  if (m) return isoDate(`${m[1]}/${m[2]}/20${m[3]}`);
  const c = /^(\d{4})(\d{2})(\d{2})/.exec(s);
  if (c && !s.includes('-')) return isoDate(`${c[1]}-${c[2]}-${c[3]}`);
  return isoDate(s.slice(0, 10));
}
function dateField(v, label, required = false) {
  if (v === undefined || v === null || v === '') {
    if (required) throw fail('DATA_INVALIDA', `Informe a ${label.toLowerCase()}`);
    return null;
  }
  const d = excelDate(v);
  if (!d) throw fail('DATA_INVALIDA', `${label}: data inválida (use DD/MM/AAAA)`);
  return d;
}

// ---------- categorias ----------
/** Garante o plano de categorias inicial da empresa (só na primeira vez). */
export function ensureCategories(cid) {
  if (db.prepare('SELECT 1 FROM fin_categories WHERE company_id = ? LIMIT 1').get(cid)) return;
  const ins = db.prepare('INSERT INTO fin_categories (company_id, kind, name, parent_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');
  const t = now();
  db.transaction(() => {
    for (const [kind, list] of Object.entries(DEFAULT_CATEGORIES)) {
      for (const [name, children = []] of list) {
        const pid = Number(ins.run(cid, kind, name, null, t, t).lastInsertRowid);
        for (const c of children) ins.run(cid, kind, c, pid, t, t);
      }
    }
  })();
}
function categoryRow(cid, id) {
  const c = db.prepare('SELECT * FROM fin_categories WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Categoria não encontrada');
  return c;
}
export function listCategories(cid, actor, { all = false } = {}) {
  viewer(actor);
  ensureCategories(cid);
  const list = db.prepare(`SELECT * FROM fin_categories WHERE company_id = ? ${all ? '' : 'AND active = 1'} ORDER BY kind DESC, name`).all(cid);
  const byId = new Map(list.map((c) => [c.id, c]));
  const out = [];
  for (const kind of ['receita', 'despesa']) {
    for (const p of list.filter((c) => c.kind === kind && !c.parent_id)) {
      out.push({ ...p, label: p.name, kind_label: CATEGORY_KINDS[kind] });
      for (const ch of list.filter((c) => c.parent_id === p.id)) out.push({ ...ch, label: `${p.name} › ${ch.name}`, kind_label: CATEGORY_KINDS[kind] });
    }
    // filhas cuja mãe está inativa (com all=false) continuam aparecendo
    for (const ch of list.filter((c) => c.kind === kind && c.parent_id && !byId.has(c.parent_id))) out.push({ ...ch, label: ch.name, kind_label: CATEGORY_KINDS[kind] });
  }
  return out;
}
function cleanCategory(cid, b, cur = null) {
  const out = {};
  if (b.name !== undefined || !cur) { out.name = txt(b.name, 80); if (!out.name) throw fail('SEM_NOME', 'Dê um nome à categoria'); }
  if (b.kind !== undefined || !cur) { if (!CATEGORY_KINDS[b.kind]) throw fail('TIPO_INVALIDO', 'Escolha receita ou despesa'); out.kind = b.kind; }
  if (b.parent_id !== undefined) {
    if (b.parent_id === '' || b.parent_id == null) out.parent_id = null;
    else {
      const p = categoryRow(cid, b.parent_id);
      if (p.parent_id) throw fail('CATEGORIA_MAE', 'A categoria-mãe não pode ser uma subcategoria');
      if (cur && p.id === cur.id) throw fail('CATEGORIA_MAE', 'A categoria não pode ser mãe dela mesma');
      if (p.kind !== (out.kind || cur?.kind)) throw fail('CATEGORIA_MAE', 'A categoria-mãe deve ser do mesmo tipo (receita ou despesa)');
      out.parent_id = p.id;
    }
  }
  if (b.active !== undefined) out.active = truthy(b.active) ? 1 : 0;
  return out;
}
export function createCategory(cid, actor, b = {}) {
  const u = editor(actor);
  ensureCategories(cid);
  const v = cleanCategory(cid, b);
  const t = now();
  const id = Number(db.prepare('INSERT INTO fin_categories (company_id, kind, name, parent_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
    .run(cid, v.kind, v.name, v.parent_id ?? null, t, t).lastInsertRowid);
  audit(cid, who(u), 'caixa.categoria_criada', 'fin_category', id, { kind: v.kind, name: v.name });
  return categoryRow(cid, id);
}
export function updateCategory(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = categoryRow(cid, id);
  const v = cleanCategory(cid, b, cur);
  if (v.kind && v.kind !== cur.kind && db.prepare('SELECT 1 FROM fin_categories WHERE parent_id = ? LIMIT 1').get(cur.id)) throw fail('TIPO_INVALIDO', 'Esta categoria tem subcategorias: não dá para trocar o tipo');
  const keys = Object.keys(v);
  if (keys.length) db.prepare(`UPDATE fin_categories SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), cur.id);
  audit(cid, who(u), 'caixa.categoria_alterada', 'fin_category', cur.id, { campos: keys });
  return categoryRow(cid, cur.id);
}
function categoryId(cid, v) {
  if (v === undefined || v === null || v === '') return null;
  return categoryRow(cid, v).id;
}

// ---------- contas ----------
export function accountRow(cid, id, scope = null) {
  const a = db.prepare('SELECT * FROM fin_accounts WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!a || !unitInScope(scope, a.unit_id)) throw notFound('Conta não encontrada');
  return a;
}
/** Saldo da conta: saldo inicial + movimentações até a data (inclusive). Sem data: todas. */
export function balanceOf(accountId, upTo = null) {
  const a = db.prepare('SELECT opening_balance_cents FROM fin_accounts WHERE id = ?').get(accountId);
  if (!a) return 0;
  const m = upTo
    ? db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM fin_movements WHERE account_id = ? AND date <= ?').get(accountId, upTo).s
    : db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM fin_movements WHERE account_id = ?').get(accountId).s;
  return a.opening_balance_cents + m;
}
function accountView(a, t = today()) {
  const e = a.entity_id ? db.prepare('SELECT razao, fantasia, cnpj FROM legal_entities WHERE id = ?').get(a.entity_id) : null;
  const pend = db.prepare("SELECT COUNT(*) AS n FROM fin_statement_lines WHERE account_id = ? AND status = 'pendente'").get(a.id).n;
  return {
    ...a, type_label: ACCOUNT_TYPES[a.type] || a.type,
    unit_name: a.unit_id ? db.prepare('SELECT name FROM units WHERE id = ?').pluck().get(a.unit_id) ?? null : null,
    entity_name: e ? (e.fantasia || e.razao) : null, entity_cnpj: e?.cnpj || null,
    balance_cents: balanceOf(a.id, t), balance_all_cents: balanceOf(a.id), extrato_pendente: pend,
  };
}
export function listAccounts(cid, actor, { all = false } = {}) {
  viewer(actor);
  const uc = unitClause(scopeOf(actor, cid), 'unit_id');
  return db.prepare(`SELECT * FROM fin_accounts WHERE company_id = ? ${all ? '' : 'AND active = 1'}${uc.sql} ORDER BY active DESC, name`).all(cid, ...uc.args).map((a) => accountView(a));
}
export function accountDetail(cid, actor, id) { viewer(actor); return accountView(accountRow(cid, id, scopeOf(actor, cid))); }

function cleanAccount(cid, b, cur = null) {
  const out = {};
  if (b.name !== undefined || !cur) { out.name = txt(b.name, 80); if (!out.name) throw fail('SEM_NOME', 'Dê um nome à conta (ex.: "Banco do Brasil — movimento", "Caixa da loja")'); }
  if (b.type !== undefined || !cur) { const ty = b.type || 'conta_corrente'; if (!ACCOUNT_TYPES[ty]) throw fail('TIPO_INVALIDO', 'Tipo de conta inválido'); out.type = ty; }
  for (const k of ['bank', 'agency', 'number']) if (b[k] !== undefined) out[k] = txt(b[k], 60);
  if (b.notes !== undefined) out.notes = txt(b.notes, 500);
  if (b.entity_id !== undefined) out.entity_id = b.entity_id === '' || b.entity_id == null ? null : entityById(cid, b.entity_id).id;
  if (b.opening_balance !== undefined || !cur) out.opening_balance_cents = parseCents(b.opening_balance ?? 0, { signed: true, label: 'Saldo inicial' }) ?? 0;
  if (b.opening_date !== undefined || !cur) out.opening_date = dateField(b.opening_date, 'Data do saldo inicial') || today();
  if (b.active !== undefined) out.active = truthy(b.active) ? 1 : 0;
  return out;
}
export function createAccount(cid, actor, b = {}) {
  const u = editor(actor);
  const v = cleanAccount(cid, b);
  const unit = recordUnitFor(cid, actor, b.unit_id, { creating: true, label: 'a conta' });
  const t = now();
  const vals = { company_id: cid, entity_id: v.entity_id ?? null, name: v.name, type: v.type, bank: v.bank ?? null, agency: v.agency ?? null, number: v.number ?? null,
    opening_balance_cents: v.opening_balance_cents, opening_date: v.opening_date, active: 1, notes: v.notes ?? null, created_by: u.id, created_at: t, updated_at: t,
    ...(unit != null ? { unit_id: unit } : {}) };
  const cols = Object.keys(vals);
  const id = Number(db.prepare(`INSERT INTO fin_accounts (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(vals)).lastInsertRowid);
  audit(cid, who(u), 'caixa.conta_criada', 'fin_account', id, { name: v.name, type: v.type, saldo_inicial_cents: v.opening_balance_cents, data: v.opening_date, entity_id: vals.entity_id, ...(unit != null ? { unidade: unit } : {}) });
  return accountView(accountRow(cid, id));
}
export function updateAccount(cid, actor, id, b = {}) {
  const u = editor(actor);
  const cur = accountRow(cid, id, scopeOf(actor, cid));
  const v = cleanAccount(cid, b, cur);
  const unit = recordUnitFor(cid, actor, b.unit_id, { label: 'a conta' });
  if (unit !== undefined && unit !== (cur.unit_id ?? null)) v.unit_id = unit;
  const keys = Object.keys(v);
  if (keys.length) db.prepare(`UPDATE fin_accounts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), cur.id);
  const detail = { campos: keys };
  if ('opening_balance_cents' in v && v.opening_balance_cents !== cur.opening_balance_cents) Object.assign(detail, { saldo_inicial_antes: cur.opening_balance_cents, saldo_inicial_depois: v.opening_balance_cents });
  if ('unit_id' in v) Object.assign(detail, { unidade_antes: cur.unit_id ?? null, unidade: v.unit_id });
  audit(cid, who(u), 'caixa.conta_alterada', 'fin_account', cur.id, detail);
  return accountView(accountRow(cid, cur.id));
}

// ---------- movimentações ----------
const accountUnit = (accountId) => db.prepare('SELECT unit_id FROM fin_accounts WHERE id = ?').pluck().get(accountId);
function movementRow(cid, id, scope = null) {
  const m = db.prepare('SELECT * FROM fin_movements WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!m || (scope && !unitInScope(scope, accountUnit(m.account_id)))) throw notFound('Movimentação não encontrada');
  return m;
}
function movementView(m) {
  const c = m.category_id ? db.prepare('SELECT f.name, f.kind, p.name AS parent FROM fin_categories f LEFT JOIN fin_categories p ON p.id = f.parent_id WHERE f.id = ?').get(m.category_id) : null;
  const other = m.transfer_group ? db.prepare('SELECT a.name FROM fin_movements x JOIN fin_accounts a ON a.id = x.account_id WHERE x.transfer_group = ? AND x.id <> ? AND x.kind = ? LIMIT 1').get(m.transfer_group, m.id, 'transferencia') : null;
  return {
    ...m, kind_label: MOVEMENT_KINDS[m.kind] || m.kind,
    category_label: c ? (c.parent ? `${c.parent} › ${c.name}` : c.name) : null,
    transfer_account: other?.name || null,
    estornado: !!m.reversed_at, can_reverse: !m.reversed_at && m.kind !== 'estorno',
  };
}
/** Insere uma movimentação (chamar já com permissão checada; dentro de transação quando fizer parte de algo maior). */
export function insertMovement(cid, u, { account, date, amount_cents, description, category_id = null, cost_center = null, kind = 'manual', fin_entry_id = null, transfer_group = null, reversal_of = null, reconciled = 0, statement_line_id = null }) {
  if (!account.active && kind !== 'estorno') throw fail('CONTA_INATIVA', `A conta "${account.name}" está inativa`);
  if (!Number.isInteger(amount_cents) || amount_cents === 0) throw fail('VALOR_INVALIDO', 'Informe o valor');
  return Number(db.prepare(`INSERT INTO fin_movements (company_id, account_id, date, amount_cents, description, category_id, cost_center, kind, fin_entry_id, transfer_group, reversal_of, reconciled, statement_line_id, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(cid, account.id, date, amount_cents, description, category_id, cost_center, kind, fin_entry_id, transfer_group, reversal_of, reconciled, statement_line_id, u.id, now()).lastInsertRowid);
}
function directionAmount(b) {
  const v = parseCents(b.amount, { label: 'Valor' });
  if (!v) throw fail('VALOR_INVALIDO', 'Informe o valor');
  if (b.direction === 'entrada') return v;
  if (b.direction === 'saida') return -v;
  throw fail('DIRECAO_INVALIDA', 'Escolha entrada ou saída');
}

export function listMovements(cid, actor, f = {}) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  const where = ['m.company_id = ?']; const args = [cid];
  if (f.account_id) { where.push('m.account_id = ?'); args.push(accountRow(cid, f.account_id, sc).id); }
  const from = f.from ? dateField(f.from, 'Data inicial') : null; const to = f.to ? dateField(f.to, 'Data final') : null;
  if (from) { where.push('m.date >= ?'); args.push(from); }
  if (to) { where.push('m.date <= ?'); args.push(to); }
  if (f.category_id) { where.push('(m.category_id = ? OR m.category_id IN (SELECT id FROM fin_categories WHERE parent_id = ?))'); args.push(Number(f.category_id), Number(f.category_id)); }
  if (f.reconciled === '0' || f.reconciled === '1') { where.push('m.reconciled = ?'); args.push(Number(f.reconciled)); }
  if (f.q) { where.push('(m.description LIKE ? OR m.cost_center LIKE ?)'); args.push(`%${f.q}%`, `%${f.q}%`); }
  const uc = unitClause(sc, 'a.unit_id');
  const list = db.prepare(`SELECT m.*, a.name AS account_name FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id WHERE ${where.join(' AND ')}${uc.sql}
    ORDER BY m.date DESC, m.id DESC LIMIT 1000`).all(...args, ...uc.args).map(movementView);
  // 212: os totais do extrato são de TODAS as movimentações do filtro — antes somavam só as 1.000 que a tela mostra
  // (entradas e saídas "fechavam" errado num período grande, sem aviso). `total` deixa a tela dizer "mostrando X de Y".
  const t = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN m.amount_cents > 0 THEN m.amount_cents END), 0) AS e, COALESCE(SUM(CASE WHEN m.amount_cents < 0 THEN -m.amount_cents END), 0) AS s
    FROM fin_movements m JOIN fin_accounts a ON a.id = m.account_id WHERE ${where.join(' AND ')}${uc.sql}`).get(...args, ...uc.args);
  return { list, total: t.n, entradas_cents: t.e, saidas_cents: t.s };
}

/** Lançamento manual de caixa: direction entrada|saida, amount positivo. */
export function createMovement(cid, actor, b = {}) {
  const u = editor(actor);
  const account = accountRow(cid, b.account_id, scopeOf(actor, cid));
  const amount = directionAmount(b);
  const description = txt(b.description, 200);
  if (!description) throw fail('SEM_DESCRICAO', 'Descreva a movimentação');
  const date = dateField(b.date, 'Data') || today();
  const id = insertMovement(cid, u, { account, date, amount_cents: amount, description, category_id: categoryId(cid, b.category_id), cost_center: txt(b.cost_center, 80) });
  audit(cid, who(u), 'caixa.movimentacao', 'fin_movement', id, { account_id: account.id, valor_cents: amount, data: date });
  return movementView(movementRow(cid, id));
}

/** Corrige só descrição, categoria e centro de custo. Valor, data e conta: estornar e lançar de novo. */
export function updateMovement(cid, actor, id, b = {}) {
  const u = editor(actor);
  const m = movementRow(cid, id, scopeOf(actor, cid));
  const set = {};
  if (b.description !== undefined) { set.description = txt(b.description, 200); if (!set.description) throw fail('SEM_DESCRICAO', 'Descreva a movimentação'); }
  if (b.category_id !== undefined) set.category_id = categoryId(cid, b.category_id);
  if (b.cost_center !== undefined) set.cost_center = txt(b.cost_center, 80);
  if (b.amount !== undefined || b.date !== undefined || b.account_id !== undefined) throw fail('NAO_EDITAVEL', 'Valor, data e conta não se alteram: estorne e lance de novo (fica tudo registrado)');
  const keys = Object.keys(set);
  if (keys.length) db.prepare(`UPDATE fin_movements SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), m.id);
  audit(cid, who(u), 'caixa.movimentacao_alterada', 'fin_movement', m.id, { campos: keys });
  return movementView(movementRow(cid, m.id));
}

/** Transferência entre contas da empresa: duas movimentações ligadas (saída na origem, entrada no destino). */
export function transfer(cid, actor, b = {}) {
  const u = editor(actor);
  const sc = scopeOf(actor, cid);
  const from = accountRow(cid, b.from_account_id, sc);
  const to = accountRow(cid, b.to_account_id, sc);
  if (from.id === to.id) throw fail('MESMA_CONTA', 'Escolha contas diferentes para a transferência');
  const amount = parseCents(b.amount, { label: 'Valor' });
  if (!amount) throw fail('VALOR_INVALIDO', 'Informe o valor');
  const date = dateField(b.date, 'Data') || today();
  const desc = txt(b.description, 160) || 'Transferência entre contas';
  const group = crypto.randomBytes(8).toString('hex');
  let ids;
  db.transaction(() => {
    ids = [
      insertMovement(cid, u, { account: from, date, amount_cents: -amount, description: `${desc} → ${to.name}`, kind: 'transferencia', transfer_group: group }),
      insertMovement(cid, u, { account: to, date, amount_cents: amount, description: `${desc} ← ${from.name}`, kind: 'transferencia', transfer_group: group }),
    ];
    audit(cid, who(u), 'caixa.transferencia', 'fin_movement', ids[0], { de: from.id, para: to.id, valor_cents: amount, data: date, grupo: group });
  })();
  return { transfer_group: group, movements: ids.map((i) => movementView(movementRow(cid, i))) };
}

/**
 * Estorno: cria a movimentação inversa (mesma conta, valor com sinal trocado) e marca a original
 * como estornada. Nada é apagado. Transferência: estorna as duas pernas. Se a movimentação era a
 * baixa de uma cobrança/pagamento do Financeiro, a cobrança volta a ficar em aberto.
 */
export function reverseMovement(cid, actor, id, b = {}) {
  const u = editor(actor);
  const sc = scopeOf(actor, cid);
  const m = movementRow(cid, id, sc);
  if (m.kind === 'estorno') throw fail('JA_ESTORNO', 'Esta movimentação já é um estorno');
  if (m.reversed_at) throw fail('JA_ESTORNADA', 'Esta movimentação já foi estornada');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 4) throw fail('MOTIVO', 'Informe o motivo do estorno');
  const date = dateField(b.date, 'Data do estorno') || today();
  const legs = m.transfer_group ? db.prepare("SELECT * FROM fin_movements WHERE transfer_group = ? AND company_id = ? AND kind = 'transferencia' AND reversed_at IS NULL").all(m.transfer_group, cid) : [m];
  const out = [];
  let reopened = null;
  db.transaction(() => {
    for (const leg of legs) {
      const account = accountRow(cid, leg.account_id, sc); // transferência: as duas contas precisam estar no escopo
      const rid = insertMovement(cid, u, { account, date, amount_cents: -leg.amount_cents, description: `Estorno: ${leg.description}`.slice(0, 200), category_id: leg.category_id, cost_center: leg.cost_center, kind: 'estorno', transfer_group: leg.transfer_group, reversal_of: leg.id });
      db.prepare('UPDATE fin_movements SET reversed_at = ?, reversed_by = ?, reversal_reason = ? WHERE id = ?').run(now(), u.id, reason, leg.id);
      // linha de extrato conciliada com a movimentação estornada volta a ficar pendente
      if (leg.statement_line_id) db.prepare("UPDATE fin_statement_lines SET status = 'pendente', movement_id = NULL, decided_by = ?, decided_at = ? WHERE id = ? AND movement_id = ?").run(u.id, now(), leg.statement_line_id, leg.id);
      if (leg.fin_entry_id) {
        const e = db.prepare('SELECT status FROM fin_entries WHERE id = ? AND company_id = ?').get(leg.fin_entry_id, cid);
        if (e?.status === 'pago') { updateEntry(cid, actor, leg.fin_entry_id, { status: 'aberto' }); reopened = leg.fin_entry_id; }
      }
      audit(cid, who(u), 'caixa.estorno', 'fin_movement', leg.id, { estorno_id: rid, valor_cents: leg.amount_cents, motivo: reason, cobranca_reaberta: leg.fin_entry_id && reopened === leg.fin_entry_id ? leg.fin_entry_id : null });
      out.push(rid);
    }
  })();
  return { reversed: legs.map((l) => l.id), reversals: out.map((i) => movementView(movementRow(cid, i))), fin_entry_reopened: reopened };
}

// ---------- baixa de cobrança/pagamento com conta ----------
/**
 * Dá baixa em uma cobrança (cliente, entra +) ou pagamento (fornecedor, sai −) do Financeiro E cria a
 * movimentação na conta escolhida, na mesma transação. Sem conta, faz só a baixa (como antes).
 */
export function payEntry(cid, actor, entryId, b = {}) {
  const u = editor(actor);
  const sc = scopeOf(actor, cid);
  const e = getEntry(cid, entryId);
  if (!entryInScope(cid, sc, e)) throw notFound('Lançamento não encontrado');
  if (e.status !== 'aberto') throw fail('SITUACAO', e.status === 'pago' ? 'Este lançamento já está pago' : 'Lançamento cancelado não recebe baixa');
  const account = b.account_id ? accountRow(cid, b.account_id, sc) : null;
  const paidAt = dateField(b.paid_at, 'Data do pagamento') || today();
  const paid = b.paid !== undefined && b.paid !== '' ? parseCents(b.paid, { label: 'Valor pago' }) : openCents(e); // 122: saldo (recibo parcial da fatura)
  if (!paid) throw fail('VALOR_INVALIDO', 'Informe o valor pago');
  if (b.method && !METHODS[b.method]) throw fail('FORMA_INVALIDA', 'Forma de pagamento inválida');
  const category = categoryId(cid, b.category_id);
  let movementId = null;
  db.transaction(() => {
    updateEntry(cid, actor, e.id, { status: 'pago', paid_at: paidAt, paid: (paid / 100).toFixed(2), ...(b.method ? { method: b.method } : {}) });
    if (account) {
      const desc = `${e.audience === 'cliente' ? 'Recebimento' : 'Pagamento'}: ${e.description}${e.name ? ` · ${e.name}` : ''}`.slice(0, 200);
      movementId = insertMovement(cid, u, { account, date: paidAt, amount_cents: e.audience === 'cliente' ? paid : -paid, description: desc, category_id: category, cost_center: txt(b.cost_center, 80) || (e.plate || null), kind: b._kind || 'baixa', fin_entry_id: e.id, reconciled: b._line ? 1 : 0, statement_line_id: b._line || null });
      audit(cid, who(u), 'caixa.baixa_com_conta', 'fin_entry', e.id, { account_id: account.id, movement_id: movementId, valor_cents: paid, data: paidAt });
      for (const h of afterPayHooks) h(cid, u, e, movementId, paid); // 103
    }
  })();
  return { entry: getEntry(cid, e.id), movement: movementId ? movementView(movementRow(cid, movementId)) : null };
}

// ---------- extrato: leitura ----------
function decodeText(buf) {
  const head = buf.subarray(0, 400).toString('latin1');
  const utf = buf.toString('utf8');
  if (/CHARSET:\s*(1252|ISO-?8859)/i.test(head) || /encoding="(windows-1252|iso-8859-1)"/i.test(head)) return buf.toString('latin1');
  return utf.includes('�') ? buf.toString('latin1') : utf.replace(/^﻿/, '');
}
const unesc = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'");

/** Lê transações de um OFX (SGML 1.x ou XML 2.x): STMTTRN com DTPOSTED, TRNAMT, FITID, MEMO/NAME. */
export function parseOfx(input) {
  const text = Buffer.isBuffer(input) ? decodeText(input) : String(input || '');
  if (!/<OFX>/i.test(text) && !/<STMTTRN>/i.test(text)) throw fail('EXTRATO_INVALIDO', 'Este arquivo não parece um extrato OFX');
  const out = [];
  const re = /<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTRS>|$)/gi;
  let m;
  while ((m = re.exec(text))) {
    const block = m[1];
    const tag = (t) => { const x = new RegExp(`<${t}>([^<\\r\\n]*)`, 'i').exec(block); return x ? unesc(x[1].trim()) : null; };
    const dt = tag('DTPOSTED');
    const date = dt && /^\d{8}/.test(dt) ? isoDate(`${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}`) : null;
    let amount = null;
    try { amount = parseCents(tag('TRNAMT'), { signed: true }); } catch { amount = null; }
    if (!date || !amount) continue;
    const memo = tag('MEMO'); const name = tag('NAME');
    const description = [name, memo && memo !== name ? memo : null].filter(Boolean).join(' · ') || tag('TRNTYPE') || 'Lançamento do extrato';
    out.push({ date, amount_cents: amount, description: description.slice(0, 200), fitid: tag('FITID') || null, checknum: tag('CHECKNUM') || null });
  }
  return out;
}

/**
 * 209: o separador (; , ou tab) sai das 20 primeiras linhas com texto, não só da primeira. Relatório exportado costuma
 * trazer uma linha de cabeçalho antes dos títulos ("Relatório de clientes, emitido em …"): a vírgula dessa linha fazia o
 * arquivo inteiro, separado por ponto e vírgula, ser lido como uma coluna só. Vale o separador que aparece o MESMO número
 * de vezes em mais linhas (fora de aspas), pesado por esse número; empate → o da primeira linha, como antes.
 */
function separadorCsv(text) {
  const linhas = []; let ini = 0;
  while (linhas.length < 20 && ini < text.length) { let fim = text.indexOf('\n', ini); if (fim < 0) fim = text.length; const l = text.slice(ini, fim); if (l.trim()) linhas.push(l); ini = fim + 1; }
  const conta = (l, sep) => { let n = 0; let q = false; for (const ch of l) { if (ch === '"') q = !q; else if (!q && ch === sep) n++; } return n; };
  const cand = [';', ',', '\t'].map((sep, ordem) => {
    const porLinha = linhas.map((l) => conta(l, sep));
    const freq = new Map(); for (const n of porLinha) if (n) freq.set(n, (freq.get(n) || 0) + 1);
    let peso = 0; for (const [n, vezes] of freq) peso = Math.max(peso, n * vezes);
    return { sep, peso, primeira: porLinha[0] || 0, ordem };
  });
  cand.sort((a, b) => b.peso - a.peso || b.primeira - a.primeira || a.ordem - b.ordem);
  return cand[0].peso ? cand[0].sep : ';';
}
function parseCsv(text) {
  const sep = separadorCsv(text);
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const STMT_COLUMNS = {
  date: ['data', 'data lancamento', 'data do lancamento', 'data movimento', 'data mov', 'dt', 'data operacao', 'date'],
  description: ['descricao', 'historico', 'lancamento', 'memo', 'detalhe', 'detalhes', 'descricao do lancamento', 'complemento', 'description'],
  amount: ['valor', 'valor r', 'valor rs', 'montante', 'quantia', 'amount'],
  credit: ['credito', 'entrada', 'entradas', 'creditos', 'valor credito'],
  debit: ['debito', 'saida', 'saidas', 'debitos', 'valor debito'],
  id: ['id', 'fitid', 'identificador', 'documento', 'n documento', 'numero documento', 'num documento', 'nr documento'],
};
/** Lê extrato de planilha (CSV ou XLSX): data, descrição e valor (ou crédito/débito), com título das colunas. */
export function parseTable(rows) {
  let start = -1, map = {};
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const h = (rows[i] || []).map(norm);
    const mm = {};
    for (const [k, names] of Object.entries(STMT_COLUMNS)) { const idx = h.findIndex((x, j) => names.includes(x) && !Object.values(mm).includes(j)); if (idx >= 0) mm[k] = idx; }
    if (mm.date !== undefined && (mm.amount !== undefined || mm.credit !== undefined || mm.debit !== undefined)) { start = i + 1; map = mm; break; }
  }
  if (start < 0) throw fail('EXTRATO_INVALIDO', 'Não achei as colunas "Data" e "Valor" (ou "Crédito"/"Débito") no extrato. Use a primeira linha para o título das colunas.');
  const out = []; const skipped = [];
  rows.slice(start).forEach((r, i) => {
    const cell = (k) => (map[k] === undefined ? null : r?.[map[k]]);
    if (!r || r.every((c) => c == null || String(c).trim() === '')) return;
    const line = start + i + 1;
    let date, amount;
    try {
      date = excelDate(cell('date'));
      if (map.amount !== undefined) amount = parseCents(cell('amount'), { signed: true });
      else {
        const c = parseCents(cell('credit'), { signed: true }) || 0; const d = parseCents(cell('debit'), { signed: true }) || 0;
        amount = Math.abs(c) - Math.abs(d);
      }
    } catch { amount = null; }
    const desc = txt(cell('description'), 200);
    if (!date) { if (!/saldo/i.test(desc || '') && skipped.length < 30) skipped.push(`linha ${line}: data inválida`); return; }
    if (/^saldo\b|saldo anterior|saldo do dia|saldo final/i.test(norm(desc || ''))) return; // linhas de saldo não são lançamentos
    if (!amount) { if (skipped.length < 30) skipped.push(`linha ${line}: sem valor`); return; }
    out.push({ date, amount_cents: amount, description: desc || 'Lançamento do extrato', fitid: txt(cell('id'), 80) });
  });
  return { lines: out, skipped, columns: Object.keys(map) };
}

/** Detecta o formato pelo nome/conteúdo e devolve as linhas. */
export function parseStatement(buf, fileName = '') {
  if (!buf?.length) throw fail('SEM_ARQUIVO', 'Envie o extrato (OFX, CSV ou XLSX)');
  if (buf.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O extrato passa de 5 MB');
  const name = String(fileName).toLowerCase();
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  if (isZip || name.endsWith('.xlsx')) return { format: 'xlsx', ...parseTable(readXlsx(buf)) };
  const text = decodeText(buf);
  if (name.endsWith('.ofx') || /OFXHEADER|<OFX>/i.test(text.slice(0, 2000))) return { format: 'ofx', lines: parseOfx(text), skipped: [], columns: ['DTPOSTED', 'TRNAMT', 'FITID', 'MEMO/NAME'] };
  return { format: 'csv', ...parseTable(parseCsv(text)) };
}

// ---------- extrato: importação ----------
function lineKey(l, occurrence) {
  return `h:${crypto.createHash('sha256').update([l.date, l.amount_cents, norm(l.description), occurrence].join('|')).digest('hex').slice(0, 32)}`;
}
/**
 * Importa o extrato de uma conta. Idempotente: o FITID do OFX (ou, sem ele, um código feito de data,
 * valor, descrição e ordem da repetição no arquivo) é único por conta; importar de novo não duplica.
 */
export function importStatement(cid, actor, accountId, buf, { fileName = '', dryRun = false } = {}) {
  const u = editor(actor);
  const account = accountRow(cid, accountId, scopeOf(actor, cid));
  const parsed = parseStatement(buf, fileName);
  const seen = new Map();
  const items = parsed.lines.map((l) => {
    const base = `${l.date}|${l.amount_cents}|${norm(l.description)}`;
    const occ = (seen.get(base) || 0) + 1; seen.set(base, occ);
    return { ...l, fitid: l.fitid ? `f:${l.fitid}`.slice(0, 120) : lineKey(l, occ) };
  });
  const exists = db.prepare('SELECT 1 FROM fin_statement_lines WHERE account_id = ? AND fitid = ?');
  const fresh = items.filter((l) => !exists.get(account.id, l.fitid));
  const res = { formato: parsed.format, lidas: items.length, novas: fresh.length, repetidas: items.length - fresh.length, ignoradas: parsed.skipped, colunas: parsed.columns, import_id: null };
  if (dryRun || !items.length) return res;
  db.transaction(() => {
    const t = now();
    res.import_id = Number(db.prepare('INSERT INTO fin_statement_imports (company_id, account_id, file_name, format, lines, new_lines, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(cid, account.id, txt(fileName, 120), parsed.format, items.length, fresh.length, u.id, t).lastInsertRowid);
    const ins = db.prepare("INSERT OR IGNORE INTO fin_statement_lines (company_id, account_id, import_id, fitid, date, amount_cents, description, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pendente', ?)");
    for (const l of fresh) ins.run(cid, account.id, res.import_id, l.fitid, l.date, l.amount_cents, l.description, t);
    audit(cid, who(u), 'caixa.extrato_importado', 'fin_account', account.id, { import_id: res.import_id, formato: parsed.format, lidas: items.length, novas: fresh.length });
  })();
  return res;
}

function lineRow(cid, id, scope = null) {
  const l = db.prepare('SELECT * FROM fin_statement_lines WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!l || (scope && !unitInScope(scope, accountUnit(l.account_id)))) throw notFound('Linha do extrato não encontrada');
  return l;
}

/** Sugestões para uma linha: valor exato e data a até ±3 dias, contra movimentações não conciliadas e cobranças/pagamentos em aberto. */
function suggestionsFor(cid, l, scope = null) {
  const from = addDays(l.date, -MATCH_DAYS); const to = addDays(l.date, MATCH_DAYS);
  const movs = db.prepare(`SELECT * FROM fin_movements WHERE company_id = ? AND account_id = ? AND amount_cents = ? AND reconciled = 0 AND reversed_at IS NULL AND kind <> 'estorno'
    AND date BETWEEN ? AND ?`).all(cid, l.account_id, l.amount_cents, from, to)
    .map((m) => ({ type: 'movimento', id: m.id, date: m.date, amount_cents: m.amount_cents, description: m.description, days: Math.abs(daysBetween(l.date, m.date)) }));
  const audience = l.amount_cents > 0 ? 'cliente' : 'fornecedor';
  const entries = db.prepare(`SELECT * FROM fin_entries WHERE company_id = ? AND status = 'aberto' AND audience = ? AND ${OPEN_SQL()} = ? AND due_date BETWEEN ? AND ?`)
    .all(cid, audience, Math.abs(l.amount_cents), from, to)
    .filter((e) => entryInScope(cid, scope, e))
    .map((e) => ({ type: 'lancamento', id: e.id, date: e.due_date, amount_cents: l.amount_cents > 0 ? openCents(e) : -openCents(e), description: `${e.description}${e.name ? ` · ${e.name}` : ''}`, audience: e.audience, days: Math.abs(daysBetween(l.date, e.due_date)) }));
  return [...movs, ...entries].sort((a, b) => a.days - b.days || (a.type === 'movimento' ? -1 : 1)).slice(0, 8);
}

export function listStatement(cid, actor, f = {}) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  const where = ['l.company_id = ?']; const args = [cid];
  if (f.account_id) { where.push('l.account_id = ?'); args.push(accountRow(cid, f.account_id, sc).id); }
  const uc = unitClause(sc, 'a.unit_id');
  const st = f.status === undefined ? 'pendente' : String(f.status);
  if (st && LINE_STATUS[st]) { where.push('l.status = ?'); args.push(st); }
  const list = db.prepare(`SELECT l.*, a.name AS account_name FROM fin_statement_lines l JOIN fin_accounts a ON a.id = l.account_id WHERE ${where.join(' AND ')}${uc.sql}
    ORDER BY l.date DESC, l.id DESC LIMIT 500`).all(...args, ...uc.args)
    .map((l) => ({ ...l, status_label: LINE_STATUS[l.status], suggestions: l.status === 'pendente' ? suggestionsFor(cid, l, sc) : [] }));
  const counts = Object.fromEntries(Object.keys(LINE_STATUS).map((k) => [k, 0]));
  const countSql = sc
    ? `SELECT l.status, COUNT(*) AS n FROM fin_statement_lines l JOIN fin_accounts a ON a.id = l.account_id WHERE l.company_id = ? ${f.account_id ? 'AND l.account_id = ?' : ''}${uc.sql} GROUP BY l.status`
    : `SELECT status, COUNT(*) AS n FROM fin_statement_lines WHERE company_id = ? ${f.account_id ? 'AND account_id = ?' : ''} GROUP BY status`;
  for (const r of db.prepare(countSql).all(...(f.account_id ? [cid, Number(f.account_id)] : [cid]), ...(sc ? uc.args : []))) counts[r.status] = r.n;
  return { list, counts };
}

/**
 * Concilia uma linha do extrato (decisão humana). Uma das opções:
 *  - movement_id: a movimentação já lançada que corresponde à linha;
 *  - fin_entry_id: a cobrança/pagamento em aberto → dá baixa com a conta do extrato (cria a movimentação);
 *  - create: lança a movimentação a partir da própria linha (ex.: tarifa bancária), com categoria.
 */
export function reconcileLine(cid, actor, lineId, b = {}) {
  const u = editor(actor);
  const sc = scopeOf(actor, cid);
  const l = lineRow(cid, lineId, sc);
  if (l.status !== 'pendente') throw fail('SITUACAO', 'Esta linha do extrato já foi tratada');
  let movementId = null; let mode;
  db.transaction(() => {
    if (b.movement_id) {
      mode = 'movimento';
      const m = movementRow(cid, b.movement_id, sc);
      if (m.account_id !== l.account_id) throw fail('CONTA_DIFERENTE', 'A movimentação é de outra conta');
      if (m.reconciled) throw fail('JA_CONCILIADA', 'Esta movimentação já foi conciliada');
      if (m.reversed_at || m.kind === 'estorno') throw fail('ESTORNADA', 'Movimentação estornada não se concilia');
      if (m.amount_cents !== l.amount_cents) throw fail('VALOR_DIFERENTE', 'O valor da movimentação é diferente do extrato');
      db.prepare('UPDATE fin_movements SET reconciled = 1, statement_line_id = ? WHERE id = ?').run(l.id, m.id);
      movementId = m.id;
    } else if (b.fin_entry_id) {
      mode = 'lancamento';
      const e = getEntry(cid, b.fin_entry_id);
      const expected = e.audience === 'cliente' ? 1 : -1;
      if (Math.sign(l.amount_cents) !== expected) throw fail('SENTIDO_DIFERENTE', e.audience === 'cliente' ? 'Cobrança de cliente só concilia com entrada no extrato' : 'Pagamento a fornecedor só concilia com saída no extrato');
      const r = payEntry(cid, actor, e.id, { account_id: l.account_id, paid_at: l.date, paid: (Math.abs(l.amount_cents) / 100).toFixed(2), category_id: b.category_id, _kind: 'conciliacao', _line: l.id });
      movementId = r.movement.id;
    } else if (b.create || b.description !== undefined || b.category_id !== undefined) {
      mode = 'novo';
      const account = accountRow(cid, l.account_id);
      const c = typeof b.create === 'object' && b.create ? b.create : b;
      movementId = insertMovement(cid, u, { account, date: l.date, amount_cents: l.amount_cents, description: txt(c.description, 200) || l.description || 'Lançamento do extrato', category_id: categoryId(cid, c.category_id), cost_center: txt(c.cost_center, 80), kind: 'conciliacao', reconciled: 1, statement_line_id: l.id });
    } else throw fail('SEM_ESCOLHA', 'Escolha a movimentação, a cobrança/pagamento ou lance a partir da linha');
    db.prepare("UPDATE fin_statement_lines SET status = 'conciliado', movement_id = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(movementId, u.id, now(), l.id);
    audit(cid, who(u), 'caixa.conciliado', 'fin_statement_line', l.id, { modo: mode, movement_id: movementId, fin_entry_id: b.fin_entry_id ? Number(b.fin_entry_id) : null, valor_cents: l.amount_cents });
  })();
  return { line: lineRow(cid, l.id), movement: movementView(movementRow(cid, movementId)) };
}

export function ignoreLine(cid, actor, lineId, b = {}) {
  const u = editor(actor);
  const l = lineRow(cid, lineId, scopeOf(actor, cid));
  if (l.status !== 'pendente') throw fail('SITUACAO', 'Esta linha do extrato já foi tratada');
  db.prepare("UPDATE fin_statement_lines SET status = 'ignorado', decided_by = ?, decided_at = ? WHERE id = ?").run(u.id, now(), l.id);
  audit(cid, who(u), 'caixa.extrato_ignorado', 'fin_statement_line', l.id, { motivo: txt(b.reason, 200) });
  return lineRow(cid, l.id);
}

/** Desfaz a conciliação (ou o "ignorar"): a linha volta a pendente. A movimentação criada continua (estorne se preciso). */
export function undoLine(cid, actor, lineId) {
  const u = editor(actor);
  const l = lineRow(cid, lineId, scopeOf(actor, cid));
  if (l.status === 'pendente') throw fail('SITUACAO', 'Esta linha já está pendente');
  db.transaction(() => {
    if (l.movement_id) db.prepare('UPDATE fin_movements SET reconciled = 0, statement_line_id = NULL WHERE id = ? AND statement_line_id = ?').run(l.movement_id, l.id);
    db.prepare("UPDATE fin_statement_lines SET status = 'pendente', movement_id = NULL, decided_by = ?, decided_at = ? WHERE id = ?").run(u.id, now(), l.id);
    audit(cid, who(u), 'caixa.conciliacao_desfeita', 'fin_statement_line', l.id, { antes: l.status, movement_id: l.movement_id });
  })();
  return lineRow(cid, l.id);
}

// ---------- fluxo de caixa projetado ----------
export function scopeAccounts(cid, f) {
  let list = db.prepare('SELECT * FROM fin_accounts WHERE company_id = ? AND active = 1').all(cid);
  if (f.scope) list = list.filter((a) => unitInScope(f.scope, a.unit_id));
  if (f.account_id) { const a = accountRow(cid, f.account_id, f.scope || null); list = [a]; }
  if (f.entity_id) { const e = entityById(cid, f.entity_id); list = list.filter((a) => a.entity_id === e.id); }
  return list;
}
/** Cobranças/pagamentos em aberto no escopo. Com CNPJ escolhido: os da fatura daquele CNPJ e (sem_cnpj) os sem fatura. */
export function scopeEntries(cid, f) {
  let all = db.prepare(`SELECT id, audience, description, name, ${OPEN_SQL()} AS amount_cents, due_date FROM fin_entries WHERE company_id = ? AND status = 'aberto'`).all(cid); // 122: saldo
  if (f.scope) { // restrito: só as cobranças/pagamentos das suas unidades (072)
    const ok = new Set(db.prepare("SELECT * FROM fin_entries WHERE company_id = ? AND status = 'aberto'").all(cid).filter((e) => entryInScope(cid, f.scope, e)).map((e) => e.id));
    all = all.filter((e) => ok.has(e.id));
  }
  if (!f.entity_id) return all;
  const hasInv = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'invoices'").get();
  const linked = hasInv ? db.prepare('SELECT fin_entry_id, entity_id FROM invoices WHERE company_id = ? AND fin_entry_id IS NOT NULL').all(cid) : [];
  const ent = new Map(linked.map((x) => [x.fin_entry_id, x.entity_id]));
  const eid = Number(f.entity_id);
  return all.filter((e) => (ent.has(e.id) ? ent.get(e.id) === eid : f.sem_cnpj !== false));
}

export function bucketsFor(start, end, gran) {
  const out = [];
  let d = start;
  while (d <= end) {
    let e;
    if (gran === 'dia') e = d;
    else if (gran === 'semana') e = addDays(d, 6);
    else { const [y, m] = d.split('-').map(Number); e = addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1); }
    if (e > end) e = end;
    out.push({ start: d, end: e });
    d = addDays(e, 1);
  }
  return out;
}
const brDay = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/**
 * Projeção: saldo atual das contas (todas as ativas, uma conta ou as de um CNPJ) + cobranças a receber
 * (+) e pagamentos a fazer (−) em aberto pelo vencimento + movimentações com data futura. Vencidos
 * ficam à parte (incluir_vencidos=true os soma hoje). passado=N mostra o realizado dos últimos N dias.
 */
export function projection(cid, actor, f = {}) {
  viewer(actor);
  const sc = scopeOf(actor, cid);
  return computeProjection(cid, sc ? { ...f, scope: sc } : f);
}
function computeProjection(cid, f = {}) {
  const t = f.today || today();
  const days = HORIZONS.includes(Number(f.dias)) ? Number(f.dias) : 30;
  const gran = GRANULARITIES[f.granularidade] ? f.granularidade : (days > 90 ? 'mes' : days > 30 ? 'semana' : 'dia');
  const back = Math.max(0, Math.min(180, Number(f.passado) || 0));
  const includeOverdue = truthy(f.incluir_vencidos);
  const accounts = scopeAccounts(cid, f);
  const ids = accounts.map((a) => a.id);
  const ph = ids.map(() => '?').join(',') || 'NULL';
  const end = addDays(t, days);
  const balanceAt = (iso) => sum(accounts, (a) => a.opening_balance_cents) + (ids.length ? db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS s FROM fin_movements WHERE account_id IN (${ph}) AND date <= ?`).get(...ids, iso).s : 0);
  const saldoAtual = balanceAt(t);

  const entries = scopeEntries(cid, f);
  const signed = (e) => (e.audience === 'cliente' ? e.amount_cents : -e.amount_cents);
  const overdue = entries.filter((e) => !e.due_date || e.due_date < t);
  const upcoming = entries.filter((e) => e.due_date && e.due_date >= t && e.due_date <= end);
  const future = ids.length ? db.prepare(`SELECT date, amount_cents, description FROM fin_movements WHERE account_id IN (${ph}) AND date > ? AND date <= ?`).all(...ids, t, end) : [];

  // fluxo diário (para o menor saldo e a primeira data negativa)
  const daily = new Map();
  const add = (d, v) => { const x = daily.get(d) || { in: 0, out: 0 }; if (v >= 0) x.in += v; else x.out += -v; daily.set(d, x); };
  for (const e of upcoming) add(e.due_date, signed(e));
  for (const m of future) add(m.date, m.amount_cents);
  if (includeOverdue) for (const e of overdue) add(t, signed(e));
  let run = saldoAtual + (daily.has(t) ? daily.get(t).in - daily.get(t).out : 0);
  let min = { saldo_cents: run, data: t }; let firstNeg = run < 0 ? { data: t, saldo_cents: run } : null;
  for (let d = addDays(t, 1); d <= end; d = addDays(d, 1)) {
    const x = daily.get(d); if (x) run += x.in - x.out;
    if (run < min.saldo_cents) min = { saldo_cents: run, data: d };
    if (run < 0 && !firstNeg) firstNeg = { data: d, saldo_cents: run };
  }

  // períodos
  const series = [];
  if (back > 0) {
    for (const b of bucketsFor(addDays(t, -back), addDays(t, -1), gran)) {
      const r = ids.length ? db.prepare(`SELECT COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents END), 0) AS i, COALESCE(SUM(CASE WHEN amount_cents < 0 THEN -amount_cents END), 0) AS o
        FROM fin_movements WHERE account_id IN (${ph}) AND date BETWEEN ? AND ?`).get(...ids, b.start, b.end) : { i: 0, o: 0 };
      series.push({ ...b, realizado: true, entradas_cents: r.i, saidas_cents: r.o, saldo_final_cents: balanceAt(b.end) });
    }
  }
  let bal = saldoAtual;
  for (const b of bucketsFor(t, end, gran)) {
    let i = 0, o = 0;
    for (let d = b.start; d <= b.end; d = addDays(d, 1)) { const x = daily.get(d); if (x) { i += x.in; o += x.out; } }
    bal += i - o;
    series.push({ ...b, realizado: false, entradas_cents: i, saidas_cents: o, saldo_final_cents: bal });
  }
  for (const s of series) {
    s.label = gran === 'mes' ? `${MESES[Number(s.start.slice(5, 7)) - 1]}/${s.start.slice(2, 4)}` : gran === 'semana' ? `${brDay(s.start)}–${brDay(s.end)}` : brDay(s.start);
  }
  const rec = upcoming.filter((e) => e.audience === 'cliente'); const pag = upcoming.filter((e) => e.audience === 'fornecedor');
  const recV = overdue.filter((e) => e.audience === 'cliente'); const pagV = overdue.filter((e) => e.audience === 'fornecedor');
  return {
    hoje: t, ate: end, dias: days, granularidade: gran, passado: back, incluir_vencidos: includeOverdue,
    contas: accounts.map((a) => ({ id: a.id, name: a.name, balance_cents: balanceOf(a.id, t) })),
    resumo: {
      saldo_atual_cents: saldoAtual,
      a_receber_cents: sum(rec, (e) => e.amount_cents), a_receber: rec.length,
      a_pagar_cents: sum(pag, (e) => e.amount_cents), a_pagar: pag.length,
      futuras_cents: sum(future, (m) => m.amount_cents),
      vencidos_receber_cents: sum(recV, (e) => e.amount_cents), vencidos_receber: recV.length,
      vencidos_pagar_cents: sum(pagV, (e) => e.amount_cents), vencidos_pagar: pagV.length,
      saldo_final_cents: run,
      menor_saldo_cents: min.saldo_cents, menor_saldo_data: min.data,
      negativo: firstNeg ? { data: firstNeg.data, saldo_cents: firstNeg.saldo_cents } : null,
    },
    series,
    vencidos: overdue.sort((a, b) => String(a.due_date || '').localeCompare(String(b.due_date || ''))).slice(0, 200)
      .map((e) => ({ id: e.id, audience: e.audience, description: e.description, name: e.name, due_date: e.due_date, amount_cents: e.amount_cents, dias: e.due_date ? daysBetween(e.due_date, t) : null })),
    proximos: upcoming.sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 200)
      .map((e) => ({ id: e.id, audience: e.audience, description: e.description, name: e.name, due_date: e.due_date, amount_cents: e.amount_cents })),
  };
}

/** Resumo para o Painel do gestor (sem checagem de ator: quem chama já checou o painel).
 *  scope = unidades do restrito (null = todas, consultas iguais): contas, saldo, projeção e extrato só das contas dele (072). */
export function companySummary(cid, scope = null) {
  const p = computeProjection(cid, scope ? { dias: 30, scope } : { dias: 30 });
  const ua = unitClause(scope, 'unit_id');
  const n = db.prepare(`SELECT COUNT(*) AS n FROM fin_accounts WHERE company_id = ? AND active = 1${ua.sql}`).get(cid, ...ua.args).n;
  const ul = unitClause(scope, '(SELECT a.unit_id FROM fin_accounts a WHERE a.id = fin_statement_lines.account_id)');
  const pend = db.prepare(`SELECT COUNT(*) AS n FROM fin_statement_lines WHERE company_id = ? AND status = 'pendente'${ul.sql}`).get(cid, ...ul.args).n;
  return {
    contas: n, saldo_cents: p.resumo.saldo_atual_cents, extrato_pendente: pend,
    menor_saldo_30_cents: p.resumo.menor_saldo_cents, menor_saldo_30_data: p.resumo.menor_saldo_data, negativo_em: p.resumo.negativo?.data || null,
  };
}

export function meta(cid, actor) {
  viewer(actor);
  return {
    account_types: ACCOUNT_TYPES, category_kinds: CATEGORY_KINDS, movement_kinds: MOVEMENT_KINDS, line_status: LINE_STATUS, methods: METHODS,
    horizons: HORIZONS, granularities: GRANULARITIES, match_days: MATCH_DAYS,
    entities: listEntities(cid).map((e) => ({ id: e.id, razao: e.razao, fantasia: e.fantasia, cnpj: e.cnpj, is_default: e.is_default })),
    can_edit: can(actor, 'financeiro.editar'), today: today(),
    units: selectableUnits(cid, actor), restricted: !!scopeOf(actor, cid),
  };
}

// ---------- rotas ----------
export function caixaRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('Caixa:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 1 } });
  const q = (req) => req.query || {};
  const b = (req) => req.body || {};

  r.get('/meta', auth, wrap((req) => meta(cid(req), actor(req))));
  r.get('/contas', auth, wrap((req) => ({ list: listAccounts(cid(req), actor(req), { all: q(req).todas === '1' }) })));
  r.post('/contas', auth, wrap((req) => createAccount(cid(req), actor(req), b(req))));
  r.get('/contas/:id', auth, wrap((req) => accountDetail(cid(req), actor(req), req.params.id)));
  r.put('/contas/:id', auth, wrap((req) => updateAccount(cid(req), actor(req), req.params.id, b(req))));
  r.get('/movimentacoes', auth, wrap((req) => listMovements(cid(req), actor(req), q(req))));
  r.post('/movimentacoes', auth, wrap((req) => createMovement(cid(req), actor(req), b(req))));
  r.put('/movimentacoes/:id', auth, wrap((req) => updateMovement(cid(req), actor(req), req.params.id, b(req))));
  r.post('/movimentacoes/:id/estornar', auth, wrap((req) => reverseMovement(cid(req), actor(req), req.params.id, b(req))));
  r.post('/transferencias', auth, wrap((req) => transfer(cid(req), actor(req), b(req))));
  r.post('/baixar/:entryId', auth, wrap((req) => payEntry(cid(req), actor(req), req.params.entryId, b(req))));
  r.get('/categorias', auth, wrap((req) => ({ list: listCategories(cid(req), actor(req), { all: q(req).todas === '1' }) })));
  r.post('/categorias', auth, wrap((req) => createCategory(cid(req), actor(req), b(req))));
  r.put('/categorias/:id', auth, wrap((req) => updateCategory(cid(req), actor(req), req.params.id, b(req))));
  r.post('/contas/:id/extrato', auth, upload.single('file'), wrap((req) => {
    if (!req.file) throw fail('SEM_ARQUIVO', 'Envie o extrato (OFX, CSV ou XLSX)');
    return importStatement(cid(req), actor(req), req.params.id, req.file.buffer, { fileName: req.file.originalname, dryRun: truthy(b(req).dry_run) });
  }));
  r.get('/extrato', auth, wrap((req) => listStatement(cid(req), actor(req), q(req))));
  r.post('/extrato/:id/conciliar', auth, wrap((req) => reconcileLine(cid(req), actor(req), req.params.id, b(req))));
  r.post('/extrato/:id/ignorar', auth, wrap((req) => ignoreLine(cid(req), actor(req), req.params.id, b(req))));
  r.post('/extrato/:id/desfazer', auth, wrap((req) => undoLine(cid(req), actor(req), req.params.id)));
  r.get('/fluxo', auth, wrap((req) => {
    const x = q(req);
    return projection(cid(req), actor(req), { dias: x.dias, granularidade: x.granularidade, account_id: x.account_id || null, entity_id: x.entity_id || null, incluir_vencidos: x.incluir_vencidos, passado: x.passado, sem_cnpj: x.sem_cnpj !== '0' });
  }));
  return r;
}
export { parseCsv, decodeText }; // 118: reaproveitados pelo importador genérico da migração (src/migracao.js)
