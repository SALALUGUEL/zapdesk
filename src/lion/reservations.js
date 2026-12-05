import crypto from 'node:crypto';
import { db } from '../db.js';
import { migration } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, PermissionError } from '../core/permissions.js';
import { quoteFromCatalog } from './catalog.js';

// ---------------------------------------------------------------------------
// LION SALES — pedidos de reserva com APROVAÇÃO HUMANA OBRIGATÓRIA.
//
//  SOLICITAÇÃO → ANÁLISE HUMANA → APROVAÇÃO → LIBERAÇÃO DO CHECKOUT
//  → PAGAMENTO → CONFIRMAÇÃO DO GATEWAY → RESERVA CONFIRMADA
//
//  - Só uma PESSOA com a permissão "reservas.aprovar" decide. O Lion nunca.
//  - A aprovação congela a versão da proposta (hash). Mudou algo relevante?
//    Nova versão → volta para análise → precisa de nova aprovação.
//  - O checkout só abre para a versão aprovada, dentro da validade.
//  - Pagamento só é confirmado pelo gateway (webhook assinado). Comprovante
//    enviado pelo cliente NUNCA confirma nada.
// ---------------------------------------------------------------------------

export const STATUS = {
  solicitada: 'Aguardando análise',
  em_analise: 'Em análise',
  docs_pendentes: 'Documentos pendentes',
  correcao: 'Correção solicitada',
  aprovada: 'Aprovada — pagamento pode ser liberado',
  aguardando_pagamento: 'Aguardando pagamento',
  confirmada: 'Confirmada (pagamento recebido)',
  rejeitada: 'Rejeitada',
  cancelada: 'Cancelada',
  expirada: 'Expirada',
};
const OPEN_FOR_DECISION = new Set(['solicitada', 'em_analise', 'docs_pendentes', 'correcao']);
const FINAL = new Set(['confirmada', 'rejeitada', 'cancelada']);
export const DECISIONS = {
  aprovar: { to: 'aprovada', label: 'Aprovou' },
  rejeitar: { to: 'rejeitada', label: 'Rejeitou' },
  pedir_documentos: { to: 'docs_pendentes', label: 'Pediu documentos adicionais' },
  pedir_correcao: { to: 'correcao', label: 'Pediu correção' },
  devolver_revisao: { to: 'em_analise', label: 'Devolveu para revisão' },
};

migration('003_lion_reservations', (d) => {
  d.exec(`
  CREATE TABLE IF NOT EXISTS reservation_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'solicitada',
    origin TEXT NOT NULL DEFAULT 'atendente',       -- atendente | lion | site
    customer_name TEXT NOT NULL, customer_phone TEXT, customer_doc TEXT, customer_email TEXT,
    chat_id TEXT,
    model_id INTEGER, category_id INTEGER,
    version INTEGER NOT NULL DEFAULT 1,
    input_json TEXT NOT NULL,                        -- o que foi pedido (veículo, período, km, proteção, adicionais)
    quote_json TEXT NOT NULL,                        -- cotação calculada no servidor
    quote_hash TEXT NOT NULL,
    total_cents INTEGER NOT NULL,
    approved_version INTEGER, approved_hash TEXT, approved_total_cents INTEGER,
    approved_by INTEGER, approved_at INTEGER, approval_expires_at INTEGER,
    reviewer_id INTEGER,
    notes TEXT,
    created_by_type TEXT NOT NULL, created_by_id TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (company_id, code)
  );
  CREATE INDEX IF NOT EXISTS idx_resv_company ON reservation_requests(company_id, status, updated_at);
  CREATE TABLE IF NOT EXISTS reservation_versions (
    request_id INTEGER NOT NULL REFERENCES reservation_requests(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    input_json TEXT NOT NULL, quote_json TEXT NOT NULL, quote_hash TEXT NOT NULL, total_cents INTEGER NOT NULL,
    created_by_type TEXT NOT NULL, created_by_id TEXT, created_at INTEGER NOT NULL,
    PRIMARY KEY (request_id, version)
  );
  CREATE TABLE IF NOT EXISTS reservation_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL REFERENCES reservation_requests(id) ON DELETE CASCADE,
    company_id INTEGER NOT NULL,
    actor_type TEXT NOT NULL, actor_id TEXT, actor_name TEXT,
    action TEXT NOT NULL, from_status TEXT, to_status TEXT, version INTEGER,
    justification TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_resv_events ON reservation_events(request_id, at);
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    request_id INTEGER NOT NULL REFERENCES reservation_requests(id),
    version INTEGER NOT NULL,
    provider TEXT NOT NULL, provider_ref TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente',        -- pendente | pago | falhou | cancelado | reembolsado
    checkout_url TEXT,
    created_by INTEGER, created_at INTEGER NOT NULL, paid_at INTEGER,
    UNIQUE (provider, provider_ref)
  );
  CREATE TABLE IF NOT EXISTS payment_events (
    provider TEXT NOT NULL, event_id TEXT NOT NULL,
    payment_id INTEGER, result TEXT NOT NULL, received_at INTEGER NOT NULL,
    PRIMARY KEY (provider, event_id)
  );`);
});

const now = () => Math.floor(Date.now() / 1000);
export class ReservationError extends Error {
  constructor(code, msg, status = 400) { super(msg); this.code = code; this.status = status; }
}

/** Hash estável da proposta: qualquer mudança nos valores/condições muda o hash. */
export function quoteHash(input, quote) {
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  return crypto.createHash('sha256').update(JSON.stringify(canon({ input, quote }))).digest('hex');
}

const actorFields = (actor) => ({
  type: actor.type, id: actor.type === 'user' ? String(actor.user.id) : null,
  name: actor.type === 'user' ? actor.user.name : actor.type === 'lion' ? 'Lion (IA)' : actor.type,
});
function logEvent(r, actor, action, fromStatus, toStatus, justification = null) {
  const a = actorFields(actor);
  db.prepare(`INSERT INTO reservation_events (request_id, company_id, actor_type, actor_id, actor_name, action, from_status, to_status, version, justification, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(r.id, r.company_id, a.type, a.id, a.name, action, fromStatus, toStatus, r.version, justification, now());
  audit(r.company_id, { type: a.type, id: a.id }, `reserva.${action}`, 'reservation', r.id, { code: r.code, from: fromStatus, to: toStatus, version: r.version });
}

/** Busca o pedido SEMPRE dentro da empresa do ator (isolamento entre empresas). */
export function getRequest(companyId, id) {
  const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ? AND company_id = ?').get(Number(id), companyId);
  if (!r) throw new ReservationError('NAO_ENCONTRADO', 'Pedido não encontrado', 404);
  return r;
}

function cleanInput(b) {
  const fees = (Array.isArray(b.fees) ? b.fees : []).filter((f) => f && f.code).map((f) => ({ code: String(f.code), qty: Math.max(1, Math.min(99, Number(f.qty) || 1)) }));
  return {
    model_id: Number(b.model_id), km_package: String(b.km_package ?? ''),
    start_at: Number(b.start_at) || null, end_at: Number(b.end_at) || null, days: Number(b.days) || null,
    protection: b.protection ? String(b.protection) : null, fees,
  };
}
function customer(b) {
  const name = String(b.customer_name || '').trim().slice(0, 120);
  if (!name) throw new ReservationError('CLIENTE_OBRIGATORIO', 'Informe o nome do cliente');
  return {
    customer_name: name,
    customer_phone: String(b.customer_phone || '').replace(/\D/g, '').slice(0, 15) || null,
    customer_doc: String(b.customer_doc || '').replace(/[^\dA-Za-z]/g, '').slice(0, 20) || null,
    customer_email: String(b.customer_email || '').trim().slice(0, 120) || null,
    chat_id: b.chat_id ? String(b.chat_id).slice(0, 80) : null,
  };
}
function nextCode(companyId) {
  const year = new Date().getFullYear();
  const n = db.prepare('SELECT COUNT(*) AS n FROM reservation_requests WHERE company_id = ? AND code LIKE ?').get(companyId, `RES-${year}-%`).n + 1;
  return `RES-${year}-${String(n).padStart(5, '0')}`;
}

/** Calcula uma cotação (qualquer ator com reservas.criar). */
export function quote(companyId, actor, body) {
  requirePerm(actor, 'reservas.criar');
  return quoteFromCatalog(companyId, cleanInput(body));
}

/** Cria um pedido de reserva. Pode ser feito por atendente ou pelo Lion — mas fica AGUARDANDO ANÁLISE HUMANA. */
export function createRequest(companyId, actor, body) {
  requirePerm(actor, 'reservas.criar');
  const input = cleanInput(body);
  const q = quoteFromCatalog(companyId, input);
  const c = customer(body);
  const hash = quoteHash(input, q);
  const a = actorFields(actor);
  const t = now();
  const id = db.transaction(() => {
    const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_phone, customer_doc, customer_email, chat_id,
        model_id, category_id, version, input_json, quote_json, quote_hash, total_cents, notes, created_by_type, created_by_id, created_at, updated_at)
      VALUES (@company_id, @code, 'solicitada', @origin, @customer_name, @customer_phone, @customer_doc, @customer_email, @chat_id,
        @model_id, @category_id, 1, @input_json, @quote_json, @hash, @total, @notes, @type, @aid, @t, @t)`).run({
      company_id: companyId, code: nextCode(companyId), origin: actor.type === 'lion' ? 'lion' : (body.origin === 'site' ? 'site' : 'atendente'), ...c,
      model_id: q.vehicle.model_id, category_id: q.vehicle.category_id, input_json: JSON.stringify(input), quote_json: JSON.stringify(q), hash, total: q.totalCents,
      notes: body.notes ? String(body.notes).slice(0, 2000) : null, type: a.type, aid: a.id, t,
    }).lastInsertRowid);
    db.prepare('INSERT INTO reservation_versions (request_id, version, input_json, quote_json, quote_hash, total_cents, created_by_type, created_by_id, created_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)')
      .run(rid, JSON.stringify(input), JSON.stringify(q), hash, q.totalCents, a.type, a.id, t);
    logEvent(getRequest(companyId, rid), actor, 'criado', null, 'solicitada');
    return rid;
  })();
  return getRequest(companyId, id);
}

/**
 * Altera a proposta (veículo, período, km, proteção, adicionais). Gera NOVA VERSÃO.
 * Se o pedido estava aprovado, a aprovação cai e precisa ser feita de novo.
 * O Lion não pode alterar proposta já aprovada.
 */
export function updateProposal(companyId, actor, id, body) {
  requirePerm(actor, 'reservas.criar');
  const r = getRequest(companyId, id);
  if (FINAL.has(r.status) || r.status === 'aguardando_pagamento' && hasPaidPayment(r.id)) throw new ReservationError('PEDIDO_FECHADO', 'Este pedido não pode mais ser alterado');
  if (actor.type !== 'user' && ['aprovada', 'aguardando_pagamento'].includes(r.status)) {
    throw new PermissionError('O Lion não pode alterar uma proposta já aprovada. Encaminhe para um atendente.');
  }
  const input = cleanInput({ ...JSON.parse(r.input_json), ...body });
  const q = quoteFromCatalog(companyId, input);
  const hash = quoteHash(input, q);
  const c = body.customer_name ? customer({ ...r, ...body }) : null;
  if (hash === r.quote_hash && !c) return r; // nada mudou
  const a = actorFields(actor);
  const t = now();
  db.transaction(() => {
    const changedProposal = hash !== r.quote_hash;
    const version = changedProposal ? r.version + 1 : r.version;
    const newStatus = changedProposal && !OPEN_FOR_DECISION.has(r.status) ? 'solicitada' : r.status;
    db.prepare(`UPDATE reservation_requests SET version = ?, input_json = ?, quote_json = ?, quote_hash = ?, total_cents = ?, model_id = ?, category_id = ?, status = ?,
        approved_version = CASE WHEN ? THEN NULL ELSE approved_version END, approved_hash = CASE WHEN ? THEN NULL ELSE approved_hash END,
        approved_total_cents = CASE WHEN ? THEN NULL ELSE approved_total_cents END, approval_expires_at = CASE WHEN ? THEN NULL ELSE approval_expires_at END,
        updated_at = ? WHERE id = ?`)
      .run(version, JSON.stringify(input), JSON.stringify(q), hash, q.totalCents, q.vehicle.model_id, q.vehicle.category_id, newStatus,
        changedProposal ? 1 : 0, changedProposal ? 1 : 0, changedProposal ? 1 : 0, changedProposal ? 1 : 0, t, r.id);
    if (c) db.prepare('UPDATE reservation_requests SET customer_name = ?, customer_phone = ?, customer_doc = ?, customer_email = ?, chat_id = COALESCE(?, chat_id) WHERE id = ?')
      .run(c.customer_name, c.customer_phone, c.customer_doc, c.customer_email, c.chat_id, r.id);
    if (changedProposal) {
      db.prepare('INSERT INTO reservation_versions (request_id, version, input_json, quote_json, quote_hash, total_cents, created_by_type, created_by_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(r.id, version, JSON.stringify(input), JSON.stringify(q), hash, q.totalCents, a.type, a.id, t);
      // Link de pagamento antigo deixa de valer
      db.prepare("UPDATE payments SET status = 'cancelado' WHERE request_id = ? AND status = 'pendente'").run(r.id);
    }
    logEvent(getRequest(companyId, r.id), actor, changedProposal ? 'proposta_alterada' : 'dados_cliente_alterados', r.status, newStatus,
      changedProposal && ['aprovada', 'aguardando_pagamento'].includes(r.status) ? 'Proposta alterada depois da aprovação: precisa de nova aprovação' : null);
  })();
  return getRequest(companyId, r.id);
}

/** Decisão HUMANA: aprovar, rejeitar, pedir documentos, pedir correção, devolver para revisão. */
export function decide(companyId, actor, id, decision, justification) {
  if (actor?.type !== 'user') throw new PermissionError('Somente um funcionário pode decidir sobre um pedido de reserva.');
  requirePerm(actor, 'reservas.aprovar', 'Você não tem permissão para aprovar ou rejeitar reservas.');
  const d = DECISIONS[decision];
  if (!d) throw new ReservationError('DECISAO_INVALIDA', 'Decisão inválida');
  const just = String(justification || '').trim();
  if (just.length < 3) throw new ReservationError('JUSTIFICATIVA_OBRIGATORIA', 'Escreva a justificativa da decisão');
  const r = getRequest(companyId, id);
  if (!OPEN_FOR_DECISION.has(r.status)) throw new ReservationError('STATUS_INVALIDO', `Este pedido está "${STATUS[r.status]}" e não aceita essa decisão agora`);
  const t = now();
  db.transaction(() => {
    if (decision === 'aprovar') {
      const hours = Number(JSON.parse(r.quote_json).validity_hours) || 48;
      // Congela exatamente esta versão da proposta
      db.prepare(`UPDATE reservation_requests SET status = 'aprovada', approved_version = version, approved_hash = quote_hash, approved_total_cents = total_cents,
        approved_by = ?, approved_at = ?, approval_expires_at = ?, reviewer_id = ?, updated_at = ? WHERE id = ?`).run(actor.user.id, t, t + hours * 3600, actor.user.id, t, r.id);
    } else {
      db.prepare('UPDATE reservation_requests SET status = ?, reviewer_id = ?, updated_at = ? WHERE id = ?').run(d.to, actor.user.id, t, r.id);
    }
    logEvent(getRequest(companyId, r.id), actor, `decisao_${decision}`, r.status, d.to, just);
  })();
  return getRequest(companyId, r.id);
}

export function cancelRequest(companyId, actor, id, justification) {
  if (actor?.type !== 'user') throw new PermissionError('Somente um funcionário pode cancelar um pedido.');
  requirePerm(actor, 'reservas.criar');
  const r = getRequest(companyId, id);
  if (FINAL.has(r.status)) throw new ReservationError('PEDIDO_FECHADO', 'Este pedido já está encerrado');
  const just = String(justification || '').trim();
  if (just.length < 3) throw new ReservationError('JUSTIFICATIVA_OBRIGATORIA', 'Escreva o motivo do cancelamento');
  db.transaction(() => {
    db.prepare("UPDATE reservation_requests SET status = 'cancelada', updated_at = ? WHERE id = ?").run(now(), r.id);
    db.prepare("UPDATE payments SET status = 'cancelado' WHERE request_id = ? AND status = 'pendente'").run(r.id);
    logEvent(getRequest(companyId, r.id), actor, 'cancelado', r.status, 'cancelada', just);
  })();
  return getRequest(companyId, r.id);
}

const hasPaidPayment = (requestId) => !!db.prepare("SELECT 1 FROM payments WHERE request_id = ? AND status = 'pago'").get(requestId);

/** Confere se o checkout pode ser liberado. Lança erro explicando o motivo se não puder. */
export function assertCheckoutAllowed(r) {
  if (!['aprovada', 'aguardando_pagamento'].includes(r.status)) {
    throw new ReservationError('CHECKOUT_BLOQUEADO', 'O pagamento só pode ser liberado depois que um funcionário aprovar o pedido.', 409);
  }
  if (!r.approved_version || r.approved_version !== r.version || r.approved_hash !== r.quote_hash) {
    throw new ReservationError('CHECKOUT_BLOQUEADO', 'A proposta mudou depois da aprovação. É preciso aprovar de novo.', 409);
  }
  if (r.approval_expires_at && r.approval_expires_at < now()) {
    throw new ReservationError('APROVACAO_EXPIRADA', 'A validade da proposta aprovada acabou. Atualize e aprove de novo.', 409);
  }
}

export function listRequests(companyId, { status = '', q = '' } = {}) {
  const like = `%${String(q).trim()}%`;
  return db.prepare(`SELECT r.id, r.code, r.status, r.origin, r.customer_name, r.customer_phone, r.chat_id, r.version, r.total_cents, r.approved_version,
      r.created_at, r.updated_at, r.approval_expires_at, r.quote_json, u.name AS reviewer_name
    FROM reservation_requests r LEFT JOIN users u ON u.id = r.reviewer_id
    WHERE r.company_id = ? AND (? = '' OR r.status = ?) AND (? = '%%' OR r.customer_name LIKE ? OR r.code LIKE ? OR r.customer_phone LIKE ?)
    ORDER BY CASE WHEN r.status IN ('solicitada','em_analise','docs_pendentes','correcao') THEN 0 ELSE 1 END, r.updated_at DESC LIMIT 500`)
    .all(companyId, status, status, like, like, like, like)
    .map((r) => { const qj = JSON.parse(r.quote_json); delete r.quote_json; return { ...r, vehicle: qj.vehicle, days: qj.days, km: qj.km?.label, protection: qj.protection?.name || null }; });
}

export function requestDetail(companyId, id) {
  const r = getRequest(companyId, id);
  const versions = db.prepare('SELECT version, quote_hash, total_cents, created_by_type, created_by_id, created_at FROM reservation_versions WHERE request_id = ? ORDER BY version DESC').all(r.id);
  const events = db.prepare('SELECT actor_type, actor_name, action, from_status, to_status, version, justification, at FROM reservation_events WHERE request_id = ? ORDER BY at, id').all(r.id);
  const payments = db.prepare('SELECT id, version, provider, amount_cents, status, checkout_url, created_at, paid_at FROM payments WHERE request_id = ? ORDER BY id DESC').all(r.id);
  const approver = r.approved_by ? db.prepare('SELECT name FROM users WHERE id = ?').get(r.approved_by)?.name : null;
  const counts = r.chat_id ? db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?').get(r.chat_id).n : 0;
  return { ...r, input: JSON.parse(r.input_json), quote: JSON.parse(r.quote_json), input_json: undefined, quote_json: undefined,
    approver_name: approver, versions, events, payments, chat_messages: counts, status_label: STATUS[r.status] };
}
