// ---------------------------------------------------------------------------
// Frente 187 (bloco F, item 16) — REQUISIÇÃO LANÇADA PELO FORNECEDOR NO PORTAL DELE (manual 03 do LOCAVIA).
//
// O fornecedor logado na Área do fornecedor (site) descreve o que propõe fornecer (itens, quantidades e, se quiser, o
// preço). Isso entra como uma SOLICITAÇÃO PENDENTE. Só uma PESSOA do setor de Compras decide:
//  - aceitar: nasce uma requisição de compra comum, "aberta" (em cotação), no nome de quem aceitou — daí em diante é o
//    fluxo de sempre (cotação, escolha, aprovação por pessoa, pedido). Nada vira pedido nem compra sozinho, e o preço
//    que o fornecedor informou entra só como ESTIMATIVA da requisição (não é cotação escolhida);
//  - recusar: com motivo, que o fornecedor vê.
// O fornecedor nunca cria requisição, cotação, pedido, conta a pagar nem movimenta estoque. Fornecedor bloqueado ou
// ainda não aprovado no cadastro não lança. O Lion não decide.
// ---------------------------------------------------------------------------
import { db } from './db.js';
import { comTeto, levarTeto, comLista, tetoDe } from './core/lista-teto.js'; // 221 (P-219a): listas com teto informam o total
import { migration } from './core/migrate.js';
import { audit } from './core/tenancy.js';
import { requirePerm, can, PermissionError } from './core/permissions.js';
import { notFound } from './core/escopo.js';
import * as C from './compras.js';
import { portalMeHooks } from './portal/routes.js';
import { EXTRA, now, fail, txt, longTxt, person, uid, who, cents } from './locavia-187.js';

migration('187_f_portal_fornecedor', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS lv187_supplier_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, number INTEGER NOT NULL,
    supplier_id INTEGER NOT NULL, account_id INTEGER,
    title TEXT NOT NULL, notes TEXT, items_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',       -- pendente | aceita | recusada | cancelada (pelo fornecedor)
    decided_by INTEGER, decided_at INTEGER, decision_reason TEXT, purchase_id INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, number)
  );
  CREATE INDEX IF NOT EXISTS idx_lv187_supreq ON lv187_supplier_requests(company_id, status);
  CREATE INDEX IF NOT EXISTS idx_lv187_supreq_sup ON lv187_supplier_requests(supplier_id, status);`);
});

export const REQUEST_STATUS = { pendente: 'Aguardando a análise da SAL', aceita: 'Aceita (virou requisição em cotação)', recusada: 'Recusada', cancelada: 'Cancelada por você' };
const STAFF_STATUS = { pendente: 'Aguardando decisão', aceita: 'Aceita (virou requisição)', recusada: 'Recusada', cancelada: 'Cancelada pelo fornecedor' };
export const MAX_PENDING = 10;
const code = (n) => `SF-${String(n).padStart(5, '0')}`;
const qtyOf = (v) => { const n = Number(String(v ?? '').replace(',', '.')); if (!(n > 0) || n > 1e6) throw fail('QTD_INVALIDA', 'Quantidade inválida'); return Math.round(n * 1000) / 1000; };
function cleanItems(list) {
  const arr = Array.isArray(list) ? list.filter((i) => i && String(i.description ?? '').trim()) : [];
  if (!arr.length) throw fail('SEM_ITENS', 'Inclua ao menos um item com descrição');
  if (arr.length > 30) throw fail('MUITOS_ITENS', 'No máximo 30 itens por solicitação');
  return arr.map((i) => ({ description: txt(i.description, 160), qty: qtyOf(i.qty), unit: txt(i.unit, 12) || 'un', unit_cents: cents(i.price, 'Preço') }));
}
const total = (items) => items.reduce((s, i) => s + Math.round(i.qty * (i.unit_cents || 0)), 0);

// ---------------------------------------------------------------- lado do fornecedor (conta do portal)
/** O fornecedor da conta, se ela pode lançar: conta de fornecedor, ligada a um cadastro APROVADO. */
function supplierOfAccount(account) {
  if (!account || account.audience !== 'fornecedor' || !account.supplier_id) throw fail('SEM_ACESSO', 'Esta função é da Área do fornecedor.', 403);
  const s = db.prepare('SELECT id, company_id, name, status FROM suppliers WHERE id = ?').get(account.supplier_id);
  if (!s || s.company_id !== account.company_id) throw fail('SEM_ACESSO', 'Cadastro de fornecedor não encontrado.', 403);
  if (s.status !== 'aprovado') throw fail('CADASTRO_PENDENTE', 'O seu cadastro de fornecedor ainda não está aprovado. Assim que for aprovado, você poderá lançar requisições.', 403);
  return s;
}
const mineView = (r) => { const items = JSON.parse(r.items_json);
  return { id: r.id, code: code(r.number), title: r.title, notes: r.notes, items, total_cents: total(items), status: r.status, status_label: REQUEST_STATUS[r.status], created_at: r.created_at,
    decision_reason: r.status === 'recusada' ? r.decision_reason : null, can_cancel: r.status === 'pendente' }; };
export function myRequests(account) {
  const s = supplierOfAccount(account);
  return { supplier: s.name, list: db.prepare('SELECT * FROM lv187_supplier_requests WHERE supplier_id = ? AND company_id = ? ORDER BY id DESC LIMIT 100').all(s.id, s.company_id).map(mineView),
    note: 'A sua solicitação é analisada por uma pessoa do setor de Compras. Ela não é um pedido de compra: só entregue ou fature depois de receber o pedido de compra da SAL.' };
}
export function createMyRequest(account, b = {}) {
  const s = supplierOfAccount(account);
  const title = txt(b.title, 160); if (!title || title.length < 5) throw fail('SEM_DESCRICAO', 'Descreva em uma frase o que você propõe fornecer');
  const items = cleanItems(b.items);
  if (db.prepare("SELECT COUNT(*) FROM lv187_supplier_requests WHERE supplier_id = ? AND status = 'pendente'").pluck().get(s.id) >= MAX_PENDING) throw fail('MUITAS_PENDENTES', `Você já tem ${MAX_PENDING} solicitações aguardando análise. Aguarde a resposta ou cancele alguma.`, 409);
  const t = now();
  const id = db.transaction(() => {
    const number = (db.prepare('SELECT MAX(number) FROM lv187_supplier_requests WHERE company_id = ?').pluck().get(s.company_id) || 0) + 1;
    const rid = Number(db.prepare('INSERT INTO lv187_supplier_requests (company_id, number, supplier_id, account_id, title, notes, items_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(s.company_id, number, s.id, account.id, title, longTxt(b.notes, 1000), JSON.stringify(items), t, t).lastInsertRowid);
    audit(s.company_id, { type: 'system' }, 'compras.solicitacao_fornecedor', 'lv187_supplier_request', rid, { fornecedor: s.id, itens: items.length });
    return rid;
  })();
  return mineView(db.prepare('SELECT * FROM lv187_supplier_requests WHERE id = ?').get(id));
}
export function cancelMyRequest(account, id) {
  const s = supplierOfAccount(account);
  const r = db.prepare('SELECT * FROM lv187_supplier_requests WHERE id = ? AND supplier_id = ? AND company_id = ?').get(Number(id), s.id, s.company_id);
  if (!r) throw fail('NAO_ENCONTRADO', 'Solicitação não encontrada', 404);
  if (r.status !== 'pendente') throw fail('SITUACAO_INVALIDA', 'Só uma solicitação que ainda aguarda análise pode ser cancelada', 409);
  db.prepare("UPDATE lv187_supplier_requests SET status = 'cancelada', updated_at = ? WHERE id = ?").run(now(), r.id);
  audit(s.company_id, { type: 'system' }, 'compras.solicitacao_fornecedor_cancelada', 'lv187_supplier_request', r.id, { fornecedor: s.id });
  return mineView(db.prepare('SELECT * FROM lv187_supplier_requests WHERE id = ?').get(r.id));
}

// ---------------------------------------------------------------- lado da equipe (Compras)
const staffViewer = (a) => { person(a); if (!can(a, 'compras.gerenciar') && !can(a, 'compras.aprovar')) throw new PermissionError('Sem permissão: ver as solicitações dos fornecedores (precisa cotar ou aprovar compras)'); };
const decider = (a) => { person(a); requirePerm(a, 'compras.gerenciar', 'Sem permissão: decidir solicitações de fornecedor (precisa cotar e emitir pedidos de compra)'); };
const staffView = (r) => { const items = JSON.parse(r.items_json);
  return { id: r.id, code: code(r.number), supplier_id: r.supplier_id, supplier_name: r.supplier_name, title: r.title, notes: r.notes, items, total_cents: total(items), status: r.status, status_label: STAFF_STATUS[r.status],
    created_at: r.created_at, decided_at: r.decided_at, decided_by_name: r.decided_by_name, decision_reason: r.decision_reason, purchase_id: r.purchase_id, purchase_code: r.purchase_number ? C.rqNumber(r.purchase_number) : null }; };
const SQL = `SELECT r.*, s.name AS supplier_name, u.name AS decided_by_name, p.number AS purchase_number FROM lv187_supplier_requests r
  JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN users u ON u.id = r.decided_by LEFT JOIN purchases p ON p.id = r.purchase_id`;
export function supplierRequests(cid, actor, f = {}) {
  staffViewer(actor);
  const st = STAFF_STATUS[f.status] ? f.status : 'pendente';
  const brutas = comTeto(`${SQL} WHERE r.company_id = ? AND r.status = ? ORDER BY r.id DESC`, [cid, st], 200); // 221 (P-219a)
  return { list: brutas.map(staffView), ...tetoDe(brutas), statuses: STAFF_STATUS, status: st,
    pending: db.prepare("SELECT COUNT(*) FROM lv187_supplier_requests WHERE company_id = ? AND status = 'pendente'").pluck().get(cid), can_decide: can(actor, 'compras.gerenciar') };
}
function pending(cid, id) {
  const r = db.prepare('SELECT * FROM lv187_supplier_requests WHERE id = ? AND company_id = ?').get(Number(id), cid);
  if (!r) throw notFound();
  if (r.status !== 'pendente') throw fail('SITUACAO_INVALIDA', `Esta solicitação já foi decidida (${STAFF_STATUS[r.status].toLowerCase()})`, 409);
  return r;
}
/**
 * Aceitar: cria a requisição de compra comum (aberta, em cotação) em nome de quem aceitou. b: { unit_id, location_id,
 * needed_by }. A unidade segue a regra das requisições (quem é restrito só abre nas suas). Não cria cotação escolhida,
 * pedido, conta a pagar nem entrada de estoque.
 */
export function acceptSupplierRequest(cid, actor, id, b = {}) {
  decider(actor);
  const r = pending(cid, id);
  const sup = db.prepare('SELECT id, name, status FROM suppliers WHERE id = ? AND company_id = ?').get(r.supplier_id, cid);
  if (!sup || sup.status === 'bloqueado') throw fail('FORNECEDOR_BLOQUEADO', 'O fornecedor desta solicitação está bloqueado: recuse a solicitação', 409);
  const items = JSON.parse(r.items_json);
  return db.transaction(() => {
    const p = C.createPurchase(cid, actor, { title: r.title, unit_id: b.unit_id, location_id: b.location_id, needed_by: b.needed_by,
      notes: [`Solicitação ${code(r.number)} lançada pelo fornecedor ${sup.name} no portal. Os preços dos itens são os informados por ele (estimativa, não é cotação escolhida).`, r.notes].filter(Boolean).join('\n'),
      items: items.map((i) => ({ description: i.description, qty: String(i.qty).replace('.', ','), unit_measure: i.unit, unit: i.unit_cents == null ? '0' : (i.unit_cents / 100).toFixed(2).replace('.', ',') })) });
    db.prepare("UPDATE lv187_supplier_requests SET status = 'aceita', decided_by = ?, decided_at = ?, purchase_id = ?, updated_at = ? WHERE id = ?").run(uid(actor), now(), p.id, now(), r.id);
    audit(cid, who(actor), 'compras.solicitacao_fornecedor_aceita', 'lv187_supplier_request', r.id, { requisicao: p.code, fornecedor: sup.id });
    return { request: staffView(db.prepare(`${SQL} WHERE r.id = ?`).get(r.id)), purchase: { id: p.id, code: p.code, status: p.status, status_label: p.status_label } };
  })();
}
export function refuseSupplierRequest(cid, actor, id, b = {}) {
  decider(actor);
  const r = pending(cid, id);
  const reason = txt(b.reason, 300); if (!reason || reason.length < 5) throw fail('SEM_MOTIVO', 'Diga o motivo da recusa (o fornecedor vai ver)');
  db.prepare("UPDATE lv187_supplier_requests SET status = 'recusada', decided_by = ?, decided_at = ?, decision_reason = ?, updated_at = ? WHERE id = ?").run(uid(actor), now(), reason, now(), r.id);
  audit(cid, who(actor), 'compras.solicitacao_fornecedor_recusada', 'lv187_supplier_request', r.id, { motivo: reason });
  return staffView(db.prepare(`${SQL} WHERE r.id = ?`).get(r.id));
}

// rotas da equipe (/api/locavia-187/...) e do portal do fornecedor (/api/me/requisicoes, com a sessão do portal)
EXTRA.routes.push(({ r, auth, wrap, A, body }) => {
  r.get('/fornecedor-solicitacoes', auth, wrap((req) => supplierRequests(...A(req), req.query)));
  r.post('/fornecedor-solicitacoes/:id/aceitar', auth, wrap((req) => acceptSupplierRequest(...A(req), req.params.id, body(req))));
  r.post('/fornecedor-solicitacoes/:id/recusar', auth, wrap((req) => refuseSupplierRequest(...A(req), req.params.id, body(req))));
});
portalMeHooks.push(({ r, logged, send, limited, tooMany }) => {
  r.get('/api/me/requisicoes', logged, send((req) => myRequests(req.account)));
  r.post('/api/me/requisicoes', logged, (req, res, next) => (limited(`lv187req:${req.account.id}`, 10, 3600) ? tooMany(res, 'Muitas solicitações seguidas. Aguarde um pouco e tente de novo.') : next()),
    send((req) => createMyRequest(req.account, req.body || {})));
  r.post('/api/me/requisicoes/:id/cancelar', logged, send((req) => cancelMyRequest(req.account, req.params.id)));
});
