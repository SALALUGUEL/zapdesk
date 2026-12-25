// ---------------------------------------------------------------------------
// SAL FINANCE — rodada 2 (migração 103_fin_despesas). Documentação: docs/FIN-GESTAO.md
//
// 4) ADIANTAMENTOS E REEMBOLSOS DA EQUIPE
//    - Qualquer funcionário pede para SI: reembolso (itens já gastos, cada um com comprovante cifrado) ou
//      adiantamento (valor e finalidade, antes de gastar).
//    - Aprovação por PESSOA com financeiro.aprovar_despesas, pela alçada (src/alcadas.js, tipo despesa_equipe):
//      sem regra, quem pediu não aprova o próprio (segregação de funções; administrador fica marcado); com
//      regra, 1 ou 2 etapas por faixa de valor. Qualquer mudança nos itens gera nova versão (aprovações antigas
//      deixam de contar).
//    - Pagamento (financeiro.editar, nunca quem pediu, salvo administrador) escolhe a conta e GERA A MOVIMENTAÇÃO
//      no Caixa (reembolso: com categoria/centro dos itens, rateada quando há mais de um).
//    - Prestação de contas do adiantamento: itens com comprovante → aprovação (alçada) → saldo: a DEVOLVER (a
//      devolução é uma entrada no Caixa) ou a COMPLEMENTAR (pagamento do que passou). O adiantamento pago fica
//      rateado pelos itens da prestação (o que volta não conta como despesa no Orçado × realizado).
// 5) CARTÕES CORPORATIVOS
//    - Cadastro (financeiro.editar): nome, bandeira, só os 4 últimos dígitos (nunca o número inteiro), portador,
//      limite, dia de fechamento e de vencimento, CNPJ do emissor (quem recebe a conta a pagar).
//    - Despesas da fatura: lançadas pela equipe do financeiro ou pelo portador, ou importadas (OFX/CSV) sem
//      duplicar; comprovante cifrado; conferência por outra pessoa (o portador não confere o próprio cartão).
//    - Fechamento da fatura (financeiro.editar, nada pendente de conferência) GERA A CONTA A PAGAR no Financeiro
//      (fornecedor = emissor, não aparece no site). A baixa dessa conta com conta bancária cria a movimentação
//      já rateada por categoria e centro de custo das despesas conferidas.
// Tudo HUMAN_ONLY: o Lion nunca pede, aprova, paga, confere ou fecha.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, DATA_DIR } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { ValidationError } from './core/validate.js';
import { PermissionError, requirePerm, can } from './core/permissions.js';
import { scopeOf } from './core/escopo.js';
import { encrypt, decrypt, sniffMime } from './crm/documents.js';
import * as cx from './caixa.js';
import * as fin from './financeiro.js';
import { checkAlcada, registrarReprovacao, alcadaStatus, isAdmin } from './alcadas.js';
import { allocate, writeSplits, costCenterCode } from './fin-gestao.js';

migration('103_fin_despesas', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS fin_expense_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    number TEXT NOT NULL,
    kind TEXT NOT NULL,                         -- adiantamento | reembolso
    user_id INTEGER NOT NULL,                   -- quem recebe (é quem pediu)
    status TEXT NOT NULL DEFAULT 'rascunho',    -- rascunho | solicitado | aprovado | reprovado | cancelado | pago | prestacao | devolver | complementar | encerrado
    purpose TEXT NOT NULL,
    amount_cents INTEGER NOT NULL DEFAULT 0,    -- adiantamento: valor pedido; reembolso: soma dos itens
    needed_at TEXT, cost_center TEXT, category_id INTEGER,
    rev INTEGER NOT NULL DEFAULT 1,             -- muda a cada alteração (alçada: aprovação de versão antiga não conta)
    approved_by INTEGER, approved_at INTEGER,
    paid_by INTEGER, paid_at TEXT, account_id INTEGER, movement_id INTEGER,
    prestacao_cents INTEGER, prestacao_sent_at INTEGER, prestacao_approved_by INTEGER, prestacao_approved_at INTEGER,
    saldo_cents INTEGER,                        -- + a devolver pela pessoa; − a complementar pela empresa
    comp_plan TEXT,                             -- partes do complemento (JSON)
    settle_movement_id INTEGER, settled_by INTEGER, settled_at TEXT,
    reason TEXT,                                -- motivo da reprovação/cancelamento/devolução da prestação
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_fin_exp_req ON fin_expense_requests(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_fin_exp_req_user ON fin_expense_requests(company_id, user_id);
  CREATE TABLE IF NOT EXISTS fin_expense_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL, request_id INTEGER NOT NULL,
    phase TEXT NOT NULL,                        -- reembolso | prestacao
    date TEXT NOT NULL, description TEXT NOT NULL, supplier TEXT,
    category_id INTEGER, cost_center TEXT,
    amount_cents INTEGER NOT NULL,
    file TEXT, file_name TEXT, file_mime TEXT,  -- comprovante cifrado (DATA_DIR/despesas)
    created_by INTEGER, created_at INTEGER NOT NULL,
    removed_at INTEGER, removed_by INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_fin_exp_items ON fin_expense_items(request_id, removed_at);
  CREATE TABLE IF NOT EXISTS fin_cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL,
    name TEXT NOT NULL, brand TEXT, last4 TEXT,  -- só os 4 últimos dígitos
    holder_user_id INTEGER, holder_name TEXT,
    limit_cents INTEGER NOT NULL DEFAULT 0,
    closing_day INTEGER NOT NULL, due_day INTEGER NOT NULL,
    issuer_doc TEXT, issuer_name TEXT,           -- emissor (recebe a conta a pagar da fatura)
    entity_id INTEGER, category_id INTEGER, cost_center TEXT,
    active INTEGER NOT NULL DEFAULT 1, notes TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fin_card_invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL, card_id INTEGER NOT NULL,
    ref_month TEXT NOT NULL,                     -- AAAA-MM
    closing_date TEXT NOT NULL, due_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'aberta',       -- aberta | fechada
    total_cents INTEGER, fin_entry_id INTEGER, close_seq INTEGER NOT NULL DEFAULT 0,
    closed_by INTEGER, closed_at INTEGER, movement_id INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (card_id, ref_month)
  );
  CREATE TABLE IF NOT EXISTS fin_card_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL, card_id INTEGER NOT NULL, invoice_id INTEGER NOT NULL,
    date TEXT NOT NULL, description TEXT NOT NULL, merchant TEXT, installment TEXT,
    amount_cents INTEGER NOT NULL,               -- + compra; − estorno/crédito
    category_id INTEGER, cost_center TEXT,
    file TEXT, file_name TEXT, file_mime TEXT,
    status TEXT NOT NULL DEFAULT 'pendente',     -- pendente | conferida | contestada
    checked_by INTEGER, checked_at INTEGER, check_note TEXT,
    fitid TEXT,                                  -- importação: não duplica
    created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    removed_at INTEGER, removed_by INTEGER, remove_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_fin_card_exp ON fin_card_expenses(invoice_id, removed_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_fin_card_exp_fitid ON fin_card_expenses(card_id, fitid) WHERE fitid IS NOT NULL;`);
});

export const KINDS = { adiantamento: 'Adiantamento', reembolso: 'Reembolso' };
export const REQ_STATUS = {
  rascunho: 'Rascunho (incluindo itens)', solicitado: 'Aguardando aprovação', aprovado: 'Aprovado (aguardando pagamento)', reprovado: 'Reprovado', cancelado: 'Cancelado',
  pago: 'Pago', prestacao: 'Prestação de contas aguardando aprovação', devolver: 'Saldo a devolver pela pessoa', complementar: 'Saldo a pagar pela empresa', encerrado: 'Encerrado',
};
export const EXP_STATUS = { pendente: 'A conferir', conferida: 'Conferida', contestada: 'Contestada com o emissor' };
export const INV_STATUS = { aberta: 'Aberta', fechada: 'Fechada (conta a pagar gerada)' };
export const ALC_TIPO = 'despesa_equipe';

const DIR = path.join(DATA_DIR, 'despesas');
const MAX_FILE = 10 * 1024 * 1024;
const FILE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const now = () => Math.floor(Date.now() / 1000);
const today = () => fin.today();
const fail = (code, msg, status = 400) => Object.assign(new ValidationError(code, msg), { status });
const notFound = (msg) => fail('NAO_ENCONTRADO', msg, 404);
const txt = (v, max = 200) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const truthy = (v) => v === true || v === 1 || v === '1' || v === 'on' || v === 'true';
const sum = (l, f = (x) => x) => l.reduce((s, x) => s + f(x), 0);
const brl = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const isoOk = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
const userName = (id) => (id ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(id) || `usuário ${id}` : null);
const who = (u) => ({ type: 'user', id: u.id });

function human(actor) {
  if (actor?.type !== 'user' || !actor.user?.id) throw new PermissionError('Somente funcionários: o Lion (IA) não pede, aprova, paga nem confere despesas.');
  return actor.user;
}
const seesAll = (actor) => can(actor, 'financeiro.ver') || can(actor, 'financeiro.aprovar_despesas');
function editor(actor) { const u = human(actor); requirePerm(actor, 'financeiro.editar', 'Sem permissão: pagar e lançar no financeiro'); return u; }
function approverOf(actor) { const u = human(actor); requirePerm(actor, 'financeiro.aprovar_despesas', 'Sem permissão: aprovar adiantamentos, reembolsos e prestações de contas'); return u; }
function dateIn(v, label, { required = false } = {}) {
  if (v === '' || v == null) { if (required) throw fail('DATA_INVALIDA', `Informe a ${label.toLowerCase()}`); return null; }
  const s = String(v).trim();
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : s.slice(0, 10);
  if (!isoOk(iso)) throw fail('DATA_INVALIDA', `${label}: data inválida`);
  return iso;
}
function categoryOk(cid, id) {
  if (id === '' || id == null) return null;
  const c = db.prepare('SELECT id FROM fin_categories WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Categoria não encontrada');
  return c.id;
}

// ---------- comprovantes (cifrados) ----------
function saveFile(file, { required = false } = {}) {
  if (!file?.buffer?.length) { if (required) throw fail('SEM_COMPROVANTE', 'Anexe o comprovante (nota, cupom ou recibo em PDF ou foto)'); return {}; }
  if (file.buffer.length > MAX_FILE) throw fail('ARQUIVO_GRANDE', 'O comprovante passa de 10 MB');
  const mime = sniffMime(file.buffer);
  if (!FILE_MIMES.includes(mime)) throw fail('ARQUIVO_INVALIDO', 'Comprovante em PDF ou imagem (JPG, PNG ou WEBP)');
  fs.mkdirSync(DIR, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}.bin`;
  fs.writeFileSync(path.join(DIR, name), encrypt(file.buffer, `despesas:${name}`));
  return { file: name, file_name: txt(file.originalname, 120) || (mime === 'application/pdf' ? 'comprovante.pdf' : 'comprovante.jpg'), file_mime: mime };
}
function readFile(row) {
  if (!row?.file) throw fail('SEM_ARQUIVO', 'Sem comprovante', 404);
  const full = path.join(DIR, path.basename(row.file));
  if (!fs.existsSync(full)) throw fail('SEM_ARQUIVO', 'Comprovante não encontrado', 404);
  return { buffer: decrypt(fs.readFileSync(full), `despesas:${row.file}`), name: row.file_name || 'comprovante', mime: row.file_mime || 'application/octet-stream' };
}

// ======================================================================= 4) adiantamentos e reembolsos

function nextNumber(cid) {
  const year = today().slice(0, 4);
  const last = db.prepare('SELECT number FROM fin_expense_requests WHERE company_id = ? AND number LIKE ? ORDER BY id DESC LIMIT 1').get(cid, `DP-${year}-%`);
  return `DP-${year}-${String(last ? Number(last.number.split('-')[2]) + 1 : 1).padStart(4, '0')}`;
}
function reqRow(cid, id) {
  const r = db.prepare('SELECT * FROM fin_expense_requests WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw notFound('Solicitação não encontrada');
  return r;
}
/** A pessoa pode ver: é dela, ou vê o financeiro/aprova despesas (restrito às unidades: só as próprias). */
function visibleReq(cid, actor, id) {
  const u = human(actor);
  const r = reqRow(cid, id);
  if (r.user_id === u.id) return r;
  if (seesAll(actor) && !scopeOf(actor, cid)) return r;
  throw notFound('Solicitação não encontrada');
}
const itemsOf = (rid, phase = null) => db.prepare(`SELECT * FROM fin_expense_items WHERE request_id = ? AND removed_at IS NULL ${phase ? 'AND phase = ?' : ''} ORDER BY date, id`).all(...(phase ? [rid, phase] : [rid]));
const phaseOf = (r) => (r.status === 'prestacao' ? 'pc' : 'sol');
const valueOf = (r) => (r.status === 'prestacao' ? r.prestacao_cents : r.amount_cents);
const versaoOf = (r) => `${phaseOf(r)}:${r.rev}`;

function reqView(cid, r, actor = null) {
  const cats = new Map(db.prepare('SELECT f.id, f.name, p.name AS parent FROM fin_categories f LEFT JOIN fin_categories p ON p.id = f.parent_id WHERE f.company_id = ?').all(cid).map((c) => [c.id, c.parent ? `${c.parent} › ${c.name}` : c.name]));
  const items = itemsOf(r.id).map((i) => ({ ...i, file: undefined, has_file: !!i.file, category_label: i.category_id ? cats.get(i.category_id) || null : null }));
  const mov = r.movement_id ? db.prepare('SELECT id, reversed_at FROM fin_movements WHERE id = ?').get(r.movement_id) : null;
  const pending = ['solicitado', 'prestacao'].includes(r.status);
  const u = actor?.user;
  return {
    ...r, comp_plan: undefined, kind_label: KINDS[r.kind], status_label: REQ_STATUS[r.status], user_name: userName(r.user_id), approved_name: userName(r.approved_by), paid_name: userName(r.paid_by),
    account_name: r.account_id ? db.prepare('SELECT name FROM fin_accounts WHERE id = ?').pluck().get(r.account_id) : null,
    items, itens_solicitacao: items.filter((i) => i.phase === 'reembolso'), itens_prestacao: items.filter((i) => i.phase === 'prestacao'),
    pagamento_estornado: !!mov?.reversed_at,
    alcada: pending ? alcadaStatus(cid, ALC_TIPO, r.id, valueOf(r), versaoOf(r)) : null,
    pode: u ? {
      editar: r.user_id === u.id && (r.status === 'rascunho' || (r.kind === 'adiantamento' && r.status === 'pago')),
      enviar: r.user_id === u.id && (r.status === 'rascunho' || (r.kind === 'adiantamento' && r.status === 'pago')),
      cancelar: r.user_id === u.id && ['rascunho', 'solicitado'].includes(r.status),
      aprovar: pending && can(actor, 'financeiro.aprovar_despesas') && (r.user_id !== u.id || isAdmin(u)),
      pagar: ['aprovado', 'complementar'].includes(r.status) && can(actor, 'financeiro.editar') && (r.user_id !== u.id || isAdmin(u)),
      devolucao: r.status === 'devolver' && can(actor, 'financeiro.editar'),
    } : null,
  };
}

export function listRequests(cid, actor, f = {}) {
  const u = human(actor);
  const all = f.todas === '1' && seesAll(actor) && !scopeOf(actor, cid);
  const where = ['company_id = ?']; const args = [cid];
  if (!all) { where.push('user_id = ?'); args.push(u.id); }
  if (f.status && REQ_STATUS[f.status]) { where.push('status = ?'); args.push(f.status); }
  if (f.kind && KINDS[f.kind]) { where.push('kind = ?'); args.push(f.kind); }
  const list = ((brutas) => levarTeto(brutas, brutas.map((r) => reqView(cid, r, actor))))(comTeto(`SELECT * FROM fin_expense_requests WHERE ${where.join(' AND ')} ORDER BY id DESC`, args, 500));
  return { list, ...tetoDe(list), todas: all };
}
export function getRequest(cid, actor, id) { return reqView(cid, visibleReq(cid, actor, id), actor); }

export function createRequest(cid, actor, b = {}) {
  const u = human(actor);
  const kind = KINDS[b.kind] ? b.kind : null;
  if (!kind) throw fail('TIPO_INVALIDO', 'Escolha adiantamento ou reembolso');
  const purpose = txt(b.purpose, 300);
  if (!purpose) throw fail('SEM_FINALIDADE', kind === 'adiantamento' ? 'Diga para que é o adiantamento (viagem, evento, compra…)' : 'Descreva o reembolso (ex.: "Viagem a Rondonópolis — 12/12")');
  const amount = kind === 'adiantamento' ? cx.parseCents(b.amount, { label: 'Valor' }) : 0;
  if (kind === 'adiantamento' && !amount) throw fail('VALOR_INVALIDO', 'Informe o valor do adiantamento');
  const t = now();
  const id = Number(db.prepare(`INSERT INTO fin_expense_requests (company_id, number, kind, user_id, status, purpose, amount_cents, needed_at, cost_center, category_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'rascunho', ?, ?, ?, ?, ?, ?, ?, ?)`).run(cid, nextNumber(cid), kind, u.id, purpose, amount, dateIn(b.needed_at, 'Data de que precisa'), costCenterCode(cid, b.cost_center), categoryOk(cid, b.category_id), u.id, t, t).lastInsertRowid);
  audit(cid, who(u), 'despesas.solicitacao_criada', 'fin_expense_request', id, { kind, valor_cents: amount });
  return getRequest(cid, actor, id);
}

function ownEditable(cid, actor, id) {
  const u = human(actor);
  const r = reqRow(cid, id);
  if (r.user_id !== u.id) throw notFound('Solicitação não encontrada');
  const phase = r.status === 'rascunho' && r.kind === 'reembolso' ? 'reembolso' : r.status === 'pago' && r.kind === 'adiantamento' ? 'prestacao' : null;
  return { u, r, phase };
}

export function updateRequest(cid, actor, id, b = {}) {
  const { u, r } = ownEditable(cid, actor, id);
  if (r.status !== 'rascunho') throw fail('SITUACAO', 'Só o rascunho se altera');
  const set = {};
  if (b.purpose !== undefined) { set.purpose = txt(b.purpose, 300); if (!set.purpose) throw fail('SEM_FINALIDADE', 'Descreva a solicitação'); }
  if (b.amount !== undefined && r.kind === 'adiantamento') { set.amount_cents = cx.parseCents(b.amount, { label: 'Valor' }); if (!set.amount_cents) throw fail('VALOR_INVALIDO', 'Informe o valor'); }
  if (b.needed_at !== undefined) set.needed_at = dateIn(b.needed_at, 'Data de que precisa');
  if (b.cost_center !== undefined) set.cost_center = costCenterCode(cid, b.cost_center);
  if (b.category_id !== undefined) set.category_id = categoryOk(cid, b.category_id);
  const keys = Object.keys(set);
  if (keys.length) db.prepare(`UPDATE fin_expense_requests SET ${keys.map((k) => `${k} = ?`).join(', ')}, rev = rev + 1, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), r.id);
  audit(cid, who(u), 'despesas.solicitacao_alterada', 'fin_expense_request', r.id, { campos: keys });
  return getRequest(cid, actor, r.id);
}

/** Item (gasto) com comprovante: reembolso em rascunho ou prestação de contas do adiantamento pago. */
export function addItem(cid, actor, id, b = {}, file = null) {
  const { u, r, phase } = ownEditable(cid, actor, id);
  if (!phase) throw fail('SITUACAO', r.kind === 'reembolso' ? 'Itens só no rascunho do reembolso' : 'Itens da prestação de contas só depois do adiantamento pago');
  const description = txt(b.description, 200);
  if (!description) throw fail('SEM_DESCRICAO', 'Descreva o gasto (ex.: "Combustível — posto X")');
  const amount = cx.parseCents(b.amount, { label: 'Valor' });
  if (!amount) throw fail('VALOR_INVALIDO', 'Informe o valor do gasto');
  const date = dateIn(b.date, 'Data do gasto', { required: true });
  if (date > today()) throw fail('DATA_FUTURA', 'A data do gasto não pode ser no futuro');
  const f = saveFile(file, { required: true });
  const t = now();
  const vals = { company_id: cid, request_id: r.id, phase, date, description, supplier: txt(b.supplier, 120), category_id: categoryOk(cid, b.category_id) ?? r.category_id ?? null,
    cost_center: costCenterCode(cid, b.cost_center) ?? r.cost_center ?? null, amount_cents: amount, ...f, created_by: u.id, created_at: t };
  const cols = Object.keys(vals);
  let itemId;
  db.transaction(() => {
    itemId = Number(db.prepare(`INSERT INTO fin_expense_items (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(vals)).lastInsertRowid);
    recalc(r.id);
  })();
  audit(cid, who(u), 'despesas.item_incluido', 'fin_expense_request', r.id, { item: itemId, fase: phase, valor_cents: amount, comprovante: true });
  return getRequest(cid, actor, r.id);
}
export function removeItem(cid, actor, id, itemId) {
  const { u, r, phase } = ownEditable(cid, actor, id);
  if (!phase) throw fail('SITUACAO', 'Esta solicitação não aceita mudança nos itens agora');
  const it = db.prepare('SELECT * FROM fin_expense_items WHERE id = ? AND request_id = ? AND removed_at IS NULL').get(Number(itemId), r.id);
  if (!it || it.phase !== phase) throw notFound('Item não encontrado');
  db.transaction(() => { db.prepare('UPDATE fin_expense_items SET removed_at = ?, removed_by = ? WHERE id = ?').run(now(), u.id, it.id); recalc(r.id); })();
  audit(cid, who(u), 'despesas.item_removido', 'fin_expense_request', r.id, { item: it.id, valor_cents: it.amount_cents });
  return getRequest(cid, actor, r.id);
}
function recalc(rid) {
  const r = db.prepare('SELECT * FROM fin_expense_requests WHERE id = ?').get(rid);
  if (r.kind === 'reembolso') db.prepare('UPDATE fin_expense_requests SET amount_cents = ?, rev = rev + 1, updated_at = ? WHERE id = ?').run(sum(itemsOf(rid, 'reembolso'), (i) => i.amount_cents), now(), rid);
  else db.prepare('UPDATE fin_expense_requests SET prestacao_cents = ?, rev = rev + 1, updated_at = ? WHERE id = ?').run(sum(itemsOf(rid, 'prestacao'), (i) => i.amount_cents), now(), rid);
}
export function itemFile(cid, actor, id, itemId) {
  const r = visibleReq(cid, actor, id);
  const it = db.prepare('SELECT * FROM fin_expense_items WHERE id = ? AND request_id = ?').get(Number(itemId), r.id);
  if (!it) throw notFound('Item não encontrado');
  audit(cid, who(actor.user), 'despesas.comprovante_aberto', 'fin_expense_request', r.id, { item: it.id });
  return readFile(it);
}

/** Envia para aprovação: o pedido (rascunho) ou a prestação de contas (adiantamento pago). */
export function submit(cid, actor, id) {
  const { u, r } = ownEditable(cid, actor, id);
  if (r.status === 'rascunho') {
    if (r.kind === 'reembolso' && !itemsOf(r.id, 'reembolso').length) throw fail('SEM_ITENS', 'Inclua os gastos com os comprovantes antes de enviar');
    if (!(r.amount_cents > 0)) throw fail('VALOR_INVALIDO', 'Valor zerado');
    db.prepare("UPDATE fin_expense_requests SET status = 'solicitado', reason = NULL, rev = rev + 1, updated_at = ? WHERE id = ?").run(now(), r.id);
    audit(cid, who(u), 'despesas.enviada', 'fin_expense_request', r.id, { kind: r.kind, valor_cents: r.amount_cents });
  } else if (r.status === 'pago' && r.kind === 'adiantamento') {
    const items = itemsOf(r.id, 'prestacao');
    if (!items.length) throw fail('SEM_ITENS', 'Inclua os gastos da prestação de contas com os comprovantes (se não gastou nada, inclua e explique na finalidade com o financeiro)');
    db.prepare("UPDATE fin_expense_requests SET status = 'prestacao', prestacao_sent_at = ?, reason = NULL, rev = rev + 1, updated_at = ? WHERE id = ?").run(now(), now(), r.id);
    audit(cid, who(u), 'despesas.prestacao_enviada', 'fin_expense_request', r.id, { gasto_cents: sum(items, (i) => i.amount_cents), adiantado_cents: r.amount_cents });
  } else throw fail('SITUACAO', 'Nada a enviar nesta situação');
  return getRequest(cid, actor, r.id);
}

export function cancelRequest(cid, actor, id, b = {}) {
  const u = human(actor);
  const r = reqRow(cid, id);
  if (r.user_id !== u.id) throw notFound('Solicitação não encontrada');
  if (!['rascunho', 'solicitado'].includes(r.status)) throw fail('SITUACAO', 'Depois de aprovada, só o financeiro trata (reprovação ou estorno)');
  db.prepare("UPDATE fin_expense_requests SET status = 'cancelado', reason = ?, updated_at = ? WHERE id = ?").run(txt(b.reason, 300), now(), r.id);
  audit(cid, who(u), 'despesas.cancelada', 'fin_expense_request', r.id, { motivo: txt(b.reason, 300) });
  return getRequest(cid, actor, r.id);
}

/** Fila "Para aprovar": pedidos e prestações aguardando, que a pessoa pode decidir. */
export function approvalQueue(cid, actor) {
  const u = approverOf(actor);
  return db.prepare("SELECT * FROM fin_expense_requests WHERE company_id = ? AND status IN ('solicitado','prestacao') ORDER BY id").all(cid)
    .filter((r) => r.user_id !== u.id || isAdmin(u)).map((r) => reqView(cid, r, actor));
}

/** Agrupa itens por (categoria, centro de custo): [{ category_id, cost_center, amount_cents (positivo) }]. */
function groupItems(items) {
  const g = new Map();
  for (const i of items) { const k = `${i.category_id || 0}|${i.cost_center || ''}`; const x = g.get(k) || { category_id: i.category_id || null, cost_center: i.cost_center || null, amount_cents: 0 }; x.amount_cents += i.amount_cents; g.set(k, x); }
  return [...g.values()];
}

/**
 * APROVAÇÃO HUMANA (financeiro.aprovar_despesas) pela alçada despesa_equipe: o pedido (solicitado → aprovado) ou a
 * prestação de contas (prestacao → devolver | complementar | encerrado, com o adiantamento rateado pelos gastos).
 */
export function approve(cid, actor, id, b = {}) {
  const u = approverOf(actor);
  const r = reqRow(cid, id);
  if (!['solicitado', 'prestacao'].includes(r.status)) throw fail('SITUACAO', 'Não há nada aguardando aprovação nesta solicitação');
  const alc = checkAlcada(cid, ALC_TIPO, valueOf(r), actor, { requesterId: [r.user_id, r.created_by], refId: r.id, versao: versaoOf(r), comentario: b.comentario });
  if (!alc.concluida) {
    audit(cid, who(u), 'despesas.etapa_aprovada', 'fin_expense_request', r.id, { fase: phaseOf(r), mensagem: alc.mensagem });
    return { ...getRequest(cid, actor, r.id), alcada_resultado: alc };
  }
  if (r.status === 'solicitado') {
    db.prepare("UPDATE fin_expense_requests SET status = 'aprovado', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(u.id, now(), now(), r.id);
    audit(cid, who(u), 'despesas.aprovada', 'fin_expense_request', r.id, { kind: r.kind, valor_cents: r.amount_cents, autoaprovada: !!alc.autoaprovada });
  } else settlePrestacao(cid, u, r, alc);
  return { ...getRequest(cid, actor, r.id), alcada_resultado: alc };
}

function settlePrestacao(cid, u, r, alc) {
  const m = r.movement_id ? db.prepare('SELECT * FROM fin_movements WHERE id = ? AND company_id = ?').get(r.movement_id, cid) : null;
  if (!m || m.reversed_at) throw fail('PAGAMENTO_ESTORNADO', 'O pagamento deste adiantamento foi estornado no Caixa: não há o que prestar contas');
  const items = itemsOf(r.id, 'prestacao');
  const G = sum(items, (i) => i.amount_cents); const A = -m.amount_cents;
  const groups = groupItems(items);
  let parts; let status; let saldo = A - G; let plan = null;
  if (G <= A) {
    parts = groups.map((g) => ({ category_id: g.category_id, cost_center: g.cost_center, amount_cents: -g.amount_cents }));
    if (saldo > 0) parts.push({ category_id: null, cost_center: null, amount_cents: -saldo, transit: 1, note: 'Saldo a devolver' });
    status = saldo > 0 ? 'devolver' : 'encerrado';
  } else {
    const adv = allocate(-A, groups.map((g) => g.amount_cents));
    parts = groups.map((g, i) => ({ category_id: g.category_id, cost_center: g.cost_center, amount_cents: adv[i] }));
    plan = groups.map((g, i) => ({ category_id: g.category_id, cost_center: g.cost_center, amount_cents: -g.amount_cents - adv[i] })).filter((p) => p.amount_cents);
    status = 'complementar';
  }
  db.transaction(() => {
    writeSplits(cid, u.id, m, parts, 'despesa');
    db.prepare(`UPDATE fin_expense_requests SET status = ?, saldo_cents = ?, comp_plan = ?, prestacao_approved_by = ?, prestacao_approved_at = ?, updated_at = ? WHERE id = ?`)
      .run(status, saldo, plan ? JSON.stringify(plan) : null, u.id, now(), now(), r.id);
  })();
  audit(cid, who(u), 'despesas.prestacao_aprovada', 'fin_expense_request', r.id, { adiantado_cents: A, gasto_cents: G, saldo_cents: saldo, situacao: status, autoaprovada: !!alc.autoaprovada });
}

export function reject(cid, actor, id, b = {}) {
  const u = approverOf(actor);
  const r = reqRow(cid, id);
  if (!['solicitado', 'prestacao'].includes(r.status)) throw fail('SITUACAO', 'Não há nada aguardando aprovação nesta solicitação');
  if (r.user_id === u.id && !isAdmin(u)) throw new PermissionError('Quem pediu não decide a própria solicitação');
  const reason = txt(b.reason, 300);
  if (!reason || reason.length < 4) throw fail('MOTIVO', 'Informe o motivo');
  registrarReprovacao(cid, ALC_TIPO, r.id, actor, { valorCents: valueOf(r), comentario: reason });
  const next = r.status === 'solicitado' ? 'reprovado' : 'pago'; // prestação volta para a pessoa corrigir
  db.prepare('UPDATE fin_expense_requests SET status = ?, reason = ?, rev = rev + 1, updated_at = ? WHERE id = ?').run(next, reason, now(), r.id);
  audit(cid, who(u), r.status === 'solicitado' ? 'despesas.reprovada' : 'despesas.prestacao_devolvida', 'fin_expense_request', r.id, { motivo: reason });
  return getRequest(cid, actor, r.id);
}

/**
 * PAGAMENTO (financeiro.editar): conta e data escolhidas por uma pessoa; gera a movimentação no Caixa.
 * aprovado → pago (adiantamento) | encerrado (reembolso); complementar → encerrado.
 */
export function pay(cid, actor, id, b = {}) {
  const u = editor(actor);
  const r = reqRow(cid, id);
  if (!['aprovado', 'complementar'].includes(r.status)) throw fail('SITUACAO', r.status === 'pago' ? 'Já está pago' : 'Só se paga o que foi aprovado');
  if (r.user_id === u.id && !isAdmin(u)) throw new PermissionError('Segregação de funções: quem pediu não paga a própria despesa');
  const account = cx.accountRow(cid, b.account_id, scopeOf(actor, cid));
  const date = dateIn(b.date, 'Data do pagamento') || today();
  const name = userName(r.user_id);
  let movementId;
  db.transaction(() => {
    if (r.status === 'complementar') {
      const plan = JSON.parse(r.comp_plan || '[]');
      const total = sum(plan, (p) => p.amount_cents);
      if (!total) throw fail('SEM_SALDO', 'Não há saldo a complementar');
      movementId = cx.insertMovement(cid, u, { account, date, amount_cents: total, description: `Complemento de adiantamento ${r.number} · ${name}`.slice(0, 200), kind: 'reembolso' });
      if (plan.length > 1) writeSplits(cid, u.id, { id: movementId, amount_cents: total }, plan, 'despesa');
      else db.prepare('UPDATE fin_movements SET category_id = ?, cost_center = ? WHERE id = ?').run(plan[0].category_id, plan[0].cost_center, movementId);
      db.prepare("UPDATE fin_expense_requests SET status = 'encerrado', settle_movement_id = ?, settled_by = ?, settled_at = ?, updated_at = ? WHERE id = ?").run(movementId, u.id, date, now(), r.id);
    } else if (r.kind === 'reembolso') {
      const groups = groupItems(itemsOf(r.id, 'reembolso'));
      movementId = cx.insertMovement(cid, u, { account, date, amount_cents: -r.amount_cents, description: `Reembolso ${r.number} · ${name}`.slice(0, 200), kind: 'reembolso',
        category_id: groups.length === 1 ? groups[0].category_id : null, cost_center: groups.length === 1 ? groups[0].cost_center : null });
      if (groups.length > 1) writeSplits(cid, u.id, { id: movementId, amount_cents: -r.amount_cents }, groups.map((g) => ({ ...g, amount_cents: -g.amount_cents })), 'despesa');
      db.prepare("UPDATE fin_expense_requests SET status = 'encerrado', paid_by = ?, paid_at = ?, account_id = ?, movement_id = ?, updated_at = ? WHERE id = ?").run(u.id, date, account.id, movementId, now(), r.id);
    } else {
      movementId = cx.insertMovement(cid, u, { account, date, amount_cents: -r.amount_cents, description: `Adiantamento ${r.number} · ${name}`.slice(0, 200), kind: 'adiantamento', cost_center: r.cost_center });
      db.prepare("UPDATE fin_expense_requests SET status = 'pago', paid_by = ?, paid_at = ?, account_id = ?, movement_id = ?, updated_at = ? WHERE id = ?").run(u.id, date, account.id, movementId, now(), r.id);
    }
  })();
  audit(cid, who(u), 'despesas.paga', 'fin_expense_request', r.id, { movement_id: movementId, account_id: account.id, data: date, fase: r.status });
  return getRequest(cid, actor, r.id);
}

/** Devolução do saldo do adiantamento (entrada no Caixa, valor exato do saldo). */
export function registerReturn(cid, actor, id, b = {}) {
  const u = editor(actor);
  const r = reqRow(cid, id);
  if (r.status !== 'devolver' || !(r.saldo_cents > 0)) throw fail('SITUACAO', 'Não há saldo a devolver');
  const account = cx.accountRow(cid, b.account_id, scopeOf(actor, cid));
  const date = dateIn(b.date, 'Data da devolução') || today();
  let movementId;
  db.transaction(() => {
    movementId = cx.insertMovement(cid, u, { account, date, amount_cents: r.saldo_cents, description: `Devolução de adiantamento ${r.number} · ${userName(r.user_id)}`.slice(0, 200), kind: 'devolucao_adiantamento' });
    db.prepare("UPDATE fin_expense_requests SET status = 'encerrado', settle_movement_id = ?, settled_by = ?, settled_at = ?, updated_at = ? WHERE id = ?").run(movementId, u.id, date, now(), r.id);
  })();
  audit(cid, who(u), 'despesas.devolucao', 'fin_expense_request', r.id, { movement_id: movementId, valor_cents: r.saldo_cents });
  return getRequest(cid, actor, r.id);
}

// ======================================================================= 5) cartões corporativos

function cardRow(cid, id) {
  const c = db.prepare('SELECT * FROM fin_cards WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!c) throw notFound('Cartão não encontrado');
  return c;
}
/** Quem vê o cartão: financeiro.ver (não restrito) ou o portador. */
function visibleCard(cid, actor, id) {
  const u = human(actor);
  const c = cardRow(cid, id);
  if (c.holder_user_id === u.id) return c;
  if (can(actor, 'financeiro.ver') && !scopeOf(actor, cid)) return c;
  throw notFound('Cartão não encontrado');
}
function manager(actor, cid) {
  const u = editor(actor);
  if (scopeOf(actor, cid)) throw new PermissionError('Cartões corporativos são da empresa toda: funcionário restrito às suas unidades não gerencia');
  return u;
}
const dayIn = (v, label) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 31) throw fail('DIA_INVALIDO', `${label}: dia entre 1 e 31`); return n; };
const dayOf = (ym, d) => { const [y, m] = ym.split('-').map(Number); const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${ym}-${String(Math.min(d, last)).padStart(2, '0')}`; };
const nextYm = (ym, n = 1) => { const [y, m] = ym.split('-').map(Number); const mm = m - 1 + n; return `${y + Math.floor(mm / 12)}-${String(((mm % 12) + 12) % 12 + 1).padStart(2, '0')}`; };
/** Mês de referência da fatura de uma compra: depois do dia de fechamento vai para a fatura do mês seguinte. */
export const refMonthFor = (card, date) => (Number(date.slice(8, 10)) > card.closing_day ? nextYm(date.slice(0, 7)) : date.slice(0, 7));
/** Fechamento e vencimento da fatura de referência AAAA-MM (vencimento antes do fechamento → mês seguinte). */
export function invoiceDates(card, ym) {
  const closing = dayOf(ym, card.closing_day);
  const due = card.due_day > card.closing_day ? dayOf(ym, card.due_day) : dayOf(nextYm(ym), card.due_day);
  return { closing_date: closing, due_date: due };
}

function cleanCard(cid, b, cur = null) {
  const out = {};
  const pick = (k) => b[k] !== undefined || !cur;
  if (pick('name')) { out.name = txt(b.name, 80); if (!out.name) throw fail('SEM_NOME', 'Dê um nome ao cartão (ex.: "Itaú Empresas — Comercial")'); }
  if (pick('brand')) out.brand = txt(b.brand, 30);
  if (pick('last4')) {
    const d = String(b.last4 ?? '').replace(/\D+/g, '');
    if (d.length > 4) throw fail('NUMERO_COMPLETO', 'Guarde só os 4 últimos dígitos: o número inteiro do cartão nunca é gravado');
    if (d && d.length !== 4) throw fail('FINAL_INVALIDO', 'Informe os 4 últimos dígitos');
    out.last4 = d || null;
  }
  if (pick('holder_user_id')) {
    if (b.holder_user_id === '' || b.holder_user_id == null) out.holder_user_id = null;
    else { const h = db.prepare('SELECT id, name FROM users WHERE id = ? AND COALESCE(company_id, 1) = ?').get(Number(b.holder_user_id), cid); if (!h) throw notFound('Portador não encontrado'); out.holder_user_id = h.id; if (!b.holder_name) out.holder_name = h.name; }
  }
  if (b.holder_name !== undefined) out.holder_name = txt(b.holder_name, 120);
  if (pick('limit')) out.limit_cents = cx.parseCents(b.limit ?? 0, { label: 'Limite' }) ?? 0;
  if (pick('closing_day')) out.closing_day = dayIn(b.closing_day, 'Fechamento');
  if (pick('due_day')) out.due_day = dayIn(b.due_day, 'Vencimento');
  if (pick('issuer_doc')) { const d = String(b.issuer_doc ?? '').replace(/\D+/g, ''); if (d && !fin.docOf(d)) throw fail('DOC_INVALIDO', 'CNPJ do emissor inválido'); if (d && d.length !== 14) throw fail('DOC_INVALIDO', 'Emissor: informe o CNPJ'); out.issuer_doc = d || null; }
  if (pick('issuer_name')) out.issuer_name = txt(b.issuer_name, 120);
  if (pick('category_id')) out.category_id = categoryOk(cid, b.category_id);
  if (pick('cost_center')) out.cost_center = costCenterCode(cid, b.cost_center);
  if (b.notes !== undefined) out.notes = txt(b.notes, 500);
  if (b.active !== undefined) out.active = truthy(b.active) ? 1 : 0;
  return out;
}
function usedOf(card) {
  return db.prepare(`SELECT COALESCE(SUM(e.amount_cents), 0) FROM fin_card_expenses e JOIN fin_card_invoices i ON i.id = e.invoice_id LEFT JOIN fin_entries f ON f.id = i.fin_entry_id
    WHERE e.card_id = ? AND e.removed_at IS NULL AND (i.status = 'aberta' OR f.status = 'aberto')`).pluck().get(card.id);
}
function cardView(c) {
  const used = usedOf(c);
  const pend = db.prepare("SELECT COUNT(*) FROM fin_card_expenses WHERE card_id = ? AND removed_at IS NULL AND status = 'pendente'").pluck().get(c.id);
  return { ...c, holder: c.holder_name || userName(c.holder_user_id), usado_cents: used, disponivel_cents: c.limit_cents - used, acima_do_limite: !!c.limit_cents && used > c.limit_cents, a_conferir: pend };
}
export function listCards(cid, actor, { all = false } = {}) {
  const u = human(actor);
  const full = can(actor, 'financeiro.ver') && !scopeOf(actor, cid);
  const rows = db.prepare(`SELECT * FROM fin_cards WHERE company_id = ? ${all ? '' : 'AND active = 1'} ${full ? '' : 'AND holder_user_id = ?'} ORDER BY active DESC, name`).all(...(full ? [cid] : [cid, u.id]));
  return { list: rows.map(cardView), meus: !full };
}
export function createCard(cid, actor, b = {}) {
  const u = manager(actor, cid);
  const v = cleanCard(cid, b);
  const t = now();
  const vals = { company_id: cid, ...v, active: 1, created_by: u.id, created_at: t, updated_at: t };
  const cols = Object.keys(vals);
  const id = Number(db.prepare(`INSERT INTO fin_cards (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(vals)).lastInsertRowid);
  audit(cid, who(u), 'cartoes.criado', 'fin_card', id, { name: v.name, last4: v.last4, portador: v.holder_user_id, limite_cents: v.limit_cents });
  return cardView(cardRow(cid, id));
}
export function updateCard(cid, actor, id, b = {}) {
  const u = manager(actor, cid);
  const cur = cardRow(cid, id);
  const v = cleanCard(cid, b, cur);
  const keys = Object.keys(v);
  if (keys.length) db.prepare(`UPDATE fin_cards SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(v), now(), cur.id);
  audit(cid, who(u), 'cartoes.alterado', 'fin_card', cur.id, { campos: keys, ...(v.limit_cents !== undefined && v.limit_cents !== cur.limit_cents ? { limite_antes: cur.limit_cents, limite_depois: v.limit_cents } : {}) });
  return cardView(cardRow(cid, cur.id));
}

function ensureInvoice(cid, card, ym) {
  let inv = db.prepare('SELECT * FROM fin_card_invoices WHERE card_id = ? AND ref_month = ?').get(card.id, ym);
  if (!inv) {
    const d = invoiceDates(card, ym);
    db.prepare('INSERT INTO fin_card_invoices (company_id, card_id, ref_month, closing_date, due_date, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, \'aberta\', ?, ?)').run(cid, card.id, ym, d.closing_date, d.due_date, now(), now());
    inv = db.prepare('SELECT * FROM fin_card_invoices WHERE card_id = ? AND ref_month = ?').get(card.id, ym);
  }
  return inv;
}
function invRow(cid, id) {
  const i = db.prepare('SELECT * FROM fin_card_invoices WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!i) throw notFound('Fatura não encontrada');
  return i;
}
const expTotals = (invId) => db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS total, COUNT(*) AS n, COALESCE(SUM(status = 'pendente'), 0) AS pend, COALESCE(SUM(status = 'contestada'), 0) AS cont, COALESCE(SUM(file IS NULL AND amount_cents > 0), 0) AS sem_comp
  FROM fin_card_expenses WHERE invoice_id = ? AND removed_at IS NULL`).get(invId);
function invView(i) {
  const t = expTotals(i.id);
  const e = i.fin_entry_id ? db.prepare('SELECT id, status, amount_cents, due_date FROM fin_entries WHERE id = ?').get(i.fin_entry_id) : null;
  return { ...i, status_label: INV_STATUS[i.status], soma_cents: t.total, despesas: t.n, a_conferir: t.pend, contestadas: t.cont, sem_comprovante: t.sem_comp, conta_a_pagar: e };
}
export function listInvoices(cid, actor, cardId) {
  const c = visibleCard(cid, actor, cardId);
  return { card: cardView(c), list: db.prepare('SELECT * FROM fin_card_invoices WHERE card_id = ? ORDER BY ref_month DESC LIMIT 36').all(c.id).map(invView) };
}
export function invoiceDetail(cid, actor, invId) {
  const i = invRow(cid, invId);
  const c = visibleCard(cid, actor, i.card_id);
  const cats = new Map(db.prepare('SELECT f.id, f.name, p.name AS parent FROM fin_categories f LEFT JOIN fin_categories p ON p.id = f.parent_id WHERE f.company_id = ?').all(cid).map((x) => [x.id, x.parent ? `${x.parent} › ${x.name}` : x.name]));
  const list = db.prepare('SELECT * FROM fin_card_expenses WHERE invoice_id = ? AND removed_at IS NULL ORDER BY date, id').all(i.id)
    .map((e) => ({ ...e, file: undefined, has_file: !!e.file, status_label: EXP_STATUS[e.status], category_label: e.category_id ? cats.get(e.category_id) || null : null, checked_name: userName(e.checked_by) }));
  return { card: cardView(c), invoice: invView(i), list, pode_conferir: can(actor, 'financeiro.editar') && (c.holder_user_id !== actor.user.id || isAdmin(actor.user)) && !scopeOf(actor, cid) };
}

function expRow(cid, id) {
  const e = db.prepare('SELECT * FROM fin_card_expenses WHERE id = ? AND company_id = ? AND removed_at IS NULL').get(Number(id), cid);
  if (!e) throw notFound('Despesa não encontrada');
  return e;
}
/** Quem lança/edita despesa: o financeiro (financeiro.editar, não restrito) ou o portador do cartão. */
function expenseActor(cid, actor, card) {
  const u = human(actor);
  const isManager = can(actor, 'financeiro.editar') && !scopeOf(actor, cid);
  if (!isManager && card.holder_user_id !== u.id) throw new PermissionError('Só o financeiro ou o portador do cartão lançam despesas nele');
  return { u, isManager };
}

/** Despesa da fatura: { date, description, merchant, amount (negativo = estorno/crédito), installment, category_id, cost_center, invoice_id? } + comprovante. */
export function addExpense(cid, actor, cardId, b = {}, file = null) {
  const card = cardRow(cid, cardId);
  const { u } = expenseActor(cid, actor, card);
  if (!card.active) throw fail('CARTAO_INATIVO', 'Cartão inativo');
  const date = dateIn(b.date, 'Data da compra', { required: true });
  const description = txt(b.description, 200);
  if (!description) throw fail('SEM_DESCRICAO', 'Descreva a despesa');
  const amount = cx.parseCents(b.amount, { signed: true, label: 'Valor' });
  if (!amount) throw fail('VALOR_INVALIDO', 'Informe o valor (negativo para estorno/crédito)');
  const inv = b.invoice_id ? invRow(cid, b.invoice_id) : ensureInvoice(cid, card, refMonthFor(card, date));
  if (inv.card_id !== card.id) throw notFound('Fatura não encontrada');
  if (inv.status !== 'aberta') throw fail('FATURA_FECHADA', `A fatura ${inv.ref_month} já foi fechada: lance na próxima (ou reabra a fatura)`);
  const t = now();
  const vals = { company_id: cid, card_id: card.id, invoice_id: inv.id, date, description, merchant: txt(b.merchant, 120), installment: txt(b.installment, 20), amount_cents: amount,
    category_id: categoryOk(cid, b.category_id) ?? card.category_id ?? null, cost_center: costCenterCode(cid, b.cost_center) ?? card.cost_center ?? null, ...saveFile(file), status: 'pendente', created_by: u.id, created_at: t, updated_at: t };
  const cols = Object.keys(vals);
  const id = Number(db.prepare(`INSERT INTO fin_card_expenses (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(vals)).lastInsertRowid);
  audit(cid, who(u), 'cartoes.despesa', 'fin_card_expense', id, { cartao: card.id, fatura: inv.ref_month, valor_cents: amount, comprovante: !!vals.file });
  const v = cardView(cardRow(cid, card.id));
  return { ...invoiceDetail(cid, actor, inv.id), aviso: v.acima_do_limite ? `Atenção: o uso do cartão (${brl(v.usado_cents)}) passou do limite cadastrado (${brl(v.limit_cents)})` : null };
}

/** Editar despesa pendente (categoria, centro, descrição, comprovante). Conferida/contestada: volte para pendente antes. */
export function updateExpense(cid, actor, id, b = {}, file = null) {
  const e = expRow(cid, id);
  const card = cardRow(cid, e.card_id);
  const { u } = expenseActor(cid, actor, card);
  const inv = invRow(cid, e.invoice_id);
  if (inv.status !== 'aberta') throw fail('FATURA_FECHADA', 'Fatura fechada: não se altera');
  if (e.status !== 'pendente' && (b.amount !== undefined || b.date !== undefined)) throw fail('SITUACAO', 'Despesa já conferida: volte para "a conferir" antes de mudar valor ou data');
  const set = {};
  if (b.description !== undefined) { set.description = txt(b.description, 200); if (!set.description) throw fail('SEM_DESCRICAO', 'Descreva a despesa'); }
  if (b.merchant !== undefined) set.merchant = txt(b.merchant, 120);
  if (b.category_id !== undefined) set.category_id = categoryOk(cid, b.category_id);
  if (b.cost_center !== undefined) set.cost_center = costCenterCode(cid, b.cost_center);
  if (b.amount !== undefined) { set.amount_cents = cx.parseCents(b.amount, { signed: true, label: 'Valor' }); if (!set.amount_cents) throw fail('VALOR_INVALIDO', 'Informe o valor'); }
  if (b.date !== undefined) set.date = dateIn(b.date, 'Data da compra', { required: true });
  Object.assign(set, saveFile(file));
  const keys = Object.keys(set);
  if (keys.length) db.prepare(`UPDATE fin_card_expenses SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now(), e.id);
  audit(cid, who(u), 'cartoes.despesa_alterada', 'fin_card_expense', e.id, { campos: keys.filter((k) => !k.startsWith('file')), comprovante: !!set.file });
  return invoiceDetail(cid, actor, e.invoice_id);
}

export function removeExpense(cid, actor, id, b = {}) {
  const u = manager(actor, cid);
  const e = expRow(cid, id);
  if (invRow(cid, e.invoice_id).status !== 'aberta') throw fail('FATURA_FECHADA', 'Fatura fechada: não se altera');
  const reason = txt(b.reason, 200);
  if (!reason) throw fail('MOTIVO', 'Informe o motivo (ex.: lançada em duplicidade)');
  db.prepare('UPDATE fin_card_expenses SET removed_at = ?, removed_by = ?, remove_reason = ? WHERE id = ?').run(now(), u.id, reason, e.id);
  audit(cid, who(u), 'cartoes.despesa_removida', 'fin_card_expense', e.id, { valor_cents: e.amount_cents, motivo: reason });
  return invoiceDetail(cid, actor, e.invoice_id);
}

/** CONFERÊNCIA (financeiro.editar; o portador não confere o próprio cartão, salvo administrador). status: conferida | contestada | pendente. */
export function checkExpense(cid, actor, id, b = {}) {
  const u = manager(actor, cid);
  const e = expRow(cid, id);
  const card = cardRow(cid, e.card_id);
  if (card.holder_user_id === u.id && !isAdmin(u)) throw new PermissionError('Segregação de funções: o portador não confere as despesas do próprio cartão');
  if (invRow(cid, e.invoice_id).status !== 'aberta') throw fail('FATURA_FECHADA', 'Fatura fechada: não se altera');
  const status = EXP_STATUS[b.status] ? b.status : null;
  if (!status) throw fail('SITUACAO_INVALIDA', 'Situação inválida');
  const note = txt(b.note, 300);
  if (status === 'conferida') {
    if (e.amount_cents > 0 && !e.category_id) throw fail('SEM_CATEGORIA', 'Escolha a categoria antes de conferir');
    if (e.amount_cents > 0 && !e.file && !note) throw fail('SEM_COMPROVANTE', 'Sem comprovante: anexe ou explique na observação por que não há');
  }
  if (status === 'contestada' && !note) throw fail('MOTIVO', 'Diga o motivo da contestação com o emissor');
  db.prepare('UPDATE fin_card_expenses SET status = ?, checked_by = ?, checked_at = ?, check_note = ?, updated_at = ? WHERE id = ?').run(status, status === 'pendente' ? null : u.id, status === 'pendente' ? null : now(), note, now(), e.id);
  audit(cid, who(u), 'cartoes.conferencia', 'fin_card_expense', e.id, { situacao: status, nota: note, sem_comprovante: !e.file });
  return invoiceDetail(cid, actor, e.invoice_id);
}

export function expenseFile(cid, actor, id) {
  human(actor); // 227 (P-210d): só pessoa, conferido ANTES de procurar a despesa (quem não é pessoa não fica sabendo nem se ela existe)
  const e = db.prepare('SELECT * FROM fin_card_expenses WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!e) throw notFound('Despesa não encontrada');
  visibleCard(cid, actor, e.card_id);
  audit(cid, who(actor.user), 'cartoes.comprovante_aberto', 'fin_card_expense', e.id, {});
  return readFile(e);
}

/** Importa a fatura (OFX/CSV/XLSX do banco) sem duplicar. Compras costumam vir NEGATIVAS no OFX: sinal = 'negativo' (padrão) as inverte. */
export function importExpenses(cid, actor, cardId, buf, { fileName = '', sinal = 'negativo', dryRun = false } = {}) {
  const u = manager(actor, cid);
  const card = cardRow(cid, cardId);
  if (!card.active) throw fail('CARTAO_INATIVO', 'Cartão inativo');
  const { lines, format } = cx.parseStatement(buf, fileName);
  const res = { format, lidas: lines.length, novas: 0, repetidas: 0, em_fatura_fechada: 0, faturas: new Set() };
  const exists = db.prepare('SELECT 1 FROM fin_card_expenses WHERE card_id = ? AND fitid = ?');
  const seen = new Map();
  const todo = [];
  for (const l of lines) {
    const base = l.fitid || `${l.date}|${l.amount_cents}|${l.description}`;
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    const fitid = crypto.createHash('sha256').update(`${base}#${n}`).digest('hex').slice(0, 32);
    if (exists.get(card.id, fitid)) { res.repetidas += 1; continue; }
    const amount = sinal === 'positivo' ? l.amount_cents : -l.amount_cents;
    const ym = refMonthFor(card, l.date);
    const inv = db.prepare('SELECT status FROM fin_card_invoices WHERE card_id = ? AND ref_month = ?').get(card.id, ym);
    if (inv && inv.status !== 'aberta') { res.em_fatura_fechada += 1; continue; }
    todo.push({ ...l, amount, ym, fitid }); res.faturas.add(ym);
  }
  res.novas = todo.length;
  if (!dryRun && todo.length) {
    const t = now();
    db.transaction(() => {
      for (const l of todo) {
        const inv = ensureInvoice(cid, card, l.ym);
        db.prepare(`INSERT INTO fin_card_expenses (company_id, card_id, invoice_id, date, description, amount_cents, category_id, cost_center, status, fitid, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, ?, ?, ?)`).run(cid, card.id, inv.id, l.date, txt(l.description, 200) || 'Compra no cartão', l.amount, card.category_id, card.cost_center, l.fitid, u.id, t, t);
      }
    })();
    audit(cid, who(u), 'cartoes.fatura_importada', 'fin_card', card.id, { arquivo: txt(fileName, 120), novas: todo.length, repetidas: res.repetidas });
  }
  return { ...res, faturas: [...res.faturas].sort(), dry_run: !!dryRun };
}

/**
 * FECHAMENTO da fatura (financeiro.editar): nada "a conferir"; gera a CONTA A PAGAR no Financeiro (fornecedor = CNPJ
 * do emissor; não aparece no site) com o total da fatura e o vencimento. Total zero ou negativo (crédito): fecha sem conta.
 */
export function closeInvoice(cid, actor, invId, b = {}) {
  const u = manager(actor, cid);
  const inv = invRow(cid, invId);
  const card = cardRow(cid, inv.card_id);
  if (inv.status !== 'aberta') throw fail('FATURA_FECHADA', 'Esta fatura já foi fechada');
  const t = expTotals(inv.id);
  if (!t.n) throw fail('SEM_DESPESAS', 'Fatura sem despesas lançadas');
  if (t.pend) throw fail('A_CONFERIR', `Há ${t.pend} despesa(s) a conferir nesta fatura`);
  const due = dateIn(b.due_date, 'Vencimento') || inv.due_date;
  let entryId = null;
  db.transaction(() => {
    if (t.total > 0) {
      if (!card.issuer_doc) throw fail('SEM_EMISSOR', 'Cadastre o CNPJ do emissor do cartão (quem recebe o pagamento da fatura)');
      const seq = inv.close_seq + 1;
      const e = fin.createEntry(cid, actor, {
        audience: 'fornecedor', doc: card.issuer_doc, name: card.issuer_name || card.name, description: `Fatura do cartão ${card.name}${card.last4 ? ` final ${card.last4}` : ''} — ${inv.ref_month.split('-').reverse().join('/')}`,
        ref: `CARTAO-${card.id}-${inv.ref_month}`, amount: (t.total / 100).toFixed(2), due_date: due, visible: 0, source: 'cartao_fatura', source_ref: `card_invoice:${inv.id}:${seq}`,
        notes: `${t.n} despesa(s)${t.cont ? `, ${t.cont} contestada(s) com o emissor (o crédito, se vier, entra na próxima fatura)` : ''}. Gerada no fechamento da fatura (Financeiro › Cartões corporativos).`,
      });
      entryId = e.id;
      db.prepare('UPDATE fin_card_invoices SET close_seq = ? WHERE id = ?').run(seq, inv.id);
    }
    db.prepare("UPDATE fin_card_invoices SET status = 'fechada', total_cents = ?, due_date = ?, fin_entry_id = ?, closed_by = ?, closed_at = ?, updated_at = ? WHERE id = ?").run(t.total, due, entryId, u.id, now(), now(), inv.id);
  })();
  audit(cid, who(u), 'cartoes.fatura_fechada', 'fin_card_invoice', inv.id, { cartao: card.id, ref: inv.ref_month, total_cents: t.total, fin_entry_id: entryId, contestadas: t.cont });
  return invoiceDetail(cid, actor, inv.id);
}

/** Reabre a fatura fechada enquanto a conta a pagar não foi paga (a conta a pagar é cancelada, fica no histórico). */
export function reopenInvoice(cid, actor, invId, b = {}) {
  const u = manager(actor, cid);
  const inv = invRow(cid, invId);
  if (inv.status !== 'fechada') throw fail('SITUACAO', 'A fatura não está fechada');
  const reason = txt(b.reason, 200);
  if (!reason) throw fail('MOTIVO', 'Informe o motivo da reabertura');
  db.transaction(() => {
    if (inv.fin_entry_id) {
      const e = fin.getEntry(cid, inv.fin_entry_id);
      if (e.status === 'pago') throw fail('JA_PAGA', 'A conta a pagar desta fatura já foi paga: estorne a baixa no Financeiro antes');
      if (e.status === 'aberto') fin.updateEntry(cid, actor, e.id, { status: 'cancelado', notes: `${e.notes || ''}\nCancelada: fatura reaberta (${reason}).`.trim() });
    }
    db.prepare("UPDATE fin_card_invoices SET status = 'aberta', fin_entry_id = NULL, total_cents = NULL, updated_at = ? WHERE id = ?").run(now(), inv.id);
  })();
  audit(cid, who(u), 'cartoes.fatura_reaberta', 'fin_card_invoice', inv.id, { motivo: reason, conta_cancelada: inv.fin_entry_id });
  return invoiceDetail(cid, actor, inv.id);
}

/** Baixa da conta a pagar da fatura com conta bancária: a movimentação fica rateada por categoria/centro das despesas. */
cx.afterPayHooks.push((cid, u, e, movementId, paid) => {
  if (e.source !== 'cartao_fatura' || !movementId) return;
  const inv = db.prepare('SELECT * FROM fin_card_invoices WHERE company_id = ? AND fin_entry_id = ?').get(cid, e.id);
  if (!inv) return;
  db.prepare('UPDATE fin_card_invoices SET movement_id = ?, updated_at = ? WHERE id = ?').run(movementId, now(), inv.id);
  if (paid !== inv.total_cents) { audit(cid, who(u), 'cartoes.pagamento_parcial', 'fin_card_invoice', inv.id, { pago_cents: paid, total_cents: inv.total_cents, nota: 'Sem rateio automático: rateie a movimentação manualmente' }); return; }
  const g = new Map();
  for (const x of db.prepare('SELECT category_id, cost_center, amount_cents FROM fin_card_expenses WHERE invoice_id = ? AND removed_at IS NULL').all(inv.id)) {
    const k = `${x.category_id || 0}|${x.cost_center || ''}`; const y = g.get(k) || { category_id: x.category_id || null, cost_center: x.cost_center || null, amount_cents: 0 }; y.amount_cents -= x.amount_cents; g.set(k, y);
  }
  const parts = [...g.values()].filter((p) => p.amount_cents);
  if (parts.length === 1) db.prepare('UPDATE fin_movements SET category_id = ?, cost_center = ? WHERE id = ?').run(parts[0].category_id, parts[0].cost_center, movementId);
  else if (parts.length > 1) writeSplits(cid, u.id, { id: movementId, amount_cents: -paid }, parts, 'cartao');
});

export function summary(cid, actor) {
  const u = human(actor);
  const minhas = db.prepare("SELECT COUNT(*) FROM fin_expense_requests WHERE company_id = ? AND user_id = ? AND status IN ('rascunho','pago','reprovado','devolver')").pluck().get(cid, u.id);
  const aprovar = can(actor, 'financeiro.aprovar_despesas') ? approvalQueue(cid, actor).length : 0;
  const pagar = can(actor, 'financeiro.editar') && !scopeOf(actor, cid) ? db.prepare("SELECT COUNT(*) FROM fin_expense_requests WHERE company_id = ? AND status IN ('aprovado','complementar','devolver') AND (user_id <> ? OR ?)").pluck().get(cid, u.id, isAdmin(u) ? 1 : 0) : 0;
  const cartoes = db.prepare('SELECT COUNT(*) FROM fin_cards WHERE company_id = ? AND active = 1 AND holder_user_id = ?').pluck().get(cid, u.id);
  return { minhas_pendencias: minhas, para_aprovar: aprovar, para_pagar: pagar, meus_cartoes: cartoes, total: minhas + aprovar + pagar };
}

export function meta(cid, actor) {
  const u = human(actor);
  const full = !scopeOf(actor, cid);
  return {
    user_id: u.id, kinds: KINDS, status: REQ_STATUS, exp_status: EXP_STATUS, inv_status: INV_STATUS,
    can_approve: can(actor, 'financeiro.aprovar_despesas'), can_pay: can(actor, 'financeiro.editar') && full, sees_all: seesAll(actor) && full, can_manage_cards: can(actor, 'financeiro.editar') && full,
    categories: db.prepare("SELECT f.id, f.kind, f.name, p.name AS parent FROM fin_categories f LEFT JOIN fin_categories p ON p.id = f.parent_id WHERE f.company_id = ? AND f.active = 1 AND f.kind = 'despesa' ORDER BY COALESCE(p.name, f.name), f.parent_id IS NOT NULL, f.name").all(cid).map((c) => ({ id: c.id, label: c.parent ? `${c.parent} › ${c.name}` : c.name })),
    cost_centers: db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cost_centers'").get() ? db.prepare('SELECT code, name FROM cost_centers WHERE company_id = ? AND active = 1 ORDER BY code').all(cid) : [],
    accounts: can(actor, 'financeiro.editar') && full ? db.prepare('SELECT id, name FROM fin_accounts WHERE company_id = ? AND active = 1 ORDER BY name').all(cid) : [],
    users: can(actor, 'financeiro.editar') && full ? db.prepare('SELECT id, name FROM users WHERE COALESCE(company_id, 1) = ? AND COALESCE(active, 1) = 1 ORDER BY name').all(cid) : [],
    today: today(),
  };
}
