import crypto from 'node:crypto';
import { db } from '../db.js';
import { reservationScopeSql } from '../core/escopo.js'; // 219 (P-215b): filtro de unidade na consulta da lista
import { semAcento } from '../core/sem-acento.js'; // 219 (P-215c): procura sem acento (função crm_norm)
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, can, PermissionError } from '../core/permissions.js';
import { quoteFromCatalog } from './catalog.js';
import { composicaoDaCotacao } from './pricing.js'; // 193 (P-183h): composição do preço para a tela do pedido
import { customerAlerts, alertsText } from '../core/avisos-cliente.js'; // 102: aviso de restrição interna (só informa)
import { publicar, isoS, contatoDe } from '../core/eventos.js'; // 106: webhooks de saída (nunca atrasa nem quebra)

// ---------------------------------------------------------------------------
// LION SALES — pedidos de reserva com APROVAÇÃO HUMANA OBRIGATÓRIA.
//
//  SOLICITAÇÃO → ANÁLISE HUMANA → APROVAÇÃO → LIBERAÇÃO DO CHECKOUT
//  → PAGAMENTO → CONFIRMAÇÃO DO GATEWAY → RESERVA CONFIRMADA
//
//  - Só uma PESSOA com a permissão "reservas.aprovar" decide. O Lion nunca.
//  - A aprovação congela a versão da proposta (hash). Mudou algo relevante?
//    Nova versão → volta para análise → precisa de nova aprovação.
//  - DISPONIBILIDADE POR CATEGORIA: o pedido não tem placa nem carro específico.
//    A capacidade da categoria é a soma das unidades dos veículos ativos. Aprovar
//    ocupa uma vaga da categoria no período; sem vaga livre, não aprova.
//    Aprovação vencida libera a vaga (vira "expirada").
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
const OPEN_APPROVAL = ['aprovada', 'aguardando_pagamento'];
const FINAL = new Set(['confirmada', 'rejeitada', 'cancelada', 'expirada']);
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
    status TEXT NOT NULL DEFAULT 'pendente',        -- pendente | pago | falhou | cancelado | reembolsado | pago_a_conciliar | conciliado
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

// 013: disponibilidade por categoria (período gravado em colunas) e um só link de cobrança em aberto por pedido.
migration('013_disponibilidade_por_categoria', (d) => {
  if (!hasColumn('reservation_requests', 'start_at')) d.exec('ALTER TABLE reservation_requests ADD COLUMN start_at INTEGER');
  if (!hasColumn('reservation_requests', 'end_at')) d.exec('ALTER TABLE reservation_requests ADD COLUMN end_at INTEGER');
  d.exec(`UPDATE reservation_requests SET start_at = CAST(json_extract(input_json, '$.start_at') AS INTEGER),
    end_at = CAST(json_extract(input_json, '$.end_at') AS INTEGER) WHERE start_at IS NULL`);
  d.exec('CREATE INDEX IF NOT EXISTS idx_resv_disponibilidade ON reservation_requests(company_id, category_id, status, start_at, end_at)');
  d.exec(`UPDATE payments SET status = 'cancelado' WHERE status = 'pendente'
    AND id NOT IN (SELECT MAX(id) FROM payments WHERE status = 'pendente' GROUP BY request_id)`);
  d.exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_pendente ON payments(request_id) WHERE status = 'pendente'");
});

// 074: local de entrega/retirada do pedido (Missão 074). Só acrescenta colunas; nada é preenchido em pedidos antigos.
// Fica FORA da proposta: não entra no input_json nem no hash, então não muda versão nem derruba aprovação.
migration('074_reserva_local_entrega', (d) => {
  const cols = [
    ['pickup_mode', 'TEXT'], ['pickup_unit_id', 'INTEGER'], ['pickup_address', 'TEXT'], ['pickup_reference', 'TEXT'], ['pickup_map_url', 'TEXT'], ['pickup_time', 'TEXT'],
    ['return_mode', 'TEXT'], ['return_unit_id', 'INTEGER'], ['return_address', 'TEXT'], ['return_reference', 'TEXT'], ['return_map_url', 'TEXT'], ['return_time', 'TEXT'],
    ['delivery_fee_cents', 'INTEGER'], ['local_notes', 'TEXT'], ['local_updated_by', 'INTEGER'], ['local_updated_at', 'INTEGER'],
  ];
  for (const [c, t] of cols) if (!hasColumn('reservation_requests', c)) d.exec(`ALTER TABLE reservation_requests ADD COLUMN ${c} ${t}`);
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

/** Só conversa individual recebe a cotação: WhatsApp, @lid ou chat do site. Grupo, lista e canal não. */
export const isIndividualChat = (id) => /^[^@\s]+@(s\.whatsapp\.net|lid|web)$/.test(String(id || ''));

/** 187 (src/locavia-187-tarifas.js): quem pode escolher a tarifa de balcão. fn(corpo, ator, tarifa já gravada no pedido) → id ou null. Sem gancho = sem tarifa. */
export const tariffInputHooks = [];
function cleanInput(b, actor = null, keptTariff = null) {
  const tariffId = tariffInputHooks.reduce((v, fn) => fn(b, actor, keptTariff) ?? v, null);
  const fees = (Array.isArray(b.fees) ? b.fees : []).filter((f) => f && f.code).map((f) => ({ code: String(f.code), qty: Math.max(1, Math.min(99, Number(f.qty) || 1)) }));
  return {
    model_id: Number(b.model_id), km_package: String(b.km_package ?? ''),
    start_at: Number(b.start_at) || null, end_at: Number(b.end_at) || null, days: Number(b.days) || null,
    protection: b.protection ? String(b.protection) : null, fees,
    ...(Number(b.customer_id) > 0 ? { customer_id: Number(b.customer_id) } : {}), // 169: Tarifas Acordo do cliente (sem cliente = como sempre)
    ...(Number(b.gov_contract_id) > 0 ? { gov_contract_id: Number(b.gov_contract_id) } : {}), // 172 (P-61): valor contratado do contrato público
    ...(tariffId ? { tariff_id: tariffId } : {}), // 187: tarifa de balcão nomeada (só existe quando uma pessoa escolheu)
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
    chat_id: isIndividualChat(b.chat_id) ? String(b.chat_id).slice(0, 80) : null,
  };
}
function nextCode(companyId) {
  // ano pelo horário de Cuiabá; número a partir do maior código já usado (não da contagem)
  const year = new Date(Date.now() - 4 * 3600000).getUTCFullYear();
  const last = db.prepare("SELECT COALESCE(MAX(CAST(SUBSTR(code, 10) AS INTEGER)), 0) AS n FROM reservation_requests WHERE company_id = ? AND code LIKE ?")
    .get(companyId, `RES-${year}-%`).n;
  return `RES-${year}-${String(last + 1).padStart(5, '0')}`;
}

/** Calcula uma cotação (qualquer ator com reservas.criar). */
export function quote(companyId, actor, body) {
  requirePerm(actor, 'reservas.criar');
  return quoteFromCatalog(companyId, cleanInput(body, actor));
}

// ---------- disponibilidade por CATEGORIA ----------
/** Carros ativos da categoria (soma das unidades). Não há placa: qualquer carro da categoria serve. */
export function categoryCapacity(companyId, categoryId) {
  return db.prepare(`SELECT COALESCE(SUM(m.units), 0) AS n FROM vehicle_models m JOIN vehicle_categories c ON c.id = m.category_id
    WHERE m.company_id = ? AND m.category_id = ? AND m.active = 1 AND c.active = 1`).get(companyId, Number(categoryId)).n;
}

/** Vagas ocupadas na categoria no período [startAt, endAt). Aprovação vencida não ocupa mais. */
export function categoryOccupancy(companyId, categoryId, startAt, endAt, excludeId = 0) {
  return db.prepare(`SELECT COUNT(*) AS n FROM reservation_requests
    WHERE company_id = ? AND category_id = ? AND id != ?
      AND (status = 'confirmada' OR (status IN ('aprovada','aguardando_pagamento') AND (approval_expires_at IS NULL OR approval_expires_at >= ?)))
      AND start_at < ? AND end_at > ?`).get(companyId, Number(categoryId), Number(excludeId), now(), endAt, startAt).n;
}

/**
 * Carros bloqueados da categoria no período (SAL RENT, migração 086, src/rent/locacoes.js): manutenção
 * programada, evento, carro separado… Soma dos bloqueios ativos que tocam o período (conta conservadora,
 * a mesma da ocupação). Sem a tabela (antes da 086), zero.
 */
export function categoryBlocked(companyId, categoryId, startAt, endAt) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rent_blocks'").get()) return 0;
  return db.prepare(`SELECT COALESCE(SUM(qty), 0) AS n FROM rent_blocks WHERE company_id = ? AND category_id = ? AND status = 'ativo'
    AND start_at < ? AND end_at > ?`).get(companyId, Number(categoryId), endAt, startAt).n;
}

/** Há carro livre da categoria no período? Devolve os números para mostrar à equipe. */
export function availability(companyId, { categoryId, startAt, endAt, excludeId = 0 }) {
  const capacity = categoryCapacity(companyId, categoryId);
  const occupied = categoryOccupancy(companyId, categoryId, startAt, endAt, excludeId);
  const blocked = categoryBlocked(companyId, categoryId, startAt, endAt);
  return { capacity, occupied, blocked, free: Math.max(0, capacity - blocked - occupied), ok: capacity - blocked - occupied > 0 };
}

/** Confere a vaga do próprio pedido (ele não conta contra si mesmo). */
export function checkRoom(companyId, r) {
  const av = availability(companyId, { categoryId: r.category_id, startAt: r.start_at, endAt: r.end_at, excludeId: r.id });
  if (!av.ok) {
    const msg = av.capacity === 0
      ? 'Esta categoria não tem nenhum carro ativo cadastrado.'
      : `Não há carro livre nessa categoria no período (${av.occupied} de ${av.capacity} já reservados${av.blocked ? `, ${av.blocked} bloqueado(s)` : ''}). Ajuste as datas ou a categoria.`;
    throw new ReservationError('SEM_DISPONIBILIDADE', msg, 409);
  }
  return av;
}

/** Aprovação vencida: o pedido vira "expirada", libera a vaga e cancela cobranças em aberto. Idempotente. */
export function sweepExpired() {
  const t = now();
  // 207: pedido cujo carro JÁ SAIU (locação ou substituto na Frota) não expira — a validade de 48 h é o prazo para o
  // cliente confirmar, e não pode derrubar uma locação em andamento (ela deixava de ocupar a vaga e não fechava mais)
  const saiu = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fleet_uses'").get()
    ? "AND NOT EXISTS (SELECT 1 FROM fleet_uses u WHERE u.reservation_id = reservation_requests.id AND u.kind IN ('locacao','substituto'))" : '';
  const due = db.prepare(`SELECT id, company_id FROM reservation_requests
    WHERE status IN ('aprovada','aguardando_pagamento') AND approval_expires_at IS NOT NULL AND approval_expires_at < ? ${saiu}`).all(t);
  for (const row of due) {
    db.transaction(() => {
      const r = db.prepare('SELECT * FROM reservation_requests WHERE id = ?').get(row.id);
      if (!r || !OPEN_APPROVAL.includes(r.status) || !(r.approval_expires_at < t)) return;
      db.prepare("UPDATE reservation_requests SET status = 'expirada', updated_at = ? WHERE id = ?").run(t, r.id);
      db.prepare("UPDATE payments SET status = 'cancelado' WHERE request_id = ? AND status = 'pendente'").run(r.id);
      logEvent(r, { type: 'system' }, 'expirada', r.status, 'expirada', 'Validade da aprovação acabou; cobranças em aberto foram canceladas');
    })();
  }
}

/** Cria um pedido de reserva. Pode ser feito por atendente ou pelo Lion — mas fica AGUARDANDO ANÁLISE HUMANA. */
export function createRequest(companyId, actor, body) {
  requirePerm(actor, 'reservas.criar');
  const input = cleanInput(body, actor);
  const q = quoteFromCatalog(companyId, input);
  if (!q.period.start_at || !q.period.end_at) throw new ReservationError('PERIODO_OBRIGATORIO', 'Informe a data e a hora de retirada e de devolução');
  const c = customer(body);
  const hash = quoteHash(input, q);
  const loc = actor.type === 'user' ? cleanLocal(companyId, body) : {}; // local de entrega/retirada (fora da proposta)
  const a = actorFields(actor);
  const t = now();
  const id = db.transaction(() => {
    const rid = Number(db.prepare(`INSERT INTO reservation_requests (company_id, code, status, origin, customer_name, customer_phone, customer_doc, customer_email, chat_id,
        model_id, category_id, start_at, end_at, version, input_json, quote_json, quote_hash, total_cents, notes, created_by_type, created_by_id, created_at, updated_at)
      VALUES (@company_id, @code, 'solicitada', @origin, @customer_name, @customer_phone, @customer_doc, @customer_email, @chat_id,
        @model_id, @category_id, @start_at, @end_at, 1, @input_json, @quote_json, @hash, @total, @notes, @type, @aid, @t, @t)`).run({
      company_id: companyId, code: nextCode(companyId), origin: actor.type === 'lion' ? 'lion' : (body.origin === 'site' ? 'site' : 'atendente'), ...c,
      model_id: q.vehicle.model_id, category_id: q.vehicle.category_id, start_at: q.period.start_at, end_at: q.period.end_at,
      input_json: JSON.stringify(input), quote_json: JSON.stringify(q), hash, total: q.totalCents,
      notes: body.notes ? String(body.notes).slice(0, 2000) : null, type: a.type, aid: a.id, t,
    }).lastInsertRowid);
    db.prepare('INSERT INTO reservation_versions (request_id, version, input_json, quote_json, quote_hash, total_cents, created_by_type, created_by_id, created_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)')
      .run(rid, JSON.stringify(input), JSON.stringify(q), hash, q.totalCents, a.type, a.id, t);
    const lk = Object.keys(loc);
    if (lk.length) db.prepare(`UPDATE reservation_requests SET ${lk.map((k) => `${k} = ?`).join(', ')}, local_updated_by = ?, local_updated_at = ? WHERE id = ?`).run(...lk.map((k) => loc[k]), actor.user.id, t, rid);
    if (input.customer_id) db.prepare('UPDATE reservation_requests SET customer_id = (SELECT id FROM customers WHERE id = ? AND company_id = ?) WHERE id = ?').run(input.customer_id, companyId, rid); // 169: cliente da Tarifa Acordo
    logEvent(getRequest(companyId, rid), actor, 'criado', null, 'solicitada');
    return rid;
  })();
  const criado = getRequest(companyId, id);
  publicar(companyId, 'reserva.criada', () => ({
    dados: { reserva_id: criado.id, codigo: criado.code, origem: criado.origin, categoria_id: criado.category_id, modelo_id: criado.model_id,
      retirada_em: isoS(criado.start_at), devolucao_em: isoS(criado.end_at), total_centavos: criado.total_cents },
    contato: contatoDe(criado.customer_name, criado.customer_phone),
  }));
  return criado;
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
  if (actor.type !== 'user' && OPEN_APPROVAL.includes(r.status)) {
    throw new PermissionError('O Lion não pode alterar uma proposta já aprovada. Encaminhe para um atendente.');
  }
  const input = cleanInput({ ...JSON.parse(r.input_json), ...body }, actor, JSON.parse(r.input_json).tariff_id || null);
  const q = quoteFromCatalog(companyId, input);
  if (!q.period.start_at || !q.period.end_at) throw new ReservationError('PERIODO_OBRIGATORIO', 'Informe a data e a hora de retirada e de devolução');
  const hash = quoteHash(input, q);
  const c = body.customer_name ? customer({ ...r, ...body }) : null;
  if (hash === r.quote_hash && !c) return r; // nada mudou
  const a = actorFields(actor);
  const t = now();
  db.transaction(() => {
    const changedProposal = hash !== r.quote_hash;
    const version = changedProposal ? r.version + 1 : r.version;
    const newStatus = changedProposal && !OPEN_FOR_DECISION.has(r.status) ? 'solicitada' : r.status;
    db.prepare(`UPDATE reservation_requests SET version = ?, input_json = ?, quote_json = ?, quote_hash = ?, total_cents = ?, model_id = ?, category_id = ?,
        start_at = ?, end_at = ?, status = ?,
        approved_version = CASE WHEN ? THEN NULL ELSE approved_version END, approved_hash = CASE WHEN ? THEN NULL ELSE approved_hash END,
        approved_total_cents = CASE WHEN ? THEN NULL ELSE approved_total_cents END, approval_expires_at = CASE WHEN ? THEN NULL ELSE approval_expires_at END,
        updated_at = ? WHERE id = ?`)
      .run(version, JSON.stringify(input), JSON.stringify(q), hash, q.totalCents, q.vehicle.model_id, q.vehicle.category_id, q.period.start_at, q.period.end_at, newStatus,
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
      changedProposal && OPEN_APPROVAL.includes(r.status) ? 'Proposta alterada depois da aprovação: precisa de nova aprovação' : null);
  })();
  return getRequest(companyId, r.id);
}

/** Decisão HUMANA: aprovar, rejeitar, pedir documentos, pedir correção, devolver para revisão. */
/** 169 (src/crm/pessoas-locavia.js): conferências antes de APROVAR um pedido. fn(companyId, reservation) pode lançar erro. */
export const approveGuards = [];
export function decide(companyId, actor, id, decision, justification) {
  if (actor?.type !== 'user') throw new PermissionError('Somente um funcionário pode decidir sobre um pedido de reserva.');
  requirePerm(actor, 'reservas.aprovar', 'Você não tem permissão para aprovar ou rejeitar reservas.');
  const d = Object.hasOwn(DECISIONS, decision) ? DECISIONS[decision] : null;
  if (!d) throw new ReservationError('DECISAO_INVALIDA', 'Decisão inválida');
  const just = String(justification || '').trim();
  if (just.length < 3) throw new ReservationError('JUSTIFICATIVA_OBRIGATORIA', 'Escreva a justificativa da decisão');
  sweepExpired();
  const r = getRequest(companyId, id);
  if (!OPEN_FOR_DECISION.has(r.status)) throw new ReservationError('STATUS_INVALIDO', `Este pedido está "${STATUS[r.status]}" e não aceita essa decisão agora`);
  if (decision === 'aprovar') checkRoom(companyId, r); // aprovar reserva uma vaga da categoria no período
  if (decision === 'aprovar') for (const fn of approveGuards) fn(companyId, r); // 169: cliente bloqueado/inadimplente não tem reserva aprovada
  const alerts = customerAlerts(companyId, { customerId: r.customer_id, doc: r.customer_doc });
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
    // 102: aprovou com restrição interna ativa do cliente → fica no histórico que a pessoa estava ciente (não bloqueia)
    if (decision === 'aprovar' && alerts.length) logEvent(getRequest(companyId, r.id), actor, 'aprovado_ciente_aviso', d.to, d.to, `Aprovado ciente: ${alertsText(alerts)}`.slice(0, 1000));
  })();
  const atual = getRequest(companyId, r.id);
  if (decision === 'aprovar') {
    publicar(companyId, 'reserva.aprovada', () => ({
      dados: { reserva_id: atual.id, codigo: atual.code, versao: atual.approved_version, total_centavos: atual.approved_total_cents,
        aprovada_em: isoS(atual.approved_at), validade_ate: isoS(atual.approval_expires_at), retirada_em: isoS(atual.start_at), devolucao_em: isoS(atual.end_at) },
      contato: contatoDe(atual.customer_name, atual.customer_phone),
    }));
  }
  return { ...atual, avisos_cliente: alerts };
}

/** Cancela um pedido. Quem criou o pedido ou quem aprova reservas pode cancelar. */
export function cancelRequest(companyId, actor, id, justification) {
  if (actor?.type !== 'user') throw new PermissionError('Somente um funcionário pode cancelar um pedido.');
  requirePerm(actor, 'reservas.criar');
  sweepExpired();
  const r = getRequest(companyId, id);
  const dono = r.created_by_type === 'user' && r.created_by_id === String(actor.user.id);
  if (!dono && !can(actor, 'reservas.aprovar')) throw new PermissionError('Só quem criou o pedido ou quem aprova reservas pode cancelá-lo.');
  // 208: reserva CONFIRMADA é reserva paga pelo gateway. A regra não muda (ela só é cancelada pelo estorno do pagamento,
  // que cancela a reserva e libera a vaga sozinho); a mensagem passa a dizer isso em vez de "já está encerrado".
  if (r.status === 'confirmada') throw new ReservationError('PEDIDO_FECHADO', 'Esta reserva está confirmada (pagamento recebido): ela não é cancelada por aqui. Para cancelar, o financeiro devolve o pagamento no painel do gateway (Asaas); quando o estorno chega, a reserva é cancelada e a vaga é liberada sozinhas.');
  if (FINAL.has(r.status)) throw new ReservationError('PEDIDO_FECHADO', 'Este pedido já está encerrado');
  const just = String(justification || '').trim();
  if (just.length < 3) throw new ReservationError('JUSTIFICATIVA_OBRIGATORIA', 'Escreva o motivo do cancelamento');
  db.transaction(() => {
    db.prepare("UPDATE reservation_requests SET status = 'cancelada', updated_at = ? WHERE id = ?").run(now(), r.id);
    db.prepare("UPDATE payments SET status = 'cancelado' WHERE request_id = ? AND status = 'pendente'").run(r.id);
    logEvent(getRequest(companyId, r.id), actor, 'cancelado', r.status, 'cancelada', just);
  })();
  const cancelado = getRequest(companyId, r.id);
  publicar(companyId, 'reserva.cancelada', () => ({ // 109: webhooks de saída (nunca atrasa nem quebra)
    dados: { reserva_id: cancelado.id, codigo: cancelado.code, situacao_anterior: r.status, total_centavos: cancelado.total_cents,
      retirada_em: isoS(cancelado.start_at), devolucao_em: isoS(cancelado.end_at), cancelada_em: isoS(cancelado.updated_at), origem: 'equipe' },
    contato: contatoDe(cancelado.customer_name, cancelado.customer_phone),
  }));
  return cancelado;
}

const hasPaidPayment = (requestId) => !!db.prepare("SELECT 1 FROM payments WHERE request_id = ? AND status = 'pago'").get(requestId);

/** Confere se o checkout pode ser liberado. Lança erro explicando o motivo se não puder. */
export function assertCheckoutAllowed(r) {
  if (r.status === 'expirada' || (OPEN_APPROVAL.includes(r.status) && r.approval_expires_at && r.approval_expires_at < now())) {
    throw new ReservationError('APROVACAO_EXPIRADA', 'A validade da proposta aprovada acabou. Atualize e aprove de novo.', 409);
  }
  if (!OPEN_APPROVAL.includes(r.status)) {
    throw new ReservationError('CHECKOUT_BLOQUEADO', 'O pagamento só pode ser liberado depois que um funcionário aprovar o pedido.', 409);
  }
  if (!r.approved_version || r.approved_version !== r.version || r.approved_hash !== r.quote_hash) {
    throw new ReservationError('CHECKOUT_BLOQUEADO', 'A proposta mudou depois da aprovação. É preciso aprovar de novo.', 409);
  }
}

// 215 (P-212c): a tela recebe até 500 pedidos. `listRequestsInfo` devolve também `contar()` (quantos o filtro tem no banco)
// para a rota montar o "Mostrando X de Y" depois do filtro de unidade.
export const PEDIDOS_MAX = 500;
export const listRequests = (companyId, f = {}) => listRequestsInfo(companyId, f).list;
// 219 (P-215b): `scope` = unidades de quem é restrito (null = tudo). O filtro de unidade entra na consulta: o corte e a
// contagem já são só dos pedidos que a pessoa enxerga (antes: cortava 500 da empresa e só depois tirava os de outra unidade).
// 219 (P-215c): a procura pelo nome não diferencia acento nem maiúsculas ("joao" acha "João"); código e telefone como antes.
export function listRequestsInfo(companyId, { status = '', q = '', scope = null } = {}) {
  sweepExpired();
  const like = `%${String(q).trim()}%`;
  const where = `r.company_id = ? AND (? = '' OR r.status = ?) AND (? = '%%' OR r.customer_name LIKE ? OR r.code LIKE ? OR r.customer_phone LIKE ? OR instr(crm_norm(r.customer_name), ?) > 0)${reservationScopeSql(scope, 'r')}`;
  const args = [companyId, status, status, like, like, like, like, semAcento(String(q).trim())];
  const list = db.prepare(`SELECT r.id, r.code, r.status, r.origin, r.customer_name, r.customer_phone, r.chat_id, r.version, r.total_cents, r.approved_version,
      r.created_at, r.updated_at, r.approval_expires_at, r.quote_json, u.name AS reviewer_name
    FROM reservation_requests r LEFT JOIN users u ON u.id = r.reviewer_id
    WHERE ${where}
    ORDER BY CASE WHEN r.status IN ('solicitada','em_analise','docs_pendentes','correcao') THEN 0 ELSE 1 END, r.updated_at DESC, r.id DESC LIMIT ${PEDIDOS_MAX}`) // 229 (P-228a): empate no mesmo segundo desempata pelo mais novo (antes a ordem do empate não era definida)
    .all(...args)
    .map((r) => { const qj = JSON.parse(r.quote_json); delete r.quote_json; return { ...r, vehicle: qj.vehicle, days: qj.days, km: qj.km?.label, protection: qj.protection?.name || null }; });
  return { list, brutas: list.length, limite: PEDIDOS_MAX, contar: () => db.prepare(`SELECT COUNT(*) FROM reservation_requests r WHERE ${where}`).pluck().get(...args) };
}

export function requestDetail(companyId, id) {
  sweepExpired();
  const r = getRequest(companyId, id);
  const versions = db.prepare('SELECT version, quote_hash, total_cents, created_by_type, created_by_id, created_at FROM reservation_versions WHERE request_id = ? ORDER BY version DESC').all(r.id);
  const events = db.prepare('SELECT actor_type, actor_name, action, from_status, to_status, version, justification, at FROM reservation_events WHERE request_id = ? ORDER BY at, id').all(r.id);
  const payments = db.prepare('SELECT id, version, provider, amount_cents, status, checkout_url, pix_payload, environment, note, created_at, paid_at FROM payments WHERE request_id = ? ORDER BY id DESC').all(r.id);
  const approver = r.approved_by ? db.prepare('SELECT name FROM users WHERE id = ?').get(r.approved_by)?.name : null;
  const counts = r.chat_id ? db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?').get(r.chat_id).n : 0;
  // vagas da categoria no período, para a equipe ver antes de aprovar
  const disponibilidade = OPEN_FOR_DECISION.has(r.status) && r.start_at && r.end_at
    ? availability(companyId, { categoryId: r.category_id, startAt: r.start_at, endAt: r.end_at, excludeId: r.id }) : null;
  const quote193 = JSON.parse(r.quote_json);
  return { ...r, input: JSON.parse(r.input_json), quote: quote193, composicao: composicaoDaCotacao(quote193), input_json: undefined, quote_json: undefined,
    approver_name: approver, versions, events, payments, chat_messages: counts, status_label: STATUS[r.status], disponibilidade,
    avisos_cliente: customerAlerts(companyId, { customerId: r.customer_id, doc: r.customer_doc }), // 102: só aviso, nunca bloqueia
    local: localSummary(companyId, r), local_units: localUnits(companyId), local_modes: LOCAL_MODES, local_editable: !LOCAL_CLOSED.has(r.status),
    logistica: localTasks(companyId, r.id) };
}

// ---------- local de entrega/retirada (Missão 074) ----------
// Modo de retirada (na loja/unidade ou entrega no endereço) e de devolução (na loja/unidade ou retirada
// no endereço), endereço, ponto de referência, link do mapa, horário combinado e a taxa de entrega
// INFORMADA (nada é calculado). Fica fora da proposta travada: alterar não muda versão, hash nem aprovação,
// e cada alteração fica no histórico do pedido. Só funcionário altera (o Lion não tem ferramenta para isso).
export const LOCAL_MODES = {
  pickup: { loja: 'Retirada na loja/unidade', endereco: 'Entrega no endereço do cliente' },
  return: { loja: 'Devolução na loja/unidade', endereco: 'Retirada no endereço do cliente' },
};
const LOCAL_CLOSED = new Set(['rejeitada', 'cancelada', 'expirada']);
const LEG_FIELDS = ['mode', 'unit_id', 'address', 'reference', 'map_url', 'time'];
export const LOCAL_COLUMNS = [...['pickup', 'return'].flatMap((p) => LEG_FIELDS.map((f) => `${p}_${f}`)), 'delivery_fee_cents', 'local_notes'];
const ltxt = (v, max) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const hasUnits = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'units'").get();

/** Unidades ativas da empresa (M07) para escolher a loja de retirada/devolução. */
export function localUnits(companyId) {
  return hasUnits() ? db.prepare('SELECT id, name, code, cidade, uf, endereco FROM units WHERE company_id = ? AND active = 1 ORDER BY name').all(companyId) : [];
}

/** Entregas/retiradas da logística ligadas ao pedido (Frota › Entregas e retiradas). */
export function localTasks(companyId, requestId) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fleet_logistics'").get()) return [];
  return db.prepare(`SELECT id, kind, status, date, time, place, plate, driver_name FROM fleet_logistics WHERE company_id = ? AND reservation_id = ? ORDER BY date, id`).all(companyId, requestId);
}

/** Valor em reais ("50", "50,00", "R$ 1.234,56") ou em centavos (delivery_fee_cents) → centavos. */
function feeCents(b) {
  if (b.delivery_fee_cents !== undefined) {
    if (b.delivery_fee_cents === null || b.delivery_fee_cents === '') return null;
    const n = Number(b.delivery_fee_cents);
    if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw new ReservationError('TAXA_INVALIDA', 'Taxa de entrega inválida');
    return n;
  }
  const raw = String(b.delivery_fee ?? '').replace(/[R$\s]/g, '');
  if (!raw) return null;
  const norm = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const v = Number(norm);
  if (!Number.isFinite(v) || v < 0 || v > 100_000) throw new ReservationError('TAXA_INVALIDA', 'Taxa de entrega inválida');
  return Math.round(v * 100);
}

/** Confere os campos de local informados (só os presentes no corpo) e devolve as colunas a gravar. */
export function cleanLocal(companyId, b = {}, cur = {}) {
  const out = {};
  for (const leg of ['pickup', 'return']) {
    const k = (f) => `${leg}_${f}`;
    if (b[k('mode')] !== undefined) {
      const m = b[k('mode')] === '' || b[k('mode')] == null ? null : String(b[k('mode')]);
      if (m && !Object.hasOwn(LOCAL_MODES[leg], m)) throw new ReservationError('MODO_INVALIDO', leg === 'pickup' ? 'Escolha retirada na loja ou entrega no endereço' : 'Escolha devolução na loja ou retirada no endereço');
      out[k('mode')] = m;
    }
    if (b[k('unit_id')] !== undefined) {
      const id = b[k('unit_id')] === '' || b[k('unit_id')] == null ? null : Number(b[k('unit_id')]);
      if (id != null && !(Number.isInteger(id) && id > 0 && hasUnits() && db.prepare('SELECT 1 FROM units WHERE id = ? AND company_id = ? AND active = 1').get(id, companyId))) {
        throw new ReservationError('UNIDADE_INVALIDA', 'Unidade não encontrada (use uma unidade cadastrada em 🏢 Empresas)');
      }
      out[k('unit_id')] = id;
    }
    if (b[k('address')] !== undefined) out[k('address')] = ltxt(b[k('address')], 300);
    if (b[k('reference')] !== undefined) out[k('reference')] = ltxt(b[k('reference')], 200);
    if (b[k('map_url')] !== undefined) {
      const u = ltxt(b[k('map_url')], 500);
      if (u && !/^https?:\/\/[^\s<>"']+$/i.test(u)) throw new ReservationError('MAPA_INVALIDO', 'O link do mapa precisa começar com http:// ou https://');
      out[k('map_url')] = u;
    }
    if (b[k('time')] !== undefined) {
      const raw = String(b[k('time')] ?? '').trim();
      const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
      if (raw && !(m && Number(m[1]) < 24 && Number(m[2]) < 60)) throw new ReservationError('HORARIO_INVALIDO', 'Horário combinado inválido (use HH:MM)');
      out[k('time')] = m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
    }
    // no endereço precisa de um endereço ou do link do mapa
    const mode = k('mode') in out ? out[k('mode')] : cur[k('mode')];
    const addr = k('address') in out ? out[k('address')] : cur[k('address')];
    const map = k('map_url') in out ? out[k('map_url')] : cur[k('map_url')];
    if (mode === 'endereco' && !addr && !map) {
      throw new ReservationError('ENDERECO_OBRIGATORIO', leg === 'pickup' ? 'Informe o endereço (ou o link do mapa) da entrega' : 'Informe o endereço (ou o link do mapa) da retirada');
    }
  }
  if (b.delivery_fee !== undefined || b.delivery_fee_cents !== undefined) out.delivery_fee_cents = feeCents(b);
  if (b.local_notes !== undefined) out.local_notes = ltxt(b.local_notes, 500);
  return out;
}

const brlCents = (c) => `R$ ${(c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
/** Resumo legível do local (histórico, logística e tela). */
export function localSummary(companyId, r) {
  const unit = (id) => (id && hasUnits() ? db.prepare('SELECT name FROM units WHERE id = ? AND company_id = ?').pluck().get(id, companyId) : null);
  const leg = (p) => {
    const mode = r[`${p}_mode`] || null;
    const unitName = unit(r[`${p}_unit_id`]);
    return {
      mode, mode_label: mode ? LOCAL_MODES[p][mode] : null, unit_id: r[`${p}_unit_id`] || null, unit_name: unitName,
      address: r[`${p}_address`] || null, reference: r[`${p}_reference`] || null, map_url: r[`${p}_map_url`] || null, time: r[`${p}_time`] || null,
      text: mode ? [LOCAL_MODES[p][mode], unitName ? `unidade ${unitName}` : null, mode === 'endereco' ? r[`${p}_address`] : null,
        mode === 'endereco' && r[`${p}_reference`] ? `ref.: ${r[`${p}_reference`]}` : null, r[`${p}_time`] ? `às ${r[`${p}_time`]}` : null].filter(Boolean).join(' · ') : null,
    };
  };
  return {
    pickup: leg('pickup'), return: leg('return'),
    delivery_fee_cents: r.delivery_fee_cents ?? null, delivery_fee_label: r.delivery_fee_cents != null ? brlCents(r.delivery_fee_cents) : null,
    notes: r.local_notes || null, updated_at: r.local_updated_at || null,
    filled: !!(r.pickup_mode || r.return_mode || r.delivery_fee_cents != null || r.local_notes),
  };
}

/**
 * Grava o local de entrega/retirada do pedido. NÃO mexe na proposta (input/quote/hash/versão/aprovação):
 * vale também para pedido aprovado ou confirmado. Registra no histórico o que mudou.
 */
export function updateLocal(companyId, actor, id, body = {}) {
  if (actor?.type !== 'user') throw new PermissionError('Somente um funcionário registra o local de entrega/retirada do pedido.');
  requirePerm(actor, 'reservas.criar');
  sweepExpired();
  const r = getRequest(companyId, id);
  if (LOCAL_CLOSED.has(r.status)) throw new ReservationError('PEDIDO_FECHADO', `Este pedido está "${STATUS[r.status]}": o local não pode mais ser alterado`);
  const data = cleanLocal(companyId, body, r);
  const changed = Object.keys(data).filter((k) => (data[k] ?? null) !== (r[k] ?? null));
  if (!changed.length) return requestDetail(companyId, r.id);
  db.transaction(() => {
    const t = now();
    db.prepare(`UPDATE reservation_requests SET ${changed.map((k) => `${k} = ?`).join(', ')}, local_updated_by = ?, local_updated_at = ?, updated_at = ? WHERE id = ? AND company_id = ?`)
      .run(...changed.map((k) => data[k]), actor.user.id, t, t, r.id, companyId);
    const s = localSummary(companyId, getRequest(companyId, r.id));
    const parts = [s.pickup.text ? `Retirada: ${s.pickup.text}` : null, s.return.text ? `Devolução: ${s.return.text}` : null,
      s.delivery_fee_label ? `Taxa de entrega informada: ${s.delivery_fee_label}` : null].filter(Boolean);
    const locked = r.approved_hash ? ' Fora da proposta aprovada: versão e aprovação não mudam.' : '';
    logEvent(getRequest(companyId, r.id), actor, 'local_alterado', r.status, r.status, `${parts.join(' | ') || 'Local apagado'}.${locked}`.slice(0, 1000));
  })();
  return requestDetail(companyId, r.id);
}
